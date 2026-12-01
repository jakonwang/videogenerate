import type { CloneProductType, ImageProviderName, ModelCredentials, ModelIdentityPack, CloneProject } from './types'
import { patchWorkflowV2, assertAutoRunIdle, resolveAutoRunModelIdentityId, clearIdentityGrid, buildIdentityGridUsagePlan, updateProjectShots } from './autoRunWorkflow'
import { syncProjectBlueprintLayers, pipelineStatusFromProject } from './projectSummary'
import { cloneRepo } from './repo'
import { randomUUID } from 'node:crypto'
import { now, normalizeProductType } from './serviceUtils'
import { rm, mkdir } from 'node:fs/promises'
import { identityLibraryDir, recoveredIdentityProjectModelDir, syncProjectSelectedIdentity, storyboardPrimaryProductRefs } from './storyboardReferences'
import { mergeImageProviderOverrides, assertImageProviderKey, imageProviderModel } from './providerHelpers'
import { buildModelLibraryPromptPreview, generateModelIdentityPackImages, defaultModelIdentityDescription, buildModelIdentityPackPromptPreview } from './gptImage'
import { buildIdentityGridProductPoints } from './productText'
import { buildShotImageRequestPreview } from './requestPreview'
import { collectProjectProductReferenceImages } from './shotRuntime'
import { analysisProductRefs, replaceProductRefsIntoShotWithTracking } from './productSnapshot'
import { basename } from 'node:path'
import { analyzeProductStructureWithGrs } from './aiScriptAnalyzer'
import { enqueueBackgroundAutoRunIfReady, humanizeModelPackError, resolveProjectIdentityGridProductType } from './service'

