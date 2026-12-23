/**
 * 店铺商品（主进程）：所有店的商品一处查、按款式看、认同款。
 * 只读店铺：这里不会改店铺里的任何东西。数据由「店铺管理」的同步写进来（seller-inventory/service.ts）。
 */
import { shiftDate, zonedDate, type SiShop } from '../../../shared/sellerInventory'
import { codePrefixes, isValidProductCode, matchStoreSku, multiSkuConflict, nextCodes, normalizeProductCode } from '../../../shared/productCode'
import { platformOf } from '../../../shared/shopPlatform'
import {
  foldText,
  hashToWords,
  STORE_METRIC_DAYS,
  titleKey,
  type IdentityCandidate,
  type IdentityItem,
  type IdentityQueue,
  type StoreProduct,
  type StoreProductInput,
  type StoreProductRow,
  type StoreQuery,
  type StoreShop,
  type StyleCell,
  type StyleListRow,
} from '../../../shared/storeProducts'
import { shopPlatform } from '../shop-platforms'
import { sellerInventoryRepo } from '../seller-inventory/repo'
import { storeProductsRepo as repo, type IndexPatch } from './repo'
import { createSellerPages } from './sellerPages'

type Deps = {
  now: () => number
  shops: () => Promise<SiShop[]>
  /** 商品库和选品里登记过的款号 */
  knownCodes: () => Promise<string[]>
  download: (url: string) => Promise<Buffer>
  session: <T>(shop: SiShop, work: (session: { api: (input: any) => Promise<unknown> }) => Promise<T>) => Promise<T>
}
const defaultDeps: Deps = {
  now: () => Date.now(),
  shops: async () => (await import('../seller-inventory/service')).sellerInventoryService.listShops(),
  knownCodes: async () => [...(await (await import('../product-codes/service')).productCodesService.knownCodes())],
  download: async (url) => {
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) })
    if (!response.ok) throw new Error(`HTTP_${response.status}`)
    return Buffer.from(await response.arrayBuffer())
  },
  session: async (shop, work) => await pages.use(shop, work),
}
const pages = createSellerPages(async (shop) => {
  const { SellerSession } = await import('../seller-inventory/browser')
  return new SellerSession({ shopKey: shop.shopKey, region: shop.region })
})
let deps: Deps = defaultDeps
export function setStoreProductsTestDependencies(next: Partial<Deps>) {
  deps = { ...defaultDeps, ...next }
  indexedKey = ''
  backfilled = false
}

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))
/** 大计算切成小段：每算 8 毫秒让一次，别的操作照样马上响应 */
function slicer() {
  let since = performance.now()
  return async () => {
    if (performance.now() - since < 8) return
    await breathe()
    since = performance.now()
  }
}
const CHUNK = 100
/** 同步时每读完一天数据都会变：15 秒内不重复算，页面先看上一次的 */
const REINDEX_GAP_MS = 15_000

let indexedKey = ''
let indexedAt = 0
let indexing: Promise<void> | null = null
/** 刚打开软件：上次算好的还在，先给页面看，后台再核对一遍 */
let soft = false
let backfilled = false
let known: { at: number; codes: ReadonlySet<string> } = { at: 0, codes: new Set() }

/** 图片地址里不变的那一段（~ 后面是尺寸和签名） */
const uriOf = (url: string) => { try { return decodeURIComponent(new URL(url).pathname).replace(/^\/+/, '').split('~')[0] } catch { return url } }

