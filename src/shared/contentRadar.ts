/**
 * 竞品雷达三期：内容平台（TikTok / 抖音 / 小红书）的视频搜索、账号作品、热门话题。
 * 数据走 JustOneAPI 云端网关；这里只放把接口返回转成统一格式的纯函数（2026-12-10 按真实返回写）。
 */
import type { RadarPlatform, RadarVideo } from './competitorRadar'

export type ContentSearchPlatform = RadarPlatform
export type ContentRange = '7' | '30'

export const CONTENT_SEARCH_PLATFORMS: Array<{ key: ContentSearchPlatform; label: string; short: string; pageFen: number; metric: '播放' | '点赞'; regions?: Array<{ code: string; label: string }> }> = [
  {
    key: 'tiktok', label: 'TikTok', short: 'T', pageFen: 10, metric: '播放',
    regions: [
      { code: 'VN', label: '越南' }, { code: 'TH', label: '泰国' }, { code: 'MY', label: '马来西亚' }, { code: 'PH', label: '菲律宾' },
      { code: 'ID', label: '印尼' }, { code: 'SG', label: '新加坡' }, { code: 'US', label: '美国' }, { code: 'GB', label: '英国' },
    ],
  },
  { key: 'douyin', label: '抖音', short: '抖', pageFen: 10, metric: '点赞' },
  { key: 'xiaohongshu', label: '小红书', short: '红', pageFen: 10, metric: '点赞' },
]

/** JustOneAPI 路径（云端白名单要有） */
export const CONTENT_PATHS = {
  tiktokSearch: '/api/tiktok/search-post/v1',
  tiktokHashtags: '/api/tiktok/get-trending-hashtags/v1',
  douyinSearch: '/api/douyin/search-video/v4',
  douyinUserVideos: '/api/douyin/get-user-video-list/v1',
  douyinHotList: '/api/douyin/hot-list/v1',
  xhsSearch: '/api/xiaohongshu/search-note/v2',
  xhsUserNotes: '/api/xiaohongshu/get-user-note-list/v4',
  /** 网页版（电脑不在线）和没填 TikHub 密钥时读 TikTok 账号用 */
  tiktokUserDetail: '/api/tiktok/get-user-detail/v1',
  tiktokUserPosts: '/api/tiktok/get-user-post/v1',
} as const

const num = (value: unknown) => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}
const str = (value: unknown) => (value === undefined || value === null ? '' : String(value).trim())
const secs = (value: unknown) => num(value) * 1000

/** 抖音 / TikTok 的 aweme 对象（两边 app 接口字段一样） */
export function parseAweme(aweme: any, platform: 'tiktok' | 'douyin'): RadarVideo | null {
  const id = str(aweme?.aweme_id || aweme?.id_str)
  if (!/^\d{8,25}$/.test(id)) return null
  const stats = aweme?.statistics || {}
  const author = aweme?.author || {}
  const handle = platform === 'tiktok' ? str(author.unique_id).toLowerCase() : `dy:${str(author.sec_uid)}`
  if (platform === 'tiktok' ? !handle : handle === 'dy:') return null
  const cover = str(aweme?.video?.cover?.url_list?.[0] || aweme?.video?.origin_cover?.url_list?.[0])
  return {
    id,
    handle,
    platform,
    author: str(author.nickname) || undefined,
    desc: str(aweme?.desc).slice(0, 300),
    createdAt: secs(aweme?.create_time),
    plays: num(stats.play_count),
    likes: num(stats.digg_count),
    comments: num(stats.comment_count),
    shares: num(stats.share_count),
    ...(cover ? { cover } : {}),
    url: platform === 'tiktok' ? `https://www.tiktok.com/@${handle}/video/${id}` : `https://www.douyin.com/video/${id}`,
  }
}

export function parseTiktokSearch(data: any): { videos: RadarVideo[]; hasMore: boolean; cursor: number } {
  const list: any[] = Array.isArray(data?.search_item_list) ? data.search_item_list : []
  const videos = list.map((entry) => parseAweme(entry?.aweme_info, 'tiktok')).filter(Boolean) as RadarVideo[]
  return { videos, hasMore: Boolean(Number(data?.has_more)), cursor: num(data?.cursor) }
}

export function parseDouyinSearch(data: any): { videos: RadarVideo[]; hasMore: boolean; searchId: string } {
  const list: any[] = Array.isArray(data?.business_data) ? data.business_data : []
  const videos = list.map((entry) => parseAweme(entry?.data?.aweme_info, 'douyin')).filter(Boolean) as RadarVideo[]
  const config = data?.business_config || {}
  return { videos, hasMore: Boolean(Number(config.has_more)), searchId: str(config?.next_page?.search_id) }
}

