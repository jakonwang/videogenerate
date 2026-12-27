import { carryPaid, isMaybePaid, PAID_HINT, VIDEO_PAID_HINT } from './paidTask'
import { fetchChat } from './ownChatFetch'
import { spawnMedia } from '../ffmpeg/pool'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import PQueue from 'p-queue'
import { ownCloneSpend } from './spendTag'
import { getFfmpegExecutable } from '../../lib/binariesPath'
import { getAppPaths } from '../../lib/paths'
import { rememberJobMember, withJobMember } from '../../lib/teamMember'
import { cloneRepo } from './repo'
import { resolveApifoxHubCredentials } from './apifoxProfile'
import { buildVideoNegativePrompt, publicUrlForCloudFrame } from './providers'
import { createVideoTask as createAi666VideoTask, queryAsyncTask as queryAi666Task, resolveRequestedShotVideoDurationSec } from './unifiedVideo'
import { generateThumbnailJpg } from '../media/thumbnail'
import { probeMedia } from '../ffmpeg/probe'
import {
  LONG_TAKE_PART_SUFFIX,
  buildLongTakeMemberships,
  buildLongTakePrompt,
  classifyBoundary,
  cutVideoPart,
  longTakePartWindow,
  measureFrameSimilarity,
  planLongTakeGroups,
  type ContinuityBoundary,
  type LongTakeWindow,
} from './continuity'
import { detectProductMode, buildFinalShotVideoPositivePrompt, prependSilentCommercialGlobalRule } from './prompt'
import { generateChatCompletion } from './unifiedChat'
import { createCloneGenerationQueue } from './cloud-queue'
import { GLOBAL_VIDEO_TASK_LIMITS, globalVideoTaskPoolState } from './videoTaskPoolRuntime'
import { GLOBAL_STORYBOARD_FRAME_TASK_LIMIT, runStoryboardFrameTaskPoolJob } from './storyboardFrameTaskPoolRuntime'
import type { CloneLocale, CloneProject, CloneShotVideoOutput, ModelCredentials, ModelIdentityLibraryItem, ShotSpec, CloneProductType, CloneQualityMode, ImageProviderName, CloneWorkflowV2Step, CloneShotVideoFailureBreakdown, CloneShotVideoSubmissionAuditLog } from './types'
import { mayStartJob, onAutomationBack } from '../../lib/teamGate'

export const CLONE_SUBTITLE_USER_ID = 'desktop-clone-task-list'
const AUTO_FLOW_PROJECT_QUEUE_CONCURRENCY = 2
const AUTO_FLOW_PROJECT_REQUEUE_COOLDOWN_MS = 12_000
const autoFlowProjectQueue = new PQueue({ concurrency: AUTO_FLOW_PROJECT_QUEUE_CONCURRENCY })
const autoFlowProjectScheduled = new Set<string>()
const autoFlowProjectLastQueuedAt = new Map<string, number>()
const FINAL_COMPOSE_QUEUE_CONCURRENCY = 1
const finalComposeQueue = new PQueue({ concurrency: FINAL_COMPOSE_QUEUE_CONCURRENCY })
import type { Product } from '../products/types'
import { cleanAiText, extractJsonObjectText, extractModelMessageContent } from './aiResponse'
import { downloadAtlasToFile } from './atlasRetry'
import { createCloneProjectWorkspaceService } from './projectWorkspace'
import { createCloneProductBindingService } from './productBinding'
import { createCloneStoryboardGridWorkflow } from './storyboardGridWorkflow'
import { now, fileExists, mapWithConcurrency, normalizeProductType } from './serviceUtils'
import { SCRIPT_VARIANT_AUTO_SELECT_THRESHOLD } from './scriptVariants'
import { buildAvoidScriptsPromptLines } from './scriptVariants'
import { videoProviderModel, imageProviderModel, videoProviderLabel, isImageTaskMapping, imageProviderName, isLocalMockTestMode } from './providerHelpers'
import { qualityCheckShot } from './assetMatching'
import { resolveEffectiveVideoTaskId, classifyShotVideoFailure, hasReachedShotVideoRetryLimit, AUTO_CLONE_VIDEO_RETRY_LIMIT, sanitizeVideoTaskId, isActiveShotVideoRemoteStatus, hasInvalidVideoTaskMapping, resolveShotVideoRemoteUrl, mapLegacyShotVideoStatus, isShotVideoAwaitingReplacementTask, isSupersededShotVideoTaskBinding, isCloudTerminalFailure, isMissingRemoteVideoTask, videoPollingTimeoutMessage, hasSucceededRemoteVideoResult, isRecoverableVideoStatus, computeShotVideoSubmissionFingerprint, isShotVideoSubmissionLocked, resolveShotRequestedVideoSize, resolveProjectVideoAspectRatio, buildShotVideoCreatingLockReason } from './shotVideoState'
import { normalizeStoredProductAnalysis } from './productText'
import { autoRunStoryboardVideosInFlight, resolveAutoRunModelIdentityId, finalComposeScheduled, ensureCloneFlowState, projectBlueprintShots, syncFinalCompose, markStepsStale, replaceProjectShot, selectedIdentityPack, autoRunStoryboardVideosKey, finalGateInFlight, gptFramesInFlight, gptFrameKey, patchWorkflowV2, assertAutoRunIdle, advanceAutoRunWorkflow, storyboardFrameSignature, rebuildProjectStoryboardFrames } from './autoRunWorkflow'
import { previewPipelinePatch, syncProjectBlueprintLayers, getShotVideoOutputMap, getEffectiveShotState, setProjectErrorContext, apifoxContextByCapability, pipelineStatusFromProject, buildProjectSummary, validateProjectReadyForFinalCompose } from './projectSummary'
import { resolveShotPromptProductType, storyboardPrimaryProductRefs, syncProjectSelectedIdentity, compactStoryboardImageRefs, resolveStoryboardReferenceModeForProject, resolveForcedModelSceneMode } from './storyboardReferences'
import { inferEarringLikePromptTarget, syncProjectBoundProductSnapshotFromLibrary, bindProjectProductFromLibrary, refreshProductCanonicalSourceFromLibrary, refreshProductAnalysisFromLibrary, assertStoryboardExtractionReady, getProjectComposeOptimizationPatch, getProjectComposeBodyUpgradePlan, collectCloneProductImageRefs, hasReusableBoundProductSnapshot } from './productSnapshot'
import { resolveStoryboardFrameSource, resolveShotVideoOrderedReferencePaths, writeNextRoundPromptPlanArtifact } from './requestPreview'
import { collectProjectProductReferenceImages, refreshGenerationQueueRuntime, resolveShotVideoOutput, syncShotVideoOutput, syncSegmentVideoOutput, patchQueueJobStatus, runVideoTaskPoolJob, getReadonlyProjectWithRuntime, reconcileRenderableShotsBeforeCompose, mergeProductRefsIntoShot } from './shotRuntime'
import { cloneProductMethods } from './serviceProduct'
import { cloneProjectMethods } from './serviceProject'
import { cloneScriptMethods } from './serviceScript'
import { cloneIdentityMethods } from './serviceIdentity'
import { cloneShotMethods } from './serviceShot'
import { cloneStoryboardMethods } from './serviceStoryboard'
import { cloneShotVideoMethods, runProjectShotVideoQualityGates } from './serviceShotVideo'
import { isShotVideoQualityGatePending } from './shotVideoQuality'
import { cloneSessionMethods } from './serviceSession'
export { __test_buildShotVideoPromptPreviewText, __test_buildNextRoundPromptPlanFromComposeReport } from './requestPreview'
export { buildStoryboardImageNegativePrompt } from './productText'
export { collectVariantAvoidScripts, buildAvoidScriptsPromptLines } from './scriptVariants'

export const SHOT_IMAGE_PROMPT_PREVIEW_SENTINEL = 'shot-image-prompt-2026-05-23-product-analysis-refresh-v10'
export const SHOT_VIDEO_PROMPT_PREVIEW_SENTINEL = 'shot-video-prompt-2026-05-23-rollback-fused-v7'
const storyboardVideoReconcileInFlight = new Set<string>()
const storyboardVideoReconcilePending = new Set<string>()
const shotVideoSyncInFlight = new Map<string, Promise<void>>()
const shotVideoCreateInFlight = new Map<string, Promise<CloneProject>>()
export const storyboardBatchVideoGenerationInFlight = new Map<string, Promise<any>>()
export const SHOT_VIDEO_SUBMISSION_LOCK_MS = 2 * 60 * 1000
const SHOT_VIDEO_MISSING_TASK_GRACE_MS = 10 * 60 * 1000
const SHOT_VIDEO_RECONCILE_RETRY_DELAY_MS = 5_000
let storyboardVideoReconcileTimer: NodeJS.Timeout | null = null

export function clearProjectRuntimeState(projectId: string) {
  const safeProjectId = String(projectId || '').trim()
  if (!safeProjectId) return
  storyboardVideoReconcilePending.delete(safeProjectId)
  storyboardVideoReconcileInFlight.delete(safeProjectId)
  autoRunStoryboardVideosInFlight.delete(safeProjectId)
  storyboardBatchVideoGenerationInFlight.delete(safeProjectId)
  for (const key of [...shotVideoSyncInFlight.keys()]) {
    if (key.startsWith(`${safeProjectId}:`)) shotVideoSyncInFlight.delete(key)
  }
  for (const key of [...shotVideoCreateInFlight.keys()]) {
    if (key.startsWith(`${safeProjectId}:`)) shotVideoCreateInFlight.delete(key)
  }
}

function isShotVideoSubmitStartedEvent(value: unknown) {
  const event = String(value ?? '').trim()
  return (
    event === 'segment_submit_started' ||
    event === 'storyboard_video_batch_submit_started' ||
    event === 'segment_submit_missing_task'
  )
}

function isShotVideoMissingTaskGraceActive(output: Partial<CloneShotVideoOutput> | undefined, currentTime = now()) {
  if (!output) return false
  const sourceEvent = String(output.sourceEvent || '').trim()
  if (sourceEvent !== 'segment_submit_missing_task' && sourceEvent !== 'segment_submit_started') return false
  const submissionStartedAt = Number(output.submissionStartedAt ?? 0)
  if (!submissionStartedAt) return false
  return currentTime - submissionStartedAt < SHOT_VIDEO_MISSING_TASK_GRACE_MS
}

export function resolveProjectIdentityGridProductType(project: CloneProject, fallback?: CloneProductType) {
  const candidates = [
    fallback,
    project.boundProductSnapshot?.productAnalysis?.category,
    project.boundProductSnapshot?.type,
    project.baseBlueprint?.productCategory,
    project.blueprint?.productCategory,
    project.baseBlueprint?.category,
    project.blueprint?.category,
    project.title,
  ]
  for (const item of candidates) {
    const normalized = normalizeProductType(item as any)
    if (normalized !== 'general') return normalized
  }
  const shotLike = project.blueprint?.shots?.find((shot) =>
    inferEarringLikePromptTarget({
      productType: shot.productType,
      visualDescription: shot.visualDescription,
      generationPrompt: shot.generationPrompt,
      actionDescription: shot.actionDescription,
      productFocus: shot.productFocus,
      materialNeed: shot.materialNeed,
      productIdentityText: shot.productIdentityText,
    }),
  )
  if (shotLike) return 'earrings'
  return normalizeProductType(fallback)
}

function shotVideoSyncKey(projectId: string, shotId: string, action: 'sync' | 'download') {
  return `${action}:${String(projectId || '').trim()}:${String(shotId || '').trim()}`
}

function shotVideoCreateKey(projectId: string, shotId: string) {
  return `submit:${String(projectId || '').trim()}:${String(shotId || '').trim()}`
}

export function storyboardBatchVideoGenerationKey(projectId: string) {
  return `storyboard-video-batch:${String(projectId || '').trim()}`
}

export function canStartBackgroundAutoRun(project: CloneProject) {
  if (project.runMode !== 'auto') return false
  if (!String(project.referenceVideoPath || '').trim()) return false
  if (!project.baseBlueprint?.shots?.length) return false
  if (!collectProjectProductReferenceImages(project).length) return false
  if (!resolveAutoRunModelIdentityId(project)) return false
  return true
}

/**
 * A model for an auto run that was started without one (AI 制片人, 下载复刻). The same product keeps
 * the model its earlier videos used; otherwise the model used most recently; otherwise the newest
 * finished model in the library.
 */
export function pickAutoRunModelIdentity(
  project: Pick<CloneProject, 'id' | 'productId' | 'boundProductSnapshot'>,
  library: ModelIdentityLibraryItem[],
  projects: Array<Pick<CloneProject, 'id' | 'updatedAt' | 'productId' | 'boundProductSnapshot' | 'selectedModelIdentityId' | 'selectedModelIdentitySnapshot'>>,
): ModelIdentityLibraryItem | null {
  const usable = library.filter((item) => item.status === 'done' && (item.imagePaths ?? []).some((path) => String(path || '').trim()))
  if (!usable.length) return null
  const byId = new Map(usable.map((item) => [item.id, item]))
  const productId = String(project.productId || project.boundProductSnapshot?.id || '').trim()
  const used = projects
    .filter((item) => item.id !== project.id)
    .map((item) => ({
      productId: String(item.productId || item.boundProductSnapshot?.id || '').trim(),
      model: byId.get(String(item.selectedModelIdentitySnapshot?.id || item.selectedModelIdentityId || '').trim()),
      at: Number(item.updatedAt || 0),
    }))
    .filter((item) => item.model)
    .sort((a, b) => b.at - a.at)
  const sameProduct = productId ? used.find((item) => item.productId === productId) : undefined
  return sameProduct?.model || used[0]?.model || [...usable].sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))[0]
}

export function isBackgroundAutoRunRecoverable(project: CloneProject) {
  if (project.runMode !== 'auto') return false
  // 另一端（网页 / 服务器）同步来、本机没动过的：可能那边正在跑，本机不能再跑一遍
  if (project.syncedUpdatedAt && project.syncedUpdatedAt === project.updatedAt) return false
  if (!String(project.referenceVideoPath || '').trim()) return false
  const autoFlow = ensureAutoFlowStatus(project)
  if (!autoFlow.enabled) return false
  if (!['running', 'idle'].includes(String(autoFlow.status || '').trim().toLowerCase())) return false
  if (project.finalCompose?.outputPath) return false
  const currentStage = String(autoFlow.currentStage || '').trim().toLowerCase()
  if (!currentStage) return false
  return (
    currentStage === 'reference_analysis' ||
    currentStage === 'script_generation' ||
    currentStage === 'identity_grid' ||
    currentStage === 'storyboard_design' ||
    currentStage === 'storyboard_videos' ||
    currentStage === 'final_compose'
  )
}

const heldProjects = new Map<string, () => void>()
onAutomationBack(() => {
  const waiting = [...heldProjects.values()]
  heldProjects.clear()
  for (const again of waiting) again()
})

async function dispatchBackgroundAutoRunIfReady(service: any, projectId: string, reason: string) {
  const latest = await cloneRepo.getProject(projectId)
  if (!latest || !canStartBackgroundAutoRun(latest)) return
  // 换人登录后不接着做别人的，换回来再排
  if (!mayStartJob({ createdAt: latest.createdAt, key: `clone:${projectId}` })) return void heldProjects.set(projectId, () => enqueueBackgroundAutoRunIfReady(service, projectId, reason))
  const productReferenceImagePaths = [...collectProjectProductReferenceImages(latest)]
  const selectedModelIdentityId = resolveAutoRunModelIdentityId(latest) || undefined
  console.log('[clone-debug] background-auto-run:ready', {
    cloneProjectId: latest.id,
    reason,
    productReferenceCount: productReferenceImagePaths.length,
    selectedModelIdentityId,
  })
  void service.autoRunCloneToStoryboardVideos({
    cloneProjectId: latest.id,
    variantCount: 3,
    productReferenceImagePaths,
    selectedModelIdentityId,
    autoBindModelPack: false,
  }).catch(async (error: any) => {
    const retryLatest = await cloneRepo.getProject(latest.id)
    if (!retryLatest) return
    const message = String(error?.message ?? error ?? '自动后台续跑失败').trim() || '自动后台续跑失败'
    retryLatest.lastError = message
    const currentStage =
      retryLatest.autoFlowStatus?.currentStage ||
      (retryLatest.finalCompose?.status === 'composing' || retryLatest.finalCompose?.status === 'failed' ? 'final_compose' : undefined) ||
      (shouldContinueAutoStoryboardVideos(retryLatest) ? 'storyboard_videos' : undefined) ||
      'script_generation'
    setAutoFlowStage(retryLatest, currentStage, 'failed', message)
    await cloneRepo.upsertProject(retryLatest)
    console.error('[clone-debug] background-auto-run:failed', {
      cloneProjectId: latest.id,
      reason,
      message,
    })
  })
}

export function enqueueBackgroundAutoRunIfReady(service: any, projectId: string, reason: string) {
  const safeProjectId = String(projectId || '').trim()
  if (!safeProjectId) return
  const currentTime = now()
  const lastQueuedAt = Number(autoFlowProjectLastQueuedAt.get(safeProjectId) ?? 0) || 0
  if (lastQueuedAt > 0 && currentTime - lastQueuedAt < AUTO_FLOW_PROJECT_REQUEUE_COOLDOWN_MS) {
    console.log('[clone-debug] background-auto-run:cooldown-skip', {
      cloneProjectId: safeProjectId,
      reason,
      cooldownMs: AUTO_FLOW_PROJECT_REQUEUE_COOLDOWN_MS,
      elapsedMs: currentTime - lastQueuedAt,
    })
    return
  }
  if (autoFlowProjectScheduled.has(safeProjectId)) {
    console.log('[clone-debug] background-auto-run:already-scheduled', {
      cloneProjectId: safeProjectId,
      reason,
      queueSize: autoFlowProjectQueue.size,
      queuePending: autoFlowProjectQueue.pending,
    })
    return
  }
  autoFlowProjectScheduled.add(safeProjectId)
  rememberJobMember(`clone:${safeProjectId}`)
  autoFlowProjectLastQueuedAt.set(safeProjectId, currentTime)
  void autoFlowProjectQueue
    .add(async () => {
      console.log('[clone-debug] background-auto-run:queue-start', {
        cloneProjectId: safeProjectId,
        reason,
        queueSize: autoFlowProjectQueue.size,
        queuePending: autoFlowProjectQueue.pending,
      })
      await withJobMember(`clone:${safeProjectId}`, () => dispatchBackgroundAutoRunIfReady(service, safeProjectId, reason))
    })
    .catch((error: any) => {
      console.error('[clone-debug] background-auto-run:queue-failed', {
        cloneProjectId: safeProjectId,
        reason,
        message: String(error?.message ?? error ?? 'unknown error'),
      })
    })
    .finally(() => {
      autoFlowProjectScheduled.delete(safeProjectId)
      console.log('[clone-debug] background-auto-run:queue-finish', {
        cloneProjectId: safeProjectId,
        reason,
        queueSize: autoFlowProjectQueue.size,
        queuePending: autoFlowProjectQueue.pending,
      })
    })
}

async function runFinalComposeWithGlobalQueue<T>(projectId: string, worker: () => Promise<T>): Promise<T> {
  const safeProjectId = String(projectId || '').trim()
  if (!safeProjectId) return await worker()
  if (finalComposeScheduled.has(safeProjectId)) {
    console.log('[clone-debug] final-compose:reuse-scheduled', {
      cloneProjectId: safeProjectId,
      queueSize: finalComposeQueue.size,
      queuePending: finalComposeQueue.pending,
    })
  }
  finalComposeScheduled.add(safeProjectId)
  try {
    const result = await finalComposeQueue.add(async () => {
      console.log('[clone-debug] final-compose:queue-start', {
        cloneProjectId: safeProjectId,
        queueSize: finalComposeQueue.size,
        queuePending: finalComposeQueue.pending,
      })
      return await worker()
    })
    if (result === undefined) {
      throw new Error(`final compose queue returned no result for ${safeProjectId}`)
    }
    return result
  } finally {
    finalComposeScheduled.delete(safeProjectId)
    console.log('[clone-debug] final-compose:queue-finish', {
      cloneProjectId: safeProjectId,
      queueSize: finalComposeQueue.size,
      queuePending: finalComposeQueue.pending,
    })
  }
}

function dispatchShotVideoBackgroundSync(input: {
  projectId: string
  shotId: string
  action: 'sync' | 'download'
}) {
  const key = shotVideoSyncKey(input.projectId, input.shotId, input.action)
  const existing = shotVideoSyncInFlight.get(key)
  if (existing) return existing
  const task = (async () => {
    const currentProject = await cloneRepo.getProject(input.projectId)
    if (!currentProject?.blueprint) return
    ensureCloneFlowState(currentProject)
    const currentShot = currentProject.blueprint.shots.find((item) => item.id === input.shotId)
    if (!currentShot) return
    await continueShotVideoResultFlow({
      project: currentProject,
      shot: currentShot,
      allowFailed: true,
    })
    await refreshGenerationQueueRuntime(input.projectId)
  })()
    .catch((error) => {
      console.warn('[clone-debug] shot-video-background-sync:failed', {
        projectId: input.projectId,
        shotId: input.shotId,
        action: input.action,
        message: String((error as any)?.message ?? error ?? ''),
      })
    })
    .finally(() => {
      shotVideoSyncInFlight.delete(key)
    })
  shotVideoSyncInFlight.set(key, task)
  return task
}

function normalizeVideoShotStatus(value: unknown) {
  const status = String(value ?? '').trim().toLowerCase()
  if (status === 'success' || status === 'completed') return 'done'
  if (
    status === 'done' ||
    status === 'submitting' ||
    status === 'remote_pending' ||
    status === 'remote_succeeded_pending_download' ||
    status === 'failed_retryable' ||
    status === 'failed_terminal' ||
    status === 'failed' ||
    status === 'pending' ||
    status === 'generating' ||
    status === 'idle' ||
    status === 'creating' ||
    status === 'remote_running' ||
    status === 'polling_timeout' ||
    status === 'downloading'
  )
    return status
  return 'pending'
}

export function hasPendingRemoteStoryboardVideoWork(project: CloneProject) {
  const shots = projectBlueprintShots(project)
  return shots.some((shot) => {
    const output = resolveShotVideoOutput(project, shot)
    if (String(output.videoPath || output.localPath || shot.generatedClipPath || '').trim()) return false
    const status = String(output.status || '').trim().toLowerCase()
    const taskId = resolveEffectiveVideoTaskId(output.taskId, shot.generatedTaskId)
    const retryCount = Number(output.retryCount ?? shot.retryCount ?? 0)
    const failureType = classifyShotVideoFailure({
      status: output.status,
      taskId: taskId || undefined,
      error: output.error || shot.error,
      videoUrl: output.videoUrl,
    })
    const pendingRemoteState = resolvePendingRemoteState(output.remoteStatus, output.remoteRaw)
    if (status === 'remote_succeeded_pending_download' || status === 'downloading') {
      return Boolean(String(output.videoUrl || '').trim()) || Boolean(taskId)
    }
    if (
      status === 'idle' ||
      status === 'remote_running' ||
      status === 'remote_pending' ||
      status === 'submitting' ||
      status === 'failed_retryable'
    ) {
      if (status === 'failed_retryable' && hasReachedShotVideoRetryLimit(retryCount)) return false
      return Boolean(taskId)
    }
    if (
      status === 'failed_terminal' &&
      failureType === 'missing_task' &&
      pendingRemoteState &&
      isShotVideoSubmitStartedEvent(output.sourceEvent)
    ) {
      return true
    }
    return false
  })
}

function shouldKeepStoryboardVideoAutoRecoveryRunning(project: CloneProject) {
  if (!project?.blueprint) return false
  if (hasPendingRemoteStoryboardVideoWork(project)) return true
  const autoFlow = ensureAutoFlowStatus(project)
  return autoFlow.status === 'running' && autoFlow.currentStage === 'storyboard_videos'
}

export async function scheduleStartupCloneAutoFlowRecovery(service: any, project: CloneProject, delayMs: number, reason: string) {
  const run = async () => {
    const latest = await cloneRepo.getProject(project.id)
    if (!latest) return
    ensureCloneFlowState(latest)
    if (hasPendingRemoteStoryboardVideoWork(latest)) {
      console.log('[clone-debug] startup-resume-shot-video-schedule', {
        cloneProjectId: latest.id,
        delayMs,
        reason,
      })
      scheduleRemoteStoryboardVideoReconcile(latest.id, 0)
      return
    }
    if (!isBackgroundAutoRunRecoverable(latest)) return
    if (!canStartBackgroundAutoRun(latest)) return
    console.log('[clone-debug] startup-resume-auto-flow-dispatch', {
      cloneProjectId: latest.id,
      delayMs,
      reason,
      currentStage: latest.autoFlowStatus?.currentStage,
      autoFlowStatus: latest.autoFlowStatus?.status,
    })
    enqueueBackgroundAutoRunIfReady(service, latest.id, reason)
  }

  if (delayMs <= 0) {
    void run().catch((error: any) => {
      console.error('[clone-debug] startup-resume-auto-flow-failed', {
        cloneProjectId: project.id,
        reason,
        message: String(error?.message ?? error ?? 'unknown error'),
      })
    })
    return
  }

  setTimeout(() => {
    void run().catch((error: any) => {
      console.error('[clone-debug] startup-resume-auto-flow-failed', {
        cloneProjectId: project.id,
        reason,
        message: String(error?.message ?? error ?? 'unknown error'),
      })
    })
  }, delayMs)
}

export function isCompletedVideoShotStatus(value: unknown) {
  return ['done', 'success', 'completed'].includes(String(value ?? '').trim().toLowerCase())
}

function pendingRemoteStateFromStatus(status: unknown) {
  const normalized = String(status ?? '').trim().toLowerCase()
  if (!normalized) return ''
  if (['created', 'queued', 'pending', 'submitted'].includes(normalized)) return 'remote_pending'
  if (['processing', 'running', 'in_progress', 'in-progress'].includes(normalized)) return 'remote_running'
  return ''
}

function resolvePendingRemoteState(remoteStatus?: unknown, remoteRaw?: any) {
  return (
    pendingRemoteStateFromStatus(remoteStatus) ||
    pendingRemoteStateFromStatus(remoteRaw?.status) ||
    pendingRemoteStateFromStatus(remoteRaw?.data?.status) ||
    ''
  )
}

function pickRecoverableTaskHandle(raw: any) {
  const directDataValue =
    typeof raw?.data === 'string' || typeof raw?.data === 'number'
      ? String(raw.data).trim()
      : ''
  const candidates = [
    directDataValue,
    raw?.data?.task_uuid,
    raw?.data?.taskUuid,
    raw?.data?.task_id,
    raw?.data?.taskId,
    raw?.data?.task?.uuid,
    raw?.data?.task?.id,
    raw?.data?.task?.task_id,
    raw?.data?.task?.taskId,
    raw?.data?.record_id,
    raw?.data?.recordId,
    raw?.data?.uuid,
    raw?.data?.trace_id,
    raw?.data?.traceId,
    raw?.data?.job_id,
    raw?.data?.jobId,
    raw?.data?.prediction_id,
    raw?.data?.predictionId,
    raw?.data?.prediction?.uuid,
    raw?.data?.prediction?.id,
    raw?.data?.prediction?.task_id,
    raw?.data?.prediction?.taskId,
    raw?.data?.result?.uuid,
    raw?.data?.result?.id,
    raw?.data?.result?.task_id,
    raw?.data?.result?.taskId,
    raw?.data?.video_id,
    raw?.data?.videoId,
    raw?.data?.request_id,
    raw?.data?.requestId,
    raw?.data?.id,
    raw?.task?.uuid,
    raw?.task?.id,
    raw?.task?.task_id,
    raw?.task?.taskId,
    raw?.record_id,
    raw?.recordId,
    raw?.trace_id,
    raw?.traceId,
    raw?.job_id,
    raw?.jobId,
    raw?.prediction_id,
    raw?.predictionId,
    raw?.prediction?.uuid,
    raw?.prediction?.id,
    raw?.prediction?.task_id,
    raw?.prediction?.taskId,
    raw?.result?.uuid,
    raw?.result?.id,
    raw?.result?.task_id,
    raw?.result?.taskId,
    raw?.video_id,
    raw?.videoId,
    raw?.task_id,
    raw?.taskId,
    raw?.request_id,
    raw?.requestId,
    raw?.uuid,
    raw?.id,
  ]
  for (const candidate of candidates) {
    const taskHandle = String(candidate ?? '').trim()
    if (taskHandle) return taskHandle
  }
  return ''
}

