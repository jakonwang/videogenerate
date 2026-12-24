<script setup lang="ts">
/**
 * 任务与成片里的一条（图生视频、Muse创意室共用）。看卡片：图 + 名字 + 状态 + 一个当下该点的操作；
 * 看列表：同一套内容排成一行。其余操作放「更多」插槽。
 */
import { AlertTriangle, FileImage, Play } from 'lucide-vue-next'

defineProps<{
  title: string
  /** 鼠标停在名字上看到的完整说明；列表里直接写在名字下面 */
  sub?: string
  thumb: string
  /** 封面是一段视频时，用它的第一格画面 */
  thumbVideo?: boolean
  playable: boolean
  tone?: 'success' | 'info' | 'warning' | 'danger' | 'neutral'
  state: string
  /** 没有操作时右边写的小字：时长、排第几 */
  note?: string
  noteTip?: string
  line?: string
  lineTone?: 'warning' | 'danger'
  lineTip?: string
  steps?: Array<{ state: string; title: string }>
  action?: { label: string; testid?: string; disabled?: boolean }
  selected: boolean
  list?: boolean
  muted?: boolean
  labels: { select: string; open: string; detail: string }
  checkTestid?: string
  detailTestid?: string
}>()
const emit = defineEmits<{ open: []; detail: []; select: []; action: []; broken: [] }>()
</script>

<template>
  <article class="vtc" :class="{ 'is-list': list, 'is-on': selected, 'is-muted': muted }">
    <button type="button" class="vtc__media" :aria-label="`${labels.open} ${title}`" @click="emit('open')">
      <video v-if="thumb && thumbVideo" :src="`${thumb}#t=0.5`" muted preload="metadata" @error="emit('broken')" />
      <img v-else-if="thumb" :src="thumb" alt="" loading="lazy" decoding="async" @error="emit('broken')" />
      <FileImage v-else :size="22" />
      <span v-if="playable" class="lpc__play vtc__play" aria-hidden="true"><Play :size="14" /></span>
    </button>
    <label class="lpc__check vtc__check" :title="labels.select"><input type="checkbox" :checked="selected" :aria-label="`${labels.select} ${title}`" :data-testid="checkTestid" @change="emit('select')" /></label>
    <span v-if="$slots.marks" class="vtc__marks"><slot name="marks" /></span>
    <ol v-if="steps?.length" class="vtc__steps" :aria-label="steps.map((step) => step.title).join(' → ')">
      <li v-for="(step, i) in steps" :key="i" :class="`is-${step.state}`" :title="step.title" />
    </ol>
    <h3 class="vtc__title"><button type="button" class="vg-ellipsis" :title="[title, sub, labels.detail].filter(Boolean).join('\n')" :data-testid="detailTestid" @click="emit('detail')">{{ title }}</button></h3>
    <p v-if="list" class="vtc__sub" :title="sub">{{ sub }}</p>
    <span class="vtc__state"><span class="km-tag" :class="tone">{{ state }}</span></span>
    <span class="vtc__act">
      <button v-if="action" type="button" :class="list ? 'vg-btn vg-btn--sm' : 'vg-link'" :data-testid="action.testid" :disabled="action.disabled" @click="emit('action')">{{ action.label }}</button>
      <small v-else-if="note" :title="noteTip">{{ note }}</small>
    </span>
    <p v-if="line || list" class="vtc__line" :class="lineTone" :title="lineTip || line"><AlertTriangle v-if="lineTone" :size="12" /><span>{{ line }}</span></p>
    <span class="vtc__more"><slot name="menu" /></span>
  </article>
</template>

