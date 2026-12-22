import { shotMotionLine } from './shotGroup'
import { buildHitVideoPrompt, type HitShotKey } from '../../../shared/hitVideo'
import type { LivePhotoShotKey } from '../../../shared/livePhotoShots'
import type { LivePhotoRequestPreview, LivePhotoItem, LivePhotoProductSnapshot, LivePhotoMotionTemplate, LivePhotoSceneInteraction, LivePhotoPromptVersion } from './types'
import type { ModelCredentials, AiProviderName, ShotSpec } from '../clone/types'
import { hasStrictImageEditProviderCredential } from '../clone/gptImage'
import { resolveApifoxHubCredentials } from '../clone/apifoxProfile'
import { canUseMockGeneration } from '../clone/mockPolicy'
import { buildLivePhotoRetryGuidance, buildReferenceReplacementPrompt, buildReferenceReplacementNegativePrompt, buildLivePhotoCategorySpecificPromptRules } from './replacementPrompts'
import { existsSync } from 'node:fs'
import { bindLivePhotoReplacementInputs } from './sceneInput'
import { LivePhotoReplacementStrategy, isEarringLikeLivePhotoProduct } from './validation'
import { cloneRepo } from '../clone/repo'
import { livePhotoRepo } from './repo'
import { buildLivePhotoLog, livePhotoRoot, livePhotoDeps, normalizeLivePhotoProductAnalysis } from './locateCache'
import { now } from './failureReasons'
import { generateThumbnailJpg } from '../media/thumbnail'
import { replaceWithLink, onCloudEngine } from './linkFile'
import { rm } from 'node:fs/promises'
import { livePhotoPromptVersionService, fillLivePhotoVideoPrompt, isStillLivePhotoVideoPrompt } from './promptVersions'
import { buildVideoNegativePrompt } from '../clone/providers'
import { buildStyleReferenceMotionPrompt } from '../style-reference/service'

export function livePhotoVideoProviderChain(credentials: ModelCredentials): AiProviderName[] {
  if (
    canUseMockGeneration(credentials) &&
    !String(credentials.seedanceApiKey || '').trim() &&
    !String(credentials.klingApiKey || '').trim() &&
    !String(credentials.grsaiApiKey || '').trim() &&
    !String(resolveApifoxHubCredentials(credentials, 'video')?.apiKey || '').trim()
  ) {
    return []
  }
  const primary = credentials.videoProviderPrimary
  if (primary === 'apifox_hub') {
    const cfg = resolveApifoxHubCredentials(credentials, 'video')
    if (!cfg?.enabled || !String(cfg.apiKey || '').trim()) {
      throw new Error('Current video provider is selected as XIBAPI/Apifox Hub, but it is not enabled or missing API key.')
    }
  }
  const preferred = [
    credentials.videoProviderPrimary,
    credentials.videoProviderFallback,
    'seedance',
    'kling',
    'grsai',
    'apifox_hub',
  ].filter((value, index, list): value is AiProviderName => Boolean(value) && list.indexOf(value) === index)
  const chain: AiProviderName[] = []
  for (const provider of preferred) {
    if (provider === 'apifox_hub') {
      const cfg = resolveApifoxHubCredentials(credentials, 'video')
      if (cfg?.enabled && String(cfg.apiKey || '').trim()) chain.push(provider)
      continue
    }
    if (provider === 'grsai') {
      if (String(credentials.grsaiApiKey || '').trim()) chain.push(provider)
      continue
    }
    if (provider === 'seedance') {
      if (String(credentials.seedanceApiKey || '').trim()) chain.push(provider)
      continue
    }
    if (provider === 'kling') {
      if (String(credentials.klingApiKey || '').trim()) chain.push(provider)
      continue
    }
    chain.push(provider)
  }
  return chain.length ? chain : ['grsai']
}

/** 允许镜头和画面微动时用：只守住商品和画面，不禁止推近 */
export const MOVING_LIVE_PHOTO_NEGATIVE_PROMPT = [
  'product reconstruction',
  'product redesign',
  'wrong product identity',
  'different product',
  'product morphing',
  'product warping',
  'wrong product scale',
  'scale drift',
  'extra product parts',
  'extra hands',
  'extra fingers',
  'distorted hands',
  'scene change',
  'hard cut',
  'camera jitter',
  'flicker',
  'text',
  'watermark',
  'logo',
].join(', ')

