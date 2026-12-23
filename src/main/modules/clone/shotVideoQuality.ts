/**
 * 复刻分镜视频质检：视频出来后抽首 / 中 / 尾三帧，和确认过的首帧一起交给视觉模型，
 * 判断商品有没有漂移（变样、变大变小、换色、文字 logo 变了、零件多了少了）或变形、消失。
 * 不合格且没超过自动重试上限 → 自动重新生成一次（重新生成走原来的视频接口，照常冻结 / 扣点数）。
 *
 * 结果写进分镜：qualityStatus / qualityScore / qualityReasons，
 * 以及额外字段 videoQualityCheck（记录检查的是哪个视频文件、自动重试了几次），避免同一个视频反复检查、反复重试。
 * 开关：project.policy.shotVideoTuning.qualityCheck / maxQualityRetries（见 shotVideoTuning.ts）。
 * 视觉模型调用走 generateChatCompletion（对话类请求，后台计费表里没有这一项，不单独扣点）。
 */
import { spawnMedia } from '../ffmpeg/pool'
import { existsSync } from 'node:fs'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { getFfmpegExecutable } from '../../lib/binariesPath'
import { probeMedia } from '../ffmpeg/probe'
import { extractJsonObjectText } from './aiResponse'
import { finalComposeScheduled, finalGateInFlight, projectBlueprintShots, replaceProjectShot } from './autoRunWorkflow'
import { cloneProductDisplayName } from './prompt'
import { isLocalMockTestMode } from './providerHelpers'
import { cloneRepo } from './repo'
import { resolveCloneShotVideoTuning } from './shotVideoTuning'
import { generateChatCompletion, type ChatImageInput } from './unifiedChat'
import type { CloneProject, ModelCredentials, ShotQualityStatus, ShotSpec } from './types'

export type CloneShotVideoDriftVerdict = {
  status: 'passed' | 'failed' | 'skipped'
  score?: number
  reasons: string[]
  framePaths: string[]
  checkedAt: number
}

/** 存在分镜上的质检记录（字段不在 ShotSpec 类型里，按普通 JSON 持久化） */
export type CloneShotVideoQualityRecord = {
  /** 视频文件标识：路径 + 修改时间 + 大小；变了才重新检查 */
  clipKey: string
  /** 检查时用的首帧；首帧换了（用户重做了分镜图）就重新计重试次数 */
  firstFramePath: string
  status: CloneShotVideoDriftVerdict['status']
  score?: number
  reasons: string[]
  checkedAt: number
  /** 因质检不合格自动重新生成的次数 */
  autoRetryCount: number
  /** 漂移质检写 qualityStatus 之前，技术质检给的结论（漂移质检只能让它变差，不能盖掉） */
  baseQualityStatus?: ShotQualityStatus
}

export type CloneShotVideoQualityGateResult = {
  shotId: string
  index: number
  /** passed=合格；retry_submitted=不合格已自动重生成；failed_kept=不合格但已到重试上限，保留并标黄；skipped=没检查（关闭 / 测试模式 / 已检查过 / 无视频） */
  action: 'passed' | 'retry_submitted' | 'failed_kept' | 'skipped' | 'unchecked'
  verdict?: CloneShotVideoDriftVerdict
  note?: string
}

export type CloneShotVideoDriftJudge = (input: {
  credentials: ModelCredentials
  firstFramePath: string
  framePaths: string[]
  productName: string
}) => Promise<string>

function runFfmpeg(args: string[], timeoutMs = 30_000) {
  return new Promise<{ code: number; stderr: string }>((resolve) => {
    let ffmpeg = ''
    try {
      ffmpeg = getFfmpegExecutable()
    } catch {
      resolve({ code: -1, stderr: '找不到 ffmpeg' })
      return
    }
    const child = spawnMedia(ffmpeg, args, { windowsHide: true })
    let stderr = ''
    let timer: NodeJS.Timeout | undefined
    child.on('spawn', () => { timer = setTimeout(() => child.kill(), timeoutMs) })
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 100_000) stderr += chunk.toString('utf8')
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ code: -1, stderr: String(error?.message || error) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: Number(code ?? -1), stderr })
    })
  })
}

