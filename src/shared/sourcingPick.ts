/**
 * 按爆款挑货源：给爆款样图 + 描述（爆款画像），到货源（飞书多维表格 / Excel / 1688）里
 * 找像它、又便宜的款，打分后录入系统。这里放三端共用的类型和不依赖运行环境的规则。
 */

/** 画像里的一组标签，比如「元素」「颜色」 */
export type SourcingTagGroupKey = 'elements' | 'colors' | 'craft' | 'style' | 'avoid'

export const SOURCING_TAG_GROUPS: Array<{ key: SourcingTagGroupKey; label: string }> = [
  { key: 'elements', label: '元素' },
  { key: 'colors', label: '颜色' },
  { key: 'craft', label: '工艺' },
  { key: 'style', label: '风格' },
  { key: 'avoid', label: '不要' },
]

export type SourcingTag = { label: string; on: boolean }

export type SourcingTags = Record<SourcingTagGroupKey, SourcingTag[]>

export type SourcingProfile = {
  id: string
  name: string
  /** 爆款样图（本机路径），最多 20 张 */
  sampleImages: string[]
  description: string
  tags: SourcingTags
  /** 单价上限（元），不填表示不限 */
  maxPrice?: number
  /** 厂家名称包含这些字的直接淘汰 */
  excludeFactories: string[]
  /** 每款采购数量，回写和导出时用 */
  quantity: number
  createdAt: number
  updatedAt: number
}

export type SourcingSourceKind = 'feishu' | 'excel' | '1688shop' | '1688search' | 'taobao' | 'aliexpress'

export const SOURCING_SOURCE_KINDS: Array<{ kind: SourcingSourceKind; label: string; hint: string; ready: boolean }> = [
  { kind: 'feishu', label: '飞书表格', hint: '多维表格链接', ready: true },
  { kind: 'excel', label: 'Excel', hint: '带图表格', ready: true },
  { kind: '1688shop', label: '1688 店铺', hint: '店铺链接，按销量读', ready: true },
  { kind: '1688search', label: '1688 搜索', hint: '关键词 / 以图搜同款', ready: true },
  { kind: 'taobao', label: '淘宝搜索', hint: '关键词，按销量读', ready: true },
  { kind: 'aliexpress', label: 'AliExpress', hint: '关键词，按销量读（美元价）', ready: true },
]

/** 接口货源每页读多少款、走哪个接口（单价以云端价格表为准） */
export const API_SOURCE_PAGE: Partial<Record<SourcingSourceKind, { size: number; path: string; name: string }>> = {
  '1688shop': { size: 20, path: '/api/1688/get-shop-item-list-by-url/v1', name: '1688' },
  '1688search': { size: 20, path: '/api/1688/search-item-list/v2', name: '1688' },
  taobao: { size: 20, path: '/api/taobao/search-item-list/v1', name: '淘宝' },
  aliexpress: { size: 20, path: '/api/aliexpress/search-products/v1', name: 'AliExpress' },
}

/** 货源表格里哪一列是什么；空字符串表示没有这一列 */
export type SourcingFieldMap = {
  title: string
  price: string
  factory: string
  image: string
  link: string
  /** 回写用：数量列、是否购买列 */
  quantity: string
  purchase: string
}

export type SourcingSourceColumn = { name: string; type: 'text' | 'number' | 'image' | 'link' | 'select' | 'other' }

export type SourcingSourcePreview = {
  kind: SourcingSourceKind
  label: string
  total: number
  withImage: number
  factories: number
  columns: SourcingSourceColumn[]
  fields: SourcingFieldMap
  /** 回写用：「是否购买」列的选项 */
  purchaseOptions: string[]
  /** 1688 这类接口货源：平台上一共多少款、还有没有下一页、读预览花了多少 */
  api?: { remoteTotal?: number; hasMore: boolean; pageSize: number; pageFen: number; pagePoints: number; spent: SourcingDataCost }
}

