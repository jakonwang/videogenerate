/**
 * 用 Excel 批量改商品：导出标题、价格、库存，改好再导回来。
 * 这里只放纯函数：表头怎么认、改了哪些、填得对不对。读写文件在 store-edits/sheet.ts。
 *
 * 导出时把原来的数一起藏在文件里，导回来只认「改过的格子」：
 * 没动过的库存不会被旧数盖掉，刚卖出的不会又加回来。
 */
import { BIG_DROP, cleanPrice, STOCK_LIMIT, type ChangeSkip } from './storeEdits'
import { cleanTitle, titleProblem } from './storeTitles'
import type { StoreProductRow } from './storeProducts'

/** 一次最多导出这么多商品 */
export const SHEET_MAX = 5000
export type SheetLang = 'zh' | 'en' | 'vi'
export const SHEET_COLUMNS = ['shop', 'code', 'title', 'sku', 'sellerSku', 'price', 'currency', 'stock', 'promo', 'status', 'views', 'sold', 'productId', 'skuId'] as const
export type SheetColumn = (typeof SHEET_COLUMNS)[number]
export const SHEET_HEADERS: Record<SheetLang, Record<SheetColumn, string>> = {
  zh: { shop: '店铺', code: '款号', title: '标题（可改）', sku: '规格', sellerSku: '商家编码', price: '价格（可改）', currency: '币种', stock: '库存（可改）', promo: '活动价', status: '状态', views: '近 28 天看过的人', sold: '近 28 天订单', productId: '商品编号（别改）', skuId: '规格编号（别改）' },
  en: { shop: 'Shop', code: 'Style code', title: 'Title (editable)', sku: 'Variant', sellerSku: 'Seller SKU', price: 'Price (editable)', currency: 'Currency', stock: 'Stock (editable)', promo: 'Promo price', status: 'Status', views: 'Viewers, 28 days', sold: 'Orders, 28 days', productId: 'Product ID (keep)', skuId: 'Variant ID (keep)' },
  vi: { shop: 'Gian hàng', code: 'Mã mẫu', title: 'Tiêu đề (sửa được)', sku: 'Phân loại', sellerSku: 'SKU người bán', price: 'Giá (sửa được)', currency: 'Tiền tệ', stock: 'Tồn kho (sửa được)', promo: 'Giá khuyến mãi', status: 'Trạng thái', views: 'Người xem 28 ngày', sold: 'Đơn 28 ngày', productId: 'Mã sản phẩm (giữ nguyên)', skuId: 'Mã phân loại (giữ nguyên)' },
}
const COLUMN_OF = new Map(Object.values(SHEET_HEADERS).flatMap((names) => SHEET_COLUMNS.map((key) => [names[key], key] as const)))
/** 用户调过列的顺序、删过列也认得出来 */
export const columnOf = (header: unknown) => COLUMN_OF.get(String(header ?? '').trim())

export type SheetOrigin = { id: string; skuId: string; title: string; price?: number; stock: number }
export type SheetLine = { line: number; productId: string; skuId: string; title?: unknown; price?: unknown; stock?: unknown }

/** row 编号认不出；gone 商品或规格已经没有了；twice 同一个商品填了两个不同的标题；small 越南盾被当成了小数 */
export type SheetProblemKind = 'row' | 'gone' | 'twice' | 'title' | 'price' | 'small' | 'promo' | 'stock'
export type SheetProblem = { line: number; title: string; kind: SheetProblemKind; value?: string }
export type SheetSku = { skuId: string; name: string; from: number; to: number; big?: boolean }
export type SheetItem = { id: string; title: string; code: string; thumb: string; shopKey: string; shopName: string; currency: string; newTitle?: string; price: SheetSku[]; stock: SheetSku[] }
export type SheetKind = 'title' | 'price' | 'stock'
export type SheetPlan = { file: string; items: SheetItem[]; problems: SheetProblem[]; skipped: Array<{ kind: SheetKind; reason: ChangeSkip; count: number }>; /** 这几种修改以前都做成过 */ tried: boolean }
export type SheetApply = { items: Array<Pick<SheetItem, 'id' | 'title' | 'newTitle' | 'price' | 'stock'>> }

const NO_DECIMALS = new Set(['VND', 'IDR', 'JPY', 'KRW'])
/** 格子里可能是数字，也可能是「99.000 ₫」这样的文字 */
export function sheetNumber(value: unknown, decimals: boolean): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  const text = String(value ?? '').replace(/[\s ₫đ$฿₱£]|VND|USD|THB|MYR|PHP|IDR|SGD|GBP|RM|Rp/gi, '')
  const plain = decimals ? text.replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.') : text.replace(/[.,]/g, '')
  return /^\d+(\.\d+)?$/.test(plain) ? Number(plain) : undefined
}
const blank = (value: unknown) => value === undefined || value === null || String(value).trim() === ''
const keyOf = (productId: string, skuId: string) => `${productId}|${skuId}`

