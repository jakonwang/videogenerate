import type { GmvMaxCampaign, GmvMaxPolicy, GmvMaxDailyMetric, GmvMaxProfitGuard, GmvMaxPacingDiagnostic, GmvMaxAccountBinding, GmvMaxLearningSnapshot } from './types'
import { text, zonedDateParts, realtimeHistoricalSummaries } from './responseParsing'
import { gmvMaxRepo } from './sqlite'
import { policyFor, profitDataSnapshot } from './bindingSync'
import { selectGmvMaxCampaignProductCosts, deriveGmvMaxObservedSellingPrice, calculateGmvMaxCampaignProfitGuard, calculateGmvMaxConfiguredProductProfitGuard } from './profit'
import { evaluateGmvMaxPacingDiagnostic } from './guards'
import { getGmvMaxSixHourWindow } from './realtimeWindow'
import { evaluateGmvMaxRealtimeSignal } from './realtimeSignals'
import { measureGmvMaxActionOutcome } from './outcomes'
import { analyzeGmvMaxLifecycle } from './learning'

export function productIdsForCampaign(campaign: GmvMaxCampaign) {
  const source = campaign.raw?.campaign as Record<string, any> | undefined
  const values = source?.product_ids || source?.item_group_ids || source?.productIds || source?.products || []
  if (!Array.isArray(values)) return []
  return values.map((value) => text(typeof value === 'object' ? value.item_group_id || value.product_id || value.id : value)).filter(Boolean)
}

export function aggregatedCreativeMetricsForProfit(range: { startDate: string; endDate: string }, campaignIds: string[]) {
  return gmvMaxRepo.listCreativeMetricAggregatesRange(range.startDate, range.endDate, { campaignIds }).map((item) => ({
    ...item.sample,
    cost: String(item.cost),
    grossRevenue: String(item.revenue),
    orders: String(item.orders),
    roi: String(item.cost > 0 ? item.revenue / item.cost : 0),
    cpa: String(item.orders > 0 ? item.cost / item.orders : 0),
    ctr: String(item.ctr),
    conversionRate: String(item.conversionRate),
    play2sRate: String(item.play2sRate),
    playDepth: String(item.playDepth),
  }))
}

export function profitGuardFor(campaign: GmvMaxCampaign, policy = policyFor(campaign.id), data = profitDataSnapshot()) {
  const products = data.productCosts.filter((item) => item.storeId === campaign.storeId)
  const creativeMetrics = data.creativeMetricsByCampaign.get(campaign.id) || []
  const scopedProducts = selectGmvMaxCampaignProductCosts({
    campaignId: campaign.id,
    productIds: productIdsForCampaign(campaign),
    metrics: creativeMetrics,
    productCosts: products,
  })
  const productIds = scopedProducts.productIds
  const relevantProducts = scopedProducts.productCosts
  const store = data.storeCosts.find((item) => item.storeId === campaign.storeId)
  const binding = data.bindingsById.get(campaign.bindingId)
  const campaignPrice = text((campaign.raw?.campaign as any)?.average_order_value)
  const observedPrice = deriveGmvMaxObservedSellingPrice(data.dailyMetricsByCampaign.get(campaign.id) || [])
  if (campaign.campaignType === 'PRODUCT') {
    if (!productIds.length) {
      return {
        complete: false,
        contributionMarginRate: '0',
        breakEvenRoi: '0',
        effectiveRoiFloor: policy.minRoi,
        productCount: 0,
        coveredProductCount: 0,
        productCoveragePercent: 0,
        uncoveredSpendShare: '1',
        reason: 'Campaign product evidence is unavailable.',
      }
    }
    return calculateGmvMaxCampaignProfitGuard({
      minRoi: policy.minRoi,
      safetyMarginPercent: policy.profitSafetyMarginPercent,
      metrics: creativeMetrics,
      productCosts: relevantProducts,
      storeCost: store,
      currency: binding?.currency,
      fallbackSellingPrice: campaignPrice || observedPrice,
    })
  }
  const product = relevantProducts.find((item) => productIds.includes(item.productId)) || (relevantProducts.length === 1 ? relevantProducts[0] : undefined)
  if (product?.currency && binding?.currency && product.currency !== binding.currency) {
    return { complete: false, contributionMarginRate: '0', breakEvenRoi: '0', effectiveRoiFloor: policy.minRoi, reason: 'Product cost currency does not match the advertiser currency.' }
  }
  const fallbackSellingPrice = campaignPrice || observedPrice
  return calculateGmvMaxConfiguredProductProfitGuard({
    product,
    storeCost: store,
    fallbackSellingPrice,
    fallbackSellingPriceSource: campaignPrice ? 'campaign' : observedPrice ? 'observed' : undefined,
    minRoi: policy.minRoi,
    safetyMarginPercent: policy.profitSafetyMarginPercent,
  })
}

