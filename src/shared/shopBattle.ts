import type { BattleDirectionPlan } from './shopBattleDirection'
/**
 * 竞店分析：多家 TikTok 店铺拆解 + 对比。
 * 数据来自用户自己登录的 FastMoss 页面（软件只读页面自己加载出来的结果）。
 * 这里只放纯函数和类型，主进程、渲染层、测试共用。
 */

export const SHOP_BATTLE_REGIONS = [
  { value: 'VN', label: '越南' },
  { value: 'TH', label: '泰国' },
  { value: 'MY', label: '马来西亚' },
  { value: 'PH', label: '菲律宾' },
  { value: 'ID', label: '印尼' },
  { value: 'SG', label: '新加坡' },
  { value: 'US', label: '美国' },
  { value: 'GB', label: '英国' },
] as const

export const SHOP_BATTLE_MAX_SHOPS = 5
export const SHOP_BATTLE_MIN_SHOPS = 1

export type BattleShopCandidate = {
  sellerId: string
  name: string
  region: string
  category: string
  avatar: string
  soldCount: number
  saleAmount: number
  currency: string
  rating: number
}

export type BattleShopStatus = 'pending' | 'capturing' | 'writing' | 'done' | 'failed'
export type BattleRunStatus = 'running' | 'comparing' | 'done' | 'failed' | 'cancelled' | 'interrupted' | 'need-login' | 'need-verify'

export type BattleReportTable = { head: string[]; rows: string[][] }
/** group：这一章属于哪一块（历史走势 / 选品 / 流量内容），界面按它把图表和商品卡插到对应位置 */
export type BattleSectionGroup = 'history' | 'products' | 'content'
export type BattleReportSection = { title: string; lead: string; points: string[]; table?: BattleReportTable; group?: BattleSectionGroup }

/** 「它是怎么做起来的」里的一步 */
export type BattleLoopStep = { title: string; detail: string }
/** 一个爆款的拆解 */
export type BattleTeardown = { productId: string; name: string; tag: string; points: string[] }

/** 一个月的合计，由程序按 FastMoss 逐日数据加出来，不经过 AI */
export type BattleMonth = { month: string; days: number; sold: number; amount: number; lives: number; videos: number; authors: number }
export type BattleYear = { year: string; months: number; sold: number; amount: number; avgPrice: number; peakMonth: string; peakAmount: number }
export type BattleDay = { date: string; sold: number; amount: number }

/** 一个爆款商品的数字，由程序从商品榜和商品详情页读出来 */
export type BattleProduct = {
  id: string
  title: string
  cover: string
  price: string
  originalPrice: string
  listedAt: string
  offShelf: boolean
  category: string
  commission: string
  soldTotal: number
  amountTotal: number
  sold28: number
  amount28: number
  avgPrice: number
  authors: number
  videos: number
  lives: number
  /** 近 28 天销量按成交渠道的占比 */
  channels: Array<{ label: string; share: string }>
  adCost28: number
  adShare: string
  /** 在全时段销量榜、近 28 天销量榜里排第几（没上榜是 0） */
  rankAll: number
  rank28: number
  /** 有没有读到商品详情页 */
  detailed: boolean
}

/** 成交渠道占比：kind=source 按成交归属（商品卡 / 自营号 / 达人），kind=content 按内容形式（视频 / 直播 / 商品卡） */
export type BattleChannelRow = { label: string; soldShare: number; amountShare: number; sold: number; amount: number }
export type BattleChannelMix = { period: string; kind: 'source' | 'content'; rows: BattleChannelRow[] }
/** 报告里的一个发展阶段（从「发展阶段」那一节的要点里读出起止月） */
export type BattleStage = { name: string; from: string; to: string }

/** 报告看板用的数字，程序直接从接口读，不经过 AI */
export type BattleLive = { date: string; title: string; minutes: number; sold: number; amount: number; viewers: number }
export type BattleVideo = { author: string; avatar: string; productId: string; product: string; sold: number; amount: number; plays: number }
export type BattleDashboard = {
  avatar: string
  /** 三级类目按累计销量的占比，前 4 个 + 其他 */
  categories: Array<{ label: string; share: number; sold: number }>
  categorySold: number
  lives: Array<{ period: string; count: number; sold: number; amount: number; avgSold: number; avgViewers: number; list: BattleLive[] }>
  videos: Array<{ period: string; count: number; amount: number; list: BattleVideo[] }>
}
/** 机会分析表的一行 */
export type BattleOpportunity = { title: string; evidence: string; action: string; priority: '高' | '中' | '低' | '待验证' }
export type BattlePlanStep = { when: string; what: string }

/** 对比表里一家店占的一行 */
export type BattleShopCard = { priceBand: string; mainChannel: string; commission: string; holds: string; gap: string }

export type BattleShopReport = {
  headline: string
  keyPoints: string[]
  /** 它是怎么做起来的：4–6 步 */
  loop: BattleLoopStep[]
  sections: BattleReportSection[]
  teardowns: BattleTeardown[]
  weaknesses: string[]
  limits: string[]
  card: BattleShopCard
  /** 机会分析：优先建议一句话、逐项机会、测试计划（新版报告才有） */
  advice?: string
  opportunities?: BattleOpportunity[]
  plan?: BattlePlanStep[]
}

/** 从店铺概况接口直接读出来的数字，不经过 AI */
export type BattleShopFacts = {
  name: string
  category: string
  currency: string
  listedAt: string
  dataUpdatedAt: string
  soldCount: number
  saleAmount: number
  productCount: number
  totalProductCount: number
  authorCount: number
  liveCount: number
  videoCount: number
  rating: number
  deliveryRate: string
  responseRate: string
  positiveRate: string
}

export type BattleShop = {
  sellerId: string
  name: string
  region: string
  avatar?: string
  status: BattleShopStatus
  stageText: string
  error?: string
  capturedAt?: number
  /** 没读到的板块（没权限或页面没加载出来） */
  missing: string[]
  facts?: BattleShopFacts
  /** 开店以来逐月合计 */
  history?: BattleMonth[]
  years?: BattleYear[]
  peakDays?: BattleDay[]
  products?: BattleProduct[]
  /** 近 28 / 90 天成交渠道，程序直接从接口读，不经过 AI */
  channels?: BattleChannelMix[]
  dashboard?: BattleDashboard
  report?: BattleShopReport
}

export type BattleCompare = {
  summary: string
  /** 逐项横向对比：第一列是对比的方面，后面每家店一列 */
  matrix?: BattleReportTable
  insights: string[]
  openSlots: string[]
}

export type BattleRun = {
  id: string
  title: string
  region: string
  status: BattleRunStatus
  stageText: string
  shops: BattleShop[]
  compare?: BattleCompare
  /** 定方向：AI 整理的可做方向，和用户选中带去挑货源的那个 */
  direction?: BattleDirectionPlan
  /** 方向没整理出来时的原因（不影响报告和对比） */
  directionError?: string
  createdAt: number
  updatedAt: number
}

export type FastmossStatus = { loggedIn: boolean; checkedAt: number; error?: string }

/** 一次接口返回：name 是接口名，params 是除 id / 时间戳以外的参数 */
export type BattleCapture = { name: string; params: Record<string, string>; data: unknown }

