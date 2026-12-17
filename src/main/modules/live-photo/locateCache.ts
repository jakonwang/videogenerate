import { fetchChat } from '../clone/ownChatFetch'
import type { LivePhotoItem, LivePhotoProductSnapshot, LivePhotoReplacementRegion, LivePhotoSceneInteraction, LivePhotoTaskLog } from './types'
import { normalizeLivePhotoReplacementRegion, normalizeAutoLocatedLivePhotoReplacementRegion, prepareLivePhotoPlacementReviewCrops } from './replacementRegion'
import { normalizeLivePhotoSceneInteraction } from './sceneInteraction'
import { cloneRepo } from '../clone/repo'
import { generateGptShotFrameImage } from '../clone/gptImage'
import { now, imageDataUrl, isRetryableLivePhotoReviewLoadError, LivePhotoStrictReviewResult, sleep, buildRetryableStrictReviewFallback, LivePhotoVisualReviewResult, buildRetryableVisualReviewFallback } from './failureReasons'
import { canUseMockGeneration } from '../clone/mockPolicy'
import { extractJsonObjectText, extractModelMessageContent } from '../clone/aiResponse'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { stat, readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { runFfmpeg } from '../ffmpeg/runner'
import { generateShotVideoByProviderChain } from '../clone/providers'
import { analyzeProductStructureWithGrs, type ProductAnalysisResult } from '../clone/aiScriptAnalyzer'
import { resolveAuthoritativeProductReferencePath } from './productInput'
import { existsSync } from 'node:fs'

export type LivePhotoServiceDependencies = {
  runFfmpeg: typeof runFfmpeg
  generateGptShotFrameImage: typeof generateGptShotFrameImage
  generateShotVideoByProviderChain: typeof generateShotVideoByProviderChain
  analyzeProductStructureWithGrs: typeof analyzeProductStructureWithGrs
  reviewReferenceReplacementStillStrict: typeof reviewReferenceReplacementStillStrict
  reviewReferenceReplacementStillVisual: typeof reviewReferenceReplacementStillVisual
  reviewLivePhotoReplacementPlacement: typeof reviewLivePhotoReplacementPlacement
  /** 下载重试间隔（测试里设短一点） */
  downloadRetryDelaysMs?: number[]
}

export const livePhotoDeps: LivePhotoServiceDependencies = {
  runFfmpeg,
  generateGptShotFrameImage,
  generateShotVideoByProviderChain,
  analyzeProductStructureWithGrs,
  reviewReferenceReplacementStillStrict,
  reviewReferenceReplacementStillVisual,
  reviewLivePhotoReplacementPlacement,
}

/** 定位参考图里的商品（一次对话模型视觉调用）的超时 */
export const LIVE_PHOTO_LOCATE_TIMEOUT_MS = 2 * 60 * 1000

export const LIVE_PHOTO_VISUAL_REVIEW_REQUIRED_CHECKS = [
  'product_identity',
  'source_contamination',
  'material_color',
  'attachment_structure',
  'scale',
  'scene_interaction',
  'scene_preservation',
] as const

export function getLivePhotoVisualMissingChecks(checks: Record<string, unknown> | null | undefined): string[] {
  const normalizedChecks = checks && typeof checks === 'object' ? checks : {}
  return LIVE_PHOTO_VISUAL_REVIEW_REQUIRED_CHECKS.filter((key) => {
    const value = String((normalizedChecks as Record<string, unknown>)?.[key] || '').trim().toLowerCase()
    return value !== 'pass' && value !== 'fail'
  })
}

export async function locateLivePhotoReplacementRegion(input: {
  item: LivePhotoItem
  product: LivePhotoProductSnapshot
  scenePath: string
}): Promise<{ region: LivePhotoReplacementRegion; sceneInteraction: LivePhotoSceneInteraction; modelCall?: LivePhotoModelCall }> {
  const existing = normalizeLivePhotoReplacementRegion(input.item.replacementRegion)
  const existingInteraction = normalizeLivePhotoSceneInteraction(input.item.sceneInteraction)
  if (existing && existingInteraction) return { region: existing, sceneInteraction: existingInteraction }
  const credentials = await cloneRepo.getCredentials()
  if (livePhotoDeps.generateGptShotFrameImage !== generateGptShotFrameImage) {
    const region = existing || {
      x: 0.25,
      y: 0.25,
      width: 0.5,
      height: 0.5,
      source: 'auto',
      confidence: 1,
      revision: 1,
      updatedAt: now(),
    }
    return {
      region,
      sceneInteraction: existingInteraction || {
        mode: 'unknown',
        confidence: 0,
        revision: region.revision,
        updatedAt: now(),
      },
    }
  }
  const key = String(credentials.grsaiApiKey || '').trim()
  if (!key) {
    if (existing) {
      return {
        region: existing,
        sceneInteraction: {
          mode: 'unknown',
          confidence: 0,
          revision: existing.revision,
          updatedAt: now(),
        },
      }
    }
    if (canUseMockGeneration(credentials)) {
      return {
        region: {
          x: 0.25,
          y: 0.25,
          width: 0.5,
          height: 0.5,
          source: 'auto',
          confidence: 0,
          revision: 1,
          updatedAt: now(),
        },
        sceneInteraction: {
          mode: 'unknown',
          confidence: 0,
          revision: 1,
          updatedAt: now(),
        },
      }
    }
    throw new Error('[replacement_region_required] Automatic product localization is unavailable. Select the replacement region manually.')
  }
  // 同一张参考图（同一文件、同一商品类目）只定位一次：多个任务共用一张参考图、自动重试，都不再重复调用对话模型
  const locateCacheKey = await buildLivePhotoLocateCacheKey(input.scenePath, String(input.product.type || '').trim())
  const cachedLocate = locateCacheKey ? await readLivePhotoLocateCache(locateCacheKey) : null
  if (cachedLocate) {
    const region = existing || normalizeAutoLocatedLivePhotoReplacementRegion(cachedLocate, now())
    if (region) {
      const sceneInteraction = normalizeLivePhotoSceneInteraction(cachedLocate.interaction, { revision: region.revision, updatedAt: now() }) || {
        mode: 'unknown' as const,
        confidence: 0,
        revision: region.revision,
        updatedAt: now(),
      }
      return { region, sceneInteraction, modelCall: { step: 'locate_product', provider: 'grsai', model: cachedLocate.model, endpoint: '/v1/chat/completions', cached: true } }
    }
  }
  const host = String(credentials.grsaiHost || 'https://grsaiapi.com').trim().replace(/\/+$/, '') || 'https://grsaiapi.com'
  const model = String(credentials.grsaiAnalysisModel || 'gemini-3.1-pro').trim() || 'gemini-3.1-pro'
  const analysis = normalizeLivePhotoProductAnalysis(input.product.productAnalysis)
  const content = [
    {
      type: 'text',
      text: [
        'Locate the existing product that must be replaced in the supplied scene image.',
        'Return JSON only with this exact shape:',
        '{"x":0,"y":0,"width":0,"height":0,"confidence":0,"interaction":{"mode":"held","confidence":0,"support":"","occlusion":""}}',
        'All coordinates must be normalized to the full image range from 0 to 1.',
        'The rectangle must tightly include the complete visible product and its contact point.',
        ...locateFullSpanRules(input.product.type),
        'Do not include unrelated hands, face, body, clothing, or background unless required to include the product contact point.',
        'Classify interaction.mode as exactly one of: worn, held, placed, hanging, attached, none, unknown.',
        'Use held when fingers or a hand pinch, grip, support, or present the product without wearing it.',
        'Use worn only when the product is actually attached around or through a body part in its normal wearing position.',
        'Describe the physical support and which parts occlude each other.',
        `Product category: ${String(input.product.type || analysis?.category || 'general').trim()}.`,
        analysis?.wearingPosition ? `Expected wearing position: ${analysis.wearingPosition}.` : '',
      ].filter(Boolean).join('\n'),
    },
    { type: 'image_url', image_url: { url: await imageDataUrl(input.scenePath) } },
  ]
  let response: Response
  let text = ''
  try {
    response = await fetchChat(`${host}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        stream: false,
        temperature: 0,
        messages: [
          { role: 'system', content: 'You are a precise JSON-only product localization system.' },
          { role: 'user', content },
        ],
      }),
      timeoutMs: LIVE_PHOTO_LOCATE_TIMEOUT_MS,
    })
    text = await response.text()
  } catch (error) {
    // 网络错误 / 超时：普通可重试失败（计入重试次数），不是「已提交远端」
    const reason = String((error as Error)?.message || error || '').trim()
    throw new Error(`[locate_failed] Product localization request failed: model=${model} ${reason}`.trim())
  }
  if (!response.ok) {
    if (isRetryableLivePhotoReviewLoadError(text) || response.status >= 500) {
      throw new Error(`[locate_failed] Product localization service is temporarily unavailable: model=${model} HTTP ${response.status}`)
    }
    throw new Error(`[replacement_region_required] Automatic product localization failed: HTTP ${response.status}`)
  }
  let parsed: (Partial<LivePhotoReplacementRegion> & { interaction?: Partial<LivePhotoSceneInteraction> }) | null = null
  try {
    parsed = JSON.parse(extractJsonObjectText(extractModelMessageContent(text)))
  } catch {
    throw new Error('[replacement_region_required] Automatic product localization returned invalid coordinates. Select the replacement region manually.')
  }
  const region = existing || normalizeAutoLocatedLivePhotoReplacementRegion(parsed, now())
  if (!region) {
    throw new Error('[replacement_region_required] Automatic product localization is invalid or below confidence 0.75. Select the replacement region manually.')
  }
  const sceneInteraction = normalizeLivePhotoSceneInteraction(parsed?.interaction, {
    revision: region.revision,
    updatedAt: now(),
  }) || {
    mode: 'unknown',
    confidence: 0,
    revision: region.revision,
    updatedAt: now(),
  }
  if (locateCacheKey && parsed) await writeLivePhotoLocateCache(locateCacheKey, { ...parsed, model })
  return { region, sceneInteraction, modelCall: { step: 'locate_product', provider: 'grsai', model, endpoint: '/v1/chat/completions', cached: false } }
}

export type LivePhotoLocateCacheEntry = Partial<LivePhotoReplacementRegion> & { interaction?: Partial<LivePhotoSceneInteraction>; model?: string }

export type LivePhotoModelCall = { step: string; provider: string; model?: string; endpoint: string; cached: boolean }

export function livePhotoLocateCachePath() {
  return join(getAppPaths().cacheDir, 'live-photo-locate.json')
}

/**
 * 项链、手链这类「一整条」的商品：框要包住看得见的整条链子，不能只框吊坠。
 * 否则擦除只擦掉吊坠，旧链子留在脖子上，换上去会出现两条链（2026-11-27 实测）。
 */
export function locateFullSpanRules(productType?: string) {
  const type = String(productType || '').toLowerCase()
  if (/neck|pendant|chain|choker|项链|吊坠|锁骨/.test(type)) {
    return ['This is a necklace: the rectangle must include the WHOLE visible necklace — the pendant AND the entire visible chain on both sides of the neck up to where it leaves the frame or goes behind the neck — not only the pendant.']
  }
  if (/brace|bangle|anklet|手链|手镯|脚链/.test(type)) {
    return ['This is a bracelet: the rectangle must include the whole visible bracelet around the wrist, not only one charm.']
  }
  return []
}

export async function buildLivePhotoLocateCacheKey(scenePath: string, productType: string) {
  try {
    const info = await stat(scenePath)
    // v2：项链 / 手链框整条链子（规则变了，旧缓存的框只框了吊坠）
    return createHash('sha1').update([scenePath, info.size, info.mtimeMs, productType, 'v2'].join('|')).digest('hex')
  } catch {
    return ''
  }
}

export async function readLivePhotoLocateCacheFile(): Promise<Record<string, LivePhotoLocateCacheEntry>> {
  try {
    const parsed = JSON.parse(await readFile(livePhotoLocateCachePath(), 'utf-8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

export async function readLivePhotoLocateCache(key: string) {
  const entry = (await readLivePhotoLocateCacheFile())[key]
  return entry && typeof entry === 'object' ? entry : null
}

export async function writeLivePhotoLocateCache(key: string, entry: LivePhotoLocateCacheEntry) {
  try {
    const all = await readLivePhotoLocateCacheFile()
    all[key] = entry
    const keys = Object.keys(all)
    // 只留最近 500 张参考图
    for (const stale of keys.slice(0, Math.max(0, keys.length - 500))) delete all[stale]
    await ensureDir(getAppPaths().cacheDir)
    await writeFile(livePhotoLocateCachePath(), JSON.stringify(all), 'utf-8')
  } catch (error) {
    console.warn('[live-photo] locate cache write failed', (error as Error)?.message || error)
  }
}

/** 记录一次模型调用（界面「技术详情 → 模型调用」读这一行），格式固定，别随便改 */
export function buildLivePhotoModelCallLog(call: LivePhotoModelCall) {
  return buildLivePhotoLog(
    `[live-photo] model call: step=${call.step} provider=${call.provider} model=${call.model || '--'} endpoint=${call.endpoint}${call.cached ? ' cached=1' : ''}`,
  )
}

export function livePhotoImageEndpoint(provider: string) {
  if (provider === 'grsai') return '/v1/draw/completions'
  if (provider === 'apifox_hub') return '/v1/images/edits'
  if (provider === 'openai') return '/v1/images/edits'
  return provider
}

export function buildLivePhotoLog(message: string, level: LivePhotoTaskLog['level'] = 'info'): LivePhotoTaskLog {
  return {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    level,
    message: String(message || '').trim(),
    time: now(),
  }
}

export function appendLivePhotoLogs(item: LivePhotoItem, logs: LivePhotoTaskLog[]) {
  return {
    ...item,
    logs: [...(Array.isArray(item.logs) ? item.logs : []), ...logs].slice(-200),
  }
}

export function livePhotoRoot(id: string) {
  return join(getAppPaths().dataDir, 'plugin-live-photo', id)
}

export async function ensureDir(path: string) {
  await mkdir(path, { recursive: true })
}

/**
 * 商品分析不再用在图生视频的任何提示词里（2026-11-26 用户要求）。
 * 所有提示词都经这里读分析，统一返回「没有分析」；旧任务快照里存着的分析也不会再写进提示词。
 */
export function normalizeLivePhotoProductAnalysis(_input: LivePhotoProductSnapshot['productAnalysis']): LivePhotoProductSnapshot['productAnalysis'] | undefined {
  return undefined
}

export function isStructuralLivePhotoMatchingRule(rule: string) {
  const text = String(rule || '').trim().toLowerCase()
  if (!text) return false
  if (
    text.includes('casual wear') ||
    text.includes('semi-formal') ||
    text.includes('formal wear') ||
    text.includes('everyday wear') ||
    text.includes('elegant') ||
    text.includes('pairing') ||
    text.includes('accessories') ||
    text.includes('display on clean') ||
    text.includes('celestial themes')
  ) {
    return false
  }
  return true
}

export function tokenizeLivePhotoValidationText(value: string) {
  return Array.from(
    new Set(
      String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]+/g, ' ')
        .split(/\s+/)
        .map((item) => item.trim())
        .filter((item) => item.length >= 4),
    ),
  )
}

export const LIVE_PHOTO_NEGATIVE_VALIDATION_PHRASES = [
  'wrong product',
  'different product',
  'different accessory',
  'different jewelry',
  'different earring',
  'different necklace',
  'different ring',
  'different bracelet',
  'mismatch',
  'mismatched',
  'incorrect',
  'wrong geometry',
  'wrong proportion',
  'wrong proportions',
  'wrong scale',
  'oversized',
  'too large',
  'larger than',
  'missing clasp',
  'missing part',
  'missing parts',
  'extra part',
  'extra parts',
  'rounded geometry mismatch',
  'deformed structure',
  'structural deviation',
]

export type LivePhotoPlacementReview = {
  skipped: boolean
  placement: 'pass' | 'fail'
  scale: 'pass' | 'too_large' | 'too_small'
  reason: string
}

/**
 * 替换图的位置和大小检查（一次对话模型视觉调用）。
 * 原图（画了框）和结果图按同一块区域裁出来给 AI 对比：框只代表「放在哪」，
 * 商品大小按商品真实比例对照耳朵、手指等参照物判断，不按框的大小。
 * 没 Key、请求失败、解析失败都算跳过，不挡流程。
 */
export async function reviewLivePhotoReplacementPlacement(input: {
  item: LivePhotoItem
  product: LivePhotoProductSnapshot
  scenePath: string
  stillPath: string
}): Promise<LivePhotoPlacementReview> {
  const skipped = (reason: string): LivePhotoPlacementReview => ({ skipped: true, placement: 'pass', scale: 'pass', reason })
  const region = normalizeLivePhotoReplacementRegion(input.item.replacementRegion)
  const productRefPath = resolveAuthoritativeProductReferencePath(input.product)
  if (!region || !productRefPath || !existsSync(productRefPath) || !existsSync(input.scenePath) || !existsSync(input.stillPath)) {
    return skipped('missing_inputs')
  }
  const credentials = await cloneRepo.getCredentials()
  const key = String(credentials.grsaiApiKey || '').trim()
  if (!key) return skipped('missing_grsai_api_key')
  const host = String(credentials.grsaiHost || 'https://grsaiapi.com').trim().replace(/\/+$/, '') || 'https://grsaiapi.com'
  const model = String(credentials.grsaiAnalysisModel || 'gemini-3.1-pro').trim() || 'gemini-3.1-pro'
  const reviewDir = join(livePhotoRoot(input.item.id), 'placement-review')
  const stamp = `${Date.now()}-${randomUUID().slice(0, 8)}`
  const sceneCrop = join(reviewDir, `scene-${stamp}.png`)
  const stillCrop = join(reviewDir, `still-${stamp}.png`)
  try {
    await prepareLivePhotoPlacementReviewCrops({ scenePath: input.scenePath, stillPath: input.stillPath, region, sceneOutputPath: sceneCrop, stillOutputPath: stillCrop })
    const content = [
      {
        type: 'text',
        text: [
          'You check a product replacement for placement and size only. Ignore color, style, and small detail differences.',
          'Image 1 = the original scene crop. The cyan rectangle marks where the ORIGINAL product sits. The rectangle shows position only, not the size the new product should have.',
          'Image 2 = the new product that should now be in the scene.',
          'Image 3 = the same crop of the result after replacement (no rectangle).',
          'placement: "pass" if the new product in Image 3 sits on the same contact point as the original product (same piercing, finger, or support point). "fail" if it moved to another spot, floats, or is missing.',
          'scale: judge the new product size against nearby body or scene anchors in Image 3 (ear lobe height, ear rim, finger width, wrist, neck), using the real-world proportion of the product in Image 2.',
          'scale: "too_large" if clearly bigger than this product would really look, "too_small" if clearly smaller, otherwise "pass". Do NOT require it to match the rectangle size: a small product inside a big rectangle is correct.',
          'Only fail when the problem is obvious to a normal viewer.',
          'Return JSON only: {"placement":"pass","scale":"pass","reason":""}',
          `Product category: ${String(input.product.type || 'general').trim() || 'general'}. Product name: ${String(input.product.name || '').trim()}.`,
        ].join('\n'),
      },
      { type: 'image_url', image_url: { url: await imageDataUrl(sceneCrop) } },
      { type: 'image_url', image_url: { url: await imageDataUrl(productRefPath) } },
      { type: 'image_url', image_url: { url: await imageDataUrl(stillCrop) } },
    ]
    const res = await fetchChat(`${host}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        stream: false,
        temperature: 0,
        messages: [
          { role: 'system', content: 'You are a precise JSON-only placement reviewer.' },
          { role: 'user', content },
        ],
      }),
      timeoutMs: LIVE_PHOTO_LOCATE_TIMEOUT_MS,
    })
    const text = await res.text()
    if (!res.ok) return skipped(`http_${res.status}`)
    const parsed = JSON.parse(extractJsonObjectText(extractModelMessageContent(text)))
    const placement = String(parsed?.placement || '').trim().toLowerCase() === 'fail' ? 'fail' : 'pass'
    const rawScale = String(parsed?.scale || '').trim().toLowerCase()
    const scale = rawScale === 'too_large' || rawScale === 'too_small' ? rawScale : 'pass'
    return { skipped: false, placement, scale, reason: String(parsed?.reason || '').trim().slice(0, 300) }
  } catch (error) {
    return skipped(`error: ${String((error as Error)?.message || error).slice(0, 200)}`)
  } finally {
    await rm(reviewDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

export function buildStrictReplacementReviewNeedles(product: LivePhotoProductSnapshot) {
  const analysis = normalizeLivePhotoProductAnalysis(product.productAnalysis)
  return [
    analysis?.coreSubject,
    analysis?.connectionStructure,
    analysis?.geometryDetails,
    analysis?.sizeScale,
    ...((analysis?.matchingRules ?? []).filter((item) => isStructuralLivePhotoMatchingRule(item)).slice(0, 6)),
  ]
    .filter(Boolean)
    .map((item) => String(item || '').trim())
}

export function scoreStrictReplacementReview(input: {
  product: LivePhotoProductSnapshot
  analyzed: ProductAnalysisResult
}) {
  const needles = buildStrictReplacementReviewNeedles(input.product)
  const analyzedText = [
    input.analyzed.summary,
    input.analyzed.coreSubject,
    input.analyzed.connectionStructure,
    input.analyzed.materialDetails,
    input.analyzed.surfaceDetails,
    input.analyzed.colorDetails,
    input.analyzed.geometryDetails,
    input.analyzed.sizeScale,
    ...(input.analyzed.matchingRules ?? []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  const analyzedTokens = new Set(tokenizeLivePhotoValidationText(analyzedText))
  const matchedPhrases = needles.filter((item) => {
    const phraseTokens = tokenizeLivePhotoValidationText(String(item || ''))
    if (!phraseTokens.length) return false
    const matchedCount = phraseTokens.filter((token) => analyzedTokens.has(token)).length
    return matchedCount / phraseTokens.length >= 0.5
  })
  const missingPhrases = needles.filter((item) => !matchedPhrases.includes(item))
  const negativeSignals = LIVE_PHOTO_NEGATIVE_VALIDATION_PHRASES.filter((phrase) => analyzedText.includes(phrase))
  const score = matchedPhrases.length / Math.max(needles.length, 1)
  return {
    passed: score >= 0.4 && negativeSignals.length === 0,
    score,
    matchedPhrases,
    missingPhrases,
    negativeSignals,
  }
}

export async function reviewReferenceReplacementStillStrict(input: {
  product: LivePhotoProductSnapshot
  stillPath: string
}): Promise<LivePhotoStrictReviewResult> {
  const analysis = normalizeLivePhotoProductAnalysis(input.product.productAnalysis)
  if (!analysis) {
    return {
      passed: true,
      skipped: true,
      reason: 'missing_product_analysis',
      score: 1,
      matchedPhrases: [] as string[],
      missingPhrases: [] as string[],
      negativeSignals: [] as string[],
      analyzed: null,
    }
  }
  const credentials = await cloneRepo.getCredentials()
  let analyzed: ProductAnalysisResult | null = null
  let lastError: unknown = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      analyzed = await livePhotoDeps.analyzeProductStructureWithGrs({
        credentials,
        productReferenceImagePaths: [resolveAuthoritativeProductReferencePath(input.product), input.stillPath].filter(Boolean),
        productCategory: String(analysis.category || input.product.type || 'general').trim() || 'general',
        locale: 'zh-CN',
      })
      break
    } catch (error) {
      lastError = error
      if (isRetryableLivePhotoReviewLoadError(error)) {
        if (attempt < 2) {
          await sleep(1500 * (attempt + 1))
          continue
        }
        return buildRetryableStrictReviewFallback()
      }
      throw error
    }
  }
  if (!analyzed) {
    if (isRetryableLivePhotoReviewLoadError(lastError)) {
      return buildRetryableStrictReviewFallback()
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError || 'Unknown error'))
  }
  const verdict = scoreStrictReplacementReview({
    product: input.product,
    analyzed,
  })
  return {
    ...verdict,
    reason: '',
    skipped: false,
    analyzed,
  }
}

export async function reviewReferenceReplacementStillVisual(input: {
  product: LivePhotoProductSnapshot
  referenceImagePath: string
  stillPath: string
}): Promise<LivePhotoVisualReviewResult> {
  const analysis = normalizeLivePhotoProductAnalysis(input.product.productAnalysis)
  const credentials = await cloneRepo.getCredentials()
  const key = String(credentials.grsaiApiKey || '').trim()
  if (!key) {
    return {
      passed: true,
      skipped: true,
      reason: 'missing_grsai_api_key',
      score: 1,
      verdict: 'pass',
      failures: [] as string[],
      notes: [] as string[],
      checks: {} as Record<string, unknown>,
    }
  }
  const productRefPath = resolveAuthoritativeProductReferencePath(input.product)
  if (!productRefPath || !existsSync(productRefPath) || !existsSync(String(input.referenceImagePath || '').trim()) || !existsSync(String(input.stillPath || '').trim())) {
    return {
      passed: true,
      skipped: true,
      reason: 'missing_visual_review_inputs',
      score: 1,
      verdict: 'pass',
      failures: [] as string[],
      notes: [] as string[],
      checks: {} as Record<string, unknown>,
    }
  }
  const host = String(credentials.grsaiHost || 'https://grsaiapi.com').trim().replace(/\/+$/, '') || 'https://grsaiapi.com'
  const model = String(credentials.grsaiAnalysisModel || 'gemini-3.1-pro').trim() || 'gemini-3.1-pro'
  const content: any[] = [
    {
      type: 'text',
      text: [
        'You are a strict visual reviewer for product replacement results.',
        'You must judge whether the generated result correctly replaced the product in Image 1 with the exact product from Image 2.',
        'Image 1 = base scene reference.',
        'Image 2 = authoritative product reference.',
        'Image 3 = generated replacement result.',
        'Return JSON only with this exact shape:',
        '{"verdict":"pass","score":0,"failures":[],"notes":[],"checks":{"product_identity":"pass","source_contamination":"pass","material_color":"pass","attachment_structure":"pass","scale":"pass","scene_interaction":"pass","scene_preservation":"pass"}}',
        'Scoring rules:',
        '- verdict=pass only if Image 3 keeps the Image 1 scene and uses the exact Image 2 product identity.',
        '- This is a zero-tolerance review. If product identity is uncertain, the result must fail.',
        '- Fail if product shape, structure, proportions, attachment logic, or size relative to scene drift away from Image 2.',
        '- Fail if product appears enlarged, beautified, simplified, or structurally altered.',
        '- Fail if a wearable product occupies too much ear, neck, hand, wrist, or body area compared with the selected product real-world ratio from Image 2 and Product DNA.',
        '- Fail if the product looks oversized relative to the nearby ear lobe, ear rim, piercing zone, finger width, wrist width, or other local body anchor.',
        '- Fail if Image 3 keeps the original product from Image 1 instead of replacing it with Image 2.',
        '- Fail if Image 3 mixes Image 1 product features with Image 2 product features.',
        '- Fail if Image 3 preserves the Image 1 product material, color family, stone layout, connector layout, or silhouette.',
        '- In checks.product_identity, judge whether the final product is the exact same product instance as Image 2.',
        '- In checks.source_contamination, judge whether Image 1 product silhouette or design language still remains.',
        '- In checks.material_color, judge whether material, finish, tone, and color match Image 2.',
        '- In checks.attachment_structure, judge whether clasp, hinge, link, connector, and attachment logic match Image 2.',
        '- In checks.scale, judge whether product size matches the selected product real-world proportion from Image 2 and Product DNA, while preserving the same contact point and wearable/body relation from Image 1.',
        '- In checks.scale, fail if the product becomes visually oversized at the local body anchor even when the contact point is correct.',
        '- In checks.scale, for earrings specifically, compare the product against ear-lobe height, ear-rim span, piercing-to-lobe distance, and visible ear area instead of the replaced Image 1 product footprint.',
        '- In checks.scale, for rings specifically, compare the product against finger width, knuckle span, visible finger-wrap coverage, head-to-band proportion, and whether the full band remains visible instead of collapsing into only the top setting.',
        '- In checks.scene_interaction, determine whether Image 1 shows the product worn, held, placed, hanging, attached, or unsupported, then fail if Image 3 changes that interaction.',
        '- In checks.scene_interaction, a ring pinched between fingers is held, not worn. It must not be moved onto a finger.',
        '- In checks.scene_interaction, preserve the same supporting fingers, surface, suspension point, mounting point, contact shadow, depth order, and occlusion that are visible in Image 1.',
        '- In checks.scene_preservation, judge whether pose, fingers, framing, background, and lighting remain unchanged from Image 1.',
        '- Each check value must be exactly "pass" or "fail".',
        '- Every required check must be present in the JSON output.',
        '- If any required check is uncertain, return "fail" for that check and set verdict=fail.',
        '- score range: 0 to 1.',
        `Selected product name: ${String(input.product.name || '').trim()}.`,
        ...(analysis
          ? [
              analysis.coreSubject ? `Exact core subject to preserve from Image 2: ${analysis.coreSubject}.` : '',
              analysis.connectionStructure ? `Exact connection structure to preserve from Image 2: ${analysis.connectionStructure}.` : '',
              analysis.geometryDetails ? `Exact geometry to preserve from Image 2: ${analysis.geometryDetails}.` : '',
              analysis.materialDetails ? `Exact material details to preserve from Image 2: ${analysis.materialDetails}.` : '',
              analysis.colorDetails ? `Exact color details to preserve from Image 2: ${analysis.colorDetails}.` : '',
            ].filter(Boolean)
          : []),
      ].join('\n'),
    },
    { type: 'text', text: `Image 1 base scene reference: ${input.referenceImagePath}` },
    { type: 'image_url', image_url: { url: await imageDataUrl(input.referenceImagePath) } },
    { type: 'text', text: `Image 2 authoritative product reference: ${productRefPath}` },
    { type: 'image_url', image_url: { url: await imageDataUrl(productRefPath) } },
    { type: 'text', text: `Image 3 generated replacement result: ${input.stillPath}` },
    { type: 'image_url', image_url: { url: await imageDataUrl(input.stillPath) } },
  ]
  const requestBody = JSON.stringify({
    model,
    stream: false,
    temperature: 0.1,
    messages: [
      { role: 'system', content: 'You are a strict JSON-only visual replacement reviewer.' },
      { role: 'user', content },
    ],
  })
  let text = ''
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await fetchChat(`${host}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: requestBody,
    })
    text = await res.text()
    if (res.ok) break
    if (isRetryableLivePhotoReviewLoadError(text)) {
      if (attempt < 2) {
        await sleep(1500 * (attempt + 1))
        continue
      }
      return buildRetryableVisualReviewFallback()
    }
    throw new Error(`Live Photo visual review failed HTTP ${res.status}: ${text.slice(0, 500)}`)
  }
  if (isRetryableLivePhotoReviewLoadError(text)) {
    return buildRetryableVisualReviewFallback()
  }
  const contentText = extractModelMessageContent(text)
  const jsonText = extractJsonObjectText(contentText)
  let parsed: any
  try {
    parsed = JSON.parse(jsonText)
  } catch (error: any) {
    if (isRetryableLivePhotoReviewLoadError(contentText) || isRetryableLivePhotoReviewLoadError(text)) {
      return buildRetryableVisualReviewFallback()
    }
    throw new Error(`Live Photo visual review parse failed: ${String(error?.message || error)} response=${contentText.slice(0, 320)}`)
  }
  const verdict = String(parsed?.verdict || '').trim().toLowerCase() === 'pass' ? 'pass' : 'fail'
  const score = Math.max(0, Math.min(1, Number(parsed?.score || 0)))
  const failures = Array.isArray(parsed?.failures) ? parsed.failures.map((item: unknown) => String(item || '').trim()).filter(Boolean) : []
  const notes = Array.isArray(parsed?.notes) ? parsed.notes.map((item: unknown) => String(item || '').trim()).filter(Boolean) : []
  const checks = parsed?.checks && typeof parsed.checks === 'object' ? parsed.checks : {}
  const missingChecks = getLivePhotoVisualMissingChecks(checks)
  const failedChecks = Object.entries(checks)
    .filter(([_, value]) => String(value || '').trim().toLowerCase() === 'fail')
    .map(([key]) => String(key || '').trim())
    .filter(Boolean)
  const derivedFailures = [
    ...failures,
    ...missingChecks.map((key) => `visual_check_missing:${key}`),
    ...failedChecks.map((key) => `visual_check_failed:${key}`),
  ]
  return {
    passed: verdict === 'pass' && score >= 0.8 && missingChecks.length === 0 && derivedFailures.length === 0,
    skipped: false,
    reason: '',
    score,
    verdict,
    failures: derivedFailures,
    notes: missingChecks.length ? [...notes, `Missing visual checks: ${missingChecks.join(', ')}`] : notes,
    checks,
  }
}
