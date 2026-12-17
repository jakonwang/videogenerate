/**
 * 竞品爆款雷达：盯住几个竞品 / 对标 TikTok 账号，定时拉它们最近的视频，
 * 哪条突然跑得比它平时好很多就提醒，并能一键下载原视频照着复刻。
 * 数据来自 TikHub（和「视频解析下载」同一个密钥 / 云端代理）。
 */

/** 雷达用到的 TikHub 接口（云端代理要放行，路径小写） */
export const TIKHUB_RADAR_PATHS = ['/api/v1/tiktok/web/fetch_user_profile', '/api/v1/tiktok/app/v3/fetch_user_post_videos'] as const

/**
 * 三期：雷达也能盯抖音、小红书账号（数据走 JustOneAPI 云端网关）。
 * 为了沿用原来按 handle 管理的逻辑，非 TikTok 账号的 handle 记成「dy:secUid」「xhs:userId」。
 */
export type RadarPlatform = 'tiktok' | 'douyin' | 'xiaohongshu'
export const RADAR_PLATFORMS: Array<{ key: RadarPlatform; label: string; short: string; placeholder: string }> = [
  { key: 'tiktok', label: 'TikTok', short: 'T', placeholder: '竞品账号：@shopname 或主页链接' },
  { key: 'douyin', label: '抖音', short: '抖', placeholder: '抖音主页链接：douyin.com/user/MS4w… 或 v.douyin.com 短链' },
  { key: 'xiaohongshu', label: '小红书', short: '红', placeholder: '小红书主页链接：xiaohongshu.com/user/profile/…' },
]

export type RadarCompetitor = { handle: string; platform?: RadarPlatform; note?: string; secUid?: string; nickname?: string; followers?: number; addedAt: number; lastCheckedAt?: number; error?: string }

export const radarPlatformOf = (handle: string): RadarPlatform => (handle.startsWith('dy:') ? 'douyin' : handle.startsWith('xhs:') ? 'xiaohongshu' : 'tiktok')

/** 从主页链接里取账号：抖音 secUid、小红书 userId。短链要先在主进程里跟随跳转 */
export function parseRadarAccount(platform: RadarPlatform, input: string): string {
  const text = String(input || '').trim()
  if (platform === 'tiktok') return normalizeHandle(text)
  if (platform === 'douyin') {
    const sec = text.match(/douyin\.com\/user\/([A-Za-z0-9_-]{20,})/i)?.[1] || (/^MS4w[A-Za-z0-9_-]{20,}$/.test(text) ? text : '')
    return sec ? `dy:${sec}` : ''
  }
  const uid = text.match(/xiaohongshu\.com\/user\/profile\/([0-9a-f]{24})/i)?.[1] || (/^[0-9a-f]{24}$/i.test(text) ? text : '')
  return uid ? `xhs:${uid.toLowerCase()}` : ''
}

/** 账号主页 */
export function radarProfileUrl(handle: string) {
  const platform = radarPlatformOf(handle)
  const id = encodeURIComponent(handle.replace(/^(dy|xhs):/, ''))
  if (platform === 'douyin') return `https://www.douyin.com/user/${id}`
  if (platform === 'xiaohongshu') return `https://www.xiaohongshu.com/user/profile/${id}`
  return `https://www.tiktok.com/@${id}`
}

/** 读取失败的原因翻成人话；已经是中文的原样给 */
export function radarErrorText(error: string) {
  const text = String(error || '')
  if (/fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|socket hang up|network error|timed? ?out|aborted/i.test(text)) return '网络没连上，没读到数据。检查网络或代理后点「重试」'
  if (/[\u4e00-\u9fa5]/.test(text)) return text
  if (/\b(401|403)\b|unauthori|forbidden|invalid.{0,12}(key|token)/i.test(text)) return '数据接口的密钥不对或过期了，到「设置」里检查后再试'
  if (/\b402\b|insufficient|balance|quota/i.test(text)) return '数据接口余额不够了，充值后再试'
  if (/\b429\b|rate limit|too many/i.test(text)) return '读得太频繁了，过几分钟再试'
  if (/\b404\b|not found/i.test(text)) return '没找到这个账号，可能改名或注销了'
  if (/\b5\d\d\b/.test(text)) return '数据接口暂时出错了，过一会儿再试'
  return `没读到数据：${text || '原因不明'}`
}

/** 账号显示名：抖音/小红书用昵称，TikTok 用 @handle */
export function radarAuthorName(item: { handle: string; nickname?: string; author?: string }) {
  const platform = radarPlatformOf(item.handle)
  if (platform === 'tiktok') return `@${item.handle}`
  return item.author || item.nickname || (platform === 'douyin' ? '抖音账号' : '小红书账号')
}

export type RadarVideo = {
  id: string
  handle: string
  desc: string
  createdAt: number
  plays: number
  likes: number
  comments: number
  shares: number
  cover?: string
  /** 非 TikTok：平台、作者昵称、打开 / 下载用的链接；抖音、小红书拿不到播放数，用点赞判断爆款 */
  platform?: RadarPlatform
  author?: string
  url?: string
  /** 小红书图文笔记没有视频，只能看灵感 */
  isImage?: boolean
}

/** 判断爆款用哪个数：TikTok 用播放，抖音 / 小红书用点赞 */
export const radarMetric = (video: Pick<RadarVideo, 'platform'>): 'plays' | 'likes' => (!video.platform || video.platform === 'tiktok' ? 'plays' : 'likes')
export const radarMetricValue = (video: RadarVideo) => (radarMetric(video) === 'plays' ? video.plays : video.likes)
export const radarMetricLabel = (video: Pick<RadarVideo, 'platform'>) => (radarMetric(video) === 'plays' ? '播放' : '点赞')

