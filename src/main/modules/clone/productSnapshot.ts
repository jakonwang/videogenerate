import type { ShotSpec, CloneProject, CloneProductType, CloneConsistencyAssetsSnapshot } from './types'
import { normalizeProductType, now, isImageFilePath } from './serviceUtils'
import { resolveShotPromptProductType } from './storyboardReferences'
import { buildFinalShotVideoPositivePrompt, detectProductMode } from './prompt'
import { normalizeStoredProductAnalysis, buildBoundProductSnapshotText, buildProjectProductAnalysisText, computeProductReferenceSignature } from './productText'
import { productCoverPath } from '../../../shared/productCover'
import type { Product, ProductCanonicalSourceDiagnostic } from '../products/types'
import { productsRepo } from '../products/repo'
import { productAnalysisBoardPromptVersionService } from '../products/promptVersions'
import { cloneRepo } from './repo'
import { assertAnalysisBoardImageProviderReady } from './providerHelpers'
import { analyzeProductStructureWithGrs } from './aiScriptAnalyzer'
import { buildProductAnalysisBoard } from './productAnalysisBoard'
import { join, basename } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { syncProjectBlueprintLayers } from './projectSummary'
import { markStepsStale, clearIdentityGrid } from './autoRunWorkflow'
import { isEarringTarget } from './productCategory'
import { dropMissingReferenceFiles, referenceFileExists } from './referencePathDedupe'

/** 商品分析板的存放目录。以前放在临时目录，超过一天会被「清理临时文件」删掉，出片时就报找不到文件。 */
export function productAnalysisBoardDir(productId: string) {
  return join(getAppPaths().dataDir, 'product-library-analysis-board', productId)
}

/** 商品库里记着的分析板/标准源，只返回本机还在的；没了的当作没生成，调用方退回商品原图 */
export function usableProductGeneratedRefs(product: Product) {
  const board = String((product as any).analysisBoardPath || '').trim()
  const canonical = String((product as any).canonicalSourcePath || '').trim()
  return {
    analysisBoardPath: referenceFileExists(board) ? board : '',
    canonicalSourcePath: referenceFileExists(canonical) ? canonical : '',
  }
}

export function sanitizeLegacyShotPromptText(value: unknown, productType?: unknown) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  const normalizedType = String(productType || '').trim().toLowerCase()
  const earringLike =
    /earrings?/.test(normalizedType) ||
    /silver hoop earring|star-shaped dangles|drop earring|dangle earring|ear wearing|ear jewelry|zircon|stud earring/i.test(text)
  if (!earringLike) return text
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !/TEXT PRODUCT DESCRIPTION LOCK/i.test(line))
    .filter((line) => !/^Subject:/i.test(line))
    .filter((line) => !/camera presence|Chinese-speaking social-commerce expression style|calm confident expression|presenter|host-style|spokesperson|talking-head/i.test(line))
    .filter((line) => !/silver hoop earring|star-shaped dangles|drop earring|dangle earring/i.test(line))
    .map((line) =>
      /Preserve original storyboard\/reference scene:/i.test(line)
        ? 'Preserve original storyboard/reference scene: Extreme close-up of ear wearing the earring.'
        : line,
    )
  return lines.join('\n').trim()
}

export function inferEarringLikePromptTarget(input: {
  productType?: unknown
  visualDescription?: unknown
  generationPrompt?: unknown
  actionDescription?: unknown
  productFocus?: unknown
  materialNeed?: unknown
  productIdentityText?: unknown
}) {
  const haystack = [
    input.productType,
    input.visualDescription,
    input.generationPrompt,
    input.actionDescription,
    input.productFocus,
    input.materialNeed,
    input.productIdentityText,
  ]
    .map((item) => String(item || '').toLowerCase())
    .join('\n')
  // An explicit category always wins; text is only consulted for `general`.
  return isEarringTarget(input.productType, haystack)
}

export function getProjectComposeOptimizationPatch(project: CloneProject) {
  return project.finalCompose?.composeSummary?.upstreamOptimizationPatch
}

export function getProjectComposeBodyUpgradePlan(project: CloneProject) {
  return project.finalCompose?.composeSummary?.bodyUpgradePlan
}

export function buildEffectiveVideoCompiledPrompt(input: {
  shot: ShotSpec
  project?: CloneProject
  productType?: CloneProductType
  productIdentityText?: string
}) {
  const resolvedProductType =
    input.productType && input.productType !== 'general'
      ? normalizeProductType(input.productType)
      : resolveShotPromptProductType(input.project, input.shot)
  const productIdentityText = ''
  const modelIdentityText = 'Use the storyboard reference image directly. Do not restate product identity or model identity in text.'
  const earringLike = inferEarringLikePromptTarget({
    productType: resolvedProductType,
    visualDescription: input.shot.visualDescription,
    generationPrompt: input.shot.generationPrompt,
    actionDescription: input.shot.actionDescription,
    productFocus: input.shot.productFocus,
    materialNeed: input.shot.materialNeed,
    productIdentityText,
  })
  const normalizedShot = earringLike
    ? {
        ...input.shot,
        productType: 'earrings' as CloneProductType,
        // Keep what the reference shot shows (minus lines naming the old earring); the fixed text is only a fallback.
        visualDescription:
          sanitizeLegacyShotPromptText(String(input.shot.visualDescription || '').trim(), 'earrings') ||
          'Extreme close-up of ear wearing the earring.',
        generationPrompt: sanitizeLegacyShotPromptText(String(input.shot.generationPrompt || '').trim(), 'earrings'),
        actionDescription: sanitizeLegacyShotPromptText(String(input.shot.actionDescription || '').trim(), 'earrings'),
        productFocus: 'Preserve shape, proportions, and structure. Avoid deformation or redesign.',
      }
    : input.shot
  const composeProject = input.project
  return buildFinalShotVideoPositivePrompt({
    shot: normalizedShot,
    modelIdentityText,
    productIdentityText,
    productMode: detectProductMode(resolvedProductType),
    composeOptimizationPatch: composeProject ? getProjectComposeOptimizationPatch(composeProject) : undefined,
    composeBodyUpgradePlan: composeProject ? getProjectComposeBodyUpgradePlan(composeProject) : undefined,
  })
}

