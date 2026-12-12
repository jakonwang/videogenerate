import sharp from 'sharp'
import { readFile } from 'node:fs/promises'
import { justoneCall } from '../justone/client'
import type { JustoneCost } from '../../../shared/justone'
import { downloadableImageUrl, parseSalesText, trendPlatformInfo, type SourcingTrendItem, type SourcingTrendPlatform } from '../../../shared/sourcingPick'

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
