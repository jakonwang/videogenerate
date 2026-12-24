/** 「冲第一」取数：只读本机数据库，按店一块一块读，中间让一下，别让整个软件顿住。不联网、不花钱。 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { GROWTH_KIND_ZH, growthKindOf, growthPatternsOf, type GrowthKind } from '../../../../shared/aiManagerGrowth'
import { shiftDate, zonedDate, type SiShopDay } from '../../../../shared/sellerInventory'
import { codeFromTitle } from '../../../../shared/productCode'
import type { OrderRow, SettlementRow } from '../../tiktok-gmv-max/settlementBreakEven'
import { getAppPaths } from '../../../lib/paths'
import type { GrowthAdFacts, GrowthHint, GrowthSale, GrowthSku, GrowthSource } from './compute'

/** 只认真填了进价的：没填的会拿店铺默认进价顶上（几十万的项链也按几千算），看着像填了，其实不准 */
export function filledCosts<T extends { purchaseCost?: string; variants?: Array<{ purchaseCost?: string }> }>(items: T[]): T[] {
  const filled = (value: unknown) => Number(value) > 0
  return items.filter((item) => filled(item.purchaseCost) || Boolean(item.variants?.length && item.variants.every((variant) => filled(variant.purchaseCost))))
}

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))
/** 盘点过库存的要从盘点那天往后扣，最多往回读这么多天 */
const HISTORY_DAYS = 90
/** 订单一段读几天 */
const ORDER_DAYS = 2
const MONEY_FIELDS = ['gmv', 'affiliateVideoGmv', 'affiliateLiveGmv', 'sellerLiveGmv', 'cardGmv', 'sellerVideoGmv'] as const

export async function loadGrowthSource(now: number): Promise<GrowthSource | null> {
  const [{ sellerInventoryService }, { sellerInventoryRepo, sellerInventoryDatabase }, { shopMoneyPlan }, { productCodesService, matchSkuCodes }, { computeProductMargins, readMarginSources }] = await Promise.all([
    import('../../seller-inventory/service'), import('../../seller-inventory/repo'), import('../../money/rates'), import('../../product-codes/service'), import('../../content-hub/productMargin'),
  ])
  const shops = sellerInventoryService.listShops().filter((shop) => shop.state.lastSyncAt)
  if (!shops.length) return null
  const plan = shopMoneyPlan(shops.map((shop) => ({ id: shop.shopKey, region: shop.region })))
  const db = sellerInventoryDatabase()
  const today = zonedDate(now, shops[0]!.timezone)
  const from = shiftDate(today, -HISTORY_DAYS)
  const days: SiShopDay[] = []
  const sales: GrowthSale[] = []
  for (const shop of shops) {
    await breathe()
    const factor = plan.shopFactor(shop.shopKey)
    for (const day of sellerInventoryRepo.listShopDays(shop.shopKey, shiftDate(today, -60), shiftDate(today, -1))) {
      const row = { ...day }
      for (const key of MONEY_FIELDS) row[key] = (Number(row[key]) || 0) * factor
      days.push(row)
    }
    await breathe()
    // 和「销售与库存」同一个口径：有订单的日子用订单，更早的用罗盘
    const ordersFrom = shop.state.ordersFrom || shiftDate(today, 1)
    const rows = sellerInventoryRepo.dailyFromCompass(shop.shopKey, from, ordersFrom)
    // 订单一次读完要顿一两秒：几天一段地读
    if (shop.state.ordersFrom) for (let start = ordersFrom > from ? ordersFrom : from; start <= shiftDate(today, 1); start = shiftDate(start, ORDER_DAYS)) {
      await breathe()
      rows.push(...sellerInventoryRepo.dailyFromOrders(shop.shopKey, start, shiftDate(start, ORDER_DAYS)))
    }
    await breathe()
    for (const row of rows) if (row.units) sales.push({ shopKey: row.shopKey, skuId: row.skuId, date: row.date, units: row.units, amount: row.amount * factor, orders: row.orders })
  }
  await breathe()
  const context = await productCodesService.matchContext()
  const codes = matchSkuCodes(context.store, context.known)
  await breathe()
  const status = new Map((db.prepare('SELECT shop_key, product_id, status FROM si_products').all() as Array<{ shop_key: string; product_id: string; status: string }>).map((row) => [`${row.shop_key}:${row.product_id}`, row.status]))
  const skus: GrowthSku[] = context.store.skus.map((sku) => ({
    shopKey: sku.shopKey, skuId: sku.skuId, productId: sku.productId, title: sku.productName, skuName: sku.skuName, image: sku.image, code: codes.get(sku.id) || '', stock: sku.stockAvailable,
    // 商品列表里还没读到状态的当在卖
    live: ['live', undefined].includes(status.get(`${sku.shopKey}:${sku.productId}`)),
  }))
  // 商品已经删掉的：名字从订单里拿，成交照样算进品类
  const known = new Set(skus.map((sku) => `${sku.shopKey}:${sku.skuId}`))
  const gone = [...new Set(sales.map((row) => `${row.shopKey}:${row.skuId}`))].filter((key) => !known.has(key))
  const nameOf = db.prepare('SELECT payload FROM si_order_lines WHERE shop_key = ? AND sku_id = ? AND date >= ? LIMIT 1')
  const compassName = db.prepare('SELECT payload FROM si_compass WHERE shop_key = ? AND sku_id = ? LIMIT 1')
  for (const [index, key] of gone.entries()) {
    if (index % 20 === 0) await breathe()
    const at = key.lastIndexOf(':')
    const args = [key.slice(0, at), key.slice(at + 1)] as const
    const row = (nameOf.get(...args, from) || compassName.get(...args)) as { payload: string } | undefined
    const line = row ? JSON.parse(row.payload) as { productName?: string; skuName?: string; image?: string; productId?: string } : {}
    skus.push({ shopKey: args[0], skuId: args[1], productId: line.productId || `sku-${args[1]}`, title: line.productName || '', skuName: line.skuName || '', image: line.image, code: codeFromTitle(line.productName, context.known) || '', stock: 0, live: false })
  }
  await breathe()
  const productIds = [...new Set(skus.map((sku) => sku.productId))]
  const costs = readMarginSources()
  const wanted = new Set(productIds)
  const productCosts = costs.productCosts.filter((item) => wanted.has(item.productId))
  const own = filledCosts(productCosts)
  await breathe()
  return {
    now, today, currency: plan.currency, days, sales, skus,
    shops: shops.map((shop) => ({ shopKey: shop.shopKey, name: shop.name, syncedAt: shop.state.ordersSyncedTo ? Math.min(shop.state.lastSyncAt!, shop.state.ordersSyncedTo) : shop.state.lastSyncAt })),
    moves: sellerInventoryRepo.listMoves(),
    costCodes: new Set(sellerInventoryRepo.listSkuSettings().filter((item) => typeof item.cost === 'number' && item.cost > 0).map((item) => item.code)),
    costProducts: new Set(computeProductMargins({ productIds: [...new Set(own.map((item) => item.productId))], productCosts: own, storeCosts: costs.storeCosts }).keys()),
    adProducts: new Set(productCosts.map((item) => item.productId)),
  }
}

