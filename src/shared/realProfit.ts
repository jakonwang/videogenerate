/**
 * 店铺真实盈利（按下单日）：
 *   平台结算给我的钱 − 商品成本 − 寄给达人的样品 − 广告费 − 广告多扣的（税费） = 真实盈利
 *
 * - 结算单已经扣掉平台费、达人佣金和退款，所以佣金只单独列出来看，不再减一次。
 * - 还没结算（或结算单没读到）的单，按这家店「结算过的单，每卖 1 块最后到手多少」估，单独标「估」。
 * - 退款退货、取消的单：货还能再卖，不算商品成本；平台倒扣的运费已经在结算单里。
 * - 换货补发（0 元单）照样寄出一份货，算成本；样品单在「样品」里算，不重复。
 * - 广告费按扣掉广告券的实付算；店铺余额被扣的广告费比后台花费多出来的部分（税费等）单独一项，见 adFeeRate。
 * - 没填进价的绝不当 0：记进 missing，盈利标「不完整」。
 * 纯函数：读库在 main/modules/seller-inventory/realProfitReader.ts，单测在 test/real-profit.smoke.ts。
 */
import { looseId } from './bigId'
import { dateRange, isCountedStatus, shiftDate, SI_ORDER_STATUS } from './sellerInventory'

/* ------------------------------------------------------------ 时间段 */

export type ProfitPeriod = 'yesterday' | '7d' | '30d' | 'month' | 'lastMonth'
export const PROFIT_PERIODS: ProfitPeriod[] = ['yesterday', '7d', '30d', 'month', 'lastMonth']
export type ProfitRange = { start: string; end: string; prevStart: string; prevEnd: string }

const spanOf = (start: string, end: string) => Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1

/** 只算完整的天（到昨天为止）。本月和上个月同样的天数比；1 号时本月还没有完整的一天，只看得到今天 */
export function profitRange(period: ProfitPeriod | number, today: string): ProfitRange {
  const yesterday = shiftDate(today, -1)
  if (period === 'month') {
    const start = `${today.slice(0, 7)}-01`
    const end = yesterday >= start ? yesterday : today
    const prevStart = `${shiftDate(start, -1).slice(0, 7)}-01`
    const prevLast = shiftDate(start, -1)
    const prevEnd = shiftDate(prevStart, spanOf(start, end) - 1)
    return { start, end, prevStart, prevEnd: prevEnd < prevLast ? prevEnd : prevLast }
  }
  if (period === 'lastMonth') {
    const end = shiftDate(`${today.slice(0, 7)}-01`, -1)
    const start = `${end.slice(0, 7)}-01`
    const prevEnd = shiftDate(start, -1)
    return { start, end, prevStart: `${prevEnd.slice(0, 7)}-01`, prevEnd }
  }
  const days = period === 'yesterday' ? 1 : period === '7d' ? 7 : period === '30d' ? 30 : Math.min(365, Math.max(1, Math.trunc(Number(period)) || 30))
  const start = shiftDate(yesterday, -(days - 1))
  return { start, end: yesterday, prevStart: shiftDate(start, -days), prevEnd: shiftDate(start, -1) }
}

/* ------------------------------------------------------------ 输入 */

export type RealLine = { orderId: string; skuId: string; productId: string; sellerSku: string; skuName: string; name: string; date: string; quantity: number; amount: number; status: number }
export type RealSettlement = { orderId: string; date: string; settled: boolean; tradeType: number; revenue: number; settlement: number }
/** 逐单数据开始之前的日子：只有每天每个规格的成交额和件数 */
export type RealCompass = { date: string; skuId: string; productId: string; sellerSku: string; skuName: string; name: string; units: number; amount: number }
export type RealSample = { date: string; /** undefined = 没填成本 */ cost?: number; shippingUnknown?: boolean; orderId?: string }
export type RealAds = { /** 店铺币种，已经去掉广告券抵的 */ product: number; live: number; /** 广告券抵掉的，没花钱 */ credit?: number; /** 那天还没过完时读的，数偏少 */ partial?: boolean }
export type RealCommission = { /** 达人佣金 */ creator: number; /** 广告佣金 */ ads: number }

