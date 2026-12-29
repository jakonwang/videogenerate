/**
 * 首图效果：哪种拍法点的人多、哪些商品该换图、哪次换图换坏了。
 * 这里放类型和纯函数，主进程、页面、测试共用。显著不显著统一用 storeEdits 的 judgeEffect，不另算一套。
 */
import type { BrandCategory } from './brandTemplates'
import { ctrOf, EFFECT_DAYS, EFFECT_MIN_VIEWERS, judgeEffect, type EffectTotals, type ImageEffect } from './storeEdits'

/** swap 图片该换；restore 换图后变差，建议换回；better 换图后变好；watch 刚换，还在看；low 看的人太少；ok 正常 */
export type ImageAdvice = 'swap' | 'restore' | 'better' | 'watch' | 'low' | 'ok'
export type ImageAdviceRow = {
  /** 近 28 天看过的人；中途换过图的只算换图以后 */
  viewers: number
  /** 点击率，0–1 */
  ctr?: number
  /** 同店同品类其他商品同一段时间的点击率；同类太少就没有 */
  peerCtr?: number
  /** 上面的数用了几天的数据 */
  days: number
  advice: ImageAdvice
  /** 换图后第几天，满 14 天就停在 14 */
  day?: number
}
/** 键是 `<shopKey>:<productId>` */
export type ImageAdviceResult = { products: Record<string, ImageAdviceRow>; updatedAt: number }
/** clicks 是点击人数，和 viewers 同一个口径；ctr 0–1。只列用过的拍法 */
export type ImageLookRow = { category: BrandCategory; look: string; products: number; viewers: number; clicks: number; ctr?: number; /** 数据够不够拿来比 */ enough: boolean }

export const ADVICE_DAYS = 28
/** 换图超过这么多天就不再提好坏，只看和同类比 */
export const CHANGE_DAYS = 60
/** 同类至少几款、一共多少人看过，才当得了参照 */
export const PEER_MIN_PRODUCTS = 3
export const PEER_MIN_VIEWERS = 1000
/** 人多了差一点点也算显著，所以还要差得够多：比同类低两成才说该换，比跟着大盘走该有的数差一成才算换坏、换好 */
export const SWAP_GAP = 0.8
export const CHANGE_GAP = 0.1
export const LOOK_DAYS = 90
/** 一种拍法至少用在几款上、一共多少人看过：只有一两款时看到的是商品好坏，不是拍法 */
export const LOOK_MIN_PRODUCTS = 3
export const LOOK_MIN_VIEWERS = 900

/** 直播间用的链接：点击来自直播，和首图没关系 */
export const isLiveRoomTitle = (title: string) => /(^|[^\p{L}])live(stream)?([^\p{L}]|$)/iu.test(title.normalize('NFC'))

export type PeerTotals = EffectTotals & { products: number }
export const peersEnough = (peers?: PeerTotals): peers is PeerTotals => Boolean(peers && peers.products >= PEER_MIN_PRODUCTS && peers.viewers >= PEER_MIN_VIEWERS && peers.clickUsers > 0)

/** 和同类比：明显更低才说该换。借 judgeEffect 比两组数，天数在外面已经看过 */
export function levelAdvice(own: EffectTotals, peers?: PeerTotals): 'swap' | 'ok' | 'low' {
  if (own.viewers < EFFECT_MIN_VIEWERS) return 'low'
  if (!peersEnough(peers)) return 'ok'
  const result = judgeEffect({ day: EFFECT_DAYS, before: peers, after: own })
  if (result.state !== 'ready') return 'low'
  return result.verdict === 'down' && ctrOf(own)! <= ctrOf(peers)! * SWAP_GAP ? 'swap' : 'ok'
}

/** 换图前后比，再扣掉同类同期自己的涨跌。null = 看不出换图的影响 */
export function changeAdvice(effect: ImageEffect, peersBefore?: PeerTotals, peersAfter?: PeerTotals): 'restore' | 'better' | 'watch' | null {
  if (effect.state !== 'ready' || effect.verdict === 'same') return null
  // 没有同类可比，分不清是图的原因还是大盘的原因，不下结论
  if (!peersEnough(peersBefore) || !peersEnough(peersAfter)) return effect.verdict === 'down' ? 'watch' : null
  const { before, after } = effect
  const trend = ctrOf(peersAfter)! / ctrOf(peersBefore)!
  const expected = { ...before, clickUsers: Math.min(before.viewers, before.clickUsers * trend) }
  if (judgeEffect({ day: effect.day, before: expected, after }).verdict !== effect.verdict) return null
  const change = ctrOf(after)! / ctrOf(expected)! - 1
  if (effect.verdict === 'down') return change <= -CHANGE_GAP ? 'restore' : null
  return change >= CHANGE_GAP ? 'better' : null
}
