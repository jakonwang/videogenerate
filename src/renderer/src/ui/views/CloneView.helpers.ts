

export type StoryBeat = {
  id: string
  purpose: string
  shotType: string
  productRole: string
  index?: number
  startSec?: number
  endSec?: number
  voiceover?: string
  onScreenText?: string
  visualDescription?: string
  scriptSegment?: string
}

export type ScriptVariantCandidate = {
  id: string
  title: string
  summary: string
  fullScript: string
  shotScripts?: Array<{
    shotId: string
    shotIndex: number
    timeRange?: string
    scriptText: string
    scriptRole?: string
    visualDescription?: string
    actionDescription?: string
    cameraDescription?: string
    generationPrompt?: string
  }>
  score: number
  reason: string
  selected?: boolean
}

export type StoryboardGridBatch = {
  id: string
  frameCount: number
  gridType: 'grid-6' | 'grid-9'
  imagePath?: string
  croppedFramePaths: string[]
  status: string
}

export type StoryboardFrame = {
  id: string
  shotId: string
  batchId?: string
  frameIndex?: number
  imagePath?: string
  status: string
  error?: string
  retryCount?: number
  updatedAt?: number
}

export type BlueprintShot = {
  id: string
  index?: number
  startSec?: number
  endSec?: number
  durationSec?: number
  scriptRole?: string
  scriptText?: string
  generationPrompt?: string
  visualDescription?: string
  actionDescription?: string
  cameraDescription?: string
  shotType?: string
  purpose?: string
  status?: string
  error?: string
  gptFrameStatus?: string
  gptFrameError?: string
  gptFirstFramePath?: string
  gptLastFramePath?: string
  generatedFirstFramePath?: string
  generatedLastFramePath?: string
  generatedClipPath?: string
  generatedTaskId?: string
  qualityStatus?: 'unchecked' | 'pending' | 'passed' | 'warning' | 'failed'
  qualityReasons?: string[]
  canEnterRender?: boolean
  locked?: boolean
  retryCount?: number
}

export type ShotVideoOutput = {
  segmentId?: string
  index?: number
  shotId: string
  source: 'generated' | 'uploaded_replacement'
  videoPath?: string
  localPath?: string
  videoUrl?: string
  taskId?: string
  previousTaskIds?: string[]
  provider?: string
  model?: string
  requestCapability?: string
  endpointStyle?: string
  remoteStatus?: string
  remoteRaw?: unknown
  durationSec?: number
  status: string
  error?: string
  retryCount?: number
  lastPollAt?: number
  completedAt?: number
}

export type ShotImagePromptPreview = {
  shotId: string
  storyboardSubjectType?: 'product_only' | 'hand_only_product' | 'local_wearable_closeup' | 'model_visible' | 'unknown'
  storyboardReferenceMode?: 'product_closeup' | 'model_presentation'
  storyboardReferenceConfidence?: 'high' | 'medium' | 'low'
  storyboardReferenceReason?: string[]
  referenceModeLocked?: boolean
  referenceModeLockReason?: string
  promptBuildSentinel?: string
  promptCompilerVersion?: string
  consistencyMode?: string
  productType?: string
  compiledPrompt?: string
  compiledNegativePrompt?: string
  productDescriptionText?: string
  productDescriptionBlock?: string
  productReferenceUsageSummary?: string
  primaryProductReferenceImagePath?: string
  sceneAtmosphereBlock?: string
  modelIdentityBlock?: string
  referenceResponsibilityBlock?: string
  hasCompiledProductLock?: boolean
  hasProductDescriptionBlock?: boolean
  hasDirectProductReuseLock?: boolean
  hasSceneAtmosphereBlock?: boolean
  hasModelIdentityBlock?: boolean
  startPrompt?: string
  endPrompt?: string
  negativePrompt?: string
  referenceImageCount?: number
  modelIdentityPackId?: string
  productReferenceImagePaths?: string[]
  productReferenceImageCount?: number
  modelReferenceImagePaths?: string[]
  modelReferenceImageCount?: number
  requestProvider?: string
  requestModel?: string
  requestJsonStart?: string
  requestJsonEnd?: string
  sceneReferenceImagePath?: string
  identityGridReferenceImagePath?: string
}

