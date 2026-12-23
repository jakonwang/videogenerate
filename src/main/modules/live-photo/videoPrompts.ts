import type { LivePhotoMotionTemplate, LivePhotoItem, LivePhotoProductSnapshot, LivePhotoRequestPreview, LivePhotoReplacementRegion, LivePhotoSceneInteraction, LivePhotoGenerationAttempt, LivePhotoQualityReport } from './types'
import type { Product } from '../products/types'
import { existsSync } from 'node:fs'
import type { ShotSpec, ModelCredentials } from '../clone/types'
import { livePhotoRepo } from './repo'
import { livePhotoPromptVersionService, DEFAULT_LIVE_PHOTO_REPLACEMENT_PROMPT, hashLivePhotoPrompt } from './promptVersions'
import { now } from './failureReasons'
import { cloneRepo } from '../clone/repo'
import { buildLivePhotoVideoShotSpec, livePhotoVideoProviderChain, ensureLivePhotoStrictImageEditProvider, buildReferenceReplacementImagePromptPreview, resolveLivePhotoReferenceImagePath, livePhotoImageProviderChain, inferAspectRatioFromOutputSizeSafe, resolveImagePreviewProvider, resolveImagePreviewModel } from './previews'
import { livePhotoDeps, livePhotoRoot, appendLivePhotoLogs, buildLivePhotoLog, ensureDir, locateLivePhotoReplacementRegion, buildLivePhotoModelCallLog } from './locateCache'
import { pickCatalogVideoModel, CATALOG_VIDEO_PROVIDER, queryCatalogVideoTask } from '../clone/catalogVideo'
import { join, basename } from 'node:path'
import { styleReferenceService } from '../style-reference/service'
import { createTiktokZoomedLastFrame } from '../tiktok-creative-studio/imageAspect'
import { randomUUID } from 'node:crypto'
import { downloadUrlToFile, isTransientDownloadFailure, withTimeout } from './artifactPaths'
import { queryGrsTask, createGrsImageTask } from '../clone/grsai'
import { saveOwnImage } from '../clone/ownImageFile'
import { noteImageSpend } from '../clone/spendLog'
import { isMaybePaid, markPaid } from '../clone/paidTask'
import { syncRemoteTaskResult } from '../clone/unifiedVideo'
import { productsRepo } from '../products/repo'
import { canUsePasteReplace, renderPlacementGuide, integratePlacedProduct, shouldReposeSmallProduct, checkReferenceSuitability, MIN_PRODUCT_SIZE_PX, eraseRegionProduct, pickProductViewByAngle, resolveCutoutPair, ensureProductCutout, readImageSize, defaultProductPlacement, normalizeProductPlacement, PASTE_STILL_CANDIDATES, splitAnalysisBoard, pasteUsableBoardViews } from './pasteReplace'
import { finalizeGeneratedLivePhotoReplacement, buildReferenceReplacementNegativePrompt, bindPreparedLivePhotoReplacementInputs, buildLivePhotoRetryGuidance, buildReferenceReplacementPrompt, buildLivePhotoUploadKeyPrefixes, buildLivePhotoUploadFileNames } from './replacementPrompts'
import { inferLivePhotoReplacementStrategy, LivePhotoReplacementStrategy, resolveLivePhotoReplacementRenderConfig } from './validation'
import { generateImage as generateApifoxImage } from '../clone/unifiedImage'
import { generateGptShotFrameImage, generateScopedGptShotFrameImage } from '../clone/gptImage'
import { type LivePhotoImageProviderAdapter, submitLivePhotoImageGeneration } from './imageGenerationAdapter'
import { toPublicUrlViaQiniu } from '../clone/qiniu'
import { normalizeLivePhotoReplacementRegion } from './replacementRegion'
import { checkStillsAgainstProduct } from './productCheck'
import { cleanSceneJewelry, createWorkingScene, toWorkingBox } from './workingScene'

export const LIVE_PHOTO_REFERENCE_STILL_TIMEOUT_MS = 10 * 60 * 1000

export function livePhotoMotionText(template: LivePhotoMotionTemplate) {
  if (template === 'push_out') return 'product fully frozen, with only extremely subtle non-product micro-movement and no pull-back'
  if (template === 'ambient_sway') return 'product fully frozen, with only extremely subtle non-product micro-movement'
  return 'product fully frozen, with only extremely subtle non-product micro-movement and no push-in'
}

export function resolveLivePhotoProductReferencePaths(product: Product) {
  const livePhotoReferenceImagePath = String((product as any).livePhotoReferenceImagePath || '').trim()
  const analysisBoardPath = String((product as any).analysisBoardPath || '').trim()
  const canonicalSourcePath = String((product as any).canonicalSourcePath || '').trim()
  // 按优先级取第一张还在的：分析板存在临时目录里，被清理掉后要退回商品原图，不能当成「没有参考图」
  const preferred = [analysisBoardPath, canonicalSourcePath, livePhotoReferenceImagePath].find((item) => item && existsSync(item))
  return preferred ? [preferred] : []
}

export function resolveLivePhotoAuthoritativeReferencePath(product: Product, fallbackRefs: string[] = []) {
  const livePhotoReferenceImagePath = String((product as any).livePhotoReferenceImagePath || '').trim()
  const analysisBoardPath = String((product as any).analysisBoardPath || '').trim()
  const canonicalSourcePath = String((product as any).canonicalSourcePath || '').trim()
  const coverImagePath = String((product as any).coverImagePath || '').trim()
  const candidates = [
    analysisBoardPath,
    canonicalSourcePath,
    ...fallbackRefs.map((item) => String(item || '').trim()),
    livePhotoReferenceImagePath,
    coverImagePath,
  ].filter(Boolean)
  return candidates.find((item) => existsSync(item)) || ''
}

export function resolveExplicitLivePhotoReferenceImagePath(product: Product) {
  const livePhotoReferenceImagePath = String((product as any).livePhotoReferenceImagePath || '').trim()
  const analysisBoardPath = String((product as any).analysisBoardPath || '').trim()
  const canonicalSourcePath = String((product as any).canonicalSourcePath || '').trim()
  if (!livePhotoReferenceImagePath || !existsSync(livePhotoReferenceImagePath)) return ''
  if (analysisBoardPath && livePhotoReferenceImagePath === analysisBoardPath && existsSync(analysisBoardPath)) return livePhotoReferenceImagePath
  if (canonicalSourcePath && livePhotoReferenceImagePath === canonicalSourcePath && existsSync(canonicalSourcePath)) return livePhotoReferenceImagePath
  if (!analysisBoardPath && !canonicalSourcePath) return ''
  return ''
}

export function hasLivePhotoStructuredProductReference(product: Product) {
  const livePhotoReferenceImagePath = String((product as any).livePhotoReferenceImagePath || '').trim()
  const analysisBoardPath = String((product as any).analysisBoardPath || '').trim()
  const canonicalSourcePath = String((product as any).canonicalSourcePath || '').trim()
  return Boolean(
    (livePhotoReferenceImagePath && existsSync(livePhotoReferenceImagePath)) ||
    (analysisBoardPath && existsSync(analysisBoardPath)) ||
    (canonicalSourcePath && existsSync(canonicalSourcePath)) ||
    false,
  )
}

