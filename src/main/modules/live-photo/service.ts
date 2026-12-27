import { copyFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { runFfmpeg } from '../ffmpeg/runner'
import { cloneRepo } from '../clone/repo'
import { withSpendOwner } from '../clone/spendLog'
import { bindMember, rememberJobMember, withJobMember } from '../../lib/teamMember'
import { askOnce, isBadKey, isMaybePaid, OPEN_TASK_MS, resultLinkDead } from '../clone/paidTask'
import { openTaskAt } from '../clone/paidResume'
import { styleReferenceService } from '../style-reference/service'
import { analyzeProductStructureWithGrs } from '../clone/aiScriptAnalyzer'
import { generateGptShotFrameImage } from '../clone/gptImage'
import { generateShotVideoByProviderChain } from '../clone/providers'
import { canUsePasteReplace, defaultProductPlacement, normalizeProductPlacement, readImageSize } from './pasteReplace'
import { CATALOG_VIDEO_PROVIDER, listAvailableCatalogVideoModels, queryCatalogVideoTask } from '../clone/catalogVideo'
import { queryGrsTask } from '../clone/grsai'
import { queryAsyncTask } from '../clone/unifiedVideo'
import { createBatchSubtitleJob, runBatchSubtitleJob } from '../web-platform/batchSubtitle'
import { webPlatformRepo } from '../web-platform/repo'
import { productImageMaterialsService } from '../product-image-materials/service'
import { livePhotoRepo } from './repo'
import { livePhotoPromptVersionService } from './promptVersions'
import { normalizeLivePhotoScenePaths } from './sceneInput'
import { normalizeLivePhotoReplacementRegion } from './replacementRegion'
import { toWorkingBox } from './workingScene'
import { ensureShotScene } from './shotGroup'
import { hitSibling, nextHitLook, prepareHitStill } from './hitVideo'
import { HIT_CAPTIONS, HIT_CLIP_SEC, HIT_MAX_COUNT, HIT_SHOT_KEYS, HIT_VIDEO_MODEL_ID } from '../../../shared/hitVideo'
import { livePhotoNeedsYou } from '../../../shared/needsYou'
import { cleanSizeMm } from '../../../shared/productSize'
import { productsRepo } from '../products/repo'
import { LIVE_PHOTO_SHOT_KEYS, resolveShotGroupKind, type LivePhotoShotKey } from '../../../shared/livePhotoShots'
import { livePhotoBatchEnd } from '../../../shared/livePhotoBatch'
import { LIVE_PHOTO_DEFAULT_RETRY_LIMIT, resolveLivePhotoImageRetryFailure, resolveLivePhotoRetryLimit, resolveLivePhotoStage, resolveLivePhotoStageRetryCount } from './retryPolicy'
import type { CreateHitLivePhotosInput, CreateCloneShotLivePhotosInput, CreateReferenceLivePhotoInput, ExportLivePhotoItemsInput, ExportLivePhotoItemsResult, LivePhotoItem, LivePhotoMotionTemplate, LivePhotoProductSnapshot, LivePhotoGenerationAttempt, LivePhotoQualityReport, RetryLivePhotoItemInput } from './types'
import type { BatchSubtitleTitleRenderMode } from '../../../shared/web-api/types'
import { now, buildRemotePendingError, normalizeRemotePendingTimeoutReason, normalizeLivePhotoFailureReasonSafe, extractTaskIdFromText, normalizeLivePhotoFailureReason } from './failureReasons'
import { livePhotoRoot, livePhotoDeps, ensureDir, buildLivePhotoLog, appendLivePhotoLogs, buildLivePhotoModelCallLog, locateLivePhotoReplacementRegion, livePhotoImageEndpoint, LivePhotoServiceDependencies, reviewReferenceReplacementStillStrict, reviewReferenceReplacementStillVisual } from './locateCache'
import { reviewLivePhotoReplacementPlacement } from './locateCache'
import { isTransientDownloadFailure, ensureAutoFlowStatus, patchWorkflow, safeName, renderPosterFromVideo, patchAutoFlowStatus, withTimeout, buildReferencePromptPreview, buildDefaultWorkflow, buildDefaultAutoFlowStatus, hydrateLivePhotoArtifactPaths, backfillMissingPosterArtifact, toLivePhotoItemSummary, exportRoot, getLivePhotoExportSourcePath, safeExportName, getLivePhotoSubtitleTargetPath, getLivePhotoSubtitleOverlay } from './artifactPaths'
import { inferLivePhotoReplacementStrategy, validateGeneratedStillWithPipeline } from './validation'
import { buildLivePhotoRetryGuidance, finalizeGeneratedLivePhotoReplacement } from './replacementPrompts'
import { buildReferenceReplacementNegativePrompt } from './replacementPrompts'
import { resolveLivePhotoReferenceImagePath, resolveLivePhotoVideoModel, buildVideoRequestPreview, ensureLivePhotoStrictImageEditProvider, buildReferenceReplacementImagePromptPreview, syncLivePhotoPromptVersionToPendingItems, resolveLivePhotoImagePreview, resolveLivePhotoVideoPreview, ensureVideoCoverImage } from './previews'
import { pollLivePhotoVideoTask, runPasteReplacement, pollReferenceReplacementStillTask, submitReferenceReplacementStillTask, LIVE_PHOTO_REFERENCE_STILL_TIMEOUT_MS, buildProductSnapshot, resolveLivePhotoVideoChoice, pickCatalogVideoModelSafe } from './videoPrompts'
import { livePhotoAutoFlowQueue, livePhotoVideoQueue, scheduleLivePhotoTimer, drainLivePhotoAutoFlowForTests, clearLivePhotoPendingTimers } from './autoFlowQueue'
import { ExternalReferenceImagePreparationState } from './videoPrompts'
import { submitLivePhotoVideoTask } from './stillTasks'
import { queueFinishedVideoCheck, waitFinishedVideoChecksForTest } from './finishedVideoCheck'
import { materializeItem, classifyLivePhotoQualityFailures, restoreCompletedMaterializedItem, canResumeLivePhotoAutoFlow, resolveLivePhotoFailureStage, isLivePhotoImageValidationFailure, shouldForceTerminalLivePhotoFailure, resolveLivePhotoRemoteRetryDelayMs, pickCloneShotMedia, clearMaterializedArtifactsForVideoRetry, clearMaterializedArtifactsForImageRetry, shouldUpgradeFailedItemToTerminal } from './retryMaterialize'
import { mayStartJob, onAutomationBack } from '../../lib/teamGate'
export type { ExternalReferenceImagePreparationState } from './videoPrompts'
export { prepareReferenceImageForExternalWorkflow, resolvePasteStillCount } from './videoPrompts'
import { listProductRealPhotos } from './videoPrompts'
export { buildReferenceReplacementPrompt, buildLivePhotoCategorySpecificPromptRules, buildReferenceReplacementNegativePrompt, isFullSceneLivePhotoStill } from './replacementPrompts'
export { TransientDownloadError } from './artifactPaths'
export type { LivePhotoModelCall } from './locateCache'
export { reviewLivePhotoReplacementPlacement } from './locateCache'

const LIVE_PHOTO_SUBTITLE_USER_ID = 'desktop-live-photo'
async function getConfiguredLivePhotoRetryLimit() {
  const settings = await livePhotoRepo.getSettings()
  const value = Number(settings.retryLimit)
  return Number.isFinite(value) ? Math.max(0, Math.min(20, Math.floor(value))) : LIVE_PHOTO_DEFAULT_RETRY_LIMIT
}
const LIVE_PHOTO_AUTO_FLOW_REQUEUE_COOLDOWN_MS = 8_000
const LIVE_PHOTO_REFERENCE_PACKAGING_TIMEOUT_MS = 90 * 1000
type LivePhotoLane = 'image' | 'video'
/** 在队里或正在跑的任务；rerun = 正在跑时用户又点了（例如刚停下就挑好图），跑完马上再排 */
type LivePhotoTicket = { lane: LivePhotoLane; started: boolean; rerun?: () => void }
const livePhotoAutoFlowScheduled = new Map<string, LivePhotoTicket>()
const livePhotoAutoFlowLastQueuedAt = new Map<string, number>()

class LivePhotoAutoFlowHandledError extends Error {
  terminal: boolean

  constructor(message: string, terminal: boolean) {
    super(message)
    this.name = 'LivePhotoAutoFlowHandledError'
    this.terminal = terminal
  }
}

async function finalizeReferenceItem(input: {
  item: LivePhotoItem
  product: LivePhotoProductSnapshot
  referenceImagePath: string
  motionTemplate: LivePhotoMotionTemplate
}) {
  const credentials = await cloneRepo.getCredentials()
  const stillOutputDir = join(livePhotoRoot(input.item.id), 'generated-still')
  const cropOutputDir = join(livePhotoRoot(input.item.id), 'generated-crops')
  if (input.item.replaceMode === 'hit') {
    // 爆款拍法：照商品图画首帧 → 比款式、量大小 → 通过了直接做视频，没通过停下来等人挑
    const currentStill = String(input.item.generatedStillPath || '').trim()
    if (!currentStill || !existsSync(currentStill)) {
      input.item = await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(input.item, [buildLivePhotoLog('[live-photo] stage image_generation started')]),
        workflow: patchWorkflow(input.item.workflow, 'image_generation', 'image_generation', 'running'),
        autoFlowStatus: patchAutoFlowStatus(input.item, 'image_generation', 'running'),
        updatedAt: now(),
      })
      const still = await prepareHitStill({ item: input.item, product: input.product, credentials })
      input.item = await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(still.item, [buildLivePhotoLog('[live-photo] 爆款拍法：首帧图定好了', 'success')]),
        generatedStillPath: still.stillPath,
        workflow: patchWorkflow(patchWorkflow(still.item.workflow, 'image_generation', 'image_generation', 'done'), 'video_generation', 'video_generation', 'running'),
        autoFlowStatus: patchAutoFlowStatus(still.item, 'video_generation', 'running'),
        updatedAt: now(),
      })
      if (input.item.shotGroup?.key === 'touch') {
        const closeUp = await hitSibling(input.item, 'puton')
        if (closeUp) await resumeWaitingShot(closeUp.id)
      }
    }
  }
  if (input.item.replaceMode === 'none') {
    // 不换图：参考图复制一份当首帧（不直接用原文件，重试清理时不会删到用户的图），直接进视频这步
    const currentStill = String(input.item.generatedStillPath || '').trim()
    if (!currentStill || !existsSync(currentStill)) {
      await ensureDir(stillOutputDir)
      const stillPath = join(stillOutputDir, `original${extname(input.referenceImagePath) || '.png'}`)
      await copyFile(input.referenceImagePath, stillPath)
      input.item = await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(input.item, [buildLivePhotoLog('[live-photo] 不换图：参考图直接作为首帧', 'success')]),
        generatedStillPath: stillPath,
        workflow: patchWorkflow(patchWorkflow(input.item.workflow, 'image_generation', 'image_generation', 'done'), 'video_generation', 'video_generation', 'running'),
        autoFlowStatus: patchAutoFlowStatus(input.item, 'video_generation', 'running'),
        updatedAt: now(),
      })
    } else if (String(input.item.workflow?.currentStep || '').trim() !== 'video_generation') {
      input.item = {
        ...input.item,
        workflow: patchWorkflow(input.item.workflow, 'video_generation', 'video_generation', 'running'),
      }
    }
  }
  const workflowCurrentStep = String(input.item.workflow?.currentStep || '').trim()
  const autoFlowCurrentStage = String(input.item.autoFlowStatus?.currentStage || '').trim()
  const hasPendingOrGeneratedVideo =
    Boolean(String(input.item.videoTaskId || '').trim()) ||
    Boolean(String(input.item.motionVideoPath || '').trim() && existsSync(String(input.item.motionVideoPath || '').trim()))
  const requestedVideoStageResume =
    workflowCurrentStep === 'video_generation' || autoFlowCurrentStage === 'video_generation'
  const shouldResumeFromVideoStage =
    (hasPendingOrGeneratedVideo || requestedVideoStageResume) &&
    Boolean(String(input.item.generatedStillPath || '').trim() && existsSync(String(input.item.generatedStillPath || '').trim()))

  if (shouldResumeFromVideoStage) {
    const imageDoneItem: LivePhotoItem = {
      ...input.item,
      productSnapshot: input.product,
      error: undefined,
      workflow: patchWorkflow(input.item.workflow, 'video_generation', 'video_generation', 'running'),
      autoFlowStatus: patchAutoFlowStatus(input.item, 'video_generation', 'running'),
      updatedAt: now(),
    }
    await livePhotoRepo.upsert({
      ...appendLivePhotoLogs(imageDoneItem, [
        buildLivePhotoLog('[live-photo] resuming from video_generation stage'),
      ]),
      updatedAt: now(),
    })

    let latestVideoItem = imageDoneItem
    let materialized: Awaited<ReturnType<typeof materializeItem>>
    if (String(imageDoneItem.videoTaskId || '').trim()) {
      const synced = await pollLivePhotoVideoTask({
        item: imageDoneItem,
        credentials,
        outputDir: join(livePhotoRoot(imageDoneItem.id), 'generated-video'),
      })
      if (!synced.synced || !synced.outputPath) {
        throw new Error(`[remote_pending] 视频任务已提交，正在等待远端结果。taskId=${imageDoneItem.videoTaskId}`)
      }
      latestVideoItem = {
        ...imageDoneItem,
        motionVideoPath: synced.outputPath,
        videoTaskId: undefined,
        videoTaskProvider: undefined,
        videoTaskModel: undefined,
        videoTaskBaseUrl: undefined,
        videoTaskEndpointStyle: undefined,
        logs: [
          ...(Array.isArray(imageDoneItem.logs) ? imageDoneItem.logs : []),
          buildLivePhotoLog(`[live-photo] video task synced: taskId=${imageDoneItem.videoTaskId}`, 'success'),
        ],
        updatedAt: now(),
      }
      materialized = await withTimeout(
        materializeItem({
          item: latestVideoItem,
          stillSourcePath: String(imageDoneItem.generatedStillPath || '').trim(),
          videoSourcePath: synced.outputPath,
          motionTemplate: input.motionTemplate,
          product: input.product,
        }),
        LIVE_PHOTO_REFERENCE_PACKAGING_TIMEOUT_MS,
        'Reference live photo packaging',
      )
    } else {
      const existingMotion = String(imageDoneItem.motionVideoPath || '').trim()
      let videoSourcePath = existingMotion && existsSync(existingMotion) ? existingMotion : undefined
      if (!videoSourcePath) {
        // 从视频这步重来（例如手动重试清掉了旧任务）：按任务选的模型正常提交一次。
        // 以前这里直接进打包，打包发现没视频就用旧的生成链现做——不看所选模型、失败还会换平台多次提交，
        // 而且套在打包超时里：超时判失败后后台仍在生成，最后视频做好了任务却停在「失败」。
        const submitted = await submitLivePhotoVideoTask({
          item: imageDoneItem,
          product: input.product,
          stillPath: String(imageDoneItem.generatedStillPath || '').trim(),
          template: input.motionTemplate,
        })
        if (submitted.mode === 'remote') {
          await livePhotoRepo.upsert({
            ...appendLivePhotoLogs(imageDoneItem, [
              buildLivePhotoLog(`[live-photo] video task submitted: provider=${submitted.provider} taskId=${submitted.taskId}`),
            ]),
            videoTaskId: submitted.taskId,
            videoTaskProvider: submitted.provider,
            videoTaskModel: submitted.model,
            videoTaskBaseUrl: submitted.baseUrl,
            videoTaskEndpointStyle: submitted.endpointStyle,
            workflow: patchWorkflow(imageDoneItem.workflow, 'video_generation', 'video_generation', 'running'),
            autoFlowStatus: patchAutoFlowStatus(imageDoneItem, 'video_generation', 'running'),
            updatedAt: now(),
          })
          throw new Error(buildRemotePendingError('video', submitted.taskId))
        }
        videoSourcePath = submitted.outputPath
      }
      materialized = await withTimeout(
        materializeItem({
          item: imageDoneItem,
          stillSourcePath: String(imageDoneItem.generatedStillPath || '').trim(),
          videoSourcePath,
          motionTemplate: input.motionTemplate,
          product: input.product,
        }),
        LIVE_PHOTO_REFERENCE_PACKAGING_TIMEOUT_MS,
        'Reference live photo packaging',
      )
    }

    return {
      ...appendLivePhotoLogs(latestVideoItem, [
        buildLivePhotoLog('[live-photo] video_generation completed and live photo package materialized', 'success'),
        buildLivePhotoLog('[live-photo] stage live_photo_packaging completed', 'success'),
      ]),
      ...(await withTimeout(
        Promise.resolve(materialized),
        1000,
        'Reference finalize materialize',
      )),
      productSnapshot: input.product,
      updatedAt: now(),
    }
  }

  const group = input.item.shotGroup
  if (group && !group.drawn && input.item.replaceMode !== 'hit') {
    // 一组镜头：排到自己时才画这个镜头的场景图，重启、重试都接着来
    const path = await ensureShotScene({ credentials, scenePath: group.scenePath, productType: input.product.type, dir: join(livePhotoRoot(`group-${group.id}`), 'shots'), key: group.key as LivePhotoShotKey })
    input.item = await livePhotoRepo.upsert({
      ...appendLivePhotoLogs(input.item, [buildLivePhotoLog(`[live-photo] 同一组的镜头图画好了：${group.key}`, 'success')]),
      referenceImagePath: path,
      shotGroup: { ...group, drawn: true },
      updatedAt: now(),
    })
    input.referenceImagePath = path
  }

  if (!input.item.replacementRegion || !input.item.sceneInteraction) {
    input.item = await livePhotoRepo.upsert({
      ...appendLivePhotoLogs(input.item, [buildLivePhotoLog('[live-photo] stage locate_product started')]),
      updatedAt: now(),
    })
  }
  const locatedScene = await locateLivePhotoReplacementRegion({
    item: input.item,
    product: input.product,
    scenePath: input.referenceImagePath,
  })
  const replacementRegion = locatedScene.region
  const sceneInteraction = locatedScene.sceneInteraction
  if (
    !input.item.replacementRegion ||
    input.item.replacementRegion.updatedAt !== replacementRegion.updatedAt ||
    !input.item.sceneInteraction ||
    input.item.sceneInteraction.updatedAt !== sceneInteraction.updatedAt
  ) {
    input.item = await livePhotoRepo.upsert({
      ...appendLivePhotoLogs(input.item, [
        buildLivePhotoLog(
          `[live-photo] replacement region ready: source=${replacementRegion.source} confidence=${replacementRegion.confidence ?? 1} revision=${replacementRegion.revision}`,
          'success',
        ),
        buildLivePhotoLog(
          `[live-photo] scene interaction ready: mode=${sceneInteraction.mode} confidence=${sceneInteraction.confidence}`,
          'success',
        ),
        ...(locatedScene.modelCall ? [buildLivePhotoModelCallLog(locatedScene.modelCall)] : []),
      ]),
      replacementRegion,
      sceneInteraction,
      updatedAt: now(),
    })
  }

  await livePhotoRepo.upsert({
    ...appendLivePhotoLogs(input.item, [
      buildLivePhotoLog('[live-photo] stage image_generation started'),
      buildLivePhotoLog(`[live-photo] image refs ready: reference=${input.referenceImagePath} productRefs=${input.product.imagePaths.length}`),
    ]),
    workflow: patchWorkflow(input.item.workflow, 'image_generation', 'image_generation', 'running'),
    autoFlowStatus: patchAutoFlowStatus(input.item, 'image_generation', 'running'),
    updatedAt: now(),
  })
  let generated: { stillPath: string; productReferenceImagePaths: string[] } | undefined
  let qualityReport: LivePhotoQualityReport | undefined
  let generationAttempts = [...(input.item.generationAttempts || [])]
  let cacheKey: string | undefined
  let cacheHit = false
  const autoFlowLogs = [] as ReturnType<typeof buildLivePhotoLog>[]
  const promptVersion = livePhotoPromptVersionService.getActive('image')
  const previewProvider = String(input.item.imagePromptPreview?.provider || '').trim()
  const previewModel = String(input.item.imagePromptPreview?.model || '').trim()
  const replacementStrategy = inferLivePhotoReplacementStrategy({ item: input.item, product: input.product })
  const replacementNegativePrompt = buildReferenceReplacementNegativePrompt({
    product: input.product,
    strategy: replacementStrategy,
    sceneInteraction: input.item.sceneInteraction,
  })
  const existingStill = String(input.item.generatedStillPath || '').trim()
  if (!generated && input.item.replaceMode === 'paste' && !(existingStill && existsSync(existingStill))) {
    generated = {
      stillPath: await runPasteReplacement({ item: input.item, product: input.product, referenceImagePath: input.referenceImagePath, credentials, nearFirst: !input.item.styleReference?.id }),
      productReferenceImagePaths: input.product.imagePaths,
    }
    input.item = (await livePhotoRepo.get(input.item.id)) || input.item
  }
  if (!generated && String(input.item.generatedStillPath || '').trim() && existsSync(String(input.item.generatedStillPath || '').trim())) {
    generated = {
      stillPath: String(input.item.generatedStillPath || '').trim(),
      productReferenceImagePaths: input.product.imagePaths,
    }
  } else if (!generated && String(input.item.imageTaskId || '').trim()) {
    const polled = await pollReferenceReplacementStillTask({
      item: input.item,
      outputDir: cropOutputDir,
    })
    if (!polled.synced || !polled.outputPath) {
      throw new Error(buildRemotePendingError('image', input.item.imageTaskId))
    }
    generated = {
      stillPath: polled.outputPath,
      productReferenceImagePaths: input.product.imagePaths,
    }
  } else if (!generated) {
    const submitted = await withTimeout(
      submitReferenceReplacementStillTask({
        item: input.item,
        product: input.product,
        referenceImagePath: input.referenceImagePath,
      }),
      LIVE_PHOTO_REFERENCE_STILL_TIMEOUT_MS,
      'Reference still generation',
    )
    const imageCallLog = buildLivePhotoModelCallLog({
      step: 'image_generation',
      provider: submitted.provider,
      model: submitted.model,
      endpoint: livePhotoImageEndpoint(submitted.provider),
      cached: false,
    })
    if (submitted.mode === 'remote') {
      await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(input.item, [
          imageCallLog,
          buildLivePhotoLog(`[live-photo] image task submitted: provider=${submitted.provider} taskId=${submitted.taskId}`),
        ]),
        imageTaskId: submitted.taskId,
        imageTaskProvider: submitted.provider,
        imageTaskModel: submitted.model,
        imageTaskBaseUrl: submitted.baseUrl,
        imageTaskEndpointStyle: submitted.endpointStyle,
        workflow: patchWorkflow(input.item.workflow, 'image_generation', 'image_generation', 'running'),
        autoFlowStatus: patchAutoFlowStatus(input.item, 'image_generation', 'running'),
        updatedAt: now(),
      })
      throw new Error(buildRemotePendingError('image', submitted.taskId))
    }
    input.item = await livePhotoRepo.upsert({ ...appendLivePhotoLogs(input.item, [imageCallLog]), updatedAt: now() })
    generated = {
      stillPath: submitted.stillPath,
      productReferenceImagePaths: submitted.productReferenceImagePaths,
    }
  }
  if (!generated) throw new Error('Reference still generation did not produce an output')
  if (!qualityReport) {
    generated = {
      ...generated,
      stillPath: await finalizeGeneratedLivePhotoReplacement({
        item: input.item,
        scenePath: input.referenceImagePath,
        generatedCropPath: generated.stillPath,
      }),
    }
  }
  if (!qualityReport) {
    await livePhotoRepo.upsert({
      ...input.item,
      generatedStillPath: generated.stillPath,
      workflow: patchWorkflow(input.item.workflow, 'image_validation', 'image_validation', 'running'),
      autoFlowStatus: patchAutoFlowStatus(input.item, 'image_validation', 'running'),
      updatedAt: now(),
    })
    qualityReport = await validateGeneratedStillWithPipeline({
      item: input.item,
      product: input.product,
      scenePath: input.referenceImagePath,
      stillPath: generated.stillPath,
    })
    const attempt: LivePhotoGenerationAttempt = {
      id: randomUUID(),
      index: generationAttempts.length + 1,
      outputPath: generated.stillPath,
      provider: previewProvider,
      model: previewModel,
      strategy: replacementStrategy,
      negativePrompt: replacementNegativePrompt,
      cacheHit: false,
      quality: qualityReport,
      regionRevision: input.item.replacementRegion?.revision,
      createdAt: now(),
    }
    generationAttempts = [...generationAttempts, attempt]
    await livePhotoRepo.upsert({
      ...input.item,
      generatedStillPath: generated.stillPath,
      qualityReport,
      generationAttempts,
      cacheKey,
      cacheHit: false,
      workflow: patchWorkflow(input.item.workflow, 'image_validation', 'image_validation', qualityReport.decision === 'pass' ? 'done' : 'failed', qualityReport.hardFailures.join(', ')),
      updatedAt: now(),
    })
    if (qualityReport.decision !== 'pass') {
      const category = classifyLivePhotoQualityFailures(qualityReport.hardFailures)
      throw new Error(`[image_validation_failed]${category ? ` ${category}` : ''} ${qualityReport.decision}: ${qualityReport.hardFailures.join(', ') || `quality score ${qualityReport.score}`}`)
    }
  }
  // Preserve the provider output dimensions. Video packaging handles the
  // target frame independently and must not rewrite the returned still.
  const imageDoneItem: LivePhotoItem = {
    ...appendLivePhotoLogs(input.item, [
      ...autoFlowLogs,
      buildLivePhotoLog(`[live-photo] image_generation completed: ${generated.stillPath}`, 'success'),
      buildLivePhotoLog(`[live-photo] image validation passed: score=${qualityReport?.score ?? 0} ${(qualityReport?.notes ?? []).filter((note) => note.startsWith('placement_review')).join(' ')}`.trim(), 'success'),
      buildLivePhotoLog('[live-photo] stage video_generation started'),
    ]),
    generatedStillPath: generated.stillPath,
    error: undefined,
    qualityReport,
    generationAttempts,
    cacheKey,
    cacheHit,
    checkerFallbackReason: qualityReport?.fallbackReason,
    videoPromptPreview: buildVideoRequestPreview({
      item: {
        ...input.item,
        generatedStillPath: generated.stillPath,
      },
      product: input.product,
      template: input.motionTemplate,
      startFramePath: generated.stillPath,
      credentials,
    }),
    imageTaskId: undefined,
    imageTaskProvider: undefined,
    imageTaskModel: undefined,
    imageTaskBaseUrl: undefined,
    imageTaskEndpointStyle: undefined,
    workflow: patchWorkflow(patchWorkflow(input.item.workflow, 'image_validation', 'image_validation', 'done'), 'video_generation', 'image_generation', 'done'),
    autoFlowStatus: {
      ...patchAutoFlowStatus(input.item, 'video_generation', 'running'),
      retryLimit: ensureAutoFlowStatus(input.item).retryLimit,
      retryCount: 0,
      imageRetryCount: ensureAutoFlowStatus(input.item).imageRetryCount,
      videoRetryCount: ensureAutoFlowStatus(input.item).videoRetryCount,
      failedStage: undefined,
      retryScope: 'video',
    },
    updatedAt: now(),
  }
  await livePhotoRepo.upsert(imageDoneItem)

  await livePhotoRepo.upsert({
    ...imageDoneItem,
    workflow: patchWorkflow(imageDoneItem.workflow, 'video_generation', 'video_generation', 'running'),
    autoFlowStatus: patchAutoFlowStatus(imageDoneItem, 'video_generation', 'running'),
    updatedAt: now(),
  })
  let latestVideoItem = imageDoneItem
  let materialized: Awaited<ReturnType<typeof materializeItem>>
  if (String(imageDoneItem.videoTaskId || '').trim()) {
    const synced = await pollLivePhotoVideoTask({
      item: imageDoneItem,
      credentials,
      outputDir: join(livePhotoRoot(imageDoneItem.id), 'generated-video'),
    })
    if (!synced.synced || !synced.outputPath) {
      throw new Error(buildRemotePendingError('video', imageDoneItem.videoTaskId))
    }
    latestVideoItem = {
      ...imageDoneItem,
      motionVideoPath: synced.outputPath,
      videoTaskId: undefined,
      videoTaskProvider: undefined,
      videoTaskModel: undefined,
      videoTaskBaseUrl: undefined,
      videoTaskEndpointStyle: undefined,
      logs: [
        ...(Array.isArray(imageDoneItem.logs) ? imageDoneItem.logs : []),
        buildLivePhotoLog(`[live-photo] video task synced: taskId=${imageDoneItem.videoTaskId}`, 'success'),
      ],
      updatedAt: now(),
    }
    materialized = await withTimeout(
      materializeItem({
        item: latestVideoItem,
        stillSourcePath: generated.stillPath,
        videoSourcePath: synced.outputPath,
        motionTemplate: input.motionTemplate,
        product: input.product,
      }),
      LIVE_PHOTO_REFERENCE_PACKAGING_TIMEOUT_MS,
      'Reference live photo packaging',
    )
  } else {
    const submitted = await submitLivePhotoVideoTask({
      item: imageDoneItem,
      product: input.product,
      stillPath: generated.stillPath,
      template: input.motionTemplate,
    })
    if (submitted.mode === 'remote') {
      await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(imageDoneItem, [
          buildLivePhotoLog(`[live-photo] video task submitted: provider=${submitted.provider} taskId=${submitted.taskId}`),
        ]),
        videoTaskId: submitted.taskId,
        videoTaskProvider: submitted.provider,
        videoTaskModel: submitted.model,
        videoTaskBaseUrl: submitted.baseUrl,
        videoTaskEndpointStyle: submitted.endpointStyle,
        workflow: patchWorkflow(imageDoneItem.workflow, 'video_generation', 'video_generation', 'running'),
        autoFlowStatus: patchAutoFlowStatus(imageDoneItem, 'video_generation', 'running'),
        updatedAt: now(),
      })
      throw new Error(buildRemotePendingError('video', submitted.taskId))
    }
    const materializedResult = await withTimeout(
      materializeItem({
        item: imageDoneItem,
        stillSourcePath: generated.stillPath,
        videoSourcePath: submitted.outputPath,
        motionTemplate: input.motionTemplate,
        product: input.product,
      }),
      LIVE_PHOTO_REFERENCE_PACKAGING_TIMEOUT_MS,
      'Reference live photo packaging',
    )
    materialized = materializedResult
  }

  return {
    ...appendLivePhotoLogs(latestVideoItem, [
      buildLivePhotoLog('[live-photo] video_generation completed and live photo package materialized', 'success'),
      buildLivePhotoLog('[live-photo] stage live_photo_packaging completed', 'success'),
    ]),
    ...(await withTimeout(
      Promise.resolve(materialized),
      1000,
      'Reference finalize materialize',
    )),
    productSnapshot: input.product,
    updatedAt: now(),
  }
}

