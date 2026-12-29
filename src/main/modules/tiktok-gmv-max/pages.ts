import { gmvMaxRepo } from './sqlite'
import { buildGmvMaxStrategyCalibrations } from './calibration'
import { policyFor, dashboardDateRange, profitDataSnapshot, analyzeProductIntelligence } from './bindingSync'
import { latestLearningSnapshots, pacingDiagnostics, aggregatedCreativeMetricsForProfit, profitGuardFor } from './profitPacing'
import { text, isoDate } from './responseParsing'
import { resolveGmvMaxCreativeAsset } from './creativeAssets'
import { defaultGmvMaxPolicy, gmvMaxDecimal } from './optimizer'
import { realAdSpend } from './profit'
import { readAdCoverage } from './coverage'
import type { GmvMaxAuditRecord, GmvMaxRecommendation, GmvMaxProfitGuard, GmvMaxCampaign, GmvMaxLearningSnapshot } from './types'
import { analyzeGmvMaxCreativeIntelligence, buildGmvMaxPortfolioPlans } from './intelligence'

export function latestCreativeInsights(campaignIds?: string[]) {
  const latest = new Map<string, ReturnType<typeof gmvMaxRepo.listCreativeInsights>[number]>()
  const items = campaignIds?.length ? gmvMaxRepo.listCreativeInsightsForCampaigns(campaignIds) : gmvMaxRepo.listCreativeInsights()
  for (const item of items) {
    const key = `${item.campaignId}:${item.creativeId}:${item.itemGroupId || 'unscoped'}`
    if (!latest.has(key)) latest.set(key, item)
  }
  return [...latest.values()]
}

export function latestPortfolioPlans() {
  const plans = gmvMaxRepo.listPortfolioPlans()
  const latestByStore = new Map<string, number>()
  for (const item of plans) {
    if (!latestByStore.has(item.storeId)) latestByStore.set(item.storeId, item.analyzedAt)
  }
  return plans.filter((item) => latestByStore.get(item.storeId) === item.analyzedAt)
}

export function catalogStatus() {
  const products = gmvMaxRepo.listProductCosts().filter((item) => !item.campaignId)
  const assets = gmvMaxRepo.listCreativeAssets()
  const identities = assets.filter((item) => item.kind === 'identity')
  const videos = assets.filter((item) => item.kind === 'video')
  return {
    products: products.length,
    configuredProducts: products.filter((item) => Boolean(item.purchaseCost || item.platformCommissionRate || item.creatorCommissionRate)).length,
    identities: identities.length,
    videos: videos.length,
    lastProductSyncedAt: Math.max(0, ...products.map((item) => Number(item.catalogSyncedAt || 0))) || undefined,
    lastCreativeSyncedAt: Math.max(0, ...assets.map((item) => Number(item.syncedAt || 0))) || undefined,
  }
}

export function strategyCalibrations(now = Date.now()) {
  const campaigns = gmvMaxRepo.listCampaigns()
  return buildGmvMaxStrategyCalibrations({
    campaigns,
    policies: campaigns.map((campaign) => policyFor(campaign.id)),
    recommendations: gmvMaxRepo.listRecommendations(),
    outcomes: gmvMaxRepo.listActionOutcomes(),
    now,
  })
}

/** The period of the same length that ends the day before `range` starts. */
export function previousDateRange(range: { startDate: string; endDate: string }) {
  const day = 86_400_000
  const start = Date.parse(`${range.startDate}T00:00:00.000Z`)
  const end = Date.parse(`${range.endDate}T00:00:00.000Z`)
  const length = Math.round((end - start) / day) + 1
  const iso = (value: number) => new Date(value).toISOString().slice(0, 10)
  return { startDate: iso(start - length * day), endDate: iso(start - day) }
}

export function dateRangeEpoch(range: { startDate: string; endDate: string }) {
  const startAt = Date.parse(`${range.startDate}T00:00:00.000Z`)
  const endAt = Date.parse(`${range.endDate}T23:59:59.999Z`)
  return { startAt, endAt }
}

export function creativeField(raw: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = raw[key]
    if (value !== undefined && value !== null && String(value).trim()) return String(value).trim()
  }
  return '-'
}

