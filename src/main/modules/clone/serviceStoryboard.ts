import { cloneRepo } from './repo'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { mkdir, copyFile } from 'node:fs/promises'
import { hasProductLock, assertShotEligibleForAi, patchShotRuntimeState, assertShotHasScriptPrompt, patchShotKeyframe } from './shotRuntime'
import { buildPromptProductDescriptionText, buildStoryboardImageNegativePrompt } from './productText'
import { normalizeProductType, now, normalizeQualityMode } from './serviceUtils'
import { hasCloudVideoKey, videoProviderLabel, videoProviderChain, mergeImageProviderOverrides, assertImageProviderKey, imageProviderModel, generatedImageProvider } from './providerHelpers'
import { generateShotKeyframesByProviderChain, regenerateOneShotKeyframeByProviderChain } from './providers'
import { buildStructuredShotPrompt, defaultQualityNegativePrompt } from './shotPromptText'
import { gptFrameKey, gptFramesInFlight, replaceProjectShot, selectedIdentityPack, rebuildProjectStoryboardFrames } from './autoRunWorkflow'
import { syncProjectSelectedIdentity, ensureShotReferenceModeLock, resolveStoryboardReferenceDecisionForProject, resolveStoryboardProductRefs, toPromptModelIdentity, resolveProjectStoryboardTemplateType, previousShotContinuityAnchor, resolveStoryboardSceneFitRefs } from './storyboardReferences'
import { ensureProjectProductAnalysis } from './requestPreview'
import { promptConsistencyService } from './prompt-consistency/service'
import { buildGptFramePrompt, generateGptShotFrameImage } from './gptImage'
import { computePromptHash, computeImagePromptHash, getCachedFrameResult, setCachedFrameResult, setCachedPromptResult } from './cache'
import { buildCloneNegativePrompt } from './prompt'
import { randomUUID } from 'node:crypto'
import type { AiProviderName, ShotSpec } from './types'
import { AUTO_CLONE_IMAGE_RETRY_LIMIT, clearShotStoryboardArtifacts } from './service'
import type { GenerateGptShotFramesInput } from './service'