async function finalizeCloneShotItem(input: {
  item: LivePhotoItem
  motionTemplate: LivePhotoMotionTemplate
}) {
  const snapshot = input.item.cloneShotSnapshot
  if (!snapshot) throw new Error('Clone shot snapshot is missing')
  await livePhotoRepo.upsert({
    ...appendLivePhotoLogs(input.item, [
      buildLivePhotoLog('[live-photo] stage video_generation started'),
      buildLivePhotoLog(`[live-photo] clone source loaded: shot=${snapshot?.shotId || 'unknown'} video=${snapshot?.videoPath || 'none'}`),
    ]),
    workflow: patchWorkflow(input.item.workflow, 'video_generation', 'video_generation', 'running'),
    autoFlowStatus: patchAutoFlowStatus(input.item, 'video_generation', 'running'),
    updatedAt: now(),
  })
  const stillSourcePath = snapshot.imagePath || snapshot.videoPath || ''
  const normalizedStillPath = snapshot.imagePath || join(livePhotoRoot(input.item.id), 'derived-still.jpg')
  if (!snapshot.imagePath && snapshot.videoPath) {
    await ensureDir(livePhotoRoot(input.item.id))
    await renderPosterFromVideo({ videoPath: snapshot.videoPath, posterPath: normalizedStillPath })
  }
  return {
    ...appendLivePhotoLogs(input.item, [
      buildLivePhotoLog('[live-photo] clone motion source prepared'),
      buildLivePhotoLog('[live-photo] stage live_photo_packaging started'),
    ]),
    workflow: patchWorkflow(input.item.workflow, 'live_photo_packaging', 'video_generation', 'done'),
    autoFlowStatus: patchAutoFlowStatus(input.item, 'live_photo_packaging', 'running'),
    ...(await materializeItem({
      item: {
        ...input.item,
        workflow: patchWorkflow(input.item.workflow, 'live_photo_packaging', 'video_generation', 'done'),
      },
      stillSourcePath: normalizedStillPath || stillSourcePath,
      videoSourcePath: snapshot.videoPath,
      motionTemplate: input.motionTemplate,
    })),
    updatedAt: now(),
  }
}

