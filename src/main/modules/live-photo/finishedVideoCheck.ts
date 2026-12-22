import { existsSync } from 'node:fs'
import PQueue from 'p-queue'
import { cloneRepo } from '../clone/repo'
import { compareWithReference, shouldAutoExclude, type MatchVerdict } from '../mix-pool/matchCheck'
import { resolveVisionTarget } from '../mix-pool/tagger'
import { queueHitCut } from './hitVideo'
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

async function compareFinishedVideo(item: LivePhotoItem): Promise<MatchVerdict | null> {
  const target = resolveVisionTarget(await cloneRepo.getCredentials())
  if (!target) return null
  return await compareWithReference(
    target,
    { id: `live-${item.id}`, productId: String(item.productId || 'live-photo'), filePath: item.motionVideoPath!, durationSec: Number(item.videoDurationSec) || 6, refImagePath: item.generatedStillPath },
    undefined,
    Boolean(item.videoCloseUpZoom),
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
      const verdict = await (compareOverride ?? compareFinishedVideo)(before)
      if (!verdict) return
      // 看的这一两分钟里用户可能重做了视频、自己标过，或混剪已经比过：以新的为准
      const fresh = await livePhotoRepo.get(item.id)
      if (!needsFinishedVideoCheck(fresh) || finishedAt(fresh) !== finishedAt(before)) return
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
