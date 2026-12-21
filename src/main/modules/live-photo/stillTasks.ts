import { prepareLivePhotoVideoFirstFrame, shrinkLivePhotoVideoFrame } from './videoCloseUp'
import { getLivePhotoVisualMissingChecks, livePhotoDeps, livePhotoRoot, ensureDir } from './locateCache'
import type { LivePhotoItem, LivePhotoProductSnapshot, LivePhotoMotionTemplate } from './types'
import { cloneRepo } from '../clone/repo'
import { generateShotVideoByProviderChain } from '../clone/providers'
import { generateAiMotionVideoFromStill, recordLivePhotoVideoPromptSent, resolveLivePhotoClosingFrame } from './videoPrompts'
import { join } from 'node:path'
import { livePhotoVideoProviderChain, buildLivePhotoVideoShotSpec, resolveLivePhotoVideoModel } from './previews'
import { pickCatalogVideoModel, CATALOG_VIDEO_PROVIDER, submitCatalogVideoTask } from '../clone/catalogVideo'
import { toPublicUrlViaQiniu } from '../clone/qiniu'
import { randomUUID } from 'node:crypto'
import { downloadUrlToFile } from './artifactPaths'
import { createVideoTask, Ai666TaskTimeoutError } from '../clone/unifiedVideo'
import { extractRemoteTaskIdFromErrorLike } from './failureReasons'
import { resolveApifoxHubCredentials } from '../clone/apifoxProfile'
import { createGrsVideoTask } from '../clone/grsai'

export function inferLivePhotoValidationCategories(input: {
  missing: string[]
  negativeSignals: string[]
  strictReview?: {
    missingPhrases?: string[]
    negativeSignals?: string[]
  }
  visualReview?: {
    failures?: string[]
    notes?: string[]
    checks?: Record<string, unknown>
  }
}) {
  const categories = new Set<string>()
  const visualChecks = input.visualReview?.checks && typeof input.visualReview.checks === 'object'
    ? input.visualReview.checks
    : {}
  const visualFailedChecks = Object.entries(visualChecks)
    .filter(([_, value]) => String(value || '').trim().toLowerCase() === 'fail')
    .map(([key]) => `visual_check_failed:${String(key || '').trim()}`)
    .filter(Boolean)
  const visualMissingChecks = getLivePhotoVisualMissingChecks(visualChecks)
    .map((key) => `visual_check_missing:${key}`)
    .filter(Boolean)
  const text = [
    ...(input.missing || []),
    ...(input.negativeSignals || []),
    ...(input.strictReview?.missingPhrases || []),
    ...(input.strictReview?.negativeSignals || []),
    ...(input.visualReview?.failures || []),
    ...(input.visualReview?.notes || []),
    ...visualFailedChecks,
    ...visualMissingChecks,
  ]
    .join(' ')
    .toLowerCase()
  if (
    text.includes('original product') ||
    text.includes('replacement incomplete') ||
    text.includes('leftover original') ||
    text.includes('preserves the original')
  ) {
    categories.add('original_product_retained')
  }
  if (
    text.includes('wrong product') ||
    text.includes('different product') ||
    text.includes('mismatch') ||
    text.includes('lookalike') ||
    text.includes('same-category') ||
    text.includes('visual_check_failed:product_identity') ||
    text.includes('visual_check_missing:product_identity')
  ) {
    categories.add('wrong_product_identity')
  }
  if (
    text.includes('silhouette') ||
    text.includes('original contour') ||
    text.includes('leftover contour') ||
    text.includes('design language') ||
    text.includes('mixed product features') ||
    text.includes('mixes image 1 product features') ||
    text.includes('visual_check_failed:source_contamination') ||
    text.includes('visual_check_missing:source_contamination')
  ) {
    categories.add('source_contamination')
  }
  if (
    text.includes('wrong material') ||
    text.includes('wrong color') ||
    text.includes('color drift') ||
    text.includes('material drift') ||
    text.includes('finish mismatch') ||
    text.includes('preserves the image 1 product material') ||
    text.includes('preserves the image 1 product color') ||
    text.includes('visual_check_failed:material_color') ||
    text.includes('visual_check_missing:material_color')
  ) {
    categories.add('material_color_drift')
  }
  if (
    text.includes('wrong connector') ||
    text.includes('wrong attachment') ||
    text.includes('connector drift') ||
    text.includes('attachment drift') ||
    text.includes('connector layout') ||
    text.includes('attachment logic') ||
    text.includes('visual_check_failed:attachment_structure') ||
    text.includes('visual_check_missing:attachment_structure')
  ) {
    categories.add('attachment_drift')
  }
  if (
    text.includes('oversized') ||
    text.includes('too large') ||
    text.includes('larger than') ||
    text.includes('enlarged product') ||
    text.includes('wrong scale') ||
    text.includes('visual_check_failed:scale') ||
    text.includes('visual_check_missing:scale')
  ) {
    categories.add('oversized_product')
  }
  if (
    text.includes('missing clasp') ||
    text.includes('missing part') ||
    text.includes('missing parts') ||
    text.includes('missing exact phrases') ||
    text.includes('missing structural') ||
    text.includes('missing component')
  ) {
    categories.add('missing_structure')
  }
  if (
    text.includes('wrong geometry') ||
    text.includes('wrong proportion') ||
    text.includes('wrong proportions') ||
    text.includes('structural deviation') ||
    text.includes('deformed structure') ||
    text.includes('geometry drift')
  ) {
    categories.add('geometry_drift')
  }
  if (
    text.includes('different pose') ||
    text.includes('different scene') ||
    text.includes('different framing') ||
    text.includes('different background') ||
    text.includes('different lighting direction') ||
    text.includes('deformed hand') ||
    text.includes('deformed body') ||
    text.includes('visual_check_failed:scene_preservation') ||
    text.includes('visual_check_missing:scene_preservation')
  ) {
    categories.add('scene_drift')
  }
  if (
    text.includes('scene_interaction') ||
    text.includes('interaction mismatch') ||
    text.includes('held instead of worn') ||
    text.includes('worn instead of held') ||
    text.includes('moved onto a finger') ||
    text.includes('wrong support relation')
  ) {
    categories.add('scene_interaction_mismatch')
  }
  return Array.from(categories)
}