/** 抽帧时间点：开头（避开第一帧本身）、中间、结尾前一点 */
export function shotVideoCheckTimestamps(durationSec: number) {
  const duration = Number(durationSec) || 0
  if (duration <= 0.4) return [0]
  return Array.from(
    new Set([Math.min(0.4, duration * 0.1), duration * 0.5, Math.max(0, duration - 0.25)].map((value) => Math.round(value * 100) / 100)),
  )
}

export async function extractShotVideoCheckFrames(videoPath: string, outputDir: string) {
  const meta = await probeMedia(videoPath)
  const timestamps = shotVideoCheckTimestamps(Number(meta.durationSec || 0))
  await mkdir(outputDir, { recursive: true })
  const framePaths: string[] = []
  for (const [index, at] of timestamps.entries()) {
    const out = join(outputDir, `check-${index + 1}.jpg`)
    const { code, stderr } = await runFfmpeg(['-y', '-hide_banner', '-ss', `${at}`, '-i', videoPath, '-frames:v', '1', '-vf', 'scale=512:-2', '-q:v', '3', out])
    if (code !== 0 || !existsSync(out)) throw new Error(`视频抽帧失败（${at}s）：${stderr.slice(-200)}`)
    framePaths.push(out)
  }
  return framePaths
}

async function toChatImage(path: string, label: string): Promise<ChatImageInput> {
  const ext = extname(path).toLowerCase()
  const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
  return { label, mimeType, base64: (await readFile(path)).toString('base64') }
}

export function buildShotVideoDriftPrompt(productName: string, frameCount: number) {
  return [
    'Return ONLY JSON.',
    `Image 1 is the approved first frame of a short product video. Images 2-${frameCount + 1} are frames sampled from the start, middle and end of the generated video. The product is: ${productName}.`,
    'Compare the product in the sampled frames with Image 1.',
    'Fail when the product clearly changes shape, size relative to the body or scene, color, material, pattern, printed text or logo, or number of parts; or becomes deformed, melted, duplicated, or disappears while the framing should still show it.',
    'Also fail for obvious artifacts: extra fingers or limbs, a distorted face, a different person, garbled new text.',
    'Ignore normal motion, a different angle of the same product, lighting change, motion blur and a smooth camera push-in.',
    'JSON shape: {"product_consistent":true,"product_deformed":false,"product_missing":false,"artifacts":false,"score":90,"reasons":["简短中文原因"]}',
    'score: 0-100, how faithfully the video keeps the product of Image 1. reasons: short Chinese sentences.',
  ].join('\n')
}

const defaultJudge: CloneShotVideoDriftJudge = async (input) => {
  const images = [
    await toChatImage(input.firstFramePath, 'Image 1 (approved first frame):'),
    ...(await Promise.all(input.framePaths.map((path, index) => toChatImage(path, `Image ${index + 2} (video frame):`)))),
  ]
  const result = await generateChatCompletion({
    credentials: input.credentials,
    system: 'You are a strict e-commerce video quality inspector.',
    prompt: buildShotVideoDriftPrompt(input.productName, input.framePaths.length),
    images,
    timeoutMs: 90_000,
  })
  return String(result.content || '')
}

