import type { GmvMaxConnection, GmvMaxAccountBinding, GmvMaxCampaignType, GmvMaxStoreCost, GmvMaxCampaign, GmvMaxDailyMetric, GmvMaxCreativeMetric, GmvMaxProductCost, GmvMaxListEntry } from './types'
import { gmvMaxMcpClient } from './mcpClient'
import { findArray, text, findEntityArray, unwrap, hash, repeatedPage, numberText, zonedDateParts, completedReportRange, productImageUrl, productCategoryName, productInventory, productSkuCount, sessionSnapshotsFromRows } from './responseParsing'
import { resolveGmvMaxAccountMetadataRequest, mergeGmvMaxAccountMetadata, resolveGmvMaxAccountMetadata } from './accountMetadata'
import { gmvMaxRepo } from './sqlite'
import { invalidateAdCoverage } from './coverage'
import { createGmvMaxExchangeRateLoader } from './exchangeRate'
import { hasNextGmvMaxPage, buildGmvMaxProductReportRequest, parseGmvMaxProductReportIds, buildGmvMaxCreativeReportRequest, parseGmvMaxCreativeReportRow, buildGmvMaxCreativeMetricId } from './reportContract'
import { defaultGmvMaxPolicy, gmvMaxDecimal, resolveGmvMaxShadowStartedAt } from './optimizer'
import { getGmvMaxSixHourWindow, buildGmvMaxRealtimeDeltas } from './realtimeWindow'
import { randomUUID } from 'node:crypto'
import { mergeGmvMaxIdentityRows, extractGmvMaxCampaignIdentityRows, buildGmvMaxVideoIdentity, extractGmvMaxCampaignPostVideos } from './creativeAssets'
import { isUnsupportedGmvMaxSessionAction } from './sessionContract'
import { mergeGmvMaxProductInsights, analyzeGmvMaxProductIntelligence } from './productIntelligence'

export const REPORT_METRICS = ['cost', 'gross_revenue', 'roi', 'orders']

/** Official campaign-level fields: real spend after credits/coupons, and the target ROI in effect that day (Product only). */
export const extendedReportMetricsUnsupported = new Set<string>()

export function reportMetricsFor(campaignType: GmvMaxCampaignType, realtime: boolean) {
  if (realtime) return REPORT_METRICS
  return campaignType === 'PRODUCT' ? [...REPORT_METRICS, 'net_cost', 'roas_bid'] : [...REPORT_METRICS, 'net_cost']
}

export async function syncBindings(connection: GmvMaxConnection) {
  const runtime = await gmvMaxMcpClient.connect(connection.id, false)
  const advertiserResult = await gmvMaxMcpClient.call(connection.id, 'auth_advertiser_get', {})
  const advertisers = findArray(advertiserResult.data, ['list', 'advertisers', 'advertiser_list'])
  const saved: GmvMaxAccountBinding[] = []
  const storeErrors: Error[] = []
  const scan: NonNullable<GmvMaxConnection['advertiserScan']>['items'] = []
  for (const advertiser of advertisers) {
    const advertiserId = text(advertiser.advertiser_id || advertiser.advertiserId || advertiser.id)
    if (!advertiserId) continue
    const scanned = { advertiserId, advertiserName: text(advertiser.advertiser_name || advertiser.name, advertiserId), stores: 0, error: undefined as string | undefined }
    scan.push(scanned)
    const metadataRequest = resolveGmvMaxAccountMetadataRequest(runtime.toolSchemas, advertiserId)
    let advertiserMetadataSource = advertiser
    if (metadataRequest) {
      try {
        const metadataResult = await gmvMaxMcpClient.call(connection.id, metadataRequest.tool, metadataRequest.args)
        const metadataRows = findEntityArray(metadataResult.data, ['advertiser_id', 'currency', 'timezone'])
        const metadata = metadataRows.find((item) => text(item.advertiser_id || item.advertiserId || item.id) === advertiserId)
          || metadataRows[0]
          || unwrap(metadataResult.data)
        if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
          advertiserMetadataSource = { ...advertiser, ...metadata }
        }
      } catch (error) {
        storeErrors.push(error instanceof Error ? error : new Error(String(error)))
      }
    }
    const storeResult = await gmvMaxMcpClient.call(connection.id, 'gmv_max_store_list_get', {
      advertiser_id: advertiserId,
    }).catch((error) => {
      storeErrors.push(error instanceof Error ? error : new Error(String(error)))
      scanned.error = (error instanceof Error ? error.message : String(error)).slice(0, 200)
      return null
    })
    if (!storeResult) continue
    const stores = findArray(storeResult.data, ['list', 'stores', 'store_list'])
    for (const store of stores) {
      if (store.is_gmv_max_available === false) continue
      const storeId = text(store.store_id || store.storeId || store.id)
      if (!storeId) continue
      const existingBinding = gmvMaxRepo.listBindings().find((item) => item.connectionId === connection.id
        && item.advertiserId === advertiserId
        && item.storeId === storeId)
      const existingStoreCost = gmvMaxRepo.listStoreCosts().find((item) => item.connectionId === connection.id
        && item.advertiserId === advertiserId
        && item.storeId === storeId)
      const accountMetadata = mergeGmvMaxAccountMetadata(
        resolveGmvMaxAccountMetadata(advertiserMetadataSource, store),
        existingBinding,
        existingStoreCost,
      )
      for (const campaignType of ['PRODUCT', 'LIVE'] as GmvMaxCampaignType[]) {
        const binding: GmvMaxAccountBinding = {
          id: hash(connection.id, advertiserId, storeId, campaignType),
          connectionId: connection.id,
          advertiserId,
          advertiserName: text(advertiser.advertiser_name || advertiser.name, advertiserId),
          currency: accountMetadata.currency,
          timezone: accountMetadata.timezone,
          storeId,
          storeName: text(store.store_name || store.name, storeId),
          businessCenterId: text(store.store_authorized_bc_id || store.business_center_id) || undefined,
          campaignType,
          active: true,
          updatedAt: Date.now(),
        }
        gmvMaxRepo.saveBinding(binding)
        saved.push(binding)
      }
      scanned.stores += 1
    }
  }
  // 记下这次授权读到了什么（只存账户 ID、名字、店数和错误原因）
  const current = gmvMaxRepo.listConnections().find((item) => item.id === connection.id)
  if (current) gmvMaxRepo.saveConnection({ ...current, advertiserScan: { at: Date.now(), items: scan }, updatedAt: Date.now() })
  invalidateAdCoverage()
  if (!saved.length && storeErrors.length) throw storeErrors[0]
  const loadExchangeRate = createGmvMaxExchangeRateLoader()
  const synchronizedStores = saved.filter((binding, index, items) => items.findIndex((item) => item.advertiserId === binding.advertiserId && item.storeId === binding.storeId) === index)
  for (const binding of synchronizedStores) {
    const currency = text(binding.currency).toUpperCase()
    const storeCosts = gmvMaxRepo.listStoreCosts()
    const existing = inheritGmvMaxStoreCostFields(
      storeCosts.find((item) => item.connectionId === binding.connectionId && item.advertiserId === binding.advertiserId && item.storeId === binding.storeId),
      storeCosts.filter((item) => item.storeId === binding.storeId),
    )
    if (!currency) {
      gmvMaxRepo.saveStoreCost({
        ...(existing || inheritGmvMaxStoreCostFields(emptyGmvMaxStoreCost(binding), storeCosts.filter((item) => item.storeId === binding.storeId))!),
        currency: existing?.currency,
        timezone: binding.timezone || existing?.timezone,
        exchangeRateError: 'Account currency is unavailable.',
        updatedAt: Date.now(),
      })
      continue
    }
    const exchangeRate = await loadExchangeRate(currency)
    gmvMaxRepo.saveStoreCost({
      ...(existing || inheritGmvMaxStoreCostFields(emptyGmvMaxStoreCost(binding), storeCosts.filter((item) => item.storeId === binding.storeId))!),
      currency,
      timezone: binding.timezone,
      cnyExchangeRate: exchangeRate.rate || existing?.cnyExchangeRate,
      exchangeRateUpdatedAt: exchangeRate.rate ? exchangeRate.updatedAt : existing?.exchangeRateUpdatedAt,
      exchangeRateSource: exchangeRate.source || existing?.exchangeRateSource,
      exchangeRateError: exchangeRate.error,
      updatedAt: Date.now(),
    })
  }
  return saved
}

