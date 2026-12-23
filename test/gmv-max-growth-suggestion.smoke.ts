/** 降目标 ROI / 加预算 / 改回去三种建议、真实保本线、停素材核对、开关计划换接口 */
import assert from 'node:assert/strict'
import { growthSuggestion, shortOfStock, surelyLosing, type GrowthDay } from '../src/main/modules/tiktok-gmv-max/growthSuggestion'
import { campaignBreakEven, liveBreakEven, makeUnitCost, packSize, productMargins, type OrderRow, type SettlementRow } from '../src/main/modules/tiktok-gmv-max/settlementBreakEven'
import { buildStatusUpdateCalls, isExplicitRejection, isParameterRejection } from '../src/main/modules/tiktok-gmv-max/statusUpdateTool'
import { creativeActionLanded, creativeActionState, needsCreativeCheck, sameCreatives } from '../src/main/modules/tiktok-gmv-max/creativeReconcile'
import { candidatesFromGmv } from '../src/main/modules/ai-manager/candidates'
import { AI_MANAGER_DEFAULTS } from '../src/shared/aiManager'
import type { GmvMaxRecommendation } from '../src/main/modules/tiktok-gmv-max/types'

const DAY = 86_400_000
const now = Date.parse('2026-12-23T03:00:00Z')
const day = (i: number) => new Date(now - i * DAY).toISOString().slice(0, 10)
const localDate = (at: number) => new Date(at).toISOString().slice(0, 10)
const week = (cost: number, roi: number, utilization: number, count = 14): GrowthDay[] => Array.from({ length: count }, (_, i) => ({ date: day(count - i), cost, revenue: cost * roi, orders: 5, utilization }))
const campaign = { id: 'c1', bindingId: 'b1', budget: '1000000', roasBid: '5', operationStatus: 'ENABLE', campaignType: 'PRODUCT' } as any
const run = (patch: Record<string, unknown> = {}) => growthSuggestion({
  campaign, policy: { preset: 'roi_guard' }, days: week(50_000, 4.5, 0.05), today: day(0), breakEven: { roi: 3, coverage: 1, missingProducts: [] },
  history: [], localDate, lastChangeAt: now - 10 * DAY, now, ...patch,
} as any)

/* 降目标 ROI */
const lower = run()!
assert.deepEqual([lower.actionType, lower.kind, lower.proposedRoasBid, lower.proposedBudget, lower.shadow, lower.autoExecutable, lower.status], ['roi', 'scale_up', '4.5', '1000000', true, false, 'pending'])
assert.equal(lower.evidence.settlementBreakEven, '3.0000')
assert.deepEqual(lower.rollbackPayload, { budget: '1000000', roasBid: '5' })
assert.equal(run({ campaign: { ...campaign, roasBid: '3.6' } })!.proposedRoasBid, '3.5', '最低只到保本 1.15 倍（3.45 往上取）')
assert.equal(run({ campaign: { ...campaign, roasBid: '3.5' } }), null, '再降就低于底线')
assert.equal(run({ breakEven: { roi: null, coverage: 0.5, missingProducts: ['p'] } }), null, '保本线算不出就不提')
assert.equal(run({ breakEven: { roi: 3.8, coverage: 1, missingProducts: [] } }), null, '只比保本高一点')
assert.equal(run({ lastChangeAt: now - 2 * DAY }), null, '冷却 3 天')
assert.equal(run({ days: week(50_000, 4.5, 0.05).map((item) => ({ ...item, orders: 1 })) }), null, '单太少')
assert.equal(run({ days: week(50_000, 4.5, 0.05).slice(0, -1) }), null, '昨天的数没到')
assert.equal(run({ days: week(50_000, 4.5, 0.05).map((item, i) => (i > 10 ? { ...item, revenue: item.cost * 3 } : item)) }), null, '最近 3 天已经变差')
assert.equal(run({ campaign: { ...campaign, operationStatus: 'DISABLE' } }), null)
assert.equal(run({ days: week(50_000, 4.5, 0.6) }), null, '花了一半多：不降也不加')
assert.equal(run({ shortStock: true }), null, '快断货了不放量')
assert.equal(shortOfStock([{ productId: 'a', revenue: 80 }, { productId: 'b', revenue: 20 }], new Map([['b', 5.9]])), true)
assert.equal(shortOfStock([{ productId: 'a', revenue: 90 }, { productId: 'b', revenue: 10 }], new Map([['a', 10], ['b', 0]])), false, '小头缺货不挡')
assert.equal(shortOfStock([{ productId: 'a', revenue: 90 }], new Map()), false, '不知道库存不挡')
assert.equal(surelyLosing(3, { cost: 100, revenue: 250, orders: 25 }, { cost: 200, revenue: 800 }), true)
assert.equal(surelyLosing(3, { cost: 100, revenue: 250, orders: 8 }, { cost: 200, revenue: 800 }), false, '3 天才 8 单，7 天还在赚')
assert.equal(surelyLosing(3, { cost: 100, revenue: 250, orders: 8 }, { cost: 200, revenue: 500 }), true)
assert.equal(surelyLosing(0, { cost: 100, revenue: 1, orders: 90 }), false, '保本线算不出')