/** 解析视觉模型的回答。解析不了按「没检查」处理，不拦视频 */
export function parseShotVideoDriftVerdict(raw: string): Pick<CloneShotVideoDriftVerdict, 'status' | 'score' | 'reasons'> {
  let parsed: any = null
  try {
    parsed = JSON.parse(extractJsonObjectText(String(raw || '')))
  } catch {
    parsed = null
  }
  if (!parsed || typeof parsed !== 'object') {
    return { status: 'skipped', reasons: ['视觉模型返回内容无法解析，本次未做商品漂移质检'] }
  }
  const reasons = (Array.isArray(parsed.reasons) ? parsed.reasons : [parsed.reasons])
    .map((item: unknown) => String(item ?? '').trim())
    .filter(Boolean)
    .slice(0, 4)
  const scoreRaw = Number(parsed.score)
  const score = Number.isFinite(scoreRaw) ? Math.max(0, Math.min(100, Math.round(scoreRaw))) : undefined
  const problems: string[] = []
  if (parsed.product_consistent === false) problems.push('商品和首帧不一致（变样 / 变色 / 尺寸变化）')
  if (parsed.product_deformed === true) problems.push('商品变形')
  if (parsed.product_missing === true) problems.push('商品在画面中消失')
  if (parsed.artifacts === true) problems.push('画面有明显瑕疵（多手指 / 脸变形 / 换人 / 乱码文字）')
  if (score !== undefined && score < 60) problems.push(`商品还原度评分偏低（${score}）`)
  if (problems.length) return { status: 'failed', score, reasons: [...problems, ...reasons] }
  return { status: 'passed', score, reasons: reasons.length ? reasons : ['商品与首帧一致'] }
}

export async function checkShotVideoProductDrift(input: {
  credentials: ModelCredentials
  videoPath: string
  firstFramePath: string
  productType?: unknown
  outputDir: string
  judge?: CloneShotVideoDriftJudge
  extractFrames?: (videoPath: string, outputDir: string) => Promise<string[]>
}): Promise<CloneShotVideoDriftVerdict> {
  const checkedAt = Date.now()
  let framePaths: string[] = []
  try {
    framePaths = await (input.extractFrames ?? extractShotVideoCheckFrames)(input.videoPath, input.outputDir)
  } catch (error: any) {
    return { status: 'skipped', reasons: [`视频抽帧失败，未做商品漂移质检：${String(error?.message || error)}`], framePaths, checkedAt }
  }
  try {
    const raw = await (input.judge ?? defaultJudge)({
      credentials: input.credentials,
      firstFramePath: input.firstFramePath,
      framePaths,
      productName: cloneProductDisplayName(input.productType),
    })
    return { ...parseShotVideoDriftVerdict(raw), framePaths, checkedAt }
  } catch (error: any) {
    return { status: 'skipped', reasons: [`视觉模型调用失败，未做商品漂移质检：${String(error?.message || error).slice(0, 200)}`], framePaths, checkedAt }
  }
}

export async function computeShotClipKey(videoPath: string) {
  try {
    const info = await stat(videoPath)
    return `${videoPath}|${Math.round(info.mtimeMs)}|${info.size}`
  } catch {
    return ''
  }
}

export function readShotVideoQualityRecord(shot: unknown): CloneShotVideoQualityRecord | undefined {
  const record = (shot as { videoQualityCheck?: CloneShotVideoQualityRecord } | null | undefined)?.videoQualityCheck
  return record && typeof record === 'object' && typeof record.clipKey === 'string' ? record : undefined
}

function resolveShotClipPath(project: CloneProject, shot: ShotSpec) {
  const output = project.shotVideoOutputs?.find((item) => item.shotId === shot.id)
  return String(shot.generatedClipPath || output?.videoPath || output?.localPath || '').trim()
}

function resolveShotCheckFirstFrame(shot: ShotSpec) {
  const marker = (shot as { videoClosingFrame?: { firstFramePath?: string } }).videoClosingFrame
  return String(
    marker?.firstFramePath ||
      (shot.uploadedImagePath && shot.replaceMode === 'upload_image_to_video' ? shot.uploadedImagePath : '') ||
      (shot.gptFrameConfirmed && shot.gptFirstFramePath ? shot.gptFirstFramePath : '') ||
      shot.generatedFirstFramePath ||
      shot.gptFirstFramePath ||
      shot.uploadedImagePath ||
      '',
  ).trim()
}

/** 用户自己上传替换的视频：不是 AI 生成的，不做漂移质检，更不能自动重新生成把它换掉 */
export function isUserReplacedShotVideo(project: CloneProject, shot: ShotSpec) {
  const output = project.shotVideoOutputs?.find((item) => item.shotId === shot.id)
  return (
    String(output?.source || '').trim() === 'uploaded_replacement' ||
    String(shot.replacementMode || '').trim() === 'local_video' ||
    Boolean(String(shot.uploadedAssetPath || '').trim())
  )
}