export type RealShopInput = {
  shopKey: string
  /** 从哪天算到哪天 */
  start: string
  end: string
  /** 这天起有逐单数据；空 = 一天都没有 */
  ordersFrom: string
  lines: RealLine[]
  settlements: RealSettlement[]
  compass: RealCompass[]
  /** 店铺后台每天的总成交额：用来发现「有成交、却没有明细」的日子 */
  dailyGmv: Map<string, number>
  samples: RealSample[]
  /** null = 没关联投放店，广告费不知道 */
  ads: Map<string, RealAds> | null
  /** 投放库里从没有过这个店的计划：没投广告，不是漏了数据 */
  adsNever?: boolean
  /** 实际扣款比后台花费多出的比例（adFeeRate）；空 = 还算不出 */
  adsExtraRate?: number
  commission: Map<string, RealCommission>
  costOf: (line: RealLine | RealCompass) => number | null
  /** 没填进价的货归到哪一条（款号或商品） */
  costGroup: (line: RealLine | RealCompass) => { key: string; code: string; productId: string; name: string }
}

/* ------------------------------------------------------------ 广告多扣的部分 */

/** 平台从店铺余额扣的一笔广告费（正数 = 扣走） */
export type RealAdPay = { at: number; date: string; amount: number }
export type RealAdFee = {
  /** 实付花费的多少倍以外又扣了多少，比如 0.1；空 = 还算不出 */
  rate?: number
  /** none 没有扣款单；few 扣款太少；gap 中间缺广告数据；odd 对不上，不敢算 */
  reason?: 'none' | 'few' | 'gap' | 'odd'
  /** 拿来算比例的那段：第一笔扣款之后到最后一笔，扣了多少、后台花了多少 */
  from?: string
  to?: string
  paid?: number
  spent?: number
  /** 所选时间段里的扣款 */
  pays: RealAdPay[]
}

const DAY_MS = 86_400_000
/** 至少隔出这么多段、跨这么多天才算 */
const MIN_FEE_SPANS = 3
const MIN_FEE_DAYS = 14

/**
 * 每笔扣款结清上一笔之后的花费，所以第一笔只当起点：之后累计扣的 ÷ 同一段的实付花费 − 1。
 * 扣款当天的花费按扣款时刻折算。少扣了、多得离谱、或某一段明显对不上（漏读了扣款单）就不推算。
 */
export function adFeeRate(pays: RealAdPay[], spendOf: (date: string) => number | undefined, dayPart: (at: number) => number): Omit<RealAdFee, 'pays'> {
  const list: RealAdPay[] = []
  for (const pay of [...pays].sort((a, b) => a.at - b.at)) {
    const last = list[list.length - 1]
    // 一天内连扣几笔是同一次
    if (last && pay.at - last.at < DAY_MS) list[list.length - 1] = { ...pay, amount: last.amount + pay.amount }
    else list.push(pay)
  }
  if (!list.length) return { reason: 'none' }
  const first = list[0]!
  const end = list[list.length - 1]!
  if (list.length - 1 < MIN_FEE_SPANS || end.at - first.at < MIN_FEE_DAYS * DAY_MS) return { reason: 'few' }
  const spans: Array<{ paid: number; spent: number }> = []
  for (let index = 1; index < list.length; index += 1) {
    const [from, to] = [list[index - 1]!, list[index]!]
    let spent = 0
    for (const date of dateRange(from.date, to.date)) {
      const cost = spendOf(date)
      if (cost === undefined) return { reason: 'gap' }
      spent += cost * ((date === to.date ? dayPart(to.at) : 1) - (date === from.date ? dayPart(from.at) : 0))
    }
    spans.push({ paid: to.amount, spent })
  }
  const paid = spans.reduce((sum, span) => sum + span.paid, 0)
  const spent = spans.reduce((sum, span) => sum + span.spent, 0)
  const base = { from: first.date, to: end.date, paid, spent }
  const ratio = spent > 0 ? paid / spent : 0
  if (ratio < 1 || ratio > 1.25 || spans.some((span) => !(span.paid > span.spent * 0.7 && span.paid < span.spent * 1.4))) return { ...base, reason: 'odd' }
  return { ...base, rate: ratio - 1 }
}

