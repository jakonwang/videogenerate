import assert from 'node:assert/strict'
import { CNY, planDisplayCurrency, regionCurrency } from '../src/shared/displayCurrency'
import { buildOverview } from '../src/shared/creatorHubAnalytics'

// 全是越南店：用当地币种，不换算
{
  const plan = planDisplayCurrency(['VND', 'vnd', ''])
  assert.equal(plan.currency, 'VND')
  assert.equal(plan.converted, false)
  assert.equal(plan.factor('VND'), 1)
}

// 一个币种都不知道：不标币种
{
  const plan = planDisplayCurrency(['', ''])
  assert.equal(plan.currency, '')
  assert.equal(plan.factor('VND'), 1)
}

// 越南 + 泰国：换成人民币，优先用在线汇率，没有就用兜底
{
  const plan = planDisplayCurrency(['VND', 'THB'], (code) => (code === 'THB' ? 0.2 : undefined))
  assert.equal(plan.currency, CNY)
  assert.equal(plan.converted, true)
  assert.equal(plan.factor('THB'), 0.2)
  assert.ok(plan.factor('VND') > 0 && plan.factor('VND') < 0.001)
  assert.equal(plan.factor('RMB'), 1)
  assert.equal(Math.round(1_000_000 * plan.factor('THB')), 200_000)
}

// 人民币写法统一
assert.equal(planDisplayCurrency(['CNY', 'RMB', 'CNH']).currency, CNY)
assert.equal(regionCurrency('vn'), 'VND')

// 达人中心合计：两家不同币种的店先换算再相加
{
  const perf = (shopId: string, gmv: number) => ({ shopId, creatorId: `c-${shopId}`, creatorHandle: 'h', creatorNickname: 'n', followers: 0, metrics: { gmv, refundedGmv: 0, commission: 0, orders: 1, itemsSold: 1, videos: 0, lives: 0 } }) as any
  const overview = buildOverview({
    shopIds: ['vn', 'th'],
    perf: [perf('vn', 1_000_000), perf('th', 1_000)],
    samples: [],
    costs: [],
    orders: [],
    settings: { orderWindowDays: 30 } as any,
    money: { currency: CNY, factor: (shopId) => (shopId === 'vn' ? 0.0003 : 0.2) },
  })
  assert.equal(overview.currency, CNY)
  assert.equal(Math.round(overview.totals.gmv), 500)
  assert.equal(overview.shops.find((shop) => shop.shopId === 'vn')?.gmv, 1_000_000)
}

console.log('display-currency smoke passed')
