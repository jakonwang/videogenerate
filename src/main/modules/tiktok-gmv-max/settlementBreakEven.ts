/**
 * 真实保本 ROI（结算口径）。
 *
 * 软件原来的保本线按「售价 − 估的费率」算，偏低。这里按 TikTok 真正结算给你的钱算：
 *   每件剩下 = 每件结算 − 进价 − 头程
 *   保本 ROI = 每件实付 ÷ 每件剩下 ÷（1 − 取消占比）× 广告实际扣款倍数（见 money/adFees.ts）
 * 进价只认你填过的（商品 / 规格 / 款号），店铺默认进价不算；缺了就是「算不出」，绝不拿估的数凑。
 * 只读订单库，在投放的后台线程里跑，不占主线程。
 */
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { adFactorOf, refreshAdFactors } from '../money/adFees'
import { linkSpecs, type ProductSpec } from '../../../shared/productSpecs'
import { normalizeCode, SI_ORDER_STATUS } from '../../../shared/sellerInventory'
import { shiftDate } from './diagnosis'
import type { GmvMaxCampaign, GmvMaxProductCost, GmvMaxStoreCost } from './types'

/** 看下单 45～10 天前的订单：太新的还没结算、还会取消 */
const FROM_DAYS = 45
const TO_DAYS = 10
/** 至少这么多结算过的订单才算数 */
export const MIN_SETTLED_ORDERS = 10
/** 计划里至少这么多成交的款算得出，才给整个计划的保本线 */
export const MIN_COVERAGE = 0.9

export type OrderRow = { shopKey: string; orderId: string; skuId: string; productId: string; sellerSku: string; skuName: string; date: string; quantity: number; amount: number; status: number; affiliate?: boolean }
export type SettlementRow = { shopKey: string; orderId: string; tradeType: number; settled: boolean; settlement: number }

/**
 * margin：每卖 1 块（含后来取消的）最后剩几毛，已扣进价、头程、平台费、达人佣金、取消；没扣广告费。
 * 已经除过 adFactor（后台花 1 块、实际扣几块），所以直接和后台花费比就对；要真实金额的再乘回 adFactor。
 */
export type ProductMargin = { productId: string; margin: number | null; adFactor?: number; settledOrders: number; cancelShare: number; missing?: 'cost' | 'orders' }

export type CampaignBreakEven = { roi: number | null; coverage: number; missingProducts: string[] }

const positive = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : 0 }

/** 「2 đôi」「3 cặp」「2 pairs」一份里有几件；整个规格名就是「combo 2」的也算，后面还带别的字的不猜；认不出就当 1 件 */
export function packSize(skuName: string) {
  const match = /^\s*combo\s*(\d{1,2})\s*$/iu.exec(String(skuName || '')) || /(?:^|\D)(\d{1,2})\s*(?:đôi|doi|cặp|cap|chiếc|chiec|cái|cai|sợi|bộ|pairs?|pcs|件|对|對|条)(?![\p{L}])/iu.exec(String(skuName || ''))
  const size = Number(match?.[1])
  return size >= 1 && size <= 20 ? size : 1
}

/** 一行订单是哪个款号、一个商品有哪些规格 */
export type CostIdentity = { codeOf(line: Pick<OrderRow, 'shopKey' | 'skuId' | 'productId' | 'sellerSku'>): string; specs: Map<string, ProductSpec[]> }

