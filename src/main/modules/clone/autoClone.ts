/**
 * 无人值守复刻：给一条参考视频（或已有的复刻项目）+ 商品，从头跑到成片，中途不停下来等人挑。
 *
 *   建项目 / 复用项目 → 绑参考视频、商品 → 分析 → 出脚本（自动挑首选）→ 定妆图（自动挑模特）
 *   → 出分镜图 → 出分镜视频 → 合成成片
 *
 * 真正干活的还是复刻现有的自动流程（cloneService.autoRunCloneToStoryboardVideos / autoRunCloneToFinalGate），
 * 脚本、模特自动挑选沿用它；带 autoQuality 跑时，它的出图一段改走 generateProjectFramesAuto（贴真实商品 + 出图质检），
 * 出视频一段改走 cloneService.generateProjectVideosAuto（等视频出完、视频质检、不合格自动重新生成），都完了才进合成。
 * 这里只负责：防重入、总超时与卡住检测、失败自动重跑一次、把结果整理成普通用户看得懂的报告。
 * 应用重启后：复刻自己的启动恢复会接着跑项目；这里的任务记录（clone-auto-runs.json）在查状态时发现没人在跑，会再接上。
 * AI 店长的「复刻爆款」就是调这里。
 */
import { existsSync } from 'node:fs'
import { createJsonStore } from '../content-hub/stores'
import { projectBlueprintShots } from './autoRunWorkflow'
import { hasPaidHint } from './paidTask'
import type { CloneProject } from './types'

export type AutoCloneQuality = 'passed' | 'warning' | 'failed' | 'unchecked' | 'pending' | 'missing'

export type AutoCloneShotReport = {
  shotId: string
  index: number
  imageQuality: AutoCloneQuality
  videoQuality: AutoCloneQuality
  retried: boolean
  error?: string
}

export type AutoCloneStatus = 'running' | 'done' | 'failed'

export type AutoCloneResult = {
  projectId: string
  status: AutoCloneStatus
  /** 现在在哪一步（中文，给人看） */
  stage?: string
  finalVideoPath?: string
  shotReports: AutoCloneShotReport[]
  /** 电脑端由云端 AI 代理扣点，这里拿不到实际点数，没有就不填 */
  costPoints?: number
  error?: string
}

export type AutoCloneOptions = {
  /** 参考视频（本地文件）；和 cloneProjectId 二选一 */
  referenceVideoPath?: string
  /** 已有的复刻项目：接着跑 */
  cloneProjectId?: string
  /** 商品库里的商品 */
  productId: string
  title?: string
  /** 脚本候选几条（自动挑首选），默认 3 */
  variantCount?: number
  /** 整条流程最多等多久，默认 120 分钟 */
  timeoutMs?: number
  /** 多久没有任何进展算卡住，默认 30 分钟 */
  stallMs?: number
  /** 没跑成时自动重跑几次，默认 1 */
  maxRetries?: number
  /** 轮询间隔，默认 15 秒 */
  pollIntervalMs?: number
  /** 从哪来的（内容库来源，例如 radar:123 / clone:xxx），只做记录 */
  sourceRef?: string
}

type AutoCloneJob = {
  projectId: string
  productId: string
  sourceKey: string
  sourceRef?: string
  startedAt: number
  deadline: number
  stallMs: number
  maxRetries: number
  attempts: number
  status: AutoCloneStatus
  retriedShotIds: string[]
  finishedAt?: number
  finalVideoPath?: string
  error?: string
}

type AutoCloneDb = { schemaVersion: 1; jobs: Record<string, AutoCloneJob> }

const store = createJsonStore<AutoCloneDb>('clone-auto-runs.json', () => ({ schemaVersion: 1, jobs: {} }), (db) => ({
  schemaVersion: 1,
  jobs: db?.jobs && typeof db.jobs === 'object' ? db.jobs : {},
}))

const MINUTE = 60_000
const DEFAULT_TIMEOUT_MS = 120 * MINUTE
const DEFAULT_STALL_MS = 30 * MINUTE
const DEFAULT_POLL_MS = 15_000
const KEEP_JOBS = 200

