<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  Archive, ArrowDownUp, BarChart3, ChevronRight, Copy, Eye, FolderOpen, List, Loader2, MoreHorizontal, Package,
  Pencil, Play, Plus, RefreshCw, Search, ShoppingBag, ShoppingCart, Smartphone, Star, Trash2, TrendingUp, X, Radar, Sparkles, Swords,
} from 'lucide-vue-next'
import type {
  ProductResearchResult,
  ProductResearchScheme,
  ProductResearchSchemeState,
  ProductResearchSnapshot,
  ProductResearchTask,
} from '../../../../shared/productResearch'
import PrPageHead from './product-research/PrPageHead.vue'
import CollectTasks from './product-research/CollectTasks.vue'
import PrPager from './product-research/PrPager.vue'
import { vFloatMenu } from './product-research/floatMenu'
import CompetitorRadarPanel from '../components/ai/CompetitorRadarPanel.vue'
import SourcingPanel from './product-research/sourcing/SourcingPanel.vue'
import ShopBattlePanel from './product-research/battle/ShopBattlePanel.vue'
import PrThumb from './product-research/PrThumb.vue'
import PrToast from './product-research/PrToast.vue'
import PrConfirmDialog from './product-research/PrConfirmDialog.vue'
import PrPairingDialog from './product-research/PrPairingDialog.vue'
import PrSchemeFormDialog from './product-research/PrSchemeFormDialog.vue'
import {
  MARKET_OPTIONS, SCHEME_STATUS_OPTIONS, SOP_STEPS, formatDate, formatNumber, marketOf,
  ratio, schemeStatusLabel, stageLabel, type SchemeFormValue,
} from './product-research/productResearchUtils'
import type { YieldBy, YieldRow } from '../../../../shared/styleBoard'
import { PRODUCT_RESEARCH_SOURCES, type ProductResearchSource } from '../../../../shared/productResearch'
import './product-research/product-research.css'
import './product-research/sourcing/sourcing.css'
import { sourcingIntent, type SourcingIntent } from './product-research/sourcing/sourcingIntent'
import { battleIntent } from './product-research/battle/battleIntent'

type Tab = 'schemes' | 'sourcing' | 'tasks' | 'analytics' | 'radar' | 'battle'
type SortKey = 'name' | 'updatedAt'

const router = useRouter()

const tab = ref<Tab>('schemes')
/** 竞品雷达「找货源」：带着关键词跳到按爆款挑货源 */
function findSource(keyword: string) {
  if (!hasSourcing) return
  sourcingIntent.value = { keyword, at: Date.now() }
  tab.value = 'sourcing'
}
/** 竞店分析「按这个方向挑货源」：带着存好的画像过去 */
function useDirection(intent: SourcingIntent) {
  if (!hasSourcing) return
  sourcingIntent.value = intent
  tab.value = 'sourcing'
}
/** 挑货源页「回到竞店分析」 */
watch(battleIntent, (intent) => { if (intent) tab.value = 'battle' })
/** 网页版暂时没有挑货源的服务端，入口只在桌面端显示 */
const hasSourcing = Boolean(window.api.sourcingPick)
/** 竞店分析要读电脑上登录的 FastMoss 页面，只在桌面端显示 */
const hasBattle = Boolean(window.api.shopBattle)
const schemes = ref<ProductResearchScheme[]>([])
const loading = ref(true)
const loadError = ref('')
const snapshot = ref<ProductResearchSnapshot | null>(null)
const schemeStates = ref<Record<string, ProductResearchSchemeState | null>>({})
const analyticsLoading = ref(false)

const filters = reactive({ q: '', status: 'all', market: 'all', stage: 'all', time: 'all' })
const sort = reactive<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'updatedAt', dir: 'desc' })
const page = ref(1)
const pageSize = ref(10)
const selected = ref<string[]>([])
const menuFor = ref('')

const formOpen = ref(false)
const formBusy = ref(false)
const formMode = ref<'create' | 'edit'>('create')
const formInitial = ref<Partial<SchemeFormValue> | null>(null)
const editingId = ref('')
const pairingOpen = ref(false)
const sopGuideOpen = ref(false)
const confirmState = ref<{ title: string; message: string; confirmText: string; action: () => Promise<void> } | null>(null)
const confirmBusy = ref(false)
const toast = ref<{ id: number; text: string; tone: 'info' | 'success' | 'error' } | null>(null)

let toastTimer: ReturnType<typeof setTimeout> | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null

function notify(text: string, tone: 'info' | 'success' | 'error' = 'info') {
  toast.value = { id: Date.now(), text, tone }
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = null }, 3000)
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error)
}

// ===== Data =====
async function loadSchemes() {
  loadError.value = ''
  try {
    schemes.value = await window.api.productResearch.listSchemes()
    const ids = new Set(schemes.value.map((item) => item.id))
    selected.value = selected.value.filter((id) => ids.has(id))
  } catch (error) {
    loadError.value = errorText(error)
  } finally {
    loading.value = false
  }
}

async function loadSnapshot() {
  try { snapshot.value = await window.api.productResearch.snapshot() } catch { /* server may be starting */ }
}

async function loadSchemeStates() {
  analyticsLoading.value = true
  try {
    const entries = await Promise.all(schemes.value.map(async (scheme) => [scheme.id, await window.api.productResearch.getSchemeState(scheme.id)] as const))
    schemeStates.value = Object.fromEntries(entries)
  } finally {
    analyticsLoading.value = false
  }
}

// ===== 命中率：采集的款最后卖得怎么样 =====
const hasYield = Boolean(window.api.productCodes?.researchYield)
const yieldBy = ref<YieldBy>('keyword')
const yieldRows = ref<YieldRow[]>([])
const yieldCurrency = ref('')
async function loadYield() {
  if (!hasYield) return
  try {
    const result = await window.api.productCodes.researchYield(yieldBy.value)
    yieldRows.value = result.rows
    yieldCurrency.value = result.currency
  } catch { yieldRows.value = [] }
}
watch(yieldBy, () => void loadYield())
const yieldName = (key: string) => (yieldBy.value === 'source' ? PRODUCT_RESEARCH_SOURCES[key as ProductResearchSource]?.label || key : key)

