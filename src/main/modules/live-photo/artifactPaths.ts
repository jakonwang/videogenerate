import type { LivePhotoItem, LivePhotoSubtitleOverlay, LivePhotoItemSummary, LivePhotoProductSnapshot, LivePhotoWorkflow, LivePhotoAutoFlowStatus, LivePhotoWorkflowStep } from './types'
import { livePhotoRoot, livePhotoDeps, ensureDir, buildLivePhotoLog } from './locateCache'
import { join } from 'node:path'
import { existsSync, statSync } from 'node:fs'
import { now } from './failureReasons'
import { resolveLivePhotoPhaseStartedAt } from '../../../shared/livePhotoProgress'
import { getAppPaths } from '../../lib/paths'
import { writeFile, copyFile } from 'node:fs/promises'
import { livePhotoRepo } from './repo'
import { LIVE_PHOTO_DEFAULT_RETRY_LIMIT } from './retryPolicy'

export function hydrateLivePhotoArtifactPaths<T extends LivePhotoItem>(item: T): T {
  const itemId = String(item?.id || '').trim()
  if (!itemId) return item
  const root = livePhotoRoot(itemId)
  const fallbackGeneratedStillPath = join(root, 'still.png')
  const fallbackMotionVideoPath = join(root, 'motion.mp4')
  const fallbackPreviewVideoPath = join(root, 'preview.mp4')
  const fallbackPosterPath = join(root, 'poster.jpg')
  const fallbackLivePhotoImagePath = join(root, 'live-photo.jpg')
  const fallbackLivePhotoVideoPath = join(root, 'live-photo.mov')
  const fallbackManifestPath = join(root, 'live-photo.json')
  const resolveArtifactPath = (currentPath: string | undefined, fallbackPath: string) => {
    const current = String(currentPath || '').trim()
    if (current && existsSync(current)) return current
    return existsSync(fallbackPath) ? fallbackPath : undefined
  }
  const resolveFirstExistingPath = (...candidates: Array<string | undefined>) => {
    for (const candidate of candidates) {
      const normalized = String(candidate || '').trim()
      if (normalized && existsSync(normalized)) return normalized
    }
    return undefined
  }
  const resolvedGeneratedStillPath = resolveArtifactPath(item.generatedStillPath, fallbackGeneratedStillPath)
  const resolvedMotionVideoPath = resolveArtifactPath(item.motionVideoPath, fallbackMotionVideoPath)
  const resolvedPreviewVideoPath = resolveArtifactPath(item.previewVideoPath, fallbackPreviewVideoPath)
  const resolvedLivePhotoImagePath = resolveArtifactPath(item.livePhotoImagePath, fallbackLivePhotoImagePath)
  const resolvedLivePhotoVideoPath = resolveArtifactPath(item.livePhotoVideoPath, fallbackLivePhotoVideoPath)
  return {
    ...item,
    generatedStillPath: resolvedGeneratedStillPath,
    motionVideoPath: resolvedMotionVideoPath,
    previewVideoPath: resolvedPreviewVideoPath,
    posterPath: resolveFirstExistingPath(item.posterPath, fallbackPosterPath, resolvedLivePhotoImagePath, resolvedGeneratedStillPath, item.referenceImagePath),
    livePhotoImagePath: resolvedLivePhotoImagePath,
    livePhotoVideoPath: resolvedLivePhotoVideoPath,
    packagingManifestPath: resolveArtifactPath(item.packagingManifestPath, fallbackManifestPath),
  }
}

export function getLivePhotoSubtitleTargetPath(item: LivePhotoItem) {
  return (
    [
      String(item.livePhotoVideoPath || '').trim(),
      String(item.previewVideoPath || '').trim(),
      String(item.motionVideoPath || '').trim(),
    ].find((candidate) => candidate && existsSync(candidate)) || ''
  )
}

export function getLivePhotoSubtitleOverlay(item: LivePhotoItem) {
  const overlay = item.subtitleOverlay
  if (!overlay || typeof overlay !== 'object') return undefined
  const subtitleOutputPath = String(overlay.subtitleOutputPath || '').trim()
  if (!subtitleOutputPath) return undefined
  return {
    active: Boolean(overlay.active),
    originalOutputPath: String(overlay.originalOutputPath || '').trim(),
    originalCoverImagePath: String(overlay.originalCoverImagePath || '').trim() || undefined,
    subtitleOutputPath,
    subtitleCoverImagePath: String(overlay.subtitleCoverImagePath || '').trim() || undefined,
    appliedAt: Number(overlay.appliedAt || 0) || now(),
  } satisfies LivePhotoSubtitleOverlay
}

