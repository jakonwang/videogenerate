<script setup lang="ts">
import { savedShop, rememberShop } from '@/lib/currentShop'
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { isOwner, can } from '@/lib/teamAccess'
import { recallPage, rememberPage, usePageLoader } from '@/lib/pageCache'
import { AlertCircle, AlertTriangle, CheckCircle2, Info, RefreshCw, Settings2 } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import KmTabs from '@/ui/components/km/KmTabs.vue'
import { ut } from '@/lib/uiText'
import type {
  CreatorHubContact,
  CreatorHubMessageTemplate,
  CreatorHubCreatorDetail,
  CreatorHubCrmRow,
  CreatorHubDiscoverQuery,
  CreatorHubPoolRow,
  CreatorHubFulfillmentReport,
  CreatorHubOverview,
  CreatorHubProductCost,
  CreatorHubSample,
  CreatorHubSettings,
  CreatorHubShop,
  CreatorHubSyncProgress,
  CreatorHubVideo,
} from '../../../../shared/creatorHub'
import { CREATOR_HUB_DEFAULT_SETTINGS } from '../../../../shared/creatorHub'
import { regionOffset, type OutreachKind, type OutreachMark, type OutreachTaskRow } from '../../../../shared/creatorOutreach'
import { todayItems, type CreatorTodayShop } from '../../../../shared/creatorToday'
import ChEffectNav from './creator-hub/ChEffectNav.vue'
import ChFunnelCard from './creator-hub/ChFunnelCard.vue'
import ChInviteDialog from './creator-hub/ChInviteDialog.vue'
import ChMoneySection from './creator-hub/ChMoneySection.vue'
import ChMultiSendDialog from './creator-hub/ChMultiSendDialog.vue'
import ChOutreachPanel from './creator-hub/ChOutreachPanel.vue'
import type { InboxTarget } from './creator-hub/inboxTarget'
import ChActionDialog from './creator-hub/ChActionDialog.vue'
import ChCookieDialog from './creator-hub/ChCookieDialog.vue'
import ChCreatorDetailDialog from './creator-hub/ChCreatorDetailDialog.vue'
import ChLedgerPanel from './creator-hub/ChLedgerPanel.vue'
import ChFindPanel from './creator-hub/ChFindPanel.vue'
import ChOrdersPanel from './creator-hub/ChOrdersPanel.vue'
import ChDataTime from './creator-hub/ChDataTime.vue'
import { dataTimeOf, TAB_STAGES } from './creator-hub/dataTime'
import ChProfileDialog from './creator-hub/ChProfileDialog.vue'
import ChRepeatDialog from './creator-hub/ChRepeatDialog.vue'
import ChSamplesPanel from './creator-hub/ChSamplesPanel.vue'
import ChSettingsDialog from './creator-hub/ChSettingsDialog.vue'
import ChTodayPanel from './creator-hub/ChTodayPanel.vue'
import ChVideosPanel from './creator-hub/ChVideosPanel.vue'
import ChZaloDialog from './creator-hub/ChZaloDialog.vue'
import { parseRows, warmTableFonts } from './creator-hub/creatorHubRows'
import { creatorHubError, formatDateTime, joinNames, loadMoneyRates, type CreatorDetailTarget, type DetailSavePayload, type ProfileSaved } from './creator-hub/creatorHubFormat'
import './creator-hub/creator-hub.css'
import './creator-hub/creator-outreach.css'
import './creator-hub/creator-ledger.css'
import './creator-hub/creator-today.css'
import { sparkMessageFor, sparkVideoLabel, type LedgerRow } from '../../../../shared/creatorLedger'

/** overview 就是「今天」；effect 是「达人与效果」，里面再分四页 */
type Tab = 'overview' | 'discover' | 'outreach' | 'samples' | 'effect'
type Effect = 'creators' | 'money' | 'videos' | 'orders'
type SamplePreset = { sub?: 'fulfillment' | 'costs'; stage?: string; fulfillment?: string; token: number; /** 只看这位达人 */ who?: string } | null
const TABS: Tab[] = ['overview', 'discover', 'outreach', 'samples', 'effect']
const ALL = 'all'
const TAB_KEY = 'creatorHub.tab'

const { t, locale } = useI18n()
const api = window.api.tiktokCreatorHub

function readStored(key: string, fallback: string) {
  try { return localStorage.getItem(key) || fallback } catch { return fallback }
}
function store(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* storage unavailable */ }
}

