<script setup lang="ts">
import { askConfirm, askText } from "@/lib/askUser";
import { ut } from "@/lib/uiText";
import { vNeed } from "@/lib/teamNeed";
import { isOwner, can } from "@/lib/teamAccess";
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  provide,
  ref,
  shallowRef,
  watch,
} from "vue";
import { useI18n } from "vue-i18n";
import { adCoverageText } from "../../../../shared/adCoverage";
import { useRoute, useRouter } from "vue-router";
import GmvV2Today from "../components/gmv-max/v2/GmvV2Today.vue";
import GmvV2Campaigns from "../components/gmv-max/v2/GmvV2Campaigns.vue";
import GmvV2Academy from "../components/gmv-max/v2/GmvV2Academy.vue";
import type { DiagnosisCode as V2DiagnosisCode } from "../components/gmv-max/v2/useGmvV2";
import GmvMaxHelpCenter from "../components/gmv-max/GmvMaxHelpCenter.vue";
import "../components/gmv-max/v2/gmv-v2-viz.css";
import "../components/gmv-max/gmv-dashboard-skin.css";
import GmvMaxTopNav, { type GmvNavModule } from "../components/gmv-max/GmvMaxTopNav.vue";
import KmPageHead from "../components/km/KmPageHead.vue";
import GmvDateRange from "../components/gmv-max/GmvDateRange.vue";
import GmvAlertsBell, { type GmvAlert } from "../components/gmv-max/GmvAlertsBell.vue";
import GmvOverviewPage from "../components/gmv-max/pages/GmvOverviewPage.vue";
import GmvPlanPage from "../components/gmv-max/pages/GmvPlanPage.vue";
import GmvCampaignsPage from "../components/gmv-max/pages/GmvCampaignsPage.vue";
import GmvProductsPage from "../components/gmv-max/pages/GmvProductsPage.vue";
import GmvActionsPage from "../components/gmv-max/pages/GmvActionsPage.vue";
import GmvRulesPage from "../components/gmv-max/pages/GmvRulesPage.vue";
import GmvCreativesPage from "../components/gmv-max/pages/GmvCreativesPage.vue";
import GmvProfitPage from "../components/gmv-max/pages/GmvProfitPage.vue";
import GmvSettingsPage from "../components/gmv-max/pages/GmvSettingsPage.vue";
import GmvHelpPage from "../components/gmv-max/pages/GmvHelpPage.vue";
import GmvAuditPage from "../components/gmv-max/pages/GmvAuditPage.vue";
import { GMV_WORKSPACE_KEY } from "../components/gmv-max/pages/workspaceContext";
import "../components/gmv-max/gmv-workspace.css";
import {
  Activity,
  BarChart3,
  Check,
  ClipboardCheck,
  Link2,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Store,
  Unlink,
  X,
  DollarSign,
  Film,
  Gavel,
  RotateCcw,
  Plus,
  Download,
  Upload,
  Search,
  SlidersHorizontal,
  Trash2,
  Pencil,
  ChevronRight,
  CircleDollarSign,
  Zap,
  PlayCircle,
  PauseCircle,
  LockKeyhole,
  Bell,
  Target,
  ShieldAlert,
  CheckCircle2,
  Filter,
  ArrowUpRight,
  Save,
  Gauge,
  TrendingUp,
  Users,
  Clock3,
  ArrowRightLeft,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  ImageOff,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  CalendarRange,
  FileSpreadsheet,
  Dna,
  Rocket,
  ExternalLink,
  ChevronDown,
  Copy,
  Package,
  BookOpen,
  Database,
  CalendarCheck,
  Stethoscope,
  GraduationCap,
  Megaphone,
  Bot,
  History,
  TrendingDown,
} from "lucide-vue-next";
import { TabId, readUiMode, SIMPLE_TABS, SyncProgressState, createLatestRequestCoordinator, Dashboard, Policy, StoreCost, ProductCost, RuleGroup, ListEntry, SopWorkspace, CommandCenter, ProductInsight, SopVideoGrade, SopVideoSort, SopIssueResolution, EvidenceAttachment, SopTrack, DrawerState, CampaignWorkspace, readCompare, CampaignDataPage, CreativePage, ListEntryPage, ProductPage, ProductCostPage, ActionPage, OutcomePage, AuditPage, AUTH_EXPIRED_PATTERN, metricNumber, CoachDecision, DecisionSnapshot, SopInstance, isDecisionCampaignEnabled, decisionLifecycle, CockpitTodayPlanItem, DECISION_PAGE_SIZE, SopCreativeVideo, SopPhase, formatRoi, Campaign, LearningSnapshot, LifecycleStage, DailyMetric, CreativeInsight, CreativePerformance, CostFields, moneyCostFields, rateCostFields, ProductVariant, optionalMetricNumber, Recommendation, RECOMMENDATION_REASON_KEYS, formatEvidenceDate, decimalInput, inputText, Backtest, PortfolioPlan, StoreProfitSummary, SopAutomationRun, SopTask, sopExternalTaskCode, sopAutomationTaskCategory, SopIntervention, SOP_SELECTION_STORAGE_KEY, CommandCenterAction, creativeVideoSource, MatureBaseline, syncProgressCeiling, SyncActionId, plainRuleGroupPayload, FILTER_STORAGE_KEY, CreativeMetric, auditViews, calibrationStateClass, campaignIdentityCode, campaignRoiTone, clearProductImage, compactCampaignName, creativeVideoAvailable, exportSupplementalTemplate, flowDateLabel, hideBrokenSopImage, hideBrokenSopVideoCover, pacingStates, pacingTone, percentInputValue, productStateClass, setPercentField, shortSopIdentifier, sopVideoPlayable, statusClass, DATE_RANGE_TABS, PRODUCT_STATES, campaignWorkspaceTabs, openSellerCenter, evidencePreview, sopPickerOperationTone, sopPickerStatusTone } from './TiktokGmvMaxOptimizerView.helpers'
import { linkSpecs, type ProductSpec } from '../../../../shared/productSpecs'
import { recallPage, rememberPage } from "@/lib/pageCache";
import GmvCreativeVideoPreview from "../components/gmv-max/overlays/GmvCreativeVideoPreview.vue";
import GmvProductImagePreview from "../components/gmv-max/overlays/GmvProductImagePreview.vue";
import GmvSyncStatus from "../components/gmv-max/overlays/GmvSyncStatus.vue";
import GmvExternalOperationDialog from "../components/gmv-max/overlays/GmvExternalOperationDialog.vue";
import GmvSopPicker from "../components/gmv-max/overlays/GmvSopPicker.vue";
import GmvWorkspaceDrawer from "../components/gmv-max/overlays/GmvWorkspaceDrawer.vue";

const { t, te, locale } = useI18n();

const activeTab = ref<TabId>("today");
const uiMode = ref<"simple" | "pro">(readUiMode());
const simpleMode = computed(() => uiMode.value === "simple");
function setUiMode(mode: "simple" | "pro") {
  if (uiMode.value !== mode) toggleUiMode();
}
function toggleUiMode() {
  uiMode.value = simpleMode.value ? "pro" : "simple";
  try {
    window.localStorage.setItem("gmv-ui-mode", uiMode.value);
  } catch {
    /* preference is optional */
  }
  if (simpleMode.value && !SIMPLE_TABS.includes(activeTab.value)) activeTab.value = "today";
}
const diagnosisFilter = ref<V2DiagnosisCode | "">("");
function openDiagnosis(code?: V2DiagnosisCode) {
  diagnosisFilter.value = code || "";
  selectFeatureTab("diagnosis");
}
const globalFiltersExpanded = ref(false);
const todayDetailsExpanded = ref(false);
const helpFocusIssueCode = ref("");
const auditView = ref<"execution" | "results" | "exceptions">("execution");
const loading = ref(false);
/** 第一次看板数据读回来之前，连接状态和各页内容都显示骨架，不先报「已断开 / 先连接」 */
const dashboardReady = ref(false);
const busyAction = ref("");
const syncProgress = ref<SyncProgressState | null>(null);
const syncDisplayProgress = ref(0);
const syncProgressDialog = ref<HTMLElement | null>(null);
const syncDetailsOpen = ref(false);
let syncProgressTimer: ReturnType<typeof setInterval> | null = null;
let syncProgressPollTimer: ReturnType<typeof setInterval> | null = null;
let syncProgressPollJobId = "";
let syncProgressPollInFlight = false;
let syncCompletionHandledJobId = "";
let removeSyncProgressListener: (() => void) | null = null;
let tabPrefetchTimer: ReturnType<typeof setTimeout> | null = null;
let tabPrefetchRunId = 0;
const dashboardRequest = createLatestRequestCoordinator();
const campaignPageRequest = createLatestRequestCoordinator();
const creativePageRequest = createLatestRequestCoordinator();
const listEntryPageRequest = createLatestRequestCoordinator();
const productPageRequest = createLatestRequestCoordinator();
const productCostPageRequest = createLatestRequestCoordinator();
const actionPageRequest = createLatestRequestCoordinator();
const outcomePageRequest = createLatestRequestCoordinator();
const auditPageRequest = createLatestRequestCoordinator();
// Keep empty result pages from being treated as not loaded on every tab switch.
const loadedData = new Set<string>();
/** 换了筛选或重新进来时，先把上次看到的这一页摆上，后台再取最新的 */
function showLastPage<T>(name: string, input: unknown, apply: (value: T) => void) {
  const key = `gmv:${name}:${JSON.stringify(input)}`;
  const last = recallPage<T>(key);
  if (last !== undefined) apply(last);
  return key;
}
const notice = ref("");
const errorText = ref("");
const dashboard = shallowRef<Dashboard>({
  connection: null,
  connections: [],
  bindings: [],
  campaigns: [],
  dailyMetrics: [],
  recommendations: [],
  policies: [],
  audits: [],
  storeCosts: [],
  productCosts: [],
  creativeMetrics: [],
  creativeAssets: [],
  pacingDiagnostics: [],
  ruleGroups: [],
  ruleBindings: [],
  listEntries: [],
  sessions: [],
  backtests: [],
  learningSnapshots: [],
  actionOutcomes: [],
  strategyCalibrations: [],
  creativeInsights: [],
  productInsights: [],
  profitGuards: {},
  portfolioPlans: [],
  storeProfitSummaries: [],
  catalog: { products: 0, configuredProducts: 0, identities: 0, videos: 0 },
  notifications: [],
  notificationConfig: null,
  scheduler: {
    running: false,
    emergencyStopped: false,
    consecutiveFailures: 0,
    recoveryTaskCount: 0,
    updatedAt: 0,
  },
});
const policyDrafts = ref<Record<string, Policy>>({});
const storeCostDrafts = ref<Record<string, StoreCost>>({});
const newProduct = ref<ProductCost>({
  id: "",
  storeId: "",
  campaignId: "",
  productId: "",
  productName: "",
  sellingPrice: "",
  variants: [],
  currency: "",
  purchaseCost: "",
  firstMileCost: "",
  lastMileCost: "",
  warehousingCost: "",
  platformCommissionRate: "",
  creatorCommissionRate: "",
  expectedReturnRate: "",
  returnLossRate: "",
});
const newRule = ref<RuleGroup>({
  id: "",
  name: "",
  storeId: "",
  preset: "roi_guard",
  minRoi: "1",
  targetCpa: "0",
  creativeTestBudget: "0",
  profitSafetyMarginPercent: 15,
});
const newListEntry = ref<ListEntry>({
  id: "",
  storeId: "",
  entityType: "creative",
  entityId: "",
  label: "",
  mode: "allow",
});
const notificationDraft = ref({
  enabled: false,
  target: "",
  dailySummaryEnabled: true,
});
const sopWorkspace = shallowRef<SopWorkspace>({
  instances: [],
  tasks: [],
  supplementalMetrics: [],
  winnerDna: [],
  creativeVideos: [],
  interventions: [],
  automationRuns: [],
  issueQueue: [],
  effectivenessSummary: {
    completed: 0,
    improved: 0,
    stable: 0,
    declined: 0,
    measured: 0,
    improvementRate: 0,
  },
  reminders: [],
  freshnessSummary: { fresh: 0, stale: 0, missing: 0 },
  autoOnboarding: {
    eligibleCampaigns: 0,
    managedCampaigns: 0,
    automaticInstances: 0,
    waitingForSalesData: 0,
  },
  decisions: [],
  experiments: [],
  productProfiles: [],
  coachRuns: [],
  coachSummary: {
    normal: 0,
    observing: 0,
    actionRequired: 0,
    suggestedActions: 0,
  },
  decisionSummary: {
    total: 0,
    p0: 0,
    p1: 0,
    p2: 0,
    writeBlocked: 0,
    activeExperiments: 0,
  },
  generatedAt: 0,
});
const commandCenter = shallowRef<CommandCenter>({
  stores: [],
  topActions: [],
  actionSummary: {
    mustFix: 0,
    recommended: 0,
    observing: 0,
    pendingApproval: 0,
    failed: 0,
    total: 0,
  },
  impactSummaryByCurrency: [],
  resultSummary: {
    observing: 0,
    improved: 0,
    stable: 0,
    declined: 0,
    measured: 0,
    waitingData: 0,
  },
  generatedAt: 0,
});
const sopLoading = ref(false);
const sopRefreshing = ref(false);
const decisionStoreFilter = ref("all");
const decisionTypeFilter = ref<"all" | "PRODUCT" | "LIVE">("all");
const decisionStatusFilter = ref<"all" | "enabled" | "disabled">("enabled");
const decisionLifecycleFilter = ref<
  "all" | "running" | "paused" | "closed" | "exception"
>("all");
const decisionPriorityFilter = ref<"all" | "P0" | "P1" | "P2">("all");
const decisionPage = ref(1);
let sopWorkspaceRequestId = 0;
let sopLoadingWatchdog = 0;
const sopProductLoading = ref(false);
const sopProductOptions = ref<ProductInsight[]>([]);
const selectedSopId = ref("");
const sopDetailOpen = ref(false);
const sopDetailTab = ref<
  "decision" | "tasks" | "metrics" | "creative" | "history"
>("decision");
const sopLaunchExpanded = ref(false);
const sopPickerOpen = ref(false);
const sopPickerQuery = ref("");
const sopPickerStore = ref("all");
const sopPickerDialog = ref<HTMLElement | null>(null);
const sopPickerSearch = ref<HTMLInputElement | null>(null);
let sopPickerTrigger: HTMLElement | null = null;
const sopAutomationSettingsExpanded = ref(false);
const sopHistoryExpanded = ref(false);
const sopMetricsExpanded = ref(false);
const sopSupplementalExpanded = ref(false);
const sopBulkToolsExpanded = ref(false);
const sopDnaExpanded = ref(true);
const selectedSopVideoId = ref("");
const selectedSopVideoGrade = ref<SopVideoGrade>("S");
const sopVideoSort = ref<SopVideoSort>("profit");
const sopVideoPage = ref(1);
const sopVideoPageSize = ref(6);
const sopCompletedTasksExpanded = ref(false);
const externalOperationIssue = ref<SopIssueResolution | null>(null);
const externalOperationDraft = ref<{
  actualValue: string;
  startedDate: string;
  evidenceNote: string;
  screenshotRef: string;
  evidenceAttachment?: EvidenceAttachment;
}>({
  actualValue: "",
  startedDate: new Date().toISOString().slice(0, 10),
  evidenceNote: "",
  screenshotRef: "",
});
const sopStartDraft = ref({
  campaignId: "",
  productId: "",
  productName: "",
  startDate: new Date().toISOString().slice(0, 10),
  track: "" as "" | SopTrack,
  trackOverrideReason: "",
});
const supplementalDraft = ref({
  campaignId: "",
  productId: "",
  statDate: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
  refundAmount: "",
  netGmv: "",
  liveUv: "",
  liveStayRate: "",
  productClicks: "",
  addToCart: "",
  orders: "",
  paidOrders: "",
  productBudget: "",
  targetRoi: "",
  intradaySpend: "",
  deliveryMode: "",
  autoBudgetEnabled: "",
  inventoryReady: "",
  liveReady: "",
});
const selectedStore = ref("all");
const selectedType = ref("all");
const searchText = ref("");
const actionStatus = ref("pending");
const creativeSource = ref("all");
const creativeView = ref<"posts" | "creators">("posts");
const auditStatus = ref("all");
const drawer = ref<DrawerState>({ kind: null });
const campaignWorkspace = ref<CampaignWorkspace | null>(null);
const creativeExperimentWorkspace = ref<CampaignWorkspace | null>(null);
const campaignWorkspaceLoading = ref(false);
const campaignWorkspaceTab = ref<
  "overview" | "creatives" | "products" | "automation"
>("overview");
const ruleDraft = ref<RuleGroup>({ ...newRule.value });
const productDraft = ref<ProductCost>({ ...newProduct.value });
const completeEndDate = new Date(Date.now() - 86_400_000);
const completeStartDate = new Date(Date.now() - 7 * 86_400_000);
const startDate = ref(completeStartDate.toISOString().slice(0, 10));
const endDate = ref(completeEndDate.toISOString().slice(0, 10));
const compareEnabled = ref(readCompare());
function setCompare(enabled: boolean) {
  compareEnabled.value = enabled;
  try {
    window.localStorage.setItem("gmv-compare", enabled ? "on" : "off");
  } catch {
    /* preference is optional */
  }
}
/** Alerts from local data (ROI under break-even, budget burning fast, tired creatives); also sent to the desktop. */
const alerts = ref<GmvAlert[]>([]);
let alertsLoadedAt = 0;
/** At most every 10 minutes, or right after a sync (force), so routine refreshes do not wait on it. */
async function loadAlerts(force = false) {
  if (!force && Date.now() - alertsLoadedAt < 10 * 60_000) return;
  alertsLoadedAt = Date.now();
  try {
    alerts.value = ((await window.api.tiktokGmvMax.getAlerts()) as GmvAlert[]) || [];
  } catch {
    alerts.value = [];
  }
}
/** Desktop alerts are on until the user turns them off (no saved config means on). */
const desktopAlertsEnabled = computed(() => dashboard.value.notificationConfig?.enabled ?? true);
async function setDesktopAlerts(enabled: boolean) {
  try {
    await window.api.tiktokGmvMax.saveNotificationConfig({ ...notificationDraft.value, enabled });
    notificationDraft.value = { ...notificationDraft.value, enabled };
    await loadDashboard();
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error);
  }
}
function openAlertCampaign(campaignId: string) {
  openCampaignWorkspace(campaignId);
}
function setDateRange(range: { startDate: string; endDate: string }) {
  if (range.startDate === startDate.value && range.endDate === endDate.value) return;
  startDate.value = range.startDate;
  endDate.value = range.endDate;
  // The page in view first (about a second), then the slower dashboard behind it.
  void loadActiveData(true).then(async () => {
    await loadDashboard();
    normalizeCampaignScopes();
  });
}
const campaignPage = ref(1);
const campaignPageSize = ref(20);
const campaignDataPage = shallowRef<CampaignDataPage>({
  items: [],
  total: 0,
  page: 1,
  pageSize: 20,
  startDate: "",
  endDate: "",
  summary: { cost: 0, revenue: 0, orders: 0 },
});
const campaignDataLoading = ref(false);
const campaignSortBy = ref<
  "name" | "budget" | "cost" | "orders" | "roi" | "utilization" | "profitFloor"
>("cost");
const campaignSortDirection = ref<"asc" | "desc">("desc");
const campaignStatus = ref("all");
const campaignPacingState = ref("all");
const minCampaignSpend = ref<number | undefined>();
const minCampaignOrders = ref<number | undefined>();
const minCampaignRoi = ref<number | undefined>();
const minCampaignUtilization = ref<number | undefined>();
const creativePage = shallowRef<CreativePage>({
  items: [],
  total: 0,
  page: 1,
  pageSize: 25,
  startDate: "",
  endDate: "",
  summary: { cost: 0, revenue: 0, orders: 0, roi: 0 },
});
const creativeLoading = ref(false);
const creativeCampaign = ref("all");
const creativeState = ref("all");
const creativeSegment = ref("all");
const creativeSortBy = ref("grossRevenue");
const creativeSortDirection = ref<"asc" | "desc">("desc");
const listEntryPage = shallowRef<ListEntryPage>({
  items: [],
  total: 0,
  page: 1,
  pageSize: 25,
});
const listEntryLoading = ref(false);
const listEntryMode = ref("all");
const listEntrySearch = ref("");
const minCreativeSpend = ref<number | undefined>();
const minCreativeOrders = ref<number | undefined>();
const minCreativeRoi = ref<number | undefined>();
const maxCreativeCpa = ref<number | undefined>();
const minCreativeCtr = ref<number | undefined>();
const productPage = shallowRef<ProductPage>({
  items: [],
  total: 0,
  page: 1,
  pageSize: 25,
  startDate: "",
  endDate: "",
  summary: {
    spend: 0,
    revenue: 0,
    orders: 0,
    estimatedProfit: 0,
    roi: 0,
    scaleReady: 0,
    testing: 0,
    atRisk: 0,
    costBlocked: 0,
  },
});
const productLoading = ref(false);
/**
 * 商品页状态筛选上的数量。只用读回来的那一页算：全部都在这一页时逐个数；不全时用汇总里现成的「可放量」「已阻断」，
 * 点过的状态用它自己的总数；其余算不出来的不给数字。换了别的筛选条件就重来。
 */
const productStateCounts = shallowRef<Record<string, number>>({});
let productStateScope = "";
function countProductStates(input: Record<string, unknown>, page: ProductPage) {
  const { page: _page, pageSize: _size, sortBy: _by, sortDirection: _direction, state, ...rest } = input;
  const scope = JSON.stringify(rest);
  const counts: Record<string, number> = scope === productStateScope ? { ...productStateCounts.value } : {};
  productStateScope = scope;
  if (state !== "all") counts[String(state)] = page.total;
  else {
    counts.all = page.total;
    counts.scale_ready = page.summary.scaleReady;
    counts.blocked = page.summary.costBlocked;
    if (page.items.length >= page.total)
      for (const key of PRODUCT_STATES) counts[key] = page.items.filter((item) => item.state === key).length;
  }
  productStateCounts.value = counts;
}
const productCampaign = ref("all");
const productState = ref("all");
const productAllocation = ref("all");
const productSortBy = ref("grossRevenue");
const productSortDirection = ref<"asc" | "desc">("desc");
const minProductSpend = ref<number | undefined>();
const minProductOrders = ref<number | undefined>();
const minProductRoi = ref<number | undefined>();
const minProductScore = ref<number | undefined>();
const productCostPage = shallowRef<ProductCostPage>({
  items: [],
  total: 0,
  page: 1,
  pageSize: 25,
  summary: {
    campaignOverrides: 0,
    storeDefaults: 0,
    complete: 0,
    incomplete: 0,
    incompleteSpending: 0,
    incompleteSpendByStore: {},
  },
});
const productCostLoading = ref(false);
const productCostCampaign = ref("all");
const productCostScope = ref("all");
const productCostCompleteness = ref("incomplete");
const productCostSearch = ref("");
const productCostSortBy = ref("spend");
const productCostSortDirection = ref<"asc" | "desc">("desc");
const imagePreview = ref<{
  url: string;
  title: string;
  productId: string;
} | null>(null);
const creativeVideoPreview = ref<{
  url: string;
  externalUrl: string;
  title: string;
  creativeId: string;
  embedded: boolean;
} | null>(null);
const actionPage = shallowRef<ActionPage>({
  items: [],
  total: 0,
  page: 1,
  pageSize: 20,
  startDate: "",
  endDate: "",
  summary: { pending: 0, executed: 0, failed: 0, shadow: 0 },
});
const outcomePage = shallowRef<OutcomePage>({
  items: [],
  total: 0,
  page: 1,
  pageSize: 20,
  startDate: "",
  endDate: "",
  summary: {
    successful: 0,
    successRate: 0,
    averageRoiDeltaPercent: 0,
    averageProfitDeltaPercent: 0,
  },
});
const outcomeLoading = ref(false);
const actionLoading = ref(false);
const actionCampaign = ref("all");
const actionType = ref("all");
const actionRisk = ref("all");
const actionSortBy = ref("projectedNetProfitDelta");
const actionSortDirection = ref<"asc" | "desc">("desc");
const selectedActionIds = ref<string[]>([]);
const auditPage = shallowRef<AuditPage>({
  items: [],
  total: 0,
  page: 1,
  pageSize: 25,
  startDate: "",
  endDate: "",
  summary: { succeeded: 0, failed: 0, started: 0 },
});
const auditLoading = ref(false);
const auditCampaign = ref("all");
const auditAction = ref("");
const auditSortDirection = ref<"asc" | "desc">("desc");

/**
 * Pro mode groups every page under five modules (overview, ads manager, creatives, profit, automation); settings,
 * academy and help sit at the right of the bar. Beginner mode keeps four single-page modules.
 */
