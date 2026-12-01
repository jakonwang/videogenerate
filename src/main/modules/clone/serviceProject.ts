import type { CloneLocale, CloneRunMode, ModelCredentials, CloneWorkflowV2Step } from './types'
import { cloneRepo } from './repo'
import { normalizeRunMode, buildProjectSummary, pipelineStatusFromProject } from './projectSummary'
import { join, basename } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { defaultWorkflowV2, ensureCloneFlowState, syncFinalCompose } from './autoRunWorkflow'
import { existsSync } from 'node:fs'
import { collectVariantAvoidScripts } from './scriptVariants'
import { now, fileExists, ensureUniqueExportPath } from './serviceUtils'
import { webPlatformRepo } from '../web-platform/repo'
import { createBatchSubtitleJob, runBatchSubtitleJob } from '../web-platform/batchSubtitle'
import { rm, mkdir, copyFile } from 'node:fs/promises'
import { queryGrsCredits } from './grsai'
import { cloneProjectWorkspaceService, ensureVideoCoverImage, CLONE_SUBTITLE_USER_ID, clearProjectRuntimeState } from './service'

export const cloneProjectMethods = {
  async createDraftProject(input?: { locale?: CloneLocale; strength?: 'structure'; title?: string; description?: string; runMode?: CloneRunMode }) {
    const locale: CloneLocale = input?.locale === 'zh-CN' ? 'zh-CN' : 'vi-VN'
    const project = await cloneRepo.createProject({
      locale,
      strength: input?.strength ?? 'structure',
      runMode: normalizeRunMode(input?.runMode),
      referenceVideoPath: '',
      referenceVideoName: '',
      title: input?.title,
      description: input?.description,
    })
    project.outputDir = join(getAppPaths().dataDir, 'viral-clone', project.id, 'outputs')
    project.workflowV2 = defaultWorkflowV2()
    const saved = await cloneRepo.upsertProject(project)
    return {
      project: saved,
      summary: buildProjectSummary(saved),
    }
  },

  /**
   * A new draft that re-runs a sales-proven project's recipe: same reference video, with the scripts
   * already produced from it (by the source and its earlier variants) recorded so script generation
   * takes a different angle. The reference is re-analysed by the normal flow, so no generated state
   * of the source project is carried over.
   */
  async createVariantDraftFromProject(input: { sourceProjectId: string; title?: string }) {
    const sourceProjectId = String(input?.sourceProjectId || '').trim()
    const source = sourceProjectId ? await cloneRepo.getProject(sourceProjectId) : null
    if (!source) throw new Error('来源复刻项目不存在')
    const referenceVideoPath = String(source.referenceVideoPath || '').trim()
    if (!referenceVideoPath || !existsSync(referenceVideoPath)) throw new Error('来源复刻项目的参考视频已不存在，无法生成变体')
    const siblings = (await cloneRepo.listProjects()).filter((item) => item.variantOf?.projectId === source.id)
    const avoidScripts = collectVariantAvoidScripts([source, ...siblings])
    const sourceTitle = String(source.title || '').trim() || source.referenceVideoName || source.id.slice(0, 6)
    const draft = await this.createDraftProject({
      locale: source.locale,
      runMode: 'auto',
      title: String(input?.title || '').trim() || `${sourceTitle} · 变体 ${siblings.length + 1}`,
    })
    const project = draft.project
    project.referenceVideoPath = referenceVideoPath
    project.referenceVideoName = source.referenceVideoName || basename(referenceVideoPath)
    project.variantOf = { projectId: source.id, title: sourceTitle, avoidScripts }
    const saved = await cloneRepo.upsertProject(project)
    return {
      project: saved,
      summary: buildProjectSummary(saved),
      productId: String((source as any).productId || '').trim() || undefined,
      selectedModelIdentityId: String(source.selectedModelIdentityId || '').trim() || undefined,
    }
  },

  async getProject(input: { cloneProjectId: string }) {
    return await cloneProjectWorkspaceService.getProject(input)
  },

  async updateProjectMeta(input: { cloneProjectId: string; title?: string; description?: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('复刻项目不存在')
    item.title = String(input.title ?? item.title ?? '').trim() || item.title
    item.description = String(input.description ?? item.description ?? '').trim() || undefined
    const saved = await cloneRepo.upsertProject(item)
    return {
      project: saved,
      summary: buildProjectSummary(saved),
    }
  },

  async applySubtitleVideoToProject(input: {
    cloneProjectId: string
    subtitleVideoPath: string
    subtitleCoverImagePath?: string
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('复刻项目不存在')
    const subtitleVideoPath = String(input.subtitleVideoPath || '').trim()
    if (!subtitleVideoPath) throw new Error('字幕视频不存在')
    if (!existsSync(subtitleVideoPath)) throw new Error('字幕视频文件不存在')
    ensureCloneFlowState(item)
    const currentOutputPath = String(item.finalCompose?.outputPath || '').trim()
    if (!currentOutputPath) throw new Error('当前项目还没有可替换的成片')
    const currentCoverImagePath = String(item.finalCompose?.coverImagePath || '').trim() || undefined
    const previousOverlay = item.finalCompose?.subtitleOverlay
    const originalOutputPath =
      previousOverlay?.active && previousOverlay.originalOutputPath
        ? String(previousOverlay.originalOutputPath || '').trim()
        : currentOutputPath
    const originalCoverImagePath =
      previousOverlay?.active && previousOverlay.originalCoverImagePath
        ? String(previousOverlay.originalCoverImagePath || '').trim() || undefined
        : currentCoverImagePath
    const subtitleCoverImagePath =
      String(input.subtitleCoverImagePath || '').trim() || (await ensureVideoCoverImage(subtitleVideoPath))
    syncFinalCompose(item, {
      status: 'done',
      outputPath: subtitleVideoPath,
      coverImagePath: subtitleCoverImagePath,
      error: undefined,
    })
    if (!item.finalCompose) {
      throw new Error('当前项目成片状态异常')
    }
    item.finalCompose.subtitleOverlay = {
      active: true,
      originalOutputPath,
      originalCoverImagePath,
      subtitleOutputPath: subtitleVideoPath,
      subtitleCoverImagePath,
      appliedAt: now(),
    }
    const saved = await cloneRepo.upsertProject(item)
    return {
      project: saved,
      summary: buildProjectSummary(saved),
    }
  },

  async generateSubtitleVideosForProjects(input: {
    name: string
    sourceItems: Array<{
      id: string
      sourceType: 'upload' | 'clone_final'
      sourceVideoPath: string
      sourceProjectId?: string
      sourceProjectTitle?: string
      fileName: string
      coverImagePath?: string
    }>
    subtitleMode?: 'static_title' | 'timed_caption' | 'hybrid'
    subtitleSource?: 'whisper_compatible' | 'manual'
    exportEngine?: 'capcut_mate' | 'ass_fallback'
    titleRenderMode?: 'overlay_image' | 'ass_text'
    titleConfig?: {
      strategy?: 'single_for_all' | 'random_pool'
      singleText?: string
      titlePool?: string[]
    }
    titleItems?: Array<{ sourceItemId: string; text: string; updatedAt: number }>
    overlayImageConfig?: {
      canvasWidth?: number
      canvasHeight?: number
      fontName?: string
      fontSize?: number
      fontColor?: string
      strokeColor?: string
      strokeWidth?: number
      shadowColor?: string
      shadowBlur?: number
      position?: 'top' | 'center' | 'bottom'
      safeMargin?: number
      textAlign?: 'left' | 'center' | 'right'
      maxLines?: number
      maxWidthRatio?: number
      lineGap?: number
      bottomMargin?: number
    }
    captionStyle?: {
      fontName?: string
      fontSize?: number
      fontColor?: string
      strokeColor?: string
      strokeWidth?: number
      shadowColor?: string
      shadowBlur?: number
      position?: 'top' | 'center' | 'bottom'
      safeMargin?: number
      textAlign?: 'left' | 'center' | 'right'
      maxLines?: number
      maxWidthRatio?: number
      lineGap?: number
      bottomMargin?: number
    }
    layoutPolicy?: {
      maxLines?: number
      maxWidthRatio?: number
      reflowStrategy?: 'balanced' | 'punctuation'
      avoidPosition?: 'auto' | 'top' | 'bottom'
    }
  }) {
    const plugin = await webPlatformRepo.ensurePluginRecord(CLONE_SUBTITLE_USER_ID, 'video-batch-subtitle')
    if (plugin.status !== 'installed' || plugin.runtimeState !== 'enabled') {
      await webPlatformRepo.upsertPluginRecord({
        ...plugin,
        status: 'installed',
        runtimeState: 'enabled',
      })
    }
    const job = await createBatchSubtitleJob({
      userId: CLONE_SUBTITLE_USER_ID,
      name: input.name,
      sourceItems: input.sourceItems,
      subtitleMode: input.subtitleMode,
      subtitleSource: input.subtitleSource,
      exportEngine: input.exportEngine,
      titleRenderMode: input.titleRenderMode,
      titleConfig: input.titleConfig,
      titleItems: input.titleItems,
      overlayImageConfig: input.overlayImageConfig,
      captionStyle: input.captionStyle,
      layoutPolicy: input.layoutPolicy,
    })
    return await runBatchSubtitleJob({ userId: CLONE_SUBTITLE_USER_ID, jobId: job.id })
  },

  async revertSubtitleVideoFromProject(input: { cloneProjectId: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('复刻项目不存在')
    ensureCloneFlowState(item)
    const overlay = item.finalCompose?.subtitleOverlay
    if (!overlay?.active) throw new Error('当前项目没有可回退的字幕视频')
    const subtitleVideoPath = String(overlay.subtitleOutputPath || '').trim()
    const subtitleCoverImagePath = String(overlay.subtitleCoverImagePath || '').trim()
    syncFinalCompose(item, {
      status: 'done',
      outputPath: String(overlay.originalOutputPath || '').trim() || undefined,
      coverImagePath: String(overlay.originalCoverImagePath || '').trim() || undefined,
      error: undefined,
    })
    if (item.finalCompose) {
      item.finalCompose.subtitleOverlay = undefined
    }
    const saved = await cloneRepo.upsertProject(item)
    if (subtitleVideoPath) {
      await rm(subtitleVideoPath, { force: true }).catch(() => undefined)
    }
    if (subtitleCoverImagePath) {
      await rm(subtitleCoverImagePath, { force: true }).catch(() => undefined)
    }
    return {
      project: saved,
      summary: buildProjectSummary(saved),
    }
  },

  async updateProjectRenderHints(input: {
    cloneProjectId: string
    aspectRatio?: '9:16' | '16:9'
    resolution?: '720x1280' | '1280x720' | '1080x1920' | '1920x1080'
  }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('Project not found')
    if (!item.blueprint) throw new Error('Blueprint is not ready')
    const nextAspectRatio = input.aspectRatio === '16:9' ? '16:9' : '9:16'
    const nextResolution =
      input.resolution === '1280x720' ||
      input.resolution === '720x1280' ||
      input.resolution === '1920x1080' ||
      input.resolution === '1080x1920'
        ? input.resolution
        : nextAspectRatio === '16:9'
          ? '1280x720'
          : '1080x1920'
    item.blueprint = {
      ...item.blueprint,
      renderHints: {
        aspectRatio: nextAspectRatio,
        resolution: nextResolution,
        pacing: item.blueprint.renderHints?.pacing === 'slow' || item.blueprint.renderHints?.pacing === 'medium' ? item.blueprint.renderHints.pacing : 'fast',
        bgmMood: String(item.blueprint.renderHints?.bgmMood || '').trim(),
        ttsStyle: String(item.blueprint.renderHints?.ttsStyle || '').trim(),
      },
    }
    const saved = await cloneRepo.upsertProject(item)
    return {
      project: saved,
      summary: buildProjectSummary(saved),
    }
  },

  async listCloneGroups() {
    const groups = await cloneRepo.listProjectGroups()
    const summaries = await cloneRepo.listProjects()
    const countByGroupId = new Map<string, number>()
    let ungroupedCount = 0
    for (const project of summaries) {
      const groupId = String(project.groupId || '').trim()
      if (!groupId) {
        ungroupedCount += 1
        continue
      }
      countByGroupId.set(groupId, Number(countByGroupId.get(groupId) || 0) + 1)
    }
    return groups.map((group) => ({
      ...group,
      taskCount: Number(countByGroupId.get(group.id) || 0),
    })).concat([
      {
        id: '__ungrouped__',
        name: '未分组',
        createdAt: 0,
        updatedAt: 0,
        sortOrder: -1,
        taskCount: ungroupedCount,
      },
    ])
  },

  async createCloneGroup(input: { name: string }) {
    const name = String(input.name || '').trim()
    if (!name) throw new Error('请输入分组名称')
    const existing = await cloneRepo.listProjectGroups()
    if (existing.some((item) => String(item.name || '').trim() === name)) {
      throw new Error('分组名称已存在')
    }
    return await cloneRepo.createProjectGroup({ name })
  },

  async renameCloneGroup(input: { groupId: string; name: string }) {
    const groupId = String(input.groupId || '').trim()
    const name = String(input.name || '').trim()
    if (!groupId) throw new Error('分组不存在')
    if (!name) throw new Error('请输入分组名称')
    const current = await cloneRepo.getProjectGroup(groupId)
    if (!current) throw new Error('分组不存在')
    const existing = await cloneRepo.listProjectGroups()
    if (existing.some((item) => item.id !== groupId && String(item.name || '').trim() === name)) {
      throw new Error('分组名称已存在')
    }
    return await cloneRepo.upsertProjectGroup({ ...current, name })
  },

  async removeCloneGroup(input: { groupId: string }) {
    const groupId = String(input.groupId || '').trim()
    if (!groupId) throw new Error('分组不存在')
    const current = await cloneRepo.getProjectGroup(groupId)
    if (!current) throw new Error('分组不存在')
    return await cloneRepo.removeProjectGroup(groupId)
  },

  async assignCloneProjectsToGroup(input: { cloneProjectIds: string[]; groupId?: string }) {
    const cloneProjectIds = Array.isArray(input.cloneProjectIds)
      ? Array.from(new Set(input.cloneProjectIds.map((item) => String(item || '').trim()).filter(Boolean)))
      : []
    if (!cloneProjectIds.length) throw new Error('请选择要移动的任务')
    const groupId = String(input.groupId || '').trim() || undefined
    const group = groupId ? await cloneRepo.getProjectGroup(groupId) : null
    if (groupId && !group) throw new Error('目标分组不存在')
    const updated: Array<{ project: any; summary: any }> = []
    for (const cloneProjectId of cloneProjectIds) {
      const project = await cloneRepo.getProject(cloneProjectId)
      if (!project) continue
      project.groupId = group?.id
      project.groupName = group?.name
      const saved = await cloneRepo.upsertProject(project)
      updated.push({ project: saved, summary: buildProjectSummary(saved) })
    }
    return {
      group: group ?? undefined,
      updated,
    }
  },

  async bindProjectReferenceVideo(input: { cloneProjectId: string; videoPath: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('复刻项目不存在')
    const videoPath = String(input.videoPath || '').trim()
    if (!videoPath) throw new Error('请先选择参考视频')
    item.referenceVideoPath = videoPath
    item.referenceVideoName = basename(videoPath)
    const saved = await cloneRepo.upsertProject(item)
    return {
      project: saved,
      summary: buildProjectSummary(saved),
    }
  },

  async getProjectSummary(input: { cloneProjectId: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('复刻项目不存在')
    return buildProjectSummary(item)
  },

  async getClonePipelineStatus(input: { cloneProjectId: string }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('复刻项目不存在')
    return pipelineStatusFromProject(item)
  },

    async listProjects() {
      return await cloneProjectWorkspaceService.listProjects()
    },

  async listProjectSummaries(input?: { query?: string; status?: string; archived?: boolean }) {
    return await cloneProjectWorkspaceService.listProjectSummaries(input)
  },

  async exportFinalVideos(input: { cloneProjectIds: string[]; outputDir: string }) {
    const cloneProjectIds = Array.isArray(input.cloneProjectIds)
      ? input.cloneProjectIds.map((item) => String(item || '').trim()).filter(Boolean)
      : []
    const outputDir = String(input.outputDir || '').trim()
    if (!cloneProjectIds.length) throw new Error('请选择至少一个任务')
    if (!outputDir) throw new Error('导出目录不能为空')

    await mkdir(outputDir, { recursive: true })

    const exported: Array<{ cloneProjectId: string; title: string; sourcePath: string; targetPath: string }> = []
    const skipped: Array<{ cloneProjectId: string; title: string; reason: string }> = []

    for (const cloneProjectId of cloneProjectIds) {
      const project = await cloneRepo.getProject(cloneProjectId)
      if (!project) {
        skipped.push({ cloneProjectId, title: cloneProjectId, reason: '任务不存在' })
        continue
      }

      const sourcePath = String(project.finalCompose?.outputPath || '').trim()
      if (!sourcePath) {
        skipped.push({ cloneProjectId, title: project.title || cloneProjectId, reason: '暂无成片可导出' })
        continue
      }
      if (!(await fileExists(sourcePath))) {
        skipped.push({ cloneProjectId, title: project.title || cloneProjectId, reason: '成片文件不存在' })
        continue
      }

      const targetPath = await ensureUniqueExportPath(outputDir, basename(sourcePath))
      await copyFile(sourcePath, targetPath)
      exported.push({
        cloneProjectId,
        title: project.title || cloneProjectId,
        sourcePath,
        targetPath,
      })
    }

    return {
      outputDir,
      exported,
      skipped,
      total: cloneProjectIds.length,
    }
  },

  async removeProject(input: { cloneProjectId: string; force?: boolean }) {
    const projectId = String(input.cloneProjectId || '').trim()
    if (!projectId) throw new Error('cloneProjectId is required')
    if (input.force) {
      clearProjectRuntimeState(projectId)
    }
    return await cloneRepo.removeProject(projectId)
  },

  async getModelCredentials() {
    return await cloneRepo.getCredentials()
  },

  async setModelCredentials(input: ModelCredentials) {
    return await cloneRepo.setCredentials(input)
  },

  async getRuntimeOptions() {
    return await cloneRepo.getRuntimeOptions()
  },

  async setRuntimeOptions(input: { storyboardFrameConcurrency?: number; globalStoryboardFrameConcurrency?: number }) {
    return await cloneRepo.setRuntimeOptions(input)
  },

  async getGrsAiCredits() {
    const creds = await cloneRepo.getCredentials()
    return await queryGrsCredits(creds)
  },

  async updateProjectWorkflowStep(input: { cloneProjectId: string; currentStep: CloneWorkflowV2Step }) {
    const item = await cloneRepo.getProject(input.cloneProjectId)
    if (!item) throw new Error('复刻项目不存在')
    const workflow = item.workflowV2 ?? defaultWorkflowV2()
    item.workflowV2 = {
      ...workflow,
      currentStep: input.currentStep,
      stepStatus: {
        ...workflow.stepStatus,
        [input.currentStep]: {
          ...workflow.stepStatus[input.currentStep],
          updatedAt: now(),
        },
      },
      updatedAt: now(),
    }
    return await cloneRepo.upsertProject(item)
  },
}
