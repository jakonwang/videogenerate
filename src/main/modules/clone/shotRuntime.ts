import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import type { CloneProject, ShotSpec, ShotSourceMode, CloneReviewStatus, ShotKeyframeAsset, ReplicaSession, CloneShotVideoOutput } from './types'
import { now } from './serviceUtils'
import { createCloneGenerationQueue } from './cloud-queue'
import { getShotVideoOutputMap, getEffectiveShotState, setProjectErrorContext } from './projectSummary'
import { stat } from 'node:fs/promises'
import { replaceProjectShot, projectBlueprintShots, ensureCloneFlowState } from './autoRunWorkflow'
import { sanitizeVideoTaskId, isActiveShotVideoRemoteStatus, isStaleImageTaskId, looksLikeImageProvider, looksLikeImageModel } from './shotVideoState'
import { cloneRepo } from './repo'
import { refreshGenerationQueueRuntime as refreshGenerationQueueRuntimeBase, runVideoTaskPoolJob as runVideoTaskPoolJobBase } from './videoTaskPoolRuntime'
import { summarizeVideoDispatchCounts, computeGenerationQueueRuntimeSummary } from './videoGenerationQueueSummary'
import { analysisProductRefs } from './productSnapshot'
import { storyboardPrimaryProductRefs } from './storyboardReferences'
import { probeMedia } from '../ffmpeg/probe'
import { getFfmpegExecutable } from '../../lib/binariesPath'
import { spawnMedia } from '../ffmpeg/pool'
import { createShotVideoOrchestrator } from './shotVideoOrchestrator'

export const shotVideoOrchestrator = createShotVideoOrchestrator()

export function syncShotVideoOutput(project: CloneProject, output: CloneShotVideoOutput) {
  ensureCloneFlowState(project)
  const next = (project.shotVideoOutputs ?? []).filter((item) => item.shotId !== output.shotId)
  next.push({
    ...output,
    sourceEvent: String(output.sourceEvent || 'unspecified').trim() || 'unspecified',
    updatedAt: Number(output.updatedAt || now()) || now(),
  })
  project.shotVideoOutputs = next.sort((a, b) => {
    const shots = projectBlueprintShots(project)
    const aIndex = shots.find((shot) => shot.id === a.shotId)?.index ?? 0
    const bIndex = shots.find((shot) => shot.id === b.shotId)?.index ?? 0
    return aIndex - bIndex
  })
  return project
}

export function defaultOutputDirForProject(projectId: string) {
  return join(getAppPaths().dataDir, 'exports', 'clone', projectId)
}

export function makeSessionOutputDir(projectId: string, sessionId: string, prefer?: string) {
  const base = String(prefer ?? '').trim() || defaultOutputDirForProject(projectId)
  return join(base, sessionId.slice(0, 8))
}

export function patchQueueJobStatus(
  project: CloneProject,
  shotId: string,
  status: 'queued' | 'running' | 'done' | 'failed' | 'skipped',
  retryCount?: number,
) {
  if (!project.generationQueue?.jobs?.length) return
  const ts = now()
  project.generationQueue = {
    ...createCloneGenerationQueue(project),
    jobs: project.generationQueue.jobs.map((job) =>
      job.shotId === shotId
        ? {
            ...job,
            status,
            retryCount: retryCount ?? job.retryCount,
            updatedAt: ts,
          }
        : job,
    ),
  }
}

export function sortCloneShotsForBatch(shots: ShotSpec[]) {
  return [...shots].sort((a, b) => {
    const riskScore = (shot: ShotSpec) =>
      shot.realismRisk === 'low' ? 0 : shot.realismRisk === 'medium' ? 1 : 2
    const aRisk = riskScore(a)
    const bRisk = riskScore(b)
    if (aRisk !== bRisk) return aRisk - bRisk
    const aDuration = Number(a.durationSec || 0)
    const bDuration = Number(b.durationSec || 0)
    if (aDuration !== bDuration) return aDuration - bDuration
    return Number(b.assetMatchScore || 0) - Number(a.assetMatchScore || 0)
  })
}

