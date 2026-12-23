/** 取消和退货分析、没发货提醒：口径、小样本不下结论、规格/渠道/跨店的建议、店长里的提醒。不联网，不碰正式数据。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { afterSalesLinks, rankFixes, readTopFixes, setTopFixesReaderForTest, type TopFixSource } from '../src/main/modules/ai-manager/topFixes'
import type { AiManagerAlert } from '../src/shared/aiManager'
import { mergeAlerts, settleAlerts, waitingAlerts } from '../src/main/modules/ai-manager/watch'
import { dailyDigest } from '../src/main/modules/ai-manager/review'
import { afterSalesLines, analyzeAfterSales, luck, staleWaitingShops, waitingOrders, type AfterSalesLine, type AfterSalesOrderRow } from '../src/shared/afterSales'
import { shiftDate, zonedDate } from '../src/shared/sellerInventory'

const TODAY = '2026-12-23'
const NOW = Date.parse('2026-12-23T03:00:00Z')
const today = new Map([['s1', TODAY], ['s2', TODAY]])
let serial = 0
/** total 单，前 bad 单出问题；日期摊在 15～34 天前（两个口径都算得到） */
const lines = (group: string, total: number, bad: number, extra: Partial<AfterSalesLine> = {}): AfterSalesLine[] => Array.from({ length: total }, (_, index) => ({
  shopKey: 's1', orderId: `n${serial}`, group, name: group, spec: '', channel: 'video', date: shiftDate(TODAY, -(15 + (serial += 1) % 20)), amount: 100, delivered: true, outcome: index < bad ? 'returned' : 'kept', ...extra,
}))
const shopOf = (rows: AfterSalesLine[], key = 's1') => analyzeAfterSales(rows, today).find((shop) => shop.shopKey === key)!