/* ------------------------------------------------------------------ 主推款的投放数据 */

type Reader = { prepare(sql: string): { all(...params: unknown[]): unknown[] }; close(): void }

/** 单独只读打开投放库：只查这几个商品，按计划 + 商品的索引走，不扫整张素材日报 */
export async function readGrowthAds(groups: Map<string, string[]>, today: string): Promise<Map<string, GrowthAdFacts>> {
  const out = new Map<string, GrowthAdFacts>()
  const path = join(getAppPaths().dbDir, 'tiktok-gmv-max.sqlite')
  if (!groups.size || !existsSync(path)) return out
  let db: Reader
  try {
    const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string, options: { readOnly: boolean }) => Reader }
    db = new DatabaseSync(path, { readOnly: true })
  } catch {
    const BetterSqlite = require('better-sqlite3') as new (path: string, options: { readonly: boolean }) => Reader
    db = new BetterSqlite(path, { readonly: true })
  }
  try {
    const d30 = shiftDate(today, -30)
    for (const [code, ids] of groups) {
      if (!ids.length) continue
      await breathe()
      // 同一条素材同一天同步过几次：按最大值算一次
      const rows = db.prepare(`SELECT creative_id AS id, stat_day AS day, MAX(cost) AS cost, MAX(gross_revenue) AS revenue, MAX(orders) AS orders, MAX(CAST(json_extract(payload, '$.productClicks') AS REAL)) AS clicks
        FROM gmv_creative_metrics WHERE campaign_id IN (SELECT id FROM gmv_campaigns UNION SELECT json_extract(payload, '$.campaignId') FROM gmv_campaigns) AND item_group_id IN (${ids.map(() => '?').join(',')}) AND stat_day >= ? AND stat_day < ?
        GROUP BY campaign_id, creative_id, item_group_id, stat_day`).all(...ids, shiftDate(today, -90), today) as Array<{ id: string; day: string; cost: number; revenue: number; orders: number; clicks: number | null }>
      out.set(code, adFacts(rows, d30))
    }
  } finally {
    db.close()
  }
  return out
}

