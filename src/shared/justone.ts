/**
 * JustOneAPI 数据接口：电商平台的商品、店铺、搜索数据。
 *
 * - 令牌只在服务器；电脑端 / 网页都通过云端 `/api/v1/justone/call` 调用，云端加上令牌转发。
 * - JustOneAPI 不返回费用，只有 code=0 收费：云端按下面的单价表自己记账，每次调用写一条账本。
 * - 相同的接口 + 参数在缓存时间内直接复用（全部用户共享），不再花钱，也不扣用户点数。
 * - 单价表就是白名单：表里没有、或被停用的接口一律不转发。加平台 = 在后台加一行。
 */

export const JUSTONE_DEFAULT_BASE_URL = 'https://api.justoneapi.com'

export const JUSTONE_PLATFORMS = {
  '1688': { label: '阿里巴巴 1688', role: 'source' },
  'tiktok-shop': { label: 'TikTok Shop', role: 'trend' },
  'douyin-ec': { label: '抖音电商', role: 'trend' },
  taobao: { label: '淘宝', role: 'source' },
  aliexpress: { label: 'AliExpress', role: 'source' },
  shopee: { label: 'Shopee', role: 'trend' },
  amazon: { label: '亚马逊', role: 'trend' },
} as const
export type JustonePlatform = keyof typeof JUSTONE_PLATFORMS

export type JustoneEndpoint = {
  /** 例：/api/1688/search-item-list/v2 */
  path: string
  label: string
  /** 每次成功调用 JustOneAPI 收我们多少钱（分，可带小数） */
  fen: number
  /** 结果复用多久（小时），0 = 不缓存 */
  cacheHours: number
  method: 'GET' | 'POST'
  enabled: boolean
}

