/**
 * 取消和退货分析：按店、款、规格、渠道算，找出明显高出自己店平均的款。纯函数，页面和店长共用。
 *
 * 平台没把取消、退货的原因给到本机，所以只说「哪个款、哪个规格、哪个渠道高」和先查什么，不编原因。
 * - 取消率 = 取消的 ÷ 全部下过的单。还等着付款的不算；没付款就取消的平台和别的取消标得一样，分不出来，也在里面
 * - 没收到钱 = 结算单合计不到 0：退货、退款、拒收、丢件都在里面；分母只算已经知道结果的单
 * - 和「利润」里填的退货损失率没有关系，不影响保本线
 */
import { looseId } from './bigId'
import { SI_ORDER_STATUS, shiftDate } from './sellerInventory'

/** 达人带的分直播、视频、橱窗；ownLive = 自己账号开播、直播间挂着这个商品时下的单；其余都算 own（自己的视频、商品卡、搜索） */
export type AfterSalesChannel = 'live' | 'video' | 'showcase' | 'ownLive' | 'own'
export type AfterSalesOutcome = 'cancelled' | 'returned' | 'kept' | 'open'
export type AfterSalesMetric = 'cancel' | 'return'

export type AfterSalesLine = {
  shopKey: string
  /** 一单买几个规格就有几行：算单数时按它去重 */
  orderId: string
  /** 款号；认不出款号的是 `product:商品名` */
  group: string
  name: string
  image?: string
  spec: string
  channel: AfterSalesChannel
  date: string
  amount: number
  /** 成交单价；没读到件数就没有 */
  price?: number
  outcome: AfterSalesOutcome
  /** 平台显示已签收过：签收后才退的 */
  delivered: boolean
}

export type AfterSalesRate = { count: number; total: number; rate: number }
/** 先查什么：只说从数据看得出来的，文字在界面里翻译（shops.afterSales.advice.*） */
export type AfterSalesAdvice = 'spec' | 'shop' | 'live' | 'video' | 'quality' | 'unclear' | 'stock' | 'price' | 'ownLive' | 'ownLiveTalk'
/** 一个价位：高价位给最低价，低价位给最高价 */
export type AfterSalesTier = { price: number; count: number; total: number }
export type AfterSalesIssue = {
  id: string
  shopKey: string
  group: string
  name: string
  image?: string
  metric: AfterSalesMetric
  value: AfterSalesRate
  /** 同店其他款合起来的比率 */
  average: number
  /** 后 15 天比前 15 天高出多少（比率差）；看不准就没有 */
  rise?: number
  advice: AfterSalesAdvice
  /** 建议里要用的规格名、店铺编号、比率 */
  spec?: string
  otherShop?: string
  adviceRate?: number
  /** 高价位几乎全取消、低价位几乎不取消 */
  tiers?: { high: AfterSalesTier; low: AfterSalesTier }
  /** 取消的单里，有几单是自己开播时下的 */
  inLive?: { count: number; total: number }
  /** 多出来的单影响的成交额（店铺币种） */
  amount: number
}
export type AfterSalesShop = {
  shopKey: string
  cancel: AfterSalesRate
  returned: AfterSalesRate
  cancelRise?: number
  returnRise?: number
  /** 还不知道结果（没结算、结算单没读到）的单 */
  unknown: number
  channels: Array<{ channel: AfterSalesChannel; cancel: AfterSalesRate; returned: AfterSalesRate }>
  issues: AfterSalesIssue[]
}
export type AfterSalesView = { cancelFrom: string; cancelTo: string; returnFrom: string; returnTo: string; shop: AfterSalesShop; shopNames: Record<string, string>; /** 店铺币种 */ currency: string }

export const AFTER_SALES_DAYS = 30
/** 刚下的单还会取消、还没到结算：这几天不算进来 */
export const CANCEL_SETTLE_DAYS = 3
export const RETURN_SETTLE_DAYS = 10
/** 一个款至少这么多单、其中这么多单出问题才下结论 */
export const MIN_ORDERS = 30
export const MIN_BAD = 5
const MIN_PART = 20

const rateOf = (count: number, total: number): AfterSalesRate => ({ count, total, rate: total ? count / total : 0 })