export type ShotVideoPromptPreview = {
  shotId: string
  promptBuildSentinel?: string
  promptCompilerVersion?: string
  consistencyMode?: string
  productType?: string
  productDescriptionText?: string
  productDescriptionBlock?: string
  storyboardProductDescriptionBlock?: string
  productReferenceUsageSummary?: string
  primaryProductReferenceImagePath?: string
  hasCompiledProductLock?: boolean
  hasProductDescriptionBlock?: boolean
  hasScriptText?: boolean
  hasGenerationPrompt?: boolean
  scriptText?: string
  generationPrompt?: string
  visualDescription?: string
  actionDescription?: string
  cameraDescription?: string
  compiledPrompt?: string
  startFramePrompt?: string
  endFramePrompt?: string
  compiledNegativePrompt?: string
  positivePrompt?: string
  negativePrompt?: string
  productReferenceImagePaths?: string[]
  productReferenceImageCount?: number
  modelReferenceImagePaths?: string[]
  modelReferenceImageCount?: number
  scriptSpliceText?: string
  requestPayloadPreview?: string
  requestDebugLogPreview?: string
  requestProvider?: string
  requestModel?: string
  requestCapability?: string
  requestEndpointStyle?: string
  requestCreateUrl?: string
  localFirstFramePath?: string
  localLastFramePath?: string
  requestJson?: string
}

export type IdentityGridPromptPreview = {
  profile?: Record<string, unknown>
  description?: string
  prompt?: string
  productType?: string
  productPoints?: string
  productReferenceImageCount?: number
  productReferenceImagePaths?: string[]
  modelReferenceImageCount?: number
  modelReferenceImagePaths?: string[]
  gridUsagePlan?: string[]
  requestProvider?: string
  requestModel?: string
  requestJson?: string
}

export type PromptParamRow = {
  key: string
  value: string
  uploadPaths?: string[]
}

export type PromptPreviewStat = {
  label: string
  value: string
}

export type FinalCompose = {
  status: string
  outputPath?: string
  error?: string
  composeHealth?: {
    verdict?: 'balanced' | 'needs_tuning'
    flags?: string[]
    recommendations?: string[]
  }
  composeSummary?: {
    totalShots?: number
    stageCounts?: Partial<Record<'hook' | 'body' | 'close', number>>
    aggressiveShotCount?: number
    readabilityProtectedCount?: number
    productPriorityCount?: number
    averageClipDurationSec?: number
    strongHookCount?: number
  }
}

