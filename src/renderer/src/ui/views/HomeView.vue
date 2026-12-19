<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  ClipboardList,
  Clock3,
  Database,
  Diamond,
  FolderPlus,
  Image as ImageIcon,
  Inbox,
  Info,
  Layers,
  LayoutGrid,
  LineChart,
  Loader2,
  Music2,
  Scissors,
  Send,
  SendHorizontal,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  UploadCloud,
  Wand2,
  XCircle,
} from 'lucide-vue-next'
import heroImage from '@/assets/home-hero.webp'
import { thumbnailUrl } from '@/lib/localMedia'
import { useAiProducerStore } from '@/stores/aiProducer'
import TrendChart from '../components/home/TrendChart.vue'
import { recallPage, rememberPage, usePageLoader } from '@/lib/pageCache'
import UiSkeleton from '../components/UiSkeleton.vue'
import { formatKpi, kpiDeltaText, kpiDeltaTone } from '@/lib/overviewFormat'
import type { AdsTotals, OverviewKpi, OverviewReport, OverviewSignal, OverviewTrend } from '../../../../shared/overviewReport'

type BriefItem = { kind: string; level: 'ok' | 'warning' | 'error'; title: string; detail: string; route?: string; aiPrompt?: string; count?: number }
type Brief = { headline: string; summary?: string; items: BriefItem[]; createdAt: number }
type Project = { ref: string; line: string; title: string; productName?: string; status: string; stage?: string; progress?: number; readyCount: number; failedCount: number; route: string; previewPath?: string; updatedAt: number }

const { t, locale } = useI18n()
const router = useRouter()
const ai = useAiProducerStore()

const brief = ref<Brief | null>(null)
const projects = ref<Project[]>([])
const overview = ref<OverviewReport | null>(null)
const briefLoader = usePageLoader()
const projectLoader = usePageLoader()
const overviewLoader = usePageLoader()
// Each part shows a skeleton until its first answer arrives; later refreshes keep the old numbers on screen.
const overviewReady = ref(false)
const briefReady = ref(false)
const projectsReady = ref(false)
let unsubscribe: (() => void) | null = null

// ── KPI strip ────────────────────────────────────────────────────────────────
// One colored tile per headline number, in the order of the design.
const KPI_TILES = [
  { key: 'gmv', tone: 'green', icon: Layers },
  { key: 'creatorGmv', tone: 'green', icon: Layers },
  { key: 'roi', tone: 'violet', icon: LineChart },
  { key: 'orders', tone: 'blue', icon: ClipboardList },
  { key: 'produced', tone: 'violet', icon: Music2 },
] as const
// Every tile stays in place (a source that is not connected shows "—"), so the strip keeps the design's five columns.
const kpiTiles = computed(() => {
  const kpis = overview.value?.kpis || []
  return KPI_TILES.flatMap((tile) => {
    const kpi = kpis.find((item) => item.key === tile.key)
    return kpi ? [{ ...tile, kpi }] : []
  })
})
const HERO_TAGS = [
  { key: 'clone', to: '/clone' },
  { key: 'mix', to: '/production/mix' },
  { key: 'publish', to: '/publish' },
] as const
/** The amount without its currency; the label names the currency. */
function kpiAmount(kpi: OverviewKpi) {
  return formatKpi({ ...kpi, currency: undefined }, locale.value)
}
/** Short form for the "previous period" note under a KPI ("281.9M"), so it never gets cut off. */
function compactAmount(value: number) {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value)
}
/** Signals quote internal ids like "「product-card:1733996111234893594」"; they mean nothing to a reader. */
function readable(text: string | undefined) {
  return (text || '').replace(/[「[]\s*product-card:\d+\s*[」\]]\s*/g, '').replace(/^[\s,，·]+/, '')
}
function deltaArrow(kpi: OverviewKpi) {
  return (kpi.change ?? 0) < 0 ? '▼' : '▲'
}
function deltaText(kpi: OverviewKpi) {
  return kpiDeltaText(kpi, t).replace(/^[+-]/, '')
}

// ── Trend chart ──────────────────────────────────────────────────────────────
type TrendMetric = 'gmv' | 'roi' | 'orders' | 'spend'
const TREND_METRICS: TrendMetric[] = ['gmv', 'roi', 'orders', 'spend']
const trendMetric = ref<TrendMetric>('gmv')
const trendRange = ref<7 | 30>(7)
const trend30 = ref<OverviewTrend | null>(null)
const trendLoading = ref(false)

const activeTrend = computed(() => trendRange.value === 30 ? trend30.value : overview.value?.trend ?? null)

function metricValue(totals: AdsTotals, metric: TrendMetric) {
  if (metric === 'gmv') return totals.revenue
  if (metric === 'spend') return totals.spend
  if (metric === 'orders') return totals.orders
  return totals.spend > 0 ? totals.revenue / totals.spend : 0
}
const trendPoints = computed(() => (activeTrend.value?.days || []).map((day) => ({
  label: day.date.slice(5),
  // A day the ad data has not reached yet is a gap, not a real zero.
  current: day.hasCurrent === false ? null : metricValue(day.current, trendMetric.value),
  previous: day.hasPrevious === false ? null : metricValue(day.previous, trendMetric.value),
})))
const trendHasData = computed(() => trendPoints.value.some((point) => (point.current ?? 0) > 0 || (point.previous ?? 0) > 0))
/** "MM-DD" of the newest synced day, when the data stops before the end of the range. */
const trendSyncedTo = computed(() => {
  const trend = activeTrend.value
  const last = trend?.lastDataDate
  const end = trend?.days[trend.days.length - 1]?.date
  return last && end && last < end ? last.slice(5) : ''
})

function formatTrend(value: number) {
  if (trendMetric.value === 'roi') return value.toFixed(2)
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value)
}

watch(trendRange, (range) => {
  if (range === 30 && !trend30.value) void loadTrend30()
})
async function loadTrend30() {
  const last = recallPage<OverviewReport | null>('content:overview:30')
  if (!trend30.value && last?.trend) trend30.value = last.trend
  trendLoading.value = true
  try {
    const report = (await window.api.contentHub.overview(30)) as OverviewReport | null
    rememberPage('content:overview:30', report)
    trend30.value = report?.trend ?? null
  } catch {
    // 读不到就先留着上次的走势
  } finally {
    trendLoading.value = false
  }
}