const workspaceModules = computed<GmvNavModule[]>(() => {
  const single = (tab: TabId, label: string, icon: GmvNavModule["icon"]): GmvNavModule => ({
    id: tab,
    label,
    icon,
    pages: [{ tab, label }],
  });
  if (simpleMode.value)
    return [
      single("today", t("gmvV2.simple.nav.today"), CalendarCheck),
      single("diagnosis", t("gmvV2.simple.nav.diagnosis"), Stethoscope),
      single("academy", t("gmvV2.simple.nav.academy"), GraduationCap),
      single("settings", t("gmvV2.simple.nav.settings"), Settings2),
    ];
  const page = (tab: TabId, key: string, count?: number) => ({ tab, label: t(`gmvV2.nav.${key}`), count });
  return [
    { id: "home", label: t("gmvV2.nav.modules.home"), icon: Gauge, pages: [page("today", "today"), page("overview", "overview")] },
    {
      id: "delivery",
      label: t("gmvV2.nav.modules.delivery"),
      icon: Megaphone,
      pages: [page("campaigns", "campaigns"), page("diagnosis", "diagnosis"), page("growth", "products")],
    },
    single("creatives", t("gmvV2.nav.modules.creatives"), Film),
    ...(can("tiktokGmvMax.getProductCostPage") ? [single("profit", t("gmvV2.nav.modules.profit"), CircleDollarSign)] : []),
    {
      id: "automation",
      label: t("gmvV2.nav.modules.automation"),
      icon: Bot,
      pages: [
        page("actions", "pending", commandCenter.value.actionSummary.mustFix),
        page("rules", "strategies"),
        ...(can("tiktokGmvMax.getCoachWorkspace") ? [page("sop", "growth")] : []),
        page("audit", "audit"),
      ],
    },
  ];
});
const activeModule = computed(() =>
  workspaceModules.value.find((module) => module.pages.some((entry) => entry.tab === activeTab.value)),
);
const activeNavigationLabel = computed(() => {
  const entry = activeModule.value?.pages.find((item) => item.tab === activeTab.value);
  if (entry) return entry.label;
  if (activeTab.value === "academy") return t("gmvV2.nav.academy");
  if (activeTab.value === "settings") return t("gmvV2.nav.settings");
  // 新手模式的导航里没有这几页，但会从提醒直接跳进来：照样写对页名
  const own = activeTab.value === "growth" ? "products" : activeTab.value;
  if (activeTab.value !== "help" && te(`gmvV2.nav.${own}`)) return t(`gmvV2.nav.${own}`);
  return t("gmvMaxV2.navigation.help");
});
/** 类型和搜索单独占一行的页面；推广系列、商品两页放在表格上方 */
const FILTER_ROW_TABS: TabId[] = ["overview", "creatives", "profit"];
const activeNavigationIcon = computed(() => {
  if (activeTab.value === "growth") return Package;
  if (activeTab.value === "campaigns") return Megaphone;
  if (activeModule.value) return activeModule.value.icon;
  if (activeTab.value === "academy") return GraduationCap;
  if (activeTab.value === "settings") return Settings2;
  return BookOpen;
});
const pageMeta = computed(() => ({
  title: activeNavigationLabel.value,
  subtitle: te(`gmvV2.pages.${activeTab.value}`)
    ? t(`gmvV2.pages.${activeTab.value}`)
    : activeTab.value === "settings"
      ? t("gmvMaxV2.settings.subtitle")
      : t(`gmvMaxTaskUi.pages.${activeTab.value}.subtitle`),
}));
const selectedStoreLabel = computed(() =>
  selectedStore.value === "all"
    ? t("gmvMaxTaskUi.allStores")
    : uniqueStores.value.find((store) => store.storeId === selectedStore.value)
        ?.storeName || t("gmvMaxTaskUi.allStores"),
);
const workspaceUpdatedAt = computed(() =>
  Math.max(
    sopWorkspace.value.generatedAt || 0,
    dashboard.value.catalog.lastProductSyncedAt || 0,
    dashboard.value.catalog.lastCreativeSyncedAt || 0,
  ),
);
const workspaceFreshness = computed(() =>
  workspaceUpdatedAt.value ? formatDate(workspaceUpdatedAt.value) : t("gmvMaxTaskUi.notSynced"),
);
/** 页头只放得下月日和时间，完整日期在鼠标提示里 */
const workspaceFreshnessShort = computed(() =>
  workspaceUpdatedAt.value
    ? ut("k_lay_ads_updated", [
        new Intl.DateTimeFormat(locale.value, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(workspaceUpdatedAt.value)),
      ])
    : t("gmvMaxTaskUi.notSynced"),
);
const taskSummary = computed(() => {
  if (activeTab.value === "growth")
    return [
      {
        label: t("gmvMaxTaskUi.summary.needsAction"),
        value:
          productPage.value.summary.atRisk +
          productPage.value.summary.costBlocked,
        hint: t("gmvMaxTaskUi.hints.productRisk"),
        tone: "danger",
      },
      {
        label: t("gmvMaxTaskUi.summary.growthOpportunity"),
        value: productPage.value.summary.scaleReady,
        hint: t("gmvMaxTaskUi.hints.scaleReady"),
        tone: "success",
      },
      {
        label: t("gmvMaxTaskUi.summary.testing"),
        value: productPage.value.summary.testing,
        hint: t("gmvMaxTaskUi.hints.collectEvidence"),
        tone: "warning",
      },
    ];
  if (activeTab.value === "creatives")
    return [
      {
        label: t("gmvMaxTaskUi.summary.costBlocked"),
        value: incompleteCreativeCostCount.value,
        hint: t("gmvMaxTaskUi.hints.completeProfit"),
        tone: "danger",
      },
      {
        label: t("gmvMaxTaskUi.summary.testBudgetMissing"),
        value: missingCreativeTestBudgetCount.value,
        hint: t("gmvMaxTaskUi.hints.testUnavailable"),
        tone: "warning",
      },
      {
        label: t("gmvMaxTaskUi.summary.fatiguedCreative"),
        value:
          creativeFunnel.value.find((item) => item.key === "fatigued")?.value ||
          0,
        hint: t("gmvMaxTaskUi.hints.replaceCreative"),
        tone: "danger",
      },
    ];
  // 利润页的统计卡在页面里（GmvProfitPage），这里不再放三张大色块
  if (activeTab.value === "campaigns")
    return [
      {
        label: t("gmvMaxTaskUi.summary.needsAction"),
        value: pacingSummary.value.overspend + pacingSummary.value.unstable,
        hint: t("gmvMaxTaskUi.hints.pacingRisk"),
        tone: "danger",
      },
      {
        label: t("gmvMaxTaskUi.summary.observing"),
        value: pacingSummary.value.underspend,
        hint: t("gmvMaxTaskUi.hints.underspend"),
        tone: "warning",
      },
      {
        label: t("gmvMaxTaskUi.summary.normal"),
        value: pacingSummary.value.normal,
        hint: t("gmvMaxTaskUi.hints.noIntervention"),
        tone: "success",
      },
    ];
  return [];
});

const connected = computed(() =>
  dashboard.value.connections.some((item) => item.state === "connected"),
);
/** 有店不在现在的授权里、或同步一直失败：列出店名，提醒重新授权时勾上 */
const coverageNotice = computed(() => {
  const coverage = (dashboard.value as { coverage?: import("../../../../shared/adCoverage").AdCoverage }).coverage;
  if (!coverage || !coverage.missing.length) return "";
  return adCoverageText({ ...coverage, authExpired: false, syncStale: false });
});
const expiredConnections = computed(() =>
  dashboard.value.connections.filter(
    (item) =>
      item.state === "expired" ||
      (item.state === "error" && AUTH_EXPIRED_PATTERN.test(String(item.lastError || ""))) ||
      // expiresAt is the access token, renewed automatically about once a day, so only a refused token counts.
      (item.state === "connected" && AUTH_EXPIRED_PATTERN.test(String(item.lastError || ""))),
  ),
);
/** One working connection is enough to sync, so older duplicates that expired do not keep the warning up. */
const authExpired = computed(
  () =>
    expiredConnections.value.length > 0 &&
    !dashboard.value.connections.some((item) => item.state === "connected" && !expiredConnections.value.includes(item)),
);
/**
 * Authorizes the most recently used expired connection again (opens the TikTok login page). Older connections are
 * usually duplicates of the same account, and one working connection is enough to sync.
 */
async function reauthorize() {
  const target = [...expiredConnections.value].sort((left, right) => (Number(right.lastConnectedAt) || 0) - (Number(left.lastConnectedAt) || 0))[0];
  if (!target) return;
  await runAction(
    "reconnect",
    () => window.api.tiktokGmvMax.reconnect({ connectionId: target.id }),
    t("gmvV2.auth.done"),
  );
}
/** 有店不在授权里：重新授权一次（现在的授权还有效时只会续期，不会让你选账户，所以走新授权），在 TikTok 页面把这些店的广告账户也勾上 */
function reauthorizeForStores() {
  connect();
}
const setupProgress = computed(
  () =>
    [
      connected.value,
      dashboard.value.campaigns.length > 0 &&
        dashboard.value.catalog.products > 0,
      dashboard.value.catalog.configuredProducts > 0,
      dashboard.value.backtests.length > 0,
    ].filter(Boolean).length,
);
const pendingRecommendationCount = computed(
  () =>
    dashboard.value.recommendationSummary?.pending ??
    dashboard.value.recommendations.filter((item) => item.status === "pending")
      .length,
);
const compatibilityError = computed(
  () =>
    dashboard.value.connections.find(
      (item) => item.capabilities?.core_read === false,
    )?.missingTools || [],
);
const uniqueStores = computed(() =>
  dashboard.value.bindings.filter(
    (item, index, values) =>
      values.findIndex((entry) => entry.storeId === item.storeId) === index,
  ),
);
const policyMap = computed(
  () =>
    new Map(dashboard.value.policies.map((item) => [item.campaignId, item])),
);
const learningMap = computed(
  () =>
    new Map(
      dashboard.value.learningSnapshots.map((item) => [item.campaignId, item]),
    ),
);
const pacingMap = computed(
  () =>
    new Map(
      dashboard.value.pacingDiagnostics.map((item) => [item.campaignId, item]),
    ),
);
const filteredCampaigns = computed(() =>
  dashboard.value.campaigns.filter((campaign) => {
    const binding = bindingForCampaign(campaign);
    const query = searchText.value.trim().toLowerCase();
    return (
      (selectedStore.value === "all" ||
        campaign.storeId === selectedStore.value) &&
      (selectedType.value === "all" ||
        campaign.campaignType === selectedType.value) &&
      (!query ||
        `${campaign.name} ${campaign.id} ${binding?.storeName || ""} ${binding?.advertiserName || ""}`
          .toLowerCase()
          .includes(query))
    );
  }),
);
const pacingSummary = computed(() => {
  const activeCampaignIds = new Set(
    filteredCampaigns.value
      .filter((campaign) =>
        ["ENABLE", "ACTIVE"].includes(
          String(campaign.operationStatus).toUpperCase(),
        ),
      )
      .map((campaign) => campaign.id),
  );
  const diagnostics = dashboard.value.pacingDiagnostics.filter((item) =>
    activeCampaignIds.has(item.campaignId),
  );
  return {
    normal: diagnostics.filter((item) => item.state === "normal").length,
    overspend: diagnostics.filter((item) => item.state === "overspend").length,
    underspend: diagnostics.filter((item) => item.state === "underspend")
      .length,
    unstable: diagnostics.filter((item) => item.state === "unstable").length,
  };
});
const incompleteCreativeCostCount = computed(
  () =>
    filteredCampaigns.value.filter(
      (campaign) =>
        dashboard.value.profitGuards[campaign.id]?.complete !== true,
    ).length,
);
const missingCreativeTestBudgetCount = computed(
  () =>
    filteredCampaigns.value.filter(
      (campaign) =>
        metricNumber(policyMap.value.get(campaign.id)?.creativeTestBudget) <= 0,
    ).length,
);
const campaignStatuses = computed(() => [
  ...new Set(dashboard.value.campaigns.map((item) => item.operationStatus)),
]);
const filteredDailyMetrics = computed(() => {
  const campaignIds = new Set(filteredCampaigns.value.map((item) => item.id));
  return dashboard.value.dailyMetrics.filter((item) =>
    campaignIds.has(item.campaignId),
  );
});
const selectedSop = computed(
  () =>
    sopWorkspace.value.instances.find(
      (item) => item.id === selectedSopId.value,
    ) ||
    sopWorkspace.value.instances[0] ||
    null,
);
const selectedCoachRun = computed(() =>
  selectedSop.value
    ? sopWorkspace.value.coachRuns.find(
        (item) => item.sopInstanceId === selectedSop.value?.id,
      )
    : undefined,
);
const selectedCoachProfile = computed(() =>
  selectedSop.value
    ? sopWorkspace.value.productProfiles.find(
        (item) =>
          item.campaignId === selectedSop.value?.campaignId &&
          item.productId === selectedSop.value?.productId,
      )
    : undefined,
);
const selectedCoachDecision = computed(() => selectedCoachRun.value?.decision);

function coachEvidenceMetricLabel(item: CoachDecision["evidence"][number]) {
  const keys: Record<string, string> = {
    "Current GMV": "currentGmv",
    "Current ROI": "currentRoi",
    "Recovery rate": "recoveryRate",
    "Budget utilization": "budgetUtilization",
    actual_roi: "actualRoi",
    break_even_roi: "breakEvenRoi",
    cvrTrendPercent: "cvrTrend",
    ctrTrendPercent: "ctrTrend",
  };
  const key = keys[item.metric];
  return key ? t(`gmvMaxCoach.evidenceMetrics.${key}`) : item.metric;
}

function coachPlanActionLabel(value: string) {
  const keys: Record<string, string> = {
    hold: "hold",
    roi_change: "roiChange",
    budget_change: "budgetChange",
    profit_protection: "profitProtection",
    creative_test: "creativeTest",
    manual_external: "manualExternal",
  };
  const key = keys[value];
  return key ? t(`gmvMaxCoach.actionLabels.${key}`) : value;
}

function coachEvidenceDetail(item: CoachDecision["evidence"][number]) {
  const keys: Record<string, string> = {
    "Current GMV": "currentGmv",
    "Current ROI": "currentRoi",
    "Recovery rate": "recoveryRate",
    "Budget utilization": "budgetUtilization",
  };
  const key = keys[item.metric];
  return key
    ? t(`gmvMaxCoach.evidenceDetails.${key}`, { comparison: item.comparison })
    : `${item.comparison}. ${item.meaning}`;
}

