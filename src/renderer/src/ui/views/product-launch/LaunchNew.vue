<script setup lang="ts">
import { vFloatMenu } from '@/lib/floatMenu'
import { vNeed } from '@/lib/teamNeed'
import { isOwner, has } from '@/lib/teamAccess'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { BellRing, Check, Clapperboard, Clock3, Ellipsis, FileText, FolderOpen, GalleryVertical, Globe, ImagePlus, Images, Link2, LoaderCircle, Merge, Minus, MousePointerClick, Package, PauseCircle, PenLine, Send, ShieldCheck, SlidersHorizontal, Sparkles, Split, Timer, Trash2, TriangleAlert, Upload, X, Plus } from 'lucide-vue-next'
import ProductSelectDialog from '@/ui/components/ProductSelectDialog.vue'
import KmFold from '../../components/km/KmFold.vue'
import LookPicker from './LookPicker.vue'
import ListingImageViewer from './ListingImageViewer.vue'
import { thumbnailUrl } from '@/lib/localMedia'
import { productCategoryLabel, productCategoryOptions } from '../../../../../shared/productCategories'
import { BRAND_CATEGORIES, type BrandCategory } from '../../../../../shared/brandTemplates'
import { storeProductId } from '../../../../../shared/shopPlatform'
import { launchDrafts as drafts, type LaunchPhotoDraft as Draft } from './launchDrafts'
import { launchImagesPerProduct, LAUNCH_GROUP_MAX_PHOTOS, LAUNCH_MAX_PHOTOS, LAUNCH_PUBLISH_MODES, LAUNCH_VIDEO_ENGINES, LAUNCH_MARKETS, LAUNCH_MAX_ITEMS, LAUNCH_MAX_TITLES, LAUNCH_MAX_VIDEOS, launchCostEstimate, launchSummary, normalizeLaunchOptions, type LaunchMarket, type LaunchPhotoGroup, type LaunchPublishMode, type LaunchTargets, type LaunchVideoEngine } from '../../../../../shared/productLaunch'
import { MATRIX_ACCOUNT_DEFAULTS } from '../../../../../shared/publishMatrix'
import { listingPrice, type ListingPricing, type ListingShopOption } from '../../../../../shared/listingDraft'
import { homeMarket, isShopMarket, shopMarket, type ShopMarket } from '../../../../../shared/shopMarket'

type Product = { id: string; name: string; type?: string; coverImagePath?: string; images?: Array<{ filePath: string; isCover?: boolean }> }

/** 上新：拖实拍照片（自动按款分组）、从我的款式选、贴 1688 链接，都从这里开始。做好后到「进度」看图 */
const props = defineProps<{ /** 「图片风格」里填了品牌名没有；网页版不用填 */ brandReady: boolean; giftBox: boolean; /** 能贴 1688 链接（网页版不行） */ canLink: boolean; more?: boolean }>()
const emit = defineEmits<{ created: [jobId: string]; link: []; style: [] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`ai.launch.${key}`, params)
const n = (key: string, params: Record<string, unknown> = {}) => t(`listing.start.${key}`, params)
const router = useRouter()
/** 网页版在服务器上做图，还是旧的那套：一张照片一款，没有首图风格、价格和库存 */
const classic = !window.api.productLaunch.groupPhotos

const products = ref<Product[]>([])
const pickerOpen = ref(false)
const markets = ref<LaunchMarket[]>(['VN'])
const doImages = ref(true)
const doCopy = ref(true)
const doVideos = ref(classic)
const doDetail = ref(true)
const pickRefs = ref(false)
const publishMode = ref<LaunchPublishMode>('afterReview')
/** 每个国家发到哪：店铺（上架商品）+ 账号（发视频）；上次选的会带出来 */
const targets = ref<LaunchTargets>({})
const shops = ref<ListingShopOption[]>([])
const accounts = ref<Array<{ uid: string; name: string }>>([])
const accountsError = ref('')
/** 这台机器能不能自动发（网页版不能） */
const publishSupported = ref(true)
const autoAck = ref(false)
const riskOpen = ref(false)
const daily = ref(MATRIX_ACCOUNT_DEFAULTS.dailyLimit)
const titleCount = ref(2)
const videoCount = ref(3)
const videoEngine = ref<LaunchVideoEngine>('creative')
/** 这里能用的出视频方式（网页版在服务器上跑，没有 tk创意室） */
const engines = ref<LaunchVideoEngine[]>([...LAUNCH_VIDEO_ENGINES])
const busy = ref(false)
/** 怎么跑的：打开了才有的步骤也列出来 */
const howSteps = computed(() => ['product', 'images', ...(pickRefs.value && doImages.value ? ['pick'] : []), ...(doDetail.value && doCopy.value ? ['detail'] : []), 'copy', 'videos', 'review', ...(mode.value !== 'draft' || Object.keys(chosenTargets.value).length ? ['publish'] : [])])
const error = ref('')
const dragging = ref(false)

/* ---- 首图风格、价格、库存、出完图 ---- */
const looks = ref<string[]>([])
const priceMode = ref<'cost' | 'fixed' | 'each'>(classic ? 'each' : 'cost')
const fixedPrice = ref('')
const stock = ref(10)
const autoApprove = ref(false)
const brandCategoryOf = (value: string): BrandCategory => ((BRAND_CATEGORIES as readonly string[]).includes(value) ? (value as BrandCategory) : 'other')
const lookCategories = computed(() => [...new Set(drafts.value.map((draft) => brandCategoryOf(draft.category)))])
const engine = computed(() => ({ classic, giftBox: props.giftBox }))
const noCost = computed(() => (priceMode.value === 'cost' ? drafts.value.filter((draft) => !(Number(draft.cost) > 0)).length : 0))

const options = computed(() => normalizeLaunchOptions({ images: doImages.value, copy: doCopy.value, videos: doVideos.value, titleCount: titleCount.value, videoCount: videoCount.value, videoEngine: videoEngine.value, detail: doDetail.value, pickRefs: pickRefs.value, autoApprove: autoApprove.value }))
const mode = computed<LaunchPublishMode>(() => (publishSupported.value ? publishMode.value : 'draft'))
const targetOf = (market: LaunchMarket) => targets.value[market] || { accounts: [] }
/** 只把选了的国家带上 */
const chosenTargets = computed<LaunchTargets>(() => Object.fromEntries(markets.value.map((market) => [market, { ...targetOf(market), accounts: mode.value === 'draft' ? [] : targetOf(market).accounts }]).filter(([, target]) => (target as any).shopKey || (target as any).accounts.length)))
const usedAccounts = computed(() => new Set(Object.values(chosenTargets.value).flatMap((target) => target?.accounts.map((account) => account.uid) || [])))
/** 自动发大概几天发完：每条视频在每个国家发一次，几个号轮流 */
const days = computed(() => {
  if (mode.value === 'draft' || !doVideos.value || !usedAccounts.value.size) return 0
  const posts = drafts.value.length * videoCount.value * Object.values(chosenTargets.value).filter((target) => target?.accounts.length).length
  return posts ? Math.max(1, Math.ceil(posts / (usedAccounts.value.size * daily.value))) : 0
})
const summary = computed(() => launchSummary({ itemCount: drafts.value.length, markets: markets.value.length, options: options.value, ...engine.value }))
/** 出图模型的单价（云端价目表）；没登录拿不到就只写「按实际扣点」 */
const imagePoints = ref<number[]>([])
const videoPoints = ref<number[]>([])
const balance = ref<{ balance: number; unlimited: boolean } | null>(null)
/** 内部版打开了「ChatGPT 订阅优先」：图片和文案多半不扣点，别提示余额不够 */
const ownFirst = ref(false)
const estimate = computed(() => launchCostEstimate({ products: drafts.value.length, options: options.value, imagePoints: imagePoints.value, videoPoints: videoPoints.value, ...engine.value }))
const estimateText = computed(() => {
  const { min, max } = estimate.value
  if (min === null || max === null) return ''
  return min === max ? k('pointsAbout', { points: min }) : k('pointsRange', { min, max })
})
const short = computed(() => Boolean(!(ownFirst.value && !estimate.value.videoCalls) && balance.value && !balance.value.unlimited && estimate.value.min !== null && balance.value.balance < estimate.value.min))
const categories = computed(() => productCategoryOptions(products.value.map((product) => product.type)))
const canStart = computed(() => drafts.value.length > 0 && !busy.value && !grouping.value && (classic || !doImages.value || props.brandReady) && (doImages.value || doCopy.value || doVideos.value) && (!doCopy.value || markets.value.length > 0) && (mode.value === 'draft' || Object.keys(chosenTargets.value).length > 0) && (mode.value !== 'auto' || autoAck.value))
const blockedReason = computed(() => {
  if (!drafts.value.length) return k('needProduct')
  if (grouping.value) return n('grouping')
  if (!classic && doImages.value && !props.brandReady) return n('needBrand')
  if (!doImages.value && !doCopy.value && !doVideos.value) return k('needOutput')
  if (doCopy.value && !markets.value.length) return k('needMarket')
  if (mode.value !== 'draft' && !Object.keys(chosenTargets.value).length) return k('needTargets')
  if (mode.value === 'auto' && !autoAck.value) return k('needAutoAck')
  return ''
})

