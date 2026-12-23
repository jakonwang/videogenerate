/**
 * 复刻分镜首帧：贴真实商品 + 融合（和图生视频同一套），以及出图后的轻量质检。
 *
 * 为什么：AI 直接按「商品图 + 场景帧」重画分镜，商品常常变样、变大（2026-11-27 图生视频实测同样问题）。
 * 图生视频改成「先程序把真实商品贴到原视频那一帧上，再用 Nano Banana 融合，只贴回商品附近」后效果稳定，
 * 这里直接复用 live-photo 的 prepareReferenceImageForExternalWorkflow（tk创意室 / Muse创意室已在用）：
 *   底图 = 这一镜在原视频里的截图（shot.thumbnailPath），商品 = 项目绑定的商品库商品（project.productId）。
 *
 * 不贴、退回 AI 合成的情况（原因写进日志和 shot 的质检说明）：
 *   - 开关关了（project.policy.realProductFrameEnabled === false）
 *   - 项目没绑商品库商品 / 这一镜没有原视频截图
 *   - 不能贴（没登录抠不了图，或没配 GRS.AI）
 *   - 分析认为这一镜画面里没有商品（录屏、商品可见度 none）
 *   （露脸的模特镜头：先 AI 换成选定模特，再在那张图上贴真实商品；没选模特就直接在原截图上贴——用户 2026-12-03 确认）
 *   - 贴图流程自己在参考帧里找不到商品（纯场景 / 口播）或商品太小
 *
 * 状态存在 shots/<shotId>/real-product/state.json：中断后续跑接着用（擦好的图、抠图、出好的图都不重做），
 * 「参考帧里没商品」这类结论也记下来，重试时不再重复花钱定位。
 */
import { openTaskScope } from './paidResume'
import { isMaybePaid, markPaid } from './paidTask'
import { fetchChat } from './ownChatFetch'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import type { CloneProject, ModelCredentials, ShotQualityStatus, ShotSpec } from './types'
import type { ExternalReferenceImagePreparationState } from '../live-photo/videoPrompts'
import { canUseMockGeneration } from './mockPolicy'
import { resolveApifoxHubCredentials } from './apifoxProfile'
import { imageDataUrl, now } from './serviceUtils'
import { extractJsonObjectText, extractModelMessageContent } from './aiResponse'

/* ------------------------------------------------------------------ 开关 */

/**
 * 开关放在项目 policy 里（已有的设置结构，项目保存时整体保留）：
 *   realProductFrameEnabled: false → 分镜首帧不贴真实商品，全部走 AI 合成（旧逻辑）
 * 出图质检跟随已有的 policy.qualityGate.enabled。
 */
export function isRealProductFrameEnabled(project: Pick<CloneProject, 'policy'> | null | undefined) {
  return project?.policy?.realProductFrameEnabled !== false
}

export function isStoryboardFrameQualityCheckEnabled(project: Pick<CloneProject, 'policy'> | null | undefined) {
  return project?.policy?.qualityGate?.enabled !== false
}

/** 和 generateGptShotFrameImage 判断一致：允许 mock 且没有任何出图密钥 = 本地测试图 */
export function isMockStoryboardImageGeneration(credentials: ModelCredentials) {
  return (
    canUseMockGeneration(credentials) &&
    !String(resolveApifoxHubCredentials(credentials, 'image')?.apiKey ?? '').trim() &&
    !String(credentials.openaiApiKey ?? '').trim() &&
    !String(credentials.klingApiKey ?? '').trim() &&
    !String(credentials.grsaiApiKey ?? '').trim()
  )
}

/* ------------------------------------------------------------------ 依赖（测试里可替换） */

type PrepareReferenceImage = (input: {
  workflowId: string
  referenceImagePath: string
  productId: string
  outputRoot: string
  state?: ExternalReferenceImagePreparationState
  autoPickStill?: boolean
}) => Promise<{
  pending: boolean
  preparedImagePath: string
  failed?: boolean
  error?: string
  awaitingStillPick?: boolean
  state: ExternalReferenceImagePreparationState
}>

export type StoryboardFrameVisionReview = {
  skipped: boolean
  /** 结果里的商品和权威商品图是不是同一款 */
  product: 'pass' | 'fail' | 'missing'
  scale: 'pass' | 'too_large' | 'too_small'
  /** 多出商品、乱码文字 / 水印、手指畸形等明显瑕疵 */
  artifacts: 'pass' | 'fail'
  reason: string
}