function coachGuardrailLabel(value: string) {
  if (value === "AI unavailable; use deterministic rule evidence only.")
    return t("gmvMaxCoach.guardrailValues.aiUnavailable");
  if (value === "All platform changes require approval.")
    return t("gmvMaxCoach.guardrailValues.approval");
  const roi = value.match(/^ROI change is limited to \+\/-([^.]*)\.$/);
  if (roi) return t("gmvMaxCoach.guardrailValues.roiLimit", { value: roi[1] });
  const budget = value.match(/^Budget increase is limited to ([^.]*)%\.$/);
  if (budget)
    return t("gmvMaxCoach.guardrailValues.budgetLimit", { value: budget[1] });
  return value;
}
const decisionRows = computed(() =>
  sopWorkspace.value.decisions
    .map((decision) => ({
      decision,
      instance: sopWorkspace.value.instances.find(
        (item) => item.id === decision.sopInstanceId,
      ),
    }))
    .filter(
      (item): item is { decision: DecisionSnapshot; instance: SopInstance } =>
        Boolean(item.instance),
    )
    .sort((left, right) => {
      const priority = { P0: 0, P1: 1, P2: 2 };
      return (
        priority[left.decision.priority] - priority[right.decision.priority] ||
        (left.decision.productName || "").localeCompare(
          right.decision.productName || "",
        )
      );
    }),
);
const decisionRowsByTypeAndStatus = computed(() =>
  decisionRows.value.filter((item) => {
    const enabled = isDecisionCampaignEnabled(
      item.instance.campaignOperationStatus,
    );
    const lifecycle = decisionLifecycle(item);
    return (
      (decisionTypeFilter.value === "all" ||
        item.instance.campaignType === decisionTypeFilter.value) &&
      (decisionStatusFilter.value === "all" ||
        (decisionStatusFilter.value === "enabled" ? enabled : !enabled)) &&
      (decisionLifecycleFilter.value === "all" ||
        lifecycle === decisionLifecycleFilter.value)
    );
  }),
);
const decisionLifecycleCounts = computed(() => ({
  running: decisionRows.value.filter(
    (item) => decisionLifecycle(item) === "running",
  ).length,
  paused: decisionRows.value.filter(
    (item) => decisionLifecycle(item) === "paused",
  ).length,
  closed: decisionRows.value.filter(
    (item) => decisionLifecycle(item) === "closed",
  ).length,
  exception: decisionRows.value.filter(
    (item) => decisionLifecycle(item) === "exception",
  ).length,
}));
const decisionStoreOptions = computed(() => {
  const stores = new Map<string, { id: string; name: string }>();
  decisionRows.value.forEach(({ instance }) => {
    if (!stores.has(instance.storeId))
      stores.set(instance.storeId, {
        id: instance.storeId,
        name: instance.storeName,
      });
  });
  return [...stores.values()]
    .map((store) => ({
      ...store,
      count: decisionRowsByTypeAndStatus.value.filter(
        (item) => item.instance.storeId === store.id,
      ).length,
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
});
const scopedDecisionRows = computed(() =>
  decisionRowsByTypeAndStatus.value.filter(
    (item) =>
      decisionStoreFilter.value === "all" ||
      item.instance.storeId === decisionStoreFilter.value,
  ),
);
const filteredDecisionRows = computed(() =>
  decisionPriorityFilter.value === "all"
    ? scopedDecisionRows.value
    : scopedDecisionRows.value.filter(
        (item) => item.decision.priority === decisionPriorityFilter.value,
      ),
);
const scopedDecisionSummary = computed(() => {
  const instanceIds = new Set(
    scopedDecisionRows.value.map((item) => item.instance.id),
  );
  return {
    p0: scopedDecisionRows.value.filter(
      (item) => item.decision.priority === "P0",
    ).length,
    p1: scopedDecisionRows.value.filter(
      (item) => item.decision.priority === "P1",
    ).length,
    p2: scopedDecisionRows.value.filter(
      (item) => item.decision.priority === "P2",
    ).length,
    writeBlocked: scopedDecisionRows.value.filter(
      (item) => !item.decision.writeAllowed,
    ).length,
    activeExperiments: sopWorkspace.value.experiments.filter(
      (item) =>
        instanceIds.has(item.sopInstanceId) &&
        [
          "pending_approval",
          "executing",
          "observing",
          "rollback_pending",
        ].includes(item.state),
    ).length,
  };
});
const cockpitSummary = computed(() => ({
  pending: scopedDecisionRows.value.filter(
    (item) => item.decision.priority !== "P2",
  ).length,
  blocked: scopedDecisionRows.value.filter(
    (item) =>
      item.decision.blockedReasons.length > 0 || !item.decision.writeAllowed,
  ).length,
  scaleReady: scopedDecisionRows.value.filter((item) =>
    ["auto_budget", "max_delivery", "product_expansion", "roi_unlock"].includes(
      item.decision.recommendedAction,
    ),
  ).length,
  stale:
    sopWorkspace.value.freshnessSummary.stale +
    sopWorkspace.value.freshnessSummary.missing,
}));
const cockpitStoreSummary = computed(() =>
  decisionStoreOptions.value.map((store) => ({
    ...store,
    active: decisionRows.value.filter(
      (item) =>
        item.instance.storeId === store.id &&
        isDecisionCampaignEnabled(item.instance.campaignOperationStatus),
    ).length,
    paused: decisionRows.value.filter(
      (item) =>
        item.instance.storeId === store.id &&
        !isDecisionCampaignEnabled(item.instance.campaignOperationStatus),
    ).length,
  })),
);
const cockpitTodayPlan = computed<CockpitTodayPlanItem[]>(() => {
  const scopedInstanceIds = new Set(
    scopedDecisionRows.value.map((item) => item.instance.id),
  );
  const instanceMap = new Map(
    sopWorkspace.value.instances.map((item) => [item.id, item]),
  );
  const decisionMap = new Map(
    sopWorkspace.value.decisions.map((item) => [item.sopInstanceId, item]),
  );
  const tasks = sopWorkspace.value.tasks
    .filter(
      (task) =>
        task.status !== "superseded" &&
        scopedInstanceIds.has(task.sopInstanceId),
    )
    .map((task) => ({
      task,
      instance: instanceMap.get(task.sopInstanceId),
      decision: decisionMap.get(task.sopInstanceId),
    }))
    .filter((item): item is CockpitTodayPlanItem => Boolean(item.instance));
  const latestDate = tasks
    .map((item) => item.task.localDate)
    .sort()
    .at(-1);
  const priorityRank = { P0: 0, P1: 1, P2: 2 };
  return tasks
    .filter(
      (item) =>
        item.task.localDate === latestDate && item.task.status !== "completed",
    )
    .sort((left, right) => {
      const leftPriority =
        priorityRank[left.task.priority || left.decision?.priority || "P2"];
      const rightPriority =
        priorityRank[right.task.priority || right.decision?.priority || "P2"];
      return (
        Number(right.task.status === "blocked") -
          Number(left.task.status === "blocked") ||
        leftPriority - rightPriority ||
        left.task.scheduledTime.localeCompare(right.task.scheduledTime)
      );
    });
});
const cockpitTodayPlanDate = computed(
  () => cockpitTodayPlan.value[0]?.task.localDate || "",
);
const selectedDecisionRow = computed(
  () =>
    decisionRows.value.find(
      (item) => item.instance.id === selectedSopId.value,
    ) || null,
);
const decisionPageCount = computed(() =>
  Math.max(
    1,
    Math.ceil(filteredDecisionRows.value.length / DECISION_PAGE_SIZE),
  ),
);
const pagedDecisionRows = computed(() =>
  filteredDecisionRows.value.slice(
    (decisionPage.value - 1) * DECISION_PAGE_SIZE,
    decisionPage.value * DECISION_PAGE_SIZE,
  ),
);
watch(
  () => filteredDecisionRows.value.length,
  () => {
    decisionPage.value = Math.min(decisionPage.value, decisionPageCount.value);
  },
);

function setDecisionPriorityFilter(priority: "all" | "P0" | "P1" | "P2") {
  decisionPriorityFilter.value = priority;
  decisionPage.value = 1;
}

function setDecisionStoreFilter(storeId: string) {
  decisionStoreFilter.value = storeId;
  decisionPage.value = 1;
}

function setDecisionTypeFilter(type: "all" | "PRODUCT" | "LIVE") {
  decisionTypeFilter.value = type;
  decisionPage.value = 1;
}

function setDecisionStatusFilter(status: "all" | "enabled" | "disabled") {
  decisionStatusFilter.value = status;
  decisionPage.value = 1;
}

function setDecisionLifecycleFilter(
  value: typeof decisionLifecycleFilter.value,
) {
  decisionLifecycleFilter.value = value;
  decisionPage.value = 1;
}

function changeDecisionPage(page: number) {
  decisionPage.value = Math.max(1, Math.min(page, decisionPageCount.value));
}
const selectedSopIssues = computed(
  () => selectedSop.value?.issueResolutions || [],
);
const helpCurrentObject = computed(() => ({
  product: selectedSop.value?.productName || selectedSop.value?.productId || "",
  campaign: selectedSop.value?.campaignName || "",
  store: selectedSop.value?.storeName || "",
}));
const primarySopIssue = computed(
  () =>
    selectedSopIssues.value.find((item) => item.severity === "must_fix") ||
    selectedSopIssues.value.find((item) => item.severity !== "resolved") ||
    selectedSopIssues.value[0],
);
const sopIssueSummary = computed(() => ({
  mustFix: selectedSopIssues.value.filter(
    (item) => item.severity === "must_fix",
  ).length,
  recommended: selectedSopIssues.value.filter(
    (item) => item.severity === "recommended",
  ).length,
  observing: selectedSopIssues.value.filter(
    (item) => item.severity === "observing",
  ).length,
  resolved: selectedSopIssues.value.filter(
    (item) => item.severity === "resolved",
  ).length,
}));
const groupedSopIssues = computed(() =>
  (["must_fix", "recommended", "observing", "resolved"] as const)
    .map((severity) => ({
      severity,
      items: selectedSopIssues.value.filter(
        (item) => item.severity === severity,
      ),
    }))
    .filter((group) => group.items.length),
);
const selectedSopTasks = computed(() =>
  selectedSop.value
    ? sopWorkspace.value.tasks
        .filter(
          (item) =>
            item.sopInstanceId === selectedSop.value?.id &&
            item.status !== "superseded",
        )
        .sort((a, b) =>
          `${b.localDate} ${b.scheduledTime}`.localeCompare(
            `${a.localDate} ${a.scheduledTime}`,
          ),
        )
    : [],
);
const selectedSopTaskDate = computed(
  () => selectedSopTasks.value[0]?.localDate || "",
);
const selectedSopPendingTasks = computed(() =>
  selectedSopTasks.value
    .filter(
      (item) =>
        item.localDate === selectedSopTaskDate.value &&
        ["pending", "blocked"].includes(item.status),
    )
    .sort(
      (a, b) =>
        Number(a.status !== "blocked") - Number(b.status !== "blocked") ||
        Number(a.executionMode !== "manual_external") -
          Number(b.executionMode !== "manual_external") ||
        a.scheduledTime.localeCompare(b.scheduledTime),
    ),
);
const selectedSopCompletedTasks = computed(() =>
  selectedSopTasks.value
    .filter(
      (item) =>
        item.localDate === selectedSopTaskDate.value &&
        item.status === "completed",
    )
    .sort((a, b) => a.scheduledTime.localeCompare(b.scheduledTime)),
);
const selectedSopCreativeVideos = computed(() =>
  selectedSop.value
    ? sopWorkspace.value.creativeVideos.filter(
        (item) => item.sopInstanceId === selectedSop.value?.id,
      )
    : [],
);
const selectedSopVideoGradeSummary = computed(() =>
  selectedSopCreativeVideos.value.reduce(
    (summary, item) => {
      summary[item.grade] += 1;
      return summary;
    },
    { S: 0, A: 0, B: 0, C: 0 },
  ),
);
const selectedSopVideoGradeItems = computed(() => {
  const profitFloor = metricNumber(selectedSop.value?.profitFloor || "0");
  const profitContribution = (item: SopCreativeVideo) => {
    const spend = metricNumber(item.performance.spend || "0");
    const gmv = metricNumber(item.performance.gmv || "0");
    return profitFloor > 0
      ? gmv / profitFloor - spend
      : item.intelligence.score;
  };
  const metric = (item: SopCreativeVideo) => {
    if (sopVideoSort.value === "profit") return profitContribution(item);
    if (sopVideoSort.value === "score") return item.intelligence.score;
    if (sopVideoSort.value === "latest") return item.syncedAt || 0;
    return metricNumber(item.performance[sopVideoSort.value] || "0");
  };
  return selectedSopCreativeVideos.value
    .filter((item) => item.grade === selectedSopVideoGrade.value)
    .sort(
      (a, b) =>
        metric(b) - metric(a) || a.creativeId.localeCompare(b.creativeId),
    );
});
const sopVideoPageCount = computed(() =>
  Math.max(
    1,
    Math.ceil(selectedSopVideoGradeItems.value.length / sopVideoPageSize.value),
  ),
);
const pagedSopCreativeVideos = computed(() => {
  const start = (sopVideoPage.value - 1) * sopVideoPageSize.value;
  return selectedSopVideoGradeItems.value.slice(
    start,
    start + sopVideoPageSize.value,
  );
});
const selectedSopCreativeVideo = computed(
  () =>
    pagedSopCreativeVideos.value.find(
      (item) => item.id === selectedSopVideoId.value,
    ) ||
    pagedSopCreativeVideos.value[0] ||
    null,
);
const selectedSopCreativeIntervention = computed(() =>
  selectedSop.value && selectedSopCreativeVideo.value
    ? sopWorkspace.value.interventions.find(
        (item) =>
          item.sopInstanceId === selectedSop.value?.id &&
          item.kind === "creative" &&
          item.variable.includes(
            selectedSopCreativeVideo.value?.creativeId || "",
          ) &&
          ["draft", "pending_verification", "observing"].includes(item.status),
      )
    : undefined,
);
const sopCreativeActionBlocked = computed(() => {
  if (!selectedSop.value?.matureAssessment?.writeActionsAllowed)
    return t("gmvMaxSopVideoWorkbench.actions.dataBlocked");
  if (selectedSopCreativeVideo.value?.freshness !== "fresh")
    return t("gmvMaxSopVideoWorkbench.actions.staleBlocked");
  if (selectedSop.value.observationDaysRemaining > 0)
    return t("gmvMaxSopVideoWorkbench.actions.observationBlocked", {
      days: selectedSop.value.observationDaysRemaining,
    });
  if (selectedSopCreativeIntervention.value)
    return t("gmvMaxSopVideoWorkbench.actions.pendingBlocked");
  return "";
});
const selectedSopAutomationRun = computed(() =>
  selectedSop.value
    ? sopWorkspace.value.automationRuns
        .filter((item) => item.sopInstanceId === selectedSop.value?.id)
        .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    : undefined,
);
const sopPickerStores = computed(() =>
  [...new Set(sopWorkspace.value.instances.map((item) => item.storeName))].sort(
    (a, b) => a.localeCompare(b),
  ),
);
const filteredSopInstances = computed(() => {
  const keyword = sopPickerQuery.value.trim().toLowerCase();
  return sopWorkspace.value.instances.filter((item) => {
    if (
      sopPickerStore.value !== "all" &&
      item.storeName !== sopPickerStore.value
    )
      return false;
    if (!keyword) return true;
    return `${item.productName || ""} ${item.productId || ""} ${item.campaignName} ${item.campaignId} ${item.storeName} ${item.track || ""} ${item.campaignOperationStatus || ""}`
      .toLowerCase()
      .includes(keyword);
  });
});
const sopCampaignOptions = computed(() =>
  dashboard.value.campaigns.filter(
    (campaign) =>
      (selectedStore.value === "all" ||
        campaign.storeId === selectedStore.value) &&
      (selectedType.value === "all" ||
        campaign.campaignType === selectedType.value),
  ),
);
const selectedSopCampaign = computed(
  () =>
    dashboard.value.campaigns.find(
      (item) => item.id === sopStartDraft.value.campaignId,
    ) || null,
);
const sopRequiresHeroSku = computed(
  () => selectedSopCampaign.value?.campaignType === "PRODUCT",
);
const sopCanStart = computed(() =>
  Boolean(
    selectedSopCampaign.value &&
    sopStartDraft.value.startDate &&
    (!sopRequiresHeroSku.value || sopStartDraft.value.productId.trim()) &&
    (!sopStartDraft.value.track ||
      sopStartDraft.value.trackOverrideReason.trim()),
  ),
);
const sopStartRequirement = computed(() => {
  if (!selectedSopCampaign.value) return t("gmvMaxSop.errors.campaignRequired");
  if (sopProductLoading.value) return t("gmvMaxData.loadingPage");
  if (sopRequiresHeroSku.value && !sopProductOptions.value.length)
    return t("gmvMaxCatalog.sync");
  if (sopRequiresHeroSku.value && !sopStartDraft.value.productId.trim())
    return t("gmvMaxSop.start.hint");
  if (sopRequiresHeroSku.value)
    return sopStartDraft.value.productName || sopStartDraft.value.productId;
  return t("gmvMaxSop.liveScope");
});
const sopPhases = computed(() => {
  const track =
    selectedSop.value?.track ||
    sopStartDraft.value.track ||
    (selectedSopCampaign.value?.campaignType === "LIVE"
      ? "live"
      : "new_product");
  const phases: SopPhase[] =
    track === "mature_product"
      ? [
          "recovery_diagnosis",
          "single_variable_repair",
          "controlled_scaling",
          "second_generation_creatives",
          "traffic_pool_expansion",
          "stable_operations",
        ]
      : ["preparation", "cold_start", "scaling", "matrix", "factory", "steady"];
  return phases.map((phase) => ({
    phase,
    label: t(
      track === "mature_product"
        ? `gmvMaxMaturePhases.names.${phase}`
        : `gmvMaxSop.phases.${phase}`,
    ),
    days: t(
      track === "mature_product"
        ? `gmvMaxMaturePhases.days.${phase}`
        : `gmvMaxSop.phaseDays.${phase}`,
    ),
  }));
});
const sopMetricCards = computed(() => {
  const item = selectedSop.value;
  if (!item) return [];
  const metrics = item.metrics;
  return [
    { key: "spend", value: formatCny(metrics.spend, item.storeId) },
    { key: "gmv", value: formatCny(metrics.gmv, item.storeId) },
    { key: "roi", value: formatRoi(metrics.roi) },
    { key: "orders", value: formatInteger(metrics.orders) },
    { key: "aov", value: formatCny(metrics.aov, item.storeId) },
    {
      key: "costPerOrder",
      value: formatCny(metrics.costPerOrder, item.storeId),
    },
    { key: "ctr", value: formatPercent(metrics.ctr) },
    { key: "cvr", value: formatPercent(metrics.cvr) },
    {
      key: "creativeExplorationRate",
      value: formatPercent(metrics.creativeExplorationRate),
    },
    {
      key: "winningCreativeCount",
      value: formatInteger(metrics.winningCreativeCount),
    },
    { key: "liveUvToOrderCvr", value: formatPercent(metrics.liveUvToOrderCvr) },
    { key: "netRoi", value: formatRoi(metrics.netRoi) },
  ];
});
const sopKeyMetricCards = computed(() => {
  const keys = new Set([
    "spend",
    "gmv",
    "roi",
    "orders",
    "winningCreativeCount",
    "netRoi",
  ]);
  return sopMetricCards.value.filter((item) => keys.has(item.key));
});
const supplementalMetricFields = computed(() =>
  selectedSop.value?.track === "live"
    ? [
        "refundAmount",
        "netGmv",
        "liveUv",
        "liveStayRate",
        "productClicks",
        "addToCart",
        "orders",
        "paidOrders",
      ]
    : [
        "refundAmount",
        "netGmv",
        "orders",
        "paidOrders",
        "productBudget",
        "targetRoi",
        "intradaySpend",
      ],
);
const filteredLearning = computed(() =>
  filteredCampaigns.value
    .map((campaign) => ({
      campaign,
      snapshot: learningMap.value.get(campaign.id),
    }))
    .filter(
      (item): item is { campaign: Campaign; snapshot: LearningSnapshot } =>
        Boolean(item.snapshot),
    ),
);
const lifecycleStages = computed(() =>
  (
    [
      "cold_start",
      "exploration",
      "validation",
      "scaling",
      "mature",
      "declining",
      "blocked",
    ] as LifecycleStage[]
  ).map((stage) => ({
    stage,
    count: filteredLearning.value.filter(
      (item) => item.snapshot.stage === stage,
    ).length,
  })),
);
const filteredOutcomes = computed(() => outcomePage.value.items);
const filteredCalibrations = computed(() => {
  const campaignIds = new Set(filteredCampaigns.value.map((item) => item.id));
  return dashboard.value.strategyCalibrations
    .filter((item) => campaignIds.has(item.campaignId))
    .sort(
      (a, b) =>
        Number(b.source !== "none") - Number(a.source !== "none") ||
        b.sampleCount - a.sampleCount,
    );
});
const activeCalibrations = computed(() =>
  filteredCalibrations.value.filter((item) => item.source !== "none"),
);
const filteredProductInsights = computed(() => productPage.value.items);
const filteredPortfolioPlans = computed(() =>
  dashboard.value.portfolioPlans.filter(
    (item) =>
      selectedStore.value === "all" || item.storeId === selectedStore.value,
  ),
);
const proposedPortfolioPlans = computed(() =>
  filteredPortfolioPlans.value.filter((item) => item.status === "proposed"),
);
const latestCampaignMetrics = computed(() => {
  const result = new Map<string, DailyMetric>();
  for (const item of dashboard.value.dailyMetrics) {
    const existing = result.get(item.campaignId);
    if (!existing || existing.statDate < item.statDate)
      result.set(item.campaignId, item);
  }
  return result;
});
const campaignMetricSummaries = computed(() => {
  const result = new Map<
    string,
    {
      cost: number;
      revenue: number;
      orders: number;
      roi: number;
      utilization: number;
      samples: number;
    }
  >();
  for (const item of dashboard.value.dailyMetrics) {
    const current = result.get(item.campaignId) || {
      cost: 0,
      revenue: 0,
      orders: 0,
      roi: 0,
      utilization: 0,
      samples: 0,
    };
    current.cost += metricNumber(item.cost);
    current.revenue += metricNumber(item.grossRevenue);
    current.orders += metricNumber(item.orders);
    current.utilization += metricNumber(item.budgetUtilization);
    current.samples += 1;
    current.roi = current.cost > 0 ? current.revenue / current.cost : 0;
    result.set(item.campaignId, current);
  }
  for (const value of result.values())
    value.utilization = value.samples ? value.utilization / value.samples : 0;
  return result;
});
const pagedCampaigns = computed(() => campaignDataPage.value.items);
const dailyFlow = computed(() => {
  const grouped = new Map<
    string,
    {
      date: string;
      cost: number;
      revenue: number;
      orders: number;
      utilization: number;
      samples: number;
      moneyReady: boolean;
    }
  >();
  for (const item of filteredDailyMetrics.value) {
    const current = grouped.get(item.statDate) || {
      date: item.statDate,
      cost: 0,
      revenue: 0,
      orders: 0,
      utilization: 0,
      samples: 0,
      moneyReady: true,
    };
    const cost = convertToCny(item.cost, item.storeId);
    const revenue = convertToCny(item.grossRevenue, item.storeId);
    current.cost += cost || 0;
    current.revenue += revenue || 0;
    current.moneyReady =
      current.moneyReady && cost !== null && revenue !== null;
    current.orders += metricNumber(item.orders);
    current.utilization += metricNumber(item.budgetUtilization);
    current.samples += 1;
    grouped.set(item.statDate, current);
  }
  return [...grouped.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-7)
    .map((item) => ({
      ...item,
      roi: item.cost > 0 ? item.revenue / item.cost : 0,
      utilization: item.samples ? item.utilization / item.samples : 0,
    }));
});
const maxDailyCost = computed(() =>
  Math.max(1, ...dailyFlow.value.map((item) => item.cost)),
);
const performanceSummary = computed(() =>
  filteredDailyMetrics.value.reduce(
    (result, item) => {
      const cost = convertToCny(item.cost, item.storeId);
      const revenue = convertToCny(item.grossRevenue, item.storeId);
      result.cost += cost || 0;
      result.revenue += revenue || 0;
      result.moneyReady =
        result.moneyReady && cost !== null && revenue !== null;
      result.orders += metricNumber(item.orders);
      result.utilization += metricNumber(item.budgetUtilization);
      result.samples += 1;
      return result;
    },
    {
      cost: 0,
      revenue: 0,
      orders: 0,
      utilization: 0,
      samples: 0,
      moneyReady: true,
    },
  ),
);
const executiveProfit = computed(() => {
  const summaries = dashboard.value.storeProfitSummaries.filter(
    (item) =>
      selectedStore.value === "all" || item.storeId === selectedStore.value,
  );
  let spend = 0;
  let netProfit = 0;
  let atRiskSpend = 0;
  let coveredSpend = 0;
  let moneyReady = summaries.length > 0;
  let profitReady = summaries.length > 0;
  for (const item of summaries) {
    const convertedSpend = convertToCny(item.spend, item.storeId);
    const convertedProfit = convertToCny(item.estimatedNetProfit, item.storeId);
    const convertedRisk = convertToCny(item.atRiskSpend, item.storeId);
    moneyReady =
      moneyReady &&
      convertedSpend !== null &&
      convertedProfit !== null &&
      convertedRisk !== null;
    profitReady = profitReady && item.profitEstimateAvailable;
    spend += convertedSpend || 0;
    netProfit += convertedProfit || 0;
    atRiskSpend += convertedRisk || 0;
    coveredSpend +=
      ((convertedSpend || 0) * (item.spendCoveragePercent || 0)) / 100;
  }
  return {
    spend,
    netProfit,
    atRiskSpend,
    capitalEfficiency: spend > 0 ? netProfit / spend : 0,
    spendCoveragePercent: spend > 0 ? (coveredSpend / spend) * 100 : 0,
    moneyReady,
    profitReady,
  };
});
const storeHealth = computed(() =>
  uniqueStores.value
    .filter(
      (store) =>
        selectedStore.value === "all" || selectedStore.value === store.storeId,
    )
    .map((store) => {
      const campaigns = filteredCampaigns.value.filter(
        (item) => item.storeId === store.storeId,
      );
      const ids = new Set(campaigns.map((item) => item.id));
      const metrics = dashboard.value.dailyMetrics.filter((item) =>
        ids.has(item.campaignId),
      );
      const moneyReady = storeCnyRate(store.storeId) !== null;
      const cost = metrics.reduce(
        (sum, item) => sum + (convertToCny(item.cost, store.storeId) || 0),
        0,
      );
      const revenue = metrics.reduce(
        (sum, item) =>
          sum + (convertToCny(item.grossRevenue, store.storeId) || 0),
        0,
      );
      return {
        ...store,
        campaigns: campaigns.length,
        automatic: campaigns.filter(
          (item) => policyMap.value.get(item.id)?.automationEnabled,
        ).length,
        cost,
        revenue,
        roi: cost > 0 ? revenue / cost : 0,
        moneyReady,
      };
    }),
);
const filteredCreatives = computed(() => creativePage.value.items);
const creatorPerformance = computed(() => {
  const grouped = new Map<
    string,
    {
      name: string;
      creatives: Set<string>;
      cost: number;
      revenue: number;
      orders: number;
      winners: number;
      moneyReady: boolean;
    }
  >();
  for (const item of filteredCreatives.value) {
    const name = item.creatorName || t("gmvMaxConsole.unknownCreator");
    const current = grouped.get(name) || {
      name,
      creatives: new Set<string>(),
      cost: 0,
      revenue: 0,
      orders: 0,
      winners: 0,
      moneyReady: true,
    };
    current.creatives.add(item.creativeId);
    const cost = convertToCny(item.cost, item.storeId);
    const revenue = convertToCny(item.grossRevenue, item.storeId);
    current.cost += cost || 0;
    current.revenue += revenue || 0;
    current.moneyReady =
      current.moneyReady && cost !== null && revenue !== null;
    current.orders += metricNumber(item.orders);
    if (item.label === "winner") current.winners += 1;
    grouped.set(name, current);
  }
  return [...grouped.values()]
    .map((item) => ({
      ...item,
      creativeCount: item.creatives.size,
      roi: item.cost > 0 ? item.revenue / item.cost : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue);
});
const filteredActions = computed(() => actionPage.value.items);
const todayActions = computed(() =>
  dashboard.value.recommendations
    .filter(
      (item) =>
        item.status === "pending" &&
        filteredCampaigns.value.some(
          (campaign) => campaign.id === item.campaignId,
        ),
    )
    .sort(
      (left, right) =>
        metricNumber(right.projectedNetProfitDelta) -
          metricNumber(left.projectedNetProfitDelta) ||
        (right.confidence || 0) - (left.confidence || 0) ||
        right.createdAt - left.createdAt,
    )
    .slice(0, 3),
);
const selectedActions = computed(() =>
  filteredActions.value.filter((item) =>
    selectedActionIds.value.includes(item.id),
  ),
);
const batchRisk = computed(() =>
  new Set(selectedActions.value.map((item) => item.risk)).size === 1
    ? selectedActions.value[0]?.risk
    : undefined,
);
const creativeActionQueue = computed(() =>
  dashboard.value.recommendations
    .filter(
      (item) =>
        ["creative", "session"].includes(String(item.actionType)) &&
        filteredCampaigns.value.some(
          (campaign) => campaign.id === item.campaignId,
        ),
    )
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 20),
);
const creativeFunnel = computed(() => {
  const items = filteredCreatives.value;
  const count = (states: CreativeInsight["state"][]) =>
    items.filter((item) => states.includes(item.intelligenceState)).length;
  return [
    { key: "measured", value: items.length },
    { key: "testing", value: count(["new", "testing"]) },
    { key: "productive", value: count(["winner", "stable"]) },
    { key: "fatigued", value: count(["fatigued"]) },
    { key: "waste", value: count(["waste", "blocked"]) },
  ];
});
const creativeSignalSummary = computed(() => {
  const items = filteredCreatives.value;
  const average = (field: keyof CreativePerformance) =>
    items.length
      ? items.reduce((sum, item) => sum + metricNumber(item[field]), 0) /
        items.length
      : 0;
  return {
    ctr: average("ctr"),
    conversionRate: average("conversionRate"),
    play2sRate: average("play2sRate"),
    playDepth: average("playDepth"),
  };
});
const filteredAudits = computed(() => auditPage.value.items);
const selectedAction = computed(
  () =>
    actionPage.value.items.find((item) => item.id === drawer.value.id) ||
    dashboard.value.recommendations.find((item) => item.id === drawer.value.id),
);
const selectedRecommendationCampaign = computed(() =>
  dashboard.value.campaigns.find((item) => item.id === drawer.value.id),
);
const selectedCampaignRecommendations = computed(() =>
  dashboard.value.recommendations
    .filter(
      (item) =>
        item.campaignId === drawer.value.id && item.status === "pending",
    )
    .sort((left, right) => right.createdAt - left.createdAt),
);
const selectedPolicyCampaign = computed(() =>
  dashboard.value.campaigns.find((item) => item.id === drawer.value.id),
);
function buildProductProfitPreview(
  priceValue: unknown,
  costSources: Array<Partial<CostFields> | undefined>,
) {
  const parse = (value: unknown) => {
    const normalized = String(value ?? "").trim();
    if (!/^\d+(?:\.\d+)?$/.test(normalized)) return null;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const valueFor = (field: keyof CostFields) =>
    costSources
      .map((source) => String(source?.[field] ?? "").trim())
      .find(Boolean) || "";
  const price = parse(priceValue);
  const fixedValues = moneyCostFields.map((field) => parse(valueFor(field)));
  const rateValues = rateCostFields.map((field) => parse(valueFor(field)));
  if (
    price === null ||
    price <= 0 ||
    [...fixedValues, ...rateValues].some((value) => value === null)
  )
    return null;
  const [platformRate, creatorRate, returnRate, returnLossRate] =
    rateValues as number[];
  if (rateValues.some((value) => value! < 0 || value! > 1)) return null;
  const contribution =
    price -
    (fixedValues as number[]).reduce((sum, value) => sum + value, 0) -
    price * (platformRate + creatorRate + returnRate * returnLossRate);
  if (contribution <= 0)
    return {
      contributionMarginRate: 0,
      breakEvenRoi: 0,
      effectiveRoiFloor: 0,
      profitable: false,
    };
  const contributionMarginRate = contribution / price;
  // 保本要按店铺余额实际扣掉的广告费算
  const breakEvenRoi =
    (price / contribution) *
    (dashboard.value.storeCosts.find(
      (item) => item.storeId === productDraft.value.storeId,
    )?.adFactor || 1);
  const policy = policyMap.value.get(productDraft.value.campaignId || "");
  const protectedRoi =
    breakEvenRoi * (1 + (policy?.profitSafetyMarginPercent ?? 15) / 100);
  const effectiveRoiFloor = Math.max(
    metricNumber(policy?.minRoi || "0"),
    protectedRoi,
  );
  return {
    contributionMarginRate,
    breakEvenRoi,
    effectiveRoiFloor,
    profitable: true,
  };
}

const productHasMultipleSkus = computed(() => {
  const minimum = String(productDraft.value.catalogMinPrice || "").trim();
  const maximum = String(productDraft.value.catalogMaxPrice || "").trim();
  return (
    Number(productDraft.value.skuCount || 0) > 1 ||
    Boolean(minimum && maximum && minimum !== maximum)
  );
});

/** TikTok 只返回了目录价区间（最低价和最高价不同）：商品抽屉里显示区间和“需补全规格实际售价”的提示 */
const productHasCatalogRange = computed(() => {
  const minimum = String(productDraft.value.catalogMinPrice || "").trim();
  const maximum = String(productDraft.value.catalogMaxPrice || "").trim();
  return Boolean(minimum && maximum && minimum !== maximum);
});

function variantDraftProfitPreview(variant: ProductVariant) {
  const draft = productDraft.value;
  return buildProductProfitPreview(variant.sellingPrice, [
    variant,
    draft,
    storeCostDrafts.value[draft.storeId],
  ]);
}

const productDraftProfitPreview = computed(() => {
  const draft = productDraft.value;
  const variants = draft.variants || [];
  if (variants.length) {
    const previews = variants.map(variantDraftProfitPreview);
    if (previews.some((preview) => !preview?.profitable)) return null;
    return (
      [...previews].sort(
        (left, right) =>
          (right?.effectiveRoiFloor || 0) - (left?.effectiveRoiFloor || 0),
      )[0] || null
    );
  }
  if (productHasMultipleSkus.value) return null;
  return buildProductProfitPreview(draft.sellingPrice, [
    draft,
    storeCostDrafts.value[draft.storeId],
  ]);
});
const capabilityRows = computed(() => {
  const connection =
    dashboard.value.connections.find((item) => item.state === "connected") ||
    dashboard.value.connections[0];
  return Object.entries(connection?.capabilities || {}).map(
    ([name, enabled]) => ({ name, enabled }),
  );
});
const campaignWorkspaceSummary = computed(() =>
  (campaignWorkspace.value?.dailyMetrics || []).reduce(
    (result, item) => {
      result.cost += metricNumber(item.cost);
      result.revenue += metricNumber(item.grossRevenue);
      result.orders += metricNumber(item.orders);
      result.utilization += metricNumber(item.budgetUtilization);
      result.samples += 1;
      return result;
    },
    { cost: 0, revenue: 0, orders: 0, utilization: 0, samples: 0 },
  ),
);

function bindingForCampaign(campaign: Campaign) {
  return dashboard.value.bindings.find(
    (item) => item.id === campaign.bindingId,
  );
}

function formatInteger(value: unknown) {
  const parsed = optionalMetricNumber(value);
  return parsed === null
    ? "-"
    : new Intl.NumberFormat(locale.value, { maximumFractionDigits: 0 }).format(
        parsed,
      );
}

function formatPercent(value: unknown, alreadyPercent = false) {
  const valueNumber = optionalMetricNumber(value);
  if (valueNumber === null) return "-";
  const parsed = valueNumber * (alreadyPercent ? 1 : 100);
  const precision = parsed !== 0 && Math.abs(parsed) < 0.1 ? 2 : 1;
  return `${new Intl.NumberFormat(locale.value, { minimumFractionDigits: precision, maximumFractionDigits: precision }).format(parsed)}%`;
}

function actionTypeLabel(actionType?: string) {
  const key = [
    "budget",
    "roi",
    "creative",
    "status",
    "session",
    "portfolio",
  ].includes(String(actionType))
    ? String(actionType)
    : "other";
  return t(`gmvMaxRecommendationUi.actionTypes.${key}`);
}

function recommendationActionLabel(item: Recommendation) {
  if (item.actionType !== "creative") return actionTypeLabel(item.actionType);
  const operation = String(item.actionPayload?.operation || "").toUpperCase();
  if (operation === "REMOVE")
    return t("gmvMaxRecommendationUi.actions.removeCreative");
  if (operation === "ROTATE")
    return t("gmvMaxRecommendationUi.actions.rotateCreative");
  if (operation === "ADD")
    return t("gmvMaxRecommendationUi.actions.addCreative");
  return actionTypeLabel(item.actionType);
}

function recommendationReasonLabel(reason: string) {
  const key = RECOMMENDATION_REASON_KEYS[reason];
  if (key) return t(`gmvMaxRecommendationUi.reasons.${key}`);
  if (reason.startsWith("Restore action "))
    return t("gmvMaxRecommendationUi.reasons.restoreAction");
  return locale.value.startsWith("zh")
    ? t("gmvMaxRecommendationUi.reasons.fallback")
    : reason;
}

function formatEvidenceRange(item: Recommendation) {
  const start = formatEvidenceDate(item.evidence.startDate);
  const end = formatEvidenceDate(item.evidence.endDate);
  return start === end
    ? start
    : `${start} ${t("gmvMaxRecommendationUi.dateTo")} ${end}`;
}

function recommendationProjectionLabel(value: unknown, item: Recommendation) {
  return item.projectionSource === "modeled"
    ? formatCny(value, campaignStoreId(item.campaignId))
    : t("gmvMaxRecommendationUi.notAvailable");
}

function recommendationConfidenceLabel(item: Recommendation) {
  return item.projectionSource === "modeled" &&
    optionalMetricNumber(item.confidence) !== null
    ? formatPercent(item.confidence, true)
    : t("gmvMaxRecommendationUi.notAvailable");
}

function storeCurrency(storeId?: string) {
  const configured = dashboard.value.storeCosts.find(
    (item) => item.storeId === storeId,
  );
  const binding = dashboard.value.bindings.find(
    (item) => item.storeId === storeId,
  );
  return String(configured?.currency || binding?.currency || "").toUpperCase();
}

/** Store-currency amount, shown while the CNY exchange rate is not yet available. */
function formatNativeMoney(value: unknown, storeId?: string) {
  const currency = storeCurrency(storeId);
  if (!/^[A-Z]{3}$/.test(currency)) return null;
  const amount = metricNumber(value);
  const compact = Math.abs(amount) >= 1_000_000;
  try {
    return new Intl.NumberFormat(locale.value, compact
      ? { style: "currency", currency, notation: "compact", minimumFractionDigits: 1, maximumFractionDigits: 1 }
      : { style: "currency", currency },
    ).format(amount);
  } catch {
    return null;
  }
}

function storeCnyRate(storeId?: string) {
  const currency = storeCurrency(storeId);
  if (["CNY", "RMB", "CNH"].includes(currency)) return 1;
  const configured = dashboard.value.storeCosts.find(
    (item) => item.storeId === storeId,
  );
  const rate = metricNumber(configured?.cnyExchangeRate);
  return currency && rate > 0 ? rate : null;
}

function convertToCny(value: unknown, storeId?: string) {
  const rate = storeCnyRate(storeId);
  return rate === null ? null : metricNumber(value) * rate;
}

/** 金额显示用哪个店的货币：指定了店就用它；选「全部店铺」时用第一个店的 */
function marketStoreId(storeId?: string) {
  return storeId || (selectedStore.value !== "all" ? selectedStore.value : uniqueStores.value[0]?.storeId);
}

/**
 * 金额统一按店铺所在市场的货币显示（越南店显示越南盾），不再换算成人民币；名字沿用旧的。
 * alreadyCny：跨店合计是先换成人民币再相加的，这里按该市场的汇率换回来；没有汇率时才显示人民币。
 */
function formatCny(value: unknown, storeId?: string, alreadyCny = false) {
  if (optionalMetricNumber(value) === null) return "-";
  const market = marketStoreId(storeId);
  if (alreadyCny) {
    const rate = storeCnyRate(market);
    const native = rate ? formatNativeMoney(metricNumber(value) / rate, market) : null;
    if (native) return native;
  } else {
    const native = formatNativeMoney(value, market);
    if (native) return native;
  }
  const amount = alreadyCny
    ? metricNumber(value)
    : convertToCny(value, storeId);
  if (amount === null) return formatNativeMoney(value, storeId) ?? t("gmvMaxCurrency.pending");
  const compact = Math.abs(amount) >= 1_000_000;
  return new Intl.NumberFormat(locale.value, {
    style: "currency",
    currency: "CNY",
    notation: compact ? "compact" : "standard",
    minimumFractionDigits: compact ? 1 : 2,
    maximumFractionDigits: compact ? 1 : 2,
  }).format(amount);
}

/** 人民币换算的小字（"≈ ¥1,234"）；市场本身就是人民币、或还没填汇率时不显示 */
function formatCnyHint(value: unknown, storeId?: string, alreadyCny = false) {
  if (optionalMetricNumber(value) === null) return "";
  const market = marketStoreId(storeId);
  const rate = storeCnyRate(market);
  if (rate === null || rate === 1) return "";
  const amount = alreadyCny ? metricNumber(value) : metricNumber(value) * rate;
  const compact = Math.abs(amount) >= 1_000_000;
  return `≈ ${new Intl.NumberFormat(locale.value, { style: "currency", currency: "CNY", notation: compact ? "compact" : "standard", maximumFractionDigits: compact ? 1 : Math.abs(amount) >= 100 ? 0 : 2 }).format(amount)}`;
}
/** 给「今日」「体检」用：当前市场 1 单位货币合多少人民币 */
const marketCnyRate = computed(() => storeCnyRate(marketStoreId()));

function moneyInputValue(value: unknown, storeId?: string) {
  if (optionalMetricNumber(value) === null) return "";
  const converted = convertToCny(value, storeId);
  return converted === null ? "" : decimalInput(converted, 2);
}

function sourceMoneyValue(value: string, storeId?: string) {
  if (!value.trim()) return "";
  const rate = storeCnyRate(storeId);
  const parsed = optionalMetricNumber(value);
  return rate === null || parsed === null ? "" : decimalInput(parsed / rate);
}

function cnyFilterToSource(value?: number) {
  if (value === undefined || selectedStore.value === "all") return undefined;
  const rate = storeCnyRate(selectedStore.value);
  return rate === null ? undefined : value / rate;
}

function moneyFilterDisabled() {
  return (
    selectedStore.value === "all" || storeCnyRate(selectedStore.value) === null
  );
}

function setMoneyField(
  target: Record<string, unknown>,
  field: string,
  event: Event,
  storeId?: string,
) {
  target[field] = sourceMoneyValue(inputText(event), storeId);
}

function campaignStoreId(campaignId?: string) {
  return dashboard.value.campaigns.find((item) => item.id === campaignId)
    ?.storeId;
}

function backtestStoreId(item: Backtest) {
  if (item.campaignId) return campaignStoreId(item.campaignId);
  const storeIds = new Set(
    Object.keys(item.details || {})
      .map(campaignStoreId)
      .filter(Boolean),
  );
  return storeIds.size === 1 ? [...storeIds][0] : undefined;
}

function productCostComplete(item: ProductCost) {
  const fallback = dashboard.value.storeCosts.find(
    (cost) => cost.storeId === item.storeId,
  );
  const fields: Array<keyof CostFields> = [
    "purchaseCost",
    "firstMileCost",
    "lastMileCost",
    "warehousingCost",
    "platformCommissionRate",
    "creatorCommissionRate",
    "expectedReturnRate",
    "returnLossRate",
  ];
  const sourcesComplete = (variant?: ProductVariant) =>
    fields.every(
      (field) =>
        String(variant?.[field] ?? "").trim() ||
        String(item[field] ?? "").trim() ||
        String(fallback?.[field] ?? "").trim(),
    );
  const variants = item.variants || [];
  if (variants.length)
    return variants.every(
      (variant) =>
        metricNumber(variant.sellingPrice) > 0 && sourcesComplete(variant),
    );
  const hasMultipleSkus =
    Number(item.skuCount || 0) > 1 ||
    Boolean(
      item.catalogMinPrice &&
      item.catalogMaxPrice &&
      item.catalogMinPrice !== item.catalogMaxPrice,
    );
  return (
    !hasMultipleSkus && metricNumber(item.sellingPrice) > 0 && sourcesComplete()
  );
}

function actualSellingPriceLabel(item: ProductCost | ProductInsight) {
  const variants = "variants" in item ? item.variants || [] : [];
  const prices = variants
    .map((variant) => variant.sellingPrice)
    .filter((value) => metricNumber(value) > 0)
    .sort((left, right) => metricNumber(left) - metricNumber(right));
  const configuredMinimum =
    "actualSellingPriceMin" in item ? item.actualSellingPriceMin : undefined;
  const configuredMaximum =
    "actualSellingPriceMax" in item ? item.actualSellingPriceMax : undefined;
  const hasMultipleSkus =
    Number(item.skuCount || 0) > 1 ||
    ("catalogMinPrice" in item &&
      Boolean(
        item.catalogMinPrice &&
        item.catalogMaxPrice &&
        item.catalogMinPrice !== item.catalogMaxPrice,
      ));
  const fallback = hasMultipleSkus ? undefined : item.sellingPrice;
  const minimum = prices[0] || configuredMinimum || fallback;
  const maximum = prices.at(-1) || configuredMaximum || fallback;
  if (!minimum) return "-";
  if (maximum && metricNumber(maximum) !== metricNumber(minimum))
    return `${formatCny(minimum, item.storeId)} - ${formatCny(maximum, item.storeId)}`;
  return formatCny(minimum, item.storeId);
}

function learningSignalLabel(signal: string) {
  return signal.startsWith("strategy_feedback_")
    ? t(`gmvMaxLearningFeedback.signals.${signal}`)
    : t(`gmvMaxLearning.signals.${signal}`);
}

function percentage(value?: string) {
  return formatPercent(value);
}

function portfolioStatusLabel(status: PortfolioPlan["status"]) {
  return status === "proposed" || status === "blocked"
    ? t(`gmvMaxIntelligence.status.${status}`)
    : t(`gmvMax.status.${status}`);
}

function campaignName(campaignId?: string) {
  return (
    dashboard.value.campaigns.find((item) => item.id === campaignId)?.name ||
    campaignId ||
    "-"
  );
}

function campaignRecommendationCount(campaignId: string) {
  return dashboard.value.recommendations.filter(
    (item) => item.campaignId === campaignId && item.status === "pending",
  ).length;
}

function campaignProtectionState(campaignId: string) {
  const guard = dashboard.value.profitGuards[campaignId];
  const metrics = campaignMetricSummaries.value.get(campaignId);
  if (!guard?.complete) return "incomplete";
  return (metrics?.roi || 0) >= metricNumber(guard.effectiveRoiFloor)
    ? "eligible"
    : "risk";
}

function storeProfitSummary(storeId: string) {
  return dashboard.value.storeProfitSummaries.find(
    (item) => item.storeId === storeId,
  );
}

/* ---------- 利润页（利润与成本） ---------- */
/** 各店铺利润表：一行一个店铺（没有利润汇总的店铺也列出来，好去设默认成本） */
const profitStoreRows = computed(() => {
  const summaries = new Map(dashboard.value.storeProfitSummaries.map((item) => [item.storeId, item]));
  return dashboard.value.bindings
    .filter((item, index, values) => values.findIndex((entry) => entry.storeId === item.storeId) === index)
    .filter((item) => selectedStore.value === "all" || item.storeId === selectedStore.value)
    .map((binding) => ({ storeId: binding.storeId, storeName: binding.storeName || binding.storeId, summary: summaries.get(binding.storeId) }));
});
function storeDefaultCostSet(storeId: string) {
  const draft = storeCostDrafts.value[storeId] as unknown as Record<string, unknown> | undefined;
  return Boolean(draft) && [...moneyCostFields, ...rateCostFields].some((field) => String(draft?.[field] ?? "").trim() !== "");
}
/** 利润页顶上 4 张统计卡 */
const profitKpis = computed(() => {
  const stores = profitStoreRows.value.map((row) => row.summary).filter((item): item is StoreProfitSummary => Boolean(item));
  let spendCny = 0;
  let coveredCny = 0;
  let profitCny = 0;
  let profitStores = 0;
  for (const item of stores) {
    const spend = convertToCny(item.spend, item.storeId) || 0;
    spendCny += spend;
    coveredCny += spend * (Number(item.spendCoveragePercent) || 0) / 100;
    if (item.profitEstimateAvailable) {
      profitCny += convertToCny(item.estimatedNetProfit, item.storeId) || 0;
      profitStores += 1;
    }
  }
  const coverage = spendCny > 0 ? (coveredCny / spendCny) * 100 : 0;
  const summary = productCostPage.value.summary;
  let missingCny = 0;
  for (const [storeId, value] of Object.entries(summary.incompleteSpendByStore || {})) {
    if (selectedStore.value !== "all" && storeId !== selectedStore.value) continue;
    missingCny += convertToCny(value, storeId) || 0;
  }
  return {
    profitAvailable: profitStores > 0,
    profit: profitStores > 0 ? formatCny(profitCny, undefined, true) : "—",
    profitHint: profitStores > 0 ? formatCnyHint(profitCny, undefined, true) : "",
    profitNegative: profitCny < 0,
    coverage,
    coverageLabel: `${coverage.toFixed(1)}%`,
    complete: summary.complete,
    total: summary.complete + summary.incomplete,
    missing: summary.incompleteSpending || 0,
    missingSpend: formatCny(missingCny, undefined, true),
  };
});
function setProductCostCompleteness(value: string) {
  if (productCostCompleteness.value === value) return;
  productCostCompleteness.value = value;
  void loadProductCostPage(1);
}

function storeProfitValue(item?: StoreProfitSummary) {
  return item?.profitEstimateAvailable
    ? formatCny(item.estimatedNetProfit, item.storeId)
    : "-";
}

function canExecute(item: Recommendation) {
  if (dashboard.value.scheduler.emergencyStopped) return false;
  const campaign = dashboard.value.campaigns.find(
    (entry) => entry.id === item.campaignId,
  );
  const binding =
    campaign &&
    dashboard.value.bindings.find((entry) => entry.id === campaign.bindingId);
  const connection =
    binding &&
    dashboard.value.connections.find(
      (entry) => entry.id === binding.connectionId,
    );
  const capability =
    item.actionType === "creative"
      ? "creative_write"
      : item.actionType === "status"
        ? "status_write"
        : item.actionType === "session"
          ? "session_write"
          : "campaign_write";
  return connection?.capabilities?.[capability] !== false;
}

function formatShortDate(value?: number) {
  if (!value) return "-";
  return new Intl.DateTimeFormat(locale.value, { month: "numeric", day: "numeric" }).format(new Date(value));
}

function formatDate(value?: number) {
  if (!value) return "-";
  return new Intl.DateTimeFormat(locale.value, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function sopAutomationResult(run?: SopAutomationRun) {
  if (!run) return t("gmvMaxSopAutomation.waiting");
  if (run.status === "failed") return run.message;
  const extendedKey = `gmvMaxSopAutomationExtended.results.${run.decision || "phase_review"}`;
  if (te(extendedKey)) return t(extendedKey);
  const key = `gmvMaxSopAutomation.results.${run.decision || "phase_review"}`;
  return te(key) ? t(key) : run.message;
}

function sopTaskTitle(task: SopTask) {
  const externalCode = sopExternalTaskCode(task);
  if (externalCode && te(`gmvMaxIssueResolutions.items.${externalCode}.title`))
    return t(`gmvMaxIssueResolutions.items.${externalCode}.title`);
  return task.kind === "sop_automation"
    ? t(`gmvMaxSop.automationTasks.${sopAutomationTaskCategory(task)}.title`)
    : t(`gmvMaxSop.taskKinds.${task.kind}`);
}

function sopTaskDescription(task: SopTask) {
  const externalCode = sopExternalTaskCode(task);
  if (
    externalCode &&
    te(`gmvMaxIssueResolutions.items.${externalCode}.solution`)
  )
    return t(`gmvMaxIssueResolutions.items.${externalCode}.solution`);
  return task.kind === "sop_automation"
    ? t(
        `gmvMaxSop.automationTasks.${sopAutomationTaskCategory(task)}.description`,
      )
    : t(`gmvMaxSop.taskDescriptions.${task.kind}`);
}

function issueText(
  issue: SopIssueResolution,
  field: "title" | "reason" | "solution" | "completion",
) {
  if (issue.code === "external_verification_pending")
    return t(`gmvMaxOperations.verification.${field}`);
  const key = `gmvMaxIssueResolutions.items.${issue.code}.${field}`;
  return te(key) ? t(key) : issue.code;
}

function issueActionLabel(issue: SopIssueResolution) {
  return t(`gmvMaxIssueResolutions.actions.${issue.actionTarget}`);
}

function structuredValueLabel(value?: string) {
  const raw = String(value || "").trim();
  if (!raw) return t("gmvMaxSopUi.notAvailable");
  const completeDays = raw.match(/^<=\s*(\d+)\s+complete days$/i);
  if (completeDays)
    return t("gmvMaxStructuredValues.withinCompleteDays", {
      count: completeDays[1],
    });
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  const valueKey = `gmvMaxStructuredValues.values.${normalized}`;
  if (normalized && te(valueKey)) return t(valueKey);
  const statusKey = `gmvMax.status.${normalized}`;
  if (normalized && te(statusKey)) return t(statusKey);
  const operationKey = `gmvMaxOperationStatus.${normalized}`;
  return normalized && te(operationKey) ? t(operationKey) : raw;
}

function issueForTask(task: SopTask) {
  return (
    selectedSopIssues.value.find((item) => item.taskId === task.id) ||
    selectedSopIssues.value.find((item) => item.code === task.resolutionCode)
  );
}

function openExternalOperation(issue: SopIssueResolution) {
  const intervention = sopWorkspace.value.interventions.find(
    (item) => item.id === issue.interventionId,
  );
  externalOperationIssue.value = issue;
  externalOperationDraft.value = {
    actualValue: intervention?.actualValue || issue.targetValue || "",
    startedDate:
      intervention?.startedDate || new Date().toISOString().slice(0, 10),
    evidenceNote: "",
    screenshotRef: intervention?.screenshotRef || "",
    evidenceAttachment: intervention?.evidenceAttachment,
  };
}

function closeExternalOperation() {
  if (busyAction.value) return;
  externalOperationIssue.value = null;
}

async function copyExternalChecklist() {
  const issue = externalOperationIssue.value;
  if (!issue) return;
  const steps = issue.steps
    .map(
      (step, index) =>
        `${index + 1}. ${t(`gmvMaxIssueResolutions.steps.${step}`)}`,
    )
    .join("\n");
  await navigator.clipboard.writeText(`${issueText(issue, "title")}\n${steps}`);
  notice.value = t("gmvMaxIssueResolutions.checklistCopied");
}

async function selectExternalEvidence() {
  const attachment =
    (await window.api.tiktokGmvMax.selectEvidenceAttachment()) as EvidenceAttachment | null;
  if (attachment) externalOperationDraft.value.evidenceAttachment = attachment;
}

async function submitExternalOperation() {
  const issue = externalOperationIssue.value;
  const instance = selectedSop.value;
  if (
    !issue ||
    !instance ||
    !externalOperationDraft.value.actualValue.trim() ||
    !externalOperationDraft.value.evidenceNote.trim()
  )
    return;
  busyAction.value = `external-operation:${issue.id}`;
  errorText.value = "";
  try {
    let interventionId = issue.interventionId;
    if (issue.code === "external_verification_pending" && interventionId) {
      await window.api.tiktokGmvMax.verifyExternalSopIntervention({
        id: interventionId,
        verified: true,
        platformValue: externalOperationDraft.value.actualValue.trim(),
        verificationNote: externalOperationDraft.value.evidenceNote.trim(),
      });
      externalOperationIssue.value = null;
      notice.value = t("gmvMaxOperations.verificationStarted");
      await refreshWorkspace(false);
      return;
    }
    if (!interventionId) {
      const kindByCode: Record<string, string> = {
        external_campaign_setup: "max_delivery",
        external_delivery_mode: "max_delivery",
        external_auto_budget: "auto_budget",
        external_promotion_schedule: "promotion_schedule",
      };
      const intervention =
        (await window.api.tiktokGmvMax.createSopInterventionDraft({
          sopInstanceId: instance.id,
          kind: kindByCode[issue.code] || "other",
          variable: issue.code,
          beforeValue: issue.currentValue,
          proposedValue: externalOperationDraft.value.actualValue.trim(),
          taskId: issue.taskId,
        })) as SopIntervention;
      interventionId = intervention.id;
    }
    await window.api.tiktokGmvMax.recordExternalSopIntervention({
      id: interventionId,
      startedDate: externalOperationDraft.value.startedDate,
      actualValue: externalOperationDraft.value.actualValue.trim(),
      evidenceNote: externalOperationDraft.value.evidenceNote.trim(),
      screenshotRef:
        externalOperationDraft.value.screenshotRef.trim() || undefined,
      evidenceAttachment: externalOperationDraft.value.evidenceAttachment,
      completedAt: Date.now(),
    });
    externalOperationIssue.value = null;
    notice.value = t("gmvMaxOperations.awaitingVerification");
    await refreshWorkspace(false);
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    busyAction.value = "";
  }
}

async function handleGlobalSopIssue(issue: SopIssueResolution) {
  selectedSopId.value = issue.sopInstanceId;
  localStorage.setItem(SOP_SELECTION_STORAGE_KEY, issue.sopInstanceId);
  await nextTick();
  await handleSopIssue(issue);
}

async function handleCommandCenterAction(item: CommandCenterAction) {
  if (item.recommendationId) {
    openAction(item.recommendationId);
    return;
  }
  const issue = sopWorkspace.value.issueQueue.find(
    (entry) => entry.id === item.id,
  );
  if (issue) {
    await handleGlobalSopIssue(issue);
    return;
  }
  if (item.actionTarget === "audit") {
    auditCampaign.value = item.campaignId;
    auditView.value = "exceptions";
    selectFeatureTab("audit");
  }
}

/**
 * 从别处跳来填成本（AI 店长“去填成本/填”）：?tab=profit[&productId=xxx]
 * 有商品 ID 就直接打开这件商品的成本编辑；没有就列出所有缺成本的商品。
 */
const route = useRoute();
const router = useRouter();
async function openCostFromRoute() {
  if (route.query.tab !== "profit") return;
  const productId = typeof route.query.productId === "string" ? route.query.productId : "";
  void router.replace({ path: route.path });
  productCostCampaign.value = "all";
  productCostScope.value = "all";
  productCostCompleteness.value = productId ? "all" : "incomplete";
  productCostSearch.value = productId;
  activeTab.value = "profit";
  await loadProductCostPage(1);
  if (!productId) return;
  const findItem = () => productCostPage.value.items.find((item) => item.productId === productId);
  // 当前只看某个店铺时可能找不到，换成全部店铺再找一次
  if (!findItem() && selectedStore.value !== "all") {
    selectedStore.value = "all";
    await loadProductCostPage(1);
  }
  const existing = findItem();
  if (existing) openProduct(existing);
}
/** ?campaigns=计划编号,… / ?productId=商品编号,… / ?q=搜索词，可带 &days=近几天（到昨天）。用完从地址里去掉，再点同一个链接还管用 */
const ownPath = route.path;
function openAdsFromRoute(mounted = false) {
  if (route.path !== ownPath || route.query.tab === "profit") return;
  const text = (key: string) => (typeof route.query[key] === "string" ? (route.query[key] as string).trim() : "");
  const ids = (key: string) => text(key).split(",").map((id) => id.trim()).filter(Boolean).slice(0, 50);
  const campaigns = ids("campaigns");
  const products = ids("productId");
  const search = text("q");
  if (!campaigns.length && !products.length && !search) return;
  const days = Math.min(90, Math.trunc(Number(text("days"))) || 0);
  void router.replace({ path: route.path });
  closeDrawer();
  if (search && !campaigns.length && !products.length) searchText.value = search;
  adFocus.value = campaigns.length ? { kind: "campaigns", ids: campaigns } : products.length ? { kind: "products", ids: products } : null;
  let datesChanged = false;
  if (days > 0) {
    const day = (ago: number) => { const date = new Date(); date.setDate(date.getDate() - ago); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
    datesChanged = startDate.value !== day(days) || endDate.value !== day(1);
    startDate.value = day(days);
    endDate.value = day(1);
  }
  activeTab.value = products.length && !campaigns.length ? "growth" : "campaigns";
  void loadActiveData(true);
  // 刚进页面的，下面本来就会读看板
  if (datesChanged && !mounted) void loadDashboard();
  if (campaigns.length === 1) void openCampaignWorkspace(campaigns[0]);
}
watch(() => [route.query.campaigns, route.query.productId, route.query.q], () => openAdsFromRoute());

watch(
  () => route.query.tab,
  (tab) => {
    if (tab === "profit") void openCostFromRoute();
  },
);

async function openProfitIssueEditor(issue: SopIssueResolution) {
  const storeId =
    selectedSop.value?.storeId ||
    dashboard.value.campaigns.find((item) => item.id === issue.campaignId)
      ?.storeId ||
    "";
  const productId = issue.productId || "";
  const campaignId = issue.campaignId || "";
  productCostCampaign.value = campaignId || "all";
  productCostSearch.value = productId;
  productCostScope.value = "all";
  productCostCompleteness.value = "all";
  closeSopDetail();
  activeTab.value = "profit";
  await loadProductCostPage(1);
  const existing = productCostPage.value.items.find(
    (item) =>
      item.productId === productId &&
      (!campaignId || item.campaignId === campaignId),
  );
  if (existing) {
    openProduct(existing);
    return;
  }
  const fetched =
    storeId && productId
      ? ((await window.api.tiktokGmvMax.getProductCost({
          storeId,
          campaignId,
          productId,
        })) as ProductCost | null)
      : null;
  openProduct(
    fetched || {
      id: "",
      storeId,
      campaignId,
      productId,
      productName: issue.productName || "",
      sellingPrice: "",
      variants: [],
      currency: "",
      purchaseCost: "",
      firstMileCost: "",
      lastMileCost: "",
      warehousingCost: "",
      platformCommissionRate: "",
      creatorCommissionRate: "",
      expectedReturnRate: "",
      returnLossRate: "",
    },
  );
}

async function handleSopIssue(issue?: SopIssueResolution) {
  if (!issue) return;
  if (issue.actionTarget === "seller_center") {
    openExternalOperation(issue);
    return;
  }
  if (issue.actionTarget === "sync") {
    syncData();
    return;
  }
  if (issue.actionTarget === "supplemental") {
    sopSupplementalExpanded.value = true;
    await nextTick();
    document
      .querySelector<HTMLElement>(
        '[data-testid="gmv-sop-supplemental"] input, [data-testid="gmv-sop-supplemental"] select',
      )
      ?.focus();
    return;
  }
  if (issue.actionTarget === "profit") {
    await openProfitIssueEditor(issue);
    return;
  }
  if (issue.actionTarget === "creatives") {
    creativeCampaign.value = issue.campaignId;
    activeTab.value = "creatives";
    await loadCreativePage(1);
    return;
  }
  if (issue.actionTarget === "actions") {
    actionCampaign.value = issue.campaignId;
    actionStatus.value =
      issue.code === "recommendation_failed" ? "failed" : "pending";
    activeTab.value = "actions";
    await loadActionPage(1);
    if (issue.recommendationId) openAction(issue.recommendationId);
    return;
  }
  if (issue.actionTarget === "audit") {
    auditCampaign.value = issue.campaignId;
    activeTab.value = "audit";
    await loadAuditPage(1);
  }
}

function formatExchangeRate(value?: string) {
  const parsed = optionalMetricNumber(value);
  if (parsed === null || parsed <= 0) return "-";
  return new Intl.NumberFormat(locale.value, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 12,
  }).format(parsed);
}

const policyModeCounts = computed(() => {
  const counts = { auto: 0, shadow: 0, manual: 0, unbound: 0 };
  for (const campaign of filteredCampaigns.value) {
    const draft = policyDrafts.value[campaign.id];
    if (draft?.shadowMode) counts.shadow += 1;
    else if (draft?.automationEnabled) counts.auto += 1;
    else counts.manual += 1;
    if (!dashboard.value.ruleBindings.some((item) => item.campaignId === campaign.id)) counts.unbound += 1;
  }
  return counts;
});

function operationStatusLabel(value?: string) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();
  const key = `gmvMaxOperationStatus.${normalized}`;
  return normalized && te(key) ? t(key) : value || "-";
}

function policyPresetLabel(value?: string) {
  const normalized = String(value || "roi_guard")
    .trim()
    .toLowerCase();
  const key = `gmvMax.presets.${normalized}`;
  return te(key) ? t(key) : value || "-";
}

function openProductImage(item: {
  imageUrl?: string;
  productName?: string;
  productId: string;
}) {
  if (!item.imageUrl) return;
  imagePreview.value = {
    url: item.imageUrl,
    title: item.productName || item.productId,
    productId: item.productId,
  };
}

function closeProductImage() {
  imagePreview.value = null;
}

function openCreativeVideo(item: CreativePerformance) {
  const source = creativeVideoSource(item);
  if (!source) return;
  creativeVideoPreview.value = {
    ...source,
    title: item.creativeName || item.creativeId,
    creativeId: item.creativeId,
  };
}

function closeCreativeVideo() {
  creativeVideoPreview.value = null;
}

function resetSopPanels() {
  sopAutomationSettingsExpanded.value = false;
  sopHistoryExpanded.value = false;
  sopMetricsExpanded.value = false;
  sopSupplementalExpanded.value = false;
  sopBulkToolsExpanded.value = false;
  sopDnaExpanded.value = true;
  sopCompletedTasksExpanded.value = false;
}

function openSopPicker(event: MouseEvent) {
  sopPickerTrigger = event.currentTarget as HTMLElement;
  sopPickerQuery.value = "";
  sopPickerStore.value = "all";
  sopPickerOpen.value = true;
  void nextTick(() => sopPickerSearch.value?.focus());
}

function closeSopPicker() {
  sopPickerOpen.value = false;
  void nextTick(() => sopPickerTrigger?.focus());
}

function selectSopInstance(id: string, openDetail = true) {
  selectedSopId.value = id;
  if (openDetail) {
    sopDetailOpen.value = true;
    sopDetailTab.value = "decision";
  }
  closeSopPicker();
}

function closeSopDetail() {
  sopDetailOpen.value = false;
}

function focusSopDetailSection(tab: typeof sopDetailTab.value) {
  sopDetailTab.value = tab;
  void nextTick(() => {
    const target = document.querySelector<HTMLElement>(
      `[data-sop-detail-section="${tab}"]`,
    );
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function trapSopPickerFocus(event: KeyboardEvent) {
  if (event.key !== "Tab" || !sopPickerDialog.value) return;
  const focusable = [
    ...sopPickerDialog.value.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ];
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

async function copySopIdentifier(value?: string) {
  const normalized = String(value || "").trim();
  if (!normalized) return;
  await navigator.clipboard.writeText(normalized);
  notice.value = t("gmvMaxSopUi.identifierCopied");
}

function openSopCreativeVideo(item: SopCreativeVideo) {
  const url = item.videoUrl || item.embedUrl;
  if (!url) return;
  creativeVideoPreview.value = {
    url,
    externalUrl: item.externalUrl || item.videoUrl || "",
    title: item.name,
    creativeId: item.creativeId,
    embedded: !item.videoUrl && Boolean(item.embedUrl),
  };
}

function selectSopVideoGrade(grade: SopVideoGrade) {
  selectedSopVideoGrade.value = grade;
  sopVideoPage.value = 1;
  selectedSopVideoId.value = "";
}

function changeSopVideoPage(page: number) {
  sopVideoPage.value = Math.min(sopVideoPageCount.value, Math.max(1, page));
  selectedSopVideoId.value = "";
}

async function createSopCreativeAction(
  item: SopCreativeVideo,
  operation: "ADD" | "REMOVE",
) {
  if (!selectedSop.value || sopCreativeActionBlocked.value) return;
  busyAction.value = `sop-creative:${operation}:${item.creativeId}`;
  errorText.value = "";
  try {
    await window.api.tiktokGmvMax.createSopInterventionDraft({
      sopInstanceId: selectedSop.value.id,
      kind: "creative",
      variable: `creative_${operation.toLowerCase()}_${item.creativeId}`,
      beforeValue: item.deliveryStatus || "UNKNOWN",
      proposedValue: operation,
      actionPayload: { operation, creativeId: item.creativeId },
    });
    notice.value = t(
      operation === "ADD"
        ? "gmvMaxSopVideoWorkbench.actions.heatCreated"
        : "gmvMaxSopVideoWorkbench.actions.excludeCreated",
    );
    actionCampaign.value = item.campaignId;
    await refreshWorkspace(false);
    await loadActionPage(1);
    activeTab.value = "actions";
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    busyAction.value = "";
  }
}

function sopVideoDuration(value?: number) {
  if (!value || !Number.isFinite(value))
    return t("gmvMaxSopVideo.notAvailable");
  const seconds = Math.round(value);
  return seconds >= 60
    ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
    : `${seconds}s`;
}

function sopVideoSource(value?: string) {
  const key = `gmvMaxSopVideo.sources.${String(value || "unknown").toLowerCase()}`;
  return te(key) ? t(key) : value || t("gmvMaxSopVideo.notAvailable");
}

function sopVideoAnalysis(code: string) {
  const key = `gmvMaxSopVideo.analysis.${code}`;
  return te(key) ? t(key) : code;
}

function formatMatureBaselineRoi(baseline: MatureBaseline) {
  return baseline.deliveryDays > 0
    ? formatRoi(baseline.roi)
    : t("gmvMaxSopUi.noActiveDelivery");
}

async function openCreativeVideoExternal() {
  if (!creativeVideoPreview.value?.externalUrl) return;
  await window.api.shell.openExternal(creativeVideoPreview.value.externalUrl);
}

function handleWorkspaceKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && syncDetailsOpen.value) {
    event.preventDefault();
    syncDetailsOpen.value = false;
    return;
  }
  if (event.key === "Escape" && sopDetailOpen.value) {
    event.preventDefault();
    closeSopDetail();
    return;
  }
  if (event.key === "Escape" && externalOperationIssue.value) {
    event.preventDefault();
    closeExternalOperation();
    return;
  }
  if (event.key === "Escape" && sopPickerOpen.value) {
    event.preventDefault();
    closeSopPicker();
    return;
  }
  if (event.key === "Escape" && imagePreview.value) closeProductImage();
  if (event.key === "Escape" && creativeVideoPreview.value)
    closeCreativeVideo();
}

function selectFeatureTab(tabId: TabId) {
  activeTab.value = tabId;
  requestAnimationFrame(() =>
    document
      .querySelector(".ds-workspace")
      ?.scrollTo({ top: 0, behavior: "auto" }),
  );
}

function openHelpIssue(code: string) {
  helpFocusIssueCode.value = code;
  selectFeatureTab("help");
}

function syncPolicyDrafts() {
  const next: Record<string, Policy> = {};
  for (const campaign of dashboard.value.campaigns) {
    const existing = dashboard.value.policies.find(
      (item) => item.campaignId === campaign.id,
    );
    next[campaign.id] = existing
      ? { ...existing }
      : {
          campaignId: campaign.id,
          preset: "roi_guard",
          automationEnabled: false,
          minRoi: "1",
          promotionAutoExecutionEnabled: false,
          targetCpa: "0",
          creativeTestBudget: "0",
          creativeExplorationSharePercent: 15,
          minExplorationCreatives: 3,
          winnerTrafficCapPercent: 70,
          profitSafetyMarginPercent: 15,
          budgetPermission: false,
          roiPermission: false,
          statusPermission: false,
          creativePermission: false,
          sessionPermission: false,
          shadowMode: true,
          pilotEnabled: false,
          pauseOnZeroOrders: false,
        };
  }
  policyDrafts.value = next;
  storeCostDrafts.value = Object.fromEntries(
    dashboard.value.bindings
      .filter(
        (item, index, values) =>
          values.findIndex((entry) => entry.storeId === item.storeId) === index,
      )
      .map((binding) => {
        const existing = dashboard.value.storeCosts.find(
          (item) => item.storeId === binding.storeId,
        );
        const currency = binding.currency || existing?.currency || "";
        const timezone = binding.timezone || existing?.timezone || "";
        return [
          binding.storeId,
          existing
            ? { ...existing, currency, timezone }
            : {
                id: "",
                connectionId: binding.connectionId,
                advertiserId: binding.advertiserId,
                storeId: binding.storeId,
                currency,
                timezone,
                cnyExchangeRate: ["CNY", "RMB", "CNH"].includes(
                  String(currency).toUpperCase(),
                )
                  ? "1"
                  : "",
                purchaseCost: "",
                firstMileCost: "",
                lastMileCost: "",
                warehousingCost: "",
                platformCommissionRate: "",
                creatorCommissionRate: "",
                expectedReturnRate: "",
                returnLossRate: "",
              },
        ];
      }),
  );
  notificationDraft.value = {
    enabled: dashboard.value.notificationConfig?.enabled || false,
    target: dashboard.value.notificationConfig?.target || "",
    dailySummaryEnabled:
      dashboard.value.notificationConfig?.dailySummaryEnabled ?? true,
  };
}

async function loadDashboard() {
  loading.value = true;
  errorText.value = "";
  const input = {
    startDate: startDate.value,
    endDate: endDate.value,
    includeCreativeMetrics: false,
  };
  const cacheKey = `gmv:dashboard:${JSON.stringify(input)}`;
  const last = recallPage<Dashboard>(cacheKey);
  if (last && last !== dashboard.value) {
    dashboard.value = last;
    dashboardReady.value = true;
    syncPolicyDrafts();
  }
  const result = await dashboardRequest.run(JSON.stringify(input), () =>
    window.api.tiktokGmvMax.getDashboard(input) as Promise<Dashboard>,
  );
  if (!result.current) return;
  loading.value = false;
  dashboardReady.value = true;
  if (result.status === "error") {
    errorText.value =
      (result.error as any)?.message || String(result.error);
    return;
  }
  dashboard.value = result.value;
  rememberPage(cacheKey, result.value);
  syncPolicyDrafts();
}

async function prefetchTabData() {
  const runId = ++tabPrefetchRunId;
  const loaders: Array<[string, () => Promise<unknown>]> = [
    ["campaigns", () => loadCampaignPage(1)],
    ["creatives:page", () => loadCreativePage(1)],
    ["creatives:list", () => loadListEntryPage(1)],
    ["growth:products", () => loadProductPage(1)],
    ["growth:outcomes", () => loadOutcomePage(1)],
    ...(can("tiktokGmvMax.getProductCostPage") ? [["profit", () => loadProductCostPage(1)] as [string, () => Promise<unknown>]] : []),
    ["actions", () => loadActionPage(1)],
    ["audit", () => loadAuditPage(1)],
  ];
  for (const [key, load] of loaders) {
    if (runId !== tabPrefetchRunId || activeTab.value !== "overview") return;
    if (!loadedData.has(key)) await load();
    await new Promise<void>((resolve) => window.setTimeout(resolve, 80));
  }
}

async function loadSopWorkspace() {
  if (sopLoading.value || sopRefreshing.value || !can("tiktokGmvMax.getCoachWorkspace")) return;
  const requestId = ++sopWorkspaceRequestId;
  const last = recallPage<[SopWorkspace, CommandCenter]>("gmv:sop");
  if (last && !sopWorkspace.value.instances.length) [sopWorkspace.value, commandCenter.value] = last;
  const initialLoad = !sopWorkspace.value.instances.length;
  if (initialLoad) sopLoading.value = true;
  else sopRefreshing.value = true;
  errorText.value = "";
  let timeoutId = 0;
  try {
    const request = Promise.all([
      window.api.tiktokGmvMax.getCoachWorkspace() as Promise<SopWorkspace>,
      window.api.tiktokGmvMax.getCommandCenter() as Promise<CommandCenter>,
    ]);
    const timeout = new Promise<never>((_resolve, reject) => {
      timeoutId = window.setTimeout(
        () => reject(new Error("GMV MAX SOP workspace request timed out.")),
        15_000,
      );
    });
    const [workspace, commandCenterWorkspace] = await Promise.race([
      request,
      timeout,
    ]);
    if (requestId !== sopWorkspaceRequestId) return;
    sopWorkspace.value = workspace;
    commandCenter.value = commandCenterWorkspace;
    rememberPage("gmv:sop", [workspace, commandCenterWorkspace]);
    loadedData.add("sop");
    const latestSyncJob = sopWorkspace.value.latestSyncJob;
    const latestSyncJobAge = latestSyncJob?.updatedAt
      ? Date.now() - latestSyncJob.updatedAt
      : Number.POSITIVE_INFINITY;
    const restoreSyncJob =
      latestSyncJob &&
      (latestSyncJob.status === "running" ||
        latestSyncJob.status === "failed" ||
        latestSyncJob.status === "interrupted" ||
        (latestSyncJob.status === "completed" &&
          latestSyncJobAge < 10 * 60_000));
    if (
      restoreSyncJob &&
      (!syncProgress.value || syncProgress.value.jobId !== latestSyncJob.jobId)
    ) {
      applySyncProgress(latestSyncJob);
      void nextTick(() => syncProgressDialog.value?.focus());
    }
    if (
      !selectedSopId.value ||
      !sopWorkspace.value.instances.some(
        (item) => item.id === selectedSopId.value,
      )
    ) {
      const storedSelection =
        localStorage.getItem(SOP_SELECTION_STORAGE_KEY) || "";
      selectedSopId.value = sopWorkspace.value.instances.some(
        (item) => item.id === storedSelection,
      )
        ? storedSelection
        : sopWorkspace.value.instances[0]?.id || "";
    }
    if (!sopStartDraft.value.campaignId)
      sopStartDraft.value.campaignId = sopCampaignOptions.value[0]?.id || "";
    if (!supplementalDraft.value.campaignId)
      supplementalDraft.value.campaignId =
        selectedSop.value?.campaignId || dashboard.value.campaigns[0]?.id || "";
  } catch (error: any) {
    if (requestId !== sopWorkspaceRequestId) return;
    errorText.value = error?.message || String(error);
  } finally {
    if (timeoutId) window.clearTimeout(timeoutId);
    if (requestId === sopWorkspaceRequestId) {
      sopLoading.value = false;
      sopRefreshing.value = false;
    }
  }
}

async function loadCampaignPage(page = campaignPage.value) {
  campaignDataLoading.value = true;
  errorText.value = "";
  const only = adFocus.value?.kind === "campaigns" ? adFocus.value.ids : null;
  const input = only ? {
    page,
    pageSize: campaignPageSize.value,
    startDate: startDate.value,
    endDate: endDate.value,
    campaignIds: [...only],
    sortBy: campaignSortBy.value,
    sortDirection: campaignSortDirection.value,
  } : {
    page,
    pageSize: campaignPageSize.value,
    startDate: startDate.value,
    endDate: endDate.value,
    storeId: selectedStore.value,
    campaignType: selectedType.value,
    status: campaignStatus.value,
    pacingState: campaignPacingState.value,
    search: searchText.value,
    minSpend: cnyFilterToSource(minCampaignSpend.value),
    minOrders: minCampaignOrders.value,
    minRoi: minCampaignRoi.value,
    minUtilization: minCampaignUtilization.value,
    sortBy: campaignSortBy.value,
    sortDirection: campaignSortDirection.value,
  };
  const cacheKey = showLastPage<CampaignDataPage>("campaigns", input, (value) => { campaignDataPage.value = value; });
  const result = await campaignPageRequest.run(JSON.stringify(input), () =>
    window.api.tiktokGmvMax.getCampaignPage(input) as Promise<CampaignDataPage>,
  );
  if (!result.current) return;
  campaignDataLoading.value = false;
  if (result.status === "error") {
    errorText.value = (result.error as any)?.message || String(result.error);
    return;
  }
  campaignDataPage.value = result.value;
  rememberPage(cacheKey, result.value);
  campaignPage.value = result.value.page;
  loadedData.add("campaigns");
}

async function loadCreativePage(page = creativePage.value.page) {
  creativeLoading.value = true;
  errorText.value = "";
  const input = {
    page,
    pageSize: creativePage.value.pageSize,
    startDate: startDate.value,
    endDate: endDate.value,
    storeId: selectedStore.value,
    campaignId: creativeCampaign.value,
    source: creativeSource.value,
    state: creativeState.value,
    segment: creativeSegment.value === "all" ? undefined : creativeSegment.value,
    search: searchText.value,
    minSpend: cnyFilterToSource(minCreativeSpend.value),
    minOrders: minCreativeOrders.value,
    minRoi: minCreativeRoi.value,
    maxCpa: cnyFilterToSource(maxCreativeCpa.value),
    minCtr: minCreativeCtr.value,
    sortBy: creativeSortBy.value,
    sortDirection: creativeSortDirection.value,
  };
  const cacheKey = showLastPage<CreativePage>("creativePage", input, (value) => { creativePage.value = value; });
  const result = await creativePageRequest.run(JSON.stringify(input), () =>
    window.api.tiktokGmvMax.getCreativePage(input) as Promise<CreativePage>,
  );
  if (!result.current) return;
  creativeLoading.value = false;
  if (result.status === "error") {
    errorText.value = (result.error as any)?.message || String(result.error);
    return;
  }
  creativePage.value = result.value;
  rememberPage(cacheKey, result.value);
  loadedData.add("creatives:page");
}

async function loadListEntryPage(page = listEntryPage.value.page) {
  listEntryLoading.value = true;
  const input = {
    page,
    pageSize: listEntryPage.value.pageSize,
    storeId: selectedStore.value,
    campaignId: creativeCampaign.value,
    mode: listEntryMode.value,
    entityType: "creative" as const,
    search: listEntrySearch.value,
  };
  const cacheKey = showLastPage<ListEntryPage>("listEntryPage", input, (value) => { listEntryPage.value = value; });
  const result = await listEntryPageRequest.run(JSON.stringify(input), () =>
    window.api.tiktokGmvMax.getListEntryPage(input) as Promise<ListEntryPage>,
  );
  if (!result.current) return;
  listEntryLoading.value = false;
  if (result.status === "error") {
    errorText.value = (result.error as any)?.message || String(result.error);
    return;
  }
  listEntryPage.value = result.value;
  rememberPage(cacheKey, result.value);
  loadedData.add("creatives:list");
}

async function loadProductPage(page = productPage.value.page) {
  productLoading.value = true;
  errorText.value = "";
  const only = adFocus.value?.kind === "products" ? adFocus.value.ids : null;
  const input = only ? {
    page,
    pageSize: productPage.value.pageSize,
    startDate: startDate.value,
    endDate: endDate.value,
    productIds: [...only],
    sortBy: productSortBy.value,
    sortDirection: productSortDirection.value,
  } : {
    page,
    pageSize: productPage.value.pageSize,
    startDate: startDate.value,
    endDate: endDate.value,
    storeId: selectedStore.value,
    campaignId: productCampaign.value,
    state: productState.value,
    allocationState: productAllocation.value,
    search: searchText.value,
    minSpend: cnyFilterToSource(minProductSpend.value),
    minOrders: minProductOrders.value,
    minRoi: minProductRoi.value,
    minScore: minProductScore.value,
    sortBy: productSortBy.value,
    sortDirection: productSortDirection.value,
  };
  const cacheKey = showLastPage<ProductPage>("productPage", input, (value) => { productPage.value = value; countProductStates(input, value); });
  const result = await productPageRequest.run(JSON.stringify(input), () =>
    window.api.tiktokGmvMax.getProductPage(input) as Promise<ProductPage>,
  );
  if (!result.current) return;
  productLoading.value = false;
  if (result.status === "error") {
    errorText.value = (result.error as any)?.message || String(result.error);
    return;
  }
  productPage.value = result.value;
  countProductStates(input, result.value);
  rememberPage(cacheKey, result.value);
  loadedData.add("growth:products");
}

async function loadProductCostPage(page = productCostPage.value.page) {
  productCostLoading.value = true;
  const input = {
    page,
    pageSize: productCostPage.value.pageSize,
    storeId: selectedStore.value,
    campaignId: productCostCampaign.value,
    scope: productCostScope.value,
    completeness: productCostCompleteness.value,
    search: productCostSearch.value,
    sortBy: productCostSortBy.value,
    sortDirection: productCostSortDirection.value,
    startDate: startDate.value,
    endDate: endDate.value,
  };
  const cacheKey = showLastPage<ProductCostPage>("productCostPage", input, (value) => { productCostPage.value = value; });
  const result = await productCostPageRequest.run(
    JSON.stringify(input),
    () =>
      window.api.tiktokGmvMax.getProductCostPage(
        input,
      ) as Promise<ProductCostPage>,
  );
  if (!result.current) return;
  productCostLoading.value = false;
  if (result.status === "error") {
    errorText.value = (result.error as any)?.message || String(result.error);
    return;
  }
  productCostPage.value = result.value;
  rememberPage(cacheKey, result.value);
  loadedData.add("profit");
}

async function loadActionPage(page = actionPage.value.page) {
  actionLoading.value = true;
  errorText.value = "";
  const input = {
    page,
    pageSize: actionPage.value.pageSize,
    startDate: startDate.value,
    endDate: endDate.value,
    storeId: selectedStore.value,
    campaignId: actionCampaign.value,
    status: actionStatus.value,
    actionType: actionType.value,
    risk: actionRisk.value,
    search: searchText.value,
    sortBy: actionSortBy.value,
    sortDirection: actionSortDirection.value,
  };
  const cacheKey = showLastPage<ActionPage>("actionPage", input, (value) => { actionPage.value = value; });
  const result = await actionPageRequest.run(JSON.stringify(input), () =>
    window.api.tiktokGmvMax.getActionPage(input) as Promise<ActionPage>,
  );
  if (!result.current) return;
  actionLoading.value = false;
  if (result.status === "error") {
    errorText.value = (result.error as any)?.message || String(result.error);
    return;
  }
  actionPage.value = result.value;
  rememberPage(cacheKey, result.value);
  loadedData.add("actions");
}

async function loadOutcomePage(page = outcomePage.value.page) {
  outcomeLoading.value = true;
  errorText.value = "";
  const input = {
    page,
    pageSize: outcomePage.value.pageSize,
    startDate: startDate.value,
    endDate: endDate.value,
    storeId: selectedStore.value,
    sortDirection: "desc" as const,
  };
  const cacheKey = showLastPage<OutcomePage>("outcomePage", input, (value) => { outcomePage.value = value; });
  const result = await outcomePageRequest.run(JSON.stringify(input), () =>
    window.api.tiktokGmvMax.getOutcomePage(input) as Promise<OutcomePage>,
  );
  if (!result.current) return;
  outcomeLoading.value = false;
  if (result.status === "error") {
    errorText.value = (result.error as any)?.message || String(result.error);
    return;
  }
  outcomePage.value = result.value;
  rememberPage(cacheKey, result.value);
  loadedData.add("growth:outcomes");
}

async function loadAuditPage(page = auditPage.value.page) {
  auditLoading.value = true;
  errorText.value = "";
  const input = {
    page,
    pageSize: auditPage.value.pageSize,
    startDate: startDate.value,
    endDate: endDate.value,
    storeId: selectedStore.value,
    campaignId: auditCampaign.value,
    status: auditStatus.value,
    action: auditAction.value,
    search: searchText.value,
    sortDirection: auditSortDirection.value,
  };
  const cacheKey = showLastPage<AuditPage>("auditPage", input, (value) => { auditPage.value = value; });
  const result = await auditPageRequest.run(JSON.stringify(input), () =>
    window.api.tiktokGmvMax.getAuditPage(input) as Promise<AuditPage>,
  );
  if (!result.current) return;
  auditLoading.value = false;
  if (result.status === "error") {
    errorText.value = (result.error as any)?.message || String(result.error);
    return;
  }
  auditPage.value = result.value;
  rememberPage(cacheKey, result.value);
  loadedData.add("audit");
}

function campaignScopeAvailable(campaignId: string) {
  if (campaignId === "all") return true;
  const campaign = dashboard.value.campaigns.find(
    (item) => item.id === campaignId,
  );
  return Boolean(
    campaign &&
    (selectedStore.value === "all" ||
      campaign.storeId === selectedStore.value) &&
    (selectedType.value === "all" ||
      campaign.campaignType === selectedType.value),
  );
}

function normalizeCampaignScopes() {
  if (!campaignScopeAvailable(creativeCampaign.value))
    creativeCampaign.value = "all";
  if (!campaignScopeAvailable(productCampaign.value))
    productCampaign.value = "all";
  if (!campaignScopeAvailable(productCostCampaign.value))
    productCostCampaign.value = "all";
  if (!campaignScopeAvailable(actionCampaign.value))
    actionCampaign.value = "all";
  if (!campaignScopeAvailable(auditCampaign.value)) auditCampaign.value = "all";
}

async function loadActiveData(resetPage: boolean) {
  if (activeTab.value === "sop") await loadSopWorkspace();
  if (activeTab.value === "campaigns" || activeTab.value === "overview")
    await loadCampaignPage(resetPage ? 1 : campaignPage.value);
  if (activeTab.value === "creatives")
    await loadCreativeContext(
      resetPage ? 1 : creativePage.value.page,
      resetPage ? 1 : listEntryPage.value.page,
    );
  if (activeTab.value === "growth")
    await Promise.all([
      loadProductPage(resetPage ? 1 : productPage.value.page),
      loadOutcomePage(resetPage ? 1 : outcomePage.value.page),
    ]);
  if (activeTab.value === "profit")
    await loadProductCostPage(resetPage ? 1 : productCostPage.value.page);
  if (activeTab.value === "actions")
    await loadActionPage(resetPage ? 1 : actionPage.value.page);
  if (activeTab.value === "audit")
    await loadAuditPage(resetPage ? 1 : auditPage.value.page);
}

async function refreshWorkspace(resetPage = false) {
  await loadDashboard();
  void loadAlerts();
  normalizeCampaignScopes();
  await loadActiveData(resetPage);
}

function setTypeFilter(type: string) {
  if (selectedType.value === type) return;
  selectedType.value = type;
  void applyDataFilters();
}
/** Any filter that narrows the data, shown so a remembered filter never hides rows silently. */
const filtersActive = computed(
  () =>
    searchText.value.trim() !== "" ||
    selectedType.value !== "all" ||
    campaignStatus.value !== "all" ||
    campaignPacingState.value !== "all",
);

/**
 * Store, type and search only narrow the current page, so they reload that page's data and leave the
 * (much slower) dashboard alone; date changes go through setDateRange, which refreshes everything.
 */
async function applyDataFilters() {
  await loadActiveData(true);
}

/* 从总览的提醒、商品抽屉点过来：只看那几个计划 / 商品。这时你存着的筛选先不用；动了任何一个筛选就回到平常的样子 */
const adFocus = ref<{ kind: "campaigns" | "products"; ids: string[] } | null>(null);
const adFocusShown = computed(() => (adFocus.value && activeTab.value === (adFocus.value.kind === "campaigns" ? "campaigns" : "growth") ? adFocus.value : null));
const adFocusText = computed(() => {
  const focus = adFocusShown.value;
  if (!focus) return "";
  const loading = focus.kind === "campaigns" ? campaignDataLoading.value : productLoading.value;
  const found = focus.kind === "campaigns" ? campaignDataPage.value.total : productPage.value.total;
  const key = focus.kind === "campaigns" ? "Campaigns" : "Products";
  return !loading && !found ? t(`gmvV2.filters.focusNo${key}`) : t(`gmvV2.filters.focus${key}`, { count: focus.kind === "campaigns" && !loading ? found : focus.ids.length });
});
watch(
  [selectedStore, selectedType, searchText, campaignStatus, campaignPacingState, minCampaignSpend, minCampaignOrders, minCampaignRoi, minCampaignUtilization, productCampaign, productState, productAllocation, minProductSpend, minProductOrders, minProductRoi, minProductScore],
  () => { adFocus.value = null; },
  { flush: "sync" },
);
function leaveAdFocus() {
  const kind = adFocus.value?.kind;
  adFocus.value = null;
  void (kind === "products" ? loadProductPage(1) : loadCampaignPage(1));
}

function toggleCampaignSort(field: typeof campaignSortBy.value) {
  if (campaignSortBy.value === field)
    campaignSortDirection.value =
      campaignSortDirection.value === "asc" ? "desc" : "asc";
  else {
    campaignSortBy.value = field;
    campaignSortDirection.value = field === "name" ? "asc" : "desc";
  }
  void loadCampaignPage(1);
}

function toggleCreativeSort(field: string) {
  if (creativeSortBy.value === field)
    creativeSortDirection.value =
      creativeSortDirection.value === "asc" ? "desc" : "asc";
  else {
    creativeSortBy.value = field;
    creativeSortDirection.value = field === "creativeName" ? "asc" : "desc";
  }
  void loadCreativePage(1);
}

function toggleProductSort(field: string) {
  if (productSortBy.value === field)
    productSortDirection.value =
      productSortDirection.value === "asc" ? "desc" : "asc";
  else {
    productSortBy.value = field;
    productSortDirection.value = field === "productName" ? "asc" : "desc";
  }
  void loadProductPage(1);
}

function toggleProductCostSort(field: string) {
  if (productCostSortBy.value === field)
    productCostSortDirection.value =
      productCostSortDirection.value === "asc" ? "desc" : "asc";
  else {
    productCostSortBy.value = field;
    productCostSortDirection.value = field === "productName" ? "asc" : "desc";
  }
  void loadProductCostPage(1);
}

function toggleActionSort(field: string) {
  if (actionSortBy.value === field)
    actionSortDirection.value =
      actionSortDirection.value === "asc" ? "desc" : "asc";
  else {
    actionSortBy.value = field;
    actionSortDirection.value =
      field === "status" || field === "actionType" ? "asc" : "desc";
  }
  void loadActionPage(1);
}

function toggleAuditSort() {
  auditSortDirection.value =
    auditSortDirection.value === "asc" ? "desc" : "asc";
  void loadAuditPage(1);
}

function sortMark(
  field: string,
  activeField: string,
  direction: "asc" | "desc",
) {
  if (field !== activeField) return "";
  return direction === "asc"
    ? t("gmvMaxActionData.ascending")
    : t("gmvMaxActionData.descending");
}

async function runAction(
  id: string,
  action: () => Promise<unknown>,
  message: string,
) {
  busyAction.value = id;
  notice.value = "";
  errorText.value = "";
  try {
    await action();
    notice.value = message;
    await refreshWorkspace(false);
    return true;
  } catch (error: any) {
    errorText.value = readableError(error);
    return false;
  } finally {
    busyAction.value = "";
  }
}

function readableError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || "");
  if (AUTH_EXPIRED_PATTERN.test(message)) return t("gmvV2.auth.expiredError");
  if (/GMV_MAX_SESSION_ITEM_UNSUPPORTED/i.test(message)) return t("gmvMaxRuntime.sessionItemUnsupported");
  if (/GMV_MAX_SESSION_IDENTITY_REQUIRED|Nil item_identity map/i.test(message)) return t("gmvMaxRuntime.sessionIdentityRequired");
  const pendingVerification = message.match(/GMV_MAX_ACTION_PENDING_VERIFICATION:(\w+)/i);
  if (pendingVerification) {
    const actionType = pendingVerification[1].toLowerCase();
    const key = actionType === "creative"
      ? "gmvMaxRuntime.creativeVerificationPending"
      : actionType === "session"
        ? "gmvMaxRuntime.sessionVerificationPending"
        : "gmvMaxRuntime.actionVerificationPending";
    return t(key);
  }
  const shadowDays = message.match(/GMV_MAX_SHADOW_DAYS_REQUIRED:(\d+):(\d+)/i);
  if (shadowDays) {
    return t("gmvMaxRuntime.shadowDaysRequired", {
      completed: Number(shadowDays[1]),
      remaining: Number(shadowDays[2]),
    });
  }
  if (/Hero SKU is required/i.test(message)) return t("gmvMaxSop.start.hint");
  if (/campaign does not exist/i.test(message))
    return t("gmvMaxSop.errors.campaignRequired");
  return message.replace(
    /^Error invoking remote method '[^']+': Error:\s*/i,
    "",
  );
}

const syncProgressTitle = computed(() =>
  t(
    `gmvMaxSyncProgress.${syncProgress.value?.action === "catalog" ? "catalogTitle" : "dataTitle"}`,
  ),
);
const syncNeedsRecovery = computed(
  () =>
    syncProgress.value?.status === "failed" ||
    syncProgress.value?.status === "interrupted",
);
const syncProgressDescription = computed(() => {
  if (!syncProgress.value) return "";
  if (syncProgress.value.status === "interrupted")
    return t("gmvMaxIssueResolutions.items.sync_interrupted.reason");
  if (
    syncProgress.value.phase === "delivery" ||
    syncProgress.value.phase === "catalog"
  )
    return t(
      `gmvMaxSyncProgress.${syncProgress.value.action === "catalog" ? "catalogRunning" : "dataRunning"}`,
    );
  if (syncProgress.value.phase === "sop") return t("gmvMaxSyncProgress.sop");
  if (syncProgress.value.phase === "refresh")
    return t("gmvMaxSyncProgress.refreshing");
  return t(
    `gmvMaxSyncProgress.${syncProgress.value.phase}`,
    syncProgress.value.message,
  );
});
const syncProgressSteps = computed(() => [
  t("gmvMaxSyncProgress.steps.prepare"),
  t(
    `gmvMaxSyncProgress.steps.${syncProgress.value?.action === "catalog" ? "catalog" : "data"}`,
  ),
  t("gmvMaxSyncProgress.steps.sop"),
  t("gmvMaxSyncProgress.steps.refresh"),
]);

const syncVisibleProgress = computed(() =>
  Math.round(syncDisplayProgress.value),
);

function stopSyncProgressAnimation() {
  if (syncProgressTimer) clearInterval(syncProgressTimer);
  syncProgressTimer = null;
}

function stopSyncProgressPolling() {
  if (syncProgressPollTimer) clearInterval(syncProgressPollTimer);
  syncProgressPollTimer = null;
  syncProgressPollJobId = "";
  syncProgressPollInFlight = false;
}

function applySyncProgress(progress: SyncProgressState) {
  const previousJobId = syncProgress.value?.jobId;
  if (previousJobId && previousJobId !== progress.jobId)
    syncDisplayProgress.value = Number(progress.progress) || 0;
  syncProgress.value = progress;
  syncDisplayProgress.value = Math.max(
    syncDisplayProgress.value,
    Number(progress.progress) || 0,
  );
  if (progress.status === "running") {
    startSyncProgressAnimation();
    if (progress.jobId) startSyncProgressPolling(progress.jobId);
    return;
  }
  stopSyncProgressAnimation();
  stopSyncProgressPolling();
  if (
    progress.status === "completed" &&
    progress.jobId &&
    syncCompletionHandledJobId !== progress.jobId
  ) {
    syncCompletionHandledJobId = progress.jobId;
    void refreshWorkspace(false);
    void loadAlerts(true);
    window.setTimeout(() => {
      if (
        syncProgress.value?.jobId === progress.jobId &&
        !syncDetailsOpen.value
      ) {
        syncProgress.value = null;
        syncDisplayProgress.value = 0;
      }
    }, 2400);
  }
}

async function pollSyncProgress() {
  const jobId = syncProgress.value?.jobId;
  if (
    !jobId ||
    syncProgressPollInFlight ||
    syncProgress.value?.status !== "running"
  )
    return;
  syncProgressPollInFlight = true;
  try {
    const progress = (await window.api.tiktokGmvMax.getSyncJob({
      jobId,
    })) as SyncProgressState | null;
    if (progress?.jobId === jobId) applySyncProgress(progress);
  } catch {
    // The event channel remains authoritative when polling is temporarily unavailable.
  } finally {
    syncProgressPollInFlight = false;
  }
}

function startSyncProgressPolling(jobId: string) {
  if (!jobId) return;
  if (syncProgressPollJobId === jobId && syncProgressPollTimer) return;
  stopSyncProgressPolling();
  syncProgressPollJobId = jobId;
  void pollSyncProgress();
  syncProgressPollTimer = setInterval(() => {
    void pollSyncProgress();
  }, 900);
}

function startSyncProgressAnimation() {
  stopSyncProgressAnimation();
  syncProgressTimer = setInterval(() => {
    const state = syncProgress.value;
    if (!state || state.status !== "running") return;
    const ceiling = syncProgressCeiling(state.progress);
    if (syncDisplayProgress.value < ceiling)
      syncDisplayProgress.value = Math.min(
        ceiling,
        syncDisplayProgress.value + 1,
      );
  }, 450);
}

function syncStepClass(index: number) {
  const state = syncProgress.value;
  if (!state) return "";
  if (state.status === "completed" || index < state.current)
    return "is-complete";
  if (index === state.current)
    return state.status === "failed" || state.status === "interrupted"
      ? "is-failed"
      : "is-active";
  return "";
}

async function runSyncAction(actionId: SyncActionId, message: string) {
  if (busyAction.value) return false;
  busyAction.value = actionId;
  notice.value = "";
  errorText.value = "";
  const action = actionId === "sync-catalogs" ? "catalog" : "data";
  syncProgress.value = {
    action,
    status: "running",
    phase: "preparing",
    message: "",
    current: 0,
    total: 4,
    progress: 5,
  };
  syncDisplayProgress.value = 5;
  syncCompletionHandledJobId = "";
  startSyncProgressAnimation();
  try {
    const started = (await window.api.tiktokGmvMax.runSyncJob({ action })) as
      Partial<SyncProgressState> | undefined;
    if (started?.jobId)
      applySyncProgress({
        ...syncProgress.value,
        ...started,
        action,
      } as SyncProgressState);
    notice.value = message;
    return true;
  } catch (error: any) {
    errorText.value = error?.message || String(error);
    if (syncProgress.value)
      syncProgress.value = {
        ...syncProgress.value,
        status: "failed",
        phase: "failed",
        error: errorText.value,
      };
    stopSyncProgressAnimation();
    return false;
  } finally {
    busyAction.value = "";
  }
}

function dismissSyncFailure() {
  if (!syncNeedsRecovery.value) return;
  stopSyncProgressAnimation();
  stopSyncProgressPolling();
  syncProgress.value = null;
}

function retrySync() {
  const actionId: SyncActionId =
    syncProgress.value?.action === "catalog" ? "sync-catalogs" : "sync";
  stopSyncProgressAnimation();
  stopSyncProgressPolling();
  syncProgress.value = null;
  void runSyncAction(
    actionId,
    actionId === "sync-catalogs"
      ? t("gmvMaxCatalog.synced")
      : t("gmvMax.messages.synced"),
  );
}

function connect() {
  void runAction(
    "connect",
    () => window.api.tiktokGmvMax.connect(),
    t("gmvMax.messages.connected"),
  );
}

function disconnect(connectionId: string) {
  void runAction(
    "disconnect",
    () => window.api.tiktokGmvMax.disconnect({ connectionId }),
    t("gmvMax.messages.disconnected"),
  );
}

function reconnect(connectionId: string) {
  void runAction(
    "reconnect",
    () => window.api.tiktokGmvMax.reconnect({ connectionId }),
    t("gmvMax.messages.connected"),
  );
}

function syncData() {
  void runSyncAction("sync", t("gmvMax.messages.synced"));
}

function syncCatalogs() {
  void runSyncAction("sync-catalogs", t("gmvMaxCatalog.synced"));
}

function evaluate() {
  void runAction(
    "evaluate",
    () => window.api.tiktokGmvMax.evaluate(),
    t("gmvMax.messages.evaluated"),
  );
}

async function optimizeCreatives() {
  busyAction.value = "optimize-creatives";
  notice.value = "";
  errorText.value = "";
  try {
    const result = (await window.api.tiktokGmvMax.evaluate({
      campaignId:
        creativeCampaign.value === "all" ? undefined : creativeCampaign.value,
      scope: "creative",
    })) as Recommendation[];
    const count = result.filter((item) =>
      ["creative", "session"].includes(String(item.actionType)),
    ).length;
    notice.value = t("gmvMaxCreativeOptimize.completed", { count });
    await refreshWorkspace(false);
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    busyAction.value = "";
  }
}

function analyzeGrowth() {
  void runAction(
    "analyze-growth",
    () => window.api.tiktokGmvMax.analyzeGrowth(),
    t("gmvMaxLearning.analyzed"),
  );
}

function approve(id: string) {
  void runAction(
    `approve:${id}`,
    () => window.api.tiktokGmvMax.approve({ id }),
    t("gmvMax.messages.approved"),
  );
}

function toggleActionSelection(item: Recommendation) {
  if (item.status !== "pending") return;
  selectedActionIds.value = selectedActionIds.value.includes(item.id)
    ? selectedActionIds.value.filter((id) => id !== item.id)
    : [...selectedActionIds.value, item.id];
}

function approveSelectedActions() {
  const ids = selectedActionIds.value;
  if (!ids.length || !batchRisk.value) return;
  void runAction(
    "approve-batch",
    async () => {
      await window.api.tiktokGmvMax.approveBatch({ ids });
      selectedActionIds.value = [];
    },
    t("gmvMaxOperations.batchApproved", { count: ids.length }),
  );
}

function setEmergencyStop(stopped: boolean) {
  void runAction(
    "emergency-stop",
    () => window.api.tiktokGmvMax.setEmergencyStop({ stopped }),
    stopped ? t("gmvMaxOperations.paused") : t("gmvMaxOperations.resumed"),
  );
}

function reject(id: string) {
  void runAction(
    `reject:${id}`,
    () => window.api.tiktokGmvMax.reject({ id }),
    t("gmvMax.messages.rejected"),
  );
}

function approvePortfolio(id: string) {
  void runAction(
    `approve-portfolio:${id}`,
    () => window.api.tiktokGmvMax.approvePortfolio({ id }),
    t("gmvMax.messages.approved"),
  );
}

function rejectPortfolio(id: string) {
  void runAction(
    `reject-portfolio:${id}`,
    () => window.api.tiktokGmvMax.rejectPortfolio({ id }),
    t("gmvMax.messages.rejected"),
  );
}

async function savePolicy(campaignId: string) {
  const draft = policyDrafts.value[campaignId];
  if (!draft) return;
  const saved = await runAction(
    `policy:${campaignId}`,
    () => window.api.tiktokGmvMax.savePolicy({ ...draft }),
    t("gmvMax.messages.policySaved"),
  );
  if (saved) closeDrawer();
}

function saveStoreCost(storeId: string) {
  const draft = storeCostDrafts.value[storeId];
  if (!draft) return;
  const payload = { ...draft };
  void runAction(
    `store-cost:${storeId}`,
    () => window.api.tiktokGmvMax.saveStoreCost(payload as any),
    t("gmvMax.messages.policySaved"),
  );
}
function saveProductCost() {
  if (!newProduct.value.storeId || !newProduct.value.productId) return;
  void runAction(
    "product-cost",
    () => window.api.tiktokGmvMax.saveProductCost(newProduct.value as any),
    t("gmvMax.messages.policySaved"),
  );
}
function saveRuleGroup() {
  if (!newRule.value.name) return;
  const payload = plainRuleGroupPayload(newRule.value);
  void runAction(
    "rule-group",
    () => window.api.tiktokGmvMax.saveRuleGroup(payload as any),
    t("gmvMax.messages.policySaved"),
  );
}
function bindRule(campaignId: string, ruleGroupId: string) {
  if (ruleGroupId)
    void runAction(
      `bind:${campaignId}`,
      () => window.api.tiktokGmvMax.bindRuleGroup({ campaignId, ruleGroupId }),
      t("gmvMax.messages.policySaved"),
    );
}
function saveListEntry() {
  if (!newListEntry.value.storeId || !newListEntry.value.entityId) return;
  void runAction(
    "list-entry",
    () => window.api.tiktokGmvMax.saveListEntry(newListEntry.value as any),
    t("gmvMax.messages.policySaved"),
  );
}
async function runBacktest() {
  busyAction.value = "backtest";
  notice.value = "";
  errorText.value = "";
  try {
    const result = (await window.api.tiktokGmvMax.backtest({
      days: 30,
    })) as Backtest;
    dashboard.value = {
      ...dashboard.value,
      backtests: [
        result,
        ...dashboard.value.backtests.filter((item) => item.id !== result.id),
      ].slice(0, 20),
    };
    notice.value = t("gmvMax.messages.evaluated");
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    busyAction.value = "";
  }
}
function openSetupStep(step: "connect" | "sync" | "cost" | "shadow") {
  if (step === "connect") connect();
  else if (step === "sync") syncData();
  else if (step === "cost") activeTab.value = "profit";
  else activeTab.value = "rules";
}
function rollback(id: string) {
  void runAction(
    `rollback:${id}`,
    () => window.api.tiktokGmvMax.rollback({ id }),
    t("gmvMax.messages.approved"),
  );
}
function saveNotification() {
  void runAction(
    "notification",
    () =>
      window.api.tiktokGmvMax.saveNotificationConfig(notificationDraft.value),
    t("gmvMax.messages.policySaved"),
  );
}

function clearFilters() {
  selectedStore.value = "all";
  selectedType.value = "all";
  searchText.value = "";
  campaignStatus.value = "all";
  campaignPacingState.value = "all";
  minCampaignSpend.value = undefined;
  minCampaignOrders.value = undefined;
  minCampaignRoi.value = undefined;
  minCampaignUtilization.value = undefined;
  creativeCampaign.value = "all";
  creativeSource.value = "all";
  creativeState.value = "all";
  creativeSegment.value = "all";
  minCreativeSpend.value = undefined;
  minCreativeOrders.value = undefined;
  minCreativeRoi.value = undefined;
  maxCreativeCpa.value = undefined;
  minCreativeCtr.value = undefined;
  listEntryMode.value = "all";
  listEntrySearch.value = "";
  productCampaign.value = "all";
  productState.value = "all";
  productAllocation.value = "all";
  minProductSpend.value = undefined;
  minProductOrders.value = undefined;
  minProductRoi.value = undefined;
  minProductScore.value = undefined;
  productCostCampaign.value = "all";
  productCostScope.value = "all";
  productCostCompleteness.value = "all";
  productCostSearch.value = "";
  actionStatus.value = "all";
  actionCampaign.value = "all";
  actionType.value = "all";
  actionRisk.value = "all";
  auditStatus.value = "all";
  auditCampaign.value = "all";
  auditAction.value = "";
  void applyDataFilters();
}

function restoreSavedFilters() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(FILTER_STORAGE_KEY) || "{}",
    ) as Record<string, unknown>;
    if (typeof saved.selectedStore === "string")
      selectedStore.value = saved.selectedStore;
    if (["all", "PRODUCT", "LIVE"].includes(String(saved.selectedType)))
      selectedType.value = String(saved.selectedType);
    if (typeof saved.searchText === "string")
      searchText.value = saved.searchText;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(saved.startDate || "")))
      startDate.value = String(saved.startDate);
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(saved.endDate || "")))
      endDate.value = String(saved.endDate);
  } catch {
    localStorage.removeItem(FILTER_STORAGE_KEY);
  }
}