function isShotVideoLocalPreconditionError(error: unknown) {
  const message = String(error ?? '').trim()
  if (!message) return false
  return (
    message.includes('[未提交视频模型请求]') ||
    message.includes('请先上传产品参考图') ||
    message.includes('填写产品锁定信息') ||
    message.includes('缺少首帧') ||
    message.includes('缺少尾帧') ||
    message.includes('高质量模式缺少尾帧')
  )
}

export const AUTO_CLONE_IMAGE_RETRY_LIMIT = 2

export type GenerateGptShotFramesInput = {
  cloneProjectId: string
  shotId: string
  which?: 'start' | 'end' | 'both'
  forceRegenerate?: boolean
  selectedModelIdentityId?: string
  productReferenceImagePaths?: string[]
  imageProviderPrimary?: ImageProviderName
  openaiApiKey?: string
  openaiImageModel?: string
  openaiImageQuality?: 'low' | 'medium' | 'high'
  klingApiKey?: string
  klingHost?: string
  klingImageModel?: string
  grsaiApiKey?: string
  grsaiHost?: string
  grsaiImageModel?: string
  imageProviderCredentials?: Partial<ModelCredentials>
}
const AUTO_CLONE_VIDEO_IDLE_HEARTBEAT_THRESHOLD = 3

function ensureAutoFlowStatus(project: CloneProject) {
  project.autoFlowStatus ??= {
    enabled: false,
    targetStage: 'final_compose',
    status: 'idle',
    imageRetryLimit: AUTO_CLONE_IMAGE_RETRY_LIMIT,
    videoRetryLimit: AUTO_CLONE_VIDEO_RETRY_LIMIT,
  }
  if (!project.autoFlowStatus.imageRetryLimit) project.autoFlowStatus.imageRetryLimit = AUTO_CLONE_IMAGE_RETRY_LIMIT
  if (!project.autoFlowStatus.videoRetryLimit) project.autoFlowStatus.videoRetryLimit = AUTO_CLONE_VIDEO_RETRY_LIMIT
  return project.autoFlowStatus
}

function setAutoFlowStage(
  project: CloneProject,
  stage: NonNullable<CloneProject['autoFlowStatus']>['currentStage'],
  status?: NonNullable<CloneProject['autoFlowStatus']>['status'],
  summary?: string,
) {
  const autoFlow = ensureAutoFlowStatus(project)
  autoFlow.enabled = true
  autoFlow.targetStage = project.runMode === 'auto' ? 'final_compose' : 'storyboard_videos'
  autoFlow.currentStage = stage
  if (status) autoFlow.status = status
  if (summary !== undefined) autoFlow.lastSummary = summary || undefined
  if (status === 'running') autoFlow.lastStartedAt = now()
  if (status === 'done' || status === 'partial_failed' || status === 'failed') autoFlow.lastCompletedAt = now()
}

function shouldContinueAutoStoryboardVideos(project: CloneProject | null | undefined) {
  if (!project?.autoFlowStatus) return false
  if (project.autoFlowStatus.status !== 'running') return false
  if (project.autoFlowStatus.currentStage !== 'storyboard_videos') return false
  const outputs = Array.isArray(project.shotVideoOutputs) ? project.shotVideoOutputs : []
  return outputs.some((item) => {
    const status = String(item.status || '').trim().toLowerCase()
    const pendingRemoteState = resolvePendingRemoteState(item.remoteStatus, item.remoteRaw)
    const failureType = classifyShotVideoFailure({
      status: item.status,
      taskId: item.taskId,
      error: item.error,
      videoUrl: item.videoUrl,
    })
    return !String(item.videoPath || '').trim() && (
      status === 'submitting' ||
      status === 'remote_pending' ||
      status === 'creating' ||
      status === 'generating' ||
      status === 'remote_running' ||
      status === 'remote_succeeded_pending_download' ||
      status === 'downloading' ||
      status === 'failed_retryable' ||
      status === 'polling_timeout' ||
      status === 'failed' ||
      (
        status === 'failed_terminal' &&
        failureType === 'missing_task' &&
        pendingRemoteState &&
        isShotVideoSubmitStartedEvent(item.sourceEvent)
      )
    )
  })
}

function buildAutoStoryboardHeartbeatSignature(input: {
  done: number
  failed: number
  pending: number
  submitActive: number
  pollActive: number
  downloadActive: number
}) {
  return [
    input.done,
    input.failed,
    input.pending,
    input.submitActive,
    input.pollActive,
    input.downloadActive,
  ].join(':')
}

function applyAutoStoryboardHeartbeat(project: CloneProject, input: {
  done: number
  failed: number
  pending: number
  submitActive: number
  pollActive: number
  downloadActive: number
}) {
  const autoFlow = ensureAutoFlowStatus(project)
  const signature = buildAutoStoryboardHeartbeatSignature(input)
  const previousSignature = String(autoFlow.lastProgressSignature || '').trim()
  const changed = previousSignature !== signature
  autoFlow.lastHeartbeatAt = now()
  autoFlow.lastProgressSignature = signature
  if (changed) {
    autoFlow.lastProgressAt = autoFlow.lastHeartbeatAt
    autoFlow.idleHeartbeatCount = 0
  } else {
    autoFlow.idleHeartbeatCount = Number(autoFlow.idleHeartbeatCount ?? 0) + 1
  }
  return {
    changed,
    idleHeartbeatCount: Number(autoFlow.idleHeartbeatCount ?? 0),
    lastProgressAt: autoFlow.lastProgressAt,
    lastHeartbeatAt: autoFlow.lastHeartbeatAt,
  }
}

async function kickAutoStoryboardVideoRecovery(projectId: string) {
  const latest = await cloneRepo.getProject(projectId)
  if (!latest?.blueprint) return latest
  const pendingShots = projectBlueprintShots(latest)
    .filter((shot) => {
      const output = resolveShotVideoOutput(latest, shot)
      if (String(output.videoPath || '').trim()) return false
      return Boolean(resolveEffectiveVideoTaskId(output.taskId, shot.generatedTaskId))
    })
    .sort((a, b) => {
      const aOutput = resolveShotVideoOutput(latest, a)
      const bOutput = resolveShotVideoOutput(latest, b)
      const rank = (status: string) => {
        const normalized = String(status || '').trim().toLowerCase()
        if (normalized === 'downloading') return 0
        if (normalized === 'remote_succeeded_pending_download') return 1
        if (normalized === 'failed_retryable' || normalized === 'polling_timeout') return 2
        if (normalized === 'remote_running' || normalized === 'remote_pending' || normalized === 'submitting' || normalized === 'generating') return 3
        return 4
      }
      const aRank = rank(String(aOutput.status || ''))
      const bRank = rank(String(bOutput.status || ''))
      if (aRank !== bRank) return aRank - bRank
      return Number(a.index || 0) - Number(b.index || 0)
    })
  console.log('[clone-debug] shot-video-auto-recovery:kick', {
    projectId,
    pendingShotIds: pendingShots.slice(0, 6).map((shot) => {
      const output = resolveShotVideoOutput(latest, shot)
      return {
        shotId: shot.id,
        status: output.status,
        taskId: resolveEffectiveVideoTaskId(output.taskId, shot.generatedTaskId) || undefined,
        hasVideoUrl: Boolean(String(output.videoUrl || '').trim()),
      }
    }),
  })
  for (const shot of pendingShots.slice(0, 6)) {
    await ensureShotVideoState(projectId, shot.id, 'recover_if_possible')
  }
  return await refreshGenerationQueueRuntime(projectId)
}

const WORKFLOW_V2_STEPS: CloneWorkflowV2Step[] = [
  'reference_analysis',
  'script_generation',
  'identity_grid',
  'storyboard_design',
  'storyboard_videos',
  'final_compose',
]

async function cleanupCloneOutputArtifacts(input: {
  outputDir?: string
  keepVideoPath?: string
  keepReportPath?: string
}) {
  const outputDir = String(input.outputDir || '').trim()
  if (!outputDir) return
  const keepVideoPath = String(input.keepVideoPath || '').trim()
  const keepReportPath = String(input.keepReportPath || '').trim()
  let entries: Array<{ name: string; isDirectory: () => boolean; isFile: () => boolean }>
  try {
    entries = (await readdir(outputDir, { withFileTypes: true })) as Array<{
      name: string
      isDirectory: () => boolean
      isFile: () => boolean
    }>
  } catch {
    return
  }
  for (const entry of entries) {
    const fullPath = join(outputDir, entry.name)
    if (entry.isDirectory()) {
      if (/^job_\d+_try_\d+$/i.test(entry.name)) {
        try {
          await rm(fullPath, { recursive: true, force: true })
        } catch {}
      }
      continue
    }
    if (!entry.isFile()) continue
    if (keepVideoPath && fullPath === keepVideoPath) continue
    if (keepReportPath && fullPath === keepReportPath) continue
    if (/^viral_clone_\d+.*\.mp4$/i.test(entry.name)) {
      try {
        await rm(fullPath, { force: true })
      } catch {}
    }
  }
}

function appendShotVideoSubmissionAuditLog(
  project: CloneProject,
  entry: Omit<CloneShotVideoSubmissionAuditLog, 'id' | 'createdAt'> & { createdAt?: number },
) {
  ensureCloneFlowState(project)
  const queue = (project.generationQueue ||= createCloneGenerationQueue(project))
  const current = Array.isArray(queue.submissionAuditLogs) ? queue.submissionAuditLogs : []
  queue.submissionAuditLogs = [
    {
      id: randomUUID(),
      createdAt: Number(entry.createdAt ?? now()) || now(),
      ...entry,
    },
    ...current,
  ].slice(0, 200)
  return queue.submissionAuditLogs
}

export function resetFinalComposeArtifacts(project: CloneProject, reason?: string) {
  ensureCloneFlowState(project)
  syncFinalCompose(project, { status: 'idle', error: reason || undefined })
  // syncFinalCompose 会沿用旧成片，这里要真的清掉，否则改了分镜仍显示旧成片
  project.finalCompose = { ...project.finalCompose!, outputPath: undefined, coverImagePath: undefined, subtitleOverlay: undefined }
  markStepsStale(project, ['final_compose'])
  previewPipelinePatch(project, {
    status: 'idle',
    previewOutputPath: undefined,
    previewReportPath: undefined,
    foregroundPlanId: undefined,
    remainingPlanIds: [],
    lastError: reason || undefined,
  })
  return project
}

export async function ensureVideoCoverImage(videoPath?: string) {
  const source = String(videoPath || '').trim()
  if (!source) return undefined
  return (await generateThumbnailJpg({ filePath: source, atSec: 1 })) || undefined
}

function gridTypeForCount(count: number): 'grid-6' | 'grid-9' {
  return count <= 6 ? 'grid-6' : 'grid-9'
}