export type CloneProject = {
  id: string
  status: string
  runMode?: 'auto' | 'manual'
  referenceVideoPath: string
  referenceVideoName: string
  productReferenceImagePaths?: string[]
  originalProductReferenceImagePaths?: string[]
  sanitizedProductReferenceImagePaths?: string[]
  productImageSanitizationStatus?: 'idle' | 'processing' | 'done' | 'failed'
  productImageSanitizationError?: string
  selectedModelIdentitySnapshot?: {
    id: string
    name?: string
    model?: string
    imagePaths?: string[]
    coverImagePath?: string
  }
  blueprint?: {
    title?: string
    scriptAnalysisError?: string
    duration?: number
    category?: string
    market?: string
    visualStyle?: string
    hookType?: string
    rhythm?: string
    globalScript?: {
      content?: string
      cameraMotion?: string
      shotScale?: string
      lighting?: string
      colorTone?: string
      subjectAction?: string
      environment?: string
      reversePrompt?: string
    }
    shots?: BlueprintShot[]
    localization?: { language?: string }
    renderHints?: { aspectRatio?: '9:16' | '16:9'; pacing?: string; resolution?: string }
    storyBeats?: StoryBeat[]
  } | null
  scriptVariantCandidates?: ScriptVariantCandidate[]
  selectedScriptVariantId?: string
  storyboardGridBatches?: StoryboardGridBatch[]
  storyboardFrames?: StoryboardFrame[]
  projectIdentityGridPath?: string
  projectIdentityGridStatus?: 'idle' | 'generating' | 'done' | 'failed'
  projectIdentityGridUpdatedAt?: number
  projectIdentityGridPromptPreview?: IdentityGridPromptPreview
  shotVideoOutputs?: ShotVideoOutput[]
  finalCompose?: FinalCompose
  lastError?: string
  workflowV2?: {
    currentStep?: string
  }
  autoFlowStatus?: {
    enabled?: boolean
    status?: string
    targetStage?: 'storyboard_videos' | 'final_compose'
    currentStage?: string
    imageRetryLimit?: number
    videoRetryLimit?: number
    lastSummary?: string
    lastHeartbeatAt?: number
    lastProgressAt?: number
    idleHeartbeatCount?: number
  }
  generationQueue?: {
    runtime?: {
      submitActive?: number
      pollActive?: number
      downloadActive?: number
      submitQueued?: number
      pollQueued?: number
      downloadQueued?: number
    }
    lastShotVideoSummary?: {
      total?: number
      done?: number
      failed?: number
      skipped?: number
      pending?: number
      timeout?: number
      creating?: number
      remoteRunning?: number
      downloading?: number
      retryableFailed?: number
    }
    lastShotVideoFailureBreakdown?: {
      missingTask?: number
      remoteTimeout?: number
      downloadFailed?: number
      remoteFailed?: number
      localFailed?: number
    }
  }
  previewPipeline?: {
    status?: 'idle' | 'running' | 'preview_ready' | 'background_running' | 'done' | 'failed'
    previewOutputPath?: string
    previewReportPath?: string
    lastError?: string
  }
  pipelineStatus?: {
    activeProviderSummary?: {
      image?: {
        provider?: string
        model?: string
      }
    }
    errorContext?: {
      provider?: string
      model?: string
      endpointStyle?: string
      baseUrl?: string
      requestCapability?: string
      taskId?: string
      responseSnippet?: string
      action?: string
      message?: string
    }
  }
}

export type ModelItem = {
  id: string
  name: string
  status: string
  model?: string
  imagePaths?: string[]
  coverImagePath?: string
  gender?: string
  ageRange?: string
  sceneStyle?: string
}

export type ProductLibraryItem = {
  id: string
  name: string
  type: string
  coverImagePath?: string
  images?: Array<{ filePath?: string; isCover?: boolean }>
  canonicalSourcePath?: string
  canonicalSourceStatus?: 'idle' | 'processing' | 'done' | 'failed'
  canonicalSourceUpdatedAt?: number
  assets?: Record<string, Array<{ filePath?: string }>>
}

export type StageItem = {
  key: string
  title: string
  desc: string
  done: boolean
  active: boolean
}

export type RuntimeLogItem = { id: string; level: 'info' | 'success' | 'error'; message: string; time: number }

export type ComposeAspectRatio = '9:16' | '1:1' | '16:9'

export type ComposeQuality = 'hd' | 'standard' | 'ultra'

export type ComposeStyle = 'default' | 'sharp' | 'cinematic'

export type VideoRenderAspectRatio = '9:16' | '16:9'

export type VideoRenderResolution = '720x1280' | '1280x720' | '1080x1920' | '1920x1080'

export type PromptManagerKind = 'script_analysis' | 'storyboard_model' | 'storyboard_product' | 'shot_video'

export const PROMPT_KINDS_BY_STEP: Record<'all' | 'analyze' | 'grid' | 'video', PromptManagerKind[]> = {
  all: ['script_analysis', 'storyboard_model', 'storyboard_product', 'shot_video'],
  analyze: ['script_analysis'],
  grid: ['storyboard_model', 'storyboard_product'],
  video: ['shot_video'],
}

export function safeArray<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) ? value : []
}

export function resolveShotOutputVideoPath(item?: ShotVideoOutput | null) {
  return String(item?.videoPath || item?.localPath || '').trim()
}

