/** 真实盈利的算法：结算、估算、退货、取消、换货、样品、广告、缺进价，合计和单店对得上。 */
import assert from 'node:assert/strict'
import { adFeeRate, buildRealView, computeRealDays, profitRange, sliceRealShop, sumRealTotals, type RealLine, type RealProfitShop, type RealSettlement, type RealShopInput } from '../src/shared/realProfit'

const START = '2026-12-01'
const END = '2026-12-20'
const near = (actual: number, expected: number, message?: string) => assert.ok(Math.abs(actual - expected) < 1e-6, `${message || ''} ${actual} ≠ ${expected}`)
const line = (orderId: string, patch: Partial<RealLine> = {}): RealLine => ({ orderId, skuId: 'k1', productId: 'p1', sellerSku: 'A-1', skuName: '', name: '耳环', date: '2026-12-10', quantity: 1, amount: 100, status: 130, ...patch })
const paid = (orderId: string, settlement: number, patch: Partial<RealSettlement> = {}): RealSettlement => ({ orderId, date: '2026-12-10', settled: true, tradeType: 1, revenue: 100, settlement, ...patch })

function input(patch: Partial<RealShopInput> = {}): RealShopInput {
  return {
    shopKey: 's', start: START, end: END, ordersFrom: START, lines: [], settlements: [], compass: [], dailyGmv: new Map(), samples: [], ads: new Map(), adsNever: true, commission: new Map(),
    costOf: (item) => (item.sellerSku === 'A-1' ? 10 : null),
    costGroup: (item) => ({ key: `code:${item.sellerSku}`, code: item.sellerSku, productId: item.productId, name: item.name }),
    ...patch,
  }
}
const dayOf = (result: ReturnType<typeof computeRealDays>, date: string) => result.days.find((item) => item.date === date)!

// 20 单结算过的：到手 70%，其中 2 单退了（收入 0）→ 比率 (18×70 − 2×5) / 2000
const base = Array.from({ length: 20 }, (_, index) => line(`o${index}`, { date: '2026-12-05' }))
const basePaid = base.map((item, index) => (index < 18 ? paid(item.orderId, 70, { date: '2026-12-05' }) : paid(item.orderId, -5, { date: '2026-12-05', revenue: 0 })))
const RATE = (18 * 70 - 10) / 2000