/** 电商数据接口花费：fen = 成本（分），points = 扣的点数，cached = 命中缓存（免费）的次数 */
export type SourcingDataCost = { fen: number; points: number; calls: number; cached: number }
export const emptyDataCost = (): SourcingDataCost => ({ fen: 0, points: 0, calls: 0, cached: 0 })
export const addDataCost = (a: SourcingDataCost, b: SourcingDataCost): SourcingDataCost => ({
  fen: Math.round((a.fen + b.fen) * 100) / 100,
  points: a.points + b.points,
  calls: a.calls + b.calls,
  cached: a.cached + b.cached,
})
export const isApiSource = (kind: SourcingSourceKind) => Boolean(API_SOURCE_PAGE[kind])

/** 爆款参考：从销量高的平台抓爆款当样图 */
export type SourcingTrendPlatform = 'tiktok-shop' | 'taobao' | 'xiaohongshu-ec' | 'douyin-ec' | 'aliexpress' | 'amazon'
export type SourcingTrendRegion = { code: string; label: string }
export type SourcingTrendPlatformInfo = {
  key: SourcingTrendPlatform
  label: string
  hint: string
  /** 每页大约花多少（分），实际以后台单价为准 */
  pageFen: number
  /** 有站点可选的平台：第一个是默认 */
  regions?: SourcingTrendRegion[]
}
const TIKTOK_REGION_LIST: SourcingTrendRegion[] = [
  { code: 'VN', label: '越南' }, { code: 'TH', label: '泰国' }, { code: 'MY', label: '马来西亚' }, { code: 'PH', label: '菲律宾' },
  { code: 'ID', label: '印尼' }, { code: 'SG', label: '新加坡' }, { code: 'US', label: '美国' }, { code: 'GB', label: '英国' }, { code: 'FR', label: '法国' },
]
const AMAZON_REGION_LIST: SourcingTrendRegion[] = [
  { code: 'US', label: '美国' }, { code: 'CA', label: '加拿大' }, { code: 'AU', label: '澳大利亚' }, { code: 'SG', label: '新加坡' },
  { code: 'DE', label: '德国' }, { code: 'FR', label: '法国' }, { code: 'IT', label: '意大利' }, { code: 'NL', label: '荷兰' },
  { code: 'MX', label: '墨西哥' }, { code: 'BR', label: '巴西' }, { code: 'IN', label: '印度' },
]
/**
 * 2026-12-09 实测：TikTok Shop / 淘宝 / 小红书电商 / AliExpress / 亚马逊都能用；
 * 抖音电商一直 301 采集失败，Shopee（台湾/印尼/泰国）也一直失败，暂不放进来。
 */
export const SOURCING_TREND_PLATFORMS: SourcingTrendPlatformInfo[] = [
  { key: 'tiktok-shop', label: 'TikTok Shop', hint: '东南亚、欧美各站，按已售', pageFen: 10, regions: TIKTOK_REGION_LIST },
  { key: 'taobao', label: '淘宝天猫', hint: '国内，按付款人数', pageFen: 20 },
  { key: 'xiaohongshu-ec', label: '小红书', hint: '国内，按已售', pageFen: 20 },
  { key: 'douyin-ec', label: '抖音电商', hint: '国内，按月销', pageFen: 25 },
  { key: 'aliexpress', label: 'AliExpress', hint: '全球跨境，按已售', pageFen: 20 },
  { key: 'amazon', label: '亚马逊', hint: '欧美各站，按月销', pageFen: 10, regions: AMAZON_REGION_LIST },
]
export const trendPlatformInfo = (key: SourcingTrendPlatform) => SOURCING_TREND_PLATFORMS.find((item) => item.key === key) || SOURCING_TREND_PLATFORMS[0]