function openPolicy(campaignId: string) {
  drawer.value = { kind: "policy", id: campaignId };
}
async function openCampaignWorkspace(campaignId: string) {
  campaignWorkspaceLoading.value = true;
  campaignWorkspaceTab.value = "overview";
  drawer.value = { kind: "campaign", id: campaignId };
  try {
    campaignWorkspace.value =
      (await window.api.tiktokGmvMax.getCampaignWorkspace({
        campaignId,
        startDate: startDate.value,
        endDate: endDate.value,
      })) as CampaignWorkspace;
  } catch (error: any) {
    errorText.value = error?.message || String(error);
    closeDrawer();
  } finally {
    campaignWorkspaceLoading.value = false;
  }
}
function openCampaignCreatives(campaignId: string) {
  creativeCampaign.value = campaignId;
  activeTab.value = "creatives";
  void loadCreativeContext();
}

async function loadCreativeContext(page = 1, listPage = 1) {
  creativeExperimentWorkspace.value = null;
  const requests: Promise<unknown>[] = [
    loadCreativePage(page),
    loadListEntryPage(listPage),
  ];
  if (creativeCampaign.value !== "all") {
    requests.push(
      window.api.tiktokGmvMax
        .getCampaignWorkspace({
          campaignId: creativeCampaign.value,
          startDate: startDate.value,
          endDate: endDate.value,
        })
        .then((result) => {
          creativeExperimentWorkspace.value = result as CampaignWorkspace;
        }),
    );
  }
  await Promise.all(requests);
}
function openCampaignProducts(campaignId: string) {
  productCampaign.value = campaignId;
  activeTab.value = "growth";
  void loadProductPage(1);
}
function openAction(id: string) {
  drawer.value = { kind: "action", id };
}
function openCampaignRecommendations(campaignId: string) {
  drawer.value = { kind: "campaignRecommendations", id: campaignId };
}
function openStore(storeId: string) {
  drawer.value = { kind: "store", id: storeId };
}
function openRule(item?: RuleGroup) {
  const boundCampaignId = item
    ? dashboard.value.ruleBindings.find(
        (entry) => entry.ruleGroupId === item.id,
      )?.campaignId
    : undefined;
  const inferredStoreId = dashboard.value.campaigns.find(
    (campaign) => campaign.id === boundCampaignId,
  )?.storeId;
  const defaultStoreId =
    selectedStore.value !== "all"
      ? selectedStore.value
      : uniqueStores.value[0]?.storeId || "";
  ruleDraft.value = item
    ? { ...item, storeId: item.storeId || inferredStoreId || defaultStoreId }
    : {
        id: "",
        name: "",
        storeId: defaultStoreId,
        preset: "roi_guard",
        minRoi: "1",
        targetCpa: "0",
        creativeTestBudget: "0",
        profitSafetyMarginPercent: 15,
      };
  drawer.value = { kind: "rule", id: item?.id };
}
function openProduct(item?: ProductCost) {
  productDraft.value = item
    ? {
        ...item,
        variants: (item.variants || []).map((variant) => ({ ...variant })),
      }
    : {
        id: "",
        storeId: selectedStore.value === "all" ? "" : selectedStore.value,
        campaignId: "",
        productId: "",
        productName: "",
        sellingPrice: "",
        variants: [],
        currency: "",
        purchaseCost: "",
        firstMileCost: "",
        lastMileCost: "",
        warehousingCost: "",
        platformCommissionRate: "",
        creatorCommissionRate: "",
        expectedReturnRate: "",
        returnLossRate: "",
      };
  drawer.value = { kind: "product", id: item?.id };
}
async function openProductInsight(item: ProductInsight) {
  const existing = (await window.api.tiktokGmvMax.getProductCost({
    storeId: item.storeId,
    campaignId: item.campaignId,
    productId: item.productId,
  })) as ProductCost | null;
  openProduct(
    existing
      ? {
          ...existing,
          id: existing.campaignId === item.campaignId ? existing.id : "",
          campaignId: item.campaignId,
        }
      : {
          id: "",
          storeId: item.storeId,
          campaignId: item.campaignId,
          productId: item.productId,
          productName: item.productName || "",
          sellingPrice: "",
          currency: "",
          purchaseCost: "",
          firstMileCost: "",
          lastMileCost: "",
          warehousingCost: "",
          platformCommissionRate: "",
          creatorCommissionRate: "",
          expectedReturnRate: "",
          returnLossRate: "",
        },
  );
}
function closeDrawer() {
  drawer.value = { kind: null };
}