/** 每一步给人看的名字 */
export const AUTO_CLONE_STAGE_LABEL: Record<string, string> = {
  reference_analysis: '分析参考视频',
  script_generation: '写脚本',
  identity_grid: '准备模特定妆图',
  storyboard_design: '出分镜图',
  storyboard_videos: '出分镜视频',
  final_compose: '合成成片',
}

/* ------------------------------------------------------------------ 依赖（测试可替换） */

type AutoRunInput = {
  cloneProjectId: string
  variantCount?: number
  productReferenceImagePaths?: string[]
  autoBindModelPack?: boolean
  /** 出图 / 出视频走带质检和自动重出的那套（generateProjectFramesAuto / generateProjectVideosAuto） */
  autoQuality?: boolean
}

type Deps = {
  now: () => number
  sleep: (ms: number) => Promise<void>
  fileExists: (path: string) => boolean
  getProject: (projectId: string) => Promise<CloneProject | null>
  saveProject: (project: CloneProject) => Promise<CloneProject>
  createProject: (input: { title?: string }) => Promise<{ projectId: string }>
  bindReferenceVideo: (projectId: string, videoPath: string) => Promise<void>
  bindProduct: (projectId: string, productId: string) => Promise<void>
  /** 商品库里这个商品的图（找不到商品返回 null） */
  productImages: (productId: string) => Promise<string[] | null>
  autoRun: (input: AutoRunInput) => Promise<unknown>
  finalGate: (projectId: string) => Promise<unknown>
  /** 复刻自己的自动流程有没有正在这个项目上跑（分镜视频、合成） */
  busy: (projectId: string) => Promise<boolean>
}

const defaultDeps: Deps = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  fileExists: (path) => existsSync(path),
  getProject: async (projectId) => (await import('./repo')).cloneRepo.getProject(projectId),
  saveProject: async (project) => (await import('./repo')).cloneRepo.upsertProject(project),
  createProject: async (input) => {
    const { cloneService } = await import('./service')
    const draft = await cloneService.createDraftProject({ locale: 'zh-CN', runMode: 'auto', title: input.title })
    return { projectId: draft.project.id }
  },
  bindReferenceVideo: async (projectId, videoPath) => {
    const { cloneService } = await import('./service')
    await cloneService.bindProjectReferenceVideo({ cloneProjectId: projectId, videoPath })
  },
  bindProduct: async (projectId, productId) => {
    const { cloneService } = await import('./service')
    await cloneService.bindProjectProduct({ cloneProjectId: projectId, productId })
  },
  productImages: async (productId) => {
    const { productsRepo } = await import('../products/repo')
    const product: any = (await productsRepo.list()).find((item) => item.id === productId)
    if (!product) return null
    const paths = [
      ...(Array.isArray(product.images) ? product.images.map((item: any) => String(item?.filePath || '').trim()) : []),
      String(product.coverImagePath || '').trim(),
      String(product.livePhotoReferenceImagePath || '').trim(),
    ].filter(Boolean)
    return [...new Set(paths)]
  },
  autoRun: async (input) => (await import('./service')).cloneService.autoRunCloneToStoryboardVideos(input),
  finalGate: async (projectId) => (await import('./service')).cloneService.autoRunCloneToFinalGate({ cloneProjectId: projectId }),
  busy: async (projectId) => {
    const flow = await import('./autoRunWorkflow')
    return flow.autoRunStoryboardVideosInFlight.has(flow.autoRunStoryboardVideosKey(projectId)) || flow.finalGateInFlight.has(projectId) || flow.finalComposeScheduled.has(projectId)
  },
}

let deps: Deps = defaultDeps
export function setAutoCloneTestDependencies(next: Partial<Deps>) {
  deps = { ...defaultDeps, ...next }
  active.clear()
  store.resetCache()
}

/* ------------------------------------------------------------------ 看项目现在怎样（纯函数） */

const text = (value: unknown) => String(value ?? '').trim()

function quality(value: unknown): AutoCloneQuality {
  const status = text(value).toLowerCase()
  if (status === 'passed' || status === 'warning' || status === 'failed' || status === 'pending') return status
  return 'unchecked'
}