const route = useRoute()
const router = useRouter()
const tab = ref<Tab>('overview')
const canLedger = can('tiktokCreatorHub.ledgerList')
const canMoney = can('tiktokCreatorHub.creatorMoney')
const EFFECTS = (['creators', 'money', 'videos', 'orders'] as Effect[]).filter((key) => (key === 'creators' ? canLedger : key !== 'money' || canMoney))
const effect = ref<Effect>(EFFECTS[0])
const settingsOpen = ref(false)
// 选好的店和库存补货、店铺商品共用，换页时跟着走
const currentShop = ref(savedShop() || ALL)
const shops = ref<CreatorHubShop[]>(recallPage<CreatorHubShop[]>('creator:shops') || [])
// 几千行的表都是整张换，不用逐行盯着变化（盯着会让筛选、排序慢很多）
const samples = shallowRef<CreatorHubSample[]>([])
const costs = shallowRef<CreatorHubProductCost[]>([])
const report = ref<CreatorHubFulfillmentReport | null>(null)
const overview = ref<CreatorHubOverview | null>(null)
const videos = shallowRef<Array<CreatorHubVideo & { sampleId?: string }>>([])
/** 加一次，联盟订单页就重读一次（同步完、点刷新、改了统计天数） */
const ordersToken = ref(0)
const settings = ref<CreatorHubSettings>({ ...CREATOR_HUB_DEFAULT_SETTINGS })
const progress = ref<Record<string, CreatorHubSyncProgress | null>>({})
const busy = ref<Record<string, string>>({})
const loading = ref(true)
const pageEl = ref<HTMLElement | null>(null)
let stopFontWarm: (() => void) | undefined
const savingSettings = ref(false)
const savingCost = ref('')
const samplePreset = ref<SamplePreset>(null)
/** 履约率、样品成本并进了寄样，视频、达人库、订单并进了「达人与效果」，店铺收进了设置：以前的链接、上次停留的位置都要落对地方 */
function openTab(value: string) {
  if (value === 'shops') settingsOpen.value = true
  else if (value === 'fulfillment' || value === 'costs') { samplePreset.value = { sub: value, token: Date.now() }; tab.value = 'samples' }
  else if (EFFECTS.includes(value as Effect)) { effect.value = value as Effect; tab.value = 'effect' }
  else if (TABS.includes(value as Tab)) tab.value = value as Tab
}
const storedTab = readStored(TAB_KEY, 'overview')
// 上次停在「店铺」的不用一进来就弹设置
if (storedTab !== 'shops') openTab(storedTab)
const cookieDialog = ref<{ open: boolean; shop: CreatorHubShop | null }>({ open: false, shop: null })
const profileRow = ref<CreatorHubCrmRow | null>(null)
const profileBusy = ref(false)
const poolRows = shallowRef<CreatorHubPoolRow[]>([])
/** 达人库整张表只在打开「达人库」时才读；平时只要人数和标签 */
const poolTotal = ref(0)
const poolTags = ref<string[]>([])
const findSource = ref(readStored('creatorHub.findSource', 'market'))
const searching = ref(false)
const detailTarget = ref<CreatorDetailTarget | null>(null)
const detail = ref<CreatorHubCreatorDetail | null>(null)
const detailLoading = ref(false)
const detailBusy = ref(false)
const fetchingContacts = ref(false)
const templates = ref<CreatorHubMessageTemplate[]>([])
const zaloTarget = ref<(CreatorDetailTarget & { followers?: number }) | null>(null)
const zaloContact = ref<CreatorHubContact | undefined>(undefined)
const zaloBusy = ref(false)
const toast = ref<{ id: number; text: string; tone: 'info' | 'success' | 'error'; go?: { label: string; run: () => void } } | null>(null)
let toastTimer: ReturnType<typeof setTimeout> | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
const marks = shallowRef<Record<string, OutreachMark>>({})
const outreachDialog = ref<{ kind: OutreachKind; shop: CreatorHubShop; rows: CreatorHubPoolRow[]; preset?: string; videoNames?: Record<string, string>; spark?: Array<{ videoId: string; creatorId: string }> } | null>(null)
/** 选的人分在几家店：一次确认、按店各发各的 */
const multiDialog = ref<{ kind: OutreachKind; rows: CreatorHubPoolRow[] } | null>(null)
/** 给老达人发新品 */
const repeatOpen = ref(false)
const sparkTick = ref(0)
const outreachTick = ref(0)
/** 刚在详情里存过谁的资料：达人广场跟着更新 */
const profileSaved = ref<ProfileSaved | null>(null)
let stopOutreachEvents: (() => void) | null = null
let stopInboxEvents: (() => void) | null = null
/* 今天要办的事：标签上的数和「今天」那一页用同一份 */
const todayRows = shallowRef<CreatorTodayShop[] | null>(null)
const todayFailed = ref('')
let todaySeq = 0
let todayShop: string | undefined
async function loadToday() {
  const mine = ++todaySeq
  const shopId = shopFilter.value
  // 换了店：上一个店的清单不能留着，也不能显示成「办完了」
  if (todayShop !== (shopId || '')) { todayRows.value = null; todayShop = shopId || '' }
  try {
    const rows = await api.outreachToday(shopId)
    if (mine === todaySeq) { todayRows.value = rows; todayFailed.value = '' }
  } catch (error) { if (mine === todaySeq) todayFailed.value = creatorHubError(error, t) || t('creatorHub.common.loadFailed') }
}
/* 从提醒、「今天」跳到某个对话 / 某个任务（提醒本身在 components/CreatorReplyToast.vue） */
const inboxTarget = shallowRef<InboxTarget | null>(null)
const taskTarget = ref('')
function goInbox(shopId?: string, conversationId?: string, filter?: InboxTarget['filter']) {
  if (shopId && currentShop.value !== ALL && currentShop.value !== shopId) currentShop.value = shopId
  inboxTarget.value = { shopId, conversationId, filter }
  tab.value = 'outreach'
}
function goTask(shopId: string, taskId: string) {
  if (currentShop.value !== ALL && currentShop.value !== shopId) currentShop.value = shopId
  taskTarget.value = taskId
  tab.value = 'outreach'
}
let tickTimer: ReturnType<typeof setTimeout> | null = null
let inboxTimer: ReturnType<typeof setTimeout> | null = null

const tabs = computed(() => [
  { key: 'overview', label: t('creatorHub.tabs.today'), count: todayRows.value ? todayItems(todayRows.value).length || '' : '' },
  { key: 'discover', label: t('creatorHub.tabs.find') },
  { key: 'outreach', label: t('creatorHub.outreach.tab') },
  { key: 'samples', label: t('creatorHub.tabs.sampling') },
  { key: 'effect', label: t('creatorHub.tabs.effect') },
].map((item) => ({ ...item, testid: `creator-hub-tab-${item.key}` })))
const shopFilter = computed(() => (currentShop.value === ALL ? undefined : currentShop.value))
const selectedShop = computed(() => shops.value.find((item) => item.id === currentShop.value) || null)
/** 「数据到几点」：现在看的是哪几家店、这一页靠哪几项 */
const scopeShops = computed(() => (selectedShop.value ? [selectedShop.value] : shops.value))
const dataStages = computed(() => TAB_STAGES[tab.value === 'effect' ? effect.value : tab.value])
const scopeRunning = computed(() => scopeShops.value.some((shop) => progress.value[shop.id]?.status === 'running'))
const expiredShops = computed(() => scopeShops.value.filter((shop) => shop.loginState === 'expired'))
/** 登录过期的店已经在下面那条说了，右上角不再重复；「今天」没有那条，照旧都算 */
const timeShops = computed(() => (tab.value === 'overview' ? scopeShops.value : scopeShops.value.filter((shop) => shop.loginState !== 'expired')))
const expiredAt = computed(() => (dataStages.value ? dataTimeOf(expiredShops.value, dataStages.value, Date.now()).at : undefined))
/** 登录过期的同步不了：打开设置去更新登录 */
function syncStale(ids: string[]) {
  const list = shops.value.filter((shop) => ids.includes(shop.id))
  const ready = list.filter((shop) => shop.loginState !== 'expired' && !busy.value[shop.id])
  if (ready.length) ready.forEach(syncShop)
  else if (list.some((shop) => shop.loginState === 'expired')) settingsOpen.value = true
}
const showShopColumn = computed(() => currentShop.value === ALL && shops.value.length > 1)
const anyRunning = computed(() => Object.values(progress.value).some((item) => item?.status === 'running'))
const knownTags = computed(() => [...poolTags.value].sort())

function notify(text: string, tone: 'info' | 'success' | 'error' = 'info', go?: { label: string; run: () => void }) {
  toast.value = { id: Date.now(), text, tone, go }
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = null }, go ? 9000 : 3600)
}
function fail(error: unknown) {
  const text = creatorHubError(error, t)
  if (text) notify(text, 'error')
}