/** 把“1000+”“30K+ bought”“2.5万”“100k+ sold”这类销量文字转成数字（取下限） */
export function parseSalesText(text: unknown): number | undefined {
  const raw = String(text ?? '').replace(/,/g, '').trim()
  const match = raw.match(/(\d+(?:\.\d+)?)\s*([kKwW万千]?)/)
  if (!match) return undefined
  const unit = match[2].toLowerCase()
  const factor = unit === 'k' || unit === '千' ? 1000 : unit === 'w' || unit === '万' ? 10000 : 1
  return Math.round(Number(match[1]) * factor)
}
/**
 * 把电商平台返回的图片地址整理成软件能下载的 https 地址。
 * 实测（2026-12-12 淘宝搜索）：图片是 //g.search1.alicdn.com/img/bao/uploaded/i4/i3/…，
 * 这个域名的 https 证书对不上，下载必失败；同一张图在 img.alicdn.com/bao/uploaded/ 下能正常打开。
 */
export function downloadableImageUrl(url: unknown): string {
  let value = String(url ?? '').trim()
  if (!value) return ''
  if (value.startsWith('//')) value = `https:${value}`
  value = value.replace(/^http:\/\//i, 'https://')
  return value.replace(/^https:\/\/g\.search\d*\.alicdn\.com\/img\/bao\/uploaded\//i, 'https://img.alicdn.com/bao/uploaded/')
}
export type SourcingTrendItem = {
  id: string
  platform: SourcingTrendPlatform
  title: string
  priceText: string
  imageUrl: string
  /** 备选图片地址：imageUrl 打不开时界面依次换着试（淘宝返回的图片字段格式不固定） */
  imageFallbacks?: string[]
  sales?: number
  salesLabel: string
  shop: string
  url?: string
}

export type SourcingSource = {
  kind: SourcingSourceKind
  /** 飞书链接 / Excel 路径 / 1688 店铺或关键词 */
  input: string
  label: string
  fields: SourcingFieldMap
  /** 1688：读多少款；搜索用关键词还是以图搜（以图搜时 input 是图片路径） */
  options?: { limit?: number; mode?: 'keyword' | 'image' }
}

export type SourcingRunStatus = 'reading' | 'filtering' | 'scoring' | 'done' | 'failed' | 'cancelled' | 'interrupted'

export type SourcingRun = {
  id: string
  name: string
  profileId: string
  /** 开始时的画像快照：之后改画像不影响这次结果 */
  profile: SourcingProfile
  source: SourcingSource
  status: SourcingRunStatus
  stageText: string
  total: number
  /** 硬条件、同图去重后要 AI 评分的数量 */
  toScore: number
  scored: number
  rejected: number
  groups: number
  picked: number
  /** 实际调用 AI 的次数 */
  aiCalls: number
  /** 读 1688 等平台数据的花费 */
  dataCost?: SourcingDataCost
  model?: string
  error?: string
  createdAt: number
  finishedAt?: number
}

export type SourcingRejectReason = 'price' | 'factory' | 'duplicate' | 'noimage' | 'avoid'

export const SOURCING_REJECT_LABEL: Record<SourcingRejectReason, string> = {
  price: '超价淘汰',
  factory: '排除厂家',
  duplicate: '同款合并',
  noimage: '没有图片',
  avoid: '命中不要的特征',
}

/** heat：市场热度，只在货源带销量（1688）时才有 */
export type SourcingScores = { element: number; finesse: number; price: number; unique: number; heat?: number }

export const SOURCING_SCORE_MAX: Required<SourcingScores> = { element: 40, finesse: 25, price: 20, unique: 15, heat: 10 }

export type SourcingItem = {
  id: string
  /** 货源里的行标识：飞书 record_id / Excel 行号 */
  rowKey: string
  title: string
  price?: number
  priceText: string
  factory: string
  url?: string
  imageUrl?: string
  imagePath?: string
  /** 图片的差值哈希（16 位十六进制），用来找同图 */
  hash?: string
  /** 同款组：组长是最便宜的那条，其余标为 duplicate */
  groupId?: string
  groupSize?: number
  rejected?: SourcingRejectReason
  scores?: SourcingScores
  score?: number
  tags: string[]
  category: string
  reason: string
  picked: boolean
  /** 平台销量（1688 为成交量） */
  sales?: number
  /** 最爆排名，1 起 */
  rank?: number
  /** 读取时货源里「是否购买」「数量」的值，回写时判断要不要取消 */
  purchaseValue?: string
  quantityValue?: string
}

export type SourcingRunDetail = { run: SourcingRun; items: SourcingItem[] }

export type SourcingSettings = { feishuAppId: string; feishuAppSecretSet: boolean }

export type SourcingWriteBackInput = { runId: string; purchaseValue: string; clearOthers: boolean }

export type SourcingWriteBackResult = { updated: number; cleared: number }

export function emptySourcingTags(): SourcingTags {
  return { elements: [], colors: [], craft: [], style: [], avoid: [] }
}

export function onTags(tags: SourcingTags, key: SourcingTagGroupKey) {
  return (tags[key] || []).filter((tag) => tag.on).map((tag) => tag.label)
}

// ===== 价格、厂家 =====

/** 「¥4.50」「4.5元」「3.8-4.2」→ 取第一个数 */
export function parsePrice(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : undefined
  const match = /(\d+(?:\.\d+)?)/.exec(String(value ?? '').replace(/,/g, ''))
  const n = match ? Number(match[1]) : NaN
  return Number.isFinite(n) && n > 0 ? n : undefined
}

export function factoryExcluded(factory: string, excludes: string[]) {
  const name = factory.replace(/\s+/g, '')
  return excludes.some((item) => {
    const key = item.replace(/\s+/g, '')
    return key.length > 0 && name.includes(key)
  })
}

// ===== 同图去重 =====

/**
 * 9×8 灰度像素（行优先）→ 64 位差值哈希。
 * 左右差不到 3 个灰度当作一样亮，免得白底、纯色区被压缩噪点翻来翻去。
 */
export function differenceHash(gray: ArrayLike<number>): string {
  let bits = ''
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) bits += gray[y * 9 + x] - gray[y * 9 + x + 1] > 2 ? '1' : '0'
  }
  let hex = ''
  for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16)
  return hex
}