const STORE_COST_FIELDS = ['purchaseCost', 'firstMileCost', 'lastMileCost', 'warehousingCost', 'platformCommissionRate', 'creatorCommissionRate', 'expectedReturnRate', 'returnLossRate'] as const

/**
 * 重新授权 TikTok 会多出一个连接，同一个店铺就会多一条店铺默认成本。
 * 这条要是空的，就沿用同店铺之前填好的成本，不然最新的空记录会把填好的盖掉，所有商品都变成“没填成本”。
 */
export function inheritGmvMaxStoreCostFields(target: GmvMaxStoreCost | undefined, sameStore: GmvMaxStoreCost[]): GmvMaxStoreCost | undefined {
  if (!target) return target
  const filled = (item: GmvMaxStoreCost) => STORE_COST_FIELDS.some((field) => String(item[field] ?? '').trim() !== '')
  if (filled(target)) return target
  const source = sameStore
    .filter((item) => item.id !== target.id && filled(item))
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))[0]
  if (!source) return target
  return { ...target, ...Object.fromEntries(STORE_COST_FIELDS.map((field) => [field, source[field] ?? ''])) }
}

export function emptyGmvMaxStoreCost(binding: GmvMaxAccountBinding): GmvMaxStoreCost {
  return {
    id: hash(binding.connectionId, binding.advertiserId, binding.storeId),
    connectionId: binding.connectionId,
    advertiserId: binding.advertiserId,
    storeId: binding.storeId,
    currency: binding.currency,
    timezone: binding.timezone,
    purchaseCost: '',
    firstMileCost: '',
    lastMileCost: '',
    warehousingCost: '',
    platformCommissionRate: '',
    creatorCommissionRate: '',
    expectedReturnRate: '',
    returnLossRate: '',
    updatedAt: Date.now(),
  }
}

export function hasGmvMaxCampaignControlSnapshot(row: Record<string, unknown>) {
  const source = unwrap(row) || row
  const hasValue = (...keys: string[]) => keys.some((key) => source[key] !== undefined && source[key] !== null && source[key] !== '')
  return hasValue('budget', 'daily_budget')
    && hasValue('roas_bid', 'target_roas', 'roi_target')
    && hasValue('operation_status', 'status')
}

export function selectUniqueGmvMaxActiveBindings(bindings: GmvMaxAccountBinding[], includeCampaignType: boolean) {
  const unique = new Map<string, GmvMaxAccountBinding>()
  for (const binding of bindings) {
    if (!binding.active) continue
    const key = [binding.advertiserId, binding.storeId, includeCampaignType ? binding.campaignType : 'STORE'].join(':')
    if (!unique.has(key)) unique.set(key, binding)
  }
  return [...unique.values()]
}