export const BATTLE_SECTION_LABELS: Record<string, string> = {
  baseInfo: '店铺资料',
  base: '店铺体量与评分',
  recentData: '数据趋势',
  similarity: '相似店铺',
  goods: '商品榜',
  goodsStats: '商品统计',
  productAnalysis: '品类与价格带',
  priceRange: '价格区间',
  saleAnalysis: '成交渠道',
  author: '达人榜',
  authorAnalysis: '达人分布',
  shopAuthorAnalysis: '自营账号',
  liveAnalysisSummary: '直播汇总',
  liveAnalysis: '直播列表',
  videoAnalysisSummary: '视频汇总',
  videoAnalysis: '视频列表',
  'product.base': '商品概况',
  'product.overview': '商品成交渠道与走势',
  'product.author': '商品带货达人',
  'product.investment': '商品投流',
  'product.video': '商品带货视频',
  'product.live': '商品带货直播',
}

/** 商品详情页里要读的接口 */
export const BATTLE_PRODUCT_APIS = ['base', 'overview', 'author', 'investment', 'video', 'live']
/** 每家店最多打开几个爆款的商品详情页 */
export const BATTLE_PRODUCT_PAGES = 8

/** 写报告必须有的板块；缺了要在报告里说明 */
export const BATTLE_CORE_SECTIONS = ['base', 'recentData', 'goods', 'saleAnalysis', 'author', 'liveAnalysisSummary', 'videoAnalysisSummary']

export const sectionLabel = (name: string) => BATTLE_SECTION_LABELS[name] || name

/** 链接里带的 TikTok 店铺 ID（FastMoss 用的是同一个 ID） */
export function sellerIdFromUrl(url: string): string {
  let text = String(url || '')
  // 带货分享链接会把真正的店铺地址转码两三层塞在 target_url 里，逐层解开再找
  for (let layer = 0; layer < 4; layer += 1) {
    const match = text.match(/shop-marketing\/detail\/(\d{10,})/) || text.match(/\bseller_?id=(\d{10,})/i) || text.match(/\/shop\/store\/[^/?#]+\/(\d{10,})/)
    if (match) return match[1]
    let decoded = text
    try {
      decoded = decodeURIComponent(text)
    } catch {
      return ''
    }
    if (decoded === text) return ''
    text = decoded
  }
  return ''
}

const TIKTOK_HOST = /^https?:\/\/([a-z0-9-]+\.)*(tiktok\.com|tiktokshop\.com)\//i

/**
 * 用户贴进来的一行：FastMoss 店铺链接、TikTok 店铺链接或一串数字都能直接得到店铺 ID；
 * TikTok 分享短链接（vt.tiktok.com）要先跟一次跳转才知道是哪家店；其余当店名去搜。
 */
export function parseShopInput(line: string): { sellerId?: string; shareUrl?: string; words?: string } {
  const text = String(line || '').trim()
  if (!text) return {}
  const fromUrl = sellerIdFromUrl(text)
  if (fromUrl) return { sellerId: fromUrl }
  if (/^\d{15,}$/.test(text)) return { sellerId: text }
  if (TIKTOK_HOST.test(text)) return { shareUrl: text.split(/\s/)[0] }
  if (/^https?:\/\//i.test(text)) return {}
  return { words: text.slice(0, 80) }
}

/** 只认 FastMoss 店铺接口（/api/shop/...）和商品详情接口（/api/goods/...，接口名前面加 product.） */
export function parseCaptureUrl(url: string): { name: string; sellerId: string; params: Record<string, string> } | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (!/(^|\.)fastmoss\.com$/.test(parsed.hostname)) return null
  const match = parsed.pathname.match(/^\/api\/(shop|goods)\/(?:v\d+\/)?([A-Za-z]+)$/i)
  if (!match) return null
  const isProduct = match[1].toLowerCase() === 'goods'
  const params: Record<string, string> = {}
  let sellerId = ''
  for (const [key, value] of parsed.searchParams) {
    if (key === '_time' || key === 'cnonce') continue
    if (key === 'id' && !isProduct) sellerId = value
    else params[key] = value
  }
  if (isProduct && !params.product_id) return null
  return { name: isProduct ? `product.${match[2]}` : match[2], sellerId, params }
}

export const captureKey = (name: string, params: Record<string, string>) =>
  `${name}|${Object.keys(params).sort().map((key) => `${key}=${params[key]}`).join('&')}`

export type CaptureVerdict = 'ok' | 'guest' | 'verify' | 'denied' | 'bad'

/**
 * FastMoss 没权限时也会返回一份「示例数据」（code 不是 200），绝不能当真数据用。
 * 所以只认 code === 200。
 */
export function captureVerdict(body: unknown): CaptureVerdict {
  if (!body || typeof body !== 'object') return 'bad'
  const record = body as { code?: unknown; ext?: { is_login?: unknown } }
  if (record.code === 200 || record.code === '200') return 'ok'
  const code = String(record.code ?? '')
  if (code.startsWith('MSG_SAFE')) return 'verify'
  if (record.ext && Number(record.ext.is_login) === 0) return 'guest'
  if (code.startsWith('MAG_AUTH') || code === '401' || code === '403') return 'denied'
  return 'bad'
}

const DROP_KEY = /(_show$|avatar|^img$|cover|_url$|^url$|region_name|currency_unit|^rn$|is_sshop|^shop_info$|is_has_email|^ext$|^header$|^is_cross_board$|_id$|^uid$)/
const DATE_VALUE = /^\d{4}-\d{2}-\d{2}/
const MAX_LIST = 20
const DAILY_KEEP = 45

function dateKeyOf(list: unknown[]): string {
  const first = list[0]
  if (!first || typeof first !== 'object' || Array.isArray(first)) return ''
  for (const key of ['dt', 'date', 'day', 'stat_date']) {
    const value = (first as Record<string, unknown>)[key]
    if (typeof value === 'string' && DATE_VALUE.test(value)) return key
  }
  return ''
}

/** 逐日数据太长时按月合并：增量字段（inc_ 开头）求和，其余取当月最后一天的值 */
export function monthlyRollup(list: Array<Record<string, unknown>>, dateKey: string): Array<Record<string, unknown>> {
  const months = new Map<string, Record<string, unknown>>()
  const sorted = [...list].sort((a, b) => String(a[dateKey]).localeCompare(String(b[dateKey])))
  for (const row of sorted) {
    const month = String(row[dateKey]).slice(0, 7)
    const bucket = months.get(month) ?? { month, days: 0 }
    bucket.days = Number(bucket.days) + 1
    for (const [key, value] of Object.entries(row)) {
      if (key === dateKey || DROP_KEY.test(key) || typeof value !== 'number') continue
      bucket[key] = key.startsWith('inc_') ? Math.round((Number(bucket[key] ?? 0) + value) * 100) / 100 : value
    }
    months.set(month, bucket)
  }
  return [...months.values()]
}

/** FastMoss 接口里渠道名是页面上的占位词，换成中文 */
const CHANNEL_LABELS: Record<string, string> = {
  'common.goods.product_card': '商品卡',
  'common.goods.shop_account': '店铺自营号',
  'common.goods.affiliate': '达人带货',
  'common.goods.adTraffic': '广告投放',
  'common.goods.otherTraffic': '其他流量',
  'live.name': '直播',
  'video.name': '视频',
}
export const channelLabel = (key: unknown) => CHANNEL_LABELS[String(key)] || String(key ?? '')

/** 去掉图片、重复的展示字段，截短长列表，给 AI 读 */
export function compactForAi(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') return CHANNEL_LABELS[value] || (value.length > 160 ? `${value.slice(0, 160)}…` : value)
  if (typeof value !== 'object') return value
  if (depth > 7) return undefined
  if (Array.isArray(value)) {
    const dateKey = dateKeyOf(value)
    if (dateKey && value.length > DAILY_KEEP) return monthlyRollup(value as Array<Record<string, unknown>>, dateKey).map((row) => compactForAi(row, depth + 1))
    const limit = dateKey ? DAILY_KEEP : MAX_LIST
    const list = value.slice(0, limit).map((item) => compactForAi(item, depth + 1))
    if (value.length > limit) list.push(`（共 ${value.length} 条，只列前 ${limit} 条）`)
    return list
  }
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (DROP_KEY.test(key)) continue
    const next = compactForAi(item, depth + 1)
    if (next !== undefined) out[key] = next
  }
  return out
}

const num = (value: unknown) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}
const str = (value: unknown) => (value === null || value === undefined ? '' : String(value))

