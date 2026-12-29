<script setup lang="ts">
import { savedShop, rememberShop } from '@/lib/currentShop'
import { vNeed } from '@/lib/teamNeed'
import { isOwner } from '@/lib/teamAccess'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { ArrowDown, ArrowUp, Check, ChevronDown, ClipboardCheck, Ellipsis, ExternalLink, FileDown, FileUp, GitCompareArrows, ImagePlus, LayoutGrid, List, LoaderCircle, Plus, RefreshCcw, Rows3, Search, Store, Trash2, X } from 'lucide-vue-next'
import { SHOP_PLATFORMS } from '../../../../../shared/shopPlatform'
import { NOSALE_VIEWS, STORE_FILTERS, STORE_SORTS, type StoreCounts, type StoreFilter, type StoreProductRow, type StoreQuery, type StoreShop, type StoreSort, type StyleCell, type StyleListRow } from '../../../../../shared/storeProducts'
import { syncStageText } from '../shops/shopFormat'
import { freshnessText, friendlyStageError, friendlySyncError } from '../../../../../shared/sellerSyncText'
import { useSyncWatcher } from '../shops/useSyncWatcher'
import type { ImageAdviceRow } from '../../../../../shared/imageResults'
import type { ProgressStore } from '../product-launch/useProgress'
import type { ChangeKind } from '../../../../../shared/storeEdits'
import type { SheetLang, SheetPlan } from '../../../../../shared/storeSheet'
import ChangeDialog from './ChangeDialog.vue'
import CopyDialog from './CopyDialog.vue'
import DetailDialog from './DetailDialog.vue'
import TitleDialog from './TitleDialog.vue'
import FillInfoDialog from './FillInfoDialog.vue'
import PlatformMark from './PlatformMark.vue'
import RemovedDialog from './RemovedDialog.vue'
import SelectionPanel from './SelectionPanel.vue'
import SheetDialog from './SheetDialog.vue'
import StoreDetail from './StoreDetail.vue'
import StoreIdentity from './StoreIdentity.vue'
import { ut } from '@/lib/uiText'
import KmStatusFilter, { type KmStatus } from '../../components/km/KmStatusFilter.vue'
import { backdrop, countText, currencyOfRegion, GOODS_VIEWS, messageOf, picturesOf, priceText, shortCount, type GoodsView } from './goods'
import { useVirtualPages } from './useVirtualPages'

/**
 * 商品管理 · 店铺商品：所有店、所有平台的商品一处查。列表 / 大图 / 按款式三种看法。
 * 选中后在右边直接换图（图片该不该换看点击率），补资料确认后在后台提交，认同款只改本机的款号。
 * 筛选写在地址里（?shop= &filter= &q= &view= &item= &todo=identity &pick=选中的商品 &do=price），别的页面可以直接跳过来。
 */
