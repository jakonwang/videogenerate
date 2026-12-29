<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
import { isOwner, can, canOpen } from '@/lib/teamAccess'
import { vNeed } from '@/lib/teamNeed'
import { symbolOfCurrency, syncStageText } from './shops/shopFormat'
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Boxes,
  Cookie,
  ExternalLink,
  Flame,
  ImageIcon,
  Info,
  LoaderCircle,
  PackagePlus,
  Plus,
  RefreshCcw,
  Search,
  ShoppingCart,
  Tags,
  Trash2,
  TrendingUp,
  Wallet,
  X,
  ChevronDown,
} from 'lucide-vue-next'
import type {
  SiCodeSummary,
  SiDashboard,
  SiMappingRow,
  SiSettings,
  SiShop,
  SiStockMove,
  SiStockMoveKind,
  SiSyncProgress,
} from '../../../../shared/sellerInventory'
import type { SiSyncStage } from '../../../../shared/sellerInventory'
import { friendlyStageError, friendlySyncError } from '../../../../shared/sellerSyncText'
import { usePageLoader } from '@/lib/pageCache'
import { currentShopId, rememberShop } from '@/lib/currentShop'
import { ut } from '@/lib/uiText'
import KmFold from '@/ui/components/km/KmFold.vue'
import KmMenu from '@/ui/components/km/KmMenu.vue'
import KmPageHead from '@/ui/components/km/KmPageHead.vue'
import KmPager from '@/ui/components/km/KmPager.vue'
import KmStatusFilter, { type KmStatus } from '@/ui/components/km/KmStatusFilter.vue'
import KmTabs, { type KmTab } from '@/ui/components/km/KmTabs.vue'
import { useSyncWatcher } from './shops/useSyncWatcher'
import type { CreatorHubShop } from '../../../../shared/creatorHub'
import ChCookieDialog from './creator-hub/ChCookieDialog.vue'

type Tab = 'overview' | 'daily' | 'stock' | 'mapping' | 'settings'
/** restock = 快卖完、该补货的；out = 已售罄的 */
type Filter = 'all' | 'restock' | 'out' | 'hot' | 'slow' | 'unmapped'

const api = window.api.sellerInventory
const router = useRouter()
const route = useRoute()
const { t, locale } = useI18n()

const tab = ref<Tab>('overview')
const days = ref(30)
// 选的店和别的页面共用一份，切页不用重选
/** 从别处跳来搜某个款、没说哪家店：这次看全部，不改记着的店 */
const allOnce = ref(false)
const shopKey = computed({ get: () => (allOnce.value ? '' : currentShopId.value), set: (id: string) => { allOnce.value = false; rememberShop(id) } })
const filter = ref<Filter>('all')
/** 从别处跳来看某个款：?q=款号或商品名 */
const keyword = ref('')
const dailyMetric = ref<'units' | 'amount'>('units')
const { loading, run } = usePageLoader()
const mappingLoader = usePageLoader()
const moveLoader = usePageLoader()
// 只整块替换、不改里面的字段，用浅监听，几百行表格打开快一些
const dashboard = shallowRef<SiDashboard | null>(null)
const mappings = shallowRef<SiMappingRow[]>([])
const mappingDrafts = reactive<Record<string, string>>({})
const onlyUnmapped = ref(true)
const moves = ref<SiStockMove[]>([])
const settingsForm = reactive<SiSettings>({ leadDays: 7, safetyDays: 7, coverDays: 30, historyDays: 90, orderWindowDays: 14 })
const notice = ref('')
const errorText = ref('')
const moveForm = reactive<{ code: string; kind: SiStockMoveKind; quantity: number | null; date: string; unitCost: number | null; note: string }>({ code: '', kind: 'count', quantity: null, date: '', unitCost: null, note: '' })
const detailKey = ref('')
const detailRules = reactive<{ name: string; leadDays: number | null; safetyDays: number | null; cost: number | null }>({ name: '', leadDays: null, safetyDays: null, cost: null })
const cookieDialog = ref<{ open: boolean; shop: CreatorHubShop | null }>({ open: false, shop: null })
let noticeTimer: ReturnType<typeof setTimeout> | null = null

const CURRENCY: Record<string, string> = { VN: '₫', TH: '฿', MY: 'RM', PH: '₱', ID: 'Rp', SG: 'S$', US: '$', GB: '£' }

const allShops = ref<SiShop[]>([])
// 金额币种以后端给的为准：一家店或同币种几家店是当地币种，混了币种是换算后的人民币
const currency = computed(() => (dashboard.value?.currency ? symbolOfCurrency(dashboard.value.currency) : CURRENCY[(allShops.value[0]?.region || '').toUpperCase()] || ''))
const { progress, syncing, started, markLoaded } = useSyncWatcher({
  refresh: async () => {
    await loadDashboard()
    if (tab.value === 'mapping') await loadMappings()
  },
  onFinished: (jobs) => {
    if (jobs.some((job) => !job.automatic && job.status === 'done' && !job.stageErrors)) flash(t('shops.syncDone'))
  },
})
const runningJob = computed(() => progress.value.find((item) => item.status === 'running'))
/** 几千行一次画出来会卡，按页显示 */
const PAGE_SIZES = [20, 50, 100]
const pageSize = ref(50)
const page = ref(1)
const mappingPage = ref(1)
const shownItems = computed(() => filteredItems.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const shownMappings = computed(() => filteredMappings.value.slice((mappingPage.value - 1) * pageSize.value, mappingPage.value * pageSize.value))
const TAB_KEYS: Tab[] = ['overview', 'daily', 'stock', 'mapping', 'settings']
const tabs = computed<KmTab[]>(() => TAB_KEYS.map((key) => ({ key, label: t(`sellerInv.tabs.${key}`), count: key === 'mapping' ? kpi.value?.unmappedCount || undefined : undefined, testid: `si-tab-${key}` })))
const partialShops = computed(() => allShops.value.filter((shop) => !shop.state.lastSyncError && shop.state.stageErrors && Object.keys(shop.state.stageErrors).length))
const items = computed(() => dashboard.value?.items || [])
const kpi = computed(() => dashboard.value?.kpi)
const dates = computed(() => [...(dashboard.value?.dates || [])].reverse().slice(0, days.value))
const detail = computed(() => items.value.find((item) => item.key === detailKey.value) || null)
const mappedCodes = computed(() => items.value.filter((item) => item.mapped).map((item) => item.key).sort())

const failedShops = computed(() => allShops.value.filter((shop) => shop.state.lastSyncError))
const neverSynced = computed(() => allShops.value.length > 0 && allShops.value.every((shop) => !shop.state.lastSyncAt))

function matchesFilter(item: SiCodeSummary, name: Filter) {
  if (name === 'restock') return item.risk === 'urgent' || item.risk === 'reorder'
  if (name === 'out') return item.risk === 'out'
  if (name === 'hot') return item.tag === 'hot' || item.tag === 'rising'
  if (name === 'slow') return item.tag === 'slow' || item.risk === 'overstock'
  if (name === 'unmapped') return !item.mapped
  return true
}

const filteredItems = computed(() => {
  const needle = keyword.value.trim().toLowerCase()
  return items.value.filter((item) => {
    if (needle && !`${item.key} ${item.name}`.toLowerCase().includes(needle)) return false
    return matchesFilter(item, filter.value)
  })
})

const FILTERS: Filter[] = ['all', 'restock', 'out', 'hot', 'slow', 'unmapped']
const filterCounts = computed(() => Object.fromEntries(FILTERS.map((name) => [name, items.value.filter((item) => matchesFilter(item, name)).length])) as Record<Filter, number>)
const tableCard = ref<HTMLElement | null>(null)
/** 清掉搜索词，表里的条数和点的那个数一致 */
function openFilter(name: Filter) {
  keyword.value = ''
  filter.value = name
  tableCard.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/** 「今天要处理」：卖断货的 → 快卖完、该补货的，按近 7 天销量排；没编码的合成一行 */
type TodoFilter = 'all' | 'out' | 'restock' | 'unmapped'
const TODO_ROWS = 5
const todoFilter = ref<TodoFilter>('all')
const todoLimit = ref(TODO_ROWS)
const byUnits = (a: SiCodeSummary, b: SiCodeSummary) => b.units7 - a.units7
const todoOut = computed(() => items.value.filter((item) => item.risk === 'out' && item.units7 > 0).sort(byUnits))
const todoRestock = computed(() => items.value.filter((item) => matchesFilter(item, 'restock')).sort((a, b) => Number(b.risk === 'urgent') - Number(a.risk === 'urgent') || byUnits(a, b)))
const todoUnmapped = computed(() => kpi.value?.unmappedCount || 0)
const todoCount = computed(() => todoOut.value.length + todoRestock.value.length + todoUnmapped.value)
const todoItems = computed(() => [...(todoFilter.value === 'all' || todoFilter.value === 'out' ? todoOut.value : []), ...(todoFilter.value === 'all' || todoFilter.value === 'restock' ? todoRestock.value : [])])
const todoTabs = computed<KmStatus[]>(() => [
  { key: 'all', label: t('sellerInv.filter.all'), count: todoCount.value },
  { key: 'out', label: t('sellerInv.todo.gOut'), count: todoOut.value.length, tone: 'error', testid: 'si-kpi-out' },
  { key: 'restock', label: t('sellerInv.filter.restock'), count: todoRestock.value.length, tone: 'pending', testid: 'si-kpi-restock' },
  { key: 'unmapped', label: t('sellerInv.filter.unmapped'), count: todoUnmapped.value, tone: 'paused' },
])
const todoLine = (item: SiCodeSummary) => (item.risk === 'out'
  ? ut('k_lay_shops_todo_out', [fmt(item.units7), fmt(item.stock ?? 0)])
  : ut('k_lay_shops_todo_low', [fmt(item.units7), fmtDays(item.daysLeft)]))
const partialOpen = ref(false)
/** 可卖天数小条：按 30 天算满格 */
function daysBar(item: SiCodeSummary) {
  const days = item.daysLeft
  if (days == null || !Number.isFinite(days)) return null
  return Math.max(4, Math.min(100, (days / 30) * 100))
}

const unmappedRows = computed(() => mappings.value.filter((row) => !row.sellerSku && !row.mappedCode))
const filteredMappings = computed(() => (onlyUnmapped.value ? unmappedRows.value : mappings.value))
const mappingTabs = computed<KmStatus[]>(() => [
  { key: 'none', label: ut('k_lay_shops_no_code'), count: unmappedRows.value.length, tone: 'pending' },
  { key: 'all', label: t('sellerInv.filter.all'), count: mappings.value.length },
])
const suggestionCount = computed(() => unmappedRows.value.filter((row) => row.suggestion).length)

const detailSeries = computed(() => {
  if (!detail.value || !dashboard.value) return []
  const cells = dashboard.value.matrix[detail.value.key] || {}
  return [...dashboard.value.dates].slice(-Math.min(days.value, 60)).map((date) => ({ date, units: cells[date]?.units || 0 }))
})
const detailMax = computed(() => Math.max(1, ...detailSeries.value.map((point) => point.units)))
const detailMoves = computed(() => moves.value.filter((move) => move.code === detail.value?.key))

function fmt(value: number | undefined, digits = 0) {
  if (value === undefined || value === null || !Number.isFinite(value)) return '—'
  return new Intl.NumberFormat(locale.value, { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(value)
}

function fmtMoney(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value)) return '—'
  const text = new Intl.NumberFormat(locale.value, { maximumFractionDigits: value >= 1000 ? 0 : 2 }).format(value)
  return currency.value ? `${text}${currency.value}` : text
}

function fmtGrowth(value: number | undefined) {
  if (value === undefined) return 'NEW'
  const pct = Math.round(value * 100)
  return `${pct > 0 ? '+' : ''}${pct}%`
}

function fmtDays(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value)) return '—'
  return value >= 100 ? '99+' : fmt(value, value < 10 ? 1 : 0)
}

