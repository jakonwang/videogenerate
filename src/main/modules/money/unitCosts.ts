/**
 * 每份进价 + 头程：全软件只认这一处。
 *
 * 进价有三个地方能填：投放中心的商品成本、达人中心的商品成本、「库存补货」的款号进价。
 * 改了一处，costSync.ts 会把另外几处写成一样。万一还是不一样：谁最后改的听谁的；同一时间改的，
 * 按商品填的（投放 → 达人）优先于按款号填的。0 和空都算没填，返回 null，绝不当成不要钱。
 * 算法（多件装、规格、款号对应、头程）和投放的真实保本线是同一份代码。
 */
import { getAppPaths } from '../../lib/paths'
import { normalizeCode } from '../../../shared/sellerInventory'
import { makeUnitCost, openReadonly, readCostIdentity, type CostIdentity } from './costBase'
import type { GmvMaxProductCost, GmvMaxStoreCost } from '../tiktok-gmv-max/types'

export type UnitCostSource = 'creator' | 'sku' | 'ads'
export type UnitCostLine = { shopKey: string; productId?: string; skuId?: string; sellerSku?: string; skuName?: string }
/** cost = 每份进价 + 头程（店铺当地币种）；「2 对装」的一份就是两件的钱 */
export type UnitCost = { cost: number; source: UnitCostSource }
export type UnitCostConflict = { shopKey: string; productId: string; name: string; used: UnitCostSource; costs: Partial<Record<UnitCostSource, number>> }
export type UnitCostBook = {
  /** 进价变过就会变，可以拿来当缓存的版本 */
  version: string
  costOf(line: UnitCostLine): UnitCost | null
  /** 几处填的不一样的商品（按一份一件算） */
  conflicts(): UnitCostConflict[]
}

type CreatorCost = { shopId: string; productId: string; skuId?: string; unitCost: number; updatedAt: number }
type SkuCost = { code: string; cost?: number; updatedAt?: number; costUpdatedAt?: number }
type Spec = { shopKey: string; productId: string; skuName: string; sellerSku: string; name: string }
export type UnitCostInput = {
  productCosts: GmvMaxProductCost[]
  storeCosts: GmvMaxStoreCost[]
  creatorCosts: CreatorCost[]
  skuCosts: SkuCost[]
  storeOfShop: Map<string, string>
  specs: Map<string, Spec>
  identity: CostIdentity
}

const positive = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : 0 }
/** 平手时的先后 */
const ORDER: UnitCostSource[] = ['ads', 'creator', 'sku']