/* 加预算 */
const raise = run({ days: week(900_000, 4, 0.9) })!
assert.deepEqual([raise.actionType, raise.kind, raise.proposedBudget, raise.proposedRoasBid], ['budget', 'scale_up', '1200000', '5'])
assert.equal(run({ days: week(900_000, 3.4, 0.9) }), null, 'ROI 没到保本 1.15 倍')

/* 改回去 */
const done = { ...lower, status: 'executed', executedAt: now - 5 * DAY } as GmvMaxRecommendation
const changed = { ...campaign, roasBid: '4.5' }
const worse = week(50_000, 4.5, 0.05).map((item) => (item.date > day(5) ? { ...item, cost: 80_000, revenue: 80_000 * 2.5 } : item))
const back = run({ campaign: changed, history: [done], days: worse, lastChangeAt: now - 5 * DAY })!
assert.deepEqual([back.actionType, back.kind, back.currentRoasBid, back.proposedRoasBid, back.actionPayload?.revertOf], ['roi', 'scale_down', '4.5', '5', done.id])
assert.ok(run({ campaign: changed, history: [done], days: worse, breakEven: { roi: null, coverage: 0, missingProducts: [] }, fallbackBreakEven: 2.6 }), '真实线算不出时用软件的线判断改回去')
assert.equal(run({ campaign: { ...campaign, roasBid: '4.4' }, history: [done], days: worse }), null, '后来又改过就不动')
assert.notEqual(run({ campaign: changed, history: [done], days: week(50_000, 4.5, 0.05) })?.kind, 'scale_down', '没变差')
// 你撤销过放量（撤销记录沿用 scale_up）：之后变差也不能「改回去」成更低的目标 ROI
const undone = { ...done, id: 'undo', currentRoasBid: '4.5', proposedRoasBid: '5', executedAt: now - 5 * DAY } as GmvMaxRecommendation
assert.equal(run({ history: [undone, { ...done, executedAt: now - 6 * DAY }], days: worse })?.actionPayload?.revertOf, undefined, '撤销不算放量')
assert.equal(run({ campaign: changed, history: [{ ...done, executedAt: now - 3 * DAY }], days: worse })?.kind, undefined, '改完不满 3 个整天')