async function runLivePhotoItemAutoFlow(
  itemId: string,
  motionTemplate?: LivePhotoMotionTemplate,
) {
  const latest = await livePhotoRepo.get(itemId)
  if (!latest) return null
  const restoredBeforeResume = await restoreCompletedMaterializedItem(
    latest,
    '[live-photo] restored completed package from existing artifacts',
  )
  if (restoredBeforeResume) return restoredBeforeResume
  if (!canResumeLivePhotoAutoFlow(latest)) return latest
  patchAutoFlowStatus(latest, latest.workflow?.currentStep || 'queued', 'running')
  await livePhotoRepo.upsert({
    ...appendLivePhotoLogs(latest, [
      buildLivePhotoLog(`[live-photo] auto-flow dispatch: ${latest.sourceType}`),
      buildLivePhotoLog(`[live-photo] current stage: ${latest.workflow?.currentStep || 'queued'}`),
    ]),
    updatedAt: now(),
  })

  try {
    if (latest.sourceType === 'reference_replace') {
      const referenceImagePath = resolveLivePhotoReferenceImagePath(latest)
      if (!referenceImagePath || !existsSync(referenceImagePath)) {
        throw new Error('Reference image does not exist')
      }
      const product = latest.productSnapshot || (latest.productId ? await buildProductSnapshot(latest.productId) : null)
      if (!product) throw new Error('Selected product does not exist')
      const next = await finalizeReferenceItem({
        item: {
          ...latest,
          productId: product.id,
          productSnapshot: product,
          promptPreview: buildReferencePromptPreview({ product, referenceImagePath }),
        },
        product,
        referenceImagePath,
        motionTemplate: motionTemplate || 'push_in',
      })
      return await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(next, [
          buildLivePhotoLog('[live-photo] task completed', 'success'),
        ]),
        packagingStatus: 'completed',
        error: undefined,
        autoFlowStatus: {
          ...ensureAutoFlowStatus(next),
          status: 'done',
          currentStage: 'completed',
          failedStage: undefined,
          retryScope: undefined,
          lastCompletedAt: now(),
          lastError: '',
        },
        workflow: patchWorkflow(
          patchWorkflow(next.workflow, 'live_photo_packaging', 'live_photo_packaging', 'done'),
          'completed',
          'completed',
          'done',
        ),
        updatedAt: now(),
      })
    }

    const next = await finalizeCloneShotItem({
      item: latest,
      motionTemplate: motionTemplate || 'ambient_sway',
    })
    return await livePhotoRepo.upsert({
      ...appendLivePhotoLogs(next, [
        buildLivePhotoLog('[live-photo] task completed', 'success'),
      ]),
      packagingStatus: 'completed',
      error: undefined,
      autoFlowStatus: {
        ...ensureAutoFlowStatus(next),
        status: 'done',
        currentStage: 'completed',
        failedStage: undefined,
        retryScope: undefined,
        lastCompletedAt: now(),
        lastError: '',
      },
      workflow: patchWorkflow(
        patchWorkflow(next.workflow, 'live_photo_packaging', 'live_photo_packaging', 'done'),
        'completed',
        'completed',
        'done',
      ),
      updatedAt: now(),
    })
  } catch (error: any) {
    const latestPersisted = (await livePhotoRepo.get(itemId)) || latest
    const current = ensureAutoFlowStatus(latestPersisted)
    // 「生成前让我确认」：擦好、抠好图后停下来，等用户在「调整摆放」里确认（不算失败、不计重试）
    if (String(error?.message || '').includes('[awaiting_placement]')) {
      await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(latestPersisted, [buildLivePhotoLog('[live-photo] 等待确认商品摆放')]),
        awaitingPlacement: true,
        packagingStatus: 'processing',
        error: undefined,
        autoFlowStatus: { ...current, status: 'idle', paused: true, currentStage: 'image_generation', failedStage: undefined, lastError: '' },
        workflow: patchWorkflow(latestPersisted.workflow, 'image_generation', 'image_generation', 'idle'),
        updatedAt: now(),
      })
      throw new LivePhotoAutoFlowHandledError('Live Photo waiting for placement confirmation', false)
    }
    // 爆款拍法「戴上」：等同组的耳朵图定下来，定了会自动接着做
    if (String(error?.message || '').includes('[waiting_shot]')) {
      const waiting = await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(latestPersisted, [buildLivePhotoLog('[live-photo] 等同组的耳朵图定下来')]),
        waitingShot: true,
        packagingStatus: 'processing',
        error: undefined,
        autoFlowStatus: { ...current, status: 'idle', paused: true, currentStage: 'image_generation', failedStage: undefined, lastError: '' },
        workflow: patchWorkflow(latestPersisted.workflow, 'image_generation', 'image_generation', 'idle'),
        updatedAt: now(),
      })
      // 记「在等」的这一下，耳朵图可能刚好定了：再看一眼，别一直等下去
      const ear = await hitSibling(waiting, 'touch')
      if (ear?.generatedStillPath && existsSync(ear.generatedStillPath)) scheduleLivePhotoTimer(() => void resumeWaitingShot(itemId), 500)
      throw new LivePhotoAutoFlowHandledError('Live Photo waiting for the ear picture of the same set', false)
    }
    // 融合出了几张图：停下来等用户挑一张（不算失败、不计重试）
    if (String(error?.message || '').includes('[awaiting_still_pick]')) {
      await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(latestPersisted, [buildLivePhotoLog('[live-photo] 等待挑图')]),
        awaitingStillPick: true,
        packagingStatus: 'processing',
        error: undefined,
        autoFlowStatus: { ...current, status: 'idle', paused: true, currentStage: 'image_generation', failedStage: undefined, lastError: '' },
        workflow: patchWorkflow(latestPersisted.workflow, 'image_generation', 'image_generation', 'idle'),
        updatedAt: now(),
      })
      throw new LivePhotoAutoFlowHandledError('Live Photo waiting for the user to pick a still', false)
    }
    const currentStage = resolveLivePhotoFailureStage(
      latestPersisted,
      latestPersisted.workflow?.currentStep || current.currentStage || 'queued',
    )
    const reason = normalizeRemotePendingTimeoutReason(
      latestPersisted,
      currentStage,
      normalizeLivePhotoFailureReasonSafe(String(error?.message || error || 'Unknown error'), currentStage),
    )
    const retryLimit = resolveLivePhotoRetryLimit(currentStage, current.retryLimit)
    const failureStage = currentStage === 'image_generation' || currentStage === 'image_validation' ? 'image' as const : 'video' as const
    const stageRetryCount = resolveLivePhotoStageRetryCount({
      stage: failureStage,
      retryCount: current.retryCount,
      imageRetryCount: current.imageRetryCount,
      videoRetryCount: current.videoRetryCount,
    })
    const regionRequired = reason.includes('[replacement_region_required]')
    const imageValidationFailure =
      (currentStage === 'image_generation' || currentStage === 'image_validation') && isLivePhotoImageValidationFailure(reason)
    const manualImageAttempt = current.imageRetryMode === 'manual_once' &&
      (currentStage === 'image_generation' || currentStage === 'image_validation')
    const imageRetryDecision = resolveLivePhotoImageRetryFailure({
      retryCount: stageRetryCount,
      retryLimit,
      retryMode: current.imageRetryMode,
    })
    const canAutoRetryImage = imageValidationFailure && imageRetryDecision.shouldRetry
    const nextRetryCount = regionRequired || manualImageAttempt
      ? stageRetryCount
      : canAutoRetryImage
        ? imageRetryDecision.nextRetryCount
        : Math.min(retryLimit, stageRetryCount + 1)
    // 图可能已经扣过点了：停下来让人看，不自动再买
    const terminalByStage = isMaybePaid(error) || shouldForceTerminalLivePhotoFailure(currentStage, reason)
    const terminal = manualImageAttempt || terminalByStage || (imageValidationFailure ? !canAutoRetryImage : nextRetryCount >= retryLimit)
    if (reason.includes('[remote_pending]')) {
      const remoteTaskId = extractTaskIdFromText(reason)
      const pending = await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(latestPersisted, [
          buildLivePhotoLog(`[live-photo] remote task pending: ${reason}`),
          ...(remoteTaskId ? [buildLivePhotoLog(`[live-photo] remote task persisted: taskId=${remoteTaskId}`)] : []),
        ]),
        packagingStatus: 'processing',
        imageTaskId: currentStage === 'image_generation' ? (remoteTaskId || latestPersisted.imageTaskId) : latestPersisted.imageTaskId,
        imageTaskProvider: latestPersisted.imageTaskProvider,
        imageTaskModel: latestPersisted.imageTaskModel,
        imageTaskBaseUrl: latestPersisted.imageTaskBaseUrl,
        imageTaskEndpointStyle: latestPersisted.imageTaskEndpointStyle,
        videoTaskId: currentStage === 'video_generation' ? (remoteTaskId || latestPersisted.videoTaskId) : latestPersisted.videoTaskId,
        videoTaskProvider: latestPersisted.videoTaskProvider,
        videoTaskModel: latestPersisted.videoTaskModel,
        videoTaskBaseUrl: latestPersisted.videoTaskBaseUrl,
        videoTaskEndpointStyle: latestPersisted.videoTaskEndpointStyle,
        autoFlowStatus: {
          ...current,
          status: 'running',
          currentStage,
          failedStage: undefined,
          retryScope: undefined,
          lastError: reason,
        },
        workflow: patchWorkflow(
          latestPersisted.workflow,
          currentStage,
          currentStage,
          'running',
          reason,
        ),
        error: reason,
        updatedAt: now(),
      })
      throw new LivePhotoAutoFlowHandledError(pending.error || 'Live Photo remote task pending', false)
    }
    const failed = await livePhotoRepo.upsert({
      ...appendLivePhotoLogs(latestPersisted, [
        buildLivePhotoLog(`[live-photo] task failed: ${reason}`, 'error'),
        buildLivePhotoLog(
          terminal
            ? terminalByStage
              ? (isMaybePaid(error) ? '[live-photo] 图可能已经扣过点了，不自动重做' : '[live-photo] video generation failed and was marked terminal')
              : `[live-photo] retry limit reached: ${retryLimit}`
            : `[live-photo] marked retryable failure: retry ${nextRetryCount}/${retryLimit}`,
          terminal ? 'error' : 'info',
        ),
      ]),
      packagingStatus: 'failed',
      generatedStillPath: canAutoRetryImage ? undefined : latestPersisted.generatedStillPath,
      imageTaskId: imageValidationFailure ? undefined : latestPersisted.imageTaskId,
      imageTaskProvider: imageValidationFailure ? undefined : latestPersisted.imageTaskProvider,
      imageTaskModel: imageValidationFailure ? undefined : latestPersisted.imageTaskModel,
      imageTaskBaseUrl: imageValidationFailure ? undefined : latestPersisted.imageTaskBaseUrl,
      imageTaskEndpointStyle: imageValidationFailure ? undefined : latestPersisted.imageTaskEndpointStyle,
      autoFlowStatus: {
        ...current,
        retryLimit,
        retryCount: nextRetryCount,
        imageRetryCount: failureStage === 'image' ? nextRetryCount : current.imageRetryCount,
        videoRetryCount: failureStage === 'video' ? nextRetryCount : current.videoRetryCount,
        failedStage: failureStage,
        retryScope: failureStage,
        status: terminal ? 'failed_terminal' : 'failed_retryable',
        paused: (imageValidationFailure || manualImageAttempt) && terminal ? true : current.paused,
        currentStage,
        lastError: reason,
      },
      workflow: patchWorkflow(
        latestPersisted.workflow,
        currentStage,
        currentStage,
        'failed',
        terminal && !regionRequired ? `[retry_limit] ${reason}` : reason,
      ),
      error: terminal && !regionRequired
        ? `[retry_limit] ${failureStage === 'video' ? 'Video generation' : 'Image generation'} retry limit reached after ${retryLimit} attempts. ${reason}`
        : reason,
      updatedAt: now(),
    })
    const restoredAfterFailure = await restoreCompletedMaterializedItem(
      failed,
      '[live-photo] restored completed package after failure because artifacts already existed',
    )
    if (restoredAfterFailure) return restoredAfterFailure
    throw new LivePhotoAutoFlowHandledError(failed.error || 'Live Photo auto flow failed', terminal)
  }
}