export type RadarBreakout = RadarVideo & {
  /** 是这个账号平时播放（中位数）的几倍 */
  multiple: number
  baseline: number
  firstSeenAt: number
  dismissed?: boolean
}

export function normalizeHandle(input: string) {
  const text = String(input || '').trim()
  const fromUrl = text.match(/tiktok\.com\/@([A-Za-z0-9._]+)/i)?.[1]
  const handle = (fromUrl || text).replace(/^@/, '').trim()
  return /^[A-Za-z0-9._]{2,24}$/.test(handle) ? handle.toLowerCase() : ''
}

export function videoUrl(video: Pick<RadarVideo, 'handle' | 'id'> & { url?: string }) {
  return video.url || `https://www.tiktok.com/@${video.handle}/video/${video.id}`
}

const num = (value: unknown) => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * 抖音 / TikTok 视频封面：每种封面都给一串地址，第一个常是 .heic（桌面内核显示不了，就成了破图），
 * 后面才有 jpeg / webp。几种封面的地址都看一遍，挑能显示的；实在只有 heic 才用它
 */
export function pickAwemeCover(video: any): string {
  const urls: string[] = []
  for (const key of ['cover', 'origin_cover', 'dynamic_cover']) {
    const entry = video?.[key]
    if (typeof entry === 'string') urls.push(entry)
    else if (Array.isArray(entry?.url_list)) urls.push(...entry.url_list.filter((url: unknown) => typeof url === 'string'))
  }
  const clean = urls.map((url) => url.trim()).filter(Boolean)
  const heic = (url: string) => /\.heic(?:\?|$)/i.test(url)
  return clean.find((url) => /\.(?:jpe?g|png)(?:\?|$)/i.test(url)) || clean.find((url) => !heic(url) && !/\.(?:mp4|gif)(?:\?|$)/i.test(url)) || clean[0] || ''
}

/** TikHub「用户作品」返回 → 视频列表（字段名在不同版本里略有差别，都兼容） */
export function parseTikhubPosts(payload: any, handle: string): RadarVideo[] {
  const data = payload?.data ?? payload
  const list: any[] = data?.aweme_list || data?.awemeList || data?.itemList || data?.items || []
  return list.map((item) => {
    const stats = item?.statistics || item?.stats || {}
    const cover = pickAwemeCover(item?.video)
    return {
      id: String(item?.aweme_id || item?.id || '').trim(),
      handle: String(item?.author?.unique_id || item?.author?.uniqueId || handle).toLowerCase(),
      desc: String(item?.desc || '').trim().slice(0, 300),
      createdAt: num(item?.create_time || item?.createTime) * 1000,
      plays: num(stats.play_count ?? stats.playCount),
      likes: num(stats.digg_count ?? stats.diggCount),
      comments: num(stats.comment_count ?? stats.commentCount),
      shares: num(stats.share_count ?? stats.shareCount),
      ...(typeof cover === 'string' && cover ? { cover } : {}),
    }
  }).filter((video) => /^\d{8,25}$/.test(video.id))
}

export function parseTikhubProfile(payload: any): { secUid?: string; nickname?: string; followers?: number } {
  const info = payload?.data?.userInfo || payload?.userInfo || payload?.data || {}
  const user = info?.user || {}
  const stats = info?.stats || info?.statsV2 || {}
  return {
    ...(user.secUid ? { secUid: String(user.secUid) } : {}),
    ...(user.nickname ? { nickname: String(user.nickname) } : {}),
    ...(num(stats.followerCount) ? { followers: num(stats.followerCount) } : {}),
  }
}

/** minLikes：抖音 / 小红书按点赞判断时的门槛 */
export const BREAKOUT_RULES = { maxAgeDays: 7, minPlays: 10_000, minLikes: 1000, multiple: 3 }

function median(values: number[]) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/**
 * 爆款：近 7 天发的、播放 ≥1 万、且 ≥ 这个账号其他视频播放中位数的 3 倍。
 * 账号视频少于 4 条时没法判断「平时」，不报。
 */
export function detectBreakouts(videos: RadarVideo[], now: number, rules = BREAKOUT_RULES): Array<RadarVideo & { multiple: number; baseline: number }> {
  const byHandle = new Map<string, RadarVideo[]>()
  for (const video of videos) byHandle.set(video.handle, [...(byHandle.get(video.handle) || []), video])
  const out: Array<RadarVideo & { multiple: number; baseline: number }> = []
  for (const list of byHandle.values()) {
    if (list.length < 4) continue
    for (const video of list) {
      const value = radarMetricValue(video)
      const floor = radarMetric(video) === 'plays' ? rules.minPlays : (rules.minLikes ?? 1000)
      if (now - video.createdAt > rules.maxAgeDays * 86_400_000 || value < floor) continue
      const baseline = median(list.filter((other) => other.id !== video.id).map(radarMetricValue))
      if (baseline <= 0) continue
      const multiple = value / baseline
      if (multiple >= rules.multiple) out.push({ ...video, baseline: Math.round(baseline), multiple: Math.round(multiple * 10) / 10 })
    }
  }
  return out.sort((a, b) => b.multiple - a.multiple)
}

export function formatCount(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (value >= 10_000) return `${(value / 1000).toFixed(0)}K`
  if (value >= 1000) return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}K`
  return String(Math.round(value))
}