export async function submitLivePhotoVideoTask(input: {
  item: LivePhotoItem
  product?: LivePhotoProductSnapshot
  stillPath: string
  template: LivePhotoMotionTemplate
}) {
  const credentials = await cloneRepo.getCredentials()
  // 首饰太小会被视频模型画走样：先把首帧拉近到首饰（同款模板有自己的结尾帧和运镜，不裁）
  if (!input.item.styleReference?.id) {
    const closeUp = await prepareLivePhotoVideoFirstFrame({ item: input.item, product: input.product, stillPath: input.stillPath })
    // 记在任务上，调用方保存任务时一起存下，界面显示「已拉近 x 倍」
    const near = input.item.workingScene?.zoom ?? 1
    input.item.videoCloseUpZoom = near > 1 || closeUp.zoom ? Math.round(near * (closeUp.zoom ?? 1) * 10) / 10 : undefined
    input = { ...input, stillPath: closeUp.path }
  }
  // 图太大视频平台会直接判失败（只回「Task failed」），所有平台都先压到 1080x1920 以内
  input = { ...input, stillPath: await shrinkLivePhotoVideoFrame({ itemId: input.item.id, framePath: input.stillPath }) }
  if (livePhotoDeps.generateShotVideoByProviderChain !== generateShotVideoByProviderChain) {
    const outputPath = await generateAiMotionVideoFromStill({
      item: input.item,
      product: input.product,
      stillPath: input.stillPath,
      outputDir: join(livePhotoRoot(input.item.id), 'generated-video'),
      template: input.template,
    })
    return {
      mode: 'direct' as const,
      outputPath,
      provider: livePhotoVideoProviderChain(credentials)[0],
      model: String(credentials.videoModelPrimary || credentials.videoModelFallback || credentials.grsaiVideoModel || '').trim() || undefined,
    }
  }
  const shot = buildLivePhotoVideoShotSpec({
    item: input.item,
    product: input.product,
    template: input.template,
    startFramePath: input.stillPath,
  })
  // 选了清单里的模型：按模型自己的平台和请求格式提交
  const catalogSpec = input.item.videoModelId ? pickCatalogVideoModel(credentials, input.item.videoModelId) : undefined
  if (catalogSpec) {
    await recordLivePhotoVideoPromptSent({ item: input.item, shot, stillPath: input.stillPath, provider: CATALOG_VIDEO_PROVIDER, model: catalogSpec.id })
    const firstFrameUrl = await toPublicUrlViaQiniu(credentials, input.stillPath, 'cloud-video-input/live-photo-first-frame')
    const closingPath = catalogSpec.lastFrame ? await resolveLivePhotoClosingFrame({ item: input.item, stillPath: input.stillPath }) : undefined
    const lastFramePath = closingPath ? await shrinkLivePhotoVideoFrame({ itemId: input.item.id, framePath: closingPath }) : undefined
    const lastFrameUrl = lastFramePath ? await toPublicUrlViaQiniu(credentials, lastFramePath, 'cloud-video-input/live-photo-last-frame') : undefined
    const created = await submitCatalogVideoTask({
      credentials,
      spec: catalogSpec,
      params: {
        prompt: shot.prompt?.positive || shot.compiledPrompt || '',
        firstFrameUrl,
        lastFrameUrl,
        durationSec: input.item.videoDurationSec,
        resolution: input.item.videoResolution,
        aspectRatio: '9:16',
      },
    })
    if (created.snapshot.status === 'succeeded' && created.snapshot.url) {
      const outputDir = join(livePhotoRoot(input.item.id), 'generated-video')
      await ensureDir(outputDir)
      const outputPath = join(outputDir, `live_photo_video_${Date.now()}_${randomUUID()}.mp4`)
      await downloadUrlToFile({ url: created.snapshot.url, filePath: outputPath })
      return { mode: 'direct' as const, outputPath, provider: CATALOG_VIDEO_PROVIDER, model: catalogSpec.id }
    }
    if (!created.taskId) throw new Error(`${catalogSpec.label} 没有返回任务 id，无法查询结果`)
    return { mode: 'remote' as const, taskId: created.taskId, provider: CATALOG_VIDEO_PROVIDER, model: catalogSpec.id }
  }
  const chain = livePhotoVideoProviderChain(credentials)
  const provider = chain[0]
  const providerModel = resolveLivePhotoVideoModel(credentials, provider)
  if (provider === 'apifox_hub' || provider === 'grsai') {
    await recordLivePhotoVideoPromptSent({ item: input.item, shot, stillPath: input.stillPath, provider, model: providerModel })
  }
  if (provider === 'apifox_hub') {
    const firstFrameUrl = await toPublicUrlViaQiniu(credentials, input.stillPath, 'cloud-video-input/live-photo-first-frame')
    const requestCapability = 'video_image_to_video'
    let created: Awaited<ReturnType<typeof createVideoTask>>
    try {
      created = await createVideoTask({
        credentials,
        capability: requestCapability,
        prompt: shot.prompt?.positive || shot.compiledPrompt || '',
        negativePrompt: shot.prompt?.negative || shot.compiledNegativePrompt || '',
        image: firstFrameUrl,
        lastImage: undefined,
        referenceImages: [],
        durationSec: 6,
        aspectRatio: '9:16',
        motionStrength: 1,
        enhancePrompt: false,
      })
    } catch (error: any) {
      const remoteTaskId = extractRemoteTaskIdFromErrorLike(error)
      if (error instanceof Ai666TaskTimeoutError || (remoteTaskId && String(error?.name || '').includes('Ai666TaskTimeoutError'))) {
        return {
          mode: 'remote' as const,
          taskId: remoteTaskId,
          provider,
          model: providerModel,
          baseUrl: String(resolveApifoxHubCredentials(credentials, 'video')?.baseUrl || '').trim() || undefined,
          endpointStyle: String(resolveApifoxHubCredentials(credentials, 'video')?.videoEndpointStyle || '').trim() || undefined,
        }
      }
      throw error
    }
    if (created.directOutputUrl) {
      const outputDir = join(livePhotoRoot(input.item.id), 'generated-video')
      await ensureDir(outputDir)
      const outputPath = join(outputDir, `live_photo_video_${Date.now()}_${randomUUID()}.mp4`)
      await downloadUrlToFile({ url: created.directOutputUrl, filePath: outputPath })
      return { mode: 'direct' as const, outputPath, provider, model: created.model }
    }
    if (created.taskId) {
      return {
        mode: 'remote' as const,
        taskId: created.taskId,
        provider,
        model: created.model,
        baseUrl: created.baseUrl,
        endpointStyle: created.endpointStyle,
      }
    }
  }
  if (provider === 'grsai') {
    const firstFrameUrl = await toPublicUrlViaQiniu(credentials, input.stillPath, 'grsai-video-input/live-photo-first-frame')
    const created = await createGrsVideoTask({
      credentials,
      model: providerModel,
      prompt: shot.prompt?.positive || shot.compiledPrompt || '',
      negativePrompt: shot.prompt?.negative || shot.compiledNegativePrompt || '',
      firstFrameUrl,
    })
    if (created.directUrl) {
      const outputDir = join(livePhotoRoot(input.item.id), 'generated-video')
      await ensureDir(outputDir)
      const outputPath = join(outputDir, `live_photo_video_${Date.now()}_${randomUUID()}.mp4`)
      await downloadUrlToFile({ url: created.directUrl, filePath: outputPath })
      return { mode: 'direct' as const, outputPath, provider, model: created.model }
    }
    if (created.taskId) {
      return {
        mode: 'remote' as const,
        taskId: created.taskId,
        provider,
        model: created.model,
      }
    }
  }
  const directOutput = await generateAiMotionVideoFromStill({
    item: input.item,
    product: input.product,
    stillPath: input.stillPath,
    outputDir: join(livePhotoRoot(input.item.id), 'generated-video'),
    template: input.template,
  })
  return { mode: 'direct' as const, outputPath: directOutput, provider, model: String(credentials.videoModelPrimary || credentials.videoModelFallback || '').trim() || undefined }
}
