import { CheckCircle2, TrendingUp, TrendingDown, Activity, Gauge } from 'lucide-vue-next'

export type TabId =
  | "today"
  | "diagnosis"
  | "academy"
  | "overview"
  | "sop"
  | "campaigns"
  | "growth"
  | "rules"
  | "creatives"
  | "profit"
  | "actions"
  | "audit"
  | "settings"
  | "help";

export type SyncActionId = "sync" | "sync-catalogs";

export type SyncProgressState = {
  jobId?: string;
  action: "data" | "catalog";
  status: "running" | "completed" | "failed" | "interrupted";
  phase: string;
  message: string;
  current: number;
  total: number;
  progress: number;
  error?: string;
  startedAt?: number;
  updatedAt?: number;
};

export type PolicyPreset = "roi_guard" | "balanced_growth" | "gmv_growth";

export type Connection = {
  id: string;
  name: string;
  state: string;
  expiresAt?: number;
  lastConnectedAt?: number;
  missingTools: string[];
  capabilities?: Record<string, boolean>;
  lastError?: string;
};

export type Binding = {
  id: string;
  connectionId: string;
  advertiserId: string;
  advertiserName: string;
  currency?: string;
  storeId: string;
  storeName: string;
  timezone?: string;
  campaignType: "PRODUCT" | "LIVE";
};

export type Campaign = {
  id: string;
  bindingId: string;
  storeId: string;
  name: string;
  campaignType: "PRODUCT" | "LIVE";
  operationStatus: string;
  budget: string;
  roasBid: string;
  promotionDaysEnabled: boolean;
  lastSyncedAt: number;
};

export type CampaignPageItem = Campaign & {
  binding: Binding | null;
  metrics: {
    cost: number;
    revenue: number;
    orders: number;
    roi: number;
    utilization: number;
    samples: number;
  };
  pacing: PacingDiagnostic | null;
  policy: Policy;
  profitGuard: ProfitGuard;
  learning: LearningSnapshot | null;
  recommendationCount: number;
  previousMetrics?: { cost: number; revenue: number; orders: number; roi: number } | null;
};

export type CampaignDataPage = {
  items: CampaignPageItem[];
  total: number;
  page: number;
  pageSize: number;
  startDate: string;
  endDate: string;
  summary: { cost: number; revenue: number; orders: number };
  previousStartDate?: string;
  previousEndDate?: string;
  previousSummary?: { cost: number; revenue: number; orders: number };
};

export type DailyMetric = {
  id: string;
  campaignId: string;
  storeId: string;
  statDate: string;
  cost: string;
  grossRevenue: string;
  roi: string;
  orders: string;
  budgetUtilization: string;
  syncedAt: number;
};

export type PacingDiagnostic = {
  campaignId: string;
  timezone: string;
  localDate: string;
  localTime: string;
  expectedSpendRatio: string;
  actualSpendRatio: string;
  paceRatio: string;
  currentCost: string;
  currentOrders: string;
  currentGrossRevenue: string;
  currentRoi: string;
  state: "normal" | "overspend" | "underspend" | "unstable";
  dataStable: boolean;
  reason: string;
  evaluatedAt: number;
  realtimeSignal?: {
    windowKey: string;
    windowIndex: 0 | 1 | 2 | 3;
    elapsedRatio: string;
    currentCost: string;
    currentGrossRevenue: string;
    currentOrders: string;
    currentRoi: string;
    baselineCost: string;
    baselineGrossRevenue: string;
    baselineOrders: string;
    baselineRoi: string;
    spendPaceRatio: string;
    revenuePaceRatio: string;
    orderPaceRatio: string;
    state: string;
    confirmedState: string;
    consecutiveSamples: number;
    confirmationRequired: number;
    stateConfirmed: boolean;
    dataFreshness: "fresh" | "stale" | "missing";
  };
};

export type Policy = {
  campaignId: string;
  preset: PolicyPreset;
  automationEnabled: boolean;
  minRoi: string;
  promotionAutoExecutionEnabled: boolean;
  targetCpa: string;
  creativeTestBudget: string;
  creativeExplorationSharePercent: number;
  minExplorationCreatives: number;
  winnerTrafficCapPercent: number;
  profitSafetyMarginPercent: number;
  budgetPermission: boolean;
  roiPermission: boolean;
  statusPermission: boolean;
  creativePermission: boolean;
  sessionPermission: boolean;
  shadowMode: boolean;
  pilotEnabled: boolean;
  pauseOnZeroOrders: boolean;
};

export type CostFields = {
  purchaseCost: string;
  firstMileCost: string;
  lastMileCost: string;
  warehousingCost: string;
  platformCommissionRate: string;
  creatorCommissionRate: string;
  expectedReturnRate: string;
  returnLossRate: string;
};

export type StoreCost = CostFields & {
  id: string;
  connectionId: string;
  advertiserId: string;
  storeId: string;
  currency?: string;
  timezone?: string;
  cnyExchangeRate?: string;
  exchangeRateUpdatedAt?: number;
  exchangeRateSource?: string;
  exchangeRateError?: string;
  /** 后台每花 1 块、店铺余额实际扣几块 */
  adFactor?: number;
};

export type ProductVariant = CostFields & {
  id: string;
  name: string;
  skuId?: string;
  sellerSku?: string;
  sellingPrice: string;
  currency?: string;
  inventory?: string;
};

export type ProductCost = CostFields & {
  id: string;
  storeId: string;
  campaignId?: string;
  /** 成本分页带回：区间内花费（店铺币种） */
  spend?: number;
  /** 成本分页带回：成本填全时的贡献毛利率（0~1） */
  marginRate?: number;
  productId: string;
  productName?: string;
  imageUrl?: string;
  categoryName?: string;
  inventory?: string;
  skuCount?: number;
  sellingPrice: string;
  catalogMinPrice?: string;
  catalogMaxPrice?: string;
  variants?: ProductVariant[];
  currency?: string;
  catalogStatus?: string;
  gmvMaxAdsStatus?: string;
  catalogSyncedAt?: number;
};

/** Plain-language creative segment computed from ad data (see main listCreativeMetricAggregatePage). */
export type CreativeSegment = "earning" | "average" | "no_orders" | "new";