/* ------------------------------------------------------------ 结果 */

export type RealProfitDay = {
  date: string
  /** orders 逐单算；compass 只有当天总数，整天是估的；none 没有数据 */
  basis: 'orders' | 'compass' | 'none'
  /** 不算取消的成交额 / 单数 */
  sales: number
  orders: number
  cancelled: number
  /** 签收前后退回来、没收到钱的单 */
  returned: number
  /** 已经结算的钱（含赔付、调整） */
  settled: number
  settledOrders: number
  settledSales: number
  adjustments: number
  /** 没结算的单估出来的钱 */
  estimated: number
  openOrders: number
  /** 早就送达了、却两边都找不到结算单的单数 */
  lostOrders: number
  /** 没结算、也估不出来的成交额 */
  unknownSales: number
  goods: number
  /** 商品成本里没结算的那部分（估） */
  goodsEstimated: number
  units: number
  /** 没填进价的件数和成交额 */
  missingUnits: number
  missingSales: number
  /** 填了进价的成交额 */
  costedSales: number
  samples: number
  sampleCount: number
  sampleMissing: number
  sampleShippingUnknown: number
  adsProduct: number
  adsLive: number
  /** 广告券抵掉的，不算花费，只列出来看 */
  adsCredit: number
  /** 实际扣款比后台花费多出来的（税费等，推算） */
  adsExtra: number
  /** 投放库里没有这天 / 这天只读到一半 */
  adsMissing: boolean
  adsPartial: boolean
  /** 已含在结算里，只是列出来看 */
  commission: number
  adsCommission: number
  profit: number
}

export type RealMissingCost = { key: string; code: string; productId: string; name: string; units: number; sales: number }
export type RealShopDays = { shopKey: string; /** 每卖 1 块（不算取消）最后到手多少；没有结算过的单就是空 */ payoutRate?: number; /** 没退回来的占比 */ keptRate: number; rateOrders: number; days: RealProfitDay[]; missing: Array<{ date: string; item: RealMissingCost }> }

/** 至少这么多结算过的单，估的比率才算数 */
export const MIN_RATE_ORDERS = 20
/** 下单这么多天后还没有结算单（待结算的也没有），多半是漏读了 */
const LOST_AFTER_DAYS = 5

const blankDay = (date: string): RealProfitDay => ({
  date, basis: 'none', sales: 0, orders: 0, cancelled: 0, returned: 0, settled: 0, settledOrders: 0, settledSales: 0, adjustments: 0, estimated: 0, openOrders: 0, lostOrders: 0, unknownSales: 0,
  goods: 0, goodsEstimated: 0, units: 0, missingUnits: 0, missingSales: 0, costedSales: 0, samples: 0, sampleCount: 0, sampleMissing: 0, sampleShippingUnknown: 0,
  adsProduct: 0, adsLive: 0, adsCredit: 0, adsExtra: 0, adsMissing: false, adsPartial: false, commission: 0, adsCommission: 0, profit: 0,
})