export function adFacts(rows: Array<{ id: string; day: string; cost: number; revenue: number; orders: number; clicks: number | null }>, d30: string): GrowthAdFacts {
  const videos = new Map<string, { first: string; orders: number }>()
  const facts: GrowthAdFacts = { videos: 0, soldVideos: 0, soldFirst10: 0, clicks: 0, clickOrders: 0, cost30: 0, revenue30: 0 }
  for (const row of rows) {
    if (row.day >= d30) { facts.cost30 += Number(row.cost) || 0; facts.revenue30 += Number(row.revenue) || 0 }
    // 商品卡素材没有视频编号，不算视频
    if (!/^\d{8,}$/.test(String(row.id))) continue
    const video = videos.get(row.id) || { first: row.day, orders: 0 }
    if (row.day < video.first) video.first = row.day
    video.orders += Number(row.orders) || 0
    videos.set(row.id, video)
    if (Number(row.clicks) > 0) { facts.clicks += Number(row.clicks); facts.clickOrders += Number(row.orders) || 0 }
  }
  const list = [...videos].sort((a, b) => a[1].first.localeCompare(b[1].first) || a[0].localeCompare(b[0])).map(([, video]) => video)
  facts.videos = list.length
  facts.soldVideos = list.filter((video) => video.orders > 0).length
  facts.soldFirst10 = list.slice(0, 10).filter((video) => video.orders > 0).length
  return facts
}

/** 下单 45～10 天前的订单和结算单：太新的还没结算。一段一段读，不卡主线程 */
export async function readSettledRows(source: Pick<GrowthSource, 'shops' | 'skus' | 'today'>): Promise<{ lines: OrderRow[]; settlements: SettlementRow[] }> {
  const { sellerInventoryDatabase } = await import('../../seller-inventory/repo')
  const db = sellerInventoryDatabase()
  const productOf = new Map(source.skus.map((sku) => [`${sku.shopKey}:${sku.skuId}`, sku.productId]))
  const lines: OrderRow[] = []
  const settlements: SettlementRow[] = []
  const lineSql = db.prepare("SELECT shop_key AS shopKey, order_id AS orderId, sku_id AS skuId, seller_sku AS sellerSku, json_extract(payload, '$.skuName') AS skuName, date, quantity, amount, status FROM si_order_lines WHERE shop_key = ? AND date >= ? AND date <= ?")
  const settledSql = db.prepare("SELECT shop_key AS shopKey, status, json_extract(payload, '$.orderId') AS orderId, json_extract(payload, '$.tradeType') AS tradeType, json_extract(payload, '$.settlement') AS settlement FROM si_settlements WHERE shop_key = ? AND placed_date >= ? AND placed_date <= ?")
  for (const shop of source.shops) for (let ago = 45; ago >= 10; ago -= 4) {
    await breathe()
    const from = shiftDate(source.today, -ago)
    const to = shiftDate(source.today, -Math.max(10, ago - 3))
    for (const row of lineSql.all(shop.shopKey, from, to) as Array<Omit<OrderRow, 'productId'>>) lines.push({ ...row, skuName: String(row.skuName || ''), productId: productOf.get(`${row.shopKey}:${row.skuId}`) || '' })
    await breathe()
    for (const row of settledSql.all(shop.shopKey, from, to) as Array<{ shopKey: string; status: string; orderId: string; tradeType: number; settlement: number }>) settlements.push({ shopKey: row.shopKey, orderId: String(row.orderId), tradeType: Number(row.tradeType), settled: row.status === 'settled', settlement: Number(row.settlement) || 0 })
  }
  await breathe()
  return { lines, settlements }
}

/**
 * 主推款的真实保本 ROI：和投放同一套算法（按平台真正结算的钱、真填过的进价），这里只换成一段一段读，不卡主线程。
 * 还没有 10 单结算的款，退回按填的费率估（guess）；没填进价的不在结果里。
 */