export type CreativeMetric = {
  id: string;
  campaignId: string;
  storeId: string;
  creativeId: string;
  itemId?: string;
  itemGroupId?: string;
  creativeName?: string;
  source: string;
  statDate: string;
  cost: string;
  grossRevenue: string;
  roi: string;
  orders: string;
  cpa: string;
  ctr: string;
  conversionRate?: string;
  productImpressions?: string;
  productClicks?: string;
  play2sRate?: string;
  playDepth: string;
  play25Rate?: string;
  play50Rate?: string;
  play75Rate?: string;
  play100Rate?: string;
  status?: string;
  raw?: Record<string, unknown>;
};

export type CreativePerformance = CreativeMetric & {
  campaignName: string;
  days: number;
  creatorName: string;
  productName: string;
  productImageUrl?: string;
  authorizationType: string;
  authorizationStatus: string;
  conversionRate: string;
  play2sRate: string;
  label: "winner" | "testing" | "waste" | "watch";
  intelligenceState: CreativeInsight["state"];
  intelligenceScore: number;
  intelligenceRoiTrend: string;
  segment?: CreativeSegment;
};

export type CreativePage = {
  items: CreativePerformance[];
  total: number;
  page: number;
  pageSize: number;
  startDate: string;
  endDate: string;
  summary: { cost: number; revenue: number; orders: number; roi: number };
  segments?: Record<CreativeSegment, number>;
  overall?: { count: number; cost: number; revenue: number; orders: number; roi: number };
};

export type CreativeInsight = {
  id: string;
  campaignId: string;
  creativeId: string;
  state:
    "new" | "testing" | "winner" | "stable" | "fatigued" | "waste" | "blocked";
  score: number;
  recentRoi: string;
  previousRoi: string;
  roiTrendPercent: string;
  ctrTrendPercent: string;
  signals: string[];
  analyzedAt: number;
};

export type CreativeExperiment = {
  campaignId: string;
  state: "blocked" | "supply_needed" | "testing" | "ready" | "rotation_pending";
  measuredCreativeCount: number;
  activeCreativeCount: number;
  winnerCount: number;
  testingCount: number;
  fatiguedCount: number;
  wasteCount: number;
  targetPoolSize: number;
  missingCreativeCount: number;
  availableCandidateCount: number;
  testBudget: string;
  explorationBudget: string;
  explorationSharePercent: number;
  winnerTrafficCapPercent: number;
  candidate?: {
    creativeId: string;
    name?: string;
    status?: string;
    syncedAt: number;
  };
  retiring?: {
    creativeId: string;
    name?: string;
    state: CreativeInsight["state"];
    score: number;
    recentRoi: string;
  };
  pendingActionId?: string;
  signals: string[];
  evaluatedAt: number;
};

export type ProductInsight = {
  id: string;
  campaignId: string;
  storeId: string;
  productId: string;
  productName?: string;
  imageUrl?: string;
  categoryName?: string;
  inventory?: string;
  skuCount?: number;
  sellingPrice?: string;
  actualSellingPriceMin?: string;
  actualSellingPriceMax?: string;
  currency?: string;
  catalogStatus?: string;
  gmvMaxAdsStatus?: string;
  state:
    | "blocked"
    | "cold_start"
    | "testing"
    | "winner"
    | "scale_ready"
    | "stable"
    | "declining"
    | "losing";
  score: number;
  daysObserved: number;
  creativeCount: number;
  spend: string;
  grossRevenue: string;
  orders: string;
  roi: string;
  recentRoi: string;
  previousRoi: string;
  roiTrendPercent: string;
  profitEstimateAvailable: boolean;
  estimatedProfit: string;
  profitFloor: string;
  spendShare: string;
  revenueShare: string;
  allocationState: "starved" | "balanced" | "overfunded" | "blocked";
  recommendedAction:
    | "complete_costs"
    | "collect_data"
    | "test_creatives"
    | "scale"
    | "hold"
    | "reduce"
    | "exclude";
  protected: boolean;
  signals: string[];
  analyzedAt: number;
  promotionSeries?: Array<{
    campaignId: string;
    campaignName: string;
    state: ProductInsight["state"];
  }>;
};

export type ProductPage = {
  items: ProductInsight[];
  total: number;
  page: number;
  pageSize: number;
  startDate: string;
  endDate: string;
  summary: {
    spend: number;
    revenue: number;
    orders: number;
    estimatedProfit: number;
    roi: number;
    scaleReady: number;
    testing: number;
    atRisk: number;
    costBlocked: number;
  };
};

export type ProductCostPage = {
  items: ProductCost[];
  total: number;
  page: number;
  pageSize: number;
  summary: {
    campaignOverrides: number;
    storeDefaults: number;
    complete: number;
    incomplete: number;
    /** 缺成本、区间内又在花钱的记录数 */
    incompleteSpending?: number;
    /** 缺成本记录在区间内的花费，按店铺（店铺币种） */
    incompleteSpendByStore?: Record<string, number>;
    startDate?: string;
    endDate?: string;
  };
};

export type PortfolioPlan = {
  id: string;
  storeId: string;
  donorCampaignId?: string;
  receiverCampaignId?: string;
  status:
    | "proposed"
    | "approved"
    | "executing"
    | "executed"
    | "failed"
    | "rejected"
    | "blocked";
  transferAmount: string;
  donorBudgetBefore: string;
  donorBudgetAfter: string;
  receiverBudgetBefore: string;
  receiverBudgetAfter: string;
  projectedProfitDelta: string;
  confidence: number;
  budgetConserved: boolean;
  evidenceEndDate: string;
  reason: string;
  autoExecutable: boolean;
  analyzedAt: number;
  lastError?: string;
  rollbackApplied?: boolean;
};

export type StoreProfitSummary = {
  storeId: string;
  startDate: string;
  endDate: string;
  campaignCount: number;
  coveredCampaignCount: number;
  coveragePercent: number;
  spendCoveragePercent: number;
  exchangeRateCoveragePercent: number;
  spend: string;
  grossRevenue: string;
  orders: string;
  roi: string;
  profitEstimateAvailable: boolean;
  profitSource: "estimated" | "settled" | "unavailable";
  estimatedNetProfit: string;
  settledNetProfit?: string;
  profitMarginRate: string;
  capitalEfficiency: string;
  atRiskSpend: string;
  testSpend: string;
  scaleReadyCampaigns: number;
  blockedReasons: string[];
};

