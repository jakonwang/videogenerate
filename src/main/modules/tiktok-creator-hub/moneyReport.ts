/** 总览里的「达人投入和回报」：合计、按店、按达人、按商品、缺成本的商品。底账见 moneyFacts.ts，和达人库是同一份。 */
import {
  blankMoney,
  cleanMoneyDays,
  moneyState,
  moneyWindow,
  sortMoneyRows,
  sumMoneys,
  tallyMoney,
  type CreatorMoneyMap,
  type CreatorMoneyPage,
  type CreatorMoneyQuery,
  type CreatorMoneyReport,
  type CreatorMoneyRow,
  type MoneyLine,
  type MoneyMissing,
  type MoneyShopInfo,
} from '../../../shared/creatorMoney'
import { breakEvenOrders, PER_ORDER_DAYS, perOrderNet, type ProductFacts } from '../../../shared/productFacts'
import { ensureCnyRates, shopMoneyPlan } from '../money/rates'
import { readUnitCosts } from '../money/unitCosts'
import { openReadonly } from '../tiktok-gmv-max/settlementBreakEven'
import { offload } from './hubWorker'
import { isOwnCreator } from './ownAccounts'
import { gapDays, shopFacts, type ShopFacts } from './moneyFacts'
import { creatorHubRepo } from './repo'

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))
const MISSING_MAX = 200
const DAY = 86_400_000

async function load(shopId?: string) {
  const ids = shopId ? [shopId] : creatorHubRepo.listShops().map((shop) => shop.id)
  const list: ShopFacts[] = []
  for (const id of ids) list.push(await shopFacts(id))
  const plan = shopMoneyPlan(list.map((item) => item.shop))
  if (plan.converted) await ensureCnyRates(plan.sources)
  return { list, plan }
}

function thumbs(ids: string[]) {
  const out = new Map<string, string>()
  if (!ids.length) return out
  let db: ReturnType<typeof openReadonly> = null
  try {
    db = openReadonly('seller-inventory.sqlite')
    for (const row of (db?.prepare("SELECT product_id AS id, thumb FROM si_products WHERE thumb <> '' AND product_id IN (SELECT value FROM json_each(?))").all(JSON.stringify(ids)) || []) as Array<{ id: string; thumb: string }>) out.set(row.id, row.thumb)
  } catch { /* 没用过商品管理就没有图 */ } finally { db?.close() }
  return out
}

