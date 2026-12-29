<script setup lang="ts">
import { vFloatMenu } from '@/lib/floatMenu'
import { vNeed } from '@/lib/teamNeed'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, ChevronDown, CircleAlert, CircleCheck, Clapperboard, Ellipsis, FileText, GalleryVertical, Images, ListChecks, LoaderCircle, PenLine, RefreshCw, Star, Trash2, Undo2 } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import { BRAND_MAX_COVERS, usableOutputs, type BrandTemplate } from '../../../../../shared/brandTemplates'
import { drawnOptions, isMultiLineup } from '../../../../../shared/brandLineup'
import { LAUNCH_STAGES } from '../../../../../shared/productLaunch'
import LaunchPickPanel from './LaunchPickPanel.vue'
import { confirmRetry } from './launchRedo'
import { canApprove, hasRealPhoto, heldOf, isReady, isWorking, realPhotoOf, shotsOf, type ProgressRow, type ProgressShot } from './progressRows'

/** 商品管理 · 进度的一条：等你看图的把实拍图和新图并排放，其他的收成一行，点开也能看图 */
const props = defineProps<{ row: ProgressRow; templates: BrandTemplate[]; templateName: (template: BrandTemplate | undefined) => string; selected: boolean; busy: boolean }>()
const emit = defineEmits<{
  toggle: []
  view: [viewer: { images: string[]; index: number; title: string }]
  act: [work: () => Promise<unknown>]
  approve: []
  lineup: []
  copy: []
  export: []
  remove: []
  restore: []
  draft: [draftId: string]
  publish: [draftId: string]
  job: [jobId: string]
  inbox: []
}>()
const { t } = useI18n()
const p = (key: string, params: Record<string, unknown> = {}) => t(`listing.progress.${key}`, params)
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.brand.${key}`, params)

const brandApi = window.api.brandTemplates
const launchApi = window.api.productLaunch
const TONE = { making: 'info', look: 'warning', review: 'info', failed: 'danger', done: 'success' } as const
const brand = computed(() => props.row.brand)
const working = computed(() => isWorking(brand.value))
const looking = computed(() => props.row.state === 'look')
const opened = ref(false)
const showImages = computed(() => Boolean(brand.value && !brand.value.awaiting && (opened.value || (looking.value && props.row.need !== 'info'))))
const shots = computed(() => (brand.value ? shotsOf(brand.value) : []))
const real = computed(() => realPhotoOf(props.row))
const details = computed(() => (brand.value ? usableOutputs(brand.value).filter((output) => output.kind === 'detail') : []))
const done = computed(() => shots.value.filter((shot) => shot.status === 'done').length)
const held = computed(() => heldOf(brand.value).length)
const title = computed(() => props.row.name || brand.value?.copy?.name || '')
const draftId = computed(() => props.row.draft?.id || props.row.item?.publish?.listings.find((entry) => entry.draftId)?.draftId || (props.row.kind === 'images' ? brand.value?.draftId : '') || '')
const pathOf = (shot: ProgressShot) => shot.output || shot.path || ''
const gallery = computed(() => [real.value, ...shots.value.map(pathOf), ...details.value.map((output) => output.path)].filter(Boolean))
const open = (path: string, list = gallery.value) => emit('view', { images: list, index: Math.max(0, list.indexOf(path)), title: title.value })

const optionName = (id?: string) => (isMultiLineup(brand.value?.lineup) ? brand.value!.lineup!.options.find((option) => option.id === id)?.name || '' : '')
const firstCover = computed(() => shots.value.find((shot) => shot.shot === 'cover')?.key)
function labelOf(shot: ProgressShot) {
  if (shot.shot === 'cover') {
    const style = shot.look ? t(`listing.brand.look.${shot.look}`) : props.templateName(props.templates.find((template) => template.id === shot.templateId))
    return `${shot.key === firstCover.value ? k('shot.cover') : p('spareCover')} · ${style}`
  }
  if (shot.shot === 'option') return optionName(shot.optionId)
  if (shot.shot === 'part') return k('partShot', { name: k(`lineup.category.${brand.value?.lineup?.parts[shot.part || 0]?.category || 'other'}`) })
  const name = ['wear', 'hold'].includes(shot.shot) ? optionName(shot.optionId) : ''
  return name ? `${k(`shot.${shot.shot}`)} · ${name}` : k(`shot.${shot.shot}`)
}

/** 等确认的一行：2 个颜色：粉、白 · 一套 2 件：项链、手链 · 出 9 张图 */
const found = computed(() => {
  const lineup = brand.value?.lineup
  if (!lineup) return ''
  const options = drawnOptions(lineup)
  const separator = k('lineup.separator')
  const packs = lineup.options.filter((option) => option.kind === 'pack').length
  return [
    k('lineup.foundOptions', { count: options.length || 1, names: options.map((option) => option.name).join(separator) }),
    lineup.set ? k('lineup.foundSet', { count: lineup.parts.length, names: lineup.parts.map((part) => k(`lineup.category.${part.category}`)).join(separator) }) : '',
    packs ? k('lineup.foundPacks', { count: packs }) : '',
    brand.value?.awaiting ? k('lineup.willDraw', { count: shots.value.length }) : '',
  ].filter(Boolean).join(' · ')
})

const stage = computed(() => (props.row.item ? LAUNCH_STAGES.find((key) => ['running', 'pending'].includes(props.row.item!.stages[key]?.status)) : undefined))
const failedStage = computed(() => (props.row.item ? LAUNCH_STAGES.find((key) => props.row.item!.stages[key]?.status === 'failed') : undefined))
/** 名字后面的一句话：在哪个店、现在怎么样 */
const note = computed(() => {
  const { row } = props
  const shop = row.shops.map((entry) => entry.name).join('、')
  const swap = brand.value?.liveSwap?.status
  let text = ''
  if (row.state === 'making') text = working.value ? p('drawing', { done: done.value, total: shots.value.length }) : swap ? k(`live.status.${swap}`) : row.draft ? t('listing.status.running') : stage.value ? p('step', { step: t(`ai.launch.stage.${stage.value}`) }) : ''
  else if (row.need === 'images') text = held.value ? p(isReady(brand.value) ? 'heldSome' : 'heldCover', { count: held.value }) : row.kind === 'swap' ? p('onlyImages') : row.kind === 'new' ? p(Object.keys(row.item?.copy || {}).length ? 'copyReady' : 'copyNext') : p('imagesReady')
  else if (row.need === 'publish') text = p('toPublish')
  else if (row.need === 'info') text = row.error || p('needInfo')
  else if (row.need === 'colors') text = p('needColors')
  else if (row.state === 'review') text = p('platformReview')
  else if (row.state === 'done') text = swap ? k(`live.status.${swap}`) : row.kind === 'images' ? p(brand.value?.appliedAt ? 'inDraft' : 'imagesReady') : row.item?.publish?.listings[0] ? t(`ai.launch.listingStatus.${row.item.publish.listings[0].status}`) : p('stateText.done')
  if (row.job?.options.images && row.item?.stages.images.status === 'skipped') text = [text, p('usesOriginal')].filter(Boolean).join(' · ')
  return [shop, text].filter(Boolean).join(' · ')
})
/** 视频在审核收件箱等人看 */
const videosWaiting = computed(() => Boolean(props.row.item && props.row.item.stages.review?.status === 'done' && (!props.row.item.publish || props.row.item.publish.posts.some((post) => post.status === 'approval'))))

const redo = (key?: string) => emit('act', () => brandApi.retry({ id: brand.value!.id, key }))
const accept = (key: string) => emit('act', () => brandApi.acceptShot({ id: brand.value!.id, key, accepted: true }))
const skip = (key: string) => emit('act', () => brandApi.skipShot({ id: brand.value!.id, key }))
const setCover = (key: string) => emit('act', () => brandApi.setCover({ id: brand.value!.id, key }))
/** 拦下的都不要，用其余的 */
const skipHeld = () => emit('act', async () => { for (const key of heldOf(brand.value)) await brandApi.skipShot({ id: brand.value!.id, key }) })
const startDrawing = () => emit('act', () => brandApi.confirmLineup({ ids: [brand.value!.id] }))
const retryRow = async () => {
  const { row } = props
  if (row.item && failedStage.value) (await confirmRetry(failedStage.value, brand.value, p)) && emit('act', () => launchApi.retry({ jobId: row.job!.id, itemId: row.item!.id, stage: failedStage.value! }))
  else if (row.draft) emit('draft', row.draft.id)
  else if (brand.value?.liveSwap?.status === 'failed') emit('approve')
  else if (brand.value) redo()
}
const canReview = computed(() => Boolean(brandApi?.acceptShot))
const otherTemplates = computed(() => (!brand.value || shots.value.filter((shot) => shot.shot === 'cover').length >= BRAND_MAX_COVERS ? [] : props.templates.filter((template) => !brand.value!.shots[`cover:${template.id}`])))
const editable = computed(() => Boolean(brand.value?.copy && !brand.value.awaiting && !working.value))
const canRestore = computed(() => ['review', 'done'].includes(brand.value?.liveSwap?.status || ''))

/* ---- 更多 ---- */
const menu = ref(false)
const root = ref<HTMLElement | null>(null)
const outside = (event: PointerEvent) => { if (menu.value && !root.value?.querySelector('.pgc__menu')?.contains(event.target as Node)) menu.value = false }
const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') menu.value = false }
onMounted(() => { window.addEventListener('pointerdown', outside); window.addEventListener('keydown', onKey) })
onBeforeUnmount(() => { window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', onKey) })
function choose(work: () => void) {
  menu.value = false
  work()
}
</script>

<template>
  <article ref="root" class="pgc" :class="{ 'is-on': selected }" data-testid="progress-row" :data-state="row.state">
    <header class="pgc__head">
      <input v-if="brand" type="checkbox" :checked="selected" :disabled="working || !brand.outputs.length" :aria-label="title" @change="emit('toggle')" />
      <span v-else class="pgc__gap" />
      <button v-if="!showImages" type="button" class="pgc__thumb" :disabled="!row.thumb" :aria-label="title" @click="open(row.thumb, [row.thumb])"><img v-if="row.thumb" :src="thumbnailUrl(row.thumb, 96)" alt="" /><FileText v-else :size="18" /></button>
      <span class="pgc__name">
        <b :title="title">{{ title }}</b>
        <em class="km-tag neutral">{{ p(`kind.${row.kind}`) }}</em>
        <small :title="note">{{ note }}</small>
      </span>
      <span class="pgc__acts">
        <em v-if="!looking" class="km-tag" :class="TONE[row.state]"><LoaderCircle v-if="row.state === 'making'" :size="12" class="vg-spin" />{{ p(`stateText.${row.state}`) }}</em>
        <button v-if="videosWaiting" type="button" class="vg-btn vg-btn--sm" @click="emit('inbox')"><Clapperboard :size="14" />{{ p('videos') }}</button>
        <button v-if="row.state === 'failed'" type="button" class="vg-btn vg-btn--sm" :disabled="busy" data-testid="progress-retry" @click="retryRow"><RefreshCw :size="14" />{{ row.draft ? p('fix') : k('retry') }}</button>
        <button v-if="canRestore" type="button" class="vg-btn vg-btn--sm" :disabled="busy" v-need="['products','editShopProducts']" data-testid="brand-live-restore" @click="emit('restore')"><Undo2 :size="14" />{{ p('restore') }}</button>
        <template v-if="looking">
          <button v-if="row.need === 'images' && canReview && held && isReady(brand)" type="button" class="vg-btn vg-btn--sm" :disabled="busy" data-testid="progress-skip-held" @click="skipHeld">{{ p('skipHeld', { count: held }) }}</button>
          <button v-if="draftId && row.need !== 'info'" type="button" class="vg-btn vg-btn--sm" data-testid="progress-edit" @click="emit('draft', draftId)">{{ p('edit') }}</button>
          <button v-else-if="row.job && row.need !== 'info'" type="button" class="vg-btn vg-btn--sm" data-testid="progress-edit" @click="emit('job', row.job.id)">{{ p('info') }}</button>
          <button v-if="row.need === 'info'" type="button" class="vg-btn vg-btn--soft vg-btn--sm" data-testid="progress-fix" @click="draftId ? emit('draft', draftId) : row.job && emit('job', row.job.id)"><PenLine :size="14" />{{ p('fix') }}</button>
          <button v-else-if="row.need === 'publish'" type="button" class="vg-btn vg-btn--soft vg-btn--sm" data-testid="progress-publish" @click="emit('publish', draftId)">{{ p('publish') }}</button>
          <button v-else-if="row.need === 'images' && row.kind === 'images'" type="button" class="vg-btn vg-btn--soft vg-btn--sm" :disabled="busy || !brand?.outputs.length || (Boolean(brand.draftId) && !isReady(brand))" data-testid="progress-approve" @click="row.brand?.draftId ? emit('approve') : emit('export')"><Check :size="14" />{{ row.brand?.draftId ? p('toDraft') : k('export') }}</button>
          <button v-else-if="row.need === 'images'" type="button" class="vg-btn vg-btn--soft vg-btn--sm" :disabled="busy || !canApprove(row)" :title="canApprove(row) ? '' : p('notReady')" v-need="row.kind === 'swap' ? ['products','editShopProducts'] : false" data-testid="progress-approve" @click="emit('approve')"><Check :size="14" />{{ p('approve') }}</button>
        </template>
        <button v-if="brand && !looking && !brand.awaiting" type="button" class="vg-btn vg-btn--sm" :aria-expanded="opened" data-testid="progress-open" @click="opened = !opened"><Images :size="14" />{{ p(opened ? 'hide' : 'show') }}</button>
        <span class="pgc__menu vg-menu-wrap">
          <button type="button" class="vg-icon-btn vg-icon-btn--sm" aria-haspopup="menu" :aria-expanded="menu" :aria-label="p('more')" :title="p('more')" data-testid="progress-more" @click="menu = !menu"><Ellipsis :size="16" /></button>
          <span v-if="menu" v-float-menu class="vg-menu" role="menu">
            <button v-if="row.job" type="button" role="menuitem" data-testid="progress-steps" @click="choose(() => emit('job', row.job!.id))"><ListChecks :size="15" />{{ p('steps') }}</button>
            <button v-if="draftId" type="button" role="menuitem" @click="choose(() => emit('draft', draftId))"><PenLine :size="15" />{{ p('edit') }}</button>
            <button v-if="editable" type="button" role="menuitem" :disabled="busy" data-testid="brand-lineup-open" @click="choose(() => emit('lineup'))"><Images :size="15" />{{ k('lineup.open') }}</button>
            <button v-if="editable" type="button" role="menuitem" :disabled="busy" data-testid="brand-edit-copy" @click="choose(() => emit('copy'))"><FileText :size="15" />{{ k('editCopy') }}</button>
            <template v-if="editable">
              <button v-for="template in otherTemplates.slice(0, 8)" :key="template.id" type="button" role="menuitem" :disabled="busy" @click="choose(() => emit('act', () => brandApi.addCover({ id: brand!.id, templateId: template.id })))"><Star :size="15" />{{ p('addCover', { name: templateName(template) }) }}</button>
            </template>
            <button v-if="brand?.outputs.length" type="button" role="menuitem" :disabled="busy" data-testid="progress-export" @click="choose(() => emit('export'))"><GalleryVertical :size="15" />{{ k('export') }}</button>
            <button type="button" role="menuitem" class="danger" :disabled="busy || working" v-need="row.brand ? 'exportDelete' : row.job ? 'productLaunch.remove' : 'listingDrafts.remove'" data-testid="progress-remove" @click="choose(() => emit('remove'))"><Trash2 :size="15" />{{ k('delete') }}</button>
          </span>
        </span>
      </span>
    </header>

    <p v-if="row.state === 'failed' && row.error" class="pgc__error"><CircleAlert :size="14" />{{ failedStage ? p('failedAt', { step: t(`ai.launch.stage.${failedStage}`) }) : '' }}{{ row.error }}</p>
    <p v-if="brand?.composeError && row.state !== 'failed'" class="pgc__error"><CircleAlert :size="14" />{{ brand.composeError }}<button type="button" class="vg-btn vg-btn--xs" :disabled="busy" @click="redo()"><RefreshCw :size="13" />{{ k('retry') }}</button></p>
    <p v-if="brand?.liveSwap?.status === 'review' && brand.liveSwap.checkedAt" class="pgc__note">{{ k('live.stillWaiting') }}</p>

    <div v-if="brand?.awaiting" class="pgc__found" data-testid="brand-found">
      <span class="pgc__found-photos"><img v-for="option in drawnOptions(brand.lineup)" :key="option.id" :src="thumbnailUrl(option.photos[0], 120)" :alt="option.name" :title="option.name" /></span>
      <span class="pgc__found-text"><b>{{ found }}</b><small>{{ k('lineup.check') }}</small></span>
      <button type="button" class="vg-btn vg-btn--sm" :disabled="busy" data-testid="brand-lineup-edit" @click="emit('lineup')">{{ k('lineup.fix') }}</button>
      <button type="button" class="vg-btn vg-btn--soft vg-btn--sm" :disabled="busy" data-testid="brand-lineup-ok" @click="startDrawing()">{{ k('lineup.right') }}</button>
    </div>
    <p v-else-if="showImages && isMultiLineup(brand?.lineup)" class="pgc__note">{{ found }}</p>

    <LaunchPickPanel v-if="row.need === 'pick' && row.item && row.job" :item="row.item" :video-count="row.job.options.videoCount" :with-long="row.job.options.detail" :busy="busy" @pick="emit('act', () => launchApi.pick({ jobId: row.job!.id, itemId: row.item!.id, ...$event }))" />

    <div v-if="showImages" class="pgc__images">
      <figure class="pgc__real">
        <button type="button" @click="open(real)"><img :src="thumbnailUrl(real, 320)" alt="" loading="lazy" /></button>
        <figcaption>
          <span>{{ hasRealPhoto(brand) ? p('realPhoto') : p('shopPhoto') }}</span>
          <button v-if="brand?.live && brand.sourceImages.length" type="button" class="pgc__link" @click="open(brand.sourceImages[0], brand.sourceImages)">{{ p('nowInShop') }}</button>
        </figcaption>
      </figure>
      <div class="pgc__new">
        <figure v-for="shot in shots" :key="shot.key" :class="{ 'is-held': shot.held }" :data-testid="shot.held ? 'progress-held' : 'progress-shot'">
          <button v-if="pathOf(shot) && shot.status === 'done'" type="button" @click="open(pathOf(shot))"><img :src="thumbnailUrl(pathOf(shot), 320)" alt="" loading="lazy" /></button>
          <span v-else class="pgc__wait"><CircleAlert v-if="shot.status === 'failed'" :size="18" /><LoaderCircle v-else :size="18" :class="{ 'vg-spin': shot.status === 'running' }" /><small>{{ shot.status === 'failed' ? shot.error : k(`shotStatus.${shot.status}`) }}</small><button v-if="shot.status === 'failed' && !working" type="button" class="vg-btn vg-btn--xs" :disabled="busy" @click="redo(shot.key)"><RefreshCw :size="13" />{{ p('redo') }}</button></span>
          <span v-if="shot.held" class="pgc__held">
            <em class="km-tag danger" :title="shot.note">{{ shot.note || p('unchecked') }}</em>
            <button type="button" class="vg-btn vg-btn--sm" :disabled="busy || working" data-testid="progress-redo" @click="redo(shot.key)"><RefreshCw :size="14" />{{ p('redo') }}</button>
            <template v-if="canReview">
              <button type="button" class="vg-btn vg-btn--sm" :disabled="busy || working" data-testid="progress-accept" @click="accept(shot.key)">{{ p('accept') }}</button>
              <button type="button" class="vg-btn vg-btn--sm" :disabled="busy || working" data-testid="progress-skip" @click="skip(shot.key)">{{ p('skip') }}</button>
            </template>
          </span>
          <figcaption>
            <span :title="labelOf(shot)">{{ labelOf(shot) }}</span>
            <small v-if="shot.ownModel" data-testid="brand-own-model">{{ shot.ownModel }}</small>
            <template v-if="!working && !shot.held && shot.status === 'done'">
              <button v-if="shot.shot === 'cover' && shot.key !== firstCover" type="button" class="pgc__tool" :title="k('setCover')" :aria-label="k('setCover')" :disabled="busy" @click="setCover(shot.key)"><Star :size="13" /></button>
              <button type="button" class="pgc__tool" :title="k('redo')" :aria-label="k('redo')" :disabled="busy" @click="redo(shot.key)"><RefreshCw :size="13" /></button>
              <CircleCheck :size="15" class="pgc__ok" />
            </template>
          </figcaption>
        </figure>
      </div>
      <button v-if="details.length" type="button" class="pgc__details" data-testid="progress-details" @click="open(details[0].path, details.map((output) => output.path))"><img v-for="output in details" :key="output.key" :src="thumbnailUrl(output.path, 80)" alt="" loading="lazy" /><span>{{ p('details', { count: details.length }) }}</span><ChevronDown :size="14" /></button>
    </div>
  </article>
</template>

<style scoped>
.pgc { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; border-top: 1px solid var(--km-line); }
.pgc.is-on { background: color-mix(in srgb, var(--km-brand) 6%, transparent); }
.pgc__head { display: flex; align-items: center; gap: 12px; min-height: 36px; }
.pgc__head > input { flex: none; }
.pgc__gap { flex: none; width: 16px; }
.pgc__thumb { display: grid; place-items: center; width: 48px; height: 48px; flex: none; padding: 0; overflow: hidden; border: 0; border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-muted); cursor: zoom-in; }
.pgc__thumb:disabled { cursor: default; }
.pgc__thumb img { width: 100%; height: 100%; object-fit: cover; }
.pgc__name { display: flex; flex: 1; align-items: center; gap: 10px; min-width: 0; }
.pgc__name b { flex: 0 1 auto; min-width: 60px; overflow: hidden; color: var(--km-text); font-size: 14px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.pgc__name em, .pgc__acts em { font-style: normal; }
.pgc__name small { flex: 1 1 0; min-width: 0; overflow: hidden; color: var(--km-muted); font-size: 13px; text-overflow: ellipsis; white-space: nowrap; }
.pgc__acts { display: flex; flex: none; align-items: center; gap: 8px; }
.pgc__menu .vg-menu { min-width: 200px; text-align: left; }
.pgc__menu .vg-menu button { width: 100%; }
.pgc__error, .pgc__note { display: flex; align-items: center; gap: 8px; margin: 0; padding-left: 28px; color: var(--km-muted); font-size: 13px; line-height: 1.5; }
.pgc__error { color: var(--km-danger); }
.pgc__error svg { flex: none; }
.pgc__found { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 12px; border-radius: var(--km-radius-md); background: var(--km-raised); }
.pgc__found-photos { display: flex; flex-wrap: wrap; gap: 6px; }
.pgc__found-photos img { width: 56px; height: 56px; border-radius: var(--km-radius-md); object-fit: cover; }
.pgc__found-text { display: flex; flex: 1; flex-direction: column; gap: 4px; min-width: 220px; color: var(--km-text); font-size: 14px; }
.pgc__found-text b { font-weight: 600; }
.pgc__found-text small { color: var(--km-muted); font-size: 12px; }

.pgc__images { display: grid; grid-template-columns: 190px minmax(0, 1fr); gap: 10px 12px; }
.pgc figure { position: relative; display: flex; flex-direction: column; gap: 6px; min-width: 0; margin: 0; }
.pgc__real { padding-right: 12px; border-right: 1px solid var(--km-line); }
.pgc__new { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 10px; }
.pgc figure > button { display: block; width: 100%; aspect-ratio: 1; padding: 0; overflow: hidden; border: 0; border-radius: var(--km-radius-md); background: var(--km-raised); cursor: zoom-in; }
.pgc figure > button img { display: block; width: 100%; height: 100%; object-fit: cover; }
.pgc figcaption { display: flex; align-items: center; gap: 6px; min-height: 22px; color: var(--km-muted); font-size: 12px; }
.pgc figcaption > span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pgc figcaption small { flex: none; padding: 1px 6px; border-radius: var(--km-radius-sm); background: var(--km-raised); font-size: 12px; }
.pgc__ok { flex: none; color: var(--km-success); }
.pgc__tool { display: grid; place-items: center; width: 22px; height: 22px; flex: none; padding: 0; border: 0; border-radius: var(--km-radius-sm); background: none; color: var(--km-muted); cursor: pointer; }
.pgc__tool:hover:not(:disabled) { background: var(--km-hover); color: var(--km-text); }
.pgc__link { flex: none; padding: 0; border: 0; background: none; color: var(--km-brand-text); font: inherit; font-size: 12px; cursor: pointer; }
.pgc__link:hover { text-decoration: underline; }
.is-held > button img { opacity: .35; }
.pgc__held { position: absolute; inset: 0 0 28px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 6px; pointer-events: none; }
.pgc__held > * { max-width: 100%; pointer-events: auto; }
.pgc__held em { flex: 0 1 auto; height: auto; min-height: 22px; padding: 4px 8px; font-style: normal; line-height: 1.35; text-align: center; white-space: normal; }
.pgc__held .vg-btn { height: 28px; padding: 0 10px; background: var(--km-panel); font-size: 12px; }
.pgc__held .vg-btn:hover:not(:disabled) { background: var(--km-raised); }
.pgc__wait { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; aspect-ratio: 1; padding: 10px; border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-muted); }
.pgc__wait small { display: -webkit-box; overflow: hidden; font-size: 12px; line-height: 1.45; text-align: center; -webkit-box-orient: vertical; -webkit-line-clamp: 3; }
.pgc__details { display: flex; grid-column: 1 / -1; align-items: center; gap: 6px; justify-self: start; height: 36px; padding: 0 8px 0 4px; border: 0; border-radius: var(--km-radius-md); background: none; color: var(--km-muted); font: inherit; font-size: 13px; cursor: pointer; }
.pgc__details:hover { background: var(--km-hover); color: var(--km-text); }
.pgc__details img { width: 22px; height: 28px; border-radius: var(--km-radius-sm); object-fit: cover; }
.pgc__details svg { transform: rotate(-90deg); }
@media (max-width: 1240px) {
  .pgc__images { grid-template-columns: 150px minmax(0, 1fr); }
  .pgc__new { grid-template-columns: repeat(auto-fill, minmax(148px, 1fr)); }
}
</style>
