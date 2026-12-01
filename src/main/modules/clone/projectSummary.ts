import type { CloneProject, CloneExecutionBlueprint, ShotSpec, CloneRunMode, ModelCredentials, ClonePipelineStatus, ImageProviderName, CloneScriptCandidate, CloneWorkflowV2Step, CloneProjectSummary, ClonePreviewPipelineStatus, CloneShotVideoOutput } from './types'
import { trimText, snippetText, now } from './serviceUtils'
import { resolveApifoxHubCredentials } from './apifoxProfile'
import { cloneRepo } from './repo'
import { videoProviderChain, videoProviderModel, generatedImageProvider, imageProviderModel } from './providerHelpers'
import { randomUUID } from 'node:crypto'

export function executionBlueprintOf(project: CloneProject): CloneExecutionBlueprint | null {
  return project.executionBlueprint ?? (project.baseBlueprint ? {
    shots: project.baseBlueprint.shots,
    variants: project.baseBlueprint.variants ?? {},
    variantScores: project.baseBlueprint.variantScores ?? {},
    videoPlans: project.baseBlueprint.videoPlans ?? [],
    scriptCandidates: project.baseBlueprint.scriptCandidates ?? [],
    consistencyAssets: project.baseBlueprint.consistencyAssets,
    strategyNotes: project.baseBlueprint.strategyNotes ?? [],
  } : null)
}

export function projectShots(project: CloneProject): ShotSpec[] {
  return executionBlueprintOf(project)?.shots ?? []
}

export function normalizeRunMode(value: unknown): CloneRunMode {
  return value === 'auto' ? 'auto' : 'manual'
}

export function inferProjectRunMode(projectLike: any): CloneRunMode {
  if (projectLike?.runMode === 'auto') return 'auto'
  if (projectLike?.autoFlowStatus?.enabled) return 'auto'
  const autoTargetStage = String(projectLike?.autoFlowStatus?.targetStage ?? '').trim()
  if (autoTargetStage === 'final_compose') return 'auto'
  const hasAutoRunSubmitAudit = Array.isArray(projectLike?.generationQueue?.submissionAuditLogs) &&
    projectLike.generationQueue.submissionAuditLogs.some((item: any) => String(item?.trigger ?? '').trim() === 'auto_run_submit')
  if (hasAutoRunSubmitAudit) return 'auto'
  return 'manual'
}

export function validateProjectReadyForFinalCompose(project: CloneProject) {
  const shots = project.blueprint?.shots ?? []
  const outputMap = getShotVideoOutputMap(project)
  if (!shots.length) {
    return { ok: false as const, reason: 'No storyboard shots are available for final composition.' }
  }
  const failed = shots.filter((shot) => {
    const shotStatus = String(shot.status || '').toLowerCase()
    const qualityStatus = String(shot.qualityStatus || '').toLowerCase()
    const effective = getEffectiveShotState(shot, outputMap.get(String(shot.id)))
    const hasRenderableClip = Boolean(
      String(shot.uploadedAssetPath || effective.generatedClipPath || effective.outputVideoPath || '').trim(),
    )
    const hasRecoveredRenderableOutput = hasRenderableClip && effective.canEnterRender && qualityStatus !== 'failed'
    const qualityReasons = Array.isArray(shot.qualityReasons)
      ? shot.qualityReasons.map((item) => String(item || '').trim()).filter(Boolean)
      : []
    const onlyDurationMismatch =
      qualityStatus === 'failed' &&
      qualityReasons.length > 0 &&
      qualityReasons.every((reason) => /duration|时长偏离目标/i.test(reason)) &&
      hasRenderableClip
    if (hasRecoveredRenderableOutput || onlyDurationMismatch) return false
    return (
      qualityStatus === 'failed' ||
      !effective.canEnterRender ||
      shotStatus === 'failed' ||
      shotStatus === 'polling_timeout' ||
      Boolean(shot.error) ||
      !hasRenderableClip
    )
  })
  if (!failed.length) return { ok: true as const }
  const first = failed[0]
  const firstReason = String(first.error || first.qualityReasons?.join('; ') || 'The shot is not ready for composition.').trim()
  return {
    ok: false as const,
    reason: `Final composition is blocked by ${failed.length} incomplete shot(s). First issue: shot #${Number(first.index ?? 0) + 1}: ${firstReason}`.trim(),
  }
}

