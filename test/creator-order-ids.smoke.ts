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
  closeCreatorHubDb()
  sellerInventoryRepo.close()
}

store().then(() => {
  try { rmSync(dir, { recursive: true, force: true }) } catch { /* Windows 上库文件还开着 */ }
  console.log('creator-order-ids smoke passed')
}).catch((error) => { console.error(error); process.exit(1) })
