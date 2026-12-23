import type { CloneShotVideoOutput, ShotSpec, CloneProject } from './types'
import { now, normalizeQualityMode } from './serviceUtils'
import { computeCloudClipHash, computePromptHash } from './cache'


export const AUTO_CLONE_VIDEO_RETRY_LIMIT = 2

export function isActiveShotVideoRemoteStatus(status?: string) {
  const normalized = String(status || '').trim().toLowerCase()
  return (
    normalized === 'submitting' ||
    normalized === 'remote_pending' ||
    normalized === 'remote_running'
  )
}

export function isStaleImageTaskId(value: unknown) {
  const taskId = String(value ?? '').trim().toLowerCase()
  if (!taskId) return false
  return taskId.startsWith('gpt_frame_') || taskId.startsWith('mj_')
}

export function resolveEffectiveVideoTaskId(taskId?: unknown, fallbackTaskId?: unknown) {
  const primary = String(taskId ?? '').trim()
  if (primary && !isStaleImageTaskId(primary)) return primary
  const fallback = String(fallbackTaskId ?? '').trim()
  if (fallback && !isStaleImageTaskId(fallback)) return fallback
  return ''
}

export function sanitizeVideoTaskId(value?: unknown) {
  const taskId = String(value ?? '').trim()
  if (!taskId || isStaleImageTaskId(taskId)) return undefined
  return taskId
}

export function looksLikeImageProvider(value: unknown) {
  const provider = String(value ?? '').trim().toLowerCase()
  if (!provider) return false
  return provider.includes('image') || provider === 'openai'
}

export function looksLikeImageModel(value: unknown) {
  const model = String(value ?? '').trim().toLowerCase()
  if (!model) return false
  return model.includes('image') || model.includes('dall-e') || model.includes('/edit')
}

export function hasInvalidVideoTaskMapping(output: CloneShotVideoOutput, shot: ShotSpec) {
  const effectiveTaskId = resolveEffectiveVideoTaskId(output.taskId, shot.generatedTaskId)
  if (effectiveTaskId) {
    return isStaleImageTaskId(effectiveTaskId)
  }
  return (
    isStaleImageTaskId(output.taskId) ||
    isStaleImageTaskId(shot.generatedTaskId)
  )
}

export function isRecoverableVideoStatus(status: unknown) {
  return ['idle', 'submitting', 'remote_pending', 'remote_running', 'remote_succeeded_pending_download', 'downloading', 'failed_retryable', 'failed_terminal', 'creating', 'generating', 'polling_timeout', 'failed'].includes(String(status ?? '').toLowerCase())
}

export function isCloudTerminalFailure(status: unknown) {
  return ['failed', 'error', 'cancelled', 'canceled', 'expired'].includes(String(status ?? '').toLowerCase())
}

export function isMissingRemoteVideoTask(input: { errorMessage?: string; raw?: any }) {
  const message = String(input.errorMessage || input.raw?.error || input.raw?.message || input.raw?.terminalError || '').trim()
  return /task_not_exist/i.test(message)
}

export function ai666PollingTimeoutMessage() {
  return '本地等待超时，但云端视频任务可能仍在生成或已完成，可继续查询，不会重新扣费生成。'
}

export function videoPollingTimeoutMessage(providerName = '视频平台') {
  return `本地等待超时，但 ${providerName} 云端任务可能仍在生成或已完成，可继续查询，不会重新扣费生成。`
}

export function hasReachedShotVideoRetryLimit(retryCount: unknown, limit = AUTO_CLONE_VIDEO_RETRY_LIMIT) {
  return Number(retryCount ?? 0) >= Math.max(0, Number(limit || 0))
}

