import { existsSync } from 'node:fs'
import PQueue from 'p-queue'
import { cloneRepo } from '../clone/repo'
import { withSpendOwner } from '../clone/spendLog'
import { runFfmpeg } from '../ffmpeg/runner'
import { compareWithReference, matchKindOf, shouldAutoExclude, type MatchVerdict } from '../mix-pool/matchCheck'
import { resolveVisionTarget } from '../mix-pool/tagger'
import { checkHitClip } from './hitClipCheck'
import { queueHitCut } from './hitVideo'
import { appendLivePhotoLogs, buildLivePhotoLog, livePhotoRoot } from './locateCache'
import { livePhotoRepo } from './repo'
import { resolveShotGroupKind } from '../../../shared/livePhotoShots'
import type { LivePhotoItem } from './types'

/**
 * 视频一做完就自动看一遍：首饰变没变款、有没有重影 / 猛转头露脸 / 手变形，有问题的直接在卡片上标出来。
 * 以前要等拿去混剪才比，直接下载发布的坏视频没人提醒（2026-12-22 看 73 条，10 条不能用却都显示「已完成」）。
 * 在后台慢慢看，不挡出片；没看成的（没有看图模型、超时）留给混剪时再比。
 */
const queue = new PQueue({ concurrency: 2 })
/** 正在看的任务 → 它是哪一组的（爆款拍法要整组看完才剪） */
const waiting = new Map<string, string>()

type Compare = (item: LivePhotoItem) => Promise<MatchVerdict | null>
let compareOverride: Compare | null = null
/** 测试用：换掉看图模型 */
export function __setFinishedVideoCompareForTest(fn: Compare | null) {
  compareOverride = fn
}

export function needsFinishedVideoCheck(item: LivePhotoItem | null | undefined): item is LivePhotoItem {
  return Boolean(
    item && item.packagingStatus === 'completed' && !item.mixCheck && item.mixExcluded === undefined &&
    resolveShotGroupKind(item.productSnapshot?.type) &&
    item.motionVideoPath && existsSync(item.motionVideoPath) &&
    item.generatedStillPath && existsSync(item.generatedStillPath),
  )
}

/**
 * 一镜到底的视频中途突然切了镜头（换成另一只耳朵、换了角度）：抽几帧给看图模型看会漏，量前后两帧的变化就很准。
 * 2026-12-22 实测：跳变 0.28、0.41，猛转头 0.18，其余 76 段好视频都不到 0.08。
 */
const JUMP_SCORE = 0.15
export async function findVideoJump(path: string): Promise<number | null> {
  let at = 0
  let jump: number | null = null
  await runFfmpeg({
    args: ['-hide_banner', '-threads', '2', '-i', path, '-an', '-vf', `scale=180:-2,select='gt(scene,${JUMP_SCORE})',metadata=print:file=-`, '-f', 'null', '-'],
    onStdout: (line) => {
      at = Number(/pts_time:([\d.]+)/.exec(line)?.[1] ?? at)
      if (jump === null && line.includes('scene_score=')) jump = at
    },
  })
  return jump
}

/** 跳变之后的画面不能用；看图模型说更早就坏了的，听更早的 */
export function withJump(verdict: MatchVerdict | null, jump: number | null): MatchVerdict | null {
  if (jump === null) return verdict
  const good = Math.max(0, Math.round((jump - 0.1) * 10) / 10)
  if (verdict && !verdict.same) return { ...verdict, goodUntilSec: Math.min(good, verdict.goodUntilSec ?? 0) }
  return { same: false, glitch: true, confidence: 1, reason: '画面中途突然跳了一下', goodUntilSec: good }
}

/** 两种看法合起来：谁说坏了听谁的，都说坏了听更早的 */
export function worstVerdict(whole: MatchVerdict | null, close: MatchVerdict | null): MatchVerdict | null {
  if (!whole || !close) return whole ?? close
  if (close.same) return whole
  return whole.same ? close : { ...close, goodUntilSec: Math.min(whole.goodUntilSec ?? 0, close.goodUntilSec ?? 0) }
}