const direct = {
  async report(payload: { shopId?: string; days?: number } = {}): Promise<CreatorMoneyReport> {
    const now = Date.now()
    const days = cleanMoneyDays(payload.days)
    const { list, plan } = await load(payload.shopId)
    const unit = readUnitCosts()
    const isOwn = isOwnCreator()
    const shops: MoneyShopInfo[] = []
    const missing = new Map<string, MoneyMissing>()
    let creators = 0
    let losing = 0
    for (const item of list) {
      const { facts, shop } = item
      const window = moneyWindow(days, now, item.coveredFrom, shop.timezone)
      const { range } = window
      const factor = plan.shopFactor(shop.id)
      const adTotal = item.adDays && item.adDays.filter((day) => day.at >= range.start && day.at < range.end).reduce((sum, day) => sum + day.cost, 0)
      shops.push({
        shopId: shop.id,
        currency: item.currency,
        money: tallyMoney(facts, range, 'all').get('') || blankMoney(),
        previous: window.previous && (tallyMoney(facts, window.previous, 'all').get('') || blankMoney()),
        start: range.start,
        end: range.end,
        short: window.short,
        coveredFrom: item.coveredFrom,
        gapDays: gapDays(item, range),
        previousGapDays: window.previous ? gapDays(item, window.previous) : 0,
        ordersSyncedAt: item.ordersSyncedAt,
        adTotal: adTotal ?? undefined,
      })
      await breathe()
      const handles = new Map(facts.lines.map((line) => [line.creatorId, line.handle]))
      const mine = { gmv: 0, orders: 0, accounts: 0 }
      let sellers = 0
      for (const [key, money] of tallyMoney(facts, range, 'creator')) {
        if (!money.orders && !money.samples && !money.adSpend) continue
        const creatorId = key.slice(shop.id.length + 1)
        if (money.orders && isOwn({ creatorId, handle: handles.get(creatorId) })) { mine.gmv += money.gmv; mine.orders += money.orders; mine.accounts += 1 }
        else if (money.orders) sellers += 1
        creators += 1
        if (moneyState(money) === 'lose') losing += 1
      }
      Object.assign(shops[shops.length - 1]!, { sellers, own: mine.accounts ? mine : undefined })
      const add = (productId: string, title: string, gmv: number, units: number, samples: number, unitCost?: number) => {
        const key = `${shop.id}:${productId}`
        const row = missing.get(key) || { shopId: shop.id, productId, title: title || productId, gmv: 0, units: 0, samples: 0, weight: 0, unitCost }
        row.gmv += gmv
        row.units += units
        row.samples += samples
        row.weight += gmv * factor
        if (unitCost == null) row.unitCost = undefined
        if (row.title === productId && title) row.title = title
        missing.set(key, row)
      }
      for (const line of facts.lines) if (line.cost == null && line.gmv > 0 && line.at >= range.start && line.at < range.end) add(line.productId, line.title, line.gmv, line.units, 0)
      for (const sample of facts.samples) {
        if (sample.at < range.start || sample.at >= range.end || (sample.goods != null && sample.shipping != null)) continue
        add(sample.productId, sample.title, 0, 0, 1, sample.goods == null ? undefined : unit.costOf({ shopKey: shop.id, productId: sample.productId })?.cost ?? sample.goods)
      }
      await breathe()
    }
    const rows = [...missing.values()].sort((a, b) => b.weight - a.weight || b.samples - a.samples).slice(0, MISSING_MAX)
    const images = thumbs(rows.map((row) => row.productId))
    for (const row of rows) row.thumb = images.get(row.productId)
    const withPrevious = shops.length > 0 && shops.every((shop) => shop.previous)
    return {
      days,
      currency: plan.currency || shops[0]?.currency || '',
      converted: plan.converted,
      money: sumMoneys(shops.map((shop) => ({ money: shop.money, factor: plan.shopFactor(shop.shopId) }))),
      previous: withPrevious ? sumMoneys(shops.map((shop) => ({ money: shop.previous!, factor: plan.shopFactor(shop.shopId) }))) : undefined,
      shops,
      missing: rows,
      creators,
      losing,
      updatedAt: now,
    }
  },

  async map(payload: { shopId?: string; days?: number } = {}): Promise<CreatorMoneyMap> {
    const now = Date.now()
    const days = cleanMoneyDays(payload.days)
    const rows: CreatorMoneyMap['rows'] = {}
    for (const { facts, shop, coveredFrom } of (await load(payload.shopId)).list) {
      for (const [key, money] of tallyMoney(facts, moneyWindow(days, now, coveredFrom, shop.timezone).range, 'creator')) rows[key] = { gmv: money.gmv, net: money.net, roi: money.roi, complete: money.complete }
    }
    return { days, rows }
  },

  /** 按达人 / 按商品：在这边排好序、只给一页 */
  async rows(query: CreatorMoneyQuery): Promise<CreatorMoneyPage> {
    const now = Date.now()
    const days = cleanMoneyDays(query.days)
    const by = query.by === 'product' ? 'product' : 'creator'
    const { list, plan } = await load(query.shopId)
    const text = String(query.q || '').trim().toLowerCase()
    const rows: CreatorMoneyRow[] = []
    const own: CreatorMoneyRow[] = []
    const isOwn = by === 'creator' ? isOwnCreator() : () => false
    for (const { facts, shop, currency, coveredFrom } of list) {
      const { range } = moneyWindow(days, now, coveredFrom, shop.timezone)
      const info = new Map<string, { name: string; handle?: string; avatar?: string }>()
      if (by === 'creator') {
        for (const line of facts.lines) info.set(line.creatorId, { name: line.nickname || line.handle, handle: line.handle })
        for (const sample of creatorHubRepo.listSamples(shop.id)) if (!info.get(sample.creatorId)?.avatar) info.set(sample.creatorId, { name: sample.creatorNickname || sample.creatorHandle, handle: sample.creatorHandle, avatar: sample.creatorAvatar })
        for (const perf of creatorHubRepo.listCreatorPerf(shop.id)) info.set(perf.creatorId, { name: perf.creatorNickname || perf.creatorHandle, handle: perf.creatorHandle, avatar: perf.creatorAvatar })
      } else {
        for (const row of [...facts.samples, ...facts.lines]) if (row.title) info.set(row.productId, { name: row.title })
      }
      for (const [key, money] of tallyMoney(facts, range, by)) {
        if (!money.orders && !money.samples && !money.adSpend && !money.fee) continue
        const id = key.slice(shop.id.length + 1)
        const who = info.get(id)
        if (query.only && query.only !== 'all' && moneyState(money) !== query.only) continue
        if (text && !`${who?.name || ''} ${who?.handle || ''} ${id}`.toLowerCase().includes(text)) continue
        ;(isOwn({ creatorId: id, handle: who?.handle }) ? own : rows).push({ key, shopId: shop.id, id, currency, name: who?.name || id, handle: who?.handle, avatar: who?.avatar, money })
      }
      await breathe()
    }
    const sorted = sortMoneyRows(rows, query.sort, query.dir === 1 ? 1 : -1, plan.shopFactor)
    const size = Math.min(100, Math.max(5, Math.round(Number(query.pageSize)) || 10))
    const page = Math.min(Math.max(1, Math.ceil(sorted.length / size)), Math.max(1, Math.round(Number(query.page)) || 1))
    const slice = sorted.slice((page - 1) * size, page * size)
    if (by === 'product') {
      const images = thumbs(slice.map((row) => row.id))
      for (const row of slice) row.avatar = images.get(row.id)
    }
    return { rows: slice, total: sorted.length, page, ...(own.length ? { own: sortMoneyRows(own, query.sort, query.dir === 1 ? 1 : -1, plan.shopFactor) } : {}) }
  },

  /** 几款商品：多少达人卖过、寄 1 份多少钱、卖几单回本（口径见 shared/productFacts.ts） */
  async product(payload: { shopId: string; productIds: string[] }): Promise<ProductFacts> {
    const now = Date.now()
    const facts = await shopFacts(payload.shopId)
    const sellers = await creatorHubRepo.productSellers(payload.shopId, now - 30 * DAY, payload.productIds)
    const unit = readUnitCosts()
    const shipping = new Map<string, number>()
    for (const cost of creatorHubRepo.listCosts(payload.shopId)) if (!cost.shippingUnknown) shipping.set(cost.productId, Math.max(shipping.get(cost.productId) || 0, cost.shippingCost || 0))
    const wanted = new Map<string, MoneyLine[]>(payload.productIds.map((id) => [id, []]))
    for (const line of facts.facts.lines) wanted.get(line.productId)?.push(line)
    const out: ProductFacts = {}
    for (const [id, lines] of wanted) {
      // 几个规格进价不一样、没有按商品填的：用真实卖出去的平均每份
      let units = 0
      let spent = 0
      for (const line of lines) if (line.cost != null && line.units > 0) { units += line.units; spent += line.cost }
      const goods = unit.costOf({ shopKey: payload.shopId, productId: id })?.cost ?? (units ? spent / units : undefined)
      const ship = shipping.get(id)
      const sampleCost = goods == null ? undefined : goods + (ship || 0)
      const perOrder = perOrderNet(lines, now - PER_ORDER_DAYS * DAY)
      out[id] = { creators30: sellers.get(id) || 0, sampleCost, shippingUnknown: goods != null && ship == null ? true : undefined, perOrder, breakEvenOrders: breakEvenOrders(sampleCost, perOrder), currency: facts.currency }
    }
    return out
  },
}

/** 都在后台线程里算；线程用不了就地算 */
export const creatorMoneyService = {
  report: (payload: Parameters<typeof direct.report>[0] = {}) => offload('money.report', [payload], () => direct.report(payload)),
  rows: (query: CreatorMoneyQuery) => offload('money.rows', [query], () => direct.rows(query)),
  map: (payload: Parameters<typeof direct.map>[0] = {}) => offload('money.map', [payload], () => direct.map(payload)),
  product: (payload: Parameters<typeof direct.product>[0]) => offload('money.product', [payload], () => direct.product(payload)),
  /** 总览漏斗用：这些达人带成了哪些商品 */
  soldPairs: (shopId: string | undefined, since: number, creatorIds: string[]) => offload('money.soldPairs', [shopId, since, creatorIds], () => creatorHubRepo.soldPairs(shopId, since, creatorIds)),
}