/** 以前只存了规格：第一次打开先用规格拼出商品，同步一次后就有状态、草稿和全部图片 */
function backfill(shops: SiShop[]) {
  if (backfilled) return
  backfilled = true
  const have = repo.shopTotals()
  const missing = shops.filter((shop) => !have.get(shop.shopKey))
  if (!missing.length) return
  const byShop = new Map<string, Map<string, StoreProductInput>>()
  for (const sku of sellerInventoryRepo.listPlatformSkus(missing.map((shop) => shop.shopKey))) {
    let products = byShop.get(sku.shopKey)
    if (!products) byShop.set(sku.shopKey, (products = new Map()))
    let product = products.get(sku.productId)
    if (!product) products.set(sku.productId, (product = { productId: sku.productId, title: sku.productName, status: 'unknown', imageUri: sku.image ? uriOf(sku.image) : undefined, image: sku.image ? { thumb: sku.image, url: sku.image } : undefined, stock: 0, skus: [] }))
    const stock = Math.max(0, sku.stockAvailable)
    product.skus.push({ skuId: sku.skuId, code: sku.sellerSku, name: sku.skuName, price: sku.price, stock })
    product.stock += stock
    if (sku.price !== undefined) {
      product.priceMin = Math.min(product.priceMin ?? sku.price, sku.price)
      product.priceMax = Math.max(product.priceMax ?? sku.price, sku.price)
    }
  }
  for (const shop of missing) {
    const products = byShop.get(shop.shopKey)
    if (products?.size) repo.replaceShop({ platform: platformOf(shop), shopKey: shop.shopKey, products: [...products.values()], now: deps.now() })
  }
}

/** 一个商品有哪些款号：手工绑定 > 标题 > 商家编码 */
export function identify(product: Pick<StoreProduct, 'shopKey' | 'title' | 'skus'>, mappings: ReadonlyMap<string, string>, codes: ReadonlySet<string>): Pick<IndexPatch, 'codes' | 'via' | 'conflict'> {
  const own = new Map<string, { code: string; price?: number; stock: number }>()
  let via = ''
  let conflict = ''
  for (const sku of product.skus.length ? product.skus : [{ skuId: '', code: '', name: '', stock: 0, price: undefined }]) {
    const hit = matchStoreSku({ title: product.title, sellerSku: sku.code, singleSku: product.skus.length <= 1, manual: mappings.get(`${product.shopKey}:${sku.skuId}`), known: codes })
    if (hit.conflict && !conflict) conflict = `${hit.conflict.title}\n${hit.conflict.sellerSku}`
    if (!hit.code) continue
    via ||= hit.via || ''
    const link = own.get(hit.code)
    if (link) {
      link.stock += sku.stock
      if (sku.price !== undefined) link.price = Math.min(link.price ?? sku.price, sku.price)
    } else own.set(hit.code, { code: hit.code, price: sku.price, stock: sku.stock })
  }
  const mixed = multiSkuConflict({ title: product.title, skus: product.skus.map((sku) => ({ sellerSku: sku.code, manual: mappings.get(`${product.shopKey}:${sku.skuId}`) })), known: codes })
  if (mixed) conflict ||= `${mixed.title}\n${mixed.sellerSku}`
  return { codes: [...own.values()], via, conflict }
}

const searchText = (product: StoreProduct, codes: IndexPatch['codes'], shopName = '') => foldText([product.title, product.productId, ...codes.map((item) => item.code), ...product.skus.map((sku) => sku.code), shopName].join(' '))

async function reindex(shops: SiShop[], codes: ReadonlySet<string>) {
  const mappings = sellerInventoryRepo.listMappings()
  const names = new Map(shops.map((shop) => [shop.shopKey, shop]))
  const metrics = new Map<string, ReturnType<typeof repo.metrics>>()
  for (const shop of shops) {
    metrics.set(shop.shopKey, repo.metrics(shop.shopKey, shiftDate(zonedDate(deps.now(), shop.timezone), -STORE_METRIC_DAYS)))
    await breathe()
  }
  for (let after = ''; ; ) {
    const page = repo.page(after, CHUNK)
    if (!page.length) break
    after = page[page.length - 1].id
    repo.saveIndex(page.map((product) => {
      const found = identify(product, mappings, codes)
      const own = metrics.get(product.shopKey)
      const hit = own?.get(product.productId)
      return {
        id: product.id,
        ...found,
        views: own?.size ? hit?.views || 0 : null,
        sold: own?.size ? hit?.sold || 0 : null,
        search: searchText(product, found.codes, names.get(product.shopKey)?.name),
      }
    }))
    // 让界面先响应，再算下一批
    await breathe()
  }
}

const hardKey = (shops: SiShop[]) => `${sellerInventoryRepo.mappingVersion()}|${[...known.codes].sort().join(',')}|${shops.map((shop) => `${shop.shopKey}:${shop.name}`).join(',')}`
const indexKey = (shops: SiShop[]) => `${repo.version()}|${repo.cardsVersion()}|${zonedDate(deps.now(), shops[0]?.timezone || 'Asia/Ho_Chi_Minh')}|${hardKey(shops)}`