/** 每个镜头的出图 / 出视频情况 */
export function buildAutoCloneShotReports(project: CloneProject, retriedShotIds: Iterable<string> = []): AutoCloneShotReport[] {
  const retried = new Set(retriedShotIds)
  const outputs = Array.isArray(project.shotVideoOutputs) ? project.shotVideoOutputs : []
  return [...projectBlueprintShots(project)]
    .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
    .map((shot) => {
      const framePath = text(shot.gptFirstFramePath || shot.generatedFirstFramePath)
      // 出图质检（frameQualityStatus）和视频 / 成片门禁质检（qualityStatus）分开存
      const imageQuality: AutoCloneQuality = framePath
        ? quality(shot.frameQualityStatus)
        : shot.gptFrameStatus === 'generating' ? 'pending' : shot.gptFrameStatus === 'failed' ? 'failed' : 'missing'
      const output = outputs.find((item) => item.shotId === shot.id)
      const videoPath = text(output?.videoPath || output?.localPath || shot.generatedClipPath || shot.uploadedAssetPath)
      const outputStatus = text(output?.status)
      const videoQuality: AutoCloneQuality = videoPath
        ? quality(shot.qualityStatus)
        : outputStatus === 'failed_terminal' || outputStatus === 'failed_retryable' ? 'failed' : output && outputStatus !== 'idle' ? 'pending' : 'missing'
      const error = text(shot.gptFrameError || output?.error || shot.error)
      return {
        shotId: shot.id,
        index: Number(shot.index || 0),
        imageQuality,
        videoQuality,
        retried: retried.has(shot.id) || Number(shot.retryCount || 0) > 0 || Number(output?.retryCount || 0) > 0,
        ...(error ? { error: error.slice(0, 200) } : {}),
      }
    })
}

/** 把复刻流程里的原始错误变成普通用户看得懂的一句话：哪一步没做成 + 原因 */
export function friendlyAutoCloneError(raw: unknown, stage?: string) {
  const message = text((raw as Error)?.message ?? raw).replace(/^Error:\s*/i, '')
  const step = stage ? AUTO_CLONE_STAGE_LABEL[stage] || '' : ''
  let reason = message || '原因不明，打开复刻项目看看'
  if (/timeout|timed out|超时/i.test(message) && !/分钟/.test(message)) reason = `等太久没有结果（${message.slice(0, 80)}）`
  else if (/insufficient|余额|点数不足|credit/i.test(message)) reason = `点数不够了，充值后再试（${message.slice(0, 80)}）`
  else if (/401|403|unauthori[sz]ed|forbidden|api key|密钥/i.test(message)) reason = `AI 平台的账号或密钥有问题，去「设置 → 模型」检查（${message.slice(0, 80)}）`
  else if (/ENOENT|no such file/i.test(message)) reason = `找不到文件，可能被删了或移走了（${message.slice(0, 80)}）`
  const full = step && !reason.includes(step) ? `「${step}」没做成：${reason}` : reason
  return full.slice(0, 300)
}

/** 项目现在的状态：做完了 / 失败了 / 还在跑 */
export function readAutoCloneProject(project: CloneProject): { status: AutoCloneStatus; stage?: string; finalVideoPath?: string; error?: string } {
  const compose = project.finalCompose
  const finalVideoPath = text(compose?.outputPath)
  const flow = project.autoFlowStatus
  const stageKey = text(flow?.currentStage)
  const stage = AUTO_CLONE_STAGE_LABEL[stageKey] || undefined
  if (finalVideoPath && compose?.status === 'done') return { status: 'done', stage: AUTO_CLONE_STAGE_LABEL.final_compose, finalVideoPath }
  if (flow?.status === 'failed' || flow?.status === 'partial_failed') {
    return { status: 'failed', stage, error: friendlyAutoCloneError(flow.lastSummary || project.lastError || '自动流程没跑完', stageKey) }
  }
  return { status: 'running', stage }
}

/* ------------------------------------------------------------------ 执行 */

/** 正在这台电脑上跑的（同一项目防重入） */
const active = new Map<string, Promise<AutoCloneResult>>()
/** 正在建项目的（同一条参考视频 + 商品不重复建） */
const creating = new Map<string, Promise<{ projectId: string }>>()