export async function syncProjectBoundProductSnapshotFromLibrary(project: CloneProject) {
  if (!project.productId) return project
  const product = await getProductById(project.productId)
  if (!product) return project
  const originalRefs = collectCloneProductImageRefs(product)
  const normalizedProductAnalysis = normalizeStoredProductAnalysis((product as any).productAnalysis, normalizeProductType(String(product.type || 'general')))
  const { analysisBoardPath, canonicalSourcePath } = usableProductGeneratedRefs(product)
  const frozenReferenceImagePaths = analysisBoardPath
    ? [analysisBoardPath]
    : Array.from(new Set([canonicalSourcePath].filter(Boolean)))
  const boundAt = project.boundProductSnapshot?.boundAt || project.baseBlueprint?.consistencyAssets?.boundProductSnapshot?.boundAt || project.blueprint?.consistencyAssets?.boundProductSnapshot?.boundAt || now()
  const nextSnapshot: NonNullable<CloneProject['boundProductSnapshot']> = {
    id: product.id,
    name: String(product.name || '').trim(),
    type: String(product.type || '').trim(),
    storyboardTemplateType:
      (product as any).storyboardTemplateType === 'general' ||
      (product as any).storyboardTemplateType === 'jewelry' ||
      (product as any).storyboardTemplateType === 'ecommerce_packaging' ||
      (product as any).storyboardTemplateType === 'lifestyle_interaction'
        ? (product as any).storyboardTemplateType
        : undefined,
    remark: String(product.remark || '').trim() || undefined,
    coverImagePath: String(product.coverImagePath || originalRefs[0] || '').trim() || undefined,
    analysisBoardPath: analysisBoardPath || undefined,
    analysisBoardStatus: analysisBoardPath ? 'done' : 'idle',
    canonicalSourcePath: analysisBoardPath ? analysisBoardPath : canonicalSourcePath || String(originalRefs[0] || '').trim() || undefined,
    canonicalSourceStatus: analysisBoardPath || canonicalSourcePath ? 'done' : 'idle',
    productAnalysis: normalizedProductAnalysis,
    originalImagePaths: originalRefs,
    frozenReferenceImagePaths: frozenReferenceImagePaths.length ? frozenReferenceImagePaths : originalRefs,
    boundAt,
    updatedAt: now(),
  }
  const next = { ...project, boundProductSnapshot: nextSnapshot }
  if (next.baseBlueprint?.consistencyAssets) {
    next.baseBlueprint = {
      ...next.baseBlueprint,
      consistencyAssets: {
        ...next.baseBlueprint.consistencyAssets,
        boundProductSnapshot: nextSnapshot,
        originalProductReferenceImages: originalRefs,
        sanitizedProductReferenceImages: frozenReferenceImagePaths.length ? frozenReferenceImagePaths : originalRefs,
        productReferenceImages: frozenReferenceImagePaths.length ? frozenReferenceImagePaths : originalRefs,
        productAnalysis: normalizedProductAnalysis,
        productImageSanitization: {
          ...(next.baseBlueprint.consistencyAssets.productImageSanitization ?? {
            status: 'idle',
            originalPaths: [],
            sanitizedPaths: [],
            failedPaths: [],
            diagnostics: [],
            updatedAt: now(),
          }),
          status: 'done',
          originalPaths: originalRefs,
          sanitizedPaths: frozenReferenceImagePaths.length ? frozenReferenceImagePaths : originalRefs,
          failedPaths: [],
          updatedAt: now(),
        },
        updatedAt: now(),
      },
    }
  }
  if (next.blueprint?.consistencyAssets) {
    next.blueprint = {
      ...next.blueprint,
      consistencyAssets: {
        ...next.blueprint.consistencyAssets,
        boundProductSnapshot: nextSnapshot,
        originalProductReferenceImages: originalRefs,
        sanitizedProductReferenceImages: frozenReferenceImagePaths.length ? frozenReferenceImagePaths : originalRefs,
        productReferenceImages: frozenReferenceImagePaths.length ? frozenReferenceImagePaths : originalRefs,
        productAnalysis: normalizedProductAnalysis,
        productImageSanitization: {
          ...(next.blueprint.consistencyAssets.productImageSanitization ?? {
            status: 'idle',
            originalPaths: [],
            sanitizedPaths: [],
            failedPaths: [],
            diagnostics: [],
            updatedAt: now(),
          }),
          status: 'done',
          originalPaths: originalRefs,
          sanitizedPaths: frozenReferenceImagePaths.length ? frozenReferenceImagePaths : originalRefs,
          failedPaths: [],
          updatedAt: now(),
        },
        updatedAt: now(),
      },
    }
  }
  next.originalProductReferenceImagePaths = originalRefs
  next.sanitizedProductReferenceImagePaths = frozenReferenceImagePaths.length ? frozenReferenceImagePaths : originalRefs
  next.productReferenceImagePaths = frozenReferenceImagePaths.length ? frozenReferenceImagePaths : originalRefs
  return next
}

export function resolveBoundCanonicalSourcePath(project: CloneProject) {
  const snapshot = project.boundProductSnapshot || project.baseBlueprint?.consistencyAssets?.boundProductSnapshot || project.blueprint?.consistencyAssets?.boundProductSnapshot
  const snapshotBoard = String((snapshot as any)?.analysisBoardPath || '').trim()
  if (snapshotBoard && referenceFileExists(snapshotBoard)) return snapshotBoard
  const snapshotCanonical = String(snapshot?.canonicalSourcePath || '').trim()
  if (snapshotCanonical && referenceFileExists(snapshotCanonical)) return snapshotCanonical

  const candidates = dropMissingReferenceFiles([
    ...(project.sanitizedProductReferenceImagePaths ?? []),
    ...(project.baseBlueprint?.consistencyAssets?.sanitizedProductReferenceImages ?? []),
    ...(project.blueprint?.consistencyAssets?.sanitizedProductReferenceImages ?? []),
    ...(project.productReferenceImagePaths ?? []),
    ...(project.blueprint?.shots?.flatMap((shot) => shot.sanitizedProductReferenceImagePaths ?? []) ?? []),
    ...(project.blueprint?.shots?.flatMap((shot) => shot.productReferenceImagePaths ?? []) ?? []),
    ...(project.originalProductReferenceImagePaths ?? []),
  ]
    .map((item) => String(item || '').trim())
    .filter(Boolean))

  const canonicalLike = candidates.find((item) => item.toLowerCase().includes('canonical_source'))
  if (canonicalLike) return canonicalLike
  return candidates[0] || ''
}

export function hasReusableBoundProductSnapshot(project: CloneProject) {
  return Boolean(resolveBoundCanonicalSourcePath(project) && resolveProductSnapshotText(project))
}

export function resolveProductSnapshotText(project: CloneProject, fallbackProductType?: CloneProductType) {
  const snapshotText = buildBoundProductSnapshotText(project)
  if (snapshotText) return snapshotText
  return buildProjectProductAnalysisText(project, fallbackProductType)
}

export function analysisProductRefs(project: CloneProject): string[] {
  const preferred = [
    ...(project.sanitizedProductReferenceImagePaths ?? []),
    ...(project.baseBlueprint?.consistencyAssets?.sanitizedProductReferenceImages ?? []),
    ...(project.blueprint?.consistencyAssets?.sanitizedProductReferenceImages ?? []),
    ...(project.originalProductReferenceImagePaths ?? []),
    ...(project.baseBlueprint?.consistencyAssets?.originalProductReferenceImages ?? []),
    ...(project.blueprint?.consistencyAssets?.originalProductReferenceImages ?? []),
  ]
  return dropMissingReferenceFiles(Array.from(new Set(preferred.map((item) => String(item || '').trim()).filter(Boolean))))
}

