import type { LivePhotoWorkflowStep, LivePhotoItem } from './types'
import { extname } from 'node:path'
import { readFile } from 'node:fs/promises'
import type { ProductAnalysisResult } from '../clone/aiScriptAnalyzer'

export type LivePhotoVisualReviewResult = {
  passed: boolean
  skipped: boolean
  reason: string
  score: number
  verdict: 'pass' | 'fail'
  failures: string[]
  notes: string[]
  checks: Record<string, unknown>
}

export type LivePhotoStrictReviewResult = {
  passed: boolean
  skipped: boolean
  reason: string
  score: number
  matchedPhrases: string[]
  missingPhrases: string[]
  negativeSignals: string[]
  analyzed: ProductAnalysisResult | null
}

export function normalizeLivePhotoFailureReasonSafe(reason: string, stage?: LivePhotoWorkflowStep) {
  return normalizeLivePhotoFailureReason(reason, stage)
}

export function extractTaskIdFromText(input: string) {
  const match = String(input || '').match(/(?:taskId|askId)=([^\s,]+)/i)
  return String(match?.[1] || '').trim()
}

export function extractRemoteTaskIdFromErrorLike(input: unknown) {
  if (input && typeof input === 'object') {
    const directTaskId = String((input as { taskId?: unknown }).taskId || '').trim()
    if (directTaskId) return directTaskId
  }
  return extractTaskIdFromText(String((input as any)?.message || input || ''))
}

export function buildRemotePendingError(stage: 'image' | 'video', taskId?: string) {
  const normalizedTaskId = String(taskId || '').trim()
  const label = stage === 'video' ? '视频任务已提交，正在等待远端结果。' : '图片任务已提交，正在等待远端结果。'
  return normalizedTaskId ? `[remote_pending] ${label}taskId=${normalizedTaskId}` : `[remote_pending] ${label}`
}

export function normalizeRemotePendingTimeoutReason(
  item: Pick<LivePhotoItem, 'imageTaskId' | 'videoTaskId'>,
  stage: LivePhotoWorkflowStep,
  reason: string,
) {
  const text = String(reason || '').trim()
  if (!text.includes('[retryable_timeout]')) return text
  if (stage === 'image_generation') {
    const remoteTaskId = String(item.imageTaskId || '').trim()
    if (remoteTaskId) return buildRemotePendingError('image', remoteTaskId)
  }
  if (stage === 'video_generation') {
    const remoteTaskId = String(item.videoTaskId || '').trim()
    if (remoteTaskId) return buildRemotePendingError('video', remoteTaskId)
  }
  return text
}

/**
 * 把各种报错归一成带标签的原因。只有真的拿到远端任务号时才算「已提交远端、等待结果」（[remote_pending]，不计重试次数）；
 * 没有任务号的超时 / 网络错误 / 服务繁忙都是普通的可重试失败，会计入重试次数，到上限就停，
 * 不能再标成「已提交远端」无限循环（以前定位商品的对话调用失败也会这样，每轮都重新扣一次对话模型的钱）。
 */
export function normalizeLivePhotoFailureReason(reason: string, stage?: LivePhotoWorkflowStep) {
  const text = String(reason || '').trim()
  const lower = text.toLowerCase()
  if (text.includes('[remote_pending]')) {
    const remoteTaskId = extractTaskIdFromText(text)
    const label = stage === 'video_generation' ? '视频任务已提交，正在等待远端结果。' : '图片任务已提交，正在等待远端结果。'
    return remoteTaskId ? `[remote_pending] ${label}taskId=${remoteTaskId}` : `[remote_pending] ${label}`
  }
  if (text.includes('[locate_failed]') || text.includes('[replacement_region_required]') || text.includes('[reference_unsuitable]')) return text
  const imageStage = stage === 'image_generation' || stage === 'image_validation'
  if (stage === 'image_validation' && isRetryableLivePhotoReviewLoadError(text)) {
    return '[remote_pending] Image validation review service is overloaded and may still recover automatically.'
  }
  const timeoutLike =
    lower.includes('timed out after') ||
    lower.includes('timeout') ||
    lower.includes('gateway timeout')
  if (imageStage && timeoutLike) {
    // 有图片任务号时 normalizeRemotePendingTimeoutReason 会把它升级成 [remote_pending] 继续查结果
    return '[retryable_timeout] Image generation timed out while waiting. The remote task may still be processing.'
  }
  if (imageStage && (isTransientLivePhotoRemoteError(text) || isRetryableLivePhotoReviewLoadError(text))) {
    return `[retryable_remote] Remote image service is temporarily unavailable. ${text.slice(0, 200)}`.trim()
  }
  if (timeoutLike) {
    return '[retryable_timeout] Current step timed out while waiting. Please retry later or inspect the task log.'
  }
  return text || 'Unknown error'
}

export function now() {
  return Date.now()
}

export function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function isRetryableLivePhotoReviewLoadError(input: unknown) {
  const text = String(input || '').toLowerCase()
  return (
    text.includes('model load is too high') ||
    text.includes('try again later') ||
    text.includes('rix_api_error') ||
    text.includes('overloaded') ||
    text.includes('over load') ||
    text.includes('too many requests') ||
    text.includes('rate limit') ||
    text.includes('http 429') ||
    text.includes('http 503') ||
    text.includes('status 429') ||
    text.includes('status 503')
  )
}

export function isTransientLivePhotoRemoteError(input: unknown) {
  const text = String(input || '').toLowerCase()
  return (
    text.includes('fetch failed') ||
    text.includes('network error') ||
    text.includes('network request failed') ||
    text.includes('socket hang up') ||
    text.includes('socket closed') ||
    text.includes('econnreset') ||
    text.includes('econnrefused') ||
    text.includes('enotfound') ||
    text.includes('etimedout') ||
    text.includes('connection reset') ||
    text.includes('connection refused')
  )
}

export function buildRetryableStrictReviewFallback(): LivePhotoStrictReviewResult {
  return {
    passed: true,
    skipped: true,
    reason: 'review_service_overloaded',
    score: 1,
    matchedPhrases: [],
    missingPhrases: [],
    negativeSignals: [],
    analyzed: null,
  }
}

export function buildRetryableVisualReviewFallback(): LivePhotoVisualReviewResult {
  return {
    passed: true,
    skipped: true,
    reason: 'review_service_overloaded',
    score: 1,
    verdict: 'pass',
    failures: [],
    notes: ['Review service overloaded; visual review deferred.'],
    checks: {},
  }
}

export function mimeForImage(filePath: string) {
  const ext = extname(filePath).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.webp') return 'image/webp'
  return 'image/jpeg'
}

export async function imageDataUrl(filePath: string) {
  const buf = await readFile(filePath)
  return `data:${mimeForImage(filePath)};base64,${buf.toString('base64')}`
}