export function profitGuardForSopProduct(
  campaign: GmvMaxCampaign,
  productId: string | undefined,
  policy: GmvMaxPolicy,
  data: ReturnType<typeof profitDataSnapshot>,
  dailyMetrics: GmvMaxDailyMetric[],
) {
  if (campaign.campaignType !== 'PRODUCT' || !productId) return profitGuardFor(campaign, policy, data)
  const product = data.productCosts.find((item) => item.storeId === campaign.storeId && item.productId === productId && item.campaignId === campaign.id)
    || data.productCosts.find((item) => item.storeId === campaign.storeId && item.productId === productId && !item.campaignId)
  const store = data.storeCosts.find((item) => item.storeId === campaign.storeId)
  const binding = data.bindingsById.get(campaign.bindingId)
  if (product?.currency && binding?.currency && product.currency !== binding.currency) {
    return { complete: false, contributionMarginRate: '0', breakEvenRoi: '0', effectiveRoiFloor: policy.minRoi, reason: 'Product cost currency does not match the advertiser currency.' } as GmvMaxProfitGuard
  }
  const observedPrice = deriveGmvMaxObservedSellingPrice(dailyMetrics)
  return calculateGmvMaxConfiguredProductProfitGuard({
    product,
    storeCost: store,
    fallbackSellingPrice: observedPrice,
    fallbackSellingPriceSource: observedPrice ? 'observed' : undefined,
    minRoi: policy.minRoi,
    safetyMarginPercent: policy.profitSafetyMarginPercent,
  })
}

/**
 * Pacing results per campaign, reused while that campaign's real-time samples are unchanged and within the same
 * minute (the expected pace moves with the clock). Parsing every stored sample on each page load took seconds.
 */
export const pacingCache = new Map<string, { key: string; value: GmvMaxPacingDiagnostic }>()

export function pacingDiagnostics(campaigns: GmvMaxCampaign[], now = Date.now()) {
  const bindings = new Map(gmvMaxRepo.listBindings().map((item) => [item.id, item]))
  const versions = gmvMaxRepo.realtimeSampleVersions()
  const minute = Math.floor(now / 60_000)
  return campaigns.map((campaign): GmvMaxPacingDiagnostic => {
    const cacheKey = `${minute}:${versions.get(campaign.id) || 'none'}:${campaign.budget}:${campaign.operationStatus}:${campaign.bindingId}`
    const cached = pacingCache.get(campaign.id)
    if (cached && cached.key === cacheKey) return cached.value
    const value = computePacingDiagnostic(campaign, bindings, now)
    pacingCache.set(campaign.id, { key: cacheKey, value })
    return value
  })
}

