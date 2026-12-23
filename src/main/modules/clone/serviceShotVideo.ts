import { cloneRepo } from './repo'
import { ensureCloneFlowState, projectBlueprintShots, replaceProjectShot, patchWorkflowV2, syncFinalCompose, resetInterruptedSteps, selectedIdentityPack } from './autoRunWorkflow'
import { assertStoryboardExtractionReady, buildEffectiveVideoCompiledPrompt } from './productSnapshot'
import { buildPromptProductDescriptionText } from './productText'
import { normalizeProductType, mapWithConcurrency, now, normalizeQualityMode } from './serviceUtils'
import { resolveStoryboardFrameSource, resolveNextRoundPromptDirectives, applyNextRoundPlanToShotPrompt } from './requestPreview'
import { createCloneGenerationQueue, enqueueCloneShotJob } from './cloud-queue'
import { summarizeVideoDispatchCounts, computeGenerationQueueRuntimeSummary } from './videoGenerationQueueSummary'
import { resolveShotVideoOutput, syncSegmentVideoOutput, runVideoTaskPoolJob, refreshGenerationQueueRuntime, syncShotVideoOutput, getReadonlyProjectWithRuntime, assertShotEligibleForAi, assertShotHasScriptPrompt, patchShotRuntimeState, patchQueueJobStatus, mergeProductRefsIntoShot, hasProductLock, assertCloudMotionVideo, sortCloneShotsForBatch, isCloudGeneratedShot } from './shotRuntime'
import { resolveEffectiveVideoTaskId, isActiveShotVideoRemoteStatus, computeShotVideoSubmissionFingerprint, shotVideoRequestChanged, isShotVideoSubmissionLocked, buildShotVideoCreatingLockReason, classifyShotVideoFailure, hasReachedShotVideoRetryLimit, videoPollingTimeoutMessage, sanitizeVideoTaskId } from './shotVideoState'
import { videoProviderModel, isImageTaskMapping, videoProviderLabel, videoProviderChain, isLocalMockTestMode, hasCloudVideoKey } from './providerHelpers'
import { promptConsistencyService } from './prompt-consistency/service'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { mkdir } from 'node:fs/promises'
import { generateShotVideoByProviderChain } from './providers'
import { consistencyRuntimeMode, resolveStoryboardProductRefs, toPromptModelIdentity } from './storyboardReferences'
import { buildStructuredShotPrompt, defaultQualityNegativePrompt, buildVideoPlanShotPrompt, normalizeLegacyShotPromptForPersistence } from './shotPromptText'
import { setProjectErrorContext, apifoxContextByCapability } from './projectSummary'
import { productionQualityCheckShot } from './quality'
import type { ShotSpec, CloneQualityMode, CloneProductType, CloneProject, AiProviderName, ShotVariant, ConsistencyMode, CloneBlueprint } from './types'
import { matchLocalAssetsForShot, qualityCheckShot, ensureProjectAssetBankProduct, segmentKeyByPurpose, upsertAssetToProduct } from './assetMatching'
import { computePromptHash, computeCloudClipHash, getCachedCloudClipResult, setCachedPromptResult, setCachedCloudClipResult } from './cache'
import { queryAsyncTask, recoverTaskById as recoverAi666TaskById } from './unifiedVideo'
import { askOnce, isBadKey, OPEN_TASK_MS, resultLinkDead } from './paidTask'
import { resolveApifoxHubCredentials } from './apifoxProfile'
import { storyboardBatchVideoGenerationKey, storyboardBatchVideoGenerationInFlight, scheduleRemoteStoryboardVideoReconcile, inferProjectRenderHintsFromStoryboardFrames, summarizeShotVideoQueue, ensureProjectContinuityPlan, clearInvalidVideoTaskMapping, isCompletedVideoShotStatus, checkLocalTaskStatus, isDownloadReadyShotStatus, downloadCompletedSegmentTask, pollExistingSegmentTask, SHOT_VIDEO_SUBMISSION_LOCK_MS, ensureAi666SegmentVideoTask, ensureShotVideoState, reconcileRemoteStoryboardVideosInternal, isMissingCloneProjectError, hasPendingRemoteStoryboardVideoWork, isBackgroundAutoRunRecoverable, scheduleStartupCloneAutoFlowRecovery, reorderProjectCollections, resetFinalComposeArtifacts, canReuseShotVideo, saveSegmentDone } from './service'
import { resolveCloneShotClosingFrame, toCloneShotClosingFrameMarker } from './shotClosingFrame'
import { readShotVideoQualityRecord, runShotVideoQualityGate, type CloneShotVideoQualityGateResult } from './shotVideoQuality'
import { resolveCloneShotVideoTuning } from './shotVideoTuning'

/**
 * 提交前决定尾帧（见 shotClosingFrame.ts），并把决定写到分镜上：
 * service.ts 提交时会重新读项目，提示词据此补「平滑推近到尾帧」，质检据此找首帧。
 */
async function applyShotClosingFrame(input: {
  project: CloneProject
  shot: ShotSpec
  firstFramePath: string
  candidateLastFramePath?: string
  credentials: Awaited<ReturnType<typeof cloneRepo.getCredentials>>
}) {
  const decision = await resolveCloneShotClosingFrame({
    project: input.project,
    shot: input.shot,
    firstFramePath: input.firstFramePath,
    candidateLastFramePath: input.candidateLastFramePath,
    credentials: input.credentials,
  })
  const marker = toCloneShotClosingFrameMarker(decision, input.firstFramePath)
  replaceProjectShot(input.project, input.shot.id, { videoClosingFrame: marker } as unknown as Partial<ShotSpec>)
  await cloneRepo.upsertProject(input.project)
  console.log('[clone-debug] shot-video-closing-frame', {
    projectId: input.project.id,
    shotId: input.shot.id,
    strategy: decision.strategy,
    zoomPercent: decision.zoomPercent,
    lastFramePath: decision.lastFramePath,
    note: decision.note,
  })
  return { decision, shot: { ...input.shot, videoClosingFrame: marker } as ShotSpec }
}

const projectShotVideoQualityInFlight = new Map<string, Promise<CloneShotVideoQualityGateResult[]>>()

function hasFinishedShotClip(project: CloneProject, shot: ShotSpec) {
  const output = resolveShotVideoOutput(project, shot)
  const clip = String(shot.generatedClipPath || output.videoPath || output.localPath || '').trim()
  return Boolean(clip) && (isCompletedVideoShotStatus((shot as any).status) || String(output.status || '').trim().toLowerCase() === 'done')
}

/**
 * 对项目里已经出了视频、还没检查过的分镜跑商品漂移质检；不合格的自动重新生成（受开关和次数上限控制）。
 * 同一个项目同时只跑一轮；后来的调用排队：等前一轮结束再查自己要的分镜（已查过的同一个视频直接返回记录，不重复花钱），
 * 不能直接拿前一轮（可能只查了别的镜头）的结果当自己的。
 */
export async function runProjectShotVideoQualityGates(projectId: string, shotIds?: string[]): Promise<CloneShotVideoQualityGateResult[]> {
  for (let inFlight = projectShotVideoQualityInFlight.get(projectId); inFlight; inFlight = projectShotVideoQualityInFlight.get(projectId)) {
    await inFlight.catch(() => [])
  }
  const task = (async () => {
    const project = await cloneRepo.getProject(projectId)
    if (!project) return []
    if (!resolveCloneShotVideoTuning(project).qualityCheck) return []
    ensureCloneFlowState(project)
    const wanted = shotIds?.length ? new Set(shotIds) : undefined
    const shots = projectBlueprintShots(project).filter((shot) => (!wanted || wanted.has(shot.id)) && hasFinishedShotClip(project, shot))
    if (!shots.length) return []
    return await mapWithConcurrency(shots, 2, async (shot) =>
      await runShotVideoQualityGate({
        projectId,
        shotId: shot.id,
        regenerate: async (pid, sid) => await ensureShotVideoState(pid, sid, 'force_regenerate'),
      }).catch((error: any): CloneShotVideoQualityGateResult => ({
        shotId: shot.id,
        index: Number(shot.index ?? 0),
        action: 'unchecked',
        note: `视频质检出错：${String(error?.message || error)}`,
      })),
    )
  })().finally(() => projectShotVideoQualityInFlight.delete(projectId))
  projectShotVideoQualityInFlight.set(projectId, task)
  return await task
}

/** 后台跑质检，不阻塞界面 */
export function scheduleProjectShotVideoQualityGates(projectId: string, shotIds?: string[]) {
  void runProjectShotVideoQualityGates(projectId, shotIds).catch((error) => {
    console.warn('[clone-debug] shot-video-quality-gate:background-failed', { projectId, error: String((error as Error)?.message || error) })
  })
}

export type CloneProjectAutoVideoShotResult = {
  shotId: string
  index: number
  /** done=有视频；pending=还在生成 / 自动重生成中；failed=失败；skipped=没有分镜图 */
  videoStatus: 'done' | 'pending' | 'failed' | 'skipped'
  videoPath?: string
  error?: string
  qualityStatus?: ShotSpec['qualityStatus']
  qualityScore?: number
  qualityReasons: string[]
  /** 质检不合格自动重新生成过几次 */
  qualityAutoRetryCount: number
  /** 尾帧策略（zoom_push_in / first_only / hold / explicit / continuity / disabled） */
  closingFrameStrategy?: string
}

export type CloneProjectAutoVideoResult = {
  projectId: string
  /** 所有有分镜图的分镜都已出视频或已失败（没有还在跑的） */
  finished: boolean
  doneCount: number
  pendingCount: number
  failedCount: number
  /** 质检不合格且已到重试上限、保留下来的分镜数（AI 店长可据此决定要不要人工看） */
  qualityWarningCount: number
  shots: CloneProjectAutoVideoShotResult[]
  batchErrors: Array<{ shotId: string; index: number; reason: string }>
}

function summarizeProjectAutoVideo(project: CloneProject): CloneProjectAutoVideoResult {
  const shots: CloneProjectAutoVideoShotResult[] = projectBlueprintShots(project)
    .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
    .map((shot) => {
      const output = resolveShotVideoOutput(project, shot)
      const outputStatus = String(output.status || '').trim().toLowerCase()
      const clip = String(shot.generatedClipPath || output.videoPath || output.localPath || '').trim()
      const record = readShotVideoQualityRecord(shot)
      const videoStatus: CloneProjectAutoVideoShotResult['videoStatus'] = !resolveStoryboardFrameSource(shot)
        ? 'skipped'
        : hasFinishedShotClip(project, shot)
          ? 'done'
          : outputStatus === 'failed_terminal' || (String((shot as any).status || '') === 'failed' && !resolveEffectiveVideoTaskId(output.taskId, shot.generatedTaskId))
            ? 'failed'
            : 'pending'
      return {
        shotId: shot.id,
        index: Number(shot.index ?? 0),
        videoStatus,
        videoPath: videoStatus === 'done' ? clip : undefined,
        error: videoStatus === 'failed' ? String(output.error || shot.error || '').trim() || undefined : undefined,
        qualityStatus: shot.qualityStatus,
        qualityScore: shot.qualityScore,
        qualityReasons: shot.qualityReasons ?? [],
        qualityAutoRetryCount: Number(record?.autoRetryCount || 0),
        closingFrameStrategy: (shot as { videoClosingFrame?: { strategy?: string } }).videoClosingFrame?.strategy,
      }
    })
  const count = (status: CloneProjectAutoVideoShotResult['videoStatus']) => shots.filter((item) => item.videoStatus === status).length
  return {
    projectId: project.id,
    finished: count('pending') === 0,
    doneCount: count('done'),
    pendingCount: count('pending'),
    failedCount: count('failed'),
    qualityWarningCount: shots.filter((item) => item.videoStatus === 'done' && item.qualityStatus === 'warning').length,
    shots,
    batchErrors: [],
  }
}