/** 记下这一次真正提交给视频模型的提示词和版本，任务详情显示它（不是按当前版本重新拼一份） */
export async function recordLivePhotoVideoPromptSent(input: { item: LivePhotoItem; shot: ShotSpec; stillPath: string; provider?: string; model?: string }) {
  try {
    const latest = await livePhotoRepo.get(input.item.id)
    if (!latest) return
    const version = input.item.styleReference ? undefined : livePhotoPromptVersionService.getActive('video')
    await livePhotoRepo.upsert({
      ...latest,
      videoPromptSent: {
        provider: String(input.provider || '').trim() || undefined,
        model: String(input.model || '').trim() || undefined,
        prompt: input.shot.prompt?.positive || input.shot.compiledPrompt || '',
        negativePrompt: input.shot.prompt?.negative || input.shot.compiledNegativePrompt || '',
        referenceImagePaths: [input.stillPath].filter(Boolean),
        promptVersion: version?.version,
        promptVersionName: input.item.styleReference ? `同款模板: ${input.item.styleReference.videoName || ''}`.trim() : version?.name,
        sentAt: now(),
      },
    })
  } catch (error) {
    console.warn('[live-photo] record sent video prompt failed', (error as Error)?.message || error)
  }
}

export async function generateAiMotionVideoFromStill(input: {
  item: LivePhotoItem
  product?: LivePhotoProductSnapshot
  stillPath: string
  outputDir: string
  template: LivePhotoMotionTemplate
}) {
  const credentials = await cloneRepo.getCredentials()
  const shot = buildLivePhotoVideoShotSpec({
    item: input.item,
    product: input.product,
    template: input.template,
    startFramePath: input.stillPath,
  })
  await recordLivePhotoVideoPromptSent({
    item: input.item,
    shot,
    stillPath: input.stillPath,
    provider: livePhotoVideoProviderChain(credentials)[0],
    model: String(credentials.videoModelPrimary || credentials.videoModelFallback || credentials.grsaiVideoModel || '').trim() || undefined,
  })
  const generated = await livePhotoDeps.generateShotVideoByProviderChain({
    shot,
    outDir: input.outputDir,
    startFramePath: input.stillPath,
    endFramePath: input.stillPath,
    consistencyMode: 'hard',
    credentials,
    chain: livePhotoVideoProviderChain(credentials),
    compiledPrompt: shot.prompt?.positive,
    compiledNegativePrompt: shot.prompt?.negative,
  })
  return generated.outputFilePath
}

/**
 * 任务用哪个图生视频模型：选了就校验（被后台关掉 / 平台没 Key 会直接报错），
 * 没选就用后台默认模型；都没有 = 沿用设置里的视频接口（旧逻辑）。
 */
export function resolveLivePhotoVideoChoice(
  credentials: ModelCredentials,
  input: { videoModelId?: string; videoDurationSec?: number; videoResolution?: string; videoZoomPercent?: number; videoCloseUp?: boolean },
) {
  const requested = String(input.videoModelId || '').trim()
  const spec = requested
    ? pickCatalogVideoModel(credentials, requested)
    : credentials.videoDefaultModelId
      ? pickCatalogVideoModelSafe(credentials, credentials.videoDefaultModelId)
      : undefined
  const duration = Number(input.videoDurationSec)
  const resolution = String(input.videoResolution || '').trim()
  return {
    videoModelId: spec?.id,
    videoDurationSec: spec && Number.isFinite(duration) && duration > 0 ? Math.round(duration) : undefined,
    videoResolution: spec && spec.resolutions.includes(resolution) ? resolution : undefined,
    videoZoomPercent: spec?.lastFrame ? normalizeLivePhotoZoomPercent(input.videoZoomPercent) : undefined,
    // 拉近首饰默认开，只记「不拉近」
    videoCloseUp: input.videoCloseUp === false ? (false as const) : undefined,
  }
}

/** 尾帧放大比例：0（只传首帧）或 10–80；没传按 tk创意室默认 20 */
export const LIVE_PHOTO_ZOOM_OPTIONS = [0, 10, 20, 30, 40, 50, 60, 70, 80]

export function normalizeLivePhotoZoomPercent(value: unknown) {
  if (value === undefined || value === null || value === '') return 20
  const numeric = Number(value)
  return LIVE_PHOTO_ZOOM_OPTIONS.includes(numeric) ? numeric : 20
}

/**
 * 图生视频的尾帧（参考 tk创意室）：
 * - 用了同款模板：把模板结尾帧换上商品，模型在两张真实画面之间过渡；换失败就退回放大首帧；
 * - 没用模板：把首帧放大 videoZoomPercent% 当尾帧，做出镜头推近；0 = 只传首帧。
 */
export async function resolveLivePhotoClosingFrame(input: { item: LivePhotoItem; stillPath: string }): Promise<string | undefined> {
  const cached = String(input.item.videoLastFramePath || '').trim()
  if (cached && existsSync(cached)) return cached
  const zoomPercent = normalizeLivePhotoZoomPercent(input.item.videoZoomPercent)
  const outputDir = join(livePhotoRoot(input.item.id), 'last-frame')
  let closingPath = ''
  const template = input.item.styleReference?.id ? await styleReferenceService.get(input.item.styleReference.id).catch(() => undefined) : undefined
  const templateClosing = String((template as { lastFramePath?: string } | undefined)?.lastFramePath || '').trim()
  if (templateClosing && existsSync(templateClosing) && input.item.productId) {
    try {
      const settings = await livePhotoRepo.getSettings()
      let state: ExternalReferenceImagePreparationState | undefined
      const deadline = Date.now() + 15 * 60 * 1000
      while (Date.now() < deadline) {
        const prepared = await prepareReferenceImageForExternalWorkflow({
          workflowId: `${input.item.id}-last`,
          referenceImagePath: templateClosing,
          productId: input.item.productId,
          outputRoot: outputDir,
          state,
          promptVersion: livePhotoPromptVersionService.getActive('image'),
          qualityCheckerEnabled: settings.qualityCheckerEnabled,
        })
        state = prepared.state
        if (prepared.failed) throw new Error(prepared.error || '模板结尾帧换商品失败')
        if (!prepared.pending && prepared.preparedImagePath) {
          closingPath = prepared.preparedImagePath
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 10_000))
      }
      if (!closingPath) throw new Error('模板结尾帧换商品超时')
    } catch (error: any) {
      const latest = await livePhotoRepo.get(input.item.id)
      if (latest) await livePhotoRepo.upsert(appendLivePhotoLogs(latest, [buildLivePhotoLog(`模板结尾帧换商品失败，改用放大首帧当尾帧：${String(error?.message || error)}`, 'error')]))
    }
  }
  if (!closingPath) {
    // 模板换失败时也要有尾帧：选了「只传首帧」就按默认 20% 推近
    const zoom = templateClosing ? zoomPercent || 20 : zoomPercent
    if (!zoom) return undefined
    closingPath = (await createTiktokZoomedLastFrame(input.stillPath, outputDir, zoom)).path
  }
  // 调用方之后会拿手里这个任务对象整体保存，所以对象本身也要带上，不然会被覆盖
  input.item.videoLastFramePath = closingPath
  const latest = await livePhotoRepo.get(input.item.id)
  if (latest) await livePhotoRepo.upsert({ ...latest, videoLastFramePath: closingPath, updatedAt: now() })
  return closingPath
}

export function pickCatalogVideoModelSafe(credentials: ModelCredentials, id: string) {
  try {
    return pickCatalogVideoModel(credentials, id)
  } catch {
    return undefined
  }
}

