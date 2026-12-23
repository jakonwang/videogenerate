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

export type SourcingSourceKind = 'feishu' | 'excel' | '1688shop' | '1688search' | 'douyinshop' | 'feigua' | 'chanmama' | 'taobaoshop' | 'taobao' | 'aliexpress'

export const SOURCING_SOURCE_KINDS: Array<{ kind: SourcingSourceKind; label: string; hint: string; ready: boolean }> = [
  { kind: 'feishu', label: '飞书表格', hint: '多维表格链接', ready: true },
  { kind: 'excel', label: 'Excel', hint: '带图表格', ready: true },
  { kind: '1688shop', label: '1688 店铺', hint: '店铺链接，可填多家', ready: true },
  { kind: '1688search', label: '1688 搜索', hint: '关键词 / 以图搜同款', ready: true },
  { kind: 'douyinshop', label: '抖音店铺', hint: '店铺链接，可填多家', ready: true },
  { kind: 'feigua', label: '飞瓜搜索', hint: '关键词，搜全抖音按销量读', ready: true },
  { kind: 'chanmama', label: '蝉妈妈搜索', hint: '关键词，搜全抖音按销量读', ready: true },
  { kind: 'taobaoshop', label: '淘宝店铺', hint: '店铺 / 商品链接，可填多家', ready: true },
  { kind: 'taobao', label: '淘宝搜索', hint: '关键词，按销量读', ready: true },
  { kind: 'aliexpress', label: 'AliExpress', hint: '关键词，按销量读（美元价）', ready: true },
]

/** 接口货源每页读多少款、走哪个接口（单价以云端价格表为准） */
export const API_SOURCE_PAGE: Partial<Record<SourcingSourceKind, { size: number; path: string; name: string }>> = {
  '1688shop': { size: 20, path: '/api/1688/get-shop-item-list-by-url/v1', name: '1688' },
  '1688search': { size: 20, path: '/api/1688/search-item-list/v2', name: '1688' },
  // 实测（2026-12-14）：抖音店铺一页 10 款，淘宝店铺 v3 一页 40 款
  douyinshop: { size: 10, path: '/api/douyin-ec/get-shop-item-list/v1', name: '抖音' },
  taobaoshop: { size: 40, path: '/api/taobao/get-shop-item-list/v3', name: '淘宝' },
  // 飞瓜不走数据网关：读用户自己登录的飞瓜页面，不扣点；页面每页设成 50 款
  feigua: { size: 50, path: 'feigua', name: '飞瓜' },
  // 蝉妈妈同理，页面固定每页 50 款
  chanmama: { size: 50, path: 'chanmama', name: '蝉妈妈' },
  taobao: { size: 20, path: '/api/taobao/search-item-list/v1', name: '淘宝' },
  aliexpress: { size: 20, path: '/api/aliexpress/search-products/v1', name: 'AliExpress' },
}

/** 一次最多填几家店铺 / 几个关键词（每一项都要单独调接口） */
export const MAX_SOURCE_ENTRIES = 10

/** 店铺类货源：一行一个链接 */
export const isShopSource = (kind: SourcingSourceKind) => kind === '1688shop' || kind === 'douyinshop' || kind === 'taobaoshop'

/**
 * 接口货源的输入拆成多项：一行一个店铺链接 / 关键词。
 * 以图搜时输入是一张图片路径，不拆。空行、重复的去掉，最多 MAX_SOURCE_ENTRIES 项。
 */