/** 默认单价（2026-11 控制台单价表）；后台可以改、可以加 */
export const JUSTONE_DEFAULT_ENDPOINTS: JustoneEndpoint[] = [
  { path: '/api/1688/get-shop-item-list-by-url/v1', label: '1688 · 店铺商品（按链接）', fen: 10, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/1688/get-shop-item-list/v1', label: '1688 · 店铺商品（按会员 ID）', fen: 10, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/1688/get-shop-info/v1', label: '1688 · 店铺信息', fen: 10, cacheHours: 168, method: 'GET', enabled: true },
  { path: '/api/1688/search-item-list/v2', label: '1688 · 关键词搜索', fen: 10, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/1688/convert-image/v1', label: '1688 · 图片转换（以图搜前一步）', fen: 10, cacheHours: 168, method: 'POST', enabled: true },
  { path: '/api/1688/search-item-by-image/v1', label: '1688 · 以图搜同款', fen: 10, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/1688/get-item-detail/v2', label: '1688 · 商品详情', fen: 10, cacheHours: 72, method: 'GET', enabled: true },
  // 一键上新采集 1688 详情图（v2 详情不带详情图）；单价按偏高估，以后台为准
  { path: '/api/1688/get-item-description-images/v1', label: '1688 · 详情图', fen: 10, cacheHours: 72, method: 'GET', enabled: true },
  { path: '/api/douyin-ec/search-item-list/v1', label: '抖音电商 · 关键词搜索', fen: 25, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/douyin-ec/get-item-detail/v2', label: '抖音电商 · 商品详情', fen: 18, cacheHours: 72, method: 'GET', enabled: true },
  { path: '/api/douyin-ec/get-shop-item-list/v1', label: '抖音电商 · 店铺商品', fen: 20, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/tiktok-shop/search-products/v1', label: 'TikTok Shop · 关键词搜索', fen: 10, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/tiktok-shop/get-product-detail/v1', label: 'TikTok Shop · 商品详情', fen: 10, cacheHours: 72, method: 'GET', enabled: true },
  // 二期：单价未在控制台核对，按偏高估；以后台填的为准
  { path: '/api/taobao/search-item-list/v1', label: '淘宝天猫 · 关键词搜索', fen: 20, cacheHours: 24, method: 'GET', enabled: true },
  // 挑货源 · 淘宝店铺：单价未在控制台核对，按偏高估；以后台填的为准
  // 2026-12-14 看 JustOneAPI 接口健康：店铺列表 v3 成功率 100%，v1 只有两成；详情 v7/v6/v1 都不稳，按顺序换着试（失败不收费）
  { path: '/api/taobao/get-shop-item-list/v3', label: '淘宝天猫 · 店铺商品（v3）', fen: 20, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/taobao/get-shop-item-list/v5', label: '淘宝天猫 · 店铺商品（v5）', fen: 20, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/taobao/get-shop-item-list/v1', label: '淘宝天猫 · 店铺商品', fen: 20, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/taobao/get-item-detail/v7', label: '淘宝天猫 · 商品详情 v7（找店铺）', fen: 20, cacheHours: 168, method: 'GET', enabled: true },
  { path: '/api/taobao/get-item-detail/v6', label: '淘宝天猫 · 商品详情 v6（找店铺）', fen: 20, cacheHours: 168, method: 'GET', enabled: true },
  { path: '/api/taobao/get-item-detail/v1', label: '淘宝天猫 · 商品详情（找店铺）', fen: 20, cacheHours: 168, method: 'GET', enabled: true },
  { path: '/api/xiaohongshu-ec/search-products/v1', label: '小红书电商 · 关键词搜索', fen: 20, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/aliexpress/search-products/v1', label: 'AliExpress · 关键词搜索', fen: 20, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/shopee/search-item-list/v1', label: 'Shopee · 关键词搜索', fen: 20, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/amazon/search-products/v1', label: '亚马逊 · 关键词搜索', fen: 10, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/amazon/get-best-sellers/v1', label: '亚马逊 · 热销榜', fen: 10, cacheHours: 24, method: 'GET', enabled: true },
  // 三期：内容平台（竞品雷达）。单价按偏高估，以后台为准；抖音指数、快手搜索 2026-12-10 实测一直 301 失败，先不放
  { path: '/api/tiktok/search-post/v1', label: 'TikTok · 视频搜索', fen: 10, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/tiktok/get-trending-hashtags/v1', label: 'TikTok · 热门话题', fen: 10, cacheHours: 12, method: 'GET', enabled: true },
  { path: '/api/douyin/search-video/v4', label: '抖音 · 视频搜索', fen: 10, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/douyin/get-user-video-list/v1', label: '抖音 · 用户作品', fen: 10, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/douyin/hot-list/v1', label: '抖音 · 热门话题榜', fen: 10, cacheHours: 12, method: 'GET', enabled: true },
  { path: '/api/xiaohongshu/search-note/v2', label: '小红书 · 笔记搜索', fen: 10, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/xiaohongshu/get-user-note-list/v4', label: '小红书 · 用户笔记', fen: 10, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/tiktok/get-user-detail/v1', label: 'TikTok · 账号资料', fen: 10, cacheHours: 24, method: 'GET', enabled: true },
  { path: '/api/tiktok/get-user-post/v1', label: 'TikTok · 账号作品', fen: 10, cacheHours: 24, method: 'GET', enabled: true },
]

export type JustoneSettings = {
  enabled: boolean
  /** 令牌；下发给后台页面时是掩码 */
  token: string
  /** 成本 ¥1 扣用户多少点（含加价），0 = 不扣点只记账 */
  pointsPerYuan: number
  /** 每个账号每天最多花多少钱（元，按成本算，缓存命中不算），0 = 不限 */
  dailyLimitYuan: number
  endpoints: JustoneEndpoint[]
}

export function defaultJustoneSettings(): JustoneSettings {
  return { enabled: true, token: '', pointsPerYuan: 10, dailyLimitYuan: 30, endpoints: JUSTONE_DEFAULT_ENDPOINTS.map((item) => ({ ...item })) }
}

const num = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

export function normalizeJustonePath(value: unknown) {
  const path = String(value ?? '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '')
  return /^\/api\/[a-z0-9-]+(\/[a-z0-9._-]+)+$/i.test(path) ? path : ''
}

export function normalizeJustoneSettings(input: unknown): JustoneSettings {
  const base = defaultJustoneSettings()
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, any>
  const endpoints: JustoneEndpoint[] = []
  const list = Array.isArray(src.endpoints) ? src.endpoints : base.endpoints
  for (const item of list) {
    const path = normalizeJustonePath(item?.path)
    if (!path || endpoints.some((entry) => entry.path === path)) continue
    endpoints.push({
      path,
      label: String(item.label ?? '').trim().slice(0, 60) || path,
      fen: Math.round(num(item.fen, 0, 100_000, 10) * 100) / 100,
      cacheHours: Math.round(num(item.cacheHours, 0, 24 * 30, 24)),
      method: item.method === 'POST' ? 'POST' : 'GET',
      enabled: item.enabled !== false,
    })
  }
  // 后台存过的接口表不会自动带上后来新增的默认接口：缺的补上（不想用就在后台关掉，不是删掉）
  if (Array.isArray(src.endpoints)) {
    for (const item of base.endpoints) if (!endpoints.some((entry) => entry.path === item.path)) endpoints.push({ ...item })
  }
  return {
    enabled: src.enabled !== false,
    token: String(src.token ?? '').trim().slice(0, 300),
    pointsPerYuan: num(src.pointsPerYuan, 0, 10_000, base.pointsPerYuan),
    dailyLimitYuan: num(src.dailyLimitYuan, 0, 100_000, base.dailyLimitYuan),
    endpoints,
  }
}

/** 成本（分）换算成扣多少点：有成本至少 1 点 */
export function justonePoints(fen: number, pointsPerYuan: number) {
  if (!(fen > 0) || !(pointsPerYuan > 0)) return 0
  return Math.max(1, Math.ceil((fen * pointsPerYuan) / 100 - 1e-9))
}

export const justoneYuan = (fen: number) => `¥${(Math.round(fen) / 100).toFixed(2)}`

/** 一次调用花了多少：cached = 用的缓存，没花钱 */
export type JustoneCost = { fen: number; points: number; cached: boolean }
export type JustoneCallResult<T = any> = { data: T; cost: JustoneCost }

export type JustoneCallInput = {
  path: string
  params?: Record<string, string | number | boolean | undefined | null>
  /** POST 接口的 JSON 体 */
  body?: Record<string, unknown>
  /** 哪个功能调的（账本里看），如 sourcing / trend */
  feature?: string
}

/** 给客户端估算费用用的单价（不含令牌） */
export type JustonePrice = { path: string; label: string; fen: number; points: number; cacheHours: number }
export type JustonePricesResponse = { configured: boolean; pointsPerYuan: number; prices: JustonePrice[] }

export type JustoneUsageSummary = {
  today: { fen: number; points: number; calls: number; cached: number }
  month: { fen: number; points: number; calls: number; cached: number }
}

/** 后台统计 */
export type JustoneAdminStats = {
  days: number
  total: { fen: number; points: number; calls: number; cached: number; failed: number; savedFen: number }
  byDay: Array<{ day: string; fen: number; calls: number; cached: number }>
  byEndpoint: Array<{ path: string; label: string; fen: number; calls: number; cached: number; failed: number }>
  byUser: Array<{ userId: string; account: string; fen: number; points: number; calls: number }>
  recent: Array<{ id: string; userId: string; account: string; path: string; fen: number; points: number; cached: boolean; code: number; message: string; feature: string; createdAt: number }>
}

/** 缓存键：接口 + 排好序的参数 */
export function justoneCacheKey(path: string, params: Record<string, unknown> = {}, body?: Record<string, unknown>) {
  const sorted = Object.keys(params)
    .filter((key) => key !== 'token' && params[key] !== undefined && params[key] !== null && params[key] !== '')
    .sort()
    .map((key) => `${key}=${String(params[key])}`)
    .join('&')
  return `${path}?${sorted}${body ? `#${JSON.stringify(body, Object.keys(body).sort())}` : ''}`
}

export const JUSTONE_ERROR_TEXT: Record<number, string> = {
  100: '数据接口令牌无效或已停用',
  101: '数据接口白名单校验失败',
  202: '这个接口不支持该参数值',
  300: '数据接口不存在或已下线',
  301: '平台采集失败，请稍后重试',
  302: '请求太频繁，请稍后再试',
  303: '今天的数据接口额度已用完',
  400: '请求参数不对',
  404: '没找到这个商品或店铺',
  500: '数据接口内部错误，请稍后重试',
  503: '数据接口暂时不可用，请稍后重试',
  600: '数据接口没有这个权限，请联系管理员开通',
  601: '数据接口账户余额不足，请联系管理员充值',
  602: '数据接口令牌预算已用完，请联系管理员',
}
