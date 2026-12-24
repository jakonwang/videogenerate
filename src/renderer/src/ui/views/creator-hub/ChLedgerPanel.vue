<script setup lang="ts">
// 达人库（第五期）：左边是自动名单和我的名单，右边是这些人的一本账（带来成交、样品、佣金、净赚、回本、等级）；
// 也能切到「阶段看板」看每一步卡了多少人。都是本地数据算的，不往平台写东西。
import { computed, ref, watch } from 'vue'
import { ArrowDown, ArrowDownUp, ArrowUp, Ban, Crown, Eye, Filter, FolderPlus, Kanban, ListChecks, MessageCircle, Package, Pencil, Plus, RefreshCw, Search, Send, Sparkles, TrendingUp, Users, Video, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { useChDialog } from './useChDialog'
import type { CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import { inSmartList as inSmart, LEDGER_STAGES, ledgerTotals, matchFilter as matches, type LedgerFilter, type LedgerRow, type LedgerSmartList, type LedgerStage } from '../../../../../shared/creatorLedger'
import { brokenAvatars } from './brokenAvatars'
import ChIndexHint from './ChIndexHint.vue'
import ChPager from './ChPager.vue'
import ChLedgerBoard from './ChLedgerBoard.vue'
import ChLedgerDialog from './ChLedgerDialog.vue'
import ChLevelRulesDialog from './ChLevelRulesDialog.vue'
import { usePageLoader } from '../../../lib/pageCache'
import { MONEY_DAYS } from '../../../../../shared/creatorMoney'
import { timesText, useMoneyDays } from './creatorMoneyDays'
import { initialOf, creatorHubError, formatCount, formatMoney, formatMoneyShort, moneyPlanOf, shopMoney } from './creatorHubFormat'

type Page = Awaited<ReturnType<typeof window.api.tiktokCreatorHub.ledgerList>>
type View = 'lists' | 'board'
type SortKey = 'net' | 'gmv' | 'roi' | 'invest' | 'lastAt'

const props = defineProps<{ shops: CreatorHubShop[]; shopId?: string; showShop: boolean }>()
const emit = defineEmits<{
  invite: [rows: CreatorHubPoolRow[]]
  message: [rows: CreatorHubPoolRow[]]
  edit: [key: string]
  profile: [row: LedgerRow]
  notify: [text: string, tone: 'success' | 'error' | 'info']
  go: [target: 'groups' | 'samples']
}>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const VIEW_KEY = 'creatorHub.ledgerView'
const LIST_KEY = 'creatorHub.ledgerList'
const view = ref<View>(localStorage.getItem(VIEW_KEY) === 'board' ? 'board' : 'lists')
const active = ref(localStorage.getItem(LIST_KEY) || 'sold30')
watch(view, (value) => localStorage.setItem(VIEW_KEY, value))
watch(active, (value) => localStorage.setItem(LIST_KEY, value))

const data = ref<Page | null>(null)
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

async function load() {
  loadError.value = ''
  try {
    await loader.run(`creator:ledger:${props.shopId || ''}:${days.value}`, () => api.ledgerList(props.shopId, days.value), (value) => { data.value = value })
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
defineExpose({ load })

const rows = computed(() => data.value?.rows || [])
const byKey = computed(() => new Map(rows.value.map((row) => [row.key, row])))
const smartIcons: Record<LedgerSmartList, unknown> = { sold30: TrendingUp, repeat: Crown, roi3: Package, noVideo: Video, repliedNoDeal: MessageCircle, bigNoSale: Users }

/** 名单 id → 名单里的人 */
function membersOf(id: string): LedgerRow[] {
  const page = data.value
  if (!page) return []
  if (id === 'all') return rows.value.filter((row) => row.stage !== 'todo' || row.repeat)
  const smart = page.smart.find((item) => item.id === id)
  if (smart) return rows.value.filter((row) => inSmart(row, smart.id))
  const list = page.lists.find((item) => item.id === id)
  if (!list) return []
  if (list.filter) return rows.value.filter((row) => !row.blocked && matches(row, list.filter!))
  const keys = new Set(page.members[id] || [])
  return rows.value.filter((row) => keys.has(row.key))
}

const activeName = computed(() => {
  const page = data.value
  if (!page) return ''
  if (page.smart.some((item) => item.id === active.value)) return t(`creatorHub.ledger.smart.${active.value}`)
  return page.lists.find((item) => item.id === active.value)?.name || t('creatorHub.ledger.smart.sold30')
})
const activeInfo = computed(() => data.value?.smart.find((item) => item.id === active.value) || data.value?.lists.find((item) => item.id === active.value))
watch(data, (page) => {
  if (page && !page.smart.some((item) => item.id === active.value) && !page.lists.some((item) => item.id === active.value)) active.value = 'sold30'
})

const members = computed(() => membersOf(active.value))
const filtered = computed(() => {
  const text = q.value.trim().toLowerCase()
  const list = members.value.filter((row) => !text || `${row.handle} ${row.nickname} ${row.tags.join(' ')}`.toLowerCase().includes(text))
  const key = sort.value.key
  // 几个店币种不一样时换成同一个币种再比
  const plan = moneyPlanOf(list.map((row) => row.shopId), props.shops)
  const value = (row: LedgerRow) => (key === 'roi' ? row.roi : key === 'lastAt' ? row.lastAt : row[key] * plan.factor(row.shopId))
  // 没有倍数、没有往来时间的，怎么排都放最后
  return [...list].sort((a, b) => {
    const [x, y] = [value(a), value(b)]
    if (x == null || y == null) return x == null && y == null ? b.gmv - a.gmv : x == null ? 1 : -1
    return (x - y) * sort.value.dir || b.gmv - a.gmv
  })
})
const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
watch([active, q, sort], () => { page.value = 1 })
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
const roiTone = (roi?: number) => (roi != null && roi < 1 ? 'is-bad' : '')
const fullMoney = (row: LedgerRow, value: number) => formatMoney(value, shopMoney(props.shops, row.shopId))
const stageTone: Record<LedgerStage, string> = { todo: '', invited: 'vg-pill--blue', applied: 'vg-pill--blue', shipped: 'vg-pill--amber', posted: 'vg-pill--blue', ordered: 'vg-pill--green', longterm: 'vg-pill--green' }
const levelTone = { A: 'is-a', B: 'is-b', C: 'is-c' }
const recent = (row: LedgerRow) => Boolean(row.levelAt && Date.now() - row.levelAt < 7 * 86_400_000 && row.levelPrev && row.levelPrev !== row.level)
const isUp = (row: LedgerRow) => (row.levelPrev || 'C') > row.level

const investText = (row: LedgerRow) => [['creatorHub.ledger.col.sampleCost', row.sampleCost], ['creatorHub.ledger.col.commission', row.commission], ['creatorHub.money.adSpend', row.adSpend]].map(([key, value]) => `${t(String(key))} ${fullMoney(row, Number(value))}`).join(' · ')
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
const oneShop = computed(() => new Set(selectedRows.value.map((row) => row.shopId)).size === 1)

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
  if (new Set(usable.map((row) => row.shopId)).size > 1) { emit('notify', t('creatorHub.ledger.oneShop'), 'info'); return }
  if (kind === 'invite') emit('invite', usable.map(toPool))
  else emit('message', usable.map(toPool))
}
async function addRepeat(list: LedgerRow[], repeat = true) {
  try {
    const out = await api.setRepeat({ keys: list.map((row) => row.key), repeat })
    emit('notify', t(repeat ? 'creatorHub.ledger.repeatAdded' : 'creatorHub.ledger.repeatRemoved', { count: out.changed }), 'success')
    await load()
  } catch (error) {
    emit('notify', creatorHubError(error, t), 'error')
  }
}
async function removeRepeat() {
  await addRepeat(selectedRows.value, false)
  selected.value = new Set()
}
async function addToList(select: HTMLSelectElement) {
  const listId = select.value
  // 选完就回到「加到别的名单」，同一个名单能再选一次
  select.value = ''
  if (!listId) return
  try {
    const out = await api.setListMembers({ ids: selectedRows.value.map((row) => row.key), listId, member: true })
    emit('notify', t('creatorHub.ledger.listAdded', { count: out.changed }), 'success')
    await load()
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
    <div class="km-filterrow">
      <div class="vg-seg vg-seg--sm">
        <button type="button" class="vg-seg__btn" :class="{ 'is-active': view === 'lists' }" data-testid="creator-hub-ledger-lists" @click="view = 'lists'"><ListChecks :size="14" />{{ t('creatorHub.ledger.view.lists') }}</button>
        <button type="button" class="vg-seg__btn" :class="{ 'is-active': view === 'board' }" data-testid="creator-hub-ledger-board" @click="view = 'board'"><Kanban :size="14" />{{ t('creatorHub.ledger.view.board') }}</button>
      </div>
      <div class="vg-seg vg-seg--sm">
        <button v-for="item in MONEY_DAYS" :key="item" type="button" class="vg-seg__btn" :class="{ 'is-active': days === item }" :data-testid="`creator-hub-ledger-days-${item}`" @click="days = item">{{ t('creatorHub.money.days', { n: item }) }}</button>
      </div>
      <div class="km-filterrow__right">
        <select v-if="view === 'board'" v-model="boardList" class="vg-select" :aria-label="t('creatorHub.ledger.listPick')">
          <option value="all">{{ t('creatorHub.ledger.allCreators') }}</option>
          <option v-for="item in data?.smart || []" :key="item.id" :value="item.id">{{ t(`creatorHub.ledger.smart.${item.id}`) }}</option>
          <option v-for="item in data?.lists || []" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
        <div class="vg-search">
          <Search :size="15" />
          <input v-model="q" class="vg-input" :placeholder="t('creatorHub.ledger.search')" />
        </div>
        <button type="button" class="vg-btn" data-testid="creator-hub-ledger-rules" @click="rulesOpen = true"><Crown :size="14" />{{ t('creatorHub.ledger.view.rules') }}</button>
        <button class="vg-btn" :disabled="loading" @click="load"><RefreshCw :size="14" :class="{ 'is-spin': loading }" />{{ t('creatorHub.ledger.refresh') }}</button>
      </div>
    </div>

    <ChIndexHint :waiting="!data && loading" />
    <div v-if="!data && loading" class="vg-card vg-empty"><RefreshCw :size="22" class="is-spin" /><p>{{ t('creatorHub.ledger.loading') }}</p></div>

    <div v-else-if="!data && loadError" class="vg-card vg-empty"><p>{{ loadError }}</p><button class="vg-btn vg-btn--sm" @click="load">{{ t('creatorHub.money.retry') }}</button></div>

    <template v-else-if="data && view === 'lists'">
      <div class="cl-grid">
        <!-- 左：名单 -->
        <aside class="vg-card cl-side">
          <div class="cl-side__title"><Sparkles :size="13" />{{ t('creatorHub.ledger.smartTitle') }}</div>
          <button v-for="item in data.smart" :key="item.id" class="cl-side__item" :class="{ 'is-on': active === item.id }" :data-testid="`creator-hub-ledger-smart-${item.id}`" @click="active = item.id">
            <component :is="smartIcons[item.id]" :size="14" />
            <span class="cl-side__name">{{ t(`creatorHub.ledger.smart.${item.id}`) }}</span>
            <em v-if="item.added" class="cl-side__new" :class="{ 'is-warn': item.id === 'noVideo' }">+{{ item.added }}</em>
            <b>{{ formatCount(item.count) }}</b>
          </button>
          <div class="cl-side__title"><FolderPlus :size="13" />{{ t('creatorHub.ledger.myTitle') }}</div>
          <button v-for="item in data.lists" :key="item.id" class="cl-side__item" :class="{ 'is-on': active === item.id }" :title="describeFilter(item.filter)" @click="active = item.id">
            <component :is="item.filter ? Filter : ListChecks" :size="14" />
            <span class="cl-side__name">{{ item.name }}</span>
            <em v-if="item.added" class="cl-side__new">+{{ item.added }}</em>
            <b>{{ formatCount(item.count) }}</b>
          </button>
          <p v-if="!data.lists.length" class="cl-side__empty">{{ t('creatorHub.ledger.noLists') }}</p>
          <button class="vg-btn vg-btn--sm cl-side__add" data-testid="creator-hub-ledger-new-filter" @click="openFilter"><Plus :size="14" />{{ t('creatorHub.ledger.newFilter') }}</button>
        </aside>

        <!-- 右：一本账 -->
        <section class="vg-card vg-card--flush cl-main">
          <div class="cl-head">
            <b class="cl-head__name">{{ activeName }}</b>
            <span v-if="activeInfo && 'filter' in activeInfo && activeInfo.filter" class="cl-tag">{{ describeFilter(activeInfo.filter) }}</span>
            <span v-else-if="data.smart.some((item) => item.id === active)" class="cl-tag">{{ t(`creatorHub.ledger.smartRule.${active}`) }}</span>
            <span class="cl-tag is-muted">{{ t('creatorHub.ledger.noBlocked') }}</span>
            <span class="cl-head__gap" />
            <span class="vg-muted cl-head__meta">{{ t('creatorHub.ledger.headMeta', { count: formatCount(members.length), time: updatedText }) }}<template v-if="activeInfo?.added"> · {{ t('creatorHub.ledger.todayNew', { n: activeInfo.added }) }}</template></span>
          </div>
          <div class="cl-stats">
            <div><small :title="t('creatorHub.ledger.stat.gmv')">{{ t('creatorHub.ledger.stat.gmv') }}</small><b :title="sumFull(totals.gmv)">{{ sum(totals.gmv) }}</b></div>
            <div><small :title="t('creatorHub.ledger.stat.cost')">{{ t('creatorHub.ledger.stat.cost') }}</small><b :title="`${t('creatorHub.money.productCost')} ${sumFull(totals.productCost)} · ${t('creatorHub.money.fee')} ${sumFull(totals.fee)}`">{{ sum(totals.productCost + totals.fee) }}</b></div>
            <div><small :title="t('creatorHub.ledger.stat.invest')">{{ t('creatorHub.ledger.stat.invest') }}</small><b :title="`${t('creatorHub.ledger.col.sampleCost')} ${sumFull(totals.sampleCost)} · ${t('creatorHub.ledger.col.commission')} ${sumFull(totals.commission)} · ${t('creatorHub.money.adSpend')} ${sumFull(totals.adSpend)}`">{{ sum(totals.invest) }}</b></div>
            <div><small>{{ t(totals.costMissing ? 'creatorHub.money.netMost' : 'creatorHub.money.net') }}<span v-if="totals.costMissing" class="km-tag warning cl-partial">{{ t('creatorHub.money.partial') }}</span></small><b :class="{ 'is-bad': totals.net < 0 }" :title="sumFull(totals.net)">{{ sum(totals.net) }}</b></div>
            <div><small :title="t('creatorHub.money.rule')">{{ t('creatorHub.money.roi') }}</small><b :class="roiTone(totals.roi)">{{ timesText(totals.roi) }}</b></div>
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
                  <th>{{ t('creatorHub.ledger.col.stage') }}</th>
                  <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'gmv' }" @click="toggleSort('gmv')">{{ t('creatorHub.ledger.col.gmv') }}<ArrowDownUp :size="12" /></span></th>
                  <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'invest' }" @click="toggleSort('invest')">{{ t('creatorHub.money.invest') }}<ArrowDownUp :size="12" /></span></th>
                  <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'net' }" @click="toggleSort('net')">{{ t('creatorHub.ledger.col.net') }}<ArrowDownUp :size="12" /></span></th>
                  <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'roi' }" @click="toggleSort('roi')">{{ t('creatorHub.money.col.roi') }}<ArrowDownUp :size="12" /></span></th>
                  <th>{{ t('creatorHub.ledger.col.level') }}</th>
                  <th />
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
                        <span class="vg-list__title">{{ row.nickname || row.handle }}<Ban v-if="row.blocked" :size="12" class="ch-ban" /></span>
                        <span class="vg-list__sub">@{{ row.handle }} · {{ t('creatorHub.samples.followers', { count: formatCount(row.followers) }) }}<template v-if="showShop"> · {{ shopNames.get(row.shopId) || '-' }}</template></span>
                        <span v-if="active === 'repeat' && row.repeatOut" class="cl-out" data-testid="creator-hub-repeat-out"><span class="km-tag" :class="row.repeatOut.kind === 'unsure' ? 'neutral' : 'warning'">{{ t(`creatorHub.ledger.repeatOut.${row.repeatOut.kind === 'unsure' ? 'unsureTag' : 'tag'}`) }}</span><small>{{ t(`creatorHub.ledger.repeatOut.${row.repeatOut.kind}`, { n: row.repeatOut.value, need: row.repeatOut.need }) }}</small></span>
                      </span>
                    </button>
                  </td>
                  <td><span class="vg-pill" :class="stageTone[row.stage]">{{ t(`creatorHub.ledger.stage.${row.stage}`) }}</span></td>
                  <td class="num" :title="fullMoney(row, row.gmv)">{{ row.gmv ? money(row, row.gmv) : '-' }}</td>
                  <td class="num" :title="investText(row)">{{ row.invest ? money(row, row.invest) : '-' }}<small v-if="row.samples" class="cl-under">{{ t('creatorHub.ledger.samplesIn', { n: row.samples }) }}</small></td>
                  <td class="num" :class="{ 'is-bad': row.net < 0 }" :title="`${fullMoney(row, row.net)}${row.costMissing ? ` · ${t('creatorHub.ledger.costMissing')}` : ''}`">{{ row.costMissing && row.net > 0 ? t('creatorHub.money.atMost', { money: money(row, row.net) }) : row.net ? money(row, row.net) : '-' }}</td>
                  <td class="num cl-roi" :class="roiTone(row.roi)"><span v-if="row.costMissing" class="km-tag neutral">{{ t('creatorHub.money.partial') }}</span><template v-else>{{ timesText(row.roi) }}</template></td>
                  <td class="ch-nowrap">
                    <span class="cl-level" :class="levelTone[row.level]" :title="row.levelManual ? t('creatorHub.ledger.levelManual') : ''">{{ row.level }}</span>
                    <span v-if="recent(row)" class="cl-move" :class="isUp(row) ? 'is-up' : 'is-down'"><component :is="isUp(row) ? ArrowUp : ArrowDown" :size="12" />{{ isUp(row) ? t('creatorHub.ledger.up') : t('creatorHub.ledger.down') }}</span>
                    <span v-if="row.blockHint" class="cl-move is-down" :title="t('creatorHub.ledger.blockHintTip')"><Ban :size="12" /></span>
                  </td>
                  <td class="ch-nowrap">
                    <button class="vg-icon-btn" :title="t('creatorHub.ledger.openBook')" data-testid="creator-hub-ledger-open" @click="detailKey = row.key"><Eye :size="14" /></button>
                    <button class="vg-icon-btn" :title="t('creatorHub.crm.edit')" @click="emit('edit', row.key)"><Pencil :size="14" /></button>
                  </td>
                </tr>
                <tr v-if="!paged.length"><td :colspan="8" class="vg-table__empty">{{ t('creatorHub.samples.noMatch') }}</td></tr>
              </tbody>
            </table>
          </div>
          <div v-if="filtered.length > pageSize" class="ch-pager-wrap"><ChPager v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" :page-sizes="[50, 100, 200]" /></div>

          <div class="cl-foot">
            <template v-if="selected.size">
              <b>{{ t('creatorHub.outreach.bar.selected', { count: selected.size }) }}</b>
              <button class="vg-btn vg-btn--sm vg-btn--primary" :disabled="!oneShop" @click="send('invite', selectedRows)"><Send :size="14" />{{ t('creatorHub.ledger.invite') }}</button>
              <button class="vg-btn vg-btn--sm" :disabled="!oneShop" @click="send('message', selectedRows)"><MessageCircle :size="14" />{{ t('creatorHub.ledger.message') }}</button>
              <button v-if="active === 'repeat'" class="vg-btn vg-btn--sm" data-testid="creator-hub-repeat-remove" @click="removeRepeat"><X :size="14" />{{ t('creatorHub.ledger.repeatOut.remove') }}</button>
              <button v-else class="vg-btn vg-btn--sm" @click="addRepeat(selectedRows)"><Crown :size="14" />{{ t('creatorHub.ledger.addRepeat') }}</button>
              <select v-if="manualLists.length" class="vg-select vg-select--sm" :value="''" @change="addToList($event.target as HTMLSelectElement)">
                <option value="">{{ t('creatorHub.ledger.addToList') }}</option>
                <option v-for="list in manualLists" :key="list.id" :value="list.id">{{ list.name }}</option>
              </select>
              <button class="vg-icon-btn" :title="t('creatorHub.actions.cancel')" @click="selected = new Set()"><X :size="14" /></button>
            </template>
            <span class="cl-foot__gap" />
            <span class="vg-muted">{{ t('creatorHub.ledger.netRule') }}<template v-if="totals.costMissing"> · {{ t('creatorHub.ledger.costMissingCount', { n: totals.costMissing }) }}</template></span>
          </div>
        </section>
      </div>
    </template>

    <ChLedgerBoard v-else-if="data" :rows="boardRows" :shops="shops" @open="(key) => (detailKey = key)" @stuck="onStuck" @invite="(list) => send('invite', list)" />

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
      @changed="load"
      @notify="(text, tone) => emit('notify', text, tone)"
    />
    <ChLevelRulesDialog :open="rulesOpen" :shop-id="shopId" :shops="shops" @close="rulesOpen = false" @saved="rulesOpen = false; load()" @notify="(text, tone) => emit('notify', text, tone)" />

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