export function splitSourceEntries(kind: SourcingSourceKind, input: string, mode?: 'keyword' | 'image'): string[] {
  const value = String(input ?? '').trim()
  if (!value) return []
  if (mode === 'image' || kind === 'feishu' || kind === 'excel') return [value]
  let lines = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (isShopSource(kind)) {
    // 店铺分享常是好几行文字：有链接时只留带链接（或纯数字 ID）的行；一个链接都没有（比如抖音口令）就整段当一项
    const withLink = lines.filter((line) => /https?:\/\//i.test(line) || /^\d{5,}$/.test(line))
    lines = withLink.length ? withLink : [lines.join(' ')]
  }
  const out: string[] = []
  for (const item of lines) if (!out.includes(item)) out.push(item)
  return out.slice(0, MAX_SOURCE_ENTRIES)
}

/** 从一段分享文字里取出第一个链接（抖音 / 淘宝分享出来常带一大段文字） */
export function firstUrl(text: string): string {
  const match = /https?:\/\/[^\s"'<>，。、；！）)】]+/i.exec(String(text ?? ''))
  return match ? match[0] : ''
}

const queryParam = (url: string, names: string[]) => {
  for (const name of names) {
    const match = new RegExp(`[?&#]${name}=(\\d+)`, 'i').exec(url)
    if (match) return match[1]
  }
  return ''
}

/**
 * 抖音店铺链接：
 * - https://haohuo.jinritemai.com/views/shop/index?id=XXXX（或 shop_id= / shopId=）→ 直接拿店铺 ID
 * - https://v.douyin.com/xxxx/ 短链接 → 要先跟一次跳转
 * - 商品链接 …/product/item2?id=XXXX → 要查商品详情才知道是哪家店
 */
export type DouyinShopRef = { shopId?: string; shortUrl?: string; productId?: string }
export function parseDouyinShopInput(input: string): DouyinShopRef {
  const raw = String(input ?? '').trim()
  if (/^\d{5,}$/.test(raw)) return { shopId: raw }
  const url = firstUrl(raw)
  if (!url) return {}
  const shopId = queryParam(url, ['shop_id', 'shopId', 'shopid'])
  if (shopId) return { shopId }
  if (/\/shop\//i.test(url)) {
    const id = queryParam(url, ['id'])
    if (id) return { shopId: id }
  }
  const productId = queryParam(url, ['product_id', 'productId', 'goods_id']) || (/item|product|goods/i.test(url) ? queryParam(url, ['id']) : '')
  if (productId) return { productId }
  if (/^https?:\/\/(v\.douyin\.com|[a-z0-9.-]*\.?douyin\.com|[a-z0-9.-]*jinritemai\.com|[a-z0-9.-]*\.iesdouyin\.com)\//i.test(url)) return { shortUrl: url }
  return {}
}

/**
 * 淘宝 / 天猫店铺：接口要卖家 ID（userId / sellerId，同一个值）。
 * - 链接里带 user_number_id= / userId= / sellerId= / seller_id= 的直接用
 * - 商品链接 item.taobao.com / detail.tmall.com …?id=XXXX → 查商品详情拿卖家 ID
 * - 手机分享的 m.tb.cn / e.tb.cn 短链接 → 先打开看跳到哪
 * - shopXXXX.taobao.com、xxx.tmall.com 这种店铺首页链接里没有卖家 ID，只能让用户换个商品链接
 */
export type TaobaoShopRef = { sellerId?: string; shopId?: string; itemId?: string; shortUrl?: string; shopOnly?: boolean }
export function parseTaobaoShopInput(input: string): TaobaoShopRef {
  const raw = String(input ?? '').trim()
  const url = firstUrl(raw)
  if (!url) return {}
  const sellerId = queryParam(url, ['user_number_id', 'userId', 'user_id', 'sellerId', 'seller_id', 'sellerid'])
  const shopId = queryParam(url, ['shop_id', 'shopId', 'shopid']) || (/\/\/shop(\d{5,})\.(?:m\.)?taobao\.com/i.exec(url)?.[1] ?? '')
  if (sellerId) return shopId ? { sellerId, shopId } : { sellerId }
  if (/(item\.taobao\.com|detail\.tmall\.com|detail\.m\.tmall\.com|item\.m\.taobao\.com|h5\.m\.taobao\.com\/awp)/i.test(url)) {
    const itemId = queryParam(url, ['id', 'itemId', 'item_id'])
    if (itemId) return { itemId }
  }
  if (/^https?:\/\/[a-z]\.tb\.cn\//i.test(url)) return { shortUrl: url }
  if (/\.(taobao|tmall)\.com/i.test(url)) return { shopOnly: true }
  return {}
}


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
  api?: {
    remoteTotal?: number
    hasMore: boolean
    pageSize: number
    pageFen: number
    pagePoints: number
    spent: SourcingDataCost
    /** 填了多家店 / 多个关键词时：每一项读到了什么、哪一项没读到 */
    entries?: SourcingSourceEntry[]
  }
}

export type SourcingSourceEntry = { input: string; label: string; ok: boolean; error?: string; count: number; remoteTotal?: number; hasMore: boolean }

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

/** 读「用户自己登录的网页」的货源：不扣点，只在电脑端，一个窗口一个一个读 */
export const isPageSource = (kind: SourcingSourceKind) => kind === 'feigua' || kind === 'chanmama'

/** 网页登录状态（用户自己的飞瓜 / 蝉妈妈账号，在电脑上登录） */
export type PageLoginStatus = { loggedIn: boolean; checkedAt: number; level?: string; expiresText?: string; error?: string }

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
/** 1688 / 淘宝小图地址（….310x310.jpg、….jpg_220x220q90.jpg）→ 原图地址；别的平台原样返回 */
export function fullSizeImageUrl(url: string): string {
  if (!/^https:\/\/[^/]*\.alicdn\.com\//i.test(url)) return url
  return url
    .replace(/(\.(?:jpe?g|png|webp))_[^/?]*$/i, '$1')
    .replace(/\.\d+x\d+(\.(?:jpe?g|png|webp))$/i, '$1')
}

/** 蝉妈妈图片地址里带着抖音原图（?source=…）；蝉妈妈图片服务器经常连不上，抖音的又快又清楚 */
function chanmamaSourceUrls(url: string): string[] {
  if (!/^https:\/\/[^/]*\.chanmama\.com\//i.test(url)) return []
  let source = ''
  try { source = new URL(url).searchParams.get('source') || '' } catch { return [] }
  const match = /^https:\/\/(p\d+)-(item|aio)\.ecombdimg\.com\//i.exec(source)
  if (!match) return []
  // 同一张图几台服务器都有，一台不响应就换一台
  const other = match[1] === 'p3' ? 'p9' : 'p3'
  return [source, source.replace(match[0], `https://${other}-${match[2]}.ecombdimg.com/`)]
}

/** 下载一张商品图要依次试的地址；full = 大图优先，平时用平台给的地址优先 */
export function imageDownloadUrls(url: string, full = false): string[] {
  const first = downloadableImageUrl(url)
  const source = chanmamaSourceUrls(first)
  const list = full ? [...source, fullSizeImageUrl(first), first] : [first, ...source]
  if (first.startsWith('https://img.alicdn.com/')) list.push(first.replace('https://img.alicdn.com/', 'https://gw.alicdn.com/'))
  return [...new Set(list)]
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
  /** 飞书链接 / Excel 路径 / 店铺链接或关键词（接口货源一行一项，可多项） */
  input: string
  label: string
  fields: SourcingFieldMap
  /** 接口货源：每家店 / 每个关键词读多少款；搜索用关键词还是以图搜（以图搜时 input 是图片路径） */
  options?: { limit?: number; mode?: 'keyword' | 'image' }
}

export type SourcingRunStatus = 'reading' | 'filtering' | 'scoring' | 'done' | 'failed' | 'cancelled' | 'interrupted'

/** 这次挑款是从哪儿发起的：竞店分析定好方向后带过来的，会记下是哪次分析、哪个方向 */
export type SourcingOrigin = { kind: 'shopBattle'; runId: string; directionId: string; label: string }

/** 接口货源没读全：重试后还读不到的页、整家读不到的店 / 关键词 */
export type SourcingReadGaps = { pages: number; items: number; entries: string[] }

export type SourcingRun = {
  id: string
  name: string
  profileId: string
  origin?: SourcingOrigin
  /** 已经放进选品方案的款数 */
  schemeCount?: number
  /** 记录列表用：这次挑到的代表图（先入选款，再按评分）和最高分 */
  topImages?: string[]
  topScore?: number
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
  readGaps?: SourcingReadGaps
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

/** 记录列表上的几张代表图和最高分 */
export function runDigest(items: SourcingItem[], count = 4): { topImages: string[]; topScore?: number } {
  const ranked = sortByScore(items.filter((item) => !item.rejected && item.score !== undefined))
  const order = [...ranked.filter((item) => item.picked), ...ranked.filter((item) => !item.picked)]
  return { topImages: order.filter((item) => item.imagePath).slice(0, count).map((item) => item.imagePath!), topScore: ranked[0]?.score }
}

/** 一次挑款现在该做什么：记录列表按它分组、给按钮 */
export type SourcingRunStage = 'running' | 'stopped' | 'todo' | 'picked'
export function runStage(run: Pick<SourcingRun, 'status' | 'picked'>): SourcingRunStage {
  if (run.status === 'reading' || run.status === 'filtering' || run.status === 'scoring') return 'running'
  if (run.status !== 'done') return 'stopped'
  return run.picked ? 'picked' : 'todo'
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

const bitCount = (value: number) => {
  let x = value - ((value >>> 1) & 0x55555555)
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24
}

/**
 * 大批量两两比图用：先把指纹拆成两个整数，比一次只要几次位运算。
 * 两千款要比上百万次，逐字符比会把软件卡住两三秒。
 */
type PackedHash = { high: number; low: number } | null
export const packHash = (hash?: string): PackedHash =>
  hash && /^[0-9a-f]{16}$/i.test(hash) ? { high: parseInt(hash.slice(0, 8), 16) | 0, low: parseInt(hash.slice(8), 16) | 0 } : null
export const packedDistance = (a: { high: number; low: number }, b: { high: number; low: number }) => bitCount(a.high ^ b.high) + bitCount(a.low ^ b.low)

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
  const leads: Array<{ item: SourcingItem; hash: PackedHash }> = []
  let groups = 0
  for (const item of live) {
    const hash = packHash(item.hash)
    const lead = leads.find((other) => (hash && other.hash ? packedDistance(other.hash, hash) : hammingDistance(other.item.hash!, item.hash!)) <= SAME_IMAGE_DISTANCE)?.item
    if (!lead) {
      leads.push({ item, hash })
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
  // 没有标签的不按标签比
  const signatures = scored.map((item) => (item.tags.length ? `${item.category}|${[...item.tags].sort().join(',')}` : ''))
  const hashes = scored.map((item) => packHash(item.hash))
  /** 有这么多款很像时不重复分已经扣到 0，不用再往下比 */
  const enough = Math.ceil(SOURCING_SCORE_MAX.unique / 6)
  scored.forEach((item, index) => {
    let similar = 0
    const hash = hashes[index]
    for (let j = 0; j < index && similar < enough; j += 1) {
      const other = scored[j]
      const otherHash = hashes[j]
      const near = hash && otherHash
        ? packedDistance(hash, otherHash) <= SIMILAR_IMAGE_DISTANCE
        : Boolean(item.hash && other.hash) && hammingDistance(item.hash!, other.hash!) <= SIMILAR_IMAGE_DISTANCE
      if (near || (signatures[index] !== '' && signatures[index] === signatures[j])) similar += 1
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