/* 真实保本线 */
assert.deepEqual(['2 đôi', '1 đôi', 'Bạc, 3 cặp', '925', 'A-67', '', '2 pairs'].map(packSize), [2, 1, 3, 1, 1, 1, 2])
const line = (i: number, patch: Partial<OrderRow> = {}): OrderRow => ({ shopKey: 's', orderId: String(i), skuId: 'k1', productId: 'p1', sellerSku: 'a-1', skuName: '1 đôi', date: '2026-12-01', quantity: 1, amount: 40_000, status: 130, ...patch })
const paid = (i: number, patch: Partial<SettlementRow> = {}): SettlementRow => ({ shopKey: 's', orderId: String(i), tradeType: 1, settled: true, settlement: 25_000, ...patch })
const lines = [...Array.from({ length: 16 }, (_, i) => line(i)), ...Array.from({ length: 4 }, (_, i) => line(100 + i, { status: 140 }))]
const unitCost = makeUnitCost({ productCosts: [{ productId: 'p1', storeId: 'st', campaignId: 'old', purchaseCost: '7782', updatedAt: 9 }, { productId: 'p1', storeId: 'st', purchaseCost: '8000', firstMileCost: '500', updatedAt: 1 }] as any, storeCosts: [], codeCosts: new Map([['B-1', 5000]]), storeOfShop: new Map([['s', 'st']]) })
const margins = productMargins({ lines, settlements: [...Array.from({ length: 16 }, (_, i) => paid(i)), paid(0, { tradeType: 9, settlement: -900_000 })], unitCost })
// 每件剩 25000 − 8000 − 500 = 16500；÷ 40000 ×（1 − 20%）= 0.33 → 保本 3.03
assert.equal(margins.get('p1')!.margin!.toFixed(4), '0.3300')
assert.equal(campaignBreakEven([{ productId: 'p1', revenue: 1 }], margins).roi!.toFixed(2), '3.03')
assert.equal(unitCost(line(1, { skuName: '2 đôi' })), 17_000)
// 「combo 2」整个就是规格名才算两份；后面带别的字的不猜
assert.deepEqual(['combo 2', ' COMBO 3 ', 'combo 2 món khác nhau', 'COMBO 3 DÂY TIÊU CHUẨN', 'combo', 'combo 0', 'combo 99', '#01'].map(packSize), [2, 3, 1, 1, 1, 1, 1, 1])
assert.equal(unitCost(line(1, { productId: 'p2', sellerSku: 'b-1' })), 5000)
assert.equal(unitCost(line(1, { productId: 'p2', sellerSku: 'x' })), null, '没填过进价')
assert.equal(productMargins({ lines, settlements: Array.from({ length: 9 }, (_, i) => paid(i)), unitCost }).get('p1')!.missing, 'orders')
assert.equal(productMargins({ lines: lines.map((item) => ({ ...item, productId: 'p9', sellerSku: '' })), settlements: Array.from({ length: 16 }, (_, i) => paid(i)), unitCost }).get('p9')!.missing, 'cost')
const table = new Map([['a', { margin: 0.5 }], ['b', { margin: 0.25 }], ['c', { margin: null }]]) as any
assert.equal(campaignBreakEven([{ productId: 'a', revenue: 50 }, { productId: 'b', revenue: 50 }], table).roi, 1 / 0.375)
assert.equal(campaignBreakEven([{ productId: 'a', revenue: 80 }, { productId: 'c', revenue: 20 }], table).roi, null, '两成算不出')
assert.equal(campaignBreakEven([], table).roi, null)
assert.equal(liveBreakEven([{ productId: 'a', revenue: 50 }, { productId: 'b', revenue: 45 }, { productId: 'c', revenue: 5 }], table).roi, 4, '直播取最难回本的那款')
assert.equal(liveBreakEven([{ productId: 'a', revenue: 50 }, { productId: 'c', revenue: 50 }], table).roi, null)

/* 停素材核对 */
const stop = { ...lower, id: 's1', actionType: 'creative', status: 'failed', writeAttempted: true, platformStateVerified: false, actionPayload: { operation: 'REMOVE', creativeId: 'v1' } } as GmvMaxRecommendation
assert.equal(needsCreativeCheck(stop), true)
assert.equal(needsCreativeCheck({ ...stop, writeAttempted: false }), false)
assert.equal(needsCreativeCheck({ ...stop, actionPayload: { operation: 'ROTATE', addCreativeId: 'v1', removeCreativeId: 'v2' } }), false)
const status = (patch: object) => ({ campaignId: 'c1', itemKey: 'v1', statDate: '2026-12-22', status: 'EXCLUDED', cost: 0, syncedAt: now, ...patch })
assert.equal(creativeActionLanded(stop, now - DAY, [status({}), status({ statDate: '2026-12-21', status: 'DELIVERING' })]), true, '看最新一天')
assert.equal(creativeActionLanded(stop, now - DAY, [status({ status: 'DELIVERING' })]), false)
assert.equal(creativeActionLanded(stop, now + 1, [status({})]), false, '写入之后还没同步过')
assert.equal(creativeActionLanded(stop, now - DAY, []), false)
// 停的前几天就没花费了：没有新日报，看停之后重新同步的旧日报
assert.equal(creativeActionLanded(stop, now - 5 * DAY, [status({ statDate: '2026-12-15', syncedAt: now })]), true)
assert.equal(creativeActionLanded(stop, now - 5 * DAY, [status({ product: 'a' }), status({ product: 'b', status: 'DELIVERING' })]), false, '一个商品下还没停')
const sent = Date.parse('2026-12-10T01:00:00Z')
const facts = { now: Date.parse('2026-12-23T07:00:00Z'), campaignDays: ['2026-12-12', '2026-12-13', '2026-12-14 00:00:00'], campaignOff: false }
const gone = status({ statDate: '2026-12-08', status: 'UNAVAILABLE', syncedAt: sent - DAY, cost: 9 })
assert.equal(creativeActionState(stop, sent, [status({ statDate: '2026-12-08', syncedAt: facts.now })], facts), 'landed')
assert.equal(creativeActionState(stop, sent, [gone], facts), 'idle', '计划在花钱，这条没花')
assert.equal(creativeActionState(stop, sent, [gone], { ...facts, campaignDays: [] }), 'unknown', '计划也没数，不敢说')
assert.equal(creativeActionState(stop, sent, [gone], { ...facts, campaignDays: [], campaignOff: true }), 'idle', '计划关了')
assert.equal(creativeActionState(stop, sent, [gone, status({ statDate: '2026-12-14', status: 'DELIVERING', cost: 500, syncedAt: facts.now })], facts), 'missed')
assert.equal(creativeActionState(stop, sent, [gone, status({ statDate: '2026-12-11', status: 'DELIVERING', cost: 500, syncedAt: sent + DAY })], { ...facts, now: sent + 2 * DAY }), 'unknown', '才两天')
assert.equal(creativeActionState({ ...stop, actionPayload: { operation: 'ADD', creativeId: 'v1' } }, sent, [status({ statDate: '2026-12-10', syncedAt: facts.now })], facts), 'missed', '恢复了还是排除')
assert.equal(sameCreatives({ creativeIds: ['v1', 'v2'] }, { creativeId: 'v2' }), true)
assert.equal(sameCreatives({ creativeId: 'v1' }, { creativeId: 'v3' }), false)