export async function pollLivePhotoVideoTask(input: {
  item: LivePhotoItem
  credentials: ModelCredentials
  outputDir: string
}) {
  const taskId = String(input.item.videoTaskId || '').trim()
  if (!taskId) throw new Error('Please generate or assign a structured product reference before creating a Live Photo task.')
  if (String(input.item.videoTaskProvider || '').trim() === CATALOG_VIDEO_PROVIDER) {
    const snapshot = await queryCatalogVideoTask({ credentials: input.credentials, modelId: String(input.item.videoTaskModel || ''), taskId })
    if (snapshot.status === 'failed') throw new Error(snapshot.error || `视频任务失败：${taskId}`)
    if (snapshot.status !== 'succeeded' || !snapshot.url) return { synced: false as const, outputPath: undefined, raw: snapshot }
    await ensureDir(input.outputDir)
    const outputPath = join(input.outputDir, `live_photo_${Date.now()}_${randomUUID()}.mp4`)
    try {
      await downloadUrlToFile({ url: snapshot.url, filePath: outputPath })
    } catch (error) {
      if (isTransientDownloadFailure(error)) return { synced: false as const, outputPath: undefined, raw: { ...snapshot, downloadPending: String((error as Error)?.message || error) } }
      throw error
    }
    return { synced: true as const, outputPath, raw: snapshot }
  }
  if (String(input.item.videoTaskProvider || '').trim() === 'grsai') {
    const snapshot = await queryGrsTask(input.credentials, taskId)
    if (snapshot.status === 'failed' || snapshot.status === 'error' || snapshot.status === 'cancelled' || snapshot.status === 'canceled') {
      throw new Error(snapshot.errorMessage || `GRS.AI video task failed: ${taskId}`)
    }
    if (!snapshot.outputUrl) return { synced: false as const, outputPath: undefined, raw: snapshot.raw }
    await ensureDir(input.outputDir)
    const outputPath = join(input.outputDir, `live_photo_${Date.now()}_${randomUUID()}.mp4`)
    try {
      await downloadUrlToFile({ url: snapshot.outputUrl, filePath: outputPath })
    } catch (error) {
      if (isTransientDownloadFailure(error)) return { synced: false as const, outputPath: undefined, raw: snapshot.raw }
      throw error
    }
    return { synced: true as const, outputPath, raw: snapshot.raw }
  }
  try {
    return await syncRemoteTaskResult({
      credentials: input.credentials,
      taskId,
      outDir: input.outputDir,
      provider: input.item.videoTaskProvider,
      baseUrl: input.item.videoTaskBaseUrl,
      endpointStyle: input.item.videoTaskEndpointStyle,
      model: input.item.videoTaskModel,
    })
  } catch (error) {
    if (isTransientDownloadFailure(error)) return { synced: false as const, outputPath: undefined, raw: { downloadPending: String((error as Error)?.message || error) } }
    throw error
  }
}

export async function buildProductSnapshot(productId: string, options: { lenient?: boolean } = {}): Promise<LivePhotoProductSnapshot> {
  const products = await productsRepo.list()
  const product = products.find((item) => item.id === productId)
  if (!product) throw new Error('Selected product does not exist')
  // 不换图：商品只用来归类成片、写进视频提示词，没有主图也能做
  if (options.lenient && !hasLivePhotoStructuredProductReference(product)) {
    const coverImagePath = resolveLivePhotoAuthoritativeReferencePath(product) || undefined
    return {
      id: product.id,
      name: product.name,
      type: product.type,
      coverImagePath,
      authoritativeProductReferencePath: coverImagePath,
      imagePaths: coverImagePath ? [coverImagePath] : [],
    }
  }
  if (!hasLivePhotoStructuredProductReference(product)) {
    throw new Error('Please generate or assign a structured product reference before creating a Live Photo task.')
  }
  const imagePaths = resolveLivePhotoProductReferencePaths(product)
  if (!imagePaths.length) {
    throw new Error('Please generate or assign a structured product reference before creating a Live Photo task.')
  }
  const authoritativeProductReferencePath = resolveLivePhotoAuthoritativeReferencePath(product, imagePaths)
  if (!authoritativeProductReferencePath) {
    throw new Error('Selected product does not have a valid authoritative Live Photo reference image.')
  }
  const coverImagePath = authoritativeProductReferencePath || imagePaths[0] || undefined
  return {
    id: product.id,
    name: product.name,
    type: product.type,
    coverImagePath,
    authoritativeProductReferencePath,
    imagePaths: [authoritativeProductReferencePath],
    // 不再带商品分析：图生视频不用它
  }
}

export async function generateReferenceReplacementStill(input: {
  item: LivePhotoItem
  product: LivePhotoProductSnapshot
  referenceImagePath: string
  strategyOverride?: LivePhotoReplacementStrategy
  outputRoot?: string
}) {
  const credentials = await cloneRepo.getCredentials()
  const root = input.outputRoot || livePhotoRoot(input.item.id)
  const stillDir = join(
    root,
    livePhotoDeps.generateGptShotFrameImage === generateGptShotFrameImage ? 'generated-crops' : 'generated-still',
  )
  await ensureDir(stillDir)

  const payload = await bindPreparedLivePhotoReplacementInputs({
    item: input.item,
    product: input.product,
    referenceImagePath: input.referenceImagePath,
    outputDir: join(root, 'product-reference'),
  })
  const replacementStrategy = input.strategyOverride || inferLivePhotoReplacementStrategy({ item: input.item, product: input.product })
  const renderConfig = resolveLivePhotoReplacementRenderConfig(replacementStrategy, input.product)
  const retryGuidance = buildLivePhotoRetryGuidance(input.item, input.product)
  const negativePrompt = buildReferenceReplacementNegativePrompt({
    product: input.product,
    strategy: replacementStrategy,
    sceneInteraction: input.item.sceneInteraction,
  })
  const imageGenerator =
    livePhotoDeps.generateGptShotFrameImage === generateGptShotFrameImage
      ? generateScopedGptShotFrameImage
      : livePhotoDeps.generateGptShotFrameImage
  const stillPath = await imageGenerator({
    credentials,
    prompt: buildReferenceReplacementPrompt({
      product: input.product,
      productReferenceImagePaths: payload.productReferenceImagePaths,
      referenceImagePath: payload.referenceImagePath,
      sceneInteraction: input.item.sceneInteraction,
      retryGuidance,
      strategy: replacementStrategy,
      prompt: input.item.imagePromptPreview?.prompt,
    }),
    negativePrompt,
    imagePaths: payload.imagePaths,
    uploadFileNames: buildLivePhotoUploadFileNames(),
    uploadKeyPrefixes: buildLivePhotoUploadKeyPrefixes(),
    outDir: stillDir,
    filePrefix: 'reference_replace',
    normalizeOutput: renderConfig.normalizeOutput,
    outputSize: renderConfig.outputSize,
    providerScope: renderConfig.providerScope,
  })

  return {
    stillPath,
    productReferenceImagePaths: payload.productReferenceImagePaths,
    strategy: replacementStrategy,
  }
}

