import sharp from 'sharp'
import { readFile } from 'node:fs/promises'
import { justoneCall } from '../justone/client'
import type { JustoneCost } from '../../../shared/justone'
import {
  downloadableImageUrl,
  parseDouyinShopInput,
  parseSalesText,
  parseTaobaoShopInput,
  trendPlatformInfo,
  type SourcingTrendItem,
  type SourcingTrendPlatform,
} from '../../../shared/sourcingPick'

/**
 * 1688 货源、抖音电商 / TikTok Shop 爆款参考：把 JustOneAPI 的返回整理成统一的行。
 * 字段路径照 JustOneAPI 的 OpenAPI 文档（docs.justoneapi.com/openapi/<平台>/<接口>-en.json）。
 */

export type PlatformRow = {
  rowKey: string
  title: string
  priceText: string
  factory: string
  url?: string
  imageUrl?: string
  sales?: number
}

/** 累计一次读取花了多少 */
export class CostMeter {
  fen = 0
  points = 0
  calls = 0
  cached = 0
  add(cost: JustoneCost) {
    this.fen += cost.fen
    this.points += cost.points
    this.calls += 1
    if (cost.cached) this.cached += 1
  }
  addTotal(cost: { fen: number; points: number; calls: number; cached: number }) {
    this.fen += cost.fen
    this.points += cost.points
    this.calls += cost.calls
    this.cached += cost.cached
  }
  get value() {
    return { fen: Math.round(this.fen * 100) / 100, points: this.points, calls: this.calls, cached: this.cached }
  }
}

const str = (value: unknown) => (value === undefined || value === null ? '' : String(value).trim())
const int = (value: unknown) => {
  const n = Number(String(value ?? '').replace(/[^\d.]/g, ''))
  return Number.isFinite(n) && String(value ?? '').trim() !== '' ? Math.round(n) : undefined
}
const https = (url: string) => (url.startsWith('//') ? `https:${url}` : url)

/** 实测（2026-12-09）：1688 接口 pageSize 最大 20，填 50 会报参数错误 */
export const PAGE_SIZE_1688 = 20
const offerUrl = (id: string) => `https://detail.1688.com/offer/${id}.html`

export function normalize1688ShopUrl(input: string) {
  const value = input.trim()
  const match = /([a-z0-9-]+\.1688\.com)/i.exec(value)
  if (!match) throw new Error('请粘贴 1688 店铺首页链接，比如 https://xxx.1688.com')
  return `https://${match[1].toLowerCase()}`
}

/** 1688 列表项（店铺商品 / 搜索 / 以图搜 结构相近） */
function from1688Item(item: any, fallbackShop: string): PlatformRow | null {
  const id = str(item?.item_id ?? item?.offerId)
  if (!id) return null
  const sale = item?.sale_info
  return {
    rowKey: id,
    title: str(item.title),
    priceText: str(item.price ?? item?.price_info?.sale_price ?? item?.price_info?.wholesale_price),
    factory: str(item?.shop_info?.company_name) || fallbackShop,
    url: str(item.product_url) || offerUrl(id),
    imageUrl: https(str(item.img)),
    sales: int(sale?.sale_quantity_int ?? sale?.sale_quantity ?? sale?.orders_count_30days ?? sale?.orders_count),
  }
}

export type PageResult = { rows: PlatformRow[]; hasNext: boolean; total?: number }

