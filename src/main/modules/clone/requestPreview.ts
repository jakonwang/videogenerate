import type { CloneProject, ShotSpec, CloneProductType, ModelCredentials, CloneLocale } from './types'
import { buildPromptProductDescriptionText, normalizeStoredProductAnalysis } from './productText'
import { promptConsistencyService } from './prompt-consistency/service'
import { toPromptModelIdentity, normalizePreviewReferencePaths } from './storyboardReferences'
import { selectedIdentityPack } from './autoRunWorkflow'
import { buildEffectiveVideoCompiledPrompt, getProductById, buildFallbackProductAnalysis } from './productSnapshot'
import { buildStructuredShotPrompt } from './shotPromptText'
import { now, containsCjkText, normalizeProductType } from './serviceUtils'
import { join, dirname, basename } from 'node:path'
import { writeFile, readFile } from 'node:fs/promises'
import { resolveApifoxHubCredentials } from './apifoxProfile'
import { videoProviderLabel } from './providerHelpers'
import { existsSync } from 'node:fs'
import { analyzeProductStructureWithGrs } from './aiScriptAnalyzer'
import { cloneRepo } from './repo'
import { productsRepo } from '../products/repo'
import { syncProjectBlueprintLayers } from './projectSummary'

export async function buildShotVideoPromptPreviewText(input: {
  project: CloneProject
  shot: ShotSpec
  productType: CloneProductType
  productAnalysisText: string
}) {
  const productIdentityText = buildPromptProductDescriptionText(input.project, input.productType)
  const scriptSpliceText = [
    input.shot.scriptText,
    input.shot.generationPrompt,
    input.shot.visualDescription,
    input.shot.actionDescription,
    input.shot.cameraDescription,
    input.shot.materialNeed,
  ]
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .join('\n')
  const compiled =
    promptConsistencyService.getShotConsistencyReport(input.project.id, input.shot.id) ||
    promptConsistencyService.previewShotConsistencyPrompt(
      input.project.id,
      input.shot,
      toPromptModelIdentity(selectedIdentityPack(input.project)),
      productIdentityText,
    )
  const baseCompiledPrompt = buildEffectiveVideoCompiledPrompt({
    shot: input.shot,
    project: input.project,
    productType: input.productType,
    productIdentityText: productIdentityText || input.productAnalysisText,
  })
  const effectiveCompiledPrompt = await applyNextRoundPlanToShotPrompt({
    project: input.project,
    shot: input.shot,
    compiledPrompt: baseCompiledPrompt,
  })
  const effectiveShot: ShotSpec = {
    ...input.shot,
    productIdentityText: productIdentityText || input.productAnalysisText,
    aiPrompt: buildStructuredShotPrompt({
      shot: input.shot,
      productType: input.productType,
      productPoints: scriptSpliceText,
      productAnalysisText: productIdentityText || input.productAnalysisText,
    }),
    compiledPrompt: effectiveCompiledPrompt,
    compiledNegativePrompt: compiled.finalNegativePrompt,
    promptCompilerVersion: compiled.compilerVersion,
    consistencyMode: compiled.strictConsistencyMode ? 'strict' : 'standard',
  }
  const optimizedVideoPrompt = String(effectiveShot.compiledPrompt || '').trim()
  return {
    compiled,
    effectiveShot,
    prompt: optimizedVideoPrompt,
    scriptSpliceText,
  }
}

export async function __test_buildShotVideoPromptPreviewText(input: {
  project: CloneProject
  shot: ShotSpec
  productType: CloneProductType
  productAnalysisText: string
}) {
  return await buildShotVideoPromptPreviewText(input)
}

