<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { brokenAvatars } from './brokenAvatars'
import { AlertTriangle, ArrowDownUp, Ban, Contact, Copy, Download, Eye, FolderMinus, FolderPlus, Info, MessageCircle, MessageSquare, RefreshCw, Search, Send, Star, Trash2, UserSearch } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubDiscoverQuery, CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import { CREATOR_HUB_GMV_GROUPS, CREATOR_HUB_MARKET_CATEGORIES, CREATOR_HUB_UNITS_GROUPS } from '../../../../../shared/creatorHub'
import { zaloNumber } from '../../../../../shared/creatorHubContacts'
import { OUTREACH_TASK_MAX, type OutreachMark } from '../../../../../shared/creatorOutreach'
import { useOwnAccounts } from './ownAccounts'
import ChPager from './ChPager.vue'
import ChRateCell from './ChRateCell.vue'
import { categoryNameLabel, initialOf, formatCount, formatDate, formatMoney, formatPercent, rateTone, shopMoney } from './creatorHubFormat'
import { useRowBatches } from './creatorHubRows'

type SortKey = 'score' | 'gmv' | 'followers' | 'avgViews' | 'engagementRate' | 'unitsSold' | 'lastSeenAt' | 'platformFulfillmentRate'
type SearchForm = Omit<CreatorHubDiscoverQuery, 'shopId'>

const props = defineProps<{ rows: CreatorHubPoolRow[]; shops: CreatorHubShop[]; showShop: boolean; selectedShop: CreatorHubShop | null; searching: boolean; fetchingContacts: boolean; marks?: Record<string, OutreachMark>; hideSearch?: boolean; listId?: string; loading?: boolean }>()
const emit = defineEmits<{
  search: [query: SearchForm]
  fetchContacts: [rows: CreatorHubPoolRow[]]
  zalo: [row: CreatorHubPoolRow]
  star: [ids: string[], starred: boolean]
  remove: [ids: string[]]
  detail: [row: CreatorHubPoolRow]
  copied: [count: number]
  invite: [rows: CreatorHubPoolRow[]]
  message: [rows: CreatorHubPoolRow[]]
  export: [selected: CreatorHubPoolRow[], all: CreatorHubPoolRow[]]
  toList: [ids: string[]]
  unlist: [ids: string[]]
}>()
const { t } = useI18n()
const FORM_KEY = 'creatorHub.discoverForm'

function readForm(): SearchForm {
  try {
    const raw = JSON.parse(localStorage.getItem(FORM_KEY) || '{}')
    return raw && typeof raw === 'object' ? raw : {}
  } catch { return {} }
}
const stored = readForm()
const form = reactive({
  keyword: String(stored.keyword || ''),
  categoryIds: Array.isArray(stored.categoryIds) ? stored.categoryIds.map(String) : [] as string[],
  followersMin: stored.followersMin ? String(stored.followersMin) : '',
  followersMax: stored.followersMax ? String(stored.followersMax) : '',
  gmvGroups: Array.isArray(stored.gmvGroups) ? stored.gmvGroups.map(Number) : [] as number[],
  unitsGroups: Array.isArray(stored.unitsGroups) ? stored.unitsGroups.map(Number) : [] as number[],
  starOnly: Boolean(stored.starOnly),
  pages: Number(stored.pages) || 3,
})
const categoryPick = ref('')

const filters = reactive({ q: '', tier: 'all', category: 'all', hideInvited: true, hideBlocked: true, starredOnly: false, collaboratedOnly: false, contact: 'all' as 'all' | 'zalo' | 'backend' | 'unchecked' | 'contacted' })
const sort = reactive<{ key: SortKey; dir: 1 | -1 }>({ key: 'score', dir: -1 })
const page = ref(1)
const pageSize = ref(20)
const selected = ref<Set<string>>(new Set())