/**
 * 同款模板: copy the reference clip's camera work and look instead of the default
 * near-static hold. The default negative list bans push-ins, orbits and handheld
 * movement, so this branch uses its own lean list that only guards the product.
 */
export function buildStyleReferenceLivePhotoVideoPrompts(input: { item: LivePhotoItem; styleReference: NonNullable<LivePhotoItem['styleReference']> }) {
  const categorySpecificRules = input.item.productSnapshot
    ? buildLivePhotoCategorySpecificPromptRules(input.item.productSnapshot, 'video')
    : []
  const positivePrompt = [
    buildStyleReferenceMotionPrompt({ ...input.styleReference, durationSec: 6, hasLastFrame: false }),
    ...(categorySpecificRules.length ? ['', ...categorySpecificRules] : []),
  ].join('\n')
  const negativePrompt = MOVING_LIVE_PHOTO_NEGATIVE_PROMPT
  return { positivePrompt, negativePrompt }
}

export function buildLivePhotoVideoPrompts(input: {
  shot: ShotSpec
  item: LivePhotoItem
}) {
  if (input.item.styleReference) return buildStyleReferenceLivePhotoVideoPrompts({ item: input.item, styleReference: input.item.styleReference })
  if (input.item.replaceMode === 'hit' && input.item.shotGroup) {
    return { positivePrompt: buildHitVideoPrompt(input.item.shotGroup.key as HitShotKey, input.item.hitShot?.facts), negativePrompt: MOVING_LIVE_PHOTO_NEGATIVE_PROMPT, moving: true }
  }
  const normalizedAnalysis = normalizeLivePhotoProductAnalysis(input.item.productSnapshot?.productAnalysis)
  const categorySpecificRules = input.item.productSnapshot
    ? buildLivePhotoCategorySpecificPromptRules(input.item.productSnapshot, 'video')
    : []
  // 商品特征（分类规则 + 商品分析）只填进「视频」提示词里写了 {product_rules} 的位置；没写就不加。
  // 提示词版本原样发送，前面不再拼任何系统文字（以前会加一段 PROVIDER INPUT ROLE LOCK 和本机图片路径）
  const productRules = [
    ...(categorySpecificRules.length ? [...categorySpecificRules, ''] : []),
    ...(normalizedAnalysis
      ? [
          'PRODUCT DNA LOCK:',
          '',
          normalizedAnalysis.category ? `Category: ${normalizedAnalysis.category}.` : '',
          normalizedAnalysis.summary ? `Summary: ${normalizedAnalysis.summary}.` : '',
          normalizedAnalysis.coreSubject ? `Core subject: ${normalizedAnalysis.coreSubject}.` : '',
          normalizedAnalysis.connectionStructure ? `Connection structure: ${normalizedAnalysis.connectionStructure}.` : '',
          normalizedAnalysis.materialDetails ? `Material details: ${normalizedAnalysis.materialDetails}.` : '',
          normalizedAnalysis.surfaceDetails ? `Surface details: ${normalizedAnalysis.surfaceDetails}.` : '',
          normalizedAnalysis.colorDetails ? `Color details: ${normalizedAnalysis.colorDetails}.` : '',
          normalizedAnalysis.geometryDetails ? `Geometry details: ${normalizedAnalysis.geometryDetails}.` : '',
          normalizedAnalysis.sizeScale ? `Size scale: ${normalizedAnalysis.sizeScale}.` : '',
          normalizedAnalysis.wearingPosition ? `Wearing position: ${normalizedAnalysis.wearingPosition}.` : '',
          ...(Array.isArray(normalizedAnalysis.matchingRules)
            ? normalizedAnalysis.matchingRules.map((rule, index) => `Matching rule ${index + 1}: ${rule}.`)
            : []),
          '',
        ].filter(Boolean)
      : []),
  ].join('\n').trim()
  const template = livePhotoPromptVersionService.getActive('video').prompt
  const filled = fillLivePhotoVideoPrompt(template, productRules)
  // 一组镜头：每个镜头只做自己那一个小动作
  const motion = input.item.shotGroup ? shotMotionLine(input.item.productSnapshot?.type, input.item.shotGroup.key as LivePhotoShotKey) : ''
  const positivePrompt = motion ? `${filled}\n\n${motion}` : filled
  if (motion || !isStillLivePhotoVideoPrompt(template)) return { positivePrompt, negativePrompt: MOVING_LIVE_PHOTO_NEGATIVE_PROMPT, moving: true }
  const negativePrompt = [
    'product reconstruction',
    'product redesign',
    'wrong product identity',
    'product morphing',
    'product movement',
    'product translation',
    'product rotation',
    'product swing',
    'product bounce',
    'product breathing',
    'product silhouette drift',
    'wrong product scale',
    'scale drift',
    'camera jitter',
    'strong shake',
    'fast zoom',
    'extra pearl',
    'dangling pearl',
    'extra bow',
    'extra dangling ornament',
    'statement earring',
    'chandelier earring',
    'luxury oversized earring',
    buildVideoNegativePrompt(
    input.shot,
    [
      'different visible crop',
      'identity drift',
      'newly revealed face',
      'full face reveal',
      'recognizable face',
      'identity-bearing portrait',
      'clear real-person face',
      'celebrity',
      'public figure',
      'eyes',
      'nose',
      'mouth',
      'different pose',
      'different scene',
      'different product',
      'new body parts',
      'extra hands',
      'extra fingers',
      'palms',
      'wrists',
      'forearms',
      'arms',
      'product redesign',
      'distorted structure',
      'exaggerated structure',
      'forced human interaction',
      'hand entering frame',
      'hand from edge',
      'skin contact',
      'holding product',
      'gripping product',
      'pinching product',
      'presenting gesture',
      'direct touching',
      'touching product',
      'exaggerated animation',
      'sudden movement',
      'fast zoom',
      'rapid push in',
      'camera jitter',
      'camera vibration',
      'handheld sway',
      'reframing',
      'crop drift',
      'strong shake',
      'oversized product',
      'enlarged product',
      'wrong product scale',
      'scale drift',
      'product size drift',
      'product motion',
      'product translation',
      'product rotation',
      'product swing',
      'product bounce',
      'product breathing',
      'product morphing',
      'product warping',
      'product wobble',
      'product silhouette drift',
      'connector drift',
      'parallax stretch',
      'perspective drift',
      'glow',
      'sparkle',
      'bloom',
      'artificial highlights',
      'cinematic lighting',
      'camera sweep',
      'camera orbit',
      'over-stabilized',
      'over-clean',
      'talking',
      'text',
      'watermark',
      'logo',
    ].join(', '),
    ),
  ]
    .filter(Boolean)
    .join(', ')
  return { positivePrompt, negativePrompt }
}

