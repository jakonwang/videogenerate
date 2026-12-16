/** TikTok Shop 插头：读商品、补资料都走「店铺管理」里登录好的商家后台会话。 */
import { INFO_KEYS, type InfoKey, type InfoPartial, type InfoValues } from '../../../shared/storeEdits'
import type { StoreImage, StoreProductInput, StoreProductStatus } from '../../../shared/storeProducts'
import type { SiPlatformSku } from '../../../shared/sellerInventory'
import { assertOk, parseProductPage, parseProductSkus, toPlatformSku } from '../seller-inventory/parser'
import { assertLiveSaved } from '../brand-templates/liveProducts'
import { listingLang, okOrThrow, parseCategoryAttributes } from '../listing-drafts/publisher'
import type { PlatformContext, PlatformDetail, ShopPlatformAdapter } from './types'

const LIST = '/api/v1/product/local/products/list'
const SKUS = '/api/v1/product/local/product/skus/list'
const GET = '/api/v1/product/local/product/get'
const EDIT = '/api/v1/product/optimize/multi_edit'
const SCHEMA = '/api/v1/product/comp/get_schema'
/** 商家后台「商品优化」页面的来源编号 */
const OPTIMISER_PAGE = 5
const PAGE_SIZE = 50
const MAX_PAGES = 400
const CONCURRENCY = 4
/** 商家后台商品列表的标签：1 全部（不含草稿）、7 草稿 */
const TAB_ALL = '1'
const TAB_DRAFT = '7'

/** 越南店必填、老商品常常没有的资料：缺了商品改不了 */
/** 平台停用的旧「产地区域」：现在的类目资料里没有它，审核后平台会自己去掉（2026-12-16 真实遇到） */
const RETIRED = new Set(['100336'])
const VN_REQUIRED: Record<string, InfoKey> = { '100149': 'origin', '101489': 'company', '101490': 'address' }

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

/** 平台偶尔回一个「系统错误」，隔一会儿再问就好了；登录过期不重试 */
async function twice<T>(work: () => Promise<T>): Promise<T> {
  try { return await work() } catch (error) {
    if (!/: code=/.test(text((error as Error)?.message))) throw error
    await new Promise((resolve) => setTimeout(resolve, 800))
    return await work()
  }
}

/** 一个标签下的全部商品 */
async function readTab(context: PlatformContext, tab: string) {
  const page = (number: number) => twice(async () => parseProductPage(await context.session.api({
    method: 'GET',
    path: LIST,
    query: { ...queryOf(context), profile: '1', tab_id: tab, page_number: String(number), page_size: String(PAGE_SIZE), sku_number: '1', product_sort_fields: '3', product_sort_types: '0' },
  })))
  const first = await page(1)
  const pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(first.total / PAGE_SIZE)))
  const rest = await pool(Array.from({ length: pages - 1 }, (_, index) => index + 2), async (number) => {
    const parsed = await page(number)
    context.report?.(`${Math.min(first.total, number * PAGE_SIZE)}/${first.total}`)
    return parsed
  })
  return { total: first.total, products: [first, ...rest].flatMap((item) => item.products) }
}

const namesOf = (prop: any) => list(prop?.values).map((value) => text(value?.name)).filter(Boolean)
export function tiktokInfo(product: any): InfoPartial {
  const info: InfoPartial = {}
  for (const prop of list(product?.product_properties)) {
    const key = VN_REQUIRED[text(prop?.id)]
    const value = namesOf(prop).join(', ')
    if (key && value) info[key] = value
  }
  return info
}

