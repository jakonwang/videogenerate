/**
 * 自己发出去的视频卖得怎么样：发布记录里的 TikTok 视频编号就是投放素材编号，按编号对，不猜文案。
 * 只读，不改任何东西。
 */
import { postDueAt } from '../../../shared/postStage'
import type { AiManagerOwnVideo, AiManagerOwnVideoLine, AiManagerOwnVideos } from '../../../shared/aiManager'

export type OwnPost = { id: string; /** 日常发，不挂车 */ noCart?: true; state?: string; updatedAt: number; scheduleAt?: string; tiktokVideoId?: string; sourceRef?: string; sourceTaskId?: string; sourceVideoPath?: string; productId?: string; productTitle?: string; videoTitle?: string }
export type OwnCreative = { creativeId: string; spend: number; revenue: number; orders: number }

/** 只看最近这么多天发的 */
export const OWN_VIDEO_DAYS = 90
const DAY = 86_400_000
const WINNER_ORDERS = 3
/** 花到「平均出一单要花的钱」的这么多倍还没出单，才算不行；没花到就说还看不出来 */
const WEAK_SPEND_ORDERS = 3

export function ownVideoLine(post: Pick<OwnPost, 'sourceRef' | 'sourceTaskId' | 'sourceVideoPath'>): AiManagerOwnVideoLine {
  const ref = String(post.sourceRef || '')
  const path = String(post.sourceVideoPath || '').replace(/\\/g, '/').toLowerCase()
  if (ref.startsWith('viral:') || path.includes('/viral-shoot/')) return 'viral'
  if (ref.startsWith('story:') || path.includes('/story-video/')) return 'story'
  if (ref.startsWith('clone:') || path.includes('/viral-clone/')) return 'clone'
  if (ref.startsWith('livephoto:') || path.includes('/plugin-live-photo/')) return 'livephoto'
  if (ref.startsWith('creative:') || post.sourceTaskId || path.includes('/tiktok-creative-studio/')) return 'creative'
  if (ref.startsWith('production:') || path.includes('/exports/')) return 'mix'
  return 'upload'
}

/** TikTok 视频编号的前 32 位就是发布时间（秒） */
const postedAt = (post: OwnPost) => (/^\d{17,20}$/.test(post.tiktokVideoId || '') ? Number(BigInt(post.tiktokVideoId!) >> 32n) * 1000 : postDueAt(post))

export function ownVideoBoard(input: { posts: OwnPost[]; creatives: OwnCreative[]; shop: { cost: number; revenue: number; orders: number }; now: number }): AiManagerOwnVideos {
  const posts = input.posts.filter((post) => post.state === 'published' && !post.noCart && postedAt(post) <= input.now && input.now - postedAt(post) <= OWN_VIDEO_DAYS * DAY)
  const byId = new Map(input.creatives.map((item) => [item.creativeId, item]))
  const costPerOrder = input.shop.orders > 0 ? input.shop.cost / input.shop.orders : 0
  const shopRoi = input.shop.cost > 0 ? input.shop.revenue / input.shop.cost : 0
  const seen = new Set<string>()
  const videos: AiManagerOwnVideo[] = []
  const lines = new Map<AiManagerOwnVideoLine, AiManagerOwnVideos['lines'][number]>()
  for (const post of posts) {
    const key = ownVideoLine(post)
    const line = lines.get(key) ?? { line: key, posted: 0, measured: 0, sold: 0, winners: 0, spend: 0, revenue: 0, orders: 0 }
    lines.set(key, line)
    line.posted += 1
    const id = post.tiktokVideoId || ''
    const result = byId.get(id)
    if (!result || result.spend <= 0 || seen.has(id)) continue
    seen.add(id)
    const roi = result.revenue / result.spend
    const verdict = result.orders >= WINNER_ORDERS && roi >= shopRoi ? 'winner' : costPerOrder > 0 && result.spend >= costPerOrder * WEAK_SPEND_ORDERS && (!result.orders || roi < shopRoi * 0.7) ? 'weak' : 'early'
    line.measured += 1
    line.sold += result.orders > 0 ? 1 : 0
    line.winners += verdict === 'winner' ? 1 : 0
    line.spend += result.spend
    line.revenue += result.revenue
    line.orders += result.orders
    videos.push({ videoId: id, line: key, title: String(post.videoTitle || '').slice(0, 80), productId: String(post.productId || ''), productName: String(post.productTitle || ''), postedAt: postedAt(post), spend: Math.round(result.spend), revenue: Math.round(result.revenue), orders: result.orders, roi: Number(roi.toFixed(2)), verdict })
  }
  return {
    days: OWN_VIDEO_DAYS,
    posted: posts.length,
    identified: posts.filter((post) => post.tiktokVideoId).length,
    measured: videos.length,
    sold: videos.filter((video) => video.orders > 0).length,
    lines: [...lines.values()].sort((a, b) => b.orders - a.orders || b.posted - a.posted),
    videos: videos.sort((a, b) => b.orders - a.orders || b.spend - a.spend).slice(0, 20),
  }
}

/** 止损要自动改，先得数据靠得住：最近 7 天每天都有，而且到了昨天 */
export function adsDataSteady(rows: Array<{ statDay: string; cost: number }>, days: string[], yesterday: string) {
  if (!days.length || days[days.length - 1]! < yesterday) return false
  const has = new Set(rows.filter((row) => row.cost > 0).map((row) => row.statDay))
  return days.every((day) => has.has(day))
}