export async function submitReferenceReplacementStillTask(input: {
  item: LivePhotoItem
  product: LivePhotoProductSnapshot
  referenceImagePath: string
  strategyOverride?: LivePhotoReplacementStrategy
  outputRoot?: string
}) {
  const credentials = await cloneRepo.getCredentials()
  const root = input.outputRoot || livePhotoRoot(input.item.id)
  const stillDir = join(
    root,
    livePhotoDeps.generateGptShotFrameImage === generateGptShotFrameImage ? 'generated-crops' : 'generated-still',
  )
  await ensureDir(stillDir)
  const payload = await bindPreparedLivePhotoReplacementInputs({
    item: input.item,
    product: input.product,
    referenceImagePath: input.referenceImagePath,
    outputDir: join(root, 'product-reference'),
  })
  const replacementStrategy = input.strategyOverride || inferLivePhotoReplacementStrategy({ item: input.item, product: input.product })
  const renderConfig = resolveLivePhotoReplacementRenderConfig(replacementStrategy, input.product)
  const retryGuidance = buildLivePhotoRetryGuidance(input.item, input.product)
  const prompt = buildReferenceReplacementPrompt({
    product: input.product,
    productReferenceImagePaths: payload.productReferenceImagePaths,
    referenceImagePath: payload.referenceImagePath,
    sceneInteraction: input.item.sceneInteraction,
    retryGuidance,
    strategy: replacementStrategy,
    prompt: input.item.imagePromptPreview?.prompt,
  })
  const negativePrompt = buildReferenceReplacementNegativePrompt({
    product: input.product,
    strategy: replacementStrategy,
    sceneInteraction: input.item.sceneInteraction,
  })
  const imagePaths = payload.imagePaths
  const providers = livePhotoImageProviderChain(credentials)
  // 内部版打开了「用自己的账号」：先用它出图，没成再走下面选中的平台
  if ((providers[0] === 'grsai' || providers[0] === 'apifox_hub') && imagePaths.length >= 2) {
    const stillPath = join(stillDir, `reference_replace_${Date.now()}_${randomUUID()}.png`)
    const own = await saveOwnImage({ prompt, negativePrompt, imagePaths, aspectRatio: inferAspectRatioFromOutputSizeSafe(renderConfig.outputSize), outputPath: stillPath })
    if (own) return { mode: 'direct' as const, stillPath, provider: providers[0], model: own.model, productReferenceImagePaths: payload.productReferenceImagePaths }
  }
  const adapters: LivePhotoImageProviderAdapter[] = providers.map((provider) => ({
    provider,
    submit: async () => {
      if (provider === 'grsai') {
        const uploadKeyPrefixes = buildLivePhotoUploadKeyPrefixes()
        const urls = await Promise.all(
          imagePaths.map(async (item, index) =>
            /^https?:\/\//i.test(item)
              ? item
              : await toPublicUrlViaQiniu(
                  credentials,
                  item,
                  String(uploadKeyPrefixes[index] || '').trim() || 'grsai-input/images',
                ),
          ),
        )
        const created = await createGrsImageTask({
          credentials: { ...credentials, imageProviderPrimary: 'grsai' },
          prompt,
          negativePrompt,
          aspectRatio: inferAspectRatioFromOutputSizeSafe(renderConfig.outputSize),
          urls,
        })
        if (created.directUrl) {
          noteImageSpend(created.model, 'live-photo', 'grsai', created.taskId || undefined)
          // 平台直接给了图：下载这张就行，别再生成一次（会多扣一次费）
          const stillPath = join(stillDir, `reference_replace_${Date.now()}_${randomUUID()}.png`)
          await downloadUrlToFile({ url: created.directUrl, filePath: stillPath }).catch((error) => { throw markPaid(error, created.taskId || undefined) })
          return {
            mode: 'direct' as const,
            stillPath,
            provider,
            model: created.model,
            productReferenceImagePaths: payload.productReferenceImagePaths,
          }
        }
        if (created.taskId) {
          return {
            mode: 'remote' as const,
            taskId: created.taskId,
            provider,
            model: created.model,
            productReferenceImagePaths: payload.productReferenceImagePaths,
          }
        }
        return null
      }
      if (provider === 'apifox_hub') {
        const generated = await generateApifoxImage({
          credentials: { ...credentials, imageProviderPrimary: 'apifox_hub' },
          prompt,
          negativePrompt,
          imagePaths,
          uploadFileNames: buildLivePhotoUploadFileNames(),
          outDir: stillDir,
          filePrefix: 'reference_replace',
          capability: 'image_edit',
        })
        if (generated.taskId) {
          return {
            mode: 'remote' as const,
            taskId: generated.taskId,
            provider,
            model: generated.model,
            baseUrl: generated.baseUrl,
            endpointStyle: generated.endpointStyle,
            productReferenceImagePaths: payload.productReferenceImagePaths,
          }
        }
        return {
          mode: 'direct' as const,
          stillPath: generated.outputPath,
          provider,
          model: generated.model,
          productReferenceImagePaths: payload.productReferenceImagePaths,
        }
      }
      return null
    },
  }))
  // 只用选中的那一个图片平台：选中的是 grsai / apifox_hub 就只走上面那个，失败直接报错，
  // 不再自动换别的平台；选中的是 openai 等其它平台（或测试替身）才走通用生成。
  const selected = providers[0]
  if (selected !== 'grsai' && selected !== 'apifox_hub') adapters.splice(0, adapters.length)
  if (!adapters.length) adapters.push({
    provider: resolveImagePreviewProvider(credentials),
    submit: async () => {
      const generated = await generateReferenceReplacementStill({
        ...input,
        strategyOverride: replacementStrategy,
      })
      return {
        mode: 'direct' as const,
        stillPath: generated.stillPath,
        provider: resolveImagePreviewProvider(credentials),
        model: resolveImagePreviewModel(credentials),
        productReferenceImagePaths: payload.productReferenceImagePaths,
      }
    },
  })
  return await submitLivePhotoImageGeneration({
    adapters,
    onProviderError: (provider, error, hasFallback) => {
      console.warn('[live-photo] image provider failed', {
        itemId: input.item.id,
        provider,
        hasFallback,
        reason: String(error instanceof Error ? error.message : error || '').trim(),
      })
    },
  })
}

export async function pollReferenceReplacementStillTask(input: {
  item: LivePhotoItem
  outputDir: string
  outputRoot?: string
}) {
  const credentials = await cloneRepo.getCredentials()
  const taskId = String(input.item.imageTaskId || '').trim()
  if (!taskId) throw new Error('Please generate or assign a structured product reference before creating a Live Photo task.')
  if (String(input.item.imageTaskProvider || '').trim() === 'grsai') {
    const snapshot = await queryGrsTask(credentials, taskId)
    if (snapshot.status === 'failed' || snapshot.status === 'error') {
      throw new Error(snapshot.errorMessage || `GRS.AI image task failed: ${taskId}`)
    }
    if (!snapshot.outputUrl) return { synced: false as const, outputPath: undefined, raw: snapshot.raw }
    await ensureDir(input.outputDir)
    const outputPath = join(input.outputDir, `reference_replace_${Date.now()}_${randomUUID()}.png`)
    await downloadUrlToFile({ url: snapshot.outputUrl, filePath: outputPath })
    // 下载好才记：下载失败会再来查一次，不能记两笔
    noteImageSpend(String(input.item.imageTaskModel || ''), 'live-photo', 'grsai', taskId)
    return { synced: true as const, outputPath, raw: snapshot.raw }
  }
  if (String(input.item.imageTaskProvider || '').trim() === 'apifox_hub') {
    const product = input.item.productSnapshot
    const scenePath = resolveLivePhotoReferenceImagePath(input.item)
    const preparedPayload = product && scenePath
      ? await bindPreparedLivePhotoReplacementInputs({
          item: input.item,
          product,
          referenceImagePath: scenePath,
          outputDir: join(input.outputRoot || livePhotoRoot(input.item.id), 'product-reference'),
        })
      : null
    const generated = await generateApifoxImage({
      credentials: { ...credentials, imageProviderPrimary: 'apifox_hub' },
      prompt: String(input.item.imagePromptPreview?.prompt || '').trim(),
      negativePrompt: String(input.item.imagePromptPreview?.negativePrompt || '').trim() || undefined,
      imagePaths: preparedPayload?.imagePaths || input.item.imagePromptPreview?.referenceImagePaths || [],
      outDir: input.outputDir,
      filePrefix: 'reference_replace_resume',
      capability: 'image_edit',
    })
    return { synced: true as const, outputPath: generated.outputPath, raw: generated.raw }
  }
  if (String(input.item.generatedStillPath || '').trim() && existsSync(String(input.item.generatedStillPath || '').trim())) {
    return { synced: true as const, outputPath: String(input.item.generatedStillPath || '').trim(), raw: null }
  }
  return { synced: false as const, outputPath: undefined, raw: null }
}