function fmtTime(ms: number | undefined) {
  if (!ms) return t('sellerInv.neverSynced')
  return new Intl.DateTimeFormat(locale.value, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(ms))
}

function shortDate(date: string) {
  return date.slice(5).replace('-', '/')
}

function riskTone(risk: SiCodeSummary['risk']) {
  return { out: 'danger', urgent: 'danger', reorder: 'warning', healthy: 'success', overstock: 'info', unknown: 'neutral' }[risk]
}

function tagTone(tag: SiCodeSummary['tag']) {
  return { hot: 'success', rising: 'success', stable: 'neutral', declining: 'warning', slow: 'neutral', new: 'info', none: '' }[tag]
}

function shopName(key: string) {
  return allShops.value.find((shop) => shop.shopKey === key)?.name || key
}

function errorMessage(error: unknown) {
  const raw = error instanceof Error ? error.message : String(error || '')
  // Input mistakes have their own wording; anything from the sync gets a plain-language sentence.
  const code = Object.keys({ SELLER_INVENTORY_CODE_REQUIRED: 1, SELLER_INVENTORY_QUANTITY_INVALID: 1, SELLER_INVENTORY_DATE_IN_FUTURE: 1 }).find((key) => raw.includes(key))
  return code ? t(`sellerInv.errors.${code}`) : friendlySyncError(raw, locale.value)
}

function flash(text: string) {
  notice.value = text
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { notice.value = '' }, 3000)
}

function stageText(job: SiSyncProgress | undefined) {
  if (!job?.stage) return t('sellerInv.syncing')
  return `${shopName(job.shopKey)} · ${syncStageText(job, t, locale.value)}`
}

async function loadDashboard() {
  errorText.value = ''
  const query = { days: days.value, shopKey: shopKey.value || undefined }
  try {
    const fresh = await run(`inventory:dashboard:${query.shopKey || ''}:${query.days}`, () => Promise.all([api.getDashboard(query), api.listShops()]), ([next, shopList]) => {
      dashboard.value = next
      allShops.value = shopList
      // 记着的那家店删了或没权限看：退回全部
      if (shopKey.value && shopList.length && !shopList.some((shop) => shop.shopKey === shopKey.value)) shopKey.value = ''
      Object.assign(settingsForm, next.settings)
    })
    if (fresh) void markLoaded()
  } catch (error) {
    errorText.value = errorMessage(error)
  }
}

async function loadMappings() {
  try {
    await mappingLoader.run('inventory:mappings', () => api.listMappings(), (rows) => {
      mappings.value = rows
      for (const row of rows) mappingDrafts[row.skuKey] = row.mappedCode || ''
    })
  } catch (error) {
    errorText.value = errorMessage(error)
  }
}

async function loadMoves() {
  try {
    await moveLoader.run('inventory:moves', () => api.listMoves(), (rows) => { moves.value = rows })
  } catch (error) {
    errorText.value = errorMessage(error)
  }
}

async function sync(key?: string) {
  errorText.value = ''
  try {
    const result = await api.sync(key ? { shopKey: key } : undefined)
    if (!result.started) flash(friendlySyncError('SELLER_INVENTORY_SYNC_RUNNING', locale.value))
    await started()
  } catch (error) {
    errorText.value = errorMessage(error)
  }
}

async function openSellerCenter(key: string) {
  try {
    await api.openSellerCenter(key)
  } catch (error) {
    errorText.value = errorMessage(error)
  }
}

async function saveMapping(row: SiMappingRow, code = mappingDrafts[row.skuKey]) {
  try {
    await api.setMapping({ skuKey: row.skuKey, code: code || '' })
    mappingDrafts[row.skuKey] = (code || '').trim().toUpperCase()
    row.mappedCode = mappingDrafts[row.skuKey] || undefined
    flash(t('sellerInv.mapping.saved'))
    void loadDashboard()
  } catch (error) {
    errorText.value = errorMessage(error)
  }
}

async function applySuggestions() {
  try {
    const result = await api.applySuggestions()
    flash(t('sellerInv.mapping.applied', { n: result.applied }))
    await Promise.all([loadMappings(), loadDashboard()])
  } catch (error) {
    errorText.value = errorMessage(error)
  }
}