let seq = Date.now()
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i
const baseName = (path: string) => (path.split(/[\\/]/).pop() || '').replace(/\.[^.]+$/, '')
const cover = (product: Product) => product.coverImagePath || product.images?.find((image) => image.isCover)?.filePath || product.images?.[0]?.filePath || ''
const messageOf = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
const blank = () => ({ key: `d${(seq += 1)}`, note: '', price: '', cost: '', sellingPoints: '' })
const draftOf = (group: LaunchPhotoGroup): Draft => ({ ...blank(), source: 'upload', paths: group.paths, name: group.name, category: group.category === 'other' ? 'general' : group.category, note: group.note, quality: group.quality, same: group.sameProduct })
const single = (path: string): Draft => ({ ...blank(), source: 'upload', paths: [path], name: baseName(path), category: 'general' })

const grouping = ref(0)
async function groupsOf(paths: string[]): Promise<Draft[]> {
  if (classic) return paths.map(single)
  const { groups } = await window.api.productLaunch.groupPhotos({ paths })
  return groups.map(draftOf)
}
async function addUploads(paths: string[]) {
  if (grouping.value) return
  error.value = ''
  const known = new Set(drafts.value.flatMap((draft) => draft.paths))
  const images = [...new Set(paths)].filter((path) => IMAGE_EXT.test(path) && !known.has(path))
  if (paths.length && !images.length) { error.value = paths.some((path) => IMAGE_EXT.test(path)) ? n('already') : k('onlyImages'); return }
  if (!images.length) return
  const batch = images.slice(0, LAUNCH_GROUP_MAX_PHOTOS)
  grouping.value = batch.length
  try {
    const found = await groupsOf(batch)
    const room = Math.max(0, LAUNCH_MAX_ITEMS - drafts.value.length)
    drafts.value = [...drafts.value, ...found.slice(0, room)]
    if (images.length > batch.length) error.value = n('tooManyPhotos', { max: LAUNCH_GROUP_MAX_PHOTOS })
    if (found.length > room) error.value = k('tooMany', { max: LAUNCH_MAX_ITEMS })
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    grouping.value = 0
  }
}

const choosePhotos = async () => ((await window.api.pickFiles({ title: k('pickTitle'), filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }], multiple: true })) as string[]) || []
const pickImages = async () => addUploads(await choosePhotos())
function onDrop(event: DragEvent) {
  dragging.value = false
  void addUploads(Array.from(event.dataTransfer?.files || []).map((file) => window.api.getPathForFile(file)).filter(Boolean))
}

/* ---- 改这一款：改名字和品类、换照片、加照片、拆开、合并、去掉 ---- */
const editing = ref('')
const menu = ref('')
const patch = (key: string, next: Partial<Draft>) => { drafts.value = drafts.value.map((draft) => (draft.key === key ? { ...draft, ...next } : draft)) }
async function changePhotos(draft: Draft) {
  menu.value = ''
  const paths = (await choosePhotos()).filter((path) => IMAGE_EXT.test(path)).slice(0, LAUNCH_MAX_PHOTOS)
  if (!paths.length || grouping.value) return
  error.value = ''
  grouping.value = paths.length
  try {
    const found = await groupsOf(paths)
    patch(draft.key, { source: 'upload', productId: undefined, paths, quality: found[0]?.quality, note: found[0]?.note || draft.note, same: found[0]?.same || draft.same })
  } catch (cause) { error.value = messageOf(cause) } finally { grouping.value = 0 }
}
async function addPhotos(draft: Draft) {
  menu.value = ''
  const paths = (await choosePhotos()).filter((path) => IMAGE_EXT.test(path))
  patch(draft.key, { paths: [...new Set([...draft.paths, ...paths])].slice(0, LAUNCH_MAX_PHOTOS) })
}
function split(draft: Draft) {
  menu.value = ''
  if (drafts.value.length + draft.paths.length - 1 > LAUNCH_MAX_ITEMS) { error.value = k('tooMany', { max: LAUNCH_MAX_ITEMS }); return }
  drafts.value = drafts.value.flatMap((entry) => (entry.key === draft.key ? draft.paths.map((path, index) => ({ ...draft, ...(index ? { key: blank().key, same: undefined } : {}), paths: [path], name: index ? `${draft.name} ${index + 1}` : draft.name })) : [entry]))
}
const above = (draft: Draft) => { const at = drafts.value.indexOf(draft); return at > 0 && drafts.value[at - 1].source === 'upload' && draft.source === 'upload' ? drafts.value[at - 1] : undefined }
function merge(draft: Draft) {
  menu.value = ''
  const target = above(draft)
  if (!target) return
  patch(target.key, { paths: [...new Set([...target.paths, ...draft.paths])].slice(0, LAUNCH_MAX_PHOTOS) })
  remove(draft.key)
}
const lookAtSame = (draft: Draft) => router.push({ query: { item: storeProductId('tiktok', draft.same!.shopKey, draft.same!.productId) } })
const viewer = ref<{ images: string[]; index: number; title: string } | null>(null)
const QUALITY = { ok: 'success', dark: 'warning', blurry: 'warning', small: 'warning' } as const

function pickProducts(ids: string[]) {
  pickerOpen.value = false
  const kept = drafts.value.filter((draft) => draft.source === 'upload' || ids.includes(draft.productId || ''))
  const have = new Set(kept.map((draft) => draft.productId))
  const added = ids
    .filter((id) => !have.has(id))
    .map((id) => products.value.find((product) => product.id === id))
    .filter((product): product is Product => Boolean(product))
    .map((product): Draft => ({ ...blank(), source: 'library', productId: product.id, paths: [cover(product)].filter(Boolean), name: product.name, category: product.type || 'general' }))
  drafts.value = [...kept, ...added].slice(0, LAUNCH_MAX_ITEMS)
}

