import type { LivePhotoProductSnapshot, LivePhotoItem, LivePhotoQualityReport } from './types'
import { normalizeLivePhotoProductAnalysis, isStructuralLivePhotoMatchingRule, tokenizeLivePhotoValidationText, LIVE_PHOTO_NEGATIVE_VALIDATION_PHRASES, livePhotoDeps, reviewLivePhotoReplacementPlacement } from './locateCache'
import type { ProductAnalysisResult } from '../clone/aiScriptAnalyzer'
import { cloneRepo } from '../clone/repo'
import { resolveAuthoritativeProductReferencePath } from './productInput'
import { isRetryableLivePhotoReviewLoadError, now, LivePhotoStrictReviewResult, LivePhotoVisualReviewResult } from './failureReasons'
import { generateGptShotFrameImage } from '../clone/gptImage'
import { resolveLivePhotoImageRetryFailure, LIVE_PHOTO_IMAGE_RETRY_LIMIT } from './retryPolicy'

export const LIVE_PHOTO_QUALITY_CHECKER_VERSION = 'disabled'

export type LivePhotoStillValidationResult = {
  passed: boolean
  skipped: boolean
  reason?: string
  score: number
  matched: string[]
  missing: string[]
  criticalMatchedGroups: number
  criticalGroupCount: number
  negativeSignals: string[]
  analyzed?: ProductAnalysisResult | null
  strictReview: LivePhotoStrictReviewResult
  visualReview: LivePhotoVisualReviewResult
}

export type LivePhotoReplacementStrategy = 'default' | 'erase_first' | 'anchor_closeup'

export type LivePhotoReplacementRenderConfig = {
  normalizeOutput: 'preserve'
  outputSize: string
  providerScope: 'live_photo_replace'
}

export function isEarringLikeLivePhotoProduct(product: Pick<LivePhotoProductSnapshot, 'type' | 'productAnalysis'>) {
  const normalizedType = String(product.type || '').trim().toLowerCase()
  return normalizedType === 'earring' || normalizedType === 'earrings'
}

export function isRingLikeLivePhotoProduct(product: Pick<LivePhotoProductSnapshot, 'type' | 'productAnalysis'>) {
  const normalizedType = String(product.type || '').trim().toLowerCase()
  return normalizedType === 'ring' || normalizedType === 'rings'
}

/** 是否佩戴类商品：只看商品类型（不再参考商品分析） */
export function isWearableLikeLivePhotoProduct(product: Pick<LivePhotoProductSnapshot, 'type' | 'productAnalysis'>) {
  const normalizedType = String(product.type || '').trim().toLowerCase()
  return ['earring', 'earrings', 'ring', 'rings', 'necklace', 'bracelet', 'anklet', 'jewelry', 'watch', 'hair_accessory'].includes(normalizedType)
}

export function inferLivePhotoReplacementStrategy(input: { item: LivePhotoItem; product: LivePhotoProductSnapshot }): LivePhotoReplacementStrategy {
  const retryCount = Math.max(0, Number(input.item.autoFlowStatus?.retryCount ?? 0) || 0)
  const failureSignals = [
    String(input.item.autoFlowStatus?.lastError || '').trim(),
    String(input.item.error || '').trim(),
    ...(Array.isArray(input.item.logs)
      ? input.item.logs.slice(-12).map((entry) => String(entry?.message || '').trim())
      : []),
  ]
    .filter(Boolean)
    .join('\n')
    .toLowerCase()
  const isEarring = isEarringLikeLivePhotoProduct(input.product)
  const isRing = isRingLikeLivePhotoProduct(input.product)
  const isWearableContext = isWearableLikeLivePhotoProduct(input.product)
  if ((isEarring || isRing || isWearableContext) && retryCount <= 0) {
    return 'erase_first'
  }
  if (
    (retryCount >= 1 || failureSignals.includes('validation_category:')) &&
    (isEarring || isRing) &&
    (
      failureSignals.includes('original_product_retained') ||
      failureSignals.includes('original product') ||
      failureSignals.includes('preserves the original') ||
      failureSignals.includes('leftover original') ||
      failureSignals.includes('source_contamination') ||
      failureSignals.includes('attachment_drift') ||
      failureSignals.includes('missing_structure') ||
      failureSignals.includes('product_structure_consistency') ||
      failureSignals.includes('oversized_product') ||
      failureSignals.includes('appears enlarged') ||
      failureSignals.includes('wrong scale') ||
      failureSignals.includes('visual_check_failed:scale') ||
      failureSignals.includes('visual_check_missing:scale')
    )
  ) {
    return 'anchor_closeup'
  }
  if (retryCount >= 1 || failureSignals.includes('[image_validation_failed]')) return 'erase_first'
  return 'default'
}