export async function fetch1688ShopInfo(shopUrl: string, meter: CostMeter) {
  const res = await justoneCall({ path: '/api/1688/get-shop-info/v1', params: { shopUrl }, feature: 'sourcing' })
  meter.add(res.cost)
  return { name: str(res.data?.company_name) || str(res.data?.shop_name) || shopUrl.replace(/^https:\/\//, '') }
}

export async function fetch1688ShopPage(shopUrl: string, shopName: string, page: number, meter: CostMeter): Promise<PageResult> {
  const res = await justoneCall({ path: '/api/1688/get-shop-item-list-by-url/v1', params: { shopUrl, page, pageSize: PAGE_SIZE_1688, sort: 'sales' }, feature: 'sourcing' })
  meter.add(res.cost)
  const data = res.data || {}
  const rows = (Array.isArray(data.items) ? data.items : []).map((item: any) => from1688Item(item, shopName)).filter(Boolean) as PlatformRow[]
  return { rows, hasNext: Boolean(data.has_next_page) && rows.length > 0, total: int(data.total_count) }
}

export async function fetch1688SearchPage(keyword: string, page: number, maxPrice: number | undefined, meter: CostMeter): Promise<PageResult> {
  const res = await justoneCall({
    path: '/api/1688/search-item-list/v2',
    params: { keyword, page, pageSize: PAGE_SIZE_1688, sort: 'sales', priceEnd: maxPrice ? String(maxPrice) : undefined },
    feature: 'sourcing',
  })
  meter.add(res.cost)
  const data = res.data || {}
  const rows = (Array.isArray(data.items) ? data.items : []).filter((item: any) => !item?.is_ad).map((item: any) => from1688Item(item, '')).filter(Boolean) as PlatformRow[]
  return { rows, hasNext: Boolean(data.has_next_page) && rows.length > 0, total: int(data.total_count) }
}

// ===== 抖音店铺 / 淘宝店铺 =====

const BROWSER_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

/**
 * 打开分享短链接（v.douyin.com / m.tb.cn），看它最后跳到哪。
 * 抖音是 302 跳转；淘宝短链接返回一个网页，真实地址写在页面脚本里，所以把页面里出现的地址也一起带回去。
 * 只是打开公开的分享链接，不带任何账号信息，也不花钱。
 */
export async function expandShareLink(url: string): Promise<{ finalUrl: string; body: string }> {
  let current = url
  for (let hop = 0; hop < 5; hop += 1) {
    const res = await fetch(current, { redirect: 'manual', headers: { 'User-Agent': BROWSER_UA }, signal: AbortSignal.timeout(15_000) })
    const location = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && location) {
      current = new URL(location, current).toString()
      continue
    }
    const body = res.ok ? (await res.text()).slice(0, 200_000) : ''
    return { finalUrl: current, body }
  }
  return { finalUrl: current, body: '' }
}

/** 在接口返回里深找某个字段（抖音商品详情的结构文档没写全） */
function findDeep(value: any, keys: string[], depth = 0): string {
  if (!value || typeof value !== 'object' || depth > 8) return ''
  for (const key of keys) {
    const hit = value[key]
    if ((typeof hit === 'string' || typeof hit === 'number') && String(hit).trim()) return String(hit).trim()
  }
  for (const child of Object.values(value)) {
    const found = findDeep(child, keys, depth + 1)
    if (found) return found
  }
  return ''
}

export type ShopRef = { id: string; name: string }

const DOUYIN_HELP = '没认出抖音店铺：请在抖音打开这家店的任意一个商品，点「分享」→「复制链接」，把整段粘贴过来'

/** 抖音店铺链接 → 店铺 ID（短链接先跟跳转，商品链接查一次商品详情） */
export async function resolveDouyinShop(input: string, meter: CostMeter): Promise<ShopRef> {
  let ref = parseDouyinShopInput(input)
  if (ref.shortUrl) {
    const { finalUrl, body } = await expandShareLink(ref.shortUrl).catch(() => ({ finalUrl: '', body: '' }))
    ref = parseDouyinShopInput(finalUrl)
    if (!ref.shopId && !ref.productId) {
      const inner = /shop_id(?:%22|")?(?:%3A|:)(?:%22|")?(\d{5,})/i.exec(body)
      if (inner) ref = { shopId: inner[1] }
    }
  }
  if (ref.productId) {
    const res = await justoneCall({ path: '/api/douyin-ec/get-item-detail/v2', params: { itemId: ref.productId }, feature: 'sourcing' })
    meter.add(res.cost)
    const shopId = findDeep(res.data, ['shop_id', 'shopId'])
    if (!shopId) throw new Error('这个商品没查到是哪家店，换成店铺分享链接试试')
    return { id: shopId, name: findDeep(res.data, ['shop_name', 'shopName']) }
  }
  if (!ref.shopId) {
    // 抖音 App 里「分享」有时只给一段口令（¥¥xxxx¥¥ 长按复制…），里面没有链接，接口也解不开
    if (!/https?:\/\//i.test(input) && /[¥￥]{1,2}[A-Za-z0-9]{6,}[¥￥]{1,2}|长按.{0,3}制|打开.{0,6}搜索/.test(input)) {
      throw new Error('这是抖音口令（店铺页分享出来的就是口令），里面没有链接，读不了。请在抖音打开这家店的任意一个商品 →「分享」→「复制链接」，把带 https:// 的那段粘过来')
    }
    throw new Error(DOUYIN_HELP)
  }
  return { id: ref.shopId, name: '' }
}

export async function fetchDouyinShopPage(shopId: string, page: number, meter: CostMeter): Promise<PageResult & { shopName?: string }> {
  // 采集失败的重试在外层（withRetry）统一做
  const res = await justoneCall({ path: '/api/douyin-ec/get-shop-item-list/v1', params: { shopId, page: String(page) }, feature: 'sourcing' })
  meter.add(res.cost)
  const data = res.data && typeof res.data === 'object' ? res.data : {}
  if (typeof res.data === 'string' && res.data.trim()) throw new Error(`抖音返回：${res.data.trim().slice(0, 60)}`)
  const list = Array.isArray(data.products) ? data.products : []
  if (page === 1 && list[0]) console.info('[sourcing] douyin shop raw fields', JSON.stringify({ price: list[0].price, month_sales: list[0].month_sales, cover: list[0].cover, keys: Object.keys(list[0]), dataKeys: Object.keys(data) }).slice(0, 900))
  const rows = list
    .map((item: any): PlatformRow | null => {
      const id = str(item?.product_id)
      if (!id) return null
      const price = Number(item?.price)
      return {
        rowKey: `douyin:${id}`,
        title: str(item.title),
        // 实测（2026-12-14）是元：芭比手链返回 129，商品页也是 ¥129
        priceText: Number.isFinite(price) && price > 0 ? String(price) : '',
        factory: '',
        url: `https://haohuo.jinritemai.com/views/product/item2?id=${id}`,
        imageUrl: https(str(item.cover)),
        sales: int(item.month_sales),
      }
    })
    .filter(Boolean) as PlatformRow[]
  const totalPages = int(data.total_pages)
  const hasNext = rows.length > 0 && (totalPages !== undefined ? page < totalPages : true)
  return { rows, hasNext, total: int(data.total), shopName: findDeep(data, ['shop_name', 'shopName']) || undefined }
}

const TAOBAO_HELP = '这个链接里没有卖家 ID：请粘贴这家店里任意一个商品链接（item.taobao.com 或 detail.tmall.com），会自动找到店铺'

/** 淘宝图片地址里带卖家 ID：…/i3/2254925727/O1CN…（2026-12-14 实测搜索结果的图片都是这样） */
export function taobaoSellerFromImage(url: unknown): string {
  const match = /\/i\d\/(\d{6,})\/(?:O1CN|TB)/i.exec(String(url ?? ''))
  return match ? match[1] : ''
}

const isUpstreamFailure = (error: unknown) => /采集失败|稍后重试|不支持该参数|参数错误|301|302/.test(error instanceof Error ? error.message : String(error))

/**
 * 临时失败：平台采集失败、超时、网络抖动。失败不收费，过一会儿再试多半就好
 * （实测 2026-12-14：抖音店铺列表约一半请求「采集失败」，同一页多试几次基本都能拿到）。
 * 参数错误、没权限这类一直会失败的不算。
 */
export const isTransientFailure = (error: unknown) =>
  /采集失败|稍后重试|超时|timeout|网络|fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|HTTP 5\d\d|返回异常/i.test(error instanceof Error ? error.message : String(error))

let retryDelays = [1000, 2000, 4000, 6000]

/** 仅测试使用：缩短重试间隔 */
export function setSourcingRetryDelays(delays: number[]) {
  retryDelays = delays
}

/** 临时失败就等一会儿再试，最多试 retryDelays.length + 1 次 */
export async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fn()
    } catch (error) {
      if (attempt >= retryDelays.length || !isTransientFailure(error)) throw error
      await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]))
    }
  }
}