export function creativePage(input?: {
  page?: number
  pageSize?: number
  startDate?: string
  endDate?: string
  storeId?: string
  campaignId?: string
  source?: string
  state?: string
  segment?: string
  search?: string
  minSpend?: number
  minOrders?: number
  minRoi?: number
  maxCpa?: number
  minCtr?: number
  sortBy?: string
  sortDirection?: 'asc' | 'desc'
}) {
  const range = dashboardDateRange(input, 30)
  const page = Math.max(1, Math.trunc(Number(input?.page) || 1))
  const pageSize = Math.min(100, Math.max(10, Math.trunc(Number(input?.pageSize) || 25)))
  const aggregatePage = gmvMaxRepo.listCreativeMetricAggregatePage(range.startDate, range.endDate, {
    page,
    pageSize,
    campaignIds: input?.campaignId && input.campaignId !== 'all' ? [input.campaignId] : undefined,
    storeId: input?.storeId,
    source: input?.source,
    state: input?.state,
    segment: input?.segment,
    search: input?.search,
    minSpend: input?.minSpend,
    minOrders: input?.minOrders,
    minRoi: input?.minRoi,
    maxCpa: input?.maxCpa,
    minCtr: input?.minCtr,
    sortBy: input?.sortBy,
    sortDirection: input?.sortDirection,
  })
  const grouped = aggregatePage.items
  const campaignIds = [...new Set(grouped.map((item) => item.sample.campaignId).filter(Boolean))]
  const storeIds = [...new Set(grouped.map((item) => item.sample.storeId).filter(Boolean))]
  const creativeIds = [...new Set(grouped.map((item) => item.sample.creativeId).filter(Boolean))]
  const campaigns = new Map(gmvMaxRepo.listCampaignsByIds(campaignIds).map((item) => [item.id, item]))
  const assets = gmvMaxRepo.listCreativeAssetsForScope({ storeIds, campaignIds, creativeIds })
  const insights = new Map(latestCreativeInsights(campaignIds).map((item) => [`${item.campaignId}:${item.creativeId}:${item.itemGroupId || 'unscoped'}`, item]))
  const learning = new Map(latestLearningSnapshots(campaignIds).map((item) => [item.campaignId, item]))
  const policies = new Map(campaignIds.map((campaignId) => [campaignId, policyFor(campaignId)]))
  // Most delivering videos have no synced cover; the product they sell gives the row a recognizable picture and name.
  const products = new Map(
    gmvMaxRepo.listProductImages(storeIds, grouped.map((item) => text(item.sample.itemGroupId)))
      .map((item) => [`${item.storeId}:${item.productId}`, item]),
  )

  const rows = grouped.map((group) => {
    const asset = resolveGmvMaxCreativeAsset(assets, group.sample)
    const raw = { ...(asset?.raw || {}), ...(group.sample.raw || {}) }
    const campaign = campaigns.get(group.sample.campaignId)
    const insight = insights.get(`${group.sample.campaignId}:${group.sample.creativeId}:${group.sample.itemGroupId || 'unscoped'}`)
    const product = products.get(`${group.sample.storeId}:${text(group.sample.itemGroupId)}`)
    const policy = policies.get(group.sample.campaignId) || defaultGmvMaxPolicy(group.sample.campaignId)
    const roi = group.cost > 0 ? group.revenue / group.cost : 0
    const cpa = group.orders > 0 ? group.cost / group.orders : 0
    const testBudget = Number(policy.creativeTestBudget) || 0
    const profitFloor = Number(learning.get(group.sample.campaignId)?.profitFloor || policy.minRoi) || 0
    const label = group.orders >= 3 && roi >= profitFloor ? 'winner' : group.orders === 0 && testBudget > 0 && group.cost >= testBudget ? 'waste' : group.orders < 3 && (testBudget <= 0 || group.cost < testBudget) ? 'testing' : 'watch'
    return {
      ...group.sample,
      creativeName: group.sample.creativeName || asset?.name,
      campaignName: campaign?.name || group.sample.campaignId,
      cost: String(group.cost),
      grossRevenue: String(group.revenue),
      orders: String(group.orders),
      roi: roi.toFixed(4),
      cpa: cpa.toFixed(4),
      ctr: group.ctr.toFixed(4),
      conversionRate: group.conversionRate.toFixed(4),
      play2sRate: group.play2sRate.toFixed(4),
      playDepth: group.playDepth.toFixed(4),
      days: group.days,
      creatorName: creativeField(raw, ['creator_name', 'user_name', 'identity_name', 'display_name']),
      productName: creativeField(raw, ['product_name', 'product_title', 'item_name']) === '-'
        ? product?.productName || group.sample.itemGroupId || '-'
        : creativeField(raw, ['product_name', 'product_title', 'item_name']),
      productImageUrl: /^https?:\/\//i.test(product?.imageUrl || '') ? product?.imageUrl : undefined,
      authorizationType: creativeField(raw, ['authorization_type', 'identity_type', 'source']),
      authorizationStatus: creativeField(raw, ['authorization_status', 'status', 'operation_status']),
      label,
      intelligenceState: insight?.state || 'testing',
      intelligenceScore: insight?.score || 0,
      intelligenceRoiTrend: insight?.roiTrendPercent || '0',
      segment: 'segment' in group ? group.segment : undefined,
      raw,
    }
  })
  const summary = aggregatePage.summary
  return {
    items: rows,
    total: aggregatePage.total,
    page,
    pageSize,
    startDate: range.startDate,
    endDate: range.endDate,
    summary: { ...summary, roi: summary.cost > 0 ? summary.revenue / summary.cost : 0 },
    // Only the fast aggregate query computes segments; the enriched (intelligence-state) query leaves them out.
    segments: 'segments' in aggregatePage ? aggregatePage.segments : undefined,
    overall: 'overall' in aggregatePage ? aggregatePage.overall : undefined,
  }
}