<style scoped>
.vtc { position: relative; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: "media media media" "title title more" "state act act" "line line line"; grid-template-rows: auto auto auto 1fr; align-items: center; min-width: 0; padding-bottom: 12px; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); transition: border-color var(--km-fast) var(--km-ease); }
.vtc:hover { border-color: var(--km-control); }
.vtc.is-on { border-color: var(--km-brand); }
.vtc__media { position: relative; grid-area: media; display: grid; place-items: center; width: 100%; aspect-ratio: 8 / 9; padding: 0; overflow: hidden; border: 0; border-radius: 11px 11px 0 0; background: var(--km-raised); color: var(--km-muted); cursor: pointer; }
.vtc__media:focus-visible { outline: 2px solid var(--km-focus); outline-offset: -2px; }
.vtc__media :is(img, video) { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.vtc.is-muted .vtc__media img { opacity: .45; filter: grayscale(.6); }
.vtc__play { position: absolute; right: 8px; bottom: 10px; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; background: color-mix(in srgb, var(--km-canvas) 72%, transparent); color: var(--km-text); }
.vtc__media:hover .vtc__play { background: var(--km-panel); }
/* 平时不挡图，鼠标放上来或已勾选时才出现 */
.vtc__check { position: absolute; top: 8px; left: 8px; display: grid; place-items: center; width: 24px; height: 24px; border-radius: var(--km-radius-sm); background: color-mix(in srgb, var(--km-canvas) 72%, transparent); cursor: pointer; }
.vtc:not(.is-list, .is-on, :hover, :focus-within) .vtc__check { opacity: 0; }
@media (hover: none) { .vtc:not(.is-list) .vtc__check.vtc__check { opacity: 1; } }
.vtc__marks { position: absolute; top: 8px; right: 8px; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; max-width: calc(100% - 46px); }
.vtc__steps { grid-area: media; z-index: 1; align-self: end; display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 2px; width: 100%; margin: 0; padding: 0; background: var(--km-panel); list-style: none; }
.vtc__steps li { height: 3px; background: var(--km-border); }
.vtc__steps .is-done { background: var(--km-info); }
.vtc__steps .is-active { background: color-mix(in srgb, var(--km-info) 45%, var(--km-border)); }
.vtc__steps .is-failed { background: var(--km-danger); }
.vtc__title { grid-area: title; min-width: 0; margin: 0; padding: 8px 0 0 12px; font-size: 14px; font-weight: 600; line-height: 22px; }
.vtc__title button { display: block; max-width: 100%; padding: 0; border: 0; background: none; color: var(--km-text); font: inherit; text-align: left; cursor: pointer; }
.vtc__title button:hover { color: var(--km-brand-text); }
.vtc__more { grid-area: more; display: flex; justify-content: flex-end; padding: 8px 6px 0 2px; }
.vtc__more :deep(.vg-btn) { width: 26px; height: 24px; border-color: transparent; background: none; color: var(--km-muted); }
.vtc__more :deep(.vg-btn:hover) { background: var(--km-hover); color: var(--km-text); }
.vtc__state { grid-area: state; min-width: 0; padding: 4px 0 0 12px; }
.vtc__act { grid-area: act; display: flex; justify-content: flex-end; min-width: 0; padding: 4px 12px 0 8px; }
.vtc__act .vg-link { min-width: 0; font-size: 12px; text-align: right; }
.vtc__act small { overflow: hidden; color: var(--km-muted); font-size: 12px; font-variant-numeric: tabular-nums; text-overflow: ellipsis; white-space: nowrap; }
.vtc__line { grid-area: line; align-self: start; display: flex; align-items: center; gap: 4px; min-width: 0; min-height: 18px; margin: 0; padding: 6px 12px 0; color: var(--km-muted); font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; }
.vtc__line span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vtc__line svg { flex-shrink: 0; }
.vtc__line.warning { color: var(--km-warning); }
.vtc__line.danger { color: var(--km-danger); }

/* 列表：一行一条，列宽和表头共用 --vtc-cols（VideoTaskGrid） */
.vtc.is-list { grid-template-columns: var(--vtc-cols); grid-template-rows: auto auto; grid-template-areas: "check media title state steps line act more" "check media sub state steps line act more"; column-gap: 14px; min-height: var(--km-row); padding: 6px 12px 6px 16px; border: 0; border-top: 1px solid var(--km-line); border-radius: 0; background: none; }
.vtc.is-list:hover { background: var(--km-hover); }
.vtc.is-list.is-on { background: var(--km-selected); }
.vtc.is-list .vtc__check { position: static; grid-area: check; background: none; }
.vtc.is-list .vtc__media { width: 40px; height: 48px; aspect-ratio: auto; border-radius: var(--km-radius-md); }
.vtc.is-list .vtc__play { right: 8px; bottom: 12px; width: 24px; height: 24px; }
.vtc.is-list .vtc__marks { display: none; }
.vtc.is-list .vtc__steps { background: none; grid-area: steps; align-self: center; gap: 3px; }
.vtc.is-list .vtc__steps li { height: 4px; border-radius: 2px; }
.vtc.is-list :is(.vtc__title, .vtc__state, .vtc__act, .vtc__line, .vtc__more) { padding: 0; }
.vtc.is-list .vtc__title { align-self: end; line-height: 20px; }
.vtc.is-list .vtc__line { align-self: center; }
.vtc__sub { grid-area: sub; align-self: start; min-width: 0; margin: 0; overflow: hidden; color: var(--km-muted); font-size: 12px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
</style>