export async function syncCampaignsForBinding(binding: GmvMaxAccountBinding) {
  const pageSize = 100
  const rows: any[] = []
  const pageFingerprints = new Set<string>()
  let page = 1
  while (page <= 100) {
    const result = await gmvMaxMcpClient.call(binding.connectionId, 'gmv_max_campaign_get', {
      advertiser_id: binding.advertiserId,
      filtering: {
        store_ids: [binding.storeId],
        gmv_max_promotion_types: [binding.campaignType === 'LIVE' ? 'LIVE_GMV_MAX' : 'PRODUCT_GMV_MAX'],
      },
      page,
      page_size: pageSize,
    })
    const currentRows = findArray(result.data, ['list', 'campaigns', 'campaign_list'])
    if (repeatedPage(currentRows, pageFingerprints)) break
    rows.push(...currentRows)
    if (!hasNextGmvMaxPage(result.data, page, pageSize, currentRows.length)) break
    page += 1
  }
  const bidResult = await gmvMaxMcpClient.call(binding.connectionId, 'gmv_max_bid_recommend_get', {
    advertiser_id: binding.advertiserId,
    store_id: binding.storeId,
    shopping_ads_type: binding.campaignType,
    optimization_goal: 'VALUE',
  }).catch((error) => ({ data: { compatibilityError: error instanceof Error ? error.message : String(error) } }))
  const bidRecommendation = unwrap(bidResult.data) || {}
  const existingCampaigns = new Map(gmvMaxRepo.listCampaigns().map((campaign) => [campaign.id, campaign]))
  const saved: GmvMaxCampaign[] = []
  for (const row of rows) {
    const campaignId = text(row.campaign_id || row.id)
    if (!campaignId) continue
    const existing = existingCampaigns.get(campaignId)
    let detail: Record<string, unknown> = {}
    if (!hasGmvMaxCampaignControlSnapshot(row)) {
      const detailResult = await gmvMaxMcpClient.call(binding.connectionId, 'campaign_gmv_max_info_get', {
        advertiser_id: binding.advertiserId,
        campaign_id: campaignId,
      }).catch((error) => ({ data: { compatibilityError: error instanceof Error ? error.message : String(error) } }))
      detail = unwrap(detailResult.data) || {}
    }
    const previousSource = existing?.raw?.campaign && typeof existing.raw.campaign === 'object' ? existing.raw.campaign : {}
    const source = { ...previousSource, ...row, ...detail }
    const campaign: GmvMaxCampaign = {
      id: campaignId,
      bindingId: binding.id,
      advertiserId: binding.advertiserId,
      storeId: binding.storeId,
      name: text(source.campaign_name || source.name, campaignId),
      campaignType: (text(source.shopping_ads_type, binding.campaignType) === 'LIVE' ? 'LIVE' : 'PRODUCT'),
      operationStatus: text(source.operation_status || source.status, 'UNKNOWN'),
      budget: numberText(source.budget),
      roasBid: numberText(source.roas_bid, '1'),
      promotionDaysEnabled: Boolean(source.promotion_days?.is_enabled),
      scheduleStartTime: text(source.schedule_start_time) || undefined,
      scheduleEndTime: text(source.schedule_end_time) || undefined,
      lastSyncedAt: Date.now(),
      raw: {
        campaign: source,
        bidRecommendation,
        recommendedBudget: numberText(bidRecommendation.recommended_budget || bidRecommendation.budget, '') || undefined,
        recommendedRoasBid: numberText(bidRecommendation.recommended_roas_bid || bidRecommendation.roas_bid, '') || undefined,
      },
    }
    gmvMaxRepo.saveCampaign(campaign)
    if (!gmvMaxRepo.listPolicies().some((policy) => policy.campaignId === campaign.id)) {
      gmvMaxRepo.savePolicy(defaultGmvMaxPolicy(campaign.id))
    }
    saved.push(campaign)
  }
  return saved
}

export function chunks<T>(items: T[], size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size))
}