export function buildLivePhotoVideoShotSpec(input: {
  item: LivePhotoItem
  product?: LivePhotoProductSnapshot
  template: LivePhotoMotionTemplate
  startFramePath: string
}): ShotSpec {
  const sourceLabel = input.item.sourceShotLabel || input.product?.name || 'live photo'
  const shot: ShotSpec = {
    id: input.item.id,
    index: 0,
    purpose: 'solution',
    startSec: 0,
    endSec: 6,
    durationSec: 6,
    motion: 'static',
    replaceMode: 'ai_generate',
    productType:
      String(input.product?.type || '').trim().toLowerCase() === 'earring' ||
      String(input.product?.type || '').trim().toLowerCase() === 'earrings'
        ? 'earrings'
        : input.product?.type === 'phone_case' || input.product?.type === 'clothes' || input.product?.type === 'toy'
          ? input.product.type
          : 'general',
    productReferenceImagePaths: [],
    productMainImage: input.product?.coverImagePath || input.startFramePath,
    generatedFirstFramePath: input.startFramePath,
    generatedLastFramePath: input.startFramePath,
    scriptText: `Live Photo motion preview for ${sourceLabel}.`,
    scriptRole: 'show',
    visualDescription: 'Keep the same exact product instance, exact visible structure, correct proportions, and exact anchor placement from the locked still.',
    actionDescription: 'Generate only a near-static hold with the product fully frozen, only tiny non-product micro-movement, zero product reconstruction, zero added body parts, and zero scene reinterpretation.',
    cameraDescription: 'Locked close-up camera that stays effectively fixed across the full 6 seconds, with no push-in, no pull-back, no refocus, no camera travel, the product fully frozen, and only faint non-product micro-movement already implied by the still.',
    productFocus: 'Preserve the exact same frozen product identity, structure, micro-details, and anchor placement shown in the locked reference still.',
    generationPrompt: [
      'Create a realistic 6-second product close-up video.',
      'Keep the same exact product instance, correct proportions, exact anchor placement, and exact visible geometry.',
      'Keep the camera effectively locked, keep the product fully frozen, and allow only faint non-product micro-movement already implied by the still, with no push-in, no pull-back, no refocus, and no noticeable shake or drift.',
      'Do not infer unseen structure, do not rebuild the product, and do not redesign any visible detail.',
      'Do not add any person, hand, finger, palm, wrist, or body interaction that is not already visible in the starting still.',
      'Natural ambient light only, with real-world reflections and no artificial enhancement.',
    ].join(' '),
    scriptConfidence: 1,
    framing: 'closeup',
    cameraMovement: 'Locked-camera near-static hold only, with the product fully frozen, no push-in, no pull-back, no refocus, no camera travel, and only faint non-product micro-movement',
    action: 'Near-static hold only, with the product fully frozen, zero product reconstruction, zero reframing, and zero added human interaction or added body parts.',
    productVisibility: 'high',
    replacementMode: 'ai_generate',
    aiDifficulty: 'low',
    realismRisk: 'low',
    realismStyle: 'product_closeup',
    forceAi: true,
    locked: true,
    status: 'ready',
    visual: `${sourceLabel} live photo motion clip`,
    subtitleSuggestion: '',
    materialNeed: 'selected product snapshot and locked still frame',
    sourceMode: 'ai',
    uploadedAssetIds: [],
    aiEnabled: true,
    reviewStatus: 'pending',
    consistencyMode: 'strict',
    promptCompilerVersion: 'live-photo-v1',
    prompt: {
      positive: '',
      negative: '',
      cameraMotion: 'Locked-camera near-static hold only, with the product fully frozen, no push-in, no pull-back, no refocus, no camera travel, and only faint non-product micro-movement',
      aspectRatio: '9:16',
    },
  }
  const prompts: { positivePrompt: string; negativePrompt: string; moving?: boolean } = buildLivePhotoVideoPrompts({ shot, item: input.item })
  const { positivePrompt, negativePrompt } = prompts
  // 镜头描述默认写死「锁定不动」，用别的提示词时跟着提示词走
  const camera = prompts.moving ? 'Follow the camera movement described in the prompt; keep the product unchanged.' : shot.cameraMovement
  return {
    ...shot,
    ...(prompts.moving ? { cameraDescription: camera, cameraMovement: camera, action: camera, actionDescription: camera, generationPrompt: positivePrompt } : {}),
    promptHint: positivePrompt,
    negativePromptHint: negativePrompt,
    aiPrompt: positivePrompt,
    negativePrompt,
    compiledPrompt: positivePrompt,
    compiledNegativePrompt: negativePrompt,
    prompt: {
      positive: positivePrompt,
      negative: negativePrompt,
      cameraMotion: camera || '',
      aspectRatio: '9:16',
    },
  }
}