export function buildErrorContext(input: {
  provider?: string
  model?: string
  endpointStyle?: string
  baseUrl?: string
  requestCapability?: string
  taskId?: string
  responseSnippet?: string
  action?: string
  message?: string
}) {
  return {
    provider: trimText(input.provider) || undefined,
    model: trimText(input.model) || undefined,
    endpointStyle: trimText(input.endpointStyle) || undefined,
    baseUrl: trimText(input.baseUrl) || undefined,
    requestCapability: trimText(input.requestCapability) || undefined,
    taskId: trimText(input.taskId) || undefined,
    responseSnippet: snippetText(input.responseSnippet) || undefined,
    action: trimText(input.action) || undefined,
    message: trimText(input.message) || undefined,
  }
}

export function setProjectErrorContext(project: CloneProject, input: Parameters<typeof buildErrorContext>[0] | null) {
  project.lastErrorContext = input ? buildErrorContext(input) : undefined
  return project.lastErrorContext
}

export function apifoxContextByCapability(credentials: ModelCredentials, capability: 'chat_completion' | 'image_generate' | 'image_edit' | 'video_image_to_video' | 'video_start_end_to_video' | 'video_reference_to_video' | 'video_text_to_video') {
  const cfg =
    capability === 'chat_completion'
      ? resolveApifoxHubCredentials(credentials, 'chat')
      : capability === 'image_generate' || capability === 'image_edit'
        ? resolveApifoxHubCredentials(credentials, 'image')
        : resolveApifoxHubCredentials(credentials, 'video')
  if (!cfg?.enabled) return {}
  if (capability === 'chat_completion') {
    return {
      provider: 'apifox_hub',
      model: cfg.chatModel,
      endpointStyle: cfg.chatEndpointStyle,
      baseUrl: cfg.baseUrl,
      requestCapability: capability,
    }
  }
  if (capability === 'image_generate' || capability === 'image_edit') {
    return {
      provider: 'apifox_hub',
      model: capability === 'image_edit' ? (cfg.imageEditModel || cfg.imageModel) : cfg.imageModel,
      endpointStyle: cfg.imageEndpointStyle,
      baseUrl: cfg.baseUrl,
      requestCapability: capability,
    }
  }
  return {
    provider: 'apifox_hub',
    model:
      capability === 'video_text_to_video'
        ? cfg.textToVideoModel
        : capability === 'video_image_to_video'
          ? cfg.imageToVideoModel
          : capability === 'video_start_end_to_video'
            ? cfg.startEndVideoModel
            : cfg.referenceVideoModel,
    endpointStyle: cfg.videoEndpointStyle,
    baseUrl: cfg.baseUrl,
    requestCapability: capability,
  }
}

export function normalizePipelineErrorContext(
  project: CloneProject,
  errorContext?: ClonePipelineStatus['errorContext'],
): ClonePipelineStatus['errorContext'] {
  if (!errorContext) return undefined
  const capability = String(errorContext.requestCapability || '').trim().toLowerCase()
  const taskId = String(errorContext.taskId || '').trim()
  if (!capability.startsWith('video_') || !taskId) return errorContext
  const outputs = project.shotVideoOutputs ?? []
  const hasActiveTask = outputs.some((item) => String(item.taskId || '').trim() === taskId)
  if (hasActiveTask) return errorContext
  const hasShotTask = (project.blueprint?.shots ?? []).some((item) => String(item.generatedTaskId || '').trim() === taskId)
  if (hasShotTask) return errorContext
  return undefined
}

export function pipelineStatusFromProject(project: CloneProject, errorContext?: ClonePipelineStatus['errorContext']): ClonePipelineStatus {
  const workflowStep = project.workflowV2?.currentStep ?? 'reference_analysis'
  const providerSummary = summarizeProjectProviders(project)
  return {
    workflowStep,
    previewPipeline: project.previewPipeline,
    activeProviderSummary: providerSummary.activeProviderSummary,
    activeModelSummary: providerSummary.activeModelSummary,
    configuredProviderSummary: providerSummary.configuredProviderSummary,
    errorContext: normalizePipelineErrorContext(project, errorContext ?? project.lastErrorContext),
  }
}