/**
 * 本功能上线前就下载好的视频（老项目）：只检查、打标，不自动重新生成（避免打开老项目就自动扣点、成片和分镜对不上）。
 * 按视频文件的修改时间判断：这之后下载的才算新视频。
 */
export const SHOT_VIDEO_QUALITY_AUTO_REGENERATE_SINCE_MS = Date.parse('2026-12-03T00:00:00+08:00')

function clipMtimeFromKey(clipKey: string) {
  const parts = String(clipKey || '').split('|')
  const value = Number(parts[parts.length - 2])
  return Number.isFinite(value) ? value : 0
}

/** 成片在合成 / 已合成：分镜不合格只打标，不自动重新生成（否则合成读到一半文件被删，或成片和分镜对不上） */
export function isProjectFinalComposeBusyOrDone(project: CloneProject) {
  const status = String(project.finalCompose?.status || '').trim()
  return (
    finalGateInFlight.has(project.id) ||
    finalComposeScheduled.has(project.id) ||
    status === 'composing' ||
    status === 'done' ||
    Boolean(String(project.finalCompose?.outputPath || '').trim())
  )
}

type ShotVideoQualityTarget =
  | { ok: true; clipPath: string; firstFramePath: string; clipKey: string; previous?: CloneShotVideoQualityRecord }
  | { ok: false; note: string }

async function resolveShotVideoQualityTarget(
  project: CloneProject,
  shot: ShotSpec,
  credentials: ModelCredentials,
  options: { hasCustomJudge?: boolean } = {},
): Promise<ShotVideoQualityTarget> {
  if (!resolveCloneShotVideoTuning(project).qualityCheck) return { ok: false, note: '视频质检已关闭（policy.shotVideoTuning.qualityCheck=false）' }
  if (!options.hasCustomJudge && (isLocalMockTestMode(credentials) || shot.generatedSource === 'mock' || shot.isMock)) {
    return { ok: false, note: '本地测试模式，不做视频质检' }
  }
  if (isUserReplacedShotVideo(project, shot)) return { ok: false, note: '用户上传替换的视频，不做视频质检' }
  const clipPath = resolveShotClipPath(project, shot)
  if (!clipPath || !existsSync(clipPath)) return { ok: false, note: '分镜还没有视频' }
  const firstFramePath = resolveShotCheckFirstFrame(shot)
  if (!firstFramePath || !existsSync(firstFramePath)) return { ok: false, note: '找不到首帧，无法比对' }
  const clipKey = await computeShotClipKey(clipPath)
  if (!clipKey) return { ok: false, note: '读不到视频文件' }
  return { ok: true, clipPath, firstFramePath, clipKey, previous: readShotVideoQualityRecord(shot) }
}

/** 这个分镜的视频还没做过漂移质检（质检会真的去查它，不是被跳过）：自动合成前要先等它查完 */
export async function isShotVideoQualityGatePending(project: CloneProject, shot: ShotSpec, credentials: ModelCredentials) {
  const target = await resolveShotVideoQualityTarget(project, shot, credentials)
  if (!target.ok) return false
  return !(target.previous && target.previous.clipKey === target.clipKey)
}

const QUALITY_STATUS_RANK: Record<ShotQualityStatus, number> = { unchecked: 0, pending: 0, passed: 1, warning: 2, failed: 3 }

/**
 * qualityStatus 是视频 / 成片门禁的总结论，技术质检（时长、分辨率、黑帧）也写它。
 * 漂移质检只能让它变差，不能把技术质检的 warning / failed 改回 passed。
 * 基准：上次之后没人重写过（原因里还留着 [视频质检] 行）→ 用上次记下的技术结论；否则用分镜上现在的结论。
 */
function resolveTechnicalQualityStatus(shot: ShotSpec, previous?: CloneShotVideoQualityRecord): ShotQualityStatus {
  const driftWroteLast = (shot.qualityReasons ?? []).some((item) => String(item).startsWith('[视频质检]'))
  if (driftWroteLast && previous) return previous.baseQualityStatus || 'unchecked'
  return shot.qualityStatus || 'unchecked'
}

