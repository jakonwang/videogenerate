<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { isOwner } from '@/lib/teamAccess'
import { askConfirm } from '@/lib/askUser'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, ArrowLeft, ArrowRight, Check, DollarSign, ExternalLink, FileText, Grid3x3, Image as ImageIcon, ImagePlus, Layers, LoaderCircle, Plus, RefreshCw, Search, Send, Smartphone, Sparkles, Stamp, Trash2, Truck, Type, X, ZoomIn } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import ListingImageViewer from './ListingImageViewer.vue'
import {
  LISTING_MAX_DESCRIPTION_IMAGES,
  LISTING_MAX_IMAGES,
  LISTING_TITLE_MAX,
  listingSellableSkus,
  listingSingleSku,
  listingSkuLabel,
  type ListingAttribute,
  type ListingCategoryOption,
  type ListingDraftView,
  type ListingImage,
  type ListingShopOption,
  type ListingStage,
} from '../../../../../shared/listingDraft'
import { marketPrice, shopMarket, shopMarketOf } from '../../../../../shared/shopMarket'

/** 一键上新 · 上架编辑：左边这批商品，中间分区编辑，右边买家预览 + 发布前检查 */
const props = defineProps<{ draftId?: string }>()
const emit = defineEmits<{ select: [id: string]; publish: [ids: string[]] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.${key}`, params)

const drafts = ref<ListingDraftView[]>([])
const local = ref<ListingDraftView | null>(null)
const shops = ref<ListingShopOption[]>([])
const templates = ref<Array<{ id: string; name: string }>>([])
const error = ref('')
const saving = ref(false)
const dirty = ref(false)
const section = ref('title')
const categoryKeyword = ref('')
const categoryOptions = ref<ListingCategoryOption[]>([])
const categoryBusy = ref(false)
// 推荐类目（店铺最近用过的 + 按标题匹配的），每个商品打开类目页时拉一次
const categoryRec = ref<{ draftId: string; recent: ListingCategoryOption[]; suggested: ListingCategoryOption[] } | null>(null)
const recBusy = ref(false)
// 按层级选：每一列是某一级下面的类目
type CategoryColumn = { parentId: string; items: Array<{ id: string; name: string; leaf: boolean }>; picked: string }
const browseOpen = ref(false)
const columns = ref<CategoryColumn[]>([])
const browseBusy = ref(false)
const pricing = ref({ rate: 0, markup: 0, shipping: 0 })

const selectedId = computed(() => props.draftId || drafts.value[0]?.id || '')
const draft = computed(() => local.value)
const running = computed(() => draft.value?.status === 'running')
const minPrice = computed(() => {
  const prices = (draft.value ? listingSellableSkus(draft.value) : []).filter((sku) => sku.price > 0).map((sku) => sku.price)
  return prices.length ? Math.min(...prices) : 0
})
const blocking = computed(() => (draft.value?.checks || []).filter((check) => !check.ok && check.blocking).length)
/** 这个商品要上到哪个国家：类目、币种、语言都按它 */
const market = computed(() => shopMarketOf(draft.value?.market))
const symbol = computed(() => shopMarket(market.value).symbol)
const priceStep = computed(() => (shopMarket(market.value).decimals ? 1 : shopMarket(market.value).pricing.roundTo))
const lang = computed(() => t(`ai.launch.lang.${market.value}`))
const marketName = computed(() => t(`ai.launch.market.${market.value}`))
const marketShop = computed(() => shops.value.find((shop) => shop.region === market.value && shop.loggedIn) || shops.value.find((shop) => shop.region === market.value))
// 点图片放大看
const viewer = ref<{ images: string[]; index: number; title: string } | null>(null)
const viewImages = (images: string[], index: number, title: string) => { if (images.length) viewer.value = { images, index, title } }

const swapPool = computed(() => {
  const used = new Set((draft.value?.images || []).map((image) => image.original))
  const sku = (draft.value?.skuProps || []).flatMap((prop) => prop.values.map((value) => value.image || '')).filter(Boolean)
  return Array.from(new Set([...(draft.value?.brandImages || []).filter((path) => !descImages.value.includes(path)), ...(draft.value?.uploadImages || []).filter((path) => !descImages.value.includes(path)), ...(draft.value?.sourceImages || []), ...sku])).filter((path) => !used.has(path))
})
const SECTIONS = [
  { key: 'title', icon: Type },
  { key: 'images', icon: ImageIcon },
  { key: 'skus', icon: DollarSign },
  { key: 'description', icon: FileText },
  { key: 'category', icon: Grid3x3 },
  { key: 'logistics', icon: Truck },
] as const
const CHECK_SECTION: Record<string, string> = { title: 'title', images: 'images', skus: 'skus', description: 'description', logistics: 'logistics', category: 'category', attributes: 'category', banned: 'title' }
const STATUS_PILL: Record<string, string> = { running: 'vg-pill--blue', failed: 'vg-pill--red', ready: 'vg-pill--green', incomplete: 'vg-pill--amber', published: 'vg-pill--accent' }
const messageOf = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
const cover = (item: ListingDraftView) => item.images[0]?.path || item.sourceImages[0] || ''
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value))
const sectionHasIssue = (key: string) => (draft.value?.checks || []).some((check) => !check.ok && CHECK_SECTION[check.key] === key)

async function loadList() {
  try {
    const seq = editSeq
    drafts.value = await window.api.listingDrafts.list()
    const fresh = drafts.value.find((item) => item.id === selectedId.value) || null
    // 自己在改的时候不拿服务端的覆盖；请求发出后又改过（或正在存）也不覆盖，免得旧数据盖掉刚输入的
    if (fresh && (!local.value || local.value.id !== fresh.id || (!dirty.value && !saving.value && seq === editSeq))) {
      local.value = plain(fresh)
      pricing.value = { ...fresh.options.pricing }
    }
    if (!fresh) local.value = null
  } catch (cause) {
    error.value = messageOf(cause)
  }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined
/** 每改一次 +1：用来判断服务端回来的数据是不是比手上的旧 */
let editSeq = 0
function touch() {
  editSeq += 1
  dirty.value = true
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => void save(), 700)
}

async function save() {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = undefined
  const value = local.value
  if (!value || !dirty.value) return
  const seq = editSeq
  saving.value = true
  dirty.value = false
  try {
    const next = await window.api.listingDrafts.update({
      id: value.id,
      patch: plain({ singleSku: listingSingleSku(value), descriptionImages: value.descriptionImages || [], title: value.title, description: value.description, code: value.code || '', images: value.images, skus: value.skus, skuProps: value.skuProps, logistics: value.logistics, category: value.category || null, attributes: value.attributes }),
    })
    // 存的过程中又改了、或者已经换到别的商品，就不拿回来的覆盖
    if (next && seq === editSeq && !dirty.value && local.value?.id === value.id) local.value = plain(next)
  } catch (cause) {
    error.value = messageOf(cause)
    if (local.value?.id === value.id) dirty.value = true
  } finally {
    saving.value = false
  }
}

async function act(work: () => Promise<ListingDraftView | null | unknown>) {
  error.value = ''
  try {
    await save()
    const next = await work()
    if (next && typeof next === 'object' && 'checks' in next) local.value = plain(next as ListingDraftView)
    await loadList()
  } catch (cause) {
    error.value = messageOf(cause)
  }
}

const retry = (stage: ListingStage, watermarkTemplateId?: string) => act(() => window.api.listingDrafts.retry({ id: local.value!.id, stage, watermarkTemplateId }))
const reprice = () => act(() => window.api.listingDrafts.reprice({ id: local.value!.id, pricing: { ...pricing.value } }))
async function remove(id: string) {
  if (!(await askConfirm(k('removeConfirm'), { danger: true }))) return
  await act(() => window.api.listingDrafts.remove(id))
  if (id === selectedId.value && drafts.value[0]) emit('select', drafts.value[0].id)
}

// 标题中文对照：AI 写标题时一起给；没有的（旧草稿、手改的）停手 1 秒后再去翻
const zhOf = (title: string) => local.value?.titleZh?.[title.trim()] || ''
const zhBusy = ref<string[]>([])
const zhFailed = ref<string[]>([])
async function translate(title: string) {
  const value = local.value
  const text = title.trim()
  if (!value || !text || zhOf(text) || zhBusy.value.includes(text)) return
  zhBusy.value.push(text)
  zhFailed.value = zhFailed.value.filter((item) => item !== text)
  try {
    const zh = await window.api.listingDrafts.translateTitle({ id: value.id, title: text })
    if (local.value?.id === value.id) local.value.titleZh = { ...(local.value.titleZh || {}), [text]: zh }
  } catch {
    zhFailed.value.push(text)
  } finally {
    zhBusy.value = zhBusy.value.filter((item) => item !== text)
  }
}
let zhTimer: ReturnType<typeof setTimeout> | undefined
watch([section, () => local.value?.id, () => local.value?.titleOptions?.join('\n')], () => {
  clearTimeout(zhTimer)
  const value = local.value
  if (section.value !== 'title' || !value) return
  zhTimer = setTimeout(() => {
    for (const title of value.titleOptions) if (title.trim().length >= 10) void translate(title)
  }, 1000)
})
onUnmounted(() => clearTimeout(zhTimer))

function pickTitle(title: string) {
  if (!local.value) return
  local.value.title = title
  touch()
}
function moveImage(index: number, delta: number) {
  const list = local.value!.images
  const target = index + delta
  if (target < 0 || target >= list.length) return
  ;[list[index], list[target]] = [list[target], list[index]]
  touch()
}
function removeImage(index: number) {
  local.value!.images.splice(index, 1)
  touch()
}
function addImage(path: string) {
  if (!local.value || local.value.images.length >= LISTING_MAX_IMAGES) return
  local.value.images.push({ path, original: path, origin: local.value.brandImages?.includes(path) ? 'template' : local.value.uploadImages?.includes(path) ? 'upload' : local.value.sourceImages.includes(path) ? '1688' : 'sku' } as ListingImage)
  touch()
}
// 从电脑上传（按钮选、直接拖进来都行）
const uploading = ref(false)
const dragging = ref(false)
const uploadNote = ref('')
watch(() => props.draftId, () => (uploadNote.value = ''))
async function uploadImages(paths: string[], target: 'main' | 'description') {
  const id = local.value?.id
  if (!id || !paths.length || uploading.value || running.value) return
  uploading.value = true
  uploadNote.value = ''
  await act(async () => {
    const result = await window.api.listingDrafts.addImages({ id, paths, target })
    if (result.failed.length) uploadNote.value = k('uploadFailed', { count: result.failed.length, names: result.failed.slice(0, 3).join('、') })
    // 传的过程中换到别的商品了，就不拿回来盖掉现在这个
    return local.value?.id === id ? result.draft : null
  })
  uploading.value = false
}
async function pickUploads(target: 'main' | 'description') {
  const paths = (await window.api.pickFiles({ title: k('uploadImages'), filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }], multiple: true })) as string[]
  await uploadImages(paths || [], target)
}
function dropUploads(event: DragEvent, target: 'main' | 'description') {
  dragging.value = false
  void uploadImages(Array.from(event.dataTransfer?.files || []).map((file) => window.api.getPathForFile(file)).filter(Boolean), target)
}
// 不分规格（没设过时只有一个 SKU 就是不分规格）
const single = computed(() => (draft.value ? listingSingleSku(draft.value) : false))
function toggleSingle() {
  if (!local.value) return
  local.value.singleSku = !single.value
  touch()
}

// 详情图：从主图 / 1688 原图 / 详情图里批量挑
const descPickerOpen = ref(false)
const descPicked = ref<string[]>([])
const descPool = computed(() => {
  const value = draft.value
  if (!value) return [] as Array<{ group: string; paths: string[] }>
  const main = value.images.map((image) => image.path)
  const source = value.sourceImages.filter((path) => !main.includes(path) && !value.images.some((image) => image.original === path))
  return [
    { group: k('descGroupMain'), paths: main },
    { group: k('descGroupBrand'), paths: (value.brandImages || []).filter((path) => !main.includes(path)) },
    { group: k('descGroupUpload'), paths: (value.uploadImages || []).filter((path) => !main.includes(path)) },
    { group: k('descGroupSource'), paths: source },
    { group: k('descGroupDetail'), paths: value.detailImages },
  ].filter((entry) => entry.paths.length)
})
const descImages = computed(() => draft.value?.descriptionImages || [])
const descRoom = computed(() => LISTING_MAX_DESCRIPTION_IMAGES - descImages.value.length)
function openDescPicker() {
  descPicked.value = []
  descPickerOpen.value = !descPickerOpen.value
}
function toggleDescPick(path: string) {
  const index = descPicked.value.indexOf(path)
  if (index >= 0) descPicked.value.splice(index, 1)
  else if (descPicked.value.length < descRoom.value) descPicked.value.push(path)
}
function pickAllMain() {
  const main = (draft.value?.images || []).map((image) => image.path).filter((path) => !descImages.value.includes(path))
  descPicked.value = main.slice(0, descRoom.value)
}
function addDescImages() {
  if (!local.value || !descPicked.value.length) return
  local.value.descriptionImages = Array.from(new Set([...(local.value.descriptionImages || []), ...descPicked.value])).slice(0, LISTING_MAX_DESCRIPTION_IMAGES)
  descPicked.value = []
  descPickerOpen.value = false
  touch()
}
function moveDescImage(index: number, offset: number) {
  const list = local.value?.descriptionImages
  if (!list) return
  const target = index + offset
  if (target < 0 || target >= list.length) return
  ;[list[index], list[target]] = [list[target], list[index]]
  touch()
}
function removeDescImage(index: number) {
  local.value?.descriptionImages?.splice(index, 1)
  touch()
}

function applyStock(value: number) {
  for (const sku of local.value!.skus) sku.stock = Math.max(0, Math.round(value))
  touch()
}

async function searchCategory() {
  if (!marketShop.value || !categoryKeyword.value.trim()) return
  categoryBusy.value = true
  error.value = ''
  try {
    categoryOptions.value = await window.api.listingDrafts.searchCategories({ shopKey: marketShop.value.shopKey, keyword: categoryKeyword.value.trim(), lang: locale.value })
    if (!categoryOptions.value.length) error.value = k('categoryNone')
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    categoryBusy.value = false
  }
}

async function chooseCategory(option: ListingCategoryOption) {
  if (!local.value || !marketShop.value) return
  local.value.category = { id: option.id, path: option.path }
  categoryOptions.value = []
  categoryBusy.value = true
  try {
    const list = await window.api.listingDrafts.categoryAttributes({ shopKey: marketShop.value.shopKey, categoryId: option.id, lang: locale.value })
    const old = new Map(local.value.attributes.map((attr) => [attr.name, attr.value]))
    local.value.attributes = list.map((attr): ListingAttribute => ({ id: attr.id, name: attr.name, ...(attr.label ? { label: attr.label } : {}), required: attr.required, value: old.get(attr.name) || attr.value || '', ...(attr.options?.length ? { options: attr.options } : {}) }))
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    categoryBusy.value = false
  }
  touch()
}

async function loadRecommend(force = false) {
  const value = local.value
  if (!value || !marketShop.value || recBusy.value) return
  if (!force && categoryRec.value?.draftId === value.id) return
  recBusy.value = true
  try {
    const result = await window.api.listingDrafts.recommendCategories({ shopKey: marketShop.value.shopKey, draftId: value.id, lang: locale.value })
    categoryRec.value = { draftId: value.id, ...result }
  } catch (cause) {
    error.value = messageOf(cause)
    categoryRec.value = { draftId: value.id, recent: [], suggested: [] }
  } finally {
    recBusy.value = false
  }
}

async function openColumn(depth: number, parentId: string) {
  if (!marketShop.value) return
  browseBusy.value = true
  try {
    const items = await window.api.listingDrafts.categoryChildren({ shopKey: marketShop.value.shopKey, parentId, lang: locale.value })
    columns.value = [...columns.value.slice(0, depth), { parentId, items, picked: '' }]
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    browseBusy.value = false
  }
}

async function toggleBrowse() {
  browseOpen.value = !browseOpen.value
  if (browseOpen.value && !columns.value.length) await openColumn(0, '0')
}

async function pickColumn(depth: number, item: { id: string; name: string; leaf: boolean }) {
  const column = columns.value[depth]
  if (!column) return
  column.picked = item.id
  if (!item.leaf) return await openColumn(depth + 1, item.id)
  columns.value = columns.value.slice(0, depth + 1)
  const path = columns.value.map((col) => col.items.find((entry) => entry.id === col.picked)?.name || '')
  browseOpen.value = false
  await chooseCategory({ id: item.id, path })
}

function suggestKeyword() {
  const value = local.value
  if (!value) return
  categoryKeyword.value = value.title.split(/[,，|-]/)[0].split(' ').slice(0, 4).join(' ')
}

const openSeller = (productId?: string) => marketShop.value && window.api.sellerInventory.openSellerCenter(marketShop.value.shopKey, productId ? `/product/edit/${productId}` : '/product/manage')

watch([section, () => local.value?.id, () => marketShop.value?.shopKey], () => {
  if (section.value === 'category') void loadRecommend()
})

watch(selectedId, () => {
  // 换商品前先把没存的存掉（save 一开始就拿好了要存的内容）
  void save()
  local.value = null
  browseOpen.value = false
  columns.value = []
  dirty.value = false
  categoryOptions.value = []
  void loadList()
})

let timer: ReturnType<typeof setInterval> | undefined
onMounted(async () => {
  await loadList()
  const [shopList, list] = await Promise.all([window.api.listingDrafts.shops().catch(() => []), window.api.productWatermark.listTemplates({ ownerComputer: true }).catch(() => [])])
  shops.value = shopList
  templates.value = Array.isArray(list) ? list : []
  if (local.value && !categoryKeyword.value) suggestKeyword()
  timer = setInterval(() => {
    if (drafts.value.some((item) => item.status === 'running' || item.publishes.some((entry) => entry.status === 'queued' || entry.status === 'running'))) void loadList()
  }, 3000)
})
onUnmounted(() => {
  if (timer) clearInterval(timer)
  if (saveTimer) clearTimeout(saveTimer)
  void save()
})
</script>

<template>
  <div class="led" data-testid="listing-editor">
    <!-- 左：这批商品 -->
    <aside class="vg-card led__queue">
      <div class="led__head"><span class="led__ico"><Layers :size="15" /></span><h3>{{ k('queueTitle') }}</h3><span class="vg-count">{{ drafts.length }}</span></div>
      <div class="led__items">
        <button v-for="item in drafts" :key="item.id" type="button" class="led__q" :class="{ 'is-on': item.id === selectedId }" @click="emit('select', item.id)">
          <span class="led__thumb"><img v-if="cover(item)" :src="thumbnailUrl(cover(item), 96)" alt="" /><LoaderCircle v-else :size="16" class="vg-spin" /></span>
          <span class="led__q-text">
            <b>{{ item.title || item.source.title || item.source.offerId }}</b>
            <span class="vg-pill vg-pill--dot" :class="STATUS_PILL[item.status]">{{ k(`status.${item.status}`, { count: item.checks.filter((c) => !c.ok && c.blocking).length }) }}</span>
          </span>
        </button>
        <p v-if="!drafts.length" class="led__empty">{{ k('noDrafts') }}</p>
      </div>
    </aside>

    <!-- 中：分区编辑 -->
    <section class="vg-card led__main">
      <template v-if="draft">
        <nav class="led__tabs">
          <button v-for="item in SECTIONS" :key="item.key" type="button" :class="{ 'is-on': section === item.key }" @click="section = item.key"><component :is="item.icon" :size="14" />{{ k(`section.${item.key}`) }}<em v-if="sectionHasIssue(item.key)" /></button>
          <span class="led__save">{{ saving ? k('saving') : dirty ? k('unsaved') : k('saved') }}</span>
        </nav>
        <div v-if="error" class="vg-notice vg-notice--danger led__notice" role="alert"><span>{{ error }}</span><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('close')" @click="error = ''"><X :size="14" /></button></div>

        <!-- 采集 / AI 在跑 -->
        <div v-if="running || draft.status === 'failed'" class="led__stages">
          <span v-for="stage in (['collect', 'copy', 'images'] as const)" :key="stage" class="led__stage" :class="`is-${draft.stages[stage].status}`">
            <LoaderCircle v-if="draft.stages[stage].status === 'running'" :size="13" class="vg-spin" /><Check v-else-if="draft.stages[stage].status === 'done'" :size="13" /><AlertTriangle v-else-if="draft.stages[stage].status === 'failed'" :size="13" />
            {{ k(`stage.${stage}`) }}
          </span>
          <template v-for="stage in (['collect', 'copy', 'images'] as const)" :key="`e-${stage}`">
            <span v-if="draft.stages[stage].status === 'failed'" class="led__stage-error">{{ draft.stages[stage].error }}<button type="button" class="vg-btn vg-btn--sm" @click="retry(stage)"><RefreshCw :size="13" />{{ k('retry') }}</button></span>
          </template>
        </div>

        <div class="led__body">
          <!-- 标题 -->
          <div v-show="section === 'title'" class="led__sec">
            <div class="led__sec-head"><h4>{{ k('section.title') }}</h4><span v-if="!draft.flags.length && draft.title" class="vg-pill vg-pill--green">{{ k('bannedOk') }}</span><span v-else-if="draft.flags.length" class="vg-pill vg-pill--amber">{{ k('bannedHit', { words: draft.flags.join('、') }) }}</span>
              <button type="button" class="vg-btn vg-btn--sm led__ai" :disabled="running" @click="retry('copy')"><Sparkles :size="13" />{{ k('regenerateCopy') }}</button></div>
            <p class="led__src"><span class="vg-pill">{{ k('sourceTitle') }}</span>{{ draft.source.title || '—' }}<a v-if="draft.source.url" :href="draft.source.url" target="_blank" rel="noreferrer"><ExternalLink :size="12" /></a></p>
            <button v-for="(title, index) in draft.titleOptions" :key="index" type="button" class="led__title-opt" :class="{ 'is-on': title === draft.title }" @click="pickTitle(title)">
              <span class="led__radio" /><span>{{ title }}<em class="led__zh" data-testid="listing-title-zh">{{ zhOf(title) || (zhBusy.includes(title.trim()) ? k('zhLoading') : '') }}</em><small>{{ k('titleLength', { length: title.length }) }}</small></span>
            </button>
            <label class="led__field"><span>{{ k('titleEdit') }} · {{ draft.title.length }}/{{ LISTING_TITLE_MAX }}</span><textarea v-model="draft.title" class="vg-textarea" rows="2" :maxlength="LISTING_TITLE_MAX" @input="touch" /></label>
            <p v-if="draft.title.trim()" class="led__zh led__zh--final" data-testid="listing-final-title-zh"><span class="vg-pill">{{ k('zhLabel') }}</span>{{ zhOf(draft.title) || (zhBusy.includes(draft.title.trim()) ? k('zhLoading') : zhFailed.includes(draft.title.trim()) ? k('zhFailed') : k('zhManual')) }}<button v-if="!zhOf(draft.title) && !zhBusy.includes(draft.title.trim())" type="button" class="vg-btn vg-btn--ghost vg-btn--sm" data-testid="listing-translate-title" @click="translate(draft.title)"><RefreshCw :size="12" />{{ zhFailed.includes(draft.title.trim()) ? k('zhRetry') : k('zhTranslate') }}</button></p>
            <label class="led__field led__field--short"><span>{{ k('code') }}</span><input v-model="draft.code" class="vg-input vg-input--sm" :placeholder="k('codePlaceholder')" maxlength="40" @input="touch" /></label>
          </div>

          <!-- 主图 -->
          <div v-show="section === 'images'" class="led__sec" @dragover.prevent="dragging = true" @dragleave.self="dragging = false" @drop.prevent="(event) => dropUploads(event, 'main')">
            <div class="led__sec-head"><h4>{{ k('section.images') }}</h4><small>{{ k('imagesHint', { count: draft.images.length, max: LISTING_MAX_IMAGES }) }}</small>
              <select class="vg-select vg-select--sm led__wm" :value="draft.options.watermarkTemplateId" :disabled="running" @change="retry('images', ($event.target as HTMLSelectElement).value)">
                <option value="">{{ k('noWatermark') }}</option>
                <option v-for="item in templates" :key="item.id" :value="item.id">{{ k('watermarkWith', { name: item.name }) }}</option>
              </select>
            </div>
            <div class="led__imgs">
              <div v-for="(image, index) in draft.images" :key="image.path" class="led__img">
                <img :src="thumbnailUrl(image.path, 240)" alt="" class="led__zoomable" data-testid="listing-image-tile" @click="viewImages(draft.images.map((item) => item.path), index, k('mainImages'))" />
                <span v-if="index === 0" class="led__badge">{{ k('cover') }}</span>
                <span v-if="image.path !== image.original" class="led__badge led__badge--wm"><Stamp :size="10" />{{ k('watermarked') }}</span>
                <span class="led__img-tools">
                  <button type="button" :aria-label="k('moveLeft')" :disabled="index === 0" @click="moveImage(index, -1)"><ArrowLeft :size="12" /></button>
                  <button type="button" :aria-label="k('removeImage')" @click="removeImage(index)"><Trash2 :size="12" /></button>
                  <button type="button" :aria-label="k('moveRight')" :disabled="index === draft.images.length - 1" @click="moveImage(index, 1)"><ArrowRight :size="12" /></button>
                </span>
              </div>
              <button v-if="draft.images.length < LISTING_MAX_IMAGES" type="button" class="led__upload" :class="{ 'is-over': dragging }" :disabled="uploading || running" data-testid="listing-upload" @click="pickUploads('main')">
                <LoaderCircle v-if="uploading" :size="20" class="vg-spin" /><ImagePlus v-else :size="20" />
                <span>{{ uploading ? k('uploading') : k('uploadImages') }}</span>
              </button>
            </div>
            <p class="led__muted">{{ uploadNote || k('uploadHint') }}</p>
            <div v-if="swapPool.length" class="led__pool">
              <span>{{ k('sourcePool') }}</span>
              <span v-for="(path, index) in swapPool" :key="path" class="led__pool-cell"><button type="button" class="led__pool-img" :disabled="draft.images.length >= LISTING_MAX_IMAGES" :title="k('addImage')" @click="addImage(path)"><img :src="thumbnailUrl(path, 96)" alt="" /><Plus :size="12" /></button><button type="button" class="led__pool-zoom" :aria-label="k('viewImage')" :title="k('viewImage')" @click="viewImages(swapPool, index, k('sourcePool'))"><ZoomIn :size="11" /></button></span>
            </div>
          </div>

          <!-- 规格与价格 -->
          <div v-show="section === 'skus'" class="led__sec">
            <div class="led__sec-head">
              <h4>{{ k('section.skus') }}</h4>
              <label v-if="draft.skus.length > 1 || draft.skuProps.length" class="led__single">
                <span>{{ k('singleSku') }}</span>
                <button type="button" class="vg-switch" :class="{ 'is-on': single }" role="switch" :aria-checked="single" :aria-label="k('singleSku')" data-testid="listing-single-sku" @click="toggleSingle"><span class="vg-switch__track"></span></button>
              </label>
            </div>
            <p v-if="single" class="led__muted led__single-tip">{{ k('singleSkuTip') }}</p>
            <div class="led__formula">
              <DollarSign :size="14" />{{ k('formula') }}
              <label>{{ k('rate', { symbol }) }}<input v-model.number="pricing.rate" type="number" step="any" class="vg-input vg-input--sm" /></label>
              <label>{{ k('markup') }}<input v-model.number="pricing.markup" type="number" step="0.1" class="vg-input vg-input--sm" /></label>
              <label>{{ k('shipping', { symbol }) }}<input v-model.number="pricing.shipping" type="number" step="any" class="vg-input vg-input--sm" /></label>
              <button type="button" class="vg-btn vg-btn--sm" v-need="'listingDrafts.reprice'" @click="reprice"><RefreshCw :size="13" />{{ k('reprice') }}</button>
            </div>
            <div v-for="prop in single ? [] : draft.skuProps" :key="prop.id" class="led__props">
              <label><span>{{ prop.name }} →</span><input v-model="prop.nameVi" class="vg-input vg-input--sm" @input="touch" /></label>
              <label v-for="value in prop.values" :key="value.id"><span>{{ value.name }} →</span><input v-model="value.nameVi" class="vg-input vg-input--sm" @input="touch" /></label>
            </div>
            <div class="led__table-wrap">
              <table class="led__table">
                <thead><tr><th>{{ k('colOn') }}</th><th>{{ k('colSku') }}</th><th>{{ k('colCost') }}</th><th>{{ k('colPrice', { symbol }) }}</th><th>{{ k('colStock') }} <button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="applyStock(draft.options.defaultStock)">{{ k('stockAll', { stock: draft.options.defaultStock }) }}</button></th><th>{{ k('colCode') }}</th></tr></thead>
                <tbody>
                  <tr v-for="sku in single ? listingSellableSkus(draft) : draft.skus" :key="sku.id" :class="{ 'is-off': !sku.enabled && !single }">
                    <td><input v-if="!single" v-model="sku.enabled" type="checkbox" @change="touch" /><Check v-else :size="14" class="led__on" /></td>
                    <td v-if="single">{{ k('singleSkuRow') }}<small>{{ k('singleSkuFrom', { name: listingSkuLabel(draft, sku, 'zh') }) }}</small></td>
                    <td v-else>{{ listingSkuLabel(draft, sku) || k('defaultSku') }}<small>{{ listingSkuLabel(draft, sku, 'zh') }}</small></td>
                    <td class="led__muted">¥{{ sku.costCny.toFixed(2) }}</td>
                    <td><input v-model.number="sku.price" type="number" :step="priceStep" class="vg-input vg-input--sm" @input="touch" /></td>
                    <td><input v-model.number="sku.stock" type="number" min="0" class="vg-input vg-input--sm" @input="touch" /></td>
                    <td><input v-model="sku.sellerSku" class="vg-input vg-input--sm" @input="touch" /></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <!-- 详情 -->
          <div v-show="section === 'description'" class="led__sec">
            <div class="led__sec-head"><h4>{{ k('section.description') }}</h4><button type="button" class="vg-btn vg-btn--sm led__ai" :disabled="running" @click="retry('copy')"><Sparkles :size="13" />{{ k('regenerateCopy') }}</button></div>
            <textarea v-model="draft.description" class="vg-textarea" rows="10" @input="touch" />
            <div v-if="draft.detailImages.length" class="led__pool"><span>{{ k('detailImages', { count: draft.detailImages.length }) }}</span><img v-for="(path, index) in draft.detailImages.slice(0, 12)" :key="path" :src="thumbnailUrl(path, 96)" alt="" class="led__pool-img led__zoomable" @click="viewImages(draft.detailImages, index, k('detailImages', { count: draft.detailImages.length }))" /></div>
            <div class="led__desc-imgs" data-testid="listing-desc-images">
              <div class="led__desc-head">
                <b>{{ k('descImages') }}</b><small>{{ descImages.length }}/{{ LISTING_MAX_DESCRIPTION_IMAGES }} · {{ k('descImagesHint') }}</small>
                <button type="button" class="vg-btn vg-btn--sm" :disabled="!descRoom || uploading || running" data-testid="listing-desc-upload" @click="pickUploads('description')"><ImagePlus :size="13" />{{ uploading ? k('uploading') : k('uploadImages') }}</button>
                <button type="button" class="vg-btn vg-btn--sm" :disabled="!descRoom" data-testid="listing-desc-pick" @click="openDescPicker"><ImageIcon :size="13" />{{ descPickerOpen ? k('descPickClose') : k('descPick') }}</button>
              </div>
              <div v-if="descImages.length" class="led__imgs led__imgs--desc">
                <div v-for="(path, index) in descImages" :key="path" class="led__img">
                  <img :src="thumbnailUrl(path, 240)" alt="" class="led__zoomable" @click="viewImages(descImages, index, k('descImages'))" />
                  <span class="led__img-tools">
                    <button type="button" :aria-label="k('moveLeft')" :disabled="index === 0" @click="moveDescImage(index, -1)"><ArrowLeft :size="12" /></button>
                    <button type="button" :aria-label="k('removeImage')" @click="removeDescImage(index)"><Trash2 :size="12" /></button>
                    <button type="button" :aria-label="k('moveRight')" :disabled="index === descImages.length - 1" @click="moveDescImage(index, 1)"><ArrowRight :size="12" /></button>
                  </span>
                </div>
              </div>
              <p v-else-if="!descPickerOpen" class="led__muted">{{ k('descImagesEmpty') }}</p>
              <div v-if="descPickerOpen" class="led__desc-picker" data-testid="listing-desc-picker">
                <div class="led__desc-picker-bar">
                  <button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" data-testid="listing-desc-all-main" @click="pickAllMain"><Check :size="13" />{{ k('descPickAllMain') }}</button>
                  <small>{{ k('descPicked', { count: descPicked.length, room: descRoom }) }}</small>
                  <button type="button" class="vg-btn vg-btn--primary vg-btn--sm" :disabled="!descPicked.length" data-testid="listing-desc-add" @click="addDescImages"><Plus :size="13" />{{ k('descAdd', { count: descPicked.length }) }}</button>
                </div>
                <template v-for="entry in descPool" :key="entry.group">
                  <small class="led__muted">{{ entry.group }}</small>
                  <div class="led__desc-grid">
                    <button v-for="path in entry.paths" :key="path" type="button" class="led__desc-cell" :class="{ 'is-on': descPicked.includes(path), 'is-used': descImages.includes(path) }" :disabled="descImages.includes(path)" :title="descImages.includes(path) ? k('descUsed') : ''" @click="toggleDescPick(path)">
                      <img :src="thumbnailUrl(path, 160)" alt="" />
                      <span class="led__desc-check"><Check v-if="descPicked.includes(path) || descImages.includes(path)" :size="11" /><template v-else>{{ '' }}</template></span>
                      <em v-if="descPicked.includes(path)">{{ descPicked.indexOf(path) + 1 }}</em>
                    </button>
                  </div>
                </template>
              </div>
            </div>
          </div>

          <!-- 类目属性 -->
          <div v-show="section === 'category'" class="led__sec">
            <div class="led__sec-head"><h4>{{ k('section.category') }}</h4><span v-if="draft.category" class="vg-pill vg-pill--accent">{{ draft.category.path.join(' › ') }}</span></div>
            <p v-if="!marketShop" class="vg-notice">{{ k('needShop', { market: marketName }) }}</p>
            <div v-else class="led__cat-search">
              <input v-model="categoryKeyword" class="vg-input vg-input--sm" :placeholder="k('categoryPlaceholder', { lang })" @keydown.enter="searchCategory" />
              <button type="button" class="vg-btn vg-btn--sm" :disabled="categoryBusy" @click="searchCategory"><LoaderCircle v-if="categoryBusy" :size="13" class="vg-spin" /><Search v-else :size="13" />{{ k('categorySearch') }}</button>
            </div>
            <button v-for="option in categoryOptions" :key="option.id" type="button" class="led__cat" @click="chooseCategory(option)">{{ option.path.join(' › ') }}</button>
            <template v-if="marketShop && !categoryOptions.length">
              <div class="led__rec" data-testid="listing-category-rec">
                <div class="led__rec-head">
                  <span><Sparkles :size="13" />{{ k('categoryRecTitle') }}</span>
                  <LoaderCircle v-if="recBusy" :size="13" class="vg-spin" />
                  <button v-else type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="loadRecommend(true)"><RefreshCw :size="12" />{{ k('categoryRecRefresh') }}</button>
                  <button type="button" class="vg-btn vg-btn--sm led__browse-btn" data-testid="listing-category-browse" @click="toggleBrowse"><Layers :size="13" />{{ browseOpen ? k('categoryBrowseClose') : k('categoryBrowse') }}</button>
                </div>
                <p v-if="recBusy && !categoryRec" class="led__muted">{{ k('categoryRecLoading') }}</p>
                <template v-if="categoryRec && categoryRec.draftId === draft.id">
                  <div v-if="categoryRec.suggested.length" class="led__rec-group"><small>{{ k('categoryRecSuggested') }}</small><button v-for="option in categoryRec.suggested" :key="option.id" type="button" class="led__chip" :class="{ 'is-on': draft.category?.id === option.id }" @click="chooseCategory(option)">{{ option.path.slice(-2).join(' › ') }}</button></div>
                  <div v-if="categoryRec.recent.length" class="led__rec-group"><small>{{ k('categoryRecRecent') }}</small><button v-for="option in categoryRec.recent" :key="option.id" type="button" class="led__chip" :class="{ 'is-on': draft.category?.id === option.id }" @click="chooseCategory(option)">{{ option.path.slice(-2).join(' › ') }}</button></div>
                  <p v-if="!recBusy && !categoryRec.suggested.length && !categoryRec.recent.length" class="led__muted">{{ k('categoryRecEmpty') }}</p>
                </template>
              </div>
              <div v-if="browseOpen" class="led__browse" data-testid="listing-category-columns">
                <div v-for="(column, depth) in columns" :key="column.parentId" class="led__col">
                  <button v-for="item in column.items" :key="item.id" type="button" :class="{ 'is-on': column.picked === item.id }" @click="pickColumn(depth, item)"><span>{{ item.name }}</span><ArrowRight v-if="!item.leaf" :size="12" /></button>
                </div>
                <LoaderCircle v-if="browseBusy" :size="16" class="vg-spin led__col-busy" />
              </div>
            </template>
            <div v-if="draft.attributes.length" class="led__attrs">
              <label v-for="attr in draft.attributes" :key="attr.id" :class="{ 'is-miss': attr.required && !attr.value.trim() }">
                <span :title="attr.label ? attr.name : ''">{{ attr.label || attr.name }}<i v-if="attr.required">*</i></span>
                <select v-if="attr.options?.length" v-model="attr.value" class="vg-select vg-select--sm" @change="touch"><option value="">—</option><option v-for="opt in attr.options" :key="opt.id" :value="opt.name">{{ opt.label ? `${opt.label}（${opt.name}）` : opt.name }}</option></select>
                <input v-else v-model="attr.value" class="vg-input vg-input--sm" @input="touch" />
              </label>
            </div>
          </div>

          <!-- 物流 -->
          <div v-show="section === 'logistics'" class="led__sec">
            <div class="led__sec-head"><h4>{{ k('section.logistics') }}</h4><small>{{ k('logisticsHint') }}</small></div>
            <div class="led__attrs">
              <label><span>{{ k('weight') }}</span><input v-model.number="draft.logistics.weightKg" type="number" step="0.01" min="0" class="vg-input vg-input--sm" @input="touch" /></label>
              <label><span>{{ k('length') }}</span><input v-model.number="draft.logistics.lengthCm" type="number" min="0" class="vg-input vg-input--sm" @input="touch" /></label>
              <label><span>{{ k('width') }}</span><input v-model.number="draft.logistics.widthCm" type="number" min="0" class="vg-input vg-input--sm" @input="touch" /></label>
              <label><span>{{ k('height') }}</span><input v-model.number="draft.logistics.heightCm" type="number" min="0" class="vg-input vg-input--sm" @input="touch" /></label>
            </div>
          </div>
        </div>
      </template>
      <div v-else class="vg-empty"><span class="vg-empty__icon"><Layers :size="22" /></span><p>{{ k('noDrafts') }}</p></div>
    </section>

    <!-- 右：预览 + 检查 -->
    <aside class="led__side">
      <section class="vg-card led__card">
        <div class="led__head"><span class="led__ico"><Smartphone :size="15" /></span><h3>{{ k('previewTitle') }}</h3></div>
        <div v-if="draft" class="led__phone">
          <div class="led__phone-img"><img v-if="draft.images[0]" :src="thumbnailUrl(draft.images[0].path, 320)" alt="" class="led__zoomable" @click="viewImages(draft.images.map((item) => item.path), 0, k('mainImages'))" /></div>
          <div class="led__phone-body">
            <b>{{ marketPrice(minPrice, market) }}</b>
            <span>{{ draft.title || '—' }}</span>
            <small>{{ k('previewVariants', { count: listingSellableSkus(draft).length }) }}</small>
          </div>
        </div>
      </section>
      <section v-if="draft" class="vg-card led__card">
        <div class="led__head"><span class="led__ico"><Check :size="15" /></span><h3>{{ k('checkTitle') }}</h3><span class="vg-pill" :class="blocking ? 'vg-pill--amber' : 'vg-pill--green'">{{ blocking ? k('checkMissing', { count: blocking }) : k('checkOk') }}</span></div>
        <button v-for="check in draft.checks" :key="check.key" type="button" class="led__check" :class="{ 'is-bad': !check.ok, 'is-warn': !check.ok && !check.blocking }" @click="section = CHECK_SECTION[check.key]">
          <Check v-if="check.ok" :size="14" /><AlertTriangle v-else :size="14" />{{ k(`check.${check.key}${check.ok ? '' : 'Bad'}`, { lang, ...check.params }) }}
        </button>
        <div v-for="entry in draft.publishes" :key="entry.shopKey" class="led__pub">
          <span>{{ entry.shopName }}</span><span class="vg-pill" :class="entry.status === 'done' ? 'vg-pill--green' : entry.status === 'failed' ? 'vg-pill--red' : 'vg-pill--blue'">{{ k(`pub.${entry.status}`) }}</span>
          <button v-if="entry.tiktokProductId && isOwner()" type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="openSeller(entry.tiktokProductId)"><ExternalLink :size="12" /></button>
        </div>
        <button type="button" class="vg-btn vg-btn--primary vg-btn--block" :disabled="blocking > 0 || running" data-testid="listing-go-publish" @click="save().then(() => emit('publish', [draft!.id]))"><Send :size="15" />{{ k('goPublish') }}</button>
        <button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="remove(draft.id)"><Trash2 :size="13" />{{ k('removeDraft') }}</button>
      </section>
    </aside>
  </div>
  <ListingImageViewer v-if="viewer" :images="viewer.images" :index="viewer.index" :title="viewer.title" @update:index="(value) => viewer && (viewer.index = value)" @close="viewer = null" />
</template>

<style scoped>
.led__zh { display: block; margin-top: 3px; font-size: 13px; font-style: normal; line-height: 1.5; color: var(--theme-text-muted); }
.led__zh--final { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: -4px 0 4px; }
.led__zh--final .vg-btn { margin-left: auto; }
.led__desc-imgs { display: flex; flex-direction: column; gap: 10px; margin-top: 4px; padding-top: 14px; border-top: 1px solid var(--theme-border); }
.led__desc-head { display: flex; align-items: center; gap: 8px; }
.led__desc-head b { font-size: 13px; }
.led__desc-head small { flex: 1; font-size: 12px; color: var(--theme-text-muted); }
.led__desc-picker { display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-input); }
.led__desc-picker-bar { display: flex; align-items: center; gap: 8px; }
.led__desc-picker-bar small { flex: 1; font-size: 12px; color: var(--theme-text-muted); }
.led__desc-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(78px, 1fr)); gap: 8px; }
.led__desc-cell { position: relative; aspect-ratio: 1; padding: 0; overflow: hidden; border: 2px solid transparent; border-radius: 8px; background: #000; cursor: pointer; }
.led__desc-cell img { width: 100%; height: 100%; object-fit: cover; display: block; }
.led__desc-cell.is-on { border-color: var(--theme-accent); }
.led__desc-cell.is-used { opacity: .4; cursor: default; }
.led__desc-check { position: absolute; top: 4px; left: 4px; display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border: 1.5px solid rgba(255, 255, 255, .85); border-radius: 4px; background: rgba(0, 0, 0, .35); color: #fff; }
.led__desc-cell.is-on .led__desc-check { border-color: var(--theme-accent); background: var(--theme-accent); color: #04140f; }
.led__desc-cell em { position: absolute; right: 4px; bottom: 4px; min-width: 16px; padding: 0 4px; border-radius: 8px; background: var(--theme-accent); color: #04140f; font-size: 12px; font-style: normal; font-weight: 700; line-height: 16px; }
.led__zoomable { cursor: zoom-in; }
.led__pool-cell { position: relative; display: inline-flex; }
.led__pool-zoom { position: absolute; top: 2px; left: 2px; display: none; align-items: center; justify-content: center; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 6px; background: rgba(0, 0, 0, .6); color: #fff; cursor: zoom-in; }
.led__pool-cell:hover .led__pool-zoom, .led__pool-zoom:focus-visible { display: inline-flex; }
.led { display: grid; grid-template-columns: 230px minmax(0, 1fr) 290px; gap: 14px; align-items: start; }
.led__queue, .led__main { display: flex; flex-direction: column; min-height: 420px; overflow: hidden; padding: 0; }
.led__head { display: flex; align-items: center; gap: 8px; padding: 12px 14px; border-bottom: 1px solid var(--theme-divider); }
.led__head h3 { margin: 0; font-size: 14px; font-weight: 600; }
.led__head .vg-count, .led__head .vg-pill { margin-left: auto; }
.led__ico { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 8px; background: var(--theme-accent-soft); color: var(--theme-control-selected-text); }
.led__items { display: flex; flex-direction: column; overflow-y: auto; max-height: 70vh; }
.led__q { display: flex; gap: 10px; align-items: center; padding: 10px 12px; border: 0; border-bottom: 1px solid var(--theme-divider); background: none; color: var(--theme-text); font: inherit; text-align: left; cursor: pointer; }
.led__q.is-on { background: var(--theme-accent-soft); }
.led__thumb { display: grid; place-items: center; width: 42px; height: 42px; flex-shrink: 0; overflow: hidden; border-radius: 8px; background: #fff; color: var(--theme-text-muted); }
.led__thumb img { width: 100%; height: 100%; object-fit: cover; }
.led__q-text { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.led__q-text b { overflow: hidden; font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.led__q-text .vg-pill { align-self: flex-start; font-size: 12px; }
.led__empty { padding: 16px; font-size: 13px; color: var(--theme-text-muted); }
.led__tabs { display: flex; align-items: center; gap: 2px; padding: 0 10px; border-bottom: 1px solid var(--theme-divider); overflow-x: auto; }
.led__tabs button { display: flex; align-items: center; gap: 5px; padding: 11px 10px; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--theme-text-muted); font: inherit; font-size: 13px; white-space: nowrap; cursor: pointer; }
.led__tabs button.is-on { border-color: var(--theme-accent); color: var(--theme-text); }
.led__tabs em { width: 6px; height: 6px; border-radius: 50%; background: var(--theme-warning-text); }
.led__save { margin-left: auto; font-size: 12px; color: var(--theme-text-muted); white-space: nowrap; }
.led__notice { margin: 10px 14px 0; }
.led__stages { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--theme-divider); background: var(--theme-panel-soft); }
.led__stage { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 99px; font-size: 12px; color: var(--theme-text-muted); background: var(--theme-input); }
.led__stage.is-done { color: var(--theme-control-selected-text); }
.led__stage.is-running { color: var(--km-info); }
.led__stage.is-failed { color: var(--theme-danger-text); background: var(--theme-danger-soft); }
.led__stage-error { display: flex; align-items: center; gap: 8px; width: 100%; font-size: 13px; color: var(--theme-danger-text); }
.led__body { padding: 14px 16px 18px; }
.led__sec { display: flex; flex-direction: column; gap: 12px; }
.led__sec-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.led__sec-head h4 { margin: 0; font-size: 14px; }
.led__sec-head small { font-size: 12px; color: var(--theme-text-muted); }
.led__sec-head > .vg-btn, .led__wm { margin-left: auto; }
.led__wm { width: auto; }
.led__ai { color: var(--theme-control-selected-text); }
.led__src { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 13px; color: var(--theme-text-muted); }
.led__src a { color: var(--theme-text-muted); }
.led__title-opt { display: flex; gap: 10px; align-items: flex-start; padding: 9px 11px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-input); color: var(--theme-text); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.led__title-opt.is-on { border-color: var(--theme-accent); }
.led__title-opt small { display: block; margin-top: 2px; font-size: 12px; color: var(--theme-text-muted); }
.led__radio { width: 16px; height: 16px; flex-shrink: 0; margin-top: 2px; box-sizing: border-box; border: 1.5px solid var(--theme-border-control); border-radius: 50%; }
.led__title-opt.is-on .led__radio { border: 5px solid var(--theme-accent); }
.led__field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--theme-text-muted); }
.led__field--short { max-width: 240px; }
.led__imgs { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 8px; }
.led__img { position: relative; aspect-ratio: 1; overflow: hidden; border: 1px solid var(--theme-border); border-radius: 8px; background: #fff; }
.led__upload { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; aspect-ratio: 1; padding: 6px; border: 1.5px dashed var(--km-border-control, var(--theme-border-control)); border-radius: 8px; background: var(--theme-input); color: var(--km-brand-text); font: inherit; font-size: 12px; cursor: pointer; }
.led__upload:hover:not(:disabled), .led__upload.is-over { border-color: var(--km-brand); }
.led__upload:disabled { opacity: .6; cursor: default; }
.led__img img { width: 100%; height: 100%; object-fit: cover; }
.led__badge { position: absolute; top: 4px; left: 4px; padding: 0 6px; border-radius: 6px; background: var(--theme-accent); color: var(--theme-on-accent-strong); font-size: 12px; font-weight: 600; }
.led__badge--wm { top: auto; bottom: 4px; display: inline-flex; gap: 3px; align-items: center; background: rgba(3, 12, 15, .75); color: var(--theme-control-selected-text); }
.led__img-tools { position: absolute; top: 4px; right: 4px; display: none; gap: 2px; }
.led__img:hover .led__img-tools { display: flex; }
.led__img-tools button { display: grid; place-items: center; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 6px; background: rgba(3, 12, 15, .8); color: #fff; cursor: pointer; }
.led__img-tools button:disabled { opacity: .35; }
.led__pool { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; color: var(--theme-text-muted); }
.led__pool-img { position: relative; width: 46px; height: 46px; padding: 0; overflow: hidden; border: 1px solid var(--theme-border); border-radius: 6px; background: #fff; cursor: pointer; object-fit: cover; }
.led__pool-img img { width: 100%; height: 100%; object-fit: cover; }
.led__pool-img svg { position: absolute; right: 2px; bottom: 2px; padding: 1px; border-radius: 4px; background: var(--theme-accent); color: var(--theme-on-accent-strong); }
.led__formula { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 9px 12px; border-radius: 8px; background: var(--theme-panel-soft); font-size: 13px; color: var(--theme-text-secondary); }
.led__formula label { display: flex; align-items: center; gap: 5px; }
.led__formula input { width: 90px; }
.led__props { display: flex; flex-wrap: wrap; gap: 8px; }
.led__props label { display: flex; align-items: center; gap: 5px; font-size: 12px; color: var(--theme-text-muted); }
.led__props input { width: 120px; }
.led__table-wrap { overflow-x: auto; border: 1px solid var(--theme-border); border-radius: 8px; }
.led__table { width: 100%; border-collapse: collapse; font-size: 13px; }
.led__table th { padding: 8px 10px; background: var(--theme-panel-soft); color: var(--theme-text-muted); font-weight: 500; text-align: left; white-space: nowrap; }
.led__table td { padding: 7px 10px; border-top: 1px solid var(--theme-divider); white-space: nowrap; }
.led__table td small { display: block; font-size: 12px; color: var(--theme-text-muted); }
.led__table input.vg-input { width: 110px; }
.led__table tr.is-off td { opacity: .45; }
.led__muted { color: var(--theme-text-muted); font-size: 12px; }
.led__cat-search { display: flex; gap: 8px; }
.led__cat-search input { flex: 1; }
.led__cat { padding: 8px 11px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-input); color: var(--theme-text); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.led__cat:hover { border-color: var(--theme-accent); }
.led__single { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; color: var(--theme-text-muted); cursor: pointer; }
.led__single-tip { margin: -4px 0 10px; font-size: 12px; }
.led__on { color: var(--theme-accent); }
.led__rec { margin: 10px 0 12px; padding: 10px 12px; border: 1px solid var(--theme-border); border-radius: 8px; background: rgba(18, 207, 161, 0.04); }
.led__rec-head { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--theme-text-muted); }
.led__rec-head > span { display: inline-flex; align-items: center; gap: 6px; color: var(--theme-text); font-weight: 600; }
.led__browse-btn { margin-left: auto; }
.led__rec-group { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 8px; }
.led__rec-group small { width: 100%; font-size: 12px; color: var(--theme-text-muted); }
.led__chip { padding: 4px 10px; border: 1px solid var(--theme-border); border-radius: 999px; background: transparent; color: var(--theme-text); font-size: 12px; cursor: pointer; }
.led__chip:hover, .led__chip.is-on { border-color: var(--theme-accent); color: var(--theme-accent); }
.led__browse { position: relative; display: flex; gap: 0; height: 260px; margin-bottom: 12px; border: 1px solid var(--theme-border); border-radius: 8px; overflow-x: auto; }
.led__col { flex: 0 0 220px; overflow-y: auto; border-right: 1px solid var(--theme-border); }
.led__col button { display: flex; align-items: center; justify-content: space-between; gap: 6px; width: 100%; padding: 7px 10px; border: 0; background: transparent; color: var(--theme-text); font-size: 12px; text-align: left; cursor: pointer; }
.led__col button:hover { background: rgba(255,255,255,0.04); }
.led__col button.is-on { background: var(--km-selected); color: var(--theme-accent); }
.led__col-busy { align-self: center; margin: 0 16px; }
.led__attrs { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 10px; }
.led__attrs label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--theme-text-muted); }
.led__attrs label i { margin-left: 2px; color: var(--km-danger); font-style: normal; }
.led__attrs label.is-miss .vg-input, .led__attrs label.is-miss .vg-select { border-color: var(--km-warning); }
.led__side { display: flex; flex-direction: column; gap: 14px; }
.led__card { display: flex; flex-direction: column; gap: 8px; padding: 0 0 12px; overflow: hidden; }
.led__card > :not(.led__head) { margin: 0 14px; }
.led__card > .vg-btn--block { width: auto; align-self: stretch; }
.led__phone { width: 200px; align-self: center; overflow: hidden; border: 6px solid #1c2c31; border-radius: 24px; background: #fff; color: #111; }
.led__card > .led__phone { margin: 8px auto 0; }
.led__phone-img { aspect-ratio: 1; background: #eef1f2; }
.led__phone-img img { width: 100%; height: 100%; object-fit: cover; }
.led__phone-body { display: flex; flex-direction: column; gap: 3px; padding: 8px 10px 12px; font-size: 12px; line-height: 1.4; }
.led__phone-body b { color: #fe2c55; font-size: 16px; }
.led__phone-body span { display: -webkit-box; overflow: hidden; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
.led__phone-body small { color: #888; }
.led__check { display: flex; align-items: center; gap: 8px; padding: 6px 0; border: 0; border-bottom: 1px dashed var(--theme-divider); background: none; color: var(--theme-text-secondary); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.led__check svg { color: var(--km-brand-text); flex-shrink: 0; }
.led__check.is-bad svg { color: var(--km-chart-4); }
.led__check.is-bad { color: var(--theme-text); }
.led__pub { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.led__pub .vg-pill { margin-left: auto; }
@media (max-width: 1280px) { .led { grid-template-columns: 200px minmax(0, 1fr); } .led__side { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr; } }
@media (max-width: 900px) { .led, .led__side { grid-template-columns: 1fr; } }
</style>