/** 款号依次看：手动对应 → 卖家款号 → 软件认出来的商品款号。最后一种只认单规格、没有争议的商品 */
export function readCostIdentity(db: Pick<Database, 'prepare'>): CostIdentity {
  const specs = new Map<string, ProductSpec[]>()
  for (const row of db.prepare("SELECT sku_id AS skuId, json_extract(payload, '$.productId') AS productId, json_extract(payload, '$.skuName') AS name, json_extract(payload, '$.sellerSku') AS sellerSku FROM si_platform_skus").all() as Array<{ skuId: string; productId: string; name: string; sellerSku: string }>) {
    const productId = String(row.productId || '')
    if (!productId) continue
    const list = specs.get(productId) || []
    list.push({ skuId: row.skuId, name: String(row.name || ''), sellerSku: String(row.sellerSku || '') })
    specs.set(productId, list)
  }
  const manual = new Map((db.prepare("SELECT sku_key AS key, code FROM si_mappings WHERE code <> ''").all() as Array<{ key: string; code: string }>).map((row) => [row.key, normalizeCode(row.code)]))
  // 店铺商品表是后来才有的，旧库里可能没有
  const hasProducts = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'si_products'").all().length > 0
  const known = new Map((hasProducts ? db.prepare("SELECT product_id AS productId, code FROM si_products WHERE platform = 'tiktok' AND code <> '' AND conflict = '' AND instr(codes, char(10)) = 0").all() as Array<{ productId: string; code: string }> : [])
    .filter((row) => specs.get(row.productId)?.length === 1).map((row) => [row.productId, normalizeCode(row.code)]))
  return { specs, codeOf: (line) => manual.get(`${line.shopKey}:${line.skuId}`) || normalizeCode(line.sellerSku) || known.get(line.productId) || '' }
}

/** 填进价时给选的规格；店铺还没同步过就是空的 */
export function listProductSpecs(productId: string): ProductSpec[] {
  const db = productId ? openReadonly('seller-inventory.sqlite') : null
  if (!db) return []
  try {
    return readCostIdentity(db).specs.get(productId) || []
  } catch (error) {
    console.warn('[GMV MAX] 商品规格读不出来', error instanceof Error ? error.message : error)
    return []
  } finally {
    db.close()
  }
}

/** 每份的进价 + 头程；没填过进价返回 null */
export function makeUnitCost(input: { productCosts: GmvMaxProductCost[]; storeCosts: GmvMaxStoreCost[]; codeCosts: Map<string, number>; storeOfShop: Map<string, string>; identity?: CostIdentity }) {
  // 同一商品可能有好几条（专给某个计划的旧条目不看）；取最近改的
  const byProduct = new Map<string, GmvMaxProductCost>()
  for (const item of input.productCosts) {
    if (item.campaignId) continue
    const current = byProduct.get(item.productId)
    if (!current || (positive(item.purchaseCost) ? 1 : 0) * 1e15 + item.updatedAt > (positive(current.purchaseCost) ? 1 : 0) * 1e15 + current.updatedAt) byProduct.set(item.productId, item)
  }
  const firstMile = new Map<string, number>()
  for (const item of input.storeCosts) if (positive(item.firstMileCost)) firstMile.set(item.storeId, positive(item.firstMileCost))
  const linked = new Map<string, NonNullable<GmvMaxProductCost['variants']>>()
  const linkedVariants = (product: GmvMaxProductCost) => {
    let variants = linked.get(product.productId)
    if (!variants) linked.set(product.productId, variants = linkSpecs(product.variants || [], input.identity?.specs.get(product.productId) || []))
    return variants
  }
  return (line: Pick<OrderRow, 'shopKey' | 'skuId' | 'productId' | 'sellerSku' | 'skuName'>): number | null => {
    const product = byProduct.get(line.productId)
    const variant = (product?.variants?.length ? linkedVariants(product) : undefined)?.find((item) => String(item.skuId || '') === line.skuId)
    const pack = packSize(line.skuName)
    const code = input.codeCosts.get(input.identity ? input.identity.codeOf(line) : normalizeCode(line.sellerSku)) || 0
    const goods = positive(variant?.purchaseCost) || (positive(product?.purchaseCost) || code) * pack
    if (!goods) return null
    const mile = positive(variant?.firstMileCost) || positive(product?.firstMileCost) || firstMile.get(input.storeOfShop.get(line.shopKey) || '') || Math.max(0, ...firstMile.values())
    return goods + mile * pack
  }
}