function remove(key: string) {
  menu.value = ''
  drafts.value = drafts.value.filter((draft) => draft.key !== key)
}
const closeMenu = (event: PointerEvent) => { if (menu.value && !(event.target as HTMLElement).closest('.ln__menu')) menu.value = '' }
const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') menu.value = '' }
onMounted(() => { window.addEventListener('pointerdown', closeMenu); window.addEventListener('keydown', onKey) })
onBeforeUnmount(() => { window.removeEventListener('pointerdown', closeMenu); window.removeEventListener('keydown', onKey) })

function toggleMarket(code: LaunchMarket) {
  markets.value = markets.value.includes(code) ? markets.value.filter((item) => item !== code) : [...markets.value, code]
  if (markets.value.includes(code)) keepShop(code)
}

const step = (value: number, delta: number, max: number) => Math.min(max, Math.max(1, value + delta))

function setShop(market: LaunchMarket, shopKey: string) {
  const shop = shops.value.find((item) => item.shopKey === shopKey)
  targets.value = { ...targets.value, [market]: { ...targetOf(market), shopKey: shop?.shopKey, shopName: shop?.name } }
}

/** 只有一个店就直接选上；上次选的店已经删了就清掉 */
function keepShop(market: LaunchMarket) {
  const own = shopsFor(market)
  if (own.length && !own.some((shop) => shop.shopKey === targetOf(market).shopKey)) setShop(market, own.length === 1 ? own[0].shopKey : '')
}

/* ---- 右边：选店就是选国家。只做一个国家时，直接从全部店里挑，标题语言和币种跟着换 ---- */
const openShops = computed(() => shops.value.filter((shop) => isShopMarket(shop.region)))
const manyRegions = computed(() => new Set(openShops.value.map((shop) => shop.region)).size > 1)
const sideMarkets = computed(() => (markets.value.length ? markets.value : (['VN'] as LaunchMarket[])))
const sideShops = (market: LaunchMarket) => (sideMarkets.value.length === 1 ? openShops.value : shopsFor(market))
function pickSideShop(market: LaunchMarket, shopKey: string) {
  const region = shops.value.find((shop) => shop.shopKey === shopKey)?.region as ShopMarket | undefined
  if (region && region !== market) markets.value = markets.value.map((item) => (item === market ? region : item))
  setShop(region || market, shopKey)
}
/** 售价填的是哪个国家的钱 */
const priceMarket = computed(() => homeMarket(markets.value))
const pricings = ref<Partial<Record<ShopMarket, ListingPricing>>>({})
const priceSample = computed(() => listingPrice(20, pricings.value[priceMarket.value]?.rate ? pricings.value[priceMarket.value]! : shopMarket(priceMarket.value).pricing))
const priceNote = computed(() => (priceMode.value !== 'cost' && sideMarkets.value.filter(isShopMarket).length > 1 ? n('priceFor', { market: k(`market.${priceMarket.value}`), symbol: shopMarket(priceMarket.value).symbol }) : ''))

function toggleAccount(market: LaunchMarket, account: { uid: string; name: string }) {
  const list = targetOf(market).accounts
  const next = list.some((item) => item.uid === account.uid) ? list.filter((item) => item.uid !== account.uid) : [...list, { uid: account.uid, name: account.name }]
  targets.value = { ...targets.value, [market]: { ...targetOf(market), accounts: next } }
}

function chooseMode(next: LaunchPublishMode) {
  if (next === 'auto' && !autoAck.value) {
    riskOpen.value = true
    return
  }
  publishMode.value = next
}

async function acceptRisk() {
  try {
    await window.api.productLaunch.savePublishSettings({ autoAck: true })
    autoAck.value = true
    publishMode.value = 'auto'
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    riskOpen.value = false
  }
}

/** 一个国家只列自己的店 */
const shopsFor = (market: LaunchMarket) => shops.value.filter((shop) => shop.region === market)

async function start() {
  if (!canStart.value) return
  busy.value = true
  error.value = ''
  try {
    const job = await window.api.productLaunch.create({
      markets: [...markets.value],
      options: { ...options.value },
      publishMode: mode.value,
      ...(classic ? {} : {
        looks: [...looks.value],
        stock: Math.max(0, Math.round(Number(stock.value) || 0)),
        ...(priceMode.value === 'cost' ? { pricing: { mode: 'cost' as const } } : priceMode.value === 'fixed' && fixedPrice.value.trim() ? { pricing: { mode: 'fixed' as const, price: fixedPrice.value.trim() } } : {}),
      }),
      targets: JSON.parse(JSON.stringify(chosenTargets.value)),
      items: drafts.value.map((draft) => ({
        source: draft.source,
        productId: draft.productId,
        imagePath: draft.source === 'upload' ? draft.paths[0] : undefined,
        ...(draft.source === 'upload' && !classic ? { imagePaths: [...draft.paths] } : {}),
        name: draft.name.trim(),
        category: draft.category,
        price: priceMode.value === 'each' ? draft.price.trim() : '',
        ...(priceMode.value === 'cost' && Number(draft.cost) > 0 ? { costCny: Number(draft.cost) } : {}),
        sellingPoints: draft.sellingPoints.trim(),
      })),
    })
    drafts.value = []
    emit('created', job.id)
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    busy.value = false
  }
}

onMounted(async () => {
  const [rows, info, pricing, credits] = await Promise.all([
    window.api.products.list().catch(() => []),
    window.api.productLaunch.info().catch(() => null),
    window.api.cloud.pricing().catch(() => null),
    has('spendPoints') ? window.api.cloud.credits().catch(() => null) : null,
  ])
  products.value = Array.isArray(rows) ? rows : []
  if (info?.videoEngines?.length) {
    engines.value = info.videoEngines
    if (!engines.value.includes(videoEngine.value)) videoEngine.value = engines.value[0]!
  }
  if (pricing?.ok) {
    const models = pricing.models.filter((model) => model.capability === 'image' && model.enabled).map((model) => model.points)
    imagePoints.value = models.length ? models : [pricing.defaults.points.image]
    const videos = pricing.models.filter((model) => model.capability === 'video' && model.enabled).map((model) => model.points)
    videoPoints.value = videos.length ? videos : [pricing.defaults.points.video]
  }
  if (credits?.ok) balance.value = { balance: credits.balance, unlimited: credits.unlimited }
  const own = await window.api.ownAi?.status().catch(() => null)
  ownFirst.value = Boolean(own?.chatgpt.enabled && own.chatgpt.state.usable)
  await loadTargets()
})

/** 发到哪：上次选的、能上架的店、能发视频的号 */
async function loadTargets() {
  const settings = await window.api.productLaunch.publishSettings?.().catch(() => null)
  if (!settings) return
  publishSupported.value = settings.supported
  autoAck.value = Boolean(settings.autoAck)
  targets.value = settings.targets || {}
  if (!settings.supported) return
  const [shopRows, connections, matrix, listing] = await Promise.all([
    window.api.listingDrafts.shops().catch(() => []),
    window.api.tiktokPublisher.connections().catch((cause: unknown) => {
      // 还没接 CreatOK 不算出错，就是还没有发布账号
      accountsError.value = /not configured/i.test(messageOf(cause)) ? '' : messageOf(cause)
      return []
    }),
    window.api.tiktokPublisher.matrixAccounts().catch(() => []),
    window.api.listingDrafts.settings().catch(() => null),
  ])
  pricings.value = listing?.pricings || {}
  shops.value = Array.isArray(shopRows) ? shopRows : []
  // 没有越南店的，直接从他有店的国家开始
  const first = openShops.value[0]?.region as ShopMarket | undefined
  if (first && markets.value.length === 1 && !shopsFor(markets.value[0]).length) markets.value = [first]
  markets.value.forEach(keepShop)
  accounts.value = (Array.isArray(connections) ? connections : []).map((item: any) => ({ uid: String(item.uid), name: String(item.name || item.uid) })).filter((item) => item.uid)
  if (matrix.length) daily.value = Math.min(...matrix.map((item) => item.dailyLimit))
}
</script>