export async function syncMetricsForBinding(binding: GmvMaxAccountBinding, campaigns: GmvMaxCampaign[], realtime = false) {
  const now = Date.now()
  const range = realtime
    ? { startDate: zonedDateParts(binding.timezone, now).date, endDate: zonedDateParts(binding.timezone, now).date }
    : completedReportRange(binding.timezone, 30, now)
  const saved: GmvMaxDailyMetric[] = []
  for (const batch of chunks(campaigns, 100)) {
    if (!batch.length) continue
    const pageSize = 1000
    const pageFingerprints = new Set<string>()
    let page = 1
    while (page <= 100) {
      const requestReport = (metrics: string[]) => gmvMaxMcpClient.call(binding.connectionId, 'gmv_max_report_get', {
        advertiser_id: binding.advertiserId,
        store_ids: [binding.storeId],
        start_date: range.startDate,
        end_date: range.endDate,
        metrics,
        dimensions: ['campaign_id', 'stat_time_day'],
        filtering: {
          campaign_ids: batch.map((campaign) => campaign.id),
          gmv_max_promotion_types: [binding.campaignType],
        },
        page,
        page_size: pageSize,
      })
      const extendedMetrics = extendedReportMetricsUnsupported.has(binding.connectionId) ? REPORT_METRICS : reportMetricsFor(binding.campaignType, realtime)
      let result: Awaited<ReturnType<typeof requestReport>>
      try {
        result = await requestReport(extendedMetrics)
      } catch (error) {
        // Older accounts / API versions may reject net_cost or roas_bid: fall back to the original fields.
        if (extendedMetrics === REPORT_METRICS) throw error
        extendedReportMetricsUnsupported.add(binding.connectionId)
        result = await requestReport(REPORT_METRICS)
      }
      const rows = findArray(result.data, ['list', 'rows', 'report_list'])
      if (repeatedPage(rows, pageFingerprints)) break
      for (const row of rows) {
        const dimensions = row.dimensions || row.dimension || {}
        const metrics = row.metrics || row.metric || row
        const campaignId = text(dimensions.campaign_id || row.campaign_id)
        const campaign = batch.find((item) => item.id === campaignId)
        const statDate = text(dimensions.stat_time_day || row.stat_time_day || row.stat_date)
        if (!campaign || !statDate) continue
        const cost = numberText(metrics.cost)
        if (realtime) {
          const local = zonedDateParts(binding.timezone, now)
          const window = getGmvMaxSixHourWindow(local.date, local.hour)
          const previous = gmvMaxRepo.listRealtimeSamples(campaign.id)
            .filter((item) => item.localDate === local.date && item.windowKey === window.key)
            .sort((left, right) => (left.sampledAt || left.syncedAt) - (right.sampledAt || right.syncedAt))
            .at(-1)
          const cumulative = {
            cost,
            grossRevenue: numberText(metrics.gross_revenue),
            orders: numberText(metrics.orders),
          }
          const deltas = buildGmvMaxRealtimeDeltas(cumulative, previous ? {
            cost: previous.cumulativeCost || previous.cost,
            grossRevenue: previous.cumulativeGrossRevenue || previous.grossRevenue,
            orders: previous.cumulativeOrders || previous.orders,
          } : undefined)
          gmvMaxRepo.saveRealtimeSample({
            id: hash(campaign.id, statDate, now), campaignId: campaign.id, statDate, cost,
            orders: cumulative.orders, grossRevenue: cumulative.grossRevenue, syncedAt: now,
            sampledAt: now,
            localDate: local.date,
            localTime: `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`,
            windowKey: window.key,
            windowIndex: window.index,
            cumulativeCost: cumulative.cost,
            cumulativeGrossRevenue: cumulative.grossRevenue,
            cumulativeOrders: cumulative.orders,
            ...deltas,
            dataFreshness: deltas.resetDetected ? 'invalid' : 'fresh',
          })
          continue
        }
        const budget = gmvMaxDecimal.parse(campaign.budget)
        const utilization = budget > 0n ? (gmvMaxDecimal.parse(cost) * 10_000n) / budget : 0n
        const metric: GmvMaxDailyMetric = {
          id: hash(campaign.id, statDate), campaignId: campaign.id, advertiserId: binding.advertiserId,
          storeId: binding.storeId, campaignType: campaign.campaignType, statDate, cost,
          grossRevenue: numberText(metrics.gross_revenue), roi: numberText(metrics.roi), orders: numberText(metrics.orders),
          budgetUtilization: gmvMaxDecimal.format(utilization, 4), raw: row, syncedAt: now,
        }
        gmvMaxRepo.saveMetric(metric)
        saved.push(metric)
      }
      if (!hasNextGmvMaxPage(result.data, page, pageSize, rows.length)) break
      page += 1
    }
  }
  return saved
}

export function compatibilityAudit(binding: GmvMaxAccountBinding, action: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  gmvMaxRepo.saveAudit({
    id: randomUUID(), connectionId: binding.connectionId, bindingId: binding.id, action, status: 'failed',
    requestSummary: { advertiserId: binding.advertiserId, storeId: binding.storeId }, error: message, createdAt: Date.now(), completedAt: Date.now(),
  })
}

export async function syncProductsForBinding(binding: GmvMaxAccountBinding) {
  const runtime = await gmvMaxMcpClient.connect(binding.connectionId, false)
  if (!runtime.capabilities?.product_read) return
  try {
    const pageSize = 100
    const existing = new Map(gmvMaxRepo.listProductCosts()
      .filter((item) => item.storeId === binding.storeId && !item.campaignId)
      .map((item) => [item.productId, item]))
    const pageFingerprints = new Set<string>()
    let page = 1
    while (page <= 100) {
      const result = await gmvMaxMcpClient.call(binding.connectionId, 'store_product_get', {
        advertiser_id: binding.advertiserId,
        store_id: binding.storeId,
        bc_id: binding.businessCenterId,
        filtering: { ad_creation_eligible: 'GMV_MAX' },
        page,
        page_size: pageSize,
      })
      const rows = findArray(result.data, ['list', 'products', 'product_list'])
      const productRows = rows.length ? rows : findEntityArray(result.data, ['item_group_id', 'product_id', 'product_name'])
      if (repeatedPage(productRows, pageFingerprints)) break
      for (const row of productRows) {
        const productId = text(row.item_group_id || row.product_id || row.id)
        if (!productId) continue
        const current = existing.get(productId)
        const now = Date.now()
        const catalogMinPrice = numberText(row.min_price ?? row.price ?? row.sale_price, '')
        const catalogMaxPrice = numberText(row.max_price ?? row.price ?? row.sale_price, catalogMinPrice)
        gmvMaxRepo.saveProductCost({
          id: current?.id || hash(binding.storeId, productId), storeId: binding.storeId, productId,
          productName: text(row.product_name || row.title || row.name) || current?.productName,
          imageUrl: productImageUrl(row) || current?.imageUrl,
          categoryName: productCategoryName(row) || current?.categoryName,
          inventory: productInventory(row) || current?.inventory,
          skuCount: productSkuCount(row) || current?.skuCount,
          sellingPrice: current?.sellingPrice || (catalogMinPrice === catalogMaxPrice ? catalogMinPrice : ''),
          catalogMinPrice,
          catalogMaxPrice,
          variants: current?.variants || [],
          currency: current?.currency || binding.currency,
          catalogStatus: text(row.status) || current?.catalogStatus,
          gmvMaxAdsStatus: text(row.gmv_max_ads_status) || current?.gmvMaxAdsStatus,
          catalogSyncedAt: now,
          purchaseCost: current?.purchaseCost || '', firstMileCost: current?.firstMileCost || '', lastMileCost: current?.lastMileCost || '',
          warehousingCost: current?.warehousingCost || '', platformCommissionRate: current?.platformCommissionRate || '', creatorCommissionRate: current?.creatorCommissionRate || '',
          expectedReturnRate: current?.expectedReturnRate || '', returnLossRate: current?.returnLossRate || '', updatedAt: current?.updatedAt || now,
        })
      }
      if (!hasNextGmvMaxPage(result.data, page, pageSize, productRows.length)) break
      page += 1
    }
  } catch (error) { compatibilityAudit(binding, 'store_product_get', error) }
}

