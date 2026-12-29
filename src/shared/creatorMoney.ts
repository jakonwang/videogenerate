// 达人投入和回报：全软件只认这一套口径（总览、达人库、一本账都从这里算）。纯函数，单测在 test/creator-ledger.smoke.ts。
//
//   成交     = 扣掉取消、退货退款后的联盟订单金额
//   平台扣费 = 平台从这单里扣走的钱（含运费、退货损失、店铺优惠券），不含达人佣金；结算了用真实结算单，没结算的按平台预估或本店已结算的比率估
//   毛利     = 成交 − 商品成本 − 平台扣费                    （还没给达人花钱时剩下的）
//   总投入   = 样品货值 + 样品运费 + 普通佣金 + 广告佣金 + 广告花费（按视频编号对得上的部分）
//   净赚     = 毛利 − 总投入
//   回报倍数 = 毛利 ÷ 总投入：每投入 1 块收回几块，大于 1 才是赚
//
// 没填成本的绝不当 0：complete = false，这时 net 只是「最多赚这么多」，roi 不给。
import type { CreatorHubOrder } from './creatorHub'
import { looseId } from './bigId'

const DAY = 86_400_000

export const MONEY_DAYS = [7, 30, 90] as const
export type MoneyDays = (typeof MONEY_DAYS)[number]
export const cleanMoneyDays = (value: unknown): MoneyDays => (MONEY_DAYS.includes(Number(value) as MoneyDays) ? (Number(value) as MoneyDays) : 30)

/** 联盟订单里取消、退掉、没送到的单（平台标 303 而且没有可算佣金的金额）：不算成交，也没有佣金 */
export const isDeadOrder = (order: Pick<CreatorHubOrder, 'settlementStatus' | 'actualCommissionBase'>) => order.settlementStatus === 303 && !((order.actualCommissionBase ?? 0) > 0)

/** 这单最后留下了几成（0..1） */
export function keptRatio(order: Pick<CreatorHubOrder, 'settlementStatus' | 'actualCommissionBase' | 'commissionBase' | 'quantity' | 'refundQuantity' | 'returnQuantity'>) {
  if (isDeadOrder(order) || !(order.quantity > 0)) return 0
  // 同一件退货退款时两个数都是 1，不能加起来
  const byQty = Math.max(0, order.quantity - Math.max(order.refundQuantity || 0, order.returnQuantity || 0)) / order.quantity
  const byBase = order.actualCommissionBase != null && order.commissionBase > 0 ? Math.min(1, order.actualCommissionBase / order.commissionBase) : 1
  return Math.min(byQty, byBase)
}

/** 普通佣金和广告佣金：一单只会有一种（真实结算单核对过），所以可以直接相加 */
export function orderCommissions(order: CreatorHubOrder, kept = keptRatio(order)) {
  return { standard: order.actualCommission ?? (order.estCommission || 0) * kept, ads: (order.estAdsCommission || 0) * kept }
}

export type MoneyLine = {
  shopId: string
  creatorId: string
  handle: string
  nickname: string
  productId: string
  skuId: string
  title: string
  at: number
  units: number
  gmv: number
  /** 取消、退掉的金额 */
  lost: number
  commission: number
  adsCommission: number
  fee: number
  /** real 真实结算 / est 估的 / none 估不出来 */
  feeFrom: 'real' | 'est' | 'none'
  /** 这一行的商品成本；null = 没填 */
  cost: number | null
}
export type MoneySample = { /** 样品申请的 id */ id: string; shopId: string; creatorId: string; productId: string; title: string; at: number; goods?: number; shipping?: number }
export type MoneyAd = { shopId: string; creatorId: string; productId: string; at: number; cost: number }

/**
 * 拿订单去对结算单用的钥匙。以前存的订单编号末几位被取整过，相邻的两单会变成同一个号，所以要加上下单的那一秒；
 * 真编号的直接用编号。对照表两种钥匙都要放（orderKeys）。
 */
export const looseOrderKey = (orderId: string, at: number) => `${looseId(orderId)}|${Math.floor(at / 1000)}`
export const orderKeys = (orderId: string, at: number) => [orderId, looseOrderKey(orderId, at)]
const keyOf = (order: CreatorHubOrder) => (order.exactIds ? order.orderId : looseOrderKey(order.orderId, order.createdAt))

