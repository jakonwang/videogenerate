import type { CloneLocale, CloneProject, CloneScriptVariantCandidate, ShotSpec, ShotVariant, ShotVariantScore, CloneReviewStatus, VideoPlan } from './types'
import { cloneRepo } from './repo'
import { basename, join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { analyzeReferenceVideo } from './analyzer'
import { setProjectErrorContext, apifoxContextByCapability, executionBlueprintOf, syncProjectBlueprintLayers, summarizeProjectProviders, buildScriptCandidatesFromBlueprint } from './projectSummary'
import { trimText, normalizeProductType, now, mapWithConcurrency } from './serviceUtils'
import { collectProjectProductReferenceImages } from './shotRuntime'
import { ensureProjectProductAnalysis } from './requestPreview'
import { defaultWorkflowV2, patchWorkflowV2, ensureCloneFlowState, resolveAutoRunModelIdentityId, markIdentityStepAfterScript, replaceProjectShot, markStepsStale } from './autoRunWorkflow'
import { expandCommercialVideoPrompt } from './prompt'
import { buildPromptProductDescriptionText } from './productText'
import { buildReferenceScriptCandidate, alignVariantShotToBase, buildVariantCandidateTitle, composeWholeScriptFromShots, applyScriptVariantSafetyToCandidate, applyVariantTheme, hasEnoughVariantDiversity, enforceVariantCandidateDiversity, pickDefaultScriptVariantCandidate, createLocalShotVariants, createLocalVariantScores } from './scriptVariants'
import { randomUUID } from 'node:crypto'
import { analyzeReferenceScriptWithGrs, applyScriptAnalysisToShots } from './aiScriptAnalyzer'
import { generateShotVariantsWithAi } from './variantGenerator'
import { scoreShotVariantsWithAi } from './variantScorer'
import { buildVideoPlans } from './videoPlanBuilder'
import { resetFinalComposeArtifacts, canStartBackgroundAutoRun, enqueueBackgroundAutoRunIfReady, generateWholeScriptVariantsWithAi } from './service'

export const cloneScriptMethods = {
  async createCloneBlueprintFromReference(input: {
      videoPath: string
      locale?: CloneLocale
      strength?: 'structure'
      cloneProjectId?: string
  }) {
    const locale: CloneLocale = input.locale === 'zh-CN' ? 'zh-CN' : 'vi-VN'
    const existing = input.cloneProjectId ? await cloneRepo.getProject(input.cloneProjectId) : null
    const project =
      existing ??
      (await cloneRepo.createProject({
        locale,
        strength: 'structure',
        referenceVideoPath: input.videoPath,
        referenceVideoName: basename(String(input.videoPath || 'reference.mp4')),
      }))
    project.locale = locale
    project.strength = 'structure'
    project.referenceVideoPath = input.videoPath
    project.referenceVideoName = basename(String(input.videoPath || 'reference.mp4'))
    project.outputDir = join(getAppPaths().dataDir, 'viral-clone', project.id, 'outputs')
    const creds = await cloneRepo.getCredentials()
    let analyzed
    try {
      analyzed = await analyzeReferenceVideo({
        videoPath: input.videoPath,
        locale,
        outputDir: join(getAppPaths().dataDir, 'viral-clone', project.id),
        credentials: creds,
      })
      setProjectErrorContext(project, null)
    } catch (error: any) {
      setProjectErrorContext(
        project,
        creds.chatProviderPrimary === 'apifox_hub'
          ? {
              ...apifoxContextByCapability(creds, 'chat_completion'),
              action: 'create_blueprint',
              message: String(error?.message ?? error),
              responseSnippet: String(error?.message ?? error),
            }
          : {
              provider: 'grsai',
              model: trimText(creds.grsaiAnalysisModel) || 'grsai-analysis',
              action: 'create_blueprint',
              message: String(error?.message ?? error),
              responseSnippet: String(error?.message ?? error),
            },
      )
      project.lastError = String(error?.message ?? error)
      await cloneRepo.upsertProject(project)
      throw error
    }
    if (project.baseBlueprint?.shots?.length) {
      project.scriptVariantCandidates = []
      project.selectedScriptVariantId = undefined
      project.storyboardFrames = []
      project.storyboardGridBatches = []
      project.continuityPlan = undefined
      project.promptCache = {}
      project.frameCache = {}
      project.shotVideoOutputs = (project.shotVideoOutputs ?? []).map((output) => ({ ...output, status: 'idle', taskId: undefined, videoPath: undefined, localPath: undefined, videoUrl: undefined, provider: undefined, model: undefined, remoteStatus: undefined, remoteRaw: undefined, error: undefined, submissionFingerprint: undefined, submissionStartedAt: undefined, submissionLockedUntil: undefined, sourceEvent: 'force_regenerate_reset', completedAt: undefined }))
      resetFinalComposeArtifacts(project)
      if (project.autoFlowStatus) project.autoFlowStatus.frameSignature = undefined
    }
    project.referenceVideoName = analyzed.referenceVideoName
    if (!String(project.title || '').trim() || String(project.title || '').startsWith('未命名复刻任务 ')) {
      project.title = analyzed.referenceVideoName.replace(/\.[^.]+$/, '') || project.title
    }
    project.baseBlueprint = analyzed.blueprint
    project.executionBlueprint = executionBlueprintOf({
      ...project,
      baseBlueprint: analyzed.blueprint,
    } as CloneProject)
    project.blueprint = {
      ...(project.blueprint ?? {}),
      ...analyzed.blueprint,
    }
      const initialProductRefs = collectProjectProductReferenceImages(project)
      if (initialProductRefs.length) {
        const analyzedProductType = normalizeProductType(
          project.baseBlueprint?.productCategory ||
          project.blueprint?.productCategory ||
          project.baseBlueprint?.shots?.[0]?.productType ||
          'general',
        )
        await ensureProjectProductAnalysis(project, initialProductRefs, analyzedProductType, locale)
      }
      project.status = 'analyzed'
      project.workflowV2 = defaultWorkflowV2()
      patchWorkflowV2(project, 'reference_analysis', 'reference_analysis', 'done')
      syncProjectBlueprintLayers(project)
      const saved = await cloneRepo.upsertProject(project)
      if (canStartBackgroundAutoRun(saved)) {
        enqueueBackgroundAutoRunIfReady(this, saved.id, 'after_analyze')
      }
      const provider = summarizeProjectProviders(saved)
      return {
        project: saved,
        workflowStep: 'reference_analysis' as const,
        previewPipeline: saved.previewPipeline,
        activeProviderSummary: provider.activeProviderSummary,
        activeModelSummary: provider.activeModelSummary,
        errorContext: undefined,
        blueprintSummary: {
          id: saved.blueprint?.id || saved.id,
          title: saved.blueprint?.title || saved.referenceVideoName.replace(/\.[^.]+$/, ''),
          duration: Number(saved.blueprint?.duration || saved.baseBlueprint?.totalDurationSec || 0),
          market: saved.blueprint?.market || 'GLOBAL',
          category: saved.blueprint?.category || saved.baseBlueprint?.productCategory || 'general',
          hook: saved.blueprint?.hook,
          storyBeats: saved.blueprint?.storyBeats || [],
          localization: saved.blueprint?.localization,
          renderHints: saved.blueprint?.renderHints,
          createdAt: saved.blueprint?.createdAt || new Date(saved.createdAt).toISOString(),
          updatedAt: saved.blueprint?.updatedAt || new Date(saved.updatedAt).toISOString(),
        },
      }
    },

    async expandCommercialPrompt(input: {
      cloneProjectId: string
      prompt?: string
      sceneHint?: string
      styleHint?: string
    }) {
      const project = await cloneRepo.getProject(input.cloneProjectId)
      if (!project) throw new Error('复刻项目不存在')
      const blueprint = project.blueprint || project.baseBlueprint
      const shots = blueprint?.shots ?? []
      const promptSeed =
        String(input.prompt || '').trim() ||
        blueprint?.globalScript?.summary ||
        blueprint?.videoSummary ||
        project.referenceVideoName.replace(/\.[^.]+$/, '')
      const hook = blueprint?.hook?.textPattern || blueprint?.globalScript?.hook || promptSeed
      const beats = (blueprint?.storyBeats || []).map((beat) => ({
        purpose: beat.purpose,
        shotType: beat.shotType,
        productRole: beat.productRole,
      }))
      const result = expandCommercialVideoPrompt({
        title: blueprint?.title || project.referenceVideoName.replace(/\.[^.]+$/, ''),
        hook,
        storyBeats: beats.length
          ? beats
          : shots.slice(0, 6).map((shot) => ({
              purpose:
                shot.scriptRole === 'hook'
                  ? 'hook'
                  : shot.scriptRole === 'proof'
                    ? 'proof'
                    : shot.scriptRole === 'cta'
                      ? 'cta'
                      : 'demo',
              shotType: shot.shotType || shot.cloneClass || shot.visualType || 'other',
              productRole: shot.shotRole || shot.role || shot.scriptRole || 'demo',
            })),
        productType: project.baseBlueprint?.productCategory || 'general',
        productPoints: String(input.prompt || '').trim() || promptSeed,
        sceneHint:
          input.sceneHint ||
          blueprint?.hook?.visualPattern ||
          blueprint?.localization?.culturalNotes?.[0] ||
          'premium social commerce scene',
        styleHint: input.styleHint || blueprint?.renderHints?.bgmMood || 'high-end realistic short video',
        durationSec: Number(blueprint?.duration || project.baseBlueprint?.totalDurationSec || 15),
        qualityMode: project.defaultGenerationPolicy?.qualityProfile || 'high',
      })
      return {
        projectId: project.id,
        prompt: result.positive,
        negativePrompt: result.negative,
        provider: summarizeProjectProviders(project).activeProviderSummary,
      }
    },

  async generateScriptVariantsForProject(input: {
    cloneProjectId: string
    variantCount: number
  }) {
    let project = await cloneRepo.getProject(input.cloneProjectId)
    if (!project || !project.baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    ensureCloneFlowState(project)
    patchWorkflowV2(project, 'script_generation', 'script_generation', 'running')
    const count = Math.max(1, Math.min(6, Math.floor(Number(input.variantCount || 3))))
    if (!project.selectedModelIdentitySnapshot?.id) throw new Error('请先选择模特。')
    const boundProductRefs = collectProjectProductReferenceImages(project)
    const resolvedModelIdentityId = resolveAutoRunModelIdentityId(project)
    if (!boundProductRefs.length) throw new Error('请先上传商品图。')
    const resolvedProductType = normalizeProductType(
      project.baseBlueprint?.productCategory ||
      project.blueprint?.productCategory ||
      project.baseBlueprint?.shots?.[0]?.productType ||
      'general',
    )
    project = await ensureProjectProductAnalysis(project, boundProductRefs, resolvedProductType, project.locale)
    await cloneRepo.upsertProject(project)
    const baseBlueprint = project.baseBlueprint
    if (!baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    const productAnalysisText = buildPromptProductDescriptionText(project, normalizeProductType(baseBlueprint.productCategory || 'general'))
    let latest: CloneProject | null = null
    try {
      setProjectErrorContext(project, null)
      const rows = await generateWholeScriptVariantsWithAi({
        credentials: await cloneRepo.getCredentials(),
        locale: project.locale,
        shots: baseBlueprint.shots,
        variantCount: count,
        modelIdentity: {
          name: project.selectedModelIdentitySnapshot?.name,
          imagePaths: project.selectedModelIdentitySnapshot?.imagePaths,
          description: project.selectedModelIdentitySnapshot?.model,
        },
        productReferenceImagePaths: boundProductRefs,
        productAnalysisText,
        avoidScripts: project.variantOf?.avoidScripts,
      })
      const baseShots = [...baseBlueprint.shots].sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
      const referenceCandidate = buildReferenceScriptCandidate(baseShots)
      const generatedCandidates: CloneScriptVariantCandidate[] = rows.slice(0, count).map((item: any, index: number) => {
        const shotScripts = baseShots.map((shot, shotIndex) => {
          const hit =
            (item.shotScripts ?? []).find((row: any) => String(row?.shotId || '').trim() === shot.id) ||
            (item.shotScripts ?? []).find((row: any) => Number(row?.shotIndex ?? -1) === shotIndex) ||
            {}
          return alignVariantShotToBase({ baseShot: shot, shotIndex, raw: hit })
        })
        return {
          id: item.id,
          title: item.title || buildVariantCandidateTitle(index, Number(item.score || 8)),
          summary: String(item.summary || '').trim() || shotScripts.map((row) => row.scriptText).filter(Boolean).slice(0, 3).join(' / ').slice(0, 220),
          fullScript: composeWholeScriptFromShots(
            shotScripts.map((row) => ({
              ...(baseShots.find((shot) => shot.id === row.shotId) as ShotSpec),
              scriptText: row.scriptText,
              scriptRole: row.scriptRole,
              visualDescription: row.visualDescription,
              actionDescription: row.actionDescription,
              cameraDescription: row.cameraDescription,
              generationPrompt: row.generationPrompt,
            })),
          ),
          shotScripts,
          score: Number(item.score || 8) || 8,
          reason: String(item.reason || '').trim() || '整片风格差异化候选',
          selected: false,
          createdAt: now() + index,
        }
      }).map((candidate: CloneScriptVariantCandidate, index: number) => applyScriptVariantSafetyToCandidate(applyVariantTheme(candidate, index, project.locale)))
      let candidates: CloneScriptVariantCandidate[] = [
        referenceCandidate,
        ...generatedCandidates.map((item) => ({ ...item, selected: false })),
      ]
      if (!hasEnoughVariantDiversity(candidates)) {
        candidates = enforceVariantCandidateDiversity(candidates, project.locale)
      }
      if (!hasEnoughVariantDiversity(candidates)) {
        throw new Error('整片脚本变体缺少有效差异，回退到逐镜候选组合。')
      }
      project.scriptVariantCandidates = candidates
      const defaultCandidate = pickDefaultScriptVariantCandidate({
        referenceCandidate,
        generatedCandidates,
      })
      project.selectedScriptVariantId = defaultCandidate.id
      project.scriptVariantCandidates = candidates.map((item) => ({
        ...item,
        selected: item.id === defaultCandidate.id,
      }))
      project.lastError = ''
      patchWorkflowV2(project, 'script_generation', 'script_generation', 'done')
      markIdentityStepAfterScript(project)
      for (const shotScript of defaultCandidate.shotScripts) {
        replaceProjectShot(project, shotScript.shotId, {
          scriptText: shotScript.scriptText,
          scriptRole: shotScript.scriptRole,
          visualDescription: shotScript.visualDescription,
          actionDescription: shotScript.actionDescription,
          cameraDescription: shotScript.cameraDescription,
          generationPrompt: shotScript.generationPrompt,
          promptHint: shotScript.timeRange,
        })
      }
      latest = await cloneRepo.upsertProject(project)
    } catch (error: any) {
      const creds = await cloneRepo.getCredentials()
      setProjectErrorContext(
        project,
        creds.chatProviderPrimary === 'apifox_hub'
          ? {
              ...apifoxContextByCapability(creds, 'chat_completion'),
              action: 'generate_script_variants',
              message: String(error?.message ?? error),
              responseSnippet: String(error?.message ?? error),
            }
          : {
              provider: 'grsai',
              model: trimText(creds.grsaiAnalysisModel) || 'grsai-analysis',
              action: 'generate_script_variants',
              message: String(error?.message ?? error),
              responseSnippet: String(error?.message ?? error),
            },
      )
      const generated = await this.generateShotVariants({
        cloneProjectId: project.id,
        variantsPerShot: count,
        strategy: 'balanced',
      })
      const scored = await this.scoreShotVariants({
        cloneProjectId: project.id,
      })
      latest = (await cloneRepo.getProject(project.id)) || scored || generated
      if (latest) {
        latest.lastErrorContext = project.lastErrorContext
        latest.lastError = [String(error?.message || '').trim(), String(latest.lastError || '').trim()].filter(Boolean).join('；')
      }
    }
    if (!latest?.baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    if ((latest.scriptVariantCandidates ?? []).length) {
      const saved = await cloneRepo.upsertProject(latest)
      return {
        project: saved,
        scriptVariantCandidates: saved.scriptVariantCandidates ?? [],
        selectedScriptVariantId: saved.selectedScriptVariantId,
      }
    }
    const shots = latest.baseBlueprint.shots
    const byShot = latest.baseBlueprint.variants ?? {}
    const scoreByShot = latest.baseBlueprint.variantScores ?? {}
    const referenceCandidate = buildReferenceScriptCandidate(shots)
    let candidates: CloneScriptVariantCandidate[] = [referenceCandidate]
    for (let i = 0; i < count; i += 1) {
      const candidateShotScripts = shots
        .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
        .map((shot) => {
          const variants = byShot[shot.id] ?? []
          const scores = new Map((scoreByShot[shot.id] ?? []).map((row) => [row.variantId, row]))
          const chosen =
            variants
              .slice()
              .sort((a, b) => (scores.get(b.id)?.totalScore || 0) - (scores.get(a.id)?.totalScore || 0))[i] ??
            variants[0]
          return alignVariantShotToBase({
            baseShot: shot,
            shotIndex: Number(shot.index || 0),
            raw: chosen || {},
          })
        })
      const score = candidateShotScripts.length
        ? Number(
            (
              candidateShotScripts.reduce((sum, row) => {
                const variants = byShot[row.shotId] ?? []
                const hit = variants.find((variant) => variant.scriptText === row.scriptText)
                const scores = scoreByShot[row.shotId] ?? []
                const scoreHit = scores.find((score) => score.variantId === hit?.id)
                return sum + Number(scoreHit?.totalScore || 7.5)
              }, 0) / candidateShotScripts.length
            ).toFixed(2),
          )
        : 0
      candidates.push(applyVariantTheme({
        id: randomUUID(),
        title: buildVariantCandidateTitle(i, score),
        summary: candidateShotScripts.map((row) => row.scriptText).filter(Boolean).slice(0, 3).join(' / ').slice(0, 220),
        fullScript: composeWholeScriptFromShots(
          candidateShotScripts.map((row) => ({
            ...(shots.find((shot) => shot.id === row.shotId) as ShotSpec),
            scriptText: row.scriptText,
            scriptRole: row.scriptRole,
            visualDescription: row.visualDescription,
            actionDescription: row.actionDescription,
            cameraDescription: row.cameraDescription,
            generationPrompt: row.generationPrompt,
          })),
        ),
        shotScripts: candidateShotScripts,
        score,
        reason: i === 0 ? '评分更高的备选脚本' : i === 1 ? '节奏和转化更平衡' : '风格差异更大，适合试稿',
        selected: false,
        createdAt: now(),
      }, i, latest.locale))
    }
    if (!hasEnoughVariantDiversity(candidates)) {
      candidates = enforceVariantCandidateDiversity(candidates, latest.locale)
    }
    latest.scriptVariantCandidates = candidates
    const generatedOnlyCandidates = candidates.filter((item) => item.id !== referenceCandidate.id)
    const defaultCandidate = pickDefaultScriptVariantCandidate({
      referenceCandidate,
      generatedCandidates: generatedOnlyCandidates,
    })
    latest.selectedScriptVariantId = defaultCandidate.id
    latest.scriptVariantCandidates = candidates.map((item) => ({
      ...item,
      selected: item.id === defaultCandidate.id,
    }))
    patchWorkflowV2(latest, 'script_generation', 'script_generation', 'done')
    markIdentityStepAfterScript(latest)
    for (const shotScript of defaultCandidate.shotScripts) {
      replaceProjectShot(latest, shotScript.shotId, {
        scriptText: shotScript.scriptText,
        scriptRole: shotScript.scriptRole,
        visualDescription: shotScript.visualDescription,
        actionDescription: shotScript.actionDescription,
        cameraDescription: shotScript.cameraDescription,
        generationPrompt: shotScript.generationPrompt,
        promptHint: shotScript.timeRange,
      })
    }
    const saved = await cloneRepo.upsertProject(latest)
    return {
      project: saved,
      scriptVariantCandidates: saved.scriptVariantCandidates ?? [],
      selectedScriptVariantId: saved.selectedScriptVariantId,
    }
  },

  async selectScriptVariantForProject(input: {
    cloneProjectId: string
    variantId: string
  }) {
    const project = await cloneRepo.getProject(input.cloneProjectId)
    if (!project) throw new Error('复刻项目不存在')
    ensureCloneFlowState(project)
    const candidate = (project.scriptVariantCandidates ?? []).find((item) => item.id === input.variantId)
    if (!candidate) throw new Error('脚本变体不存在')
    const scriptChanged = Boolean(project.selectedScriptVariantId) && project.selectedScriptVariantId !== input.variantId
    project.scriptVariantCandidates = (project.scriptVariantCandidates ?? []).map((item) => ({
      ...item,
      selected: item.id === input.variantId,
    }))
    project.selectedScriptVariantId = input.variantId
    for (const shotScript of candidate.shotScripts) {
      replaceProjectShot(project, shotScript.shotId, {
        scriptText: shotScript.scriptText,
        scriptRole: shotScript.scriptRole,
        visualDescription: shotScript.visualDescription,
        actionDescription: shotScript.actionDescription,
        cameraDescription: shotScript.cameraDescription,
        generationPrompt: shotScript.generationPrompt,
        promptHint: shotScript.timeRange,
      })
    }
    patchWorkflowV2(project, 'script_generation', 'script_generation', 'done')
    markIdentityStepAfterScript(project)
    if (scriptChanged) markStepsStale(project, ['storyboard_design', 'storyboard_videos', 'final_compose'])
    const saved = await cloneRepo.upsertProject(project)
    return {
      project: saved,
      selectedScriptVariantId: saved.selectedScriptVariantId,
    }
  },

  async reanalyzeShotScript(input: {
    cloneProjectId: string
    shotId: string
  }) {
    let item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目或蓝图不存在')
    const blueprint = item.blueprint
    const shot = blueprint.shots.find((x) => x.id === input.shotId)
    if (!shot) throw new Error('分镜不存在')
    const creds = await cloneRepo.getCredentials()
    const result = await analyzeReferenceScriptWithGrs({
      videoPath: item.referenceVideoPath,
      locale: item.locale,
      credentials: creds,
      shots: [shot],
      targetMarket: item.locale,
      productCategory: shot.productType || item.baseBlueprint?.productCategory || 'general',
    })
    const [nextShot] = applyScriptAnalysisToShots([shot], result)
    if (!nextShot) throw new Error('脚本分析没有返回当前分镜')
    item.blueprint = {
      ...item.blueprint,
      globalScript: result.globalScript || item.blueprint.globalScript,
      scriptAnalysisError: undefined,
      shots: item.blueprint.shots.map((s) => (s.id === shot.id ? nextShot : s)),
    }
    item.baseBlueprint = item.baseBlueprint
      ? {
          ...item.baseBlueprint,
          globalScript: result.globalScript || item.baseBlueprint.globalScript,
          scriptAnalysisError: undefined,
          shots: item.baseBlueprint.shots.map((s) => (s.id === shot.id ? { ...s, ...nextShot } : s)),
        }
      : item.blueprint
    return await cloneRepo.upsertProject(item)
  },

  async generateShotVariants(input: {
    cloneProjectId: string
    shotIds?: string[]
    targetProductId?: string
    variantsPerShot?: number
    strategy?: 'balanced' | 'low_cost' | 'high_conversion' | 'anti_duplicate'
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    const creds = await cloneRepo.getCredentials()
    const targetIds = new Set((input.shotIds ?? item.baseBlueprint.shots.map((s) => s.id)).map(String))
    const variantsPerShot = Math.max(1, Math.min(12, Math.floor(Number(input.variantsPerShot ?? 5))))
    const nextVariants: Record<string, ShotVariant[]> = { ...(item.baseBlueprint.variants ?? {}) }
    const targets = item.baseBlueprint.shots.filter((shot) => targetIds.has(shot.id))
    const variantWarnings: string[] = []
    const generatedList = await mapWithConcurrency(targets, item.policy.concurrency, async (shot) => {
      try {
        const generated = await generateShotVariantsWithAi({
          credentials: creds,
          shot,
          variantsPerShot,
          strategy: input.strategy ?? 'balanced',
          targetMarket: item.locale,
          productCategory: shot.productType,
          productInfo: shot.productFocus,
        })
        return { shotId: shot.id, generated }
      } catch (error: any) {
        const reason = String(error?.message ?? error)
        variantWarnings.push(`分镜 #${Number(shot.index || 0) + 1} 变体生成降级：${reason}`)
        return {
          shotId: shot.id,
          generated: createLocalShotVariants(shot, Math.min(variantsPerShot, 4)),
        }
      }
    })
    for (const row of generatedList) nextVariants[row.shotId] = row.generated
    item.baseBlueprint = { ...item.baseBlueprint, variants: nextVariants }
    item.blueprint = item.blueprint ? { ...item.blueprint, variants: nextVariants } : item.baseBlueprint
    if (variantWarnings.length) {
      item.lastError = variantWarnings.slice(0, 4).join('；')
    }
    return await cloneRepo.upsertProject(item)
  },

  async scoreShotVariants(input: {
    cloneProjectId: string
    shotIds?: string[]
    targetProductId?: string
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    const creds = await cloneRepo.getCredentials()
    const targetIds = new Set((input.shotIds ?? item.baseBlueprint.shots.map((s) => s.id)).map(String))
    const variants = item.baseBlueprint.variants ?? {}
    const nextScores: Record<string, ShotVariantScore[]> = { ...(item.baseBlueprint.variantScores ?? {}) }
    const nextVariants: Record<string, ShotVariant[]> = { ...variants }
    const targets = item.baseBlueprint.shots.filter((shot) => targetIds.has(shot.id))
    const scoreWarnings: string[] = []
    const scoredList = await mapWithConcurrency(targets, item.policy.concurrency, async (shot) => {
      const list = variants[shot.id] ?? []
      if (!list.length) return { shotId: shot.id, scored: [] as ShotVariantScore[], topSet: new Set<string>() }
      try {
        const scored = await scoreShotVariantsWithAi({ credentials: creds, shot, variants: list, targetProductId: input.targetProductId })
        const scoreById = new Map(scored.map((s) => [s.variantId, s]))
        const top = [...list]
          .sort((a, b) => (scoreById.get(b.id)?.totalScore || 0) - (scoreById.get(a.id)?.totalScore || 0))
          .slice(0, 2)
        return { shotId: shot.id, scored, topSet: new Set(top.map((x) => x.id)) }
      } catch (error: any) {
        const reason = String(error?.message ?? error)
        scoreWarnings.push(`分镜 #${Number(shot.index || 0) + 1} 评分降级：${reason}`)
        const scored = createLocalVariantScores(shot, list)
        const scoreById = new Map(scored.map((s) => [s.variantId, s]))
        const top = [...list]
          .sort((a, b) => (scoreById.get(b.id)?.totalScore || 0) - (scoreById.get(a.id)?.totalScore || 0))
          .slice(0, 2)
        return { shotId: shot.id, scored, topSet: new Set(top.map((x) => x.id)) }
      }
    })
    for (const row of scoredList) {
      nextScores[row.shotId] = row.scored
      const list = variants[row.shotId] ?? []
      nextVariants[row.shotId] = list.map((v) => ({ ...v, isSelected: row.topSet.has(v.id) }))
    }
    item.baseBlueprint = { ...item.baseBlueprint, variants: nextVariants, variantScores: nextScores }
    item.blueprint = item.blueprint ? { ...item.blueprint, variants: nextVariants, variantScores: nextScores } : item.baseBlueprint
    if (scoreWarnings.length) {
      item.lastError = [String(item.lastError || '').trim(), scoreWarnings.slice(0, 4).join('；')].filter(Boolean).join('；')
    }
    return await cloneRepo.upsertProject(item)
  },

  async buildVideoPlans(input: {
    cloneProjectId: string
    targetProductId?: string
    planCount?: number
    maxVideosToGenerate?: number
    strategy?: 'balanced' | 'hook_first' | 'conversion_first' | 'anti_duplicate'
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    const plans = buildVideoPlans({
      cloneProjectId: item.id,
      shots: item.baseBlueprint.shots,
      variants: item.baseBlueprint.variants ?? {},
      variantScores: item.baseBlueprint.variantScores ?? {},
      targetProductId: input.targetProductId,
      planCount: Math.max(10, Math.min(20, Math.floor(Number(input.planCount ?? 12)))),
      maxVideosToGenerate: Math.max(1, Math.min(5, Math.floor(Number(input.maxVideosToGenerate ?? 3)))),
      strategy: input.strategy ?? 'balanced',
    })
    item.baseBlueprint = { ...item.baseBlueprint, videoPlans: plans }
    item.blueprint = item.blueprint ? { ...item.blueprint, videoPlans: plans } : item.baseBlueprint
    return await cloneRepo.upsertProject(item)
  },

  async buildScriptCandidates(input: {
    cloneProjectId: string
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    patchWorkflowV2(item, 'reference_analysis', 'reference_analysis', 'running')
    const scriptCandidates = buildScriptCandidatesFromBlueprint(item)
    item.baseBlueprint = { ...item.baseBlueprint, scriptCandidates }
    item.blueprint = item.blueprint ? { ...item.blueprint, scriptCandidates } : item.baseBlueprint
    patchWorkflowV2(item, 'reference_analysis', 'reference_analysis', 'done')
    return await cloneRepo.upsertProject(item)
  },

  async updateVariantReview(input: {
    cloneProjectId: string
    shotId: string
    variantId: string
    reviewStatus: CloneReviewStatus
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    const variants = { ...(item.baseBlueprint.variants ?? {}) }
    const list = variants[input.shotId] ?? []
    variants[input.shotId] = list.map((v) =>
      v.id === input.variantId
        ? {
            ...v,
            reviewStatus: input.reviewStatus,
            isSelected: input.reviewStatus === 'reject' ? false : v.isSelected,
          }
        : v,
    )
    item.baseBlueprint = { ...item.baseBlueprint, variants }
    item.blueprint = item.blueprint ? { ...item.blueprint, variants } : item.baseBlueprint
    return await cloneRepo.upsertProject(item)
  },

  async updateVideoPlanStatus(input: {
    cloneProjectId: string
    videoPlanId: string
    status: VideoPlan['status']
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.baseBlueprint) throw new Error('复刻项目或蓝图不存在')
    const plans = (item.baseBlueprint.videoPlans ?? []).map((p) =>
      p.id === input.videoPlanId ? { ...p, status: input.status } : p,
    )
    item.baseBlueprint = { ...item.baseBlueprint, videoPlans: plans }
    item.blueprint = item.blueprint ? { ...item.blueprint, videoPlans: plans } : item.baseBlueprint
    return await cloneRepo.upsertProject(item)
  },
}
