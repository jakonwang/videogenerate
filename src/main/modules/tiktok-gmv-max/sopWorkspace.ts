import { gmvMaxRepo } from './sqlite'
import { buildGmvMaxSopIssueResolutions } from './resolutions'
import { policyFor } from './bindingSync'
import type { GmvMaxSopReminder, GmvMaxCoachRun, GmvMaxSopInstance, GmvMaxSopCreativeVideo, GmvMaxCreativeMetric, GmvMaxSyncAction } from './types'
import { hash, text } from './responseParsing'
import { buildGmvMaxProductProfile } from './coach'
import { latestCreativeInsights } from './pages'
import { classifyGmvMaxCreativeGrade } from './sop'

export const syncJobs = new Map<GmvMaxSyncAction, Promise<unknown>>()

export function recoverInterruptedSyncJobs(now = Date.now()) {
  for (const job of gmvMaxRepo.listSyncJobs()) {
    // A running job without an in-memory worker belongs to a previous process or renderer.
    if (job.status !== 'running' || syncJobs.has(job.action)) continue
    gmvMaxRepo.saveSyncJob({
      ...job,
      status: 'interrupted',
      message: 'Synchronization was interrupted before completion.',
      error: 'The application closed or lost the synchronization process. Review the last completed phase and retry.',
      updatedAt: now,
    })
  }
}

export function nestedSopCreativeValue(raw: Record<string, unknown>, keys: string[]) {
  const scopes = [raw, raw.video_info, raw.identity_info]
    .filter((value): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value))
  for (const scope of scopes) {
    for (const key of keys) {
      const value = scope[key]
      if (typeof value === 'string' && value.trim()) return value.trim()
      if (typeof value === 'number' && Number.isFinite(value)) return String(value)
    }
  }
  return ''
}

export function sopCreativeUrl(raw: Record<string, unknown>, keys: string[]) {
  const value = nestedSopCreativeValue(raw, keys)
  return /^https?:\/\//i.test(value) ? value : undefined
}

/**
 * metrics：不带原始返回的素材日报（gmvMaxRepo.listCreativeMetricsLite）。封面、视频地址这些只看每个素材最新的那一行，
 * 那几行的原始返回另外按 id 取，不用为了它把几十万行的原始数据都读进内存。
 */