export function campaignDataPage(input?: {
  /** 只看这几个计划（从提醒点过来） */
  campaignIds?: string[]
  page?: number
  pageSize?: number
  startDate?: string
  endDate?: string
  storeId?: string
  campaignType?: string
  status?: string
  pacingState?: string
  search?: string
  minSpend?: number
  minOrders?: number
  minRoi?: number
  minUtilization?: number
  sortBy?: string
  sortDirection?: 'asc' | 'desc'
}) {
  const range = dashboardDateRange(input, 7)
  const page = Math.max(1, Math.trunc(Number(input?.page) || 1))
  const pageSize = Math.min(100, Math.max(10, Math.trunc(Number(input?.pageSize) || 20)))
  const only = input?.campaignIds?.length ? new Set(input.campaignIds.map(String)) : null
  const campaigns = gmvMaxRepo.listCampaigns().filter((item) => {
    if (only && !only.has(item.id)) return false
    if (input?.storeId && input.storeId !== 'all' && item.storeId !== input.storeId) return false
    if (input?.campaignType && input.campaignType !== 'all' && item.campaignType !== input.campaignType) return false
    if (input?.status && input.status !== 'all' && item.operationStatus !== input.status) return false
    return true
  })
  const campaignIds = campaigns.map((item) => item.id)
  const metrics = gmvMaxRepo.listMetricsRange(range.startDate, range.endDate, campaignIds)
  const metricsByCampaign = new Map<string, { cost: number; revenue: number; orders: number; roi: number; utilization: number; samples: number }>()
  for (const metric of metrics) {
    const current = metricsByCampaign.get(metric.campaignId) || { cost: 0, revenue: 0, orders: 0, roi: 0, utilization: 0, samples: 0 }
    current.cost += Number(metric.cost) || 0
    current.revenue += Number(metric.grossRevenue) || 0
    current.orders += Number(metric.orders) || 0
    current.utilization += Number(metric.budgetUtilization) || 0
    current.samples += 1
    current.roi = current.cost > 0 ? current.revenue / current.cost : 0
    metricsByCampaign.set(metric.campaignId, current)
  }
  for (const value of metricsByCampaign.values()) value.utilization = value.samples ? value.utilization / value.samples : 0
  // Same-length period right before the selected range, for "vs previous period" deltas.
  const previousRange = previousDateRange(range)
  const previousByCampaign = new Map<string, { cost: number; revenue: number; orders: number; roi: number }>()
  for (const metric of gmvMaxRepo.listMetricsRange(previousRange.startDate, previousRange.endDate, campaignIds)) {
    const current = previousByCampaign.get(metric.campaignId) || { cost: 0, revenue: 0, orders: 0, roi: 0 }
    current.cost += Number(metric.cost) || 0
    current.revenue += Number(metric.grossRevenue) || 0
    current.orders += Number(metric.orders) || 0
    current.roi = current.cost > 0 ? current.revenue / current.cost : 0
    previousByCampaign.set(metric.campaignId, current)
  }
  const pacingByCampaign = new Map(pacingDiagnostics(campaigns).map((item) => [item.campaignId, item]))
  const learningByCampaign = new Map(latestLearningSnapshots().map((item) => [item.campaignId, item]))
  const profitData = profitDataSnapshot(range, campaignIds, {
    creativeMetrics: aggregatedCreativeMetricsForProfit(range, campaignIds),
    dailyMetrics: metrics,
  })
  const recommendationCounts = gmvMaxRepo.pendingRecommendationCountsByCampaign()
  const query = String(input?.search || '').trim().toLowerCase()
  const rows = campaigns.map((campaign) => {
    const binding = profitData.bindingsById.get(campaign.bindingId) || null
    const summary = metricsByCampaign.get(campaign.id) || { cost: 0, revenue: 0, orders: 0, roi: 0, utilization: 0, samples: 0 }
    const pacing = pacingByCampaign.get(campaign.id) || null
    const utilization = pacing?.dataStable ? Number(pacing.actualSpendRatio) || 0 : summary.utilization
    const policy = policyFor(campaign.id)
    const profitGuard = profitGuardFor(campaign, policy, profitData)
    return {
      ...campaign,
      binding,
      metrics: { ...summary, utilization },
      pacing,
      policy,
      profitGuard,
      learning: learningByCampaign.get(campaign.id) || null,
      recommendationCount: recommendationCounts.get(campaign.id) || 0,
      previousMetrics: previousByCampaign.get(campaign.id) || null,
    }
  }).filter((item) => {
    if (input?.storeId && input.storeId !== 'all' && item.storeId !== input.storeId) return false
    if (input?.campaignType && input.campaignType !== 'all' && item.campaignType !== input.campaignType) return false
    if (input?.status && input.status !== 'all' && item.operationStatus !== input.status) return false
    if (input?.pacingState && input.pacingState !== 'all' && item.pacing?.state !== input.pacingState) return false
    if (query && !`${item.name} ${item.id} ${item.binding?.storeName || ''} ${item.binding?.advertiserName || ''}`.toLowerCase().includes(query)) return false
    if (Number(input?.minSpend) > 0 && item.metrics.cost < Number(input?.minSpend)) return false
    if (Number(input?.minOrders) > 0 && item.metrics.orders < Number(input?.minOrders)) return false
    if (Number(input?.minRoi) > 0 && item.metrics.roi < Number(input?.minRoi)) return false
    if (Number(input?.minUtilization) > 0 && item.metrics.utilization < Number(input?.minUtilization) / 100) return false
    return true
  })
  const direction = input?.sortDirection === 'asc' ? 1 : -1
  const sortBy = String(input?.sortBy || 'cost')
  rows.sort((left, right) => {
    if (sortBy === 'name') return direction * left.name.localeCompare(right.name)
    if (sortBy === 'budget') return direction * ((Number(left.budget) || 0) - (Number(right.budget) || 0))
    if (sortBy === 'profitFloor') return direction * ((Number(left.profitGuard.effectiveRoiFloor) || 0) - (Number(right.profitGuard.effectiveRoiFloor) || 0))
    const key = ['cost', 'orders', 'roi', 'utilization'].includes(sortBy) ? sortBy as 'cost' | 'orders' | 'roi' | 'utilization' : 'cost'
    return direction * (left.metrics[key] - right.metrics[key]) || left.id.localeCompare(right.id)
  })
  const items = rows.slice((page - 1) * pageSize, page * pageSize)
  // 没在同步的店不算进合计（不然本期少了它们，看起来像下滑）；列表里照常显示
  const missing = new Set(readAdCoverage().missing.map((item) => item.advertiserId))
  const counted = rows.filter((item) => !missing.has(String(item.advertiserId)))
  return {
    items,
    excludedStores: [...new Set(rows.filter((item) => missing.has(String(item.advertiserId))).map((item) => item.binding?.storeName || item.advertiserId))],
    total: rows.length,
    page,
    pageSize,
    startDate: range.startDate,
    endDate: range.endDate,
    summary: counted.reduce((result, item) => {
      result.cost += item.metrics.cost
      result.revenue += item.metrics.revenue
      result.orders += item.metrics.orders
      return result
    }, { cost: 0, revenue: 0, orders: 0 }),
    previousStartDate: previousRange.startDate,
    previousEndDate: previousRange.endDate,
    previousSummary: counted.reduce((result, item) => {
      result.cost += item.previousMetrics?.cost || 0
      result.revenue += item.previousMetrics?.revenue || 0
      result.orders += item.previousMetrics?.orders || 0
      return result
    }, { cost: 0, revenue: 0, orders: 0 }),
  }
}