async function refreshAll() {
  await Promise.all([loadSchemes(), loadSnapshot()])
  if (tab.value === 'analytics') await Promise.all([loadSchemeStates(), loadYield()])
}

const onlineDevices = computed(() => snapshot.value?.devices.filter((item) => item.connected).length || 0)

// ===== Filtering =====
function withinTime(ts: number) {
  if (filters.time === 'all') return true
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  if (filters.time === '7d') start.setDate(start.getDate() - 6)
  if (filters.time === '30d') start.setDate(start.getDate() - 29)
  return ts >= start.getTime()
}

/** 方案列表顶上的汇总数字 */
const schemeSummary = computed(() => {
  const results = schemes.value.reduce((sum, item) => sum + (item.resultCount || 0), 0)
  const candidates = schemes.value.reduce((sum, item) => sum + (item.candidateCount || 0), 0)
  return {
    active: schemes.value.filter((item) => item.status === 'active').length,
    results,
    candidates,
    rate: results ? `${Math.round((candidates / results) * 1000) / 10}%` : '',
    hits: schemes.value.filter((item) => item.sopStage >= SOP_STEPS.length).length,
  }
})
const statusCount = (status: string) => schemes.value.filter((item) => item.status === status).length
/** 每个方案拿一张采到的商品图当封面 */
const schemeCovers = computed(() => {
  const map = new Map<string, ProductResearchResult>()
  for (const result of snapshot.value?.results || []) if (result.schemeId && !map.has(result.schemeId) && (result.imagePath || result.imageDataUrl)) map.set(result.schemeId, result)
  return map
})
const funnelRate = (scheme: ProductResearchScheme) => `${Math.round(((scheme.candidateCount || 0) / Math.max(1, scheme.resultCount)) * 1000) / 10}%`

const filteredSchemes = computed(() => {
  const q = filters.q.trim().toLowerCase()
  const list = schemes.value.filter((scheme) => {
    if (q && !`${scheme.name} ${scheme.need} ${scheme.note || ''}`.toLowerCase().includes(q)) return false
    if (filters.status !== 'all' && scheme.status !== filters.status) return false
    if (filters.market !== 'all' && scheme.market !== filters.market) return false
    if (filters.stage !== 'all' && scheme.sopStage !== Number(filters.stage)) return false
    return withinTime(scheme.createdAt)
  })
  const dir = sort.dir === 'asc' ? 1 : -1
  return list.sort((a, b) => {
    if (Boolean(a.starred) !== Boolean(b.starred)) return a.starred ? -1 : 1
    if (sort.key === 'name') return a.name.localeCompare(b.name, 'zh-CN') * dir
    return (a.updatedAt - b.updatedAt) * dir
  })
})

