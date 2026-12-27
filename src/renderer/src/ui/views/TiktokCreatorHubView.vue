<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { isOwner, can } from '@/lib/teamAccess'
import { recallPage, rememberPage, usePageLoader } from '@/lib/pageCache'
import { AlertCircle, AlertTriangle, CheckCircle2, Info, MessageSquareReply, RefreshCw, Settings2, Users, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import KmPageHead from '@/ui/components/km/KmPageHead.vue'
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
import type { InboxSummary } from '../../../../shared/creatorInbox'
import ChInviteDialog from './creator-hub/ChInviteDialog.vue'
import ChOutreachPanel from './creator-hub/ChOutreachPanel.vue'
import ChActionDialog from './creator-hub/ChActionDialog.vue'
import ChCookieDialog from './creator-hub/ChCookieDialog.vue'
import ChCreatorDetailDialog from './creator-hub/ChCreatorDetailDialog.vue'
import ChLedgerPanel from './creator-hub/ChLedgerPanel.vue'
import ChFindPanel from './creator-hub/ChFindPanel.vue'
import ChOrdersPanel from './creator-hub/ChOrdersPanel.vue'
import ChOverviewPanel from './creator-hub/ChOverviewPanel.vue'
import ChProfileDialog from './creator-hub/ChProfileDialog.vue'
import ChSamplesPanel from './creator-hub/ChSamplesPanel.vue'
import ChSettingsDialog from './creator-hub/ChSettingsDialog.vue'
import ChVideosPanel from './creator-hub/ChVideosPanel.vue'
import ChZaloDialog from './creator-hub/ChZaloDialog.vue'
import { parseRows, warmTableFonts } from './creator-hub/creatorHubRows'
import { creatorHubError, formatDate, loadMoneyRates, type CreatorDetailTarget, type DetailSavePayload } from './creator-hub/creatorHubFormat'
import './creator-hub/creator-hub.css'
import './creator-hub/creator-outreach.css'
import './creator-hub/creator-ledger.css'
import { sparkMessageFor, sparkVideoLabel, type LedgerRow } from '../../../../shared/creatorLedger'

type Tab = 'overview' | 'discover' | 'outreach' | 'samples' | 'videos' | 'creators' | 'orders'
type SamplePreset = { sub?: 'fulfillment' | 'costs'; stage?: string; fulfillment?: string; token: number } | null
const TABS: Tab[] = ['overview', 'discover', 'outreach', 'samples', 'videos', 'creators', 'orders']
const ALL = 'all'
const SHOP_KEY = 'creatorHub.currentShop'
const TAB_KEY = 'creatorHub.tab'

const { t } = useI18n()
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
const settingsOpen = ref(false)
const currentShop = ref(readStored(SHOP_KEY, ALL))
const shops = ref<CreatorHubShop[]>(recallPage<CreatorHubShop[]>('creator:shops') || [])
// 几千行的表都是整张换，不用逐行盯着变化（盯着会让筛选、排序慢很多）
const samples = shallowRef<CreatorHubSample[]>([])
const costs = shallowRef<CreatorHubProductCost[]>([])
const report = ref<CreatorHubFulfillmentReport | null>(null)
const overview = ref<CreatorHubOverview | null>(null)
const videos = shallowRef<Array<CreatorHubVideo & { sampleId?: string }>>([])
const crmRows = shallowRef<CreatorHubCrmRow[]>([])
/** crmRows 是哪个店的；空 = 要重读 */
let crmShop = ''
/** 加一次，联盟订单页就重读一次（同步完、点刷新、改了统计天数） */
const ordersToken = ref(0)
const settings = ref<CreatorHubSettings>({ ...CREATOR_HUB_DEFAULT_SETTINGS })
const progress = ref<Record<string, CreatorHubSyncProgress | null>>({})
const busy = ref<Record<string, string>>({})
const loading = ref(true)
const refreshing = ref(false)
const pageEl = ref<HTMLElement | null>(null)
let stopFontWarm: (() => void) | undefined
const savingSettings = ref(false)
const savingCost = ref('')
const samplePreset = ref<SamplePreset>(null)
/** 履约率、样品成本并进了寄样管理，店铺收进了设置：以前的链接、上次停留的位置都要落对地方 */
function openTab(value: string) {
  if (value === 'shops') settingsOpen.value = true
  else if (value === 'fulfillment' || value === 'costs') { samplePreset.value = { sub: value, token: Date.now() }; tab.value = 'samples' }
  else if (TABS.includes(value as Tab)) tab.value = value as Tab
}
const storedTab = readStored(TAB_KEY, 'overview')
// 上次停在「店铺」的不用一进来就弹设置
if (storedTab !== 'shops') openTab(storedTab)
const cookieDialog = ref<{ open: boolean; shop: CreatorHubShop | null }>({ open: false, shop: null })
const action = ref<{ kind: 'rename' | 'remove'; shop: CreatorHubShop } | null>(null)
const actionBusy = ref(false)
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
const toast = ref<{ id: number; text: string; tone: 'info' | 'success' | 'error' } | null>(null)
let toastTimer: ReturnType<typeof setTimeout> | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
const marks = shallowRef<Record<string, OutreachMark>>({})
const outreachDialog = ref<{ kind: OutreachKind; shop: CreatorHubShop; rows: CreatorHubPoolRow[]; preset?: string; videoNames?: Record<string, string>; spark?: Array<{ videoId: string; creatorId: string }> } | null>(null)
const sparkTick = ref(0)
const outreachTick = ref(0)
let stopOutreachEvents: (() => void) | null = null
let stopInboxEvents: (() => void) | null = null
/* 收件箱：总览的「待回复」、新回复提醒 */
const inboxSummary = ref<InboxSummary[]>([])
const inboxToken = ref(0)
const replyNotice = ref<{ id: number; shopId: string; handles: string[]; count: number } | null>(null)
let replyTimer: ReturnType<typeof setTimeout> | null = null
async function loadInboxSummary() {
  try { inboxSummary.value = await api.inboxSummary() } catch { /* 没开过消息页就没有 */ }
}
function goInbox(shopId?: string) {
  if (shopId && currentShop.value !== ALL && currentShop.value !== shopId) currentShop.value = shopId
  inboxToken.value = Date.now()
  tab.value = 'outreach'
  replyNotice.value = null
}
let tickTimer: ReturnType<typeof setTimeout> | null = null
let inboxTimer: ReturnType<typeof setTimeout> | null = null

const canLedger = can('tiktokCreatorHub.ledgerList')
const tabs = computed(() => [
  { key: 'overview', label: t('creatorHub.tabs.overview') },
  { key: 'discover', label: t('creatorHub.tabs.discover'), count: poolTotal.value || '' },
  { key: 'outreach', label: t('creatorHub.outreach.tab') },
  { key: 'samples', label: t('creatorHub.tabs.samples'), count: samples.value.length || '' },
  { key: 'videos', label: t('creatorHub.tabs.videos') },
  { key: 'creators', label: t('creatorHub.tabs.creators') },
  { key: 'orders', label: t('creatorHub.tabs.orders') },
].filter((item) => item.key !== 'creators' || canLedger).map((item) => ({ ...item, testid: `creator-hub-tab-${item.key}` })))
/** 总览的统计区间；还没同步过就说一声 */
const windowText = computed(() => {
  if (tab.value !== 'overview' || !overview.value || !shops.value.length) return ''
  const range = overview.value.totals.window
  return range ? t('creatorHub.overview.window', { start: formatDate(range.start), end: formatDate(range.end - 1) }) : t('creatorHub.overview.noAnalytics')
})
const shopFilter = computed(() => (currentShop.value === ALL ? undefined : currentShop.value))
const selectedShop = computed(() => shops.value.find((item) => item.id === currentShop.value) || null)
const showShopColumn = computed(() => currentShop.value === ALL && shops.value.length > 1)
const anyRunning = computed(() => Object.values(progress.value).some((item) => item?.status === 'running'))
const knownTags = computed(() => [...new Set([...poolTags.value, ...crmRows.value.flatMap((row) => row.tags)])].sort())

function notify(text: string, tone: 'info' | 'success' | 'error' = 'info') {
  toast.value = { id: Date.now(), text, tone }
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = null }, 3600)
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
  const shopId = shopFilter.value
  crmShop = ''
  ordersToken.value += 1
  const base = dataLoader.run(`creator:base:${shopId || ''}`, () => Promise.all([api.listSamples(shopId), api.listCosts(shopId), api.getFulfillment(shopId)]), ([sampleRows, costRows, fulfillment]) => {
    samples.value = sampleRows
    costs.value = costRows
    report.value = fulfillment
    settings.value = fulfillment.settings
  })
  await Promise.all([base, loadTab(tab.value), tab.value === 'discover' ? undefined : loadPoolSummary()])
}
async function loadTab(value: Tab) {
  const shopId = shopFilter.value
  if (value === 'overview') await loadBlock('overview', () => api.getOverview(shopId), (result) => { overview.value = result }, () => { overview.value = null })
  else if (value === 'discover') await Promise.all([loadPoolSummary(), loadMarks(), findSource.value === 'library' ? loadPool() : undefined])
  else if (value === 'videos') await loadBlock('videos', async () => parseRows<(typeof videos.value)[number]>(await api.listVideosText(shopId)), (rows) => { videos.value = rows }, () => { videos.value = [] })
}
/** 页头「刷新」：连同自己读数据的几页一起更新 */
async function refreshPage() {
  if (refreshing.value) return
  refreshing.value = true
  outreachTick.value += 1
  sparkTick.value += 1
  try { await Promise.all([refreshAll(), loadInboxSummary(), ledgerPanel.value?.load()]) } finally { refreshing.value = false }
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

watch(currentShop, (value) => { store(SHOP_KEY, value); void loadData().catch(fail) })
watch(findSource, (value) => { if (value === 'library' && tab.value === 'discover') void loadPool().catch(fail) })
watch(tab, (value) => { store(TAB_KEY, value); void loadTab(value).catch(fail) })
// 别的页面带着 ?tab= 跳过来；用完就去掉，下次点同一个链接还管用
watch(() => route.query.tab, (value) => {
  if (typeof value !== 'string' || !value) return
  openTab(value)
  void router.replace({ query: { ...route.query, tab: undefined } })
}, { immediate: true })

async function pollProgress() {
  const ids = shops.value.map((item) => item.id)
  const entries = await Promise.all(ids.map(async (id) => [id, await api.getSyncProgress(id)] as const))
  const wasRunning = anyRunning.value
  progress.value = Object.fromEntries(entries)
  if (!wasRunning || anyRunning.value) return false
  await refreshAll()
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
      // 数据太多没读全：说清楚原因和怎么办，不是「失败、稍后重试」
      const cut = Object.values(job.stageErrors || {}).find((item) => String(item).includes('SYNC_TRUNCATED'))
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
function verifyShop(shop: CreatorHubShop) {
  void withBusy(shop, 'verify', async () => {
    const result = await api.verifyShop(shop.id)
    notify(result.loginState === 'valid' ? t('creatorHub.messages.loginValid', { name: result.name }) : t('creatorHub.messages.loginExpired', { name: result.name }), result.loginState === 'valid' ? 'success' : 'error')
    await loadShops()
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
async function confirmAction(value: string) {
  const current = action.value
  if (!current) return
  actionBusy.value = true
  try {
    if (current.kind === 'rename') {
      if (value && value !== current.shop.name) await api.renameShop({ id: current.shop.id, name: value })
      await loadShops()
    } else {
      await api.removeShop(current.shop.id)
      notify(t('creatorHub.messages.removed', { name: current.shop.name }), 'success')
      await refreshAll()
    }
    action.value = null
  } catch (error) { fail(error) } finally { actionBusy.value = false }
}
async function onImported(payload: { shop: CreatorHubShop; merged: boolean }) {
  cookieDialog.value = { open: false, shop: null }
  notify(payload.merged ? t('creatorHub.messages.cookieMerged', { name: payload.shop.name }) : t('creatorHub.messages.cookieImported', { name: payload.shop.name }), 'success')
  await loadShops()
  if (!payload.shop.lastSyncAt) syncShop(payload.shop)
}

async function saveSampleCost(payload: { id: string; costOverride: number | null }) {
  try { await api.updateSample(payload); await loadData() } catch (error) { fail(error) }
}
async function saveCost(payload: { shopId: string; productId: string; productTitle?: string; unitCost: number; shippingCost?: number }) {
  savingCost.value = payload.productId
  try {
    await api.saveCost(payload)
    notify(t('creatorHub.messages.costSaved'), 'success')
    await loadData()
  } catch (error) { fail(error) } finally { savingCost.value = '' }
}
async function removeCost(id: string) {
  try { await api.removeCost(id); await loadData() } catch (error) { fail(error) }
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
    crmShop = ''
    void loadPoolSummary().catch(() => undefined)
    void ledgerPanel.value?.load()
  } catch (error) { fail(error) } finally { profileBusy.value = false }
}
/** 达人库（一本账）里点「编辑」：标签 / 备注 / 拉黑还是用原来的资料弹窗 */
const ledgerPanel = ref<{ load: () => Promise<void> } | null>(null)
async function editFromLedger(key: string) {
  const wanted = currentShop.value
  if (crmShop !== wanted) {
    const rows = await api.listCrm(shopFilter.value).catch(() => null)
    if (wanted !== currentShop.value) return
    if (rows) { crmRows.value = rows; crmShop = wanted }
  }
  const found = crmRows.value.find((row) => row.key === key)
  if (found) { profileRow.value = found; return }
  const [shopId, ...rest] = key.split(':')
  profileRow.value = { key, shopId, creatorId: rest.join(':'), creatorHandle: rest.join(':'), creatorNickname: '', followers: 0, gmv: 0, commission: 0, orders: 0, videos: 0, lives: 0, samplesShipped: 0, fulfilled: 0, overdue: 0, sampleCost: 0, score: 0, tier: 'C', tags: [], blocked: false }
}
function goFromLedger(target: 'groups' | 'samples') {
  if (target === 'groups') localStorage.setItem('creatorHub.outreachSub', 'groups')
  tab.value = target === 'groups' ? 'outreach' : 'samples'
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
function openDetail(target: CreatorDetailTarget) {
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
  const shop = shops.value.find((item) => item.id === rows[0]?.shopId)
  if (!shop || !rows.length) return
  if (!templates.value.length) void loadTemplates()
  outreachDialog.value = { kind, shop, rows }
}
function onOutreachCreated(task: OutreachTaskRow) {
  const spark = outreachDialog.value?.spark
  const shopId = outreachDialog.value?.shop.id
  outreachDialog.value = null
  notify(t('creatorHub.outreach.created', { count: task.counts.queued }), 'success')
  // 要授权码的私信任务建好了：记下这些视频「已要码」，留在视频页
  if (spark?.length && shopId) {
    // 弹窗状态是响应式对象，传给主进程前拆成普通对象（不然 IPC 克隆失败）
    void api.sparkRequested({ shopId, videos: spark.map((item) => ({ videoId: item.videoId, creatorId: item.creatorId })) }).then(() => { sparkTick.value += 1 }).catch(fail)
    return
  }
  tab.value = 'outreach'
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
    await api.saveProfile({ shopId: target.shopId, creatorId: detail.value?.crm?.creatorId || target.creatorId || target.handle, ...profile })
    notify(t('creatorHub.messages.profileSaved'), 'success')
    closeDetail()
    await loadTab(tab.value)
  } catch (error) { fail(error) } finally { detailBusy.value = false }
}

function goFromOverview(target: 'samples-review' | 'samples-overdue' | 'costs' | 'shops' | 'fulfillment' | 'inbox') {
  if (target === 'inbox') { goInbox(); return }
  if (target === 'samples-review') { samplePreset.value = { stage: 'pending_review', fulfillment: 'all', token: Date.now() }; tab.value = 'samples' }
  else if (target === 'samples-overdue') { samplePreset.value = { stage: 'all', fulfillment: 'overdue', token: Date.now() }; tab.value = 'samples' }
  else if (target === 'costs' && !selectedShop.value && shops.value.length === 1) { currentShop.value = shops.value[0].id; openTab('costs') }
  else openTab(target)
}

onMounted(() => {
  stopOutreachEvents = api.onOutreachChanged(() => {
    // 群发时一秒能来好几次：攒一下再让各页刷新
    tickTimer ||= setTimeout(() => {
      tickTimer = null
      outreachTick.value += 1
      // 发出去的人在达人广场上标出来
      if (tab.value === 'discover') void loadMarks().catch(() => undefined)
    }, 1000)
  })
  stopInboxEvents = api.onInboxChanged((payload) => {
    inboxTimer ||= setTimeout(() => { inboxTimer = null; void loadInboxSummary() }, 500)
    // 正在看这个店的消息就不用弹了（列表自己会刷新）
    if (!payload.fresh.length || (tab.value === 'outreach' && localStorage.getItem('creatorHub.outreachSub') === 'inbox')) return
    replyNotice.value = { id: Date.now(), shopId: payload.shopId, handles: payload.fresh.slice(0, 3).map((item) => item.handle), count: payload.fresh.length }
    if (replyTimer) clearTimeout(replyTimer)
    replyTimer = setTimeout(() => { replyNotice.value = null }, 12_000)
  })
  stopFontWarm = warmTableFonts(() => pageEl.value)
  void loadInboxSummary()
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
  if (replyTimer) clearTimeout(replyTimer)
  if (tickTimer) clearTimeout(tickTimer)
  if (inboxTimer) clearTimeout(inboxTimer)
  if (pollTimer) clearInterval(pollTimer)
  if (toastTimer) clearTimeout(toastTimer)
})
</script>

<template>
  <div ref="pageEl" class="vg-scope vg-page ch-page" data-testid="creator-hub-page">
    <KmPageHead :title="ut('k_lay_shops_hub_title')" :desc="ut('k_lay_shops_hub_desc')" :icon="Users">
      <select v-model="currentShop" class="vg-select ch-shop-switch" :aria-label="t('creatorHub.shopSwitch')" data-testid="creator-hub-shop-switch">
        <option :value="ALL">{{ t('creatorHub.allShops', { count: shops.length }) }}</option>
        <option v-for="shop in shops" :key="shop.id" :value="shop.id">{{ shop.name }}{{ shop.loginState === 'expired' ? ` · ${t('creatorHub.login.expired')}` : '' }}</option>
      </select>
      <button v-if="selectedShop" class="vg-btn" :disabled="Boolean(busy[selectedShop.id]) || progress[selectedShop.id]?.status === 'running'" data-testid="creator-hub-sync-current" @click="syncShop(selectedShop)">
        <RefreshCw :size="14" :class="{ 'vg-spin': progress[selectedShop.id]?.status === 'running' }" />
        <template v-if="progress[selectedShop.id]?.status === 'running' && progress[selectedShop.id]?.stage">{{ t(`creatorHub.sync.stage.${progress[selectedShop.id]?.stage}`) }} {{ progress[selectedShop.id]?.rows || 0 }}</template>
        <template v-else>{{ t('creatorHub.shops.sync') }}</template>
      </button>
      <button class="vg-btn" data-testid="creator-hub-settings" @click="settingsOpen = true"><Settings2 :size="14" />{{ ut('k_lay_shops_hub_settings_btn') }}</button>
      <button class="vg-btn" :disabled="refreshing" data-testid="creator-hub-refresh" @click="refreshPage"><RefreshCw :size="14" :class="{ 'vg-spin': refreshing }" />{{ t('creatorHub.actions.refresh') }}</button>
    </KmPageHead>

    <KmTabs :model-value="tab" :items="tabs" @update:model-value="openTab"><span v-if="windowText">{{ windowText }}</span></KmTabs>

    <div v-if="!loading && !shops.length && tab !== 'overview'" class="vg-notice vg-notice--accent">
      <Info :size="16" /><span>{{ t('creatorHub.noShopNotice') }}</span>
      <button class="vg-link" @click="settingsOpen = true">{{ t('creatorHub.shops.add') }}</button>
    </div>
    <div v-if="selectedShop?.loginState === 'expired'" class="vg-notice vg-notice--warning ch-login" data-testid="creator-hub-login-expired">
      <AlertTriangle :size="16" /><span>{{ ut('k_lay_shops_hub_expired', [selectedShop.name]) }}</span>
      <button v-if="isOwner()" class="vg-btn vg-btn--sm" @click="cookieDialog = { open: true, shop: selectedShop }">{{ t('creatorHub.shops.updateCookie') }}</button>
      <button class="vg-btn vg-btn--sm" @click="router.push('/shops?tab=accounts')">{{ ut('k_lay_shops_accounts') }}</button>
    </div>

    <ChOverviewPanel v-if="tab === 'overview'" :shop-id="shopFilter" :inbox="inboxSummary" :overview="overview" :shops="currentShop === ALL ? shops : shops.filter((item) => item.id === currentShop)" :show-shops="showShopColumn" @go="goFromOverview" @saved="loadData().catch(fail)" @notify="notify" />
    <ChFindPanel
      v-else-if="tab === 'discover'"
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
    />
    <ChOutreachPanel v-else-if="tab === 'outreach'" :shops="shops" :shop-id="shopFilter" :show-shop="showShopColumn" :tick="outreachTick" :inbox-token="inboxToken" @notify="notify" @go-discover="tab = 'discover'" />
    <ChSamplesPanel
      v-else-if="tab === 'samples'"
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
      @go-costs="goFromOverview('costs')"
      @settings="settingsOpen = true"
      @save-product-cost="saveCost"
      @remove-product-cost="removeCost"
      @reload="loadData().catch(fail)"
    />
    <ChVideosPanel v-else-if="tab === 'videos'" :videos="videos" :loading="shown.videos !== keyOf('videos')" :shops="shops" :show-shop="showShopColumn" :shop-id="shopFilter" :spark-tick="sparkTick" @spark="openSpark" @notify="notify" />
    <ChLedgerPanel
      v-else-if="tab === 'creators' && canLedger"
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
    />
    <ChOrdersPanel v-else :shop-id="shopFilter" :reload-token="ordersToken" :shops="shops" :show-shop="showShopColumn" :window-days="settings.orderWindowDays" />

    <!-- 放在前面：添加店铺、改名、删除的弹窗要盖在它上面 -->
    <ChSettingsDialog
      :open="settingsOpen"
      :shops="shops"
      :progress="progress"
      :busy="busy"
      :settings="settings"
      :saving="savingSettings"
      @close="settingsOpen = false"
      @add="cookieDialog = { open: true, shop: null }"
      @sync="syncShop"
      @verify="verifyShop"
      @open-backend="(shop) => openBackend(shop.id)"
      @update-cookie="(shop) => (cookieDialog = { open: true, shop })"
      @rename="(shop) => (action = { kind: 'rename', shop })"
      @remove="(shop) => (action = { kind: 'remove', shop })"
      @save="saveSettings"
    />
    <ChActionDialog
      :open="Boolean(action)"
      :title="action?.kind === 'remove' ? t('creatorHub.shops.removeTitle') : t('creatorHub.shops.rename')"
      :message="action?.kind === 'remove' ? t('creatorHub.shops.removeConfirm', { name: action?.shop.name }) : ''"
      :confirm-text="action?.kind === 'remove' ? t('creatorHub.shops.remove') : t('creatorHub.actions.save')"
      :danger="action?.kind === 'remove'"
      :input="action?.kind === 'rename' ? action.shop.name : null"
      :busy="actionBusy"
      @close="action = null"
      @confirm="confirmAction"
    />
    <ChCookieDialog :open="cookieDialog.open" :shop="cookieDialog.shop" @close="cookieDialog = { open: false, shop: null }" @imported="onImported" />
    <ChProfileDialog :row="profileRow" :busy="profileBusy" :known-tags="knownTags" @close="profileRow = null" @save="saveProfile" />
    <ChCreatorDetailDialog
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
        </div>
      </Transition>
      <Transition name="vg-toast">
        <div v-if="replyNotice" :key="replyNotice.id" class="vg-scope vg-toast ch-reply-toast" role="status" data-testid="creator-hub-reply-toast">
          <MessageSquareReply :size="16" />
          <span><b>{{ t('creatorHub.inbox.toast.title', { n: replyNotice.count }) }}</b><small>{{ replyNotice.handles.join('、') }}<template v-if="replyNotice.count > replyNotice.handles.length"> {{ t('creatorHub.inbox.toast.more', { n: replyNotice.count - replyNotice.handles.length }) }}</template></small></span>
          <button class="vg-btn vg-btn--sm vg-btn--primary" @click="goInbox(replyNotice.shopId)">{{ t('creatorHub.inbox.toast.open') }}</button>
          <button class="vg-icon-btn" :aria-label="t('creatorHub.actions.close')" @click="replyNotice = null"><X :size="14" /></button>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