/** 一个订单的结算（几条结算记录加起来） */
export type OrderSettlement = { settlement: number; revenue: number; settled: boolean }
/** 多件单里别的行（不是达人带的也在里面），用来把整单扣费按金额分开 */
export type OrderPart = { skuId: string; amount: number; dead: boolean }

export function buildMoneyLines(input: {
  orders: CreatorHubOrder[]
  /** key 见 orderKeys */
  settlements: Map<string, OrderSettlement>
  parts: Map<string, OrderPart[]>
  costOf: (order: CreatorHubOrder) => number | null
  /** 本店已结算的单太少时用的扣费比率 */
  fallbackFeeRate?: number
}): { lines: MoneyLine[]; feeRate?: number; feeSample: number } {
  const groups = new Map<string, CreatorHubOrder[]>()
  for (const order of input.orders) {
    const key = keyOf(order)
    const list = groups.get(key)
    if (list) list.push(order)
    else groups.set(key, [order])
  }
  const lines: MoneyLine[] = []
  const waiting: MoneyLine[] = []
  let feeSum = 0
  let feeBase = 0
  let feeSample = 0
  for (const [key, orders] of groups) {
    const money = input.settlements.get(key)
    // 结算单说这单一分钱没收到（退了）：以结算单为准
    const refunded = Boolean(money?.settled && money.revenue <= 0)
    const own = orders.map((order) => {
      const kept = refunded ? 0 : keptRatio(order)
      const { standard, ads } = refunded ? { standard: 0, ads: 0 } : orderCommissions(order, kept)
      const unit = kept > 0 ? input.costOf(order) : 0
      const units = order.quantity * kept
      const line: MoneyLine = {
        shopId: order.shopId, creatorId: order.creatorId, handle: order.creatorHandle, nickname: order.creatorNickname, productId: order.productId || order.skuId, skuId: order.skuId, title: order.productTitle || '', at: order.createdAt,
        units, gmv: order.unitPrice * units, lost: order.unitPrice * (order.quantity - units), commission: standard, adsCommission: ads, fee: 0, feeFrom: 'none', cost: unit == null ? null : unit * units,
      }
      return { order, line, weight: order.unitPrice * order.quantity }
    })
    for (const item of own) lines.push(item.line)
    const gmv = own.reduce((sum, item) => sum + item.line.gmv, 0)
    if (!money) {
      for (const item of own) {
        // 取消的单平台不扣钱
        if (item.line.gmv > 0) waiting.push(item.line)
        else item.line.feeFrom = 'est'
      }
      continue
    }
    const mine = new Set(orders.map((order) => looseId(order.skuId)))
    const others = (input.parts.get(key) || []).filter((part) => !mine.has(looseId(part.skuId)) && !part.dead)
    const total = gmv + (refunded ? 0 : others.reduce((sum, part) => sum + part.amount, 0))
    const commission = own.reduce((sum, item) => sum + item.line.commission + item.line.adsCommission, 0)
    const fee = total - money.settlement - commission
    const weight = own.reduce((sum, item) => sum + item.weight, 0) + others.reduce((sum, part) => sum + part.amount, 0)
    for (const item of own) {
      item.line.fee = weight > 0 ? (fee * item.weight) / weight : fee / own.length
      item.line.feeFrom = money.settled ? 'real' : 'est'
      if (money.settled) { feeSum += item.line.fee; feeBase += item.line.gmv; feeSample += 1 }
    }
  }
  const feeRate = feeSample >= 20 && feeBase > 0 ? Math.max(0, feeSum / feeBase) : input.fallbackFeeRate
  if (feeRate != null) for (const line of waiting) { line.fee = line.gmv * feeRate; line.feeFrom = 'est' }
  return { lines, feeRate, feeSample }
}

export type Money = {
  orders: number
  units: number
  gmv: number
  lost: number
  productCost: number
  fee: number
  /** 平台扣费里估的那部分 */
  feeEst: number
  commission: number
  adsCommission: number
  samples: number
  sampleGoods: number
  sampleShipping: number
  adSpend: number
  /** 没填成本的商品的成交额 */
  missingGmv: number
  missingSamples: number
  missingShipping: number
  /** 平台扣费估不出来的成交额 */
  missingFeeGmv: number
  back: number
  invest: number
  net: number
  /** 不算广告花费时的净赚（评达人等级用：投不投广告是店铺定的） */
  netNoAds: number
  roi?: number
  complete: boolean
}
export const blankMoney = (): Money => ({
  orders: 0, units: 0, gmv: 0, lost: 0, productCost: 0, fee: 0, feeEst: 0, commission: 0, adsCommission: 0, samples: 0, sampleGoods: 0, sampleShipping: 0, adSpend: 0,
  missingGmv: 0, missingSamples: 0, missingShipping: 0, missingFeeGmv: 0, back: 0, invest: 0, net: 0, netNoAds: 0, complete: true,
})