export function factsFromCaptures(captures: BattleCapture[]): BattleShopFacts | undefined {
  const base = captures.find((item) => item.name === 'base')?.data as Record<string, unknown> | undefined
  const info = captures.find((item) => item.name.toLowerCase() === 'baseinfo')?.data as Record<string, unknown> | undefined
  if (!base && !info) return undefined
  const rate = (base?.shop_rate || {}) as Record<string, unknown>
  return {
    name: str(info?.shop_name),
    category: str(info?.shop_category_name || base?.shop_category_name),
    currency: str(base?.currency || info?.currency),
    listedAt: str(info?.ctime),
    dataUpdatedAt: str(info?.mtime),
    soldCount: num(base?.sold_count),
    saleAmount: num(base?.sale_amount),
    productCount: num(base?.product_count),
    totalProductCount: num(base?.total_product_count),
    authorCount: num(base?.author_count),
    liveCount: num(base?.live_count),
    videoCount: num(base?.video_count),
    rating: num(rate.shop_rating),
    deliveryRate: str(rate.delivery_rate),
    responseRate: str(rate.response_rate),
    positiveRate: str(rate.positive_feedback_rate),
  }
}

type Row = Record<string, unknown>
const asRow = (value: unknown): Row => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {})
const asList = (value: unknown): Row[] => (Array.isArray(value) ? value.map(asRow) : [])
const round = (value: number, digits = 0) => Math.round(value * 10 ** digits) / 10 ** digits

/** 所有读到的走势数据（各个周期、各个自选年份）按天合并去重 */
export function dailyFromCaptures(captures: BattleCapture[]): Array<BattleDay & { lives: number; videos: number; authors: number }> {
  const days = new Map<string, BattleDay & { lives: number; videos: number; authors: number }>()
  for (const capture of captures) {
    if (capture.name !== 'recentData') continue
    for (const row of asList(asRow(asRow(capture.data).list).trend)) {
      const date = str(row.dt).slice(0, 10)
      if (!DATE_VALUE.test(date)) continue
      days.set(date, { date, sold: num(row.inc_sold_count), amount: num(row.inc_sale_amount), lives: num(row.inc_live_count), videos: num(row.inc_aweme_count), authors: num(row.inc_author_count) })
    }
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date))
}

/** 逐月合计；开头没有成交的月份不要 */
export function historyFromCaptures(captures: BattleCapture[]): BattleMonth[] {
  const months = new Map<string, BattleMonth>()
  for (const day of dailyFromCaptures(captures)) {
    const key = day.date.slice(0, 7)
    const month = months.get(key) ?? { month: key, days: 0, sold: 0, amount: 0, lives: 0, videos: 0, authors: 0 }
    month.days += 1
    month.sold += day.sold
    month.amount += day.amount
    month.lives += day.lives
    month.videos += day.videos
    month.authors += day.authors
    months.set(key, month)
  }
  const list = [...months.values()]
  const first = list.findIndex((month) => month.sold > 0 || month.amount > 0)
  return first < 0 ? [] : list.slice(first)
}

export function yearsFromHistory(history: BattleMonth[]): BattleYear[] {
  const years = new Map<string, BattleYear>()
  for (const month of history) {
    const key = month.month.slice(0, 4)
    const year = years.get(key) ?? { year: key, months: 0, sold: 0, amount: 0, avgPrice: 0, peakMonth: '', peakAmount: 0 }
    year.months += 1
    year.sold += month.sold
    year.amount += month.amount
    if (month.amount > year.peakAmount) Object.assign(year, { peakMonth: month.month, peakAmount: month.amount })
    years.set(key, year)
  }
  return [...years.values()].map((year) => ({ ...year, avgPrice: year.sold > 0 ? round(year.amount / year.sold) : 0 }))
}

/** 卖得最多的几天 */
export function peakDaysFromCaptures(captures: BattleCapture[], max = 10): BattleDay[] {
  return dailyFromCaptures(captures)
    .filter((day) => day.amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, max)
    .map(({ date, sold, amount }) => ({ date, sold, amount }))
}

const pct = (value: unknown) => {
  const n = parseFloat(String(value ?? '').replace('%', ''))
  return Number.isFinite(n) ? n : 0
}

/** 近 28 / 90 天的成交渠道：成交归属、内容形式各一份 */
export function channelsFromCaptures(captures: BattleCapture[]): BattleChannelMix[] {
  const out: BattleChannelMix[] = []
  for (const period of ['28', '90']) {
    const data = asRow(captures.find((item) => item.name === 'saleAnalysis' && item.params.d_type === period)?.data)
    for (const [kind, key, labelKey] of [['source', 'channel_distribution', 'source'], ['content', 'content_distribution', 'category']] as const) {
      const box = asRow(data[key])
      const units = asList(asRow(box.units_sold).list)
      const gmv = asList(asRow(box.gmv).list)
      const rows = units.map((row) => {
        const label = channelLabel(row[labelKey])
        const money = gmv.find((item) => channelLabel(item[labelKey]) === label)
        return { label, soldShare: pct(row.propotion), amountShare: pct(money?.propotion), sold: num(row.sold_count), amount: num(money?.sale_amount) }
      }).filter((row) => row.label)
      if (rows.length) out.push({ period, kind, rows: rows.sort((a, b) => b.soldShare - a.soldShare) })
    }
  }
  return out
}

