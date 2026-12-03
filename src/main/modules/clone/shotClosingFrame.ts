/**
 * 复刻分镜视频的尾帧（参考图生视频 resolveLivePhotoClosingFrame / tk创意室 createTiktokZoomedLastFrame）。
 *
 * 以前：没有单独尾帧时把「首帧」当尾帧传给模型，模型只能原地晃一下再回到起点，画面像 PPT。
 * 现在：
 *   - 分镜本身有不同的尾帧（gptLastFramePath / generatedLastFramePath）→ 照用；
 *   - 前后镜头连续（长镜头 / 接力）→ 保持旧逻辑，交给 service.ts 的接力处理；
 *   - 模型不支持尾帧 → 只传首帧；
 *   - 参考镜头是拉远 / 环绕 → 只传首帧，让模型自己拉开；
 *   - 参考镜头是固定机位 → 原帧当尾帧（锁住画面）；
 *   - 其它（推近 / 手持 / 平移 / 没写）→ 首帧居中放大当尾帧，做可控推近：写明推近放大 18%，其它 10%。
 * 开关：project.policy.shotVideoTuning.closingFrame（见 shotVideoTuning.ts）。
 */
import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { findVideoModelSpec } from '../../../shared/videoModels'
import { resolveApifoxHubCredentials } from './apifoxProfile'
import { resolveCloneShotVideoTuning } from './shotVideoTuning'
import type { CloneProject, ModelCredentials, ShotSpec } from './types'

export type CloneShotCameraIntent = 'push_in' | 'pull_out' | 'static' | 'other'

export type CloneShotClosingFrameStrategy =
  | 'explicit' // 分镜自带不同的尾帧
  | 'continuity' // 连续镜头，交给接力逻辑
  | 'zoom_push_in' // 首帧放大当尾帧
  | 'hold' // 原帧当尾帧（固定机位）
  | 'first_only' // 只传首帧
  | 'disabled' // 开关关闭，旧逻辑

export type CloneShotClosingFrameDecision = {
  /** 传给模型的尾帧；undefined = 只传首帧 */
  lastFramePath?: string
  strategy: CloneShotClosingFrameStrategy
  zoomPercent?: number
  /** 中文说明，写日志用 */
  note: string
}

/** 写在分镜上的尾帧信息，提示词据此补一句「推近到尾帧」 */
export type CloneShotVideoClosingFrameMarker = {
  strategy: CloneShotClosingFrameStrategy
  zoomPercent?: number
  firstFramePath?: string
  lastFramePath?: string
}

const PULL_OUT_PATTERN = /\b(pull(?:s|ing)?[\s-]?(?:back|out|away)|zoom(?:s|ing)?[\s-]?out|dolly(?:ing)?[\s-]?out|widen(?:s|ing)?|reveal(?:s|ing)? the (?:whole|full)|orbit(?:s|ing)?|arc(?:s|ing)? around|rotat(?:e|es|ing) around)\b|拉远|后拉|拉开|环绕|绕拍/i
const PUSH_IN_PATTERN = /\b(push(?:es|ing)?[\s-]?in|zoom(?:s|ing)?[\s-]?in|dolly(?:ing)?[\s-]?in|mov(?:e|es|ing) closer|clos(?:e|es|ing) in|creep(?:s|ing)? in)\b|推近|推进|推镜|拉近|放大/i
const STATIC_PATTERN = /\b(static|locked[\s-]?off|fixed (?:camera|shot|frame)|tripod|still camera|no camera (?:movement|motion))\b|固定机位|固定镜头|静止镜头|定镜/i

/**
 * 参考镜头的运镜意图。只看分析出来的运镜描述（shot.motion 是占位值，老项目还按序号轮换过，不能用）。
 */