export async function __test_buildNextRoundPromptPlanFromComposeReport(input: {
  project: CloneProject
  report: any
  productType: CloneProductType
  productAnalysisText: string
}) {
  const reportItem = Array.isArray(input.report?.items) ? input.report.items[0] : undefined
  const optimizationTargets = Array.isArray(reportItem?.shotOptimizationTargets) ? reportItem.shotOptimizationTargets : []
  const shots = Array.isArray(input.project.blueprint?.shots) ? input.project.blueprint.shots : []

  const plan = await Promise.all(
    optimizationTargets.map(async (target: any) => {
      const shot = shots.find((item: any) => item.id === String(target?.shotId || '').trim())
      if (!shot) return null
      const preview = await buildShotVideoPromptPreviewText({
        project: input.project,
        shot,
        productType: input.productType,
        productAnalysisText: input.productAnalysisText,
      })
      return {
        shotId: shot.id,
        lane: String(target?.lane || 'maintain').trim(),
        stage: String(target?.stage || '').trim(),
        role: String(target?.role || '').trim(),
        promptDirectives: Array.isArray(target?.promptDirectives) ? target.promptDirectives.map(String).filter(Boolean) : [],
        compiledPrompt: String(preview.effectiveShot.compiledPrompt || '').trim(),
      }
    }),
  )
  return plan.filter(Boolean)
}

export type NextRoundPlanEntry = {
  shotId: string
  lane?: string
  stage?: string
  role?: string
  promptDirectives?: string[]
  compiledPrompt?: string
}

export async function writeNextRoundPromptPlanArtifact(input: {
  project: CloneProject
  report: any
  reportPath: string
}) {
  const projectWithComposeFeedback = {
    ...input.project,
    finalCompose: {
      ...(input.project.finalCompose || { status: 'done', updatedAt: now() }),
      status: 'done' as const,
      composeSummary: input.report?.composeSummary && typeof input.report.composeSummary === 'object'
        ? input.report.composeSummary
        : input.project.finalCompose?.composeSummary,
      updatedAt: now(),
    },
  } as CloneProject
  const plan = await __test_buildNextRoundPromptPlanFromComposeReport({
    project: projectWithComposeFeedback,
    report: input.report,
    productType: 'general',
    productAnalysisText: 'hero product',
  })
  if (!Array.isArray(plan) || !plan.length) return undefined
  const planPath = join(dirname(input.reportPath), 'next-round-plan.json')
  await writeFile(
    planPath,
    JSON.stringify(
      {
        projectId: input.project.id,
        createdAt: Date.now(),
        sourceReportPath: input.reportPath,
        plan,
      },
      null,
      2,
    ),
    'utf8',
  )
  return planPath
}

export async function readNextRoundPlanEntries(project: CloneProject) {
  const planPath = String(project.finalCompose?.nextRoundPlanPath || '').trim()
  if (!planPath) return [] as NextRoundPlanEntry[]
  try {
    const payload = JSON.parse(await readFile(planPath, 'utf8'))
    return Array.isArray(payload?.plan)
      ? payload.plan
          .map((item: any) => ({
            shotId: String(item?.shotId || '').trim(),
            lane: String(item?.lane || '').trim() || undefined,
            stage: String(item?.stage || '').trim() || undefined,
            role: String(item?.role || '').trim() || undefined,
            promptDirectives: Array.isArray(item?.promptDirectives) ? item.promptDirectives.map(String).filter(Boolean) : undefined,
            compiledPrompt: String(item?.compiledPrompt || '').trim() || undefined,
          }))
          .filter((item: NextRoundPlanEntry) => item.shotId)
      : []
  } catch {
    return []
  }
}

export async function resolveNextRoundPromptDirectives(input: {
  project: CloneProject
  shotId: string
}) {
  const plan = await readNextRoundPlanEntries(input.project)
  const match = plan.find((item: { shotId?: string; promptDirectives?: string[] }) => item.shotId === input.shotId)
  return Array.isArray(match?.promptDirectives) ? match.promptDirectives.map(String).filter(Boolean) : []
}