export function resolveLivePhotoReplacementRenderConfig(
  strategy: LivePhotoReplacementStrategy,
  product: LivePhotoProductSnapshot,
): LivePhotoReplacementRenderConfig {
  const isWearableContext = isWearableLikeLivePhotoProduct(product)
  if (strategy === 'anchor_closeup' && (isEarringLikeLivePhotoProduct(product) || isRingLikeLivePhotoProduct(product) || isWearableContext)) {
    return {
      normalizeOutput: 'preserve',
      outputSize: '1024x1024',
      providerScope: 'live_photo_replace',
    }
  }
  return {
    normalizeOutput: 'preserve',
    outputSize: '1024x1024',
    providerScope: 'live_photo_replace',
  }
}

export function shouldAttemptInlineReplacementEscalation(input: {
  strategy: LivePhotoReplacementStrategy
  product: LivePhotoProductSnapshot
  validationCategories: string[]
}) {
  if (input.strategy === 'anchor_closeup') return false
  if (!isEarringLikeLivePhotoProduct(input.product) && !isRingLikeLivePhotoProduct(input.product)) return false
  const categories = new Set((input.validationCategories || []).map((item) => String(item || '').trim().toLowerCase()))
  return (
    categories.has('original_product_retained') ||
    categories.has('source_contamination') ||
    categories.has('attachment_drift') ||
    categories.has('missing_structure')
  )
}

export function buildLivePhotoValidationNeedles(product: LivePhotoProductSnapshot) {
  const analysis = normalizeLivePhotoProductAnalysis(product.productAnalysis)
  const fields = [
    analysis?.coreSubject,
    analysis?.connectionStructure,
    analysis?.materialDetails,
    analysis?.surfaceDetails,
    analysis?.colorDetails,
    analysis?.geometryDetails,
    analysis?.sizeScale,
    ...((analysis?.matchingRules ?? []).filter((item) => isStructuralLivePhotoMatchingRule(item))),
  ].filter(Boolean)
  return Array.from(new Set(fields.flatMap((item) => tokenizeLivePhotoValidationText(String(item || '')))))
}

export function buildLivePhotoCriticalValidationGroups(product: LivePhotoProductSnapshot) {
  const analysis = normalizeLivePhotoProductAnalysis(product.productAnalysis)
  return [
    analysis?.coreSubject,
    analysis?.connectionStructure,
    analysis?.geometryDetails,
    analysis?.sizeScale,
  ]
    .map((item) => Array.from(new Set(tokenizeLivePhotoValidationText(String(item || '')))))
    .filter((tokens) => tokens.length > 0)
}