export function collectCloneProductImageRefs(product: Product): string[] {
  const imageRefs = Array.isArray((product as any).images)
    ? ((product as any).images as Array<{ filePath?: string }>).map((item) => String(item?.filePath || '').trim())
    : []
  const legacyRefs = Object.values(product.assets ?? {})
    .flatMap((assets) => (assets ?? []).map((asset) => String(asset?.filePath || '').trim()))
  // 多角度图只照第一张画：有多张时封面排第一
  const cover = productCoverPath(product)
  const refs = [...(imageRefs.includes(cover) ? [cover] : []), ...imageRefs, ...legacyRefs].filter((filePath) => filePath && isImageFilePath(filePath))
  return Array.from(new Set(refs))
}

export async function getProductById(productId: string) {
  const products = await productsRepo.list()
  return products.find((item) => item.id === productId) || null
}

export function buildBoardGenerationDiagnostics(input: {
  productRefs: string[]
  canonicalPath?: string
  boardPath?: string
  prompt: string
  boardSourceDiagnostics?: ProductCanonicalSourceDiagnostic[]
}): ProductCanonicalSourceDiagnostic[] {
  const canonicalDiagnostics: ProductCanonicalSourceDiagnostic[] = input.productRefs.map((originalPath) => ({
    originalPath,
    sanitizedPath: input.canonicalPath || undefined,
    status: input.canonicalPath ? 'sanitized' : 'failed',
    note: input.canonicalPath ? 'Canonical product source generated successfully' : 'Canonical product source generation failed',
    prompt: input.prompt,
    fallbackToOriginal: !input.canonicalPath,
  }))
  const boardDiagnostics: ProductCanonicalSourceDiagnostic[] = input.productRefs.map((originalPath) => ({
    originalPath,
    sanitizedPath: input.boardPath || undefined,
    status: input.boardPath ? 'sanitized' : 'failed',
    note: input.boardPath ? 'Multi-angle product board generated successfully' : 'Multi-angle product board generation failed',
    prompt: input.prompt,
    fallbackToOriginal: !input.boardPath,
  }))
  const sourceDiagnostics: ProductCanonicalSourceDiagnostic[] = (input.boardSourceDiagnostics ?? []).map((item) => ({
    originalPath: item.originalPath,
    sanitizedPath: item.sanitizedPath,
    status: item.status,
    note: item.note || 'Board source sanitization result',
    prompt: item.prompt,
    fallbackToOriginal: item.fallbackToOriginal,
  }))
  return [...canonicalDiagnostics, ...boardDiagnostics, ...sourceDiagnostics]
}

