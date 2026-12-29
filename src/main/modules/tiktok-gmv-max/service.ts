import { randomUUID } from 'node:crypto'
import * as XLSX from 'xlsx'
import { gmvMaxAuthStore } from './authStore'
import { gmvMaxMcpClient } from './mcpClient'
import { defaultGmvMaxPolicy, evaluateGmvMaxCampaign, getGmvMaxShadowReadiness, gmvMaxDecimal } from './optimizer'
import { buildGmvMaxCreativeExperiment, evaluateGmvMaxCreativeGuard, evaluateGmvMaxCreativeRotationPlan, evaluateGmvMaxRealtimeGuard, evaluateGmvMaxSessionGuard } from './guards'
import { analyzeGmvMaxLifecycle } from './learning'
import { executeGmvMaxPortfolioTransfer, GmvMaxPortfolioExecutionError } from './portfolioExecutor'
import { executeGmvMaxCreativeRotation } from './creativeRotation'
import { buildGmvMaxStoreProfitSummaries } from './storeProfit'
import { calculateGmvMaxConfiguredProductProfitGuard } from './profit'
import { replayGmvMaxStrategy } from './backtest'
import { convertGmvMaxMoneyToCny, parseGmvMaxExchangeRate } from './exchangeRate'
import { resolveGmvMaxProductCostScope, validateGmvMaxCostInput, validateGmvMaxOptionalCostInput, validateGmvMaxProductSellingPrice } from './costValidation'
import { selectGmvMaxCampaignCandidate, selectGmvMaxCampaignCandidates } from './automation'
import { evaluateGmvMaxDecision, resolveGmvMaxDecisionRules } from './decisionEngine'
import { buildGmvMaxRoiUnlockExperiment, evaluateGmvMaxRoiUnlockExperiment } from './experimentEngine'
import { assertGmvMaxRemoteCampaignState, matchesGmvMaxRemoteCampaignState, parseGmvMaxRemoteCampaignState } from './executionState'
import { applyConservativeOverride, blocksNewSuggestion, buildCampaignUpdateArgs, type GmvMaxApproveOverride } from './changeSafety'
import { pickCampaignSuggestion, suggestionFromDiagnosis } from './diagnosisSuggestion'
import { shiftDate } from './diagnosis'
import { growthSuggestion, PAUSE_BELOW, remoteModifiedAt, shortOfStock, surelyLosing } from './growthSuggestion'
import { adFactorOf } from '../money/adFees'
import { costEditsVersion } from '../money/unitCosts'
import { type BreakEvenBook, listProductSpecs, loadBreakEvenBook } from './settlementBreakEven'
import { readLiveBoard } from './liveBoard'
import { buildStatusUpdateCalls, isExplicitRejection, isParameterRejection } from './statusUpdateTool'
import { creativeActionState, creativeIdsOf, needsCreativeCheck, sameCreatives } from './creativeReconcile'
import { hasNextGmvMaxPage } from './reportContract'
import { buildGmvMaxCreativeBatchUpdateArgs, buildGmvMaxCreativeUpdateArgs, buildGmvMaxCreativeVerificationRequest, verifyGmvMaxCreativeDelivery } from './creativeContract'
import { buildGmvMaxSessionToolCall, enrichGmvMaxSessionActionIdentity, isGmvMaxSessionInputRejection, isUnsupportedGmvMaxSessionAction, refreshGmvMaxCreativeBoostSchedule, verifyGmvMaxSessionState } from './sessionContract'
import { assertGmvMaxPortfolioEvidenceFresh } from './portfolioFreshness'
import { gmvMaxRepo } from './sqlite'
import { invalidateAdCoverage, readAdCoverage } from './coverage'
import { assertGmvOnDuty, gmvMaxHost } from './hostBridge'
import { advanceGmvMaxSopInterventionObservation, buildGmvMaxAutomaticSopInstance, buildGmvMaxDailySopTasks, buildGmvMaxMatureAssessment, buildGmvMaxProductDailyMetrics, buildGmvMaxSopAutomationRunId, buildGmvMaxSopInterventionOutcome, buildGmvMaxSopMetricSummary, classifyGmvMaxCreativeGrade, completeEvidenceBackedGmvMaxSopTasks, countGmvMaxObservedDeliveryDays, detectGmvMaxSopTrack, evaluateGmvMaxSopInstance, GMV_MAX_SOP_AUTOMATION_RETRY_MS, GMV_MAX_WINNER_DRAFT_RETRY_MS, planGmvMaxSopAutomation, selectGmvMaxAutomaticSopProductCandidate, shouldCreateGmvMaxSopRollback, shouldRunGmvMaxSopAutomation, supersedeExpiredGmvMaxSopTasks, supersedeGmvMaxSopAutomationTasks } from './sop'
import { isGmvMaxSopTaskApplicable } from './resolutions'
import { applySparkCode } from './sparkCode'
import { GMV_MAX_SERVER_URL, type GmvMaxAccountBinding, type GmvMaxAuditRecord, type GmvMaxConnection, type GmvMaxCreativeMetric, type GmvMaxPolicy, type GmvMaxPolicyPreset, type GmvMaxRecommendation, type GmvMaxActionType, type GmvMaxCostInput, type GmvMaxListEntry, type GmvMaxNotificationConfig, type GmvMaxProductCost, type GmvMaxRuleGroup, type GmvMaxStoreCost, type GmvMaxPortfolioPlan, type GmvMaxSchedulerState, type GmvMaxSopInstance, type GmvMaxSopIntervention, type GmvMaxEvidenceAttachment, type GmvMaxSopAutomationRun, type GmvMaxSopTrack, type GmvMaxSupplementalMetric, type GmvMaxSyncAction, type GmvMaxSyncProgress, type GmvMaxWinnerDna, type GmvMaxDecisionAction, type GmvMaxDecisionRuleConfig, type GmvMaxSopTask, type GmvMaxCoachDecision, type GmvMaxCoachRun, type GmvMaxProductProfile } from './types'
import { buildGmvMaxCommandCenter } from './commandCenter'

import { buildV2Workspace, listV2Changes, readV2Settings, recordV2Change, saveV2Settings, undoV2Change } from './v2Workspace'
import { findArray, text, unwrap, hash, numberText, zonedDateParts, completedReportRange, sessionSnapshotsFromRows, isoDate, creativeTargetsForAction, summarizeResponse, findDeepField, remoteCampaignBudget, completedReportRangeForBindings, saveConnectionState, connectionById, isGmvMaxAuthExpired, activeConnection, refreshConnectionDiscovery, recordConnectionFailure, compactExpiredRealtimeSamples, matchingSessionId } from './responseParsing'
import { policyFor, profitDataSnapshot, dashboardDateRange, latestExecutedAt, syncBindings, expireUnsupportedSessionRecommendations, productPage, syncCampaignsForBinding, syncMetricsForBinding, syncProductsForBinding, syncCreativeAssetsForBinding, syncCreativeMetricsForBinding, syncSessionsForBinding, compatibilityAudit, cancelSopInterventionForRecommendation } from './bindingSync'
import { selectUniqueGmvMaxActiveBindings } from './bindingSync'
import { latestLearningSnapshots, pacingDiagnostics, aggregatedCreativeMetricsForProfit, profitGuardFor, profitGuardForSopProduct, measureLearningOutcomes, analyzeGrowth } from './profitPacing'
import { latestCreativeInsights, strategyCalibrations, latestPortfolioPlans, catalogStatus, creativePage, actionPage, campaignDataPage, outcomePage, auditPage, analyzeAdvancedIntelligence } from './pages'
import { enrichRecommendationBusinessImpact } from './pages'
import { generateCoachForInstance } from './coachRun'
import { sopWorkspace, recoverInterruptedSyncJobs, syncJobs } from './sopWorkspace'
export { previousDateRange, enrichRecommendationBusinessImpact } from './pages'
export { hasGmvMaxCampaignControlSnapshot, selectUniqueGmvMaxActiveBindings } from './bindingSync'
const executingRecommendationIds = new Set<string>()
const executingPortfolioIds = new Set<string>()
const actionLocks = new Set<string>()
const CREATIVE_VERIFICATION_TIMEOUT_MS = 2 * 60 * 60_000
const SESSION_VERIFICATION_TIMEOUT_MS = 60 * 60_000
let schedulerStateLoaded = false
let sopRecalculationPromise: Promise<void> | undefined
let sopRecalculationRequested = false

function initialSchedulerState(): GmvMaxSchedulerState {
  return {
    running: false,
    emergencyStopped: false,
    nextRunAt: undefined,
    consecutiveFailures: 0,
    recoveryTaskCount: 0,
    updatedAt: Date.now(),
  }
}

function ensureSchedulerStateLoaded(state: GmvMaxSchedulerState) {
  if (schedulerStateLoaded) return state
  const stored = gmvMaxRepo.getRuntimeState()
  if (stored) Object.assign(state, stored, { running: false, nextRunAt: undefined })
  state.recoveryTaskCount = gmvMaxRepo.listActionLocks().length
  schedulerStateLoaded = true
  return state
}

function saveSchedulerState(state: GmvMaxSchedulerState, patch: Partial<GmvMaxSchedulerState>) {
  ensureSchedulerStateLoaded(state)
  Object.assign(state, patch, { updatedAt: Date.now() })
  gmvMaxRepo.saveRuntimeState({ ...state, running: false, nextRunAt: undefined })
  return state
}

async function sendGmvMaxNotification(eventType: string, message: string) {
  const config = gmvMaxRepo.listNotificationConfigs()[0]
  if (!config?.enabled) return
  const record = { id: randomUUID(), eventType, status: 'succeeded' as const, target: config.target, message, createdAt: Date.now() }
  gmvMaxRepo.saveNotification({ ...record, status: 'failed', error: 'Feishu notifications are unavailable because the integration was removed.' })
}

let breakEvenCache: { key: string; at: number; book: BreakEvenBook } | null = null
/** 真实保本线读一遍要一两秒，提醒查得勤：半小时读一次，成本改过马上重读 */
function cachedBreakEvenBook(now = Date.now()) {
  const today = zonedDateParts(gmvMaxRepo.listBindings().find((item) => item.active)?.timezone, now).date
  const productCosts = gmvMaxRepo.listProductCosts()
  const storeCosts = gmvMaxRepo.listStoreCosts()
  const key = `${today}|${[...productCosts, ...storeCosts].reduce((last, item) => Math.max(last, Number(item.updatedAt) || 0), 0)}|${costEditsVersion()}`
  if (breakEvenCache?.key !== key || now - breakEvenCache.at > 30 * 60_000) breakEvenCache = { key, at: now, book: loadBreakEvenBook({ today, productCosts, storeCosts }) }
  return breakEvenCache.book
}

/** 近 7 个整天每款占多少成交，合成整个计划的保本线用 */
function weekShares(endDate: string, ids: string[]) {
  const shares = new Map<string, Array<{ productId: string; revenue: number }>>()
  for (const row of gmvMaxRepo.listCreativeProfitTotals(shiftDate(endDate, -6), endDate, ids)) if (row.itemGroupId) shares.set(row.campaignId, [...(shares.get(row.campaignId) || []), { productId: row.itemGroupId, revenue: row.revenue }])
  return shares
}

function hasPendingChange(campaignId: string, now = Date.now()) {
  // 过期没处理的、早就失败的不算：以前一条几个月前的旧建议就让这个计划再也出不来新建议
  return gmvMaxRepo.listCampaignRecommendations(campaignId).some((item) => blocksNewSuggestion(item, now))
}

/** 写完回读，TikTok 可能慢几秒才显示新值：没对上就隔一会儿再读，最多多读两次 */
const VERIFY_RETRY_MS = [2_000, 5_000]

function dailyBudgetChangePercent(binding: GmvMaxAccountBinding, campaignId: string, now = Date.now()) {
  const localDate = zonedDateParts(binding.timezone, now).date
  // 只数今天的，不用每个计划都把全部操作记录读一遍
  return gmvMaxRepo.listAuditsRange(now - 2 * 86_400_000, now + 86_400_000)
    .filter((item) => item.bindingId === binding.id
      && item.campaignId === campaignId
      && ['campaign_gmv_max_update', 'budget', 'roi'].includes(item.action)
      && item.status === 'succeeded'
      && zonedDateParts(binding.timezone, item.createdAt).date === localDate)
    .reduce((total, item) => {
      const before = gmvMaxDecimal.parse(item.requestSummary.currentBudget)
      const after = gmvMaxDecimal.parse(item.requestSummary.budget)
      if (before <= 0n) return total
      const basisPoints = ((after >= before ? after - before : before - after) * 1_000_000n) / before
      return total + Number(basisPoints) / 10_000
    }, 0)
}

function evaluationDue(binding: GmvMaxAccountBinding, now = Date.now()) {
  const local = zonedDateParts(binding.timezone, now)
  if (local.hour < 12 || (local.hour === 12 && local.minute < 30)) return false
  return !gmvMaxRepo.listOptimizationRuns().some((item) => item.bindingId === binding.id
    && item.localDate === local.date
    && item.status === 'succeeded')
}

function startSopInterventionObservation(recommendationId: string, startedAt: number) {
  const intervention = gmvMaxRepo.listSopInterventions().find((item) => item.recommendationId === recommendationId && item.status === 'draft')
  if (!intervention) return
  const instance = gmvMaxRepo.getSopInstance(intervention.sopInstanceId)
  if (!instance) return
  const binding = gmvMaxRepo.listBindings().find((item) => item.id === instance.bindingId)
  const startedDate = zonedDateParts(binding?.timezone, startedAt).date
  gmvMaxRepo.saveSopIntervention({ ...intervention, status: 'observing', startedDate, observedDeliveryDays: 0, updatedAt: startedAt })
  gmvMaxRepo.saveSopInstance({ ...instance, observationStartedDate: startedDate, observationLockUntil: 'three_complete_delivery_days', updatedAt: startedAt })
  if (intervention.taskId) {
    const task = gmvMaxRepo.getSopTask(intervention.taskId)
    if (task) gmvMaxRepo.saveSopTask({ ...task, status: 'completed', updatedAt: startedAt })
  }
}

export function promoteGmvMaxRecommendationToLive(item: GmvMaxRecommendation, now = Date.now()): GmvMaxRecommendation {
  return {
    ...item,
    status: 'approved',
    shadow: false,
    originatedFromShadow: item.originatedFromShadow || Boolean(item.shadow),
    lastError: undefined,
    writeAttempted: false,
    platformStateVerified: true,
    retryAllowed: false,
    updatedAt: now,
  }
}

export function shouldReleaseGmvMaxActionLock(
  actionType: GmvMaxActionType,
  recommendation: GmvMaxRecommendation | undefined,
  now = Date.now(),
) {
  if (!recommendation) return true
  if (recommendation.platformStateVerified || recommendation.status === 'rejected') return true
  const timeout = actionType === 'creative'
    ? CREATIVE_VERIFICATION_TIMEOUT_MS
    : actionType === 'session'
      ? SESSION_VERIFICATION_TIMEOUT_MS
      : 0
  return timeout > 0
    && ['executed', 'failed'].includes(recommendation.status)
    && now - (recommendation.executedAt || recommendation.createdAt) >= timeout
}

function releaseStaleActionLock(
  actionType: GmvMaxActionType,
  recommendation: GmvMaxRecommendation | undefined,
  campaignId: string,
  now = Date.now(),
) {
  if (!shouldReleaseGmvMaxActionLock(actionType, recommendation, now)) return false
  // TikTok 已经收下的不改成失败：等同步到素材状态再核对（reconcileCreativeActions）
  if (recommendation && !recommendation.platformStateVerified && !['rejected', 'executed'].includes(recommendation.status)) {
    gmvMaxRepo.saveRecommendation({
      ...recommendation,
      status: 'failed',
      retryAllowed: true,
      lastError: recommendation.lastError || 'Platform verification did not complete within the allowed time.',
      updatedAt: now,
    })
  }
  gmvMaxRepo.removeActionLock(campaignId, actionType)
  return true
}

/**
 * Binding to talk to TikTok with for a stored campaign/recommendation. Reconnecting creates new connections and
 * bindings while campaigns can keep pointing at the old one; when that connection is no longer connected, use a
 * connected binding for the same advertiser and store instead of failing with "authorization is required".
 */
function writableBinding(bindingId: string) {
  const bindings = gmvMaxRepo.listBindings()
  const original = bindings.find((entry) => entry.id === bindingId)
  if (!original) return undefined
  const states = new Map(gmvMaxRepo.listConnections().map((entry) => [entry.id, entry.state]))
  if (states.get(original.connectionId) === 'connected') return original
  return bindings.find((entry) => entry.active
    && entry.advertiserId === original.advertiserId
    && entry.storeId === original.storeId
    && states.get(entry.connectionId) === 'connected') || original
}

async function executeRecommendation(item: GmvMaxRecommendation) {
  await assertGmvOnDuty()
  if (gmvMaxService.schedulerState.emergencyStopped) throw new Error('GMV MAX write operations are paused by the emergency stop.')
  if (executingRecommendationIds.has(item.id)) return gmvMaxRepo.getRecommendation(item.id) || item
  const actionType = item.actionType || 'budget'
  const lockKey = `${item.campaignId}:${actionType}`
  let persistedLock = gmvMaxRepo.getActionLock(item.campaignId, actionType)
  if (persistedLock && persistedLock.idempotencyKey !== item.idempotencyKey) {
    const linkedRecommendation = gmvMaxRepo.listRecommendations()
      .find((entry) => entry.idempotencyKey === persistedLock?.idempotencyKey)
    if (releaseStaleActionLock(actionType, linkedRecommendation, item.campaignId)) persistedLock = null
    // 上一条 TikTok 已经收下、动的又不是同一批素材：不用等它核对完
    else if (actionType === 'creative' && linkedRecommendation?.status === 'executed' && !sameCreatives(linkedRecommendation.actionPayload, item.actionPayload)) persistedLock = null
  }
  if (actionLocks.has(lockKey) || (persistedLock && (actionType === 'creative' || actionType === 'session' || persistedLock.expiresAt > Date.now()) && persistedLock.idempotencyKey !== item.idempotencyKey)) {
    throw new Error(`GMV_MAX_ACTION_PENDING_VERIFICATION:${actionType}`)
  }
  executingRecommendationIds.add(item.id)
  actionLocks.add(lockKey)
  const verificationDelayMinutes = actionType === 'creative' ? 20 : actionType === 'session' ? 10 : 5
  gmvMaxRepo.saveActionLock({ campaignId: item.campaignId, actionType, idempotencyKey: item.idempotencyKey, expiresAt: Date.now() + verificationDelayMinutes * 60_000, updatedAt: Date.now() })
  let writeAttempted = false
  let retainLockForVerification = false
  let rejectedWithoutMutation = false
  try {
    const current = gmvMaxRepo.getRecommendation(item.id)
    if (!current) throw new Error('GMV MAX recommendation does not exist.')
    if (current.status === 'executed') return current
    if (current.shadow) throw new Error('Shadow recommendations require explicit approval before TikTok execution.')
    if (current.status !== 'pending' && current.status !== 'approved') {
      throw new Error(`Recommendation cannot be executed from status ${current.status}.`)
    }
    const campaign = gmvMaxRepo.listCampaigns().find((entry) => entry.id === current.campaignId)
    const binding = writableBinding(current.bindingId)
    if (!campaign || !binding) throw new Error('GMV MAX campaign binding is unavailable.')
    const runtime = await gmvMaxMcpClient.connect(binding.connectionId, false)
    const capability = actionType === 'status' ? 'status_write' : actionType === 'creative' ? 'creative_write' : actionType === 'session' ? 'session_write' : 'campaign_write'
    if (!runtime.capabilities?.[capability]) throw new Error(`TikTok MCP capability is unavailable: ${capability}`)

    const executing = gmvMaxRepo.saveRecommendation({ ...current, status: 'executing', updatedAt: Date.now() })
    const audit: GmvMaxAuditRecord = {
      id: randomUUID(),
      connectionId: binding.connectionId,
      bindingId: binding.id,
      campaignId: campaign.id,
      recommendationId: current.id,
      action: actionType,
      status: 'started',
      requestSummary: {
        advertiserId: binding.advertiserId,
        campaignId: campaign.id,
        currentBudget: current.currentBudget,
        budget: current.proposedBudget,
        currentRoasBid: current.currentRoasBid,
        roasBid: current.proposedRoasBid,
        actionPayload: current.actionPayload,
      },
      beforeSnapshot: campaign.raw,
      createdAt: Date.now(),
    }
    gmvMaxRepo.saveAudit(audit)
    try {
      const before = await gmvMaxMcpClient.call(binding.connectionId, 'campaign_gmv_max_info_get', {
        advertiser_id: binding.advertiserId,
        campaign_id: campaign.id,
      })
      const beforeState = parseGmvMaxRemoteCampaignState(before.data)
      assertGmvMaxRemoteCampaignState({
        actionType,
        actual: beforeState,
        expectedBudget: current.currentBudget,
        expectedRoasBid: current.currentRoasBid,
        expectedOperationStatus: text(current.rollbackPayload?.operationStatus, campaign.operationStatus),
        phase: 'before',
      })
      // 计划已经关了，TikTok 不让改素材：写之前就说清楚
      if (actionType === 'creative' && beforeState.operationStatus && /DISABLE|DELETE/.test(beforeState.operationStatus)) throw new Error('GMV_MAX_CAMPAIGN_NOT_ENABLED')
      let tool = 'campaign_gmv_max_update'
      let statusCalls: ReturnType<typeof buildStatusUpdateCalls> = []
      let args: Record<string, unknown> = actionType === 'budget' || actionType === 'roi'
        ? buildCampaignUpdateArgs({
          advertiserId: binding.advertiserId, campaignId: campaign.id,
          currentBudget: current.currentBudget, proposedBudget: current.proposedBudget,
          currentRoasBid: current.currentRoasBid, proposedRoasBid: current.proposedRoasBid,
        })
        : {}
      if (actionType === 'status') {
        statusCalls = buildStatusUpdateCalls({ toolSchemas: runtime.toolSchemas, advertiserId: binding.advertiserId, campaignId: campaign.id, operationStatus: current.actionPayload?.operationStatus })
        ;({ tool, args } = statusCalls[0]!)
      } else if (actionType === 'creative') {
        tool = 'gmv_max_creative_update'
        const targets = creativeTargetsForAction(campaign, current.actionPayload)
        if (targets.length === 1) args = buildGmvMaxCreativeUpdateArgs({ advertiserId: binding.advertiserId, campaign, target: targets[0] })
        else if (targets.length > 1 && text(current.actionPayload?.operation).toUpperCase() !== 'ROTATE') {
          args = buildGmvMaxCreativeBatchUpdateArgs({ advertiserId: binding.advertiserId, campaign, targets })
        }
      } else if (actionType === 'session') {
        const actionPayload = enrichGmvMaxSessionActionIdentity(
          current.actionPayload || {},
          gmvMaxRepo.listCreativeAssetsForScope({ storeIds: [campaign.storeId], campaignIds: [campaign.id] }),
        )
        const sessionCall = buildGmvMaxSessionToolCall({ advertiserId: binding.advertiserId, storeId: binding.storeId, campaign, actionPayload })
        tool = sessionCall.tool
        args = sessionCall.args
      }
      let update: Awaited<ReturnType<typeof gmvMaxMcpClient.call>>
      let writeError: unknown
      let rotationResponseSummary: Record<string, unknown> | undefined
      if (actionType === 'creative' && text(current.actionPayload?.operation).toUpperCase() === 'ROTATE') {
        writeAttempted = true
        const targets = creativeTargetsForAction(campaign, current.actionPayload)
        const targetByOperation = new Map(targets.map((target) => [target.operation, target]))
        const rotation = await executeGmvMaxCreativeRotation({
          addCreativeId: text(current.actionPayload?.addCreativeId),
          removeCreativeId: text(current.actionPayload?.removeCreativeId),
          updateCreative: async (operation, creativeId) => {
            const target = targetByOperation.get(operation)
            if (!target || target.creativeId !== creativeId) throw new Error(`Creative rotation target is unavailable for ${operation}.`)
            return await gmvMaxMcpClient.call(binding.connectionId, 'gmv_max_creative_update', buildGmvMaxCreativeUpdateArgs({ advertiserId: binding.advertiserId, campaign, target }))
          },
        })
        const addSummary = summarizeResponse(rotation.addUpdate.data)
        const removeSummary = summarizeResponse(rotation.removeUpdate.data)
        update = rotation.removeUpdate
        rotationResponseSummary = { operation: 'ROTATE', add: addSummary, remove: removeSummary, requestId: removeSummary.requestId || addSummary.requestId }
      } else {
        writeAttempted = true
        try {
          update = await gmvMaxMcpClient.call(binding.connectionId, tool, args)
        } catch (error) {
          if (statusCalls[1] && isParameterRejection(error)) {
            update = await gmvMaxMcpClient.call(binding.connectionId, statusCalls[1].tool, statusCalls[1].args)
          } else if (['budget', 'roi', 'status'].includes(actionType) && !isExplicitRejection(error)) {
            // 超时、断线：说不准 TikTok 收没收到，先读回来看，对上了就算成
            writeError = error
            update = { data: {}, raw: undefined } as unknown as Awaited<ReturnType<typeof gmvMaxMcpClient.call>>
          } else throw error
        }
      }
      const readBack = () => gmvMaxMcpClient.call(binding.connectionId, 'campaign_gmv_max_info_get', {
        advertiser_id: binding.advertiserId,
        campaign_id: campaign.id,
      })
      const expectedAfter = {
        actionType,
        expectedBudget: current.proposedBudget,
        expectedRoasBid: current.proposedRoasBid,
        expectedOperationStatus: text(current.actionPayload?.operationStatus),
        phase: 'after' as const,
      }
      let after = await readBack()
      for (const delay of VERIFY_RETRY_MS) {
        if (matchesGmvMaxRemoteCampaignState({ ...expectedAfter, actual: parseGmvMaxRemoteCampaignState(after.data) })) break
        await new Promise((resolve) => setTimeout(resolve, delay))
        after = await readBack()
      }
      const afterState = parseGmvMaxRemoteCampaignState(after.data)
      if (writeError && !matchesGmvMaxRemoteCampaignState({ ...expectedAfter, actual: afterState })) throw writeError
      assertGmvMaxRemoteCampaignState({ ...expectedAfter, actual: afterState })
      const completedAt = Date.now()
      if (actionType === 'budget' || actionType === 'roi' || actionType === 'status') {
        gmvMaxRepo.saveCampaign({
          ...campaign,
          budget: afterState.budget || campaign.budget,
          roasBid: afterState.roasBid || campaign.roasBid,
          operationStatus: afterState.operationStatus || campaign.operationStatus,
          raw: unwrap(after.data),
          lastSyncedAt: completedAt,
        })
      }
      let completedRollbackPayload = current.rollbackPayload
      let completedActionPayload = current.actionPayload
      if (actionType === 'session' && text(current.actionPayload?.operation, 'create').toLowerCase() === 'create') {
        const sessionId = text(findDeepField(update.data, new Set(['session_id'])))
        if (sessionId) {
          completedActionPayload = { ...current.actionPayload, sessionId }
          completedRollbackPayload = { operation: 'delete', sessionId }
        }
      }
      const responseSummary = rotationResponseSummary || summarizeResponse(update.data)
      const remoteRequestId = text(responseSummary.requestId) || undefined
      const requiresDeferredVerification = actionType === 'creative' || actionType === 'session'
      const completed = gmvMaxRepo.saveRecommendation({
        ...executing,
        actionPayload: completedActionPayload,
        rollbackPayload: completedRollbackPayload,
        status: 'executed',
        writeAttempted: true,
        platformStateVerified: !requiresDeferredVerification,
        retryAllowed: false,
        remoteRequestId,
        executedAt: completedAt,
        updatedAt: completedAt,
      })
      gmvMaxRepo.saveAudit({
        ...audit,
        status: requiresDeferredVerification ? 'started' : 'succeeded',
        beforeSnapshot: unwrap(before.data),
        afterSnapshot: unwrap(after.data),
        responseSummary,
        remoteRequestId,
        completedAt: requiresDeferredVerification ? undefined : completedAt,
      })
      if (!requiresDeferredVerification) startSopInterventionObservation(completed.id, completedAt)
      const experimentId = text(current.actionPayload?.experimentId)
      if (experimentId) {
        const experiment = gmvMaxRepo.getExperiment(experimentId)
        if (experiment) {
          const rolledBack = Number(current.proposedRoasBid) === Number(experiment.baselineTargetRoi)
          gmvMaxRepo.saveExperiment({
            ...experiment,
            recommendationId: rolledBack ? experiment.recommendationId : completed.id,
            rollbackRecommendationId: rolledBack ? completed.id : experiment.rollbackRecommendationId,
            state: rolledBack ? 'rolled_back' : 'observing',
            actionDate: zonedDateParts(binding.timezone, completedAt).date,
            updatedAt: completedAt,
            completedAt: rolledBack ? completedAt : undefined,
          })
        }
      }
      if (current.risk === 'high' || actionType === 'creative') {
        void sendGmvMaxNotification(actionType, `GMV MAX ${actionType} action succeeded for ${campaign.name}.`)
      }
      return completed
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      rejectedWithoutMutation = actionType === 'session' && isGmvMaxSessionInputRejection(message)
      retainLockForVerification = writeAttempted && !rejectedWithoutMutation
      gmvMaxRepo.saveRecommendation({
        ...executing,
        status: 'failed',
        lastError: message,
        writeAttempted,
        platformStateVerified: !writeAttempted || rejectedWithoutMutation,
        retryAllowed: !writeAttempted || rejectedWithoutMutation,
        updatedAt: Date.now(),
      })
      gmvMaxRepo.saveAudit({ ...audit, status: 'failed', error: message, completedAt: Date.now() })
      throw error
    }
  } finally {
    executingRecommendationIds.delete(item.id)
    actionLocks.delete(lockKey)
    if (!writeAttempted || rejectedWithoutMutation || (actionType !== 'creative' && actionType !== 'session' && !retainLockForVerification)) gmvMaxRepo.removeActionLock(item.campaignId, actionType)
  }
}

