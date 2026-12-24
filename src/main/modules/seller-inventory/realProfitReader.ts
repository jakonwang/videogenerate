/**
 * 真实盈利的取数：只读打开四个本地库（店铺、达人、投放 + 进价），算好每家店每天的账。
 * 在后台线程里跑（workers/shopProfitWorker.ts），不碰主线程、不写库。算法在 shared/realProfit.ts。
 */
import { looseId } from '../../../shared/bigId'
import type { CreatorHubOrder, CreatorHubProductCost, CreatorHubSample } from '../../../shared/creatorHub'
import { isShipped, sampleCostParts } from '../../../shared/creatorHubFulfillment'
import { orderCommissions } from '../../../shared/creatorMoney'
import { adFeeRate, computeRealDays, profitRange, sliceRealShop, sumRealDays, type ProfitPeriod, type RealAdFee, type RealAdPay, type RealAds, type RealCommission, type RealCompass, type RealLine, type RealProfitDay, type RealProfitShop, type RealSample, type RealSettlement, type RealShopDays } from '../../../shared/realProfit'
import { normalizeCode, shiftDate, zonedDate } from '../../../shared/sellerInventory'
import { readUnitCosts, type UnitCostBook } from '../money/unitCosts'
import { openReadonly, readCostIdentity, type CostIdentity } from '../tiktok-gmv-max/settlementBreakEven'
import { orderClock } from '../tiktok-creator-hub/moneyFacts'
import { buildSampleCosts } from '../tiktok-creator-hub/sampleCosts'

export type RealProfitShopRef = { shopKey: string; name: string; region: string; currency: string; timezone: string; /** 关联的投放店；rate：广告币种 → 店铺币种 */ ads?: { storeId: string; name: string; rate: number } }
export type RealProfitRequest = { period: ProfitPeriod | number; now: number; shops: RealProfitShopRef[] }
export type RealProfitRead = { shops: Array<RealProfitShop & { before: RealProfitDay[] }>; strayAds: Array<{ storeId: string; cost: number }> }

type Reader = NonNullable<ReturnType<typeof openReadonly>>
/** 平时一次算到 200 天前，切时间段不用重算 */
const BASE_DAYS = 200

const all = <T>(db: Reader | null, sql: string, ...params: unknown[]): T[] => (db ? db.prepare(sql).all(...params) as T[] : [])
/** 表还没建（那个功能没用过）就当没有 */
const has = (db: Reader | null, table: string) => all(db, 'SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?', 'table', table).length > 0
const stamp = (db: Reader | null, sql: string) => { try { return JSON.stringify(all(db, sql)) } catch { return '' } }

/** 当地某天零点对应的时间 */
function dayStart(date: string, timeZone: string) {
  const utc = Date.parse(`${date}T00:00:00Z`)
  const local = new Date(utc).toLocaleString('sv-SE', { timeZone })
  return utc - (Date.parse(`${local.replace(' ', 'T')}Z`) - utc)
}

/** 同一个时区内一批时间换成日期：按小时记着，不用每条都去换算 */
function dateCache(timeZone: string) {
  const cache = new Map<number, string>()
  return (at: number) => {
    const slot = Math.floor(at / 900_000)
    let date = cache.get(slot)
    if (date === undefined) cache.set(slot, date = zonedDate(slot * 900_000, timeZone))
    return date
  }
}

type AdDay = { product: number; live: number; credit: number; syncedAt: number }
function readAds(db: Reader | null, from: string) {
  const byStore = new Map<string, Map<string, AdDay>>()
  if (!has(db, 'gmv_metrics')) return byStore
  // 两种 GMV Max 都在这张表里：商品和直播。net_cost 去掉了广告券抵的，和店铺余额实际扣款更对得上；旧数据没有这个数就用 cost
  for (const row of all<{ day: string; storeId: string; live: number; cost: number; net: number; syncedAt: number }>(db, `
    SELECT substr(stat_date, 1, 10) AS day, json_extract(payload, '$.storeId') AS storeId, json_extract(payload, '$.campaignType') = 'LIVE' AS live,
      SUM(CAST(json_extract(payload, '$.cost') AS REAL)) AS cost,
      SUM(CAST(COALESCE(json_extract(payload, '$.raw.metrics.net_cost'), json_extract(payload, '$.cost')) AS REAL)) AS net, MAX(synced_at) AS syncedAt
    FROM gmv_metrics WHERE substr(stat_date, 1, 10) >= ? GROUP BY 1, 2, 3`, from)) {
    const store = byStore.get(row.storeId) || new Map<string, AdDay>()
    const day = store.get(row.day) || { product: 0, live: 0, credit: 0, syncedAt: 0 }
    if (row.live) day.live += Number(row.net) || 0
    else day.product += Number(row.net) || 0
    day.credit += (Number(row.cost) || 0) - (Number(row.net) || 0)
    day.syncedAt = Math.max(day.syncedAt, Number(row.syncedAt) || 0)
    store.set(row.day, day)
    byStore.set(row.storeId, store)
  }
  return byStore
}