export const realProductFrameDeps: {
  canUsePasteReplace: (credentials: ModelCredentials) => Promise<boolean>
  prepareReferenceImage: PrepareReferenceImage
  /** 商品图指纹：商品库换了主图 / 六视图 / 标准源后变化，旧的抠图、摆放、出好的图就不能再用 */
  productFingerprint: (productId: string) => Promise<string>
  readImageSize: (path: string) => Promise<{ width: number; height: number }>
  reviewFrameWithVision: typeof reviewStoryboardFrameWithVision
  sleep: (ms: number) => Promise<void>
} = {
  canUsePasteReplace: async (credentials) => (await import('../live-photo/pasteReplace')).canUsePasteReplace(credentials),
  prepareReferenceImage: async (input) => (await import('../live-photo/videoPrompts')).prepareReferenceImageForExternalWorkflow(input),
  productFingerprint: (productId) => defaultProductFingerprint(productId),
  readImageSize: async (path) => (await import('../live-photo/pasteReplace')).readImageSize(path),
  reviewFrameWithVision: (input) => reviewStoryboardFrameWithVision(input),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

async function defaultProductFingerprint(productId: string): Promise<string> {
  try {
    const snapshot = await (await import('../live-photo/videoPrompts')).buildProductSnapshot(productId)
    const paths = Array.from(
      new Set([snapshot.authoritativeProductReferencePath, ...(snapshot.imagePaths || [])].map((item) => String(item || '').trim()).filter(Boolean)),
    )
    const parts = await Promise.all(
      paths.map(async (path) => {
        const info = await stat(path).catch(() => null)
        return `${path}|${info ? `${info.size}:${Math.round(info.mtimeMs)}` : 'missing'}`
      }),
    )
    return parts.join(';')
  } catch {
    // 拿不到（商品被删 / 没有标准源）：贴图流程自己会报错，这里不拦
    return ''
  }
}

/* ------------------------------------------------------------------ 能不能贴 */

export type RealProductFrameSkipReason =
  | 'disabled'
  | 'no_product'
  | 'no_reference_frame'
  | 'no_product_in_shot'
  | 'paste_unavailable'
  | 'no_product_in_frame'
  | 'product_too_small'
  | 'paste_failed'

const SKIP_MESSAGES: Record<RealProductFrameSkipReason, string> = {
  disabled: '项目关闭了「贴真实商品」，用 AI 合成分镜图',
  no_product: '项目没有绑定我的款式里的商品，不能贴真实商品，用 AI 合成分镜图',
  no_reference_frame: '这一镜没有原视频截图，不能贴真实商品，用 AI 合成分镜图',
  no_product_in_shot: '这一镜画面里没有商品（录屏 / 纯场景），不贴商品，用 AI 合成分镜图',
  paste_unavailable: '贴真实商品需要登录账号并配置 GRS.AI，当前不可用，用 AI 合成分镜图',
  no_product_in_frame: '原视频这一帧里没找到要换的商品（可能是纯场景 / 口播镜头），用 AI 合成分镜图',
  product_too_small: '原视频这一帧里商品太小，贴上去看不清款式，用 AI 合成分镜图',
  paste_failed: '贴真实商品失败，用 AI 合成分镜图',
}

export function realProductFrameSkipMessage(reason: RealProductFrameSkipReason, detail?: string) {
  const base = SKIP_MESSAGES[reason] || SKIP_MESSAGES.paste_failed
  const extra = String(detail || '').trim()
  return extra ? `${base}（${extra.slice(0, 200)}）` : base
}

export function resolveRealProductFrameProductId(project: Pick<CloneProject, 'productId' | 'boundProductSnapshot'>) {
  return String(project.productId || project.boundProductSnapshot?.id || '').trim()
}

const NO_PRODUCT_SHOT_TYPES = new Set(['screen_recording', 'ui_demo'])

export type RealProductFrameEligibility =
  | { eligible: true; productId: string; referenceImagePath: string }
  | { eligible: false; reason: RealProductFrameSkipReason; message: string }

/**
 * 露脸的模特镜头要不要「先 AI 换模特、再贴真实商品」：
 * 露脸 + 选了 AI 模特 + 不是商品特写。没选模特时直接在原截图上贴（保留原视频里的人）。
 */
export function shouldSwapModelBeforePaste(input: {
  shot: Pick<ShotSpec, 'storyboardSubjectType'>
  hasModelPack: boolean
  referenceMode?: string
}) {
  return input.shot.storyboardSubjectType === 'model_visible' && input.hasModelPack && input.referenceMode !== 'product_closeup'
}

/** 只看已有数据判断（不花钱）；定位不到商品由贴图流程自己判断 */
export function resolveRealProductFrameEligibility(input: {
  project: Pick<CloneProject, 'policy' | 'productId' | 'boundProductSnapshot'>
  shot: ShotSpec
  canPaste: boolean
  /** 底图：默认是原视频这一镜的截图；露脸镜头换模特时传 AI 换好模特的图 */
  baseImagePath?: string
}): RealProductFrameEligibility {
  const skip = (reason: RealProductFrameSkipReason): RealProductFrameEligibility => ({ eligible: false, reason, message: realProductFrameSkipMessage(reason) })
  if (!isRealProductFrameEnabled(input.project)) return skip('disabled')
  const productId = resolveRealProductFrameProductId(input.project)
  if (!productId) return skip('no_product')
  const referenceImagePath = String(input.baseImagePath || input.shot.thumbnailPath || '').trim()
  if (!referenceImagePath || !existsSync(referenceImagePath)) return skip('no_reference_frame')
  if (
    input.shot.productVisibility === 'none' ||
    NO_PRODUCT_SHOT_TYPES.has(String(input.shot.shotType || '')) ||
    NO_PRODUCT_SHOT_TYPES.has(String(input.shot.cloneClass || ''))
  ) {
    return skip('no_product_in_shot')
  }
  if (!input.canPaste) return skip('paste_unavailable')
  return { eligible: true, productId, referenceImagePath }
}

/**
 * 贴图流程报错 → 退回原因。sticky = 同一帧同一商品再试也一样，记下来不再重复定位。
 * [replacement_region_required] 不全是「没商品」：定位接口 HTTP 4xx（余额不足 / 鉴权）、模型没回 JSON、
 * 自动定位不可用也用这个前缀，这些是临时问题，不能记成 sticky。只有「定位结果置信度不够」才算这一帧真没找到商品。
 */
export function classifyRealProductFrameError(error: unknown): { reason: RealProductFrameSkipReason; sticky: boolean; message: string } {
  const raw = String((error as Error)?.message ?? error ?? '').trim()
  if (raw.includes('[replacement_region_required]')) {
    if (/below confidence/i.test(raw)) {
      return { reason: 'no_product_in_frame', sticky: true, message: realProductFrameSkipMessage('no_product_in_frame') }
    }
    return { reason: 'paste_failed', sticky: false, message: realProductFrameSkipMessage('paste_failed', raw) }
  }
  if (raw.includes('[reference_unsuitable]')) {
    return { reason: 'product_too_small', sticky: true, message: realProductFrameSkipMessage('product_too_small') }
  }
  if (raw.includes('[cutout_unavailable]')) {
    return { reason: 'paste_unavailable', sticky: false, message: realProductFrameSkipMessage('paste_unavailable') }
  }
  return { reason: 'paste_failed', sticky: false, message: realProductFrameSkipMessage('paste_failed', raw) }
}

/* ------------------------------------------------------------------ 状态文件 */

export type RealProductFrameState = {
  version: 1
  projectId: string
  shotId: string
  productId: string
  referenceImagePath: string
  /** 出这份中间产物时的商品图指纹（见 realProductFrameDeps.productFingerprint） */
  productFingerprint?: string
  status: 'running' | 'done' | 'skipped'
  /** 最终这一镜首帧怎么来的 */
  source?: 'real_product' | 'ai_compose'
  skipReason?: RealProductFrameSkipReason
  /** 同一帧同一商品再试也一样（参考帧里没商品 / 商品太小）：下次直接退回 AI 合成 */
  sticky?: boolean
  message?: string
  framePath?: string
  preparation?: ExternalReferenceImagePreparationState
  updatedAt: number
}

export function realProductFrameDir(projectId: string, shotId: string) {
  return join(getAppPaths().dataDir, 'viral-clone', projectId, 'shots', shotId, 'real-product')
}

function realProductFrameStatePath(projectId: string, shotId: string) {
  return join(realProductFrameDir(projectId, shotId), 'state.json')
}

export async function readRealProductFrameState(projectId: string, shotId: string): Promise<RealProductFrameState | null> {
  try {
    const parsed = JSON.parse(await readFile(realProductFrameStatePath(projectId, shotId), 'utf8'))
    return parsed && typeof parsed === 'object' && parsed.version === 1 ? (parsed as RealProductFrameState) : null
  } catch {
    return null
  }
}

export async function writeRealProductFrameState(state: RealProductFrameState) {
  const dir = realProductFrameDir(state.projectId, state.shotId)
  await mkdir(dir, { recursive: true })
  const target = realProductFrameStatePath(state.projectId, state.shotId)
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temp, JSON.stringify({ ...state, updatedAt: now() }, null, 2), 'utf8')
  await rename(temp, target)
}

