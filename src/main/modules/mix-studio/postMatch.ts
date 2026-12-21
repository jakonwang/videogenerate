import { cachedCoverSignature, coverScore, videoSignatures, type CoverSignature } from './coverMatch'
import { normalizePathKey } from '../mix-pool/repo'
import type { MixLedgerEntry, MixLedgerPost } from '../../../shared/mixInsights'
import type { PublishTaskLike } from './insights'

/** 店铺视频列表里的一条（达人中心同步来的，含自己的号） */
export type ShopVideoLike = {
  itemId: string
  title: string
  creatorHandle: string
  productIds: string[]
  views: number
  orders: number
  gmv: number
  syncedAt: number
  /** 已经下载到本机的封面 */
  coverFile?: string
}

/** 12-21 拿 183 条真实发过的视频和 3720 张封面实测：0.99 认出 133 条、0 条认错；0.97 多认 3 条但会认错 5 条 */
const SAME_COVER = 0.99
/** 两条成片和同一张封面的分数差不到这么多，就说不准是哪条 */
const CLEAR_GAP = 0.004
const RECORD_WINDOW_SEC = 300

const isVideoId = (id: string) => /^\d{17,20}$/.test(id)

/** TikTok 视频编号的前 32 位就是发布时间（秒） */
export function postedAtOf(itemId: string): number | undefined {
  return isVideoId(itemId) ? Number(BigInt(itemId) >> 32n) * 1000 : undefined
}

export function videoIdFromLink(link?: string) {
  return /\/(?:video|photo)\/(\d{17,20})/.exec(String(link || ''))?.[1]
}

/** 分批跑，中间让出主线程，不卡界面 */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i]!)
        if (i % 40 === 39) await new Promise((r) => setImmediate(r))
      }
    }),
  )
  return out
}

/**
 * 给已发布的记录补 TikTok 视频编号（发布接口自己不返回）：
 * 作品链接里有就直接取；没有就找「同一个商品、发布时间差 5 分钟以内」的视频，只剩一条才算。
 */
export function fillPublishVideoIds(tasks: PublishTaskLike[], videos: ShopVideoLike[]): Array<{ id: string; tiktokVideoId: string }> {
  const taken = new Set(tasks.map((t) => t.tiktokVideoId).filter(Boolean))
  const out: Array<{ id: string; tiktokVideoId: string }> = []
  const open = tasks.filter((t) => t.state === 'published' && !t.tiktokVideoId)
  const wanted: Array<{ task: PublishTaskLike; ids: string[] }> = []
  for (const task of open) {
    const fromLink = videoIdFromLink(task.geelarkShareLink)
    if (fromLink) {
      taken.add(fromLink)
      out.push({ id: task.id, tiktokVideoId: fromLink })
      continue
    }
    const at = Date.parse(String(task.scheduleAt || ''))
    if (!Number.isFinite(at) || !task.productId) continue
    const ids = videos
      .filter((v) => v.productIds.includes(String(task.productId)) && Math.abs((postedAtOf(v.itemId) ?? 0) - at) <= RECORD_WINDOW_SEC * 1000)
      .map((v) => v.itemId)
    if (ids.length) wanted.push({ task, ids: [...new Set(ids)] })
  }
  // 两条记录都能对上同一个视频 = 说不准，都不写
  const claims = new Map<string, number>()
  for (const w of wanted) for (const id of w.ids) claims.set(id, (claims.get(id) ?? 0) + 1)
  for (const w of wanted) {
    const id = w.ids[0]!
    if (w.ids.length === 1 && claims.get(id) === 1 && !taken.has(id)) out.push({ id: w.task.id, tiktokVideoId: id })
  }
  return out
}

function toPost(v: ShopVideoLike, matchedBy: MixLedgerPost['matchedBy']): MixLedgerPost {
  return {
    itemId: v.itemId,
    handle: v.creatorHandle || undefined,
    title: v.title || undefined,
    postedAt: postedAtOf(v.itemId),
    matchedBy,
    views: v.views,
    orders: v.orders,
    gmv: v.gmv,
    syncedAt: v.syncedAt,
  }
}

/**
 * 找出每条成片在 TikTok 上是哪条视频：
 * 1. 发布记录里有编号的直接用；2. 自己手动传的，拿成片开头的画面和封面比。
 */
export async function matchPosts(
  entries: MixLedgerEntry[],
  tasks: PublishTaskLike[],
  videos: ShopVideoLike[],
): Promise<{ rows: Array<{ entryId: string; post: MixLedgerPost }>; ambiguous: number }> {
  const byItem = new Map(videos.map((v) => [v.itemId, v]))
  const rows: Array<{ entryId: string; post: MixLedgerPost }> = []
  const taken = new Set<string>()
  // 已经认出来的：只更新播放和成交
  for (const e of entries) for (const p of e.posts ?? []) {
    taken.add(p.itemId)
    const v = byItem.get(p.itemId)
    if (v) rows.push({ entryId: e.id, post: toPost(v, p.matchedBy) })
  }
  for (const e of entries) if (e.link) taken.add(e.link.creativeId)

  const byRef = new Map(entries.flatMap((e) => [[`mix:${e.id}`, e], [normalizePathKey(e.outPath), e]] as Array<[string, MixLedgerEntry]>))
  for (const t of tasks) {
    if (!t.tiktokVideoId || taken.has(t.tiktokVideoId)) continue
    const e = byRef.get(String(t.sourceRef || '')) ?? (t.sourceVideoPath ? byRef.get(normalizePathKey(t.sourceVideoPath)) : undefined)
    if (!e || e.linkLocked) continue
    taken.add(t.tiktokVideoId)
    const v = byItem.get(t.tiktokVideoId)
    rows.push({ entryId: e.id, post: v ? toPost(v, 'record') : { itemId: t.tiktokVideoId, postedAt: postedAtOf(t.tiktokVideoId), matchedBy: 'record' } })
  }

  const open = entries.filter((e) => !e.linkLocked && !e.legacy)
  const since = Math.min(...open.map((e) => e.renderedAt)) - RECORD_WINDOW_SEC * 1000
  const fresh = videos.filter((v) => v.coverFile && !taken.has(v.itemId) && (postedAtOf(v.itemId) ?? 0) >= since)
  if (!open.length || !fresh.length) return { rows, ambiguous: 0 }

  const covers = (await mapLimit(fresh, 4, async (v) => ({ v, sig: await cachedCoverSignature(v.coverFile!) }))).filter(
    (x): x is { v: ShopVideoLike; sig: CoverSignature } => x.sig !== null,
  )
  const frames = await mapLimit(open, 2, async (e) => ({ e, sigs: await videoSignatures(e.outPath) }))
  let ambiguous = 0
  let n = 0
  for (const { v, sig } of covers) {
    if (++n % 10 === 0) await new Promise((r) => setImmediate(r))
    const at = postedAtOf(v.itemId) ?? 0
    const ranked = frames
      .filter((f) => f.sigs.length && at >= f.e.renderedAt - RECORD_WINDOW_SEC * 1000)
      .map((f) => ({ e: f.e, score: coverScore(sig, f.sigs) }))
      .filter((x) => x.score >= SAME_COVER)
      .sort((a, b) => b.score - a.score)
    if (!ranked.length) continue
    if (ranked[1] && ranked[0]!.score - ranked[1].score < CLEAR_GAP) {
      ambiguous++
      continue
    }
    rows.push({ entryId: ranked[0]!.e.id, post: toPost(v, 'cover') })
  }
  return { rows, ambiguous }
}