type ShopRows = {
  end: string; start: string; ordersFrom: string; lines: RealLine[]; settlements: RealSettlement[]; compass: RealCompass[]; dailyGmv: Map<string, number>
  samples: Array<{ date: string; sample: CreatorHubSample }>; commission: Map<string, RealCommission>
  adPays: RealAdPay[]; unknown: Array<{ date: string; type: number; amount: number }>
}

function readRows(ref: RealProfitShopRef, dbs: { shop: Reader | null; hub: Reader | null }, start: string, now: number): ShopRows {
  const { shop, hub } = dbs
  const key = ref.shopKey
  const end = zonedDate(now, ref.timezone)
  const dateOf = dateCache(ref.timezone)
  const state = has(shop, 'si_shop_state') ? all<{ payload: string }>(shop, 'SELECT payload FROM si_shop_state WHERE shop_key = ?', key)[0] : undefined
  const ordersFrom = String((state ? JSON.parse(state.payload) as { ordersFrom?: string } : {}).ordersFrom || '')

  const specs = new Map(all<{ skuId: string; productId: string; name: string; skuName: string; sellerSku: string }>(shop, "SELECT sku_id AS skuId, json_extract(payload, '$.productId') AS productId, json_extract(payload, '$.productName') AS name, json_extract(payload, '$.skuName') AS skuName, json_extract(payload, '$.sellerSku') AS sellerSku FROM si_platform_skus WHERE shop_key = ?", key)
    .map((row) => [row.skuId, { ...row, productId: String(row.productId || ''), name: String(row.name || ''), skuName: String(row.skuName || ''), sellerSku: String(row.sellerSku || '') }]))
  // 下架的规格查不到商品编号：标题一模一样、又只有一个商品叫这个名字的就是它
  const byName = new Map<string, string>()
  for (const spec of specs.values()) if (spec.name) byName.set(spec.name, byName.has(spec.name) && byName.get(spec.name) !== spec.productId ? '' : spec.productId)
  const describe = (skuId: string, name = '', skuName = '', sellerSku = '') => {
    const spec = specs.get(skuId)
    return { productId: spec?.productId || byName.get(name) || '', name: spec?.name || name, skuName: skuName || spec?.skuName || '', sellerSku: sellerSku || spec?.sellerSku || '' }
  }

  const lines = all<Omit<RealLine, 'productId'>>(shop, "SELECT order_id AS orderId, sku_id AS skuId, seller_sku AS sellerSku, json_extract(payload, '$.skuName') AS skuName, json_extract(payload, '$.productName') AS name, date, quantity, amount, status FROM si_order_lines WHERE shop_key = ? AND date >= ?", key, start > ordersFrom ? start : ordersFrom || '9999')
    .map((row): RealLine => ({ ...row, quantity: Number(row.quantity) || 0, amount: Number(row.amount) || 0, status: Number(row.status), ...describe(row.skuId, String(row.name || ''), String(row.skuName || ''), String(row.sellerSku || '')) }))
  const settlements = all<{ orderId: string; date: string; status: string; tradeType: number; revenue: number; settlement: number }>(shop, "SELECT json_extract(payload, '$.orderId') AS orderId, placed_date AS date, status, json_extract(payload, '$.tradeType') AS tradeType, json_extract(payload, '$.revenue') AS revenue, json_extract(payload, '$.settlement') AS settlement FROM si_settlements WHERE shop_key = ? AND placed_date >= ?", key, start)
    .map((row): RealSettlement => ({ orderId: String(row.orderId), date: row.date, settled: row.status === 'settled', tradeType: Number(row.tradeType), revenue: Number(row.revenue) || 0, settlement: Number(row.settlement) || 0 }))
  const compass = all<{ date: string; skuId: string; units: number; amount: number }>(shop, 'SELECT date, sku_id AS skuId, units, gmv AS amount FROM si_compass WHERE shop_key = ? AND date >= ? AND date < ?', key, start, ordersFrom || '9999')
    .map((row): RealCompass => ({ date: row.date, skuId: row.skuId, units: Number(row.units) || 0, amount: Number(row.amount) || 0, ...describe(row.skuId) }))
  const dailyGmv = new Map(all<{ date: string; gmv: number }>(shop, "SELECT date, json_extract(payload, '$.gmv') AS gmv FROM si_shop_daily WHERE shop_key = ? AND date >= ?", key, start).map((row) => [row.date, Number(row.gmv) || 0]))

  const from = dayStart(start, ref.timezone)
  const shipped = has(hub, 'ch_samples')
    ? all<{ payload: string }>(hub, 'SELECT payload FROM ch_samples WHERE shop_id = ? AND created_at >= ?', key, from).map((row) => JSON.parse(row.payload) as CreatorHubSample).filter(isShipped)
    : []
  // 样品算在寄出那天，和达人中心的投入回报同一个算法；对不出来才用申请那天
  const sentAt = shipped.length ? orderClock([
    ...all<{ id: string; at: number }>(shop, 'SELECT DISTINCT order_id AS id, created_at AS at FROM si_order_lines WHERE shop_key = ?', key),
    ...all<{ id: string; at: number }>(shop, "SELECT json_extract(payload, '$.orderId') AS id, json_extract(payload, '$.placedAt') AS at FROM si_settlements WHERE shop_key = ? AND json_extract(payload, '$.tradeType') = 1", key),
  ].map((row) => ({ id: String(row.id || ''), at: Number(row.at) || 0 }))) : () => undefined
  const samples = shipped.map((sample) => ({ date: dateOf(sentAt(sample.sampleOrderId) ?? sample.createdAt), sample }))

  const commission = new Map<string, RealCommission>()
  if (has(hub, 'ch_orders')) {
    // 结算单说整单退了的，两种佣金都没付（和达人中心同一个算法）
    const settledRevenue = new Map<string, number>()
    for (const row of settlements) {
      const id = looseId(row.orderId)
      settledRevenue.set(id, row.settled ? (settledRevenue.get(id) || 0) + row.revenue : Infinity)
    }
    const fields = ['orderId', 'settlementStatus', 'actualCommission', 'estCommission', 'estAdsCommission', 'actualCommissionBase', 'commissionBase', 'quantity', 'refundQuantity', 'returnQuantity'] as const
    for (const row of all<CreatorHubOrder>(hub, `SELECT created_at AS createdAt, ${fields.map((name) => `json_extract(payload, '$.${name}') AS ${name}`).join(', ')} FROM ch_orders WHERE shop_id = ? AND created_at >= ?`, key, from)) {
      if ((settledRevenue.get(looseId(String(row.orderId))) ?? 1) <= 0) continue
      const date = dateOf(row.createdAt)
      const day = commission.get(date) || { creator: 0, ads: 0 }
      const { standard, ads } = orderCommissions(row)
      day.creator += standard
      day.ads += ads
      commission.set(date, day)
    }
  }

  // 9：平台从店铺余额扣广告费。没见过的类型不能悄悄丢，界面上要说
  const adPays: RealAdPay[] = []
  const unknown: ShopRows['unknown'] = []
  for (const row of all<{ type: number; at: number; amount: number }>(shop, "SELECT json_extract(payload, '$.tradeType') AS type, COALESCE(settled_at, json_extract(payload, '$.placedAt')) AS at, json_extract(payload, '$.settlement') AS amount FROM si_settlements WHERE shop_key = ? AND placed_date >= ? AND json_extract(payload, '$.tradeType') NOT IN (1, 2)", key, start)) {
    const item = { at: Number(row.at) || 0, date: dateOf(Number(row.at) || 0), amount: Number(row.amount) || 0 }
    if (Number(row.type) === 9) adPays.push({ ...item, amount: -item.amount })
    else unknown.push({ date: item.date, type: Number(row.type), amount: item.amount })
  }

  return { start, end, ordersFrom, lines, settlements, compass, dailyGmv, samples, commission, adPays, unknown }
}

