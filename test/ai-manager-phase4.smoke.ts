import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

const DAY = 86_400_000

/** AI 店长四期：经营看板（商品四类、素材变弱、健康分）、提议依据、做完 7 天核对效果 */
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-ai-manager-p4-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const ins = await import('../src/main/modules/ai-manager/insights')
    const cand = await import('../src/main/modules/ai-manager/candidates')

    // 1. 商品四类：有成本看保本线，没成本和全店平均比；花费按中位数分
    const days = ['2026-12-01', '2026-12-02']
    const row = (productId: string, cost: number, revenue: number) => ({ productId, statDay: '2026-12-02', cost, revenue, orders: 1, creatives: 2 })
    const board = ins.productBoard({
      rows: [row('A', 1000, 5000), row('B', 100, 500), row('C', 900, 1000), row('D', 50, 40)],
      days,
      margins: new Map([['A', { marginRate: 0.5 }], ['C', { marginRate: 0.5 }]]),
      names: new Map([['A', '珍珠耳环']]),
      images: new Map([['A', { name: '', imageUrl: 'https://img/a.jpg' }]]),
      plans: new Map([['C', '降低日预算「C 计划」']]),
    })
    const q = Object.fromEntries(board.products.map((item) => [item.productId, item.quadrant]))
    assert.deepEqual(q, { A: 'scale', C: 'fix', B: 'keep', D: 'stop' })
    assert.deepEqual(board.quadrants, { scale: 1, keep: 1, fix: 1, stop: 1 })
    const a = board.products.find((item) => item.productId === 'A')!
    assert.equal(a.name, '珍珠耳环')
    assert.equal(a.imageUrl, 'https://img/a.jpg')
    assert.equal(a.breakEvenRoi, 2)
    assert.deepEqual(a.trend, [0, 5000])
    assert.equal(board.products.find((item) => item.productId === 'C')!.plan, '降低日预算「C 计划」')
    assert.equal(board.products.find((item) => item.productId === 'C')!.planFromProposal, true)

    // 2. 素材变弱：投了 5 天以上、点击率掉四成 → 变弱；有替补的标上
    const creativeRows = [] as Array<{ creativeId: string; productId: string; statDay: string; cost: number; revenue: number; ctr: number; creativeName: string }>
    const ctrs = [0.031, 0.03, 0.029, 0.02, 0.016, 0.014, 0.013]
    ctrs.forEach((ctr, index) => creativeRows.push({ creativeId: '7100000000000000001', productId: 'A', statDay: `2026-12-0${index + 1}`, cost: 100, revenue: 200, ctr, creativeName: '上耳特写 #12' }))
    creativeRows.push({ creativeId: '7100000000000000002', productId: 'B', statDay: '2026-12-06', cost: 50, revenue: 80, ctr: 0.02, creativeName: '' })
    creativeRows.push({ creativeId: '7100000000000000002', productId: 'B', statDay: '2026-12-07', cost: 60, revenue: 120, ctr: 0.03, creativeName: '' })
    creativeRows.push({ creativeId: '7100000000000000003', productId: 'B', statDay: '2026-11-25', cost: 60, revenue: 120, ctr: 0.03, creativeName: '早就不投了' })
    const creatives = ins.creativeBoard({ rows: creativeRows, dataThrough: '2026-12-07', names: new Map(), images: new Map(), replaced: new Set(['7100000000000000001']), replacedProducts: new Set() })
    assert.equal(creatives.live, 2, '最近 3 天没花费的不算在投')
    assert.equal(creatives.fatigued, 1)
    assert.equal(creatives.replaced, 1)
    assert.equal(creatives.creatives[0]!.status, 'fatigue')
    assert.equal(creatives.creatives[0]!.ctrFrom, 3, '小数点击率换成百分比')
    assert.equal(creatives.creatives[1]!.status, 'hot')

    // 3. 健康分：算得出的项取平均
    const health = ins.computeHealth({
      plan: { status: 'on_track' } as any,
      stats: { recent: { gmv: 3000, cost: 1000, from: '', to: '' }, adIssue: null, adSource: 'campaign' },
      profit: { coverage: 0.5 } as any,
      breakEvenRoi: 2,
      live: 4,
      fatigued: 1,
      publishDays: null,
    })
    assert.deepEqual(health.parts.map((item) => item.score), [85, 100, 75, null, 65])
    assert.equal(health.score, 81)

    // 4. 核对效果：止损看利润变好没有；算不出利润就看 ROI
    const stop = ins.evaluateOutcome({ tool: 'ads_stop_loss', before: { revenue: 700, cost: 700 }, after: { revenue: 500, cost: 300 }, margin: 0.5, now: 1 })!
    assert.equal(stop.verdict, 'hit')
    assert.equal(stop.gained, 300, '(250 − 300) − (350 − 700)')
    assert.equal(stop.text, 'ROI 1 → 1.67')
    const variant = ins.evaluateOutcome({ tool: 'variants', before: { revenue: 700, cost: 100 }, after: { revenue: 700, cost: 120 }, margin: null, now: 1 })!
    assert.equal(variant.verdict, 'miss')
    assert.equal(variant.gained, null)
    assert.equal(ins.evaluateOutcome({ tool: 'variants', before: { revenue: 0, cost: 0 }, after: { revenue: 0, cost: 0 }, margin: null, now: 1 }), null)

    // 5. GMV MAX 建议的依据：近几天 ROI vs 保本，改预算估每天少亏多少
    const evidence = cand.gmvEvidence({
      kind: 'scale_down', actionType: 'budget', currentBudget: '800', proposedBudget: '560',
      evidence: { consecutiveDays: 3, averageRoi: '1.2', totalOrders: '4' },
      profitGuard: { breakEvenRoi: '2' },
    } as any, true)
    assert.deepEqual(evidence.metrics, [{ label: '近 3 天 ROI', value: '1.2', tone: 'bad' }, { label: '保本 ROI（估算）', value: '2' }, { label: '出单', value: '4' }])
    assert.deepEqual(evidence.impact, { label: '预计每天少亏', value: '96', tone: 'good' }, '(560 − 800) × (1.2 ÷ 2 − 1)')
    assert.equal(evidence.confidence, 3)

    // 6. 整条链路：提议带依据和商品图 → 批准 → 满 7 天自动核对 → 看板里看得到
    const { aiManager, setAiManagerTestDependencies } = await import('../src/main/modules/ai-manager/service')
    let now = new Date(2026, 11, 3, 10, 0, 0).getTime()
    let dataThrough = '2026-12-02'
    const rec = {
      id: 'down1', campaignId: 'cmp1', bindingId: 'b', kind: 'scale_down', actionType: 'budget', status: 'pending', risk: 'low', preset: 'balanced',
      currentBudget: '800', proposedBudget: '560', currentRoasBid: '2', proposedRoasBid: '2', reason: 'x',
      evidence: { startDate: '', endDate: '', metricIds: [], consecutiveDays: 3, totalOrders: '4', averageRoi: '1.2', averageBudgetUtilization: '0.9', targetRoi: '2', dataFreshness: 'complete' },
      profitGuard: { complete: true, contributionMarginRate: '0.5', breakEvenRoi: '2', effectiveRoiFloor: '2' },
      reversible: true, rollbackPayload: { budget: '800' }, autoExecutable: false, idempotencyKey: 'down1', createdAt: now - 3600_000, updatedAt: now,
    }
    const ranges: Array<[string, string, string]> = []
    setAiManagerTestDependencies({
      now: () => now,
      autopilotSettings: async () => ({ enabled: true, hour: 9, maxTasksPerDay: 2, mode: 'auto', includePublish: true }),
      autopilotProposals: async () => [],
      gmv: () => ({ recommendations: [rec as any], campaigns: [{ id: 'cmp1', name: '珍珠耳环 · 越南' } as any] }),
      adTotals: () => ({ gmv: 6000, cost: 2000, adSource: 'campaign' as const, dataThrough, currency: 'VND', recent: { gmv: 6000, cost: 2000, from: '2026-11-26', to: dataThrough }, adIssue: null }),
      adConnection: () => 'none',
      approveGmv: async () => ({ status: 'executed' }),
      complete: async () => { throw new Error('不用大模型') },
      profitRows: () => [{ productId: 'A', revenue: 6000, cost: 2000 }],
      margins: (ids) => new Map(ids.filter((id) => id === 'A').map((id) => [id, { marginRate: 0.5 }])),
      productNames: async () => new Map([['A', '珍珠耳环']]),
      productDaily: () => [row('A', 2000, 6000)],
      creativeDaily: () => [],
      ownVideos: async () => null,
      productImages: (ids) => new Map(ids.map((id) => [id, { name: '', imageUrl: `https://img/${id}.jpg` }])),
      localProducts: async () => new Map(),
      reviewPending: async () => 3,
      publishTasks: async () => [],
      publishDrafts: async () => [],
      campaignRange: (id, from, to) => { ranges.push([id, from, to]); return from < '2026-12-03' ? { revenue: 700, cost: 700 } : { revenue: 600, cost: 300 } },
    })
    await aiManager.saveSettings({ enabled: true, mode: 'auto', useAi: false })
    await aiManager.run('manual')
    let state = await aiManager.state()
    const proposal = state.pending.find((item) => item.tool === 'ads_stop_loss')!
    assert.deepEqual(proposal.evidence!.impact, { label: '预计每天少亏', value: '96', tone: 'good' })
    assert.ok(!('target' in proposal), '核对用的目标不发给界面')
    const cost = state.pending.find((item) => item.tool === 'reminder')
    assert.equal(cost, undefined, '商品有成本，不提醒补成本')
    assert.equal(state.insights!.products[0]!.imageUrl, 'https://img/A.jpg')
    assert.equal(state.insights!.pipeline.toReview, 3)
    assert.equal(state.insights!.health.prevScore, null)

    const approved = await aiManager.approve(proposal.id)
    state = await aiManager.state()
    const action = state.actions.find((item) => item.id === approved.actionId)!
    assert.deepEqual(action.target, { kind: 'campaign', id: 'cmp1' })
    assert.equal(action.expected, '预计每天少亏 96')
    assert.equal(state.insights!.outcomes.watching, 1)
    assert.equal(state.insights!.doneThisMonth, 1)

    // 还没满 7 天、数据也没到：不核对
    now += 6 * DAY
    dataThrough = '2026-12-08'
    state = await aiManager.state()
    assert.equal(state.actions.find((item) => item.id === action.id)!.outcome, undefined)
    // 满 7 天、数据到了 12/10：核对（计划没填成本 → 看 ROI）
    now += 2 * DAY
    dataThrough = '2026-12-10'
    state = await aiManager.state()
    const outcome = state.actions.find((item) => item.id === action.id)!.outcome!
    assert.equal(outcome.verdict, 'hit')
    assert.equal(outcome.text, 'ROI 1 → 2')
    assert.deepEqual(ranges.slice(-2), [['cmp1', '2026-11-26', '2026-12-02'], ['cmp1', '2026-12-04', '2026-12-10']])
    assert.equal(state.insights!.outcomes.evaluated, 1)
    assert.equal(state.insights!.outcomes.hits, 1)
    assert.equal(state.insights!.outcomes.watching, 0)
    // 健康分每天记一次，7 天后能看到上周的分
    assert.notEqual(state.insights!.health.prevScore, null)
    console.log('ai-manager phase4 smoke ok')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error)
  process.exit(1)
})