export function summarizeProjectProviders(project: CloneProject) {
  const credentials = cloneRepo.getCredentialsSync()
  const videoProvider = project.policy?.fallbackChain?.[0] ?? videoProviderChain(credentials)[0] ?? 'seedance'
  const imageProvider = project.baseBlueprint?.consistencyAssets?.provider === 'ai666'
    ? ('apifox_hub' as ImageProviderName)
    : 'openai'
  const videoModel = project.shotVideoOutputs?.find((item) => item.model)?.model
    || project.baseBlueprint?.shots.find((item) => item.generatedModel)?.generatedModel
    || project.finalCompose?.outputPath
    || ''
  const imageModel = project.storyboardGridBatches?.find((item) => item.model)?.model
    || project.selectedModelIdentitySnapshot?.model
    || ''
  const scriptModel = project.scriptVariantCandidates?.length
    ? 'script-variant-pipeline'
    : String(project.baseBlueprint?.globalScript?.language ?? '')
  const configuredVideoProvider = videoProviderChain(credentials)[0] ?? 'seedance'
  const configuredVideoModel = videoProviderModel(credentials)
  const configuredImageProvider = generatedImageProvider(credentials)
  const configuredImageModel = imageProviderModel(credentials)
  const configuredScriptProvider = credentials.chatProviderPrimary === 'apifox_hub' ? 'apifox_hub' : 'grsai'
  const configuredScriptModel = configuredScriptProvider === 'apifox_hub'
    ? String(resolveApifoxHubCredentials(credentials, 'chat')?.chatModel ?? '').trim()
    : String(credentials.grsaiAnalysisModel ?? '').trim()
  return {
    activeProviderSummary: {
      video: {
        provider: videoProvider,
        model: String(videoModel || ''),
      },
      image: {
        provider: imageProvider,
        model: String(imageModel || ''),
      },
      script: {
        provider: project.lastErrorContext?.provider && project.lastErrorContext.requestCapability === 'chat_completion'
          ? project.lastErrorContext.provider
          : 'grsai',
        model: String(scriptModel || ''),
      },
    },
    activeModelSummary: {
      video: String(videoModel || ''),
      image: String(imageModel || ''),
      script: String(scriptModel || ''),
    },
    configuredProviderSummary: {
      video: {
        provider: configuredVideoProvider,
        model: String(configuredVideoModel || ''),
      },
      image: {
        provider: configuredImageProvider,
        model: String(configuredImageModel || ''),
      },
      script: {
        provider: configuredScriptProvider,
        model: String(configuredScriptModel || ''),
      },
    },
  }
}

export function syncProjectBlueprintLayers(project: CloneProject) {
  const execution = executionBlueprintOf(project)
  if (execution) {
    project.executionBlueprint = execution
  }
  if (project.baseBlueprint && execution) {
    project.baseBlueprint = {
      ...project.baseBlueprint,
      shots: execution.shots,
      variants: execution.variants,
      variantScores: execution.variantScores,
      videoPlans: execution.videoPlans,
      scriptCandidates: execution.scriptCandidates,
      consistencyAssets: execution.consistencyAssets,
      strategyNotes: execution.strategyNotes,
    }
  }
  if (project.blueprint) {
    project.blueprint = {
      ...project.blueprint,
      storyBeats:
        project.blueprint.storyBeats?.length
          ? project.blueprint.storyBeats
          : projectShots(project).map((shot) => ({
              id: shot.id,
              start: Number(shot.startSec ?? 0),
              end: Number(shot.endSec ?? Number(shot.startSec ?? 0) + Number(shot.durationSec ?? 0)),
              purpose:
                shot.scriptRole === 'hook'
                  ? 'hook'
                  : shot.scriptRole === 'pain_point'
                    ? 'problem'
                    : shot.scriptRole === 'proof'
                      ? 'proof'
                      : shot.scriptRole === 'offer'
                        ? 'offer'
                        : shot.scriptRole === 'cta'
                          ? 'cta'
                          : shot.scriptRole === 'detail'
                            ? 'benefit'
                            : 'demo',
              shotType: String(shot.shotType ?? shot.cloneClass ?? shot.visualType ?? 'other'),
              productRole: String(shot.shotRole ?? shot.role ?? shot.scriptRole ?? 'demo'),
              riskLevel: shot.realismRisk === 'high' ? 'high' : shot.realismRisk === 'medium' ? 'medium' : 'low',
              recommendedMaterialType: shot.uploadedAssetPath ? 'real' : shot.aiEnabled ? 'ai' : 'mixed',
            })),
      updatedAt: new Date().toISOString(),
    }
  }
  return project
}