export function actionPage(input?: {
  page?: number
  pageSize?: number
  startDate?: string
  endDate?: string
  storeId?: string
  campaignId?: string
  status?: string
  actionType?: string
  risk?: string
  search?: string
  sortBy?: string
  sortDirection?: 'asc' | 'desc'
}) {
  const range = dashboardDateRange(input, 30)
  const page = Math.max(1, Math.trunc(Number(input?.page) || 1))
  const pageSize = Math.min(100, Math.max(10, Math.trunc(Number(input?.pageSize) || 20)))
  const campaigns = new Map(gmvMaxRepo.listCampaigns().map((item) => [item.id, item]))
  const query = String(input?.search || '').trim().toLowerCase()
  const epoch = dateRangeEpoch(range)
  const auditsByRecommendation = new Map<string, GmvMaxAuditRecord>()
  for (const audit of gmvMaxRepo.listAuditsRange(epoch.startAt, epoch.endAt)) {
    if (audit.recommendationId && !auditsByRecommendation.has(audit.recommendationId)) auditsByRecommendation.set(audit.recommendationId, audit)
  }
  const rows = gmvMaxRepo.listRecommendationsRange(epoch.startAt, epoch.endAt).filter((item) => {
    const campaign = campaigns.get(item.campaignId)
    const createdDate = isoDate(item.createdAt)
    if (createdDate < range.startDate || createdDate > range.endDate) return false
    if (input?.storeId && input.storeId !== 'all' && campaign?.storeId !== input.storeId) return false
    if (input?.campaignId && input.campaignId !== 'all' && item.campaignId !== input.campaignId) return false
    if (input?.status && input.status !== 'all' && item.status !== input.status) return false
    if (input?.actionType && input.actionType !== 'all' && item.actionType !== input.actionType) return false
    if (input?.risk && input.risk !== 'all' && item.risk !== input.risk) return false
    if (query && !`${campaign?.name || ''} ${item.campaignId} ${item.reason} ${item.actionType || ''} ${item.kind}`.toLowerCase().includes(query)) return false
    return true
  }).map((item) => {
    const audit = auditsByRecommendation.get(item.id)
    const acceptedByTikTok = Boolean(audit?.remoteRequestId || audit?.responseSummary?.requestId)
    const verifiedByAudit = audit?.status === 'succeeded'
    return {
      ...item,
      writeAttempted: item.writeAttempted ?? acceptedByTikTok,
      platformStateVerified: item.platformStateVerified ?? verifiedByAudit,
      remoteRequestId: item.remoteRequestId || audit?.remoteRequestId || text(audit?.responseSummary?.requestId) || undefined,
    }
  })
  const sortBy = ['createdAt', 'risk', 'status', 'actionType', 'currentBudget', 'proposedBudget', 'projectedNetProfitDelta', 'confidence'].includes(String(input?.sortBy)) ? String(input?.sortBy) : 'projectedNetProfitDelta'
  const direction = input?.sortDirection === 'asc' ? 1 : -1
  const riskOrder: Record<string, number> = { low: 1, medium: 2, high: 3 }
  rows.sort((left, right) => {
    if (sortBy === 'risk') return direction * ((riskOrder[left.risk] || 0) - (riskOrder[right.risk] || 0))
    if (['status', 'actionType'].includes(sortBy)) return direction * String((left as any)[sortBy] || '').localeCompare(String((right as any)[sortBy] || ''))
    return direction * ((Number((left as any)[sortBy]) || 0) - (Number((right as any)[sortBy]) || 0))
  })
  const summary = rows.reduce((result, item) => {
    result.pending += Number(item.status === 'pending')
    result.executed += Number(item.status === 'executed')
    result.failed += Number(item.status === 'failed')
    result.shadow += Number(item.status === 'pending' && Boolean(item.shadow))
    return result
  }, { pending: 0, executed: 0, failed: 0, shadow: 0 })
  const offset = (page - 1) * pageSize
  return { items: rows.slice(offset, offset + pageSize), total: rows.length, page, pageSize, startDate: range.startDate, endDate: range.endDate, summary }
}

