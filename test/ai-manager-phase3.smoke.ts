import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

const DAY = 86_400_000

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-ai-manager-p3-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const plan = await import('../src/main/modules/ai-manager/plan')
    const cand = await import('../src/main/modules/ai-manager/candidates')
    const { normalizeAiManagerSettings } = await import('../src/shared/aiManager')

    // 1. 利润：有成本的算进来，没成本但在花钱的列出来
    const profit = plan.computeProfit({
      rows: [{ productId: 'A', revenue: 1000, cost: 200 }, { productId: 'B', revenue: 500, cost: 300 }, { productId: 'C', revenue: 0, cost: 0 }],
      margins: new Map([['A', { marginRate: 0.4 }]]),
      names: new Map([['B', '凉感枕套']]),
      window: 'month',
    })!
    assert.equal(profit.value, 200, '1000×0.4 − 200')
    assert.equal(profit.coverage, 1000 / 1500)
    assert.deepEqual(profit.missingCost.map((item) => item.name), ['凉感枕套'])
    assert.equal(plan.computeProfit({ rows: [], margins: new Map(), names: new Map(), window: 'month' }), null)
    const costReminders = cand.candidatesFromMissingCost(profit, 'VND')
    assert.equal(costReminders[0]!.tool, 'reminder')
    assert.match(costReminders[0]!.title, /凉感枕套.*没填成本/)

    // 2. 目标拆解：12 月 11 日，GMV 目标 31000，做到 10000 → 剩 21 天每天 1000；最近 7 天每天 700，ROI 3.5
    const now = new Date(2026, 11, 11, 10).getTime()
    const settings = normalizeAiManagerSettings({ goals: { monthlyGmv: 31000 } })
    const gmvPlan = plan.computeGoalPlan({ settings, monthGmv: 10000, monthProfit: 2000, recent: { gmv: 4900, cost: 1400, profit: 1000, days: 7 }, recentCreatives: 7, now })!
    assert.equal(gmvPlan.basis, 'gmv')
    assert.equal(gmvPlan.daysLeft, 21)
    assert.equal(gmvPlan.dailyGmvNeeded, 1000)
    assert.equal(gmvPlan.dailyGmvNow, 700)
    assert.equal(gmvPlan.roi, 3.5)
    assert.equal(gmvPlan.dailySpendNeeded, 286, '1000 ÷ 3.5')
    assert.equal(gmvPlan.dailyCreativesNeeded, 2, '每条素材每天带来 700，要 1000 就得 2 条')
    assert.equal(gmvPlan.gapPct, 30)
    assert.equal(gmvPlan.status, 'behind')
    // 以利润为目标：利润 / GMV = 1000/4900
    const profitPlan = plan.computeGoalPlan({ settings: normalizeAiManagerSettings({ goals: { monthlyGmv: 31000, monthlyProfit: 6200 } }), monthGmv: 10000, monthProfit: 2000, recent: { gmv: 4900, cost: 1400, profit: 1000, days: 7 }, recentCreatives: 7, now })!
    assert.equal(profitPlan.basis, 'profit')
    assert.equal(profitPlan.dailyProfitNeeded, 200, '(6200 − 2000) ÷ 21')
    assert.equal(profitPlan.dailyGmvNeeded, 980, '200 ÷ (1000/4900)')
    assert.equal(profitPlan.dailyProfitNow, 143)
    assert.equal(profitPlan.status, 'behind', '每天利润 143，要 200，落后 29%')
    // 没目标、没数据
    assert.equal(plan.computeGoalPlan({ settings: normalizeAiManagerSettings({}), monthGmv: 0, monthProfit: null, recent: null, recentCreatives: 0, now }), null)
    assert.equal(plan.computeGoalPlan({ settings, monthGmv: 0, monthProfit: null, recent: null, recentCreatives: 0, now })!.status, 'no_data')

    // 3. 上新：选品方案的市场认得出就用方案的，认不出用设置里的；上过的不再提
    assert.deepEqual(cand.launchMarketsFor('越南、泰国', ['US']), ['VN', 'TH'])
    assert.deepEqual(cand.launchMarketsFor('抖音', ['VN']), ['VN'])

    const { aiManager, setAiManagerTestDependencies } = await import('../src/main/modules/ai-manager/service')
    let t = new Date(2026, 11, 11, 10).getTime()
    const launches: any[] = []
    const distributions: any[] = []
    let drafts = [{ id: 'd1' }, { id: 'd2' }]
    setAiManagerTestDependencies({
      now: () => t,
      autopilotSettings: async () => ({ enabled: false, hour: 9, maxTasksPerDay: 3, mode: 'suggest', includePublish: true }),
      autopilotProposals: async () => [],
      gmv: () => ({ recommendations: [], campaigns: [] }),
      gmvAlerts: () => [],
      adTotals: () => ({ gmv: 10000, cost: 2800, adSource: 'campaign', dataThrough: '2026-12-10', currency: 'VND', recent: { gmv: 4900, cost: 1400, from: '2026-12-04', to: '2026-12-10' }, adIssue: null }),
      adConnection: () => 'none',
      profitRows: () => [{ productId: 'A', revenue: 1000, cost: 200 }, { productId: 'B', revenue: 500, cost: 300 }],
      margins: () => new Map([['A', { marginRate: 0.4 }]]),
      productNames: async () => new Map([['B', '凉感枕套']]),
      researchPicks: async () => [{ resultId: 'r1', title: '冰丝防晒袖套', imagePath: 'C:/x.jpg', priceText: '₫129,000', schemeName: '夏季', market: '越南' }],
      launch: async (payload) => { launches.push(payload); return { jobId: 'job1' } },
      publishDrafts: async () => drafts,
      matrixAccounts: async () => [{ uid: 'acc1' }, { uid: 'acc2' }],
      distribute: async (taskIds, accounts) => { distributions.push({ taskIds, accounts }); return { count: taskIds.length * accounts.length } },
      complete: async () => { throw new Error('no ai') },
    })
    // 上新默认关：不提
    await aiManager.saveSettings({ enabled: true, goals: { monthlyGmv: 31000 } as any })
    await aiManager.run('manual')
    let state = await aiManager.state()
    assert.ok(!state.pending.some((item) => item.tool === 'launch_product'), '上新默认关')
    assert.ok(state.pending.some((item) => item.tool === 'publish_submit'), '有草稿和账号就提议提交发布')
    assert.ok(state.pending.some((item) => item.title.includes('凉感枕套') && item.tool === 'reminder'), '补成本提醒')
    assert.equal(state.stats.profit!.value, 200)
    assert.equal(state.stats.plan!.status, 'behind')
    // 打开上新
    await aiManager.saveSettings({ areas: { launch: true } as any })
    await aiManager.run('manual')
    state = await aiManager.state()
    const launch = state.pending.find((item) => item.tool === 'launch_product')!
    assert.equal(launch.waitReason, 'suggest_mode')
    assert.match(launch.reason, /上到 VN/)
    await aiManager.approve(launch.id)
    assert.deepEqual(launches[0].markets, ['VN'])
    assert.equal(launches[0].imagePath, 'C:/x.jpg')
    const publish = state.pending.find((item) => item.tool === 'publish_submit')!
    await aiManager.approve(publish.id)
    assert.deepEqual(distributions[0], { taskIds: ['d1', 'd2'], accounts: [{ uid: 'acc1' }, { uid: 'acc2' }] })
    drafts = []
    await aiManager.run('manual')
    state = await aiManager.state()
    assert.ok(!state.pending.some((item) => item.tool === 'launch_product'), '上过新的不再提')
    assert.ok(!state.pending.some((item) => item.tool === 'publish_submit'), '没草稿不提')

    // 4. 逐步放权：自动模式下，某件事批准 5 次、没拒绝没撤销 → 建议改成自己做；点「不用」30 天不再提
    await aiManager.saveSettings({ mode: 'auto', permissions: { publish_submit: 'approve' } as any })
    for (let i = 0; i < 4; i += 1) {
      drafts = [{ id: `x${i}` }]
      t += 60_000
      await aiManager.run('manual')
      const item = (await aiManager.state()).pending.find((entry) => entry.tool === 'publish_submit')!
      await aiManager.approve(item.id)
    }
    state = await aiManager.state()
    assert.deepEqual(state.delegationTips, [{ tool: 'publish_submit', approvals: 5 }])
    await aiManager.dismissTip('publish_submit')
    assert.deepEqual((await aiManager.state()).delegationTips, [])
    t += 31 * DAY
    assert.equal((await aiManager.state()).delegationTips.length, 0, '超过 14 天的批准不算了')

    console.log('ai-manager phase3 smoke passed')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
