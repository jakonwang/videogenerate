/** 达人订单编号：按文本读不丢位；旧的取整编号读出来能还原；重复同步不多出一份 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { idRestorer, looksRounded, looseId, parseBigIdJson } from '../src/shared/bigId'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import type { CreatorHubOrder } from '../src/shared/creatorHub'
import { parseOrderPage } from '../src/main/modules/tiktok-creator-hub/analyticsParser'

const dir = mkdtempSync(path.join(os.tmpdir(), 'creator-order-ids-'))
configureAppPathRuntime({ dataDir: dir })

const ORDER = '576912345678901237'
const SKU = '1729384756102938471'
const PRODUCT = '1729384756102930123'
const CREATOR = '7493989012345678911'
const AT = 1_794_707_736_374

// 1. 读取：大整数原样，其他照旧
const raw = `{"a":${ORDER},"b":[${SKU},-5,1.25,3e2,9007199254740991],"c":"x \\" ${SKU}, \\\\","t":${AT},"n":null}`
assert.deepEqual(parseBigIdJson(raw), { a: ORDER, b: [SKU, -5, 1.25, 300, 9007199254740991], c: `x " ${SKU}, \\`, t: AT, n: null })
assert.deepEqual(parseBigIdJson('{"a":1}'), { a: 1 })
assert.throws(() => parseBigIdJson(`{"a":${SKU}`))
assert.notEqual(String(JSON.parse(`{"a":${SKU}}`).a), SKU, '以前就是在这里丢的')

const page = (text: string, parse: (value: string) => any) => parseOrderPage(parse(text), 'shop', AT)
const body = `{"code":0,"data":{"sku_order_list":[{"sku_order_base_info_for_affiliate_seller":{"creator_info":{"creator_oec_id":${CREATOR},"creator_username":"alice"},"product_info":{"product_id":${PRODUCT},"product_name":"P"},"sku_order_info":{"main_order_id":${ORDER},"sku_id":${SKU},"create_time":${AT},"sale_price":{"amount":"29200","currency":"VND"},"sale_quantity":2,"promotion_position_info":{"promotion_id":"7580000000000000123","promotion_type":2}}}}]}}`
const fresh = page(body, parseBigIdJson).rows[0]!
assert.deepEqual([fresh.orderId, fresh.skuId, fresh.productId, fresh.creatorId, fresh.amount, fresh.createdAt], [ORDER, SKU, PRODUCT, CREATOR, 58400, AT])
const { exactIds: _exact, ...old } = page(body, JSON.parse).rows[0]!
assert.equal(old.orderId, looseId(ORDER))
assert.ok(looksRounded(old.orderId) && !looksRounded(ORDER) && !looksRounded('O1') && !looksRounded(undefined))

// 2. 还原：唯一才认
const near = String(BigInt(SKU) + 1n)
assert.equal(looseId(near), looseId(SKU))
assert.equal(idRestorer([SKU, SKU])(looseId(SKU)), SKU)
assert.equal(idRestorer([SKU, near])(looseId(SKU)), looseId(SKU), '对出两个就不认')
assert.equal(idRestorer([near])(SKU), SKU, '真编号不会被改成别的')
assert.equal(idRestorer([])('S1'), 'S1')

// 3. 存取
async function store() {
  const { creatorHubRepo, closeCreatorHubDb } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { sellerInventoryDatabase, sellerInventoryRepo } = await import('../src/main/modules/seller-inventory/repo')
  creatorHubRepo.saveCost({ id: `shop:${PRODUCT}`, shopId: 'shop', productId: PRODUCT, unitCost: 1, shippingCost: 0, updatedAt: AT } as never)
  creatorHubRepo.replaceCreatorPerf('shop', [{ id: `shop:${CREATOR}`, shopId: 'shop', creatorId: CREATOR, syncedAt: AT } as never])
  sellerInventoryDatabase().prepare('INSERT INTO si_platform_skus (id, shop_key, sku_id, updated_at, payload) VALUES (?, ?, ?, ?, ?)').run('k', 'shop', SKU, AT, JSON.stringify({ productId: PRODUCT }))

  const legacy = old as CreatorHubOrder
  creatorHubRepo.upsertOrders([legacy])
  const [read] = creatorHubRepo.listOrders('shop')
  assert.deepEqual([read!.productId, read!.skuId, read!.creatorId], [PRODUCT, SKU, CREATOR], '旧单读出来是真编号')
  assert.equal(read!.orderId, looseId(ORDER), '店铺订单里没有这单就保持原样，不猜')
  assert.equal(read!.id, legacy.id, '旧行没动')

  // 同步两遍：只有一份，换成真编号
  creatorHubRepo.upsertOrders([fresh])
  creatorHubRepo.upsertOrders([fresh])
  assert.deepEqual(creatorHubRepo.listOrders('shop').map((row) => row.id), [`shop:${ORDER}:${SKU}`])

  // 取整后撞在一起、下单时间不同的是另一单：旧行留着
  const other = String(BigInt(ORDER) + 1n)
  assert.equal(looseId(other), looseId(ORDER))
  creatorHubRepo.upsertOrders([{ ...legacy, createdAt: AT - 5000 }])
  creatorHubRepo.upsertOrders([{ ...fresh, orderId: other, id: `shop:${other}:${SKU}` }])
  assert.equal(creatorHubRepo.listOrders('shop').length, 3)
  // 第一次出单：旧编号和真编号算同一个人，取最早的；分段读和一次读一样
  assert.deepEqual([...await creatorHubRepo.firstOrderAt('shop')], [[CREATOR, AT - 5000]])
  assert.deepEqual(await creatorHubRepo.readOrders('shop'), creatorHubRepo.listOrders('shop'))
  assert.equal((await creatorHubRepo.readOrders('shop', AT)).length, 2)

  // 订单索引：旧单按真编号能搜到、合计对、名字用最近一单；重复同步和删店都跟着变
  const page = await creatorHubRepo.orderPage({ shopId: 'shop' }, 10, 0)
  const byId = (rows: CreatorHubOrder[]) => [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))
  assert.deepEqual(byId(page), byId(creatorHubRepo.listOrders('shop')))
  assert.equal((await creatorHubRepo.orderPage({ q: SKU }, 10, 0)).length, 0, 'SKU 不在搜索范围')
  assert.equal((await creatorHubRepo.orderPage({ q: PRODUCT }, 10, 0)).length, 3, '取整过的旧单按真商品编号也搜得到')
  creatorHubRepo.upsertOrders([
    { ...fresh, id: 'shop:A:1', orderId: 'A', exactIds: true, creatorHandle: 'Đá.Quý', creatorNickname: 'Mới', productTitle: 'BÔNG TAI Đẹp_100%', createdAt: AT + 10, amount: 100, estCommission: 10, actualCommission: 7, estAdsCommission: 2, settledAt: AT + 20, contentType: 'live' },
    { ...fresh, id: 'shop:B:1', orderId: 'B', exactIds: true, creatorHandle: 'old', creatorNickname: 'Cũ', createdAt: AT + 5, amount: 50, estCommission: 5, estAdsCommission: 0, refundQuantity: 1, settledAt: AT + 20 },
  ] as CreatorHubOrder[])
  assert.deepEqual((await creatorHubRepo.orderPage({ q: 'bông tai đẹp' }, 10, 0)).map((row) => row.orderId), ['A'], '越南语不分大小写')
  assert.deepEqual((await creatorHubRepo.orderPage({ q: '_100%' }, 10, 0)).map((row) => row.orderId), ['A'], '百分号、下划线按原字符找')
  assert.deepEqual((await creatorHubRepo.orderPage({ state: 'settled' }, 10, 0)).map((row) => row.orderId), ['A'], '退过款的不算已结算')
  assert.deepEqual((await creatorHubRepo.orderTotals({ since: AT + 1 })), [{ shopId: 'shop', orders: 2, cancelled: 0, amount: 150, estCommission: 15, actualCommission: 7, adsCommission: 2, refunded: 1, settled: 2 }])
  assert.deepEqual(await creatorHubRepo.orderCreators({ since: AT + 1 }), [{ key: `shop:${CREATOR}`, shopId: 'shop', handle: 'Đá.Quý', nickname: 'Mới', orders: 2, amount: 150, commission: 12, refunded: 1, video: 1, live: 1 }])
  assert.equal((await creatorHubRepo.creatorOrderTotals('shop', [CREATOR], '')).count, 5)
  assert.equal((await creatorHubRepo.creatorOrderTotals('shop', [], 'đá.quý')).count, 1)
  creatorHubRepo.upsertOrders([{ ...fresh, id: 'shop:B:1', orderId: 'B', createdAt: AT + 5, amount: 80, syncedAt: AT + 99 } as CreatorHubOrder])
  assert.equal((await creatorHubRepo.orderTotals({ since: AT + 1 }))[0]!.amount, 180, '再同步后金额跟着变')
  assert.equal(await creatorHubRepo.hasOrders('other', 0), false)
  creatorHubRepo.removeShop('shop')
  assert.deepEqual(await creatorHubRepo.orderTotals({}), [])

  // 达人 / 视频：中间某页少给一行不能当读完
  const { compassLastPage } = await import('../src/main/modules/tiktok-creator-hub/discoverRun')
  const last = (page: number, got: number, freshRows: number, total?: number) => compassLastPage({ page, pageSize: 50, got, fresh: freshRows, total })
  assert.equal(last(5, 49, 49, 1500), false, '第 5 页只有 49 行、总数 1500：接着读')
  assert.equal(last(30, 50, 50, 1499), false)
  assert.equal(last(30, 49, 49, 1499), true)
  assert.equal(last(2, 30, 30), false, '平台没给总数：读到空页为止')
  assert.equal(last(3, 0, 0), true)
  assert.equal(last(9, 50, 0, 9999), true, '翻页不动了就停，不会一直转')
  closeCreatorHubDb()
  sellerInventoryRepo.close()
}

store().then(() => {
  try { rmSync(dir, { recursive: true, force: true }) } catch { /* Windows 上库文件还开着 */ }
  console.log('creator-order-ids smoke passed')
}).catch((error) => { console.error(error); process.exit(1) })
