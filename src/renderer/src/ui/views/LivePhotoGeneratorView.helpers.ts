import type { LivePhotoItem } from './live-photo/types'

/**
 * 耳环、戒指：融合时按参考图里原商品的姿态重画，不看摆放（和主进程 shouldReposeSmallProduct 一致），
 * 界面上不给「生成前让我确认」「调整摆放」
 */
export function isPoseRedrawnProductType(type?: string) {
  const value = String(type || '').trim().toLowerCase()
  return /^(earring|ring)s?$/.test(value) || /耳|戒指/.test(value)
}

export type ProductImageAsset = {
  id: string
  productId: string
  filePath: string
  isCover?: boolean
}

export type Product = {
  id: string
  name: string
  type: string
  coverImagePath?: string
  livePhotoReferenceImagePath?: string
  images?: ProductImageAsset[]
  realSizeMm?: number
}

export type ProductImageMaterialOption = {
  id: string
  category: string
  localImagePath: string
  qiniuUrl: string
  materialOrigin?: 'original' | 'derived'
  usageStatus: 'unused' | 'used'
  boundProductId?: string
  derivedFromMaterialId?: string
  createdAt: number
}

export type LivePhotoSettings = {
  referenceMotionTemplate: 'push_in' | 'push_out' | 'ambient_sway'
  outputResolution: '1080x1440' | '2160x2880' | '3024x4032'
  frameRate: '24' | '30'
  quality: 'medium' | 'high'
  qualityCheckerEnabled?: boolean
  qualityPassThreshold?: number
  qualityRetryFloor?: number
  retryLimit?: number
  /** 贴真实商品一次出几张图让你挑（图生视频、tk创意室、Muse创意室共用） */
  pasteStillCount?: number
  updatedAt: number
}

export type LivePhotoPromptVersion = {
  id: string
  name: string
  version: number
  prompt: string
  promptHash: string
  active: boolean
  createdAt: number
  updatedAt: number
}

export type SubtitlePresetId = 'viral-hook' | 'deal-punch' | 'premium-drop'

export type SubtitleCaptionStyle = {
  fontName: string
  fontSize: number
  fontColor: string
  strokeColor: string
  strokeWidth: number
  shadowColor: string
  shadowBlur: number
  position: 'top' | 'center' | 'bottom'
  textAlign: 'left' | 'center' | 'right'
  safeMargin: number
  maxLines: number
  maxWidthRatio: number
  lineGap: number
  bottomMargin: number
}

/* 图生视频模型：后台打开、平台有 Key 的模型；每次生成选一个 */
export type LivePhotoVideoModelOption = {
  id: string
  label: string
  platform: string
  platformLabel: string
  lastFrame: boolean
  durations: number[]
  defaultDuration: number
  resolutions: string[]
  defaultResolution: string
  note?: string
}

/** 尾帧推近比例（同 tk创意室）；0 = 只传首帧 */
export const videoZoomOptions = [0, 10, 20, 30, 40, 50, 60, 70, 80] as const

export const VIDEO_MODEL_STORAGE_KEY = 'livePhoto.videoModel'

export function readSavedVideoChoice(): { id?: string; duration?: number; resolution?: string; zoom?: number; closeUp?: boolean } {
  try {
    return JSON.parse(localStorage.getItem(VIDEO_MODEL_STORAGE_KEY) || '{}') || {}
  } catch {
    return {}
  }
}

export function livePhotoProductBlockedReason(product: { analysisBoardPath?: string; livePhotoReferenceImagePath?: string }) {
  return String(product.analysisBoardPath || product.livePhotoReferenceImagePath || '').trim() ? '' : '缺少商品主图，先到商品页补上'
}

/** 商品摆放：auto = 和原商品一样大直接生成；confirm = 擦完、抠完先停下来让我调整（记在本机） */
export const PLACEMENT_MODE_STORAGE_KEY = 'vg.livePhoto.placementMode'