/** 报告看板：店铺头像、品类占比、直播与带货视频 */
export function dashboardFromCaptures(captures: BattleCapture[]): BattleDashboard {
  const find = (name: string, params: Record<string, string> = {}) =>
    asRow(captures.find((item) => item.name === name && Object.entries(params).every(([key, value]) => item.params[key] === value))?.data)
  const stats = find('goodsStats')
  const l3 = asList(stats.l3_category_sold_ratio).map((row) => ({
    label: str(Array.isArray(row.category_name) ? row.category_name[0] : row.category_name), share: pct(row.ratio), sold: num(row.sold_count),
  })).filter((row) => row.label && row.share > 0 && !/^其[它他]$/.test(row.label)).sort((a, b) => b.share - a.share)
  const top = l3.slice(0, 4)
  const rest = Math.round((100 - top.reduce((sum, row) => sum + row.share, 0)) * 100) / 100
  const categories = rest >= 0.5 && top.length ? [...top, { label: '其他', share: rest, sold: 0 }] : top
  const lives = ['28', '90'].flatMap((period) => {
    const summary = find('liveAnalysisSummary', { d_type: period })
    if (!Object.keys(summary).length) return []
    const list = asList(find('liveAnalysis', { date_type: period }).list).map((row) => ({
      date: num(row.create_time) ? new Date(num(row.create_time) * 1000).toISOString().slice(0, 10) : '',
      title: str(row.title).trim(), minutes: Math.round(num(row.duration) / 60), sold: num(row.sold_count), amount: num(row.sale_amount), viewers: num(row.total_user),
    }))
    return [{ period, count: num(summary.total_count), sold: num(summary.sold_count), amount: num(summary.sale_amount), avgSold: num(summary.avg_sold_count), avgViewers: num(summary.avg_enter_count), list }]
  })
  const videos = ['28', '90'].flatMap((period) => {
    const summary = find('videoAnalysisSummary', { d_type: period })
    const box = captures.find((item) => item.name === 'videoAnalysis' && item.params.d_type === period && item.params.date_type === period)
      ?? captures.find((item) => item.name === 'videoAnalysis' && item.params.d_type === period)
    if (!Object.keys(summary).length && !box) return []
    const list = asList(asRow(box?.data).list).map((row) => ({
      author: str(row.nickname).trim(), avatar: str(row.avatar), productId: str(asList(row.product_info)[0]?.product_id), product: str(asList(row.product_info)[0]?.title).trim(),
      sold: num(row.sold_count), amount: num(row.sale_amount), plays: num(row.play_cnt),
    })).filter((row) => row.author)
    return [{ period, count: num(summary.video_count), amount: num(summary.video_amount), list }]
  })
  const base = find('baseInfo')
  return { avatar: str(base.shop_avatar), categories, categorySold: num(stats.sold_count), lives, videos }
}

/** 成交渠道写成给 AI 照抄的句子：金额已经换算好，AI 不用自己换算（实测它会把 63 亿写成 632 亿） */
export function channelsText(channels: BattleChannelMix[], currency: string): string {
  return channels.map((mix) => `近 ${mix.period} 天按${mix.kind === 'source' ? '成交归属' : '内容形式'}：${mix.rows.map((row) => `${row.label} 销量 ${formatBig(row.sold) === '—' ? 0 : formatBig(row.sold).replace(' ', '')} 件、占 ${row.soldShare}%，销售额 ${formatBig(row.amount, currency)}、占 ${row.amountShare}%`).join('；')}`).join('\n')
}

/** 「冷启动（2022 年 8 月到 2023 年 6 月）：…」这样的要点，读出阶段名和起止月 */
export function stagesFromSections(sections: BattleReportSection[], lastMonth = ''): BattleStage[] {
  const section = sections.find((item) => item.title.includes('阶段'))
  if (!section) return []
  const pad = (month: string) => month.padStart(2, '0')
  // 认这几种写法：（2022年8月至2023年4月）（2022-08至2023-04）（2025年7—9月）（2026年3月至今）
  const stages = section.points.flatMap((point) => {
    const head = point.match(/^(.{1,16}?)[（(]([^）)]{4,40})[）)]/)
    if (!head) return []
    const [startText, ...rest] = head[2].split(/至|到|—|–|~|－|-(?=\s*\d{1,4}\s*[年月-]|\s*\d{1,2}\s*$)/)
    const start = startText.match(/(\d{4})\s*[年\-./]\s*(\d{1,2})/)
    const endText = rest.join('-')
    if (!start || !endText) return []
    const from = `${start[1]}-${pad(start[2])}`
    let to = ''
    const full = endText.match(/(\d{4})\s*[年\-./]\s*(\d{1,2})/)
    const bare = endText.match(/^\s*(\d{1,2})\s*月?/)
    if (full) to = `${full[1]}-${pad(full[2])}`
    else if (/今|现在/.test(endText)) to = lastMonth
    else if (bare) to = `${Number(bare[1]) < Number(start[2]) ? Number(start[1]) + 1 : start[1]}-${pad(bare[1])}`
    return to && to >= from ? [{ name: head[1].replace(/^\d+[.、]\s*/, '').trim(), from, to }] : []
  })
  // 「几轮起落的共同形状」这种总括整段历史的不是一个阶段：包住了两个以上别的阶段的去掉
  return stages.filter((stage) => stages.filter((other) => other !== stage && stage.from <= other.from && stage.to >= other.to).length < 2)
}

/** 越南等东南亚站常见的销售节点；春节按农历，列出近几年的日期 */
const LUNAR_NEW_YEAR = ['2026-02-17', '2027-02-06', '2028-01-26', '2029-02-13', '2030-02-03']
export function nextSalesNode(today: string): { name: string; date: string } | undefined {
  const year = Number(today.slice(0, 4))
  const nodes: Array<{ name: string; date: string }> = LUNAR_NEW_YEAR.map((date) => ({ name: '春节', date }))
  for (const y of [year, year + 1]) {
    nodes.push({ name: '情人节', date: `${y}-02-14` }, { name: '三八妇女节', date: `${y}-03-08` }, { name: '越南妇女节', date: `${y}-10-20` }, { name: '双 11', date: `${y}-11-11` }, { name: '双 12', date: `${y}-12-12` })
  }
  return nodes.filter((node) => node.date > today).sort((a, b) => a.date.localeCompare(b.date))[0]
}

/** FastMoss 自选日期一次最多给 181 天（按结束日期往前数） */
export const HISTORY_WINDOW_DAYS = 181

const shiftDate = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/**
 * 补读历史走势要依次填的结束日期：开始日期固定在收录那天，结束日期从最近一天起每次往前挪 181 天，
 * 这样每次请求正好拿到一段不重叠的 181 天。第一个就是最近一天。
 */
export function historyEndDates(listedAt: string, lastDay: string): string[] {
  const start = DATE_VALUE.test(listedAt) ? listedAt.slice(0, 10) : ''
  const end = DATE_VALUE.test(lastDay) ? lastDay.slice(0, 10) : ''
  if (!start || !end || start > end) return []
  const ends: string[] = []
  for (let day = end; day >= start && ends.length < 16; day = shiftDate(day, -HISTORY_WINDOW_DAYS)) ends.push(day)
  return ends
}

const goodsList = (captures: BattleCapture[], allTime: boolean) => {
  const match = captures.find((item) => item.name === 'goods' && (item.params.date_type ?? '-1') === '-1' && (allTime ? item.params.d_type === '-1' : item.params.d_type === '28'))
  return asList(asRow(match?.data).product_list)
}

/** 要打开商品详情页的爆款：全时段销量榜和近 28 天销量榜轮流取，去重 */
export function topProductIds(captures: BattleCapture[], max = BATTLE_PRODUCT_PAGES): string[] {
  const allTime = goodsList(captures, true).map((row) => str(row.id || row.product_id))
  const recent = goodsList(captures, false).map((row) => str(row.id || row.product_id))
  const ids: string[] = []
  for (let index = 0; index < Math.max(allTime.length, recent.length) && ids.length < max; index += 1) {
    for (const id of [allTime[index], recent[index]]) if (id && !ids.includes(id) && ids.length < max) ids.push(id)
  }
  return ids
}

const productCapture = (captures: BattleCapture[], api: string, id: string, dType?: string) =>
  asRow(captures.find((item) => item.name === `product.${api}` && item.params.product_id === id && (dType === undefined || item.params.d_type === dType))?.data)