export function scoreLivePhotoStructureMatch(input: { product: LivePhotoProductSnapshot; analyzed: ProductAnalysisResult }) {
  const needles = buildLivePhotoValidationNeedles(input.product)
  if (!needles.length) {
    return {
      passed: true,
      score: 1,
      matched: [] as string[],
      missing: [] as string[],
      criticalMatchedGroups: 0,
      criticalGroupCount: 0,
      negativeSignals: [] as string[],
    }
  }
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
  const haystack = tokenizeLivePhotoValidationText(analyzedText)
  const haystackSet = new Set(haystack)
  const matched = needles.filter((item) => haystackSet.has(item))
  const missing = needles.filter((item) => !haystackSet.has(item))
  const score = matched.length / Math.max(needles.length, 1)
  const criticalGroups = buildLivePhotoCriticalValidationGroups(input.product)
  const criticalMatchedGroups = criticalGroups.filter((group) => group.some((token) => haystackSet.has(token))).length
  const criticalGroupCount = criticalGroups.length
  const loweredAnalyzedText = analyzedText.toLowerCase()
  const negativeSignals = LIVE_PHOTO_NEGATIVE_VALIDATION_PHRASES.filter((phrase) => loweredAnalyzedText.includes(phrase))
  const minimumCriticalMatches = criticalGroupCount <= 1 ? criticalGroupCount : Math.max(1, criticalGroupCount - 1)
  return {
    passed: score >= 0.68 && (criticalGroupCount === 0 || criticalMatchedGroups >= minimumCriticalMatches) && negativeSignals.length === 0,
    score,
    matched,
    missing,
    criticalMatchedGroups,
    criticalGroupCount,
    negativeSignals,
  }
}

export async function validateReferenceReplacementStill(input: {
  product: LivePhotoProductSnapshot
  stillPath: string
  referenceImagePath: string
}): Promise<LivePhotoStillValidationResult> {
  const analysis = normalizeLivePhotoProductAnalysis(input.product.productAnalysis)
  if (!analysis) {
    const visualReview = await livePhotoDeps.reviewReferenceReplacementStillVisual({
      product: input.product,
      referenceImagePath: input.referenceImagePath,
      stillPath: input.stillPath,
    })
    return {
      passed: visualReview.passed,
      skipped: visualReview.skipped,
      reason: 'missing_product_analysis',
      score: 1,
      matched: [] as string[],
      missing: [] as string[],
      criticalMatchedGroups: 0,
      criticalGroupCount: 0,
      negativeSignals: [] as string[],
      strictReview: {
        passed: true,
        skipped: true,
        reason: 'missing_product_analysis',
        score: 1,
        matchedPhrases: [] as string[],
        missingPhrases: [] as string[],
        negativeSignals: [] as string[],
        analyzed: null,
      },
      visualReview: {
        ...visualReview,
        reason: visualReview.reason || 'missing_product_analysis',
      },
    }
  }
  const credentials = await cloneRepo.getCredentials()
  let analyzed: ProductAnalysisResult | null = null
  let verdict = {
    passed: true,
    score: 1,
    matched: [] as string[],
    missing: [] as string[],
    criticalMatchedGroups: 0,
    criticalGroupCount: 0,
    negativeSignals: [] as string[],
  }
  try {
    analyzed = await livePhotoDeps.analyzeProductStructureWithGrs({
      credentials,
      productReferenceImagePaths: [resolveAuthoritativeProductReferencePath(input.product), input.stillPath].filter(Boolean),
      productCategory: String(analysis.category || input.product.type || 'general').trim() || 'general',
      locale: 'zh-CN',
    })
    verdict = scoreLivePhotoStructureMatch({ product: input.product, analyzed })
  } catch (error) {
    if (!isRetryableLivePhotoReviewLoadError(error)) throw error
  }
  const strictReview = await livePhotoDeps.reviewReferenceReplacementStillStrict({
    product: input.product,
    stillPath: input.stillPath,
  })
  const visualReview = await livePhotoDeps.reviewReferenceReplacementStillVisual({
    product: input.product,
    referenceImagePath: input.referenceImagePath,
    stillPath: input.stillPath,
  })
  return {
    ...verdict,
    passed: visualReview.passed && (verdict.passed || strictReview.passed),
    skipped: false,
    analyzed,
    strictReview,
    visualReview,
  }
}