export function getLivePhotoExportSourcePath(item: LivePhotoItem) {
  const subtitleOutputPath = String(item.subtitleOutputPath || '').trim()
  const overlaySubtitleOutputPath = String(item.subtitleOverlay?.subtitleOutputPath || '').trim()
  const subtitleSourcePath = subtitleOutputPath || overlaySubtitleOutputPath
  if (subtitleSourcePath) {
    return existsSync(subtitleSourcePath) ? subtitleSourcePath : ''
  }
  // 复刻分镜：视频就是复刻里的原片，导出原片；livePhotoVideoPath 是重新编码、补了黑边的版本
  if (item.sourceType === 'clone_shot') {
    const original = [String(item.cloneShotSnapshot?.videoPath || '').trim(), String(item.originalMotionVideoPath || '').trim()].find(
      (candidate) => candidate && existsSync(candidate),
    )
    if (original) return original
  }
  return (
    [
      String(item.livePhotoVideoPath || '').trim(),
      String(item.previewVideoPath || '').trim(),
      String(item.motionVideoPath || '').trim(),
    ].find((candidate) => candidate && existsSync(candidate)) || ''
  )
}

export function toLivePhotoItemSummary(item: LivePhotoItem): LivePhotoItemSummary {
  const hydrated = hydrateLivePhotoArtifactPaths(item)
  const overlay = getLivePhotoSubtitleOverlay(hydrated)
  const {
    logs: _logs,
    promptPreview: _promptPreview,
    imagePromptPreview: _imagePromptPreview,
    videoPromptPreview: _videoPromptPreview,
    videoPromptSent: _videoPromptSent,
    ...summary
  } = hydrated
  return {
    ...summary,
    subtitleOverlayActive: Boolean(overlay?.active),
    subtitleOriginalOutputPath: String(overlay?.originalOutputPath || '').trim() || '',
    subtitleOutputPath: String(overlay?.subtitleOutputPath || '').trim() || '',
    subtitleCoverImagePath: String(overlay?.subtitleCoverImagePath || '').trim() || undefined,
    subtitleAppliedAt: Number(overlay?.appliedAt || 0) || undefined,
    stageStartedAt: resolveLivePhotoPhaseStartedAt(hydrated),
  }
}

export function safeName(input: string, fallback: string) {
  const value = String(input || '')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '-')
    .replace(/\s+/g, ' ')
    .slice(0, 80)
  return value || fallback
}

export function safeExportName(input: string, fallback: string) {
  const value = String(input || '')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '-')
    .replace(/\s+/g, ' ')
    .slice(0, 48)
    .trim()
  return value || fallback
}

export function exportRoot() {
  return join(getAppPaths().dataDir, 'exports', 'live-photo')
}

export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** 下载失败属于临时问题（网关超时、限流、断网），远端结果还在，可以稍后再下 */
export class TransientDownloadError extends Error {
  readonly transient = true
}

export function isTransientDownloadStatus(status: number) {
  return status === 408 || status === 425 || status === 429 || status >= 500
}

/**
 * 下载远端结果到本地。平台的文件服务器偶尔返回 502/504 或断流（2026-11-26 小扳手 CDN 504 导致成片被判失败），
 * 所以临时错误重试几次；仍失败抛 TransientDownloadError，调用方应当「稍后再下」而不是判任务失败。
 */
export async function downloadUrlToFile(input: { url: string; filePath: string }) {
  const delays = livePhotoDeps.downloadRetryDelaysMs ?? [2000, 6000, 15000]
  let lastError: unknown
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, delays[attempt - 1]))
    try {
      const res = await fetch(input.url, { signal: AbortSignal.timeout(180_000) })
      if (!res.ok) {
        const message = `Download failed HTTP ${res.status}: ${input.url}`
        if (!isTransientDownloadStatus(res.status)) throw new Error(message)
        lastError = new TransientDownloadError(message)
        continue
      }
      const buffer = Buffer.from(await res.arrayBuffer())
      if (!buffer.length) {
        lastError = new TransientDownloadError(`Download returned empty body: ${input.url}`)
        continue
      }
      await writeFile(input.filePath, buffer)
      return input.filePath
    } catch (error) {
      if (error instanceof Error && !(error instanceof TransientDownloadError) && /^Download failed HTTP/.test(error.message)) throw error
      lastError = error instanceof TransientDownloadError ? error : new TransientDownloadError(`Download interrupted: ${String((error as Error)?.message || error)} ${input.url}`)
    }
  }
  throw lastError
}

