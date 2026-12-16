/** TikTok Shop 插头：读商品走「店铺管理」里登录好的商家后台会话。 */
import type { StoreImage, StoreProductInput, StoreProductStatus } from '../../../shared/storeProducts'
import type { SiPlatformSku } from '../../../shared/sellerInventory'
import { assertOk, parseProductPage, parseProductSkus, toPlatformSku } from '../seller-inventory/parser'
import type { PlatformContext, ShopPlatformAdapter } from './types'

const LIST = '/api/v1/product/local/products/list'
const SKUS = '/api/v1/product/local/product/skus/list'
const GET = '/api/v1/product/local/product/get'
const PAGE_SIZE = 50
const MAX_PAGES = 400
const CONCURRENCY = 4
/** 商家后台商品列表的标签：1 全部（不含草稿）、7 草稿 */
const TAB_ALL = '1'
const TAB_DRAFT = '7'

/** 越南店必填、老商品常常没有的资料：缺了商品改不了 */
const VN_REQUIRED: Record<string, string> = { '100149': 'origin', '101489': 'company', '101490': 'address' }

const text = (value: unknown) => (value === null || value === undefined ? '' : String(value).trim())
const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])
const amount = (value: unknown) => (text(value) && Number.isFinite(Number(value)) ? Number(value) : undefined)

/** 2026-12-16 在真实店铺核对：1 草稿、2 已下架、4 在售；审核 1 审核中、3 通过、6 没提交。别的编号没见过，不猜 */
export function tiktokStatus(product: any): StoreProductStatus {
  const status = Number(product?.product_status) || 0
  if (status === 4) return 'live'
  if (Number(product?.audit_status) === 1) return 'review'
  if (status === 2) return 'off'
  if (status === 1) return 'draft'
  return status ? 'other' : 'unknown'
}

export function tiktokImage(value: any): StoreImage | undefined {
  const url = text(list(value?.url_list)[0])
  const thumb = text(list(value?.thumb_url_list)[0]) || url
  return /^https?:\/\//i.test(thumb) ? { thumb, url: url || thumb } : undefined
}

export function tiktokProduct(product: any, skus: any[], region: string): StoreProductInput | null {
  const productId = text(product?.product_id)
  if (!productId) return null
  const status = tiktokStatus(product)
  const rows = skus
    .map((sku) => toPlatformSku('', product, sku, 0))
    .filter((sku): sku is SiPlatformSku => Boolean(sku))
    .map((sku) => ({ skuId: sku.skuId, code: sku.sellerSku, name: sku.skuName, price: sku.price, stock: Math.max(0, sku.stockAvailable) }))
  const prices = rows.map((sku) => sku.price).filter((price): price is number => price !== undefined)
  const filled = new Set(list(product.product_properties).filter((prop) => list(prop?.values).length).map((prop) => text(prop?.id)))
  const audit = Number(product.audit_status) || 0
  return {
    productId,
    title: text(product.product_name),
    status,
    revision: status !== 'live' ? undefined : audit === 1 ? 'review' : audit === 6 || product.has_revision_draft ? 'draft' : undefined,
    missing: region.toUpperCase() === 'VN' && Array.isArray(product.product_properties) ? Object.entries(VN_REQUIRED).filter(([id]) => !filled.has(id)).map(([, key]) => key) : undefined,
    image: tiktokImage(product.image),
    imageUri: text(product.image?.uri) || undefined,
    currency: text(skus[0]?.base_price?.currency) || undefined,
    priceMin: prices.length ? Math.min(...prices) : amount(product.price_range?.min_sale_price),
    priceMax: prices.length ? Math.max(...prices) : amount(product.price_range?.max_sale_price),
    stock: rows.reduce((sum, sku) => sum + sku.stock, 0),
    skus: rows,
    category: text(list(product.categories).at(-1)?.name) || undefined,
    createdAt: (Number(product.edit_time?.create_time) || 0) * 1000 || undefined,
    changedAt: (Number(product.edit_time?.update_time) || 0) * 1000 || undefined,
  }
}