/* Legacy canonical-source extraction path retired in favor of direct product refs.
async function ensureProductCanonicalSourceCache(input: {
  product: Product
  productRefs: string[]
  productType: CloneProductType
}) {
  const productRefs = Array.from(new Set(input.productRefs.map((item) => String(item || '').trim()).filter(Boolean)))
  const signature = computeProductReferenceSignature(productRefs)
  const prompt = getProductCanonicalSourcePrompt()
  const existingBoardPath = String(input.product.analysisBoardPath || '').trim()
  const existingProductAnalysis = normalizeStoredProductAnalysis((input.product as any).productAnalysis, input.productType)
  const hasReadyBoardAndAnalysis =
    String(input.product.analysisBoardStatus || '').trim() === 'done' &&
    Boolean(existingBoardPath) &&
    Boolean(existingProductAnalysis)

  if (hasReadyBoardAndAnalysis) {
    const reusedProduct = await productsRepo.upsert({
      ...input.product,
      analysisSourceSignature: signature,
      canonicalSourceSourceSignature: String(input.product.canonicalSourceSourceSignature || signature).trim() || signature,
    })
    return {
      product: reusedProduct,
      canonicalRefs: [existingBoardPath],
      fallbackToOriginal: false,
    }
  }

  const cacheValid =
    (input.product.analysisBoardStatus === 'done' || input.product.canonicalSourceStatus === 'done') &&
    String(input.product.analysisBoardPath || input.product.canonicalSourcePath || '').trim() &&
    String(input.product.analysisSourceSignature || input.product.canonicalSourceSourceSignature || '').trim() === signature

  if (cacheValid) {
    const boardPath = String(input.product.analysisBoardPath || '').trim()
    const canonicalPath = String(input.product.canonicalSourcePath || '').trim()
    return {
      product: input.product,
      canonicalRefs: [boardPath || canonicalPath].filter(Boolean),
      fallbackToOriginal: false,
    }
  }

  const processingProduct = await productsRepo.upsert({
    ...input.product,
    analysisBoardStatus: 'processing',
    analysisBoardPrompt: prompt,
    analysisBoardDiagnostics: [],
    analysisBoardUpdatedAt: now(),
    analysisSourceSignature: signature,
    canonicalSourceStatus: 'processing',
    canonicalSourcePrompt: prompt,
    canonicalSourceDiagnostics: [],
    canonicalSourceUpdatedAt: now(),
    canonicalSourceSourceSignature: signature,
  })
  let latestProductState = processingProduct

  try {
    const creds = await cloneRepo.getCredentials()
    assertAnalysisBoardImageProviderReady(creds)
    const existingCanonicalPath = String((latestProductState as any).canonicalSourcePath || '').trim()
    const existingCanonicalReady = String((latestProductState as any).canonicalSourceStatus || '').trim() === 'done'
    if (existingCanonicalReady && existingCanonicalPath) {
      const boardPath = await buildProductAnalysisBoard({
        credentials: creds,
        imagePaths: [existingCanonicalPath],
        outDir: productAnalysisBoardDir(processingProduct.id),
        filePrefix: processingProduct.id,
        allowFallback: false,
      })
      const nextProduct = await productsRepo.upsert({
        ...latestProductState,
        analysisBoardPath: boardPath || undefined,
        analysisBoardStatus: boardPath ? 'done' : 'failed',
        analysisBoardPrompt: prompt,
        analysisBoardDiagnostics: [
          {
            originalPath: existingCanonicalPath,
            sanitizedPath: boardPath || undefined,
            status: boardPath ? 'kept' : 'failed',
            note: boardPath
              ? '标准图已存在，已直接重试多角度分析画板。'
              : '标准图已生成成功，但多角度分析画板生成失败，可直接重试画板阶段。',
            prompt,
            fallbackToOriginal: false,
          },
        ],
        analysisBoardUpdatedAt: now(),
        analysisSourceSignature: signature,
        canonicalSourceStatus: 'done',
        canonicalSourceUpdatedAt: now(),
        canonicalSourceSourceSignature: signature,
      })
      latestProductState = nextProduct
      return {
        product: nextProduct,
        canonicalRefs: boardPath ? [boardPath] : [],
        fallbackToOriginal: !boardPath,
      }
    }
    const directWhiteProduct = await tryUseDirectWhiteBackgroundProduct({
      productId: processingProduct.id,
      productType: input.productType,
      productRefs,
      processingProduct,
      prompt,
      signature,
    })
    if (directWhiteProduct) {
      latestProductState = directWhiteProduct
      return {
        product: directWhiteProduct,
        canonicalRefs: directWhiteProduct.analysisBoardPath ? [directWhiteProduct.analysisBoardPath] : [],
        fallbackToOriginal: false,
      }
    }
    const canonicalSourceSanitization = await sanitizeProductReferenceImages({
      cloneProjectId: processingProduct.id,
      productType: input.productType,
      originalPaths: productRefs,
      outDir: join(getAppPaths().tmpDir, 'product-library-canonical-source', processingProduct.id),
    })
    const canonicalSourceRefs = Array.from(
      new Set(canonicalSourceSanitization.sanitizedPaths.map((item) => String(item || '').trim()).filter(Boolean)),
    )
    const canonicalPath = canonicalSourceRefs[0] || ''
    if (!canonicalPath) {
      throw new Error('商品标准图生成失败：未能抽离出纯商品图，请优先上传清晰无遮挡的单张商品图。')
    }
    let productAnalysis =
      normalizeStoredProductAnalysis((processingProduct as any).productAnalysis, input.productType) ||
      {
        ...buildFallbackProductAnalysis(input.productType),
        updatedAt: now(),
      }
    if (canonicalPath) {
      try {
        const analyzedResult = await analyzeProductStructureWithGrs({
          credentials: await cloneRepo.getCredentials(),
          productReferenceImagePaths: [canonicalPath, ...productRefs].filter(Boolean),
          productCategory: input.productType,
          locale: 'zh-CN',
        })
        productAnalysis = {
          ...analyzedResult,
          category: normalizeProductType(analyzedResult.category || input.productType),
          updatedAt: now(),
        }
      } catch (error: any) {
        console.warn('[product-library] product-analysis-fallback', {
          productId: processingProduct.id,
          message: String(error?.message ?? error ?? ''),
        })
        productAnalysis = {
          ...productAnalysis,
          updatedAt: now(),
        }
      }
    }
    const canonicalSuccessProduct = await productsRepo.upsert({
      ...processingProduct,
      canonicalSourcePath: canonicalPath || undefined,
      canonicalSourceStatus: canonicalPath ? 'done' : 'failed',
      canonicalSourcePrompt: prompt,
      canonicalSourceDiagnostics: buildBoardGenerationDiagnostics({
        productRefs,
        canonicalPath: canonicalPath || undefined,
        boardPath: undefined,
        prompt,
        boardSourceDiagnostics: canonicalSourceSanitization.diagnostics,
      }),
      canonicalSourceUpdatedAt: now(),
      canonicalSourceSourceSignature: signature,
      analysisBoardPath: undefined,
      analysisBoardStatus: 'processing',
      analysisBoardPrompt: prompt,
      analysisBoardDiagnostics: [],
      analysisBoardUpdatedAt: now(),
      analysisSourceSignature: signature,
      productAnalysis,
    })
    latestProductState = canonicalSuccessProduct
    const boardPath = await buildProductAnalysisBoard({
      credentials: creds,
      imagePaths: [canonicalPath],
      outDir: productAnalysisBoardDir(processingProduct.id),
      filePrefix: processingProduct.id,
      allowFallback: false,
    })
    const nextProduct = await productsRepo.upsert({
      ...canonicalSuccessProduct,
      analysisBoardPath: boardPath || undefined,
      analysisBoardStatus: boardPath ? 'done' : 'failed',
      analysisBoardPrompt: prompt,
      analysisBoardDiagnostics: buildBoardGenerationDiagnostics({
        productRefs,
        canonicalPath: canonicalPath || undefined,
        boardPath: boardPath || undefined,
        prompt,
        boardSourceDiagnostics: canonicalSourceSanitization.diagnostics,
      }),
      analysisBoardUpdatedAt: now(),
      analysisSourceSignature: signature,
    })
    latestProductState = nextProduct
    return {
      product: nextProduct,
      canonicalRefs: boardPath ? [boardPath] : [],
      fallbackToOriginal: !boardPath,
    }
  } catch (error: any) {
    const preserveCanonical =
      String((latestProductState as any).canonicalSourcePath || '').trim() ||
      ((latestProductState as any).canonicalSourceStatus === 'done')
    const failedProduct = await productsRepo.upsert({
      ...latestProductState,
      analysisBoardPath: undefined,
      analysisBoardStatus: 'failed',
      analysisBoardPrompt: prompt,
      analysisBoardDiagnostics: [
        {
          originalPath: productRefs[0] || '',
          status: 'failed',
          note: String(error?.message ?? error ?? 'Product analysis board generation failed'),
          prompt,
          fallbackToOriginal: true,
        },
      ],
      analysisBoardUpdatedAt: now(),
      analysisSourceSignature: signature,
      canonicalSourcePath: preserveCanonical ? latestProductState.canonicalSourcePath : undefined,
      canonicalSourceStatus: preserveCanonical ? latestProductState.canonicalSourceStatus ?? 'done' : 'failed',
      canonicalSourcePrompt: prompt,
      canonicalSourceDiagnostics: preserveCanonical
        ? latestProductState.canonicalSourceDiagnostics ?? []
        : [
            {
              originalPath: productRefs[0] || '',
              status: 'failed',
              note: String(error?.message ?? error ?? 'Product analysis board generation failed'),
              prompt,
              fallbackToOriginal: true,
            },
          ],
      canonicalSourceUpdatedAt: now(),
      canonicalSourceSourceSignature: signature,
    })
    return {
      product: failedProduct,
      canonicalRefs: [],
      fallbackToOriginal: true,
    }
  }
}
*/

export const productCanonicalSourceRefreshJobs = new Set<string>()

