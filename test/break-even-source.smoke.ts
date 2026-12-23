import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { linkSpecs } from '../src/shared/productSpecs'
import { makeUnitCost, readCostIdentity, readSavedMargins, savedMarginsExpired, saveMargins } from '../src/main/modules/tiktok-gmv-max/settlementBreakEven'
import { hasGuess, withSettledMargins } from '../src/main/modules/content-hub/productMargin'
import { buildSignals, flagNewContentSignals, withProfit, type SpineAds, type SpineSignal } from '../src/main/modules/content-hub/productSpine'
import { proposalFromSignal } from '../src/main/modules/content-hub/autopilot'
import { candidatesFromAutopilot } from '../src/main/modules/ai-manager/candidates'
import { findAlerts } from '../src/main/modules/ai-manager/watch'
import { isLosing } from '../src/main/modules/ai-manager/dailyProduction'
import { diagnoseCampaign } from '../src/main/modules/tiktok-gmv-max/diagnosis'

const dir = mkdtempSync(join(tmpdir(), 'break-even-'))
configureAppPathRuntime({ userDataDir: dir, dataDir: dir })
mkdirSync(join(dir, 'db'), { recursive: true })

// 后台线程算好的存一份，主线程读同一份；算不出的不存
assert.equal(readSavedMargins().size, 0, '还没算过就是空的')
const row = (productId: string, margin: number | null) => [productId, { productId, margin, settledOrders: 20, cancelShare: 0 }] as const
saveMargins(new Map([row('real', 0.25), row('unknown', null), row('loss', -0.1), row('better', 0.5)]))
assert.deepEqual([...readSavedMargins()], [['real', 0.25], ['loss', -0.1], ['better', 0.5]])
// 超过 3 天没重算的当没有；读过也不能一直用缓存
assert.equal(savedMarginsExpired(), false)
assert.equal(readSavedMargins(Date.now() + 4 * 86_400_000).size, 0)
const longAgo = new Date(Date.now() - 73 * 3_600_000)
utimesSync(join(dir, 'db', 'settlement-margins.json'), longAgo, longAgo)
assert.equal(readSavedMargins().size, 0)
assert.equal(savedMarginsExpired(), true)
writeFileSync(join(dir, 'db', 'settlement-margins.json'), '{坏的')
assert.equal(readSavedMargins().size, 0, '文件坏了就当没有，不报错')

// 有结算的用结算，没有的退回估算并标出来
const estimate = (marginRate: number) => ({ marginRate, breakEvenRoi: 1 / marginRate })
const margins = withSettledMargins(['real', 'D-10', 'none', 'loss', 'better', 'nocost'], new Map([['real', estimate(0.6)], ['D-10', estimate(0.65)], ['loss', estimate(0.6)], ['better', estimate(0.4)]]), new Map([['real', 0.25], ['loss', -0.1], ['better', 0.5], ['nocost', 0.3]]))
assert.deepEqual(margins.get('real'), { marginRate: 0.25, breakEvenRoi: 4, estimateRate: 0.6 })
assert.equal(margins.get('D-10')!.guess, true)
assert.equal(margins.get('D-10')!.breakEvenRoi.toFixed(2), '1.54')
assert.equal(margins.has('none'), false, '两边都没有就不编')
assert.equal(Math.round(margins.get('loss')!.breakEvenRoi), 99, '卖一单亏一单，不能当成没填成本')
assert.equal(margins.get('nocost')!.guess, undefined)
assert.equal(hasGuess([{ productId: 'real', revenue: 5 }, { productId: 'D-10', revenue: 0 }], margins), false, '没成交的不影响')
assert.equal(hasGuess([{ productId: 'real', revenue: 5 }, { productId: 'D-10', revenue: 1 }], margins), true)

// 估的一路标到提醒里
const ads = { windowDays: 14, spend: 100, revenue: 126, orders: 2, roi: 1.26, campaignCount: 1, creativeCount: 1, activeCreativeCount: 5, topCreatives: [] } as SpineAds
const product = { id: 'p', name: 'D-10' }
const reasonOf = (id: string) => {
  const value = withProfit(ads, [{ productId: id, grossRevenue: 126 }], margins)!
  const signal = buildSignals({ tiktokProductIds: [id], hasChannelData: true, ads: value, creators: null, breakEvenRoi: value.breakEvenRoi }).find((item) => item.key === 'ads_unprofitable')!
  return proposalFromSignal({ product, signal, projectByCreative: new Map() })!.reason
}
assert.match(reasonOf('D-10'), /保本 ROI 1\.54（估算/)
assert.match(reasonOf('real'), /保本 ROI 4。/)

const alertOf = (guess?: boolean) => findAlerts({ now: Date.now(), gmvAlerts: [{ key: 'a', kind: 'roi_below_floor', severity: 'critical', campaignName: '计划', value: '1.20', threshold: '1.77', ...(guess ? { thresholdGuess: true } : {}) }], stats: { adIssue: null, dataThrough: '2026-12-22' } as any, actions: [], pending: [], paused: {} })[0]!.detail
assert.match(alertOf(true), /保本 1\.77（估算）/)
assert.match(alertOf(), /保本 1\.77$/)