/** 记下这一镜最终用的是哪条路（AI 合成退回时也要记，供 AI 店长 / 汇总看） */
export async function markRealProductFrameSource(input: {
  projectId: string
  shotId: string
  source: 'real_product' | 'ai_compose'
  framePath?: string
  message?: string
}) {
  const previous = await readRealProductFrameState(input.projectId, input.shotId)
  await writeRealProductFrameState({
    ...previous,
    version: 1,
    projectId: input.projectId,
    shotId: input.shotId,
    productId: previous?.productId || '',
    referenceImagePath: previous?.referenceImagePath || '',
    status: input.source === 'real_product' ? 'done' : previous?.status === 'running' || !previous?.status ? 'skipped' : previous.status,
    source: input.source,
    framePath: input.framePath ?? previous?.framePath,
    message: input.message ?? previous?.message,
    updatedAt: now(),
  })
}

/** 重出一张：保留擦好的图、抠图、摆放（贵且结果不变），只丢掉出好的图让融合重来 */
export function resetPreparationForFreshStill(state?: ExternalReferenceImagePreparationState): ExternalReferenceImagePreparationState | undefined {
  if (!state) return state
  return {
    ...state,
    stillCandidates: undefined,
    pickedStillIndex: undefined,
    generatedStillPath: undefined,
    qualityReport: undefined,
    imageTaskId: undefined,
    imageTaskProvider: undefined,
    imageTaskModel: undefined,
    imageTaskBaseUrl: undefined,
    imageTaskEndpointStyle: undefined,
  }
}