const props = defineProps<{ store: ProgressStore; /** 限定店铺的成员还不能做图 */ canBrand: boolean }>()
const emit = defineEmits<{ /** 换图开始做了，去进度看 */ started: []; records: []; templates: [ids: string[]]; kit: [] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.goods.${key}`, params)
const route = useRoute()
const router = useRouter()
const api = window.api.storeProducts

const SAVED = 'vg-goods-view'
function remembered(): { view: GoodsView; sort: StoreSort; asc: boolean } {
  let saved: Record<string, unknown> = {}
  try { saved = JSON.parse(localStorage.getItem(SAVED) || '{}') } catch { /* 记录坏了就用默认的 */ }
  return {
    view: GOODS_VIEWS.includes(saved.view as GoodsView) ? (saved.view as GoodsView) : 'list',
    sort: STORE_SORTS.includes(saved.sort as StoreSort) ? (saved.sort as StoreSort) : 'views',
    asc: Boolean(saved.asc),
  }
}
const text = (value: unknown) => (typeof value === 'string' ? value : '')
/** images = 图片该换：不在商品库里算，按点击率的结论挑 */
type GoodsFilter = StoreFilter | 'images'
const filterOf = (value: unknown): GoodsFilter => (value === 'images' || STORE_FILTERS.includes(value as StoreFilter) ? (value as GoodsFilter) : 'all')
const viewOf = (value: unknown) => (GOODS_VIEWS.includes(value as GoodsView) ? (value as GoodsView) : undefined)

const initial = remembered()
const view = ref<GoodsView>(viewOf(route.query.view) || initial.view)
const sort = ref<StoreSort>(initial.sort)
const asc = ref(initial.asc)
// 没指定店就接着看上次选的那家（和达人、库存补货共用）；带着款号、商品跳来的看全部店，免得搜不到
const lookingFor = () => Boolean(route.query.q || route.query.pick || route.query.item)
/** shop=all：点名要看全部店，不接着看上次那家 */
const shopOf = (value: unknown) => (value === 'all' ? '' : text(value))
const shopKey = ref(shopOf(route.query.shop) || (route.query.shop === 'all' || lookingFor() ? '' : savedShop()))
const filter = ref<GoodsFilter>(filterOf(route.query.filter))
const keyword = ref(text(route.query.q))
const opened = computed(() => text(route.query.item))
const confirming = computed(() => route.query.todo === 'identity')

const shops = ref<StoreShop[]>([])
const counts = ref<StoreCounts | null>(null)
const pendingCount = ref(0)
const error = ref('')
const notice = ref('')
const shopMenu = ref(false)
const scroller = ref<HTMLElement | null>(null)
const searchBox = ref<HTMLInputElement | null>(null)
const now = ref(Date.now())

const baseQuery = (): StoreQuery => ({ shopKey: shopKey.value || undefined, q: keyword.value.trim() || undefined })
const fullQuery = (): StoreQuery => ({ ...baseQuery(), ...(filter.value === 'images' ? { filter: 'live' as const, keys: swapKeys.value } : { filter: filter.value }), sort: sort.value, asc: asc.value })

/* ---- 点击率：近 28 天，和同店同品类比 ---- */
const advice = shallowRef<Record<string, ImageAdviceRow>>({})
const swapCount = ref(0)
const swapKeys = computed(() => Object.keys(advice.value).filter((key) => advice.value[key].advice === 'swap' || advice.value[key].advice === 'restore'))
const adviceOf = (row: StoreProductRow) => advice.value[`${row.shopKey}:${row.productId}`]
async function loadAdvice() {
  // 老软件没有这个接口：点击率不显示，别的照常
  const result = await window.api.imageResults?.advice().catch(() => null)
  if (!result) return
  advice.value = result.products
  await Promise.all([loadSwapCount(), filter.value === 'images' ? list.reload(false) : undefined])
}
async function loadSwapCount() {
  swapCount.value = swapKeys.value.length ? (await api.list({ ...baseQuery(), filter: 'live', keys: swapKeys.value, limit: 1 }).catch(() => null))?.total ?? 0 : 0
}
const percent = (value: number) => `${(value * 100).toFixed(1)}%`
/** 换过图的和换图前比，没换过的和同类比 */
function rateNote(row: StoreProductRow): { text: string; tone?: string } {
  const item = adviceOf(row)
  if (!item) return { text: '' }
  if (item.advice === 'low') return { text: k('rate.low') }
  if (item.advice === 'better') return { text: k('rate.better'), tone: 'is-up' }
  if (item.advice === 'restore') return { text: k('rate.worse'), tone: 'is-down' }
  if (item.ctr === undefined || item.peerCtr === undefined) return { text: '' }
  return item.advice === 'swap' ? { text: k('rate.below'), tone: 'is-down' } : { text: k('rate.peer', { rate: percent(item.peerCtr) }) }
}
const ADVICE_TAG = { swap: 'warning', restore: 'danger', better: 'success', watch: 'info', low: 'neutral' } as const
const adviceTag = (row: StoreProductRow) => { const item = adviceOf(row); return item && item.advice !== 'ok' ? { tone: ADVICE_TAG[item.advice], text: item.advice === 'watch' && !item.day ? k('advice.fresh') : k(`advice.${item.advice}`, { day: item.day || 1 }) } : null }

/* ---- 长列表 ---- */
type Row = StoreProductRow | StyleListRow
type Slot<T> = { index: number; slot: number; line: number; column: number; item: T | undefined }
const boxWidth = ref(0)
const perRow = computed(() => (view.value === 'grid' ? Math.max(2, Math.floor((boxWidth.value - 24) / 190)) : 1))
const rowHeight = computed(() => (view.value === 'grid' ? Math.round((boxWidth.value - 36) / perRow.value) + 56 : 64))
const list = useVirtualPages<Row>({
  scroller,
  perRow,
  rowHeight,
  fetch: (offset, limit) => (view.value === 'style' ? api.styles({ ...fullQuery(), offset, limit }) : api.list({ ...fullQuery(), offset, limit })),
  onError: (cause) => { error.value = messageOf(cause) },
})
const { total, loaded, totalHeight } = list
watch(list.width, (value) => { boxWidth.value = value }, { immediate: true })
const isStyle = (row: Row): row is StyleListRow => 'cells' in row
const productRows = computed(() => list.visible.value as Array<Slot<StoreProductRow>>)
const styleRows = computed(() => list.visible.value as Array<Slot<StyleListRow>>)

let countToken = 0
async function loadCounts() {
  const token = ++countToken
  const result = await api.counts(baseQuery()).catch(() => null)
  if (result && token === countToken) counts.value = result
  void loadSwapCount()
}
async function refresh(top = false) {
  error.value = ''
  await Promise.all([list.reload(top), loadCounts()])
}
async function loadShops() {
  shops.value = await api.shops().catch((cause) => { error.value = messageOf(cause); return [] })
}
async function loadPending() {
  const queue = await api.identity().catch(() => null)
  if (queue) pendingCount.value = queue.counts.conflict + queue.counts.similar + queue.counts.group + queue.counts.duplicate
}

/* ---- 同步 ---- */
const { syncing, running, started, markLoaded } = useSyncWatcher({
  refresh: async () => { await Promise.all([refresh(), loadShops()]); void loadAdvice() },
  onFinished: (jobs) => {
    const failed = jobs.filter((job) => job.status === 'failed')
    if (failed.length) error.value = failed.map((job) => `${shops.value.find((shop) => shop.shopKey === job.shopKey)?.name || ''}：${friendlySyncError(job.error, locale.value)}`).join('\n')
    const broken = jobs.filter((job) => !job.automatic && job.status === 'done' && job.stageErrors?.products)
    if (!failed.length && broken.length) error.value = broken.map((job) => `${shops.value.find((shop) => shop.shopKey === job.shopKey)?.name || ''}：${friendlyStageError('products', job.stageErrors!.products, locale.value)}`).join('\n')
    else if (!failed.length && jobs.some((job) => !job.automatic)) say(k('synced'))
    void loadPending()
  },
})
const syncText = computed(() => running.value.map((item) => syncStageText(item, t, locale.value)).join(' · '))
async function syncNow() {
  error.value = ''
  try {
    await window.api.sellerInventory.sync({ shopKey: shopKey.value || undefined, stages: ['account', 'products', 'productCard', 'productImages'] })
    await started()
  } catch (cause) { error.value = messageOf(cause) }
}
const freshness = computed(() => {
  const rows = shops.value.filter((shop) => !shopKey.value || shop.shopKey === shopKey.value)
  const oldest = rows.length ? Math.min(...rows.map((shop) => shop.lastSyncAt || 0)) : 0
  return oldest ? freshnessText(oldest, now.value, locale.value).text : ''
})

let noticeTimer: ReturnType<typeof setTimeout> | undefined
function say(message: string) {
  notice.value = message
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { notice.value = '' }, 3200)
}

/* ---- 筛选、排序、看法 ---- */
const STATUS_TABS = ['all', 'live', 'review', 'off', 'draft', 'other', 'unknown'] as const
const TODO_TABS = [{ key: 'nosale', tone: 'pending' }, { key: 'info', tone: 'pending' }, { key: 'stock', tone: 'error' }, { key: 'nocode', tone: 'paused' }] as const
const VIEWS = [{ key: 'list', icon: List }, { key: 'grid', icon: LayoutGrid }, { key: 'style', icon: Rows3 }] as const
const STATUS_TONES: Record<string, KmStatus['tone']> = { live: 'done', review: 'running', off: 'paused', draft: 'paused', other: 'paused', unknown: 'pending' }
const statusItems = computed<KmStatus[]>(() => STATUS_TABS.filter((key) => key === 'all' || counts.value?.[key] || filter.value === key).map((key) => ({ key, label: k(`filter.${key}`), count: countText(counts.value?.[key] ?? 0, locale.value), tone: STATUS_TONES[key], testid: `goods-filter-${key}` })))
const todoItems = computed(() => TODO_TABS.filter(({ key }) => counts.value?.[key] || filter.value === key))
/** 有商品还没读到上下架状态：数字不全，要说清楚是哪个店、为什么 */
const unread = computed(() => (syncing.value || keyword.value ? 0 : counts.value?.unknown || 0))
const unreadWhy = computed(() => shops.value.filter((shop) => shop.counts.unknown && shop.problem && (!shopKey.value || shop.shopKey === shopKey.value)).map((shop) => `${shop.name}：${/LOGIN/.test(shop.problem!) ? friendlySyncError(shop.problem, locale.value) : friendlyStageError('products', shop.problem, locale.value, true)}`).join('；'))
const shopName = computed(() => shops.value.find((shop) => shop.shopKey === shopKey.value)?.name || k('allShops'))
const platforms = computed(() => [...new Set(shops.value.map((shop) => shop.platform))])

/** 选中的商品写进地址：刷新、从别的页面回来都还在；选得太多就不写 */
const PICK_IN_URL = 30
/** 正要去别的页，别再改地址 */
let leaving = false
function syncRoute() {
  const wanted: Record<string, string> = {}
  if (shopKey.value) wanted.shop = shopKey.value
  if (filter.value !== 'all') wanted.filter = filter.value
  if (keyword.value.trim()) wanted.q = keyword.value.trim()
  if (pickedIds.value.length && pickedIds.value.length <= PICK_IN_URL) wanted.pick = pickedIds.value.join(',')
  const { shop, filter: oldFilter, q, view: oldView, pick, do: _do, ...rest } = route.query
  if (leaving || (route.query.pane && route.query.pane !== 'store')) return
  if (!oldView && !_do && text(pick) === (wanted.pick || '') && text(shop) === (wanted.shop || '') && text(oldFilter) === (wanted.filter || '') && text(q) === (wanted.q || '')) return
  void router.replace({ query: { ...rest, ...wanted } })
}
let typing: ReturnType<typeof setTimeout> | undefined
watch(keyword, () => {
  clearTimeout(typing)
  typing = setTimeout(() => { clearSelection(); void refresh(true); syncRoute() }, 160)
})
watch([shopKey, filter], () => { clearSelection(); cursor.value = -1; void refresh(true); syncRoute() })
watch([view, sort, asc], (_next, [oldView]) => {
  localStorage.setItem(SAVED, JSON.stringify({ view: view.value, sort: sort.value, asc: asc.value }))
  cursor.value = -1
  anchor.value = -1
  // 款式和商品的数据不一样，换过去要清；列表 ↔ 大图是同一份数据
  if (oldView !== view.value && (oldView === 'style' || view.value === 'style')) { list.clear(); clearSelection() }
  void refresh(true)
})
/** 别的页面带着条件跳过来，或者按了后退 */
watch(() => [route.query.shop, route.query.filter, route.query.q, route.query.view], ([shop, nextFilter, q, nextView]) => {
  if (route.query.pane && route.query.pane !== 'store') return
  shopKey.value = shopOf(shop)
  filter.value = filterOf(nextFilter)
  if (text(q) !== keyword.value.trim()) keyword.value = text(q)
  view.value = viewOf(nextView) || view.value
})
watch(() => [route.query.pick, route.query.do], takePicked)
function sortBy(key: StoreSort) {
  if (sort.value === key) asc.value = !asc.value
  else { sort.value = key; asc.value = false }
}
function pickShop(key: string) {
  shopKey.value = key
  rememberShop(key)
  shopMenu.value = false
}
const toggleFilter = (key: GoodsFilter) => { filter.value = filter.value === key ? 'all' : key }
function resetFilters() {
  keyword.value = ''
  filter.value = 'all'
}

/* ---- 选择 ---- */
const picked = shallowRef(new Set<string>())
const anchor = ref(-1)
const cursor = ref(-1)
const allPicked = ref(false)
const pickedIds = computed(() => [...picked.value])
const idsOf = (row: Row) => (isStyle(row) ? row.ids : [row.id])
const isPicked = (row: Row) => { const ids = idsOf(row); return ids.length > 0 && ids.every((id) => picked.value.has(id)) }
function clearSelection() {
  picked.value = new Set()
  allPicked.value = false
  anchor.value = -1
}
function toggle(row: Row, index: number, event?: MouseEvent | KeyboardEvent) {
  const next = new Set(picked.value)
  if (event?.shiftKey && anchor.value >= 0) {
    const from = Math.min(anchor.value, index)
    const to = Math.max(anchor.value, index)
    for (let at = from; at <= to; at += 1) {
      const item = list.items.value.get(at)
      if (item) for (const id of idsOf(item)) next.add(id)
    }
  } else {
    const on = isPicked(row)
    for (const id of idsOf(row)) if (on) next.delete(id); else next.add(id)
  }
  anchor.value = index
  cursor.value = index
  allPicked.value = false
  picked.value = next
}
async function toggleAll() {
  if (allPicked.value) return clearSelection()
  try {
    picked.value = new Set(await api.ids(fullQuery()))
    allPicked.value = picked.value.size > 0
  } catch (cause) { error.value = messageOf(cause) }
}
watch(picked, syncRoute)
/** 别的页面带着商品跳过来：选好，要改价就直接打开改价 */
function takePicked() {
  if (route.query.pane && route.query.pane !== 'store') return
  const ids = text(route.query.pick).split(',').filter(Boolean)
  if (ids.length && ids.join() !== pickedIds.value.join()) picked.value = new Set(ids)
  if (ids.length && route.query.do === 'price') { changing.value = { kind: 'price', ids }; syncRoute() }
}
/** 行尾和详情里的换图：选中这一个，右边选风格 */
function swapOne(ids: string[]) {
  picked.value = new Set(ids)
  if (opened.value) closeDetail()
}
function swapStarted() {
  leaving = true
  emit('started')
}
const pickMore = (ids: string[]) => { picked.value = new Set([...picked.value, ...ids]) }

/* ---- 补资料 ---- */
const filling = ref<string[]>([])
async function fillAll() {
  try { filling.value = await api.ids(fullQuery()) } catch (cause) { error.value = messageOf(cause) }
}
/* ---- 改标题、改详情、改价格、改库存、上下架、复制到别的店 ---- */
const changing = ref<{ kind: ChangeKind; ids: string[] } | null>(null)
const copying = ref<string[]>([])
/* ---- 更多：Excel 批量改、已删除的商品 ---- */
const moreMenu = ref(false)
const sheet = ref<SheetPlan | null>(null)
const removedOpen = ref(false)
const sheeting = ref(false)
/** 选了商品就导出选中的，没选就导出现在列出来的 */
const exportCount = computed(() => picked.value.size || total.value)
async function useSheet(work: () => Promise<void>) {
  moreMenu.value = false
  if (sheeting.value) return
  sheeting.value = true
  error.value = ''
  try { await work() } catch (cause) { error.value = messageOf(cause) } finally { sheeting.value = false }
}
const exportSheet = () => useSheet(async () => {
  const ids = picked.value.size ? pickedIds.value : await api.ids(fullQuery())
  const result = await window.api.storeEdits.exportSheet({ ids, lang: locale.value.slice(0, 2) as SheetLang })
  if (result) say(k('sheet.exported', { count: countText(result.count, locale.value) }))
})
const importSheet = () => useSheet(async () => { sheet.value = await window.api.storeEdits.importSheet() })
function openRemoved() {
  moreMenu.value = false
  removedOpen.value = true
}
function editsStarted() {
  sheet.value = null
  removedOpen.value = false
  filling.value = []
  changing.value = null
  copying.value = []
  leaving = true
  clearSelection()
  emit('records')
}

/* ---- 图片提前读好：看得见的商品，和详情里的前后几个 ---- */
let preloadTimer: ReturnType<typeof setTimeout> | undefined
let preloading = false
const tried = new Set<string>()
const wantImages = computed(() => {
  if (openedIndex.value >= 0) return [1, 2, 3, -1].map((by) => list.items.value.get(openedIndex.value + by))
  return view.value === 'list' ? list.visible.value.map((row) => row.item) : []
})
async function preload() {
  if (preloading) return
  const ids = wantImages.value.filter((row): row is StoreProductRow => Boolean(row && !isStyle(row) && !row.imagesAt && row.status !== 'draft' && !tried.has(row.id))).map((row) => row.id).slice(0, 12)
  if (!ids.length) return
  preloading = true
  for (const id of ids) tried.add(id)
  try {
    const rows = new Map((await api.preloadImages(ids)).map((row) => [row.id, row]))
    if (rows.size) {
      const next = new Map(list.items.value)
      for (const [index, row] of next) if (!isStyle(row) && rows.has(row.id)) next.set(index, rows.get(row.id)!)
      list.items.value = next
    }
  } catch { /* 打开详情时会再读 */ } finally {
    preloading = false
    preloadSoon()
  }
}
function preloadSoon() {
  clearTimeout(preloadTimer)
  // 停下来才读，快速滚过去的不读
  preloadTimer = setTimeout(() => void preload(), 400)
}

/* ---- 详情、确认同款 ---- */
const open = (id: string) => void router.push({ query: { ...route.query, item: id } })
const openedIndex = computed(() => {
  if (opened.value) for (const [index, row] of list.items.value) if (!isStyle(row) && row.id === opened.value) return index
  return -1
})
watch(wantImages, preloadSoon)
onBeforeUnmount(() => clearTimeout(preloadTimer))
const position = computed(() => (openedIndex.value >= 0 ? { index: openedIndex.value, total: total.value } : null))
async function step(by: number) {
  const index = openedIndex.value + by
  if (openedIndex.value < 0 || index < 0 || index >= total.value) return
  const row = list.items.value.get(index) || (await api.list({ ...fullQuery(), offset: index, limit: 1 })).rows[0]
  if (!row || isStyle(row)) return
  if (!list.items.value.has(index)) list.items.value = new Map(list.items.value).set(index, row)
  cursor.value = index
  void router.replace({ query: { ...route.query, item: row.id } })
}
function without(key: 'item' | 'todo') {
  const query = { ...route.query }
  delete query[key]
  return query
}
const closeDetail = () => void router.replace({ query: { ...without('item'), ...(pickedIds.value.length && pickedIds.value.length <= PICK_IN_URL ? { pick: pickedIds.value.join(',') } : {}) } })
const openIdentity = () => void router.push({ query: { ...route.query, todo: 'identity' } })
function closeIdentity() {
  void router.replace({ query: without('todo') })
  void refresh()
  void loadPending()
}
async function openEditor(id: string) {
  error.value = ''
  try { await api.openEditor(id) } catch (cause) { error.value = messageOf(cause) }
}
async function codesChanged() {
  await refresh()
  void loadPending()
}
/** 详情页盖着列表时滚动位置会丢，回来时补上 */
watch([opened, confirming], ([item, todo]) => {
  if (item || todo) return
  requestAnimationFrame(() => {
    if (!scroller.value) return
    scroller.value.scrollTop = list.scrollTop.value
    if (cursor.value >= 0) list.reveal(cursor.value)
  })
}, { flush: 'post' })

/* ---- 状态：标签写上下架，下面一行写最该先处理的一件事 ---- */
const STATUS_TAGS: Record<string, string> = { live: 'success', review: 'info', unknown: 'warning' }
function stateNote(row: StoreProductRow) {
  if (row.revision) return k(`revision.${row.revision}`)
  if (row.status !== 'live') return ''
  if (!row.stock) return k('filter.stock')
  if (row.missing?.length) return k('filter.info')
  return row.sold === 0 && (row.views || 0) >= NOSALE_VIEWS ? k('filter.nosale') : ''
}

/* ---- 按款式 ---- */
const styleShops = computed(() => shops.value.filter((shop) => (shopKey.value ? shop.shopKey === shopKey.value : shop.products > 0)))
const styleGrid = computed(() => ({ gridTemplateColumns: `20px minmax(230px, 1.6fr) 72px 92px repeat(${Math.max(1, styleShops.value.length)}, minmax(124px, 1fr))` }))
/** 每个店一格；above = 比同币种最便宜的店贵多少，不同国家的价格不放在一起比 */
function cellsOf(row: StyleListRow): Array<{ shop: StoreShop; currency: string; cell?: StyleCell; above: number }> {
  const currencies = new Map(shops.value.map((shop) => [shop.shopKey, currencyOfRegion(shop.region)]))
  return styleShops.value.map((shop) => {
    const cell = row.cells.find((item) => item.shopKey === shop.shopKey)
    const currency = currencies.get(shop.shopKey) || ''
    const peers = row.cells.filter((item) => item.price !== undefined && currencies.get(item.shopKey) === currency).map((item) => item.price!)
    return { shop, currency, cell, above: cell?.price !== undefined && peers.length > 1 ? cell.price - Math.min(...peers) : 0 }
  })
}

/* ---- 键盘 ---- */
function onKey(event: KeyboardEvent) {
  const target = event.target as HTMLElement
  if (opened.value || confirming.value || document.querySelector('.vg-dialog')) return
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable) {
    if (event.key === 'Escape') target.blur()
    return
  }
  const ctrl = event.ctrlKey || event.metaKey
  if (ctrl && event.key.toLowerCase() === 'a') {
    event.preventDefault()
    if (!allPicked.value) void toggleAll()
    return
  }
  if (ctrl || event.altKey) return
  if (event.key === '/') { event.preventDefault(); searchBox.value?.focus(); return }
  if (event.key === 'Escape') { if (shopMenu.value || moreMenu.value) shopMenu.value = moreMenu.value = false; else clearSelection(); return }
  const move = { ArrowDown: perRow.value, ArrowUp: -perRow.value, ArrowRight: view.value === 'grid' ? 1 : 0, ArrowLeft: view.value === 'grid' ? -1 : 0 }[event.key]
  if (move) {
    if (!total.value) return
    event.preventDefault()
    cursor.value = cursor.value < 0 ? 0 : Math.max(0, Math.min(total.value - 1, cursor.value + move))
    list.reveal(cursor.value)
    return
  }
  if (target.tagName === 'BUTTON') return
  const row = list.items.value.get(cursor.value)
  if (!row) return
  if (event.key === ' ') { event.preventDefault(); toggle(row, cursor.value, event) }
  if (event.key === 'Enter') { const [id] = idsOf(row); if (id) open(id) }
}
function onPointer(event: PointerEvent) {
  const menu = (event.target as HTMLElement).closest('.gd__pick')
  if (shopMenu.value && (!menu || menu.classList.contains('is-more'))) shopMenu.value = false
  if (moreMenu.value && !menu?.classList.contains('is-more')) moreMenu.value = false
}
const clock = setInterval(() => { now.value = Date.now() }, 30_000)
onMounted(async () => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('pointerdown', onPointer)
  await Promise.all([loadShops(), refresh(true)])
  // 带来的店已经删了：回到全部店铺
  if (shopKey.value && shops.value.length && !shops.value.some((shop) => shop.shopKey === shopKey.value)) shopKey.value = ''
  void markLoaded()
  takePicked()
  void loadAdvice()
  // 认同款要比图片，等列表出来再算
  setTimeout(() => void loadPending(), 600)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('pointerdown', onPointer)
  clearInterval(clock)
  clearTimeout(typing)
  clearTimeout(noticeTimer)
})
</script>

<template>
  <div class="gd" data-testid="store-products">
    <StoreIdentity v-if="confirming && !opened" @close="closeIdentity" @open="open" />
    <StoreDetail :can-swap="canBrand" v-if="opened" :id="opened" :position="position" :shops="shops" @close="closeDetail" @step="step" @swap="swapOne" @fill="filling = $event" @change="(kind, ids) => (changing = { kind, ids })" @copy="copying = $event" @changed="codesChanged" @open="open" />

    <div v-show="!opened && !confirming" class="gd__main">
      <KmStatusFilter :model-value="filter" :items="statusItems" @update:model-value="filter = $event as GoodsFilter">
        <label class="gd__find">
          <Search :size="16" />
          <input ref="searchBox" v-model="keyword" type="text" :placeholder="k('search')" :aria-label="k('search')" data-testid="goods-search" />
          <button v-if="keyword" type="button" :aria-label="k('clearSearch')" @click="keyword = ''"><X :size="14" /></button>
          <kbd v-else>/</kbd>
        </label>
        <div class="gd__pick">
          <button type="button" aria-haspopup="menu" :aria-expanded="shopMenu" data-testid="goods-shop" @click="shopMenu = !shopMenu"><Store :size="15" /><span>{{ shopName }}</span><ChevronDown :size="15" /></button>
          <div v-if="shopMenu" class="gd__menu" role="menu">
            <button type="button" role="menuitem" :class="{ 'is-on': !shopKey }" @click="pickShop('')">{{ k('allShops') }}</button>
            <template v-for="platform in platforms" :key="platform">
              <h6>{{ SHOP_PLATFORMS[platform]?.name }}</h6>
              <button v-for="shop in shops.filter((item) => item.platform === platform)" :key="shop.shopKey" type="button" role="menuitem" :class="{ 'is-on': shopKey === shop.shopKey }" @click="pickShop(shop.shopKey)"><PlatformMark :platform="shop.platform" /><span>{{ shop.name }}</span><small>{{ countText(shop.products, locale) }}</small></button>
            </template>
            <button type="button" role="menuitem" class="gd__manage" @click="router.push('/shops/accounts')"><Plus :size="14" />{{ k('manageShops') }}</button>
          </div>
        </div>
        <span class="km-view" role="group" :aria-label="k('viewLabel')">
          <button v-for="item in VIEWS" :key="item.key" type="button" :class="{ 'is-on': view === item.key }" :aria-pressed="view === item.key" :title="k(`view.${item.key}`)" :aria-label="k(`view.${item.key}`)" :data-testid="`goods-view-${item.key}`" @click="view = item.key"><component :is="item.icon" :size="15" /></button>
        </span>
        <button type="button" class="vg-btn" :disabled="syncing || !shops.length" :title="freshness" data-testid="goods-sync" @click="syncNow"><RefreshCcw :size="14" :class="{ 'vg-spin': syncing }" />{{ syncing ? k('syncing') : k('sync') }}</button>
        <div v-if="shops.length" class="gd__pick is-more">
          <button type="button" aria-haspopup="menu" :aria-expanded="moreMenu" :title="k('more')" :aria-label="k('more')" data-testid="goods-more" @click="moreMenu = !moreMenu"><LoaderCircle v-if="sheeting" :size="16" class="vg-spin" /><Ellipsis v-else :size="16" /></button>
          <div v-if="moreMenu" class="gd__menu" role="menu">
            <h6>{{ k('sheet.menu') }}</h6>
            <button type="button" role="menuitem" :disabled="!exportCount || sheeting" v-need="'exportDelete'" data-testid="goods-export" @click="exportSheet"><FileDown :size="15" /><span>{{ k(picked.size ? 'sheet.exportPicked' : 'sheet.exportAll', { count: countText(exportCount, locale) }) }}</span></button>
            <button type="button" role="menuitem" :disabled="sheeting" v-need="['products','editShopProducts']" data-testid="goods-import" @click="importSheet"><FileUp :size="15" /><span>{{ k('sheet.import') }}</span></button>
            <button type="button" role="menuitem" class="gd__manage" data-testid="goods-removed" @click="openRemoved"><Trash2 :size="15" /><span>{{ k('removed.title') }}</span></button>
          </div>
        </div>
      </KmStatusFilter>

      <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span><button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" @click="error = ''">{{ t('shops.dismiss') }}</button></div>
      <div v-else-if="unread" class="vg-notice vg-notice--accent" data-testid="goods-first-sync"><span>{{ k('firstSync', { count: countText(unread, locale) }) }}<template v-if="unreadWhy"> {{ unreadWhy }}</template></span></div>

      <div class="gd__body">
        <section class="gd__sheet">
          <div v-if="syncing || todoItems.length || pendingCount || swapCount || filter === 'images'" class="gd__todos">
            <small v-if="syncing" class="gd__progress"><LoaderCircle :size="13" class="vg-spin" /><span>{{ syncText }}</span></small>
            <template v-else>
              <small class="gd__label">{{ k('todo') }}</small>
              <span class="km-filter"><button v-if="swapCount || filter === 'images'" type="button" class="km-filter__item pending" :class="{ 'is-on': filter === 'images' }" :title="k('filterHint.images')" :aria-pressed="filter === 'images'" data-testid="goods-filter-images" @click="toggleFilter('images')">{{ k('filter.images') }} <b>{{ countText(swapCount, locale) }}</b><X v-if="filter === 'images'" :size="13" /></button><button v-for="item in todoItems" :key="item.key" type="button" class="km-filter__item" :class="[item.tone, { 'is-on': filter === item.key }]" :title="k(`filterHint.${item.key}`)" :aria-pressed="filter === item.key" :data-testid="`goods-filter-${item.key}`" @click="toggleFilter(item.key)">{{ k(`filter.${item.key}`) }} <b>{{ countText(counts?.[item.key] ?? 0, locale) }}</b><X v-if="filter === item.key" :size="13" /></button></span>
            </template>
            <span class="gd__gap" />
            <button v-if="filter === 'info' && total && !picked.size" type="button" class="vg-btn vg-btn--sm" v-need="['products','editShopProducts']" data-testid="goods-fill-all" @click="fillAll"><ClipboardCheck :size="14" />{{ k('fill.entry', { count: countText(counts?.info ?? 0, locale) }) }}</button>
            <button v-else-if="pendingCount" type="button" class="vg-btn vg-btn--sm" :title="k('identity.hint')" data-testid="goods-identity" @click="openIdentity"><GitCompareArrows :size="14" />{{ k('identity.entry') }}<b class="vg-count">{{ countText(pendingCount, locale) }}</b></button>
          </div>

          <div v-if="view === 'list'" class="gd__head gd__line">
            <button type="button" class="gd__tick" :class="{ 'is-on': allPicked }" role="checkbox" :aria-checked="allPicked" :aria-label="k('pickAll')" data-testid="goods-all" @click="toggleAll"><Check :size="13" /></button>
            <span>{{ k('col.images') }}</span>
            <span>{{ k('col.product') }}</span>
            <span class="gd__c-shop">{{ k('col.shop') }}</span>
            <button type="button" class="is-right" @click="sortBy('price')">{{ k('col.price') }}<component :is="asc ? ArrowUp : ArrowDown" v-if="sort === 'price'" :size="12" /></button>
            <button type="button" class="is-right gd__c-stock" @click="sortBy('stock')">{{ k('col.stock') }}<component :is="asc ? ArrowUp : ArrowDown" v-if="sort === 'stock'" :size="12" /></button>
            <button type="button" class="is-right gd__c-views" :title="k('col.viewsHint')" @click="sortBy('views')">{{ k('col.views') }}<component :is="asc ? ArrowUp : ArrowDown" v-if="sort === 'views'" :size="12" /></button>
            <span class="is-right gd__c-rate" :title="k('col.rateHint')">{{ k('col.rate') }}</span>
            <button type="button" class="is-right gd__c-sold" :title="k('col.soldHint')" @click="sortBy('sold')">{{ ut('k_lay_goods_orders28') }}<component :is="asc ? ArrowUp : ArrowDown" v-if="sort === 'sold'" :size="12" /></button>
            <span class="gd__c-status">{{ k('col.status') }}</span>
            <span class="gd__c-image">{{ k('col.image') }}</span>
            <span />
          </div>

          <div ref="scroller" class="gd__scroll" data-testid="goods-scroll" @scroll.passive="list.onScroll">
            <div v-if="view === 'style' && total" class="gd__head gd__sline" :style="styleGrid">
              <button type="button" class="gd__tick" :class="{ 'is-on': allPicked }" role="checkbox" :aria-checked="allPicked" :aria-label="k('pickAll')" @click="toggleAll"><Check :size="13" /></button>
              <span>{{ k('col.style') }}</span>
              <button type="button" class="is-right" @click="sortBy('stock')">{{ k('col.totalStock') }}<component :is="asc ? ArrowUp : ArrowDown" v-if="sort === 'stock'" :size="12" /></button>
              <button type="button" class="is-right" :title="k('col.viewsHint')" @click="sortBy('views')">{{ k('col.views') }}<component :is="asc ? ArrowUp : ArrowDown" v-if="sort === 'views'" :size="12" /></button>
              <span v-for="shop in styleShops" :key="shop.shopKey" class="gd__shop gd__cellpad"><PlatformMark :platform="shop.platform" /><span :title="shop.name">{{ shop.name }}</span></span>
            </div>

            <div v-if="loaded && total && view === 'list'" class="gd__space" :style="{ height: `${totalHeight}px` }">
              <div v-for="row in productRows" :key="row.slot" class="gd__row gd__line" :class="{ 'is-on': row.item && picked.has(row.item.id), 'is-cursor': cursor === row.index }" :style="{ transform: `translateY(${row.line * rowHeight}px)` }" data-testid="goods-row" @click="row.item && open(row.item.id)">
                <template v-if="row.item">
                  <button type="button" class="gd__tick" :class="{ 'is-on': picked.has(row.item.id) }" role="checkbox" :aria-checked="picked.has(row.item.id)" :aria-label="k('pickOne', { name: row.item.codes[0] || row.item.title })" @click.stop="toggle(row.item, row.index, $event)"><Check :size="13" /></button>
                  <span class="gd__film"><i v-for="at in 4" :key="at" :class="{ 'is-off': !picturesOf(row.item)[at - 1] }" :style="backdrop(picturesOf(row.item)[at - 1])" /><em>{{ picturesOf(row.item).length > 4 ? `+${picturesOf(row.item).length - 4}` : '' }}</em></span>
                  <span class="gd__name"><b :class="{ 'is-none': !row.item.codes.length }">{{ row.item.codes[0] || k('noCode') }}<i v-if="row.item.codes.length > 1">{{ k('moreCodes', { count: row.item.codes.length }) }}</i></b><span :title="row.item.title">{{ row.item.title }}</span></span>
                  <span class="gd__c-shop gd__shop"><PlatformMark :platform="row.item.platform" /><span>{{ row.item.shopName }}</span></span>
                  <span class="gd__num">{{ priceText(row.item.priceMin, row.item.currency) }}<small v-if="row.item.priceMax && row.item.priceMax > (row.item.priceMin || 0)">{{ k('upTo', { price: priceText(row.item.priceMax, row.item.currency) }) }}</small></span>
                  <span class="gd__num gd__c-stock" :class="{ 'is-empty': !row.item.stock && row.item.status === 'live' }">{{ countText(row.item.stock, locale) }}</span>
                  <span class="gd__num gd__c-views">{{ shortCount(row.item.views, locale) }}</span>
                  <span class="gd__num gd__c-rate" data-testid="goods-rate">{{ adviceOf(row.item)?.ctr === undefined || adviceOf(row.item)?.advice === 'low' ? '—' : percent(adviceOf(row.item)!.ctr!) }}<small v-if="rateNote(row.item).text" :class="rateNote(row.item).tone">{{ rateNote(row.item).text }}</small></span>
                  <span class="gd__num gd__c-sold">{{ row.item.sold === null ? '—' : k('soldShort', { count: countText(row.item.sold, locale) }) }}</span>
                  <span class="gd__c-status gd__state"><em class="km-tag" :class="STATUS_TAGS[row.item.status]">{{ k(`status.${row.item.status}`) }}</em><small v-if="stateNote(row.item)">{{ stateNote(row.item) }}</small></span>
                  <span class="gd__c-image"><em v-if="adviceTag(row.item)" class="km-tag" :class="adviceTag(row.item)!.tone" data-testid="goods-advice">{{ adviceTag(row.item)!.text }}</em></span>
                  <span class="gd__acts">
                    <button v-if="canBrand && SHOP_PLATFORMS[row.item.platform]?.capabilities.editImages && row.item.status === 'live'" type="button" :title="k('swap')" :aria-label="k('swap')" v-need="['products','editShopProducts']" @click.stop="swapOne([row.item.id])"><ImagePlus :size="15" /></button>
                    <button v-if="isOwner()" type="button" :title="k('openSeller')" :aria-label="k('openSeller')" @click.stop="openEditor(row.item.id)"><ExternalLink :size="15" /></button>
                  </span>
                </template>
              </div>
            </div>

            <div v-else-if="loaded && total && view === 'grid'" class="gd__space gd__grid" :class="{ 'any-on': picked.size }" :style="{ height: `${totalHeight}px` }">
              <div v-for="row in productRows" :key="row.slot" class="gd__card" :class="{ 'is-on': row.item && picked.has(row.item.id), 'is-cursor': cursor === row.index }" :style="{ width: `${100 / perRow}%`, height: `${rowHeight}px`, transform: `translate(${row.column * 100}%, ${row.line * rowHeight}px)` }" data-testid="goods-card" @click="row.item && open(row.item.id)">
                <template v-if="row.item">
                  <span class="gd__photo">
                    <i :style="backdrop(picturesOf(row.item)[0])" />
                    <button type="button" class="gd__tick" :class="{ 'is-on': picked.has(row.item.id) }" role="checkbox" :aria-checked="picked.has(row.item.id)" :aria-label="k('pickOne', { name: row.item.codes[0] || row.item.title })" @click.stop="toggle(row.item, row.index, $event)"><Check :size="13" /></button>
                  </span>
                  <span class="gd__cap"><b :class="{ 'is-none': !row.item.codes.length }">{{ row.item.codes[0] || k('noCode') }}</b><span>{{ priceText(row.item.priceMin, row.item.currency) }}</span></span>
                  <span class="gd__cap is-sub"><span>{{ row.item.shopName }}</span><span>{{ k('viewed', { count: shortCount(row.item.views, locale) }) }}</span></span>
                </template>
              </div>
            </div>

            <div v-else-if="loaded && total" class="gd__space" :style="{ height: `${totalHeight}px` }">
              <div v-for="row in styleRows" :key="row.slot" class="gd__row gd__sline" :class="{ 'is-on': row.item && isPicked(row.item), 'is-cursor': cursor === row.index }" :style="{ ...styleGrid, height: `${rowHeight}px`, transform: `translateY(${row.line * rowHeight}px)` }" data-testid="goods-style" @click="row.item?.ids[0] && open(row.item.ids[0])">
                <template v-if="row.item">
                  <button type="button" class="gd__tick" :class="{ 'is-on': isPicked(row.item) }" role="checkbox" :aria-checked="isPicked(row.item)" :aria-label="k('pickOne', { name: row.item.code })" @click.stop="toggle(row.item, row.index, $event)"><Check :size="13" /></button>
                  <span class="gd__style"><i :style="backdrop(row.item.image)" /><span class="gd__name"><b>{{ row.item.code }}</b><span :title="row.item.title">{{ row.item.title }}</span></span></span>
                  <span class="gd__num">{{ countText(row.item.stock, locale) }}</span>
                  <span class="gd__num">{{ shortCount(row.item.views, locale) }}<small v-if="row.item.sold !== null">{{ k('soldShort', { count: countText(row.item.sold, locale) }) }}</small></span>
                  <template v-for="slot in cellsOf(row.item)" :key="slot.shop.shopKey">
                    <button v-if="slot.cell" type="button" class="gd__cell" @click.stop="open(slot.cell.ids[0])">
                      <span>{{ priceText(slot.cell.price, slot.currency) }}<em v-if="slot.above > 0" :title="k('aboveHint')">+{{ new Intl.NumberFormat('vi-VN').format(slot.above) }}</em></span>
                      <small v-if="slot.cell.status !== 'live' && slot.cell.status !== 'unknown'">{{ k(`status.${slot.cell.status}`) }}</small>
                      <small v-else :class="{ 'is-empty': !slot.cell.stock }">{{ k('stockOf', { count: countText(slot.cell.stock, locale) }) }}<template v-if="slot.cell.ids.length > 1"> · {{ k('links', { count: slot.cell.ids.length }) }}</template></small>
                    </button>
                    <span v-else class="gd__cell is-none" :title="k('notListed')"><i /></span>
                  </template>
                </template>
              </div>
            </div>

            <div v-else-if="loaded" class="vg-empty gd__empty" data-testid="goods-empty">
              <template v-if="!shops.length"><h3>{{ k('emptyShopTitle') }}</h3><p>{{ k('emptyShop') }}</p><button type="button" class="vg-btn" @click="router.push('/shops/accounts')">{{ k('manageShops') }}</button></template>
              <template v-else-if="counts && !counts.all && !keyword"><h3>{{ k('emptyTitle') }}</h3><p>{{ k('empty') }}</p><button type="button" class="vg-btn" :disabled="syncing" @click="syncNow"><RefreshCcw :size="14" :class="{ 'vg-spin': syncing }" />{{ syncing ? k('syncing') : k('sync') }}</button></template>
              <template v-else-if="view === 'style' && counts?.all && !keyword && filter === 'all'"><p>{{ k('emptyStyle') }}</p></template>
              <template v-else><p>{{ k('noMatch') }}</p><button type="button" class="vg-btn vg-btn--sm" @click="resetFilters">{{ k('reset') }}</button></template>
            </div>
            <div v-else-if="!error" class="gd__skeleton" aria-hidden="true"><span v-for="n in 8" :key="n" /></div>
          </div>
        </section>
        <SelectionPanel v-if="picked.size" :ids="pickedIds" :can-copy="shops.length > 1" @change="changing = { kind: $event, ids: pickedIds }" @copy="copying = pickedIds" @close="clearSelection" @more="pickMore" :store="props.store" :can-brand="canBrand" @started="swapStarted" @templates="emit('templates', $event)" @kit="emit('kit')" @fill="filling = pickedIds" @changed="codesChanged" @said="say" @open="open" @editor="openEditor" />
      </div>
    </div>
    <FillInfoDialog v-if="filling.length" :ids="filling" @close="filling = []" @started="editsStarted" />
    <TitleDialog v-if="changing?.kind === 'title'" :ids="changing.ids" @close="changing = null" @started="editsStarted" />
    <DetailDialog v-else-if="changing?.kind === 'detail'" :ids="changing.ids" @close="changing = null" @started="editsStarted" />
    <ChangeDialog v-else-if="changing" :ids="changing.ids" :kind="changing.kind" @close="changing = null" @started="editsStarted" />
    <SheetDialog v-if="sheet" :plan="sheet" @close="sheet = null" @started="editsStarted" />
    <RemovedDialog v-if="removedOpen" :shops="shops" :shop-key="shopKey" @close="removedOpen = false" @started="editsStarted" />
    <CopyDialog v-if="copying.length" :ids="copying" @close="copying = []" @started="editsStarted" />
    <Transition name="gd-toast"><div v-if="notice" class="gd__toast" role="status">{{ notice }}</div></Transition>
  </div>
</template>

<style scoped src="./store-products.css"></style>
