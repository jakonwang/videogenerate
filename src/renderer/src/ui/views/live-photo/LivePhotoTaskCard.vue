<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  AlertTriangle,
  Captions,
  Clock3,
  FileImage,
  FileJson,
  FolderOpen,
  Images,
  Logs,
  Move,
  MoreHorizontal,
  Pause,
  Play,
  RefreshCcw,
  ScanLine,
  EyeOff,
  Trash2,
  Undo2,
} from 'lucide-vue-next'
import type { LivePhotoItem } from './types'
import { livePhotoProgress, pasteReplaceSteps, useNow } from './progress'
import { useProgressText } from './useProgressText'

/**
 * 库 / 导出里的一张任务卡：一句话说清进行到哪、在等什么、等了多久；
 * 底部只放一个当下最该点的按钮 + 详情，其余操作收进「更多」菜单。
 */
export type LivePhotoCardAction =
  | 'select' | 'details' | 'play' | 'retry' | 'retryImage' | 'continueVideo' | 'region' | 'placement' | 'pickStill' | 'resume' | 'pause'
  | 'logs' | 'subtitle' | 'revertSubtitle' | 'reveal' | 'metadata' | 'mixExclude' | 'delete'

export type LivePhotoCardCaps = {
  thumb: string
  /** 没有画面时用商品图垫着 */
  productThumb?: string
  hasVideo: boolean
  hasSubtitle: boolean
  hasAppliedSubtitle: boolean
  hasMetadata: boolean
  canRegion: boolean
  /** 贴真实商品：可以打开「调整摆放」 */
  canPlacement?: boolean
  /** 贴真实商品：融合出了几张图，可以打开「挑图」 */
  canPickStill?: boolean
  canRetryImage: boolean
  canContinueVideo: boolean
  subtitleBusy?: boolean
  /** 有成片、挂了商品：可以拿去批量混剪，也可以标「不像原款」 */
  canMix?: boolean
}

const props = defineProps<{ item: LivePhotoItem; caps: LivePhotoCardCaps; selected: boolean; list?: boolean; time: string }>()
const emit = defineEmits<{ action: [name: LivePhotoCardAction] }>()
const text = useProgressText()
const { t } = text
const now = useNow()
const menuOpen = ref(false)
const broken = ref<string[]>([])
const thumb = computed(() => [props.caps.thumb, props.caps.productThumb].find((src) => src && !broken.value.includes(src)) || '')
watch(() => props.caps.thumb, () => { broken.value = [] })

