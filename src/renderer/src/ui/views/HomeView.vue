<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import {
  CheckCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  ClipboardList,
  Clock3,
  Database,
  Filter,
  FolderPlus,
  Image as ImageIcon,
  Inbox,
  Layers,
  LayoutGrid,
  LineChart,
  Loader2,
  Scissors,
  Send,
  SendHorizontal,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  TrendingUp,
  UploadCloud,
  Users,
  Wand2,
} from 'lucide-vue-next'
import heroImage from '@/assets/home-hero.webp'
import { thumbnailUrl } from '@/lib/localMedia'
import { ut } from '@/lib/uiText'
import { useAiProducerStore } from '@/stores/aiProducer'
import TrendChart from '../components/home/TrendChart.vue'
import { recallPage, rememberPage, usePageLoader } from '@/lib/pageCache'
import UiSkeleton from '../components/UiSkeleton.vue'
import { useContentHubChanges } from '@/composables/useContentHubChanges'
import { formatKpi, kpiDeltaText, kpiDeltaTone } from '@/lib/overviewFormat'
import { canOpen, isOwner, may } from '@/lib/teamAccess'
import { CONTENT_HUB_AREAS, type ContentHubArea } from '../../../../shared/contentHubChange'
import type { AdsTotals, OverviewKpi, OverviewReport, OverviewSignal, OverviewTrend } from '../../../../shared/overviewReport'

type BriefItem = { kind: string; level: 'ok' | 'warning' | 'error'; title: string; detail: string; route?: string; aiPrompt?: string; count?: number }
type Brief = { headline: string; summary?: string; items: BriefItem[]; createdAt: number }
type Project = { ref: string; line: string; title: string; productName?: string; status: string; stage?: string; progress?: number; readyCount: number; failedCount: number; route: string; previewPath?: string; updatedAt: number }

const { t, locale } = useI18n()
const router = useRouter()
const ai = useAiProducerStore()

/** 成员只请求和显示有权限的块；店主全都有。经营数据还可能因为只看部分店、看不到利润读不了，读不到就不显示 */
const seeCreate = may('create')
const seeBusiness = may('business')
const denied = ref(new Set<'brief' | 'overview'>())
const showBrief = computed(() => seeBusiness && !denied.value.has('brief'))
const showOverview = computed(() => seeBusiness && !denied.value.has('overview'))
const hide = (block: 'brief' | 'overview') => () => { if (!isOwner() && !(block === 'brief' ? brief.value : overview.value)) denied.value = new Set([...denied.value, block]) }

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