{
  const result = computeRealDays(input({ lines: base, settlements: basePaid }))
  const day = dayOf(result, '2026-12-05')
  near(result.payoutRate!, RATE)
  near(result.keptRate, 0.9)
  near(day.settled, 1250)
  near(day.goods, 180, '退回来的 2 单不算货')
  assert.equal(day.returned, 2)
  near(day.profit, 1250 - 180)
}
{
  // 没结算的：钱按比率估，货按没退的比例；取消、没付款的不算
  const result = computeRealDays(input({
    lines: [...base, line('open', { amount: 200, quantity: 2, date: '2026-12-18' }), line('gone', { status: 140, date: '2026-12-18' }), line('unpaid', { status: 100, date: '2026-12-18' })],
    settlements: basePaid,
  }))
  const day = dayOf(result, '2026-12-18')
  near(day.estimated, 200 * RATE)
  near(day.goods, 20 * 0.9)
  assert.deepEqual([day.orders, day.cancelled, day.sales, day.lostOrders], [1, 1, 200, 0])
  // 送到很久还没结算单：提醒
  const late = computeRealDays(input({ lines: [...base, line('late', { date: '2026-12-06', status: 122 })], settlements: basePaid }))
  assert.equal(dayOf(late, '2026-12-06').lostOrders, 1)
}
{
  // 换货补发（0 元）照样寄出一份货；调整记在自己那天；平台扣广告费那笔不算
  const result = computeRealDays(input({
    lines: [...base, line('swap', { amount: 0, quantity: 3 })],
    settlements: [...basePaid, paid('x', 33, { tradeType: 2, date: '2026-12-11' }), paid('cash', -9999, { tradeType: 9, date: '2026-12-11' })],
  }))
  near(dayOf(result, '2026-12-10').goods, 30)
  near(dayOf(result, '2026-12-11').settled, 33)
}
{
  // 一单分几条结算要加起来；待结算的不当成已结算
  const result = computeRealDays(input({ lines: [...base, line('two'), line('wait')], settlements: [...basePaid, paid('two', 50), paid('two', -8, { revenue: 0 }), paid('wait', 60, { settled: false })] }))
  const day = dayOf(result, '2026-12-10')
  near(day.settled, 42)
  assert.equal(day.openOrders, 1)
}
{
  // 没填进价：不当 0，标不完整，列出来
  const result = computeRealDays(input({ lines: [...base, line('b', { sellerSku: 'B-9', quantity: 2 })], settlements: [...basePaid, paid('b', 70)] }))
  const shop = sliceRealShop(result, profitRange('30d', '2026-12-21'))
  assert.equal(shop.totals.incomplete, true)
  assert.deepEqual(shop.missing.map((item) => [item.code, item.units, item.sales]), [['B-9', 2, 100]])
  near(shop.totals.costShare!, 1800 / 1900)
}
{
  // 样品单的货只算一次；老编号被取整过也认得出
  const id = '576543210987654321'
  const result = computeRealDays(input({ lines: [...base, line(id, { amount: 0 })], settlements: basePaid, samples: [{ date: '2026-12-10', cost: 25, orderId: String(Number(id)) }, { date: '2026-12-10' }] }))
  const day = dayOf(result, '2026-12-10')
  assert.deepEqual([day.goods, day.samples, day.sampleCount, day.sampleMissing], [0, 25, 2, 1])
}
{
  // 广告：商品 + 直播都减；没有那天的数据要说出来；没关联广告户也不当 0
  const ads = new Map([['2026-12-05', { product: 100, live: 40 }]])
  const result = computeRealDays(input({ lines: base, settlements: basePaid, ads, adsNever: false }))
  near(dayOf(result, '2026-12-05').profit, 1250 - 180 - 140)
  assert.equal(dayOf(result, '2026-12-06').adsMissing, true)
  assert.equal(dayOf(computeRealDays(input({ lines: base, settlements: basePaid, ads: null, adsNever: false })), '2026-12-05').adsMissing, true)
  assert.equal(dayOf(computeRealDays(input()), '2026-12-05').adsMissing, false, '从没投过广告的店不提醒')
}
{
  // 结算太少：不猜，算进「估不出来」
  const result = computeRealDays(input({ lines: [line('n', { date: '2026-12-18' })] }))
  assert.equal(result.payoutRate, undefined)
  assert.equal(dayOf(result, '2026-12-18').unknownSales, 100)
}
{
  // 佣金只列出来，不影响盈利
  const plain = computeRealDays(input({ lines: base, settlements: basePaid }))
  const withFee = computeRealDays(input({ lines: base, settlements: basePaid, commission: new Map([['2026-12-05', { creator: 300, ads: 20 }]]) }))
  assert.equal(dayOf(withFee, '2026-12-05').profit, dayOf(plain, '2026-12-05').profit)
  assert.equal(dayOf(withFee, '2026-12-05').commission, 300)
}
{
  assert.deepEqual(profitRange('yesterday', '2026-12-24'), { start: '2026-12-23', end: '2026-12-23', prevStart: '2026-12-22', prevEnd: '2026-12-22' })
  assert.deepEqual(profitRange('7d', '2026-12-24'), { start: '2026-12-17', end: '2026-12-23', prevStart: '2026-12-10', prevEnd: '2026-12-16' })
  assert.deepEqual(profitRange('month', '2026-12-24'), { start: '2026-12-01', end: '2026-12-23', prevStart: '2026-11-01', prevEnd: '2026-11-23' })
  assert.deepEqual(profitRange('lastMonth', '2026-01-10'), { start: '2025-12-01', end: '2025-12-31', prevStart: '2025-11-01', prevEnd: '2025-11-30' })
  assert.deepEqual(profitRange('month', '2026-03-31'), { start: '2026-03-01', end: '2026-03-30', prevStart: '2026-02-01', prevEnd: '2026-02-28' })
}
{
  // 合计 = 各店相加，每一项、每一天都对得上
  const range = profitRange('30d', '2026-12-21')
  const make = (shopKey: string, currency: string, extra: RealLine[]): RealProfitShop & { before: never[] } => {
    const read = computeRealDays(input({ shopKey, lines: [...base, ...extra], settlements: basePaid, ads: new Map([['2026-12-05', { product: 100, live: 40 }]]), adsExtraRate: 0.1 }))
    return { shopKey, name: shopKey, region: '', currency, ...sliceRealShop(read, range), rateOrders: read.rateOrders, ordersFrom: START, before: [] }
  }
  const shops = [make('a', 'VND', [line('m', { sellerSku: 'B-9' })]), make('b', 'VND', [line('m', { sellerSku: 'B-9' })]), make('c', 'THB', [line('m', { sellerSku: 'B-9' })])]
  const factor = (shop: RealProfitShop) => (shop.currency === 'THB' ? 0.2 : 0.0003)
  const view = buildRealView({ shops, range, currency: 'CNY', converted: true, factor, strayAds: [], computedAt: 0 })
  for (const key of ['profit', 'settled', 'estimated', 'goods', 'samples', 'ads', 'adsExtra', 'payout'] as const) near(view.total[key], shops.reduce((sum, shop) => sum + shop.totals[key] * factor(shop), 0), key)
  near(view.days.reduce((sum, item) => sum + item.profit, 0), view.total.profit, '每天加起来 = 合计')
  near(view.total.payout - view.total.goods - view.total.samples - view.total.ads - view.total.adsExtra, view.total.profit, '算式两边相等')
  assert.equal(view.total.orders, 63, '单数不换汇率')
  assert.deepEqual(view.todo.map((item) => [item.code, item.currency, item.shops.length]).sort(), [['B-9', 'THB', 1], ['B-9', 'VND', 2]], '同款号、同币种的店合成一条')
  assert.equal(sumRealTotals([]).profit, 0)
}
{
  // 广告多扣的：单独一项减掉，平台扣款本身不再减；算不出就不减
  const day = (n: number) => Date.UTC(2026, 11, n)
  const pay = (n: number, amount: number) => ({ at: day(n), date: `2026-12-${String(n).padStart(2, '0')}`, amount })
  const flat = () => 100
  const midnight = () => 0
  // 第一笔不知道结的是哪段，只当起点；之后每 5 天花 500 扣 550
  const list = [pay(1, 9999), pay(6, 550), pay(11, 300), { ...pay(11, 250), at: day(11) + 3_600_000 }, pay(16, 550)]
  const fee = adFeeRate(list, flat, midnight)
  near(fee.rate!, 0.1)
  assert.deepEqual([fee.from, fee.to, fee.paid, fee.spent], ['2026-12-01', '2026-12-16', 1650, 1500])
  near(adFeeRate(list, flat, (at) => (at === day(1) || at === day(16) ? 0.5 : 0)).spent!, 1500, '扣款当天按时刻折算')
  assert.equal(adFeeRate([], flat, midnight).reason, 'none')
  assert.equal(adFeeRate(list.slice(0, 2), flat, midnight).reason, 'few')
  assert.equal(adFeeRate([pay(1, 1), pay(3, 220), pay(5, 220), pay(7, 220)], flat, midnight).reason, 'few', '不满 14 天')
  assert.equal(adFeeRate(list, (date) => (date === '2026-12-08' ? undefined : 100), midnight).reason, 'gap')
  assert.equal(adFeeRate([pay(1, 1), pay(6, 480), pay(11, 480), pay(16, 480)], flat, midnight).reason, 'odd', '扣得比花的少')
  assert.equal(adFeeRate([pay(1, 1), pay(6, 700), pay(11, 700), pay(16, 700)], flat, midnight).reason, 'odd', '多得离谱')
  assert.equal(adFeeRate([pay(1, 1), pay(6, 550), pay(16, 550), pay(21, 1200)], flat, midnight).rate, undefined, '中间漏读一笔')
  assert.equal(adFeeRate(list, () => 0, midnight).rate, undefined)

  const ads = new Map([['2026-12-05', { product: 100, live: 40, credit: 7 }]])
  const settlements = [...basePaid, paid('cash', -9999, { tradeType: 9, date: '2026-12-05' })]
  const read = (adsExtraRate?: number) => dayOf(computeRealDays(input({ lines: base, settlements, ads, adsNever: false, adsExtraRate })), '2026-12-05')
  near(read(0.1).adsExtra, 14)
  near(read(0.1).profit, 1250 - 180 - 140 - 14)
  near(read().profit, 1250 - 180 - 140)
  assert.equal(read(0.1).adsCredit, 7, '广告券只列出来')
}
console.log('real-profit smoke ok')
