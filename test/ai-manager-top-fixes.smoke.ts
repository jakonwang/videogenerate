/**
 * 每天最该改的 3 件：每类问题的口径、只取 3 件、小样本不算、混币种换算后再排、过期数据不用、没有问题时为空。
 * Usage: npx tsx test/ai-manager-top-fixes.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { loadTopFixSource, rankFixes, readTopFixes, setTopFixesReaderForTest, topFixes, type TopFixShop, type TopFixSource } from '../src/main/modules/ai-manager/topFixes'
import { emptyTotals, type PcProduct } from '../src/shared/productCards'
import { shiftDate, zonedDate, type SiCodeSummary, type SiOrderLine } from '../src/shared/sellerInventory'
import type { ShopHealth, ShopHealthIndicator } from '../src/shared/shopAnalysis'
import { buildAiManagerDigest, offlineState } from '../src/shared/cloud/aiManagerSync'
import type { AiManagerState } from '../src/shared/aiManager'

const DAY = 86_400_000
const NOW = Date.UTC(2026, 11, 23, 3)
const LATE = 'compute_non_fbt_late_dispatch_s7d_e1d'
const FAST = 'compute_shop_gne_fast_dispatch_rate_s37d_e8d'

const indicator = (key: string, value: number, defective: number): ShopHealthIndicator => ({ key, title: key, value, defective, unit: 101, ...(key === LATE ? { target: 0.04, operator: 'le' as const } : { target: 0.9, operator: 'ge' as const }) })
const health = (indicators: ShopHealthIndicator[] = [], todo: Partial<ShopHealth['todo']> = {}, fetchedAt = NOW - 3600_000): ShopHealth => ({ shopKey: 's1', fetchedAt, indicators, todo: { toShip: 0, urgentToShip: 0, returns: 0, urgentReturns: 0, negativeReviews: 0, outOfStock: 0, rejectedProducts: 0, ...todo }, violationScore: 0, violations: [], warnings: 0 })
const shop = (key: string, extra: Partial<TopFixShop> = {}): TopFixShop => ({ shopKey: key, name: `店 ${key}`, syncedAt: NOW - 3600_000, gmv7: 70_000, orders7: 700, ...extra })
const item = (key: string, amount7: number, extra: Partial<SiCodeSummary> = {}): SiCodeSummary => ({
  key, mapped: !key.startsWith('#'), name: `商品 ${key}`, skuKeys: [`s1:${key.replace('#', '')}`], unitsToday: 0, amountToday: 0, unitsYesterday: 0, units7: 20, unitsPrev7: 20, amount7, units30: 80, amount30: amount7 * 4,
  orders7: 20, avgDaily: 3, stock: 500, stockSource: 'platform', platformStock: 500, reorderPoint: 40, suggestQty: 0, leadDays: 7, safetyDays: 7, risk: 'healthy', tag: 'stable', shops: [{ shopKey: 's1', units7: 20 }], ...extra,
})
const card = (id: string, viewers: number, clickUsers: number, buyers: number, gmv: number, extra: Partial<PcProduct> = {}): PcProduct => ({
  key: `s1:${id}`, shopKey: 's1', shopName: '店 s1', productId: id, name: `商品卡 ${id}`, codes: [], totals: { ...emptyTotals(), viewers, clickUsers, buyers, gmv }, rates: {}, prevTotals: emptyTotals(), prevRates: {}, verdict: 'steady', isNew: false, restock: 'ok', suggestQty: 0,
  daily: [{ date: '2026-12-22', viewers, clickUsers, cartUsers: 0, buyers, gmv }], ...extra,
})
const source = (extra: Partial<TopFixSource> = {}): TopFixSource => {
  const items = extra.items || []
  return {
    now: NOW, currency: 'VND', shops: [shop('s1')], items, cards: [], styleOf: new Map(), adProducts: new Set(), costProducts: new Set(),
    productOf: new Map(items.flatMap((row) => row.skuKeys.map((key) => [key, { productId: `p-${key.split(':')[1]}`, title: row.name }] as const))),
    // 默认都填了成本，只看要测的那一类
    costCodes: new Set(items.map((row) => row.key)), ...extra,
  }
}
const kinds = (input: TopFixSource) => rankFixes(input).map((fix) => fix.kind)

async function main() {
  /* 没填成本：按款合并；款号或商品填过其一就不算 */
  {
    const items = [
      item('A-1', 1000), item('#11', 500, { skuKeys: ['s1:11'] }), // 标题认出也是 A-1
      item('#21', 900, { skuKeys: ['s1:21'] }), item('#22', 100, { skuKeys: ['s1:22'] }), // 没款号，同一个商品
      item('A-3', 5000), item('A-4', 6000), item('0', 7, { skuKeys: ['s1:0'] }), item('A-5', 0, { units7: 0, shops: [] }),
    ]
    const input = source({ items, costCodes: new Set(['A-3']), costProducts: new Set(['p-A-4']), adProducts: new Set(['p-A-1']), styleOf: new Map([['s1:11', 'A-1']]) })
    input.productOf.set('s1:22', { productId: 'p-21', title: '直播链接' })
    const fixes = rankFixes(input)
    assert.deepEqual(fixes.map((fix) => [fix.kind, fix.subject, fix.amount, fix.params.units]), [['missing_cost', 'A-1', 1500, 40], ['missing_cost', '商品 #21', 1000, 40], ['missing_cost', '商品 0', 7, 20]], '「0」这种不是款号，用商品名')
    assert.ok(fixes[0]!.route.includes('productId=p-A-1'), '投放里有这个商品：直接打开填成本')
    assert.ok(fixes[1]!.route.startsWith('/plugins/seller-inventory?q='))
    assert.deepEqual(fixes[0]!.shops, ['店 s1'])
    assert.equal(topFixes(fixes, { currency: 'VND', hideCost: true }), undefined, '待批准里已经有补成本提醒，这里不重复')
  }

  /* 断货 / 快断货 */
  {
    const [low] = rankFixes(source({ items: [item('A-1', 1000, { risk: 'urgent', stock: 8, daysLeft: 2.7 })] }))
    assert.deepEqual([low!.kind, low!.text, low!.amount, low!.params.stock, low!.params.days], ['stock_low', 'low', 1000, 8, 3])
    assert.ok(low!.route.endsWith('?q=A-1'))
    const [out] = rankFixes(source({ items: [item('A-1', 1000, { risk: 'out', stock: 0, daysLeft: 0 })] }))
    assert.deepEqual([out!.kind, out!.text], ['stock_out', 'out'])
    // 同一款 3 个规格断了 1 个：只算断的那个
    const some = [item('#1', 300, { risk: 'out', stock: 0 }), item('#2', 9000), item('#3', 9000)]
    const [part] = rankFixes(source({ items: some, styleOf: new Map(some.map((row) => [row.skuKeys[0]!, 'A-9'])) }))
    assert.deepEqual([part!.subject, part!.text, part!.amount, part!.params.count], ['A-9', 'outSome', 300, 1])
    // 不再卖的、一周只卖几件就估「快断货」的、还没到补货线的，都不算
    assert.deepEqual(kinds(source({ items: [item('A-1', 0, { units7: 0, shops: [], risk: 'out' }), item('A-2', 900, { units7: 3, risk: 'urgent', stock: 1, daysLeft: 1, shops: [{ shopKey: 's1', units7: 3 }] }), item('A-3', 900, { risk: 'reorder' })] })), [])
    // 断货又没填成本：同一个款只占一件，先说断货
    const both = topFixes(rankFixes(source({ items: [item('A-1', 1000, { risk: 'out', stock: 0 })], costCodes: new Set() })), { currency: 'VND' })
    assert.deepEqual(both!.items.map((fix) => fix.kind), ['stock_out'])
  }

  /* 发货慢：样本太小不算（3 单迟发 2 单显示 67%）；金额 = 出问题的单 × 客单价，不是全店成交 */
  {
    const withHealth = (value: ShopHealth, extra: Partial<TopFixShop> = {}) => source({ shops: [shop('s1', { health: value, ...extra })] })
    assert.deepEqual(kinds(withHealth(health([indicator(LATE, 0.667, 2)]))), [], '3 单迟发 2 单')
    assert.deepEqual(kinds(withHealth(health([indicator(LATE, 0.5, 10)]))), [], '20 单也太少')
    assert.deepEqual(kinds(withHealth(health([indicator(LATE, 0.002, 7)]))), [], '达标')
    const [late] = rankFixes(withHealth(health([indicator(LATE, 0.1, 70)])))
    assert.deepEqual([late!.kind, late!.text, late!.amount, late!.params.rate, late!.params.target, late!.subject, late!.route], ['slow_dispatch', 'late', 7000, 10, 4, '店 s1', '/shops/s1'])
    const [fast] = rankFixes(withHealth(health([indicator(FAST, 0.8, 600)])))
    assert.deepEqual([fast!.text, fast!.params.days, fast!.amount], ['fast', 30, 14_000], '30 天的数折成 7 天')
    // 平台把待发货全标成急：不到一天的单量是正常排队，超过了才算
    assert.deepEqual(kinds(withHealth(health([], { toShip: 90, urgentToShip: 90 }))), [])
    assert.deepEqual(rankFixes(withHealth(health([], { toShip: 150, urgentToShip: 150 }))).map((fix) => [fix.text, fix.amount]), [['urgent', 15_000]])
    assert.deepEqual(kinds(withHealth(health([], { urgentToShip: 150 }, NOW - 2 * DAY))), [], '前天的待发货数不算')
    assert.deepEqual(kinds(withHealth(health([indicator(LATE, 0.1, 70)], { urgentToShip: 150 }))), ['slow_dispatch'], '一个店发货慢只说一次')

    /* 差评 */
    const [bad] = rankFixes(withHealth(health([], { negativeReviews: 18 })))
    assert.deepEqual([bad!.kind, bad!.amount, bad!.amountKind], ['bad_reviews', 1800, 'orders'])
    assert.deepEqual(kinds(withHealth(health([], { negativeReviews: 1 }))), [])
    assert.deepEqual(kinds(withHealth(health([indicator(LATE, 0.1, 70)], { negativeReviews: 18 }, NOW - 4 * DAY))), [], '店铺体检过期')
  }

  /* 主图点击低 */
  {
    // 店铺平均点击率约 4.7%；b 点击够多，用它自己的每次点击成交
    const good = card('a', 100_000, 5000, 200, 200_000)
    const low = card('b', 10_000, 200, 8, 8000, { ctrIndex: 0.42 })
    const [fix] = rankFixes(source({ cards: [good, low] }))
    assert.deepEqual([fix!.kind, fix!.amountKind, fix!.params.rate, fix!.route], ['low_ctr', 'lost', 2, '/launch?q=b'])
    assert.equal(Math.round(fix!.amount), Math.round((10_000 * (5200 / 110_000) - 200) * 40))
    assert.deepEqual(kinds(source({ cards: [good, card('b', 900, 10, 0, 0, { ctrIndex: 0.2 })] })), [], '曝光不够')
    assert.deepEqual(kinds(source({ cards: [good, { ...low, ctrIndex: 0.85 }] })), [], '只差一点点')
    assert.deepEqual(kinds(source({ cards: [good, { ...low, stock: 0 }] })), [], '没货的先补货')
    assert.deepEqual(kinds(source({ cards: [good, low].map((row) => ({ ...row, daily: [{ ...row.daily[0]!, date: '2026-12-17' }] })) })), [], '商品卡数据停了')
  }

  /* 过期：超过 3 天没同步的店不下结论，也不把它的成交算进别的店 */
  {
    const old = shop('s2', { syncedAt: NOW - 4 * DAY, health: health([indicator(LATE, 0.1, 70)]) })
    const items = [item('A-1', 1000, { risk: 'out', skuKeys: ['s1:1', 's2:1'], shops: [{ shopKey: 's1', units7: 5 }, { shopKey: 's2', units7: 15 }] }), item('A-2', 9000, { risk: 'out', skuKeys: ['s2:2'], shops: [{ shopKey: 's2', units7: 20 }] })]
    assert.deepEqual(rankFixes(source({ shops: [shop('s1'), old], items })).map((fix) => [fix.subject, fix.amount, fix.shops]), [['A-1', 250, ['店 s1']]])
    assert.deepEqual(rankFixes(source({ shops: [old, shop('s1', { syncedAt: undefined })], items })), [])
  }

  /* 只取 3 件、按金额排；没有问题时为空 */
  {
    const items = [100, 500, 300, 400, 200].map((amount, i) => item(`A-${i}`, amount, { risk: 'out' }))
    const top = topFixes(rankFixes(source({ items })), { currency: 'VND' })!
    assert.deepEqual(top.items.map((fix) => fix.amount), [500, 400, 300])
    assert.ok(!('owner' in top.items[0]!))
    assert.equal(topFixes(rankFixes(source({ items: [item('A-1', 100)] })), { currency: 'VND' }), undefined)
  }

  /* 缓存：没变就不重算；填了成本马上重算；到点先给旧的；出错不显示 */
  {
    let loads = 0
    let stamp = 'a'
    let fail = false
    setTopFixesReaderForTest({ stamp: async () => stamp, load: async () => { loads += 1; if (fail) throw new Error('库打不开'); return source({ items: [item('A-1', loads * 100, { risk: 'out' })] }) } })
    const amount = async (now: number) => (await readTopFixes(now))?.items[0]?.amount
    assert.equal(await amount(NOW), 100)
    assert.equal(await amount(NOW + 60_000), 100)
    stamp = 'b'
    assert.equal(await amount(NOW + 61_000), 200)
    assert.equal(await amount(NOW + 30 * 60_000), 200, '到点了先给上次的，不让页面等')
    await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(await amount(NOW + 30 * 60_000), 300)
    fail = true
    stamp = 'c'
    assert.equal(await amount(NOW + 31 * 60_000), undefined)
    setTopFixesReaderForTest({ stamp: async () => 'x', load: async () => null })
    assert.equal(await readTopFixes(NOW), undefined)
    setTopFixesReaderForTest()
  }

  /* 摘要带到网页；老版本摘要里没有也不出错 */
  {
    const state = { settings: {}, actions: [], chat: [], recentDecided: [], pending: [], alerts: [], topFixes: { currency: 'VND', items: [] } } as unknown as AiManagerState
    const digest = buildAiManagerDigest(state, { at: NOW, dailyRanOn: '' })
    assert.deepEqual(offlineState(digest, [], NOW).topFixes, { currency: 'VND', items: [] })
    delete digest.topFixes
    assert.equal(offlineState(digest, [], NOW).topFixes, undefined)
  }

  /* 真的走一遍取数：越南店 + 泰国店混币种，换成人民币再排（临时数据目录） */
  const root = await mkdtemp(path.join(os.tmpdir(), 'vg-top-fixes-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  const { sellerInventoryRepo: repo } = await import('../src/main/modules/seller-inventory/repo')
  const { setSellerInventoryDependenciesForTest } = await import('../src/main/modules/seller-inventory/service')
  try {
    const tz = 'Asia/Bangkok'
    const today = zonedDate(NOW, tz)
    const shops = [{ id: 'vn', name: '越南店', region: 'VN', loginState: 'valid', timezone: tz }, { id: 'th', name: '泰国店', region: 'TH', loginState: 'valid', timezone: tz }]
    setSellerInventoryDependenciesForTest({ now: () => NOW, listShops: () => shops })
    assert.equal(await loadTopFixSource(NOW), null, '还没同步过的店不算')
    // 越南 A-1 一周 700,000 VND（约 200 元）；泰国 A-2 一周 7,000 THB（约 1,500 元）：数字小但更值钱
    const lines = (shopKey: string, code: string, price: number): SiOrderLine[] => Array.from({ length: 7 }, (_, i) => ({ id: `${shopKey}:o${i}:${code}`, shopKey, orderId: `o${i}`, skuId: code, sellerSku: code, productName: `P ${code}`, skuName: '', quantity: 1, amount: price, status: 122, createdAt: NOW - (i + 1) * DAY, date: shiftDate(today, -(i + 1)) }))
    repo.upsertOrderLines([...lines('vn', 'A-1', 100_000), ...lines('th', 'A-2', 1000)])
    repo.upsertPlatformSkus([['vn', 'A-1'], ['th', 'A-2']].map(([shopKey, code]) => ({ id: `${shopKey}:${code}`, shopKey: shopKey!, skuId: code!, productId: `p-${code}`, productName: `P ${code}`, skuName: '', sellerSku: code!, stockTotal: 900, stockAvailable: 900, updatedAt: NOW })))
    for (const row of shops) repo.saveShopState({ shopKey: row.id, ordersFrom: shiftDate(today, -20), ordersSyncedTo: NOW, lastSyncAt: NOW })
    const mixed = await loadTopFixSource(NOW)
    const ranked = rankFixes(mixed!)
    assert.equal(mixed!.currency, 'CNY')
    assert.deepEqual(ranked.map((fix) => [fix.kind, fix.subject]), [['missing_cost', 'A-2'], ['missing_cost', 'A-1']])
    assert.ok(ranked[0]!.amount > 500 && ranked[0]!.amount < 5000, `泰铢换成人民币：${ranked[0]!.amount}`)
    // 填了成本就不再提
    repo.saveSkuSettings({ code: 'A-2', cost: 10, updatedAt: NOW })
    assert.deepEqual(rankFixes((await loadTopFixSource(NOW))!).map((fix) => fix.subject), ['A-1'])
  } finally {
    repo.close()
    const { closeGmvMaxSqlite } = await import('../src/main/modules/tiktok-gmv-max/sqlite')
    closeGmvMaxSqlite()
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
  console.log('ai manager top fixes smoke passed')
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