function addProductVariant() {
  const variants =
    productDraft.value.variants || (productDraft.value.variants = []);
  variants.push({
    id: `manual-${Date.now()}-${variants.length}`,
    name: "",
    sellingPrice: "",
    purchaseCost: "",
    firstMileCost: "",
    lastMileCost: "",
    warehousingCost: "",
    platformCommissionRate: "",
    creatorCommissionRate: "",
    expectedReturnRate: "",
    returnLossRate: "",
  });
}

/** 这个商品在店铺里的规格：进价要挂在规格编号上才算得进真实保本线 */
const productSpecs = ref<ProductSpec[]>([]);
watch(
  () => [drawer.value.kind, productDraft.value, productDraft.value.productId],
  () => void loadProductSpecs(),
);
async function loadProductSpecs() {
  const draft = productDraft.value;
  const productId = String(draft.productId || "").trim();
  productSpecs.value = [];
  if (drawer.value.kind !== "product" || !productId) return;
  let specs: ProductSpec[] = [];
  try {
    specs = (await window.api.tiktokGmvMax.getProductSpecs({ productId })) || [];
  } catch {
    // 读不到就还是手动填名字
  }
  if (productDraft.value !== draft || String(draft.productId || "").trim() !== productId) return;
  productSpecs.value = specs;
  draft.variants = linkSpecs(draft.variants || [], specs);
}