export function buildUnitCosts(input: UnitCostInput, version = ''): UnitCostBook {
  const { identity, storeCosts, storeOfShop } = input
  const base = { storeCosts, storeOfShop, identity }
  const none = new Map<string, number>()
  const shared = input.productCosts.filter((item) => !item.campaignId)
  // 只借用头程：商品进价换成别处填的
  const mileOnly = shared.map((item): GmvMaxProductCost => ({ ...item, purchaseCost: '', variants: (item.variants || []).map((variant) => ({ ...variant, purchaseCost: '' })) }))

  const adsAt = new Map<string, number>()
  for (const item of shared) if (positive(item.purchaseCost) || item.variants?.some((variant) => positive(variant.purchaseCost))) adsAt.set(item.productId, Math.max(adsAt.get(item.productId) || 0, item.updatedAt || 0))

  // 达人中心按「店 + 商品（+ 规格）」填
  const creatorRows = new Map<string, CreatorCost>()
  for (const item of input.creatorCosts) if (positive(item.unitCost)) creatorRows.set(`${item.shopId}:${item.productId}:${item.skuId || '*'}`, item)
  const creatorOf = (line: { shopKey: string; productId: string; skuId: string }) =>
    (line.skuId ? creatorRows.get(`${line.shopKey}:${line.productId}:${line.skuId}`) : undefined) || creatorRows.get(`${line.shopKey}:${line.productId}:*`)

  const codeCosts = new Map<string, number>()
  const codeAt = new Map<string, number>()
  for (const item of input.skuCosts) {
    const code = normalizeCode(item.code)
    if (!code || !positive(item.cost)) continue
    codeCosts.set(code, positive(item.cost))
    codeAt.set(code, item.costUpdatedAt || item.updatedAt || 0)
  }

  const fromAds = makeUnitCost({ ...base, productCosts: shared, codeCosts: none })
  const fromCode = makeUnitCost({ ...base, productCosts: mileOnly, codeCosts })
  // 头程、多件装还是走同一套：把达人中心填的数当成这个商品的进价
  const creatorCache = new Map<string, ReturnType<typeof makeUnitCost>>()
  const fromCreator = (row: CreatorCost, line: Required<UnitCostLine>) => {
    const key = `${row.shopId}:${row.productId}:${row.skuId || '*'}`
    let read = creatorCache.get(key)
    if (!read) {
      const own = mileOnly.filter((item) => item.productId === row.productId)
      const price = String(row.unitCost)
      const rows = (own.length ? own : [{ productId: row.productId, storeId: storeOfShop.get(row.shopId) || '', updatedAt: 0, purchaseCost: '' } as GmvMaxProductCost]).map((item): GmvMaxProductCost => (row.skuId
        ? { ...item, variants: [...(item.variants || []).filter((variant) => String(variant.skuId || '') !== row.skuId), { id: row.skuId, skuId: row.skuId, name: line.skuName, purchaseCost: price } as NonNullable<GmvMaxProductCost['variants']>[number]] }
        : { ...item, purchaseCost: price }))
      creatorCache.set(key, read = makeUnitCost({ ...base, productCosts: rows, codeCosts: none }))
    }
    return read(line)
  }

  // 没给规格编号时（有的样品单只有商品编号）：这个商品的规格都是同一个款号才认
  const codeOfProduct = (shopKey: string, productId: string) => {
    const codes = new Set((identity.specs.get(productId) || []).map((spec) => identity.codeOf({ shopKey, skuId: spec.skuId, productId, sellerSku: spec.sellerSku })))
    return codes.size === 1 ? [...codes][0]! : ''
  }
  const complete = (line: UnitCostLine): Required<UnitCostLine> => {
    const skuId = String(line.skuId || '')
    const spec = skuId ? input.specs.get(`${line.shopKey}:${skuId}`) : undefined
    const productId = String(line.productId || spec?.productId || '')
    return { shopKey: line.shopKey, skuId, productId, sellerSku: line.sellerSku || spec?.sellerSku || (skuId ? '' : codeOfProduct(line.shopKey, productId)), skuName: line.skuName || spec?.skuName || '' }
  }
  const all = (line: Required<UnitCostLine>) => {
    const creator = creatorOf(line)
    const options: Array<UnitCost & { at: number }> = []
    const push = (source: UnitCostSource, cost: number | null, at: number) => { if (cost !== null) options.push({ source, cost, at }) }
    if (adsAt.has(line.productId)) push('ads', fromAds(line), adsAt.get(line.productId)!)
    if (creator) push('creator', fromCreator(creator, line), creator.updatedAt || 0)
    push('sku', fromCode(line), codeAt.get(identity.codeOf(line)) || 0)
    return options.sort((a, b) => b.at - a.at || ORDER.indexOf(a.source) - ORDER.indexOf(b.source))
  }

  const cache = new Map<string, UnitCost | null>()
  return {
    version,
    costOf(line) {
      const key = `${line.shopKey}|${line.productId || ''}|${line.skuId || ''}|${line.sellerSku || ''}|${line.skuName || ''}`
      const hit = cache.get(key)
      if (hit !== undefined) return hit
      const best = all(complete(line))[0]
      const value = best ? { cost: best.cost, source: best.source } : null
      cache.set(key, value)
      return value
    },
    conflicts() {
      const out: UnitCostConflict[] = []
      const seen = new Set<string>()
      for (const [id, spec] of input.specs) {
        const key = `${spec.shopKey}:${spec.productId}`
        if (seen.has(key)) continue
        const options = all({ shopKey: spec.shopKey, skuId: id.slice(spec.shopKey.length + 1), productId: spec.productId, sellerSku: spec.sellerSku, skuName: spec.skuName })
        if (options.length < 2 || options.every((item) => Math.abs(item.cost - options[0]!.cost) < 1)) continue
        seen.add(key)
        out.push({ shopKey: spec.shopKey, productId: spec.productId, name: spec.name, used: options[0]!.source, costs: Object.fromEntries(options.map((item) => [item.source, item.cost])) })
      }
      return out
    },
  }
}

/**
 * 投放的保本线用：和真实盈利同一份进价；这份认不出来的（比如商品已经从店铺表里没了）再按原来的算。
 */
export function withUnitCosts(book: Pick<UnitCostBook, 'costOf'>, fallback: ReturnType<typeof makeUnitCost>): ReturnType<typeof makeUnitCost> {
  return (line) => book.costOf(line)?.cost ?? fallback(line)
}

type Reader = NonNullable<ReturnType<typeof openReadonly>>
const FILES = ['tiktok-gmv-max.sqlite', 'tiktok-creator-hub.sqlite', 'seller-inventory.sqlite'] as const