// ── Funnel and risk radar ────────────────────────────────────────────────────
const FUNNEL_ICONS = { produced: ImageIcon, approved: CheckCircle, published: SendHorizontal, orders: ShoppingCart } as const
/** Each step as a share of the first one (orders can be far above 100%: they count the whole shop). */
const funnel = computed(() => {
  const steps = overview.value?.funnel || []
  const first = steps[0]?.value || 0
  return steps.map((step) => ({
    ...step,
    icon: FUNNEL_ICONS[step.key],
    share: first > 0 ? (step.value / first) * 100 : null,
  }))
})
function formatShare(value: number | null) {
  if (value === null) return '—'
  return `${new Intl.NumberFormat(locale.value, { maximumFractionDigits: value >= 10 ? 0 : 1 }).format(value)}%`
}
/** 订单按整个店铺算，和素材条数不能比，单独放一行，不算占比 */
const funnelSteps = computed(() => funnel.value.filter((step) => step.key !== 'orders'))
const funnelOrders = computed(() => funnel.value.find((step) => step.key === 'orders') || null)
const problems = computed(() => overview.value?.problems.slice(0, 3) || [])
/** 风险雷达：红 = 高风险，黄 = 中风险，蓝 = 提示（语义色见 theme-flat.css） */
const RADAR_LEVELS = [
  { key: 'error', tone: 'red', icon: AlertTriangle, label: 'ai.home.pulse.levelError' },
  { key: 'warning', tone: 'amber', icon: Diamond, label: 'ai.home.pulse.levelWarning' },
  { key: 'info', tone: 'blue', icon: Info, label: 'ai.home.pulse.levelInfo' },
] as const
const radarCounts = computed(() => {
  const counts = { error: 0, warning: 0, info: 0 }
  for (const signal of overview.value?.problems || []) {
    if (signal.level === 'error') counts.error++
    else if (signal.level === 'warning') counts.warning++
    else counts.info++
  }
  return counts
})
const levelTone = (level: string) => (level === 'error' ? 'red' : level === 'warning' ? 'amber' : 'blue')
const levelLabel = (level: string) => (level === 'error' ? 'ai.home.pulse.levelError' : level === 'warning' ? 'ai.home.pulse.levelWarning' : 'ai.home.pulse.levelInfo')
function openSignal(signal: OverviewSignal) {
  void router.push(signal.route || '/insights')
}

// ── Bottom row ───────────────────────────────────────────────────────────────
// 快捷工具按设计稿：8 个常用入口（4×2），名字跟主菜单一致
const tools = computed(() => [
  { key: 'video', to: '/clone', icon: Clapperboard, tone: 'teal', label: t('ai.home.toolVideo') },
  { key: 'mix', to: '/production', icon: Scissors, tone: 'orange', label: t('ai.nav.production') },
  { key: 'scene', to: '/plugins/product-image-materials', icon: ImageIcon, tone: 'blue', label: t('ai.nav.frameScene') },
  { key: 'launch', to: '/launch?pane=new', icon: UploadCloud, tone: 'green', label: t('ai.launch.paneNew') },
  { key: 'research', to: '/product-research', icon: Database, tone: 'violet', label: t('nav.productResearch') },
  { key: 'assets', to: '/asset-library', icon: Layers, tone: 'indigo', label: t('ai.nav.assets') },
  { key: 'publish', to: '/publish', icon: Send, tone: 'sky', label: t('ai.nav.publish') },
  { key: 'all', to: '/plugins', icon: LayoutGrid, tone: 'slate', label: t('ai.tools.title') },
])