export async function applyNextRoundPlanToShotPrompt(input: {
  project: CloneProject
  shot: ShotSpec
  compiledPrompt: string
}) {
  const directives = await resolveNextRoundPromptDirectives({
    project: input.project,
    shotId: input.shot.id,
  })
  if (!directives.length) return input.compiledPrompt
  const prefix = `Next Round Rhythm Upgrade:\n${directives.map((item: string) => `- ${item}`).join('\n')}`
  const base = String(input.compiledPrompt || '').trim()
  if (!base) return prefix
  if (base.includes(prefix)) return base
  return `${prefix}\n\n${base}`.trim()
}

export function buildShotVideoRequestPreview(input: {
  credentials: ModelCredentials
  capability: 'video_image_to_video' | 'video_start_end_to_video'
  positivePrompt: string
  negativePrompt: string
  firstFramePath: string
  lastFramePath?: string
  productReferenceImagePaths: string[]
  modelReferenceImagePaths?: string[]
}) {
  const cfg = resolveApifoxHubCredentials(input.credentials, 'video')
  const provider = String(cfg?.videoProvider || '').trim()
  const endpointStyle = String(cfg?.videoEndpointStyle || '').trim()
  const root = String(cfg?.baseUrl || '').trim().replace(/\/+$/, '')
  if (!root) {
    throw new Error(`${videoProviderLabel(input.credentials)} 视频 Base URL 未配置，无法创建分镜视频任务`)
  }
  const createUrl = provider === 'vidu'
    ? `${root}${input.capability === 'video_start_end_to_video' ? '/vidu/ent/v2/start-end2video' : '/vidu/ent/v2/img2video'}`
    : provider === 'veo'
      ? `${root}/v1/video/create`
      : provider === 'seedance2'
        ? `${root}/v1/video/generations`
        : provider === 'jimeng'
          ? `${root}/v1/video/generations`
          : provider === 'openai_video' || provider === 'sora' || provider === 'grok'
            ? provider === 'grok'
              ? `${root}/v1/video/create`
              : endpointStyle === 'openai_video'
              ? `${root}/v1/video/create`
              : /\/api\/v1\/?$/i.test(root)
                ? `${root}/model/prediction`
                : `${root}/api/v1/model/prediction`
            : provider === 'kling'
              ? /\/api\/v1\/?$/i.test(root)
                ? `${root}/model/prediction`
                : `${root}/api/v1/model/prediction`
              : /\/api\/v1\/?$/i.test(root)
                ? `${root}/model/prediction`
                : `${root}/api/v1/model/prediction`
  const modelCandidates = Array.from(
    new Set(
      [
        cfg?.startEndVideoModel,
        cfg?.imageToVideoModel,
        cfg?.textToVideoModel,
        input.credentials.videoModelPrimary,
        input.credentials.videoModelFallback,
        'veo_3_1',
        'veo3.1',
        'veo3.1-fast',
        'veo3.1-4k',
        'veo3-fast',
        'veo3',
        'veo2-fast',
        'veo2-pro',
        'veo3-pro',
        'veo_3_1-fast-4K',
        'veo_3_1-fast',
        'veo_3_1-lite',
      ]
        .map((item) => String(item || '').trim())
        .filter(Boolean),
    ),
  )
  const model = modelCandidates[0] || 'unknown'
  const startFrameUploadUrl = input.firstFramePath ? `UPLOAD_ON_SUBMIT::${basename(input.firstFramePath)}` : ''
  const endFrameUploadUrl = input.lastFramePath ? `UPLOAD_ON_SUBMIT::${basename(input.lastFramePath)}` : undefined
  const orderedReferenceUploadUrls = startFrameUploadUrl ? [startFrameUploadUrl] : []
  let requestBody: Record<string, any> = {
    model,
    prompt: input.positivePrompt,
    negative_prompt: input.negativePrompt || undefined,
    aspect_ratio: '9:16',
    duration: 8,
    resolution: '720p',
    seed: -1,
  }

  if (provider === 'vidu') {
    requestBody = {
      model,
      prompt: input.positivePrompt,
      negative_prompt: input.negativePrompt || undefined,
      aspect_ratio: '9:16',
      duration: 8,
      ...(startFrameUploadUrl ? { image: startFrameUploadUrl } : {}),
      ...(endFrameUploadUrl ? { last_image: endFrameUploadUrl } : {}),
    }
  } else if (provider === 'veo') {
    requestBody = {
      model,
      prompt: input.positivePrompt,
      negative_prompt: input.negativePrompt || undefined,
      images: orderedReferenceUploadUrls.filter(Boolean),
      enhance_prompt: true,
      aspect_ratio: '9:16',
    }
  } else if (provider === 'jimeng') {
    requestBody = {
      model,
      prompt: input.positivePrompt,
      negative_prompt: input.negativePrompt || undefined,
      image_url: startFrameUploadUrl || undefined,
      last_image_url: endFrameUploadUrl || undefined,
      metadata: {
        aspect_ratio: '9:16',
        duration: 8,
      },
    }
  } else if (provider === 'seedance2') {
    requestBody = {
      model,
      content: [
        { type: 'text', text: input.positivePrompt },
        ...(input.negativePrompt ? [{ type: 'text', text: `Negative constraints: ${input.negativePrompt}` }] : []),
        ...orderedReferenceUploadUrls.map((url) => ({ type: 'image_url', image_url: { url } })),
      ],
      metadata: {
        duration: 5,
        resolution: '720p',
        ratio: 'adaptive',
      },
    }
  } else if (provider === 'kling') {
    requestBody = {
      model,
      prompt: input.positivePrompt,
      negative_prompt: input.negativePrompt || undefined,
      ...(startFrameUploadUrl ? { image: startFrameUploadUrl } : {}),
      ...(endFrameUploadUrl ? { last_image: endFrameUploadUrl } : {}),
      aspect_ratio: '9:16',
      duration: 8,
      resolution: '720p',
      seed: -1,
    }
  } else if (provider === 'grok') {
    requestBody = {
      model,
      prompt: input.positivePrompt,
      images: orderedReferenceUploadUrls.filter(Boolean),
      aspect_ratio: '9:16',
      size: '1080P',
    }
  } else if (provider === 'openai_video' || provider === 'sora') {
    requestBody =
      endpointStyle === 'openai_video'
        ? {
            model,
            prompt: input.positivePrompt,
            negative_prompt: input.negativePrompt || undefined,
            images: orderedReferenceUploadUrls.filter(Boolean),
            aspect_ratio: '9:16',
            enhance_prompt: true,
          }
        : {
            model,
            prompt: input.positivePrompt,
            negative_prompt: input.negativePrompt || undefined,
            ...(startFrameUploadUrl ? { image: startFrameUploadUrl } : {}),
            ...(endFrameUploadUrl ? { last_image: endFrameUploadUrl } : {}),
            aspect_ratio: '9:16',
            duration: 8,
            resolution: '720p',
            seed: -1,
          }
  } else {
    if (startFrameUploadUrl) requestBody.image = startFrameUploadUrl
    if (endFrameUploadUrl) requestBody.last_image = endFrameUploadUrl
  }

  return {
    createUrl,
    requestBody,
    debugLog: {
      capability: input.capability,
      provider,
      endpointStyle,
      baseUrl: root,
      createUrl,
      model,
      hasImage: Boolean(startFrameUploadUrl),
      hasLastImage: Boolean(endFrameUploadUrl),
      referenceImageCount: orderedReferenceUploadUrls.length,
      fallbackCandidates: modelCandidates,
      localSourceFiles: {
        firstFramePath: input.firstFramePath || undefined,
        lastFramePath: input.lastFramePath || undefined,
        productReferenceImagePaths: input.productReferenceImagePaths,
        modelReferenceImagePaths: input.modelReferenceImagePaths ?? [],
      },
      uploadedUrlPreview: {
        image: startFrameUploadUrl || undefined,
        last_image: endFrameUploadUrl || undefined,
        referenceImages: orderedReferenceUploadUrls,
      },
    },
  }
}