export function parseDouyinUserVideos(data: any): RadarVideo[] {
  const list: any[] = Array.isArray(data?.aweme_list) ? data.aweme_list : []
  return list.map((item) => parseAweme(item, 'douyin')).filter(Boolean) as RadarVideo[]
}

/** 小红书笔记：搜索结果的 note 和用户笔记列表的条目字段基本一样 */
export function parseXhsNote(note: any, fallbackUserId = ''): RadarVideo | null {
  const id = str(note?.id)
  if (!/^[0-9a-f]{24}$/i.test(id)) return null
  const userId = str(note?.user?.userid || note?.user?.user_id || fallbackUserId).toLowerCase()
  if (!userId) return null
  const cover = str(note?.images_list?.[0]?.url_size_large || note?.images_list?.[0]?.url || note?.video_info_v2?.image?.first_frame || note?.cover?.url)
  const token = str(note?.xsec_token)
  return {
    id,
    handle: `xhs:${userId}`,
    platform: 'xiaohongshu',
    author: str(note?.user?.nickname) || undefined,
    desc: str(note?.title || note?.display_title || note?.desc).slice(0, 300),
    createdAt: secs(note?.timestamp ?? note?.create_time),
    plays: num(note?.view_count),
    likes: num(note?.liked_count ?? note?.likes),
    comments: num(note?.comments_count),
    shares: num(note?.shared_count ?? note?.share_count),
    ...(cover ? { cover } : {}),
    url: `https://www.xiaohongshu.com/explore/${id}${token ? `?xsec_token=${encodeURIComponent(token)}&xsec_source=pc_search` : ''}`,
    ...(str(note?.type) === 'video' ? {} : { isImage: true }),
  }
}

export function parseXhsSearch(data: any): { videos: RadarVideo[] } {
  const list: any[] = Array.isArray(data?.items) ? data.items : []
  return { videos: list.filter((item) => item?.model_type === 'note').map((item) => parseXhsNote(item.note)).filter(Boolean) as RadarVideo[] }
}

export function parseXhsUserNotes(data: any, userId: string): RadarVideo[] {
  const list: any[] = Array.isArray(data?.notes) ? data.notes : []
  // 置顶笔记常常是很久以前的，算“平时”会拉高基线，去掉
  return list.filter((note) => !note?.sticky).map((note) => parseXhsNote(note, userId)).filter(Boolean) as RadarVideo[]
}

// ===== 热门话题 =====

export type TrendTopic = {
  rank: number
  name: string
  /** TikTok：发布数；抖音热榜：热度值 */
  count: number
  countLabel: string
  /** 播放量（TikTok 话题才有） */
  views?: number
  /** 最近一段时间热度变化（%），算不出来就没有 */
  change?: number
  /** 7 个点的热度曲线（0–100） */
  curve?: number[]
}

/** 热度变化：最后两天的平均比前两天（不算 0 值）的平均 */
export function curveChange(curve: number[]): number | undefined {
  const values = curve.filter((value) => value > 0)
  if (values.length < 4) return undefined
  const head = (values[0]! + values[1]!) / 2
  const tail = (values[values.length - 1]! + values[values.length - 2]!) / 2
  return head > 0 ? Math.round(((tail - head) / head) * 100) : undefined
}

export function parseTiktokHashtags(data: any): TrendTopic[] {
  const list: any[] = Array.isArray(data?.items) ? data.items : []
  return list.map((item, index) => {
    const curve = (Array.isArray(item?.popularityCurve) ? item.popularityCurve : []).map((point: any) => Math.round(Number(point?.value) || 0))
    return {
      rank: num(item?.rankIndex) || index + 1,
      name: `#${str(item?.hashtagName)}`,
      count: num(item?.publishCnt),
      countLabel: '发布',
      views: num(item?.vv) || undefined,
      change: curveChange(curve),
      curve,
    }
  }).filter((topic) => topic.name.length > 1)
}

export function parseDouyinHotList(data: any): TrendTopic[] {
  const list: any[] = Array.isArray(data?.word_list) ? data.word_list : []
  return list.map((item, index) => ({ rank: num(item?.rank) || index + 1, name: str(item?.word), count: num(item?.hot_value), countLabel: '热度' })).filter((topic) => topic.name)
}

/** 话题名转成搜索词：去掉 # */
export const topicKeyword = (name: string) => name.replace(/^#/, '').trim()