async function loadShops() {
  shops.value = await api.listShops()
  rememberPage('creator:shops', shops.value.map((item) => ({ ...item })))
  void loadMoneyRates(shops.value)
  if (currentShop.value !== ALL && !shops.value.some((item) => item.id === currentShop.value)) currentShop.value = ALL
}
/** Sample-based data is small and shared by several tabs; the heavier lists load with their tab. */
const dataLoader = usePageLoader()
const tabLoaders = { overview: usePageLoader(), pool: usePageLoader(), summary: usePageLoader(), videos: usePageLoader() }
type Block = keyof typeof tabLoaders
/** 每一块现在屏幕上是哪个店的内容 */
const shown = reactive<Partial<Record<Block, string>>>({})
const keyOf = (name: Block) => `creator:${name}:${shopFilter.value || ''}`
/** 先出上次的内容再更新；换到没看过的店时先清掉上一个店的，别让人看串 */
async function loadBlock<T>(name: Block, fetch: () => Promise<T>, apply: (value: T) => void, reset: () => void) {
  const key = keyOf(name)
  if (shown[name] && shown[name] !== key && recallPage(key) === undefined) { reset(); shown[name] = '' }
  await tabLoaders[name].run(key, fetch, (value) => { apply(value); shown[name] = key })
}
/** 达人库有几千人：没变过就不再整张读 */
const poolStamps = new Map<string, string>()
const loadPool = async () => {
  const shopId = shopFilter.value
  const key = keyOf('pool')
  const { stamp } = await api.poolSummary(shopId).catch(() => ({ stamp: undefined }))
  if (key !== keyOf('pool')) return
  const kept = stamp && poolStamps.get(key) === stamp ? recallPage<CreatorHubPoolRow[]>(key) : undefined
  if (!kept) poolStamps.delete(key)
  await loadBlock('pool', async () => kept || parseRows<CreatorHubPoolRow>(await api.poolRowsText(shopId)), (rows) => { poolRows.value = rows; poolTotal.value = rows.length }, () => { poolRows.value = [] })
  if (stamp) poolStamps.set(key, stamp)
}
const loadPoolSummary = () => {
  const shopId = shopFilter.value
  return loadBlock('summary', () => api.poolSummary(shopId), (value) => { poolTotal.value = value.total; poolTags.value = value.tags }, () => undefined)
}
/** 收藏、删除、放进名单后只改这几行，不整张重读 */
function patchPool(change: (rows: CreatorHubPoolRow[]) => CreatorHubPoolRow[]) {
  // 正在读的那份可能是改之前的：再读一遍
  if (tabLoaders.pool.loading.value) { void loadPool().catch(fail); return }
  if (shown.pool !== keyOf('pool')) return
  poolRows.value = change(poolRows.value)
  poolTotal.value = poolRows.value.length
  rememberPage(keyOf('pool'), poolRows.value)
}
function onPoolLists(ids: string[], listId: string, member: boolean) {
  const hit = new Set(ids)
  patchPool((rows) => rows.map((row) => (!hit.has(row.id) ? row : { ...row, lists: member ? [...new Set([...(row.lists || []), listId])] : (row.lists || []).filter((id) => id !== listId) })))
}
async function loadData() {
  ordersToken.value += 1
  // 样品、成本、履约这三份只有寄样页用：不在寄样页就先不读，切过去时再读
  baseShop = null
  const rest = tab.value === 'samples' ? undefined : api.getSettings().then((value) => { settings.value = value })
  await Promise.all([rest, loadToday(), loadTab(tab.value), tab.value === 'discover' ? undefined : loadPoolSummary()])
}
/** 寄样用的样品、成本、履约已经是哪家店的；null 是要重读 */
let baseShop: string | null = null
let baseShown = ''
async function loadBase() {
  const shopId = shopFilter.value
  if (baseShop === (shopId || '')) return
  // 换了店：先别拿上一家的数充数
  if (baseShown !== (shopId || '')) { samples.value = []; costs.value = []; report.value = null }
  baseShown = shopId || ''
  baseShop = shopId || ''
  await dataLoader.run(`creator:base:${shopId || ''}`, () => Promise.all([api.listSamples(shopId), api.listCosts(shopId), api.getFulfillment(shopId)]), ([sampleRows, costRows, fulfillment]) => {
    samples.value = sampleRows
    costs.value = costRows
    report.value = fulfillment
    settings.value = fulfillment.settings
  }).catch((error) => { baseShop = null; throw error })
}
async function loadTab(value: Tab) {
  const shopId = shopFilter.value
  const page = value === 'effect' ? effect.value : value
  if (page === 'overview' || page === 'money') await loadBlock('overview', () => api.getOverview(shopId), (result) => { overview.value = result }, () => { overview.value = null })
  else if (page === 'samples') await loadBase()
  else if (page === 'discover') await Promise.all([loadPoolSummary(), loadMarks(), findSource.value === 'library' ? loadPool() : undefined])
  else if (page === 'videos') await loadBlock('videos', async () => parseRows<(typeof videos.value)[number]>(await api.listVideosText(shopId)), (rows) => { videos.value = rows }, () => { videos.value = [] })
}
async function refreshAll() {
  try {
    await loadShops()
    await loadData()
  } catch (error) {
    fail(error)
  } finally {
    loading.value = false
  }
}

watch(currentShop, (value) => { rememberShop(value); void loadData().catch(fail) })
watch(findSource, (value) => { if (value === 'library' && tab.value === 'discover') void loadPool().catch(fail) })
watch([tab, effect], ([value, page]) => {
  store(TAB_KEY, value === 'effect' ? page : value)
  void loadTab(value).catch(fail)
  if (detailTarget.value && !detailPanel.value?.isDirty()) closeDetail()
  if (value === 'overview') void loadToday()
})
// 别的页面带着 ?tab= 跳过来；用完就去掉，下次点同一个链接还管用
const ownPath = route.path
watch(() => [route.query.tab, route.query.shop], () => {
  // 正要离开（去的那页也可能带 ?shop=）：别改人家的地址
  if (route.path !== ownPath) return
  const text = (key: string) => (typeof route.query[key] === 'string' ? (route.query[key] as string) : undefined)
  const value = text('tab')
  const shop = text('shop')
  if (!value && !shop) return
  if (value === 'inbox') goInbox(shop, text('chat'), text('view') === 'unreply' ? 'unreply' : undefined)
  else {
    if (shop) currentShop.value = shop
    // 寄样直接落到要办的那一栏：?tab=samples 是待审，&view=ship 是到期没发视频的
    if (value === 'samples') { samplePreset.value = { stage: text('view') === 'ship' ? 'overdue' : 'pending_review', token: Date.now() }; tab.value = 'samples' }
    else if (value) openTab(value)
  }
  void router.replace({ query: { ...route.query, tab: undefined, shop: undefined, chat: undefined, view: undefined } })
}, { immediate: true })