const p = computed(() => livePhotoProgress(props.item))
const title = computed(() => props.item.sourceShotLabel || props.item.productSnapshot?.name || props.item.id)
const sub = computed(() => {
  const kind = props.item.replaceMode === 'hit' ? ut('k_hit_method_hit') : t(`lpTask.detail.kind.${props.item.sourceType}`)
  const name = props.item.sourceType === 'clone_shot' ? props.item.sourceProjectTitle : props.item.productSnapshot?.name
  return name && name !== title.value ? `${kind} · ${name}` : kind
})
const tone = computed(() => {
  const state = p.value.state
  // 等你动手的和「在做」分开颜色
  if (props.item.awaitingStillPick || props.item.awaitingPlacement) return 'is-warn'
  if (state === 'done') return 'is-ok'
  if (state === 'failed') return 'is-err'
  if (state === 'retrying' || state === 'paused') return 'is-warn'
  if (state === 'running' || state === 'waiting') return 'is-run'
  return ''
})
const pasteSteps = computed(() => (props.item.packagingStatus === 'completed' ? null : pasteReplaceSteps(props.item)))
const stateText = computed(() => (props.item.heldForNextBatch ? ut('k_held_state') : props.item.waitingShot ? ut('k_hit_waiting_state') : props.item.awaitingStillPick ? ut('k_506de8d2ad88') : props.item.awaitingPlacement ? ut('k_f56725dc37b8') : text.stateLabel(p.value)))
/** 软件看过，发现视频有明显问题（拿不准的不提醒；用户点「恢复」后也不再提醒） */
const checkProblem = computed(() => {
  const check = props.item.mixCheck
  if (props.item.packagingStatus !== 'completed' || props.item.mixExcluded === false || !check || check.same) return ''
  if (props.item.mixExcluded) return ut('k_lp_video_check_bad', [check.reason])
  // 后半段才坏：混剪会自动只用前面，直接发布的要剪掉后面
  return check.confidence >= 0.7 && check.goodUntilSec ? ut('k_lp_video_check_tail', [Math.floor(check.goodUntilSec * 10) / 10, check.reason]) : ''
})
const line = computed(() => {
  const progress = p.value
  if (props.item.waitingShot) return ut('k_hit_waiting_line')
  if (props.item.awaitingStillPick) return ut('k_74bfabe29694', [props.item.stillCandidates?.length || 0])
  if (props.item.awaitingPlacement) return ut('k_91c981054433')
  if (progress.failure) {
    const reason = text.failureLabel(progress)
    return progress.state === 'retrying' ? `${reason} · ${text.nextLabel(progress)}` : reason
  }
  if (progress.state === 'running' || progress.state === 'waiting') {
    const waited = progress.startedAt ? t('lpTask.waited', { d: text.duration(now.value - progress.startedAt) }) : ''
    return [text.shortLabel(progress), waited].filter(Boolean).join(' · ')
  }
  if (checkProblem.value) return checkProblem.value
  if (progress.state === 'done' && props.item.hitCut) return ut('k_hit_cut_done')
  if (progress.state === 'done') return props.time
  return text.stateLabel(progress)
})

/** 当下最该点的按钮（最多两个） */
const primary = computed<Array<{ action: LivePhotoCardAction; label: string; icon: any; strong?: boolean }>>(() => {
  const progress = p.value
  if (props.caps.canContinueVideo || props.caps.canRetryImage) {
    return [
      ...(props.caps.canContinueVideo ? [{ action: 'continueVideo' as const, label: t('lpTask.action.continueVideo'), icon: Play, strong: true }] : []),
      ...(props.caps.canRetryImage ? [{ action: 'retryImage' as const, label: t('lpTask.action.retryImage'), icon: RefreshCcw }] : []),
    ]
  }
  if (props.item.awaitingStillPick && props.caps.canPickStill) return [{ action: 'pickStill', label: ut('k_919d5fc558d2'), icon: Images, strong: true }]
  if (props.item.awaitingPlacement && props.caps.canPlacement) return [{ action: 'placement', label: ut('k_f893d4d9bb7e'), icon: Move, strong: true }]
  // 已完成：画面中间保留一个播放入口，底部只放「详情 / 打开文件 / 更多」，不再放实心按钮
  if (progress.state === 'done' && props.caps.hasVideo) {
    return [
      { action: 'details', label: t('lpTask.action.details'), icon: FileImage },
      { action: 'reveal', label: t('lpTask.action.reveal'), icon: FolderOpen },
    ]
  }
  if (props.item.waitingShot) return []
  if (progress.next === 'region' && props.caps.canRegion) return [{ action: 'region', label: t('lpTask.action.region'), icon: ScanLine, strong: true }]
  if (progress.state === 'paused') return [{ action: 'resume', label: t('lpTask.action.resume'), icon: Play, strong: true }]
  if (progress.state === 'failed') return [{ action: 'retry', label: t('lpTask.action.retry'), icon: RefreshCcw, strong: true }]
  return []
})