<template>
  <div class="ln" :class="{ 'is-classic': classic }">
    <div class="ln__main">
      <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('close')" @click="error = ''"><X :size="14" /></button></div>

      <section class="ln__drop" :class="{ 'is-over': dragging }" data-testid="launch-drop" @dragover.prevent="dragging = true" @dragleave="dragging = false" @drop.prevent="onDrop">
        <ImagePlus :size="28" />
        <span class="ln__drop-text"><b>{{ n('dropTitle') }}</b><small>{{ n(classic ? 'dropHintClassic' : 'dropHint') }}</small></span>
        <span class="ln__drop-acts">
          <button type="button" class="vg-btn" :disabled="Boolean(grouping)" data-testid="launch-pick-photos" @click="pickImages"><Upload :size="15" />{{ n('pickPhotos') }}</button>
          <button type="button" class="vg-btn" data-testid="launch-pick-library" @click="pickerOpen = true"><FolderOpen :size="15" />{{ n('pickLibrary') }}</button>
          <button v-if="canLink" type="button" class="vg-btn" data-testid="launch-1688" @click="emit('link')"><Link2 :size="15" />{{ n('paste1688') }}</button>
        </span>
      </section>

      <div v-if="!classic && !brandReady" class="vg-notice vg-notice--warning" data-testid="launch-need-brand"><TriangleAlert :size="14" /><span>{{ n('needBrandHint') }}</span><button type="button" class="vg-btn vg-btn--sm" @click="emit('style')">{{ n('fillBrand') }}</button></div>

      <section class="vg-card vg-card--flush ln__list">
        <header><h2>{{ drafts.length ? n('listTitle', { count: drafts.length }) : n('listEmpty') }}</h2><p v-if="drafts.length">{{ n('listHint') }}</p></header>
        <ul v-if="drafts.length">
          <li v-for="draft in drafts" :key="draft.key" class="ln__item" data-testid="launch-draft">
            <div class="ln__item-row">
              <button type="button" class="ln__thumb" :disabled="!draft.paths.length" :aria-label="draft.name" @click="viewer = { images: draft.paths, index: 0, title: draft.name }"><img v-if="draft.paths[0]" :src="thumbnailUrl(draft.paths[0], 96)" alt="" /><Package v-else :size="22" /><em v-if="draft.paths.length > 1">{{ draft.paths.length }}</em></button>
              <button type="button" class="ln__name" :title="n('edit')" @click="editing = editing === draft.key ? '' : draft.key"><b>{{ draft.name || k('name') }}</b><small>{{ [productCategoryLabel(draft.category, String(locale)), draft.note].filter(Boolean).join(' · ') }}</small></button>
              <label v-if="!classic && priceMode === 'cost'" class="ln__money"><span>{{ n('cost') }}</span><input v-model="draft.cost" type="number" min="0" step="0.1" class="vg-input vg-input--sm" placeholder="¥" data-testid="launch-cost" /></label>
              <label v-else-if="priceMode === 'each'" class="ln__money"><span>{{ n('price') }}</span><input v-model="draft.price" class="vg-input vg-input--sm" :placeholder="k('pricePlaceholder', { price: `${priceSample} ${shopMarket(priceMarket).symbol}` })" maxlength="40" /></label>
              <span class="ln__tags">
                <template v-if="draft.quality && draft.quality !== 'ok'"><em class="km-tag warning">{{ n(`quality.${draft.quality}`) }}</em><button type="button" class="vg-btn vg-btn--sm" @click="changePhotos(draft)">{{ n('changePhotos') }}</button></template>
                <template v-else-if="draft.same"><em class="km-tag info" :title="draft.same.title">{{ n('same') }}</em><button type="button" class="vg-btn vg-btn--sm" data-testid="launch-same" @click="lookAtSame(draft)">{{ n('lookSame') }}</button></template>
                <em v-else-if="draft.quality" class="km-tag" :class="QUALITY[draft.quality]">{{ n('quality.ok') }}</em>
                <em v-else-if="draft.source === 'library'" class="km-tag neutral">{{ k('tagLibrary') }}</em>
              </span>
              <span class="ln__menu vg-menu-wrap">
                <button type="button" class="vg-icon-btn" aria-haspopup="menu" :aria-expanded="menu === draft.key" :aria-label="n('more')" data-testid="launch-draft-more" @click="menu = menu === draft.key ? '' : draft.key"><Ellipsis :size="16" /></button>
                <span v-if="menu === draft.key" v-float-menu class="vg-menu" role="menu">
                  <button type="button" role="menuitem" @click="(editing = draft.key), (menu = '')"><PenLine :size="15" />{{ n('edit') }}</button>
                  <button type="button" role="menuitem" @click="changePhotos(draft)"><Images :size="15" />{{ n('changePhotos') }}</button>
                  <button v-if="!classic && draft.source === 'upload'" type="button" role="menuitem" :disabled="draft.paths.length >= LAUNCH_MAX_PHOTOS" @click="addPhotos(draft)"><ImagePlus :size="15" />{{ n('addPhotos') }}</button>
                  <button v-if="draft.paths.length > 1" type="button" role="menuitem" @click="split(draft)"><Split :size="15" />{{ n('split') }}</button>
                  <button v-if="!classic && above(draft)" type="button" role="menuitem" @click="merge(draft)"><Merge :size="15" />{{ n('merge') }}</button>
                  <button type="button" role="menuitem" class="danger" data-testid="launch-draft-remove" @click="remove(draft.key)"><Trash2 :size="15" />{{ k('remove') }}</button>
                </span>
              </span>
            </div>
            <div v-if="editing === draft.key" class="ln__fields">
              <label class="ln__field"><span>{{ k('name') }}</span><input v-model="draft.name" class="vg-input vg-input--sm" :disabled="draft.source === 'library'" maxlength="60" /></label>
              <label class="ln__field ln__field--small"><span>{{ k('category') }}</span><select v-model="draft.category" class="vg-select vg-select--sm" :disabled="draft.source === 'library'"><option v-for="item in categories" :key="item" :value="item">{{ productCategoryLabel(item, String(locale)) }}</option></select></label>
              <label class="ln__field ln__field--wide"><span>{{ k('sellingPoints') }}</span><input v-model="draft.sellingPoints" class="vg-input vg-input--sm" :placeholder="k('sellingPointsPlaceholder')" maxlength="300" /></label>
            </div>
          </li>
        </ul>
        <p v-if="grouping" class="ln__grouping" role="status"><LoaderCircle :size="16" class="vg-spin" />{{ n('groupingCount', { count: grouping }) }}</p>
        <p v-else-if="!drafts.length" class="ln__none">{{ n('emptyHint') }}</p>
      </section>

      <KmFold :title="n('moreTitle')" :desc="n('moreDesc', { markets: markets.map((code) => k(`market.${code}`)).join('、'), mode: k(`mode.${mode}`), videos: doVideos ? k('videosCount', { count: videoCount }) : n('noVideos') })" :icon="SlidersHorizontal" :open="more || classic" testid="launch-more">
      <div class="ln__more">
      <!-- 2 要做什么 -->
      <section class="ln__card">
        <div class="ln__step"><h2>{{ k('step2') }}</h2><p>{{ k('step2Hint') }}</p></div>
        <div class="ln__tiles">
          <div class="ln__tile" :class="{ 'is-on': doImages }">
            <button type="button" class="ln__tile-head" :aria-pressed="doImages" @click="doImages = !doImages"><span class="ln__icon"><Images :size="18" /></span><b>{{ k('outImages') }}</b><span class="ln__check" :class="{ 'is-on': doImages }"><Check v-if="doImages" :size="11" /></span></button>
            <span class="ln__tile-desc">{{ classic ? k('outImagesDesc') : n('outImages') }}</span>
            <div class="ln__tile-foot"><span>{{ k('perProduct') }}</span><b>{{ k('imagesFixed', { count: launchImagesPerProduct(engine) }) }}</b></div>
          </div>
          <div class="ln__tile" :class="{ 'is-on': doDetail && doCopy, 'is-off': !doCopy }">
            <button type="button" class="ln__tile-head" :aria-pressed="doDetail && doCopy" :disabled="!doCopy" @click="doDetail = !doDetail"><span class="ln__icon"><GalleryVertical :size="18" /></span><b>{{ k('outDetail') }}<i class="ln__new">{{ k('newTag') }}</i></b><span class="ln__check" :class="{ 'is-on': doDetail && doCopy }"><Check v-if="doDetail && doCopy" :size="11" /></span></button>
            <span class="ln__tile-desc">{{ doCopy ? k('outDetailDesc') : k('detailNeedsCopy') }}</span>
            <div class="ln__tile-foot"><span>{{ k('perMarketOne') }}</span><b>{{ k('noExtraPoints') }}</b></div>
          </div>
          <div class="ln__tile" :class="{ 'is-on': doCopy }">
            <button type="button" class="ln__tile-head" :aria-pressed="doCopy" @click="doCopy = !doCopy"><span class="ln__icon"><Globe :size="18" /></span><b>{{ k('outCopy') }}</b><span class="ln__check" :class="{ 'is-on': doCopy }"><Check v-if="doCopy" :size="11" /></span></button>
            <span class="ln__tile-desc">{{ k('outCopyDesc') }}</span>
            <div class="ln__tile-foot"><span>{{ k('perMarket') }}</span>
              <span class="ln__stepper"><button type="button" :aria-label="k('less')" :disabled="!doCopy || titleCount <= 1" @click="titleCount = step(titleCount, -1, LAUNCH_MAX_TITLES)"><Minus :size="13" /></button><b>{{ k('titlesCount', { count: titleCount }) }}</b><button type="button" :aria-label="k('more')" :disabled="!doCopy || titleCount >= LAUNCH_MAX_TITLES" @click="titleCount = step(titleCount, 1, LAUNCH_MAX_TITLES)"><Plus :size="13" /></button></span>
            </div>
          </div>
          <div class="ln__tile" :class="{ 'is-on': doVideos }">
            <button type="button" class="ln__tile-head" :aria-pressed="doVideos" @click="doVideos = !doVideos"><span class="ln__icon"><Clapperboard :size="18" /></span><b>{{ k('outVideos') }}</b><span class="ln__check" :class="{ 'is-on': doVideos }"><Check v-if="doVideos" :size="11" /></span></button>
            <span class="ln__tile-desc">{{ k(videoEngine === 'livePhoto' ? 'outVideosDescLivePhoto' : 'outVideosDesc') }}</span>
            <div class="vg-seg vg-seg--sm ln__engine" role="radiogroup" :aria-label="k('videoEngine')">
              <button v-for="engine in LAUNCH_VIDEO_ENGINES" :key="engine" type="button" role="radio" class="vg-seg__btn" :class="{ 'is-active': videoEngine === engine }" :aria-checked="videoEngine === engine" :disabled="!doVideos || !engines.includes(engine)" :title="engines.includes(engine) ? undefined : k('engineUnavailable')" @click="videoEngine = engine">{{ k(`engine.${engine}`) }}</button>
            </div>
            <small v-if="engines.length < LAUNCH_VIDEO_ENGINES.length" class="ln__engine-note">{{ k('engineUnavailable') }}</small>
            <div class="ln__pick" :class="{ 'is-off': !doImages }"><MousePointerClick :size="14" /><span>{{ k('pickFirst') }}<i class="ln__new">{{ k('newTag') }}</i></span><button type="button" class="vg-switch" role="switch" :aria-checked="pickRefs" :aria-label="k('pickFirst')" :class="{ 'is-on': pickRefs }" :disabled="!doImages" data-testid="launch-pick-first" @click="pickRefs = !pickRefs"><span class="vg-switch__track"></span></button></div>
            <div class="ln__tile-foot"><span>{{ k('perProduct') }}</span>
              <span class="ln__stepper"><button type="button" :aria-label="k('less')" :disabled="!doVideos || videoCount <= 1" @click="videoCount = step(videoCount, -1, LAUNCH_MAX_VIDEOS)"><Minus :size="13" /></button><b>{{ k('videosCount', { count: videoCount }) }}</b><button type="button" :aria-label="k('more')" :disabled="!doVideos || videoCount >= LAUNCH_MAX_VIDEOS" @click="videoCount = step(videoCount, 1, LAUNCH_MAX_VIDEOS)"><Plus :size="13" /></button></span>
            </div>
          </div>
        </div>
      </section>

      <!-- 3 国家 -->
      <section class="ln__card">
        <div class="ln__step"><h2>{{ k('step3') }}</h2><p>{{ k('step3Hint') }}</p></div>
        <div class="ln__markets">
          <button v-for="market in LAUNCH_MARKETS" :key="market.code" type="button" class="ln__market" :class="{ 'is-on': markets.includes(market.code) }" :aria-pressed="markets.includes(market.code)" @click="toggleMarket(market.code)">
            <span class="ln__cc">{{ market.code }}</span>
            <span class="ln__market-text"><b>{{ k(`market.${market.code}`) }}</b><small>{{ k(`lang.${market.code}`) }}</small></span>
            <span class="ln__check" :class="{ 'is-on': markets.includes(market.code) }"><Check v-if="markets.includes(market.code)" :size="11" /></span>
          </button>
        </div>
      </section>

      <!-- 4 怎么发 -->
      <section class="ln__card">
        <div class="ln__step"><h2>{{ k('step4') }}</h2><p>{{ k('step4Hint') }}</p></div>
        <div class="ln__modes" role="radiogroup" :aria-label="k('step4')">
          <button v-for="item in LAUNCH_PUBLISH_MODES" :key="item" type="button" role="radio" class="ln__mode" :class="{ 'is-on': mode === item, 'is-off': item !== 'draft' && !publishSupported }" :aria-checked="mode === item" :disabled="item !== 'draft' && !publishSupported" :data-testid="`launch-mode-${item}`" @click="chooseMode(item)">
            <span class="ln__mode-head"><span class="ln__radio" /><b>{{ k(`mode.${item}`) }}</b><span v-if="item === 'afterReview'" class="vg-pill vg-pill--accent">{{ k('recommended') }}</span><span v-else-if="item === 'auto' && !autoAck" class="vg-pill vg-pill--amber">{{ k('riskTag') }}</span></span>
            <span>{{ k(`modeDesc.${item}`) }}</span>
          </button>
        </div>
        <p v-if="!publishSupported" class="ln__note"><TriangleAlert :size="14" />{{ k('publishUnsupported') }}</p>

        <div v-if="publishSupported && markets.length" class="ln__where" data-testid="launch-where">
          <div class="ln__where-head"><Send :size="15" /><b>{{ k('whereTitle') }}</b><small>{{ k(mode === 'draft' ? 'whereHintDraft' : 'whereHint') }}</small></div>
          <div class="ln__where-row ln__where-row--head"><span>{{ k('colMarket') }}</span><span>{{ k('colShop') }}</span><span v-if="mode !== 'draft'">{{ k('colAccounts') }}</span></div>
          <div v-for="market in markets" :key="market" class="ln__where-row">
            <span class="ln__where-market"><span class="ln__cc">{{ market }}</span><b>{{ k(`market.${market}`) }}</b></span>
            <span>
              <select v-if="shopsFor(market).length" class="vg-select vg-select--sm" :value="targetOf(market).shopKey || ''" :aria-label="k('colShop')" @change="setShop(market, ($event.target as HTMLSelectElement).value)">
                <option value="">{{ k('noShop') }}</option>
                <option v-for="shop in shopsFor(market)" :key="shop.shopKey" :value="shop.shopKey">{{ shop.name }}{{ shop.loggedIn ? '' : ` · ${k('shopLoggedOut')}` }}</option>
              </select>
              <small v-else class="ln__muted">{{ k(isShopMarket(market) ? 'noVnShop' : 'shopOnlyVN', { market: k(`market.${market}`) }) }}</small>
            </span>
            <span v-if="mode !== 'draft'" class="ln__accounts">
              <button v-for="account in accounts" :key="account.uid" type="button" class="ln__acct" :class="{ 'is-on': targetOf(market).accounts.some((item) => item.uid === account.uid) }" :aria-pressed="targetOf(market).accounts.some((item) => item.uid === account.uid)" @click="toggleAccount(market, account)"><i />{{ account.name }}</button>
              <small v-if="!accounts.length" class="ln__muted">{{ accountsError ? k('accountsFailed', { reason: accountsError }) : k('noAccounts') }}</small>
            </span>
          </div>
          <div v-if="mode !== 'draft'" class="ln__rules">
            <div><b><Timer :size="13" />{{ k('ruleDaily', { count: daily }) }}</b><small>{{ k('ruleDailySub') }}</small></div>
            <div><b><Clock3 :size="13" />{{ k('ruleGap', { hours: MATRIX_ACCOUNT_DEFAULTS.minGapMinutes / 60 }) }}</b><small>{{ k('ruleGapSub') }}</small></div>
            <div><b><ShieldCheck :size="13" />{{ k('ruleHours', { start: MATRIX_ACCOUNT_DEFAULTS.activeStartHour, end: MATRIX_ACCOUNT_DEFAULTS.activeEndHour }) }}</b><small>{{ k('ruleHoursSub') }}</small></div>
            <div><b><PauseCircle :size="13" />{{ k('ruleStop') }}</b><small>{{ k('ruleStopSub') }}</small></div>
          </div>
        </div>
      </section>
      <section class="ln__card ln__facts">
        <div class="ln__row"><span>{{ k('sumDetails') }}</span><b>{{ summary.details }}</b></div>
        <div class="ln__row"><span>{{ k('sumLongImages') }}</span><b>{{ summary.longImages }}</b></div>
        <div class="ln__row"><span>{{ k('sumTitles') }}</span><b>{{ summary.titles }}</b></div>
        <div class="ln__row"><span>{{ k('sumVideos') }}</span><b>{{ summary.videos }}</b></div>
        <div v-if="days" class="ln__row"><span>{{ k('sumDays') }}</span><b>{{ k('daysCount', { count: days }) }}</b></div>
        <small v-if="days" class="ln__days"><BellRing :size="12" />{{ k('daysHint', { accounts: usedAccounts.size, limit: daily, videos: summary.videos, days }) }}</small>
        <p class="ln__how"><b>{{ k('howTitle') }}</b>{{ howSteps.map((key) => k(`howStep.${key}`)).join(' → ') }}</p>
      </section>
      </div>
      </KmFold>
    </div>

    <aside v-if="!classic" class="vg-card ln__side" data-testid="launch-side">
      <header><h2>{{ n('lookTitle') }}</h2><small v-if="lookCategories.length === 1">{{ t(`listing.brand.lookFor.${lookCategories[0]}`) }}</small></header>
      <p>{{ n('lookHint') }}</p>
      <LookPicker v-model="looks" :categories="lookCategories" />
      <dl>
        <div><dt>{{ n('perProduct') }}</dt><dd>{{ n(giftBox ? 'shotsGift' : 'shots') }}</dd></div>
        <div v-for="market in publishSupported ? sideMarkets : []" :key="market"><dt>{{ n('shop') }}<template v-if="sideMarkets.length > 1"> · {{ k(`market.${market}`) }}</template></dt><dd>
          <select v-if="sideShops(market).length" class="vg-select vg-select--sm" :value="targetOf(market).shopKey || ''" :aria-label="n('shop')" data-testid="launch-shop" @change="pickSideShop(market, ($event.target as HTMLSelectElement).value)"><option value="">{{ k('noShop') }}</option><option v-for="shop in sideShops(market)" :key="shop.shopKey" :value="shop.shopKey">{{ shop.name }}{{ manyRegions && sideMarkets.length === 1 ? ` · ${k(`market.${shop.region}`)}` : '' }}{{ shop.loggedIn ? '' : ` · ${k('shopLoggedOut')}` }}</option></select>
          <small v-else>{{ k(isShopMarket(market) ? 'noVnShop' : 'shopOnlyVN', { market: k(`market.${market}`) }) }}</small>
        </dd></div>
        <div><dt>{{ n('price') }}</dt><dd><select v-model="priceMode" class="vg-select vg-select--sm" :aria-label="n('price')" data-testid="launch-price-mode"><option v-for="item in ['cost', 'fixed', 'each']" :key="item" :value="item">{{ n(`priceMode.${item}`) }}</option></select></dd></div>
        <div v-if="priceMode === 'fixed'"><dt>{{ n('fixedPrice') }}（{{ shopMarket(priceMarket).symbol }}）</dt><dd><input v-model="fixedPrice" class="vg-input vg-input--sm" inputmode="decimal" :placeholder="String(priceSample)" maxlength="20" :aria-label="n('fixedPrice')" /></dd></div>
        <div><dt>{{ n('stock') }}</dt><dd><input v-model="stock" type="number" min="0" class="vg-input vg-input--sm" :aria-label="n('stock')" data-testid="launch-stock" /></dd></div>
        <div><dt>{{ n('after') }}</dt><dd><select v-model="autoApprove" class="vg-select vg-select--sm" :aria-label="n('after')" data-testid="launch-after"><option :value="false">{{ n('afterLook') }}</option><option :value="true">{{ n('afterAuto') }}</option></select></dd></div>
      </dl>
      <p v-if="priceNote">{{ priceNote }}</p>
      <p v-if="drafts.length && noCost">{{ n('noCost', { count: noCost }) }}</p>
      <p v-else-if="autoApprove">{{ n('afterAutoHint') }}</p>
    </aside>

    <div class="km-actionbar ln__bar">
      <b>{{ n('count', { products: drafts.length, images: summary.images }) }}</b>
      <span>{{ blockedReason || n(classic ? 'barHintClassic' : 'barHint') }}</span>
      <div class="km-actionbar__right">
        <span v-if="estimateText && drafts.length" class="ln__estimate" :class="{ 'is-short': short }" data-testid="launch-estimate" :title="n(estimate.videoCalls ? 'costDetailVideos' : 'costDetail', { calls: estimate.imageCalls, max: estimate.maxImageCalls, videos: estimate.videoCalls })">
          {{ k('estimate') }} <b>{{ estimateText }}</b>
          <small v-if="ownFirst" data-testid="launch-own-first">{{ k('ownFirst') }}</small>
          <small v-else-if="balance">{{ balance.unlimited ? k('balanceUnlimited') : k('balance', { points: balance.balance }) }}<template v-if="short"> · {{ k('balanceShort') }}</template></small>
        </span>
        <button type="button" class="vg-btn vg-btn--primary vg-btn--lg" v-need="mode === 'draft' && !Object.keys(chosenTargets).length ? 'spendPoints' : ['spendPoints', 'publishOut', 'editShopProducts']" :disabled="!canStart" data-testid="launch-start" @click="start"><LoaderCircle v-if="busy" :size="16" class="vg-spin" /><Sparkles v-else :size="16" />{{ n('start') }}</button>
      </div>
    </div>

    <div v-if="riskOpen" class="vg-scope vg-backdrop" @click.self="riskOpen = false" @keydown.esc="riskOpen = false">
      <section class="vg-dialog" role="dialog" aria-modal="true" aria-labelledby="launch-risk-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><TriangleAlert :size="24" /></span><div><h2 id="launch-risk-title">{{ k('riskTitle') }}</h2><p>{{ k('riskSub') }}</p></div></div>
          <button type="button" class="vg-icon-btn" :aria-label="k('close')" @click="riskOpen = false"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body ln__risk"><ul><li v-for="n in 3" :key="n">{{ k(`risk${n}`) }}</li></ul></div>
        <footer class="vg-dialog__foot"><div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="riskOpen = false">{{ k('cancel') }}</button>
          <button v-if="isOwner()" type="button" class="vg-btn vg-btn--primary" data-testid="launch-risk-ok" @click="acceptRisk">{{ k('riskOk') }}</button>
        </div></footer>
      </section>
    </div>

    <ListingImageViewer v-if="viewer" :images="viewer.images" :index="viewer.index" :title="viewer.title" @update:index="viewer.index = $event" @close="viewer = null" />
    <ProductSelectDialog :open="pickerOpen" :products="products" multiple :selected-ids="drafts.filter((draft) => draft.productId).map((draft) => draft.productId!)" @close="pickerOpen = false" @select="pickProducts([$event])" @select-many="pickProducts" />
  </div>