export function productsFromCaptures(captures: BattleCapture[]): BattleProduct[] {
  const allTime = goodsList(captures, true)
  const recent = goodsList(captures, false)
  const ids = [...new Set([...allTime, ...recent].map((row) => str(row.id || row.product_id)).filter(Boolean))]
  return ids.map((id) => {
    const inAll = allTime.find((row) => str(row.id || row.product_id) === id)
    const in28 = recent.find((row) => str(row.id || row.product_id) === id)
    const listed = asRow(inAll || in28)
    const base = asRow(productCapture(captures, 'base', id).product)
    const overviewData = productCapture(captures, 'overview', id, '28')
    const overview = asRow(overviewData.overview)
    const invest = asRow(productCapture(captures, 'investment', id).overview)
    const soldTotal = Math.max(num(inAll?.sold_count), num(base.sold_count))
    const amountTotal = Math.max(num(inAll?.sale_amount), num(base.sale_amount))
    const channels = asList(asRow(asRow(overviewData.channel_distribution).units_sold).list)
      .map((row) => ({ label: channelLabel(row.source), share: str(row.propotion) }))
      .filter((row) => row.label && row.share)
    const hasChannels = channels.some((row) => parseFloat(row.share) > 0)
    const launch = num(base.launch_time)
    return {
      id,
      title: str(listed.title || base.title),
      cover: str(listed.img || (Array.isArray(base.cover_list) ? base.cover_list[0] : '')),
      price: str(listed.price || base.real_price).replace(/\s+/g, ' '),
      originalPrice: str(listed.ori_price || base.original_price).replace(/\s+/g, ' '),
      listedAt: str(listed.ctime).slice(0, 10) || (launch ? new Date(launch * 1000).toISOString().slice(0, 10) : ''),
      offShelf: num(listed.off_shelves ?? base.off_shelves) === 1,
      category: str((Array.isArray(listed.category_name_l3) ? listed.category_name_l3[0] : '') || (Array.isArray(listed.category_name) ? listed.category_name[0] : '')),
      commission: str(listed.crate || base.commission_rate) || '-',
      soldTotal,
      amountTotal,
      sold28: num(in28?.sold_count) || num(overview.sold_count),
      amount28: num(in28?.sale_amount) || num(overview.sale_amount),
      avgPrice: soldTotal > 0 ? round(amountTotal / soldTotal) : 0,
      authors: Math.max(num(listed.total_author_count), num(base.author_count)),
      videos: Math.max(num(listed.relate_video_count), num(base.aweme_count)),
      lives: Math.max(num(listed.relate_live_count), num(base.live_count)),
      channels: hasChannels ? channels : [],
      adCost28: num(invest.estimate_cost_amount),
      adShare: str(invest.ad_sale_percent),
      rankAll: inAll ? allTime.indexOf(inAll) + 1 : 0,
      rank28: in28 ? recent.indexOf(in28) + 1 : 0,
      detailed: Boolean(Object.keys(base).length || Object.keys(overview).length),
    }
  })
}

export function candidatesFromSearch(data: unknown): BattleShopCandidate[] {
  const list = (data as { list?: unknown[] } | undefined)?.list
  if (!Array.isArray(list)) return []
  return list.slice(0, 10).flatMap((item) => {
    const row = item as Record<string, unknown>
    const info = (row.shop_info || {}) as Record<string, unknown>
    const sellerId = str(row.seller_id || info.seller_id)
    if (!sellerId) return []
    return [{
      sellerId,
      name: str(info.name),
      region: str(row.region || info.region),
      category: str(info.category_name),
      avatar: str(info.avatar),
      soldCount: num(row.sold_count),
      saleAmount: num(row.sale_amount),
      currency: str(info.currency),
      rating: num(row.shop_rating),
    }]
  })
}

/** 核心板块里哪些没读到 */
export function missingSections(captures: BattleCapture[]): string[] {
  const have = new Set(captures.map((item) => item.name))
  return BATTLE_CORE_SECTIONS.filter((name) => !have.has(name)).map(sectionLabel)
}

const PER_CAPTURE_CHARS = 9000
const TOTAL_CHARS = 60000

/** 把读到的接口拼成给 AI 的资料；names 给了就只拼这些接口 */
export function capturesToText(captures: BattleCapture[], names?: string[]): string {
  const blocks: string[] = []
  let used = 0
  // 给了 names 就按它的顺序排：汇总类排前面，长列表排后面，超长时先保住汇总
  const picked = names
    ? captures.filter((item) => names.includes(item.name)).sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name))
    : captures.filter((item) => !item.name.startsWith('product.'))
  for (const capture of picked) {
    const params = Object.entries(capture.params).map(([key, value]) => `${key}=${value}`).join('，')
    let body = JSON.stringify(compactForAi(capture.data ?? null)) ?? 'null'
    if (body.length > PER_CAPTURE_CHARS) body = `${body.slice(0, PER_CAPTURE_CHARS)}…（已截断）`
    const block = `【${sectionLabel(capture.name)}】${params ? `（参数：${params}）` : ''}\n${body}`
    if (used + block.length > TOTAL_CHARS) continue
    used += block.length
    blocks.push(block)
  }
  return blocks.join('\n\n')
}

/** 历史走势章节的资料：全部由程序算好，AI 只负责读出阶段和规律 */
export function historyDataText(input: { facts?: BattleShopFacts; history: BattleMonth[]; years: BattleYear[]; peakDays: BattleDay[]; recentDays: BattleDay[] }): string {
  const price = (amount: number, sold: number) => (sold > 0 ? Math.round(amount / sold) : 0)
  const blocks = [
    `【店铺概况】\n${JSON.stringify(input.facts ?? {})}`,
    `【逐年合计】年份,有数据的月数,销售额,销量,客单价,最高月,最高月销售额\n${input.years.map((y) => [y.year, y.months, Math.round(y.amount), y.sold, y.avgPrice, y.peakMonth, Math.round(y.peakAmount)].join(',')).join('\n')}`,
    `【逐月合计】月份,有数据的天数,销售额,销量,客单价,带货直播场次,新增带货视频,新增带货达人\n${input.history.map((m) => [m.month, m.days, Math.round(m.amount), m.sold, price(m.amount, m.sold), m.lives, m.videos, m.authors].join(',')).join('\n')}`,
    `【销售额最高的 ${input.peakDays.length} 天】日期,销量,销售额\n${input.peakDays.map((d) => [d.date, d.sold, Math.round(d.amount)].join(',')).join('\n')}`,
    `【最近 ${input.recentDays.length} 天逐日】日期,销量,销售额\n${input.recentDays.map((d) => [d.date, d.sold, Math.round(d.amount)].join(',')).join('\n')}`,
  ]
  return blocks.join('\n\n')
}