export function enrichRecommendationBusinessImpact(
  item: GmvMaxRecommendation,
  profitGuard?: GmvMaxProfitGuard,
) {
  const confidence = Math.max(0, Math.min(100, Math.round(
    item.lifecycle?.confidence
      ?? item.calibration?.confidence
      ?? 0,
  )))
  const blockedReasons = profitGuard?.complete === false && profitGuard.reason ? [profitGuard.reason] : []
  if (!['budget', 'roi'].includes(item.actionType || 'budget') || !profitGuard?.complete) {
    return { ...item, projectionSource: 'unavailable' as const, confidence, blockedReasons }
  }
  const scale = 10_000n
  const budgetDelta = gmvMaxDecimal.parse(item.proposedBudget) - gmvMaxDecimal.parse(item.currentBudget)
  const roi = gmvMaxDecimal.parse(item.evidence.averageRoi)
  const margin = gmvMaxDecimal.parse(profitGuard.contributionMarginRate)
  const projectedGmvDelta = (budgetDelta * roi) / scale
  const profitPerSpend = (roi * margin) / scale - realAdSpend(scale, profitGuard.adFactor)
  const projectedNetProfitDelta = (budgetDelta * profitPerSpend) / scale
  return {
    ...item,
    projectedGmvDelta: gmvMaxDecimal.format(projectedGmvDelta),
    projectedNetProfitDelta: gmvMaxDecimal.format(projectedNetProfitDelta),
    projectionSource: 'modeled' as const,
    confidence,
    blockedReasons,
  }
}