export async function reconcileRenderableShotsBeforeCompose(project: CloneProject) {
  const outputMap = getShotVideoOutputMap(project)
  let changed = false
  for (const shot of project.blueprint?.shots ?? []) {
    const output = outputMap.get(String(shot.id))
    const effective = getEffectiveShotState(shot, output)
    const renderablePath = String(shot.uploadedAssetPath || effective.generatedClipPath || effective.outputVideoPath || '').trim()
    if (!renderablePath) continue
    try {
      const file = await stat(renderablePath)
      if (!file.isFile() || file.size <= 0) continue
    } catch {
      continue
    }
    const shouldHydrateRenderableState =
      Boolean(output) &&
      String(output?.status || '').toLowerCase() === 'done' &&
      (
        String(shot.generatedClipPath || '').trim() !== renderablePath ||
        String(shot.status || '').toLowerCase() !== 'done' ||
        shot.canEnterRender !== true ||
        String(shot.qualityStatus || '').toLowerCase() === 'failed' ||
        String(shot.error || '').trim().length > 0
      )
    if (shouldHydrateRenderableState) {
      const ensuredOutput = output!
      replaceProjectShot(project, shot.id, {
        generatedClipPath: renderablePath,
        generatedSource: shot.uploadedAssetPath ? shot.generatedSource : (shot.generatedSource || 'cloud'),
        generatedProvider: shot.generatedProvider || ensuredOutput.provider,
        generatedModel: shot.generatedModel || ensuredOutput.model,
        generatedTaskId: sanitizeVideoTaskId(shot.generatedTaskId || ensuredOutput.taskId),
        status: 'done',
        error: '',
        qualityStatus: 'passed',
        qualityReasons: [],
        canEnterRender: true,
      })
      syncSegmentVideoOutput(project, shot, {
        status: 'done',
        error: undefined,
        taskId: ensuredOutput.taskId || shot.generatedTaskId,
        provider: ensuredOutput.provider || shot.generatedProvider,
        model: ensuredOutput.model || shot.generatedModel,
        localPath: ensuredOutput.localPath || ensuredOutput.videoPath || renderablePath,
        videoPath: ensuredOutput.videoPath || ensuredOutput.localPath || renderablePath,
        completedAt: ensuredOutput.completedAt || now(),
      })
      changed = true
      continue
    }
    const hasStaleFailure =
      String(shot.status || '').toLowerCase() === 'failed' ||
      String(shot.error || '').trim().length > 0 ||
      String(shot.qualityStatus || '').toLowerCase() === 'failed' ||
      (output ? String(output.status || '').toLowerCase() === 'failed' || String(output.error || '').trim().length > 0 : false)
    if (!hasStaleFailure) continue
    replaceProjectShot(project, shot.id, {
      generatedClipPath: renderablePath,
      generatedSource: shot.uploadedAssetPath ? shot.generatedSource : (shot.generatedSource || 'cloud'),
      generatedProvider: shot.generatedProvider || output?.provider,
      generatedModel: shot.generatedModel || output?.model,
      generatedTaskId: sanitizeVideoTaskId(shot.generatedTaskId || output?.taskId),
      status: 'done',
      error: '',
      qualityStatus: String(shot.qualityStatus || '').toLowerCase() === 'failed' ? 'passed' : shot.qualityStatus,
      qualityReasons: [],
      canEnterRender: true,
    })
    if (output) {
      syncSegmentVideoOutput(project, shot, {
        status: 'done',
        error: undefined,
        taskId: output.taskId || shot.generatedTaskId,
        provider: output.provider || shot.generatedProvider,
        model: output.model || shot.generatedModel,
        localPath: output.localPath || output.videoPath || renderablePath,
        videoPath: output.videoPath || output.localPath || renderablePath,
        completedAt: output.completedAt || now(),
      })
    }
    changed = true
  }
  if (!changed) return project
  project.lastError = ''
  setProjectErrorContext(project, null)
  return await cloneRepo.upsertProject(project)
}

export async function refreshGenerationQueueRuntime(projectId: string, activePatch?: Partial<NonNullable<CloneProject['generationQueue']>['runtime']>) {
  return await refreshGenerationQueueRuntimeBase({
    projectId,
    activePatch,
    getProject: (targetProjectId) => cloneRepo.getProject(targetProjectId),
    upsertProject: (project) => cloneRepo.upsertProject(project),
    summarizeVideoDispatchCounts: (project) =>
      summarizeVideoDispatchCounts({
        project,
        shots: projectBlueprintShots(project),
        resolveShotVideoOutput,
      }),
    computeGenerationQueueRuntimeSummary,
  })
}

