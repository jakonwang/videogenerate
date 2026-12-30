<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import {
  AlertTriangle, CalendarDays, CalendarRange, ChevronDown, ChevronRight, ClipboardList, Clapperboard,
  Lightbulb, ListTree, RefreshCcw, RotateCcw, Send, ShieldCheck, ShoppingBag, Sparkles, TrendingUp, Trophy, Wand2,
} from 'lucide-vue-next'
import { useAiProducerStore } from '@/stores/aiProducer'
import { cleanSignalText, compactChange, formatKpi as formatKpiValue, kpiDeltaTone } from '@/lib/overviewFormat'
import { usePageLoader } from '@/lib/pageCache'
import { friendlySyncError, syncErrorKind } from '../../../../shared/sellerSyncText'
import { thumbnailUrl } from '@/lib/localMedia'
import TrendChart from '../components/home/TrendChart.vue'
import KmFold from '../components/km/KmFold.vue'
import KmPageHead from '../components/km/KmPageHead.vue'
import KmStatBar, { type StatItem } from '../components/km/KmStatBar.vue'
import UiSkeleton from '../components/UiSkeleton.vue'
import Sparkline from '../components/insights/Sparkline.vue'
import { type AdsTotals, type OverviewKpi, type OverviewReport, type OverviewSignal } from '../../../../shared/overviewReport'

type LineStats = { line: string; produced: number; approved: number; redo: number; discarded: number; published: number; approvalRate: number; daily?: number[] }
type Insights = {
  generatedAt: number
  rangeDays: number
  lines: LineStats[]
  topRedoReasons: Array<{ reason: string; count: number }>
  topProducts: Array<{ productId: string; productName: string; produced: number; approved: number; published: number }>
  publish: { total: number; published: number; failed: number; draft: number }
  recommendations: string[]
}
type Brief = { id: string; kind: 'daily' | 'weekly'; periodKey: string; headline: string; summary?: string; createdAt: number; items: Array<{ title: string; detail: string; aiPrompt?: string }> }
type ProductLite = { id: string; images?: Array<{ filePath?: string; isCover?: boolean }> }

const { t, locale } = useI18n()
const router = useRouter()
const ai = useAiProducerStore()
const range = ref(7)
const data = ref<Insights | null>(null)
const overview = ref<OverviewReport | null>(null)
const history = ref<Brief[]>([])
const covers = ref<Record<string, string>>({})
const { loading, run } = usePageLoader()
// Skeletons until the first answer; later reloads (range change, refresh) keep the old numbers on screen.
const ready = ref(false)
const loadError = ref('')
const generating = ref(false)
const rangeMenu = ref(false)

const DAY = 86_400_000
const PRESETS = [1, 7, 30] as const
const CUSTOM = [14, 90] as const

