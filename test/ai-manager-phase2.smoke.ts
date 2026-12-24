import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

const HOUR = 3_600_000
const DAY = 24 * HOUR

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-ai-manager-p2-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const { aiManager, setAiManagerTestDependencies } = await import('../src/main/modules/ai-manager/service')
    const { setSelfRunTestDependencies } = await import('../src/main/modules/ai-manager/selfRun')
    // 别看这台电脑真的还剩多少硬盘：剩得少会多出一条提醒，和这里要测的无关
    setSelfRunTestDependencies({ freeBytes: async () => 500 * 1024 ** 3 })

    // 2026-12-07 is a Monday
    let now = new Date(2026, 11, 7, 7, 0, 0).getTime()
    const proposal = (kind: string, creativeId: string) => ({ id: `${kind}-${creativeId}`, kind, productId: 'p1', productName: '连衣裙', creativeId, title: `${kind} ${creativeId}`, reason: '理由', action: { type: 'plan', source: 'creative' }, status: 'pending' })
    let autopilotList: any[] = []
    let gmvAlerts: any[] = []
    let variantFails = false
    let variantCalls = 0
    const prompts: Array<{ system: string; prompt: string }> = []
    let reply: (system: string) => string = () => '{}'

    setAiManagerTestDependencies({
      now: () => now,
      autopilotSettings: async () => ({ enabled: false, hour: 9, maxTasksPerDay: 5, mode: 'auto', includePublish: true }),
      autopilotProposals: async () => autopilotList,
      gmv: () => ({ recommendations: [], campaigns: [] }),
      gmvAlerts: () => gmvAlerts,
      adTotals: () => ({ gmv: 0, cost: 0, adSource: 'campaign', dataThrough: '2026-12-06', currency: 'VND', recent: null, adIssue: null }),
      adRange: (from) => (from >= '2026-12-07' ? { gmv: 1200, cost: 400, currency: 'VND' } : { gmv: 1000, cost: 400, currency: 'VND' }),
      adConnection: () => 'none',
      startVariant: async () => {
        variantCalls += 1
        if (variantFails) throw new Error('出片服务不可用')
        return { runId: `run-${variantCalls}`, conversationId: `conv-${variantCalls}` }
      },
      variantStatus: async () => ({ status: 'running' }),
      complete: async ({ system, prompt }) => {
        prompts.push({ system, prompt })
        return reply(system)
      },
    })

    // 关着的时候不巡检
    assert.equal(await aiManager.runHourly(now), null)
    // 连续失败 3 次的熔断单独测；默认 2 次就踩的刹车在 ai-manager-full-auto 里测
    await aiManager.saveSettings({ enabled: true, useAi: true, caps: { brakes: { failures: 3 } } as any })

    // 1. 巡检：GMV MAX 告警变成提醒，同一件事只提醒一次；一小时内不重复巡检
    gmvAlerts = [{ key: 'k1', kind: 'roi_below_floor', severity: 'critical', campaignName: '袖套 · 越南', value: '1.10', threshold: '1.60' }]
    let fresh = await aiManager.runHourly(now)
    assert.equal(fresh!.length, 1)
    assert.equal(fresh![0]!.kind, 'ads_loss')
    assert.match(fresh![0]!.detail, /ROI 1.10，低于保本 1.60/)
    assert.equal(prompts.length, 0, '巡检不调大模型')
    assert.equal(await aiManager.runHourly(now + 10 * 60_000), null, '一小时内不重复巡检')
    now += HOUR
    fresh = await aiManager.runHourly(now)
    assert.deepEqual(fresh, [], '同一件事一天只提醒一次')
    let state = await aiManager.state()
    assert.equal(state.alerts.length, 1)
    assert.equal(state.checksToday.length, 2)
    await aiManager.acknowledgeAlert(state.alerts[0]!.id)
    assert.equal((await aiManager.state()).alerts.length, 0)

    // 2. 熔断：同一件事连续失败 3 次 → 暂停自动做，改成等批准，并提醒
    gmvAlerts = []
    variantFails = true
    reply = () => JSON.stringify({ summary: '今天先补素材。', highlights: [], picks: ['c1', 'c2', 'c3', 'c4'] })
    autopilotList = [proposal('replenish', '7100000000000000001'), proposal('scale_winner', '7100000000000000002'), proposal('more_content', '7100000000000000003')]
    await aiManager.run('manual')
    state = await aiManager.state()
    assert.equal(state.actions.filter((item) => item.status === 'failed').length, 3)
    assert.ok(state.paused.variants, '连续失败 3 次后暂停')
    assert.match(state.paused.variants!.reason, /出片服务不可用/)
    autopilotList = [proposal('scale_winner', '7100000000000000004')]
    variantFails = false
    const callsBefore = variantCalls
    await aiManager.run('manual')
    state = await aiManager.state()
    assert.equal(variantCalls, callsBefore, '暂停期间不自动做')
    assert.equal(state.pending.find((item) => item.tool === 'variants')!.waitReason, 'paused_after_errors')
    now += HOUR
    fresh = await aiManager.runHourly(now)
    assert.ok(fresh!.some((item) => item.kind === 'tool_paused'))
    const failedAlerts = fresh!.filter((item) => item.kind === 'action_failed')
    assert.equal(failedAlerts.length, 1, '同一个原因合成一条')
    assert.match(failedAlerts[0]!.title, /有 3 件没做成/)
    await aiManager.resumeTool('variants')
    assert.equal((await aiManager.state()).paused.variants, undefined)
    assert.ok(!(await aiManager.state()).alerts.some((item) => item.kind === 'tool_paused'), '解除以后不再占着要注意')

    // 3. 待批准快过期（剩不到 6 小时）要提醒
    now += 43 * HOUR
    fresh = await aiManager.runHourly(now)
    assert.ok(fresh!.some((item) => item.kind === 'approval_expiring'))

    // 4. 每周复盘：周一 8 点后一周一次；经验写进记忆，之后每天排计划会参考
    now = new Date(2026, 11, 14, 7, 30).getTime()
    assert.equal(await aiManager.runWeekly(now), null, '没到点')
    now = new Date(2026, 11, 14, 8, 5).getTime()
    reply = (system) => (system.includes('复盘')
      ? JSON.stringify({ summary: '上周补素材全部失败，要先查出片服务。', wins: ['GMV 涨了 20%'], problems: ['3 件补素材失败'], lessons: ['出片失败先查服务再补', '投放止损要快'], nextWeek: ['先修出片'] })
      : JSON.stringify({ summary: '好。', highlights: [], picks: [] }))
    const review = await aiManager.runWeekly(now)
    assert.ok(review)
    assert.equal(review!.usedAi, true)
    assert.equal(review!.week, '2026-12-14')
    assert.deepEqual(review!.lessons, ['出片失败先查服务再补', '投放止损要快'])
    assert.equal(review!.numbers.adGmv, 1200)
    assert.equal(review!.numbers.prevAdGmv, 1000)
    assert.equal(await aiManager.runWeekly(now + HOUR), null, '一周只复盘一次')
    state = await aiManager.state()
    assert.equal(state.latestReview!.id, review!.id)
    assert.deepEqual(state.lessons, ['出片失败先查服务再补', '投放止损要快'])
    autopilotList = [proposal('scale_winner', '7100000000000000005')]
    await aiManager.run('manual')
    const planPrompt = JSON.parse(prompts[prompts.length - 1]!.prompt)
    assert.deepEqual(planPrompt.lessons, ['出片失败先查服务再补', '投放止损要快'], '排计划带上经验')

    // 大模型出错：按规则复盘，经验不丢
    reply = () => { throw new Error('AI 太忙') }
    const fallback = await aiManager.review(now + DAY)
    assert.equal(fallback.usedAi, false)
    assert.match(fallback.aiError!, /太忙/)
    assert.ok(fallback.lessons.includes('投放止损要快'))

    // 5. 问店长：只回答，记下对话
    reply = () => '本周掉量主要是素材疲劳，建议先同意待批准里的补素材。'
    const answer = await aiManager.ask('这周为什么掉量？')
    assert.equal(answer.role, 'manager')
    assert.match(answer.text, /素材疲劳/)
    const askPrompt = prompts[prompts.length - 1]!.prompt
    assert.match(askPrompt, /这周为什么掉量/)
    assert.match(askPrompt, /投放止损要快/, '回答时知道经验')
    state = await aiManager.state()
    assert.deepEqual(state.chat.map((item) => item.role), ['user', 'manager'])
    reply = () => { throw new Error('网络断了') }
    const failed = await aiManager.ask('还有吗')
    assert.equal(failed.error, true)
    await aiManager.clearChat()
    assert.equal((await aiManager.state()).chat.length, 0)
    await assert.rejects(() => aiManager.ask('   '), /先输入问题/)

    console.log('ai-manager phase2 smoke passed')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