export function computeRealDays(input: RealShopInput): RealShopDays {
  const days = new Map(dateRange(input.start, input.end).map((date) => [date, blankDay(date)]))
  const missing = new Map<string, { date: string; item: RealMissingCost }>()
  const addMissing = (day: RealProfitDay, line: RealLine | RealCompass, units: number, sales: number) => {
    day.missingUnits += units
    day.missingSales += sales
    const group = input.costGroup(line)
    const id = `${day.date}|${group.key}`
    const current = missing.get(id)
    if (current) { current.item.units += units; current.item.sales += sales } else missing.set(id, { date: day.date, item: { ...group, units, sales } })
  }

  // 一单的结算可能分几条；调整（赔付、补发）单独记在它自己那天
  type Money = { settled: number; revenue: number; pending?: number }
  const money = new Map<string, Money>()
  for (const row of input.settlements) {
    if (row.tradeType === 2) {
      const day = row.settled && row.date >= input.ordersFrom && input.ordersFrom ? days.get(row.date) : undefined
      if (day) { day.settled += row.settlement; day.adjustments += row.settlement }
      continue
    }
    // 9 是平台从店铺余额扣的广告费：花费已经按投放数据算了，这里再减就重复；多扣的见 adFeeRate
    if (row.tradeType !== 1) continue
    const current = money.get(row.orderId)
    if (row.settled) {
      if (current && current.pending === undefined) { current.settled += row.settlement; current.revenue += row.revenue }
      else money.set(row.orderId, { settled: row.settlement, revenue: row.revenue })
    } else if (!current) money.set(row.orderId, { settled: 0, revenue: 0, pending: row.settlement })
    else if (current.pending !== undefined) current.pending += row.settlement
  }

  const orders = new Map<string, RealLine[]>()
  for (const line of input.lines) {
    if (line.status === SI_ORDER_STATUS.unpaid) continue
    const list = orders.get(line.orderId)
    if (list) list.push(line)
    else orders.set(line.orderId, [line])
  }
  const sampleOrders = new Set(input.samples.flatMap((sample) => (sample.orderId ? [looseId(sample.orderId)] : [])))

  // 先从结算过的单学两个比率
  let rateOrders = 0
  let soldSettled = 0
  let paidSettled = 0
  let keptSales = 0
  let allSales = 0
  let cancelledSales = 0
  for (const [orderId, list] of orders) {
    const sales = list.filter((line) => isCountedStatus(line.status)).reduce((sum, line) => sum + line.amount, 0)
    allSales += list.reduce((sum, line) => sum + line.amount, 0)
    cancelledSales += list.reduce((sum, line) => sum + (isCountedStatus(line.status) ? 0 : line.amount), 0)
    const paid = money.get(orderId)
    if (!paid || paid.pending !== undefined || !(sales > 0)) continue
    rateOrders += 1
    soldSettled += sales
    paidSettled += paid.settled
    if (paid.revenue > 0) keptSales += sales
  }
  const payoutRate = rateOrders >= MIN_RATE_ORDERS && soldSettled > 0 ? paidSettled / soldSettled : undefined
  const keptRate = rateOrders >= MIN_RATE_ORDERS && soldSettled > 0 ? keptSales / soldSettled : 1

  const goods = (day: RealProfitDay, line: RealLine | RealCompass, units: number, share: number, estimated: boolean) => {
    if (!(units > 0)) return
    day.units += units
    const cost = input.costOf(line)
    if (cost === null) { addMissing(day, line, units, line.amount); return }
    day.costedSales += line.amount
    day.goods += cost * units * share
    if (estimated) day.goodsEstimated += cost * units * share
  }

  for (const [orderId, list] of orders) {
    const day = days.get(list[0]!.date)
    if (!day) continue
    const live = list.filter((line) => isCountedStatus(line.status))
    const paid = money.get(orderId)
    const isSettled = Boolean(paid && paid.pending === undefined)
    // 样品单：货在「样品」里算过了
    if (sampleOrders.has(looseId(orderId))) { if (isSettled) day.settled += paid!.settled; continue }
    if (isSettled) day.settled += paid!.settled
    if (!live.length) { day.cancelled += 1; continue }
    const sales = live.reduce((sum, line) => sum + line.amount, 0)
    day.orders += 1
    day.sales += sales
    if (isSettled) {
      day.settledOrders += 1
      day.settledSales += sales
      const kept = paid!.revenue > 0 || !(sales > 0)
      if (!kept) { day.returned += 1; continue }
      for (const line of live) goods(day, line, line.quantity, 1, false)
      continue
    }
    // 换货补发没有货款，不用等结算
    if (!(sales > 0)) { for (const line of live) goods(day, line, line.quantity, 1, false); continue }
    day.openOrders += 1
    if (!paid && spanOf(day.date, input.end) > LOST_AFTER_DAYS && live.some((line) => line.status >= SI_ORDER_STATUS.inTransit)) day.lostOrders += 1
    if (payoutRate !== undefined) day.estimated += sales * payoutRate
    else if (paid?.pending !== undefined) day.estimated += paid.pending
    else day.unknownSales += sales
    for (const line of live) goods(day, line, line.quantity, keptRate, true)
  }
  // 有结算、没有订单明细的单（下单早、或明细没读到）：钱照收，货成本不知道
  for (const row of input.settlements) {
    if (!row.settled || row.tradeType !== 1 || orders.has(row.orderId) || !input.ordersFrom || row.date < input.ordersFrom) continue
    const day = days.get(row.date)
    if (day) day.settled += row.settlement
  }

  // 逐单数据之前的日子：只有当天总数（含后来取消的），整天按比率估
  const kept = allSales > 0 ? 1 - cancelledSales / allSales : 1
  const compassDays = new Map<string, number>()
  for (const row of input.compass) {
    const day = days.get(row.date)
    if (!day || (input.ordersFrom && row.date >= input.ordersFrom)) continue
    compassDays.set(row.date, (compassDays.get(row.date) || 0) + row.amount)
    day.basis = 'compass'
    day.sales += row.amount * kept
    if (payoutRate === undefined) day.unknownSales += row.amount * kept
    else day.estimated += row.amount * kept * payoutRate
    goods(day, { ...row, amount: row.amount * kept }, row.units * kept, keptRate, true)
  }

  for (const day of days.values()) {
    if (input.ordersFrom && day.date >= input.ordersFrom) day.basis = 'orders'
    else if (day.basis === 'none' && input.dailyGmv.has(day.date)) {
      const gmv = (input.dailyGmv.get(day.date) || 0) * kept
      // 后台说这天没成交，就是真的 0
      day.basis = 'compass'
      day.sales += gmv
      day.unknownSales += gmv
    }
    const ads = input.ads?.get(day.date)
    if (ads) { day.adsProduct = ads.product; day.adsLive = ads.live; day.adsCredit = ads.credit || 0; day.adsExtra = (ads.product + ads.live) * (input.adsExtraRate || 0); day.adsPartial = Boolean(ads.partial) }
    else day.adsMissing = !input.ads || !input.adsNever
    const commission = input.commission.get(day.date)
    if (commission) { day.commission = commission.creator; day.adsCommission = commission.ads }
  }
  for (const sample of input.samples) {
    const day = days.get(sample.date)
    if (!day) continue
    day.sampleCount += 1
    if (sample.cost === undefined) day.sampleMissing += 1
    else day.samples += sample.cost
    if (sample.shippingUnknown) day.sampleShippingUnknown += 1
  }
  for (const day of days.values()) day.profit = day.settled + day.estimated - day.goods - day.samples - day.adsProduct - day.adsLive - day.adsExtra
  return { shopKey: input.shopKey, payoutRate, keptRate, rateOrders, days: [...days.values()], missing: [...missing.values()] }
}