// The card has a fixed height: four lines of the brief, the rest is one click away.
const BRIEF_ROWS = 4
const PROJECT_ROWS = 2
const LEVEL_RANK = { error: 0, warning: 1, ok: 2 }
const briefItems = computed(() => [...(brief.value?.items || [])].sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level]))
const shownBriefItems = computed(() => briefItems.value.slice(0, BRIEF_ROWS))
const briefTime = computed(() => brief.value ? new Date(brief.value.createdAt).toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit' }) : '')

// A live-photo batch yields one project per photo; show one row per product and status, opening the newest.
const projectRows = computed(() => {
  const rows = new Map<string, { project: Project; count: number }>()
  for (const project of projects.value) {
    const key = project.line === 'livephoto' && project.productName ? `${project.line}:${project.productName}:${project.status}` : project.ref
    const row = rows.get(key)
    if (row) row.count += 1
    else rows.set(key, { project, count: 1 })
  }
  return [...rows.values()].slice(0, PROJECT_ROWS).map(({ project, count }) => ({
    ...project,
    count,
    title: count > 1 ? project.productName || project.title : project.title,
  }))
})

async function load() {
  // The three requests are independent: each panel fills in as soon as its own data is back,
  // instead of the quick ones waiting for the (slow) overview.
  // 上次看过的内容先显示出来，新的到了再换上。
  const briefTask = briefLoader.run('home:briefs', () => window.api.contentHub.latestBriefs(), (briefs) => {
    brief.value = (briefs as { daily: Brief | null }).daily
    briefReady.value = true
  })
    .catch(() => undefined)
    .finally(() => { briefReady.value = true })
  const projectTask = projectLoader.run('home:projects', () => window.api.contentHub.recentProjects(60), (recent) => {
    projects.value = recent as Project[]
    projectsReady.value = true
  })
    .catch(() => undefined)
    .finally(() => { projectsReady.value = true })
  const overviewTask = overviewLoader.run('content:overview:7', () => window.api.contentHub.overview(7), (report) => {
    overview.value = report as OverviewReport | null
    overviewReady.value = true
  })
    .then(async (fresh) => {
      if (!fresh) return
      // 30 天走势只在切过去时才读；正开着就换成新的，没开着就等下次切过去再读
      if (trendRange.value === 30) await loadTrend30()
      else trend30.value = null
    })
    .catch(() => undefined)
    .finally(() => { overviewReady.value = true })
  // Home must render even if the hub is unavailable.
  await Promise.allSettled([briefTask, projectTask, overviewTask])
}

function briefAction(item: BriefItem) {
  if (item.aiPrompt) void ai.open({ fresh: true, prompt: item.aiPrompt, send: true })
  else if (item.route) void router.push(item.route)
}

function formatTime(value: number) {
  return new Date(value).toLocaleString(locale.value, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

onMounted(() => {
  void load()
  unsubscribe = window.api.contentHub.onChanged(() => void load())
})
onBeforeUnmount(() => unsubscribe?.())
</script>

<template>
  <main class="vg-scope vg-page home" data-testid="home-view">
    <!-- Banner: copy on the left, product-video illustration in the middle, three shortcuts on the right -->
    <section class="home-hero">
      <div class="home-hero__copy">
        <h1><em>AI</em> {{ t('ai.home.platformTitle') }}</h1>
        <p>{{ t('ai.home.platformSub') }}</p>
        <div class="home-hero__actions">
          <button type="button" class="home-hero__primary" data-testid="home-quick-generate" @click="ai.open({ fresh: true })">
            <Wand2 :size="18" /> {{ t('ai.home.quickGenerate') }} <ChevronRight :size="16" />
          </button>
          <button type="button" class="home-hero__secondary" data-testid="home-new-task" @click="router.push('/clone')">
            <FolderPlus :size="16" /> {{ t('ai.home.newTask') }} <ChevronRight :size="15" />
          </button>
        </div>
      </div>
      <div class="home-hero__art" aria-hidden="true">
        <svg class="home-hero__strip" viewBox="0 0 560 170" preserveAspectRatio="none">
          <defs>
            <linearGradient id="home-strip" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stop-color="var(--home-hero-accent)" stop-opacity="0" />
              <stop offset=".45" stop-color="var(--home-hero-accent)" stop-opacity=".5" />
              <stop offset="1" stop-color="var(--home-hero-accent)" stop-opacity=".05" />
            </linearGradient>
          </defs>
          <path d="M0 150 C120 150 180 70 300 78 S470 128 560 40" stroke="url(#home-strip)" stroke-width="26" fill="none" />
          <path d="M0 150 C120 150 180 70 300 78 S470 128 560 40" stroke="var(--home-hero-bg)" stroke-width="14" stroke-dasharray="6 9" fill="none" opacity=".75" />
        </svg>
        <div class="home-hero__card home-hero__card--list"><i></i><i></i><i></i></div>
        <div class="home-hero__card home-hero__card--small"><span class="home-hero__play home-hero__play--sm"></span></div>
        <div class="home-hero__card home-hero__card--main"><span class="home-hero__play"></span></div>
        <div class="home-hero__card home-hero__card--product"><img :src="heroImage" alt="" /></div>
      </div>
      <nav class="home-hero__tags">
        <button v-for="tag in HERO_TAGS" :key="tag.key" type="button" class="home-hero__tag" @click="router.push(tag.to)">
          <CheckCircle2 :size="16" /> {{ t(`ai.home.heroTags.${tag.key}`) }}
        </button>
      </nav>
    </section>

    <!-- KPI strip -->
    <UiSkeleton v-if="!overviewReady" variant="kpis" :count="5" />
    <section v-else-if="kpiTiles.length" class="home-kpis" :style="{ '--kpi-count': kpiTiles.length }" data-testid="home-pulse">
      <button v-for="tile in kpiTiles" :key="tile.key" type="button" class="home-kpi" :class="[`home-kpi--${tile.tone}`, { 'is-off': !tile.kpi.available }]" @click="router.push(tile.kpi.route)">
        <span class="home-kpi__copy">
          <span class="home-kpi__label"><component :is="tile.icon" :size="20" class="home-kpi__icon" :stroke-width="1.8" />{{ t(`ai.insights.overview.kpi.${tile.key}`) }}<template v-if="tile.kpi.currency"> ({{ tile.kpi.currency }})</template></span>
          <strong class="home-kpi__value vg-num" :title="tile.kpi.available ? formatKpi(tile.kpi, locale) : undefined">{{ tile.kpi.available ? kpiAmount(tile.kpi) : '—' }}</strong>
          <span class="home-kpi__foot">
            <template v-if="tile.kpi.available">
              <span v-if="deltaText(tile.kpi)" class="home-kpi__delta vg-num" :class="kpiDeltaTone(tile.kpi) && `home-kpi__delta--${kpiDeltaTone(tile.kpi)}`">{{ deltaArrow(tile.kpi) }} {{ deltaText(tile.kpi) }}</span>
              <span v-if="tile.kpi.warn" class="home-kpi__warn" :title="tile.kpi.warn">⚠ {{ tile.kpi.warn }}</span>
              <span v-else-if="tile.key === 'gmv' && tile.kpi.previous !== null" class="home-kpi__prev vg-num">{{ t('ai.home.previousShort', { value: compactAmount(tile.kpi.previous) }) }}</span>
            </template>
            <span v-else class="home-kpi__prev">{{ t('ai.home.kpiNotConnected') }} · {{ t('ai.insights.overview.connect') }}</span>
          </span>
        </span>
      </button>
    </section>

    <!-- Trend · funnel · radar -->
    <section class="home-row home-row--data">
      <div class="home-panel home-trend">
        <header class="home-panel__head">
          <span class="home-panel__title"><Sparkles :size="18" /> {{ t('ai.home.trend.title') }}</span>
          <div class="home-seg">
            <button v-for="metric in TREND_METRICS" :key="metric" type="button" :class="{ 'is-active': trendMetric === metric }" @click="trendMetric = metric">{{ t(`ai.home.trend.${metric}`) }}</button>
          </div>
          <div class="home-seg home-seg--range">
            <button type="button" :class="{ 'is-active': trendRange === 7 }" @click="trendRange = 7">{{ t('ai.home.trend.range7') }}</button>
            <button type="button" :class="{ 'is-active': trendRange === 30 }" @click="trendRange = 30">{{ t('ai.home.trend.range30') }}</button>
            <button type="button" @click="router.push('/insights')">{{ t('ai.home.trend.custom') }} <ChevronDown :size="13" /></button>
          </div>
        </header>
        <div class="home-trend__chart">
          <UiSkeleton v-if="!overviewReady || (trendLoading && !trendHasData)" variant="chart" class="home-trend__skel" />
          <TrendChart
            v-else-if="trendHasData"
            :points="trendPoints"
            :format="formatTrend"
            :current-label="t('ai.home.trend.current', { metric: t(`ai.home.trend.${trendMetric}`) })"
            :previous-label="t('ai.home.trend.previous', { metric: t(`ai.home.trend.${trendMetric}`) })"
            :no-data-label="t('ai.home.trend.noData')"
          />
          <div v-else class="home-trend__empty">
            <LineChart :size="22" /> {{ t('ai.home.trend.empty') }}
          </div>
        </div>
        <footer v-if="trendHasData" class="home-trend__legend">
          <span><i class="home-trend__swatch"></i>{{ t('ai.home.trend.current', { metric: t(`ai.home.trend.${trendMetric}`) }) }}</span>
          <span><i class="home-trend__swatch home-trend__swatch--prev"></i>{{ t('ai.home.trend.previous', { metric: t(`ai.home.trend.${trendMetric}`) }) }}</span>
          <span v-if="trendSyncedTo" class="home-trend__synced"><Clock3 :size="12" /> {{ t('ai.home.trend.syncedTo', { date: trendSyncedTo }) }}</span>
        </footer>
      </div>

      <div class="home-panel home-funnel">
        <header class="home-panel__head">
          <span class="home-panel__title"><Sparkles :size="18" /> {{ t('ai.home.funnelTitle') }}</span>
        </header>
        <UiSkeleton v-if="!overviewReady" variant="funnel" :count="4" />
        <div v-else-if="funnel.length" class="home-funnel__table">
          <div class="home-funnel__row is-head"><span>{{ t('ai.home.pulse.colStep') }}</span><span>{{ t('ai.home.pulse.colCount') }}</span><span>{{ t('ai.home.pulse.colShare') }}</span></div>
          <button v-for="step in funnelSteps" :key="step.key" type="button" class="home-funnel__row" @click="router.push(step.route)">
            <span class="home-funnel__name"><component :is="step.icon" :size="18" />{{ t(`ai.insights.overview.step.${step.key}`) }}</span>
            <strong class="vg-num">{{ new Intl.NumberFormat(locale).format(step.value) }}</strong>
            <span class="vg-num">{{ formatShare(step.share) }}</span>
          </button>
          <button v-if="funnelOrders" type="button" class="home-funnel__orders" :title="t('ai.home.pulse.ordersNote')" @click="router.push(funnelOrders.route)">
            <span class="home-funnel__name"><ShoppingCart :size="18" />{{ t('ai.home.pulse.orders') }}</span>
            <strong class="vg-num">{{ new Intl.NumberFormat(locale).format(funnelOrders.value) }}<small v-if="t('ai.home.pulse.ordersUnit')"> {{ t('ai.home.pulse.ordersUnit') }}</small></strong>
          </button>
        </div>
      </div>

      <div class="home-panel home-radar">
        <header class="home-panel__head">
          <span class="home-panel__title"><ShieldCheck :size="18" /> {{ t('ai.home.pulse.radar') }}<small v-if="overview?.problems.length" class="home-radar__total vg-num">（{{ overview.problems.length }}）</small></span>
          <button v-if="overview?.problems.length" type="button" class="home-radar__all" data-testid="home-pulse-all" @click="router.push('/insights')">{{ t('ai.home.pulse.all') }} <ChevronRight :size="14" /></button>
        </header>
        <UiSkeleton v-if="!overviewReady" variant="list" :count="3" />
        <template v-else-if="overview && problems.length">
          <div class="home-radar__sum">
            <div v-for="level in RADAR_LEVELS" :key="level.key" class="home-radar__stat"><strong class="vg-num">{{ radarCounts[level.key] }}</strong><span><component :is="level.icon" :size="16" :class="`is-${level.tone}`" />{{ t(level.label) }}</span></div>
          </div>
          <div class="home-radar__list">
            <button v-for="signal in problems" :key="signal.id" type="button" class="home-radar__item" :title="readable(signal.detail)" @click="openSignal(signal)">
              <span class="vg-tag" :class="`vg-tag--${levelTone(signal.level)}`">{{ t(levelLabel(signal.level)) }}</span>
              <span class="home-radar__title">{{ readable(signal.title) }}</span>
              <ChevronRight :size="16" class="home-radar__go" />
            </button>
          </div>
        </template>
        <p v-else-if="overview" class="home-radar__ok"><CheckCircle2 :size="16" /> {{ t('ai.home.pulse.allGood') }}</p>
      </div>
    </section>

    <!-- Brief · quick tools · recent tasks -->
    <section class="home-row home-row--lower">
      <div class="home-panel home-brief" data-testid="home-brief">
        <header class="home-panel__head">
          <span class="home-panel__title"><Sparkles :size="18" /> {{ t('ai.home.brief') }}</span>
          <small v-if="briefTime" class="home-panel__sub">{{ t('ai.home.briefUpdated', { time: briefTime }) }}</small>
        </header>
        <UiSkeleton v-if="!briefReady" variant="lines" :count="4" />
        <ul v-else class="home-brief__list">
          <li v-for="item in shownBriefItems" :key="item.kind + item.title">
            <button type="button" class="home-brief__item" :class="`home-brief__item--${item.level}`" :title="readable(item.detail)" @click="briefAction(item)">{{ readable(item.title) }}</button>
          </li>
          <li v-if="!briefItems.length" class="home-brief__none">{{ t('ai.home.briefEmpty') }}</li>
        </ul>
        <button type="button" class="home-brief__more" data-testid="home-brief-more" @click="router.push('/ai-manager')">
          {{ t('ai.home.briefFull') }} <ArrowRight :size="15" />
        </button>
      </div>

      <div class="home-panel home-quick">
        <header class="home-panel__head">
          <span class="home-panel__title"><LayoutGrid :size="18" /> {{ t('ai.home.quickTools') }}</span>
        </header>
        <div class="home-quick__grid">
          <button v-for="tool in tools" :key="tool.key" type="button" class="home-quick__tool" :class="`home-quick__tool--${tool.tone}`" @click="router.push(tool.to)">
            <component :is="tool.icon" :size="26" />
            <span>{{ tool.label }}</span>
          </button>
        </div>
      </div>

      <div class="home-panel home-continue">
        <header class="home-panel__head">
          <span class="home-panel__title"><Inbox :size="18" /> {{ t('ai.home.recentTasks') }}</span>
          <button type="button" class="home-continue__all" @click="router.push('/production/tasks')">{{ t('ai.home.viewAll') }} <ChevronRight :size="13" /></button>
        </header>
        <UiSkeleton v-if="!projectsReady" variant="list" :count="2" media />
        <div v-else class="home-continue__list">
          <button v-for="project in projectRows" :key="project.ref" type="button" class="home-continue__item" @click="router.push(project.route)">
            <img v-if="project.previewPath" class="home-continue__thumb" :src="thumbnailUrl(project.previewPath, 120)" alt="" loading="lazy" />
            <span v-else class="home-continue__thumb"><Clapperboard :size="18" /></span>
            <span class="home-continue__copy">
              <strong>{{ project.title }}</strong>
              <small>{{ t(`ai.line.${project.line}`) }}<template v-if="project.count > 1"> · {{ t('ai.home.projectCount', { count: project.count }) }}</template> · {{ formatTime(project.updatedAt) }}</small>
            </span>
            <span class="home-continue__status" :class="`home-continue__status--${project.status}`">
              <CheckCircle2 v-if="project.status === 'ready'" :size="13" />
              <Loader2 v-else-if="project.status === 'running'" :size="13" class="vg-spin" />
              <XCircle v-else-if="project.status === 'failed'" :size="13" />
              {{ t(`ai.contentStatus.${project.status}`) }}
            </span>
          </button>
          <p v-if="!projectRows.length" class="home-brief__none">{{ t('ai.home.noProjects') }}</p>
        </div>
        <button type="button" class="home-continue__new" @click="router.push('/clone')">
          <FolderPlus :size="16" /> {{ t('ai.home.newTask') }}
        </button>
      </div>
    </section>
  </main>
</template>

<style scoped>
.home {
  /* 首页配色全部取 KLIPMILL 设计变量（km-tokens.css） */
  --home-violet: var(--km-chart-3);
  --home-teal: var(--km-chart-1);
  --home-green: var(--km-success);
  --home-blue: var(--km-chart-2);
  --home-sky: var(--km-info);
  --home-indigo: var(--km-chart-3);
  --home-orange: var(--km-chart-4);
  --home-pink: var(--km-ai);
  --home-slate: var(--km-chart-5);
  --home-line: var(--km-border);
  /* Text on an accent fill, and the accent used in the banner art (bright in every theme). */
  --home-on-accent: var(--theme-on-accent-bright);
  --home-hero-accent: var(--km-chart-1);
  --home-hero-bg: #05191c;
  --home-cta: var(--km-brand);
  /* KPI tiles: saturated with white text on dark, pale tint with dark text on the light themes (see themes.css). */
  --home-tile-strong: calc(42% * var(--tile-scale, 1));
  --home-tile-weak: calc(14% * var(--tile-scale, 1));
  --home-tile-glow: calc(55% * var(--tile-scale, 1));
  --home-tile-text: var(--tile-ink, #fff);
  --home-tile-muted: color-mix(in srgb, var(--tile-ink, #fff) 78%, transparent);
  --home-tile-up: var(--tile-up, #6ee7b7);
  --home-tile-down: var(--tile-down, #fca5a5);
  width: min(1480px, 100%);
  margin: 0 auto;
  gap: 14px;
}

/* ── Banner ── */
.home-hero {
  position: relative;
  display: flex;
  align-items: center;
  height: 168px;
  overflow: hidden;
  border: 1px solid var(--home-line);
  border-radius: 16px;
  background:
    radial-gradient(40% 90% at 62% 50%, color-mix(in srgb, var(--home-hero-accent) 20%, transparent), transparent 70%),
    radial-gradient(60% 140% at 0% 0%, color-mix(in srgb, var(--home-hero-accent) 14%, transparent), transparent 60%),
    linear-gradient(90deg, var(--home-hero-bg), color-mix(in srgb, var(--home-hero-bg) 70%, #0a3a34));
}
.home-hero__copy { position: relative; z-index: 2; display: flex; flex-direction: column; gap: 8px; padding: 0 34px; flex-shrink: 0; }
.home-hero h1 { margin: 0; font-size: clamp(24px, 2.3vw, 34px); font-weight: 900; font-style: italic; letter-spacing: .02em; line-height: 1.15; color: #f2fbf9; }
.home-hero h1 em { background: linear-gradient(100deg, var(--km-chart-1), var(--km-chart-1) 55%, var(--km-info)); -webkit-background-clip: text; background-clip: text; color: transparent; }
.home-hero p { margin: 0; font-size: 18px; letter-spacing: .06em; color: color-mix(in srgb, #f2fbf9 82%, transparent); }
.home-hero__actions { display: flex; flex-wrap: wrap; gap: 20px; margin-top: 10px; }
.home-hero__primary, .home-hero__secondary { display: inline-flex; align-items: center; justify-content: center; gap: 10px; height: 44px; padding: 0 22px; border-radius: 999px; font: inherit; font-size: 16px; font-weight: 700; cursor: pointer; transition: transform .15s, box-shadow .15s, background .15s; }
.home-hero__primary { min-width: 220px; border: 0; background: var(--km-brand); color: var(--km-ink); box-shadow: none; }
.home-hero__primary:hover { background: var(--km-brand-hover); }
.home-hero__secondary { min-width: 186px; border: 1px solid rgba(242, 251, 249, .35); background: rgba(242, 251, 249, .04); color: #f2fbf9; }
.home-hero__secondary:hover { border-color: var(--home-hero-accent); background: color-mix(in srgb, var(--home-hero-accent) 12%, transparent); }

/* Illustration: tilted glass video cards over a film strip, with the product photo on the front card. */
.home-hero__art { position: absolute; inset: 0 190px 0 auto; width: min(560px, 42%); perspective: 900px; pointer-events: none; }
.home-hero__strip { position: absolute; inset: 0; width: 100%; height: 100%; }
.home-hero__card {
  position: absolute;
  border: 1px solid color-mix(in srgb, var(--home-hero-accent) 55%, transparent);
  border-radius: 12px;
  background: linear-gradient(145deg, color-mix(in srgb, var(--home-hero-accent) 34%, rgba(10, 40, 38, .7)), rgba(6, 28, 30, .55));
  box-shadow: 0 18px 40px rgba(0, 0, 0, .4), inset 0 1px 0 rgba(255, 255, 255, .35), 0 0 24px color-mix(in srgb, var(--home-hero-accent) 30%, transparent);
  backdrop-filter: blur(6px);
  transform: rotateY(-22deg) rotateX(10deg) rotateZ(-6deg);
}
.home-hero__card--list { left: 2%; top: 30%; width: 22%; height: 46%; display: flex; flex-direction: column; justify-content: center; gap: 9px; padding: 0 14px; opacity: .85; }
.home-hero__card--list i { display: block; height: 5px; border-radius: 3px; background: rgba(242, 251, 249, .7); }
.home-hero__card--list i:nth-child(2) { width: 70%; }
.home-hero__card--list i:nth-child(3) { width: 50%; }
.home-hero__card--small { left: 18%; top: 46%; width: 20%; height: 40%; display: grid; place-items: center; opacity: .9; }
.home-hero__card--main { left: 34%; top: 9%; width: 34%; height: 76%; display: grid; place-items: center; border-width: 2px; }
.home-hero__card--product { left: 68%; top: 18%; width: 22%; height: 68%; overflow: hidden; padding: 0; }
.home-hero__card--product img { width: 100%; height: 100%; object-fit: cover; object-position: 80% 40%; }
.home-hero__play { width: 0; height: 0; margin-left: 8px; border-top: 22px solid transparent; border-bottom: 22px solid transparent; border-left: 34px solid #f2fbf9; filter: drop-shadow(0 0 10px color-mix(in srgb, var(--home-hero-accent) 70%, transparent)); }
.home-hero__play--sm { margin-left: 4px; border-top-width: 11px; border-bottom-width: 11px; border-left-width: 17px; }

/* Three shortcuts on the right edge. */
.home-hero__tags { position: absolute; right: 28px; top: 50%; z-index: 2; display: flex; flex-direction: column; gap: 10px; transform: translateY(-50%); }
.home-hero__tag { display: inline-flex; align-items: center; gap: 8px; height: 34px; padding: 0 18px 0 12px; border: 1px solid color-mix(in srgb, var(--home-hero-accent) 55%, transparent); border-radius: 999px; background: rgba(4, 18, 22, .55); color: #f2fbf9; font: inherit; font-size: 14px; font-weight: 700; cursor: pointer; transition: border-color .15s, background .15s; }
.home-hero__tag svg { color: var(--home-hero-accent); }
.home-hero__tag:hover { border-color: var(--home-hero-accent); background: color-mix(in srgb, var(--home-hero-accent) 14%, rgba(4, 18, 22, .55)); }

/* ── KPI strip ── */
.home-kpis { display: grid; grid-template-columns: repeat(var(--kpi-count, 5), minmax(0, 1fr)); gap: 16px; }
/* 统计卡：全系统统一规范（变量见 design-system/theme-flat.css 的 --stat-*） */
.home-kpi {
  --tone: var(--stat-c-green);
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 18px 20px;
  border: 1px solid var(--stat-border);
  border-radius: 12px;
  background: var(--stat-bg);
  box-shadow: var(--stat-shadow);
  color: var(--stat-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color .16s;
}
.home-kpi:hover { border-color: var(--stat-border-hover); }
.home-kpi--green { --tone: var(--stat-c-green); }
.home-kpi--violet { --tone: var(--stat-c-violet); }
.home-kpi--blue { --tone: var(--stat-c-blue); }
.home-kpi--amber { --tone: var(--stat-c-amber); }
.home-kpi__icon { flex: none; color: var(--tone); }
.home-kpi__copy { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.home-kpi__label { display: flex; align-items: center; gap: 10px; font-size: 14px; font-weight: 500; color: var(--stat-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.home-kpi__value { font-size: clamp(24px, 2vw, 32px); font-weight: 650; letter-spacing: -.01em; line-height: 1.2; color: var(--stat-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.home-kpi__foot { display: flex; align-items: baseline; gap: 8px; min-width: 0; overflow: hidden; font-size: 13px; white-space: nowrap; color: var(--stat-muted); }
.home-kpi__delta { font-weight: 650; color: var(--stat-muted); }
.home-kpi__delta--green { color: var(--stat-up); }
.home-kpi__delta--red { color: var(--stat-down); }
.home-kpi__prev { overflow: hidden; text-overflow: ellipsis; color: var(--stat-muted); }
.home-kpi__warn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--stat-warn); font-weight: 500; }
.home-kpi.is-off .home-kpi__value { opacity: .6; }

/* ── Shared panel ── */
.home > * { flex-shrink: 0; }
.home-row { display: grid; grid-template-rows: minmax(0, 1fr); gap: 14px; align-items: stretch; }
.home-row--data { grid-template-columns: minmax(0, 2.15fr) minmax(0, 1.12fr) minmax(0, 1.18fr); height: 286px; }
.home-row--lower { grid-template-columns: minmax(0, 1fr) minmax(0, 1.04fr) minmax(0, 1fr); height: 252px; }
.home-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  min-height: 0;
  padding: 16px 20px;
  overflow: hidden;
  border: 1px solid var(--km-border);
  border-radius: var(--km-radius-lg);
  background: var(--km-panel);
}
.home-panel__head { display: flex; align-items: center; gap: 12px; min-width: 0; flex-shrink: 0; }
.home-panel__title { display: inline-flex; align-items: center; gap: 8px; font-size: var(--km-size-title); font-weight: var(--km-weight-title); color: var(--km-text); white-space: nowrap; }
.home-panel__title svg { color: var(--km-brand-text); }
.home-panel__sub { margin-left: auto; font-size: var(--km-size-caption); color: var(--km-muted); white-space: nowrap; }
.home-link { display: inline-flex; align-items: center; gap: 4px; align-self: flex-start; margin-top: auto; padding: 0; border: 0; background: none; color: var(--km-brand-text); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
.home-link:hover { text-decoration: underline; }

/* ── Trend ── */
.home-seg { display: inline-flex; padding: 3px; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: transparent; }
.home-seg button { display: inline-flex; align-items: center; gap: 3px; height: 26px; padding: 0 14px; border: 0; border-radius: 999px; background: transparent; color: var(--theme-text); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.home-seg button:hover { color: var(--km-text); background: var(--km-hover); }
/* 分段切换：选中浅绿底 + 品牌绿字（规范 05） */
.home-seg button.is-active { background: var(--km-selected); color: var(--km-brand-text); font-weight: 600; }
.home-seg--range { margin-left: auto; border-color: transparent; background: transparent; }
.home-seg--range button.is-active { background: var(--km-selected); color: var(--km-brand-text); }
.home-trend__chart { position: relative; flex: 1; min-height: 0; }
.home-trend__empty { display: flex; flex: 1; align-items: center; justify-content: center; gap: 8px; min-height: 80px; color: var(--theme-text-muted); font-size: 13px; text-align: center; }
.home-trend__chart .home-trend__empty, .home-trend__chart .home-trend__skel { position: absolute; inset: 0; }
.home-trend__legend { display: flex; justify-content: center; gap: 28px; flex-shrink: 0; font-size: 13px; color: var(--theme-text-secondary); }
.home-trend__swatch { display: inline-block; width: 8px; height: 8px; margin-right: 6px; border-radius: 50%; background: var(--vg-accent); }
.home-trend__swatch--prev { width: 18px; height: 0; border-radius: 0; border-top: 1.5px dashed var(--vg-violet); background: none; vertical-align: middle; }
.home-trend__synced { display: inline-flex; align-items: center; gap: 5px; color: var(--km-warning); }

/* ── Funnel ── */
/* 内容转化：列表（订单单独一行，不算占比） */
.home-funnel__table { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.home-funnel__row { display: grid; grid-template-columns: minmax(0, 1fr) 72px 84px; align-items: center; gap: 8px; min-height: 40px; padding: 0 4px; border: 0; border-bottom: 1px solid var(--theme-divider); background: none; color: var(--theme-text); font: inherit; text-align: left; cursor: pointer; }
.home-funnel__row.is-head { min-height: 30px; font-size: 13px; color: var(--stat-muted); cursor: default; }
.home-funnel__row:not(.is-head):hover { background: color-mix(in srgb, var(--theme-text) 4%, transparent); }
.home-funnel__row > :nth-child(n+2) { text-align: right; font-variant-numeric: tabular-nums; }
.home-funnel__row strong { font-size: 16px; font-weight: 650; }
.home-funnel__row > span:last-child { font-size: 14px; color: var(--theme-text-secondary); }
.home-funnel__name { display: flex; align-items: center; gap: 10px; min-width: 0; font-size: 14px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.home-funnel__name svg { flex: none; color: var(--km-brand-text); }
.home-funnel__orders { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: auto; padding: 10px 4px 0; border: 0; background: none; color: var(--theme-text); font: inherit; cursor: pointer; }
.home-funnel__orders strong { font-size: 24px; font-weight: 650; font-variant-numeric: tabular-nums; }
.home-funnel__orders small { font-size: 14px; font-weight: 500; color: var(--theme-text-secondary); }
.home-funnel__orders .home-funnel__name svg { color: var(--theme-text-secondary); }

/* ── Radar ── */
/* 风险雷达：白色数字 + 彩色小图标 + 细分割线；每条只用一个小标签表示轻重 */
.home-radar__total { margin-left: 2px; font-size: 16px; font-weight: 500; color: var(--theme-text-secondary); }
.home-radar__all { display: inline-flex; align-items: center; gap: 2px; margin-left: auto; padding: 0; border: 0; background: none; color: var(--km-brand-text); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
.home-radar__sum { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); padding-bottom: 10px; border-bottom: 1px solid var(--theme-divider); }
.home-radar__stat { display: flex; flex-direction: column; align-items: center; gap: 2px; }
.home-radar__stat + .home-radar__stat { border-left: 1px solid var(--theme-divider); }
.home-radar__stat strong { font-size: 24px; font-weight: 650; line-height: 1.2; color: var(--theme-text); }
.home-radar__stat span { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--theme-text-secondary); }
.home-radar__stat .is-red { color: var(--sem-red); }
.home-radar__stat .is-amber { color: var(--sem-amber); }
.home-radar__stat .is-blue { color: var(--sem-blue); }
.home-radar__list { display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
.home-radar__item { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 38px; padding: 0 2px; border: 0; border-bottom: 1px solid var(--theme-divider); background: none; color: var(--theme-text); font: inherit; text-align: left; cursor: pointer; }
.home-radar__item:last-child { border-bottom: 0; }
.home-radar__item:hover .home-radar__title { color: var(--km-brand-text); }
.home-radar__title { flex: 1; min-width: 0; font-size: 14px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.home-radar__go { flex: none; color: var(--theme-text-muted); }
.home-radar__ok { display: flex; align-items: center; gap: 8px; margin: 0; padding: 12px; border-radius: 8px; background: var(--sem-green-bg); color: var(--sem-green); font-size: 13px; }

/* ── Brief ── */
.home-brief__list { display: flex; flex-direction: column; gap: 6px; margin: 4px 0 0; padding: 0; list-style: none; min-height: 0; }
.home-brief__item { position: relative; display: block; width: 100%; padding: 4px 0 4px 20px; border: 0; background: none; color: var(--theme-text); font: inherit; font-size: 14px; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
.home-brief__item::before { content: ''; position: absolute; left: 2px; top: 50%; width: 6px; height: 6px; border-radius: 50%; background: var(--km-muted); transform: translateY(-50%); }
.home-brief__item--error::before { background: var(--km-danger); }
.home-brief__item--warning::before { background: var(--km-warning); }
.home-brief__item:hover { color: var(--km-brand-text); }
.home-brief__none { margin: 8px 0; color: var(--theme-text-muted); font-size: 13px; }
.home-brief__more { position: relative; z-index: 1; display: inline-flex; align-items: center; gap: 8px; align-self: flex-start; margin-top: auto; height: var(--km-control-md); padding: 0 14px; border: 1px solid var(--km-control); border-radius: var(--km-radius-md); background: transparent; color: var(--km-text); font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
.home-brief__more:hover { background: var(--km-hover); }

/* ── Quick tools ── */
.home-quick__grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-template-rows: repeat(2, 1fr); gap: 12px; flex: 1; min-height: 0; }
.home-quick__tool {
  --tone: var(--home-teal);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-width: 0;
  min-height: 0;
  padding: 6px 4px;
  border: 1px solid var(--km-border);
  border-radius: var(--km-radius-md);
  background: var(--km-raised);
  color: var(--km-text);
  font: inherit;
  cursor: pointer;
  transition: border-color var(--km-fast) var(--km-ease), background var(--km-fast) var(--km-ease);
}
.home-quick__tool svg { color: var(--tone); }
.home-quick__tool:hover { border-color: var(--km-control); background: var(--km-hover); }
.home-quick__tool span { max-width: 100%; overflow: hidden; font-size: 13px; font-weight: 500; white-space: nowrap; text-overflow: ellipsis; }
.home-quick__tool--teal { --tone: var(--km-chart-1); }
.home-quick__tool--orange { --tone: var(--km-chart-4); }
.home-quick__tool--blue { --tone: var(--km-chart-2); }
.home-quick__tool--green { --tone: var(--km-success); }
.home-quick__tool--violet { --tone: var(--km-chart-3); }
.home-quick__tool--indigo { --tone: var(--km-chart-3); }
.home-quick__tool--sky { --tone: var(--km-info); }
.home-quick__tool--slate { --tone: var(--km-muted); }

/* ── Recent tasks ── */
.home-continue__all { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; padding: 0; border: 0; background: none; color: var(--theme-text-secondary); font: inherit; font-size: 13px; cursor: pointer; }
.home-continue__all:hover { color: var(--km-brand-text); }
.home-continue__list { display: flex; flex-direction: column; gap: 8px; min-height: 0; }
.home-continue__item { display: flex; align-items: center; gap: 14px; width: 100%; height: 56px; padding: 4px 8px 4px 4px; border: 1px solid transparent; border-radius: 8px; background: color-mix(in srgb, var(--theme-text) 4%, transparent); color: var(--theme-text); font: inherit; text-align: left; cursor: pointer; }
.home-continue__item:hover { border-color: var(--km-control); }
.home-continue__thumb { display: inline-flex; align-items: center; justify-content: center; width: 48px; height: 48px; flex-shrink: 0; border-radius: 8px; object-fit: cover; background: color-mix(in srgb, var(--theme-text) 8%, transparent); color: var(--theme-text-muted); }
.home-continue__copy { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0; }
.home-continue__copy strong { font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.home-continue__copy small { font-size: 13px; color: var(--theme-text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* 任务状态：标准状态标签（高 22、圆角 6、淡底彩字） */
.home-continue__status { display: inline-flex; align-items: center; gap: 5px; flex-shrink: 0; height: 22px; padding: 0 8px; border: 0; border-radius: var(--km-radius-sm); background: var(--km-neutral-bg); color: var(--km-neutral); font-size: 12px; font-weight: 500; }
.home-continue__status--ready { background: var(--km-success-bg); color: var(--km-success); }
.home-continue__status--running { background: var(--km-info-bg); color: var(--km-info); }
.home-continue__status--failed { background: var(--km-danger-bg); color: var(--km-danger); }
.home-continue__new { display: flex; align-items: center; justify-content: center; gap: 8px; flex-shrink: 0; height: var(--km-control-lg); margin-top: auto; border: 1px solid var(--km-control); border-radius: var(--km-radius-md); background: transparent; color: var(--km-text); font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; }
.home-continue__new:hover { background: var(--km-hover); }

/* ── Light themes ── */
html[data-app-theme='light-teal'] .home,
html[data-app-theme='mono'] .home {
  --home-tile-muted: var(--theme-text-secondary);
  --home-spark: var(--tone);
}
/* The banner stays dark in every theme, so the mono button is white rather than black. */
html[data-app-theme='mono'] .home { --home-cta: #ffffff; }
html[data-app-theme='mono'] .home-hero__primary { color: #171717; }
html[data-app-theme='light-teal'] .home-quick__tool svg,
html[data-app-theme='mono'] .home-quick__tool svg { filter: none; }

/* ── Responsive ── */
@media (max-width: 1600px) {
  .home-trend .home-panel__head { gap: 8px; }
  .home-seg button { padding: 0 9px; }
  .home-panel__title { font-size: 16px; }
}
@media (max-width: 1360px) {
  .home-kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .home-row--data { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: auto; height: auto; }
  .home-trend { grid-column: 1 / -1; height: 286px; }
  .home-hero__art { right: 170px; width: 36%; }
}
@media (max-width: 1120px) {
  .home-row--lower { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: auto; height: auto; }
  .home-row--lower > .home-panel { height: 252px; }
  .home-continue { grid-column: 1 / -1; }
  .home-hero__art { display: none; }
}
@media (max-width: 860px) {
  .home-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .home-row--data, .home-row--lower { grid-template-columns: minmax(0, 1fr); }
  .home-hero { height: auto; padding: 22px 0; }
  .home-hero__tags { display: none; }
}
</style>
