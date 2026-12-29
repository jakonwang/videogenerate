/** 选商品时的几个数：库存、近 28 天销量、几位达人卖过、寄 1 份多少钱、卖几单回本。运行：npx tsx test/product-facts.smoke.ts */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import type { CreatorHubOrder } from '../src/shared/creatorHub'
import type { MoneyLine } from '../src/shared/creatorMoney'
import { breakEvenOrders, breakEvenState, perOrderNet } from '../src/shared/productFacts'

const DAY = 86_400_000
const now = Date.now()

const line = (extra: Partial<MoneyLine> = {}): MoneyLine => ({ shopId: 's', creatorId: 'c', handle: 'c', nickname: 'c', productId: 'p', skuId: 'k', title: '', at: now - DAY, units: 1, gmv: 100, lost: 0, commission: 10, adsCommission: 5, fee: 15, feeFrom: 'real', cost: 30, ...extra })
assert.equal(perOrderNet([line(), line(), line()], 0), 40)
assert.equal(perOrderNet([line(), line()], 0), undefined, '真实单太少不给数')
assert.equal(perOrderNet([line(), line(), line({ cost: null })], 0), undefined, '没填进价的单不算')
assert.equal(perOrderNet([line(), line(), line({ feeFrom: 'none' })], 0), undefined, '扣费估不出来的不算')
assert.equal(perOrderNet([line(), line(), line({ at: 5 })], 10), undefined, '太早的不算')
assert.equal(perOrderNet([line(), line(), line(), line({ gmv: 0, commission: 0, adsCommission: 0, units: 0, cost: 0, fee: 30, lost: 100 })], 0), 30, '退货单倒贴的摊进来')
assert.equal(breakEvenOrders(80, 40), 2)
assert.equal(breakEvenOrders(81, 40), 3)
assert.equal(breakEvenOrders(undefined, 40), undefined)
assert.equal(breakEvenOrders(80, -1), undefined)
assert.deepEqual([breakEvenState({}), breakEvenState({ perOrder: 5 }), breakEvenState({ sampleCost: 9 }), breakEvenState({ sampleCost: 9, perOrder: -1 }), breakEvenState({ sampleCost: 9, perOrder: 5, breakEvenOrders: 2 })], ['noCost', 'noCost', 'few', 'losing', 'orders'])

const dir = mkdtempSync(path.join(os.tmpdir(), 'product-facts-'))
configureAppPathRuntime({ dataDir: dir, userDataDir: dir })
async function run() {
  const { creatorHubRepo, closeCreatorHubDb } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { sellerInventoryDatabase } = await import('../src/main/modules/seller-inventory/repo')
  const { productFacts } = await import('../src/main/modules/creator-outreach/productFacts')
  creatorHubRepo.saveShop({ id: 'vn', name: 'VN', region: 'VN', createdAt: now, updatedAt: now } as never)
  const order = (i: number, productId: string, extra: Partial<CreatorHubOrder> = {}): CreatorHubOrder => ({ id: `vn:o${productId}${i}`, shopId: 'vn', orderId: `5769123456789${productId === 'p1' ? 1 : 2}${1000 + i}`, skuId: `k-${productId}`, productId, productTitle: 'P', creatorId: `c${i % 4}`, creatorHandle: `h${i % 4}`, creatorNickname: `N${i % 4}`, contentType: 'video', quantity: 1, refundQuantity: 0, returnQuantity: 0, settlementStatus: 0, commissionBase: 0, estAdsCommission: 0, unitPrice: 100_000, amount: 100_000, estCommission: 10_000, createdAt: now - (2 + (i % 20)) * DAY, exactIds: true, syncedAt: now, ...extra } as CreatorHubOrder)
  const orders = [...Array.from({ length: 24 }, (_, i) => order(i, 'p1')), ...Array.from({ length: 5 }, (_, i) => order(i, 'p2')), order(40, 'p1', { creatorId: 'gone', creatorHandle: 'gone', settlementStatus: 303 })]
  creatorHubRepo.upsertOrders(orders)
  creatorHubRepo.saveCost({ id: 'vn:p1:*', shopId: 'vn', productId: 'p1', unitCost: 20_000, shippingCost: 15_000, updatedAt: now } as never)
  creatorHubRepo.saveCost({ id: 'vn:p3:*', shopId: 'vn', productId: 'p3', unitCost: 20_000, shippingCost: 0, shippingUnknown: true, updatedAt: now } as never)
  const db = sellerInventoryDatabase()
  const columns = (db.prepare('PRAGMA table_info(si_settlements)').all() as Array<{ name: string; notnull: number; type: string }>)
  for (const item of orders.slice(0, 24)) {
    const value: Record<string, unknown> = { id: item.orderId, shop_key: 'vn', status: 'settled', placed_date: '2026-12-05', settled_at: now, payload: JSON.stringify({ orderId: item.orderId, placedAt: item.createdAt, tradeType: 1, revenue: 100_000, settlement: 75_000 }) }
    db.prepare(`INSERT INTO si_settlements (${columns.map((c) => c.name).join(',')}) VALUES (${columns.map(() => '?').join(',')})`).run(...columns.map((c) => (value[c.name] ?? (c.type === 'INTEGER' ? 0 : '')) as never))
  }
  const { storeProductsRepo } = await import('../src/main/modules/store-products/repo')
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 'vn', now, products: [{ productId: 'p1', title: 'P1', status: 'live', stock: 77, currency: 'VND', skus: [], images: [] } as never] })
  const facts = await productFacts({ shopId: 'vn', productIds: ['p1', 'p2', 'p3', 'p1'] })
  // 每单：100000 − 进价 20000 − 扣费 15000 − 佣金 10000 = 55000；寄样 35000 → 1 单
  assert.equal(facts.p1!.sampleCost, 35_000)
  assert.equal(Math.round(facts.p1!.perOrder!), 55_000)
  assert.equal(facts.p1!.breakEvenOrders, 1)
  assert.equal(facts.p1!.creators30, 4, '取消的单不算')
  assert.equal(facts.p1!.stock, 77)
  assert.equal(facts.p1!.sold28, null, '没有销量数据不写 0')
  assert.equal(breakEvenState(facts.p2!), 'noCost')
  assert.equal(facts.p2!.creators30, 4)
  assert.deepEqual([breakEvenState(facts.p3!), facts.p3!.shippingUnknown, facts.p3!.sampleCost], ['few', true, 20_000])
  assert.deepEqual(await productFacts({ shopId: 'vn', productIds: [] }), {})
  // 看不到成本的员工
  const { TEAM_SCOPE_METHODS } = await import('../src/main/modules/cloud-sync/teamScopeMethods') as unknown as { TEAM_SCOPE_METHODS: Record<string, Record<string, { profit: (value: unknown) => unknown }>> }
  const spec = TEAM_SCOPE_METHODS.tiktokCreatorHub!.outreachProductFacts!
  assert.deepEqual(Object.keys((spec.profit(facts) as typeof facts).p1!).sort(), ['creators30', 'currency', 'sold28', 'stock', 'title'])
  closeCreatorHubDb()
}
run().then(() => { console.log('product-facts smoke ok'); try { rmSync(dir, { recursive: true, force: true }) } catch { /* 占用就留给系统清 */ } process.exit(0) }).catch((error) => { console.error(error); process.exit(1) })