export function buildImageRequestPreview(input: {
  provider?: string
  model?: string
  prompt: string
  negativePrompt?: string
  referenceImagePaths: string[]
}): LivePhotoRequestPreview {
  return {
    provider: String(input.provider || '').trim() || undefined,
    model: String(input.model || '').trim() || undefined,
    prompt: input.prompt,
    negativePrompt: String(input.negativePrompt || '').trim() || undefined,
    referenceImagePaths: input.referenceImagePaths,
  }
}

export function resolveImagePreviewProvider(credentials: ModelCredentials) {
  return String(credentials.imageProviderPrimary || '').trim() || 'openai'
}

export function resolveImagePreviewModel(credentials: ModelCredentials) {
  const provider = resolveImagePreviewProvider(credentials)
  if (provider === 'openai') return String(credentials.openaiImageModel || '').trim() || 'gpt-image-1'
  if (provider === 'grsai') return String(credentials.grsaiImageModel || '').trim() || 'gemini-2.5-flash-image'
  if (provider === 'kling') return 'kling-image'
  return String(credentials.openaiImageModel || credentials.grsaiImageModel || '').trim() || 'image-model'
}

export function resolveLivePhotoImageExecutionProvider(credentials: ModelCredentials) {
  const preferred = String(credentials.imageProviderPrimary || '').trim()
  const hasApifox = hasStrictImageEditProviderCredential(credentials, 'apifox_hub')
  const hasOpenAi = hasStrictImageEditProviderCredential(credentials, 'openai')
  const hasGrs = hasStrictImageEditProviderCredential(credentials, 'grsai')
  if (preferred === 'grsai' && hasGrs) return 'grsai'
  if (preferred === 'openai' && hasOpenAi) return 'openai'
  if (preferred === 'apifox_hub' && hasApifox) return 'apifox_hub'
  if (preferred === 'grsai' && hasApifox) return 'apifox_hub'
  if (preferred === 'openai' && hasApifox) return 'apifox_hub'
  if (hasGrs) return 'grsai'
  if (hasOpenAi) return 'openai'
  if (hasApifox) return 'apifox_hub'
  return resolveImagePreviewProvider(credentials)
}