export type ProfitGuard = {
  complete: boolean;
  contributionMarginRate: string;
  breakEvenRoi: string;
  effectiveRoiFloor: string;
  productCount?: number;
  coveredProductCount?: number;
  productCoveragePercent?: number;
  uncoveredSpendShare?: string;
  reason?: string;
};

export type Backtest = {
  id: string;
  campaignId?: string;
  startDate: string;
  endDate: string;
  actionCount: number;
  scaleUpCount?: number;
  scaleDownCount?: number;
  holdCount?: number;
  blockedCount: number;
  startingBudget?: string;
  endingBudget?: string;
  stageTransitions?: number;
  productGateBlockCount?: number;
  productQualifiedDays?: number;
  productTestingDays?: number;
  productRiskDays?: number;
  productCostBlockedDays?: number;
  productEvidenceMissingDays?: number;
  projectedProfitDelta: string;
  details?: Record<string, unknown>;
  createdAt: number;
};

export type RuleGroup = {
  id: string;
  name: string;
  storeId?: string;
  preset: PolicyPreset;
  minRoi: string;
  targetCpa: string;
  creativeTestBudget: string;
  profitSafetyMarginPercent: number;
};

export type ListEntry = {
  id: string;
  storeId: string;
  campaignId?: string;
  entityType: "creative" | "product";
  entityId: string;
  label?: string;
  mode: "allow" | "deny";
};

export type ListEntryPage = {
  items: ListEntry[];
  total: number;
  page: number;
  pageSize: number;
};

export type Recommendation = {
  id: string;
  campaignId: string;
  kind: "scale_up" | "scale_down";
  status: string;
  risk: string;
  currentBudget: string;
  proposedBudget: string;
  currentRoasBid: string;
  proposedRoasBid: string;
  reason: string;
  projectedGmvDelta?: string;
  projectedNetProfitDelta?: string;
  projectionSource?: "modeled" | "unavailable";
  confidence?: number;
  blockedReasons?: string[];
  autoExecutable: boolean;
  actionPayload?: Record<string, unknown>;
  evidence: {
    startDate: string;
    endDate: string;
    totalOrders: string;
    averageRoi: string;
    averageBudgetUtilization: string;
    targetRoi: string;
    dataFreshness: string;
  };
  createdAt: number;
  lastError?: string;
  writeAttempted?: boolean;
  platformStateVerified?: boolean;
  retryAllowed?: boolean;
  actionType?: string;
  shadow?: boolean;
  originatedFromShadow?: boolean;
  remoteRequestId?: string;
  reversible?: boolean;
  profitGuard?: {
    complete: boolean;
    breakEvenRoi: string;
    effectiveRoiFloor: string;
    reason?: string;
  };
  calibration?: StrategyCalibration;
};

export const RECOMMENDATION_REASON_KEYS: Record<string, string> = {
  "Creative exhausted its test budget with zero orders for two complete days.":
    "creativeZeroOrders",
  "Creative ROI remained below 70 percent of the profit floor after at least three orders.":
    "creativeBelowProfitFloor",
  "Add a fresh replacement before removing a fatigued or waste creative.":
    "replacementRequired",
  "Supply a fresh creative to complete the exploration test pool.":
    "creativeSupplyRequired",
  "Creative ROI exceeded 120 percent of the profit floor and met the order threshold.":
    "creativeScaleReady",
  "Validation passed the profit and pacing thresholds; use a five percent learning step before full scaling.":
    "validationScaleReady",
  "ROI and budget utilization exceeded the scale threshold for two complete days.":
    "campaignScaleReady",
  "ROI remained below the protection threshold for two complete days.":
    "campaignBelowProtection",
  "Spend reached three target CPA units with zero orders.": "zeroOrderPause",
  "Intraday spend is materially ahead of the account-timezone pacing curve while efficiency is below the protected threshold.":
    "intradayOverspend",
  "Spend reached 1.5 target CPA units with zero orders.": "zeroOrderReduce",
};

export type Audit = {
  id: string;
  action: string;
  status: string;
  campaignId?: string;
  remoteRequestId?: string;
  error?: string;
  createdAt: number;
  completedAt?: number;
};

export type ActionPage = {
  items: Recommendation[];
  total: number;
  page: number;
  pageSize: number;
  startDate: string;
  endDate: string;
  summary: {
    pending: number;
    executed: number;
    failed: number;
    shadow: number;
  };
};

export type OutcomePage = {
  items: ActionOutcome[];
  total: number;
  page: number;
  pageSize: number;
  startDate: string;
  endDate: string;
  summary: {
    successful: number;
    successRate: number;
    averageRoiDeltaPercent: number;
    averageProfitDeltaPercent: number;
  };
};

export type AuditPage = {
  items: Audit[];
  total: number;
  page: number;
  pageSize: number;
  startDate: string;
  endDate: string;
  summary: { succeeded: number; failed: number; started: number };
};

export type CampaignWorkspace = {
  /** 按平台结算算的真实保本 ROI；算不出是 null */
  settlementBreakEven?: number | null;
  campaign: Campaign;
  binding: Binding | null;
  policy: Policy;
  profitGuard: ProfitGuard;
  learning: LearningSnapshot | null;
  pacing: PacingDiagnostic | null;
  dailyMetrics: DailyMetric[];
  creative: CreativePage;
  products: ProductPage;
  productCosts: ProductCostPage;
  actions: ActionPage;
  creativeExperiment: CreativeExperiment;
  creativeOutcomes: ActionOutcome[];
};

export type LifecycleStage =
  | "cold_start"
  | "exploration"
  | "validation"
  | "scaling"
  | "mature"
  | "declining"
  | "blocked";

export type LearningSnapshot = {
  id: string;
  campaignId: string;
  stage: LifecycleStage;
  previousStage?: LifecycleStage;
  confidence: number;
  score: number;
  daysObserved: number;
  recentOrders: string;
  recentRoi: string;
  roiTrendPercent: string;
  budgetUtilization: string;
  profitFloor: string;
  creativeCount: number;
  winningCreativeCount: number;
  measuredOutcomeCount: number;
  successfulOutcomeCount: number;
  signals: string[];
  recommendedFocus: string;
  analyzedAt: number;
};