export function buildShotImageRequestPreview(input: {
  credentials: ModelCredentials
  startPrompt: string
  negativePrompt: string
  startRefs: string[]
}) {
  const provider = String(input.credentials.imageProviderPrimary || 'openai').trim() || 'openai'
  const model =
    provider === 'kling'
      ? String(input.credentials.klingImageModel || '').trim() || 'openai/gpt-image-1/edit'
      : provider === 'grsai'
        ? String(input.credentials.grsaiImageModel || '').trim() || 'gpt-image-2'
        : provider === 'apifox_hub'
        ? String(resolveApifoxHubCredentials(input.credentials, 'image')?.imageModel || '').trim() || 'apifox-image'
          : String(input.credentials.openaiImageModel || '').trim() || 'gpt-image-2'
  const quality = (() => {
    const value = String(input.credentials.openaiImageQuality || 'high').trim().toLowerCase()
    return value === 'low' || value === 'medium' || value === 'high' ? value : 'high'
  })()
  const toJson = (prompt: string, urls: string[]) =>
    JSON.stringify(
      {
        aspectRatio: '9:16',
        prompt,
        negativePrompt: input.negativePrompt || undefined,
        quality,
        urls,
        model,
        webHook: '-1',
      },
      null,
      2,
    )
  return {
    requestProvider: provider,
    requestModel: model,
    requestJsonStart: toJson(input.startPrompt, input.startRefs.map((item) => String(item || '').trim()).filter(Boolean)),
    requestJsonEnd: '',
  }
}