export function buildSopCreativeVideos(
  instances: Array<GmvMaxSopInstance & { targetRoi: string; profitFloor: string }>,
  metrics: GmvMaxCreativeMetric[],
): GmvMaxSopCreativeVideo[] {
  const insights = latestCreativeInsights([...new Set(instances.map((item) => item.campaignId))])
  const assets = gmvMaxRepo.listCreativeAssets()
  const now = Date.now()
  const scopeKey = (campaignId: string, creativeId: string, productId?: string) => `${campaignId}:${creativeId}:${productId || 'unscoped'}`
  const metricsByScope = new Map<string, GmvMaxCreativeMetric[]>()
  const latestByScope = new Map<string, GmvMaxCreativeMetric>()
  for (const metric of metrics) {
    const key = scopeKey(metric.campaignId, metric.creativeId, metric.itemGroupId)
    { const bucket = metricsByScope.get(key); if (bucket) bucket.push(metric); else metricsByScope.set(key, [metric]) }
    const latest = latestByScope.get(key)
    if (!latest || metric.statDate.localeCompare(latest.statDate) > 0 || (metric.statDate === latest.statDate && metric.syncedAt > latest.syncedAt)) latestByScope.set(key, metric)
  }
  const insightsByCampaign = new Map<string, typeof insights>()
  for (const insight of insights) { const bucket = insightsByCampaign.get(insight.campaignId); if (bucket) bucket.push(insight); else insightsByCampaign.set(insight.campaignId, [insight]) }
  const usedInsight = (instance: (typeof instances)[number], insight: (typeof insights)[number]) => insight.source !== 'product_card'
    && !insight.creativeId.startsWith('product-card:')
    && insight.campaignId === instance.campaignId
    && (!instance.productId || insight.itemGroupId === instance.productId)
  const latestIds = new Set<string>()
  for (const instance of instances) {
    for (const insight of insightsByCampaign.get(instance.campaignId) || []) {
      if (!usedInsight(instance, insight)) continue
      const latest = latestByScope.get(scopeKey(instance.campaignId, insight.creativeId, insight.itemGroupId))
      if (latest) latestIds.add(latest.id)
    }
  }
  const latestRaws = gmvMaxRepo.creativeMetricRaws([...latestIds])
  const campaignAssets = new Map<string, (typeof assets)[number]>()
  const storeAssets = new Map<string, (typeof assets)[number]>()
  for (const asset of assets) {
    if (asset.campaignId) campaignAssets.set(`${asset.storeId}:${asset.campaignId}:${asset.creativeId}`, asset)
    else storeAssets.set(`${asset.storeId}:${asset.creativeId}`, asset)
  }
  const average = (items: GmvMaxCreativeMetric[], field: keyof GmvMaxCreativeMetric) => {
    const values = items.map((item) => Number(item[field])).filter(Number.isFinite)
    return values.length ? String(values.reduce((sum, value) => sum + value, 0) / values.length) : undefined
  }

  return instances.flatMap((instance) => (insightsByCampaign.get(instance.campaignId) || [])
    .filter((insight) => usedInsight(instance, insight))
    .map((insight) => {
      const scope = scopeKey(instance.campaignId, insight.creativeId, insight.itemGroupId)
      const scopedMetrics = metricsByScope.get(scope) || []
      const latestLite = latestByScope.get(scope)
      const latestMetric = latestLite ? { ...latestLite, raw: latestRaws.get(latestLite.id) || latestLite.raw || {} } : undefined
      const asset = campaignAssets.get(`${instance.storeId}:${instance.campaignId}:${insight.creativeId}`)
        || storeAssets.get(`${instance.storeId}:${insight.creativeId}`)
      const raw = { ...(asset?.raw || {}), ...(latestMetric?.raw || {}) }
      const spend = scopedMetrics.reduce((sum, item) => sum + (Number(item.cost) || 0), 0)
      const gmv = scopedMetrics.reduce((sum, item) => sum + (Number(item.grossRevenue) || 0), 0)
      const orders = scopedMetrics.reduce((sum, item) => sum + (Number(item.orders) || 0), 0)
      const roi = spend > 0 ? gmv / spend : undefined
      const ctr = average(scopedMetrics, 'ctr')
      const cvr = average(scopedMetrics, 'conversionRate')
      const play2sRate = average(scopedMetrics, 'play2sRate')
      const playDepth = average(scopedMetrics, 'playDepth')
      const dates = [...new Set(scopedMetrics.map((item) => item.statDate.slice(0, 10)).filter(Boolean))].sort()
      const reportEnd = dates.at(-1)
      const freshnessAge = reportEnd ? Math.floor((now - Date.parse(`${reportEnd}T23:59:59.999Z`)) / 86_400_000) : Number.POSITIVE_INFINITY
      const freshness = !reportEnd ? 'missing' as const : freshnessAge > 2 ? 'stale' as const : 'fresh' as const
      const targetRoi = Math.max(Number(instance.targetRoi) || 0, Number(instance.profitFloor) || 0)
      const aggregateMetric = latestMetric ? {
        ...latestMetric,
        cost: String(spend),
        grossRevenue: String(gmv),
        orders: String(orders),
        roi: roi === undefined ? '0' : String(roi),
        productImpressions: String(scopedMetrics.reduce((sum, item) => sum + (Number(item.productImpressions) || 0), 0)),
        productClicks: String(scopedMetrics.reduce((sum, item) => sum + (Number(item.productClicks) || 0), 0)),
      } : undefined
      const grade = classifyGmvMaxCreativeGrade({ insight, metric: aggregateMetric, targetRoi })
      const deliveryStatus = latestMetric?.status || asset?.status || nestedSopCreativeValue(raw, ['creative_delivery_status', 'operation_status', 'status']) || undefined
      const videoId = nestedSopCreativeValue(raw, ['item_id', 'video_id']) || insight.creativeId
      const externalUrl = /^\d{10,24}$/.test(videoId) ? `https://www.tiktok.com/@_/video/${encodeURIComponent(videoId)}` : undefined
      const videoUrl = sopCreativeUrl(raw, ['preview_url', 'video_url', 'play_url', 'download_url'])
      const coverUrl = sopCreativeUrl(raw, ['video_cover_url', 'cover_url', 'thumbnail_url', 'poster_url', 'image_url'])
      const duration = Number(nestedSopCreativeValue(raw, ['duration']))
      const analysisCodes: string[] = []
      if (!scopedMetrics.length) analysisCodes.push('data_missing')
      if (!coverUrl && !videoUrl && !asset) analysisCodes.push('media_unavailable')
      if (freshness === 'stale') analysisCodes.push('data_stale')
      if (grade === 'S' && roi !== undefined && roi >= targetRoi) analysisCodes.push('profitable_winner')
      if (ctr !== undefined && Number(ctr) >= 0.01 && cvr !== undefined && Number(cvr) < 0.02) analysisCodes.push('conversion_gap')
      if (ctr !== undefined && Number(ctr) < 0.005) analysisCodes.push('opening_weak')
      if (playDepth !== undefined && Number(playDepth) < 0.1) analysisCodes.push('retention_weak')
      if (Number(insight.roiTrendPercent) <= -15) analysisCodes.push('fatigue_risk')
      if (String(deliveryStatus || '').toUpperCase().includes('NOT_DELIVERING')) analysisCodes.push('delivery_inactive')
      if (!analysisCodes.length) analysisCodes.push('stable_observation')
      const sourceText = nestedSopCreativeValue(raw, ['text', 'title'])
      const preferredName = [insight.creativeName, latestMetric?.creativeName, asset?.name, sourceText]
        .map((value) => text(value))
        .find((value) => value && value !== insight.creativeId && !/^\d+$/.test(value))

      return {
        id: hash(instance.id, insight.creativeId, insight.itemGroupId || 'unscoped'),
        sopInstanceId: instance.id,
        campaignId: instance.campaignId,
        creativeId: insight.creativeId,
        productId: insight.itemGroupId,
        name: preferredName || sourceText || insight.creativeId,
        grade,
        source: insight.source || latestMetric?.source || 'owned',
        authorizationType: nestedSopCreativeValue(raw, ['tt_account_authorization_type', 'authorization_type', 'identity_type']) || undefined,
        authorizationStatus: nestedSopCreativeValue(raw, ['authorization_status']) || (nestedSopCreativeValue(raw, ['identity_authorized_bc_id']) ? 'AUTHORIZED' : undefined),
        deliveryStatus,
        coverUrl,
        videoUrl,
        embedUrl: !videoUrl && /^\d{10,24}$/.test(videoId) ? `https://www.tiktok.com/player/v1/${encodeURIComponent(videoId)}?controls=1` : undefined,
        externalUrl,
        durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : undefined,
        reportingStartDate: dates[0],
        reportingEndDate: reportEnd,
        freshness,
        syncedAt: Math.max(asset?.syncedAt || 0, ...scopedMetrics.map((item) => item.syncedAt || 0)) || undefined,
        performance: {
          available: scopedMetrics.length > 0,
          samples: scopedMetrics.length,
          days: dates.length,
          spend: scopedMetrics.length ? String(spend) : undefined,
          gmv: scopedMetrics.length ? String(gmv) : undefined,
          roi: roi === undefined ? undefined : String(roi),
          orders: scopedMetrics.length ? String(orders) : undefined,
          ctr,
          cvr,
          cpa: orders > 0 ? String(spend / orders) : undefined,
          play2sRate,
          playDepth,
        },
        intelligence: {
          state: insight.state,
          score: insight.score,
          roiTrendPercent: insight.roiTrendPercent,
          ctrTrendPercent: insight.ctrTrendPercent,
          signals: insight.signals,
        },
        analysisCodes,
      }
    })
    .sort((a, b) => {
      const mediaDifference = Number(Boolean(b.coverUrl || b.videoUrl)) - Number(Boolean(a.coverUrl || a.videoUrl))
      if (mediaDifference) return mediaDifference
      const gradeRank = { S: 4, A: 3, B: 2, C: 1 }
      const gradeDifference = gradeRank[b.grade] - gradeRank[a.grade]
      if (gradeDifference) return gradeDifference
      return (Number(b.performance.gmv) || 0) - (Number(a.performance.gmv) || 0)
    }))
}