export const cloneStoryboardMethods = {
  async generateShotFrames(input: {
    cloneProjectId: string
    shotId: string
    productReferenceImagePaths?: string[]
  }) {
    console.log('[clone-debug] generate-shot-frames:requested', {
      projectId: input.cloneProjectId,
      shotId: input.shotId,
      productReferenceImageCount: input.productReferenceImagePaths?.length ?? 0,
    })
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('澶嶅埢椤圭洰鎴栬摑鍥句笉瀛樺湪')
    let shot = item.blueprint.shots.find((x) => x.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    const shotDir = join(getAppPaths().dataDir, 'viral-clone', item.id, 'shots', shot.id)
    await mkdir(shotDir, { recursive: true })
    const first = join(shotDir, 'first_frame.png')
    const last = join(shotDir, 'last_frame.png')
    const refs = input.productReferenceImagePaths?.length
      ? input.productReferenceImagePaths
      : shot.productReferenceImagePaths ?? []
    const productMainImage = refs[0]
    const productDetailImages: string[] = []
    const productUsageImages: string[] = []
    const styleReferenceImages: string[] = []
    const mergedRefs = [productMainImage].filter(Boolean).map(String)
    console.log('[clone-debug] generate-shot-frames:prepared', {
      projectId: item.id,
      shotId: shot.id,
      productMainImage,
      mergedReferenceImageCount: mergedRefs.length,
    })
    if (!hasProductLock(shot, mergedRefs)) throw new Error('请先上传产品参考图或填写产品锁定信息')
    const productAnalysisText = buildPromptProductDescriptionText(item, normalizeProductType(item.baseBlueprint?.productCategory || shot.productType || 'general'))
    const creds = await cloneRepo.getCredentials()
    console.log('[clone-debug] generate-shot-frames:provider-check', {
      projectId: item.id,
      shotId: shot.id,
      videoProviderPrimary: creds.videoProviderPrimary,
      videoModelPrimary: creds.videoModelPrimary,
      hasCloudVideoKey: hasCloudVideoKey(creds),
    })
    if (!hasCloudVideoKey(creds)) throw new Error(`未配置 ${videoProviderLabel(creds)} API Key，正式生成不能使用本地 mock 或图片拼接`)
    let generatedProvider = ''
    let generatedModel = ''
    let generatedTaskId = ''
    try {
      const frames = await generateShotKeyframesByProviderChain({
        shot: {
          ...shot,
          productReferenceImagePaths: mergedRefs,
          productMainImage,
          productDetailImages,
          productUsageImages,
          styleReferenceImages,
          aiPrompt: buildStructuredShotPrompt({ shot, productType: shot.productType, productPoints: shot.aiPrompt, productAnalysisText }),
          negativePrompt: shot.negativePrompt || defaultQualityNegativePrompt(),
        },
        outDir: shotDir,
        referenceVideoPath: item.referenceVideoPath,
        credentials: creds,
        chain: videoProviderChain(creds) as any,
      })
      console.log('[clone-debug] generate-shot-frames:provider-generated', {
        projectId: item.id,
        shotId: shot.id,
        provider: frames.startFrame.provider,
        model: frames.startFrame.model,
        taskId: frames.startFrame.taskId,
        startFramePath: frames.startFrame.filePath,
        endFramePath: frames.endFrame.filePath,
      })
      generatedProvider = frames.startFrame.provider
      generatedModel = frames.startFrame.model
      generatedTaskId = frames.startFrame.taskId
      await mkdir(shotDir, { recursive: true })
      if (first !== frames.startFrame.filePath) await copyFile(frames.startFrame.filePath, first)
      if (last !== frames.endFrame.filePath) await copyFile(frames.endFrame.filePath, last)
    } catch (e: any) {
      console.log('[clone-debug] generate-shot-frames:failed', {
        projectId: item.id,
        shotId: shot.id,
        message: String(e?.message ?? e ?? ''),
      })
      throw new Error(`${videoProviderLabel(creds)} 首尾帧生成失败: ` + String(e?.message ?? e))
    }
    item.blueprint = {
      ...item.blueprint,
      shots: item.blueprint.shots.map((s) =>
        s.id === shot.id
          ? {
              ...s,
              generatedFirstFramePath: first,
              generatedLastFramePath: last,
              productReferenceImagePaths: mergedRefs,
              productMainImage,
              productDetailImages,
              productUsageImages,
              styleReferenceImages,
              generatedSource: 'cloud',
              generatedProvider,
              generatedModel,
              generatedTaskId,
              qualityStatus: 'unchecked',
              qualityReasons: [],
              status: 'ready',
            }
          : s,
      ),
    }
    return await cloneRepo.upsertProject(item)
  },

  async generateGptShotFrames(input: GenerateGptShotFramesInput) {
    const frameKey = gptFrameKey(input.cloneProjectId, input.shotId)
    if (gptFramesInFlight.has(frameKey)) throw new Error('这个分镜正在出图，请等它完成')
    gptFramesInFlight.add(frameKey)
    try {
      return await this.generateGptShotFramesWithRetry(input)
    } finally {
      gptFramesInFlight.delete(frameKey)
    }
  },

  async generateGptShotFramesWithRetry(input: GenerateGptShotFramesInput) {
    let lastError: unknown = null
    for (let attempt = 0; attempt <= AUTO_CLONE_IMAGE_RETRY_LIMIT; attempt += 1) {
      try {
        const result = await this.generateGptShotFramesInternal(input)
        if (attempt > 0) {
          const latest = await cloneRepo.getProject(input.cloneProjectId)
          if (latest?.blueprint) {
            replaceProjectShot(latest, input.shotId, {
              retryCount: attempt,
              error: '',
              gptFrameError: '',
            })
            return await cloneRepo.upsertProject(latest)
          }
        }
        return result
      } catch (error: any) {
        lastError = error
        const latest = await cloneRepo.getProject(input.cloneProjectId)
        if (latest?.blueprint) {
          const message = String(error?.message ?? error ?? '')
          replaceProjectShot(latest, input.shotId, {
            retryCount: attempt + 1,
            gptFrameStatus: 'failed',
            gptFrameError: message,
            error: message,
            status: 'failed',
            gptFrameConfirmed: false,
          })
          if (Array.isArray(latest.storyboardFrames)) {
            latest.storyboardFrames = latest.storyboardFrames.map((frame) =>
              frame.shotId === input.shotId
                ? {
                    ...frame,
                    status: 'failed',
                    error: message,
                    updatedAt: now(),
                  }
                : frame,
            )
          }
          await cloneRepo.upsertProject(latest)
        }
        if (attempt >= AUTO_CLONE_IMAGE_RETRY_LIMIT) break
      }
    }
    throw lastError
  },

  async generateGptShotFramesInternal(input: GenerateGptShotFramesInput) {
    let item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目或蓝图不存在')
    if (input.forceRegenerate) {
      await clearShotStoryboardArtifacts(input.cloneProjectId, input.shotId)
      item.blueprint = {
        ...item.blueprint,
        shots: item.blueprint.shots.map((s) =>
          s.id === input.shotId
            ? {
                ...s,
                gptFirstFramePath: undefined,
                gptLastFramePath: undefined,
                generatedFirstFramePath: undefined,
                generatedLastFramePath: undefined,
                generatedTaskId: undefined,
                imagePromptHash: undefined,
                status: 'generating',
                error: '',
                gptFrameStatus: 'generating',
                gptFrameError: '',
                gptFrameConfirmed: false,
              }
            : s,
        ),
      }
      if (Array.isArray(item.storyboardFrames)) {
        item.storyboardFrames = item.storyboardFrames.map((frame) =>
          frame.shotId === input.shotId
            ? {
                ...frame,
                imagePath: undefined,
                status: 'generating',
                error: undefined,
                updatedAt: now(),
              }
            : frame,
        )
      }
      item = await cloneRepo.upsertProject(item)
      const refreshedProject = await cloneRepo.getProject(input.cloneProjectId)
      if (!refreshedProject || !refreshedProject.blueprint) throw new Error('澶嶅埢椤圭洰鎴栬摑鍥句笉瀛樺湪')
      item = refreshedProject
    }
    if (input.selectedModelIdentityId && item.selectedModelIdentityId !== input.selectedModelIdentityId) {
      await syncProjectSelectedIdentity(item, input.selectedModelIdentityId)
      item = await cloneRepo.getProject(input.cloneProjectId)
      if (!item || !item.blueprint) throw new Error('复刻项目或蓝图不存在')
    }
    const verifiedBlueprint = item.blueprint!
    let shot = verifiedBlueprint.shots.find((x) => x.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    assertShotEligibleForAi(shot)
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
    assertImageProviderKey(creds, '生成 AI 首尾帧')
    const pack = selectedIdentityPack(item)
    const lockedShotState = await ensureShotReferenceModeLock(item, shot)
    item = lockedShotState.project
    shot = lockedShotState.shot
    const storyboardReferenceMode = lockedShotState.storyboardReferenceMode
    const referenceDecision = resolveStoryboardReferenceDecisionForProject(item, shot)
    if (storyboardReferenceMode === 'product_closeup' && !String(item.projectIdentityGridPath || '').trim()) {
      item.projectIdentityGridPath = String(resolveStoryboardProductRefs(item, shot)[0] || '').trim()
    }
    if (!String(item.projectIdentityGridPath || '').trim()) throw new Error('请先生成身份定妆图')
    const refs = resolveStoryboardProductRefs(item, shot)
    if (!hasProductLock(shot, refs)) throw new Error('请先为绑定商品生成标准源')

    await patchShotRuntimeState({
      project: item,
      shotId: shot.id,
      patch: { gptFrameStatus: 'generating', gptFrameError: '', gptFrameConfirmed: false, status: 'generating', error: '' },
    })

    let latest = await cloneRepo.getProject(input.cloneProjectId)
    if (!latest || !latest.blueprint) throw new Error('复刻项目或蓝图不存在')
    const latestShot = latest.blueprint.shots.find((x) => x.id === input.shotId) ?? shot
    const productType = normalizeProductType(latestShot.productType)
    latest = await ensureProjectProductAnalysis(latest, refs, productType, latest.locale)
    if (!latest.blueprint) throw new Error('复刻项目或蓝图不存在')
    const refreshedShot = latest.blueprint.shots.find((x) => x.id === input.shotId) ?? latestShot
    const outDir = join(getAppPaths().dataDir, 'viral-clone', latest.id, 'shots', refreshedShot.id, 'gpt-frames')
    await mkdir(outDir, { recursive: true })
    const which = input.which === 'end' ? 'end' : 'start'
    const compiled = promptConsistencyService.compileAndPersist({
      projectId: latest.id,
      shot: refreshedShot,
      projectShotCount: latest.blueprint.shots.length,
      productReferenceImagePaths: refs,
      modelIdentity: toPromptModelIdentity(pack),
    })
    const productIdentityText = buildPromptProductDescriptionText(latest, productType)
    const explicitTemplateType = resolveProjectStoryboardTemplateType(latest)
    const startPrompt = buildGptFramePrompt({
      shot: refreshedShot,
      productType,
      modelPack: pack ?? undefined,
      productPoints: refreshedShot.aiPrompt || refreshedShot.materialNeed,
      productDescription: productIdentityText,
      which: 'start',
      explicitTemplateType,
      compiledPrompt: compiled.finalPrompt,
    })
    const promptHash = computePromptHash({
      shot: refreshedShot,
      productRefs: refs,
      productDescription: [productIdentityText, latestShot.materialNeed].filter(Boolean).join('\n'),
      model: imageProviderModel(creds),
      qualityMode: normalizeQualityMode(latestShot.qualityMode),
    })
    const continuityAnchorPath = previousShotContinuityAnchor(latest, refreshedShot)
    const storyboardImageNegativePrompt = buildStoryboardImageNegativePrompt(compiled.finalNegativePrompt)
    const generationRefs =
      storyboardReferenceMode === 'product_closeup'
        ? [...refs, continuityAnchorPath].filter(Boolean)
        : [...(pack?.imagePaths.slice(0, 1) ?? []), ...refs, continuityAnchorPath].filter(Boolean)
    const imagePromptHash = computeImagePromptHash({
      promptHash,
      which,
      refs: generationRefs,
      model: imageProviderModel(creds),
      positivePrompt: startPrompt,
      negativePrompt: storyboardImageNegativePrompt,
    })
    const cachedFrame = input.forceRegenerate ? null : getCachedFrameResult(latest, imagePromptHash)
    let firstPath = refreshedShot.gptFirstFramePath
    let lastPath = ''
    try {
      if (cachedFrame?.imagePaths?.length) {
        firstPath = cachedFrame.imagePaths[0] || firstPath
      } else {
      if (which === 'start') {
        const startRefs = resolveStoryboardSceneFitRefs(latest, refreshedShot, pack ?? undefined, 'start')
        firstPath = await generateGptShotFrameImage({
          credentials: creds,
          outDir,
          filePrefix: `gpt_first_${refreshedShot.index + 1}`,
          prompt: startPrompt,
          negativePrompt: storyboardImageNegativePrompt,
          imagePaths: startRefs,
        })
      }
        setCachedFrameResult(latest, {
          hash: imagePromptHash,
          shotId: refreshedShot.id,
          imagePaths: [firstPath].filter(Boolean) as string[],
          provider: generatedImageProvider(creds),
          model: imageProviderModel(creds),
          createdAt: now(),
          sourceProductRefs: refs,
          promptHash,
        })
      }
      setCachedPromptResult(latest, {
        hash: promptHash,
        shotId: refreshedShot.id,
        positivePrompt: startPrompt,
        negativePrompt: storyboardImageNegativePrompt || buildCloneNegativePrompt(productType, refreshedShot.shotType),
        model: imageProviderModel(creds),
        qualityMode: normalizeQualityMode(latestShot.qualityMode),
        createdAt: now(),
      })
      const latestProjectForSave = await cloneRepo.getProject(input.cloneProjectId)
      if (!latestProjectForSave?.blueprint) throw new Error('澶嶅埢椤圭洰鎴栬摑鍥句笉瀛樺湪')
      latestProjectForSave.promptCache = latest.promptCache
      replaceProjectShot(latestProjectForSave, latestShot.id, {
        gptFirstFramePath: firstPath,
        gptLastFramePath: undefined,
        gptFrameStatus: 'done',
        gptFrameError: '',
        gptFrameSource: 'gpt_image',
        gptFrameModel: imageProviderModel(creds),
        gptFrameConfirmed: false,
        productReferenceImagePaths: refs,
        productType,
        generatedFirstFramePath: firstPath,
        generatedLastFramePath: undefined,
        generatedSource: 'cloud',
        generatedProvider: generatedImageProvider(creds),
        generatedModel: imageProviderModel(creds),
        generatedTaskId: `gpt_frame_${randomUUID()}`,
        promptHash,
        imagePromptHash,
        compiledPrompt: compiled.finalPrompt,
        compiledNegativePrompt: storyboardImageNegativePrompt,
        promptCompilerVersion: compiled.compilerVersion,
        consistencyMode: compiled.strictConsistencyMode ? 'strict' : 'standard',
        qualityStatus: 'unchecked',
        qualityReasons: [],
        status: 'ready',
        error: '',
      })
      rebuildProjectStoryboardFrames(latestProjectForSave)
      return await cloneRepo.upsertProject(latestProjectForSave)
    } catch (e: any) {
      const failed = await cloneRepo.getProject(input.cloneProjectId)
      if (failed?.blueprint) {
        failed.blueprint = {
          ...failed.blueprint,
          shots: failed.blueprint.shots.map((s) =>
            s.id === latestShot.id
              ? {
                  ...s,
                  gptFirstFramePath: undefined,
                  gptLastFramePath: undefined,
                  generatedFirstFramePath: undefined,
                  generatedLastFramePath: undefined,
                  generatedTaskId: undefined,
                  gptFrameStatus: 'failed',
                  gptFrameError: String(e?.message ?? e),
                  gptFrameConfirmed: false,
                  status: 'failed',
                  error: String(e?.message ?? e),
                }
              : s,
          ),
        }
        if (Array.isArray(failed.storyboardFrames)) {
          failed.storyboardFrames = failed.storyboardFrames.map((frame) =>
            frame.shotId === latestShot.id
              ? {
                  ...frame,
                  imagePath: undefined,
                  status: 'failed',
                  error: String(e?.message ?? e),
                  updatedAt: now(),
                }
              : frame,
          )
        }
        await cloneRepo.upsertProject(failed)
      }
      throw e
    }
  },

  async confirmGptShotFrames(input: {
    cloneProjectId: string
    shotId: string
    confirmed?: boolean
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目或蓝图不存在')
    const shot = item.blueprint.shots.find((x) => x.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    if (input.confirmed !== false && (!shot.gptFirstFramePath || !shot.gptLastFramePath)) {
      throw new Error('请先生成 GPT 首帧和尾帧')
    }
    item.blueprint = {
      ...item.blueprint,
      shots: item.blueprint.shots.map((s) =>
        s.id === shot.id
          ? {
              ...s,
              gptFrameConfirmed: input.confirmed !== false,
              generatedFirstFramePath: input.confirmed === false ? s.generatedFirstFramePath : s.gptFirstFramePath,
              generatedLastFramePath: input.confirmed === false ? s.generatedLastFramePath : s.gptLastFramePath,
              generatedProvider:
                input.confirmed === false
                  ? s.generatedProvider
                  : s.generatedProvider === 'grsai-image'
                    ? 'grsai-image'
                    : s.generatedProvider === 'kling-image'
                      ? 'kling-image'
                      : 'openai-gpt-image',
              generatedModel: input.confirmed === false ? s.generatedModel : s.gptFrameModel || 'gpt-image-2',
              generatedSource: input.confirmed === false ? s.generatedSource : 'cloud',
              qualityStatus: 'unchecked',
              qualityReasons: [],
              status: 'ready',
              error: '',
            }
          : s,
      ),
    }
    return await cloneRepo.upsertProject(item)
  },

  async generateShotKeyframes(input: {
    cloneProjectId: string
    shotIds: string[]
    targetProductId?: string
    providerPolicy?: { chain?: AiProviderName[] }
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('澶嶅埢椤圭洰鎴栬摑鍥句笉瀛樺湪')
    const creds = await cloneRepo.getCredentials()
    const outDir = join(getAppPaths().tmpDir, 'clone-keyframes', item.id)
    await mkdir(outDir, { recursive: true })
    const chain = videoProviderChain(creds) as any
    const targetIds = new Set((input.shotIds ?? []).map((x) => String(x)))
    for (const shot of item.blueprint.shots) {
      if (!targetIds.has(shot.id)) continue
      assertShotEligibleForAi(shot)
      assertShotHasScriptPrompt(shot)
      if (!hasProductLock(shot, shot.productReferenceImagePaths)) throw new Error('分镜 #' + (shot.index + 1) + ' 缺少产品参考图或产品锁定信息')
      const taskId = randomUUID()
      item.aiTasks.unshift({
        id: taskId,
        projectId: item.id,
        shotId: shot.id,
        taskType: 'keyframe_start',
        provider: chain[0] ?? 'seedance',
        status: 'running',
        createdAt: now(),
        updatedAt: now(),
      })
      await cloneRepo.upsertProject(item)
      try {
        const frames = await generateShotKeyframesByProviderChain({
          shot,
          outDir,
          referenceVideoPath: item.referenceVideoPath,
          credentials: creds,
          chain,
        })
        item.blueprint = {
          ...item.blueprint,
          shots: item.blueprint.shots.map((s) =>
            s.id === shot.id
              ? {
                  ...s,
                  keyframes: {
                    startFrame: frames.startFrame,
                    endFrame: frames.endFrame,
                    styleHints: s.keyframes?.styleHints ?? [s.visual, s.materialNeed],
                    consistencyMode: s.keyframes?.consistencyMode ?? 'soft',
                  },
                }
              : s,
          ),
        }
        item.aiTasks = item.aiTasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: 'done',
                provider: frames.startFrame.provider,
                remoteTaskId: frames.startFrame.taskId,
                outputFilePath: frames.startFrame.filePath + '|' + frames.endFrame.filePath,
                updatedAt: now(),
              }
            : t,
        )
      } catch (e: any) {
        item.aiTasks = item.aiTasks.map((t) =>
          t.id === taskId ? { ...t, status: 'error', error: String(e?.message ?? e), updatedAt: now() } : t,
        )
      }
    }
    return await cloneRepo.upsertProject(item)
  },

  async regenerateShotKeyframe(input: {
    cloneProjectId: string
    shotId: string
    which: 'start' | 'end'
    promptOverrides?: Partial<ShotSpec['prompt']>
    providerPolicy?: { chain?: AiProviderName[] }
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('澶嶅埢椤圭洰鎴栬摑鍥句笉瀛樺湪')
    const shot = item.blueprint.shots.find((x) => x.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    assertShotEligibleForAi(shot)
    const creds = await cloneRepo.getCredentials()
    const chain = videoProviderChain(creds) as any
    const taskId = randomUUID()
    const outDir = join(getAppPaths().tmpDir, 'clone-keyframes', item.id)
    await mkdir(outDir, { recursive: true })
    try {
      const regenerated = await regenerateOneShotKeyframeByProviderChain({
        shot: input.promptOverrides ? { ...shot, prompt: { ...shot.prompt, ...input.promptOverrides } } : shot,
        which: input.which,
        outDir,
        referenceVideoPath: item.referenceVideoPath,
        credentials: creds,
        chain,
      })
      item.blueprint = {
        ...item.blueprint,
        shots: item.blueprint.shots.map((s) => (s.id === input.shotId ? patchShotKeyframe(s, input.which, regenerated) : s)),
      }
      item.aiTasks.unshift({
        id: taskId,
        projectId: item.id,
        shotId: input.shotId,
        taskType: input.which === 'start' ? 'keyframe_start' : 'keyframe_end',
        provider: regenerated.provider,
        status: 'done',
        createdAt: now(),
        updatedAt: now(),
        remoteTaskId: regenerated.taskId,
        outputFilePath: regenerated.filePath,
      })
      return await cloneRepo.upsertProject(item)
    } catch (e: any) {
      throw new Error('关键帧重生失败: ' + String(e?.message ?? e))
    }
  },
}
