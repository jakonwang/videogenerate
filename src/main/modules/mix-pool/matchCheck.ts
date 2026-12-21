import { existsSync } from 'node:fs'
import type { PoolClip, PoolSource } from '../../../shared/mixPool'
import { extractJsonObjectText } from '../clone/aiResponse'
import { callVision, type VisionTarget } from './tagger'

/**
 * 「不像原款」自动比对：图生视频约五分之一会把首饰画变（花纹、钻数、扣子、形状），
 * 拿视频里的几帧和出视频用的那张图比，明显变款的自动停用，不进混剪。
 * 只比一次（结果存在图生视频 item.mixCheck 上）；用户手动恢复过的不再自动停用。
 */

/** 模型说「不是同一款」且把握不低于这个值才自动停用，拿不准的留给人看 */
export const AUTO_EXCLUDE_CONFIDENCE = 0.7

export type MatchVerdict = { same: boolean; confidence: number; reason: string }

const SYSTEM = [
  'You are a strict jewelry QA inspector for e-commerce videos.',
  'You compare the jewelry in a REFERENCE photo with frames from an AI-generated video made from that photo.',
  'Only the jewelry design matters: overall shape and outline, motif (bow, flower, heart...), number and layout of stones,',
  'plain metal vs pavé, clasp / hook / hoop style, dangling parts, metal color, relative size on the ear or hand.',
  'Ignore lighting, camera angle, motion blur, background, skin, hair, hands and small reflections.',
  'Reply with JSON only.',
].join(' ')

function instruction(frameCount: number) {
  return [
    `Image 1 is the REFERENCE photo. Images 2-${frameCount + 1} are frames from the video, in time order.`,
    'Is the jewelry in EVERY video frame the same product design as the reference?',
    'Answer "same": false if in any frame the design clearly changed (e.g. plain metal became full of stones, a twisted clasp became a different clasp, the bow lost or gained loops, an earring became much bigger, extra parts appeared or disappeared).',
    'If the jewelry is too small or blurry to judge, answer same: true with low confidence.',
    'JSON: {"same": boolean, "confidence": number 0-1, "reason": "one short sentence in Simplified Chinese naming what changed, or 一致"}',
  ].join('\n')
}

/** 视频里拿来比的帧：开头、中间、结尾，最多 4 张（结尾最容易变款） */
export function framesToCompare(clips: PoolClip[]): string[] {
  const ordered = [...clips].sort((a, b) => a.startSec - b.startSec)
  const all = ordered.flatMap((c) => c.framePaths).filter((p) => p && existsSync(p))
  if (all.length <= 4) return all
  const pick = [0, Math.floor(all.length / 3), Math.floor((all.length * 2) / 3), all.length - 1]
  return [...new Set(pick)].map((i) => all[i]!)
}

export function parseVerdict(content: string): MatchVerdict | null {
  try {
    const raw = JSON.parse(extractJsonObjectText(content))
    if (typeof raw?.same !== 'boolean') return null
    const confidence = Math.max(0, Math.min(1, Number(raw.confidence)))
    return { same: raw.same, confidence: Number.isFinite(confidence) ? confidence : 0.5, reason: String(raw.reason ?? '').trim().slice(0, 80) }
  } catch {
    return null
  }
}

export function shouldAutoExclude(v: MatchVerdict | null | undefined) {
  return Boolean(v && !v.same && v.confidence >= AUTO_EXCLUDE_CONFIDENCE)
}

export async function compareWithReference(target: VisionTarget, source: PoolSource, clips: PoolClip[]): Promise<MatchVerdict | null> {
  const ref = source.refImagePath
  if (!ref || !existsSync(ref)) return null
  const frames = framesToCompare(clips)
  if (!frames.length) return null
  const parts = [{ text: instruction(frames.length) }, { text: 'REFERENCE:' }, { imagePath: ref }, { text: 'VIDEO FRAMES:' }, ...frames.map((imagePath) => ({ imagePath }))]
  return parseVerdict(await callVision(target, SYSTEM, parts, 90_000))
}
