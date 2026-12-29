/**
 * 店铺商品的本机表。搜索、筛选、排序都在 SQLite 里做，一次只取页面要显示的那几十行。
 * 款号、近 28 天数据是算出来写进同一行的（见 service.ts 的 reindex），查询时不用再算。
 */
import { normalizeProductCode } from '../../../shared/productCode'
import { SI_ORDER_STATUS } from '../../../shared/sellerInventory'
import { storeProductId, type ShopPlatformId } from '../../../shared/shopPlatform'
import {
  foldText,
  NOSALE_VIEWS,
  STORE_FILTERS,
  type StoreCounts,
  type StoreFilter,
  type StoreImage,
  type StoreProduct,
  type StoreProductInput,
  type StoreProductRow,
  type StoreProductStatus,
  type StoreQuery,
  type StoreSort,
} from '../../../shared/storeProducts'
import { sellerInventoryDatabase as db, transaction } from '../seller-inventory/repo'

/** 每次写商品加 1：款号和数据要重新算 */
let version = 0

/** 筛选排序的结果记住几份：往下滚只是从里面取下一段，不用每次重新查 */
const memo = new Map<string, unknown>()
const MEMO_SIZE = 12
function remember<T>(kind: string, query: StoreQuery, shops: string[], work: () => T): T {
  const { offset: _offset, limit: _limit, ...rest } = query
  const key = JSON.stringify([kind, rest, shops])
  if (memo.has(key)) return memo.get(key) as T
  const value = work()
  memo.set(key, value)
  if (memo.size > MEMO_SIZE) memo.delete(memo.keys().next().value!)
  return value
}
const slice = <T>(list: T[], query: StoreQuery) => { const from = Math.max(0, query.offset || 0); return list.slice(from, from + Math.min(200, query.limit || 60)) }

type Raw = { payload: string; code: string; codes: string; via: string; conflict: string; views: number | null; sold: number | null }
const COLUMNS = 'payload, code, codes, via, conflict, views, sold'
const row = (raw: Raw): StoreProductRow => ({
  ...(JSON.parse(raw.payload) as StoreProduct),
  shopName: '',
  codes: raw.codes ? raw.codes.split('\n') : [],
  codeVia: (raw.via || undefined) as StoreProductRow['codeVia'],
  conflict: Boolean(raw.conflict),
  views: raw.views === null ? null : Number(raw.views),
  sold: raw.sold === null ? null : Number(raw.sold),
})

const FILTER_SQL: Record<StoreFilter, string> = {
  all: '1',
  live: "status = 'live'",
  review: "(status = 'review' OR (status = 'live' AND info & 2))",
  off: "status = 'off'",
  draft: "status = 'draft'",
  other: "status = 'other'",
  unknown: "status = 'unknown'",
  nosale: `(status = 'live' AND views >= ${NOSALE_VIEWS} AND sold = 0)`,
  info: "(info & 1 AND status = 'live')",
  stock: "(status = 'live' AND stock <= 0)",
  nocode: "(code = '' AND status != 'draft')",
}
const SORT_SQL: Record<StoreSort, string> = { views: 'COALESCE(views, -1)', sold: 'COALESCE(sold, -1)', price: 'COALESCE(price, 0)', stock: 'stock', changed: 'changed_at', created: 'created_at' }

const infoFlags = (product: Pick<StoreProductInput, 'missing' | 'revision'>) => (product.missing?.length ? 1 : 0) | (product.revision === 'review' ? 2 : 0)

const like = (word: string) => `%${word.replace(/[\\%_]/g, '\\$&')}%`

function where(query: StoreQuery, shops: string[], filter = true) {
  const parts = [`shop_key IN (${shops.map(() => '?').join(',') || "''"})`]
  const params: unknown[] = [...shops]
  if (query.platform) { parts.push('platform = ?'); params.push(query.platform) }
  if (query.shopKey) { parts.push('shop_key = ?'); params.push(query.shopKey) }
  for (const word of foldText(query.q).split(/\s+/).filter(Boolean).slice(0, 8)) { parts.push("search LIKE ? ESCAPE '\\'"); params.push(like(word)) }
  if (filter && query.filter && query.filter !== 'all') parts.push(FILTER_SQL[query.filter])
  if (query.keys) { parts.push("(shop_key || ':' || product_id) IN (SELECT value FROM json_each(?))"); params.push(JSON.stringify(query.keys.map(String).slice(0, 5000))) }
  return { sql: parts.join(' AND '), params }
}