export function resolveShotRemoteVideoUrl(item?: Partial<ShotVideoOutput> | null) {
  const raw = item?.remoteRaw && typeof item.remoteRaw === 'object' ? (item.remoteRaw as Record<string, any>) : {}
  const data = raw.data && typeof raw.data === 'object' ? raw.data : {}
  const result = raw.result && typeof raw.result === 'object' ? raw.result : {}
  const output = raw.output && typeof raw.output === 'object' ? raw.output : {}
  const candidates = [
    item?.videoUrl,
    raw.video_url,
    raw.videoUrl,
    raw.url,
    raw.output_url,
    raw.outputUrl,
    raw.metadata?.video_url,
    raw.metadata?.videoUrl,
    raw.metadata?.url,
    data.video_url,
    data.videoUrl,
    data.url,
    data.metadata?.video_url,
    data.metadata?.videoUrl,
    data.metadata?.url,
    result.video_url,
    result.videoUrl,
    result.url,
    result.metadata?.video_url,
    result.metadata?.videoUrl,
    result.metadata?.url,
    output.video_url,
    output.videoUrl,
    output.url,
    output.metadata?.video_url,
    output.metadata?.videoUrl,
    output.metadata?.url,
  ]
  return candidates.map((value) => String(value || '').trim()).find((value) => /^https?:\/\//i.test(value)) || ''
}

export function hasReadyShotOutputVideo(item?: ShotVideoOutput | null) {
  return Boolean(resolveShotOutputVideoPath(item))
}

export type ShotVideoRowTone = 'ok' | 'err' | 'run' | 'idle'

export type ShotVideoRowView = { title: string; detail: string; tone: ShotVideoRowTone; summary: string; motion: string; index: number; continuity: string; continuityHint: string }

/** "01  0.0s-3.2s Close-up…" → { time: '0.0s-3.2s', text: 'Close-up…' } for the script list. */
export function splitScriptLine(line: string) {
  const body = String(line || '').replace(/^\s*\d{1,3}\s+/, '').trim()
  const match = /^(\d+(?:\.\d+)?s\s*[-–~]\s*\d+(?:\.\d+)?s)\s*(.*)$/.exec(body)
  return match ? { time: match[1].replace(/\s+/g, ''), text: match[2] || body } : { time: '', text: body }
}

export function mediaUrl(filePath?: string, version?: string | number) {
  const normalized = String(filePath || '').trim()
  if (!normalized) return ''
  const versionText = String(version ?? '').trim()
  return versionText
    ? `vg://file?path=${encodeURIComponent(normalized)}&v=${encodeURIComponent(versionText)}`
    : `vg://file?path=${encodeURIComponent(normalized)}`
}

export function previewImage(path?: string, version?: string | number) {
  const normalized = String(path || '').trim()
  if (!normalized) return ''
  const versionText = String(version ?? '').trim()
  return versionText
    ? `vg://file?path=${encodeURIComponent(normalized)}&v=${encodeURIComponent(versionText)}`
    : mediaUrl(normalized)
}

export function promptReferencePaths(paths?: string[]) {
  return (paths ?? []).map((item) => String(item || '').trim()).filter(Boolean)
}

export function modelPreview(item?: { coverImagePath?: string; imagePaths?: string[] } | null) {
  return previewImage(item?.coverImagePath || item?.imagePaths?.[0] || '')
}

export function shortPath(value: string) {
  const text = String(value || '').trim()
  if (!text) return '--'
  const parts = text.split(/[\\/]/).filter(Boolean)
  return parts.slice(-2).join('/')
}

export function formatTime(ts: number) {
  if (!ts) return '--'
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(
    d.getHours(),
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function formatDuration(value?: number) {
  const duration = Number(value || 0)
  if (!duration) return '--'
  if (duration < 60) return `${duration.toFixed(1)}s`
  const minutes = Math.floor(duration / 60)
  const seconds = Math.round(duration % 60)
  return `${minutes}m ${seconds}s`
}

export function safeText(value: unknown, fallback: string) {
  const text = String(value ?? '').replace(/\uFFFD/g, '').trim()
  return text || fallback
}

export function normalizeCloneProductType(value: unknown) {
  const text = String(value || '').trim().toLowerCase()
  // Keep in sync with src/main/modules/clone/productCategory.ts.
  // Whole-word matching only: colour words ("gold", "silver") or fragments
  // ("stud" in "studio") must never turn a product into earrings.
  if (text === 'earring') return 'earrings'
  if (
    text === 'earrings' || text === 'necklace' || text === 'ring' || text === 'bracelet' || text === 'phone_case' ||
    text === 'clothes' || text === 'bag' || text === 'shoes' || text === 'toy'
  ) return text
  if (/\b(?:earrings?|ear[\s-]?(?:studs?|cuffs?|jewelry|jewellery))\b/.test(text)) return 'earrings'
  if (/\b(?:necklaces?|pendants?|chokers?)\b/.test(text)) return 'necklace'
  if (/\b(?:bracelets?|bangles?)\b/.test(text)) return 'bracelet'
  if (/\brings?\b(?!\s+lights?)/.test(text)) return 'ring'
  if (/\b(?:phone\s*cases?|mobile cases?|iphone cases?)\b/.test(text)) return 'phone_case'
  if (/\b(?:dress(?:es)?|shirts?|t-shirts?|hoodies?|jackets?|pants|skirts?|garments?|clothes|clothing)\b/.test(text)) return 'clothes'
  if (/\b(?:handbags?|tote bags?|backpacks?|bags?)\b/.test(text)) return 'bag'
  if (/\b(?:shoes?|sneakers?|boots?|sandals?|heels)\b/.test(text)) return 'shoes'
  if (/\b(?:toys?|figurines?|dolls?|plush(?:ies)?)\b/.test(text)) return 'toy'
  return 'general'
}

export function promptParamRowsFromJson(raw?: string) {
  const text = safeText(raw, '').trim()
  if (!text) return [] as PromptParamRow[]
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    return Object.entries(parsed).map(([key, value]) => ({
      key,
      value:
        typeof value === 'string'
          ? value
          : Array.isArray(value) || (value && typeof value === 'object')
            ? JSON.stringify(value, null, 2)
            : String(value ?? ''),
    }))
  } catch {
    return [{ key: 'raw', value: text }]
  }
}

export function promptJsonUrls(raw?: string) {
  const text = safeText(raw, '').trim()
  if (!text) return [] as string[]
  try {
    const parsed = JSON.parse(text) as {
      urls?: unknown
      images?: unknown
      image?: unknown
      last_image?: unknown
      image_url?: unknown
      last_image_url?: unknown
      content?: Array<{ type?: unknown; image_url?: { url?: unknown } | unknown }>
    }
    const values: string[] = []
    const pushValue = (value: unknown) => {
      const normalized = String(value || '').trim()
      if (!normalized) return
      if (values.includes(normalized)) return
      values.push(normalized)
    }
    const pushList = (value: unknown) => {
      if (!Array.isArray(value)) return
      value.forEach((item) => pushValue(item))
    }
    pushList(parsed?.urls)
    pushList(parsed?.images)
    pushValue(parsed?.image)
    pushValue(parsed?.last_image)
    pushValue(parsed?.image_url)
    pushValue(parsed?.last_image_url)
    if (Array.isArray(parsed?.content)) {
      parsed.content.forEach((item) => {
        if (String(item?.type || '').trim() !== 'image_url') return
        const imageUrlValue =
          item?.image_url && typeof item.image_url === 'object' ? (item.image_url as { url?: unknown }).url : item?.image_url
        pushValue(imageUrlValue)
      })
    }
    return values
  } catch {
    return []
  }
}

export function detectBlock(promptText: string, marker: string) {
  return String(promptText || '').includes(marker)
}

export function isUploadOnSubmitPlaceholder(value?: string) {
  return String(value || '').trim().startsWith('UPLOAD_ON_SUBMIT::')
}

export const UPLOAD_ON_SUBMIT_PATTERN = /UPLOAD_ON_SUBMIT::([^\s"',\]}]+)/g

// The video request preview uses `UPLOAD_ON_SUBMIT::<file name>` for frames that are only
// uploaded on submit. Map those back to the local frame files so the preview shows and copies
// something usable instead of the raw token.
export function shotVideoLocalFramePaths(preview?: ShotVideoPromptPreview | null) {
  return [preview?.localFirstFramePath, preview?.localLastFramePath].map((item) => String(item || '').trim()).filter(Boolean)
}

// Works on the JSON text, so the substituted path is JSON-escaped (Windows backslashes).
export function shotVideoPayloadText(preview?: ShotVideoPromptPreview | null) {
  const raw = safeText(preview?.requestPayloadPreview || preview?.requestJson, '')
  const localPaths = shotVideoLocalFramePaths(preview)
  return raw.replace(UPLOAD_ON_SUBMIT_PATTERN, (token, name: string) => {
    const match = localPaths.find((item) => item.split(/[\\/]/).pop() === name)
    return match ? JSON.stringify(match).slice(1, -1) : token
  })
}

export function resolveShotVideoReferencePaths(preview?: ShotVideoPromptPreview | null) {
  const rawValues = promptJsonUrls(preview?.requestPayloadPreview || preview?.requestJson)
  const values: string[] = []
  const pushValue = (value?: string) => {
    const normalized = String(value || '').trim()
    if (!normalized) return
    if (isUploadOnSubmitPlaceholder(normalized)) return
    if (values.includes(normalized)) return
    values.push(normalized)
  }
  rawValues.forEach((item) => pushValue(item))
  pushValue(preview?.localFirstFramePath)
  pushValue(preview?.localLastFramePath)
  return values
}

export const applyRuntimePipelineStatus = (project: CloneProject, runtimeRes: { pipeline?: CloneProject['pipelineStatus'] }) => {
  const next = { ...project }
  if (runtimeRes?.pipeline) {
    next.pipelineStatus = runtimeRes.pipeline
  }
  return next
}

export function canForceDownloadShot(item?: ShotVideoOutput | null) {
  if (!item) return false
  if (hasReadyShotOutputVideo(item)) return false
  const status = String(item.status || '').toLowerCase()
  const remoteStatus = String(item.remoteStatus || '').toLowerCase()
  const hasRemoteUrl = Boolean(resolveShotRemoteVideoUrl(item))
  if (status !== 'downloading' && status !== 'remote_succeeded_pending_download' && !(hasRemoteUrl && remoteStatus === 'succeeded')) return false
  return hasRemoteUrl
}

export function fileNameFromPath(filePath: string) {
  const normalized = String(filePath || '').replace(/\\/g, '/')
  const segments = normalized.split('/').filter(Boolean)
  return segments[segments.length - 1] || normalized
}

export function mimeTypeFromPath(filePath: string) {
  const normalized = String(filePath || '').toLowerCase()
  if (/\.(png)$/i.test(normalized)) return 'image/png'
  if (/\.(jpg|jpeg)$/i.test(normalized)) return 'image/jpeg'
  if (/\.(webp)$/i.test(normalized)) return 'image/webp'
  if (/\.(gif)$/i.test(normalized)) return 'image/gif'
  if (/\.(mov)$/i.test(normalized)) return 'video/quicktime'
  if (/\.(mkv)$/i.test(normalized)) return 'video/x-matroska'
  if (/\.(webm)$/i.test(normalized)) return 'video/webm'
  return 'video/mp4'
}

export const AUTO_REMOTE_SYNC_INTERVAL_MS = 25_000

// ---------------------------------------------------------------------------
// Simple view: the default face of a task for everyday users.
// Three inputs, one button, four plain-language phases, then the video.
// All pipeline logic stays in the functions above; this only maps state.
// ---------------------------------------------------------------------------
export const LAST_MODEL_STORAGE_KEY = 'clone.simple.lastModelId'