export const cloneShotVideoMethods = {
  async generateShotVideosFromStoryboardFrames(input: {
    cloneProjectId: string
    maxAutoRetryPerShot?: number
  }) {
    const batchKey = storyboardBatchVideoGenerationKey(input.cloneProjectId)
    const existingBatch = storyboardBatchVideoGenerationInFlight.get(batchKey)
    if (existingBatch) {
      console.log('[clone-debug] storyboard-video-batch:reuse-inflight', {
        projectId: input.cloneProjectId,
      })
      return await existingBatch
    }
    const batchTask = (async () => {
    scheduleRemoteStoryboardVideoReconcile(input.cloneProjectId)
    let project = await cloneRepo.getProject(input.cloneProjectId)
    if (!project) throw new Error('复刻项目不存在')
    ensureCloneFlowState(project)
    assertStoryboardExtractionReady(project)
    const inferredRenderHints = await inferProjectRenderHintsFromStoryboardFrames(project)
    if (project.blueprint && inferredRenderHints) {
      project.blueprint = {
        ...project.blueprint,
        renderHints: {
          aspectRatio: inferredRenderHints.aspectRatio,
          resolution: inferredRenderHints.resolution,
          pacing: project.blueprint.renderHints?.pacing === 'slow' || project.blueprint.renderHints?.pacing === 'medium' ? project.blueprint.renderHints.pacing : 'fast',
          bgmMood: String(project.blueprint.renderHints?.bgmMood || '').trim(),
          ttsStyle: String(project.blueprint.renderHints?.ttsStyle || '').trim(),
        },
      }
    }
    const productAnalysisText = buildPromptProductDescriptionText(project, normalizeProductType(project.baseBlueprint?.productCategory || 'general'))
    const shots = projectBlueprintShots(project)
      .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
      .filter((shot) => resolveStoryboardFrameSource(shot))
    console.log('[clone-debug] storyboard-video-batch:start', {
      projectId: input.cloneProjectId,
      totalShots: projectBlueprintShots(project).length,
      eligibleShotIds: shots.map((shot) => shot.id),
    })
    if (!shots.length) throw new Error('请先生成分镜图片')
    const maxAutoRetryPerShot = Math.max(0, Number(input.maxAutoRetryPerShot ?? 0))
    const queueOptions = createCloneGenerationQueue(project).options
    const videoConcurrency = Math.max(1, Math.min(shots.length || 1, Number(queueOptions.maxConcurrentCloudJobs || project.policy.concurrency || 4)))
    const classification = summarizeVideoDispatchCounts({
      project,
      shots,
      resolveShotVideoOutput,
    })
    const initialShotVideoSummary = summarizeShotVideoQueue(project, shots)
    computeGenerationQueueRuntimeSummary({
      project,
      submitQueued: classification.submitQueued,
      pollQueued: classification.pollQueued,
      downloadQueued: classification.downloadQueued,
      submitActive: Number(project.generationQueue?.runtime?.submitActive ?? 0) || 0,
      pollActive: Number(project.generationQueue?.runtime?.pollActive ?? 0) || 0,
      downloadActive: Number(project.generationQueue?.runtime?.downloadActive ?? 0) || 0,
    })
    const initialGenerationQueue = (project.generationQueue ||= {} as any)
    initialGenerationQueue.lastShotVideoSummary = initialShotVideoSummary.queueSummary as any
    initialGenerationQueue.lastShotVideoFailureBreakdown = initialShotVideoSummary.failureBreakdown as any
    await ensureProjectContinuityPlan(project)
    await cloneRepo.upsertProject(project)
    const results = await mapWithConcurrency(shots, videoConcurrency, async (baseShot) => {
      console.log('[clone-debug] storyboard-video-batch:shot-start', {
        projectId: input.cloneProjectId,
        shotId: baseShot.id,
        index: Number(baseShot.index ?? 0),
      })
      let workerProject = await cloneRepo.getProject(input.cloneProjectId)
      if (!workerProject) {
        return { shotId: baseShot.id, index: Number(baseShot.index ?? 0), status: 'failed' as const, reason: '复刻项目不存在' }
      }
      ensureCloneFlowState(workerProject)
      const shot = workerProject.blueprint?.shots.find((item) => item.id === baseShot.id) || baseShot
      clearInvalidVideoTaskMapping(workerProject, shot, 'before-stage4-generate-loop')
      const resolvedOutput = resolveShotVideoOutput(workerProject, shot)
      const shouldBlockLegacyDoneReuse =
        Boolean(resolveEffectiveVideoTaskId(resolvedOutput.taskId, shot.generatedTaskId)) &&
        isActiveShotVideoRemoteStatus(String(resolvedOutput.status || shot.status || '').trim().toLowerCase()) &&
        Boolean(resolvedOutput.previousTaskIds?.length)
      const framePath = resolveStoryboardFrameSource(shot)
      console.log('[clone-debug] storyboard-video-batch:shot-context', {
        projectId: workerProject.id,
        shotId: shot.id,
        index: Number(shot.index ?? 0),
        shotStatus: shot.status,
        outputStatus: resolvedOutput.status,
        taskId: resolvedOutput.taskId,
        generatedTaskId: shot.generatedTaskId,
        framePath,
      })
      if (!shouldBlockLegacyDoneReuse && isCompletedVideoShotStatus((shot as any).status)) {
        const existingOutput = workerProject.shotVideoOutputs?.find((item) => item.shotId === shot.id)
        if (existingOutput?.videoPath || String((shot as any).generatedClipPath ?? '').trim()) {
          return { shotId: shot.id, index: Number(shot.index ?? 0), status: 'skipped' as const }
        }
      }
      const localTask = await checkLocalTaskStatus({ project: workerProject, shot })
      if (localTask.skip) {
        const existingOutput = workerProject.shotVideoOutputs?.find((item) => item.shotId === shot.id)
        const finalTaskId = String(localTask.taskId ?? existingOutput?.taskId ?? (shot as any).generatedTaskId ?? '').trim() || undefined
        syncSegmentVideoOutput(workerProject, shot, {
          source: existingOutput?.source ?? 'generated',
          videoPath: localTask.videoPath,
          localPath: localTask.videoPath,
          taskId: finalTaskId,
          provider: existingOutput?.provider || String((shot as any).generatedProvider ?? '').trim() || undefined,
          model: existingOutput?.model || String((shot as any).generatedModel ?? '').trim() || undefined,
          durationSec: existingOutput?.durationSec || Number((shot as any).generatedClipDurationSec ?? 0) || undefined,
          status: 'done',
          error: undefined,
          completedAt: now(),
        })
        replaceProjectShot(workerProject, shot.id, {
          generatedClipPath: localTask.videoPath,
          generatedSource: (shot as any).generatedSource === 'mock' ? 'mock' : 'cloud',
          generatedProvider: existingOutput?.provider || String((shot as any).generatedProvider ?? '').trim() || undefined,
          generatedModel: existingOutput?.model || String((shot as any).generatedModel ?? '').trim() || undefined,
          generatedTaskId: finalTaskId,
          generatedClipDurationSec: existingOutput?.durationSec || Number((shot as any).generatedClipDurationSec ?? 0) || undefined,
          status: 'done',
          error: '',
        })
        await cloneRepo.upsertProject(workerProject)
        return { shotId: shot.id, index: Number(shot.index ?? 0), status: 'done' as const }
      }
      if (!framePath) {
        return { shotId: shot.id, index: Number(shot.index ?? 0), status: 'skipped' as const }
      }
      const existingBeforeCreate = resolveShotVideoOutput(workerProject, shot)
      const batchSubmissionFingerprint = computeShotVideoSubmissionFingerprint({
        shot,
        firstFramePath: framePath,
        lastFramePath: String(shot.generatedLastFramePath || shot.gptLastFramePath || framePath).trim() || framePath,
        provider: 'apifox_hub',
        model: videoProviderModel(await cloneRepo.getCredentials()),
        requestCapability: 'video_start_end_to_video',
      })
      if (isShotVideoSubmissionLocked(existingBeforeCreate, batchSubmissionFingerprint)) {
        return {
          shotId: shot.id,
          index: Number(shot.index ?? 0),
          status: 'timeout' as const,
          reason: buildShotVideoCreatingLockReason(existingBeforeCreate),
        }
      }
      if (isDownloadReadyShotStatus(existingBeforeCreate.status) && String(existingBeforeCreate.videoUrl || '').trim()) {
        const stableProject = workerProject
        const downloaded = await runVideoTaskPoolJob({
          pool: 'download',
          project: stableProject,
          shotId: shot.id,
          taskId: resolveEffectiveVideoTaskId(existingBeforeCreate.taskId, shot.generatedTaskId) || undefined,
          worker: () => downloadCompletedSegmentTask({ project: stableProject, shot }),
        })
      if (downloaded.status === 'done') {
        return { shotId: shot.id, index: Number(shot.index ?? 0), status: 'done' as const }
      }
      return {
        shotId: shot.id,
        index: Number(shot.index ?? 0),
        status: 'failed' as const,
        reason: `[download_failed] ${downloaded.reason || '下载收尾失败'}`,
      }
      }
      if (
        existingBeforeCreate.taskId &&
        existingBeforeCreate.status !== 'done' &&
        !isImageTaskMapping(existingBeforeCreate.taskId, existingBeforeCreate.provider, existingBeforeCreate.model)
      ) {
        const stableProject = workerProject
        const polled = await runVideoTaskPoolJob({
          pool: 'poll',
          project: stableProject,
          shotId: shot.id,
          taskId: resolveEffectiveVideoTaskId(existingBeforeCreate.taskId, shot.generatedTaskId) || undefined,
          worker: () => pollExistingSegmentTask({ project: stableProject, shot, waitMs: 30_000, skipDownload: true }),
        })
        if (polled.status === 'done') {
          return { shotId: shot.id, index: Number(shot.index ?? 0), status: 'done' as const }
        }
        if (isDownloadReadyShotStatus(polled.status)) {
          const downloadProject = polled.project || stableProject
          const downloaded = await runVideoTaskPoolJob({
            pool: 'download',
            project: downloadProject,
            shotId: shot.id,
            taskId: resolveEffectiveVideoTaskId(existingBeforeCreate.taskId, shot.generatedTaskId) || undefined,
            worker: () => downloadCompletedSegmentTask({ project: downloadProject, shot }),
          })
          if (downloaded.status === 'done') {
            return { shotId: shot.id, index: Number(shot.index ?? 0), status: 'done' as const }
          }
          return {
            shotId: shot.id,
            index: Number(shot.index ?? 0),
            status: 'failed' as const,
            reason: `[download_failed] ${downloaded.reason || '下载收尾失败'}`,
          }
        }
        if (polled.status === 'failed_retryable' || polled.status === 'failed_terminal') {
          const polledProject = polled.project
          const polledShot = polledProject.blueprint?.shots.find((item) => item.id === shot.id) || shot
          const polledOutput = resolveShotVideoOutput(polledProject, polledShot)
          const failureType = classifyShotVideoFailure({
            status: polledOutput.status,
            taskId: resolveEffectiveVideoTaskId(polledOutput.taskId, polledShot.generatedTaskId) || undefined,
            error: polledOutput.error || polledShot.error,
            videoUrl: polledOutput.videoUrl,
          })
          const currentRetryCount = Number(polledShot.retryCount ?? shot.retryCount ?? 0)
          if (failureType === 'remote_failed' && currentRetryCount < maxAutoRetryPerShot) {
            const retryProject = await this.generateShotClip({
              cloneProjectId: polledProject.id,
              shotId: shot.id,
              forceRegenerate: true,
            })
            const retryShot = retryProject.blueprint?.shots.find((item) => item.id === shot.id) || polledShot
            const retryOutput = resolveShotVideoOutput(retryProject, retryShot)
            if (String(retryShot.generatedClipPath || retryOutput.videoPath || '').trim()) {
              return { shotId: shot.id, index: Number(shot.index ?? 0), status: 'done' as const }
            }
            const retriedTaskId = resolveEffectiveVideoTaskId(retryOutput.taskId, retryShot.generatedTaskId)
            if (retriedTaskId) {
              return {
                shotId: shot.id,
                index: Number(shot.index ?? 0),
                status: 'timeout' as const,
                reason: `自动重试已重新提交，taskId=${retriedTaskId}`,
                }
              }
            }
          if (failureType === 'remote_failed' && hasReachedShotVideoRetryLimit(currentRetryCount, maxAutoRetryPerShot)) {
            const terminalReason = `[retry_limit] 该分镜视频自动重新生成已达到 ${maxAutoRetryPerShot} 次，已停止继续查询和处理，请手动检查或更换素材后再重试`
            syncSegmentVideoOutput(polledProject, polledShot, {
              status: 'failed_terminal',
              error: terminalReason,
              taskId: undefined,
              lastPollAt: now(),
              retryCount: currentRetryCount,
            })
            replaceProjectShot(polledProject, polledShot.id, {
              status: 'failed',
              error: terminalReason,
              generatedTaskId: undefined,
              retryCount: currentRetryCount,
            })
            await cloneRepo.upsertProject(polledProject)
            return {
              shotId: shot.id,
              index: Number(shot.index ?? 0),
              status: 'failed' as const,
              reason: terminalReason,
            }
          }
          return {
            shotId: shot.id,
            index: Number(shot.index ?? 0),
            status: 'failed' as const,
            reason: String(polled.project.blueprint?.shots.find((item) => item.id === shot.id)?.error || '分镜视频续查失败').trim(),
          }
        }
        return {
          shotId: shot.id,
          index: Number(shot.index ?? 0),
          status: 'timeout' as const,
          reason: `${videoPollingTimeoutMessage(videoProviderLabel(await cloneRepo.getCredentials()))} taskId=${existingBeforeCreate.taskId}`,
        }
      }
      const longTake = shot.longTake && shot.longTake.shotIds.length > 1 ? shot.longTake : undefined
      if (longTake && longTake.leaderShotId !== shot.id && videoProviderChain(await cloneRepo.getCredentials())[0] === 'apifox_hub') {
        // Generated as part of the leader's long take; the leader's submission hands this shot the shared task.
        return { shotId: shot.id, index: Number(shot.index ?? 0), status: 'skipped' as const }
      }
      try {
      const creds = await cloneRepo.getCredentials()
      const productIdentityText = buildPromptProductDescriptionText(workerProject, normalizeProductType(shot.productType))
      const nextRoundPromptDirectives = await resolveNextRoundPromptDirectives({
        project: workerProject,
        shotId: shot.id,
      })
      const compiled = promptConsistencyService.compileAndPersist({
        projectId: workerProject.id,
        shot,
          projectShotCount: shots.length,
          productReferenceImagePaths: shot.productReferenceImagePaths,
          productDescription: productIdentityText,
        })
        const baseVideoPrompt = buildEffectiveVideoCompiledPrompt({
          shot,
          project: workerProject,
          productType: normalizeProductType(shot.productType),
          productIdentityText,
        })
        const effectiveVideoPrompt = await applyNextRoundPlanToShotPrompt({
          project: workerProject,
          shot,
          compiledPrompt: baseVideoPrompt,
        })
        replaceProjectShot(workerProject, shot.id, {
          compiledPrompt: effectiveVideoPrompt,
          compiledNegativePrompt: compiled.finalNegativePrompt,
          promptCompilerVersion: compiled.compilerVersion,
          consistencyMode: compiled.strictConsistencyMode ? 'strict' : 'standard',
          nextRoundPromptDirectives,
        })
        await cloneRepo.upsertProject(workerProject)
        if (isLocalMockTestMode(creds)) {
          const shotDir = join(getAppPaths().dataDir, 'viral-clone', workerProject.id, 'shots', shot.id, 'mock-video')
          await mkdir(shotDir, { recursive: true })
          const startFramePath = String(shot.gptFirstFramePath || shot.generatedFirstFramePath || framePath).trim()
          const endFramePath = String(shot.gptLastFramePath || shot.generatedLastFramePath || startFramePath).trim()
          const generated = await generateShotVideoByProviderChain({
            project: workerProject,
            shot: {
              ...shot,
              compiledPrompt: effectiveVideoPrompt,
              compiledNegativePrompt: compiled.finalNegativePrompt,
              promptCompilerVersion: compiled.compilerVersion,
              consistencyMode: compiled.strictConsistencyMode ? 'strict' : 'standard',
              nextRoundPromptDirectives,
            },
            outDir: shotDir,
            startFramePath,
            endFramePath,
            consistencyMode: consistencyRuntimeMode(shot, compiled.strictConsistencyMode),
            credentials: creds,
            chain: ['seedance'],
            compiledPrompt: effectiveVideoPrompt,
            compiledNegativePrompt: compiled.finalNegativePrompt,
          })
          replaceProjectShot(workerProject, shot.id, {
            generatedClipPath: generated.outputFilePath,
            generatedSource: 'mock',
            generatedProvider: generated.provider,
            generatedModel: generated.model,
            generatedTaskId: generated.remoteTaskId,
            status: 'done',
            error: '',
          })
          syncSegmentVideoOutput(workerProject, shot, {
            source: 'generated',
            videoPath: generated.outputFilePath,
            localPath: generated.outputFilePath,
            taskId: generated.remoteTaskId,
            provider: generated.provider,
            model: generated.model,
            status: 'done',
            error: undefined,
            remoteStatus: 'succeeded',
            completedAt: now(),
          })
          await cloneRepo.upsertProject(workerProject)
          return { shotId: shot.id, index: Number(shot.index ?? 0), status: 'done' as const }
        }
        const stableProject = workerProject
        console.log('[clone-debug] storyboard-video-batch:submit-dispatch', {
          projectId: stableProject.id,
          shotId: shot.id,
          framePath,
          providerChain: videoProviderChain(creds),
          model: videoProviderModel(creds),
        })
        await runVideoTaskPoolJob({
          pool: 'submit',
          project: stableProject,
          shotId: shot.id,
          worker: async () => {
            const submitStartedAt = now()
            syncSegmentVideoOutput(stableProject, shot, {
              source: 'generated',
              status: 'submitting',
              provider: videoProviderLabel(creds),
              model: videoProviderModel(creds),
              submissionFingerprint: batchSubmissionFingerprint,
              submissionStartedAt: submitStartedAt,
              submissionLockedUntil: submitStartedAt + SHOT_VIDEO_SUBMISSION_LOCK_MS,
              sourceEvent: 'storyboard_video_batch_submit_started',
            })
            replaceProjectShot(stableProject, shot.id, {
              status: 'generating',
              error: '',
            })
            await cloneRepo.upsertProject(stableProject)
            await this.updateShotEnhanced({
              cloneProjectId: stableProject.id,
              shotId: shot.id,
              replaceMode: 'upload_image_to_video',
              uploadedImagePath: framePath,
              forceAi: true,
              scriptText: shot.scriptText,
              generationPrompt: shot.generationPrompt,
              aiPrompt: buildStructuredShotPrompt({
                shot: {
                  ...shot,
                  uploadedImagePath: framePath,
                },
                productType: shot.productType,
                productPoints: shot.aiPrompt || shot.materialNeed,
                productAnalysisText,
              }),
            })
            const refreshedProject = (await cloneRepo.getProject(stableProject.id)) || stableProject
            ensureCloneFlowState(refreshedProject)
            const refreshedShot = projectBlueprintShots(refreshedProject).find((item) => item.id === shot.id)
            if (!refreshedShot) {
              throw new Error(`分镜不存在，无法提交视频任务: ${shot.id}`)
            }
            clearInvalidVideoTaskMapping(refreshedProject, refreshedShot, 'before-batch-submit-shot-video')
            const credsForSubmit = await cloneRepo.getCredentials()
            const firstFramePath = String(
              refreshedShot.uploadedImagePath && refreshedShot.replaceMode === 'upload_image_to_video'
                ? refreshedShot.uploadedImagePath
                : refreshedShot.gptFrameConfirmed && refreshedShot.gptFirstFramePath
                  ? refreshedShot.gptFirstFramePath
                  : refreshedShot.generatedFirstFramePath || refreshedShot.uploadedImagePath || framePath,
            ).trim()
            const lastFramePath = String(
              refreshedShot.uploadedImagePath && refreshedShot.replaceMode === 'upload_image_to_video'
                ? refreshedShot.uploadedImagePath
                : refreshedShot.gptFrameConfirmed && refreshedShot.gptLastFramePath
                  ? refreshedShot.gptLastFramePath
                  : refreshedShot.generatedLastFramePath || firstFramePath,
            ).trim()
            if (!firstFramePath) {
              throw new Error(`分镜缺少首帧，无法提交视频任务: ${shot.id}`)
            }
            if (videoProviderChain(credsForSubmit)[0] === 'apifox_hub') {
              const closing = await applyShotClosingFrame({
                project: refreshedProject,
                shot: refreshedShot,
                firstFramePath,
                candidateLastFramePath: lastFramePath,
                credentials: credsForSubmit,
              })
              console.log('[clone-debug] storyboard-video-batch:submit-apifox', {
                projectId: refreshedProject.id,
                shotId: refreshedShot.id,
                firstFramePath,
                lastFramePath: closing.decision.lastFramePath,
                closingFrameStrategy: closing.decision.strategy,
                mode: normalizeQualityMode(refreshedShot.qualityMode),
              })
              await ensureAi666SegmentVideoTask({
                project: refreshedProject,
                shot: closing.shot,
                firstFramePath,
                lastFramePath: closing.decision.lastFramePath,
                mode: normalizeQualityMode(refreshedShot.qualityMode),
              })
              return
            }
            await this.generateShotClip({
              cloneProjectId: stableProject.id,
              shotId: shot.id,
            })
          },
        })
        const latest = (await refreshGenerationQueueRuntime(workerProject.id)) ?? (await cloneRepo.getProject(workerProject.id)) ?? workerProject
        const latestShot = latest.blueprint?.shots.find((item) => item.id === shot.id)
        const latestOutput = latest.shotVideoOutputs?.find((item) => item.shotId === shot.id)
        console.log('[clone-debug] storyboard-video-batch:shot-finish', {
          projectId: latest.id,
          shotId: shot.id,
          outputStatus: latestOutput?.status,
          taskId: latestOutput?.taskId || latestShot?.generatedTaskId,
          videoPath: latestOutput?.videoPath || latestShot?.generatedClipPath,
          error: latestOutput?.error || latestShot?.error,
        })
        if (String(latestShot?.generatedClipPath || latestOutput?.videoPath || '').trim()) {
          return { shotId: shot.id, index: Number(shot.index ?? 0), status: 'done' as const }
        }
        if (resolveEffectiveVideoTaskId(latestOutput?.taskId, latestShot?.generatedTaskId)) {
          return {
            shotId: shot.id,
            index: Number(shot.index ?? 0),
            status: 'timeout' as const,
            reason: `${videoPollingTimeoutMessage(videoProviderLabel(creds))} taskId=${resolveEffectiveVideoTaskId(latestOutput?.taskId, latestShot?.generatedTaskId)}`,
          }
        }
        const reason = String(latestShot?.error || latestOutput?.error || '分镜视频提交后未生成远端 taskId').trim()
        const classifiedReason = String(reason.startsWith('[') ? reason : `[local_failed] ${reason}`).trim()
        console.error('[clone-debug] storyboard-video-batch:shot-error', {
          projectId: latest.id,
          shotId: shot.id,
          reason,
          classifiedReason,
          taskId: latestOutput?.taskId,
          outputStatus: latestOutput?.status,
        })
        replaceProjectShot(latest, shot.id, {
          status: latestShot?.status ?? 'failed',
          error: classifiedReason,
        })
        await cloneRepo.upsertProject(latest)
        return { shotId: shot.id, index: Number(shot.index ?? 0), status: 'failed' as const, reason: classifiedReason }
      } catch (error: any) {
        const reason = String(error?.message ?? error ?? '分镜视频生成失败')
        const latest = (await cloneRepo.getProject(workerProject.id)) ?? workerProject
        ensureCloneFlowState(latest)
        const latestOutput = resolveShotVideoOutput(latest, latest.blueprint?.shots.find((item) => item.id === shot.id) || shot)
        const nextRetryCount = Math.min(maxAutoRetryPerShot, Number(latest.blueprint?.shots.find((item) => item.id === shot.id)?.retryCount ?? shot.retryCount ?? 0))
        const classifiedReason = latestOutput.taskId
          ? `[remote_timeout] ${videoPollingTimeoutMessage(videoProviderLabel(await cloneRepo.getCredentials()))} taskId=${latestOutput.taskId}`
          : `[local_failed] ${reason}`
        replaceProjectShot(latest, shot.id, {
          status: latestOutput.taskId ? 'generating' : 'failed',
          error: classifiedReason,
          qualityStatus: latestOutput.taskId ? 'unchecked' : 'failed',
          qualityReasons: latestOutput.taskId ? [] : [classifiedReason],
          canEnterRender: false,
          generatedTaskId: latest.blueprint?.shots.find((item) => item.id === shot.id)?.generatedTaskId,
          retryCount: nextRetryCount,
        })
        syncSegmentVideoOutput(latest, shot, {
          source: 'generated',
          status: latestOutput.taskId ? 'failed_retryable' : 'failed_terminal',
          error: classifiedReason,
          taskId: latestOutput.taskId || latest.blueprint?.shots.find((item) => item.id === shot.id)?.generatedTaskId,
          provider: latestOutput.provider,
          model: latestOutput.model,
          remoteStatus: latestOutput.remoteStatus,
          remoteRaw: latestOutput.remoteRaw,
          retryCount: nextRetryCount,
          lastPollAt: latestOutput.lastPollAt,
          sourceEvent: latestOutput.taskId ? 'storyboard_video_batch_submit_timeout' : 'storyboard_video_batch_submit_failed',
        })
        patchWorkflowV2(latest, 'storyboard_videos', 'storyboard_videos', 'running')
        await cloneRepo.upsertProject(latest)
        if (latestOutput.taskId) {
          return {
            shotId: shot.id,
            index: Number(shot.index ?? 0),
            status: 'timeout' as const,
            reason: classifiedReason,
          }
        }
        return { shotId: shot.id, index: Number(shot.index ?? 0), status: 'failed' as const, reason: classifiedReason }
      }
    })
    // 这一批里已经出了视频的分镜：做商品漂移质检，不合格的自动重新生成（远端异步完成的在同步 / 续查后再检查）
    const qualityGates = await runProjectShotVideoQualityGates(
      input.cloneProjectId,
      results.filter((item) => item.status === 'done').map((item) => item.shotId),
    ).catch((error: any) => {
      console.warn('[clone-debug] storyboard-video-batch:quality-gate-failed', { projectId: input.cloneProjectId, error: String(error?.message || error) })
      return [] as CloneShotVideoQualityGateResult[]
    })
    const errors = results
      .filter((item) => item.status === 'failed' || item.status === 'timeout')
      .map((item) => ({
        shotId: item.shotId,
        index: item.index,
        reason: String(item.reason || '').trim() || '分镜视频生成失败',
      }))
    project = (await cloneRepo.getProject(input.cloneProjectId)) || project
    ensureCloneFlowState(project)
    const summarized = summarizeShotVideoQueue(project, shots)
    const finalizedGenerationQueue = (project.generationQueue ||= {} as any)
    finalizedGenerationQueue.lastShotVideoSummary = summarized.queueSummary as any
    finalizedGenerationQueue.lastShotVideoFailureBreakdown = summarized.failureBreakdown as any
    const done = summarized.queueSummary.done
    const failed = summarized.queueSummary.failed
    const skipped = summarized.queueSummary.skipped
    const timeout = summarized.queueSummary.timeout
    const pending = summarized.queueSummary.pending
    const summaryError = errors.length
      ? `已跳过 ${failed} 个失败分镜，可在分镜视频卡片点击重新生成。`
      : ''
    const missingFrames = projectBlueprintShots(project).filter((shot) => !resolveStoryboardFrameSource(shot)).length
    const unfinished = pending > 0 || missingFrames > 0
    patchWorkflowV2(project, 'storyboard_videos', 'storyboard_videos', failed ? 'failed' : unfinished ? 'running' : 'done', summaryError)
    if (!failed && unfinished) {
      project.lastError = ''
      setProjectErrorContext(project, null)
    } else if (!failed) {
      patchWorkflowV2(project, 'final_compose', 'final_compose', 'running')
      syncFinalCompose(project, { status: 'ready' })
      project.lastError = ''
      setProjectErrorContext(project, null)
    } else {
      syncFinalCompose(project, { status: 'idle', error: summaryError })
      project.lastError = summaryError
    }
    const saved = await cloneRepo.upsertProject(project)
    const runtime = saved.generationQueue?.runtime
    return {
      project: saved,
      shotVideoOutputs: saved.shotVideoOutputs ?? [],
      queueSummary: {
        ...summarized.queueSummary,
        doneCount: done,
        pendingCount: pending,
        failedCount: failed,
        timeoutCount: timeout,
        submitActive: runtime?.submitActive ?? 0,
        pollActive: runtime?.pollActive ?? 0,
        downloadActive: runtime?.downloadActive ?? 0,
        submitQueued: runtime?.submitQueued ?? 0,
        pollQueued: runtime?.pollQueued ?? 0,
        downloadQueued: runtime?.downloadQueued ?? 0,
      },
      failureBreakdown: summarized.failureBreakdown,
      errors,
      qualityGates,
    }
    })().finally(() => {
      storyboardBatchVideoGenerationInFlight.delete(batchKey)
    })
    storyboardBatchVideoGenerationInFlight.set(batchKey, batchTask)
    return await batchTask
  },

  /**
   * 给 AI 店长等自动流程用：一键把整个复刻项目的分镜视频跑完并质检。
   * 1. 提交所有有分镜图、还没视频的分镜（同 generateShotVideosFromStoryboardFrames，提交时自动用推近尾帧）；
   * 2. 在 waitMs 内定时续查 / 下载远端任务；
   * 3. 出了视频的分镜做商品漂移质检，不合格且没到上限的自动重新生成一次；
   * 4. 返回每一镜的视频状态和质检结论。没跑完（finished=false）可以过一会再调一次，已完成和已检查过的不会重复处理。
   */
  async generateProjectVideosAuto(input: {
    cloneProjectId: string
    /** 最多等多久（毫秒），默认 15 分钟；0 = 只提交 + 检查已有结果，不等待 */
    waitMs?: number
    /** 续查间隔，默认 15 秒 */
    pollIntervalMs?: number
    /** 远端失败时自动重新提交的次数，默认 1 */
    maxAutoRetryPerShot?: number
  }): Promise<CloneProjectAutoVideoResult> {
    const waitMs = Math.max(0, Number(input.waitMs ?? 15 * 60_000) || 0)
    const pollIntervalMs = Math.max(2_000, Number(input.pollIntervalMs ?? 15_000) || 15_000)
    const deadline = now() + waitMs
    const batch = await this.generateShotVideosFromStoryboardFrames({
      cloneProjectId: input.cloneProjectId,
      maxAutoRetryPerShot: input.maxAutoRetryPerShot ?? 1,
    })
    const batchErrors = batch.errors ?? []
    for (;;) {
      const project = await cloneRepo.getProject(input.cloneProjectId)
      if (!project) throw new Error('复刻项目不存在')
      ensureCloneFlowState(project)
      const pendingShots = projectBlueprintShots(project).filter((shot) => {
        if (!resolveStoryboardFrameSource(shot) || hasFinishedShotClip(project, shot)) return false
        const output = resolveShotVideoOutput(project, shot)
        return Boolean(resolveEffectiveVideoTaskId(output.taskId, shot.generatedTaskId)) && String(output.status || '').trim().toLowerCase() !== 'failed_terminal'
      })
      for (const shot of pendingShots) {
        try {
          await this.syncShotVideoTask({ cloneProjectId: project.id, shotId: shot.id })
        } catch (error: any) {
          console.warn('[clone-debug] project-videos-auto:sync-failed', { projectId: project.id, shotId: shot.id, error: String(error?.message || error) })
        }
      }
      await runProjectShotVideoQualityGates(project.id)
      const latest = (await cloneRepo.getProject(project.id)) || project
      ensureCloneFlowState(latest)
      const summary = summarizeProjectAutoVideo(latest)
      if (summary.finished || now() >= deadline) {
        console.log('[clone-debug] project-videos-auto:result', {
          projectId: latest.id,
          finished: summary.finished,
          doneCount: summary.doneCount,
          pendingCount: summary.pendingCount,
          failedCount: summary.failedCount,
          qualityWarningCount: summary.qualityWarningCount,
        })
        return { ...summary, batchErrors }
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(pollIntervalMs, Math.max(0, deadline - now()))))
    }
  },

  async replaceShotVideoForProject(input: {
    cloneProjectId: string
    shotId: string
    videoPath: string
  }) {
    const project = await cloneRepo.getProject(input.cloneProjectId)
    if (!project) throw new Error('复刻项目不存在')
    ensureCloneFlowState(project)
    const shot = projectBlueprintShots(project).find((item) => item.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    const quality = await productionQualityCheckShot({
      shot: {
        ...shot,
        uploadedAssetPath: input.videoPath,
      },
      filePath: input.videoPath,
      targetDurationSec: shot.durationSec,
    })
    replaceProjectShot(project, shot.id, {
      uploadedAssetPath: input.videoPath,
      replacementMode: 'local_video',
      generatedClipPath: undefined,
      qualityStatus: quality.qualityStatus,
      qualityScore: quality.qualityScore,
      qualityReasons: quality.qualityReasons,
      generatedClipDurationSec: quality.generatedClipDurationSec,
      generatedClipWidth: quality.generatedClipWidth,
      generatedClipHeight: quality.generatedClipHeight,
      canEnterRender: quality.canEnterRender,
      status: quality.canEnterRender ? 'ready' : 'failed',
      error: quality.canEnterRender ? '' : quality.qualityReasons.join('；'),
    })
    syncShotVideoOutput(project, {
      shotId: shot.id,
      source: 'uploaded_replacement',
      videoPath: input.videoPath,
      provider: 'local-upload',
      model: 'uploaded-replacement',
      durationSec: quality.generatedClipDurationSec,
      status: quality.canEnterRender ? 'done' : 'failed_terminal',
      error: quality.canEnterRender ? undefined : quality.qualityReasons.join('；'),
      updatedAt: now(),
    })
    patchWorkflowV2(project, 'final_compose', 'final_compose', 'done')
    syncFinalCompose(project, { status: 'ready', error: undefined })
    const saved = await cloneRepo.upsertProject(project)
    return {
      project: saved,
      shotVideoOutputs: saved.shotVideoOutputs ?? [],
    }
  },

  async syncShotVideoTask(input: { cloneProjectId: string; shotId: string }) {
    const project = await cloneRepo.getProject(input.cloneProjectId)
    if (!project || !project.blueprint) throw new Error('复刻项目不存在')
    ensureCloneFlowState(project)
    const shot = project.blueprint.shots.find((item) => item.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    const taskId = resolveEffectiveVideoTaskId(
      project.shotVideoOutputs?.find((item) => item.shotId === shot.id)?.taskId,
      shot.generatedTaskId,
    )
    if (!taskId) throw new Error('当前分镜没有可同步的 taskId')
    const ensured = await ensureShotVideoState(project.id, shot.id, 'poll_only')
    const ensuredShot = ensured.blueprint?.shots.find((item) => item.id === shot.id) || shot
    const ensuredOutput = resolveShotVideoOutput(ensured, ensuredShot)
    const ensuredTaskId = resolveEffectiveVideoTaskId(ensuredOutput.taskId, ensuredShot.generatedTaskId)
    const ensuredStatus = String(ensuredOutput.status || '').trim().toLowerCase()
    const shouldReturnEnsuredDirectly =
      Boolean(ensuredTaskId) &&
      !String(ensuredOutput.videoPath || ensuredOutput.localPath || ensuredShot.generatedClipPath || '').trim() &&
      (
        ensuredStatus === 'submitting' ||
        ensuredStatus === 'remote_pending' ||
        ensuredStatus === 'remote_running'
      )
    let latest = shouldReturnEnsuredDirectly ? ensured : await getReadonlyProjectWithRuntime(ensured || project)
    let latestShot = latest.blueprint?.shots.find((item) => item.id === shot.id) || shot
    let latestOutput = resolveShotVideoOutput(latest, latestShot)
    const latestStatus = String(latestOutput.status || '').trim().toLowerCase()
    if (
      (
        latestStatus === 'remote_pending' ||
        latestStatus === 'remote_running' ||
        latestStatus === 'remote_succeeded_pending_download' ||
        latestStatus === 'downloading' ||
        latestStatus === 'failed_retryable'
      ) &&
      String(latestShot.generatedClipPath || latestOutput.videoPath || latestOutput.localPath || '').trim()
    ) {
      syncSegmentVideoOutput(latest, latestShot, {
        videoPath: undefined,
        localPath: undefined,
        completedAt: undefined,
      })
      replaceProjectShot(latest, latestShot.id, {
        generatedClipPath: undefined,
        status: latestStatus === 'failed_retryable' ? 'failed' : 'generating',
        error: latestStatus === 'failed_retryable' ? String(latestOutput.error || latestShot.error || '').trim() : '',
      })
      latest = await cloneRepo.upsertProject(latest)
      latestShot = latest.blueprint?.shots.find((item) => item.id === shot.id) || shot
      latestOutput = resolveShotVideoOutput(latest, latestShot)
    }
    if (['shot_2', 'shot_3', 'shot_4'].includes(String(latestShot.id || '').trim())) {
      console.log('[clone-debug] sync-shot-video-task:return-state', {
        projectId: latest.id,
        shotId: latestShot.id,
        taskId: resolveEffectiveVideoTaskId(latestOutput.taskId, latestShot.generatedTaskId) || taskId,
        latestStatus: latestOutput.status,
        latestVideoPath: latestOutput.videoPath,
        latestLocalPath: latestOutput.localPath,
        latestVideoUrl: latestOutput.videoUrl,
        latestRemoteStatus: latestOutput.remoteStatus,
        latestPreviousTaskIds: latestOutput.previousTaskIds,
        latestSubmissionLockedUntil: latestOutput.submissionLockedUntil,
      })
    }
    if (String(latestOutput.videoPath || latestOutput.localPath || '').trim()) scheduleProjectShotVideoQualityGates(latest.id, [latestShot.id])
    return {
      project: latest,
      task: {
        taskId: resolveEffectiveVideoTaskId(latestOutput.taskId, latestShot.generatedTaskId) || taskId,
        status: latestOutput.status || 'remote_running',
        errorMessage: latestOutput.error,
      },
      synced: Boolean(String(latestOutput.videoPath || latestOutput.localPath || '').trim()),
      status: latestOutput.status || 'remote_running',
    }
  },

  async forceDownloadShotVideoResult(input: { cloneProjectId: string; shotId: string }) {
    const project = await cloneRepo.getProject(input.cloneProjectId)
    if (!project || !project.blueprint) throw new Error('复刻项目不存在')
    ensureCloneFlowState(project)
    const shot = project.blueprint.shots.find((item) => item.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    const ensured = await ensureShotVideoState(project.id, shot.id, 'download_if_ready')
    const latest = await getReadonlyProjectWithRuntime(ensured || project)
    const latestShot = latest.blueprint?.shots.find((item) => item.id === shot.id) || shot
    const latestOutput = resolveShotVideoOutput(latest, latestShot)
    if (['shot_2', 'shot_3', 'shot_4'].includes(String(latestShot.id || '').trim())) {
      console.log('[clone-debug] force-download-shot-video:return-state', {
        projectId: latest.id,
        shotId: latestShot.id,
        taskId: resolveEffectiveVideoTaskId(latestOutput.taskId, latestShot.generatedTaskId) || undefined,
        latestStatus: latestOutput.status,
        latestVideoPath: latestOutput.videoPath,
        latestLocalPath: latestOutput.localPath,
        latestVideoUrl: latestOutput.videoUrl,
        latestRemoteStatus: latestOutput.remoteStatus,
        latestPreviousTaskIds: latestOutput.previousTaskIds,
        latestSubmissionLockedUntil: latestOutput.submissionLockedUntil,
      })
    }
    if (String(latestOutput.videoPath || latestOutput.localPath || '').trim()) scheduleProjectShotVideoQualityGates(latest.id, [latestShot.id])
    return {
      project: latest,
      status: latestOutput.status || 'downloading',
      synced: Boolean(String(latestOutput.videoPath || latestOutput.localPath || '').trim()),
      task: {
        taskId: resolveEffectiveVideoTaskId(latestOutput.taskId, latestShot.generatedTaskId) || undefined,
        status: latestOutput.status || 'downloading',
        errorMessage: latestOutput.error,
      },
    }
  },

  async regenerateShotVideo(input: { cloneProjectId: string; shotId: string }) {
    const project = await cloneRepo.getProject(input.cloneProjectId)
    if (!project || !project.blueprint) throw new Error('澶嶅埢椤圭洰涓嶅瓨鍦?')
    ensureCloneFlowState(project)
    const shot = project.blueprint.shots.find((item) => item.id === input.shotId)
    if (!shot) throw new Error('鍒嗛暅涓嶅瓨鍦?')
    // 上次交的视频还没拿到：首帧、要求、模型都没变，平台那边也还算数，才接着用它；否则重新出
    const output = resolveShotVideoOutput(project, shot)
    const taskId = resolveEffectiveVideoTaskId(output.taskId, shot.generatedTaskId)
    const knownFailed = /^(failed|failure|error|cancell?ed)$/i.test(String(output.remoteStatus || '').trim())
    const credentials = await cloneRepo.getCredentials()
    // 几个镜头合成一条拍的，看带头那个镜头当初交的是什么
    const lead = (shot.longTake && project.blueprint.shots.find((item) => item.id === shot.longTake!.leaderShotId)) || shot
    const frame = resolveStoryboardFrameSource(lead)
    const unchanged = () => !shotVideoRequestChanged({
      project, shot: lead, output, firstFramePath: frame, model: videoProviderModel(credentials),
      lastFramePaths: project.blueprint!.shots.map(resolveStoryboardFrameSource).filter(Boolean),
    }) && !(existsSync(frame) && statSync(frame).mtimeMs > Number(output.submissionStartedAt || 0)) && Date.now() - Number(output.submissionStartedAt || 0) < OPEN_TASK_MS
    if (taskId && !knownFailed && !String(output.videoPath || output.localPath || shot.generatedClipPath || '').trim() && unchanged()) {
      const alive = await askOnce(() => queryAsyncTask({ credentials, taskId, baseUrl: output.baseUrl, endpointStyle: output.endpointStyle, model: output.model }))
        .then(async (found) => !found || (found.status !== 'failed' && !(await resultLinkDead(found.outputUrls[0]))), (error) => {
          if (isBadKey(error)) throw error
          return false
        })
      if (alive) {
        console.log('[clone-debug] regenerate-shot-video:reuse-remote-task', { projectId: project.id, shotId: shot.id, taskId })
        return await this.syncShotVideoTask(input)
      }
    }
    const ensured = await ensureShotVideoState(project.id, shot.id, 'force_regenerate')
    const latest = await getReadonlyProjectWithRuntime(ensured || project)
    const latestShot = latest.blueprint?.shots.find((item) => item.id === shot.id) || shot
    const latestOutput = resolveShotVideoOutput(latest, latestShot)
    return {
      project: latest,
      status: latestOutput.status || 'submitting',
      synced: Boolean(String(latestOutput.videoPath || latestOutput.localPath || '').trim()),
      task: {
        taskId: resolveEffectiveVideoTaskId(latestOutput.taskId, latestShot.generatedTaskId) || undefined,
        status: latestOutput.status || 'submitting',
        errorMessage: latestOutput.error,
      },
    }
  },

  async reconcileRemoteStoryboardVideos(input: { cloneProjectId: string }) {
    try {
      const reconciled = await reconcileRemoteStoryboardVideosInternal(input.cloneProjectId)
      // 只检查这次续查刚下载完的分镜（不扫全项目：老项目、用户替换的视频不该被翻出来重查、重生成）
      const syncedShotIds = (reconciled.results ?? []).filter((item) => item.synced).map((item) => item.shotId)
      if (syncedShotIds.length) scheduleProjectShotVideoQualityGates(input.cloneProjectId, syncedShotIds)
      return reconciled
    } catch (error) {
      if (isMissingCloneProjectError(error)) {
        return { project: undefined, results: [], missing: true, error: '复刻项目不存在，可能已被删除或当前选择的是失效历史项目。' }
      }
      throw error
    }
  },

  async resumePendingRemoteStoryboardVideosOnStartup() {
    for (const item of await cloneRepo.listProjects()) {
      if (item.syncedUpdatedAt && item.syncedUpdatedAt === item.updatedAt) continue
      const project = await cloneRepo.getProject(item.id)
      if (!project) continue
      ensureCloneFlowState(project)
      if (resetInterruptedSteps(project)) await cloneRepo.upsertProject(project)
    }
    const projects = await cloneRepo.listProjects()
    const resumableProjects = projects
      .filter((project) => {
        if (!project?.blueprint) return false
        ensureCloneFlowState(project)
        return hasPendingRemoteStoryboardVideoWork(project)
      })
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
    const resumableAutoFlowProjects = projects
      .filter((project) => {
        if (!project) return false
        ensureCloneFlowState(project)
        return isBackgroundAutoRunRecoverable(project) && !hasPendingRemoteStoryboardVideoWork(project)
      })
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
    const scheduledProjectIds = new Set<string>()

    console.log('[clone-debug] startup-resume-shot-video-scan', {
      totalProjectCount: projects.length,
      resumableProjectCount: resumableProjects.length,
      projectIds: resumableProjects.map((project) => project.id),
      resumableAutoFlowProjectCount: resumableAutoFlowProjects.length,
      autoFlowProjectIds: resumableAutoFlowProjects.map((project) => project.id),
    })

    resumableProjects.forEach((project, index) => {
      const delayMs = Math.min(index, 5) * 1200
      scheduledProjectIds.add(project.id)
      void scheduleStartupCloneAutoFlowRecovery(this, project, delayMs, 'startup_pending_storyboard_videos')
    })

    resumableAutoFlowProjects.forEach((project, index) => {
      if (scheduledProjectIds.has(project.id)) return
      const delayMs = Math.min(index + resumableProjects.length, 8) * 1200
      scheduledProjectIds.add(project.id)
      void scheduleStartupCloneAutoFlowRecovery(this, project, delayMs, 'startup_auto_flow_resume')
    })

    return {
      totalProjectCount: projects.length,
      resumableProjectCount: resumableProjects.length,
      projectIds: resumableProjects.map((project) => project.id),
      resumableAutoFlowProjectCount: resumableAutoFlowProjects.length,
      autoFlowProjectIds: resumableAutoFlowProjects.map((project) => project.id),
    }
  },

  async updateShotEnhanced(input: {
    cloneProjectId: string
    shotId: string
    replaceMode?: ShotSpec['replaceMode']
    uploadedAssetPath?: string
    uploadedImagePath?: string
    aiPrompt?: string
    negativePrompt?: string
    locked?: boolean
    qualityMode?: CloneQualityMode
    productType?: CloneProductType
    cloneEligible?: boolean
    filterReason?: string
    cloneClass?: ShotSpec['cloneClass']
    productMainImage?: string
    productDetailImages?: string[]
    productUsageImages?: string[]
    styleReferenceImages?: string[]
    forceAi?: boolean
    scriptText?: string
    scriptRole?: ShotSpec['scriptRole']
    narrationText?: string
    onScreenText?: string
    visualDescription?: string
    actionDescription?: string
    cameraDescription?: string
    productFocus?: string
    generationPrompt?: string
    scriptConfidence?: number
    analysisNotes?: string[]
    durationSec?: number
    cameraMovement?: string
    visual?: string
    subtitleSuggestion?: string
    materialNeed?: string
    promptHint?: string
    sceneDescription?: ShotSpec['sceneDescription']
    emotionDescription?: ShotSpec['emotionDescription']
    action?: string
    order?: number
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('澶嶅埢椤圭洰鎴栬摑鍥句笉瀛樺湪')
    const currentShot = item.blueprint.shots.find((shot) => shot.id === input.shotId)
    if (!currentShot) throw new Error('分镜不存在')
    item.blueprint = {
      ...item.blueprint,
      shots: item.blueprint.shots.map((s) =>
        s.id === input.shotId
          ? {
              ...s,
              replaceMode: input.replaceMode ?? s.replaceMode,
              uploadedAssetPath: input.uploadedAssetPath ?? s.uploadedAssetPath,
              uploadedImagePath: input.uploadedImagePath ?? s.uploadedImagePath,
              aiPrompt: input.aiPrompt ?? s.aiPrompt,
              negativePrompt: input.negativePrompt ?? s.negativePrompt,
              locked: typeof input.locked === 'boolean' ? input.locked : s.locked,
              cloneEligible: typeof input.cloneEligible === 'boolean' ? input.cloneEligible : s.cloneEligible,
              filterReason: typeof input.filterReason === 'string' ? input.filterReason : s.filterReason,
              cloneClass: input.cloneClass ?? s.cloneClass,
              qualityMode: input.qualityMode ? normalizeQualityMode(input.qualityMode) : s.qualityMode,
              productType: input.productType ? normalizeProductType(input.productType) : s.productType,
              productMainImage: input.productMainImage ?? s.productMainImage,
              productDetailImages: input.productDetailImages ?? s.productDetailImages,
              productUsageImages: input.productUsageImages ?? s.productUsageImages,
              styleReferenceImages: input.styleReferenceImages ?? s.styleReferenceImages,
              scriptText: input.scriptText ?? s.scriptText,
              scriptRole: input.scriptRole ?? s.scriptRole,
              narrationText: input.narrationText ?? s.narrationText,
              onScreenText: input.onScreenText ?? s.onScreenText,
              visualDescription: input.visualDescription ?? s.visualDescription,
              actionDescription: input.actionDescription ?? s.actionDescription,
              cameraDescription: input.cameraDescription ?? s.cameraDescription,
              cameraMovement: input.cameraMovement ?? s.cameraMovement,
              productFocus: input.productFocus ?? s.productFocus,
              generationPrompt: input.generationPrompt ?? s.generationPrompt,
              scriptConfidence: typeof input.scriptConfidence === 'number' ? input.scriptConfidence : s.scriptConfidence,
              analysisNotes: input.analysisNotes ?? s.analysisNotes,
              durationSec: typeof input.durationSec === 'number' ? Math.max(1, Number(input.durationSec)) : s.durationSec,
              visual: input.visual ?? s.visual,
              subtitleSuggestion: input.subtitleSuggestion ?? s.subtitleSuggestion,
              materialNeed: input.materialNeed ?? s.materialNeed,
              promptHint: input.promptHint ?? s.promptHint,
              sceneDescription: input.sceneDescription ?? s.sceneDescription,
              emotionDescription: input.emotionDescription ?? s.emotionDescription,
              action: input.action ?? s.action,
              productReferenceImagePaths:
                input.productMainImage || input.productDetailImages || input.productUsageImages || input.styleReferenceImages
                  ? [
                      input.productMainImage,
                      ...(input.productDetailImages ?? []),
                      ...(input.productUsageImages ?? []),
                      ...(input.styleReferenceImages ?? []),
                    ].filter(Boolean).map(String)
                  : s.productReferenceImagePaths,
              forceAi: typeof input.forceAi === 'boolean' ? input.forceAi : s.forceAi,
              qualityStatus: input.uploadedAssetPath ? 'passed' : input.uploadedImagePath ? 'unchecked' : s.qualityStatus,
              qualityReasons: input.uploadedAssetPath ? [] : s.qualityReasons,
              retryCount: input.uploadedAssetPath || input.uploadedImagePath ? 0 : s.retryCount,
              isMock: input.uploadedAssetPath ? false : s.isMock,
              status: (input.uploadedAssetPath || input.uploadedImagePath || s.generatedClipPath) ? 'ready' : s.status,
            }
          : s,
      ),
    }
    if (typeof input.order === 'number') {
      const targetOrder = Math.max(0, Math.min(item.blueprint.shots.length - 1, Math.floor(input.order)))
      const nextShots = [...item.blueprint.shots]
      const fromIndex = nextShots.findIndex((shot) => shot.id === input.shotId)
      const [moved] = nextShots.splice(fromIndex, 1)
      nextShots.splice(targetOrder, 0, moved)
      item.blueprint.shots = nextShots.map((shot, index) => ({ ...shot, index }))
    }
    if (item.baseBlueprint) {
      const updatedById = new Map(item.blueprint.shots.map((s) => [s.id, s]))
      item.baseBlueprint = {
        ...item.baseBlueprint,
        shots: item.baseBlueprint.shots.map((s) => (updatedById.has(s.id) ? { ...s, ...updatedById.get(s.id)! } : s)),
      }
    }
    if (item.executionBlueprint) {
      const updatedById = new Map(item.blueprint.shots.map((s) => [s.id, s]))
      item.executionBlueprint = {
        ...item.executionBlueprint,
        shots: item.executionBlueprint.shots.map((s) => (updatedById.has(s.id) ? { ...s, ...updatedById.get(s.id)! } : s)),
      }
    }
    if (typeof input.order === 'number') {
      const shotIds = item.blueprint.shots.map((shot) => shot.id)
      reorderProjectCollections(item, shotIds)
    }
    return await cloneRepo.upsertProject(item)
  },

  async generateShotClip(input: {
    cloneProjectId: string
    shotId: string
    forceRegenerate?: boolean
  }) {
    console.log('[clone-debug] generate-shot-clip:requested', {
      projectId: input.cloneProjectId,
      shotId: input.shotId,
      forceRegenerate: Boolean(input.forceRegenerate),
    })
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('澶嶅埢椤圭洰鎴栬摑鍥句笉瀛樺湪')
    let shot = item.blueprint.shots.find((x) => x.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    console.log('[clone-debug] generate-shot-clip:loaded-shot', {
      projectId: item.id,
      shotId: shot.id,
      realismRisk: shot.realismRisk,
      forceAi: Boolean(shot.forceAi),
      replaceMode: shot.replaceMode,
      gptFrameConfirmed: Boolean(shot.gptFrameConfirmed),
      generatedFirstFramePath: String(shot.generatedFirstFramePath || '').trim(),
      generatedLastFramePath: String(shot.generatedLastFramePath || '').trim(),
      gptFirstFramePath: String(shot.gptFirstFramePath || '').trim(),
      gptLastFramePath: String(shot.gptLastFramePath || '').trim(),
      uploadedImagePath: String(shot.uploadedImagePath || '').trim(),
      productReferenceImageCount: Array.isArray(shot.productReferenceImagePaths) ? shot.productReferenceImagePaths.length : 0,
    })
    clearInvalidVideoTaskMapping(item, shot, 'before-generate-shot-clip')
    assertShotEligibleForAi(shot)
    assertShotHasScriptPrompt(shot)
    let existingOutput = resolveShotVideoOutput(item, shot)
    if (input.forceRegenerate && (existingOutput.taskId || existingOutput.videoPath || existingOutput.localPath || shot.generatedClipPath)) {
      const replacementStartedAt = now()
      console.log('[clone-debug] generate-shot-clip:force-regenerate-clear-old-output', {
        projectId: item.id,
        shotId: shot.id,
        previousTaskId: existingOutput.taskId,
        previousVideoPath: existingOutput.videoPath,
        previousProvider: existingOutput.provider,
        previousModel: existingOutput.model,
      })
      syncSegmentVideoOutput(item, shot, {
        previousTaskIds: Array.from(
          new Set(
            [...(existingOutput.previousTaskIds ?? []), existingOutput.taskId].filter(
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
        submissionStartedAt: replacementStartedAt,
        submissionLockedUntil: replacementStartedAt + SHOT_VIDEO_SUBMISSION_LOCK_MS,
        sourceEvent: 'force_regenerate_reset',
        status: 'submitting',
        completedAt: undefined,
      })
      replaceProjectShot(item, shot.id, {
        generatedClipPath: undefined,
        generatedTaskId: undefined,
        generatedProvider: undefined,
        generatedModel: undefined,
        generatedSource: undefined,
        error: '',
        status: 'generating',
      })
      resetFinalComposeArtifacts(item, '分镜视频已更新，需基于最新分镜重新合成成片。')
      item.lastError = ''
      setProjectErrorContext(item, null)
      await cloneRepo.upsertProject(item)
      shot = item.blueprint.shots.find((x) => x.id === input.shotId) || {
        ...shot,
        generatedClipPath: undefined,
        generatedTaskId: undefined,
        generatedProvider: undefined,
        generatedModel: undefined,
        generatedSource: undefined,
        error: '',
        status: 'generating',
      }
      existingOutput = resolveShotVideoOutput(item, shot)
    }
    const matchedLocalAsset = input.forceRegenerate ? null : await matchLocalAssetsForShot(item, shot)
    if (matchedLocalAsset) {
      console.log('[clone-debug] generate-shot-clip:matched-local-asset', {
        projectId: item.id,
        shotId: shot.id,
        assetId: matchedLocalAsset.asset.id,
        filePath: matchedLocalAsset.asset.filePath,
        score: matchedLocalAsset.candidate.score,
      })
      const localQuality = await productionQualityCheckShot({
        shot: {
          ...shot,
          uploadedAssetPath: matchedLocalAsset.asset.filePath,
          generatedSource: 'local',
          generatedProvider: 'local',
          generatedModel: 'local-real-video',
          isMock: false,
        },
        filePath: matchedLocalAsset.asset.filePath,
        targetDurationSec: shot.durationSec,
      })
      await patchShotRuntimeState({
        project: item,
        shotId: shot.id,
        patch: {
          uploadedAssetPath: matchedLocalAsset.asset.filePath,
          generatedClipPath: undefined,
          generatedSource: 'local',
          selectedAssetId: matchedLocalAsset.asset.id,
          assetMatchScore: matchedLocalAsset.candidate.score,
          assetMatchLabel: '已命中真实素材',
          assetMatchReasons: matchedLocalAsset.candidate.reasons,
          assetMatchDetail: matchedLocalAsset.candidate.detail,
          replacementMode: 'local_video',
          qualityStatus: localQuality.qualityStatus,
          qualityScore: Math.max(localQuality.qualityScore, matchedLocalAsset.candidate.score),
          qualityReasons: localQuality.qualityReasons.length
            ? localQuality.qualityReasons
            : ['已复用本地真实视频素材', ...matchedLocalAsset.candidate.reasons],
          retrySuggestion: localQuality.retrySuggestion,
          generatedClipDurationSec: localQuality.generatedClipDurationSec,
          generatedClipWidth: localQuality.generatedClipWidth,
          generatedClipHeight: localQuality.generatedClipHeight,
          freezeRatio: localQuality.freezeRatio,
          blackFrameRatio: localQuality.blackFrameRatio,
          productVisibilityScore: localQuality.productVisibilityScore,
          canEnterRender: localQuality.canEnterRender,
          status: 'ready',
          error: '',
          isMock: false,
        },
      })
      patchQueueJobStatus(item, shot.id, 'done', Number(shot.retryCount ?? 0))
      return (await cloneRepo.getProject(input.cloneProjectId)) as CloneProject
    }
    if (shot.realismRisk === 'high' && !shot.forceAi) {
      console.log('[clone-debug] generate-shot-clip:blocked-realism-risk', {
        projectId: item.id,
        shotId: shot.id,
        realismRisk: shot.realismRisk,
        forceAi: Boolean(shot.forceAi),
      })
      patchQueueJobStatus(item, shot.id, 'skipped', Number(shot.retryCount ?? 0))
      throw new Error('[未提交视频模型请求] 当前分镜真实感风险高，默认建议上传真实视频素材，不自动 AI 生成。若需继续，请先开启“强制 AI 生成”。')
    }
    const inheritedProductRefs = resolveStoryboardProductRefs(item, shot)
    if (inheritedProductRefs.length && inheritedProductRefs.join('|') !== (shot.productReferenceImagePaths ?? []).map(String).join('|')) {
      shot = mergeProductRefsIntoShot(shot, inheritedProductRefs)
      replaceProjectShot(item, shot.id, {
        productMainImage: shot.productMainImage,
        productDetailImages: shot.productDetailImages,
        productReferenceImagePaths: shot.productReferenceImagePaths,
      })
    }
    if (!hasProductLock(shot, inheritedProductRefs)) {
      console.log('[clone-debug] generate-shot-clip:blocked-missing-product-lock', {
        projectId: item.id,
        shotId: shot.id,
        productReferenceImageCount: inheritedProductRefs.length,
      })
      throw new Error('[未提交视频模型请求] 请先上传产品参考图或填写产品锁定信息')
    }
    const activeShot = shot
    existingOutput = resolveShotVideoOutput(item, activeShot)
    const currentSubmissionFingerprint = computeShotVideoSubmissionFingerprint({
      shot: activeShot,
      firstFramePath: String(
        activeShot.uploadedImagePath && activeShot.replaceMode === 'upload_image_to_video'
          ? activeShot.uploadedImagePath
          : activeShot.gptFrameConfirmed && activeShot.gptFirstFramePath
            ? activeShot.gptFirstFramePath
            : activeShot.generatedFirstFramePath || activeShot.uploadedImagePath || '',
      ).trim(),
      lastFramePath: String(
        activeShot.uploadedImagePath && activeShot.replaceMode === 'upload_image_to_video'
          ? activeShot.uploadedImagePath
          : activeShot.gptFrameConfirmed && activeShot.gptLastFramePath
            ? activeShot.gptLastFramePath
            : activeShot.generatedLastFramePath || '',
      ).trim(),
      provider: 'apifox_hub',
      model: videoProviderModel(await cloneRepo.getCredentials()),
      requestCapability: 'video_image_to_video',
    })
    if (!input.forceRegenerate && isShotVideoSubmissionLocked(existingOutput, currentSubmissionFingerprint)) {
      console.log('[clone-debug] generate-shot-clip:submission-locked', {
        projectId: item.id,
        shotId: shot.id,
        forceRegenerate: Boolean(input.forceRegenerate),
        submissionLockedUntil: existingOutput.submissionLockedUntil,
      })
      const next = (await refreshGenerationQueueRuntime(input.cloneProjectId)) || item
      return {
        ...next,
        executionMode: 'background_dispatched' as const,
      }
    }
    if (existingOutput.taskId && !input.forceRegenerate) {
      console.log('[clone-debug] generate-shot-clip:reuse-existing-task', {
        projectId: item.id,
        shotId: shot.id,
        taskId: existingOutput.taskId,
        provider: existingOutput.provider,
        model: existingOutput.model,
        status: existingOutput.status,
        error: existingOutput.error,
      })
      if (isDownloadReadyShotStatus(existingOutput.status) && String(existingOutput.videoUrl || '').trim()) {
        const downloaded = await runVideoTaskPoolJob({
          pool: 'download',
          project: item,
          shotId: activeShot.id,
          taskId: resolveEffectiveVideoTaskId(existingOutput.taskId, activeShot.generatedTaskId) || undefined,
          worker: () => downloadCompletedSegmentTask({ project: item, shot: activeShot }),
        })
        const next = (await refreshGenerationQueueRuntime(input.cloneProjectId)) || downloaded.project
        return {
          ...next,
          executionMode: 'background_dispatched' as const,
        }
      }
      const polled = await runVideoTaskPoolJob({
        pool: 'poll',
        project: item,
        shotId: activeShot.id,
        taskId: resolveEffectiveVideoTaskId(existingOutput.taskId, activeShot.generatedTaskId) || undefined,
        worker: () => pollExistingSegmentTask({ project: item, shot: activeShot, waitMs: 0, allowFailed: true, skipDownload: true }),
      })
      const next = (await refreshGenerationQueueRuntime(input.cloneProjectId)) || polled.project
      return {
        ...next,
        executionMode: 'background_dispatched' as const,
      }
    }
    if (input.forceRegenerate) {
      item.lastError = ''
      setProjectErrorContext(item, null)
    }
    patchQueueJobStatus(item, shot.id, 'running', Number(shot.retryCount ?? 0))
    const nextRoundPromptDirectives = await resolveNextRoundPromptDirectives({
      project: item,
      shotId: shot.id,
    })
    await patchShotRuntimeState({
      project: item,
      shotId: shot.id,
      patch: {
        status: 'generating',
        error: '',
        qualityStatus: 'unchecked',
        qualityScore: undefined,
        qualityReasons: [],
        generatedClipPath: undefined,
        generatedSource: undefined,
        generatedProvider: undefined,
        generatedModel: undefined,
        generatedTaskId: input.forceRegenerate ? undefined : sanitizeVideoTaskId(shot.generatedTaskId),
        isMock: false,
        nextRoundPromptDirectives,
      },
    })
    const shotDir = join(getAppPaths().dataDir, 'viral-clone', item.id, 'shots', shot.id)
    await mkdir(shotDir, { recursive: true })
    let out = join(shotDir, 'generated_clip.mp4')
    let generatedProvider = ''
    let generatedModel = ''
    let generatedTaskId = ''
    let quality: Awaited<ReturnType<typeof qualityCheckShot>> | null = null
    const mode = normalizeQualityMode(shot.qualityMode)
    const maxAttempts = mode === 'high' ? 3 : 1
    const productType = normalizeProductType(shot.productType)
    const productAnalysisText = buildPromptProductDescriptionText(item, productType)
    const compiled = promptConsistencyService.compileAndPersist({
      projectId: item.id,
      shot,
      projectShotCount: item.blueprint.shots.length,
      productReferenceImagePaths: shot.productReferenceImagePaths,
      productDescription: productAnalysisText,
      modelIdentity: toPromptModelIdentity(selectedIdentityPack(item)),
    })
    console.log('[clone-debug] generate-shot-clip:product-snapshot', {
      projectId: item.id,
      shotId: shot.id,
      boundProductSnapshot: item.boundProductSnapshot || item.baseBlueprint?.consistencyAssets?.boundProductSnapshot || item.blueprint?.consistencyAssets?.boundProductSnapshot,
      productDescription: productAnalysisText,
    })
    try {
      const creds = await cloneRepo.getCredentials()
      const chain = videoProviderChain(creds) as any
      console.log('[clone-debug] generate-shot-clip:provider-chain', {
        projectId: item.id,
        shotId: shot.id,
        providerChain: chain,
        videoProviderPrimary: creds.videoProviderPrimary,
        videoModelPrimary: creds.videoModelPrimary,
      })
      let lastQualityReasons: string[] = []
      let lastFailure: Error | null = null
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const promptHash = computePromptHash({
          shot,
          productRefs: shot.productReferenceImagePaths ?? [],
          productDescription: productAnalysisText,
          model: String(
            videoProviderChain(creds)[0] === 'kling'
              ? creds.videoModelFallback
              : videoProviderChain(creds)[0] === 'grsai'
                ? creds.grsaiVideoModel
                : creds.videoModelPrimary,
          ),
          qualityMode: mode,
        })
        const strengthenedShot: ShotSpec = {
          ...shot,
          retryCount: attempt,
          productIdentityText: productAnalysisText,
          aiPrompt: buildStructuredShotPrompt({
            shot,
            productType: shot.productType,
            productPoints: [
              shot.generationPrompt,
              shot.scriptText,
              shot.visualDescription,
              shot.actionDescription,
              shot.cameraDescription,
              shot.aiPrompt,
              shot.materialNeed,
            ].filter(Boolean).join('\n'),
            productAnalysisText,
            retryAttempt: attempt,
          }),
          negativePrompt: shot.negativePrompt || defaultQualityNegativePrompt(),
          compiledPrompt: buildEffectiveVideoCompiledPrompt({
            shot,
            project: item,
            productType: normalizeProductType(shot.productType),
            productIdentityText: productAnalysisText,
          }),
          compiledNegativePrompt: compiled.finalNegativePrompt,
          promptCompilerVersion: compiled.compilerVersion,
          consistencyMode: compiled.strictConsistencyMode ? 'strict' : 'standard',
        }
        const first =
          shot.uploadedImagePath && shot.replaceMode === 'upload_image_to_video'
            ? shot.uploadedImagePath
            : shot.gptFrameConfirmed && shot.gptFirstFramePath
              ? shot.gptFirstFramePath
              : shot.generatedFirstFramePath
        const last =
          mode === 'fast'
            ? first
            : shot.uploadedImagePath && shot.replaceMode === 'upload_image_to_video'
              ? shot.uploadedImagePath
              : shot.gptFrameConfirmed && shot.gptLastFramePath
                ? shot.gptLastFramePath
                : shot.generatedLastFramePath || (mode === 'high' ? first : '')
        console.log('[clone-debug] generate-shot-clip:attempt-input', {
          projectId: item.id,
          shotId: shot.id,
          attempt,
          mode,
          firstFramePath: first,
          lastFramePath: last,
        })
        if (!first) throw new Error('[未提交视频模型请求] 缺少首帧，请先生成首帧或上传图片')
        if (mode === 'high' && !last) throw new Error('[未提交视频模型请求] 高质量模式缺少尾帧，请先生成首尾帧')
        const primaryVideoProvider = videoProviderChain(creds)[0]
        if (mode === 'high' && !last && primaryVideoProvider !== 'apifox_hub') throw new Error('[鏈彁浜よ棰戞ā鍨嬭姹俔 楂樿川閲忔ā寮忕己灏戝熬甯э紝璇峰厛鐢熸垚棣栧熬甯?')
        if (primaryVideoProvider === 'apifox_hub') {
          console.log('[clone-debug] generate-shot-clip:delegate-apifox-hub', {
            projectId: item.id,
            shotId: shot.id,
            attempt,
            mode,
            usedFirstFrameAsLastFrame: mode === 'high' && !last,
          })
          const latest = (await cloneRepo.getProject(input.cloneProjectId)) || item
          ensureCloneFlowState(latest)
          const latestShotBase = projectBlueprintShots(latest).find((x) => x.id === input.shotId) || strengthenedShot
          // 尾帧：支持尾帧的模型用首帧放大做推近；不支持只传首帧（见 shotClosingFrame.ts）
          const closing = await applyShotClosingFrame({
            project: latest,
            shot: latestShotBase,
            firstFramePath: first,
            candidateLastFramePath: last,
            credentials: creds,
          })
          const latestShot = closing.shot
          const submitted = await runVideoTaskPoolJob({
            pool: 'submit',
            project: latest,
            shotId: latestShot.id,
              worker: () => ensureAi666SegmentVideoTask({
                project: latest,
                shot: latestShot,
                firstFramePath: first,
                lastFramePath: closing.decision.lastFramePath,
                mode,
                forceRegenerate: Boolean(input.forceRegenerate),
              }),
          })
          scheduleRemoteStoryboardVideoReconcile(input.cloneProjectId)
          const next = (await refreshGenerationQueueRuntime(input.cloneProjectId)) || submitted
          return {
            ...next,
            executionMode: 'background_dispatched' as const,
          }
        }
        const cloudClipHash = computeCloudClipHash({
          promptHash,
          firstFrame: first,
          lastFrame: last || first,
          model: String(
            videoProviderChain(creds)[0] === 'kling'
              ? creds.videoModelFallback
              : videoProviderChain(creds)[0] === 'grsai'
                ? creds.grsaiVideoModel
                : creds.videoModelPrimary,
          ),
          duration: Number(shot.durationSec || 0),
          aspectRatio: shot.prompt?.aspectRatio || '9:16',
          resolution: '720p',
        })
        const cachedClip = input.forceRegenerate ? null : getCachedCloudClipResult(item, cloudClipHash)
        if (cachedClip?.filePath) {
          out = cachedClip.filePath
          generatedProvider = cachedClip.provider
          generatedModel = cachedClip.model
          generatedTaskId = `cache_${cloudClipHash.slice(0, 8)}`
          quality = await qualityCheckShot({
            shot: {
              ...strengthenedShot,
              generatedSource: 'cloud',
              generatedProvider,
              generatedModel,
              generatedTaskId,
              isMock: false,
            },
            filePath: out,
            firstFramePath: first,
            source: 'cloud',
          })
          if (quality.passed) break
        }
        const generated = await generateShotVideoByProviderChain({
          project: item,
          shot: strengthenedShot,
          outDir: shotDir,
          startFramePath: first,
          endFramePath: last || first,
          consistencyMode: mode === 'high' ? 'hard' : consistencyRuntimeMode(shot, compiled.strictConsistencyMode),
          credentials: creds,
          chain,
          compiledPrompt: buildEffectiveVideoCompiledPrompt({
            shot: strengthenedShot,
            project: item,
            productType: normalizeProductType(strengthenedShot.productType),
          }),
          compiledNegativePrompt: compiled.finalNegativePrompt,
        })
        console.log('[clone-debug] generate-shot-clip:provider-generated', {
          projectId: item.id,
          shotId: shot.id,
          attempt,
          provider: generated.provider,
          model: generated.model,
          remoteTaskId: generated.remoteTaskId,
          outputFilePath: generated.outputFilePath,
        })
        out = generated.outputFilePath
        await assertCloudMotionVideo(out)
        const cloudQualityShot: ShotSpec = {
          ...strengthenedShot,
          generatedSource: 'cloud',
          generatedProvider: generated.provider,
          generatedModel: generated.model || generated.provider,
          generatedTaskId: generated.remoteTaskId || '',
          isMock: false,
        }
          quality = await qualityCheckShot({ shot: cloudQualityShot, filePath: out, firstFramePath: first, source: 'cloud' })
        setCachedPromptResult(item, {
          hash: promptHash,
          shotId: shot.id,
          positivePrompt: strengthenedShot.aiPrompt || '',
          negativePrompt: strengthenedShot.negativePrompt || '',
          model: generated.model || generated.provider,
          qualityMode: mode,
          createdAt: now(),
        })
        setCachedCloudClipResult(item, {
          hash: cloudClipHash,
          shotId: shot.id,
          filePath: out,
          provider: generated.provider,
          model: generated.model || generated.provider,
          createdAt: now(),
          promptHash,
        })
        if (mode !== 'high' || quality.passed) {
          generatedProvider = generated.provider
          generatedModel = generated.model || generated.provider
          generatedTaskId = generated.remoteTaskId || ''
          lastQualityReasons = quality.reasons
          break
        }
        lastQualityReasons = quality.reasons
        if (attempt >= maxAttempts - 1) {
          lastFailure = new Error('质检失败: ' + (lastQualityReasons.join('；') || '质量不足') + '。建议上传真实素材替换。')
          throw lastFailure
        }
      }
    } catch (e: any) {
      console.log('[clone-debug] generate-shot-clip:failed', {
        projectId: item.id,
        shotId: input.shotId,
        forceRegenerate: Boolean(input.forceRegenerate),
        message: String(e?.message ?? e ?? ''),
      })
      const creds = await cloneRepo.getCredentials()
      const hasKey = hasCloudVideoKey(creds)
      const latest = await cloneRepo.getProject(input.cloneProjectId)
      const preservedTaskId = String(
        (input.forceRegenerate ? '' : latest?.blueprint?.shots.find((x) => x.id === input.shotId)?.generatedTaskId) ||
          generatedTaskId ||
          '',
      ).trim()
      const reason = hasKey
        ? `${videoProviderLabel(creds)} 云端AI生成失败: ` + String(e?.message ?? e)
        : `未配置 ${videoProviderLabel(creds)} API Key，无法调用云端图生视频模型`
      if (latest) {
        await patchShotRuntimeState({
          project: latest,
          shotId: input.shotId,
          patch: {
            status: 'failed',
            error: reason,
            generatedClipPath: undefined,
            generatedSource: undefined,
            generatedProvider: undefined,
            generatedModel: undefined,
            generatedTaskId: preservedTaskId || undefined,
            isMock: false,
            qualityStatus: 'failed',
            qualityScore: quality?.score ?? 0,
            qualityReasons: quality?.reasons?.length ? quality.reasons : [reason],
            retryCount: maxAttempts - 1,
          },
        })
        syncSegmentVideoOutput(latest, shot, {
          source: 'generated',
          status: 'failed_terminal',
          error: reason,
          taskId: preservedTaskId || undefined,
          provider: videoProviderLabel(creds),
          model: videoProviderModel(creds),
        })
        latest.lastError = `[${videoProviderLabel(creds)} / ${videoProviderModel(creds)}] ${reason}`
        setProjectErrorContext(latest, {
          ...apifoxContextByCapability(creds, 'video_start_end_to_video'),
          action: 'generate_shot_clip',
          taskId: preservedTaskId || undefined,
          message: reason,
          responseSnippet: String(e?.message ?? e),
        })
        await cloneRepo.upsertProject(latest)
      }
      throw new Error(reason)
    }
    console.log('[clone-debug] generate-shot-clip:completed', {
      projectId: item.id,
      shotId: shot.id,
      generatedProvider,
      generatedModel,
      generatedTaskId,
      outputFilePath: out,
    })
    const generatedShotPatch: Partial<ShotSpec> = {
      generatedClipPath: out,
      status: 'done',
      sourceMode: 'ai',
      generatedProvider: generatedProvider || shot.generatedProvider,
      generatedModel: generatedModel || shot.generatedModel,
      generatedTaskId: sanitizeVideoTaskId(generatedTaskId) || sanitizeVideoTaskId(shot.generatedTaskId),
      generatedSource: 'cloud',
      isMock: false,
      qualityStatus: quality?.passed ? 'passed' : mode === 'high' ? 'failed' : 'warning',
      qualityScore: quality?.score,
      qualityReasons: quality?.reasons ?? [],
      retrySuggestion: quality?.reasons?.length ? (quality.passed ? '质量通过' : '建议优先替换真实视频素材或降低镜头复杂度') : undefined,
      retryCount: quality?.passed ? Math.max(0, Number(shot.retryCount || 0)) : maxAttempts - 1,
      generatedClipDurationSec: quality?.meta.durationSec,
      generatedClipWidth: quality?.meta.width,
      generatedClipHeight: quality?.meta.height,
      canEnterRender: Boolean(quality?.passed || mode !== 'high'),
      error: '',
      compiledPrompt: buildEffectiveVideoCompiledPrompt({
        shot,
        project: item,
        productType: normalizeProductType(shot.productType),
      }),
      compiledNegativePrompt: compiled.finalNegativePrompt,
      promptCompilerVersion: compiled.compilerVersion,
      consistencyMode: compiled.strictConsistencyMode ? 'strict' : 'standard',
    }
    replaceProjectShot(item, shot.id, generatedShotPatch)
    syncSegmentVideoOutput(item, shot, {
      source: 'generated',
      videoPath: out,
      localPath: out,
      taskId: generatedShotPatch.generatedTaskId,
      provider: generatedShotPatch.generatedProvider,
      model: generatedShotPatch.generatedModel,
      durationSec: quality?.meta.durationSec,
      remoteStatus: 'succeeded',
      status: 'done',
      error: undefined,
      completedAt: now(),
    })
    patchQueueJobStatus(item, shot.id, 'done', quality?.passed ? Number(shot.retryCount ?? 0) : maxAttempts - 1)
    const saved = await cloneRepo.upsertProject(item)
    return {
      ...saved,
      executionMode: 'blocking_completed' as const,
    }
  },

  async generateAiShots(input: {
    cloneProjectId: string
    shotIds: string[]
    videoPlanId?: string
    providerPolicy?: { chain?: AiProviderName[] }
    qualityProfile?: 'high'
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('澶嶅埢椤圭洰鎴栬摑鍥句笉瀛樺湪')
    let blueprint = item.blueprint
    if (input.videoPlanId && item.baseBlueprint?.videoPlans?.length) {
      const plan = item.baseBlueprint.videoPlans.find((p) => p.id === input.videoPlanId)
      if (!plan) throw new Error('指定的视频方案不存在')
      const variantMap = new Map<string, ShotVariant>()
      const allVariants = item.baseBlueprint.variants ?? {}
      for (const row of plan.structure) {
        const hit = (allVariants[row.shotId] ?? []).find((v) => v.id === row.variantId)
        if (hit) variantMap.set(row.shotId, hit)
      }
        blueprint = {
          ...blueprint,
          shots: blueprint.shots.map((s) => {
            const v = variantMap.get(s.id)
            if (!v) return s
            const productInfo = String(s.materialNeed || s.productFocus || '').trim()
            return {
              ...s,
              scriptRole: v.scriptRole,
              scriptText: v.scriptText,
              visualDescription: v.visualDescription,
              actionDescription: v.actionDescription,
              cameraDescription: v.cameraDescription,
              productFocus: v.productDisplay,
              generationPrompt: v.generationPrompt,
              aiPrompt: buildVideoPlanShotPrompt({ shot: s, variant: v, productInfo }),
              negativePrompt: v.negativePrompt || s.negativePrompt,
              textOverlay: {
                ...s.textOverlay,
              content: v.textOverlay.content,
              position: v.textOverlay.position,
              fontSize:
                v.textOverlay.fontSize === 'small' ||
                v.textOverlay.fontSize === 'medium' ||
                v.textOverlay.fontSize === 'large' ||
                v.textOverlay.fontSize === 'extra_large'
                  ? v.textOverlay.fontSize
                  : s.textOverlay?.fontSize,
              style: v.textOverlay.style,
            },
          }
        }),
      }
      item.blueprint = blueprint
      if (item.baseBlueprint?.videoPlans) {
        item.baseBlueprint.videoPlans = item.baseBlueprint.videoPlans.map((p) =>
          p.id === plan.id ? { ...p, status: 'generating' } : p,
        )
      }
    }
    const creds = await cloneRepo.getCredentials()
    let product = await ensureProjectAssetBankProduct(item)
    const outDir = join(getAppPaths().tmpDir, 'clone-ai-shots', item.id)
    await mkdir(outDir, { recursive: true })

    const targetIds = new Set((input.shotIds ?? []).map((x) => String(x)))
    const targetShots = sortCloneShotsForBatch(blueprint.shots.filter((shot) => targetIds.has(shot.id)))
    for (const shot of targetShots) {
      const queueState = createCloneGenerationQueue(item)
      if (queueState.paused) {
        patchQueueJobStatus(item, shot.id, 'queued', Number(shot.retryCount ?? 0))
        continue
      }
      if (shot.qualityStatus === 'passed' && (shot.uploadedAssetPath || isCloudGeneratedShot(shot))) {
        patchQueueJobStatus(item, shot.id, 'skipped', Number(shot.retryCount ?? 0))
        continue
      }
      if (shot.realismRisk === 'high' && !shot.forceAi) {
        patchQueueJobStatus(item, shot.id, 'skipped', Number(shot.retryCount ?? 0))
        continue
      }
      if (Number(shot.retryCount ?? 0) >= (shot.qualityMode === 'high' ? 2 : shot.qualityMode === 'standard' ? 1 : 0)) {
        patchQueueJobStatus(item, shot.id, 'skipped', Number(shot.retryCount ?? 0))
        continue
      }
      if (!targetIds.has(shot.id)) continue
      const matchedLocalAsset = await matchLocalAssetsForShot(item, shot)
      if (matchedLocalAsset) {
        item.blueprint = {
          ...blueprint,
          shots: blueprint.shots.map((s) =>
            s.id === shot.id
              ? {
                  ...s,
                  uploadedAssetPath: matchedLocalAsset.asset.filePath,
                  generatedSource: 'local',
                  selectedAssetId: matchedLocalAsset.asset.id,
                  assetMatchScore: matchedLocalAsset.candidate.score,
                  assetMatchLabel: '已命中真实素材',
                  assetMatchReasons: matchedLocalAsset.candidate.reasons,
                  assetMatchDetail: matchedLocalAsset.candidate.detail,
                  replacementMode: 'local_video',
                  qualityStatus: 'passed',
                  qualityScore: Math.max(80, matchedLocalAsset.candidate.score),
                  qualityReasons: ['已复用本地真实视频素材', ...matchedLocalAsset.candidate.reasons],
                  canEnterRender: true,
                  status: 'ready',
                  error: '',
                }
              : s,
          ),
        }
        patchQueueJobStatus(item, shot.id, 'done', Number(shot.retryCount ?? 0))
        continue
      }
      enqueueCloneShotJob({
        project: item,
        shot,
        retryCount: Number(shot.retryCount ?? 0),
        priority:
          (shot.realismRisk === 'low' ? 0 : shot.realismRisk === 'medium' ? 10 : 20) +
          Math.round(Number(shot.durationSec || 0) * 10) +
          (100 - Math.round(Number(shot.assetMatchScore || 0))),
      })
      try {
        const next = await ensureShotVideoState(item.id, shot.id, 'submit_if_needed')
        item.blueprint = next.blueprint
        item.generationQueue = next.generationQueue
      } catch (e: any) {
        patchQueueJobStatus(item, shot.id, 'failed', Number(shot.retryCount ?? 0) + 1)
        item.lastError = String(e?.message ?? e)
      }
    }
    if (input.videoPlanId && item.baseBlueprint?.videoPlans) {
      item.baseBlueprint.videoPlans = item.baseBlueprint.videoPlans.map((p) =>
        p.id === input.videoPlanId ? { ...p, status: 'done' } : p,
      )
      item.blueprint = item.blueprint
        ? {
            ...item.blueprint,
            videoPlans: item.baseBlueprint.videoPlans,
          }
        : item.baseBlueprint
    }
    await cloneRepo.upsertProject(item)
    item.productId = product.id
    item.status = 'materials_ready'
    return await cloneRepo.upsertProject(item)
  },

  async generateShotVideos(input: {
    cloneProjectId: string
    sessionId?: string
    shotIds: string[]
    consistencyMode?: ConsistencyMode
    providerPolicy?: { chain?: AiProviderName[] }
  }) {
    let item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('澶嶅埢椤圭洰鎴栬摑鍥句笉瀛樺湪')
    let blueprint = item.blueprint
    const creds = await cloneRepo.getCredentials()
    let product = await ensureProjectAssetBankProduct(item)
    const outDir = join(getAppPaths().tmpDir, 'clone-shot-videos', item.id)
    await mkdir(outDir, { recursive: true })
    const chain = videoProviderChain(creds) as any
    const targetIds = new Set((input.shotIds ?? []).map((x) => String(x)))
    for (const shot of blueprint.shots) {
      if (!targetIds.has(shot.id)) continue
      assertShotEligibleForAi(shot)
      if (!hasProductLock(shot, shot.productReferenceImagePaths)) throw new Error('分镜 #' + (shot.index + 1) + ' 缺少产品参考图或产品锁定信息')
      const existing = resolveShotVideoOutput(item, shot)
      if (await canReuseShotVideo(existing)) {
        const reusedPath = String(existing.videoPath || existing.localPath || '').trim()
        if (reusedPath) {
          blueprint = {
            ...blueprint,
            shots: blueprint.shots.map((s) =>
              s.id === shot.id
                ? {
                    ...s,
                    generatedClipPath: reusedPath,
                    generatedSource: 'cloud',
                    generatedProvider: existing.provider || s.generatedProvider,
                    generatedModel: existing.model || s.generatedModel,
                    generatedTaskId: resolveEffectiveVideoTaskId(existing.taskId, s.generatedTaskId) || undefined,
                    status: 'done',
                    error: '',
                  }
                : s,
            ),
          }
          syncSegmentVideoOutput(item, shot, {
            status: 'done',
            taskId: resolveEffectiveVideoTaskId(existing.taskId, shot.generatedTaskId) || undefined,
            provider: existing.provider,
            model: existing.model,
            endpointStyle: existing.endpointStyle,
            requestCapability: existing.requestCapability,
            remoteStatus: existing.remoteStatus === 'created' ? 'succeeded' : existing.remoteStatus || 'succeeded',
            remoteRaw: existing.remoteRaw,
            videoUrl: existing.videoUrl || reusedPath,
            localPath: reusedPath,
            videoPath: reusedPath,
            error: undefined,
            completedAt: existing.completedAt || now(),
          })
          continue
        }
      }
      const reusableTaskId = resolveEffectiveVideoTaskId(existing.taskId, shot.generatedTaskId)
      if ((existing.status === 'done' || existing.status === 'remote_running' || isDownloadReadyShotStatus(existing.status)) && reusableTaskId) {
        const recovered = await recoverAi666TaskById({
          credentials: creds,
          taskId: reusableTaskId,
          outDir,
          baseUrl: existing.baseUrl,
          endpointStyle: existing.endpointStyle,
          model: existing.model,
        })
        if (recovered.synced && recovered.outputPath) {
          const saved = await saveSegmentDone({
            project: item,
            shot,
            taskId: reusableTaskId,
            provider: existing.provider || 'apifox_hub',
            model: existing.model || videoProviderModel(creds),
            endpointStyle: existing.endpointStyle || resolveApifoxHubCredentials(creds, 'video')?.videoEndpointStyle,
            baseUrl: existing.baseUrl || resolveApifoxHubCredentials(creds, 'video')?.baseUrl,
            requestCapability: existing.requestCapability || 'video_start_end_to_video',
            videoUrl: recovered.task.outputUrls[0],
            localPath: recovered.outputPath,
            remoteStatus: recovered.task.status,
            remoteRaw: recovered.task.raw,
          })
          item = saved
          blueprint = item.blueprint as CloneBlueprint
          product = await ensureProjectAssetBankProduct(item)
          continue
        }
        if (recovered.task.status === 'failed') {
          syncSegmentVideoOutput(item, shot, {
            status: 'failed_terminal',
            taskId: existing.taskId,
            provider: existing.provider,
            model: existing.model,
            endpointStyle: existing.endpointStyle,
            requestCapability: existing.requestCapability,
            remoteStatus: recovered.task.status,
            remoteRaw: recovered.task.raw,
            error: recovered.task.errorMessage || '云端任务失败',
            lastPollAt: now(),
          })
          item = await cloneRepo.upsertProject(item)
          blueprint = item.blueprint as CloneBlueprint
          continue
        }
      }
      if (existing.status !== 'idle' && existing.status !== 'failed_terminal' && existing.status !== 'failed_retryable') {
        continue
      }
      const startPath = shot.keyframes?.startFrame?.filePath
      const endPath = shot.keyframes?.endFrame?.filePath
      if (!startPath || !endPath) throw new Error('分镜 ' + (shot.index + 1) + ' 缺少首尾帧，无法生成视频')
      try {
        let activeShot = shot
        const normalizedAiPrompt = normalizeLegacyShotPromptForPersistence(activeShot)
        if (normalizedAiPrompt && normalizedAiPrompt !== String(activeShot.aiPrompt || '').trim()) {
          replaceProjectShot(item, activeShot.id, { aiPrompt: normalizedAiPrompt })
          item = await cloneRepo.upsertProject(item)
          blueprint = item.blueprint as CloneBlueprint
          const refreshedShot = blueprint.shots.find((s) => s.id === activeShot.id)
          if (refreshedShot) activeShot = refreshedShot
        }
        const current = resolveShotVideoOutput(item, activeShot)
        let generated = null as Awaited<ReturnType<typeof generateShotVideoByProviderChain>> | null
        const currentVideoTaskId = resolveEffectiveVideoTaskId(current.taskId, activeShot.generatedTaskId)
        if (currentVideoTaskId) {
          const recovered = await recoverAi666TaskById({
            credentials: creds,
            taskId: currentVideoTaskId,
            outDir,
            baseUrl: current.baseUrl,
            endpointStyle: current.endpointStyle,
            model: current.model,
          })
          if (recovered.synced && recovered.outputPath) {
            const saved = await saveSegmentDone({
              project: item,
              shot: activeShot,
              taskId: currentVideoTaskId,
              provider: current.provider || 'apifox_hub',
              model: current.model || videoProviderModel(creds),
              endpointStyle: current.endpointStyle || resolveApifoxHubCredentials(creds, 'video')?.videoEndpointStyle,
              baseUrl: current.baseUrl || resolveApifoxHubCredentials(creds, 'video')?.baseUrl,
              requestCapability: current.requestCapability || 'video_start_end_to_video',
              videoUrl: recovered.task.outputUrls[0],
              localPath: recovered.outputPath,
              remoteStatus: recovered.task.status,
              remoteRaw: recovered.task.raw,
            })
            item = saved
            product = await ensureProjectAssetBankProduct(item)
            continue
          }
        }
        generated = await generateShotVideoByProviderChain({
          project: item,
          shot: activeShot,
          outDir,
          startFramePath: startPath,
          endFramePath: endPath,
          consistencyMode: input.consistencyMode ?? activeShot.keyframes?.consistencyMode ?? 'soft',
          credentials: creds,
          chain,
        })
        const segment = segmentKeyByPurpose(activeShot.purpose)
        const appended = await upsertAssetToProduct({ product, segment, filePath: generated.outputFilePath })
        product = appended.product
        const taskId = String(generated.remoteTaskId || current.taskId || activeShot.generatedTaskId || '').trim()
        blueprint = {
          ...blueprint,
          shots: blueprint.shots.map((s) =>
            s.id === activeShot.id ? { ...s, sourceMode: 'ai', aiEnabled: true, aiGeneratedAssetId: appended.asset.id } : s,
          ),
        }
        item.aiTasks = item.aiTasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                provider: generated.provider,
                remoteTaskId: generated.remoteTaskId,
                outputFilePath: generated.outputFilePath,
                status: 'done',
                updatedAt: now(),
              }
            : t,
        )
      } catch (e: any) {
        const reason = String(e?.message ?? e)
        const current = resolveShotVideoOutput(item, shot)
        syncSegmentVideoOutput(item, shot, {
          status: current.taskId ? 'failed_retryable' : 'failed_terminal',
          taskId: current.taskId,
          provider: current.provider,
          model: current.model,
          endpointStyle: current.endpointStyle,
          requestCapability: current.requestCapability || 'video_start_end_to_video',
          remoteStatus: current.remoteStatus,
          remoteRaw: current.remoteRaw,
          error: reason,
          lastPollAt: now(),
        })
        item.lastError = reason
        setProjectErrorContext(item, {
          ...apifoxContextByCapability(creds, 'video_start_end_to_video'),
          action: 'generate_shot_clip',
          taskId: current.taskId,
          message: reason,
          responseSnippet: reason,
        })
        item = await cloneRepo.upsertProject(item)
      }
    }
    item.blueprint = blueprint
    item.productId = product.id
    item.status = 'materials_ready'
    return await cloneRepo.upsertProject(item)
  },
}