async function pollProgress() {
  const ids = shops.value.map((item) => item.id)
  const entries = await Promise.all(ids.map(async (id) => [id, await api.getSyncProgress(id)] as const))
  const wasRunning = anyRunning.value
  progress.value = Object.fromEntries(entries)
  if (!wasRunning || anyRunning.value) return false
  sparkTick.value += 1
  await Promise.all([refreshAll(), ledgerPanel.value?.load()])
  return true
}

async function withBusy(shop: CreatorHubShop, kind: string, task: () => Promise<void>) {
  busy.value = { ...busy.value, [shop.id]: kind }
  try { await task() } catch (error) { fail(error) } finally {
    const next = { ...busy.value }
    delete next[shop.id]
    busy.value = next
  }
}

function syncShop(shop: CreatorHubShop) {
  progress.value = { ...progress.value, [shop.id]: { shopId: shop.id, pages: 0, rows: 0, status: 'running' } }
  void withBusy(shop, 'sync', async () => {
    try {
      const job = await api.syncShop({ id: shop.id })
      const rows = job.stageRows || {}
      const failed = Object.keys(job.stageErrors || {})
      // 数据太多没读全、明显读少了没覆盖：说清楚原因和怎么办，不是「失败、稍后重试」
      const cut = Object.values(job.stageErrors || {}).find((item) => /SYNC_(TRUNCATED|SHORT)/.test(String(item)))
      notify(
        failed.length
          ? t('creatorHub.messages.syncedPartly', { name: shop.name, stages: failed.map((stage) => t(`creatorHub.sync.stage.${stage}`)).join(', ') }) + (cut ? ` ${creatorHubError(cut, t)}` : '')
          : t('creatorHub.messages.syncedAll', { name: shop.name, samples: rows.samples || 0, creators: rows.creators || 0, videos: rows.videos || 0, orders: rows.orders || 0 }),
        failed.length ? 'error' : 'success',
      )
    } finally {
      // 全部同步完时 pollProgress 会刷新一次；还有别的店在同步，就先把这个店的更新出来
      if (!(await pollProgress()) && anyRunning.value) await refreshAll()
    }
  })
}
async function openBackend(shopId: string) {
  try {
    const result = await api.openBackend({ id: shopId })
    if (!result.loggedIn) {
      notify(t('creatorHub.messages.loginExpired', { name: shops.value.find((item) => item.id === shopId)?.name || '' }), 'error')
      await loadShops()
    }
  } catch (error) { fail(error) }
}
async function onImported(payload: { shop: CreatorHubShop; merged: boolean }) {
  cookieDialog.value = { open: false, shop: null }
  notify(payload.merged ? t('creatorHub.messages.cookieMerged', { name: payload.shop.name }) : t('creatorHub.messages.cookieImported', { name: payload.shop.name }), 'success')
  await loadShops()
  if (!payload.shop.lastSyncAt) syncShop(payload.shop)
}

/** 改了成本：只重读成本和总账这两份小的，别的不动 */
async function refreshCosts() {
  const shopId = shopFilter.value
  // 不在寄样页，或者样品还没读到：记下要重读，打开寄样时一起读
  if (tab.value !== 'samples' || baseShop !== (shopId || '')) { baseShop = null; return }
  const [costRows, fulfillment] = await Promise.all([api.listCosts(shopId), api.getFulfillment(shopId)])
  if (shopId !== shopFilter.value) return
  costs.value = costRows
  report.value = fulfillment
  rememberPage(`creator:base:${shopId || ''}`, [samples.value, costRows, fulfillment])
}
async function saveSampleCost(payload: { id: string; costOverride: number | null }) {
  try {
    const saved = await api.updateSample(payload)
    samples.value = samples.value.map((row) => (row.id === saved.id ? saved : row))
    await refreshCosts()
  } catch (error) { fail(error) }
}
async function saveCost(payload: { shopId: string; productId: string; productTitle?: string; unitCost: number; shippingCost?: number }) {
  savingCost.value = payload.productId
  try {
    await api.saveCost(payload)
    notify(t('creatorHub.messages.costSaved'), 'success')
    await refreshCosts()
  } catch (error) { fail(error) } finally { savingCost.value = '' }
}
async function removeCost(id: string) {
  try { await api.removeCost(id); await refreshCosts() } catch (error) { fail(error) }
}
async function saveSettings(value: Partial<CreatorHubSettings>) {
  savingSettings.value = true
  try {
    await api.saveSettings({ ...settings.value, ...value })
    notify(t('creatorHub.messages.settingsSaved'), 'success')
    await loadData()
  } catch (error) { fail(error) } finally { savingSettings.value = false }
}
async function saveProfile(payload: { tags: string[]; note: string; blocked: boolean }) {
  const row = profileRow.value
  if (!row) return
  profileBusy.value = true
  try {
    await api.saveProfile({ shopId: row.shopId, creatorId: row.creatorId || row.creatorHandle, ...payload })
    profileRow.value = null
    notify(t('creatorHub.messages.profileSaved'), 'success')
    void loadPoolSummary().catch(() => undefined)
    ledgerPanel.value?.patchProfile(row.key, payload)
  } catch (error) { fail(error) } finally { profileBusy.value = false }
}
/** 达人库（一本账）里点「编辑」：标签 / 备注 / 拉黑还是用原来的资料弹窗 */
const ledgerPanel = ref<{ load: () => Promise<void>; clearSelection: () => void; patchProfile: (key: string, value: { tags: string[]; blocked: boolean }) => void } | null>(null)
const findPanel = ref<{ clearSelection?: () => void } | null>(null)
let editSeq = 0
async function editFromLedger(key: string) {
  const seq = ++editSeq
  const wanted = currentShop.value
  const [shopId, ...rest] = key.split(':')
  const creatorId = rest.join(':')
  // 先读到真实资料再打开：空着打开、一保存就把原来的标签 / 备注 / 拉黑盖掉了
  let found: CreatorHubCreatorDetail
  // 没有编号的人，key 里是账号
  try { found = await api.getCreatorDetail({ shopId, creatorId, handle: /^\d+$/.test(creatorId) ? undefined : creatorId }) } catch (error) { fail(error); return }
  if (seq !== editSeq || wanted !== currentShop.value) return
  const profile = found.profile ?? found.pool ?? found.crm
  const blank: CreatorHubCrmRow = { key, shopId, creatorId, creatorHandle: found.pool?.handle || creatorId, creatorNickname: found.pool?.nickname || '', followers: 0, gmv: 0, commission: 0, orders: 0, videos: 0, lives: 0, samplesShipped: 0, fulfilled: 0, overdue: 0, sampleCost: 0, score: 0, tier: 'C', tags: [], blocked: false }
  profileRow.value = { ...(found.crm || blank), key, shopId, creatorId, tags: profile?.tags || [], note: profile?.note, blocked: profile?.blocked ?? false }
}
/** 达人账里「下一步」要去的地方；who 是只看这位达人 */
const videoPreset = ref<{ q: string; token: number } | null>(null)
const fillToken = ref(0)
function goFromLedger(target: 'groups' | 'samples' | 'nudge' | 'money' | 'costs' | 'videos' | 'lists', who = '') {
  if (target === 'groups') { localStorage.setItem('creatorHub.outreachSub', 'groups'); tab.value = 'outreach' }
  else if (target === 'samples') tab.value = 'samples'
  else if (target === 'nudge') { samplePreset.value = { stage: 'overdue', token: Date.now(), who }; tab.value = 'samples' }
  else if (target === 'money') { fillToken.value += 1; effect.value = 'money' }
  else if (target === 'videos') { videoPreset.value = { q: who, token: Date.now() }; effect.value = 'videos' }
  else if (target === 'costs') goCosts()
  else { store('creatorHub.findSource', 'library'); findSource.value = 'library'; tab.value = 'discover' }
}

