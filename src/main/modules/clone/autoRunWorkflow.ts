import { now } from './serviceUtils'
import type { CloneWorkflowV2Step, CloneWorkflowV2Status, CloneProductType, CloneProject, ShotSpec, CloneFinalComposeStatus, ModelIdentityPack, ModelIdentityLibraryItem } from './types'
import { createHash, randomUUID } from 'node:crypto'
import { basename } from 'node:path'

export const finalComposeScheduled = new Set<string>()

export const autoRunStoryboardVideosInFlight = new Map<string, Promise<any>>()

export function autoRunStoryboardVideosKey(projectId: string) {
  return `autorun-storyboard-videos:${String(projectId || '').trim()}`
}

export function resolveAutoRunModelIdentityId(project: CloneProject): string {
  const selectedPack = selectedIdentityPack(project)
  return (
    String(project.selectedModelIdentitySnapshot?.id || '').trim() ||
    String(project.selectedModelIdentityId || '').trim() ||
    String(project.selectedModelIdentityPackId || '').trim() ||
    String(selectedPack?.id || '').trim()
  )
}

export function defaultWorkflowV2() {
  const t = now()
  return {
    currentStep: 'reference_analysis' as CloneWorkflowV2Step,
    stepStatus: {
      reference_analysis: { status: 'idle' as const, updatedAt: t },
      script_generation: { status: 'idle' as const, updatedAt: t },
      identity_grid: { status: 'idle' as const, updatedAt: t },
      storyboard_design: { status: 'idle' as const, updatedAt: t },
      storyboard_videos: { status: 'idle' as const, updatedAt: t },
      final_compose: { status: 'idle' as const, updatedAt: t },
    } as Record<CloneWorkflowV2Step, CloneWorkflowV2Status>,
    updatedAt: t,
  }
}

export function buildIdentityGridUsagePlan(productType: CloneProductType) {
  if (productType === 'earrings') {
    return [
      'Wear on ear with clear left and right angle coverage',
      'Close-up view of wearing area and metal details',
      'Half-body lifestyle panel with stable model identity',
    ]
  }
  if (productType === 'phone_case') {
    return [
      'Mounted on phone with full back view coverage',
      'Handheld use angle with camera-hole visibility',
      'Lifestyle panel showing natural daily phone usage',
    ]
  }
  if (productType === 'clothes') {
    return [
      'Front, side, and detail views of fit and fabric',
      'Half-body and full-body wear panels',
      'Close-up panel for texture and pattern details',
    ]
  }
  return [
    'Front and angle coverage for reusable product identity',
    'Hand interaction and close-up detail panels',
    'Lifestyle usage panels aligned with the product category',
  ]
}

export function patchWorkflowV2(
  project: CloneProject,
  currentStep: CloneWorkflowV2Step,
  step: CloneWorkflowV2Step,
  status: 'idle' | 'running' | 'done' | 'failed',
  error = '',
) {
  const current = project.workflowV2 ?? defaultWorkflowV2()
  const next = {
    ...current,
    currentStep,
    stepStatus: {
      ...current.stepStatus,
      [step]: {
        status,
        error: status === 'failed' ? String(error || '') : '',
        updatedAt: now(),
      },
    },
    updatedAt: now(),
  }
  project.workflowV2 = next
  return next
}

/** 脚本定好之后：定妆图已经有了就保持完成，没有才算轮到它 */
export function markIdentityStepAfterScript(project: CloneProject) {
  const ready = Boolean(String(project.projectIdentityGridPath || '').trim())
  return patchWorkflowV2(project, 'identity_grid', 'identity_grid', ready ? 'done' : 'running')
}

/** 上游（商品 / 模特 / 脚本）换了：后面的步骤要重新做，已出的文件先留着 */
export function markStepsStale(project: CloneProject, steps: CloneWorkflowV2Step[]) {
  const current = project.workflowV2 ?? defaultWorkflowV2()
  const stepStatus = { ...current.stepStatus }
  for (const step of steps) stepStatus[step] = { status: 'idle', error: '', updatedAt: now() }
  project.workflowV2 = { ...current, stepStatus, updatedAt: now() }
}

