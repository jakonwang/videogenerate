<script setup lang="ts">
// 达人广场：直接翻平台（和平台「Find creators」同一个接口），翻到哪页读哪页；「不发给」规则在主进程里先排除掉。
import PageQueue from '../../components/PageQueue.vue'
import { isOwner } from '@/lib/teamAccess'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { AlertTriangle, Bookmark, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, Eye, FolderPlus, Info, MessageSquare, RefreshCw, Search, Send, Trash2, UserSearch, Zap } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import { CREATOR_HUB_GMV_GROUPS, CREATOR_HUB_MARKET_CATEGORIES, CREATOR_HUB_UNITS_GROUPS } from '../../../../../shared/creatorHub'
import { CREATOR_HUB_AGE_GROUPS, CREATOR_HUB_CONTACTED_DAY_OPTIONS, CREATOR_HUB_DEFAULT_EXCLUSIONS, type CreatorHubExclusions, type CreatorHubMarketPage, type CreatorHubMarketQuery, type CreatorHubMarketSort } from '../../../../../shared/creatorHubFind'
import { zaloNumber } from '../../../../../shared/creatorHubContacts'
import { OUTREACH_TASK_MAX, type OutreachMark } from '../../../../../shared/creatorOutreach'
import { pageItems } from '../product-research/productResearchUtils'
import { brokenAvatars } from './brokenAvatars'
import { initialOf, creatorHubError, formatCount, formatMoney, formatMoneyShort, formatPercent, shopMoney } from './creatorHubFormat'
import ChQuickPickDialog from './ChQuickPickDialog.vue'
import ChExportDialog from './ChExportDialog.vue'
import ChSaveListDialog from './ChSaveListDialog.vue'

type Form = Omit<CreatorHubMarketQuery, 'shopId'>
type Template = { name: string; form: Form }

const props = defineProps<{ shop: CreatorHubShop | null; shops: CreatorHubShop[]; marks?: Record<string, OutreachMark>; preset?: { seq: number; from: string; query: Partial<CreatorHubMarketQuery> } | null }>()
const emit = defineEmits<{
  invite: [rows: CreatorHubPoolRow[]]
  message: [rows: CreatorHubPoolRow[]]
  detail: [row: CreatorHubPoolRow]
  notify: [text: string, tone: 'success' | 'error' | 'info']
  saved: []
}>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const FORM_KEY = 'creatorHub.marketForm'
const RULES_KEY = 'creatorHub.marketRules'
const TPL_KEY = 'creatorHub.marketTemplates'
const SORTS: CreatorHubMarketSort[] = ['gmv', 'units', 'followers', 'avgViews', 'engagement']

function readJson<T>(key: string, fallback: T): T {
  try { const value = JSON.parse(localStorage.getItem(key) || 'null'); return value && typeof value === 'object' ? value as T : fallback } catch { return fallback }
}
function writeJson(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* storage unavailable */ }
}

function blankForm(): Form {
  return { keyword: '', categoryIds: [], followersMin: undefined, followersMax: undefined, gmvGroups: [], unitsGroups: [], starOnly: false, sort: 'gmv', gender: undefined, ageGroups: [], avgViewsMin: undefined, engagementMin: undefined, contentType: undefined }
}
const form = reactive<Form>({ ...blankForm(), ...readJson<Form>(FORM_KEY, {}) })
const rules = reactive<CreatorHubExclusions>({ ...CREATOR_HUB_DEFAULT_EXCLUSIONS, ...readJson<Partial<CreatorHubExclusions>>(RULES_KEY, {}) })
const showMore = ref(Boolean(form.gender || form.ageGroups?.length || form.avgViewsMin || form.engagementMin || form.contentType || form.starOnly))
const templates = ref<Template[]>(readJson<Template[]>(TPL_KEY, []).filter((item) => item && item.name && item.form))
const activeTpl = ref('')
const tplOpen = ref(false)
const tplName = ref('')

/** 已经发出去的查询（改了筛选要点「搜索」才生效；排序、排除规则、翻页立刻生效） */
const applied = ref<Form>(JSON.parse(JSON.stringify(form)))
const result = ref<CreatorHubMarketPage | null>(null)
const page = ref(1)
const loading = ref(false)
const error = ref('')
/** 平台要拖滑块：给「去验证」按钮，打开这个店的后台让用户自己拖，软件不替人过验证 */
const needsVerify = ref(false)
async function openVerify() {
  if (!props.shop) return
  try { await window.api.tiktokCreatorHub.openBackend({ id: props.shop.id, path: 'affiliate/creator' }) } catch (err) { emit('notify', creatorHubError(err, t), 'error') }
}
const selected = ref<Map<string, CreatorHubPoolRow>>(new Map())
const pickOpen = ref(false)
const exportOpen = ref(false)
const saveOpen = ref(false)
let seq = 0

