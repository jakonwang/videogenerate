/**
 * 店铺商品：各平台、各店铺里真实存在的商品链接。款式（款号）把同一款在不同店的链接连起来。
 * 规划见 docs/product-manager-plan.md。这里放类型和纯函数，主进程、页面、测试共用。
 */
import type { ShopPlatformId } from './shopPlatform'

/** other：平台给了我们不认识的状态，原样列出，不猜 */
export type StoreProductStatus = 'live' | 'review' | 'off' | 'draft' | 'other' | 'unknown'
export const STORE_PRODUCT_STATUSES: StoreProductStatus[] = ['live', 'review', 'off', 'draft', 'other']

export type StoreSku = { skuId: string; code: string; name: string; price?: number; stock: number; /** 正在做活动：买家现在付的价格 */ promo?: number }

/** thumb 给列表用（小图），url 是原图 */
export type StoreImage = { thumb: string; url: string }

/** 平台插头读回来的商品 */
export type StoreProductInput = {
  productId: string
  title: string
  status: StoreProductStatus
  /** 在售商品有一份还没生效的修改：review = 审核中，draft = 没提交 */
  revision?: 'review' | 'draft'
  /** 缺的必填资料；undefined = 平台没给，不下结论 */
  missing?: string[]
  image?: StoreImage
  /** 主图的固定编号，用来判断图换过没有（图片地址会变） */
  imageUri?: string
  currency?: string
  priceMin?: number
  priceMax?: number
  stock: number
  skus: StoreSku[]
  /** 店里一共有几个规格；skus 比它少就是还没读全 */
  skuCount?: number
  /** 规格上次读全的时间：只有一个规格的不用单独读，没有这个 */
  skusAt?: number
  category?: string
  createdAt?: number
  changedAt?: number
}

export type StoreProduct = StoreProductInput & {
  id: string
  platform: ShopPlatformId
  shopKey: string
  /** 全部主图；列表接口只给第 1 张，其余在后台慢慢补 */
  images: StoreImage[]
  imagesAt?: number
  updatedAt: number
}

export type StoreProductRow = StoreProduct & {
  shopName: string
  /** 款号；一个商品里有几个款时是全部 */
  codes: string[]
  codeVia?: 'manual' | 'title' | 'sellerSku'
  conflict: boolean
  /** 近 28 天看过的人、订单数；没有数据时为 null */
  views: number | null
  sold: number | null
}

export const STORE_FILTERS = ['all', 'live', 'review', 'off', 'draft', 'other', 'unknown', 'nosale', 'info', 'stock', 'nocode'] as const
export type StoreFilter = (typeof STORE_FILTERS)[number]
export const STORE_SORTS = ['views', 'sold', 'price', 'stock', 'changed', 'created'] as const
export type StoreSort = (typeof STORE_SORTS)[number]

export type StoreQuery = { platform?: ShopPlatformId | ''; shopKey?: string; q?: string; filter?: StoreFilter; sort?: StoreSort; asc?: boolean; offset?: number; limit?: number; /** 只看这些商品（`店铺:商品编号`），比如「图片该换」 */ keys?: string[] }
export type StorePage<T> = { rows: T[]; total: number }
export type StoreCounts = Record<StoreFilter, number>

export type StoreShop = { shopKey: string; platform: ShopPlatformId; name: string; region: string; loginState: string; products: number; lastSyncAt?: number; /** 上次读商品没成功的原因 */ problem?: string; counts: StoreCounts }

/** 款式在一个店里的情况（同一个店可能有几条链接） */
export type StyleCell = { shopKey: string; price?: number; priceMax?: number; stock: number; status: StoreProductStatus; ids: string[] }
export type StyleListRow = { code: string; title: string; image?: string; stock: number; views: number | null; sold: number | null; ids: string[]; cells: StyleCell[] }

/**
 * 待确认：conflict 标题和商家编码写的不一样；similar 没款号但很像已有的款；
 * group 几个都没款号、互相很像；duplicate 同一个店里一个款有几条链接
 */
export type IdentityCandidate = { code: string; reason: 'image' | 'title'; score: number; product: StoreProductRow }
export type IdentityItem =
  | { key: string; kind: 'conflict'; product: StoreProductRow; codes: string[] }
  | { key: string; kind: 'similar'; product: StoreProductRow; candidates: IdentityCandidate[] }
  | { key: string; kind: 'group'; products: StoreProductRow[] }
  | { key: string; kind: 'duplicate'; code: string; products: StoreProductRow[] }
export type IdentityQueue = { items: IdentityItem[]; counts: { conflict: number; similar: number; group: number; duplicate: number; unknown: number }; /** 按常用前缀排的下一个款号 */ nextCode: string; scan: { done: number; total: number; running: boolean } }

/** 搜索用：去掉越南语声调、统一小写 */
export const foldText = (value: unknown) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().trim()

/** 比标题用：去掉标题里的编号和标点，只留词 */
export function titleKey(title: string) {
  return foldText(title)
    .replace(/[#&]\s*\d+/g, ' ')
    .replace(/\b[a-z]{1,4}-?\d{1,6}[a-z]?\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** 看的人够多却没卖出去 */
export const NOSALE_VIEWS = 100
export const STORE_METRIC_DAYS = 28

/** 两个 256 位图片指纹差几位（越小越像） */
export function hashDistance(a: Uint32Array, b: Uint32Array, limit = 256) {
  let total = 0
  for (let i = 0; i < a.length && total <= limit; i += 1) {
    let x = a[i] ^ b[i]
    x -= (x >>> 1) & 0x55555555
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
    total += Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24
  }
  return total
}
export const hashToWords = (hex: string) => Uint32Array.from({ length: hex.length / 8 }, (_, index) => parseInt(hex.slice(index * 8, index * 8 + 8), 16) >>> 0)