</template>

<style scoped>
.ln { display: grid; flex: 1; grid-template-columns: minmax(0, 1fr) 360px; grid-template-rows: 1fr auto; gap: 14px; align-items: start; }
.ln.is-classic { grid-template-columns: minmax(0, 1fr); }
.ln__main { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.ln__main h2, .ln__side h2 { margin: 0; color: var(--km-text); font-size: 16px; font-weight: 600; }
.ln__drop { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 18px; padding: 20px 22px; border: 1px dashed var(--km-control); border-radius: var(--km-radius-lg); background: var(--km-panel); color: var(--km-brand-text); }
.ln__drop.is-over { border-color: var(--km-brand); background: var(--km-selected); }
.ln__drop-text { display: flex; flex: 1; flex-direction: column; gap: 3px; min-width: 200px; }
.ln__drop-text b { color: var(--km-text); font-size: 16px; font-weight: 600; }
.ln__drop-text small { color: var(--km-muted); font-size: 13px; }
.ln__drop-acts { display: flex; flex-wrap: wrap; gap: 10px; }

.ln__list { overflow: visible; }
.ln__list > header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; padding: 16px 18px; }
.ln__list > header p { margin: 0; color: var(--km-muted); font-size: 13px; }
.ln__list ul { margin: 0; padding: 0; list-style: none; }
.ln__item { border-top: 1px solid var(--km-line); }
.ln__item-row { display: flex; align-items: center; gap: 14px; padding: 12px 18px; }
.ln__thumb { position: relative; display: grid; place-items: center; width: 60px; height: 60px; flex: none; padding: 0; overflow: hidden; border: 0; border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-muted); cursor: zoom-in; }
.ln__thumb img { width: 100%; height: 100%; object-fit: cover; }
.ln__thumb em { position: absolute; right: 3px; bottom: 3px; min-width: 18px; padding: 0 4px; border-radius: var(--km-radius-sm); background: var(--km-panel); color: var(--km-text); font-size: 12px; font-style: normal; line-height: 18px; text-align: center; }
.ln__name { display: flex; flex: 1; flex-direction: column; gap: 4px; min-width: 0; padding: 0; border: 0; background: none; color: var(--km-text); font: inherit; text-align: left; cursor: pointer; }
.ln__name > * { overflow: hidden; max-width: 100%; text-overflow: ellipsis; white-space: nowrap; }
.ln__name b { font-size: 14px; font-weight: 600; }
.ln__name:hover b { color: var(--km-brand-text); }
.ln__name small { color: var(--km-muted); font-size: 13px; }
.ln__money { display: flex; flex: none; align-items: center; gap: 8px; color: var(--km-muted); font-size: 13px; }
.ln__money .vg-input { width: 88px; text-align: right; font-variant-numeric: tabular-nums; }
.ln__tags { display: flex; flex: none; align-items: center; gap: 10px; }
.ln__tags em { font-style: normal; }
.ln__menu { flex: none; }
.ln__menu .vg-menu { min-width: 180px; text-align: left; }
.ln__menu .vg-menu button { width: 100%; }
.ln__fields { display: flex; flex-wrap: wrap; gap: 10px; padding: 0 18px 14px 92px; }
.ln__field { display: flex; flex: 1 1 160px; flex-direction: column; gap: 4px; min-width: 0; color: var(--km-muted); font-size: 12px; }
.ln__field--small { flex: 0 1 130px; }
.ln__field--wide { flex: 2 1 240px; }
.ln__grouping, .ln__none { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 0; padding: 26px 18px; border-top: 1px solid var(--km-line); color: var(--km-muted); font-size: 13px; }