export async function getReadonlyProjectWithRuntime(project: CloneProject) {
  const latest = (await cloneRepo.getProject(project.id)) || project
  ensureCloneFlowState(latest)
  const outputs = projectBlueprintShots(latest).map((shot) => resolveShotVideoOutput(latest, shot))
  const runtime = shotVideoOrchestrator.summarize(
    latest,
    outputs.map((item) => ({
      status: String(item.status || ''),
      taskId: item.taskId,
      videoUrl: item.videoUrl,
      videoPath: item.videoPath,
      localPath: item.localPath,
    })),
  )
  latest.generationQueue = {
    ...(latest.generationQueue || createCloneGenerationQueue(latest)),
    runtime,
  }
  return latest
}

export async function runVideoTaskPoolJob<T>(input: {
  pool: 'submit' | 'poll' | 'download'
  project: CloneProject
  shotId?: string
  taskId?: string
  worker: () => Promise<T>
}) {
  const entry = input.shotId
    ? shotVideoOrchestrator.begin({
        projectId: input.project.id,
        shotId: input.shotId,
        pool: input.pool,
        taskId: input.taskId,
      })
    : null
  try {
    return await runVideoTaskPoolJobBase({
      ...input,
      refreshGenerationQueueRuntime: ({ projectId, activePatch }) => refreshGenerationQueueRuntime(projectId, activePatch),
      getProject: (projectId) => cloneRepo.getProject(projectId),
    })
  } finally {
    if (entry) {
      shotVideoOrchestrator.finish({
        projectId: entry.projectId,
        shotId: entry.shotId,
        version: entry.version,
      })
    }
  }
}

export function buildPreflightIssues(shots: ShotSpec[], project?: CloneProject | null, options?: { allowMockCompose?: boolean }) {
  const issues: string[] = []
  const outputMap = getShotVideoOutputMap(project)
  for (const shot of shots) {
    const label = '分镜 #' + (Number(shot.index || 0) + 1)
    if (shot.cloneEligible === false) {
      if (!shot.locked && shot.replaceMode !== 'locked') issues.push(label + ': 已过滤但未跳过，' + (shot.filterReason || '该片段不适合真实商品复刻'))
      continue
    }
    if (shot.locked || shot.replaceMode === 'locked') continue
    const hasUpload = Boolean(shot.uploadedAssetPath)
    const effective = getEffectiveShotState(shot, outputMap.get(String(shot.id)))
    const cloudLikeShot = {
      ...shot,
      generatedClipPath: effective.generatedClipPath,
      generatedSource: effective.generatedSource as ShotSpec['generatedSource'],
      generatedProvider: effective.generatedProvider,
      generatedModel: effective.generatedModel,
      canEnterRender: effective.canEnterRender,
    }
    const hasCloud = isCloudGeneratedShot(cloudLikeShot)
    if (shot.status === 'failed') issues.push((label + ': generation failed ' + (shot.error || '')).trim())
    const allowMockCompose = Boolean(options?.allowMockCompose)
    if ((shot.isMock || shot.generatedSource === 'mock') && !allowMockCompose) {
      issues.push(label + ': mock output cannot be used for final composition')
    }
    if (!hasUpload && !hasCloud && !(allowMockCompose && Boolean(effective.generatedClipPath))) {
      issues.push(label + ': no renderable video is available')
    }
    if (effective.generatedClipPath && !hasCloud && !hasUpload && !allowMockCompose) {
      issues.push(label + ': the local file is not a verified AI output')
    }
    if (hasCloud && !effective.canEnterRender && !allowMockCompose) issues.push(label + ': the AI output did not pass the render gate')
  }
  return issues
}

export function patchShot(
  target: ShotSpec,
  patch: {
    sourceMode?: ShotSourceMode
    uploadedAssetIds?: string[]
    aiEnabled?: boolean
    promptOverrides?: Partial<ShotSpec['prompt']>
    reviewStatus?: CloneReviewStatus
  },
) {
  const sourceMode = patch.sourceMode ?? target.sourceMode
  const uploadedAssetIds = patch.uploadedAssetIds ?? target.uploadedAssetIds
  const aiEnabled = patch.aiEnabled ?? target.aiEnabled
  const prompt = patch.promptOverrides ? { ...target.prompt, ...patch.promptOverrides } : target.prompt
  const reviewStatus = patch.reviewStatus ?? target.reviewStatus
  return { ...target, sourceMode, uploadedAssetIds, aiEnabled, prompt, reviewStatus }
}