async function discover(query: Omit<CreatorHubDiscoverQuery, 'shopId'>) {
  const shop = selectedShop.value
  if (!shop || searching.value) return
  searching.value = true
  try {
    const result = await api.discoverCreators({ ...query, shopId: shop.id })
    const counts = { fetched: result.fetched, added: result.added, updated: result.updated }
    if (result.stopped) notify([t('creatorHub.messages.discoveredPartly', counts), creatorHubError(result.stopped, t)].filter(Boolean).join(' '), 'error')
    else notify(t('creatorHub.messages.discovered', counts), 'success')
    await loadPool()
    if (result.stopped) await loadShops().catch(() => undefined)
  } catch (error) {
    fail(error)
    await loadShops().catch(() => undefined)
  } finally { searching.value = false }
}
async function reloadPool() {
  try { await (findSource.value === 'library' ? loadPool() : loadPoolSummary()) } catch (error) { fail(error) }
}
async function starPool(ids: string[], starred: boolean) {
  if (!ids.length) return
  try {
    await api.setPoolStar({ ids, starred })
    const hit = new Set(ids)
    patchPool((rows) => rows.map((row) => (hit.has(row.id) ? { ...row, starred } : row)))
    if (detailTarget.value) await loadDetail()
  } catch (error) { fail(error) }
}
async function removePool(ids: string[]) {
  if (!ids.length) return
  try {
    const result = await api.removePool(ids)
    notify(t('creatorHub.messages.poolRemoved', { count: result.count }), 'success')
    const gone = new Set(ids)
    patchPool((rows) => rows.filter((row) => !gone.has(row.id)))
  } catch (error) { fail(error) }
}
async function loadDetail() {
  const target = detailTarget.value
  if (!target) return
  detailLoading.value = true
  try {
    const value = await api.getCreatorDetail({ shopId: target.shopId, creatorId: target.creatorId, handle: target.handle })
    if (detailTarget.value === target) detail.value = value
  } catch (error) { fail(error) } finally { if (detailTarget.value === target) detailLoading.value = false }
}
const detailPanel = ref<InstanceType<typeof ChCreatorDetailDialog> | null>(null)
/** 资料开在右边，左边的名单还能点：直接换成下一位；正在填还没保存的先问一句 */
async function openDetail(target: CreatorDetailTarget) {
  const now = detailTarget.value
  if (now?.shopId === target.shopId && now.creatorId === target.creatorId && now.handle === target.handle) return
  if (now && !(await detailPanel.value?.canLeave())) return
  detailTarget.value = target
  detail.value = null
  void loadDetail()
}
function closeDetail() {
  detailTarget.value = null
  detail.value = null
  detailLoading.value = false
}
async function fetchContacts(rows: CreatorHubPoolRow[]) {
  const byShop = new Map<string, CreatorHubPoolRow[]>()
  for (const row of rows) byShop.set(row.shopId, [...(byShop.get(row.shopId) || []), row])
  if (!byShop.size || fetchingContacts.value) return
  fetchingContacts.value = true
  try {
    const total = { checked: 0, failed: 0, withZalo: 0, withPhone: 0, withEmail: 0, onBackend: 0 }
    for (const [shopId, list] of byShop) {
      const result = await api.fetchContacts({ shopId, creators: list.map((row) => ({ creatorId: row.creatorId, handle: row.handle })) })
      for (const key of Object.keys(total) as Array<keyof typeof total>) total[key] += result[key]
    }
    notify(t('creatorHub.messages.contactsFetched', total), total.failed ? 'error' : 'success')
    await loadPool()
  } catch (error) { fail(error) } finally { fetchingContacts.value = false }
}
/** 我们发过邀约 / 私信的达人（达人广场「合作情况」用） */
async function loadMarks() {
  const wanted = currentShop.value
  const list = await api.outreachMarks(shopFilter.value)
  if (wanted !== currentShop.value) return
  marks.value = Object.fromEntries(list.map((mark) => [`${mark.shopId}:${mark.creatorId}`, mark]))
}
function openOutreach(kind: OutreachKind, rows: CreatorHubPoolRow[]) {
  const usable = rows.filter((row) => shops.value.some((item) => item.id === row.shopId))
  const shop = shops.value.find((item) => item.id === usable[0]?.shopId)
  if (!shop) return
  if (!templates.value.length) void loadTemplates()
  if (usable.some((row) => row.shopId !== shop.id)) multiDialog.value = { kind, rows: usable }
  else outreachDialog.value = { kind, shop, rows: usable }
}
/** 发完留在原页接着选：清掉勾选，进度点提示里的按钮去看 */
function sentStay(people: number, task?: OutreachTaskRow) {
  ledgerPanel.value?.clearSelection()
  findPanel.value?.clearSelection?.()
  void loadMarks()
  notify(t('creatorHub.reach.sent', { n: people }), 'success', { label: t('creatorHub.reach.seeProgress'), run: () => { if (task) goTask(task.shopId, task.id); else { localStorage.setItem('creatorHub.outreachSub', 'tasks'); tab.value = 'outreach' } } })
}
function onMultiCreated(people: number) {
  multiDialog.value = null
  sentStay(people)
}
function onRepeatCreated(tasks: OutreachTaskRow[]) {
  repeatOpen.value = false
  const task = tasks[0]
  notify(t('creatorHub.outreach.repeat.created'), 'success', task && { label: t('creatorHub.reach.seeProgress'), run: () => goTask(task.shopId, task.id) })
}
/** 邀约效果里点「去找很适合的人」：一定落在达人广场 */
function goMarket() {
  store('creatorHub.findSource', 'market')
  findSource.value = 'market'
  tab.value = 'discover'
}
function goSamples(stage: 'toShip' | 'awaiting') {
  samplePreset.value = { stage, fulfillment: 'all', token: Date.now() }
  tab.value = 'samples'
}
/** 几家店里挑一家单独发：用单店的弹窗，能自己选商品 */
function sendSingle(kind: OutreachKind, rows: CreatorHubPoolRow[]) {
  multiDialog.value = null
  openOutreach(kind, rows)
}
function onOutreachCreated(tasks: OutreachTaskRow[]) {
  const spark = outreachDialog.value?.spark
  const shopId = outreachDialog.value?.shop.id
  outreachDialog.value = null
  sentStay(tasks.reduce((sum, task) => sum + task.counts.queued, 0), tasks[0])
  // 要授权码的私信任务建好了：记下这些视频「已要码」，留在视频页
  if (spark?.length && shopId) {
    // 弹窗状态是响应式对象，传给主进程前拆成普通对象（不然 IPC 克隆失败）
    void api.sparkRequested({ shopId, videos: spark.map((item) => ({ videoId: item.videoId, creatorId: item.creatorId })) }).then(() => { sparkTick.value += 1 }).catch(fail)
  }
}
/** 视频分析里「要授权码」：打开私信弹窗，话先填好（自己可以改） */
function openSpark(rows: CreatorHubPoolRow[], asked: Array<{ videoId: string; creatorId: string }>) {
  const shop = shops.value.find((item) => item.id === rows[0]?.shopId)
  if (!shop || !rows.length) return
  if (!templates.value.length) void loadTemplates()
  // 话里的 {video} 按人换成是哪条视频；同一个人几条的话都写上
  const videoNames: Record<string, string> = {}
  for (const item of asked) {
    const video = videos.value.find((row) => row.id === item.videoId)
    if (video) videoNames[item.creatorId] = [videoNames[item.creatorId], sparkVideoLabel(video, shop.region, regionOffset(shop.region))].filter(Boolean).join(', ')
  }
  outreachDialog.value = { kind: 'message', shop, rows, preset: sparkMessageFor(shop.region), videoNames, spark: asked }
}
async function loadTemplates() {
  try { templates.value = await api.listTemplates() } catch (error) { fail(error) }
}
function openZalo(target: CreatorDetailTarget & { followers?: number }, contact?: CreatorHubContact) {
  zaloTarget.value = target
  zaloContact.value = contact
  if (!templates.value.length) void loadTemplates()
}
async function onZaloSent(payload: { zalo?: string }) {
  const target = zaloTarget.value
  if (!target) return
  zaloBusy.value = true
  try {
    if (payload.zalo) await api.saveContact({ shopId: target.shopId, creatorId: target.creatorId, handle: target.handle, zalo: payload.zalo })
    await api.logContact({ shopId: target.shopId, creatorId: target.creatorId, handle: target.handle, channel: 'zalo' })
    notify(t('creatorHub.messages.zaloOpened'), 'success')
    zaloTarget.value = null
    if (tab.value === 'discover') await reloadPool()
    if (detailTarget.value) await loadDetail()
  } catch (error) { fail(error) } finally { zaloBusy.value = false }
}
async function saveTemplate(payload: { id?: string; name: string; body: string }) {
  zaloBusy.value = true
  try {
    templates.value = await api.saveTemplate(payload)
    notify(t('creatorHub.messages.templateSaved'), 'success')
  } catch (error) { fail(error) } finally { zaloBusy.value = false }
}
async function removeTemplate(id: string) {
  zaloBusy.value = true
  try { templates.value = await api.removeTemplate(id) } catch (error) { fail(error) } finally { zaloBusy.value = false }
}
async function openCreatorBackend() {
  const target = detailTarget.value
  if (!target) return
  try {
    const result = await api.openCreatorBackend({ shopId: target.shopId, creatorId: target.creatorId })
    if (!result.loggedIn) notify(t('creatorHub.messages.loginExpired', { name: shops.value.find((item) => item.id === target.shopId)?.name || '' }), 'error')
  } catch (error) { fail(error) }
}
/** typed：详情里刚填还没保存的号码，带进弹窗别丢 */
function zaloFromDetail(typed?: { zalo?: string; phone?: string }) {
  const target = detailTarget.value
  if (target) openZalo({ ...target, followers: detail.value?.pool?.followers }, detail.value?.contact || typed ? { ...(detail.value?.contact || {}), ...(typed || {}) } as CreatorHubContact : undefined)
}
function shopNameOf(shopId?: string) {
  return shops.value.find((item) => item.id === shopId)?.name || ''
}