.ln__side { position: sticky; top: 0; display: flex; flex-direction: column; gap: 12px; padding: 18px; }
.ln__side header { display: flex; align-items: center; justify-content: space-between; }
.ln__side header small, .ln__side p, .ln__side dd small { margin: 0; color: var(--km-muted); font-size: 13px; line-height: 1.6; }
.ln__side dl { display: flex; flex-direction: column; gap: 8px; margin: 2px 0 0; padding-top: 14px; border-top: 1px solid var(--km-line); }
.ln__side dl > div { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 32px; font-size: 13px; }
.ln__side dt { flex: none; color: var(--km-muted); }
.ln__side dd { min-width: 0; margin: 0; color: var(--km-text); text-align: right; }
.ln__side dd .vg-select, .ln__side dd .vg-input { width: 180px; }
.ln__side dd .vg-input { text-align: right; font-variant-numeric: tabular-nums; }

.ln__bar { grid-column: 1 / -1; align-self: end; margin-top: 0; }
.ln__bar > b { flex: none; color: var(--km-text); font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; }
.ln__estimate b { color: var(--km-text); font-variant-numeric: tabular-nums; }
.ln__estimate small { margin-left: 8px; font-size: 12px; }
.ln__estimate.is-short small { color: var(--km-warning); }

.ln__more { display: flex; flex-direction: column; gap: 22px; }
.ln__card { display: flex; flex-direction: column; gap: 14px; }
.ln__step { display: flex; align-items: center; gap: 10px; }
.ln__more h2 { font-size: 14px; }
.ln__step p { margin: 0 0 0 auto; color: var(--km-muted); font-size: 12px; }