export function patchShotKeyframe(target: ShotSpec, which: 'start' | 'end', nextAsset: ShotKeyframeAsset): ShotSpec {
  const prev = target.keyframes ?? { styleHints: [], consistencyMode: 'soft' as const }
  if (which === 'start') return { ...target, keyframes: { ...prev, startFrame: nextAsset } }
  return { ...target, keyframes: { ...prev, endFrame: nextAsset } }
}

export function summarizeShotSources(shots: ShotSpec[]) {
  const pending = shots.filter((x) => x.sourceMode === 'pending').length
  const uploaded = shots.filter((x) => x.sourceMode === 'uploaded').length
  const ai = shots.filter((x) => x.sourceMode === 'ai').length
  return `U:${uploaded} AI:${ai} P:${pending}`
}

export function summarizeProviders(project: CloneProject) {
  const done = (project.aiTasks ?? []).filter((x) => x.status === 'done')
  if (!done.length) return 'manual'
  const seedance = done.filter((x) => x.provider === 'seedance').length
  const kling = done.filter((x) => x.provider === 'kling').length
  const grsai = done.filter((x) => x.provider === 'grsai').length
  return `seedance:${seedance},atlascloud:${kling},grsai:${grsai}`
}

export function buildSessionStats(session: ReplicaSession, reviewDecisions: Record<string, CloneReviewStatus>) {
  const resultList = Object.values(session.results)
  const total = session.taskIds.length
  const passed = resultList.filter((x) => x.status === 'passed').length
  const rejected = resultList.filter((x) => x.status === 'rejected').length
  const failed = resultList.filter((x) => x.status === 'failed').length
  const avgScore = resultList.length
    ? resultList.reduce((s, x) => s + Number(x.qualityScore || 0), 0) / resultList.length
    : 0
  let pending = 0
  let keep = 0
  let reject = 0
  for (const id of session.taskIds) {
    const r = reviewDecisions[id] ?? 'pending'
    if (r === 'keep') keep++
    else if (r === 'reject') reject++
    else pending++
  }
  return {
    qualityStats: {
      total,
      passed,
      rejected,
      failed,
      avgScore: Number(avgScore.toFixed(2)),
    },
    reviewStats: { pending, keep, reject },
  }
}

export function mapRoleToTemplateSegment(role?: ShotSpec['role']): string {
  if (role === 'hook') return 'hook'
  if (role === 'product_closeup') return 'show'
  if (role === 'model_scene') return 'scene'
  if (role === 'detail') return 'detail'
  if (role === 'price_offer') return 'offer'
  if (role === 'social_proof') return 'proof'
  if (role === 'cta') return 'cta'
  return 'show'
}

export function isCloudGeneratedShot(shot: ShotSpec) {
  const source = String(shot.generatedSource ?? '')
  const model = String(shot.generatedModel ?? '')
  return (
    Boolean(shot.generatedClipPath) &&
    source === 'cloud' &&
    !model.startsWith('mock-') &&
    model !== 'mock-i2v' &&
    model !== 'mock-image2video' &&
    model !== 'mock-reference'
  )
}

export function isCloudProviderResult(shot: ShotSpec) {
  const source = String(shot.generatedSource ?? '')
  const model = String(shot.generatedModel ?? '')
  return (
    source === 'cloud' &&
    !shot.isMock &&
    !model.startsWith('mock-') &&
    model !== 'mock-i2v' &&
    model !== 'mock-image2video' &&
    model !== 'mock-reference'
  )
}