export function productMargins(input: { lines: OrderRow[]; settlements: SettlementRow[]; unitCost: ReturnType<typeof makeUnitCost>; /** 这家店铺后台每花 1 块广告费，实际扣几块 */ adFactorOfShop?: (shopKey: string) => number }): Map<string, ProductMargin> {
  const money = new Map<string, number>()
  for (const row of input.settlements) {
    // 1 是订单、2 是调整；提现之类的不算
    if (!row.settled || (row.tradeType !== 1 && row.tradeType !== 2)) continue
    const key = `${row.shopKey}:${row.orderId}`
    money.set(key, (money.get(key) || 0) + row.settlement)
  }
  const orders = new Map<string, OrderRow[]>()
  const totals = new Map<string, { all: number; cancelled: number }>()
  const shopOf = new Map<string, string>()
  for (const line of input.lines) {
    if (!line.productId || line.status === SI_ORDER_STATUS.unpaid || !(line.amount > 0) || !(line.quantity > 0)) continue
    const total = totals.get(line.productId) || { all: 0, cancelled: 0 }
    total.all += line.amount
    if (line.status === SI_ORDER_STATUS.cancelled) total.cancelled += line.amount
    totals.set(line.productId, total)
    shopOf.set(line.productId, line.shopKey)
    const key = `${line.shopKey}:${line.orderId}`
    const bucket = orders.get(key)
    if (bucket) bucket.push(line)
    else orders.set(key, [line])
  }
  const sums = new Map<string, { orders: number; paid: number; settled: number; cost: number; unknown: number }>()
  for (const [key, lines] of orders) {
    const settled = money.get(key)
    const productId = lines[0]!.productId
    // 一单里有几款商品，结算的钱拆不开，不拿来算
    if (settled === undefined || lines.some((line) => line.productId !== productId || line.status === SI_ORDER_STATUS.cancelled)) continue
    const sum = sums.get(productId) || { orders: 0, paid: 0, settled: 0, cost: 0, unknown: 0 }
    const costs = lines.map((line) => { const cost = input.unitCost(line); return cost === null ? null : cost * line.quantity })
    if (costs.some((cost) => cost === null)) sum.unknown += 1
    else {
      sum.orders += 1
      sum.settled += settled
      sum.paid += lines.reduce((total, line) => total + line.amount, 0)
      sum.cost += costs.reduce<number>((total, cost) => total + (cost || 0), 0)
    }
    sums.set(productId, sum)
  }
  return new Map([...totals].map(([productId, total]) => {
    const sum = sums.get(productId)
    const cancelShare = total.all > 0 ? total.cancelled / total.all : 0
    const settledOrders = (sum?.orders || 0) + (sum?.unknown || 0)
    const missing = !sum || settledOrders < MIN_SETTLED_ORDERS ? 'orders' as const
      : sum.orders < MIN_SETTLED_ORDERS || sum.unknown > settledOrders * (1 - MIN_COVERAGE) ? 'cost' as const : undefined
    const adFactor = input.adFactorOfShop?.(shopOf.get(productId)!) || 1
    const margin = missing || !sum ? null : (sum.settled - sum.cost) / sum.paid * (1 - cancelShare) / adFactor
    return [productId, { productId, margin, adFactor, settledOrders, cancelShare, missing }] as const
  }))
}

/** 按每款的成交占比合成整个计划的保本 ROI */
export function campaignBreakEven(shares: Array<{ productId: string; revenue: number }>, margins: Map<string, ProductMargin>): CampaignBreakEven {
  const rows = shares.filter((item) => item.revenue > 0)
  const total = rows.reduce((sum, item) => sum + item.revenue, 0)
  let covered = 0
  let left = 0
  const missingProducts: string[] = []
  for (const item of rows) {
    const margin = margins.get(item.productId)?.margin
    if (margin === null || margin === undefined) { missingProducts.push(item.productId); continue }
    covered += item.revenue
    left += item.revenue * margin
  }
  const coverage = total > 0 ? covered / total : 0
  return { roi: coverage >= MIN_COVERAGE && left > 0 ? covered / left : null, coverage, missingProducts }
}