.ln__tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
.ln__tile { display: flex; flex-direction: column; gap: 10px; padding: 14px; border: 1px solid var(--theme-border); border-radius: 12px; background: var(--theme-panel); }
.ln__tile.is-on { border-color: color-mix(in srgb, var(--theme-accent) 55%, transparent); background: var(--km-selected); }
.ln__tile-head { display: flex; align-items: center; gap: 10px; padding: 0; border: 0; background: none; color: var(--theme-text); font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
.ln__icon { display: grid; place-items: center; width: 38px; height: 38px; flex-shrink: 0; border: 1px solid color-mix(in srgb, var(--theme-accent) 22%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--theme-accent) 14%, var(--theme-panel)); color: var(--km-brand-text); }
.ln__check { display: grid; place-items: center; width: 16px; height: 16px; margin-left: auto; flex-shrink: 0; border: 1.5px solid var(--theme-border-control); border-radius: 4px; }
.ln__check.is-on { border-color: var(--theme-accent); background: var(--theme-accent); color: var(--theme-on-accent); }
.ln__tile-desc { font-size: 12px; color: var(--theme-text-muted); }
.ln__engine-note { font-size: 12px; color: var(--theme-text-muted); }
.ln__engine .vg-seg__btn { height: 28px; padding: 0 10px; font-size: 12px; }
.ln__tile-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: auto; font-size: 12px; color: var(--theme-text-secondary); }
.ln__tile-foot > b { font-size: 13px; color: var(--theme-text); }
.ln__stepper { display: inline-flex; align-items: center; height: 30px; overflow: hidden; border: 1px solid var(--theme-border-control); border-radius: 8px; }
.ln__stepper button { display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; background: var(--theme-control); color: var(--theme-text-secondary); cursor: pointer; }
.ln__stepper button:disabled { opacity: .4; cursor: default; }
.ln__stepper b { min-width: 44px; text-align: center; font-size: 13px; color: var(--theme-text); font-variant-numeric: tabular-nums; }