/** 自动挑图的版本：2 = 六视图按分隔处识别 3×2 / 2×3（1 版按横竖猜，竖图的 3×2 板会切错）；3 = 不再给背面两格；4 = 先数件数，一对配一对的图 */
// 7：不再挑带手、戴在人身上的商品图（会连手一起贴进画面），旧版自动挑的重挑一次
// 8：六视图切格不再固定裁掉上下 14%（会切掉吊坠底部、链子），旧切法挑的重做
export const LIVE_PHOTO_CUTOUT_PICK_VERSION = 8

/** 按角度挑图的候选：商品库里这个商品的原图 + 六视图分析板切出来的各个角度 */
export async function collectLivePhotoProductViews(item: LivePhotoItem, product: LivePhotoProductSnapshot) {
  const paths: string[] = []
  const stored = item.productId ? (await productsRepo.list().catch(() => [])).find((entry) => entry.id === item.productId) : undefined
  for (const path of [stored?.coverImagePath, ...((stored?.images || []).map((image) => image.filePath))]) {
    const value = String(path || '').trim()
    if (value && existsSync(value) && !paths.includes(value)) paths.push(value)
  }
  const board = String(product.authoritativeProductReferencePath || '').trim()
  if (board && existsSync(board) && /analysis[-_]board/i.test(board)) {
    const views = await splitAnalysisBoard(board, join(livePhotoRoot(item.id), 'paste', 'views')).catch(() => [] as string[])
    paths.push(...pasteUsableBoardViews(views))
  }
  return paths.slice(0, 10)
}

/** 用户给这个款上传的真实照片（手机拍的），款式以它为准 */
export async function listProductRealPhotos(productId?: string) {
  const stored = productId ? (await productsRepo.list().catch(() => [])).find((entry) => entry.id === productId) : undefined
  return (stored?.realPhotoPaths || []).filter((path) => path && existsSync(path))
}

/** 抠图用的商品图：任务里选的那张 > 商品主图 > 第一张商品图 */
export function resolveLivePhotoCutoutSourcePath(item: LivePhotoItem, product: LivePhotoProductSnapshot) {
  const candidates = [item.cutoutSourcePath, product.coverImagePath, ...(product.imagePaths || [])]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
  const found = candidates.find((value) => existsSync(value))
  if (!found) throw new Error('找不到商品图，没法抠图。请先在我的款式给这个商品上传一张单只、白底的商品图')
  return found
}

/** 擦除 + 抠图（贴真实商品的前两步），做过的不重做；框改过（revision 变了）就重新擦、摆放回到默认 */
/** 外部流程（tk创意室 / Muse创意室）跑贴真实商品时不进图生视频的任务库：用自己的保存方式和目录 */
export type PasteReplacementStore = { save?: (item: LivePhotoItem) => Promise<LivePhotoItem>; root?: string; /** 不按设置，固定出几张 */ stillCount?: number; /** 图生视频：先拉近、清掉画面里所有首饰再换商品，出图后比款式 */ nearFirst?: boolean }

/** 贴真实商品一次出几张图让用户挑（图生视频设置里改，tk创意室 / Muse创意室共用），默认 1 */
export async function resolvePasteStillCount() {
  const settings = await livePhotoRepo.getSettings().catch(() => undefined)
  const value = Math.floor(Number(settings?.pasteStillCount))
  return Number.isFinite(value) && value >= 1 ? Math.min(6, value) : PASTE_STILL_CANDIDATES
}