// ── KPI strip ────────────────────────────────────────────────────────────────
// One colored tile per headline number, in the order of the design.
const KPI_TILES = [
  { key: 'gmv', tone: 'green', icon: Layers },
  { key: 'creatorGmv', tone: 'green', icon: Users },
  { key: 'roi', tone: 'violet', icon: LineChart },
  { key: 'orders', tone: 'blue', icon: ClipboardList },
  { key: 'produced', tone: 'violet', icon: Clapperboard },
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
const heroTags = computed(() => HERO_TAGS.filter((tag) => canOpen(tag.to)))
/** The amount without its currency; the label names the currency. */
function kpiAmount(kpi: OverviewKpi) {
  return formatKpi({ ...kpi, currency: undefined }, locale.value)
}
/** Short form for the "previous period" note under a KPI ("281.9M"), so it never gets cut off. */
function previousAmount(kpi: OverviewKpi) {
  const value = kpi.previous ?? 0
  if (kpi.format === 'roi') return value.toFixed(2)
  if (value < 10_000) return new Intl.NumberFormat(locale.value, { maximumFractionDigits: 0 }).format(value)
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
const problems = computed(() => overview.value?.problems.slice(0, 2) || [])
/** 风险雷达：红 = 高风险，黄 = 中风险，蓝 = 提示 */
const RADAR_LEVELS = [
  { key: 'error', label: 'ai.home.pulse.levelError' },
  { key: 'warning', label: 'ai.home.pulse.levelWarning' },
  { key: 'info', label: 'ai.home.pulse.levelInfo' },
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
const levelTone = (level: string) => (level === 'error' ? 'danger' : level === 'warning' ? 'warning' : 'info')
const levelLabel = (level: string) => (level === 'error' ? 'ai.home.pulse.levelError' : level === 'warning' ? 'ai.home.pulse.levelWarning' : 'ai.home.pulse.levelInfo')
function openSignal(signal: OverviewSignal) {
  void router.push(signal.route || '/insights')
}

// ── Bottom row ───────────────────────────────────────────────────────────────
// 快捷工具：8 个常用入口排一行，名字跟主菜单一致
const tools = computed(() => [
  { key: 'video', to: '/clone', icon: Clapperboard, label: t('ai.home.toolVideo') },
  { key: 'mix', to: '/production', icon: Scissors, label: t('ai.nav.production') },
  { key: 'scene', to: '/plugins/product-image-materials', icon: ImageIcon, label: t('ai.nav.frameScene') },
  { key: 'launch', to: '/launch?pane=new', icon: UploadCloud, label: t('ai.launch.paneNew') },
  { key: 'research', to: '/product-research', icon: Database, label: t('nav.productResearch') },
  { key: 'assets', to: '/asset-library', icon: Layers, label: t('ai.nav.assets') },
  { key: 'publish', to: '/publish', icon: Send, label: t('ai.nav.publish') },
  { key: 'all', to: '/plugins', icon: LayoutGrid, label: t('ai.tools.title') },
].filter((tool) => canOpen(tool.to)))

// 两张卡各放四行，其余的原地展开
const BRIEF_ROWS = 4
const PROJECT_ROWS = 4
const LEVEL_RANK = { error: 0, warning: 1, ok: 2 }
const briefItems = computed(() => [...(brief.value?.items || [])].sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level]))
/** 「展开其余」「展开全部」都在原地展开 */
const briefOpen = ref(false)
const shownBriefItems = computed(() => (briefOpen.value ? briefItems.value : briefItems.value.slice(0, BRIEF_ROWS)))
const briefTime = computed(() => brief.value ? new Date(brief.value.createdAt).toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit' }) : '')

// A live-photo batch yields one project per photo; show one row per product and status, opening the newest.
const allProjectRows = computed(() => {
  const rows = new Map<string, { project: Project; count: number }>()
  for (const project of projects.value) {
    const key = project.line === 'livephoto' && project.productName ? `${project.line}:${project.productName}:${project.status}` : project.ref
    const row = rows.get(key)
    if (row) row.count += 1
    else rows.set(key, { project, count: 1 })
  }
  return [...rows.values()].map(({ project, count }) => ({
    ...project,
    count,
    title: count > 1 ? project.productName || project.title : project.title,
  }))
})

const PROJECT_TONE: Record<string, string> = { ready: 'success', running: 'info', failed: 'danger' }

const FIRST_PROJECTS = 60
const ALL_PROJECTS = 1000
const projectsOpen = ref(false)
const projectRows = computed(() => (projectsOpen.value ? allProjectRows.value : allProjectRows.value.slice(0, PROJECT_ROWS)))
const hasMoreProjects = computed(() => allProjectRows.value.length > PROJECT_ROWS || projects.value.length >= FIRST_PROJECTS)
function loadProjects() {
  // 展开后要看全部，多读一些；收起时只读最近的
  const key = projectsOpen.value ? 'home:projects:all' : 'home:projects'
  return projectLoader.run(key, () => window.api.contentHub.recentProjects(projectsOpen.value ? ALL_PROJECTS : FIRST_PROJECTS), (recent) => {
    projects.value = recent as Project[]
    projectsReady.value = true
  })
}
function toggleProjects() {
  projectsOpen.value = !projectsOpen.value
  if (projectsOpen.value && projects.value.length >= FIRST_PROJECTS) void loadProjects().catch(() => undefined)
}

async function load(dirty: ReadonlySet<ContentHubArea> = new Set(CONTENT_HUB_AREAS)) {
  // 过了零点，简报还是昨天的：顺手换成今天的
  const briefStale = !brief.value || new Date(brief.value.createdAt).toDateString() !== new Date().toDateString()
  await Promise.allSettled([
    seeBusiness && (dirty.has('brief') || briefStale) ? loadBrief() : undefined,
    seeCreate && dirty.has('content') ? loadRecent() : undefined,
    seeBusiness && dirty.has('overview') ? loadOverview() : undefined,
  ])
}

// The three requests are independent: each panel fills in as soon as its own data is back,
// instead of the quick ones waiting for the (slow) overview.
// 上次看过的内容先显示出来，新的到了再换上。
// Home must render even if the hub is unavailable.
function loadBrief() {
  return briefLoader.run('home:briefs', () => window.api.contentHub.latestBriefs(), (briefs) => {
    brief.value = (briefs as { daily: Brief | null }).daily
    briefReady.value = true
  })
    .catch(hide('brief'))
    .finally(() => { briefReady.value = true })
}
function loadRecent() {
  return loadProjects()
    .catch(() => undefined)
    .finally(() => { projectsReady.value = true })
}
function loadOverview() {
  return overviewLoader.run('content:overview:7', () => window.api.contentHub.overview(7), (report) => {
    overview.value = report as OverviewReport | null
    overviewReady.value = true
  })
    .then(async (fresh) => {
      if (!fresh) return
      // 30 天走势只在切过去时才读；正开着就换成新的，没开着就等下次切过去再读
      if (trendRange.value === 30) await loadTrend30()
      else trend30.value = null
    })
    .catch(hide('overview'))
    .finally(() => { overviewReady.value = true })
}

function briefAction(item: BriefItem) {
  if (item.aiPrompt) void ai.open({ fresh: true, prompt: item.aiPrompt, send: true })
  else if (item.route) void router.push(item.route)
}

function formatTime(value: number) {
  return new Date(value).toLocaleString(locale.value, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

onMounted(() => void load())
useContentHubChanges(['content', 'overview', 'brief'], load)
</script>

<template>
  <main class="vg-scope vg-page home" data-testid="home-view">
    <!-- Banner: copy on the left, product-video illustration in the middle, three shortcuts on the right -->
    <section class="home-hero">
      <div class="home-hero__copy">
        <h1><em>AI</em> {{ t('ai.home.platformTitle') }}</h1>
        <p>{{ t('ai.home.platformSub') }}</p>
        <div class="home-hero__actions">
          <button v-if="isOwner()" type="button" class="home-hero__primary" data-testid="home-quick-generate" @click="ai.open({ fresh: true })">
            <Wand2 :size="18" /> {{ t('ai.home.quickGenerate') }} <ChevronRight :size="16" />
          </button>
          <button v-if="canOpen('/clone')" type="button" class="home-hero__secondary" data-testid="home-new-task" @click="router.push('/clone')">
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
        <button v-for="tag in heroTags" :key="tag.key" type="button" class="home-hero__tag" @click="router.push(tag.to)">
          <CheckCircle2 :size="16" /> {{ t(`ai.home.heroTags.${tag.key}`) }}
        </button>
      </nav>
    </section>

    <!-- KPI strip -->
    <UiSkeleton v-if="showOverview && !overviewReady" variant="kpis" :count="5" />
    <section v-else-if="showOverview && kpiTiles.length" class="home-kpis" :style="{ '--kpi-count': kpiTiles.length }" data-testid="home-pulse">
      <button v-for="tile in kpiTiles" :key="tile.key" type="button" class="home-kpi" :class="[`home-kpi--${tile.tone}`, { 'is-off': !tile.kpi.available }]" @click="router.push(tile.kpi.route)">
        <span class="home-kpi__copy">
          <span class="home-kpi__label"><component :is="tile.icon" :size="20" class="home-kpi__icon" :stroke-width="1.8" /><span>{{ t(`ai.insights.overview.kpi.${tile.key}`) }}<template v-if="tile.kpi.currency"> ({{ tile.kpi.currency }})</template></span></span>
          <strong class="home-kpi__value vg-num" :title="tile.kpi.available ? formatKpi(tile.kpi, locale) : undefined">{{ tile.kpi.available ? kpiAmount(tile.kpi) : '—' }}</strong>
          <span class="home-kpi__foot">
            <template v-if="tile.kpi.available">
              <span v-if="deltaText(tile.kpi)" class="home-kpi__delta vg-num" :class="kpiDeltaTone(tile.kpi) && `home-kpi__delta--${kpiDeltaTone(tile.kpi)}`">{{ deltaArrow(tile.kpi) }} {{ deltaText(tile.kpi) }}</span>
              <span v-if="tile.kpi.warn" class="home-kpi__warn" :title="tile.kpi.warn">⚠ {{ tile.kpi.warn }}</span>
              <span v-else-if="tile.kpi.previous !== null" class="home-kpi__prev vg-num">{{ t('ai.home.pulse.previous', { value: previousAmount(tile.kpi) }) }}</span>
            </template>
            <span v-else class="home-kpi__prev">{{ t('ai.home.kpiNotConnected') }} · {{ t('ai.insights.overview.connect') }}</span>
          </span>
        </span>
      </button>
    </section>

    <!-- 快捷工具：一行 -->
    <nav v-if="tools.length" class="home-tools" :aria-label="t('ai.home.quickTools')">
      <button v-for="tool in tools" :key="tool.key" type="button" class="vg-btn vg-btn--sm" :title="tool.label" @click="router.push(tool.to)"><component :is="tool.icon" :size="16" /><span>{{ tool.label }}</span></button>
    </nav>

    <!-- 今日简报 · 最近任务 -->
    <section v-if="showBrief || seeCreate" class="home-row home-row--work" :class="{ 'is-single': !showBrief || !seeCreate }">
      <div v-if="showBrief" class="home-panel home-brief" :class="{ 'is-open': briefOpen }" data-testid="home-brief">
        <header class="home-panel__head">
          <span class="home-panel__title"><Sparkles :size="16" /> {{ t('ai.home.brief') }}</span>
          <small v-if="briefTime" class="home-panel__sub">{{ t('ai.home.briefUpdated', { time: briefTime }) }}</small>
          <button v-if="briefItems.length > BRIEF_ROWS" type="button" class="home-more" data-testid="home-brief-more" :aria-expanded="briefOpen" @click="briefOpen = !briefOpen">
            {{ briefOpen ? t('ai.home.briefCollapse') : ut('k_lay_core_rest', [briefItems.length - BRIEF_ROWS]) }} <ChevronDown :size="14" :class="{ 'home-flip': briefOpen }" />
          </button>
        </header>
        <UiSkeleton v-if="!briefReady" variant="lines" :count="4" class="home-panel__skel" />
        <ul v-else class="home-list">
          <li v-for="item in shownBriefItems" :key="item.kind + item.title" class="home-item">
            <span class="home-brief__dot" :class="`home-brief__dot--${item.level}`"></span>
            <span class="home-item__copy" :title="readable(item.detail)"><strong>{{ readable(item.title) }}</strong><small v-if="item.detail">{{ readable(item.detail) }}</small></span>
            <button v-if="item.aiPrompt ? isOwner() : item.route && canOpen(item.route)" type="button" class="vg-btn vg-btn--xs" @click="briefAction(item)">{{ item.aiPrompt ? t('ai.home.handToAi') : ut('k_lay_core_handle') }}</button>
          </li>
          <li v-if="!briefItems.length" class="home-none">{{ t('ai.home.briefEmpty') }}</li>
        </ul>
      </div>

      <div v-if="seeCreate" class="home-panel home-continue" :class="{ 'is-open': projectsOpen }">
        <header class="home-panel__head">
          <span class="home-panel__title"><Inbox :size="16" /> {{ t('ai.home.recentTasks') }}</span>
          <button v-if="hasMoreProjects || projectsOpen" type="button" class="home-more" data-testid="home-projects-all" :aria-expanded="projectsOpen" @click="toggleProjects">{{ projectsOpen ? t('ai.home.briefCollapse') : ut('k_lay_core_expand') }} <ChevronDown :size="14" :class="{ 'home-flip': projectsOpen }" /></button>
        </header>
        <UiSkeleton v-if="!projectsReady" variant="list" :count="3" media class="home-panel__skel" />
        <div v-else class="home-list">
          <button v-for="project in projectRows" :key="project.ref" type="button" class="home-item home-item--link" @click="router.push(project.route)">
            <img v-if="project.previewPath" class="home-continue__thumb" :src="thumbnailUrl(project.previewPath, 120)" alt="" loading="lazy" />
            <span v-else class="home-continue__thumb"><Clapperboard :size="16" /></span>
            <span class="home-item__copy">
              <strong>{{ project.title }}</strong>
              <small>{{ t(`ai.line.${project.line}`) }}<template v-if="project.count > 1"> · {{ t('ai.home.projectCount', { count: project.count }) }}</template> · {{ formatTime(project.updatedAt) }}</small>
            </span>
            <span class="km-tag" :class="PROJECT_TONE[project.status]">
              <Loader2 v-if="project.status === 'running'" :size="12" class="vg-spin" />{{ t(`ai.contentStatus.${project.status}`) }}
            </span>
          </button>
          <p v-if="!projectRows.length" class="home-none">{{ t('ai.home.noProjects') }}</p>
        </div>
      </div>
    </section>

    <!-- 走势 · 转化 · 风险 -->
    <section v-if="showOverview" class="home-row home-row--data">
      <div class="home-panel home-trend">
        <header class="home-panel__head">
          <span class="home-panel__title"><TrendingUp :size="16" /> {{ t('ai.home.trend.title') }}</span>
          <div class="home-seg">
            <button v-for="metric in TREND_METRICS" :key="metric" type="button" :class="{ 'is-active': trendMetric === metric }" @click="trendMetric = metric">{{ t(`ai.home.trend.${metric}`) }}</button>
          </div>
          <div class="home-seg home-seg--range">
            <button type="button" :class="{ 'is-active': trendRange === 7 }" @click="trendRange = 7">{{ t('ai.home.trend.range7') }}</button>
            <button type="button" :class="{ 'is-active': trendRange === 30 }" @click="trendRange = 30">{{ t('ai.home.trend.range30') }}</button>
            <button type="button" @click="router.push('/insights')">{{ t('ai.home.trend.custom') }} <ChevronDown :size="13" /></button>
          </div>
        </header>
        <div v-if="trendHasData" class="home-trend__legend">
          <span><i class="home-trend__swatch"></i>{{ t('ai.home.trend.current', { metric: t(`ai.home.trend.${trendMetric}`) }) }}</span>
          <span><i class="home-trend__swatch home-trend__swatch--prev"></i>{{ t('ai.home.trend.previous', { metric: t(`ai.home.trend.${trendMetric}`) }) }}</span>
          <span v-if="trendSyncedTo" class="home-trend__synced"><Clock3 :size="12" /> {{ t('ai.home.trend.syncedTo', { date: trendSyncedTo }) }}</span>
        </div>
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
      </div>

      <div class="home-panel home-funnel">
        <header class="home-panel__head">
          <span class="home-panel__title"><Filter :size="16" /> {{ t('ai.home.funnelTitle') }}</span>
          <small class="home-panel__sub">{{ t('ai.home.pulse.colShare') }}</small>
        </header>
        <UiSkeleton v-if="!overviewReady" variant="funnel" :count="4" />
        <div v-else-if="funnel.length" class="home-funnel__table">
          <button v-for="step in funnelSteps" :key="step.key" type="button" class="home-funnel__row" @click="router.push(step.route)">
            <span class="home-funnel__name"><component :is="step.icon" :size="16" />{{ t(`ai.insights.overview.step.${step.key}`) }}</span>
            <strong class="vg-num">{{ new Intl.NumberFormat(locale).format(step.value) }}</strong>
            <span class="vg-num">{{ formatShare(step.share) }}</span>
          </button>
          <button v-if="funnelOrders" type="button" class="home-funnel__row" :title="t('ai.home.pulse.ordersNote')" @click="router.push(funnelOrders.route)">
            <span class="home-funnel__name"><ShoppingCart :size="16" />{{ t('ai.home.pulse.orders') }}</span>
            <strong class="vg-num">{{ new Intl.NumberFormat(locale).format(funnelOrders.value) }}</strong>
            <span>{{ t('ai.home.pulse.ordersUnit') }}</span>
          </button>
        </div>
      </div>

      <div class="home-panel home-radar">
        <header class="home-panel__head">
          <span class="home-panel__title"><ShieldCheck :size="16" /> {{ t('ai.home.pulse.radar') }}</span>
          <button v-if="overview?.problems.length" type="button" class="home-more" data-testid="home-pulse-all" @click="router.push('/insights')">{{ t('ai.home.pulse.all') }} <ChevronRight :size="14" /></button>
        </header>
        <UiSkeleton v-if="!overviewReady" variant="list" :count="3" />
        <template v-else-if="overview && problems.length">
          <div class="home-radar__sum">
            <div v-for="level in RADAR_LEVELS" :key="level.key" class="home-radar__stat"><strong class="vg-num">{{ radarCounts[level.key] }}</strong><span>{{ t(level.label) }}</span></div>
          </div>
          <button v-for="signal in problems" :key="signal.id" type="button" class="home-radar__item" :title="readable(signal.detail)" @click="openSignal(signal)">
            <span class="km-tag" :class="levelTone(signal.level)">{{ t(levelLabel(signal.level)) }}</span>
            <span class="home-radar__title">{{ readable(signal.title) }}</span>
            <ChevronRight :size="16" class="home-radar__go" />
          </button>
        </template>
        <p v-else-if="overview" class="home-radar__ok"><CheckCircle2 :size="16" /> {{ t('ai.home.pulse.allGood') }}</p>
      </div>
    </section>
  </main>
</template>

<style scoped>
.home {
  --home-line: var(--km-border);
  /* 横幅插画用的品牌色和底色（每个主题里都是亮的） */
  --home-hero-accent: var(--km-chart-1);
  --home-hero-bg: #05191c;
  width: min(1480px, 100%);
  margin: 0 auto;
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
.home-kpis { display: grid; grid-template-columns: repeat(var(--kpi-count, 5), minmax(0, 1fr)); gap: 12px; }
.home-kpi { --tone: var(--km-chart-1); display: flex; min-width: 0; padding: 10px 14px; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); color: var(--km-text); font: inherit; text-align: left; cursor: pointer; transition: border-color var(--km-fast) var(--km-ease); }
.home-kpi:hover { border-color: var(--km-control); }
.home-kpi--violet { --tone: var(--km-chart-3); }
.home-kpi--blue { --tone: var(--km-chart-2); }
.home-kpi__icon { flex: none; color: var(--tone); }
.home-kpi__copy { display: flex; flex: 1; flex-direction: column; min-width: 0; }
.home-kpi__label { display: flex; align-items: center; gap: 10px; overflow: hidden; color: var(--km-muted); font-size: 13px; line-height: 20px; white-space: nowrap; }
.home-kpi__label > span { overflow: hidden; text-overflow: ellipsis; }
.home-kpi__value, .home-kpi__foot { padding-left: 30px; }
.home-kpi__value { overflow: hidden; font-size: 22px; font-weight: var(--km-weight-metric); line-height: 30px; text-overflow: ellipsis; white-space: nowrap; }
.home-kpi__foot { display: flex; align-items: baseline; gap: 8px; min-width: 0; overflow: hidden; color: var(--km-muted); font-size: 12px; white-space: nowrap; }
.home-kpi__delta { font-weight: 500; }
.home-kpi__delta--green { color: var(--km-success); }
.home-kpi__delta--red { color: var(--km-danger); }
.home-kpi__prev, .home-kpi__warn { overflow: hidden; text-overflow: ellipsis; }
.home-kpi__warn { color: var(--km-warning); }
.home-kpi.is-off .home-kpi__value { color: var(--km-muted); }

/* ── 快捷工具 ── */
.home-tools { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 8px; }
.home-tools .vg-btn { min-width: 0; padding: 0 6px; border-color: var(--km-border); background: var(--km-panel); font-weight: 500; }
.home-tools .vg-btn:hover { background: var(--km-hover); }
.home-tools svg { flex: none; color: var(--km-brand-text); }
.home-tools span { overflow: hidden; text-overflow: ellipsis; }

/* ── 卡片 ── */
.home > * { flex-shrink: 0; }
.home-row { display: grid; gap: 12px; align-items: stretch; }
.home-row--work { grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); }
.home-row--work:has(.is-open) { align-items: start; }
.home-row--work.is-single { grid-template-columns: minmax(0, 1fr); }
.home-row--data { grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) minmax(0, 1fr); }
.home-panel { display: flex; flex-direction: column; min-width: 0; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); }
.home-panel__head { display: flex; align-items: center; gap: 12px; min-width: 0; min-height: 44px; padding: 0 16px; }
.home-panel__title { display: inline-flex; align-items: center; gap: 8px; overflow: hidden; color: var(--km-text); font-size: 15px; font-weight: var(--km-weight-title); white-space: nowrap; }
.home-panel__title svg { flex: none; color: var(--km-brand-text); }
.home-panel__sub { margin-left: auto; color: var(--km-muted); font-size: 13px; white-space: nowrap; }
.home-panel__skel { padding: 8px 16px 16px; }
.home-more { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; padding: 0; border: 0; background: none; color: var(--km-brand-text); font: inherit; font-size: 13px; white-space: nowrap; cursor: pointer; }
.home-panel__sub + .home-more { margin-left: 0; }
.home-more:hover { text-decoration: underline; }
.home-flip { transform: rotate(180deg); }
.home-none { margin: 0; padding: 14px 16px; border-top: 1px solid var(--km-line); color: var(--km-muted); font-size: 13px; }

/* 简报、最近任务：同样的行高，两张卡对得齐；展开后在卡片里滚动 */
.home-list { display: flex; flex-direction: column; min-height: 176px; margin: 0; padding: 0; list-style: none; }
.home-panel.is-open .home-list { max-height: 420px; overflow-y: auto; }
.home-item { display: flex; flex-shrink: 0; align-items: center; gap: 10px; width: 100%; height: 44px; padding: 0 16px; border: 0; border-top: 1px solid var(--km-line); background: none; color: var(--km-text); font: inherit; text-align: left; }
.home-item--link { cursor: pointer; }
.home-item--link:hover { background: var(--km-hover); }
.home-item__copy { display: flex; flex: 1; flex-direction: column; min-width: 0; }
.home-item__copy > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.home-item__copy strong { font-size: 13px; font-weight: 600; line-height: 20px; }
.home-item__copy small { color: var(--km-muted); font-size: 12px; line-height: 18px; }
.home-brief.is-open .home-item { height: auto; min-height: 44px; padding-block: 6px; }
.home-brief.is-open .home-item__copy > * { white-space: pre-line; }
.home-brief__dot { width: 7px; height: 7px; flex: none; border-radius: 50%; background: var(--km-success); }
.home-brief__dot--warning { background: var(--km-warning); }
.home-brief__dot--error { background: var(--km-danger); }
.home-continue__thumb { display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; flex-shrink: 0; border-radius: var(--km-radius-sm); background: var(--km-raised); color: var(--km-muted); object-fit: cover; }
.home-item .km-tag { flex-shrink: 0; gap: 4px; }

/* ── Trend ── */
.home-seg { display: inline-flex; flex-shrink: 0; gap: 2px; }
.home-seg button { display: inline-flex; align-items: center; gap: 3px; height: 28px; padding: 0 8px; border: 0; border-radius: var(--km-radius-md); background: none; color: var(--km-body); font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap; }
.home-seg button:hover { background: var(--km-hover); color: var(--km-text); }
.home-seg button.is-active { background: var(--km-selected); color: var(--km-brand-text); font-weight: 600; }
.home-seg:first-of-type { margin-left: auto; }
.home-trend__chart { position: relative; flex: 1; min-height: 126px; margin: 0 10px 6px; }
.home-trend__chart :deep(.trend) { min-height: 0; }
.home-trend__empty { display: flex; align-items: center; justify-content: center; gap: 8px; color: var(--km-muted); font-size: 13px; text-align: center; }
.home-trend__chart .home-trend__empty, .home-trend__chart .home-trend__skel { position: absolute; inset: 0; }
.home-trend__legend { display: flex; flex-wrap: wrap; gap: 2px 18px; padding: 0 16px 2px; color: var(--km-muted); font-size: 12px; }
.home-trend__legend > span { display: inline-flex; align-items: center; gap: 6px; }
.home-trend__swatch { width: 14px; border-top: 2px solid var(--km-chart-1); }
.home-trend__swatch--prev { border-top: 2px dashed var(--km-chart-3); }
.home-trend__legend > .home-trend__synced { margin-left: auto; color: var(--km-warning); }

/* ── Funnel ── */
.home-funnel__table { display: flex; flex: 1; flex-direction: column; }
.home-funnel__row { display: grid; flex: 1; grid-template-columns: minmax(0, 1fr) auto 52px; gap: 10px; align-items: center; min-height: 34px; padding: 0 16px; border: 0; border-top: 1px solid var(--km-line); background: none; color: var(--km-text); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.home-funnel__row:hover { background: var(--km-hover); }
.home-funnel__row > :nth-child(n+2) { text-align: right; }
.home-funnel__row strong { font-weight: 600; }
.home-funnel__row > span:last-child { color: var(--km-muted); }
.home-funnel__name { display: flex; align-items: center; gap: 10px; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.home-funnel__name svg { flex: none; color: var(--km-brand-text); }

/* ── Radar ── */
.home-radar__sum { display: grid; flex: 1; grid-template-columns: repeat(3, minmax(0, 1fr)); align-content: center; padding: 4px 0 10px; }
.home-radar__stat { display: flex; flex-direction: column; align-items: center; }
.home-radar__stat + .home-radar__stat { border-left: 1px solid var(--km-line); }
.home-radar__stat strong { font-size: 20px; font-weight: 600; line-height: 26px; }
.home-radar__stat span { color: var(--km-muted); font-size: 12px; }
.home-radar__item { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 38px; padding: 0 16px; border: 0; border-top: 1px solid var(--km-line); background: none; color: var(--km-text); font: inherit; text-align: left; cursor: pointer; }
.home-radar__item:hover { background: var(--km-hover); }
.home-radar__item .km-tag { flex-shrink: 0; }
.home-radar__title { flex: 1; min-width: 0; overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.home-radar__go { flex: none; color: var(--km-muted); }
.home-radar__ok { display: flex; align-items: center; gap: 8px; margin: 0 16px 16px; padding: 12px; border-radius: var(--km-radius-md); background: var(--km-success-bg); color: var(--km-success); font-size: 13px; }

/* The banner stays dark in every theme, so the mono button is white rather than black. */
html[data-app-theme='mono'] .home-hero__primary { color: #171717; }

/* ── Responsive ── */
@media (max-width: 1360px) {
  .home-row--data { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .home-trend { grid-column: 1 / -1; }
  .home-kpi { padding-inline: 12px; }
  .home-hero__art { right: 170px; width: 36%; }
}
@media (max-width: 1120px) {
  .home-row--work { grid-template-columns: minmax(0, 1fr); }
  .home-tools { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .home-hero__art { display: none; }
}
@media (max-width: 860px) {
  .home-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .home-row--data { grid-template-columns: minmax(0, 1fr); }
  .home-trend .home-panel__head { flex-wrap: wrap; padding-block: 8px; }
  .home-hero { height: auto; padding: 22px 0; }
  .home-hero__tags { display: none; }
}
</style>