export function buildScriptCandidatesFromBlueprint(project: CloneProject): CloneScriptCandidate[] {
  const bp = project.baseBlueprint ?? project.blueprint
  const shots = bp?.shots ?? []
  const hook = shots.find((s) => s.scriptRole === 'hook')?.scriptText || bp?.globalScript?.hook || ''
  const cta = shots.find((s) => s.scriptRole === 'cta')?.scriptText || bp?.globalScript?.cta || ''
  const summary = bp?.globalScript?.summary || bp?.videoSummary || '基于爆款节奏生成'
  const base = [
    {
      id: randomUUID(),
      summary: `高留存版：${summary}`.slice(0, 220),
      score: 9.1,
      reason: '优先强化前3秒钩子和情绪对比',
      shotPlanRef: `Hook: ${hook || '快速痛点切入'} | CTA: ${cta || '立即行动'}`,
      selected: true,
    },
    {
      id: randomUUID(),
      summary: `高转化版：${summary}`.slice(0, 220),
      score: 8.8,
      reason: '优先展示产品细节与使用结果',
      shotPlanRef: '结构：痛点 -> 展示 -> 细节 -> 证据 -> 行动',
      selected: true,
    },
    {
      id: randomUUID(),
      summary: `低重复版：${summary}`.slice(0, 220),
      score: 8.5,
      reason: '增强场景和镜头差异，降低重复风险',
      shotPlanRef: '结构：场景差异化 -> 产品近景 -> 对比展示 -> 收口',
      selected: true,
    },
  ] satisfies CloneScriptCandidate[]
  return base
}

export function ensureProjectTitle(project: CloneProject) {
  const title = String(project.title || '').trim()
  if (title) return title
  const referenceTitle = String(project.referenceVideoName || '').trim().replace(/\.[^.]+$/, '')
  const blueprintTitle = String(project.blueprint?.title || project.baseBlueprint?.title || '').trim()
  return blueprintTitle || referenceTitle || '未命名项目'
}

export function computeProjectProgress(project: CloneProject) {
  const step = project.workflowV2?.currentStep ?? 'reference_analysis'
  const order: CloneWorkflowV2Step[] = [
    'reference_analysis',
    'script_generation',
    'identity_grid',
    'storyboard_design',
    'storyboard_videos',
    'final_compose',
  ]
  const index = Math.max(0, order.indexOf(step))
  const base = Math.round(((index + 1) / order.length) * 100)
  if (project.finalCompose?.outputPath) return 100
  if (project.shotVideoOutputs?.some((item) => item.videoPath)) return Math.max(base, 82)
  if (project.storyboardFrames?.some((item) => item.imagePath)) return Math.max(base, 64)
  if (String(project.projectIdentityGridPath || '').trim()) return Math.max(base, 52)
  if (project.selectedScriptVariantId) return Math.max(base, 36)
  if (project.blueprint?.shots?.length) return Math.max(base, 24)
  return Math.max(base, project.referenceVideoPath ? 8 : 0)
}