/** 数据变了才重新算；同时只算一次 */
async function ready(): Promise<SiShop[]> {
  const shops = await deps.shops()
  backfill(shops)
  if (deps.now() - known.at > 10_000 || !indexedKey) known = { at: deps.now(), codes: new Set((await deps.knownCodes()).map(normalizeProductCode).filter(Boolean)) }
  if (indexing) {
    if (soft) return shops
    await indexing
  }
  const key = indexKey(shops)
  if (key === indexedKey) return shops
  if (indexedKey.endsWith(hardKey(shops)) && deps.now() - indexedAt < REINDEX_GAP_MS) return shops
  soft = !indexedKey && repo.indexed()
  const work = reindex(shops, known.codes)
    .then(() => { indexedKey = key; indexedAt = deps.now() })
    .finally(() => { indexing = null; soft = false })
  indexing = work
  if (soft) {
    work.catch((error) => console.warn('[store-products] 核对款号失败', (error as Error).message))
    return shops
  }
  await work
  return shops
}

const named = (shops: SiShop[]) => {
  const names = new Map(shops.map((shop) => [shop.shopKey, shop.name]))
  return (product: StoreProductRow): StoreProductRow => ({ ...product, shopName: names.get(product.shopKey) || product.shopKey })
}
const keys = (shops: SiShop[]) => shops.map((shop) => shop.shopKey)
const sumOrNull = (values: Array<number | null>) => (values.some((value) => value !== null) ? values.reduce<number>((sum, value) => sum + (value || 0), 0) : null)
const STATUS_RANK = ['live', 'review', 'unknown', 'other', 'off', 'draft']

export function styleRow(code: string, links: Array<{ product: StoreProductRow; price?: number; stock: number }>): StyleListRow {
  const cells = new Map<string, StyleCell>()
  for (const { product, price, stock } of links) {
    const cell = cells.get(product.shopKey)
    if (!cell) {
      cells.set(product.shopKey, { shopKey: product.shopKey, price, priceMax: price, stock, status: product.status, ids: [product.id] })
      continue
    }
    cell.stock += stock
    cell.ids.push(product.id)
    if (price !== undefined) {
      cell.price = Math.min(cell.price ?? price, price)
      cell.priceMax = Math.max(cell.priceMax ?? price, price)
    }
    if (STATUS_RANK.indexOf(product.status) < STATUS_RANK.indexOf(cell.status)) cell.status = product.status
  }
  const lead = links.find((link) => link.product.image) || links[0]
  return {
    code,
    title: lead?.product.title || '',
    image: lead?.product.image?.thumb,
    stock: links.reduce((sum, link) => sum + link.stock, 0),
    views: sumOrNull(links.map((link) => link.product.views)),
    sold: sumOrNull(links.map((link) => link.product.sold)),
    ids: links.map((link) => link.product.id),
    cells: [...cells.values()],
  }
}

/* ------------------------------------------------------------------ 认同款 */

/** 两张主图差多少位以内算「很像」（256 位）；用真实店铺试过：406 对同款里 385 对在 30 以内，不同款极少 */
export const SIMILAR_LIMIT = 30
const scan = { done: 0, total: 0, running: false }
type Guess = { id: string; code: string; reason: 'image' | 'title'; score: number }
type Similar = { rows: Array<{ id: string; guesses: Guess[] }>; groups: string[][]; codes: string[] }
let similarCache: { index: string; at: number; key: string; value: Promise<Similar> } | null = null
/** 待确认的一次给页面这么多，处理完再补；总数另外给 */
const QUEUE_LIMIT = 60
/** 一组里最多摆这么多个商品 */
const GROUP_LIMIT = 12