const rows = computed(() => result.value?.rows || [])
const knownPages = computed(() => Math.max(1, Math.ceil((result.value?.kept || 0) / (result.value?.pageSize || 40))))
// 页码只显示首尾和当前页附近几个，中间用「…」（拆开接着读以后会有几十页）
const pageButtons = computed(() => pageItems(page.value, knownPages.value))
const selectedRows = computed(() => [...selected.value.values()])
const allOnPage = computed(() => rows.value.length > 0 && rows.value.every((row) => selected.value.has(row.id)))
const dirty = computed(() => JSON.stringify(cleanForm(form)) !== JSON.stringify(cleanForm(applied.value)))
const currency = computed(() => shopMoney(props.shops, props.shop?.id))
const gmvLabel = (id: number) => CREATOR_HUB_GMV_GROUPS.find((item) => item.id === id)?.label || String(id)
const categoryName = (id: string) => CREATOR_HUB_MARKET_CATEGORIES.find((item) => item.id === id)?.name || id

function cleanForm(value: Form): Form {
  const num = (input: unknown) => { const n = Number(input); return Number.isFinite(n) && n > 0 ? n : undefined }
  const list = <T,>(input?: T[]) => (input && input.length ? [...input] : undefined)
  return {
    keyword: String(value.keyword || '').trim() || undefined,
    categoryIds: list(value.categoryIds),
    followersMin: num(value.followersMin),
    followersMax: num(value.followersMax),
    gmvGroups: list(value.gmvGroups),
    unitsGroups: list(value.unitsGroups),
    starOnly: value.starOnly || undefined,
    sort: value.sort || 'gmv',
    gender: value.gender || undefined,
    ageGroups: list(value.ageGroups),
    avgViewsMin: num(value.avgViewsMin),
    engagementMin: num(value.engagementMin),
    contentType: value.contentType || undefined,
  }
}

async function load(target = page.value) {
  const shop = props.shop
  if (!shop) return
  const id = ++seq
  loading.value = true
  error.value = ''
  needsVerify.value = false
  try {
    const value = await api.marketBrowse({ query: { ...cleanForm(applied.value), shopId: shop.id }, rules: { ...rules }, page: target })
    if (id !== seq) return
    result.value = value
    page.value = value.page
  } catch (err) {
    if (id !== seq) return
    error.value = creatorHubError(err, t)
    needsVerify.value = String((err as Error)?.message || err).includes('MARKET_VERIFY')
  } finally {
    if (id === seq) loading.value = false
  }
}

function search() {
  similarFrom.value = ''
  applied.value = JSON.parse(JSON.stringify(form))
  writeJson(FORM_KEY, cleanForm(form))
  page.value = 1
  void load(1)
}
function setSort(sort: CreatorHubMarketSort) {
  if (form.sort === sort && applied.value.sort === sort) return
  form.sort = sort
  applied.value = { ...applied.value, sort }
  writeJson(FORM_KEY, cleanForm(form))
  void load(1)
}
function go(target: number) {
  if (target < 1 || loading.value) return
  if (target > knownPages.value && !result.value?.hasMore) return
  void load(target)
}
watch(rules, () => { writeJson(RULES_KEY, { ...rules }); if (result.value) void load(1) }, { deep: true })
/** 找相似：从「我的达人」点过来，带着那个达人的类目 / 粉丝段 / 受众性别来搜（先于下面的首次读取） */
const similarFrom = ref('')
let shopReady = false
watch(() => props.preset?.seq, () => {
  const preset = props.preset
  if (!preset) return
  Object.assign(form, blankForm(), { sort: form.sort }, JSON.parse(JSON.stringify(preset.query)))
  showMore.value = Boolean(form.gender)
  similarFrom.value = preset.from
  applied.value = JSON.parse(JSON.stringify(form))
  page.value = 1
  if (shopReady && props.shop) void load(1)
}, { immediate: true })
watch(() => props.shop?.id, (id) => { result.value = null; selected.value = new Map(); if (id) void load(1) }, { immediate: true })
shopReady = true