export function mapCloneBlueprintToTemplate(item: CloneProject) {
  const blueprint = item.blueprint
  if (!blueprint) throw new Error('复刻项目或蓝图不存在')
  const structure = blueprint.shots
    .map((s) => mapRoleToTemplateSegment(s.role))
    .filter((x, idx, arr) => arr.indexOf(x) === idx)
  const total = Number(blueprint.totalDurationSec || 15)
  return {
    name: '复刻模板-' + item.referenceVideoName.replace(/\.[^.]+$/, ''),
    segmentSyncMode: 'fixed' as const,
    structure,
    totalDurationSec: { min: Math.max(6, Math.floor(total * 0.9)), max: Math.max(8, Math.ceil(total * 1.1)) },
    randomizeOrder: { mode: 'none' as const },
    transition: { enabled: true, pool: ['hardcut', 'fade'], durationSec: { min: 0.08, max: 0.2 } } as any,
    audio: { source: 'mute', ducking: { enabled: false, amountDb: 0 } },
    meta: {
      source: 'clone_blueprint' as const,
      cloneProjectId: item.id,
      hookType: blueprint.hookType,
      productCategory: blueprint.productCategory,
      rhythm: blueprint.rhythm,
      visualStyle: blueprint.visualStyle,
    },
  }
}

export function isRenderableShot(shot: ShotSpec) {
  if (shot.cloneEligible === false) return false
  if (shot.isMock || shot.generatedSource === 'mock' || shot.generatedSource === 'local') {
    return Boolean(String(shot.uploadedAssetPath || shot.generatedClipPath || '').trim())
  }
  if (shot.uploadedAssetPath) return true
  if (!isCloudGeneratedShot(shot)) return false
  return Boolean(shot.canEnterRender)
}

export function toRenderableShot(shot: ShotSpec, project?: CloneProject | null) {
  const output = getShotVideoOutputMap(project).get(String(shot.id))
  const effective = getEffectiveShotState(shot, output)
  return {
    ...shot,
    uploadedAssetPath: shot.uploadedAssetPath || effective.outputVideoPath || shot.generatedClipPath,
    generatedClipPath: effective.generatedClipPath || shot.generatedClipPath,
    generatedSource: (effective.generatedSource || shot.generatedSource) as ShotSpec['generatedSource'],
    generatedProvider: effective.generatedProvider || shot.generatedProvider,
    generatedModel: effective.generatedModel || shot.generatedModel,
    canEnterRender: effective.canEnterRender,
  } satisfies ShotSpec
}

export function assertShotEligibleForAi(shot: ShotSpec) {
  if (shot.cloneEligible === false) {
    throw new Error('分镜 #' + (Number(shot.index || 0) + 1) + ' 已过滤：' + (shot.filterReason || '该片段不适合参与真实商品复刻'))
  }
}

export function assertShotHasScriptPrompt(shot: ShotSpec) {
  if (Number(shot.scriptConfidence ?? 0) <= 0 && !String(shot.generationPrompt || '').trim()) {
    throw new Error('分镜 #' + (Number(shot.index || 0) + 1) + ' 脚本分析失败，可手动填写或重新分析后再生成')
  }
}

export function hasProductLock(shot: ShotSpec, refs?: string[]) {
  return Boolean(
    refs?.length ||
      shot.productReferenceImagePaths?.length ||
      shot.productMainImage ||
      String(shot.aiPrompt || '').includes('Product lock') ||
      String(shot.materialNeed || '').trim(),
  )
}

export function renderableShots(shots: ShotSpec[], project?: CloneProject | null) {
  return shots
    .map((x) => toRenderableShot(x, project))
    .filter((x) => x.cloneEligible !== false && isRenderableShot(x))
}

export function fallbackRenderableShots(shots: ShotSpec[], project?: CloneProject | null) {
  return shots
    .map((x) => toRenderableShot(x, project))
    .filter((x) => {
      if (x.cloneEligible === false) return false
      return Boolean(String(x.uploadedAssetPath || x.generatedClipPath || '').trim())
    })
}

export function mergeProductRefsIntoShot(shot: ShotSpec, refs: string[]): ShotSpec {
  const normalizedRefs = refs.map((x) => String(x || '').trim()).filter(Boolean)
  if (!normalizedRefs.length) return shot
  const productMainImage = shot.productMainImage || normalizedRefs[0]
  const inheritedDetails = shot.productDetailImages?.length ? shot.productDetailImages : normalizedRefs.slice(1, 4)
  return {
    ...shot,
    forceAi: true,
    productMainImage,
    productDetailImages: inheritedDetails,
    productReferenceImagePaths: Array.from(
      new Set([
        productMainImage,
        ...inheritedDetails,
        ...(shot.productUsageImages ?? []),
        ...(shot.styleReferenceImages ?? []),
        ...(shot.productReferenceImagePaths ?? []),
        ...normalizedRefs,
      ].filter(Boolean).map(String)),
    ),
  }
}

