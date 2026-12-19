<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Gift, ImagePlus, Images, LayoutTemplate, LoaderCircle, Package, PenLine, Plus, RefreshCw, Send, Sparkles, Store, Trash2, Upload, X } from 'lucide-vue-next'
import ProductSelectDialog from '@/ui/components/ProductSelectDialog.vue'
import { thumbnailUrl } from '@/lib/localMedia'
import BrandItemCard from './BrandItemCard.vue'
import BrandLiveDialog from './BrandLiveDialog.vue'
import BrandLivePicker from './BrandLivePicker.vue'
import BrandKitDialog from './BrandKitDialog.vue'
import BrandSceneDialog from './BrandSceneDialog.vue'
import ListingImageViewer from './ListingImageViewer.vue'
import { brandDemo } from './brandDemos'
import { BRAND_MAX_COVERS, BRAND_MAX_ITEMS, BRAND_SHOTS, brandImagesPerProduct, type BrandLiveRow, type BrandShot, type BrandTemplate, type BrandTemplatesState } from '../../../../../shared/brandTemplates'
import type { ListingDraftView } from '../../../../../shared/listingDraft'

/** 商品管理 · 品牌模板：选商品 → 选模板 → 批量出整套主图和详情图 → 检查后放进上架草稿 */
const props = defineProps<{ view: 'new' | 'done'; /** 从「店铺商品」带过来要换图的商品 */ liveIds?: string[] }>()
const emit = defineEmits<{ used: []; view: [view: 'new' | 'done']; editor: [draftId: string] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.brand.${key}`, params)

type Pick = { key: string; draftId?: string; productId?: string; live?: { shopKey: string; productId: string }; path: string; name: string; facts: string }
type Product = { id: string; name: string; coverImagePath?: string; images?: Array<{ filePath: string; isCover?: boolean }> }

const state = ref<BrandTemplatesState | null>(null)
const drafts = ref<ListingDraftView[]>([])
const products = ref<Product[]>([])
const picks = ref<Pick[]>([])
const source = ref<'draft' | 'live' | 'upload' | 'library'>('draft')
const pickerOpen = ref(false)
const kitOpen = ref(false)
const sceneOpen = ref(false)
const liveOpen = ref(false)
const livePicker = ref<InstanceType<typeof BrandLivePicker> | null>(null)
const templateIds = ref<string[]>(['burgundy'])
const shots = ref<BrandShot[]>([...BRAND_SHOTS])
const giftBox = ref(false)
const selected = ref<string[]>([])
const busy = ref('')
const error = ref('')
const notice = ref('')
const points = ref<number | null>(null)
const viewer = ref<{ images: string[]; index: number; title: string } | null>(null)

const kit = computed(() => state.value?.kit || null)
const kitReady = computed(() => Boolean(kit.value?.updatedAt && kit.value.brandName))
const templates = computed(() => state.value?.templates || [])
const items = computed(() => state.value?.items || [])
const working = computed(() => items.value.filter((item) => item.status === 'queued' || item.status === 'running').length)
const isSwapping = (item: BrandTemplatesState['items'][number]) => item.liveSwap?.status === 'queued' || item.liveSwap?.status === 'running'
const swapping = computed(() => items.value.filter(isSwapping).length)
const reviewing = computed(() => items.value.filter((item) => item.liveSwap?.status === 'review').length)
const ready = computed(() => items.value.filter((item) => item.outputs.length && item.status !== 'queued' && item.status !== 'running'))
const chosen = computed(() => ready.value.filter((item) => selected.value.includes(item.id)))
const usableDrafts = computed(() => drafts.value.filter((draft) => draft.status !== 'running' && draft.sourceImages.length))
const perProduct = computed(() => brandImagesPerProduct(templateIds.value.length, shots.value))
const total = computed(() => perProduct.value * picks.value.length)
const blocked = computed(() => (!picks.value.length ? k('needProduct') : !templateIds.value.length ? k('needTemplate') : ''))

const messageOf = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value))
const templateName = (template: BrandTemplate | undefined) => (template ? template.name || k(`template.${template.id}`) : k('templateGone'))
const templateImage = (template: BrandTemplate) => (template.scenePath ? thumbnailUrl(template.scenePath, 260) : brandDemo(template.id))

async function load() {
  state.value = await window.api.brandTemplates.state()
  const alive = new Set(state.value.items.map((item) => item.id))
  selected.value = selected.value.filter((id) => alive.has(id))
  const known = new Set(state.value.templates.map((template) => template.id))
  templateIds.value = templateIds.value.filter((id) => known.has(id))
}

async function act(name: string, work: () => Promise<unknown>) {
  if (busy.value) return
  busy.value = name
  error.value = ''
  notice.value = ''
  try {
    await work()
    await load()
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    busy.value = ''
  }
}

/* ---- 选商品 ---- */
let seq = 0
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i
const baseName = (path: string) => (path.split(/[\\/]/).pop() || '').replace(/\.[^.]+$/, '')
const coverOf = (product: Product) => product.coverImagePath || product.images?.find((image) => image.isCover)?.filePath || product.images?.[0]?.filePath || ''

function add(entries: Array<Omit<Pick, 'key'>>) {
  const room = Math.max(0, BRAND_MAX_ITEMS - picks.value.length)
  if (entries.length > room) error.value = k('tooMany', { max: BRAND_MAX_ITEMS })
  picks.value.push(...entries.slice(0, room).map((entry) => ({ ...entry, key: `b${(seq += 1)}` })))
}
function toggleDraft(draft: ListingDraftView) {
  error.value = ''
  const at = picks.value.findIndex((pick) => pick.draftId === draft.id)
  if (at >= 0) picks.value.splice(at, 1)
  else add([{ draftId: draft.id, path: draft.sourceImages[0], name: draft.source.title || draft.title, facts: '' }])
}
function addUploads(paths: string[]) {
  error.value = ''
  const images = paths.filter((path) => IMAGE_EXT.test(path))
  if (paths.length && !images.length) error.value = k('onlyImages')
  add(images.map((path) => ({ path, name: baseName(path), facts: '' })))
}
async function pickImages() {
  addUploads(((await window.api.pickFiles({ title: k('pickImages'), filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }], multiple: true })) as string[]) || [])
}
function onDrop(event: DragEvent) {
  addUploads(Array.from(event.dataTransfer?.files || []).map((file) => window.api.getPathForFile(file)).filter(Boolean))
}
function pickProducts(ids: string[]) {
  pickerOpen.value = false
  error.value = ''
  picks.value = picks.value.filter((pick) => !pick.productId || ids.includes(pick.productId))
  const have = new Set(picks.value.map((pick) => pick.productId))
  add(ids.filter((id) => !have.has(id)).flatMap((id) => products.value.filter((product) => product.id === id)).map((product) => ({ productId: product.id, path: coverOf(product), name: product.name, facts: '' })))
}

function toggleLive({ shopKey, row }: { shopKey: string; row: BrandLiveRow }) {
  error.value = ''
  const at = picks.value.findIndex((pick) => pick.live?.productId === row.productId)
  if (at >= 0) picks.value.splice(at, 1)
  else add([{ live: { shopKey, productId: row.productId }, path: row.thumb, name: row.name.slice(0, 60), facts: '' }])
}
/** 店铺商品页带过来的：缺必填资料、有没提交完的修改的换不了，说明白留在原处 */
async function takeLive(ids: string[]) {
  emit('used')
  source.value = 'live'
  const rows = await window.api.storeProducts.get(ids).catch(() => [])
  const shops = new Set((await window.api.brandTemplates.liveShops().catch(() => [])).map((shop) => shop.shopKey))
  const usable = rows.filter((row) => shops.has(row.shopKey) && row.status === 'live' && !row.missing?.length && !row.revision)
  add(usable.map((row) => ({ live: { shopKey: row.shopKey, productId: row.productId }, path: row.image?.thumb || row.images[0]?.thumb || '', name: row.title.slice(0, 60), facts: '' })))
  if (usable.length < ids.length) error.value = k('live.leftOut', { count: ids.length - usable.length })
}
async function restoreLive(target: { shopKey: string; productId: string }, name: string) {
  if (!(await askConfirm(k('live.restoreConfirm', { name })))) return
  void act('restore', async () => {
    await window.api.brandTemplates.restoreLive({ shopKey: target.shopKey, productId: target.productId })
    notice.value = k('live.restored')
    void livePicker.value?.reload()
  })
}

/* ---- 模板 ---- */
function toggleTemplate(id: string) {
  error.value = ''
  if (templateIds.value.includes(id)) templateIds.value = templateIds.value.filter((item) => item !== id)
  else if (templateIds.value.length >= BRAND_MAX_COVERS) error.value = k('tooManyTemplates', { max: BRAND_MAX_COVERS })
  else templateIds.value = [...templateIds.value, id]
}
function toggleShot(shot: BrandShot) {
  if (shot === 'cover') return
  shots.value = shots.value.includes(shot) ? shots.value.filter((item) => item !== shot) : [...shots.value, shot]
}
async function removeTemplate(template: BrandTemplate) {
  if (!(await askConfirm(k('removeTemplateConfirm', { name: template.name || '' }), { danger: true }))) return
  await act('template', () => window.api.brandTemplates.removeTemplate(template.id))
}
function onSceneCreated(id: string) {
  sceneOpen.value = false
  if (templateIds.value.length < BRAND_MAX_COVERS) templateIds.value = [...templateIds.value, id]
  void load()
}

const start = () =>
  act('start', async () => {
    const made = await window.api.brandTemplates.create(plain({
      items: picks.value.map((pick) => ({ draftId: pick.draftId, productId: pick.productId, live: pick.live, imagePaths: pick.draftId || pick.productId || pick.live ? undefined : [pick.path], name: pick.name, facts: pick.facts })),
      templateIds: templateIds.value,
      shots: shots.value,
      giftBox: giftBox.value && Boolean(kit.value?.giftBoxPath),
    }))
    picks.value = []
    selected.value = made.map((item) => item.id)
    emit('view', 'done')
  })

async function onKitSaved() {
  kitOpen.value = false
  await act('recompose', async () => {
    if (ready.value.length) await window.api.brandTemplates.recompose(ready.value.map((item) => item.id))
  })
}

/* ---- 做好的图 ---- */
const allChosen = computed(() => ready.value.length > 0 && ready.value.every((item) => selected.value.includes(item.id)))
const toggleAll = () => { selected.value = allChosen.value ? [] : ready.value.map((item) => item.id) }
const toggleItem = (id: string) => { selected.value = selected.value.includes(id) ? selected.value.filter((item) => item !== id) : [...selected.value, id] }
const applyOnes = (ids: string[]) =>
  act('apply', async () => {
    const { count } = await window.api.brandTemplates.applyToDraft(ids)
    notice.value = k('applied', { count })
  })
const exportOnes = (ids: string[]) =>
  act('export', async () => {
    const { count } = await window.api.brandTemplates.export(ids)
    if (count) notice.value = k('exported', { count })
  })
const removeOnes = async (ids: string[]) => {
  if (!(await askConfirm(k('removeConfirm', { count: ids.length }), { danger: true }))) return
  void act('remove', () => window.api.brandTemplates.remove(ids))
}
const livesChosen = computed(() => chosen.value.filter((item) => item.live && !isSwapping(item)))
const tried = computed(() => items.value.some((item) => item.liveSwap && ['review', 'done', 'restored'].includes(item.liveSwap.status)))
const swapLive = (input: { ids: string[]; keepOld: boolean }) => {
  liveOpen.value = false
  void act('swap', async () => {
    const { count } = await window.api.brandTemplates.swapLive(input)
    notice.value = k('live.started', { count })
  })
}
const checkLive = () =>
  act('check', async () => {
    const { done, waiting } = await window.api.brandTemplates.checkLive()
    notice.value = k('live.checked', { done, waiting })
  })
const draftsChosen = computed(() => chosen.value.filter((item) => item.draftId))

let timer: ReturnType<typeof setTimeout> | undefined
function poll() {
  clearTimeout(timer)
  timer = setTimeout(async () => {
    if ((working.value || swapping.value) && !busy.value) await load().catch(() => undefined)
    poll()
  }, 4000)
}

onMounted(async () => {
  const [, rows, library, pricing] = await Promise.all([
    load().catch((cause) => { error.value = messageOf(cause) }),
    window.api.listingDrafts.list().catch(() => []),
    window.api.products.list().catch(() => []),
    window.api.cloud.pricing().catch(() => null),
  ])
  drafts.value = rows
  products.value = Array.isArray(library) ? library : []
  if (!usableDrafts.value.length) source.value = 'upload'
  if (props.liveIds?.length) await takeLive([...props.liveIds])
  giftBox.value = Boolean(kit.value?.giftBoxPath)
  if (pricing?.ok) points.value = pricing.models.find((model) => model.capability === 'image' && model.enabled && /nano-banana-2\.1/.test(model.model))?.points ?? pricing.defaults.points.image
  poll()
})
onUnmounted(() => clearTimeout(timer))
watch(() => props.view, () => { void load().catch(() => undefined) })
</script>

<template>
  <div class="brt" data-testid="brand-templates">
    <div class="vg-card brt__kit">
      <span class="brt__mark" :class="{ 'is-empty': !kitReady }">
        <img v-if="kit?.wordmarkPath" :src="thumbnailUrl(kit.wordmarkPath, 160)" alt="" />
        <b v-else>{{ kit?.brandName || k('kitEmpty') }}</b>
      </span>
      <span class="brt__kit-text"><b>{{ k('kitTitle') }}</b><small>{{ kitReady ? k('kitReady', { gift: kit?.giftBoxPath ? k('has') : k('hasNot'), policy: kit?.policyVi ? k('has') : k('hasNot') }) : k('kitHint') }}</small></span>
      <button type="button" class="vg-btn vg-btn--sm" :class="{ 'vg-btn--primary': !kitReady }" data-testid="brand-kit-open" @click="kitOpen = true"><PenLine :size="14" />{{ kitReady ? k('kitEdit') : k('kitFill') }}</button>
      <div class="vg-seg vg-seg--sm brt__views" role="tablist">
        <button type="button" role="tab" class="vg-seg__btn" :class="{ 'is-active': view === 'new' }" :aria-selected="view === 'new'" @click="emit('view', 'new')">{{ k('viewNew') }}</button>
        <button type="button" role="tab" class="vg-seg__btn" :class="{ 'is-active': view === 'done' }" :aria-selected="view === 'done'" data-testid="brand-view-done" @click="emit('view', 'done')">{{ k('viewDone') }}<span v-if="items.length" class="vg-count">{{ items.length }}</span></button>
      </div>
    </div>

    <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('close')" @click="error = ''"><X :size="14" /></button></div>
    <div v-if="notice" class="vg-notice vg-notice--success" role="status"><Check :size="14" /><span>{{ notice }}</span></div>

    <!-- 套模板 -->
    <div v-if="view === 'new'" class="brt__new">
      <div class="brt__main">
        <section class="vg-card brt__card">
          <div class="brt__step"><span class="brt__no">1</span><h2>{{ k('step1') }}</h2><p>{{ k('step1Hint', { max: BRAND_MAX_ITEMS }) }}</p></div>
          <nav class="gs-tabs" :aria-label="k('step1')">
            <button type="button" class="gs-tab" :class="{ 'is-active': source === 'draft' }" @click="source = 'draft'"><Send :size="15" />{{ k('fromDraft') }}</button>
            <button type="button" class="gs-tab" :class="{ 'is-active': source === 'live' }" data-testid="brand-source-live" @click="source = 'live'"><Store :size="15" />{{ k('fromLive') }}</button>
            <button type="button" class="gs-tab" :class="{ 'is-active': source === 'upload' }" @click="source = 'upload'"><Upload :size="15" />{{ k('fromUpload') }}</button>
            <button type="button" class="gs-tab" :class="{ 'is-active': source === 'library' }" @click="source = 'library'"><Package :size="15" />{{ k('fromLibrary') }}</button>
          </nav>
          <div v-if="source === 'draft'" class="brt__drafts">
            <button v-for="draft in usableDrafts" :key="draft.id" type="button" class="brt__draft" :class="{ 'is-on': picks.some((pick) => pick.draftId === draft.id) }" :title="draft.source.title" @click="toggleDraft(draft)">
              <img :src="thumbnailUrl(draft.sourceImages[0], 120)" alt="" /><span>{{ draft.source.title || draft.title }}</span><em><Check :size="11" /></em>
            </button>
            <p v-if="!usableDrafts.length" class="brt__empty">{{ k('noDrafts') }}</p>
          </div>
          <BrandLivePicker v-else-if="source === 'live'" ref="livePicker" :picked="picks.flatMap((pick) => (pick.live ? [pick.live.productId] : []))" :busy="Boolean(busy)" @toggle="toggleLive" @restore="restoreLive({ shopKey: $event.shopKey, productId: $event.row.productId }, $event.row.name)" />
          <div v-else class="brt__drop" @dragover.prevent @drop.prevent="onDrop">
            <ImagePlus :size="22" /><span>{{ k(source === 'upload' ? 'dropHint' : 'libraryHint') }}</span>
            <button v-if="source === 'upload'" type="button" class="vg-btn vg-btn--sm" @click="pickImages"><Plus :size="14" />{{ k('pickImages') }}</button>
            <button v-else type="button" class="vg-btn vg-btn--sm" @click="pickerOpen = true"><Package :size="14" />{{ k('pickProducts') }}</button>
          </div>
          <ul v-if="picks.length" class="brt__picks">
            <li v-for="pick in picks" :key="pick.key">
              <img v-if="pick.path" :src="pick.live ? pick.path : thumbnailUrl(pick.path, 96)" alt="" />
              <input v-model="pick.name" class="vg-input vg-input--sm brt__pick-name" :placeholder="k('name')" :aria-label="k('name')" maxlength="60" />
              <input v-model="pick.facts" class="vg-input vg-input--sm brt__pick-facts" :placeholder="k(pick.live ? 'live.facts' : pick.draftId ? 'factsDraft' : 'factsPlaceholder')" :aria-label="k('facts')" maxlength="300" />
              <button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('remove')" @click="picks = picks.filter((item) => item.key !== pick.key)"><X :size="14" /></button>
            </li>
          </ul>
        </section>

        <section class="vg-card brt__card">
          <div class="brt__step"><span class="brt__no">2</span><h2>{{ k('step2') }}</h2><p>{{ k('step2Hint', { max: BRAND_MAX_COVERS }) }}</p></div>
          <div class="brt__templates">
            <div v-for="template in templates" :key="template.id" class="brt__template" :class="{ 'is-on': templateIds.includes(template.id) }">
              <button type="button" class="brt__template-pick" :aria-pressed="templateIds.includes(template.id)" :data-testid="`brand-template-${template.id}`" @click="toggleTemplate(template.id)">
                <span class="brt__cover"><img :src="templateImage(template)" alt="" /><i v-if="templateIds.includes(template.id)">{{ templateIds.indexOf(template.id) === 0 ? k('mainTemplate') : k('altTemplate', { n: templateIds.indexOf(template.id) + 1 }) }}</i></span>
                <b>{{ templateName(template) }}</b><small>{{ template.builtin ? k(`templateFor.${template.id}`) : k('mine') }}</small>
              </button>
              <button v-if="!template.builtin" type="button" class="vg-icon-btn vg-icon-btn--sm brt__template-del" :aria-label="k('removeTemplate')" :title="k('removeTemplate')" @click="removeTemplate(template)"><Trash2 :size="13" /></button>
            </div>
            <button type="button" class="brt__template brt__template--new" @click="sceneOpen = true"><Plus :size="22" /><b>{{ k('newTemplate') }}</b><small>{{ k('newTemplateHint') }}</small></button>
          </div>
        </section>

        <section class="vg-card brt__card">
          <div class="brt__step"><span class="brt__no">3</span><h2>{{ k('step3') }}</h2><p>{{ k('step3Hint') }}</p></div>
          <div class="brt__shots">
            <button v-for="shot in BRAND_SHOTS" :key="shot" type="button" class="vg-chip brt__shot" :class="{ 'is-on': shots.includes(shot) }" :aria-pressed="shots.includes(shot)" :disabled="shot === 'cover'" @click="toggleShot(shot)"><Check v-if="shots.includes(shot)" :size="12" />{{ k(`shot.${shot}`) }}</button>
            <label class="brt__gift"><Gift :size="15" /><span>{{ k('giftBox') }}</span>
              <button type="button" class="vg-switch" :class="{ 'is-on': giftBox && kit?.giftBoxPath }" role="switch" :aria-checked="giftBox && Boolean(kit?.giftBoxPath)" :aria-label="k('giftBox')" :disabled="!kit?.giftBoxPath" @click="giftBox = !giftBox"><span class="vg-switch__track"></span></button>
              <small v-if="!kit?.giftBoxPath">{{ k('giftBoxNone') }}</small>
            </label>
          </div>
        </section>
      </div>

      <aside class="vg-card brt__card brt__side">
        <h2>{{ k('summary') }}</h2>
        <div class="brt__row"><span>{{ k('sumProducts') }}</span><b>{{ picks.length }}</b></div>
        <div class="brt__row"><span>{{ k('sumPer') }}</span><b>{{ perProduct }}</b></div>
        <div class="brt__row"><span>{{ k('sumTotal') }}</span><b>{{ total }}</b></div>
        <div v-if="points !== null && total" class="brt__cost"><span>{{ k('estimate') }}</span><b>{{ k('pointsAbout', { points: points * total }) }}</b><small>{{ k('estimateNote') }}</small></div>
        <button v-if="!kitReady" type="button" class="vg-btn vg-btn--primary vg-btn--lg vg-btn--block" @click="kitOpen = true"><PenLine :size="16" />{{ k('kitFill') }}</button>
        <button v-else type="button" class="vg-btn vg-btn--primary vg-btn--lg vg-btn--block" :disabled="Boolean(blocked) || Boolean(busy)" data-testid="brand-start" @click="start"><LoaderCircle v-if="busy === 'start'" :size="16" class="vg-spin" /><Sparkles v-else :size="16" />{{ k('start') }}</button>
        <small class="brt__foot">{{ kitReady ? blocked || k('startHint') : k('kitHint') }}</small>
      </aside>
    </div>

    <!-- 做好的图 -->
    <div v-else class="brt__done">
      <div v-if="items.length" class="vg-card brt__bar">
        <button type="button" class="vg-btn vg-btn--sm" :disabled="!ready.length" @click="toggleAll"><Check :size="14" />{{ allChosen ? k('unselectAll') : k('selectAll') }}</button>
        <span>{{ k('selected', { count: chosen.length }) }}</span>
        <span v-if="working" class="vg-pill vg-pill--blue"><LoaderCircle :size="12" class="vg-spin" />{{ k('working', { count: working }) }}</span>
        <span v-if="swapping" class="vg-pill vg-pill--blue"><LoaderCircle :size="12" class="vg-spin" />{{ k('live.swapping', { count: swapping }) }}</span>
        <span class="brt__bar-actions">
          <button type="button" class="vg-btn vg-btn--sm" :disabled="!chosen.length || Boolean(busy)" @click="removeOnes(chosen.map((item) => item.id))"><Trash2 :size="14" />{{ k('delete') }}</button>
          <button type="button" class="vg-btn vg-btn--sm" :disabled="!chosen.length || Boolean(busy)" @click="exportOnes(chosen.map((item) => item.id))"><Images :size="14" />{{ k('export') }}</button>
          <button v-if="reviewing" type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy) || Boolean(swapping)" data-testid="brand-live-check" @click="checkLive"><LoaderCircle v-if="busy === 'check'" :size="14" class="vg-spin" /><RefreshCw v-else :size="14" />{{ k('live.check', { count: reviewing }) }}</button>
          <button v-if="livesChosen.length" type="button" class="vg-btn vg-btn--primary vg-btn--sm" :disabled="Boolean(busy)" data-testid="brand-live-open" @click="liveOpen = true"><Store :size="14" />{{ k('live.swap', { count: livesChosen.length }) }}</button>
          <button v-if="draftsChosen.length || !livesChosen.length" type="button" class="vg-btn vg-btn--primary vg-btn--sm" :disabled="!draftsChosen.length || Boolean(busy)" :title="draftsChosen.length ? '' : k('applyNone')" data-testid="brand-apply" @click="applyOnes(draftsChosen.map((item) => item.id))"><LoaderCircle v-if="busy === 'apply'" :size="14" class="vg-spin" /><Send v-else :size="14" />{{ k('apply', { count: draftsChosen.length }) }}</button>
        </span>
      </div>
      <BrandItemCard
        v-for="item in items"
        :key="item.id"
        :item="item"
        :templates="templates"
        :selected="selected.includes(item.id)"
        :busy="Boolean(busy)"
        :template-name="templateName"
        @toggle="toggleItem(item.id)"
        @view="viewer = $event"
        @act="act('item', $event)"
        @remove="removeOnes([item.id])"
        @restore="item.live && restoreLive(item.live, item.name)"
        @editor="emit('editor', item.draftId || '')"
      />
      <div v-if="!items.length" class="vg-empty">
        <span class="vg-empty__icon"><LayoutTemplate :size="22" /></span>
        <p>{{ k('noItems') }}</p>
        <button type="button" class="vg-btn vg-btn--primary" @click="emit('view', 'new')"><Plus :size="14" />{{ k('viewNew') }}</button>
      </div>
    </div>

    <ProductSelectDialog :open="pickerOpen" :products="products" multiple :selected-ids="picks.filter((pick) => pick.productId).map((pick) => pick.productId!)" @close="pickerOpen = false" @select="pickProducts([$event])" @select-many="pickProducts" />
    <BrandKitDialog v-if="kitOpen && kit" :kit="kit" @close="kitOpen = false" @saved="onKitSaved" />
    <BrandLiveDialog v-if="liveOpen && livesChosen.length" :items="livesChosen" :tried="tried" @close="liveOpen = false" @confirm="swapLive" />
    <BrandSceneDialog v-if="sceneOpen" :points="points" @close="sceneOpen = false" @created="onSceneCreated" />
    <ListingImageViewer v-if="viewer" :images="viewer.images" :index="viewer.index" :title="viewer.title" @update:index="viewer!.index = $event" @close="viewer = null" />
  </div>
</template>

<style scoped>
.brt { display: flex; flex-direction: column; gap: 14px; }
.brt__kit { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; padding: 12px 16px; }
.brt__mark { display: grid; place-items: center; width: 150px; height: 46px; overflow: hidden; border-radius: 8px; background: #fff; color: #5d463a; }
.brt__mark img { max-width: 130px; max-height: 34px; object-fit: contain; }
.brt__mark b { max-width: 130px; overflow: hidden; font-family: 'Palatino Linotype', Georgia, serif; font-size: 18px; font-weight: 400; letter-spacing: .14em; text-overflow: ellipsis; white-space: nowrap; }
.brt__mark.is-empty b { font-family: inherit; font-size: 12px; letter-spacing: 0; opacity: .6; }
.brt__kit-text { display: flex; flex: 1; flex-direction: column; gap: 3px; min-width: 180px; font-size: 14px; color: var(--theme-text); }
.brt__kit-text small { font-size: 12px; color: var(--theme-text-muted); }
.brt__views .vg-count { margin-left: 6px; }
.brt__new { display: grid; grid-template-columns: minmax(0, 1fr) 290px; gap: 14px; align-items: start; }
.brt__main { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.brt__card { display: flex; flex-direction: column; gap: 14px; padding: 16px 18px; }
.brt__card h2 { margin: 0; font-size: 16px; font-weight: 600; color: var(--theme-text); }
.brt__step { display: flex; align-items: center; gap: 10px; }
.brt__step p { margin: 0 0 0 auto; font-size: 12px; color: var(--theme-text-muted); }
.brt__no { display: inline-grid; place-items: center; width: 22px; height: 22px; flex-shrink: 0; border-radius: 50%; background: var(--theme-accent-soft); color: var(--theme-control-selected-text); font-size: 12px; font-weight: 700; }
.brt__drafts { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 10px; max-height: 300px; overflow-y: auto; }
.brt__draft { position: relative; display: flex; flex-direction: column; align-items: stretch; gap: 6px; padding: 6px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-panel-soft); color: var(--theme-text-secondary); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.brt__draft img { width: 100%; aspect-ratio: 1; border-radius: 6px; object-fit: cover; background: #fff; }
.brt__draft span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.brt__draft em { position: absolute; top: 11px; right: 11px; display: none; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: var(--theme-accent); color: var(--theme-on-accent); }
.brt__draft.is-on { border-color: var(--theme-accent); }
.brt__draft.is-on em { display: grid; }
.brt__empty { grid-column: 1 / -1; margin: 0; padding: 14px; font-size: 13px; color: var(--theme-text-muted); }
.brt__drop { display: flex; align-items: center; gap: 12px; padding: 14px 16px; border: 1.5px dashed var(--theme-border-control); border-radius: 8px; background: var(--theme-input); color: var(--theme-text-muted); font-size: 13px; }
.brt__drop > svg { flex-shrink: 0; color: var(--km-brand-text); }
.brt__drop > span { flex: 1; min-width: 0; }
.brt__picks { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.brt__picks li { display: flex; align-items: center; gap: 10px; padding: 6px 10px 6px 6px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-panel-soft); }
.brt__picks img { width: 44px; height: 44px; flex-shrink: 0; border-radius: 6px; object-fit: cover; background: #fff; }
.brt__pick-name { flex: 1 1 140px; min-width: 0; }
.brt__pick-facts { flex: 2 1 220px; min-width: 0; }
.brt__templates { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 12px; }
.brt__template { position: relative; min-width: 0; border: 1px solid var(--theme-border); border-radius: 12px; background: var(--theme-panel-soft); overflow: hidden; }
.brt__template.is-on { border-color: var(--theme-accent); box-shadow: 0 0 0 1px var(--theme-accent); }
.brt__template-pick { display: flex; flex-direction: column; align-items: stretch; gap: 3px; width: 100%; padding: 0 0 10px; border: 0; background: none; color: var(--theme-text); font: inherit; text-align: left; cursor: pointer; }
.brt__template-pick b { padding: 7px 12px 0; font-size: 14px; font-weight: 600; }
.brt__template-pick small { padding: 0 12px; font-size: 12px; color: var(--theme-text-muted); }
.brt__cover { position: relative; display: block; aspect-ratio: 1; background: var(--theme-input); }
.brt__cover img { display: block; width: 100%; height: 100%; object-fit: cover; }
.brt__cover i { position: absolute; left: 8px; bottom: 8px; padding: 3px 8px; border-radius: 6px; background: var(--theme-accent); color: var(--theme-on-accent); font-size: 12px; font-style: normal; font-weight: 600; }
.brt__template-del { position: absolute; top: 8px; right: 8px; background: var(--theme-panel); }
.brt__template--new { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; min-height: 200px; padding: 14px; border-style: dashed; color: var(--theme-text-secondary); font: inherit; font-size: 13px; text-align: center; cursor: pointer; }
.brt__template--new small { font-size: 12px; color: var(--theme-text-muted); }
.brt__shots { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.brt__shot { display: inline-flex; align-items: center; gap: 5px; height: 32px; padding: 0 12px; border: 1px solid var(--theme-border-control); cursor: pointer; }
.brt__shot.is-on { border-color: color-mix(in srgb, var(--theme-accent) 55%, transparent); background: var(--theme-accent-soft); color: var(--theme-control-selected-text); }
.brt__shot:disabled { cursor: default; }
.brt__gift { display: flex; align-items: center; gap: 8px; margin-left: auto; font-size: 13px; color: var(--theme-text-secondary); }
.brt__gift small { font-size: 12px; color: var(--theme-text-muted); }
.brt__side { position: sticky; top: 0; gap: 4px; }
.brt__row { display: flex; justify-content: space-between; align-items: baseline; padding: 9px 0; border-bottom: 1px solid var(--theme-divider); font-size: 13px; color: var(--theme-text-secondary); }
.brt__row b { font-size: 16px; color: var(--theme-text); font-variant-numeric: tabular-nums; }
.brt__cost { display: flex; flex-direction: column; gap: 3px; margin: 10px 0 4px; padding: 12px 14px; border: 1px solid color-mix(in srgb, var(--theme-accent) 35%, transparent); border-radius: 8px; font-size: 12px; color: var(--theme-text-muted); }
.brt__cost b { font-size: 20px; color: var(--theme-control-selected-text); font-variant-numeric: tabular-nums; }
.brt__side .vg-btn--block { margin-top: 10px; }
.brt__foot { margin-top: 6px; text-align: center; font-size: 12px; color: var(--theme-text-muted); }
.brt__done { display: flex; flex-direction: column; gap: 12px; }
.brt__bar { position: sticky; top: 0; z-index: 3; display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 10px 14px; font-size: 13px; color: var(--theme-text-secondary); }
.brt__bar-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-left: auto; }
@media (max-width: 1000px) { .brt__new { grid-template-columns: 1fr; } .brt__side { position: static; } }
</style>