const pagedSchemes = computed(() => filteredSchemes.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const hasFilters = computed(() => Boolean(filters.q.trim()) || filters.status !== 'all' || filters.market !== 'all' || filters.stage !== 'all' || filters.time !== 'all')
const pageAllSelected = computed(() => pagedSchemes.value.length > 0 && pagedSchemes.value.every((item) => selected.value.includes(item.id)))

watch(filters, () => { page.value = 1 })

function toggleSort(key: SortKey) {
  if (sort.key === key) sort.dir = sort.dir === 'asc' ? 'desc' : 'asc'
  else { sort.key = key; sort.dir = key === 'name' ? 'asc' : 'desc' }
}

function togglePageSelection() {
  const ids = pagedSchemes.value.map((item) => item.id)
  selected.value = pageAllSelected.value ? selected.value.filter((id) => !ids.includes(id)) : [...new Set([...selected.value, ...ids])]
}

function resetFilters() {
  Object.assign(filters, { q: '', status: 'all', market: 'all', stage: 'all', time: 'all' })
}

function statusTone(status: string) {
  return status === 'active' ? 'green' : status === 'pending' ? 'amber' : status === 'completed' ? 'blue' : ''
}

// ===== Scheme actions =====
function openScheme(id: string) {
  router.push({ name: 'product-research-detail', params: { schemeId: id } })
}

function openCreate() {
  formMode.value = 'create'
  formInitial.value = null
  editingId.value = ''
  formOpen.value = true
}

function openEdit(scheme: ProductResearchScheme) {
  menuFor.value = ''
  formMode.value = 'edit'
  formInitial.value = { name: scheme.name, need: scheme.need, market: scheme.market, note: scheme.note || '' }
  editingId.value = scheme.id
  formOpen.value = true
}

async function submitForm(value: SchemeFormValue, asDraft: boolean) {
  formBusy.value = true
  try {
    if (formMode.value === 'edit') {
      await window.api.productResearch.updateScheme(editingId.value, { name: value.name, need: value.need, market: value.market, note: value.note })
      formOpen.value = false
      notify(ut('k_bdeab66b6672'), 'success')
      await loadSchemes()
      return
    }
    const scheme = await window.api.productResearch.createScheme({ name: value.name, need: value.need, market: value.market, keywords: value.keywords, note: value.note || undefined })
    formOpen.value = false
    if (asDraft) {
      notify(ut('k_9d84cfe84d8b'), 'success')
      await loadSchemes()
    } else {
      await window.api.productResearch.updateScheme(scheme.id, { status: 'active' })
      openScheme(scheme.id)
    }
  } catch (error) {
    notify(ut('k_1a1cb2ffaaae', [errorText(error)]), 'error')
  } finally {
    formBusy.value = false
  }
}

async function toggleStar(scheme: ProductResearchScheme) {
  const next = !scheme.starred
  scheme.starred = next
  try { await window.api.productResearch.updateScheme(scheme.id, { starred: next }) }
  catch (error) { scheme.starred = !next; notify(errorText(error), 'error') }
}

async function copyScheme(scheme: ProductResearchScheme) {
  menuFor.value = ''
  try {
    const state = await window.api.productResearch.getSchemeState(scheme.id)
    await window.api.productResearch.createScheme({
      name: `${scheme.name}（副本）`.slice(0, 50),
      need: scheme.need,
      market: scheme.market,
      keywords: (state?.keywords || []).map((item) => item.value),
      note: scheme.note,
    })
    notify(ut('k_c3300a6c85e0'), 'success')
    await loadSchemes()
  } catch (error) {
    notify(ut('k_7711cf7714ad', [errorText(error)]), 'error')
  }
}

async function setStatus(ids: string[], status: ProductResearchScheme['status']) {
  menuFor.value = ''
  try {
    await Promise.all(ids.map((id) => window.api.productResearch.updateScheme(id, { status })))
    notify(status === 'completed' ? ut('k_2574924d4ba3', [ids.length]) : ut('k_fd9803a81fd7'), 'success')
    await loadSchemes()
  } catch (error) {
    notify(errorText(error), 'error')
  }
}

function askDelete(ids: string[]) {
  menuFor.value = ''
  if (!ids.length) return
  const name = ids.length === 1 ? `「${schemes.value.find((item) => item.id === ids[0])?.name || ''}」` : `选中的 ${ids.length} 个方案`
  confirmState.value = {
    title: ut('k_68e7fb58bcfd'),
    message: ut('k_e0aef272e0b6', [name]),
    confirmText: '确认删除',
    action: async () => {
      await Promise.all(ids.map((id) => window.api.productResearch.deleteScheme(id)))
      selected.value = selected.value.filter((id) => !ids.includes(id))
      notify(ut('k_bfe4ddd85c24', [ids.length]), 'success')
      await loadSchemes()
    },
  }
}

async function runConfirm() {
  if (!confirmState.value) return
  confirmBusy.value = true
  try { await confirmState.value.action(); confirmState.value = null }
  catch (error) { notify(errorText(error), 'error') }
  finally { confirmBusy.value = false }
}

function onDocumentClick() { menuFor.value = '' }

// ===== Tasks tab =====
const schemeNameMap = computed(() => new Map(schemes.value.map((item) => [item.id, item.name])))
const activeTasks = computed(() => (snapshot.value?.tasks || []).filter((item) => item.status === 'queued' || item.status === 'running').length)

async function cancelTask(task: ProductResearchTask) {
  try { await window.api.productResearch.cancelTask(task.id); await loadSnapshot() } catch (error) { notify(errorText(error), 'error') }
}
async function retryTask(task: ProductResearchTask) {
  try {
    await window.api.productResearch.createTask({ keyword: task.keyword, schemeId: task.schemeId, sort: task.sort, targetCount: task.targetCount })
    notify(ut('k_1a236a66f56a', [task.keyword]), 'success')
    await loadSnapshot()
  } catch (error) {
    notify(/No paired phone/i.test(errorText(error)) ? ut('k_6cb6673fa402') : errorText(error), 'error')
  }
}
async function removeTask(task: ProductResearchTask) {
  try { await window.api.productResearch.removeTask(task.id); await loadSnapshot(); await loadSchemes() } catch (error) { notify(errorText(error), 'error') }
}

// ===== Analytics tab =====
const analytics = computed(() => {
  const rows = schemes.value.map((scheme) => {
    const state = schemeStates.value[scheme.id]
    const records = state?.liveTestRecords || []
    const candidateSet = new Set(state?.candidateIds || [])
    const kept = (state?.productEdits || []).filter((item) => item.kept && candidateSet.has(item.resultId)).length
    const tested = new Set(records.map((item) => item.resultId)).size
    const winners = records.filter((item) => item.conclusion === 'excellent').length
    const revenue = records.reduce((sum, item) => sum + (item.revenue || 0), 0)
    return { scheme, collected: scheme.resultCount, candidates: scheme.candidateCount, kept, tested, winners, revenue }
  })
  const sum = (key: 'collected' | 'candidates' | 'kept' | 'tested' | 'winners' | 'revenue') => rows.reduce((total, row) => total + row[key], 0)
  const stageCounts = SOP_STEPS.map((_, index) => schemes.value.filter((item) => item.sopStage === index + 1).length)
  return {
    rows: rows.sort((a, b) => b.collected - a.collected),
    total: schemes.value.length,
    active: schemes.value.filter((item) => item.status === 'active' || item.status === 'pending').length,
    completed: schemes.value.filter((item) => item.status === 'completed').length,
    keywords: schemes.value.reduce((total, item) => total + item.keywordCount, 0),
    collected: sum('collected'),
    candidates: sum('candidates'),
    kept: sum('kept'),
    tested: sum('tested'),
    winners: sum('winners'),
    revenue: sum('revenue'),
    stageCounts,
    maxStage: Math.max(1, ...stageCounts),
  }
})

const funnel = computed(() => {
  const steps = [
    { label: ut('k_3ec641be0e5b'), value: analytics.value.collected },
    { label: ut('k_2c633c6f9d9b'), value: analytics.value.candidates },
    { label: ut('k_d3cca35bdf6e'), value: analytics.value.kept },
    { label: ut('k_14438a30145f'), value: analytics.value.tested },
    { label: ut('k_89837cddd9c2'), value: analytics.value.winners },
  ]
  const max = Math.max(1, steps[0].value)
  return steps.map((step) => ({ ...step, width: Math.max(4, (step.value / max) * 100) }))
})

watch(() => activeTasks.value, (count, previous) => {
  // A task just finished: refresh scheme counters (已采集商品).
  if (previous > count) void loadSchemes()
})

watch(tab, (value) => {
  if (value === 'analytics') { void loadSchemeStates(); void loadYield() }
  if (value === 'tasks') void loadSnapshot()
})

onMounted(() => {
  // 从别的页面（AI 店长「去找货源」）带着词过来的
  if (hasSourcing && sourcingIntent.value && Date.now() - sourcingIntent.value.at < 60_000) tab.value = 'sourcing'
  void refreshAll()
  document.addEventListener('click', onDocumentClick)
  let tick = 0
  pollTimer = setInterval(() => {
    tick += 1
    // Tasks tab / running tasks refresh every 3s; otherwise only the phone status every ~12s.
    if (tab.value === 'tasks' || activeTasks.value > 0 || tick % 4 === 0) void loadSnapshot()
  }, 3000)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick)
  if (pollTimer) clearInterval(pollTimer)
  if (toastTimer) clearTimeout(toastTimer)
})
</script>