/** 一个爆款的资料：只留写拆解用得上的字段 */
export function productBriefs(captures: BattleCapture[], products: BattleProduct[], currency = ''): string {
  // 金额先换算好再给 AI：实测它会把 189 亿写成 1892 万
  const money = (value: number) => (value > 0 ? formatBig(value, currency).replace(' ', '') : '0')
  const briefs = products.filter((product) => product.detailed).map((product) => {
    const overviewData = productCapture(captures, 'overview', product.id, '28')
    const share = (box: unknown) => asList(asRow(box).list).map((row) => `${channelLabel(row.source || row.category)} ${str(row.propotion)}`).join('、')
    const days = asList(overviewData.chart_list).map((row) => ({ date: str(row.dt), sold: num(row.inc_sold_count) })).filter((row) => row.sold > 0)
    const { id, cover: _cover, detailed: _detailed, channels: _channels, amountTotal, amount28, avgPrice, adCost28, ...numbers } = product
    return {
      商品ID: id,
      ...numbers,
      累计销售额: money(amountTotal),
      近28天销售额: money(amount28),
      成交均价: money(avgPrice),
      近28天投流花费: money(adCost28),
      近28天成交渠道按销量: share(asRow(overviewData.channel_distribution).units_sold),
      近28天成交渠道按销售额: share(asRow(overviewData.channel_distribution).gmv),
      近28天内容形式按销量: share(asRow(overviewData.content_distribution).units_sold),
      近28天广告与自然流量按销量: share(asRow(overviewData.ads_distribution).units_sold),
      近28天概览: compactForAi(overviewData.overview),
      近28天卖得最多的三天: [...days].sort((a, b) => b.sold - a.sold).slice(0, 3),
      近28天有销量的天数: days.length,
      投流概览: compactForAi(productCapture(captures, 'investment', product.id).overview),
      带货达人前五: asList(productCapture(captures, 'author', product.id).list).slice(0, 5).map((row) => ({ 昵称: str(row.nickname), 粉丝: num(row.follower_count), 销量: num(row.sold_count), 销售额: num(row.sale_amount), 开始带货: str(row.start_promoting).slice(0, 10), 类型: row.category })),
      带货达人总数: num(productCapture(captures, 'author', product.id).total),
      带货视频前五: asList(productCapture(captures, 'video', product.id).list).slice(0, 5).map((row) => ({ 文案: str(asRow(row.video).video_desc).slice(0, 80), 发布: str(row.create_date), 播放: num(row.play_count), 销量: num(row.sold_count), 是否投流: num(row.is_ad) === 1, 达人: str(asRow(row.author).author_nickname), 达人粉丝: num(asRow(row.author).follower_count) })),
      带货直播前五: asList(productCapture(captures, 'live', product.id).list).slice(0, 5).map((row) => ({ 标题: str(row.title).slice(0, 60), 日期: str(row.create_date), 主播: str(asRow(row.author).nickname), 这款销量: num(row.inc_sold_count), 整场销量: num(row.sold_count), 观看: num(row.total_user), 时长: str(row.live_time) })),
    }
  })
  return briefs.map((brief) => JSON.stringify(brief)).join('\n\n')
}

export const SHOP_REPORT_SYSTEM = `你是做了多年跨境电商的操盘手，给中国卖家拆解一家 TikTok Shop 竞争店铺：它是怎么一步步做起来的，现在靠什么卖，哪里有破绽。
规则：
1. 只用给你的数据写，数据里没有的不要编。某块没数据就写「未取到」，不要硬凑。
2. 每个结论都带具体数字和时间（哪个月、哪一天、多少件、多少钱、占多少）。金额用当地币种，用「万」「亿」缩写。
3. 要写出因果，不要只念数字：哪款货、哪个动作、哪个节点带来了哪一段增长或下滑。
4. 推断要标明「推断」。销量和销售额是 FastMoss 的估算值。
5. 用大白话，短句，不用行业黑话。商品可以用它标题里的英文款名或一个简短的中文叫法。
6. 金额统一写成「数字 + 万或亿 + 货币的中文名」，例如 242.4 亿盾、33.5 万盾（越南盾写「盾」，泰铢写「泰铢」，其余类推）。不要写 VND、₫ 这类代号，不要写一长串不带单位的数字。件数超过一万的也用「万」。
7. 不要出现接口里的字段名和参数名（例如 d_type、sold_count），不要讨论「口径不一致」这类取数细节；两个数对不上时用更可信的那个，在不影响结论时不必提。
8. 写给普通卖家读，要好读：每条要点一句话，不超过 60 个字，最多放 2 个关键数字；次要数字宁可不写。不要把一串百分比堆在一句里。
9. 只输出 JSON，不要解释，不要 Markdown。`

const SECTION_SHAPE = `{"title": "章节名（用给定的）", "lead": "这一章最重要的一句结论", "points": ["要点，每条带数字"], "table": {"head": ["列名"], "rows": [["单元格"]]}}`
const SECTION_RULES = `table 可选，只在需要并排比数字时用，最多 6 列 10 行，单元格都是字符串。某一章完全没有数据就不要输出这一章。`

export type BattleChapterInput = { name: string; region: string; today: string; dataText: string; missing: string[] }
const chapterHead = (input: BattleChapterInput) =>
  `要拆解的店铺：${input.name}（站点 ${input.region}），今天是 ${input.today}。${input.missing.length ? `\n这些板块没有读到：${input.missing.join('、')}。写到相关内容时说明未取到。` : ''}`

/** 第一章：体量与历史走势（它是怎么一步步涨起来的） */
export function buildHistoryPrompt(input: BattleChapterInput) {
  return `${chapterHead(input)}
下面是这家店开店以来的销售数据，由 FastMoss 逐日估算值按月加出来。最后一个月可能没过完，「有数据的天数」不满整月的要说明，不要直接和整月比。

${input.dataText}

请输出 {"sections": [...]}，每个元素的结构：${SECTION_SHAPE}
按这个顺序写四章：
1.「店铺体量与历史走势」：现在的累计体量、每年做了多少、客单价怎么变。table 列出每一年（年份、销售额、销量、客单价、最高月）。
2.「发展阶段」：把整段历史分成 3–6 个阶段。points 每条写一个阶段，格式「阶段名（起止年月）：月销售额从多少到多少，这段时间发生了什么（上了多少视频、多少场直播、哪几天卖得特别多）」。最后一条写它几轮起落的共同形状。
3.「同比变化」：最近几个月和去年同月比是涨是跌，table 列出月份、去年、今年、变化；points 写投入（直播场次、视频数）同期是加了还是减了。不满两年数据就省略这一章。
4.「季节规律」：每年哪几个月是旺季、哪几个月是淡季，各举出具体月份的数字；销售额最高的那些天落在什么节点（双 11、双 12、春节、情人节、妇女节等）。
${SECTION_RULES}`
}

/** 第二章：选品、爆款拆解、定价 */
export function buildProductsPrompt(input: BattleChapterInput & { productText: string }) {
  return `${chapterHead(input)}
下面是这家店的商品数据。参数里的 d_type 是销量统计周期（28、90 是天数，-1 是全部时间），date_type 是上架时间范围（-1 是不限）。

${input.dataText}

【爆款逐个资料】每行一个商品，来自它的商品详情页。soldTotal 是累计销量、sold28 是近 28 天销量；金额都已换算好，照抄即可，不要自己换算，rankAll / rank28 是它在全时段榜和近 28 天榜的名次（0 表示没上榜）。
${input.productText || '（没有读到商品详情页）'}

请输出：
{
  "sections": [${SECTION_SHAPE}],
  "teardowns": [{"productId": "商品ID，原样照抄", "name": "给这款起的简短叫法，例如 SAKURA 四叶草套装", "tag": "一句话定位，例如 靠达人铺量的长销款（20 字以内）", "points": ["款式：…", "价格：…", "打法：…", "现状：…"]}]
}
sections 按这个顺序写五章：
1.「选品方向」：它主要卖什么品类、什么场景、什么人买；哪些品类贡献了大头（带占比）。
2.「爆款公式」：从卖得最好的几款里总结共同点，points 每条一个特征（款式元素、寓意或用途、规格、材质、命名方式等），并点名是哪几款。
3.「新品节奏」：历史上架多少、在售多少、动销多少；新品多久上一次、卡哪些节点上架；一个爆款能卖多久；老款怎么处理。table 列出近 28 天销量前几名（商品、售价、上架时间、销量、销售额）。
4.「定价与价格带」：主力价格带、成交均价、标价和划线价的关系、佣金区间。
5.「从爆款看出的规律」：把 teardowns 里的几款放在一起看，哪几款靠达人、哪几款靠商品卡或自营直播、哪几款靠投流，各自的寿命和体量。
teardowns 给「爆款逐个资料」里的每个商品各写一条：款式（从标题读出来的元素和材质）、价格（标价、划线价、成交均价和它说明了什么）、打法（上架卡的时间点、多少达人多少视频多少直播、成交主要走哪个渠道、投流花了多少）、现状（近 28 天还卖多少、是否下架或清仓）。没有读到商品详情页就输出空数组。
${SECTION_RULES}`
}