/** 本来只有 average 这么高时，碰巧出这么多单（或更多）问题的可能性：越小越说明是真的高 */
export function luck({ count, total }: Pick<AfterSalesRate, 'count' | 'total'>, average: number) {
  if (!count || average >= 1) return 1
  if (average <= 0) return 0
  let logTerm = total * Math.log1p(-average)
  let below = Math.exp(logTerm)
  for (let k = 1; k < count; k += 1) {
    logTerm += Math.log((total - k + 1) / k) + Math.log(average / (1 - average))
    below += Math.exp(logTerm)
  }
  return Math.max(0, 1 - below)
}
/** 一次要看几百个款，单看一个款要很有把握；拆开看规格、渠道时只比几样，松一点 */
const SURE = 0.002
const LIKELY = 0.02
/** a 真的比 b 高：a 不是碰巧高，b 也不是碰巧低（两边都要够多单） */
const higher = (a: AfterSalesRate, b: AfterSalesRate, limit: number) => a.rate > b.rate && luck(a, b.rate) < limit && 1 - luck({ count: b.count + 1, total: b.total }, a.rate) < limit

export type AfterSalesOrderRow = { shopKey: string; orderId: string; skuId: string; date: string; status: number; amount: number; spec: string; productName: string; image?: string; /** 款号 */ group?: string; productId?: string; quantity?: number; createdAt?: number }
/** 自己账号的一场直播，和直播间里挂过的商品 */
export type AfterSalesRoom = { startAt: number; endAt: number; productIds: string[] }
/** 下播后这段时间内下的单还算这一场 */
const LIVE_GRACE_MS = 10 * 60_000
export type AfterSalesSettlement = { orderId: string; tradeType: number; revenue: number }
export type AfterSalesAffiliate = { orderId: string; skuId: string; contentType: string }

/** 一家店的订单 + 结算 + 达人订单 → 每个规格一行的结果 */
export function afterSalesLines(input: { orders: AfterSalesOrderRow[]; settlements: AfterSalesSettlement[]; affiliate: AfterSalesAffiliate[]; rooms?: AfterSalesRoom[] }): AfterSalesLine[] {
  const book = afterSalesBook(input.rooms)
  book.addSettlements(input.settlements)
  book.addAffiliate(input.affiliate)
  return book.lines(input.orders)
}

/** 同上，几万行可以一段一段喂：结算和达人订单都喂完了再要结果 */
export function afterSalesBook(rooms: AfterSalesRoom[] = []) {
  const onAir = new Map<string, AfterSalesRoom[]>()
  for (const room of rooms) for (const id of room.productIds) onAir.set(id, [...(onAir.get(id) || []), room])
  const revenue = new Map<string, number>()
  const channels = new Map<string, string>()
  return {
    addSettlements(rows: AfterSalesSettlement[]) {
      // 2 是平台调整，不是这单的货款
      for (const row of rows) if (row.tradeType === 1 && row.orderId) revenue.set(row.orderId, (revenue.get(row.orderId) || 0) + row.revenue)
    },
    addAffiliate(rows: AfterSalesAffiliate[]) {
      for (const row of rows) channels.set(`${looseId(row.orderId)}|${looseId(row.skuId)}`, row.contentType)
    },
    lines: (orders: AfterSalesOrderRow[]) => linesOf(orders, revenue, channels, onAir),
  }
}

function linesOf(orders: AfterSalesOrderRow[], revenue: Map<string, number>, channels: Map<string, string>, onAir: Map<string, AfterSalesRoom[]>): AfterSalesLine[] {
  const ownLive = (row: AfterSalesOrderRow) => Boolean(row.productId && row.createdAt && onAir.get(row.productId)?.some((room) => row.createdAt! >= room.startAt && row.createdAt! <= room.endAt + LIVE_GRACE_MS))
  return orders.filter((row) => row.status !== SI_ORDER_STATUS.unpaid).map((row) => {
    const paid = revenue.get(row.orderId)
    const type = channels.get(`${looseId(row.orderId)}|${looseId(row.skuId)}`)
    return {
      shopKey: row.shopKey,
      orderId: row.orderId,
      // 没款号的按商品编号归：改了标题还是同一款
      group: row.group || `product:${row.productId || row.productName}`,
      name: row.group || row.productName,
      image: row.image,
      spec: row.spec,
      channel: type === undefined ? (ownLive(row) ? 'ownLive' : 'own') : type === 'live' || type === 'video' ? type : 'showcase',
      date: row.date,
      amount: row.amount,
      price: row.quantity ? row.amount / row.quantity : undefined,
      outcome: row.status === SI_ORDER_STATUS.cancelled ? 'cancelled' : paid === undefined ? 'open' : paid <= 0 ? 'returned' : 'kept',
      delivered: row.status === SI_ORDER_STATUS.delivered || row.status === SI_ORDER_STATUS.completed,
    }
  })
}

