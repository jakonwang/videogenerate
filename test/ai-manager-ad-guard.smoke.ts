import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AI_MANAGER_CAPS_DEFAULTS } from '../src/shared/aiManagerCaps'
import { buildAdActionFacts, checkAdAction, clampRaise, countBelowBreakEvenDays, localDay, possibleExtraSpend, type AdActionFacts } from '../src/main/modules/ai-manager/adGuard'
import { applyConservativeOverride, blocksNewSuggestion, buildCampaignUpdateArgs } from '../src/main/modules/tiktok-gmv-max/changeSafety'
import { pickCampaignSuggestion, suggestionFromDiagnosis } from '../src/main/modules/tiktok-gmv-max/diagnosisSuggestion'
import type { GmvMaxRecommendation } from '../src/main/modules/tiktok-gmv-max/types'

const DAY = 86_400_000
const now = Date.parse('2026-12-23T03:00:00Z')
const caps = { ...AI_MANAGER_CAPS_DEFAULTS.ads, maxDailySpend: 2_000_000 }
const up: AdActionFacts = {
  kind: 'budget_up', campaignId: 'c1', from: 1_000_000, to: 1_200_000, currency: 'VND', roi7d: 4, breakEvenRoi: 2, orders7d: 30,
  spend7d: 700_000, accountSpend7d: 7_000_000, accountAvgDailySpend: 1_000_000, todaySpend: 300_000, raisedTodayTotal: 0,
  lastChangeAt: now - 5 * DAY, belowBreakEvenDays: 0, dataThrough: '2026-12-22', today: '2026-12-23', marginKnown: true,
}
const roiDown: AdActionFacts = { ...up, kind: 'roi_down', from: 5, to: 4.5 }
const cut: AdActionFacts = { ...up, kind: 'budget_down', from: 1_000_000, to: 800_000, roi7d: 1.5, belowBreakEvenDays: 3 }
const run = (facts: AdActionFacts, patch: Partial<AdActionFacts> = {}, cap: Partial<typeof caps> = {}, stale = 1) => {
  const result = checkAdAction({ ...facts, ...patch }, { ...caps, ...cap }, stale, now)
  assert.match(result.reason, /\d/, `理由要带数字：${result.reason}`)
  assert.ok(!result.reason.includes('NaN'), result.reason)
  return result.verdict
}