/* ------------------------------------------------------------ 汇总 */

export type RealTotals = Omit<RealProfitDay, 'date' | 'basis' | 'adsMissing' | 'adsPartial'> & {
  /** 平台给我的钱 = 已结算 + 估 */
  payout: number
  /** 商品 + 直播，不含多扣的那部分 */
  ads: number
  /** 盈利 ÷ 成交额 */
  margin?: number
  /** 成交额里已经结算的占比 */
  settledShare?: number
  /** 要算货成本的成交额里，填了进价的占比 */
  costShare?: number
  /** 整天靠估的天数（没有逐单数据）、完全没数据的天数 */
  roughDays: number
  noDataDays: number
  adsMissingDays: string[]
  adsPartialDays: string[]
  /** 有没填的成本、缺的广告费或估不出来的钱：盈利不是全的 */
  incomplete: boolean
}

const SUM_KEYS = ['sales', 'orders', 'cancelled', 'returned', 'settled', 'settledOrders', 'settledSales', 'adjustments', 'estimated', 'openOrders', 'lostOrders', 'unknownSales', 'goods', 'goodsEstimated', 'units', 'missingUnits', 'missingSales', 'costedSales', 'samples', 'sampleCount', 'sampleMissing', 'sampleShippingUnknown', 'adsProduct', 'adsLive', 'adsCredit', 'adsExtra', 'commission', 'adsCommission', 'profit'] as const
const MONEY_KEYS = ['sales', 'settled', 'settledSales', 'adjustments', 'estimated', 'unknownSales', 'goods', 'goodsEstimated', 'missingSales', 'costedSales', 'samples', 'adsProduct', 'adsLive', 'adsCredit', 'adsExtra', 'commission', 'adsCommission', 'profit'] as const

