<script setup lang="ts">
// 达人账：一人一行，花了多少、收回多少、下一步做什么；上面一行小字是合计。
// 自动名单和我的名单收在「名单」按钮里；也能切到「阶段看板」看每一步卡了多少人。都是本地数据算的，不往平台写东西。
import { computed, onActivated, onBeforeUnmount, onDeactivated, ref, shallowRef, watch } from 'vue'
import { ArrowDownUp, Ban, Bell, ChevronDown, CircleOff, Clock, Crown, Download, Ellipsis, Eye, Filter, FolderPlus, Kanban, ListChecks, MessageCircle, Package, Pencil, Plus, RefreshCw, Repeat2, Search, Send, Sparkles, TrendingUp, Users, UserX, Video, Wallet, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { vNeed } from '@/lib/teamNeed'
import { has } from '@/lib/teamAccess'
import { vFloatMenu } from '@/lib/floatMenu'
import { useChDialog } from './useChDialog'
import type { CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import { inSmartList as inSmart, isQuiet, LEDGER_STAGES, ledgerAction, ledgerTotals, matchFilter as matches, withRepeat, type LedgerAction, type LedgerFilter, type LedgerRow, type LedgerSmartList, type LedgerStage } from '../../../../../shared/creatorLedger'
import { brokenAvatars } from './brokenAvatars'
import { useOwnAccounts } from './ownAccounts'
import ChIndexHint from './ChIndexHint.vue'
import ChPager from './ChPager.vue'
import ChLedgerBoard from './ChLedgerBoard.vue'
import ChLedgerDialog from './ChLedgerDialog.vue'
import ChLevelRulesDialog from './ChLevelRulesDialog.vue'
import ChStatLine, { type StatItem } from './ChStatLine.vue'
import { rememberPage, usePageLoader } from '../../../lib/pageCache'
import { MONEY_DAYS } from '../../../../../shared/creatorMoney'
import { timesText, useMoneyDays } from './creatorMoneyDays'
import { initialOf, creatorHubError, formatCount, formatDate, formatMoney, formatMoneyShort, formatPercent, moneyPlanOf, rateTone, shopMoney } from './creatorHubFormat'

const { isOwn } = useOwnAccounts()
type Page = Awaited<ReturnType<typeof window.api.tiktokCreatorHub.ledgerList>>
type View = 'lists' | 'board'
type SortKey = 'net' | 'gmv' | 'roi' | 'invest' | 'rangeOrders' | 'samplesShipped' | 'platformRate' | 'sampleCost' | 'commission' | 'productCost' | 'adSpend' | 'lastVideoAt'
const MONEY_SORTS: SortKey[] = ['net', 'gmv', 'invest', 'sampleCost', 'commission', 'productCost', 'adSpend']
/** 名单里再分：赚钱的 / 停更的 / 亏钱的 / 算不准的 */
type Pick = 'all' | 'earn' | 'quiet' | 'lose' | 'unsure'
const PICKS: Pick[] = ['all', 'earn', 'quiet', 'lose', 'unsure']

const props = defineProps<{ shops: CreatorHubShop[]; shopId?: string; showShop: boolean }>()
const emit = defineEmits<{
  invite: [rows: CreatorHubPoolRow[]]
  message: [rows: CreatorHubPoolRow[]]
  edit: [key: string]
  profile: [row: LedgerRow]
  notify: [text: string, tone: 'success' | 'error' | 'info']
  go: [target: 'groups' | 'samples' | 'nudge' | 'money' | 'costs' | 'videos' | 'lists', who?: string]
}>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const VIEW_KEY = 'creatorHub.ledgerView'
const LIST_KEY = 'creatorHub.ledgerList'
const view = ref<View>(localStorage.getItem(VIEW_KEY) === 'board' ? 'board' : 'lists')
const active = ref(localStorage.getItem(LIST_KEY) || 'all')
const only = ref<Pick>('all')
const level = ref<'' | 'A' | 'B' | 'C'>('')
const router = useRouter()
watch(view, (value) => localStorage.setItem(VIEW_KEY, value))
watch(active, (value) => localStorage.setItem(LIST_KEY, value))

const data = shallowRef<Page | null>(null)
/** 和总览共用：看近 7 / 30 / 90 天的账 */
const days = useMoneyDays()
const loader = usePageLoader()
const loading = loader.loading
const loadError = ref('')
const q = ref('')
const boardList = ref('all')
const sort = ref<{ key: SortKey; dir: 1 | -1 }>({ key: 'net', dir: -1 })
const page = ref(1)
const pageSize = ref(50)
const selected = ref<Set<string>>(new Set())
const detailKey = ref<string | null>(null)
const rulesOpen = ref(false)
const filterDlg = ref<{ open: boolean; name: string; filter: LedgerFilter }>({ open: false, name: '', filter: {} })

const cacheKey = () => `creator:ledger:${props.shopId || ''}:${days.value}`
async function load() {
  loadError.value = ''
  try {
    await loader.run(cacheKey(), () => api.ledgerList(props.shopId, days.value), (value) => { data.value = value })
  } catch (error) {
    loadError.value = creatorHubError(error, t)
    emit('notify', loadError.value, 'error')
  }
}
// 换店、换天数：别让上一个店的数字留在新店名下
watch([() => props.shopId, days], ([shop], before) => {
  if (!before || shop !== before[0]) { selected.value = new Set(); data.value = null }
  void load()
}, { immediate: true })
/** 只改动过的几行：名单里的人数跟着算，不整张重读。正在读的那份可能是改之前的，就再读一遍 */
function patch(change: (page: Page) => Partial<Page>) {
  if (!data.value || loader.loading.value) { void load(); return }
  const next = { ...data.value, ...change(data.value) }
  next.smart = next.smart.map((item) => ({ ...item, count: next.rows.filter((row) => inSmart(row, item.id)).length }))
  next.lists = next.lists.map((list) => ({ ...list, count: list.filter ? next.rows.filter((row) => !row.blocked && matches(row, list.filter!)).length : (next.members[list.id] || []).length }))
  data.value = next
  rememberPage(cacheKey(), next)
}
const patchRows = (keys: Iterable<string>, change: (row: LedgerRow) => LedgerRow) => {
  const hit = new Set(keys)
  patch((page) => ({ rows: page.rows.map((row) => (hit.has(row.key) ? change(row) : row)) }))
}
defineExpose({ load, clearSelection: () => { selected.value = new Set() }, patchProfile: (key: string, value: { tags: string[]; blocked: boolean }) => patchRows([key], (row) => ({ ...row, ...value, blockHint: row.blockHint && !value.blocked })) })
// 切到别的页再回来：筛选、勾选都还在，数字悄悄更新
let shownOnce = false
onActivated(() => { if (shownOnce) void load(); shownOnce = true })

const rows = computed(() => data.value?.rows || [])
const byKey = computed(() => new Map(rows.value.map((row) => [row.key, row])))
const smartIcons: Record<LedgerSmartList, unknown> = { sold30: TrendingUp, repeat: Crown, roi3: Package, noVideo: Video, repliedNoDeal: MessageCircle, bigNoSale: UserX }

/** 名单 id → 名单里的人 */
function membersOf(id: string): LedgerRow[] {
  const page = data.value
  if (!page) return []
  if (id === 'all') return rows.value.filter((row) => !row.blocked && (row.stage !== 'todo' || row.repeat))
  if (id === 'blocked') return rows.value.filter((row) => row.blocked)
  const smart = page.smart.find((item) => item.id === id)
  if (smart) return rows.value.filter((row) => inSmart(row, smart.id))
  const list = page.lists.find((item) => item.id === id)
  if (!list) return []
  if (list.filter) return rows.value.filter((row) => !row.blocked && matches(row, list.filter!))
  const keys = new Set(page.members[id] || [])
  return rows.value.filter((row) => keys.has(row.key))
}

const FIXED = ['all', 'blocked']
const activeName = computed(() => {
  const page = data.value
  if (!page) return ''
  if (FIXED.includes(active.value)) return t(`creatorHub.ledger.fixed.${active.value}`)
  if (page.smart.some((item) => item.id === active.value)) return t(`creatorHub.ledger.smart.${active.value}`)
  return page.lists.find((item) => item.id === active.value)?.name || t('creatorHub.ledger.fixed.all')
})
const activeInfo = computed(() => data.value?.smart.find((item) => item.id === active.value) || data.value?.lists.find((item) => item.id === active.value))
watch(data, (page) => {
  if (page && !FIXED.includes(active.value) && !page.smart.some((item) => item.id === active.value) && !page.lists.some((item) => item.id === active.value)) active.value = 'all'
})

const now = computed(() => (data.value ? Date.now() : 0))
const members = computed(() => membersOf(active.value))
const inPick = (row: LedgerRow, pick: Pick) => pick === 'all' || (pick === 'quiet' ? isQuiet(row, now.value) : pick === 'unsure' ? row.costMissing : pick === 'lose' ? row.net < 0 : row.net > 0 && !row.costMissing)
/** 等级、搜索先筛好，分段上的人数跟着变 */
const searched = computed(() => {
  const text = q.value.trim().toLowerCase()
  return members.value.filter((row) => (!level.value || row.level === level.value) && (!text || `${row.handle} ${row.nickname} ${row.tags.join(' ')}`.toLowerCase().includes(text)))
})
const pickCounts = computed(() => Object.fromEntries(PICKS.map((pick) => [pick, searched.value.reduce((n, row) => n + Number(inPick(row, pick)), 0)])) as Record<Pick, number>)
const filtered = computed(() => {
  const list = searched.value.filter((row) => inPick(row, only.value))
  const key = sort.value.key
  // 几个店币种不一样时换成同一个币种再比
  const plan = moneyPlanOf(list.map((row) => row.shopId), props.shops)
  const value = (row: LedgerRow) => (MONEY_SORTS.includes(key) ? row[key]! * plan.factor(row.shopId) : row[key])
  // 没有倍数、没读到履约率、没有视频的，怎么排都放最后
  return list.sort((a, b) => {
    const [x, y] = [value(a), value(b)]
    if (x == null || y == null) return x == null && y == null ? b.gmv - a.gmv : x == null ? 1 : -1
    return (x - y) * sort.value.dir || b.gmv - a.gmv
  })
})
const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
watch([active, only, level, q, sort], () => { page.value = 1 })
watch(active, () => { selected.value = new Set() })

const boardRows = computed(() => {
  const text = q.value.trim().toLowerCase()
  const base = boardList.value === 'all' ? rows.value : membersOf(boardList.value)
  return base.filter((row) => !row.blocked && (!text || `${row.handle} ${row.nickname}`.toLowerCase().includes(text)))
})

/* ---------- 金额（多个店铺币种不一样时换成人民币） */
const money = (row: LedgerRow, value: number) => formatMoneyShort(value, shopMoney(props.shops, row.shopId))
const sumPlan = computed(() => moneyPlanOf(filtered.value.map((row) => row.shopId), props.shops))
const totals = computed(() => ledgerTotals(filtered.value, (row) => sumPlan.value.factor(row.shopId)))
const sum = (value: number) => formatMoneyShort(value, sumPlan.value.currency)
const sumFull = (value: number) => formatMoney(value, sumPlan.value.currency)
/** 合计里除了钱的几个数 */
const counts = computed(() => {
  const out = { orders: 0, samples: 0, posted: 0, late: 0, missingGmv: 0 }
  for (const row of filtered.value) {
    out.orders += row.rangeOrders ?? row.orders
    out.samples += row.samples
    out.posted += row.samplesPosted || 0
    out.late += row.noVideo
    out.missingGmv += (row.missingGmv || 0) * sumPlan.value.factor(row.shopId)
  }
  return out
})
const stats = computed<StatItem[]>(() => {
  const all = totals.value
  const due = counts.value.posted + counts.value.late
  const out: StatItem[] = [
    { key: 'gmv', label: t('creatorHub.ledger.sum.gmv'), value: sum(all.gmv), title: sumFull(all.gmv) },
    { key: 'orders', label: t('creatorHub.ledger.line.orders'), value: formatCount(counts.value.orders), sub: t('creatorHub.ledger.line.orderUnit') },
    { key: 'invest', label: t('creatorHub.money.invest'), value: sum(all.invest), title: `${t('creatorHub.ledger.col.sampleCost')} ${sumFull(all.sampleCost)} · ${t('creatorHub.ledger.col.commission')} ${sumFull(all.commission)} · ${t('creatorHub.money.adSpend')} ${sumFull(all.adSpend)}` },
    { key: 'net', label: t(all.costMissing ? 'creatorHub.money.netMost' : 'creatorHub.money.net'), value: sum(all.net), tone: all.net < 0 ? 'bad' : undefined, title: `${sumFull(all.net)}\n${t('creatorHub.money.productCost')} ${sumFull(all.productCost)} · ${t('creatorHub.money.fee')} ${sumFull(all.fee)}\n${t('creatorHub.ledger.netRule')}` },
    { key: 'roi', label: t('creatorHub.money.roi'), value: timesText(all.roi), tone: all.roi != null && all.roi < 1 ? 'bad' : undefined, title: t('creatorHub.money.rule') },
    { key: 'samples', label: t('creatorHub.ledger.line.samples'), value: formatCount(counts.value.samples), sub: t('creatorHub.samples.line.unit') },
    { key: 'rate', label: t('creatorHub.fulfillment.colRate'), value: due ? formatPercent(counts.value.posted / due, 0) : '–', title: t('creatorHub.fulfillment.rateHint') },
  ]
  if (has('seeProfit') && all.gmv > 0 && counts.value.missingGmv / all.gmv >= 0.005) out.push({ key: 'missing', label: '', value: formatPercent(counts.value.missingGmv / all.gmv, 0), sub: t('creatorHub.ledger.line.missing'), tone: 'warn', go: () => emit('go', 'money') })
  return out
})
const roiTone = (roi?: number) => (roi != null && roi < 1 ? 'is-bad' : '')
const fullMoney = (row: LedgerRow, value: number) => formatMoney(value, shopMoney(props.shops, row.shopId))
const levelTone = { A: 'success', B: 'info', C: 'warning' }
const recent = (row: LedgerRow) => Boolean(row.levelAt && Date.now() - row.levelAt < 7 * 86_400_000 && row.levelPrev && row.levelPrev !== row.level)
const isUp = (row: LedgerRow) => (row.levelPrev || 'C') > row.level
/** 为什么是这个等级；最近 7 天变过的说清是升是降 */
function levelText(row: LedgerRow) {
  const why = row.levelWhy
  if (!why) return ''
  const moved = why.kind !== 'manual' && recent(row)
  const need = why.need != null && why.kind !== 'roi' ? money(row, why.need) : why.need
  // 从 A 掉下来的：差在哪比「发过视频」有用
  const lost = moved && row.levelPrev === 'A' && (why.kind === 'sold' || why.kind === 'score') && why.need != null
  const text = lost ? t('creatorHub.ledger.why.lost', { n: money(row, why.value || 0), need })
    : t(`creatorHub.ledger.why.${why.kind === 'score' ? (row.level === 'C' ? 'below' : 'score') : why.kind}`, { n: why.kind === 'gmv' ? money(row, why.value || 0) : why.value, need })
  return moved ? t(isUp(row) ? 'creatorHub.ledger.why.up' : 'creatorHub.ledger.why.down', { text }) : text
}

const investText = (row: LedgerRow) => [['creatorHub.ledger.col.sampleCost', row.sampleCost], ['creatorHub.ledger.col.commission', row.commission], ['creatorHub.money.adSpend', row.adSpend]].map(([key, value]) => `${t(String(key))} ${fullMoney(row, Number(value))}`).join(' · ')
/* ---------- 最近视频、下一步 */
const agoText = (at: number) => { const n = Math.max(0, Math.floor((now.value - at) / 86_400_000)); return n ? t('creatorHub.ledger.line.daysAgo', { n }) : t('creatorHub.ledger.line.today') }
/** 每位达人和哪几家店有过往来：在一家卖得好、同地区另一家还没找过的，能直接邀过去 */
const known = computed(() => {
  const map = new Map<string, Set<string>>()
  for (const row of rows.value) if (row.stage !== 'todo' || row.blocked) map.set(row.creatorId, (map.get(row.creatorId) ?? new Set()).add(row.shopId))
  return map
})
function nextShop(row: LedgerRow) {
  // 只看一家店时不知道别家有没有找过他，不乱建议
  if (props.shopId || !/^\d+$/.test(row.creatorId)) return undefined
  const mine = props.shops.find((shop) => shop.id === row.shopId)
  return props.shops.find((shop) => shop.id !== row.shopId && shop.loginState === 'valid' && shop.region === mine?.region && !known.value.get(row.creatorId)?.has(shop.id))
}
const actionIcons: Record<LedgerAction, unknown> = { askCode: Bell, newStyle: Sparkles, otherShop: Send, comeBack: Repeat2, fillCost: Wallet, stopAds: CircleOff, nudgeVideo: Video, tryOther: Package, drop: Ban, followUp: MessageCircle, invite: Send }
const actions = computed(() => new Map(paged.value.map((row) => {
  const shop = nextShop(row)
  const kind = ledgerAction(row, now.value, Boolean(shop))
  // 看不到成本的员工填不了进价
  return [row.key, kind && (kind !== 'fillCost' || has('seeProfit')) ? { kind, shop, text: t(`creatorHub.ledger.act.${kind}`, { shop: shop?.name }) } : undefined] as const
})))
function runAction(row: LedgerRow) {
  const act = actions.value.get(row.key)
  if (!act) return
  if (act.kind === 'askCode') emit('go', 'videos', row.handle)
  else if (act.kind === 'nudgeVideo') emit('go', 'nudge', row.handle)
  else if (act.kind === 'fillCost') emit('go', (row.missingGmv || 0) > 0 ? 'money' : 'costs')
  else if (act.kind === 'stopAds') void router.push('/plugins/tiktok-gmv-max-optimizer')
  else if (act.kind === 'drop') emit('edit', row.key)
  else if (act.kind === 'comeBack' || act.kind === 'followUp') send('message', [row])
  else if (act.kind === 'otherShop') emit('invite', [{ ...toPool(row), id: `${act.shop!.id}:${row.creatorId}`, shopId: act.shop!.id, collaborated: false }])
  else send('invite', [row])
}

/* ---------- 导出现在筛出来的这些人 */
const exporting = ref(false)
async function exportRows() {
  if (exporting.value || !filtered.value.length) return
  exporting.value = true
  try {
    const plan = sumPlan.value
    const cash = (row: LedgerRow, value: number) => Math.round(value * plan.factor(row.shopId) * 100) / 100
    const unit = (text: string) => `${text} (${plan.currency})`
    const c = (key: string) => t(`creatorHub.ledger.col.${key}`)
    const header = [c('creator'), '@', t('creatorHub.samples.colShop'), t('creatorHub.samples.review.colFollowers'), c('level'), unit(t('creatorHub.ledger.sum.gmv')), t('creatorHub.ledger.line.orders'), c('sent'), c('posted'), t('creatorHub.samples.colPlatformRate'), unit(c('sampleSpend')), unit(c('commission')), unit(c('goodsCost')), unit(t('creatorHub.money.fee')), unit(c('ads')), unit(t('creatorHub.money.invest')), unit(c('net')), t('creatorHub.money.col.roi'), c('lastVideo'), t('creatorHub.money.partial')]
    const out = filtered.value.map((row) => [row.nickname || row.handle, row.handle, shopNames.value.get(row.shopId) || '', row.followers, row.level, cash(row, row.gmv), row.rangeOrders ?? row.orders, row.samplesShipped, row.samplesPosted || 0, row.platformRate != null ? formatPercent(row.platformRate, 0) : '', cash(row, row.sampleCost), cash(row, row.commission), cash(row, row.productCost), cash(row, row.fee), cash(row, row.adSpend), cash(row, row.invest), cash(row, row.net), row.roi != null ? timesText(row.roi) : '', row.lastVideoAt ? formatDate(row.lastVideoAt) : '', row.costMissing ? t('creatorHub.money.lackCost') : ''])
    const result = await api.exportCreators({ fileName: `${t('creatorHub.tabs.effect')}-${activeName.value}`, format: 'xlsx', header, rows: out })
    if (result.saved) emit('notify', t('creatorHub.find.export.done', { count: result.count }), 'success')
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') } finally { exporting.value = false }
}

/* ---------- 「名单」菜单 */
const listOpen = ref(false)
const listBox = ref<HTMLElement | null>(null)
const outside = (event: Event) => { if (!listBox.value?.contains(event.target as Node)) listOpen.value = false }
watch(listOpen, (open) => { if (open) document.addEventListener('pointerdown', outside, true); else document.removeEventListener('pointerdown', outside, true) })
onBeforeUnmount(() => document.removeEventListener('pointerdown', outside, true))
onDeactivated(() => { listOpen.value = false; menu.value = null })
function pickList(id: string) { active.value = id; listOpen.value = false }

function toggleSort(key: SortKey) {
  sort.value = sort.value.key === key ? { key, dir: sort.value.dir === 1 ? -1 : 1 } : { key, dir: -1 }
}

/* ---------- 勾选和批量操作 */
const allOnPage = computed(() => paged.value.length > 0 && paged.value.every((row) => selected.value.has(row.key)))
function toggleRow(key: string) {
  const next = new Set(selected.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  selected.value = next
}
function togglePage() {
  const next = new Set(selected.value)
  if (allOnPage.value) paged.value.forEach((row) => next.delete(row.key))
  else paged.value.forEach((row) => next.add(row.key))
  selected.value = next
}
/** 复投名单里不再够条件的（成本没填全、算不准的不建议移出） */
const weakRows = computed(() => (active.value === 'repeat' ? filtered.value.filter((row) => row.repeatOut && row.repeatOut.kind !== 'unsure') : []))
const selectedRows = computed(() => [...selected.value].map((key) => byKey.value.get(key)).filter(Boolean) as LedgerRow[])
/** 已选的人各属哪家店 */
const pickedShops = computed(() => {
  const map = new Map<string, number>()
  for (const row of selectedRows.value) map.set(row.shopId, (map.get(row.shopId) || 0) + 1)
  return [...map].map(([id, n]) => `${shopNames.value.get(id) || '-'} ${formatCount(n)}`).join(' · ')
})

/* ---------- 每行的「…」：表格会横向滚动，菜单贴着按钮浮在最上面 */
const menu = ref<{ row: LedgerRow; style: Record<string, string> } | null>(null)
const closeMenu = (event?: Event) => { if (!(event?.target as HTMLElement | null)?.closest?.('.cl-menu')) menu.value = null }
const menuKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && menu.value) { event.stopPropagation(); menu.value = null } }
function openMenu(row: LedgerRow, event: MouseEvent) {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const up = window.innerHeight - box.bottom < 210
  menu.value = { row, style: { position: 'fixed', right: `${window.innerWidth - box.right}px`, left: 'auto', ...(up ? { bottom: `${window.innerHeight - box.top + 4}px`, top: 'auto' } : { top: `${box.bottom + 4}px`, bottom: 'auto' }) } }
}
const offMenu = () => {
  document.removeEventListener('pointerdown', closeMenu, true)
  document.removeEventListener('scroll', closeMenu, true)
  document.removeEventListener('keydown', menuKey, true)
}
watch(menu, (value) => {
  offMenu()
  if (!value) return
  document.addEventListener('pointerdown', closeMenu, true)
  document.addEventListener('scroll', closeMenu, true)
  document.addEventListener('keydown', menuKey, true)
})
onBeforeUnmount(offMenu)
function pickMenu(run: (row: LedgerRow) => void) {
  const row = menu.value?.row
  menu.value = null
  if (row) run(row)
}

/** 邀约 / 私信弹窗用达人广场的行格式 */
function toPool(row: LedgerRow): CreatorHubPoolRow {
  return {
    id: row.key, shopId: row.shopId, creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar,
    followers: row.followers, categories: [], unitsSold: 0, avgViews: 0, topAges: [], risingStar: false, invitedIn90d: false, collaborated: row.samplesShipped > 0 || row.orders > 0,
    blocked: row.blocked, starred: false, sources: [], tags: row.tags, firstSeenAt: 0, lastSeenAt: 0, lists: [],
  } as unknown as CreatorHubPoolRow
}
function send(kind: 'invite' | 'message', list: LedgerRow[]) {
  const usable = list.filter((row) => !row.blocked && row.creatorId)
  if (!usable.length) return
  if (kind === 'invite') emit('invite', usable.map(toPool))
  else emit('message', usable.map(toPool))
}
async function addRepeat(list: LedgerRow[], repeat = true) {
  try {
    const out = await api.setRepeat({ keys: list.map((row) => row.key), repeat })
    if (repeat && !out.changed) emit('notify', t('creatorHub.ledger.already'), 'info')
    else emit('notify', t(repeat ? 'creatorHub.ledger.repeatAdded' : 'creatorHub.ledger.repeatRemoved', { count: out.changed }), 'success')
    const at = Date.now()
    patchRows(list.map((row) => row.key), (row) => withRepeat(row, repeat, at))
  } catch (error) {
    emit('notify', creatorHubError(error, t), 'error')
  }
}
async function removeRepeat() {
  await addRepeat(selectedRows.value, false)
  selected.value = new Set()
}
/** 「加到名单」里的复投名单 */
const REPEAT = 'repeat'
async function addToList(select: HTMLSelectElement) {
  const listId = select.value
  // 选完就回到「加到别的名单」，同一个名单能再选一次
  select.value = ''
  if (!listId) return
  if (listId === REPEAT) { await addRepeat(selectedRows.value); return }
  try {
    const ids = selectedRows.value.map((row) => row.key)
    const out = await api.setListMembers({ ids, listId, member: true })
    emit('notify', out.changed ? t('creatorHub.ledger.listAdded', { count: out.changed }) : t('creatorHub.ledger.already'), out.changed ? 'success' : 'info')
    patch((page) => ({ members: { ...page.members, [listId]: [...new Set([...(page.members[listId] || []), ...ids])] } }))
  } catch (error) {
    emit('notify', creatorHubError(error, t), 'error')
  }
}
const manualLists = computed(() => (data.value?.lists || []).filter((list) => list.manual))

/* ---------- 阶段看板的一键处理 */
function onStuck(kind: 'staleInvite' | 'acceptedNoSample' | 'noVideo', list: LedgerRow[]) {
  if (kind === 'staleInvite') emit('go', 'groups')
  else send('message', list)
}

/* ---------- 按条件建名单 */
function openFilter() {
  filterDlg.value = { open: true, name: '', filter: { stage: undefined, level: undefined } }
}
const filterPreview = computed(() => rows.value.filter((row) => !row.blocked && matches(row, cleanFilter(filterDlg.value.filter))).length)
function cleanFilter(filter: LedgerFilter): LedgerFilter {
  const out: LedgerFilter = {}
  if (filter.stage) out.stage = filter.stage
  if (filter.level) out.level = filter.level
  for (const key of ['gmvMin', 'roiMin', 'followersMin'] as const) {
    const value = filter[key] as unknown
    if (value !== '' && value != null && Number.isFinite(Number(value))) out[key] = Number(value)
  }
  if (filter.noVideo) out.noVideo = true
  if (filter.repeat) out.repeat = true
  return out
}
const savingFilter = ref(false)
async function saveFilter() {
  if (savingFilter.value) return
  const name = filterDlg.value.name.trim()
  if (!name) { emit('notify', t('creatorHub.ledger.filter.needName'), 'info'); return }
  savingFilter.value = true
  try {
    const list = await api.saveFilterList({ name, filter: cleanFilter(filterDlg.value.filter) })
    filterDlg.value.open = false
    await load()
    active.value = list.id
  } catch (error) {
    emit('notify', creatorHubError(error, t), 'error')
  } finally {
    savingFilter.value = false
  }
}
const describeFilter = (filter?: LedgerFilter) => {
  if (!filter) return ''
  const parts: string[] = []
  if (filter.stage) parts.push(t(`creatorHub.ledger.stage.${filter.stage}`))
  if (filter.level) parts.push(t('creatorHub.ledger.filter.levelIs', { level: filter.level }))
  if (filter.gmvMin != null) parts.push(t('creatorHub.ledger.filter.gmvAtLeast', { value: formatCount(filter.gmvMin) }))
  if (filter.roiMin != null) parts.push(t('creatorHub.ledger.filter.roiAtLeast', { value: filter.roiMin }))
  if (filter.followersMin != null) parts.push(t('creatorHub.ledger.filter.followersAtLeast', { value: formatCount(filter.followersMin) }))
  if (filter.noVideo) parts.push(t('creatorHub.ledger.smart.noVideo'))
  if (filter.repeat) parts.push(t('creatorHub.ledger.smart.repeat'))
  return parts.join(' · ')
}
const activeRule = computed(() => (activeInfo.value && 'filter' in activeInfo.value ? describeFilter(activeInfo.value.filter) : data.value?.smart.some((item) => item.id === active.value) ? t(`creatorHub.ledger.smartRule.${active.value}`) : ''))
const updatedText = computed(() => {
  const at = data.value?.updatedAt
  if (!at) return ''
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
})
const shopNames = computed(() => new Map(props.shops.map((shop) => [shop.id, shop.name])))

const { dialogEl, requestClose } = useChDialog({ close: () => { filterDlg.value.open = false }, busy: () => savingFilter.value, content: () => [filterDlg.value.name, filterDlg.value.filter] })
</script>

<template>
  <div class="vg-stack cl-page" data-testid="creator-hub-ledger">
    <div class="km-subrow">
      <slot name="nav" />
      <div class="km-subrow__right">
        <select v-model="days" class="vg-select" :aria-label="t('creatorHub.money.title')" data-testid="creator-hub-ledger-days">
          <option v-for="item in MONEY_DAYS" :key="item" :value="item">{{ t('creatorHub.money.days', { n: item }) }}</option>
        </select>
        <button v-if="view === 'lists'" type="button" class="vg-btn" data-testid="creator-hub-ledger-board" @click="view = 'board'"><Kanban :size="14" />{{ t('creatorHub.ledger.view.board') }}</button>
        <button v-else type="button" class="vg-btn" data-testid="creator-hub-ledger-lists" @click="view = 'lists'"><ListChecks :size="14" />{{ t('creatorHub.ledger.view.back') }}</button>
        <button type="button" class="vg-btn" data-testid="creator-hub-ledger-rules" @click="rulesOpen = true"><Crown :size="14" />{{ t('creatorHub.ledger.view.rules') }}</button>
        <button v-if="view === 'lists'" v-need="'exportDelete'" type="button" class="vg-btn" :disabled="exporting || !filtered.length" data-testid="creator-hub-ledger-export" @click="exportRows"><Download :size="14" />{{ t('creatorHub.find.export.open') }}</button>
      </div>
    </div>

    <ChIndexHint :waiting="!data && loading" />
    <div v-if="!data && loading" class="vg-card vg-empty"><RefreshCw :size="22" class="is-spin" /><p>{{ t('creatorHub.ledger.loading') }}</p></div>

    <div v-else-if="!data && loadError" class="vg-card vg-empty"><p>{{ loadError }}</p><button class="vg-btn vg-btn--sm" @click="load">{{ t('creatorHub.money.retry') }}</button></div>

    <template v-else-if="data && view === 'lists'">
        <ChStatLine :items="stats" />
        <section class="vg-card vg-card--flush cl-main">
          <div class="km-tablebar">
        <div class="vg-search">
          <Search :size="15" />
          <input v-model="q" class="vg-input" :placeholder="t('creatorHub.ledger.search')" />
        </div>
      <div class="vg-seg vg-seg--sm" role="group">
        <button v-for="pick in PICKS" :key="pick" type="button" class="vg-seg__btn" :class="{ 'is-active': only === pick }" :aria-pressed="only === pick" :title="t(`creatorHub.ledger.pickTip.${pick}`)" :data-testid="`creator-hub-ledger-pick-${pick}`" @click="only = pick">{{ t(`creatorHub.ledger.pick.${pick}`) }}<em v-if="data" class="cg-n">{{ formatCount(pickCounts[pick]) }}</em></button>
      </div>
            <i class="km-tablebar__sep" />
      <div ref="listBox" class="vg-menu-wrap" @keydown.esc="listOpen && ($event.stopPropagation(), (listOpen = false))">
        <button type="button" class="cl-listbtn" :class="{ 'is-on': active !== 'all' }" :aria-expanded="listOpen" aria-haspopup="menu" :title="activeRule" data-testid="creator-hub-ledger-list" @click="listOpen = !listOpen">{{ t('creatorHub.ledger.listPick') }}<b>{{ activeName || '-' }}</b><ChevronDown :size="14" /></button>
        <div v-if="listOpen && data" v-float-menu class="vg-menu vg-menu--left cl-lists" role="menu">
          <button type="button" role="menuitem" :class="{ 'is-on': active === 'all' }" data-testid="creator-hub-ledger-all" @click="pickList('all')"><Users :size="14" /><span>{{ t('creatorHub.ledger.fixed.all') }}</span><b>{{ formatCount(membersOf('all').length) }}</b></button>
          <small>{{ t('creatorHub.ledger.smartTitle') }}</small>
          <button v-for="item in data.smart" :key="item.id" type="button" role="menuitem" :class="{ 'is-on': active === item.id }" :title="t(`creatorHub.ledger.smartRule.${item.id}`)" :data-testid="`creator-hub-ledger-smart-${item.id}`" @click="pickList(item.id)">
            <component :is="smartIcons[item.id]" :size="14" /><span>{{ t(`creatorHub.ledger.smart.${item.id}`) }}</span>
            <em v-if="item.added" :class="{ 'is-warn': item.id === 'noVideo' }" :title="t('creatorHub.ledger.todayNew', { n: item.added })">+{{ item.added }}</em><b>{{ formatCount(item.count) }}</b>
          </button>
          <small>{{ t('creatorHub.ledger.myTitle') }}</small>
          <button v-for="item in data.lists" :key="item.id" type="button" role="menuitem" :class="{ 'is-on': active === item.id }" :title="describeFilter(item.filter)" @click="pickList(item.id)">
            <component :is="item.filter ? Filter : ListChecks" :size="14" /><span>{{ item.name }}</span>
            <em v-if="item.added" :title="t('creatorHub.ledger.todayNew', { n: item.added })">+{{ item.added }}</em><b>{{ formatCount(item.count) }}</b>
          </button>
          <p v-if="!data.lists.length">{{ t('creatorHub.ledger.noLists') }}</p>
          <button type="button" role="menuitem" data-testid="creator-hub-ledger-new-filter" @click="listOpen = false; openFilter()"><Plus :size="14" /><span>{{ t('creatorHub.ledger.newFilter') }}</span></button>
          <button type="button" role="menuitem" data-testid="creator-hub-ledger-manage-lists" @click="listOpen = false; emit('go', 'lists')"><Pencil :size="14" /><span>{{ t('creatorHub.ledger.manageLists') }}</span></button>
          <hr />
          <button type="button" role="menuitem" :class="{ 'is-on': active === 'blocked' }" data-testid="creator-hub-ledger-blocked" @click="pickList('blocked')"><Ban :size="14" /><span>{{ t('creatorHub.ledger.fixed.blocked') }}</span><b>{{ formatCount(membersOf('blocked').length) }}</b></button>
        </div>
      </div>
      <select v-model="level" class="vg-select cl-levelpick" :aria-label="t('creatorHub.ledger.col.level')" data-testid="creator-hub-ledger-level">
        <option value="">{{ t('creatorHub.ledger.levelAny') }}</option>
        <option v-for="item in ['A', 'B', 'C']" :key="item" :value="item">{{ t('creatorHub.ledger.filter.levelIs', { level: item }) }}</option>
      </select>
            <span class="km-tablebar__note" :title="`${activeRule}${activeRule ? '\n' : ''}${t('creatorHub.ledger.headMeta', { count: formatCount(members.length), time: updatedText })}`">{{ t('creatorHub.ledger.people', { n: formatCount(filtered.length) }) }}<template v-if="active !== 'blocked'"> · {{ t('creatorHub.ledger.noBlocked') }}</template></span>
          </div>
          <div v-if="weakRows.length" class="vg-notice vg-notice--warning cl-weak">
            <span>{{ t('creatorHub.ledger.repeatOut.notice', { n: weakRows.length }) }}</span>
            <button class="vg-btn vg-btn--sm" data-testid="creator-hub-repeat-pick" @click="selected = new Set(weakRows.map((row) => row.key))">{{ t('creatorHub.ledger.repeatOut.pick') }}</button>
          </div>
          <div v-if="!members.length" class="vg-empty cl-empty">
            <span class="vg-empty__icon"><Users :size="24" /></span>
            <h3>{{ t('creatorHub.ledger.emptyTitle') }}</h3>
            <p>{{ t('creatorHub.ledger.emptyDesc') }}</p>
          </div>
          <div v-else class="ch-table-scroll">
            <table class="vg-table vg-table--compact cl-table cs-sticky">
              <thead>
                <tr>
                  <th class="cl-check"><input type="checkbox" :checked="allOnPage" @change="togglePage" /></th>
                  <th>{{ t('creatorHub.ledger.col.creator') }}</th>
                  <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'gmv' }" @click="toggleSort('gmv')">{{ t('creatorHub.ledger.sum.gmv') }}<ArrowDownUp :size="12" /></span></th>
                  <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'rangeOrders' }" @click="toggleSort('rangeOrders')">{{ t('creatorHub.ledger.line.orders') }}<ArrowDownUp :size="12" /></span></th>
                  <th><span class="ch-sort" :class="{ 'is-active': sort.key === 'samplesShipped' }" @click="toggleSort('samplesShipped')">{{ t('creatorHub.ledger.col.samples') }}<ArrowDownUp :size="12" /></span></th>
                  <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'platformRate' }" @click="toggleSort('platformRate')">{{ t('creatorHub.samples.colPlatformRate') }}<ArrowDownUp :size="12" /></span></th>
                  <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'sampleCost' }" @click="toggleSort('sampleCost')">{{ t('creatorHub.ledger.col.sampleSpend') }}<ArrowDownUp :size="12" /></span></th>
                  <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'commission' }" @click="toggleSort('commission')">{{ t('creatorHub.ledger.col.commission') }}<ArrowDownUp :size="12" /></span></th>
                  <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'productCost' }" @click="toggleSort('productCost')">{{ t('creatorHub.ledger.col.goodsCost') }}<ArrowDownUp :size="12" /></span></th>
                  <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'adSpend' }" @click="toggleSort('adSpend')">{{ t('creatorHub.ledger.col.ads') }}<ArrowDownUp :size="12" /></span></th>
                  <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'net' }" @click="toggleSort('net')">{{ t('creatorHub.ledger.col.net') }}<ArrowDownUp :size="12" /></span></th>
                  <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'roi' }" :title="t('creatorHub.money.rule')" @click="toggleSort('roi')">{{ t('creatorHub.ledger.col.back') }}<ArrowDownUp :size="12" /></span><small class="ch-sort cl-th2" :class="{ 'is-active': sort.key === 'invest' }" @click="toggleSort('invest')">{{ t('creatorHub.money.invest') }}<ArrowDownUp :size="11" /></small></th>
                  <th><span class="ch-sort" :class="{ 'is-active': sort.key === 'lastVideoAt' }" @click="toggleSort('lastVideoAt')">{{ t('creatorHub.ledger.col.lastVideo') }}<ArrowDownUp :size="12" /></span></th>
                  <th class="cl-next">{{ t('creatorHub.ledger.col.next') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in paged" :key="row.key" :class="{ 'is-picked': selected.has(row.key) }">
                  <td class="cl-check"><input type="checkbox" :checked="selected.has(row.key)" @change="toggleRow(row.key)" /></td>
                  <td>
                    <button class="ch-person cl-person" @click="detailKey = row.key">
                      <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" class="vg-avatar" :src="row.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.avatar)" />
                      <span v-else class="vg-avatar">{{ initialOf(row.nickname || row.handle) }}</span>
                      <span class="vg-list__main">
                        <span class="vg-list__title">{{ row.nickname || row.handle }}<span v-if="isOwn(row)" class="km-tag neutral" :title="t('creatorHub.own.hint')">{{ t('creatorHub.own.tag') }}</span><span class="km-tag cl-lv" :class="levelTone[row.level]" :title="row.levelManual ? t('creatorHub.ledger.levelManual') : levelText(row)">{{ row.level }}</span><Ban v-if="row.blocked" :size="12" class="ch-ban" /></span>
                        <span class="vg-list__sub" :title="`@${row.handle}${showShop ? ` · ${shopNames.get(row.shopId) || '-'}` : ''}`">@{{ row.handle }}<template v-if="showShop"> · {{ shopNames.get(row.shopId) || '-' }}</template> · {{ t('creatorHub.samples.followers', { count: formatCount(row.followers) }) }}</span>
                        <span class="vg-list__sub cl-why2" :title="levelText(row)"><span class="cl-why2__text">{{ levelText(row) }}</span><span v-if="row.videoOwed" class="is-owed" :title="t('creatorHub.ledger.owedTip', { n: row.videoOwed })" data-testid="creator-hub-video-owed"><Clock :size="12" />{{ t('creatorHub.ledger.owed', { n: row.videoOwed }) }}</span><span v-if="row.blockHint" class="is-bad" :title="t('creatorHub.ledger.blockHintTip')"><Ban :size="12" />{{ t('creatorHub.ledger.blockHintShort') }}</span></span>
                        <span v-if="active === 'repeat' && row.repeatOut" class="cl-out" data-testid="creator-hub-repeat-out"><span class="km-tag" :class="row.repeatOut.kind === 'unsure' ? 'neutral' : 'warning'">{{ t(`creatorHub.ledger.repeatOut.${row.repeatOut.kind === 'unsure' ? 'unsureTag' : 'tag'}`) }}</span><small>{{ t(`creatorHub.ledger.repeatOut.${row.repeatOut.kind}`, { n: row.repeatOut.value, need: row.repeatOut.need }) }}</small></span>
                      </span>
                    </button>
                  </td>
                  <td class="num" :title="fullMoney(row, row.gmv)">{{ row.gmv ? money(row, row.gmv) : '-' }}</td>
                  <td class="num" :title="t('creatorHub.ledger.line.ordersAll', { n: formatCount(row.orders) })">{{ formatCount(row.rangeOrders ?? row.orders) }}</td>
                  <td class="ch-nowrap" :title="row.noVideo ? t('creatorHub.ledger.board.lateVideo', { n: row.noVideo }) : undefined"><span v-if="row.samplesShipped" :class="{ 'is-bad': !row.samplesPosted && row.noVideo }">{{ t('creatorHub.samples.record.line', { s: row.samplesShipped, f: row.samplesPosted || 0 }) }}</span><span v-else class="vg-muted">{{ t('creatorHub.ledger.line.noSample') }}</span></td>
                  <td class="num"><b class="vg-num cl-rate" :class="row.platformRate != null ? `is-${rateTone(row.platformRate)}` : 'is-none'">{{ row.platformRate != null ? formatPercent(row.platformRate, 0) : t('creatorHub.find.rate.unknown') }}</b></td>
                  <td class="num" :title="fullMoney(row, row.sampleCost)"><span v-if="row.missingSamples && !row.sampleCost" class="is-warn">{{ t('creatorHub.ledger.line.notFilled') }}</span><template v-else>{{ row.sampleCost ? money(row, row.sampleCost) : '-' }}</template><small v-if="row.samples" class="cl-under">{{ t('creatorHub.ledger.samplesIn', { n: row.samples }) }}</small></td>
                  <td class="num" :title="fullMoney(row, row.commission)">{{ row.commission ? money(row, row.commission) : '-' }}</td>
                  <td class="num" :title="`${t('creatorHub.money.productCost')} ${fullMoney(row, row.productCost)} · ${t('creatorHub.money.fee')} ${fullMoney(row, row.fee)}`"><span v-if="row.missingGmv && !row.productCost" class="is-warn">{{ t('creatorHub.ledger.line.notFilled') }}</span><template v-else>{{ row.productCost ? money(row, row.productCost) : '-' }}<small v-if="row.missingGmv" class="cl-under is-warn">{{ t('creatorHub.money.lackCost') }}</small></template></td>
                  <td class="num" :title="fullMoney(row, row.adSpend)">{{ row.adSpend ? money(row, row.adSpend) : '-' }}</td>
                  <td class="num" :class="{ 'is-bad': row.net < 0 }" :title="`${fullMoney(row, row.net)}${row.costMissing ? ` · ${t('creatorHub.ledger.costMissing')}` : ''}`"><b>{{ row.costMissing && row.net > 0 ? t('creatorHub.money.atMost', { money: money(row, row.net) }) : row.net ? money(row, row.net) : '-' }}</b></td>
                  <td class="num" :title="investText(row)"><span class="cl-roi" :class="roiTone(row.roi)"><span v-if="row.costMissing" class="km-tag neutral">{{ t('creatorHub.money.partial') }}</span><template v-else>{{ timesText(row.roi) }}</template></span><small v-if="row.invest" class="cl-under">{{ t('creatorHub.ledger.line.spent', { money: money(row, row.invest) }) }}</small></td>
                  <td class="ch-nowrap" :class="{ 'is-warn': isQuiet(row, now) }" :title="row.lastVideoAt ? formatDate(row.lastVideoAt) : undefined">{{ row.lastVideoAt ? agoText(row.lastVideoAt) : row.videos ? '—' : t('creatorHub.ledger.line.noVideo') }}</td>
                  <td class="cl-next">
                    <button v-if="actions.get(row.key)" type="button" class="vg-btn vg-btn--sm" :title="`${actions.get(row.key)!.text} · ${t(`creatorHub.ledger.actTip.${actions.get(row.key)!.kind}`)}`" data-testid="creator-hub-ledger-next" @click="runAction(row)"><component :is="actionIcons[actions.get(row.key)!.kind]" :size="13" /><span>{{ actions.get(row.key)!.text }}</span></button>
                    <button type="button" class="vg-icon-btn" :title="t('creatorHub.ledger.openBook')" :aria-label="t('creatorHub.ledger.openBook')" data-testid="creator-hub-ledger-eye" @click="detailKey = row.key"><Eye :size="15" /></button>
                    <button type="button" class="vg-icon-btn" :aria-label="t('creatorHub.actions.more')" aria-haspopup="menu" :aria-expanded="menu?.row.key === row.key" data-testid="creator-hub-ledger-more" @click="openMenu(row, $event)"><Ellipsis :size="16" /></button>
                  </td>
                </tr>
                <tr v-if="!paged.length"><td :colspan="14" class="vg-table__empty">{{ t('creatorHub.samples.noMatch') }}</td></tr>
              </tbody>
            </table>
          </div>
          <div v-if="members.length" class="cl-under-table vg-muted">
            <span>{{ t('creatorHub.ledger.netRule') }}<template v-if="totals.costMissing"> · {{ t('creatorHub.ledger.costMissingCount', { n: totals.costMissing }) }}</template></span>
            <ChPager v-if="filtered.length > pageSize" v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" :page-sizes="[50, 100, 200]" />
          </div>

          <div v-if="selected.size" class="cl-foot" data-testid="creator-hub-ledger-bar">
            <b>{{ t('creatorHub.outreach.bar.selected', { count: formatCount(selected.size) }) }}</b>
            <span class="vg-muted cl-foot__shops" :title="pickedShops">{{ pickedShops }}</span>
            <button class="vg-btn vg-btn--sm vg-btn--ghost" @click="selected = new Set()">{{ t('creatorHub.ledger.unpick') }}</button>
            <button v-if="active === 'repeat'" class="vg-btn vg-btn--sm" data-testid="creator-hub-repeat-remove" @click="removeRepeat"><X :size="14" />{{ t('creatorHub.ledger.repeatOut.remove') }}</button>
            <select v-if="active !== 'repeat' || manualLists.length" class="vg-select vg-select--sm" :value="''" data-testid="creator-hub-ledger-add" @change="addToList($event.target as HTMLSelectElement)">
              <option value="">{{ t('creatorHub.ledger.addToList') }}</option>
              <option v-if="active !== 'repeat'" :value="REPEAT">{{ t('creatorHub.ledger.smart.repeat') }}</option>
              <option v-for="list in manualLists" :key="list.id" :value="list.id">{{ list.name }}</option>
            </select>
            <template v-if="active !== 'blocked'">
              <button class="vg-btn vg-btn--sm" data-testid="creator-hub-ledger-invite" @click="send('invite', selectedRows)"><Send :size="14" />{{ t('creatorHub.ledger.invite') }}</button>
              <button class="vg-btn vg-btn--sm vg-btn--primary" data-testid="creator-hub-ledger-message" @click="send('message', selectedRows)"><MessageCircle :size="14" />{{ t('creatorHub.ledger.message') }}</button>
            </template>
          </div>
        </section>
    </template>

    <template v-else-if="data">
      <div class="km-tablebar is-alone">
        <div class="vg-search">
        <Search :size="15" />
        <input v-model="q" class="vg-input" :placeholder="t('creatorHub.ledger.search')" />
      </div>
        <select v-model="boardList" class="vg-select" :aria-label="t('creatorHub.ledger.listPick')">
        <option value="all">{{ t('creatorHub.ledger.allCreators') }}</option>
        <option v-for="item in data?.smart || []" :key="item.id" :value="item.id">{{ t(`creatorHub.ledger.smart.${item.id}`) }}</option>
        <option v-for="item in data?.lists || []" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
      </div>
      <ChLedgerBoard :rows="boardRows" :shops="shops" @open="(key) => (detailKey = key)" @stuck="onStuck" @invite="(list) => send('invite', list)" />
    </template>

    <ChLedgerDialog
      :row-key="detailKey"
      :shop-id="shopId"
      :shops="shops"
      :tick="data"
      @close="detailKey = null"
      @invite="(row) => send('invite', [row])"
      @message="(row) => send('message', [row])"
      @repeat="(row, on) => addRepeat([row], on)"
      @profile="(row) => emit('profile', row)"
      @changed="(row) => (row ? patchRows([row.key], () => ({ ...row! })) : load())"
      @notify="(text, tone) => emit('notify', text, tone)"
    />
    <ChLevelRulesDialog :open="rulesOpen" :shop-id="shopId" :shops="shops" @close="rulesOpen = false" @saved="rulesOpen = false; load()" @notify="(text, tone) => emit('notify', text, tone)" />

    <Teleport to="body">
      <div v-if="menu" class="vg-scope">
        <div class="vg-menu cl-menu" role="menu" :style="menu.style">
          <button type="button" role="menuitem" data-testid="creator-hub-ledger-open" @click="pickMenu((row) => (detailKey = row.key))"><Eye :size="14" />{{ t('creatorHub.ledger.openBook') }}</button>
          <button type="button" role="menuitem" data-testid="creator-hub-ledger-edit" @click="pickMenu((row) => emit('edit', row.key))"><Pencil :size="14" />{{ t('creatorHub.crm.edit') }}</button>
          <template v-if="!menu.row.blocked">
            <button type="button" role="menuitem" @click="pickMenu((row) => send('invite', [row]))"><Send :size="14" />{{ t('creatorHub.ledger.invite') }}</button>
            <button type="button" role="menuitem" @click="pickMenu((row) => send('message', [row]))"><MessageCircle :size="14" />{{ t('creatorHub.ledger.message') }}</button>
            <button v-if="!menu.row.repeat" type="button" role="menuitem" @click="pickMenu((row) => void addRepeat([row]))"><Crown :size="14" />{{ t('creatorHub.ledger.addRepeat') }}</button>
          </template>
        </div>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="filterDlg.open" class="vg-scope vg-backdrop" @click.self="requestClose">
        <div ref="dialogEl" tabindex="-1" class="vg-dialog vg-dialog--sm cl-filter" role="dialog" aria-modal="true" data-testid="creator-hub-ledger-filter-dialog">
          <div class="vg-dialog__head">
            <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><Filter :size="18" /></span><div><h2>{{ t('creatorHub.ledger.newFilter') }}</h2><span class="co-who">{{ t('creatorHub.ledger.filter.hint') }}</span></div></div>
            <button class="vg-icon-btn" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
          </div>
          <div class="vg-dialog__body cl-filter__body">
            <label><span>{{ t('creatorHub.ledger.filter.name') }}</span><input v-model="filterDlg.name" class="vg-input" maxlength="40" :placeholder="t('creatorHub.ledger.filter.namePh')" /></label>
            <label><span>{{ t('creatorHub.ledger.col.stage') }}</span>
              <select v-model="filterDlg.filter.stage" class="vg-select"><option :value="undefined">{{ t('creatorHub.ledger.filter.any') }}</option><option v-for="stage in LEDGER_STAGES" :key="stage" :value="stage">{{ t(`creatorHub.ledger.stage.${stage}`) }}</option></select>
            </label>
            <label><span>{{ t('creatorHub.ledger.col.level') }}</span>
              <select v-model="filterDlg.filter.level" class="vg-select"><option :value="undefined">{{ t('creatorHub.ledger.filter.any') }}</option><option v-for="level in ['A', 'B', 'C']" :key="level" :value="level">{{ level }}</option></select>
            </label>
            <label><span>{{ t('creatorHub.ledger.filter.gmvMin') }}</span><input v-model="filterDlg.filter.gmvMin" class="vg-input" type="number" min="0" /></label>
            <label><span>{{ t('creatorHub.ledger.filter.roiMin') }}</span><input v-model="filterDlg.filter.roiMin" class="vg-input" type="number" step="0.5" /></label>
            <label><span>{{ t('creatorHub.ledger.filter.followersMin') }}</span><input v-model="filterDlg.filter.followersMin" class="vg-input" type="number" min="0" /></label>
            <div class="cl-filter__checks">
              <label class="vg-check"><input v-model="filterDlg.filter.noVideo" type="checkbox" />{{ t('creatorHub.ledger.smart.noVideo') }}</label>
              <label class="vg-check"><input v-model="filterDlg.filter.repeat" type="checkbox" />{{ t('creatorHub.ledger.smart.repeat') }}</label>
            </div>
          </div>
          <div class="vg-dialog__foot">
            <span class="vg-muted">{{ t('creatorHub.ledger.filter.preview', { n: filterPreview }) }}</span>
            <div class="vg-dialog__foot-actions">
              <button class="vg-btn" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
              <button class="vg-btn vg-btn--primary" data-testid="creator-hub-ledger-filter-save" :disabled="savingFilter" @click="saveFilter"><FolderPlus :size="14" />{{ t('creatorHub.actions.save') }}</button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
