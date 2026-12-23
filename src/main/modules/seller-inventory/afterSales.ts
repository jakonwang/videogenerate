/** 取消、退货分析和没发货提醒的取数：只读本机已有的订单、结算、达人订单，不连平台、不写库。 */
import { afterSalesBook, afterSalesByShop, afterSalesWindows, staleWaitingShops, waitingOrders, type AfterSalesLine, type AfterSalesOrderRow, type AfterSalesRoom, type AfterSalesSettlement, type AfterSalesShop, type AfterSalesView, type WaitingShop } from '../../../shared/afterSales'
import { regionCurrency } from '../../../shared/displayCurrency'
import { SI_ORDER_STATUS, shiftDate, zonedDate } from '../../../shared/sellerInventory'
import { sellerInventoryDatabase, sellerInventoryRepo, tableVersion } from './repo'

const DAY = 86_400_000
/** 退货看到 40 天前下的单 */
const READ_DAYS = 41
/** 一次只读几天的单，中间让一下，别让整个软件顿住 */
const CHUNK_DAYS = 3
const CHUNK_ROWS = 3000
const TTL = 10 * 60_000
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))

const listShops = async () => (await import('./service')).sellerInventoryService.listShops()

async function styleMap() {
  const { productCodesService, matchSkuCodes } = await import('../product-codes/service')
  const context = await productCodesService.matchContext()
  // 规格 → 商品编号和现在的标题：订单里存的是下单时的标题，改过标题会被当成两个款
  const products = new Map(context.store.skus.map((sku) => [sku.id, { productId: String(sku.productId), title: sku.productName }]))
  return { codes: matchSkuCodes(context.store, context.known), products }
}

/** 自己账号开过的直播；没连直播账号就没有 */
async function ownRooms(): Promise<AfterSalesRoom[]> {
  try {
    return await (await import('../live-accounts/service')).liveAccountsService.roomTimes()
  } catch (error) {
    console.warn('[after-sales] 读不到自己的直播场次', error instanceof Error ? error.message : error)
    return []
  }
}

let cache: { stamp: string; epoch: number; at: number; shops: AfterSalesShop[] } | null = null
let loading: Promise<AfterSalesShop[]> | null = null

async function compute(now: number): Promise<AfterSalesShop[]> {
  const [shops, styles, rooms, { creatorHubRepo }] = [await listShops(), await styleMap(), await ownRooms(), await import('../tiktok-creator-hub/repo')]
  const lines: AfterSalesLine[] = []
  const today = new Map<string, string>()
  for (const shop of shops) {
    await breathe()
    const day = zonedDate(now, shop.timezone)
    const from = shiftDate(day, -READ_DAYS)
    today.set(shop.shopKey, day)
    const orders: Array<Omit<AfterSalesOrderRow, 'shopKey' | 'group' | 'productId'>> = []
    const book = afterSalesBook(rooms)
    const statement = sellerInventoryDatabase().prepare(`
      SELECT order_id AS orderId, sku_id AS skuId, date, status, amount, quantity, created_at AS createdAt, json_extract(payload, '$.skuName') AS spec, json_extract(payload, '$.productName') AS productName, json_extract(payload, '$.image') AS image
      FROM si_order_lines WHERE shop_key = ? AND date >= ? AND date < ?`)
    // 只取要用的三个数：整行解析几万条结算会顿住
    const paid = sellerInventoryDatabase().prepare(`
      SELECT json_extract(payload, '$.orderId') AS orderId, json_extract(payload, '$.tradeType') AS tradeType, json_extract(payload, '$.revenue') AS revenue
      FROM si_settlements WHERE shop_key = ? AND placed_date >= ? AND placed_date < ?`)
    for (let start = 0; start <= READ_DAYS; start += CHUNK_DAYS) {
      book.addSettlements(paid.all(shop.shopKey, shiftDate(from, start), shiftDate(from, start + CHUNK_DAYS)) as AfterSalesSettlement[])
      await breathe()
      orders.push(...statement.all(shop.shopKey, shiftDate(from, start), shiftDate(from, start + CHUNK_DAYS)) as typeof orders)
      await breathe()
      const since = now - (READ_DAYS + 1 - start) * DAY
      // 达人订单读不到（没登录达人中心）时渠道都算「自己号、商品卡」，不影响别的数
      try {
        book.addAffiliate(creatorHubRepo.orderChannels(shop.shopKey, since, since + CHUNK_DAYS * DAY))
      } catch { /* 没有达人数据 */ }
      await breathe()
    }
    // 店里已经下架的规格查不到商品，用它最近一次的标题
    const lastName = new Map(orders.map((row) => [row.skuId, row.productName || '']))
    for (let start = 0; start < orders.length; start += CHUNK_ROWS) {
      lines.push(...book.lines(orders.slice(start, start + CHUNK_ROWS).map((row) => {
        const id = `${shop.shopKey}:${row.skuId}`
        const product = styles.products.get(id)
        return { ...row, shopKey: shop.shopKey, spec: row.spec || '', productName: product?.title || lastName.get(row.skuId) || '', image: row.image || undefined, group: styles.codes.get(id), productId: product?.productId }
      })))
      await breathe()
    }
  }
  const out: AfterSalesShop[] = []
  await breathe()
  for (const shop of afterSalesByShop(lines, today)) {
    if (shop) out.push(shop)
    await breathe()
  }
  return out
}

/** 所有店的分析：10 分钟内直接用上次的；订单、结算没变过的最多用 6 小时 */
export async function readAfterSales(now = Date.now()): Promise<AfterSalesShop[]> {
  const stamp = tableVersion('si_order_lines', 'si_settlements', 'si_mappings')
  const epoch = sellerInventoryRepo.epoch()
  const age = cache ? now - cache.at : Infinity
  if (cache && cache.epoch === epoch && (age < TTL || (cache.stamp === stamp && age < 36 * TTL))) return cache.shops
  loading ||= compute(now).then((shops) => { cache = { stamp, epoch, at: now, shops }; return shops }).finally(() => { loading = null })
  return loading
}

/** 店铺页那一块 */
export async function afterSalesView(shopKey: string, now = Date.now()): Promise<AfterSalesView | null> {
  const shops = await listShops()
  const record = shops.find((item) => item.shopKey === shopKey)
  const shop = (await readAfterSales(now)).find((item) => item.shopKey === shopKey)
  return record && shop ? { ...afterSalesWindows(zonedDate(now, record.timezone)), shop, shopNames: Object.fromEntries(shops.map((item) => [item.shopKey, item.name])), currency: regionCurrency(record.region) } : null
}

/** 快满 24 小时还没发货的单 */
export async function readWaitingOrders(now = Date.now()): Promise<{ shops: WaitingShop[]; stale: string[] }> {
  const shops = await listShops()
  const statement = sellerInventoryDatabase().prepare('SELECT order_id AS orderId, created_at AS createdAt, status FROM si_order_lines WHERE shop_key = ? AND date >= ? AND status = ?')
  const rows = shops.map((shop) => ({
    shopKey: shop.shopKey,
    name: shop.name,
    syncedAt: shop.state.ordersSyncedTo,
    // 同步每次回头看 3 天、每天一次看 7 天，更早的状态不会再更新
    orders: statement.all(shop.shopKey, shiftDate(zonedDate(now, shop.timezone), -7), SI_ORDER_STATUS.awaitingShipment) as Array<{ orderId: string; createdAt: number; status: number }>,
  }))
  return { shops: waitingOrders(rows, now), stale: staleWaitingShops(rows, now) }
}
