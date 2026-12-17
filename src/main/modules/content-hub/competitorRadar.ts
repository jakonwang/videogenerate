/**
 * 竞品爆款雷达（主进程）：竞品账号列表、定时拉最近视频、找出爆款、下载原视频用来复刻。
 * 每 6 小时自动查一次（有竞品时），也可以手动「立即刷新」。TikTok 账号每次 1–2 个 TikHub 请求；
 * 抖音 / 小红书账号走 JustOneAPI（云端按次扣点，24 小时缓存，所以一天实际只花一次）。
 * 三期还有：按关键词搜各平台爆款视频、TikTok / 抖音热门话题。
 */
import { cloneRepo } from '../clone/repo'
import { tikhubApiBase } from '../video-parser-download/tikhub'
import { justoneCall, justoneReady } from '../justone/client'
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
  normalizeSyncRadar,
  readAccountViaJustone,
  searchContent,
  trendTopics,
  type ContentSearchInput,
  type ContentSearchResult,
  type SyncRadar,
  type TrendTopicsInput,
} from '../../../shared/radarService'
import type { JustoneCallInput, JustoneCallResult } from '../../../shared/justone'

/** changedAt：最后一次改动（加 / 删账号、刷新、忽略），和云端那条记录比谁新 */
type RadarDb = { schemaVersion: 1; competitors: RadarCompetitor[]; videos: Record<string, RadarVideo & { firstSeenAt: number }>; breakouts: Record<string, RadarBreakout>; lastRunAt?: number; changedAt?: number }
const store = createJsonStore<RadarDb>('competitor-radar.json', () => ({ schemaVersion: 1, competitors: [], videos: {}, breakouts: {} }), (db) => ({
  schemaVersion: 1,
  competitors: Array.isArray(db?.competitors) ? db.competitors : [],
  videos: db?.videos && typeof db.videos === 'object' ? db.videos : {},
  breakouts: db?.breakouts && typeof db.breakouts === 'object' ? db.breakouts : {},
  ...(db?.lastRunAt ? { lastRunAt: db.lastRunAt } : {}),
  ...(db?.changedAt ? { changedAt: db.changedAt } : {}),
}))
/** 改动都走这里，顺便记下改动时间（云端同步按它判断谁新） */
const mutate = <R>(fn: (db: RadarDb) => R | Promise<R>) => store.mutate(async (db) => {
  const result = await fn(db)
  db.changedAt = Math.max(Date.now(), (db.changedAt || 0) + 1)
  return result
})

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

async function fetchCompetitor(competitor: RadarCompetitor) {
  if (radarPlatformOf(competitor.handle) !== 'tiktok') return readAccountViaJustone(deps.justone, competitor)
  // 没填 TikHub 密钥：登录了 KLIPMILL 就走数据网关（和网页版一样，按次扣点）
  const credentials = deps.fetch === defaultFetcher ? await cloneRepo.getCredentials() : null
  if (credentials && !String(credentials.tikhubApiKey || '').trim() && justoneReady()) return readAccountViaJustone(deps.justone, competitor)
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

export type { ContentSearchInput, ContentSearchResult, TrendTopicsInput }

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
    await mutate((db) => {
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
    const result = await searchContent(deps.justone, input, deps.now())
    remember(result.videos)
    return result
  },

  /** 热门话题：TikTok 各国热门话题标签 / 抖音热榜 */
  async topics(input: TrendTopicsInput) {
    return trendTopics(deps.justone, input)
  },

  /** 云端同步：导出账号列表和爆款（含已忽略的） */
  async exportForSync(): Promise<SyncRadar> {
    const db = await store.read()
    return { competitors: db.competitors, breakouts: Object.values(db.breakouts), ...(db.lastRunAt ? { lastRunAt: db.lastRunAt } : {}), changedAt: db.changedAt || 0 }
  },

  /** 云端那份更新（网页 / 手机在电脑不在线时改过）：整份换进来，删掉的账号连同它的作品基线一起清掉 */
  async importFromSync(input: SyncRadar) {
    const next = normalizeSyncRadar(input)
    await store.mutate((db) => {
      const keep = new Set(next.competitors.map((item) => item.handle))
      db.competitors = next.competitors
      db.breakouts = Object.fromEntries(next.breakouts.map((item) => [item.id, item]))
      for (const [id, video] of Object.entries(db.videos)) if (!keep.has(video.handle)) delete db.videos[id]
      if (next.lastRunAt) db.lastRunAt = Math.max(db.lastRunAt || 0, next.lastRunAt)
      db.changedAt = next.changedAt
    })
  },

  async remove(handle: string) {
    await mutate((db) => {
      db.competitors = db.competitors.filter((item) => item.handle !== handle)
      for (const [id, video] of Object.entries(db.breakouts)) if (video.handle === handle) delete db.breakouts[id]
      for (const [id, video] of Object.entries(db.videos)) if (video.handle === handle) delete db.videos[id]
    })
    return this.state()
  },

  async dismiss(videoId: string) {
    await mutate((db) => { const item = db.breakouts[videoId]; if (item) item.dismissed = true })
    return this.state()
  },

  /** 拉一遍所有竞品，返回这次新发现的爆款；给了 handle 就只重读这一个（失败后重试） */
  async refresh(handle?: string) {
    refreshing ||= (async () => {
      try {
        const now = deps.now()
        const competitors = (await store.read()).competitors.filter((item) => !handle || item.handle === handle)
        const fresh: RadarBreakout[] = []
        for (const competitor of competitors) {
          try {
            const { profile, videos } = await fetchCompetitor(competitor)
            await mutate((db) => {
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
            await mutate((db) => {
              const target = db.competitors.find((item) => item.handle === competitor.handle)
              if (target) Object.assign(target, { lastCheckedAt: now, error: String(error?.message || error).slice(0, 200) })
            })
          }
        }
        await mutate((db) => {
          if (!handle) db.lastRunAt = now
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