<template>
  <div class="vg-scope prd-page pr-list">
    <!-- Hero -->
    <header class="vg-page-head">
      <span class="vg-page-head__icon"><ShoppingCart :size="20" /></span>
      <div class="vg-page-head__text">
        <h1>{{ $t('ai.pages.productResearch') }}</h1>
        <p>{{ ut('k_9bb5475e7b6c') }}</p>
      </div>
    </header>

    <!-- 菜单：按选品流程分三组（看对手 → 找货 → 定品） -->
    <nav class="pr-flow" role="tablist" :aria-label="ut('k_130f427e447c')">
      <div class="pr-flow__grp">
        <span class="pr-flow__lb"><b>01</b>{{ ut('k_32f3ba25e172') }}</span>
        <button v-if="hasBattle" class="pr-flow__tab" :class="{ 'is-active': tab === 'battle' }" role="tab" :aria-selected="tab === 'battle'" data-testid="pr-tab-battle" @click="tab = 'battle'"><Swords :size="16" />{{ ut('k_a3ea9fde49b2') }}<span class="pr-flow__new">{{ ut('k_7b8a6bebd307') }}</span></button>
        <button class="pr-flow__tab" :class="{ 'is-active': tab === 'radar' }" role="tab" :aria-selected="tab === 'radar'" data-testid="pr-tab-radar" @click="tab = 'radar'"><Radar :size="16" />{{ ut('k_f4cbab8e54e2') }}</button>
      </div>
      <ChevronRight class="pr-flow__arrow" :size="15" />
      <div class="pr-flow__grp">
        <span class="pr-flow__lb"><b>02</b>{{ ut('k_70118c770363') }}</span>
        <button v-if="hasSourcing" class="pr-flow__tab" :class="{ 'is-active': tab === 'sourcing' }" role="tab" :aria-selected="tab === 'sourcing'" data-testid="pr-tab-sourcing" @click="tab = 'sourcing'"><Sparkles :size="16" />{{ ut('k_a68e48414e7d') }}<span class="pr-flow__new">{{ ut('k_7b8a6bebd307') }}</span></button>
        <button class="pr-flow__tab" :class="{ 'is-active': tab === 'tasks' }" role="tab" :aria-selected="tab === 'tasks'" data-testid="pr-tab-tasks" @click="tab = 'tasks'">
          <Smartphone :size="16" />{{ ut('k_3a46bc1cece0') }}<span v-if="activeTasks" class="pr-flow__run" :title="ut('k_8ef2ddaa2587', [activeTasks])">{{ activeTasks }}</span>
        </button>
      </div>
      <ChevronRight class="pr-flow__arrow" :size="15" />
      <div class="pr-flow__grp">
        <span class="pr-flow__lb"><b>03</b>{{ ut('k_07df932dfb8c') }}</span>
        <button class="pr-flow__tab" :class="{ 'is-active': tab === 'schemes' }" role="tab" :aria-selected="tab === 'schemes'" data-testid="pr-tab-schemes" @click="tab = 'schemes'"><List :size="16" />{{ ut('k_cb854d375b1e') }}<span v-if="schemes.length" class="pr-flow__count">{{ schemes.length }}</span></button>
        <button class="pr-flow__tab" :class="{ 'is-active': tab === 'analytics' }" role="tab" :aria-selected="tab === 'analytics'" data-testid="pr-tab-analytics" @click="tab = 'analytics'"><BarChart3 :size="16" />{{ ut('k_a170180e6061') }}</button>
      </div>
    </nav>

    <!-- ===== 方案列表 ===== -->
    <template v-if="tab === 'schemes'">
      <section class="sp-card">
        <PrPageHead :icon="List" :title="ut('k_cb854d375b1e')" :desc="ut('k_f0991806fc35')" tone="amber">
          <div v-if="schemes.length" class="pr-facts" data-testid="pr-summary">
            <span>{{ ut('k_2e7801908294') }}<b>{{ formatNumber(schemeSummary.results) }}</b>{{ ut('k_c97aed09bc45') }}</span>
            <span>{{ ut('k_0461e4db1948') }}<b>{{ formatNumber(schemeSummary.candidates) }}</b>{{ ut('k_a88073785452', [schemeSummary.rate ? `（${schemeSummary.rate}）` : '']) }}</span>
            <span>{{ ut('k_eb989fd29ea7') }}<b>{{ schemeSummary.hits }}</b>{{ ut('k_b0e1eeace83d') }}</span>
          </div>
          <button class="prd-btn prd-btn--primary" @click="openCreate"><Plus :size="15" />{{ ut('k_3fee6d214cab') }}</button>
        </PrPageHead>
        <div v-if="selected.length" class="spr-tools">
          <span class="sp-muted">{{ ut('k_a87d8657d97f', [selected.length]) }}</span>
          <div class="sp-bar__r">
            <button class="prd-btn prd-btn--outline prd-btn--sm" @click="setStatus(selected, 'completed')"><Archive :size="13" />{{ ut('k_eac24b0e7b12') }}</button>
            <button class="prd-btn prd-btn--danger prd-btn--sm" @click="askDelete(selected)"><Trash2 :size="13" />{{ ut('k_362aedce377d') }}</button>
            <button class="prd-btn prd-btn--outline prd-btn--sm" @click="selected = []"><X :size="13" />{{ ut('k_2e9d3f1a84a5') }}</button>
          </div>
        </div>
        <div v-else-if="schemes.length" class="spr-tools">
          <button class="sp-chip" :class="{ 'is-on': filters.status === 'all' }" @click="filters.status = 'all'">{{ ut('k_fc009286438c', [schemes.length]) }}</button>
          <template v-for="option in SCHEME_STATUS_OPTIONS" :key="option.value">
            <button v-if="statusCount(option.value) || filters.status === option.value" class="sp-chip" :class="{ 'is-on': filters.status === option.value }" @click="filters.status = option.value">{{ option.label }} {{ statusCount(option.value) }}</button>
          </template>
          <div class="sp-bar__r">
            <label class="prd-search"><Search :size="14" /><input v-model="filters.q" class="prd-input prd-input--sm spr-search" :placeholder="ut('k_ddaa91772b4d')" :aria-label="ut('k_773a568f324f')" /></label>
            <select v-model="filters.market" class="prd-select prd-select--sm" :aria-label="ut('k_54b807993c18')">
              <option value="all">{{ ut('k_83439217aeba') }}</option>
              <option v-for="option in MARKET_OPTIONS" :key="option.value" :value="option.value">{{ option.flag }} {{ option.label }}</option>
            </select>
            <select v-model="filters.stage" class="prd-select prd-select--sm" :aria-label="ut('k_9c29773c78da')">
              <option value="all">{{ ut('k_7be5dfee1a2c') }}</option>
              <option v-for="(step, index) in SOP_STEPS" :key="step.name" :value="String(index + 1)">{{ index + 1 }} {{ step.name }}</option>
            </select>
            <select v-model="filters.time" class="prd-select prd-select--sm" :aria-label="ut('k_3316256ca51a')">
              <option value="all">{{ ut('k_701ff4685ddb') }}</option>
              <option value="today">{{ ut('k_17e83cc25e22') }}</option>
              <option value="7d">{{ ut('k_f297b996dedc') }}</option>
              <option value="30d">{{ ut('k_00a0a58be6ba') }}</option>
            </select>
            <button class="prd-btn prd-btn--outline prd-btn--sm" @click="refreshAll"><RefreshCw :size="13" />{{ ut('k_38108eaa1d32') }}</button>
          </div>
        </div>

        <div v-if="loading" class="prd-empty"><Loader2 :size="24" class="prd-spin" /><p>{{ ut('k_f3966f5ff948') }}</p></div>
        <div v-else-if="loadError" class="prd-empty">
          <h3>{{ ut('k_cdf70d687da6') }}</h3><p>{{ loadError }}</p>
          <button class="prd-btn prd-btn--sm" @click="refreshAll"><RefreshCw :size="13" />{{ ut('k_5982c44c18df') }}</button>
        </div>
        <template v-else-if="filteredSchemes.length">
          <div class="pr-table-scroll">
            <table class="prd-table pr-table">
              <thead>
                <tr>
                  <th class="chk"><input type="checkbox" :checked="pageAllSelected" :aria-label="ut('k_b82f2ebbd900')" @change="togglePageSelection" /></th>
                  <th><span class="prd-th-sort" :class="{ 'is-active': sort.key === 'name' }" @click="toggleSort('name')">{{ ut('k_0fee25f0744c') }}<ArrowDownUp :size="12" /></span></th>
                  <th>{{ ut('k_2dd7a9d2dafe') }}</th>
                  <th>{{ ut('k_693dc3d08940') }}</th>
                  <th>{{ ut('k_0a2489f651ae') }}</th>
                  <th>{{ ut('k_62e951a692ff') }}</th>
                  <th><span class="prd-th-sort" :class="{ 'is-active': sort.key === 'updatedAt' }" @click="toggleSort('updatedAt')">{{ ut('k_80920cd66728') }}<ArrowDownUp :size="12" /></span></th>
                  <th class="pr-ops-th">{{ ut('k_f3ea6d345e2a') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="scheme in pagedSchemes" :key="scheme.id" :class="{ 'is-selected': selected.includes(scheme.id) }" @dblclick="openScheme(scheme.id)">
                  <td class="chk"><input v-model="selected" type="checkbox" :value="scheme.id" /></td>
                  <td>
                    <div class="pr-scheme">
                      <PrThumb v-if="schemeCovers.get(scheme.id)" :result="schemeCovers.get(scheme.id)" size="sm" />
                      <div>
                        <div class="pr-name">
                          <button class="pr-name__text" :title="scheme.name" @click="openScheme(scheme.id)">{{ scheme.name }}</button>
                          <button class="prd-icon-btn pr-name__star" :class="{ 'prd-icon-btn--on': scheme.starred }" :title="scheme.starred ? ut('k_b1ceacc57301') : ut('k_469575553be5')" @click="toggleStar(scheme)">
                            <Star :size="14" :fill="scheme.starred ? 'currentColor' : 'none'" />
                          </button>
                        </div>
                        <small class="pr-need" :title="scheme.need">{{ ut('k_983be91eb9c3', [scheme.need || ut('k_c5798e0e44d5'), scheme.keywordCount]) }}</small>
                      </div>
                    </div>
                  </td>
                  <td class="nowrap"><span class="pr-market"><em>{{ scheme.market }}</em>{{ marketOf(scheme.market).label }}</span></td>
                  <td class="nowrap">
                    <span class="pr-conv"><b>{{ formatNumber(scheme.resultCount) }}</b><i>→</i><b>{{ formatNumber(scheme.candidateCount) }}</b><span v-if="scheme.resultCount" class="pr-conv__rate">{{ funnelRate(scheme) }}</span></span>
                  </td>
                  <td>
                    <div class="pr-stagebar" :title="stageLabel(scheme.sopStage)">
                      <span class="pr-stagebar__bar"><i v-for="(step, index) in SOP_STEPS" :key="step.name" :class="{ 'is-done': index < scheme.sopStage }" /></span>
                      <small><em>{{ scheme.sopStage }}/{{ SOP_STEPS.length }}</em>{{ stageLabel(scheme.sopStage) }}</small>
                    </div>
                  </td>
                  <td><span class="pr-state" :class="`is-${scheme.status}`">{{ schemeStatusLabel(scheme.status) }}</span></td>
                  <td class="nowrap muted">{{ formatDate(scheme.updatedAt) }}</td>
                  <td>
                    <div class="pr-actions">
                      <button class="prd-btn prd-btn--xs pr-actions__main" :class="scheme.status === 'completed' ? 'prd-btn--outline' : 'prd-btn--soft'" @click="openScheme(scheme.id)">
                        <Eye v-if="scheme.status === 'completed'" :size="12" /><Play v-else :size="12" />
                        {{ scheme.status === 'completed' ? ut('k_f7acefd2d4cd') : ut('k_1fc1afc5c55e') }}
                      </button>
                      <div class="prd-menu-wrap" @click.stop>
                        <button class="prd-icon-btn" :title="ut('k_9b0c6c7858bf')" @click="menuFor = menuFor === scheme.id ? '' : scheme.id"><MoreHorizontal :size="15" /></button>
                        <div v-if="menuFor === scheme.id" v-float-menu class="prd-menu">
                          <button @click="openEdit(scheme)"><Pencil :size="13" />{{ ut('k_61df1ebe1ad8') }}</button>
                          <button @click="copyScheme(scheme)"><Copy :size="13" />{{ ut('k_c3f47ff0989c') }}</button>
                          <button @click="toggleStar(scheme); menuFor = ''"><Star :size="13" />{{ scheme.starred ? ut('k_b1ceacc57301') : ut('k_469575553be5') }}</button>
                          <button v-if="scheme.status === 'completed'" @click="setStatus([scheme.id], 'active')"><FolderOpen :size="13" />{{ ut('k_18362bb29d62') }}</button>
                          <button v-else @click="setStatus([scheme.id], 'completed'); menuFor = ''"><Archive :size="13" />{{ ut('k_ddfde75bec38') }}</button>
                          <button class="danger" @click="askDelete([scheme.id])"><Trash2 :size="13" />{{ ut('k_5ce5cf57cb31') }}</button>
                        </div>
                      </div>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="pr-pager-wrap">
            <PrPager v-model:page="page" v-model:page-size="pageSize" :total="filteredSchemes.length" :unit="ut('k_a655a9a90737')" :page-sizes="[10, 20, 50]" />
          </div>
        </template>
        <div v-else-if="hasFilters" class="prd-empty">
          <div class="prd-empty__icon"><Search :size="24" /></div>
          <h3>{{ ut('k_f9d8b3fd2601') }}</h3>
          <p>{{ ut('k_2f3806dab1eb') }}</p>
          <button class="prd-btn prd-btn--sm" @click="resetFilters"><RefreshCw :size="13" />{{ ut('k_b63e282981b5') }}</button>
        </div>
        <div v-else class="prd-empty pr-empty">
          <div class="pr-empty__art"><Package :size="46" :stroke-width="1.4" /></div>
          <h3>{{ ut('k_075e6a49b139') }}</h3>
          <p>{{ ut('k_74bdc26e8e13') }}</p>
          <button class="prd-btn prd-btn--lg" @click="openCreate"><Plus :size="17" />{{ ut('k_4a3f094775e8') }}</button>
          <button class="prd-link pr-empty__link" @click="sopGuideOpen = true"><Play :size="13" />{{ ut('k_185a5eaaeec2') }}</button>
        </div>
      </section>
    </template>

    <!-- ===== 手机采集 ===== -->
    <CollectTasks
      v-else-if="tab === 'tasks'"
      :snapshot="snapshot"
      :scheme-names="schemeNameMap"
      :online-devices="onlineDevices"
      @connect="pairingOpen = true"
      @refresh="loadSnapshot"
      @open-scheme="openScheme"
      @cancel="cancelTask"
      @retry="retryTask"
      @remove="removeTask"
    />

    <!-- ===== 竞品雷达 ===== -->
    <CompetitorRadarPanel v-else-if="tab === 'radar'" @find-source="findSource" />
    <SourcingPanel v-else-if="tab === 'sourcing'" @notify="notify" />
    <ShopBattlePanel v-else-if="tab === 'battle'" @notify="notify" @find-source="findSource" @use-direction="useDirection" />

    <!-- ===== 数据分析 ===== -->
    <template v-else>
      <section class="sp-card">
        <PrPageHead :icon="BarChart3" :title="ut('k_a170180e6061')" :desc="ut('k_f5c5508200fe')" tone="amber">
          <div class="pr-facts" data-testid="pr-review-facts">
            <span>{{ ut('k_0fee25f0744c') }}<b>{{ analytics.total }}</b>{{ ut('k_ca82c7759b8f', [analytics.active, analytics.completed]) }}</span>
            <span>{{ ut('k_8e7107da9faa') }}<b>{{ formatNumber(analytics.keywords) }}</b>{{ ut('k_f7b2a6ee68ec') }}</span>
            <span>{{ ut('k_2e7801908294') }}<b>{{ formatNumber(analytics.collected) }}</b>{{ ut('k_c97aed09bc45') }}</span>
            <span>{{ ut('k_0461e4db1948') }}<b>{{ formatNumber(analytics.candidates) }}</b>{{ ut('k_c97aed09bc45') }}</span>
            <span>{{ ut('k_d046ac70dec3') }}<b>{{ formatNumber(analytics.kept) }}</b>{{ ut('k_c97aed09bc45') }}</span>
            <span>{{ ut('k_4e94c1c90945') }}<b class="prd-num-green">{{ analytics.winners }}</b>{{ ut('k_c97aed09bc45') }}</span>
          </div>
          <button class="prd-btn prd-btn--outline prd-btn--sm" @click="refreshAll"><Loader2 v-if="analyticsLoading" :size="13" class="prd-spin" /><RefreshCw v-else :size="13" />{{ ut('k_38108eaa1d32') }}</button>
        </PrPageHead>
        <div class="pr-analytics-grid">
          <div class="pr-chart">
            <h4>{{ ut('k_b0b9b57e2df3') }}</h4>
            <div class="pr-funnel">
              <div v-for="(step, index) in funnel" :key="step.label" class="pr-funnel__row">
                <span class="pr-funnel__label">{{ step.label }}</span>
                <div class="pr-funnel__track"><div class="pr-funnel__bar" :style="{ width: `${step.width}%`, opacity: 1 - index * 0.13 }" /></div>
                <b>{{ formatNumber(step.value) }}</b>
                <small>{{ index === 0 ? '100%' : `${ratio(step.value, funnel[0].value).toFixed(1)}%` }}</small>
              </div>
            </div>
          </div>
          <div class="pr-chart">
            <h4>{{ ut('k_6d47b0bb4c41') }}</h4>
            <div class="pr-funnel">
              <div v-for="(step, index) in SOP_STEPS" :key="step.name" class="pr-funnel__row">
                <span class="pr-funnel__label"><span class="prd-stage"><b>{{ index + 1 }}</b>{{ step.name }}</span></span>
                <div class="pr-funnel__track"><div class="pr-funnel__bar pr-funnel__bar--blue" :style="{ width: `${Math.max(3, (analytics.stageCounts[index] / analytics.maxStage) * 100)}%` }" /></div>
                <b>{{ analytics.stageCounts[index] }}</b><small>{{ ut('k_b0e1eeace83d') }}</small>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section v-if="hasYield" class="prd-card prd-card--flush pr-table-card" data-testid="research-yield">
        <div class="prd-card__head">
          <div class="prd-card__title"><ShoppingBag :size="16" />{{ ut('k_4c35e69d6de7') }}<small>{{ ut('k_ed1a26868002') }}</small></div>
          <div class="vg-seg vg-seg--sm"><button v-for="item in ([['keyword', ut('k_cc1b21e80080')], ['source', ut('k_e4b9d694867e')], ['price', ut('k_42db5dbbedb4')]] as const)" :key="item[0]" type="button" class="vg-seg__btn" :class="{ 'is-active': yieldBy === item[0] }" @click="yieldBy = item[0]">{{ item[1] }}</button></div>
        </div>
        <div class="pr-table-scroll">
          <table class="prd-table pr-table">
            <thead><tr><th>{{ yieldBy === 'keyword' ? ut('k_cc1b21e80080') : yieldBy === 'source' ? ut('k_e4b9d694867e') : ut('k_42db5dbbedb4') }}</th><th class="num">{{ ut('k_c3f8933d77a3') }}</th><th class="num">{{ ut('k_0461e4db1948') }}</th><th class="num">{{ ut('k_f526c89937e1') }}</th><th class="num">{{ ut('k_2af9bda00e04') }}</th><th class="num">{{ ut('k_220995f2bbd0') }}</th><th class="num">{{ ut('k_259282b4ea8f') }}</th><th class="num">{{ ut('k_99f43a891deb') }}</th><th class="num">{{ ut('k_9e59638e99aa') }}</th><th class="num">{{ ut('k_dc10b406d86d') }}</th><th class="num">{{ ut('k_183ed4ba174f', [yieldCurrency ? `（${yieldCurrency}）` : '']) }}</th></tr></thead>
            <tbody>
              <tr v-if="!yieldRows.length"><td colspan="11" class="prd-empty-cell">{{ ut('k_c4a744846610') }}</td></tr>
              <tr v-for="row in yieldRows" :key="row.key">
                <td><b>{{ yieldName(row.key) }}</b></td><td class="num">{{ formatNumber(row.collected) }}</td><td class="num">{{ formatNumber(row.candidates) }}</td><td class="num">{{ formatNumber(row.kept) }}</td><td class="num">{{ formatNumber(row.coded) }}</td><td class="num">{{ formatNumber(row.listed) }}</td><td class="num">{{ formatNumber(row.sold) }}</td><td class="num prd-num-green">{{ row.hot }}</td><td class="num">{{ row.listed ? `${ratio(row.hot, row.listed).toFixed(1)}%` : '-' }}</td><td class="num">{{ formatNumber(row.units30) }}</td><td class="num">{{ formatNumber(row.amount30) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="yieldRows.some((row) => row.kept > row.coded)" class="pr-yield-tip">{{ ut('k_febd4db2315d', [yieldRows.reduce((sum, row) => sum + row.kept - row.coded, 0)]) }}</p>
      </section>

      <section class="prd-card prd-card--flush pr-table-card">
        <div class="prd-card__head"><div class="prd-card__title"><TrendingUp :size="16" />{{ ut('k_ae00cc480795') }}</div></div>
        <div class="pr-table-scroll">
          <table class="prd-table pr-table">
            <thead>
              <tr><th>{{ ut('k_5fd61b9aa9cf') }}</th><th>{{ ut('k_930f2e66d995') }}</th><th>{{ ut('k_0a2489f651ae') }}</th><th class="num">{{ ut('k_2e7801908294') }}</th><th class="num">{{ ut('k_0461e4db1948') }}</th><th class="num">{{ ut('k_d046ac70dec3') }}</th><th class="num">{{ ut('k_a7536ee06256') }}</th><th class="num">{{ ut('k_4e94c1c90945') }}</th><th class="num">{{ ut('k_76cc8156ee28') }}</th><th class="num">{{ ut('k_5dfd4380c48a') }}</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-if="!analytics.rows.length"><td colspan="11" class="prd-empty-cell">{{ ut('k_f3bb91c4fbbb') }}</td></tr>
              <tr v-for="row in analytics.rows" :key="row.scheme.id">
                <td><b>{{ row.scheme.name }}</b></td>
                <td class="nowrap">{{ marketOf(row.scheme.market).flag }} {{ marketOf(row.scheme.market).label }}</td>
                <td><span class="prd-stage"><b>{{ row.scheme.sopStage }}</b>{{ stageLabel(row.scheme.sopStage) }}</span></td>
                <td class="num">{{ formatNumber(row.collected) }}</td>
                <td class="num">{{ formatNumber(row.candidates) }}</td>
                <td class="num">{{ formatNumber(row.kept) }}</td>
                <td class="num">{{ formatNumber(row.tested) }}</td>
                <td class="num prd-num-green">{{ row.winners }}</td>
                <td class="num">{{ formatNumber(row.revenue) }}</td>
                <td class="num">{{ ratio(row.candidates, row.collected).toFixed(1) }}%</td>
                <td><button class="prd-icon-btn" :title="ut('k_9ac28be9177a')" @click="openScheme(row.scheme.id)"><ChevronRight :size="15" /></button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>

    <!-- Dialogs -->
    <PrSchemeFormDialog :open="formOpen" :mode="formMode" :initial="formInitial" :busy="formBusy" @close="formOpen = false" @submit="submitForm" />
    <PrPairingDialog :open="pairingOpen" @close="pairingOpen = false" @paired="(name) => { notify(`${name} 已连接`, 'success'); loadSnapshot() }" />
    <PrConfirmDialog
      :open="Boolean(confirmState)"
      :title="confirmState?.title || ''"
      :message="confirmState?.message || ''"
      :confirm-text="confirmState?.confirmText"
      :busy="confirmBusy"
      @close="confirmState = null"
      @confirm="runConfirm"
    />
    <Teleport to="body">
      <div v-if="sopGuideOpen" class="vg-scope prd-backdrop" @click.self="sopGuideOpen = false">
        <div class="prd-dialog prd-dialog--wide" role="dialog" aria-modal="true">
          <div class="prd-dialog__head">
            <div class="prd-dialog__title"><div><h2>{{ ut('k_b6d6e205b5bc') }}</h2><p>{{ ut('k_403f1ca46ad6') }}</p></div></div>
            <button class="prd-icon-btn" :aria-label="ut('k_6c14bd7f6f9e')" @click="sopGuideOpen = false"><X :size="16" /></button>
          </div>
          <div class="prd-dialog__body">
            <ol class="pr-sop">
              <li v-for="(step, index) in SOP_STEPS" :key="step.name"><b>{{ index + 1 }}</b><div><strong>{{ step.name }}</strong><span>{{ step.hint }}</span></div></li>
            </ol>
          </div>
          <div class="prd-dialog__foot"><div class="prd-dialog__foot-actions"><button class="prd-btn prd-btn--primary" @click="sopGuideOpen = false; openCreate()"><Plus :size="15" />{{ ut('k_4a3f094775e8') }}</button></div></div>
        </div>
      </div>
    </Teleport>
    <PrToast :toast="toast" />
  </div>
</template>

<style scoped>
.pr-yield-tip { margin: 0; padding: 10px 16px 14px; font-size: 12px; color: var(--theme-text-muted); }

.pr-tabs { display: inline-flex; align-self: flex-start; gap: 4px; padding: 4px; border-radius: 12px; border: 1px solid var(--theme-border); background: var(--theme-panel); }
.pr-tab { display: inline-flex; align-items: center; justify-content: center; gap: 9px; min-width: 176px; height: 40px; padding: 0 18px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--theme-text-secondary); font-size: 14px; font-weight: 600; cursor: pointer; font-family: inherit; transition: all .15s; }
.pr-tab:hover { color: var(--theme-text); }
.pr-tab.is-active { background: color-mix(in srgb, var(--theme-accent) 18%, transparent); border-color: color-mix(in srgb, var(--theme-accent) 45%, transparent); color: var(--theme-text); }
.pr-tab__badge { background: var(--theme-accent) !important; color: var(--theme-on-accent, #04120d) !important; }



.pr-table-card { display: flex; flex-direction: column; }
.pr-table-scroll { overflow-x: auto; }
.pr-table th { background: transparent; border-bottom-color: var(--theme-divider); }
.pr-table td { padding-top: 11px; padding-bottom: 11px; }
.pr-pager-wrap { padding: 4px 16px 12px; border-top: 1px solid var(--theme-divider); }
.pr-name { display: inline-flex; align-items: center; gap: 4px; max-width: 240px; }
.pr-name__text { border: 0; background: none; padding: 0; color: var(--theme-text); font-weight: 700; font-size: 13px; cursor: pointer; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: inherit; }
.pr-name__text:hover { color: var(--km-brand-text); }
.pr-name__star { width: 24px; height: 24px; }
.pr-need { display: block; max-width: 230px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--theme-text-secondary); font-size: 12px; }
.pr-actions { display: inline-flex; align-items: center; gap: 4px; }
.pr-err { display: inline-block; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }

.pr-empty { padding: 40px 16px; }
.pr-empty__art { width: 84px; height: 84px; border-radius: 22px; display: inline-flex; align-items: center; justify-content: center; color: var(--km-brand-text); background: transparent; }
.pr-empty__link { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--theme-text-secondary); margin-top: 4px; }

.pr-analytics-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; padding: 14px 16px 16px; }
.pr-chart h4 { margin: 0 0 8px; font-size: 13px; font-weight: 700; }
.pr-scheme { display: flex; align-items: center; gap: 10px; }
.pr-scheme > div { min-width: 0; }
.pr-funnel { display: flex; flex-direction: column; gap: 12px; padding: 4px 0; }
.pr-funnel__row { display: grid; grid-template-columns: 120px minmax(0, 1fr) 64px 56px; align-items: center; gap: 10px; }
.pr-funnel__label { font-size: 12px; color: var(--theme-text-secondary); }
.pr-funnel__track { height: 12px; border-radius: 999px; background: var(--theme-panel-soft); overflow: hidden; }
.pr-funnel__bar { height: 100%; border-radius: inherit; background: var(--theme-accent); transition: width .4s; }
.pr-funnel__bar--blue { background: var(--km-chart-2); }
.pr-funnel__row b { text-align: right; font-variant-numeric: tabular-nums; }
.pr-funnel__row small { color: var(--theme-text-muted); font-size: 12px; }

.pr-sop { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px; }
.pr-sop li { display: flex; gap: 10px; align-items: center; padding: 12px; border-radius: 8px; border: 1px solid var(--theme-border); background: var(--theme-panel-soft); }
.pr-sop li > b { width: 28px; height: 28px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--theme-accent); color: var(--theme-on-accent, #04120d); flex-shrink: 0; }
.pr-sop li div { display: flex; flex-direction: column; gap: 2px; }
.pr-sop li span { font-size: 12px; color: var(--theme-text-muted); }

@media (max-width: 1100px) {
      .pr-analytics-grid { grid-template-columns: 1fr; }
  .pr-sop { grid-template-columns: 1fr; }
  .pr-tab { min-width: 0; }
}
</style>