export function hammingDistance(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return 64
  let distance = 0
  for (let i = 0; i < a.length; i += 1) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16)
    while (x) {
      distance += x & 1
      x >>= 1
    }
  }
  return distance
}

/** 两张图差几位以内算同一张图（不同厂家/不同价格挂的同款） */
export const SAME_IMAGE_DISTANCE = 5
/** 差几位以内算「很像」，评分时扣不重复分 */
export const SIMILAR_IMAGE_DISTANCE = 12

/**
 * 同图合并：每组留最便宜的作组长，其余标成 duplicate。
 * 只处理还没被淘汰、有哈希的条目；返回组数。
 */
export function groupDuplicates(items: SourcingItem[]): number {
  const live = items.filter((item) => !item.rejected && item.hash)
  live.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity))
  const leads: SourcingItem[] = []
  let groups = 0
  for (const item of live) {
    const lead = leads.find((other) => hammingDistance(other.hash!, item.hash!) <= SAME_IMAGE_DISTANCE)
    if (!lead) {
      leads.push(item)
      item.groupId = undefined
      item.groupSize = 1
      continue
    }
    if (!lead.groupId) {
      lead.groupId = lead.id
      groups += 1
    }
    lead.groupSize = (lead.groupSize || 1) + 1
    item.groupId = lead.groupId
    item.groupSize = undefined
    item.rejected = 'duplicate'
  }
  return groups
}

// ===== 评分 =====

