/**
 * 「谁排前面」和「今天最值得联系的人」。纯函数，单测在 test/creator-picks.smoke.ts。
 * 先后：在我们任一家店卖出过 → 最近正在卖同类货 → 卖别的首饰 → 卖衣服美妆 → 其余；
 * 同档里履约率高、还在发视频的在前，拿过样品到期不发的往后放。粉丝数不看。
 */
import type { CreatorHubPoolRow } from './creatorHub'
import type { GoodsKind } from './creatorFit'

const DAY = 86_400_000

/** 视频是哪天发的：平台没给时间时，视频编号前半截就是发布时间 */
export function videoTimeOf(video: { itemId: string; postedAt?: number }, now = Date.now()): number | undefined {
  if (video.postedAt) return video.postedAt
  if (!/^\d{18,20}$/.test(video.itemId)) return undefined
  const at = Number(BigInt(video.itemId) >> 32n) * 1000
  return at > 1_450_000_000_000 && at <= now + DAY ? at : undefined
}
export const lastVideoOf = (row: Pick<CreatorHubPoolRow, 'topVideos'>, now = Date.now()) => (row.topVideos || []).reduce<number | undefined>((last, video) => { const at = videoTimeOf(video, now); return at && at > (last || 0) ? at : last }, undefined)

export type RankRow = Pick<CreatorHubPoolRow, 'fit' | 'links' | 'topVideos' | 'platformFulfillmentRate' | 'ourSamples' | 'ourFulfilled' | 'ourOverdue' | 'avgViews' | 'medianViews'>
/** 拿过样品，到期了一条都没发 */
export const isSlacker = (row: Pick<RankRow, 'ourFulfilled' | 'ourOverdue'>) => (row.ourOverdue || 0) > 0 && !(row.ourFulfilled > 0)

/** 第几档（大的在前） */
export function pickTier(row: Pick<RankRow, 'fit' | 'links'>): number {
  const reason = row.fit?.reason
  if (reason === 'sales') return 6
  // 给我们卖出过，但卖的不是现在要带的这类
  if (row.links?.some((link) => link.orders > 0)) return 5
  return reason === 'sold' ? 4 : reason === 'jewelry' ? 3 : reason === 'style' ? 2 : 1
}

/** 排先后用的分：档位差 1000 分，同档里的加减超不过一档 */
export function pickRank(row: RankRow, now = Date.now()): number {
  let tier = pickTier(row)
  let score = 0
  const rate = row.platformFulfillmentRate
  // 没读到履约率的放中间，不当 0
  score += (rate == null ? 0.6 : rate) * 300
  const last = lastVideoOf(row, now)
  score += last == null ? 100 : now - last <= 14 * DAY ? 200 : now - last <= 30 * DAY ? 100 : 0
  if (row.fit?.reason === 'sales') score += Math.min(100, Math.log2(1 + (row.fit.orders || 0)) * 15)
  else score += Math.min(4, row.fit?.hits || 0) * 25
  score += Math.min(60, Math.log10(Math.max(1, row.medianViews || row.avgViews || 0)) * 12)
  // 卖过同类、但主要靠直播
  if (row.fit?.reason === 'sold' && row.fit.level !== 'strong') score -= 300
  if (isSlacker(row)) {
    // 卖出过货的只在自己那档里往后放；没卖出过的放到最后
    if (tier >= 5) score -= 500
    else { tier = Math.min(tier, 1); score -= 500 }
  }
  return tier * 1000 + score
}
export const byPickRank = <T extends RankRow>(rows: T[], now = Date.now()): T[] => rows.map((row) => [pickRank(row, now), row] as const).sort((a, b) => b[0] - a[0]).map(([, row]) => row)

/* ------------------------------------------------------------ 今天三组人 */

/** 靠视频出过这么多单以上，才算会卖的 */
export const BACK_MIN_ORDERS = 20
export const BACK_QUIET_DAYS = 14
/** 在一家店出过这么多单，值得邀到另一家店 */
export const CROSS_MIN_ORDERS = 5
/** 多久内发过视频才算「正在卖」 */
export const FRESH_VIDEO_DAYS = 45
/** 这几天里刚联系过的不再列 */
export const PICK_REST_DAYS = 14
/** 每组最多给界面几个人 */
export const PICK_GROUP_MAX = 30

/** back 以前会卖最近停了的；cross 在一家店会卖、另一家还没给的；fresh 正在卖同类货的新人 */
export type PickGroup = 'back' | 'cross' | 'fresh'
export const PICK_GROUPS: PickGroup[] = ['back', 'cross', 'fresh']
/** 我们一家店和一位达人的往来 */
export type PickHistory = {
  shopId: string
  creatorId: string
  handle: string
  /** 没取消的单 */
  orders: number
  videoOrders: number
  gmv: number
  kinds: GoodsKind[]
  region?: string
  /** 最近一次在这家店挂车的视频是哪天发的 */
  lastVideoAt?: number
}
export type PickSeller = { shopId: string; creatorId: string; orders: number; gmv: number; lastVideoAt?: number; fromShopId?: string; fromOrders?: number; kinds: GoodsKind[] }
export type PickInput = {
  /** region 不同的店达人不通用 */
  shops: Array<{ id: string; goods: GoodsKind[]; region?: string }>
  history: PickHistory[]
  /** 自己的号、拉黑的、最近刚联系过或正在排队的：都不列（按达人编号） */
  skip: (row: { creatorId: string; handle: string; shopId: string }) => boolean
  /** 这家店和这位达人有没有过往来（邀约、私信、样品、出单） */
  known: (shopId: string, creatorId: string) => boolean
  now: number
}