function variantSpecs(variant: ProductVariant) {
  const used = new Set((productDraft.value.variants || []).filter((item) => item !== variant).map((item) => item.skuId));
  return productSpecs.value.filter((item) => !used.has(item.skuId));
}

function pickVariantSpec(variant: ProductVariant, skuId: string) {
  const spec = productSpecs.value.find((item) => item.skuId === skuId);
  if (spec) Object.assign(variant, { skuId: spec.skuId, name: spec.name, sellerSku: spec.sellerSku });
}

function removeProductVariant(index: number) {
  productDraft.value.variants?.splice(index, 1);
}

function saveRuleDraft() {
  if (!ruleDraft.value.name.trim()) return;
  const payload = plainRuleGroupPayload(ruleDraft.value);
  void runAction(
    "rule-draft",
    () => window.api.tiktokGmvMax.saveRuleGroup(payload as any),
    t("gmvMax.messages.policySaved"),
  ).then(closeDrawer);
}

async function saveProductDraft() {
  if (!productDraft.value.storeId || !productDraft.value.productId) return;
  const payload = {
    ...productDraft.value,
    variants: (productDraft.value.variants || []).map((variant) => ({
      ...variant,
    })),
  };
  const saved = await runAction(
    "product-draft",
    () => window.api.tiktokGmvMax.saveProductCost(payload as any),
    t("gmvMaxSku.saved"),
  );
  if (saved) closeDrawer();
}