export async function imageHash(buffer: Buffer): Promise<string> {
  const sharp = (await import('sharp')).default
  // 先裁掉四周的留白再比：同一张图在不同店留白常常不一样
  const base = sharp(buffer).rotate().flatten({ background: '#ffffff' })
  const trimmed = await base.clone().trim({ threshold: 18 }).toBuffer().catch(() => base.toBuffer())
  const pixels = await sharp(trimmed).resize(17, 16, { fit: 'fill' }).grayscale().raw().toBuffer()
  let hex = ''
  for (let y = 0; y < 16; y += 1) {
    let bits = 0
    for (let x = 0; x < 16; x += 1) bits = (bits << 1) | (pixels[y * 17 + x] > pixels[y * 17 + x + 1] ? 1 : 0)
    hex += (bits & 0xffff).toString(16).padStart(4, '0')
  }
  return hex
}

/** 后台把还没算过的主图算出指纹；算过的记着，以后不用再下载 */
async function scanImages(shops: string[]) {
  if (scan.running) return
  scan.running = true
  try {
    const have = repo.hashes()
    const wanted = [...new Map(repo.pictures(shops).filter((item) => item.image_uri && item.thumb && !have.has(item.image_uri)).map((item) => [item.image_uri, item])).values()]
    scan.done = 0
    scan.total = wanted.length
    let next = 0
    const batch: Array<{ uri: string; hash: string }> = []
    const flush = () => { if (batch.length) repo.saveHashes(batch.splice(0)) }
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < wanted.length) {
        const item = wanted[next++]
        try {
          batch.push({ uri: item.image_uri, hash: await imageHash(await deps.download(item.thumb!)) })
        } catch {
          // 这张下次再试
        }
        scan.done += 1
        if (batch.length >= 40) flush()
      }
    }))
    flush()
  } finally {
    scan.running = false
  }
}

/** 在一长条指纹里找出很像的（从第 from 个开始）。前 64 位差太多的马上跳过，几千万次比较也只要一两秒 */
function near(words: Uint32Array, flat: Uint32Array, from: number): Array<{ at: number; distance: number }> {
  const hits: Array<{ at: number; distance: number }> = []
  for (let base = from * 8; base < flat.length; base += 8) {
    let total = 0
    for (let i = 0; i < 8; i += 1) {
      let x = words[i] ^ flat[base + i]
      x -= (x >>> 1) & 0x55555555
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
      total += Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24
      if (total > SIMILAR_LIMIT) break
    }
    if (total <= SIMILAR_LIMIT) hits.push({ at: base / 8, distance: total })
  }
  return hits
}
const pack = (list: Array<{ words: Uint32Array | null }>) => {
  const flat = new Uint32Array(list.length * 8)
  list.forEach((item, index) => flat.set(item.words!, index * 8))
  return flat
}

/** 没认出款号的商品，各自最像哪些已有的款 */
function similar(shops: string[]): Promise<Similar> {
  const hashes = repo.hashes()
  const key = `${indexedKey}|${hashes.size}`
  if (similarCache?.key === key) return similarCache.value
  // 图片还在一张张算：隔一会儿再重新比，不跟着每一批重来
  if (scan.running && scan.total > 500 && similarCache?.index === indexedKey && deps.now() - similarCache.at < 15_000) return similarCache.value
  const value = compare(shops, hashes)
  similarCache = { index: indexedKey, at: deps.now(), key, value }
  value.catch(() => { similarCache = null })
  return value
}