/** 分镜图是按什么出的：商品图、模特、脚本任一变了就要重画 */
export function storyboardFrameSignature(project: CloneProject, refs: string[]) {
  const scripts = projectBlueprintShots(project).map((shot) => [shot.id, shot.scriptText, shot.generationPrompt, shot.visualDescription])
  return createHash('sha1').update(JSON.stringify([project.productId ?? '', refs.map((item) => basename(item)).sort(), resolveAutoRunModelIdentityId(project), project.selectedScriptVariantId ?? '', scripts])).digest('hex')
}

/** 定妆图是旧商品 / 旧模特的：清掉重做，后面的步骤跟着失效 */
export function clearIdentityGrid(project: CloneProject) {
  project.projectIdentityGridPath = undefined
  project.projectIdentityGridStatus = 'idle'
  project.projectIdentityGridPromptPreview = undefined
  markStepsStale(project, ['identity_grid', 'storyboard_design', 'storyboard_videos', 'final_compose'])
}

export const gptFramesInFlight = new Set<string>()

export const finalGateInFlight = new Set<string>()

export const gptFrameKey = (projectId: string, shotId: string) => `${projectId}:${shotId}`

/** 自动流程跑到一半换商品 / 模特，前后画面会对不上 */
export function assertAutoRunIdle(projectId: string, internal?: boolean) {
  if (!internal && autoRunStoryboardVideosInFlight.has(autoRunStoryboardVideosKey(projectId))) throw new Error('这个任务正在自动生成，换商品或模特会让画面对不上；请等这一轮跑完再换')
}

/** 上次退出时正在做的步骤：没有任务在跑了，不能一直显示「进行中」 */
export function resetInterruptedSteps(project: CloneProject) {
  let changed = false
  for (const shot of projectBlueprintShots(project)) {
    if (shot.gptFrameStatus !== 'generating' || gptFramesInFlight.has(gptFrameKey(project.id, shot.id))) continue
    const ready = Boolean(String(shot.gptFirstFramePath || shot.generatedFirstFramePath || '').trim())
    replaceProjectShot(project, shot.id, ready ? { gptFrameStatus: 'done', status: 'ready', error: '', gptFrameError: '' } : { gptFrameStatus: 'failed', status: 'failed', gptFrameError: '上次生成被中断，请重新生成', error: '上次生成被中断，请重新生成' })
    changed = true
  }
  if (changed) rebuildProjectStoryboardFrames(project)
  if (project.projectIdentityGridStatus === 'generating') {
    project.projectIdentityGridStatus = String(project.projectIdentityGridPath || '').trim() ? 'done' : 'failed'
    changed = true
  }
  if (project.finalCompose?.status === 'composing' && !finalComposeScheduled.has(project.id)) {
    syncFinalCompose(project, { status: 'failed', error: '上次合成被中断，请重新合成' })
    patchWorkflowV2(project, 'final_compose', 'final_compose', 'failed', '上次合成被中断，请重新合成')
    changed = true
  }
  return changed
}

export function advanceAutoRunWorkflow(
  project: CloneProject,
  phase: 'script_generation' | 'storyboard_design',
) {
  if (phase === 'script_generation') {
    return patchWorkflowV2(project, 'script_generation', 'script_generation', 'running')
  }
  patchWorkflowV2(project, 'script_generation', 'script_generation', 'done')
  return patchWorkflowV2(project, 'storyboard_design', 'storyboard_design', 'running')
}

export function ensureCloneFlowState(project: CloneProject) {
  project.scriptVariantCandidates ??= []
  project.storyboardGridBatches ??= []
  project.storyboardFrames ??= []
  project.shotVideoOutputs ??= []
  project.finalCompose ??= {
    status: 'idle',
    updatedAt: now(),
  } satisfies CloneFinalComposeStatus
  return project
}

export function projectBlueprintShots(project: CloneProject) {
  return project.blueprint?.shots ?? project.baseBlueprint?.shots ?? []
}