/* 放量 */
assert.equal(run(up), 'auto')
assert.equal(run(roiDown), 'auto')
assert.equal(run(up, { lastChangeAt: null }), 'auto', '从没改过不用等冷却')
for (const facts of [up, roiDown]) {
  assert.equal(run(facts, { marginKnown: false }), 'ask')
  assert.equal(run(facts, { breakEvenRoi: null }), 'ask')
  assert.equal(run(facts, { breakEvenRoi: 0 }), 'ask')
  assert.equal(run(facts, { roi7d: null }), 'ask')
  assert.equal(run(facts, { roi7d: 2.3 }), 'auto', '刚好 1.15 倍算够')
  assert.equal(run(facts, { roi7d: 2.29 }), 'ask')
  assert.equal(run(facts, { roi7d: 1.9 }), 'block')
  assert.equal(run(facts, { orders7d: 10 }), 'auto')
  assert.equal(run(facts, { orders7d: 9 }), 'ask')
  assert.equal(run(facts, { lastChangeAt: now - 3 * DAY }), 'auto')
  assert.equal(run(facts, { lastChangeAt: now - 3 * DAY + 1 }), 'ask')
  assert.equal(run(facts, { lastChangeAt: now + DAY }), 'ask')
  assert.equal(run(facts, {}, { maxDailySpend: 0 }), 'ask')
  assert.equal(run(facts, { todaySpend: null }), 'ask', '今天花费不知道就不放量')
  assert.equal(run(facts, { todaySpend: 2_000_001 }), 'ask')
}
assert.equal(run(up, { to: 1_200_001 }), 'ask', '超过 20%')
assert.equal(run(up, { to: 1_250_000 }, { maxRaisePct: 30 }), 'auto')
assert.equal(run(up, { to: 900_000 }), 'ask', '方向不对')
assert.equal(run(roiDown, { to: 4.4 }), 'ask', '目标 ROI 一次最多降 10%')
assert.equal(run(roiDown, { to: 4.4 }, { maxRaisePct: 30 }), 'ask', '上限调大也还是 10%')
assert.equal(run(roiDown, { to: 4.7 }, { maxRaisePct: 5 }), 'ask')
assert.equal(run(roiDown, { from: 2.5, to: 2.3 }), 'auto', '刚好保本 1.15 倍')
assert.equal(run(roiDown, { from: 2.5, to: 2.29 }), 'block')
// 按结算算的真实保本线更高：放量按它，算不出就不放量；收紧仍按原来那条才自动
assert.equal(run(up, { settlementBreakEven: 3 }), 'auto')
assert.equal(run(up, { settlementBreakEven: 3.6 }), 'ask')
assert.equal(run(up, { settlementBreakEven: 4.1 }), 'block')
assert.equal(run(up, { settlementBreakEven: null }), 'ask')
assert.equal(run(roiDown, { settlementBreakEven: 4 }), 'ask')
assert.equal(run(roiDown, { settlementBreakEven: 3.45, from: 4.2, to: 3.9 }), 'block', '目标降到真实保本 1.15 倍以下')
assert.equal(run(cut, { roi7d: 2.5, settlementBreakEven: 3 }), 'ask', '两条线之间：要你点头')
assert.equal(run(cut, { roi7d: 3.2, settlementBreakEven: 3 }), 'block')
assert.equal(run(cut, { settlementBreakEven: null }), 'auto')
// 上限：日均 + 今天已加 + 这次全额
assert.equal(run(up, { raisedTodayTotal: 800_000 }), 'auto')
assert.equal(run(up, { raisedTodayTotal: 800_001 }), 'ask')
assert.equal(possibleExtraSpend(up), 200_000)
assert.equal(possibleExtraSpend(roiDown), 100_000)
// TikTok 自己会再加预算：加 20 万最多可能多花 120 万
assert.equal(possibleExtraSpend({ ...up, autoBudgetMultiple: 6 }), 1_200_000)
assert.equal(run(up, { autoBudgetMultiple: 5 }), 'auto')
assert.equal(run(up, { autoBudgetMultiple: 6 }), 'ask')
assert.equal(run(up, { autoBudgetMultiple: Number.NaN }), 'ask')
assert.equal(possibleExtraSpend(cut), 0)
assert.equal(run(roiDown, { raisedTodayTotal: 900_001 }), 'ask')

/* 收紧 */
const roiUp: AdActionFacts = { ...cut, kind: 'roi_up', from: 2, to: 2.5 }
const pause: AdActionFacts = { ...cut, kind: 'pause', from: 1, to: 0 }
for (const facts of [cut, roiUp, pause]) {
  assert.equal(run(facts), 'auto')
  assert.equal(run(facts, { roi7d: 2 }), 'block', '还在赚钱')
  assert.equal(run(facts, { belowBreakEvenDays: 2 }), 'ask')
  assert.equal(run(facts, { orders7d: 9 }), 'ask')
  assert.equal(run(facts, { spend7d: 1_400_000 }), 'ask', '主力计划')
  assert.equal(run(facts, { spend7d: 1_399_000 }), 'auto')
  assert.equal(run(facts, { accountSpend7d: 0 }), 'ask')
  assert.equal(run(facts, { lastChangeAt: now - DAY }), 'ask')
  assert.equal(run(facts, { marginKnown: false }), 'ask')
  assert.equal(run(facts, {}, { maxDailySpend: 0 }), 'auto', '收紧不看花费上限')
  assert.equal(run(facts, { todaySpend: null }), 'auto')
}
assert.equal(run(roiUp, { to: 1.8 }), 'ask')
assert.equal(run(roiUp, { settlementBreakEven: 9 }), 'ask', '目标是照更高的结算线定的，提得更多，要你点头')
assert.equal(run({ ...cut, kind: 'creative_stop', from: 1, to: 0 }), 'ask')
assert.equal(run(up, { kind: 'whatever' as any }), 'ask')