/** 平台上的库存在「商品管理」里改 */
const canEditGoods = canOpen('/launch')
const openGoods = (code: string) => router.push({ path: '/launch', query: { q: code } })
const diffText = (item: SiCodeSummary) => t('sellerInv.table.bookDiff', { book: fmt(item.bookStock), diff: `${(item.stockDiff ?? 0) > 0 ? '+' : ''}${fmt(item.stockDiff)}` })

function startMove(code: string, kind: SiStockMoveKind = 'inbound') {
  moveForm.code = code
  moveForm.kind = kind
  moveForm.quantity = null
  moveForm.date = dashboard.value?.today || ''
  detailKey.value = ''
  tab.value = 'stock'
}

async function saveMove() {
  try {
    await api.addMove({
      code: moveForm.code,
      kind: moveForm.kind,
      quantity: Number(moveForm.quantity),
      date: moveForm.date || dashboard.value?.today || '',
      unitCost: moveForm.unitCost ?? undefined,
      note: moveForm.note,
    })
    moveForm.quantity = null
    moveForm.note = ''
    moveForm.unitCost = null
    flash(t('sellerInv.stock.saved'))
    await Promise.all([loadMoves(), loadDashboard()])
  } catch (error) {
    errorText.value = errorMessage(error)
  }
}

async function removeMove(move: SiStockMove) {
  if (!(await askConfirm(t('sellerInv.stock.confirmRemove'), { danger: true }))) return
  try {
    await api.removeMove(move.id)
    await Promise.all([loadMoves(), loadDashboard()])
  } catch (error) {
    errorText.value = errorMessage(error)
  }
}

async function saveSettings() {
  try {
    const saved = await api.saveSettings({ ...settingsForm })
    Object.assign(settingsForm, saved)
    flash(t('sellerInv.settings.saved'))
    await loadDashboard()
  } catch (error) {
    errorText.value = errorMessage(error)
  }
}

/** Shop logins are shared with 达人管理: the same dialog and the same stored cookies. */
function openCookieDialog(shop?: SiShop) {
  cookieDialog.value = { open: true, shop: shop ? ({ id: shop.shopKey, name: shop.name, region: shop.region } as CreatorHubShop) : null }
}

async function onCookieImported(payload: { shop: CreatorHubShop }) {
  cookieDialog.value = { open: false, shop: null }
  flash(t('sellerInv.cookieSaved', { shop: payload.shop.name }))
  await loadDashboard()
  if (!syncing.value) await sync(payload.shop.id)
}

function openDetail(item: SiCodeSummary) {
  detailKey.value = item.key
  detailRules.name = ''
  detailRules.leadDays = item.leadDays === settingsForm.leadDays ? null : item.leadDays
  detailRules.safetyDays = item.safetyDays === settingsForm.safetyDays ? null : item.safetyDays
  detailRules.cost = item.cost ?? null
}

async function saveDetailRules() {
  if (!detail.value) return
  try {
    await api.saveSkuSettings({ code: detail.value.key, ...(detailRules.name ? { name: detailRules.name } : {}), leadDays: detailRules.leadDays, safetyDays: detailRules.safetyDays, cost: detailRules.cost })
    flash(t('sellerInv.settings.saved'))
    await loadDashboard()
  } catch (error) {
    errorText.value = errorMessage(error)
  }
}

watch([days, shopKey], () => { void loadDashboard() })
watch(tab, (next) => {
  if (next === 'mapping') void loadMappings()
  if (next === 'stock') void loadMoves()
})

/** 别的页面带着参数跳来：?shop= 看哪家店，?filter=out|restock|all 只看哪些款，?q= 搜哪个款，?tab= 哪一页。用完只清掉这几个，下次点同一个链接还管用 */
const text = (value: unknown) => (typeof value === 'string' ? value : '')
const LINK_KEYS = ['shop', 'filter', 'q', 'tab']
const here = route.path
watch(() => (route.path === here ? LINK_KEYS.map((key) => text(route.query[key])).join('\n') : ''), (all) => {
  if (!all.trim()) return
  const { shop, filter: wanted, q, tab: page } = Object.fromEntries(LINK_KEYS.map((key) => [key, text(route.query[key])]))
  if (shop) shopKey.value = shop === 'all' ? '' : shop
  else allOnce.value = Boolean(q)
  if (TAB_KEYS.includes(page as Tab)) tab.value = page as Tab
  else if (wanted || q) tab.value = 'overview'
  // 带了要看的款或状态：上次留着的搜索、筛选先清掉，不然会漏
  if (wanted || q) {
    keyword.value = q
    filter.value = wanted === 'out' || wanted === 'restock' ? wanted : 'all'
    if (wanted === 'out' || wanted === 'restock' || wanted === 'all') todoFilter.value = wanted
  }
  void router.replace({ query: { ...route.query, ...Object.fromEntries(LINK_KEYS.map((key) => [key, undefined])) } })
}, { immediate: true })

onMounted(async () => {
  moveForm.date = ''
  await Promise.all([loadDashboard(), loadMoves()])
  progress.value = await api.getProgress().catch(() => [])
  if (!syncing.value && allShops.value.length && (!dashboard.value?.lastSyncAt || Date.now() - dashboard.value.lastSyncAt > 60 * 60 * 1000)) {
    // Opening the page refreshes data that is more than an hour old.
    void sync()
  }
})

onBeforeUnmount(() => {
  if (noticeTimer) clearTimeout(noticeTimer)
})
// 换了筛选或条数从第一页看起
watch([filter, keyword, shopKey, days, pageSize], () => { page.value = 1 })
watch([onlyUnmapped, pageSize], () => { mappingPage.value = 1 })
watch(todoFilter, () => { todoLimit.value = TODO_ROWS })
watch([filteredItems, filteredMappings], () => {
  page.value = Math.min(page.value, Math.max(1, Math.ceil(filteredItems.value.length / pageSize.value)))
  mappingPage.value = Math.min(mappingPage.value, Math.max(1, Math.ceil(filteredMappings.value.length / pageSize.value)))
})
</script>