export function effectiveProjectProductRefs(project: CloneProject): string[] {
  const preferred = [
    ...analysisProductRefs(project),
  ]
  return Array.from(new Set(preferred.map((item) => String(item || '').trim()).filter(Boolean)))
}

export function collectProjectProductReferenceImages(project: CloneProject): string[] {
  const effectiveRefs = storyboardPrimaryProductRefs(project)
  if (effectiveRefs.length) return effectiveRefs
  const refs = new Set<string>()
  for (const item of project.baseBlueprint?.consistencyAssets?.productReferenceImages ?? []) {
    const text = String(item || '').trim()
    if (text) refs.add(text)
  }
  for (const item of project.blueprint?.consistencyAssets?.productReferenceImages ?? []) {
    const text = String(item || '').trim()
    if (text) refs.add(text)
  }
  for (const shot of projectBlueprintShots(project)) {
    for (const item of shot.productReferenceImagePaths ?? []) {
      const text = String(item || '').trim()
      if (text) refs.add(text)
    }
  }
  return Array.from(refs)
}

export async function assertCloudMotionVideo(filePath: string) {
  const meta = await probeMedia(filePath)
  const durationSec = Number(meta.durationSec || 0)
  const bitRate = Number(meta.bitRate || 0)
  if (durationSec <= 0.5) throw new Error('云端返回视频时长异常')
  if (bitRate > 0 && bitRate < 350000) {
    throw new Error('云端返回视频码率过低(' + Math.round(bitRate / 1000) + 'kbps)，疑似静态图/图片拼接')
  }

  await new Promise<void>((resolve, reject) => {
    let exe = ''
    try {
      exe = getFfmpegExecutable()
    } catch (e) {
      reject(e)
      return
    }
    const args = ['-hide_banner', '-i', filePath, '-vf', 'freezedetect=n=-55dB:d=0.8', '-an', '-f', 'null', '-']
    const child = spawnMedia(exe, args, { windowsHide: true })
    let stderr = ''
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString('utf8')
    })
    child.on('error', reject)
    child.on('close', () => {
      const freezes = [...stderr.matchAll(/freeze_duration:\s*([0-9.]+)/g)].map((m) => Number(m[1] || 0))
      const longestFreeze = freezes.length ? Math.max(...freezes) : stderr.includes('freeze_start') ? durationSec : 0
      if (longestFreeze >= Math.max(1.2, durationSec * 0.72)) {
        reject(new Error('云端返回视频几乎无运动，冻结 ' + longestFreeze.toFixed(2) + 's/' + durationSec.toFixed(2) + 's，疑似图片拼接'))
        return
      }
      resolve()
    })
  })
}

export async function patchShotRuntimeState(input: {
  project: CloneProject
  shotId: string
  patch: Partial<ShotSpec>
}) {
  if (!input.project.blueprint) return input.project
  input.project.blueprint = {
    ...input.project.blueprint,
    shots: input.project.blueprint.shots.map((s) => (s.id === input.shotId ? { ...s, ...input.patch } : s)),
  }
  input.project.baseBlueprint = input.project.baseBlueprint
    ? {
        ...input.project.baseBlueprint,
        shots: input.project.baseBlueprint.shots.map((s) => (s.id === input.shotId ? { ...s, ...input.patch } : s)),
      }
    : input.project.blueprint
  return await cloneRepo.upsertProject(input.project)
}