/* 缺数、负数、币种、数据落后：都不能通过 */
for (const facts of [up, roiDown, cut, roiUp, pause]) {
  for (const key of ['from', 'to', 'orders7d', 'spend7d', 'accountSpend7d', 'accountAvgDailySpend', 'raisedTodayTotal', 'belowBreakEvenDays'] as const) {
    for (const value of [Number.NaN, -1, undefined, null, Infinity]) assert.equal(run(facts, { [key]: value } as any), 'ask', `${facts.kind}.${key}=${value}`)
  }
  for (const value of [Number.NaN, -1, undefined]) {
    for (const key of ['roi7d', 'breakEvenRoi', 'todaySpend', 'lastChangeAt']) assert.equal(run(facts, { [key]: value } as any), 'ask', `${facts.kind}.${key}`)
  }
  for (const currency of ['', '越南盾', undefined]) assert.equal(run(facts, { currency } as any), 'ask')
  assert.equal(run(facts, { campaignId: '' }), 'ask')
  assert.equal(run(facts, { dataThrough: '' }), 'ask')
  assert.equal(run(facts, { dataThrough: '2026-12-23' }), 'ask')
  assert.equal(run(facts, { dataThrough: '2026-12-21' }), 'ask')
  assert.equal(run(facts, { dataThrough: '2026-12-21' }, {}, 2), 'auto')
  assert.equal(run(facts, { dataThrough: '2026-12-20' }, {}, 2), 'ask')
  assert.equal(run(facts, {}, {}, Number.NaN), 'ask')
  assert.equal(run(facts, {}, { minOrders: Number.NaN }), 'ask')
}

/* 压小幅度 */
assert.equal(clampRaise(1_000_000, 1_300_000, 20), 1_200_000)
assert.equal(clampRaise(1_000_000, 1_100_000, 20), 1_100_000)
assert.equal(clampRaise(5, 4, 10), 4.5)
assert.equal(clampRaise(4.7, 4, 10), 4.3)
assert.equal(clampRaise(4.7, 4.5, 10), 4.5)
assert.equal(clampRaise(20, 30, 20), 24)
assert.equal(clampRaise(Number.NaN, 4, 10), Number.NaN)
assert.equal(clampRaise(5, 4, Number.NaN), 5)

const rec = (patch: Partial<GmvMaxRecommendation> = {}) => ({
  id: 'r1', campaignId: 'c1', bindingId: 'b1', kind: 'scale_up', actionType: 'budget', status: 'pending', risk: 'low', preset: 'roi_guard',
  currentBudget: '1000000', proposedBudget: '1300000', currentRoasBid: '5', proposedRoasBid: '5', reason: 'x', actionPayload: { budget: '1300000', roasBid: '5' },
  evidence: { averageBudgetUtilization: '0.9' }, autoExecutable: false, idempotencyKey: 'k', createdAt: now, updatedAt: now, ...patch,
}) as GmvMaxRecommendation
const smaller = applyConservativeOverride(rec(), { budget: 1_200_000 })
assert.equal(smaller.proposedBudget, '1200000')
assert.equal(smaller.actionPayload?.budget, '1200000')
assert.equal(applyConservativeOverride(rec()).proposedBudget, '1300000')
for (const budget of [1_300_001, 1_000_000, 900_000, 0, -1, Number.NaN]) assert.throws(() => applyConservativeOverride(rec(), { budget }), /NOT_CONSERVATIVE/)
assert.throws(() => applyConservativeOverride(rec(), { roasBid: 4.9 }), /NOT_CONSERVATIVE/, '建议没动的那项不能趁机改')
assert.equal(applyConservativeOverride(rec({ actionType: 'roi', proposedBudget: '1000000', proposedRoasBid: '4' }), { roasBid: 4.5 }).proposedRoasBid, '4.5')
assert.throws(() => applyConservativeOverride(rec({ actionType: 'status' }), { budget: 1_100_000 }), /UNSUPPORTED/)

/* 只发真要改的那一项 */
const args = { advertiserId: 'a', campaignId: 'c', currentBudget: '1000000', proposedBudget: '1000000', currentRoasBid: '5', proposedRoasBid: '4.5' }
assert.deepEqual(buildCampaignUpdateArgs(args), { advertiser_id: 'a', campaign_id: 'c', roas_bid: 4.5 })
assert.deepEqual(buildCampaignUpdateArgs({ ...args, proposedRoasBid: '5.0', proposedBudget: '1100000' }), { advertiser_id: 'a', campaign_id: 'c', budget: 1_100_000 })
assert.throws(() => buildCampaignUpdateArgs({ ...args, proposedRoasBid: '5' }), /NO_CHANGE/)
assert.throws(() => buildCampaignUpdateArgs({ ...args, proposedRoasBid: '0' }), /INVALID/)