function finish(sums: Record<(typeof SUM_KEYS)[number], number>, extra: Pick<RealTotals, 'roughDays' | 'noDataDays' | 'adsMissingDays' | 'adsPartialDays'>): RealTotals {
  return {
    ...sums,
    ...extra,
    payout: sums.settled + sums.estimated,
    ads: sums.adsProduct + sums.adsLive,
    margin: sums.sales > 0 ? sums.profit / sums.sales : undefined,
    settledShare: sums.sales > 0 ? sums.settledSales / sums.sales : undefined,
    costShare: sums.costedSales + sums.missingSales > 0 ? sums.costedSales / (sums.costedSales + sums.missingSales) : undefined,
    incomplete: sums.missingUnits > 0 || sums.sampleMissing > 0 || sums.unknownSales > 0 || extra.adsMissingDays.length > 0 || extra.noDataDays > 0,
  }
}

export function sumRealDays(days: RealProfitDay[]): RealTotals {
  const sums = Object.fromEntries(SUM_KEYS.map((key) => [key, days.reduce((total, day) => total + day[key], 0)])) as Record<(typeof SUM_KEYS)[number], number>
  return finish(sums, {
    roughDays: days.filter((day) => day.basis === 'compass').length,
    noDataDays: days.filter((day) => day.basis === 'none').length,
    adsMissingDays: days.filter((day) => day.adsMissing).map((day) => day.date),
    adsPartialDays: days.filter((day) => day.adsPartial).map((day) => day.date),
  })
}

/** 几家店合计：每一项都是各店相加，所以和单店的数一定对得上 */
export function sumRealTotals(list: Array<{ totals: RealTotals; factor: number }>): RealTotals {
  const sums = Object.fromEntries(SUM_KEYS.map((key) => [key, list.reduce((total, { totals, factor }) => total + totals[key] * ((MONEY_KEYS as readonly string[]).includes(key) ? factor : 1), 0)])) as Record<(typeof SUM_KEYS)[number], number>
  const union = (pick: (totals: RealTotals) => string[]) => [...new Set(list.flatMap((item) => pick(item.totals)))].sort()
  return finish(sums, {
    roughDays: Math.max(0, ...list.map((item) => item.totals.roughDays)),
    noDataDays: Math.max(0, ...list.map((item) => item.totals.noDataDays)),
    adsMissingDays: union((totals) => totals.adsMissingDays),
    adsPartialDays: union((totals) => totals.adsPartialDays),
  })
}

export type RealProfitShop = {
  shopKey: string
  name: string
  region: string
  currency: string
  days: RealProfitDay[]
  totals: RealTotals
  previous: RealTotals
  /** 上一期数据全不全：不全就不比较 */
  comparable: boolean
  payoutRate?: number
  rateOrders: number
  /** 逐单数据从哪天开始 */
  ordersFrom: string
  missing: RealMissingCost[]
  adFee?: RealAdFee
  /** 没见过的结算记录：没算进去，要告诉用户 */
  unknownMoney?: { count: number; amount: number; types: number[] }
  adStore?: { storeId: string; name: string; never?: boolean }
}

/** 要用户填进价的一条：几家店卖同一个款号的合成一条 */
export type RealCostTodo = RealMissingCost & { /** 在哪几家店卖 */ shops: string[]; shopKey: string; /** 填的进价按哪个币种 */ currency: string }