async function compareFinishedVideo(item: LivePhotoItem): Promise<MatchVerdict | null> {
  const jump = await findVideoJump(item.motionVideoPath!).catch(() => null)
  const hit = item.replaceMode === 'hit' ? item.hitShot : undefined
  if (!hit?.region) return withJump(await compareByVision(item), jump)
  const region = hit.region
  const target = resolveVisionTarget(await cloneRepo.getCredentials())
  // 整张看画面坏没坏，放大看耳环变没变。放大那次没看成就抛错重来，不能当成没问题
  const [whole, close] = await Promise.all([
    compareByVision(item).catch(() => null),
    target
      ? checkHitClip({ target, videoPath: item.motionVideoPath!, stillPath: item.generatedStillPath!, productPath: item.productSnapshot?.coverImagePath, region, design: hit.facts?.design || '', workDir: livePhotoRoot(item.id) })
      : null,
  ])
  if (target && !close) throw new Error('放大看耳环没看成')
  return withJump(worstVerdict(whole, close), jump)
}

/** 爆款拍法：好画面不够长，自动把这段视频重做一次（图不重画）。只重做一次，还不行就停用、等人看 */
async function redoHitVideo(item: LivePhotoItem, verdict: MatchVerdict) {
  await livePhotoRepo.upsert({
    ...appendLivePhotoLogs(item, [buildLivePhotoLog(`[live-photo] 爆款拍法：这段视频不能用（${verdict.reason}），自动重做一次`)]),
    hitShot: { ...item.hitShot!, videoRedone: true },
  })
  const { livePhotoService } = await import('./service')
  await livePhotoService.retry({ id: item.id, videoOnly: true })
}

async function compareByVision(item: LivePhotoItem): Promise<MatchVerdict | null> {
  const target = resolveVisionTarget(await cloneRepo.getCredentials())
  if (!target) return null
  return await compareWithReference(
    target,
    { id: `live-${item.id}`, productId: String(item.productId || 'live-photo'), filePath: item.motionVideoPath!, durationSec: Number(item.videoDurationSec) || 6, refImagePath: item.generatedStillPath },
    undefined,
    Boolean(item.videoCloseUpZoom),
    undefined,
    undefined,
    matchKindOf(item.productSnapshot),
  )
}

const finishedAt = (item: LivePhotoItem) => Number(item.autoFlowStatus?.lastCompletedAt) || 0

function cutWhenGroupChecked(item: LivePhotoItem) {
  if (item.shotGroup && ![...waiting.values()].includes(item.shotGroup.id)) queueHitCut(item)
}

export function queueFinishedVideoCheck(item: LivePhotoItem | null | undefined) {
  // 爆款拍法：看完款式再剪，坏的不剪进去
  if (item?.packagingStatus === 'completed' && !needsFinishedVideoCheck(item)) cutWhenGroupChecked(item)
  if (!needsFinishedVideoCheck(item) || waiting.has(item.id)) return
  waiting.set(item.id, String(item.shotGroup?.id || ''))
  void queue
    .add(async () => {
      const before = await livePhotoRepo.get(item.id)
      if (!needsFinishedVideoCheck(before)) return
      const compare = compareOverride ?? compareFinishedVideo
      // 看图接口偶尔超时：再看一次，别让没看过的视频直接剪进成片
      const verdict = await withSpendOwner({ job: `livephoto:${before.id}`, product: before.productId }, () => compare(before).catch(() => compare(before)).catch(() => compare(before)))
      if (!verdict) return
      // 看的这一两分钟里用户可能重做了视频、自己标过，或混剪已经比过：以新的为准
      const fresh = await livePhotoRepo.get(item.id)
      if (!needsFinishedVideoCheck(fresh) || finishedAt(fresh) !== finishedAt(before)) return
      if (fresh.replaceMode === 'hit' && fresh.hitShot && !fresh.hitShot.videoRedone && shouldAutoExclude(verdict)) return await redoHitVideo(fresh, verdict)
      await livePhotoRepo.upsert({ ...fresh, mixCheck: { ...verdict, checkedAt: Date.now() }, ...(shouldAutoExclude(verdict) ? { mixExcluded: true } : {}) })
    })
    .catch((error) => console.warn('[live-photo] finished video check failed', String((error as Error)?.message || error).slice(0, 200)))
    .finally(() => {
      waiting.delete(item.id)
      cutWhenGroupChecked(item)
    })
}

/** 测试收尾用：等看完再删临时文件（抽帧时视频是占着的），最多等 5 秒 */
export const waitFinishedVideoChecksForTest = () => Promise.race([queue.onIdle(), new Promise<void>((resolve) => setTimeout(resolve, 5_000))])