export function resolveShotVideoRemoteUrl(output: Partial<CloneShotVideoOutput> | undefined) {
  const remoteRaw = (output?.remoteRaw ?? {}) as Record<string, any>
  const remoteRawData =
    remoteRaw?.data && typeof remoteRaw.data === 'object' ? (remoteRaw.data as Record<string, any>) : {}
  const remoteResult =
    remoteRaw?.result && typeof remoteRaw.result === 'object' ? (remoteRaw.result as Record<string, any>) : {}
  const remoteOutput =
    remoteRaw?.output && typeof remoteRaw.output === 'object' ? (remoteRaw.output as Record<string, any>) : {}
  const remoteRawMetadata =
    remoteRaw?.metadata && typeof remoteRaw.metadata === 'object' ? (remoteRaw.metadata as Record<string, any>) : {}
  const remoteRawDataMetadata =
    remoteRawData?.metadata && typeof remoteRawData.metadata === 'object' ? (remoteRawData.metadata as Record<string, any>) : {}
  const remoteResultMetadata =
    remoteResult?.metadata && typeof remoteResult.metadata === 'object' ? (remoteResult.metadata as Record<string, any>) : {}
  const remoteOutputMetadata =
    remoteOutput?.metadata && typeof remoteOutput.metadata === 'object' ? (remoteOutput.metadata as Record<string, any>) : {}
  return String(
    output?.videoUrl ||
      remoteRaw?.video_url ||
      remoteRawData?.video_url ||
      remoteRaw?.videoUrl ||
      remoteRawData?.videoUrl ||
      remoteRaw?.url ||
      remoteRawData?.url ||
      remoteRaw?.outputUrl ||
      remoteRaw?.output_url ||
      remoteRawData?.outputUrl ||
      remoteRawData?.output_url ||
      remoteRaw?.output?.url ||
      remoteRawData?.output?.url ||
      remoteRawMetadata?.video_url ||
      remoteRawMetadata?.videoUrl ||
      remoteRawMetadata?.url ||
      remoteRawDataMetadata?.video_url ||
      remoteRawDataMetadata?.videoUrl ||
      remoteRawDataMetadata?.url ||
      remoteResult?.video_url ||
      remoteResult?.videoUrl ||
      remoteResult?.url ||
      remoteResultMetadata?.video_url ||
      remoteResultMetadata?.videoUrl ||
      remoteResultMetadata?.url ||
      remoteOutput?.video_url ||
      remoteOutput?.videoUrl ||
      remoteOutput?.url ||
      remoteOutputMetadata?.video_url ||
      remoteOutputMetadata?.videoUrl ||
      remoteOutputMetadata?.url ||
      '',
  ).trim()
}

export function classifyShotVideoFailure(input: {
  status?: string
  taskId?: string
  error?: string
  videoUrl?: string
}) {
  const status = String(input.status || '').trim().toLowerCase()
  const taskId = String(input.taskId || '').trim()
  const error = String(input.error || '').trim()
  const hasVideoUrl = Boolean(String(input.videoUrl || '').trim())
  if (!taskId && (status === 'failed' || status === 'failed_terminal' || error.includes('缺少可继续查询的 taskId'))) {
    return 'missing_task'
  }
  if (status === 'downloading' && hasVideoUrl) {
    return 'download_pending'
  }
  if (status === 'polling_timeout' || status === 'failed_retryable' || error.includes('本地等待超时')) {
    return 'remote_timeout'
  }
  if (status === 'remote_running') {
    return 'remote_running'
  }
  if ((status === 'failed' || status === 'failed_retryable') && hasVideoUrl) {
    return 'download_failed'
  }
  if ((status === 'failed' || status === 'failed_terminal') && taskId) {
    return 'remote_failed'
  }
  if (status === 'failed' || status === 'failed_terminal') {
    return 'local_failed'
  }
  return 'unknown'
}

export function computeShotVideoSubmissionFingerprint(input: {
  project?: CloneProject
  shot: ShotSpec
  firstFramePath: string
  lastFramePath?: string
  provider: string
  model: string
  requestCapability: CloneShotVideoOutput['requestCapability']
}) {
  const explicitVideoSize = resolveShotRequestedVideoSize(input.project, input.shot)
  return computeCloudClipHash({
    promptHash: computePromptHash({
      shot: input.shot,
      productRefs: input.shot.productReferenceImagePaths ?? [],
      productDescription: [
        String((input.shot as any).productIdentityText || '').trim(),
        input.provider,
        String(input.requestCapability || '').trim(),
      ]
        .filter(Boolean)
        .join('|'),
      model: input.model,
      qualityMode: normalizeQualityMode(input.shot.qualityMode),
    }),
    firstFrame: String(input.firstFramePath || '').trim(),
    lastFrame: String(input.lastFramePath || input.firstFramePath || '').trim(),
    model: input.model,
    duration: Number(input.shot.durationSec || 0),
    aspectRatio: resolveProjectVideoAspectRatio(input.project, input.shot),
    resolution: `${explicitVideoSize || '720p'}|${input.provider}|${String(input.requestCapability || '').trim()}`,
  })
}