export function resolveExistingLocalPath(...candidates: Array<string | undefined | null>) {
  for (const candidate of candidates) {
    const value = String(candidate || '').trim()
    if (!value) continue
    if (existsSync(value)) return value
  }
  return ''
}

export function resolveShotVideoOrderedReferencePaths(project: CloneProject, shot: ShotSpec, firstFramePath: string) {
  const resolvedFirstFramePath = resolveExistingLocalPath(
    firstFramePath,
    shot.gptFirstFramePath,
    shot.generatedFirstFramePath,
    shot.uploadedImagePath,
    shot.gptLastFramePath,
    shot.generatedLastFramePath,
    resolveStoryboardFrameSource(shot),
  )
  if (!resolvedFirstFramePath) {
    throw new Error(`分镜视频缺少可用首帧文件: ${shot.id}`)
  }
  const storyboardReferenceImagePaths = normalizePreviewReferencePaths([resolvedFirstFramePath]).slice(0, 1)
  return {
    productReferenceImagePaths: [] as string[],
    modelReferenceImagePaths: [] as string[],
    storyboardReferenceImagePaths,
    orderedReferenceImagePaths: [...storyboardReferenceImagePaths],
  }
}

export function shouldRefreshProductAnalysis(productAnalysis: any) {
  if (!productAnalysis) return true
  const normalizedCategory = String(productAnalysis?.category || '').trim().toLowerCase()
  const normalizedSummary = String(productAnalysis?.summary || '').trim().toLowerCase()
  const normalizedCoreSubject = String(productAnalysis?.coreSubject || '').trim().toLowerCase()
  const normalizedConnection = String(productAnalysis?.connectionStructure || '').trim().toLowerCase()
  const normalizedGeometry = String(productAnalysis?.geometryDetails || '').trim().toLowerCase()
  const fields = [
    productAnalysis.summary,
    productAnalysis.coreSubject,
    productAnalysis.connectionStructure,
    productAnalysis.materialDetails,
    productAnalysis.wearingPosition,
    productAnalysis.surfaceDetails,
    productAnalysis.colorDetails,
    productAnalysis.geometryDetails,
    productAnalysis.sizeScale,
    productAnalysis.rawDescription,
    ...(Array.isArray(productAnalysis.matchingRules) ? productAnalysis.matchingRules : []),
  ]
  const joined = fields.map((item) => String(item || '').trim()).filter(Boolean).join('\n')
  if (!joined) return true
  const looksGenericFallback =
    normalizedCategory === 'general' &&
    (
      normalizedSummary.includes('use the uploaded reference images as the only valid product identity source') ||
      normalizedCoreSubject.includes('preserve the exact same single product instance shown in the uploaded reference images') ||
      normalizedConnection.includes('keep all connection points') ||
      normalizedGeometry.includes('keep the exact silhouette, geometry, component count')
    )
  if (looksGenericFallback) return true
  return containsCjkText(joined)
}