const shopNames = computed(() => new Map(props.shops.map((item) => [item.id, item.name])))
const categoryName = (id: string) => CREATOR_HUB_MARKET_CATEGORIES.find((item) => item.id === id)?.name || id
const poolCategories = computed(() => [...new Set(props.rows.flatMap((row) => row.categories))].sort())
const tierCounts = computed(() => {
  const counts: Record<string, number> = {}
  for (const row of props.rows) counts[row.tier] = (counts[row.tier] || 0) + 1
  return counts
})
const stats = computed(() => ({
  total: props.rows.length,
  starred: props.rows.filter((row) => row.starred).length,
  fresh: props.rows.filter((row) => !row.invitedIn90d && !row.collaborated && !row.blocked).length,
  tierA: props.rows.filter((row) => row.tier === 'A').length,
}))

const filtered = computed(() => {
  const q = filters.q.trim().toLowerCase()
  const list = props.rows.filter((row) => {
    if (filters.hideInvited && row.invitedIn90d) return false
    if (filters.hideBlocked && (row.blocked || row.blockedByShop)) return false
    if (filters.starredOnly && !row.starred) return false
    if (filters.collaboratedOnly && !row.collaborated && !row.ourSamples) return false
    if (filters.tier !== 'all' && row.tier !== filters.tier) return false
    if (filters.category !== 'all' && !row.categories.includes(filters.category)) return false
    if (filters.contact === 'zalo' && !zaloNumber(row.contact)) return false
    if (filters.contact === 'backend' && !(row.contact?.contactInfoAvailable && !zaloNumber(row.contact))) return false
    if (filters.contact === 'unchecked' && row.contact?.bioFetchedAt) return false
    if (filters.contact === 'contacted' && (!row.contact || row.contact.status === 'none')) return false
    if (q && !`${row.handle} ${row.nickname} ${row.tags.join(' ')} ${row.note || ''} ${row.categories.join(' ')}`.toLowerCase().includes(q)) return false
    return true
  })
  const value = (row: CreatorHubPoolRow) => {
    if (sort.key === 'gmv') return row.gmv ?? -1
    if (sort.key === 'engagementRate') return row.engagementRate ?? -1
    if (sort.key === 'platformFulfillmentRate') return row.platformFulfillmentRate ?? -1
    return row[sort.key]
  }
  return list.sort((a, b) => (value(a) - value(b)) * sort.dir || b.score - a.score)
})
const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const drawn = useRowBatches(() => paged.value)
const selectedRows = computed(() => props.rows.filter((row) => selected.value.has(row.id)))
const allOnPageSelected = computed(() => paged.value.length > 0 && paged.value.every((row) => selected.value.has(row.id)))
watch([filters, sort], () => { page.value = 1 })
watch(() => props.rows, (rows) => {
  const ids = new Set(rows.map((row) => row.id))
  selected.value = new Set([...selected.value].filter((id) => ids.has(id)))
})