/** 图已经好了（挑好了、不用换图、视频已提交、复刻镜头）的走视频队，不等别人擦图、融合 */
function livePhotoLane(item: LivePhotoItem, stage: string | undefined = item.autoFlowStatus?.currentStage): LivePhotoLane {
  const imageReady = item.sourceType === 'clone_shot' ||
    item.replaceMode === 'none' ||
    Boolean(String(item.videoTaskId || '').trim()) ||
    stage === 'video_generation' ||
    stage === 'live_photo_packaging' ||
    ((item.replaceMode === 'paste' || item.replaceMode === 'hit') && typeof item.pickedStillIndex === 'number')
  return imageReady ? 'video' : 'image'
}

/** 爆款拍法：还在等耳朵图才叫醒，已经接着做的不重复排 */
async function resumeWaitingShot(id: string) {
  if ((await livePhotoRepo.get(id))?.waitingShot) await livePhotoService.resumeAutoFlow({ id })
}

/**
 * 贴真实商品的任务没有远端任务号（融合是同步调用，挑好的图只在本机），
 * 软件一重启就既不在队列里、也不会被「有远端任务才续跑」的规则捡回来，永远卡在「排队中」。
 * 这类任务是用户确认摆放 / 挑完图才进的队，中间产物都存着，重启后接着排队。
 * 等用户确认摆放、挑图的（paused）不动。
 */
function isInterruptedPasteItem(item: LivePhotoItem) {
  if (item.sourceType !== 'reference_replace' || (item.replaceMode !== 'paste' && item.replaceMode !== 'hit')) return false
  if (item.packagingStatus !== 'processing') return false
  if (item.awaitingStillPick || item.awaitingPlacement) return false
  const auto = ensureAutoFlowStatus(item)
  return auto.enabled !== false && !auto.paused && (auto.status === 'idle' || auto.status === 'running')
}

const heldLivePhotos = new Map<string, () => void>()
onAutomationBack(() => {
  const waiting = [...heldLivePhotos.values()]
  heldLivePhotos.clear()
  for (const again of waiting) again()
})

function enqueueLivePhotoAutoFlow(
  item: LivePhotoItem,
  motionTemplate: LivePhotoMotionTemplate | undefined,
  reason: string,
  options?: { bypassCooldown?: boolean; lane?: LivePhotoLane },
) {
  const safeItemId = String(item.id || '').trim()
  if (!safeItemId) return
  const currentTime = now()
  const lastQueuedAt = Number(livePhotoAutoFlowLastQueuedAt.get(safeItemId) ?? 0) || 0
  if (!options?.bypassCooldown && lastQueuedAt > 0 && currentTime - lastQueuedAt < LIVE_PHOTO_AUTO_FLOW_REQUEUE_COOLDOWN_MS) return
  const lane = options?.lane ?? livePhotoLane(item)
  const waiting = livePhotoAutoFlowScheduled.get(safeItemId)
  if (waiting?.started) {
    if (options?.bypassCooldown) waiting.rerun = bindMember(() => enqueueLivePhotoAutoFlow(item, motionTemplate, reason, options))
    return
  }
  // 还排在出图那条队里，现在图好了：换到视频队，原来那张排队号作废
  if (waiting && !(waiting.lane === 'image' && lane === 'video')) return
  const ticket: LivePhotoTicket = { lane, started: false }
  livePhotoAutoFlowScheduled.set(safeItemId, ticket)
  rememberJobMember(`livephoto:${safeItemId}`)
  livePhotoAutoFlowLastQueuedAt.set(safeItemId, currentTime)
  const queue = lane === 'video' ? livePhotoVideoQueue : livePhotoAutoFlowQueue
  void queue
    .add(async () => {
      if (livePhotoAutoFlowScheduled.get(safeItemId) !== ticket) return
      // 换人登录后不做别人的，换回来再排
      if (!mayStartJob({ createdAt: item.createdAt, key: `livephoto:${safeItemId}` })) {
        heldLivePhotos.set(safeItemId, () => enqueueLivePhotoAutoFlow(item, motionTemplate, reason, { ...options, bypassCooldown: true }))
        return
      }
      ticket.started = true
      console.log('[live-photo-debug] auto-flow:queue-start', {
        itemId: safeItemId,
        reason,
        lane,
        queueSize: queue.size,
        queuePending: queue.pending,
      })
      await withJobMember(`livephoto:${safeItemId}`, () => withSpendOwner({ job: `livephoto:${safeItemId}`, product: item.productId }, async () => queueFinishedVideoCheck(await runLivePhotoItemAutoFlow(safeItemId, motionTemplate))))
    })
    .catch(async (error: any) => {
      if (error instanceof LivePhotoAutoFlowHandledError) {
        if (!error.terminal) {
          const latest = await livePhotoRepo.get(safeItemId)
          if (!latest) return
          const current = ensureAutoFlowStatus(latest)
          const currentStage = resolveLivePhotoFailureStage(
            latest,
            latest.workflow?.currentStep || current.currentStage || 'queued',
          )
          // 停下来等用户挑图、确认摆放的不重排：排了也不会往下走，还会占着号，挑完图反而插不了队
          const shouldRetry = !current.paused && (
            latest.packagingStatus === 'processing' ||
            current.status === 'running' ||
            current.status === 'failed_retryable'
          )
          if (shouldRetry) {
            scheduleLivePhotoTimer(() => {
              enqueueLivePhotoAutoFlow(latest, motionTemplate, 'auto_retry', { bypassCooldown: true, lane: livePhotoLane(latest, currentStage) })
            }, resolveLivePhotoRemoteRetryDelayMs(currentStage))
          }
        }
        return
      }
      const latest = await livePhotoRepo.get(safeItemId)
      if (!latest) return
      const current = ensureAutoFlowStatus(latest)
      const currentStage = resolveLivePhotoFailureStage(
        latest,
        latest.workflow?.currentStep || current.currentStage || 'queued',
      )
      const reason = normalizeRemotePendingTimeoutReason(
        latest,
        currentStage,
        normalizeLivePhotoFailureReason(String(error?.message || error || 'Unknown error'), currentStage),
      )
      const retryLimit = resolveLivePhotoRetryLimit(currentStage, current.retryLimit)
      const failureStage = currentStage === 'image_generation' || currentStage === 'image_validation' ? 'image' as const : 'video' as const
      const stageRetryCount = resolveLivePhotoStageRetryCount({
        stage: failureStage,
        retryCount: current.retryCount,
        imageRetryCount: current.imageRetryCount,
        videoRetryCount: current.videoRetryCount,
      })
      const regionRequired = reason.includes('[replacement_region_required]')
      const imageValidationFailure =
        (currentStage === 'image_generation' || currentStage === 'image_validation') && isLivePhotoImageValidationFailure(reason)
      const manualImageAttempt = current.imageRetryMode === 'manual_once' &&
        (currentStage === 'image_generation' || currentStage === 'image_validation')
      const imageRetryDecision = resolveLivePhotoImageRetryFailure({
        retryCount: stageRetryCount,
        retryLimit,
        retryMode: current.imageRetryMode,
      })
      const canAutoRetryImage = imageValidationFailure && imageRetryDecision.shouldRetry
      const nextRetryCount = regionRequired || manualImageAttempt
        ? stageRetryCount
        : canAutoRetryImage
          ? imageRetryDecision.nextRetryCount
          : Math.min(retryLimit, stageRetryCount + 1)
      const terminal = manualImageAttempt || isMaybePaid(error) || shouldForceTerminalLivePhotoFailure(currentStage, reason) ||
        (imageValidationFailure ? !canAutoRetryImage : nextRetryCount >= retryLimit)
      await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(latest, [
          buildLivePhotoLog(`[live-photo] queue-level failure: ${reason}`, 'error'),
        ]),
        packagingStatus: 'failed',
        autoFlowStatus: {
          ...current,
          retryLimit,
          retryCount: nextRetryCount,
          imageRetryCount: failureStage === 'image' ? nextRetryCount : current.imageRetryCount,
          videoRetryCount: failureStage === 'video' ? nextRetryCount : current.videoRetryCount,
          failedStage: failureStage,
          retryScope: failureStage,
          status: terminal ? 'failed_terminal' : 'failed_retryable',
          paused: (imageValidationFailure || manualImageAttempt) && terminal ? true : current.paused,
          currentStage,
          lastError: reason,
        },
        error: terminal
          ? (regionRequired
            ? reason
            : `[retry_limit] ${failureStage === 'video' ? 'Video generation' : 'Image generation'} retry limit reached after ${retryLimit} attempts. ${reason}`)
          : reason,
        updatedAt: now(),
      })
      if (!terminal) {
        scheduleLivePhotoTimer(() => {
          enqueueLivePhotoAutoFlow(latest, motionTemplate, 'auto_retry', { bypassCooldown: true, lane: livePhotoLane(latest, currentStage) })
        }, 0)
      }
    })
    .finally(() => {
      if (livePhotoAutoFlowScheduled.get(safeItemId) !== ticket) return
      livePhotoAutoFlowScheduled.delete(safeItemId)
      console.log('[live-photo-debug] auto-flow:queue-finish', {
        itemId: safeItemId,
        reason,
        lane,
        queueSize: queue.size,
        queuePending: queue.pending,
      })
      ticket.rerun?.()
    })
}

/** 交上次那条视频以后，首帧、提示词、模型有没有变过：变了就不能拿旧的回来用 */
function videoRequestChanged(item: LivePhotoItem, product: LivePhotoProductSnapshot | undefined, template: LivePhotoMotionTemplate, credentials: Awaited<ReturnType<typeof cloneRepo.getCredentials>>) {
  const sent = item.videoPromptSent
  // 首帧一换，任务号当场就清掉了，这里不用再比
  if (!sent?.prompt) return false
  const still = String(item.generatedStillPath || '').trim()
  const preview = buildVideoRequestPreview({ item, product, template, startFramePath: still, credentials })
  if (preview.prompt !== sent.prompt) return true
  if (sent.provider === CATALOG_VIDEO_PROVIDER || item.videoModelId) return sent.model !== item.videoModelId
  return preview.provider !== sent.provider || (resolveLivePhotoVideoModel(credentials, preview.provider as Parameters<typeof resolveLivePhotoVideoModel>[1]) || '') !== (sent.model || '')
}

/** 上次交的视频平台那边还算数（做好了、还在做、这会儿查不到）：重试接着用它；平台说没做成、没有了、地址失效、超过一天才重新出。密钥不对直接报错 */
async function videoStillOnPlatform(item: LivePhotoItem, credentials: Awaited<ReturnType<typeof cloneRepo.getCredentials>>) {
  const taskId = String(item.videoTaskId || '').trim()
  if (!taskId) return false
  if (Date.now() - Number(item.videoPromptSent?.sentAt || item.createdAt) > OPEN_TASK_MS) return false
  const provider = String(item.videoTaskProvider || '').trim()
  try {
    const found = await askOnce<{ status: string; url?: string; outputUrl?: string; outputUrls?: string[] }>(() => provider === CATALOG_VIDEO_PROVIDER
      ? queryCatalogVideoTask({ credentials, modelId: String(item.videoTaskModel || ''), taskId })
      : provider === 'grsai'
        ? queryGrsTask(credentials, taskId)
        : queryAsyncTask({ credentials, taskId, baseUrl: item.videoTaskBaseUrl, endpointStyle: item.videoTaskEndpointStyle, model: item.videoTaskModel }))
    if (!found) return true
    return !/^(failed|error|cancell?ed)$/.test(found.status) && !(await resultLinkDead(found.url || found.outputUrl || found.outputUrls?.[0]))
  } catch (error) {
    if (isBadKey(error)) throw error
    return false
  }
}

async function imageStillOnPlatform(item: LivePhotoItem, credentials: Awaited<ReturnType<typeof cloneRepo.getCredentials>>) {
  const taskId = String(item.imageTaskId || '').trim()
  // 别的平台没有按编号查图的接口
  if (!taskId || String(item.imageTaskProvider || '').trim() !== 'grsai') return false
  if (Date.now() - Number((await openTaskAt(taskId)) ?? item.createdAt) > OPEN_TASK_MS) return false
  try {
    const found = await queryGrsTask(credentials, taskId)
    return !/^(failed|error|cancell?ed)$/.test(found.status) && !(await resultLinkDead(found.outputUrl))
  } catch (error) {
    if (isBadKey(error)) throw error
    return false
  }
}