/** 直播计划不给每款明细：按这家店不是达人带的订单搭配，取卖得多的那九成里最难回本的一款，宁可算高 */
export function liveBreakEven(shares: Array<{ productId: string; revenue: number }>, margins: Map<string, ProductMargin>): CampaignBreakEven {
  const total = shares.reduce((sum, item) => sum + Math.max(0, item.revenue), 0)
  const main: typeof shares = []
  let seen = 0
  for (const item of [...shares].sort((a, b) => b.revenue - a.revenue)) {
    if (!(total > 0) || seen >= total * MIN_COVERAGE) break
    main.push(item)
    seen += item.revenue
  }
  const base = campaignBreakEven(main, margins)
  if (base.roi === null) return base
  const worst = Math.min(...main.map((item) => margins.get(item.productId)?.margin).filter((value): value is number => typeof value === 'number'))
  return { ...base, roi: worst > 0 ? 1 / worst : null }
}

type Database = { prepare(sql: string): { all(...params: unknown[]): unknown[] }; close(): unknown }

/** 只读打开另一个本地库；没有就返回 null */
export function openReadonly(name: string): Database | null {
  const path = join(getAppPaths().dbDir, name)
  if (!existsSync(path)) return null
  try {
    const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => Database }
    return new DatabaseSync(path, { readOnly: true })
  } catch {
    const BetterSqlite = require('better-sqlite3') as new (path: string, options?: { readonly?: boolean; fileMustExist?: boolean }) => Database
    return new BetterSqlite(path, { readonly: true, fileMustExist: true })
  }
}

export type BreakEvenBook = {
  forCampaign(campaign: GmvMaxCampaign, shares: Array<{ productId: string; revenue: number }>): CampaignBreakEven
  margins: Map<string, ProductMargin>
  /** 商品 → 后台库存按近 7 天的卖法还能撑几天；没卖过的不在里面 */
  stockDays: Map<string, number>
}

/** 算好的每款保本线存一份：订单库要在后台线程里读一两秒，商品页、首页、店长在主线程直接看这份，和投放提醒是同一批数 */
const savedPath = () => join(getAppPaths().dbDir, 'settlement-margins.json')

export function saveMargins(margins: Map<string, ProductMargin>) {
  const path = savedPath()
  try {
    const temp = `${path}.${process.pid}.tmp`
    writeFileSync(temp, JSON.stringify([...margins.values()].filter((item) => item.margin !== null).map((item) => [item.productId, item.margin, item.adFactor || 1])))
    renameSync(temp, path)
  } catch (error) {
    console.warn('[GMV MAX] 真实保本线没存下来', error instanceof Error ? error.message : error)
  }
}

let savedCache: { key: string; value: Map<string, number>; adFactors: Map<string, number> } | null = null
const SAVED_DAYS = 3
const isOld = (mtimeMs: number, now: number) => now - mtimeMs > SAVED_DAYS * 86_400_000
/** 算好过，但超过 3 天没重算：旧数不能当现在的看，用到的地方显示「还算不出」。从没算过的不算过期 */
export function savedMarginsExpired(now = Date.now()): boolean {
  try { return isOld(statSync(savedPath()).mtimeMs, now) } catch { return false }
}
/** 商品 → 每卖 1 块最后剩几毛（结算口径，已折算广告实际扣款）。只有算得出的；还没算过、超过 3 天没重算就是空的 */
export const readSavedMargins = (now = Date.now()): Map<string, number> => readSavedBook(now)?.value || new Map()
/** 和上面同一批：商品 → 后台每花 1 块、店铺余额实际扣几块 */
export const readSavedAdFactors = (now = Date.now()): Map<string, number> => readSavedBook(now)?.adFactors || new Map()

