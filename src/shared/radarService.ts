/**
 * 竞品雷达里不分端的逻辑：电脑端主进程和网页版（电脑不在线时）共用同一套。
 * - 搜爆款视频、热门话题：都走 JustOneAPI 云端网关
 * - 读一个竞品账号最近的作品：抖音 / 小红书走网关；TikTok 在电脑上用自己的 TikHub，网页上走网关
 * - 账号列表 + 发现的爆款在云端同步一条记录（谁后改谁为准）
 */
import { detectBreakouts, parseTikhubPosts, parseTikhubProfile, radarPlatformOf, type RadarBreakout, type RadarCompetitor, type RadarVideo } from './competitorRadar'
import {
  CONTENT_PATHS,
  parseDouyinHotList,
  parseDouyinSearch,
  parseDouyinUserVideos,
  parseTiktokHashtags,
  parseTiktokSearch,
  parseXhsSearch,
  parseXhsUserNotes,
  type ContentRange,
  type ContentSearchPlatform,
  type TrendTopic,
} from './contentRadar'

export type RadarCost = { fen: number; points: number; cached: boolean }
export type RadarJustone = (input: { path: string; params?: Record<string, string | number | boolean | null | undefined>; feature?: string }) => Promise<{ data: any; cost: RadarCost }>

export type ContentSearchInput = { platform: ContentSearchPlatform; keyword: string; region?: string; range?: ContentRange; next?: Record<string, string> }
export type ContentSearchResult = { videos: RadarVideo[]; next?: Record<string, string>; cost: RadarCost }
export type TrendTopicsInput = { source: 'tiktok' | 'douyin'; country?: string; days?: '7' | '30' }

/** 按关键词搜各平台的爆款视频（界面上再按播放 / 点赞从高到低排） */
export async function searchContent(justone: RadarJustone, input: ContentSearchInput, now = Date.now()): Promise<ContentSearchResult> {
  const keyword = String(input.keyword || '').trim()
  if (!keyword) throw new Error('请输入关键词')
  const range: ContentRange = input.range === '30' ? '30' : '7'
  const cutoff = now - Number(range) * 86_400_000
  if (input.platform === 'douyin') {
    const page = Math.max(1, Number(input.next?.page || 1))
    // 抖音没有“30 天”档，30 天用“半年内”再按时间筛
    const res = await justone({ path: CONTENT_PATHS.douyinSearch, params: { keyword, sortType: '_0', publishTime: range === '7' ? '_7' : '_180', page, searchId: input.next?.searchId }, feature: 'radar-search' })
    const parsed = parseDouyinSearch(res.data)
    const videos = parsed.videos.filter((video) => !video.createdAt || video.createdAt >= cutoff)
    return { videos, cost: res.cost, next: parsed.hasMore && parsed.searchId ? { page: String(page + 1), searchId: parsed.searchId } : undefined }
  }
  if (input.platform === 'xiaohongshu') {
    const page = Math.max(1, Number(input.next?.page || 1))
    const res = await justone({ path: CONTENT_PATHS.xhsSearch, params: { keyword, page, sort: 'popularity_descending', noteTime: range === '7' ? 'ONE_WEEK' : 'HALF_YEAR' }, feature: 'radar-search' })
    const parsed = parseXhsSearch(res.data)
    const videos = parsed.videos.filter((video) => !video.createdAt || video.createdAt >= cutoff)
    return { videos, cost: res.cost, next: parsed.videos.length ? { page: String(page + 1) } : undefined }
  }
  const offset = Math.max(0, Number(input.next?.offset || 0))
  const region = String(input.region || 'VN').toUpperCase()
  const res = await justone({ path: CONTENT_PATHS.tiktokSearch, params: { keyword, region, offset, sortType: 'RELEVANCE', publishTime: range === '7' ? 'ONE_WEEK' : 'ONE_MONTH' }, feature: 'radar-search' })
  const parsed = parseTiktokSearch(res.data)
  return { videos: parsed.videos, cost: res.cost, next: parsed.hasMore ? { offset: String(parsed.cursor || offset + 20) } : undefined }
}

/** 热门话题：TikTok 各国热门话题标签 / 抖音热榜 */
export async function trendTopics(justone: RadarJustone, input: TrendTopicsInput): Promise<{ topics: TrendTopic[]; cost: RadarCost }> {
  if (input.source === 'douyin') {
    const res = await justone({ path: CONTENT_PATHS.douyinHotList, params: {}, feature: 'radar-trend' })
    return { topics: parseDouyinHotList(res.data), cost: res.cost }
  }
  const res = await justone({
    path: CONTENT_PATHS.tiktokHashtags,
    params: { countryCode: String(input.country || 'VN').toUpperCase(), timeRange: input.days === '30' ? '30' : '7', page: 1, limit: 20 },
    feature: 'radar-trend',
  })
  return { topics: parseTiktokHashtags(res.data), cost: res.cost }
}

export type RadarAccountRead = { profile: Partial<Pick<RadarCompetitor, 'secUid' | 'nickname' | 'followers'>>; videos: RadarVideo[] }

/**
 * 用网关读一个竞品账号最近的作品（昵称、粉丝从返回里顺带取）。
 * TikTok 账号第一次要先查 secUid（多花一次），以后存下来直接读作品。
 */