export type RealProfitView = {
  range: ProfitRange
  /** 合计用的币种；converted = 混了币种，已换成人民币 */
  currency: string
  converted: boolean
  total: RealTotals
  previous: RealTotals
  comparable: boolean
  days: Array<{ date: string; profit: number; payout: number; previousProfit?: number }>
  shops: RealProfitShop[]
  /** 按成交额从多到少（合计币种） */
  todo: RealCostTodo[]
  /** 有花费、但没关联到任何店的投放店 */
  strayAds: Array<{ storeId: string; name: string; cost: number; currency: string }>
  computedAt: number
}

/** 几家店的账合起来。factor：店铺币种 → 合计币种 */
export function buildRealView(input: { shops: Array<RealProfitShop & { before: RealProfitDay[] }>; range: ProfitRange; currency: string; converted: boolean; factor: (shop: RealProfitShop) => number; strayAds: RealProfitView['strayAds']; computedAt: number }): RealProfitView {
  const days = new Map<string, RealProfitView['days'][number]>()
  const previousDays: number[] = []
  const comparable = input.shops.length > 0 && input.shops.every((shop) => shop.comparable)
  for (const shop of input.shops) {
    const factor = input.factor(shop)
    for (const day of shop.days) {
      const row = days.get(day.date) || { date: day.date, profit: 0, payout: 0 }
      row.profit += day.profit * factor
      row.payout += (day.settled + day.estimated) * factor
      days.set(day.date, row)
    }
    shop.before.forEach((day, index) => { previousDays[index] = (previousDays[index] || 0) + day.profit * factor })
  }
  const list = [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
  if (comparable) list.forEach((day, index) => { if (previousDays[index] !== undefined) day.previousProfit = previousDays[index] })
  const todo = new Map<string, RealCostTodo>()
  for (const shop of input.shops) {
    const factor = input.factor(shop)
    for (const item of shop.missing) {
      // 款号进价几家店共用；币种不一样的店分开填
      const key = item.code ? `${item.key}|${shop.currency}` : `${item.key}|${shop.shopKey}`
      const row = todo.get(key)
      if (row) { row.units += item.units; row.sales += item.sales * factor; if (!row.shops.includes(shop.name)) row.shops.push(shop.name) } else todo.set(key, { ...item, key, sales: item.sales * factor, shops: [shop.name], shopKey: shop.shopKey, currency: shop.currency })
    }
  }
  return {
    range: input.range,
    currency: input.currency,
    converted: input.converted,
    total: sumRealTotals(input.shops.map((shop) => ({ totals: shop.totals, factor: input.factor(shop) }))),
    previous: sumRealTotals(input.shops.map((shop) => ({ totals: shop.previous, factor: input.factor(shop) }))),
    comparable,
    days: list,
    shops: input.shops.map(({ before: _before, missing: _missing, ...shop }) => ({ ...shop, missing: [] })),
    todo: [...todo.values()].sort((a, b) => b.sales - a.sales),
    strayAds: input.strayAds,
    computedAt: input.computedAt,
  }
}

/** 把每天的数切成一个时间段；没有数据的上一期不拿来比 */
export function sliceRealShop(shop: RealShopDays, range: ProfitRange) {
  const pick = (from: string, to: string) => shop.days.filter((day) => day.date >= from && day.date <= to)
  const days = pick(range.start, range.end)
  const before = pick(range.prevStart, range.prevEnd)
  const missing = new Map<string, RealMissingCost>()
  for (const { date, item } of shop.missing) {
    if (date < range.start || date > range.end) continue
    const current = missing.get(item.key)
    if (current) { current.units += item.units; current.sales += item.sales } else missing.set(item.key, { ...item })
  }
  const previous = sumRealDays(before)
  return {
    days,
    totals: sumRealDays(days),
    previous,
    comparable: before.length > 0 && previous.noDataDays === 0 && previous.unknownSales === 0 && previous.adsMissingDays.length === 0,
    missing: [...missing.values()].sort((a, b) => b.sales - a.sales),
    before,
  }
}