async function compare(shops: string[], hashes: Map<string, string>): Promise<Similar> {
  const rest = slicer()
  const pictures = repo.pictures(shops)
  const unknown = pictures.filter((item) => !item.code)
  const coded = pictures.filter((item) => item.code).map((item) => ({ ...item, words: hashes.has(item.image_uri) ? hashToWords(hashes.get(item.image_uri)!) : null }))
  await rest()
  // 标题一字不差的款；同一个标题用在 3 个以上的款就是通用标题，不能当依据
  const titles = new Map<string, Map<string, string>>()
  for (const item of coded) {
    const title = titleKey(item.title)
    if (title.length >= 12) {
      const own = titles.get(title)
      if (!own) titles.set(title, new Map([[item.code, item.id]]))
      else if (own.size <= 3 && !own.has(item.code)) own.set(item.code, item.id)
    }
    await rest()
  }
  const views = new Map(pictures.map((item) => [item.id, item.views || 0]))
  const pool = coded.filter((item) => item.words)
  const flat = pack(pool)
  const rows = new Map<string, Guess[]>()
  for (const item of unknown) {
    const best = new Map<string, Guess>()
    const offer = (id: string, code: string, reason: 'image' | 'title', score: number) => { if ((best.get(code)?.score ?? -1) < score) best.set(code, { id, code, reason, score }) }
    const hash = hashes.get(item.image_uri)
    if (hash) {
      const words = hashToWords(hash)
      for (const hit of near(words, flat, 0)) offer(pool[hit.at].id, pool[hit.at].code, 'image', 1 - hit.distance / 256)
    }
    const same = titles.get(titleKey(item.title))
    if (same && same.size <= 3) for (const [code, id] of same) offer(id, code, 'title', 0.8)
    if (best.size) rows.set(item.id, [...best.values()].sort((a, b) => b.score - a.score).slice(0, 4))
    await rest()
  }
  // 都没款号、互相很像的：常见的是同一款在两个店各上了一条
  const loose = unknown.filter((item) => !rows.has(item.id) && hashes.has(item.image_uri)).map((item) => ({ id: item.id, words: hashToWords(hashes.get(item.image_uri)!) }))
  const looseFlat = pack(loose)
  const root = loose.map((_, index) => index)
  const find = (index: number): number => (root[index] === index ? index : (root[index] = find(root[index])))
  for (let i = 0; i < loose.length; i += 1) {
    for (const hit of near(loose[i].words, looseFlat, i + 1)) root[find(hit.at)] = find(i)
    await rest()
  }
  const groups = new Map<number, string[]>()
  loose.forEach((item, index) => {
    const own = groups.get(find(index))
    if (own) own.push(item.id)
    else groups.set(find(index), [item.id])
  })
  const seen = (id: string) => views.get(id) || 0
  return {
    // 最像的、看的人多的排前面
    rows: [...rows].map(([id, guesses]) => ({ id, guesses })).sort((a, b) => b.guesses[0].score - a.guesses[0].score || seen(b.id) - seen(a.id)),
    groups: [...groups.values()].filter((ids) => ids.length > 1).map((ids) => ids.sort((a, b) => seen(b) - seen(a))).sort((a, b) => seen(b[0]) - seen(a[0])),
    codes: [...new Set(coded.map((item) => item.code))],
  }
}

function nextCode(used: string[]) {
  const top = codePrefixes(used)[0]
  return top ? nextCodes(`${top.prefix}${top.last + 1}`, 1, used)[0] || '' : ''
}
/** 「不是同款」记的是平台编号：换电脑、重新添加店铺后还认得 */
const productIdOf = (id: string) => id.slice(id.lastIndexOf(':') + 1)
const notKey = (id: string, code: string) => `not:${id.slice(0, id.indexOf(':'))}:${productIdOf(id)}:${code}`

/** 正在读的图片：详情和提前读撞上同一个商品时只读一次 */
const reading = new Map<string, Promise<void>>()
function readImages(shop: SiShop, product: StoreProductRow): Promise<void> {
  let work = reading.get(product.id)
  if (!work) {
    work = deps.session(shop, async (session) => {
      const images = await shopPlatform(product.platform).readImages({ shop: { shopKey: shop.shopKey, region: shop.region, timezone: shop.timezone, sellerId: shop.state.sellerId }, session: session as never, now: deps.now() }, product.productId)
      repo.saveImages(product.id, images, deps.now())
    }).finally(() => reading.delete(product.id))
    reading.set(product.id, work)
  }
  return work
}
/** 提前读失败的店歇一会儿：登录过期、断网时不反复开网页 */
const resting = new Map<string, number>()
const REST_MS = 5 * 60_000
const PRELOAD_MAX = 24
const PRELOAD_AT_ONCE = 2

