/** 一件货的进价：三处填的里面最后改的算数；多件装、头程、没填的处理。 */
import assert from 'node:assert/strict'
import { buildUnitCosts, type UnitCostInput } from '../src/main/modules/money/unitCosts'

const line = { shopKey: 'shop', productId: 'p1', skuId: 'k1', sellerSku: 'A-1', skuName: '' }
const input = (patch: Partial<UnitCostInput>): UnitCostInput => ({
  productCosts: [], storeCosts: [], creatorCosts: [], skuCosts: [], storeOfShop: new Map([['shop', 'store']]),
  specs: new Map([['shop:k1', { shopKey: 'shop', productId: 'p1', skuName: '', sellerSku: 'A-1', name: '耳环' }]]),
  identity: { specs: new Map([['p1', [{ skuId: 'k1', name: '', sellerSku: 'A-1' }]]]), codeOf: (item) => item.sellerSku || '' },
  ...patch,
})
const ads = (purchaseCost: string, updatedAt: number, extra = {}) => ({ id: 'a', productId: 'p1', storeId: 'store', purchaseCost, firstMileCost: '', updatedAt, ...extra }) as never
const creator = (unitCost: number, updatedAt: number) => ({ id: 'shop:p1:*', shopId: 'shop', productId: 'p1', unitCost, shippingCost: 0, updatedAt }) as never
const sku = (cost: number, updatedAt: number, costUpdatedAt?: number) => ({ code: 'A-1', cost, updatedAt, costUpdatedAt }) as never
const cost = (patch: Partial<UnitCostInput>, over = {}) => buildUnitCosts(input(patch), 'v').costOf({ ...line, ...over })

assert.equal(cost({}), null, '哪里都没填：不知道，不是 0')
assert.equal(cost({ productCosts: [ads('0', 9)], creatorCosts: [creator(0, 9)], skuCosts: [sku(0, 9)] }), null, '填 0 当没填')
assert.deepEqual(cost({ skuCosts: [sku(7, 1)] }), { cost: 7, source: 'sku' })
assert.deepEqual(cost({ productCosts: [ads('5', 1)], creatorCosts: [creator(6, 3)], skuCosts: [sku(7, 2)] }), { cost: 6, source: 'creator' }, '最后改的算数')
assert.deepEqual(cost({ productCosts: [ads('5', 4)], creatorCosts: [creator(6, 3)], skuCosts: [sku(7, 9, 2)] }), { cost: 5, source: 'ads' }, '只改补货天数不算改进价')
assert.deepEqual(cost({ skuCosts: [sku(7, 1)] }, { skuName: '3 đôi' }), { cost: 21, source: 'sku' }, '一套 3 对算 3 份')
assert.deepEqual(cost({ skuCosts: [sku(7, 1)], storeCosts: [{ storeId: 'store', firstMileCost: '2' } as never] }), { cost: 9, source: 'sku' }, '头程加进去')
assert.equal(buildUnitCosts(input({ productCosts: [ads('5', 4)], skuCosts: [sku(7, 1)] }), 'v').conflicts().length, 1, '两处填得不一样要能列出来')
console.log('unit-costs smoke ok')