/** 第三章：流量、内容、达人、服务 */
export function buildContentPrompt(input: BattleChapterInput & { channelText?: string }) {
  return `${chapterHead(input)}
【成交渠道】下面的件数、金额、占比都已经换算好，写成交渠道时直接照抄这里的写法，不要自己换算：
${input.channelText || '未取到'}

下面是这家店的直播、短视频、达人数据。参数里的 d_type 是统计周期（28、90、180 是天数，-1 是全部时间）；直播列表和视频列表的 date_type 是开播 / 发布时间范围。逐日数据超过 45 天的已按月合并（inc_ 开头的字段是当月合计）。

${input.dataText}

请输出 {"sections": [...]}，每个元素的结构：${SECTION_SHAPE}
按这个顺序写六章：
1.「成交渠道」：商品卡、自营号、达人带货各占多少；视频、直播、商品卡各占多少。把近 28 天和近 90 天放在一起比，说清常态靠什么、大促靠什么。这一章不要 table，页面上已经有程序画的占比表。
2.「直播打法」：一个月播多少场、场均销量和销售额、场均观看；卖得最好的几场是哪天、播了多久、标题主打什么、卖了多少；自营号播还是达人播。
3.「短视频与投流」：一共多少条带货视频、带来多少销售额、播放量；卖得最好的几条是谁发的、多少播放、是不是投流视频。
4.「达人合作」：合作了多少达人、达人贡献多少销量和销售额、主要是多大粉丝量级和什么类型；佣金给多少；头部达人是谁、各卖了多少。
5.「自营账号」：有几个自营号、多少粉丝、发了多少视频播了多少场、贡献了多少销售额。
6.「店铺服务与信任」：评分、好评率、回复率、发货率，以及资料里能看出的店铺类型。
${SECTION_RULES}`
}

const sectionsToText = (sections: BattleReportSection[]) =>
  sections.map((section) => `【${section.title}】${section.lead}\n${section.points.map((point) => `- ${point}`).join('\n')}`).join('\n\n')

/** 最后：把三章合起来写结论、增长路径、弱点 */
export function buildSummaryPrompt(input: { name: string; region: string; today: string; facts?: BattleShopFacts; sections: BattleReportSection[]; teardowns: BattleTeardown[] }) {
  return `店铺：${input.name}（站点 ${input.region}），今天是 ${input.today}。
下面是已经写好的各章拆解，请在这个基础上写总结。只用这里出现过的事实和数字。

【店铺概况】${JSON.stringify(input.facts ?? {})}

${sectionsToText(input.sections)}

【爆款拆解】
${input.teardowns.map((item) => `${item.name}（${item.tag}）：${item.points.join('；')}`).join('\n') || '（无）'}

请输出：
{
  "headline": "一两句话说清这家店靠哪几件事叠加做起来的、现在处在什么状态（100 字以内）",
  "keyPoints": ["6–8 条核心结论，每条以「体量」「高峰」「增长靠什么」「常态靠什么」「达人」「最大的可乘之机」这类小标题开头加冒号，带数字"],
  "loop": [{"title": "这一步的名字（8 字以内）", "detail": "它具体怎么做的，带一个数字（40 字以内）"}],
  "weaknesses": ["它的弱点和可乘之机，4–6 条。每条以一个 10 字以内的小标题加冒号开头，先说它的破绽（带数字），再说对手具体可以怎么利用"],
  "limits": ["这份数据的局限和哪些是推断，2–4 条"],
  "advice": "如果要和它竞争，最该先做的一件事（30 字以内）",
  "opportunities": [{"title": "观察项，4–6 个字，例如 新品集中", "evidence": "数据依据，一句话带一个数字（30 字以内）", "action": "建议动作，一句话（20 字以内）", "priority": "高、中、低、待验证 四选一"}],
  "plan": [{"when": "时间，例如 12月下旬", "what": "要做的事，6 字以内"}],
  "card": {
    "priceBand": "成交均价或主力价格带，例如 29–35 万盾",
    "mainChannel": "最主要的成交渠道和占比，例如 直播 58%",
    "commission": "常见佣金比例，例如 5%",
    "holds": "它占住了什么位置（30 字以内）",
    "gap": "它留下的空位（40 字以内）"
  }
}
loop 写 4–6 步，是这家店能转起来的增长循环，按先后顺序：从选什么货、怎么上新、流量从哪来、怎么承接成交、怎么进入下一轮。
weaknesses 优先从这几处找，有数据支持才写：一个爆款能卖多久、每年固定的淡季是哪几个月、是不是压在一个渠道或一两款货上、投入（直播、视频、投流）加了但销售额没跟上、哪个价格带或品类它没做、离今天最近的下一个销售节点是什么时候（给出月份）。不要写取数口径、数据对不上这类内容，那些放到 limits。
opportunities 写 5–7 行，按优先级从高到低排；数据只能推测的标「待验证」。plan 写 3–5 步，从今天往后排，围绕 advice，赶在下一个销售节点之前。`
}

export const COMPARE_SYSTEM = `你是做了多年跨境电商的操盘手。给你几家竞争店铺各自的拆解结论，请一项一项横向对比，找出它们打法上的区别和市场里没人做透的空位。
只用给你的内容，不要编数字。用大白话，短句。金额写成「数字 + 万或亿 + 货币中文名」。只输出 JSON。`

export const COMPARE_ASPECTS = ['体量与所处阶段', '主卖什么', '爆款怎么打', '价位', '成交主要靠', '达人与佣金', '上新节奏', '最大的破绽']