/** 这几个提交时的写法，任一个和当初一样就是同一份要求；没记过当初交的是什么，也算变了（不能拿回旧画面） */
export function shotVideoRequestChanged(input: { project: CloneProject; shot: ShotSpec; output: Partial<CloneShotVideoOutput>; firstFramePath: string; lastFramePaths: string[]; model: string }) {
  const sent = String(input.output.submissionFingerprint || '').trim()
  if (!sent || !input.firstFramePath) return true
  return ![input.firstFramePath, ...input.lastFramePaths].some((lastFramePath) => (['video_image_to_video', 'video_start_end_to_video'] as const).some((requestCapability) =>
    computeShotVideoSubmissionFingerprint({ project: input.project, shot: input.shot, firstFramePath: input.firstFramePath, lastFramePath, provider: 'apifox_hub', model: input.model, requestCapability }) === sent))
}

export function isShotVideoSubmissionLocked(
  output: Partial<CloneShotVideoOutput> | undefined,
  fingerprint?: string,
  currentTime = now(),
) {
  if (!output) return false
  const status = String(output.status || '').trim().toLowerCase()
  if (status !== 'creating' && status !== 'submitting') return false
  const lockedUntil = Number(output.submissionLockedUntil ?? 0)
  if (!lockedUntil || lockedUntil <= currentTime) return false
  if (fingerprint && String(output.submissionFingerprint || '').trim() && String(output.submissionFingerprint).trim() !== fingerprint) {
    return false
  }
  return true
}

export function buildShotVideoCreatingLockReason(output?: Partial<CloneShotVideoOutput>) {
  const lockedUntil = Number(output?.submissionLockedUntil ?? 0)
  if (lockedUntil > now()) {
    return `[submit_locked] 当前分镜视频任务已提交，等待任务号回写中，锁定至 ${new Date(lockedUntil).toISOString()}`
  }
  return '[submit_locked] 当前分镜视频任务正在提交中，等待任务号回写，不重复创建'
}

export function normalizeXibapiVideoSize(size: unknown): '1280x720' | '720x1280' | '1920x1080' | '1080x1920' | undefined {
  const value = String(size || '').trim()
  if (value === '1280x720' || value === '720x1280' || value === '1920x1080' || value === '1080x1920') return value
  return undefined
}

export function resolveShotRequestedVideoSize(
  project: CloneProject | undefined,
  shot: ShotSpec,
): '1280x720' | '720x1280' | '1920x1080' | '1080x1920' | undefined {
  return normalizeXibapiVideoSize(project?.blueprint?.renderHints?.resolution) || normalizeXibapiVideoSize((shot as any)?.resolution)
}

export function resolveProjectVideoAspectRatio(project: CloneProject | undefined, shot: ShotSpec): '9:16' | '16:9' {
  if (project?.blueprint?.renderHints?.aspectRatio === '16:9') return '16:9'
  if (project?.blueprint?.renderHints?.aspectRatio === '9:16') return '9:16'
  return shot.prompt?.aspectRatio === '16:9' ? '16:9' : '9:16'
}

export function isRetryableShotVideoFailure(status: string, error?: string, taskId?: string, videoUrl?: string) {
  const failureType = classifyShotVideoFailure({
    status,
    taskId: taskId || undefined,
    error,
    videoUrl,
  })
  return failureType === 'remote_timeout' || failureType === 'download_failed'
}