async function removeProduct(item: ProductCost) {
  if (!(await askConfirm(t("gmvMaxMature.removeCostConfirm"), { danger: true }))) return;
  void runAction(
    `remove-product:${item.id}`,
    () => window.api.tiktokGmvMax.removeProductCost({ id: item.id }),
    t("gmvMax.messages.policySaved"),
  );
}

async function removeRule(item: RuleGroup) {
  if (!(await askConfirm(t("gmvMaxMature.removeRuleConfirm"), { danger: true }))) return;
  void runAction(
    `remove-rule:${item.id}`,
    () => window.api.tiktokGmvMax.removeRuleGroup({ id: item.id }),
    t("gmvMax.messages.policySaved"),
  );
}

function removeListEntry(item: ListEntry) {
  void runAction(
    `remove-list:${item.id}`,
    () => window.api.tiktokGmvMax.removeListEntry({ id: item.id }),
    t("gmvMax.messages.policySaved"),
  );
}

function addCreativeToList(item: CreativeMetric, mode: "allow" | "deny") {
  const campaign = dashboard.value.campaigns.find(
    (entry) => entry.id === item.campaignId,
  );
  if (!campaign) return;
  void runAction(
    `list:${item.creativeId}:${mode}`,
    async () => {
      await window.api.tiktokGmvMax.saveListEntry({
        storeId: campaign.storeId,
        campaignId: campaign.id,
        entityType: "creative",
        entityId: item.creativeId,
        label: item.creativeName || item.creativeId,
        mode,
      });
      if (mode === "deny")
        await window.api.tiktokGmvMax.evaluate({
          campaignId: campaign.id,
          scope: "creative",
        });
    },
    mode === "deny"
      ? t("gmvMaxCreativeOptimize.exclusionQueued")
      : t("gmvMax.messages.policySaved"),
  );
}

function setRuleBinding(campaignId: string, ruleGroupId: string) {
  const action = ruleGroupId
    ? () => window.api.tiktokGmvMax.bindRuleGroup({ campaignId, ruleGroupId })
    : () => window.api.tiktokGmvMax.unbindRuleGroup({ campaignId });
  void runAction(
    `bind:${campaignId}`,
    action,
    t("gmvMax.messages.policySaved"),
  );
}

async function loadSopProductOptions(campaignId: string) {
  const campaign = dashboard.value.campaigns.find(
    (item) => item.id === campaignId,
  );
  sopProductOptions.value = [];
  if (!campaign || campaign.campaignType !== "PRODUCT") return;
  sopProductLoading.value = true;
  try {
    const result = (await window.api.tiktokGmvMax.getProductPage({
      page: 1,
      pageSize: 100,
      startDate: startDate.value,
      endDate: endDate.value,
      campaignId,
      sortBy: "grossRevenue",
      sortDirection: "desc",
    })) as ProductPage;
    sopProductOptions.value = result.items;
    const selected =
      result.items.find(
        (item) => item.productId === sopStartDraft.value.productId,
      ) || result.items[0];
    sopStartDraft.value.productId = selected?.productId || "";
    sopStartDraft.value.productName = selected?.productName || "";
  } catch (error) {
    errorText.value = readableError(error);
  } finally {
    sopProductLoading.value = false;
  }
}

function selectSopProduct() {
  const selected = sopProductOptions.value.find(
    (item) => item.productId === sopStartDraft.value.productId,
  );
  sopStartDraft.value.productName = selected?.productName || "";
  errorText.value = "";
}

async function startSop() {
  const campaign = selectedSopCampaign.value;
  if (!campaign) {
    errorText.value = t("gmvMaxSop.errors.campaignRequired");
    return;
  }
  if (
    campaign.campaignType === "PRODUCT" &&
    !sopStartDraft.value.productId.trim()
  ) {
    errorText.value = t("gmvMaxSop.start.hint");
    return;
  }
  const started = await runAction(
    "start-sop",
    () =>
      window.api.tiktokGmvMax.startSop({
        campaignId: campaign.id,
        productId:
          campaign.campaignType === "PRODUCT"
            ? sopStartDraft.value.productId.trim()
            : undefined,
        productName:
          campaign.campaignType === "PRODUCT"
            ? sopStartDraft.value.productName.trim()
            : undefined,
        startDate: sopStartDraft.value.startDate,
        track: sopStartDraft.value.track || undefined,
        trackOverrideReason: sopStartDraft.value.track
          ? sopStartDraft.value.trackOverrideReason.trim()
          : undefined,
      }),
    t("gmvMaxSop.messages.started"),
  );
  if (started) sopLaunchExpanded.value = false;
}

async function overrideSopTrack(event: Event) {
  const sop = selectedSop.value;
  const select = event.target as HTMLSelectElement;
  if (!sop) return;
  const track = select.value as SopTrack;
  if (!track || track === sop.track) return;
  const reason = (await askText(t("gmvMaxMature.overrideReason")))?.trim();
  if (!reason) {
    select.value = sop.track || "";
    return;
  }
  void runAction(
    "override-sop-track",
    () =>
      window.api.tiktokGmvMax.updateSop({
        id: sop.id,
        track,
        trackOverrideReason: reason,
      }),
    t("gmvMaxMature.overrideSaved"),
  );
}

function toggleSopStatus() {
  if (!selectedSop.value) return;
  const status = selectedSop.value.status === "paused" ? "active" : "paused";
  void runAction(
    "update-sop",
    () =>
      window.api.tiktokGmvMax.updateSop({ id: selectedSop.value!.id, status }),
    t(`gmvMaxSop.messages.${status}`),
  );
}

function toggleSopAutomation() {
  if (!selectedSop.value) return;
  const automationEnabled = selectedSop.value.automationEnabled === false;
  void runAction(
    "toggle-sop-automation",
    () =>
      window.api.tiktokGmvMax.updateSop({
        id: selectedSop.value!.id,
        automationEnabled,
      }),
    t(
      `gmvMaxSopAutomation.${automationEnabled ? "enabledMessage" : "disabledMessage"}`,
    ),
  );
}

function changeSopAutomationMode(event: Event) {
  if (!selectedSop.value) return;
  const automationMode = (event.target as HTMLSelectElement).value as
    "diagnostic_only" | "draft_actions";
  void runAction(
    "change-sop-automation-mode",
    () =>
      window.api.tiktokGmvMax.updateSop({
        id: selectedSop.value!.id,
        automationMode,
      }),
    t("gmvMaxSopAutomation.modeSaved"),
  );
}

function runSopAutomation() {
  if (!selectedSop.value) return;
  void runAction(
    "run-sop-automation",
    () =>
      window.api.tiktokGmvMax.runSopAutomation({
        sopInstanceId: selectedSop.value!.id,
        force: true,
      }),
    t("gmvMaxSopAutomation.runCompleted"),
  );
}

function refreshCoachDecision() {
  if (!selectedSop.value) return;
  void runAction(
    "refresh-coach",
    () =>
      window.api.tiktokGmvMax.refreshCoachDecision({
        sopInstanceId: selectedSop.value!.id,
        force: true,
      }),
    t("gmvMaxCoach.refreshed"),
  );
}

function completeSopTask(task: SopTask) {
  void runAction(
    `complete-sop:${task.id}`,
    () => window.api.tiktokGmvMax.completeSopTask({ id: task.id }),
    t("gmvMaxSop.messages.taskCompleted"),
  );
}

function approveExperimentTask(task: SopTask) {
  const experiment = sopWorkspace.value.experiments.find(
    (item) => item.id === task.experimentId,
  );
  const recommendationId =
    task.recommendedAction === "rollback_roi"
      ? experiment?.rollbackRecommendationId
      : experiment?.recommendationId;
  if (!recommendationId) return;
  void runAction(
    `approve-experiment:${task.id}`,
    async () => {
      await window.api.tiktokGmvMax.approve({ id: recommendationId });
      return await window.api.tiktokGmvMax.completeSopTask({ id: task.id });
    },
    t("gmvMax.messages.approved"),
  );
}

function saveSupplementalMetrics() {
  const values = Object.fromEntries(
    Object.entries(supplementalDraft.value).filter(([, value]) =>
      String(value).trim(),
    ),
  ) as Record<string, unknown>;
  for (const field of ["autoBudgetEnabled", "inventoryReady", "liveReady"]) {
    if (values[field] === "true") values[field] = true;
    if (values[field] === "false") values[field] = false;
  }
  void runAction(
    "save-supplemental",
    () => window.api.tiktokGmvMax.saveSupplementalMetrics(values),
    t("gmvMaxSop.messages.metricsSaved"),
  );
}

async function importSupplementalMetrics(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  busyAction.value = "import-supplemental";
  notice.value = "";
  errorText.value = "";
  try {
    const result = (await window.api.tiktokGmvMax.importSupplementalMetrics({
      csv: await file.text(),
    })) as { imported: number };
    notice.value = t("gmvMaxSop.messages.metricsImported", {
      count: result.imported,
    });
    await loadSopWorkspace();
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    input.value = "";
    busyAction.value = "";
  }
}

async function exportCosts() {
  const content = (await window.api.tiktokGmvMax.exportProductCosts({
    storeId: selectedStore.value,
    campaignId: productCostCampaign.value,
    search: productCostSearch.value,
  })) as string;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([content], { type: "text/csv;charset=utf-8" }),
  );
  link.download = "gmv-max-product-costs.csv";
  link.click();
  URL.revokeObjectURL(link.href);
}

async function importCosts(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  busyAction.value = "import-costs";
  notice.value = "";
  errorText.value = "";
  try {
    const result = (await window.api.tiktokGmvMax.importProductCosts({
      csv: await file.text(),
      storeId: selectedStore.value,
      campaignId: productCostCampaign.value,
    })) as { imported: number };
    notice.value = t("gmvMaxCostData.importSuccess", {
      count: result.imported,
    });
    await loadDashboard();
    await loadProductCostPage(1);
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    input.value = "";
    busyAction.value = "";
  }
}

