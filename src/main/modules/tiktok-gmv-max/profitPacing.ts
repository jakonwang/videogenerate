import type { GmvMaxCreativeMetric, GmvMaxRealtimeWindowSummary, GmvMaxCampaign, GmvMaxPolicy, GmvMaxDailyMetric, GmvMaxProfitGuard, GmvMaxPacingDiagnostic, GmvMaxAccountBinding, GmvMaxLearningSnapshot } from './types'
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
  // 算毛利只看每个商品花了多少、卖了多少，所以按商品汇总就够了；逐条素材读原始数据要好几秒
  return gmvMaxRepo.listCreativeProfitTotals(range.startDate, range.endDate, campaignIds).map((item): GmvMaxCreativeMetric => ({
    id: `${item.campaignId}:${item.itemGroupId}`,
    campaignId: item.campaignId,
    storeId: item.storeId,
    creativeId: '',
    creativeName: '',
    itemGroupId: item.itemGroupId || undefined,
    statDate: item.statDate,
    cost: Number(item.cost || 0).toFixed(4),
    grossRevenue: Number(item.revenue || 0).toFixed(4),
    orders: Number(item.orders || 0).toFixed(4),
  } as GmvMaxCreativeMetric))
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

/** 多少天以前的采样算「旧的」：旧采样按六小时窗口的小结不会再变，算一次就记着 */
const SAMPLE_HISTORY_DAYS = 3
const sampleHistoryCache = new Map<string, { key: string; summaries: GmvMaxRealtimeWindowSummary[] }>()

function sampleCutoff(now: number) {
  return new Date(now - SAMPLE_HISTORY_DAYS * 24 * 60 * 60_000).toISOString().slice(0, 10)
}

function olderSampleSummaries(campaignId: string, cutoff: string, version: string | undefined) {
  if (!version) return []
  const key = `${cutoff}:${version}`
  const cached = sampleHistoryCache.get(campaignId)
  if (cached?.key === key) return cached.summaries
  const summaries = realtimeHistoricalSummaries(campaignId, '', gmvMaxRepo.listRealtimeSamplesSplit(campaignId, 'before', cutoff))
  sampleHistoryCache.set(campaignId, { key, summaries })
  return summaries
}

export function pacingDiagnostics(campaigns: GmvMaxCampaign[], now = Date.now()) {
  const bindings = new Map(gmvMaxRepo.listBindings().map((item) => [item.id, item]))
  const versions = gmvMaxRepo.realtimeSampleVersions()
  const minute = Math.floor(now / 60_000)
  let older: Map<string, string> | undefined
  return campaigns.map((campaign): GmvMaxPacingDiagnostic => {
    const cacheKey = `${minute}:${versions.get(campaign.id) || 'none'}:${campaign.budget}:${campaign.operationStatus}:${campaign.bindingId}`
    const cached = pacingCache.get(campaign.id)
    if (cached && cached.key === cacheKey) return cached.value
    older ||= gmvMaxRepo.realtimeSampleVersionsBefore(sampleCutoff(now))
    const value = computePacingDiagnostic(campaign, bindings, now, older.get(campaign.id))
    pacingCache.set(campaign.id, { key: cacheKey, value })
    return value
  })
}

export function computePacingDiagnostic(campaign: GmvMaxCampaign, bindings: Map<string, GmvMaxAccountBinding>, now: number, olderVersion?: string): GmvMaxPacingDiagnostic {
  const binding = bindings.get(campaign.bindingId)
  const timezone = binding?.timezone || 'UTC'
  const local = zonedDateParts(timezone, now)
  // One read per campaign, shared by pacing, the window signal and its history (each filters what it needs).
  const cutoff = sampleCutoff(now)
  const samples = gmvMaxRepo.listRealtimeSamplesSplit(campaign.id, 'from', cutoff)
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
    historicalSummaries: [...gmvMaxRepo.listRealtimeWindowSummaries(campaign.id), ...olderSampleSummaries(campaign.id, cutoff, olderVersion), ...realtimeHistoricalSummaries(campaign.id, local.date, samples)],
  })
  return { ...pacing, realtimeSignal: signal }
}

export function latestLearningSnapshots(campaignIds?: string[]) {
  const latest = new Map<string, GmvMaxLearningSnapshot>()
  const items = campaignIds?.length ? gmvMaxRepo.listLearningSnapshotsForCampaigns(campaignIds) : gmvMaxRepo.listLatestLearningSnapshots()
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