/** 远端已出结果但下载暂时失败：当作「还在等」，下次轮询再下，不计入生成失败 */
export function isTransientDownloadFailure(error: unknown) {
  if (error instanceof TransientDownloadError) return true
  const message = String((error as Error)?.message || error || '')
  return /Download failed HTTP (408|425|429|5\d\d)\b|Download interrupted|fetch failed|ECONNRESET|ETIMEDOUT|socket hang up/i.test(message)
}

export async function renderPosterFromVideo(input: { videoPath: string; posterPath: string }) {
  await livePhotoDeps.runFfmpeg({
    args: ['-y', '-ss', '0.3', '-i', input.videoPath, '-frames:v', '1', input.posterPath],
  })
}

/** 已确认 ffmpeg 读不了的视频（按 路径+大小+修改时间 记），避免每次刷新列表都重跑一遍 ffmpeg */
const unreadablePosterSources = new Set<string>()

function posterSourceKey(videoPath: string) {
  try {
    const stat = statSync(videoPath)
    return `${videoPath}|${stat.size}|${stat.mtimeMs}`
  } catch {
    return videoPath
  }
}

export async function backfillMissingPosterArtifact(item: LivePhotoItem, logMessage: string) {
  const root = livePhotoRoot(item.id)
  const posterPath = join(root, 'poster.jpg')
  if (existsSync(posterPath)) {
    if (String(item.posterPath || '').trim() === posterPath) return item
    return await livePhotoRepo.upsert({
      ...item,
      posterPath,
      updatedAt: now(),
    })
  }

  const hydrated = hydrateLivePhotoArtifactPaths(item)
  const hasGeneratedArtifact = Boolean(
    String(hydrated.livePhotoVideoPath || '').trim() ||
      String(hydrated.previewVideoPath || '').trim() ||
      String(hydrated.motionVideoPath || '').trim() ||
      String(hydrated.livePhotoImagePath || '').trim() ||
      String(hydrated.generatedStillPath || '').trim(),
  )
  if (!hasGeneratedArtifact) return item
  const sourceVideoPaths = [
    ...new Set([
      String(hydrated.livePhotoVideoPath || '').trim(),
      String(hydrated.previewVideoPath || '').trim(),
      String(hydrated.motionVideoPath || '').trim(),
    ]),
  ].filter((candidate) => candidate && existsSync(candidate))
  const sourceImagePath =
    [
      String(hydrated.livePhotoImagePath || '').trim(),
      String(hydrated.generatedStillPath || '').trim(),
    ].find((candidate) => candidate && existsSync(candidate) && /\.jpe?g$/i.test(candidate)) || ''

  if (!sourceVideoPaths.length && !sourceImagePath) return item

  // 补封面只是锦上添花：视频文件坏了（下载没下完、moov atom 缺失）不能让整个列表/启动流程报错。
  // 逐个视频试，都不行再用图片；全失败就原样返回，下次文件变了再试。
  try {
    await ensureDir(root)
    for (const videoPath of sourceVideoPaths) {
      const key = posterSourceKey(videoPath)
      if (unreadablePosterSources.has(key)) continue
      try {
        await renderPosterFromVideo({ videoPath, posterPath })
        if (existsSync(posterPath)) break
      } catch (error) {
        unreadablePosterSources.add(key)
        console.warn(`[live-photo] poster backfill skipped unreadable video ${videoPath}: ${String((error as Error)?.message || error).split('\n')[0]}`)
      }
    }
    if (!existsSync(posterPath) && sourceImagePath) await copyFile(sourceImagePath, posterPath)
  } catch (error) {
    console.warn(`[live-photo] poster backfill failed for ${item.id}: ${String((error as Error)?.message || error).split('\n')[0]}`)
    return item
  }

  if (!existsSync(posterPath)) return item

  return await livePhotoRepo.upsert({
    ...item,
    posterPath,
    logs: [
      ...(Array.isArray(item.logs) ? item.logs : []),
      buildLivePhotoLog(logMessage),
    ].slice(-200),
    updatedAt: now(),
  })
}

export async function normalizePreviewVideo(input: { sourceVideoPath: string; outputPath: string }) {
  await livePhotoDeps.runFfmpeg({
    args: [
      '-y',
      '-i',
      input.sourceVideoPath,
      '-t',
      '6',
      '-vf',
      'scale=720:-2:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2:black,fps=30',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-an',
      input.outputPath,
    ],
  })
}

