import type { ShotSourceMode, ShotSpec, CloneReviewStatus } from './types'
import { cloneRepo } from './repo'
import { patchShot, hasProductLock } from './shotRuntime'
import { productsRepo } from '../products/repo'
import { segmentKeyByPurpose, upsertAssetToProduct } from './assetMatching'
import { projectBlueprintShots, selectedIdentityPack, replaceProjectShot } from './autoRunWorkflow'
import { syncProjectBlueprintLayers } from './projectSummary'
import { randomUUID } from 'node:crypto'
import { promptConsistencyService } from './prompt-consistency/service'
import { toPromptModelIdentity, syncProjectSelectedIdentity, ensureShotReferenceModeLock, normalizePreviewReferencePaths, resolveStoryboardProductRefs, previousShotContinuityAnchor, resolveProjectStoryboardTemplateType, resolveStoryboardSceneFitRefPlan, resolveShotPromptProductType } from './storyboardReferences'
import { resolveProductSnapshotText, syncProjectBoundProductSnapshotFromLibrary, getProjectComposeOptimizationPatch, sanitizeLegacyShotPromptText, buildEffectiveVideoCompiledPrompt } from './productSnapshot'
import { normalizeProductType } from './serviceUtils'
import { buildPromptProductDescriptionText, buildStoryboardImageNegativePrompt } from './productText'
import { buildProductDescriptionLockText, buildFrameSceneAtmosphereText, buildModelIdentityLockText, buildReferenceResponsibilityText, buildGptFramePrompt } from './gptImage'
import { basename } from 'node:path'
import { buildShotImageRequestPreview, buildShotVideoPromptPreviewText, buildShotVideoRequestPreview } from './requestPreview'
import { buildFinalShotVideoPositivePrompt, detectProductMode } from './prompt'
import { buildVideoNegativePrompt } from './providers'
import { defaultQualityNegativePrompt } from './shotPromptText'
import { productionQualityCheckShot } from './quality'
import { reorderProjectCollections, SHOT_IMAGE_PROMPT_PREVIEW_SENTINEL, SHOT_VIDEO_PROMPT_PREVIEW_SENTINEL } from './service'