export type SopTrack = "new_product" | "mature_product" | "live";

export type SopVideoGrade = "S" | "A" | "B" | "C";

export type SopVideoSort =
  "profit" | "score" | "roi" | "gmv" | "spend" | "orders" | "latest";

export type SopPhase =
  | "preparation"
  | "cold_start"
  | "scaling"
  | "matrix"
  | "factory"
  | "steady"
  | "recovery_diagnosis"
  | "single_variable_repair"
  | "controlled_scaling"
  | "second_generation_creatives"
  | "traffic_pool_expansion"
  | "stable_operations";

export type SopTask = {
  id: string;
  sopInstanceId: string;
  campaignId: string;
  localDate: string;
  scheduledTime: string;
  kind: string;
  title: string;
  description: string;
  resolutionCode?: string;
  executionMode: "internal" | "review" | "manual_external";
  status: "pending" | "completed" | "blocked" | "superseded";
  priority?: "P0" | "P1" | "P2";
  decisionSnapshotId?: string;
  experimentId?: string;
  recommendedAction?: string;
  completedAt?: number;
};

export type SopMetricSummary = {
  spend: string;
  gmv: string;
  roi: string;
  orders: string;
  aov: string;
  costPerOrder: string;
  ctr: string;
  cvr: string;
  creativeExplorationRate: string;
  winningCreativeCount: number;
  liveUvToOrderCvr: string;
  netGmv: string;
  netRoi: string;
  estimatedNetProfit: string;
  liveScore?: string;
  completeDays: number;
  consecutiveProfitableDays: number;
};

export type MatureBaseline = {
  startDate?: string;
  endDate?: string;
  reportedDays: number;
  deliveryDays: number;
  missingDays: number;
  spend: string;
  gmv: string;
  orders: string;
  roi: string;
};

export type MatureAssessment = {
  state: string;
  reasons: string[];
  lastReportDate?: string;
  lastDeliveryDate?: string;
  dataFreshness: "fresh" | "stale" | "missing";
  baseline30d: MatureBaseline;
  recent7d: MatureBaseline;
  previous7d: MatureBaseline;
  healthScore?: string;
  healthCoverage: string;
  dataCoverage: string;
  budgetUtilization?: string;
  velocityIndex?: string;
  recommendedAction: string;
  writeActionsAllowed: boolean;
  dataSources: Record<string, string>;
};

export type SopIssueResolution = {
  id: string;
  sopInstanceId: string;
  campaignId: string;
  productId?: string;
  code: string;
  severity: "must_fix" | "recommended" | "observing" | "resolved";
  resolutionMode:
    | "internal_route"
    | "approval"
    | "manual_external"
    | "manual_input"
    | "wait_sync";
  actionTarget:
    | "profit"
    | "supplemental"
    | "creatives"
    | "actions"
    | "sync"
    | "audit"
    | "seller_center"
    | "none";
  currentValue?: string;
  targetValue?: string;
  evidenceSource?: string;
  taskId?: string;
  interventionId?: string;
  recommendationId?: string;
  steps: string[];
  approvalRequired: boolean;
  rollbackSupported: boolean;
  manualCompletionAllowed: boolean;
  priorityScore?: number;
  productName?: string;
  campaignName?: string;
  storeName?: string;
};

export type EvidenceAttachment = {
  path: string;
  name: string;
  size: number;
  sha256: string;
  importedAt: number;
};

export type SopIntervention = {
  id: string;
  sopInstanceId: string;
  campaignId: string;
  productId?: string;
  kind: string;
  variable: string;
  beforeValue?: string;
  proposedValue?: string;
  taskId?: string;
  recommendationId?: string;
  executionMode: "approval" | "manual_external";
  status:
    "draft" | "pending_verification" | "observing" | "completed" | "cancelled";
  startedDate?: string;
  requiredDeliveryDays: number;
  observedDeliveryDays: number;
  actualValue?: string;
  completedAt?: number;
  evidenceNote?: string;
  screenshotRef?: string;
  evidenceAttachment?: EvidenceAttachment;
  verificationStatus?: "pending" | "verified" | "mismatch";
  verificationNote?: string;
};

export type SopInstance = {
  id: string;
  bindingId: string;
  campaignId: string;
  storeId: string;
  campaignType: "PRODUCT" | "LIVE";
  productId?: string;
  productName?: string;
  productImageUrl?: string;
  productCatalogStatus?: string;
  startDate: string;
  phase: SopPhase;
  status: "active" | "blocked" | "paused" | "completed";
  currentDay: number;
  blockers: string[];
  track?: SopTrack;
  trackSource?: "auto" | "manual";
  trackOverrideReason?: string;
  creationSource?: "manual" | "automatic";
  matureState?: string;
  lastDeliveryDate?: string;
  dataFreshness?: string;
  automationEnabled?: boolean;
  automationMode?: "diagnostic_only" | "draft_actions";
  lastAutomationAt?: number;
  nextAutomationAt?: number;
  lastAutomationResult?: string;
  campaignName: string;
  campaignOperationStatus: string;
  storeName: string;
  profitFloor: string;
  targetRoi: string;
  creativeGradeSummary: Record<"S" | "A" | "B" | "C", number>;
  metrics: SopMetricSummary;
  matureAssessment?: MatureAssessment;
  protectedWinnerCount: number;
  observationDaysRemaining: number;
  issueResolutions: SopIssueResolution[];
};

export type SupplementalMetric = {
  id: string;
  campaignId: string;
  storeId: string;
  productId?: string;
  statDate: string;
  source: "manual" | "csv" | "api";
  refundAmount?: string;
  netGmv?: string;
  liveUv?: string;
  liveStayRate?: string;
  productClicks?: string;
  addToCart?: string;
  orders?: string;
  paidOrders?: string;
  productBudget?: string;
  targetRoi?: string;
  intradaySpend?: string;
  deliveryMode?: string;
  autoBudgetEnabled?: boolean;
  inventoryReady?: boolean;
  liveReady?: boolean;
  updatedAt: number;
};