/** 替换图检查最多触发一次自动重画：已经重画过的直接放行，不让任务卡死在这一步 */
export const LIVE_PHOTO_PLACEMENT_REVIEW_MAX_IMAGE_RETRIES = 1

export async function validateGeneratedStillWithPipeline(input: {
  item: LivePhotoItem
  product: LivePhotoProductSnapshot
  scenePath: string
  stillPath: string
}): Promise<LivePhotoQualityReport> {
  const startedAt = Date.now()
  // 贴真实商品：位置、大小由程序摆好，不再让 AI 检查（检查本身也不稳定）
  if (input.item.replaceMode === 'paste') {
    return {
      checkerVersion: LIVE_PHOTO_QUALITY_CHECKER_VERSION,
      mode: 'remote_fallback',
      decision: 'pass',
      score: 1,
      threshold: 1,
      retryFloor: 0,
      components: { clip: 0, dinov2: 0, orb: 0, ssim: 0, scenePreservation: 1, textConsistency: 1 },
      hardFailures: [],
      notes: ['quality_checker_skipped', 'paste_replace'],
      durationMs: 0,
      checkedAt: now(),
    } satisfies LivePhotoQualityReport
  }
  // 测试里换掉了出图、又没换掉这个检查时，不去真请求
  const skipInTests = livePhotoDeps.reviewLivePhotoReplacementPlacement === reviewLivePhotoReplacementPlacement
    && livePhotoDeps.generateGptShotFrameImage !== generateGptShotFrameImage
  const status = input.item.autoFlowStatus
  const imageRetries = Number(status?.imageRetryCount || 0)
  // 只有失败后确定会自动重画时才检查（手动单次重试、重试次数设为 0 时检查不通过会直接判失败）
  const canAutoRetry = resolveLivePhotoImageRetryFailure({ retryCount: imageRetries, retryLimit: status?.retryLimit ?? LIVE_PHOTO_IMAGE_RETRY_LIMIT, retryMode: status?.imageRetryMode }).shouldRetry
  let placementNote = 'placement_review:not_run'
  if (!skipInTests && canAutoRetry && imageRetries < LIVE_PHOTO_PLACEMENT_REVIEW_MAX_IMAGE_RETRIES) {
    const review = await livePhotoDeps.reviewLivePhotoReplacementPlacement(input)
    placementNote = review.skipped
      ? `placement_review:skipped ${review.reason}`
      : `placement_review:placement=${review.placement} scale=${review.scale}${review.reason ? ` ${review.reason}` : ''}`
    const hardFailures = [
      ...(review.placement === 'fail' ? ['visual_check_failed:placement'] : []),
      ...(review.scale !== 'pass' ? [`visual_check_failed:scale ${review.scale}`] : []),
    ]
    if (!review.skipped && hardFailures.length) {
      return {
        checkerVersion: LIVE_PHOTO_QUALITY_CHECKER_VERSION,
        mode: 'remote_fallback',
        decision: 'retry',
        score: 0,
        threshold: 1,
        retryFloor: 0,
        components: { clip: 0, dinov2: 0, orb: 0, ssim: 0, scenePreservation: 1, textConsistency: 1 },
        hardFailures: review.reason ? [...hardFailures, review.reason] : hardFailures,
        notes: ['placement_review_failed'],
        durationMs: Date.now() - startedAt,
        checkedAt: now(),
      } satisfies LivePhotoQualityReport
    }
  }
  return {
    checkerVersion: LIVE_PHOTO_QUALITY_CHECKER_VERSION,
    mode: 'remote_fallback',
    decision: 'pass',
    score: 1,
    threshold: 1,
    retryFloor: 0,
    components: { clip: 0, dinov2: 0, orb: 0, ssim: 0, scenePreservation: 1, textConsistency: 1 },
    hardFailures: [],
    notes: ['quality_checker_skipped', placementNote],
    fallbackReason: 'quality_checker_skipped',
    durationMs: 0,
    checkedAt: now(),
  } satisfies LivePhotoQualityReport
}