async function main() {
  /* 每一单的结果 */
  {
    const order = (orderId: string, status: number, extra: Partial<AfterSalesOrderRow> = {}): AfterSalesOrderRow => ({ shopKey: 's1', orderId, skuId: '1730000000000012345', date: TODAY, status, amount: 10, spec: 'Bạc', productName: 'Bông tai', ...extra })
    const pay = (orderId: string, revenue: number, tradeType = 1) => ({ orderId, revenue, tradeType })
    const rows = afterSalesLines({
      orders: [order('584000000000012345', 122, { group: 'A-1' }), order('2', 140), order('3', 100), order('4', 121), order('5', 122), order('6', 122)],
      settlements: [pay('584000000000012345', 100), pay('2', 0), pay('5', 100), pay('5', -100), pay('6', 0, 2)],
      // 达人订单的编号被四舍五入过
      affiliate: [{ orderId: String(Number('584000000000012345')), skuId: String(Number('1730000000000012345')), contentType: 'live' }],
    })
    assert.deepEqual(rows.map((row) => row.outcome), ['kept', 'cancelled', 'open', 'returned', 'open'], '没付款的不算；先收后退合起来是 0 算退；平台调整不算货款')
    assert.deepEqual([rows[0]!.channel, rows[1]!.channel, rows[0]!.group, rows[1]!.group], ['live', 'own', 'A-1', 'product:Bông tai'])
  }

  /* 小样本不下结论；正常波动不报；明显高的才报 */
  {
    const base = lines('A-9', 600, 24)
    assert.deepEqual(shopOf([...base, ...lines('A-1', 20, 8)]).issues, [], '不到 30 单')
    assert.deepEqual(shopOf([...base, ...lines('A-1', 60, 4)]).issues, [], '只有 4 单退')
    assert.deepEqual(shopOf([...base, ...lines('A-1', 40, 5)]).issues, [], '12% 但单少，可能是碰巧')
    const [issue, ...others] = shopOf([...base, ...lines('A-1', 200, 40)]).issues
    assert.equal(others.length, 0)
    assert.deepEqual([issue!.group, issue!.metric, issue!.value.count, issue!.value.total, issue!.average, issue!.advice], ['A-1', 'return', 40, 200, 0.04, 'quality'])
    assert.equal(Math.round(issue!.amount), 3200, '只算比平均多出来的那 32 单')
    assert.deepEqual(shopOf(lines('A-1', 200, 40)).issues, [], '店里只有这一个款，没有平均可比')
    assert.ok(Math.abs(luck({ count: 5, total: 40 }, 0.04) - 0.021) < 0.002 && luck({ count: 0, total: 0 }, 0.1) === 1 && luck({ count: 900, total: 5000 }, 0.1) < 1e-9)
    // 取消单独一个口径，取消的单不进退货的分母；最近几天的不算
    const cancelled = shopOf([...base, ...lines('A-2', 100, 40, { outcome: 'cancelled' }), ...lines('A-2', 100, 0), ...lines('A-3', 200, 200, { date: shiftDate(TODAY, -1), outcome: 'cancelled' })])
    assert.deepEqual(cancelled.issues.map((item) => [item.metric, item.group, item.advice]), [['cancel', 'A-2', 'stock']])
    assert.equal(cancelled.returned.total, 700)
    assert.equal(shopOf([...base, ...lines('A-4', 50, 0, { outcome: 'open' })]).unknown, 50, '还不知道结果的单独说')
  }

  /* 一单买几个规格只算一单 */
  {
    const base = lines('A-9', 600, 24)
    const twice = (rows: AfterSalesLine[]) => rows.flatMap((row) => [{ ...row, spec: 'x' }, { ...row, spec: 'y' }])
    assert.deepEqual(shopOf([...base, ...twice(lines('A-1', 20, 8))]).issues, [], '40 行其实只有 20 单，不够下结论')
    const shop = shopOf([...base, ...twice(lines('A-1', 200, 40))])
    assert.deepEqual([shop.issues[0]!.value.count, shop.issues[0]!.value.total, shop.returned.total], [40, 200, 800])
    // 一单里既有 A-1 又有别的款：两边各算一单，全店还是一单
    const mixed = lines('A-1', 100, 30)
    const both = shopOf([...base, ...mixed, ...mixed.map((row) => ({ ...row, group: 'A-9' }))])
    assert.equal(both.returned.total, 700)
    assert.equal(both.issues.find((item) => item.group === 'A-1')!.average, 24 / 600, '其余 = 没买这个款的单')
  }

  /* 自己直播、价位、商品编号 */
  {
    const at = NOW - 86_400_000
    const order = (orderId: string, extra: Partial<AfterSalesOrderRow> = {}): AfterSalesOrderRow => ({ shopKey: 's1', orderId, skuId: '9', date: TODAY, status: 122, amount: 90, spec: '', productName: '旧标题', productId: 'p1', quantity: 3, createdAt: at, ...extra })
    const rows = afterSalesLines({
      orders: [order('1'), order('2', { createdAt: at - 7_200_000 }), order('3', { productId: 'p2' }), order('4', { productName: '新标题' }), order('5', { createdAt: at + 65 * 60_000 }), order('6', { productId: undefined })],
      settlements: [], affiliate: [{ orderId: '4', skuId: '9', contentType: 'video' }], rooms: [{ startAt: at - 60_000, endAt: at + 3_600_000, productIds: ['p1'] }],
    })
    assert.deepEqual(rows.map((row) => row.channel), ['ownLive', 'own', 'own', 'video', 'ownLive', 'own'], '开播时段里、直播间挂过的商品才算；达人带的还是达人；下播 10 分钟内算')
    assert.deepEqual([rows[0]!.group, rows[3]!.group, rows[0]!.price], ['product:p1', 'product:p1', 30], '改标题不拆组')

    const base = lines('A-9', 600, 24, { channel: 'video' })
    const cancelled = (count: number, bad: number, more: Partial<AfterSalesLine>, extra = { date: shiftDate(TODAY, -10), ...more }) => [...lines('A-1', bad, 0, { ...extra, outcome: 'cancelled' }), ...lines('A-1', count - bad, 0, extra)]
    const only = (rows: AfterSalesLine[]) => shopOf([...base, ...rows]).issues.find((item) => item.metric === 'cancel')!
    const tier = only([...cancelled(42, 42, { channel: 'ownLive', price: 229_000 }), ...cancelled(32, 1, { channel: 'ownLive', price: 9_000 })])
    assert.deepEqual([tier.advice, tier.tiers], ['price', { high: { price: 229_000, count: 42, total: 42 }, low: { price: 9_000, count: 1, total: 32 } }])
    const live = only([...cancelled(100, 47, { channel: 'ownLive', price: 99_000 }), ...cancelled(5, 1, { channel: 'own', price: 99_000 })])
    assert.deepEqual([live.advice, live.inLive], ['ownLive', { count: 47, total: 48 }], '几乎都是自己直播时下的：不说库存、发货')
    assert.equal(only(cancelled(100, 47, { channel: 'live' })).advice, 'live')
    assert.equal(only(cancelled(100, 47, { channel: 'video', price: 99_000 })).advice, 'stock')
    assert.equal(only([...cancelled(50, 25, { channel: 'video', price: 229_000 }), ...cancelled(50, 2, { channel: 'video', price: 9_000 })]).advice, 'stock', '高价位只取消一半，不能说价格没生效')
  }

  /* 先查什么 */
  {
    const base = lines('A-9', 600, 24)
    const first = (rows: AfterSalesLine[]) => shopOf([...base, ...rows]).issues[0]!
    const spec = first([...lines('A-1', 100, 30, { spec: 'Vàng' }), ...lines('A-1', 100, 3, { spec: 'Bạc' })])
    assert.deepEqual([spec.advice, spec.spec, spec.adviceRate], ['spec', 'Vàng', 0.3])
    assert.equal(first([...lines('A-1', 100, 30, { channel: 'live' }), ...lines('A-1', 100, 3)]).advice, 'live')
    const shop = first([...lines('A-1', 200, 40), ...lines('A-1', 100, 2, { shopKey: 's2' })])
    assert.deepEqual([shop.advice, shop.otherShop, shop.adviceRate], ['shop', 's2', 0.02])
    assert.equal(first(lines('A-1', 200, 40, { delivered: false })).advice, 'unclear', '签收没签收不清楚就不说质量问题')
    // 升高：只在后 15 天明显更高时说，不说「降了」
    const at = (days: number) => ({ date: shiftDate(TODAY, -days) })
    const up = [...base, ...lines('A-1', 100, 5, at(35)), ...lines('A-1', 100, 35, at(12))]
    assert.ok(Math.abs(shopOf(up).issues[0]!.rise! - 0.3) < 1e-9)
    assert.equal(shopOf([...base, ...lines('A-1', 100, 35, at(35)), ...lines('A-1', 100, 5, at(12))]).issues[0]!.rise, undefined)
  }

  /* 店长：今天最该改的、简报里那一行 */
  {
    const issues = shopOf([...lines('A-9', 600, 24), ...lines('A-1', 200, 40)]).issues
    const source: TopFixSource = { now: NOW, currency: 'VND', shops: [{ shopKey: 's1', name: '店 s1', syncedAt: NOW, gmv7: 0, orders7: 0 }], items: [], cards: [], styleOf: new Map(), productOf: new Map(), costCodes: new Set(), costProducts: new Set(), adProducts: new Set(), afterSales: issues.map((item) => ({ ...item, factor: 1 })) }
    const [fix] = rankFixes(source)
    assert.deepEqual([fix!.kind, fix!.text, fix!.subject, fix!.shops, fix!.route, fix!.params], ['high_return', 'returned', 'A-1', ['店 s1'], '/shops/s1', { count: 40, total: 200, rate: 20, average: 4 }])
    assert.deepEqual(rankFixes({ ...source, shops: [{ ...source.shops[0]!, syncedAt: NOW - 5 * 86_400_000 }] }), [], '好几天没同步的店不说')
    setTopFixesReaderForTest({ load: async () => source, stamp: async () => 'x' })
    await readTopFixes(NOW)
    assert.deepEqual(afterSalesLinks(), [{ text: 'A-1 20%', route: '/shops/s1?style=A-1' }])
    const digest = dailyDigest({ today: TODAY, now: NOW, actions: [], dailyProfit: [], currency: 'VND', brakes: [], pending: [], afterSales: afterSalesLinks() })
    assert.deepEqual(digest.todo, [{ key: 'afterSales', links: [{ text: 'A-1 20%', route: '/shops/s1?style=A-1' }] }])
    setTopFixesReaderForTest()
  }

  /* 没发货提醒 */
  {
    const hour = 3_600_000
    const order = (orderId: string, hours: number, status = 111) => ({ orderId, createdAt: NOW - hours * hour, status })
    const shop = (key: string, orders: ReturnType<typeof order>[], syncedAt = NOW - hour) => ({ shopKey: key, name: `店 ${key}`, syncedAt, orders })
    const waiting = waitingOrders([
      shop('a', [order('1', 20), order('1', 20), order('2', 19), order('3', 5), order('4', 30, 112)]),
      shop('b', [order('5', 26)]), shop('c', [order('6', 40)], NOW - 5 * hour), shop('d', [order('7', 2)]),
    ], NOW)
    assert.deepEqual(waiting.map((item) => [item.shopKey, item.count, item.overdue, item.firstDueAt]), [['b', 1, 1, NOW - 2 * hour], ['a', 2, 0, NOW + 4 * hour]], '同一单两个规格算一单；已安排的、刚下的、订单没更新的店不提醒')
    const [alert] = waitingAlerts(waiting, NOW)
    assert.equal(alert!.level, 'critical')
    assert.equal(alert!.title, '3 单还没发货，其中 1 单已超过 24 小时')
    assert.deepEqual(waitingAlerts([], NOW), [])
    const stored = [{ ...alert!, id: '1', at: NOW }]
    assert.equal(mergeAlerts(stored, waitingAlerts(waiting, NOW)).fresh.length, 0, '一天只提醒一次')
    assert.equal(mergeAlerts(stored, waitingAlerts([...waiting, { shopKey: 'e', name: '店 e', count: 1, overdue: 0, firstDueAt: NOW }], NOW)).fresh.length, 1, '又有别的店才再提醒')

    // 巡检一轮：和店长里一样，先合并再收拾
    const near = { shopKey: 'a', name: '店 a', count: 2, overdue: 0, firstDueAt: NOW + 4 * hour }
    let alerts: AiManagerAlert[] = []
    const patrol = (shops: typeof waiting, stale: string[] = [], read = true) => {
      const { fresh, kept } = mergeAlerts(alerts, waitingAlerts(shops, NOW))
      alerts = [...fresh.map((item) => ({ ...item, id: `${Math.random()}`, at: NOW })), ...settleAlerts(kept, { actions: [], all: [], paused: {}, now: NOW, waiting: read ? { shops, stale } : undefined })]
      return fresh.length
    }
    const open = () => alerts.filter((item) => !item.acknowledgedAt).map((item) => [item.level, item.title])
    assert.equal(patrol([near]), 1)
    assert.equal(patrol([{ ...near, count: 5 }]), 0)
    assert.deepEqual(open(), [['warning', '5 单快满 24 小时还没发货']], '数字跟着变，不再响')
    alerts[0]!.acknowledgedAt = NOW
    assert.equal(patrol([{ ...near, count: 5, overdue: 1 }]), 1, '真超时了：点过知道了也再提醒一次')
    assert.deepEqual(open(), [['critical', '5 单还没发货，其中 1 单已超过 24 小时']])
    assert.equal(patrol([{ ...near, count: 3 }]), 0)
    assert.deepEqual(open(), [['warning', '3 单快满 24 小时还没发货']])
    assert.equal(patrol([{ ...near, count: 3, overdue: 2 }]), 0, '同一天只升级提醒一次')
    assert.equal(open()[0]![0], 'critical')
    patrol([], ['店 a'])
    assert.equal(open().length, 1, '订单停了同步，说不准发没发，不收')
    patrol([], [], false)
    assert.equal(open().length, 1, '没读到也不收')
    assert.equal(patrol([]), 0)
    assert.deepEqual(open(), [], '发完了自动收起')
    assert.equal(patrol([near]), 1, '收起以后又有新的，再提醒')
    assert.deepEqual(staleWaitingShops([{ name: 'x' }, { name: 'y', syncedAt: NOW - 5 * hour }, { name: 'z', syncedAt: NOW - hour }], NOW), ['y'])
  }

  /* 从本机数据库取数：临时数据目录 */
  {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), 'after-sales-'))
    configureAppPathRuntime({ dataDir })
    const { sellerInventoryRepo: repo } = await import('../src/main/modules/seller-inventory/repo')
    const { setSellerInventoryDependenciesForTest } = await import('../src/main/modules/seller-inventory/service')
    const { afterSalesView, readWaitingOrders } = await import('../src/main/modules/seller-inventory/afterSales')
    repo.close()
    setSellerInventoryDependenciesForTest({ now: () => NOW, listShops: () => [{ id: 's1', name: 'S', region: 'VN', loginState: 'valid', timezone: 'Asia/Ho_Chi_Minh' }] })
    const at = NOW - 15 * 86_400_000
    const row = (orderId: string, sku: string, status: number, createdAt = at) => ({ id: `s1:${orderId}:${sku}`, shopKey: 's1', orderId, skuId: sku, sellerSku: sku === '1' ? 'A-101' : 'A-102', productName: `Bông tai ${sku}`, skuName: 'Bạc', quantity: 1, amount: 100, status, createdAt, date: zonedDate(createdAt, 'Asia/Ho_Chi_Minh') })
    repo.upsertOrderLines([...Array.from({ length: 100 }, (_, i) => row(`a${i}`, '1', 122)), ...Array.from({ length: 300 }, (_, i) => row(`b${i}`, '2', 122)), row('w', '1', 111, NOW - 20 * 3_600_000)])
    const settle = (orderId: string, revenue: number) => ({ id: orderId, shopKey: 's1', orderId, placedAt: at, placedDate: zonedDate(at, 'Asia/Ho_Chi_Minh'), settledAt: at, status: 'settled' as const, tradeType: 1, revenue, fees: 0, settlement: revenue, shipping: 0 })
    repo.upsertSettled([...Array.from({ length: 100 }, (_, i) => settle(`a${i}`, i < 30 ? 0 : 100)), ...Array.from({ length: 300 }, (_, i) => settle(`b${i}`, i < 9 ? 0 : 100))])
    const view = await afterSalesView('s1', NOW)
    assert.deepEqual([view!.shop.returned.count, view!.shop.returned.total, view!.shop.issues.length, view!.shop.issues[0]!.value.count], [39, 400, 1, 30])
    assert.equal(await afterSalesView('nope', NOW), null)
    assert.deepEqual((await readWaitingOrders(NOW)).shops, [], '还没同步过订单，不提醒')
    repo.saveShopState({ ...repo.getShopState('s1'), ordersSyncedTo: NOW - 60_000 })
    assert.deepEqual((await readWaitingOrders(NOW)).shops.map((item) => item.count), [1])
    repo.close()
    await rm(dataDir, { recursive: true, force: true }).catch(() => undefined)
  }
  console.log('after-sales smoke OK')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