async function pool<T, R>(items: T[], task: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await task(items[index], index)
    }
  }))
  return results
}

function queryOf({ shop }: PlatformContext) {
  return { ...(shop.sellerId ? { oec_seller_id: shop.sellerId, seller_id: shop.sellerId } : {}), timezone_name: shop.timezone }
}

/** 一个标签下的全部商品 */
async function readTab(context: PlatformContext, tab: string) {
  const page = async (number: number) => parseProductPage(await context.session.api({
    method: 'GET',
    path: LIST,
    query: { ...queryOf(context), profile: '1', tab_id: tab, page_number: String(number), page_size: String(PAGE_SIZE), sku_number: '1', product_sort_fields: '3', product_sort_types: '0' },
  }))
  const first = await page(1)
  const pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(first.total / PAGE_SIZE)))
  const rest = await pool(Array.from({ length: pages - 1 }, (_, index) => index + 2), async (number) => {
    const parsed = await page(number)
    context.report?.(`${Math.min(first.total, number * PAGE_SIZE)}/${first.total}`)
    return parsed
  })
  return { total: first.total, products: [first, ...rest].flatMap((item) => item.products) }
}

export const tiktokAdapter: ShopPlatformAdapter = {
  id: 'tiktok',

  async readProducts(context) {
    const { total, products } = await readTab(context, TAB_ALL)
    context.report?.(`${products.length}/${total}`)
    // 列表只带第 1 个规格：规格多的逐个读全，也报进度，免得看着像卡住
    const variants = products.filter(({ skus, totalSkuCount }) => totalSkuCount > skus.length).length
    let done = 0
    const expanded = await pool(products, async ({ product, skus, totalSkuCount }) => {
      if (totalSkuCount <= skus.length) return skus
      const full = parseProductSkus(await context.session.api({
        method: 'GET',
        path: SKUS,
        query: { ...queryOf(context), product_id: String(product.product_id), tab_id: TAB_ALL, is_online_version: 'true', need_dt_warehouse: 'false', sku_fetch_condition: '2' },
      }))
      done += 1
      context.report?.(`${products.length}/${total} · ${done}/${variants}`)
      return full
    })
    const rows = new Map<string, StoreProductInput>()
    const skus = new Map<string, SiPlatformSku>()
    products.forEach(({ product }, index) => {
      const row = tiktokProduct(product, expanded[index], context.shop.region)
      if (row) rows.set(row.productId, row)
      for (const sku of expanded[index]) {
        const item = toPlatformSku(context.shop.shopKey, product, sku, context.now)
        if (item) skus.set(item.id, item)
      }
    })
    // 草稿单独一个标签。读不到不影响其他商品，但不能当成草稿都删了
    let partial = false
    try {
      for (const { product, skus: own } of (await readTab(context, TAB_DRAFT)).products) {
        const row = tiktokProduct(product, own, context.shop.region)
        if (!row) continue
        const online = rows.get(row.productId)
        // 在售商品也会出现在草稿里：是它有一份没提交的修改，不是另一个商品
        if (online) online.revision ||= 'draft'
        else rows.set(row.productId, row)
      }
    } catch (error) {
      if (/SELLER_LOGIN_REQUIRED/.test(String((error as Error)?.message || error))) throw error
      partial = true
    }
    return { products: [...rows.values()], skus: [...skus.values()], partial }
  },

  async readImages(context, productId) {
    const data = assertOk(await context.session.api({ method: 'GET', path: GET, query: { product_id: productId } }), 'product')
    if (text(data.product?.product_id) !== productId) throw new Error('STORE_PRODUCT_NOT_FOUND')
    return list(data.product.images).map(tiktokImage).filter((image): image is StoreImage => Boolean(image))
  },

  editorPath: (productId) => `/product/edit/${encodeURIComponent(productId)}`,
}
