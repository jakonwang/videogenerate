<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import {
  AlertTriangle, BarChart3, CalendarDays, CalendarRange, ChevronDown, ChevronRight, ClipboardList, Clapperboard, Factory,
  Filter, Layers, Lightbulb, ListTree, PieChart, RefreshCcw, Send, ShieldCheck, ShoppingBag, Sparkles, TrendingUp, Trophy, Wand2, ChartNoAxesCombined, ClipboardCheck,
} from 'lucide-vue-next'
import { useAiProducerStore } from '@/stores/aiProducer'
import { cleanSignalText, compactChange, formatKpi as formatKpiValue, kpiDeltaTone } from '@/lib/overviewFormat'
import { usePageLoader } from '@/lib/pageCache'
import { friendlySyncError, syncErrorKind } from '../../../../shared/sellerSyncText'
import { thumbnailUrl } from '@/lib/localMedia'
import TrendChart from '../components/home/TrendChart.vue'
import KmFold from '../components/km/KmFold.vue'
import KmPageHead from '../components/km/KmPageHead.vue'
import UiSkeleton from '../components/UiSkeleton.vue'
import ConversionFunnel, { type FunnelRow } from '../components/insights/ConversionFunnel.vue'
import OutputDonut, { type DonutSegment } from '../components/insights/OutputDonut.vue'
import Sparkline from '../components/insights/Sparkline.vue'
import { percentChange, type AdsTotals, type OverviewKpi, type OverviewReport, type OverviewSignal } from '../../../../shared/overviewReport'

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
const showAllSignals = ref(false)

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
  const end = overview.value?.generatedAt || data.value?.generatedAt || Date.now()
  return `${localDate(end - (range.value - 1) * DAY)} – ${localDate(end)}`
})

// ── KPI tiles ────────────────────────────────────────────────────────────────
const kpiOf = (key: OverviewKpi['key']) => overview.value?.kpis.find((kpi) => kpi.key === key) || null

/** Ads GMV plus creator GMV, when at least one of them is connected. */
const totalGmv = computed<OverviewKpi | null>(() => {
  const ads = kpiOf('gmv')
  const creators = kpiOf('creatorGmv')
  const parts = [ads, creators].filter((kpi): kpi is OverviewKpi => !!kpi?.available && kpi.value !== null)
  if (!ads) return null
  if (!parts.length) return { ...ads, key: 'gmv', available: false }
  const value = parts.reduce((sum, kpi) => sum + (kpi.value || 0), 0)
  const previous = parts.every((kpi) => kpi.previous !== null) ? parts.reduce((sum, kpi) => sum + (kpi.previous || 0), 0) : null
  return { ...parts[0]!, value, previous, change: percentChange(value, previous), currency: ads.currency || parts[0]!.currency }
})