async function saveJob(job: AutoCloneJob) {
  await store.mutate((db) => {
    db.jobs[job.projectId] = { ...job }
    const list = Object.values(db.jobs).sort((a, b) => b.startedAt - a.startedAt)
    for (const old of list.slice(KEEP_JOBS)) delete db.jobs[old.projectId]
  })
}

async function resultOf(job: AutoCloneJob): Promise<AutoCloneResult> {
  const project = await deps.getProject(job.projectId)
  if (!project) return { projectId: job.projectId, status: 'failed', shotReports: [], error: '复刻项目已经被删了' }
  const read = readAutoCloneProject(project)
  // 任务还在跑（包括这一轮失败、正准备自动重跑的空档）一律报 running：项目上的 failed / partial_failed
  // 可能只是上一轮的结论，报出去会让 AI 店长把动作永久记成失败。只有 drive 定了终态才对外报 done / failed
  const status: AutoCloneStatus = job.status === 'running' ? 'running' : job.status
  return {
    projectId: job.projectId,
    status,
    stage: read.stage,
    finalVideoPath: read.finalVideoPath || job.finalVideoPath,
    shotReports: buildAutoCloneShotReports(project, job.retriedShotIds),
    ...(status === 'failed' ? { error: job.error || read.error || '自动流程没跑完' } : {}),
  }
}

/** 进度指纹：项目有任何更新都算有进展 */
function progressMark(project: CloneProject) {
  const flow = project.autoFlowStatus
  return [project.updatedAt, flow?.lastProgressAt, flow?.lastHeartbeatAt, flow?.currentStage, flow?.status, project.finalCompose?.status].join('|')
}

type Settled = { kind: 'done'; finalVideoPath: string } | { kind: 'failed'; error: string } | { kind: 'timeout'; error: string }

/** 等这一轮跑出结果：做完 / 失败 / 超时或卡住 */
async function waitSettled(job: AutoCloneJob, pollMs: number, runError: { value?: unknown }): Promise<Settled> {
  let mark = ''
  let markAt = deps.now()
  let gateKicked = false
  for (;;) {
    const project = await deps.getProject(job.projectId)
    if (!project) return { kind: 'failed', error: '复刻项目已经被删了' }
    const read = readAutoCloneProject(project)
    if (read.status === 'done') return { kind: 'done', finalVideoPath: read.finalVideoPath! }
    if (read.status === 'failed') return { kind: 'failed', error: read.error! }
    const busy = await deps.busy(job.projectId).catch(() => false)
    const flow = project.autoFlowStatus
    // 自动流程直接抛错、项目上又没记成失败（例如还没开始就出错）
    if (runError.value && !busy && flow?.status !== 'running') {
      return { kind: 'failed', error: friendlyAutoCloneError(runError.value, flow?.currentStage) }
    }
    // 分镜视频都齐了，但没有自动进合成（项目不是全自动模式等）：替它进一次
    if (!gateKicked && !busy && flow?.status === 'done' && !text(project.finalCompose?.outputPath) && project.finalCompose?.status !== 'composing') {
      gateKicked = true
      await deps.finalGate(job.projectId).catch((error) => { runError.value = error })
      continue
    }
    const now = deps.now()
    const nextMark = progressMark(project)
    if (nextMark !== mark) { mark = nextMark; markAt = now }
    const stage = flow?.currentStage
    if (now >= job.deadline) return { kind: 'timeout', error: friendlyAutoCloneError(`整条流程超过 ${Math.round((job.deadline - job.startedAt) / MINUTE)} 分钟还没跑完`, stage) }
    if (now - markAt >= job.stallMs && !busy) return { kind: 'timeout', error: friendlyAutoCloneError(`超过 ${Math.round(job.stallMs / MINUTE)} 分钟没有任何进展`, stage) }
    await deps.sleep(pollMs)
  }
}

/** 没出成的镜头（重跑时记成「重试过」） */
function unfinishedShotIds(project: CloneProject | null) {
  if (!project) return []
  return buildAutoCloneShotReports(project).filter((item) => item.videoQuality === 'missing' || item.videoQuality === 'failed' || item.imageQuality === 'missing' || item.imageQuality === 'failed').map((item) => item.shotId)
}