export function updateProjectShots(project: CloneProject, updater: (shot: ShotSpec) => ShotSpec) {
  if (project.blueprint) {
    project.blueprint = {
      ...project.blueprint,
      shots: project.blueprint.shots.map(updater),
    }
  }
  if (project.baseBlueprint) {
    project.baseBlueprint = {
      ...project.baseBlueprint,
      shots: project.baseBlueprint.shots.map(updater),
    }
  }
  if (project.executionBlueprint) {
    project.executionBlueprint = {
      ...project.executionBlueprint,
      shots: project.executionBlueprint.shots.map(updater),
    }
  }
  return project
}

export function replaceProjectShot(project: CloneProject, shotId: string, patch: Partial<ShotSpec>) {
  return updateProjectShots(project, (shot) => (shot.id === shotId ? { ...shot, ...patch } : shot))
}

export function rebuildProjectStoryboardFrames(project: CloneProject) {
  const shots = projectBlueprintShots(project).sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
  project.storyboardFrames = shots.map((shot, index) => {
    const existing = Array.isArray(project.storyboardFrames)
      ? project.storyboardFrames.find((frame) => frame.shotId === shot.id)
      : undefined
    const imagePath = String(shot.gptFirstFramePath || shot.generatedFirstFramePath || '').trim() || undefined
    const error = imagePath ? undefined : String(shot.gptFrameError || shot.error || '').trim() || undefined
    const isGenerating = String(shot.gptFrameStatus || '').trim().toLowerCase() === 'generating'
    return {
      id: existing?.id || randomUUID(),
      shotId: shot.id,
      batchId: existing?.batchId,
      imagePath,
      aspectRatio: '9:16' as const,
      status: isGenerating ? 'generating' : imagePath ? 'cropped' : 'failed',
      error,
      frameIndex: typeof existing?.frameIndex === 'number' ? existing.frameIndex : index,
      updatedAt: now(),
    }
  })
  return project
}

export function syncFinalCompose(project: CloneProject, patch: Partial<CloneFinalComposeStatus> & { status: CloneFinalComposeStatus['status'] }) {
  ensureCloneFlowState(project)
  project.finalCompose = {
    status: patch.status,
    outputPath: patch.outputPath ?? project.finalCompose?.outputPath,
    coverImagePath: patch.coverImagePath ?? project.finalCompose?.coverImagePath,
    nextRoundPlanPath: patch.nextRoundPlanPath ?? project.finalCompose?.nextRoundPlanPath,
    composeHealth: patch.composeHealth ?? project.finalCompose?.composeHealth,
    composeSummary: patch.composeSummary ?? project.finalCompose?.composeSummary,
    error: 'error' in patch || patch.status !== 'idle' ? patch.error : project.finalCompose?.error,
    updatedAt: now(),
  }
  return project.finalCompose
}

export function selectedIdentityPack(project: CloneProject): ModelIdentityPack | null {
  const snapshot = project.selectedModelIdentitySnapshot
  if (snapshot) return toProjectPackFromLibrary(snapshot)
  const packs = project.modelIdentityPacks ?? []
  return (
    packs.find((x) => x.id === project.selectedModelIdentityPackId) ??
    packs.find((x) => x.id === project.selectedModelIdentityId) ??
    packs.find((x) => x.confirmed) ??
    packs[0] ??
    null
  )
}

export function toProjectPackFromLibrary(item: ModelIdentityLibraryItem): ModelIdentityPack {
  return {
    id: item.id,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    status: item.status,
    confirmed: item.status === 'done',
    productType: item.productType,
    market: item.market,
    gender: item.gender,
    ageRange: item.ageRange,
    hairStyle: item.hairStyle,
    skinTone: item.skinTone,
    outfitStyle: item.outfitStyle,
    mood: item.mood,
    sceneStyle: item.sceneStyle,
    description: item.description,
    imagePaths: item.imagePaths,
    model: item.model,
    error: item.error,
  }
}