async function createReferenceProcessingItems(input: CreateReferenceLivePhotoInput) {
  const template = input.styleReferenceId ? await styleReferenceService.get(input.styleReferenceId) : undefined
  if (input.styleReferenceId && !template) throw new Error('同款模板不存在，请重新上传参考视频')
  const styleReference: LivePhotoItem['styleReference'] = template
    ? {
        id: template.id,
        videoName: template.videoName,
        camera: template.camera,
        action: template.action,
        lighting: template.lighting,
        background: template.background,
        style: template.style,
      }
    : undefined
  const referenceImagePaths = template ? [template.firstFramePath] : normalizeLivePhotoScenePaths(input)
  // 不换图（同款模板一定要换）：参考图直接当首帧，跳过抠图、换图
  const keepOriginal = !template && input.swapProduct === false
  const product = await buildProductSnapshot(String(input.productId || '').trim(), { lenient: keepOriginal })
  const credentials = await cloneRepo.getCredentials()
  const videoChoice = resolveLivePhotoVideoChoice(credentials, input)
  // 这里存的是「替换商品图」用的图片提示词；视频提示词在提交视频时才用
  const promptVersion = livePhotoPromptVersionService.getActive('image')
  if (!keepOriginal) ensureLivePhotoStrictImageEditProvider(credentials)
  const motionTemplate = input.motionTemplate || 'push_in'
  const retryLimit = await getConfiguredLivePhotoRetryLimit()
  await productImageMaterialsService.markMaterialsUsedByLocalImagePaths(referenceImagePaths)
  const created: LivePhotoItem[] = []
  const grouped = Boolean(input.shotGroup) && !template && !keepOriginal
  if (grouped && !resolveShotGroupKind(product.type)) throw new Error('只有耳环、项链、戒指、手链能一次出一组镜头')
  if (grouped && !canUsePasteReplace(credentials)) throw new Error('一次出一组镜头要先登录，并且配好 GRS.AI')
  const plans = referenceImagePaths.flatMap((referenceImagePath): Array<{ referenceImagePath: string; shotGroup?: LivePhotoItem['shotGroup'] }> => {
    if (!grouped) return [{ referenceImagePath }]
    const id = randomUUID()
    return LIVE_PHOTO_SHOT_KEYS.map((key) => ({ referenceImagePath, shotGroup: { id, key, scenePath: referenceImagePath, ...(key === 'main' ? { drawn: true } : {}) } }))
  })
  for (const { referenceImagePath, shotGroup } of plans) {
    const timestamp = now()
    // 不换图不出图片请求，也就没有图片提示词
    const imagePromptPreview = keepOriginal
      ? undefined
      : buildReferenceReplacementImagePromptPreview({
          product,
          referenceImagePath,
          credentials,
          prompt: promptVersion.prompt,
        })
    const item: LivePhotoItem = {
      id: randomUUID(),
      sourceType: 'reference_replace',
      productId: product.id,
      productSnapshot: product,
      referenceImagePath,
      styleReference,
      ...(shotGroup ? { shotGroup } : {}),
      ...videoChoice,
      // 不换图：参考图直接生成视频；贴真实商品：能抠图（已登录）且有 GRS.AI 时默认用；否则走原来的 AI 直接画
      ...(keepOriginal
        ? { replaceMode: 'none' as const }
        : canUsePasteReplace(credentials)
        ? {
            replaceMode: 'paste' as const,
            placementMode: input.placementMode === 'confirm' ? ('confirm' as const) : ('auto' as const),
            cutoutSourcePath: String(input.cutoutSourcePath || '').trim() || undefined,
            cutoutSourceChosenBy: String(input.cutoutSourcePath || '').trim() ? ('user' as const) : undefined,
          }
        : {}),
      packagingStatus: 'processing',
      promptPreview: buildReferencePromptPreview({ product, referenceImagePath }),
      imagePromptPreview: imagePromptPreview,
      promptVersionId: promptVersion.id,
      promptVersion: promptVersion.version,
      promptHash: promptVersion.promptHash,
      videoPromptPreview: buildVideoRequestPreview({
        item: {
          id: 'preview',
          sourceType: 'reference_replace',
          productId: product.id,
          productSnapshot: product,
          referenceImagePath,
          styleReference,
          packagingStatus: 'processing',
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        product,
        template: motionTemplate,
        startFramePath: referenceImagePath,
        credentials,
      }),
      workflow: buildDefaultWorkflow(),
      autoFlowStatus: {
        ...buildDefaultAutoFlowStatus(),
        retryLimit,
        imageRetryMode: 'auto',
      },
      logs: [
        buildLivePhotoLog('[live-photo] reference task created'),
        buildLivePhotoLog(`[live-photo] reference image selected: ${referenceImagePath}`),
        buildLivePhotoLog(`[live-photo] product selected: ${product.name}`),
        ...(keepOriginal ? [buildLivePhotoLog('[live-photo] 不换图：参考图直接生成视频')] : []),
        ...(styleReference ? [buildLivePhotoLog(`[live-photo] 同款模板: ${styleReference.videoName}`)] : []),
      ],
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    created.push(await livePhotoRepo.upsert(item))
  }
  if (input.holdRest) {
    for (let index = livePhotoBatchEnd(created, (item) => item.shotGroup?.id); index < created.length; index += 1) {
      const item = created[index]
      created[index] = await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(item, [buildLivePhotoLog('[live-photo] 先做前面一批，这条等你点「再做下一批」')]),
        heldForNextBatch: true,
        autoFlowStatus: { ...ensureAutoFlowStatus(item), paused: true },
      })
    }
  }
  return { created, product, referenceImagePaths, motionTemplate }
}

/** 外部流程出的几张图（还在的），给挑图弹窗用 */
export function listExternalReferenceStills(state?: ExternalReferenceImagePreparationState) {
  return (state?.stillCandidates || [])
    .map((candidate, index) => ({ index, path: String(candidate?.path || '') }))
    .filter((candidate) => candidate.path && existsSync(candidate.path))
}

/** 用户挑了第 index 张：之后再跑出图函数就直接用这张 */
export function pickExternalReferenceStill(state: ExternalReferenceImagePreparationState | undefined, index: number): ExternalReferenceImagePreparationState {
  const candidate = state?.stillCandidates?.[index]
  if (!candidate?.path || !existsSync(candidate.path)) throw new Error('这张图已经不在了，请重新生成')
  return { ...state, pickedStillIndex: index, generatedStillPath: undefined, qualityReport: undefined }
}

/** 「再出 1 张」：已有的留着，下次只补一张（擦图、抠图、摆放都复用） */
export function resetExternalReferenceStills(state?: ExternalReferenceImagePreparationState): ExternalReferenceImagePreparationState {
  return { ...state, moreStills: true, pickedStillIndex: undefined, generatedStillPath: undefined, qualityReport: undefined }
}

function startReferenceCompletionBatch(input: {
  created: LivePhotoItem[]
  product: LivePhotoProductSnapshot
  referenceImagePaths: string[]
  motionTemplate: LivePhotoMotionTemplate
}) {
  scheduleLivePhotoTimer(() => {
    input.created.filter((item) => !item.heldForNextBatch).forEach((item) => {
      enqueueLivePhotoAutoFlow(item, input.motionTemplate, 'reference_batch_start')
    })
  }, 0)
}