const processing = computed(() => props.item.packagingStatus === 'processing')
const menu = computed(() =>
  [
    { action: 'logs' as const, label: t('lpTask.action.logs'), icon: Logs, show: true },
    { action: 'play' as const, label: t('lpTask.action.play'), icon: Play, show: props.caps.hasVideo && !primary.value.some((x) => x.action === 'play'), testid: `live-photo-preview-${props.item.id}` },
    { action: 'subtitle' as const, label: t('lpTask.action.subtitle'), icon: Captions, show: props.caps.hasVideo },
    { action: 'revertSubtitle' as const, label: t('lpTask.action.revertSubtitle'), icon: Undo2, show: props.caps.hasAppliedSubtitle, disabled: props.caps.subtitleBusy },
    { action: 'reveal' as const, label: t('lpTask.action.reveal'), icon: FolderOpen, show: props.caps.hasVideo && !primary.value.some((x) => x.action === 'reveal'), testid: `live-photo-reveal-${props.item.id}` },
    { action: 'metadata' as const, label: t('lpTask.action.metadata'), icon: FileJson, show: props.caps.hasMetadata, testid: `live-photo-metadata-${props.item.id}` },
    { action: 'pickStill' as const, label: ut('k_5b14da148295'), icon: Images, show: Boolean(props.caps.canPickStill) && !primary.value.some((x) => x.action === 'pickStill'), testid: `live-photo-pick-still-${props.item.id}` },
    { action: 'placement' as const, label: ut('k_f893d4d9bb7e'), icon: Move, show: Boolean(props.caps.canPlacement) && !primary.value.some((x) => x.action === 'placement'), testid: `live-photo-placement-${props.item.id}` },
    { action: 'region' as const, label: t('lpTask.action.region'), icon: ScanLine, show: props.caps.canRegion && !primary.value.some((x) => x.action === 'region'), testid: `live-photo-region-${props.item.id}` },
    { action: 'retry' as const, label: t('lpTask.action.regenerate'), icon: RefreshCcw, show: !primary.value.some((x) => x.action === 'retry'), disabled: processing.value, testid: `live-photo-retry-${props.item.id}` },
    {
      action: (props.item.autoFlowStatus?.paused ? 'resume' : 'pause') as LivePhotoCardAction,
      label: props.item.autoFlowStatus?.paused ? t('lpTask.action.resume') : t('lpTask.action.pause'),
      icon: props.item.autoFlowStatus?.paused ? Play : Pause,
      show: props.item.packagingStatus !== 'completed' && !primary.value.some((x) => x.action === 'resume'),
    },
    {
      action: 'mixExclude' as const,
      label: props.item.mixExcluded ? ut('k_946e6ca6c16f') : ut('k_c8bf5fecd332'),
      icon: props.item.mixExcluded ? Undo2 : EyeOff,
      show: Boolean(props.caps.canMix),
      testid: `live-photo-mix-exclude-${props.item.id}`,
    },
  ].filter((entry) => entry.show),
)

function run(action: LivePhotoCardAction) {
  menuOpen.value = false
  emit('action', action)
}

function onDocClick(event: MouseEvent) {
  if (!(event.target as HTMLElement)?.closest?.(`[data-lpc-menu="${props.item.id}"]`)) menuOpen.value = false
}
function toggleMenu() {
  menuOpen.value = !menuOpen.value
  if (menuOpen.value) setTimeout(() => document.addEventListener('click', onDocClick, { once: true }), 0)
}
onBeforeUnmount(() => document.removeEventListener('click', onDocClick))
</script>