.ln__markets { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
.ln__market { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-panel); color: var(--theme-text); font: inherit; text-align: left; cursor: pointer; }
.ln__market.is-on { border-color: color-mix(in srgb, var(--theme-accent) 55%, transparent); background: color-mix(in srgb, var(--theme-accent) 8%, var(--theme-panel)); }
.ln__cc { display: grid; place-items: center; width: 30px; height: 30px; flex-shrink: 0; border-radius: 8px; background: var(--theme-panel-soft); color: var(--theme-text-secondary); font-size: 12px; font-weight: 700; letter-spacing: .04em; }
.ln__market.is-on .ln__cc { background: var(--theme-accent-soft); color: var(--theme-control-selected-text); }
.ln__market-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ln__market-text b { font-size: 14px; }
.ln__market-text small { font-size: 12px; color: var(--theme-text-muted); }

.ln__modes { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 10px; }
.ln__mode { display: flex; flex-direction: column; gap: 6px; padding: 14px; border: 1px solid var(--theme-border); border-radius: 12px; background: var(--theme-panel); font-size: 12px; color: var(--theme-text-muted); }
.ln__mode > span:last-child { padding-left: 24px; }
.ln__mode-head { display: flex; align-items: center; gap: 8px; color: var(--theme-text); font-size: 14px; }
.ln__mode.is-on { border-color: var(--theme-accent); background: color-mix(in srgb, var(--theme-accent) 8%, var(--theme-panel)); box-shadow: inset 0 0 0 1px var(--theme-accent); }
.ln__mode.is-off { opacity: .55; cursor: default; }
button.ln__mode { font: inherit; text-align: left; cursor: pointer; }
.ln__tile.is-off { opacity: .55; }
.ln__tile-head:disabled { cursor: default; }
.ln__new { margin-left: 6px; padding: 1px 6px; border-radius: 999px; background: var(--theme-accent-soft); color: var(--theme-control-selected-text); font-size: 12px; font-style: normal; font-weight: 700; vertical-align: 1px; }
.ln__pick { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--theme-accent) 30%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--theme-accent) 6%, var(--theme-panel)); font-size: 13px; color: var(--theme-text); cursor: pointer; }
.ln__pick > svg { color: var(--km-brand-text); flex-shrink: 0; }
.ln__pick > span { flex: 1; }
.ln__pick.is-off { opacity: .5; cursor: default; }
.ln__note { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; color: var(--theme-warning-text); }
.ln__where { display: flex; flex-direction: column; border: 1px solid var(--theme-border); border-radius: 12px; overflow: hidden; }
.ln__where-head { display: flex; align-items: center; gap: 8px; padding: 10px 14px; background: var(--theme-panel-soft); font-size: 14px; color: var(--theme-text); }
.ln__where-head > svg { color: var(--km-brand-text); }
.ln__where-head small { margin-left: auto; font-size: 12px; color: var(--theme-text-muted); }
.ln__where-row { display: grid; grid-template-columns: 120px minmax(160px, 1fr) minmax(220px, 1.4fr); gap: 12px; align-items: center; padding: 10px 14px; border-top: 1px solid var(--theme-divider); font-size: 13px; }
.ln__where-row--head { padding: 8px 14px; font-size: 12px; color: var(--theme-text-muted); }
.ln__where-market { display: flex; align-items: center; gap: 8px; }
.ln__where-row .ln__cc { background: var(--theme-accent-soft); color: var(--theme-control-selected-text); }
.ln__accounts { display: flex; flex-wrap: wrap; gap: 6px; }
.ln__acct { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border: 1px solid var(--theme-border-control); border-radius: 999px; background: var(--theme-control); color: var(--theme-text-secondary); font: inherit; font-size: 13px; cursor: pointer; }
.ln__acct i { width: 12px; height: 12px; border-radius: 50%; background: var(--theme-border-control); }
.ln__acct.is-on { border-color: color-mix(in srgb, var(--theme-accent) 60%, transparent); background: color-mix(in srgb, var(--theme-accent) 12%, var(--theme-panel)); color: var(--theme-text); }
.ln__acct.is-on i { background: var(--theme-accent); }
.ln__muted { font-size: 12px; color: var(--theme-text-muted); }
.ln__rules { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 8px; padding: 10px 14px 14px; border-top: 1px solid var(--theme-divider); }
.ln__rules > div { display: flex; flex-direction: column; gap: 3px; padding: 9px 11px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-panel); }
.ln__rules b { display: flex; align-items: center; gap: 5px; font-size: 13px; color: var(--theme-text); }
.ln__rules b svg { color: var(--km-brand-text); }
.ln__rules small { font-size: 12px; color: var(--theme-text-muted); }
.ln__days { display: flex; gap: 6px; align-items: flex-start; padding-top: 8px; font-size: 12px; line-height: 1.5; color: var(--theme-text-muted); }
.ln__days svg { flex-shrink: 0; margin-top: 2px; }
.ln__risk ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--theme-text-secondary); }
.ln__radio { width: 16px; height: 16px; flex-shrink: 0; box-sizing: border-box; border: 1.5px solid var(--theme-border-control); border-radius: 50%; }
.ln__mode.is-on .ln__radio { border: 5px solid var(--theme-accent); }

.ln__facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 0 20px; }
.ln__row { display: flex; align-items: baseline; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid var(--km-line); color: var(--km-muted); font-size: 13px; }
.ln__row b { color: var(--km-text); font-size: 14px; font-variant-numeric: tabular-nums; }
.ln__days, .ln__how { grid-column: 1 / -1; }
.ln__how { margin: 10px 0 0; color: var(--km-muted); font-size: 13px; line-height: 1.6; }
.ln__how b { margin-right: 10px; color: var(--km-text); font-weight: 600; }

@media (max-width: 1240px) {
  .ln { grid-template-columns: minmax(0, 1fr) 312px; }
  .ln__side dd .vg-select, .ln__side dd .vg-input { width: 150px; }
  .ln__step p { display: none; }
}
@media (max-width: 1080px) {
  .ln { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto; }
  .ln__side { position: static; }
}
@media (max-width: 900px) { .ln__where-row { grid-template-columns: 1fr; } .ln__item-row { flex-wrap: wrap; } }
</style>