export async function syncCreativeAssetsForBinding(binding: GmvMaxAccountBinding) {
  const runtime = await gmvMaxMcpClient.connect(binding.connectionId, false)
  if (!runtime.capabilities?.creative_read) return
  const identityRows: Record<string, any>[] = []
  try {
    const pageFingerprints = new Set<string>()
    let page = 1
    while (page <= 100) {
      const result = await gmvMaxMcpClient.call(binding.connectionId, 'gmv_max_identity_get', {
        advertiser_id: binding.advertiserId,
        store_id: binding.storeId,
        store_authorized_bc_id: binding.businessCenterId,
        page,
        page_size: 100,
      })
      const rows = findArray(result.data, ['list', 'identities', 'identity_list'])
      const identities = rows.length ? rows : findEntityArray(result.data, ['identity_id'])
      if (repeatedPage(identities, pageFingerprints)) break
      identityRows.push(...identities)
      for (const row of identities) {
        const creativeId = text(row.identity_id || row.id)
        if (!creativeId) continue
        gmvMaxRepo.saveCreativeAsset({
          id: hash(binding.storeId, 'identity', creativeId), storeId: binding.storeId,
          creativeId, kind: 'identity', name: text(row.display_name || row.identity_name || row.name) || undefined,
          status: text(row.status || row.operation_status) || undefined, raw: row, syncedAt: Date.now(),
        })
      }
      if (!hasNextGmvMaxPage(result.data, page, 100, identities.length)) break
      page += 1
    }
  } catch (error) { compatibilityAudit(binding, 'gmv_max_identity_get', error) }

  const mergedIdentityRows = mergeGmvMaxIdentityRows([
    ...identityRows,
    ...extractGmvMaxCampaignIdentityRows(gmvMaxRepo.listCampaigns(), binding.storeId),
  ])
  for (const row of mergedIdentityRows) {
    const creativeId = text(row.identity_id || row.id)
    if (!creativeId) continue
    gmvMaxRepo.saveCreativeAsset({
      id: hash(binding.storeId, 'identity', creativeId), storeId: binding.storeId,
      creativeId, kind: 'identity', name: text(row.display_name || row.identity_name || row.name) || undefined,
      status: text(row.status || row.operation_status) || undefined, raw: row, syncedAt: Date.now(),
    })
  }

  const identityList = mergedIdentityRows
    .map((row) => buildGmvMaxVideoIdentity(row, binding.storeId))
    .filter((item) => item.identity_id && item.identity_type)
  const savedVideoIds = new Set<string>()

  const syncVideoRequest = async (request: Record<string, unknown>) => {
    try {
      const pageFingerprints = new Set<string>()
      let page = 1
      while (page <= 100) {
        const result = await gmvMaxMcpClient.call(binding.connectionId, 'gmv_max_video_get', {
          advertiser_id: binding.advertiserId,
          store_id: binding.storeId,
          store_authorized_bc_id: binding.businessCenterId,
          ...request,
          page,
          page_size: 50,
        })
        const rows = findArray(result.data, ['list', 'videos', 'video_list'])
        const videos = rows.length ? rows : findEntityArray(result.data, ['video_id', 'item_id'])
        if (repeatedPage(videos, pageFingerprints)) break
        for (const row of videos) {
          const creativeId = text(row.video_id || row.item_id || row.id)
          if (!creativeId || savedVideoIds.has(creativeId)) continue
          savedVideoIds.add(creativeId)
          gmvMaxRepo.saveCreativeAsset({
            id: hash(binding.storeId, 'video', creativeId), campaignId: text(row.campaign_id) || undefined, storeId: binding.storeId,
            creativeId, kind: 'video', name: text(row.video_name || row.item_name || row.name) || undefined,
            status: text(row.status || row.operation_status) || undefined, raw: row, syncedAt: Date.now(),
          })
        }
        if (!hasNextGmvMaxPage(result.data, page, 50, videos.length)) break
        page += 1
      }
    } catch (error) {
      const identities = Array.isArray(request.identity_list)
        ? request.identity_list as Array<Record<string, unknown>>
        : []
      if (identities.length > 1) {
        const middle = Math.ceil(identities.length / 2)
        await syncVideoRequest({ identity_list: identities.slice(0, middle) })
        await syncVideoRequest({ identity_list: identities.slice(middle) })
        return
      }
      compatibilityAudit(binding, 'gmv_max_video_get', error)
    }
  }

  for (const identities of chunks(identityList, 20)) {
    await syncVideoRequest({ identity_list: identities })
  }
  await syncVideoRequest({ need_auth_code_video: true })
  backfillCampaignPostCovers(binding, savedVideoIds)
}

// Posts picked by hand inside a campaign carry cover, caption and account in the campaign details;
// the video list above leaves out posts GMV MAX is already running, so save these as video assets too.
export function backfillCampaignPostCovers(binding: GmvMaxAccountBinding, savedVideoIds: Set<string>) {
  const campaigns = gmvMaxRepo.listCampaigns().filter((item) => item.storeId === binding.storeId)
  for (const { campaignId, row } of extractGmvMaxCampaignPostVideos(campaigns, binding.storeId)) {
    const creativeId = text(row.item_id)
    if (!creativeId || savedVideoIds.has(creativeId)) continue
    gmvMaxRepo.saveCreativeAsset({
      id: hash(binding.storeId, 'video', campaignId, creativeId), campaignId, storeId: binding.storeId,
      creativeId, kind: 'video', name: text(row.video_name || row.item_name || row.name) || undefined,
      status: text(row.status || row.operation_status) || undefined, raw: row, syncedAt: Date.now(),
    })
  }
}