type Scope = { metric: AfterSalesMetric; from: string; to: string; middle: string }
function scopeOf(metric: AfterSalesMetric, today: string): Scope {
  const to = shiftDate(today, -(metric === 'cancel' ? CANCEL_SETTLE_DAYS : RETURN_SETTLE_DAYS))
  return { metric, to, from: shiftDate(to, -(AFTER_SALES_DAYS - 1)), middle: shiftDate(to, -(AFTER_SALES_DAYS / 2 - 1)) }
}
/** 这个口径里算数的单 */
const inScope = (line: AfterSalesLine, scope: Scope) => line.date >= scope.from && line.date <= scope.to && (scope.metric === 'cancel' || line.outcome === 'returned' || line.outcome === 'kept')
const isBad = (line: AfterSalesLine, metric: AfterSalesMetric) => line.outcome === (metric === 'cancel' ? 'cancelled' : 'returned')
/** 都是同一家店的行，订单号不会重 */
const ordersOf = (lines: AfterSalesLine[]) => new Set(lines.map((line) => line.orderId))
/** 按真单数算：同一单里有一行出问题就算这一单出问题 */
const measure = (lines: AfterSalesLine[], metric: AfterSalesMetric) => rateOf(ordersOf(lines.filter((line) => isBad(line, metric))).size, ordersOf(lines).size)

/** 只在后一半明显更高时给：退货到得晚，后一半天生偏低，看着「降了」不能当真 */
function riseOf(lines: AfterSalesLine[], scope: Scope) {
  const before = measure(lines.filter((line) => line.date < scope.middle), scope.metric)
  const after = measure(lines.filter((line) => line.date >= scope.middle), scope.metric)
  if (before.total < MIN_ORDERS || after.total < MIN_ORDERS || after.count < MIN_BAD) return undefined
  return higher(after, before, LIKELY) ? after.rate - before.rate : undefined
}

function groupBy<T>(rows: T[], keyOf: (row: T) => string) {
  const out = new Map<string, T[]>()
  for (const row of rows) { const key = keyOf(row); const list = out.get(key); if (list) list.push(row); else out.set(key, [row]) }
  return out
}

/** 是不是集中在某一部分：这部分够多、比其余的高一倍、而且不是碰巧 */
function stands(part: AfterSalesLine[], rest: AfterSalesLine[], metric: AfterSalesMetric) {
  const a = measure(part, metric)
  const b = measure(rest, metric)
  return a.total >= MIN_PART && b.total >= MIN_PART && a.count >= MIN_BAD && a.rate >= b.rate * 2 && higher(a, b, LIKELY) ? a.rate : undefined
}

/** 高价位至少这个比率取消、低价位最多这个比率，才说是价格没生效 */
const TIER_HIGH = 0.8
const TIER_LOW = 0.25
const TIER_ORDERS = 10
/** 一个链接里混着几个价：找出高价位几乎全取消、低价位几乎不取消的那道坎（两边价格至少差一半；有几道就用价格跳得最大的） */
function priceTiers(own: AfterSalesLine[]): AfterSalesIssue['tiers'] {
  const priced = own.filter((line) => line.price)
  const prices = [...new Set(priced.map((line) => line.price!))].sort((a, b) => a - b)
  let best: AfterSalesIssue['tiers']
  let jump = 0
  for (let i = 1; i < prices.length; i += 1) {
    if (prices[i]! < prices[i - 1]! * 1.5) continue
    const high = measure(priced.filter((line) => line.price! >= prices[i]!), 'cancel')
    const low = measure(priced.filter((line) => line.price! < prices[i]!), 'cancel')
    if (high.total < TIER_ORDERS || low.total < TIER_ORDERS || high.rate < TIER_HIGH || low.rate > TIER_LOW || !higher(high, low, LIKELY)) continue
    if (prices[i]! / prices[i - 1]! <= jump) continue
    jump = prices[i]! / prices[i - 1]!
    best = { high: { price: prices[i]!, count: high.count, total: high.total }, low: { price: prices[i - 1]!, count: low.count, total: low.total } }
  }
  return best
}
/** 出问题的单有八成来自同一种直播 */
const MOSTLY = 0.8
function mostlyLive(own: AfterSalesLine[]): Pick<AfterSalesIssue, 'advice' | 'adviceRate' | 'inLive'> | undefined {
  const total = measure(own, 'cancel').count
  for (const channel of ['ownLive', 'live'] as const) {
    const part = measure(own.filter((line) => line.channel === channel), 'cancel')
    if (part.count >= total * MOSTLY) return { advice: channel, adviceRate: part.rate, inLive: { count: part.count, total } }
  }
  return undefined
}