export type WinnerDna = {
  id: string;
  sopInstanceId: string;
  campaignId: string;
  creativeId: string;
  grade: "S" | "A" | "B" | "C";
  hook: string;
  opening: string;
  model: string;
  scene: string;
  product: string;
  pacing: string;
  offer: string;
  cta: string;
  sourceName?: string;
  draftProjectId?: string;
  draftStatus: "pending" | "created" | "failed";
  draftError?: string;
};

export type SopCreativeVideo = {
  id: string;
  sopInstanceId: string;
  campaignId: string;
  creativeId: string;
  productId?: string;
  name: string;
  grade: "S" | "A" | "B" | "C";
  source: string;
  authorizationType?: string;
  authorizationStatus?: string;
  deliveryStatus?: string;
  coverUrl?: string;
  videoUrl?: string;
  embedUrl?: string;
  externalUrl?: string;
  durationSeconds?: number;
  reportingStartDate?: string;
  reportingEndDate?: string;
  freshness: "fresh" | "stale" | "missing";
  syncedAt?: number;
  performance: {
    available: boolean;
    samples: number;
    days: number;
    spend?: string;
    gmv?: string;
    roi?: string;
    orders?: string;
    ctr?: string;
    cvr?: string;
    cpa?: string;
    play2sRate?: string;
    playDepth?: string;
  };
  intelligence: {
    state: CreativeInsight["state"];
    score: number;
    roiTrendPercent?: string;
    ctrTrendPercent?: string;
    signals: string[];
  };
  analysisCodes: string[];
};

export type SopAutomationRun = {
  id: string;
  sopInstanceId: string;
  campaignId: string;
  localDate: string;
  state: string;
  action: string;
  decision?: string;
  decisionContext?: string;
  status: "completed" | "skipped" | "failed";
  taskId?: string;
  interventionId?: string;
  recommendationId?: string;
  message: string;
  attempt?: number;
  nextRetryAt?: number;
  createdAt: number;
  updatedAt: number;
};

export type DecisionSnapshot = {
  id: string;
  sopInstanceId: string;
  campaignId: string;
  storeId: string;
  productId?: string;
  productName?: string;
  productImageUrl?: string;
  lifecycle: "cold_start" | "mature" | "declining";
  status: "S1" | "S2" | "S3" | "S4" | "S5" | "S6" | "S7";
  priority: "P0" | "P1" | "P2";
  healthScore?: string;
  healthCoverage: string;
  targetRoi: string;
  actualRoi: string;
  breakEvenRoi: string;
  marginalRoi?: string;
  spend: string;
  grossRevenue: string;
  budgetUtilization?: string;
  spendVelocity?: string;
  creativeConcentration?: string;
  recommendedAction: string;
  reasonCodes: string[];
  confidence: number;
  risk: "low" | "medium" | "high";
  ruleVersion: string;
  writeAllowed: boolean;
  blockedReasons: string[];
  evaluatedAt: number;
};

export type Experiment = {
  id: string;
  sopInstanceId: string;
  campaignId: string;
  productId?: string;
  recommendationId?: string;
  rollbackRecommendationId?: string;
  state: string;
  baselineTargetRoi: string;
  currentTargetRoi: string;
  proposedTargetRoi: string;
  marginalRoi?: string;
  updatedAt: number;
};

export type CoachProfile = {
  id: string;
  campaignId: string;
  storeId: string;
  productId?: string;
  productName?: string;
  historicalPeakGmv: string;
  historicalPeakRoi: string;
  recentBaselineGmv: string;
  recentBaselineRoi: string;
  currentGmv: string;
  currentRoi: string;
  breakEvenRoi: string;
  stage: string;
  stageLabel: string;
  recoveryRate?: string;
  recoveryScore?: string;
  scalePotential?: string;
  budgetUtilization?: string;
  roiTrendPercent?: string;
  stableDays: number;
  anomalyDays: number;
  updatedAt: number;
};

export type CoachEvidence = {
  metric: string;
  value: string;
  comparison: string;
  meaning: string;
};

export type CoachDecision = {
  diagnosis: string;
  stage: string;
  action: string;
  targetRoi?: string;
  budget?: string;
  evidence: CoachEvidence[];
  plan: Array<{
    day: 1 | 2 | 3;
    action: string;
    objective: string;
    targetRoi?: string;
    budget?: string;
    trigger?: string;
  }>;
  guardrails: string[];
  aiAvailable: boolean;
  generatedAt: number;
};

export type CoachRun = {
  id: string;
  campaignId: string;
  sopInstanceId?: string;
  productId?: string;
  status: string;
  model?: string;
  error?: string;
  decision?: CoachDecision;
  updatedAt: number;
};

export type SopWorkspace = {
  instances: SopInstance[];
  tasks: SopTask[];
  supplementalMetrics: SupplementalMetric[];
  winnerDna: WinnerDna[];
  creativeVideos: SopCreativeVideo[];
  interventions: SopIntervention[];
  automationRuns: SopAutomationRun[];
  latestSyncJob?: SyncProgressState;
  issueQueue: SopIssueResolution[];
  effectivenessSummary: {
    completed: number;
    improved: number;
    stable: number;
    declined: number;
    measured: number;
    improvementRate: number;
  };
  reminders: Array<{
    id: string;
    kind: string;
    sopInstanceId: string;
    campaignId: string;
    message: string;
  }>;
  freshnessSummary: { fresh: number; stale: number; missing: number };
  autoOnboarding: {
    eligibleCampaigns: number;
    managedCampaigns: number;
    automaticInstances: number;
    waitingForSalesData: number;
  };
  decisions: DecisionSnapshot[];
  experiments: Experiment[];
  productProfiles: CoachProfile[];
  coachRuns: CoachRun[];
  coachSummary: {
    normal: number;
    observing: number;
    actionRequired: number;
    suggestedActions: number;
  };
  decisionSummary: {
    total: number;
    p0: number;
    p1: number;
    p2: number;
    writeBlocked: number;
    activeExperiments: number;
  };
  generatedAt: number;
};

