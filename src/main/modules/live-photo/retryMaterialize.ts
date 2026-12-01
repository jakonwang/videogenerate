import type { LivePhotoItem, LivePhotoWorkflowStep, LivePhotoCloneShotSnapshot, LivePhotoMotionTemplate, LivePhotoProductSnapshot } from './types'
import { ensureAutoFlowStatus, patchWorkflow, safeName, renderPosterFromVideo, normalizePreviewVideo } from './artifactPaths'
import { resolveLivePhotoStage } from './retryPolicy'
import { livePhotoRoot, appendLivePhotoLogs, buildLivePhotoLog, ensureDir } from './locateCache'
import { join, extname, basename } from 'node:path'
import { existsSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { livePhotoRepo } from './repo'
import { now } from './failureReasons'
import { replaceWithLink } from './linkFile'
import { copyMotionSourceVideo, writeLivePhotoVideoPreservingSource } from './previews'
import { generateAiMotionVideoFromStill } from './videoPrompts'

export const LIVE_PHOTO_IMAGE_REMOTE_RETRY_MS = 1_000

export const LIVE_PHOTO_VIDEO_REMOTE_RETRY_MS = 5_000

export function canResumeLivePhotoAutoFlow(item: LivePhotoItem) {
  const autoFlow = ensureAutoFlowStatus(item)
  if (!autoFlow.enabled) return false
  if (autoFlow.paused) return false
  if (item.packagingStatus === 'completed') return false
  if (autoFlow.status === 'failed_terminal') return false
  const hasRemoteTask = Boolean(String(item.imageTaskId || '').trim() || String(item.videoTaskId || '').trim())
  if (autoFlow.status === 'running' && !hasRemoteTask) return false
  if (!['idle', 'running', 'failed_retryable'].includes(autoFlow.status)) return false
  return item.sourceType === 'reference_replace' || item.sourceType === 'clone_shot'
}

export function shouldUpgradeFailedItemToTerminal(item: LivePhotoItem) {
  const autoFlow = ensureAutoFlowStatus(item)
  if (item.packagingStatus !== 'failed') return false
  if (autoFlow.status !== 'failed_retryable') return false
  if (String(item.videoTaskId || '').trim()) return true
  return false
}

export function resolveLivePhotoFailureStage(item: LivePhotoItem, fallback: LivePhotoWorkflowStep): LivePhotoWorkflowStep {
  const explicitStage = resolveLivePhotoStage({
    failedStage: item.autoFlowStatus?.failedStage,
    currentStage: item.autoFlowStatus?.currentStage || fallback,
    imageTaskId: item.imageTaskId,
    videoTaskId: item.videoTaskId,
  })
  if (explicitStage === 'video') return 'video_generation'
  if (explicitStage === 'image') return 'image_generation'
  return fallback
}

export function resolveLivePhotoRemoteRetryDelayMs(stage: LivePhotoWorkflowStep) {
  return stage === 'image_generation'
    ? LIVE_PHOTO_IMAGE_REMOTE_RETRY_MS
    : LIVE_PHOTO_VIDEO_REMOTE_RETRY_MS
}

export function readExistingMaterializedArtifacts(itemId: string) {
  const root = livePhotoRoot(itemId)
  const livePhotoImagePath = join(root, 'live-photo.jpg')
  const livePhotoVideoPath = join(root, 'live-photo.mov')
  const previewVideoPath = join(root, 'preview.mp4')
  const posterPath = join(root, 'poster.jpg')
  const packagingManifestPath = join(root, 'live-photo.json')
  const motionVideoPath = existsSync(join(root, 'motion.mp4'))
    ? join(root, 'motion.mp4')
    : existsSync(join(root, 'motion.mov'))
      ? join(root, 'motion.mov')
      : undefined
  const generatedStillPath = existsSync(join(root, 'still.jpg'))
    ? join(root, 'still.jpg')
    : existsSync(join(root, 'still.png'))
      ? join(root, 'still.png')
      : undefined

  if (
    !existsSync(livePhotoImagePath) ||
    !existsSync(livePhotoVideoPath) ||
    !existsSync(previewVideoPath) ||
    !existsSync(packagingManifestPath)
  ) {
    return null
  }

  return {
    generatedStillPath,
    motionVideoPath,
    livePhotoImagePath,
    livePhotoVideoPath,
    previewVideoPath,
    posterPath: existsSync(posterPath) ? posterPath : undefined,
    packagingManifestPath,
    packagingStatus: 'completed' as const,
    error: undefined,
  }
}

/**
 * 删旧的成品文件。Windows 上正在软件里播放的视频是锁着的，删不掉会让整个重做失败
 * （2026-11-28 用户连点 5 次「换一张图重做」都没反应），这里多试几次，还删不掉就跳过——后面会写新文件覆盖。
 */
export async function removeLivePhotoArtifact(path: string) {
  try {
    await rm(path, { force: true, maxRetries: 5, retryDelay: 200 })
  } catch (error) {
    console.warn('[live-photo] could not remove old artifact, keeping it', path, (error as Error)?.message || error)
  }
}

export async function clearMaterializedArtifactsForImageRetry(itemId: string) {
  const root = livePhotoRoot(itemId)
  await Promise.all(
    [
      'still.jpg',
      'still.png',
      'poster.jpg',
      'preview.mp4',
      'live-photo.jpg',
      'live-photo.mov',
      'live-photo.json',
      'motion.mp4',
      'motion.mov',
    ].map((fileName) => removeLivePhotoArtifact(join(root, fileName))),
  )
}

export async function clearMaterializedArtifactsForVideoRetry(itemId: string) {
  const root = livePhotoRoot(itemId)
  await Promise.all(
    [
      'poster.jpg',
      'preview.mp4',
      'live-photo.jpg',
      'live-photo.mov',
      'live-photo.json',
      'motion.mp4',
      'motion.mov',
    ].map((fileName) => removeLivePhotoArtifact(join(root, fileName))),
  )
}

export async function restoreCompletedMaterializedItem(item: LivePhotoItem, logMessage: string) {
  const materialized = readExistingMaterializedArtifacts(item.id)
  if (!materialized) return null
  return await livePhotoRepo.upsert({
    ...appendLivePhotoLogs(item, [
      buildLivePhotoLog(logMessage, 'success'),
      buildLivePhotoLog('[live-photo] task completed', 'success'),
    ]),
    ...materialized,
    packagingStatus: 'completed',
    error: undefined,
    videoTaskId: undefined,
    videoTaskProvider: undefined,
    videoTaskModel: undefined,
    videoTaskBaseUrl: undefined,
    videoTaskEndpointStyle: undefined,
    autoFlowStatus: {
      ...ensureAutoFlowStatus(item),
      status: 'done',
      currentStage: 'completed',
      lastCompletedAt: now(),
      lastError: '',
    },
    workflow: patchWorkflow(
      patchWorkflow(item.workflow, 'live_photo_packaging', 'live_photo_packaging', 'done'),
      'completed',
      'completed',
      'done',
    ),
    updatedAt: now(),
  })
}

export function shouldForceTerminalLivePhotoFailure(stage: LivePhotoWorkflowStep, reason: string) {
  if (String(reason || '').includes('[remote_pending]')) return false
  if (String(reason || '').includes('[replacement_region_required]')) return true
  // 参考图本身不合适，重试也一样：直接停，让用户换图
  if (String(reason || '').includes('[reference_unsuitable]')) return true
  return stage === 'video_generation'
}

export function isLivePhotoImageValidationFailure(reason: string) {
  return String(reason || '').includes('[image_validation_failed]')
}

export function classifyLivePhotoQualityFailures(hardFailures: string[]) {
  const text = hardFailures.join(' ').toLowerCase()
  const categories: string[] = []
  if (text.includes('outside_scene_drift') || text.includes('scene_preservation') || text.includes('scene drift')) {
    categories.push('[scene_drift]')
  }
  if (text.includes('output_canvas_mismatch')) {
    categories.push('[output_canvas_mismatch]')
  }
  if (text.includes('scene_interaction')) {
    categories.push('[scene_interaction_error]')
  }
  if (
    text.includes('product_structure') ||
    text.includes('ring_structure') ||
    text.includes('attachment') ||
    text.includes('geometry') ||
    text.includes('wrong product')
  ) {
    categories.push('[product_structure_error]')
  }
  if (
    text.includes('cropped') ||
    text.includes('cut off') ||
    text.includes('partial product') ||
    text.includes('missing ring band') ||
    text.includes('missing shank') ||
    text.includes('ring head only')
  ) {
    categories.push('[product_cropped]')
  }
  return categories.join(' ')
}

export function resolveShotLabel(input: { shotId: string; shot?: any }) {
  const role = String(input.shot?.scriptRole || input.shot?.role || '').trim()
  const text = String(input.shot?.scriptText || input.shot?.narrationText || '').trim()
  return safeName([role, text].filter(Boolean).join(' - '), input.shotId)
}

export function pickCloneShotMedia(project: any, shotId: string): LivePhotoCloneShotSnapshot {
  const shot = Array.isArray(project?.blueprint?.shots) ? project.blueprint.shots.find((item: any) => item?.id === shotId) : null
  const frame = Array.isArray(project?.storyboardFrames) ? project.storyboardFrames.find((item: any) => item?.shotId === shotId) : null
  const output = Array.isArray(project?.shotVideoOutputs) ? project.shotVideoOutputs.find((item: any) => item?.shotId === shotId) : null
  const imagePath = String(frame?.imagePath || '').trim() || undefined
  const videoPath = String(output?.videoPath || output?.localPath || '').trim() || undefined
  if (!imagePath && !videoPath) throw new Error(`Shot ${shotId} does not have storyboard frame or shot video`)
  return {
    shotId,
    shotLabel: resolveShotLabel({ shotId, shot }),
    imagePath,
    videoPath,
  }
}

export async function materializeItem(input: {
  item: LivePhotoItem
  stillSourcePath: string
  videoSourcePath?: string
  motionTemplate: LivePhotoMotionTemplate
  product?: LivePhotoProductSnapshot
}) {
  const root = livePhotoRoot(input.item.id)
  await ensureDir(root)
  const stillPath = join(root, `still${extname(input.stillSourcePath) || '.jpg'}`)
  const posterPath = join(root, 'poster.jpg')
  const previewVideoPath = join(root, 'preview.mp4')
  const liveImagePath = join(root, 'live-photo.jpg')
  const liveVideoPath = join(root, 'live-photo.mov')
  const manifestPath = join(root, 'live-photo.json')
  await replaceWithLink(input.stillSourcePath, stillPath, livePhotoRoot(''))

  let originalMotionVideoPath = String(input.videoSourcePath || '').trim()
  let motionVideoPath = input.videoSourcePath ? join(root, `motion${extname(input.videoSourcePath) || '.mp4'}`) : join(root, 'motion.mp4')
  if (input.videoSourcePath) {
    await copyMotionSourceVideo({ sourceVideoPath: input.videoSourcePath, outputPath: motionVideoPath })
  } else {
    const generatedVideoPath = await generateAiMotionVideoFromStill({
      item: input.item,
      product: input.product,
      stillPath,
      outputDir: join(root, 'generated-video'),
      template: input.motionTemplate,
    })
    originalMotionVideoPath = generatedVideoPath
    motionVideoPath = join(root, `motion${extname(generatedVideoPath) || '.mp4'}`)
    await copyMotionSourceVideo({ sourceVideoPath: generatedVideoPath, outputPath: motionVideoPath })
  }

  await renderPosterFromVideo({ videoPath: motionVideoPath, posterPath })
  await replaceWithLink(stillPath, liveImagePath, livePhotoRoot(''))
  await writeLivePhotoVideoPreservingSource({ sourceVideoPath: motionVideoPath, outputPath: liveVideoPath })
  await writeFile(
    manifestPath,
    JSON.stringify(
      {
        itemId: input.item.id,
        type: 'apple_live_photo_manifest',
        image: basename(liveImagePath),
        video: basename(liveVideoPath),
      },
      null,
      2,
    ),
    'utf-8',
  )
  await normalizePreviewVideo({ sourceVideoPath: motionVideoPath, outputPath: previewVideoPath })

  return {
    generatedStillPath: stillPath,
    originalMotionVideoPath: originalMotionVideoPath || undefined,
    motionVideoPath,
    livePhotoImagePath: liveImagePath,
    livePhotoVideoPath: liveVideoPath,
    packagingManifestPath: manifestPath,
    previewVideoPath,
    posterPath,
    packagingStatus: 'completed' as const,
    error: undefined,
  }
}