export async function refreshProductCanonicalSourceFromLibrary(input: { productId: string; force?: boolean }) {
  const product = await getProductById(input.productId)
  if (!product) throw new Error('「我的款式」里的商品不存在')
  const productRefs = collectCloneProductImageRefs(product)
  if (!productRefs.length) throw new Error('当前商品没有可用于生成标准源的图片')
  const productKey = String(product.id || input.productId).trim()
  const signature = computeProductReferenceSignature(productRefs)
  const prompt = (await productAnalysisBoardPromptVersionService.getActive()).prompt
  const directPath = String(productRefs[0] || '').trim()
  const boardFilePrefix = input.force ? `${product.id}_analysis_board_${now()}` : product.id
  const processingProduct = await productsRepo.upsert({
    ...product,
    analysisBoardPath: undefined,
    analysisBoardStatus: 'processing',
    analysisBoardPrompt: prompt,
    analysisBoardDiagnostics: [],
    analysisBoardUpdatedAt: now(),
    analysisSourceSignature: signature,
    canonicalSourcePath: directPath || undefined,
    canonicalSourceStatus: directPath ? 'done' : 'failed',
    canonicalSourcePrompt: prompt,
    canonicalSourceDiagnostics: directPath
      ? [
          {
            originalPath: directPath,
            sanitizedPath: directPath,
            status: 'kept',
            note: '已按手动直通模式使用原图，不再执行标准图提纯。',
            prompt,
            fallbackToOriginal: false,
          },
        ]
      : [],
    canonicalSourceUpdatedAt: now(),
    canonicalSourceSourceSignature: signature,
  })
  let latestProductState = processingProduct

  if (!productCanonicalSourceRefreshJobs.has(productKey)) {
    productCanonicalSourceRefreshJobs.add(productKey)
    void (async () => {
      try {
        const creds = await cloneRepo.getCredentials()
        assertAnalysisBoardImageProviderReady(creds)
        if (!directPath) {
          throw new Error('当前商品没有可用于生成多角度画板的图片。')
        }
        let productAnalysis =
          normalizeStoredProductAnalysis((latestProductState as any).productAnalysis, normalizeProductType(String(product.type || 'general'))) ||
          {
            ...buildFallbackProductAnalysis(normalizeProductType(String(product.type || 'general'))),
            updatedAt: now(),
          }
        try {
          const analyzedResult = await analyzeProductStructureWithGrs({
            credentials: creds,
            productReferenceImagePaths: [directPath],
            productCategory: normalizeProductType(String(product.type || 'general')),
            locale: 'zh-CN',
          })
          productAnalysis = {
            ...analyzedResult,
            category: normalizeProductType(analyzedResult.category || String(product.type || 'general')),
            updatedAt: now(),
          }
        } catch (error: any) {
          console.warn('[product-library] refresh-product-analysis-fallback', {
            productId: processingProduct.id,
            message: String(error?.message ?? error ?? ''),
          })
          productAnalysis = {
            ...productAnalysis,
            updatedAt: now(),
          }
        }
        const boardPath = await buildProductAnalysisBoard({
          credentials: creds,
          imagePaths: [directPath],
          outDir: productAnalysisBoardDir(processingProduct.id),
          filePrefix: boardFilePrefix,
          allowFallback: false,
          prompt,
        })
        latestProductState = await productsRepo.upsert({
          ...latestProductState,
          analysisBoardPath: boardPath || undefined,
          analysisBoardStatus: boardPath ? 'done' : 'failed',
          analysisBoardPrompt: prompt,
          analysisBoardDiagnostics: [
            {
              originalPath: directPath,
              sanitizedPath: boardPath || undefined,
              status: boardPath ? 'kept' : 'failed',
              note: boardPath
                ? '已按手动直通模式从上传图直接生成多角度分析画板。'
                : '多角度分析画板生成失败，可直接重试画板阶段。',
              prompt,
              fallbackToOriginal: false,
            },
          ],
          analysisBoardUpdatedAt: now(),
          analysisSourceSignature: signature,
          productAnalysis,
        })
      } catch (error: any) {
        await productsRepo.upsert({
          ...latestProductState,
          analysisBoardPath: undefined,
          analysisBoardStatus: 'failed',
          analysisBoardPrompt: prompt,
          analysisBoardDiagnostics: [
            {
              originalPath: productRefs[0] || '',
              status: 'failed',
              note: String(error?.message ?? error ?? 'Product analysis board generation failed'),
              prompt,
              fallbackToOriginal: true,
            },
          ],
          analysisBoardUpdatedAt: now(),
          analysisSourceSignature: signature,
          canonicalSourcePath: directPath || latestProductState.canonicalSourcePath || undefined,
          canonicalSourceStatus: directPath ? 'done' : latestProductState.canonicalSourceStatus ?? 'failed',
          canonicalSourcePrompt: prompt,
          canonicalSourceDiagnostics: directPath
            ? latestProductState.canonicalSourceDiagnostics ?? [
                {
                  originalPath: directPath,
                  sanitizedPath: directPath,
                  status: 'kept',
                  note: '已按手动直通模式使用原图，不再执行标准图提纯。',
                  prompt,
                  fallbackToOriginal: false,
                },
              ]
            : latestProductState.canonicalSourceDiagnostics ?? [],
          canonicalSourceUpdatedAt: now(),
          canonicalSourceSourceSignature: signature,
          productAnalysis:
            normalizeStoredProductAnalysis((latestProductState as any).productAnalysis, normalizeProductType(String(product.type || 'general'))) ||
            latestProductState.productAnalysis,
        })
      } finally {
        productCanonicalSourceRefreshJobs.delete(productKey)
      }
    })()
  }

  return processingProduct
}

export async function refreshProductAnalysisFromLibrary(input: { productId: string }) {
  const product = await getProductById(input.productId)
  if (!product) throw new Error('「我的款式」里的商品不存在')
  const productRefs = collectCloneProductImageRefs(product)
  const canonicalPath = String(product.canonicalSourcePath || '').trim()
  const analysisBoardPath = String((product as any).analysisBoardPath || '').trim()
  const refs = [analysisBoardPath, canonicalPath, ...productRefs].filter(Boolean)
  if (!refs.length) throw new Error('当前商品没有可用于分析 Product DNA 的图片')

  const productType = normalizeProductType(String(product.type || 'general'))
  let productAnalysis =
    normalizeStoredProductAnalysis((product as any).productAnalysis, productType) ||
    {
      ...buildFallbackProductAnalysis(productType),
      updatedAt: now(),
    }

  console.log('[product-library] refresh-product-dna:start', {
    productId: product.id,
    refs,
    productType,
  })
  const analyzedResult = await analyzeProductStructureWithGrs({
    credentials: await cloneRepo.getCredentials(),
    productReferenceImagePaths: refs,
    productCategory: productType,
    locale: 'zh-CN',
  })
  productAnalysis = {
    ...analyzedResult,
    category: normalizeProductType(analyzedResult.category || productType),
    updatedAt: now(),
  }
  console.log('[product-library] refresh-product-dna:done', {
    productId: product.id,
    category: productAnalysis.category,
    summary: String(productAnalysis.summary || '').slice(0, 120),
  })

  return await productsRepo.upsert({
    ...product,
    productAnalysis,
    updatedAt: now(),
  })
}