/** 价格分 0–20：价格上限内越便宜越高，最低给 6 分；没有价格给 10 分 */
export function priceScore(price: number | undefined, minPrice: number, maxPrice: number) {
  if (price === undefined) return 10
  if (!(maxPrice > minPrice)) return 20
  const ratio = Math.min(1, Math.max(0, (maxPrice - price) / (maxPrice - minPrice)))
  return Math.round(6 + 14 * ratio)
}

const clamp = (value: unknown, max: number) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.round(Math.min(max, Math.max(0, n))) : 0
}

export type AiItemScore = { element: number; finesse: number; tags: string[]; category: string; reason: string }

/** 模型返回的一条评分，夹到合法范围 */
export function normalizeAiScore(raw: unknown): AiItemScore {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    element: clamp(value.element, SOURCING_SCORE_MAX.element),
    finesse: clamp(value.finesse, SOURCING_SCORE_MAX.finesse),
    tags: Array.isArray(value.tags) ? value.tags.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 6) : [],
    category: String(value.category || '').trim().slice(0, 12) || '其他',
    reason: String(value.reason || '').trim().slice(0, 60),
  }
}

/**
 * 算价格分、不重复分和总分：按前三项排好后，比自己分高、又很像（图片接近，或分类和标签都一样）的款
 * 每有一个扣 6 分不重复分。
 */
export function finalizeScores(items: SourcingItem[], maxPrice?: number) {
  const scored = items.filter((item) => !item.rejected && item.scores)
  const prices = scored.map((item) => item.price).filter((value): value is number => value !== undefined)
  const min = prices.length ? Math.min(...prices) : 0
  const max = maxPrice ?? (prices.length ? Math.max(...prices) : 0)
  for (const item of scored) item.scores!.price = priceScore(item.price, min, max)
  const base = (item: SourcingItem) => item.scores!.element + item.scores!.finesse + item.scores!.price
  scored.sort((a, b) => base(b) - base(a))
  const signature = (item: SourcingItem) => `${item.category}|${[...item.tags].sort().join(',')}`
  scored.forEach((item, index) => {
    let similar = 0
    for (let j = 0; j < index; j += 1) {
      const other = scored[j]
      const near = item.hash && other.hash ? hammingDistance(item.hash, other.hash) <= SIMILAR_IMAGE_DISTANCE : false
      if (near || (item.tags.length > 0 && signature(item) === signature(other))) similar += 1
    }
    item.scores!.unique = Math.max(0, SOURCING_SCORE_MAX.unique - 6 * similar)
    item.score = base(item) + item.scores!.unique
  })
  applyHeat(scored)
}

/**
 * 市场热度 0–10：货源自带销量（1688 成交量）时，按本次候选里的销量排名折算——
 * 卖得最好的 10 分，没卖过的 0 分。加上热度后总分按 110 折回 100 分制。
 * 一半以上候选没有销量（飞书、Excel 货源）就不算热度，总分不变。
 */
export function applyHeat(scored: SourcingItem[]) {
  const withSales = scored.filter((item) => item.sales !== undefined)
  if (!scored.length || withSales.length * 2 < scored.length) {
    for (const item of scored) delete item.scores!.heat
    return
  }
  const levels = [...new Set(withSales.map((item) => Math.log10(1 + (item.sales || 0))))].sort((a, b) => a - b)
  const top = SOURCING_SCORE_MAX.heat
  const full = 100 + top
  for (const item of scored) {
    let heat = 0
    if (item.sales) {
      const level = Math.log10(1 + item.sales)
      const rank = levels.indexOf(level)
      heat = levels.length > 1 ? Math.round((top * rank) / (levels.length - 1)) : top
    }
    item.scores!.heat = heat
    item.score = Math.round(((item.score ?? 0) + heat) * 100 / full)
  }
}

/** 按评分排序（已淘汰的排最后） */
export function sortByScore(items: SourcingItem[]) {
  return [...items].sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || (a.price ?? Infinity) - (b.price ?? Infinity))
}