async function saveDetailProfile(payload: DetailSavePayload) {
  const target = detailTarget.value
  if (!target) return
  detailBusy.value = true
  try {
    const { contact, ...profile } = payload
    const before = detail.value?.contact
    const changed = (contact.zalo || '') !== (before?.zalo || '') || (contact.phone || '') !== (before?.phone || '') || (contact.email || '') !== (before?.email || '') || contact.status !== (before?.status || 'none')
    if (changed) await api.saveContact({ shopId: target.shopId, creatorId: target.creatorId || target.handle, handle: target.handle, ...contact })
    await api.saveProfile({ shopId: target.shopId, creatorId: (target.creatorId && detail.value?.profile?.creatorId === target.creatorId && target.creatorId) || detail.value?.crm?.creatorId || target.creatorId || target.handle, ...profile })
    profileSaved.value = { shopId: target.shopId, id: `${target.shopId}:${target.creatorId}`, blocked: profile.blocked }
    notify(t('creatorHub.messages.profileSaved'), 'success')
    closeDetail()
    await loadTab(tab.value)
  } catch (error) { fail(error) } finally { detailBusy.value = false }
}

function goFromToday(target: 'review' | 'ship' | 'reply' | 'discover' | 'money' | 'shops') {
  if (target === 'reply') goInbox()
  else if (target === 'review' || target === 'ship') { samplePreset.value = { stage: target === 'ship' ? 'toShip' : 'pending_review', fulfillment: 'all', token: Date.now() }; tab.value = 'samples' }
  else openTab(target)
}
/** 填样品成本要先选定一家店；只有一家时替他选好 */
function goCosts() {
  if (!selectedShop.value && shops.value.length === 1) currentShop.value = shops.value[0].id
  openTab('costs')
}