export async function preparePasteReplacementInputs(input: {
  item: LivePhotoItem
  product: LivePhotoProductSnapshot
  referenceImagePath: string
  credentials: ModelCredentials
} & PasteReplacementStore) {
  const save = input.save ?? ((next: LivePhotoItem) => livePhotoRepo.upsert(next))
  let item = input.item
  const region = normalizeLivePhotoReplacementRegion(item.replacementRegion)
  if (!region) throw new Error('[replacement_region_required] Select the replacement region before image generation.')
  const root = input.root ?? livePhotoRoot(item.id)
  // 擦图（花钱）前先看参考图：商品太小的直接让用户换参考图（同一个框只看一次；朝向只记录不拦）
  if (item.productViewCheck?.regionRevision !== region.revision) {
    const check = await checkReferenceSuitability({
      credentials: input.credentials,
      referenceScenePath: input.referenceImagePath,
      region,
      productType: input.product.type,
    })
    item = await save({
      ...appendLivePhotoLogs(item, [
        buildLivePhotoLog(`[live-photo] 参考图检查：商品朝向=${check.view}，大小约 ${check.sizePx} 像素，${check.sizePx >= MIN_PRODUCT_SIZE_PX ? '可以' : '太小，不适合'}`, check.sizePx >= MIN_PRODUCT_SIZE_PX ? 'info' : 'error'),
      ]),
      productViewCheck: { ...check, regionRevision: region.revision },
      updatedAt: now(),
    })
  }
  // 按大小判断而不是看存下来的 suitable：旧版本把侧面朝镜头也记成了不合适，这样重试就能继续
  if (item.productViewCheck && Number(item.productViewCheck.sizePx) < MIN_PRODUCT_SIZE_PX) {
    throw new Error(`[reference_unsuitable] ${item.productViewCheck.reason || '这张参考图不适合贴真实商品，请换一张商品正面朝镜头的参考图'}`)
  }
  const workingFor = (current: LivePhotoItem) =>
    current.workingScene?.regionRevision === region.revision && existsSync(current.workingScene.path) ? current.workingScene : undefined
  const erasedReady = Boolean(item.erasedScenePath && existsSync(item.erasedScenePath) && item.erasedRegionRevision === region.revision)
  if (!erasedReady) {
    item = await save({
      ...appendLivePhotoLogs(item, [buildLivePhotoLog('[live-photo] 贴真实商品：擦掉参考图里的旧商品')]),
      updatedAt: now(),
    })
    // 框改过：旧的工作图作废；以前擦好的老任务没有工作图，继续用原图，不重做
    const working = input.nearFirst && item.videoCloseUp !== false
      ? workingFor(item) ?? (await createWorkingScene({ scenePath: input.referenceImagePath, region, outputDir: join(root, 'paste') }).catch(() => null)) ?? undefined
      : undefined
    const eraseInput = {
      credentials: input.credentials,
      scenePath: working?.path ?? input.referenceImagePath,
      region: working ? { ...region, ...toWorkingBox(region, working.crop) } : region,
      outputPath: join(root, 'paste', `erased-r${region.revision}-${now()}.png`),
    }
    let cleanNote = ''
    const erased = input.nearFirst
      ? await cleanSceneJewelry(eraseInput).catch(async (error) => {
          if (isMaybePaid(error)) throw error
          cleanNote = `（整张清理没成，只擦了要换的那件：${String((error as Error)?.message || error).slice(0, 80)}）`
          return await eraseRegionProduct(eraseInput)
        })
      : await eraseRegionProduct(eraseInput)
    item = await save({
      ...appendLivePhotoLogs(item, [
        buildLivePhotoModelCallLog({ step: 'image_generation', provider: 'grsai', model: erased.model, endpoint: '/v1/api/generate', cached: false }),
        ...(working ? [buildLivePhotoLog(`[live-photo] 先拉近 ${working.zoom} 倍再换商品，商品约 ${working.productPx} 像素宽`)] : []),
        buildLivePhotoLog(`[live-photo] ${input.nearFirst ? '画面里原来的首饰都已清掉' : '旧商品已擦掉'}${cleanNote}`, 'success'),
      ]),
      workingScene: working,
      erasedScenePath: erased.path,
      erasedRegionRevision: region.revision,
      // 框变了：之前的摆放作废，回到默认
      placement: item.erasedRegionRevision === undefined || item.erasedRegionRevision === region.revision ? item.placement : undefined,
      updatedAt: now(),
    })
  }
  // 自动挑的图如果是旧版切格挑出来的（六视图切错了格，会混进几只商品），作废重挑
  if (item.cutoutSourceChosenBy === 'auto' && item.cutoutPickVersion !== LIVE_PHOTO_CUTOUT_PICK_VERSION) {
    item = await save({
      ...appendLivePhotoLogs(item, [buildLivePhotoLog('[live-photo] 商品图是旧版自动挑的，重新按角度挑一次')]),
      cutoutSourceChosenBy: undefined,
      cutoutSourcePath: undefined,
      cutoutPair: undefined,
      productCutoutPath: undefined,
      placement: undefined,
      updatedAt: now(),
    })
  }
  // 没手动选抠图用的商品图：按参考图里原商品的角度，从商品图和六视图里挑最接近的一张（只挑一次）
  if ((!item.productCutoutPath || !existsSync(item.productCutoutPath)) && !item.cutoutSourceChosenBy) {
    const candidates = await collectLivePhotoProductViews(item, input.product)
    const picked = await pickProductViewByAngle({
      credentials: input.credentials,
      referenceScenePath: input.referenceImagePath,
      region,
      candidatePaths: candidates,
      workDir: join(root, 'paste'),
    })
    item = await save({
      ...appendLivePhotoLogs(item, [
        buildLivePhotoLog(
          picked
            ? `[live-photo] 按原商品的角度选了第 ${picked.index} 张商品图（共 ${candidates.length} 张）：${basename(picked.path)}，${picked.pair ? '成对' : '单只'}`
            : `[live-photo] 没能按角度挑商品图（候选 ${candidates.length} 张），用默认商品图`,
        ),
      ]),
      cutoutSourcePath: picked?.path ?? item.cutoutSourcePath,
      cutoutSourceChosenBy: 'auto',
      cutoutPickVersion: LIVE_PHOTO_CUTOUT_PICK_VERSION,
      cutoutPair: picked ? resolveCutoutPair(picked.pair, item.sceneInteraction?.mode) : undefined,
      updatedAt: now(),
    })
  }
  const cutoutSourcePath = resolveLivePhotoCutoutSourcePath(item, input.product)
  if (!item.productCutoutPath || !existsSync(item.productCutoutPath)) {
    // 是一对还是一只：挑图时看过参考图就按它说的；否则拿着 / 放着（常常一对一起展示）保留成对，戴着只留一只
    const keepPair = typeof item.cutoutPair === 'boolean' ? item.cutoutPair : ['held', 'placed', 'none'].includes(String(item.sceneInteraction?.mode || ''))
    const cutout = await ensureProductCutout(cutoutSourcePath, { keepPair })
    item = await save({
      ...appendLivePhotoLogs(item, [buildLivePhotoLog(`[live-photo] 商品抠图完成：${basename(cutoutSourcePath)}`, 'success')]),
      productCutoutPath: cutout.path,
      updatedAt: now(),
    })
  }
  const working = workingFor(item)
  const workRegion = working ? { ...region, ...toWorkingBox(region, working.crop) } : region
  const scene = await readImageSize(String(item.erasedScenePath))
  const cutout = await readImageSize(String(item.productCutoutPath))
  const defaultPlacement = defaultProductPlacement({ region: workRegion, sceneWidth: scene.width, sceneHeight: scene.height, cutoutWidth: cutout.width, cutoutHeight: cutout.height, foreshortened: item.productViewCheck?.view === 'flat' })
  let placement = normalizeProductPlacement(item.placement)
  if (!placement) {
    placement = defaultPlacement
    item = await save({ ...item, placement, updatedAt: now() })
  }
  return { item, region: workRegion, scenePath: working?.path ?? input.referenceImagePath, cutoutSourcePath, scene, cutout, placement, defaultPlacement }
}

/**
 * 贴真实商品（见 pasteReplace.ts）：擦除 → 抠图 → 按摆放贴上 → AI 把商品画进场景，一次出几张 → 用户挑一张 → 视频。
 * 选了「生成前让我确认」且还没确认时，抛 [awaiting_placement] 停下来等用户；出好几张图后抛 [awaiting_still_pick] 等用户挑。
 */