// 换了保本线才冒出来的出片建议，自动模式也要点头；原来就有的照旧
const signal = (key: SpineSignal['key'], creativeId = ''): SpineSignal => ({ key, level: 'warning', action: 'replenish', params: { creativeId, name: creativeId } })
const old = signal('ads_fatigue', '7000000000000000001')
const added = signal('ads_fatigue', '7000000000000000002')
const flagged = flagNewContentSignals([old, added], [old])
assert.deepEqual(flagged.map((item) => Boolean(item.needsApproval)), [false, true])
assert.equal(flagNewContentSignals([old], [old, signal('ads_unprofitable')])[0]!.needsApproval, true, '原来算亏、现在不算亏的，也要点头')
const proposals = flagged.map((item, index) => ({ ...proposalFromSignal({ product, signal: item, projectByCreative: new Map() })!, id: String(index), status: 'pending' as const }))
assert.deepEqual(candidatesFromAutopilot(proposals).map((item) => Boolean(item.forceApprove)), [false, true])

// 每天出片：两个数哪个严听哪个
const losing = (id: string, revenue: number) => isLosing({ tiktokIds: [id] } as any, { adRows: [{ productId: id, cost: 100, revenue, orders: 30 }], margins, minOrders: 10 })
assert.equal(losing('real', 300), true, '按结算在亏')
assert.equal(losing('better', 220), true, '结算说没亏、填的成本说亏：不放宽')
assert.equal(losing('better', 260), false)

// GMV MAX 页和提醒同一条线
const diagnose = (settledMargin: number | null) => diagnoseCampaign({ campaignId: 'c', campaignName: 'c', campaignType: 'PRODUCT', operationStatus: 'ENABLE', budget: 100, targetRoi: 5, maxDelivery: false, days: Array.from({ length: 10 }, (_, i) => ({ date: `2026-12-${12 + i}`, cost: 100, grossRevenue: 300, orders: 10, budgetUtilization: 0.9 })), changes: [], todayDate: '2026-12-22', now: Date.parse('2026-12-22T08:00:00Z'), productMargin: 0.4, settledMargin })
assert.deepEqual([diagnose(null).lines.breakEvenRoi, diagnose(null).marginSource], [2.5, 'product'])
assert.deepEqual([diagnose(0.25).lines.breakEvenRoi, diagnose(0.25).marginSource, diagnose(0.25).code], [4, 'settlement', 'losing'])

// 手动加的规格没编号：名字唯一对得上才补编号，对不上、重名的原样留着
const specs = [{ skuId: '11', name: '1 đôi', sellerSku: 'B-1' }, { skuId: '12', name: '2 đôi', sellerSku: '' }, { skuId: '13', name: 'Đỏ', sellerSku: '' }, { skuId: '14', name: 'đỏ', sellerSku: '' }]
const ids = (names: Array<[string, string?]>) => linkSpecs(names.map(([name, skuId]) => ({ name, skuId })), specs).map((item) => item.skuId)
assert.deepEqual(ids([[' 1  ĐÔI '], ['2 đôi', '99'], ['Đỏ'], ['没有这个']]), ['11', '99', undefined, undefined])
assert.deepEqual(ids([['1 đôi'], ['1 đôi']]), [undefined, undefined], '两条同名不猜')
assert.deepEqual(ids([['别的', '11'], ['1 đôi']]), ['11', undefined], '编号已经被用了')

// 款号依次看：手动对应 → 卖家款号 → 认出来的商品款号（只认单规格、没争议的）
const fakeDb = (products: Array<{ productId: string; code: string }> | null) => ({ prepare: (sql: string) => ({ all: () => /si_platform_skus/.test(sql)
  ? [{ skuId: '1', productId: 'one', name: 'Mặc định', sellerSku: '' }, { skuId: '2', productId: 'two', name: '1 chiếc', sellerSku: '' }, { skuId: '3', productId: 'two', name: '2 chiếc', sellerSku: '' }]
  : /si_mappings/.test(sql) ? [{ key: 's:9', code: 'a-9' }] : /sqlite_master/.test(sql) ? (products ? [{}] : []) : products }) }) as any
const known = [{ productId: 'one', code: 'A-292' }, { productId: 'two', code: 'A-1000' }]
const identity = readCostIdentity(fakeDb(known))
const code = (skuId: string, productId: string, sellerSku = '') => identity.codeOf({ shopKey: 's', skuId, productId, sellerSku })
assert.deepEqual([code('9', 'one', 'b-1'), code('1', 'one', 'b-1'), code('1', 'one'), code('2', 'two'), code('5', 'none')], ['A-9', 'B-1', 'A-292', '', ''])
assert.equal(readCostIdentity(fakeDb(null)).codeOf({ shopKey: 's', skuId: '1', productId: 'one', sellerSku: '' }), '', '旧库没有店铺商品表也不报错')
const cost = makeUnitCost({ productCosts: [{ productId: 'two', storeId: 'st', purchaseCost: '4000', updatedAt: 1, variants: [{ id: 'm', name: '2 chiếc', purchaseCost: '7000' }] }] as any, storeCosts: [], codeCosts: new Map([['A-292', 6000]]), storeOfShop: new Map(), identity })
assert.equal(cost({ shopKey: 's', skuId: '1', productId: 'one', sellerSku: '', skuName: 'Mặc định' }), 6000)
assert.equal(cost({ shopKey: 's', skuId: '3', productId: 'two', sellerSku: '', skuName: '2 chiếc' }), 7000, '旧的没编号的规格进价也用上了')
assert.equal(cost({ shopKey: 's', skuId: '2', productId: 'two', sellerSku: '', skuName: '1 chiếc' }), 4000)

console.log('break-even source smoke passed')
process.exit(0)
