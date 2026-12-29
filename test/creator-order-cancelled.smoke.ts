/** 联盟订单：取消单不算成交、佣金、订单数；一单几样只算一单；列表翻页对得上；旧索引（没有「取消」列）自动补 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { orderSummary } from '../src/shared/creatorHubAnalytics'
import type { CreatorHubOrder } from '../src/shared/creatorHub'

const dir = mkdtempSync(path.join(os.tmpdir(), 'creator-order-cancelled-'))
configureAppPathRuntime({ dataDir: dir, userDataDir: dir })
const now = Date.now()
const row = (orderId: string, skuId: string, extra: Partial<CreatorHubOrder> = {}): CreatorHubOrder => ({
  id: `shop:${orderId}:${skuId}`, shopId: 'shop', orderId, skuId, productId: `P${skuId}`, creatorId: 'C1', creatorHandle: 'alice', creatorNickname: 'Alice', contentType: 'video', createdAt: now - 1000,
  unitPrice: 100, quantity: 1, amount: 100, refundQuantity: 0, returnQuantity: 0, settlementStatus: 300, commissionBase: 100, estCommission: 10, estAdsCommission: 2, exactIds: true, syncedAt: now, ...extra,
})
const dead = { settlementStatus: 303, actualCommissionBase: 0 }
const orders = [
  row('A', '1'), row('A', '2', { settledAt: now }), // 一单两样
  row('B', '1', dead), row('B', '2', dead), // 整单取消
  row('C', '1', dead), row('C', '2'), // 只取消一样：这单还在
  row('D', '1', { settlementStatus: 303, actualCommissionBase: 50, refundQuantity: 1, quantity: 2, amount: 200, actualCommission: 5, settledAt: now }), // 部分退款：按原价算
  row('E', '1', { ...dead, refundQuantity: 1, creatorId: 'C2', creatorHandle: 'bob', creatorNickname: 'Bob' }), // 整单退掉
]
const want = { orders: 3, cancelled: 2, amount: 500, estCommission: 40, actualCommission: 5, adsCommission: 8, refunded: 1, settled: 2 }

async function main() {
  const { creatorHubRepo: repo, closeCreatorHubDb } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { creatorHubService } = await import('../src/main/modules/tiktok-creator-hub/service')
  const file = path.join(dir, 'db', 'tiktok-creator-hub.sqlite')
  const check = async (label: string) => {
    assert.deepEqual(await repo.orderTotals({}), [{ shopId: 'shop', ...want }], label)
    assert.equal(await repo.orderRows({}), 8, label)
  }
  assert.deepEqual(orderSummary(orders), want, '纯函数和数据库同一套口径')
  repo.upsertOrders(orders)
  await check('新建的索引')

  const creators = await repo.orderCreators({})
  assert.deepEqual(creators, [{ key: 'shop:C1', shopId: 'shop', handle: 'alice', nickname: 'Alice', orders: 3, amount: 500, commission: 35, refunded: 1, video: 3, live: 0 }], '只有取消单的达人不列')
  const one = await repo.creatorOrderTotals('shop', ['C1'], '')
  assert.deepEqual([one.count, one.amount, one.commission, one.refunded], [3, 500, 35, 1])
  assert.equal((await repo.creatorOrderTotals('shop', ['C2'], '')).count, 0)
  assert.deepEqual((await repo.soldPairs('shop', 0, ['C1', 'C2'])).map((item) => `${item.creatorId}${item.productId}`).sort(), ['C1P1', 'C1P2'])

  // 按状态筛：取消的只在「已取消」里
  assert.equal(await repo.orderRows({ state: 'cancelled' }), 4)
  assert.deepEqual((await repo.orderPage({ state: 'refunded' }, 10, 0)).map((item) => item.orderId), ['D'])
  assert.deepEqual((await repo.orderPage({ state: 'unsettled' }, 10, 0)).map((item) => item.id).sort(), ['shop:A:1', 'shop:C:2'])

  // 翻页：总数 = 列表行数，翻到最后一行不多不少，取消单也在
  const seen: string[] = []
  for (let page = 1; page <= 3; page += 1) {
    const out = await creatorHubService.ordersPage({ view: 'orders', page, pageSize: 3 })
    assert.equal(out.total, 8)
    seen.push(...out.orders.map((item) => item.id))
  }
  assert.deepEqual([...seen].sort(), orders.map((item) => item.id).sort())
  const onlyDead = await creatorHubService.ordersPage({ view: 'orders', state: 'cancelled', page: 1, pageSize: 20 })
  assert.deepEqual([onlyDead.empty, onlyDead.total, onlyDead.orders.length, onlyDead.totals[0]!.orders, onlyDead.totals[0]!.cancelled, onlyDead.totals[0]!.amount], [false, 4, 4, 0, 3, 0])
  assert.equal((await creatorHubService.ordersPage({ view: 'creators', page: 1, pageSize: 20 })).total, 1)

  // 从旧版升级：没有这一列也能补上
  const raw = new DatabaseSync(file)
  const hasDead = () => (raw.prepare('PRAGMA table_info(ch_order_index)').all() as Array<{ name: string }>).some((item) => item.name === 'dead')
  closeCreatorHubDb()
  raw.exec('ALTER TABLE ch_order_index DROP COLUMN dead')
  assert.equal(hasDead(), false)
  repo.upsertOrders([row('A', '1')])
  await check('旧索引补列')
  assert.equal(hasDead(), true)

  // 旧版软件又打开过这个库：它照旧写（不认识这一列，留空），新版再打开补上
  raw.exec(`INSERT OR REPLACE INTO ch_order_index (id, shop_id, created_at, synced_at, order_id, sku_id, product_id, creator_id, handle, handle_key, nickname, content, state, settled, amount, est, actual, ads, loose, search)
    SELECT id, shop_id, created_at, synced_at, order_id, sku_id, product_id, creator_id, handle, handle_key, nickname, content, state, settled, amount, est, actual, ads, loose, search FROM ch_order_index`)
  assert.equal(Number((raw.prepare('SELECT COUNT(*) AS n FROM ch_order_index WHERE dead IS NULL').get() as { n: number }).n), 8)
  repo.upsertOrders([row('A', '1')])
  await check('旧版写过的行再补上')
  assert.equal(Number((raw.prepare('SELECT COUNT(*) AS n FROM ch_order_index WHERE dead IS NULL').get() as { n: number }).n), 0)

  // 后来才取消：再同步后跟着扣掉
  repo.upsertOrders([row('A', '1', { ...dead, syncedAt: now + 1 }), row('A', '2', { ...dead, syncedAt: now + 1 })])
  const [after] = await repo.orderTotals({})
  assert.deepEqual([after!.orders, after!.cancelled, after!.amount], [2, 3, 300])
  raw.close()
  closeCreatorHubDb()
}
main().then(() => { console.log('creator order cancelled smoke passed'); try { rmSync(dir, { recursive: true, force: true }) } catch { /* 占用就留给系统清 */ } process.exit(0) }).catch((error) => { console.error(error); process.exit(1) })