type Tile = { key: string; label: string; tone: string; icon: unknown; kpi: OverviewKpi; title?: string }
const tiles = computed<Tile[]>(() => {
  const list: Array<Tile | null> = [
    kpiOf('gmv') && { key: 'gmv', label: t('ai.insights.overview.kpi.gmv'), tone: 'teal', icon: ShoppingBag, kpi: kpiOf('gmv')! },
    totalGmv.value && { key: 'total', label: t('ai.insights.dash.totalGmv'), tone: 'teal', icon: Layers, kpi: totalGmv.value, title: t('ai.insights.dash.totalGmvHint') },
    kpiOf('roi') && { key: 'roi', label: t('ai.insights.overview.kpi.roi'), tone: 'blue', icon: ChartNoAxesCombined, kpi: kpiOf('roi')! },
    kpiOf('orders') && { key: 'orders', label: t('ai.insights.dash.orders'), tone: 'amber', icon: ClipboardCheck, kpi: kpiOf('orders')! },
    kpiOf('produced') && { key: 'produced', label: t('ai.insights.overview.kpi.produced'), tone: 'violet', icon: Clapperboard, kpi: kpiOf('produced')! },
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
const funnelRows = computed<FunnelRow[]>(() => {
  const steps = overview.value?.funnel || []
  const base = steps[0]?.value || 0
  return steps.map((step) => ({
    key: step.key,
    label: t(`ai.insights.overview.step.${step.key}`),
    value: step.value,
    // Orders also come from ads and creators, so "orders ÷ materials" is not a conversion rate.
    share: step.key !== 'orders' && base > 0 ? (step.value / base) * 100 : null,
    route: step.route,
  }))
})

// ── Output by line ───────────────────────────────────────────────────────────
const LINE_COLORS: Record<string, string> = { livephoto: 'var(--km-chart-1)', clone: 'var(--km-chart-2)', production: 'var(--km-chart-3)', creative: 'var(--km-chart-4)', muse: 'var(--km-chart-5)' }
const LINE_ORDER = ['livephoto', 'clone', 'muse', 'creative', 'production']
const segments = computed<DonutSegment[]>(() => (data.value?.lines || [])
  .slice()
  .sort((a, b) => b.produced - a.produced || LINE_ORDER.indexOf(a.line) - LINE_ORDER.indexOf(b.line))
  .map((row) => ({ key: row.line, label: t(`ai.line.${row.line}`), value: row.produced, color: LINE_COLORS[row.line] || 'var(--km-muted)' })))

// ── Diagnosis ────────────────────────────────────────────────────────────────
type Diagnosis = { id: string; tone: 'danger' | 'success' | 'warning' | 'info'; icon: unknown; title: string; detail: string; action: 'plan' | 'run' | 'detail'; signal?: OverviewSignal; prompt?: string }
const diagnosis = computed<Diagnosis[]>(() => {
  const report = overview.value
  const rows: Diagnosis[] = []
  const toRow = (signal: OverviewSignal): Diagnosis => {
    const tone = signal.kind === 'growth' ? 'success' : signal.kind === 'todo' ? 'info' : signal.level === 'error' ? 'danger' : 'warning'
    const icon = signal.kind === 'growth' ? TrendingUp : signal.kind === 'todo' ? ClipboardList : AlertTriangle
    const action = signal.aiPrompt ? 'run' : signal.kind === 'problem' ? 'plan' : 'detail'
    return { id: signal.id, tone, icon, title: cleanSignalText(signal.title), detail: cleanSignalText(signal.detail), action, signal, prompt: signal.aiPrompt }
  }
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

// ── 风险数量 + 全部提醒 ────────────────────────────────────────────────────────
const risks = computed(() => {
  const problems = overview.value?.problems || []
  const high = problems.filter((signal) => signal.level === 'error').length
  return [
    { key: 'high', tone: 'danger', count: high },
    { key: 'mid', tone: 'warning', count: problems.length - high },
    { key: 'tip', tone: 'info', count: overview.value?.todos.length || 0 },
  ].filter((item) => item.count)
})
const signalColumns = computed(() => [
  { key: 'problems', icon: AlertTriangle, items: overview.value?.problems || [], empty: t('ai.insights.overview.noProblems') },
  { key: 'growth', icon: TrendingUp, items: overview.value?.growth || [], empty: t('ai.insights.overview.noGrowth') },
  { key: 'todos', icon: ClipboardList, items: overview.value?.todos || [], empty: t('ai.insights.overview.noTodos') },
])

// ── Top products ─────────────────────────────────────────────────────────────
const topProducts = computed(() => (data.value?.topProducts || []).map((product) => ({
  ...product,
  cover: covers.value[product.productId] ? thumbnailUrl(covers.value[product.productId], 112) : '',
  roi: overview.value?.productRoi?.[product.productId],
})))

const weeklyBriefs = computed(() => history.value.filter((brief) => brief.kind === 'weekly'))

watch(range, () => void load())
onMounted(() => {
  void load()
  void loadCovers()
})
</script>

<template>
  <main class="vg-scope vg-page vg-dash dash" data-testid="insights-view">
    <KmPageHead :icon="BarChart3" :title="t('ai.insights.title')" :desc="t('ai.insights.dash.desc')">
      <div class="vg-seg">
        <button v-for="days in PRESETS" :key="days" type="button" class="vg-seg__btn" :class="{ 'is-active': range === days }" @click="pickRange(days)">
          {{ days === 1 ? t('ai.insights.dash.today') : days === 7 ? t('ai.insights.dash.last7') : t('ai.insights.dash.last30') }}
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
              {{ days === 1 ? t('ai.insights.dash.today') : t('ai.insights.dash.lastDays', { count: days }) }}
            </button>
          </div>
        </template>
      </div>
      <button type="button" class="vg-btn km-icon-btn" :title="t('ai.insights.dash.refresh')" :aria-label="t('ai.insights.dash.refresh')" :disabled="loading" @click="load"><RefreshCcw :size="15" :class="{ 'vg-spin': loading }" /></button>
    </KmPageHead>

    <div v-if="loadError" class="vg-notice vg-notice--danger" role="alert" data-testid="insights-error"><AlertTriangle :size="16" /><span>{{ loadError }}</span></div>

    <!-- KPI tiles -->
    <UiSkeleton v-if="!ready" variant="kpis" :count="5" />
    <section v-else-if="tiles.length" class="dash-kpis" data-testid="overview-kpis">
      <button
        v-for="tile in tiles"
        :key="tile.key"
        type="button"
        class="dash-kpi"
        :class="`dash-kpi--${tile.tone}`"
        :title="tile.title"
        @click="go(tile.kpi.route)"
      >
        <span class="dash-kpi__icon"><component :is="tile.icon" :size="20" :stroke-width="1.8" /></span>
        <span class="dash-kpi__copy">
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
        </span>
      </button>
    </section>
    <p v-if="overview?.adsOtherCurrencies.length" class="vg-field__hint dash-note">{{ t('ai.insights.overview.otherCurrencies', { list: overview.adsOtherCurrencies.join(' / ') }) }}</p>

    <!-- 先说要做什么，再看图表 -->
    <section class="dash-panel" data-testid="overview-headline">
      <div class="dash-panel__head">
        <span class="dash-panel__title"><Sparkles :size="18" /> {{ t('ai.insights.dash.diagnosis') }}</span>
        <div class="dash-panel__right">
          <span v-for="item in risks" :key="item.key" class="km-tag" :class="item.tone">{{ t(`ai.insights.dash.${item.key}`) }} {{ item.count }}</span>
          <button v-if="overview" type="button" class="vg-link dash-link" :aria-expanded="showAllSignals" data-testid="overview-signals-toggle" @click="showAllSignals = !showAllSignals">
            {{ showAllSignals ? t('ai.insights.dash.collapse') : t('ai.insights.dash.viewAll') }} <ChevronDown :size="14" :class="{ 'is-open': showAllSignals }" />
          </button>
          <button type="button" class="vg-btn vg-btn--sm vg-btn--soft" @click="askAi(t('ai.insights.overview.askAiPrompt'))"><Wand2 :size="14" /> {{ t('ai.insights.overview.askAi') }}</button>
        </div>
      </div>
      <UiSkeleton v-if="!ready" variant="list" :count="3" />
      <ul v-else-if="diagnosis.length && !showAllSignals" class="dash-diag">
        <li v-for="row in diagnosis" :key="row.id">
          <component :is="row.icon" :size="17" :class="`is-${row.tone}`" />
          <span class="dash-diag__copy"><strong>{{ row.title }}</strong><span v-if="row.detail">{{ row.detail }}</span></span>
          <button type="button" class="vg-btn vg-btn--sm" @click="runDiagnosis(row)">{{ t(`ai.insights.dash.${row.action === 'plan' ? 'viewPlan' : row.action === 'run' ? 'runNow' : 'viewDetail'}`) }}</button>
        </li>
      </ul>
      <div v-else-if="!showAllSignals" class="dash-empty"><ShieldCheck :size="18" /> {{ t('ai.insights.dash.noDiagnosis') }}</div>
      <div v-if="showAllSignals && overview" class="dash-signals" data-testid="overview-signals">
        <div v-for="column in signalColumns" :key="column.key">
          <h3><component :is="column.icon" :size="15" /> {{ t(`ai.insights.overview.${column.key}`) }} <span class="vg-count">{{ column.items.length }}</span></h3>
          <div class="dash-signals__list">
            <div v-for="signal in column.items" :key="signal.id" class="dash-signal" :class="`dash-signal--${signal.level}`">
              <span class="dash-signal__dot"></span>
              <button type="button" class="dash-signal__main" :disabled="!signal.route" @click="go(signal.route)">
                <strong>{{ cleanSignalText(signal.title) }}</strong>
                <span>{{ cleanSignalText(signal.detail) }}</span>
              </button>
              <button v-if="signal.aiPrompt" type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :title="t('ai.insights.overview.askAiItem')" :aria-label="t('ai.insights.overview.askAiItem')" @click="askAi(signal.aiPrompt)"><Wand2 :size="13" /></button>
            </div>
            <p v-if="!column.items.length" class="dash-muted">{{ column.empty }}</p>
          </div>
        </div>
      </div>
    </section>

    <!-- Trend · funnel · distribution -->
    <section class="dash-row dash-row--three">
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

      <div class="dash-panel">
        <div class="dash-panel__head">
          <span class="dash-panel__title"><Filter :size="18" /> {{ t('ai.insights.dash.funnel') }}</span>
          <span class="dash-panel__note dash-panel__right">{{ t('ai.home.pulse.colShare') }}</span>
        </div>
        <UiSkeleton v-if="!ready" variant="funnel" :count="4" />
        <ConversionFunnel v-else :rows="funnelRows" :locale="locale" @open="go" />
      </div>

      <div class="dash-panel">
        <div class="dash-panel__head">
          <span class="dash-panel__title"><PieChart :size="18" /> {{ t('ai.insights.dash.distribution') }}</span>
        </div>
        <UiSkeleton v-if="!ready" variant="lines" :count="4" />
        <OutputDonut v-else :segments="segments" :total-label="t('ai.insights.dash.totalProduced')" :locale="locale" />
      </div>
    </section>

    <!-- 生产线 · 商品 -->
    <section class="dash-row dash-row--two">
      <div class="dash-panel">
        <div class="dash-panel__head">
          <span class="dash-panel__title"><Factory :size="18" /> {{ t('ai.insights.dash.lines') }}</span>
        </div>
        <UiSkeleton v-if="!ready" variant="list" :count="4" />
        <div v-else class="vg-table-wrap dash-table">
          <table class="vg-table vg-table--compact">
            <thead>
              <tr>
                <th>{{ t('ai.insights.line') }}</th>
                <th class="num">{{ t('ai.insights.produced') }}</th>
                <th class="num">{{ t('ai.insights.approved') }}</th>
                <th class="num">{{ t('ai.insights.redo') }}</th>
                <th class="num">{{ t('ai.insights.approvalRate') }}</th>
                <th class="num">{{ t('ai.insights.published') }}</th>
                <th class="num">{{ t('ai.insights.dash.trendCol') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in data?.lines || []" :key="row.line">
                <td><strong>{{ t(`ai.line.${row.line}`) }}</strong></td>
                <td class="num">{{ row.produced }}</td>
                <td class="num">{{ row.approved }}</td>
                <td class="num">{{ row.redo }}</td>
                <td class="num">{{ row.approved + row.redo + row.discarded ? `${row.approvalRate}%` : '-' }}</td>
                <td class="num">{{ row.published }}</td>
                <td class="num"><Sparkline :values="row.daily || []" /></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="dash-panel">
        <div class="dash-panel__head">
          <span class="dash-panel__title"><Trophy :size="18" /> {{ t('ai.insights.dash.top') }}</span>
        </div>
        <UiSkeleton v-if="!ready" variant="list" :count="3" media />
        <div v-else-if="topProducts.length" class="dash-top">
          <button v-for="product in topProducts" :key="product.productId" type="button" class="dash-top__item" @click="go(`/products/${product.productId}`)">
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
    <KmFold :icon="ListTree" :title="t('ai.insights.dash.more')" :desc="t('ai.insights.dash.moreHint')" testid="insights-more">
      <div class="dash-more__grid">
        <section class="dash-more__item">
          <div class="dash-panel__head"><span class="dash-panel__title"><Lightbulb :size="16" /> {{ t('ai.insights.recommendations') }}</span></div>
          <ul class="dash-recs">
            <li v-for="item in data?.recommendations || []" :key="item">{{ item }}</li>
          </ul>
          <button type="button" class="vg-btn vg-btn--sm" @click="askAi(t('ai.insights.askPlan'))"><Wand2 :size="14" /> {{ t('ai.insights.askPlanButton') }}</button>
        </section>

        <section class="dash-more__item">
          <div class="dash-panel__head"><span class="dash-panel__title">{{ t('ai.insights.redoReasons') }}</span></div>
          <div class="vg-list">
            <div v-for="item in data?.topRedoReasons || []" :key="item.reason" class="vg-list__item">
              <span class="vg-list__main"><span class="vg-list__title">{{ item.reason }}</span></span>
              <span class="vg-count">{{ item.count }}</span>
            </div>
            <p v-if="!data?.topRedoReasons.length" class="dash-muted">{{ t('ai.insights.noRedo') }}</p>
          </div>
          <button type="button" class="vg-btn vg-btn--sm" @click="go('/settings?section=brand')"><Sparkles :size="14" /> {{ t('ai.insights.editMemory') }}</button>
        </section>

        <section class="dash-more__item">
          <div class="dash-panel__head"><span class="dash-panel__title"><Send :size="16" /> {{ t('ai.insights.publish') }}</span></div>
          <dl class="vg-kv">
            <dt>{{ t('ai.insights.publishTotal') }}</dt><dd>{{ data?.publish.total || 0 }}</dd>
            <dt>{{ t('ai.insights.publishDone') }}</dt><dd>{{ data?.publish.published || 0 }}</dd>
            <dt>{{ t('ai.insights.publishDraft') }}</dt><dd>{{ data?.publish.draft || 0 }}</dd>
            <dt>{{ t('ai.insights.publishFailed') }}</dt><dd>{{ data?.publish.failed || 0 }}</dd>
          </dl>
          <button type="button" class="vg-btn vg-btn--sm" @click="go('/publish')">{{ t('ai.insights.openPublish') }}</button>
        </section>

        <section class="dash-more__item">
          <div class="dash-panel__head">
            <span class="dash-panel__title"><CalendarRange :size="16" /> {{ t('ai.insights.weeklyHistory') }}</span>
            <button type="button" class="vg-btn vg-btn--sm dash-panel__right" :disabled="generating" @click="generateWeekly"><CalendarRange :size="14" /> {{ t('ai.insights.generateWeekly') }}</button>
          </div>
          <div class="vg-list">
            <div v-for="brief in weeklyBriefs" :key="brief.id" class="vg-list__item dash-brief">
              <span class="vg-list__main">
                <span class="vg-list__title">{{ brief.headline }}</span>
                <span class="vg-list__sub">{{ brief.periodKey.replace('W', '') }}{{ brief.summary ? ` · ${brief.summary}` : '' }}</span>
              </span>
            </div>
            <p v-if="!weeklyBriefs.length" class="dash-muted">{{ t('ai.insights.noWeekly') }}</p>
          </div>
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

.dash-kpis { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; }
.dash-kpi { --tone: var(--km-chart-1); display: grid; grid-template-columns: 20px minmax(0, 1fr); align-content: start; column-gap: 10px; min-width: 0; padding: 10px 14px; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); color: var(--km-text); font: inherit; text-align: left; cursor: pointer; transition: border-color var(--km-fast) var(--km-ease); }
.dash-kpi:hover { border-color: var(--km-control); }
.dash-kpi--violet { --tone: var(--km-chart-3); }
.dash-kpi--blue { --tone: var(--km-chart-2); }
.dash-kpi--amber { --tone: var(--km-chart-4); }
.dash-kpi__icon { display: inline-flex; align-items: center; color: var(--tone); }
.dash-kpi__copy { display: contents; }
.dash-kpi__label, .dash-kpi__value, .dash-kpi__foot { grid-column: 2; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dash-kpi__label { color: var(--km-muted); font-size: 13px; line-height: 20px; }
.dash-kpi__value { font-size: 22px; font-weight: var(--km-weight-metric); line-height: 30px; }
.dash-kpi__value--off { color: var(--km-muted); font-size: 16px; }
.dash-kpi__foot { display: flex; align-items: center; gap: 8px; color: var(--km-muted); font-size: 12px; line-height: 18px; }
.dash-kpi__delta { flex-shrink: 0; font-weight: 500; }
.dash-kpi__delta--green { color: var(--km-success); }
.dash-kpi__delta--red { color: var(--km-danger); }
.dash-kpi__prev, .dash-kpi__warn { overflow: hidden; text-overflow: ellipsis; }
.dash-kpi__warn { color: var(--km-warning); }
.dash-note { margin: 0; }

.dash-row { display: grid; gap: 14px; }
.dash-row--three { grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr) minmax(0, 1fr); }
.dash-row--two { grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); }
.dash-panel { display: flex; flex-direction: column; min-width: 0; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); }
.dash-panel > :deep(.vg-skel), .dash-panel > .dash-empty { padding: 0 16px 14px; }
.dash-panel__head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; min-height: 46px; padding: 6px 16px; }
.dash-panel__title { display: inline-flex; align-items: center; gap: 8px; color: var(--km-text); font-size: 15px; font-weight: var(--km-weight-title); white-space: nowrap; }
.dash-panel__title > svg { color: var(--km-brand-text); }
.dash-panel__right { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-left: auto; }
.dash-panel__note { color: var(--km-muted); font-size: 12px; }
.dash-link { display: inline-flex; align-items: center; gap: 3px; font-size: 13px; }
.dash-link .is-open { transform: rotate(180deg); }
.dash-empty { display: flex; flex: 1; align-items: center; justify-content: center; gap: 8px; min-height: 88px; color: var(--km-muted); font-size: 13px; text-align: center; }
.dash-muted { margin: 0; padding: 8px 0; color: var(--km-muted); font-size: 13px; }

.dash-trend__legend { display: flex; flex-wrap: wrap; gap: 4px 18px; padding: 0 16px; color: var(--km-muted); font-size: 12px; }
.dash-trend__legend > span { display: inline-flex; align-items: center; gap: 8px; }
.dash-line { width: 14px; border-top: 2px solid var(--km-chart-1); }
.dash-line--prev { border-top: 2px dashed var(--km-chart-3); }
.dash-trend__synced { color: var(--km-warning); }
.dash-trend__chart { position: relative; flex: 1; min-height: 176px; padding: 4px 14px 10px; }
.dash-trend__chart :deep(.trend) { min-height: 0; }
.dash-skel-fill, .dash-trend__chart .dash-empty { position: absolute; inset: 0; }

.dash-diag { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.dash-diag li { display: flex; align-items: center; gap: 12px; min-height: 52px; padding: 5px 16px; border-top: 1px solid var(--km-line); }
.dash-diag li > svg { flex: none; }
.dash-diag .is-danger { color: var(--km-danger); }
.dash-diag .is-success { color: var(--km-success); }
.dash-diag .is-warning { color: var(--km-warning); }
.dash-diag .is-info { color: var(--km-info); }
.dash-diag__copy { display: flex; flex: 1; flex-direction: column; min-width: 0; }
.dash-diag__copy strong { color: var(--km-text); font-size: 13px; font-weight: 600; line-height: 20px; }
.dash-diag__copy span { overflow: hidden; color: var(--km-muted); font-size: 12px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }

.dash-signals { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px; padding: 12px 16px; border-top: 1px solid var(--km-line); }
.dash-signals h3 { display: flex; align-items: center; gap: 6px; margin: 0 0 4px; color: var(--km-body); font-size: 13px; font-weight: 600; }
.dash-signals__list { display: flex; flex-direction: column; max-height: 360px; overflow-y: auto; }
.dash-signal { display: flex; align-items: flex-start; gap: 8px; padding: 8px 0; border-top: 1px solid var(--km-line); }
.dash-signal:first-child { border-top: 0; }
.dash-signal__dot { flex: none; width: 7px; height: 7px; margin-top: 7px; border-radius: 50%; background: var(--km-muted); }
.dash-signal--error .dash-signal__dot { background: var(--km-danger); }
.dash-signal--warning .dash-signal__dot { background: var(--km-warning); }
.dash-signal--success .dash-signal__dot { background: var(--km-success); }
.dash-signal--info .dash-signal__dot { background: var(--km-info); }
.dash-signal__main { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.dash-signal__main:disabled { cursor: default; }
.dash-signal__main strong { color: var(--km-text); font-size: 13px; font-weight: 600; }
.dash-signal__main span { color: var(--km-muted); font-size: 12px; line-height: 1.5; }
.dash-signal__main:not(:disabled):hover strong { color: var(--km-brand-text); }

.dash-table { border: 0; border-radius: 0; }
.dash-table strong { font-weight: 600; white-space: nowrap; }

.dash-table svg { margin-left: auto; }

.dash-top { display: flex; flex-direction: column; }
.dash-top__item { display: flex; align-items: center; gap: 10px; min-width: 0; min-height: 52px; padding: 6px 16px; border: 0; border-top: 1px solid var(--km-line); background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.dash-top__item:hover { background: var(--km-hover); }
.dash-top__cover { display: grid; flex: none; place-items: center; width: 36px; height: 36px; overflow: hidden; border-radius: var(--km-radius-sm); background: var(--km-raised); color: var(--km-muted); }
.dash-top__cover img { width: 100%; height: 100%; object-fit: cover; }
.dash-top__copy { display: flex; flex: 1; flex-direction: column; min-width: 0; color: var(--km-muted); font-size: 12px; line-height: 18px; }
.dash-top__copy strong { color: var(--km-text); font-size: 13px; font-weight: 600; line-height: 20px; }
.dash-top__copy > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dash-top__num { flex: none; color: var(--km-body); font-size: 13px; }

.dash-more__grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px 32px; }
.dash-more__item { display: flex; flex-direction: column; align-items: stretch; gap: 8px; min-width: 0; }
.dash-more__item > .vg-btn { align-self: flex-start; }
.dash-more__item .dash-panel__head { min-height: 32px; padding: 0; }
.dash-more__item .dash-panel__title { font-size: 14px; }
.dash-more__note { margin: 16px 0 0; }
.dash-recs { display: flex; flex-direction: column; gap: 6px; margin: 0; padding-left: 18px; color: var(--km-body); font-size: 13px; line-height: 1.6; }
.dash-brief .vg-list__sub { white-space: normal; }

@media (max-width: 1360px) {
  .dash-row--three { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dash-row--three > .dash-trend { grid-column: 1 / -1; }
}
@media (max-width: 1000px) {
  .dash-row--two, .dash-signals, .dash-more__grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 760px) {
  .dash-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dash-row--three { grid-template-columns: minmax(0, 1fr); }
}
</style>