async function executePortfolioPlan(input: GmvMaxPortfolioPlan) {
  await assertGmvOnDuty()
  if (gmvMaxService.schedulerState.emergencyStopped) throw new Error('GMV MAX write operations are paused by the emergency stop.')
  if (executingPortfolioIds.has(input.id)) return gmvMaxRepo.getPortfolioPlan(input.id) || input
  const current = gmvMaxRepo.getPortfolioPlan(input.id)
  if (!current) throw new Error('GMV MAX portfolio plan does not exist.')
  if (current.status === 'executed') return current
  if (!['proposed', 'approved'].includes(current.status)) throw new Error(`Portfolio plan cannot be executed from status ${current.status}.`)
  if (!current.donorCampaignId || !current.receiverCampaignId || !current.budgetConserved) throw new Error('Portfolio plan does not contain a valid conserved transfer pair.')
  const campaigns = new Map(gmvMaxRepo.listCampaigns().map((item) => [item.id, item]))
  const bindings = new Map(gmvMaxRepo.listBindings().map((item) => [item.id, item]))
  const donor = campaigns.get(current.donorCampaignId)
  const receiver = campaigns.get(current.receiverCampaignId)
  const donorBinding = donor && bindings.get(donor.bindingId)
  const receiverBinding = receiver && bindings.get(receiver.bindingId)
  if (!donor || !receiver || !donorBinding || !receiverBinding) throw new Error('Portfolio campaign bindings are unavailable.')
  assertGmvMaxPortfolioEvidenceFresh({ plan: current, donorBinding, receiverBinding, now: Date.now() })
  if (donor.storeId !== current.storeId || receiver.storeId !== current.storeId) throw new Error('Portfolio campaigns no longer belong to the planned store.')
  if (gmvMaxDecimal.parse(donor.budget) !== gmvMaxDecimal.parse(current.donorBudgetBefore)
    || gmvMaxDecimal.parse(receiver.budget) !== gmvMaxDecimal.parse(current.receiverBudgetBefore)) {
    throw new Error('Local campaign budgets changed after portfolio analysis.')
  }
  const donorPolicy = policyFor(donor.id)
  const receiverPolicy = policyFor(receiver.id)
  if (!donorPolicy.budgetPermission || !receiverPolicy.budgetPermission) throw new Error('Budget permission is required for both portfolio campaigns.')
  if (donor.promotionDaysEnabled || receiver.promotionDaysEnabled) throw new Error('Portfolio execution is disabled during promotion mode.')
  if (hasPendingChange(donor.id) || hasPendingChange(receiver.id)) throw new Error('A portfolio campaign has another pending action.')
  const now = Date.now()
  if ([donor, receiver].some((campaign) => {
    const policy = campaign.id === donor.id ? donorPolicy : receiverPolicy
    const lastExecuted = latestExecutedAt(campaign.id)
    return lastExecuted && now - lastExecuted < policy.cooldownHours * 60 * 60 * 1000
  })) throw new Error('A portfolio campaign is still in its action cooldown period.')
  const donorChange = Math.abs(Number(current.donorBudgetAfter) - Number(current.donorBudgetBefore)) / Math.max(Number(current.donorBudgetBefore), 1) * 100
  const receiverChange = Math.abs(Number(current.receiverBudgetAfter) - Number(current.receiverBudgetBefore)) / Math.max(Number(current.receiverBudgetBefore), 1) * 100
  if (dailyBudgetChangePercent(donorBinding, donor.id, now) + donorChange > donorPolicy.dailyBudgetChangeLimitPercent
    || dailyBudgetChangePercent(receiverBinding, receiver.id, now) + receiverChange > receiverPolicy.dailyBudgetChangeLimitPercent) {
    throw new Error('Portfolio transfer exceeds a campaign daily budget change limit.')
  }

  const lockEntries = [donor, receiver].map((campaign) => ({ campaign, key: `${campaign.id}:budget`, persisted: gmvMaxRepo.getActionLock(campaign.id, 'budget') }))
  if (lockEntries.some((item) => actionLocks.has(item.key) || (item.persisted && item.persisted.expiresAt > now && item.persisted.idempotencyKey !== current.id))) {
    throw new Error('Another budget action is still pending for a portfolio campaign.')
  }
  executingPortfolioIds.add(current.id)
  for (const item of lockEntries) {
    actionLocks.add(item.key)
    gmvMaxRepo.saveActionLock({ campaignId: item.campaign.id, actionType: 'budget', idempotencyKey: current.id, expiresAt: now + 10 * 60_000, updatedAt: now })
  }

  const donorAudit: GmvMaxAuditRecord = {
    id: randomUUID(), connectionId: donorBinding.connectionId, bindingId: donorBinding.id, campaignId: donor.id, recommendationId: current.id,
    action: 'portfolio_budget_donor', status: 'started', requestSummary: { portfolioPlanId: current.id, currentBudget: current.donorBudgetBefore, budget: current.donorBudgetAfter }, beforeSnapshot: donor.raw, createdAt: now,
  }
  const receiverAudit: GmvMaxAuditRecord = {
    id: randomUUID(), connectionId: receiverBinding.connectionId, bindingId: receiverBinding.id, campaignId: receiver.id, recommendationId: current.id,
    action: 'portfolio_budget_receiver', status: 'started', requestSummary: { portfolioPlanId: current.id, currentBudget: current.receiverBudgetBefore, budget: current.receiverBudgetAfter }, beforeSnapshot: receiver.raw, createdAt: now,
  }
  gmvMaxRepo.saveAudit(donorAudit)
  gmvMaxRepo.saveAudit(receiverAudit)
  const executing = gmvMaxRepo.savePortfolioPlan({ ...current, status: 'executing', updatedAt: now })
  const snapshots = new Map<string, Record<string, unknown>>()
  try {
    for (const binding of [donorBinding, receiverBinding]) {
      const runtime = await gmvMaxMcpClient.connect(binding.connectionId, false)
      if (!runtime.capabilities?.campaign_write) throw new Error('TikTok MCP campaign write capability is unavailable.')
    }
    const campaignFor = (campaignId: string) => campaignId === donor.id ? donor : receiver
    const bindingFor = (campaignId: string) => campaignId === donor.id ? donorBinding : receiverBinding
    const result = await executeGmvMaxPortfolioTransfer({
      donorCampaignId: donor.id,
      receiverCampaignId: receiver.id,
      donorBudgetBefore: current.donorBudgetBefore,
      donorBudgetAfter: current.donorBudgetAfter,
      receiverBudgetBefore: current.receiverBudgetBefore,
      receiverBudgetAfter: current.receiverBudgetAfter,
      verifyBudget: async (campaignId, expectedBudget) => {
        const campaign = campaignFor(campaignId)
        const binding = bindingFor(campaignId)
        const detail = await gmvMaxMcpClient.call(binding.connectionId, 'campaign_gmv_max_info_get', { advertiser_id: binding.advertiserId, campaign_id: campaign.id })
        snapshots.set(campaignId, unwrap(detail.data))
        const actualBudget = remoteCampaignBudget(detail.data)
        if (gmvMaxDecimal.parse(actualBudget) !== gmvMaxDecimal.parse(expectedBudget)) throw new Error(`Remote budget verification failed for campaign ${campaignId}.`)
      },
      updateBudget: async (campaignId, budget) => {
        const campaign = campaignFor(campaignId)
        const binding = bindingFor(campaignId)
        return await gmvMaxMcpClient.call(binding.connectionId, 'campaign_gmv_max_update', {
          advertiser_id: binding.advertiserId,
          campaign_id: campaign.id,
          budget: Number(budget),
          roas_bid: Number(campaign.roasBid),
        })
      },
    })
    const donorSummary = summarizeResponse(result.donorUpdate.data)
    const receiverSummary = summarizeResponse(result.receiverUpdate.data)
    const completedAt = Date.now()
    gmvMaxRepo.saveCampaign({ ...donor, budget: current.donorBudgetAfter, raw: snapshots.get(donor.id) || donor.raw, lastSyncedAt: completedAt })
    gmvMaxRepo.saveCampaign({ ...receiver, budget: current.receiverBudgetAfter, raw: snapshots.get(receiver.id) || receiver.raw, lastSyncedAt: completedAt })
    gmvMaxRepo.saveAudit({ ...donorAudit, status: 'succeeded', afterSnapshot: snapshots.get(donor.id), responseSummary: donorSummary, remoteRequestId: donorSummary.requestId, completedAt })
    gmvMaxRepo.saveAudit({ ...receiverAudit, status: 'succeeded', afterSnapshot: snapshots.get(receiver.id), responseSummary: receiverSummary, remoteRequestId: receiverSummary.requestId, completedAt })
    const completed = gmvMaxRepo.savePortfolioPlan({
      ...executing, status: 'executed', executedAt: completedAt, updatedAt: completedAt,
      remoteRequestIds: [donorSummary.requestId, receiverSummary.requestId].filter((item): item is string => Boolean(item)),
      rollbackApplied: false,
    })
    void sendGmvMaxNotification('portfolio_transfer', `GMV MAX portfolio transfer succeeded for store ${current.storeId}.`)
    return completed
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const rollbackApplied = error instanceof GmvMaxPortfolioExecutionError && error.rollbackApplied
    const failedAt = Date.now()
    gmvMaxRepo.savePortfolioPlan({ ...executing, status: 'failed', lastError: message, rollbackApplied, updatedAt: failedAt })
    gmvMaxRepo.saveAudit({ ...donorAudit, status: 'failed', afterSnapshot: snapshots.get(donor.id), responseSummary: { rollbackApplied }, error: message, completedAt: failedAt })
    gmvMaxRepo.saveAudit({ ...receiverAudit, status: 'failed', afterSnapshot: snapshots.get(receiver.id), error: message, completedAt: failedAt })
    void sendGmvMaxNotification('portfolio_transfer_failed', `GMV MAX portfolio transfer failed for store ${current.storeId}: ${message}`)
    throw error
  } finally {
    executingPortfolioIds.delete(current.id)
    for (const item of lockEntries) {
      actionLocks.delete(item.key)
      gmvMaxRepo.removeActionLock(item.campaign.id, 'budget')
    }
  }
}

const persistedSchedulerState = initialSchedulerState()

function sopField(raw: Record<string, unknown> | undefined, keys: string[]) {
  for (const key of keys) {
    const value = text(raw?.[key])
    if (value) return value
  }
  return ''
}

