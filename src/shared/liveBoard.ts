/**
 * 直播看板：达人直播、自己直播各卖了多少，哪个号、哪款卖得好，今天该推哪几款，有什么不对劲。
 * 全用已经同步的数据算；拆不开的（自己直播的取消率、款式）给 null，界面写「还分不清」。
 */
import { MIN_ORDERS } from './afterSales'
import { daysBetween, SI_ORDER_STATUS, shiftDate } from './sellerInventory'

export type LiveBoardLine = {
  shopKey: string
  orderId: string
  /** 款号；没款号的用商品编号 */
  code: string
  name: string
  image?: string
  /** 颜色、规格 */
  variant?: string
  productId: string
  date: string
  quantity: number
  amount: number
  status: number
  /** 达人直播带的：达人账号；其他来源为空 */
  liveCreator?: string
  /** 达人带的（直播、视频、橱窗都算） */
  affiliate: boolean
}
export type LiveBoardAdDay = { campaignId: string; name: string; shopKey: string; /** 广告账户的币种；没有就当和店铺一样 */ currency?: string; date: string; cost: number; revenue: number; orders: number }

export type LiveBoardTotal = { gmv: number; prevGmv: number | null; orders: number | null; units: number | null; cancelRate: number | null }
export type LiveBoardRoom = { key: string; kind: 'creator' | 'own'; name: string; shop: string; gmv: number; orders: number; units: number | null; cancelRate: number | null; topStyle?: string; lastDay: string; adSpend?: number; adRoi?: number | null }
export type LiveBoardAdvice = 'push' | 'unknownProfit' | 'noStock' | 'cancelHigh' | 'noProfit' | 'few' | 'watch'
/** 取消集中在哪：平台没给取消原因，只能从订单里看线索；看不出是 null */
export type LiveBoardClue = { kind: 'creator' | 'shop' | 'variant' | 'day' | 'bulk'; name: string; cancelled: number; orders: number; rate: number; rest: number }
export type LiveBoardStyle = { key: string; code: string; name: string; image?: string; gmv: number; units: number; cancelRate: number; stock: number | null; /** 扣掉进价、平台费、佣金、取消后，每卖 100 剩多少（没扣广告费），0～1 */ margin: number | null; advice: LiveBoardAdvice; /** 取消太多、而且单够多的才有 */ clue?: LiveBoardClue | null }
export type LiveBoardAlert =
  | { kind: 'cancel'; key: string; shop: string; style: string; source: 'creator' | 'mixed'; rate: number; before: number | null; orders: number; cancelled: number; money: number; clue: LiveBoardClue | null }
  | { kind: 'silent'; key: string; shop: string; creator: string; days: number; lastDay: string; orders: number; money: number }
export type LiveBoard = {
  days: number
  from: string
  through: string
  currency: string
  creator: LiveBoardTotal
  own: LiveBoardTotal
  ads: { spend: number; prevSpend: number | null; revenue: number; roi: number | null }
  rooms: LiveBoardRoom[]
  styles: LiveBoardStyle[]
  alerts: LiveBoardAlert[]
}

export type BuildLiveBoardInput = {
  /** 数据完整到哪天（最多到昨天） */
  through: string
  /** 订单最早从哪天开始有；上一段不完整就不比较 */
  dataFrom: string
  days: number
  shops: Array<{ key: string; name: string; currency: string }>
  lines: LiveBoardLine[]
  /** 达人订单没同步到最新的店：不报停播 */
  staleShops?: Set<string>
  /** 店铺日数据里的「自己直播」成交 */
  ownDays: Array<{ shopKey: string; date: string; gmv: number }>
  ads: LiveBoardAdDay[]
  stock: Map<string, number>
  margins: Map<string, number | null>
  currency: string
  factor: (currency: unknown) => number
}