export function readPlacementMode(): 'auto' | 'confirm' {
  try {
    return localStorage.getItem(PLACEMENT_MODE_STORAGE_KEY) === 'confirm' ? 'confirm' : 'auto'
  } catch {
    return 'auto'
  }
}

/** 商品换图：默认换；选过「不换图」记在本机 */
export const SWAP_PRODUCT_STORAGE_KEY = 'vg.livePhoto.swapProduct'

export function readSwapProduct(): boolean {
  try {
    return localStorage.getItem(SWAP_PRODUCT_STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

export const replacementRegionCorners = ['nw', 'ne', 'sw', 'se'] as const

export const livePhotoSteps = ['queued', 'image_generation', 'image_validation', 'video_generation', 'live_photo_packaging', 'completed'] as const

export const livePhotoRetryLimitFallback = 2

export const LIBRARY_REFRESH_INTERVAL_MS = 6000
/** 没有在做的任务时 */
export const LIBRARY_IDLE_REFRESH_INTERVAL_MS = 15000

export const LIBRARY_REFRESH_DEDUP_WINDOW_MS = 1500

export function formatTime(value?: number) {
  if (!value) return '--'
  const date = new Date(value)
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const ii = String(date.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${ii}`
}

export function formatDate(value?: number) {
  if (!value) return '--'
  const date = new Date(value)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function previewSrc(path?: string) {
  const value = String(path || '').trim()
  if (!value) return ''
  return `vg://file?path=${encodeURIComponent(value)}`
}

export function fileNameOf(path?: string) {
  const value = String(path || '').trim()
  if (!value) return ''
  const normalized = value.replace(/\\/g, '/')
  const parts = normalized.split('/')
  return parts[parts.length - 1] || value
}

export function dedupePaths(paths: string[]) {
  return Array.from(new Set(paths.map((item) => String(item || '').trim()).filter(Boolean)))
}

export async function splitExistingReferencePaths(paths: string[]) {
  const checks = await Promise.all(
    dedupePaths(paths).map(async (item) => ({
      path: item,
      exists: await window.api.pathExists({ path: item }),
    })),
  )
  return {
    existingPaths: checks.filter((item) => item.exists).map((item) => item.path),
    missingPaths: checks.filter((item) => !item.exists).map((item) => item.path),
  }
}

export function liveTaskStatusTone(item: LivePhotoItem) {
  const autoStatus = String(item.autoFlowStatus?.status || '').trim()
  if (item.packagingStatus === 'completed' || autoStatus === 'done') return 'is-success'
  if (autoStatus === 'failed_terminal') return 'is-danger'
  if (autoStatus === 'failed_retryable') return 'is-warning'
  if (item.packagingStatus === 'failed') return 'is-danger'
  if (item.packagingStatus === 'processing' || autoStatus === 'running') return 'is-running'
  return 'is-draft'
}

/** Status dot class for the redesigned workspace (`.lp-state--*`). */
export function lpTone(item: LivePhotoItem) {
  const tone = liveTaskStatusTone(item)
  if (tone === 'is-success') return 'lp-state--ok'
  if (tone === 'is-danger') return 'lp-state--err'
  if (tone === 'is-warning') return 'lp-state--warn'
  if (tone === 'is-running') return 'lp-state--run'
  return ''
}

export function sanitizeVisibleText(value: string, fallback = '--') {
  const text = String(value || '').trim()
  if (!text) return fallback
  if (/\uFFFD/.test(text)) return fallback
  if (/[\u9359\u938f\u93c3\u9422\u7ecb\u7487\u8930\u9365\u7039\u8bf2\u7af7\u955e\u51a8\u6b27\u951f]/.test(text)) return fallback
  return text
}

export function livePhotoSubtitleOverlay(item: LivePhotoItem) {
  const overlay = item.subtitleOverlay
  if (!overlay || !overlay.active) return null
  const subtitleOutputPath = String(overlay.subtitleOutputPath || '').trim()
  if (!subtitleOutputPath) return null
  return {
    ...overlay,
    subtitleOutputPath,
  }
}

export function isPlayableVideoPath(path?: string) {
  const value = String(path || '').trim()
  if (!value) return false
  const normalized = value.replace(/\\/g, '/').toLowerCase()
  return /\.(mp4|mov|m4v|webm|avi|mkv)$/i.test(normalized)
}

export function livePhotoDisplayVideoPath(item: LivePhotoItem) {
  const overlay = livePhotoSubtitleOverlay(item)
  if (overlay && isPlayableVideoPath(overlay.subtitleOutputPath)) return overlay.subtitleOutputPath
  return (
    [
      String(item.livePhotoVideoPath || '').trim(),
      String(item.previewVideoPath || '').trim(),
      String(item.motionVideoPath || '').trim(),
    ].find((path) => isPlayableVideoPath(path)) || ''
  )
}

export function livePhotoThumbnailPath(item: LivePhotoItem) {
  return (
    [
      String(item.posterPath || '').trim(),
      String(item.livePhotoImagePath || '').trim(),
      String(item.generatedStillPath || '').trim(),
      String(item.referenceImagePath || '').trim(),
    ].find(Boolean) || ''
  )
}

export function itemHasSubtitle(item: LivePhotoItem) {
  return Boolean(livePhotoSubtitleOverlay(item))
}

export function itemHasAppliedSubtitle(item: LivePhotoItem) {
  return Boolean(item.subtitleOverlayActive && String(item.subtitleOutputPath || '').trim())
}

export function defaultSubtitleCaptionStyle(): SubtitleCaptionStyle {
  return {
    fontName: 'SimHei',
    fontSize: 68,
    fontColor: '#FFFFFF',
    strokeColor: '#101116',
    strokeWidth: 8,
    shadowColor: 'rgba(0, 0, 0, 0.34)',
    shadowBlur: 10,
    position: 'bottom',
    textAlign: 'center',
    safeMargin: 10,
    maxLines: 2,
    maxWidthRatio: 0.8,
    lineGap: 6,
    bottomMargin: 188,
  }
}

export async function loadWithTimeout<T>(promise: Promise<T>, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`load timeout after ${timeoutMs}ms`)), timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function openPath(path?: string) {
  const value = String(path || '').trim()
  if (!value) return
  await window.api.shell.openPath(value)
}

export async function showPath(path?: string) {
  const value = String(path || '').trim()
  if (!value) return
  await window.api.shell.showItemInFolder(value)
}

export function clampRegionValue(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value))
}

export function canCorrectReplacementRegion(item: LivePhotoItem) {
  return item.sourceType === 'reference_replace' && Boolean(String(item.referenceImagePath || '').trim()) && item.packagingStatus !== 'processing'
}

export function canContinueWithVideo(item: LivePhotoItem) {
  const status = item.autoFlowStatus
  const reason = String(status?.lastError || item.error || '')
  return Boolean(
      item.sourceType === 'reference_replace' &&
      status?.failedStage !== 'video' &&
      status?.retryScope !== 'video' &&
      status?.paused &&
      status.status === 'failed_terminal' &&
      (status.imageRetryMode === 'manual_once' || Number(status.retryCount || 0) >= Number(status.retryLimit || 0)) &&
      reason.includes('[image_validation_failed]') &&
      item.generatedStillPath,
  )
}

export function canRetryImageOnce(item: LivePhotoItem) {
  const status = item.autoFlowStatus
  const reason = String(status?.lastError || item.error || '')
  return Boolean(item.sourceType === 'reference_replace' && status?.failedStage !== 'video' && status?.retryScope !== 'video' && status?.paused && status.status === 'failed_terminal' && reason.includes('[image_validation_failed]') && item.referenceImagePath)
}