function computeShop(ref: RealProfitShopRef, rows: ShopRows, hub: Reader | null, ads: Map<string, Map<string, AdDay>>, book: UnitCostBook, identity: CostIdentity | null): RealShopDays & { adFee?: Omit<RealAdFee, 'pays'> } {
  const key = ref.shopKey
  const { samples: shipped, adPays, unknown: _unknown, ...rest } = rows
  // 和达人中心同一张成本表，两边的样品成本一样
  const own = shipped.length ? all<{ payload: string }>(hub, 'SELECT payload FROM ch_product_costs WHERE shop_id = ?', key).map((row) => JSON.parse(row.payload) as CreatorHubProductCost) : []
  const costs = new Map(buildSampleCosts(own, shipped.map((item) => item.sample), book).map((item) => [item.id, item]))
  const samples = shipped.map(({ date, sample }): RealSample => {
    const parts = sampleCostParts(sample, costs)
    return { date, cost: parts?.total, shippingUnknown: Boolean(parts) && parts!.shipping === undefined && sample.costOverride == null, orderId: sample.sampleOrderId }
  })

  let shopAds: Map<string, RealAds> | null = null
  if (ref.ads) {
    shopAds = new Map([...(ads.get(ref.ads.storeId) || [])].map(([date, day]) => [date, { product: day.product * ref.ads!.rate, live: day.live * ref.ads!.rate, credit: day.credit * ref.ads!.rate, partial: day.syncedAt < dayStart(shiftDate(date, 1), ref.timezone) }]))
  }

  const adFee = shopAds && ads.has(ref.ads!.storeId) ? adFeeRate(adPays, (date) => { const day = shopAds!.get(date); return day && day.product + day.live }, (at) => (at - dayStart(zonedDate(at, ref.timezone), ref.timezone)) / 86_400_000)
    // 没有广告数据却有扣款单：说明投过广告，不能写成「没有广告扣款」
    : adPays.length ? { reason: 'gap' as const } : undefined

  const toCost = (line: RealLine | RealCompass) => ({ shopKey: key, productId: line.productId, skuId: line.skuId, sellerSku: line.sellerSku, skuName: line.skuName })
  const result = computeRealDays({
    ...rest, shopKey: key, samples, ads: shopAds,
    adsExtraRate: adFee?.rate,
    adsNever: Boolean(ref.ads) && !ads.has(ref.ads!.storeId),
    costOf: (line) => book.costOf(toCost(line))?.cost ?? null,
    costGroup: (line) => {
      const found = identity ? identity.codeOf(toCost(line)) : normalizeCode(line.sellerSku)
      // 有款号的按款号填一次，几家店、几个链接都用得上；「#66」这种不是款号
      const code = found.startsWith('#') ? '' : found
      return { key: code ? `code:${code}` : line.productId ? `product:${line.productId}` : `name:${line.name || line.skuId}`, code, productId: line.productId, name: line.name }
    },
  })
  return { ...result, adFee }
}