export type IndexPatch = { id: string; codes: Array<{ code: string; price?: number; stock: number }>; via: string; conflict: string; views: number | null; sold: number | null; search: string }

export const storeProductsRepo = {
  version: () => version,

  /** 一个店读全了：更新、新增，并删掉店里已经没有的。图片和算好的款号留着 */
  replaceShop(input: { platform: ShopPlatformId; shopKey: string; products: StoreProductInput[]; now: number; keepDrafts?: boolean }) {
    const before = new Map((db().prepare('SELECT id, status, image_uri, payload FROM si_products WHERE shop_key = ?').all(input.shopKey) as Array<{ id: string; status: string; image_uri: string; payload: string }>).map((item) => [item.id, item]))
    const insert = db().prepare(`INSERT INTO si_products (id, platform, shop_key, product_id, status, price, stock, info, created_at, changed_at, image_uri, images_at, title, thumb, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, price = excluded.price, stock = excluded.stock, info = excluded.info, created_at = excluded.created_at, changed_at = excluded.changed_at, image_uri = excluded.image_uri, images_at = excluded.images_at, title = excluded.title, thumb = excluded.thumb, payload = excluded.payload`)
    const remove = db().prepare('DELETE FROM si_products WHERE id = ?')
    const removeCodes = db().prepare('DELETE FROM si_product_codes WHERE product_key = ?')
    transaction(() => {
      for (const product of input.products) {
        const id = storeProductId(input.platform, input.shopKey, product.productId)
        const old = before.get(id)
        before.delete(id)
        const last = old ? (JSON.parse(old.payload) as StoreProduct) : undefined
        // 主图没换：补好的其余图片接着用；换了就重新补
        const keep = last && last.images.length > 1 && (!product.imageUri || old?.image_uri === product.imageUri)
        const images = keep ? last.images : product.image ? [product.image] : last?.images || []
        const imagesAt = keep ? last.imagesAt || 0 : 0
        const value: StoreProduct = { ...product, id, platform: input.platform, shopKey: input.shopKey, images, imagesAt: imagesAt || undefined, updatedAt: input.now }
        const info = infoFlags(product)
        insert.run(id, input.platform, input.shopKey, product.productId, product.status, product.priceMin ?? null, product.stock, info, product.createdAt || 0, product.changedAt || 0, product.imageUri || '', imagesAt, product.title, product.image?.thumb || '', JSON.stringify(value))
      }
      for (const [id, old] of before) {
        if (input.keepDrafts && old.status === 'draft') continue
        remove.run(id)
        removeCodes.run(id)
      }
    })
    version += 1
    memo.clear()
  },

  /** 每个商品的规格上次读全是什么时候 */
  skuReads(shopKey: string) {
    return new Map((db().prepare("SELECT product_id, json_extract(payload, '$.skusAt') AS at, changed_at FROM si_products WHERE shop_key = ?").all(shopKey) as Array<{ product_id: string; at: number | null; changed_at: number }>).filter((item) => item.at).map((item) => [item.product_id, { at: Number(item.at), changedAt: Number(item.changed_at) || 0 }]))
  },

  /** 还只有第 1 张图的商品：看的人多的先补；七天前补过、商品又改过的重新补 */
  missingImages(shopKey: string, limit: number): string[] {
    const stale = Date.now() - 7 * 86_400_000
    return (db().prepare("SELECT product_id FROM si_products WHERE shop_key = ? AND status != 'draft' AND (images_at = 0 OR (images_at < changed_at AND images_at < ?)) ORDER BY (images_at = 0) DESC, (status = 'live') DESC, COALESCE(views, -1) DESC, id LIMIT ?").all(shopKey, stale, limit) as Array<{ product_id: string }>).map((item) => item.product_id)
  },

  saveImages(id: string, images: StoreImage[], at: number) {
    const raw = db().prepare('SELECT payload FROM si_products WHERE id = ?').get(id) as { payload: string } | undefined
    if (!raw) return
    const value = JSON.parse(raw.payload) as StoreProduct
    db().prepare('UPDATE si_products SET images_at = ?, payload = ? WHERE id = ?').run(at, JSON.stringify({ ...value, images: images.length ? images : value.images, imagesAt: at }), id)
  },

  /** 刚改过的商品：不等下次更新，先把这一行改对 */
  patch(id: string, change: Pick<Partial<StoreProduct>, 'missing' | 'revision' | 'status' | 'title'>) {
    const raw = db().prepare('SELECT payload FROM si_products WHERE id = ?').get(id) as { payload: string } | undefined
    if (!raw) return
    const value = { ...(JSON.parse(raw.payload) as StoreProduct), ...change }
    db().prepare('UPDATE si_products SET info = ?, status = ?, title = ?, payload = ? WHERE id = ?').run(infoFlags(value), value.status, value.title, JSON.stringify(value), id)
    // 标题变了，款号和搜索要重新算
    if (change.title !== undefined) version += 1
    memo.clear()
  },

  /** 店里删掉了：本机也不再列出来 */
  drop(id: string) {
    transaction(() => {
      db().prepare('DELETE FROM si_products WHERE id = ?').run(id)
      db().prepare('DELETE FROM si_product_codes WHERE product_key = ?').run(id)
    })
    version += 1
    memo.clear()
  },

  /** 恢复回来的一个商品：先放进来，其余图片和规格下次更新再补全 */
  add(platform: ShopPlatformId, shopKey: string, product: StoreProductInput, now: number) {
    const id = storeProductId(platform, shopKey, product.productId)
    if (db().prepare('SELECT 1 FROM si_products WHERE id = ?').get(id)) return this.patch(id, { status: product.status })
    const value: StoreProduct = { ...product, id, platform, shopKey, images: product.image ? [product.image] : [], updatedAt: now }
    db().prepare('INSERT INTO si_products (id, platform, shop_key, product_id, status, price, stock, info, created_at, changed_at, image_uri, images_at, title, thumb, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)')
      .run(id, platform, shopKey, product.productId, product.status, product.priceMin ?? null, product.stock, infoFlags(product), product.createdAt || 0, product.changedAt || 0, product.imageUri || '', product.title, product.image?.thumb || '', JSON.stringify(value))
    version += 1
    memo.clear()
  },

  /** 改完价格、库存后刚读回来的数：商品和规格两张表一起改对 */
  patchSkus(id: string, fresh: Array<{ skuId: string; price?: number; stock: number; promo?: number }>) {
    const raw = db().prepare('SELECT payload FROM si_products WHERE id = ?').get(id) as { payload: string } | undefined
    if (!raw) return
    const value = JSON.parse(raw.payload) as StoreProduct
    const now = new Map(fresh.map((sku) => [sku.skuId, sku]))
    value.skus = value.skus.map((sku) => {
      const next = now.get(sku.skuId)
      return next ? { ...sku, price: next.price ?? sku.price, stock: Math.max(0, next.stock), promo: next.promo } : sku
    })
    const prices = value.skus.map((sku) => sku.price).filter((price): price is number => price !== undefined)
    if (prices.length) {
      value.priceMin = Math.min(...prices)
      value.priceMax = Math.max(...prices)
    }
    value.stock = value.skus.reduce((sum, sku) => sum + sku.stock, 0)
    const read = db().prepare('SELECT payload FROM si_platform_skus WHERE id = ?')
    const write = db().prepare('UPDATE si_platform_skus SET payload = ? WHERE id = ?')
    transaction(() => {
      db().prepare('UPDATE si_products SET price = ?, stock = ?, payload = ? WHERE id = ?').run(value.priceMin ?? null, value.stock, JSON.stringify(value), id)
      for (const sku of fresh) {
        const key = `${value.shopKey}:${sku.skuId}`
        const old = read.get(key) as { payload: string } | undefined
        if (!old) continue
        const item = JSON.parse(old.payload)
        // 已下单没发的那几件不变
        const held = Math.max(0, (Number(item.stockTotal) || 0) - (Number(item.stockAvailable) || 0))
        write.run(JSON.stringify({ ...item, price: sku.price ?? item.price, stockAvailable: sku.stock, stockTotal: sku.stock + held }), key)
      }
    })
    version += 1
    memo.clear()
  },

  query(query: StoreQuery, shops: string[]) {
    const ids = this.ids(query, shops)
    return { rows: this.get(slice(ids, query)), total: ids.length }
  },

  ids(query: StoreQuery, shops: string[]): string[] {
    return remember('ids', query, shops, () => {
      const { sql, params } = where(query, shops)
      return (db().prepare(`SELECT id FROM si_products WHERE ${sql} ORDER BY ${query.q ? '(code = ?) DESC, ' : ''}${SORT_SQL[query.sort || 'views']} ${query.asc ? 'ASC' : 'DESC'}, id`).all(...params, ...(query.q ? [normalizeProductCode(query.q)] : [])) as Array<{ id: string }>).map((item) => item.id)
    })
  },

  counts(query: StoreQuery, shops: string[]): StoreCounts {
    return remember('counts', { platform: query.platform, shopKey: query.shopKey, q: query.q }, shops, () => {
      const { sql, params } = where(query, shops, false)
      const result = db().prepare(`SELECT ${STORE_FILTERS.map((key) => `COUNT(CASE WHEN ${FILTER_SQL[key]} THEN 1 END) AS f_${key}`).join(', ')} FROM si_products WHERE ${sql}`).get(...params) as Record<string, number>
      return Object.fromEntries(STORE_FILTERS.map((key) => [key, Number(result[`f_${key}`]) || 0])) as StoreCounts
    })
  },

  get(ids: string[]): StoreProductRow[] {
    const statement = db().prepare(`SELECT ${COLUMNS} FROM si_products WHERE id = ?`)
    return ids.map((id) => statement.get(id) as Raw | undefined).filter((raw): raw is Raw => Boolean(raw)).map(row)
  },

  /** 按款式看：一行一个款，带它在各店的链接 */
  styles(query: StoreQuery, shops: string[]) {
    const found = remember('styles', query, shops, () => {
      const { sql, params } = where(query, shops)
      // 没有筛选、没有搜索时不用先挑商品
      const narrowed = Boolean(query.platform || query.shopKey || query.keys || foldText(query.q) || (query.filter && query.filter !== 'all'))
      const own = `p.shop_key IN (${shops.map(() => '?').join(',') || "''"})`
      const from = `FROM si_product_codes c JOIN si_products p ON p.id = c.product_key WHERE ${narrowed ? `c.code IN (SELECT code FROM si_product_codes WHERE product_key IN (SELECT id FROM si_products WHERE ${sql})) AND ` : ''}${own}`
      const all = [...(narrowed ? params : []), ...shops]
      const sort = query.sort === 'stock' ? 'SUM(c.stock)' : query.sort === 'price' ? 'MIN(c.price)' : query.sort === 'sold' ? 'SUM(COALESCE(p.sold, -1))' : query.sort === 'changed' ? 'MAX(p.changed_at)' : query.sort === 'created' ? 'MAX(p.created_at)' : 'SUM(COALESCE(p.views, -1))'
      return (db().prepare(`SELECT c.code AS code ${from} GROUP BY c.code ORDER BY ${query.q ? '(c.code = ?) DESC, ' : ''}${sort} ${query.asc ? 'ASC' : 'DESC'}, c.code`).all(...all, ...(query.q ? [normalizeProductCode(query.q)] : [])) as Array<{ code: string }>).map((item) => item.code)
    })
    const codes = slice(found, query)
    const links = this.byCodes(codes, shops)
    return { total: found.length, codes: codes.map((code) => ({ code, links: links.get(code) || [] })) }
  },

  byCodes(codes: string[], shops: string[]) {
    const result = new Map<string, Array<{ product: StoreProductRow; price?: number; stock: number }>>()
    if (!codes.length || !shops.length) return result
    const own = new Set(shops)
    const statement = db().prepare(`SELECT c.price AS c_price, c.stock AS c_stock, ${COLUMNS.split(', ').map((name) => `p.${name} AS ${name}`).join(', ')} FROM si_product_codes c JOIN si_products p ON p.id = c.product_key WHERE c.code = ? ORDER BY COALESCE(p.views, -1) DESC, p.id`)
    for (const code of codes) {
      result.set(code, (statement.all(code) as Array<Raw & { c_price: number | null; c_stock: number }>).map((raw) => ({ product: row(raw), price: raw.c_price ?? undefined, stock: Number(raw.c_stock) || 0 })).filter((item) => own.has(item.product.shopKey)))
    }
    return result
  },

  /** 这个店里标题一模一样的：没有款号时也认得出是同一个 */
  byTitles(titles: string[], shopKey: string) {
    const wanted = new Set(titles)
    const result = new Map<string, StoreProductRow[]>()
    const ids = (db().prepare("SELECT id, json_extract(payload, '$.title') AS title FROM si_products WHERE shop_key = ?").all(shopKey) as Array<{ id: string; title: string }>).filter((item) => item.title && wanted.has(item.title)).map((item) => item.id)
    for (const product of this.get(ids)) result.set(product.title, [...(result.get(product.title) || []), product])
    return result
  },

  /** 认款号用的精简数据，不解析图片等大字段之外的内容 */
  page(afterId: string, limit: number): StoreProduct[] {
    return (db().prepare('SELECT payload FROM si_products WHERE id > ? ORDER BY id LIMIT ?').all(afterId, limit) as Array<{ payload: string }>).map((item) => JSON.parse(item.payload) as StoreProduct)
  },

  saveIndex(patches: IndexPatch[]) {
    const current = db().prepare('SELECT codes, via, conflict, views, sold, search FROM si_products WHERE id = ?')
    const update = db().prepare('UPDATE si_products SET code = ?, codes = ?, via = ?, conflict = ?, views = ?, sold = ?, search = ? WHERE id = ?')
    const clear = db().prepare('DELETE FROM si_product_codes WHERE product_key = ?')
    const link = db().prepare('INSERT OR REPLACE INTO si_product_codes (product_key, code, price, stock) VALUES (?, ?, ?, ?)')
    const links = db().prepare('SELECT code, price, stock FROM si_product_codes WHERE product_key = ? ORDER BY code')
    const sign = (list: Array<{ code: string; price?: number | null; stock: number }>) => list.map((item) => `${item.code}|${item.price ?? ''}|${item.stock}`).sort().join('\n')
    let changed = false
    transaction(() => {
      for (const patch of patches) {
        const codes = patch.codes.map((item) => item.code).join('\n')
        const old = current.get(patch.id) as { codes: string; via: string; conflict: string; views: number | null; sold: number | null; search: string } | undefined
        if (!old) continue
        // 没变就不写：两万个商品大多数时候只有几个变了
        if (old.codes !== codes || old.via !== patch.via || old.conflict !== patch.conflict || old.views !== patch.views || old.sold !== patch.sold || old.search !== patch.search) {
          update.run(patch.codes[0]?.code || '', codes, patch.via, patch.conflict, patch.views, patch.sold, patch.search, patch.id)
          changed = true
        }
        if (sign(links.all(patch.id) as Array<{ code: string; price: number | null; stock: number }>) !== sign(patch.codes)) {
          changed = true
          clear.run(patch.id)
          for (const item of patch.codes) link.run(patch.id, item.code, item.price ?? null, item.stock)
        }
      }
    })
    if (changed) memo.clear()
  },

  /** 近 N 天每个商品看过的人和订单；只有读到过商品卡数据的店才有 */
  metrics(shopKey: string, from: string) {
    const rows = db().prepare("SELECT product_id, SUM(viewers) AS views, SUM(json_extract(payload, '$.skuOrders')) AS sold FROM si_product_cards WHERE shop_key = ? AND date >= ? GROUP BY product_id").all(shopKey, from) as Array<{ product_id: string; views: number; sold: number }>
    const found = new Map(rows.map((item) => [item.product_id, { views: Number(item.views) || 0, sold: Number(item.sold) || 0 }]))
    // 商品卡数据里的单数只有从商品卡下的单；直播、达人、广告卖出去的在订单里，两边取多的（订单没同步的店照旧）
    if (!found.size) return found
    const productOf = new Map((db().prepare("SELECT sku_id, json_extract(payload, '$.productId') AS product_id FROM si_platform_skus WHERE shop_key = ?").all(shopKey) as Array<{ sku_id: string; product_id: string | number | null }>).map((item) => [item.sku_id, String(item.product_id ?? '')]))
    const orders = new Map<string, Set<string>>()
    // 两张表在 SQL 里连着查要好几秒，分开读再对上只要 0.1 秒
    for (const line of db().prepare(`SELECT DISTINCT sku_id, order_id FROM si_order_lines WHERE shop_key = ? AND date >= ? AND status NOT IN (${SI_ORDER_STATUS.unpaid}, ${SI_ORDER_STATUS.cancelled})`).all(shopKey, from) as Array<{ sku_id: string; order_id: string }>) {
      const productId = productOf.get(line.sku_id)
      if (productId) orders.set(productId, (orders.get(productId) || new Set()).add(line.order_id))
    }
    for (const [productId, ids] of orders) {
      const hit = found.get(productId)
      found.set(productId, { views: hit?.views || 0, sold: Math.max(hit?.sold || 0, ids.size) })
    }
    return found
  },
  cardsVersion(): string {
    const value = db().prepare('SELECT COUNT(*) AS n, MAX(fetched_at) AS at FROM si_product_card_fetch').get() as { n: number; at: number }
    return `${value.n}:${value.at}`
  },

  /** 每个商品都算过款号了（刚同步进来的还没有） */
  indexed(): boolean {
    return Boolean(db().prepare('SELECT 1 FROM si_products LIMIT 1').get()) && !db().prepare("SELECT 1 FROM si_products WHERE search = '' LIMIT 1").get()
  },

  shopTotals() {
    return new Map((db().prepare('SELECT shop_key, COUNT(*) AS n FROM si_products GROUP BY shop_key').all() as Array<{ shop_key: string; n: number }>).map((item) => [item.shop_key, Number(item.n)]))
  },

  conflicts(shops: string[]) {
    return (db().prepare(`SELECT ${COLUMNS} FROM si_products WHERE conflict != '' AND shop_key IN (${shops.map(() => '?').join(',') || "''"}) ORDER BY COALESCE(views, -1) DESC`).all(...shops) as Raw[]).map((raw) => ({ product: row(raw), codes: raw.conflict.split('\n') }))
  },

  /** 比图用：编号、款号、主图 */
  pictures(shops: string[]) {
    const own = new Set(shops)
    return (db().prepare("SELECT id, shop_key, product_id, code, image_uri, title, thumb, views FROM si_products WHERE status != 'draft'").all() as Array<{ id: string; shop_key: string; product_id: string; code: string; image_uri: string; title: string; thumb: string | null; views: number | null }>).filter((item) => own.has(item.shop_key))
  },
  hashes() {
    return new Map((db().prepare('SELECT uri, hash FROM si_image_hash').all() as Array<{ uri: string; hash: string }>).map((item) => [item.uri, item.hash]))
  },
  saveHashes(rows: Array<{ uri: string; hash: string }>) {
    const insert = db().prepare('INSERT OR REPLACE INTO si_image_hash (uri, hash) VALUES (?, ?)')
    transaction(() => { for (const item of rows) insert.run(item.uri, item.hash) })
  },

  /** 同一个店里一个款号有几条链接 */
  duplicates(shops: string[]) {
    return (db().prepare(`SELECT c.code AS code, p.shop_key AS shop_key, GROUP_CONCAT(p.id, '\n') AS ids FROM si_product_codes c JOIN si_products p ON p.id = c.product_key WHERE p.status != 'draft' AND p.shop_key IN (${shops.map(() => '?').join(',') || "''"}) GROUP BY c.code, p.shop_key HAVING COUNT(*) > 1 ORDER BY c.code`).all(...shops) as Array<{ code: string; shop_key: string; ids: string }>).map((item) => ({ code: item.code, shopKey: item.shop_key, ids: item.ids.split('\n') }))
  },

  decisions() {
    return new Map((db().prepare('SELECT key, decision, updated_at FROM si_identity').all() as Array<{ key: string; decision: string; updated_at: number }>).map((item) => [item.key, { decision: item.decision, updatedAt: Number(item.updated_at) }]))
  },
  saveDecisions(rows: Array<{ key: string; decision: string; updatedAt: number }>) {
    const insert = db().prepare('INSERT OR REPLACE INTO si_identity (key, decision, updated_at) VALUES (?, ?, ?)')
    transaction(() => { for (const item of rows) insert.run(item.key, item.decision, item.updatedAt) })
  },
}

export type { StoreProductStatus }
