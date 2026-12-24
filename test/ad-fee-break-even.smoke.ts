import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { adFactorOf, refreshAdFactors, resolveAdFactors } from '../src/main/modules/money/adFees'
import { campaignBreakEven, productMargins, readSavedAdFactors, readSavedMargins, saveMargins, type OrderRow, type SettlementRow } from '../src/main/modules/tiktok-gmv-max/settlementBreakEven'
import { calculateGmvMaxConfiguredProductProfitGuard, estimateGmvMaxNetProfit } from '../src/main/modules/tiktok-gmv-max/profit'
import { blendedAdFactor, computeProductMargins, profitOf, withSettledMargins } from '../src/main/modules/content-hub/productMargin'
import { computeProfit } from '../src/main/modules/ai-manager/plan'

const dir = mkdtempSync(join(tmpdir(), 'ad-fee-'))
const dataDir = join(dir, '.videogenerate')
mkdirSync(join(dataDir, 'db'), { recursive: true })
configureAppPathRuntime({ userDataDir: dir, dataDir })
const near = (value: number, want: number, off = 0.005) => assert.ok(Math.abs(value - want) < off, `${value} ≠ ${want}`)

// 借用：自己的 > 上次的 > 同币种别家的平均 > 没有
const stores = [{ storeId: 'a', currency: 'VND' }, { storeId: 'b', currency: 'VND' }, { storeId: 'c', currency: 'VND' }, { storeId: 'd', currency: 'THB' }]
const saved = resolveAdFactors({ stores, found: new Map([['a', 1.1]]), before: { b: { factor: 1.08, own: true }, d: { factor: 1.2, own: false } } })
assert.deepEqual([saved.a, saved.b], [{ factor: 1.1, own: true }, { factor: 1.08, own: true }])
near(saved.c!.factor, 1.09); assert.equal(saved.c!.own, false)
assert.equal(saved.d, undefined, '别的币种不借，借来的也不能一直留着')

// 从扣款单算倍数
const shop = new DatabaseSync(join(dataDir, 'db', 's.sqlite')); const gmv = new DatabaseSync(join(dataDir, 'db', 'g.sqlite'))
shop.exec('CREATE TABLE si_settlements (id TEXT, shop_key TEXT, status TEXT, placed_date TEXT, settled_at INTEGER, payload TEXT); CREATE TABLE si_ad_links (shop_key TEXT, payload TEXT)')
gmv.exec('CREATE TABLE gmv_bindings (payload TEXT); CREATE TABLE gmv_metrics (stat_date TEXT, synced_at INTEGER, payload TEXT)')
gmv.prepare('INSERT INTO gmv_bindings VALUES (?)').run(JSON.stringify({ storeId: 'S1', currency: 'VND', timezone: 'UTC' }))
const day = (n: number) => new Date(Date.UTC(2026, 10, 1 + n)).toISOString().slice(0, 10)
for (let n = 0; n < 40; n += 1) gmv.prepare('INSERT INTO gmv_metrics VALUES (?, ?, ?)').run(day(n), 1, JSON.stringify({ storeId: 'S1', campaignType: 'PRODUCT', cost: '100' }))
for (let n = 0; n <= 35; n += 7) shop.prepare('INSERT INTO si_settlements VALUES (?, ?, ?, ?, ?, ?)').run(`p${n}`, 'k1', 'settled', day(n), Date.parse(`${day(n)}T00:00:00Z`), JSON.stringify({ tradeType: 9, settlement: -770 }))
assert.equal(adFactorOf('S1'), 1, '还没算过就不加')
refreshAdFactors({ today: day(40), shop, gmv, storeOfShop: new Map([['k1', 'S1']]) })
near(adFactorOf('S1'), 1.1)
gmv.exec(`DELETE FROM gmv_metrics WHERE stat_date = '${day(20)}'`)
refreshAdFactors({ today: day(40), shop, gmv, storeOfShop: new Map([['k1', 'S1']]) })
near(adFactorOf('S1'), 1.1) // 中间缺一天数据：沿用上次的

// 保本线：结算口径
const lines: OrderRow[] = Array.from({ length: 12 }, (_, i) => ({ shopKey: 'k1', orderId: `o${i}`, skuId: 's', productId: 'p1', sellerSku: 'A-1', skuName: '', date: day(1), quantity: 1, amount: 100, status: 3 }))
const settlements: SettlementRow[] = lines.map((line) => ({ shopKey: 'k1', orderId: line.orderId, tradeType: 1, settled: true, settlement: 70 }))
const base = { lines, settlements, unitCost: () => 20 }
near(campaignBreakEven([{ productId: 'p1', revenue: 1 }], productMargins(base)).roi!, 2)
const margins = productMargins({ ...base, adFactorOfShop: () => 1.1 })
near(campaignBreakEven([{ productId: 'p1', revenue: 1 }], margins).roi!, 2.2)
saveMargins(margins)
near(readSavedMargins().get('p1')!, 0.5 / 1.1); near(readSavedAdFactors().get('p1')!, 1.1)
writeFileSync(join(dataDir, 'db', 'settlement-margins.json'), '[["old",0.4]]')
assert.equal(readSavedAdFactors().get('old'), 1, '旧格式照样能读')

// 保本线：按填的成本估
const cost = { purchaseCost: '50', firstMileCost: '0', lastMileCost: '0', warehousingCost: '0', platformCommissionRate: '0', creatorCommissionRate: '0', expectedReturnRate: '0', returnLossRate: '0' }
const product = { ...cost, id: 'x', storeId: 'S1', productId: 'p1', sellingPrice: '100', updatedAt: 1 } as any
const storeCost = { ...cost, id: 's', connectionId: '', advertiserId: '', storeId: 'S1', adFactor: 1.1, updatedAt: 1 }
const guard = calculateGmvMaxConfiguredProductProfitGuard({ product, storeCost, minRoi: '0', safetyMarginPercent: 0 })
assert.deepEqual([guard.contributionMarginRate, guard.breakEvenRoi, guard.adFactor], ['0.5', '2.2', 1.1], '毛利率含义不变，保本线变高')
assert.equal(calculateGmvMaxConfiguredProductProfitGuard({ product, storeCost: { ...storeCost, adFactor: undefined }, minRoi: '0', safetyMarginPercent: 0 }).breakEvenRoi, '2')
assert.equal(estimateGmvMaxNetProfit({ cost: '100', grossRevenue: '220', contributionMarginRate: '0.5', adFactor: 1.1 }), '0', '正好保本')

// 利润金额是真实金额，正好保本是 0
const estimate = computeProductMargins({ productIds: ['p1'], productCosts: [product], storeCosts: [storeCost] })
const merged = withSettledMargins(['p1'], estimate, new Map([['p1', 0.5 / 1.1]]), new Map([['p1', 1.1]])).get('p1')!
near(merged.breakEvenRoi, 2.2)
near(profitOf({ revenue: 220, spend: 100, ...merged }), 0, 0.02)
near(profitOf({ revenue: 440, spend: 100, ...merged }), 110, 0.02)
const sum = computeProfit({ rows: [{ productId: 'p1', revenue: 440, cost: 100 }], margins: new Map([['p1', merged]]), names: new Map(), window: 'recent' })!
assert.deepEqual([sum.value, sum.goodsCost], [110, 220])
near(blendedAdFactor([{ productId: 'p1', revenue: 1 }, { productId: 'q', revenue: 1 }], new Map([['p1', { adFactor: 1.1 }]])), 1.05)

shop.close(); gmv.close()
rmSync(dir, { recursive: true, force: true })
console.log('ad fee break-even ok')