/* 旧建议不再永远挡着新的 */
assert.equal(blocksNewSuggestion(rec({ createdAt: now - DAY }), now), true)
assert.equal(blocksNewSuggestion(rec({ createdAt: now - 4 * DAY }), now), false)
assert.equal(blocksNewSuggestion(rec({ actionType: 'creative' }), now), false)
assert.equal(blocksNewSuggestion(rec({ status: 'executing', actionType: 'creative' }), now), true)
assert.equal(blocksNewSuggestion(rec({ status: 'failed' }), now), false)
assert.equal(blocksNewSuggestion(rec({ status: 'failed', writeAttempted: true, platformStateVerified: false }), now), true)
assert.equal(blocksNewSuggestion(rec({ status: 'executed' }), now), false)

/* 诊断变成建议 */
const suggest = (action: any, code = 'underspend', campaign: any = {}) => suggestionFromDiagnosis({
  campaign: { id: 'c1', bindingId: 'b1', budget: '6000000', roasBid: '4.7', operationStatus: 'ENABLE', ...campaign } as any,
  diagnosis: { code, action, params: {}, window: { days: 7, orders: 40, avgUtilization: 0.02 }, lines: { breakEvenRoi: 2, recommendedTargetRoi: 2.3, targetRoi: 4.7, actualRoi7d: 4.6 } } as any,
  policy: { preset: 'roi_guard' }, startDate: '2026-12-16', endDate: '2026-12-22', now,
})
const lower = suggest({ kind: 'lower_roi', from: 4.7, to: 4.23, timing: 'now' })!
assert.deepEqual([lower.actionType, lower.kind, lower.proposedRoasBid, lower.proposedBudget, lower.shadow, lower.autoExecutable], ['roi', 'scale_up', '4.3', '6000000', true, false])
assert.equal(suggest({ kind: 'raise_roi', to: 5.01 }, 'losing')!.proposedRoasBid, '5.1')
assert.equal(suggest({ kind: 'raise_budget', to: 7_800_000 }, 'scale')!.actionType, 'budget')
assert.equal(suggest({ kind: 'review_offer' }, 'losing')!.actionPayload?.operationStatus, 'DISABLE')
assert.equal(suggest({ kind: 'fix_creatives' }, 'creatives'), null)
assert.equal(suggest({ kind: 'lower_roi', to: 4.23 }, 'underspend', { roasBid: '' }), null)
const uselessCut = rec({ kind: 'scale_down', evidence: { averageBudgetUtilization: '0.02' } as any })
assert.equal(pickCampaignSuggestion(uselessCut, null), null)
assert.equal(pickCampaignSuggestion(uselessCut, lower), lower)
assert.ok(pickCampaignSuggestion(rec({ kind: 'scale_down' }), null))

/* 日期 */
assert.equal(localDay('Asia/Ho_Chi_Minh', Date.parse('2026-12-22T17:30:00Z')), '2026-12-23')
assert.equal(localDay('America/Los_Angeles', Date.parse('2026-12-23T03:00:00Z')), '2026-12-22')
assert.equal(localDay('火星', now), '')
assert.equal(localDay(undefined, now), '')
const losing = Array.from({ length: 12 }, (_, i) => ({ date: new Date(Date.parse('2026-12-11') + i * DAY).toISOString().slice(0, 10), cost: 100, revenue: i < 6 ? 400 : 50, orders: 2 }))
const streak = countBelowBreakEvenDays(losing, '2026-12-22', 2)
assert.equal(streak, 2, '更早一天的 7 日 ROI 刚好等于保本，不算低于')
assert.equal(countBelowBreakEvenDays(losing, '2026-12-23', 2), 0, '那天没数就不能算')
assert.equal(countBelowBreakEvenDays(losing, '2026-12-22', null), 0)