export async function generateWholeScriptVariantsWithAi(input: {
  credentials: ModelCredentials
  locale: CloneLocale
  shots: ShotSpec[]
  variantCount: number
  modelIdentity?: { name?: string; imagePaths?: string[]; description?: string }
  productReferenceImagePaths?: string[]
  productAnalysisText?: string
  /** Scripts already produced from the same reference; new variants must not repeat their angle. */
  avoidScripts?: Array<{ title: string; summary: string }>
}) {
  const key = String(input.credentials.grsaiApiKey || '').trim()
  if (!key) throw new Error('未配置 GRS.AI API Key，无法生成整片脚本变体')
  const host = String(input.credentials.grsaiHost || 'https://grsaiapi.com').trim().replace(/\/+$/, '') || 'https://grsaiapi.com'
  const model = String(input.credentials.grsaiAnalysisModel || 'gemini-3.1-pro').trim() || 'gemini-3.1-pro'
  const orderedShots = [...input.shots].sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
  const sourceScript = orderedShots
    .map((shot, idx) => {
      return JSON.stringify({
        shotId: shot.id,
        shotIndex: idx,
        timeRange: `${Number(shot.startSec || 0).toFixed(1)}s-${Number(shot.endSec ?? Number(shot.startSec || 0) + Number(shot.durationSec || 0)).toFixed(1)}s`,
        scriptRole: shot.scriptRole || 'unknown',
        scriptText: String(shot.scriptText || '').trim(),
        visualDescription: String(shot.visualDescription || '').trim(),
        actionDescription: String(shot.actionDescription || '').trim(),
        cameraDescription: String(shot.cameraDescription || '').trim(),
        generationPrompt: String(shot.generationPrompt || '').trim(),
      })
    })
    .join('\n')
  const assetContext = JSON.stringify({
    modelName: String(input.modelIdentity?.name || '').trim(),
    modelImageCount: Number(input.modelIdentity?.imagePaths?.length ?? 0),
    modelDescription: String(input.modelIdentity?.description || '').trim(),
    productImageCount: Number(input.productReferenceImagePaths?.length ?? 0),
    productAnalysis: String(input.productAnalysisText || '').trim(),
  })
  const prompt = [
    prependSilentCommercialGlobalRule(['You are an elite TikTok ecommerce script strategist.'], 400),
    'Generate multiple full-video script variants for the same product video blueprint.',
    'Output language: English.',
    `Variant count: ${input.variantCount}.`,
    'The reconstructed source shots below are the base script. Every variant should stay generally aligned to them shot by shot.',
    'Every variant must keep shot order unchanged and output per-shot time-range script content.',
    'Do not change shot count. Do not change shot order. Keep the role and broad purpose of each shot generally consistent.',
    'Each shotScripts item must explicitly describe only camera guidance in natural English, for example "0.0s-3.0s Close-up shot. Camera slowly zooms in. No angle change."',
    'Every single shot must be 8.0 seconds or shorter. Never output any shot longer than 8 seconds.',
    'If a source beat feels longer than 8 seconds, split it into finer consecutive sub-shots while keeping the same story logic and shot order.',
    'Allow noticeable but still related variation in wording, hook tone, selling emphasis order, transition phrasing, CTA phrasing, and micro-level presentation details.',
    'You may adjust per-shot expression, focus point, and descriptive detail as long as the whole variant still feels like the same product video idea.',
    'Do not rewrite the video into a completely different concept. Do not replace the product category, the model-presented context, or the overall shot sequence.',
    'Script is only for camera guidance. Script cannot modify objects, model pose, product structure, or scene layout.',
    'Keep motion clearly visible inside each shot. Use gentle camera movement plus one small natural action beat early in the shot, while keeping product structure and identity stable.',
    'visualDescription, actionDescription, cameraDescription, and generationPrompt should stay broadly aligned with the corresponding source shot, but they do not need to be near-identical.',
    'You must incorporate the bound model identity and product reference context when generating the variants.',
    'This is for product selling and visual demonstration. Keep human presence subordinate to product display.',
    'Do not remove shots. Do not add watermark, logo, subtitles, platform UI, or unrelated branding.',
    'Each shotScripts item must stay within its own time range, and that time range itself must not exceed 8 seconds.',
    'All `scriptText` values must be English only. Do not output Chinese or Vietnamese in `scriptText`.',
    'Return JSON only.',
    'JSON shape:',
    '{"variants":[{"title":"","summary":"","reason":"","score":8.6,"shotScripts":[{"shotId":"","shotIndex":0,"timeRange":"0.0s-3.0s","scriptText":"","scriptRole":"hook","visualDescription":"","actionDescription":"","cameraDescription":"","generationPrompt":""}]}]}',
    ...buildAvoidScriptsPromptLines(input.avoidScripts),
    'Bound asset context:',
    assetContext,
    'Source shots:',
    sourceScript,
  ].join('\n')

  if (input.credentials.chatProviderPrimary === 'apifox_hub') {
    const apifox = await generateChatCompletion({
      credentials: input.credentials,
      system: 'You are a strict JSON-only full-video script variant generator.',
      prompt,
    })
    if (!apifox.content) throw new Error(`整片脚本变体生成失败。provider=${apifox.provider} model=${apifox.model} response为空`)
    const jsonText = extractJsonObjectText(apifox.content)
    let parsed: any
    try {
      parsed = JSON.parse(jsonText)
    } catch (error: any) {
      throw new Error(
        `整片脚本变体解析失败。provider=${apifox.provider} model=${apifox.model} endpointStyle=${apifox.endpointStyle} response=${cleanAiText(apifox.content).slice(0, 320)} reason=${String(error?.message || error)}`,
      )
    }
    const rawVariants = Array.isArray(parsed?.variants) ? parsed.variants : []
    if (!rawVariants.length) {
      throw new Error(`整片脚本变体结果为空。provider=${apifox.provider} model=${apifox.model} response=${cleanAiText(apifox.content).slice(0, 320)}`)
    }
    return rawVariants.map((item: any, index: number) => ({
      id: randomUUID(),
      title: String(item?.title || `脚本变体 ${index + 1}`).trim(),
      summary: String(item?.summary || '').trim(),
      reason: String(item?.reason || '').trim(),
      score: Number(item?.score || 0) || 0,
      shotScripts: Array.isArray(item?.shotScripts) ? item.shotScripts : [],
    }))
  }

  const res = await fetchChat(`${host}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model,
      stream: false,
      temperature: 0.7,
      messages: [
        { role: 'system', content: 'You are a strict JSON-only full-video script variant generator.' },
        { role: 'user', content: prompt },
      ],
    }),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`整片脚本变体生成失败 HTTP ${res.status}: ${text.slice(0, 500)}`)
  const content = extractModelMessageContent(text)
  const jsonText = extractJsonObjectText(content)
  let parsed: any
  try {
    parsed = JSON.parse(jsonText)
  } catch (error: any) {
    throw new Error(`整片脚本变体解析失败。provider=grsai model=${model} response=${cleanAiText(content).slice(0, 320)} reason=${String(error?.message || error)}`)
  }
  const rawVariants = Array.isArray(parsed?.variants) ? parsed.variants : []
  if (!rawVariants.length) throw new Error(`整片脚本变体结果为空。provider=grsai model=${model} response=${cleanAiText(content).slice(0, 320)}`)
  return rawVariants.map((item: any, index: number) => ({
    id: randomUUID(),
    title: String(item?.title || `脚本变体 ${index + 1}`).trim(),
    summary: String(item?.summary || '').trim(),
    reason: String(item?.reason || '').trim(),
    score: Number(item?.score || 0) || 0,
    shotScripts: Array.isArray(item?.shotScripts) ? item.shotScripts : [],
  }))
}

async function cropStoryboardGridBatch(input: {
  sourcePath: string
  outDir: string
  batchId: string
  shotIds: string[]
  gridType: 'grid-6' | 'grid-9'
}) {
  const meta = await probeMedia(input.sourcePath)
  const width = Math.max(1, Number(meta.width || 0))
  const height = Math.max(1, Number(meta.height || 0))
  const cols = 3
  const rows = input.gridType === 'grid-6' ? 2 : 3
  const gutter = Math.max(0, Math.round(Math.min(width, height) * 0.008))
  const cellWidth = Math.floor((width - gutter * (cols - 1)) / cols)
  const cellHeight = Math.floor((height - gutter * (rows - 1)) / rows)
  const outputs: string[] = []
  await mkdir(input.outDir, { recursive: true })
  for (let index = 0; index < input.shotIds.length; index += 1) {
    const col = index % cols
    const row = Math.floor(index / cols)
    const x = col * (cellWidth + gutter)
    const y = row * (cellHeight + gutter)
    const outPath = join(input.outDir, `${input.batchId}_frame_${index + 1}.png`)
    await new Promise<void>((resolve, reject) => {
      const exe = getFfmpegExecutable()
      const args = [
        '-y',
        '-i',
        input.sourcePath,
        '-frames:v',
        '1',
        '-vf',
        `crop=${cellWidth}:${cellHeight}:${x}:${y},scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920`,
        outPath,
      ]
      const child = spawnMedia(exe, args, { windowsHide: true })
      let stderr = ''
      child.stderr.on('data', (c: Buffer) => {
        stderr += c.toString('utf8')
      })
      child.on('error', reject)
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(stderr || `ffmpeg crop failed: ${code}`))))
    })
    outputs.push(outPath)
  }
  return outputs
}

export async function checkLocalTaskStatus(input: {
  project: CloneProject
  shot: ShotSpec
}) {
  const existingOutput = input.project.shotVideoOutputs?.find((item) => item.shotId === input.shot.id)
  const shotStatus = String(input.shot.status || '').trim().toLowerCase()
  const outputStatus = String(existingOutput?.status || '').trim().toLowerCase()
  const pendingRemoteState = resolvePendingRemoteState(existingOutput?.remoteStatus, existingOutput?.remoteRaw)
  const allowShotClipReuse = shotStatus !== 'generating' && outputStatus !== 'submitting'
  if (existingOutput && isImageTaskMapping(existingOutput.taskId, existingOutput.provider, existingOutput.model)) {
    syncShotVideoOutput(input.project, {
      ...existingOutput,
      taskId: undefined,
      provider: undefined,
      model: undefined,
      status: 'idle',
      error: undefined,
      updatedAt: now(),
    })
  }
  const effectiveTaskId = resolveEffectiveVideoTaskId(existingOutput?.taskId, input.shot.generatedTaskId)
  const managedSceneVideoPath = join(getAppPaths().dataDir, 'viral-clone', input.project.id, 'scene_videos', `${input.shot.id}.mp4`)
  const managedShotVideoPath = join(getAppPaths().dataDir, 'viral-clone', input.project.id, 'shots', input.shot.id, 'generated_clip.mp4')
  const existingManagedVideoPath = String(existingOutput?.videoPath || existingOutput?.localPath || '').trim()
  const hasManagedCompletedArtifact =
    existingManagedVideoPath === managedSceneVideoPath || existingManagedVideoPath === managedShotVideoPath
  const shouldBlockLocalReuseDuringCurrentDownload =
    Boolean(effectiveTaskId) &&
    (outputStatus === 'downloading' || outputStatus === 'remote_succeeded_pending_download') &&
    Boolean(String(existingOutput?.videoUrl || '').trim()) &&
    !hasManagedCompletedArtifact
  const shouldBlockLocalReuseDuringPendingRemoteTask =
    Boolean(effectiveTaskId) &&
    Boolean(pendingRemoteState) &&
    (
      Boolean(existingOutput?.previousTaskIds?.length) ||
      Boolean(existingOutput?.submissionStartedAt) ||
      Boolean(existingOutput?.submissionLockedUntil) ||
      outputStatus === 'done'
    )
  const shouldBlockLocalReuseDuringForcedReplacementWindow =
    Boolean(effectiveTaskId) &&
    (
      Boolean(existingOutput?.previousTaskIds?.length) ||
      Boolean(existingOutput?.submissionStartedAt) ||
      Boolean(existingOutput?.submissionLockedUntil)
    ) &&
    (
      shotStatus === 'generating' ||
      outputStatus === 'submitting' ||
      outputStatus === 'remote_pending' ||
      outputStatus === 'remote_running' ||
      outputStatus === 'downloading' ||
      outputStatus === 'remote_succeeded_pending_download' ||
      outputStatus === 'done'
    )
  const shouldBlockLegacyLocalReuse =
    Boolean(effectiveTaskId) &&
    isActiveShotVideoRemoteStatus(outputStatus || shotStatus) &&
    Boolean(existingOutput?.previousTaskIds?.length)
  if (
    shouldBlockLegacyLocalReuse ||
    shouldBlockLocalReuseDuringPendingRemoteTask ||
    shouldBlockLocalReuseDuringForcedReplacementWindow
  ) {
    return { skip: false as const }
  }
  const existingVideoPath = shouldBlockLegacyLocalReuse
    ? ''
    : shouldBlockLocalReuseDuringCurrentDownload
    ? ''
    : String(existingOutput?.videoPath || (allowShotClipReuse ? input.shot.generatedClipPath : '') || '').trim()
  if (existingVideoPath && (await fileExists(existingVideoPath))) {
    try {
      const fileStat = await stat(existingVideoPath)
      if (fileStat.isFile() && fileStat.size > 0) {
        return {
          skip: true as const,
          status: 'done' as const,
          videoPath: existingVideoPath,
          taskId: resolveEffectiveVideoTaskId(existingOutput?.taskId, input.shot.generatedTaskId) || undefined,
        }
      }
    } catch {}
  }
  const shouldSkipManagedArtifactReuse =
    shouldBlockLegacyLocalReuse ||
    shouldBlockLocalReuseDuringPendingRemoteTask ||
    shouldBlockLocalReuseDuringForcedReplacementWindow ||
    shouldBlockLocalReuseDuringCurrentDownload
  if (shouldSkipManagedArtifactReuse) {
    return { skip: false as const }
  }
  try {
    const fileStat = await stat(managedSceneVideoPath)
    if (fileStat.isFile() && fileStat.size > 0) {
      return {
        skip: true as const,
        status: 'done' as const,
        videoPath: managedSceneVideoPath,
        taskId: resolveEffectiveVideoTaskId(existingOutput?.taskId, input.shot.generatedTaskId) || undefined,
      }
    }
  } catch {}
  try {
    const fileStat = await stat(managedShotVideoPath)
    if (fileStat.isFile() && fileStat.size > 0) {
      return {
        skip: true as const,
        status: 'done' as const,
        videoPath: managedShotVideoPath,
        taskId: resolveEffectiveVideoTaskId(existingOutput?.taskId, input.shot.generatedTaskId) || undefined,
      }
    }
  } catch {}
  return { skip: false as const }
}

export function clearInvalidVideoTaskMapping(project: CloneProject, shot: ShotSpec, reason: string) {
  if (!hasInvalidVideoTaskMapping(resolveShotVideoOutput(project, shot), shot)) return project
  console.log('[clone-debug] clear-invalid-video-task-mapping', {
    projectId: project.id,
    shotId: shot.id,
    taskId: shot.generatedTaskId,
    provider: shot.generatedProvider,
    model: shot.generatedModel,
    reason,
  })
  replaceProjectShot(project, shot.id, {
    generatedTaskId: undefined,
    generatedProvider: undefined,
    generatedModel: undefined,
    generatedClipPath: undefined,
    generatedSource: undefined,
    error: '',
    status: 'ready',
  })
  syncSegmentVideoOutput(project, shot, {
    taskId: undefined,
    provider: undefined,
    model: undefined,
    endpointStyle: undefined,
    requestCapability: undefined,
    remoteStatus: undefined,
    remoteRaw: undefined,
    videoUrl: undefined,
    videoPath: undefined,
    localPath: undefined,
    error: undefined,
    status: 'idle',
    updatedAt: now(),
  })
  return project
}

async function normalizeShotVideoState(project: CloneProject, shot: ShotSpec) {
  const output = resolveShotVideoOutput(project, shot)
  const outputStatus = String(output.status || '').trim().toLowerCase()
  const effectiveTaskId = resolveEffectiveVideoTaskId(output.taskId, shot.generatedTaskId)
  const managedSceneVideoPath = join(getAppPaths().dataDir, 'viral-clone', project.id, 'scene_videos', `${shot.id}.mp4`)
  const managedShotVideoPath = join(getAppPaths().dataDir, 'viral-clone', project.id, 'shots', shot.id, 'generated_clip.mp4')
  const pendingRemoteState = resolvePendingRemoteState(output.remoteStatus, output.remoteRaw)
  const remoteRaw = (output.remoteRaw ?? {}) as Record<string, any>
  const remoteRawData =
    remoteRaw?.data && typeof remoteRaw.data === 'object' ? (remoteRaw.data as Record<string, any>) : {}
  const resolvedVideoUrl = resolveShotVideoRemoteUrl(output)
  const existingManagedVideoPath = String(output.videoPath || output.localPath || shot.generatedClipPath || '').trim()
  const hasManagedCompletedArtifact =
    existingManagedVideoPath === managedSceneVideoPath || existingManagedVideoPath === managedShotVideoPath
  const shouldIgnoreCompletedArtifactsDuringPendingRemoteTask =
    Boolean(effectiveTaskId) &&
    Boolean(pendingRemoteState) &&
    (
      Boolean(output.previousTaskIds?.length) ||
      Boolean(output.submissionStartedAt) ||
      Boolean(output.submissionLockedUntil)
    )
  const shouldIgnoreCompletedVideoDuringDownloadPending =
    Boolean(effectiveTaskId) &&
    (outputStatus === 'downloading' || outputStatus === 'remote_succeeded_pending_download') &&
    Boolean(resolvedVideoUrl) &&
    !hasManagedCompletedArtifact
  const shouldIgnoreCompletedVideoDuringRemoteRun =
    Boolean(effectiveTaskId) &&
    isActiveShotVideoRemoteStatus(outputStatus) &&
    (Boolean(output.previousTaskIds?.length) || Boolean(output.submissionStartedAt) || Boolean(output.submissionLockedUntil))
  const shouldIgnoreCompletedVideoPath =
    shouldIgnoreCompletedArtifactsDuringPendingRemoteTask ||
    shouldIgnoreCompletedVideoDuringDownloadPending ||
    shouldIgnoreCompletedVideoDuringRemoteRun
  const candidateVideoPath = shouldIgnoreCompletedVideoPath
    ? ''
    : String(output.videoPath || output.localPath || shot.generatedClipPath || '').trim()
  const hasLocalVideo = Boolean(candidateVideoPath) && (await fileExists(candidateVideoPath))
  const hasVideoUrl = shouldIgnoreCompletedArtifactsDuringPendingRemoteTask ? false : Boolean(resolvedVideoUrl)
  const normalizedStatus =
    pendingRemoteState && shouldIgnoreCompletedArtifactsDuringPendingRemoteTask
      ? (pendingRemoteState as 'remote_pending' | 'remote_running')
      : mapLegacyShotVideoStatus({
          status: output.status,
          hasVideo: hasLocalVideo,
          hasTaskId: Boolean(effectiveTaskId),
          hasVideoUrl,
          error: output.error || shot.error,
          remoteStatus: String(output.remoteStatus || remoteRaw?.status || remoteRawData?.status || '').trim(),
        })

  if (candidateVideoPath && !hasLocalVideo) {
    syncSegmentVideoOutput(project, shot, {
      videoPath: undefined,
      localPath: undefined,
      completedAt: undefined,
    })
    replaceProjectShot(project, shot.id, {
      generatedClipPath: undefined,
    })
  }

  if (shouldIgnoreCompletedVideoPath) {
    syncSegmentVideoOutput(project, shot, {
      videoUrl: shouldIgnoreCompletedArtifactsDuringPendingRemoteTask ? undefined : resolvedVideoUrl || undefined,
      videoPath: undefined,
      localPath: undefined,
      completedAt: undefined,
    })
    replaceProjectShot(project, shot.id, {
      generatedClipPath: undefined,
    })
  }

  syncSegmentVideoOutput(project, shot, {
    status: normalizedStatus,
    taskId: effectiveTaskId || undefined,
    remoteStatus:
      normalizedStatus === 'done'
        ? 'succeeded'
        : normalizedStatus === 'remote_succeeded_pending_download'
          ? 'succeeded'
          : normalizedStatus === 'remote_pending'
            ? output.remoteStatus || 'created'
            : normalizedStatus === 'remote_running'
              ? output.remoteStatus || 'running'
              : output.remoteStatus,
    error:
      normalizedStatus === 'failed_retryable' || normalizedStatus === 'failed_terminal'
        ? output.error || shot.error
        : undefined,
    localPath: hasLocalVideo ? candidateVideoPath : undefined,
    videoPath: hasLocalVideo ? candidateVideoPath : undefined,
    completedAt: normalizedStatus === 'done' ? output.completedAt || now() : undefined,
  })
  if (
    normalizedStatus === 'done' &&
    hasLocalVideo &&
    (outputStatus === 'downloading' || outputStatus === 'remote_succeeded_pending_download')
  ) {
    console.log('[clone-debug] shot-video-local-self-heal:done', {
      projectId: project.id,
      shotId: shot.id,
      taskId: effectiveTaskId || undefined,
      fromStatus: outputStatus || undefined,
      videoPath: candidateVideoPath,
    })
  }
  replaceProjectShot(project, shot.id, {
    generatedClipPath:
      shouldIgnoreCompletedArtifactsDuringPendingRemoteTask
        ? undefined
        : normalizedStatus === 'done'
          ? candidateVideoPath
          : undefined,
    generatedTaskId: effectiveTaskId || undefined,
    generatedProvider: output.provider || shot.generatedProvider,
    generatedModel: output.model || shot.generatedModel,
    status:
      normalizedStatus === 'done'
        ? 'done'
        : normalizedStatus === 'failed_retryable' || normalizedStatus === 'failed_terminal'
          ? 'failed'
          : 'generating',
    error:
      normalizedStatus === 'failed_retryable' || normalizedStatus === 'failed_terminal'
        ? output.error || shot.error || ''
        : '',
  })
  return resolveShotVideoOutput(project, projectBlueprintShots(project).find((item) => item.id === shot.id) || shot)
}

async function normalizeProjectShotVideoStates(project: CloneProject) {
  const shots = projectBlueprintShots(project)
  for (const shot of shots) {
    await normalizeShotVideoState(project, shot)
  }
  return project
}

export function reorderProjectCollections(project: CloneProject, shotIds: string[]) {
  const orderMap = new Map(shotIds.map((shotId, index) => [shotId, index]))
  const sortByShotOrder = <T extends { shotId: string }>(items: T[]) =>
    [...items].sort((a, b) => (orderMap.get(a.shotId) ?? Number.MAX_SAFE_INTEGER) - (orderMap.get(b.shotId) ?? Number.MAX_SAFE_INTEGER))

  if (project.storyboardFrames) {
    project.storyboardFrames = sortByShotOrder(project.storyboardFrames)
  }
  if (project.shotVideoOutputs) {
    project.shotVideoOutputs = sortByShotOrder(project.shotVideoOutputs).map((item, index) => ({
      ...item,
      index,
      segmentId: item.segmentId ?? item.shotId,
    }))
  }
  return project
}

function existingShotVideoOutput(project: CloneProject, shotId: string) {
  return project.shotVideoOutputs?.find((item) => item.shotId === shotId)
}

function shotVideoExistsLocally(output?: CloneShotVideoOutput) {
  const path = String(output?.videoPath || output?.localPath || '').trim()
  return Boolean(path)
}

export async function canReuseShotVideo(output?: CloneShotVideoOutput) {
  if (!shotVideoExistsLocally(output)) return false
  const status = String(output?.status || '').trim().toLowerCase()
  if (
    Boolean(output?.taskId) &&
    isActiveShotVideoRemoteStatus(status) &&
    Boolean(output?.previousTaskIds?.length)
  ) return false
  const path = String(output?.videoPath || output?.localPath || '').trim()
  try {
    const file = await stat(path)
    return file.isFile() && file.size > 0
  } catch {
    return false
  }
}

function canReuseExistingShotVideoTask(output: {
  status?: string
  taskId?: string
  error?: string
  videoUrl?: string
}) {
  const taskId = String(output.taskId || '').trim()
  if (!taskId) return false
  const status = String(output.status || '').trim().toLowerCase()
  if (status === 'idle') {
    return true
  }
  if (status === 'remote_running' || status === 'remote_pending' || status === 'submitting' || status === 'creating' || status === 'generating') {
    return true
  }
  if (status === 'downloading' && Boolean(String(output.videoUrl || '').trim())) {
    return true
  }
  const failureType = classifyShotVideoFailure(output)
  if (
    failureType === 'missing_task' ||
    failureType === 'remote_timeout' ||
    failureType === 'remote_failed' ||
    failureType === 'local_failed' ||
    failureType === 'download_failed'
  ) {
    return false
  }
  return false
}

export async function inferProjectRenderHintsFromStoryboardFrames(project: CloneProject) {
  const shots = projectBlueprintShots(project).sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
  for (const shot of shots) {
    const framePath = String(shot.gptFirstFramePath || shot.generatedFirstFramePath || shot.gptLastFramePath || shot.generatedLastFramePath || '').trim()
    if (!framePath) continue
    try {
      const meta = await probeMedia(framePath)
      const width = Number(meta.width || 0)
      const height = Number(meta.height || 0)
      if (!width || !height) continue
      const aspectRatio: '9:16' | '16:9' = width > height ? '16:9' : '9:16'
      const resolution: '720x1280' | '1280x720' | '1080x1920' | '1920x1080' =
        aspectRatio === '16:9'
          ? Math.max(width, height) >= 1920
            ? '1920x1080'
            : '1280x720'
          : Math.max(width, height) >= 1920
            ? '1080x1920'
            : '720x1280'
      return { aspectRatio, resolution }
    } catch {
      continue
    }
  }
  return undefined
}

type NormalizedShotVideoIntent =
  | 'submit_if_needed'
  | 'poll_only'
  | 'download_if_ready'
  | 'force_regenerate'
  | 'recover_if_possible'

function isStaleShotVideoDownloadBlocked(
  output: Partial<CloneShotVideoOutput> | undefined,
  activeTaskIdInput?: unknown,
) {
  const taskId = String(output?.taskId || '').trim()
  const activeTaskId = String(activeTaskIdInput || output?.taskId || '').trim()
  const previousTaskIds = Array.isArray(output?.previousTaskIds) ? output.previousTaskIds.map((item) => String(item || '').trim()).filter(Boolean) : []
  const isCurrentActiveTask =
    Boolean(taskId) &&
    Boolean(activeTaskId) &&
    taskId === activeTaskId
  return (
    isShotVideoAwaitingReplacementTask(output) ||
    (Boolean(taskId) && previousTaskIds.includes(taskId) && !isCurrentActiveTask)
  )
}

export function summarizeShotVideoQueue(project: CloneProject, shots: ShotSpec[]) {
  const summary = {
    total: shots.length,
    done: 0,
    failed: 0,
    skipped: 0,
    pending: 0,
    timeout: 0,
    creating: 0,
    remoteRunning: 0,
    downloading: 0,
    retryableFailed: 0,
  }
  const failureBreakdown: CloneShotVideoFailureBreakdown = {
    missingTask: 0,
    remoteTimeout: 0,
    downloadFailed: 0,
    remoteFailed: 0,
    localFailed: 0,
  }
  for (const shot of shots) {
    const output = resolveShotVideoOutput(project, shot)
    const hasVideo = Boolean(String(output.videoPath || shot.generatedClipPath || '').trim())
    const status = String(output.status || shot.status || '').trim().toLowerCase()
    const failureType = classifyShotVideoFailure({
      status,
      taskId: resolveEffectiveVideoTaskId(output.taskId, shot.generatedTaskId) || undefined,
      error: output.error || shot.error,
      videoUrl: output.videoUrl,
    })
    if (hasVideo || status === 'done') {
      summary.done += 1
      continue
    }
    if (!resolveStoryboardFrameSource(shot)) {
      summary.skipped += 1
      continue
    }
    if (status === 'submitting' || status === 'remote_pending' || status === 'idle') {
      summary.pending += 1
      summary.creating += 1
      continue
    }
    if (status === 'remote_running') {
      summary.pending += 1
      summary.remoteRunning += 1
      continue
    }
    if (status === 'remote_succeeded_pending_download' || status === 'downloading') {
      summary.pending += 1
      summary.downloading += 1
      continue
    }
    if ((status === 'failed_retryable' && failureType === 'remote_timeout') || failureType === 'remote_timeout') {
      summary.pending += 1
      summary.timeout += 1
      failureBreakdown.remoteTimeout += 1
      continue
    }
    if (status === 'failed_retryable') {
      if (failureType === 'download_failed') {
        summary.pending += 1
        summary.retryableFailed += 1
        failureBreakdown.downloadFailed += 1
        continue
      }
      summary.pending += 1
      summary.retryableFailed += 1
      continue
    }
    if (status === 'failed_terminal') {
      summary.failed += 1
      if (failureType === 'missing_task') failureBreakdown.missingTask += 1
      else if (failureType === 'remote_failed') failureBreakdown.remoteFailed += 1
      else if (failureType === 'local_failed') failureBreakdown.localFailed += 1
      continue
    }
    summary.pending += 1
  }
  return { queueSummary: summary, failureBreakdown }
}

export async function saveSegmentDone(input: {
  project: CloneProject
  shot: ShotSpec
  taskId?: string
  provider?: string
  model?: string
  endpointStyle?: string
  baseUrl?: string
  requestCapability?: CloneShotVideoOutput['requestCapability']
  videoUrl?: string
  localPath: string
  remoteStatus?: string
  remoteRaw?: unknown
  longTakeWindow?: LongTakeWindow
}) {
  // A long-take task is shared by several shots: each keeps only its own part of the clip.
  const currentShot = projectBlueprintShots(input.project).find((item) => item.id === input.shot.id) || input.shot
  const savedTaskId = sanitizeVideoTaskId(input.taskId)
  const longTakeWindow =
    input.longTakeWindow ||
    (currentShot.longTakeWindow && savedTaskId && currentShot.longTakeWindow.taskId === savedTaskId ? currentShot.longTakeWindow : undefined)
  input = { ...input, localPath: await resolveLongTakePartPath({ shot: currentShot, localPath: input.localPath, window: longTakeWindow }) }
  const quality = await qualityCheckShot({
    shot: {
      ...input.shot,
      generatedSource: 'cloud',
      generatedProvider: input.provider || input.shot.generatedProvider,
      generatedModel: input.model || input.shot.generatedModel,
      generatedTaskId: sanitizeVideoTaskId(input.taskId) || sanitizeVideoTaskId(input.shot.generatedTaskId),
      isMock: false,
    },
    filePath: input.localPath,
    firstFramePath: input.shot.generatedFirstFramePath || input.shot.uploadedImagePath || input.shot.gptFirstFramePath,
    source: 'cloud',
  })
  replaceProjectShot(input.project, input.shot.id, {
    generatedClipPath: input.localPath,
    generatedSource: 'cloud',
    generatedProvider: input.provider || input.shot.generatedProvider,
    generatedModel: input.model || input.shot.generatedModel,
    generatedTaskId: sanitizeVideoTaskId(input.taskId) || sanitizeVideoTaskId(input.shot.generatedTaskId),
    status: 'done',
    error: '',
    qualityStatus: quality.passed ? 'passed' : 'warning',
    qualityScore: quality.score,
    qualityReasons: quality.reasons,
    generatedClipDurationSec: quality.meta.durationSec,
    generatedClipWidth: quality.meta.width,
    generatedClipHeight: quality.meta.height,
    canEnterRender: true,
  })
  syncSegmentVideoOutput(input.project, input.shot, {
    taskId: input.taskId,
    provider: input.provider,
    model: input.model,
    endpointStyle: input.endpointStyle,
    baseUrl: input.baseUrl,
    requestCapability: input.requestCapability,
    remoteStatus: input.remoteStatus || 'succeeded',
    remoteRaw: input.remoteRaw,
    videoUrl: input.videoUrl,
    localPath: input.localPath,
    videoPath: input.localPath,
    durationSec: quality.meta.durationSec,
    status: 'done',
    error: undefined,
    completedAt: now(),
  })
  patchQueueJobStatus(input.project, input.shot.id, 'done', Number(input.shot.retryCount ?? 0))
  input.project.lastError = ''
  setProjectErrorContext(input.project, null)
  return await cloneRepo.upsertProject(input.project)
}

export async function pollExistingSegmentTask(input: {
  project: CloneProject
  shot: ShotSpec
  waitMs?: number
  allowFailed?: boolean
  skipDownload?: boolean
}) {
  const creds = await cloneRepo.getCredentials()
  const currentOutput = resolveShotVideoOutput(input.project, input.shot)
  const taskId = resolveEffectiveVideoTaskId(currentOutput.taskId, input.shot.generatedTaskId)
  if (!taskId) {
    const latestProject = (await cloneRepo.getProject(input.project.id)) || input.project
    ensureCloneFlowState(latestProject)
    const latestShot = projectBlueprintShots(latestProject).find((item) => item.id === input.shot.id) || input.shot
    const reason = '当前分镜缺少可继续查询的 taskId，已停止自动续查，请重新生成该分镜视频。'
    const classifiedReason = `[missing_task] ${reason}`
    syncSegmentVideoOutput(latestProject, latestShot, {
      status: 'failed_terminal',
      error: classifiedReason,
      lastPollAt: now(),
      taskId: undefined,
      remoteStatus: undefined,
      remoteRaw: undefined,
    })
    replaceProjectShot(latestProject, latestShot.id, {
      status: 'failed',
      error: classifiedReason,
      generatedClipPath: undefined,
      generatedTaskId: undefined,
    })
    latestProject.lastError = classifiedReason
    setProjectErrorContext(latestProject, {
      ...apifoxContextByCapability(creds, 'video_start_end_to_video'),
      action: 'poll_existing_segment_task_missing_task_id',
      message: reason,
      responseSnippet: JSON.stringify({
        shotId: latestShot.id,
        shotStatus: latestShot.status,
        outputStatus: currentOutput.status,
      }).slice(0, 500),
    })
    const saved = await cloneRepo.upsertProject(latestProject)
    return { project: saved, task: null, synced: false, status: 'failed_terminal' as const }
  }
  const started = Date.now()
  const videoHub = resolveApifoxHubCredentials(creds, 'video')
  const pollMs = Math.max(5000, Number(videoHub?.defaultPollIntervalMs ?? 2000) || 2000)
  const waitMs = Math.max(0, Number(input.waitMs ?? 0))
  const maxPollAttempts = waitMs > 0 ? Math.max(1, Math.ceil(waitMs / pollMs) + 1) : 1
  let attemptCount = 0
  let lastTask: Awaited<ReturnType<typeof queryAi666Task>> | null = null
  do {
    attemptCount += 1
    const latestProject = (await cloneRepo.getProject(input.project.id)) || input.project
    ensureCloneFlowState(latestProject)
    const latestShot = projectBlueprintShots(latestProject).find((item) => item.id === input.shot.id) || input.shot
    const latestOutputBeforePoll = resolveShotVideoOutput(latestProject, latestShot)
    const latestActiveTaskId = resolveEffectiveVideoTaskId(latestOutputBeforePoll.taskId, latestShot.generatedTaskId)
    if (
      isSupersededShotVideoTaskBinding({
        currentTaskId: taskId,
        activeTaskId: latestActiveTaskId,
        previousTaskIds: latestOutputBeforePoll.previousTaskIds,
      })
    ) {
      console.log('[clone-debug] shot-video-poll:skip-superseded-task', {
        projectId: latestProject.id,
        shotId: latestShot.id,
        taskId,
        activeTaskId: latestActiveTaskId || undefined,
        previousTaskIds: latestOutputBeforePoll.previousTaskIds ?? [],
      })
      return {
        project: latestProject,
        task: lastTask,
        synced: false,
        status: String(latestOutputBeforePoll.status || 'submitting') as CloneShotVideoOutput['status'],
      }
    }
    try {
      syncSegmentVideoOutput(latestProject, latestShot, {
        status: 'remote_running',
        taskId,
        provider: currentOutput.provider || videoProviderLabel(creds),
        model: currentOutput.model || videoProviderModel(creds),
        endpointStyle: currentOutput.endpointStyle || videoHub?.videoEndpointStyle,
        baseUrl: currentOutput.baseUrl || videoHub?.baseUrl,
        requestCapability: currentOutput.requestCapability || 'video_start_end_to_video',
        lastPollAt: now(),
        error: undefined,
      })
      if (String(latestProject.lastErrorContext?.taskId || '').trim() === taskId) {
        setProjectErrorContext(latestProject, null)
      }
      await cloneRepo.upsertProject(latestProject)
      lastTask = await queryAi666Task({
        credentials: creds,
        taskId,
        baseUrl: currentOutput.baseUrl || videoHub?.baseUrl,
        endpointStyle: currentOutput.endpointStyle || videoHub?.videoEndpointStyle,
        model: currentOutput.model || videoProviderModel(creds),
      })
      const remoteStatus = String(lastTask.status || '').trim()
      if (lastTask.status === 'succeeded' && lastTask.outputUrls[0]) {
        syncSegmentVideoOutput(latestProject, latestShot, {
          status: 'downloading',
          taskId,
          remoteStatus,
          remoteRaw: lastTask.raw,
          videoUrl: lastTask.outputUrls[0],
          lastPollAt: now(),
          error: undefined,
        })
        await cloneRepo.upsertProject(latestProject)
        scheduleRemoteStoryboardVideoReconcile(latestProject.id, SHOT_VIDEO_RECONCILE_RETRY_DELAY_MS)
        if (input.skipDownload) {
          return { project: latestProject, task: lastTask, synced: false, status: 'downloading' as const }
        }
        const outDir = join(getAppPaths().dataDir, 'viral-clone', latestProject.id, 'shots', latestShot.id)
        await mkdir(outDir, { recursive: true })
        const outPath = join(outDir, 'generated_clip.mp4')
        await downloadAtlasToFile(lastTask.outputUrls[0], outPath, '视频继续查询下载')
        const saved = await saveSegmentDone({
          project: latestProject,
          shot: latestShot,
          taskId,
          provider: currentOutput.provider || videoProviderLabel(creds),
          model: currentOutput.model || videoProviderModel(creds),
          endpointStyle: currentOutput.endpointStyle || videoHub?.videoEndpointStyle,
          baseUrl: currentOutput.baseUrl || videoHub?.baseUrl,
          requestCapability: currentOutput.requestCapability || 'video_start_end_to_video',
          videoUrl: lastTask.outputUrls[0],
          localPath: outPath,
          remoteStatus,
          remoteRaw: lastTask.raw,
        })
        return { project: saved, task: lastTask, synced: true, status: 'done' as const }
      }
      if (lastTask.status === 'failed' || isCloudTerminalFailure(lastTask.raw?.status ?? lastTask.raw?.data?.status)) {
        const reason = lastTask.errorMessage || `视频任务失败: ${taskId}`
        const missingRemoteTask = isMissingRemoteVideoTask(lastTask)
        const classifiedReason = `[${missingRemoteTask ? 'missing_task' : 'remote_failed'}] ${reason}`
        replaceProjectShot(latestProject, latestShot.id, {
          status: 'failed',
          error: classifiedReason,
          generatedClipPath: undefined,
          generatedTaskId: missingRemoteTask ? undefined : taskId,
          generatedProvider: currentOutput.provider || videoProviderLabel(creds),
          generatedModel: currentOutput.model || videoProviderModel(creds),
        })
        syncSegmentVideoOutput(latestProject, latestShot, {
          status: 'failed_terminal',
          previousTaskIds: missingRemoteTask
            ? Array.from(new Set([...(currentOutput.previousTaskIds ?? []), taskId]))
            : currentOutput.previousTaskIds,
          taskId: missingRemoteTask ? undefined : taskId,
          remoteStatus,
          remoteRaw: lastTask.raw,
          error: classifiedReason,
          lastPollAt: now(),
          videoPath: missingRemoteTask ? undefined : currentOutput.videoPath,
          localPath: missingRemoteTask ? undefined : currentOutput.localPath,
          videoUrl: missingRemoteTask ? undefined : currentOutput.videoUrl,
        })
        latestProject.lastError = `[${videoProviderLabel(creds)} / ${videoProviderModel(creds)}] ${classifiedReason}`
        setProjectErrorContext(latestProject, {
          ...apifoxContextByCapability(creds, 'video_start_end_to_video'),
          action: 'poll_existing_segment_task',
          taskId,
          message: reason,
          responseSnippet: JSON.stringify(lastTask.raw).slice(0, 500),
        })
        const saved = await cloneRepo.upsertProject(latestProject)
        return { project: saved, task: lastTask, synced: false, status: 'failed_terminal' as const }
      }
      syncSegmentVideoOutput(latestProject, latestShot, {
        status: 'remote_running',
        taskId,
        remoteStatus,
        remoteRaw: lastTask.raw,
        lastPollAt: now(),
        error: undefined,
      })
      replaceProjectShot(latestProject, latestShot.id, {
        status: 'generating',
        error: '',
        generatedClipPath: undefined,
      })
      if (String(latestProject.lastErrorContext?.taskId || '').trim() === taskId) {
        setProjectErrorContext(latestProject, null)
      }
      await cloneRepo.upsertProject(latestProject)
    } catch (error: any) {
      const reason = String(error?.message ?? error)
      const classifiedReason = `[remote_timeout] ${videoPollingTimeoutMessage(videoProviderLabel(creds))} taskId=${taskId}`
      syncSegmentVideoOutput(latestProject, latestShot, {
        status: 'failed_retryable',
        taskId,
        remoteStatus: 'remote_unknown',
        remoteRaw: { error: reason },
        lastPollAt: now(),
        error: classifiedReason,
      })
      replaceProjectShot(latestProject, latestShot.id, {
        status: 'failed',
        error: classifiedReason,
        generatedClipPath: undefined,
      })
      setProjectErrorContext(latestProject, {
        ...apifoxContextByCapability(creds, 'video_start_end_to_video'),
        action: 'poll_existing_segment_task',
        taskId,
        message: videoPollingTimeoutMessage(videoProviderLabel(creds)),
        responseSnippet: reason,
      })
      const saved = await cloneRepo.upsertProject(latestProject)
      return { project: saved, task: lastTask, synced: false, status: 'failed_retryable' as const }
    }
    if (attemptCount >= maxPollAttempts || Date.now() - started >= waitMs) break
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  } while (true)

  const latestProject = (await cloneRepo.getProject(input.project.id)) || input.project
  const latestShot = projectBlueprintShots(latestProject).find((item) => item.id === input.shot.id) || input.shot
  if (waitMs <= 0 && taskId) {
    const latestRemoteStatus = String(lastTask?.status || '').trim() || 'running'
    syncSegmentVideoOutput(latestProject, latestShot, {
      status: 'remote_running',
      taskId,
      remoteStatus: latestRemoteStatus,
      remoteRaw: lastTask?.raw,
      lastPollAt: now(),
      error: undefined,
    })
    replaceProjectShot(latestProject, latestShot.id, {
      status: 'generating',
      error: '',
      generatedClipPath: undefined,
      generatedTaskId: taskId,
    })
    const saved = await cloneRepo.upsertProject(latestProject)
    console.log('[clone-debug] shot-video-poll:single-pass-still-running', {
      projectId: latestProject.id,
      shotId: latestShot.id,
      taskId,
      remoteStatus: latestRemoteStatus,
    })
    return { project: saved, task: lastTask, synced: false, status: 'remote_running' as const }
  }
  syncSegmentVideoOutput(latestProject, latestShot, {
    status: 'failed_retryable',
    taskId,
    remoteStatus: lastTask?.status || 'running',
    remoteRaw: lastTask?.raw,
    lastPollAt: now(),
    error: `${videoPollingTimeoutMessage(videoProviderLabel(creds))} taskId=${taskId} attempts=${attemptCount}/${maxPollAttempts}`,
  })
  replaceProjectShot(latestProject, latestShot.id, {
    status: 'failed',
    error: `${videoPollingTimeoutMessage(videoProviderLabel(creds))} taskId=${taskId} attempts=${attemptCount}/${maxPollAttempts}`,
    generatedClipPath: undefined,
  })
  setProjectErrorContext(latestProject, {
    ...apifoxContextByCapability(creds, 'video_start_end_to_video'),
    action: 'poll_existing_segment_task',
    taskId,
    message: `${videoPollingTimeoutMessage(videoProviderLabel(creds))} attempts=${attemptCount}/${maxPollAttempts}`,
    responseSnippet: JSON.stringify(lastTask?.raw ?? {}).slice(0, 500),
  })
  const saved = await cloneRepo.upsertProject(latestProject)
  return { project: saved, task: lastTask, synced: false, status: 'failed_retryable' as const }
}

export async function downloadCompletedSegmentTask(input: {
  project: CloneProject
  shot: ShotSpec
}) {
  const latestProject = (await cloneRepo.getProject(input.project.id)) || input.project
  const latestShot = projectBlueprintShots(latestProject).find((item) => item.id === input.shot.id) || input.shot
  const currentOutput = resolveShotVideoOutput(latestProject, latestShot)
  const activeTaskId = resolveEffectiveVideoTaskId(currentOutput.taskId, latestShot.generatedTaskId)
  const currentTaskId = String(currentOutput.taskId || latestShot.generatedTaskId || '').trim()
  if (
    isSupersededShotVideoTaskBinding({
      currentTaskId,
      activeTaskId,
      previousTaskIds: currentOutput.previousTaskIds,
    })
  ) {
    console.log('[clone-debug] shot-video-download:skip-superseded-task', {
      projectId: latestProject.id,
      shotId: latestShot.id,
      taskId: currentTaskId || undefined,
      activeTaskId: activeTaskId || undefined,
      previousTaskIds: currentOutput.previousTaskIds ?? [],
      status: currentOutput.status,
    })
    return { project: latestProject, status: String(currentOutput.status || 'submitting') as 'submitting' }
  }
  if (isStaleShotVideoDownloadBlocked(currentOutput, activeTaskId)) {
    console.log('[clone-debug] shot-video-download:skip-stale-replacement', {
      projectId: latestProject.id,
      shotId: latestShot.id,
      taskId: currentOutput.taskId || latestShot.generatedTaskId || undefined,
      previousTaskIds: currentOutput.previousTaskIds ?? [],
      status: currentOutput.status,
      sourceEvent: currentOutput.sourceEvent,
    })
    return { project: latestProject, status: String(currentOutput.status || 'submitting') as 'submitting' }
  }
  const videoUrl = resolveShotVideoRemoteUrl(currentOutput)
  console.log('[clone-debug] shot-video-download:begin', {
    projectId: latestProject.id,
    shotId: latestShot.id,
    taskId: currentOutput.taskId || latestShot.generatedTaskId || undefined,
    status: currentOutput.status,
    remoteStatus: currentOutput.remoteStatus,
    hasVideoUrl: Boolean(videoUrl),
  })
  if (!videoUrl) {
    const reason = '[download_failed] 远端成功结果缺少视频地址'
    syncSegmentVideoOutput(latestProject, latestShot, {
      status: 'failed_retryable',
      error: reason,
      lastPollAt: now(),
    })
    replaceProjectShot(latestProject, latestShot.id, {
      status: 'failed',
      error: reason,
    })
    const saved = await cloneRepo.upsertProject(latestProject)
    console.log('[clone-debug] shot-video-download:missing-url', {
      projectId: latestProject.id,
      shotId: latestShot.id,
      taskId: currentOutput.taskId || latestShot.generatedTaskId || undefined,
      status: 'failed_retryable',
      reason,
    })
    return { project: saved, status: 'failed_retryable' as const, reason }
  }
  try {
    const outDir = join(getAppPaths().dataDir, 'viral-clone', latestProject.id, 'shots', latestShot.id)
    await mkdir(outDir, { recursive: true })
    const outPath = join(outDir, 'generated_clip.mp4')
    await downloadAtlasToFile(videoUrl, outPath, '视频下载收尾')
    const saved = await saveSegmentDone({
      project: latestProject,
      shot: latestShot,
      taskId: currentOutput.taskId || latestShot.generatedTaskId,
      provider: currentOutput.provider,
      model: currentOutput.model,
      endpointStyle: currentOutput.endpointStyle,
      requestCapability: currentOutput.requestCapability || 'video_start_end_to_video',
      videoUrl,
      localPath: outPath,
      remoteStatus: currentOutput.remoteStatus || 'succeeded',
      remoteRaw: currentOutput.remoteRaw,
    })
    console.log('[clone-debug] shot-video-download:done', {
      projectId: latestProject.id,
      shotId: latestShot.id,
      taskId: currentOutput.taskId || latestShot.generatedTaskId || undefined,
      outputPath: outPath,
    })
    scheduleRemoteStoryboardVideoReconcile(latestProject.id, SHOT_VIDEO_RECONCILE_RETRY_DELAY_MS)
    return { project: saved, status: 'done' as const }
  } catch (error: any) {
    const reason = `[download_failed] ${String(error?.message ?? error ?? '下载收尾失败')}`
    syncSegmentVideoOutput(latestProject, latestShot, {
      status: 'failed_retryable',
      error: reason,
      taskId: currentOutput.taskId || latestShot.generatedTaskId,
      videoUrl,
      remoteStatus: currentOutput.remoteStatus || 'succeeded',
      remoteRaw: currentOutput.remoteRaw,
      lastPollAt: now(),
    })
    replaceProjectShot(latestProject, latestShot.id, {
      status: 'failed',
      error: reason,
      generatedTaskId: currentOutput.taskId || latestShot.generatedTaskId,
    })
    const saved = await cloneRepo.upsertProject(latestProject)
    console.log('[clone-debug] shot-video-download:failed', {
      projectId: latestProject.id,
      shotId: latestShot.id,
      taskId: currentOutput.taskId || latestShot.generatedTaskId || undefined,
      reason,
    })
    scheduleRemoteStoryboardVideoReconcile(latestProject.id, SHOT_VIDEO_RECONCILE_RETRY_DELAY_MS)
    return { project: saved, status: 'failed_retryable' as const, reason }
  }
}

async function continueShotVideoResultFlow(input: {
  project: CloneProject
  shot: ShotSpec
  allowFailed?: boolean
}) {
  const currentProject = (await cloneRepo.getProject(input.project.id)) || input.project
  ensureCloneFlowState(currentProject)
  const currentShot = projectBlueprintShots(currentProject).find((item) => item.id === input.shot.id) || input.shot
  const currentOutput = resolveShotVideoOutput(currentProject, currentShot)
  const currentVideoPath = String(currentOutput.videoPath || currentOutput.localPath || currentShot.generatedClipPath || '').trim()
  if (currentVideoPath && !(await fileExists(currentVideoPath))) {
    syncSegmentVideoOutput(currentProject, currentShot, {
      videoPath: undefined,
      localPath: undefined,
    })
    replaceProjectShot(currentProject, currentShot.id, {
      generatedClipPath: undefined,
    })
    await cloneRepo.upsertProject(currentProject)
  }
  const repairedOutput = resolveShotVideoOutput(currentProject, currentShot)
  const repairedVideoUrl = resolveShotVideoRemoteUrl(repairedOutput)
  console.log('[clone-debug] shot-video-continue-flow:enter', {
    projectId: currentProject.id,
    shotId: currentShot.id,
    status: repairedOutput.status,
    taskId: resolveEffectiveVideoTaskId(repairedOutput.taskId, currentShot.generatedTaskId) || undefined,
    hasVideoUrl: Boolean(repairedVideoUrl),
    hasLocalVideo: Boolean(String(repairedOutput.videoPath || repairedOutput.localPath || '').trim()),
  })
  if (isStaleShotVideoDownloadBlocked(
    repairedOutput,
    resolveEffectiveVideoTaskId(repairedOutput.taskId, currentShot.generatedTaskId),
  )) {
    console.log('[clone-debug] shot-video-continue-flow:skip-stale-replacement', {
      projectId: currentProject.id,
      shotId: currentShot.id,
      status: repairedOutput.status,
      taskId: resolveEffectiveVideoTaskId(repairedOutput.taskId, currentShot.generatedTaskId) || undefined,
      previousTaskIds: repairedOutput.previousTaskIds ?? [],
    })
    return {
      project: currentProject,
      task: null,
      synced: false,
      status: String(repairedOutput.status || 'submitting') as CloneShotVideoOutput['status'],
    }
  }
  if (repairedVideoUrl && !String(repairedOutput.videoPath || repairedOutput.localPath || '').trim()) {
    syncSegmentVideoOutput(currentProject, currentShot, {
      status: 'downloading',
      videoUrl: repairedVideoUrl,
      error: undefined,
    })
    await cloneRepo.upsertProject(currentProject)
    console.log('[clone-debug] shot-video-continue-flow:dispatch-download', {
      projectId: currentProject.id,
      shotId: currentShot.id,
      taskId: resolveEffectiveVideoTaskId(repairedOutput.taskId, currentShot.generatedTaskId) || undefined,
      reason: 'has_video_url_without_local_file',
    })
    return await runVideoTaskPoolJob({
      pool: 'download',
      project: currentProject,
      shotId: currentShot.id,
      taskId: resolveEffectiveVideoTaskId(repairedOutput.taskId, currentShot.generatedTaskId) || undefined,
      worker: () => downloadCompletedSegmentTask({ project: currentProject, shot: currentShot }),
    })
  }
  if (isDownloadReadyShotStatus(repairedOutput.status) && repairedVideoUrl) {
    console.log('[clone-debug] shot-video-continue-flow:reuse-download', {
      projectId: currentProject.id,
      shotId: currentShot.id,
      taskId: resolveEffectiveVideoTaskId(repairedOutput.taskId, currentShot.generatedTaskId) || undefined,
      status: repairedOutput.status,
    })
    return await runVideoTaskPoolJob({
      pool: 'download',
      project: currentProject,
      shotId: currentShot.id,
      taskId: resolveEffectiveVideoTaskId(repairedOutput.taskId, currentShot.generatedTaskId) || undefined,
      worker: () => downloadCompletedSegmentTask({ project: currentProject, shot: currentShot }),
    })
  }
  const polled = await runVideoTaskPoolJob({
    pool: 'poll',
    project: currentProject,
    shotId: currentShot.id,
    taskId: resolveEffectiveVideoTaskId(repairedOutput.taskId, currentShot.generatedTaskId) || undefined,
    worker: () => pollExistingSegmentTask({ project: currentProject, shot: currentShot, waitMs: 0, allowFailed: input.allowFailed, skipDownload: true }),
  })
  console.log('[clone-debug] shot-video-continue-flow:polled', {
    projectId: currentProject.id,
    shotId: currentShot.id,
    status: polled.status,
    synced: polled.synced,
  })
  if (isDownloadReadyShotStatus(polled.status)) {
    const latestProject = (await cloneRepo.getProject(currentProject.id)) || polled.project || currentProject
    ensureCloneFlowState(latestProject)
    const latestShot = projectBlueprintShots(latestProject).find((item) => item.id === currentShot.id) || currentShot
    const latestOutput = resolveShotVideoOutput(latestProject, latestShot)
    const recoveredVideoUrl = resolveShotVideoRemoteUrl(latestOutput)
    if (recoveredVideoUrl && !String(latestOutput.videoUrl || '').trim()) {
      syncSegmentVideoOutput(latestProject, latestShot, {
        videoUrl: recoveredVideoUrl,
        remoteStatus: latestOutput.remoteStatus || 'succeeded',
        status: String(latestOutput.status || '').trim().toLowerCase() === 'remote_succeeded_pending_download' ? 'remote_succeeded_pending_download' : 'downloading',
        error: undefined,
      })
      await cloneRepo.upsertProject(latestProject)
    }
    if (recoveredVideoUrl) {
      console.log('[clone-debug] shot-video-continue-flow:polled-dispatch-download', {
        projectId: latestProject.id,
        shotId: latestShot.id,
        taskId: resolveEffectiveVideoTaskId(latestOutput.taskId, latestShot.generatedTaskId) || undefined,
        recoveredVideoUrl: recoveredVideoUrl.slice(0, 180),
      })
      return await runVideoTaskPoolJob({
        pool: 'download',
        project: latestProject,
        shotId: latestShot.id,
        taskId: resolveEffectiveVideoTaskId(latestOutput.taskId, latestShot.generatedTaskId) || undefined,
        worker: () => downloadCompletedSegmentTask({ project: latestProject, shot: latestShot }),
      })
    }
  }
  return polled
}

async function clearShotVideoArtifacts(projectId: string, shotId: string) {
  const shotDir = join(getAppPaths().dataDir, 'viral-clone', projectId, 'shots', shotId)
  const candidates = [
    join(shotDir, 'generated_clip.mp4'),
    join(getAppPaths().dataDir, 'viral-clone', projectId, 'scene_videos', `${shotId}.mp4`),
  ]
  for (const filePath of candidates) {
    try {
      await rm(filePath, { force: true })
    } catch {}
  }
}

export async function clearShotStoryboardArtifacts(projectId: string, shotId: string) {
  const shotDir = join(getAppPaths().dataDir, 'viral-clone', projectId, 'shots', shotId)
  const candidates = [
    join(shotDir, 'gpt-frames'),
    join(shotDir, 'first_frame.png'),
    join(shotDir, 'last_frame.png'),
  ]
  for (const filePath of candidates) {
    try {
      await rm(filePath, { recursive: true, force: true })
    } catch {}
  }
}

async function forceRecoverSingleShotVideoResult(input: {
  project: CloneProject
  shot: ShotSpec
}) {
  const latestProject = (await cloneRepo.getProject(input.project.id)) || input.project
  ensureCloneFlowState(latestProject)
  const latestShot = projectBlueprintShots(latestProject).find((item) => item.id === input.shot.id) || input.shot
  const latestOutput = resolveShotVideoOutput(latestProject, latestShot)
  const shouldBlockLegacyLocalReuse =
    Boolean(resolveEffectiveVideoTaskId(latestOutput.taskId, latestShot.generatedTaskId)) &&
    isActiveShotVideoRemoteStatus(String(latestOutput.status || '').trim().toLowerCase()) &&
    Boolean(latestOutput.previousTaskIds?.length)
  const local = shouldBlockLegacyLocalReuse
    ? { skip: false as const }
    : await checkLocalTaskStatus({ project: latestProject, shot: latestShot })
  if (local.skip && local.videoPath) {
    syncSegmentVideoOutput(latestProject, latestShot, {
      status: 'done',
      taskId: local.taskId || latestOutput.taskId,
      videoPath: local.videoPath,
      localPath: local.videoPath,
      error: undefined,
      completedAt: latestOutput.completedAt || now(),
    })
    replaceProjectShot(latestProject, latestShot.id, {
      status: 'done',
      generatedClipPath: local.videoPath,
      generatedTaskId: local.taskId || latestOutput.taskId,
      error: '',
    })
    const saved = await cloneRepo.upsertProject(latestProject)
    return { project: saved, status: 'done' as const, synced: true, taskId: local.taskId || latestOutput.taskId }
  }

  const creds = await cloneRepo.getCredentials()
  const taskId = resolveEffectiveVideoTaskId(latestOutput.taskId, latestShot.generatedTaskId)
  if (!taskId) {
    const reason = '[missing_task] 当前分镜没有可继续查询的 taskId'
    syncSegmentVideoOutput(latestProject, latestShot, {
      status: 'failed_terminal',
      error: reason,
      lastPollAt: now(),
    })
    replaceProjectShot(latestProject, latestShot.id, {
      status: 'failed',
      error: reason,
      generatedTaskId: undefined,
    })
    const saved = await cloneRepo.upsertProject(latestProject)
    return { project: saved, status: 'failed_terminal' as const, synced: false, taskId: undefined, error: reason }
  }

  const task = await queryAi666Task({
    credentials: creds,
    taskId,
    baseUrl: latestOutput.baseUrl || resolveApifoxHubCredentials(creds, 'video')?.baseUrl,
    endpointStyle: latestOutput.endpointStyle || resolveApifoxHubCredentials(creds, 'video')?.videoEndpointStyle,
    model: latestOutput.model || videoProviderModel(creds),
  })
  const remoteStatus = String(task.status || '').trim()
  if (task.status === 'succeeded' && task.outputUrls[0]) {
    const outDir = join(getAppPaths().dataDir, 'viral-clone', latestProject.id, 'shots', latestShot.id)
    await mkdir(outDir, { recursive: true })
    const outPath = join(outDir, 'generated_clip.mp4')
    await downloadAtlasToFile(task.outputUrls[0], outPath, '单镜头强制回写下载')
    const saved = await saveSegmentDone({
      project: latestProject,
      shot: latestShot,
      taskId,
      provider: latestOutput.provider || videoProviderLabel(creds),
      model: latestOutput.model || videoProviderModel(creds),
      endpointStyle: latestOutput.endpointStyle || resolveApifoxHubCredentials(creds, 'video')?.videoEndpointStyle,
      baseUrl: latestOutput.baseUrl || resolveApifoxHubCredentials(creds, 'video')?.baseUrl,
      requestCapability: latestOutput.requestCapability || 'video_start_end_to_video',
      videoUrl: task.outputUrls[0],
      localPath: outPath,
      remoteStatus,
      remoteRaw: task.raw,
    })
    return { project: saved, status: 'done' as const, synced: true, taskId }
  }

  if (task.status === 'failed' || isCloudTerminalFailure(task.raw?.status ?? task.raw?.data?.status)) {
    const reason = `[remote_failed] ${task.errorMessage || `视频任务失败: ${taskId}`}`
    syncSegmentVideoOutput(latestProject, latestShot, {
      status: 'failed_terminal',
      taskId,
      remoteStatus,
      remoteRaw: task.raw,
      error: reason,
      lastPollAt: now(),
    })
    replaceProjectShot(latestProject, latestShot.id, {
      status: 'failed',
      error: reason,
      generatedTaskId: taskId,
    })
    const saved = await cloneRepo.upsertProject(latestProject)
    return { project: saved, status: 'failed_terminal' as const, synced: false, taskId, error: reason }
  }

  syncSegmentVideoOutput(latestProject, latestShot, {
    status: 'remote_running',
    taskId,
    remoteStatus,
    remoteRaw: task.raw,
    lastPollAt: now(),
    error: undefined,
  })
  const saved = await cloneRepo.upsertProject(latestProject)
  return { project: saved, status: 'remote_running' as const, synced: false, taskId }
}

export async function ensureShotVideoState(projectId: string, shotId: string, intent: NormalizedShotVideoIntent) {
  let project = await cloneRepo.getProject(projectId)
  if (!project || !project.blueprint) throw new Error('澶嶅埢椤圭洰涓嶅瓨鍦?')
  ensureCloneFlowState(project)
  if (intent !== 'force_regenerate') {
    await normalizeProjectShotVideoStates(project)
  }
  project = await cloneRepo.upsertProject(project)
  const shot = projectBlueprintShots(project).find((item) => item.id === shotId)
  if (!shot) throw new Error('鍒嗛暅涓嶅瓨鍦?')
  const output = resolveShotVideoOutput(project, shot)
  const status = String(output.status || '').trim().toLowerCase()

  if (intent === 'force_regenerate') {
    const replacementStartedAt = now()
    await clearShotVideoArtifacts(projectId, shotId)
    syncSegmentVideoOutput(project, shot, {
      previousTaskIds: Array.from(
        new Set(
          [output.taskId, ...(output.previousTaskIds ?? [])].filter(
            (value): value is string => Boolean(String(value || '').trim()),
          ),
        ),
      ),
      retryCount: 0,
      taskId: undefined,
      provider: undefined,
      model: undefined,
      submissionFingerprint: undefined,
      submissionStartedAt: replacementStartedAt,
      submissionLockedUntil: replacementStartedAt + SHOT_VIDEO_SUBMISSION_LOCK_MS,
      videoPath: undefined,
      localPath: undefined,
      videoUrl: undefined,
      remoteRaw: undefined,
      completedAt: undefined,
      durationSec: undefined,
      status: 'submitting',
      remoteStatus: undefined,
      error: undefined,
      sourceEvent: 'force_regenerate_reset',
    })
    replaceProjectShot(project, shot.id, {
      generatedClipPath: undefined,
      generatedTaskId: undefined,
      generatedProvider: undefined,
      generatedModel: undefined,
      generatedSource: undefined,
      generatedClipDurationSec: undefined,
      uploadedAssetPath: undefined,
      error: '',
      status: 'generating',
      retryCount: 0,
      qualityStatus: 'unchecked',
      qualityReasons: [],
      canEnterRender: false,
    })
    project = await cloneRepo.upsertProject(project)
    try {
      return await cloneService.generateShotClip({
        cloneProjectId: projectId,
        shotId,
        forceRegenerate: true,
      })
    } catch (error) {
      const latestProject = (await cloneRepo.getProject(projectId)) || project
      const latestShot = projectBlueprintShots(latestProject).find((item) => item.id === shotId) || shot
      const reason = String((error as any)?.message ?? error ?? '强制重新生成失败')
      syncSegmentVideoOutput(latestProject, latestShot, {
        status: 'failed_terminal',
        error: reason,
        taskId: undefined,
        provider: undefined,
        model: undefined,
        videoPath: undefined,
        localPath: undefined,
        videoUrl: undefined,
      })
      replaceProjectShot(latestProject, latestShot.id, {
        generatedClipPath: undefined,
        status: 'failed',
        error: reason,
      })
      await cloneRepo.upsertProject(latestProject)
      throw error
    }
  }

  if (intent === 'download_if_ready') {
    if (isShotVideoAwaitingReplacementTask(output)) {
      return project
    }
    if (
      status === 'remote_succeeded_pending_download' ||
      (status === 'downloading' && hasSucceededRemoteVideoResult(output)) ||
      ((status === 'failed_retryable' || status === 'polling_timeout' || status === 'failed') && hasSucceededRemoteVideoResult(output))
    ) {
      return (await downloadCompletedSegmentTask({ project, shot })).project
    }
    return project
  }

  if (intent === 'poll_only') {
    const normalizedOutput = await normalizeShotVideoState(project, shot)
    const normalizedStatus = String(normalizedOutput.status || '').trim().toLowerCase()
    if (isShotVideoAwaitingReplacementTask(normalizedOutput)) {
      return await cloneRepo.upsertProject(project)
    }
    if (
      normalizedStatus === 'remote_pending' ||
      normalizedStatus === 'remote_running' ||
      normalizedStatus === 'remote_succeeded_pending_download' ||
      normalizedStatus === 'downloading' ||
      normalizedStatus === 'failed_retryable'
    ) {
      replaceProjectShot(project, shot.id, {
        generatedClipPath: undefined,
      })
      await cloneRepo.upsertProject(project)
    }
    if (String(normalizedOutput.videoPath || normalizedOutput.localPath || '').trim()) {
      return await cloneRepo.upsertProject(project)
    }
    if (
      String(normalizedOutput.videoUrl || '').trim() &&
      (
        normalizedStatus === 'remote_succeeded_pending_download' ||
        normalizedStatus === 'downloading' ||
        normalizedStatus === 'failed_retryable' ||
        normalizedStatus === 'polling_timeout' ||
        hasSucceededRemoteVideoResult(normalizedOutput)
      )
    ) {
      return (await downloadCompletedSegmentTask({ project, shot })).project
    }
    if (!resolveEffectiveVideoTaskId(output.taskId, shot.generatedTaskId)) return project
    return (await continueShotVideoResultFlow({ project, shot, allowFailed: true })).project
  }

  if (intent === 'recover_if_possible') {
    if (status === 'done') return project
    if (String(output.videoPath || output.localPath || '').trim()) {
      await normalizeShotVideoState(project, shot)
      return await cloneRepo.upsertProject(project)
    }
    if (isShotVideoAwaitingReplacementTask(output)) {
      return project
    }
    if (String(output.videoUrl || '').trim() || hasSucceededRemoteVideoResult(output)) {
      return (await downloadCompletedSegmentTask({ project, shot })).project
    }
    if (resolveEffectiveVideoTaskId(output.taskId, shot.generatedTaskId)) {
      return (await continueShotVideoResultFlow({ project, shot, allowFailed: true })).project
    }
    return project
  }

  if (intent === 'submit_if_needed') {
    if (status === 'done') return project
    if (isShotVideoAwaitingReplacementTask(output)) return project
    if (
      status === 'remote_succeeded_pending_download' ||
      status === 'downloading' ||
      ((status === 'failed_retryable' || status === 'polling_timeout' || status === 'failed') && hasSucceededRemoteVideoResult(output))
    ) {
      return (await downloadCompletedSegmentTask({ project, shot })).project
    }
    if (status === 'remote_running' || status === 'remote_pending' || status === 'submitting') {
      return (await continueShotVideoResultFlow({ project, shot, allowFailed: true })).project
    }
    return await cloneService.generateShotClip({
      cloneProjectId: projectId,
      shotId,
      forceRegenerate: false,
    })
  }

  return project
}

function normalizeContinuedShotVideoResult(result: Awaited<ReturnType<typeof continueShotVideoResultFlow>>) {
  return {
    project: result.project,
    status: result.status,
    synced: result.status === 'done' || Boolean((result as any).synced),
    task: 'task' in result ? result.task : undefined,
    reason: 'reason' in result ? result.reason : undefined,
  }
}

export function isDownloadReadyShotStatus(status: unknown) {
  const normalized = String(status || '').trim().toLowerCase()
  return normalized === 'downloading' || normalized === 'remote_succeeded_pending_download'
}

/** 自动流程进合成前正在跑视频质检的项目 */
const autoStoryboardVideoQualityInFlight = new Set<string>()
/** 进合成前的视频质检已经跑了几轮（质检本身反复出错时别一直卡着不合成） */
const autoStoryboardVideoQualityRounds = new Map<string, number>()
const AUTO_STORYBOARD_VIDEO_QUALITY_MAX_ROUNDS = 3

/** 自动流程停在「分镜视频」、又没有任务在等了：收尾或进入合成 */
async function settleAutoStoryboardVideos(projectId: string) {
  const key = autoRunStoryboardVideosKey(projectId)
  if (autoRunStoryboardVideosInFlight.has(key) || storyboardBatchVideoGenerationInFlight.has(storyboardBatchVideoGenerationKey(projectId)) || finalGateInFlight.has(projectId)) return
  const project = await cloneRepo.getProject(projectId)
  if (!project?.blueprint) return
  ensureCloneFlowState(project)
  const autoFlow = project.autoFlowStatus
  if (autoFlow?.status !== 'running' || autoFlow.currentStage !== 'storyboard_videos') return
  if (hasPendingRemoteStoryboardVideoWork(project)) return
  const shots = projectBlueprintShots(project)
  if (!shots.length || shots.some((shot) => gptFramesInFlight.has(gptFrameKey(projectId, shot.id)))) return
  // 刚提交、任务号还没回来的也算在跑
  if ((project.shotVideoOutputs ?? []).some((output) => Number(output.submissionLockedUntil ?? 0) > now() && !String(output.videoPath || output.localPath || '').trim())) return
  // 平台收下了但没回任务号：再等一会儿（30 分钟），不马上判失败
  if (shots.some((shot) => {
    const output = resolveShotVideoOutput(project, shot)
    const since = Number(output.submissionStartedAt || output.createdAt || 0)
    return !String(output.videoPath || output.localPath || '').trim() && Boolean(resolvePendingRemoteState(output.remoteStatus, output.remoteRaw)) && now() - since < 30 * 60_000
  })) return
  const hasVideo = (shot: ShotSpec) => {
    const output = resolveShotVideoOutput(project, shot)
    return Boolean(String(output.videoPath || output.localPath || shot.generatedClipPath || shot.uploadedAssetPath || '').trim())
  }
  const missing = shots.filter((shot) => !hasVideo(shot))
  if (missing.length) {
    const summary = `自动流程已停下：${missing.length} 个镜头没有出视频，可点「重新生成失败项」`
    setAutoFlowStage(project, 'storyboard_videos', 'partial_failed', summary)
    patchWorkflowV2(project, 'storyboard_videos', 'storyboard_videos', 'failed', summary)
    project.lastError = summary
    await cloneRepo.upsertProject(project)
    return
  }
  patchWorkflowV2(project, 'storyboard_videos', 'storyboard_videos', 'done')
  if (project.runMode !== 'auto' || String(project.finalCompose?.outputPath || '').trim()) {
    setAutoFlowStage(project, project.finalCompose?.outputPath ? 'final_compose' : 'storyboard_videos', 'done', '自动流程已完成')
    if (project.finalCompose?.outputPath) patchWorkflowV2(project, 'final_compose', 'final_compose', 'done')
    await cloneRepo.upsertProject(project)
    return
  }
  // 进合成前，还没做过视频质检的镜头先查完（后台续查下载的镜头也走这里）；查的时候有镜头被自动重新生成，就等它出完再说
  const qualityCredentials = await cloneRepo.getCredentials()
  const qualityPendingShotIds: string[] = []
  for (const shot of shots) {
    if (await isShotVideoQualityGatePending(project, shot, qualityCredentials).catch(() => false)) qualityPendingShotIds.push(shot.id)
  }
  const qualityRounds = autoStoryboardVideoQualityRounds.get(projectId) ?? 0
  if (qualityPendingShotIds.length && qualityRounds < AUTO_STORYBOARD_VIDEO_QUALITY_MAX_ROUNDS) {
    if (autoStoryboardVideoQualityInFlight.has(projectId)) return
    autoStoryboardVideoQualityInFlight.add(projectId)
    autoStoryboardVideoQualityRounds.set(projectId, qualityRounds + 1)
    console.log('[clone-debug] auto-storyboard-videos:quality-before-compose', { projectId, shotIds: qualityPendingShotIds })
    void runProjectShotVideoQualityGates(projectId, qualityPendingShotIds)
      .then(async (gates) => {
        autoStoryboardVideoQualityInFlight.delete(projectId)
        if (gates.some((item) => item.action === 'retry_submitted')) {
          // 有镜头重新提交了：交给续查，等新视频下载、质检完再合成
          scheduleRemoteStoryboardVideoReconcile(projectId, SHOT_VIDEO_RECONCILE_RETRY_DELAY_MS)
          return
        }
        await settleAutoStoryboardVideos(projectId)
      })
      .catch((error) => {
        console.warn('[clone-debug] auto-storyboard-videos:quality-before-compose-failed', { projectId, error: String((error as Error)?.message || error) })
      })
      .finally(() => autoStoryboardVideoQualityInFlight.delete(projectId))
    return
  }
  autoStoryboardVideoQualityRounds.delete(projectId)
  setAutoFlowStage(project, 'final_compose', 'running', '分镜视频已齐，自动进入成片合成')
  await cloneRepo.upsertProject(project)
  finalGateInFlight.add(projectId)
  void cloneService
    .autoRunCloneToFinalGate({ cloneProjectId: projectId })
    .catch(async (error: any) => {
      const latest = await cloneRepo.getProject(projectId)
      if (!latest) return
      const message = String(error?.message ?? error ?? '自动合成失败')
      setAutoFlowStage(latest, 'final_compose', 'failed', message)
      latest.lastError = message
      await cloneRepo.upsertProject(latest)
    })
    .finally(() => finalGateInFlight.delete(projectId))
}

export async function reconcileRemoteStoryboardVideosInternal(projectId: string) {
  let project = await cloneRepo.getProject(projectId)
  if (!project) throw new Error('复刻项目不存在')
  ensureCloneFlowState(project)
  console.log('[clone-debug] shot-video-reconcile:start', { projectId })
  const results: Array<{ shotId: string; status: string; taskId?: string; synced?: boolean; error?: string }> = []
  const shots = projectBlueprintShots(project).sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
  await refreshGenerationQueueRuntime(project.id)
  await mapWithConcurrency(shots, Math.min(shots.length || 1, GLOBAL_VIDEO_TASK_LIMITS.poll + GLOBAL_VIDEO_TASK_LIMITS.download), async (shot) => {
    const latestProject = await cloneRepo.getProject(projectId)
    if (!latestProject) return
    project = latestProject
    const currentProject = latestProject
    const currentShot = projectBlueprintShots(currentProject).find((item) => item.id === shot.id) || shot
    const output = resolveShotVideoOutput(currentProject, currentShot)
    const recoveredTaskHandleFromRaw =
      !String(output.taskId || '').trim() && !String(currentShot.generatedTaskId || '').trim()
        ? pickRecoverableTaskHandle(output.remoteRaw)
        : ''
    if (recoveredTaskHandleFromRaw) {
      syncSegmentVideoOutput(currentProject, currentShot, {
        taskId: recoveredTaskHandleFromRaw,
        sourceEvent: 'segment_submit_missing_task',
        error: undefined,
      })
      replaceProjectShot(currentProject, currentShot.id, {
        generatedTaskId: recoveredTaskHandleFromRaw,
        error: '',
      })
      project = await cloneRepo.upsertProject(currentProject)
      console.log('[clone-debug] shot-video-reconcile:recovered-task-handle-from-raw', {
        projectId,
        shotId: currentShot.id,
        taskHandle: recoveredTaskHandleFromRaw,
      })
    }
    const effectiveTaskId = resolveEffectiveVideoTaskId(
      output.taskId || recoveredTaskHandleFromRaw,
      currentShot.generatedTaskId || recoveredTaskHandleFromRaw,
    )
    console.log('[clone-debug] shot-video-reconcile:inspect', {
      projectId,
      shotId: currentShot.id,
      status: output.status,
      outputTaskId: String(output.taskId || '').trim() || undefined,
      blueprintTaskId: String(currentShot.generatedTaskId || '').trim() || undefined,
      taskId: effectiveTaskId || undefined,
      hasVideoUrl: Boolean(String(output.videoUrl || '').trim()),
      hasLocalVideo: Boolean(String(output.videoPath || output.localPath || '').trim()),
    })
    const local = await checkLocalTaskStatus({ project: currentProject, shot: currentShot })
    if (local.skip) {
      console.log('[clone-debug] shot-video-reconcile:local-result-hit', {
        projectId,
        shotId: currentShot.id,
        taskId: local.taskId || output.taskId || undefined,
        videoPath: local.videoPath,
        previousStatus: output.status,
      })
      syncSegmentVideoOutput(currentProject, currentShot, {
        status: 'done',
        taskId: local.taskId || output.taskId,
        videoPath: local.videoPath,
        localPath: local.videoPath,
        error: undefined,
        completedAt: output.completedAt || now(),
      })
      replaceProjectShot(currentProject, currentShot.id, {
        status: 'done',
        generatedClipPath: local.videoPath,
        generatedTaskId: local.taskId || output.taskId,
        error: '',
      })
      project = await cloneRepo.upsertProject(currentProject)
      results.push({ shotId: currentShot.id, status: 'done', taskId: local.taskId || output.taskId, synced: true })
      await refreshGenerationQueueRuntime(project.id)
      return
    }
    if (output.status === 'done') return
    if (!isRecoverableVideoStatus(output.status)) return
    const recoverTaskId = isShotVideoAwaitingReplacementTask(output) ? '' : effectiveTaskId
    if (!recoverTaskId) {
      const hasStoryboardFrameSource = Boolean(resolveStoryboardFrameSource(currentShot))
      const normalizedOutputStatus = String(output.status || '').trim().toLowerCase()
      if (
        hasStoryboardFrameSource &&
        (!normalizedOutputStatus || normalizedOutputStatus === 'idle')
      ) {
        results.push({ shotId: currentShot.id, status: normalizedOutputStatus || 'idle', synced: false })
        await refreshGenerationQueueRuntime(project.id)
        return
      }
      // 分镜图还在出、视频从没提交过：没有任务可查，不能判成失败
      const submitEvent = String(output.sourceEvent || '').trim()
      const neverSubmitted =
        !output.submissionStartedAt &&
        !String(output.remoteStatus || '').trim() &&
        !output.previousTaskIds?.length &&
        (!submitEvent || submitEvent === 'unspecified')
      if (neverSubmitted && (!hasStoryboardFrameSource || currentShot.gptFrameStatus === 'generating')) {
        results.push({ shotId: currentShot.id, status: 'idle', synced: false })
        await refreshGenerationQueueRuntime(project.id)
        return
      }
      const pendingRemoteState = resolvePendingRemoteState(output.remoteStatus, output.remoteRaw)
      const currentRetryCount = Number(currentShot.retryCount ?? shot.retryCount ?? 0)
      if (Number(output.submissionLockedUntil ?? 0) > now()) {
        console.log('[clone-debug] shot-video-reconcile:missing-task-but-submit-locked', {
          projectId,
          shotId: currentShot.id,
          status: output.status,
          submissionLockedUntil: output.submissionLockedUntil,
          submissionStartedAt: output.submissionStartedAt,
          sourceEvent: output.sourceEvent,
        })
        results.push({ shotId: currentShot.id, status: String(output.status || 'submitting'), synced: false })
        await refreshGenerationQueueRuntime(project.id)
        return
      }
      if (
        false &&
        pendingRemoteState &&
        isShotVideoSubmitStartedEvent(output.sourceEvent) &&
        currentRetryCount < AUTO_CLONE_VIDEO_RETRY_LIMIT &&
        String(output.sourceEvent || '').trim() !== 'segment_submit_missing_task'
      ) {
        console.log('[clone-debug] shot-video-reconcile:missing-task-force-regenerate', {
          projectId,
          shotId: currentShot.id,
          status: output.status,
          remoteStatus: output.remoteStatus,
          sourceEvent: output.sourceEvent,
          retryCount: currentRetryCount,
        })
        try {
          const retryProject = await cloneService.generateShotClip({
            cloneProjectId: currentProject.id,
            shotId: currentShot.id,
            forceRegenerate: true,
          })
          const retryShot = retryProject.blueprint?.shots.find((item) => item.id === currentShot.id) || currentShot
          const retryOutput = resolveShotVideoOutput(retryProject, retryShot)
          const retriedTaskId = resolveEffectiveVideoTaskId(retryOutput.taskId, retryShot.generatedTaskId)
          results.push({
            shotId: currentShot.id,
            status: retriedTaskId ? String(retryOutput.status || 'submitting') : 'failed_retryable',
            taskId: retriedTaskId || undefined,
            synced: Boolean(String(retryOutput.videoPath || retryOutput.localPath || retryShot.generatedClipPath || '').trim()),
            error: retriedTaskId ? undefined : String(retryOutput.error || retryShot.error || 'missing task after force regenerate').trim(),
          })
          await refreshGenerationQueueRuntime(retryProject.id)
          return
        } catch (error: any) {
          if (isShotVideoLocalPreconditionError(error?.message ?? error)) {
            const localPreconditionReason = `[local_failed] ${String(error?.message ?? error ?? '本地前置条件不足').trim()}`
            syncSegmentVideoOutput(currentProject, currentShot, {
              status: 'failed_terminal',
              error: localPreconditionReason,
              remoteStatus: output.remoteStatus,
              remoteRaw: output.remoteRaw,
              lastPollAt: now(),
            })
            replaceProjectShot(currentProject, currentShot.id, {
              status: 'failed',
              error: localPreconditionReason,
              generatedTaskId: undefined,
            })
            currentProject.lastError = localPreconditionReason
            setProjectErrorContext(currentProject, {
              ...apifoxContextByCapability(await cloneRepo.getCredentials(), 'video_start_end_to_video'),
              action: 'reconcile_remote_storyboard_videos_missing_task_id_local_precondition',
              message: localPreconditionReason,
              responseSnippet: JSON.stringify({
                shotId: currentShot.id,
                outputStatus: output.status,
                remoteStatus: String(output.remoteStatus || '').trim() || undefined,
                sourceEvent: String(output.sourceEvent || '').trim() || undefined,
                regenerateError: String(error?.message ?? error ?? '').trim(),
              }).slice(0, 500),
            })
            project = await cloneRepo.upsertProject(currentProject)
            results.push({
              shotId: currentShot.id,
              status: 'failed_terminal',
              error: localPreconditionReason,
              synced: false,
            })
            await refreshGenerationQueueRuntime(project?.id || currentProject.id)
            return
          }
          console.error('[clone-debug] shot-video-reconcile:missing-task-force-regenerate-failed', {
            projectId,
            shotId: currentShot.id,
            message: String(error?.message ?? error ?? 'unknown error'),
          })
        }
      }
      if (hasReachedShotVideoRetryLimit(currentRetryCount)) {
        const terminalReason = `[retry_limit] 该分镜视频自动重新生成已达到 ${AUTO_CLONE_VIDEO_RETRY_LIMIT} 次，已停止继续查询和处理，请手动检查或更换素材后再重试`
        syncSegmentVideoOutput(currentProject, currentShot, {
          status: 'failed_terminal',
          error: terminalReason,
          remoteStatus: output.remoteStatus,
          remoteRaw: output.remoteRaw,
          lastPollAt: now(),
          retryCount: currentRetryCount,
        })
        replaceProjectShot(currentProject, currentShot.id, {
          status: 'failed',
          error: terminalReason,
          generatedTaskId: undefined,
          retryCount: currentRetryCount,
        })
        currentProject.lastError = terminalReason
        project = await cloneRepo.upsertProject(currentProject)
        results.push({
          shotId: currentShot.id,
          status: 'failed_terminal',
          error: terminalReason,
          synced: false,
        })
        await refreshGenerationQueueRuntime(project.id)
        return
      }
      const reason = '当前分镜缺少可继续查询的 taskId，已跳过远端续查，请重新生成该分镜视频。'
      const missingTaskGraceActive = isShotVideoMissingTaskGraceActive(output)
      if (missingTaskGraceActive) {
        syncSegmentVideoOutput(currentProject, currentShot, {
          status: 'submitting',
          error: '[missing_task] 当前分镜暂未回写 taskId，已锁定等待远端回写，期间不会重复创建视频任务',
          remoteStatus: output.remoteStatus,
          remoteRaw: output.remoteRaw,
          lastPollAt: now(),
          submissionLockedUntil: Math.max(
            Number(output.submissionLockedUntil ?? 0),
            Number(output.submissionStartedAt ?? 0) + SHOT_VIDEO_MISSING_TASK_GRACE_MS,
          ),
          sourceEvent: 'segment_submit_missing_task',
        })
        replaceProjectShot(currentProject, currentShot.id, {
          status: 'generating',
          error: '',
          generatedTaskId: undefined,
        })
        project = await cloneRepo.upsertProject(currentProject)
        results.push({
          shotId: currentShot.id,
          status: 'submitting',
          synced: false,
          error: '[missing_task] 当前分镜暂未回写 taskId，已锁定等待远端回写，期间不会重复创建视频任务',
        })
        await refreshGenerationQueueRuntime(project.id)
        return
      }
      const shouldKeepMissingTaskRetryable =
        Boolean(pendingRemoteState) ||
        isShotVideoSubmitStartedEvent(output.sourceEvent) ||
        String(output.remoteStatus || '').trim().length > 0
      const normalizedMissingTaskReason = shouldKeepMissingTaskRetryable
        ? '[missing_task] 当前分镜暂未回写 taskId，但远端可能仍在处理，可继续自动恢复或稍后重试'
        : reason
      syncSegmentVideoOutput(currentProject, currentShot, {
        status: shouldKeepMissingTaskRetryable ? 'failed_retryable' : 'failed_terminal',
        error: normalizedMissingTaskReason,
        remoteStatus: output.remoteStatus,
        remoteRaw: output.remoteRaw,
        lastPollAt: now(),
      })
      replaceProjectShot(currentProject, currentShot.id, {
        status: 'failed',
        error: normalizedMissingTaskReason,
        generatedTaskId: undefined,
      })
      currentProject.lastError = normalizedMissingTaskReason
      setProjectErrorContext(currentProject, {
        ...apifoxContextByCapability(await cloneRepo.getCredentials(), 'video_start_end_to_video'),
        action: 'reconcile_remote_storyboard_videos_missing_task_id',
        message: normalizedMissingTaskReason,
        responseSnippet: JSON.stringify({
          shotId: currentShot.id,
          shotStatus: currentShot.status,
          outputStatus: output.status,
          outputTaskId: String(output.taskId || '').trim() || undefined,
          blueprintTaskId: String(currentShot.generatedTaskId || '').trim() || undefined,
          remoteStatus: String(output.remoteStatus || '').trim() || undefined,
          sourceEvent: String(output.sourceEvent || '').trim() || undefined,
          keepRetryable: shouldKeepMissingTaskRetryable,
        }).slice(0, 500),
      })
      project = await cloneRepo.upsertProject(currentProject)
      results.push({
        shotId: currentShot.id,
        status: shouldKeepMissingTaskRetryable ? 'failed_retryable' : 'failed_terminal',
        error: normalizedMissingTaskReason,
        synced: false,
      })
      await refreshGenerationQueueRuntime(project.id)
      return
    }
    if (isDownloadReadyShotStatus(output.status) && String(output.videoUrl || '').trim()) {
      const downloaded = await runVideoTaskPoolJob({
        pool: 'download',
        project: currentProject,
        shotId: currentShot.id,
        taskId: recoverTaskId,
        worker: () => downloadCompletedSegmentTask({ project: currentProject, shot: currentShot }),
      })
      results.push({
        shotId: currentShot.id,
        status: downloaded.status,
        taskId: recoverTaskId,
        synced: downloaded.status === 'done',
        error: downloaded.status === 'failed_retryable' ? downloaded.reason : undefined,
      })
      await refreshGenerationQueueRuntime(project.id)
      return
    }
    const polled = normalizeContinuedShotVideoResult(await continueShotVideoResultFlow({
      project: currentProject,
      shot: currentShot,
      allowFailed: true,
    }))
    results.push({ shotId: currentShot.id, status: polled.status, taskId: recoverTaskId, synced: polled.synced })
    await refreshGenerationQueueRuntime(project.id)
  })
  await settleAutoStoryboardVideos(projectId)
  const latest = await getReadonlyProjectWithRuntime((await cloneRepo.getProject(projectId)) || project)
  console.log('[clone-debug] shot-video-reconcile:done', {
    projectId,
    results,
    keepRunning: Boolean(latest?.blueprint && shouldKeepStoryboardVideoAutoRecoveryRunning(latest)),
  })
  if (latest?.blueprint && shouldKeepStoryboardVideoAutoRecoveryRunning(latest)) {
    storyboardVideoReconcilePending.add(projectId)
    scheduleRemoteStoryboardVideoReconcile(projectId, SHOT_VIDEO_RECONCILE_RETRY_DELAY_MS)
  }
  return { project: latest, results }
}

function flushScheduledRemoteStoryboardVideoReconcile() {
  storyboardVideoReconcileTimer = null
  const pendingProjectIds = Array.from(storyboardVideoReconcilePending)
  storyboardVideoReconcilePending.clear()
  for (const projectId of pendingProjectIds) {
    const safeProjectId = String(projectId || '').trim()
    if (!safeProjectId || storyboardVideoReconcileInFlight.has(safeProjectId)) continue
    storyboardVideoReconcileInFlight.add(safeProjectId)
    void withJobMember(`clone:${safeProjectId}`, () => reconcileRemoteStoryboardVideosInternal(safeProjectId))
      .catch(() => null)
      .finally(() => {
        storyboardVideoReconcileInFlight.delete(safeProjectId)
        if (storyboardVideoReconcilePending.has(safeProjectId)) {
          scheduleRemoteStoryboardVideoReconcile(safeProjectId, SHOT_VIDEO_RECONCILE_RETRY_DELAY_MS)
        }
      })
  }
}

export function scheduleRemoteStoryboardVideoReconcile(projectId: string, delayMs = 0) {
  const safeProjectId = String(projectId || '').trim()
  if (!safeProjectId) return
  storyboardVideoReconcilePending.add(safeProjectId)
  console.log('[clone-debug] shot-video-reconcile:schedule', {
    projectId: safeProjectId,
    delayMs: Math.max(0, Number(delayMs || 0)),
    pendingProjectCount: storyboardVideoReconcilePending.size,
    inFlight: storyboardVideoReconcileInFlight.has(safeProjectId),
  })
  if (storyboardVideoReconcileTimer) return
  storyboardVideoReconcileTimer = setTimeout(() => {
    flushScheduledRemoteStoryboardVideoReconcile()
  }, Math.max(0, Number(delayMs || 0)))
}

export function isMissingCloneProjectError(error: unknown) {
  const message = String((error as any)?.message ?? error ?? '').trim()
  return message.includes('复刻项目不存在')
}

export const cloneProjectWorkspaceService = createCloneProjectWorkspaceService({
  syncProjectBoundProductSnapshotFromLibrary,
  syncProjectBlueprintLayers,
  recoverLocalStoryboardFrames,
  getReadonlyProjectWithRuntime,
  pipelineStatusFromProject,
  buildProjectSummary,
})

export const cloneProductBindingService = createCloneProductBindingService({
  assertIdle: assertAutoRunIdle,
  bindProjectProductFromLibrary,
  refreshProductCanonicalSourceFromLibrary,
  refreshProductAnalysisFromLibrary,
  onProjectBound: async (project) => {
        enqueueBackgroundAutoRunIfReady(cloneService, project.id, 'after_bind_project_product')
  },
})

const cloneStoryboardGridWorkflow = createCloneStoryboardGridWorkflow({
  ensureCloneFlowState,
  patchWorkflowV2,
  syncProjectSelectedIdentity,
  assertStoryboardExtractionReady,
  selectedIdentityPack,
  projectBlueprintShots,
  replaceProjectShot,
  now,
  generateAllShotFrames: (input) => cloneService.generateAllShotFrames(input),
  imageProviderName,
  imageProviderModel,
})

async function recoverLocalStoryboardFrames(project: CloneProject) {
  if (!project.blueprint?.shots?.length) return project
  const projectRoot = join(getAppPaths().dataDir, 'viral-clone', project.id, 'shots')
  const analyzed = project.workflowV2?.stepStatus?.reference_analysis
  const analyzedAt = analyzed?.status === 'done' ? Number(analyzed.updatedAt || 0) : 0
  let changed = false
  const recoveredShots = await Promise.all(
    project.blueprint.shots.map(async (shot) => {
      const currentPath = String(shot.gptFirstFramePath || shot.generatedFirstFramePath || '').trim()
      if (currentPath || gptFramesInFlight.has(gptFrameKey(project.id, shot.id))) return shot
      const gptFrameDir = join(projectRoot, shot.id, 'gpt-frames')
      try {
        const files = await readdir(gptFrameDir, { withFileTypes: true })
        const candidates = await Promise.all(
          files
            .filter((entry) => entry.isFile())
            .map(async (entry) => {
              const name = entry.name.toLowerCase()
              if (!/\.(png|jpg|jpeg|webp)$/.test(name)) return null
              if (!name.includes('gpt_first_') || name.includes('_raw_')) return null
              const filePath = join(gptFrameDir, entry.name)
              const meta = await stat(filePath)
              return {
                filePath,
                mtimeMs: Number(meta.mtimeMs || 0),
              }
            }),
        )
        const latest = candidates
          .filter((item) => item && (!analyzedAt || item.mtimeMs >= analyzedAt))
          .sort((a, b) => Number(b?.mtimeMs || 0) - Number(a?.mtimeMs || 0))[0]
        if (!latest?.filePath) return shot
        changed = true
        return {
          ...shot,
          gptFirstFramePath: latest.filePath,
          generatedFirstFramePath: latest.filePath,
          gptFrameStatus: 'done' as const,
          gptFrameError: '',
          generatedSource: 'cloud' as const,
          status: 'ready' as const,
          error: '',
        }
      } catch {
        return shot
      }
    }),
  )
  if (!changed) return project
  project.blueprint = {
    ...project.blueprint,
    shots: recoveredShots,
  }
  project.storyboardFrames = recoveredShots
    .slice()
    .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
    .map((shot, index) => ({
      id: randomUUID(),
      shotId: shot.id,
      imagePath: String(shot.gptFirstFramePath || shot.generatedFirstFramePath || '').trim() || undefined,
      aspectRatio: '9:16' as const,
      status: String(shot.gptFirstFramePath || shot.generatedFirstFramePath || '').trim() ? 'cropped' : 'failed',
      error: String(shot.gptFrameError || shot.error || '').trim() || undefined,
      frameIndex: index,
      updatedAt: now(),
    }))
  return await cloneRepo.upsertProject(project)
}

export function humanizeModelPackError(error: unknown, credentials?: Partial<ModelCredentials>) {
  const message = String((error as any)?.message ?? error ?? '').trim()
  if (!message) return '模特生成失败，请稍后重试。'
  if (message.includes('连接超时')) {
    const provider = String(credentials?.imageProviderPrimary || '当前图片供应商').trim()
    return `${provider} 图片服务连接超时，请检查网络、代理或图片供应商配置后重试。`
  }
  if (message.includes('fetch failed')) {
    const provider = String(credentials?.imageProviderPrimary || '当前图片供应商').trim()
    return `${provider} 图片服务请求失败，请检查网络连通性与供应商服务状态。`
  }
  return message
}

/* ---------------- continuity (see continuity.ts) ---------------- */

function continuityRenderableShots(project: CloneProject) {
  return projectBlueprintShots(project)
    .slice()
    .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
    .filter((shot) => Boolean(resolveStoryboardFrameSource(shot)))
}

function continuityNextShot(project: CloneProject, shotId: string) {
  const shots = continuityRenderableShots(project)
  const index = shots.findIndex((item) => item.id === shotId)
  return index >= 0 ? shots[index + 1] : undefined
}

/**
 * Work out which shot boundaries were continuous in the reference video and which shots share one
 * long-take generation. Cached on the project; recomputed only when the shot list changes.
 * Returns true when the project was changed (caller persists it).
 */
export async function ensureProjectContinuityPlan(project: CloneProject) {
  const shots = continuityRenderableShots(project)
  const signature = shots
    .map((shot) => `${shot.id}:${shot.index}:${Number(shot.durationSec || 0).toFixed(2)}:${shot.referenceFramePaths?.start || ''}:${shot.referenceFramePaths?.end || ''}`)
    .join('|')
  if (project.continuityPlan?.signature === signature) return false
  const boundaries: Record<string, ContinuityBoundary> = {}
  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i]!
    const next = shots[i + 1]
    if (!next || Number(next.index) !== Number(shot.index) + 1) {
      boundaries[shot.id] = 'cut'
      continue
    }
    const similarity = await measureFrameSimilarity(
      shot.referenceFramePaths?.end || shot.referenceFramePaths?.mid,
      next.referenceFramePaths?.start || next.referenceFramePaths?.mid,
    )
    boundaries[shot.id] = classifyBoundary(similarity)
  }
  const groups = planLongTakeGroups(
    shots.map((shot) => ({ id: shot.id, durationSec: Number(shot.durationSec || 0), continuousWithNext: boundaries[shot.id] === 'continuous' })),
  )
  const memberships = buildLongTakeMemberships(
    groups,
    Object.fromEntries(shots.map((shot) => [shot.id, Number(shot.durationSec || 0)])),
  )
  for (const shot of shots) {
    replaceProjectShot(project, shot.id, {
      continuityWithNext: boundaries[shot.id],
      longTake: memberships[shot.id],
    })
  }
  project.continuityPlan = { signature, computedAt: now(), groups }
  console.log('[clone-debug] continuity-plan', { projectId: project.id, boundaries, groups })
  return true
}

function longTakeMemberText(shot: ShotSpec) {
  return String(shot.generationPrompt || shot.visualPrompt || shot.scriptText || shot.cameraDescription || '').trim()
}

/**
 * Point the other shots of a long take at the leader's remote task. Each of them then polls and
 * downloads that task through the normal per-shot flow and cuts its own part in saveSegmentDone.
 */
function attachLongTakeMembersToTask(input: {
  project: CloneProject
  leader: ShotSpec
  taskId: string
  created: { provider?: string; model?: string; endpointStyle?: string; baseUrl?: string; requestCapability?: CloneShotVideoOutput['requestCapability']; raw?: unknown }
  submissionFingerprint?: string
  submitStartedAt: number
  relayToShotId?: string
  /** Attach only these shots (default: the whole take). */
  onlyShotIds?: string[]
}) {
  const membership = input.leader.longTake
  const shotIds = membership?.shotIds?.length ? membership.shotIds : [input.leader.id]
  const tailShotId = shotIds[shotIds.length - 1]
  for (const shotId of shotIds) {
    if (input.onlyShotIds && !input.onlyShotIds.includes(shotId)) continue
    const member = projectBlueprintShots(input.project).find((item) => item.id === shotId)
    if (!member) continue
    const memberWindow = member.longTake
    const patch: Partial<ShotSpec> = {
      continuityRelayToShotId: shotId === tailShotId ? input.relayToShotId : undefined,
      longTakeWindow:
        memberWindow && shotIds.length > 1
          ? {
              taskId: input.taskId,
              leaderShotId: input.leader.id,
              offsetSec: memberWindow.offsetSec,
              durationSec: memberWindow.durationSec,
              groupDurationSec: memberWindow.groupDurationSec,
            }
          : undefined,
    }
    if (shotId === input.leader.id) {
      replaceProjectShot(input.project, shotId, patch)
      continue
    }
    const previous = resolveShotVideoOutput(input.project, member)
    replaceProjectShot(input.project, shotId, {
      ...patch,
      status: 'generating',
      error: '',
      generatedClipPath: undefined,
      generatedProvider: input.created.provider,
      generatedModel: input.created.model,
      generatedTaskId: input.taskId,
    })
    const refreshed = projectBlueprintShots(input.project).find((item) => item.id === shotId) || member
    syncSegmentVideoOutput(input.project, refreshed, {
      previousTaskIds: Array.from(
        new Set([...(previous.previousTaskIds ?? []), previous.taskId].filter((value): value is string => Boolean(String(value || '').trim()) && value !== input.taskId)),
      ),
      status: 'remote_running',
      provider: input.created.provider,
      model: input.created.model,
      endpointStyle: input.created.endpointStyle,
      baseUrl: input.created.baseUrl,
      requestCapability: input.created.requestCapability,
      taskId: input.taskId,
      videoPath: undefined,
      localPath: undefined,
      videoUrl: undefined,
      remoteStatus: 'created',
      remoteRaw: input.created.raw,
      error: undefined,
      submissionFingerprint: input.submissionFingerprint,
      submissionStartedAt: input.submitStartedAt,
      submissionLockedUntil: input.submitStartedAt + SHOT_VIDEO_SUBMISSION_LOCK_MS,
      sourceEvent: 'segment_submit_succeeded',
    })
  }
}

/** Cut this shot's part out of a downloaded long-take clip. Returns the path to use for the shot. */
async function resolveLongTakePartPath(input: { shot: ShotSpec; localPath: string; window?: LongTakeWindow }) {
  const localPath = String(input.localPath || '').trim()
  if (!input.window || !localPath || localPath.endsWith(LONG_TAKE_PART_SUFFIX)) return localPath
  try {
    const meta = await probeMedia(localPath)
    const clipDurationSec = Number(meta.durationSec || 0)
    if (!(clipDurationSec > 0)) return localPath
    const part = longTakePartWindow(input.window, clipDurationSec)
    const out = join(dirname(localPath), `${input.shot.id}${LONG_TAKE_PART_SUFFIX}`)
    await cutVideoPart({ src: localPath, out, startSec: part.startSec, durationSec: part.durationSec })
    // Keep the full take out of the managed clip name, so local-file reuse can never pick the whole take for one shot.
    if (basename(localPath) === 'generated_clip.mp4') {
      await rm(join(dirname(localPath), 'longtake-source.mp4'), { force: true }).catch(() => undefined)
      await copyFile(localPath, join(dirname(localPath), 'longtake-source.mp4')).catch(() => undefined)
      await rm(localPath, { force: true }).catch(() => undefined)
    }
    console.log('[clone-debug] long-take-part-cut', { shotId: input.shot.id, taskId: input.window.taskId, clipDurationSec, ...part, out })
    return out
  } catch (error) {
    console.warn('[clone-debug] long-take-part-cut-failed', { shotId: input.shot.id, message: String((error as Error)?.message ?? error) })
    return localPath
  }
}

export async function ensureAi666SegmentVideoTask(input: {
  project: CloneProject
  shot: ShotSpec
  firstFramePath: string
  lastFramePath?: string
  mode: CloneQualityMode
  forceRegenerate?: boolean
}): Promise<CloneProject> {
  const key = shotVideoCreateKey(input.project.id, input.shot.id)
  const inFlight = shotVideoCreateInFlight.get(key)
  if (inFlight) {
    console.log('[clone-debug] ensure-apifox-video-task:reuse-inflight-submit', {
      projectId: input.project.id,
      shotId: input.shot.id,
    })
    return await inFlight
  }
  const task: Promise<CloneProject> = (async (): Promise<CloneProject> => {
    const creds = await cloneRepo.getCredentials()
    const latestProject = (await cloneRepo.getProject(input.project.id)) || input.project
    ensureCloneFlowState(latestProject)
    if (await ensureProjectContinuityPlan(latestProject)) await cloneRepo.upsertProject(latestProject)
    const plannedShot = projectBlueprintShots(latestProject).find((item) => item.id === input.shot.id) || input.shot
    const membership = plannedShot.longTake && plannedShot.longTake.shotIds.length > 1 ? plannedShot.longTake : undefined

    // Part of a long take led by another shot: share (or start) the leader's task instead of submitting its own.
    if (membership && membership.leaderShotId !== plannedShot.id) {
      const leader = projectBlueprintShots(latestProject).find((item) => item.id === membership.leaderShotId)
      if (leader) {
        const leaderOutput = resolveShotVideoOutput(latestProject, leader)
        const leaderTaskId = resolveEffectiveVideoTaskId(leaderOutput.taskId, leader.generatedTaskId)
        const leaderTaskIsCurrent = Boolean(leaderTaskId) && leader.longTakeWindow?.taskId === leaderTaskId
        const leaderJustSubmitted = Number(leaderOutput.submissionStartedAt || 0) > now() - 90_000
        if (leaderTaskIsCurrent && (!input.forceRegenerate || leaderJustSubmitted)) {
          const tailShot = projectBlueprintShots(latestProject).find((item) => item.id === membership.shotIds[membership.shotIds.length - 1])
          attachLongTakeMembersToTask({
            project: latestProject,
            leader,
            taskId: leaderTaskId,
            created: {
              provider: leaderOutput.provider,
              model: leaderOutput.model,
              endpointStyle: leaderOutput.endpointStyle,
              baseUrl: leaderOutput.baseUrl,
              requestCapability: leaderOutput.requestCapability,
            },
            submissionFingerprint: leaderOutput.submissionFingerprint,
            submitStartedAt: now(),
            relayToShotId: tailShot?.continuityRelayToShotId,
            onlyShotIds: [plannedShot.id],
          })
          const saved = await cloneRepo.upsertProject(latestProject)
          // 提交视频的人；只是来看进度的不改
          rememberJobMember(`clone:${saved.id}`)
          scheduleRemoteStoryboardVideoReconcile(saved.id, 0)
          return saved
        }
        const leaderFrame = resolveStoryboardFrameSource(leader)
        if (leaderFrame) {
          console.log('[clone-debug] long-take:route-to-leader', { projectId: latestProject.id, shotId: plannedShot.id, leaderShotId: leader.id })
          return await ensureAi666SegmentVideoTask({
            project: latestProject,
            shot: leader,
            firstFramePath: leaderFrame,
            mode: input.mode,
            forceRegenerate: input.forceRegenerate,
          })
        }
      }
    }

    // Relay: end this clip on the next piece's start frame when the reference ran straight through.
    const groupShotIds = membership?.shotIds ?? [plannedShot.id]
    const tailShotId = groupShotIds[groupShotIds.length - 1]!
    const tailShot = projectBlueprintShots(latestProject).find((item) => item.id === tailShotId)
    const hasExplicitEndFrame = Boolean(input.lastFramePath) && input.lastFramePath !== input.firstFramePath
    let relayToShotId: string | undefined
    if (!hasExplicitEndFrame && tailShot?.continuityWithNext === 'continuous') {
      const next = continuityNextShot(latestProject, tailShotId)
      const nextFrame = next ? resolveStoryboardFrameSource(next) : ''
      if (next && nextFrame && nextFrame !== input.firstFramePath) {
        input = { ...input, lastFramePath: nextFrame }
        relayToShotId = next.id
      }
    }
    const capability = input.lastFramePath ? 'video_start_end_to_video' : 'video_image_to_video'
    // 向平台要的时长：连续镜头按整组时长，普通分镜按自己的时长；向上取整后收敛到模型支持的档位
    // （不认识的模型沿用平台默认）。合成时再按分镜时长剪回。
    const targetDurationSec = membership ? membership.groupDurationSec : Number(plannedShot.durationSec || 0)
    const requestedDurationSec =
      targetDurationSec > 0
        ? resolveRequestedShotVideoDurationSec({
            credentials: creds,
            capability,
            targetSec: targetDurationSec,
            hasLastFrame: Boolean(input.lastFramePath),
          })
        : undefined
    const provider = 'apifox_hub'
    const model = videoProviderModel(creds)
    const endpointStyle = resolveApifoxHubCredentials(creds, 'video')?.videoEndpointStyle
    const submissionFingerprint = computeShotVideoSubmissionFingerprint({
      project: latestProject,
      shot: input.shot,
      firstFramePath: input.firstFramePath,
      lastFramePath: input.lastFramePath || input.firstFramePath,
      provider,
      model,
      requestCapability: capability,
    })
    ensureCloneFlowState(latestProject)
    let latestShot = projectBlueprintShots(latestProject).find((item) => item.id === input.shot.id) || input.shot
    clearInvalidVideoTaskMapping(latestProject, latestShot, 'before-apifox-video-create')
    let existing = resolveShotVideoOutput(latestProject, latestShot)
    if (input.forceRegenerate && (existing.videoPath || existing.localPath || existing.taskId || latestShot.generatedClipPath)) {
      syncSegmentVideoOutput(latestProject, latestShot, {
        previousTaskIds: Array.from(
          new Set(
            [...(existing.previousTaskIds ?? []), existing.taskId].filter(
              (value): value is string => Boolean(String(value || '').trim()),
            ),
          ),
        ),
        taskId: undefined,
        provider: undefined,
        model: undefined,
        videoPath: undefined,
        localPath: undefined,
        videoUrl: undefined,
        remoteStatus: undefined,
        remoteRaw: undefined,
        error: undefined,
        submissionFingerprint: undefined,
        submissionStartedAt: undefined,
        submissionLockedUntil: undefined,
        status: 'submitting',
        completedAt: undefined,
      })
      replaceProjectShot(latestProject, latestShot.id, {
        generatedClipPath: undefined,
        generatedTaskId: undefined,
        generatedProvider: undefined,
        generatedModel: undefined,
        generatedSource: undefined,
        error: '',
        status: 'generating',
        qualityStatus: 'unchecked',
        qualityReasons: [],
        canEnterRender: false,
      })
      await cloneRepo.upsertProject(latestProject)
      latestShot = projectBlueprintShots(latestProject).find((item) => item.id === input.shot.id) || {
        ...latestShot,
        generatedClipPath: undefined,
        generatedTaskId: undefined,
      }
      existing = resolveShotVideoOutput(latestProject, latestShot)
    }
    console.log('[clone-debug] ensure-apifox-video-task:existing-output', {
      projectId: latestProject.id,
      shotId: latestShot.id,
      taskId: existing.taskId,
      videoPath: existing.videoPath,
      localPath: existing.localPath,
      remoteStatus: existing.remoteStatus,
      shotGeneratedClipPath: latestShot.generatedClipPath,
      submissionFingerprint,
      submissionLockedUntil: existing.submissionLockedUntil,
      forceRegenerate: Boolean(input.forceRegenerate),
    })
    if (!input.forceRegenerate && (existing.videoPath || latestShot.generatedClipPath)) {
      console.log('[clone-debug] ensure-apifox-video-task:reuse-existing-video', {
        projectId: latestProject.id,
        shotId: latestShot.id,
        taskId: existing.taskId,
        videoPath: existing.videoPath || latestShot.generatedClipPath,
      })
      return await saveSegmentDone({
        project: latestProject,
        shot: latestShot,
        taskId: existing.taskId,
        provider: existing.provider || provider,
        model: existing.model || model,
        endpointStyle: existing.endpointStyle || endpointStyle,
        baseUrl: existing.baseUrl || resolveApifoxHubCredentials(creds, 'video')?.baseUrl,
        requestCapability: existing.requestCapability || capability,
        localPath: existing.videoPath || latestShot.generatedClipPath || '',
      })
    }
    if (existing.taskId) {
      console.log('[clone-debug] ensure-apifox-video-task:poll-existing-task', {
        projectId: latestProject.id,
        shotId: latestShot.id,
        taskId: existing.taskId,
        remoteStatus: existing.remoteStatus,
      })
      return await cloneRepo.upsertProject(latestProject)
    }
    const resetSubmissionLockOnly =
      Boolean(input.forceRegenerate) &&
      !String(existing.taskId || '').trim() &&
      !String(existing.videoPath || existing.localPath || latestShot.generatedClipPath || '').trim() &&
      (
        String(existing.sourceEvent || '').trim().toLowerCase() === 'force_regenerate_reset' ||
        String(existing.status || '').trim().toLowerCase() === 'submitting'
      )
    if (!resetSubmissionLockOnly && isShotVideoSubmissionLocked(existing, submissionFingerprint)) {
      console.log('[clone-debug] ensure-apifox-video-task:submission-locked', {
        projectId: latestProject.id,
        shotId: latestShot.id,
        submissionLockedUntil: existing.submissionLockedUntil,
        submissionFingerprint,
      })
      return await cloneRepo.upsertProject(latestProject)
    }
    const orderedRefs = resolveShotVideoOrderedReferencePaths(latestProject, latestShot, input.firstFramePath)
    const uploadedOrderedReferenceImages = (
      await Promise.all(
        orderedRefs.orderedReferenceImagePaths.map(async (path) => {
          return await publicUrlForCloudFrame(creds, path, 'apifox-storyboard-ref')
        }),
      )
    ).filter(Boolean)
    const uploadedLastFrameImage = input.lastFramePath
      ? input.lastFramePath === input.firstFramePath
        ? uploadedOrderedReferenceImages[0]
        : await publicUrlForCloudFrame(creds, input.lastFramePath, 'apifox-storyboard-last-frame')
      : undefined
    const submitStartedAt = now()
    syncSegmentVideoOutput(latestProject, latestShot, {
      status: 'submitting',
      provider,
      model,
      endpointStyle,
      baseUrl: resolveApifoxHubCredentials(creds, 'video')?.baseUrl,
      requestCapability: capability,
      error: undefined,
      submissionFingerprint,
      submissionStartedAt: submitStartedAt,
      submissionLockedUntil: submitStartedAt + SHOT_VIDEO_SUBMISSION_LOCK_MS,
      sourceEvent: 'segment_submit_started',
    })
    await cloneRepo.upsertProject(latestProject)
    console.log('[clone-debug] create-apifox-video-task:start', {
      projectId: latestProject.id,
      shotId: latestShot.id,
      capability,
      model,
      orderedReferenceImages: uploadedOrderedReferenceImages,
      productReferenceCount: orderedRefs.productReferenceImagePaths.length,
      modelReferenceCount: orderedRefs.modelReferenceImagePaths.length,
      storyboardReferenceCount: orderedRefs.storyboardReferenceImagePaths.length,
      hasLastFramePath: Boolean(input.lastFramePath),
      localLastFramePath: input.lastFramePath || undefined,
      uploadedLastImage: uploadedLastFrameImage || undefined,
      lastImageSent: Boolean(uploadedLastFrameImage),
      submissionFingerprint,
      submitStartedAt,
    })
    // Same category resolution as the prompt preview: the shot's own type, else the bound product.
    const submitProductType = resolveShotPromptProductType(latestProject, latestShot)
    const submitShot = { ...latestShot, productType: submitProductType }
    const shotApifoxPrompt = buildFinalShotVideoPositivePrompt({
      shot: submitShot,
      productIdentityText: String(latestShot.productIdentityText || latestShot.materialNeed || '').trim(),
      productMode: detectProductMode(submitProductType),
      composeOptimizationPatch: getProjectComposeOptimizationPatch(latestProject),
      composeBodyUpgradePlan: getProjectComposeBodyUpgradePlan(latestProject),
    })
    const finalApifoxPrompt = membership
      ? buildLongTakePrompt(
          shotApifoxPrompt,
          membership.shotIds.map((shotId) => {
            const member = projectBlueprintShots(latestProject).find((item) => item.id === shotId)
            return {
              offsetSec: member?.longTake?.offsetSec ?? 0,
              durationSec: member?.longTake?.durationSec ?? Number(member?.durationSec || 0),
              text: member ? longTakeMemberText(member) : '',
            }
          }),
        )
      : shotApifoxPrompt
    const finalApifoxNegativePrompt = buildVideoNegativePrompt(
      submitShot,
      String(latestShot.compiledNegativePrompt || '').trim(),
    )
    console.log('[clone-debug] final-shot-video-prompts', {
      projectId: latestProject.id,
      shotId: latestShot.id,
      provider: provider,
      capability,
      model,
      compiledPrompt: String(latestShot.compiledPrompt || '').trim(),
      finalPrompt: finalApifoxPrompt,
      compiledNegativePrompt: String(latestShot.compiledNegativePrompt || '').trim(),
      finalNegativePrompt: finalApifoxNegativePrompt,
    })
    const auditTrigger: CloneShotVideoSubmissionAuditLog['trigger'] =
      existing.sourceEvent === 'storyboard_video_batch_submit_started'
        ? 'batch_submit'
        : input.forceRegenerate
          ? 'force_regenerate_submit'
          : latestProject.autoFlowStatus?.status === 'running'
            ? 'auto_run_submit'
            : 'single_submit'
    appendShotVideoSubmissionAuditLog(latestProject, {
      shotId: latestShot.id,
      shotIndex: Number(latestShot.index ?? 0) || undefined,
      trigger: auditTrigger,
      provider,
      model,
      requestCapability: capability,
      submissionFingerprint,
      firstFramePath: String(input.firstFramePath || '').trim() || undefined,
      lastFramePath: String(input.lastFramePath || input.firstFramePath || '').trim() || undefined,
      sourceEvent: existing.sourceEvent || 'segment_submit_started',
      status: 'request_started',
    })
    await cloneRepo.upsertProject(latestProject)
    let created
    try {
      const requestedVideoSize = resolveShotRequestedVideoSize(latestProject, latestShot)
      const requestedAspectRatio = resolveProjectVideoAspectRatio(latestProject, latestShot)
      created = await createAi666VideoTask({
        credentials: creds,
        capability,
        prompt: finalApifoxPrompt,
        negativePrompt: finalApifoxNegativePrompt,
        image: uploadedOrderedReferenceImages[0],
        lastImage: uploadedLastFrameImage,
        referenceImages: [],
        durationSec: requestedDurationSec,
        aspectRatio: requestedAspectRatio,
        xibapiSize: requestedVideoSize,
      })
    } catch (error: any) {
      appendShotVideoSubmissionAuditLog(latestProject, {
        shotId: latestShot.id,
        shotIndex: Number(latestShot.index ?? 0) || undefined,
        trigger: auditTrigger,
        provider,
        model,
        requestCapability: capability,
        submissionFingerprint,
        firstFramePath: String(input.firstFramePath || '').trim() || undefined,
        lastFramePath: String(input.lastFramePath || input.firstFramePath || '').trim() || undefined,
        sourceEvent: 'segment_submit_request_failed',
        status: 'request_failed',
        error: String(error?.message ?? error ?? '').trim() || undefined,
      })
      await cloneRepo.upsertProject(latestProject)
      if (isMaybePaid(error)) throw carryPaid(new Error(`${String(error?.message ?? error)}${VIDEO_PAID_HINT}`), error)
      throw error
    }
    if (created.directOutputUrl) {
      appendShotVideoSubmissionAuditLog(latestProject, {
        shotId: latestShot.id,
        shotIndex: Number(latestShot.index ?? 0) || undefined,
        trigger: auditTrigger,
        provider: created.provider,
        model: created.model,
        requestCapability: created.requestCapability,
        submissionFingerprint,
        firstFramePath: String(input.firstFramePath || '').trim() || undefined,
        lastFramePath: String(input.lastFramePath || input.firstFramePath || '').trim() || undefined,
        remoteStatus: 'succeeded',
        sourceEvent: 'segment_submit_direct_output_received',
        status: 'direct_output',
      })
      const outDir = join(getAppPaths().dataDir, 'viral-clone', latestProject.id, 'shots', latestShot.id)
      await mkdir(outDir, { recursive: true })
      const outPath = join(outDir, 'generated_clip.mp4')
      await downloadAtlasToFile(created.directOutputUrl, outPath, `${videoProviderLabel(creds)} 直出结果下载`)
      syncSegmentVideoOutput(latestProject, latestShot, {
        submissionFingerprint: undefined,
        submissionStartedAt: undefined,
        submissionLockedUntil: undefined,
        sourceEvent: 'segment_submit_direct_output_received',
      })
      if (membership) {
        // Provider returned the long take directly: give every member a copy and let each cut its part.
        const directTaskId = `direct-${submitStartedAt}`
        attachLongTakeMembersToTask({
          project: latestProject,
          leader: latestShot,
          taskId: directTaskId,
          created,
          submitStartedAt,
          relayToShotId,
        })
        for (const shotId of membership.shotIds) {
          const member = projectBlueprintShots(latestProject).find((item) => item.id === shotId)
          if (!member?.longTakeWindow) continue
          const memberDir = join(getAppPaths().dataDir, 'viral-clone', latestProject.id, 'shots', shotId)
          await mkdir(memberDir, { recursive: true })
          const memberPath = join(memberDir, 'generated_clip.mp4')
          if (memberPath !== outPath) await copyFile(outPath, memberPath)
          await saveSegmentDone({
            project: latestProject,
            shot: member,
            provider: created.provider,
            model: created.model,
            endpointStyle: created.endpointStyle,
            baseUrl: created.baseUrl,
            requestCapability: created.requestCapability,
            videoUrl: created.directOutputUrl,
            localPath: memberPath,
            remoteStatus: 'succeeded',
            longTakeWindow: member.longTakeWindow,
          })
        }
        return (await cloneRepo.getProject(latestProject.id)) || latestProject
      }
      replaceProjectShot(latestProject, latestShot.id, { continuityRelayToShotId: relayToShotId, longTakeWindow: undefined })
      return await saveSegmentDone({
        project: latestProject,
        shot: latestShot,
        provider: created.provider,
        model: created.model,
        endpointStyle: created.endpointStyle,
        baseUrl: created.baseUrl,
        requestCapability: created.requestCapability,
        videoUrl: created.directOutputUrl,
        localPath: outPath,
        remoteStatus: 'succeeded',
        remoteRaw: created.raw,
      })
    }
    if (!created.taskId) {
      const reason = `[missing_task] ${videoProviderLabel(creds)} 返回结果缺少 taskId，无法继续查询云端视频任务`
      const createdRemoteStatus =
        String(created.raw?.data?.status || created.raw?.status || created.raw?.data?.state || created.raw?.state || 'created').trim() ||
        'created'
      appendShotVideoSubmissionAuditLog(latestProject, {
        shotId: latestShot.id,
        shotIndex: Number(latestShot.index ?? 0) || undefined,
        trigger: auditTrigger,
        provider,
        model,
        requestCapability: capability,
        submissionFingerprint,
        firstFramePath: String(input.firstFramePath || '').trim() || undefined,
        lastFramePath: String(input.lastFramePath || input.firstFramePath || '').trim() || undefined,
        remoteStatus: createdRemoteStatus,
        sourceEvent: 'segment_submit_missing_task',
        status: 'missing_task',
      })
      console.error('[clone-debug] ensure-apifox-video-task:missing-task-id', {
        projectId: latestProject.id,
        shotId: latestShot.id,
        capability,
        provider,
        model,
        remoteStatus: createdRemoteStatus,
        raw: created.raw,
      })
      replaceProjectShot(latestProject, latestShot.id, {
        status: 'generating',
        error: '',
        generatedTaskId: undefined,
      })
      syncSegmentVideoOutput(latestProject, latestShot, {
        status: 'submitting',
        error: reason,
        remoteStatus: createdRemoteStatus,
        remoteRaw: created.raw,
        submissionLockedUntil: Math.max(
          submitStartedAt + SHOT_VIDEO_SUBMISSION_LOCK_MS,
          submitStartedAt + SHOT_VIDEO_MISSING_TASK_GRACE_MS,
        ),
        sourceEvent: 'segment_submit_missing_task',
      })
      latestProject.lastError = ''
      await cloneRepo.upsertProject(latestProject)
      return latestProject
    }
    console.log('[clone-debug] create-apifox-video-task:done', {
      projectId: latestProject.id,
      shotId: latestShot.id,
      taskId: created.taskId,
      provider: created.provider,
      model: created.model,
      submissionFingerprint,
    })
    appendShotVideoSubmissionAuditLog(latestProject, {
      shotId: latestShot.id,
      shotIndex: Number(latestShot.index ?? 0) || undefined,
      trigger: auditTrigger,
      provider: created.provider,
      model: created.model,
      requestCapability: created.requestCapability,
      submissionFingerprint,
      firstFramePath: String(input.firstFramePath || '').trim() || undefined,
      lastFramePath: String(input.lastFramePath || input.firstFramePath || '').trim() || undefined,
      taskId: created.taskId,
      remoteStatus: 'created',
      sourceEvent: 'segment_submit_succeeded',
      status: 'task_accepted',
    })
    replaceProjectShot(latestProject, latestShot.id, {
      status: 'generating',
      error: '',
      generatedClipPath: undefined,
      generatedProvider: created.provider,
      generatedModel: created.model,
      generatedTaskId: created.taskId,
    })
    const refreshedShotAfterSubmit =
      projectBlueprintShots(latestProject).find((item) => item.id === latestShot.id) || latestShot
    syncSegmentVideoOutput(latestProject, refreshedShotAfterSubmit, {
      status: 'remote_running',
      provider: created.provider,
      model: created.model,
      endpointStyle: created.endpointStyle,
      baseUrl: created.baseUrl,
      requestCapability: created.requestCapability,
      taskId: created.taskId,
      videoPath: undefined,
      localPath: undefined,
      remoteStatus: 'created',
      remoteRaw: created.raw,
      error: undefined,
      submissionFingerprint,
      submissionStartedAt: submitStartedAt,
      submissionLockedUntil: submitStartedAt + SHOT_VIDEO_SUBMISSION_LOCK_MS,
      sourceEvent: 'segment_submit_succeeded',
    })
    attachLongTakeMembersToTask({
      project: latestProject,
      leader: projectBlueprintShots(latestProject).find((item) => item.id === latestShot.id) || latestShot,
      taskId: created.taskId,
      created,
      submissionFingerprint,
      submitStartedAt,
      relayToShotId,
    })
    console.log('[clone-debug] continuity-submit', {
      projectId: latestProject.id,
      shotId: latestShot.id,
      longTakeShotIds: membership?.shotIds,
      relayToShotId,
      requestedDurationSec,
      taskId: created.taskId,
    })
    const savedProject = await cloneRepo.upsertProject(latestProject)
    rememberJobMember(`clone:${savedProject.id}`)
    scheduleRemoteStoryboardVideoReconcile(savedProject.id, 0)
    return savedProject
  })().finally(() => {
    shotVideoCreateInFlight.delete(key)
  })
  shotVideoCreateInFlight.set(key, task)
  return await task
}

export function __test_resolveStoryboardSceneFitRefs(input: {
  projectIdentityGridPath?: string
  productRefs?: string[]
  modelPackRefs?: string[]
  thumbnailPath?: string
  continuityAnchorPath?: string
  mode?: 'start' | 'end'
  storyboardReferenceMode?: 'model_presentation' | 'product_closeup'
}) {
  return compactStoryboardImageRefs({
    identityGridPath: input.projectIdentityGridPath,
    productRefs: input.productRefs ?? [],
    modelPackRefs: input.modelPackRefs ?? [],
    thumbnailPath: input.thumbnailPath,
    continuityAnchorPath: input.continuityAnchorPath,
    mode: input.mode ?? 'start',
    storyboardReferenceMode: input.storyboardReferenceMode,
  })
}

export function __test_resolveStoryboardReferenceModeForProject(project: CloneProject, shot: ShotSpec) {
  return resolveStoryboardReferenceModeForProject(project, shot)
}

export function __test_resolveForcedModelSceneMode(project: CloneProject, shot: ShotSpec) {
  return resolveForcedModelSceneMode(project, shot)
}

export function __test_storyboardPrimaryProductRefs(project: CloneProject) {
  return storyboardPrimaryProductRefs(project)
}

export function __test_bindProjectProductSnapshot(input: {
  project: CloneProject
  product: Product
}) {
  const project = structuredClone(input.project) as CloneProject
  const cachedProduct = input.product
  const originalRefs = collectCloneProductImageRefs(cachedProduct)
  const analysisBoardPath = String((cachedProduct as any).analysisBoardPath || '').trim()
  const canonicalSourcePath = String((cachedProduct as any).canonicalSourcePath || '').trim()
  const preferredRefs = analysisBoardPath
    ? [analysisBoardPath]
    : Array.from(new Set([canonicalSourcePath].filter(Boolean)))
  const effectiveRefs = preferredRefs.length ? preferredRefs : originalRefs

  project.productId = cachedProduct.id
  project.originalProductReferenceImagePaths = originalRefs
  project.sanitizedProductReferenceImagePaths = effectiveRefs
  project.productReferenceImagePaths = effectiveRefs
  project.boundProductSnapshot = {
    id: cachedProduct.id,
    name: String(cachedProduct.name || '').trim(),
    type: String(cachedProduct.type || '').trim(),
    remark: String(cachedProduct.remark || '').trim() || undefined,
    coverImagePath: String(cachedProduct.coverImagePath || originalRefs[0] || '').trim() || undefined,
    analysisBoardPath: analysisBoardPath || undefined,
    analysisBoardStatus: analysisBoardPath ? 'done' : 'idle',
    canonicalSourcePath: analysisBoardPath ? analysisBoardPath : canonicalSourcePath || String(originalRefs[0] || '').trim() || undefined,
    canonicalSourceStatus: analysisBoardPath || canonicalSourcePath ? 'done' : 'idle',
    productAnalysis: normalizeStoredProductAnalysis((cachedProduct as any).productAnalysis, normalizeProductType(String(cachedProduct.type || 'general'))),
    originalImagePaths: originalRefs,
    frozenReferenceImagePaths: effectiveRefs,
    boundAt: now(),
    updatedAt: now(),
  }
  return project
}

export function __test_syncBoundProductSnapshotFromLibrary(project: CloneProject, product: Product) {
  const working = structuredClone(project) as CloneProject
  const originalRefs = collectCloneProductImageRefs(product)
  const normalizedProductAnalysis = normalizeStoredProductAnalysis((product as any).productAnalysis, normalizeProductType(String(product.type || 'general')))
  const analysisBoardPath = String((product as any).analysisBoardPath || '').trim()
  const canonicalSourcePath = String((product as any).canonicalSourcePath || '').trim()
  const frozenReferenceImagePaths = analysisBoardPath
    ? [analysisBoardPath]
    : Array.from(new Set([canonicalSourcePath].filter(Boolean)))
  const boundAt =
    working.boundProductSnapshot?.boundAt ||
    working.baseBlueprint?.consistencyAssets?.boundProductSnapshot?.boundAt ||
    working.blueprint?.consistencyAssets?.boundProductSnapshot?.boundAt ||
    now()
  const nextSnapshot: NonNullable<CloneProject['boundProductSnapshot']> = {
    id: product.id,
    name: String(product.name || '').trim(),
    type: String(product.type || '').trim(),
    storyboardTemplateType:
      (product as any).storyboardTemplateType === 'general' ||
      (product as any).storyboardTemplateType === 'jewelry' ||
      (product as any).storyboardTemplateType === 'ecommerce_packaging' ||
      (product as any).storyboardTemplateType === 'lifestyle_interaction'
        ? (product as any).storyboardTemplateType
        : undefined,
    remark: String(product.remark || '').trim() || undefined,
    coverImagePath: String(product.coverImagePath || originalRefs[0] || '').trim() || undefined,
    analysisBoardPath: analysisBoardPath || undefined,
    analysisBoardStatus: analysisBoardPath ? 'done' : 'idle',
    canonicalSourcePath: analysisBoardPath ? analysisBoardPath : canonicalSourcePath || String(originalRefs[0] || '').trim() || undefined,
    canonicalSourceStatus: analysisBoardPath || canonicalSourcePath ? 'done' : 'idle',
    productAnalysis: normalizedProductAnalysis,
    originalImagePaths: originalRefs,
    frozenReferenceImagePaths: frozenReferenceImagePaths.length ? frozenReferenceImagePaths : originalRefs,
    boundAt,
    updatedAt: now(),
  }
  working.boundProductSnapshot = nextSnapshot
  return working
}

export function __test_advanceAutoRunWorkflow(project: CloneProject, phase: 'script_generation' | 'storyboard_design') {
  return advanceAutoRunWorkflow(project, phase)
}

export const cloneService = {
  ...cloneProjectMethods,
  ...cloneScriptMethods,

  async analyzeReference(input: {
    videoPath: string
    locale?: CloneLocale
    strength?: 'structure'
  }) {
    return await this.createCloneBlueprintFromReference(input)
  },

  async autoRunCloneToStoryboardVideos(input: {
    cloneProjectId: string
    variantCount?: number
    selectedModelIdentityId?: string
    productReferenceImagePaths?: string[]
    autoBindModelPack?: boolean
    /**
     * 无人值守复刻（autoClone）用：补出图走 generateProjectFramesAuto（贴真实商品 + 出图质检 + 自动重出），
     * 出视频走 generateProjectVideosAuto（等视频出完 + 视频质检 + 不合格自动重新生成），都完了才进合成。
     * 脚本、模特自动挑选和其他步骤不变。
     */
    autoQuality?: boolean
    /** autoQuality 时出视频最多等多久（毫秒），默认 30 分钟；没等完的交给后台续查 */
    videoWaitMs?: number
  }) {
    const autoRunLockKey = autoRunStoryboardVideosKey(input.cloneProjectId)
    const existingAutoRun = autoRunStoryboardVideosInFlight.get(autoRunLockKey)
    if (existingAutoRun) {
      console.log('[clone-debug] auto-run-storyboard-videos:reuse-inflight', {
        cloneProjectId: input.cloneProjectId,
      })
      return await existingAutoRun
    }
    const autoRunTask = (async () => {
    let project = await cloneRepo.getProject(input.cloneProjectId)
    if (!project) throw new Error('复刻项目不存在')
    ensureCloneFlowState(project)
    ensureAutoFlowStatus(project)
    setAutoFlowStage(project, 'reference_analysis', 'running', '自动复制流程启动')
    await cloneRepo.upsertProject(project)

    if (input.selectedModelIdentityId && project.selectedModelIdentityId !== input.selectedModelIdentityId) {
      project = await this.selectProjectModelIdentity({
        cloneProjectId: project.id,
        identityId: input.selectedModelIdentityId,
        internal: true,
      })
    }
    // Started without a model (AI 制片人): pick one now, before the identity grid is drawn for it.
    if (input.autoBindModelPack && !resolveAutoRunModelIdentityId(project)) {
      const picked = pickAutoRunModelIdentity(project, await cloneRepo.listModelIdentityLibrary(), await cloneRepo.listProjects())
      if (!picked) throw new Error('模特库里还没有可用的模特，请先到「模特库」生成一个模特，再回来继续')
      await syncProjectSelectedIdentity(project, picked.id)
      project = await cloneRepo.upsertProject(project)
    }
    if (!String(project.referenceVideoPath || '').trim()) throw new Error('请先绑定参考视频')
    if (!project.baseBlueprint?.shots?.length) {
      const analyzed = await this.createCloneBlueprintFromReference({
        cloneProjectId: project.id,
        videoPath: project.referenceVideoPath,
        locale: project.locale,
        strength: 'structure',
      })
      project = analyzed.project
    }
    const requestedProductRefs = Array.isArray(input.productReferenceImagePaths)
      ? Array.from(new Set(input.productReferenceImagePaths.map((item) => String(item || '').trim()).filter(Boolean)))
      : []
    const existingOriginalRefs = Array.from(
      new Set((project.originalProductReferenceImagePaths ?? []).map((item) => String(item || '').trim()).filter(Boolean)),
    )
    const shouldRefreshProductRefs =
      requestedProductRefs.length > 0 &&
      (!hasReusableBoundProductSnapshot(project) ||
        requestedProductRefs.length !== existingOriginalRefs.length ||
        requestedProductRefs.some((item, index) => item !== existingOriginalRefs[index]))
    if (shouldRefreshProductRefs) {
      project = await this.saveProjectProductImages({
        cloneProjectId: project.id,
        productReferenceImagePaths: requestedProductRefs,
        internal: true,
      })
    }

    setAutoFlowStage(project, 'identity_grid', 'running', '自动准备身份定妆图')
    await cloneRepo.upsertProject(project)
    project = (
      await this.prepareCloneMaterials({
        cloneProjectId: project.id,
        productReferenceImagePaths: input.productReferenceImagePaths,
        generateModelPack: true,
        forceRegenerateModelPack: false,
      })
    ).project

    const boundProductRefs = collectProjectProductReferenceImages(project)
    if (!boundProductRefs.length) throw new Error('请先绑定商品图')
    if (!project.selectedModelIdentitySnapshot?.id) throw new Error('请先选择模特')

    const resolvedModelIdentityId = resolveAutoRunModelIdentityId(project) || project.selectedModelIdentitySnapshot.id
    advanceAutoRunWorkflow(project, 'script_generation')
    setAutoFlowStage(project, 'script_generation', 'running', `自动生成脚本变体并按 ${SCRIPT_VARIANT_AUTO_SELECT_THRESHOLD} 分阈值选择脚本`)
    await cloneRepo.upsertProject(project)
    const hadScripts = Boolean(project.scriptVariantCandidates?.length)
    if (!hadScripts) {
      const variantResult = await this.generateScriptVariantsForProject({
        cloneProjectId: project.id,
        variantCount: Math.max(1, Math.min(6, Number(input.variantCount ?? 3) || 3)),
      })
      project = variantResult.project
    }
    if (!project) throw new Error('复刻项目不存在')
    const currentProject = project
    const defaultCandidate =
      (currentProject.scriptVariantCandidates ?? []).find((item) => String(item.id || '').trim() === String(currentProject.selectedScriptVariantId || '').trim()) ||
      (currentProject.scriptVariantCandidates ?? []).find((item) => item.selected) ||
      currentProject.scriptVariantCandidates?.[0]
    if (!defaultCandidate?.id) throw new Error('脚本候选生成失败，未产出可用候选')
    // 续跑时脚本已经选好：不再套一遍，免得盖掉手动改过的台词
    if (!hadScripts || currentProject.selectedScriptVariantId !== defaultCandidate.id) {
      project = (await this.selectScriptVariantForProject({ cloneProjectId: currentProject.id, variantId: defaultCandidate.id })).project
    }

    advanceAutoRunWorkflow(project, 'storyboard_design')
    setAutoFlowStage(project, 'storyboard_design', 'running', '自动生成分镜设计图')
    await cloneRepo.upsertProject(project)
    const frameSignature = storyboardFrameSignature(project, boundProductRefs)
    const savedSignature = project.autoFlowStatus?.frameSignature
    const allFrames = projectBlueprintShots(project).every((shot) => Boolean(resolveStoryboardFrameSource(shot)))
    const frameResult = await cloneStoryboardGridWorkflow.generateStoryboardGridsForProject({
      cloneProjectId: project.id,
      productReferenceImagePaths: boundProductRefs,
      selectedModelIdentityId: resolvedModelIdentityId,
      // 中断后续跑只补没出的；旧版本没记录的，图齐了就当作还能用
      onlyMissing: hadScripts && (savedSignature ? savedSignature === frameSignature : allFrames),
    })
    project = frameResult.project
    if (project) {
      ensureAutoFlowStatus(project).frameSignature = frameSignature
      project = await cloneRepo.upsertProject(project)
    }
    if (!project) throw new Error('分镜图片生成后未返回项目快照')

    const frameRetryErrors: Array<{ shotId: string; index: number; reason: string }> = []
    if (input.autoQuality) {
      // 没出成的镜头：走 generateProjectFramesAuto 补（同一出图入口，带贴真实商品、出图质检、质检重出）
      const { generateProjectFramesAuto } = await import('./realProductFrame')
      let missingShotIds = projectBlueprintShots((await cloneRepo.getProject(project.id)) || project)
        .filter((shot) => !String(shot.gptFirstFramePath || shot.generatedFirstFramePath || '').trim())
        .map((shot) => shot.id)
      let lastReasons = new Map<string, string>()
      // 可能已经扣过点的不再补，只报原因
      const paidShotIds = projectBlueprintShots((await cloneRepo.getProject(project.id)) || project)
        .filter((shot) => missingShotIds.includes(shot.id) && String(shot.gptFrameError || shot.error || '').includes(PAID_HINT))
        .map((shot) => shot.id)
      missingShotIds = missingShotIds.filter((id) => !paidShotIds.includes(id))
      for (let attempt = 1; attempt <= AUTO_CLONE_IMAGE_RETRY_LIMIT && missingShotIds.length; attempt += 1) {
        try {
          const frames = await generateProjectFramesAuto({ projectId: project.id, onlyMissing: true, shotIds: missingShotIds })
          lastReasons = new Map(frames.shots.filter((item) => !item.ok).map((item) => [item.shotId, String(item.error || '').trim()]))
          missingShotIds = frames.shots.filter((item) => !item.ok).map((item) => item.shotId)
        } catch (error: any) {
          const reason = String(error?.message ?? error ?? '分镜图片生成失败')
          lastReasons = new Map(missingShotIds.map((id) => [id, reason]))
        }
        const latest = await cloneRepo.getProject(project.id)
        if (latest) {
          for (const shotId of missingShotIds) {
            const reason = lastReasons.get(shotId) || '分镜图片生成失败'
            replaceProjectShot(latest, shotId, { retryCount: attempt, gptFrameError: reason, error: reason })
          }
          rebuildProjectStoryboardFrames(latest)
          project = await cloneRepo.upsertProject(latest)
        }
        for (const id of missingShotIds) if (lastReasons.get(id)?.includes(PAID_HINT)) paidShotIds.push(id)
        missingShotIds = missingShotIds.filter((id) => !paidShotIds.includes(id))
      }
      missingShotIds = [...paidShotIds, ...missingShotIds]
      const finalShots = projectBlueprintShots((await cloneRepo.getProject(project.id)) || project)
      for (const shotId of missingShotIds) {
        const shot = finalShots.find((item) => item.id === shotId)
        frameRetryErrors.push({
          shotId,
          index: Number(shot?.index ?? 0),
          reason: lastReasons.get(shotId) || String(shot?.gptFrameError || shot?.error || '分镜图片生成失败'),
        })
      }
    }
    const frameRetryCandidates = input.autoQuality ? [] : (await cloneRepo.getProject(project.id))?.blueprint?.shots ?? []
    for (const shot of frameRetryCandidates) {
      const hasFrame = Boolean(String(shot.gptFirstFramePath || shot.generatedFirstFramePath || '').trim())
      if (hasFrame) continue
      let latestFrameError = String(shot.gptFrameError || shot.error || '分镜图片生成失败').trim()
      for (let attempt = 1; attempt <= AUTO_CLONE_IMAGE_RETRY_LIMIT && !latestFrameError.includes(PAID_HINT); attempt += 1) {
        try {
          const retryProject = await this.generateGptShotFrames({
            cloneProjectId: project.id,
            shotId: shot.id,
            which: 'both',
            productReferenceImagePaths: boundProductRefs,
          })
          const latestShot = retryProject.blueprint?.shots.find((item) => item.id === shot.id)
          if (latestShot) {
            replaceProjectShot(retryProject, shot.id, {
              retryCount: attempt,
              error: String(latestShot.error || '').trim(),
              gptFrameError: String(latestShot.gptFrameError || '').trim(),
            })
          }
          project = await cloneRepo.upsertProject(retryProject)
          if (String(latestShot?.gptFirstFramePath || latestShot?.generatedFirstFramePath || '').trim()) {
            latestFrameError = ''
            break
          }
        } catch (error: any) {
          latestFrameError = `${String(error?.message ?? error ?? '分镜图片生成失败')}${isMaybePaid(error) ? PAID_HINT : ''}`
          const latest = (await cloneRepo.getProject(project.id)) || project
          replaceProjectShot(latest, shot.id, {
            retryCount: attempt,
            gptFrameError: latestFrameError,
            error: latestFrameError,
            status: 'failed',
          })
          project = await cloneRepo.upsertProject(latest)
        }
      }
      const latest = await cloneRepo.getProject(project.id)
      const latestShot = latest?.blueprint?.shots.find((item) => item.id === shot.id)
      const recovered = Boolean(String(latestShot?.gptFirstFramePath || latestShot?.generatedFirstFramePath || '').trim())
      if (!recovered) {
        frameRetryErrors.push({
          shotId: shot.id,
          index: Number(shot.index ?? 0),
          reason: latestFrameError || String(latestShot?.gptFrameError || latestShot?.error || '分镜图片生成失败'),
        })
      }
      if (latest) {
        latest.storyboardFrames = projectBlueprintShots(latest)
          .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
          .map((item, index) => ({
            id: latest.storyboardFrames?.find((frame) => frame.shotId === item.id)?.id || randomUUID(),
            shotId: item.id,
            imagePath: String(item.gptFirstFramePath || item.generatedFirstFramePath || '').trim() || undefined,
            aspectRatio: '9:16' as const,
            status: String(item.gptFirstFramePath || item.generatedFirstFramePath || '').trim() ? 'cropped' : 'failed',
            error: String(item.gptFrameError || item.error || '').trim() || undefined,
            retryCount: Number(item.retryCount ?? 0) || undefined,
            frameIndex: index,
            updatedAt: now(),
          }))
        project = await cloneRepo.upsertProject(latest)
      }
    }

    setAutoFlowStage(project, 'storyboard_videos', 'running', '自动生成分镜视频')
    await cloneRepo.upsertProject(project)
    const videoResult = input.autoQuality
      ? await this.runAutoQualityShotVideos(project.id, input.videoWaitMs)
      : await this.generateShotVideosFromStoryboardFrames({
          cloneProjectId: project.id,
          maxAutoRetryPerShot: AUTO_CLONE_VIDEO_RETRY_LIMIT,
        } as any)
    project = videoResult.project
    if (!project) throw new Error('分镜视频批量生成后未返回项目快照')
    const pendingVideoCount = Number(videoResult.queueSummary?.pending ?? 0)
    const failedVideoCount = Number(videoResult.queueSummary?.failed ?? 0)
    const partialFailureCount = frameRetryErrors.length + failedVideoCount + Number(videoResult.queueSummary?.timeout ?? 0)
    const heartbeat = applyAutoStoryboardHeartbeat(project, {
      done: Number(videoResult.queueSummary?.done ?? 0),
      failed: failedVideoCount,
      pending: pendingVideoCount,
      submitActive: Number(videoResult.queueSummary?.submitActive ?? 0),
      pollActive: Number(videoResult.queueSummary?.pollActive ?? 0),
      downloadActive: Number(videoResult.queueSummary?.downloadActive ?? 0),
    })
    if (pendingVideoCount > 0) {
      let recoveredByIdleKick = false
      if (heartbeat.idleHeartbeatCount >= AUTO_CLONE_VIDEO_IDLE_HEARTBEAT_THRESHOLD) {
        const recoveredProject = await kickAutoStoryboardVideoRecovery(project.id)
        if (recoveredProject) {
          project = recoveredProject
          recoveredByIdleKick = true
        }
      }
      const runningSummary = heartbeat.changed
        ? `自动分镜视频持续推进中：已完成 ${Number(videoResult.queueSummary?.done ?? 0)} 条，待续查 ${pendingVideoCount} 条，提交中 ${Number(videoResult.queueSummary?.submitActive ?? 0)} 条，轮询中 ${Number(videoResult.queueSummary?.pollActive ?? 0)} 条，下载中 ${Number(videoResult.queueSummary?.downloadActive ?? 0)} 条`
        : recoveredByIdleKick
          ? `自动分镜视频连续空转 ${heartbeat.idleHeartbeatCount} 轮后已触发自动纠偏：优先续查超时镜头与下载待回写结果`
          : `自动分镜视频暂无新进展，已连续空转 ${heartbeat.idleHeartbeatCount} 轮：待续查 ${pendingVideoCount} 条，提交中 ${Number(videoResult.queueSummary?.submitActive ?? 0)} 条，轮询中 ${Number(videoResult.queueSummary?.pollActive ?? 0)} 条，下载中 ${Number(videoResult.queueSummary?.downloadActive ?? 0)} 条`
      setAutoFlowStage(project, 'storyboard_videos', 'running', runningSummary)
      project.lastError = failedVideoCount ? runningSummary : ''
      project = await cloneRepo.upsertProject(project)
      scheduleRemoteStoryboardVideoReconcile(project.id)
      return {
        project,
        queueSummary: videoResult.queueSummary,
        frameErrors: frameRetryErrors,
        videoErrors: videoResult.errors ?? [],
      }
    }
    const doneSummary = partialFailureCount
      ? `自动流程执行完成，分镜视频阶段部分失败：失败镜头 ${partialFailureCount} 个`
      : '自动流程已完成分镜视频生成，进入最终门禁检查'
    setAutoFlowStage(project, 'storyboard_videos', partialFailureCount ? 'partial_failed' : 'done', doneSummary)
    project.lastError = partialFailureCount ? doneSummary : ''
    project = await cloneRepo.upsertProject(project)
    if (!partialFailureCount && project.runMode === 'auto') {
      return await this.autoRunCloneToFinalGate({
        cloneProjectId: project.id,
        queueSummary: videoResult.queueSummary,
        frameErrors: frameRetryErrors,
        videoErrors: videoResult.errors ?? [],
      })
    }
    return {
      project,
      queueSummary: videoResult.queueSummary,
      frameErrors: frameRetryErrors,
      videoErrors: videoResult.errors ?? [],
    }
    })()
    autoRunStoryboardVideosInFlight.set(autoRunLockKey, autoRunTask)
    try {
      return await autoRunTask
    } catch (error: any) {
      // 出错要落成失败，不能一直停在「进行中」
      const failedProject = await cloneRepo.getProject(input.cloneProjectId)
      if (failedProject && failedProject.autoFlowStatus?.status === 'running') {
        const message = String(error?.message ?? error ?? '自动流程失败').trim() || '自动流程失败'
        const stage = failedProject.autoFlowStatus.currentStage ?? 'script_generation'
        setAutoFlowStage(failedProject, stage, 'failed', message)
        if (failedProject.workflowV2?.stepStatus?.[stage]?.status === 'running') patchWorkflowV2(failedProject, stage, stage, 'failed', message)
        failedProject.lastError = message
        await cloneRepo.upsertProject(failedProject)
      }
      throw error
    } finally {
      autoRunStoryboardVideosInFlight.delete(autoRunLockKey)
    }
  },

  /**
   * autoQuality 的出视频一段：generateProjectVideosAuto（提交 → 等 → 视频质检 → 不合格自动重新生成），
   * 结果整理成和 generateShotVideosFromStoryboardFrames 一样的形状，后面的心跳 / 收尾 / 进合成逻辑照旧。
   */
  async runAutoQualityShotVideos(cloneProjectId: string, videoWaitMs?: number) {
    const auto = await this.generateProjectVideosAuto({
      cloneProjectId,
      waitMs: Math.max(0, Number(videoWaitMs ?? 30 * 60_000) || 0),
      maxAutoRetryPerShot: AUTO_CLONE_VIDEO_RETRY_LIMIT,
    })
    const project = await cloneRepo.getProject(cloneProjectId)
    if (!project) throw new Error('复刻项目不存在')
    ensureCloneFlowState(project)
    const summarized = summarizeShotVideoQueue(project, projectBlueprintShots(project))
    const runtime = project.generationQueue?.runtime
    const failedShotIds = new Set(auto.shots.filter((item) => item.videoStatus === 'failed').map((item) => item.shotId))
    const errors = auto.shots
      .filter((item) => item.videoStatus === 'failed')
      .map((item) => ({
        shotId: item.shotId,
        index: item.index,
        reason: String(item.error || auto.batchErrors.find((err) => err.shotId === item.shotId)?.reason || '分镜视频生成失败').trim(),
      }))
    console.log('[clone-debug] auto-run-storyboard-videos:auto-quality-videos', {
      cloneProjectId,
      finished: auto.finished,
      doneCount: auto.doneCount,
      pendingCount: auto.pendingCount,
      failedCount: auto.failedCount,
      qualityWarningCount: auto.qualityWarningCount,
      failedShotIds: [...failedShotIds],
    })
    return {
      project,
      queueSummary: {
        ...summarized.queueSummary,
        done: auto.doneCount,
        failed: auto.failedCount,
        pending: auto.pendingCount,
        timeout: 0,
        submitActive: runtime?.submitActive ?? 0,
        pollActive: runtime?.pollActive ?? 0,
        downloadActive: runtime?.downloadActive ?? 0,
      },
      errors,
    }
  },

  async autoRunCloneToFinalGate(input: {
    cloneProjectId: string
    queueSummary?: any
    frameErrors?: Array<{ shotId: string; index: number; reason: string }>
    videoErrors?: Array<{ shotId: string; index: number; reason: string }>
  }) {
    let project = await cloneRepo.getProject(input.cloneProjectId)
    if (!project) throw new Error('复刻项目不存在')
    ensureCloneFlowState(project)
    ensureAutoFlowStatus(project)
    const creds = await cloneRepo.getCredentials()
    const allowMockCompose = isLocalMockTestMode(creds)
    setAutoFlowStage(project, 'final_compose', 'running', '自动执行成片前最终检查')
    project = await cloneRepo.upsertProject(project)

    const latestShots = project.blueprint?.shots ?? []
    const outputMap = getShotVideoOutputMap(project)
    const blockedShots = latestShots
      .filter((shot) => {
        const effective = getEffectiveShotState(shot, outputMap.get(String(shot.id)))
        const isMockShot = Boolean(shot.isMock || shot.generatedSource === 'mock')
        if (allowMockCompose && isMockShot) {
          return String(shot.qualityStatus || '').toLowerCase() === 'failed'
        }
        return !effective.canEnterRender || String(shot.qualityStatus || '').toLowerCase() === 'failed' || Boolean(shot.error)
      })
      .map((shot) => ({
        shotId: shot.id,
        index: Number(shot.index ?? 0),
        reason: String(shot.error || shot.qualityReasons?.join('；') || '未通过最终门禁'),
      }))

    if (blockedShots.length) {
      const reason = `最终门禁未通过：${blockedShots.length} 个镜头需人工修复`
      setAutoFlowStage(project, 'final_compose', 'failed', reason)
      syncFinalCompose(project, { status: 'idle', error: reason })
      project.lastError = reason
      project = await cloneRepo.upsertProject(project)
      return {
        project,
        queueSummary: input.queueSummary,
        frameErrors: input.frameErrors ?? [],
        videoErrors: input.videoErrors ?? [],
        blockedShots,
      }
    }

    setAutoFlowStage(project, 'final_compose', 'running', '自动进入最终成片合成')
    project = await cloneRepo.upsertProject(project)
    const composed = await this.composeCloneFinalVideo({ cloneProjectId: project.id, outputDir: project.outputDir })
    const latest = composed.project
    setAutoFlowStage(
      latest,
      'final_compose',
      latest.finalCompose?.status === 'done' ? 'done' : 'failed',
      latest.finalCompose?.status === 'done' ? '自动流程已完成最终成片' : String(latest.finalCompose?.error || '最终合成失败'),
    )
    const saved = await cloneRepo.upsertProject(latest)
    return {
      project: saved,
      queueSummary: input.queueSummary,
      frameErrors: input.frameErrors ?? [],
      videoErrors: input.videoErrors ?? [],
      blockedShots: [],
      finalCompose: saved.finalCompose,
    }
  },
  ...cloneIdentityMethods,
  ...cloneProductMethods,

  async generateStoryboardGridsForProject(input: {
    cloneProjectId: string
    productReferenceImagePaths?: string[]
    selectedModelIdentityId?: string
  }) {
    const frameResult = await cloneStoryboardGridWorkflow.generateStoryboardGridsForProject(input)
    const latestProject = frameResult.project || (await cloneRepo.getProject(input.cloneProjectId))
    if (!latestProject) return frameResult
    const hasStoryboardFrames = projectBlueprintShots(latestProject).some((shot) =>
      Boolean(String(shot.gptFirstFramePath || shot.generatedFirstFramePath || '').trim()),
    )
    const hasSubmittedShotVideos = (latestProject.shotVideoOutputs ?? []).some((item) => {
      const status = String(item.status || '').trim().toLowerCase()
      const taskId = String(item.taskId || '').trim()
      const videoPath = String(item.videoPath || item.localPath || '').trim()
      return Boolean(
        videoPath ||
          taskId ||
          (status && status !== 'idle' && status !== 'failed_retryable' && status !== 'failed_terminal'),
      )
    })
    console.log('[clone-debug] generate-storyboard-grids-service:auto-video-check', {
      cloneProjectId: input.cloneProjectId,
      hasStoryboardFrames,
      hasSubmittedShotVideos,
      shotVideoOutputCount: latestProject.shotVideoOutputs?.length ?? 0,
    })
    if (!hasStoryboardFrames || hasSubmittedShotVideos) return frameResult
    console.log('[clone-debug] generate-storyboard-grids-service:auto-video-dispatch', {
      cloneProjectId: input.cloneProjectId,
    })
    return await this.generateShotVideosFromStoryboardFrames({
      cloneProjectId: input.cloneProjectId,
      maxAutoRetryPerShot: 0,
    })
  },
  ...cloneShotVideoMethods,

  async composeCloneFinalVideo(input: {
    cloneProjectId: string
    outputDir?: string
  }) {
    return await runFinalComposeWithGlobalQueue(input.cloneProjectId, async () => {
      const baseProject = await cloneRepo.getProject(input.cloneProjectId)
      const hydratedProject = baseProject ? await reconcileRenderableShotsBeforeCompose(baseProject) : baseProject
      if (!hydratedProject) throw new Error('Clone project does not exist.')
      await cloneRepo.upsertProject(hydratedProject)
      await reconcileRemoteStoryboardVideosInternal(input.cloneProjectId)
      const loadedProject = await cloneRepo.getProject(input.cloneProjectId)
      const project = loadedProject ? await reconcileRenderableShotsBeforeCompose(loadedProject) : loadedProject
      if (!project) throw new Error('Clone project does not exist.')
      ensureCloneFlowState(project)
      const gate = validateProjectReadyForFinalCompose(project)
      if (!gate.ok) {
        patchWorkflowV2(project, 'final_compose', 'final_compose', 'failed', gate.reason)
        syncFinalCompose(project, { status: 'idle', error: gate.reason })
        project.lastError = gate.reason
        await cloneRepo.upsertProject(project)
        throw new Error(gate.reason)
      }
      patchWorkflowV2(project, 'final_compose', 'final_compose', 'running')
      syncFinalCompose(project, { status: 'composing', error: undefined })
      await cloneRepo.upsertProject(project)
      try {
        const rendered = await this.renderPreview({
          cloneProjectId: project.id,
          outputDir: String(input.outputDir || '').trim() || undefined,
          allowMockCompose: true as any,
        })
        let composeHealth: { verdict?: 'balanced' | 'needs_tuning'; flags?: string[]; recommendations?: string[] } | undefined
        let nextRoundPlanPath: string | undefined
        let composeSummary:
          | {
              totalShots?: number
              stageCounts?: Partial<Record<'hook' | 'body' | 'close', number>>
              aggressiveShotCount?: number
              readabilityProtectedCount?: number
              productPriorityCount?: number
              averageClipDurationSec?: number
              strongHookCount?: number
              payoffHandoffCount?: number
              closeConfirmationCount?: number
              strongCtaCount?: number
              snapCloseCount?: number
              rhythmScore?: number
              optimizationLanes?: Array<'hook' | 'payoff' | 'body' | 'close'>
              nextActions?: string[]
              optimizationBrief?: {
                focusArea?: 'hook' | 'payoff' | 'body' | 'close' | 'maintain'
                urgency?: 'low' | 'medium' | 'high'
                primaryGoal?: string
                actionItems?: string[]
                upstreamPromptHints?: string[]
              }
              bodyUpgradePlan?: {
                proofUpgrade?: boolean
                showUpgrade?: boolean
                preferredMoves?: string[]
              }
              upstreamOptimizationPatch?: {
                tightenOpening?: boolean
                addImmediatePayoff?: boolean
                increaseMidVariation?: boolean
                strengthenCtaUrgency?: boolean
                preferSnapClose?: boolean
              }
            }
          | undefined
        try {
          const reportPath = String(rendered.reportPath || '').trim()
          if (reportPath) {
            const report = JSON.parse(await readFile(reportPath, 'utf8'))
            nextRoundPlanPath = await writeNextRoundPromptPlanArtifact({
              project,
              report,
              reportPath,
            })
            const health = report?.composeSummary?.health
            const summary = report?.composeSummary
            if (health && (Array.isArray(health.flags) || Array.isArray(health.recommendations))) {
              composeHealth = {
                verdict: health.verdict === 'balanced' ? 'balanced' : 'needs_tuning',
                flags: Array.isArray(health.flags) ? health.flags.map((item: unknown) => String(item)) : [],
                recommendations: Array.isArray(health.recommendations) ? health.recommendations.map((item: unknown) => String(item)) : [],
              }
            }
            if (summary && typeof summary === 'object') {
              composeSummary = {
                totalShots: Number(summary.totalShots || 0) || 0,
                stageCounts: summary.stageCounts && typeof summary.stageCounts === 'object'
                  ? {
                      hook: Number(summary.stageCounts.hook || 0) || 0,
                      body: Number(summary.stageCounts.body || 0) || 0,
                      close: Number(summary.stageCounts.close || 0) || 0,
                    }
                  : undefined,
                aggressiveShotCount: Number(summary.aggressiveShotCount || 0) || 0,
                readabilityProtectedCount: Number(summary.readabilityProtectedCount || 0) || 0,
                productPriorityCount: Number(summary.productPriorityCount || 0) || 0,
                averageClipDurationSec: Number(summary.averageClipDurationSec || 0) || 0,
                strongHookCount: Number(summary.strongHookCount || 0) || 0,
                payoffHandoffCount: Number(summary.payoffHandoffCount || 0) || 0,
                closeConfirmationCount: Number(summary.closeConfirmationCount || 0) || 0,
                strongCtaCount: Number(summary.strongCtaCount || 0) || 0,
                snapCloseCount: Number(summary.snapCloseCount || 0) || 0,
                rhythmScore: Number(summary.rhythmScore || 0) || 0,
                optimizationLanes: Array.isArray(summary.optimizationLanes)
                  ? summary.optimizationLanes
                      .map((item: unknown) => String(item))
                      .filter((item: string) => item === 'hook' || item === 'payoff' || item === 'body' || item === 'close')
                  : undefined,
                nextActions: Array.isArray(summary.nextActions)
                  ? summary.nextActions.map((item: unknown) => String(item)).filter(Boolean)
                  : undefined,
                optimizationBrief: summary.optimizationBrief && typeof summary.optimizationBrief === 'object'
                  ? {
                      focusArea: ['hook', 'payoff', 'body', 'close', 'maintain'].includes(String(summary.optimizationBrief.focusArea || ''))
                        ? (String(summary.optimizationBrief.focusArea) as 'hook' | 'payoff' | 'body' | 'close' | 'maintain')
                        : undefined,
                      urgency: ['low', 'medium', 'high'].includes(String(summary.optimizationBrief.urgency || ''))
                        ? (String(summary.optimizationBrief.urgency) as 'low' | 'medium' | 'high')
                        : undefined,
                      primaryGoal: String(summary.optimizationBrief.primaryGoal || '').trim() || undefined,
                      actionItems: Array.isArray(summary.optimizationBrief.actionItems)
                        ? summary.optimizationBrief.actionItems.map((item: unknown) => String(item)).filter(Boolean)
                        : undefined,
                      upstreamPromptHints: Array.isArray(summary.optimizationBrief.upstreamPromptHints)
                        ? summary.optimizationBrief.upstreamPromptHints.map((item: unknown) => String(item)).filter(Boolean)
                        : undefined,
                    }
                  : undefined,
                bodyUpgradePlan: summary.bodyUpgradePlan && typeof summary.bodyUpgradePlan === 'object'
                  ? {
                      proofUpgrade: Boolean(summary.bodyUpgradePlan.proofUpgrade),
                      showUpgrade: Boolean(summary.bodyUpgradePlan.showUpgrade),
                      preferredMoves: Array.isArray(summary.bodyUpgradePlan.preferredMoves)
                        ? summary.bodyUpgradePlan.preferredMoves.map((item: unknown) => String(item)).filter(Boolean)
                        : undefined,
                    }
                  : undefined,
                upstreamOptimizationPatch: summary.upstreamOptimizationPatch && typeof summary.upstreamOptimizationPatch === 'object'
                  ? {
                      tightenOpening: Boolean(summary.upstreamOptimizationPatch.tightenOpening),
                      addImmediatePayoff: Boolean(summary.upstreamOptimizationPatch.addImmediatePayoff),
                      increaseMidVariation: Boolean(summary.upstreamOptimizationPatch.increaseMidVariation),
                      strengthenCtaUrgency: Boolean(summary.upstreamOptimizationPatch.strengthenCtaUrgency),
                      preferSnapClose: Boolean(summary.upstreamOptimizationPatch.preferSnapClose),
                    }
                  : undefined,
              }
            }
          }
        } catch (error) {
          console.warn('[clone-compose] compose-health-read-failed', {
            cloneProjectId: project.id,
            reportPath: String(rendered.reportPath || '').trim(),
            reason: String((error as any)?.message ?? error),
          })
        }
        const latest = (await cloneRepo.getProject(project.id)) || project
        const finalOutputPath = String(rendered.output || '').trim() || undefined
        const coverImagePath = finalOutputPath ? await ensureVideoCoverImage(finalOutputPath) : undefined
        if (finalOutputPath) {
          await cleanupCloneOutputArtifacts({
            outputDir: String(input.outputDir || latest.outputDir || '').trim(),
            keepVideoPath: finalOutputPath,
            keepReportPath: String(rendered.reportPath || '').trim(),
          })
        }
        patchWorkflowV2(latest, 'final_compose', 'final_compose', 'done')
        patchWorkflowV2(latest, 'final_compose', 'final_compose', 'done')
        syncFinalCompose(latest, {
          status: finalOutputPath ? 'done' : 'failed',
          outputPath: finalOutputPath,
          coverImagePath,
          nextRoundPlanPath,
          composeHealth,
          composeSummary,
          error: finalOutputPath ? undefined : 'Final composition completed without an output video path.',
        })
        previewPipelinePatch(latest, {
          status: finalOutputPath ? 'done' : 'failed',
          previewOutputPath: finalOutputPath,
          previewReportPath: String(rendered.reportPath || '').trim() || undefined,
          lastError: finalOutputPath ? undefined : 'Final composition completed without an output video path.',
        })
        if (finalOutputPath) {
          latest.lastError = ''
          setProjectErrorContext(latest, null)
        }
        latest.status = finalOutputPath ? 'completed' : latest.status
        const saved = await cloneRepo.upsertProject(latest)
        return {
          project: saved,
          finalCompose: saved.finalCompose,
          previewPipeline: saved.previewPipeline,
        }
      } catch (e: any) {
        const latest = (await cloneRepo.getProject(project.id)) || project
        const creds = await cloneRepo.getCredentials()
        const provider = videoProviderLabel(creds)
        const model = videoProviderModel(creds)
        const reason = String(e?.message ?? e)
        console.error('[clone-compose] composeCloneFinalVideo failed', {
          cloneProjectId: input.cloneProjectId,
          provider,
          model,
          reason,
          queueState: {
            submitActive: globalVideoTaskPoolState.submitActive,
            pollActive: globalVideoTaskPoolState.pollActive,
            downloadActive: globalVideoTaskPoolState.downloadActive,
          },
        })
        patchWorkflowV2(latest, 'final_compose', 'final_compose', 'failed', reason)
        syncFinalCompose(latest, {
          status: 'failed',
          error: `[${provider} / ${model}] ${reason}`,
        })
        previewPipelinePatch(latest, {
          status: 'failed',
          lastError: `[${provider} / ${model}] ${reason}`,
        })
        latest.lastError = `[${provider} / ${model}] ${reason}`
        await cloneRepo.upsertProject(latest)
        throw new Error(`[${provider} / ${model}] ${reason}`)
      }
    })
  },
  async generateCloneVariants(input: {
    cloneProjectId: string
    targetProductId?: string
    variantsPerShot?: number
  }) {
    const generated = await this.generateShotVariants({
      cloneProjectId: input.cloneProjectId,
      targetProductId: input.targetProductId,
      variantsPerShot: input.variantsPerShot ?? 5,
      strategy: 'balanced',
    })
    await this.scoreShotVariants({
      cloneProjectId: input.cloneProjectId,
      targetProductId: input.targetProductId,
    })
    const project = await this.buildVideoPlans({
      cloneProjectId: input.cloneProjectId,
      targetProductId: input.targetProductId,
      planCount: 12,
      maxVideosToGenerate: 3,
      strategy: 'balanced',
    })
    patchWorkflowV2(project, 'storyboard_videos', 'storyboard_videos', 'running')
    syncProjectBlueprintLayers(project)
    return {
      project,
      workflowStep: 'storyboard_videos' as const,
      previewPipeline: project.previewPipeline,
      activeProviderSummary: pipelineStatusFromProject(project).activeProviderSummary,
      activeModelSummary: pipelineStatusFromProject(project).activeModelSummary,
      generatedProjectId: generated.id,
    }
  },

  async generateClonePreviewAndBatch(input: {
    cloneProjectId: string
    topN?: number
    onlyMissing?: boolean
    variantsPerShot?: number
    productReferenceImagePaths?: string[]
    targetProductId?: string
    previewFirst?: boolean
  }) {
    const result = await this.runStoryboardAndVideoBatch({
      ...input,
      previewFirst: input.previewFirst ?? true,
    })
    const project = await cloneRepo.getProject(input.cloneProjectId)
    if (!project) throw new Error('复刻项目不存在')
    const previewOutput = String(result.summary?.previewOutput || project.previewPipeline?.previewOutputPath || '').trim()
    if (!previewOutput) {
      const creds = await cloneRepo.getCredentials()
      const provider = videoProviderLabel(creds)
      const model = videoProviderModel(creds)
      const reason =
        result.summary?.planResults?.find((x) => x.mode === 'preview' && x.status === 'failed')?.reason ||
        project.previewPipeline?.lastError ||
        project.lastError ||
        '首条预览未生成任何视频文件'
      patchWorkflowV2(project, 'storyboard_videos', 'storyboard_videos', 'failed', reason)
      previewPipelinePatch(project, {
        status: 'failed',
        lastError: `[${provider} / ${model}] ${reason}`,
      })
      await cloneRepo.upsertProject(project)
      throw new Error(`[${provider} / ${model}] ${reason}`)
    }
    patchWorkflowV2(project, 'final_compose', 'storyboard_videos', 'done')
    syncProjectBlueprintLayers(project)
    const saved = await cloneRepo.upsertProject(project)
    return {
      ...result,
      workflowStep: 'final_compose' as const,
      previewPipeline: saved.previewPipeline,
      activeProviderSummary: pipelineStatusFromProject(saved).activeProviderSummary,
      activeModelSummary: pipelineStatusFromProject(saved).activeModelSummary,
      errorContext: pipelineStatusFromProject(saved).errorContext,
    }
  },
  ...cloneShotMethods,

  async runStoryboardAndVideoBatch(input: {
    cloneProjectId: string
    topN?: number
    onlyMissing?: boolean
    variantsPerShot?: number
    productReferenceImagePaths?: string[]
    targetProductId?: string
    previewFirst?: boolean
  }) {
    const topN = Math.max(1, Math.min(5, Math.floor(Number(input.topN ?? 3))))
    const inputRefs = (input.productReferenceImagePaths ?? []).map((x) => String(x || '').trim()).filter(Boolean)
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    if (inputRefs.length && item.blueprint?.shots?.length) {
      item.blueprint = {
        ...item.blueprint,
        shots: item.blueprint.shots.map((shot) => mergeProductRefsIntoShot(shot, inputRefs)),
      }
    }
    if (inputRefs.length && item.baseBlueprint?.shots?.length) {
      item.baseBlueprint = {
        ...item.baseBlueprint,
        shots: item.baseBlueprint.shots.map((shot) => mergeProductRefsIntoShot(shot, inputRefs)),
      }
    }
    const baseBlueprint = item.baseBlueprint
    patchWorkflowV2(item, 'storyboard_videos', 'storyboard_videos', 'running')
    previewPipelinePatch(item, { status: 'running', previewOutputPath: undefined, previewReportPath: undefined, foregroundPlanId: undefined, remainingPlanIds: [], lastError: undefined })
    await cloneRepo.upsertProject(item)
    let current: CloneProject = item
    if (!baseBlueprint.variants || !Object.keys(baseBlueprint.variants).length) {
      current = await this.generateShotVariants({
        cloneProjectId: input.cloneProjectId,
        variantsPerShot: Math.max(1, Math.min(12, Math.floor(Number(input.variantsPerShot ?? 5)))),
        targetProductId: input.targetProductId,
        strategy: 'balanced',
      })
    }
    if (!current.baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    if (!current.baseBlueprint.variantScores || !Object.keys(current.baseBlueprint.variantScores).length) {
      current = await this.scoreShotVariants({
        cloneProjectId: input.cloneProjectId,
        targetProductId: input.targetProductId,
      })
    }
    if (!current.baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    if (!current.baseBlueprint.videoPlans || !current.baseBlueprint.videoPlans.length) {
      current = await this.buildVideoPlans({
        cloneProjectId: input.cloneProjectId,
        targetProductId: input.targetProductId,
        planCount: 12,
        maxVideosToGenerate: topN,
        strategy: 'balanced',
      })
    }
    if (!current.baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    const frameRes = await this.generateAllShotFrames({
      cloneProjectId: input.cloneProjectId,
      onlyMissing: input.onlyMissing !== false,
      productReferenceImagePaths: input.productReferenceImagePaths,
    })
    const latest = (await cloneRepo.getProject(input.cloneProjectId)) || frameRes.project
    if (!latest?.baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    const plans = [...(latest.baseBlueprint.videoPlans ?? [])]
      .filter((x) => x.status !== 'rejected')
      .sort((a, b) => Number(b.score?.totalScore || 0) - Number(a.score?.totalScore || 0))
      .slice(0, topN)
    const previewFirst = input.previewFirst !== false
    const primaryPlan = previewFirst ? plans[0] : undefined
    const remainingPlans = previewFirst ? plans.slice(1) : plans.slice()
    const planResults: Array<{ planId: string; status: 'success' | 'failed'; reason?: string; mode?: 'preview' | 'background' }> = []
    let previewOutput = ''
    let previewReportPath = ''
    if (primaryPlan) {
      try {
        await this.generateAiShots({
          cloneProjectId: input.cloneProjectId,
          shotIds: primaryPlan.structure.map((x) => x.shotId),
          videoPlanId: primaryPlan.id,
          qualityProfile: 'high',
        })
        const renderRes = await this.renderPreview({
          cloneProjectId: input.cloneProjectId,
          shotIds: primaryPlan.structure.map((x) => x.shotId),
        })
        previewOutput = String(renderRes.output || '')
        previewReportPath = String(renderRes.reportPath || '')
        const latestAfterPreview = await cloneRepo.getProject(input.cloneProjectId)
        if (latestAfterPreview) {
          previewPipelinePatch(latestAfterPreview, {
            status: remainingPlans.length ? 'background_running' : 'done',
            previewOutputPath: previewOutput || undefined,
            previewReportPath: previewReportPath || undefined,
            foregroundPlanId: primaryPlan.id,
            remainingPlanIds: remainingPlans.map((x) => x.id),
            lastError: undefined,
          })
          await cloneRepo.upsertProject(latestAfterPreview)
        }
        planResults.push({ planId: primaryPlan.id, status: 'success', mode: 'preview' })
      } catch (e: any) {
        const latestAfterPreview = await cloneRepo.getProject(input.cloneProjectId)
        if (latestAfterPreview) {
          previewPipelinePatch(latestAfterPreview, {
            status: 'failed',
            foregroundPlanId: primaryPlan.id,
            remainingPlanIds: remainingPlans.map((x) => x.id),
            lastError: String(e?.message ?? e),
          })
          await cloneRepo.upsertProject(latestAfterPreview)
        }
        planResults.push({ planId: primaryPlan.id, status: 'failed', reason: String(e?.message ?? e), mode: 'preview' })
      }
    }
    if (remainingPlans.length) {
      void (async () => {
        const backgroundResults: Array<{ planId: string; status: 'success' | 'failed'; reason?: string; mode?: 'background' }> = []
        for (const plan of remainingPlans) {
          try {
            await this.generateAiShots({
              cloneProjectId: input.cloneProjectId,
              shotIds: plan.structure.map((x) => x.shotId),
              videoPlanId: plan.id,
              qualityProfile: 'high',
            })
            backgroundResults.push({ planId: plan.id, status: 'success', mode: 'background' })
          } catch (e: any) {
            backgroundResults.push({ planId: plan.id, status: 'failed', reason: String(e?.message ?? e), mode: 'background' })
          }
        }
        const finalBackgroundProject = await cloneRepo.getProject(input.cloneProjectId)
        if (!finalBackgroundProject) return
        const failed = backgroundResults.find((x) => x.status === 'failed')
        previewPipelinePatch(finalBackgroundProject, {
          status: failed ? 'failed' : 'done',
          lastError: failed?.reason,
        })
        patchWorkflowV2(finalBackgroundProject, 'final_compose', 'storyboard_videos', 'done', failed?.reason || '')
        await cloneRepo.upsertProject(finalBackgroundProject)
      })()
    }
    const finalProject = await cloneRepo.getProject(input.cloneProjectId)
    if (!finalProject) throw new Error('复刻项目不存在')
    if (!remainingPlans.length) patchWorkflowV2(finalProject, 'final_compose', 'storyboard_videos', 'done')
    const saved = await cloneRepo.upsertProject(finalProject)
    return {
      project: saved,
      summary: {
        frameQueue: frameRes.queueSummary,
        topPlans: plans.map((p) => p.id),
        previewFirst,
        previewOutput,
        previewReportPath,
        foregroundPlanId: primaryPlan?.id,
        remainingPlanIds: remainingPlans.map((x) => x.id),
        planResults,
      },
    }
  },
  ...cloneStoryboardMethods,

  async generateAllShotFrames(input: {
    cloneProjectId: string
    onlyMissing?: boolean
    which?: 'start' | 'end' | 'both'
    shotIds?: string[]
    productReferenceImagePaths?: string[]
    concurrency?: number
    forceRegenerate?: boolean
  }) {
    const base = await cloneRepo.getProject(input.cloneProjectId)
    if (!base || !base.blueprint) throw new Error('复刻项目或蓝图不存在')
    const onlyMissing = input.forceRegenerate ? false : input.onlyMissing !== false
    const which = input.which ?? 'both'
    const wanted = new Set((input.shotIds ?? []).map((x) => String(x)).filter(Boolean))
    const shots = base.blueprint.shots.filter((shot) => {
      if (wanted.size && !wanted.has(String(shot.id))) return false
      if (shot.locked) return false
      if (!onlyMissing) return true
      if (which === 'start') return !shot.generatedFirstFramePath
      if (which === 'end') return !shot.generatedLastFramePath
      return !(shot.generatedFirstFramePath && shot.generatedLastFramePath)
    })
    let done = 0
    let failed = 0
    let skipped = 0
    const errors: Array<{ shotId: string; index: number; reason: string }> = []
    const runtimeOptions = await cloneRepo.getRuntimeOptions()
    const envConcurrency = Number(process.env.CLONE_STORYBOARD_FRAME_CONCURRENCY || '')
    const requestedConcurrency = Number(
      input.concurrency ?? runtimeOptions.storyboardFrameConcurrency ?? envConcurrency ?? 3,
    )
    const frameConcurrency = Math.max(1, Math.min(6, Number.isFinite(requestedConcurrency) ? Math.floor(requestedConcurrency) : 3))
    const envGlobalConcurrency = Number(process.env.CLONE_GLOBAL_STORYBOARD_FRAME_CONCURRENCY || '')
    const globalFrameConcurrency = Math.max(
      1,
      Math.min(
        6,
        Number.isFinite(Number(runtimeOptions.globalStoryboardFrameConcurrency))
          ? Math.floor(Number(runtimeOptions.globalStoryboardFrameConcurrency))
          : Number.isFinite(envGlobalConcurrency) && envGlobalConcurrency > 0
            ? Math.floor(envGlobalConcurrency)
            : GLOBAL_STORYBOARD_FRAME_TASK_LIMIT,
      ),
    )
    console.log('[clone-debug] storyboard-frame-concurrency', {
      cloneProjectId: input.cloneProjectId,
      requestedConcurrency,
      frameConcurrency,
      globalFrameConcurrency,
      source: {
        inputConcurrency: input.concurrency ?? null,
        savedStoryboardFrameConcurrency: runtimeOptions.storyboardFrameConcurrency,
        savedGlobalStoryboardFrameConcurrency: runtimeOptions.globalStoryboardFrameConcurrency,
      },
    })
    const frameQueue = new PQueue({ concurrency: frameConcurrency })
    await Promise.all(
      shots.map((shot) =>
        frameQueue.add(async () => {
          try {
            await runStoryboardFrameTaskPoolJob({
              globalLimit: globalFrameConcurrency,
              worker: async () =>
                await cloneService.generateGptShotFrames({
                  cloneProjectId: input.cloneProjectId,
                  shotId: shot.id,
                  which,
                  forceRegenerate: Boolean(input.forceRegenerate),
                  productReferenceImagePaths: input.productReferenceImagePaths,
                }),
            })
            done += 1
          } catch (e: any) {
            failed += 1
            errors.push({ shotId: shot.id, index: shot.index, reason: String(e?.message ?? e) })
          }
        }),
      ),
    )
    const latest = await cloneRepo.getProject(input.cloneProjectId)
    const total = shots.length
    if (onlyMissing && latest?.blueprint?.shots?.length) {
      const candidate = latest.blueprint.shots.filter((shot) => {
        if (wanted.size && !wanted.has(String(shot.id))) return false
        if (shot.locked) return false
        return true
      })
      const ready = candidate.filter((shot) => {
        if (which === 'start') return Boolean(shot.generatedFirstFramePath)
        if (which === 'end') return Boolean(shot.generatedLastFramePath)
        return Boolean(shot.generatedFirstFramePath && shot.generatedLastFramePath)
      }).length
      skipped = Math.max(0, candidate.length - ready - failed)
    }
    const normalizedLatest = latest?.blueprint ? rebuildProjectStoryboardFrames(latest) : latest
    const savedLatest = normalizedLatest?.blueprint ? await cloneRepo.upsertProject(normalizedLatest) : latest
    return {
      project: savedLatest ?? base,
      queueSummary: { total, done, failed, skipped },
      errors,
    }
  },

  async batchQueryStoryboardImages(input: {
    cloneProjectId: string
    shotIds?: string[]
    productReferenceImagePaths?: string[]
  }) {
    const base = await cloneRepo.getProject(input.cloneProjectId)
    const recoveredBase = base ? await recoverLocalStoryboardFrames(base) : base
    const currentBase = recoveredBase?.blueprint ? recoveredBase : base
    const targetShotIds = Array.from(new Set((input.shotIds ?? []).map((item) => String(item || '').trim()).filter(Boolean)))
    const targetShots =
      currentBase?.blueprint?.shots?.filter((shot) =>
        targetShotIds.length ? targetShotIds.includes(String(shot.id || '').trim()) : true,
      ) ?? []
    const allTargetShotsReady =
      targetShots.length > 0 &&
      targetShots.every((shot) => Boolean(String(shot.gptFirstFramePath || shot.generatedFirstFramePath || '').trim()))
    if (!base || !base.blueprint) throw new Error('澶嶅埢椤圭洰鎴栬摑鍥句笉瀛樺湪')
    if (allTargetShotsReady && currentBase?.blueprint) {
      currentBase.storyboardFrames = projectBlueprintShots(currentBase)
        .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
        .map((shot, index) => {
          const existing = Array.isArray(currentBase.storyboardFrames)
            ? currentBase.storyboardFrames.find((frame) => frame.shotId === shot.id)
            : undefined
          const imagePath = String(shot.gptFirstFramePath || shot.generatedFirstFramePath || '').trim() || undefined
          const error = imagePath ? undefined : String(shot.gptFrameError || shot.error || '').trim() || undefined
          const isGenerating = String(shot.gptFrameStatus || '').trim().toLowerCase() === 'generating'
          return {
            id: existing?.id || randomUUID(),
            shotId: shot.id,
            batchId: existing?.batchId,
            imagePath,
            aspectRatio: '9:16' as const,
            status: isGenerating ? 'generating' : imagePath ? 'cropped' : 'failed',
            error,
            frameIndex: typeof existing?.frameIndex === 'number' ? existing.frameIndex : index,
            updatedAt: now(),
          }
        })
      const saved = await cloneRepo.upsertProject(currentBase)
      return {
        project: saved,
        queueSummary: {
          total: targetShotIds.length || targetShots.length,
          done: targetShotIds.length || targetShots.length,
          failed: 0,
          skipped: 0,
        },
        errors: [],
        imageProvider: imageProviderName(await cloneRepo.getCredentials()),
        imageModel: imageProviderModel(await cloneRepo.getCredentials()),
      }
    }
    const result = await this.generateAllShotFrames({
      cloneProjectId: input.cloneProjectId,
      onlyMissing: true,
      which: 'start',
      shotIds: input.shotIds,
      productReferenceImagePaths: input.productReferenceImagePaths,
    })
    const latest = (await cloneRepo.getProject(input.cloneProjectId)) || result.project || base
    if (!latest?.blueprint) throw new Error('澶嶅埢椤圭洰鎴栬摑鍥句笉瀛樺湪')
    latest.storyboardFrames = projectBlueprintShots(latest)
      .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
      .map((shot, index) => {
        const existing = Array.isArray(latest.storyboardFrames)
          ? latest.storyboardFrames.find((frame) => frame.shotId === shot.id)
          : undefined
        const imagePath = String(shot.gptFirstFramePath || shot.generatedFirstFramePath || '').trim() || undefined
        const error = imagePath ? undefined : String(shot.gptFrameError || shot.error || '').trim() || undefined
        const isGenerating = String(shot.gptFrameStatus || '').trim().toLowerCase() === 'generating'
        return {
          id: existing?.id || randomUUID(),
          shotId: shot.id,
          batchId: existing?.batchId,
          imagePath,
          aspectRatio: '9:16' as const,
          status: isGenerating ? 'generating' : imagePath ? 'cropped' : 'failed',
          error,
          frameIndex: typeof existing?.frameIndex === 'number' ? existing.frameIndex : index,
          updatedAt: now(),
        }
      })
    const saved = await cloneRepo.upsertProject(latest)
    return {
      project: saved,
      queueSummary: result.queueSummary,
      errors: result.errors,
      imageProvider: imageProviderName(await cloneRepo.getCredentials()),
      imageModel: imageProviderModel(await cloneRepo.getCredentials()),
    }
  },
  ...cloneSessionMethods,
}

export const __cloneServiceInternals = {
  resetFinalComposeArtifacts,
  ensureAi666SegmentVideoTask,
  isShotVideoSubmissionLocked,
  isShotVideoMissingTaskGraceActive,
  computeShotVideoSubmissionFingerprint,
  buildShotVideoCreatingLockReason,
  SHOT_VIDEO_SUBMISSION_LOCK_MS,
  SHOT_VIDEO_MISSING_TASK_GRACE_MS,
}

// 后台自己跑的也记到是哪条片花的
ownCloneSpend(cloneService)