/** 对比导出时和现在的格子，挑出用户改过的；填错的一行一行说清楚 */
export function compareSheet(lines: SheetLine[], origins: SheetOrigin[], products: ReadonlyMap<string, StoreProductRow>, shops: ReadonlyMap<string, { name: string; region: string }>) {
  const known = new Map(origins.map((origin) => [keyOf(origin.id.slice(origin.id.lastIndexOf(':') + 1), origin.skuId), origin]))
  const problems: SheetProblem[] = []
  const items = new Map<string, { item: SheetItem; titles: Map<string, number>; bad: Set<SheetKind> }>()

  for (const row of lines) {
    if ([row.productId, row.title, row.price, row.stock].every(blank)) continue
    const origin = known.get(keyOf(row.productId, row.skuId))
    if (!origin) { problems.push({ line: row.line, title: String(row.title ?? '').trim().slice(0, 80), kind: 'row' }); continue }
    const product = products.get(origin.id)
    const currency = product?.currency || 'VND'
    const decimals = !NO_DECIMALS.has(currency)
    const price = sheetNumber(row.price, decimals)
    const stock = sheetNumber(row.stock, false)
    // 空着的当作不改
    const titleChanged = !blank(row.title) && cleanTitle(row.title) !== cleanTitle(origin.title)
    const priceChanged = !blank(row.price) && price !== origin.price
    const stockChanged = !blank(row.stock) && stock !== origin.stock
    if (!titleChanged && !priceChanged && !stockChanged) continue
    const shop = product && shops.get(product.shopKey)
    const sku = product?.skus.find((one) => one.skuId === origin.skuId)
    if (!product || !shop || (!sku && (priceChanged || stockChanged))) { problems.push({ line: row.line, title: origin.title, kind: 'gone' }); continue }

    let entry = items.get(product.id)
    if (!entry) items.set(product.id, (entry = { item: { id: product.id, title: product.title, code: product.codes[0] || '', thumb: product.image?.thumb || '', shopKey: product.shopKey, shopName: shop.name, currency, price: [], stock: [] }, titles: new Map(), bad: new Set() }))
    const { item, titles, bad } = entry
    const fail = (of: SheetKind, kind: SheetProblemKind, value?: unknown) => { bad.add(of); problems.push({ line: row.line, title: product.title, kind, ...(value === undefined ? {} : { value: String(value).trim().slice(0, 40) }) }) }

    if (titleChanged) {
      const next = cleanTitle(row.title)
      if (titleProblem(next, shop.region)) fail('title', 'title')
      else if (!titles.has(next)) titles.set(next, row.line)
    }
    if (priceChanged && sku) {
      const from = sku.price || 0
      // 99.000 在中文、英文的 Excel 里会变成 99
      if (price !== undefined && !decimals && from >= 1000 && price < 1000) fail('price', 'small', row.price)
      else if (price === undefined || cleanPrice(price, currency) !== price) fail('price', 'price', row.price)
      else if (sku.promo !== undefined && price <= sku.promo) fail('price', 'promo', row.price)
      else if (price !== from) item.price.push({ skuId: sku.skuId, name: sku.name, from, to: price, ...(price < from * (1 - BIG_DROP) ? { big: true } : {}) })
    }
    if (stockChanged && sku) {
      if (stock === undefined || stock < 0 || !Number.isInteger(stock) || stock > STOCK_LIMIT) fail('stock', 'stock', row.stock)
      else if (stock !== sku.stock) item.stock.push({ skuId: sku.skuId, name: sku.name, from: sku.stock, to: stock })
    }
  }

  const result: SheetItem[] = []
  for (const { item, titles, bad } of items.values()) {
    if (titles.size > 1) {
      problems.push({ line: [...titles.values()][1], title: item.title, kind: 'twice' })
      bad.add('title')
    }
    // 一个规格填错了，这个商品的这一项整个不改，免得只改到一部分
    if (bad.has('price')) item.price = []
    if (bad.has('stock')) item.stock = []
    const [newTitle] = titles.keys()
    if (newTitle && !bad.has('title') && newTitle !== item.title) item.newTitle = newTitle
    if (item.newTitle || item.price.length || item.stock.length) result.push(item)
  }
  return { items: result, problems: problems.sort((a, b) => a.line - b.line) }
}
