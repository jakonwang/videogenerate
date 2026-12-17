/** TikTok Shop 插头：读商品、补资料都走「店铺管理」里登录好的商家后台会话。 */
import { INFO_KEYS, type InfoKey, type InfoPartial, type InfoValues, type RemovedRow } from '../../../shared/storeEdits'
import type { StoreImage, StoreProductInput, StoreProductStatus } from '../../../shared/storeProducts'
import type { SiPlatformSku } from '../../../shared/sellerInventory'
import { assertOk, parseProductPage, parseProductSkus, toPlatformSku } from '../seller-inventory/parser'
import { assertLiveSaved } from '../brand-templates/liveProducts'
import { listingLang, okOrThrow, parseCategoryAttributes, submitSellerBody } from '../listing-drafts/publisher'
import { makeIdFactory, type SellerImage } from '../listing-drafts/sellerDraftBody'
import { assertCopyable, buildCopyBody, copyImageKey, copyImageUrls, copyLeft } from './tiktokCopy'
import type { PlatformContext, PlatformDetail, PlatformSku, ShopPlatformAdapter } from './types'

const LIST = '/api/v1/product/local/products/list'
const SKUS = '/api/v1/product/local/product/skus/list'
const GET = '/api/v1/product/local/product/get'
const EDIT = '/api/v1/product/optimize/multi_edit'
const SCHEMA = '/api/v1/product/comp/get_schema'
const SKU_SAVE = '/api/v1/product/sku/price/stocks/update'
const SHELF_ON = '/api/v1/product/products/activate'
const SHELF_OFF = '/api/v1/product/products/deactivate'
const REMOVE = '/api/v1/product/products/delete'
const RECOVER = '/api/v1/product/products/recover'
const PRELOAD = '/api/v1/product/product_creation/preload'
const COPY = ['/api/v1/product/local/draft/save', '/api/v1/product/local/product/precheck', '/api/v1/product/local/product/create']
/** 平台说这个商品不能改价格、库存时用的编号 */
const BLOCKED = { price: 10, stock: 11 }
/** 商家后台网页版自己报的来源 */
const FROM_DESKTOP = 4
/** 商家后台「商品优化」页面的来源编号 */
const OPTIMISER_PAGE = 5
const PAGE_SIZE = 50
const MAX_PAGES = 400
const CONCURRENCY = 4
/** 规格多的商品每次最多单独读这么多个：读快了、读多了 TikTok 会要求拖滑块 */
const SKU_READS = 12
/** 商家后台商品列表的标签：1 全部（不含草稿和已删除）、7 草稿、10 已删除 */
const TAB_ALL = '1'
const TAB_DRAFT = '7'
const TAB_REMOVED = '10'
/** 已删除商品的状态编号 */
const REMOVED = 5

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

/** 活动价；没有活动时平台给空的或者和原价一样 */
const promoOf = (sku: any) => {
  const promo = amount(sku?.base_price?.promotion_price)
  return promo && promo !== amount(sku?.base_price?.sale_price) ? promo : undefined
}