/* 开关计划：新接口没列出来或参数对不上就照旧 */
const status2 = (toolSchemas?: Record<string, unknown>) => buildStatusUpdateCalls({ toolSchemas, advertiserId: 'a', campaignId: 'c', operationStatus: 'DISABLE' })
const old = { tool: 'campaign_status_update', args: { advertiser_id: 'a', campaign_ids: ['c'], operation_status: 'DISABLE' } }
assert.deepEqual(status2(), [old])
assert.deepEqual(status2({ campaign_status_update: {}, campaign_gmv_max_status_update: { properties: { something: {} } } }), [old])
const props = { advertiser_id: {}, campaign_ids: {}, operation_status: {} }
assert.deepEqual(status2({ campaign_status_update: {}, campaign_gmv_max_status_update: { properties: props } }), [{ tool: 'campaign_gmv_max_status_update', args: old.args }, old])
assert.equal(status2({ campaign_gmv_max_status_update: { properties: props } }).length, 1, '旧的已经下线就只用新的')
assert.equal(status2({ campaign_status_update: {}, campaign_gmv_max_status_update: { properties: props, required: ['store_id'] } }).length, 1, '有我们不知道的必填项')
assert.equal(isExplicitRejection(new Error('TikTok MCP tool failed: x (code=40002, bad)')), true)
assert.equal(isExplicitRejection(new Error('Request timed out')), false)
assert.equal(isParameterRejection(new Error('failed: x (code=50000, busy)')), false)

/* 店长卡片：证据用真实保本线，改回去有自己的说法，已排除素材的旧建议不出 */
const guard = { complete: true, breakEvenRoi: '1.7', contributionMarginRate: '0.58' } as any
const cards = (recommendations: GmvMaxRecommendation[]) => candidatesFromGmv({ recommendations, campaigns: [{ ...campaign, name: '甲' }], settings: AI_MANAGER_DEFAULTS, now })
const card = cards([{ ...lower, profitGuard: guard }]).candidates[0]!
assert.deepEqual([card.tool, card.title, card.change?.from, card.change?.to, card.forceApprove], ['ads_scale_up', '降低目标 ROI 放量「甲」', '5', '4.5', false])
assert.match(card.reason, /保本 ROI 3[，。]/)
assert.equal(AI_MANAGER_DEFAULTS.permissions.ads_scale_up, 'approve', '默认要你批准')
assert.equal(cards([{ ...back, profitGuard: guard }]).candidates[0]!.title, '目标 ROI 改回去「甲」')
assert.equal(cards([{ ...lower, profitGuard: guard, evidence: { ...lower.evidence, settlementBreakEven: '6' } }]).blocked.length, 1, '真实利润率低于底线就拦')
const badVideo = cards([{ ...stop, status: 'pending', reason: 'low', evidence: { ...stop.evidence, totalOrders: '5', averageBudgetUtilization: '0' } }]).candidates[0]!
assert.equal(badVideo.title, '停掉亏钱的素材「甲」')
assert.doesNotMatch(badVideo.reason, /预算用了|目标 ROI/)
assert.equal(cards([{ ...stop, status: 'pending', reason: 'Creative is on the campaign exclusion list.' }]).candidates.length, 0)
assert.equal(cards([{ ...stop, status: 'pending', reason: 'Creative is on the exclusion list but has not stopped yet.' }]).candidates.length, 1)

console.log('gmv max growth suggestion smoke passed')