async function load() {
  const days = range.value
  loadError.value = ''
  try {
    await run(`insights:${days}`, () => Promise.all([
      window.api.contentHub.insights(days),
      window.api.contentHub.listBriefs(30),
      // A failing source must not blank the page: the content details below still render.
      window.api.contentHub.overview(days).catch(() => null),
    ]), ([insights, briefs, report]) => {
      data.value = insights as Insights
      history.value = briefs as Brief[]
      overview.value = report as OverviewReport | null
      ready.value = true
    })
  } catch (error) {
    // 成员的电脑：数据在店主电脑上，没开时要说清楚
    loadError.value = syncErrorKind(error).startsWith('owner') ? friendlySyncError(error, locale.value) : String((error as Error)?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  } finally {
    ready.value = true
  }
}

/** Cover images for the top products list; the page works without them. */
async function loadCovers() {
  try {
    const list = (await window.api.products.list()) as ProductLite[]
    covers.value = Object.fromEntries(list.map((product) => {
      const path = product.images?.find((image) => image.isCover)?.filePath || product.images?.[0]?.filePath || ''
      return [product.id, path]
    }).filter(([, path]) => path))
  } catch {
    covers.value = {}
  }
}

async function generateWeekly() {
  generating.value = true
  try {
    await window.api.contentHub.generateBrief('weekly')
    await load()
  } finally {
    generating.value = false
  }
}

function askAi(prompt: string) {
  void ai.open({ fresh: true, prompt, send: true })
}

function go(route?: string) {
  if (route) void router.push(route)
}

function pickRange(days: number) {
  range.value = days
  rangeMenu.value = false
}

// ── Header: range ────────────────────────────────────────────────────────────
function localDate(time: number) {
  const date = new Date(time)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
const dateSpan = computed(() => {
  // 数字都只算到昨天，日期也写到昨天
  const end = (overview.value?.generatedAt || data.value?.generatedAt || Date.now()) - DAY
  return `${localDate(end - (range.value - 1) * DAY)} – ${localDate(end)}`
})

// ── KPI tiles ────────────────────────────────────────────────────────────────
const kpiOf = (key: OverviewKpi['key']) => overview.value?.kpis.find((kpi) => kpi.key === key) || null

type Tile = { key: string; label: string; kpi: OverviewKpi; title?: string }
const tiles = computed<Tile[]>(() => {
  const list: Array<Tile | null> = [
    // 全店成交是大头，投放和达人只是其中的一部分，不能相加
    kpiOf('shopGmv') && { key: 'total', label: t('ai.insights.dash.totalGmv'), kpi: kpiOf('shopGmv')!, title: t('ai.insights.dash.totalGmvHint') },
    kpiOf('gmv') && { key: 'gmv', label: t('ai.insights.dash.partAds'), kpi: kpiOf('gmv')!, title: t('ai.insights.dash.partAdsHint') },
    kpiOf('creatorGmv') && { key: 'creators', label: t('ai.insights.dash.partCreators'), kpi: kpiOf('creatorGmv')!, title: t('ai.insights.dash.partCreatorsHint') },
    kpiOf('roi') && { key: 'roi', label: t('ai.insights.overview.kpi.roi'), kpi: kpiOf('roi')! },
    kpiOf('orders') && { key: 'orders', label: t('ai.insights.overview.kpi.orders'), kpi: kpiOf('orders')! },
    kpiOf('produced') && { key: 'produced', label: t('ai.insights.overview.kpi.produced'), kpi: kpiOf('produced')! },
  ]
  return list.filter((tile): tile is Tile => !!tile)
})

const amount = (kpi: OverviewKpi) => formatKpiValue({ ...kpi, currency: undefined }, locale.value)
/** 上期只是对照，金额缩写成 266.1M，窄窗口也放得下 */
function previousAmount(kpi: OverviewKpi) {
  const value = kpi.previous ?? 0
  if (value < 10_000) return formatKpiValue({ ...kpi, value, currency: undefined }, locale.value)
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value)
}
/** "54%" / "3.6%" / "75 倍"; empty when there is nothing to compare. Rates (percent KPIs) change in points. */
function deltaText(kpi: OverviewKpi) {
  if (kpi.change === null || kpi.change === 0) return ''
  if (kpi.format === 'percent') return t('ai.insights.overview.points', { value: Math.abs(kpi.change) })
  return compactChange(kpi.change, locale.value, t)
}
function deltaArrow(kpi: OverviewKpi) {
  return (kpi.change ?? 0) < 0 ? '▼' : '▲'
}

// ── Trend ────────────────────────────────────────────────────────────────────
type Metric = 'gmv' | 'roi' | 'orders' | 'spend'
const METRICS: Metric[] = ['gmv', 'roi', 'orders', 'spend']
const metric = ref<Metric>('gmv')
const metricLabel = (key: Metric) => key === 'gmv' ? 'GMV' : key === 'roi' ? 'ROI' : t(`ai.insights.dash.${key}`)

function metricValue(totals: AdsTotals, key: Metric) {
  if (key === 'gmv') return totals.revenue
  if (key === 'spend') return totals.spend
  if (key === 'orders') return totals.orders
  return totals.spend > 0 ? totals.revenue / totals.spend : 0
}
const trendPoints = computed(() => (overview.value?.trend?.days || []).map((day) => ({
  label: day.date.slice(5),
  // A day the ad data has not reached yet is a gap, not a real zero.
  current: day.hasCurrent === false ? null : metricValue(day.current, metric.value),
  previous: day.hasPrevious === false ? null : metricValue(day.previous, metric.value),
})))
const trendHasData = computed(() => trendPoints.value.some((point) => (point.current ?? 0) > 0 || (point.previous ?? 0) > 0))
/** "MM-DD" of the newest synced day, when the ad data stops before the end of the range. */
const trendSyncedTo = computed(() => {
  const trend = overview.value?.trend
  const last = trend?.lastDataDate
  const end = trend?.days[trend.days.length - 1]?.date
  return last && end && last < end ? last.slice(5) : ''
})
const trendCurrency = computed(() => overview.value?.trend?.currency || '')

function formatMetric(value: number) {
  if (metric.value === 'roi') return value.toFixed(2)
  const text = new Intl.NumberFormat(locale.value, { maximumFractionDigits: 0 }).format(value)
  return metric.value === 'orders' || !trendCurrency.value ? text : `${text} ${trendCurrency.value}`
}
function formatAxis(value: number) {
  if (metric.value === 'roi') return value.toFixed(1)
  const abs = Math.abs(value)
  if (abs >= 1e9) return `${+(value / 1e9).toFixed(1)}B`
  if (abs >= 1e6) return `${+(value / 1e6).toFixed(1)}M`
  if (abs >= 1e3) return `${+(value / 1e3).toFixed(1)}K`
  return String(Math.round(value))
}

// ── Funnel ───────────────────────────────────────────────────────────────────
const funnelRows = computed(() => {
  const steps = overview.value?.funnel || []
  const base = steps[0]?.value || 0
  const percent = (share: number) => `${new Intl.NumberFormat(locale.value, { maximumFractionDigits: share >= 10 ? 0 : 1 }).format(share)}%`
  return steps.map((step) => ({
    key: step.key,
    label: t(`ai.insights.overview.step.${step.key}`),
    value: step.value.toLocaleString(locale.value),
    // Orders also come from ads and creators, so "orders ÷ materials" is not a conversion rate.
    share: step.key !== 'orders' && base > 0 ? percent((step.value / base) * 100) : '—',
    route: step.route,
  }))
})

// ── 生产线：产出多的在前，占比条跟最多的那条比长短 ──────────────────────────────
const LINE_COLORS: Record<string, string> = { livephoto: 'var(--km-chart-1)', clone: 'var(--km-chart-2)', production: 'var(--km-chart-5)', creative: 'var(--km-chart-4)', muse: 'var(--km-chart-3)' }
const LINE_ORDER = ['livephoto', 'clone', 'muse', 'creative', 'production']
const lineRows = computed(() => {
  const rows = (data.value?.lines || []).slice().sort((a, b) => b.produced - a.produced || LINE_ORDER.indexOf(a.line) - LINE_ORDER.indexOf(b.line))
  const total = rows.reduce((sum, row) => sum + row.produced, 0)
  const max = rows[0]?.produced || 0
  return rows.map((row) => ({ ...row, share: total ? Math.round((row.produced / total) * 100) : 0, bar: max ? (row.produced / max) * 100 : 0, color: LINE_COLORS[row.line] || 'var(--km-muted)' }))
})

// ── Diagnosis ────────────────────────────────────────────────────────────────
type Diagnosis = { id: string; tone: 'danger' | 'success' | 'warning' | 'info'; icon: unknown; title: string; detail: string; action: 'plan' | 'run' | 'detail'; signal?: OverviewSignal; prompt?: string }
const toRow = (signal: OverviewSignal): Diagnosis => {
  const tone = signal.kind === 'growth' ? 'success' : signal.kind === 'todo' ? 'info' : signal.level === 'error' ? 'danger' : 'warning'
  const icon = signal.kind === 'growth' ? TrendingUp : signal.kind === 'todo' ? ClipboardList : AlertTriangle
  const action = signal.aiPrompt ? 'run' : signal.kind === 'problem' ? 'plan' : 'detail'
  return { id: signal.id, tone, icon, title: cleanSignalText(signal.title), detail: cleanSignalText(signal.detail), action, signal, prompt: signal.aiPrompt }
}
const diagnosis = computed<Diagnosis[]>(() => {
  const report = overview.value
  const rows: Diagnosis[] = []
  if (report) {
    const first = report.problems[0]
    if (first) rows.push(toRow(first))
    if (report.growth[0]) rows.push(toRow(report.growth[0]))
    for (const signal of [...report.problems.slice(1), ...report.todos, ...report.growth.slice(1)]) {
      if (rows.length >= 3) break
      rows.push(toRow(signal))
    }
  }
  for (const text of data.value?.recommendations || []) {
    if (rows.length >= 3) break
    rows.push({ id: `rec.${text}`, tone: 'warning', icon: Lightbulb, title: text, detail: '', action: 'detail', prompt: text })
  }
  return rows
})
function runDiagnosis(row: Diagnosis) {
  if (row.action === 'run' && row.prompt) askAi(row.prompt)
  else if (row.signal?.route) go(row.signal.route)
  else if (row.prompt) askAi(row.prompt)
}

// ── 风险数量 + 分类提醒 ────────────────────────────────────────────────────────
const risks = computed(() => {
  const problems = overview.value?.problems || []
  const high = problems.filter((signal) => signal.level === 'error').length
  return [
    { key: 'high', tone: 'danger', count: high },
    { key: 'mid', tone: 'warning', count: problems.length - high },
    { key: 'tip', tone: 'info', count: overview.value?.todos.length || 0 },
  ].filter((item) => item.count)
})
/** 重点 = 挑出来的三件；另外三个标签是全部 */
type SignalTab = 'focus' | 'problems' | 'growth' | 'todos'
const signalTab = ref<SignalTab>('focus')
const signalTabs = computed(() => [
  { key: 'focus' as const, label: t('ai.insights.dash.focus'), count: 0 },
  ...(['problems', 'growth', 'todos'] as const).map((key) => ({ key, label: t(`ai.insights.overview.${key}`), count: overview.value?.[key].length || 0 })),
])
const signalRows = computed<Diagnosis[]>(() => (signalTab.value === 'focus' ? diagnosis.value : (overview.value?.[signalTab.value] || []).map(toRow)))
const signalEmpty = computed(() => t({ focus: 'ai.insights.dash.noDiagnosis', problems: 'ai.insights.overview.noProblems', growth: 'ai.insights.overview.noGrowth', todos: 'ai.insights.overview.noTodos' }[signalTab.value]))

// ── Top products ─────────────────────────────────────────────────────────────
const topProducts = computed(() => (data.value?.topProducts || []).map((product) => ({
  ...product,
  cover: covers.value[product.productId] ? thumbnailUrl(covers.value[product.productId], 112) : '',
  roi: overview.value?.productRoi?.[product.productId],
})))

// ── 更多明细 ─────────────────────────────────────────────────────────────────
const publishStats = computed<StatItem[]>(() => {
  const publish = data.value?.publish
  const cell = (key: string, label: string, value = 0, tone?: StatItem['tone']): StatItem => ({ key, label: t(`ai.insights.${label}`), value: value.toLocaleString(locale.value), tone: value ? tone : undefined, go: () => go('/publish') })
  return [
    cell('total', 'publishTotal', publish?.total),
    cell('published', 'publishDone', publish?.published),
    cell('draft', 'publishDraft', publish?.draft, 'warn'),
    cell('failed', 'publishFailed', publish?.failed, 'bad'),
  ]
})
const weeklyBriefs = computed(() => history.value.filter((brief) => brief.kind === 'weekly'))
/** 周复盘一次只展开一条，默认最新的；'' = 全收起 */
const pickedBrief = ref<string | null>(null)
const openBrief = computed(() => pickedBrief.value ?? weeklyBriefs.value[0]?.id ?? '')
/** 收起时也看得到有没有事 */
const moreDesc = computed(() => {
  const draft = data.value?.publish.draft || 0
  const latest = weeklyBriefs.value[0]?.periodKey.replace('W', '').slice(5)
  return [draft && t('ai.insights.dash.foldDraft', { count: draft }), latest && t('ai.insights.dash.foldReview', { date: latest })].filter(Boolean).join(' · ') || t('ai.insights.dash.moreHint')
})
const toggleBrief = (id: string) => { pickedBrief.value = openBrief.value === id ? '' : id }

watch(range, () => void load())
onMounted(() => {
  void load()
  void loadCovers()
})
</script>

<template>
  <main class="vg-scope vg-page vg-dash dash" data-testid="insights-view">
    <KmPageHead :title="t('ai.insights.title')">
      <div class="vg-seg">
        <button v-for="days in PRESETS" :key="days" type="button" class="vg-seg__btn" :class="{ 'is-active': range === days }" @click="pickRange(days)">
          {{ days === 1 ? t('ai.insights.dash.yesterday') : days === 7 ? t('ai.insights.dash.last7') : t('ai.insights.dash.last30') }}
        </button>
      </div>
      <div class="dash-date">
        <button type="button" class="vg-btn" :title="t('ai.insights.dash.custom')" :aria-expanded="rangeMenu" @click="rangeMenu = !rangeMenu">
          <CalendarDays :size="15" /><span class="vg-num">{{ dateSpan }}</span><ChevronDown :size="14" />
        </button>
        <template v-if="rangeMenu">
          <div class="dash-date__backdrop" @click="rangeMenu = false"></div>
          <div class="vg-menu dash-date__menu">
            <button v-for="days in [...PRESETS, ...CUSTOM].sort((a, b) => a - b)" :key="days" type="button" class="vg-menu__item" :class="{ 'is-active': range === days }" @click="pickRange(days)">
              {{ days === 1 ? t('ai.insights.dash.yesterday') : t('ai.insights.dash.lastDays', { count: days }) }}
            </button>
          </div>
        </template>
      </div>
      <button type="button" class="vg-btn km-icon-btn" :title="t('ai.insights.dash.refresh')" :aria-label="t('ai.insights.dash.refresh')" :disabled="loading" @click="load"><RefreshCcw :size="15" :class="{ 'vg-spin': loading }" /></button>
    </KmPageHead>

    <div v-if="loadError" class="vg-notice vg-notice--danger" role="alert" data-testid="insights-error"><AlertTriangle :size="16" /><span>{{ loadError }}</span></div>

    <!-- KPI tiles -->
    <UiSkeleton v-if="!ready" variant="kpis" :count="6" />
    <section v-else-if="tiles.length" class="dash-panel dash-kpis" data-testid="overview-kpis">
      <button
        v-for="tile in tiles"
        :key="tile.key"
        type="button"
        class="dash-kpi"
        :title="tile.title"
        @click="go(tile.kpi.route)"
      >
          <span class="dash-kpi__label">{{ tile.label }}<template v-if="tile.kpi.currency && tile.kpi.available"> ({{ tile.kpi.currency }})</template></span>
          <template v-if="tile.kpi.available">
            <strong class="dash-kpi__value vg-num" :title="formatKpiValue(tile.kpi, locale)">{{ amount(tile.kpi) }}</strong>
            <span class="dash-kpi__foot">
              <span v-if="deltaText(tile.kpi)" class="dash-kpi__delta vg-num" :class="kpiDeltaTone(tile.kpi) && `dash-kpi__delta--${kpiDeltaTone(tile.kpi)}`">{{ deltaArrow(tile.kpi) }} {{ deltaText(tile.kpi) }}</span>
              <span v-if="tile.kpi.warn" class="dash-kpi__warn" :title="tile.kpi.warn">⚠ {{ tile.kpi.warn }}</span>
              <span v-else-if="tile.kpi.previous !== null" class="dash-kpi__prev vg-num" :title="formatKpiValue({ ...tile.kpi, value: tile.kpi.previous }, locale)">{{ t('ai.insights.dash.previous', { value: previousAmount(tile.kpi) }) }}</span>
            </span>
          </template>
          <template v-else>
            <strong class="dash-kpi__value dash-kpi__value--off">{{ t('ai.insights.overview.notConnected') }}</strong>
            <span class="dash-kpi__foot">{{ t('ai.insights.overview.connect') }} <ChevronRight :size="12" /></span>
          </template>
      </button>
    </section>
    <p v-if="ready && overview" class="vg-field__hint dash-note" data-testid="overview-basis">{{ t('ai.insights.dash.basis') }}</p>
    <p v-if="overview?.adsOtherCurrencies.length" class="vg-field__hint dash-note">{{ t('ai.insights.overview.otherCurrencies', { list: overview.adsOtherCurrencies.join(' / ') }) }}</p>

    <!-- 走势 · 现在要处理的 -->
    <section class="dash-row">
      <div class="dash-panel dash-trend">
        <div class="dash-panel__head">
          <span class="dash-panel__title"><TrendingUp :size="18" /> {{ t('ai.insights.dash.trend') }}</span>
          <div class="vg-seg vg-seg--sm dash-panel__right">
            <button v-for="key in METRICS" :key="key" type="button" class="vg-seg__btn" :class="{ 'is-active': metric === key }" @click="metric = key">{{ metricLabel(key) }}</button>
          </div>
        </div>
        <div v-if="trendHasData" class="dash-trend__legend">
          <span><i class="dash-line"></i>{{ t('ai.insights.dash.current', { metric: metricLabel(metric) }) }}</span>
          <span><i class="dash-line dash-line--prev"></i>{{ t('ai.insights.dash.prev', { metric: metricLabel(metric) }) }}</span>
          <span v-if="trendSyncedTo" class="dash-trend__synced">{{ t('ai.home.trend.syncedTo', { date: trendSyncedTo }) }}</span>
        </div>
        <div class="dash-trend__chart">
          <UiSkeleton v-if="!ready" variant="chart" class="dash-skel-fill" />
          <TrendChart
            v-else-if="trendHasData"
            :points="trendPoints"
            :format="formatMetric"
            :axis-format="formatAxis"
            :current-label="t('ai.insights.dash.current', { metric: metricLabel(metric) })"
            :previous-label="t('ai.insights.dash.prev', { metric: metricLabel(metric) })"
            :no-data-label="t('ai.home.trend.noData')"
          />
          <div v-else class="dash-empty"><TrendingUp :size="18" /> {{ t('ai.insights.dash.trendEmpty') }}</div>
        </div>
      </div>

      <div class="dash-panel dash-todo" data-testid="overview-headline">
        <div class="dash-panel__head">
          <span class="dash-panel__title"><Sparkles :size="17" /> {{ t('ai.insights.dash.now') }}</span>
          <button type="button" class="vg-btn vg-btn--sm vg-btn--soft dash-panel__right" @click="askAi(t('ai.insights.overview.askAiPrompt'))"><Wand2 :size="14" /> {{ t('ai.insights.overview.askAi') }}</button>
        </div>
        <div v-if="overview" class="km-tablebar dash-todo__bar">
          <div class="vg-seg vg-seg--sm" role="tablist">
            <button v-for="tab in signalTabs" :key="tab.key" type="button" role="tab" class="vg-seg__btn" :class="{ 'is-active': signalTab === tab.key }" :aria-selected="signalTab === tab.key" :data-testid="`overview-tab-${tab.key}`" @click="signalTab = tab.key">{{ tab.label }}<em v-if="tab.count">{{ tab.count }}</em></button>
          </div>
          <span v-if="risks.length" class="km-tablebar__note dash-risks"><span v-for="item in risks" :key="item.key">{{ t(`ai.insights.dash.${item.key}`) }}<b :class="`is-${item.tone}`">{{ item.count }}</b></span></span>
        </div>
        <UiSkeleton v-if="!ready" variant="list" :count="3" />
        <ul v-else-if="signalRows.length" class="dash-todo__list" data-testid="overview-signals">
          <li v-for="row in signalRows" :key="row.id" class="dash-signal">
            <component :is="row.icon" :size="16" :class="`is-${row.tone}`" />
            <button type="button" class="dash-signal__main" :disabled="!row.signal?.route" :title="row.detail" @click="go(row.signal?.route)"><strong>{{ row.title }}</strong><span v-if="row.detail">{{ row.detail }}</span></button>
            <button type="button" class="vg-btn vg-btn--sm" @click="runDiagnosis(row)">{{ t(`ai.insights.dash.${row.action === 'plan' ? 'viewPlan' : row.action === 'run' ? 'runNow' : 'viewDetail'}`) }}</button>
          </li>
        </ul>
        <div v-else class="dash-empty"><ShieldCheck :size="18" /> {{ signalEmpty }}</div>
      </div>
    </section>

    <!-- 内容生产（转化 + 各生产线） · 商品 -->
    <section class="dash-row">
      <div class="dash-panel">
        <div class="dash-panel__head">
          <span class="dash-panel__title"><Clapperboard :size="17" /> {{ t('ai.insights.dash.content') }}</span>
          <span class="dash-panel__note dash-panel__right">{{ t('ai.insights.dash.shareHint') }}</span>
        </div>
        <UiSkeleton v-if="!ready" variant="list" :count="5" />
        <template v-else>
          <div v-if="funnelRows.length" class="dash-flow">
            <button v-for="row in funnelRows" :key="row.key" type="button" :disabled="!row.route" @click="go(row.route)"><span>{{ row.label }}</span><b class="vg-num">{{ row.value }}</b><small class="vg-num">{{ row.share }}</small></button>
          </div>
          <div class="vg-table-wrap dash-table">
            <table class="vg-table vg-table--compact">
              <thead>
                <tr>
                  <th>{{ t('ai.insights.line') }}</th>
                  <th>{{ t('ai.insights.dash.shareCol') }}</th>
                  <th class="num">{{ t('ai.insights.produced') }}</th>
                  <th class="num">{{ t('ai.insights.approved') }}</th>
                  <th class="num">{{ t('ai.insights.redo') }}</th>
                  <th class="num">{{ t('ai.insights.approvalRate') }}</th>
                  <th class="num">{{ t('ai.insights.published') }}</th>
                  <th class="num">{{ t('ai.insights.dash.trendCol') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in lineRows" :key="row.line">
                  <td><strong>{{ t(`ai.line.${row.line}`) }}</strong></td>
                  <td><span class="dash-share"><i><u :style="{ width: `${row.bar}%`, background: row.color }"></u></i><em class="vg-num">{{ row.share }}%</em></span></td>
                  <td class="num">{{ row.produced }}</td>
                  <td class="num">{{ row.approved }}</td>
                  <td class="num">{{ row.redo }}</td>
                  <td class="num">{{ row.approved + row.redo + row.discarded ? `${row.approvalRate}%` : '-' }}</td>
                  <td class="num">{{ row.published }}</td>
                  <td class="num"><Sparkline :values="row.daily || []" :width="72" :height="20" /></td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </div>

      <div class="dash-panel">
        <div class="dash-panel__head">
          <span class="dash-panel__title"><Trophy :size="17" /> {{ t('ai.insights.dash.top') }}</span>
        </div>
        <UiSkeleton v-if="!ready" variant="list" :count="3" media />
        <div v-else-if="topProducts.length" class="dash-top">
          <button v-for="(product, index) in topProducts" :key="product.productId" type="button" class="dash-top__item" @click="go(`/products/${product.productId}`)">
            <span class="dash-top__rank vg-num">{{ index + 1 }}</span>
            <span class="dash-top__cover">
              <img v-if="product.cover" :src="product.cover" alt="" loading="lazy" />
              <ShoppingBag v-else :size="18" />
            </span>
            <span class="dash-top__copy">
              <strong :title="product.productName">{{ product.productName }}</strong>
              <span>{{ t('ai.insights.dash.topLine', product) }} · {{ t('ai.insights.approved') }} {{ product.approved }}</span>
            </span>
            <span class="dash-top__num vg-num">{{ typeof product.roi === 'number' ? `ROI ${product.roi.toFixed(2)}` : `${t('ai.insights.published')} ${product.published}` }}</span>
          </button>
        </div>
        <div v-else class="dash-empty">{{ t('ai.insights.noData') }}</div>
      </div>
    </section>

    <!-- Less used details, folded away -->
    <KmFold :icon="ListTree" :title="t('ai.insights.dash.more')" :desc="moreDesc" class="dash-more" testid="insights-more">
      <!-- 发布一条数字，下面左边是要做的、右边是周复盘 -->
      <section class="dash-more__item">
        <div class="dash-panel__head">
          <span class="dash-panel__title"><Send :size="16" /> {{ t('ai.insights.publish') }}</span>
          <button type="button" class="vg-btn vg-btn--sm dash-panel__right" @click="go('/publish')">{{ t('ai.insights.openPublish') }}</button>
        </div>
        <KmStatBar :items="publishStats" />
      </section>

      <div class="dash-more__grid">
        <div class="dash-more__side">
          <section class="dash-more__item">
            <div class="dash-panel__head">
              <span class="dash-panel__title"><Lightbulb :size="16" /> {{ t('ai.insights.recommendations') }}</span>
              <button type="button" class="vg-btn vg-btn--sm dash-panel__right" @click="askAi(t('ai.insights.askPlan'))"><Wand2 :size="14" /> {{ t('ai.insights.askPlanButton') }}</button>
            </div>
            <ul class="dash-lines">
              <li v-for="item in data?.recommendations || []" :key="item">{{ item }}</li>
              <li v-if="!data?.recommendations.length" class="is-empty">{{ t('ai.insights.noData') }}</li>
            </ul>
          </section>

          <section class="dash-more__item">
            <div class="dash-panel__head">
              <span class="dash-panel__title"><RotateCcw :size="16" /> {{ t('ai.insights.redoReasons') }}</span>
              <button type="button" class="vg-btn vg-btn--sm dash-panel__right" @click="go('/settings?section=brand')"><Sparkles :size="14" /> {{ t('ai.insights.editMemory') }}</button>
            </div>
            <ul class="dash-lines">
              <li v-for="item in data?.topRedoReasons || []" :key="item.reason"><span>{{ item.reason }}</span><b class="vg-num">{{ item.count }}</b></li>
              <li v-if="!data?.topRedoReasons.length" class="is-empty">{{ t('ai.insights.noRedo') }}</li>
            </ul>
          </section>
        </div>

        <section class="dash-more__item">
          <div class="dash-panel__head">
            <span class="dash-panel__title"><CalendarRange :size="16" /> {{ t('ai.insights.weeklyHistory') }}</span>
            <button type="button" class="vg-btn vg-btn--sm dash-panel__right" :disabled="generating" @click="generateWeekly"><CalendarRange :size="14" /> {{ t('ai.insights.generateWeekly') }}</button>
          </div>
          <ul class="dash-lines dash-weeks" data-testid="insights-weeks">
            <li v-for="brief in weeklyBriefs" :key="brief.id">
              <button type="button" :aria-expanded="openBrief === brief.id" @click="toggleBrief(brief.id)">
                <time class="vg-num">{{ brief.periodKey.replace('W', '') }}</time><strong>{{ brief.headline }}</strong><ChevronDown :size="14" :class="{ 'is-open': openBrief === brief.id }" />
              </button>
              <p v-if="openBrief === brief.id && brief.summary">{{ brief.summary }}</p>
            </li>
            <li v-if="!weeklyBriefs.length" class="is-empty">{{ t('ai.insights.noWeekly') }}</li>
          </ul>
        </section>
      </div>
      <p class="vg-field__hint dash-more__note">{{ t('ai.insights.dataNote') }}</p>
    </KmFold>
  </main>
</template>

<style scoped>
.dash { width: min(1480px, 100%); margin: 0 auto; }
.dash-date { position: relative; }
.dash-date__backdrop { position: fixed; inset: 0; z-index: 20; }
.dash-date__menu { position: absolute; top: calc(100% + 6px); right: 0; z-index: 21; min-width: 150px; }
.dash-date__menu .is-active { color: var(--km-brand-text); font-weight: 600; }

/* 时间、指标、分类切换都不套框，绿底只表示选中 */
html[data-app-theme] body #app .dash .vg-seg { padding: 0; border-color: transparent; background: none; }
/* 一条指标：第一格是总成交，最大；格子之间 1px 细线，放不下就换行 */
.dash-panel.dash-kpis { flex-flow: row wrap; gap: 1px; background: var(--km-line); }
.dash-kpi { display: flex; flex: 1 1 150px; flex-direction: column; min-width: 0; padding: 12px 18px; border: 0; background: var(--km-panel); color: var(--km-text); font: inherit; text-align: left; cursor: pointer; }
.dash-kpi:first-child { flex-grow: 1.35; }
.dash-kpi:hover { background: var(--km-hover); }
.dash-kpi:focus-visible { outline: 2px solid var(--km-focus); outline-offset: -2px; }
.dash-kpi > * { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dash-kpi__label { color: var(--km-muted); font-size: 12px; line-height: 20px; }
.dash-kpi__value { font-size: 22px; font-weight: var(--km-weight-metric); line-height: 34px; }
.dash-kpi:first-child .dash-kpi__value { font-size: 28px; }
.dash-kpi .dash-kpi__value--off { color: var(--km-muted); font-size: 16px; }
.dash-kpi__foot { display: flex; align-items: center; gap: 6px; color: var(--km-muted); font-size: 12px; line-height: 20px; }
.dash-kpi__delta { flex-shrink: 0; font-weight: 500; }
.dash-kpi__delta--green { color: var(--km-success); }
.dash-kpi__delta--red { color: var(--km-danger); }
.dash-kpi__prev, .dash-kpi__warn { overflow: hidden; text-overflow: ellipsis; }
.dash-kpi__warn { color: var(--km-warning); }
.dash-note { margin: -4px 0; }

.dash-row { display: grid; grid-template-columns: minmax(0, 1fr) 460px; gap: 14px; }
.dash-panel { display: flex; flex-direction: column; min-width: 0; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); }
.dash-panel > :deep(.vg-skel), .dash-panel > .dash-empty { padding: 0 16px 14px; }
.dash-panel__head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; min-height: 46px; padding: 6px 16px; }
.dash-panel__title { display: inline-flex; align-items: center; gap: 8px; color: var(--km-text); font-size: 15px; font-weight: var(--km-weight-title); white-space: nowrap; }
.dash-panel__title > svg { color: var(--km-brand-text); }
.dash-panel__right { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-left: auto; }
.dash-panel__note { color: var(--km-muted); font-size: 12px; }

.dash-empty { display: flex; flex: 1; align-items: center; justify-content: center; gap: 8px; min-height: 88px; color: var(--km-muted); font-size: 13px; text-align: center; }
.dash-muted { margin: 0; padding: 8px 0; color: var(--km-muted); font-size: 13px; }

.dash-trend__legend { display: flex; flex-wrap: wrap; gap: 4px 18px; padding: 0 16px; color: var(--km-muted); font-size: 12px; }
.dash-trend__legend > span { display: inline-flex; align-items: center; gap: 8px; }
.dash-line { width: 14px; border-top: 2px solid var(--km-chart-1); }
.dash-line--prev { border-top: 2px dashed var(--km-chart-3); }
.dash-trend__synced { color: var(--km-warning); }
.dash-trend__chart { position: relative; flex: 1; min-height: 236px; padding: 4px 14px 10px; }
.dash-trend__chart :deep(.trend) { min-height: 0; }
.dash-skel-fill, .dash-trend__chart .dash-empty { position: absolute; inset: 0; }

.dash .is-danger { color: var(--km-danger); }
.dash .is-success { color: var(--km-success); }
.dash .is-warning { color: var(--km-warning); }
.dash .is-info { color: var(--km-info); }
.dash-todo .dash-todo__bar { padding: 0 10px 8px; }
.dash-risks { display: flex; gap: 10px; }
.dash-risks b { margin-left: 4px; background: none; font-weight: 600; }
.dash-risks b.is-warning { background: none; }
.dash-todo__list { display: flex; flex: 1 1 219px; flex-direction: column; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
.dash-signal { display: flex; flex: 1 0 auto; align-items: center; gap: 12px; min-height: 70px; padding: 8px 16px; border-top: 1px solid var(--km-line); }
.dash-signal:first-child { border-top: 0; }
.dash-signal > svg { flex: none; }
.dash-signal > .vg-btn { flex: none; }
.dash-signal__main { display: flex; flex: 1; flex-direction: column; min-width: 0; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.dash-signal__main:disabled { cursor: default; }
.dash-signal__main strong { color: var(--km-text); font-size: 13px; font-weight: 600; line-height: 20px; }
.dash-signal__main span { display: -webkit-box; overflow: hidden; color: var(--km-muted); font-size: 12px; line-height: 18px; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.dash-signal__main:not(:disabled):hover strong { color: var(--km-brand-text); }

/* 素材产出 → 审核通过 → 已发布 → 出单 */
.dash-flow { display: flex; flex-wrap: wrap; gap: 1px; margin: 0 16px 6px; overflow: hidden; border: 1px solid var(--km-line); border-radius: var(--km-radius-md); background: var(--km-line); }
.dash-flow button { display: flex; flex: 1 1 150px; align-items: baseline; gap: 8px; min-width: 0; padding: 8px 14px; border: 0; background: var(--km-panel); color: var(--km-muted); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.dash-flow button:hover:not(:disabled) { background: var(--km-hover); }
.dash-flow button:disabled { cursor: default; }
.dash-flow span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dash-flow b { margin-left: auto; color: var(--km-text); font-size: 16px; font-weight: 600; }
.dash-flow small { min-width: 34px; font-size: 12px; text-align: right; }

.dash-share { display: flex; align-items: center; gap: 10px; min-width: 120px; }
.dash-share i { flex: 1; }
.dash-share u { display: block; height: 6px; border-radius: var(--km-radius-pill); }
.dash-share em { width: 36px; color: var(--km-muted); font-style: normal; text-align: right; }
.dash-table { border: 0; border-radius: 0; }
.dash-table .vg-table :is(th, td) { height: 42px; padding: 0 16px; }
.dash-table .vg-table th { height: 34px; font-size: 12px; }
.dash-table strong { font-weight: 600; white-space: nowrap; }

.dash-table svg { margin-left: auto; }

.dash-top { display: flex; flex-direction: column; }
.dash-top__item { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 56px; padding: 6px 16px; border: 0; border-top: 1px solid var(--km-line); background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.dash-top__item:hover { background: var(--km-hover); }
.dash-top__rank { width: 14px; color: var(--km-muted); font-size: 12px; }
.dash-top__cover { display: grid; flex: none; place-items: center; width: 36px; height: 36px; overflow: hidden; border-radius: var(--km-radius-sm); background: var(--km-raised); color: var(--km-muted); }
.dash-top__cover img { width: 100%; height: 100%; object-fit: cover; }
.dash-top__copy { display: flex; flex: 1; flex-direction: column; min-width: 0; color: var(--km-muted); font-size: 12px; line-height: 18px; }
.dash-top__copy strong { color: var(--km-text); font-size: 13px; font-weight: 600; line-height: 20px; }
.dash-top__copy > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dash-top__num { flex: none; color: var(--km-body); font-size: 13px; }

.dash-more :deep(.km-fold__text) { flex-direction: row; align-items: baseline; gap: 10px; }
.dash-more__grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); gap: 16px 32px; margin-top: 16px; }
.dash-more__side { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.dash-more__item { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dash-more__item .dash-panel__head { min-height: 36px; padding: 0; }
.dash-more__item .dash-panel__title { font-size: 14px; }
.dash-more__note { margin: 16px 0 0; }
/* 一行一条，细线隔开 */
.dash-lines { display: flex; flex-direction: column; margin: 0; padding: 0; border-top: 1px solid var(--km-line); color: var(--km-body); font-size: 13px; line-height: 20px; list-style: none; }
.dash-lines > li { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 40px; padding: 9px 0; border-bottom: 1px solid var(--km-line); }
.dash-lines > li:last-child { border-bottom: 0; }
.dash-lines b { color: var(--km-text); font-weight: 600; }
.dash-lines .is-empty { color: var(--km-muted); }
.dash-weeks > li { display: block; padding: 0; }
.dash-weeks > .is-empty { padding: 9px 0; }
.dash-weeks button { display: flex; align-items: center; gap: 14px; width: 100%; min-height: 40px; padding: 0; border: 0; background: none; color: var(--km-body); font: inherit; text-align: left; cursor: pointer; }
.dash-weeks button:hover, .dash-weeks button[aria-expanded='true'] { color: var(--km-text); }
.dash-weeks button:focus-visible { outline: 2px solid var(--km-focus); outline-offset: -2px; border-radius: var(--km-radius-sm); }
.dash-weeks time { flex: none; width: 78px; color: var(--km-muted); font-size: 12px; }
.dash-weeks strong { flex: 1; min-width: 0; overflow: hidden; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.dash-weeks button[aria-expanded='true'] strong { font-weight: 600; }
.dash-weeks button svg { flex: none; color: var(--km-muted); transition: transform var(--km-fast) var(--km-ease); }
.dash-weeks button svg.is-open { transform: rotate(180deg); }
.dash-weeks p { margin: 0; padding: 0 28px 12px 92px; color: var(--km-muted); line-height: 22px; }

@media (max-width: 1440px) {
  .dash-row { grid-template-columns: minmax(0, 1fr) 400px; }
  .dash-table .vg-table :is(th, td) { padding: 0 8px; }
  .dash-table .vg-table :is(th, td):first-child { padding-left: 16px; }
  .dash-table .vg-table :is(th, td):last-child { padding-right: 16px; }
  .dash-share { min-width: 90px; }
}
@media (max-width: 1280px) { .dash-row { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 1000px) { .dash-more__grid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .dash-weeks p { padding-left: 0; }
  .dash-more :deep(.km-fold__text) { flex-direction: column; gap: 0; }
}
</style>