onMounted(() => {
  stopOutreachEvents = api.onOutreachChanged(() => {
    // 群发时一秒能来好几次：攒一下再让各页刷新
    tickTimer ||= setTimeout(() => {
      tickTimer = null
      outreachTick.value += 1
      if (tab.value === 'overview') void loadToday()
      // 发出去的人在达人广场上标出来
      if (tab.value === 'discover') void loadMarks().catch(() => undefined)
    }, 1000)
  })
  stopInboxEvents = api.onInboxChanged(() => {
    inboxTimer ||= setTimeout(() => { inboxTimer = null; void loadToday() }, 500)
  })
  stopFontWarm = warmTableFonts(() => pageEl.value)
  void refreshAll().then(() => {
    // 提前打开选中店铺的隐藏后台页，点进「选达人 · 达人广场」时第一页能快几秒（只读）
    const shop = selectedShop.value
    if (shop && shop.loginState === 'valid' && tab.value !== 'discover') void api.marketWarm(shop.id).catch(() => undefined)
    // 上次停在「达人库」的人多半还会点进去：空下来先读好
    if (findSource.value === 'library' && tab.value !== 'discover') void loadPool().catch(() => undefined)
    return pollProgress()
  })
  pollTimer = setInterval(() => { if (anyRunning.value) void pollProgress().catch(() => undefined) }, 1500)
})
onBeforeUnmount(() => {
  stopFontWarm?.()
  stopOutreachEvents?.()
  stopInboxEvents?.()
  if (tickTimer) clearTimeout(tickTimer)
  if (inboxTimer) clearTimeout(inboxTimer)
  if (pollTimer) clearInterval(pollTimer)
  if (toastTimer) clearTimeout(toastTimer)
})
</script>