export function mapLegacyShotVideoStatus(input: {
  status?: string
  hasVideo: boolean
  hasTaskId: boolean
  hasVideoUrl: boolean
  error?: string
  remoteStatus?: string
}) {
  if (input.hasVideo) return 'done' as const
  const status = String(input.status || '').trim().toLowerCase()
  const remoteStatus = String(input.remoteStatus || '').trim().toLowerCase()
  const remoteSucceeded = input.hasVideoUrl && ['succeeded', 'success', 'completed', 'done', 'finished'].includes(remoteStatus)
  if (!status || status === 'idle') {
    if (String(input.error || '').trim()) return input.hasTaskId ? ('failed_retryable' as const) : ('failed_terminal' as const)
    return input.hasTaskId ? ('remote_running' as const) : ('idle' as const)
  }
  if (status === 'creating') return 'submitting' as const
  if (status === 'submitting') return 'submitting' as const
  if (status === 'generating') return input.hasTaskId ? ('remote_pending' as const) : ('submitting' as const)
  if (status === 'remote_pending') return 'remote_pending' as const
  if (status === 'remote_running') return 'remote_running' as const
  if (status === 'remote_succeeded_pending_download') return input.hasVideoUrl ? ('remote_succeeded_pending_download' as const) : ('failed_retryable' as const)
  if (status === 'downloading') return input.hasVideoUrl ? ('downloading' as const) : ('failed_retryable' as const)
  if (status === 'polling_timeout') return input.hasTaskId ? ('failed_retryable' as const) : ('failed_terminal' as const)
  if (status === 'done') return input.hasVideo ? ('done' as const) : input.hasVideoUrl ? ('remote_succeeded_pending_download' as const) : ('failed_retryable' as const)
  if ((status === 'failed_retryable' || status === 'failed' || status === 'polling_timeout') && remoteSucceeded) {
    return 'remote_succeeded_pending_download' as const
  }
  if (status === 'failed') return isRetryableShotVideoFailure(status, input.error, input.hasTaskId ? 'task' : '', input.hasVideoUrl ? 'url' : '') ? 'failed_retryable' as const : 'failed_terminal' as const
  if (status === 'failed_retryable') return 'failed_retryable' as const
  if (status === 'failed_terminal') return 'failed_terminal' as const
  if (status === 'pending') return input.hasTaskId ? ('remote_running' as const) : ('idle' as const)
  return input.hasTaskId ? ('remote_running' as const) : ('idle' as const)
}

export function hasSucceededRemoteVideoResult(output: Partial<CloneShotVideoOutput> | undefined) {
  const remoteRaw = (output?.remoteRaw ?? {}) as Record<string, any>
  const remoteRawData = remoteRaw?.data && typeof remoteRaw.data === 'object' ? (remoteRaw.data as Record<string, any>) : {}
  const remoteStatus = String(output?.remoteStatus || remoteRaw?.status || remoteRawData?.status || '').trim().toLowerCase()
  const hasVideoUrl = Boolean(resolveShotVideoRemoteUrl(output))
  return hasVideoUrl && ['succeeded', 'success', 'completed', 'done', 'finished'].includes(remoteStatus)
}

export function isShotVideoAwaitingReplacementTask(output: Partial<CloneShotVideoOutput> | undefined) {
  const status = String(output?.status || '').trim().toLowerCase()
  return (
    (status === 'submitting' || status === 'remote_pending' || status === 'remote_running') &&
    Boolean(output?.previousTaskIds?.length) &&
    !Boolean(String(output?.taskId || '').trim())
  )
}

export function isSupersededShotVideoTaskBinding(input: {
  currentTaskId?: unknown
  activeTaskId?: unknown
  previousTaskIds?: unknown
}) {
  const currentTaskId = String(input.currentTaskId || '').trim()
  const activeTaskId = String(input.activeTaskId || '').trim()
  const previousTaskIds = Array.isArray(input.previousTaskIds)
    ? input.previousTaskIds.map((item) => String(item || '').trim()).filter(Boolean)
    : []
  if (!currentTaskId || !activeTaskId) return false
  if (currentTaskId === activeTaskId) return false
  return previousTaskIds.includes(currentTaskId)
}