function advise(own: AfterSalesLine[], elsewhere: Map<string, AfterSalesLine[]>, metric: AfterSalesMetric): Pick<AfterSalesIssue, 'advice' | 'spec' | 'otherShop' | 'adviceRate' | 'tiers' | 'inLive'> {
  if (metric === 'cancel') {
    const tiers = priceTiers(own)
    if (tiers) return { advice: 'price', tiers }
    // 都是直播里下的单：不是库存、发货的事
    const live = mostlyLive(own)
    if (live) return live
  }
  const specs = [...groupBy(own, (line) => line.spec)].map(([spec, part]) => ({ spec, rate: spec ? stands(part, own.filter((line) => line.spec !== spec), metric) : undefined }))
    .filter((item): item is { spec: string; rate: number } => item.rate !== undefined).sort((a, b) => b.rate - a.rate)
  if (specs[0]) return { advice: 'spec', spec: specs[0].spec, adviceRate: specs[0].rate }
  for (const channel of ['ownLive', 'live', 'video'] as const) {
    const part = own.filter((line) => line.channel === channel)
    const rate = stands(part, own.filter((line) => line.channel !== channel), metric)
    if (rate === undefined) continue
    if (channel !== 'ownLive') return { advice: channel, adviceRate: rate }
    return metric === 'cancel' ? { advice: 'ownLive', adviceRate: rate, inLive: { count: measure(part, metric).count, total: measure(own, metric).count } } : { advice: 'ownLiveTalk', adviceRate: rate }
  }
  const mine = measure(own, metric).rate
  const better = [...elsewhere].map(([shop, lines]) => ({ shop, value: measure(lines, metric) })).filter((item) => item.value.total >= MIN_ORDERS && item.value.rate * 2 <= mine).sort((a, b) => b.value.total - a.value.total)[0]
  if (better) return { advice: 'shop', otherShop: better.shop, adviceRate: better.value.rate }
  if (metric === 'cancel') return { advice: 'stock' }
  const bad = own.filter((line) => isBad(line, metric))
  // 平台一周后不再更新签收状态：有一半确定是签收后退的才说货和图的事
  return { advice: ordersOf(bad.filter((line) => line.delivered)).size * 2 >= ordersOf(bad).size ? 'quality' : 'unclear' }
}