/* ------------------------------------------------------------------ 贴真实商品出首帧 */

/** 贴真实商品整体最长等多久（擦除 + 抠图 + 融合，和图生视频参考图出图超时一致） */
export const REAL_PRODUCT_FRAME_TIMEOUT_MS = 10 * 60 * 1000
/** 到点了图还在平台上：再等这么久，等它给个结果（单张图自己最多等 6 分钟，还要下载） */
const REAL_PRODUCT_PAID_WAIT_MS = 8 * 60 * 1000
const REAL_PRODUCT_FRAME_POLL_MS = 8 * 1000

export type RealProductFrameResult =
  | { ok: true; framePath: string; state: RealProductFrameState }
  | { ok: false; reason: RealProductFrameSkipReason; message: string; state?: RealProductFrameState }

type PrepareResult = Awaited<ReturnType<PrepareReferenceImage>>

/**
 * 正在跑的贴图（按项目 + 镜头）。超时只是不再等它，底层擦除 / 融合还在跑、已经扣了费：
 *   - 跑完把它的中间产物落盘，下次出这一镜直接接着用（出好的图不再重出）
 *   - 下次出这一镜时它还没跑完，就先等它，不在同一个目录再起一份
 */
/** openTasks = 这份贴图还在平台上的任务号 */
type InFlightPrepare = Promise<unknown> & { openTasks: Set<string> }
const realProductPrepareInFlight = new Map<string, InFlightPrepare>()

function preparationStateFromError(error: unknown): ExternalReferenceImagePreparationState | undefined {
  const state = (error as { preparationState?: ExternalReferenceImagePreparationState } | null)?.preparationState
  return state && typeof state === 'object' ? state : undefined
}

/** 超时后被放弃的贴图跑完了：把它的中间产物并进当前状态文件（目标没变才并） */
async function persistOrphanPreparation(input: {
  projectId: string
  shotId: string
  productId: string
  referenceImagePath: string
  productFingerprint: string
  preparation?: ExternalReferenceImagePreparationState
}) {
  if (!input.preparation) return
  const current = await readRealProductFrameState(input.projectId, input.shotId)
  if (!current || current.status === 'running') return
  if (current.productId !== input.productId || current.referenceImagePath !== input.referenceImagePath) return
  if ((current.productFingerprint || '') !== input.productFingerprint) return
  await writeRealProductFrameState({ ...current, preparation: input.preparation })
  console.log('[clone-debug] real-product-frame:orphan-persisted', { projectId: input.projectId, shotId: input.shotId })
}

class RealProductFrameTimeoutError extends Error {}