/** 前两组：都是给我们卖出过货的人。同一个人只出现一次，先看是不是停了的 */
export function pickSellers(input: PickInput): { back: PickSeller[]; cross: PickSeller[] } {
  const people = new Map<string, PickHistory[]>()
  for (const row of input.history) if (row.creatorId) people.set(row.creatorId, [...(people.get(row.creatorId) || []), row])
  const wanted = new Set(input.shops.map((shop) => shop.id))
  const back: PickSeller[] = []
  const cross: PickSeller[] = []
  for (const [creatorId, rows] of people) {
    const best = [...rows].sort((a, b) => b.videoOrders - a.videoOrders || b.orders - a.orders)
    // 在别的店还在发，就不算停了
    const lastVideoAt = best.reduce<number | undefined>((last, row) => (row.lastVideoAt && row.lastVideoAt > (last || 0) ? row.lastVideoAt : last), undefined)
    const mine = best.find((row) => wanted.has(row.shopId) && row.videoOrders >= BACK_MIN_ORDERS)
    if (mine && lastVideoAt && input.now - lastVideoAt > BACK_QUIET_DAYS * DAY) {
      if (!input.skip({ creatorId, handle: mine.handle, shopId: mine.shopId })) back.push({ shopId: mine.shopId, creatorId, orders: mine.orders, gmv: mine.gmv, lastVideoAt, kinds: mine.kinds })
      continue
    }
    const from = [...rows].sort((a, b) => b.orders - a.orders)[0]!
    if (from.orders < CROSS_MIN_ORDERS || !lastVideoAt || input.now - lastVideoAt > FRESH_VIDEO_DAYS * DAY) continue
    // 那家店也卖他会卖的这类，而且两边还没有过往来
    const to = input.shops
      .filter((shop) => shop.id !== from.shopId && shop.region === from.region && !input.known(shop.id, creatorId))
      .map((shop) => ({ shop, same: shop.goods.filter((kind) => from.kinds.includes(kind)).length }))
      .filter((item) => item.same > 0)
      .sort((a, b) => b.same - a.same)[0]
    if (!to || input.skip({ creatorId, handle: from.handle, shopId: to.shop.id })) continue
    cross.push({ shopId: to.shop.id, creatorId, orders: from.orders, gmv: from.gmv, lastVideoAt, fromShopId: from.shopId, fromOrders: from.orders, kinds: from.kinds })
  }
  const most = (a: PickSeller, b: PickSeller) => b.gmv - a.gmv || b.orders - a.orders
  return { back: back.sort(most), cross: cross.sort(most) }
}

/** 正在卖同类货、和我们哪家店都没来往过的新人，值不值得今天就找 */
export function isFreshPick(row: CreatorHubPoolRow, now = Date.now()): boolean {
  const last = lastVideoOf(row, now)
  return row.fit?.reason === 'sold' && row.fit.level === 'strong' && Boolean(last && now - last <= FRESH_VIDEO_DAYS * DAY)
    && !row.blocked && !row.blockedByShop && !row.invitedIn90d && !row.collaborated && !row.ourSamples && !(row.platformFulfillmentRate != null && row.platformFulfillmentRate < 0.5)
}

export type PickPerson = {
  /** 发给谁、从哪家店发：直接交给邀约 / 私信弹窗 */
  row: CreatorHubPoolRow
  /** 给我们出过几单（cross 是在原来那家店） */
  orders: number
  gmv?: number
  fromShopId?: string
  fromShopName?: string
  /** 近 90 天净赚；进价没填全 complete = false。没有看利润的权限就没有 */
  net?: number
  netComplete?: boolean
  /** net 是哪家店的账（决定币种） */
  netShopId?: string
  lastVideoAt?: number
}
export type CreatorPicks = { groups: Record<PickGroup, { total: number; rows: PickPerson[] }>; at: number }
export const emptyPicks = (): CreatorPicks => ({ groups: { back: { total: 0, rows: [] }, cross: { total: 0, rows: [] }, fresh: { total: 0, rows: [] } }, at: 0 })
/** 几家店分别算的合成一份（只看部分店铺的员工用）：同一个人只留一次 */
export function mergePicks(list: CreatorPicks[]): CreatorPicks {
  const out = emptyPicks()
  const seen = new Set<string>()
  out.at = Math.max(0, ...list.map((item) => item?.at || 0))
  for (const group of PICK_GROUPS) {
    for (const item of list) {
      const part = item?.groups?.[group]
      if (!part) continue
      out.groups[group].total += part.total
      for (const person of part.rows) {
        if (seen.has(person.row.creatorId)) { out.groups[group].total -= 1; continue }
        seen.add(person.row.creatorId)
        out.groups[group].rows.push(person)
      }
    }
  }
  return out
}