export function buildReferencePromptPreview(input: { product: LivePhotoProductSnapshot; referenceImagePath: string }) {
  return {
    title: 'Reference Replace Lock',
    instructions: [
      'Keep the same person identity, pose, framing, scene layout, lighting direction, and camera angle.',
      'Replace only the original product with the selected product.',
      `Use selected product "${input.product.name}" as the only valid product identity source.`,
      `Reference image path: ${input.referenceImagePath}`,
    ],
  }
}

export function defaultWorkflowStepStatus() {
  return {
    status: 'idle' as const,
    updatedAt: now(),
    error: '',
  }
}

export function buildDefaultWorkflow(): LivePhotoWorkflow {
  return {
    currentStep: 'queued',
    stepStatus: {
      queued: { status: 'running', updatedAt: now() },
      image_generation: defaultWorkflowStepStatus(),
      image_validation: defaultWorkflowStepStatus(),
      video_generation: defaultWorkflowStepStatus(),
      live_photo_packaging: defaultWorkflowStepStatus(),
      completed: defaultWorkflowStepStatus(),
    },
    updatedAt: now(),
  }
}

export function buildDefaultAutoFlowStatus(): LivePhotoAutoFlowStatus {
  return {
    enabled: true,
    status: 'idle',
    retryLimit: LIVE_PHOTO_DEFAULT_RETRY_LIMIT,
    retryCount: 0,
    imageRetryCount: 0,
    videoRetryCount: 0,
    currentStage: 'queued',
    lastError: '',
  }
}

export function ensureAutoFlowStatus(item: LivePhotoItem) {
  const current = item.autoFlowStatus || buildDefaultAutoFlowStatus()
  item.autoFlowStatus = {
    enabled: current.enabled !== false,
    status:
      current.status === 'running' ||
      current.status === 'done' ||
      current.status === 'failed_retryable' ||
      current.status === 'failed_terminal'
        ? current.status
        : 'idle',
    paused: Boolean(current.paused),
    imageRetryMode: current.imageRetryMode === 'manual_once' ? 'manual_once' : 'auto',
    retryLimit: Math.max(0, Math.min(20, Math.floor(Number(current.retryLimit ?? LIVE_PHOTO_DEFAULT_RETRY_LIMIT) || 0))),
    retryCount: Math.max(0, Number(current.retryCount ?? 0) || 0),
    imageRetryCount: Math.max(0, Number(current.imageRetryCount ?? current.retryCount ?? 0) || 0),
    videoRetryCount: Math.max(0, Number(current.videoRetryCount ?? 0) || 0),
    failedStage: current.failedStage === 'video' ? 'video' : current.failedStage === 'image' ? 'image' : undefined,
    retryScope: current.retryScope === 'video' ? 'video' : current.retryScope === 'image' ? 'image' : undefined,
    currentStage: current.currentStage || 'queued',
    lastStartedAt: Number(current.lastStartedAt ?? 0) || undefined,
    lastCompletedAt: Number(current.lastCompletedAt ?? 0) || undefined,
    lastError: String(current.lastError || '').trim() || '',
  }
  return item.autoFlowStatus
}

export function patchAutoFlowStatus(
  item: LivePhotoItem,
  currentStage: LivePhotoWorkflowStep,
  status: LivePhotoAutoFlowStatus['status'],
  error = '',
) {
  const current = ensureAutoFlowStatus(item)
  item.autoFlowStatus = {
    ...current,
    status,
    currentStage,
    lastStartedAt: status === 'running' ? now() : current.lastStartedAt,
    lastCompletedAt: status === 'done' ? now() : current.lastCompletedAt,
    lastError: status === 'failed_retryable' || status === 'failed_terminal' ? String(error || '').trim() : '',
  }
  return item.autoFlowStatus
}

export function patchWorkflow(
  workflow: LivePhotoWorkflow | undefined,
  currentStep: LivePhotoWorkflowStep,
  step: LivePhotoWorkflowStep,
  status: 'idle' | 'running' | 'done' | 'failed',
  error = '',
): LivePhotoWorkflow {
  const base = workflow || buildDefaultWorkflow()
  return {
    ...base,
    currentStep,
    stepStatus: {
      ...base.stepStatus,
      [step]: {
        status,
        updatedAt: now(),
        error: status === 'failed' ? String(error || '') : '',
      },
    },
    updatedAt: now(),
  }
}