function toggleSort(key: SortKey) {
  if (sort.key === key) sort.dir = sort.dir === 1 ? -1 : 1
  else { sort.key = key; sort.dir = -1 }
}
function toggleIn(list: number[], id: number) {
  const index = list.indexOf(id)
  if (index >= 0) list.splice(index, 1)
  else list.push(id)
}
function addCategory() {
  if (categoryPick.value && !form.categoryIds.includes(categoryPick.value)) form.categoryIds.push(categoryPick.value)
  categoryPick.value = ''
}
function toggleRow(id: string) {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
}
function togglePage() {
  const next = new Set(selected.value)
  if (allOnPageSelected.value) paged.value.forEach((row) => next.delete(row.id))
  else paged.value.forEach((row) => next.add(row.id))
  selected.value = next
}
function submit() {
  const query: SearchForm = {
    keyword: form.keyword.trim() || undefined,
    categoryIds: form.categoryIds.length ? [...form.categoryIds] : undefined,
    followersMin: Number(form.followersMin) || undefined,
    followersMax: Number(form.followersMax) || undefined,
    gmvGroups: form.gmvGroups.length ? [...form.gmvGroups] : undefined,
    unitsGroups: form.unitsGroups.length ? [...form.unitsGroups] : undefined,
    starOnly: form.starOnly || undefined,
    pages: form.pages,
  }
  try { localStorage.setItem(FORM_KEY, JSON.stringify(query)) } catch { /* storage unavailable */ }
  emit('search', query)
}
async function copyHandles() {
  const handles = selectedRows.value.map((row) => row.handle)
  if (!handles.length) return
  try {
    await navigator.clipboard.writeText(handles.join('\n'))
    emit('copied', handles.length)
  } catch { /* clipboard unavailable */ }
}
function fetchSelected() {
  emit('fetchContacts', selectedRows.value.slice(0, 50))
}
function statusTone(status: string) {
  return status === 'agreed' ? 'vg-pill--green' : status === 'replied' ? 'vg-pill--blue' : status === 'declined' ? 'vg-pill--red' : 'vg-pill--amber'
}
function starSelected(starred: boolean) {
  emit('star', [...selected.value], starred)
}
function removeSelected() {
  emit('remove', [...selected.value])
  selected.value = new Set()
}
const willSkip = computed(() => selectedRows.value.filter((row) => row.invitedIn90d || row.collaborated || row.blocked || row.blockedByShop || Boolean(props.marks?.[row.id]?.invitedAt && Date.now() - props.marks[row.id].invitedAt! < 90 * 86_400_000)).length)
function selectAllFiltered() {
  selected.value = new Set(filtered.value.slice(0, OUTREACH_TASK_MAX).map((row) => row.id))
}
defineExpose({ clearSelection: () => { selected.value = new Set() } })
const { isOwn } = useOwnAccounts()
function outreach(kind: 'invite' | 'message') {
  const rows = selectedRows.value.slice(0, OUTREACH_TASK_MAX)
  if (kind === 'invite') emit('invite', rows)
  else emit('message', rows)
}
function markDate(ts?: number) {
  if (!ts) return ''
  const date = new Date(ts)
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
function resetPoolFilters() {
  Object.assign(filters, { q: '', tier: 'all', category: 'all', hideInvited: false, hideBlocked: false, starredOnly: false, collaboratedOnly: false, contact: 'all' })
}
/** 「未邀约未合作」：隐藏邀约过 / 拉黑，其余条件放开 */
function showFresh() {
  Object.assign(filters, { q: '', tier: 'all', category: 'all', hideInvited: true, hideBlocked: true, starredOnly: false, collaboratedOnly: false, contact: 'all' })
}
/** 来源：达人广场 / 导入 / 关键词搜索（旧版存池） */
function sourceKinds(row: CreatorHubPoolRow) {
  const kinds = new Set<string>()
  for (const src of row.sources) kinds.add(src === 'Import' ? 'import' : src === 'Market' ? 'market' : 'search')
  return [...kinds]
}
function gmvText(row: CreatorHubPoolRow) {
  return row.gmv != null ? formatMoney(row.gmv, shopMoney(props.shops, row.shopId)) : row.gmvRange || '-'
}
function scoreTitle(row: CreatorHubPoolRow) {
  return t('creatorHub.discover.scoreParts', { sales: row.parts.sales, content: row.parts.content, account: row.parts.account, history: row.parts.history })
}
</script>

<template>
  <div class="vg-stack" data-testid="creator-hub-discover">
    <section v-if="!hideSearch" class="vg-card">
      <div class="vg-card__head">
        <span class="vg-card__title"><UserSearch :size="16" />{{ t('creatorHub.discover.searchTitle') }}<small v-if="selectedShop">{{ selectedShop.name }}</small></span>
        <span class="vg-muted ch-small-inline">{{ t('creatorHub.discover.readonly') }}</span>
      </div>
      <div class="ch-disc-form">
        <div class="ch-disc-row">
          <label class="vg-search ch-disc-keyword">
            <Search :size="15" />
            <input id="ch-discover-keyword" v-model="form.keyword" class="vg-input" :aria-label="t('creatorHub.discover.keyword')" :placeholder="t('creatorHub.discover.keywordPlaceholder')" @keydown.enter="selectedShop && !searching && submit()" />
          </label>
          <select id="ch-discover-category" v-model="categoryPick" class="vg-select ch-discover-category" :aria-label="t('creatorHub.discover.category')" @change="addCategory">
            <option value="">{{ t('creatorHub.discover.categoryAdd') }}</option>
            <option v-for="item in CREATOR_HUB_MARKET_CATEGORIES" :key="item.id" :value="item.id" :disabled="form.categoryIds.includes(item.id)">{{ item.name }}</option>
          </select>
          <select id="ch-discover-pages" v-model.number="form.pages" class="vg-select ch-disc-pages" :aria-label="t('creatorHub.discover.pages')">
            <option v-for="n in [1, 3, 5, 10]" :key="n" :value="n">{{ t('creatorHub.discover.pagesOption', { count: n * 20 }) }}</option>
          </select>
          <button type="button" class="ch-tog" :class="{ 'is-on': form.starOnly }" :aria-pressed="form.starOnly" @click="form.starOnly = !form.starOnly">{{ t('creatorHub.discover.starOnly') }}</button>
          <span class="ch-disc-sep" />
          <span v-if="!selectedShop" class="ch-disc-hint" :title="t('creatorHub.discover.pickShop')"><Info :size="14" />{{ t('creatorHub.discover.pickShopShort') }}</span>
          <button class="vg-btn vg-btn--primary" :disabled="!selectedShop || searching" :title="t('creatorHub.discover.searchHint')" data-testid="creator-hub-discover-search" @click="submit">
            <RefreshCw v-if="searching" :size="14" class="vg-spin" /><Search v-else :size="14" />{{ searching ? t('creatorHub.discover.searching') : t('creatorHub.discover.search') }}
          </button>
        </div>
        <div v-if="form.categoryIds.length" class="ch-disc-row ch-disc-cats">
          <button v-for="id in form.categoryIds" :key="id" type="button" class="vg-chip ch-chip-btn" :title="t('creatorHub.discover.remove')" @click="form.categoryIds = form.categoryIds.filter((item) => item !== id)">{{ categoryName(id) }} ×</button>
        </div>
        <div class="ch-disc-row ch-disc-filters">
          <div class="ch-disc-group">
            <span class="ch-disc-label">{{ t('creatorHub.discover.followers') }}</span>
            <input v-model="form.followersMin" class="vg-input ch-disc-num" type="number" min="0" :placeholder="t('creatorHub.discover.min')" :aria-label="t('creatorHub.discover.min')" />
            <span class="vg-muted">–</span>
            <input v-model="form.followersMax" class="vg-input ch-disc-num" type="number" min="0" :placeholder="t('creatorHub.discover.max')" :aria-label="t('creatorHub.discover.max')" />
          </div>
          <div class="ch-disc-group">
            <span class="ch-disc-label">{{ t('creatorHub.discover.gmv') }}</span>
            <div class="vg-seg vg-seg--sm">
              <button v-for="item in CREATOR_HUB_GMV_GROUPS" :key="item.id" type="button" class="vg-seg__btn" :class="{ 'is-active': form.gmvGroups.includes(item.id) }" @click="toggleIn(form.gmvGroups, item.id)">{{ item.label }}</button>
            </div>
          </div>
          <div class="ch-disc-group">
            <span class="ch-disc-label">{{ t('creatorHub.discover.units') }}</span>
            <div class="vg-seg vg-seg--sm">
              <button v-for="item in CREATOR_HUB_UNITS_GROUPS" :key="item.id" type="button" class="vg-seg__btn" :class="{ 'is-active': form.unitsGroups.includes(item.id) }" @click="toggleIn(form.unitsGroups, item.id)">{{ item.label }}</button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="vg-card vg-card--flush ch-pool-card">
      <div class="ch-sumbar">
        <button type="button" class="ch-sum" @click="resetPoolFilters"><span class="ch-sum__label"><i class="ch-sum__dot" />{{ t('creatorHub.discover.statTotal') }}</span><b class="vg-num">{{ formatCount(stats.total) }}</b></button>
        <button type="button" class="ch-sum" @click="showFresh"><span class="ch-sum__label"><i class="ch-sum__dot is-blue" />{{ t('creatorHub.discover.statFresh') }}</span><b class="vg-num">{{ formatCount(stats.fresh) }}</b></button>
        <button type="button" class="ch-sum" @click="filters.tier = 'A'"><span class="ch-sum__label"><i class="ch-sum__dot is-violet" />{{ t('creatorHub.discover.statTierA') }}</span><b class="vg-num">{{ formatCount(stats.tierA) }}</b></button>
        <button type="button" class="ch-sum" @click="filters.starredOnly = true"><span class="ch-sum__label"><i class="ch-sum__dot is-amber" />{{ t('creatorHub.discover.statStarred') }}</span><b class="vg-num">{{ formatCount(stats.starred) }}</b></button>
      </div>
      <div class="km-tablebar ch-pool-toolbar">
        <label class="vg-search ch-search">
          <Search :size="15" />
          <input v-model="filters.q" class="vg-input" :placeholder="t('creatorHub.discover.filterSearch')" />
        </label>
        <div class="vg-seg vg-seg--sm" role="group" :aria-label="t('creatorHub.crm.tier')">
          <button class="vg-seg__btn" :class="{ 'is-active': filters.tier === 'all' }" @click="filters.tier = 'all'">{{ t('creatorHub.crm.allTiers') }}</button>
          <button v-for="tier in ['A', 'B', 'C', 'D']" :key="tier" class="vg-seg__btn" :class="{ 'is-active': filters.tier === tier }" @click="filters.tier = tier">{{ tier }}<span class="vg-count">{{ tierCounts[tier] || 0 }}</span></button>
        </div>
        <select v-if="poolCategories.length" v-model="filters.category" class="vg-select" :aria-label="t('creatorHub.discover.category')">
          <option value="all">{{ t('creatorHub.discover.allCategories') }}</option>
          <option v-for="name in poolCategories" :key="name" :value="name">{{ categoryNameLabel(name, t) }}</option>
        </select>
        <select v-model="filters.contact" class="vg-select" :aria-label="t('creatorHub.contact.filter')" data-testid="creator-hub-contact-filter">
          <option value="all">{{ t('creatorHub.contact.filterAll') }}</option>
          <option value="zalo">{{ t('creatorHub.contact.filterZalo') }}</option>
          <option value="backend">{{ t('creatorHub.contact.filterBackend') }}</option>
          <option value="unchecked">{{ t('creatorHub.contact.filterUnchecked') }}</option>
          <option value="contacted">{{ t('creatorHub.contact.filterContacted') }}</option>
        </select>
        <span class="ch-disc-sep" />
        <button type="button" class="ch-tog" :class="{ 'is-on': filters.hideInvited }" :aria-pressed="filters.hideInvited" @click="filters.hideInvited = !filters.hideInvited">{{ t('creatorHub.discover.hideInvited') }}</button>
        <button type="button" class="ch-tog" :class="{ 'is-on': filters.hideBlocked }" :aria-pressed="filters.hideBlocked" @click="filters.hideBlocked = !filters.hideBlocked">{{ t('creatorHub.discover.hideBlocked') }}</button>
        <button type="button" class="ch-tog" :class="{ 'is-on': filters.starredOnly }" :aria-pressed="filters.starredOnly" @click="filters.starredOnly = !filters.starredOnly">{{ t('creatorHub.discover.starredOnly') }}</button>
        <button type="button" class="ch-tog" :class="{ 'is-on': filters.collaboratedOnly }" :aria-pressed="filters.collaboratedOnly" @click="filters.collaboratedOnly = !filters.collaboratedOnly">{{ t('creatorHub.discover.collaboratedOnly') }}</button>
      </div>

      <div v-if="!rows.length && loading" class="cf-loading"><RefreshCw :size="16" class="vg-spin" />{{ t('creatorHub.common.loading') }}</div>
      <div v-else-if="!rows.length" class="vg-empty">
        <span class="vg-empty__icon"><UserSearch :size="26" /></span>
        <h3>{{ t('creatorHub.discover.emptyTitle') }}</h3>
        <p>{{ t('creatorHub.discover.emptyDesc') }}</p>
      </div>
      <template v-else>
        <div class="ch-table-scroll">
          <table class="vg-table vg-table--compact">
            <thead>
              <tr>
                <th class="chk"><input type="checkbox" :checked="allOnPageSelected" :aria-label="t('creatorHub.discover.selectPage')" @change="togglePage" /></th>
                <th>{{ t('creatorHub.samples.colCreator') }}</th>
                <th v-if="showShop">{{ t('creatorHub.samples.colShop') }}</th>
                <th><span class="ch-sort" :class="{ 'is-active': sort.key === 'score' }" :title="t('creatorHub.discover.scoreRule')" @click="toggleSort('score')">{{ t('creatorHub.crm.colScore') }}<ArrowDownUp :size="12" /></span><span class="ch-info" :title="t('creatorHub.discover.scoreRule')"><Info :size="12" /></span></th>
                <th>{{ t('creatorHub.discover.colCategory') }}</th>
                <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'followers' }" @click="toggleSort('followers')">{{ t('creatorHub.discover.colFollowers') }}<ArrowDownUp :size="12" /></span></th>
                <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'gmv' }" @click="toggleSort('gmv')">GMV<ArrowDownUp :size="12" /></span></th>
                <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'unitsSold' }" @click="toggleSort('unitsSold')">{{ t('creatorHub.discover.colUnits') }}<ArrowDownUp :size="12" /></span></th>
                <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'avgViews' }" @click="toggleSort('avgViews')">{{ t('creatorHub.discover.colViews') }}<ArrowDownUp :size="12" /></span></th>
                <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'engagementRate' }" @click="toggleSort('engagementRate')">{{ t('creatorHub.discover.colEngagement') }}<ArrowDownUp :size="12" /></span></th>
                <th><span class="ch-sort" :class="{ 'is-active': sort.key === 'platformFulfillmentRate' }" :title="t('creatorHub.find.rate.tip')" @click="toggleSort('platformFulfillmentRate')">{{ t('creatorHub.find.rate.col') }}<ArrowDownUp :size="12" /></span></th>
                <th>{{ t('creatorHub.discover.colHistory') }}</th>
                <th>{{ t('creatorHub.contact.col') }}</th>
                <th v-if="hideSearch">{{ t('creatorHub.find.lib.colSource') }}</th>
                <th><span class="ch-sort" :class="{ 'is-active': sort.key === 'lastSeenAt' }" @click="toggleSort('lastSeenAt')">{{ t('creatorHub.discover.colSeen') }}<ArrowDownUp :size="12" /></span></th>
                <th>{{ t('creatorHub.samples.colActions') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in drawn" :key="row.id" :class="{ 'is-selected': selected.has(row.id), 'ch-row-muted': row.blocked || row.blockedByShop }">
                <td class="chk"><input type="checkbox" :checked="selected.has(row.id)" :aria-label="row.handle" @change="toggleRow(row.id)" /></td>
                <td>
                  <button class="ch-person ch-person-btn" type="button" @click="emit('detail', row)">
                    <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" class="vg-avatar" :src="row.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.avatar)" />
                    <span v-else class="vg-avatar">{{ initialOf(row.nickname || row.handle) }}</span>
                    <span class="vg-list__main">
                      <span class="vg-list__title ch-name">{{ row.nickname || row.handle }}<Star v-if="row.starred" :size="12" class="ch-star" /><Ban v-if="row.blocked || row.blockedByShop" :size="12" class="ch-ban" /><span v-if="isOwn(row)" class="km-tag neutral cf-own" :title="t('creatorHub.own.hint')">{{ t('creatorHub.own.tag') }}</span></span>
                      <span class="vg-list__sub">@{{ row.handle }}<template v-if="row.level"> · Lv.{{ row.level }}</template></span>
                    </span>
                  </button>
                </td>
                <td v-if="showShop" class="vg-muted">{{ shopNames.get(row.shopId) || '-' }}</td>
                <td class="ch-nowrap" :title="scoreTitle(row)"><span class="ch-tier"><i class="ch-tier__badge" :class="`is-${row.tier}`">{{ row.tier }}</i><span class="vg-num">{{ row.score }}</span><span class="ch-tier__bar"><u :class="`is-${row.tier}`" :style="{ width: `${Math.max(0, Math.min(100, row.score))}%` }" /></span></span></td>
                <td><div class="vg-row ch-tags"><span v-for="name in row.categories.slice(0, 2)" :key="name" class="vg-chip">{{ categoryNameLabel(name, t) }}</span><span v-if="row.categories.length > 2" class="vg-muted">+{{ row.categories.length - 2 }}</span></div></td>
                <td class="num ch-nowrap">
                  <div>{{ formatCount(row.followers) }}</div>
                  <div v-if="row.topGender" class="vg-muted ch-sub">{{ row.topGender.key }} {{ row.topGender.share != null ? formatPercent(row.topGender.share, 0) : '' }}<template v-if="row.topAges.length"> · {{ row.topAges[0] }}</template></div>
                </td>
                <td class="num ch-nowrap">{{ gmvText(row) }}</td>
                <td class="num">{{ formatCount(row.unitsSold) }}</td>
                <td class="num">{{ formatCount(row.avgViews) }}</td>
                <td class="num">{{ formatPercent(row.engagementRate, 2) }}</td>
                <td><ChRateCell :rate="row.platformFulfillmentRate" :samples="row.ourSamples" :posted="row.ourFulfilled" /></td>
                <td>
                  <div class="vg-row ch-flags">
                    <span v-if="row.ourSamples" class="vg-pill" :class="row.ourFulfillmentRate != null ? `vg-pill--${rateTone(row.ourFulfillmentRate)}` : 'vg-pill--blue'">{{ t('creatorHub.discover.ourSamples', { count: row.ourSamples }) }}<template v-if="row.ourFulfillmentRate != null"> · {{ formatPercent(row.ourFulfillmentRate, 0) }}</template></span>
                    <span v-if="row.ourGmv > 0" class="vg-pill vg-pill--green">{{ t('creatorHub.discover.sold') }}</span>
                    <span v-if="row.collaborated && !row.ourSamples" class="vg-pill vg-pill--blue">{{ t('creatorHub.discover.collaborated') }}</span>
                    <span v-if="marks?.[row.id]?.invitedAt" class="vg-pill vg-pill--accent co-mark">{{ t('creatorHub.outreach.marks.invited', { date: markDate(marks[row.id].invitedAt) }) }}</span>
                    <span v-else-if="row.invitedIn90d" class="vg-pill vg-pill--amber">{{ t('creatorHub.discover.invited') }}</span>
                    <span v-if="marks?.[row.id]?.messagedAt" class="vg-pill vg-pill--blue co-mark">{{ (marks[row.id].messages || 0) > 1 ? t('creatorHub.outreach.marks.messagedTimes', { date: markDate(marks[row.id].messagedAt), count: marks[row.id].messages }) : t('creatorHub.outreach.marks.messaged', { date: markDate(marks[row.id].messagedAt) }) }}</span>
                    <span v-if="row.risingStar" class="vg-pill vg-pill--violet">Star</span>
                  </div>
                </td>
                <td class="ch-nowrap">
                  <div class="vg-row ch-flags">
                    <button v-if="zaloNumber(row.contact)" class="vg-btn vg-btn--sm" :title="zaloNumber(row.contact)" data-testid="creator-hub-zalo" @click="emit('zalo', row)"><MessageCircle :size="12" />Zalo</button>
                    <span v-else-if="row.contact?.contactInfoAvailable" class="vg-pill vg-pill--blue" :title="t('creatorHub.contact.onBackendHint')">{{ t('creatorHub.contact.onBackend') }}</span>
                    <span v-else-if="row.contact?.email" class="vg-pill" :title="row.contact.email">Email</span>
                    <span v-else-if="row.contact?.bioFetchedAt" class="vg-muted">{{ t('creatorHub.contact.none') }}</span>
                    <span v-else class="vg-muted">-</span>
                    <span v-if="row.contact && row.contact.status !== 'none'" class="vg-pill" :class="statusTone(row.contact.status)">{{ t(`creatorHub.contact.status.${row.contact.status}`) }}</span>
                  </div>
                </td>
                <td v-if="hideSearch" class="cf-srcs ch-nowrap"><span v-for="src in sourceKinds(row)" :key="src" :class="`is-${src}`">{{ t(`creatorHub.find.lib.source.${src}`) }}</span></td>
                <td class="vg-muted ch-nowrap">{{ formatDate(row.lastSeenAt) }}</td>
                <td class="ch-nowrap">
                  <button class="vg-icon-btn" :class="{ 'is-active': row.starred }" :title="row.starred ? t('creatorHub.discover.unstar') : t('creatorHub.discover.star')" @click="emit('star', [row.id], !row.starred)"><Star :size="14" /></button>
                  <button class="vg-icon-btn" :title="t('creatorHub.discover.detail')" data-testid="creator-hub-discover-detail" @click="emit('detail', row)"><Eye :size="14" /></button>
                </td>
              </tr>
              <tr v-if="!paged.length"><td :colspan="(showShop ? 15 : 14) + (hideSearch ? 1 : 0)" class="vg-table__empty">{{ t('creatorHub.samples.noMatch') }}</td></tr>
            </tbody>
          </table>
        </div>
        <div class="ch-pager-wrap"><ChPager v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" /></div>
      </template>
      <div v-if="selected.size" class="co-bar" data-testid="creator-outreach-bar">
        <span class="co-bar__stack">
          <template v-for="row in selectedRows.slice(0, 4)" :key="row.id">
            <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" class="vg-avatar" :src="row.avatar" alt="" referrerpolicy="no-referrer" />
            <span v-else class="vg-avatar">{{ initialOf(row.nickname || row.handle) }}</span>
          </template>
        </span>
        <span class="co-bar__count">{{ t('creatorHub.outreach.bar.selected', { count: selected.size }) }}</span>
        <button v-if="filtered.length > selected.size" class="vg-link" @click="selectAllFiltered">{{ t('creatorHub.outreach.bar.selectAll', { count: Math.min(filtered.length, OUTREACH_TASK_MAX) }) }}</button>
        <button class="vg-link vg-link--muted" @click="selected = new Set()">{{ t('creatorHub.outreach.bar.clear') }}</button>
        <span v-if="willSkip" class="co-bar__note" :title="t('creatorHub.outreach.bar.skipNote', { count: willSkip })"><AlertTriangle :size="14" /><span>{{ t('creatorHub.outreach.bar.skipNote', { count: willSkip }) }}</span></span>
        <div class="co-bar__actions">
          <button class="vg-icon-btn" :disabled="fetchingContacts" :title="t('creatorHub.contact.fetchHint')" data-testid="creator-hub-fetch-contacts" @click="fetchSelected"><RefreshCw v-if="fetchingContacts" :size="14" class="vg-spin" /><Contact v-else :size="14" /></button>
          <button class="vg-icon-btn" :title="t('creatorHub.discover.copyHint')" @click="copyHandles"><Copy :size="14" /></button>
          <button class="vg-icon-btn vg-icon-btn--danger" :title="t('creatorHub.discover.remove')" @click="removeSelected"><Trash2 :size="14" /></button>
          <button class="vg-btn vg-btn--sm vg-btn--outline" @click="starSelected(true)"><Star :size="13" />{{ t('creatorHub.outreach.bar.star') }}</button>
          <button v-if="hideSearch" class="vg-btn vg-btn--sm vg-btn--outline" data-testid="creator-hub-lib-export" @click="emit('export', selectedRows, filtered)"><Download :size="13" />{{ t('creatorHub.find.export.open') }}</button>
          <button v-if="hideSearch && listId" class="vg-icon-btn" :title="t('creatorHub.find.lists.removeFrom')" @click="emit('unlist', [...selected]); selected = new Set()"><FolderMinus :size="14" /></button>
          <button v-if="hideSearch" class="vg-btn vg-btn--sm vg-btn--outline" @click="emit('toList', [...selected])"><FolderPlus :size="13" />{{ t('creatorHub.find.lists.addTo') }}</button>
          <button class="vg-btn vg-btn--sm vg-btn--soft" data-testid="creator-outreach-message-btn" @click="outreach('message')"><MessageSquare :size="13" />{{ t('creatorHub.outreach.bar.message') }}</button>
          <button class="vg-btn vg-btn--sm vg-btn--primary" data-testid="creator-outreach-invite-btn" @click="outreach('invite')"><Send :size="13" />{{ t('creatorHub.outreach.bar.invite') }}</button>
        </div>
      </div>
    </section>
  </div>
</template>
