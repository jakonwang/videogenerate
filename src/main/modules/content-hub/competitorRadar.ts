/**
 * 竞品爆款雷达（主进程）：竞品账号列表、定时拉最近视频、找出爆款、下载原视频用来复刻。
 * 每 6 小时自动查一次（有竞品时），也可以手动「立即刷新」。TikTok 账号每次 1–2 个 TikHub 请求；
 * 抖音 / 小红书账号走 JustOneAPI（云端按次扣点，24 小时缓存，所以一天实际只花一次）。
 * 三期还有：按关键词搜各平台爆款视频、TikTok / 抖音热门话题。
 */
import { cloneRepo } from '../clone/repo'
import { tikhubApiBase } from '../video-parser-download/tikhub'
import { justoneCall } from '../justone/client'
import { downloadCreativeVideo, downloadVideoByShareUrl } from './creativeVideo'
import { createJsonStore } from './stores'
import {
  detectBreakouts,
  normalizeHandle,
  parseRadarAccount,
  parseTikhubPosts,
  parseTikhubProfile,
  radarPlatformOf,
  type RadarBreakout,
  type RadarCompetitor,
  type RadarPlatform,
  type RadarVideo,
} from '../../../shared/competitorRadar'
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
} from '../../../shared/contentRadar'
import type { JustoneCallInput, JustoneCallResult } from '../../../shared/justone'

type RadarDb = { schemaVersion: 1; competitors: RadarCompetitor[]; videos: Record<string, RadarVideo & { firstSeenAt: number }>; breakouts: Record<string, RadarBreakout>; lastRunAt?: number }
const store = createJsonStore<RadarDb>('competitor-radar.json', () => ({ schemaVersion: 1, competitors: [], videos: {}, breakouts: {} }), (db) => ({
  schemaVersion: 1,
  competitors: Array.isArray(db?.competitors) ? db.competitors : [],
  videos: db?.videos && typeof db.videos === 'object' ? db.videos : {},
  breakouts: db?.breakouts && typeof db.breakouts === 'object' ? db.breakouts : {},
  ...(db?.lastRunAt ? { lastRunAt: db.lastRunAt } : {}),
}))

export const RADAR_INTERVAL_MS = 6 * 3600_000
const MAX_COMPETITORS = 30
const KEEP_VIDEO_DAYS = 30

type Fetcher = (path: string, params: Record<string, string>) => Promise<any>
const defaultFetcher: Fetcher = async (path, params) => {
  const credentials = await cloneRepo.getCredentials()
  const apiKey = String(credentials.tikhubApiKey || '').trim()
  if (!apiKey) throw new Error('还没有填写 TikHub 密钥（设置 → 视频解析下载），竞品雷达用它读取账号视频')
  const url = new URL(`${tikhubApiBase()}${path}`)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  const response = await fetch(url.toString(), { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(45_000) })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || (payload?.code && Number(payload.code) !== 200)) throw new Error(`TikHub：${payload?.message || payload?.detail?.message || payload?.detail || `请求失败（${response.status}）`}`)
  return payload
}

type Deps = {
  fetch: Fetcher
  now: () => number
  download: typeof downloadCreativeVideo
  downloadUrl: typeof downloadVideoByShareUrl
  justone: (input: JustoneCallInput) => Promise<JustoneCallResult>
  /** 短链跟随跳转，拿到真正的主页地址 */
  resolveUrl: (url: string) => Promise<string>
}
const defaultResolveUrl = async (url: string) => {
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0 Safari/537.36' } })
  return response.url || url
}
let deps: Deps = { fetch: defaultFetcher, now: () => Date.now(), download: downloadCreativeVideo, downloadUrl: downloadVideoByShareUrl, justone: (input) => justoneCall(input), resolveUrl: defaultResolveUrl }
export function setRadarTestDependencies(next: Partial<Deps>) { deps = { ...deps, ...next } }