export async function sopWorkspace() {
  recoverInterruptedSyncJobs()
  const storedInstances = gmvMaxRepo.listSopInstances()
  const campaigns = new Map(gmvMaxRepo.listCampaigns().map((item) => [item.id, item]))
  const bindings = new Map(gmvMaxRepo.listBindings().map((item) => [item.id, item]))
  const productCosts = gmvMaxRepo.listProductCosts()
  const campaignProducts = new Map(productCosts.filter((item) => item.campaignId).map((item) => [`${item.campaignId}:${item.productId}`, item]))
  const storeProducts = new Map(productCosts.map((item) => [`${item.storeId}:${item.productId}`, item]))
  const supplemental = gmvMaxRepo.listSupplementalMetrics()
  const matureAssessments = gmvMaxRepo.listMatureAssessments()
  const decisionSnapshots = gmvMaxRepo.listDecisionSnapshots()
  const experiments = gmvMaxRepo.listExperiments()
  const interventions = gmvMaxRepo.listSopInterventions()
  const tasks = gmvMaxRepo.listSopTasks()
  const recommendations = gmvMaxRepo.listRecommendations()
  const latestSyncJob = gmvMaxRepo.listSyncJobs().sort((a, b) => b.updatedAt - a.updatedAt)[0]
  const latestAssessmentByInstance = new Map<string, (typeof matureAssessments)[number]>()
  for (const item of matureAssessments) if (!latestAssessmentByInstance.has(item.sopInstanceId)) latestAssessmentByInstance.set(item.sopInstanceId, item)
  const activeInterventionByInstance = new Map<string, (typeof interventions)[number]>()
  for (const item of interventions) {
    if ((item.status === 'draft' || item.status === 'pending_verification' || item.status === 'observing') && !activeInterventionByInstance.has(item.sopInstanceId)) activeInterventionByInstance.set(item.sopInstanceId, item)
  }
  const instances = storedInstances.map((instance) => {
    const campaign = campaigns.get(instance.campaignId)
    const binding = bindings.get(instance.bindingId)
    const snapshot = instance.viewSnapshot || {
      metrics: { spend: '0', gmv: '0', roi: '0', orders: '0', aov: '0', costPerOrder: '0', ctr: '0', cvr: '0', creativeExplorationRate: '0', winningCreativeCount: 0, liveUvToOrderCvr: '0', netGmv: '0', netRoi: '0', estimatedNetProfit: '0', completeDays: 0, consecutiveProfitableDays: 0 },
      profitFloor: '0',
      targetRoi: campaign?.roasBid || '0',
      creativeGradeSummary: { S: 0, A: 0, B: 0, C: 0 },
      updatedAt: instance.updatedAt,
    }
    const matureAssessment = latestAssessmentByInstance.get(instance.id)
    const activeIntervention = activeInterventionByInstance.get(instance.id)
    const instanceTasks = tasks.filter((item) => item.sopInstanceId === instance.id)
    const instanceInterventions = interventions.filter((item) => item.sopInstanceId === instance.id)
    const instanceRecommendations = recommendations.filter((item) => item.campaignId === instance.campaignId)
    const instanceSupplemental = supplemental.filter((item) => item.campaignId === instance.campaignId && (!instance.productId || !item.productId || item.productId === instance.productId))
    const product = instance.productId
      ? campaignProducts.get(`${instance.campaignId}:${instance.productId}`) || storeProducts.get(`${instance.storeId}:${instance.productId}`)
      : undefined
    const issueResolutions = buildGmvMaxSopIssueResolutions({
      instance,
      metrics: snapshot.metrics,
      policy: policyFor(instance.campaignId),
      matureAssessment,
      tasks: instanceTasks,
      interventions: instanceInterventions,
      recommendations: instanceRecommendations,
      latestSyncJob,
      profitFloor: snapshot.profitFloor,
      targetRoi: campaign?.roasBid || snapshot.targetRoi,
      campaignOperationStatus: campaign?.operationStatus || 'UNKNOWN',
      creativeCount: Object.values(snapshot.creativeGradeSummary).reduce((sum, value) => sum + value, 0),
      hasLiveMetrics: instanceSupplemental.some((item) => [item.liveUv, item.liveStayRate, item.productClicks, item.addToCart, item.paidOrders].some((value) => value !== undefined)),
    })
    return {
      ...instance,
      metrics: snapshot.metrics,
      campaignName: campaign?.name || instance.campaignId,
      campaignOperationStatus: campaign?.operationStatus || 'UNKNOWN',
      storeName: binding?.storeName || instance.storeId,
      productImageUrl: product?.imageUrl,
      productCatalogStatus: product?.catalogStatus || product?.gmvMaxAdsStatus,
      profitFloor: snapshot.profitFloor,
      targetRoi: campaign?.roasBid || snapshot.targetRoi,
      creativeGradeSummary: snapshot.creativeGradeSummary,
      matureAssessment,
      activeIntervention,
      protectedWinnerCount: snapshot.creativeGradeSummary.S,
      observationDaysRemaining: activeIntervention ? Math.max(0, activeIntervention.requiredDeliveryDays - activeIntervention.observedDeliveryDays) : 0,
      issueResolutions,
    }
  })
  const creativeVideos = buildSopCreativeVideos(instances, await gmvMaxRepo.listCreativeMetricsLite())
  const activeBindingIds = new Set(gmvMaxRepo.listBindings().filter((item) => item.active).map((item) => item.id))
  const eligibleCampaigns = [...campaigns.values()].filter((item) => activeBindingIds.has(item.bindingId))
  const managedCampaignIds = new Set(instances.map((item) => item.campaignId))
  const severityScore = { must_fix: 400, recommended: 200, observing: 100, resolved: 0 }
  const codeScore: Record<string, number> = {
    roi_below_profit_floor: 100, net_profit_negative: 95, recommendation_failed: 90, campaign_disabled: 85,
    sync_interrupted: 80, delivery_data_stale: 75, delivery_missing: 70, external_verification_pending: 68,
    approval_pending: 60, observation_active: 40,
  }
  const issueQueue = instances.flatMap((instance) => instance.issueResolutions.map((issue) => ({
    ...issue,
    productName: instance.productName || instance.productId,
    campaignName: instance.campaignName,
    storeName: instance.storeName,
    priorityScore: severityScore[issue.severity] + (codeScore[issue.code] || 0),
  }))).sort((a, b) => (b.priorityScore || 0) - (a.priorityScore || 0) || a.id.localeCompare(b.id))
  const completedInterventions = interventions.filter((item) => item.status === 'completed' && item.outcomeMetrics)
  const verdictCount = (verdict: string) => completedInterventions.filter((item) => item.outcomeMetrics?.verdict === verdict).length
  const now = Date.now()
  const supplementalMetrics = supplemental.map((item) => ({ ...item, freshness: (item.staleAt || item.updatedAt + 48 * 60 * 60 * 1000) <= now ? 'stale' as const : 'fresh' as const }))
  const reminders = interventions.flatMap<GmvMaxSopReminder>((item) => {
    if (item.status === 'pending_verification') return [{ id: hash(item.id, 'verify'), kind: 'verification' as const, sopInstanceId: item.sopInstanceId, campaignId: item.campaignId, message: 'Verify the recorded Seller Center value before observation starts.' }]
    if (item.status === 'observing' && item.observedDeliveryDays >= item.requiredDeliveryDays - 1) return [{ id: hash(item.id, 'observe'), kind: 'observation' as const, sopInstanceId: item.sopInstanceId, campaignId: item.campaignId, message: 'Observation is nearly complete. Sync the latest full delivery day.' }]
    return []
  })
  const latestDecisionByInstance = new Map<string, (typeof decisionSnapshots)[number]>()
  for (const item of decisionSnapshots) if (!latestDecisionByInstance.has(item.sopInstanceId)) latestDecisionByInstance.set(item.sopInstanceId, item)
  const latestDecisions = [...latestDecisionByInstance.values()]
  const storedProfiles = gmvMaxRepo.listProductProfiles()
  const profileByKey = new Map(storedProfiles.map((item) => [`${item.campaignId}:${item.productId || ''}`, item]))
  for (const instance of instances) {
    const key = `${instance.campaignId}:${instance.productId || ''}`
    if (profileByKey.has(key)) continue
    const metrics = gmvMaxRepo.listMetrics().filter((item) => item.campaignId === instance.campaignId && (!instance.productId || !item.raw?.product_id || String(item.raw.product_id) === instance.productId))
    const profile = buildGmvMaxProductProfile({ campaignId: instance.campaignId, storeId: instance.storeId, productId: instance.productId, productName: instance.productName, metrics, breakEvenRoi: instance.profitFloor })
    gmvMaxRepo.saveProductProfile(profile)
    profileByKey.set(key, profile)
  }
  const productProfiles = [...profileByKey.values()]
  const coachRuns = gmvMaxRepo.listCoachRuns()
  const latestCoachByInstance = new Map<string, GmvMaxCoachRun>()
  for (const item of coachRuns) if (item.sopInstanceId && !latestCoachByInstance.has(item.sopInstanceId)) latestCoachByInstance.set(item.sopInstanceId, item)
  const coachSummary = {
    normal: instances.filter((item) => latestCoachByInstance.get(item.id)?.decision?.action === 'hold').length,
    observing: instances.filter((item) => latestCoachByInstance.get(item.id)?.decision?.stage === 'stable' || latestCoachByInstance.get(item.id)?.decision?.stage === 'recovery').length,
    actionRequired: instances.filter((item) => ['profit_protection', 'declining'].includes(latestCoachByInstance.get(item.id)?.decision?.stage || '')).length,
    suggestedActions: [...latestCoachByInstance.values()].filter((item) => item.decision && item.decision.action !== 'hold').length,
  }
  return {
    instances,
    tasks,
    supplementalMetrics,
    winnerDna: gmvMaxRepo.listWinnerDna(),
    creativeVideos,
    matureAssessments,
    interventions,
    automationRuns: gmvMaxRepo.listSopAutomationRuns(),
    latestSyncJob,
    issueQueue,
    effectivenessSummary: {
      completed: completedInterventions.length,
      improved: verdictCount('improved'),
      stable: verdictCount('stable'),
      declined: verdictCount('declined'),
      measured: verdictCount('measured'),
      improvementRate: completedInterventions.length ? verdictCount('improved') / completedInterventions.length : 0,
    },
    reminders,
    freshnessSummary: {
      fresh: supplementalMetrics.filter((item) => item.freshness === 'fresh').length,
      stale: supplementalMetrics.filter((item) => item.freshness === 'stale').length,
      missing: instances.filter((instance) => !supplementalMetrics.some((item) => item.campaignId === instance.campaignId && (!instance.productId || !item.productId || item.productId === instance.productId))).length,
    },
    decisions: latestDecisions,
    experiments,
    productProfiles,
    coachRuns,
    coachSummary,
    decisionSummary: {
      total: latestDecisions.length,
      p0: latestDecisions.filter((item) => item.priority === 'P0').length,
      p1: latestDecisions.filter((item) => item.priority === 'P1').length,
      p2: latestDecisions.filter((item) => item.priority === 'P2').length,
      writeBlocked: latestDecisions.filter((item) => !item.writeAllowed).length,
      activeExperiments: experiments.filter((item) => ['pending_approval', 'executing', 'observing', 'rollback_pending'].includes(item.state)).length,
    },
    autoOnboarding: {
      eligibleCampaigns: eligibleCampaigns.length,
      managedCampaigns: eligibleCampaigns.filter((item) => managedCampaignIds.has(item.id)).length,
      automaticInstances: instances.filter((item) => item.creationSource === 'automatic').length,
      waitingForSalesData: eligibleCampaigns.filter((item) => item.campaignType === 'PRODUCT' && !managedCampaignIds.has(item.id)).length,
    },
    generatedAt: Date.now(),
  }
}