export function tiktokDetail(product: any): PlatformDetail {
  const status = Number(product?.product_status) || 0
  const audit = Number(product?.audit_status) || 0
  return {
    productId: text(product?.product_id),
    title: text(product?.product_name),
    state: audit === 6 ? 'draft' : audit === 1 ? 'review' : status === 4 && audit === 3 ? 'ready' : 'closed',
    info: tiktokInfo(product),
    // 图片地址每次读都不一样，只比编号
    guard: JSON.stringify([
      text(product?.product_name),
      list(product?.skus).map((sku) => [text(sku?.id), text(sku?.seller_sku), text(sku?.base_price?.sale_price)]).sort((a, b) => a[0].localeCompare(b[0])),
      list(product?.images).map((image) => text(image?.uri)),
      text(product?.description).replace(/\ssrc="[^"]*"/g, ''),
      list(product?.product_properties).filter((prop) => !VN_REQUIRED[text(prop?.id)] && !RETIRED.has(text(prop?.id)) && namesOf(prop).length).map((prop) => [text(prop.id), ...namesOf(prop).sort()]).sort((a, b) => a[0].localeCompare(b[0])),
    ]),
    raw: product,
  }
}

const SCHEMA_MS = 6 * 3600_000
const schemas = new Map<string, { at: number; attributes: ReturnType<typeof parseCategoryAttributes> }>()
async function attributesOf(context: PlatformContext, categoryId: string, lang = 'vi') {
  const key = `${context.shop.region}:${categoryId}:${lang}`
  const known = schemas.get(key)
  if (known && context.now - known.at < SCHEMA_MS) return known.attributes
  const read = async (locale: string) => okOrThrow(await context.session.api({ method: 'GET', path: SCHEMA, query: { locale, language: locale, category_id: categoryId, get_audit_version: 'false' } }), '读取类目资料')
  const attributes = parseCategoryAttributes(await read('vi-VN'), lang === 'vi' ? undefined : await read(lang === 'en' ? 'en' : 'zh-CN').catch(() => undefined))
  schemas.set(key, { at: context.now, attributes })
  return attributes
}
const categoryOf = (product: any) => text(list(product?.categories).at(-1)?.id)

async function readRaw(context: PlatformContext, productId: string) {
  const data = assertOk(await context.session.api({ method: 'GET', path: GET, query: { product_id: productId } }), 'product')
  if (text(data.product?.product_id) !== productId) throw Object.assign(new Error('店铺里找不到这个商品了'), { own: true })
  return data.product
}