<template>
  <main class="vg-scope vg-page si-page" data-testid="seller-inventory">
    <KmPageHead :title="t('sellerInv.title')" :desc="ut('k_lay_shops_si_desc')" :icon="Boxes">
      <span class="vg-muted si-sync-status">
        <template v-if="syncing"><LoaderCircle :size="14" class="vg-spin" /><span class="vg-ellipsis">{{ stageText(runningJob) }}</span></template>
        <template v-else>{{ t('sellerInv.lastSync', { time: fmtTime(dashboard?.lastSyncAt) }) }}</template>
      </span>
      <button type="button" class="vg-btn" :class="{ 'vg-btn--primary': allShops.length || !dashboard }" :disabled="syncing || !allShops.length" data-testid="si-sync" @click="sync()">
        <RefreshCcw :size="14" :class="{ 'vg-spin': syncing }" />{{ syncing ? t('sellerInv.syncing') : t('sellerInv.sync') }}
      </button>
    </KmPageHead>

    <KmTabs :model-value="tab" :items="tabs" @update:model-value="tab = $event as Tab">
      <template v-if="tab === 'overview' || tab === 'daily'">
      <select v-model="shopKey" class="vg-select vg-select--sm" data-testid="si-shop">
        <option value="">{{ t('sellerInv.allShops') }}</option>
        <option v-for="shop in allShops" :key="shop.shopKey" :value="shop.shopKey">{{ shop.name }}</option>
      </select>
      <div class="vg-seg vg-seg--sm">
        <button v-for="n in [7, 14, 30, 90]" :key="n" type="button" class="vg-seg__btn" :class="{ 'is-active': days === n }" @click="days = n">{{ t('sellerInv.days', { n }) }}</button>
      </div>
      </template>
    </KmTabs>

    <div v-if="!loading && dashboard && !allShops.length" class="vg-notice vg-notice--warning si-notice">
      <AlertTriangle :size="16" /><span>{{ t('sellerInv.noShop') }}</span>
      <button v-if="isOwner()" type="button" class="vg-btn vg-btn--primary vg-btn--sm" data-testid="si-add-shop" @click="openCookieDialog()"><Plus :size="13" />{{ t('sellerInv.addShop') }}</button>
    </div>
    <div v-else-if="neverSynced && syncing" class="vg-notice vg-notice--accent si-notice">
      <LoaderCircle :size="16" class="vg-spin" /><span>{{ t('sellerInv.firstSyncHint', { orders: settingsForm.orderWindowDays, history: settingsForm.historyDays }) }}</span>
    </div>
    <div v-for="shop in failedShops" :key="`err-${shop.shopKey}`" class="vg-notice vg-notice--danger si-notice">
      <AlertTriangle :size="16" />
      <span>{{ (shop.state.lastSyncError || '').includes('LOGIN') ? t('sellerInv.loginExpired', { shop: shop.name }) : `${shop.name}：${friendlySyncError(shop.state.lastSyncError, locale)}` }}</span>
      <template v-if="(shop.state.lastSyncError || '').includes('LOGIN') && isOwner()">
        <button type="button" class="vg-btn vg-btn--sm" :data-testid="`si-update-cookie-${shop.shopKey}`" @click="openCookieDialog(shop)"><Cookie :size="13" />{{ t('sellerInv.updateCookie') }}</button>
        <button type="button" class="vg-btn vg-btn--sm" @click="openSellerCenter(shop.shopKey)"><ExternalLink :size="13" />{{ t('sellerInv.openSellerCenter') }}</button>
      </template>
      <button type="button" class="vg-btn vg-btn--sm" :disabled="syncing" @click="sync(shop.shopKey)">{{ t('sellerInv.syncAgain') }}</button>
    </div>
    <div v-if="!syncing && partialShops.length" class="vg-notice vg-notice--warning si-notice si-pre" data-testid="si-partial">
      <AlertTriangle :size="16" />
      <span>{{ partialOpen ? partialShops.map((shop) => Object.entries(shop.state.stageErrors || {}).map(([stage, error]) => `${shop.name}：${friendlyStageError(stage as SiSyncStage, error, locale)}`).join('\n')).join('\n') : t('sellerInv.partialSummary', { n: partialShops.length }) }}</span>
      <button type="button" class="vg-link si-notice__toggle" @click="partialOpen = !partialOpen">{{ partialOpen ? t('sellerInv.hide') : t('sellerInv.show') }}<ChevronDown :size="13" :class="{ 'si-flip': partialOpen }" /></button>
    </div>
    <div v-if="errorText" class="vg-notice vg-notice--danger si-notice si-pre"><AlertTriangle :size="16" /><span>{{ errorText }}</span></div>
    <div v-if="notice" class="vg-notice vg-notice--accent si-notice"><span>{{ notice }}</span></div>

    <!-- 总览 -->
    <template v-if="tab === 'overview'">
      <section v-if="kpi" class="vg-stats si-stats" data-testid="si-kpi">
        <div class="vg-stat">
          <span class="vg-stat__icon"><Wallet :size="17" /></span>
          <span class="vg-stat__body"><span class="vg-stat__label">{{ t('sellerInv.kpi.amountToday') }}</span><span class="si-stat__line"><span class="vg-stat__value">{{ fmtMoney(kpi.amountToday) }}</span><small class="vg-muted">{{ t('sellerInv.kpi.vsYesterday', { value: fmtMoney(kpi.amountYesterday) }) }}</small></span></span>
        </div>
        <div class="vg-stat">
          <span class="vg-stat__icon"><ShoppingCart :size="17" /></span>
          <span class="vg-stat__body"><span class="vg-stat__label">{{ t('sellerInv.kpi.unitsToday') }}</span><span class="si-stat__line"><span class="vg-stat__value">{{ fmt(kpi.unitsToday) }}</span><small class="vg-muted">{{ t('sellerInv.kpi.orders', { n: fmt(kpi.ordersToday) }) }} · {{ t('sellerInv.kpi.vsYesterday', { value: fmt(kpi.unitsYesterday) }) }}</small></span></span>
        </div>
        <div class="vg-stat">
          <span class="vg-stat__icon"><TrendingUp :size="17" /></span>
          <span class="vg-stat__body"><span class="vg-stat__label">{{ t('sellerInv.kpi.amount7') }}</span><span class="si-stat__line"><span class="vg-stat__value">{{ fmtMoney(kpi.amount7) }}</span><small class="vg-muted">{{ t('sellerInv.kpi.vsPrev7', { value: kpi.amountPrev7 ? fmtGrowth((kpi.amount7 - kpi.amountPrev7) / kpi.amountPrev7) : '—' }) }}</small></span></span>
        </div>
        <button type="button" class="vg-stat si-stat-btn" :title="t('sellerInv.clickView')" @click="openFilter('hot')">
          <span class="vg-stat__icon"><Flame :size="17" /></span>
          <span class="vg-stat__body"><span class="vg-stat__label">{{ t('sellerInv.filter.hot') }}</span><span class="si-stat__line"><span class="vg-stat__value">{{ fmt(filterCounts.hot) }}</span><small class="vg-muted">{{ t('sellerInv.kpi.skuUnit') }}</small></span></span>
        </button>
      </section>
      <p v-if="kpi" class="vg-muted si-scope" data-testid="si-amount-scope">{{ t('sellerInv.amountScope') }}</p>

      <section v-if="items.length" class="vg-card vg-card--flush" data-testid="si-todo">
        <div class="si-head">
          <h2 class="vg-card__title">{{ t('sellerInv.todo.title') }}</h2>
          <KmStatusFilter v-if="todoCount" :model-value="todoFilter" :items="todoTabs" @update:model-value="todoFilter = $event as TodoFilter" />
          <span v-else class="vg-muted">{{ t('sellerInv.todo.empty') }}</span>
        </div>
        <div v-for="item in todoItems.slice(0, todoLimit)" :key="item.key" class="km-todo si-todo__row" @click="openDetail(item)">
          <span class="vg-thumb si-thumb"><img v-if="item.image" :src="item.image" alt="" loading="lazy" /><ImageIcon v-else :size="14" /></span>
          <span class="si-todo__text">
            <span class="vg-ellipsis" :title="item.name"><strong v-if="item.mapped">{{ item.key }}</strong> {{ item.name }}</span>
            <small class="vg-ellipsis">{{ todoLine(item) }}</small>
          </span>
          <span class="km-tag" :class="riskTone(item.risk)">{{ t(`sellerInv.risk.${item.risk}`) }}</span>
          <span class="si-todo__qty">{{ item.suggestQty ? t('sellerInv.todo.reorderShort', { qty: fmt(item.suggestQty) }) : '' }}</span>
          <button v-if="item.mapped" type="button" class="vg-btn vg-btn--sm" @click.stop="startMove(item.key)">{{ ut('k_lay_shops_restock') }}</button>
          <button v-if="item.mapped && canEditGoods && item.stockSource === 'platform'" type="button" class="vg-btn vg-btn--sm" :title="t('sellerInv.table.editPlatformHint')" data-testid="si-edit-platform" @click.stop="openGoods(item.key)">{{ t('sellerInv.table.editPlatform') }}</button>
          <button v-if="!item.mapped" type="button" class="vg-btn vg-btn--sm" @click.stop="tab = 'mapping'">{{ t('sellerInv.todo.fixMapping') }}</button>
        </div>
        <button v-if="todoItems.length > todoLimit" type="button" class="vg-link si-todo__more" @click="todoLimit += 20">{{ ut('k_lay_shops_more', [todoItems.length - todoLimit]) }}<ChevronDown :size="13" /></button>
        <div v-if="todoUnmapped && (todoFilter === 'all' || todoFilter === 'unmapped')" class="km-todo">
          <span class="vg-thumb si-thumb"><Tags :size="14" /></span>
          <span class="si-todo__text"><span>{{ t('sellerInv.todo.unmapped', { n: todoUnmapped }) }}</span></span>
          <span class="si-todo__qty" />
          <button type="button" class="vg-btn vg-btn--sm" @click="tab = 'mapping'">{{ t('sellerInv.todo.fixMapping') }}</button>
        </div>
      </section>

      <section ref="tableCard" class="vg-card vg-card--flush si-table-card">
        <div class="si-head">
          <h2 class="vg-card__title">{{ ut('k_lay_shops_all_sku') }}</h2>
          <span class="vg-toolbar__spacer" />
          <select v-model="filter" class="vg-select vg-select--sm" data-testid="si-filter">
            <option v-for="name in FILTERS" :key="name" :value="name">{{ name === 'all' ? ut('k_lay_shops_all_status') : t(`sellerInv.filter.${name}`) }} ({{ filterCounts[name] }})</option>
          </select>
          <label class="vg-search"><Search :size="14" /><input v-model="keyword" class="vg-input vg-input--sm" :placeholder="t('sellerInv.filter.search')" /></label>
        </div>
        <div class="vg-table-wrap si-table-wrap">
          <table class="vg-table vg-table--compact si-table si-table--main" data-testid="si-table">
            <thead>
              <tr>
                <th>{{ t('sellerInv.table.sku') }}</th>
                <th class="num">{{ t('sellerInv.table.today') }}</th>
                <th class="num">{{ t('sellerInv.table.yesterday') }}</th>
                <th class="num">{{ t('sellerInv.table.units7') }}</th>
                <th class="num">{{ t('sellerInv.table.growth') }}</th>
                <th class="num">{{ t('sellerInv.table.amount7') }}</th>
                <th class="num">{{ t('sellerInv.table.stock') }}</th>
                <th class="num">{{ t('sellerInv.table.daysLeft') }}</th>
                <th>{{ t('sellerInv.table.status') }}</th>
                <th class="num">{{ t('sellerInv.table.suggest') }}</th>
                <th>{{ t('sellerInv.table.actions') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="loading && !items.length"><td colspan="11" class="vg-table__empty"><LoaderCircle :size="18" class="vg-spin" /></td></tr>
              <tr v-else-if="!items.length"><td colspan="11" class="vg-table__empty">{{ t('sellerInv.table.empty') }}</td></tr>
              <tr v-else-if="!filteredItems.length"><td colspan="11" class="vg-table__empty">{{ t('sellerInv.table.noMatch') }}</td></tr>
              <tr v-for="item in shownItems" :key="item.key" class="si-row" @click="openDetail(item)">
                <td>
                  <div class="si-sku">
                    <span class="vg-thumb vg-thumb--sm si-thumb"><img v-if="item.image" :src="item.image" alt="" loading="lazy" /><ImageIcon v-else :size="14" /></span>
                    <span class="si-sku__text">
                      <strong>{{ item.mapped ? item.key : t('sellerInv.table.unmappedBadge') }}</strong>
                      <small class="vg-ellipsis" :title="item.name">{{ item.name }}</small>
                    </span>
                    <span v-if="item.tag !== 'none'" class="km-tag" :class="tagTone(item.tag)">{{ t(`sellerInv.tag.${item.tag}`) }}</span>
                  </div>
                </td>
                <td class="num">{{ fmt(item.unitsToday) }}</td>
                <td class="num">{{ fmt(item.unitsYesterday) }}</td>
                <td class="num"><strong>{{ fmt(item.units7) }}</strong></td>
                <td class="num">
                  <span v-if="item.units7 || item.unitsPrev7" class="si-growth" :class="{ up: (item.growth7 ?? 1) > 0, down: (item.growth7 ?? 0) < 0 }">
                    <ArrowUpRight v-if="(item.growth7 ?? 1) > 0" :size="12" /><ArrowDownRight v-else-if="(item.growth7 ?? 0) < 0" :size="12" />{{ fmtGrowth(item.growth7) }}
                  </span>
                  <span v-else class="vg-muted">—</span>
                </td>
                <td class="num">{{ fmtMoney(item.amount7) }}</td>
                <td class="num" :title="t(item.stockSource === 'ledger' ? 'sellerInv.table.stockLedger' : item.stockSource === 'platform' ? 'sellerInv.table.stockPlatform' : 'sellerInv.table.stockNone')">
                  <span :class="{ 'si-neg': (item.stock ?? 1) <= 0 }">{{ fmt(item.stock) }}</span>
                  <small v-if="item.stockSource === 'ledger'" class="si-book">{{ t('sellerInv.table.stockLedger') }}</small>
                  <small v-else-if="item.stockDiff" class="si-book is-diff" :title="diffText(item)" data-testid="si-stock-diff">{{ t('sellerInv.table.book', { n: fmt(item.bookStock) }) }}</small>
                </td>
                <td class="num"><span class="si-days"><span :class="{ 'si-neg': item.risk === 'out' || item.risk === 'urgent' }">{{ fmtDays(item.daysLeft) }}</span><span v-if="daysBar(item) != null" class="si-days__bar"><u :class="`is-${item.risk}`" :style="{ width: `${daysBar(item)}%` }" /></span></span></td>
                <td><span v-if="item.risk !== 'unknown'" class="km-tag" :class="riskTone(item.risk)">{{ t(`sellerInv.risk.${item.risk}`) }}</span><span v-else class="vg-muted">—</span></td>
                <td class="num"><strong v-if="item.suggestQty">{{ fmt(item.suggestQty) }}</strong><span v-else class="vg-muted">—</span></td>
                <td @click.stop>
                  <button v-if="item.mapped" type="button" class="vg-btn vg-btn--sm" @click="startMove(item.key)">{{ t('sellerInv.table.inbound') }}</button>
                  <button v-else type="button" class="vg-btn vg-btn--sm" @click="tab = 'mapping'">{{ t('sellerInv.todo.fixMapping') }}</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <KmPager v-model:page="page" v-model:page-size="pageSize" :total="filteredItems.length" :sizes="PAGE_SIZES" />
    </template>

    <!-- Daily matrix -->
    <template v-else-if="tab === 'daily'">
    <div class="km-filterrow">
      <div class="vg-seg vg-seg--sm">
        <button type="button" class="vg-seg__btn" :class="{ 'is-active': dailyMetric === 'units' }" @click="dailyMetric = 'units'">{{ t('sellerInv.daily.units') }}</button>
        <button type="button" class="vg-seg__btn" :class="{ 'is-active': dailyMetric === 'amount' }" @click="dailyMetric = 'amount'">{{ t('sellerInv.daily.amount') }}</button>
      </div>
      <div class="km-filterrow__right"><label class="vg-search"><Search :size="14" /><input v-model="keyword" class="vg-input vg-input--sm" :placeholder="t('sellerInv.filter.search')" /></label></div>
    </div>
    <section class="vg-card vg-card--flush" data-testid="si-daily">
      <div class="vg-table-wrap si-table-wrap">
        <table class="vg-table vg-table--compact si-matrix">
          <thead>
            <tr>
              <th class="si-sticky">{{ t('sellerInv.table.sku') }}</th>
              <th class="num">{{ t('sellerInv.table.total') }}</th>
              <th v-for="date in dates" :key="date" class="num">{{ shortDate(date) }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!filteredItems.length"><td :colspan="dates.length + 2" class="vg-table__empty">{{ t('sellerInv.table.empty') }}</td></tr>
            <tr v-for="item in shownItems" :key="item.key" class="si-row" @click="openDetail(item)">
              <td class="si-sticky"><strong>{{ item.mapped ? item.key : t('sellerInv.table.unmappedBadge') }}</strong> <small class="vg-muted vg-ellipsis si-matrix__name">{{ item.name }}</small></td>
              <td class="num"><strong>{{ dailyMetric === 'units' ? fmt(dates.reduce((s, d) => s + (dashboard?.matrix[item.key]?.[d]?.units || 0), 0)) : fmtMoney(dates.reduce((s, d) => s + (dashboard?.matrix[item.key]?.[d]?.amount || 0), 0)) }}</strong></td>
              <td v-for="date in dates" :key="date" class="num" :class="{ 'si-zero': !dashboard?.matrix[item.key]?.[date]?.units }">
                {{ dailyMetric === 'units' ? fmt(dashboard?.matrix[item.key]?.[date]?.units || 0) : fmtMoney(dashboard?.matrix[item.key]?.[date]?.amount || 0) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
    <KmFold :title="ut('k_lay_shops_how')" :icon="Info"><p class="si-small">{{ t('sellerInv.daily.hint') }}</p></KmFold>
    <KmPager v-model:page="page" v-model:page-size="pageSize" :total="filteredItems.length" :sizes="PAGE_SIZES" />
    </template>

    <!-- Stock -->
    <section v-else-if="tab === 'stock'" class="si-stock" data-testid="si-stock">
      <form v-if="can('sellerInventory.addMove')" class="vg-card si-move-form" @submit.prevent="saveMove">
        <h2 class="vg-section-title">{{ t('sellerInv.stock.addTitle') }}</h2>
        <div class="vg-seg vg-seg--sm si-kinds">
          <button v-for="kind in (['count', 'inbound', 'adjust'] as SiStockMoveKind[])" :key="kind" type="button" class="vg-seg__btn" :class="{ 'is-active': moveForm.kind === kind }" @click="moveForm.kind = kind">{{ t(`sellerInv.stock.kindShort.${kind}`) }}</button>
        </div>
        <p class="vg-muted si-small">{{ t(`sellerInv.stock.kinds.${moveForm.kind}`) }}</p>
        <label class="vg-field">
          <span class="vg-field__label">{{ t('sellerInv.stock.code') }}</span>
          <input v-model.trim="moveForm.code" class="vg-input" list="si-codes" autocomplete="off" data-testid="si-move-code" />
          <datalist id="si-codes"><option v-for="code in mappedCodes" :key="code" :value="code" /></datalist>
        </label>
        <label class="vg-field">
          <span class="vg-field__label">{{ t('sellerInv.stock.quantity') }}</span>
          <input v-model.number="moveForm.quantity" class="vg-input" type="number" step="1" data-testid="si-move-qty" />
          <span class="vg-field__hint">{{ t(`sellerInv.stock.quantityHint.${moveForm.kind}`) }}</span>
        </label>
        <div class="vg-form-grid">
          <label class="vg-field"><span class="vg-field__label">{{ t('sellerInv.stock.date') }}</span><input v-model="moveForm.date" class="vg-input" type="date" :max="dashboard?.today" /></label>
          <label class="vg-field"><span class="vg-field__label">{{ t('sellerInv.stock.unitCost') }}</span><input v-model.number="moveForm.unitCost" class="vg-input" type="number" min="0" step="any" /></label>
        </div>
        <label class="vg-field"><span class="vg-field__label">{{ t('sellerInv.stock.note') }}</span><input v-model.trim="moveForm.note" class="vg-input" maxlength="200" /></label>
        <button v-need="'business'" type="submit" class="vg-btn" :disabled="!moveForm.code || moveForm.quantity === null || (moveForm.quantity as unknown as string) === ''" data-testid="si-move-save">{{ t('sellerInv.stock.save') }}</button>
      </form>
      <div class="si-stock__side">
      <section class="vg-card vg-card--flush si-ledger">
        <div class="vg-card__head"><h2 class="vg-card__title">{{ t('sellerInv.stock.ledgerTitle') }}</h2></div>
        <div class="vg-table-wrap si-table-wrap">
          <table class="vg-table vg-table--compact">
            <thead><tr><th>{{ t('sellerInv.stock.date') }}</th><th>{{ t('sellerInv.stock.code') }}</th><th>{{ t('sellerInv.stock.kind') }}</th><th class="num">{{ t('sellerInv.stock.quantity') }}</th><th>{{ t('sellerInv.stock.note') }}</th><th></th></tr></thead>
            <tbody>
              <tr v-if="!moves.length"><td colspan="6" class="vg-table__empty">{{ t('sellerInv.stock.ledgerEmpty') }}</td></tr>
              <tr v-for="move in moves" :key="move.id">
                <td>{{ move.date }}</td>
                <td><strong>{{ move.code }}</strong></td>
                <td><span class="km-tag" :class="move.kind === 'count' ? 'info' : move.kind === 'inbound' ? 'success' : 'warning'">{{ t(`sellerInv.stock.kindShort.${move.kind}`) }}</span></td>
                <td class="num">{{ move.kind === 'inbound' ? '+' : move.kind === 'adjust' && move.quantity > 0 ? '+' : '' }}{{ fmt(move.quantity) }}</td>
                <td class="vg-muted">{{ move.note || '' }}<template v-if="move.unitCost"> · {{ fmtMoney(move.unitCost) }}</template></td>
                <td><button v-need="'business'" type="button" class="vg-icon-btn vg-icon-btn--sm vg-icon-btn--danger" :title="t('sellerInv.stock.remove')" @click="removeMove(move)"><Trash2 :size="13" /></button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <KmFold :title="ut('k_lay_shops_how')" :icon="Info"><p class="si-small">{{ t('sellerInv.stock.howItWorks') }}</p></KmFold>
      </div>
    </section>

    <!-- Mapping -->
    <template v-else-if="tab === 'mapping'">
    <KmStatusFilter :model-value="onlyUnmapped ? 'none' : 'all'" :items="mappingTabs" @update:model-value="onlyUnmapped = $event === 'none'">
      <button type="button" class="vg-btn vg-btn--sm" :disabled="!suggestionCount" @click="applySuggestions">{{ t('sellerInv.mapping.applyAll', { n: suggestionCount }) }}</button>
    </KmStatusFilter>
    <section class="vg-card vg-card--flush" data-testid="si-mapping">
      <div class="vg-table-wrap si-table-wrap">
        <table class="vg-table vg-table--compact">
          <thead><tr><th>{{ t('sellerInv.mapping.product') }}</th><th>{{ t('sellerInv.mapping.shop') }}</th><th>{{ t('sellerInv.mapping.sellerSku') }}</th><th>{{ t('sellerInv.mapping.code') }}</th><th>{{ t('sellerInv.mapping.suggestion') }}</th><th class="num">{{ t('sellerInv.mapping.units30') }}</th></tr></thead>
          <tbody>
            <tr v-if="!filteredMappings.length"><td colspan="6" class="vg-table__empty">{{ mappings.length ? ut('k_lay_shops_all_coded') : t('sellerInv.mapping.empty') }}</td></tr>
            <tr v-for="row in shownMappings" :key="row.skuKey">
              <td>
                <div class="si-sku">
                  <span class="vg-thumb vg-thumb--sm si-thumb"><img v-if="row.image" :src="row.image" alt="" loading="lazy" /><ImageIcon v-else :size="14" /></span>
                  <span class="si-sku__text"><strong class="vg-ellipsis" :title="row.productName">{{ row.productName }}</strong><small>{{ row.skuName || row.skuId }}</small></span>
                </div>
              </td>
              <td class="vg-muted">{{ row.shopName }}</td>
              <td>{{ row.sellerSku || '—' }}</td>
              <td><input v-model.trim="mappingDrafts[row.skuKey]" class="vg-input vg-input--sm si-code-input" :placeholder="row.sellerSku || t('sellerInv.mapping.placeholder')" @change="saveMapping(row)" /></td>
              <td>
                <button v-if="row.suggestion && !row.sellerSku && row.mappedCode !== row.suggestion" type="button" class="vg-btn vg-btn--sm" @click="saveMapping(row, row.suggestion)">{{ row.suggestion }} · {{ t('sellerInv.mapping.use') }}</button>
                <span v-else class="vg-muted">—</span>
              </td>
              <td class="num">{{ fmt(row.units30) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
    <KmFold :title="ut('k_lay_shops_how')" :icon="Info"><p class="si-small">{{ t('sellerInv.mapping.intro') }}</p></KmFold>
    <KmPager v-model:page="mappingPage" v-model:page-size="pageSize" :total="filteredMappings.length" :sizes="PAGE_SIZES" />
    </template>

    <!-- Settings -->
    <section v-else class="si-settings" data-testid="si-settings">
      <form class="vg-card" @submit.prevent="saveSettings">
        <h2 class="vg-section-title">{{ t('sellerInv.settings.title') }}</h2>
        <div class="vg-form-grid">
          <label class="vg-field"><span class="vg-field__label">{{ t('sellerInv.settings.leadDays') }}</span><input v-model.number="settingsForm.leadDays" class="vg-input" type="number" min="0" max="180" /><span class="vg-field__hint">{{ t('sellerInv.settings.leadDaysHint') }}</span></label>
          <label class="vg-field"><span class="vg-field__label">{{ t('sellerInv.settings.safetyDays') }}</span><input v-model.number="settingsForm.safetyDays" class="vg-input" type="number" min="0" max="180" /><span class="vg-field__hint">{{ t('sellerInv.settings.safetyDaysHint') }}</span></label>
          <label class="vg-field"><span class="vg-field__label">{{ t('sellerInv.settings.coverDays') }}</span><input v-model.number="settingsForm.coverDays" class="vg-input" type="number" min="1" max="365" /></label>
          <label class="vg-field"><span class="vg-field__label">{{ t('sellerInv.settings.historyDays') }}</span><input v-model.number="settingsForm.historyDays" class="vg-input" type="number" min="7" max="365" /></label>
          <label class="vg-field"><span class="vg-field__label">{{ t('sellerInv.settings.orderWindowDays') }}</span><input v-model.number="settingsForm.orderWindowDays" class="vg-input" type="number" min="1" max="60" /></label>
        </div>
        <button type="submit" class="vg-btn si-save">{{ t('sellerInv.settings.save') }}</button>
      </form>
      <section class="vg-card">
        <div class="si-shops-head">
          <h2 class="vg-section-title">{{ t('sellerInv.settings.shopsTitle') }}</h2>
          <button type="button" class="vg-btn vg-btn--sm" @click="router.push('/shops/accounts')">{{ ut('k_lay_shops_accounts') }}</button>
        </div>
        <p class="vg-muted si-small">{{ t('sellerInv.sharedLogin') }}</p>
        <ul class="vg-list">
          <li v-for="shop in allShops" :key="shop.shopKey" class="vg-list__item si-shop">
            <span class="vg-list__main">
              <span class="vg-list__title">{{ shop.name }} <span class="km-tag" :class="shop.state.lastSyncError ? 'danger' : shop.state.lastSyncAt ? 'success' : 'neutral'">{{ t(`sellerInv.settings.shopState.${shop.state.lastSyncError ? 'failed' : shop.state.lastSyncAt ? 'ok' : 'never'}`) }}</span></span>
              <span class="vg-list__sub">{{ shop.region }} · {{ t('sellerInv.lastSync', { time: fmtTime(shop.state.lastSyncAt) }) }}<template v-if="shop.state.skuCount"> · {{ t('sellerInv.settings.skuCount', { n: shop.state.skuCount }) }}</template></span>
            </span>
            <button type="button" class="vg-btn vg-btn--sm" :disabled="syncing" @click="sync(shop.shopKey)"><RefreshCcw :size="13" />{{ t('sellerInv.sync') }}</button>
            <KmMenu v-if="isOwner()" sm>
              <button type="button" @click="openCookieDialog(shop)"><Cookie :size="14" />{{ t('sellerInv.updateCookie') }}</button>
              <button type="button" @click="openSellerCenter(shop.shopKey)"><ExternalLink :size="14" />{{ t('sellerInv.openSellerCenter') }}</button>
            </KmMenu>
          </li>
        </ul>
      </section>
      <KmFold class="si-settings__how" :title="ut('k_lay_shops_how')" :icon="Info"><p class="si-small">{{ t('sellerInv.settings.formula') }}</p><p class="si-small">{{ t('sellerInv.settings.tagRule') }}</p></KmFold>
    </section>

    <!-- Detail -->
    <div v-if="detail" class="vg-backdrop" @click.self="detailKey = ''">
      <section class="vg-dialog vg-dialog--wide si-detail" data-testid="si-detail">
        <header class="vg-dialog__head">
          <span class="vg-thumb si-thumb"><img v-if="detail.image" :src="detail.image" alt="" /><ImageIcon v-else :size="16" /></span>
          <div class="si-detail__title">
            <h2 class="vg-dialog__title">{{ t('sellerInv.detail.title', { code: detail.mapped ? detail.key : t('sellerInv.table.unmappedBadge') }) }}</h2>
            <small class="vg-muted vg-ellipsis">{{ detail.name }}</small>
          </div>
          <button type="button" class="vg-icon-btn" @click="detailKey = ''"><X :size="16" /></button>
        </header>
        <div class="vg-dialog__body si-detail__body">
          <div class="si-detail__stats">
            <div><span>{{ t('sellerInv.table.stock') }}</span><strong>{{ fmt(detail.stock) }}</strong><small class="vg-muted">{{ t(detail.stockSource === 'ledger' ? 'sellerInv.table.stockLedger' : detail.stockSource === 'platform' ? 'sellerInv.table.stockPlatform' : 'sellerInv.table.stockNone') }}</small><small v-if="detail.stockSource === 'platform' && detail.bookStock !== undefined" class="si-book" :class="{ 'is-diff': detail.stockDiff }">{{ detail.stockDiff ? diffText(detail) : t('sellerInv.table.bookSame') }}</small></div>
            <div><span>{{ t('sellerInv.table.daysLeft') }}</span><strong>{{ fmtDays(detail.daysLeft) }}</strong><small><span v-if="detail.risk !== 'unknown'" class="km-tag" :class="riskTone(detail.risk)">{{ t(`sellerInv.risk.${detail.risk}`) }}</span></small></div>
            <div><span>{{ t('sellerInv.detail.avgDaily') }}</span><strong>{{ fmt(detail.avgDaily, 1) }}</strong><small class="vg-muted">{{ t('sellerInv.detail.reorderPoint') }} {{ fmt(detail.reorderPoint) }}</small></div>
            <div><span>{{ t('sellerInv.table.suggest') }}</span><strong>{{ detail.suggestQty ? fmt(detail.suggestQty) : '—' }}</strong></div>
            <div><span>{{ t('sellerInv.detail.units30') }}</span><strong>{{ fmt(detail.units30) }}</strong><small class="vg-muted">{{ t('sellerInv.table.growth') }} {{ fmtGrowth(detail.growth7) }}</small></div>
            <div><span>{{ t('sellerInv.detail.amount30') }}</span><strong>{{ fmtMoney(detail.amount30) }}</strong></div>
          </div>

          <h3 class="vg-section-title">{{ t('sellerInv.detail.chart') }}</h3>
          <div class="si-chart" role="img" :aria-label="t('sellerInv.detail.chart')">
            <div v-for="point in detailSeries" :key="point.date" class="si-chart__col" :title="`${point.date}: ${point.units}`">
              <span class="si-chart__bar" :style="{ height: `${Math.max(point.units ? 3 : 0, (point.units / detailMax) * 100)}%` }"></span>
            </div>
          </div>
          <div class="si-chart__axis vg-muted"><span>{{ detailSeries[0]?.date }}</span><span>{{ detailSeries[detailSeries.length - 1]?.date }}</span></div>

          <template v-if="detail.shops.length > 1">
            <h3 class="vg-section-title">{{ t('sellerInv.detail.byShop') }}</h3>
            <ul class="si-shops">
              <li v-for="row in detail.shops" :key="row.shopKey"><span>{{ shopName(row.shopKey) }}</span><strong>{{ fmt(row.units7) }}</strong></li>
            </ul>
          </template>

          <template v-if="detail.mapped">
            <h3 class="vg-section-title">{{ t('sellerInv.detail.ownRules') }}</h3>
            <form class="vg-form-grid vg-form-grid--3 si-rules" @submit.prevent="saveDetailRules">
              <label class="vg-field"><span class="vg-field__label">{{ t('sellerInv.detail.name') }}</span><input v-model.trim="detailRules.name" class="vg-input vg-input--sm" :placeholder="detail.name" /></label>
              <label class="vg-field"><span class="vg-field__label">{{ t('sellerInv.settings.leadDays') }}</span><input v-model.number="detailRules.leadDays" class="vg-input vg-input--sm" type="number" min="0" :placeholder="`${t('sellerInv.detail.useDefault')} (${settingsForm.leadDays})`" /></label>
              <label class="vg-field"><span class="vg-field__label">{{ t('sellerInv.settings.safetyDays') }}</span><input v-model.number="detailRules.safetyDays" class="vg-input vg-input--sm" type="number" min="0" :placeholder="`${t('sellerInv.detail.useDefault')} (${settingsForm.safetyDays})`" /></label>
              <label class="vg-field"><span class="vg-field__label">{{ t('sellerInv.detail.cost') }}</span><input v-model.number="detailRules.cost" class="vg-input vg-input--sm" type="number" min="0" step="any" :placeholder="t('sellerInv.detail.costPlaceholder')" data-testid="si-detail-cost" /><span class="vg-field__hint">{{ t('sellerInv.detail.costShared') }}</span></label>
              <button v-need="['business','seeProfit']" type="submit" class="vg-btn vg-btn--sm">{{ t('sellerInv.detail.saveRules') }}</button>
            </form>

            <h3 class="vg-section-title">{{ t('sellerInv.detail.moves') }}</h3>
            <p v-if="!detailMoves.length" class="vg-muted si-small">{{ t('sellerInv.stock.ledgerEmpty') }}</p>
            <ul v-else class="si-shops">
              <li v-for="move in detailMoves.slice(0, 8)" :key="move.id"><span>{{ move.date }} · {{ t(`sellerInv.stock.kindShort.${move.kind}`) }}</span><strong>{{ move.kind === 'inbound' ? '+' : '' }}{{ fmt(move.quantity) }}</strong></li>
            </ul>
          </template>
          <p v-else class="vg-notice vg-notice--warning si-small">{{ t('sellerInv.detail.needCode') }}</p>
        </div>
        <footer class="vg-dialog__foot">
          <span></span>
          <div class="vg-dialog__foot-actions">
            <button v-if="detail.mapped && canEditGoods && detail.stockSource === 'platform'" type="button" class="vg-btn" :title="t('sellerInv.table.editPlatformHint')" @click="openGoods(detail.key)">{{ t('sellerInv.table.editPlatform') }}</button>
            <button v-if="detail.mapped" type="button" class="vg-btn vg-btn--primary" @click="startMove(detail.key)"><PackagePlus :size="14" />{{ t('sellerInv.detail.addInbound') }}</button>
            <button v-else type="button" class="vg-btn vg-btn--primary" @click="detailKey = ''; tab = 'mapping'">{{ t('sellerInv.todo.fixMapping') }}</button>
          </div>
        </footer>
      </section>
    </div>
    <ChCookieDialog :open="cookieDialog.open" :shop="cookieDialog.shop" @close="cookieDialog = { open: false, shop: null }" @imported="onCookieImported" />
  </main>
</template>

<style scoped>
.si-page { display: flex; flex-direction: column; gap: 14px; }
.si-sync-status { display: inline-flex; align-items: center; gap: 6px; min-width: 0; max-width: 420px; font-size: 13px; }
.si-notice { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.si-notice > span { flex: 1; min-width: 200px; }
.si-pre > span { white-space: pre-line; }
.si-stats { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.si-stat__line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 8px; }
.si-stat__line small { font-size: 12px; }
.si-stat-btn { text-align: left; cursor: pointer; font: inherit; color: inherit; }
.si-stat-btn:hover { background: var(--km-hover); }
.si-head { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 16px; min-height: 56px; padding: 10px 16px; }
.si-head .vg-card__title { margin: 0; }
.si-head .vg-search { width: 240px; }
.si-todo__row { cursor: pointer; }
.si-todo__row:hover { background: var(--km-hover); }
.si-todo__text { display: flex; flex-direction: column; min-width: 0; max-width: 60%; color: var(--km-text); font-size: 14px; }
.si-todo__text strong { font-weight: 600; }
.si-todo__text small { color: var(--km-muted); font-size: 12px; }
.si-todo__qty { flex: 1; color: var(--km-muted); font-size: 13px; text-align: right; white-space: nowrap; }
.si-todo__more { display: flex; align-items: center; justify-content: center; gap: 4px; width: 100%; padding: 10px; border-top: 1px solid var(--km-line); font-size: 13px; }
.si-notice__toggle { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
.si-flip { transform: rotate(180deg); }
.si-days { display: inline-flex; align-items: center; justify-content: flex-end; gap: 8px; }
.si-days__bar { width: 48px; height: 4px; border-radius: 3px; background: var(--km-raised); overflow: hidden; }
.si-days__bar u { display: block; height: 100%; background: var(--km-brand); }
.si-days__bar u.is-out, .si-days__bar u.is-urgent { background: var(--km-danger); }
.si-days__bar u.is-reorder { background: var(--km-warning); }
.si-days__bar u.is-overstock { background: var(--km-info); }
.si-table-card { scroll-margin-top: 12px; }
.vg-card--flush > .si-table-wrap { border: 0; border-top: 1px solid var(--km-line); border-radius: 0; }
/* 窄窗口要横向滚动：操作列钉在右边，不用拉到头 */
.si-table--main :is(th, td):last-child { position: sticky; right: 0; background: var(--km-panel); box-shadow: -1px 0 0 var(--km-line); }
.si-table .num, .si-matrix .num, .vg-table .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.si-row { cursor: pointer; }
.si-row:hover td { background: color-mix(in srgb, var(--km-brand) 5%, transparent); }
.si-sku { display: flex; align-items: center; gap: 8px; min-width: 220px; max-width: 360px; }
.si-sku__text { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.si-sku__text small { color: var(--km-muted); font-size: 12px; }
.si-thumb { overflow: hidden; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
.si-thumb img { width: 100%; height: 100%; object-fit: cover; }
.si-growth { display: inline-flex; align-items: center; gap: 2px; font-weight: 600; }
.si-growth.up { color: var(--km-success); }
.si-growth.down { color: var(--km-danger); }
.si-neg { color: var(--km-danger); font-weight: 700; }
.si-book { display: block; color: var(--km-muted); font-size: 12px; }
.si-book.is-diff { color: var(--km-warning); }
.si-scope { margin: -6px 0 0; font-size: 12px; }
.si-sticky { position: sticky; left: 0; z-index: 2; background: var(--km-panel); min-width: 200px; max-width: 280px; }
thead .si-sticky { z-index: 3; background: var(--km-raised); }
.si-matrix__name { display: block; max-width: 240px; font-size: 12px; }
.si-zero { color: var(--km-muted); opacity: 0.45; }
.si-stock { display: grid; grid-template-columns: minmax(280px, 360px) minmax(0, 1fr); gap: 14px; align-items: start; }
.si-stock__side { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.si-ledger .vg-card__head { padding-bottom: 12px; margin: 0; }
.si-move-form { display: flex; flex-direction: column; gap: 10px; }
.si-kinds { align-self: flex-start; }
.si-small { margin: 0; color: var(--km-body); font-size: 13px; line-height: 1.6; }
.si-small + .si-small { margin-top: 8px; }
.si-code-input { width: 150px; }
.si-settings { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; align-items: start; }
.si-settings__how { grid-column: 1 / -1; }
.si-save { align-self: flex-start; }
.si-settings form { display: flex; flex-direction: column; gap: 12px; }
.si-shop { display: flex; align-items: center; gap: 8px; }
.si-shops-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.si-detail { max-height: 88vh; display: flex; flex-direction: column; }
.si-detail__title { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.si-detail__body { overflow: auto; display: flex; flex-direction: column; gap: 12px; }
.si-detail__stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.si-detail__stats > div { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border: 1px solid var(--km-line); border-radius: 8px; }
.si-detail__stats span { font-size: 12px; color: var(--km-muted); }
.si-detail__stats strong { font-size: 20px; font-variant-numeric: tabular-nums; }
.si-chart { display: flex; align-items: flex-end; gap: 2px; height: 120px; padding: 6px 0; border-bottom: 1px solid var(--km-line); }
.si-chart__col { flex: 1; height: 100%; display: flex; align-items: flex-end; }
.si-chart__bar { width: 100%; background: var(--km-brand); border-radius: 2px 2px 0 0; min-height: 0; }
.si-chart__col:hover .si-chart__bar { background: color-mix(in srgb, var(--km-brand) 70%, var(--km-text)); }
.si-chart__axis { display: flex; justify-content: space-between; font-size: 12px; }
.si-shops { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.si-shops li { display: flex; justify-content: space-between; font-size: 13px; padding: 4px 0; border-bottom: 1px dashed var(--km-line); }
.si-rules { align-items: end; }
@media (max-width: 1100px) {
  .si-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 960px) {
  .si-stock, .si-settings { grid-template-columns: 1fr; }
  .si-detail__stats { grid-template-columns: repeat(2, 1fr); }
}
</style>