/** 按顺序换着试几个版本：前一个采集失败（不收费）就换下一个；最后一个的错误往外抛 */
async function tryVersions<T>(attempts: Array<() => Promise<T>>): Promise<T> {
  let last: unknown
  for (const attempt of attempts) {
    try {
      return await attempt()
    } catch (error) {
      last = error
      if (!isUpstreamFailure(error)) throw error
    }
  }
  throw last
}

/** 淘宝店铺的内部 ID：卖家 ID|店铺 ID（店铺 ID 可能没有） */
const taobaoShopKey = (sellerId: string, shopId?: string) => `${sellerId}|${shopId || ''}`

/** 商品详情 → 卖家 ID + 店铺 ID + 店名。v7 最稳但只给店铺 ID，卖家 ID 从图片地址里取 */
async function taobaoSellerOfItem(itemId: string, meter: CostMeter): Promise<{ sellerId: string; shopId: string; name: string }> {
  const read = (path: string) => async () => {
    const res = await justoneCall({ path, params: { itemId }, feature: 'sourcing' })
    meter.add(res.cost)
    const data = res.data || {}
    // 实测（2026-12-14）v7 给 shopId、shopName、images，没有卖家 ID；卖家 ID 从图片地址里取
    const list = (value: unknown) => (Array.isArray(value) ? value : [])
    const images = [data.mainImg, ...list(data.images), ...list(data.imageList), ...list(data?.item?.images)]
    const sellerId = str(data?.seller?.userId) || str(data?.seller?.sellerId) || findDeep(data, ['userId', 'sellerId']) || images.map(taobaoSellerFromImage).find(Boolean) || ''
    const shopId = str(data?.seller?.shopId) || str(data.shopId) || findDeep(data, ['shopId'])
    const name = str(data?.seller?.shopName) || str(data.shopName)
    if (!sellerId) throw new Error('采集失败：没拿到卖家 ID')
    return { sellerId, shopId, name }
  }
  return tryVersions(['/api/taobao/get-item-detail/v7', '/api/taobao/get-item-detail/v6', '/api/taobao/get-item-detail/v1'].map(read)).catch((error) => {
    throw new Error(`这个商品没查到是哪家店（${error instanceof Error ? error.message : String(error)}），过会儿再试或换一个商品链接`)
  })
}