/** 抖音 / 小红书账号：一次拿作品列表（昵称从作品里取，不再单独查资料，省一次钱） */
async function fetchJustoneCompetitor(competitor: RadarCompetitor) {
  const platform = radarPlatformOf(competitor.handle)
  const id = competitor.handle.replace(/^(dy|xhs):/, '')
  if (platform === 'douyin') {
    const res = await deps.justone({ path: CONTENT_PATHS.douyinUserVideos, params: { secUid: id }, feature: 'radar' })
    const videos = parseDouyinUserVideos(res.data)
    const first = res.data?.aweme_list?.[0]?.author || {}
    const profile = { ...(first.nickname ? { nickname: String(first.nickname) } : {}), ...(Number(first.follower_count) > 0 ? { followers: Number(first.follower_count) } : {}) }
    return { profile, videos: videos.filter((video) => !res.data?.aweme_list?.find((item: any) => String(item?.aweme_id) === video.id)?.is_top) }
  }
  const res = await deps.justone({ path: CONTENT_PATHS.xhsUserNotes, params: { userId: id }, feature: 'radar' })
  const videos = parseXhsUserNotes(res.data, id)
  const nickname = res.data?.notes?.[0]?.user?.nickname
  return { profile: nickname ? { nickname: String(nickname) } : {}, videos }
}

async function fetchCompetitor(competitor: RadarCompetitor) {
  if (radarPlatformOf(competitor.handle) !== 'tiktok') return fetchJustoneCompetitor(competitor)
  let profile: ReturnType<typeof parseTikhubProfile> = {}
  if (!competitor.secUid) {
    profile = parseTikhubProfile(await deps.fetch('/api/v1/tiktok/web/fetch_user_profile', { uniqueId: competitor.handle }))
    if (!profile.secUid) throw new Error(`找不到账号 @${competitor.handle}，检查一下拼写`)
  }
  const secUid = competitor.secUid || profile.secUid!
  const posts = await deps.fetch('/api/v1/tiktok/app/v3/fetch_user_post_videos', { sec_user_id: secUid, max_cursor: '0', count: '20', sort_type: '0' })
  return { profile: { ...profile, secUid }, videos: parseTikhubPosts(posts, competitor.handle) }
}

let refreshing: Promise<{ checked: number; newBreakouts: RadarBreakout[] }> | null = null

/** 搜出来的视频（不进账号基线），复刻时按 id 找；重启就没了，重新搜一次 24 小时内免费 */
const searchHits = new Map<string, RadarVideo>()
const remember = (videos: RadarVideo[]) => {
  for (const video of videos) searchHits.set(video.id, video)
  if (searchHits.size > 600) for (const key of [...searchHits.keys()].slice(0, searchHits.size - 600)) searchHits.delete(key)
}

export type ContentSearchInput = { platform: ContentSearchPlatform; keyword: string; region?: string; range?: ContentRange; next?: Record<string, string> }
export type ContentSearchResult = { videos: RadarVideo[]; next?: Record<string, string>; cost: { fen: number; points: number; cached: boolean } }
export type TrendTopicsInput = { source: 'tiktok' | 'douyin'; country?: string; days?: '7' | '30' }

async function resolveAccount(platform: RadarPlatform, input: string) {
  const direct = parseRadarAccount(platform, input)
  if (direct || platform === 'tiktok') return direct
  // 抖音 v.douyin.com、小红书 xhslink.com 这类短链：跟随跳转再取
  const url = String(input || '').match(/https?:\/\/[^\s，,]+/)?.[0]
  if (!url) return ''
  try {
    return parseRadarAccount(platform, await deps.resolveUrl(url))
  } catch {
    return ''
  }
}