function toggleIn<T>(list: T[] | undefined, value: T): T[] {
  const next = [...(list || [])]
  const index = next.indexOf(value)
  if (index >= 0) next.splice(index, 1)
  else next.push(value)
  return next
}
function pickCategory(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  if (value && !(form.categoryIds || []).includes(value)) form.categoryIds = [...(form.categoryIds || []), value]
  ;(event.target as HTMLSelectElement).value = ''
}
function resetForm() {
  Object.assign(form, blankForm())
  activeTpl.value = ''
}

// ===== 模板 =====
function applyTemplate(item: Template) {
  Object.assign(form, blankForm(), JSON.parse(JSON.stringify(item.form)))
  activeTpl.value = item.name
  tplOpen.value = false
  showMore.value = Boolean(form.gender || form.ageGroups?.length || form.avgViewsMin || form.engagementMin || form.contentType || form.starOnly)
  search()
}
function saveTemplate() {
  const name = tplName.value.trim().slice(0, 30)
  if (!name) return
  templates.value = [{ name, form: cleanForm(form) }, ...templates.value.filter((item) => item.name !== name)].slice(0, 20)
  writeJson(TPL_KEY, templates.value)
  activeTpl.value = name
  tplName.value = ''
  tplOpen.value = false
  emit('notify', t('creatorHub.find.tplSaved', { name }), 'success')
}
function removeTemplate(name: string) {
  templates.value = templates.value.filter((item) => item.name !== name)
  writeJson(TPL_KEY, templates.value)
  if (activeTpl.value === name) activeTpl.value = ''
}
function closeTplMenu(event: MouseEvent) {
  if (!(event.target as HTMLElement)?.closest?.('.cf-tpl')) tplOpen.value = false
}
watch(tplOpen, (open) => { if (open) document.addEventListener('mousedown', closeTplMenu); else document.removeEventListener('mousedown', closeTplMenu) })
onBeforeUnmount(() => document.removeEventListener('mousedown', closeTplMenu))

// ===== 选人 =====
function toggleRow(row: CreatorHubPoolRow) {
  const next = new Map(selected.value)
  if (next.has(row.id)) next.delete(row.id)
  else next.set(row.id, row)
  selected.value = next
}
function togglePage() {
  const next = new Map(selected.value)
  if (allOnPage.value) rows.value.forEach((row) => next.delete(row.id))
  else rows.value.forEach((row) => next.set(row.id, row))
  selected.value = next
}
function onPicked(picked: CreatorHubPoolRow[]) {
  const next = new Map(selected.value)
  for (const row of picked) next.set(row.id, row)
  selected.value = next
  pickOpen.value = false
  emit('notify', t('creatorHub.find.pick.done', { count: picked.length }), 'success')
}
function outreach(kind: 'invite' | 'message') {
  const list = selectedRows.value.slice(0, OUTREACH_TASK_MAX)
  if (!list.length) return
  if (kind === 'invite') emit('invite', list)
  else emit('message', list)
}
async function saveToLibrary(payload: { listId?: string; newListName?: string }) {
  const shop = props.shop
  if (!shop || !selected.value.size) return
  try {
    const value = await api.saveToLibrary({ shopId: shop.id, ids: [...selected.value.keys()], source: 'market', ...payload })
    saveOpen.value = false
    emit('notify', t('creatorHub.find.savedToLibrary', { added: value.added, updated: value.updated }), 'success')
    emit('saved')
  } catch (err) { emit('notify', creatorHubError(err, t), 'error') }
}