function validateSopDate(value: unknown, field: string) {
  const date = text(value).slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00.000Z`))) throw new Error(`${field} must use YYYY-MM-DD.`)
  return date
}

function supplementalMetricFromInput(input: Partial<GmvMaxSupplementalMetric> & { campaignId: string; statDate: string }, source: 'manual' | 'csv' | 'api', now = Date.now()) {
  const campaign = gmvMaxRepo.listCampaigns().find((item) => item.id === text(input.campaignId))
  if (!campaign) throw new Error('GMV MAX campaign does not exist.')
  const statDate = validateSopDate(input.statDate, 'statDate')
  const productId = text(input.productId) || undefined
  const numericFields = ['refundAmount', 'netGmv', 'liveUv', 'liveStayRate', 'productClicks', 'addToCart', 'orders', 'paidOrders', 'productBudget', 'targetRoi', 'intradaySpend'] as const
  const values: Partial<GmvMaxSupplementalMetric> = {}
  for (const field of numericFields) {
    const value = input[field]
    if (value === undefined || value === null || text(value) === '') continue
    if (!Number.isFinite(Number(value)) || Number(value) < 0) throw new Error(`${field} must be a non-negative number.`)
    values[field] = String(Number(value))
  }
  if (values.liveStayRate !== undefined && Number(values.liveStayRate) > 100) throw new Error('liveStayRate cannot exceed 100 percent.')
  const hasControlValue = values.productBudget !== undefined || values.targetRoi !== undefined || values.intradaySpend !== undefined || input.deliveryMode !== undefined || input.autoBudgetEnabled !== undefined || input.inventoryReady !== undefined || input.liveReady !== undefined
  if (values.netGmv === undefined && values.refundAmount === undefined && values.liveUv === undefined && !hasControlValue) throw new Error('At least one supplemental metric is required.')
  return {
    ...values,
    id: hash(campaign.id, productId || '', statDate, source),
    campaignId: campaign.id,
    storeId: campaign.storeId,
    productId,
    statDate,
    source,
    deliveryMode: text(input.deliveryMode) || undefined,
    autoBudgetEnabled: input.autoBudgetEnabled === undefined ? undefined : Boolean(input.autoBudgetEnabled),
    inventoryReady: input.inventoryReady === undefined ? undefined : Boolean(input.inventoryReady),
    liveReady: input.liveReady === undefined ? undefined : Boolean(input.liveReady),
    sourceUpdatedAt: Number(input.sourceUpdatedAt) > 0 ? Number(input.sourceUpdatedAt) : now,
    staleAt: Number(input.staleAt) > now ? Number(input.staleAt) : now + 48 * 60 * 60 * 1000,
    freshness: 'fresh',
    updatedAt: now,
  } as GmvMaxSupplementalMetric
}

async function createWinnerDraft(dna: GmvMaxWinnerDna) {
  const now = Date.now()
  const pending = gmvMaxRepo.saveWinnerDna({ ...dna, draftStatus: 'pending', draftError: undefined, draftAttempts: (dna.draftAttempts || 0) + 1, nextDraftRetryAt: undefined, updatedAt: now })
  try {
    const instance = gmvMaxRepo.getSopInstance(dna.sopInstanceId)
    const variationMix = instance?.track === 'mature_product'
      ? 'Variation mix: 25 percent protected historical Winners, 55 percent Winner variations, 20 percent new concepts.'
      : 'Variation mix: 70 percent winner variations, 20 percent new scenes, 10 percent new concepts.'
    // 复刻草稿由主线程代办（GMV 跑在 worker 里，不加载复刻模块），见 hostBridge.ts
    const result = await gmvMaxHost().createCloneDraft({
      locale: 'vi-VN',
      strength: 'structure',
      runMode: 'manual',
      title: `GMV MAX Winner ${dna.sourceName || dna.creativeId}`,
      description: [
        `Source creative: ${dna.creativeId}`,
        `Hook: ${dna.hook || 'Pending review'}`,
        `Opening: ${dna.opening || 'Pending review'}`,
        `Model: ${dna.model || 'Pending review'}`,
        `Scene: ${dna.scene || 'Pending review'}`,
        `Product: ${dna.product || 'Pending review'}`,
        `Pacing: ${dna.pacing || 'Pending review'}`,
        `Offer: ${dna.offer || 'Pending review'}`,
        `CTA: ${dna.cta || 'Pending review'}`,
        variationMix,
      ].join('\n'),
    })
    return gmvMaxRepo.saveWinnerDna({ ...pending, draftProjectId: result.projectId, draftStatus: 'created', nextDraftRetryAt: undefined, updatedAt: Date.now() })
  } catch (error) {
    const failedAt = Date.now()
    return gmvMaxRepo.saveWinnerDna({ ...pending, draftStatus: 'failed', draftError: error instanceof Error ? error.message : String(error), nextDraftRetryAt: failedAt + GMV_MAX_WINNER_DRAFT_RETRY_MS, updatedAt: failedAt })
  }
}

function ensureDeclinedSopRollback(intervention: GmvMaxSopIntervention, localDate: string, now: number) {
  const outcome = intervention.outcomeMetrics
  if (!outcome || !shouldCreateGmvMaxSopRollback(intervention, outcome)) return undefined
  const rollbackInterventionId = hash(intervention.id, 'declined_rollback')
  const rollbackTaskId = hash(rollbackInterventionId, 'review_task')
  const existingRollback = gmvMaxRepo.getSopIntervention(rollbackInterventionId)
  if (existingRollback) {
    if (!intervention.rollbackInterventionId) {
      gmvMaxRepo.saveSopIntervention({
        ...intervention,
        rollbackInterventionId,
        rollbackRecommendationId: existingRollback.recommendationId,
        rollbackTaskId: existingRollback.taskId,
        updatedAt: now,
      })
    }
    return existingRollback
  }

  let rollbackRecommendationId: string | undefined
  if (intervention.executionMode === 'approval') {
    const source = intervention.recommendationId ? gmvMaxRepo.getRecommendation(intervention.recommendationId) : null
    if (!source || source.status !== 'executed' || !source.reversible || !source.rollbackPayload) {
      gmvMaxRepo.saveSopTask({
        id: rollbackTaskId,
        sopInstanceId: intervention.sopInstanceId,
        campaignId: intervention.campaignId,
        localDate,
        scheduledTime: '09:00',
        kind: 'sop_automation',
        title: 'Resolve unavailable intervention rollback',
        description: 'The intervention declined, but its executed rollback payload is unavailable. Verify the platform state before making another change.',
        executionMode: 'review',
        status: 'blocked',
        evidence: `ROI changed ${outcome.roiChangePercent || 'without a comparable baseline'} percent during observation.`,
        createdAt: now,
        updatedAt: now,
      })
      gmvMaxRepo.saveSopIntervention({ ...intervention, rollbackTaskId, updatedAt: now })
      return undefined
    }
    rollbackRecommendationId = hash(source.idempotencyKey, 'sop_declined_rollback')
    if (!gmvMaxRepo.getRecommendation(rollbackRecommendationId)) {
      const reverse: GmvMaxRecommendation = {
        ...source,
        id: rollbackRecommendationId,
        idempotencyKey: rollbackRecommendationId,
        kind: source.kind === 'scale_up' ? 'scale_down' : source.kind === 'scale_down' ? 'scale_up' : source.kind,
        status: 'pending',
        actionPayload: source.rollbackPayload,
        rollbackPayload: source.actionPayload || (source.actionType === 'budget' || source.actionType === 'roi' ? {} : undefined),
        currentBudget: source.proposedBudget,
        proposedBudget: source.currentBudget,
        currentRoasBid: source.proposedRoasBid,
        proposedRoasBid: source.currentRoasBid,
        reason: `SOP rollback review after declined intervention ${intervention.id}.`,
        autoExecutable: false,
        shadow: false,
        createdAt: now,
        updatedAt: now,
        executedAt: undefined,
        lastError: undefined,
      }
      gmvMaxRepo.saveRecommendation(reverse)
    }
  }

  const executionMode = intervention.executionMode === 'approval' ? 'review' as const : 'manual_external' as const
  gmvMaxRepo.saveSopTask({
    id: rollbackTaskId,
    sopInstanceId: intervention.sopInstanceId,
    campaignId: intervention.campaignId,
    localDate,
    scheduledTime: '09:00',
    kind: intervention.executionMode === 'approval' ? 'sop_automation' : 'external_operation',
    title: 'Review declined intervention rollback',
    description: intervention.executionMode === 'approval'
      ? 'Approve the prepared rollback before any new single-variable intervention is allowed.'
      : `Restore ${intervention.variable} to its prior Seller Center configuration, then record the rollback operation.`,
    executionMode,
    status: 'pending',
    evidence: `Observation declined: ROI ${outcome.before.roi} to ${outcome.after.roi}, orders ${outcome.before.orders} to ${outcome.after.orders}.`,
    createdAt: now,
    updatedAt: now,
  })
  const rollback = gmvMaxRepo.saveSopIntervention({
    id: rollbackInterventionId,
    sopInstanceId: intervention.sopInstanceId,
    campaignId: intervention.campaignId,
    productId: intervention.productId,
    kind: intervention.kind,
    variable: `${intervention.variable}_rollback`,
    beforeValue: intervention.proposedValue,
    proposedValue: intervention.beforeValue,
    recommendationId: rollbackRecommendationId,
    taskId: rollbackTaskId,
    executionMode: intervention.executionMode,
    status: 'draft',
    requiredDeliveryDays: 3,
    observedDeliveryDays: 0,
    rollbackOfInterventionId: intervention.id,
    createdAt: now,
    updatedAt: now,
  })
  gmvMaxRepo.saveSopIntervention({
    ...intervention,
    rollbackInterventionId,
    rollbackRecommendationId,
    rollbackTaskId,
    updatedAt: now,
  })
  return rollback
}

async function ensureAutomaticSopInstances(loadCreativeMetrics: () => Promise<GmvMaxCreativeMetric[]>) {
  const existing = gmvMaxRepo.listSopInstances()
  const existingCampaignIds = new Set(existing.map((item) => item.campaignId))
  const activeBindingIds = new Set(gmvMaxRepo.listBindings().filter((item) => item.active).map((item) => item.id))
  const campaigns = gmvMaxRepo.listCampaigns()
  // 没有要新建 SOP 的计划就不用读素材日报（几十万行）
  if (!campaigns.some((campaign) => !existingCampaignIds.has(campaign.id) && activeBindingIds.has(campaign.bindingId))) return 0
  const creativeMetrics = await loadCreativeMetrics()
  const productCosts = gmvMaxRepo.listProductCosts()
  let created = 0
  for (const campaign of campaigns) {
    if (existingCampaignIds.has(campaign.id) || !activeBindingIds.has(campaign.bindingId)) continue
    const binding = gmvMaxRepo.listBindings().find((item) => item.id === campaign.bindingId)
    if (!binding) continue
    const now = Date.now()
    if (campaign.campaignType === 'LIVE') {
      const automatic = buildGmvMaxAutomaticSopInstance({ campaign, localDate: zonedDateParts(binding.timezone).date, now })
      if (automatic) gmvMaxRepo.saveSopInstance(automatic)
      existingCampaignIds.add(campaign.id)
      created += 1
      continue
    }
    const candidate = selectGmvMaxAutomaticSopProductCandidate(creativeMetrics.filter((item) => item.campaignId === campaign.id))
    if (!candidate) continue
    const product = productCosts.find((item) => item.storeId === campaign.storeId && item.productId === candidate.productId && item.campaignId === campaign.id)
      || productCosts.find((item) => item.storeId === campaign.storeId && item.productId === candidate.productId && !item.campaignId)
    const automatic = buildGmvMaxAutomaticSopInstance({ campaign, localDate: zonedDateParts(binding.timezone).date, candidate, productName: product?.productName || candidate.productName, now })
    if (automatic) gmvMaxRepo.saveSopInstance(automatic)
    existingCampaignIds.add(campaign.id)
    created += 1
  }
  return created
}

async function recalculateSopInternal(_createDrafts: boolean) {
  // 素材日报不带原始返回、分页读（整张表一次读完会卡死软件），新建 SOP 和下面的重算共用一份
  await ensureAutomaticSopInstances(() => gmvMaxRepo.listCreativeMetricsLite())
  const instances = gmvMaxRepo.listSopInstances()
  if (!instances.length) return
  const instanceCampaignIds = [...new Set(instances.map((item) => item.campaignId))]
  const creativeMetrics = await gmvMaxRepo.listCreativeMetricsLite()
  const campaigns = new Map(gmvMaxRepo.listCampaigns().map((item) => [item.id, item]))
  const bindings = new Map(gmvMaxRepo.listBindings().map((item) => [item.id, item]))
  const supplemental = gmvMaxRepo.listSupplementalMetrics()
  const insights = latestCreativeInsights(instances.map((item) => item.campaignId))
  const creativeMetricsByCampaign = new Map<string, GmvMaxCreativeMetric[]>()
  for (const metric of creativeMetrics) { const bucket = creativeMetricsByCampaign.get(metric.campaignId); if (bucket) bucket.push(metric); else creativeMetricsByCampaign.set(metric.campaignId, [metric]) }
  const insightsByCampaign = new Map<string, typeof insights>()
  for (const insight of insights) { const bucket = insightsByCampaign.get(insight.campaignId); if (bucket) bucket.push(insight); else insightsByCampaign.set(insight.campaignId, [insight]) }
  const existingTasks = new Map(gmvMaxRepo.listSopTasks().map((item) => [item.id, item]))
  const existingDna = new Map(gmvMaxRepo.listWinnerDna().map((item) => [item.id, item]))
  const activeBindings = gmvMaxRepo.listBindings().filter((item) => item.active)
  const range = completedReportRangeForBindings(activeBindings, 40)
  const profitData = profitDataSnapshot(range, instanceCampaignIds, { creativeMetrics, dailyMetrics: gmvMaxRepo.listMetrics() })

  for (const instance of instances) {
    const campaign = campaigns.get(instance.campaignId)
    const binding = bindings.get(instance.bindingId)
    if (!campaign || !binding) {
      gmvMaxRepo.saveSopInstance({ ...instance, status: 'blocked', blockers: ['campaign_binding_missing'], updatedAt: Date.now() })
      continue
    }
    const policy = policyFor(campaign.id)
    const campaignInsights = (insightsByCampaign.get(campaign.id) || []).filter((item) => !instance.productId || item.itemGroupId === instance.productId)
    const campaignCreativeMetrics = (creativeMetricsByCampaign.get(campaign.id) || []).filter((item) => !instance.productId || item.itemGroupId === instance.productId)
    const dailyMetrics = instance.productId
      ? buildGmvMaxProductDailyMetrics({ campaignId: campaign.id, storeId: campaign.storeId, metrics: campaignCreativeMetrics })
      : gmvMaxRepo.listMetrics(campaign.id)
    const guard = profitGuardForSopProduct(campaign, instance.productId, policy, profitData, dailyMetrics)
    const summary = buildGmvMaxSopMetricSummary({
      dailyMetrics,
      creativeMetrics: campaignCreativeMetrics,
      creativeInsights: campaignInsights,
      supplementalMetrics: supplemental.filter((item) => item.campaignId === campaign.id && (!instance.productId || !item.productId || item.productId === instance.productId)),
      contributionMarginRate: guard.contributionMarginRate,
      adFactor: guard.adFactor,
    })
    const localDate = zonedDateParts(binding.timezone).date
    const detection = detectGmvMaxSopTrack({ campaignType: instance.campaignType, localDate, startDate: instance.startDate, dailyMetrics, cumulativeOrders: Number(summary.orders) })
    const effectiveTrack = instance.trackSource === 'manual' && instance.track ? instance.track : detection.track
    const assessment = effectiveTrack === 'mature_product' ? buildGmvMaxMatureAssessment({
      instance, localDate, campaignStatus: campaign.operationStatus, dailyMetrics,
      supplementalMetrics: supplemental.filter((item) => item.campaignId === campaign.id && (!instance.productId || item.productId === instance.productId)),
      metrics: summary, profitFloor: Number(guard.effectiveRoiFloor), targetRoi: Number(campaign.roasBid) || Number(policy.minRoi),
    }) : undefined
    if (assessment) gmvMaxRepo.saveMatureAssessment(assessment)
    for (const task of supersedeExpiredGmvMaxSopTasks([...existingTasks.values()].filter((item) => item.sopInstanceId === instance.id), localDate, Date.now())) {
      gmvMaxRepo.saveSopTask(task)
      existingTasks.set(task.id, task)
    }
    let observationCompleted = false
    for (const intervention of gmvMaxRepo.listSopInterventions().filter((item) => item.sopInstanceId === instance.id && item.status === 'observing')) {
      const observedDeliveryDays = countGmvMaxObservedDeliveryDays(dailyMetrics, intervention.startedDate)
      const completed = observedDeliveryDays >= intervention.requiredDeliveryDays
      const advanced = advanceGmvMaxSopInterventionObservation(intervention, observedDeliveryDays, Date.now())
      const outcomeMetrics = completed ? buildGmvMaxSopInterventionOutcome(dailyMetrics, intervention.startedDate, intervention.requiredDeliveryDays) : undefined
      const savedIntervention = gmvMaxRepo.saveSopIntervention(outcomeMetrics ? {
        ...advanced,
        outcomeMetrics,
        outcome: `Observation ${outcomeMetrics.verdict}: ROI ${outcomeMetrics.before.roi} to ${outcomeMetrics.after.roi}, spend ${outcomeMetrics.before.spend} to ${outcomeMetrics.after.spend}, orders ${outcomeMetrics.before.orders} to ${outcomeMetrics.after.orders}.`,
      } : advanced)
      if (outcomeMetrics?.verdict === 'declined') ensureDeclinedSopRollback(savedIntervention, localDate, Date.now())
      observationCompleted ||= completed
    }
    const creativeMetricsByCreativeId = new Map<string, GmvMaxCreativeMetric[]>()
    for (const metric of campaignCreativeMetrics) {
      { const bucket = creativeMetricsByCreativeId.get(metric.creativeId); if (bucket) bucket.push(metric); else creativeMetricsByCreativeId.set(metric.creativeId, [metric]) }
    }
    const creativeGradeSummary = { S: 0, A: 0, B: 0, C: 0 }
    for (const insight of campaignInsights) {
      const creativeRows = creativeMetricsByCreativeId.get(insight.creativeId) || []
      const latestMetric = [...creativeRows].sort((a, b) => b.statDate.localeCompare(a.statDate) || b.syncedAt - a.syncedAt)[0]
      const spend = creativeRows.reduce((sum, item) => sum + (Number(item.cost) || 0), 0)
      const revenue = creativeRows.reduce((sum, item) => sum + (Number(item.grossRevenue) || 0), 0)
      const aggregateMetric = latestMetric ? {
        ...latestMetric,
        cost: String(spend),
        grossRevenue: String(revenue),
        orders: String(creativeRows.reduce((sum, item) => sum + (Number(item.orders) || 0), 0)),
        roi: spend > 0 ? String(revenue / spend) : '0',
        productImpressions: String(creativeRows.reduce((sum, item) => sum + (Number(item.productImpressions) || 0), 0)),
        productClicks: String(creativeRows.reduce((sum, item) => sum + (Number(item.productClicks) || 0), 0)),
      } : undefined
      const grade = classifyGmvMaxCreativeGrade({ insight, metric: aggregateMetric, targetRoi: Math.max(Number(policy.minRoi), Number(guard.effectiveRoiFloor)) })
      creativeGradeSummary[grade] += 1
    }
    const evaluated = evaluateGmvMaxSopInstance({ instance: observationCompleted ? { ...instance, observationStartedDate: undefined, observationLockUntil: undefined } : instance, localDate, policy, profitGuard: guard, metrics: summary, creativeCount: campaignInsights.length, trackDetection: detection, matureAssessment: assessment })
    const evaluatedWithSnapshot: GmvMaxSopInstance = {
      ...evaluated,
      viewSnapshot: {
        metrics: summary,
        profitFloor: guard.effectiveRoiFloor,
        targetRoi: campaign.roasBid || policy.minRoi,
        creativeGradeSummary,
        updatedAt: Date.now(),
      },
    }
    gmvMaxRepo.saveSopInstance(evaluatedWithSnapshot)
    const creativeSpendById = new Map<string, number>()
    for (const metric of campaignCreativeMetrics) creativeSpendById.set(metric.creativeId, (creativeSpendById.get(metric.creativeId) || 0) + (Number(metric.cost) || 0))
    const campaignProductIds = new Set(campaignCreativeMetrics.map((item) => item.itemGroupId).filter(Boolean))
    const activeExperiments = gmvMaxRepo.listExperiments().some((item) => item.campaignId === campaign.id && ['pending_approval', 'executing', 'observing', 'rollback_pending'].includes(item.state))
    const primaryCtrTrend = campaignInsights.length ? Number(campaignInsights.reduce((sum, item) => sum + (Number(item.ctrTrendPercent) || 0), 0) / campaignInsights.length) : undefined
    const primaryCvrTrend = campaignInsights.length ? Number(campaignInsights.reduce((sum, item) => sum + (Number(item.roiTrendPercent) || 0), 0) / campaignInsights.length) : undefined
    const decision = evaluateGmvMaxDecision({
      instance: {
        ...evaluatedWithSnapshot,
        metrics: summary,
        campaignName: campaign.name,
        campaignOperationStatus: campaign.operationStatus,
        storeName: binding.storeName,
        profitFloor: guard.effectiveRoiFloor,
        targetRoi: campaign.roasBid || policy.minRoi,
        creativeGradeSummary,
        protectedWinnerCount: creativeGradeSummary.S,
        observationDaysRemaining: 0,
        issueResolutions: [],
      },
      profitGuard: guard,
      creativeSpend: [...creativeSpendById.values()],
      ctrTrendPercent: primaryCtrTrend,
      cvrTrendPercent: primaryCvrTrend,
      campaignProductCount: Math.max(1, campaignProductIds.size),
      activeExperiment: activeExperiments,
      ruleOverride: policy.decisionRules,
    })
    gmvMaxRepo.saveDecisionSnapshot(decision)
    for (const experiment of gmvMaxRepo.listExperiments().filter((item) => item.campaignId === campaign.id && ['executing', 'observing', 'neutral'].includes(item.state))) {
      const evaluatedExperiment = evaluateGmvMaxRoiUnlockExperiment({
        experiment,
        metrics: dailyMetrics,
        actionDate: experiment.actionDate || localDate,
        profitFloor: Number(guard.effectiveRoiFloor),
        ruleOverride: policy.decisionRules,
      })
      if (evaluatedExperiment.state !== experiment.state || evaluatedExperiment.updatedAt !== experiment.updatedAt) {
        gmvMaxRepo.saveExperiment(evaluatedExperiment)
        if (evaluatedExperiment.state === 'rollback_pending') {
          const sourceRecommendation = evaluatedExperiment.recommendationId ? gmvMaxRepo.getRecommendation(evaluatedExperiment.recommendationId) : null
          const rollbackRecommendationId = hash(evaluatedExperiment.id, 'rollback_recommendation')
          if (sourceRecommendation && !gmvMaxRepo.getRecommendation(rollbackRecommendationId)) {
            gmvMaxRepo.saveRecommendation({
              ...sourceRecommendation,
              id: rollbackRecommendationId,
              idempotencyKey: rollbackRecommendationId,
              status: 'pending',
              risk: 'high',
              currentBudget: sourceRecommendation.proposedBudget,
              proposedBudget: sourceRecommendation.currentBudget,
              currentRoasBid: sourceRecommendation.proposedRoasBid,
              proposedRoasBid: evaluatedExperiment.baselineTargetRoi,
              reason: `ROI unlock experiment ${evaluatedExperiment.id} failed. Restore the protected baseline Target ROI.`,
              actionPayload: { ...(sourceRecommendation.rollbackPayload || {}), experimentId: evaluatedExperiment.id },
              rollbackPayload: sourceRecommendation.actionPayload,
              shadow: true,
              autoExecutable: false,
              createdAt: Date.now(),
              updatedAt: Date.now(),
              executedAt: undefined,
              lastError: undefined,
              writeAttempted: false,
              platformStateVerified: false,
              retryAllowed: false,
            })
            gmvMaxRepo.saveExperiment({ ...evaluatedExperiment, rollbackRecommendationId, updatedAt: Date.now() })
          }
          const rollbackTaskId = hash(evaluatedExperiment.id, 'rollback')
          if (!existingTasks.has(rollbackTaskId)) {
            const rollbackTask = {
              id: rollbackTaskId,
              sopInstanceId: instance.id,
              campaignId: campaign.id,
              localDate,
              scheduledTime: '09:00',
              kind: 'ad_adjustment' as const,
              title: 'Approve ROI experiment rollback',
              description: `ROI unlock failed. Restore Target ROI to ${evaluatedExperiment.baselineTargetRoi} after reviewing marginal ROI ${evaluatedExperiment.marginalRoi || 'unavailable'}.`,
              executionMode: 'review' as const,
              status: 'pending' as const,
              priority: 'P0' as const,
              experimentId: evaluatedExperiment.id,
              recommendedAction: 'rollback_roi' as const,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            }
            gmvMaxRepo.saveSopTask(rollbackTask)
            existingTasks.set(rollbackTaskId, rollbackTask)
          }
        }
      }
    }
    if (decision.recommendedAction === 'roi_unlock' && decision.writeAllowed && !activeExperiments) {
      const proposedExperiment = buildGmvMaxRoiUnlockExperiment({
        sopInstanceId: instance.id,
        campaignId: campaign.id,
        productId: instance.productId,
        currentTargetRoi: Number(campaign.roasBid || policy.minRoi),
        profitFloor: Number(guard.effectiveRoiFloor),
        actionDate: localDate,
        ruleOverride: policy.decisionRules,
      })
      if (proposedExperiment) {
        const existing = gmvMaxRepo.listExperiments().find((item) => item.id === proposedExperiment.id)
        if (!existing) {
          const recommendationId = hash(proposedExperiment.id, 'roi_unlock')
          const recommendation: GmvMaxRecommendation = {
            id: recommendationId,
            campaignId: campaign.id,
            bindingId: binding.id,
            kind: 'scale_up',
            actionType: 'roi',
            status: 'pending',
            risk: 'medium',
            preset: policy.preset,
            currentBudget: campaign.budget,
            proposedBudget: campaign.budget,
            currentRoasBid: proposedExperiment.currentTargetRoi,
            proposedRoasBid: proposedExperiment.proposedTargetRoi,
            reason: 'High ROI, low budget utilization, and flat GMV qualify for a controlled ROI unlock experiment.',
            profitGuard: guard,
            actionPayload: { budget: campaign.budget, roasBid: proposedExperiment.proposedTargetRoi, experimentId: proposedExperiment.id },
            reversible: true,
            rollbackPayload: { budget: campaign.budget, roasBid: proposedExperiment.baselineTargetRoi, experimentId: proposedExperiment.id },
            shadow: true,
            autoExecutable: false,
            evidence: {
              startDate: assessment?.recent7d.startDate || localDate,
              endDate: assessment?.recent7d.endDate || localDate,
              metricIds: dailyMetrics.slice(-7).map((item) => item.id),
              consecutiveDays: assessment?.recent7d.deliveryDays || 0,
              totalOrders: assessment?.recent7d.orders || summary.orders,
              averageRoi: decision.actualRoi,
              averageBudgetUtilization: decision.budgetUtilization || '0',
              targetRoi: decision.targetRoi,
              recommendedRoasBid: proposedExperiment.proposedTargetRoi,
              dataFreshness: 'complete',
            },
            idempotencyKey: recommendationId,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          }
          gmvMaxRepo.saveRecommendation(recommendation)
          gmvMaxRepo.saveExperiment({ ...proposedExperiment, recommendationId, updatedAt: Date.now() })
          const experimentTaskId = hash(proposedExperiment.id, 'approval_task')
          const experimentTask = {
            id: experimentTaskId,
            sopInstanceId: instance.id,
            campaignId: campaign.id,
            localDate,
            scheduledTime: '09:00',
            kind: 'ad_adjustment' as const,
            title: 'Approve ROI unlock experiment',
            description: `Target ROI ${proposedExperiment.currentTargetRoi} to ${proposedExperiment.proposedTargetRoi}. The system will observe ${proposedExperiment.observationDeliveryDays} complete delivery days and create a rollback task if marginal ROI is unprofitable.`,
            executionMode: 'review' as const,
            status: 'pending' as const,
            priority: 'P0' as const,
            decisionSnapshotId: decision.id,
            experimentId: proposedExperiment.id,
            recommendedAction: 'roi_unlock' as const,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          }
          gmvMaxRepo.saveSopTask(experimentTask)
          existingTasks.set(experimentTaskId, experimentTask)
        }
      }
    }
    const decisionTaskPlans = {
      profit_protection: { kind: 'ad_adjustment' as const, title: 'Protect product profit', description: 'Review costs, the break-even ROI, and current delivery. Approve only one profit-protection change after confirming the evidence.' },
      stop_scaling: { kind: 'ad_adjustment' as const, title: 'Stop scaling and review efficiency', description: 'Pause further scaling, verify the ROI decline, and select one controlled recovery variable for review.' },
      creative_expansion: { kind: 'creative_review' as const, title: 'Prepare a creative expansion brief', description: 'Review creative concentration and fatigue evidence, then define new creative angles. This task does not start automatic creative cloning.' },
      conversion_repair: { kind: 'data_review' as const, title: 'Diagnose the conversion bottleneck', description: 'Review click-through and conversion evidence, then choose one product-page, offer, or checkout variable for repair.' },
      product_expansion: { kind: 'data_review' as const, title: 'Diagnose product expansion options', description: 'Review traffic-ceiling evidence and shortlist adjacent products. No campaign write is allowed from this task.' },
      auto_budget: { kind: 'ad_adjustment' as const, title: 'Review Auto Budget readiness', description: 'Confirm profit, marginal ROI, inventory, and delivery stability before approving an Auto Budget change.' },
    } satisfies Partial<Record<GmvMaxDecisionAction, { kind: GmvMaxSopTask['kind']; title: string; description: string }>>
    const decisionTaskPlan = decisionTaskPlans[decision.recommendedAction as keyof typeof decisionTaskPlans]
    if (decisionTaskPlan) {
      const decisionActions = new Set(Object.keys(decisionTaskPlans))
      for (const task of [...existingTasks.values()].filter((item) => item.sopInstanceId === instance.id && item.localDate === localDate && item.status === 'pending' && item.recommendedAction && decisionActions.has(item.recommendedAction) && item.recommendedAction !== decision.recommendedAction)) {
        const superseded = { ...task, status: 'superseded' as const, evidence: 'Superseded by a newer decision for the same operating day.', completedAt: Date.now(), updatedAt: Date.now() }
        gmvMaxRepo.saveSopTask(superseded)
        existingTasks.set(task.id, superseded)
      }
      const decisionTaskId = hash(instance.id, localDate, 'decision_task', decision.recommendedAction)
      if (!existingTasks.has(decisionTaskId)) {
        const decisionTask: GmvMaxSopTask = {
          id: decisionTaskId,
          sopInstanceId: instance.id,
          campaignId: campaign.id,
          localDate,
          scheduledTime: '09:00',
          kind: decisionTaskPlan.kind,
          title: decisionTaskPlan.title,
          description: decisionTaskPlan.description,
          executionMode: 'review',
          status: 'pending',
          priority: decision.priority,
          decisionSnapshotId: decision.id,
          recommendedAction: decision.recommendedAction,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }
        gmvMaxRepo.saveSopTask(decisionTask)
        existingTasks.set(decisionTaskId, decisionTask)
      }
    }
    for (const task of [...existingTasks.values()].filter((item) => item.sopInstanceId === instance.id && item.status !== 'superseded' && !isGmvMaxSopTaskApplicable(item, evaluatedWithSnapshot))) {
      const superseded = { ...task, status: 'superseded' as const, evidence: 'Superseded because the task no longer applies to the detected SOP track or phase.', completedAt: Date.now(), updatedAt: Date.now() }
      gmvMaxRepo.saveSopTask(superseded)
      existingTasks.set(task.id, superseded)
    }
    for (const task of buildGmvMaxDailySopTasks(evaluatedWithSnapshot, localDate)) {
      if (!existingTasks.has(task.id)) {
        gmvMaxRepo.saveSopTask(task)
        existingTasks.set(task.id, task)
      }
    }

    for (const insight of campaignInsights.filter((item) => item.state === 'winner')) {
      const dnaId = hash(instance.id, insight.creativeId)
      const currentDna = existingDna.get(dnaId)
      if (currentDna) continue
      const asset = gmvMaxRepo.listCreativeAssetsForScope({ storeIds: [campaign.storeId], campaignIds: [campaign.id], creativeIds: [insight.creativeId] })[0]
      const raw = asset?.raw || {}
      const metric = campaignCreativeMetrics.find((item) => item.creativeId === insight.creativeId)
      const dna: GmvMaxWinnerDna = {
        id: dnaId,
        sopInstanceId: instance.id,
        campaignId: campaign.id,
        creativeId: insight.creativeId,
        grade: classifyGmvMaxCreativeGrade({ insight, metric, targetRoi: Math.max(Number(policy.minRoi), Number(guard.effectiveRoiFloor)) }),
        hook: sopField(raw, ['hook', 'hook_text', 'opening_hook']),
        opening: sopField(raw, ['opening', 'opening_text', 'first_scene']),
        model: sopField(raw, ['model', 'model_name', 'creator_name']),
        scene: sopField(raw, ['scene', 'scene_name', 'background']),
        product: instance.productName || sopField(raw, ['product_name', 'item_name']),
        pacing: sopField(raw, ['pacing', 'edit_pacing', 'rhythm']),
        offer: sopField(raw, ['offer', 'offer_text', 'promotion']),
        cta: sopField(raw, ['cta', 'call_to_action', 'cta_text']),
        sourceName: insight.creativeName || asset?.name,
        draftStatus: 'pending',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
      gmvMaxRepo.saveWinnerDna(dna)
      existingDna.set(dnaId, dna)
    }
    const liveEvidenceDate = supplemental
      .filter((item) => item.campaignId === instance.campaignId && (!instance.productId || item.productId === instance.productId) && [item.liveUv, item.liveStayRate, item.productClicks, item.addToCart, item.paidOrders].some((value) => value !== undefined))
      .map((item) => item.statDate)
      .sort()
      .at(-1)
    const latestReportDate = dailyMetrics.map((item) => item.statDate).sort().at(-1)
    for (const task of completeEvidenceBackedGmvMaxSopTasks({
      tasks: [...existingTasks.values()].filter((item) => item.sopInstanceId === instance.id),
      localDate,
      latestReportDate,
      creativeInsightCount: campaignInsights.length,
      createdWinnerDraftCount: 0,
      liveEvidenceDate: evaluated.track === 'live' ? liveEvidenceDate : undefined,
      updatedAt: Date.now(),
    })) {
      gmvMaxRepo.saveSopTask(task)
      existingTasks.set(task.id, task)
    }
  }
}

async function recalculateSop(_createDrafts: boolean) {
  if (sopRecalculationPromise) sopRecalculationRequested = true
  if (!sopRecalculationPromise) {
    sopRecalculationPromise = (async () => {
      try {
        do {
          sopRecalculationRequested = false
          await recalculateSopInternal(false)
        } while (sopRecalculationRequested)
      } finally {
        sopRecalculationPromise = undefined
      }
    })()
  }
  await sopRecalculationPromise
}

export const gmvMaxService = {
  schedulerState: persistedSchedulerState,

  updateSchedulerState(input: Partial<GmvMaxSchedulerState>) {
    return saveSchedulerState(this.schedulerState, input)
  },

  async setEmergencyStop(input: { stopped: boolean; reason?: string }) {
    const stopped = Boolean(input?.stopped)
    const state = this.updateSchedulerState({
      emergencyStopped: stopped,
      pausedReason: stopped ? text(input?.reason, 'Manually paused by the operator.') : undefined,
    })
    await sendGmvMaxNotification(
      stopped ? 'emergency_stop_enabled' : 'emergency_stop_disabled',
      stopped ? `GMV MAX write operations paused: ${state.pausedReason}` : 'GMV MAX write operations resumed.',
    )
    return state
  },

  async connect(input?: { name?: string }) {
    if (!gmvMaxAuthStore.encryptionAvailable()) throw new Error('Secure credential storage is required for TikTok OAuth.')
    const now = Date.now()
    const connection: GmvMaxConnection = {
      id: randomUUID(), name: text(input?.name, `TikTok GMV MAX ${new Date(now).toLocaleDateString()}`), state: 'authorizing',
      serverUrl: GMV_MAX_SERVER_URL, missingTools: [], createdAt: now, updatedAt: now,
    }
    gmvMaxRepo.saveConnection(connection)
    try {
      const runtime = await gmvMaxMcpClient.connect(connection.id, true)
      const connected = await saveConnectionState(connection.id, {
        state: 'connected', lastConnectedAt: Date.now(), expiresAt: runtime.provider.tokenExpiresAt(),
        missingTools: runtime.missingTools, capabilities: runtime.capabilities,
        lastError: runtime.capabilities.core_read ? undefined : `Missing core tools: ${runtime.missingTools.join(', ')}`,
      })
      await syncBindings(connected)
      return connected
    } catch (error) {
      await saveConnectionState(connection.id, { state: 'error', lastError: error instanceof Error ? error.message : String(error) })
      throw error
    }
  },

  async disconnect(connectionId: string) {
    await gmvMaxMcpClient.disconnect(connectionId)
    await gmvMaxAuthStore.remove(connectionId)
    return await saveConnectionState(connectionId, { state: 'disconnected', expiresAt: undefined, missingTools: [] })
  },

  async reconnect(connectionId: string) {
    const connection = connectionById(connectionId)
    if (!connection) throw new Error('GMV MAX connection does not exist.')
    await saveConnectionState(connectionId, { state: 'authorizing', lastError: undefined })
    try {
      // Try the stored token first; when TikTok no longer accepts it, open the TikTok login page to authorize again.
      const runtime = await gmvMaxMcpClient.connect(connectionId, false).catch(async (error) => {
        if (!isGmvMaxAuthExpired(error)) throw error
        return await gmvMaxMcpClient.connect(connectionId, true)
      })
      const connected = await saveConnectionState(connectionId, {
        state: 'connected',
        lastConnectedAt: Date.now(),
        expiresAt: runtime.provider.tokenExpiresAt(),
        missingTools: runtime.missingTools,
        capabilities: runtime.capabilities,
        lastError: runtime.capabilities.core_read ? undefined : `Missing core tools: ${runtime.missingTools.join(', ')}`,
      })
      await syncBindings(connected)
      return connected
    } catch (error) {
      await saveConnectionState(connectionId, {
        state: isGmvMaxAuthExpired(error) ? 'expired' : 'error',
        lastError: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  },

  async getSopWorkspace() {
    expireUnsupportedSessionRecommendations()
    return await sopWorkspace()
  },

  async getCoachWorkspace() {
    const workspace = await sopWorkspace()
    const latestRuns = new Map<string, GmvMaxCoachRun>()
    for (const run of workspace.coachRuns) if (run.sopInstanceId && !latestRuns.has(run.sopInstanceId)) latestRuns.set(run.sopInstanceId, run)
    // 页面每个计划只列最近 8 次自动运行（列表本来就是新的在前）
    const runCounts = new Map<string, number>()
    const automationRuns = workspace.automationRuns.filter((run) => {
      const count = (runCounts.get(run.sopInstanceId) || 0) + 1
      runCounts.set(run.sopInstanceId, count)
      return count <= 8
    })
    const latestAssessments = new Map(workspace.instances.flatMap((item) => (item.matureAssessment ? [[item.id, item.matureAssessment] as const] : [])))
    return {
      ...workspace,
      // 页面不显示历史评估，几千条传过去只会卡住窗口
      matureAssessments: [...latestAssessments.values()],
      automationRuns,
      coachItems: workspace.instances.map((instance) => ({
        instanceId: instance.id,
        profile: workspace.productProfiles.find((item) => item.campaignId === instance.campaignId && item.productId === instance.productId),
        run: latestRuns.get(instance.id),
      })),
    }
  },

  async refreshCoachDecision(input?: { sopInstanceId?: string; force?: boolean }) {
    await recalculateSop(true)
    const workspace = await sopWorkspace()
    const instances = workspace.instances.filter((item) => !input?.sopInstanceId || item.id === text(input.sopInstanceId))
    const results: Array<{ instanceId: string; profile: GmvMaxProductProfile; run: GmvMaxCoachRun; decision: GmvMaxCoachDecision }> = []
    for (const instance of instances) {
      const latest = workspace.decisions.find((item) => item.sopInstanceId === instance.id)
      results.push({ instanceId: instance.id, ...(await generateCoachForInstance(instance, latest)) })
    }
    return { results, generatedAt: Date.now() }
  },

  async getCoachRun(id: string) {
    return gmvMaxRepo.getCoachRun(text(id))
  },

  async runSopAutomation(input?: { sopInstanceId?: string; force?: boolean }) {
    await recalculateSop(true)
    const workspace = await sopWorkspace()
    const instances = workspace.instances.filter((item) => (!input?.sopInstanceId || item.id === text(input.sopInstanceId)) && item.status !== 'paused' && item.status !== 'completed' && item.automationEnabled !== false)
    const results: GmvMaxSopAutomationRun[] = []
    for (const instance of instances) {
      const binding = gmvMaxRepo.listBindings().find((item) => item.id === instance.bindingId)
      const campaign = gmvMaxRepo.listCampaigns().find((item) => item.id === instance.campaignId)
      const localDate = zonedDateParts(binding?.timezone).date
      const state = instance.matureAssessment?.state || instance.phase
      const action = instance.matureAssessment?.recommendedAction || `monitor_${instance.phase}`
      const assessment = instance.matureAssessment
      const automationPlan = instance.track === 'mature_product' && assessment
        ? planGmvMaxSopAutomation({
            track: instance.track,
            phase: instance.phase,
            matureState: assessment.state,
            automationMode: instance.automationMode || 'draft_actions',
            writeActionsAllowed: assessment.writeActionsAllowed,
            consecutiveProfitableDays: instance.metrics.consecutiveProfitableDays,
            blockers: instance.blockers,
          })
        : planGmvMaxSopAutomation({
            track: instance.track || (instance.campaignType === 'LIVE' ? 'live' : 'new_product'),
            phase: instance.phase,
            automationMode: instance.automationMode || 'draft_actions',
            writeActionsAllowed: false,
            consecutiveProfitableDays: instance.metrics.consecutiveProfitableDays,
            blockers: instance.blockers,
          })
      const decision = instance.activeIntervention ? 'observe_intervention' : automationPlan.kind
      const decisionContext = instance.activeIntervention
        ? `${instance.activeIntervention.id}:${instance.activeIntervention.observedDeliveryDays}:${instance.activeIntervention.status}`
        : automationPlan.kind === 'profit_observation_task'
          ? String(instance.metrics.consecutiveProfitableDays)
          : automationPlan.kind === 'controls_task' || automationPlan.kind === 'recovery_task' || automationPlan.kind === 'blocker_resolution_task'
            ? `${assessment?.dataCoverage || '0'}:${(assessment?.reasons || instance.blockers || []).slice().sort().join(',')}`
            : automationPlan.kind === 'roi_approval_draft'
              ? String(campaign?.roasBid || '')
              : instance.phase
      const runId = buildGmvMaxSopAutomationRunId({ instanceId: instance.id, localDate, state, decision, decisionContext })
      const previous = gmvMaxRepo.listSopAutomationRuns().find((item) => item.id === runId)
      const now = Date.now()
      if (previous && !shouldRunGmvMaxSopAutomation({ previous, now, force: input?.force })) {
        results.push(previous)
        continue
      }
      const currentTaskId = hash(instance.id, localDate, 'sop_automation', decision, decisionContext)
      for (const task of supersedeGmvMaxSopAutomationTasks(workspace.tasks.filter((item) => item.sopInstanceId === instance.id), currentTaskId, now, instance.activeIntervention?.taskId ? [instance.activeIntervention.taskId] : [])) {
        gmvMaxRepo.saveSopTask(task)
      }
      const saveRun = (values: Partial<GmvMaxSopAutomationRun>) => {
        const status = values.status || 'completed'
        const nextRetryAt = status === 'failed' ? now + GMV_MAX_SOP_AUTOMATION_RETRY_MS : undefined
        const run = gmvMaxRepo.saveSopAutomationRun({
          id: runId, sopInstanceId: instance.id, campaignId: instance.campaignId, localDate, state, action, decision, decisionContext,
          status, message: values.message || action, taskId: values.taskId, interventionId: values.interventionId,
          recommendationId: values.recommendationId, attempt: (previous?.attempt || 0) + 1, nextRetryAt, createdAt: previous?.createdAt || now, updatedAt: now,
        })
        gmvMaxRepo.saveSopInstance({
          ...instance, automationEnabled: instance.automationEnabled !== false, automationMode: instance.automationMode || 'draft_actions',
          lastAutomationAt: now, nextAutomationAt: nextRetryAt || now + (30 * 60 * 1000), lastAutomationResult: run.message, updatedAt: now,
        })
        results.push(run)
        return run
      }
      const ensureTask = (title: string, description: string, executionMode: 'review' | 'internal' | 'manual_external' = 'review', resolutionCode?: string) => {
        const taskId = currentTaskId
        const existing = gmvMaxRepo.getSopTask(taskId)
        const createdDrafts = workspace.winnerDna.filter((item) => item.sopInstanceId === instance.id && item.draftStatus === 'created')
        const automaticallyCompleted = executionMode === 'internal' && createdDrafts.length > 0
        if (!existing) gmvMaxRepo.saveSopTask({
          id: taskId, sopInstanceId: instance.id, campaignId: instance.campaignId, localDate, scheduledTime: '09:00', kind: executionMode === 'manual_external' ? 'external_operation' : 'sop_automation',
          title, description, resolutionCode, executionMode, status: automaticallyCompleted ? 'completed' : 'pending', evidence: automaticallyCompleted ? `${createdDrafts.length} Winner draft projects are available.` : undefined, completedAt: automaticallyCompleted ? now : undefined, createdAt: now, updatedAt: now,
        })
        else if (automaticallyCompleted && existing.status === 'pending') gmvMaxRepo.saveSopTask({ ...existing, status: 'completed', evidence: `${createdDrafts.length} Winner draft projects are available.`, completedAt: now, updatedAt: now })
        return taskId
      }
      try {
        if (instance.activeIntervention) {
          saveRun({ status: 'skipped', message: 'An intervention is awaiting approval or under observation.', interventionId: instance.activeIntervention.id, recommendationId: instance.activeIntervention.recommendationId })
          continue
        }
        const automaticTaskPlans: Record<string, { title: string; description: string; executionMode?: 'review' | 'internal' }> = {
          blocker_resolution_task: { title: 'Resolve current SOP evidence blockers', description: `Resolve the current blockers before advancing: ${instance.blockers.join(', ') || 'missing operating evidence'}.` },
          new_product_readiness_task: { title: 'Complete new-product launch readiness', description: 'Confirm costs, profit floor, Hero SKU, target ROI, inventory, and minimum creative supply.' },
          new_product_cold_start_task: { title: 'Run protected new-product cold start', description: 'Monitor complete delivery days, orders, ROI, conversion, and the first proven Winner without increasing risk.' },
          new_product_scaling_task: { title: 'Review protected new-product scaling', description: 'Confirm three profitable delivery days and stable conversion before creating any budget or ROI approval draft.' },
          new_product_matrix_task: { title: 'Prepare the product and creative matrix', description: 'Expand profitable product angles, Winner variations, LIVE support, and creator coverage without changing multiple variables.' },
          new_product_factory_task: { title: 'Refresh the new-product creative factory', description: 'Generate Winner variation briefs and replenish creative supply using the protected 70/20/10 mix.', executionMode: 'internal' },
          new_product_steady_task: { title: 'Maintain steady new-product operations', description: 'Review the latest seven complete days, profitability, creative supply, and delivery stability.' },
          live_readiness_task: { title: 'Complete LIVE launch readiness', description: 'Confirm the LIVE campaign, schedule, inventory, offer, product links, hosts, and conversion measurement.' },
          live_cold_start_task: { title: 'Run protected LIVE cold start', description: 'Review LIVE UV, stay rate, product clicks, orders, paid orders, spend, and Net ROI before scaling.' },
          live_growth_task: { title: 'Optimize the LIVE growth loop', description: 'Prioritize sessions by LIVE Score and prepare one-variable budget, offer, host, or product-order experiments.' },
          live_steady_task: { title: 'Maintain steady LIVE operations', description: 'Review the latest seven complete LIVE days, conversion quality, profitability, inventory, and creative support.' },
        }
        const automaticTaskPlan = automaticTaskPlans[automationPlan.kind]
        if (automaticTaskPlan) {
          const taskId = ensureTask(automaticTaskPlan.title, automaticTaskPlan.description, automaticTaskPlan.executionMode)
          saveRun({ taskId, message: automaticTaskPlan.title })
          continue
        }
        if (instance.track !== 'mature_product' || !assessment) {
          const taskId = ensureTask('Automatic SOP phase review', `The SOP automatically evaluated ${instance.phase} and refreshed its daily tasks.`)
          saveRun({ taskId, message: `Automatically evaluated ${instance.phase}.` })
          continue
        }
        if (automationPlan.kind === 'recovery_task') {
          const taskId = ensureTask('Verify mature product recovery readiness', 'Confirm the disabled reason, inventory, costs, product status, LIVE support, and target ROI source before resuming delivery.')
          saveRun({ taskId, message: 'Created the recovery readiness diagnosis task.' })
          continue
        }
        if (automationPlan.kind === 'controls_task') {
          const taskId = ensureTask('Complete product-level operating controls', 'Add product budget, target ROI, intraday spend, inventory readiness, and LIVE readiness. No write action will be created before coverage reaches 80 percent.')
          saveRun({ taskId, message: 'Created the product-control completion task.' })
          continue
        }
        if (automationPlan.kind === 'creative_task') {
          const taskId = ensureTask('Create second-generation creative drafts', 'Use the protected mature mix: 25 percent historical Winners, 55 percent Winner variations, and 20 percent new concepts.', 'internal')
          saveRun({ taskId, message: 'Created the second-generation creative task and refreshed Winner drafts.' })
          continue
        }
        if (automationPlan.kind === 'hold') {
          saveRun({ status: 'skipped', message: 'Settings remain unchanged because the mature product is healthy.' })
          continue
        }
        if (automationPlan.kind === 'diagnostic_task') {
          const taskId = ensureTask('Review the recommended single-variable action', `Review ${assessment.recommendedAction}. Automatic action drafting is disabled for this SOP.`)
          saveRun({ taskId, message: 'Created a diagnostic review task without an action draft.' })
          continue
        }
        if (automationPlan.kind === 'product_budget_external') {
          const intervention = await this.createSopInterventionDraft({ sopInstanceId: instance.id, kind: 'other', variable: 'product_budget', beforeValue: '', proposedValue: '', taskId: ensureTask('Review product-level budget increase', 'Change only the product budget in Seller Center, then record the operation to start the three-delivery-day observation.', 'manual_external', 'external_manual_intervention') })
          saveRun({ interventionId: intervention.id, taskId: intervention.taskId, message: 'Created a product-budget external intervention draft.' })
          continue
        }
        if (automationPlan.kind === 'profit_observation_task') {
          const taskId = ensureTask('Wait for three profitable delivery days', 'Do not enable Auto Budget until ROI, spend growth, and conversion remain stable for three complete delivery days.')
          saveRun({ status: 'skipped', taskId, message: 'Scaling remains locked until three profitable delivery days are complete.' })
          continue
        }
        if (automationPlan.kind === 'auto_budget_external') {
          const intervention = await this.createSopInterventionDraft({ sopInstanceId: instance.id, kind: 'auto_budget', variable: 'auto_budget', taskId: ensureTask('Review Auto Budget eligibility', 'Enable Auto Budget manually only after confirming inventory and LIVE support.', 'manual_external', 'external_auto_budget') })
          saveRun({ interventionId: intervention.id, taskId: intervention.taskId, message: 'Created an Auto Budget external intervention draft.' })
          continue
        }
        if (automationPlan.kind === 'roi_approval_draft' && campaign) {
          const before = Number(campaign.roasBid)
          const proposed = before > 0 ? before * 1.05 : before
          const intervention = await this.createSopInterventionDraft({ sopInstanceId: instance.id, kind: 'roi', variable: 'target_roi', beforeValue: String(before), proposedValue: proposed.toFixed(4) })
          saveRun({ interventionId: intervention.id, recommendationId: intervention.recommendationId, message: 'Created a protected 5 percent ROI adjustment for approval.' })
          continue
        }
        const taskId = ensureTask('Review the recommended mature-product action', `Review ${assessment.recommendedAction} and keep the single-variable rule.`)
        saveRun({ taskId, message: 'Created the recommended mature-product review task.' })
      } catch (error) {
        saveRun({ status: 'failed', message: error instanceof Error ? error.message : String(error) })
      }
    }
    return results
  },

  async startSop(input: { campaignId: string; productId?: string; productName?: string; startDate?: string; track?: GmvMaxSopTrack; trackOverrideReason?: string }) {
    const campaign = gmvMaxRepo.listCampaigns().find((item) => item.id === text(input?.campaignId))
    if (!campaign) throw new Error('GMV MAX campaign does not exist.')
    const binding = gmvMaxRepo.listBindings().find((item) => item.id === campaign.bindingId)
    if (!binding) throw new Error('GMV MAX campaign binding does not exist.')
    const productId = text(input?.productId) || undefined
    if (campaign.campaignType === 'PRODUCT' && !productId) throw new Error('A Hero SKU is required for a Product SOP.')
    const duplicate = gmvMaxRepo.listSopInstances().find((item) => item.campaignId === campaign.id && (item.productId || '') === (productId || '') && item.status !== 'completed')
    if (duplicate) return duplicate
    const now = Date.now()
    const manualTrack = input.track
    if (manualTrack && !text(input.trackOverrideReason)) throw new Error('A track override reason is required.')
    const instance: GmvMaxSopInstance = {
      id: hash(campaign.id, productId || 'live'),
      bindingId: campaign.bindingId,
      campaignId: campaign.id,
      storeId: campaign.storeId,
      campaignType: campaign.campaignType,
      productId,
      productName: text(input?.productName) || undefined,
      startDate: input?.startDate ? validateSopDate(input.startDate, 'startDate') : zonedDateParts(binding.timezone).date,
      phase: 'preparation',
      status: 'active',
      currentDay: 0,
      blockers: [],
      track: manualTrack,
      trackSource: manualTrack ? 'manual' : 'auto',
      trackOverrideReason: manualTrack ? text(input.trackOverrideReason) : undefined,
      automationEnabled: true,
      automationMode: 'draft_actions',
      creationSource: 'manual',
      createdAt: now,
      updatedAt: now,
    }
    gmvMaxRepo.saveSopInstance(instance)
    await recalculateSop(true)
    return gmvMaxRepo.getSopInstance(instance.id) || instance
  },

  async updateSop(input: { id: string; status?: 'active' | 'paused' | 'completed'; productName?: string; track?: GmvMaxSopTrack; trackOverrideReason?: string; clearTrackOverride?: boolean; automationEnabled?: boolean; automationMode?: 'diagnostic_only' | 'draft_actions' }) {
    const current = gmvMaxRepo.getSopInstance(text(input?.id))
    if (!current) throw new Error('GMV MAX SOP instance does not exist.')
    const status = input?.status && ['active', 'paused', 'completed'].includes(input.status) ? input.status : current.status
    if (input.track && !text(input.trackOverrideReason)) throw new Error('A track override reason is required.')
    const updated = gmvMaxRepo.saveSopInstance({ ...current, status, productName: text(input?.productName) || current.productName,
      track: input.clearTrackOverride ? undefined : input.track || current.track,
      trackSource: input.clearTrackOverride ? 'auto' : input.track ? 'manual' : current.trackSource || 'auto',
      trackOverrideReason: input.clearTrackOverride ? undefined : input.track ? text(input.trackOverrideReason) : current.trackOverrideReason,
      automationEnabled: input.automationEnabled === undefined ? current.automationEnabled : Boolean(input.automationEnabled),
      automationMode: input.automationMode || current.automationMode || 'draft_actions',
      updatedAt: Date.now() })
    if (status === 'active') await recalculateSop(true)
    return updated
  },

  async completeSopTask(input: { id: string; evidence?: string }) {
    const current = gmvMaxRepo.getSopTask(text(input?.id))
    if (!current) throw new Error('GMV MAX SOP task does not exist.')
    if (current.executionMode === 'manual_external') throw new Error('External SOP tasks must be completed with the recorded Seller Center value and evidence.')
    if (current.status === 'blocked') throw new Error('Blocked SOP tasks can only be completed after their evidence condition is resolved.')
    const now = Date.now()
    return gmvMaxRepo.saveSopTask({ ...current, status: 'completed', evidence: text(input?.evidence) || current.evidence, completedAt: now, updatedAt: now })
  },

  async saveSupplementalMetrics(input: Partial<GmvMaxSupplementalMetric> & { campaignId: string; statDate: string }) {
    const metric = supplementalMetricFromInput(input, 'manual')
    gmvMaxRepo.saveSupplementalMetric(metric)
    await recalculateSop(true)
    return metric
  },

  async exportSupplementalMetricsTemplate() {
    return 'campaignId,productId,statDate,refundAmount,netGmv,liveUv,liveStayRate,productClicks,addToCart,orders,paidOrders,productBudget,targetRoi,intradaySpend,deliveryMode,autoBudgetEnabled,inventoryReady,liveReady\r\n'
  },

  async importSupplementalMetrics(input: { csv: string }) {
    const csv = String(input?.csv || '')
    if (!csv.trim()) throw new Error('GMV MAX supplemental metric import is empty.')
    if (Buffer.byteLength(csv, 'utf8') > 5 * 1024 * 1024) throw new Error('GMV MAX supplemental metric import exceeds 5 MB.')
    const workbook = XLSX.read(csv, { type: 'string' })
    const sheetName = workbook.SheetNames[0]
    if (!sheetName) throw new Error('GMV MAX supplemental metric import does not contain a worksheet.')
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheetName], { defval: '', raw: false })
    if (!rows.length) throw new Error('GMV MAX supplemental metric import does not contain data rows.')
    if (rows.length > 10_000) throw new Error('GMV MAX supplemental metric import exceeds 10000 rows.')
    const now = Date.now()
    const items = rows.map((row, index) => supplementalMetricFromInput({
      campaignId: text(row.campaignId),
      productId: text(row.productId) || undefined,
      statDate: text(row.statDate),
      refundAmount: text(row.refundAmount) || undefined,
      netGmv: text(row.netGmv) || undefined,
      liveUv: text(row.liveUv) || undefined,
      liveStayRate: text(row.liveStayRate) || undefined,
      productClicks: text(row.productClicks) || undefined,
      addToCart: text(row.addToCart) || undefined,
      orders: text(row.orders) || undefined,
      paidOrders: text(row.paidOrders) || undefined,
      productBudget: text(row.productBudget) || undefined,
      targetRoi: text(row.targetRoi) || undefined,
      intradaySpend: text(row.intradaySpend) || undefined,
      deliveryMode: text(row.deliveryMode) || undefined,
      autoBudgetEnabled: text(row.autoBudgetEnabled) ? ['true', '1', 'yes'].includes(text(row.autoBudgetEnabled).toLowerCase()) : undefined,
      inventoryReady: text(row.inventoryReady) ? ['true', '1', 'yes'].includes(text(row.inventoryReady).toLowerCase()) : undefined,
      liveReady: text(row.liveReady) ? ['true', '1', 'yes'].includes(text(row.liveReady).toLowerCase()) : undefined,
    }, 'csv', now + index))
    const keys = new Set<string>()
    for (const item of items) {
      const key = `${item.campaignId}:${item.productId || ''}:${item.statDate}`
      if (keys.has(key)) throw new Error(`GMV MAX supplemental metric import contains duplicate row ${key}.`)
      keys.add(key)
    }
    gmvMaxRepo.saveSupplementalMetrics(items)
    await recalculateSop(true)
    return { imported: items.length }
  },

  async createSopInterventionDraft(input: { sopInstanceId: string; kind: GmvMaxSopIntervention['kind']; variable: string; beforeValue?: string; proposedValue?: string; taskId?: string; actionPayload?: Record<string, unknown> }) {
    const instance = gmvMaxRepo.getSopInstance(text(input.sopInstanceId))
    if (!instance) throw new Error('GMV MAX SOP instance does not exist.')
    const interventionId = hash(instance.id, input.kind, input.variable, input.proposedValue || '')
    const existing = gmvMaxRepo.getSopIntervention(interventionId)
    if (existing) return existing
    const active = gmvMaxRepo.listSopInterventions().find((item) => item.sopInstanceId === instance.id && (item.status === 'draft' || item.status === 'pending_verification' || item.status === 'observing'))
    if (active) throw new Error('Only one SOP intervention can be active during the observation window.')
    const assessment = gmvMaxRepo.listMatureAssessments().filter((item) => item.sopInstanceId === instance.id).sort((a, b) => b.updatedAt - a.updatedAt)[0]
    const internal = ['budget', 'roi', 'creative', 'status'].includes(input.kind)
    if (internal && !assessment?.writeActionsAllowed) throw new Error('Product-level controls and at least 80 percent data coverage are required before creating a write action.')
    if (input.kind === 'roi') {
      const before = Number(input.beforeValue)
      const proposed = Number(input.proposedValue)
      const campaign = gmvMaxRepo.listCampaigns().find((item) => item.id === instance.campaignId)
      const policy = policyFor(instance.campaignId)
      const binding = gmvMaxRepo.listBindings().find((item) => item.id === instance.bindingId)
      const range = binding ? completedReportRangeForBindings([binding], 40) : completedReportRangeForBindings([], 40)
      const guard = campaign ? profitGuardForSopProduct(campaign, instance.productId, policy, profitDataSnapshot(range, [instance.campaignId]), gmvMaxRepo.listMetrics(instance.campaignId)) : undefined
      if (!Number.isFinite(before) || before <= 0 || !Number.isFinite(proposed)) throw new Error('ROI intervention values are invalid.')
      if (Math.abs(proposed - before) / before > 0.05 + Number.EPSILON) throw new Error('ROI changes cannot exceed 5 percent per intervention.')
      if (guard && proposed < Number(guard.effectiveRoiFloor)) throw new Error('ROI cannot be set below the effective profit floor.')
    }
    const now = Date.now()
    let recommendationId: string | undefined
    if (internal) {
      const campaign = gmvMaxRepo.listCampaigns().find((item) => item.id === instance.campaignId)
      if (!campaign) throw new Error('GMV MAX campaign does not exist.')
      if ((input.kind === 'creative' || input.kind === 'status') && !input.actionPayload) throw new Error('The intervention action payload is required.')
      recommendationId = hash(interventionId, 'recommendation')
      const before = Number(input.beforeValue)
      const proposed = Number(input.proposedValue)
      const increasing = Number.isFinite(before) && Number.isFinite(proposed) ? proposed >= before : true
      gmvMaxRepo.saveRecommendation({
        id: recommendationId, campaignId: campaign.id, bindingId: campaign.bindingId, kind: increasing ? 'scale_up' : 'scale_down', actionType: input.kind as GmvMaxActionType,
        status: 'pending', risk: input.kind === 'creative' ? 'medium' : 'low', preset: policyFor(campaign.id).preset,
        currentBudget: campaign.budget, proposedBudget: input.kind === 'budget' ? String(input.proposedValue) : campaign.budget,
        currentRoasBid: campaign.roasBid, proposedRoasBid: input.kind === 'roi' ? String(input.proposedValue) : campaign.roasBid,
        reason: `SOP single-variable intervention: ${text(input.variable)}.`, projectionSource: 'unavailable', confidence: Number(assessment?.dataCoverage || 0),
        actionPayload: input.actionPayload, reversible: input.kind !== 'creative',
        rollbackPayload: input.kind === 'status' ? { operationStatus: campaign.operationStatus } : input.kind === 'creative' ? undefined : {},
        shadow: false,
        evidence: {
          startDate: assessment?.recent7d.startDate || assessment?.statDate || '', endDate: assessment?.recent7d.endDate || assessment?.statDate || '', metricIds: [],
          consecutiveDays: assessment?.recent7d.deliveryDays || 0, totalOrders: assessment?.recent7d.orders || '0', averageRoi: assessment?.recent7d.roi || '0',
          averageBudgetUtilization: assessment?.budgetUtilization || '0', targetRoi: campaign.roasBid,
          recommendedBudget: input.kind === 'budget' ? String(input.proposedValue) : undefined, recommendedRoasBid: input.kind === 'roi' ? String(input.proposedValue) : undefined,
          dataFreshness: assessment?.dataFreshness === 'fresh' ? 'complete' : 'preliminary',
        },
        autoExecutable: false, idempotencyKey: recommendationId, createdAt: now, updatedAt: now,
      })
    }
    const item: GmvMaxSopIntervention = {
      id: interventionId, sopInstanceId: instance.id, campaignId: instance.campaignId, productId: instance.productId,
      kind: input.kind, variable: text(input.variable), beforeValue: text(input.beforeValue) || undefined, proposedValue: text(input.proposedValue) || undefined, taskId: text(input.taskId) || undefined, recommendationId,
      executionMode: internal ? 'approval' : 'manual_external', status: 'draft', requiredDeliveryDays: 3, observedDeliveryDays: 0, createdAt: now, updatedAt: now,
    }
    const saved = gmvMaxRepo.saveSopIntervention(item)
    if (!internal && !input.taskId) {
      const binding = gmvMaxRepo.listBindings().find((entry) => entry.id === instance.bindingId)
      const localDate = zonedDateParts(binding?.timezone).date
      gmvMaxRepo.saveSopTask({
        id: hash(instance.id, interventionId, 'external_task'), sopInstanceId: instance.id, campaignId: instance.campaignId, localDate, scheduledTime: '14:00', kind: 'external_operation',
        title: 'Seller Center single-variable intervention', description: `Complete and record the ${input.kind} intervention in Seller Center.`, resolutionCode: 'external_manual_intervention', executionMode: 'manual_external', status: 'pending', createdAt: now, updatedAt: now,
      })
    }
    return saved
  },

  async recordExternalSopIntervention(input: { id: string; startedDate?: string; actualValue?: string; evidenceNote?: string; screenshotRef?: string; evidenceAttachment?: GmvMaxEvidenceAttachment; completedAt?: number }) {
    const current = gmvMaxRepo.getSopIntervention(text(input.id))
    if (!current) throw new Error('GMV MAX SOP intervention does not exist.')
    if (current.status === 'pending_verification' || current.status === 'observing' || current.status === 'completed') return current
    if (current.status !== 'draft') throw new Error(`SOP intervention cannot be recorded from status ${current.status}.`)
    const instance = gmvMaxRepo.getSopInstance(current.sopInstanceId)
    if (!instance) throw new Error('GMV MAX SOP instance does not exist.')
    const binding = gmvMaxRepo.listBindings().find((item) => item.id === instance.bindingId)
    const startedDate = input.startedDate ? validateSopDate(input.startedDate, 'startedDate') : zonedDateParts(binding?.timezone).date
    const actualValue = text(input.actualValue)
    const evidenceNote = text(input.evidenceNote)
    if (!actualValue) throw new Error('The actual Seller Center value is required.')
    if (!evidenceNote) throw new Error('External operation evidence is required.')
    const completedAt = Number(input.completedAt) > 0 ? Number(input.completedAt) : Date.now()
    const updated = gmvMaxRepo.saveSopIntervention({
      ...current,
      status: 'pending_verification',
      startedDate,
      actualValue,
      completedAt,
      evidenceNote,
      screenshotRef: text(input.screenshotRef) || undefined,
      evidenceAttachment: input.evidenceAttachment,
      verificationStatus: 'pending',
      outcome: evidenceNote,
      observedDeliveryDays: 0,
      updatedAt: Date.now(),
    })
    return updated
  },

  async verifyExternalSopIntervention(input: { id: string; verified: boolean; verificationNote?: string; platformValue?: string }) {
    const current = gmvMaxRepo.getSopIntervention(text(input.id))
    if (!current) throw new Error('GMV MAX SOP intervention does not exist.')
    if (current.status === 'observing' || current.status === 'completed') return current
    if (current.status !== 'pending_verification') throw new Error(`SOP intervention cannot be verified from status ${current.status}.`)
    const verificationNote = text(input.verificationNote)
    if (!verificationNote) throw new Error('Platform verification evidence is required.')
    const platformValue = text(input.platformValue)
    if (!input.verified) {
      return gmvMaxRepo.saveSopIntervention({ ...current, verificationStatus: 'mismatch', verificationSource: 'manual', verificationNote, verificationError: platformValue ? `Platform value: ${platformValue}` : 'The platform value does not match the recorded operation.', updatedAt: Date.now() })
    }
    const instance = gmvMaxRepo.getSopInstance(current.sopInstanceId)
    if (!instance) throw new Error('GMV MAX SOP instance does not exist.')
    const startedDate = current.startedDate || zonedDateParts(gmvMaxRepo.listBindings().find((item) => item.id === instance.bindingId)?.timezone).date
    const updated = gmvMaxRepo.saveSopIntervention({ ...current, status: 'observing', verificationStatus: 'verified', verificationSource: 'manual', verificationNote, verificationError: undefined, verifiedAt: Date.now(), startedDate, observedDeliveryDays: 0, updatedAt: Date.now() })
    gmvMaxRepo.saveSopInstance({ ...instance, observationStartedDate: startedDate, observationLockUntil: 'three_complete_delivery_days', updatedAt: Date.now() })
    for (const taskId of [current.taskId, hash(instance.id, current.id, 'external_task')].filter((item): item is string => Boolean(item))) {
      const task = gmvMaxRepo.getSopTask(taskId)
      if (task) gmvMaxRepo.saveSopTask({ ...task, status: 'completed', evidence: verificationNote, completedAt: Date.now(), updatedAt: Date.now() })
    }
    return updated
  },

  async retryWinnerDraft(input: { id: string }) {
    const dna = gmvMaxRepo.getWinnerDna(text(input?.id))
    if (!dna) throw new Error('GMV MAX Winner DNA does not exist.')
    if (dna.draftStatus === 'created' && dna.draftProjectId) return dna
    return await createWinnerDraft(dna)
  },

  async getSyncJob(input: { jobId: string }) {
    recoverInterruptedSyncJobs()
    return gmvMaxRepo.getSyncJob(text(input?.jobId))
  },

  async getLatestSyncJob() {
    recoverInterruptedSyncJobs()
    return gmvMaxRepo.listSyncJobs().sort((a, b) => b.updatedAt - a.updatedAt)[0]
  },

  async runSyncJob(input: { action: GmvMaxSyncAction }, emit?: (progress: GmvMaxSyncProgress) => void) {
    const action: GmvMaxSyncAction = input?.action === 'catalog' ? 'catalog' : 'data'
    if (syncJobs.has(action)) throw new Error('A GMV MAX synchronization job is already running.')
    const jobId = randomUUID()
    const startedAt = Date.now()
    const publish = (patch: Partial<GmvMaxSyncProgress>) => {
      const previous = gmvMaxRepo.getSyncJob(jobId)
      const progress: GmvMaxSyncProgress = {
        jobId,
        action,
        status: patch.status || previous?.status || 'running',
        phase: patch.phase || previous?.phase || 'preparing',
        message: patch.message || previous?.message || 'Preparing synchronization.',
        current: patch.current ?? previous?.current ?? 0,
        total: patch.total ?? previous?.total ?? 4,
        progress: patch.progress ?? previous?.progress ?? 0,
        error: patch.error,
        startedAt,
        updatedAt: Date.now(),
      }
      gmvMaxRepo.saveSyncJob(progress)
      emit?.(progress)
      return progress
    }
    const job = (async () => {
      publish({ phase: 'preparing', message: 'Checking connections and synchronization scope.', current: 0, total: 4, progress: 5 })
      try {
        publish({ phase: action === 'catalog' ? 'catalog' : 'delivery', message: action === 'catalog' ? 'Synchronizing products and creatives.' : 'Synchronizing accounts, campaigns, reports, products, and creatives.', current: 1, progress: 20 })
        const onProgress = (completed: number, total: number) => {
          if (!total) return
          publish({
            phase: action === 'catalog' ? 'catalog' : 'delivery',
            current: 1,
            progress: 20 + Math.floor((Math.min(completed, total) / total) * 48),
          })
        }
        if (action === 'catalog') await this.syncCatalogs({ recalculateSop: false, onProgress })
        else await this.syncAll({ recalculateSop: false, onProgress })
        publish({ phase: 'sop', message: 'Recalculating SOP gates, daily tasks, and Winner DNA.', current: 2, progress: 70 })
        await recalculateSop(true)
        publish({ phase: 'refresh', message: 'Refreshing the local SOP workspace.', current: 3, progress: 90 })
        const workspace = await sopWorkspace()
        publish({ status: 'completed', phase: 'complete', message: 'Synchronization and SOP recalculation completed.', current: 4, progress: 100 })
        return workspace
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        publish({ status: 'failed', phase: 'failed', message: 'Synchronization failed.', error: message })
        throw error
      }
    })()
    syncJobs.set(action, job)
    try {
      return await job
    } finally {
      syncJobs.delete(action)
    }
  },

  async getDashboard(input?: { startDate?: string; endDate?: string; includeCreativeMetrics?: boolean }) {
    ensureSchedulerStateLoaded(this.schedulerState)
    expireUnsupportedSessionRecommendations()
    const connections = gmvMaxRepo.listConnections()
    const campaigns = gmvMaxRepo.listCampaigns()
    const range = dashboardDateRange(input, 7)
    const campaignIds = campaigns.map((item) => item.id)
    const dailyMetrics = gmvMaxRepo.listMetricsRange(range.startDate, range.endDate, campaignIds)
    const profitData = profitDataSnapshot(range, campaignIds, {
      creativeMetrics: aggregatedCreativeMetricsForProfit(range, campaignIds),
      dailyMetrics,
    })
    const creativeMetrics = input?.includeCreativeMetrics === false ? [] : gmvMaxRepo.listCreativeMetricsRange(range.startDate, range.endDate, { campaignIds })
    const learningSnapshots = latestLearningSnapshots()
    const profitGuards = Object.fromEntries(campaigns.map((campaign) => [campaign.id, profitGuardFor(campaign, policyFor(campaign.id), profitData)]))
    const learningByCampaign = Object.fromEntries(learningSnapshots.map((item) => [item.campaignId, item]))
    const calibrations = strategyCalibrations()
    const creativeInsights = latestCreativeInsights()
    const recommendations = gmvMaxRepo.listRecentRecommendations(200)
    const recommendationCounts = gmvMaxRepo.recommendationStatusCounts()
    const pacing = pacingDiagnostics(campaigns)
    return {
      coverage: readAdCoverage(),
      connection: activeConnection(), connections, bindings: [...profitData.bindingsById.values()], campaigns,
      dailyMetrics,
      recommendations, recommendationSummary: { pending: recommendationCounts.pending || 0, executed: recommendationCounts.executed || 0, failed: recommendationCounts.failed || 0 }, policies: campaigns.map((campaign) => policyFor(campaign.id)), audits: gmvMaxRepo.listRecentAudits(200),
      storeCosts: profitData.storeCosts, productCosts: [],
      creativeMetrics, creativeAssets: [], realtimeSamples: [], pacingDiagnostics: pacing,
      ruleGroups: gmvMaxRepo.listRuleGroups(), ruleBindings: gmvMaxRepo.listRuleBindings(), listEntries: [],
      sessions: [], backtests: gmvMaxRepo.listRecentBacktestSummaries(5), notifications: gmvMaxRepo.listRecentNotifications(100),
      learningSnapshots,
      actionOutcomes: [],
      strategyCalibrations: calibrations,
      creativeInsights: [],
      creativeInsightSummary: {
        total: creativeInsights.length,
        winners: creativeInsights.filter((item) => item.state === 'winner').length,
        fatigued: creativeInsights.filter((item) => item.state === 'fatigued').length,
        waste: creativeInsights.filter((item) => item.state === 'waste').length,
      },
      productInsights: [],
      profitGuards,
      portfolioPlans: latestPortfolioPlans(),
      storeProfitSummaries: buildGmvMaxStoreProfitSummaries({
        campaigns,
        metrics: dailyMetrics,
        profitGuards,
        learning: learningByCampaign,
        storeCosts: profitData.storeCosts,
        startDate: range.startDate,
        endDate: range.endDate,
      }),
      catalog: catalogStatus(),
      notificationConfig: gmvMaxRepo.listNotificationConfigs()[0] || null,
      scheduler: { ...this.schedulerState },
    }
  },

  async getCampaignWorkspace(input: { campaignId: string; startDate?: string; endDate?: string }) {
    expireUnsupportedSessionRecommendations()
    const campaignId = text(input?.campaignId)
    const campaign = gmvMaxRepo.listCampaigns().find((item) => item.id === campaignId)
    if (!campaign) throw new Error('GMV MAX campaign does not exist.')
    const range = dashboardDateRange(input, 7)
    const profitData = profitDataSnapshot(range, [campaign.id])
    const policy = policyFor(campaign.id)
    const profitGuard = profitGuardFor(campaign, policy, profitData)
    const binding = profitData.bindingsById.get(campaign.bindingId) || null
    const learning = latestLearningSnapshots([campaign.id])[0] || null
    const pacing = pacingDiagnostics([campaign])[0] || null
    const creative = creativePage({ campaignId, startDate: range.startDate, endDate: range.endDate, page: 1, pageSize: 10, sortBy: 'grossRevenue', sortDirection: 'desc' })
    const products = productPage({ campaignId, startDate: range.startDate, endDate: range.endDate, page: 1, pageSize: 10, sortBy: 'grossRevenue', sortDirection: 'desc' })
    const productCosts = gmvMaxRepo.listProductCostsPage({ campaignId, page: 1, pageSize: 10, sortBy: 'productName', sortDirection: 'asc' })
    const actions = actionPage({ campaignId, startDate: range.startDate, endDate: range.endDate, page: 1, pageSize: 10, sortBy: 'createdAt', sortDirection: 'desc' })
    const creativeInsights = latestCreativeInsights([campaign.id])
    const recommendations = gmvMaxRepo.listRecommendations().filter((item) => item.campaignId === campaign.id)
    const creativeExperiment = buildGmvMaxCreativeExperiment({
      campaign,
      policy,
      profitGuard,
      insights: creativeInsights,
      assets: gmvMaxRepo.listCreativeAssetsForScope({ storeIds: [campaign.storeId], campaignIds: [campaign.id] }),
      recommendations,
      listEntries: gmvMaxRepo.listListEntriesForScope([campaign.storeId], [campaign.id]),
    })
    const creativeOutcomes = gmvMaxRepo.listActionOutcomes(campaign.id).filter((item) => item.actionType === 'creative').slice(0, 10)
    return {
      campaign,
      binding,
      policy,
      profitGuard,
      settlementBreakEven: cachedBreakEvenBook().forCampaign(campaign, weekShares(completedReportRange('UTC', 1).endDate, [campaign.id]).get(campaign.id) || []).roi,
      learning,
      pacing,
      dailyMetrics: (profitData.dailyMetricsByCampaign.get(campaign.id) || []).slice(-14),
      creative,
      products,
      productCosts,
      actions,
      creativeExperiment,
      creativeOutcomes,
    }
  },

  async getCampaignPage(input?: Parameters<typeof campaignDataPage>[0]) {
    return campaignDataPage(input)
  },

  async getCreativePage(input?: Parameters<typeof creativePage>[0]) {
    return creativePage(input)
  },

  async getProductPage(input?: Parameters<typeof productPage>[0]) {
    return productPage(input)
  },

  async getProductCostPage(input?: Parameters<typeof gmvMaxRepo.listProductCostsPage>[0]) {
    const result = gmvMaxRepo.listProductCostsPage(input)
    // 每行的毛利率（和 GMV MAX 成本页一样，店铺默认成本只认最新那条）；没填全就不给
    const latestStoreCost = new Map<string, GmvMaxStoreCost>()
    for (const item of gmvMaxRepo.listStoreCosts()) if (!latestStoreCost.has(item.storeId)) latestStoreCost.set(item.storeId, item)
    const items = result.items.map((item) => {
      const guard = calculateGmvMaxConfiguredProductProfitGuard({ product: item, storeCost: latestStoreCost.get(item.storeId), minRoi: '0', safetyMarginPercent: 0 })
      const marginRate = Number(guard.contributionMarginRate)
      return guard.complete && Number.isFinite(marginRate) ? { ...item, marginRate } : item
    })
    return { ...result, items }
  },

  async getListEntryPage(input?: Parameters<typeof gmvMaxRepo.listListEntriesPage>[0]) {
    return gmvMaxRepo.listListEntriesPage(input)
  },

  async getProductCost(input: { storeId: string; campaignId: string; productId: string }) {
    return gmvMaxRepo.resolveProductCost(text(input.storeId), text(input.campaignId), text(input.productId))
  },

  async getProductSpecs(input: { productId: string }) {
    return listProductSpecs(text(input?.productId))
  },

  async exportProductCosts(input?: { storeId?: string; campaignId?: string; search?: string }) {
    const page = gmvMaxRepo.listProductCostsPage({ ...input, page: 1, pageSize: 100, sortBy: 'productName', sortDirection: 'asc' })
    const items = [...page.items]
    let currentPage = 2
    while (items.length < page.total) {
      const next = gmvMaxRepo.listProductCostsPage({ ...input, page: currentPage, pageSize: 100, sortBy: 'productName', sortDirection: 'asc' })
      if (!next.items.length) break
      items.push(...next.items)
      currentPage += 1
    }
    const header = ['storeId', 'campaignId', 'productId', 'productName', 'imageUrl', 'categoryName', 'inventory', 'skuCount', 'catalogMinPrice', 'catalogMaxPrice', 'sellingPrice', 'variants', 'currency', 'catalogStatus', 'gmvMaxAdsStatus', 'catalogSyncedAt', 'purchaseCost', 'firstMileCost', 'lastMileCost', 'warehousingCost', 'platformCommissionRate', 'creatorCommissionRate', 'expectedReturnRate', 'returnLossRate']
    const escape = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`
    return [header.join(','), ...items.map((item) => header.map((key) => escape(key === 'variants' ? JSON.stringify(item.variants || []) : (item as any)[key])).join(','))].join('\r\n')
  },

  async importProductCosts(input: { csv: string; storeId?: string; campaignId?: string }) {
    const csv = String(input?.csv || '')
    if (!csv.trim()) throw new Error('GMV MAX product cost import is empty.')
    if (Buffer.byteLength(csv, 'utf8') > 10 * 1024 * 1024) throw new Error('GMV MAX product cost import exceeds 10 MB.')
    const workbook = XLSX.read(csv, { type: 'string' })
    const sheetName = workbook.SheetNames[0]
    if (!sheetName) throw new Error('GMV MAX product cost import does not contain a worksheet.')
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheetName], { defval: '', raw: false })
    if (!rows.length) throw new Error('GMV MAX product cost import does not contain data rows.')
    if (rows.length > 10_000) throw new Error('GMV MAX product cost import exceeds 10000 rows.')

    const campaigns = gmvMaxRepo.listCampaigns()
    const bindings = gmvMaxRepo.listBindings()
    const existingCosts = gmvMaxRepo.listProductCosts()
    const existingById = new Map(existingCosts.map((item) => [item.id, item]))
    const existingByScope = new Map(existingCosts.map((item) => [`${item.storeId}:${item.campaignId || 'store'}:${item.productId}`, item]))
    const now = Date.now()
    const items = rows.map((row, index): GmvMaxProductCost => {
      const rowNumber = index + 2
      const storeId = text(row.storeId) || text(input.storeId === 'all' ? '' : input.storeId)
      const campaignId = text(row.campaignId) || text(input.campaignId === 'all' ? '' : input.campaignId) || undefined
      const productId = text(row.productId)
      if (!storeId || !productId) throw new Error(`GMV MAX product cost row ${rowNumber} requires storeId and productId.`)
      const scope = resolveGmvMaxProductCostScope({ storeId, campaignId, campaigns, bindings })
      if (scope.error || !scope.binding) throw new Error(`GMV MAX product cost row ${rowNumber} is invalid: ${scope.error || 'scope is invalid.'}`)
      const cost: GmvMaxCostInput = {
        purchaseCost: text(row.purchaseCost),
        firstMileCost: text(row.firstMileCost),
        lastMileCost: text(row.lastMileCost),
        warehousingCost: text(row.warehousingCost),
        platformCommissionRate: text(row.platformCommissionRate),
        creatorCommissionRate: text(row.creatorCommissionRate),
        expectedReturnRate: text(row.expectedReturnRate),
        returnLossRate: text(row.returnLossRate),
      }
      const requestedId = text(row.id)
      const current = (requestedId ? existingById.get(requestedId) : undefined) || existingByScope.get(`${storeId}:${campaignId || 'store'}:${productId}`)
      let variants = current?.variants || []
      if (text(row.variants)) {
        let parsed: unknown
        try { parsed = JSON.parse(text(row.variants)) } catch { throw new Error(`GMV MAX product cost row ${rowNumber} contains invalid variants JSON.`) }
        if (!Array.isArray(parsed)) throw new Error(`GMV MAX product cost row ${rowNumber} variants must be a JSON array.`)
        variants = parsed.map((value, variantIndex) => {
          const variant = value && typeof value === 'object' ? value as Record<string, unknown> : {}
          const name = text(variant.name)
          const variantError = !name
            ? 'name is required.'
            : validateGmvMaxProductSellingPrice(variant.sellingPrice) || validateGmvMaxOptionalCostInput(variant as GmvMaxCostInput)
          if (variantError) throw new Error(`GMV MAX product cost row ${rowNumber} SKU ${variantIndex + 1} is invalid: ${variantError}`)
          return {
            id: text(variant.id) || hash(storeId, productId, name, variantIndex),
            name,
            skuId: text(variant.skuId) || undefined,
            sellerSku: text(variant.sellerSku) || undefined,
            sellingPrice: text(variant.sellingPrice),
            currency: text(variant.currency) || undefined,
            inventory: text(variant.inventory) || undefined,
            purchaseCost: text(variant.purchaseCost),
            firstMileCost: text(variant.firstMileCost),
            lastMileCost: text(variant.lastMileCost),
            warehousingCost: text(variant.warehousingCost),
            platformCommissionRate: text(variant.platformCommissionRate),
            creatorCommissionRate: text(variant.creatorCommissionRate),
            expectedReturnRate: text(variant.expectedReturnRate),
            returnLossRate: text(variant.returnLossRate),
          }
        })
      }
      const catalogMinPrice = text(row.catalogMinPrice) || current?.catalogMinPrice
      const catalogMaxPrice = text(row.catalogMaxPrice) || current?.catalogMaxPrice
      const skuCount = Number(row.skuCount) > 0 ? Math.trunc(Number(row.skuCount)) : current?.skuCount
      const hasMultipleSkus = Number(skuCount || 0) > 1
        || Boolean(catalogMinPrice && catalogMaxPrice && catalogMinPrice !== catalogMaxPrice)
      const costError = variants.length ? validateGmvMaxOptionalCostInput(cost) : validateGmvMaxCostInput(cost)
      const priceError = variants.length ? null : validateGmvMaxProductSellingPrice(row.sellingPrice)
      const validationError = costError || priceError
      if (validationError) throw new Error(`GMV MAX product cost row ${rowNumber} is invalid: ${validationError}`)
      if (hasMultipleSkus && !variants.length) throw new Error(`GMV MAX product cost row ${rowNumber} requires SKU-level discounted selling prices.`)
      const scopeChanged = current && (current.storeId !== storeId || current.productId !== productId || current.campaignId !== campaignId)
      return {
        ...cost,
        id: !scopeChanged && requestedId ? requestedId : hash(storeId, campaignId || 'store', productId),
        storeId,
        campaignId,
        productId,
        productName: text(row.productName) || current?.productName,
        imageUrl: text(row.imageUrl) || current?.imageUrl,
        categoryName: text(row.categoryName) || current?.categoryName,
        inventory: numberText(row.inventory, '') || current?.inventory,
        skuCount,
        catalogMinPrice,
        catalogMaxPrice,
        sellingPrice: text(row.sellingPrice),
        variants,
        currency: text(row.currency) || scope.binding.currency,
        catalogStatus: text(row.catalogStatus) || current?.catalogStatus,
        gmvMaxAdsStatus: text(row.gmvMaxAdsStatus) || current?.gmvMaxAdsStatus,
        catalogSyncedAt: Number(row.catalogSyncedAt) || current?.catalogSyncedAt,
        updatedAt: now + index,
      }
    })
    const duplicateKeys = new Set<string>()
    for (const item of items) {
      const key = `${item.storeId}:${item.campaignId || 'store'}:${item.productId}`
      if (duplicateKeys.has(key)) throw new Error(`GMV MAX product cost import contains a duplicate scope for product ${item.productId}.`)
      duplicateKeys.add(key)
    }
    gmvMaxRepo.saveProductCosts(items)
    return { imported: items.length }
  },

  /** 别处改了进价，跟着改这里存的那份（只动进价，见 money/costSync.ts） */
  async syncPurchaseCosts(items: Array<Pick<GmvMaxProductCost, 'id' | 'purchaseCost' | 'variants' | 'updatedAt'>>) {
    const next = new Map((items || []).map((item) => [item.id, item]))
    const rows = gmvMaxRepo.listProductCosts().filter((item) => next.has(item.id) && !item.campaignId)
    gmvMaxRepo.saveProductCosts(rows.map((item) => ({ ...item, ...next.get(item.id)! })))
    return { updated: rows.length }
  },

  async getActionPage(input?: Parameters<typeof actionPage>[0]) {
    expireUnsupportedSessionRecommendations()
    return actionPage(input)
  },

  async getOutcomePage(input?: Parameters<typeof outcomePage>[0]) {
    return outcomePage(input)
  },

  /** V2: one diagnosis per campaign, the daily checklist and the account summary. */
  async getV2Workspace(input?: { storeId?: string; now?: number }) {
    const campaigns = gmvMaxRepo.listCampaigns().filter((campaign) => !input?.storeId || input.storeId === 'all' || campaign.storeId === input.storeId)
    const now = input?.now || Date.now()
    const range = { startDate: new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10), endDate: new Date(now).toISOString().slice(0, 10) }
    const ids = campaigns.map((campaign) => campaign.id)
    // Pre-aggregated creative metrics, as on the campaign page: the raw 30-day rows took seconds to load.
    const data = campaigns.length ? profitDataSnapshot(range, ids, { creativeMetrics: aggregatedCreativeMetricsForProfit(range, ids) }) : undefined
    const book = campaigns.length ? cachedBreakEvenBook() : undefined
    const shares = campaigns.length ? weekShares(completedReportRange('UTC', 1, now).endDate, ids) : undefined
    return buildV2Workspace({
      settledMarginFor: (campaign) => {
        const line = book?.forCampaign(campaign, shares?.get(campaign.id) || []).roi
        return line ? 1 / line : null
      },
      storeId: input?.storeId,
      now,
      productMarginFor: (campaign) => {
        if (!data) return null
        try {
          const guard = profitGuardFor(campaign, policyFor(campaign.id), data)
          const margin = Number(guard.contributionMarginRate) / (guard.adFactor || 1)
          return guard.complete && Number.isFinite(margin) && margin > 0 && margin < 1 ? margin : null
        } catch {
          return null
        }
      },
    })
  },

  async saveV2Settings(input: Parameters<typeof saveV2Settings>[0]) {
    return saveV2Settings(input)
  },

  async recordV2Change(input: Parameters<typeof recordV2Change>[0]) {
    return recordV2Change(input)
  },

  async undoV2Change(input: { id: string }) {
    return undoV2Change(String(input?.id || ''))
  },

  async getCommandCenter() {
    expireUnsupportedSessionRecommendations()
    const workspace = await this.getSopWorkspace()
    return buildGmvMaxCommandCenter({
      workspace,
      recommendations: gmvMaxRepo.listRecommendations(),
      outcomes: gmvMaxRepo.listActionOutcomes(),
      campaigns: gmvMaxRepo.listCampaigns(),
      bindings: gmvMaxRepo.listBindings(),
    })
  },

  async getAuditPage(input?: Parameters<typeof auditPage>[0]) {
    return auditPage(input)
  },

  async syncAll(options?: { recalculateSop?: boolean; onProgress?: (completed: number, total: number) => void }) {
    const connections = gmvMaxRepo.listConnections().filter((item) => item.state === 'connected')
    if (!connections.length && gmvMaxRepo.listConnections().some((item) => item.state === 'expired')) throw new Error('GMV_MAX_AUTH_EXPIRED')
    if (!connections.length) throw new Error('Connect TikTok for Business before syncing.')
    let successfulScopes = 0
    let successfulConnections = 0
    let firstError: unknown
    const discoveredBindings: GmvMaxAccountBinding[] = []
    for (const connection of connections) {
      try {
        const refreshedConnection = await refreshConnectionDiscovery(connection)
        discoveredBindings.push(...await syncBindings(refreshedConnection))
        successfulConnections += 1
      } catch (error) {
        firstError ||= error
        await recordConnectionFailure(connection.id, error)
      }
    }
    const bindings = selectUniqueGmvMaxActiveBindings(discoveredBindings, true)
    if (!bindings.length && successfulConnections) successfulScopes = 1
    const synchronizedCatalogScopes = new Set<string>()
    let completedScopes = 0
    for (const binding of bindings) {
      try {
        const campaigns = await syncCampaignsForBinding(binding)
        await syncMetricsForBinding(binding, campaigns)
        const catalogScope = `${binding.advertiserId}:${binding.storeId}`
        if (!synchronizedCatalogScopes.has(catalogScope)) {
          await syncProductsForBinding(binding)
          await syncCreativeAssetsForBinding(binding)
          synchronizedCatalogScopes.add(catalogScope)
        }
        await syncCreativeMetricsForBinding(binding, campaigns)
        await syncSessionsForBinding(binding, campaigns)
        successfulScopes += 1
      } catch (error) {
        firstError ||= error
        compatibilityAudit(binding, 'full_sync', error)
      } finally {
        completedScopes += 1
        options?.onProgress?.(completedScopes, bindings.length)
      }
    }
    invalidateAdCoverage()
    if (!successfulScopes && firstError) throw firstError
    await this.settlePendingActions()
    const analyzedAt = Date.now()
    const campaigns = gmvMaxRepo.listCampaigns()
    const activeBindings = gmvMaxRepo.listBindings().filter((item) => item.active)
    const range = completedReportRangeForBindings(activeBindings, 30, analyzedAt)
    const profitData = profitDataSnapshot(range, campaigns.map((item) => item.id))
    measureLearningOutcomes(analyzedAt, campaigns, profitData)
    const learning = analyzeGrowth(campaigns, analyzedAt, profitData)
    analyzeAdvancedIntelligence(campaigns, learning, analyzedAt, profitData)
    if (options?.recalculateSop !== false) await recalculateSop(true)
    return await this.getDashboard()
  },

  async syncAccountsAndStores() {
    const connections = gmvMaxRepo.listConnections().filter((item) => item.state === 'connected')
    if (!connections.length && gmvMaxRepo.listConnections().some((item) => item.state === 'expired')) throw new Error('GMV_MAX_AUTH_EXPIRED')
    if (!connections.length) throw new Error('Connect TikTok for Business before syncing.')
    let successfulConnections = 0
    let firstError: unknown
    for (const connection of connections) {
      try {
        await syncBindings(await refreshConnectionDiscovery(connection))
        successfulConnections += 1
      } catch (error) {
        firstError ||= error
        await recordConnectionFailure(connection.id, error)
      }
    }
    if (!successfulConnections && firstError) throw firstError
    return gmvMaxRepo.listBindings()
  },

  async syncCampaigns() {
    const bindings = gmvMaxRepo.listBindings().filter((item) => item.active)
    let synchronizedBindings = 0
    let firstError: unknown
    for (const binding of bindings) {
      try {
        await syncCampaignsForBinding(binding)
        synchronizedBindings += 1
      } catch (error) {
        firstError ||= error
        compatibilityAudit(binding, 'campaign_sync', error)
      }
    }
    if (!synchronizedBindings && firstError) throw firstError
    return gmvMaxRepo.listCampaigns()
  },

  async syncCatalogs(options?: { recalculateSop?: boolean; onProgress?: (completed: number, total: number) => void }) {
    const connectedIds = new Set(gmvMaxRepo.listConnections().filter((item) => item.state === 'connected').map((item) => item.id))
    const bindings = selectUniqueGmvMaxActiveBindings(gmvMaxRepo.listBindings().filter((item) => connectedIds.has(item.connectionId)), false)
    if (!bindings.length) throw new Error('Sync TikTok accounts and stores before syncing catalogs.')
    let synchronizedBindings = 0
    let firstError: unknown
    for (const [index, binding] of bindings.entries()) {
      try {
        await syncProductsForBinding(binding)
        await syncCreativeAssetsForBinding(binding)
        synchronizedBindings += 1
      } catch (error) {
        firstError ||= error
        compatibilityAudit(binding, 'catalog_sync', error)
      } finally {
        options?.onProgress?.(index + 1, bindings.length)
      }
    }
    if (!synchronizedBindings && firstError) throw firstError
    if (options?.recalculateSop !== false) await recalculateSop(true)
    return { ...catalogStatus(), synchronizedBindings, failedBindings: bindings.length - synchronizedBindings }
  },

  async getReport(campaignId: string) {
    if (!gmvMaxRepo.listCampaigns().some((item) => item.id === campaignId)) {
      throw new Error('GMV MAX campaign does not exist.')
    }
    return gmvMaxRepo.listMetrics(campaignId)
  },

  async syncRealtime() {
    const campaigns = gmvMaxRepo.listCampaigns()
    let synchronizedBindings = 0
    let firstError: unknown
    for (const binding of gmvMaxRepo.listBindings().filter((item) => item.active)) {
      try {
        await syncMetricsForBinding(binding, campaigns.filter((campaign) => campaign.bindingId === binding.id), true)
        synchronizedBindings += 1
      } catch (error) {
        firstError ||= error
        compatibilityAudit(binding, 'realtime_sync', error)
      }
    }
    if (!synchronizedBindings && firstError) throw firstError
    const compacted = compactExpiredRealtimeSamples()
    if (compacted.samplesRemoved > 0) {
      console.info('[GMV MAX] compacted expired realtime samples', compacted)
    }
    await this.settlePendingActions()
    return await this.runRealtimeProtection()
  },

  /** 发出去还没核对上的：先拿本地同步的素材状态对，剩下的再去 TikTok 读一次。只读，不会改投放 */
  async settlePendingActions(now = Date.now()) {
    const settled = this.reconcileCreativeActions(now)
    await this.verifyPendingActions(now).catch((error) => console.warn('[GMV MAX] 核对上次改动失败', error instanceof Error ? error.message : error))
    return settled
  },

  reconcileCreativeActions(now = Date.now()) {
    let settled = 0
    let audits: GmvMaxAuditRecord[] | undefined
    const locks = new Map(gmvMaxRepo.listActionLocks().filter((item) => item.actionType === 'creative').map((item) => [item.idempotencyKey, item]))
    const campaigns = new Map(gmvMaxRepo.listCampaigns().map((item) => [item.id, item]))
    for (const item of gmvMaxRepo.listRecommendations().filter(needsCreativeCheck)) {
      // 失败的没有执行时间，更新时间又会被后来的核对改掉：按操作记录里真正发出去的时间算
      const audit = (audits ??= gmvMaxRepo.listAudits()).find((entry) => entry.recommendationId === item.id)
      const writtenAt = item.executedAt || audit?.createdAt || item.updatedAt
      const products = Array.isArray(item.actionPayload?.spuIds) ? item.actionPayload.spuIds.map((value) => text(value)).filter(Boolean) : []
      const rows = gmvMaxRepo.listCreativeStatusRows(item.campaignId, creativeIdsOf(item.actionPayload), products, shiftDate(isoDate(writtenAt), -30))
      const campaign = campaigns.get(item.campaignId)
      const state = creativeActionState(item, writtenAt, rows, {
        now, campaignOff: /DISABLE|DELETE/i.test(campaign?.operationStatus || ''),
        campaignDays: gmvMaxRepo.listMetricsRange(isoDate(writtenAt), isoDate(now), [item.campaignId]).filter((day) => Number(day.cost) > 0).map((day) => day.statDate),
      })
      if (state === 'unknown') continue
      if (state === 'missed') {
        const message = text(item.actionPayload?.operation).toUpperCase() === 'REMOVE' ? '停止发出去了，但这条素材之后还在花钱，没停掉' : '恢复发出去了，但这条素材还在排除名单里，没恢复'
        // 已经写着原因的失败（TikTok 拒绝之类）不改
        if (item.status === 'failed' && item.lastError && !/Platform verification|stabilize/i.test(item.lastError)) continue
        // 已经核对清楚是没成，不再挡同计划的新建议
        gmvMaxRepo.saveRecommendation({ ...item, status: 'failed', platformStateVerified: true, retryAllowed: true, lastError: message, executedAt: writtenAt, updatedAt: now })
        if (audit) gmvMaxRepo.saveAudit({ ...audit, status: 'failed', error: message, completedAt: now })
        if (locks.has(item.idempotencyKey)) gmvMaxRepo.removeActionLock(item.campaignId, 'creative')
        continue
      }
      gmvMaxRepo.saveRecommendation({ ...item, status: 'executed', platformStateVerified: true, retryAllowed: false, lastError: undefined, executedAt: writtenAt, updatedAt: now })
      // 操作记录一起改成成功，不然那边还写着失败 / 进行中
      if (audit) gmvMaxRepo.saveAudit({ ...audit, status: 'succeeded', responseSummary: { ...(audit.responseSummary || {}), recoveredByVerification: true, ...(state === 'idle' ? { verifiedBy: 'no_spend' } : {}) }, error: undefined, completedAt: now })
      startSopInterventionObservation(item.id, writtenAt)
      if (locks.has(item.idempotencyKey)) gmvMaxRepo.removeActionLock(item.campaignId, 'creative')
      settled += 1
    }
    return settled
  },

  async runRealtimeProtection(now = Date.now()) {
    const existing = new Set(gmvMaxRepo.listRecommendations().map((item) => item.id))
    const created: GmvMaxRecommendation[] = []
    const profitData = profitDataSnapshot()
    const bindings = new Map(gmvMaxRepo.listBindings().map((item) => [item.id, item]))
    const diagnostics = new Map(pacingDiagnostics(gmvMaxRepo.listCampaigns(), now).map((item) => [item.campaignId, item]))
    for (const campaign of gmvMaxRepo.listCampaigns()) {
      const policy = policyFor(campaign.id)
      const binding = bindings.get(campaign.bindingId)
      if (!binding) continue
      const lastExecuted = latestExecutedAt(campaign.id)
      if (lastExecuted && now - lastExecuted < policy.cooldownHours * 60 * 60 * 1000) continue
      const profitGuard = profitGuardFor(campaign, policy, profitData)
      const recommendation = evaluateGmvMaxRealtimeGuard({
        campaign,
        policy,
        samples: gmvMaxRepo.listRealtimeSamples(campaign.id),
        pacing: diagnostics.get(campaign.id),
        profitGuard,
        now,
      })
      if (!recommendation || existing.has(recommendation.id) || hasPendingChange(campaign.id)) continue
      if (recommendation.actionType === 'budget'
        && dailyBudgetChangePercent(binding, campaign.id, now) + 10 > policy.dailyBudgetChangeLimitPercent) continue
      const enriched = enrichRecommendationBusinessImpact(recommendation, profitGuard)
      gmvMaxRepo.saveRecommendation(enriched)
      created.push(enriched)
      if (enriched.autoExecutable && !this.schedulerState.emergencyStopped) await executeRecommendation(enriched)
    }
    return created
  },

  async verifyPendingActions(now = Date.now()) {
    for (const lock of gmvMaxRepo.listActionLocks().filter((item) => item.expiresAt <= now)) {
      const recommendation = gmvMaxRepo.listRecommendations().find((item) => item.idempotencyKey === lock.idempotencyKey)
      const campaign = gmvMaxRepo.listCampaigns().find((item) => item.id === lock.campaignId)
      const binding = campaign && writableBinding(campaign.bindingId)
      if (!recommendation || !campaign || !binding) { gmvMaxRepo.removeActionLock(lock.campaignId, lock.actionType); continue }
      if (recommendation.platformStateVerified || recommendation.status === 'rejected') {
        gmvMaxRepo.removeActionLock(lock.campaignId, lock.actionType)
        continue
      }
      if (['rejected', 'executed'].includes(recommendation.status) && lock.actionType !== 'creative' && lock.actionType !== 'session') {
        gmvMaxRepo.removeActionLock(lock.campaignId, lock.actionType)
        continue
      }
      try {
        if (lock.actionType === 'budget' || lock.actionType === 'roi' || lock.actionType === 'status') {
          const detail = await gmvMaxMcpClient.call(binding.connectionId, 'campaign_gmv_max_info_get', {
            advertiser_id: binding.advertiserId,
            campaign_id: campaign.id,
          })
          const actual = parseGmvMaxRemoteCampaignState(detail.data)
          const proposedMatches = matchesGmvMaxRemoteCampaignState({
            actionType: lock.actionType,
            actual,
            expectedBudget: recommendation.proposedBudget,
            expectedRoasBid: recommendation.proposedRoasBid,
            expectedOperationStatus: text(recommendation.actionPayload?.operationStatus),
            phase: 'after',
          })
          const originalMatches = matchesGmvMaxRemoteCampaignState({
            actionType: lock.actionType,
            actual,
            expectedBudget: recommendation.currentBudget,
            expectedRoasBid: recommendation.currentRoasBid,
            expectedOperationStatus: text(recommendation.rollbackPayload?.operationStatus, campaign.operationStatus),
            phase: 'before',
          })
          const audit = gmvMaxRepo.listAudits().find((item) => item.recommendationId === recommendation.id)
          if (proposedMatches) {
            const completedAt = Date.now()
            gmvMaxRepo.saveRecommendation({ ...recommendation, status: 'executed', writeAttempted: true, platformStateVerified: true, retryAllowed: false, remoteRequestId: recommendation.remoteRequestId || audit?.remoteRequestId, executedAt: completedAt, updatedAt: completedAt, lastError: undefined })
            gmvMaxRepo.saveCampaign({
              ...campaign,
              budget: actual.budget || campaign.budget,
              roasBid: actual.roasBid || campaign.roasBid,
              operationStatus: actual.operationStatus || campaign.operationStatus,
              raw: unwrap(detail.data),
              lastSyncedAt: completedAt,
            })
            if (audit) gmvMaxRepo.saveAudit({ ...audit, status: 'succeeded', afterSnapshot: unwrap(detail.data), responseSummary: { recoveredByVerification: true }, error: undefined, completedAt })
            startSopInterventionObservation(recommendation.id, completedAt)
            gmvMaxRepo.removeActionLock(lock.campaignId, lock.actionType)
            continue
          }
          if (originalMatches) {
            const message = recommendation.lastError || 'TikTok remote state remained unchanged after the write attempt.'
            gmvMaxRepo.saveRecommendation({ ...recommendation, status: 'failed', lastError: message, updatedAt: Date.now() })
            if (audit) gmvMaxRepo.saveAudit({ ...audit, status: 'failed', afterSnapshot: unwrap(detail.data), responseSummary: { remoteStateUnchanged: true }, error: message, completedAt: Date.now() })
            gmvMaxRepo.removeActionLock(lock.campaignId, lock.actionType)
            continue
          }
          gmvMaxRepo.saveRecommendation({ ...recommendation, status: 'failed', lastError: 'TikTok remote state diverged during action verification.', updatedAt: Date.now() })
          gmvMaxRepo.saveActionLock({ ...lock, expiresAt: now + 30 * 60_000, updatedAt: now })
          compatibilityAudit(binding, 'campaign_action_verification', new Error('TikTok remote state diverged during action verification.'))
          continue
        }
        const audit = gmvMaxRepo.listAudits().find((item) => item.recommendationId === recommendation.id)
        if (lock.actionType === 'creative') {
          const targets = creativeTargetsForAction(campaign, recommendation.actionPayload)
          const fallbackRange = completedReportRange(binding.timezone, 2, now)
          const currentLocalDate = zonedDateParts(binding.timezone, now).date
          const rows: Record<string, any>[] = []
          for (let page = 1; page <= 10; page += 1) {
            const report = await gmvMaxMcpClient.call(binding.connectionId, 'gmv_max_report_get', buildGmvMaxCreativeVerificationRequest({
              advertiserId: binding.advertiserId,
              storeId: binding.storeId,
              campaign,
              targets,
              startDate: fallbackRange.endDate,
              endDate: currentLocalDate,
              page,
            }))
            const list = findArray(report.data, ['list', 'rows', 'report_list'])
            rows.push(...list)
            if (!hasNextGmvMaxPage(report.data, page, 1000, list.length)) break
          }
          const verification = verifyGmvMaxCreativeDelivery({ campaign, targets, rows, storeId: binding.storeId, now })
          if (verification.state === 'confirmed') {
            const verifiedAt = Date.now()
            gmvMaxRepo.saveRecommendation({ ...recommendation, platformStateVerified: true, retryAllowed: false, updatedAt: verifiedAt })
            if (audit) gmvMaxRepo.saveAudit({ ...audit, status: 'succeeded', responseSummary: { ...(audit.responseSummary || {}), deliveryVerification: verification }, error: undefined, completedAt: Date.now() })
            startSopInterventionObservation(recommendation.id, verifiedAt)
            gmvMaxRepo.removeActionLock(lock.campaignId, lock.actionType)
            continue
          }
          // 刚停完那会儿 TikTok 的报表还是旧状态，两小时内都再等等
          if (now - (recommendation.executedAt || recommendation.createdAt) < 2 * 60 * 60_000) {
            gmvMaxRepo.saveActionLock({ ...lock, expiresAt: now + 10 * 60_000, updatedAt: now })
            if (audit) gmvMaxRepo.saveAudit({ ...audit, responseSummary: { ...(audit.responseSummary || {}), deliveryVerification: verification } })
            continue
          }
          if (verification.state === 'pending' && recommendation.status === 'executed') {
            // 报表里还查不到这条素材：不算失败，等下次同步再对
            gmvMaxRepo.removeActionLock(lock.campaignId, lock.actionType)
            continue
          }
          const message = verification.state === 'pending' ? 'TikTok creative delivery status did not stabilize within two hours.' : verification.reason
          gmvMaxRepo.saveRecommendation({ ...recommendation, status: 'failed', retryAllowed: true, lastError: message, updatedAt: now })
          if (audit) gmvMaxRepo.saveAudit({ ...audit, status: 'failed', responseSummary: { ...(audit.responseSummary || {}), deliveryVerification: verification }, error: message, completedAt: now })
          gmvMaxRepo.removeActionLock(lock.campaignId, lock.actionType)
          continue
        }
        if (lock.actionType === 'session') {
          const result = await gmvMaxMcpClient.call(binding.connectionId, 'campaign_gmv_max_session_list_get', { advertiser_id: binding.advertiserId, campaign_id: campaign.id })
          const rows = findArray(result.data, ['list', 'sessions', 'session_list'])
          const syncedAt = Date.now()
          const sessions = sessionSnapshotsFromRows(campaign.id, rows, syncedAt)
          for (const session of sessions) gmvMaxRepo.saveSession(session)
          const operation = text(recommendation.actionPayload?.operation, 'create').toLowerCase()
          const sessionId = matchingSessionId(rows, recommendation.actionPayload)
          const verification = verifyGmvMaxSessionState({ operation, sessionId, expectedBudget: text(recommendation.actionPayload?.budget), sessions })
          if (sessionId && !text(recommendation.actionPayload?.sessionId)) {
            recommendation.actionPayload = { ...recommendation.actionPayload, sessionId }
            if (operation === 'create') recommendation.rollbackPayload = { operation: 'delete', sessionId }
            gmvMaxRepo.saveRecommendation({ ...recommendation, updatedAt: syncedAt })
          }
          if (verification.state === 'confirmed') {
            gmvMaxRepo.saveRecommendation({ ...recommendation, platformStateVerified: true, retryAllowed: false, updatedAt: syncedAt })
            if (audit) gmvMaxRepo.saveAudit({ ...audit, status: 'succeeded', responseSummary: { ...(audit.responseSummary || {}), sessionVerification: verification, sessionId }, error: undefined, completedAt: syncedAt })
            startSopInterventionObservation(recommendation.id, syncedAt)
            gmvMaxRepo.removeActionLock(lock.campaignId, lock.actionType)
            continue
          }
          if (!sessionId && isGmvMaxSessionInputRejection(recommendation.lastError)) {
            const message = recommendation.lastError || verification.reason
            gmvMaxRepo.saveRecommendation({ ...recommendation, status: 'failed', platformStateVerified: true, retryAllowed: true, lastError: message, updatedAt: now })
            if (audit) gmvMaxRepo.saveAudit({ ...audit, status: 'failed', responseSummary: { ...(audit.responseSummary || {}), sessionVerification: verification, rejectedWithoutMutation: true }, error: message, completedAt: now })
            gmvMaxRepo.removeActionLock(lock.campaignId, lock.actionType)
            continue
          }
          if (verification.state === 'pending' && now - recommendation.createdAt < 60 * 60_000) {
            gmvMaxRepo.saveActionLock({ ...lock, expiresAt: now + 10 * 60_000, updatedAt: now })
            continue
          }
          gmvMaxRepo.saveRecommendation({ ...recommendation, status: 'failed', retryAllowed: true, lastError: verification.reason, updatedAt: now })
          if (audit) gmvMaxRepo.saveAudit({ ...audit, status: 'failed', responseSummary: { ...(audit.responseSummary || {}), sessionVerification: verification, sessionId }, error: verification.reason, completedAt: now })
          gmvMaxRepo.removeActionLock(lock.campaignId, lock.actionType)
          continue
        }
        gmvMaxRepo.removeActionLock(lock.campaignId, lock.actionType)
      } catch (error) {
        compatibilityAudit(binding, `${lock.actionType}_action_verification`, error)
        if (shouldReleaseGmvMaxActionLock(lock.actionType, recommendation, now)) {
          releaseStaleActionLock(lock.actionType, recommendation, lock.campaignId, now)
        }
      }
    }
  },

  async runOptimization(now = Date.now(), force = false, campaignId?: string, scope: 'all' | 'creative' = 'all', suggestOnly = false) {
    const campaigns = gmvMaxRepo.listCampaigns()
    if (campaignId && !campaigns.some((item) => item.id === campaignId)) throw new Error('GMV MAX campaign does not exist.')
    const scopedBindingIds = campaignId
      ? new Set(campaigns.filter((item) => item.id === campaignId).map((item) => item.bindingId))
      : undefined
    const activeBindings = gmvMaxRepo.listBindings().filter((item) => item.active && (!scopedBindingIds || scopedBindingIds.has(item.id)))
    const bindings = force ? activeBindings : activeBindings.filter((item) => evaluationDue(item, now))
    if (!bindings.length) return []
    const bindingIds = new Set(bindings.map((item) => item.id))
    const dueCampaigns = campaigns.filter((item) => bindingIds.has(item.bindingId) && (!campaignId || item.id === campaignId))
    const range = completedReportRangeForBindings(bindings, 30, now)
    const profitData = profitDataSnapshot(range, dueCampaigns.map((item) => item.id))
    measureLearningOutcomes(now, dueCampaigns, profitData)
    const learning = analyzeGrowth(dueCampaigns, now, profitData)
    const advanced = analyzeAdvancedIntelligence(dueCampaigns, learning, now, profitData)
    const policies = gmvMaxRepo.listPolicies()
    const calibrations = strategyCalibrations(now)
    const existing = new Set(gmvMaxRepo.listRecommendations().map((item) => item.id))
    const created: GmvMaxRecommendation[] = []
    // 给店长出建议时，把「今天要处理」的诊断也变成可执行的建议（目标 ROI、加预算、停计划）
    const diagnoses = suggestOnly && scope === 'all'
      ? new Map((await this.getV2Workspace({ now })).diagnoses.map((item) => [item.campaignId, item]))
      : undefined
    const book = diagnoses ? loadBreakEvenBook({ today: zonedDateParts(bindings[0]!.timezone, now).date, productCosts: gmvMaxRepo.listProductCosts(), storeCosts: gmvMaxRepo.listStoreCosts() }) : undefined
    const history = suggestOnly ? gmvMaxRepo.listRecommendations() : []
    const manualChanges = suggestOnly ? listV2Changes() : []
    let successfulBindings = 0
    let firstError: unknown
    for (const binding of bindings) {
      const localDate = zonedDateParts(binding.timezone, now).date
      const runId = hash(binding.id, localDate)
      gmvMaxRepo.saveOptimizationRun({ id: runId, bindingId: binding.id, localDate, status: 'started', createdAt: now })
      try {
        for (const campaign of dueCampaigns.filter((item) => item.bindingId === binding.id)) {
          // 每算完一个计划让一下：排队的页面读取、批准不用等全部算完
          if (suggestOnly) await new Promise((resolve) => setImmediate(resolve))
          const policy = { ...defaultGmvMaxPolicy(campaign.id), ...policies.find((item) => item.campaignId === campaign.id) }
          const profitGuard = profitGuardFor(campaign, policy, profitData)
          const lifecycle = analyzeGmvMaxLifecycle({
            campaign,
            policy,
            metrics: profitData.dailyMetricsByCampaign.get(campaign.id) || [],
            creativeMetrics: profitData.creativeMetricsByCampaign.get(campaign.id) || [],
            profitGuard,
            previous: latestLearningSnapshots().find((item) => item.campaignId === campaign.id),
            actionOutcomes: gmvMaxRepo.listActionOutcomes(campaign.id),
            now,
          })
          gmvMaxRepo.saveLearningSnapshot(lifecycle)
          if (!profitGuard.complete) {
            const alertId = hash(campaign.id, 'profit_guard', localDate)
            if (!gmvMaxRepo.hasAudit(alertId)) {
              gmvMaxRepo.saveAudit({
                id: alertId, connectionId: binding.connectionId, bindingId: binding.id, campaignId: campaign.id,
                action: 'profit_guard', status: 'failed', requestSummary: { effectiveRoiFloor: profitGuard.effectiveRoiFloor },
                error: profitGuard.reason || 'Profit guard is incomplete.', createdAt: now, completedAt: now,
              })
              if (!suggestOnly) void sendGmvMaxNotification('profit_guard', `GMV MAX profit automation is blocked for ${campaign.name}: ${profitGuard.reason || 'cost data is incomplete'}`)
            }
          }
          const pendingChange = hasPendingChange(campaign.id, now)
          const fromRules = evaluateGmvMaxCampaign({
            campaign,
            policy,
            metrics: profitData.dailyMetricsByCampaign.get(campaign.id) || [],
            expectedEndDate: completedReportRange(binding.timezone, 1, now).endDate,
            lastExecutedAt: latestExecutedAt(campaign.id),
            pendingChange,
            dailyBudgetChangePercent: dailyBudgetChangePercent(binding, campaign.id, now),
            now,
            profitGuard,
            lifecycle,
            calibrations: calibrations.filter((item) => item.campaignId === campaign.id),
            productInsights: advanced.productInsights.filter((item) => item.campaignId === campaign.id),
          })
          const diagnosis = pendingChange ? undefined : diagnoses?.get(campaign.id)
          let growth: GmvMaxRecommendation | null = null
          let settlement: ReturnType<NonNullable<typeof book>['forCampaign']> | undefined
          if (book && !pendingChange) {
            const own = history.filter((item) => item.campaignId === campaign.id)
            const weekStart = shiftDate(localDate, -7)
            const shares = new Map<string, number>()
            for (const item of profitData.creativeMetricsByCampaign.get(campaign.id) || []) {
              if (item.itemGroupId && item.statDate.slice(0, 10) >= weekStart && item.statDate.slice(0, 10) < localDate) shares.set(item.itemGroupId, (shares.get(item.itemGroupId) || 0) + Number(item.grossRevenue || 0))
            }
            const changes = [remoteModifiedAt(campaign.raw as Record<string, any> | undefined),
              ...manualChanges.filter((item) => item.campaignId === campaign.id).map((item) => item.at),
              ...own.filter((item) => ['budget', 'roi', 'status'].includes(item.actionType || 'budget') && (item.status === 'executed' || item.writeAttempted)).map((item) => item.executedAt || item.updatedAt)]
            settlement = book.forCampaign(campaign, [...shares].map(([productId, revenue]) => ({ productId, revenue })))
            growth = growthSuggestion({
              campaign, policy, profitGuard, today: localDate, now, history: own,
              breakEven: settlement,
              shortStock: shortOfStock([...shares].map(([productId, revenue]) => ({ productId, revenue })), book.stockDays),
              fallbackBreakEven: profitGuard.complete ? Number(profitGuard.breakEvenRoi) : undefined,
              localDate: (at) => zonedDateParts(binding.timezone, at).date,
              lastChangeAt: Math.max(0, ...changes.filter(Number.isFinite)),
              days: (profitData.dailyMetricsByCampaign.get(campaign.id) || [])
                .filter((item) => zonedDateParts(binding.timezone, item.syncedAt).date > item.statDate.slice(0, 10))
                .map((item) => ({ date: item.statDate.slice(0, 10), cost: Number(item.cost || 0), revenue: Number(item.grossRevenue || 0), orders: Number(item.orders || 0), utilization: Number(item.budgetUtilization || 0) })),
            })
          }
          // 放量只认按结算算的真实保本线（growthSuggestion）；诊断和老规则只留收紧的
          const tighten = (item: GmvMaxRecommendation | null) => {
            if (item?.kind !== 'scale_down') return null
            const line = settlement?.roi
            if (!line) return item
            // 按结算算还没亏，就不用收紧；只差一点的不劝停计划
            return Number(item.evidence.averageRoi) >= line * (item.actionType === 'status' ? PAUSE_BELOW : 1) ? null : { ...item, evidence: { ...item.evidence, settlementBreakEven: line.toFixed(4), settlementCoverage: Number(settlement!.coverage.toFixed(4)) } }
          }
          const recommendation = suggestOnly
            ? growth || pickCampaignSuggestion(tighten(fromRules), tighten(diagnosis ? suggestionFromDiagnosis({
              campaign, diagnosis, policy, profitGuard, now,
              startDate: shiftDate(localDate, -7), endDate: shiftDate(localDate, -1),
            }) : null))
            : fromRules
          const creativeMetrics = profitData.creativeMetricsByCampaign.get(campaign.id) || []
          // 换素材 / 加素材挑的替补是店里最新的一条，没核对是不是同一款商品：给店长的建议里不出这种
          const rotationPlans = suggestOnly ? [] : evaluateGmvMaxCreativeRotationPlan({
            campaign, policy, profitGuard, lifecycle,
            insights: advanced.insights.filter((item) => item.campaignId === campaign.id),
            assets: gmvMaxRepo.listCreativeAssetsForScope({ storeIds: [campaign.storeId], campaignIds: [campaign.id] }),
            listEntries: gmvMaxRepo.listListEntriesForScope([campaign.storeId], [campaign.id]), now,
          })
          const rotatingIds = new Set(rotationPlans.map((item) => text(item.actionPayload?.removeCreativeId)).filter(Boolean))
          const creativeGuards = evaluateGmvMaxCreativeGuard({
            campaign, policy, profitGuard,
            metrics: creativeMetrics,
            listEntries: gmvMaxRepo.listListEntriesForScope([campaign.storeId], [campaign.id]), now,
          }).filter((item) => !rotatingIds.has(text(item.actionPayload?.creativeId))).flatMap((item) => {
            const line = settlement?.roi
            if (!suggestOnly || !line) return [item]
            // 只看两天容易冤枉好视频：近 7 天按结算算还在赚的不劝停
            const week = creativeMetrics.filter((row) => row.creativeId === text(item.actionPayload?.creativeId) && row.itemGroupId === (item.actionPayload?.spuIds as string[] | undefined)?.[0] && row.statDate.slice(0, 10) >= shiftDate(localDate, -7) && row.statDate.slice(0, 10) < localDate)
            const spent = week.reduce((total, row) => total + (Number(row.cost) || 0), 0)
            const roi7 = spent > 0 ? week.reduce((total, row) => total + (Number(row.grossRevenue) || 0), 0) / spent : 0
            if (roi7 >= line && !/exclusion list/i.test(item.reason)) return []
            return [{ ...item, evidence: { ...item.evidence, settlementBreakEven: line.toFixed(4) } }]
          })
          const creativeCandidates = [...rotationPlans, ...creativeGuards, evaluateGmvMaxSessionGuard({
            campaign,
            policy,
            profitGuard,
            metrics: creativeMetrics,
            assets: gmvMaxRepo.listCreativeAssetsForScope({ storeIds: [campaign.storeId], campaignIds: [campaign.id] }),
            sessions: gmvMaxRepo.listSessions().filter((item) => item.campaignId === campaign.id),
            now,
          })]
          // 同一条素材三天内提过、或者停了还没核对完的，不再提一遍
          const recentCreative = suggestOnly ? history.filter((item) => item.campaignId === campaign.id && item.actionType === 'creative'
            && (now - item.createdAt < 3 * 86_400_000 && ['pending', 'approved', 'executing'].includes(item.status) || needsCreativeCheck(item) && now - (item.executedAt || item.updatedAt) < 3 * 86_400_000)) : []
          const candidates = (scope === 'creative' ? creativeCandidates : [recommendation, ...creativeCandidates])
            .filter((item): item is GmvMaxRecommendation => Boolean(item))
            .filter((item) => !existing.has(item.id) && !(item.actionType === 'creative' && recentCreative.some((old) => sameCreatives(old.actionPayload, item.actionPayload))))
          const selectedCandidates = selectGmvMaxCampaignCandidates(candidates)
          if (!selectedCandidates.length) continue
          const enrichedCandidates = selectedCandidates.map((candidate) => enrichRecommendationBusinessImpact(candidate, profitGuard))
          for (const enriched of enrichedCandidates) {
            gmvMaxRepo.saveRecommendation(enriched)
            existing.add(enriched.id)
            created.push(enriched)
          }
          const primary = selectGmvMaxCampaignCandidate(enrichedCandidates)
          if (!suggestOnly && primary?.autoExecutable && !pendingChange && !this.schedulerState.emergencyStopped) await executeRecommendation(primary)
        }
        gmvMaxRepo.saveOptimizationRun({ id: runId, bindingId: binding.id, localDate, status: 'succeeded', createdAt: now, completedAt: Date.now() })
        successfulBindings += 1
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        gmvMaxRepo.saveOptimizationRun({ id: runId, bindingId: binding.id, localDate, status: 'failed', createdAt: now, completedAt: Date.now(), error: message })
        firstError ||= error
      }
    }
    for (const plan of (scope === 'creative' || suggestOnly ? [] : advanced.plans).filter((item) => item.autoExecutable && item.donorCampaignId && item.receiverCampaignId)) {
      if (this.schedulerState.emergencyStopped) break
      if (hasPendingChange(plan.donorCampaignId!) || hasPendingChange(plan.receiverCampaignId!)) continue
      await executePortfolioPlan(plan)
    }
    if (!successfulBindings && firstError) throw firstError
    return created
  },

  /** 直播看板（经营数据 → 直播）：只读，在后台线程里算 */
  getLiveBoard(input?: { days?: number }) {
    return readLiveBoard(input)
  },

  /** AI 店长每天用：只算建议、存成待处理，绝不自动改投放（改不改由店长的权限和你决定） */
  async suggestDaily(now = Date.now()) {
    this.reconcileCreativeActions(now)
    // 以前重复提的「停已经排除的素材」作废，别占着列表
    for (const item of gmvMaxRepo.listRecommendations()) {
      if (item.status === 'pending' && item.actionType === 'creative' && /campaign exclusion list/i.test(item.reason || '')) gmvMaxRepo.saveRecommendation({ ...item, status: 'expired', updatedAt: now })
    }
    const created = await this.runOptimization(now, true, undefined, 'all', true)
    return { created: created.length }
  },

  hasConnectedConnection() {
    return gmvMaxRepo.listConnections().some((item) => item.state === 'connected')
  },

  pendingRecoveryTaskCount() {
    return gmvMaxRepo.listActionLocks().length
  },

  async analyzeGrowth(now = Date.now()) {
    const campaigns = gmvMaxRepo.listCampaigns()
    const bindings = gmvMaxRepo.listBindings().filter((item) => item.active)
    const range = completedReportRangeForBindings(bindings, 30, now)
    const profitData = profitDataSnapshot(range, campaigns.map((item) => item.id))
    measureLearningOutcomes(now, campaigns, profitData)
    const learning = analyzeGrowth(campaigns, now, profitData)
    analyzeAdvancedIntelligence(campaigns, learning, now, profitData)
    return learning
  },

  async savePolicy(input: { campaignId: string; preset?: GmvMaxPolicyPreset; automationEnabled?: boolean; minRoi?: string; minOrders?: number; minCompleteDays?: number; cooldownHours?: number; dailyBudgetChangeLimitPercent?: number; promotionAutoExecutionEnabled?: boolean; targetCpa?: string; creativeTestBudget?: string; creativeExplorationSharePercent?: number; minExplorationCreatives?: number; winnerTrafficCapPercent?: number; profitSafetyMarginPercent?: number; budgetPermission?: boolean; roiPermission?: boolean; statusPermission?: boolean; creativePermission?: boolean; sessionPermission?: boolean; shadowMode?: boolean; pilotEnabled?: boolean; pauseOnZeroOrders?: boolean; decisionRules?: Partial<GmvMaxDecisionRuleConfig> }) {
    const current = policyFor(input.campaignId)
    const now = Date.now()
    const shadowReadiness = getGmvMaxShadowReadiness(current, now)
    if (current.shadowMode && input.shadowMode === false && !shadowReadiness.ready) {
      throw new Error(
        `GMV_MAX_SHADOW_DAYS_REQUIRED:${shadowReadiness.completedDays}:${shadowReadiness.remainingDays}`,
      )
    }
    const restartingShadowMode = !current.shadowMode && input.shadowMode === true
    const next: GmvMaxPolicy = {
      ...current, ...input,
      minRoi: numberText(input.minRoi ?? current.minRoi, current.minRoi),
      minOrders: Math.max(1, Math.round(Number(input.minOrders ?? current.minOrders))),
      minCompleteDays: Math.max(3, Math.round(Number(input.minCompleteDays ?? current.minCompleteDays))),
      cooldownHours: Math.max(24, Math.round(Number(input.cooldownHours ?? current.cooldownHours))),
      dailyBudgetChangeLimitPercent: Math.max(1, Math.min(30, Math.round(Number(input.dailyBudgetChangeLimitPercent ?? current.dailyBudgetChangeLimitPercent)))),
      targetCpa: numberText(input.targetCpa ?? current.targetCpa, current.targetCpa),
      creativeTestBudget: numberText(input.creativeTestBudget ?? current.creativeTestBudget, current.creativeTestBudget),
      creativeExplorationSharePercent: Math.max(5, Math.min(30, Math.round(Number(input.creativeExplorationSharePercent ?? current.creativeExplorationSharePercent)))),
      minExplorationCreatives: Math.max(2, Math.min(10, Math.round(Number(input.minExplorationCreatives ?? current.minExplorationCreatives)))),
      winnerTrafficCapPercent: Math.max(50, Math.min(90, Math.round(Number(input.winnerTrafficCapPercent ?? current.winnerTrafficCapPercent)))),
      profitSafetyMarginPercent: Math.max(0, Math.min(100, Math.round(Number(input.profitSafetyMarginPercent ?? current.profitSafetyMarginPercent)))),
      automationEnabled: input.automationEnabled ?? current.automationEnabled,
      promotionAutoExecutionEnabled: input.promotionAutoExecutionEnabled ?? current.promotionAutoExecutionEnabled,
      budgetPermission: input.budgetPermission ?? current.budgetPermission,
      roiPermission: input.roiPermission ?? current.roiPermission,
      statusPermission: input.statusPermission ?? current.statusPermission,
      creativePermission: input.creativePermission ?? current.creativePermission,
      sessionPermission: input.sessionPermission ?? current.sessionPermission,
      shadowMode: input.shadowMode ?? current.shadowMode,
      shadowStartedAt: restartingShadowMode ? now : shadowReadiness.shadowStartedAt,
      pilotEnabled: input.pilotEnabled ?? current.pilotEnabled,
      pauseOnZeroOrders: input.pauseOnZeroOrders ?? current.pauseOnZeroOrders,
      decisionRules: input.decisionRules ? resolveGmvMaxDecisionRules(input.decisionRules) : current.decisionRules,
      updatedAt: now,
    }
    return gmvMaxRepo.savePolicy(next)
  },

  async saveStoreCost(input: Omit<GmvMaxStoreCost, 'id' | 'updatedAt'> & { id?: string }) {
    const binding = gmvMaxRepo.listBindings().find((item) => item.storeId === input.storeId && item.advertiserId === input.advertiserId)
    if (!binding) throw new Error('GMV MAX store binding does not exist.')
    const validationError = validateGmvMaxCostInput(input)
    if (validationError) throw new Error(`GMV MAX store cost is invalid: ${validationError}`)
    const currency = text(binding.currency).toUpperCase()
    const timezone = text(binding.timezone)
    if (!currency || !timezone) throw new Error('Synchronize the TikTok account currency and timezone before saving store costs.')
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date())
    } catch {
      throw new Error('GMV MAX account timezone must be a valid IANA timezone.')
    }
    const existing = gmvMaxRepo.listStoreCosts().find((entry) => entry.id === input.id || (entry.storeId === input.storeId && entry.advertiserId === input.advertiserId))
    const normalizedCnyRate = ['CNY', 'RMB', 'CNH'].includes(text(currency).toUpperCase()) ? '1' : existing?.cnyExchangeRate
    if (normalizedCnyRate && parseGmvMaxExchangeRate(normalizedCnyRate) <= 0n) throw new Error('GMV MAX CNY exchange rate must be greater than zero.')
    const item: GmvMaxStoreCost = {
      ...input,
      currency,
      timezone,
      cnyExchangeRate: normalizedCnyRate,
      exchangeRateUpdatedAt: existing?.exchangeRateUpdatedAt,
      exchangeRateSource: existing?.exchangeRateSource,
      exchangeRateError: existing?.exchangeRateError,
      id: input.id || hash(input.connectionId, input.advertiserId, input.storeId),
      updatedAt: Date.now(),
    }
    const saved = gmvMaxRepo.saveStoreCost(item)
    return saved
  },

  async saveProductCost(input: Omit<GmvMaxProductCost, 'id' | 'updatedAt'> & { id?: string }) {
    if (!text(input.productId) || !text(input.storeId)) throw new Error('Store and product identifiers are required.')
    const campaignId = text(input.campaignId) || undefined
    const scope = resolveGmvMaxProductCostScope({
      storeId: text(input.storeId),
      campaignId,
      campaigns: gmvMaxRepo.listCampaigns(),
      bindings: gmvMaxRepo.listBindings(),
    })
    if (scope.error || !scope.binding) throw new Error(scope.error || 'GMV MAX product cost scope is invalid.')
    const variants = (input.variants || []).map((variant, index) => {
      const name = text(variant.name) || text(variant.sellerSku) || text(variant.skuId) || `SKU ${index + 1}`
      const sellingPrice = text(variant.sellingPrice)
      const validationError = (sellingPrice ? validateGmvMaxProductSellingPrice(sellingPrice) : null)
        || validateGmvMaxOptionalCostInput(variant)
      if (validationError) throw new Error(`GMV MAX product SKU ${index + 1} is invalid: ${validationError}`)
      return {
        ...variant,
        id: text(variant.id) || hash(input.storeId, input.productId, name, index),
        name,
        sellingPrice,
      }
    })
    const validationError = validateGmvMaxOptionalCostInput(input)
      || (text(input.sellingPrice) ? validateGmvMaxProductSellingPrice(input.sellingPrice) : null)
    if (validationError) throw new Error(`GMV MAX product cost is invalid: ${validationError}`)
    const existing = input.id ? gmvMaxRepo.listProductCosts().find((item) => item.id === input.id) : undefined
    const scopeChanged = existing && (existing.storeId !== input.storeId || existing.productId !== input.productId || existing.campaignId !== campaignId)
    const item: GmvMaxProductCost = {
      ...input,
      storeId: text(input.storeId),
      campaignId,
      productId: text(input.productId),
      productName: text(input.productName) || undefined,
      sellingPrice: text(input.sellingPrice),
      variants,
      currency: text(input.currency) || scope.binding.currency,
      id: !scopeChanged && input.id ? input.id : hash(input.storeId, campaignId || 'store', input.productId),
      updatedAt: Date.now(),
    }
    return gmvMaxRepo.saveProductCost(item)
  },

  async removeProductCost(id: string) { gmvMaxRepo.removeProductCost(id); return true },

  async saveRuleGroup(input: Partial<GmvMaxRuleGroup> & { name: string }) {
    const current = input.id ? gmvMaxRepo.listRuleGroups().find((item) => item.id === input.id) : undefined
    const item: GmvMaxRuleGroup = {
      id: current?.id || randomUUID(), name: text(input.name, 'Profit rule'), preset: input.preset || current?.preset || 'roi_guard',
      storeId: text(input.storeId || current?.storeId) || undefined,
      minRoi: numberText(input.minRoi ?? current?.minRoi, '1'), targetCpa: numberText(input.targetCpa ?? current?.targetCpa),
      creativeTestBudget: numberText(input.creativeTestBudget ?? current?.creativeTestBudget),
      profitSafetyMarginPercent: Math.max(0, Math.min(100, Math.round(Number(input.profitSafetyMarginPercent ?? current?.profitSafetyMarginPercent ?? 15)))), updatedAt: Date.now(),
      decisionRules: input.decisionRules ? resolveGmvMaxDecisionRules(input.decisionRules) : current?.decisionRules,
    }
    return gmvMaxRepo.saveRuleGroup(item)
  },

  async removeRuleGroup(id: string) { gmvMaxRepo.removeRuleGroup(id); return true },

  async bindRuleGroup(input: { campaignId: string; ruleGroupId: string }) {
    const group = gmvMaxRepo.listRuleGroups().find((item) => item.id === input.ruleGroupId)
    if (!group) throw new Error('GMV MAX rule group does not exist.')
    const campaign = gmvMaxRepo.listCampaigns().find((item) => item.id === input.campaignId)
    if (!campaign) throw new Error('GMV MAX campaign does not exist.')
    if (group.storeId && group.storeId !== campaign.storeId) throw new Error('GMV MAX rule group belongs to a different store.')
    gmvMaxRepo.removeRuleBindingsForCampaign(input.campaignId)
    const binding = gmvMaxRepo.saveRuleBinding({ id: hash(input.campaignId, input.ruleGroupId), campaignId: input.campaignId, ruleGroupId: input.ruleGroupId, updatedAt: Date.now() })
    await this.savePolicy({ campaignId: input.campaignId, preset: group.preset, minRoi: group.minRoi, targetCpa: group.targetCpa, creativeTestBudget: group.creativeTestBudget, profitSafetyMarginPercent: group.profitSafetyMarginPercent, decisionRules: group.decisionRules })
    return binding
  },

  async unbindRuleGroup(campaignId: string) {
    gmvMaxRepo.removeRuleBindingsForCampaign(campaignId)
    return true
  },

  async saveListEntry(input: Omit<GmvMaxListEntry, 'id' | 'updatedAt'> & { id?: string }) {
    for (const existing of gmvMaxRepo.listListEntries()) {
      if (existing.id !== input.id
        && existing.storeId === input.storeId
        && existing.campaignId === input.campaignId
        && existing.entityType === input.entityType
        && existing.entityId === input.entityId) {
        gmvMaxRepo.removeListEntry(existing.id)
      }
    }
    const item: GmvMaxListEntry = { ...input, id: input.id || hash(input.storeId, input.campaignId, input.entityType, input.entityId, input.mode), updatedAt: Date.now() }
    return gmvMaxRepo.saveListEntry(item)
  },

  async removeListEntry(id: string) { gmvMaxRepo.removeListEntry(id); return true },

  /**
   * Exclude (REMOVE) or restore (ADD) videos in their GMV MAX campaigns right away, from the creatives page.
   * One recommendation per campaign carries all of that campaign's videos, so the per-campaign creative lock
   * (held until TikTok confirms delivery status) is taken once. Execution reuses executeRecommendation:
   * emergency stop, capability check, audit, deferred delivery verification and rollback all apply.
   */
  async pushCreativeChanges(input: { operation: 'REMOVE' | 'ADD'; items: Array<{ campaignId: string; creativeId: string; label?: string }> }) {
    const operation = text(input?.operation).toUpperCase()
    if (operation !== 'REMOVE' && operation !== 'ADD') throw new Error('Choose REMOVE or ADD for a creative change.')
    const items = (Array.isArray(input?.items) ? input.items : [])
      .map((item) => ({ campaignId: text(item?.campaignId), creativeId: text(item?.creativeId), label: text(item?.label) }))
      .filter((item) => item.campaignId && item.creativeId)
    if (!items.length || items.length > 25) throw new Error('Select between 1 and 25 videos per push.')
    if (this.schedulerState.emergencyStopped) throw new Error('GMV MAX write operations are paused by the emergency stop.')

    const byCampaign = new Map<string, typeof items>()
    for (const item of items) {
      const list = byCampaign.get(item.campaignId) || []
      if (!list.some((entry) => entry.creativeId === item.creativeId)) list.push(item)
      byCampaign.set(item.campaignId, list)
    }
    const results: Array<{ campaignId: string; creativeIds: string[]; status: 'pushed' | 'failed'; recommendationId?: string; error?: string }> = []
    for (const [campaignId, entries] of byCampaign) {
      const creativeIds = entries.map((entry) => entry.creativeId)
      const campaign = gmvMaxRepo.listCampaigns().find((entry) => entry.id === campaignId)
      if (!campaign) {
        results.push({ campaignId, creativeIds, status: 'failed', error: 'GMV MAX campaign does not exist.' })
        continue
      }
      // TikTok rejects creative changes in a paused campaign ("Campaign is not enabled"); say so before writing anything.
      if (String(campaign.operationStatus || '').toUpperCase() !== 'ENABLE') {
        results.push({ campaignId, creativeIds, status: 'failed', error: 'GMV_MAX_CAMPAIGN_NOT_ENABLED' })
        continue
      }
      // Keep the allow/deny list in step so automatic suggestions don't undo the manual change.
      for (const entry of entries) {
        const existing = gmvMaxRepo.listListEntries().filter((list) => list.storeId === campaign.storeId
          && list.campaignId === campaign.id && list.entityType === 'creative' && list.entityId === entry.creativeId)
        if (operation === 'REMOVE') {
          await this.saveListEntry({ storeId: campaign.storeId, campaignId: campaign.id, entityType: 'creative', entityId: entry.creativeId, label: entry.label || entry.creativeId, mode: 'deny' })
        } else {
          for (const list of existing) if (list.mode === 'deny') gmvMaxRepo.removeListEntry(list.id)
        }
      }
      const now = Date.now()
      const key = hash(campaign.id, 'manual-creative', operation, ...[...creativeIds].sort(), now)
      const policy = policyFor(campaign.id)
      const recommendation = gmvMaxRepo.saveRecommendation(promoteGmvMaxRecommendationToLive({
        id: key.slice(0, 32), campaignId: campaign.id, bindingId: campaign.bindingId,
        kind: operation === 'REMOVE' ? 'scale_down' : 'scale_up', actionType: 'creative', status: 'pending', risk: 'medium', preset: policy.preset,
        currentBudget: campaign.budget, proposedBudget: campaign.budget,
        currentRoasBid: campaign.roasBid, proposedRoasBid: campaign.roasBid,
        reason: operation === 'REMOVE' ? 'Excluded manually from the creatives page.' : 'Restored manually from the creatives page.',
        evidence: { startDate: '', endDate: '', metricIds: [], consecutiveDays: 0, totalOrders: '0', averageRoi: '0', averageBudgetUtilization: '0', targetRoi: campaign.roasBid, dataFreshness: 'complete' },
        actionPayload: { operation, creativeIds },
        rollbackPayload: { operation: operation === 'REMOVE' ? 'ADD' : 'REMOVE', creativeIds },
        reversible: true, shadow: false, autoExecutable: false,
        idempotencyKey: key, createdAt: now, updatedAt: now,
      }, now))
      try {
        const executed = await executeRecommendation(recommendation)
        const failed = executed.status === 'failed'
        results.push({ campaignId, creativeIds, status: failed ? 'failed' : 'pushed', recommendationId: executed.id, error: failed ? executed.lastError : undefined })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const latest = gmvMaxRepo.getRecommendation(recommendation.id)
        if (latest && !['failed', 'executed'].includes(latest.status)) gmvMaxRepo.saveRecommendation({ ...latest, status: 'failed', lastError: message, updatedAt: Date.now() })
        results.push({ campaignId, creativeIds, status: 'failed', recommendationId: recommendation.id, error: message })
      }
    }
    return { operation, results }
  },

  /** 达人发来的授权码填到店铺的广告账户 */
  async applySparkCode(input: { storeId: string; code: string }) {
    if (this.schedulerState.emergencyStopped) throw new Error('GMV MAX write operations are paused by the emergency stop.')
    return await applySparkCode(input)
  },

  async runBacktest(input?: { campaignId?: string; days?: number }) {
    const days = Math.max(3, Math.min(30, Math.round(Number(input?.days || 30))))
    const campaigns = gmvMaxRepo.listCampaigns().filter((item) => !input?.campaignId || item.id === input.campaignId)
    const calibrations = strategyCalibrations()
    const profitData = profitDataSnapshot()
    let actionCount = 0
    let scaleUpCount = 0
    let scaleDownCount = 0
    let holdCount = 0
    let blockedCount = 0
    let stageTransitions = 0
    let productGateBlockCount = 0
    let productQualifiedDays = 0
    let productTestingDays = 0
    let productRiskDays = 0
    let productCostBlockedDays = 0
    let productEvidenceMissingDays = 0
    let projectedProfitDelta = 0n
    let startingBudget = '0'
    let endingBudget = '0'
    const details: Record<string, unknown> = {}
    for (const campaign of campaigns) {
      const policy = policyFor(campaign.id)
      const guard = profitGuardFor(campaign, policy, profitData)
      const metrics = (profitData.dailyMetricsByCampaign.get(campaign.id) || []).slice(-days)
      const binding = profitData.bindingsById.get(campaign.bindingId)
      const replay = replayGmvMaxStrategy({
        campaign,
        policy,
        metrics,
        creativeMetrics: profitData.creativeMetricsByCampaign.get(campaign.id) || [],
        profitGuard: guard,
        calibrations: calibrations.filter((item) => item.campaignId === campaign.id),
        productCosts: profitData.productCosts.filter((item) => item.storeId === campaign.storeId),
        storeCost: profitData.storeCosts.find((item) => item.storeId === campaign.storeId),
        listEntries: profitData.listEntries,
        currency: binding?.currency,
        days,
      })
      actionCount += replay.actionCount
      scaleUpCount += replay.scaleUpCount
      scaleDownCount += replay.scaleDownCount
      holdCount += replay.holdCount
      blockedCount += replay.blockedCount
      stageTransitions += replay.stageTransitions
      productGateBlockCount += replay.productGateBlockCount
      productQualifiedDays += replay.productQualifiedDays
      productTestingDays += replay.productTestingDays
      productRiskDays += replay.productRiskDays
      productCostBlockedDays += replay.productCostBlockedDays
      productEvidenceMissingDays += replay.productEvidenceMissingDays
      projectedProfitDelta += gmvMaxDecimal.parse(replay.projectedProfitDelta)
      if (campaigns.length === 1) {
        startingBudget = replay.startingBudget
        endingBudget = replay.endingBudget
      }
      details[campaign.id] = { profitGuard: guard, ...replay }
    }
    const endDate = isoDate(Date.now())
    const start = new Date(`${endDate}T00:00:00.000Z`); start.setUTCDate(start.getUTCDate() - days + 1)
    const result = {
      id: randomUUID(), campaignId: input?.campaignId, startDate: isoDate(start.getTime()), endDate,
      actionCount, scaleUpCount, scaleDownCount, holdCount, blockedCount, startingBudget, endingBudget,
      stageTransitions, productGateBlockCount, productQualifiedDays, productTestingDays, productRiskDays, productCostBlockedDays, productEvidenceMissingDays,
      projectedProfitDelta: gmvMaxDecimal.format(projectedProfitDelta), method: 'walk_forward_simulation' as const, simulationOnly: true, details, createdAt: Date.now(),
    }
    return gmvMaxRepo.saveBacktest(result)
  },

  async saveNotificationConfig(input: Partial<GmvMaxNotificationConfig>) {
    const current = gmvMaxRepo.listNotificationConfigs()[0]
    return gmvMaxRepo.saveNotificationConfig({ id: current?.id || 'default', enabled: input.enabled ?? current?.enabled ?? false, platform: 'desktop', target: text(input.target ?? current?.target) || undefined, dailySummaryEnabled: input.dailySummaryEnabled ?? current?.dailySummaryEnabled ?? true, updatedAt: Date.now() })
  },

  async sendDailySummary(now = Date.now()) {
    const config = gmvMaxRepo.listNotificationConfigs()[0]
    if (!config?.enabled || !config.dailySummaryEnabled) return false
    const bindings = gmvMaxRepo.listBindings().filter((item) => item.active)
    const campaigns = gmvMaxRepo.listCampaigns()
    const sentEvents = new Set(gmvMaxRepo.listNotifications().filter((item) => item.status === 'succeeded').map((item) => item.eventType))
    const stores = new Map<string, GmvMaxAccountBinding>()
    for (const binding of bindings) if (!stores.has(binding.storeId)) stores.set(binding.storeId, binding)
    let sent = false
    for (const [storeId, binding] of stores) {
      const local = zonedDateParts(binding.timezone, now)
      if (local.hour < 13) continue
      const eventType = `daily_summary:${storeId}:${local.date}`
      if (sentEvents.has(eventType)) continue
      const completedDate = completedReportRange(binding.timezone, 1, now).endDate
      const storeCampaigns = campaigns.filter((item) => item.storeId === storeId)
      const campaignIds = new Set(storeCampaigns.map((item) => item.id))
      const range = { startDate: completedDate, endDate: completedDate }
      const profitData = profitDataSnapshot(range, [...campaignIds])
      const profitGuards = Object.fromEntries(storeCampaigns.map((campaign) => [campaign.id, profitGuardFor(campaign, policyFor(campaign.id), profitData)]))
      const learning = Object.fromEntries(latestLearningSnapshots().filter((item) => campaignIds.has(item.campaignId)).map((item) => [item.campaignId, item]))
      const summary = buildGmvMaxStoreProfitSummaries({ campaigns: storeCampaigns, metrics: [...profitData.dailyMetricsByCampaign.values()].flat(), profitGuards, learning, storeCosts: profitData.storeCosts, days: 1 })[0]
      const storeCost = profitData.storeCosts.find((item) => item.storeId === storeId)
      const currency = text(storeCost?.currency || binding.currency).toUpperCase()
      const rate = ['CNY', 'RMB', 'CNH'].includes(currency) ? '1' : storeCost?.cnyExchangeRate
      const money = (value: string) => {
        const converted = convertGmvMaxMoneyToCny(value, rate)
        return converted === undefined ? 'CNY rate required' : `CNY ${converted}`
      }
      const actions = gmvMaxRepo.listRecommendations().filter((item) => campaignIds.has(item.campaignId) && zonedDateParts(binding.timezone, item.createdAt).date === local.date).length
      const failedActions = gmvMaxRepo.listAudits().filter((item) => item.campaignId && campaignIds.has(item.campaignId) && item.status === 'failed' && zonedDateParts(binding.timezone, item.createdAt).date === local.date).length
      const incompleteProfitGuards = Object.values(profitGuards).filter((item) => !item.complete).length
      const profit = summary?.profitEstimateAvailable && summary.coveragePercent === 100 ? money(summary.estimatedNetProfit) : 'unavailable until profit coverage is complete'
      await sendGmvMaxNotification(eventType, `GMV MAX daily summary for ${binding.storeName} on ${completedDate}: spend ${money(summary?.spend || '0')}, GMV ${money(summary?.grossRevenue || '0')}, profit ${profit}, ROI ${summary?.roi || '0'}, orders ${summary?.orders || '0'}, actions ${actions}, anomalies ${failedActions + incompleteProfitGuards}.`)
      sent = true
    }
    return sent
  },

  async rollbackAction(id: string) {
    const source = gmvMaxRepo.getRecommendation(id)
    if (!source?.reversible || !source.rollbackPayload) throw new Error('This action cannot be restored automatically.')
    if (source.status !== 'executed') throw new Error('Only an executed action can be restored.')
    const key = hash(source.idempotencyKey, 'rollback')
    const reverse: GmvMaxRecommendation = {
      ...source, id: key, idempotencyKey: key, status: 'approved', actionPayload: source.rollbackPayload,
      rollbackPayload: source.actionPayload, currentBudget: source.proposedBudget, proposedBudget: source.currentBudget,
      currentRoasBid: source.proposedRoasBid, proposedRoasBid: source.currentRoasBid,
      reason: `Restore action ${source.id}.`, autoExecutable: false, shadow: false, createdAt: Date.now(), updatedAt: Date.now(), executedAt: undefined, lastError: undefined,
    }
    gmvMaxRepo.saveRecommendation(reverse)
    return await executeRecommendation(reverse)
  },

  /**
   * What a media buyer should look at now, from local data: ROI under the break-even floor over the last three
   * complete days, budget burning ahead of the day's pace, and tired creatives. Each alert has a key that is stable
   * for one day, so it is announced once.
   */
  getAlerts() {
    const campaigns = gmvMaxRepo.listCampaigns().filter((item) => text(item.operationStatus).toUpperCase() === 'ENABLE')
    if (!campaigns.length) return []
    const ids = campaigns.map((item) => item.id)
    const range = completedReportRange('UTC', 3)
    // Only the alert window and these campaigns: loading every creative metric ever stored took seconds.
    const profitData = profitDataSnapshot(range, ids, { creativeMetrics: aggregatedCreativeMetricsForProfit(range, ids) })
    const pacing = new Map(pacingDiagnostics(campaigns).map((item) => [item.campaignId, item]))
    const totals = new Map<string, { cost: number; revenue: number; orders: number }>()
    for (const metric of gmvMaxRepo.listMetricsRange(range.startDate, range.endDate, ids)) {
      const current = totals.get(metric.campaignId) || { cost: 0, revenue: 0, orders: 0 }
      current.orders += Number(metric.orders) || 0
      current.cost += Number(metric.cost) || 0
      current.revenue += Number(metric.grossRevenue) || 0
      totals.set(metric.campaignId, current)
    }
    const fatigued = new Map<string, number>()
    for (const insight of latestCreativeInsights(ids)) {
      if (insight.state === 'fatigued') fatigued.set(insight.campaignId, (fatigued.get(insight.campaignId) || 0) + 1)
    }
    const storeMargins = readV2Settings().storeMargins
    const day = new Date().toISOString().slice(0, 10)
    // 近 7 天：3 天里单太少时再看一眼，免得几单的波动也喊亏钱；也用来算每款占多少
    const weekStart = shiftDate(range.endDate, -6)
    const week = new Map<string, { cost: number; revenue: number }>()
    for (const metric of gmvMaxRepo.listMetricsRange(weekStart, range.endDate, ids)) {
      const current = week.get(metric.campaignId) || { cost: 0, revenue: 0 }
      current.cost += Number(metric.cost) || 0
      current.revenue += Number(metric.grossRevenue) || 0
      week.set(metric.campaignId, current)
    }
    const shares = weekShares(range.endDate, ids)
    const book = cachedBreakEvenBook()
    const alerts: Array<{ key: string; kind: 'roi_below_floor' | 'budget_overspend' | 'creative_fatigue'; severity: 'critical' | 'warning'; campaignId: string; campaignName: string; storeId: string; value: string; threshold?: string; thresholdGuess?: boolean }> = []
    for (const campaign of campaigns) {
      const base = { campaignId: campaign.id, campaignName: campaign.name, storeId: campaign.storeId }
      // Break-even ROI: full product costs when complete, otherwise 1 / the store's gross margin from the quick setup.
      const guard = profitGuardFor(campaign, policyFor(campaign.id), profitData)
      const margin = storeMargins[campaign.storeId]
      // Say "losing money" only below the true break-even; effectiveRoiFloor carries an extra safety margin.
      // 和店长卡片用同一条线：按平台真正结算的钱算的优先，算不出才用填的费率估。
      const real = book.forCampaign(campaign, shares.get(campaign.id) || []).roi
      const floor = real || (guard.complete ? Number(guard.breakEvenRoi) || 0 : margin && margin > 0 ? adFactorOf(campaign.storeId) / margin : 0)
      const total = totals.get(campaign.id)
      if (total && surelyLosing(floor, total, week.get(campaign.id))) {
        alerts.push({ ...base, key: hash('roi_below_floor', campaign.id, day), kind: 'roi_below_floor', severity: 'critical', value: (total.revenue / total.cost).toFixed(2), threshold: floor.toFixed(2), ...(real ? {} : { thresholdGuess: true }) })
      }
      const pace = pacing.get(campaign.id)
      if (pace?.dataStable && pace.state === 'overspend') {
        alerts.push({ ...base, key: hash('budget_overspend', campaign.id, day), kind: 'budget_overspend', severity: 'warning', value: pace.actualSpendRatio, threshold: pace.expectedSpendRatio })
      }
      const tired = fatigued.get(campaign.id) || 0
      if (tired > 0) alerts.push({ ...base, key: hash('creative_fatigue', campaign.id, day), kind: 'creative_fatigue', severity: 'warning', value: String(tired) })
    }
    return alerts.sort((left, right) => (left.severity === right.severity ? 0 : left.severity === 'critical' ? -1 : 1))
  },

  /** Alerts not announced yet (desktop alerts on), recorded so each is announced once. */
  takeNewAlerts() {
    const config = gmvMaxRepo.listNotificationConfigs()[0]
    if (config && !config.enabled) return []
    const announced = new Set(gmvMaxRepo.listRecentNotifications(500).map((item) => item.eventType))
    const fresh = this.getAlerts().filter((alert) => !announced.has(`alert:${alert.key}`))
    for (const alert of fresh) {
      gmvMaxRepo.saveNotification({ id: randomUUID(), eventType: `alert:${alert.key}`, status: 'succeeded', target: 'desktop', message: `${alert.kind} ${alert.campaignName}`, createdAt: Date.now() })
    }
    return fresh
  },

  /**
   * A budget, target ROI or on/off change made by hand in the ads manager. It is stored as an approved action and
   * runs through the same executor as approved suggestions: TikTok state is checked before and after the write,
   * the change lands in the audit log, and it can be rolled back.
   */
  async applyManualChange(input: { campaignId: string; budget?: string | number; roasBid?: string | number; operationStatus?: string }) {
    if (this.schedulerState.emergencyStopped) throw new Error('GMV MAX write operations are paused by the emergency stop.')
    const campaign = gmvMaxRepo.listCampaigns().find((entry) => entry.id === text(input?.campaignId))
    if (!campaign) throw new Error('GMV MAX campaign does not exist.')
    const now = Date.now()
    const status = text(input?.operationStatus).toUpperCase()
    const currentBudget = Number(campaign.budget) || 0
    const currentRoasBid = Number(campaign.roasBid) || 0
    let actionType: GmvMaxActionType
    let actionPayload: Record<string, unknown>
    let rollbackPayload: Record<string, unknown>
    let proposedBudget = campaign.budget
    let proposedRoasBid = campaign.roasBid
    let scaleUp: boolean
    if (status) {
      if (status !== 'ENABLE' && status !== 'DISABLE') throw new Error('GMV_MAX_MANUAL_STATUS_INVALID')
      if (status === text(campaign.operationStatus).toUpperCase()) throw new Error('GMV_MAX_MANUAL_NO_CHANGE')
      actionType = 'status'
      actionPayload = { operationStatus: status, source: 'manual' }
      rollbackPayload = { operationStatus: campaign.operationStatus }
      scaleUp = status === 'ENABLE'
    } else {
      const blank = (value: unknown) => value === undefined || value === null || String(value).trim() === ''
      const budget = blank(input?.budget) ? currentBudget : Number(input?.budget)
      const roasBid = blank(input?.roasBid) ? currentRoasBid : Number(input?.roasBid)
      if (!Number.isFinite(budget) || budget <= 0) throw new Error('GMV_MAX_MANUAL_BUDGET_INVALID')
      if (!Number.isFinite(roasBid) || roasBid <= 0) throw new Error('GMV_MAX_MANUAL_ROI_INVALID')
      const budgetChanged = Math.abs(budget - currentBudget) >= 0.005
      const roiChanged = Math.abs(roasBid - currentRoasBid) >= 0.005
      if (!budgetChanged && !roiChanged) throw new Error('GMV_MAX_MANUAL_NO_CHANGE')
      proposedBudget = budget.toFixed(2)
      proposedRoasBid = roasBid.toFixed(2)
      actionType = budgetChanged ? 'budget' : 'roi'
      actionPayload = { budget: proposedBudget, roasBid: proposedRoasBid, source: 'manual' }
      rollbackPayload = { budget: campaign.budget, roasBid: campaign.roasBid }
      scaleUp = budgetChanged ? budget > currentBudget : roasBid < currentRoasBid
    }
    const today = new Date(now).toISOString().slice(0, 10)
    const key = hash(campaign.id, 'manual', actionType, proposedBudget, proposedRoasBid, status, now)
    const recommendation: GmvMaxRecommendation = {
      id: key,
      campaignId: campaign.id,
      bindingId: campaign.bindingId,
      kind: scaleUp ? 'scale_up' : 'scale_down',
      actionType,
      status: 'approved',
      risk: 'low',
      preset: policyFor(campaign.id).preset,
      currentBudget: campaign.budget,
      proposedBudget,
      currentRoasBid: campaign.roasBid,
      proposedRoasBid,
      reason: 'Manual change from the ads manager.',
      evidence: {
        startDate: today, endDate: today, metricIds: [], consecutiveDays: 0, totalOrders: '0', averageRoi: '0',
        averageBudgetUtilization: '0', targetRoi: campaign.roasBid, dataFreshness: 'preliminary',
      },
      actionPayload,
      rollbackPayload,
      reversible: true,
      shadow: false,
      autoExecutable: false,
      idempotencyKey: key,
      createdAt: now,
      updatedAt: now,
    }
    gmvMaxRepo.saveRecommendation(recommendation)
    return await executeRecommendation(recommendation)
  },

  /** Several manual changes, one after another; each succeeds or fails on its own. */
  async applyManualChanges(input: { changes: Array<{ campaignId: string; budget?: string | number; roasBid?: string | number; operationStatus?: string }> }) {
    const changes = Array.isArray(input?.changes) ? input.changes : []
    if (!changes.length || changes.length > 50) throw new Error('Select between 1 and 50 campaigns for a bulk change.')
    const results: Array<{ campaignId: string; status: 'succeeded' | 'failed'; error?: string }> = []
    for (const change of changes) {
      try {
        await this.applyManualChange(change)
        results.push({ campaignId: text(change.campaignId), status: 'succeeded' })
      } catch (error) {
        results.push({ campaignId: text(change?.campaignId), status: 'failed', error: error instanceof Error ? error.message : String(error) })
      }
    }
    return { total: results.length, succeeded: results.filter((item) => item.status === 'succeeded').length, failed: results.filter((item) => item.status === 'failed').length, items: results }
  },

  /** override：执行时把幅度压小（只能比建议更保守，放大会直接报错、不会碰 TikTok） */
  async approveRecommendation(id: string, override?: GmvMaxApproveOverride) {
    const item = gmvMaxRepo.getRecommendation(id)
    if (!item) throw new Error('GMV MAX recommendation does not exist.')
    if (item.actionType === 'session' && isUnsupportedGmvMaxSessionAction(item.actionPayload)) {
      expireUnsupportedSessionRecommendations()
      throw new Error('GMV_MAX_SESSION_ITEM_UNSUPPORTED')
    }
    if (item.status === 'executed') return item
    if (!['pending', 'approved'].includes(item.status) && !(item.status === 'failed' && item.retryAllowed)) throw new Error(`Recommendation cannot be approved from status ${item.status}.`)
    const now = Date.now()
    const campaign = gmvMaxRepo.listCampaigns().find((entry) => entry.id === item.campaignId)
    const actionPayload = item.actionType === 'session'
      && text(item.actionPayload?.operation, 'create').toLowerCase() === 'create'
      && campaign
      ? refreshGmvMaxCreativeBoostSchedule({ campaign, actionPayload: item.actionPayload || {}, now })
      : item.actionPayload
    const approved = gmvMaxRepo.saveRecommendation(promoteGmvMaxRecommendationToLive(applyConservativeOverride({ ...item, actionPayload }, override), now))
    return await executeRecommendation(approved)
  },

  async approveRecommendations(input: { ids: string[] }) {
    expireUnsupportedSessionRecommendations()
    if (this.schedulerState.emergencyStopped) throw new Error('GMV MAX write operations are paused by the emergency stop.')
    const ids = [...new Set((input?.ids || []).map((item) => text(item)).filter(Boolean))]
    if (!ids.length || ids.length > 25) throw new Error('Select between 1 and 25 recommendations for batch approval.')
    const items = ids.map((id) => gmvMaxRepo.getRecommendation(id))
    if (items.some((item) => !item)) throw new Error('One or more GMV MAX recommendations do not exist.')
    const recommendations = items as GmvMaxRecommendation[]
    const risks = new Set(recommendations.map((item) => item.risk))
    if (risks.size !== 1) throw new Error('Batch approval requires recommendations with the same risk level.')
    if (recommendations.some((item) => !['pending', 'approved'].includes(item.status))) throw new Error('Batch approval only accepts pending recommendations.')
    const results: Array<{ id: string; status: 'succeeded' | 'failed'; error?: string }> = []
    for (const item of recommendations) {
      try {
        await this.approveRecommendation(item.id)
        results.push({ id: item.id, status: 'succeeded' })
      } catch (error) {
        results.push({ id: item.id, status: 'failed', error: error instanceof Error ? error.message : String(error) })
      }
    }
    return { total: results.length, succeeded: results.filter((item) => item.status === 'succeeded').length, failed: results.filter((item) => item.status === 'failed').length, items: results }
  },

  async rejectRecommendation(id: string) {
    const item = gmvMaxRepo.getRecommendation(id)
    if (!item) throw new Error('GMV MAX recommendation does not exist.')
    if (!['pending', 'failed'].includes(item.status)) return item
    gmvMaxRepo.removeActionLock(item.campaignId, item.actionType || 'budget')
    const rejectedAt = Date.now()
    const rejected = gmvMaxRepo.saveRecommendation({ ...item, status: 'rejected', updatedAt: rejectedAt })
    cancelSopInterventionForRecommendation(rejected.id, rejectedAt)
    return rejected
  },

  async approvePortfolioPlan(id: string) {
    const item = gmvMaxRepo.getPortfolioPlan(id)
    if (!item) throw new Error('GMV MAX portfolio plan does not exist.')
    if (item.status === 'executed') return item
    if (item.status !== 'proposed') throw new Error(`Portfolio plan cannot be approved from status ${item.status}.`)
    await assertGmvOnDuty()
    const approved = gmvMaxRepo.savePortfolioPlan({ ...item, status: 'approved', updatedAt: Date.now() })
    return await executePortfolioPlan(approved)
  },

  async rejectPortfolioPlan(id: string) {
    const item = gmvMaxRepo.getPortfolioPlan(id)
    if (!item) throw new Error('GMV MAX portfolio plan does not exist.')
    if (item.status !== 'proposed') return item
    return gmvMaxRepo.savePortfolioPlan({ ...item, status: 'rejected', updatedAt: Date.now() })
  },
}