export async function tryUseDirectWhiteBackgroundProduct(input: {
  productId: string
  productType: CloneProductType
  productRefs: string[]
  processingProduct: Product
  prompt: string
  signature: string
}) {
  const directPath = String(input.productRefs[0] || '').trim()
  if (!directPath) return null

  const auditNote = '已按手动直通模式跳过白底校验，直接使用上传图生成多角度分析画板。'

  const creds = await cloneRepo.getCredentials()
  assertAnalysisBoardImageProviderReady(creds)
  let productAnalysis =
    normalizeStoredProductAnalysis((input.processingProduct as any).productAnalysis, input.productType) ||
    {
      ...buildFallbackProductAnalysis(input.productType),
      updatedAt: now(),
    }
  try {
    const analyzedResult = await analyzeProductStructureWithGrs({
      credentials: await cloneRepo.getCredentials(),
      productReferenceImagePaths: [directPath],
      productCategory: input.productType,
      locale: 'zh-CN',
    })
    productAnalysis = {
      ...analyzedResult,
      category: normalizeProductType(analyzedResult.category || input.productType),
      updatedAt: now(),
    }
  } catch (error: any) {
    console.warn('[product-library] direct-white-product-analysis-fallback', {
      productId: input.productId,
      message: String(error?.message ?? error ?? ''),
    })
    productAnalysis = {
      ...productAnalysis,
      updatedAt: now(),
    }
  }

  const canonicalSuccessProduct = await productsRepo.upsert({
    ...input.processingProduct,
    canonicalSourcePath: directPath,
    canonicalSourceStatus: 'done',
    canonicalSourcePrompt: input.prompt,
    canonicalSourceDiagnostics: [
      {
        originalPath: directPath,
        sanitizedPath: directPath,
        status: 'kept',
        note: auditNote || 'Detected clean white-background product image; used original image directly as canonical source.',
        prompt: input.prompt,
        fallbackToOriginal: false,
      },
    ],
    canonicalSourceUpdatedAt: now(),
    canonicalSourceSourceSignature: input.signature,
    analysisBoardPath: undefined,
    analysisBoardStatus: 'processing',
    analysisBoardPrompt: input.prompt,
    analysisBoardDiagnostics: [],
    analysisBoardUpdatedAt: now(),
    analysisSourceSignature: input.signature,
    productAnalysis,
  })

  const boardPath = await buildProductAnalysisBoard({
    credentials: creds,
    imagePaths: [directPath],
    outDir: productAnalysisBoardDir(input.processingProduct.id),
    filePrefix: input.processingProduct.id,
    allowFallback: false,
  })

  const nextProduct = await productsRepo.upsert({
    ...canonicalSuccessProduct,
    analysisBoardPath: boardPath || undefined,
    analysisBoardStatus: boardPath ? 'done' : 'failed',
    analysisBoardPrompt: input.prompt,
    analysisBoardDiagnostics: [
      {
        originalPath: directPath,
        sanitizedPath: boardPath || undefined,
        status: boardPath ? 'kept' : 'failed',
        note: boardPath
          ? 'Detected clean white-background product image; skipped canonical extraction and generated analysis board directly from the uploaded image.'
          : 'Direct white-background product path failed during analysis board generation.',
        prompt: input.prompt,
        fallbackToOriginal: false,
      },
    ],
    analysisBoardUpdatedAt: now(),
    analysisSourceSignature: input.signature,
  })
  return nextProduct
}

export function hasUsableSanitizedProductRefs(project: CloneProject): boolean {
  return analysisProductRefs(project).some((item) =>
    (project.sanitizedProductReferenceImagePaths ?? []).includes(item) ||
    (project.baseBlueprint?.consistencyAssets?.sanitizedProductReferenceImages ?? []).includes(item) ||
    (project.blueprint?.consistencyAssets?.sanitizedProductReferenceImages ?? []).includes(item),
  )
}

export function assertStoryboardExtractionReady(project: CloneProject) {
  const refs = Array.from(
    new Set(
      [
        ...(project.originalProductReferenceImagePaths ?? []),
        ...(project.sanitizedProductReferenceImagePaths ?? []),
        ...(project.baseBlueprint?.consistencyAssets?.originalProductReferenceImages ?? []),
        ...(project.baseBlueprint?.consistencyAssets?.sanitizedProductReferenceImages ?? []),
        ...(project.blueprint?.consistencyAssets?.originalProductReferenceImages ?? []),
        ...(project.blueprint?.consistencyAssets?.sanitizedProductReferenceImages ?? []),
      ]
        .map((item) => String(item || '').trim())
        .filter(Boolean),
    ),
  )
  if (!refs.length) {
    throw new Error('请先上传商品参考图')
  }
  return
}

export async function persistProjectProductRefsDirectly(project: CloneProject, originalRefs: string[]) {
  const normalizedOriginals = Array.from(new Set(originalRefs.map((item) => String(item || '').trim()).filter(Boolean)))
  if (!normalizedOriginals.length) return project
  project.originalProductReferenceImagePaths = normalizedOriginals
  project.sanitizedProductReferenceImagePaths = normalizedOriginals
  project.productReferenceImagePaths = normalizedOriginals
  project.productImageSanitizationStatus = 'done'
  project.productImageSanitizationError = undefined
  if (project.blueprint?.shots?.length) {
    project.blueprint = {
      ...project.blueprint,
      shots: project.blueprint.shots.map((shot) => replaceProductRefsIntoShotWithTracking(shot, normalizedOriginals, normalizedOriginals)),
    }
  }
  if (project.baseBlueprint?.shots?.length) {
    project.baseBlueprint = {
      ...project.baseBlueprint,
      shots: project.baseBlueprint.shots.map((shot) => replaceProductRefsIntoShotWithTracking(shot, normalizedOriginals, normalizedOriginals)),
    }
  }
  if (project.executionBlueprint?.shots?.length) {
    project.executionBlueprint = {
      ...project.executionBlueprint,
      shots: project.executionBlueprint.shots.map((shot) => replaceProductRefsIntoShotWithTracking(shot, normalizedOriginals, normalizedOriginals)),
    }
  }
  const previousAssets: Partial<CloneConsistencyAssetsSnapshot> & { updatedAt: number } =
    project.baseBlueprint?.consistencyAssets ??
    project.blueprint?.consistencyAssets ??
    { updatedAt: now() }
  const nextAssets = {
    ...previousAssets,
    productImageSetIds: normalizedOriginals.map((p) => basename(p)),
    referenceImages: normalizedOriginals,
    productReferenceImages: normalizedOriginals,
    originalProductReferenceImages: normalizedOriginals,
    sanitizedProductReferenceImages: normalizedOriginals,
    productImageSanitization: {
      status: 'done' as const,
      originalPaths: normalizedOriginals,
      sanitizedPaths: normalizedOriginals,
      failedPaths: [],
      diagnostics: [],
      error: undefined,
      updatedAt: now(),
    },
    updatedAt: now(),
  }
  if (project.baseBlueprint) {
    project.baseBlueprint = { ...project.baseBlueprint, consistencyAssets: nextAssets }
  }
  if (project.blueprint) {
    project.blueprint = { ...project.blueprint, consistencyAssets: nextAssets }
  }
  syncProjectBlueprintLayers(project)
  return project
}

