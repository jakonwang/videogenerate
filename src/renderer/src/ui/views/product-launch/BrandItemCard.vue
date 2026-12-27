<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, Check, Images, LoaderCircle, PenLine, Plus, RefreshCw, Star, Store, Trash2, Undo2, X } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import { BRAND_MAX_COVERS, BRAND_MAX_SPECS, type BrandCopy, type BrandItemView, type BrandTemplate } from '../../../../../shared/brandTemplates'
import { drawnOptions, isMultiLineup } from '../../../../../shared/brandLineup'

/** 品牌模板 · 一个商品的整套图：看图、重出单张、换首图、改图上的字 */
const props = defineProps<{ item: BrandItemView; templates: BrandTemplate[]; selected: boolean; busy: boolean; templateName: (template: BrandTemplate | undefined) => string }>()
const emit = defineEmits<{ toggle: []; view: [viewer: { images: string[]; index: number; title: string }]; act: [work: () => Promise<unknown>]; remove: []; restore: []; editor: []; lineup: [] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.brand.${key}`, params)

const STATUS_PILL: Record<string, string> = { confirm: 'vg-pill--amber', queued: '', running: 'vg-pill--blue', done: 'vg-pill--green', partial: 'vg-pill--amber', failed: 'vg-pill--red' }
const SWAP_PILL: Record<string, string> = { queued: '', running: 'vg-pill--blue', review: 'vg-pill--amber', done: 'vg-pill--green', failed: 'vg-pill--red', restored: '' }
const swapping = computed(() => props.item.liveSwap?.status === 'queued' || props.item.liveSwap?.status === 'running')
const working = computed(() => props.item.status === 'queued' || props.item.status === 'running')
const shots = computed(() => Object.entries(props.item.shots).map(([key, state]) => ({ key, ...state, output: props.item.outputs.find((output) => output.key === key)?.path || '' })))
const details = computed(() => props.item.outputs.filter((output) => output.kind === 'detail'))
const images = computed(() => [...shots.value.map((shot) => shot.output).filter(Boolean), ...details.value.map((output) => output.path)])
const firstCover = computed(() => shots.value.find((shot) => shot.shot === 'cover')?.key)
const finished = computed(() => shots.value.filter((shot) => shot.status === 'done').length)
const warnings = computed(() => shots.value.filter((shot) => shot.check === 'warn').length)
const otherTemplates = computed(() => (shots.value.filter((shot) => shot.shot === 'cover').length >= BRAND_MAX_COVERS ? [] : props.templates.filter((template) => !props.item.shots[`cover:${template.id}`])))
const title = computed(() => props.item.copy?.name || props.item.name)
const optionName = (id?: string) => (isMultiLineup(props.item.lineup) ? props.item.lineup!.options.find((option) => option.id === id)?.name || '' : '')
const labelOf = (shot: { shot: string; templateId: string; optionId?: string; part?: number }) => {
  if (shot.shot === 'cover') return props.templateName(props.templates.find((template) => template.id === shot.templateId))
  if (shot.shot === 'option') return optionName(shot.optionId)
  if (shot.shot === 'part') return k('partShot', { name: k(`lineup.category.${props.item.lineup?.parts[shot.part || 0]?.category || 'other'}`) })
  const name = ['wear', 'hold'].includes(shot.shot) ? optionName(shot.optionId) : ''
  return name ? `${k(`shot.${shot.shot}`)} · ${name}` : k(`shot.${shot.shot}`)
}
/** 一行说清楚认出了什么：2 个颜色：粉、白 · 一套 2 件：项链、手链 · 出 9 张图 */
const found = computed(() => {
  const lineup = props.item.lineup
  const options = drawnOptions(lineup)
  if (!lineup) return ''
  const separator = k('lineup.separator')
  const packs = lineup.options.filter((option) => option.kind === 'pack').length
  return [
    k('lineup.foundOptions', { count: options.length || 1, names: options.map((option) => option.name).join(separator) }),
    lineup.set ? k('lineup.foundSet', { count: lineup.parts.length, names: lineup.parts.map((part) => k(`lineup.category.${part.category}`)).join(separator) }) : '',
    packs ? k('lineup.foundPacks', { count: packs }) : '',
    props.item.awaiting ? k('lineup.willDraw', { count: shots.value.length }) : '',
  ].filter(Boolean).join(' · ')
})
const open = (path: string) => emit('view', { images: images.value, index: Math.max(0, images.value.indexOf(path)), title: title.value })

const editing = ref(false)
const copy = ref<BrandCopy | null>(null)
const FIELDS = [
  { key: 'name', max: 40 },
  { key: 'moodTitle', max: 40 },
  { key: 'moodText', max: 180 },
  { key: 'craftTitle', max: 50 },
  { key: 'craftText', max: 130 },
] as const
function edit() {
  copy.value = JSON.parse(JSON.stringify(props.item.copy))
  editing.value = true
}
watch(() => props.item.id, () => { editing.value = false })
function save() {
  const value: BrandCopy = JSON.parse(JSON.stringify(copy.value))
  editing.value = false
  emit('act', () => window.api.brandTemplates.updateCopy({ id: props.item.id, copy: value }))
}
const redo = (key?: string) => emit('act', () => window.api.brandTemplates.retry({ id: props.item.id, key }))
const startDrawing = () => emit('act', () => window.api.brandTemplates.confirmLineup({ ids: [props.item.id] }))
const setCover = (key: string) => emit('act', () => window.api.brandTemplates.setCover({ id: props.item.id, key }))
function addCover(event: Event) {
  const select = event.target as HTMLSelectElement
  const templateId = select.value
  select.value = ''
  if (templateId) emit('act', () => window.api.brandTemplates.addCover({ id: props.item.id, templateId }))
}
</script>

<template>
  <article class="vg-card bic" :class="{ 'is-on': selected }" data-testid="brand-item">
    <header class="bic__head">
      <input type="checkbox" :checked="selected" :disabled="working || !item.outputs.length" :aria-label="title" @change="emit('toggle')" />
      <img :src="thumbnailUrl(item.refs[0] || item.sourceImages[0], 80)" alt="" class="bic__ref" :title="k('refImage')" />
      <span class="bic__name"><b>{{ title }}</b><small>{{ item.name }}</small></span>
      <span class="vg-pill vg-pill--dot" :class="STATUS_PILL[item.status]"><LoaderCircle v-if="item.status === 'running'" :size="11" class="vg-spin" />{{ k(`status.${item.status}`, { done: finished, total: shots.length }) }}</span>
      <span v-if="warnings" class="vg-pill vg-pill--amber"><AlertTriangle :size="11" />{{ k('warnCount', { count: warnings }) }}</span>
      <span v-if="item.appliedAt" class="vg-pill vg-pill--accent"><Check :size="11" />{{ k('inDraft') }}</span>
      <span v-if="item.live" class="vg-pill" :class="SWAP_PILL[item.liveSwap?.status || '']" data-testid="brand-live-status"><LoaderCircle v-if="swapping" :size="11" class="vg-spin" /><Store v-else :size="11" />{{ item.liveSwap ? k(`live.status.${item.liveSwap.status}`) : item.live.shopName }}</span>
      <span class="bic__actions">
        <select v-if="otherTemplates.length && !working && item.copy && !item.awaiting" class="vg-select vg-select--sm" :disabled="busy" :aria-label="k('addCover')" @change="addCover"><option value="">{{ k('addCover') }}</option><option v-for="template in otherTemplates" :key="template.id" :value="template.id">{{ templateName(template) }}</option></select>
        <button v-if="item.copy && !item.awaiting" type="button" class="vg-btn vg-btn--sm" :disabled="busy || working" data-testid="brand-lineup-open" @click="emit('lineup')"><Images :size="13" />{{ k('lineup.open') }}</button>
        <button v-if="item.copy && !item.awaiting" type="button" class="vg-btn vg-btn--sm" :disabled="busy || working" data-testid="brand-edit-copy" @click="editing ? (editing = false) : edit()"><PenLine :size="13" />{{ k('editCopy') }}</button>
        <button v-if="item.liveSwap && ['review', 'done'].includes(item.liveSwap.status)" type="button" class="vg-btn vg-btn--sm" :disabled="busy" v-need="['products','editShopProducts']" data-testid="brand-live-restore" @click="emit('restore')"><Undo2 :size="13" />{{ k('live.restore') }}</button>
        <button v-if="item.appliedAt" type="button" class="vg-btn vg-btn--sm" @click="emit('editor')">{{ k('openDraft') }}</button>
        <button type="button" class="vg-icon-btn vg-icon-btn--sm" v-need="'exportDelete'" :aria-label="k('delete')" :disabled="busy" @click="emit('remove')"><Trash2 :size="14" /></button>
      </span>
    </header>

    <div v-if="item.copyError || item.composeError" class="vg-notice vg-notice--danger"><span>{{ item.copyError || item.composeError }}</span><button type="button" class="vg-btn vg-btn--sm" :disabled="busy" @click="redo()"><RefreshCw :size="13" />{{ k('retry') }}</button></div>

    <div v-if="item.awaiting" class="bic__found" data-testid="brand-found">
      <span class="bic__found-photos"><img v-for="option in drawnOptions(item.lineup)" :key="option.id" :src="thumbnailUrl(option.photos[0], 120)" :alt="option.name" :title="option.name" /></span>
      <span><b>{{ found }}</b><small>{{ k('lineup.check') }}</small></span>
      <button type="button" class="vg-btn vg-btn--sm" :disabled="busy" data-testid="brand-lineup-edit" @click="emit('lineup')">{{ k('lineup.fix') }}</button>
      <button type="button" class="vg-btn vg-btn--primary vg-btn--sm" :disabled="busy" data-testid="brand-lineup-ok" @click="startDrawing()">{{ k('lineup.right') }}</button>
    </div>
    <p v-else-if="isMultiLineup(item.lineup)" class="bic__line">{{ found }}</p>

    <div v-if="item.liveSwap?.error" class="vg-notice vg-notice--danger"><span>{{ item.liveSwap.error }}</span></div>
    <div v-else-if="item.liveSwap?.status === 'review' && item.liveSwap.checkedAt" class="vg-notice"><span>{{ k('live.stillWaiting') }}</span></div>

    <form v-if="editing && copy" class="bic__form" @submit.prevent="save">
      <p>{{ k('editHint') }}</p>
      <label v-for="field in FIELDS" :key="field.key" :class="{ 'is-wide': field.max > 100 }"><span>{{ k(`field.${field.key}`) }}</span><input v-model="copy[field.key]" class="vg-input vg-input--sm" :maxlength="field.max" /></label>
      <div class="bic__specs">
        <span>{{ k('specs') }}</span>
        <div v-for="(spec, index) in copy.specs" :key="index"><input v-model="spec.label" class="vg-input vg-input--sm" :placeholder="k('specLabel')" maxlength="28" /><input v-model="spec.value" class="vg-input vg-input--sm" :placeholder="k('specValue')" maxlength="60" /><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('remove')" @click="copy.specs.splice(index, 1)"><X :size="13" /></button></div>
        <button v-if="copy.specs.length < BRAND_MAX_SPECS" type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="copy.specs.push({ label: '', value: '' })"><Plus :size="13" />{{ k('addSpec') }}</button>
      </div>
      <div class="bic__form-foot"><button type="button" class="vg-btn vg-btn--sm" @click="editing = false">{{ k('cancel') }}</button><button type="submit" class="vg-btn vg-btn--primary vg-btn--sm" :disabled="busy || !copy.name.trim()">{{ k('saveCopy') }}</button></div>
    </form>

    <div v-if="!item.awaiting" class="bic__images">
      <figure v-for="shot in shots" :key="shot.key" class="bic__img" :class="{ 'is-warn': shot.check === 'warn', 'is-cover': shot.key === firstCover }">
        <button v-if="shot.output" type="button" class="bic__pic" @click="open(shot.output)"><img :src="thumbnailUrl(shot.output, 220)" alt="" /></button>
        <span v-else class="bic__pic bic__pic--wait"><AlertTriangle v-if="shot.status === 'failed'" :size="18" /><LoaderCircle v-else :size="18" :class="{ 'vg-spin': shot.status === 'running' || working }" /><small>{{ shot.status === 'failed' ? shot.error : k(`shotStatus.${shot.status}`) }}</small></span>
        <figcaption>
          <span><Star v-if="shot.key === firstCover" :size="11" />{{ labelOf(shot) }}</span>
          <small v-if="shot.ownModel" class="bic__own" data-testid="brand-own-model">{{ shot.ownModel }}</small>
          <template v-if="!working">
            <button v-if="shot.shot === 'cover' && shot.key !== firstCover && shot.status === 'done'" type="button" :title="k('setCover')" :aria-label="k('setCover')" :disabled="busy" @click="setCover(shot.key)"><Star :size="12" /></button>
            <button type="button" :title="k('redo')" :aria-label="k('redo')" :disabled="busy" @click="redo(shot.key)"><RefreshCw :size="12" /></button>
          </template>
        </figcaption>
        <p v-if="shot.check === 'warn' || (shot.status === 'done' && !shot.check && shot.note)" class="bic__warn">{{ shot.note || k('warnDefault') }}</p>
      </figure>
      <span v-if="details.length" class="bic__split" />
      <figure v-for="output in details" :key="output.key" class="bic__img bic__img--long">
        <button type="button" class="bic__pic" @click="open(output.path)"><img :src="thumbnailUrl(output.path, 220)" alt="" /></button>
        <figcaption><span>{{ k(`detail.${output.key}`) }}</span></figcaption>
      </figure>
    </div>
  </article>
</template>

<style scoped>
.bic { display: flex; flex-direction: column; gap: 12px; padding: 12px 16px 14px; }
.bic.is-on { border-color: color-mix(in srgb, var(--theme-accent) 55%, transparent); }
.bic__head { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.bic__ref { width: 40px; height: 40px; border-radius: 8px; object-fit: cover; background: #fff; }
.bic__name { display: flex; flex-direction: column; gap: 2px; min-width: 0; max-width: 320px; font-size: 14px; color: var(--theme-text); }
.bic__name b, .bic__name small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bic__name small { font-size: 12px; color: var(--theme-text-muted); }
.bic__actions { display: flex; align-items: center; gap: 8px; margin-left: auto; }
.bic__actions .vg-select { width: auto; max-width: 170px; }
/* 等确认的一行：认出了什么 + 对不对 */
.bic__found { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 12px; border-radius: var(--km-radius-md); background: var(--km-raised); }
.bic__found > span:nth-child(2) { display: flex; flex: 1; flex-direction: column; gap: 4px; min-width: 220px; font-size: 14px; color: var(--km-text); }
.bic__found b { font-weight: 600; }
.bic__found small, .bic__line { font-size: 12px; color: var(--km-muted); }
.bic__found-photos { display: flex; flex-wrap: wrap; gap: 6px; }
.bic__found-photos img { width: 56px; height: 56px; border-radius: var(--km-radius-md); object-fit: cover; }
.bic__line { margin: 0; }
.bic__images { display: flex; gap: 10px; overflow-x: auto; padding-bottom: 4px; }
.bic__img { display: flex; flex: 0 0 168px; flex-direction: column; gap: 6px; width: 168px; margin: 0; }
.bic__img--long { flex-basis: 101px; width: 101px; }
.bic__pic { display: block; width: 100%; height: 168px; padding: 0; overflow: hidden; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-input); cursor: zoom-in; }
.bic__img.is-cover .bic__pic { border-color: var(--theme-accent); }
.bic__img.is-warn .bic__pic { border-color: var(--theme-warning-text); }
.bic__pic img { display: block; width: 100%; height: 100%; object-fit: cover; }
.bic__pic--wait { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; box-sizing: border-box; padding: 10px; color: var(--theme-text-muted); cursor: default; }
.bic__pic--wait small { display: -webkit-box; overflow: hidden; font-size: 12px; line-height: 1.45; text-align: center; -webkit-box-orient: vertical; -webkit-line-clamp: 4; }
.bic__img figcaption { display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--theme-text-secondary); }
.bic__img figcaption span { display: flex; flex: 1; align-items: center; gap: 4px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bic__img figcaption button { display: grid; place-items: center; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 6px; background: var(--theme-control); color: var(--theme-text-secondary); cursor: pointer; }
.bic__img figcaption button:disabled { opacity: .4; cursor: default; }
.bic__own { flex: none; padding: 1px 6px; border-radius: 6px; background: var(--theme-control); font-size: 12px; color: var(--theme-text-muted); }
.bic__warn { margin: 0; font-size: 12px; line-height: 1.4; color: var(--theme-warning-text); }
.bic__split { flex: 0 0 1px; margin: 0 4px; background: var(--theme-divider); }
.bic__form { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; padding: 14px; border-radius: 8px; background: var(--theme-panel-soft); }
.bic__form > p { grid-column: 1 / -1; margin: 0; font-size: 12px; color: var(--theme-text-muted); }
.bic__form label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--theme-text-muted); }
.bic__form label.is-wide { grid-column: span 2; }
.bic__specs { display: flex; grid-column: 1 / -1; flex-direction: column; align-items: flex-start; gap: 6px; font-size: 12px; color: var(--theme-text-muted); }
.bic__specs > div { display: grid; grid-template-columns: 200px 320px auto; gap: 8px; }
.bic__form-foot { display: flex; grid-column: 1 / -1; justify-content: flex-end; gap: 8px; }
@media (max-width: 900px) { .bic__form { grid-template-columns: 1fr; } .bic__form label.is-wide { grid-column: auto; } .bic__specs > div { grid-template-columns: 1fr 1fr auto; } }
</style>