<template>
  <article class="lpc" :class="[tone, { 'is-on': selected, 'is-list': list, 'is-mix-off': caps.canMix && item.mixExcluded }]" :data-testid="`live-photo-item-${item.id}`">
    <div class="lpc__media">
      <button class="lpc__thumb" type="button" :aria-label="caps.hasVideo ? t('lpTask.action.play') : t('lpTask.action.details')" @click="run(caps.hasVideo ? 'play' : 'details')">
        <img v-if="thumb" :src="thumb" alt="" loading="lazy" decoding="async" @error="broken.push(thumb)" />
        <FileImage v-else :size="22" />
        <span v-if="caps.hasVideo" class="lpc__play" aria-hidden="true"><Play :size="16" /></span>
      </button>
      <label class="lpc__check" :title="t('lpTask.action.select')">
        <input :data-testid="`live-photo-select-${item.id}`" type="checkbox" :checked="selected" @change="run('select')" />
      </label>
      <span class="lpc__badges">
        <span v-if="caps.canMix && item.mixExcluded" class="lpc__badge lpc__badge--off" :title="item.mixCheck && !item.mixCheck.same ? ut('k_bf03e3fc2fea', [item.mixCheck.reason]) : ut('k_04238ba49f74')">{{ ut('k_a3e5c2a6e885') }}</span>
        <span v-if="item.shotGroup" class="lpc__badge" :title="ut('k_shot_group_badge_tip')">{{ ut(`k_shot_${item.shotGroup.key}`) }}</span>
        <span v-if="caps.hasSubtitle" class="lpc__badge">{{ t('lpTask.detail.withSubtitle') }}</span>
      </span>
    </div>

    <div class="lpc__body">
      <div class="lpc__head">
        <h3 :title="title">{{ title }}</h3>
        <span class="lpc__state"><i />{{ stateText }}</span>
      </div>
      <p class="lpc__sub" :title="sub">{{ sub }}</p>
      <!-- 进度条只在进行中显示，完成后移除（规范 11） -->
      <ol v-if="p.state !== 'done'" class="lpc__steps" :aria-label="p.steps.map((s) => t(`lpTask.step.${s.key}`)).join(' → ')">
        <li v-for="step in p.steps" :key="step.key" :class="`is-${step.state}`" :title="t(`lpTask.step.${step.key}`)" />
      </ol>
      <ol v-if="pasteSteps" class="lpc__paste" :aria-label="ut('k_07afca88796d')">
        <li v-for="step in pasteSteps" :key="step.label" :class="`is-${step.state}`">{{ step.label }}</li>
      </ol>
      <p class="lpc__line" :class="{ 'is-err': p.failure && p.state === 'failed', 'is-warn': checkProblem || (p.failure && p.state !== 'failed') }" :title="p.failure?.detail || line">
        <AlertTriangle v-if="p.failure || checkProblem" :size="12" /><Clock3 v-else :size="12" />
        <span>{{ line }}</span>
      </p>
    </div>

    <footer class="lpc__foot" :class="{ 'is-tight': primary.length > 1 && primary[0]?.strong }">
      <button
        v-for="btn in primary"
        :key="btn.action"
        class="vg-btn vg-btn--xs"
        :class="btn.strong ? 'vg-btn--primary' : 'vg-btn--ghost'"
        type="button"
        :data-testid="btn.action === 'retry' || btn.action === 'retryImage' ? `live-photo-retry-${item.id}` : btn.action === 'play' ? `live-photo-preview-${item.id}` : btn.action === 'details' ? `live-photo-details-${item.id}` : btn.action === 'reveal' ? `live-photo-reveal-${item.id}` : undefined"
        :disabled="(btn.action === 'retry' || btn.action === 'retryImage') && processing"
        @click.stop="run(btn.action)"
      >
        <component :is="btn.icon" :size="12" />{{ btn.label }}
      </button>
      <button v-if="primary.length < 2" class="vg-btn vg-btn--xs vg-btn--ghost" type="button" :data-testid="`live-photo-details-${item.id}`" @click.stop="run('details')">{{ t('lpTask.action.details') }}</button>
      <span class="lpc__spacer" />
      <div class="vg-menu-wrap" :data-lpc-menu="item.id">
        <button class="vg-icon-btn vg-icon-btn--sm" type="button" :aria-label="t('lpTask.action.more')" :title="t('lpTask.action.more')" :aria-expanded="menuOpen" :data-testid="`live-photo-more-${item.id}`" @click.stop="toggleMenu">
          <MoreHorizontal :size="15" />
        </button>
        <div v-if="menuOpen" class="vg-menu vg-menu--up lpc__menu" role="menu">
          <button v-if="primary.length >= 2 && !primary.some((x) => x.action === 'details')" type="button" role="menuitem" @click="run('details')"><FileImage :size="14" />{{ t('lpTask.action.details') }}</button>
          <button v-for="entry in menu" :key="entry.action" type="button" role="menuitem" :data-testid="entry.testid" :disabled="entry.disabled" @click="run(entry.action)">
            <component :is="entry.icon" :size="14" />{{ entry.label }}
          </button>
          <span class="lpc__menu-sep" />
          <button type="button" role="menuitem" class="danger" :data-testid="`live-photo-remove-${item.id}`" @click="run('delete')"><Trash2 :size="14" />{{ t('lpTask.action.delete') }}</button>
        </div>
      </div>
    </footer>
  </article>