async function drive(job: AutoCloneJob, options: { variantCount?: number; pollIntervalMs?: number }): Promise<AutoCloneResult> {
  const pollMs = Math.max(10, Number(options.pollIntervalMs) || DEFAULT_POLL_MS)
  const images = (await deps.productImages(job.productId).catch(() => null)) || []
  for (;;) {
    const runError: { value?: unknown } = {}
    job.attempts += 1
    await saveJob(job)
    // 自动流程自己会在分镜视频提交后提前返回（视频在平台上排队），后面靠轮询等它合成
    // 自动流程卡死不返回也不能一直等：到总超时就不等它了，交给下面的轮询判超时
    const remaining = Math.max(1, job.deadline - deps.now())
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
      deps.autoRun({ cloneProjectId: job.projectId, variantCount: options.variantCount ?? 3, productReferenceImagePaths: images.length ? images : undefined, autoBindModelPack: true, autoQuality: true }).catch((error) => { runError.value = error }),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, Math.min(remaining, 2_147_000_000)); timer.unref?.() }),
    ])
    if (timer) clearTimeout(timer)
    const settled = await waitSettled(job, pollMs, runError)
    if (settled.kind === 'done') {
      job.status = 'done'
      job.finalVideoPath = settled.finalVideoPath
      job.error = undefined
      break
    }
    // 失败了还有次数：把没出成的镜头记下来，再跑一轮（自动流程只补没出的，已经出好的不重画）
    if (settled.kind === 'failed' && job.attempts <= job.maxRetries && deps.now() < job.deadline) {
      const project = await deps.getProject(job.projectId)
      // 有镜头说不准平台收没收下：整轮重跑会再买一遍，停下来让人决定
      if (project && [...(project.shotVideoOutputs ?? []), ...(project.blueprint?.shots ?? [])].some((item: any) => hasPaidHint(item.error) || hasPaidHint(item.gptFrameError))) {
        job.status = 'failed'
        job.error = `${settled.error}。有镜头可能已经扣过点了，没有自动重跑，请打开项目看一眼再重做`
        break
      }
      job.retriedShotIds = [...new Set([...job.retriedShotIds, ...unfinishedShotIds(project)])]
      console.warn('[auto-clone] 这一轮没跑成，自动重跑一次', { projectId: job.projectId, attempt: job.attempts, error: settled.error })
      continue
    }
    job.status = 'failed'
    job.error = settled.error
    break
  }
  job.finishedAt = deps.now()
  await saveJob(job)
  return resultOf(job)
}

function launch(job: AutoCloneJob, options: { variantCount?: number; pollIntervalMs?: number }) {
  const existing = active.get(job.projectId)
  if (existing) return existing
  const task = drive(job, options)
    .catch(async (error) => {
      job.status = 'failed'
      job.error = friendlyAutoCloneError(error)
      job.finishedAt = deps.now()
      await saveJob(job).catch(() => undefined)
      return resultOf(job)
    })
    .finally(() => active.delete(job.projectId))
  active.set(job.projectId, task)
  return task
}