export function addLine(money: Money, line: MoneyLine) {
  if (line.gmv > 0) money.orders += 1
  money.units += line.units
  money.gmv += line.gmv
  money.lost += line.lost
  money.fee += line.fee
  if (line.feeFrom === 'est') money.feeEst += line.fee
  if (line.feeFrom === 'none') money.missingFeeGmv += line.gmv
  money.commission += line.commission
  money.adsCommission += line.adsCommission
  if (line.cost == null) money.missingGmv += line.gmv
  else money.productCost += line.cost
}
export function addSample(money: Money, sample: MoneySample) {
  money.samples += 1
  money.sampleGoods += sample.goods ?? 0
  money.sampleShipping += sample.shipping ?? 0
  if (sample.goods == null) money.missingSamples += 1
  else if (sample.shipping == null) money.missingShipping += 1
}
export const addAd = (money: Money, ad: MoneyAd) => { money.adSpend += ad.cost }

export function finishMoney(money: Money): Money {
  money.back = money.gmv - money.productCost - money.fee
  const own = money.sampleGoods + money.sampleShipping + money.commission + money.adsCommission
  money.invest = own + money.adSpend
  money.netNoAds = money.back - own
  money.net = money.back - money.invest
  money.complete = !(money.missingGmv > 0 || money.missingSamples > 0 || money.missingShipping > 0 || money.missingFeeGmv > 0)
  money.roi = money.complete && money.invest > 0 ? money.back / money.invest : undefined
  return money
}
/** 几份账加起来（factor：换成同一个币种） */
export function sumMoneys(list: Array<{ money: Money; factor?: number }>): Money {
  const out = blankMoney()
  const plain = new Set<keyof Money>(['orders', 'units', 'samples', 'missingSamples', 'missingShipping'])
  for (const { money, factor = 1 } of list) {
    for (const key of Object.keys(out) as Array<keyof Money>) {
      if (key === 'roi' || key === 'complete') continue
      ;(out[key] as number) += (money[key] as number) * (plain.has(key) ? 1 : factor)
    }
  }
  return finishMoney(out)
}

export type MoneyFacts = { lines: MoneyLine[]; samples: MoneySample[]; ads: MoneyAd[] }
export type MoneyRange = { start: number; end: number }
export type MoneyBy = 'all' | 'creator' | 'product'

/** 同一段时间的投入对同一段时间的回报：订单按下单日，寄样按寄出日，广告按花钱那天 */
export function tallyMoney(facts: MoneyFacts, range: MoneyRange, by: MoneyBy): Map<string, Money> {
  const out = new Map<string, Money>()
  const inside = (at: number) => at >= range.start && at < range.end
  const of = (row: { shopId: string; creatorId: string; productId: string }) => {
    const key = by === 'all' ? '' : `${row.shopId}:${by === 'creator' ? row.creatorId : row.productId}`
    let money = out.get(key)
    if (!money) out.set(key, money = blankMoney())
    return money
  }
  for (const line of facts.lines) if (inside(line.at)) addLine(of(line), line)
  for (const sample of facts.samples) if (inside(sample.at)) addSample(of(sample), sample)
  for (const ad of facts.ads) if (inside(ad.at)) addAd(of(ad), ad)
  for (const money of out.values()) finishMoney(money)
  return out
}

/* ------------------------------------------------------------ 时间段 */

/** 店铺当地今天零点 */
export function shopDayStart(now: number, timeZone = 'Asia/Ho_Chi_Minh') {
  const read = (zone: string) => new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(now)
  let parts: Intl.DateTimeFormatPart[]
  try { parts = read(timeZone) } catch { parts = read('Asia/Ho_Chi_Minh') }
  const n = (type: string) => Number(parts.find((part) => part.type === type)?.value || 0)
  return Math.floor(now / 1000) * 1000 - (n('hour') * 3600 + n('minute') * 60 + n('second')) * 1000
}