async function createCloneProcessingItems(input: CreateCloneShotLivePhotosInput) {
  const project = await cloneRepo.getProject(String(input.cloneProjectId || '').trim())
  if (!project) throw new Error('Clone project does not exist')
  const credentials = await cloneRepo.getCredentials()
  const videoChoice = resolveLivePhotoVideoChoice(credentials, input)
  const shotIds = Array.isArray(input.shotIds) ? input.shotIds.map((item) => String(item || '').trim()).filter(Boolean) : []
  if (!shotIds.length) throw new Error('Shot ids are required')
  const motionTemplate = input.motionTemplate || 'ambient_sway'
  const created: LivePhotoItem[] = []
  for (const shotId of shotIds) {
    const snapshot = pickCloneShotMedia(project, shotId)
    const timestamp = now()
    const item: LivePhotoItem = {
      id: randomUUID(),
      sourceType: 'clone_shot',
      sourceProjectId: project.id,
      sourceProjectTitle: project.title,
      sourceShotId: snapshot.shotId,
      sourceShotLabel: snapshot.shotLabel,
      cloneShotSnapshot: snapshot,
      referenceImagePath: snapshot.imagePath,
      ...videoChoice,
      packagingStatus: 'processing',
      videoPromptPreview: buildVideoRequestPreview({
        item: {
          id: 'preview',
          sourceType: 'clone_shot',
          sourceProjectId: project.id,
          sourceProjectTitle: project.title,
          sourceShotId: snapshot.shotId,
          sourceShotLabel: snapshot.shotLabel,
          cloneShotSnapshot: snapshot,
          referenceImagePath: snapshot.imagePath,
          packagingStatus: 'processing',
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        template: motionTemplate,
        startFramePath: snapshot.imagePath || snapshot.videoPath || '',
        credentials,
      }),
      workflow: buildDefaultWorkflow(),
      logs: [
        buildLivePhotoLog('[live-photo] clone-shot task created'),
        buildLivePhotoLog(`[live-photo] source clone project: ${project.title}`),
        buildLivePhotoLog(`[live-photo] source shot: ${snapshot.shotLabel}`),
      ],
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    created.push(await livePhotoRepo.upsert(item))
  }
  return { created, motionTemplate }
}

function startCloneCompletionBatch(input: {
  created: LivePhotoItem[]
  motionTemplate: LivePhotoMotionTemplate
}) {
  scheduleLivePhotoTimer(() => {
    input.created.forEach((item) => {
      enqueueLivePhotoAutoFlow(item, input.motionTemplate, 'clone_batch_start')
    })
  }, 0)
}

/** 先拉近再换商品的任务：擦除图、候选图都是拉近后的画面，商品框也要换算过去 */
function workingSceneOf(item: LivePhotoItem) {
  const working = item.workingScene
  return working && working.regionRevision === item.replacementRegion?.revision && existsSync(working.path) ? working : undefined
}

function workingRegionOf(item: LivePhotoItem) {
  const region = normalizeLivePhotoReplacementRegion(item.replacementRegion)
  const working = workingSceneOf(item)
  return region && working ? { ...region, ...toWorkingBox(region, working.crop) } : region
}

export const livePhotoService = {
  setTestDependencies(input: Partial<LivePhotoServiceDependencies>) {
    if (input.runFfmpeg) livePhotoDeps.runFfmpeg = input.runFfmpeg
    if (input.generateGptShotFrameImage) livePhotoDeps.generateGptShotFrameImage = input.generateGptShotFrameImage
    if (input.generateShotVideoByProviderChain) livePhotoDeps.generateShotVideoByProviderChain = input.generateShotVideoByProviderChain
    if (input.analyzeProductStructureWithGrs) livePhotoDeps.analyzeProductStructureWithGrs = input.analyzeProductStructureWithGrs
    if (input.reviewReferenceReplacementStillStrict) livePhotoDeps.reviewReferenceReplacementStillStrict = input.reviewReferenceReplacementStillStrict
    if (input.reviewReferenceReplacementStillVisual) livePhotoDeps.reviewReferenceReplacementStillVisual = input.reviewReferenceReplacementStillVisual
    if (input.reviewLivePhotoReplacementPlacement) livePhotoDeps.reviewLivePhotoReplacementPlacement = input.reviewLivePhotoReplacementPlacement
    if (input.downloadRetryDelaysMs) livePhotoDeps.downloadRetryDelaysMs = input.downloadRetryDelaysMs
  },

  async resetTestDependencies() {
    await drainLivePhotoAutoFlowForTests()
    await waitFinishedVideoChecksForTest()
    livePhotoDeps.runFfmpeg = runFfmpeg
    livePhotoDeps.generateGptShotFrameImage = generateGptShotFrameImage
    livePhotoDeps.generateShotVideoByProviderChain = generateShotVideoByProviderChain
    livePhotoDeps.analyzeProductStructureWithGrs = analyzeProductStructureWithGrs
    livePhotoDeps.reviewReferenceReplacementStillStrict = reviewReferenceReplacementStillStrict
    livePhotoDeps.reviewReferenceReplacementStillVisual = reviewReferenceReplacementStillVisual
    livePhotoDeps.reviewLivePhotoReplacementPlacement = reviewLivePhotoReplacementPlacement
    livePhotoDeps.downloadRetryDelaysMs = undefined
    clearLivePhotoPendingTimers()
    livePhotoAutoFlowScheduled.clear()
    livePhotoAutoFlowLastQueuedAt.clear()
  },

  async list() {
    const items = await livePhotoRepo.list()
    return items.map((item) => hydrateLivePhotoArtifactPaths(item))
  },

  async listSummaries(input?: { page?: number; pageSize?: number; filter?: 'all' | 'needs_you' | 'failed' | 'running' | 'paused' | 'success_not_exported' | 'success_exported' | 'success_not_subtitled' }) {
    const page = Math.max(1, Number(input?.page || 1) || 1)
    const pageSize = Math.max(1, Math.min(200, Number(input?.pageSize || 24) || 24))
    const filter = ['needs_you', 'failed', 'running', 'paused', 'success_not_exported', 'success_exported', 'success_not_subtitled'].includes(String(input?.filter)) ? input?.filter as string : 'all'
    const allItems = await livePhotoRepo.list()
    const isFailed = (item: LivePhotoItem) =>
      item.packagingStatus === 'failed' ||
      item.autoFlowStatus?.status === 'failed_retryable' ||
      item.autoFlowStatus?.status === 'failed_terminal'
    const isRunning = (item: LivePhotoItem) =>
      item.packagingStatus === 'processing' || item.autoFlowStatus?.status === 'running'
    const isPaused = (item: LivePhotoItem) => Boolean(item.autoFlowStatus?.paused)
    const stats = {
      total: allItems.length,
      running: allItems.filter(isRunning).length,
      failed: allItems.filter(isFailed).length,
      paused: allItems.filter(isPaused).length,
      held: allItems.filter((item) => item.heldForNextBatch).length,
      needsYou: allItems.filter(livePhotoNeedsYou).length,
    }
    const items =
      filter === 'needs_you'
        ? allItems.filter(livePhotoNeedsYou)
        : filter === 'failed'
        ? allItems.filter(isFailed)
        : filter === 'running'
          ? allItems.filter(isRunning)
          : filter === 'paused'
            ? allItems.filter(isPaused)
            : filter === 'success_exported'
              ? allItems.filter((item) => item.packagingStatus === 'completed' && Boolean(item.exportBundlePath))
              : filter === 'success_not_exported'
                ? allItems.filter((item) => item.packagingStatus === 'completed' && !item.exportBundlePath)
                : filter === 'success_not_subtitled'
                  ? allItems.filter((item) => item.packagingStatus === 'completed' && !item.subtitleOverlay?.active)
            : allItems
    const total = items.length
    const totalPages = Math.max(1, Math.ceil(total / pageSize))
    const safePage = Math.min(page, totalPages)
    const sortedItems = items.slice().sort((a, b) => {
      const delta = Number(b.createdAt || 0) - Number(a.createdAt || 0)
      if (delta) return delta
      return String(b.id).localeCompare(String(a.id))
    })
    const start = (safePage - 1) * pageSize
    const pagedItems = sortedItems.slice(start, start + pageSize)
    const repairedPagedItems = await Promise.all(
      pagedItems.map((item) =>
        backfillMissingPosterArtifact(item, '[live-photo] poster artifact backfilled during library listing'),
      ),
    )
    return {
      items: repairedPagedItems.map(toLivePhotoItemSummary),
      filter,
      page: safePage,
      pageSize,
      total,
      totalPages,
      stats,
    }
  },

  async getSettings() {
    return await livePhotoRepo.getSettings()
  },

  async saveSettings(input: any) {
    return await livePhotoRepo.saveSettings(input || {})
  },

  async listPromptVersions(kind: 'image' | 'video' = 'image') {
    return livePhotoPromptVersionService.list(kind)
  },

  async createPromptVersion(input: { name: string; prompt: string; kind?: 'image' | 'video' }) {
    return livePhotoPromptVersionService.save(input)
  },

  async updatePromptVersion(input: { id: string; name: string; prompt: string; kind?: 'image' | 'video' }) {
    const updated = livePhotoPromptVersionService.save(input)
    if (updated.active && updated.kind === 'image') await syncLivePhotoPromptVersionToPendingItems(updated)
    return updated
  },

  async activatePromptVersion(input: { id: string; kind?: 'image' | 'video' }) {
    const active = livePhotoPromptVersionService.activate(String(input?.id || '').trim())
    if (active.kind === 'image') await syncLivePhotoPromptVersionToPendingItems(active)
    return active
  },

  async rollbackPromptVersion(input: { id: string; kind?: 'image' | 'video' }) {
    const active = livePhotoPromptVersionService.rollback(String(input?.id || '').trim())
    if (active.kind === 'image') await syncLivePhotoPromptVersionToPendingItems(active)
    return active
  },

  async get(id: string) {
    const item = await livePhotoRepo.get(String(id || '').trim())
    if (!item) return null
    const repaired = await backfillMissingPosterArtifact(item, '[live-photo] poster artifact backfilled during item open')
    const hydrated = hydrateLivePhotoArtifactPaths(repaired)
    const credentials = await cloneRepo.getCredentials()
    return {
      ...hydrated,
      imagePromptPreview: resolveLivePhotoImagePreview(hydrated, credentials),
      // 已提交过就显示当时真正发出去的；还没到视频这步才按当前启用的版本预览
      videoPromptPreview: hydrated.videoPromptSent?.prompt ? hydrated.videoPromptSent : resolveLivePhotoVideoPreview(hydrated, credentials),
    }
  },

  async listReusableCompletedItemsByProduct(input: { productId: string; limit?: number }) {
    const productId = String(input.productId || '').trim()
    if (!productId) throw new Error('productId is required')
    const limit = Math.max(1, Math.min(50, Number(input.limit || 12) || 12))
    const items = await livePhotoRepo.list()
    return items
      .filter((item) => {
        if (String(item.productId || '').trim() !== productId) return false
        if (item.packagingStatus !== 'completed') return false
        if (item.usageStatus === 'used') return false
        const videoPath =
          String(item.livePhotoVideoPath || '').trim() ||
          String(item.previewVideoPath || '').trim() ||
          String(item.motionVideoPath || '').trim()
        return Boolean(videoPath)
      })
      .sort((a, b) => {
        const createdDelta = Number(b.createdAt || 0) - Number(a.createdAt || 0)
        if (createdDelta !== 0) return createdDelta
        return Number(b.updatedAt || 0) - Number(a.updatedAt || 0)
      })
      .slice(0, limit)
      .map((item) => hydrateLivePhotoArtifactPaths(item))
  },

  async markItemUsed(input: { id: string; channel?: string; userId?: string }) {
    const id = String(input.id || '').trim()
    if (!id) throw new Error('id is required')
    const existing = await livePhotoRepo.get(id)
    if (!existing) throw new Error('Live Photo item does not exist')
    return await livePhotoRepo.upsert({
      ...existing,
      usageStatus: 'used',
      usedAt: now(),
      usedChannel: String(input.channel || '').trim() || existing.usedChannel,
      usedUserId: String(input.userId || '').trim() || existing.usedUserId,
      updatedAt: now(),
    })
  },

  async enqueueReferenceItems(input: CreateReferenceLivePhotoInput) {
    const queued = await createReferenceProcessingItems(input)
    return queued.created.length === 1 ? queued.created[0] : queued.created
  },

  /** nextBatch：把批量提交时先放着的，按提交顺序再做一批 */
  async startReferenceItems(input: { ids?: string[]; motionTemplate?: LivePhotoMotionTemplate; nextBatch?: boolean }) {
    if (input.nextBatch) {
      const held = (await livePhotoRepo.list())
        .filter((item) => item.heldForNextBatch)
        .sort((a, b) => Number(a.createdAt) - Number(b.createdAt) || String(a.shotGroup?.id || '').localeCompare(String(b.shotGroup?.id || '')))
      const batch = held.slice(0, livePhotoBatchEnd(held, (item) => item.shotGroup?.id))
      for (const item of batch) await this.resumeAutoFlow({ id: item.id, motionTemplate: input.motionTemplate })
      return { ok: true as const, queued: batch.length }
    }
    const ids = Array.isArray(input.ids) ? input.ids.map((item) => String(item || '').trim()).filter(Boolean) : []
    if (!ids.length) return { ok: true as const, queued: 0 }
    const items = (await Promise.all(ids.map((id) => livePhotoRepo.get(id)))).filter(Boolean) as LivePhotoItem[]
    if (!items.length) return { ok: true as const, queued: 0 }
    const motionTemplate = input.motionTemplate || 'push_in'
    items.forEach((item) => {
      if (item.sourceType !== 'reference_replace' || item.heldForNextBatch) return
      enqueueLivePhotoAutoFlow(item, motionTemplate, 'start_reference_items')
    })
    return { ok: true as const, queued: items.length }
  },

  async enqueueCloneItems(input: CreateCloneShotLivePhotosInput) {
    const queued = await createCloneProcessingItems(input)
    return queued.created
  },

  async startCloneItems(input: { ids: string[]; motionTemplate?: LivePhotoMotionTemplate }) {
    const ids = Array.isArray(input.ids) ? input.ids.map((item) => String(item || '').trim()).filter(Boolean) : []
    if (!ids.length) return { ok: true as const, queued: 0 }
    const items = (await Promise.all(ids.map((id) => livePhotoRepo.get(id)))).filter(Boolean) as LivePhotoItem[]
    if (!items.length) return { ok: true as const, queued: 0 }
    const motionTemplate = input.motionTemplate || 'ambient_sway'
    items.forEach((item) => {
      if (item.sourceType !== 'clone_shot') return
      enqueueLivePhotoAutoFlow(item, motionTemplate, 'start_clone_items')
    })
    return { ok: true as const, queued: items.length }
  },

  /** 图生视频可选模型：后台打开了、平台有 Key 的；页面用它做模型下拉 */
  async listVideoModels() {
    return listAvailableCatalogVideoModels(await cloneRepo.getCredentials())
  },

  async createFromReference(input: CreateReferenceLivePhotoInput) {
    const queued = await createReferenceProcessingItems(input)
    startReferenceCompletionBatch(queued)
    return queued.created.length === 1 ? queued.created[0] : queued.created
  },

  /** 爆款拍法：每条成片 3 段（碰耳朵、首饰盒、戴上），做完自动剪好放进混剪成片库 */
  async createHitVideos(input: CreateHitLivePhotosInput) {
    const credentials = await cloneRepo.getCredentials()
    if (!pickCatalogVideoModelSafe(credentials, HIT_VIDEO_MODEL_ID)) throw new Error('爆款拍法要用 Omni Flash 3–15 秒，这个视频模型现在没打开或没配置')
    if (!String(credentials.grsaiApiKey || '').trim()) throw new Error('爆款拍法要先登录，或者配好 GRS.AI')
    const product = await buildProductSnapshot(String(input.productId || '').trim(), { lenient: true })
    if (resolveShotGroupKind(product.type) !== 'ear') throw new Error('爆款拍法现在只支持耳环')
    const reference = [product.coverImagePath, ...product.imagePaths].find((path) => path && existsSync(path))
    if (!reference) throw new Error('这个商品没有能用的商品图，请先在「我的款式」上传一张清楚的商品图')
    const sizeMm = cleanSizeMm('earring', input.sizeMm)
    if (input.sizeMm && !sizeMm) throw new Error('真实高度请填 3～110 毫米')
    if (sizeMm) await productsRepo.upsert({ id: product.id, realSizeMm: sizeMm } as any)
    const who = input.who === 'male' ? 'male' as const : 'female' as const
    const caption = HIT_CAPTIONS.includes(input.caption as any) ? input.caption! : 'none'
    const count = Math.max(1, Math.min(HIT_MAX_COUNT, Math.round(Number(input.count) || 1)))
    const retryLimit = await getConfiguredLivePhotoRetryLimit()
    const firstLook = nextHitLook()
    const created: LivePhotoItem[] = []
    for (let index = 0; index < count; index += 1) {
      const id = randomUUID()
      for (const key of HIT_SHOT_KEYS) {
        const timestamp = now()
        const draft: LivePhotoItem = {
          id: randomUUID(),
          sourceType: 'reference_replace',
          productId: product.id,
          productSnapshot: product,
          referenceImagePath: reference,
          shotGroup: { id, key, scenePath: reference },
          hitShot: { who, look: firstLook + index, caption, ...(sizeMm ? { sizeMm } : {}) },
          replaceMode: 'hit',
          videoModelId: HIT_VIDEO_MODEL_ID,
          videoDurationSec: HIT_CLIP_SEC,
          // 只传首帧、不再裁近：远近在出图时就定好了
          videoZoomPercent: 0,
          videoCloseUp: false,
          packagingStatus: 'processing',
          workflow: buildDefaultWorkflow(),
          autoFlowStatus: { ...buildDefaultAutoFlowStatus(), retryLimit, imageRetryMode: 'auto' },
          logs: [buildLivePhotoLog(`[live-photo] 爆款拍法：${product.name}，第 ${index + 1} 条`)],
          createdAt: timestamp,
          updatedAt: timestamp,
        }
        created.push(await livePhotoRepo.upsert({
          ...draft,
          videoPromptPreview: buildVideoRequestPreview({ item: draft, product, template: 'ambient_sway', startFramePath: reference, credentials }),
        }))
      }
    }
    startReferenceCompletionBatch({ created, product, referenceImagePaths: [reference], motionTemplate: 'ambient_sway' })
    return created
  },

  /** 同款批量：one item per product, all copying the same reference clip. */
  async createFromStyleReference(input: { styleReferenceId: string; productIds: string[]; videoModelId?: string; videoDurationSec?: number; videoResolution?: string; videoZoomPercent?: number; videoCloseUp?: boolean }) {
    const productIds = Array.from(new Set((Array.isArray(input.productIds) ? input.productIds : []).map((id) => String(id || '').trim()).filter(Boolean)))
    if (!productIds.length) throw new Error('请至少选择一个商品')
    const batches = []
    for (const productId of productIds) {
      batches.push(
        await createReferenceProcessingItems({
          productId,
          styleReferenceId: input.styleReferenceId,
          videoModelId: input.videoModelId,
          videoDurationSec: input.videoDurationSec,
          videoResolution: input.videoResolution,
          videoZoomPercent: input.videoZoomPercent,
          videoCloseUp: input.videoCloseUp,
        }),
      )
    }
    batches.forEach((queued) => startReferenceCompletionBatch(queued))
    return { count: batches.length, ids: batches.flatMap((queued) => queued.created.map((item) => item.id)) }
  },

  async createFromCloneShots(input: CreateCloneShotLivePhotosInput) {
    const queued = await createCloneProcessingItems(input)
    startCloneCompletionBatch(queued)
    return queued.created
  },

  async exportItems(input: ExportLivePhotoItemsInput): Promise<ExportLivePhotoItemsResult> {
    const ids = Array.isArray(input.ids) ? input.ids.map((item) => String(item || '').trim()).filter(Boolean) : []
    if (!ids.length) throw new Error('Please generate or assign a structured product reference before creating a Live Photo task.')
    const outputDir = String(input.outputDir || '').trim() || join(exportRoot(), safeName(`${Date.now()}`, 'batch'))
    await ensureDir(outputDir)
    const exported: ExportLivePhotoItemsResult['exported'] = []
    const skipped: ExportLivePhotoItemsResult['skipped'] = []
    for (const id of ids) {
      const item = await livePhotoRepo.get(id)
      if (!item) {
        skipped.push({ id, reason: 'Item does not exist' })
        continue
      }
      const exportSourceVideoPath =
        getLivePhotoExportSourcePath(item) ||
        [
          String(item.cloneShotSnapshot?.videoPath || '').trim(),
          String(item.originalMotionVideoPath || '').trim(),
          String(item.motionVideoPath || '').trim(),
          String(item.livePhotoVideoPath || '').trim(),
        ].find((candidate) => candidate && existsSync(candidate)) ||
        ''
      if (item.packagingStatus !== 'completed' || !item.livePhotoImagePath || !exportSourceVideoPath) {
        skipped.push({ id, reason: 'Item is not export-ready' })
        continue
      }
      const baseName = safeName(
        [item.sourceProjectTitle, item.sourceShotLabel, item.productSnapshot?.name, item.id.slice(0, 8)].filter(Boolean).join('-'),
        item.id,
      )
      const fileBaseName = safeExportName(`${baseName}-${item.id.slice(0, 8)}`, item.id.slice(0, 8))
      const sourceExt = extname(exportSourceVideoPath) || '.mov'
      const videoPath = join(outputDir, `${fileBaseName}${sourceExt}`)
      await copyFile(exportSourceVideoPath, videoPath)
      exported.push({
        id: item.id,
        videoPath,
      })
      await livePhotoRepo.upsert({
        ...item,
        exportBundlePath: videoPath,
        logs: [
          ...(Array.isArray(item.logs) ? item.logs : []),
          buildLivePhotoLog(
            `[live-photo] export video copied: ${videoPath}`,
          ),
        ],
        updatedAt: now(),
      })
    }
    return {
      outputDir,
      total: ids.length,
      exported,
      skipped,
    }
  },

  async applySubtitleVideoToItem(input: {
    id: string
    subtitleVideoPath: string
    subtitleCoverImagePath?: string
  }) {
    const id = String(input.id || '').trim()
    if (!id) throw new Error('id is required')
    const existing = await livePhotoRepo.get(id)
    if (!existing) throw new Error('Live Photo item does not exist')
    const subtitleVideoPath = String(input.subtitleVideoPath || '').trim()
    if (!subtitleVideoPath) throw new Error('Subtitle video does not exist')
    if (!existsSync(subtitleVideoPath)) throw new Error('Subtitle video does not exist')
    const currentOutputPath = getLivePhotoSubtitleTargetPath(existing)
    if (!currentOutputPath) throw new Error('Current Live Photo item has no output video to replace')
    const currentCoverImagePath = String(existing.posterPath || '').trim() || undefined
    const previousOverlay = getLivePhotoSubtitleOverlay(existing)
    const originalOutputPath =
      previousOverlay?.active && previousOverlay.originalOutputPath
        ? String(previousOverlay.originalOutputPath || '').trim()
        : currentOutputPath
    const originalCoverImagePath =
      previousOverlay?.active && previousOverlay.originalCoverImagePath
        ? String(previousOverlay.originalCoverImagePath || '').trim() || undefined
        : currentCoverImagePath
    const subtitleCoverImagePath =
      String(input.subtitleCoverImagePath || '').trim() || (await ensureVideoCoverImage(subtitleVideoPath))
    const saved = await livePhotoRepo.upsert({
      ...existing,
      posterPath: subtitleCoverImagePath,
      subtitleOverlay: {
        active: true,
        originalOutputPath,
        originalCoverImagePath,
        subtitleOutputPath: subtitleVideoPath,
        subtitleCoverImagePath,
        appliedAt: now(),
      },
      updatedAt: now(),
    })
    return saved
  },

  async revertSubtitleVideoFromItem(input: { id: string }) {
    const id = String(input.id || '').trim()
    if (!id) throw new Error('id is required')
    const existing = await livePhotoRepo.get(id)
    if (!existing) throw new Error('Live Photo item does not exist')
    const overlay = getLivePhotoSubtitleOverlay(existing)
    if (!overlay?.active) throw new Error('Current Live Photo item has no subtitle version to revert')
    const subtitleVideoPath = String(overlay.subtitleOutputPath || '').trim()
    const subtitleCoverImagePath = String(overlay.subtitleCoverImagePath || '').trim()
    const originalCoverImagePath = String(overlay.originalCoverImagePath || '').trim()
    const saved = await livePhotoRepo.upsert({
      ...existing,
      posterPath: originalCoverImagePath || undefined,
      subtitleOverlay: undefined,
      exportBundlePath: undefined,
      updatedAt: now(),
    })
    if (subtitleVideoPath) {
      await rm(subtitleVideoPath, { force: true }).catch(() => undefined)
    }
    if (subtitleCoverImagePath && subtitleCoverImagePath !== originalCoverImagePath) {
      await rm(subtitleCoverImagePath, { force: true }).catch(() => undefined)
    }
    return saved
  },
  async revertSubtitleVideosFromItems(input: { ids: string[] }) {
    const results = []
    for (const id of Array.isArray(input.ids) ? input.ids : []) {
      try { results.push(await this.revertSubtitleVideoFromItem({ id })) } catch { /* continue */ }
    }
    return { reverted: results.length, items: results }
  },

  async generateSubtitleVideosForItems(input: {
    name: string
    sourceItems: Array<{
      id: string
      sourceType: 'upload' | 'clone_final'
      sourceVideoPath: string
      sourceProjectId?: string
      sourceProjectTitle?: string
      fileName: string
      coverImagePath?: string
    }>
    subtitleMode?: 'static_title' | 'timed_caption' | 'hybrid'
    subtitleSource?: 'whisper_compatible' | 'manual'
    exportEngine?: 'capcut_mate' | 'ass_fallback'
    titleRenderMode?: BatchSubtitleTitleRenderMode
    titleConfig?: {
      strategy?: 'single_for_all' | 'random_pool'
      singleText?: string
      titlePool?: string[]
    }
    titleItems?: Array<{ sourceItemId: string; text: string; updatedAt: number }>
    overlayImageConfig?: {
      canvasWidth?: number
      canvasHeight?: number
      fontName?: string
      fontSize?: number
      fontColor?: string
      strokeColor?: string
      strokeWidth?: number
      shadowColor?: string
      shadowBlur?: number
      position?: 'top' | 'center' | 'bottom'
      safeMargin?: number
      textAlign?: 'left' | 'center' | 'right'
      maxLines?: number
      maxWidthRatio?: number
      lineGap?: number
      bottomMargin?: number
    }
    captionStyle?: {
      fontName?: string
      fontSize?: number
      fontColor?: string
      strokeColor?: string
      strokeWidth?: number
      shadowColor?: string
      shadowBlur?: number
      position?: 'top' | 'center' | 'bottom'
      safeMargin?: number
      textAlign?: 'left' | 'center' | 'right'
      maxLines?: number
      maxWidthRatio?: number
      lineGap?: number
      bottomMargin?: number
    }
    layoutPolicy?: {
      maxLines?: number
      maxWidthRatio?: number
      reflowStrategy?: 'balanced' | 'punctuation'
      avoidPosition?: 'auto' | 'top' | 'bottom'
    }
  }) {
    const userId = LIVE_PHOTO_SUBTITLE_USER_ID
    const plugin = await webPlatformRepo.ensurePluginRecord(userId, 'video-batch-subtitle')
    if (plugin.status !== 'installed' || plugin.runtimeState !== 'enabled') {
      await webPlatformRepo.upsertPluginRecord({
        ...plugin,
        status: 'installed',
        runtimeState: 'enabled',
      })
    }
    const job = await createBatchSubtitleJob({
      userId,
      name: input.name,
      sourceItems: input.sourceItems,
      subtitleMode: input.subtitleMode,
      subtitleSource: input.subtitleSource,
      exportEngine: input.exportEngine,
      titleRenderMode: input.titleRenderMode,
      titleConfig: input.titleConfig,
      titleItems: input.titleItems,
      overlayImageConfig: input.overlayImageConfig,
      captionStyle: input.captionStyle,
      layoutPolicy: input.layoutPolicy,
    })
    return await runBatchSubtitleJob({ userId, jobId: job.id })
  },

  async retry(input: RetryLivePhotoItemInput) {
    const id = String(input.id || '').trim()
    if (!id) throw new Error('Please generate or assign a structured product reference before creating a Live Photo task.')
    const existing = await livePhotoRepo.get(id)
    if (!existing) throw new Error('Please generate or assign a structured product reference before creating a Live Photo task.')
    // 重试时换了模型 / 时长：记下新选择，丢掉旧的视频任务，视频这一步重新提交
    if (input.videoModelId !== undefined || input.videoDurationSec !== undefined || input.videoResolution !== undefined || input.videoZoomPercent !== undefined || input.videoCloseUp !== undefined) {
      const choice = resolveLivePhotoVideoChoice(await cloneRepo.getCredentials(), {
        videoModelId: input.videoModelId ?? existing.videoModelId,
        videoDurationSec: input.videoDurationSec ?? existing.videoDurationSec,
        videoResolution: input.videoResolution ?? existing.videoResolution,
        videoZoomPercent: input.videoZoomPercent ?? existing.videoZoomPercent,
        videoCloseUp: input.videoCloseUp ?? existing.videoCloseUp,
      })
      const changed =
        choice.videoModelId !== existing.videoModelId ||
        choice.videoDurationSec !== existing.videoDurationSec ||
        choice.videoResolution !== existing.videoResolution ||
        choice.videoZoomPercent !== existing.videoZoomPercent ||
        choice.videoCloseUp !== existing.videoCloseUp
      if (changed) {
        Object.assign(existing, choice, {
          // 尾帧是按首帧放大的：放大比例或拉近改了都要重做
          videoLastFramePath: choice.videoZoomPercent !== existing.videoZoomPercent || choice.videoCloseUp !== existing.videoCloseUp ? undefined : existing.videoLastFramePath,
          videoTaskId: undefined,
          videoTaskProvider: undefined,
          videoTaskModel: undefined,
          videoTaskBaseUrl: undefined,
          videoTaskEndpointStyle: undefined,
          updatedAt: now(),
        })
        await livePhotoRepo.upsert(existing)
      }
    }
    const imageRetryMode = input.retryMode === 'manual_once' ? 'manual_once' : 'auto'
    const existingAutoFlowStatus = ensureAutoFlowStatus(existing)
    const manualReplacementRegion = input.replacementRegion
      ? normalizeLivePhotoReplacementRegion({
          ...input.replacementRegion,
          source: 'manual',
          revision: Math.max(1, Number(existing.replacementRegion?.revision || 0) + 1),
          updatedAt: now(),
        })
      : null
    if (input.replacementRegion && !manualReplacementRegion) throw new Error('Invalid Live Photo replacement region')
    const activePromptVersion = livePhotoPromptVersionService.getActive('image')
    const preservedStillPath = String(existing.generatedStillPath || '').trim()
    const persistedStage = resolveLivePhotoStage({
      failedStage: existingAutoFlowStatus.failedStage,
      currentStage: existingAutoFlowStatus.currentStage || existing.workflow?.currentStep,
      imageTaskId: existing.imageTaskId,
      videoTaskId: existing.videoTaskId,
    })
    const videoStageCandidate = Boolean(
      !manualReplacementRegion &&
      !input.forceImageStage &&
      preservedStillPath &&
      existsSync(preservedStillPath) &&
      (input.videoOnly ||
        (persistedStage === 'video' &&
          (String(existing.videoTaskId || '').trim() ||
            String(existing.motionVideoPath || '').trim() ||
            ensureAutoFlowStatus(existing).currentStage === 'video_generation'))),
    )
    const promptChanged = Boolean(
      String(existing.promptHash || '').trim() &&
        String(existing.promptHash || '').trim() !== activePromptVersion.promptHash,
    )
    // 视频那步失败、但首帧图已经不在（比如任务文件被清理）：没法只重做视频，
    // 以前这里直接报错，任务就再也救不回来了；现在从生成图片那步重做，并记一笔日志
    if (existingAutoFlowStatus.failedStage === 'video' && (!preservedStillPath || !existsSync(preservedStillPath))) {
      existing.logs = [
        ...(Array.isArray(existing.logs) ? existing.logs : []),
        buildLivePhotoLog('[live-photo] 首帧图已不在，重试改为从生成图片开始重做', 'error'),
      ].slice(-200)
    }
    // 用户点了「只重做视频」：图片提示词版本变了也保留现在的图
    const canRetryFromVideoStage = videoStageCandidate && (Boolean(input.videoOnly) || !promptChanged)
    const credentials = await cloneRepo.getCredentials()
    const refreshedProductSnapshot =
      existing.productId && (existing.sourceType === 'reference_replace' || existing.sourceType === 'clone_shot')
        ? await buildProductSnapshot(existing.productId, { lenient: existing.replaceMode === 'none' || existing.replaceMode === 'hit' })
        : existing.productSnapshot
    const recoveredReferenceImagePath = resolveLivePhotoReferenceImagePath(existing)
    const refreshedImagePromptPreview =
      refreshedProductSnapshot && recoveredReferenceImagePath && existing.replaceMode !== 'none' && existing.replaceMode !== 'hit'
        ? buildReferenceReplacementImagePromptPreview({
            product: refreshedProductSnapshot,
            referenceImagePath: recoveredReferenceImagePath,
            credentials,
            sceneInteraction: existing.sceneInteraction,
            retryGuidance: buildLivePhotoRetryGuidance(existing, refreshedProductSnapshot),
            prompt: canRetryFromVideoStage ? existing.imagePromptPreview?.prompt : activePromptVersion.prompt,
          })
        : existing.imagePromptPreview
    const refreshedVideoPromptPreview =
      refreshedProductSnapshot && recoveredReferenceImagePath
        ? buildVideoRequestPreview({
            item: {
              ...existing,
              productSnapshot: refreshedProductSnapshot,
            },
            product: refreshedProductSnapshot,
            template: input.motionTemplate || (existing.sourceType === 'reference_replace' ? 'push_in' : 'ambient_sway'),
            startFramePath: existing.generatedStillPath || recoveredReferenceImagePath,
            credentials,
          })
        : existing.videoPromptPreview

    const processingItem: LivePhotoItem = {
      ...existing,
      productSnapshot: refreshedProductSnapshot,
      replacementRegion: manualReplacementRegion || existing.replacementRegion,
      packagingStatus: 'processing',
      error: undefined,
      // 重做的是新视频：上一条的检查结果和「不像原款」不能带过来
      mixCheck: undefined,
      mixExcluded: undefined,
      livePhotoImagePath: undefined,
      livePhotoVideoPath: undefined,
      previewVideoPath: undefined,
      posterPath: undefined,
      exportBundlePath: undefined,
      packagingAssetIdentifier: undefined,
      packagingMetadataBridgePath: undefined,
      videoMetadataMode: undefined,
      imageMetadataMode: undefined,
      imagePromptPreview: refreshedImagePromptPreview,
      videoPromptPreview: refreshedVideoPromptPreview,
      promptVersionId: canRetryFromVideoStage ? existing.promptVersionId : activePromptVersion.id,
      promptVersion: canRetryFromVideoStage ? existing.promptVersion : activePromptVersion.version,
      promptHash: canRetryFromVideoStage ? existing.promptHash : activePromptVersion.promptHash,
      updatedAt: now(),
    }
    if (canRetryFromVideoStage) {
      await clearMaterializedArtifactsForVideoRetry(existing.id)
      processingItem.generatedStillPath = preservedStillPath
      processingItem.originalMotionVideoPath = undefined
      processingItem.motionVideoPath = undefined
      processingItem.imageTaskId = undefined
      processingItem.imageTaskProvider = undefined
      processingItem.imageTaskModel = undefined
      processingItem.imageTaskBaseUrl = undefined
      processingItem.imageTaskEndpointStyle = undefined
      // 上次是远端已出片、只是下载失败（例如文件服务器 504）：保留远端任务，重试只重新下载，不重新生成扣费
      const keepRemoteVideoTask =
        Boolean(String(existing.videoTaskId || '').trim()) &&
        !videoRequestChanged(existing, refreshedProductSnapshot, input.motionTemplate || (existing.sourceType === 'reference_replace' ? 'push_in' : 'ambient_sway'), credentials) &&
        (await videoStillOnPlatform(existing, credentials))
      if (!keepRemoteVideoTask) {
        processingItem.videoTaskId = undefined
        processingItem.videoTaskProvider = undefined
        processingItem.videoTaskModel = undefined
        processingItem.videoTaskBaseUrl = undefined
        processingItem.videoTaskEndpointStyle = undefined
      }
      processingItem.workflow = patchWorkflow(
        patchWorkflow(existing.workflow, 'video_generation', 'image_generation', 'done'),
        'video_generation',
        'video_generation',
        'idle',
      )
      processingItem.autoFlowStatus = {
        ...ensureAutoFlowStatus(existing),
        enabled: true,
        status: 'idle',
        paused: false,
        retryCount: ensureAutoFlowStatus(existing).retryCount,
        imageRetryCount: ensureAutoFlowStatus(existing).imageRetryCount,
        videoRetryCount: ensureAutoFlowStatus(existing).videoRetryCount,
        retryLimit: ensureAutoFlowStatus(existing).retryLimit,
        imageRetryMode: canRetryFromVideoStage ? 'auto' : imageRetryMode,
        currentStage: 'video_generation',
        failedStage: undefined,
        retryScope: 'video',
        lastStartedAt: undefined,
        lastCompletedAt: undefined,
        lastError: '',
      }
      processingItem.logs = [
        ...(Array.isArray(existing.logs) ? existing.logs : []),
        buildLivePhotoLog('[live-photo] manual retry preserved generated still and restarted from video_generation stage'),
      ].slice(-200)
    } else {
      await clearMaterializedArtifactsForImageRetry(existing.id)
      processingItem.generatedStillPath = undefined
      processingItem.originalMotionVideoPath = undefined
      processingItem.motionVideoPath = undefined
      // 图还在平台上、要求也没变：接着等那张，不重新买
      const keepRemoteImageTask = !manualReplacementRegion && !input.forceImageStage && !promptChanged && (await imageStillOnPlatform(existing, credentials))
      if (!keepRemoteImageTask) {
        processingItem.imageTaskId = undefined
        processingItem.imageTaskProvider = undefined
        processingItem.imageTaskModel = undefined
        processingItem.imageTaskBaseUrl = undefined
        processingItem.imageTaskEndpointStyle = undefined
      }
      processingItem.videoTaskId = undefined
      processingItem.videoTaskProvider = undefined
      processingItem.videoTaskModel = undefined
      processingItem.videoTaskBaseUrl = undefined
      processingItem.videoTaskEndpointStyle = undefined
      processingItem.qualityReport = undefined
      processingItem.packagingManifestPath = undefined
      processingItem.cacheKey = undefined
      processingItem.cacheHit = false
      processingItem.workflow = buildDefaultWorkflow()
      processingItem.autoFlowStatus = {
        ...buildDefaultAutoFlowStatus(),
        enabled: true,
        status: 'idle',
        paused: false,
        retryCount: imageRetryMode === 'manual_once' ? existingAutoFlowStatus.retryCount : 0,
        imageRetryCount: imageRetryMode === 'manual_once' ? existingAutoFlowStatus.imageRetryCount : 0,
        videoRetryCount: existingAutoFlowStatus.videoRetryCount,
        retryLimit: existingAutoFlowStatus.retryLimit,
        currentStage: 'queued',
        failedStage: undefined,
        retryScope: 'image',
        imageRetryMode,
      }
      processingItem.logs = [
        ...(Array.isArray(existing.logs) ? existing.logs : []),
        buildLivePhotoLog(
          manualReplacementRegion
            ? `[live-photo] replacement region corrected manually: revision=${manualReplacementRegion.revision}`
            : persistedStage === 'video'
              ? '[live-photo] manual retry preserved generated still and restarted from video_generation stage; legacy still missing, regenerated image'
              : '[live-photo] manual retry restarted from image_generation stage',
        ),
      ].slice(-200)
    }
    if (existing.sourceType === 'reference_replace' && recoveredReferenceImagePath) {
      processingItem.referenceImagePath = recoveredReferenceImagePath
    }
    await livePhotoRepo.upsert(processingItem)
    enqueueLivePhotoAutoFlow(
      processingItem,
      input.motionTemplate || (processingItem.sourceType === 'reference_replace' ? 'push_in' : 'ambient_sway'),
      'manual_retry',
      { bypassCooldown: true },
    )
    return (await livePhotoRepo.get(processingItem.id)) || processingItem
  },

  /**
   * 「调整摆放」弹窗要的数据：擦好旧商品的参考图、抠好的商品、当前摆放和默认摆放（大小 100% = 和原商品一样大）。
   * 擦除、抠图还没做完时 ready=false。
   */
  async getPlacement(input: { id: string }) {
    const existing = await livePhotoRepo.get(String(input?.id || '').trim())
    if (!existing) throw new Error('任务不存在')
    if (existing.replaceMode !== 'paste') throw new Error('这个任务不是「贴真实商品」方式生成的，不能调整摆放')
    const region = workingRegionOf(existing)
    const erased = String(existing.erasedScenePath || '').trim()
    const cutoutPath = String(existing.productCutoutPath || '').trim()
    if (!region || !erased || !existsSync(erased) || !cutoutPath || !existsSync(cutoutPath)) {
      return { ready: false as const, message: '还在擦除旧商品、抠图，稍等一下再调整' }
    }
    const scene = await readImageSize(erased)
    const cutout = await readImageSize(cutoutPath)
    const defaultPlacement = defaultProductPlacement({ region, sceneWidth: scene.width, sceneHeight: scene.height, cutoutWidth: cutout.width, cutoutHeight: cutout.height, foreshortened: existing.productViewCheck?.view === 'flat' })
    return {
      ready: true as const,
      erasedScenePath: erased,
      cutoutPath,
      sceneWidth: scene.width,
      sceneHeight: scene.height,
      cutoutWidth: cutout.width,
      cutoutHeight: cutout.height,
      region: { x: region.x, y: region.y, width: region.width, height: region.height },
      placement: normalizeProductPlacement(existing.placement) ?? defaultPlacement,
      defaultPlacement,
    }
  },

  /** 确认摆放：记下摆放，从出图那步重做（融合 → 视频）。擦除和抠图结果复用，不重复扣费 */
  async confirmPlacement(input: { id: string; placement: unknown; motionTemplate?: LivePhotoMotionTemplate }) {
    const existing = await livePhotoRepo.get(String(input?.id || '').trim())
    if (!existing) throw new Error('任务不存在')
    if (existing.replaceMode !== 'paste') throw new Error('这个任务不是「贴真实商品」方式生成的，不能调整摆放')
    const placement = normalizeProductPlacement(input.placement)
    if (!placement) throw new Error('摆放数据不对，请重新调整')
    await livePhotoRepo.upsert({
      ...appendLivePhotoLogs(existing, [buildLivePhotoLog(`[live-photo] 确认商品摆放：宽 ${(placement.width * 100).toFixed(1)}%，角度 ${Math.round(placement.rotation)}°`)]),
      placement: { ...placement, confirmedAt: now() },
      awaitingPlacement: false,
      // 摆放变了：之前融合出的几张作废，重新出
      stillCandidates: undefined,
      pickedStillIndex: undefined,
      awaitingStillPick: false,
      updatedAt: now(),
    })
    return await this.retry({ id: existing.id, motionTemplate: input.motionTemplate, forceImageStage: true })
  },

  /** 「挑图」弹窗要的数据：融合出的几张图、原参考图 */
  async getStillCandidates(input: { id: string }) {
    const existing = await livePhotoRepo.get(String(input?.id || '').trim())
    if (!existing) throw new Error('任务不存在')
    const candidates = (existing.stillCandidates || []).map((candidate, index) => ({ index, path: candidate.path, check: candidate.check, region: candidate.region, ok: Boolean(candidate.path && existsSync(candidate.path)) }))
    return {
      // 拉近过的给拉近后的图，和候选图才对得上位置
      referenceImagePath: workingSceneOf(existing)?.path || resolveLivePhotoReferenceImagePath(existing) || '',
      region: workingRegionOf(existing) || null,
      hasRealPhoto: (await listProductRealPhotos(existing.productId)).length > 0,
      candidates: candidates.filter((candidate) => candidate.ok).map(({ index, path, check, region }) => ({ index, path, check, region })),
      hit: existing.replaceMode === 'hit' || undefined,
      pickedIndex: typeof existing.pickedStillIndex === 'number' ? existing.pickedStillIndex : null,
    }
  },

  /** 挑一张：记下挑的那张，从出图那步续跑（直接用挑的图，不再生成），接着做视频 */
  async pickStill(input: { id: string; index: number; motionTemplate?: LivePhotoMotionTemplate }) {
    const existing = await livePhotoRepo.get(String(input?.id || '').trim())
    if (!existing) throw new Error('任务不存在')
    const index = Math.round(Number(input?.index))
    const candidate = existing.stillCandidates?.[index]
    if (!candidate?.path || !existsSync(candidate.path)) throw new Error('这张图不在了，请重新生成')
    // 已经在用这张图重做了：连点不再重复提交
    if (existing.pickedStillIndex === index && !existing.awaitingStillPick && existing.packagingStatus === 'processing') return existing
    await livePhotoRepo.upsert({
      ...appendLivePhotoLogs(existing, [buildLivePhotoLog(`[live-photo] 挑了第 ${index + 1} 张图`)]),
      pickedStillIndex: index,
      awaitingStillPick: false,
      updatedAt: now(),
    })
    return await this.retry({ id: existing.id, motionTemplate: input.motionTemplate, forceImageStage: true })
  },

  /** 不满意：再补一张，已有的留着一起挑（擦图、抠图、摆放都复用） */
  async regenerateStills(input: { id: string; motionTemplate?: LivePhotoMotionTemplate }) {
    const existing = await livePhotoRepo.get(String(input?.id || '').trim())
    if (!existing) throw new Error('任务不存在')
    // 正在补了：连点不再重复提交
    if (existing.moreStills && existing.packagingStatus === 'processing' && !existing.awaitingStillPick) return existing
    await livePhotoRepo.upsert({
      ...appendLivePhotoLogs(existing, [buildLivePhotoLog('[live-photo] 不满意，再补一张图')]),
      moreStills: true,
      pickedStillIndex: undefined,
      awaitingStillPick: false,
      updatedAt: now(),
    })
    return await this.retry({ id: existing.id, motionTemplate: input.motionTemplate, forceImageStage: true })
  },

  async resumePendingTasksOnStartup() {
    const items = await livePhotoRepo.list()
    for (const item of items) {
      await restoreCompletedMaterializedItem(item, '[live-photo] startup restored completed package from existing artifacts')
    }
    const refreshedItems = await livePhotoRepo.list()
    for (const item of refreshedItems) {
      await backfillMissingPosterArtifact(item, '[live-photo] startup backfilled missing poster artifact')
    }
    const repairedItems = await livePhotoRepo.list()
    for (const item of repairedItems) {
      const current = ensureAutoFlowStatus(item)
      const inferredStage = resolveLivePhotoStage({
        failedStage: current.failedStage,
        currentStage: current.currentStage || item.workflow?.currentStep,
        imageTaskId: item.imageTaskId,
        videoTaskId: item.videoTaskId,
      })
      const rawStatus = item.autoFlowStatus
      const needsStageBackfill = item.packagingStatus === 'failed' &&
        (!rawStatus?.failedStage || !rawStatus?.retryScope || rawStatus.imageRetryCount === undefined || rawStatus.videoRetryCount === undefined)
      if (needsStageBackfill) {
        await livePhotoRepo.upsert({
          ...item,
          autoFlowStatus: {
            ...current,
            failedStage: inferredStage,
            retryScope: inferredStage,
            imageRetryCount: current.imageRetryCount ?? (inferredStage === 'image' ? current.retryCount : 0),
            videoRetryCount: current.videoRetryCount ?? (inferredStage === 'video' ? current.retryCount : 0),
          },
          updatedAt: now(),
        })
      }
      if (!shouldUpgradeFailedItemToTerminal(item)) continue
      await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(item, [
          buildLivePhotoLog('[live-photo] startup normalized failed video task to terminal state'),
        ]),
        autoFlowStatus: {
          ...current,
          status: 'failed_terminal',
          currentStage: 'video_generation',
        },
        workflow: patchWorkflow(
          item.workflow,
          'video_generation',
          'video_generation',
          'failed',
          String(item.error || 'Live Photo video task failed').trim() || 'Live Photo video task failed',
        ),
        updatedAt: now(),
      })
    }
    const normalizedItems = await livePhotoRepo.list()
    const resumable = normalizedItems.filter((item) =>
      (canResumeLivePhotoAutoFlow(item) &&
        Boolean(String(item.imageTaskId || '').trim() || String(item.videoTaskId || '').trim())) ||
      isInterruptedPasteItem(item),
    )
    for (const item of resumable) {
      if (!isInterruptedPasteItem(item)) continue
      await livePhotoRepo.upsert({
        ...appendLivePhotoLogs(item, [buildLivePhotoLog('[live-photo] 软件重启，接着排队（擦图、抠图、摆放、挑好的图都复用）')]),
        autoFlowStatus: { ...ensureAutoFlowStatus(item), status: 'idle' },
        updatedAt: now(),
      })
    }
    console.log('[live-photo-debug] startup-resume-scan', {
      totalItemCount: normalizedItems.length,
      resumableCount: resumable.length,
      itemIds: resumable.map((item) => item.id),
      autoResumeDisabled: false,
    })
    // 爆款拍法：退出前耳朵图已经定了、或三段做完还没剪的，接着做
    for (const item of normalizedItems) {
      if (item.replaceMode !== 'hit' || item.shotGroup?.key !== 'touch') continue
      const closeUp = item.generatedStillPath && existsSync(item.generatedStillPath) ? await hitSibling(item, 'puton') : undefined
      if (closeUp) await withJobMember(`livephoto:${closeUp.id}`, () => resumeWaitingShot(closeUp.id))
      if (!item.hitCut) withJobMember(`livephoto:${item.id}`, () => queueFinishedVideoCheck(item))
    }
    resumable.forEach((item, index) => {
      const delayMs = Math.min(index, 6) * 900
      scheduleLivePhotoTimer(() => {
        enqueueLivePhotoAutoFlow(item, undefined, 'startup_resume')
      }, delayMs)
    })
    return {
      totalItemCount: normalizedItems.length,
      resumableCount: resumable.length,
      itemIds: resumable.map((item) => item.id),
    }
  },

  async pauseAutoFlow(input: { id: string }) {
    const id = String(input.id || '').trim()
    if (!id) throw new Error('Please generate or assign a structured product reference before creating a Live Photo task.')
    const existing = await livePhotoRepo.get(id)
    if (!existing) throw new Error('Please generate or assign a structured product reference before creating a Live Photo task.')
    const current = ensureAutoFlowStatus(existing)
    const next = await livePhotoRepo.upsert({
      ...existing,
      autoFlowStatus: {
        ...current,
        paused: true,
        status: existing.packagingStatus === 'completed' ? 'done' : 'idle',
      },
      updatedAt: now(),
    })
    return next
  },

  async resumeAutoFlow(input: { id: string; motionTemplate?: LivePhotoMotionTemplate }) {
    const id = String(input.id || '').trim()
    if (!id) throw new Error('Please generate or assign a structured product reference before creating a Live Photo task.')
    const existing = await livePhotoRepo.get(id)
    if (!existing) throw new Error('Please generate or assign a structured product reference before creating a Live Photo task.')
    const current = ensureAutoFlowStatus(existing)
    const next = await livePhotoRepo.upsert({
      ...existing,
      heldForNextBatch: undefined,
      waitingShot: undefined,
      autoFlowStatus: {
        ...current,
        paused: false,
        status: existing.packagingStatus === 'completed' ? 'done' : 'idle',
      },
      updatedAt: now(),
    })
    if (next.packagingStatus !== 'completed') {
      enqueueLivePhotoAutoFlow(
        next,
        input.motionTemplate || (next.sourceType === 'reference_replace' ? 'push_in' : 'ambient_sway'),
        'manual_resume',
        { bypassCooldown: true },
      )
    }
    return next
  },

  async continueWithVideo(input: { id: string; motionTemplate?: LivePhotoMotionTemplate }) {
    const id = String(input.id || '').trim()
    if (!id) throw new Error('Live Photo item id is required')
    const existing = await livePhotoRepo.get(id)
    if (!existing) throw new Error('Live Photo item not found')
    const current = ensureAutoFlowStatus(existing)
    const reason = String(current.lastError || existing.error || '').trim()
    const retryLimit = Number(current.retryLimit || 0)
    const retryCount = resolveLivePhotoStageRetryCount({
      stage: 'image',
      retryCount: current.retryCount,
      imageRetryCount: current.imageRetryCount,
      videoRetryCount: current.videoRetryCount,
    })
    if (current.failedStage === 'video' || current.retryScope === 'video' || !isLivePhotoImageValidationFailure(reason) || (current.imageRetryMode !== 'manual_once' && retryCount < retryLimit) || !current.paused) {
      throw new Error('This item is not paused after image validation retries')
    }
    const stillPath = String(existing.generatedStillPath || '').trim()
    if (!stillPath || !existsSync(stillPath)) throw new Error('The generated image is no longer available')
    const next = await livePhotoRepo.upsert({
      ...appendLivePhotoLogs(existing, [
        buildLivePhotoLog('[live-photo] image validation bypassed by user; continuing with video generation', 'info'),
      ]),
      packagingStatus: 'processing',
      error: undefined,
      autoFlowStatus: {
        ...current,
        paused: false,
        status: 'running',
        currentStage: 'video_generation',
        failedStage: undefined,
        retryScope: 'video',
        imageValidationBypassed: true,
        lastError: '',
      },
      workflow: patchWorkflow(
        patchWorkflow(existing.workflow, 'image_validation', 'image_validation', 'failed', reason),
        'video_generation',
        'video_generation',
        'running',
      ),
      updatedAt: now(),
    })
    enqueueLivePhotoAutoFlow(
      next,
      input.motionTemplate || (next.sourceType === 'reference_replace' ? 'push_in' : 'ambient_sway'),
      'manual_continue_with_video',
      { bypassCooldown: true },
    )
    return next
  },

  async remove(id: string) {
    return await livePhotoRepo.remove(String(id || '').trim())
  },
}