export type CommandCenterAction = {
  id: string;
  source: "issue" | "recommendation";
  campaignId: string;
  sopInstanceId?: string;
  storeId: string;
  storeName: string;
  currency: string;
  campaignName: string;
  productId?: string;
  productName?: string;
  severity: "must_fix" | "recommended" | "observing";
  category: "high_risk" | "high_opportunity" | "optimization" | "observing";
  priority?: "P0" | "P1" | "P2";
  score: number;
  reasonCode: string;
  reason: string;
  actionTarget: SopIssueResolution["actionTarget"];
  currentValue?: string;
  targetValue?: string;
  projectedGmvDelta?: string;
  projectedNetProfitDelta?: string;
  projectionSource: "modeled" | "unavailable";
  confidence?: number;
  status: "needs_action" | "pending_approval" | "failed" | "blocked" | "observing" | "completed";
  blockedReasons: string[];
  recommendationId?: string;
  taskId?: string;
  interventionId?: string;
  outcomeId?: string;
  observationDaysRemaining: number;
  evaluatedAt: number;
};

export type CommandCenter = {
  stores: Array<{ id: string; name: string }>;
  topActions: CommandCenterAction[];
  actionSummary: {
    mustFix: number;
    recommended: number;
    observing: number;
    pendingApproval: number;
    failed: number;
    total: number;
  };
  impactSummaryByCurrency: Array<{
    currency: string;
    actionCount: number;
    projectedGmvDelta: string;
    projectedNetProfitDelta: string;
  }>;
  resultSummary: {
    observing: number;
    improved: number;
    stable: number;
    declined: number;
    measured: number;
    waitingData: number;
  };
  generatedAt: number;
};

export type CockpitTodayPlanItem = {
  task: SopTask;
  instance: SopInstance;
  decision?: DecisionSnapshot;
};

export type ActionOutcome = {
  id: string;
  recommendationId: string;
  campaignId: string;
  actionType: "budget" | "roi" | "creative";
  kind: string;
  preRoi: string;
  postRoi: string;
  preEstimatedProfit: string;
  postEstimatedProfit: string;
  roiDeltaPercent: string;
  profitDeltaPercent: string;
  successful: boolean;
  operation?: "ADD" | "REMOVE" | "ROTATE";
  primaryCreativeId?: string;
  comparisonCreativeId?: string;
  preOrders?: string;
  postOrders?: string;
  preCtr?: string;
  postCtr?: string;
  preConversionRate?: string;
  postConversionRate?: string;
  prePlayDepth?: string;
  postPlayDepth?: string;
  measuredAt: number;
};

export type StrategyCalibration = {
  campaignId: string;
  kind: "scale_up" | "scale_down";
  source: "campaign" | "store" | "preset" | "none";
  sampleCount: number;
  successCount: number;
  successRate: number;
  averageProfitDeltaPercent: string;
  budgetStepMultiplier: number;
  confidence: number;
  state: "learning" | "conservative" | "neutral" | "accelerating";
  reason: string;
  analyzedAt: number;
};

export type DrawerState = {
  kind:
    | "campaign"
    | "campaignRecommendations"
    | "policy"
    | "rule"
    | "product"
    | "store"
    | "action"
    | null;
  id?: string;
};

export type Dashboard = {
  connection: Connection | null;
  connections: Connection[];
  bindings: Binding[];
  campaigns: Campaign[];
  dailyMetrics: DailyMetric[];
  pacingDiagnostics: PacingDiagnostic[];
  recommendations: Recommendation[];
  recommendationSummary?: { pending: number; executed: number; failed: number };
  policies: Policy[];
  audits: Audit[];
  storeCosts: StoreCost[];
  productCosts: ProductCost[];
  creativeMetrics: CreativeMetric[];
  creativeAssets: Array<{
    id: string;
    campaignId?: string;
    creativeId: string;
    kind: string;
    name?: string;
    status?: string;
    syncedAt: number;
    raw?: Record<string, unknown>;
  }>;
  ruleGroups: RuleGroup[];
  ruleBindings: Array<{ id: string; campaignId: string; ruleGroupId: string }>;
  listEntries: ListEntry[];
  sessions: unknown[];
  backtests: Backtest[];
  learningSnapshots: LearningSnapshot[];
  actionOutcomes: ActionOutcome[];
  strategyCalibrations: StrategyCalibration[];
  creativeInsights: CreativeInsight[];
  creativeInsightSummary?: {
    total: number;
    winners: number;
    fatigued: number;
    waste: number;
  };
  productInsights: ProductInsight[];
  profitGuards: Record<string, ProfitGuard>;
  portfolioPlans: PortfolioPlan[];
  storeProfitSummaries: StoreProfitSummary[];
  catalog: {
    products: number;
    configuredProducts: number;
    identities: number;
    videos: number;
    lastProductSyncedAt?: number;
    lastCreativeSyncedAt?: number;
  };
  notifications: Array<{
    id: string;
    eventType: string;
    status: string;
    error?: string;
    createdAt: number;
  }>;
  notificationConfig: {
    enabled: boolean;
    target?: string;
    dailySummaryEnabled: boolean;
  } | null;
  scheduler: {
    running: boolean;
    emergencyStopped: boolean;
    pausedReason?: string;
    lastRunAt?: number;
    lastSuccessfulRunAt?: number;
    nextRunAt?: number;
    consecutiveFailures: number;
    recoveryTaskCount: number;
    lastError?: string;
    updatedAt: number;
  };
};

export const FILTER_STORAGE_KEY = "videogenerate:gmv-max:filters:v1";

export const SOP_SELECTION_STORAGE_KEY = "videogenerate:gmv-max:sop-selection:v1";

export const DECISION_PAGE_SIZE = 10;

export type CoordinatedRequestResult<T> =
  | { status: "success"; value: T; current: boolean }
  | { status: "error"; error: unknown; current: boolean };