/** 读出来的原始行和算好的账分开记：只改了进价时不用重新读几万行 */
type RowsBase = { key: string; start: string; rows: Map<string, ShopRows>; ads: Map<string, Map<string, AdDay>>; identity: CostIdentity | null }
let rowsBase: RowsBase | null = null
let base: { key: string; from: RowsBase; shops: Map<string, ReturnType<typeof computeShop>> } | null = null

/** 数据有没有变：只看几张表的条数和时间，几毫秒 */
function versionOf(shop: Reader | null, hub: Reader | null, ads: Reader | null) {
  return [stamp(shop, 'SELECT COUNT(*) AS n, SUM(status) AS s, SUM(amount) AS a, MAX(created_at) AS t FROM si_order_lines'), stamp(shop, 'SELECT status, COUNT(*) AS n, MAX(settled_at) AS t, MAX(id) AS i, MAX(placed_date) AS p FROM si_settlements GROUP BY status'),
    stamp(shop, 'SELECT MAX(fetched_at) AS t, COUNT(*) AS n FROM si_shop_daily'), stamp(shop, 'SELECT MAX(fetched_at) AS t, COUNT(*) AS n FROM si_compass_fetch'), stamp(shop, "SELECT shop_key, json_extract(payload, '$.ordersFrom') AS f FROM si_shop_state"),
    stamp(hub, 'SELECT COUNT(*) AS n, MAX(synced_at) AS t FROM ch_orders'), stamp(hub, 'SELECT COUNT(*) AS n, MAX(synced_at) AS t, SUM(status) AS s FROM ch_samples'),
    stamp(hub, "SELECT SUM(json_extract(payload, '$.costOverride')) AS c FROM ch_samples"), stamp(shop, 'SELECT COUNT(*) AS n, MAX(updated_at) AS t FROM si_mappings'),
    stamp(ads, 'SELECT COUNT(*) AS n, MAX(synced_at) AS t FROM gmv_metrics')].join('|')
}