<template>
  <div ref="pageEl" class="vg-scope vg-page ch-page" data-testid="creator-hub-page">
    <!-- 店铺、同步、数据时间、设置都在标签这一行，不再单独占一条页头 -->
    <KmTabs :model-value="tab" :items="tabs" @update:model-value="openTab">
      <ChDataTime v-if="dataStages && timeShops.length" :shops="timeShops" :stages="dataStages" :running="scopeRunning" @sync="syncStale" />
      <button v-if="shops.length" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="scopeRunning || Boolean(selectedShop && busy[selectedShop.id])" data-testid="creator-hub-sync-current" @click="syncStale(scopeShops.map((shop) => shop.id))">
        <RefreshCw :size="14" :class="{ 'vg-spin': scopeRunning }" />
        <template v-if="scopeRunning && selectedShop && progress[selectedShop.id]?.stage">{{ t(`creatorHub.sync.stage.${progress[selectedShop.id]?.stage}`) }} {{ progress[selectedShop.id]?.rows || 0 }}</template>
        <template v-else>{{ t(scopeRunning ? 'creatorHub.shops.syncing' : 'creatorHub.shops.sync') }}</template>
      </button>
      <select v-model="currentShop" class="vg-select ch-shop-switch" :aria-label="t('creatorHub.shopSwitch')" data-testid="creator-hub-shop-switch">
        <option :value="ALL">{{ t('creatorHub.allShops', { count: shops.length }) }}</option>
        <option v-for="shop in shops" :key="shop.id" :value="shop.id">{{ shop.name }}{{ shop.loginState === 'expired' ? ` · ${t('creatorHub.login.expired')}` : '' }}</option>
      </select>
      <button class="vg-icon-btn" :title="ut('k_lay_shops_hub_settings_btn')" :aria-label="ut('k_lay_shops_hub_settings_btn')" data-testid="creator-hub-settings" @click="settingsOpen = true"><Settings2 :size="15" /></button>
    </KmTabs>

    <div v-if="!loading && !shops.length && tab !== 'overview'" class="vg-notice vg-notice--accent">
      <Info :size="16" /><span>{{ t('creatorHub.noShopNotice') }}</span>
      <button class="vg-link" @click="settingsOpen = true">{{ t('creatorHub.shops.add') }}</button>
    </div>
    <!-- 「今天」的清单里已经有这一条 -->
    <div v-if="expiredShops.length && tab !== 'overview'" class="vg-notice vg-notice--warning ch-login" data-testid="creator-hub-login-expired">
      <AlertTriangle :size="16" /><span>{{ ut('k_lay_shops_hub_expired', [joinNames(expiredShops.map((shop) => shop.name), locale)]) }}<small v-if="expiredAt" class="vg-num">{{ t('creatorHub.dataTime.at', { time: formatDateTime(expiredAt).slice(5) }) }}</small></span>
      <button v-if="isOwner()" class="vg-btn vg-btn--sm" @click="cookieDialog = { open: true, shop: expiredShops[0] }">{{ t('creatorHub.shops.updateCookie') }}</button>
      <button class="vg-btn vg-btn--sm vg-btn--ghost" @click="router.push('/shops/accounts')">{{ ut('k_lay_shops_accounts') }}</button>
    </div>

    <ChTodayPanel
      v-if="tab === 'overview'"
      :rows="todayRows"
      :failed="todayFailed"
      :overview="overview"
      :shops="scopeShops"
      :shop-id="shopFilter"
      :show-shops="showShopColumn"
      :tick="ordersToken"
      :syncing="scopeRunning"
      @go="goFromToday"
      @task="goTask"
      @login="(id) => (cookieDialog = { open: true, shop: shops.find((shop) => shop.id === id) || null })"
      @sync="syncStale"
      @reload="loadData().catch(fail)"
      :marks="marks"
      @started="loadToday"
      @invite="(rows) => openOutreach('invite', rows)"
      @message="(rows) => openOutreach('message', rows)"
      @detail="openDetail"
      @notify="notify"
    />
    <ChOutreachPanel v-else-if="tab === 'outreach'" :shops="shops" :shop-id="shopFilter" :show-shop="showShopColumn" :tick="outreachTick" :inbox-target="inboxTarget" :task-target="taskTarget" @inbox-opened="inboxTarget = null" @task-opened="taskTarget = ''" @notify="notify" @go-discover="tab = 'discover'" @go-find="goMarket" @go-samples="goSamples" />
    <template v-else-if="tab === 'effect' && effect !== 'creators'">
      <div v-if="effect === 'money'" class="vg-stack">
        <ChMoneySection v-if="shops.length" :shops="scopeShops" :shop-id="shopFilter" :tick="overview" :fill="fillToken" @saved="refreshCosts().catch(fail)" @notify="notify">
          <template #nav><ChEffectNav v-model="effect" :items="EFFECTS" /></template>
        </ChMoneySection>
        <div v-else class="km-subrow"><ChEffectNav v-model="effect" :items="EFFECTS" /></div>
        <ChFunnelCard :totals="overview?.totals" @fulfillment="openTab('fulfillment')" />
      </div>
      <ChVideosPanel v-else-if="effect === 'videos'" :videos="videos" :loading="shown.videos !== keyOf('videos')" :shops="shops" :show-shop="showShopColumn" :shop-id="shopFilter" :spark-tick="sparkTick" :preset="videoPreset" @spark="openSpark" @notify="notify">
        <template #nav><ChEffectNav v-model="effect" :items="EFFECTS" /></template>
      </ChVideosPanel>
      <ChOrdersPanel v-else :shop-id="shopFilter" :reload-token="ordersToken" :shops="shops" :show-shop="showShopColumn" :window-days="settings.orderWindowDays">
        <template #nav><ChEffectNav v-model="effect" :items="EFFECTS" /></template>
      </ChOrdersPanel>
    </template>
    <!-- 切走再回来，筛选、勾选、页码都还在 -->
    <KeepAlive>
      <ChSamplesPanel
        v-if="tab === 'samples'"
        :samples="samples"
        :costs="costs"
        :settings="settings"
        :shops="shops"
        :show-shop="showShopColumn"
        :report="report"
        :saving-cost="savingCost"
        :preset="samplePreset"
        :shop-id="shopFilter"
        :tick="outreachTick"
        @save-cost="saveSampleCost"
        @open="openBackend"
        @notify="notify"
        @go-tasks="tab = 'outreach'"
        @go-costs="goCosts"
        @settings="settingsOpen = true"
        @save-product-cost="saveCost"
        @remove-product-cost="removeCost"
        @reload="loadData().catch(fail)"
      />
    </KeepAlive>
    <KeepAlive>
      <ChFindPanel
        ref="findPanel"
        v-if="tab === 'discover'"
        :pool-rows="poolRows"
        :pool-total="poolTotal"
        :pool-loading="shown.pool !== keyOf('pool')"
        :shops="shops"
        :show-shop="showShopColumn"
        :selected-shop="selectedShop"
        :searching="searching"
        :fetching-contacts="fetchingContacts"
        :marks="marks"
        :shop-filter="shopFilter"
        :tick="outreachTick"
        :profile-saved="profileSaved"
        @invite="(rows) => openOutreach('invite', rows)"
        @message="(rows) => openOutreach('message', rows)"
        @fetch-contacts="fetchContacts"
        @zalo="(row) => openZalo({ shopId: row.shopId, creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar, followers: row.followers }, row.contact)"
        @star="starPool"
        @remove="removePool"
        @copied="(count) => notify(t('creatorHub.messages.handlesCopied', { count }), 'success')"
        @detail="openDetail"
        @notify="notify"
        @reload-pool="reloadPool"
        @pool-lists="onPoolLists"
        @source="(value) => (findSource = value)"
        @repeat="repeatOpen = true"
      />
    </KeepAlive>
    <KeepAlive>
      <ChLedgerPanel
        v-if="tab === 'effect' && effect === 'creators'"
        ref="ledgerPanel"
        :shops="shops"
        :shop-id="shopFilter"
        :show-shop="showShopColumn"
        @invite="(rows) => openOutreach('invite', rows)"
        @message="(rows) => openOutreach('message', rows)"
        @edit="editFromLedger"
        @profile="(row: LedgerRow) => openDetail({ shopId: row.shopId, creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar })"
        @notify="notify"
        @go="goFromLedger"
      >
        <template #nav><ChEffectNav v-model="effect" :items="EFFECTS" /></template>
      </ChLedgerPanel>
    </KeepAlive>

    <!-- 放在更新登录的弹窗前面：登录过期的店能直接在上面更新 -->
    <ChMultiSendDialog
      :kind="multiDialog?.kind || null"
      :rows="multiDialog?.rows || []"
      :shops="shops"
      :templates="templates"
      @close="multiDialog = null"
      @created="onMultiCreated"
      @login="(shop) => (cookieDialog = { open: true, shop })"
      @single="sendSingle"
    />
    <!-- 放在前面：添加店铺、改名、删除的弹窗要盖在它上面 -->
    <ChSettingsDialog
      :open="settingsOpen"
      :shops="shops"
      :progress="progress"
      :busy="busy"
      :settings="settings"
      :saving="savingSettings"
      @close="settingsOpen = false"
      @sync="syncShop"
      @save="saveSettings"
      @notify="notify"
    />
    <ChCookieDialog :open="cookieDialog.open" :shop="cookieDialog.shop" @close="cookieDialog = { open: false, shop: null }" @imported="onImported" />
    <ChProfileDialog :row="profileRow" :busy="profileBusy" :known-tags="knownTags" @close="profileRow = null" @save="saveProfile" />
    <ChCreatorDetailDialog
      ref="detailPanel"
      :target="detailTarget"
      :shops="shops"
      :detail="detail"
      :loading="detailLoading"
      :busy="detailBusy"
      :known-tags="knownTags"
      :shop-name="detailTarget && showShopColumn ? shops.find((item) => item.id === detailTarget?.shopId)?.name : undefined"
      @close="closeDetail"
      @save="saveDetailProfile"
      @star="(id, starred) => starPool([id], starred)"
      @zalo="zaloFromDetail"
      @invite="(row) => openOutreach('invite', [row])"
      @message="(row) => openOutreach('message', [row])"
      @open-backend="openCreatorBackend"
    />
    <ChInviteDialog
      :kind="outreachDialog?.kind || null"
      :shop="outreachDialog?.shop || null"
      :rows="outreachDialog?.rows || []"
      :templates="templates"
      :preset="outreachDialog?.preset"
      :video-names="outreachDialog?.videoNames"
      @close="outreachDialog = null"
      @created="onOutreachCreated"
    />
    <ChRepeatDialog :open="repeatOpen" :shops="shops" :shop-id="shopFilter" @close="repeatOpen = false" @created="onRepeatCreated" />
    <ChZaloDialog
      :target="zaloTarget"
      :contact="zaloContact"
      :templates="templates"
      :shop-name="shopNameOf(zaloTarget?.shopId)"
      :busy="zaloBusy"
      @close="zaloTarget = null"
      @sent="onZaloSent"
      @save-template="saveTemplate"
      @remove-template="removeTemplate"
      @copied="notify(t('creatorHub.messages.messageCopied'), 'success')"
    />

    <Teleport to="body">
      <Transition name="vg-toast">
        <div v-if="toast" :key="toast.id" class="vg-scope vg-toast" :class="toast.tone !== 'info' && `vg-toast--${toast.tone}`" role="status">
          <CheckCircle2 v-if="toast.tone === 'success'" :size="16" />
          <AlertCircle v-else-if="toast.tone === 'error'" :size="16" />
          <Info v-else :size="16" />
          <span>{{ toast.text }}</span>
          <button v-if="toast.go" type="button" class="vg-link" data-testid="creator-hub-toast-go" @click="toast.go.run(); toast = null">{{ toast.go.label }}</button>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