export const cloneShotMethods = {
  async updateShot(input: {
    cloneProjectId: string
    shotId: string
    sourceMode?: ShotSourceMode
    uploadedAssetIds?: string[]
    aiEnabled?: boolean
    promptOverrides?: Partial<ShotSpec['prompt']>
    reviewStatus?: CloneReviewStatus
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目或蓝图不存在')
    const shots = item.blueprint.shots.map((x) =>
      x.id === input.shotId
        ? patchShot(x, {
            sourceMode: input.sourceMode,
            uploadedAssetIds: input.uploadedAssetIds,
            aiEnabled: input.aiEnabled,
            promptOverrides: input.promptOverrides,
            reviewStatus: input.reviewStatus,
          })
        : x,
    )
    item.blueprint = { ...item.blueprint, shots }
    item.baseBlueprint = item.baseBlueprint ?? item.blueprint
    item.status = shots.every((x) => x.sourceMode !== 'pending' || x.aiEnabled) ? 'materials_ready' : item.status
    return await cloneRepo.upsertProject(item)
  },

  async uploadShotAssets(input: {
    cloneProjectId: string
    shotId: string
    targetProductId: string
    filePaths: string[]
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目或蓝图不存在')
    let product = (await productsRepo.list()).find((x) => x.id === input.targetProductId)
    if (!product) throw new Error('目标商品不存在')
    const shotBlueprint = item.blueprint
    const shot = shotBlueprint.shots.find((x) => x.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    const paths = (input.filePaths ?? []).map((x) => String(x).trim()).filter(Boolean)
    if (!paths.length) throw new Error('未选择素材文件')
    const segment = segmentKeyByPurpose(shot.purpose)
    const boundIds: string[] = [...(shot.uploadedAssetIds ?? [])]
    for (const p of paths) {
      const appended = await upsertAssetToProduct({ product, segment, filePath: p })
      product = appended.product
      boundIds.push(appended.asset.id)
    }
    item.blueprint = {
      ...item.blueprint,
      shots: item.blueprint.shots.map((s) =>
        s.id === shot.id ? { ...s, sourceMode: 'uploaded', uploadedAssetIds: Array.from(new Set(boundIds)) } : s,
      ),
    }
    return await cloneRepo.upsertProject(item)
  },

  async reorderProjectShots(input: { cloneProjectId: string; shotIds: string[] }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目或蓝图不存在')
    const existingShots = projectBlueprintShots(item)
    const existingIds = new Set(existingShots.map((shot) => shot.id))
    const normalized = input.shotIds.map((shotId) => String(shotId || '').trim()).filter(Boolean)
    if (!normalized.length) throw new Error('镜头顺序不能为空')
    if (normalized.length !== existingShots.length || normalized.some((shotId) => !existingIds.has(shotId))) {
      throw new Error('镜头顺序数据不完整')
    }
    const orderMap = new Map(normalized.map((shotId, index) => [shotId, index]))
    const reorderShots = (shots: ShotSpec[]) =>
      [...shots]
        .sort((a, b) => (orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER))
        .map((shot, index) => ({ ...shot, index }))
    if (item.blueprint) item.blueprint = { ...item.blueprint, shots: reorderShots(item.blueprint.shots) }
    if (item.baseBlueprint) item.baseBlueprint = { ...item.baseBlueprint, shots: reorderShots(item.baseBlueprint.shots) }
    if (item.executionBlueprint) item.executionBlueprint = { ...item.executionBlueprint, shots: reorderShots(item.executionBlueprint.shots) }
    reorderProjectCollections(item, normalized)
    syncProjectBlueprintLayers(item)
    return await cloneRepo.upsertProject(item)
  },

  async createProjectShot(input: { cloneProjectId: string; afterShotId?: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目或蓝图不存在')
    const shots = [...projectBlueprintShots(item)]
    const insertAt = input.afterShotId
      ? Math.max(0, shots.findIndex((shot) => shot.id === input.afterShotId) + 1)
      : shots.length
    const prevShot = shots[Math.max(0, insertAt - 1)]
    const nextShot = shots[insertAt]
    const startSec = Number(prevShot?.endSec ?? prevShot?.startSec ?? 0)
    const durationSec = Math.max(2, Number(prevShot?.durationSec ?? 3))
    const newShot: ShotSpec = {
      id: randomUUID(),
      index: insertAt,
      purpose: prevShot?.purpose ?? nextShot?.purpose ?? 'solution',
      startSec,
      endSec: startSec + durationSec,
      durationSec,
      scriptText: '',
      scriptRole: prevShot?.scriptRole ?? nextShot?.scriptRole ?? 'show',
      visualDescription: '',
      actionDescription: '',
      cameraDescription: '',
      productFocus: '',
      generationPrompt: '',
      scriptConfidence: 0,
      visual: '',
      subtitleSuggestion: '',
      materialNeed: '',
      sourceMode: 'pending',
      uploadedAssetIds: [],
      aiEnabled: true,
      prompt: {
        positive: '',
        negative: '',
        cameraMotion: '',
        aspectRatio: '9:16',
      },
      reviewStatus: 'pending',
      locked: false,
      status: 'empty',
    }
    shots.splice(insertAt, 0, newShot)
    const nextShots = shots.map((shot, index) => ({ ...shot, index }))
    if (item.blueprint) item.blueprint = { ...item.blueprint, shots: nextShots }
    if (item.baseBlueprint) item.baseBlueprint = { ...item.baseBlueprint, shots: nextShots }
    if (item.executionBlueprint) item.executionBlueprint = { ...item.executionBlueprint, shots: nextShots }
    reorderProjectCollections(item, nextShots.map((shot) => shot.id))
    syncProjectBlueprintLayers(item)
    return await cloneRepo.upsertProject(item)
  },

  async removeProjectShot(input: { cloneProjectId: string; shotId: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目或蓝图不存在')
    const currentShots = projectBlueprintShots(item)
    if (currentShots.length <= 1) throw new Error('至少保留一个镜头')
    const nextShots = currentShots
      .filter((shot) => shot.id !== input.shotId)
      .map((shot, index) => ({ ...shot, index }))
    if (nextShots.length === currentShots.length) throw new Error('分镜不存在')
    if (item.blueprint) item.blueprint = { ...item.blueprint, shots: nextShots }
    if (item.baseBlueprint) item.baseBlueprint = { ...item.baseBlueprint, shots: nextShots }
    if (item.executionBlueprint) item.executionBlueprint = { ...item.executionBlueprint, shots: nextShots }
    item.storyboardFrames = (item.storyboardFrames ?? []).filter((frame) => frame.shotId !== input.shotId)
    item.shotVideoOutputs = (item.shotVideoOutputs ?? []).filter((output) => output.shotId !== input.shotId)
    reorderProjectCollections(item, nextShots.map((shot) => shot.id))
    syncProjectBlueprintLayers(item)
    return await cloneRepo.upsertProject(item)
  },

  async getShotConsistencyReport(input: { cloneProjectId: string; shotId: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目不存在')
    let shot = item.blueprint.shots.find((x) => x.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    return (
      promptConsistencyService.getShotConsistencyReport(item.id, shot.id) ||
      promptConsistencyService.previewShotConsistencyPrompt(
        item.id,
        shot,
        toPromptModelIdentity(selectedIdentityPack(item)),
        resolveProductSnapshotText(item, normalizeProductType(shot.productType)),
      )
    )
  },

  async getShotImagePromptPreview(input: {
    cloneProjectId: string
    shotId: string
    selectedModelIdentityId?: string
  }) {
    let item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目不存在')
    if (input.selectedModelIdentityId && item.selectedModelIdentityId !== input.selectedModelIdentityId) {
      await syncProjectSelectedIdentity(item, input.selectedModelIdentityId)
      item = await cloneRepo.getProject(input.cloneProjectId)
      if (!item || !item.blueprint) throw new Error('复刻项目不存在')
    }
    item = await syncProjectBoundProductSnapshotFromLibrary(item)
    const blueprint = item.blueprint
    if (!blueprint) throw new Error('复刻项目不存在')
    let shot = blueprint.shots.find((x) => x.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    const pack = selectedIdentityPack(item)
    const lockedShotState = await ensureShotReferenceModeLock(item, shot)
    item = lockedShotState.project
    shot = lockedShotState.shot
    const storyboardReferenceMode = lockedShotState.storyboardReferenceMode
    if (!String(item.projectIdentityGridPath || '').trim()) throw new Error('请先生成身份定妆图')
    if (!String(item.projectIdentityGridPath || '').trim()) throw new Error('请先生成身份定妆图')
    const productReferenceImagePaths = normalizePreviewReferencePaths(resolveStoryboardProductRefs(item, shot))
    if (!hasProductLock(shot, productReferenceImagePaths)) throw new Error('请先为绑定商品生成标准源')
    const productType = normalizeProductType(shot.productType)
    shot = item.blueprint?.shots.find((x) => x.id === input.shotId) || shot
    const compiled =
      promptConsistencyService.getShotConsistencyReport(item.id, shot.id) ||
      promptConsistencyService.previewShotConsistencyPrompt(
        item.id,
        shot,
        toPromptModelIdentity(selectedIdentityPack(item)),
        resolveProductSnapshotText(item, productType),
      )

    const productDescriptionText = buildPromptProductDescriptionText(item, productType)
    const productDescriptionBlock = buildProductDescriptionLockText(productDescriptionText)
    const primaryProductReferenceImagePath = productReferenceImagePaths[0] || ''
    const productReferenceUsageSummary = [
      primaryProductReferenceImagePath
        ? `主商品图：第 1 张 Product Canonical Source，文件 ${basename(primaryProductReferenceImagePath)}。`
        : '主商品图：缺失。',
      productReferenceImagePaths.length > 1
        ? `辅助商品图：额外使用 ${productReferenceImagePaths.length - 1} 张商品参考图补充角度、结构和材质信息。`
        : '辅助商品图：无，仅使用主商品图。',
      '文字商品描述：使用当前绑定商品的最新 Product DNA，而不是旧的项目残留描述。',
      `DNA 来源：${item.boundProductSnapshot?.name ? `绑定商品 ${item.boundProductSnapshot.name}` : '当前绑定商品'}。`,
    ].join('\n')
    const sceneAtmosphereBlock = buildFrameSceneAtmosphereText(shot)
    const modelIdentityBlock = pack ? buildModelIdentityLockText(pack) : ''
    const referenceResponsibilityBlock = buildReferenceResponsibilityText({
      mode: 'storyboard_frame',
      storyboardReferenceMode,
    })
    const identityGridPreviewPaths = normalizePreviewReferencePaths([String(item.projectIdentityGridPath || '').trim()])
    const sceneReferenceImagePaths = normalizePreviewReferencePaths(
      [String(shot.thumbnailPath || '').trim() || previousShotContinuityAnchor(item, shot)].filter(Boolean),
    )
    const previewProductReferenceImagePaths =
      storyboardReferenceMode === 'product_closeup'
        ? productReferenceImagePaths
        : sceneReferenceImagePaths
    const previewModelReferenceImagePaths =
      storyboardReferenceMode === 'product_closeup'
        ? []
        : identityGridPreviewPaths
    console.log('[clone-debug] shot-image-prompt-preview:refs', {
      projectId: item.id,
      shotId: shot.id,
      identityGridPath: identityGridPreviewPaths[0] || '',
      sceneReferencePath: sceneReferenceImagePaths[0] || '',
      missingIdentityGrid: !identityGridPreviewPaths[0],
    })
    const explicitTemplateType = resolveProjectStoryboardTemplateType(item)
    // 和实际出图（serviceStoryboard）同一套参考图顺序 + 图序说明，预览才和真实请求一致
    const sceneFitPlan = resolveStoryboardSceneFitRefPlan(item, shot, pack ?? undefined, 'start')
    const startPrompt = buildGptFramePrompt({
      shot,
      productType,
      modelPack: pack ?? undefined,
      productPoints: shot.aiPrompt || shot.materialNeed,
      productDescription: productDescriptionText,
      which: 'start',
      compiledPrompt: compiled.finalPrompt,
      explicitTemplateType,
      referenceRoles: sceneFitPlan.roles,
    })
    const continuityAnchorPath = previousShotContinuityAnchor(item, shot)
    const startRefs = sceneFitPlan.refs
    console.log('[clone-debug] shot-image-prompt-preview:start-refs', {
      projectId: item.id,
      shotId: shot.id,
      storyboardReferenceMode,
      startRefs,
    })
    const storyboardImageNegativePrompt = buildStoryboardImageNegativePrompt(compiled.finalNegativePrompt)
    const requestPreview = buildShotImageRequestPreview({
      credentials: await cloneRepo.getCredentials(),
      startPrompt,
      negativePrompt: storyboardImageNegativePrompt,
      startRefs,
    })

    return {
      shotId: shot.id,
      promptBuildSentinel: SHOT_IMAGE_PROMPT_PREVIEW_SENTINEL,
      promptCompilerVersion: compiled.compilerVersion,
      consistencyMode: compiled.strictConsistencyMode ? 'strict' : 'standard',
      productType,
      compiledPrompt: compiled.finalPrompt,
      compiledNegativePrompt: storyboardImageNegativePrompt,
      productDescriptionText,
      productDescriptionBlock,
      productReferenceUsageSummary,
      primaryProductReferenceImagePath,
      sceneAtmosphereBlock,
      modelIdentityBlock,
      referenceResponsibilityBlock,
      hasCompiledProductLock: Boolean(String(compiled.finalPrompt || '').trim()),
      hasProductDescriptionBlock: Boolean(productDescriptionBlock),
      hasDirectProductReuseLock: startPrompt.includes('PRODUCT VISUAL ANCHOR LOCK'),
      hasSceneAtmosphereBlock: Boolean(sceneAtmosphereBlock),
      hasModelIdentityBlock: Boolean(modelIdentityBlock),
      startPrompt,
      endPrompt: '',
      negativePrompt: storyboardImageNegativePrompt,
      referenceImageCount: startRefs.length,
      modelIdentityPackId: pack?.id || '',
      productReferenceImagePaths: previewProductReferenceImagePaths,
      productReferenceImageCount: previewProductReferenceImagePaths.length,
      modelReferenceImagePaths: previewModelReferenceImagePaths,
      modelReferenceImageCount: previewModelReferenceImagePaths.length,
      sceneReferenceImagePath: sceneReferenceImagePaths[0] || '',
      identityGridReferenceImagePath: previewModelReferenceImagePaths[0] || '',
      storyboardSubjectType: shot.storyboardSubjectType,
      storyboardReferenceMode,
      storyboardReferenceConfidence: shot.storyboardReferenceConfidence,
      storyboardReferenceReason: shot.storyboardReferenceReason || [],
      referenceModeLocked: lockedShotState.referenceModeLocked,
      referenceModeLockReason: lockedShotState.referenceModeLockReason || '',
      requestProvider: requestPreview.requestProvider,
      requestModel: requestPreview.requestModel,
      requestJsonStart: requestPreview.requestJsonStart,
      requestJsonEnd: '',
      boundProductSnapshot: item.boundProductSnapshot || item.baseBlueprint?.consistencyAssets?.boundProductSnapshot || item.blueprint?.consistencyAssets?.boundProductSnapshot,
    }
  },

  async getShotVideoPromptPreview(input: { cloneProjectId: string; shotId: string }) {
    let item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目不存在')
    item = await syncProjectBoundProductSnapshotFromLibrary(item)
    const blueprint = item.blueprint
    if (!blueprint) throw new Error('复刻项目不存在')
    const shot = blueprint.shots.find((x) => x.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    const productReferenceImagePaths = normalizePreviewReferencePaths(resolveStoryboardProductRefs(item, shot))
    if (!hasProductLock(shot, productReferenceImagePaths)) {
      throw new Error('请先为绑定商品生成标准源')
    }
    const productType = resolveShotPromptProductType(item, shot)
    const productAnalysisText = buildPromptProductDescriptionText(item, productType)
    const primaryProductReferenceImagePath = productReferenceImagePaths[0] || ''
    const productReferenceUsageSummary = [
      primaryProductReferenceImagePath
        ? `主商品图：第 1 张 Product Canonical Source，文件 ${basename(primaryProductReferenceImagePath)}。`
        : '主商品图：缺失。',
      productReferenceImagePaths.length > 1
        ? `辅助商品图：额外使用 ${productReferenceImagePaths.length - 1} 张商品参考图补充结构和角度一致性。`
        : '辅助商品图：无，仅使用主商品图。',
      '文字商品描述：沿用当前绑定商品的最新 Product DNA，并同步给分镜视频 prompt。',
      `DNA 来源：${item.boundProductSnapshot?.name ? `绑定商品 ${item.boundProductSnapshot.name}` : '当前绑定商品'}。`,
    ].join('\n')
    const pack = selectedIdentityPack(item)
    const modelReferenceImagePaths = normalizePreviewReferencePaths([String(item.projectIdentityGridPath || '').trim()])
    console.log('[clone-debug] shot-video-prompt-preview:refs', {
      projectId: item.id,
      shotId: shot.id,
      shotProductType: String(shot.productType || '').trim(),
      resolvedProductType: productType,
      productCanonicalSourcePath: productReferenceImagePaths[0] || '',
      primaryModelReferenceImagePath: modelReferenceImagePaths[0] || '',
      missingCanonicalSource: !productReferenceImagePaths[0],
    })
    const { compiled, effectiveShot, prompt, scriptSpliceText } = await buildShotVideoPromptPreviewText({
      project: item,
      shot,
      productType,
      productAnalysisText,
    })
    const explicitTemplateType = resolveProjectStoryboardTemplateType(item)
    const startFramePrompt = buildGptFramePrompt({
      shot: effectiveShot,
      productType,
      modelPack: pack ?? undefined,
      productPoints: effectiveShot.aiPrompt || effectiveShot.materialNeed,
      productDescription: productAnalysisText,
      which: 'start',
      compiledPrompt: compiled.finalPrompt,
      explicitTemplateType,
    })
    const endFramePrompt = buildGptFramePrompt({
      shot: effectiveShot,
      productType,
      modelPack: pack ?? undefined,
      productPoints: effectiveShot.aiPrompt || effectiveShot.materialNeed,
      productDescription: productAnalysisText,
      which: 'end',
      compiledPrompt: compiled.finalPrompt,
      explicitTemplateType,
    })
    const finalPositivePrompt = buildFinalShotVideoPositivePrompt({
      shot: { ...effectiveShot, productType },
      productIdentityText: String(effectiveShot.productIdentityText || effectiveShot.materialNeed || '').trim(),
      productMode: detectProductMode(String(productType || effectiveShot.productType || '').trim()),
      composeOptimizationPatch: getProjectComposeOptimizationPatch(item),
    })
    const finalNegativePrompt = buildVideoNegativePrompt(effectiveShot, compiled.finalNegativePrompt || defaultQualityNegativePrompt())
    const firstFramePath = String(
      shot.gptFrameConfirmed && shot.gptFirstFramePath
        ? shot.gptFirstFramePath
        : shot.generatedFirstFramePath || shot.gptFirstFramePath || shot.uploadedImagePath || '',
    ).trim()
    const lastFramePath = String(
      shot.gptFrameConfirmed && shot.gptLastFramePath
        ? shot.gptLastFramePath
        : shot.generatedLastFramePath || shot.gptLastFramePath || '',
    ).trim()
    const requestCapability = lastFramePath ? 'video_start_end_to_video' : 'video_image_to_video'
    const requestCredentials = await cloneRepo.getCredentials()
    const requestPreview = buildShotVideoRequestPreview({
      credentials: requestCredentials,
      capability: requestCapability,
      positivePrompt: finalPositivePrompt,
      negativePrompt: finalNegativePrompt,
      firstFramePath,
      lastFramePath,
      productReferenceImagePaths,
      modelReferenceImagePaths,
    })
    const requestQuality = (() => {
      const value = String(requestCredentials.openaiImageQuality || 'high').trim().toLowerCase()
      return value === 'low' || value === 'medium' || value === 'high' ? value : 'high'
    })()
    return {
      shotId: shot.id,
      promptBuildSentinel: SHOT_VIDEO_PROMPT_PREVIEW_SENTINEL,
      promptCompilerVersion: compiled.compilerVersion,
      consistencyMode: compiled.strictConsistencyMode ? 'strict' : 'standard',
      productType,
      productMode: detectProductMode(productType),
      productDescriptionText: productAnalysisText,
      productDescriptionBlock: buildProductDescriptionLockText(productAnalysisText),
      storyboardProductDescriptionBlock: buildProductDescriptionLockText(productAnalysisText),
      productReferenceUsageSummary,
      primaryProductReferenceImagePath,
      hasCompiledProductLock: Boolean(String(compiled.finalPrompt || '').trim()),
      hasProductDescriptionBlock: Boolean(String(productAnalysisText || '').trim()),
      hasScriptText: Boolean(String(shot.scriptText || '').trim()),
      hasGenerationPrompt: Boolean(String(shot.generationPrompt || '').trim()),
      scriptText: String(shot.scriptText || '').trim(),
      generationPrompt: sanitizeLegacyShotPromptText(String(shot.generationPrompt || '').trim(), productType),
      visualDescription: sanitizeLegacyShotPromptText(String(shot.visualDescription || '').trim(), productType),
      actionDescription: String(shot.actionDescription || '').trim(),
      cameraDescription: String(shot.cameraDescription || '').trim(),
      compiledPrompt: sanitizeLegacyShotPromptText(prompt, productType),
      startFramePrompt,
      endFramePrompt,
      compiledNegativePrompt: compiled.finalNegativePrompt,
      positivePrompt: finalPositivePrompt,
      negativePrompt: finalNegativePrompt,
      productReferenceImagePaths,
      productReferenceImageCount: productReferenceImagePaths.length,
      modelReferenceImagePaths,
      modelReferenceImageCount: modelReferenceImagePaths.length,
      scriptSpliceText,
      requestPayloadPreview: JSON.stringify(requestPreview.requestBody, null, 2),
      requestDebugLogPreview: JSON.stringify(requestPreview.debugLog, null, 2),
      requestProvider: requestPreview.debugLog.provider,
      requestModel: requestPreview.debugLog.model,
      requestCapability,
      requestEndpointStyle: requestPreview.debugLog.endpointStyle,
      requestCreateUrl: requestPreview.createUrl,
      localFirstFramePath: firstFramePath || undefined,
      localLastFramePath: lastFramePath || undefined,
      requestJson: JSON.stringify(
        {
          aspectRatio: '9:16',
          prompt: finalPositivePrompt,
          negativePrompt: finalNegativePrompt || undefined,
          quality: requestQuality,
          urls: [firstFramePath].filter(Boolean),
          model: requestPreview.debugLog.model || undefined,
          webHook: '-1',
        },
        null,
        2,
      ),
    }
  },

  async recompileShotConsistency(input: { cloneProjectId: string; shotId: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目不存在')
    const shot = item.blueprint.shots.find((x) => x.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    const compiled = promptConsistencyService.compileAndPersist({
      projectId: item.id,
      shot,
      projectShotCount: item.blueprint.shots.length,
      productReferenceImagePaths: shot.productReferenceImagePaths,
      productDescription: buildPromptProductDescriptionText(item, normalizeProductType(shot.productType)),
      modelIdentity: toPromptModelIdentity(selectedIdentityPack(item)),
    })
    const effectiveVideoPrompt = buildEffectiveVideoCompiledPrompt({
      shot,
      project: item,
      productType: normalizeProductType(shot.productType),
    })
    replaceProjectShot(item, shot.id, {
      compiledPrompt: sanitizeLegacyShotPromptText(effectiveVideoPrompt, normalizeProductType(shot.productType)),
      compiledNegativePrompt: compiled.finalNegativePrompt,
      promptCompilerVersion: compiled.compilerVersion,
      consistencyMode: compiled.strictConsistencyMode ? 'strict' : 'standard',
    })
    await cloneRepo.upsertProject(item)
    return compiled
  },

  async listShotConsistencyAnchors(input: { cloneProjectId: string; shotId: string }) {
    return promptConsistencyService.listShotConsistencyAnchors(input.cloneProjectId, input.shotId)
  },

  async listShotConsistencyPatches(input: { cloneProjectId: string; shotId: string }) {
    return promptConsistencyService.listShotConsistencyPatches(input.cloneProjectId, input.shotId)
  },

  async qualityCheckCurrentShot(input: { cloneProjectId: string; shotId: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目或蓝图不存在')
    const shot = item.blueprint.shots.find((x) => x.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    const filePath = shot.uploadedAssetPath || shot.generatedClipPath
    if (!filePath) throw new Error('当前分镜没有可质检的视频')
    const q = await productionQualityCheckShot({
      shot,
      filePath,
      targetDurationSec: shot.durationSec,
    })
    item.blueprint = {
      ...item.blueprint,
      shots: item.blueprint.shots.map((s) =>
        s.id === shot.id
          ? {
              ...s,
              qualityStatus: q.qualityStatus,
              qualityScore: q.qualityScore,
              qualityReasons: q.qualityReasons,
              generatedClipDurationSec: q.generatedClipDurationSec,
              generatedClipWidth: q.generatedClipWidth,
              generatedClipHeight: q.generatedClipHeight,
              freezeRatio: q.freezeRatio,
              blackFrameRatio: q.blackFrameRatio,
              productVisibilityScore: q.productVisibilityScore,
              isMock: q.isMock,
              canEnterRender: q.canEnterRender,
              retrySuggestion: q.retrySuggestion,
              status: q.qualityStatus === 'failed' ? 'failed' : s.status,
              error: q.qualityStatus === 'failed' ? q.qualityReasons.join('；') : '',
            }
          : s,
      ),
    }
    return await cloneRepo.upsertProject(item)
  },
}