/* Legacy project-level product sanitization path retired in favor of direct product refs.
async function sanitizeAndPersistProjectProductRefs(project: CloneProject, originalRefs: string[]) {
  const normalizedOriginals = Array.from(new Set(originalRefs.map((item) => String(item || '').trim()).filter(Boolean)))
  const sanitizationStartedAt = now()
  const processingAssets = {
    ...(project.baseBlueprint?.consistencyAssets ?? project.blueprint?.consistencyAssets ?? { updatedAt: sanitizationStartedAt }),
    originalProductReferenceImages: normalizedOriginals,
    sanitizedProductReferenceImages: [],
    productImageSanitization: {
      status: 'processing' as const,
      originalPaths: normalizedOriginals,
      sanitizedPaths: [],
      failedPaths: [],
      diagnostics: [],
      error: undefined,
      updatedAt: sanitizationStartedAt,
    },
    updatedAt: sanitizationStartedAt,
  }
  project.originalProductReferenceImagePaths = normalizedOriginals
  project.sanitizedProductReferenceImagePaths = []
  project.productReferenceImagePaths = normalizedOriginals
  project.productImageSanitizationStatus = 'processing'
  project.productImageSanitizationError = undefined
  if (project.baseBlueprint) {
    project.baseBlueprint = { ...project.baseBlueprint, consistencyAssets: processingAssets }
  }
  if (project.blueprint) {
    project.blueprint = { ...project.blueprint, consistencyAssets: processingAssets }
  }
  syncProjectBlueprintLayers(project)
  await cloneRepo.upsertProject(project)

  const productType = normalizeProductType(project.baseBlueprint?.productCategory || project.blueprint?.productCategory || 'general')
  const sanitization = await sanitizeProductReferenceImages({
    cloneProjectId: project.id,
    productType,
    originalPaths: normalizedOriginals,
    outDir: join(getAppPaths().tmpDir, 'clone-product-sanitized', project.id),
  })
  const sanitizedRefs = Array.from(new Set(sanitization.sanitizedPaths.map((item) => String(item || '').trim()).filter(Boolean)))
  const failedPaths = sanitization.failed.map((item) => String(item || '').trim()).filter(Boolean)
  const hasAuxiliaryRefs = sanitizedRefs.length > 0
  const sanitizationStatus = (hasAuxiliaryRefs ? 'done' : 'failed') as 'done' | 'failed'
  const sanitizationError = hasAuxiliaryRefs ? undefined : '产品标准源生成失败，当前已回退原图继续。'
  project.productReferenceImagePaths = hasAuxiliaryRefs ? sanitizedRefs : normalizedOriginals
  project.sanitizedProductReferenceImagePaths = sanitizedRefs
  project.productImageSanitizationStatus = sanitizationStatus
  project.productImageSanitizationError = sanitizationError
  if (project.blueprint?.shots?.length) {
    project.blueprint = {
      ...project.blueprint,
      shots: project.blueprint.shots.map((shot) => replaceProductRefsIntoShotWithTracking(shot, normalizedOriginals, sanitizedRefs)),
    }
  }
  if (project.baseBlueprint?.shots?.length) {
    project.baseBlueprint = {
      ...project.baseBlueprint,
      shots: project.baseBlueprint.shots.map((shot) => replaceProductRefsIntoShotWithTracking(shot, normalizedOriginals, sanitizedRefs)),
    }
  }
  if (project.executionBlueprint?.shots?.length) {
    project.executionBlueprint = {
      ...project.executionBlueprint,
      shots: project.executionBlueprint.shots.map((shot) => replaceProductRefsIntoShotWithTracking(shot, normalizedOriginals, sanitizedRefs)),
    }
  }

  const previousAssets: Partial<CloneConsistencyAssetsSnapshot> & { updatedAt: number } =
    project.baseBlueprint?.consistencyAssets ??
    project.blueprint?.consistencyAssets ??
    { updatedAt: now() }
  const nextAssets = {
    ...previousAssets,
    productImageSetIds: normalizedOriginals.map((p) => basename(p)),
    referenceImages: normalizedOriginals,
    productReferenceImages: normalizedOriginals,
    originalProductReferenceImages: normalizedOriginals,
    sanitizedProductReferenceImages: sanitizedRefs,
    productImageSanitization: {
      status: sanitizationStatus,
      originalPaths: normalizedOriginals,
      sanitizedPaths: sanitizedRefs,
      failedPaths,
      diagnostics: sanitization.diagnostics.map((item) => ({
        ...item,
        fallbackToOriginal: Boolean(item.fallbackToOriginal ?? !hasAuxiliaryRefs),
      })),
      error: sanitizationError,
      updatedAt: now(),
    },
    productAnalysis: normalizedOriginals.length ? previousAssets.productAnalysis : undefined,
    updatedAt: now(),
  }
  if (project.baseBlueprint) {
    project.baseBlueprint = { ...project.baseBlueprint, consistencyAssets: nextAssets }
  }
  if (project.blueprint) {
    project.blueprint = { ...project.blueprint, consistencyAssets: nextAssets }
  }
  syncProjectBlueprintLayers(project)
  return project
}
*/