export function resolveLivePhotoImageExecutionModel(credentials: ModelCredentials, provider: string) {
  if (provider === 'apifox_hub') {
    const cfg = resolveApifoxHubCredentials(credentials, 'image')
    return String(cfg?.imageEditModel || cfg?.imageModel || '').trim() || 'image-edit-model'
  }
  if (provider === 'openai') return String(credentials.openaiImageModel || '').trim() || 'gpt-image-1'
  if (provider === 'grsai') return String(credentials.grsaiImageModel || '').trim() || 'gpt-image-2'
  return resolveImagePreviewModel(credentials)
}

export function livePhotoImageProviderChain(credentials: ModelCredentials) {
  const provider = resolveLivePhotoImageExecutionProvider(credentials)
  return provider ? [provider] : []
}

export function ensureLivePhotoStrictImageEditProvider(credentials: ModelCredentials) {
  if (canUseMockGeneration(credentials)) return
  const preferred = String(credentials.imageProviderPrimary || '').trim()
  const hasApifox = hasStrictImageEditProviderCredential(credentials, 'apifox_hub')
  const hasOpenAi = hasStrictImageEditProviderCredential(credentials, 'openai')
  const hasGrs = hasStrictImageEditProviderCredential(credentials, 'grsai')
  const hasStrictProvider = hasApifox || hasOpenAi || hasGrs
  if (hasStrictProvider) return
  throw new Error(
    `Live Photo replacement requires a strict image-edit provider. Current preferred provider: ${preferred || 'openai'}. Configure Apifox Hub, OpenAI image edit, or GRS.AI image edit before running replacement.`,
  )
}

export function inferAspectRatioFromOutputSizeSafe(outputSize: string | undefined): '1:1' | '9:16' | '16:9' {
  const value = String(outputSize || '').trim().toLowerCase()
  const match = value.match(/^(\d+)\s*x\s*(\d+)$/)
  if (!match) return '9:16'
  const width = Number(match[1])
  const height = Number(match[2])
  if (!width || !height) return '9:16'
  if (width === height) return '1:1'
  return width > height ? '16:9' : '9:16'
}