export const cloneIdentityMethods = {
  async prepareCloneMaterials(input: {
    cloneProjectId: string
    productType?: CloneProductType
    productPoints?: string
    productReferenceImagePaths?: string[]
    generateModelPack?: boolean
    forceRegenerateModelPack?: boolean
  }) {
    const project = await this.generateConsistencyAssets({
      ...input,
      generateModelPack: input.generateModelPack ?? true,
    })
    patchWorkflowV2(project, 'identity_grid', 'identity_grid', 'done')
    syncProjectBlueprintLayers(project)
    const pipelineStatus = pipelineStatusFromProject(project)
    return {
      project,
      workflowStep: 'identity_grid' as const,
      previewPipeline: project.previewPipeline,
      activeProviderSummary: pipelineStatus.activeProviderSummary,
      activeModelSummary: pipelineStatus.activeModelSummary,
      materialSummary: {
        generatedImageCount: Number(project.baseBlueprint?.consistencyAssets?.modelReferenceImages?.length ?? 0),
        productReferenceImageCount: Number(project.baseBlueprint?.consistencyAssets?.productReferenceImages?.length ?? 0),
        provider: project.baseBlueprint?.consistencyAssets?.provider || pipelineStatus.activeProviderSummary.image.provider,
        model: pipelineStatus.activeModelSummary.image,
      },
    }
  },

  async listModelIdentityLibrary() {
    return await cloneRepo.listModelIdentityLibrary()
  },

  async listModelTasks() {
    return await cloneRepo.listModelTasks()
  },

  async createModelTask(input?: {
    title?: string
    description?: string
    sourceProjectId?: string
    productType?: CloneProductType
  }) {
    let sourceProject = null
    const sourceProjectId = String(input?.sourceProjectId || '').trim()
    if (sourceProjectId) {
      sourceProject = await cloneRepo.getProject(sourceProjectId)
    }
    return await cloneRepo.upsertModelTask({
      id: randomUUID(),
      createdAt: now(),
      updatedAt: now(),
      title: String(input?.title || '').trim() || '模特生成任务',
      description: String(input?.description || '').trim() || undefined,
      status: 'draft',
      sourceProjectId: sourceProject?.id,
      sourceProjectTitle: sourceProject?.title,
      sourceProjectReferenceVideoName: sourceProject?.referenceVideoName,
      sourceProjectReferenceVideoPath: sourceProject?.referenceVideoPath,
      productType: input?.productType ?? 'general',
      productReferenceImagePaths: [],
      modelReferenceImagePaths: [],
      projectIdentityGridStatus: 'idle',
    })
  },

  async renameModelIdentity(input: { id: string; name: string }) {
    const item = await cloneRepo.getModelIdentity(input.id)
    if (!item) throw new Error('AI 模特不存在')
    const name = String(input.name || '').trim()
    if (!name) throw new Error('AI 模特名称不能为空')
    return await cloneRepo.upsertModelIdentity({
      ...item,
      name,
      updatedAt: now(),
    })
  },

  async deleteModelIdentity(input: { id: string }) {
    const item = await cloneRepo.getModelIdentity(input.id)
    if (!item) throw new Error('AI 模特不存在')
    await cloneRepo.deleteModelIdentity(input.id)
    await rm(identityLibraryDir(input.id), { recursive: true, force: true })
    const recoveredModelDir = recoveredIdentityProjectModelDir(input.id)
    if (recoveredModelDir) {
      await rm(recoveredModelDir, { recursive: true, force: true })
    }
    return { ok: true }
  },

  async selectProjectModelIdentity(input: { cloneProjectId: string; identityId: string; internal?: boolean }) {
    assertAutoRunIdle(input.cloneProjectId, input.internal)
    const project = await cloneRepo.getProject(input.cloneProjectId)
    if (!project) throw new Error('复刻项目不存在')
    const previousIdentityId = resolveAutoRunModelIdentityId(project)
    await syncProjectSelectedIdentity(project, input.identityId)
    if (previousIdentityId && previousIdentityId !== resolveAutoRunModelIdentityId(project)) clearIdentityGrid(project)
    const saved = await cloneRepo.upsertProject(project)
    enqueueBackgroundAutoRunIfReady(this, saved.id, 'after_select_model_identity')
    return saved
  },

  async generateModelIdentityPack(input: {
    cloneProjectId?: string
    modelTaskId?: string
    productType?: CloneProductType
    productPoints?: string
    modelProfileOptions?: import('./types').ModelProfileOptions
    productReferenceImagePaths?: string[]
    modelReferenceImagePaths?: string[]
    purpose?: 'model_library' | 'identity_grid'
    imageProviderPrimary?: ImageProviderName
    openaiApiKey?: string
    openaiImageModel?: string
    openaiImageQuality?: 'low' | 'medium' | 'high'
    klingApiKey?: string
    klingHost?: string
    klingImageModel?: string
    grsaiApiKey?: string
    grsaiHost?: string
    grsaiImageModel?: string
    imageProviderCredentials?: Partial<ModelCredentials>
  }) {
    const creds = mergeImageProviderOverrides(await cloneRepo.getCredentials(), {
      ...(input.imageProviderCredentials ?? {}),
      imageProviderPrimary: input.imageProviderPrimary ?? input.imageProviderCredentials?.imageProviderPrimary,
      openaiApiKey: input.openaiApiKey ?? input.imageProviderCredentials?.openaiApiKey,
      openaiImageModel: input.openaiImageModel ?? input.imageProviderCredentials?.openaiImageModel,
      openaiImageQuality: input.openaiImageQuality ?? input.imageProviderCredentials?.openaiImageQuality,
      klingApiKey: input.klingApiKey ?? input.imageProviderCredentials?.klingApiKey,
      klingHost: input.klingHost ?? input.imageProviderCredentials?.klingHost,
      klingImageModel: input.klingImageModel ?? input.imageProviderCredentials?.klingImageModel,
      grsaiApiKey: input.grsaiApiKey ?? input.imageProviderCredentials?.grsaiApiKey,
      grsaiHost: input.grsaiHost ?? input.imageProviderCredentials?.grsaiHost,
      grsaiImageModel: input.grsaiImageModel ?? input.imageProviderCredentials?.grsaiImageModel,
    })
    assertImageProviderKey(creds, 'generate model identity pack')

    const modelTaskId = String(input.modelTaskId || '').trim()
    if (input.purpose === 'model_library' || modelTaskId) {
      const task = modelTaskId ? await cloneRepo.getModelTask(modelTaskId) : null
      if (modelTaskId && !task) throw new Error('Model task does not exist')
      const taskProductType =
        input.productType ??
        task?.productType ??
        'general'
      const packId = randomUUID()
      const outDir = identityLibraryDir(packId)
      await mkdir(outDir, { recursive: true })
      const existingLibrary = await cloneRepo.listModelIdentityLibrary()
      const nextName = (() => {
        const used = new Set(existingLibrary.map((x) => String(x.name || '').trim()))
        let i = 1
        while (true) {
          const name = `AI Model ${String(i).padStart(3, '0')}`
          if (!used.has(name)) return name
          i += 1
        }
      })()
      const resolvedProductPoints =
        String(input.productPoints || '').trim() ||
        String(task?.productPoints || '').trim() ||
        ''
      const modelReferenceImagePaths =
        (input.modelReferenceImagePaths ?? task?.modelReferenceImagePaths ?? []).map(String).filter(Boolean)
      const preview = buildModelLibraryPromptPreview({
        productType: taskProductType,
        productPoints: resolvedProductPoints,
        modelProfileOptions: input.modelProfileOptions ?? task?.modelProfileOptions,
        productReferenceImagePaths: [],
        modelReferenceImagePaths,
      })
      if (task) {
        await cloneRepo.upsertModelTask({
          ...task,
          status: 'generating',
          productType: taskProductType,
          productPoints: resolvedProductPoints || undefined,
          modelProfileOptions: input.modelProfileOptions ?? task.modelProfileOptions,
          modelReferenceImagePaths,
          projectIdentityGridStatus: 'generating',
          projectIdentityGridPath: undefined,
          projectIdentityGridUpdatedAt: now(),
          projectIdentityGridPromptPreview: preview,
          error: undefined,
        })
      }
      try {
        const generated = await generateModelIdentityPackImages({
          credentials: creds,
          outDir,
          productType: taskProductType,
          productPoints: resolvedProductPoints,
          modelProfileOptions: input.modelProfileOptions ?? task?.modelProfileOptions,
          productReferenceImagePaths: [],
          modelReferenceImagePaths,
          promptMode: 'model_library',
          onImageGenerated: task
            ? async (filePath) => {
                const latestTask = await cloneRepo.getModelTask(task.id)
                if (!latestTask) return
                await cloneRepo.upsertModelTask({
                  ...latestTask,
                  status: 'generating',
                  projectIdentityGridStatus: 'generating',
                  projectIdentityGridPath: filePath,
                  projectIdentityGridUpdatedAt: now(),
                })
              }
            : undefined,
        })
        if (!generated.imagePaths.length) {
          throw new Error(`model identity generation failed: model=${generated.model || imageProviderModel(creds)} no images returned`)
        }
        const doneDescription = [
          'Selected model identity reused for this clone project',
          `${generated.profile.market}, ${generated.profile.gender}, ${generated.profile.ageRange}`,
          `${generated.profile.faceShape || 'oval face shape'}, ${generated.profile.hairStyle}, ${generated.profile.hairColor || 'natural dark black hair color'}`,
          `${generated.profile.skinTone}, ${generated.profile.bodyType || 'slim build'}`,
          `${generated.profile.outfitStyle}, ${generated.profile.mood}`,
          `${generated.profile.sceneStyle}`,
          `${generated.profile.languageStyle || 'Chinese-speaking social-commerce expression style'}`,
          `${generated.profile.cameraPresence || 'natural social-commerce camera presence'}, ${generated.profile.styleBias || 'conversion-focused product demo style'}`,
        ].join('. ')
        const libraryItem = await cloneRepo.upsertModelIdentity({
          id: packId,
          createdAt: now(),
          updatedAt: now(),
          status: 'done',
          name: nextName,
          productType: taskProductType,
          market: generated.profile.market,
          gender: generated.profile.gender,
          ageRange: generated.profile.ageRange,
          hairStyle: generated.profile.hairStyle,
          skinTone: generated.profile.skinTone,
          outfitStyle: generated.profile.outfitStyle,
          mood: generated.profile.mood,
          sceneStyle: generated.profile.sceneStyle,
          faceShape: generated.profile.faceShape,
          hairColor: generated.profile.hairColor,
          bodyType: generated.profile.bodyType,
          languageStyle: generated.profile.languageStyle,
          cameraPresence: generated.profile.cameraPresence,
          styleBias: generated.profile.styleBias,
          description: doneDescription || preview.description || '',
          imagePaths: generated.imagePaths,
          coverImagePath: generated.imagePaths[0],
          model: generated.model || imageProviderModel(creds),
        })
        if (task) {
          return await cloneRepo.upsertModelTask({
            ...task,
            status: 'done',
            productType: taskProductType,
            productPoints: resolvedProductPoints || undefined,
            modelProfileOptions: input.modelProfileOptions ?? task.modelProfileOptions,
            modelReferenceImagePaths,
            projectIdentityGridStatus: 'done',
            projectIdentityGridPath: generated.imagePaths[0],
            projectIdentityGridUpdatedAt: now(),
            projectIdentityGridPromptPreview: {
              ...preview,
              profile: { ...generated.profile },
              description: doneDescription,
            },
            selectedModelIdentityId: libraryItem.id,
            selectedModelIdentitySnapshot: libraryItem,
            modelIdentityPackId: libraryItem.id,
            error: undefined,
          })
        }
        return libraryItem
      } catch (e) {
        const friendlyMessage = humanizeModelPackError(e, creds)
        if (task) {
          await cloneRepo.upsertModelTask({
            ...task,
            status: 'failed',
            productType: taskProductType,
            productPoints: resolvedProductPoints || undefined,
            modelProfileOptions: input.modelProfileOptions ?? task.modelProfileOptions,
            modelReferenceImagePaths,
            projectIdentityGridStatus: 'failed',
            projectIdentityGridPath: undefined,
            projectIdentityGridUpdatedAt: now(),
            projectIdentityGridPromptPreview: preview,
            error: friendlyMessage,
          })
        }
        throw new Error(friendlyMessage)
      }
    }

    const cloneProjectId = String(input.cloneProjectId || '').trim()
    const item = await cloneRepo.getProject(cloneProjectId)
    if (!item) throw new Error('Clone project does not exist')

    const productType = resolveProjectIdentityGridProductType(item, input.productType)
    const packId = randomUUID()
    const outDir = identityLibraryDir(packId)
    await mkdir(outDir, { recursive: true })
    const existingLibrary = await cloneRepo.listModelIdentityLibrary()
    const nextName = (() => {
      const used = new Set(existingLibrary.map((x) => String(x.name || '').trim()))
      let i = 1
      while (true) {
        const name = `AI Model ${String(i).padStart(3, '0')}`
        if (!used.has(name)) return name
        i += 1
      }
    })()
    const resolvedProductPoints = String(input.productPoints || '').trim() || buildIdentityGridProductPoints(item, productType)

    const modelReferenceImagePaths = Array.from(
      new Set(
        [
          ...(item.selectedModelIdentitySnapshot?.imagePaths ?? []),
          item.selectedModelIdentitySnapshot?.coverImagePath || '',
        ]
          .map(String)
          .filter(Boolean),
      ),
    )
    const productReferenceImagePaths = (input.productReferenceImagePaths ?? []).map(String).filter(Boolean)
    const profile = defaultModelIdentityDescription(productType)
    const promptPreview = buildModelIdentityPackPromptPreview({
      productType,
      productPoints: resolvedProductPoints,
      modelProfileOptions: input.modelProfileOptions,
      productReferenceImagePaths,
      modelReferenceImagePaths,
    })
    const requestPreview = buildShotImageRequestPreview({
      credentials: creds,
      startPrompt: promptPreview.prompt || '',
      negativePrompt: '',
      startRefs: [...productReferenceImagePaths, ...modelReferenceImagePaths],
    })
    const pendingPack: ModelIdentityPack = {
      id: packId,
      createdAt: now(),
      updatedAt: now(),
      status: 'generating',
      confirmed: false,
      productType,
      ...profile,
      description: '',
      imagePaths: [],
      model: imageProviderModel(creds),
    }
    pendingPack.description = [
      'Selected model identity reused for this clone project',
      `${pendingPack.market}, ${pendingPack.gender}, ${pendingPack.ageRange}`,
      `${pendingPack.faceShape || 'oval face shape'}, ${pendingPack.hairStyle}, ${pendingPack.hairColor || 'natural dark black hair color'}`,
      `${pendingPack.skinTone}, ${pendingPack.bodyType || 'slim build'}`,
      `${pendingPack.outfitStyle}, ${pendingPack.mood}`,
      `${pendingPack.sceneStyle}`,
      `${pendingPack.languageStyle || 'Chinese-speaking social-commerce expression style'}`,
      `${pendingPack.cameraPresence || 'natural social-commerce camera presence'}, ${pendingPack.styleBias || 'conversion-focused product demo style'}`,
    ].join('. ')
    item.projectIdentityGridStatus = 'generating'
    item.projectIdentityGridPath = undefined
    item.projectIdentityGridUpdatedAt = now()
    item.projectIdentityGridPromptPreview = {
      ...promptPreview,
      gridUsagePlan: buildIdentityGridUsagePlan(productType),
      requestProvider: requestPreview.requestProvider,
      requestModel: requestPreview.requestModel,
      requestJson: requestPreview.requestJsonStart,
    }
    await cloneRepo.upsertProject(item)
    try {
      const generated = await generateModelIdentityPackImages({
        credentials: creds,
        outDir,
        productType,
        productPoints: resolvedProductPoints,
        modelProfileOptions: input.modelProfileOptions,
        productReferenceImagePaths,
        modelReferenceImagePaths,
        promptMode: 'identity_grid',
        onImageGenerated: async (filePath) => {
          const latest = await cloneRepo.getProject(cloneProjectId)
          if (!latest) return
          latest.projectIdentityGridPath = filePath
          latest.projectIdentityGridStatus = 'generating'
          latest.projectIdentityGridUpdatedAt = now()
          await cloneRepo.upsertProject(latest)
        },
      })
      const doneDescription = [
        'Selected model identity reused for this clone project',
        `${generated.profile.market}, ${generated.profile.gender}, ${generated.profile.ageRange}`,
        `${generated.profile.faceShape || 'oval face shape'}, ${generated.profile.hairStyle}, ${generated.profile.hairColor || 'natural dark black hair color'}`,
        `${generated.profile.skinTone}, ${generated.profile.bodyType || 'slim build'}`,
        `${generated.profile.outfitStyle}, ${generated.profile.mood}`,
        `${generated.profile.sceneStyle}`,
        `${generated.profile.languageStyle || 'Chinese-speaking social-commerce expression style'}`,
        `${generated.profile.cameraPresence || 'natural social-commerce camera presence'}, ${generated.profile.styleBias || 'conversion-focused product demo style'}`,
      ].join('. ')
      if (!generated.imagePaths.length) {
        throw new Error(`AI model identity pack generation failed: model=${generated.model || pendingPack.model} no images returned`)
      }
      const latest = await cloneRepo.getProject(cloneProjectId)
      if (!latest) throw new Error('Clone project does not exist')
      latest.projectIdentityGridPath = generated.imagePaths[0]
      latest.projectIdentityGridStatus = 'done'
      latest.projectIdentityGridUpdatedAt = now()
      latest.projectIdentityGridPromptPreview = {
        ...promptPreview,
        profile: { ...generated.profile },
        description: doneDescription,
        productType,
        productPoints: resolvedProductPoints,
        productReferenceImageCount: productReferenceImagePaths.length,
        productReferenceImagePaths,
        modelReferenceImageCount: modelReferenceImagePaths.length,
        modelReferenceImagePaths,
        gridUsagePlan: buildIdentityGridUsagePlan(productType),
        requestProvider: requestPreview.requestProvider,
        requestModel: requestPreview.requestModel,
        requestJson: requestPreview.requestJsonStart,
      }
      return await cloneRepo.upsertProject(latest)
    } catch (e) {
      const friendlyMessage = humanizeModelPackError(e, creds)
      const latest = await cloneRepo.getProject(cloneProjectId)
      if (!latest) throw e
      latest.projectIdentityGridPath = undefined
      latest.projectIdentityGridStatus = 'failed'
      latest.projectIdentityGridUpdatedAt = now()
      await cloneRepo.upsertProject(latest)
      throw new Error(friendlyMessage)
    }
  },

  async getModelIdentityPromptPreview(input: {
    cloneProjectId?: string
    modelTaskId?: string
    productType?: CloneProductType
    productPoints?: string
    modelProfileOptions?: import('./types').ModelProfileOptions
    productReferenceImagePaths?: string[]
    modelReferenceImagePaths?: string[]
  }) {
    const modelTaskId = String(input.modelTaskId || '').trim()
    if (modelTaskId) {
      const task = await cloneRepo.getModelTask(modelTaskId)
      if (!task) throw new Error('Model task does not exist')
      const productType = input.productType ?? task.productType ?? 'general'
      const resolvedProductPoints = String(input.productPoints || '').trim() || String(task.productPoints || '').trim()
      return buildModelLibraryPromptPreview({
        productType,
        productPoints: resolvedProductPoints,
        modelProfileOptions: input.modelProfileOptions ?? task.modelProfileOptions,
        productReferenceImagePaths: [],
        modelReferenceImagePaths: (input.modelReferenceImagePaths ?? task.modelReferenceImagePaths ?? []).map(String).filter(Boolean),
      })
    }
    const cloneProjectId = String(input.cloneProjectId || '').trim()
    const item = await cloneRepo.getProject(cloneProjectId)
    if (!item) throw new Error('复刻项目不存在')
    const productType = resolveProjectIdentityGridProductType(item, input.productType)
    const resolvedProductPoints = String(input.productPoints || '').trim() || buildIdentityGridProductPoints(item, productType)
    return buildModelLibraryPromptPreview({
      productType,
      productPoints: resolvedProductPoints,
      modelProfileOptions: input.modelProfileOptions,
      productReferenceImagePaths: [],
      modelReferenceImagePaths: (input.modelReferenceImagePaths ?? []).map(String).filter(Boolean),
    })
  },

  async getProjectIdentityGridPromptPreview(input: {
    cloneProjectId: string
    productType?: CloneProductType
    productPoints?: string
    modelProfileOptions?: import('./types').ModelProfileOptions
    productReferenceImagePaths?: string[]
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('Clone project does not exist')
    const productType = resolveProjectIdentityGridProductType(item, input.productType)
    const productReferenceImagePaths = (input.productReferenceImagePaths ?? collectProjectProductReferenceImages(item)).map(String).filter(Boolean)
    const modelReferenceImagePaths = Array.from(
      new Set(
        [
          ...(item.selectedModelIdentitySnapshot?.imagePaths ?? []),
          item.selectedModelIdentitySnapshot?.coverImagePath || '',
        ]
          .map(String)
          .filter(Boolean),
      ),
    )
    const resolvedProductPoints = String(input.productPoints || '').trim() || buildIdentityGridProductPoints(item, productType)
    const preview = buildModelIdentityPackPromptPreview({
      productType,
      productPoints: resolvedProductPoints,
      modelProfileOptions: input.modelProfileOptions,
      productReferenceImagePaths,
      modelReferenceImagePaths,
    })
    const creds = await cloneRepo.getCredentials()
    const requestPreview = buildShotImageRequestPreview({
      credentials: creds,
      startPrompt: preview.prompt || '',
      negativePrompt: '',
      startRefs: [...productReferenceImagePaths, ...modelReferenceImagePaths],
    })
    const result = {
      ...preview,
      gridUsagePlan: buildIdentityGridUsagePlan(productType),
      requestProvider: requestPreview.requestProvider,
      requestModel: requestPreview.requestModel,
      requestJson: requestPreview.requestJsonStart,
    }
    item.projectIdentityGridPromptPreview = result
    item.projectIdentityGridUpdatedAt = now()
    await cloneRepo.upsertProject(item)
    return result
  },

  async selectModelIdentityPack(input: {
    cloneProjectId: string
    packId: string
    confirmed?: boolean
  }) {
    return await this.selectProjectModelIdentity({ cloneProjectId: input.cloneProjectId, identityId: input.packId })
  },

  async generateConsistencyAssets(input: {
    cloneProjectId: string
    productType?: CloneProductType
    productPoints?: string
    productReferenceImagePaths?: string[]
    generateModelPack?: boolean
    forceRegenerateModelPack?: boolean
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    patchWorkflowV2(item, 'identity_grid', 'identity_grid', 'running')
    const requestedRefs = (input.productReferenceImagePaths ?? [])
      .map((x) => String(x || '').trim())
      .filter(Boolean)
    const refs = requestedRefs.length ? requestedRefs : analysisProductRefs(item)
    const primaryRefs = storyboardPrimaryProductRefs(item)
    if (!refs.length) throw new Error('请先上传商品图')
    if (item.blueprint?.shots?.length) {
      item.blueprint = {
        ...item.blueprint,
        shots: item.blueprint.shots.map((shot) => replaceProductRefsIntoShotWithTracking(shot, primaryRefs.length ? primaryRefs : refs, refs)),
      }
    }
    if (item.baseBlueprint?.shots?.length) {
      item.baseBlueprint = {
        ...item.baseBlueprint,
        shots: item.baseBlueprint.shots.map((shot) => replaceProductRefsIntoShotWithTracking(shot, primaryRefs.length ? primaryRefs : refs, refs)),
      }
    }
    if (item.executionBlueprint?.shots?.length) {
      item.executionBlueprint = {
        ...item.executionBlueprint,
        shots: item.executionBlueprint.shots.map((shot) => replaceProductRefsIntoShotWithTracking(shot, primaryRefs.length ? primaryRefs : refs, refs)),
      }
    }
    let snapshotProject = item
    const existingIdentityGridPath = String(item.projectIdentityGridPath || '').trim()
    const reusable = !input.forceRegenerateModelPack && Boolean(existingIdentityGridPath)
    const shouldGenerateIdentityPack = Boolean(input.generateModelPack) && !reusable
    if (shouldGenerateIdentityPack) {
      const next = await this.generateModelIdentityPack({
        cloneProjectId: input.cloneProjectId,
        productType: input.productType,
        productPoints: input.productPoints,
        productReferenceImagePaths: primaryRefs.length ? primaryRefs : refs,
      })
      snapshotProject = next as CloneProject
      if (refs.length) {
        snapshotProject = updateProjectShots(
          snapshotProject,
          (shot) => replaceProductRefsIntoShotWithTracking(shot, primaryRefs.length ? primaryRefs : refs, refs),
        )
      }
    }
    const selectedPackId = snapshotProject.selectedModelIdentityPackId || snapshotProject.selectedModelIdentityId
    const generatedGridPath = String(snapshotProject.projectIdentityGridPath || '').trim()
    if (shouldGenerateIdentityPack) {
      const generatedCount = generatedGridPath ? 1 : 0
      if (!generatedCount) {
        throw new Error('一致性素材生成未产出任何模特图，请检查图片模型配置、产品参考图和 provider/model 参数后重试')
      }
    }
    const resolvedProductType = normalizeProductType(input.productType ?? snapshotProject.baseBlueprint?.productCategory)
    const consistencyAssets = {
      modelPackId: selectedPackId,
      productImageSetIds: (primaryRefs.length ? primaryRefs : refs).map((p) => basename(p)),
      referenceImages: primaryRefs.length ? primaryRefs : refs,
      modelReferenceImages: generatedGridPath ? [generatedGridPath] : [],
      productReferenceImages: primaryRefs.length ? primaryRefs : refs,
      originalProductReferenceImages: item.originalProductReferenceImagePaths ?? [],
      sanitizedProductReferenceImages: refs,
      productImageSanitization: {
        status: (item.productImageSanitizationStatus === 'failed' ? 'failed' : 'done') as 'failed' | 'done',
        originalPaths: item.originalProductReferenceImagePaths ?? [],
        sanitizedPaths: refs,
        failedPaths: [],
        diagnostics: item.baseBlueprint?.consistencyAssets?.productImageSanitization?.diagnostics ?? [],
        error: item.productImageSanitizationError,
        updatedAt: now(),
      },
      productAnalysis: refs.length ? snapshotProject.baseBlueprint?.consistencyAssets?.productAnalysis : undefined,
      status: (shouldGenerateIdentityPack ? 'generated' : 'saved') as 'generated' | 'saved',
      provider: snapshotProject.projectIdentityGridPromptPreview?.requestModel || snapshotProject.projectIdentityGridPromptPreview?.requestProvider,
      updatedAt: now(),
    }
    snapshotProject.baseBlueprint = {
      ...(snapshotProject.baseBlueprint || item.baseBlueprint),
      consistencyAssets,
    }
    snapshotProject.productReferenceImagePaths = refs
    snapshotProject.blueprint = snapshotProject.blueprint
      ? { ...snapshotProject.blueprint, consistencyAssets }
      : snapshotProject.baseBlueprint
    snapshotProject.projectIdentityGridStatus = snapshotProject.projectIdentityGridPath ? 'done' : 'idle'
    snapshotProject.projectIdentityGridUpdatedAt = now()
    patchWorkflowV2(snapshotProject, 'identity_grid', 'identity_grid', 'done')
    console.log('[clone-debug] prepare-materials-saved', {
      cloneProjectId: snapshotProject.id,
      refs,
      savedRefs: consistencyAssets.productReferenceImages ?? [],
      shotRefs: (snapshotProject.baseBlueprint?.shots ?? []).slice(0, 3).map((shot) => ({
        id: shot.id,
        refs: shot.productReferenceImagePaths ?? [],
      })),
    })
    const savedProject = await cloneRepo.upsertProject(snapshotProject)
    if (refs.length) {
      void (async () => {
        try {
          const analyzed = await analyzeProductStructureWithGrs({
            credentials: await cloneRepo.getCredentials(),
            productReferenceImagePaths: refs,
            productCategory: resolvedProductType,
            locale: savedProject.locale,
          })
          const latest = await cloneRepo.getProject(savedProject.id)
          if (!latest?.baseBlueprint) return
          const latestConsistencyAssets = {
            ...(latest.baseBlueprint.consistencyAssets ?? {}),
            productReferenceImages: primaryRefs.length ? primaryRefs : refs,
            productAnalysis: {
              ...analyzed,
              updatedAt: now(),
            },
            updatedAt: now(),
          }
          latest.baseBlueprint = {
            ...latest.baseBlueprint,
            consistencyAssets: latestConsistencyAssets,
          }
          latest.productReferenceImagePaths = refs
          latest.blueprint = latest.blueprint
            ? { ...latest.blueprint, consistencyAssets: latestConsistencyAssets }
            : latest.baseBlueprint
          await cloneRepo.upsertProject(latest)
          console.log('[clone-debug] product-analysis-saved', {
            cloneProjectId: latest.id,
            refs,
            category: analyzed.category,
          })
        } catch (error: any) {
          const latest = await cloneRepo.getProject(savedProject.id)
          if (!latest) return
          latest.lastError = [
            String(latest.lastError || '').trim(),
            `商品结构分析失败：${String(error?.message ?? error).trim()}`,
          ]
            .filter(Boolean)
            .join('；')
          await cloneRepo.upsertProject(latest)
        }
      })()
    }
    return savedProject
  },
}