export async function syncCreativeMetricsForBinding(binding: GmvMaxAccountBinding, campaigns: GmvMaxCampaign[]) {
  const runtime = await gmvMaxMcpClient.connect(binding.connectionId, false)
  if (!runtime.capabilities?.core_read || binding.campaignType !== 'PRODUCT' || !campaigns.length) return
  const range = completedReportRange(binding.timezone, 30)
  try {
    for (const batch of chunks(campaigns, 100)) {
      const productPairs: Array<{ campaignId: string; itemGroupId: string }> = []
      const productPageFingerprints = new Set<string>()
      let productPage = 1
      while (productPage <= 100) {
        const productResult = await gmvMaxMcpClient.call(binding.connectionId, 'gmv_max_report_get', buildGmvMaxProductReportRequest({
          advertiserId: binding.advertiserId,
          storeId: binding.storeId,
          campaignIds: batch.map((campaign) => campaign.id),
          campaignType: binding.campaignType,
          startDate: range.startDate,
          endDate: range.endDate,
          page: productPage,
        }))
        const productRows = findArray(productResult.data, ['list', 'rows', 'report_list'])
        if (repeatedPage(productRows, productPageFingerprints)) break
        for (const row of productRows) {
          const pair = parseGmvMaxProductReportIds(row)
          if (pair) productPairs.push(pair)
        }
        if (!hasNextGmvMaxPage(productResult.data, productPage, 1000, productRows.length)) break
        productPage += 1
      }
      const itemGroupIds = [...new Set(productPairs.map((pair) => pair.itemGroupId))]
      if (!itemGroupIds.length) continue
      for (const itemGroupBatch of chunks(itemGroupIds, 100)) {
        const pageFingerprints = new Set<string>()
        let page = 1
        while (page <= 100) {
          const result = await gmvMaxMcpClient.call(binding.connectionId, 'gmv_max_report_get', buildGmvMaxCreativeReportRequest({
            advertiserId: binding.advertiserId,
            storeId: binding.storeId,
            campaignIds: batch.map((campaign) => campaign.id),
            itemGroupIds: itemGroupBatch,
            campaignType: binding.campaignType,
            startDate: range.startDate,
            endDate: range.endDate,
            page,
          }))
          const now = Date.now()
          const rows = findArray(result.data, ['list', 'rows', 'report_list'])
          if (repeatedPage(rows, pageFingerprints)) break
          for (const row of rows) {
            const metric = parseGmvMaxCreativeReportRow(row, binding.storeId, now)
            if (!metric) continue
            const legacyId = hash(metric.campaignId, metric.creativeId, metric.statDate)
            const id = buildGmvMaxCreativeMetricId(metric)
            if (legacyId !== id) gmvMaxRepo.removeCreativeMetric(legacyId)
            gmvMaxRepo.saveCreativeMetric({ ...metric, id })
          }
          if (!hasNextGmvMaxPage(result.data, page, 1000, rows.length)) break
          page += 1
        }
      }
    }
  } catch (error) { compatibilityAudit(binding, 'creative_report_sync', error) }
}

export async function syncSessionsForBinding(binding: GmvMaxAccountBinding, campaigns: GmvMaxCampaign[]) {
  const runtime = await gmvMaxMcpClient.connect(binding.connectionId, false)
  if (!runtime.capabilities?.session_read) return
  for (const campaign of campaigns.filter((item) => policyFor(item.id).sessionPermission)) {
    try {
      const result = await gmvMaxMcpClient.call(binding.connectionId, 'campaign_gmv_max_session_list_get', { advertiser_id: binding.advertiserId, campaign_id: campaign.id })
      const syncedAt = Date.now()
      for (const session of sessionSnapshotsFromRows(campaign.id, findArray(result.data, ['list', 'sessions', 'session_list']), syncedAt)) gmvMaxRepo.saveSession(session)
    } catch (error) { compatibilityAudit(binding, 'campaign_gmv_max_session_list_get', error) }
  }
}

export function latestExecutedAt(campaignId: string) {
  return gmvMaxRepo.listCampaignRecommendations(campaignId)
    .filter((item) => item.status === 'executed')
    .reduce((latest, item) => Math.max(latest, Number(item.executedAt || 0)), 0) || undefined
}

export function expireUnsupportedSessionRecommendations(now = Date.now()) {
  for (const recommendation of gmvMaxRepo.listRecommendations()) {
    if (recommendation.actionType !== 'session'
      || !['pending', 'approved', 'failed'].includes(recommendation.status)
      || !isUnsupportedGmvMaxSessionAction(recommendation.actionPayload)) continue
    gmvMaxRepo.removeActionLock(recommendation.campaignId, 'session')
    gmvMaxRepo.saveRecommendation({
      ...recommendation,
      status: 'expired',
      retryAllowed: false,
      platformStateVerified: true,
      lastError: 'GMV_MAX_SESSION_ITEM_UNSUPPORTED',
      updatedAt: now,
    })
    cancelSopInterventionForRecommendation(recommendation.id, now)
  }
}

export function policyFor(campaignId: string) {
  const defaults = defaultGmvMaxPolicy(campaignId)
  const stored = gmvMaxRepo.getPolicy(campaignId)
  if (!stored) return defaults
  return {
    ...defaults,
    ...stored,
    shadowStartedAt: resolveGmvMaxShadowStartedAt(stored, defaults.shadowStartedAt),
  }
}