export async function bindProjectProductFromLibrary(project: CloneProject, productId: string) {
  const targetProductId = String(productId || '').trim()
  if (!targetProductId) throw new Error('请选择「我的款式」里的商品')
  const product = await getProductById(targetProductId)
  if (!product) throw new Error('「我的款式」里的商品不存在')
  const originalRefs = collectCloneProductImageRefs(product)
  if (!originalRefs.length) throw new Error('当前商品没有可用于 /clone 的商品图片')

  const productType = normalizeProductType(project.baseBlueprint?.productCategory || project.blueprint?.productCategory || 'general')
  const cachedProduct = product
  const { analysisBoardPath, canonicalSourcePath } = usableProductGeneratedRefs(cachedProduct)
  const preferredRefs = analysisBoardPath
    ? [analysisBoardPath]
    : Array.from(new Set([canonicalSourcePath].filter(Boolean)))
  const effectiveRefs = preferredRefs.length ? preferredRefs : originalRefs
  const hasGeneratedReference = Boolean(analysisBoardPath || canonicalSourcePath)
  const sanitizationStatus: 'done' | 'idle' = hasGeneratedReference ? 'done' : 'idle'
  const fallbackToOriginal = !hasGeneratedReference
  const sanitizationError = fallbackToOriginal ? '产品标准源生成失败，当前已回退原图继续。' : undefined
  const sanitizationDiagnostics: any[] = []
  const coverAssetPath = String(cachedProduct.coverImagePath || originalRefs[0] || '').trim()
  const boundAt = now()
  const boundProductSnapshot: NonNullable<CloneProject['boundProductSnapshot']> = {
    id: cachedProduct.id,
    name: String(cachedProduct.name || '').trim(),
    type: String(cachedProduct.type || '').trim(),
    storyboardTemplateType:
      (cachedProduct as any).storyboardTemplateType === 'general' ||
      (cachedProduct as any).storyboardTemplateType === 'jewelry' ||
      (cachedProduct as any).storyboardTemplateType === 'ecommerce_packaging' ||
      (cachedProduct as any).storyboardTemplateType === 'lifestyle_interaction'
        ? (cachedProduct as any).storyboardTemplateType
        : undefined,
    remark: String(cachedProduct.remark || '').trim() || undefined,
    coverImagePath: coverAssetPath || undefined,
    analysisBoardPath: analysisBoardPath || undefined,
    analysisBoardStatus: analysisBoardPath ? 'done' : 'idle',
    canonicalSourcePath: analysisBoardPath ? analysisBoardPath : canonicalSourcePath || String(originalRefs[0] || '').trim() || undefined,
    canonicalSourceStatus: analysisBoardPath || canonicalSourcePath ? 'done' : 'idle',
    productAnalysis: normalizeStoredProductAnalysis((cachedProduct as any).productAnalysis, productType),
    originalImagePaths: originalRefs,
    frozenReferenceImagePaths: effectiveRefs,
    boundAt,
    updatedAt: boundAt,
  }

  if (project.productId && project.productId !== cachedProduct.id) {
    // 换成另一个商品：旧脚本是写旧商品的，定妆图也是旧商品的
    project.scriptVariantCandidates = []
    project.selectedScriptVariantId = undefined
    markStepsStale(project, ['script_generation'])
    clearIdentityGrid(project)
  }
  project.productId = cachedProduct.id
  project.coverAssetPath = coverAssetPath || project.coverAssetPath
  project.boundProductSnapshot = boundProductSnapshot
  project.originalProductReferenceImagePaths = originalRefs
  project.sanitizedProductReferenceImagePaths = effectiveRefs
  project.productReferenceImagePaths = effectiveRefs
  project.productImageSanitizationStatus = sanitizationStatus
  project.productImageSanitizationError = sanitizationError

  if (project.blueprint?.shots?.length) {
    project.blueprint = {
      ...project.blueprint,
      shots: project.blueprint.shots.map((shot) => replaceProductRefsIntoShotWithTracking(shot, originalRefs, effectiveRefs)),
    }
  }
  if (project.baseBlueprint?.shots?.length) {
    project.baseBlueprint = {
      ...project.baseBlueprint,
      shots: project.baseBlueprint.shots.map((shot) => replaceProductRefsIntoShotWithTracking(shot, originalRefs, effectiveRefs)),
    }
  }
  if (project.executionBlueprint?.shots?.length) {
    project.executionBlueprint = {
      ...project.executionBlueprint,
      shots: project.executionBlueprint.shots.map((shot) => replaceProductRefsIntoShotWithTracking(shot, originalRefs, effectiveRefs)),
    }
  }

  const previousAssets: Partial<CloneConsistencyAssetsSnapshot> & { updatedAt: number } =
    project.baseBlueprint?.consistencyAssets ??
    project.blueprint?.consistencyAssets ??
    { updatedAt: now() }
  const nextAssets = {
    ...previousAssets,
    boundProductSnapshot,
    productImageSetIds: effectiveRefs.map((p) => basename(p)),
    referenceImages: originalRefs,
    productReferenceImages: effectiveRefs,
    originalProductReferenceImages: originalRefs,
    sanitizedProductReferenceImages: effectiveRefs,
    productImageSanitization: {
      status: sanitizationStatus,
      originalPaths: originalRefs,
      sanitizedPaths: effectiveRefs,
      failedPaths: [],
      diagnostics: sanitizationDiagnostics.map((item) => ({
        ...item,
        fallbackToOriginal: Boolean(item.fallbackToOriginal ?? fallbackToOriginal),
      })),
      error: sanitizationError,
      updatedAt: now(),
    },
    updatedAt: now(),
  }
  if (project.baseBlueprint) {
    project.baseBlueprint = { ...project.baseBlueprint, consistencyAssets: nextAssets }
  }
  if (project.blueprint) {
    project.blueprint = { ...project.blueprint, consistencyAssets: nextAssets }
  }
  syncProjectBlueprintLayers(project)
  return project
}

export function buildFallbackProductAnalysis(productType: CloneProductType) {
  if (productType === 'earrings') {
    return {
      category: productType,
      summary: 'Single-source Product DNA for the same earring product.',
      coreSubject: 'The same single earring product instance with no replacement and no redesign.',
      connectionStructure: 'Keep the body, connector, clasp or hinge, dangling parts, chains, and attachment logic unchanged.',
      materialDetails: 'Preserve visible structure and color grouping only. Do not instruct reflective, metallic, crystal, gemstone, glossy, transparent, or high-specular material behavior.',
      wearingPosition: 'Keep the same real support logic, gravity direction, and ear-scale relation.',
      surfaceDetails: 'Keep stable visible texture, stone setting layout, edge treatment, and visible micro details without material enhancement.',
      colorDetails: 'Keep the same visible color family and brightness relation without reflected-light amplification.',
      geometryDetails: 'Keep silhouette, thickness, diameter, length, curvature, component count, and relative placement.',
      sizeScale: 'Keep the same realistic scale and thickness proportion shown across the references.',
      matchingRules: ['same single product instance', 'no redesign', 'no extra parts', 'no missing parts', 'follow the stable structure defined by the canonical product source'],
      rawDescription: 'Structured Product DNA inferred from the single canonical product source for the same earring product.',
    }
  }
  return {
    category: productType,
    summary: 'Single-source Product DNA for the same product.',
    coreSubject: 'The same single product instance with no replacement and no redesign.',
    connectionStructure: 'Keep all stable connection points, assembly relations, opening or closing structures, and component count unchanged.',
    materialDetails: 'Keep the same visible material family and finish. Avoid adding stronger reflectivity, transparency, or decorative material enhancement than shown in the references.',
    wearingPosition: 'Keep the original real-world display or wearing logic implied by the references.',
    surfaceDetails: 'Keep surface texture, polish, engraving, edge treatment, and micro details.',
    colorDetails: 'Keep the same main color family, brightness relation, contrast, and decorative color without reflective amplification.',
    geometryDetails: 'Keep silhouette, thickness, length, proportions, curvature, component count, and relative placement.',
    sizeScale: 'Keep the same realistic scale relation and display proportion shown across the references.',
    matchingRules: [
      'same single product instance',
      'no redesign',
      'no extra parts',
      'no missing parts',
      'follow the stable structure defined by the canonical product source',
    ],
    rawDescription: 'Structured Product DNA inferred from the single canonical product source for the same product.',
  }
}

export function replaceProductRefsIntoShot(shot: ShotSpec, refs: string[]): ShotSpec {
  const normalizedRefs = refs.map((x) => String(x || '').trim()).filter(Boolean)
  const productMainImage = normalizedRefs[0]
  const productDetailImages = normalizedRefs.slice(1, 4)
  return {
    ...shot,
    forceAi: true,
    productMainImage,
    productDetailImages,
    productReferenceImagePaths: normalizedRefs,
  }
}

export function replaceProductRefsIntoShotWithTracking(shot: ShotSpec, originalRefs: string[], sanitizedRefs: string[]): ShotSpec {
  const next = replaceProductRefsIntoShot(shot, originalRefs)
  return {
    ...next,
    originalProductReferenceImagePaths: originalRefs,
    sanitizedProductReferenceImagePaths: sanitizedRefs,
  }
}