/* 取数：用临时库 */
async function database() {
  const root = mkdtempSync(join(tmpdir(), 'ad-guard-'))
  process.env.VIDEOGENERATE_USER_DATA_DIR = root
  process.env.VIDEOGENERATE_DATA_DIR = root
  const { gmvMaxRepo } = await import('../src/main/modules/tiktok-gmv-max/sqlite')
  // 越南 12-23 00:30：UTC 还是 12-22
  const at = Date.parse('2026-12-22T17:30:00Z')
  const binding = (id: string, storeId: string, currency: string, timezone = 'Asia/Ho_Chi_Minh') => gmvMaxRepo.saveBinding({ id, connectionId: 'x', advertiserId: `a-${id}`, advertiserName: id, storeId, storeName: storeId, currency, timezone, campaignType: 'PRODUCT', active: true, updatedAt: at })
  const campaign = (id: string, bindingId: string, storeId: string) => gmvMaxRepo.saveCampaign({ id, bindingId, advertiserId: `a-${bindingId}`, storeId, name: id, campaignType: 'PRODUCT', operationStatus: 'ENABLE', budget: '1000000', roasBid: '5', promotionDaysEnabled: false, lastSyncedAt: at, raw: { campaign: { modify_time: '2026-12-01 09:24:41', item_group_ids: ['p1'] } } } as any)
  const metric = (id: string, bindingId: string, date: string, cost: string, syncedAt = at) => gmvMaxRepo.saveMetric({ id: `${id}-${date}`, campaignId: id, advertiserId: `a-${bindingId}`, storeId: 's1', campaignType: 'PRODUCT', statDate: `${date} 00:00:00`, cost, grossRevenue: String(Number(cost) * 4), roi: '4', orders: '5', budgetUtilization: '0.1', raw: {}, syncedAt } as any)
  binding('b1', 's1', 'VND')
  campaign('c1', 'b1', 's1')
  campaign('c2', 'b1', 's1')
  // 12-10 是七天以外的，中间断了几天：不能拿它凑「最后 7 条」
  metric('c1', 'b1', '2026-12-10', '999999')
  for (let i = 18; i <= 22; i += 1) { metric('c1', 'b1', `2026-12-${i}`, '1000'); metric('c2', 'b1', `2026-12-${i}`, '3000') }
  gmvMaxRepo.saveStoreCost({ id: 'sc', connectionId: 'x', advertiserId: 'a-b1', storeId: 's1', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', purchaseCost: '100', firstMileCost: '0', lastMileCost: '0', warehousingCost: '0', platformCommissionRate: '0.3', creatorCommissionRate: '0', expectedReturnRate: '0', returnLossRate: '0', updatedAt: at } as any)
  gmvMaxRepo.saveRecommendation(rec({ id: 'ok', currentRoasBid: '5', proposedRoasBid: '4.5', proposedBudget: '1000000', actionType: 'roi' }))

  const facts = (await buildAdActionFacts('ok', at, 123))!
  assert.deepEqual([facts.kind, facts.from, facts.to, facts.currency, facts.today, facts.dataThrough], ['roi_down', 5, 4.5, 'VND', '2026-12-23', '2026-12-22'])
  assert.equal(facts.spend7d, 5000, '只算日历上的近 7 天')
  assert.equal(facts.accountSpend7d, 20_000)
  assert.equal(facts.accountAvgDailySpend, 4000)
  assert.equal(facts.roi7d, 4)
  assert.equal(facts.orders7d, 25)
  assert.equal(facts.raisedTodayTotal, 123)
  assert.equal(facts.todaySpend, null, '今天没有新数')
  assert.equal(facts.autoBudgetMultiple, 1)
  const c1 = gmvMaxRepo.listCampaigns().find((item) => item.id === 'c1')!
  const auto = (auto_budget: any) => gmvMaxRepo.saveCampaign({ ...c1, raw: { campaign: { ...(c1.raw as any).campaign, budget: 1_000_000, auto_budget_enabled: true, auto_budget } } } as any)
  auto({ maximum_budget: 6_000_000 })
  assert.equal((await buildAdActionFacts('ok', at, 0))!.autoBudgetMultiple, 6)
  auto({})
  assert.ok(Number.isNaN((await buildAdActionFacts('ok', at, 0))!.autoBudgetMultiple))
  gmvMaxRepo.saveCampaign(c1)
  assert.equal(facts.lastChangeAt, Date.parse('2026-12-01T09:24:41Z'), 'TikTok 上的修改时间')

  const sample = (id: string, sampledAt: number, cost: string) => gmvMaxRepo.saveRealtimeSample({ id: `${id}-${sampledAt}`, campaignId: id, statDate: '2026-12-23 00:00:00', localDate: '2026-12-23', cost, cumulativeCost: cost, orders: '0', grossRevenue: '0', syncedAt: sampledAt, sampledAt } as any)
  sample('c1', at - 60_000, '10')
  assert.equal((await buildAdActionFacts('ok', at, 0))!.todaySpend, null, '少一个计划的数就当不知道')
  sample('c2', at - 60_000, '20')
  assert.equal((await buildAdActionFacts('ok', at, 0))!.todaySpend, 30)
  assert.equal((await buildAdActionFacts('ok', at + 3 * 3_600_000, 0))!.todaySpend, null, '太久没更新')

  // 人工记录、软件改过、日报里目标 ROI 变了
  const { recordV2Change } = await import('../src/main/modules/tiktok-gmv-max/v2Workspace')
  recordV2Change({ campaignId: 'c1', kind: 'roi', at: at - 10 * DAY })
  assert.equal((await buildAdActionFacts('ok', at, 0))!.lastChangeAt, at - 10 * DAY)
  gmvMaxRepo.saveRecommendation(rec({ id: 'done', status: 'executed', actionType: 'budget', executedAt: at - 5 * DAY }))
  assert.equal((await buildAdActionFacts('ok', at, 0))!.lastChangeAt, at - 5 * DAY)
  for (const [day, bid] of [['2026-12-20', '6'], ['2026-12-21', '5']] as const) gmvMaxRepo.saveMetric({ ...gmvMaxRepo.listMetricsRange(day, day, ['c1'])[0]!, raw: { metrics: { roas_bid: bid } } } as any)
  assert.equal((await buildAdActionFacts('ok', at, 0))!.lastChangeAt, Date.parse('2026-12-22T00:00:00Z'))

  // 当天没过完就同步的那行不算完整的一天
  metric('c1', 'b1', '2026-12-22', '1000', Date.parse('2026-12-22T10:00:00Z'))
  assert.equal((await buildAdActionFacts('ok', at, 0))!.dataThrough, '2026-12-21')
  metric('c1', 'b1', '2026-12-22', '1000')
  // 缺花费不能当 0
  metric('c1', 'b1', '2026-12-19', '')
  assert.ok(Number.isNaN((await buildAdActionFacts('ok', at, 0))!.spend7d))
  metric('c1', 'b1', '2026-12-19', '1000')

  // 计划现值和建议不一样、两样一起动、开计划、不存在：都不给数
  gmvMaxRepo.saveRecommendation(rec({ id: 'old', currentBudget: '900000' }))
  gmvMaxRepo.saveRecommendation(rec({ id: 'both', proposedRoasBid: '4.5' }))
  gmvMaxRepo.saveRecommendation(rec({ id: 'enable', actionType: 'status', actionPayload: { operationStatus: 'ENABLE' } }))
  for (const id of ['old', 'both', 'enable', 'none']) assert.equal(await buildAdActionFacts(id, at, 0), null, id)
  gmvMaxRepo.saveRecommendation(rec({ id: 'stop', actionType: 'status', actionPayload: { operationStatus: 'DISABLE' } }))
  assert.equal((await buildAdActionFacts('stop', at, 0))!.kind, 'pause')

  // 另一家店停了同步：合计偏小，数据日期按最旧的算
  binding('b2', 's2', 'VND')
  campaign('c3', 'b2', 's2')
  metric('c3', 'b2', '2026-12-19', '500')
  assert.equal((await buildAdActionFacts('ok', at, 0))!.dataThrough, '2026-12-19')
  metric('c3', 'b2', '2026-12-22', '500')
  assert.equal((await buildAdActionFacts('ok', at, 0))!.dataThrough, '2026-12-22')
  // 另一家店是别的币种：不能直接相加
  binding('b2', 's2', 'USD')
  assert.equal((await buildAdActionFacts('ok', at, 0))!.currency, '')
  binding('b2', 's2', '')
  assert.equal((await buildAdActionFacts('ok', at, 0))!.currency, '')
  try { rmSync(root, { recursive: true, force: true }) } catch { /* 库还开着，系统自己会清 */ }
}

void database().then(() => console.log('ai-manager-ad-guard smoke passed')).catch((error) => { console.error(error); process.exit(1) })