async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new RealProductFrameTimeoutError(`贴真实商品超时（${Math.round(ms / 1000)} 秒）`)), Math.max(1, ms))
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function generateRealProductFrame(input: {
  project: CloneProject
  shot: ShotSpec
  credentials: ModelCredentials
  /** 出好的图复制到这里（分镜图目录） */
  outDir: string
  filePrefix: string
  /** 重新出图：保留擦除 / 抠图，融合重来 */
  fresh?: boolean
  timeoutMs?: number
  /** 到点时图还在平台上，再等多久 */
  paidWaitMs?: number
  pollIntervalMs?: number
  /** 底图（不传 = 原视频截图）。露脸镜头先 AI 换成选定模特，再在那张图上贴真实商品 */
  baseImagePath?: string
}): Promise<RealProductFrameResult> {
  const projectId = input.project.id
  const shotId = input.shot.id
  const canPaste = await realProductFrameDeps.canUsePasteReplace(input.credentials).catch(() => false)
  const eligibility = resolveRealProductFrameEligibility({ project: input.project, shot: input.shot, canPaste, baseImagePath: input.baseImagePath })
  if (!eligibility.eligible) {
    console.log('[clone-debug] real-product-frame:skip', { projectId, shotId, reason: eligibility.reason })
    return { ok: false, reason: eligibility.reason, message: eligibility.message }
  }
  const inFlightKey = `${projectId}:${shotId}`
  const timeoutMs = Math.max(1000, Number(input.timeoutMs ?? REAL_PRODUCT_FRAME_TIMEOUT_MS))
  const deadline = Date.now() + timeoutMs
  // 上一轮超时被放弃的贴图还在跑：先等它跑完（它的产物会落盘），不在同一个目录再起一份
  const orphan = realProductPrepareInFlight.get(inFlightKey)
  if (orphan) {
    console.log('[clone-debug] real-product-frame:wait-previous', { projectId, shotId })
    const settled = await withDeadline(orphan.then(() => true, () => true), Math.max(1, deadline - Date.now())).catch(() => false)
    if (!settled) {
      const [taskId] = orphan.openTasks
      if (taskId) throw markPaid(new Error('上一次贴图的图还在平台上，先不重做，过几分钟再试'), taskId)
      return { ok: false, reason: 'paste_failed', message: realProductFrameSkipMessage('paste_failed', '上一次贴图还没跑完') }
    }
  }
  const productFingerprint = await realProductFrameDeps.productFingerprint(eligibility.productId).catch(() => '')
  const previous = await readRealProductFrameState(projectId, shotId)
  const sameTarget = Boolean(
    previous &&
      previous.productId === eligibility.productId &&
      previous.referenceImagePath === eligibility.referenceImagePath &&
      // 没记指纹的旧状态照旧复用；记了就必须一致（商品库换了图：旧抠图 / 摆放 / 出好的图全丢掉）
      (previous.productFingerprint === undefined || previous.productFingerprint === productFingerprint),
  )
  // 强制重出（fresh）不认「记住的跳过」：充值、换参考后用户还能重试
  if (!input.fresh && sameTarget && previous?.status === 'skipped' && previous.sticky && previous.skipReason) {
    console.log('[clone-debug] real-product-frame:skip-remembered', { projectId, shotId, reason: previous.skipReason })
    return { ok: false, reason: previous.skipReason, message: previous.message || realProductFrameSkipMessage(previous.skipReason), state: previous }
  }
  let preparation = sameTarget ? previous?.preparation : undefined
  if (input.fresh) preparation = resetPreparationForFreshStill(preparation)
  let state: RealProductFrameState = {
    version: 1,
    projectId,
    shotId,
    productId: eligibility.productId,
    referenceImagePath: eligibility.referenceImagePath,
    productFingerprint,
    status: 'running',
    preparation,
    updatedAt: now(),
  }
  await writeRealProductFrameState(state)
  const outputRoot = realProductFrameDir(projectId, shotId)
  const pollMs = Math.max(0, Number(input.pollIntervalMs ?? REAL_PRODUCT_FRAME_POLL_MS))
  console.log('[clone-debug] real-product-frame:start', { projectId, shotId, productId: eligibility.productId, referenceImagePath: eligibility.referenceImagePath, resumed: Boolean(preparation) })
  try {
    for (;;) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw new Error(`贴真实商品超时（${Math.round(timeoutMs / 1000)} 秒）`)
      const openTasks = new Set<string>()
      const running = openTaskScope.run(openTasks, () => realProductFrameDeps.prepareReferenceImage({
        workflowId: `clone-${projectId}-${shotId}`,
        referenceImagePath: eligibility.referenceImagePath,
        productId: eligibility.productId,
        outputRoot,
        state: preparation,
        // 不停下来等人挑：一次只出 1 张直接用（AI 店长 / 自动流程没人挑）
        autoPickStill: true,
      }))
      let timedOut = false
      const persistIfOrphan = async (orphanPreparation?: ExternalReferenceImagePreparationState) => {
        if (!timedOut) return
        await persistOrphanPreparation({
          projectId,
          shotId,
          productId: eligibility.productId,
          referenceImagePath: eligibility.referenceImagePath,
          productFingerprint,
          preparation: orphanPreparation,
        }).catch(() => undefined)
      }
      // 落盘做完才算这一份贴图结束（下一轮等的是这个）
      const tracked: InFlightPrepare = Object.assign(running
        .then(
          (done) => persistIfOrphan(done.state),
          (error) => persistIfOrphan(preparationStateFromError(error)),
        )
        .finally(() => {
          if (realProductPrepareInFlight.get(inFlightKey) === tracked) realProductPrepareInFlight.delete(inFlightKey)
        }), { openTasks })
      realProductPrepareInFlight.set(inFlightKey, tracked)
      let result: PrepareResult
      try {
        result = await withDeadline(running, remaining).catch(async (error) => {
          if (!(error instanceof RealProductFrameTimeoutError) || !openTasks.size) throw error
          // 图还在平台上：先等它的结果，确认没做成才换 AI 合成
          return await withDeadline(running, input.paidWaitMs ?? REAL_PRODUCT_PAID_WAIT_MS).catch((late) => {
            throw late instanceof RealProductFrameTimeoutError && openTasks.size ? markPaid(late, [...openTasks][0]) : late
          })
        })
      } catch (error) {
        if (error instanceof RealProductFrameTimeoutError) timedOut = true
        throw error
      }
      preparation = result.state
      state = { ...state, preparation, updatedAt: now() }
      await writeRealProductFrameState(state)
      if (result.failed) throw new Error(result.error || '贴真实商品没有出图')
      if (result.awaitingStillPick) throw new Error('贴真实商品在等人挑图（自动流程不应出现）')
      if (result.pending || !result.preparedImagePath) {
        await realProductFrameDeps.sleep(pollMs)
        continue
      }
      if (!existsSync(result.preparedImagePath)) throw new Error('贴真实商品的出图文件不存在')
      await mkdir(input.outDir, { recursive: true })
      const framePath = join(input.outDir, `${input.filePrefix}_real_${Date.now()}${extname(result.preparedImagePath) || '.png'}`)
      await copyFile(result.preparedImagePath, framePath)
      state = { ...state, status: 'done', source: 'real_product', skipReason: undefined, sticky: false, message: '贴真实商品 + 融合出图', framePath, updatedAt: now() }
      await writeRealProductFrameState(state)
      console.log('[clone-debug] real-product-frame:done', { projectId, shotId, framePath })
      return { ok: true, framePath, state }
    }
  } catch (error) {
    const classified = classifyRealProductFrameError(error)
    // 贴图失败时带回来的中间产物（擦好的图、抠图、摆放）存下来，下次接着用，不重复扣费
    const failedPreparation = preparationStateFromError(error)
    if (failedPreparation) preparation = failedPreparation
    state = {
      ...state,
      preparation,
      status: 'skipped',
      source: 'ai_compose',
      skipReason: classified.reason,
      sticky: classified.sticky,
      message: classified.message,
      updatedAt: now(),
    }
    await writeRealProductFrameState(state).catch(() => undefined)
    // 可能已经扣过点了：不接着用 AI 合成再买一张
    if (isMaybePaid(error)) throw error
    console.warn('[clone-debug] real-product-frame:fallback', { projectId, shotId, reason: classified.reason, error: String((error as Error)?.message ?? error) })
    return { ok: false, reason: classified.reason, message: classified.message, state }
  }
}

