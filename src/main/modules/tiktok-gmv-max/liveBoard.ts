/** 直播看板取数：只读本地的订单库、达人库和投放库，在投放的后台线程里跑。算法在 shared/liveBoard.ts */
import { buildLiveBoard, type LiveBoard, type LiveBoardLine } from '../../../shared/liveBoard'
import { regionCurrency } from '../../../shared/displayCurrency'
import { makeCodeResolver, shiftDate, zonedDate } from '../../../shared/sellerInventory'
import { moneyPlan } from '../money/rates'
import { adMoney } from './adCurrency'
import { loadBreakEvenBook, openReadonly, orderKey } from './settlementBreakEven'
import { gmvMaxRepo } from './sqlite'

/** 上一段对比、停播判断最多要看这么多天 */
const HISTORY_DAYS = 60

export function readLiveBoard(input: { days?: number } = {}, now = Date.now()): LiveBoard | null {
  const days = input.days === 30 ? 30 : 7
  const hub = openReadonly('tiktok-creator-hub.sqlite')
  const shopDb = openReadonly('seller-inventory.sqlite')
  try {
    if (!hub || !shopDb) return null
    const shops = (hub.prepare("SELECT id, json_extract(payload, '$.name') AS name, json_extract(payload, '$.region') AS region, json_extract(payload, '$.timezone') AS timezone, shop_id AS storeId FROM ch_shops").all() as Array<{ id: string; name: string; region: string; timezone: string; storeId: string }>)
    if (!shops.length) return null
    const today = zonedDate(now, shops[0]!.timezone || 'Asia/Ho_Chi_Minh')
    const since = shiftDate(today, -HISTORY_DAYS - 1)

    const affiliates = new Map<string, { type: string; handle: string }>()
    for (const row of hub.prepare("SELECT shop_id AS shopKey, json_extract(payload, '$.orderId') AS orderId, json_extract(payload, '$.skuId') AS skuId, json_extract(payload, '$.contentType') AS type, json_extract(payload, '$.creatorHandle') AS handle FROM ch_orders WHERE created_at >= ?")
      .all(Date.parse(`${shiftDate(since, -1)}T00:00:00Z`)) as Array<{ shopKey: string; orderId: string; skuId: string; type: string; handle: string }>) affiliates.set(orderKey(row), { type: row.type, handle: row.handle })

    const resolve = makeCodeResolver(new Map((shopDb.prepare('SELECT sku_key, code FROM si_mappings').all() as Array<{ sku_key: string; code: string }>).map((row) => [row.sku_key, row.code])))
    const codeOf = (shopKey: string, skuId: string, sellerSku: string, productId: string) => {
      const code = resolve(shopKey, skuId, sellerSku || '')
      return code.mapped ? code.key : `#${productId || skuId}`
    }
    const productOf = new Map<string, string>()
    const stock = new Map<string, number>()
    for (const row of shopDb.prepare("SELECT shop_key AS shopKey, sku_id AS skuId, json_extract(payload, '$.productId') AS productId, json_extract(payload, '$.sellerSku') AS sellerSku, json_extract(payload, '$.stockAvailable') AS stock FROM si_platform_skus").all() as Array<{ shopKey: string; skuId: string; productId: string; sellerSku: string; stock: number }>) {
      productOf.set(`${row.shopKey}:${row.skuId}`, String(row.productId || ''))
      const code = codeOf(row.shopKey, row.skuId, row.sellerSku, String(row.productId || ''))
      stock.set(code, (stock.get(code) || 0) + (Number(row.stock) || 0))
    }
    const rows = shopDb.prepare("SELECT shop_key AS shopKey, order_id AS orderId, sku_id AS skuId, seller_sku AS sellerSku, date, quantity, amount, status, json_extract(payload, '$.productName') AS name, json_extract(payload, '$.skuName') AS variant, json_extract(payload, '$.image') AS image FROM si_order_lines WHERE date >= ?")
      .all(since) as Array<{ shopKey: string; orderId: string; skuId: string; sellerSku: string; date: string; quantity: number; amount: number; status: number; name: string; variant: string | null; image: string | null }>
    if (!rows.length) return null
    const lines = rows.map((row): LiveBoardLine => {
      const productId = productOf.get(`${row.shopKey}:${row.skuId}`) || ''
      const affiliate = affiliates.get(orderKey(row))
      return { shopKey: row.shopKey, orderId: row.orderId, code: codeOf(row.shopKey, row.skuId, row.sellerSku, productId), name: String(row.name || ''), image: row.image || undefined, variant: row.variant || undefined, productId, date: row.date, quantity: row.quantity, amount: row.amount, status: row.status, affiliate: Boolean(affiliate), liveCreator: affiliate?.type === 'live' ? affiliate.handle || '?' : undefined }
    })
    const latest = lines.reduce((last, line) => (line.date > last ? line.date : last), '')
    const yesterday = shiftDate(today, -1)
    // 达人订单同步停了几天，那几天的达人直播会全变成 0：只看到两边都有数的那天
    const affiliateThrough = new Map((hub.prepare('SELECT shop_id AS shopKey, max(synced_at) AS at FROM ch_orders GROUP BY shop_id').all() as Array<{ shopKey: string; at: number }>)
      .map((row) => [row.shopKey, shiftDate(zonedDate(row.at, shops[0]!.timezone || 'Asia/Ho_Chi_Minh'), -1)]))
    const affiliateLatest = [...affiliateThrough.values()].reduce((last, date) => (date > last ? date : last), '') || yesterday
    const through = [latest, yesterday, affiliateLatest].reduce((first, date) => (date < first ? date : first))
    const ownDays = shopDb.prepare("SELECT shop_key AS shopKey, date, json_extract(payload, '$.sellerLiveGmv') AS gmv FROM si_shop_daily WHERE date >= ?").all(since) as Array<{ shopKey: string; date: string; gmv: number }>

    const money = adMoney()
    // 只看店铺后台连上的店的直播计划
    const shopOfStore = new Map(shops.map((shop) => [String(shop.storeId || ''), shop.id]))
    const campaigns = new Map(gmvMaxRepo.listCampaigns().filter((item) => item.campaignType === 'LIVE' && shopOfStore.has(item.storeId)).map((item) => [item.id, item]))
    const ads = campaigns.size ? gmvMaxRepo.listMetricsRange(since, through, [...campaigns.keys()]).map((item) => {
      const campaign = campaigns.get(item.campaignId)!
      return { campaignId: item.campaignId, name: campaign.name, shopKey: shopOfStore.get(campaign.storeId)!, currency: money.storeCurrency(campaign.storeId) || undefined, date: String(item.statDate).slice(0, 10), cost: Number(item.cost) || 0, revenue: Number(item.grossRevenue) || 0, orders: Number(item.orders) || 0 }
    }) : []

    const book = loadBreakEvenBook({ today, productCosts: gmvMaxRepo.listProductCosts(), storeCosts: gmvMaxRepo.listStoreCosts() })
    const plan = moneyPlan([...shops.map((shop) => regionCurrency(shop.region)), ...ads.map((day) => day.currency || '')])
    return buildLiveBoard({
      through, days, lines, ads, stock, currency: plan.currency, factor: plan.factor,
      staleShops: new Set(shops.filter((shop) => (affiliateThrough.get(shop.id) || '') < through).map((shop) => shop.id)),
      dataFrom: lines.reduce((first, line) => (line.date < first ? line.date : first), through),
      shops: shops.map((shop) => ({ key: shop.id, name: shop.name, currency: regionCurrency(shop.region) })),
      ownDays: ownDays.map((day) => ({ ...day, gmv: Number(day.gmv) || 0 })),
      margins: new Map([...book.margins].map(([id, item]) => [id, item.margin === null ? null : item.margin * (item.adFactor || 1)])),
    })
  } finally {
    hub?.close()
    shopDb?.close()
  }
}