/** 取消率超过两成就先不主推 */
const PUSH_MAX_CANCEL = 0.2
const MIN_UNITS = 5
/** 和「取消和退货」一样：不到这么多单不下结论 */
const CANCEL_MIN_ORDERS = MIN_ORDERS
const SILENT_DAYS = 7
const REGULAR_ORDERS = 20

const cancelled = (line: LiveBoardLine) => line.status === SI_ORDER_STATUS.cancelled
const group = <T>(items: T[], key: (item: T) => string) => {
  const map = new Map<string, T[]>()
  for (const item of items) { const k = key(item); const bucket = map.get(k); if (bucket) bucket.push(item); else map.set(k, [item]) }
  return map
}
/** 一单买几个规格有好几行，只算一单 */
const countOrders = (lines: LiveBoardLine[]) => new Set(lines.map((line) => `${line.shopKey}:${line.orderId}`)).size
const countCancelled = (lines: LiveBoardLine[]) => countOrders(lines.filter(cancelled))
const rateOf = (lines: LiveBoardLine[]) => (lines.length ? countCancelled(lines) / countOrders(lines) : 0)

/** 一单买这么多件算一次买很多 */
const BULK_UNITS = 3
const CLUE_GAP = 0.15

/** 取消多的订单有没有集中在一个直播号、一家店、一个颜色、一天，或一次买很多件的单里 */
export function cancelClue(lines: LiveBoardLine[], shopName: (key: string) => string): LiveBoardClue | null {
  const total = countCancelled(lines)
  if (!total) return null
  const bought = new Map<string, number>()
  for (const line of lines) bought.set(`${line.shopKey}:${line.orderId}`, (bought.get(`${line.shopKey}:${line.orderId}`) || 0) + line.quantity)
  const cuts: Array<[LiveBoardClue['kind'], (line: LiveBoardLine) => string]> = [
    ['creator', (line) => line.liveCreator || ''],
    ['variant', (line) => line.variant || ''],
    ['bulk', (line) => ((bought.get(`${line.shopKey}:${line.orderId}`) || 0) >= BULK_UNITS ? String(BULK_UNITS) : '')],
    ['day', (line) => line.date],
    ['shop', (line) => shopName(line.shopKey)],
  ]
  let best: LiveBoardClue | null = null
  for (const [kind, key] of cuts) for (const [name, part] of group(lines, key)) {
    const inside = new Set(part)
    const other = lines.filter((line) => !inside.has(line))
    const size = countOrders(part)
    const others = countOrders(other)
    const count = countCancelled(part)
    if (!name || size < MIN_UNITS || others < MIN_UNITS || count * 2 < total) continue
    const rate = count / size
    const rest = countCancelled(other) / others
    if (rate - rest < CLUE_GAP || (best && rate - rest <= best.rate - best.rest)) continue
    best = { kind, name, cancelled: count, orders: size, rate, rest }
  }
  return best
}