export function outcomePage(input?: {
  page?: number
  pageSize?: number
  startDate?: string
  endDate?: string
  storeId?: string
  campaignId?: string
  successful?: boolean
  sortDirection?: 'asc' | 'desc'
}) {
  const range = dashboardDateRange(input, 30)
  const page = Math.max(1, Math.trunc(Number(input?.page) || 1))
  const pageSize = Math.min(100, Math.max(10, Math.trunc(Number(input?.pageSize) || 20)))
  const campaigns = new Map(gmvMaxRepo.listCampaigns().map((item) => [item.id, item]))
  const rows = gmvMaxRepo.listActionOutcomes().filter((item) => {
    const campaign = campaigns.get(item.campaignId)
    const measuredDate = isoDate(item.measuredAt)
    if (measuredDate < range.startDate || measuredDate > range.endDate) return false
    if (input?.storeId && input.storeId !== 'all' && campaign?.storeId !== input.storeId) return false
    if (input?.campaignId && input.campaignId !== 'all' && item.campaignId !== input.campaignId) return false
    if (typeof input?.successful === 'boolean' && item.successful !== input.successful) return false
    return true
  })
  const direction = input?.sortDirection === 'asc' ? 1 : -1
  rows.sort((left, right) => direction * (left.measuredAt - right.measuredAt))
  const summary = rows.reduce((result, item) => {
    result.successful += Number(item.successful)
    result.roiDelta += Number(item.roiDeltaPercent) || 0
    result.profitDelta += Number(item.profitDeltaPercent) || 0
    return result
  }, { successful: 0, roiDelta: 0, profitDelta: 0 })
  const offset = (page - 1) * pageSize
  return {
    items: rows.slice(offset, offset + pageSize), total: rows.length, page, pageSize,
    startDate: range.startDate, endDate: range.endDate,
    summary: {
      successful: summary.successful,
      successRate: rows.length ? summary.successful / rows.length : 0,
      averageRoiDeltaPercent: rows.length ? summary.roiDelta / rows.length : 0,
      averageProfitDeltaPercent: rows.length ? summary.profitDelta / rows.length : 0,
    },
  }
}