export function classifyCloneShotCameraIntent(shot: Pick<ShotSpec, 'cameraDescription' | 'cameraMovement' | 'scriptText'>): CloneShotCameraIntent {
  const text = [shot.cameraMovement, shot.cameraDescription].map((item) => String(item || '').trim()).filter(Boolean).join(' . ')
  const scriptText = String(shot.scriptText || '').trim()
  const sources = text ? [text, scriptText] : [scriptText]
  for (const source of sources) {
    if (!source) continue
    if (PULL_OUT_PATTERN.test(source)) return 'pull_out'
    if (PUSH_IN_PATTERN.test(source)) return 'push_in'
    if (STATIC_PATTERN.test(source)) return 'static'
  }
  return 'other'
}

/**
 * 当前视频接口能不能用尾帧：
 * - 高瑞 / 小扳手且模型在清单里 → 看清单的 lastFrame；
 * - 其它 → 配了「首尾帧」模型就算支持。
 */
export function cloneVideoModelSupportsLastFrame(credentials: ModelCredentials): boolean {
  const cfg = resolveApifoxHubCredentials(credentials, 'video')
  if (!cfg?.enabled) return false
  const provider = String(cfg.videoProvider || '').trim()
  const startEndModel = String(cfg.startEndVideoModel || '').trim()
  if (provider === 'gaorui' || provider === 'xibapi') {
    const spec =
      findVideoModelSpec(`${provider}:${startEndModel}`) ?? findVideoModelSpec(`${provider}:${String(cfg.imageToVideoModel || '').trim()}`)
    if (spec) return spec.lastFrame
  }
  return Boolean(startEndModel)
}

function isContinuousShot(shot: Pick<ShotSpec, 'longTake' | 'continuityWithNext'>) {
  return Boolean(shot.longTake && shot.longTake.shotIds.length > 1) || shot.continuityWithNext === 'continuous'
}

async function getSharp(): Promise<any> {
  const module = await import('sharp')
  return (module as any).default || module
}

/**
 * 首帧居中放大当尾帧（和 tk创意室同样的做法），文件名由首帧路径 + 修改时间 + 比例决定：
 * 同一张首帧反复提交得到同一个尾帧，提交指纹不变，不会绕过防重复提交锁。
 */
export async function createCloneZoomedClosingFrame(input: { firstFramePath: string; outputDir: string; zoomPercent: number }) {
  const zoomPercent = Math.max(5, Math.min(40, Math.round(Number(input.zoomPercent) || 18)))
  let mtime = 0
  try {
    mtime = statSync(input.firstFramePath).mtimeMs
  } catch {
    mtime = 0
  }
  const key = createHash('sha1').update(`${input.firstFramePath}|${mtime}|${zoomPercent}`).digest('hex').slice(0, 16)
  const outputPath = join(input.outputDir, `closing-zoom${zoomPercent}-${key}.png`)
  if (existsSync(outputPath)) return outputPath
  await mkdir(input.outputDir, { recursive: true })
  const sharp = await getSharp()
  const metadata = await sharp(input.firstFramePath).metadata()
  const width = Number(metadata.width || 0)
  const height = Number(metadata.height || 0)
  if (!width || !height) throw new Error('首帧尺寸读取失败，无法生成推近尾帧')
  const scale = 1 + zoomPercent / 100
  const zoomWidth = Math.max(width + 2, Math.round(width * scale))
  const zoomHeight = Math.max(height + 2, Math.round(height * scale))
  await sharp(input.firstFramePath)
    .resize(zoomWidth, zoomHeight, { fit: 'fill' })
    .extract({
      left: Math.floor((zoomWidth - width) / 2),
      top: Math.floor((zoomHeight - height) / 2),
      width,
      height,
    })
    .png()
    .toFile(outputPath)
  return outputPath
}

export function cloneShotClosingFrameDir(projectId: string, shotId: string) {
  return join(getAppPaths().dataDir, 'viral-clone', projectId, 'shots', shotId, 'closing-frame')
}

/**
 * 决定这一镜传给视频模型的尾帧。出错（读图失败等）时退回旧逻辑：首帧当尾帧，并在 note 里说明。
 */