export type GmvMaxProfitData = {
  productCosts: GmvMaxProductCost[]
  storeCosts: GmvMaxStoreCost[]
  bindingsById: Map<string, GmvMaxAccountBinding>
  creativeMetricsByCampaign: Map<string, GmvMaxCreativeMetric[]>
  dailyMetricsByCampaign: Map<string, GmvMaxDailyMetric[]>
  listEntries: GmvMaxListEntry[]
}

export function profitDataSnapshot(
  range?: { startDate: string; endDate: string },
  campaignIds?: string[],
  preloaded?: { creativeMetrics?: GmvMaxCreativeMetric[]; dailyMetrics?: GmvMaxDailyMetric[] },
): GmvMaxProfitData {
  const scopedCampaignIds = [...new Set((campaignIds || []).filter(Boolean))]
  const scopedCampaignIdSet = new Set(scopedCampaignIds)
  const scopedCampaigns = scopedCampaignIds.length ? gmvMaxRepo.listCampaignsByIds(scopedCampaignIds) : []
  const scopedStoreIds = [...new Set(scopedCampaigns.map((item) => item.storeId).filter(Boolean))]
  const scopedBindingIds = [...new Set(scopedCampaigns.map((item) => item.bindingId).filter(Boolean))]
  const creativeMetricsByCampaign = new Map<string, GmvMaxCreativeMetric[]>()
  const creativeMetrics = preloaded?.creativeMetrics
    ? preloaded.creativeMetrics.filter((item) => (!range || (item.statDate.slice(0, 10) >= range.startDate && item.statDate.slice(0, 10) <= range.endDate)) && (!scopedCampaignIds.length || scopedCampaignIdSet.has(item.campaignId)))
    : range ? gmvMaxRepo.listCreativeMetricsRange(range.startDate, range.endDate, { campaignIds: scopedCampaignIds }) : gmvMaxRepo.listCreativeMetrics()
  for (const metric of creativeMetrics) {
    { const bucket = creativeMetricsByCampaign.get(metric.campaignId); if (bucket) bucket.push(metric); else creativeMetricsByCampaign.set(metric.campaignId, [metric]) }
  }
  const dailyMetricsByCampaign = new Map<string, GmvMaxDailyMetric[]>()
  const dailyMetrics = preloaded?.dailyMetrics
    ? preloaded.dailyMetrics.filter((item) => (!range || (item.statDate.slice(0, 10) >= range.startDate && item.statDate.slice(0, 10) <= range.endDate)) && (!scopedCampaignIds.length || scopedCampaignIdSet.has(item.campaignId)))
    : range ? gmvMaxRepo.listMetricsRange(range.startDate, range.endDate, scopedCampaignIds) : gmvMaxRepo.listMetrics()
  for (const metric of dailyMetrics) {
    { const bucket = dailyMetricsByCampaign.get(metric.campaignId); if (bucket) bucket.push(metric); else dailyMetricsByCampaign.set(metric.campaignId, [metric]) }
  }
  const productCosts = scopedCampaignIds.length ? gmvMaxRepo.listProductCostsForScope(scopedStoreIds, scopedCampaignIds) : gmvMaxRepo.listProductCosts()
  const storeCosts = scopedCampaignIds.length ? gmvMaxRepo.listStoreCostsByStoreIds(scopedStoreIds) : gmvMaxRepo.listStoreCosts()
  const bindings = scopedCampaignIds.length ? gmvMaxRepo.listBindingsByIds(scopedBindingIds) : gmvMaxRepo.listBindings()
  const listEntries = scopedCampaignIds.length ? gmvMaxRepo.listListEntriesForScope(scopedStoreIds, scopedCampaignIds) : gmvMaxRepo.listListEntries()
  return {
    productCosts,
    storeCosts,
    bindingsById: new Map(bindings.map((item) => [item.id, item])),
    creativeMetricsByCampaign,
    dailyMetricsByCampaign,
    listEntries,
  }
}

export function dashboardDateRange(input?: { startDate?: string; endDate?: string }, fallbackDays = 30) {
  const fallback = completedReportRange('UTC', fallbackDays)
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(input?.startDate || '')) ? String(input?.startDate) : fallback.startDate
  const endDate = /^\d{4}-\d{2}-\d{2}$/.test(String(input?.endDate || '')) ? String(input?.endDate) : fallback.endDate
  return startDate <= endDate ? { startDate, endDate } : { startDate: endDate, endDate: startDate }
}

export function analyzeProductIntelligence(campaigns: GmvMaxCampaign[], now = Date.now(), profitData = profitDataSnapshot(), creativeCounts?: Map<string, number>) {
  return campaigns.flatMap((campaign) => analyzeGmvMaxProductIntelligence({
    campaign,
    policy: policyFor(campaign.id),
    metrics: profitData.creativeMetricsByCampaign.get(campaign.id) || [],
    productCosts: profitData.productCosts,
    storeCost: profitData.storeCosts.find((item) => item.storeId === campaign.storeId),
    listEntries: profitData.listEntries,
    currency: profitData.bindingsById.get(campaign.bindingId)?.currency,
    now,
    creativeCounts,
  }))
}

/** 商品分析页：只要每个商品每天的合计，不用把每条素材的原始数据都读出来 */
function productAnalysisData(range: { startDate: string; endDate: string }, campaignIds: string[]) {
  const { days, creativeCounts } = gmvMaxRepo.listCreativeProductDaily(range.startDate, range.endDate, campaignIds)
  const creativeMetrics = days.map((row): GmvMaxCreativeMetric => ({
    id: `${row.campaignId}:${row.itemGroupId}:${row.statDate}`,
    campaignId: row.campaignId,
    storeId: row.storeId,
    creativeId: '',
    creativeName: '',
    itemGroupId: row.itemGroupId || undefined,
    statDate: row.statDate,
    cost: Number(row.cost || 0).toFixed(4),
    grossRevenue: Number(row.revenue || 0).toFixed(4),
    orders: Number(row.orders || 0).toFixed(4),
  } as GmvMaxCreativeMetric))
  const data = profitDataSnapshot(range, campaignIds, { creativeMetrics })
  const named = new Set(data.productCosts.filter((item) => item.productName).map((item) => item.productId))
  const names = gmvMaxRepo.creativeProductNames(range.startDate, range.endDate, days.map((row) => row.itemGroupId).filter((id) => id && !named.has(id)))
  if (names.size) for (const metric of creativeMetrics) {
    const name = names.get(`${metric.campaignId}:${metric.itemGroupId}`)
    if (name) metric.raw = { product_name: name }
  }
  return { data, creativeCounts }
}