export function buildVideoRequestPreview(input: {
  item: LivePhotoItem
  product?: LivePhotoProductSnapshot
  template: LivePhotoMotionTemplate
  startFramePath: string
  credentials: ModelCredentials
}): LivePhotoRequestPreview {
  const shot = buildLivePhotoVideoShotSpec({
    item: input.item,
    product: input.product,
    template: input.template,
    startFramePath: input.startFramePath,
  })
  let provider: AiProviderName | undefined
  try {
    provider = livePhotoVideoProviderChain(input.credentials)[0] || undefined
  } catch {
    provider = undefined
  }
  const model =
    provider === 'apifox_hub'
      ? String(
          resolveApifoxHubCredentials(input.credentials, 'video')?.referenceVideoModel ||
            resolveApifoxHubCredentials(input.credentials, 'video')?.startEndVideoModel ||
            resolveApifoxHubCredentials(input.credentials, 'video')?.imageToVideoModel ||
            resolveApifoxHubCredentials(input.credentials, 'video')?.textToVideoModel ||
            '',
        ).trim() || undefined
      : provider === 'grsai'
        ? String(input.credentials.grsaiVideoModel || '').trim() || undefined
        : String(input.credentials.videoModelPrimary || input.credentials.videoModelFallback || '').trim() || undefined
  return {
    provider,
    model,
    prompt: shot.prompt?.positive || shot.compiledPrompt || '',
    negativePrompt: shot.prompt?.negative || shot.compiledNegativePrompt || '',
    referenceImagePaths: [input.startFramePath].filter(Boolean),
  }
}

export function resolveLivePhotoVideoPreview(item: LivePhotoItem, credentials: ModelCredentials): LivePhotoRequestPreview | undefined {
  const startFramePath =
    String(item.generatedStillPath || '').trim() ||
    String(item.referenceImagePath || '').trim() ||
    String(item.cloneShotSnapshot?.imagePath || '').trim() ||
    String(item.cloneShotSnapshot?.videoPath || '').trim()
  if (!startFramePath) return item.videoPromptPreview
  return buildVideoRequestPreview({
    item,
    product: item.productSnapshot,
    template: item.sourceType === 'reference_replace' ? 'push_in' : 'ambient_sway',
    startFramePath,
    credentials,
  })
}

export function resolveLivePhotoVideoModel(credentials: ModelCredentials, provider: AiProviderName | undefined) {
  if (provider === 'apifox_hub') {
    const cfg = resolveApifoxHubCredentials(credentials, 'video')
    return (
      String(cfg?.referenceVideoModel || '').trim() ||
      String(cfg?.startEndVideoModel || '').trim() ||
      String(cfg?.imageToVideoModel || '').trim() ||
      String(cfg?.textToVideoModel || '').trim() ||
      undefined
    )
  }
  if (provider === 'grsai') {
    return String(credentials.grsaiVideoModel || '').trim() || undefined
  }
  return String(credentials.videoModelPrimary || credentials.videoModelFallback || '').trim() || undefined
}

export function resolveLivePhotoImagePreview(item: LivePhotoItem, credentials: ModelCredentials): LivePhotoRequestPreview | undefined {
  const referenceImagePath = String(item.referenceImagePath || '').trim()
  if (!item.productSnapshot) return item.imagePromptPreview
  try {
    const productSnapshot = item.productSnapshot as LivePhotoProductSnapshot
    return buildReferenceReplacementImagePromptPreview({
      product: productSnapshot,
      referenceImagePath,
      credentials,
      sceneInteraction: item.sceneInteraction,
      prompt: item.imagePromptPreview?.prompt,
      retryGuidance: buildLivePhotoRetryGuidance(item, productSnapshot),
    })
  } catch {
    return item.imagePromptPreview
  }
}

export function resolveLivePhotoReferenceImagePath(item: LivePhotoItem) {
  const candidates = [
    String(item.referenceImagePath || '').trim(),
    ...(Array.isArray(item.imagePromptPreview?.referenceImagePaths) ? item.imagePromptPreview.referenceImagePaths : []),
    ...(Array.isArray(item.videoPromptPreview?.referenceImagePaths) ? item.videoPromptPreview.referenceImagePaths : []),
    String(item.generatedStillPath || '').trim(),
  ]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return ''
}

