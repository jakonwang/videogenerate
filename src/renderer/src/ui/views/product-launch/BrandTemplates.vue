<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { askConfirm } from '@/lib/askUser'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, CircleAlert, CircleCheck, Gift, ImagePlus, Images, LayoutTemplate, LoaderCircle, Package, PenLine, Plus, RefreshCw, Send, Sparkles, Store, Trash2, X } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'
import ProductSelectDialog from '@/ui/components/ProductSelectDialog.vue'
import { thumbnailUrl } from '@/lib/localMedia'
import BrandItemCard from './BrandItemCard.vue'
import BrandLineupDialog from './BrandLineupDialog.vue'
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
const emit = defineEmits<{ used: []; count: [count: number]; view: [view: 'new' | 'done']; editor: [draftId: string] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.brand.${key}`, params)

type Pick = { key: string; draftId?: string; productId?: string; live?: { shopKey: string; productId: string }; path: string; name: string; facts: string }
type Product = { id: string; name: string; coverImagePath?: string; images?: Array<{ filePath: string; isCover?: boolean }> }

const state = ref<BrandTemplatesState | null>(null)
const drafts = ref<ListingDraftView[]>([])
const products = ref<Product[]>([])
const picks = ref<Pick[]>([])
const SOURCES = [{ key: 'draft', label: 'fromDraft' }, { key: 'live', label: 'fromLive' }, { key: 'upload', label: 'fromUpload' }, { key: 'library', label: 'fromLibrary' }] as const
const source = ref<(typeof SOURCES)[number]['key']>('draft')
const byFile = computed(() => source.value === 'upload' || source.value === 'library')
const pickerOpen = ref(false)
const kitOpen = ref(false)
const sceneOpen = ref(false)
const liveOpen = ref(false)
const livePicker = ref<InstanceType<typeof BrandLivePicker> | null>(null)
const templateIds = ref<string[]>(['luxe'])
const lineupId = ref('')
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
/** 「做好的图」的数量显示在标签行右边 */
watch(() => items.value.length, (count) => emit('count', count), { immediate: true })
const working = computed(() => items.value.filter((item) => item.status === 'queued' || item.status === 'running').length)
const isSwapping = (item: BrandTemplatesState['items'][number]) => item.liveSwap?.status === 'queued' || item.liveSwap?.status === 'running'
const waiting = computed(() => items.value.filter((item) => item.status === 'confirm'))
const lineupItem = computed(() => items.value.find((item) => item.id === lineupId.value))
const swapping = computed(() => items.value.filter(isSwapping).length)
const reviewing = computed(() => items.value.filter((item) => item.liveSwap?.status === 'review').length)
const ready = computed(() => items.value.filter((item) => item.outputs.length && !['confirm', 'queued', 'running'].includes(item.status)))
const chosen = computed(() => ready.value.filter((item) => selected.value.includes(item.id)))
const usableDrafts = computed(() => drafts.value.filter((draft) => draft.status !== 'running' && draft.sourceImages.length))
const perProduct = computed(() => brandImagesPerProduct(templateIds.value.length, shots.value, giftBox.value && Boolean(kit.value?.giftBoxPath)))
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
const confirmLineup = (input: Parameters<typeof window.api.brandTemplates.confirmLineup>[0]) =>
  act('lineup', async () => {
    const { count } = await window.api.brandTemplates.confirmLineup(input)
    lineupId.value = ''
    notice.value = k('lineup.started', { count })
  })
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
  if (pricing?.ok) points.value = pricing.models.find((model) => model.capability === 'image' && model.enabled && model.model === state.value?.imageModel)?.points ?? pricing.defaults.points.image
  poll()
})
onUnmounted(() => clearTimeout(timer))
watch(() => props.view, () => { void load().catch(() => undefined) })
</script>

<template>
  <div class="brt" data-testid="brand-templates">
    <div class="vg-card brt__kit">
      <b>{{ k('kitTitle') }}</b>
      <span class="brt__mark" :class="{ 'is-empty': !kitReady, 'has-logo': kit?.wordmarkPath }">
        <img v-if="kit?.wordmarkPath" :src="thumbnailUrl(kit.wordmarkPath, 160)" alt="" />
        <b v-else>{{ kit?.brandName || k('kitEmpty') }}</b>
      </span>
      <small>{{ kitReady ? k('kitReady', { gift: kit?.giftBoxPath ? k('has') : k('hasNot'), policy: kit?.policyVi ? k('has') : k('hasNot') }) : k('kitHint') }}</small>
      <button type="button" class="vg-btn vg-btn--sm" data-testid="brand-kit-open" @click="kitOpen = true"><PenLine :size="14" />{{ kitReady ? k('kitEdit') : k('kitFill') }}</button>
    </div>

    <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('close')" @click="error = ''"><X :size="14" /></button></div>
    <div v-if="notice" class="vg-notice vg-notice--success" role="status"><Check :size="14" /><span>{{ notice }}</span></div>

    <!-- 套模板 -->
    <template v-if="view === 'new'">
      <section class="vg-card brt__card">
        <div class="brt__step"><h2>1 {{ k('step1') }}</h2><p>{{ k('selected', { count: picks.length }) }} · {{ k('step1Hint', { max: BRAND_MAX_ITEMS }) }}</p>
          <div class="vg-seg vg-seg--sm" role="group" :aria-label="k('step1')">
            <button v-for="item in SOURCES" :key="item.key" type="button" class="vg-seg__btn" :class="{ 'is-active': source === item.key }" :aria-pressed="source === item.key" :data-testid="`brand-source-${item.key}`" @click="source = item.key">{{ k(item.label) }}</button>
          </div>
        </div>
        <div v-if="source === 'draft'" class="brt__drafts">
          <button v-for="draft in usableDrafts" :key="draft.id" type="button" class="brt__draft" :class="{ 'is-on': picks.some((pick) => pick.draftId === draft.id) }" :title="draft.source.title" @click="toggleDraft(draft)">
            <img :src="thumbnailUrl(draft.sourceImages[0], 120)" alt="" /><span>{{ draft.source.title || draft.title }}</span><em><Check :size="11" /></em>
          </button>
          <p v-if="!usableDrafts.length" class="brt__empty">{{ k('noDrafts') }}</p>
        </div>
        <BrandLivePicker v-else-if="source === 'live'" ref="livePicker" :picked="picks.flatMap((pick) => (pick.live ? [pick.live.productId] : []))" :busy="Boolean(busy)" @toggle="toggleLive" @restore="restoreLive({ shopKey: $event.shopKey, productId: $event.row.productId }, $event.row.name)" />
        <ul v-if="picks.length || byFile" class="brt__picks" @dragover.prevent @drop.prevent="onDrop">
          <li v-for="pick in picks" :key="pick.key">
            <img v-if="pick.path" :src="pick.live ? pick.path : thumbnailUrl(pick.path, 160)" alt="" />
            <span class="brt__pick">
              <span><input v-model="pick.name" class="vg-input vg-input--sm" :placeholder="k('name')" :aria-label="k('name')" maxlength="60" /><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('remove')" :title="k('remove')" @click="picks = picks.filter((item) => item.key !== pick.key)"><X :size="14" /></button></span>
              <input v-model="pick.facts" class="vg-input vg-input--sm" :placeholder="k(pick.live ? 'live.facts' : pick.draftId ? 'factsDraft' : 'factsPlaceholder')" :aria-label="k('facts')" maxlength="300" />
            </span>
          </li>
        </ul>
        <button v-if="byFile" type="button" class="brt__drop" :class="{ 'is-wide': !picks.length }" @dragover.prevent @drop.prevent="onDrop" @click="source === 'upload' ? pickImages() : (pickerOpen = true)">
          <component :is="source === 'upload' ? ImagePlus : Package" :size="18" /><b>{{ k(source === 'upload' ? 'pickImages' : 'pickProducts') }}</b><small>{{ k(source === 'upload' ? 'dropHint' : 'libraryHint') }}</small>
        </button>
      </section>

      <section class="vg-card brt__card">
        <div class="brt__step"><h2>2 {{ k('step2') }}</h2><p>{{ k('step2Hint', { max: BRAND_MAX_COVERS }) }}</p></div>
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

      <section class="vg-card brt__card brt__shots">
        <h2>3 {{ k('step3') }}</h2>
        <button v-for="shot in BRAND_SHOTS" :key="shot" type="button" class="vg-chip brt__shot" :class="{ 'is-on': shots.includes(shot) }" :aria-pressed="shots.includes(shot)" :disabled="shot === 'cover'" @click="toggleShot(shot)"><Check v-if="shots.includes(shot)" :size="12" />{{ k(`shot.${shot}`) }}</button>
        <p>{{ k('step3Hint') }}</p>
        <label class="brt__gift"><Gift :size="15" /><span>{{ k('giftBox') }}</span>
          <button type="button" class="vg-switch" :class="{ 'is-on': giftBox && kit?.giftBoxPath }" role="switch" :aria-checked="giftBox && Boolean(kit?.giftBoxPath)" :aria-label="k('giftBox')" :disabled="!kit?.giftBoxPath" @click="giftBox = !giftBox"><span class="vg-switch__track"></span></button>
          <small v-if="!kit?.giftBoxPath">{{ k('giftBoxNone') }}</small>
        </label>
      </section>

      <div class="km-actionbar">
        <span :class="picks.length ? 'km-ok' : 'km-lack'"><component :is="picks.length ? CircleCheck : CircleAlert" />{{ picks.length ? ut('k_lay_goods_n_products', [picks.length]) : ut('k_lay_goods_no_product') }}</span>
        <span :class="templateIds.length ? 'km-ok' : 'km-lack'"><component :is="templateIds.length ? CircleCheck : CircleAlert" />{{ templateIds.length ? ut('k_lay_goods_n_templates', [templateIds.length]) : ut('k_lay_goods_no_template') }}</span>
        <small class="brt__sum">{{ k('sumPer') }} {{ perProduct }}<template v-if="total"> · {{ k('sumTotal') }} {{ total }}</template></small>
        <div class="km-actionbar__right">
          <small v-if="!kitReady" class="brt__sum">{{ k('kitHint') }}</small>
          <small v-else-if="points !== null && total" class="brt__sum" :title="k('startHint')">{{ k('estimate') }} {{ k('pointsAbout', { points: points * total }) }} · {{ k('estimateNote') }}</small>
          <button v-if="!kitReady" type="button" class="vg-btn vg-btn--primary" @click="kitOpen = true"><PenLine :size="16" />{{ k('kitFill') }}</button>
          <button v-else type="button" class="vg-btn vg-btn--primary" :disabled="Boolean(blocked) || Boolean(busy)" data-testid="brand-start" @click="start"><LoaderCircle v-if="busy === 'start'" :size="16" class="vg-spin" /><Sparkles v-else :size="16" />{{ k('start') }}</button>
        </div>
      </div>
    </template>

    <!-- 做好的图 -->
    <div v-else class="brt__done">
      <div v-if="items.length" class="vg-card brt__bar">
        <button type="button" class="vg-btn vg-btn--sm" :disabled="!ready.length" @click="toggleAll"><Check :size="14" />{{ allChosen ? k('unselectAll') : k('selectAll') }}</button>
        <span>{{ k('selected', { count: chosen.length }) }}</span>
        <button v-if="waiting.length" type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" data-testid="brand-lineup-all" @click="confirmLineup({ ids: waiting.map((item) => item.id) })"><Check :size="14" />{{ k('lineup.all', { count: waiting.length }) }}</button>
        <span v-if="working" class="vg-pill vg-pill--blue"><LoaderCircle :size="12" class="vg-spin" />{{ k('working', { count: working }) }}</span>
        <span v-if="swapping" class="vg-pill vg-pill--blue"><LoaderCircle :size="12" class="vg-spin" />{{ k('live.swapping', { count: swapping }) }}</span>
        <span class="brt__bar-actions">
          <button type="button" class="vg-btn vg-btn--sm" :disabled="!chosen.length || Boolean(busy)" v-need="'exportDelete'" @click="removeOnes(chosen.map((item) => item.id))"><Trash2 :size="14" />{{ k('delete') }}</button>
          <button type="button" class="vg-btn vg-btn--sm" :disabled="!chosen.length || Boolean(busy)" @click="exportOnes(chosen.map((item) => item.id))"><Images :size="14" />{{ k('export') }}</button>
          <button v-if="reviewing" type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy) || Boolean(swapping)" data-testid="brand-live-check" @click="checkLive"><LoaderCircle v-if="busy === 'check'" :size="14" class="vg-spin" /><RefreshCw v-else :size="14" />{{ k('live.check', { count: reviewing }) }}</button>
          <button v-if="livesChosen.length" type="button" class="vg-btn vg-btn--sm" :class="{ 'vg-btn--primary': !draftsChosen.length }" :disabled="Boolean(busy)" v-need="['products','editShopProducts']" data-testid="brand-live-open" @click="liveOpen = true"><Store :size="14" />{{ k('live.swap', { count: livesChosen.length }) }}</button>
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
        @lineup="lineupId = item.id"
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
    <BrandLineupDialog v-if="lineupItem?.copy" :key="lineupItem.id" :item="lineupItem" :has-gift-box="Boolean(kit?.giftBoxPath)" :points="points" :busy="busy === 'lineup'" @close="lineupId = ''" @confirm="confirmLineup" />
    <BrandLiveDialog v-if="liveOpen && livesChosen.length" :items="livesChosen" :tried="tried" @close="liveOpen = false" @confirm="swapLive" />
    <BrandSceneDialog v-if="sceneOpen" :points="points" @close="sceneOpen = false" @created="onSceneCreated" />
    <ListingImageViewer v-if="viewer" :images="viewer.images" :index="viewer.index" :title="viewer.title" @update:index="viewer!.index = $event" @close="viewer = null" />
  </div>
</template>

<style scoped>
.brt { display: flex; flex: 1; flex-direction: column; gap: 14px; }
.brt__kit { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding: 10px 16px; font-size: 13px; }
.brt__kit > b { color: var(--km-text); font-size: 14px; }
.brt__kit > small { flex: 1; min-width: 180px; color: var(--km-muted); font-size: 13px; }
.brt__mark { display: grid; place-items: center; max-width: 160px; height: 32px; overflow: hidden; padding: 0 14px; border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-text); }
/* Logo 多半是深色字，只有白底上才看得清 */
.brt__mark.has-logo { background: white; }
.brt__mark img { max-width: 130px; max-height: 24px; object-fit: contain; }
.brt__mark b { max-width: 130px; overflow: hidden; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.brt__mark.is-empty b { color: var(--km-muted); font-weight: 400; }
.brt__card { display: flex; flex-direction: column; gap: 12px; }
.brt__card h2 { margin: 0; flex-shrink: 0; font-size: 14px; font-weight: 600; color: var(--km-text); }
.brt__card p { margin: 0; font-size: 13px; color: var(--km-muted); }
.brt__step { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.brt__step .vg-seg { margin-left: auto; }
.brt__drafts { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 10px; max-height: 300px; overflow-y: auto; }
.brt__draft { position: relative; display: flex; flex-direction: column; align-items: stretch; gap: 6px; padding: 6px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-panel-soft); color: var(--theme-text-secondary); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.brt__draft img { width: 100%; aspect-ratio: 1; border-radius: 6px; object-fit: cover; background: var(--km-raised); }
.brt__draft span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.brt__draft em { position: absolute; top: 11px; right: 11px; display: none; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: var(--theme-accent); color: var(--theme-on-accent); }
.brt__draft.is-on { border-color: var(--theme-accent); }
.brt__draft.is-on em { display: grid; }
.brt__empty { grid-column: 1 / -1; margin: 0; padding: 14px; font-size: 13px; color: var(--theme-text-muted); }
.brt__picks { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin: 0; padding: 0; list-style: none; }
.brt__picks:empty { display: none; }
.brt__picks li { display: flex; gap: 10px; min-width: 0; padding: 8px; border: 1px solid var(--km-line); border-radius: var(--km-radius-md); }
.brt__picks img { width: 70px; height: 70px; flex-shrink: 0; border-radius: var(--km-radius-sm); object-fit: cover; background: var(--km-raised); }
.brt__pick { display: flex; flex: 1; flex-direction: column; gap: 6px; min-width: 0; }
.brt__pick > span { display: flex; gap: 4px; }
.brt__pick .vg-input { flex: 1; width: 100%; min-width: 0; }
.brt__drop { display: flex; align-items: center; justify-content: center; gap: 10px; min-height: 52px; padding: 10px 16px; border: 1px dashed var(--km-control); border-radius: var(--km-radius-md); background: none; color: var(--km-text); font: inherit; font-size: 13px; cursor: pointer; }
.brt__drop.is-wide { min-height: 88px; }
.brt__drop:hover { background: var(--km-hover); }
.brt__drop b { font-weight: 600; }
.brt__drop small { color: var(--km-muted); font-size: 12px; }
.brt__templates { display: grid; grid-template-columns: repeat(auto-fill, minmax(122px, 1fr)); gap: 12px; }
.brt__template { position: relative; min-width: 0; border: 1px solid var(--theme-border); border-radius: 12px; background: var(--theme-panel-soft); overflow: hidden; }
.brt__template.is-on { border-color: var(--theme-accent); }
.brt__template-pick { display: flex; flex-direction: column; align-items: stretch; gap: 3px; width: 100%; padding: 0 0 10px; border: 0; background: none; color: var(--theme-text); font: inherit; text-align: left; cursor: pointer; }
.brt__template-pick b { padding: 7px 12px 0; font-size: 14px; font-weight: 600; }
.brt__template-pick small { padding: 0 12px; font-size: 12px; color: var(--theme-text-muted); }
.brt__cover { position: relative; display: block; aspect-ratio: 6 / 5; background: var(--theme-input); }
.brt__cover img { display: block; width: 100%; height: 100%; object-fit: cover; }
.brt__cover i { position: absolute; top: 8px; left: 8px; padding: 3px 8px; border-radius: 6px; background: var(--km-panel); color: var(--km-brand-text); font-size: 12px; font-style: normal; font-weight: 600; }
.brt__template-del { position: absolute; top: 8px; right: 8px; background: var(--theme-panel); }
.brt__template--new { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; min-height: 200px; padding: 14px; border-style: dashed; color: var(--theme-text-secondary); font: inherit; font-size: 13px; text-align: center; cursor: pointer; }
.brt__template--new small { font-size: 12px; color: var(--theme-text-muted); }
.brt__shots { flex-flow: row wrap; align-items: center; gap: 8px 10px; }
.brt__shot { display: inline-flex; align-items: center; gap: 5px; height: 32px; padding: 0 12px; border: 1px solid var(--theme-border-control); cursor: pointer; }
.brt__shot.is-on { border-color: color-mix(in srgb, var(--theme-accent) 55%, transparent); background: var(--theme-accent-soft); color: var(--theme-control-selected-text); }
.brt__shot:disabled { cursor: default; }
.brt__gift { display: flex; align-items: center; gap: 8px; margin-left: auto; font-size: 13px; color: var(--theme-text-secondary); }
.brt__gift small { font-size: 12px; color: var(--theme-text-muted); }
.brt__sum { color: var(--km-muted); font-size: 13px; }
.brt__done { display: flex; flex-direction: column; gap: 12px; }
.brt__bar { position: sticky; top: 0; z-index: 3; display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 10px 14px; font-size: 13px; color: var(--theme-text-secondary); }
.brt__bar-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-left: auto; }
@media (max-width: 1360px) { .brt__picks { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