/* ------------------------------------------------------------------ 出图质检 */

export type StoryboardFrameQualityResult = {
  status: ShotQualityStatus
  score: number
  reasons: string[]
  /** 不合格，值得重出一次 */
  retry: boolean
}

/** 分镜图短边低于这个就判不合格（原视频截图本身是 720 宽） */
export const STORYBOARD_FRAME_MIN_SHORT_SIDE = 480

export async function checkStoryboardFrameQuality(input: {
  framePath: string
  source: 'real_product' | 'ai_compose'
  credentials: ModelCredentials
  enabled: boolean
  mock: boolean
  productRefPath?: string
  sceneRefPath?: string
  productType?: string
  /** 这一镜画面里应该有商品 */
  expectProduct: boolean
}): Promise<StoryboardFrameQualityResult> {
  const framePath = String(input.framePath || '').trim()
  if (!framePath || !existsSync(framePath)) {
    return { status: 'failed', score: 0, reasons: ['分镜图文件不存在'], retry: true }
  }
  if (!input.enabled) return { status: 'unchecked', score: 0, reasons: ['项目关闭了质检'], retry: false }
  if (input.mock) return { status: 'unchecked', score: 0, reasons: ['本地测试图，未质检'], retry: false }
  const reasons: string[] = []
  let score = 100
  try {
    const size = await realProductFrameDeps.readImageSize(framePath)
    const shortSide = Math.min(size.width, size.height)
    if (!size.width || !size.height) {
      return { status: 'failed', score: 0, reasons: ['分镜图读不出尺寸，可能是坏图'], retry: true }
    }
    if (shortSide < STORYBOARD_FRAME_MIN_SHORT_SIDE) {
      return { status: 'failed', score: 20, reasons: [`分镜图分辨率太低（${size.width}x${size.height}）`], retry: true }
    }
    if (size.width > size.height) {
      reasons.push(`分镜图是横图（${size.width}x${size.height}），竖屏视频会被裁切`)
      score -= 10
    }
  } catch (error) {
    return { status: 'failed', score: 0, reasons: [`分镜图读不出来：${String((error as Error)?.message ?? error).slice(0, 120)}`], retry: true }
  }
  if (input.source === 'real_product') {
    // 和图生视频一致：商品位置、大小由程序摆好，不再让 AI 看图挑（看图本身也不稳定）
    return { status: reasons.length ? 'warning' : 'passed', score, reasons: ['贴真实商品：商品位置和大小由程序摆放', ...reasons], retry: false }
  }
  const review = await realProductFrameDeps
    .reviewFrameWithVision({
      credentials: input.credentials,
      framePath,
      productRefPath: input.productRefPath,
      sceneRefPath: input.sceneRefPath,
      productType: input.productType,
      expectProduct: input.expectProduct,
    })
    .catch((error) => ({ skipped: true, product: 'pass', scale: 'pass', artifacts: 'pass', reason: `看图检查出错：${String((error as Error)?.message ?? error).slice(0, 120)}` }) as StoryboardFrameVisionReview)
  if (review.skipped) {
    return { status: 'warning', score: Math.min(score, 80), reasons: [...reasons, `只做了基础检查，没做 AI 看图检查（${review.reason || '不可用'}）`], retry: false }
  }
  const failures: string[] = []
  if (input.expectProduct && review.product === 'missing') failures.push('画面里没有商品')
  if (input.expectProduct && review.product === 'fail') failures.push('商品和商品图不是同一款（变样了）')
  if (review.scale === 'too_large') failures.push('商品画得比真实大小大')
  if (review.scale === 'too_small') failures.push('商品画得比真实大小小')
  if (review.artifacts === 'fail') failures.push('画面有明显瑕疵（多出商品 / 乱码文字 / 畸形）')
  if (failures.length) {
    return { status: 'failed', score: Math.max(0, score - 30 * failures.length), reasons: [...failures, ...(review.reason ? [review.reason] : []), ...reasons], retry: true }
  }
  return { status: reasons.length ? 'warning' : 'passed', score, reasons: ['AI 看图检查通过', ...reasons], retry: false }
}