export const tiktokAdapter: ShopPlatformAdapter = {
  id: 'tiktok',
  editPaths: [LIST, GET, SCHEMA, EDIT],

  async readProducts(context) {
    const { total, products } = await readTab(context, TAB_ALL)
    context.report?.(`${products.length}/${total}`)
    // 列表只带第 1 个规格：规格多的逐个读全，也报进度，免得看着像卡住
    const variants = products.filter(({ skus, totalSkuCount }) => totalSkuCount > skus.length).length
    let done = 0
    // 几百个里有几个没读到很正常：这几个先用列表带的，别的照常。连着没读到说明平台忙，剩下的不再敲
    const incomplete: string[] = []
    let misses = 0
    const expanded = await pool(products, async ({ product, skus, totalSkuCount }) => {
      if (totalSkuCount <= skus.length) return skus
      let full: typeof skus | undefined
      if (misses < 6) {
        try {
          full = await twice(async () => parseProductSkus(await context.session.api({
            method: 'GET',
            path: SKUS,
            query: { ...queryOf(context), product_id: String(product.product_id), tab_id: TAB_ALL, is_online_version: 'true', need_dt_warehouse: 'false', sku_fetch_condition: '2' },
            timeoutMs: 10_000,
          })))
          misses = 0
        } catch (error) {
          if (/SELLER_LOGIN_REQUIRED/.test(text((error as Error)?.message))) throw error
          console.warn('[shop-platforms] 规格没读全', String(product.product_id), text((error as Error)?.message))
          misses += 1
        }
      }
      if (!full) incomplete.push(String(product.product_id))
      done += 1
      context.report?.(`${products.length}/${total} · ${done}/${variants}`)
      return full || skus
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
    return { products: [...rows.values()], skus: [...skus.values()], partial, incomplete }
  },

  async readImages(context, productId) {
    const data = assertOk(await context.session.api({ method: 'GET', path: GET, query: { product_id: productId } }), 'product')
    if (text(data.product?.product_id) !== productId) throw new Error('STORE_PRODUCT_NOT_FOUND')
    return list(data.product.images).map(tiktokImage).filter((image): image is StoreImage => Boolean(image))
  },

  async readDetail(context, productId) {
    return tiktokDetail(await readRaw(context, productId))
  },

  async infoChoices(context, productId, lang) {
    const categoryId = categoryOf(await readRaw(context, productId))
    const origin = (await attributesOf(context, categoryId, listingLang(lang))).find((item) => VN_REQUIRED[item.id] === 'origin')
    // 店里填过的：翻前 4 页够了，老商品多半用的是同一套
    const used = new Map<string, { values: InfoValues; count: number }>()
    for (let page = 1; page <= 4; page += 1) {
      const { products } = await context.session.api({ method: 'GET', path: LIST, query: { ...queryOf(context), profile: '1', tab_id: TAB_ALL, page_number: String(page), page_size: String(PAGE_SIZE), sku_number: '1', product_sort_fields: '3', product_sort_types: '0' } }).then(parseProductPage).catch((error) => {
        // 只是用来帮忙预先填好：读不到就让用户自己填
        if (/LOGIN_REQUIRED/.test(String((error as Error)?.message))) throw error
        return { products: [] }
      })
      for (const { product } of products) {
        const info = tiktokInfo(product)
        if (INFO_KEYS.some((key) => !info[key])) continue
        const values = info as InfoValues
        const key = JSON.stringify(INFO_KEYS.map((name) => values[name]))
        const known = used.get(key)
        if (known) known.count += 1
        else used.set(key, { values, count: 1 })
      }
      if (products.length < PAGE_SIZE) break
    }
    return {
      origins: (origin?.options || []).map((option) => ({ name: option.name, label: option.label || option.name })),
      used: [...used.values()].sort((a, b) => b.count - a.count).slice(0, 5),
    }
  },

  async fillInfo(context, detail, values) {
    const product = detail.raw as any
    const sellerId = context.shop.sellerId
    if (!sellerId) throw Object.assign(new Error('还不知道这个店铺的编号，先在「店铺商品」点一次「更新」'), { own: true })
    const schema = new Map((await attributesOf(context, categoryOf(product))).map((item) => [item.id, item]))
    const filled = Object.entries(VN_REQUIRED).flatMap(([id, key]) => {
      const value = text(values[key])
      const attribute = schema.get(id)
      if (!value || !attribute) return []
      const option = attribute.options?.find((item) => item.name === value)
      if (attribute.options && !option) throw Object.assign(new Error(`这个商品的类目里没有「${value}」这个选项`), { own: true })
      // 手填的内容带一个临时小编号，平台收下后会换成正式的；同样的内容用同一个
      const custom = [...new Set(Object.values(values))].indexOf(value) + 1
      return [{ id, name: attribute.name, is_multi_choice: false, is_enum: Boolean(attribute.options), is_necessary: true, is_input: true, values: [option ? { id: option.id, name: option.name } : { id: String(custom), name: value, is_custom: true }] }]
    })
    if (!filled.length) throw new Error('没读到这个类目要填的资料，没有提交')
    const replaced = new Set(filled.map((item) => item.id))
    const kept = list(product.product_properties).filter((prop) => list(prop?.values).length && !replaced.has(text(prop?.id)))
    const json = await context.session.api({
      method: 'PUT',
      path: EDIT,
      query: { oec_seller_id: sellerId, seller_id: sellerId },
      // 后台页面提交的是整份资料：少带哪个，哪个就可能被清掉
      body: { products_optimized: [{ product_id: detail.productId, product_properties: [...kept, ...filled] }], source_page: OPTIMISER_PAGE },
      timeoutMs: 60_000,
    })
    assertLiveSaved(json, detail.productId)
  },

  editorPath: (productId) => `/product/edit/${encodeURIComponent(productId)}`,
}
