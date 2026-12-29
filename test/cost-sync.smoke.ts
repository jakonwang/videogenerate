/** 进价只有一份：改了哪处，同款号的另外几处跟着变；按规格填的、币种不同的、多款号的不动 */
import assert from 'node:assert/strict'
import { planCostSync, type CostSyncInput } from '../src/main/modules/money/costSync'

const spec = (shopKey: string, productId: string, code: string) => ({ shopKey, productId, code })
const ads = (productId: string, purchaseCost: string, updatedAt: number, more = {}) => ({ id: `ad-${productId}`, storeId: 'st', productId, purchaseCost, currency: 'VND', updatedAt, ...more }) as never
const creator = (shopId: string, productId: string, unitCost: number, updatedAt: number, more = {}) => ({ id: `${shopId}:${productId}:*`, shopId, productId, unitCost, shippingCost: 5, updatedAt, ...more }) as never
const sku = (code: string, cost: number | undefined, at: number, more = {}) => ({ code, cost, updatedAt: at, costUpdatedAt: at, ...more }) as never
const base: CostSyncInput = {
  specs: [spec('a', 'p1', 'A-1'), spec('b', 'p2', 'A-1'), spec('a', 'p3', ''), spec('a', 'p4', 'X-1'), spec('a', 'p4', 'X-2'), spec('t', 'p5', 'A-9'), spec('a', 'p6', 'A-9')],
  currencyOf: new Map([['a', 'VND'], ['b', 'VND'], ['t', 'THB']]), creator: [], ads: [], sku: [],
}
const plan = (input: Partial<CostSyncInput>, only?: Parameters<typeof planCostSync>[1]) => planCostSync({ ...base, ...input }, only).map((write) => [write.place, write.place === 'sku' ? write.row.code : write.row.productId, write.before, write.place === 'creator' ? write.row.unitCost : write.place === 'ads' ? write.row.purchaseCost : write.row.cost])

// 达人中心最后改：同款号的投放、另一家店、款号都跟着变，运费和备货天数留着
const three = { ads: [ads('p1', '100', 1)], creator: [creator('a', 'p1', 120, 9), creator('b', 'p2', 90, 2)], sku: [sku('A-1', 100, 3, { leadDays: 7 })] }
assert.deepEqual(plan(three), [['ads', 'p1', 100, '120'], ['creator', 'p2', 90, 120], ['sku', 'A-1', 100, 120]])
const writes = planCostSync({ ...base, ...three })
assert.equal((writes[1]!.row as { shippingCost: number }).shippingCost, 5)
assert.equal((writes[2]!.row as { leadDays: number }).leadDays, 7)
assert.ok(writes.every((write) => (write.place === 'sku' ? write.row.costUpdatedAt : write.row.updatedAt) === 9), '时间写成最后改的那次')
// 款号没填过：补上；投放、达人没填过的不凭空建
assert.deepEqual(plan({ ads: [ads('p1', '100', 1)] }), [['sku', 'A-1', 0, 100]])
assert.deepEqual(plan({ sku: [sku('A-1', 100, 1)] }), [])
// 已经一样：什么也不写（不会来回写）
assert.deepEqual(plan({ ads: [ads('p1', '120', 1)], creator: [creator('b', 'p2', 120, 9)], sku: [sku('A-1', 120, 3)] }), [])
// 没款号：只在同一个商品里对
assert.deepEqual(plan({ ads: [ads('p3', '50', 1)], creator: [creator('a', 'p3', 60, 2)] }), [['ads', 'p3', 50, '60']])
// 一个商品好几个款号：不写到款号上
assert.deepEqual(plan({ creator: [creator('a', 'p4', 60, 2)] }), [])
// 按规格填的、给某个计划填的不动
assert.deepEqual(plan({ ads: [ads('p1', '100', 1, { variants: [{ id: 'v', name: '1 chiếc', purchaseCost: '40' }, { id: 'w', name: '1 đôi', purchaseCost: '160' }] }), ads('p1', '10', 99, { campaignId: 'c' })], sku: [sku('A-1', 120, 3)] }), [])
assert.deepEqual(plan({ creator: [creator('a', 'p1', 60, 5, { skuId: 'k' })], sku: [sku('A-1', 120, 3)] }), [])
// 同款号两家店币种不同：不动
assert.deepEqual(plan({ creator: [creator('t', 'p5', 9, 9), creator('a', 'p6', 7000, 1)], sku: [sku('A-9', 7000, 1)] }), [])
// 「1 对 / 2 对」只是单价乘件数：跟着变，也能反过来带着别处变
const pairs = { variants: [{ id: 'v', name: '1 đôi', purchaseCost: '100' }, { id: 'w', name: '2 đôi', purchaseCost: '200' }] }
const packed = planCostSync({ ...base, ads: [ads('p1', '100', 1, pairs)], sku: [sku('A-1', 120, 3)] })
assert.deepEqual((packed[0]!.row as { variants: Array<{ purchaseCost: string }> }).variants.map((item) => item.purchaseCost), ['120', '240'])
assert.deepEqual(plan({ ads: [ads('p1', '90', 9, pairs)], sku: [sku('A-1', 120, 3)] }), [['sku', 'A-1', 120, 100]])
// 只对改过的那一组
assert.deepEqual(plan({ ...three, creator: [...three.creator, creator('a', 'p3', 60, 2)], ads: [...three.ads, ads('p3', '50', 1)] }, { productIds: new Set(['p3']) }), [['ads', 'p3', 50, '60']])
assert.equal(plan(three, { codes: new Set(['A-1']) }).length, 3)
console.log('cost sync smoke ok')