export function tiktokProduct(product: any, skus: any[], region: string): StoreProductInput | null {
  const productId = text(product?.product_id)
  if (!productId) return null
  const status = tiktokStatus(product)
  const rows = skus
    .map((raw) => ({ sku: toPlatformSku('', product, raw, 0), promo: promoOf(raw) }))
    .filter((item): item is { sku: SiPlatformSku; promo: number | undefined } => Boolean(item.sku))
    .map(({ sku, promo }) => ({ skuId: sku.skuId, code: sku.sellerSku, name: sku.skuName, price: sku.price, stock: Math.max(0, sku.stockAvailable), ...(promo ? { promo } : {}) }))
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

/**
 * 一个商品的全部规格。商品详情每次都给全，先用它。两个接口读快了都会要求拖滑块，见 sellerPace.ts。
 * 有修改没生效的商品，详情里是改过的内容，只能走后一个。
 */
async function readSkus(context: PlatformContext, product: any): Promise<any[]> {
  const productId = String(product.product_id)
  if (Number(product.audit_status) === 3) {
    const skus = list((await twice(() => readRaw(context, productId, 15_000))).skus)
    if (skus.length) return skus
  }
  return await twice(async () => parseProductSkus(await context.session.api({
    method: 'GET',
    path: SKUS,
    query: { ...queryOf(context), product_id: productId, tab_id: TAB_ALL, is_online_version: 'true', need_dt_warehouse: 'false', sku_fetch_condition: '2' },
    timeoutMs: 10_000,
  })))
}

/** 在一个标签里按编号找一个商品 */
async function findIn(context: PlatformContext, tab: string, productId: string) {
  const { products } = parseProductPage(await context.session.api({ method: 'GET', path: LIST, query: { ...queryOf(context), profile: '1', tab_id: tab, page_number: '1', page_size: String(PAGE_SIZE), sku_number: '1', product_sort_fields: '3', product_sort_types: '0', search_content: productId } }))
  return products.find(({ product }) => text(product.product_id) === productId)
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
  // 图片地址每次读都不一样，只比编号
  const content = (withPrice: boolean, withDescription = true) => JSON.stringify([
    text(product?.product_name),
    list(product?.skus).map((sku) => [text(sku?.id), text(sku?.seller_sku), ...(withPrice ? [text(sku?.base_price?.sale_price)] : [])]).sort((a, b) => a[0].localeCompare(b[0])),
    list(product?.images).map((image) => text(image?.uri)),
    withDescription ? text(product?.description).replace(/\ssrc="[^"]*"/g, '') : '',
    list(product?.product_properties).filter((prop) => !VN_REQUIRED[text(prop?.id)] && !RETIRED.has(text(prop?.id)) && namesOf(prop).length).map((prop) => [text(prop.id), ...namesOf(prop).sort()]).sort((a, b) => a[0].localeCompare(b[0])),
  ])
  return {
    productId: text(product?.product_id),
    title: text(product?.product_name),
    status: tiktokStatus(product),
    skus: list(product?.skus).flatMap((raw): PlatformSku[] => {
      const sku = toPlatformSku('', product, raw, 0)
      return sku ? [{ skuId: sku.skuId, name: sku.skuName, price: sku.price, promo: promoOf(raw), stock: sku.stockAvailable, stores: list(raw.quantities).map((item) => ({ id: text(item?.warehouse_id), stock: Number(item?.available_quantity) || 0 })) }] : []
    }),
    state: audit === 6 ? 'draft' : audit === 1 ? 'review' : status === 4 && audit === 3 ? 'ready' : 'closed',
    info: tiktokInfo(product),
    guard: content(true),
    core: content(false),
    rest: content(true, false),
    description: text(product?.description),
    facts: list(product?.product_properties).filter((prop) => !VN_REQUIRED[text(prop?.id)] && namesOf(prop).length).map((prop) => `${text(prop?.name)}: ${namesOf(prop).join(', ')}`),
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

async function readRaw(context: PlatformContext, productId: string, timeoutMs?: number) {
  const data = assertOk(await context.session.api({ method: 'GET', path: GET, query: { product_id: productId }, timeoutMs }), 'product')
  if (text(data.product?.product_id) !== productId) throw Object.assign(new Error('店铺里找不到这个商品了'), { own: true })
  return data.product
}

const own = (message: string) => Object.assign(new Error(message), { own: true })
const sellerOf = ({ shop }: PlatformContext) => {
  if (!shop.sellerId) throw own('还不知道这个店铺的编号，先在「店铺商品」点一次「更新」')
  return { oec_seller_id: shop.sellerId, seller_id: shop.sellerId }
}

export const tiktokAdapter: ShopPlatformAdapter = {
  id: 'tiktok',
  editPaths: [LIST, GET, SCHEMA, EDIT, SKU_SAVE, SHELF_ON, SHELF_OFF, REMOVE, RECOVER, PRELOAD, ...COPY],

  async readProducts(context) {
    const { total, products } = await readTab(context, TAB_ALL)
    context.report?.(`${products.length}/${total}`)
    // 列表只带第 1 个规格，规格多的要一个个读。每次只读最该读的一批：没读过的、改过的、最久没读的；其余接着用上次的
    const many = products.map((item, index) => ({ ...item, index, id: String(item.product.product_id) })).filter(({ skus, totalSkuCount }) => totalSkuCount > skus.length)
    const age = ({ id, product }: (typeof many)[number]) => {
      const last = context.known?.get(id)
      return !last ? 0 : (Number(product.edit_time?.update_time) || 0) * 1000 > last.changedAt ? 1 : last.at
    }
    const wanted = many.map((item) => ({ item, age: age(item) })).sort((a, b) => a.age - b.age).slice(0, SKU_READS)
    const expanded = products.map(({ skus }) => skus)
    const full = new Set<string>()
    // 几个没读到很正常。连着没读到说明平台忙；要拖滑块就马上停
    let misses = 0
    let done = 0
    for (const { item } of wanted) {
      if (misses >= 3) break
      try {
        expanded[item.index] = await readSkus(context, item.product)
        full.add(item.id)
        misses = 0
      } catch (error) {
        const message = text((error as Error)?.message)
        if (/SELLER_LOGIN_REQUIRED/.test(message)) throw error
        console.warn('[shop-platforms] 规格没读全', item.id, message)
        misses += /NEEDS_VERIFY/.test(message) ? 3 : 1
      }
      done += 1
      context.report?.(`${products.length}/${total} · ${done}/${wanted.length}`)
    }
    const incomplete = many.filter(({ id }) => !full.has(id)).map(({ id }) => id)
    const rows = new Map<string, StoreProductInput>()
    const skus = new Map<string, SiPlatformSku>()
    products.forEach(({ product, totalSkuCount }, index) => {
      const row = tiktokProduct(product, expanded[index], context.shop.region)
      if (row) rows.set(row.productId, { ...row, skuCount: totalSkuCount, ...(full.has(row.productId) ? { skusAt: context.now } : {}) })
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

  async readBrief(context, productId, statusOnly) {
    const found = await findIn(context, TAB_ALL, productId)
    // 列表只带第 1 个规格；规格多的、没查到的还是读整份
    if (!found || (!statusOnly && found.totalSkuCount > list(found.product.skus).length)) return await this.readDetail(context, productId)
    return { ...tiktokDetail(found.product), brief: true }
  },

  async readBriefs(context) {
    const { products } = await readTab(context, TAB_ALL)
    return new Map(products.map(({ product }) => [text(product.product_id), { ...tiktokDetail(product), brief: true }]))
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

  async saveTitle(context, detail, title) {
    const json = await context.session.api({
      method: 'PUT',
      path: EDIT,
      query: sellerOf(context),
      // 和后台「商品优化」里改标题提交的一样：只带标题，没带的内容平台保持原样
      body: { products_optimized: [{ product_id: detail.productId, product_name: title, original_product_name: detail.title }], source_page: OPTIMISER_PAGE },
      timeoutMs: 60_000,
    })
    assertLiveSaved(json, detail.productId)
  },

  async saveDescription(context, detail, html) {
    const json = await context.session.api({
      method: 'PUT',
      path: EDIT,
      query: sellerOf(context),
      body: { products_optimized: [{ product_id: detail.productId, description: html }], source_page: OPTIMISER_PAGE },
      timeoutMs: 60_000,
    })
    assertLiveSaved(json, detail.productId)
  },

  async saveSkus(context, detail, kind, changes) {
    const query = sellerOf(context)
    const blocked = list((detail.raw as any)?.not_support_actions).find((item) => Number(item?.action_type) === BLOCKED[kind])
    if (blocked) throw own(`平台现在不让改这个商品的${kind === 'price' ? '价格' : '库存'}${text(blocked.reasons?.[0]?.name) ? `：${text(blocked.reasons[0].name)}` : ''}`)
    const skus = new Map(detail.skus.map((sku) => [sku.skuId, sku]))
    const rows = changes.map(({ skuId, value }) => {
      if (kind === 'price') return { sku_id: skuId, sale_price: String(value) }
      const stores = skus.get(skuId)?.stores || []
      if (stores.length !== 1) throw own('这个商品放在几个仓库里，到商家后台分仓库改')
      return { sku_id: skuId, warehouse_id: stores[0].id, quantity_variation: value }
    })
    const json = await context.session.api({ method: 'POST', path: SKU_SAVE, query: { ...query, locale: 'zh-CN', language: 'zh-CN' }, body: { product_id: detail.productId, price_stocks_edit_data: rows, tab_id: Number(TAB_ALL), product_source: FROM_DESKTOP }, timeoutMs: 60_000 }) as any
    okOrThrow(json, kind === 'price' ? '改价格' : '改库存')
    const failed = list(json.stock_edit_failed_skus ?? json.data?.stock_edit_failed_skus)
    if (failed.length) throw new Error(`有 ${failed.length} 个规格的库存没改成，到商家后台看一眼`)
  },

  async setShelf(context, productId, to) {
    const json = await context.session.api({ method: 'POST', path: to === 'live' ? SHELF_ON : SHELF_OFF, query: { ...sellerOf(context), locale: 'zh-CN', language: 'zh-CN' }, body: { product_ids: [productId], ...(to === 'live' ? { tab_id: Number(TAB_ALL) } : {}) }, timeoutMs: 60_000 }) as any
    const data = json?.data || {}
    const reason = list(data.failed_reasons).filter((item) => !text(item?.product_id) || text(item.product_id) === productId).flatMap((item) => list(item?.reason)).map((item) => text(item?.name)).filter(Boolean)
    const what = to === 'live' ? '上架' : '下架'
    if (reason.length || list(data.failed_product_ids).map(text).includes(productId)) throw own(`平台不让${what}${reason.length ? `：${reason.join('；')}` : '，到商家后台看原因'}`)
    okOrThrow(json, what)
  },

  async readPlace(context, productId) {
    const found = await findIn(context, TAB_ALL, productId)
    if (!found) return (await findIn(context, TAB_REMOVED, productId)) ? { place: 'gone' } : undefined
    // 刚删掉的几秒里还留在平时的列表中，状态已经是 5
    if (Number(found.product.product_status) === REMOVED) return { place: 'gone' }
    const product = tiktokProduct(found.product, found.skus, context.shop.region)
    return { place: tiktokStatus(found.product), ...(product ? { product: { ...product, skuCount: found.totalSkuCount } } : {}) }
  },

  async setRemoved(context, productId, to) {
    const what = to === 'gone' ? '删除' : '恢复'
    const json = await context.session.api({ method: 'POST', path: to === 'gone' ? REMOVE : RECOVER, query: { ...sellerOf(context), locale: 'zh-CN', language: 'zh-CN' }, body: { product_ids: [productId], ...(to === 'gone' ? { is_delete_draft: false } : {}) }, timeoutMs: 60_000 }) as any
    if (list(json?.data?.failed_product_ids).map(text).includes(productId)) throw own(`平台不让${what}这个商品，到商家后台看原因`)
    okOrThrow(json, what)
  },

  async readRemoved(context) {
    const { products } = await readTab(context, TAB_REMOVED)
    return products.flatMap(({ product, skus }): RemovedRow[] => {
      const row = tiktokProduct(product, skus, context.shop.region)
      return row ? [{ productId: row.productId, title: row.title, thumb: row.image?.thumb || '', price: row.priceMin, currency: row.currency, at: (Number(product.edit_time?.delete_time) || 0) * 1000 || undefined }] : []
    }).sort((a, b) => (b.at || 0) - (a.at || 0))
  },

  async createCopy(context, source, { mode, stock, code, rule, productId, onSaved }) {
    const product = source.raw as any
    assertCopyable(product)
    const preload = okOrThrow(await context.session.api({ method: 'GET', path: PRELOAD, query: { need_unauthorized_category: 'true', need_deactive_categories: 'true', require_image: 'true', page_type: '1', listing_page_for_schema_v2: 'PUBLISH_PAGE', platform_for_schema_v2: 'SELLER_PC', product_type_for_schema_v2: 'ProductType_Normal' } }), '读取店铺信息') as any
    const data = preload.data || {}
    const sellerId = text(data.seller_id) || context.shop.sellerId || ''
    const warehouses = [...list(data.available_warehouse), ...list(data.warehouses)].filter((item) => item?.warehouse_id && item.available !== false)
    const warehouse = warehouses.find((item) => item.is_default) || warehouses[0]
    if (!warehouse) throw own('目标店铺还没有发货仓库，先到商家后台设置发货地址')
    // 上次没等到结果的：编号还在就接着用，不会多建一个
    const known = productId && (await readRaw(context, productId).then(() => productId, (error) => {
      // 没读到不等于没建：登录过期、网络不通时先停下，免得多建一个
      if (/SELLER_/.test(text(error?.message))) throw error
      return ''
    }))
    const targetId = known || text(data.pre_build_product_id)
    if (!targetId) throw new Error('商家后台没有分配商品 ID，稍后重试')
    if (!context.transfer) throw new Error('没有传图的方法')

    const urls = copyImageUrls(product)
    const images = new Map<string, SellerImage>()
    let next = 0
    await Promise.all(Array.from({ length: Math.min(3, urls.length) }, async () => {
      while (next < urls.length) {
        const url = urls[next++]
        images.set(copyImageKey(url), await context.transfer!(url, sellerId))
      }
    }))
    const body = buildCopyBody({ product, images, warehouseId: text(warehouse.warehouse_id), productId: targetId, stock, code, rule, newId: makeIdFactory(), retired: RETIRED })
    onSaved(targetId)
    const query: Record<string, string> = sellerId ? { oec_seller_id: sellerId, seller_id: sellerId } : {}
    const { tiktokProductId } = await submitSellerBody(context.session, { body, query, mode, onSaved })
    return { productId: tiktokProductId, left: copyLeft(product) }
  },

  editorPath: (productId) => `/product/edit/${encodeURIComponent(productId)}`,
}