export function readRealProfit(input: RealProfitRequest): RealProfitRead {
  const open = (name: string) => { try { return openReadonly(name) } catch { return null } }
  const shop = open('seller-inventory.sqlite')
  const hub = open('tiktok-creator-hub.sqlite')
  const gmv = open('tiktok-gmv-max.sqlite')
  try {
    const book = readUnitCosts()
    const firstToday = input.shops.map((ref) => zonedDate(input.now, ref.timezone)).sort()[0] || zonedDate(input.now, 'Asia/Ho_Chi_Minh')
    const wanted = profitRange(input.period, firstToday)
    const start = [shiftDate(firstToday, -BASE_DAYS), wanted.start].sort()[0]!
    const rowsKey = [versionOf(shop, hub, gmv), firstToday, JSON.stringify(input.shops)].join('|')
    if (!rowsBase || rowsBase.key !== rowsKey || rowsBase.start > start) {
      rowsBase = {
        key: rowsKey, start, ads: readAds(gmv, start), identity: has(shop, 'si_platform_skus') ? readCostIdentity(shop!) : null,
        rows: new Map(has(shop, 'si_order_lines') ? input.shops.map((ref) => [ref.shopKey, readRows(ref, { shop, hub }, start, input.now)]) : []),
      }
    }
    const { rows, ads, identity } = rowsBase
    if (!base || base.key !== book.version || base.from !== rowsBase) {
      base = { key: book.version, from: rowsBase, shops: new Map(input.shops.flatMap((ref) => (rows.has(ref.shopKey) ? [[ref.shopKey, computeShop(ref, rows.get(ref.shopKey)!, hub, ads, book, identity)] as const] : []))) }
    }
    const shops = base.shops
    const linked = new Set(input.shops.map((ref) => ref.ads?.storeId).filter(Boolean))
    const strayAds = [...ads].filter(([storeId]) => !linked.has(storeId)).map(([storeId, days]) => ({ storeId, cost: [...days].reduce((sum, [date, day]) => sum + (date >= wanted.start && date <= wanted.end ? day.product + day.live : 0), 0) })).filter((item) => item.cost > 0)
    return {
      strayAds,
      shops: input.shops.map((ref) => {
        const read = shops.get(ref.shopKey)
        const range = profitRange(input.period, zonedDate(input.now, ref.timezone))
        const slice = read ? sliceRealShop(read, range) : { days: [], before: [], totals: sumRealDays([]), previous: sumRealDays([]), comparable: false, missing: [] }
        const inRange = <T extends { date: string }>(list: T[] = []) => list.filter((item) => item.date >= range.start && item.date <= range.end)
        const unknown = inRange(rows.get(ref.shopKey)?.unknown)
        return {
          shopKey: ref.shopKey, name: ref.name, region: ref.region, currency: ref.currency, ...slice,
          payoutRate: read?.payoutRate, rateOrders: read?.rateOrders || 0, ordersFrom: rows.get(ref.shopKey)?.ordersFrom || '',
          adFee: read?.adFee && { ...read.adFee, pays: inRange(rows.get(ref.shopKey)?.adPays) },
          unknownMoney: unknown.length ? { count: unknown.length, amount: unknown.reduce((sum, item) => sum + item.amount, 0), types: [...new Set(unknown.map((item) => item.type))] } : undefined,
          adStore: ref.ads ? { storeId: ref.ads.storeId, name: ref.ads.name, never: !ads.has(ref.ads.storeId) } : undefined,
        }
      }),
    }
  } finally {
    for (const db of [shop, hub, gmv]) db?.close()
  }
}

/** 线程闲下来时放掉内存 */
export function dropRealProfit() {
  base = null
  rowsBase = null
}