function worseQualityStatus(a: ShotQualityStatus, b: ShotQualityStatus): ShotQualityStatus {
  return QUALITY_STATUS_RANK[a] >= QUALITY_STATUS_RANK[b] ? a : b
}

/**
 * 对一个已经出了视频的分镜跑质检，必要时自动重新生成。
 * regenerate 由调用方传入（serviceShotVideo 里是 ensureShotVideoState(..., 'force_regenerate')），避免这里反向依赖 service.ts。
 */
export async function runShotVideoQualityGate(input: {
  projectId: string
  shotId: string
  regenerate: (projectId: string, shotId: string) => Promise<unknown>
  judge?: CloneShotVideoDriftJudge
  extractFrames?: (videoPath: string, outputDir: string) => Promise<string[]>
  /** 已检查过同一个视频也重新检查 */
  force?: boolean
}): Promise<CloneShotVideoQualityGateResult> {
  const project = await cloneRepo.getProject(input.projectId)
  if (!project) return { shotId: input.shotId, index: 0, action: 'skipped', note: '复刻项目不存在' }
  const shot = projectBlueprintShots(project).find((item) => item.id === input.shotId)
  if (!shot) return { shotId: input.shotId, index: 0, action: 'skipped', note: '分镜不存在' }
  const index = Number(shot.index ?? 0)
  const tuning = resolveCloneShotVideoTuning(project)
  const credentials = await cloneRepo.getCredentials()
  const target = await resolveShotVideoQualityTarget(project, shot, credentials, { hasCustomJudge: Boolean(input.judge) })
  if (!target.ok) return { shotId: shot.id, index, action: 'skipped', note: target.note }
  const { clipPath, firstFramePath, clipKey, previous } = target
  if (!input.force && previous && previous.clipKey === clipKey) {
    return {
      shotId: shot.id,
      index,
      action: previous.status === 'passed' ? 'passed' : previous.status === 'failed' ? 'failed_kept' : 'unchecked',
      verdict: { status: previous.status, score: previous.score, reasons: previous.reasons, framePaths: [], checkedAt: previous.checkedAt },
      note: '这个视频已经检查过',
    }
  }
  const retriesSoFar = previous && previous.firstFramePath === firstFramePath ? Number(previous.autoRetryCount || 0) : 0
  const verdict = await checkShotVideoProductDrift({
    credentials,
    videoPath: clipPath,
    firstFramePath,
    productType: shot.productType,
    outputDir: join(clipPath, '..', 'quality-check'),
    judge: input.judge,
    extractFrames: input.extractFrames,
  })
  // 抽帧 + 视觉模型要几十秒：这期间用户可能重新生成、上传替换，或者已经进了合成。重新读项目再决定
  const latest = await cloneRepo.getProject(project.id)
  const latestShot = latest ? projectBlueprintShots(latest).find((item) => item.id === shot.id) : undefined
  if (!latest || !latestShot) return { shotId: shot.id, index, action: 'skipped', note: '质检期间分镜已不存在' }
  if (isUserReplacedShotVideo(latest, latestShot)) {
    return { shotId: shot.id, index, action: 'skipped', verdict, note: '质检期间用户上传了替换视频，放弃本次结论' }
  }
  const latestClipPath = resolveShotClipPath(latest, latestShot)
  const latestClipKey = latestClipPath && existsSync(latestClipPath) ? await computeShotClipKey(latestClipPath) : ''
  if (latestClipKey !== clipKey) {
    return { shotId: shot.id, index, action: 'skipped', verdict, note: '质检期间这一镜的视频已经换了（重新生成 / 替换），放弃本次结论' }
  }
  // 长镜头多个分镜共用一个任务，单独重生成会打乱整组，只检查不重试
  const isLongTakeMember = Boolean(latestShot.longTake && latestShot.longTake.shotIds.length > 1)
  const isLegacyClip = clipMtimeFromKey(clipKey) < SHOT_VIDEO_QUALITY_AUTO_REGENERATE_SINCE_MS
  const composeLocked = isProjectFinalComposeBusyOrDone(latest)
  const canRetry =
    verdict.status === 'failed' && !isLongTakeMember && !isLegacyClip && !composeLocked && retriesSoFar < tuning.maxQualityRetries
  const record: CloneShotVideoQualityRecord = {
    clipKey,
    firstFramePath,
    status: verdict.status,
    score: verdict.score,
    reasons: verdict.reasons,
    checkedAt: verdict.checkedAt,
    autoRetryCount: canRetry ? retriesSoFar + 1 : retriesSoFar,
    baseQualityStatus: resolveTechnicalQualityStatus(latestShot, previous),
  }
  const technicalStatus = record.baseQualityStatus || 'unchecked'
  const keepNote = isLongTakeMember
    ? '长镜头分镜不单独重生成'
    : isLegacyClip
      ? '旧视频只标记不自动重新生成'
      : composeLocked
        ? '成片已在合成 / 已合成，只标记不自动重新生成'
        : `已到自动重试上限（${tuning.maxQualityRetries} 次）`
  const reasonLines = verdict.reasons.map((item) => `[视频质检] ${item}`)
  const keptReasons = (latestShot.qualityReasons ?? []).filter((item) => !String(item).startsWith('[视频质检]'))
  const patch: Record<string, unknown> = { videoQualityCheck: record }
  if (verdict.status === 'passed') {
    const merged = worseQualityStatus(technicalStatus, 'passed')
    patch.qualityStatus = merged
    // 分数只在总结论就是「合格」时才换成视觉模型的分；技术警告保留原分数
    if (merged === 'passed') patch.qualityScore = verdict.score ?? latestShot.qualityScore
    patch.qualityReasons = [...keptReasons, ...reasonLines]
  } else if (verdict.status === 'failed') {
    patch.qualityStatus = worseQualityStatus(technicalStatus, 'warning')
    patch.qualityScore = verdict.score ?? latestShot.qualityScore
    patch.qualityReasons = [
      ...keptReasons,
      ...reasonLines,
      canRetry
        ? `[视频质检] 商品有漂移，已自动重新生成（第 ${retriesSoFar + 1} 次）`
        : `[视频质检] ${keepNote}，建议手动重新生成或换一张分镜图`,
    ]
    patch.retrySuggestion = '商品有漂移：可重新生成，或先重做这一镜的分镜图'
  } else {
    patch.qualityReasons = [...keptReasons, ...reasonLines]
  }
  replaceProjectShot(latest, shot.id, patch as Partial<ShotSpec>)
  await cloneRepo.upsertProject(latest)
  console.log('[clone-debug] shot-video-quality-gate', {
    projectId: latest.id,
    shotId: shot.id,
    status: verdict.status,
    score: verdict.score,
    reasons: verdict.reasons,
    retriesSoFar,
    canRetry,
    isLegacyClip,
    composeLocked,
  })
  if (verdict.status === 'passed') return { shotId: shot.id, index, action: 'passed', verdict }
  if (verdict.status === 'skipped') return { shotId: shot.id, index, action: 'unchecked', verdict }
  if (!canRetry) return { shotId: shot.id, index, action: 'failed_kept', verdict, note: keepNote }
  try {
    await input.regenerate(latest.id, shot.id)
    // 重新生成会清掉质检字段以外的状态；把记录再写一次，保证重试次数不丢
    const afterRegenerate = await cloneRepo.getProject(latest.id)
    if (afterRegenerate) {
      replaceProjectShot(afterRegenerate, shot.id, { videoQualityCheck: record } as unknown as Partial<ShotSpec>)
      await cloneRepo.upsertProject(afterRegenerate)
    }
    return { shotId: shot.id, index, action: 'retry_submitted', verdict, note: '商品有漂移，已自动重新生成' }
  } catch (error: any) {
    return { shotId: shot.id, index, action: 'failed_kept', verdict, note: `自动重新生成失败：${String(error?.message || error)}` }
  }
}
