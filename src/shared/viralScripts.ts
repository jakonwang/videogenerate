/**
 * 爆款脚本：一条爆款从头到尾怎么拍的（开头是什么、每一段多长、怎么展示）。选参考时在同品类的脚本里按销量随机抽。
 * 这里只有类型和算法（纯函数）；从任务里收脚本、存取在 main/modules/viral-shoot/scriptLibrary.ts。
 */
import type { ReferenceVet } from './referenceVet'
import { isRingDesign } from './viralFacts'
import type { ViralKind } from './viralKinds'
import { stockDistance } from './viralImageStock'
import { isWornAction, minEarPercent, type ViralShot, type ViralShotAction, type ViralShotCard } from './viralShoot'

/** 原片里的一段，按先后排 */
export type ViralBeat = Pick<ViralShot, 'action' | 'startSec' | 'endSec' | 'frameSec' | 'setup' | 'framing' | 'motion' | 'faceVisible' | 'closePct'>
export type ViralScript = {
  /** 参考编号，和投放、达人、竞品说的是同一个 */
  id: string
  kind: ViralKind
  beats: ViralBeat[]
  /** 开头那一段的摆法 */
  opening: ViralShotAction
  /** 从头到尾几秒 */
  durationSec: number
  light: string
  summary: string
  /** 只留下了其中一两段，不是整条：以后看到整条的就换掉 */
  partial?: true
  at: number
}

export function scriptOf(input: { id: string; kind: ViralKind; card: Pick<ViralShotCard, 'shots' | 'light' | 'summary'>; partial?: boolean; at: number }): ViralScript | null {
  const beats = [...input.card.shots].sort((a, b) => a.startSec - b.startSec).map(({ action, startSec, endSec, frameSec, setup, framing, motion, faceVisible, closePct }) => ({ action, startSec, endSec, frameSec, setup, framing, motion, faceVisible, ...(closePct === undefined ? {} : { closePct }) }))
  if (!input.id || !beats.length) return null
  return { id: input.id, kind: input.kind, beats, opening: beats[0]!.action, durationSec: beats.at(-1)!.endSec, light: input.card.light || '', summary: input.card.summary || '', ...(input.partial ? { partial: true as const } : {}), at: input.at }
}

/** 选参考要看的：开头怎么拍、哪种摆法最长、拿在手里的占多少 */
export type ScriptLook = {
  opening: ViralShotAction
  pose: ViralShotAction
  inHand: number
  /** 开头那段整只耳朵占画面高百分之几；没量过就没有 */
  openPct?: number
  /** 只有体检的：大概多远 */
  distance?: ReferenceVet['distance']
  /** 有手拿的画面，去掉以后剩下的看着都一样 */
  flat?: true
}

// 和 viralShoot.ts 的 isRingInHand 一样：只捏着一只（hold）圈形款也能拍
const IN_HAND: ViralShotAction[] = ['pair', 'rest', 'compare']
const isInHand = (action: ViralShotAction) => IN_HAND.includes(action)
/** 单看一张图，只戴着、碰一下、转个头是一个样；远近不同才算两种画面 */
const pictureOf = (beat: ViralBeat) => `${beat.action === 'touch' || beat.action === 'turn' ? 'worn' : beat.action} ${stockDistance(beat)}`

/** 有整条脚本就按脚本，没有就按体检的标签；都没有就是不知道 */
export function scriptLook(script?: ViralScript, vet?: Pick<ReferenceVet, 'pose' | 'poses'> & Partial<Pick<ReferenceVet, 'distance'>>): ScriptLook | undefined {
  if (script && !(script.partial && vet?.poses.length)) {
    const seconds = new Map<ViralShotAction, number>()
    for (const beat of script.beats) seconds.set(beat.action, (seconds.get(beat.action) || 0) + beat.endSec - beat.startSec)
    const total = [...seconds.values()].reduce((sum, value) => sum + value, 0) || 1
    const flat = new Set(script.beats.map((beat) => beat.setup)).size > 1 && script.beats.some((beat) => isInHand(beat.action)) && new Set(script.beats.filter((beat) => !isInHand(beat.action)).map(pictureOf)).size < 2
    const openPct = script.beats[0]!.closePct
    return { ...(openPct === undefined ? {} : { openPct }), ...(flat ? { flat: true as const } : {}), opening: script.opening, pose: [...seconds].sort((a, b) => b[1] - a[1])[0]![0], inHand: [...seconds].reduce((sum, [action, value]) => sum + (isInHand(action) ? value : 0), 0) / total }
  }
  const pose = vet?.pose ?? vet?.poses[0]
  if (!vet || !pose) return undefined
  const poses = vet.poses.length ? vet.poses : [pose]
  // 体检没记各段多长：最长的那种摆法当一半，其余平分
  const others = poses.filter((item) => item !== pose)
  return { ...(vet.distance ? { distance: vet.distance } : {}), opening: poses[0]!, pose, inHand: others.length ? (isInHand(pose) ? 0.5 : 0) + others.filter(isInHand).length / others.length / 2 : Number(isInHand(pose)) }
}

/** 圈形耳环拿在手里一动就变款：开头是手拿的、一半以上是手拿的，不照它拍，也不硬换成戴着 */
export const scriptFits = (look: ScriptLook, design: string | undefined, kind: ViralKind) => !isRingDesign(design, kind) || (!isInHand(look.opening) && look.inHand < 0.5)

/** 圈形款去掉手拿的以后，几个画面拍出来都一样：排到最后 */
export const scriptFlat = (look: ScriptLook, design: string | undefined, kind: ViralKind) => Boolean(look.flat) && isRingDesign(design, kind)

/**
 * 原片开头够不够近：和这款要的最低占比比（minEarPercent），1 = 不用拉近，越小拉得越多，越不像原片。
 * 没量过的返回空。手拿、放盒子开头的没有耳朵可量，也是空。体检写的「头或手占满」有近有远，也当不知道。
 */
export function openingCloseness(look: ScriptLook | undefined, kind: ViralKind, mm?: number, design = ''): number | undefined {
  if (kind !== 'earring') return 1
  if (!look || !isWornAction(look.opening)) return undefined
  const pct = look.openPct ?? (look.distance === 'macro' ? 100 : look.distance === 'medium' ? 10 : look.distance === 'far' ? 5 : undefined)
  return pct === undefined ? undefined : Math.min(1, pct / minEarPercent(mm, design))
}

/** 拉近 1.5 倍以内还像原片，再多就成贴脸了 */
export const SCRIPT_NEAR = 1 / 1.5
/** 不到这么多单的，有别的可用时不用 */
export const SCRIPT_MIN_ORDERS = 5

/**
 * 按份量随机排先后：份量大的靠前的机会大，但每个都有机会。同一个编号在一次选择里用同一个随机数，体检完重排不会全变。
 */
export function luckyOrder<T>(items: T[], weightOf: (item: T) => number, luck: (item: T) => number): T[] {
  return items.map((item) => ({ item, key: Math.log(Math.min(1 - 1e-12, Math.max(1e-12, luck(item)))) / Math.max(1e-9, weightOf(item)) })).sort((a, b) => b.key - a.key).map(({ item }) => item)
}