export function computePacingDiagnostic(campaign: GmvMaxCampaign, bindings: Map<string, GmvMaxAccountBinding>, now: number): GmvMaxPacingDiagnostic {
  const binding = bindings.get(campaign.bindingId)
  const timezone = binding?.timezone || 'UTC'
  const local = zonedDateParts(timezone, now)
  // One read per campaign, shared by pacing, the window signal and its history (each filters what it needs).
  const samples = gmvMaxRepo.listRealtimeSamples(campaign.id)
  const pacing = evaluateGmvMaxPacingDiagnostic({
    campaign,
    samples,
    timezone,
    localDate: local.date,
    localHour: local.hour,
    localMinute: local.minute,
    now,
  })
  const window = getGmvMaxSixHourWindow(local.date, local.hour)
  const signal = evaluateGmvMaxRealtimeSignal({
    campaignId: campaign.id,
    localDate: local.date,
    windowKey: window.key,
    windowIndex: window.index,
    windowStartAt: now - (((local.hour % 6) * 60 + local.minute) * 60_000),
    now,
    samples,
    historicalSummaries: [...gmvMaxRepo.listRealtimeWindowSummaries(campaign.id), ...realtimeHistoricalSummaries(campaign.id, local.date, samples)],
  })
  return { ...pacing, realtimeSignal: signal }
}

export function latestLearningSnapshots(campaignIds?: string[]) {
  const latest = new Map<string, GmvMaxLearningSnapshot>()
  const items = campaignIds?.length ? gmvMaxRepo.listLearningSnapshotsForCampaigns(campaignIds) : gmvMaxRepo.listLearningSnapshots()
  for (const item of items) {
    if (!latest.has(item.campaignId)) latest.set(item.campaignId, item)
  }
  return [...latest.values()]
}

export function measureLearningOutcomes(
  now = Date.now(),
  targetCampaigns = gmvMaxRepo.listCampaigns(),
  profitData = profitDataSnapshot(),
) {
  const existing = new Set(gmvMaxRepo.listActionOutcomes().map((item) => item.recommendationId))
  const campaigns = new Map(targetCampaigns.map((item) => [item.id, item]))
  const bindings = new Map(gmvMaxRepo.listBindings().map((item) => [item.id, item]))
  const measured = []
  for (const recommendation of gmvMaxRepo.listRecommendations()) {
    if (recommendation.status !== 'executed' || !recommendation.executedAt || existing.has(recommendation.id)) continue
    const campaign = campaigns.get(recommendation.campaignId)
    const binding = campaign && bindings.get(campaign.bindingId)
    if (!campaign || !binding) continue
    const outcome = measureGmvMaxActionOutcome({
      recommendation,
      metrics: profitData.dailyMetricsByCampaign.get(campaign.id) || [],
      creativeMetrics: profitData.creativeMetricsByCampaign.get(campaign.id) || [],
      actionDate: zonedDateParts(binding.timezone, recommendation.executedAt).date,
      profitGuard: profitGuardFor(campaign, policyFor(campaign.id), profitData),
      now,
    })
    if (!outcome) continue
    measured.push(gmvMaxRepo.saveActionOutcome(outcome))
    existing.add(recommendation.id)
  }
  return measured
}

export function analyzeGrowth(campaigns = gmvMaxRepo.listCampaigns(), now = Date.now(), profitData = profitDataSnapshot()) {
  const previous = new Map(latestLearningSnapshots().map((item) => [item.campaignId, item]))
  return campaigns.map((campaign) => {
    const policy = policyFor(campaign.id)
    const snapshot = analyzeGmvMaxLifecycle({
      campaign,
      policy,
      metrics: profitData.dailyMetricsByCampaign.get(campaign.id) || [],
      creativeMetrics: profitData.creativeMetricsByCampaign.get(campaign.id) || [],
      profitGuard: profitGuardFor(campaign, policy, profitData),
      previous: previous.get(campaign.id),
      actionOutcomes: gmvMaxRepo.listActionOutcomes(campaign.id),
      now,
    })
    return gmvMaxRepo.saveLearningSnapshot(snapshot)
  })
}