export type MoneyWindow = {
  /** 截止昨天的整 N 天；订单没同步到那么早就从有订单的第一天算起，投入也从那天算起 */
  range: MoneyRange
  short: boolean
  /** 上一期同样长；数据够不着时没有 */
  previous?: MoneyRange
}
export function moneyWindow(days: number, now: number, coveredFrom?: number, timeZone?: string): MoneyWindow {
  const end = shopDayStart(now, timeZone)
  const want = end - days * DAY
  const from = coveredFrom == null ? want : Math.min(end, Math.max(want, coveredFrom))
  const before = want - days * DAY
  return { range: { start: from, end }, short: from > want, previous: coveredFrom != null && coveredFrom <= before ? { start: before, end: want } : undefined }
}

/* ------------------------------------------------------------ 界面用的 */

export type MoneyMissing = { shopId: string; productId: string; title: string; thumb?: string; gmv: number; units: number; samples: number; /** 换成合计币种后的成交额，排序用 */ weight: number; /** 只差寄样运费：每份进价已经有了 */ unitCost?: number }
export type MoneyShopInfo = {
  shopId: string
  currency: string
  money: Money
  previous?: Money
  start: number
  end: number
  /** 有订单数据的天数不够所选天数 */
  short: boolean
  coveredFrom?: number
  /** 中间没同步到订单的天（两次同步隔太久漏下的） */
  gapDays: number
  previousGapDays: number
  ordersSyncedAt?: number
  /** 全店这段时间的广告花费；没有投放数据时没有 */
  adTotal?: number
  /** 这段时间出过单的达人（自己的号不算） */
  sellers?: number
  /** 成交里自己的号带来的那部分（合计里照样算着） */
  own?: { gmv: number; orders: number; accounts: number }
}
export type CreatorMoneyReport = {
  days: MoneyDays
  currency: string
  converted: boolean
  money: Money
  previous?: Money
  shops: MoneyShopInfo[]
  missing: MoneyMissing[]
  creators: number
  losing: number
  updatedAt: number
}
export type CreatorMoneySort = 'net' | 'gmv' | 'invest' | 'roi' | 'samples' | 'commission' | 'adSpend'
export type CreatorMoneyOnly = 'all' | 'earn' | 'lose' | 'unsure'
export type CreatorMoneyRow = { key: string; shopId: string; id: string; currency: string; name: string; handle?: string; avatar?: string; money: Money }
export type CreatorMoneyQuery = { shopId?: string; days?: number; by: 'creator' | 'product'; sort?: CreatorMoneySort; dir?: 1 | -1; only?: CreatorMoneyOnly; q?: string; page?: number; pageSize?: number }
export type CreatorMoneyPage = { rows: CreatorMoneyRow[]; total: number; page: number; /** 按达人看时：自己的号不进排名，单独列 */ own?: CreatorMoneyRow[] }

/** 达人（店:编号）→ 这段时间的成交和净赚，给别的名单显示同一套数字 */
export type CreatorMoneyMap = { days: MoneyDays; rows: Record<string, { gmv: number; net: number; roi?: number; complete: boolean }> }

/** 亏的：连「最多赚多少」都是负的，成本没填全也肯定是亏；赚的：账是完整的才算 */
export const moneyState = (money: Money): CreatorMoneyOnly => (money.net < 0 ? 'lose' : !money.complete ? 'unsure' : 'earn')

export function sortMoneyRows(rows: CreatorMoneyRow[], sort: CreatorMoneySort = 'net', dir: 1 | -1 = -1, factor: (shopId: string) => number = () => 1) {
  const value = (row: CreatorMoneyRow) => {
    const m = row.money
    if (sort === 'roi') return m.roi
    if (sort === 'samples') return m.samples
    return (sort === 'commission' ? m.commission + m.adsCommission : m[sort]) * factor(row.shopId)
  }
  // 没有倍数的（没花钱、算不准）不管怎么排都放最后
  return [...rows].sort((a, b) => {
    const [x, y] = [value(a), value(b)]
    if (x == null || y == null) return x == null && y == null ? b.money.gmv - a.money.gmv : x == null ? 1 : -1
    return (x - y) * dir || b.money.gmv - a.money.gmv || a.key.localeCompare(b.key)
  })
}