export function buildComparePrompt(shops: Array<{ name: string; facts?: BattleShopFacts; report: BattleShopReport }>) {
  const blocks = shops.map((shop, index) => `【店铺 ${index + 1}：${shop.name}】
一句话：${shop.report.headline}
核心结论：${shop.report.keyPoints.join('；')}
它是怎么做起来的：${(shop.report.loop || []).map((step) => `${step.title}（${step.detail}）`).join(' → ') || '未取到'}
各章结论：${shop.report.sections.filter((section) => section.lead).map((section) => `${section.title}：${section.lead}`).join('；')}
爆款：${(shop.report.teardowns || []).map((item) => `${item.name}（${item.tag}）`).join('、') || '未取到'}
价位：${shop.report.card.priceBand}；主渠道：${shop.report.card.mainChannel}；佣金：${shop.report.card.commission}
占住的位置：${shop.report.card.holds}
留下的空位：${shop.report.card.gap}
弱点：${shop.report.weaknesses.join('；')}`)
  return `${blocks.join('\n\n')}

请输出：
{
  "summary": "一句话说清这几家店的格局：谁大谁小、各自靠什么（80 字以内）",
  "matrix": {"head": ["对比的方面", ${shops.map((shop) => JSON.stringify(shop.name)).join(', ')}], "rows": [["体量与所处阶段", "这家店的情况，带数字，40 字以内", "…"]]},
  "insights": ["这几家店的关键区别，5–7 条。每条以一个 10 字以内的小标题加冒号开头，点名是哪家、带数字，说清这个区别意味着什么"],
  "openSlots": ["市场里没人做透的空位，3–5 条。每条以一个 10 字以内的小标题加冒号开头，说清是哪个价位、哪种货、哪个渠道或哪个时间段，为什么是空位"]
}
matrix 的 rows 按这个顺序每个方面写一行：${COMPARE_ASPECTS.join('、')}。每个单元格只写这家店自己的情况，没有数据写「未取到」。`
}

const textList = (value: unknown, max: number, each = 240) =>
  (Array.isArray(value) ? value : []).map((item) => str(item).trim().slice(0, each)).filter(Boolean).slice(0, max)

function normalizeTable(value: unknown): BattleReportTable | undefined {
  const table = value as { head?: unknown; rows?: unknown } | undefined
  if (!table || !Array.isArray(table.head) || !Array.isArray(table.rows)) return undefined
  const head = table.head.map((cell) => str(cell).slice(0, 40)).slice(0, 6)
  if (head.length < 2) return undefined
  const rows = table.rows
    .filter((row): row is unknown[] => Array.isArray(row))
    .slice(0, 12)
    .map((row) => head.map((_cell, index) => str(row[index]).slice(0, 120)))
  return rows.length ? { head, rows } : undefined
}

const GROUPS: BattleSectionGroup[] = ['history', 'products', 'content']

function normalizeSections(value: unknown, group?: BattleSectionGroup): BattleReportSection[] {
  return (Array.isArray(value) ? value : []).flatMap((item) => {
    const section = asRow(item)
    const title = str(section.title).trim().slice(0, 40)
    if (!title) return []
    const own = GROUPS.find((name) => name === section.group)
    return [{ title, lead: str(section.lead).trim().slice(0, 400), points: textList(section.points, 12, 480), table: normalizeTable(section.table), group: group ?? own }]
  }).slice(0, 20)
}

function normalizeTeardowns(value: unknown): BattleTeardown[] {
  return (Array.isArray(value) ? value : []).flatMap((item) => {
    const row = asRow(item)
    const productId = str(row.productId).replace(/\D/g, '')
    const points = textList(row.points, 8, 480)
    if (!productId || !points.length) return []
    return [{ productId, name: str(row.name).trim().slice(0, 60), tag: str(row.tag).trim().slice(0, 60), points }]
  }).slice(0, 12)
}

/** 一章的 AI 输出 */
export function normalizeChapter(raw: unknown, group: BattleSectionGroup): { sections: BattleReportSection[]; teardowns: BattleTeardown[] } {
  const record = asRow(raw)
  return { sections: normalizeSections(record.sections, group), teardowns: normalizeTeardowns(record.teardowns) }
}

/** 总结那一步的 AI 输出，和前面几章拼成完整报告 */
export function normalizeShopReport(raw: unknown, chapters: { sections: BattleReportSection[]; teardowns: BattleTeardown[] } = { sections: [], teardowns: [] }): BattleShopReport {
  const record = asRow(raw)
  const card = asRow(record.card)
  const sections = chapters.sections.length ? chapters.sections : normalizeSections(record.sections)
  const report: BattleShopReport = {
    headline: str(record.headline).trim().slice(0, 300),
    keyPoints: textList(record.keyPoints, 10, 400),
    loop: (Array.isArray(record.loop) ? record.loop : []).flatMap((item) => {
      const step = asRow(item)
      const title = str(step.title).trim().slice(0, 24)
      return title ? [{ title, detail: str(step.detail).trim().slice(0, 120) }] : []
    }).slice(0, 6),
    sections,
    teardowns: chapters.teardowns.length ? chapters.teardowns : normalizeTeardowns(record.teardowns),
    weaknesses: textList(record.weaknesses, 8, 480),
    limits: textList(record.limits, 6, 400),
    card: {
      priceBand: str(card.priceBand).trim().slice(0, 60) || '未取到',
      mainChannel: str(card.mainChannel).trim().slice(0, 60) || '未取到',
      commission: str(card.commission).trim().slice(0, 40) || '未取到',
      holds: str(card.holds).trim().slice(0, 120),
      gap: str(card.gap).trim().slice(0, 160),
    },
    advice: str(record.advice).trim().slice(0, 120),
    opportunities: (Array.isArray(record.opportunities) ? record.opportunities : []).flatMap((item) => {
      const row = asRow(item)
      const title = str(row.title).trim().slice(0, 16)
      const level = str(row.priority).trim()
      const priority = (['高', '中', '低', '待验证'] as const).find((value) => level.startsWith(value)) ?? '中'
      return title ? [{ title, evidence: str(row.evidence).trim().slice(0, 120), action: str(row.action).trim().slice(0, 80), priority }] : []
    }).slice(0, 8),
    plan: (Array.isArray(record.plan) ? record.plan : []).flatMap((item) => {
      const row = asRow(item)
      const when = str(row.when).trim().slice(0, 16)
      return when ? [{ when, what: str(row.what).trim().slice(0, 24) }] : []
    }).slice(0, 6),
  }
  // 只看总结自己写出来的东西：前面几章一定有内容，不能拿它们来判断总结写没写好
  if (!report.headline && !report.keyPoints.length) throw new Error('AI 没有写出总结，请点「继续」重试')
  return report
}

export function normalizeCompare(raw: unknown): BattleCompare {
  const record = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const compare = { summary: str(record.summary).trim().slice(0, 300), matrix: normalizeTable(record.matrix), insights: textList(record.insights, 8, 400), openSlots: textList(record.openSlots, 6, 400) }
  if (!compare.summary && !compare.matrix && !compare.insights.length) throw new Error('AI 没有写出对比')
  return compare
}

/** 越南盾按中文习惯写「盾」，和报告正文一致 */
const CURRENCY_SYMBOL: Record<string, string> = { VND: '盾', THB: '฿', MYR: 'RM', PHP: '₱', IDR: 'Rp', SGD: 'S$', USD: '$', GBP: '£' }

/** 大数字按中文习惯缩写：1.2 万、3.4 亿 */
export function formatBig(value: number, currency = ''): string {
  const symbol = currency ? CURRENCY_SYMBOL[currency] || currency : ''
  if (!Number.isFinite(value) || value <= 0) return '—'
  const abs = value >= 1e8 ? `${(value / 1e8).toFixed(2)} 亿` : value >= 1e4 ? `${(value / 1e4).toFixed(2)} 万` : String(Math.round(value))
  return symbol ? `${abs}${symbol}` : abs
}

export const isRunActive = (run: Pick<BattleRun, 'status'>) => run.status === 'running' || run.status === 'comparing'

export function runProgress(run: BattleRun): { done: number; total: number } {
  return { done: run.shops.filter((shop) => shop.status === 'done').length, total: run.shops.length }
}