/**
 * AI 看图检查 AI 合成出的分镜图：商品是不是同一款、大小对不对、有没有明显瑕疵。
 * 只用 GRS.AI 的对话模型（和图生视频摆放检查同一个），没配就跳过。
 */
export async function reviewStoryboardFrameWithVision(input: {
  credentials: ModelCredentials
  framePath: string
  productRefPath?: string
  sceneRefPath?: string
  productType?: string
  expectProduct: boolean
}): Promise<StoryboardFrameVisionReview> {
  const skipped = (reason: string): StoryboardFrameVisionReview => ({ skipped: true, product: 'pass', scale: 'pass', artifacts: 'pass', reason })
  const key = String(input.credentials.grsaiApiKey || '').trim()
  if (!key) return skipped('没配置 GRS.AI')
  const productRef = String(input.productRefPath || '').trim()
  if (!productRef || !existsSync(productRef)) return skipped('没有商品图')
  if (!existsSync(input.framePath)) return skipped('分镜图不存在')
  const sceneRef = String(input.sceneRefPath || '').trim()
  const hasScene = Boolean(sceneRef && existsSync(sceneRef))
  const host = String(input.credentials.grsaiHost || 'https://grsaiapi.com').trim().replace(/\/+$/, '') || 'https://grsaiapi.com'
  const model = String(input.credentials.grsaiAnalysisModel || 'gemini-3.1-pro').trim() || 'gemini-3.1-pro'
  const content: Array<Record<string, unknown>> = [
    {
      type: 'text',
      text: [
        'You check one generated storyboard frame for a product video.',
        'Image 1 = the authoritative product photo.',
        hasScene ? 'Image 2 = the original reference video frame (composition reference only).' : '',
        `Image ${hasScene ? 3 : 2} = the generated frame to check.`,
        input.expectProduct
          ? 'product: "pass" if the product in the generated frame is clearly the same design as Image 1 (shape, color, material, parts). "fail" if it was redesigned or looks like a different item. "missing" if the product is not visible.'
          : 'product: this shot may not need the product; answer "pass" unless a clearly wrong product appears.',
        'scale: compare the product size with nearby body parts or objects using its real-world size. "too_large" or "too_small" only when it is obvious to a normal viewer, otherwise "pass".',
        'artifacts: "fail" if there are duplicated products that should not be there, garbled text or watermarks, or deformed hands/fingers/faces. Otherwise "pass".',
        'Ignore small lighting or color-temperature differences.',
        'Return JSON only: {"product":"pass","scale":"pass","artifacts":"pass","reason":""}',
        `Product category: ${String(input.productType || 'general').trim() || 'general'}.`,
      ]
        .filter(Boolean)
        .join('\n'),
    },
    { type: 'image_url', image_url: { url: await imageDataUrl(productRef) } },
    ...(hasScene ? [{ type: 'image_url', image_url: { url: await imageDataUrl(sceneRef) } }] : []),
    { type: 'image_url', image_url: { url: await imageDataUrl(input.framePath) } },
  ]
  try {
    const res = await fetchChat(`${host}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        stream: false,
        temperature: 0,
        messages: [
          { role: 'system', content: 'You are a precise JSON-only image quality reviewer.' },
          { role: 'user', content },
        ],
      }),
      timeoutMs: 2 * 60 * 1000,
    })
    const text = await res.text()
    if (!res.ok) return skipped(`看图接口 HTTP ${res.status}`)
    const parsed = JSON.parse(extractJsonObjectText(extractModelMessageContent(text)))
    const productRaw = String(parsed?.product || '').trim().toLowerCase()
    const scaleRaw = String(parsed?.scale || '').trim().toLowerCase()
    return {
      skipped: false,
      product: productRaw === 'fail' ? 'fail' : productRaw === 'missing' ? 'missing' : 'pass',
      scale: scaleRaw === 'too_large' || scaleRaw === 'too_small' ? scaleRaw : 'pass',
      artifacts: String(parsed?.artifacts || '').trim().toLowerCase() === 'fail' ? 'fail' : 'pass',
      reason: String(parsed?.reason || '').trim().slice(0, 300),
    }
  } catch (error) {
    return skipped(`看图检查出错：${String((error as Error)?.message ?? error).slice(0, 120)}`)
  }
}

/**
 * 重出后仍不合格：降成 warning 并写清原因（写进 shot.frameQualityStatus / frameQualityReasons，
 * 不碰成片门禁看的 shot.qualityStatus），让视频阶段 / 用户 / AI 店长决定。
 */
export function finalizeStoryboardFrameQuality(result: StoryboardFrameQualityResult, retried: boolean): StoryboardFrameQualityResult {
  if (result.status !== 'failed') return result
  return {
    ...result,
    status: 'warning',
    reasons: [`分镜图质检未通过${retried ? '（已自动重出 1 次）' : ''}：${result.reasons.join('；')}`],
    retry: false,
  }
}

/* ------------------------------------------------------------------ 给 AI 店长 / 自动流程 */

export type ProjectFrameAutoShotResult = {
  shotId: string
  index: number
  ok: boolean
  framePath?: string
  /** real_product = 贴真实商品 + 融合；ai_compose = AI 合成 */
  source?: 'real_product' | 'ai_compose'
  /** 没贴真实商品的原因（中文） */
  fallbackReason?: string
  /** 出图质检结论（shot.frameQualityStatus） */
  qualityStatus?: ShotQualityStatus
  qualityScore?: number
  qualityReasons: string[]
  error?: string
}

export type ProjectFramesAutoSummary = {
  projectId: string
  total: number
  ready: number
  failed: number
  realProduct: number
  aiCompose: number
  needsAttention: number
  shots: ProjectFrameAutoShotResult[]
}

/** 只读：项目每一镜的首帧情况（不出图）。AI 店长判断要不要重出、哪镜要人看。 */
export async function summarizeProjectFrames(project: CloneProject): Promise<ProjectFramesAutoSummary> {
  return await summarizeProjectFrameShots(project)
}

async function summarizeProjectFrameShots(project: CloneProject, shotIds?: string[]): Promise<ProjectFramesAutoSummary> {
  const wanted = new Set((shotIds ?? []).map(String).filter(Boolean))
  const shots = (project.blueprint?.shots ?? [])
    .filter((shot) => !wanted.size || wanted.has(shot.id))
    .slice()
    .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
  const results: ProjectFrameAutoShotResult[] = []
  for (const shot of shots) {
    const framePath = String(shot.gptFirstFramePath || shot.generatedFirstFramePath || '').trim()
    const ok = Boolean(framePath && existsSync(framePath))
    const state = await readRealProductFrameState(project.id, shot.id)
    const source = ok ? (state?.source === 'real_product' && state.framePath === framePath ? 'real_product' : 'ai_compose') : undefined
    results.push({
      shotId: shot.id,
      index: Number(shot.index ?? 0),
      ok,
      framePath: ok ? framePath : undefined,
      source,
      fallbackReason: source === 'ai_compose' ? state?.message : undefined,
      qualityStatus: shot.frameQualityStatus,
      qualityScore: shot.frameQualityScore,
      qualityReasons: Array.isArray(shot.frameQualityReasons) ? shot.frameQualityReasons.map(String) : [],
      error: ok ? undefined : String(shot.gptFrameError || shot.error || '').trim() || '还没有分镜图',
    })
  }
  return {
    projectId: project.id,
    total: results.length,
    ready: results.filter((item) => item.ok).length,
    failed: results.filter((item) => !item.ok).length,
    realProduct: results.filter((item) => item.source === 'real_product').length,
    aiCompose: results.filter((item) => item.source === 'ai_compose').length,
    needsAttention: results.filter((item) => !item.ok || item.qualityStatus === 'warning' || item.qualityStatus === 'failed').length,
    shots: results,
  }
}

/**
 * 一次把项目所有分镜首帧出完（AI 店长 / 自动流程用），返回每镜结果。
 * 走和界面「生成分镜图」同一个入口（cloneService.generateAllShotFrames → generateGptShotFrames），
 * 所以贴真实商品、退回 AI 合成、质检重出、重试上限都一样。
 * 前提和界面一致：项目已绑定商品、已出身份定妆图；不满足时每镜的 error 里会写原因。
 */
export async function generateProjectFramesAuto(input: {
  projectId: string
  /** 只补没出的（默认 true）；false = 全部重出 */
  onlyMissing?: boolean
  forceRegenerate?: boolean
  shotIds?: string[]
  concurrency?: number
}): Promise<ProjectFramesAutoSummary & { errors: Array<{ shotId: string; index: number; reason: string }> }> {
  const [{ cloneService }, { cloneRepo }] = await Promise.all([import('./service'), import('./repo')])
  const generated = await cloneService.generateAllShotFrames({
    cloneProjectId: input.projectId,
    which: 'start',
    onlyMissing: input.onlyMissing !== false,
    forceRegenerate: Boolean(input.forceRegenerate),
    shotIds: input.shotIds,
    concurrency: input.concurrency,
  })
  const latest = (await cloneRepo.getProject(input.projectId)) || generated.project
  if (!latest) throw new Error('复刻项目不存在')
  const summary = await summarizeProjectFrameShots(latest, input.shotIds)
  const errorByShot = new Map((generated.errors ?? []).map((item: { shotId: string; reason: string }) => [item.shotId, item.reason]))
  for (const shot of summary.shots) {
    if (!shot.ok && errorByShot.has(shot.shotId)) shot.error = errorByShot.get(shot.shotId)
  }
  return { ...summary, errors: generated.errors ?? [] }
}