export function createLatestRequestCoordinator() {
  let sequence = 0;
  const inFlight = new Map<string, Promise<CoordinatedRequestResult<unknown>>>();

  return {
    run<T>(key: string, request: () => Promise<T>) {
      const existing = inFlight.get(key);
      if (existing) return existing as Promise<CoordinatedRequestResult<T>>;

      const requestSequence = ++sequence;
      const pending = Promise.resolve().then(request).then<CoordinatedRequestResult<T>, CoordinatedRequestResult<T>>(
        (value) => ({
          status: "success",
          value,
          current: requestSequence === sequence,
        }),
        (error) => ({
          status: "error",
          error,
          current: requestSequence === sequence,
        }),
      );
      inFlight.set(
        key,
        pending as Promise<CoordinatedRequestResult<unknown>>,
      );
      void pending.finally(() => {
        if (inFlight.get(key) === pending) inFlight.delete(key);
      });
      return pending;
    },
    invalidate() {
      sequence += 1;
      inFlight.clear();
    },
  };
}

/** Beginner mode shows only the four pages a new seller needs; pro mode shows every tool. */
export const SIMPLE_TABS: TabId[] = ["today", "diagnosis", "academy", "settings", "help"];

export function readUiMode(): "simple" | "pro" {
  try {
    return window.localStorage.getItem("gmv-ui-mode") === "pro" ? "pro" : "simple";
  } catch {
    return "simple";
  }
}

export const auditViews = ["execution", "results", "exceptions"] as const;

export const moneyCostFields: Array<keyof CostFields> = [
  "purchaseCost",
  "firstMileCost",
  "lastMileCost",
  "warehousingCost",
];

export const rateCostFields: Array<keyof CostFields> = [
  "platformCommissionRate",
  "creatorCommissionRate",
  "expectedReturnRate",
  "returnLossRate",
];

/** "Compare with the previous period" on data pages; remembered per machine. */
export function readCompare() {
  try {
    return window.localStorage.getItem("gmv-compare") !== "off";
  } catch {
    return true;
  }
}

/** Pages whose numbers follow the shared date range. */
/** 商品测试阶段，按「先放量、后处理」的顺序显示 */
export const PRODUCT_STATES: ProductInsight["state"][] = ["scale_ready", "winner", "stable", "testing", "cold_start", "declining", "losing", "blocked"];

export const DATE_RANGE_TABS: TabId[] = ["overview", "campaigns", "growth", "creatives", "profit"];

export const campaignWorkspaceTabs = [
  "overview",
  "creatives",
  "products",
  "automation",
] as const;

export const pacingStates = ["normal", "overspend", "underspend", "unstable"] as const;

/** TikTok authorization that no longer works (expired state, a rejected token, or a past expiry date). */
export const AUTH_EXPIRED_PATTERN = /authorization is required|GMV_MAX_AUTH_EXPIRED|UnauthorizedError|invalid_grant|invalid_token/i;

export function isDecisionCampaignEnabled(status?: string) {
  return ["ENABLE", "ENABLED", "ACTIVE", "RUNNING", "LIVE"].includes(
    String(status || "")
      .trim()
      .toUpperCase(),
  );
}

export function decisionLifecycle(item: {
  decision: DecisionSnapshot;
  instance: SopInstance;
}) {
  if (item.decision.blockedReasons.length || item.instance.status === "blocked")
    return "exception" as const;
  const status = String(item.instance.campaignOperationStatus || "")
    .trim()
    .toUpperCase();
  if (
    ["PAUSE", "PAUSED", "SUSPENDED"].includes(status) ||
    item.instance.status === "paused"
  )
    return "paused" as const;
  if (isDecisionCampaignEnabled(status)) return "running" as const;
  return "closed" as const;
}