function withDatabases<T>(run: (dbs: [Reader | null, Reader | null, Reader | null]) => T): T {
  const dbs = FILES.map((name) => {
    try { return openReadonly(name) } catch { return null }
  }) as [Reader | null, Reader | null, Reader | null]
  try {
    return run(dbs)
  } finally {
    for (const db of dbs) db?.close()
  }
}
/** 表还没建（没用过那个功能）就当没有 */
function rows<T>(db: Reader | null, sql: string): T[] {
  if (!db) return []
  try { return db.prepare(sql).all() as T[] } catch { return [] }
}

function fingerprint([ads, hub, shop]: [Reader | null, Reader | null, Reader | null]) {
  const stamp = (db: Reader | null, table: string) => JSON.stringify(rows(db, `SELECT COUNT(*) AS n, MAX(updated_at) AS at, SUM(updated_at % 1000003) AS mix FROM ${table}`)[0] || '')
  return [getAppPaths().dbDir, stamp(ads, 'gmv_product_costs'), stamp(ads, 'gmv_store_costs'), stamp(hub, 'ch_product_costs'), stamp(hub, 'ch_shops'),
    stamp(shop, 'si_platform_skus'), stamp(shop, 'si_mappings'), JSON.stringify(rows(shop, 'SELECT code, payload FROM si_sku_settings')), JSON.stringify(rows(shop, "SELECT COUNT(*) AS n, COUNT(NULLIF(code, '')) AS c FROM si_products"))].join('|')
}

/** 达人中心、款号这两处的进价改没改过（投放那边的自己另外看）。很快，可以放进缓存的键里 */
export function costEditsVersion(): string {
  return withDatabases(([, hub, shop]) => [
    JSON.stringify(rows(hub, 'SELECT COUNT(*) AS n, MAX(updated_at) AS at, SUM(updated_at % 1000003) AS mix FROM ch_product_costs')[0] || ''),
    JSON.stringify(rows(shop, "SELECT code, json_extract(payload, '$.cost') AS cost FROM si_sku_settings WHERE json_extract(payload, '$.cost') > 0 ORDER BY code")),
  ].join('|'))
}

let cached: { key: string; book: UnitCostBook } | null = null
let serial = 0

/** 三处进价没变就给上次那份；自己只读打开、用完就关，主线程和后台线程都能调。一批算一次，别放在循环里 */
export function readUnitCosts(): UnitCostBook {
  return withDatabases((dbs) => {
    const key = fingerprint(dbs)
    if (cached?.key === key) return cached.book
    const [ads, hub, shop] = dbs
    const parse = <T>(list: Array<{ payload: string }>) => list.map((row) => JSON.parse(row.payload) as T)
    const specs = new Map(rows<{ id: string; shopKey: string; productId: string; skuName: string; sellerSku: string; name: string }>(shop, "SELECT id, shop_key AS shopKey, json_extract(payload, '$.productId') AS productId, json_extract(payload, '$.skuName') AS skuName, json_extract(payload, '$.sellerSku') AS sellerSku, json_extract(payload, '$.productName') AS name FROM si_platform_skus")
      .map((row) => [row.id, { shopKey: row.shopKey, productId: String(row.productId || ''), skuName: String(row.skuName || ''), sellerSku: String(row.sellerSku || ''), name: String(row.name || '') }]))
    let identity: CostIdentity = { specs: new Map(), codeOf: (line) => normalizeCode(line.sellerSku) }
    try { if (shop) identity = readCostIdentity(shop) } catch { /* 店铺还没同步过 */ }
    const book = buildUnitCosts({
      // 给某个计划单独填的旧条目不看；没填过进价和头程的也不用读出来
      productCosts: parse<GmvMaxProductCost>(rows(ads, "SELECT payload FROM gmv_product_costs WHERE COALESCE(json_extract(payload, '$.campaignId'), '') = '' AND (CAST(json_extract(payload, '$.purchaseCost') AS REAL) > 0 OR CAST(json_extract(payload, '$.firstMileCost') AS REAL) > 0 OR json_array_length(payload, '$.variants') > 0)")),
      storeCosts: parse<GmvMaxStoreCost>(rows(ads, 'SELECT payload FROM gmv_store_costs')),
      creatorCosts: parse<CreatorCost>(rows(hub, 'SELECT payload FROM ch_product_costs')),
      skuCosts: parse<SkuCost>(rows(shop, 'SELECT payload FROM si_sku_settings')),
      storeOfShop: new Map(rows<{ id: string; storeId: string }>(hub, "SELECT id, COALESCE(NULLIF(shop_id, ''), json_extract(payload, '$.shopId')) AS storeId FROM ch_shops").map((row) => [row.id, String(row.storeId || '')])),
      specs,
      identity,
    }, `${process.pid}.${++serial}`)
    cached = { key, book }
    return book
  })
}
