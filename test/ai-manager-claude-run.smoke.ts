import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** Claude 派活单收进来以后，店长照着看店：只能拦、不能越过上限；你处理过的听你的 */
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-claude-run-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  globalThis.fetch = async () => { throw new Error('测试里不许联网') }
  try {
    const { aiManager, setAiManagerTestDependencies } = await import('../src/main/modules/ai-manager/service')
    const { claudeDesk, claudeDeskDir, setClaudeDeskTestDependencies } = await import('../src/main/modules/ai-manager/claudeDesk')
    const { aiManagerDayKey } = await import('../src/shared/aiManager')
    assert.ok(claudeDeskDir().startsWith(root), '只写临时目录')

    let now = new Date(2026, 11, 1, 10).getTime()
    const cid = (n: number) => `76000000000000${String(n).padStart(5, '0')}`
    const work = (n: number, kind = 'replenish') => ({ id: `${kind}-${n}`, kind, productId: `p${n}`, productName: `款${n}`, creativeId: cid(n), title: `素材${n}`, reason: '在变弱', action: { type: 'plan', source: 'creative' }, status: 'pending' })
    let list: any[] = []
    let recommendations: any[] = []
    let menu: any[] = []
    let started: string[] = []
    const approvedAds: string[] = []
    let onStart: (creativeId: string) => Promise<void> = async () => undefined
    let onLook: () => Promise<void> = async () => undefined
    let breakRun = false
    setClaudeDeskTestDependencies({ now: () => now, menu: async () => menu, creatives: async () => [], clips: async () => [], productImage: async () => undefined })
    setAiManagerTestDependencies({
      now: () => now,
      autopilotSettings: async () => ({ enabled: true, hour: 9, maxTasksPerDay: 2, mode: 'auto', includePublish: false }),
      autopilotProposals: async () => structuredClone(list),
      gmv: () => ({ recommendations, campaigns: [{ id: 'cmp1', name: '计划一' } as any] }),
      adTotals: () => ({ gmv: 0, cost: 0, adSource: 'campaign', dataThrough: aiManagerDayKey(now - DAY), currency: 'VND', recent: null, adIssue: null }),
      adConnection: () => 'none', syncAds: async () => undefined, evaluateAds: async () => undefined, gmvAlerts: () => [],
      adRange: () => ({ gmv: 0, cost: 0, currency: 'VND' }), profitRows: () => [], margins: () => new Map(), productNames: async () => new Map(),
      researchPicks: async () => [], publishDrafts: async () => [], matrixAccounts: async () => [], cloneReferences: async () => [], productCategories: async () => new Map(),
      productDaily: (from, to) => {
        if (breakRun) throw new Error('看到一半断了')
        const out: any[] = []
        for (let at = new Date(`${from}T12:00:00`).getTime(); aiManagerDayKey(at) <= to; at += DAY) out.push({ productId: 't1', statDay: aiManagerDayKey(at), cost: 1, revenue: 3, orders: 1, creatives: 1 })
        return out
      },
      creativeDaily: () => [], productImages: () => new Map(), localProducts: async () => new Map(), ownVideos: async () => null, publishTasks: async () => [],
      campaignRange: () => ({ revenue: 0, cost: 0 }), productsRange: () => ({ revenue: 0, cost: 0 }),
      isViralProduct: async () => false, startViralVariant: async () => null,
      startVariant: async (proposal) => { started.push(String(proposal.creativeId)); await onStart(String(proposal.creativeId)); return { runId: `run-${started.length}`, conversationId: 'c' } },
      variantStatus: async () => ({ status: 'running' }),
      approveGmv: async (id) => { approvedAds.push(id); return { status: 'executed' } }, rejectGmv: async () => undefined, rollbackGmv: async () => ({ status: 'executed' }),
      reviewPending: async () => { await onLook(); return 0 },
      complete: async () => { throw new Error('测试里不调大模型') },
    })
    const settings = (patch: any) => aiManager.saveSettings(patch)
    await settings({ enabled: true, useAi: false, claudeDesk: true, areas: { creators: false, launch: false, publish: false }, permissions: { variants: 'auto', ads_scale_up: 'auto' }, limits: { variants: 9, ads_scale_up: 5 } })
    const pendingOf = async (n: number) => (await aiManager.state()).pending.find((item) => item.key.endsWith(cid(n)))
    const run = async () => { now += 60_000; return aiManager.run('manual') }
    /** 换一天、换一批事，先只提议不做，拿到待批准 */
    const newDay = async (work: any[], items: any[] = []) => {
      now += DAY; list = work; menu = items; started = []; recommendations = []
      await settings({ mode: 'suggest' }); await run()
      assert.deepEqual(started, [], '只提建议时不动手')
      now += HOUR + 1
      assert.equal(await claudeDesk.writePack(await aiManager.state(), now), true)
      await settings({ mode: 'auto' })
    }
    let stamp = 0
    const send = async (patch: { hold?: string[]; make?: string[]; summary?: string }) => {
      const pack = JSON.parse(await readFile(path.join(claudeDeskDir(), 'today.json'), 'utf8'))
      const advice = (patch.hold || []).map((title) => ({ key: pack.pending.find((item: any) => item.title.includes(title)).key, verdict: 'hold', why: '数据才 1 天' }))
      const file = path.join(claudeDeskDir(), 'orders.json')
      await writeFile(file, JSON.stringify({ day: pack.day, summary: patch.summary || '看完了', advice, make: (patch.make || []).map((ref) => ({ ref, why: '卖得好' })) }))
      stamp += 1; await utimes(file, stamp, stamp)
      now += 1000
      assert.equal(await claudeDesk.takeOrders(now), true)
    }
    const best = (ref: string, n: number) => ({ ref, productId: `p${n}`, productName: `款${n}`, creativeId: cid(n), creativeName: `爆款${n}`, orders: 9, cost: 10, revenue: 50, roi: 5 })

    // 1. 「先别做」的不自动做；Claude 派的活和别的一起算每日上限；同一条爆款不重复
    await newDay([work(1), work(2)], [best('m1', 2), best('m2', 3)])
    await send({ hold: ['素材1'], make: ['m1', 'm2'], summary: 'Claude 的总结' })
    await settings({ limits: { variants: 1 } })
    let result = await run()
    assert.deepEqual([result.brief!.summary, result.brief!.by], ['Claude 的总结', 'claude'])
    assert.equal(started.length, 1, '每日上限 1 就只做 1 条')
    assert.ok(!started.includes(cid(1)))
    let held = (await pendingOf(1))!
    assert.deepEqual([held.waitReason, held.claude!.verdict, held.claude!.why], ['needs_approval', 'hold', '数据才 1 天'])
    let state = await aiManager.state()
    const fromClaude = [...state.pending, ...state.actions].filter((item) => [cid(2), cid(3)].some((id) => item.key?.endsWith(id)))
    assert.deepEqual(fromClaude.map((item) => item.key).sort(), [`autopilot:scale_winner:${cid(2)}`, `autopilot:scale_winner:${cid(3)}`], '同一条爆款只留 Claude 派的那份')
    assert.ok(fromClaude.every((item) => item.reason.startsWith('Claude 派的')))
    assert.deepEqual(state.pending.filter((item) => item !== undefined && item.waitReason === 'over_limit').length, 1)
    await settings({ limits: { variants: 9 } })
    await run()
    assert.deepEqual([...started].sort(), [cid(2), cid(3)], '放开上限后只补没做的那条，做过的不重做')
    // 第二天派活作废，「先别做」还拦着
    now += DAY - 2 * HOUR; started = []; list = [work(1)]
    await run()
    assert.deepEqual(started, [])
    assert.equal((await pendingOf(1))!.claude!.verdict, 'hold')

    // 2. 关掉：意见看不见、不拦、派的活也不做；「全部同意」照常全批
    await newDay([work(11), work(12)], [best('m1', 13)])
    await send({ hold: ['素材11'], make: ['m1'] })
    await settings({ claudeDesk: false, mode: 'suggest' })
    result = await run()
    assert.notEqual(result.brief!.by, 'claude')
    state = await aiManager.state()
    assert.deepEqual(state.pending.map((item) => item.title).sort(), ['素材11', '素材12'])
    assert.ok(state.pending.every((item) => !item.claude))
    await settings({ mode: 'auto' })
    await run()
    assert.deepEqual([...started].sort(), [cid(11), cid(12)])
    await settings({ claudeDesk: true, mode: 'suggest' }); list = [work(14)]; started = []
    await run(); now += HOUR + 1; await claudeDesk.writePack(await aiManager.state(), now)
    await send({ hold: ['素材14'] }); await run()
    assert.equal((await pendingOf(14))!.claude!.verdict, 'hold')
    await settings({ claudeDesk: false })
    // 今天早先派的那条（款13）重新打开后还算数，所以一共两件
    assert.deepEqual(await aiManager.approveAll(), { ok: 2, failed: 0 })
    assert.deepEqual([...started].sort(), [cid(13), cid(14)], '关掉以后旧意见不再拦')
    await settings({ claudeDesk: true })

    // 3. 「全部同意」跳过先别做的（电脑上和手机上都一样），单独点可以做
    await newDay([work(21), work(22), work(23)])
    await send({ hold: ['素材21'] })
    await settings({ mode: 'suggest' }); await run()
    const [h, a, b] = [(await pendingOf(21))!, (await pendingOf(22))!, (await pendingOf(23))!]
    await aiManager.applyDecision({ kind: 'approveAll', targets: [h.id, a.id] } as any)
    assert.deepEqual(started, [cid(22)])
    assert.deepEqual(await aiManager.approveAll(), { ok: 1, failed: 0 })
    assert.deepEqual(started, [cid(22), cid(23)])
    assert.ok(b.id)
    assert.equal((await pendingOf(21))!.status, 'pending')
    assert.equal((await aiManager.approve(h.id)).status, 'done', '你单独点了就做')

    // 4. 内容没变沿用原编号；变了换新编号
    await newDay([work(31), work(32)])
    await settings({ mode: 'suggest' })
    const before = [(await pendingOf(31))!.id, (await pendingOf(32))!.id]
    list = [{ ...work(31), id: '明天的编号', title: '素材31 改了说法', reason: '数字变了' }, { ...work(32), productId: 'p99', title: '素材32 改了' }]
    await run()
    assert.equal((await pendingOf(31))!.id, before[0], '只是说法变了，正要点的那条不失效')
    assert.notEqual((await pendingOf(32))!.id, before[1])
    state = await aiManager.state()
    assert.equal(state.pending.length, 2, '旧的那条换掉，不重复')
    assert.equal(new Set(state.pending.map((item) => item.id)).size, 2)

    // 5. 看到一半失败：待批准还在，单子还算没用上，下一轮再看
    await send({ hold: ['素材31'] })
    const ids = state.pending.map((item) => item.id).sort()
    assert.equal(await claudeDesk.needsRun(now), true)
    breakRun = true
    await assert.rejects(run(), /看到一半断了/)
    breakRun = false
    state = await aiManager.state()
    assert.equal(state.running, false)
    assert.equal(state.latestRun!.status, 'failed')
    assert.deepEqual(state.pending.map((item) => item.id).sort(), ids)
    assert.ok(state.pending.every((item) => item.status === 'pending'))
    assert.equal(await claudeDesk.needsRun(now), true)
    await run()
    assert.equal(await claudeDesk.needsRun(now), false)
    assert.equal((await pendingOf(31))!.id, before[0], '意见变了、内容没变，编号还是原来的')
    assert.equal((await pendingOf(31))!.claude!.verdict, 'hold')

    // 6. 刚点了同意还在开工：再看店不提第二遍，也不再做一遍
    await newDay([work(41)])
    const mine = (await pendingOf(41))!
    let release = () => {}
    let entered = () => {}
    const opening = new Promise<void>((resolve) => { entered = resolve })
    onStart = () => new Promise<void>((resolve) => { release = resolve; entered() })
    const approving = aiManager.approve(mine.id)
    await opening
    await run()
    state = await aiManager.state()
    assert.deepEqual(state.pending.filter((item) => item.key === mine.key).map((item) => [item.id, item.status]), [[mine.id, 'running']])
    release(); onStart = async () => undefined
    assert.equal((await approving).status, 'done')
    assert.deepEqual(started, [cid(41)])

    // 7. 看店这几分钟里你处理过的，听你的
    await newDay([work(51), work(52), work(53)])
    const [skipId, okId] = [(await pendingOf(51))!.id, (await pendingOf(52))!.id]
    onLook = async () => { onLook = async () => undefined; now += 1000; await aiManager.skip(skipId); await aiManager.approve(okId) }
    await run()
    assert.deepEqual(started, [cid(52), cid(53)], '不要的没做，同意的只做一次，没动过的照常做')
    state = await aiManager.state()
    assert.deepEqual(state.pending, [])
    assert.deepEqual(Object.fromEntries(state.recentDecided.filter((item) => [skipId, okId].includes(item.id)).map((item) => [item.id, item.status])), { [skipId]: 'skipped', [okId]: 'done' })

    // 8. 看店的时候又来了一份：这一轮用的是旧的，下一轮还要再看
    await newDay([work(61), work(62)])
    await send({ hold: ['素材61', '素材62'] })
    assert.equal(await claudeDesk.needsRun(now), true)
    onLook = async () => { onLook = async () => undefined; await send({ summary: '第二份' }) }
    result = await run()
    assert.equal(result.brief!.summary, '看完了')
    assert.equal(await claudeDesk.needsRun(now), true)
    result = await run()
    assert.equal(result.brief!.summary, '第二份')
    assert.equal(await claudeDesk.needsRun(now), false)
    assert.deepEqual(started, [], '第二份没提到的，先别做还有效')

    // 9. 投放建议每天按新数据重算、编号会变：第二天同一个计划的「先别做」也要拦住
    const rec = (id: string) => ({
      id, campaignId: 'cmp1', bindingId: 'b', kind: 'scale_up', actionType: 'budget', status: 'pending', risk: 'low', preset: 'balanced', currentBudget: '80', proposedBudget: '92', currentRoasBid: '2', proposedRoasBid: '2', reason: 'x',
      evidence: { startDate: '', endDate: '', metricIds: [], consecutiveDays: 2, totalOrders: '12', averageRoi: '3.2', averageBudgetUtilization: '0.7', targetRoi: '2', dataFreshness: 'complete' },
      profitGuard: { complete: true, contributionMarginRate: '0.4', breakEvenRoi: '1.6' }, actionPayload: { budget: '92' }, reversible: true, rollbackPayload: { budget: '80' }, autoExecutable: false, idempotencyKey: id, createdAt: now - HOUR, updatedAt: now,
    })
    await newDay([])
    await settings({ mode: 'suggest' }); recommendations = [rec('day1')]; await run()
    now += HOUR + 1; await claudeDesk.writePack(await aiManager.state(), now)
    await send({ hold: ['提高日预算'] })
    await settings({ mode: 'auto' }); await run()
    assert.deepEqual(approvedAds, [], '当天拦住')
    now += DAY; recommendations = [rec('day2')]
    await run()
    assert.deepEqual(approvedAds, [], '第二天同一个计划还在 48 小时内，不能自动加预算')
    console.log('ai-manager-claude-run smoke passed')
  } finally { await rm(root, { recursive: true, force: true }).catch(() => undefined) }
}
void main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