export function auditPage(input?: {
  page?: number
  pageSize?: number
  startDate?: string
  endDate?: string
  storeId?: string
  campaignId?: string
  status?: string
  action?: string
  search?: string
  sortDirection?: 'asc' | 'desc'
}) {
  const range = dashboardDateRange(input, 30)
  const page = Math.max(1, Math.trunc(Number(input?.page) || 1))
  const pageSize = Math.min(100, Math.max(10, Math.trunc(Number(input?.pageSize) || 25)))
  const campaigns = new Map(gmvMaxRepo.listCampaigns().map((item) => [item.id, item]))
  const query = String(input?.search || '').trim().toLowerCase()
  const epoch = dateRangeEpoch(range)
  const rows = gmvMaxRepo.listAuditsRange(epoch.startAt, epoch.endAt).filter((item) => {
    const campaign = item.campaignId ? campaigns.get(item.campaignId) : undefined
    const createdDate = isoDate(item.createdAt)
    if (createdDate < range.startDate || createdDate > range.endDate) return false
    if (input?.storeId && input.storeId !== 'all' && campaign?.storeId !== input.storeId) return false
    if (input?.campaignId && input.campaignId !== 'all' && item.campaignId !== input.campaignId) return false
    if (input?.status && input.status !== 'all' && item.status !== input.status) return false
    if (input?.action && input.action !== 'all' && item.action !== input.action) return false
    if (query && !`${campaign?.name || ''} ${item.campaignId || ''} ${item.action} ${item.status} ${item.remoteRequestId || ''} ${item.error || ''}`.toLowerCase().includes(query)) return false
    return true
  })
  const direction = input?.sortDirection === 'asc' ? 1 : -1
  rows.sort((left, right) => direction * (left.createdAt - right.createdAt))
  const summary = rows.reduce((result, item) => {
    result.succeeded += Number(item.status === 'succeeded')
    result.failed += Number(item.status === 'failed')
    result.started += Number(item.status === 'started')
    return result
  }, { succeeded: 0, failed: 0, started: 0 })
  const offset = (page - 1) * pageSize
  return { items: rows.slice(offset, offset + pageSize), total: rows.length, page, pageSize, startDate: range.startDate, endDate: range.endDate, summary }
}

export function analyzeAdvancedIntelligence(campaigns: GmvMaxCampaign[], learning: GmvMaxLearningSnapshot[], now = Date.now(), profitData = profitDataSnapshot()) {
  gmvMaxRepo.clearCreativeInsights()
  const insights = campaigns.flatMap((campaign) => analyzeGmvMaxCreativeIntelligence({
    campaign,
    policy: policyFor(campaign.id),
    profitGuard: profitGuardFor(campaign, policyFor(campaign.id), profitData),
    metrics: profitData.creativeMetricsByCampaign.get(campaign.id) || [],
    now,
  })).map((item) => gmvMaxRepo.saveCreativeInsight(item))
  const policies = Object.fromEntries(campaigns.map((campaign) => [campaign.id, policyFor(campaign.id)]))
  const productInsights = analyzeProductIntelligence(campaigns, now, profitData)
  const learningByCampaign = Object.fromEntries(learning.map((item) => [item.campaignId, item]))
  const profitGuards = Object.fromEntries(campaigns.map((campaign) => [campaign.id, profitGuardFor(campaign, policies[campaign.id], profitData)]))
  const pendingCampaignIds = new Set(gmvMaxRepo.listRecommendations()
    .filter((item) => ['pending', 'approved', 'executing', 'failed'].includes(item.status))
    .map((item) => item.campaignId))
  const storeIds = [...new Set(campaigns.map((campaign) => campaign.storeId))]
  gmvMaxRepo.clearPortfolioDrafts()
  const plans = storeIds.flatMap((storeId) => buildGmvMaxPortfolioPlans({
    storeId,
    campaigns,
    policies,
    learning: learningByCampaign,
    creativeInsights: insights,
    productInsights,
    metrics: [...profitData.dailyMetricsByCampaign.values()].flat(),
    profitGuards,
    pendingCampaignIds,
    now,
  })).map((item) => gmvMaxRepo.savePortfolioPlan(item))
  return { insights, productInsights, plans }
}