export function buildProjectSummary(project: CloneProject): CloneProjectSummary {
  const selectedModelIdentityName =
    String(project.selectedModelIdentitySnapshot?.name || '').trim() ||
    String(project.selectedModelIdentityPackId || '').trim()
  const shotCount = project.blueprint?.shots?.length ?? project.baseBlueprint?.shots?.length ?? 0
  const generatedImageCount = (project.storyboardFrames ?? []).filter((item) => Boolean(item.imagePath)).length
  const generatedVideoCount = (project.shotVideoOutputs ?? []).filter((item) => Boolean(item.videoPath)).length
  const productReferenceImagePaths = Array.from(
    new Set(
      [
        ...(project.blueprint?.consistencyAssets?.productReferenceImages ?? []),
        ...(project.baseBlueprint?.consistencyAssets?.productReferenceImages ?? []),
      ]
        .map((item) => String(item || '').trim())
        .filter(Boolean),
    ),
  ).slice(0, 3)
  const productReferenceImageCount =
    Math.max(
      productReferenceImagePaths.length,
      Number(project.productReferenceImagePaths?.length ?? 0) || 0,
      Number(project.originalProductReferenceImagePaths?.length ?? 0) || 0,
    )
  const firstProductImage =
    String(
      productReferenceImagePaths[0] ||
      project.productReferenceImagePaths?.[0] ||
      project.originalProductReferenceImagePaths?.[0] ||
      '',
    ).trim()
  const coverAssetPath =
    String(project.finalCompose?.coverImagePath || '').trim() ||
    String(project.coverAssetPath || '').trim() ||
    firstProductImage ||
    String(project.finalCompose?.outputPath || '').trim() ||
    String(project.previewPipeline?.previewOutputPath || '').trim() ||
    String(project.referenceVideoPath || '').trim()

  return {
    id: project.id,
    ownership: 'local',
    sourceType: 'local',
    ownerUserId: undefined,
    title: ensureProjectTitle(project),
    description: String(project.description || '').trim() || undefined,
    groupId: String(project.groupId || '').trim() || undefined,
    groupName: String(project.groupName || '').trim() || undefined,
    archived: Boolean(project.archived ?? false),
    runMode: inferProjectRunMode(project),
    createdAt: Number(project.createdAt || 0),
    updatedAt: project.updatedAt,
    currentStep: project.workflowV2?.currentStep ?? 'reference_analysis',
    progressPercent: computeProjectProgress(project),
    status: project.previewPipeline?.status || project.status,
    referenceVideoName: project.referenceVideoName,
    referenceVideoPath: project.referenceVideoPath,
    coverAssetPath,
    previewOutputPath: project.previewPipeline?.previewOutputPath || '',
    previewReportPath: project.previewPipeline?.previewReportPath || '',
    outputDir: project.outputDir || '',
    finalOutputPath: project.finalCompose?.outputPath || '',
    subtitleOverlayActive: Boolean(project.finalCompose?.subtitleOverlay?.active),
    subtitleOriginalOutputPath: String(project.finalCompose?.subtitleOverlay?.originalOutputPath || '').trim() || '',
    subtitleOutputPath: String(project.finalCompose?.subtitleOverlay?.subtitleOutputPath || '').trim() || '',
    selectedModelIdentityName,
    productReferenceImageCount,
    productReferenceImagePaths,
    shotCount,
    generatedImageCount,
    generatedVideoCount,
    lastError: project.lastError || project.previewPipeline?.lastError || '',
  }
}

export function previewPipelinePatch(
  project: CloneProject,
  patch: Partial<ClonePreviewPipelineStatus> & { status: ClonePreviewPipelineStatus['status'] },
) {
  project.previewPipeline = {
    status: patch.status,
    previewOutputPath: patch.previewOutputPath ?? project.previewPipeline?.previewOutputPath,
    previewReportPath: patch.previewReportPath ?? project.previewPipeline?.previewReportPath,
    foregroundPlanId: patch.foregroundPlanId ?? project.previewPipeline?.foregroundPlanId,
    remainingPlanIds: patch.remainingPlanIds ?? project.previewPipeline?.remainingPlanIds ?? [],
    lastError: patch.lastError ?? (patch.status === 'failed' ? project.previewPipeline?.lastError : undefined),
    updatedAt: now(),
  }
  return project.previewPipeline
}

export function getShotVideoOutputMap(project?: CloneProject | null) {
  const map = new Map<string, CloneShotVideoOutput>()
  for (const item of project?.shotVideoOutputs ?? []) {
    const shotId = String(item?.shotId ?? '').trim()
    if (!shotId) continue
    map.set(shotId, item)
  }
  return map
}

export function getEffectiveShotState(shot: ShotSpec, output?: CloneShotVideoOutput) {
  const outputVideoPath = String(output?.videoPath || output?.localPath || '').trim()
  const generatedClipPath = String(outputVideoPath || shot.generatedClipPath).trim()
  const generatedSource = String(shot.generatedSource || (outputVideoPath ? 'cloud' : '')).trim()
  const generatedProvider = String(shot.generatedProvider || output?.provider || '').trim()
  const generatedModel = String(shot.generatedModel || output?.model || '').trim()
  const status = String(shot.status || '').trim()
  const outputStatus = String(output?.status || '').trim()
  const qualityStatus = String(shot.qualityStatus || '').trim().toLowerCase()
  const hasUsableOutput = outputStatus === 'done' && Boolean(outputVideoPath)
  const canEnterRender =
    typeof shot.canEnterRender === 'boolean' && !(shot.canEnterRender === false && hasUsableOutput && qualityStatus !== 'failed')
      ? shot.canEnterRender
      : hasUsableOutput

  return {
    generatedClipPath,
    generatedSource,
    generatedProvider,
    generatedModel,
    canEnterRender,
    isOutputDone: outputStatus === 'done' && Boolean(outputVideoPath),
    outputVideoPath,
    status,
  }
}
