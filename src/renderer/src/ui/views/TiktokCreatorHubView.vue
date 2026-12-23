<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { usePageLoader } from '@/lib/pageCache'
import { AlertCircle, CheckCircle2, Clapperboard, Info, LayoutDashboard, MessageSquareReply, Package, Percent, Receipt, RefreshCw, Send, Store, UserCog, UserSearch, Users, Wallet, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type {
  CreatorHubContact,
  CreatorHubMessageTemplate,
  CreatorHubCreatorDetail,
  CreatorHubCrmRow,
  CreatorHubDiscoverQuery,
  CreatorHubPoolRow,
  CreatorHubFulfillmentReport,
  CreatorHubOrder,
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
import ChCostsPanel from './creator-hub/ChCostsPanel.vue'
import ChCreatorDetailDialog from './creator-hub/ChCreatorDetailDialog.vue'
import ChLedgerPanel from './creator-hub/ChLedgerPanel.vue'
import ChFindPanel from './creator-hub/ChFindPanel.vue'
import ChFulfillmentPanel from './creator-hub/ChFulfillmentPanel.vue'
import ChOrdersPanel from './creator-hub/ChOrdersPanel.vue'
import ChOverviewPanel from './creator-hub/ChOverviewPanel.vue'
import ChProfileDialog from './creator-hub/ChProfileDialog.vue'
import ChSamplesPanel from './creator-hub/ChSamplesPanel.vue'
import ChShopsPanel from './creator-hub/ChShopsPanel.vue'
import ChVideosPanel from './creator-hub/ChVideosPanel.vue'
import ChZaloDialog from './creator-hub/ChZaloDialog.vue'
import { creatorHubError, loadMoneyRates, type CreatorDetailTarget, type DetailSavePayload } from './creator-hub/creatorHubFormat'
import './creator-hub/creator-hub.css'
import './creator-hub/creator-outreach.css'
import './creator-hub/creator-ledger.css'
import { sparkMessageFor, sparkVideoLabel, type LedgerRow } from '../../../../shared/creatorLedger'

type Tab = 'overview' | 'discover' | 'outreach' | 'fulfillment' | 'samples' | 'videos' | 'creators' | 'orders' | 'costs' | 'shops'
type SamplePreset = { stage?: string; fulfillment?: string; token: number } | null
const TABS: Tab[] = ['overview', 'discover', 'outreach', 'fulfillment', 'samples', 'videos', 'creators', 'orders', 'costs', 'shops']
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

const storedTab = readStored(TAB_KEY, 'overview') as Tab
const tab = ref<Tab>(TABS.includes(storedTab) ? storedTab : 'overview')
const currentShop = ref(readStored(SHOP_KEY, ALL))
const shops = ref<CreatorHubShop[]>([])
const samples = ref<CreatorHubSample[]>([])
const costs = ref<CreatorHubProductCost[]>([])
const report = ref<CreatorHubFulfillmentReport | null>(null)
const overview = ref<CreatorHubOverview | null>(null)
const videos = ref<Array<CreatorHubVideo & { sampleId?: string }>>([])
const crmRows = ref<CreatorHubCrmRow[]>([])
const orders = ref<CreatorHubOrder[]>([])
const settings = ref<CreatorHubSettings>({ ...CREATOR_HUB_DEFAULT_SETTINGS })
const progress = ref<Record<string, CreatorHubSyncProgress | null>>({})
const busy = ref<Record<string, string>>({})
const loading = ref(true)
const savingSettings = ref(false)
const savingCost = ref('')
const samplePreset = ref<SamplePreset>(null)
const cookieDialog = ref<{ open: boolean; shop: CreatorHubShop | null }>({ open: false, shop: null })
const action = ref<{ kind: 'rename' | 'remove'; shop: CreatorHubShop } | null>(null)
const actionBusy = ref(false)
const profileRow = ref<CreatorHubCrmRow | null>(null)
const profileBusy = ref(false)
const poolRows = ref<CreatorHubPoolRow[]>([])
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
const marks = ref<Record<string, OutreachMark>>({})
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
let marksTimer: ReturnType<typeof setTimeout> | null = null

const tabs = computed(() => [
  { key: 'overview' as Tab, icon: LayoutDashboard, label: t('creatorHub.tabs.overview') },
  { key: 'discover' as Tab, icon: UserSearch, label: t('creatorHub.tabs.discover'), count: poolRows.value.length },
  { key: 'outreach' as Tab, icon: Send, label: t('creatorHub.outreach.tab') },
  { key: 'fulfillment' as Tab, icon: Percent, label: t('creatorHub.tabs.fulfillment') },
  { key: 'samples' as Tab, icon: Package, label: t('creatorHub.tabs.samples'), count: samples.value.length },
  { key: 'videos' as Tab, icon: Clapperboard, label: t('creatorHub.tabs.videos') },
  { key: 'creators' as Tab, icon: UserCog, label: t('creatorHub.tabs.creators') },
  { key: 'orders' as Tab, icon: Receipt, label: t('creatorHub.tabs.orders') },
  { key: 'costs' as Tab, icon: Wallet, label: t('creatorHub.tabs.costs') },
  { key: 'shops' as Tab, icon: Store, label: t('creatorHub.tabs.shops'), count: shops.value.length },
])
const shopFilter = computed(() => (currentShop.value === ALL ? undefined : currentShop.value))
const selectedShop = computed(() => shops.value.find((item) => item.id === currentShop.value) || null)
const showShopColumn = computed(() => currentShop.value === ALL && shops.value.length > 1)
const anyRunning = computed(() => Object.values(progress.value).some((item) => item?.status === 'running'))
const knownTags = computed(() => [...new Set([...crmRows.value, ...poolRows.value].flatMap((row) => row.tags))].sort())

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
  void loadMoneyRates(shops.value)
  if (currentShop.value !== ALL && !shops.value.some((item) => item.id === currentShop.value)) currentShop.value = ALL
}
/** Sample-based data is small and shared by several tabs; the heavier lists load with their tab. */
const dataLoader = usePageLoader()
const tabLoaders = { overview: usePageLoader(), discover: usePageLoader(), videos: usePageLoader(), creators: usePageLoader(), orders: usePageLoader() }
async function loadData() {
  const shopId = shopFilter.value
  const base = dataLoader.run(`creator:base:${shopId || ''}`, () => Promise.all([api.listSamples(shopId), api.listCosts(shopId), api.getFulfillment(shopId)]), ([sampleRows, costRows, fulfillment]) => {
    samples.value = sampleRows
    costs.value = costRows
    report.value = fulfillment
    settings.value = fulfillment.settings
  })
  await Promise.all([base, loadTab(tab.value)])
}
async function loadTab(value: Tab) {
  const shopId = shopFilter.value
  const key = `creator:${value}:${shopId || ''}`
  if (value === 'overview') await tabLoaders.overview.run(key, () => api.getOverview(shopId), (result) => { overview.value = result })
  else if (value === 'discover') await Promise.all([tabLoaders.discover.run(key, () => api.listPool(shopId), (rows) => { poolRows.value = rows }), loadMarks()])
  else if (value === 'videos') await tabLoaders.videos.run(key, () => api.listVideos(shopId), (rows) => { videos.value = rows })
  else if (value === 'creators') await tabLoaders.creators.run(key, () => api.listCrm(shopId), (rows) => { crmRows.value = rows })
  else if (value === 'orders') await tabLoaders.orders.run(key, () => api.listOrders(shopId), (rows) => { orders.value = rows })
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
watch(tab, (value) => { store(TAB_KEY, value); void loadTab(value).catch(fail) })

async function pollProgress() {
  const ids = shops.value.map((item) => item.id)
  const entries = await Promise.all(ids.map(async (id) => [id, await api.getSyncProgress(id)] as const))
  const wasRunning = anyRunning.value
  progress.value = Object.fromEntries(entries)
  if (wasRunning && !anyRunning.value) await refreshAll()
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
      notify(
        failed.length
          ? t('creatorHub.messages.syncedPartly', { name: shop.name, stages: failed.map((stage) => t(`creatorHub.sync.stage.${stage}`)).join(', ') })
          : t('creatorHub.messages.syncedAll', { name: shop.name, samples: rows.samples || 0, creators: rows.creators || 0, videos: rows.videos || 0, orders: rows.orders || 0 }),
        failed.length ? 'error' : 'success',
      )
    } finally {
      await pollProgress()
      await refreshAll()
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
async function saveCost(payload: { shopId: string; productId: string; productTitle?: string; unitCost: number; shippingCost: number }) {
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
    crmRows.value = await api.listCrm(shopFilter.value)
    void ledgerPanel.value?.load()
  } catch (error) { fail(error) } finally { profileBusy.value = false }
}
/** 达人库（一本账）里点「编辑」：标签 / 备注 / 拉黑还是用原来的资料弹窗 */
const ledgerPanel = ref<{ load: () => Promise<void> } | null>(null)
async function editFromLedger(key: string) {
  if (!crmRows.value.length) crmRows.value = await api.listCrm(shopFilter.value).catch(() => [])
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
    poolRows.value = await api.listPool(shopFilter.value)
    if (result.stopped) await loadShops().catch(() => undefined)
  } catch (error) {
    fail(error)
    await loadShops().catch(() => undefined)
  } finally { searching.value = false }
}
async function reloadPool() {
  try { poolRows.value = await api.listPool(shopFilter.value) } catch (error) { fail(error) }
}
async function starPool(ids: string[], starred: boolean) {
  if (!ids.length) return
  try {
    await api.setPoolStar({ ids, starred })
    poolRows.value = await api.listPool(shopFilter.value)
    if (detailTarget.value) await loadDetail()
  } catch (error) { fail(error) }
}
async function removePool(ids: string[]) {
  if (!ids.length) return
  try {
    const result = await api.removePool(ids)
    notify(t('creatorHub.messages.poolRemoved', { count: result.count }), 'success')
    poolRows.value = await api.listPool(shopFilter.value)
  } catch (error) { fail(error) }
}
async function loadDetail() {
  const target = detailTarget.value
  if (!target) return
  detailLoading.value = true
  try {
    const value = await api.getCreatorDetail({ shopId: target.shopId, creatorId: target.creatorId, handle: target.handle })
    if (detailTarget.value === target) detail.value = value
  } catch (error) { fail(error) } finally { detailLoading.value = false }
}
function openDetail(target: CreatorDetailTarget) {
  detailTarget.value = target
  detail.value = null
  void loadDetail()
}
function closeDetail() {
  detailTarget.value = null
  detail.value = null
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
    poolRows.value = await api.listPool(shopFilter.value)
  } catch (error) { fail(error) } finally { fetchingContacts.value = false }
}
/** 我们发过邀约 / 私信的达人（达人广场「合作情况」用） */
async function loadMarks() {
  const list = await api.outreachMarks(shopFilter.value)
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
    if (tab.value === 'discover') poolRows.value = await api.listPool(shopFilter.value)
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
function zaloFromDetail() {
  const target = detailTarget.value
  if (target) openZalo({ ...target, followers: detail.value?.pool?.followers }, detail.value?.contact)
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
  else if (target === 'costs' && !selectedShop.value && shops.value.length === 1) { currentShop.value = shops.value[0].id; tab.value = 'costs' }
  else tab.value = target
}

onMounted(() => {
  stopOutreachEvents = api.onOutreachChanged(() => {
    outreachTick.value += 1
    // 发出去的人在达人广场上标出来；攒一下再读，别一直读
    if (tab.value === 'discover' && !marksTimer) marksTimer = setTimeout(() => { marksTimer = null; void loadMarks().catch(() => undefined) }, 2000)
  })
  stopInboxEvents = api.onInboxChanged((payload) => {
    void loadInboxSummary()
    // 正在看这个店的消息就不用弹了（列表自己会刷新）
    if (!payload.fresh.length || (tab.value === 'outreach' && localStorage.getItem('creatorHub.outreachSub') === 'inbox')) return
    replyNotice.value = { id: Date.now(), shopId: payload.shopId, handles: payload.fresh.slice(0, 3).map((item) => item.handle), count: payload.fresh.length }
    if (replyTimer) clearTimeout(replyTimer)
    replyTimer = setTimeout(() => { replyNotice.value = null }, 12_000)
  })
  void loadInboxSummary()
  void refreshAll().then(() => {
    // 提前打开选中店铺的隐藏后台页，点进「选达人 · 达人广场」时第一页能快几秒（只读）
    const shop = selectedShop.value
    if (shop && shop.loginState === 'valid' && tab.value !== 'discover') void api.marketWarm(shop.id).catch(() => undefined)
    return pollProgress()
  })
  pollTimer = setInterval(() => { if (anyRunning.value) void pollProgress().catch(() => undefined) }, 1500)
})
onBeforeUnmount(() => {
  stopOutreachEvents?.()
  stopInboxEvents?.()
  if (replyTimer) clearTimeout(replyTimer)
  if (marksTimer) clearTimeout(marksTimer)
  if (pollTimer) clearInterval(pollTimer)
  if (toastTimer) clearTimeout(toastTimer)
})
</script>

<template>
  <div class="vg-scope vg-page ch-page" data-testid="creator-hub-page">
    <header class="vg-page-head">
      <span class="vg-page-head__icon"><Users :size="20" /></span>
      <div class="vg-page-head__text">
        <h1>{{ t('creatorHub.title') }}</h1>
        <p>{{ t('creatorHub.subtitle') }}</p>
      </div>
      <div class="vg-page-head__actions">
        <label class="ch-shop-switch">
          <Store :size="15" class="vg-muted" />
          <select v-model="currentShop" class="vg-select" :aria-label="t('creatorHub.shopSwitch')" data-testid="creator-hub-shop-switch">
            <option :value="ALL">{{ t('creatorHub.allShops', { count: shops.length }) }}</option>
            <option v-for="shop in shops" :key="shop.id" :value="shop.id">{{ shop.name }}{{ shop.loginState === 'expired' ? ` · ${t('creatorHub.login.expired')}` : '' }}</option>
          </select>
        </label>
        <button v-if="selectedShop" class="vg-btn vg-btn--sm vg-btn--soft" :disabled="Boolean(busy[selectedShop.id]) || progress[selectedShop.id]?.status === 'running'" @click="syncShop(selectedShop)">
          <RefreshCw :size="13" :class="{ 'vg-spin': progress[selectedShop.id]?.status === 'running' }" />
          <template v-if="progress[selectedShop.id]?.status === 'running' && progress[selectedShop.id]?.stage">{{ t(`creatorHub.sync.stage.${progress[selectedShop.id]?.stage}`) }} {{ progress[selectedShop.id]?.rows || 0 }}</template>
          <template v-else>{{ t('creatorHub.shops.sync') }}</template>
        </button>
        <button class="vg-btn vg-btn--sm vg-btn--outline" :title="t('creatorHub.actions.refresh')" @click="refreshAll"><RefreshCw :size="13" />{{ t('creatorHub.actions.refresh') }}</button>
      </div>
    </header>

    <nav class="vg-tabs" role="tablist">
      <button v-for="item in tabs" :key="item.key" class="vg-tabs__btn" :class="{ 'is-active': tab === item.key }" role="tab" :aria-selected="tab === item.key" :data-testid="`creator-hub-tab-${item.key}`" @click="tab = item.key">
        <component :is="item.icon" :size="15" />{{ item.label }}<span v-if="item.count" class="vg-count">{{ item.count }}</span>
      </button>
    </nav>

    <div v-if="!loading && !shops.length && tab !== 'shops' && tab !== 'overview'" class="vg-notice vg-notice--accent">
      <Info :size="16" /><span>{{ t('creatorHub.noShopNotice') }}</span>
      <button class="vg-link" @click="tab = 'shops'">{{ t('creatorHub.shops.add') }}</button>
    </div>

    <ChOverviewPanel v-if="tab === 'overview'" :inbox="inboxSummary" :overview="overview" :shops="currentShop === ALL ? shops : shops.filter((item) => item.id === currentShop)" :show-shops="showShopColumn" @go="goFromOverview" />
    <ChFindPanel
      v-else-if="tab === 'discover'"
      :pool-rows="poolRows"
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
    />
    <ChOutreachPanel v-else-if="tab === 'outreach'" :shops="shops" :shop-id="shopFilter" :show-shop="showShopColumn" :tick="outreachTick" :inbox-token="inboxToken" @notify="notify" @go-discover="tab = 'discover'" />
    <ChFulfillmentPanel v-else-if="tab === 'fulfillment'" :report="report" :shops="shops" :show-shop="showShopColumn" :saving-settings="savingSettings" @save-settings="saveSettings" />
    <ChSamplesPanel
      v-else-if="tab === 'samples'"
      :samples="samples"
      :costs="costs"
      :settings="settings"
      :shops="shops"
      :show-shop="showShopColumn"
      :preset="samplePreset"
      :shop-id="shopFilter"
      :tick="outreachTick"
      @save-cost="saveSampleCost"
      @open="openBackend"
      @notify="notify"
      @go-tasks="tab = 'outreach'"
      @go-costs="goFromOverview('costs')"
      @reload="loadData().catch(fail)"
    />
    <ChVideosPanel v-else-if="tab === 'videos'" :videos="videos" :shops="shops" :show-shop="showShopColumn" :shop-id="shopFilter" :spark-tick="sparkTick" @spark="openSpark" @notify="notify" />
    <ChLedgerPanel
      v-else-if="tab === 'creators'"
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
    <ChOrdersPanel v-else-if="tab === 'orders'" :orders="orders" :shops="shops" :show-shop="showShopColumn" :window-days="settings.orderWindowDays" />
    <template v-else-if="tab === 'costs'">
      <ChCostsPanel v-if="selectedShop" :shop-id="selectedShop.id" :shops="shops" :samples="samples" :costs="costs" :saving="savingCost" @save="saveCost" @remove="removeCost" />
      <div v-else class="vg-card vg-empty">
        <span class="vg-empty__icon"><Store :size="26" /></span>
        <h3>{{ t('creatorHub.costs.pickShopTitle') }}</h3>
        <p>{{ t('creatorHub.costs.pickShopDesc') }}</p>
      </div>
    </template>
    <ChShopsPanel
      v-else
      :shops="shops"
      :progress="progress"
      :busy="busy"
      :settings="settings"
      :saving-settings="savingSettings"
      @add="cookieDialog = { open: true, shop: null }"
      @sync="syncShop"
      @verify="verifyShop"
      @open="(shop) => openBackend(shop.id)"
      @update-cookie="(shop) => (cookieDialog = { open: true, shop })"
      @rename="(shop) => (action = { kind: 'rename', shop })"
      @remove="(shop) => (action = { kind: 'remove', shop })"
      @save-settings="saveSettings"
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