// ===== 显示 =====
function gmvText(row: CreatorHubPoolRow) {
  return row.gmv != null ? formatMoneyShort(row.gmv, currency.value) : row.gmvRange || '-'
}
function femaleShare(row: CreatorHubPoolRow) {
  if (!row.topGender || row.topGender.share == null) return null
  const female = /female|女|nữ/i.test(row.topGender.key)
  return female ? row.topGender.share : 1 - row.topGender.share
}
function audienceText(row: CreatorHubPoolRow) {
  const share = femaleShare(row)
  if (share == null) return row.topAges[0] || '-'
  const female = share >= 0.5
  return `${female ? t('creatorHub.find.female') : t('creatorHub.find.male')} ${formatPercent(female ? share : 1 - share, 0)}${row.topAges[0] ? ` · ${row.topAges[0]}` : ''}`
}
function markDate(ts?: number) {
  if (!ts) return ''
  const date = new Date(ts)
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
const conditionText = computed(() => {
  const value = cleanForm(applied.value)
  const parts: string[] = []
  if (value.keyword) parts.push(`“${value.keyword}”`)
  if (value.categoryIds?.length) parts.push(value.categoryIds.map(categoryName).join('/'))
  if (value.followersMin || value.followersMax) parts.push(`${t('creatorHub.find.followers')} ${value.followersMin ? formatCount(value.followersMin) : '0'}–${value.followersMax ? formatCount(value.followersMax) : '∞'}`)
  if (value.gmvGroups?.length) parts.push(`GMV ${value.gmvGroups.map(gmvLabel).join('/')}`)
  if (value.gender) parts.push(t(`creatorHub.find.gender.${value.gender}`))
  if (value.avgViewsMin) parts.push(`${t('creatorHub.find.avgViews')} ≥ ${formatCount(value.avgViewsMin)}`)
  if (value.engagementMin) parts.push(`${t('creatorHub.find.engagement')} ≥ ${value.engagementMin}%`)
  return parts.join(' · ') || t('creatorHub.find.noCondition')
})
const exportFileName = computed(() => `${t('creatorHub.find.src.market')}_${props.shop?.name || ''}_${new Date().toISOString().slice(0, 10)}`)
</script>

<template>
  <div class="vg-stack" data-testid="creator-hub-market">
    <div v-if="!shop" class="vg-card vg-empty">
      <span class="vg-empty__icon"><UserSearch :size="26" /></span>
      <h3>{{ t('creatorHub.find.pickShopTitle') }}</h3>
      <p>{{ t('creatorHub.find.pickShopDesc') }}</p>
    </div>
    <template v-else>
      <section class="vg-card vg-card--flush cf-card">
        <div class="cf-fbox">
          <div class="cf-frow">
            <label class="vg-search" style="width: 210px">
              <Search :size="15" />
              <input v-model="form.keyword" class="vg-input" :placeholder="t('creatorHub.find.keyword')" :aria-label="t('creatorHub.find.keyword')" data-testid="creator-hub-market-keyword" @keydown.enter="search" />
            </label>
            <select class="vg-select" style="width: 170px" :aria-label="t('creatorHub.discover.category')" @change="pickCategory">
              <option value="">{{ form.categoryIds?.length ? form.categoryIds.map(categoryName).join(' · ') : t('creatorHub.find.allCategories') }}</option>
              <option v-for="item in CREATOR_HUB_MARKET_CATEGORIES" :key="item.id" :value="item.id" :disabled="form.categoryIds?.includes(item.id)">{{ item.name }}</option>
            </select>
            <button v-if="form.categoryIds?.length" type="button" class="cf-more" @click="form.categoryIds = []">{{ t('creatorHub.find.clearCategory') }}</button>
            <span class="cf-range"><em>{{ t('creatorHub.find.followers') }}</em><input v-model.number="form.followersMin" type="number" min="0" :placeholder="t('creatorHub.discover.min')" :aria-label="t('creatorHub.discover.min')" />–<input v-model.number="form.followersMax" type="number" min="0" :placeholder="t('creatorHub.discover.max')" :aria-label="t('creatorHub.discover.max')" /></span>
            <span class="cf-chips"><em>GMV</em><button v-for="item in CREATOR_HUB_GMV_GROUPS" :key="item.id" type="button" class="cf-chip" :class="{ 'is-on': form.gmvGroups?.includes(item.id) }" @click="form.gmvGroups = toggleIn(form.gmvGroups, item.id)">{{ item.label }}</button></span>
            <span class="cf-chips"><em>{{ t('creatorHub.find.units') }}</em><button v-for="item in CREATOR_HUB_UNITS_GROUPS" :key="item.id" type="button" class="cf-chip" :class="{ 'is-on': form.unitsGroups?.includes(item.id) }" @click="form.unitsGroups = toggleIn(form.unitsGroups, item.id)">{{ item.label }}</button></span>
            <button type="button" class="cf-more" :aria-expanded="showMore" @click="showMore = !showMore">{{ t('creatorHub.find.moreFilters') }}<ChevronUp v-if="showMore" :size="14" /><ChevronDown v-else :size="14" /></button>
            <div class="cf-tpl">
              <button type="button" class="cf-tpl__btn" :aria-expanded="tplOpen" @click="tplOpen = !tplOpen"><Bookmark :size="14" />{{ t('creatorHub.find.tpl') }}<b>{{ activeTpl || t('creatorHub.find.tplNone') }}</b><ChevronDown :size="14" /></button>
              <div v-if="tplOpen" class="cf-tpl__menu" role="menu">
                <div v-if="!templates.length" class="cf-tpl__empty">{{ t('creatorHub.find.tplEmpty') }}</div>
                <div v-for="item in templates" :key="item.name" class="cf-tpl__item">
                  <button type="button" :title="item.name" @click="applyTemplate(item)">{{ item.name }}</button>
                  <button type="button" class="vg-icon-btn" :title="t('creatorHub.find.tplRemove')" @click="removeTemplate(item.name)"><Trash2 :size="13" /></button>
                </div>
                <div class="cf-tpl__save">
                  <input v-model="tplName" class="vg-input" maxlength="30" :placeholder="t('creatorHub.find.tplNamePlaceholder')" @keydown.enter="saveTemplate" />
                  <button type="button" class="vg-btn vg-btn--sm vg-btn--soft" :disabled="!tplName.trim()" @click="saveTemplate">{{ t('creatorHub.find.tplSave') }}</button>
                </div>
              </div>
            </div>
          </div>
          <div v-if="showMore" class="cf-frow">
            <span class="cf-lbl">{{ t('creatorHub.find.more') }}</span>
            <span class="cf-range"><em>{{ t('creatorHub.find.avgViews') }} ≥</em><input v-model.number="form.avgViewsMin" type="number" min="0" placeholder="5000" :aria-label="t('creatorHub.find.avgViews')" /></span>
            <span class="cf-range"><em>{{ t('creatorHub.find.engagement') }} ≥</em><input v-model.number="form.engagementMin" type="number" min="0" max="100" step="0.5" placeholder="3" style="width: 40px" :aria-label="t('creatorHub.find.engagement')" />%</span>
            <span class="cf-chips"><em>{{ t('creatorHub.find.audience') }}</em>
              <button type="button" class="cf-chip" :class="{ 'is-on': form.gender === 'female' }" @click="form.gender = form.gender === 'female' ? undefined : 'female'">{{ t('creatorHub.find.gender.female') }}</button>
              <button type="button" class="cf-chip" :class="{ 'is-on': form.gender === 'male' }" @click="form.gender = form.gender === 'male' ? undefined : 'male'">{{ t('creatorHub.find.gender.male') }}</button>
            </span>
            <span class="cf-chips"><button v-for="item in CREATOR_HUB_AGE_GROUPS" :key="item.id" type="button" class="cf-chip" :class="{ 'is-on': form.ageGroups?.includes(item.id) }" @click="form.ageGroups = toggleIn(form.ageGroups, item.id)">{{ item.label }}</button></span>
            <span class="cf-chips">
              <button type="button" class="cf-chip" :class="{ 'is-on': form.contentType === 'video' }" @click="form.contentType = form.contentType === 'video' ? undefined : 'video'">{{ t('creatorHub.find.video') }}</button>
              <button type="button" class="cf-chip" :class="{ 'is-on': form.contentType === 'live' }" @click="form.contentType = form.contentType === 'live' ? undefined : 'live'">{{ t('creatorHub.find.live') }}</button>
            </span>
            <button type="button" class="cf-chip" :class="{ 'is-on': form.starOnly }" @click="form.starOnly = !form.starOnly">{{ t('creatorHub.find.risingStar') }}</button>
          </div>
          <div class="cf-frow">
            <span class="cf-lbl" :title="t('creatorHub.find.exNote')">{{ t('creatorHub.find.exclude') }}</span>
            <span class="cf-ex" :class="{ 'is-off': !rules.contactedDays }" :title="t('creatorHub.find.ex.contactedHint')">
              <Check v-if="rules.contactedDays" :size="13" />
              <select v-model.number="rules.contactedDays" :aria-label="t('creatorHub.find.ex.contactedLabel')">
                <option :value="0">{{ t('creatorHub.find.ex.contactedOff') }}</option>
                <option v-for="days in CREATOR_HUB_CONTACTED_DAY_OPTIONS" :key="days" :value="days">{{ t('creatorHub.find.ex.contacted', { days }) }}</option>
              </select>
              <b v-if="rules.contactedDays && result">· {{ result.excludedByReason.contacted }}</b>
            </span>
            <button type="button" class="cf-ex" :class="{ 'is-off': !rules.platformInvited }" :aria-pressed="rules.platformInvited" :title="t('creatorHub.find.ex.platformInvitedHint')" @click="rules.platformInvited = !rules.platformInvited"><Check v-if="rules.platformInvited" :size="13" />{{ t('creatorHub.find.ex.platformInvited') }}<b v-if="rules.platformInvited && result">· {{ result.excludedByReason.platformInvited }}</b></button>
            <button type="button" class="cf-ex" :class="{ 'is-off': !rules.connected }" :aria-pressed="rules.connected" :title="t('creatorHub.find.ex.connectedHint')" @click="rules.connected = !rules.connected"><Check v-if="rules.connected" :size="13" />{{ t('creatorHub.find.ex.connected') }}<b v-if="rules.connected && result">· {{ result.excludedByReason.connected }}</b></button>
            <button type="button" class="cf-ex" :class="{ 'is-off': !rules.blocked }" :aria-pressed="rules.blocked" @click="rules.blocked = !rules.blocked"><Check v-if="rules.blocked" :size="13" />{{ t('creatorHub.find.ex.blocked') }}<b v-if="rules.blocked && result?.excludedByReason.blocked">· {{ result.excludedByReason.blocked }}</b></button>
            <button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" style="margin-left: auto" @click="resetForm">{{ t('creatorHub.find.reset') }}</button>
            <button type="button" class="vg-btn vg-btn--primary" :class="{ 'is-dirty': dirty }" :disabled="loading" data-testid="creator-hub-market-search" @click="search"><RefreshCw v-if="loading" :size="14" class="vg-spin" /><Search v-else :size="14" />{{ t('creatorHub.find.search') }}</button>
          </div>
        </div>

        <div v-if="similarFrom" class="vg-notice vg-notice--accent cf-alert" data-testid="creator-hub-market-similar"><UserSearch :size="16" /><span>{{ t('creatorHub.find.similar.banner', { handle: similarFrom, condition: conditionText }) }}</span><em><button class="vg-btn vg-btn--sm vg-btn--outline" @click="similarFrom = ''">{{ t('creatorHub.find.similar.dismiss') }}</button></em></div>
        <div class="cf-reshead">
          <span class="cf-live">{{ t('creatorHub.find.live2') }}</span>
          <span v-if="result" data-testid="creator-hub-market-summary">
            {{ t('creatorHub.find.loaded', { loaded: formatCount(result.loaded) }) }}<template v-if="result.hasMore">{{ t('creatorHub.find.hasMore') }}</template>，
            {{ t('creatorHub.find.keptPre') }}<b class="vg-num">{{ formatCount(result.kept) }}</b>{{ t('creatorHub.find.keptPost') }}<template v-if="result.excluded">，{{ t('creatorHub.find.excludedPre') }}<b class="vg-num cf-warn">{{ formatCount(result.excluded) }}</b>{{ t('creatorHub.find.excludedPost') }}</template>
          </span>
          <span v-if="result?.splits" class="vg-muted cf-split" data-testid="creator-hub-market-split"><Info :size="13" />{{ t('creatorHub.find.splitNote', { n: result.splits + 1 }) }}</span>
          <span v-if="loading"><PageQueue name="market" :cancel="Boolean(result)">{{ result?.splits ? '' : t('creatorHub.find.loading') }}</PageQueue></span>
          <div class="cf-reshead__rt">
            <span>{{ t('creatorHub.find.sortBy') }}</span>
            <span class="cf-chips"><button v-for="item in SORTS" :key="item" type="button" class="cf-chip" :class="{ 'is-on': (applied.sort || 'gmv') === item }" :disabled="loading" @click="setSort(item)">{{ t(`creatorHub.find.sort.${item}`) }}</button></span>
          </div>
        </div>

        <div v-if="error" class="vg-notice vg-notice--danger cf-alert" role="alert"><AlertTriangle :size="16" /><span>{{ error }}</span><em><button v-if="needsVerify && isOwner()" class="vg-btn vg-btn--sm vg-btn--primary" @click="openVerify">{{ t('creatorHub.find.verify') }}</button><button class="vg-btn vg-btn--sm vg-btn--outline" @click="load(page)">{{ t('creatorHub.find.retry') }}</button></em></div>
        <div v-if="loading && !result" class="cf-loading"><RefreshCw :size="16" class="vg-spin" /><PageQueue name="market">{{ t('creatorHub.find.loading') }}</PageQueue></div>
        <div v-else-if="result && !rows.length && !loading" class="vg-empty">
          <span class="vg-empty__icon"><UserSearch :size="26" /></span>
          <h3>{{ t('creatorHub.find.emptyTitle') }}</h3>
          <p>{{ result.excluded ? t('creatorHub.find.emptyExcluded', { count: result.excluded }) : t('creatorHub.find.emptyDesc') }}</p>
        </div>
        <div v-else-if="result" class="ch-table-scroll cf-table-wrap" :class="{ 'is-busy': loading }">
          <table class="vg-table vg-table--compact" data-testid="creator-hub-market-table">
            <thead>
              <tr>
                <th class="chk"><input type="checkbox" :checked="allOnPage" :aria-label="t('creatorHub.discover.selectPage')" @change="togglePage" /></th>
                <th>{{ t('creatorHub.samples.colCreator') }}</th>
                <th>{{ t('creatorHub.discover.colCategory') }}</th>
                <th class="num">{{ t('creatorHub.find.followers') }}</th>
                <th class="num">{{ t('creatorHub.find.gmv30') }}</th>
                <th class="num">{{ t('creatorHub.find.units') }}</th>
                <th class="num">{{ t('creatorHub.find.avgViews') }}</th>
                <th class="num">{{ t('creatorHub.find.engagement') }}</th>
                <th>{{ t('creatorHub.find.audience') }}</th>
                <th>{{ t('creatorHub.contact.col') }}</th>
                <th>{{ t('creatorHub.find.withShop') }}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id" :class="{ 'is-selected': selected.has(row.id) }">
                <td class="chk"><input type="checkbox" :checked="selected.has(row.id)" :aria-label="row.handle" @change="toggleRow(row)" /></td>
                <td>
                  <button class="ch-person ch-person-btn" type="button" @click="emit('detail', row)">
                    <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" class="vg-avatar" :src="row.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.avatar)" />
                    <span v-else class="vg-avatar">{{ initialOf(row.nickname || row.handle) }}</span>
                    <span class="vg-list__main">
                      <span class="vg-list__title">{{ row.nickname || row.handle }}</span>
                      <span class="vg-list__sub">@{{ row.handle }}<template v-if="row.level"> · Lv.{{ row.level }}</template></span>
                    </span>
                  </button>
                </td>
                <td><div class="vg-row ch-tags"><span v-for="name in row.categories.slice(0, 2)" :key="name" class="vg-chip">{{ name }}</span><span v-if="row.categories.length > 2" class="vg-muted">+{{ row.categories.length - 2 }}</span></div></td>
                <td class="num">{{ formatCount(row.followers) }}</td>
                <td class="num ch-nowrap" :title="row.gmv != null ? formatMoney(row.gmv, currency) : ''">{{ gmvText(row) }}</td>
                <td class="num">{{ formatCount(row.unitsSold) }}</td>
                <td class="num">{{ formatCount(row.avgViews) }}</td>
                <td class="num">{{ formatPercent(row.engagementRate, 1) }}</td>
                <td>
                  <div class="cf-aud">
                    <span class="ch-nowrap">{{ audienceText(row) }}</span>
                    <span v-if="femaleShare(row) != null" class="cf-aud__bar"><u :style="{ width: `${Math.round((femaleShare(row) || 0) * 100)}%` }" /><s :style="{ width: `${100 - Math.round((femaleShare(row) || 0) * 100)}%` }" /></span>
                  </div>
                </td>
                <td>
                  <span v-if="zaloNumber(row.contact) || row.contact?.phone || row.contact?.email" class="cf-ct">
                    <span v-if="zaloNumber(row.contact)" class="is-zalo">Zalo</span>
                    <span v-if="row.contact?.phone" class="is-phone">{{ t('creatorHub.find.phone') }}</span>
                    <span v-if="row.contact?.email" class="is-mail">{{ t('creatorHub.find.email') }}</span>
                  </span>
                  <span v-else-if="row.contact?.contactInfoAvailable" class="vg-pill vg-pill--blue" :title="t('creatorHub.contact.onBackendHint')">{{ t('creatorHub.contact.onBackend') }}</span>
                  <span v-else class="vg-muted">—</span>
                </td>
                <td class="ch-nowrap">
                  <div class="vg-row ch-flags">
                    <span v-if="row.ourSamples" class="vg-pill vg-pill--blue">{{ t('creatorHub.discover.ourSamples', { count: row.ourSamples }) }}</span>
                    <span v-else-if="row.collaborated" class="vg-pill vg-pill--blue">{{ t('creatorHub.discover.collaborated') }}</span>
                    <span v-if="marks?.[row.id]?.invitedAt" class="vg-pill vg-pill--accent co-mark">{{ t('creatorHub.outreach.marks.invited', { date: markDate(marks[row.id].invitedAt) }) }}</span>
                    <span v-else-if="row.invitedIn90d" class="vg-pill vg-pill--amber">{{ t('creatorHub.discover.invited') }}</span>
                    <span v-if="marks?.[row.id]?.messagedAt" class="vg-pill vg-pill--blue co-mark">{{ t('creatorHub.outreach.marks.messaged', { date: markDate(marks[row.id].messagedAt) }) }}</span>
                    <span v-if="row.risingStar" class="vg-pill vg-pill--violet">Star</span>
                    <span v-if="!row.ourSamples && !row.collaborated && !row.invitedIn90d && !marks?.[row.id]" class="vg-muted">{{ t('creatorHub.find.never') }}</span>
                  </div>
                </td>
                <td><button class="vg-icon-btn" :title="t('creatorHub.discover.detail')" @click="emit('detail', row)"><Eye :size="14" /></button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="result && rows.length" class="cf-pager">
          <span>{{ t('creatorHub.find.perPage', { count: result.pageSize }) }}</span>
          <button class="vg-pg" :disabled="page <= 1 || loading" :aria-label="t('creatorHub.pager.prev')" @click="go(page - 1)"><ChevronLeft :size="14" /></button>
          <template v-for="(n, i) in pageButtons" :key="`${n}-${i}`"><button v-if="n === '…'" class="vg-pg is-gap" disabled>…</button><button v-else class="vg-pg" :class="{ 'is-active': n === page }" :disabled="loading" @click="go(n)">{{ n }}</button></template>
          <button v-if="result.hasMore" class="vg-pg is-gap" disabled>…</button>
          <button class="vg-pg" :disabled="loading || (page >= knownPages && !result.hasMore)" :aria-label="t('creatorHub.pager.next')" data-testid="creator-hub-market-next" @click="go(page + 1)"><ChevronRight :size="14" /></button>
          <span class="cf-pager__rt"><Info :size="13" /> {{ t('creatorHub.find.prefetchNote') }}</span>
        </div>
      </section>

      <div class="co-bar cf-bar" data-testid="creator-hub-market-bar">
        <span v-if="selected.size" class="co-bar__stack">
          <template v-for="row in selectedRows.slice(0, 4)" :key="row.id">
            <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" class="vg-avatar" :src="row.avatar" alt="" referrerpolicy="no-referrer" />
            <span v-else class="vg-avatar">{{ initialOf(row.nickname || row.handle) }}</span>
          </template>
        </span>
        <span class="co-bar__count">{{ t('creatorHub.outreach.bar.selected', { count: selected.size }) }}</span>
        <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" data-testid="creator-hub-quick-pick" @click="pickOpen = true"><Zap :size="13" />{{ t('creatorHub.find.pick.open') }}</button>
        <button v-if="selected.size" class="vg-link vg-link--muted" @click="selected = new Map()">{{ t('creatorHub.outreach.bar.clear') }}</button>
        <span v-if="selected.size > OUTREACH_TASK_MAX" class="co-bar__note"><AlertTriangle :size="14" /><span>{{ t('creatorHub.find.overTaskMax', { max: OUTREACH_TASK_MAX }) }}</span></span>
        <div class="co-bar__actions">
          <button class="vg-btn vg-btn--sm vg-btn--outline" :disabled="!selected.size" data-testid="creator-hub-export-btn" @click="exportOpen = true"><Download :size="13" />{{ t('creatorHub.find.export.open') }}</button>
          <button class="vg-btn vg-btn--sm vg-btn--outline" :disabled="!selected.size" data-testid="creator-hub-save-library" @click="saveOpen = true"><FolderPlus :size="13" />{{ t('creatorHub.find.saveLibrary') }}</button>
          <button class="vg-btn vg-btn--sm vg-btn--soft" :disabled="!selected.size" @click="outreach('message')"><MessageSquare :size="13" />{{ t('creatorHub.outreach.bar.message') }}</button>
          <button class="vg-btn vg-btn--sm vg-btn--primary" :disabled="!selected.size" @click="outreach('invite')"><Send :size="13" />{{ t('creatorHub.outreach.bar.invite') }}</button>
        </div>
      </div>
    </template>

    <ChQuickPickDialog
      :open="pickOpen"
      :shop="shop"
      :query="shop ? { ...cleanForm(applied), shopId: shop.id } : null"
      :rules="rules"
      :condition="conditionText"
      :template="activeTpl"
      @close="pickOpen = false"
      @picked="onPicked"
    />
    <ChExportDialog :open="exportOpen" :rows="selectedRows" :all-rows="selectedRows" :shops="shops" :marks="marks" :source="t('creatorHub.find.src.market')" :file-name="exportFileName" @close="exportOpen = false" @notify="(text, tone) => emit('notify', text, tone)" />
    <ChSaveListDialog :open="saveOpen" :count="selected.size" @close="saveOpen = false" @save="saveToLibrary" />
  </div>
</template>