export async function loadBreakEvens(source: GrowthSource, productIds: string[]): Promise<Map<string, { roi: number; guess: boolean }>> {
  const [{ makeUnitCost, productMargins, readCostIdentity }, { sellerInventoryDatabase, sellerInventoryRepo }, { computeProductMargins, readMarginSources }, { normalizeCode }] = await Promise.all([
    import('../../tiktok-gmv-max/settlementBreakEven'), import('../../seller-inventory/repo'), import('../../content-hub/productMargin'), import('../../../../shared/sellerInventory'),
  ])
  const { adFactorOf } = await import('../../money/adFees')
  const db = sellerInventoryDatabase()
  const costs = readMarginSources()
  const wanted = new Set(productIds)
  const storeOfProduct = new Map(costs.productCosts.map((item) => [item.productId, item.storeId]))
  const storeOfShop = new Map<string, string>()
  for (const sku of source.skus) { const store = storeOfProduct.get(sku.productId); if (store && !storeOfShop.has(sku.shopKey)) storeOfShop.set(sku.shopKey, store) }
  const { lines, settlements } = await readSettledRows(source)
  const codeCosts = new Map(sellerInventoryRepo.listSkuSettings().filter((item) => Number(item.cost) > 0).map((item) => [normalizeCode(item.code), Number(item.cost)]))
  const own = costs.productCosts.filter((item) => wanted.has(item.productId))
  const margins = productMargins({ lines, settlements, unitCost: makeUnitCost({ productCosts: own, storeCosts: costs.storeCosts, codeCosts, storeOfShop, identity: readCostIdentity(db) }), adFactorOfShop: (key) => adFactorOf(storeOfShop.get(key) || '') })
  const guesses = computeProductMargins({ productIds, productCosts: filledCosts(own), storeCosts: costs.storeCosts })
  const out = new Map<string, { roi: number; guess: boolean }>()
  for (const id of wanted) {
    const margin = margins.get(id)?.margin
    // 卖一单亏一单的：再高的 ROI 也不回本
    if (typeof margin === 'number') out.set(id, { roi: margin > 0.01 ? 1 / margin : 99, guess: false })
    else if (guesses.has(id)) out.set(id, { roi: guesses.get(id)!.breakEvenRoi, guess: true })
  }
  return out
}

/* ------------------------------------------------------------------ 新款候选的方向：只读以前存下来的结果；具体的货在 pickSource.ts */

const TARGET_KINDS = new Set<GrowthKind>(['necklace', 'bracelet', 'anklet', 'ring'])
const kindInWords = (text: string) => { const kind = growthKindOf(text, true); return TARGET_KINDS.has(kind) ? kind : null }

export async function loadGrowthHints(now: number, currency: string): Promise<GrowthHint[]> {
  const { crossRate } = await import('../../money/rates')
  const out: GrowthHint[] = []
  const step = async (run: () => Promise<void>) => { await breathe(); await run().catch((error) => console.warn('[ai-manager] growth candidates', String(error).slice(0, 200))) }
  await step(async () => {
    const { shopBattleService } = await import('../../shop-battle/service')
    for (const run of (await shopBattleService.listRuns()).slice(0, 3)) for (const item of run.direction?.directions || []) {
      const kind = kindInWords(`${item.title} ${item.keyword}`)
      if (!kind) continue
      const factor = crossRate(run.direction!.currency, currency)
      out.push({ key: `rival:${run.id}:${item.id}`, source: 'rival', kind, pattern: growthPatternsOf(`${item.title} ${item.keyword}`)[0], title: item.title, params: { why: item.why.slice(0, 120), shop: run.title.slice(0, 40) }, price: { low: item.priceLow * factor, high: item.priceHigh * factor }, keyword: item.keyword.slice(0, 40) })
    }
  })
  await step(async () => {
    const { competitorRadar } = await import('../../content-hub/competitorRadar')
    for (const item of (await competitorRadar.state()).breakouts.filter((entry) => entry.firstSeenAt >= now - 30 * 86_400_000)) {
      const kind = kindInWords(item.desc)
      if (!kind) continue
      const pattern = growthPatternsOf(item.desc)[0]
      out.push({ key: `radar:${item.id}`, source: 'radar', kind, pattern, title: item.desc.slice(0, 40), params: { shop: item.handle, times: Number(item.multiple.toFixed(1)) }, keyword: GROWTH_KIND_ZH[kind] })
    }
  })
  await step(async () => {
    const { productResearchService } = await import('../../product-research/service')
    for (const item of (await productResearchService.launchCandidates()).slice(0, 60)) {
      const kind = kindInWords(item.title)
      if (kind) out.push({ key: `research:${item.resultId}`, source: 'research', kind, pattern: growthPatternsOf(item.title)[0], image: item.imagePath, title: item.title, params: { shop: item.schemeName, price: item.priceText || '', sales: item.salesText || '' }, keyword: item.title.slice(0, 30) })
    }
  })
  return out
}