/** 每家店的取消、退货情况，和要处理的款（影响大的在前） */
export function analyzeAfterSales(lines: AfterSalesLine[], today: Map<string, string>): AfterSalesShop[] {
  return [...afterSalesByShop(lines, today)].filter((shop) => shop !== undefined)
}
/** 分几步算，给 undefined 的地方是让外面歇一下 */
export function* afterSalesByShop(lines: AfterSalesLine[], today: Map<string, string>): Generator<AfterSalesShop | undefined> {
  const shops = groupBy(lines, (line) => line.shopKey)
  // 跨店比同一款：没款号的各店商品编号不一样，按标题认
  const styleKey = (line: AfterSalesLine) => (line.group.startsWith('product:') ? `name:${line.name}` : line.group)
  const styles = groupBy(lines, styleKey)
  for (const [shopKey, own] of shops) {
    const day = today.get(shopKey)!
    const scopes = { cancel: scopeOf('cancel', day), return: scopeOf('return', day) }
    const cancelRows = own.filter((line) => inScope(line, scopes.cancel))
    const returnRows = own.filter((line) => inScope(line, scopes.return))
    const issues: AfterSalesIssue[] = []
    for (const [scope, rows] of [[scopes.cancel, cancelRows], [scopes.return, returnRows]] as const) {
      const { metric } = scope
      const all = measure(rows, metric)
      const badOrders = ordersOf(rows.filter((line) => isBad(line, metric)))
      yield undefined
      for (const [group, part] of groupBy(rows, (line) => line.group)) {
        const value = measure(part, metric)
        if (value.total < MIN_ORDERS || value.count < MIN_BAD) continue
        // 其余 = 没买这个款的单
        const rest = rateOf(all.count - [...ordersOf(part)].filter((id) => badOrders.has(id)).length, all.total - value.total)
        // 别的款太少，没有平均可比
        if (rest.total < MIN_ORDERS || value.rate < rest.rate * 1.5 || !higher(value, rest, SURE)) continue
        const elsewhere = groupBy((styles.get(styleKey(part[0]!)) || []).filter((line) => line.shopKey !== shopKey && inScope(line, scope)), (line) => line.shopKey)
        const badAmount = part.reduce((sum, line) => sum + (isBad(line, metric) ? line.amount : 0), 0)
        issues.push({
          id: `${metric}:${shopKey}:${group}`, shopKey, group, name: part[0]!.name, image: part.find((line) => line.image)?.image, metric, value, average: rest.rate, rise: riseOf(part, scope),
          ...advise(part, elsewhere, metric),
          amount: badAmount * (1 - rest.rate / value.rate),
        })
      }
    }
    yield undefined
    yield {
      shopKey,
      cancel: measure(cancelRows, 'cancel'),
      returned: measure(returnRows, 'return'),
      cancelRise: riseOf(cancelRows, scopes.cancel),
      returnRise: riseOf(returnRows, scopes.return),
      unknown: ordersOf(own.filter((line) => line.outcome === 'open' && line.date >= scopes.return.from && line.date <= scopes.return.to)).size,
      channels: (['live', 'video', 'showcase', 'ownLive', 'own'] as const).map((channel) => ({ channel, cancel: measure(cancelRows.filter((line) => line.channel === channel), 'cancel'), returned: measure(returnRows.filter((line) => line.channel === channel), 'return') })).filter((row) => row.cancel.total || row.returned.total),
      issues: issues.sort((a, b) => b.amount - a.amount),
    }
  }
}

export const afterSalesWindows = (today: string) => {
  const cancel = scopeOf('cancel', today)
  const back = scopeOf('return', today)
  return { cancelFrom: cancel.from, cancelTo: cancel.to, returnFrom: back.from, returnTo: back.to }
}

/* ------------------------------------------------------------------ 还没发货的单 */

const HOUR = 3_600_000
/** 平台考核 24 小时发货率；本机读不到每单的平台截止时间，按下单满 24 小时提醒 */
export const SHIP_WITHIN_MS = 24 * HOUR
/** 离满 24 小时不到 6 小时就提醒 */
const REMIND_AFTER_MS = 18 * HOUR
/** 订单多久没同步就不提醒了：可能早就发了 */
const ORDERS_FRESH_MS = 3 * HOUR

export type WaitingShop = { shopKey: string; name: string; count: number; overdue: number; firstDueAt: number }

/** 同步停了、说不准还有没有待发的店：这些店的提醒先别动 */
export const staleWaitingShops = (shops: Array<{ name: string; syncedAt?: number }>, now: number) => shops.filter((shop) => shop.syncedAt && now - shop.syncedAt > ORDERS_FRESH_MS).map((shop) => shop.name)

/** 等着发货、快满或已满 24 小时的单：按店合计，最急的店在前 */
export function waitingOrders(shops: Array<{ shopKey: string; name: string; syncedAt?: number; orders: Array<{ orderId: string; createdAt: number; status: number }> }>, now: number): WaitingShop[] {
  return shops.flatMap((shop) => {
    if (!shop.syncedAt || now - shop.syncedAt > ORDERS_FRESH_MS) return []
    const orders = new Map(shop.orders.filter((row) => row.status === SI_ORDER_STATUS.awaitingShipment && now - row.createdAt >= REMIND_AFTER_MS).map((row) => [row.orderId, row.createdAt]))
    if (!orders.size) return []
    const times = [...orders.values()]
    return [{ shopKey: shop.shopKey, name: shop.name, count: times.length, overdue: times.filter((at) => now - at >= SHIP_WITHIN_MS).length, firstDueAt: Math.min(...times) + SHIP_WITHIN_MS }]
  }).sort((a, b) => a.firstDueAt - b.firstDueAt)
}
