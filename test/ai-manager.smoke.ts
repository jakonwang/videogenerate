import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

const DAY = 86_400_000

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-ai-manager-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const { aiManager, setAiManagerTestDependencies } = await import('../src/main/modules/ai-manager/service')

    let now = new Date(2026, 11, 2, 10, 0, 0).getTime()
    const proposal = (kind: string, creativeId?: string, extra: Record<string, unknown> = {}) => ({
      id: `${kind}-${creativeId || 'x'}`, kind, productId: 'p1', productName: '碎花连衣裙', creativeId,
      title: `${kind} 标题 ${creativeId || ''}`.trim(), reason: `${kind} 的理由（自动驾驶不会替你改投放）`,
      action: kind === 'stop_loss' ? { type: 'route', route: '/x' } : kind === 'publish_approved' ? { type: 'plan', source: 'approved' } : { type: 'plan', source: 'creative' },
      status: 'pending', ...extra,
    })
    const autopilotList = [
      proposal('stop_loss'),
      proposal('replenish', '7100000000000000001'),
      proposal('scale_winner', '7100000000000000002'),
      proposal('more_content', '7100000000000000003'),
      proposal('publish_approved'),
    ]
    const rec = (id: string, kind: 'scale_up' | 'scale_down', margin: string, extra: Record<string, unknown> = {}) => ({
      id, campaignId: 'cmp1', bindingId: 'b', kind, actionType: 'budget', status: 'pending', risk: 'low', preset: 'balanced',
      currentBudget: '80', proposedBudget: kind === 'scale_up' ? '92' : '68', currentRoasBid: '2', proposedRoasBid: '2', reason: 'x',
      evidence: { startDate: '', endDate: '', metricIds: [], consecutiveDays: 2, totalOrders: '12', averageRoi: kind === 'scale_up' ? '3.2' : '1.1', averageBudgetUtilization: '0.7', targetRoi: '2', dataFreshness: 'complete' },
      profitGuard: { complete: true, contributionMarginRate: margin, breakEvenRoi: '1.6', effectiveRoiFloor: '1.6' },
      reversible: true, rollbackPayload: { budget: '80' }, autoExecutable: false, idempotencyKey: id, createdAt: now - 3600_000, updatedAt: now, ...extra,
    })
    let recommendations: any[] = [rec('down1', 'scale_down', '0.3'), rec('upLow', 'scale_up', '0.1'), rec('upOk', 'scale_up', '0.4')]
    const calls = { variants: [] as string[], approveGmv: [] as string[], rejectGmv: [] as string[], rollback: [] as string[] }
    const runStatus: Record<string, string> = {}
    let aiReply: string | Error = JSON.stringify({ summary: '冰丝防晒袖套在亏钱，先止损；碎花连衣裙的爆款多做几条。', highlights: [{ tag: 'loss', text: '袖套 ROI 1.1' }, { tag: 'bogus', text: '连衣裙爆款' }], picks: ['c4', 'c3', 'c6', 'c5', 'c99'] })
    const prompts: string[] = []
    let adDataThrough = '2026-12-01'
    let adConnection: 'valid' | 'expired' | 'none' = 'none'
    let syncCalls = 0
    let syncFails = false
    let lastHistory: any[] = []

    setAiManagerTestDependencies({
      now: () => now,
      autopilotSettings: async () => ({ enabled: true, hour: 9, maxTasksPerDay: 2, mode: 'auto', includePublish: false }),
      autopilotProposals: async (_now, history) => { lastHistory = history; return autopilotList as any },
      gmv: () => ({ recommendations, campaigns: [{ id: 'cmp1', name: '冰丝防晒袖套 · 越南' } as any] }),
      adTotals: () => ({ gmv: 1800, cost: 600, adSource: 'campaign' as const, dataThrough: adDataThrough, currency: 'VND', recent: null, adIssue: null }),
      adConnection: () => adConnection,
      evaluateAds: async () => undefined,
      syncAds: async () => { syncCalls += 1; if (syncFails) throw new Error('TikTok 超时'); const y = new Date(now - DAY); adDataThrough = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}` },
      startVariant: async (p) => {
        calls.variants.push(String(p.creativeId))
        const runId = `run-${calls.variants.length}`
        runStatus[runId] = 'running'
        return { runId, conversationId: `conv-${calls.variants.length}` }
      },
      variantStatus: async (runId) => ({ status: runStatus[runId] || 'running' }),
      approveGmv: async (id) => { calls.approveGmv.push(id); return { status: 'executed' } },
      rejectGmv: async (id) => { calls.rejectGmv.push(id) },
      rollbackGmv: async (id) => { calls.rollback.push(id); return { status: 'executed' } },
      complete: async ({ prompt }) => {
        prompts.push(prompt)
        if (aiReply instanceof Error) throw aiReply
        return aiReply
      },
    })

    // 1. 首次读取：把每日自动驾驶的设置搬过来
    let state = await aiManager.state()
    assert.equal(state.settings.enabled, true)
    assert.equal(state.settings.mode, 'auto')
    assert.equal(state.settings.limits.variants, 2)
    assert.equal(state.settings.permissions.publish_drafts, 'off', 'includePublish=false → 发布草稿不做')
    assert.equal(state.stats.roi, 3)

    // 2. 看一遍：护栏逐条决定
    const run = await aiManager.run('manual')
    assert.equal(run.status, 'done')
    assert.equal(run.usedAi, true)
    assert.match(run.brief!.summary, /止损/)
    assert.equal(run.brief!.highlights[1]!.tag, 'info', '不认识的标签改成 info')
    assert.ok(!JSON.parse(prompts[0]!).candidates.some((item: any) => item.kind === 'publish_drafts'), '权限是不做的事不交给大模型')
    state = await aiManager.state()
    assert.deepEqual(calls.variants, ['7100000000000000002', '7100000000000000001'], '按大模型的先后自动做，到每日上限 2 停')
    const byTitle = (text: string) => state.pending.find((item) => item.title.includes(text))
    assert.equal(byTitle('more_content')!.waitReason, 'over_limit')
    assert.equal(byTitle('stop_loss')!.waitReason, 'reminder')
    assert.doesNotMatch(byTitle('stop_loss')!.reason, /自动驾驶/)
    const stopLoss = byTitle('降低日预算')!
    assert.equal(stopLoss.waitReason, 'needs_approval', '投放默认等批准')
    assert.deepEqual(stopLoss.change, { label: '日预算', from: '80', to: '68' })
    assert.ok(byTitle('提高日预算'))
    assert.equal(state.pending.filter((item) => item.title.includes('提高日预算')).length, 1, '低利润的加预算被拦下，不进待批准')
    const blocked = state.actions.filter((item) => item.by === 'blocked')
    assert.equal(blocked.length, 1)
    assert.match(blocked[0]!.reason, /利润率 10%/)
    assert.equal(state.stats.autoToday.variants, 2)
    assert.equal(state.stats.tasksThisMonth, 2)

    // 3. 批准止损 → GMV MAX 执行，可撤销；撤销 → 回滚
    const approved = await aiManager.approve(stopLoss.id)
    assert.equal(approved.status, 'done')
    assert.deepEqual(calls.approveGmv, ['down1'])
    state = await aiManager.state()
    const action = state.actions.find((item) => item.id === approved.actionId)!
    assert.equal(action.by, 'approved')
    assert.ok(action.undo)
    const undone = await aiManager.undo(action.id)
    assert.equal(undone.status, 'undone')
    assert.deepEqual(calls.rollback, ['down1'])
    await assert.rejects(() => aiManager.undo(action.id), /已经撤销/)

    // 4. 不要 → GMV MAX 那边也拒绝；7 天内不再提
    const scaleUp = state.pending.find((item) => item.title.includes('提高日预算'))!
    await aiManager.skip(scaleUp.id)
    assert.deepEqual(calls.rejectGmv, ['upOk'])

    // 5. 超出上限的那条：你批准就做（不受每日上限）
    const over = state.pending.find((item) => item.waitReason === 'over_limit')!
    assert.equal((await aiManager.approve(over.id)).status, 'done')
    assert.equal(calls.variants.length, 3)

    // 6. 交给 AI 制片人的事跑完了
    runStatus['run-1'] = 'completed'
    runStatus['run-2'] = 'failed'
    state = await aiManager.state()
    const variantActions = state.actions.filter((item) => item.tool === 'variants' && item.by === 'auto')
    assert.deepEqual(variantActions.map((item) => item.status).sort(), ['done', 'failed'])

    // 7. 第二天：大模型出错 → 按规则排；昨天做过的素材 3 天内不重复；拒绝过的不再提；每天只跑一次
    now += DAY
    now = new Date(now).setHours(8, 0, 0, 0)
    aiReply = new Error('AI 服务现在太忙')
    assert.equal(await aiManager.runDaily(), null, '没到点')
    now = new Date(now).setHours(9, 5, 0, 0)
    const daily = await aiManager.runDaily()
    assert.ok(daily)
    assert.equal(daily!.usedAi, false)
    assert.match(daily!.aiError!, /太忙/)
    assert.match(daily!.brief!.summary, /今天发现/)
    state = await aiManager.state()
    assert.ok(!state.pending.some((item) => item.title.includes('提高日预算')), '拒绝过的 7 天内不再提')
    // 「3 天内同一条素材不重复」由自动驾驶按历史判断：店长把做成的事交给它，失败的不算
    const historyCreatives = lastHistory.flatMap((day) => day.proposals).map((item: any) => `${item.kind}:${item.creativeId}`)
    assert.ok(historyCreatives.includes('scale_winner:7100000000000000002'))
    assert.ok(!historyCreatives.includes('replenish:7100000000000000001'), '失败的那条第二天会再试')
    assert.equal(await aiManager.runDaily(), null, '一天只跑一次')
    const yesterday = (await aiManager.state()).recentDecided
    assert.ok(Array.isArray(yesterday))

    // 8. 只建议：一件都不自动做；每月任务上限
    await aiManager.saveSettings({ mode: 'suggest' })
    const before = calls.variants.length
    await aiManager.run('manual')
    assert.equal(calls.variants.length, before)
    state = await aiManager.state()
    assert.ok(state.pending.length > 0 && state.pending.filter((item) => item.tool !== 'reminder').every((item) => item.waitReason === 'suggest_mode'))
    await aiManager.saveSettings({ mode: 'auto', goals: { monthlyTaskCap: 0 } as any, limits: { variants: 10 } as any })
    autopilotList.push(proposal('scale_winner', '7100000000000000009'))
    await aiManager.run('manual')
    state = await aiManager.state()
    assert.equal(calls.variants.length, before, '到了每月任务上限不再自动做')
    assert.ok(state.pending.some((item) => item.waitReason === 'over_monthly_cap'))

    // 8b. 看店前同步投放数据：授权有效且数据不是最新才同步；失败照样看店并记下来
    adDataThrough = '2026-11-29'
    await aiManager.run('manual')
    assert.equal(syncCalls, 0, '没连 TikTok 不同步')
    adConnection = 'valid'
    let synced = await aiManager.run('manual')
    assert.equal(syncCalls, 1)
    assert.equal(synced.adSync?.status, 'done')
    assert.equal(synced.adSync?.dataThrough, adDataThrough, '同步后数据更新到昨天')
    synced = await aiManager.run('manual')
    assert.equal(syncCalls, 1, '数据已经是最新就不再同步')
    adDataThrough = '2026-11-29'
    syncFails = true
    synced = await aiManager.run('manual')
    assert.equal(synced.status, 'done')
    assert.equal(synced.adSync?.status, 'failed')
    assert.match(synced.adSync!.error!, /超时/)
    await aiManager.saveSettings({ syncAds: false })
    await aiManager.run('manual')
    assert.equal(syncCalls, 2, '关掉开关就不同步')
    adConnection = 'none'

    // 9. 48 小时没处理的作废
    now += 3 * DAY
    state = await aiManager.state()
    assert.equal(state.pending.filter((item) => item.status === 'pending').length, 0)

    // 10. 设置合并：只改一项不丢别的
    const saved = await aiManager.saveSettings({ areas: { ads: false } as any })
    assert.equal(saved.areas.content, true)
    assert.equal(saved.areas.ads, false)
    assert.equal(saved.limits.variants, 10)

    // 11. 本月投放数：计划日报没同步到时用素材日报加总；都没有时说清楚最新到哪天（真实数据库）
    const { gmvMaxRepo, closeGmvMaxSqlite } = await import('../src/main/modules/tiktok-gmv-max/sqlite')
    setAiManagerTestDependencies({ now: () => now })
    const day = (offset: number) => { const d = new Date(now + offset * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
    const creative = (id: string, statDate: string, cost: number, revenue: number, syncedAt: number) => gmvMaxRepo.saveCreativeMetric({ id, campaignId: 'cmp1', storeId: 's', creativeId: 'cr1', itemGroupId: 'g', creativeName: 'x', source: 'video', statDate, cost: String(cost), grossRevenue: String(revenue), roi: '0', orders: '1', cpa: '0', ctr: '0', playDepth: '0', raw: {}, syncedAt } as any)
    creative('old', '2026-11-20', 50, 100, now)
    let stats = (await aiManager.state()).stats
    assert.equal(stats.adSource, 'none')
    assert.equal(stats.dataThrough, '2026-11-20')
    assert.deepEqual(stats.adIssue, { kind: 'stale', since: '2026-11-20' }, '数据停了好几天')
    assert.equal(stats.recent?.cost, 50, '本月没数据时给最近 7 天参考')
    const monthDay = day(0).slice(0, 8) + '01'
    creative('m1', monthDay, 100, 300, now - 1000)
    creative('m1b', monthDay, 120, 360, now)
    stats = (await aiManager.state()).stats
    assert.equal(stats.adSource, 'creative')
    assert.equal(stats.adCost, 120, '同一素材同一天只算最后一次同步')
    assert.equal(stats.adGmv, 360)
    gmvMaxRepo.saveMetric({ id: 'cm1', campaignId: 'cmp1', advertiserId: 'a', statDate: monthDay, cost: '200', grossRevenue: '700', syncedAt: now } as any)
    stats = (await aiManager.state()).stats
    assert.equal(stats.adSource, 'campaign')
    assert.equal(stats.adGmv, 700)
    closeGmvMaxSqlite()

    console.log('ai-manager smoke passed')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