export async function resolveCloneShotClosingFrame(input: {
  project: Pick<CloneProject, 'id' | 'policy'>
  shot: Pick<ShotSpec, 'id' | 'cameraDescription' | 'cameraMovement' | 'scriptText' | 'longTake' | 'continuityWithNext'>
  firstFramePath: string
  /** 分镜自带的尾帧候选（可能为空或和首帧相同） */
  candidateLastFramePath?: string
  credentials: ModelCredentials
  /** 测试用：替换「是否支持尾帧」的判断和放大实现 */
  supportsLastFrame?: boolean
  makeZoomedFrame?: (firstFramePath: string, outputDir: string, zoomPercent: number) => Promise<string>
}): Promise<CloneShotClosingFrameDecision> {
  const first = String(input.firstFramePath || '').trim()
  const candidate = String(input.candidateLastFramePath || '').trim()
  const legacyLast = candidate || first
  if (candidate && candidate !== first && existsSync(candidate)) {
    return { lastFramePath: candidate, strategy: 'explicit', note: '分镜自带尾帧，照用' }
  }
  const tuning = resolveCloneShotVideoTuning(input.project)
  if (!tuning.closingFrame) {
    return { lastFramePath: legacyLast, strategy: 'disabled', note: '尾帧推近已关闭（policy.shotVideoTuning.closingFrame=false），沿用首帧当尾帧' }
  }
  if (isContinuousShot(input.shot)) {
    return { lastFramePath: legacyLast, strategy: 'continuity', note: '连续镜头，尾帧交给接力逻辑' }
  }
  const supports = input.supportsLastFrame ?? cloneVideoModelSupportsLastFrame(input.credentials)
  if (!supports) {
    return { lastFramePath: undefined, strategy: 'first_only', note: '当前视频模型不支持尾帧，只传首帧' }
  }
  const intent = classifyCloneShotCameraIntent(input.shot)
  if (intent === 'pull_out') {
    return { lastFramePath: undefined, strategy: 'first_only', note: '参考镜头是拉远 / 环绕，只传首帧' }
  }
  if (intent === 'static') {
    return { lastFramePath: first, strategy: 'hold', note: '参考镜头是固定机位，原帧当尾帧锁住画面' }
  }
  const zoomPercent = intent === 'push_in' ? 18 : 10
  try {
    const outputDir = cloneShotClosingFrameDir(input.project.id, input.shot.id)
    const lastFramePath = input.makeZoomedFrame
      ? await input.makeZoomedFrame(first, outputDir, zoomPercent)
      : await createCloneZoomedClosingFrame({ firstFramePath: first, outputDir, zoomPercent })
    return { lastFramePath, strategy: 'zoom_push_in', zoomPercent, note: `首帧放大 ${zoomPercent}% 当尾帧，做可控推近` }
  } catch (error: any) {
    return {
      lastFramePath: legacyLast,
      strategy: 'disabled',
      note: `生成推近尾帧失败，退回首帧当尾帧：${String(error?.message || error)}`,
    }
  }
}

export function toCloneShotClosingFrameMarker(decision: CloneShotClosingFrameDecision, firstFramePath: string): CloneShotVideoClosingFrameMarker {
  return {
    strategy: decision.strategy,
    zoomPercent: decision.zoomPercent,
    firstFramePath,
    lastFramePath: decision.lastFramePath,
  }
}

/** 从分镜上读尾帧信息（字段不在 ShotSpec 类型里，按普通 JSON 持久化） */
export function readCloneShotClosingFrameMarker(shot: unknown): CloneShotVideoClosingFrameMarker | undefined {
  const marker = (shot as { videoClosingFrame?: CloneShotVideoClosingFrameMarker } | null | undefined)?.videoClosingFrame
  return marker && typeof marker === 'object' && typeof marker.strategy === 'string' ? marker : undefined
}