export function resolveShotVideoOutput(project: CloneProject, shot: ShotSpec): CloneShotVideoOutput {
  ensureCloneFlowState(project)
  const existing = project.shotVideoOutputs?.find((item) => item.shotId === shot.id)
  const existingStatus = String(existing?.status || '').trim().toLowerCase()
  const shotStatus = String(shot.status || '').trim().toLowerCase()
  const existingTaskId = String(existing?.taskId || '').trim()
  const shotTaskId = String(shot.generatedTaskId || '').trim()
  const resolvedTaskId = isStaleImageTaskId(existingTaskId)
    ? (isStaleImageTaskId(shotTaskId) ? undefined : shotTaskId || undefined)
    : existingTaskId || (isStaleImageTaskId(shotTaskId) ? undefined : shotTaskId || undefined)
  const existingHasLocalVideo = Boolean(String(existing?.videoPath || existing?.localPath || shot.generatedClipPath || '').trim())
  const hasActiveReplacementTask =
    !existingHasLocalVideo &&
    Boolean(resolvedTaskId) &&
    (isActiveShotVideoRemoteStatus(existingStatus || shotStatus) ||
      existingStatus === 'remote_succeeded_pending_download' ||
      existingStatus === 'downloading') &&
    (Boolean(existing?.previousTaskIds?.length) || Boolean((existing as any)?.submissionStartedAt) || Boolean((existing as any)?.submissionLockedUntil))
  const canHydrateFromShotClip =
    !hasActiveReplacementTask &&
    shotStatus !== 'generating' &&
    (!existing ||
      (!existing.videoPath &&
        !existing.localPath &&
        existingStatus !== 'submitting' &&
        existingStatus !== 'remote_pending' &&
        existingStatus !== 'remote_running' &&
        existingStatus !== 'remote_succeeded_pending_download' &&
        existingStatus !== 'downloading'))
  const resolvedProvider = looksLikeImageProvider(existing?.provider)
    ? (looksLikeImageProvider(shot.generatedProvider) ? undefined : shot.generatedProvider || undefined)
    : existing?.provider || (looksLikeImageProvider(shot.generatedProvider) ? undefined : shot.generatedProvider || undefined)
  const resolvedModel = looksLikeImageModel(existing?.model)
    ? (looksLikeImageModel(shot.generatedModel) ? undefined : shot.generatedModel || undefined)
    : existing?.model || (looksLikeImageModel(shot.generatedModel) ? undefined : shot.generatedModel || undefined)
  const resolvedVideoPath = hasActiveReplacementTask
    ? undefined
    : existing?.videoPath || (canHydrateFromShotClip ? shot.generatedClipPath : undefined) || undefined
  const resolvedLocalPath = hasActiveReplacementTask
    ? undefined
    : existing?.localPath || existing?.videoPath || (canHydrateFromShotClip ? shot.generatedClipPath : undefined) || undefined
  const hasResolvedLocalVideo = Boolean(String(resolvedVideoPath || resolvedLocalPath || '').trim())
  const resolvedStatus = hasActiveReplacementTask
    ? (
        existingStatus === 'remote_succeeded_pending_download'
          ? 'remote_succeeded_pending_download'
          : existingStatus === 'downloading'
            ? 'downloading'
            : existingStatus === 'remote_pending'
              ? 'remote_pending'
              : existingStatus === 'remote_running'
                ? 'remote_running'
                : existingStatus === 'submitting'
                  ? 'submitting'
                : shotStatus === 'generating'
                  ? 'remote_pending'
                  : 'remote_running'
      )
    : hasResolvedLocalVideo
      ? 'done'
      : existing?.status || (canHydrateFromShotClip && shot.generatedClipPath ? 'done' : 'idle')
  return {
    segmentId: existing?.segmentId || shot.id,
    index: Number(existing?.index ?? shot.index ?? 0),
    shotId: shot.id,
    source: existing?.source ?? 'generated',
    videoPath: resolvedVideoPath,
    localPath: resolvedLocalPath,
    videoUrl: existing?.videoUrl,
    taskId: resolvedTaskId,
    previousTaskIds: existing?.previousTaskIds ?? [],
    provider: resolvedProvider,
    model: resolvedModel,
    requestCapability: existing?.requestCapability,
    endpointStyle: existing?.endpointStyle,
    submissionFingerprint: existing?.submissionFingerprint,
    submissionStartedAt: existing?.submissionStartedAt,
    submissionLockedUntil: existing?.submissionLockedUntil,
    remoteStatus: existing?.remoteStatus,
    remoteRaw: existing?.remoteRaw,
    durationSec: existing?.durationSec || shot.generatedClipDurationSec || undefined,
    status: resolvedStatus,
    error: existing?.error || shot.error || undefined,
    retryCount: existing?.retryCount ?? Number(shot.retryCount ?? 0),
    createdAt: existing?.createdAt ?? now(),
    lastPollAt: existing?.lastPollAt,
    completedAt: existing?.completedAt,
    sourceEvent: existing?.sourceEvent,
    updatedAt: existing?.updatedAt ?? now(),
  }
}

