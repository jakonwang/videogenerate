/** 达人算账、建订单索引放后台线程：结果和就地算一样；店删了不会写回；线程里建一半也能接着补 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import type { CreatorHubOrder } from '../src/shared/creatorHub'

const dir = mkdtempSync(path.join(os.tmpdir(), 'creator-hub-worker-'))
configureAppPathRuntime({ dataDir: dir, userDataDir: dir })
process.env.VG_HUB_WORKER = '1'
const DAY = 86_400_000
const now = Date.now()

async function run() {
  const { creatorHubRepo, closeCreatorHubDb, orderIndexJobs, setOrderIndexRunner } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { offload, closeHubWorker } = await import('../src/main/modules/tiktok-creator-hub/hubWorker')
  const { creatorMoneyService } = await import('../src/main/modules/tiktok-creator-hub/moneyReport')
  const { ledgerService } = await import('../src/main/modules/tiktok-creator-hub/ledger')
  const { seedCnyRates } = await import('../src/main/modules/money/rates')
  // 不上网；越南盾 + 泰铢，合计换人民币
  seedCnyRates({ VND: 0.0003, THB: 0.2 })
  creatorHubRepo.saveShop({ id: 'vn', name: 'VN', region: 'VN', createdAt: now, updatedAt: now } as never)
  creatorHubRepo.saveShop({ id: 'th', name: 'TH', region: 'TH', createdAt: now, updatedAt: now } as never)
  const orders = Array.from({ length: 700 }, (_, i) => {
    const shopId = i % 7 === 0 ? 'th' : 'vn'
    return { id: `${shopId}:o${i}`, shopId, orderId: `57691234567890${1000 + i}`, skuId: `sku${i % 5}`, productId: `p${i % 5}`, productTitle: 'P', creatorId: `c${i % 30}`, creatorHandle: `h${i % 30}`, creatorNickname: `N${i % 30}`, contentType: 'video', quantity: 1, refundQuantity: 0, returnQuantity: 0, settlementStatus: 0, commissionBase: 0, estAdsCommission: 0, unitPrice: shopId === 'th' ? 100 : 100_000, amount: shopId === 'th' ? 100 : 100_000, estCommission: 1, createdAt: now - (2 + (i % 60)) * DAY, exactIds: true, syncedAt: now } satisfies CreatorHubOrder
  })
  creatorHubRepo.upsertOrders(orders)
  await creatorHubRepo.warmOrderIndex()
  const file = new DatabaseSync(path.join(dir, 'db', 'tiktok-creator-hub.sqlite'))
  const count = (where = '1=1') => Number((file.prepare(`SELECT COUNT(*) AS n FROM ch_order_index WHERE ${where}`).get() as { n: number }).n)
  assert.equal(count(), 700, '线程里建好了索引')

  const far = await creatorMoneyService.report({ days: 30 })
  const farRows = (await ledgerService.list(undefined, 30)).rows
  const packed = JSON.parse(new TextDecoder().decode(await ledgerService.listPacked(undefined, 30)))
  assert.equal(packed.rows.length, farRows.length)
  assert.equal(far.currency, 'CNY')
  const sold = (shopId: string) => orders.filter((order) => { const span = far.shops.find((shop) => shop.shopId === shopId)!; return order.shopId === shopId && order.createdAt < span.end && order.createdAt >= span.start }).reduce((sum, order) => sum + order.amount, 0)
  assert.ok(Math.abs(far.money.gmv - sold('vn') * 0.0003 - sold('th') * 0.2) < 1, `混币种换人民币 ${far.money.gmv}`)

  // 又来新单、删掉一个店：线程跟着变
  creatorHubRepo.upsertOrders([{ ...orders[1]!, id: 'vn:new', orderId: '576912345678909999' }])
  creatorHubRepo.removeShop('th')
  await creatorHubRepo.warmOrderIndex()
  assert.equal(count("shop_id = 'th'"), 0)
  assert.equal(count(), 601)
  // 建到一半停了：只补缺的
  file.exec('DELETE FROM ch_order_index WHERE rowid % 2 = 0')
  creatorHubRepo.upsertOrders([{ ...orders[1]!, id: 'vn:new2', orderId: '576912345678909998' }])
  await creatorHubRepo.warmOrderIndex()
  assert.equal(count(), 602)

  // 业务错误照样报；和就地算逐项一样
  await assert.rejects(offload('nothing', [], () => 1), /UNKNOWN/)
  const viaWorker = await creatorMoneyService.report({ days: 30 })
  await closeHubWorker()
  setOrderIndexRunner(orderIndexJobs)
  assert.deepEqual({ ...await creatorMoneyService.report({ days: 30 }), updatedAt: 0 }, { ...viaWorker, updatedAt: 0 })
  file.close()
  closeCreatorHubDb()
}
run().then(() => { console.log('creator-hub-worker smoke ok'); try { rmSync(dir, { recursive: true, force: true }) } catch { /* 占用就留给系统清 */ } process.exit(0) }).catch((error) => { console.error(error); process.exit(1) })