</template>

<style scoped>
.lpc { position: relative; display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); transition: border-color var(--km-fast) var(--km-ease); }
.lpc:hover { border-color: var(--km-control); }
.lpc.is-on { border-color: var(--km-brand); box-shadow: inset 0 0 0 1px var(--km-brand); }
.lpc__media { position: relative; border-radius: 12px 12px 0 0; overflow: hidden; }
.lpc__thumb { position: relative; display: grid; place-items: center; width: 100%; aspect-ratio: 4 / 5; padding: 0; border: 0; background: var(--theme-panel-soft); color: var(--theme-text-muted); cursor: pointer; }
.lpc__thumb img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.lpc__play { position: relative; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 50%; background: color-mix(in srgb, var(--km-panel) 82%, transparent); color: var(--km-text); transition: background var(--km-fast) var(--km-ease); }
.lpc__thumb:hover .lpc__play { background: var(--km-brand); color: var(--km-ink); }
.lpc__check { position: absolute; top: 8px; left: 8px; display: grid; place-items: center; width: 24px; height: 24px; border-radius: 6px; background: rgba(0, 0, 0, .45); cursor: pointer; }
.lpc__badges { position: absolute; top: 8px; right: 8px; display: flex; gap: 4px; }
.lpc__badge { padding: 2px 7px; border-radius: 6px; background: rgba(0, 0, 0, .55); color: #fff; font-size: 12px; }
.lpc__badge--off { background: var(--km-neutral-bg); color: var(--km-neutral); }
.lpc.is-mix-off .lpc__thumb img { opacity: .45; filter: grayscale(.6); }

.lpc__body { display: flex; flex-direction: column; gap: 6px; padding: 11px 13px 10px; min-width: 0; flex: 1; }
.lpc__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.lpc__head h3 { min-width: 0; margin: 0; font-size: 14px; font-weight: 600; color: var(--km-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lpc__state { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; font-size: 12px; font-weight: 500; color: var(--km-muted); white-space: nowrap; }
.lpc__state i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.is-ok .lpc__state { color: var(--km-success); }
.is-err .lpc__state { color: var(--km-danger); }
.is-warn .lpc__state { color: var(--km-warning); }
.is-run .lpc__state { color: var(--km-info); }
.is-run .lpc__state i { animation: lpc-pulse 1.6s ease-in-out infinite; }
@keyframes lpc-pulse { 50% { opacity: .35; } }
.lpc__sub { margin: 0; font-size: 12px; color: var(--km-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.lpc__steps { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 3px; margin: 4px 0 0; padding: 0; list-style: none; }
.lpc__steps li { height: 4px; border-radius: 2px; background: var(--km-line); }
.lpc__steps li.is-done { background: var(--km-info); }
.lpc__steps li.is-active { background: var(--km-selected); background-size: 200% 100%; animation: lpc-flow 1.8s linear infinite; }
.lpc__steps li.is-failed { background: var(--km-danger); }
.is-warn .lpc__steps li.is-failed { background: var(--km-warning); }
@keyframes lpc-flow { from { background-position: 100% 0; } to { background-position: 0 0; } }

.lpc__paste { display: flex; flex-wrap: wrap; gap: 2px 8px; margin: 0; padding: 0; list-style: none; font-size: 12px; color: var(--theme-text-muted); }
.lpc__paste li { display: inline-flex; align-items: center; gap: 4px; }
.lpc__paste li::before { content: ''; width: 5px; height: 5px; border-radius: 50%; background: var(--theme-divider); }
.lpc__paste li.is-done::before { background: var(--vg-accent); }
.lpc__paste li.is-active { color: var(--theme-text); font-weight: 600; }
.lpc__paste li.is-active::before { background: var(--vg-blue); }
/* 时间、阶段说明：灰色辅助文字 */
.lpc__line { display: flex; align-items: center; gap: 5px; min-width: 0; margin: 0; font-size: 12px; color: var(--km-muted); font-variant-numeric: tabular-nums; }
.lpc__line svg { flex-shrink: 0; color: var(--km-muted); }
.lpc__line span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lpc__line.is-err, .lpc__line.is-err svg { color: var(--km-danger); }
.lpc__line.is-warn, .lpc__line.is-warn svg { color: var(--km-warning); }

.lpc__foot { display: flex; align-items: center; gap: 4px; padding: 8px 10px; border-top: 1px solid var(--km-line); }
.lpc:not(.is-list) .lpc__foot { flex-wrap: wrap; }
/* 两个都是带字的操作：去掉图标，免得把「更多」挤出卡片 */
.lpc:not(.is-list) .lpc__foot.is-tight > .vg-btn svg, .lpc:not(.is-list) .lpc__foot.is-tight > .lpc__spacer { display: none; }
.lpc:not(.is-list) .lpc__foot.is-tight > .vg-btn { padding: 0 8px; }
.lpc:not(.is-list) .lpc__foot.is-tight > .vg-menu-wrap { margin-left: auto; }
.lpc__spacer { flex: 1; }
.lpc__menu { min-width: 170px; }
.lpc__menu-sep { height: 1px; margin: 4px 2px; background: var(--km-line); }

/* 列表视图：像 tk创意室的表格，一行一个任务。外层 media / body 拆开（display: contents），各部分按列摆 */
.lpc.is-list { display: grid; grid-template-columns: var(--lp-list-cols); grid-template-areas: "check thumb head steps time foot" "check thumb sub paste time foot"; column-gap: 14px; row-gap: 4px; align-items: center; padding: 12px 20px; border: 0; border-bottom: 1px solid var(--theme-divider); border-radius: 0; background: transparent; }
.lpc.is-list:hover { background: color-mix(in srgb, var(--theme-text) 3%, transparent); }
.lpc.is-list.is-on { box-shadow: none; background: var(--vg-accent-soft); }
.lpc.is-list .lpc__media, .lpc.is-list .lpc__body { display: contents; }
.lpc.is-list .lpc__check { position: static; grid-area: check; justify-self: start; background: transparent; }
.lpc.is-list .lpc__thumb { grid-area: thumb; width: 56px; height: 70px; aspect-ratio: auto; border-radius: 8px; overflow: hidden; }
.lpc.is-list .lpc__play { width: 26px; height: 26px; }
.lpc.is-list .lpc__play svg { width: 12px; height: 12px; }
.lpc.is-list .lpc__badges { display: none; }
.lpc.is-list .lpc__head { grid-area: head; justify-content: flex-start; align-self: end; }
.lpc.is-list .lpc__head h3 { font-size: 16px; }
.lpc.is-list .lpc__state { padding: 2px 8px; border-radius: 6px; background: color-mix(in srgb, currentColor 14%, transparent); }
.lpc.is-list .lpc__sub { grid-area: sub; align-self: start; }
.lpc.is-list .lpc__steps { grid-area: steps; margin: 0; align-self: end; }
.lpc.is-list .lpc__paste { grid-area: paste; align-self: start; }
.lpc.is-list .lpc__line { grid-area: time; }
.lpc.is-list .lpc__foot { grid-area: foot; flex-wrap: wrap; justify-content: flex-end; padding: 0; border: 0; }
.lpc.is-list .lpc__spacer { display: none; }
@media (max-width: 1320px) {
  .lpc.is-list .lpc__head { flex-wrap: wrap; gap: 4px 8px; }
  .lpc.is-list .lpc__head h3 { max-width: 100%; }
  .lpc.is-list .lpc__foot > .vg-btn svg { display: none; }
}
</style>