export async function runPasteReplacement(input: {
  item: LivePhotoItem
  product: LivePhotoProductSnapshot
  referenceImagePath: string
  credentials: ModelCredentials
} & PasteReplacementStore) {
  const save = input.save ?? ((next: LivePhotoItem) => livePhotoRepo.upsert(next))
  const prepared = await preparePasteReplacementInputs(input)
  let item = prepared.item
  // 耳环、戒指融合时按原图旧商品的姿态重画、不看摆放图，确认摆放没有意义：不等用户
  if (item.placementMode === 'confirm' && !prepared.placement.confirmedAt && !shouldReposeSmallProduct(input.product.type)) {
    throw new Error('[awaiting_placement] 等你确认商品摆放')
  }
  // 已经挑好了：直接用挑的那张（重试、续跑都不再重新生成）
  const candidates = (item.stillCandidates || []).filter((candidate) => candidate.path && existsSync(candidate.path))
  const picked = typeof item.pickedStillIndex === 'number' ? item.stillCandidates?.[item.pickedStillIndex] : undefined
  if (picked?.path && existsSync(picked.path)) return picked.path
  if (candidates.length && !item.moreStills) throw new Error('[awaiting_still_pick] 等你挑一张图')
  const root = input.root ?? livePhotoRoot(item.id)
  const guidePath = join(root, 'paste', `guide-${now()}.png`)
  const guide = await renderPlacementGuide({
    erasedScenePath: String(item.erasedScenePath),
    cutoutPath: String(item.productCutoutPath),
    placement: prepared.placement,
    outputPath: guidePath,
  })
  // 补一张：已有的留着，挑图时一起比
  const count = candidates.length ? 1 : input.stillCount ?? (await resolvePasteStillCount())
  item = await save({
    ...appendLivePhotoLogs(item, [buildLivePhotoLog(`[live-photo] 商品已按摆放贴好，开始融合（一次出 ${count} 张）`)]),
    updatedAt: now(),
  })
  // 款式依据：抠图用的那张 + 手机拍的真实照片 + 其它角度（商品图、六视图正面 / 3/4 正面），最多 3 张
  const realPhotos = await listProductRealPhotos(item.productId)
  const views = [prepared.cutoutSourcePath, ...realPhotos, ...(await collectLivePhotoProductViews(item, input.product))]
    .filter((path, index, all) => path && all.indexOf(path) === index)
    .slice(0, 3)
  const integrated = await integratePlacedProduct({
    credentials: input.credentials,
    referenceScenePath: prepared.scenePath,
    guidePath,
    erasedScenePath: String(item.erasedScenePath),
    productMaskPath: guide.maskPath,
    productViewPaths: views,
    productType: input.product.type,
    productBounds: guide.bounds,
    region: prepared.region,
    interactionMode: item.sceneInteraction?.mode,
    outputDir: join(root, 'generated-still'),
    count,
    // 耳环、戒指按旧商品的姿态重画（斜着、躺着、被夹着），项链、手链照贴好的图融合
    repose: shouldReposeSmallProduct(input.product.type),
    // 重画时不给贴好的图：给了 AI 会照它的摆法画（一对并排、立着），对不上原图里斜着交叠、平躺、插在盒缝里的
    // （2026-12-08 测评集：这 4 种场景 0/3 → 3/3；大小照旧商品画，没有一张判成尺寸不对）
    reposeWithGuide: false,
  })
  // 做视频前先比一次款式：不对的图标出来，别花钱做成视频。比不了（没有看图模型）就照旧让人看
  const checks = input.nearFirst
    ? await checkStillsAgainstProduct({
        credentials: input.credentials,
        productPaths: realPhotos.length ? realPhotos : views,
        stillPaths: integrated.candidates.map((candidate) => candidate.path),
        region: prepared.region,
        workDir: join(root, 'paste'),
      }).catch((error) => {
        console.warn('[live-photo] product check failed', String((error as Error)?.message || error).slice(0, 200))
        return []
      })
    : []
  const different = checks.filter((check) => check && !check.same).length
  await save({
    ...appendLivePhotoLogs(item, [
      ...(checks.some(Boolean) ? [buildLivePhotoLog(`[live-photo] 和${realPhotos.length ? '真实照片' : '商品图'}比过款式：${different ? `${different} 张可能不对` : '都对得上'}`)] : []),
      buildLivePhotoModelCallLog({ step: 'image_generation', provider: 'grsai', model: integrated.model, endpoint: '/v1/api/generate', cached: false }),
      buildLivePhotoLog(`[live-photo] 融合出了 ${integrated.candidates.length} 张图${integrated.failed ? `（${integrated.failed} 张失败）` : ''}，等你挑一张`, 'success'),
    ]),
    stillCandidates: [
      ...candidates,
      ...integrated.candidates.map((candidate, index) => (checks[index] ? { ...candidate, check: checks[index] } : candidate)),
    ],
    moreStills: undefined,
    pickedStillIndex: undefined,
    awaitingPlacement: false,
    updatedAt: now(),
  })
  throw new Error('[awaiting_still_pick] 等你挑一张图')
}

export type ExternalReferenceImagePreparationState = {
  productSnapshot?: LivePhotoProductSnapshot
  imagePromptPreview?: LivePhotoRequestPreview
  promptVersionId?: string
  promptVersion?: number
  promptHash?: string
  replacementPrompt?: string
  replacementRegion?: LivePhotoReplacementRegion
  sceneInteraction?: LivePhotoSceneInteraction
  generationAttempts?: LivePhotoGenerationAttempt[]
  qualityReport?: LivePhotoQualityReport
  generatedStillPath?: string
  imageTaskId?: string
  imageTaskProvider?: string
  imageTaskModel?: string
  imageTaskBaseUrl?: string
  imageTaskEndpointStyle?: string
  /** 贴真实商品（tk创意室 / Muse创意室和图生视频同一套）：中间产物和出的几张图 */
  replaceMode?: LivePhotoItem['replaceMode']
  productViewCheck?: LivePhotoItem['productViewCheck']
  erasedScenePath?: string
  erasedRegionRevision?: number
  cutoutSourcePath?: string
  cutoutSourceChosenBy?: LivePhotoItem['cutoutSourceChosenBy']
  cutoutPickVersion?: number
  cutoutPair?: boolean
  productCutoutPath?: string
  placement?: LivePhotoItem['placement']
  stillCandidates?: LivePhotoItem['stillCandidates']
  pickedStillIndex?: number
  moreStills?: boolean
}

export const EXTERNAL_PASTE_STATE_KEYS = [
  'replaceMode', 'productViewCheck', 'erasedScenePath', 'erasedRegionRevision', 'cutoutSourcePath', 'cutoutSourceChosenBy',
  'cutoutPickVersion', 'cutoutPair', 'productCutoutPath', 'placement', 'stillCandidates', 'pickedStillIndex', 'moreStills',
] as const