export async function readAccountViaJustone(justone: RadarJustone, competitor: RadarCompetitor): Promise<RadarAccountRead> {
  const platform = radarPlatformOf(competitor.handle)
  const id = competitor.handle.replace(/^(dy|xhs):/, '')
  if (platform === 'douyin') {
    const res = await justone({ path: CONTENT_PATHS.douyinUserVideos, params: { secUid: id }, feature: 'radar' })
    const list: any[] = Array.isArray(res.data?.aweme_list) ? res.data.aweme_list : []
    const pinned = new Set(list.filter((item) => item?.is_top).map((item) => String(item?.aweme_id)))
    const first = list[0]?.author || {}
    return {
      profile: { ...(first.nickname ? { nickname: String(first.nickname) } : {}), ...(Number(first.follower_count) > 0 ? { followers: Number(first.follower_count) } : {}) },
      videos: parseDouyinUserVideos(res.data).filter((video) => !pinned.has(video.id)),
    }
  }
  if (platform === 'xiaohongshu') {
    const res = await justone({ path: CONTENT_PATHS.xhsUserNotes, params: { userId: id }, feature: 'radar' })
    const nickname = res.data?.notes?.[0]?.user?.nickname
    return { profile: nickname ? { nickname: String(nickname) } : {}, videos: parseXhsUserNotes(res.data, id) }
  }
  let profile: RadarAccountRead['profile'] = {}
  if (!competitor.secUid) {
    const detail = await justone({ path: CONTENT_PATHS.tiktokUserDetail, params: { uniqueId: competitor.handle }, feature: 'radar' })
    profile = parseTikhubProfile({ data: detail.data })
    if (!profile.secUid) throw new Error(`找不到账号 @${competitor.handle}，检查一下拼写`)
  }
  const secUid = competitor.secUid || profile.secUid!
  const posts = await justone({ path: CONTENT_PATHS.tiktokUserPosts, params: { secUid }, feature: 'radar' })
  const pinned = new Set((Array.isArray(posts.data?.aweme_list) ? posts.data.aweme_list : []).filter((item: any) => item?.is_top).map((item: any) => String(item?.aweme_id)))
  return { profile: { ...profile, secUid }, videos: parseTikhubPosts({ data: posts.data }, competitor.handle).filter((video) => !pinned.has(video.id)) }
}

/* ------------------------------------------------------------------ 云端同步的那条记录 */

/** 账号列表 + 爆款（含已忽略的，免得下次又冒出来），changedAt 是最后一次改动的时间 */
export type SyncRadar = { competitors: RadarCompetitor[]; breakouts: RadarBreakout[]; lastRunAt?: number; changedAt: number }
export const RADAR_RECORD_ID = 'state'
export const RADAR_MAX_COMPETITORS = 30

export const emptySyncRadar = (): SyncRadar => ({ competitors: [], breakouts: [], changedAt: 0 })

export function normalizeSyncRadar(input: Partial<SyncRadar> | null | undefined): SyncRadar {
  return {
    competitors: Array.isArray(input?.competitors) ? input!.competitors.filter((item) => item && typeof item.handle === 'string') : [],
    breakouts: Array.isArray(input?.breakouts) ? input!.breakouts.filter((item) => item && typeof item.id === 'string') : [],
    ...(input?.lastRunAt ? { lastRunAt: Number(input.lastRunAt) } : {}),
    changedAt: Number(input?.changedAt) || 0,
  }
}

/** 界面要的样子：只给没忽略的爆款，新发现的在前 */
export function radarStateView(state: SyncRadar, refreshing = false) {
  const breakouts = state.breakouts.filter((item) => !item.dismissed).sort((a, b) => b.firstSeenAt - a.firstSeenAt || b.multiple - a.multiple)
  return { competitors: state.competitors, breakouts, lastRunAt: state.lastRunAt, refreshing }
}

/**
 * 把一个账号这次读到的作品并进记录：更新资料、找出爆款（已有的只更新数字，忽略过的保持忽略）。
 * history：电脑端存着最近 30 天的作品当基线；网页没有，就只用这次读到的。返回新发现的爆款。
 */
export function applyAccountRead(state: SyncRadar, handle: string, read: RadarAccountRead, now: number, history: RadarVideo[] = read.videos): RadarBreakout[] {
  const target = state.competitors.find((item) => item.handle === handle)
  if (target) Object.assign(target, read.profile, { lastCheckedAt: now, error: undefined })
  const byId = new Map(state.breakouts.map((item) => [item.id, item]))
  const fresh: RadarBreakout[] = []
  for (const hit of detectBreakouts(history, now)) {
    const existing = byId.get(hit.id)
    if (existing) Object.assign(existing, { plays: hit.plays, likes: hit.likes, comments: hit.comments, shares: hit.shares, multiple: hit.multiple, baseline: hit.baseline })
    else {
      const record: RadarBreakout = { ...hit, firstSeenAt: now }
      state.breakouts.push(record)
      byId.set(hit.id, record)
      fresh.push(record)
    }
  }
  return fresh
}

export function markAccountFailed(state: SyncRadar, handle: string, error: unknown, now: number) {
  const target = state.competitors.find((item) => item.handle === handle)
  if (target) Object.assign(target, { lastCheckedAt: now, error: String((error as Error)?.message || error).slice(0, 200) })
}

/** 爆款只留最近 30 天的 */
export function pruneBreakouts(state: SyncRadar, now: number) {
  const cutoff = now - 30 * 86_400_000
  state.breakouts = state.breakouts.filter((item) => item.createdAt >= cutoff || item.firstSeenAt >= cutoff)
}