export const storeProductsService = {
  async shops(): Promise<StoreShop[]> {
    const shops = await ready()
    return shops.map((shop) => {
      const counts = repo.counts({}, [shop.shopKey])
      return { shopKey: shop.shopKey, platform: platformOf(shop), name: shop.name, region: shop.region, loginState: shop.loginState, products: counts.all, lastSyncAt: shop.state.lastSyncAt, problem: shop.state.stageErrors?.products || shop.state.lastSyncError || undefined, counts }
    })
  },

  async list(query: StoreQuery = {}) {
    const shops = await ready()
    const page = repo.query(query, keys(shops))
    return { ...page, rows: page.rows.map(named(shops)) }
  },

  async counts(query: StoreQuery = {}) {
    return repo.counts(query, keys(await ready()))
  },

  async styles(query: StoreQuery = {}) {
    const { total, codes } = repo.styles(query, keys(await ready()))
    return { total, rows: codes.map(({ code, links }) => styleRow(code, links)) }
  },

  /** 全选：当前筛选条件下的全部编号 */
  async ids(query: StoreQuery = {}) {
    return repo.ids(query, keys(await ready()))
  },

  async get(ids: string[]): Promise<StoreProductRow[]> {
    const shops = await ready()
    return repo.get((Array.isArray(ids) ? ids : []).map(String).slice(0, 500)).map(named(shops))
  },

  /** 按平台商品编号找（从商品分析、选品等页面跳过来） */
  async byProductIds(productIds: string[]): Promise<StoreProductRow[]> {
    const shops = await ready()
    const wanted = (Array.isArray(productIds) ? productIds : []).map(String).filter(Boolean).slice(0, 200)
    return repo.get(shops.flatMap((shop) => wanted.map((productId) => `${platformOf(shop)}:${shop.shopKey}:${productId}`))).map(named(shops))
  },

  /** 一个款在各店的链接 */
  async style(code: string) {
    const shops = await ready()
    const links = repo.byCodes([normalizeProductCode(code)], keys(shops)).get(normalizeProductCode(code)) || []
    return links.map((link) => ({ ...named(shops)(link.product), price: link.price, styleStock: link.stock }))
  },

  /** 打开详情时现读一次全部主图（后台还没补到的） */
  async loadImages(id: string) {
    const shops = await ready()
    const [product] = repo.get([id])
    const shop = product && shops.find((item) => item.shopKey === product.shopKey)
    if (!product || !shop) throw new Error('STORE_PRODUCT_NOT_FOUND')
    await readImages(shop, product)
    resting.delete(shop.shopKey)
    return repo.get([id]).map(named(shops))[0]
  },

  /** 看得见的、下一个要看的商品：提前把全部图片读好。读不到就算了，打开详情时会再读 */
  async preloadImages(ids: string[]): Promise<StoreProductRow[]> {
    const shops = await ready()
    const wanted = repo.get((Array.isArray(ids) ? ids : []).map(String).slice(0, PRELOAD_MAX)).filter((item) => !item.imagesAt && item.status !== 'draft')
    const done: string[] = []
    let next = 0
    await Promise.all(Array.from({ length: Math.min(PRELOAD_AT_ONCE, wanted.length) }, async () => {
      while (next < wanted.length) {
        const product = wanted[next++]
        const shop = shops.find((item) => item.shopKey === product.shopKey)
        if (!shop || shop.loginState === 'expired' || deps.now() < (resting.get(shop.shopKey) || 0)) continue
        try {
          await readImages(shop, product)
          done.push(product.id)
        } catch (error) {
          if (String((error as Error)?.message) !== 'STORE_PRODUCT_NOT_FOUND') resting.set(shop.shopKey, deps.now() + REST_MS)
        }
      }
    }))
    return repo.get(done).map(named(shops))
  },

  async openEditor(id: string) {
    const [product] = repo.get([id])
    if (!product) throw new Error('STORE_PRODUCT_NOT_FOUND')
    const { sellerInventoryService } = await import('../seller-inventory/service')
    return await sellerInventoryService.openSellerCenter(product.shopKey, shopPlatform(product.platform).editorPath(product.productId))
  },

  /** 认作同一款：给这些商品的全部规格绑定款号；code 为空 = 取消手工绑定，回到自动识别 */
  async setCode(input: { ids: string[]; code: string }) {
    const code = normalizeProductCode(input?.code)
    if (code && !isValidProductCode(code)) throw new Error('款号要同时有字母和数字，比如 A-152')
    const shops = await ready()
    const products = repo.get((input?.ids || []).map(String).slice(0, 500))
    if (indexing) await indexing
    const fresh = indexedKey === indexKey(shops)
    sellerInventoryRepo.setMappings(products.flatMap((product) => product.skus.map((sku) => ({ skuKey: `${product.shopKey}:${sku.skuId}`, code }))))
    if (fresh) {
      // 只有这几个变了，不用把全部商品重算一遍
      const mappings = sellerInventoryRepo.listMappings()
      const name = named(shops)
      repo.saveIndex(products.map((product) => {
        const found = identify(product, mappings, known.codes)
        return { id: product.id, ...found, views: product.views, sold: product.sold, search: searchText(product, found.codes, name(product).shopName) }
      }))
      indexedKey = indexKey(shops)
    } else await ready()
    return repo.get(products.map((product) => product.id)).map(named(shops))
  },

  /** 待确认：先给算好的，图片指纹在后台接着算 */
  async identity(): Promise<IdentityQueue> {
    const shops = await ready()
    const own = keys(shops)
    void scanImages(own).catch((error) => console.warn('[store-products] 图片比对失败', (error as Error).message))
    const name = named(shops)
    const decided = new Set([...repo.decisions()].filter(([, item]) => item.decision !== 'ask').map(([key]) => key))
    const conflicts = repo.conflicts(own)
    const found = await similar(own)
    // 先定下要给页面哪些，再去取商品资料：两万个商品时这里可能有上千条
    const guesses = found.rows
      .map((item) => ({ id: item.id, guesses: item.guesses.filter((guess) => !decided.has(notKey(item.id, guess.code))) }))
      .filter((item) => item.guesses.length)
    const groupKey = (ids: string[]) => `grp:${ids.map(productIdOf).sort().join(',')}`
    const groups = found.groups.map((ids) => ids.slice(0, GROUP_LIMIT)).filter((ids) => !decided.has(groupKey(ids)))
    const duplicateKey = (code: string, ids: string[]) => `dup:${code}:${ids.map(productIdOf).sort().join(',')}`
    const duplicates = repo.duplicates(own).filter((item) => !decided.has(duplicateKey(item.code, item.ids)))
    const load = (ids: string[]) => repo.get(ids).map(name)
    const items: IdentityItem[] = [
      ...conflicts.slice(0, QUEUE_LIMIT).map(({ product, codes }) => ({ key: `conflict:${product.id}`, kind: 'conflict' as const, product: name(product), codes })),
      ...guesses.slice(0, QUEUE_LIMIT).flatMap((item): IdentityItem[] => {
        const [product] = load([item.id])
        const candidates = item.guesses.flatMap((guess): IdentityCandidate[] => load([guess.id]).map((other) => ({ code: guess.code, reason: guess.reason, score: guess.score, product: other })))
        return product && candidates.length ? [{ key: `similar:${item.id}`, kind: 'similar', product, candidates }] : []
      }),
      ...groups.slice(0, QUEUE_LIMIT).map((ids) => ({ key: groupKey(ids), kind: 'group' as const, products: load(ids) })),
      ...duplicates.slice(0, QUEUE_LIMIT).map((item) => ({ key: duplicateKey(item.code, item.ids), kind: 'duplicate' as const, code: item.code, products: load(item.ids) })),
    ]
    return {
      items,
      counts: { conflict: conflicts.length, similar: guesses.length, group: groups.length, duplicate: duplicates.length, unknown: repo.counts({}, own).nocode },
      nextCode: nextCode([...found.codes, ...known.codes]),
      scan: { ...scan },
    }
  },

  /** 不是同款 / 同店重复是正常的：记住，以后不再问；点错了 undo 再问 */
  async dismiss(input: { id?: string; code?: string; key?: string; undo?: boolean }) {
    const at = deps.now()
    // 撤销也留一条记录（ask），这样别的电脑同步过来也跟着撤销
    if (input?.key && /^(dup|grp):/.test(input.key)) repo.saveDecisions([{ key: input.key, decision: input.undo ? 'ask' : 'ok', updatedAt: at }])
    else {
      const [product] = repo.get([String(input?.id || '')])
      const code = normalizeProductCode(input?.code)
      if (!product || !code) throw new Error('STORE_PRODUCT_NOT_FOUND')
      repo.saveDecisions([{ key: notKey(product.id, code), decision: input.undo ? 'ask' : 'not', updatedAt: at }])
    }
    return { ok: true as const }
  },
}