watch(activeTab, (value) => {
  // 去了别的页：不再只看那几个，账户总览等页面用的是同一份数据
  if (adFocus.value && value !== (adFocus.value.kind === "campaigns" ? "campaigns" : "growth")) {
    adFocus.value = null;
    loadedData.delete("campaigns");
    loadedData.delete("growth:products");
  }
  if (value === "sop") void loadSopWorkspace();
  // The account overview reads its period totals from the campaign page.
  if ((value === "campaigns" || value === "overview") && !loadedData.has("campaigns"))
    void loadCampaignPage(1);
  if (value === "creatives" && !loadedData.has("creatives:page"))
    void loadCreativePage(1);
  if (value === "creatives" && !loadedData.has("creatives:list"))
    void loadListEntryPage(1);
  if (value === "growth" && !loadedData.has("growth:products"))
    void loadProductPage(1);
  if (value === "growth" && !loadedData.has("growth:outcomes"))
    void loadOutcomePage(1);
  if (value === "profit" && !loadedData.has("profit"))
    void loadProductCostPage(1);
  if (value === "actions" && !loadedData.has("actions"))
    void loadActionPage(1);
  if (value === "audit" && !loadedData.has("audit")) void loadAuditPage(1);
});
watch(
  [sopLoading, sopRefreshing],
  ([isLoading, isRefreshing]) => {
    if (sopLoadingWatchdog) window.clearTimeout(sopLoadingWatchdog);
    if (!isLoading && !isRefreshing) return;
    sopLoadingWatchdog = window.setTimeout(() => {
      sopLoading.value = false;
      sopRefreshing.value = false;
      errorText.value = t("gmvMaxRuntime.workspaceTimeout");
    }, 16_000);
  },
  { immediate: true },
);
watch(selectedSopId, () => {
  const item = selectedSop.value;
  if (!item) return;
  const statDate = supplementalDraft.value.statDate;
  supplementalDraft.value = {
    campaignId: item.campaignId,
    productId: item.productId || "",
    statDate,
    refundAmount: "",
    netGmv: "",
    liveUv: "",
    liveStayRate: "",
    productClicks: "",
    addToCart: "",
    orders: "",
    paidOrders: "",
    productBudget: "",
    targetRoi: "",
    intradaySpend: "",
    deliveryMode: "",
    autoBudgetEnabled: "",
    inventoryReady: "",
    liveReady: "",
  };
  selectedSopVideoId.value = "";
  selectedSopVideoGrade.value =
    (["S", "A", "B", "C"] as SopVideoGrade[]).find((grade) =>
      selectedSopCreativeVideos.value.some((video) => video.grade === grade),
    ) || "S";
  sopVideoPage.value = 1;
  resetSopPanels();
});
watch([sopVideoSort, sopVideoPageSize], () => {
  sopVideoPage.value = 1;
  selectedSopVideoId.value = "";
});
watch(sopVideoPageCount, (count) => {
  if (sopVideoPage.value > count) changeSopVideoPage(count);
});
watch(selectedSopId, (value) => {
  if (value) localStorage.setItem(SOP_SELECTION_STORAGE_KEY, value);
  else localStorage.removeItem(SOP_SELECTION_STORAGE_KEY);
});
watch(
  () => sopStartDraft.value.campaignId,
  (campaignId) => {
    const campaign = dashboard.value.campaigns.find(
      (item) => item.id === campaignId,
    );
    if (campaign?.campaignType !== "PRODUCT") {
      sopStartDraft.value.productId = "";
      sopStartDraft.value.productName = "";
      sopProductOptions.value = [];
    }
    errorText.value = "";
    void loadSopProductOptions(campaignId);
  },
);
watch(campaignPageSize, () => void loadCampaignPage(1));
watch([selectedStore, selectedType, searchText, startDate, endDate], () => {
  localStorage.setItem(
    FILTER_STORAGE_KEY,
    JSON.stringify({
      selectedStore: selectedStore.value,
      selectedType: selectedType.value,
      searchText: searchText.value,
      startDate: startDate.value,
      endDate: endDate.value,
    }),
  );
});
watch(
  () => productDraft.value.storeId,
  (storeId) => {
    if (!productDraft.value.campaignId) return;
    const campaign = dashboard.value.campaigns.find(
      (item) => item.id === productDraft.value.campaignId,
    );
    if (!campaign || campaign.storeId !== storeId)
      productDraft.value.campaignId = "";
  },
);
onMounted(() => {
  restoreSavedFilters();
  void openCostFromRoute();
  openAdsFromRoute(true);
  window.addEventListener("keydown", handleWorkspaceKeydown);
  removeSyncProgressListener = window.api.tiktokGmvMax.onSyncProgress(
    (progress) => {
      applySyncProgress(progress as SyncProgressState);
    },
  );
  // Load only the visible overview first. SOP data is deferred until its tab is opened.
  void loadDashboard().then(() => {
    tabPrefetchTimer = window.setTimeout(() => {
      tabPrefetchTimer = null;
      void prefetchTabData();
    }, 1200);
  });
});
onUnmounted(() => {
  tabPrefetchRunId += 1;
  if (tabPrefetchTimer) window.clearTimeout(tabPrefetchTimer);
  tabPrefetchTimer = null;
  sopWorkspaceRequestId += 1;
  dashboardRequest.invalidate();
  campaignPageRequest.invalidate();
  creativePageRequest.invalidate();
  listEntryPageRequest.invalidate();
  productPageRequest.invalidate();
  productCostPageRequest.invalidate();
  actionPageRequest.invalidate();
  outcomePageRequest.invalidate();
  auditPageRequest.invalidate();
  if (sopLoadingWatchdog) window.clearTimeout(sopLoadingWatchdog);
  stopSyncProgressAnimation();
  stopSyncProgressPolling();
  window.removeEventListener("keydown", handleWorkspaceKeydown);
  removeSyncProgressListener?.();
  removeSyncProgressListener = null;
});
provide(GMV_WORKSPACE_KEY, {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  GmvActionsPage,
  GmvAuditPage,
  GmvCampaignsPage,
  GmvCreativesPage,
  GmvHelpPage,
  GmvOverviewPage,
  GmvPlanPage,
  GmvProductsPage,
  GmvProfitPage,
  GmvRulesPage,
  GmvSettingsPage,
  ShieldAlert,
  X,
  actionCampaign,
  actionLoading,
  actionPage,
  actionRisk,
  actionSortBy,
  actionSortDirection,
  actionStatus,
  actionType,
  actionTypeLabel,
  activeCalibrations,
  activeTab,
  actualSellingPriceLabel,
  addCreativeToList,
  alerts,
  approve,
  approveExperimentTask,
  approvePortfolio,
  approveSelectedActions,
  auditAction,
  auditCampaign,
  auditLoading,
  auditPage,
  auditSortDirection,
  auditStatus,
  auditView,
  auditViews,
  backtestStoreId,
  batchRisk,
  bindingForCampaign,
  busyAction,
  calibrationStateClass,
  campaignDataLoading,
  campaignDataPage,
  campaignIdentityCode,
  campaignName,
  campaignPacingState,
  campaignPage,
  campaignPageSize,
  campaignRoiTone,
  campaignSortBy,
  campaignSortDirection,
  campaignStatus,
  campaignStatuses,
  campaignStoreId,
  canExecute,
  capabilityRows,
  changeDecisionPage,
  changeSopAutomationMode,
  changeSopVideoPage,
  clearFilters,
  clearProductImage,
  closeSopDetail,
  coachEvidenceDetail,
  coachEvidenceMetricLabel,
  coachGuardrailLabel,
  coachPlanActionLabel,
  cockpitTodayPlan,
  cockpitTodayPlanDate,
  commandCenter,
  compactCampaignName,
  compareEnabled,
  completeSopTask,
  connect,
  connected,
  convertToCny,
  copySopIdentifier,
  createSopCreativeAction,
  creativeActionQueue,
  creativeCampaign,
  creativeExperimentWorkspace,
  creativeFunnel,
  creativeLoading,
  creativePage,
  creativeSignalSummary,
  creativeSortBy,
  creativeSortDirection,
  creativeSource,
  creativeState,
  creativeSegment,
  creativeVideoAvailable,
  creativeView,
  creatorPerformance,
  dailyFlow,
  dashboard,
  decisionPage,
  decisionPageCount,
  decisionPriorityFilter,
  decisionRowsByTypeAndStatus,
  decisionStatusFilter,
  decisionStoreFilter,
  decisionStoreOptions,
  decisionTypeFilter,
  desktopAlertsEnabled,
  disconnect,
  drawer,
  endDate,
  evaluate,
  executiveProfit,
  exportCosts,
  exportSupplementalTemplate,
  filtersActive,
  filteredActions,
  filteredAudits,
  filteredCalibrations,
  filteredCampaigns,
  filteredCreatives,
  filteredDecisionRows,
  filteredLearning,
  filteredOutcomes,
  filteredPortfolioPlans,
  filteredProductInsights,
  flowDateLabel,
  formatCny,
  formatCnyHint,
  formatDate,
  formatEvidenceRange,
  formatExchangeRate,
  formatInteger,
  formatMatureBaselineRoi,
  formatPercent,
  formatRoi,
  formatShortDate,
  groupedSopIssues,
  handleCommandCenterAction,
  handleGlobalSopIssue,
  handleSopIssue,
  helpCurrentObject,
  helpFocusIssueCode,
  hideBrokenSopImage,
  hideBrokenSopVideoCover,
  importCosts,
  importSupplementalMetrics,
  incompleteCreativeCostCount,
  isDecisionCampaignEnabled,
  issueActionLabel,
  issueForTask,
  issueText,
  learningSignalLabel,
  listEntryLoading,
  listEntryMode,
  listEntryPage,
  listEntrySearch,
  loadActionPage,
  loadAuditPage,
  loadCampaignPage,
  loadCreativeContext,
  loadCreativePage,
  loadListEntryPage,
  loadOutcomePage,
  loadProductCostPage,
  loadProductPage,
  loading,
  maxCreativeCpa,
  maxDailyCost,
  metricNumber,
  minCampaignOrders,
  minCampaignRoi,
  minCampaignSpend,
  minCampaignUtilization,
  minCreativeCtr,
  minCreativeOrders,
  minCreativeRoi,
  minCreativeSpend,
  minProductOrders,
  minProductRoi,
  minProductScore,
  minProductSpend,
  missingCreativeTestBudgetCount,
  moneyCostFields,
  moneyFilterDisabled,
  moneyInputValue,
  newRule,
  notificationDraft,
  openAction,
  openCampaignCreatives,
  openCampaignProducts,
  openCampaignRecommendations,
  openCampaignWorkspace,
  openCreativeVideo,
  openHelpIssue,
  openPolicy,
  openProduct,
  openStore,
  profitStoreRows,
  storeDefaultCostSet,
  profitKpis,
  setProductCostCompleteness,
  dashboardReady,
  openProductImage,
  openProductInsight,
  openRule,
  openSopCreativeVideo,
  openSopPicker,
  operationStatusLabel,
  optimizeCreatives,
  outcomeLoading,
  outcomePage,
  overrideSopTrack,
  pacingStates,
  pacingSummary,
  pacingTone,
  pagedCampaigns,
  pagedDecisionRows,
  pagedSopCreativeVideos,
  percentInputValue,
  percentage,
  performanceSummary,
  policyDrafts,
  policyMap,
  policyModeCounts,
  policyPresetLabel,
  portfolioStatusLabel,
  primarySopIssue,
  productAllocation,
  productCampaign,
  productCostCampaign,
  productCostComplete,
  productCostCompleteness,
  productCostLoading,
  productCostPage,
  productCostScope,
  productCostSearch,
  productCostSortBy,
  productCostSortDirection,
  productLoading,
  productPage,
  productSortBy,
  productSortDirection,
  productState,
  productStateClass,
  productStateCounts,
  provide,
  rateCostFields,
  recommendationActionLabel,
  recommendationConfidenceLabel,
  recommendationProjectionLabel,
  recommendationReasonLabel,
  reconnect,
  refreshCoachDecision,
  refreshWorkspace,
  reject,
  rejectPortfolio,
  removeListEntry,
  removeProduct,
  removeRule,
  rollback,
  runBacktest,
  runSopAutomation,
  saveNotification,
  saveStoreCost,
  saveSupplementalMetrics,
  scopedDecisionRows,
  searchText,
  selectFeatureTab,
  selectSopInstance,
  selectSopProduct,
  selectSopVideoGrade,
  selectedActionIds,
  selectedCoachDecision,
  selectedCoachProfile,
  selectedSop,
  selectedSopAutomationRun,
  selectedSopCampaign,
  selectedSopCompletedTasks,
  selectedSopCreativeVideo,
  selectedSopCreativeVideos,
  selectedSopId,
  selectedSopIssues,
  selectedSopPendingTasks,
  selectedSopTaskDate,
  selectedSopTasks,
  selectedSopVideoGrade,
  selectedSopVideoGradeItems,
  selectedSopVideoGradeSummary,
  selectedSopVideoId,
  selectedStore,
  selectedStoreLabel,
  selectedType,
  setTypeFilter,
  scopedDecisionSummary,
  setDecisionPriorityFilter,
  setDecisionStatusFilter,
  setDecisionStoreFilter,
  setDecisionTypeFilter,
  setDesktopAlerts,
  setEmergencyStop,
  setMoneyField,
  setPercentField,
  setRuleBinding,
  shortSopIdentifier,
  sopAutomationResult,
  sopAutomationSettingsExpanded,
  sopBulkToolsExpanded,
  sopCampaignOptions,
  sopCanStart,
  sopCompletedTasksExpanded,
  sopCreativeActionBlocked,
  sopDetailOpen,
  sopDetailTab,
  sopDnaExpanded,
  sopHistoryExpanded,
  sopIssueSummary,
  sopKeyMetricCards,
  sopLaunchExpanded,
  sopLoading,
  sopMetricCards,
  sopMetricsExpanded,
  sopPhases,
  sopProductLoading,
  sopProductOptions,
  sopRequiresHeroSku,
  sopStartDraft,
  sopStartRequirement,
  sopSupplementalExpanded,
  sopTaskDescription,
  sopTaskTitle,
  sopVideoAnalysis,
  sopVideoDuration,
  sopVideoPage,
  sopVideoPageCount,
  sopVideoPlayable,
  sopVideoSort,
  sopVideoSource,
  sopWorkspace,
  sortMark,
  startDate,
  startSop,
  statusClass,
  storeCnyRate,
  storeCostDrafts,
  storeHealth,
  storeProfitSummary,
  storeProfitValue,
  structuredValueLabel,
  supplementalDraft,
  supplementalMetricFields,
  syncData,
  t,
  te,
  todayDetailsExpanded,
  toggleActionSelection,
  toggleActionSort,
  toggleAuditSort,
  toggleCampaignSort,
  toggleCreativeSort,
  toggleProductCostSort,
  toggleProductSort,
  toggleSopAutomation,
  toggleSopStatus,
  uniqueStores,
  workspaceFreshness,
  // GmvCreativeVideoPreview
  closeCreativeVideo,
  creativeVideoPreview,
  openCreativeVideoExternal,
  // GmvProductImagePreview
  closeProductImage,
  imagePreview,
  // GmvSyncStatus
  AUTH_EXPIRED_PATTERN,
  dismissSyncFailure,
  errorText,
  readableError,
  reauthorize,
  retrySync,
  syncDetailsOpen,
  syncNeedsRecovery,
  syncProgress,
  syncProgressDescription,
  syncProgressDialog,
  syncProgressSteps,
  syncProgressTitle,
  syncStepClass,
  syncVisibleProgress,
  // GmvExternalOperationDialog
  closeExternalOperation,
  copyExternalChecklist,
  evidencePreview,
  externalOperationDraft,
  externalOperationIssue,
  openSellerCenter,
  selectExternalEvidence,
  submitExternalOperation,
  // GmvSopPicker
  closeSopPicker,
  filteredSopInstances,
  sopPickerDialog,
  sopPickerOpen,
  sopPickerOperationTone,
  sopPickerQuery,
  sopPickerSearch,
  sopPickerStatusTone,
  sopPickerStore,
  sopPickerStores,
  trapSopPickerFocus,
  // GmvWorkspaceDrawer
  addProductVariant,
  campaignWorkspace,
  campaignWorkspaceLoading,
  campaignWorkspaceSummary,
  campaignWorkspaceTab,
  campaignWorkspaceTabs,
  closeDrawer,
  inputText,
  productDraft,
  productDraftProfitPreview,
  productHasMultipleSkus,
  productHasCatalogRange,
  removeProductVariant,
  productSpecs,
  variantSpecs,
  pickVariantSpec,
  ruleDraft,
  savePolicy,
  saveProductDraft,
  saveRuleDraft,
  selectedAction,
  selectedCampaignRecommendations,
  selectedPolicyCampaign,
  selectedRecommendationCampaign,
  sourceMoneyValue,
  variantDraftProfitPreview,
});
</script>

<template>
  <main class="gmv-workspace gv-viz gv-skin" data-testid="gmv-max-workspace">
    <div
      :class="[
        'gmv-feature-layout',
        'is-topnav',
      ]"
      data-testid="gmv-feature-layout"
    >
      <GmvMaxTopNav
        :modules="workspaceModules"
        :settings-label="simpleMode ? undefined : t('gmvV2.nav.settings')"
        :academy-label="simpleMode ? undefined : t('gmvV2.nav.academy')"
        :active-tab="activeTab"
        :connected="connected && !authExpired"
        :ready="dashboardReady"
        :connection-label="authExpired ? t('gmvV2.auth.status') : connected ? t('gmvMaxHelp.connected') : t('gmvMaxHelp.disconnected')"
        :help-label="t('gmvMaxV2.navigation.help')"
        :simple="simpleMode"
        :simple-label="t('gmvV2.simple.mode.simple')"
        :pro-label="t('gmvV2.simple.mode.pro')"
        :mode-hint="simpleMode ? t('gmvV2.simple.mode.toProHint') : t('gmvV2.simple.mode.toSimpleHint')"
        @select="selectFeatureTab($event as TabId)"
        @help="selectFeatureTab('help')"
        @mode="setUiMode"
      >
        <template #tools>
          <GmvAlertsBell
            v-if="!simpleMode"
            :alerts="alerts"
            :desktop-enabled="desktopAlertsEnabled"
            @open="openAlertCampaign"
            @desktop="setDesktopAlerts"
          />
        </template>
      </GmvMaxTopNav>
      <div class="gmv-feature-content">
        <KmPageHead
          v-if="activeTab !== 'help'"
          class="vg-scope gmv-pagehead"
          data-testid="gmv-page-head"
          :title="pageMeta.title"
          :desc="pageMeta.subtitle"
          :icon="activeNavigationIcon"
        >
          <span class="gmv-pagehead__time" :title="`${t('gmvMaxTaskUi.updatedAt')} ${workspaceFreshness}`">
            <template v-if="dashboardReady">{{ workspaceFreshnessShort }}</template>
            <span v-else class="vg-skeleton gmv-pagehead__skel" />
          </span>
          <GmvDateRange
            v-if="DATE_RANGE_TABS.includes(activeTab)"
            :start-date="startDate"
            :end-date="endDate"
            :compare="compareEnabled"
            @change="setDateRange"
            @compare="setCompare"
          />
          <!-- 增长计划有自己的店铺筛选 -->
          <select
            v-if="activeTab !== 'sop'"
            v-model="selectedStore"
            class="vg-select gmv-pagehead__store"
            data-testid="gmv-store-select"
            :title="t('gmvMaxTaskUi.scope')"
            :aria-label="t('gmvMaxTaskUi.scope')"
            @change="applyDataFilters"
          >
            <option value="all">{{ t("gmvMaxConsole.allStores") }}</option>
            <option v-for="store in uniqueStores" :key="store.storeId" :value="store.storeId">{{ store.storeName }}</option>
          </select>
          <button
            v-if="connected"
            :class="[
              'gmv-button',
              dashboard.scheduler.emergencyStopped
                ? 'gmv-button--primary'
                : 'gmv-button--secondary',
            ]"
            data-testid="gmv-emergency-stop"
            v-need="'tiktokGmvMax.setEmergencyStop'"
            :disabled="!!busyAction"
            @click="setEmergencyStop(!dashboard.scheduler.emergencyStopped)"
          >
            <component
              :is="
                dashboard.scheduler.emergencyStopped
                  ? PlayCircle
                  : ShieldAlert
              "
              class="gmv-icon"
            />{{
              dashboard.scheduler.emergencyStopped
                ? t("gmvMaxOperations.resume")
                : t("gmvMaxOperations.stop")
            }}
          </button>
          <button
            class="gmv-button gmv-button--secondary"
            data-testid="gmv-refresh-workspace"
            :disabled="loading"
            @click="refreshWorkspace(false)"
          >
            <RefreshCw :class="['gmv-icon', { spin: loading }]" />{{
              t("gmvMax.actions.refresh")
            }}
          </button>
          <button
            v-if="connected"
            class="gmv-button gmv-button--primary"
            data-testid="gmv-sync-data"
            :disabled="!!busyAction"
            @click="syncData"
          >
            <Activity class="gmv-icon" />{{ t("gmvMax.actions.sync") }}
          </button>
          <button
            v-else-if="dashboardReady && isOwner()"
            class="gmv-button gmv-button--primary"
            :disabled="!!busyAction"
            @click="connect"
          >
            <Link2 class="gmv-icon" />{{ t("gmvMax.actions.connect") }}
          </button>
        </KmPageHead>

        <div v-if="notice" class="gmv-alert gmv-alert--success">
          <Check class="gmv-icon" />{{ notice }}
        </div>
        <div v-if="authExpired" class="gmv-alert gmv-alert--danger gmv-auth-banner" data-testid="gmv-auth-expired">
          <ShieldAlert class="gmv-icon" />
          <span>{{ t("gmvV2.auth.expired") }}</span>
          <button
            type="button"
            class="gmv-button gmv-button--primary"
            v-if="isOwner()"
            data-testid="gmv-reauthorize"
            :disabled="!!busyAction"
            @click="reauthorize"
          >
            <Link2 class="gmv-icon" />{{ t("gmvV2.auth.reauthorize") }}
          </button>
        </div>
        <div v-if="coverageNotice && !authExpired" class="gmv-alert gmv-alert--danger gmv-auth-banner" data-testid="gmv-coverage">
          <ShieldAlert class="gmv-icon" />
          <span>{{ coverageNotice }}。</span>
          <button
            type="button"
            class="gmv-button gmv-button--primary"
            v-if="isOwner()"
            :disabled="!!busyAction"
            @click="reauthorizeForStores"
          >
            <Link2 class="gmv-icon" />{{ t("gmvV2.auth.reauthorize") }}
          </button>
        </div>
        <div v-if="errorText" class="gmv-alert gmv-alert--danger">
          <X class="gmv-icon" />{{ errorText }}
        </div>
        <div
          v-if="compatibilityError.length"
          class="gmv-alert gmv-alert--warning"
        >
          <ShieldCheck class="gmv-icon" />{{
            t("gmvMax.compatibilityError", {
              tools: compatibilityError.join(", "),
            })
          }}
        </div>
        <div
          v-if="dashboard.scheduler.emergencyStopped"
          class="gmv-alert gmv-alert--danger"
          data-testid="gmv-emergency-alert"
        >
          <ShieldAlert class="gmv-icon" />{{ t("gmvMaxOperations.stopActive") }}
          {{ dashboard.scheduler.pausedReason }}
        </div>

        <section
          v-if="activeTab === 'settings' && setupProgress < 4"
          class="gmv-setup-guide"
          data-testid="gmv-setup-guide"
        >
          <header>
            <div>
              <span>{{ t("gmvMaxGuide.kicker") }}</span
              ><strong>{{ t("gmvMaxGuide.title") }}</strong>
            </div>
            <small>{{ setupProgress }} / 4</small>
          </header>
          <div class="gmv-setup-guide__steps">
            <button
              :class="{ 'is-complete': connected }"
              :disabled="connected || !!busyAction"
              @click="openSetupStep('connect')"
            >
              <CheckCircle2 /><span
                ><strong>{{ t("gmvMaxGuide.connect") }}</strong
                ><small>{{
                  connected
                    ? t("gmvMaxGuide.done")
                    : t("gmvMaxGuide.connectAction")
                }}</small></span
              >
            </button>
            <button
              :class="{
                'is-complete':
                  dashboard.campaigns.length > 0 &&
                  dashboard.catalog.products > 0,
              }"
              :disabled="!connected || !!busyAction"
              @click="openSetupStep('sync')"
            >
              <CheckCircle2 /><span
                ><strong>{{ t("gmvMaxGuide.sync") }}</strong
                ><small>{{
                  dashboard.campaigns.length > 0 &&
                  dashboard.catalog.products > 0
                    ? t("gmvMaxGuide.done")
                    : t("gmvMaxGuide.syncAction")
                }}</small></span
              >
            </button>
            <button
              :class="{
                'is-complete': dashboard.catalog.configuredProducts > 0,
              }"
              :disabled="!connected"
              @click="openSetupStep('cost')"
            >
              <CheckCircle2 /><span
                ><strong>{{ t("gmvMaxGuide.cost") }}</strong
                ><small>{{
                  dashboard.catalog.configuredProducts > 0
                    ? t("gmvMaxGuide.done")
                    : t("gmvMaxGuide.costAction")
                }}</small></span
              >
            </button>
            <button
              :class="{ 'is-complete': dashboard.backtests.length > 0 }"
              :disabled="!connected"
              @click="openSetupStep('shadow')"
            >
              <CheckCircle2 /><span
                ><strong>{{ t("gmvMaxGuide.shadow") }}</strong
                ><small>{{
                  dashboard.backtests.length > 0
                    ? t("gmvMaxGuide.done")
                    : t("gmvMaxGuide.shadowAction")
                }}</small></span
              >
            </button>
          </div>
        </section>


        <details
          v-if="connected && activeTab === 'settings'"
          class="gmv-catalog-details"
          data-testid="gmv-catalog-strip"
        >
          <summary>
            <Database class="gmv-icon" /><span
              ><strong>{{ t("gmvMaxTaskUi.catalogDetails") }}</strong
              ><small>{{
                t("gmvMaxTaskUi.catalogSummary", {
                  products: dashboard.catalog.products,
                  videos: dashboard.catalog.videos,
                })
              }}</small></span
            ><ChevronDown class="gmv-icon" />
          </summary>
          <section class="gmv-catalog-strip">
            <div>
              <span>{{ t("gmvMaxCatalog.products") }}</span
              ><strong>{{ dashboard.catalog.products }}</strong>
            </div>
            <div>
              <span>{{ t("gmvMaxCatalog.configured") }}</span
              ><strong
                >{{ dashboard.catalog.configuredProducts }} /
                {{ dashboard.catalog.products }}</strong
              >
            </div>
            <div>
              <span>{{ t("gmvMaxCatalog.identities") }}</span
              ><strong>{{ dashboard.catalog.identities }}</strong>
            </div>
            <div>
              <span>{{ t("gmvMaxCatalog.videos") }}</span
              ><strong>{{ dashboard.catalog.videos }}</strong>
            </div>
            <div class="gmv-catalog-strip__time">
              <span>{{ t("gmvMaxCatalog.lastSync") }}</span
              ><strong>{{
                formatDate(
                  Math.max(
                    dashboard.catalog.lastProductSyncedAt || 0,
                    dashboard.catalog.lastCreativeSyncedAt || 0,
                  ),
                )
              }}</strong>
            </div>
            <button
              class="gmv-button gmv-button--secondary"
              data-testid="gmv-sync-catalogs"
              :disabled="!!busyAction"
              @click="syncCatalogs"
            >
              <Film class="gmv-icon" />{{ t("gmvMaxCatalog.sync") }}
            </button>
          </section>
        </details>

        <section
          v-if="
            taskSummary.length && activeTab !== 'growth' && activeTab !== 'campaigns' && activeTab !== 'creatives'
          "
          class="gmv-task-summary"
          data-testid="gmv-task-summary"
        >
          <article
            v-for="item in taskSummary"
            :key="item.label"
            :class="`is-${item.tone}`"
          >
            <span>{{ item.label }}</span
            ><strong>{{ item.value }}</strong
            ><small>{{ item.hint }}</small>
          </article>
        </section>

        <!-- 推广系列、商品两页的类型和搜索放在表格上方，其余带日期的页面用这一行 -->
        <div v-if="FILTER_ROW_TABS.includes(activeTab)" class="vg-scope vg-toolbar gmv-filterrow" data-testid="gmv-global-filters">
          <div class="gmv-am__seg" role="group" :aria-label="t('gmvV2.filters.type')" data-testid="gmv-type-filter">
            <button
              v-for="type in ['all', 'PRODUCT', 'LIVE']"
              :key="type"
              type="button"
              :class="{ 'is-active': selectedType === type }"
              @click="setTypeFilter(type)"
            >
              {{ type === "all" ? t("gmvMaxConsole.allTypes") : t(`gmvMax.types.${type.toLowerCase()}`) }}
            </button>
          </div>
          <label class="gmv-am__search">
            <Search />
            <input
              v-model="searchText"
              data-testid="gmv-global-search"
              :placeholder="t('gmvMaxConsole.search')"
              @keydown.enter="applyDataFilters"
            />
          </label>
          <button v-if="filtersActive" type="button" class="vg-btn vg-btn--sm vg-btn--ghost" data-testid="gmv-clear-filters" @click="clearFilters">
            {{ t("gmvV2.filters.clear") }}
          </button>
        </div>

        <div v-if="adFocusShown" class="vg-scope km-banner gmv-focus" role="status" data-testid="gmv-focus">
          <Filter :size="16" /><span>{{ adFocusText }}</span>
          <button type="button" class="vg-btn vg-btn--sm" data-testid="gmv-focus-all" @click="leaveAdFocus">{{ t(adFocusShown.kind === "campaigns" ? "gmvV2.filters.showAllCampaigns" : "gmvV2.filters.showAllProducts") }}</button>
        </div>

        <GmvV2Today
          v-if="activeTab === 'today'"
          :store-id="selectedStore"
          :cny-rate="marketCnyRate"
          :connected="connected"
          :ready="dashboardReady"
          :loading="loading || !!busyAction"
          :simple="simpleMode"
          @open-campaigns="openDiagnosis"
          @sync="syncData"
          @connect="connect"
        />
        <GmvV2Campaigns
          v-else-if="activeTab === 'diagnosis'"
          :store-id="selectedStore"
          :loading="loading || !!busyAction"
          :initial-code="diagnosisFilter"
          :simple="simpleMode"
        />
        <GmvV2Academy v-else-if="activeTab === 'academy'" :store-id="selectedStore" />
        <GmvOverviewPage v-if="activeTab === 'overview'" />

        <GmvPlanPage v-else-if="activeTab === 'sop'" />

        <GmvCampaignsPage v-else-if="activeTab === 'campaigns'" />

        <GmvProductsPage v-else-if="activeTab === 'growth'" />

        <GmvActionsPage v-else-if="activeTab === 'actions'" />

        <GmvRulesPage v-else-if="activeTab === 'rules'" />

        <GmvCreativesPage v-else-if="activeTab === 'creatives'" />

        <GmvProfitPage v-else-if="activeTab === 'profit'" />

        <GmvSettingsPage v-else-if="activeTab === 'settings'" />

        <GmvHelpPage v-else-if="activeTab === 'help'" />

        <GmvAuditPage v-else-if="activeTab === 'audit'" />
      </div>
    </div>

    <GmvWorkspaceDrawer />
    <GmvSopPicker />
    <GmvExternalOperationDialog />
    <GmvSyncStatus />
    <GmvProductImagePreview />
    <GmvCreativeVideoPreview />
  </main>
</template>