export function syncSegmentVideoOutput(project: CloneProject, shot: ShotSpec, patch: Partial<CloneShotVideoOutput>) {
  const previous = resolveShotVideoOutput(project, shot)
  const previousStatus = String(previous.status || '').trim().toLowerCase()
  const incomingStatus = String(patch.status || '').trim().toLowerCase()
  const incomingSourceEvent = String(patch.sourceEvent || '').trim().toLowerCase()
  const hasExplicitTaskReset = Object.prototype.hasOwnProperty.call(patch, 'taskId') && patch.taskId === undefined
  const previousTaskId = sanitizeVideoTaskId(previous.taskId || shot.generatedTaskId)
  const incomingTaskId = sanitizeVideoTaskId(
    hasExplicitTaskReset ? undefined : Object.prototype.hasOwnProperty.call(patch, 'taskId') ? patch.taskId : previous.taskId || shot.generatedTaskId,
  )
  const explicitReset =
    hasExplicitTaskReset &&
    Object.prototype.hasOwnProperty.call(patch, 'videoPath') &&
    Object.prototype.hasOwnProperty.call(patch, 'localPath') &&
    patch.videoPath === undefined &&
    patch.localPath === undefined
  const previousHasVideo = Boolean(String(previous.videoPath || previous.localPath || '').trim())
  const incomingHasVideo = Boolean(String(patch.videoPath || patch.localPath || '').trim())
  const shouldInvalidatePreviousCompletedVideo =
    !incomingHasVideo &&
    isActiveShotVideoRemoteStatus(incomingStatus) &&
    (explicitReset ||
      (Boolean(incomingTaskId) && incomingTaskId !== previousTaskId) ||
      Boolean(patch.previousTaskIds?.length))
  const isForceRegenerateReplacement =
    Boolean(patch.previousTaskIds?.length) ||
    incomingSourceEvent === 'force_regenerate_reset' ||
    incomingSourceEvent === 'segment_submit_started' ||
    incomingSourceEvent === 'segment_submit_succeeded'
  const isStatusRegression =
    !isForceRegenerateReplacement &&
    !shouldInvalidatePreviousCompletedVideo &&
    !explicitReset &&
    (previousHasVideo || previousStatus === 'done' || previousStatus === 'downloading' || previousStatus === 'remote_succeeded_pending_download') &&
    !incomingHasVideo &&
    (incomingStatus === 'remote_running' || incomingStatus === 'submitting' || incomingStatus === 'remote_pending')
  const safePatch = isStatusRegression
    ? {
        ...patch,
        status: previousHasVideo || previousStatus === 'done' ? 'done' : previousStatus === 'remote_succeeded_pending_download' ? 'remote_succeeded_pending_download' : 'downloading',
        localPath: previous.localPath,
        videoPath: previous.videoPath,
        videoUrl: patch.videoUrl ?? previous.videoUrl,
      }
    : patch
  const hasLocalPath = Object.prototype.hasOwnProperty.call(patch, 'localPath')
  const hasVideoPath = Object.prototype.hasOwnProperty.call(patch, 'videoPath')
  const nextLocalPath = hasLocalPath
    ? safePatch.localPath
    : hasVideoPath
      ? safePatch.videoPath
      : shouldInvalidatePreviousCompletedVideo
        ? undefined
        : (previous.localPath || previous.videoPath)
  const nextVideoPath = hasVideoPath
    ? safePatch.videoPath
    : hasLocalPath
      ? safePatch.localPath
      : shouldInvalidatePreviousCompletedVideo
        ? undefined
        : previous.videoPath
  syncShotVideoOutput(project, {
    ...previous,
    ...safePatch,
    segmentId: safePatch.segmentId || previous.segmentId || shot.id,
    index: Number(safePatch.index ?? previous.index ?? shot.index ?? 0),
    shotId: shot.id,
    source: safePatch.source || previous.source || 'generated',
    taskId: incomingTaskId || undefined,
    localPath: nextLocalPath,
    videoPath: nextVideoPath,
    sourceEvent: String(safePatch.sourceEvent || previous.sourceEvent || 'unspecified').trim() || 'unspecified',
    updatedAt: now(),
  } as CloneShotVideoOutput)
}