export function buildReferenceReplacementImagePromptPreview(input: {
  product: LivePhotoProductSnapshot
  referenceImagePath: string
  credentials: ModelCredentials
  sceneInteraction?: LivePhotoSceneInteraction
  retryGuidance?: string[]
  prompt?: string
}) {
  const payload = bindLivePhotoReplacementInputs({
    referenceImagePath: input.referenceImagePath,
    product: input.product,
  })
  const replacementStrategy: LivePhotoReplacementStrategy =
    isEarringLikeLivePhotoProduct(input.product) || (Array.isArray(input.retryGuidance) && input.retryGuidance.length)
      ? 'erase_first'
      : 'default'
  const provider = resolveLivePhotoImageExecutionProvider(input.credentials)
  return buildImageRequestPreview({
    provider,
    model: resolveLivePhotoImageExecutionModel(input.credentials, provider),
    prompt: buildReferenceReplacementPrompt({
      product: input.product,
      productReferenceImagePaths: payload.productReferenceImagePaths,
      referenceImagePath: payload.referenceImagePath,
      sceneInteraction: input.sceneInteraction,
      retryGuidance: input.retryGuidance,
      strategy: replacementStrategy,
      prompt: input.prompt,
    }),
    negativePrompt: buildReferenceReplacementNegativePrompt({
      product: input.product,
      strategy: replacementStrategy,
      sceneInteraction: input.sceneInteraction,
    }),
    referenceImagePaths: payload.imagePaths,
  })
}

export function canSyncLivePhotoPromptVersion(item: LivePhotoItem) {
  if (item.sourceType !== 'reference_replace') return false
  if (item.packagingStatus === 'completed') return false
  if (String(item.generatedStillPath || '').trim()) return false
  if (String(item.imageTaskId || '').trim()) return false
  return true
}

export async function syncLivePhotoPromptVersionToPendingItems(promptVersion: LivePhotoPromptVersion) {
  const credentials = await cloneRepo.getCredentials()
  const items = await livePhotoRepo.list()
  let syncedCount = 0

  for (const item of items) {
    if (!canSyncLivePhotoPromptVersion(item) || !item.productSnapshot) continue
    const referenceImagePath = resolveLivePhotoReferenceImagePath(item)
    if (!referenceImagePath) continue
    const imagePromptPreview = buildReferenceReplacementImagePromptPreview({
      product: item.productSnapshot,
      referenceImagePath,
      credentials,
      sceneInteraction: item.sceneInteraction,
      retryGuidance: buildLivePhotoRetryGuidance(item, item.productSnapshot),
      prompt: promptVersion.prompt,
    })
    await livePhotoRepo.upsert({
      ...item,
      imagePromptPreview,
      promptVersionId: promptVersion.id,
      promptVersion: promptVersion.version,
      promptHash: promptVersion.promptHash,
      cacheKey: undefined,
      cacheHit: false,
      logs: [
        ...(Array.isArray(item.logs) ? item.logs : []),
        buildLivePhotoLog(`[live-photo] prompt synchronized to V${promptVersion.version}`),
      ].slice(-200),
      updatedAt: now(),
    })
    syncedCount += 1
  }

  return syncedCount
}

export async function ensureVideoCoverImage(videoPath?: string) {
  const source = String(videoPath || '').trim()
  if (!source) return undefined
  return (await generateThumbnailJpg({ filePath: source, atSec: 1 })) || undefined
}

export async function copyMotionSourceVideo(input: { sourceVideoPath: string; outputPath: string }) {
  await replaceWithLink(input.sourceVideoPath, input.outputPath, livePhotoRoot(''))
}

export async function writeLivePhotoVideoPreservingSource(input: { sourceVideoPath: string; outputPath: string }) {
  if (onCloudEngine()) await rm(input.outputPath, { force: true })
  try {
    await livePhotoDeps.runFfmpeg({
      args: [
        '-y',
        '-i',
        input.sourceVideoPath,
        '-map',
        '0:v:0',
        '-c',
        'copy',
        '-movflags',
        'use_metadata_tags+faststart',
        '-an',
        input.outputPath,
      ],
    })
    return
  } catch {
    await livePhotoDeps.runFfmpeg({
      args: [
        '-y',
        '-i',
        input.sourceVideoPath,
        '-map',
        '0:v:0',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        'use_metadata_tags+faststart',
        '-an',
        input.outputPath,
      ],
    })
  }
}