export function buildLiveBoard(input: BuildLiveBoardInput): LiveBoard {
  const { through, days } = input
  const from = shiftDate(through, 1 - days)
  const prevFrom = shiftDate(from, -days)
  const comparable = input.dataFrom <= prevFrom
  const shops = new Map(input.shops.map((shop) => [shop.key, shop]))
  const shopName = (key: string) => shops.get(key)?.name || ''
  const money = (key: string, amount: number) => amount * input.factor(shops.get(key)?.currency)
  const adMoney = (day: LiveBoardAdDay, amount: number) => amount * input.factor(day.currency || shops.get(day.shopKey)?.currency)
  const sum = (lines: LiveBoardLine[]) => lines.reduce((total, line) => total + money(line.shopKey, line.amount), 0)
  const units = (lines: LiveBoardLine[]) => lines.reduce((total, line) => total + line.quantity, 0)
  const orders = countOrders
  const inRange = (date: string, start: string, end: string) => date >= start && date <= end

  // 没付款的不算
  const all = input.lines.filter((line) => line.status !== SI_ORDER_STATUS.unpaid && line.date <= through)
  const live = all.filter((line) => line.liveCreator)
  const now = live.filter((line) => line.date >= from)
  const own = (start: string, end: string) => input.ownDays.filter((day) => inRange(day.date, start, end)).reduce((total, day) => total + money(day.shopKey, day.gmv), 0)
  const adNow = input.ads.filter((day) => inRange(day.date, from, through))
  const spendOf = (list: LiveBoardAdDay[]) => list.reduce((total, day) => total + adMoney(day, day.cost), 0)
  const revenueOf = (list: LiveBoardAdDay[]) => list.reduce((total, day) => total + adMoney(day, day.revenue), 0)
  const dayBefore = shiftDate(from, -1)

  const rooms: LiveBoardRoom[] = [...group(now, (line) => `${line.shopKey}:${line.liveCreator}`)].map(([key, lines]) => {
    const top = [...group(lines, (line) => line.code)].sort((a, b) => sum(b[1]) - sum(a[1]))[0]![1][0]!
    return { key, kind: 'creator' as const, name: lines[0]!.liveCreator!, shop: shopName(lines[0]!.shopKey), gmv: sum(lines), orders: orders(lines), units: units(lines), cancelRate: rateOf(lines), topStyle: top.code.startsWith('#') ? top.name : top.code, lastDay: lines.reduce((last, line) => (line.date > last ? line.date : last), '') }
  })
  // 自己的直播间：订单里不写是哪场卖的，只能用直播计划报上来的成交
  for (const [id, list] of group(adNow, (day) => day.campaignId)) {
    const spend = spendOf(list)
    const revenue = revenueOf(list)
    if (!(spend > 0) && !(revenue > 0)) continue
    rooms.push({ key: `ad:${id}`, kind: 'own', name: list[0]!.name.replace(/_\d{14}$/, ''), shop: shopName(list[0]!.shopKey), gmv: revenue, orders: list.reduce((total, day) => total + day.orders, 0), units: null, cancelRate: null, lastDay: list.reduce((last, day) => (day.cost > 0 && day.date > last ? day.date : last), ''), adSpend: spend, adRoi: spend > 0 ? revenue / spend : null })
  }

  const styles = [...group(now, (line) => line.code)].map(([code, lines]): LiveBoardStyle => {
    const first = lines[0]!
    const cancelRate = rateOf(lines)
    const enough = orders(lines) >= CANCEL_MIN_ORDERS
    const sold = units(lines)
    const stock = input.stock.get(code) ?? null
    const known = lines.map((line) => ({ amount: money(line.shopKey, line.amount), margin: input.margins.get(line.productId) ?? null }))
    const total = known.reduce((value, item) => value + item.amount, 0)
    const covered = known.filter((item) => item.margin !== null)
    const coveredAmount = covered.reduce((value, item) => value + item.amount, 0)
    const margin = total > 0 && coveredAmount >= total * 0.8 ? covered.reduce((value, item) => value + item.amount * item.margin!, 0) / coveredAmount : null
    const advice: LiveBoardAdvice = stock === null || stock < Math.max(10, sold / days * 3) ? 'noStock'
      : cancelRate > PUSH_MAX_CANCEL ? (enough ? 'cancelHigh' : 'watch')
        : sold < MIN_UNITS ? 'few'
          : margin === null ? 'unknownProfit'
            : margin <= 0 ? 'noProfit' : 'push'
    return { key: code, code: code.startsWith('#') ? '' : code, name: first.name, image: lines.find((line) => line.image)?.image, gmv: sum(lines), units: sold, cancelRate, stock, margin, advice, ...(cancelRate > PUSH_MAX_CANCEL && enough ? { clue: cancelClue(lines, shopName) } : {}) }
  })
  const rank = (item: LiveBoardStyle) => (item.advice === 'push' ? 0 : item.advice === 'unknownProfit' ? 1 : 2)
  // 主推里先排能赚得多的；别的按卖得多排
  styles.sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? b.gmv * b.margin! - a.gmv * a.margin! : b.gmv - a.gmv))

  return {
    days, from, through, currency: input.currency,
    creator: { gmv: sum(now), prevGmv: comparable ? sum(live.filter((line) => inRange(line.date, prevFrom, dayBefore))) : null, orders: orders(now), units: units(now), cancelRate: now.length ? rateOf(now) : null },
    own: { gmv: own(from, through), prevGmv: comparable ? own(prevFrom, dayBefore) : null, orders: null, units: null, cancelRate: null },
    ads: { spend: spendOf(adNow), prevSpend: comparable ? spendOf(input.ads.filter((day) => inRange(day.date, prevFrom, dayBefore))) : null, revenue: revenueOf(adNow), roi: spendOf(adNow) > 0 ? revenueOf(adNow) / spendOf(adNow) : null },
    rooms: rooms.sort((a, b) => b.gmv - a.gmv),
    styles,
    alerts: [...cancelAlerts(), ...silentAlerts()].sort((a, b) => b.money - a.money),
  }

  /** 最近 7 天取消率比之前 30 天高很多的款 */
  function cancelAlerts(): LiveBoardAlert[] {
    const recentFrom = shiftDate(through, -6)
    const hasOwn = new Set(input.ownDays.filter((day) => day.date >= recentFrom && day.gmv > 0).map((day) => day.shopKey))
    // 不是达人带的订单里，自己直播和商品卡混在一起，拆不开
    const scoped = all.filter((line) => line.liveCreator || (!line.affiliate && hasOwn.has(line.shopKey)))
    const out: LiveBoardAlert[] = []
    for (const [key, lines] of group(scoped, (line) => `${line.shopKey}:${line.liveCreator ? 'creator' : 'mixed'}:${line.code}`)) {
      const recent = lines.filter((line) => line.date >= recentFrom)
      const before = lines.filter((line) => inRange(line.date, shiftDate(recentFrom, -30), shiftDate(recentFrom, -1)))
      if (orders(recent) < CANCEL_MIN_ORDERS) continue
      const rate = rateOf(recent)
      const usual = orders(before) >= CANCEL_MIN_ORDERS ? rateOf(before) : null
      if (usual === null ? rate < 0.4 : rate < 0.3 || rate < usual + 0.15) continue
      const first = recent[0]!
      out.push({ kind: 'cancel', key: `cancel:${key}`, shop: shopName(first.shopKey), style: first.code.startsWith('#') ? first.name : first.code, source: first.liveCreator ? 'creator' : 'mixed', rate, before: usual, orders: orders(recent), cancelled: countCancelled(recent), money: sum(recent.filter(cancelled)), clue: cancelClue(recent, shopName) })
    }
    return out
  }

  /** 之前常卖货的直播号，7 天以上没有直播订单 */
  function silentAlerts(): LiveBoardAlert[] {
    const out: LiveBoardAlert[] = []
    for (const [key, lines] of group(live, (line) => `${line.shopKey}:${line.liveCreator}`)) {
      if (input.staleShops?.has(lines[0]!.shopKey)) continue
      const count = orders(lines)
      if (count < REGULAR_ORDERS) continue
      const lastDay = lines.reduce((last, line) => (line.date > last ? line.date : last), '')
      const silent = daysBetween(lastDay, through)
      // 换到你别的店去播了，不算停播
      if (silent < SILENT_DAYS || live.some((line) => line.liveCreator === lines[0]!.liveCreator && daysBetween(line.date, through) < SILENT_DAYS)) continue
      // 停播前 30 天平均一周卖多少，就是现在一周少卖的
      const month = lines.filter((line) => line.date > shiftDate(lastDay, -30))
      out.push({ kind: 'silent', key: `silent:${key}`, shop: shopName(lines[0]!.shopKey), creator: lines[0]!.liveCreator!, days: silent, lastDay, orders: count, money: sum(month) / 30 * 7 })
    }
    return out
  }
}