export async function ensureProjectProductAnalysis(project: CloneProject, refs: string[], productType: CloneProductType, locale: CloneLocale) {
  if (project.productId) {
    const boundProduct = await getProductById(project.productId)
    const storedProductAnalysis = normalizeStoredProductAnalysis((boundProduct as any)?.productAnalysis, productType)
    if (storedProductAnalysis && !shouldRefreshProductAnalysis(storedProductAnalysis)) {
      const nextAssets = {
        ...(project.baseBlueprint?.consistencyAssets ?? {}),
        productReferenceImages: refs,
        productAnalysis: storedProductAnalysis,
        updatedAt: now(),
      }
      if (project.baseBlueprint) {
        project.baseBlueprint = { ...project.baseBlueprint, consistencyAssets: nextAssets }
      }
      if (project.blueprint) {
        project.blueprint = { ...project.blueprint, consistencyAssets: nextAssets }
      }
      if (project.boundProductSnapshot) {
        ;(project.boundProductSnapshot as any).productAnalysis = storedProductAnalysis
      }
      return project
    }
  }
  const existing = (project.baseBlueprint?.consistencyAssets as any)?.productAnalysis
  if (existing && !shouldRefreshProductAnalysis(existing)) {
    return project
  }
  if (!refs.length) return project
  let analyzed = buildFallbackProductAnalysis(productType)
  try {
    const analyzedResult = await analyzeProductStructureWithGrs({
      credentials: await cloneRepo.getCredentials(),
      productReferenceImagePaths: refs,
      productCategory: productType,
      locale,
    })
    analyzed = {
      ...analyzedResult,
      category: normalizeProductType(analyzedResult.category || productType),
    }
    if (project.productId) {
      const product = await getProductById(project.productId)
      if (product) {
        await productsRepo.upsert({
          ...product,
          productAnalysis: {
            ...analyzed,
            updatedAt: now(),
          },
        })
      }
    }
  } catch (error) {
    console.warn('[clone] product-analysis-fallback', {
      projectId: project.id,
      productType,
      refs: refs.length,
      message: String((error as any)?.message ?? error ?? ''),
    })
  }
  const nextAssets = {
    ...(project.baseBlueprint?.consistencyAssets ?? {}),
    productReferenceImages: refs,
    productAnalysis: {
      ...analyzed,
      updatedAt: now(),
    },
    updatedAt: now(),
  }
  if (project.baseBlueprint) {
    project.baseBlueprint = {
      ...project.baseBlueprint,
      consistencyAssets: nextAssets,
    }
  }
  if (project.blueprint) {
    project.blueprint = {
      ...project.blueprint,
      consistencyAssets: nextAssets,
    }
  }
  project.productReferenceImagePaths = refs
  syncProjectBlueprintLayers(project)
  return await cloneRepo.upsertProject(project)
}

export function resolveStoryboardFrameSource(shot: ShotSpec) {
  return resolveExistingLocalPath(
    (shot as any).storyboardFramePath ||
      shot.gptFirstFramePath ||
      shot.generatedFirstFramePath ||
      shot.uploadedImagePath ||
      shot.gptLastFramePath ||
      shot.generatedLastFramePath ||
      '',
  )
}