export async function prepareReferenceImageForExternalWorkflow(input: {
  workflowId: string
  referenceImagePath: string
  productId: string
  outputRoot: string
  state?: ExternalReferenceImagePreparationState
  promptVersion?: {
    id: string
    version: number
    prompt: string
    promptHash: string
  }
  qualityCheckerEnabled?: boolean
  /** 贴真实商品出了几张图时不停下来等人挑，直接用第一张（只出 1 张）：尾帧换图用 */
  autoPickStill?: boolean
}): Promise<{
  pending: boolean
  preparedImagePath: string
  failed?: boolean
  error?: string
  /** 贴真实商品出了几张图，等用户挑（挑完用 pickExternalReferenceStill 记下，再调一次本函数） */
  awaitingStillPick?: boolean
  state: ExternalReferenceImagePreparationState
}> {
  const timestamp = now()
  const product = input.state?.productSnapshot || await buildProductSnapshot(String(input.productId || '').trim())
  const credentials = await cloneRepo.getCredentials()
  ensureLivePhotoStrictImageEditProvider(credentials)
  const externalPrompt = String(input.state?.replacementPrompt || input.promptVersion?.prompt || DEFAULT_LIVE_PHOTO_REPLACEMENT_PROMPT).trim()
  const externalPromptHash = input.promptVersion?.promptHash || hashLivePhotoPrompt(externalPrompt)
  const imagePromptPreview = input.state?.imagePromptPreview || buildReferenceReplacementImagePromptPreview({
    product,
    referenceImagePath: input.referenceImagePath,
    credentials,
    prompt: externalPrompt,
  })
  let item: LivePhotoItem = {
    id: String(input.workflowId || '').trim(),
    sourceType: 'reference_replace',
    productId: product.id,
    productSnapshot: product,
    referenceImagePath: input.referenceImagePath,
    packagingStatus: 'processing',
    imagePromptPreview,
    promptVersionId: input.state?.promptVersionId || input.promptVersion?.id || 'shared-reference-replacement-default',
    promptVersion: input.state?.promptVersion || input.promptVersion?.version || 1,
    promptHash: input.state?.promptHash || externalPromptHash,
    replacementRegion: input.state?.replacementRegion,
    sceneInteraction: input.state?.sceneInteraction,
    generationAttempts: input.state?.generationAttempts || [],
    qualityReport: input.state?.qualityReport,
    generatedStillPath: input.state?.generatedStillPath,
    imageTaskId: input.state?.imageTaskId,
    imageTaskProvider: input.state?.imageTaskProvider,
    imageTaskModel: input.state?.imageTaskModel,
    imageTaskBaseUrl: input.state?.imageTaskBaseUrl,
    imageTaskEndpointStyle: input.state?.imageTaskEndpointStyle,
    ...Object.fromEntries(EXTERNAL_PASTE_STATE_KEYS.map((key) => [key, input.state?.[key]])),
    // 新任务：能抠图（已登录）且有 GRS.AI 就贴真实商品；已经按老办法提交过的任务继续老办法
    replaceMode: input.state?.replaceMode
      || (!input.state?.imageTaskId && !input.state?.generatedStillPath && canUsePasteReplace(credentials) ? 'paste' : undefined),
    placementMode: 'auto',
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  const toState = (current: LivePhotoItem): ExternalReferenceImagePreparationState => ({
    productSnapshot: product,
    imagePromptPreview,
    promptVersionId: current.promptVersionId,
    promptVersion: current.promptVersion,
    promptHash: current.promptHash,
    replacementPrompt: externalPrompt,
    replacementRegion: current.replacementRegion,
    sceneInteraction: current.sceneInteraction,
    generationAttempts: current.generationAttempts,
    qualityReport: current.qualityReport,
    generatedStillPath: current.generatedStillPath,
    imageTaskId: current.imageTaskId,
    imageTaskProvider: current.imageTaskProvider,
    imageTaskModel: current.imageTaskModel,
    imageTaskBaseUrl: current.imageTaskBaseUrl,
    imageTaskEndpointStyle: current.imageTaskEndpointStyle,
    ...Object.fromEntries(EXTERNAL_PASTE_STATE_KEYS.map((key) => [key, current[key]])),
  })
  if (item.generatedStillPath && existsSync(item.generatedStillPath) && (input.qualityCheckerEnabled === false || item.qualityReport?.decision === 'pass' || item.replaceMode === 'paste')) {
    return { pending: false, preparedImagePath: item.generatedStillPath, state: toState(item) }
  }
  if (!item.replacementRegion || !item.sceneInteraction) {
    if (input.qualityCheckerEnabled === false) {
      // Quality scoring off also disables optional AI localization.
      const fallbackRegion = item.replacementRegion || {
        x: 0.25,
        y: 0.25,
        width: 0.5,
        height: 0.5,
        source: 'auto' as const,
        confidence: 0,
        revision: 1,
        updatedAt: now(),
      }
      item = {
        ...item,
        replacementRegion: fallbackRegion,
        sceneInteraction: item.sceneInteraction || {
          mode: 'unknown',
          confidence: 0,
          revision: fallbackRegion.revision,
          updatedAt: now(),
        },
        updatedAt: now(),
      }
    } else {
      const located = await locateLivePhotoReplacementRegion({ item, product, scenePath: input.referenceImagePath })
      item = { ...item, replacementRegion: located.region, sceneInteraction: located.sceneInteraction, updatedAt: now() }
    }
  }
  if (item.replaceMode === 'paste') {
    let latest = item
    const save = async (next: LivePhotoItem) => (latest = next)
    let stillPath = ''
    try {
      stillPath = await runPasteReplacement({ item, product, referenceImagePath: input.referenceImagePath, credentials, save, root: input.outputRoot, stillCount: input.autoPickStill ? 1 : undefined })
    } catch (error: any) {
      if (!String(error?.message || '').includes('[awaiting_still_pick]')) {
        // 失败也把已做完的中间产物（擦好的图、抠图、摆放）交回去，调用方存下来下次接着用，不重复扣费
        if (error && typeof error === 'object') {
          try {
            error.preparationState = toState(latest)
          } catch {
            // 冻结的错误对象挂不上就算了
          }
        }
        throw error
      }
      const first = latest.stillCandidates?.find((candidate) => candidate?.path && existsSync(candidate.path))
      if (!input.autoPickStill || !first) return { pending: false, awaitingStillPick: true, preparedImagePath: '', state: toState(latest) }
      latest = { ...latest, pickedStillIndex: latest.stillCandidates!.indexOf(first) }
      stillPath = first.path
    }
    item = { ...latest, generatedStillPath: stillPath, qualityReport: undefined, updatedAt: now() }
    return { pending: false, preparedImagePath: stillPath, failed: false, error: undefined, state: toState(item) }
  }
  let generatedPath = ''
  if (item.imageTaskId) {
    const polled = await pollReferenceReplacementStillTask({
      item,
      outputDir: join(input.outputRoot, 'generated-crops'),
      outputRoot: input.outputRoot,
    })
    if (!polled.synced || !polled.outputPath) {
      return { pending: true, preparedImagePath: '', state: toState(item) }
    }
    generatedPath = polled.outputPath
    item = {
      ...item,
      imageTaskId: undefined,
      imageTaskProvider: undefined,
      imageTaskModel: undefined,
      imageTaskBaseUrl: undefined,
      imageTaskEndpointStyle: undefined,
    }
  } else {
    const submitted = await withTimeout(
      submitReferenceReplacementStillTask({
        item,
        product,
        referenceImagePath: input.referenceImagePath,
        outputRoot: input.outputRoot,
      }),
      LIVE_PHOTO_REFERENCE_STILL_TIMEOUT_MS,
      'Reference still generation',
    )
    if (submitted.mode === 'remote') {
      item = {
        ...item,
        imageTaskId: submitted.taskId,
        imageTaskProvider: submitted.provider,
        imageTaskModel: submitted.model,
        imageTaskBaseUrl: submitted.baseUrl,
        imageTaskEndpointStyle: submitted.endpointStyle,
        updatedAt: now(),
      }
      return { pending: true, preparedImagePath: '', state: toState(item) }
    }
    generatedPath = submitted.stillPath
  }
  const preparedImagePath = await finalizeGeneratedLivePhotoReplacement({
    item,
    scenePath: input.referenceImagePath,
    generatedCropPath: generatedPath,
    outputRoot: input.outputRoot,
  })
  const qualityReport = undefined
  const attempt: LivePhotoGenerationAttempt = {
    id: randomUUID(),
    index: (item.generationAttempts || []).length + 1,
    outputPath: preparedImagePath,
    provider: imagePromptPreview.provider,
    model: imagePromptPreview.model,
    strategy: inferLivePhotoReplacementStrategy({ item, product }),
    negativePrompt: buildReferenceReplacementNegativePrompt({ product, sceneInteraction: item.sceneInteraction }),
    cacheHit: false,
    quality: qualityReport,
    regionRevision: item.replacementRegion?.revision,
    createdAt: now(),
  }
  item = {
    ...item,
    generatedStillPath: preparedImagePath,
    qualityReport,
    generationAttempts: [...(item.generationAttempts || []), attempt],
    updatedAt: now(),
  }
  return {
    pending: false,
    preparedImagePath,
    failed: false,
    error: undefined,
    state: toState(item),
  }
}