/** 建好 / 复用项目、绑好参考视频和商品，在后台开跑，马上返回项目 id（AI 店长用这个，不用干等） */
export async function startAutoClone(input: AutoCloneOptions): Promise<{ projectId: string; status: AutoCloneStatus }> {
  const productId = text(input.productId)
  if (!productId) throw new Error('没有指定要复刻的商品')
  const images = await deps.productImages(productId)
  if (images === null) throw new Error('我的款式里找不到这个商品，可能已经删了')
  if (!images.length) throw new Error('这个商品还没有商品图，先到我的款式上传几张再复刻')

  let projectId = text(input.cloneProjectId)
  const referenceVideoPath = text(input.referenceVideoPath)
  const sourceKey = projectId ? `project:${projectId}` : `video:${referenceVideoPath}|${productId}`
  if (projectId) {
    const project = await deps.getProject(projectId)
    if (!project) throw new Error('复刻项目不存在，可能已经删了')
    if (!text(project.referenceVideoPath) && !referenceVideoPath) throw new Error('这个复刻项目还没有参考视频')
    if (referenceVideoPath && !text(project.referenceVideoPath)) await deps.bindReferenceVideo(projectId, referenceVideoPath)
  } else {
    if (!referenceVideoPath) throw new Error('没有参考视频，也没有指定复刻项目')
    if (!deps.fileExists(referenceVideoPath)) throw new Error('参考视频文件不存在，可能被删了或移走了')
    // 同一条参考视频 + 同一个商品还在跑：直接接上，不重复建项目
    const db = await store.read()
    const running = Object.values(db.jobs).find((job) => job.sourceKey === sourceKey && job.status === 'running')
    if (running && (active.has(running.projectId) || deps.now() < running.deadline)) {
      if (!active.has(running.projectId)) launch(running, input)
      return { projectId: running.projectId, status: 'running' }
    }
    let pending = creating.get(sourceKey)
    if (!pending) {
      pending = (async () => {
        const created = await deps.createProject({ title: text(input.title).slice(0, 48) || undefined })
        await deps.bindReferenceVideo(created.projectId, referenceVideoPath)
        return created
      })()
      creating.set(sourceKey, pending)
      pending.finally(() => creating.delete(sourceKey)).catch(() => undefined)
    }
    projectId = (await pending).projectId
  }

  if (active.has(projectId)) return { projectId, status: 'running' }

  let project = await deps.getProject(projectId)
  if (!project) throw new Error('复刻项目不存在，可能已经删了')
  if (text(project.productId) !== productId) {
    await deps.bindProduct(projectId, productId)
    project = (await deps.getProject(projectId)) || project
  }
  // 全自动：分镜视频齐了自动进合成
  if (project.runMode !== 'auto') {
    project.runMode = 'auto'
    project = await deps.saveProject(project)
  }
  const now = deps.now()
  const job: AutoCloneJob = {
    projectId,
    productId,
    sourceKey,
    sourceRef: text(input.sourceRef) || undefined,
    startedAt: now,
    deadline: now + Math.max(MINUTE, Number(input.timeoutMs) || DEFAULT_TIMEOUT_MS),
    stallMs: Math.max(MINUTE / 6, Number(input.stallMs) || DEFAULT_STALL_MS),
    maxRetries: Math.max(0, Math.min(3, input.maxRetries ?? 1)),
    attempts: 0,
    status: 'running',
    retriedShotIds: [],
  }
  await saveJob(job)
  launch(job, input)
  return { projectId, status: 'running' }
}

/** 从头跑到成片，等它跑完再返回（全程不停下来等人挑） */
export async function runAutoClone(input: AutoCloneOptions): Promise<AutoCloneResult> {
  const { projectId } = await startAutoClone(input)
  const task = active.get(projectId)
  if (task) return task
  return getAutoCloneStatus(projectId)
}

/**
 * 查进度。应用重启过、这台电脑上没人在跑这个项目时：还没到总超时就接着跑（复刻的启动恢复会接上项目本身，
 * 这里接上等待和自动重跑），超时了就记成失败。
 */
export async function getAutoCloneStatus(projectId: string): Promise<AutoCloneResult> {
  const id = text(projectId)
  const db = await store.read()
  const job = db.jobs[id]
  if (!job) {
    const project = await deps.getProject(id)
    if (!project) return { projectId: id, status: 'failed', shotReports: [], error: '复刻项目不存在，可能已经删了' }
    return { projectId: id, ...readAutoCloneProject(project), shotReports: buildAutoCloneShotReports(project) }
  }
  if (job.status === 'running' && !active.has(id)) {
    const project = await deps.getProject(id)
    const read = project ? readAutoCloneProject(project) : null
    if (read?.status === 'done') {
      Object.assign(job, { status: 'done', finalVideoPath: read.finalVideoPath, finishedAt: deps.now(), error: undefined })
      await saveJob(job)
    } else if (!project || deps.now() >= job.deadline) {
      Object.assign(job, { status: 'failed', finishedAt: deps.now(), error: !project ? '复刻项目已经被删了' : read?.error || friendlyAutoCloneError('整条流程超时还没跑完', project.autoFlowStatus?.currentStage) })
      await saveJob(job)
    } else {
      console.log('[auto-clone] 重启后接着跑', { projectId: id })
      launch(job, {})
    }
  }
  return resultOf(job)
}

/** 这个项目是不是这里在跑 */
export function isAutoCloneActive(projectId: string) {
  return active.has(text(projectId))
}