/** 按评分取前 n 款入选（其余取消入选） */
export function pickTop(items: SourcingItem[], n: number) {
  const ranked = sortByScore(items.filter((item) => !item.rejected && item.score !== undefined))
  const keep = new Set(ranked.slice(0, Math.max(0, n)).map((item) => item.id))
  for (const item of items) item.picked = keep.has(item.id)
}

/** 在已入选的款里标出最爆前 k 名 */
export function markTop(items: SourcingItem[], k: number) {
  for (const item of items) item.rank = undefined
  sortByScore(items.filter((item) => item.picked)).slice(0, Math.max(0, k)).forEach((item, index) => { item.rank = index + 1 })
}

// ===== 表格列自动识别 =====

const FIELD_PATTERNS: Record<keyof SourcingFieldMap, RegExp> = {
  title: /^(商品名称|商品标题|名称|标题|品名|产品名称|款式名称|货品名称)$|名称|标题/,
  price: /^(单价|价格|拿货价|批发价|成本|成本价|进货价|采购价)$|单价|价格|价/,
  factory: /^(厂家|工厂|供应商|店铺|档口|商家|厂商)$|厂|供应商|店铺|档口/,
  image: /^(图片|主图|商品图|款式图|图)$|图片|主图/,
  link: /^(链接|商品链接|网址|url|地址)$|链接|url/i,
  quantity: /^(数量|采购数量|下单数量|件数)$|数量/,
  purchase: /^(是否购买|是否采购|是否下单|购买|采购)$|是否购买|是否采购|是否下单/,
}

/** 按列名猜每个字段对应哪一列；图片、链接优先按列类型认 */
export function detectFieldMap(columns: SourcingSourceColumn[]): SourcingFieldMap {
  const used = new Set<string>()
  const pick = (key: keyof SourcingFieldMap, prefer?: SourcingSourceColumn['type']) => {
    const exact = columns.find((column) => !used.has(column.name) && FIELD_PATTERNS[key].test(column.name) && (!prefer || column.type === prefer))
    const byName = exact || columns.find((column) => !used.has(column.name) && FIELD_PATTERNS[key].test(column.name))
    const byType = !byName && prefer ? columns.find((column) => !used.has(column.name) && column.type === prefer) : undefined
    const hit = byName || byType
    if (hit) used.add(hit.name)
    return hit?.name || ''
  }
  // 先认最确定的：是否购买 / 数量 / 图片 / 链接，避免「价格」「名称」把它们抢走
  const purchase = pick('purchase')
  const quantity = pick('quantity')
  const image = pick('image', 'image')
  const link = pick('link', 'link')
  const price = pick('price')
  const factory = pick('factory')
  const title = pick('title')
  return { title, price, factory, image, link, quantity, purchase }
}

// ===== 飞书链接 =====

export type FeishuTableRef = { kind: 'base' | 'wiki'; token: string; tableId?: string; viewId?: string }

/** https://xxx.feishu.cn/base/<app_token>?table=tbl..&view=vew.. 或 /wiki/<token>?table=.. */
export function parseFeishuTableUrl(input: string): FeishuTableRef | null {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  if (!/(feishu\.cn|larksuite\.com|feishu\.net)$/i.test(url.hostname)) return null
  const match = /\/(base|wiki)\/([A-Za-z0-9]+)/.exec(url.pathname)
  if (!match) return null
  return {
    kind: match[1] as 'base' | 'wiki',
    token: match[2],
    tableId: url.searchParams.get('table') || undefined,
    viewId: url.searchParams.get('view') || undefined,
  }
}

/** 一次 AI 评分请求放几张候选图 */
export const SOURCING_SCORE_BATCH = 8

export function estimateAiCalls(toScore: number) {
  return Math.ceil(Math.max(0, toScore) / SOURCING_SCORE_BATCH)
}