export function metricNumber(value: unknown) {
  const parsed = Number(String(value ?? "").replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function optionalMetricNumber(value: unknown) {
  if (value === null || value === undefined || String(value).trim() === "")
    return null;
  const parsed = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatRoi(value: unknown) {
  const parsed = optionalMetricNumber(value);
  return parsed === null ? "-" : `${parsed.toFixed(2)}x`;
}

export function formatEvidenceDate(value: string) {
  const date = String(value || "").slice(0, 10);
  return date ? date.replace(/-/g, "/") : "-";
}

export function decimalInput(value: number, maximumFractionDigits = 4) {
  return value.toLocaleString("en-US", {
    useGrouping: false,
    maximumFractionDigits,
  });
}

export function percentInputValue(value: unknown) {
  const parsed = optionalMetricNumber(value);
  return parsed === null ? "" : decimalInput(parsed * 100, 2);
}

export function inputText(event: Event) {
  return (event.target as HTMLInputElement).value;
}

export function setPercentField(
  target: Record<string, unknown>,
  field: string,
  event: Event,
) {
  const value = inputText(event);
  const parsed = optionalMetricNumber(value);
  target[field] = parsed === null ? "" : decimalInput(parsed / 100, 6);
}

export function flowDateLabel(value: string) {
  return value.split(/[ T]/, 1)[0].slice(5);
}

export function flowLabel(utilization: string) {
  const value = metricNumber(utilization);
  if (value >= 1.1) return "fast";
  if (value > 0 && value < 0.55) return "slow";
  return "stable";
}

export function calibrationStateClass(state: StrategyCalibration["state"]) {
  if (state === "accelerating") return "is-success";
  if (state === "conservative") return "is-warning";
  if (state === "neutral") return "is-blue";
  return "is-neutral";
}

export function productStateClass(state: ProductInsight["state"]) {
  if (state === "scale_ready" || state === "winner") return "is-success";
  if (state === "testing" || state === "cold_start") return "is-blue";
  if (state === "declining" || state === "losing") return "is-warning";
  if (state === "blocked") return "is-danger";
  return "is-neutral";
}

export function compactCampaignName(name?: string) {
  const value = String(name || "").trim();
  const timestamp = value.match(/^(.*?)(?:[_-]\d{10,})$/)?.[1];
  return (timestamp || value).replace(/\s+/g, " ").trim() || "-";
}

export function campaignIdentityCode(name?: string) {
  const value = String(name || "").trim();
  return value.match(/(?:^|\s)(#\d+)\b/)?.[1] || value.slice(-12) || "-";
}

export function sopAutomationTaskCategory(task: SopTask) {
  const value = `${task.title} ${task.description}`.toLowerCase();
  if (value.includes("rollback")) return "rollback";
  if (value.includes("recovery") || value.includes("disabled reason"))
    return "recovery";
  if (value.includes("creative") || value.includes("winner")) return "creative";
  if (value.includes("budget")) return "budget";
  if (value.includes("roi") || value.includes("profit")) return "profit";
  if (value.includes("live")) return "live";
  return "review";
}

export function sopExternalTaskCode(task: SopTask) {
  if (task.executionMode !== "manual_external") return "";
  if (task.resolutionCode) return task.resolutionCode;
  const value = `${task.title} ${task.description}`.toLowerCase();
  if (value.includes("auto budget")) return "external_auto_budget";
  if (value.includes("promotion")) return "external_promotion_schedule";
  if (value.includes("max delivery") && value.includes("creation"))
    return "external_campaign_setup";
  if (value.includes("max delivery") || value.includes("target roi"))
    return "external_delivery_mode";
  return "external_manual_intervention";
}

export async function openSellerCenter() {
  await window.api.shell.openExternal("https://seller.tiktokglobalshop.com/");
}

export function evidencePreview(path?: string) {
  return path ? `vg://file?path=${encodeURIComponent(path)}` : "";
}

/** Maps the legacy is-* tone classes onto status tones that are safe from the app-wide is-* fills. */
export function dotTone(cls: string) {
  return (
    {
      "is-success": "gvt-good",
      "is-warning": "gvt-warning",
      "is-danger": "gvt-critical",
      "is-error": "gvt-critical",
      "is-blue": "gvt-info",
    } as Record<string, string>
  )[cls] || "gvt-neutral";
}

export function pacingTone(state: string) {
  return (
    { normal: "gvt-good", overspend: "gvt-critical", underspend: "gvt-warning", unstable: "gvt-serious" } as Record<string, string>
  )[state] || "gvt-neutral";
}

export function pacingIcon(state: string) {
  return ({ normal: CheckCircle2, overspend: TrendingUp, underspend: TrendingDown, unstable: Activity } as Record<string, unknown>)[state] || Gauge;
}

export function campaignRoiTone(campaign: { metrics: { samples?: number; cost: number; roi: number }; profitGuard: { complete: boolean; effectiveRoiFloor?: unknown } }) {
  if (!campaign.metrics.samples || campaign.metrics.cost <= 0 || !campaign.profitGuard.complete) return "gvt-neutral";
  return campaign.metrics.roi < metricNumber(campaign.profitGuard.effectiveRoiFloor as never) ? "gvt-critical" : "gvt-good";
}

export function statusClass(value: string) {
  if (
    ["connected", "executed", "succeeded", "ENABLE", "ACTIVE"].includes(value)
  )
    return "is-success";
  if (["failed", "error", "expired"].includes(value)) return "is-danger";
  if (["pending", "authorizing", "executing", "started"].includes(value))
    return "is-warning";
  return "is-neutral";
}

export function sopPickerOperationTone(value?: string) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();
  if (["enable", "enabled", "active", "running", "live"].includes(normalized))
    return "is-positive";
  if (
    [
      "disable",
      "disabled",
      "inactive",
      "paused",
      "stopped",
      "closed",
      "deleted",
    ].includes(normalized)
  )
    return "is-negative";
  if (["pending", "reviewing", "scheduled", "processing"].includes(normalized))
    return "is-warning";
  return "is-neutral";
}

export function sopPickerStatusTone(value: SopInstance["status"]) {
  if (value === "active" || value === "completed") return "is-positive";
  if (value === "blocked") return "is-negative";
  if (value === "paused") return "is-warning";
  return "is-neutral";
}

export function clearProductImage(item: { imageUrl?: string }) {
  item.imageUrl = undefined;
}

export function creativeVideoSource(item: CreativePerformance) {
  const raw = item.raw || {};
  const videoInfo =
    raw.video_info && typeof raw.video_info === "object"
      ? (raw.video_info as Record<string, unknown>)
      : {};
  const directUrl = [
    raw.preview_url,
    raw.video_url,
    raw.play_url,
    raw.download_url,
    videoInfo.preview_url,
    videoInfo.video_url,
    videoInfo.play_url,
    videoInfo.download_url,
  ]
    .map((value) => String(value || "").trim())
    .find((value) => /^https?:\/\//i.test(value));
  const videoId = [
    raw.video_id,
    raw.item_id,
    videoInfo.item_id,
    item.itemId,
    item.creativeId,
  ]
    .map((value) => String(value || "").trim())
    .find((value) => /^\d{10,24}$/.test(value));
  const externalUrl = videoId
    ? `https://www.tiktok.com/@_/video/${encodeURIComponent(videoId)}`
    : directUrl || "";
  if (directUrl) return { url: directUrl, externalUrl, embedded: false };
  return videoId
    ? {
        url: `https://www.tiktok.com/player/v1/${encodeURIComponent(videoId)}?autoplay=1&controls=1`,
        externalUrl,
        embedded: true,
      }
    : null;
}

export function creativeVideoAvailable(item: CreativePerformance) {
  return creativeVideoSource(item) !== null;
}

export function hideBrokenSopImage(event: Event) {
  (event.currentTarget as HTMLImageElement).hidden = true;
}

export function shortSopIdentifier(value?: string) {
  const normalized = String(value || "").trim();
  if (!normalized) return "-";
  return normalized.length > 14 ? `...${normalized.slice(-10)}` : normalized;
}

export function sopVideoPlayable(item: SopCreativeVideo) {
  return Boolean(item.videoUrl || item.embedUrl);
}

export function hideBrokenSopVideoCover(item: SopCreativeVideo) {
  item.coverUrl = undefined;
}

export function syncProgressCeiling(progress: number) {
  if (progress >= 100) return 100;
  if (progress >= 90) return 98;
  if (progress >= 70) return 86;
  if (progress >= 20) return 64;
  return 18;
}

export function plainRuleGroupPayload(rule: RuleGroup) {
  return JSON.parse(JSON.stringify(rule)) as RuleGroup;
}

export async function exportSupplementalTemplate() {
  const content =
    (await window.api.tiktokGmvMax.exportSupplementalMetricsTemplate()) as string;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([content], { type: "text/csv;charset=utf-8" }),
  );
  link.download = "gmv-max-sop-metrics-template.csv";
  link.click();
  URL.revokeObjectURL(link.href);
}