function readSavedBook(now: number) {
  try {
    const path = savedPath()
    const stat = statSync(path)
    if (isOld(stat.mtimeMs, now)) return null
    const key = `${path}|${stat.mtimeMs}|${stat.size}`
    if (savedCache?.key !== key) {
      const rows = (JSON.parse(readFileSync(path, 'utf8')) as Array<[string, number, number?]>).filter(([id, margin]) => id && Number.isFinite(margin))
      savedCache = { key, value: new Map(rows.map(([id, margin]) => [id, margin])), adFactors: new Map(rows.map(([id, , factor]) => [id, Number(factor) || 1])) }
    }
    return savedCache
  } catch {
    return null
  }
}

const EMPTY: CampaignBreakEven = { roi: null, coverage: 0, missingProducts: [] }

/** 读一遍订单和结算，之后每个计划直接查。没有订单库就都是「算不出」。 */
export function loadBreakEvenBook(input: { today: string; productCosts: GmvMaxProductCost[]; storeCosts: GmvMaxStoreCost[] }): BreakEvenBook {
  const none: BreakEvenBook = { margins: new Map(), stockDays: new Map(), forCampaign: () => EMPTY }
  let db: Database | null = null
  try {
    db = openReadonly('seller-inventory.sqlite')
    if (!db) return none
    const from = shiftDate(input.today, -FROM_DAYS)
    const to = shiftDate(input.today, -TO_DAYS)
    const productOf = new Map((db.prepare("SELECT id, json_extract(payload, '$.productId') AS productId FROM si_platform_skus").all() as Array<{ id: string; productId: string }>).map((row) => [row.id, String(row.productId || '')]))
    const read = (start: string, end: string) => (db!.prepare("SELECT shop_key AS shopKey, order_id AS orderId, sku_id AS skuId, seller_sku AS sellerSku, json_extract(payload, '$.skuName') AS skuName, date, quantity, amount, status FROM si_order_lines WHERE date >= ? AND date <= ?")
      .all(start, end) as Array<Omit<OrderRow, 'productId'>>).map((row): OrderRow => ({ ...row, skuName: String(row.skuName || ''), productId: productOf.get(`${row.shopKey}:${row.skuId}`) || '' }))
    const lines = read(from, to)
    const settlements = (db.prepare("SELECT shop_key AS shopKey, status, json_extract(payload, '$.orderId') AS orderId, json_extract(payload, '$.tradeType') AS tradeType, json_extract(payload, '$.settlement') AS settlement FROM si_settlements WHERE placed_date >= ?")
      .all(shiftDate(from, -1)) as Array<{ shopKey: string; status: string; orderId: string; tradeType: number; settlement: number }>)
      .map((row): SettlementRow => ({ shopKey: row.shopKey, orderId: String(row.orderId), tradeType: Number(row.tradeType), settled: row.status === 'settled', settlement: Number(row.settlement) || 0 }))
    const codeCosts = new Map((db.prepare('SELECT code, payload FROM si_sku_settings').all() as Array<{ code: string; payload: string }>).map((row) => [normalizeCode(row.code), positive(JSON.parse(row.payload).cost)]))
    for (const [code, cost] of codeCosts) if (!cost) codeCosts.delete(code)

    // 店铺后台和投放用的店铺编号不一样：看商品编号对得上哪家
    const storeOfProduct = new Map(input.productCosts.map((item) => [item.productId, item.storeId]))
    const votes = new Map<string, Map<string, number>>()
    for (const [id, productId] of productOf) {
      const storeId = storeOfProduct.get(productId)
      if (!storeId) continue
      const shopKey = id.slice(0, id.lastIndexOf(':'))
      const vote = votes.get(shopKey) || new Map<string, number>()
      vote.set(storeId, (vote.get(storeId) || 0) + 1)
      votes.set(shopKey, vote)
    }
    const storeOfShop = new Map([...votes].map(([shopKey, vote]) => [shopKey, [...vote].sort((a, b) => b[1] - a[1])[0]![0]]))
    // 算不出不影响保本线：沿用上次的倍数
    const gmv = openReadonly('tiktok-gmv-max.sqlite')
    try { refreshAdFactors({ today: input.today, shop: db, gmv, storeOfShop }) } catch (error) { console.warn('[GMV MAX] 广告实际扣款算不出', error instanceof Error ? error.message : error) } finally { gmv?.close() }
    const margins = productMargins({ lines, settlements, unitCost: makeUnitCost({ ...input, codeCosts, storeOfShop, identity: readCostIdentity(db) }), adFactorOfShop: (key) => adFactorOf(storeOfShop.get(key) || '') })
    saveMargins(margins)

    const sold = new Map<string, number>()
    for (const line of read(shiftDate(input.today, -7), shiftDate(input.today, -1))) if (line.productId && line.status !== SI_ORDER_STATUS.unpaid && line.status !== SI_ORDER_STATUS.cancelled) sold.set(line.productId, (sold.get(line.productId) || 0) + line.quantity)
    const stock = new Map((db.prepare("SELECT json_extract(payload, '$.productId') AS productId, SUM(json_extract(payload, '$.stockAvailable')) AS stock FROM si_platform_skus GROUP BY 1").all() as Array<{ productId: string; stock: number }>).map((row) => [String(row.productId || ''), Number(row.stock) || 0]))
    const stockDays = new Map([...sold].filter(([id]) => stock.has(id)).map(([id, units]) => [id, stock.get(id)! / (units / 7)]))

    let recent: OrderRow[] | null = null
    const affiliate = affiliateOrderKeys(input.today)
    const liveShares = (storeId: string) => {
      recent ??= read(shiftDate(input.today, -14), shiftDate(input.today, -1))
      const byProduct = new Map<string, number>()
      for (const line of recent) {
        if (storeOfShop.get(line.shopKey) !== storeId || line.status === SI_ORDER_STATUS.unpaid || affiliate.has(orderKey(line))) continue
        const id = line.productId || `#${line.skuId}`
        byProduct.set(id, (byProduct.get(id) || 0) + line.amount)
      }
      return [...byProduct].map(([productId, revenue]) => ({ productId, revenue }))
    }
    // 直播要读的先读好，读完就关库
    const live = new Map<string, CampaignBreakEven>()
    for (const storeId of new Set(storeOfShop.values())) live.set(storeId, liveBreakEven(liveShares(storeId), margins))
    return { margins, stockDays, forCampaign: (campaign, shares) => (campaign.campaignType === 'LIVE' ? live.get(campaign.storeId) || EMPTY : campaignBreakEven(shares, margins)) }
  } catch (error) {
    console.warn('[GMV MAX] 真实保本线读不出来', error instanceof Error ? error.message : error)
    return none
  } finally {
    db?.close()
  }
}

/** 达人订单里的编号是四舍五入过的数字，两边都按同样的方式取才对得上 */
export function orderKey(line: { shopKey: string; orderId: string; skuId: string }) {
  return `${line.shopKey}:${String(Number(line.orderId))}:${String(Number(line.skuId))}`
}

function affiliateOrderKeys(today: string) {
  const db = openReadonly('tiktok-creator-hub.sqlite')
  if (!db) return new Set<string>()
  try {
    const rows = db.prepare("SELECT shop_id AS shopKey, json_extract(payload, '$.orderId') AS orderId, json_extract(payload, '$.skuId') AS skuId FROM ch_orders WHERE created_at >= ?")
      .all(Date.parse(`${shiftDate(today, -16)}T00:00:00Z`)) as Array<{ shopKey: string; orderId: string; skuId: string }>
    return new Set(rows.map(orderKey))
  } catch {
    return new Set<string>()
  } finally {
    db.close()
  }
}
