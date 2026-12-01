import { cloneRepo } from './repo'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { isLocalMockTestMode } from './providerHelpers'
import { buildPreflightIssues, renderableShots, fallbackRenderableShots, mapCloneBlueprintToTemplate, mapRoleToTemplateSegment, makeSessionOutputDir, summarizeShotSources, summarizeProviders, buildSessionStats } from './shotRuntime'
import { renderViralCloneBatch } from './renderViralCloneBatch'
import { patchWorkflowV2 } from './autoRunWorkflow'
import { createCloneGenerationQueue, pauseCloneGenerationQueue, resumeCloneGenerationQueue } from './cloud-queue'
import { templatesRepo } from '../templates/repo'
import { productsRepo } from '../products/repo'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { segmentKeyByPurpose, ensureDerivedTemplate, assessOutputQuality } from './assetMatching'
import { createBatchTasks } from '../tasks/createBatchTasks'
import { taskQueue } from '../tasks/queue'
import type { ReplicaSession, CloneReviewStatus } from './types'
import { now } from './serviceUtils'

export const cloneSessionMethods = {
  async renderPreview(input: { cloneProjectId: string; outputDir?: string; shotIds?: string[]; allowMockCompose?: boolean }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('澶嶅埢椤圭洰鎴栬摑鍥句笉瀛樺湪')
    const creds = await cloneRepo.getCredentials()
    const outDir = String(input.outputDir ?? '').trim() || join(getAppPaths().dataDir, 'viral-clone', item.id, 'outputs')
    const targetIds = new Set((input.shotIds ?? []).map((x) => String(x)).filter(Boolean))
    const scopedShots = targetIds.size ? item.blueprint.shots.filter((shot) => targetIds.has(String(shot.id))) : item.blueprint.shots
    const allowMockCompose = Boolean(input.allowMockCompose) || isLocalMockTestMode(creds)
    const issues = buildPreflightIssues(scopedShots, item, { allowMockCompose })
    if (issues.length) throw new Error('出片前检查失败：' + issues.slice(0, 8).join('；'))
    let shots = renderableShots(scopedShots, item)
    if (!shots.length) {
      shots = fallbackRenderableShots(scopedShots, item)
      console.log('[clone-debug] render-preview-fallback-renderable-shots', {
        cloneProjectId: item.id,
        scopedShotCount: scopedShots.length,
        fallbackCount: shots.length,
      })
    }
    if (!shots.length) throw new Error('没有可用于预览的分镜素材')
    const rendered = await renderViralCloneBatch({
      projectId: item.id,
      shots,
      outDir,
      count: 1,
      bgmPath: item.referenceVideoPath,
      maxRetry: item.policy.retries,
      allowMockSources: allowMockCompose,
    })
    return { output: rendered.outputs[0] ?? '', outputs: rendered.outputs, reportPath: rendered.reportPath ?? '' }
  },

  async renderBatch(input: { cloneProjectId: string; count: number; outputDir?: string; retryFailed?: boolean }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目或蓝图不存在')
    const creds = await cloneRepo.getCredentials()
    const outDir = String(input.outputDir ?? '').trim() || join(getAppPaths().dataDir, 'viral-clone', item.id, 'outputs')
    const issues = buildPreflightIssues(item.blueprint.shots, item, { allowMockCompose: isLocalMockTestMode(creds) })
    if (issues.length) throw new Error('出片前检查失败：' + issues.slice(0, 10).join('；'))
    let shots = renderableShots(item.blueprint.shots, item)
    if (!shots.length) {
      shots = fallbackRenderableShots(item.blueprint.shots, item)
      console.log('[clone-debug] render-batch-fallback-renderable-shots', {
        cloneProjectId: item.id,
        scopedShotCount: item.blueprint.shots.length,
        fallbackCount: shots.length,
      })
    }
    const mergedShots = shots.sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
    if (!mergedShots.length) throw new Error('没有可用于批量生成的分镜素材')
    const rendered = await renderViralCloneBatch({
      projectId: item.id,
      shots: mergedShots,
      outDir,
      count: Math.max(1, Math.floor(Number(input.count) || 1)),
      bgmPath: item.referenceVideoPath,
      maxRetry: input.retryFailed ? Math.max(1, item.policy.retries) : 0,
    })
    item.outputDir = outDir
    item.status = 'ready_for_review'
    patchWorkflowV2(item, 'final_compose', 'final_compose', 'done')
    await cloneRepo.upsertProject(item)
    return rendered
  },

  async getGenerationQueue(input: { cloneProjectId: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('复刻项目不存在')
    return createCloneGenerationQueue(item)
  },

  async pauseGenerationQueue(input: { cloneProjectId: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('复刻项目不存在')
    pauseCloneGenerationQueue(item)
    await cloneRepo.upsertProject(item)
    return item.generationQueue
  },

  async resumeGenerationQueue(input: { cloneProjectId: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('复刻项目不存在')
    resumeCloneGenerationQueue(item)
    await cloneRepo.upsertProject(item)
    return item.generationQueue
  },

  async saveCloneTemplate(input: { cloneProjectId: string; name?: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('澶嶅埢椤圭洰鎴栬摑鍥句笉瀛樺湪')
    const created = await templatesRepo.upsert({
      ...mapCloneBlueprintToTemplate(item),
      name: String(input.name ?? '').trim() || mapCloneBlueprintToTemplate(item).name,
    } as any)
    item.templateId = created.id
    await cloneRepo.upsertProject(item)
    return { templateId: created.id, templateName: created.name }
  },

  async convertToNormalTemplate(input: { cloneProjectId: string; name?: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('复刻项目或蓝图不存在')
    const segmentDurationSec: Record<string, { min: number; max: number }> = {}
    const structure: string[] = []
    for (const shot of item.blueprint.shots) {
      const seg = mapRoleToTemplateSegment(shot.role)
      if (!structure.includes(seg)) structure.push(seg)
      const dur = Number(shot.durationSec || 1.5)
      const existing = segmentDurationSec[seg]
      if (!existing) segmentDurationSec[seg] = { min: Math.max(0.8, dur * 0.9), max: Math.max(1.0, dur * 1.1) }
      else segmentDurationSec[seg] = { min: Math.min(existing.min, dur * 0.9), max: Math.max(existing.max, dur * 1.1) }
    }
    const total = Number(item.blueprint.totalDurationSec || 15)
    const converted = await templatesRepo.upsert({
      name: String(input.name ?? '').trim() || '普通模板-' + item.referenceVideoName.replace(/\.[^.]+$/, ''),
      segmentSyncMode: 'fixed',
      structure,
      totalDurationSec: { min: Math.max(6, Math.floor(total * 0.9)), max: Math.max(8, Math.ceil(total * 1.1)) },
      segmentDurationSec,
      transition: { enabled: true, pool: ['hardcut', 'fade'], durationSec: { min: 0.08, max: 0.2 } } as any,
      randomizeOrder: { mode: 'none' },
      audio: { source: 'mute', ducking: { enabled: false, amountDb: 0 } },
    } as any)
    item.templateId = converted.id
    await cloneRepo.upsertProject(item)
    return { templateId: converted.id, templateName: converted.name }
  },

  async createSession(input: {
    cloneProjectId: string
    targetProductId: string
    count: number
    outputDir?: string
    qualityProfile?: 'high'
    variantStrength?: 'low' | 'medium' | 'high'
    pipelineMode?: 'keyframe_then_video'
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item || !item.blueprint) throw new Error('澶嶅埢椤圭洰鎴栬摑鍥句笉瀛樺湪')
    const targetProduct = (await productsRepo.list()).find((x) => x.id === input.targetProductId)
    if (!targetProduct) throw new Error('目标商品不存在')

    const count = Math.max(1, Math.floor(Number(input.count) || 1))
    const sessionId = randomUUID()
    const outDir = makeSessionOutputDir(item.id, sessionId, input.outputDir || item.outputDir)
    await mkdir(outDir, { recursive: true })

    const missingShots: string[] = []
    for (const shot of item.blueprint.shots) {
      const seg = segmentKeyByPurpose(shot.purpose)
      const hasSegAsset = (targetProduct.assets[seg] ?? []).length > 0
      if (!hasSegAsset && !shot.aiEnabled) missingShots.push(shot.id)
    }
    if (missingShots.length) {
      throw new Error('目标产品素材不足，缺少分镜：' + missingShots.join(', '))
    }

    const template = await ensureDerivedTemplate({
      project: item,
      sessionId,
      count,
      variantStrength: input.variantStrength ?? item.defaultGenerationPolicy?.variantStrength ?? 'medium',
    })

    const built = await createBatchTasks({
      productId: targetProduct.id,
      templateId: template.id,
      count,
      outDir,
    })
    for (const t of built.tasks) taskQueue.enqueue(t)
    const taskIds = built.tasks.map((x: any) => String(x.id))
    const session: ReplicaSession = {
      sessionId,
      cloneProjectId: item.id,
      targetProductId: targetProduct.id,
      outputDir: outDir,
      qualityProfile: 'high',
      derivedTemplateId: template.id,
      taskIds,
      qualityStats: { total: taskIds.length, passed: 0, rejected: 0, failed: 0, avgScore: 0 },
      reviewStats: { pending: taskIds.length, keep: 0, reject: 0 },
      pipelineStats: { keyframePassRate: 0, shotPassRate: 0, regenCount: 0 },
      results: {},
      createdAt: now(),
      updatedAt: now(),
    }
    item.sessions = [...(item.sessions ?? []), session]
    item.outputDir = String(input.outputDir ?? '').trim() || item.outputDir
    item.status = 'generating'
    item.defaultGenerationPolicy = {
      qualityProfile: 'high',
      variantStrength: input.variantStrength ?? item.defaultGenerationPolicy?.variantStrength ?? 'medium',
    }
    const saved = await cloneRepo.upsertProject(item)
    return { project: saved, session, enqueueMeta: built.meta }
  },

  async listSessionResults(input: {
    cloneProjectId: string
    sessionId?: string
    filters?: { status?: Array<'pending' | 'passed' | 'rejected' | 'failed'>; onlyLowScore?: boolean; targetProductId?: string }
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('复刻项目不存在')
    const tasks = await taskQueue.list()
    const bp = item.baseBlueprint ?? item.blueprint
    const expectedDur = Number(bp?.totalDurationSec ?? 15)
    const sourceSummary = summarizeShotSources(bp?.shots ?? [])
    const providerSummary = summarizeProviders(item)
    const sessions = (item.sessions ?? []).filter((s) => {
      if (input.sessionId && s.sessionId !== input.sessionId) return false
      if (input.filters?.targetProductId && s.targetProductId !== input.filters.targetProductId) return false
      return true
    })

    for (const session of sessions) {
      for (const taskId of session.taskIds) {
        const task = tasks.find((x) => String(x.id) === taskId)
        if (!task) continue
        const existing = session.results[taskId]
        if (task.status !== 'done') {
          session.results[taskId] = existing ?? {
            taskId,
            status: 'pending',
            qualityScore: 0,
            reasons: [],
            shotSourceSummary: sourceSummary,
            providerSummary,
            checkedAt: now(),
          }
          continue
        }
        if (existing && existing.status !== 'pending') continue
        try {
          const quality = await assessOutputQuality({
            outPath: String(task.outPath),
            expectedDurationSec: expectedDur,
            gate: item.policy.qualityGate,
          })
          session.results[taskId] = {
            taskId,
            status: quality.passed ? 'passed' : 'rejected',
            qualityScore: quality.score,
            reasons: quality.reasons,
            shotSourceSummary: sourceSummary,
            providerSummary,
            checkedAt: now(),
          }
        } catch (e: any) {
          session.results[taskId] = {
            taskId,
            status: 'failed',
            qualityScore: 0,
            reasons: [String(e?.message ?? e)],
            shotSourceSummary: sourceSummary,
            providerSummary,
            checkedAt: now(),
          }
        }
      }
      const stats = buildSessionStats(session, item.reviewDecisions ?? {})
      session.qualityStats = stats.qualityStats
      session.reviewStats = stats.reviewStats
      const allShots = bp?.shots ?? []
      const kfReady = allShots.filter((s) => s.keyframes?.startFrame && s.keyframes?.endFrame).length
      const shotReady = allShots.filter((s) => s.aiGeneratedAssetId || s.sourceMode === 'uploaded').length
      const denom = Math.max(1, allShots.length)
      session.pipelineStats = {
        keyframePassRate: Number((kfReady / denom).toFixed(2)),
        shotPassRate: Number((shotReady / denom).toFixed(2)),
        regenCount: (item.aiTasks ?? []).filter((t) => t.taskType === 'keyframe_start' || t.taskType === 'keyframe_end').length,
      }
      session.updatedAt = now()
    }

    item.sessions = item.sessions.map((x) => sessions.find((s) => s.sessionId === x.sessionId) ?? x)
    if (sessions.some((s) => s.qualityStats.total > 0)) item.status = 'ready_for_review'
    await cloneRepo.upsertProject(item)

    const statuses = new Set(input.filters?.status ?? [])
    const rows = sessions.flatMap((s) =>
      s.taskIds.map((taskId) => {
        const t = tasks.find((x) => String(x.id) === taskId)
        const result = s.results[taskId]
        return {
          sessionId: s.sessionId,
          targetProductId: s.targetProductId,
          ...(result ?? {
            status: 'pending',
            qualityScore: 0,
            reasons: [],
            shotSourceSummary: sourceSummary,
            providerSummary,
            checkedAt: now(),
          }),
          taskId: result?.taskId ?? taskId,
          outPath: String(t?.outPath ?? ''),
          taskStatus: String(t?.status ?? 'queued'),
          progress: Number(t?.progress ?? 0),
          reviewStatus: (item.reviewDecisions?.[taskId] ?? 'pending') as CloneReviewStatus,
        }
      }),
    )
    const filteredRows = rows.filter((x) => {
      if (statuses.size && !statuses.has(x.status as any)) return false
      if (input.filters?.onlyLowScore && Number(x.qualityScore || 0) >= 70) return false
      return true
    })
    return { project: item, sessions: item.sessions, results: filteredRows }
  },

  async updateSessionReview(input: {
    cloneProjectId: string
    taskId: string
    reviewStatus: CloneReviewStatus
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('复刻项目不存在')
    item.reviewDecisions = {
      ...(item.reviewDecisions ?? {}),
      [String(input.taskId)]: input.reviewStatus,
    }
    for (const s of item.sessions ?? []) {
      const stats = buildSessionStats(s, item.reviewDecisions)
      s.reviewStats = stats.reviewStats
      s.updatedAt = now()
    }
    return await cloneRepo.upsertProject(item)
  },

  // Legacy compatibility
  async createReplicas(input: {
    cloneProjectId: string
    count: number
    outputDir?: string
    reviewMode?: 'manual'
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('复刻项目不存在')
    const fallbackProductId = item.sessions?.[item.sessions.length - 1]?.targetProductId
    const targetProductId = fallbackProductId || item.productId
    if (!targetProductId) throw new Error('请先选择目标产品并使用 createSession')
    return await this.createSession({
      cloneProjectId: input.cloneProjectId,
      targetProductId,
      count: input.count,
      outputDir: input.outputDir,
      qualityProfile: 'high',
      variantStrength: item.defaultGenerationPolicy?.variantStrength ?? 'medium',
    })
  },

  async updateReplicaReview(input: {
    cloneProjectId: string
    taskId: string
    reviewStatus: CloneReviewStatus
  }) {
    return await this.updateSessionReview(input)
  },
}