export const competitorRadar = {
  async state() {
    const db = await store.read()
    const breakouts = Object.values(db.breakouts).filter((item) => !item.dismissed).sort((a, b) => b.firstSeenAt - a.firstSeenAt || b.multiple - a.multiple)
    return { competitors: db.competitors, breakouts, lastRunAt: db.lastRunAt, refreshing: Boolean(refreshing) }
  },

  async add(input: { handle: string; note?: string; platform?: RadarPlatform; nickname?: string }) {
    const platform: RadarPlatform = input.platform || (/^(dy|xhs):/.test(String(input.handle || '')) ? radarPlatformOf(String(input.handle)) : 'tiktok')
    const raw = String(input.handle || '').trim()
    // 从搜索结果「盯这个号」直接传进来的已经是 dy:/xhs: 形式
    const handle = /^(dy|xhs):/.test(raw) ? raw : platform === 'tiktok' ? normalizeHandle(raw) : await resolveAccount(platform, raw)
    if (!handle) {
      throw new Error(platform === 'tiktok'
        ? '请输入 TikTok 账号，例如 @shopname 或主页链接'
        : platform === 'douyin' ? '没认出抖音账号：请粘贴主页链接（douyin.com/user/MS4w… 或 v.douyin.com 短链）' : '没认出小红书账号：请粘贴主页链接（xiaohongshu.com/user/profile/…）')
    }
    const nickname = String(input.nickname || '').trim().slice(0, 40)
    await store.mutate((db) => {
      const label = platform === 'tiktok' ? `@${handle}` : nickname || '这个账号'
      if (db.competitors.some((item) => item.handle === handle)) throw new Error(`${label} 已经在雷达里了`)
      if (db.competitors.length >= MAX_COMPETITORS) throw new Error(`最多盯 ${MAX_COMPETITORS} 个账号`)
      db.competitors.push({
        handle,
        ...(platform !== 'tiktok' ? { platform } : {}),
        ...(nickname ? { nickname } : {}),
        ...(input.note?.trim() ? { note: input.note.trim().slice(0, 40) } : {}),
        addedAt: deps.now(),
      })
    })
    return this.state()
  },

  /** 按关键词搜各平台的爆款视频（按播放 / 点赞从高到低） */
  async search(input: ContentSearchInput): Promise<ContentSearchResult> {
    const keyword = String(input.keyword || '').trim()
    if (!keyword) throw new Error('请输入关键词')
    const range: ContentRange = input.range === '30' ? '30' : '7'
    if (input.platform === 'douyin') {
      const page = Math.max(1, Number(input.next?.page || 1))
      // 抖音没有“30 天”档，30 天用“半年内”再按时间筛
      const res = await deps.justone({ path: CONTENT_PATHS.douyinSearch, params: { keyword, sortType: '_0', publishTime: range === '7' ? '_7' : '_180', page, searchId: input.next?.searchId }, feature: 'radar-search' })
      const parsed = parseDouyinSearch(res.data)
      const cutoff = deps.now() - Number(range) * 86_400_000
      const videos = parsed.videos.filter((video) => !video.createdAt || video.createdAt >= cutoff)
      remember(videos)
      return { videos, cost: res.cost, next: parsed.hasMore && parsed.searchId ? { page: String(page + 1), searchId: parsed.searchId } : undefined }
    }
    if (input.platform === 'xiaohongshu') {
      const page = Math.max(1, Number(input.next?.page || 1))
      const res = await deps.justone({ path: CONTENT_PATHS.xhsSearch, params: { keyword, page, sort: 'popularity_descending', noteTime: range === '7' ? 'ONE_WEEK' : 'HALF_YEAR' }, feature: 'radar-search' })
      const cutoff = deps.now() - Number(range) * 86_400_000
      const parsed = parseXhsSearch(res.data)
      const videos = parsed.videos.filter((video) => !video.createdAt || video.createdAt >= cutoff)
      remember(videos)
      return { videos, cost: res.cost, next: parsed.videos.length ? { page: String(page + 1) } : undefined }
    }
    const offset = Math.max(0, Number(input.next?.offset || 0))
    const region = String(input.region || 'VN').toUpperCase()
    const res = await deps.justone({ path: CONTENT_PATHS.tiktokSearch, params: { keyword, region, offset, sortType: 'RELEVANCE', publishTime: range === '7' ? 'ONE_WEEK' : 'ONE_MONTH' }, feature: 'radar-search' })
    const parsed = parseTiktokSearch(res.data)
    remember(parsed.videos)
    return { videos: parsed.videos, cost: res.cost, next: parsed.hasMore ? { offset: String(parsed.cursor || offset + 20) } : undefined }
  },

  /** 热门话题：TikTok 各国热门话题标签 / 抖音热榜 */
  async topics(input: TrendTopicsInput): Promise<{ topics: TrendTopic[]; cost: { fen: number; points: number; cached: boolean } }> {
    if (input.source === 'douyin') {
      const res = await deps.justone({ path: CONTENT_PATHS.douyinHotList, params: {}, feature: 'radar-trend' })
      return { topics: parseDouyinHotList(res.data), cost: res.cost }
    }
    const res = await deps.justone({
      path: CONTENT_PATHS.tiktokHashtags,
      params: { countryCode: String(input.country || 'VN').toUpperCase(), timeRange: input.days === '30' ? '30' : '7', page: 1, limit: 20 },
      feature: 'radar-trend',
    })
    return { topics: parseTiktokHashtags(res.data), cost: res.cost }
  },

  async remove(handle: string) {
    await store.mutate((db) => {
      db.competitors = db.competitors.filter((item) => item.handle !== handle)
      for (const [id, video] of Object.entries(db.breakouts)) if (video.handle === handle) delete db.breakouts[id]
      for (const [id, video] of Object.entries(db.videos)) if (video.handle === handle) delete db.videos[id]
    })
    return this.state()
  },

  async dismiss(videoId: string) {
    await store.mutate((db) => { const item = db.breakouts[videoId]; if (item) item.dismissed = true })
    return this.state()
  },

  /** 拉一遍所有竞品，返回这次新发现的爆款 */
  async refresh() {
    refreshing ||= (async () => {
      try {
        const now = deps.now()
        const competitors = (await store.read()).competitors
        const fresh: RadarBreakout[] = []
        for (const competitor of competitors) {
          try {
            const { profile, videos } = await fetchCompetitor(competitor)
            await store.mutate((db) => {
              const target = db.competitors.find((item) => item.handle === competitor.handle)
              if (target) Object.assign(target, profile, { lastCheckedAt: now, error: undefined })
              for (const video of videos) db.videos[video.id] = { ...video, firstSeenAt: db.videos[video.id]?.firstSeenAt || now }
              const mine = Object.values(db.videos).filter((video) => video.handle === competitor.handle)
              for (const hit of detectBreakouts(mine, now)) {
                const existing = db.breakouts[hit.id]
                if (existing) Object.assign(existing, { plays: hit.plays, likes: hit.likes, comments: hit.comments, shares: hit.shares, multiple: hit.multiple, baseline: hit.baseline })
                else {
                  const record: RadarBreakout = { ...hit, firstSeenAt: now }
                  db.breakouts[hit.id] = record
                  fresh.push(record)
                }
              }
            })
          } catch (error: any) {
            await store.mutate((db) => {
              const target = db.competitors.find((item) => item.handle === competitor.handle)
              if (target) Object.assign(target, { lastCheckedAt: now, error: String(error?.message || error).slice(0, 200) })
            })
          }
        }
        await store.mutate((db) => {
          db.lastRunAt = now
          const cutoff = now - KEEP_VIDEO_DAYS * 86_400_000
          for (const [id, video] of Object.entries(db.videos)) if (video.createdAt < cutoff) delete db.videos[id]
        })
        return { checked: competitors.length, newBreakouts: fresh }
      } finally {
        refreshing = null
      }
    })()
    return refreshing
  },

  /** 到点就刷新（每 6 小时；没有竞品不刷） */
  async runScheduled() {
    const db = await store.read()
    if (!db.competitors.length || (db.lastRunAt && deps.now() - db.lastRunAt < RADAR_INTERVAL_MS)) return null
    return this.refresh()
  },

  /** 下载爆款原视频，交给 AI 制片人复刻 */
  async download(videoId: string) {
    const db = await store.read()
    const video = db.breakouts[videoId] || db.videos[videoId] || searchHits.get(videoId)
    if (!video) throw new Error('这条视频不在雷达里了，重新搜一次再复刻')
    if (video.isImage) throw new Error('这是小红书图文笔记，没有视频可以下载，打开看看灵感就好')
    const result = video.platform && video.platform !== 'tiktok' && video.url
      ? await deps.downloadUrl({ shareUrl: video.url, videoId: video.id, timeoutMs: 180_000 })
      : await deps.download({ creativeId: video.id, handle: video.handle, timeoutMs: 180_000 })
    if (result.status !== 'completed' || !result.localVideoPath) throw new Error(result.error || '原视频下载失败')
    return { localVideoPath: result.localVideoPath, title: video.desc || `${video.author || `@${video.handle}`} ${video.id}` }
  },
}