export function productPage(input?: {
  /** 只看这几个商品（从提醒、商品抽屉点过来） */
  productIds?: string[]
  page?: number
  pageSize?: number
  startDate?: string
  endDate?: string
  storeId?: string
  campaignId?: string
  state?: string
  allocationState?: string
  search?: string
  minSpend?: number
  minOrders?: number
  minRoi?: number
  minScore?: number
  sortBy?: string
  sortDirection?: 'asc' | 'desc'
}) {
  const range = dashboardDateRange(input, 30)
  const page = Math.max(1, Math.trunc(Number(input?.page) || 1))
  const pageSize = Math.min(100, Math.max(10, Math.trunc(Number(input?.pageSize) || 25)))
  const campaigns = gmvMaxRepo.listCampaigns().filter((item) => {
    if (input?.storeId && input.storeId !== 'all' && item.storeId !== input.storeId) return false
    if (input?.campaignId && input.campaignId !== 'all' && item.id !== input.campaignId) return false
    return true
  })
  const campaignMap = new Map(campaigns.map((item) => [item.id, item]))
  const { data: profitData, creativeCounts } = productAnalysisData(range, campaigns.map((item) => item.id))
  const query = String(input?.search || '').trim().toLowerCase()
  const onlyProducts = input?.productIds?.length ? new Set(input.productIds.map(String)) : null
  const rows = mergeGmvMaxProductInsights(analyzeProductIntelligence(campaigns, Date.now(), profitData, creativeCounts), campaigns).filter((item) => {
    const campaign = campaignMap.get(item.campaignId)
    const seriesNames = (item.promotionSeries || []).map((series) => series.campaignName).join(' ')
    const haystack = `${item.productName || ''} ${item.productId} ${item.categoryName || ''} ${item.catalogStatus || ''} ${item.gmvMaxAdsStatus || ''} ${campaign?.name || ''} ${seriesNames} ${item.campaignId} ${item.storeId}`.toLowerCase()
    if (onlyProducts && !onlyProducts.has(String(item.productId))) return false
    if (query && !haystack.includes(query)) return false
    if (input?.state && input.state !== 'all' && item.state !== input.state) return false
    if (input?.allocationState && input.allocationState !== 'all' && item.allocationState !== input.allocationState) return false
    if (Number(input?.minSpend) > 0 && Number(item.spend) < Number(input?.minSpend)) return false
    if (Number(input?.minOrders) > 0 && Number(item.orders) < Number(input?.minOrders)) return false
    if (Number(input?.minRoi) > 0 && Number(item.roi) < Number(input?.minRoi)) return false
    if (Number(input?.minScore) > 0 && item.score < Number(input?.minScore)) return false
    return true
  })
  const sortBy = ['productName', 'sellingPrice', 'inventory', 'score', 'spend', 'grossRevenue', 'orders', 'roi', 'roiTrendPercent', 'estimatedProfit', 'creativeCount', 'daysObserved', 'spendShare'].includes(String(input?.sortBy)) ? String(input?.sortBy) : 'grossRevenue'
  const direction = input?.sortDirection === 'asc' ? 1 : -1
  rows.sort((left, right) => {
    if (sortBy === 'estimatedProfit' && left.profitEstimateAvailable !== right.profitEstimateAvailable) {
      return left.profitEstimateAvailable ? -1 : 1
    }
    if (sortBy === 'productName') return direction * String(left.productName || left.productId).localeCompare(String(right.productName || right.productId))
    return direction * ((Number((left as any)[sortBy]) || 0) - (Number((right as any)[sortBy]) || 0))
  })
  const summary = rows.reduce((result, item) => {
    result.spend += Number(item.spend) || 0
    result.revenue += Number(item.grossRevenue) || 0
    result.orders += Number(item.orders) || 0
    if (item.profitEstimateAvailable) result.estimatedProfit += Number(item.estimatedProfit) || 0
    result.scaleReady += Number(item.state === 'scale_ready')
    result.testing += Number(['cold_start', 'testing'].includes(item.state))
    result.atRisk += Number(['declining', 'losing'].includes(item.state))
    result.costBlocked += Number(item.state === 'blocked')
    return result
  }, { spend: 0, revenue: 0, orders: 0, estimatedProfit: 0, scaleReady: 0, testing: 0, atRisk: 0, costBlocked: 0 })
  const offset = (page - 1) * pageSize
  return {
    items: rows.slice(offset, offset + pageSize), total: rows.length, page, pageSize,
    startDate: range.startDate, endDate: range.endDate,
    summary: { ...summary, roi: summary.spend > 0 ? summary.revenue / summary.spend : 0 },
  }
}

export function cancelSopInterventionForRecommendation(recommendationId: string, cancelledAt: number) {
  const intervention = gmvMaxRepo.listSopInterventions().find((item) => item.recommendationId === recommendationId && item.status === 'draft')
  if (!intervention) return
  gmvMaxRepo.saveSopIntervention({ ...intervention, status: 'cancelled', outcome: 'The linked approval action was rejected.', updatedAt: cancelledAt })
}