/** 淘宝 / 天猫店铺 → 卖家 ID（+ 店铺 ID）。商品链接查一次商品详情；短链接先打开看跳到哪 */
export async function resolveTaobaoShop(input: string, meter: CostMeter): Promise<ShopRef> {
  let ref = parseTaobaoShopInput(input)
  if (ref.shortUrl) {
    const { finalUrl, body } = await expandShareLink(ref.shortUrl).catch(() => ({ finalUrl: '', body: '' }))
    ref = parseTaobaoShopInput(finalUrl)
    if (!ref.sellerId && !ref.itemId) {
      // 淘宝短链接页面：var url = 'https://item.taobao.com/item.htm?id=…'
      const inner = /https?:\/\/[^'"\s]*(?:item\.taobao\.com|detail\.tmall\.com|[a-z]+\.(?:taobao|tmall)\.com)[^'"\s]*/i.exec(body)
      if (inner) ref = parseTaobaoShopInput(inner[0].replace(/\\\//g, '/').replace(/&amp;/g, '&'))
    }
  }
  if (ref.sellerId) return { id: taobaoShopKey(ref.sellerId, ref.shopId), name: '' }
  if (ref.itemId) {
    const seller = await taobaoSellerOfItem(ref.itemId, meter)
    return { id: taobaoShopKey(seller.sellerId, seller.shopId), name: seller.name }
  }
  throw new Error(TAOBAO_HELP)
}

type TaobaoShopPage = PageResult & { shopName?: string }

function taobaoShopRow(id: string, title: string, price: string, image: string, sold: unknown, shop: string): PlatformRow {
  return {
    rowKey: `taobao:${id}`,
    title,
    priceText: price,
    factory: shop,
    url: `https://item.taobao.com/item.htm?id=${id}`,
    imageUrl: downloadableImageUrl(image),
    sales: parseSalesText(sold),
  }
}

/** 店铺商品按销量读：有店铺 ID 先用 v3（最稳），再试 v5；只有卖家 ID 时用 v1 */
export async function fetchTaobaoShopPage(key: string, page: number, meter: CostMeter): Promise<TaobaoShopPage> {
  const [sellerId, shopId] = key.split('|')
  const v3 = async (): Promise<TaobaoShopPage> => {
    const res = await justoneCall({ path: '/api/taobao/get-shop-item-list/v3', params: { userId: sellerId, shopId, sort: 'sales', page }, feature: 'sourcing' })
    meter.add(res.cost)
    const data = res.data || {}
    const list = Array.isArray(data.items) ? data.items : []
    if (page === 1 && list[0]) console.info('[sourcing] taobao shop v3 raw fields', JSON.stringify({ first: list[0], dataKeys: Object.keys(data), count: list.length }).slice(0, 1500))
    const rows = list.map((item: any) => (str(item?.itemId) ? taobaoShopRow(str(item.itemId), str(item.title), str(item.price), str(item.picUrl) || str(item.imgUrl), item.totalSold, '') : null)).filter(Boolean) as PlatformRow[]
    return { rows, hasNext: rows.length > 0 && String(data.hasNextPage) === 'true' }
  }
  const v5 = async (): Promise<TaobaoShopPage> => {
    const res = await justoneCall({ path: '/api/taobao/get-shop-item-list/v5', params: { sellerId, shopId, sort: 'sales', page }, feature: 'sourcing' })
    meter.add(res.cost)
    const data = res.data || {}
    const list = Array.isArray(data.data) ? data.data : []
    if (page === 1 && list[0]) console.info('[sourcing] taobao shop v5 raw fields', JSON.stringify({ first: list[0], dataKeys: Object.keys(data) }).slice(0, 1500))
    const shopName = str(list[0]?.shopInfo?.title)
    const rows = list.map((item: any) => (str(item?.item_id) ? taobaoShopRow(str(item.item_id), str(item.title), str(item?.priceShow?.price) || str(item.price), str(item.pic_path), item.realSales, shopName) : null)).filter(Boolean) as PlatformRow[]
    return { rows, hasNext: rows.length > 0 && data.hasNext === true, total: int(data.totalCnt), shopName: shopName || undefined }
  }
  const v1 = async (): Promise<TaobaoShopPage> => {
    const res = await justoneCall({ path: '/api/taobao/get-shop-item-list/v1', params: { userId: sellerId, sort: '_sale', page }, feature: 'sourcing' })
    meter.add(res.cost)
    const data = res.data || {}
    const list = Array.isArray(data.resultList) ? data.resultList : []
    if (page === 1 && list[0]) console.info('[sourcing] taobao shop v1 raw fields', JSON.stringify({ first: list[0], dataKeys: Object.keys(data) }).slice(0, 1500))
    const rows = list
      .map((item: any) => (str(item?.itemId) ? taobaoShopRow(str(item.itemId), str(item.itemName) || str(item.shortTitle), str(item.promotionPrice) || str(item.price), str(item.pic) || str(item.whiteImage), item.quantityFuzzyString, str(item.shopTitle)) : null))
      .filter(Boolean) as PlatformRow[]
    const total = int(data.totalCount)
    return { rows, hasNext: rows.length > 0 && (total !== undefined ? page * rows.length < total : rows.length >= 10), total, shopName: str(list[0]?.shopTitle) || undefined }
  }
  return tryVersions(shopId ? [v3, v5, v1] : [v1])
}

/** 以图搜：图片先压成 ≤100KB 的 JPEG，转成 1688 能用的图片地址（结果缓存 7 天） */
export async function convert1688Image(imagePath: string, meter: CostMeter) {
  const input = await readFile(imagePath)
  let quality = 82
  let size = 640
  let jpeg = await sharp(input).rotate().resize(size, size, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality }).toBuffer()
  while (jpeg.length > 100 * 1024 && quality > 30) {
    quality -= 12
    size = Math.round(size * 0.85)
    jpeg = await sharp(input).rotate().resize(size, size, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality }).toBuffer()
  }
  const res = await justoneCall({ path: '/api/1688/convert-image/v1', body: { imgBase64: jpeg.toString('base64') }, feature: 'sourcing' })
  meter.add(res.cost)
  const url = str(res.data?.image_url)
  if (!url) throw new Error('1688 没能识别这张图片，换一张清楚的商品图试试')
  return url
}

export async function fetch1688ImagePage(imgUrl: string, page: number, maxPrice: number | undefined, meter: CostMeter): Promise<PageResult> {
  const res = await justoneCall({
    path: '/api/1688/search-item-by-image/v1',
    params: { imgUrl, page, pageSize: PAGE_SIZE_1688, sort: 'sales', priceEnd: maxPrice ? String(maxPrice) : undefined },
    feature: 'sourcing',
  })
  meter.add(res.cost)
  const data = res.data || {}
  const rows = (Array.isArray(data.items) ? data.items : []).filter((item: any) => !item?.is_ad).map((item: any) => from1688Item(item, '')).filter(Boolean) as PlatformRow[]
  return { rows, hasNext: Boolean(data.has_next_page) && rows.length > 0, total: int(data.total_count) }
}

// ===== 爆款参考 =====

export const TIKTOK_REGIONS = ['US', 'GB', 'FR', 'SG', 'MY', 'PH', 'TH', 'VN', 'ID'] as const

export type TrendPage = { items: SourcingTrendItem[]; next?: Record<string, string>; cost: JustoneCost }

function douyinItem(entry: any): SourcingTrendItem | null {
  const info = entry?.base_model?.product_info
  const id = str(entry?.product_id)
  if (!id || !info) return null
  const fen = Number(entry?.base_model?.marketing_info?.price_desc?.price?.origin)
  return {
    id,
    platform: 'douyin-ec',
    title: str(info.name),
    priceText: Number.isFinite(fen) && fen > 0 ? `¥${(fen / 100).toFixed(fen % 100 ? 2 : 0)}` : '',
    imageUrl: https(str(info?.main_img?.url_list?.[0])),
    sales: int(info?.month_sale?.origin),
    salesLabel: '月销',
    shop: str(entry?.base_model?.shop_info?.shop_name),
    url: `https://haohuo.jinritemai.com/views/product/item2?id=${id}`,
  }
}

function tiktokItem(entry: any): SourcingTrendItem | null {
  const id = str(entry?.product_id)
  if (!id) return null
  const price = entry?.product_price_info
  return {
    id,
    platform: 'tiktok-shop',
    title: str(entry.title),
    // 实测：sale_price_format 不带货币符号（如越南 "18.314"），自己拼上
    priceText: price?.sale_price_format || price?.sale_price_decimal ? `${str(price.currency_symbol)}${str(price.sale_price_format || price.sale_price_decimal)}` : '',
    imageUrl: https(str(entry?.image?.url_list?.[0])),
    sales: int(entry?.sold_info?.sold_count),
    salesLabel: '已售',
    shop: str(entry?.seller_info?.shop_name),
    url: str(entry?.seo_url?.canonical_url) || undefined,
  }
}

/**
 * 淘宝图片字段：实测是 //g.search1.alicdn.com/img/bao/uploaded/i4/i3/… （该域名 https 证书对不上，
 * 要换成 img.alicdn.com）；也兼容完整地址、http 明文、"i4/123/O1CN..jpg" 路径或只有文件名。
 * 全都转成 https 候选地址，打不开就换下一个。
 */
export function taobaoImages(entry: any): string[] {
  const raw = [entry?.picUrlFull, entry?.picUrl, ...(Array.isArray(entry?.picUrlList) ? entry.picUrlList : [])].map((v) => str(v).trim()).filter(Boolean)
  const out: string[] = []
  for (const value of raw) {
    if (/^(https?:)?\/\//i.test(value)) {
      const fixed = downloadableImageUrl(value)
      out.push(fixed)
      if (/^https:\/\/img\.alicdn\.com\//.test(fixed)) out.push(fixed.replace('https://img.alicdn.com/', 'https://gw.alicdn.com/'))
    } else {
      const path = value.replace(/^\/+/, '')
      out.push(`https://img.alicdn.com/bao/uploaded/${path}`, `https://img.alicdn.com/imgextra/${path}`, `https://gw.alicdn.com/bao/uploaded/${path}`)
    }
  }
  return [...new Set(out)]
}

export function taobaoItem(entry: any): SourcingTrendItem | null {
  const id = str(entry?.itemId)
  if (!id) return null
  const price = Number(entry?.priceZKYuanDouble ?? entry?.discntPriceYuan ?? entry?.priceYuanDouble)
  const images = taobaoImages(entry)
  return {
    id,
    platform: 'taobao',
    title: str(entry.itemName),
    priceText: Number.isFinite(price) && price > 0 ? `¥${price}` : '',
    imageUrl: images[0] || '',
    imageFallbacks: images.slice(1),
    sales: parseSalesText(entry.orderPayUV),
    salesLabel: '付款',
    shop: str(entry.shopName),
    url: `https://item.taobao.com/item.htm?id=${id}`,
  }
}

/** 小红书标签里的销量：after_price 是这款的已售，after_shop_name 是全店的 */
function xhsSold(tags: any): number | undefined {
  const text = (Array.isArray(tags?.after_price) ? tags.after_price : []).map((tag: any) => JSON.stringify(tag)).join(' ')
  const match = text.match(/"content":"([^"]*sold[^"]*)"/i)
  return match ? parseSalesText(match[1]) : undefined
}

function xhsItem(card: any): SourcingTrendItem | null {
  const entry = card?.content
  const id = str(entry?.id)
  if (!id || !entry?.title) return null
  const price = Number(entry?.price_info?.price)
  return {
    id,
    platform: 'xiaohongshu-ec',
    title: str(entry.title),
    // 实测：price 是人民币，symbol 却给的是 "$"（对应 rds_price 美元价），这里直接用 ¥
    priceText: Number.isFinite(price) && price > 0 ? `¥${price}` : '',
    imageUrl: https(str(entry?.image?.[0]?.url)),
    sales: xhsSold(entry.tag_strategy_map),
    salesLabel: '已售',
    shop: str(entry?.vendor?.vendor_name),
    url: `https://www.xiaohongshu.com/goods-detail/${id}`,
  }
}

export function aliexpressItem(entry: any): SourcingTrendItem | null {
  const item = entry?.item
  const id = str(item?.itemId)
  if (!id) return null
  const def = item?.sku?.def || {}
  const price = Number(def.promotionPrice ?? def.price)
  return {
    id,
    platform: 'aliexpress',
    title: str(item.title),
    priceText: Number.isFinite(price) && price > 0 ? `$${price}` : '',
    imageUrl: https(str(item.image)),
    sales: parseSalesText(item.sales),
    salesLabel: '已售',
    shop: '',
    url: https(str(item.itemUrl)) || `https://www.aliexpress.com/item/${id}.html`,
  }
}

function amazonItem(entry: any): SourcingTrendItem | null {
  const id = str(entry?.asin)
  if (!id) return null
  return {
    id,
    platform: 'amazon',
    title: str(entry.product_title),
    priceText: str(entry.product_price),
    imageUrl: str(entry.product_photo),
    // sales_volume 形如 "30K+ bought in past month"，没有就空着
    sales: entry.sales_volume ? parseSalesText(entry.sales_volume) : undefined,
    salesLabel: '月销',
    shop: '',
    url: str(entry.product_url) || `https://www.amazon.com/dp/${id}`,
  }
}

const pageOf = (next?: Record<string, string>) => Math.max(1, Number(next?.page || 1))

/** 淘宝 / AliExpress 当货源：复用爆款参考的搜索（按销量），换成货源行；店铺名当「厂家」 */
export async function fetchMarketSourcePage(platform: 'taobao' | 'aliexpress', keyword: string, page: number, meter: CostMeter): Promise<PageResult> {
  const result = await searchTrend({ platform, keyword, next: page > 1 ? { page: String(page) } : undefined })
  meter.add(result.cost)
  const rows: PlatformRow[] = result.items.map((item) => ({
    rowKey: `${platform}:${item.id}`,
    title: item.title,
    priceText: item.priceText,
    factory: item.shop || '',
    url: item.url,
    imageUrl: item.imageUrl,
    sales: item.sales,
  }))
  return { rows, hasNext: Boolean(result.next) && rows.length > 0 }
}

export async function searchTrend(input: { platform: SourcingTrendPlatform; keyword: string; region?: string; next?: Record<string, string> }): Promise<TrendPage> {
  const keyword = input.keyword.trim()
  if (!keyword) throw new Error('请输入关键词')
  if (input.platform === 'douyin-ec') {
    const page = Number(input.next?.page || 1)
    const res = await justoneCall({ path: '/api/douyin-ec/search-item-list/v1', params: { keyword, page: String(page), searchId: input.next?.searchId }, feature: 'trend' })
    const data = res.data || {}
    const items = (Array.isArray(data.summary_promotions) ? data.summary_promotions : []).map(douyinItem).filter(Boolean) as SourcingTrendItem[]
    const searchId = str(data?.extra?.search_id)
    return { items, cost: res.cost, next: data.has_more && items.length ? { page: String(page + 1), searchId } : undefined }
  }
  if (input.platform === 'taobao') {
    const page = pageOf(input.next)
    const res = await justoneCall({ path: '/api/taobao/search-item-list/v1', params: { keyword, sort: '_sale', page }, feature: 'trend' })
    const model = res.data?.model || {}
    const list = Array.isArray(model.itemList) ? model.itemList : []
    // 淘宝图片字段格式没有文档样例，记一条原始值方便排查
    if (list[0]) console.info('[sourcing] taobao raw fields', JSON.stringify({ picUrl: list[0].picUrl, picUrlFull: list[0].picUrlFull, orderPayUV: list[0].orderPayUV, keys: Object.keys(list[0]) }).slice(0, 900))
    const items = list.map(taobaoItem).filter(Boolean) as SourcingTrendItem[]
    const totalPages = int(model?.page?.totalPages) ?? 0
    return { items, cost: res.cost, next: items.length && page < totalPages ? { page: String(page + 1) } : undefined }
  }
  if (input.platform === 'xiaohongshu-ec') {
    const page = pageOf(input.next)
    const res = await justoneCall({ path: '/api/xiaohongshu-ec/search-products/v1', params: { keyword, page, searchId: input.next?.searchId }, feature: 'trend' })
    const data = res.data || {}
    const cards = Array.isArray(data?.data?.module?.data) ? data.data.module.data : []
    const items = cards.map(xhsItem).filter(Boolean) as SourcingTrendItem[]
    const more = data?.data?.hierarchy?.common?.load_more !== false
    return { items, cost: res.cost, next: items.length && more && data.next_page ? { page: str(data.next_page), searchId: str(data.search_id) } : undefined }
  }
  if (input.platform === 'aliexpress') {
    const page = pageOf(input.next)
    const res = await justoneCall({ path: '/api/aliexpress/search-products/v1', params: { q: keyword, page, sort: 'salesDesc' }, feature: 'trend' })
    const result = res.data?.result || {}
    const items = (Array.isArray(result.resultList) ? result.resultList : []).map(aliexpressItem).filter(Boolean) as SourcingTrendItem[]
    const total = int(result?.base?.totalResults) ?? 0
    const size = int(result?.base?.pageSize) || 20
    return { items, cost: res.cost, next: items.length && page * size < total ? { page: String(page + 1) } : undefined }
  }
  if (input.platform === 'amazon') {
    const page = pageOf(input.next)
    const country = trendPlatformInfo('amazon').regions!.some((r) => r.code === input.region) ? input.region! : 'US'
    const res = await justoneCall({ path: '/api/amazon/search-products/v1', params: { keyword, country, sortBy: 'BEST_SELLERS', page }, feature: 'trend' })
    const data = res.data || {}
    const items = (Array.isArray(data.products) ? data.products : []).map(amazonItem).filter(Boolean) as SourcingTrendItem[]
    const total = int(data.total_products) ?? 0
    return { items, cost: res.cost, next: items.length && page * items.length < total && page < 20 ? { page: String(page + 1) } : undefined }
  }
  const region = TIKTOK_REGIONS.includes(input.region as any) ? input.region! : 'US'
  const res = await justoneCall({
    path: '/api/tiktok-shop/search-products/v1',
    params: { keyword, region, offset: input.next?.offset, pageToken: input.next?.pageToken },
    feature: 'trend',
  })
  const inner = res.data?.data || {}
  const items = (Array.isArray(inner.products) ? inner.products : []).map(tiktokItem).filter(Boolean) as SourcingTrendItem[]
  const more = inner.load_more_params
  return {
    items,
    cost: res.cost,
    next: inner.has_more && items.length && more ? { offset: str(more.offset), pageToken: str(more.page_token) } : undefined,
  }
}
