/** 全自动整条流程：刹车、投放护栏、达人护栏、每小时执行。平台和投放都是假的，不碰真账号。 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime, getAppPaths } from '../src/main/lib/paths'
import type { AdActionFacts } from '../src/main/modules/ai-manager/adGuard'

const HOUR = 3_600_000

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-full-auto-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    // 上次回消息回到一半软件关了，留下一条「正在做」的
    const dbPath = path.join(getAppPaths().dbDir, 'ai-manager.json')
    await mkdir(path.dirname(dbPath), { recursive: true })
    await writeFile(dbPath, JSON.stringify({ actions: [{ id: 'cut', at: new Date(2026, 11, 22, 10).getTime(), key: 'creators:reply:auto:s1:z@1', tool: 'creator_reply', title: '', reason: '', by: 'auto', status: 'running', size: 4 }] }))
    const { aiManager, setAiManagerTestDependencies } = await import('../src/main/modules/ai-manager/service')
    const { shiftDay } = await import('../src/main/modules/ai-manager/insights')
    let now = new Date(2026, 11, 23, 10, 0, 0).getTime()
    const today = '2026-12-23'
    const profits: Record<string, number> = {}
    let variantFails = false
    let variantCalls = 0
    let autopilotList: any[] = []
    let recs: any[] = []
    let todaySpend: number | null = 5_000_000
    let facts: AdActionFacts | null = null
    let found: any[] = []
    let sentBefore = 0
    const adCalls: Array<{ id: string; override?: unknown }> = []
    const asked: any[] = []
    const sent: any[] = []
    let creatorFails = false
    let during: () => unknown = () => undefined

    const goodFacts: AdActionFacts = {
      kind: 'roi_down', campaignId: 'c1', from: 7, to: 5.6, currency: 'VND', roi7d: 6.88, breakEvenRoi: 2.36, orders7d: 144, spend7d: 700_000, accountSpend7d: 60_000_000,
      accountAvgDailySpend: 8_700_000, todaySpend: 5_000_000, raisedTodayTotal: 0, lastChangeAt: now - 20 * 24 * HOUR, belowBreakEvenDays: 0, dataThrough: '2026-12-22', today, marginKnown: true,
    }
    const roiRec = (id: string) => ({
      id, campaignId: 'c1', bindingId: 'b', kind: 'scale_up', actionType: 'roi', status: 'pending', risk: 'low', preset: 'balanced', shadow: true,
      currentBudget: '6000000', proposedBudget: '6000000', currentRoasBid: '7', proposedRoasBid: '5.6', reason: 'x', evidence: { consecutiveDays: 7, totalOrders: '144', averageRoi: '6.88', averageBudgetUtilization: '0.02' },
      profitGuard: { complete: true, contributionMarginRate: '0.42', breakEvenRoi: '2.36' }, reversible: true, rollbackPayload: { roasBid: '7' }, idempotencyKey: id, createdAt: now - HOUR, updatedAt: now,
    })
    const variant = (id: string) => ({ id, kind: 'replenish', productId: 'p1', productName: '耳环', creativeId: id, title: `补素材 ${id}`, reason: '理由', action: { type: 'plan', source: 'creative' }, status: 'pending' })
    const reply = (id: string, text: string, answer = 'Cảm ơn bạn nha') => ({
      key: `creators:reply:s1:${id}@${now}`, tool: 'creator_reply', area: 'creators', title: '回复 1 位达人的新消息', reason: '有人没回', priority: 1, guard: '', undoable: false, weight: 1, size: 1,
      people: [{ id, handle: id, note: '' }], chats: [{ id, handle: id, them: text, reply: answer, at: now }],
      payload: { type: 'creator', op: 'reply', shopId: 's1', replies: [{ conversationId: id, text: answer, zh: '谢谢你', seenAt: now }] }, check: { replies: { [id]: { incoming: [text], confidence: 'high' } } },
    })

    setAiManagerTestDependencies({
      now: () => now,
      autopilotProposals: async () => autopilotList,
      gmv: () => ({ recommendations: recs, campaigns: [{ id: 'c1', name: '试跑计划' } as any] }),
      gmvAlerts: () => [], topFixes: async () => undefined as any,
      adTotals: () => ({ gmv: 0, cost: 0, adSource: 'campaign', dataThrough: '2026-12-22', currency: 'VND', recent: null, adIssue: null }),
      adConnection: () => 'valid', syncAds: async () => undefined, evaluateAds: async () => undefined, syncToday: async () => undefined,
      adSyncedAt: () => now, todaySpend: async () => todaySpend,
      adRange: () => ({ gmv: 0, cost: 0, currency: 'VND' }),
      productDaily: (from, to) => {
        const rows: any[] = []
        // 花费 100，毛利率 100%：成交 = 利润 + 100
        for (let day = from; day <= to && day < today; day = shiftDay(day, 1)) rows.push({ productId: '1', statDay: day, revenue: (profits[day] ?? 1000) + 100, cost: 100, orders: 1 })
        return rows
      },
      margins: () => new Map([['1', { marginRate: 1 }]]),
      profitReviewData: async () => ({ campaigns: [], creatives: [], videoIds: new Map() }),
      startVariant: async () => { variantCalls += 1; if (variantFails) throw new Error('出片服务不可用'); return { runId: `r${variantCalls}`, conversationId: 'c' } },
      variantStatus: async () => ({ status: 'running' }), isViralProduct: async () => false, startViralVariant: async () => null,
      adFacts: async (_id, _now, raised) => facts && { ...facts, raisedTodayTotal: raised },
      approveGmv: async (id, override) => { adCalls.push({ id, override }); return { status: 'executed' } },
      creatorCandidates: async (input) => { asked.push(input.settings.permissions); return found.filter((item) => input.settings.permissions[item.tool as 'creator_reply'] !== 'off') },
      creatorSplitContext: async (input) => ({ ...input, contacted: new Set(), waiting: new Set() }),
      executeCreator: async (payload: any) => { sent.push(payload); await during(); if (creatorFails) throw new Error('页面打不开'); sentBefore += 1; return { result: '已回复', route: '/x', size: 1, delivered: 1 } },
    } as any)

    const base = await aiManager.saveSettings({ enabled: true, useAi: false, mode: 'auto', syncAds: true, areas: { content: true, ads: true, creators: true, publish: false, launch: false } as any, caps: { ads: { maxDailySpend: 11_000_000 } } as any })
    const permit = (patch: Record<string, string>) => aiManager.saveSettings({ permissions: { ...base.permissions, ...patch } as any })
    await permit({ variants: 'auto', ads_scale_up: 'auto', ads_stop_loss: 'auto', creator_reply: 'auto' })
    const pendingOf = async (tool: string) => (await aiManager.state()).pending.filter((item) => item.tool === tool && item.status === 'pending')

    // 1. 投放：从没做成过 → 先等你；你批准做成一次 → 之后自己做，而且幅度压到 10%
    recs = [roiRec('rec1')]
    facts = goodFacts
    await aiManager.run('manual')
    assert.equal(adCalls.length, 0, '没试过不自动改')
    let [ad] = await pendingOf('ads_scale_up')
    assert.equal(ad!.waitReason, 'over_cap')
    assert.match(ad!.waitNote!, /第一次先等你批准/)
    await aiManager.approve(ad!.id)
    assert.deepEqual(adCalls.pop(), { id: 'rec1', override: undefined }, '你批准的照原样做')
    recs = [roiRec('rec2')]
    now += HOUR
    await aiManager.run('manual')
    assert.deepEqual(adCalls, [{ id: 'rec2', override: { roasBid: 6.3 } }], '自己做时只降 10%')
    const auto = (await aiManager.state()).actions.find((item) => item.key === 'gmv:rec2')!
    assert.equal(auto.change!.to, '6.3', '记录里写的是真的改成多少')
    assert.equal(auto.extraSpend, 100_000)

    // 2. 数取不全、超过每天上限、今天花费不知道：都不自动改
    for (const [bad, expected] of [[null, /取不全/], [{ ...goodFacts, accountAvgDailySpend: 10_950_000 }, /超过上限/], [{ ...goodFacts, todaySpend: null }, /今天花了多少还不知道/], [{ ...goodFacts, roi7d: 2 }, /亏着钱/]] as Array<[AdActionFacts | null, RegExp]>) {
      facts = bad
      recs = [roiRec(`rec-${now}`)]
      now += HOUR
      await aiManager.run('manual')
      ;[ad] = await pendingOf('ads_scale_up')
      assert.match(ad!.waitNote!, expected)
    }
    assert.equal(adCalls.length, 1)
    // 改到一半断了、说不准改没改成的，也占今天的放量额度；撤回了的才不算
    const cutOff = { id: 'half', at: now, key: 'claude:ads:c1:budget:x', tool: 'ads_scale_up' as const, title: '加预算', reason: 'x', by: 'approved' as const, status: 'failed' as const, extraSpend: 11_000_000 }
    await aiManager.recordAction(cutOff)
    facts = goodFacts
    recs = [roiRec('rec-half')]
    now += 60_000
    await aiManager.run('manual')
    ;[ad] = await pendingOf('ads_scale_up')
    assert.match(ad!.waitNote!, /超过上限/)
    assert.equal(adCalls.length, 1)
    await aiManager.recordAction({ ...cutOff, status: 'undone' })

    // 3. 今天花超了：投放刹住，做视频照常
    todaySpend = 12_000_000
    facts = goodFacts
    recs = [roiRec('rec3')]
    autopilotList = [variant('7100000000000000001')]
    now += HOUR
    await aiManager.run('manual')
    ;[ad] = await pendingOf('ads_scale_up')
    assert.equal(ad!.waitReason, 'braked')
    assert.match(ad!.waitNote!, /超过每天上限/)
    assert.equal(variantCalls, 1)
    let state = await aiManager.state()
    assert.ok(state.brakes!.some((item) => item.key === 'ads_spend' && !item.canResume))
    assert.ok(state.digest!.done.length && state.digest!.profit.length && state.digest!.todo.length)
    todaySpend = 5_000_000
    recs = []

    // 4. 连着失败 2 次就停，剩下的等你；点恢复又能做
    variantFails = true
    autopilotList = ['2', '3', '4'].map((id) => variant(`710000000000000000${id}`))
    now += HOUR
    await aiManager.run('manual')
    assert.equal(variantCalls, 3, '第 3 件没再试')
    assert.equal((await pendingOf('variants'))[0]!.waitReason, 'braked')
    await aiManager.resumeTool('brake:failures:variants')
    variantFails = false
    autopilotList = [variant('7100000000000000005')]
    now += HOUR
    await aiManager.run('manual')
    assert.equal(variantCalls, 4)

    // 5. 达人回消息：没看着发过一批 → 每小时不收也不发；你批准成功一次后，普通话自己回，谈钱的留给你
    autopilotList = []
    found = [reply('a1', 'Cảm ơn shop')]
    asked.length = 0
    assert.equal(await aiManager.creatorsHourly(now), 0)
    assert.equal(asked.length, 0, '闸门没开不去收，不花点数')
    await aiManager.run('manual')
    const [first] = await pendingOf('creator_reply')
    assert.equal(sent.length, 0)
    await aiManager.approve(first!.id)
    assert.equal(sent.length, 1)
    now += HOUR
    found = [reply('a2', 'Cảm ơn shop'), reply('a3', 'Shop tăng hoa hồng lên 30% nhé')]
    asked.length = 0
    assert.equal(await aiManager.creatorsHourly(now), 1)
    assert.deepEqual(sent.map((item) => item.replies[0].conversationId), ['a1', 'a2'], '谈佣金的没自动回')
    assert.equal(asked[0].creator_invite, 'off', '每小时只收放开的那几类')
    assert.equal(await aiManager.creatorsHourly(new Date(2026, 11, 23, 23, 0).getTime()), 0, '晚上不发')

    // 6. 利润连跌 3 天：全停，要你点恢复；每小时执行也停
    Object.assign(profits, { '2026-12-19': 1000, '2026-12-20': 800, '2026-12-21': 600, '2026-12-22': 400 })
    now = new Date(2026, 11, 23, 20, 0).getTime()
    found = [reply('a4', 'Cảm ơn shop')]
    assert.equal(await aiManager.creatorsHourly(now), 0)
    autopilotList = [variant('7100000000000000006')]
    await aiManager.run('manual')
    assert.equal(variantCalls, 4)
    state = await aiManager.state()
    assert.match(state.brakes!.find((item) => item.key === 'profit_down')!.reason, /连跌 3 天/)
    profits['2026-12-22'] = 5000
    assert.ok((await aiManager.state()).brakes!.some((item) => item.key === 'profit_down'), '利润回来了也要你点恢复')
    await aiManager.resumeTool('brake:profit_down')
    assert.ok(!(await aiManager.state()).brakes!.some((item) => item.key === 'profit_down'))
    assert.equal(await aiManager.creatorsHourly(now), 1)

    // 6.5 停更请再拍：有自己的开关。「催视频」还是等批准，也不影响；没开就一直等你，开了、你看着发成功过一批才自己发
    const ask = (id: string) => ({
      key: `creators:comeback:s1:${id}`, tool: 'creator_nudge', area: 'creators', title: '请 1 位停更的出单达人再拍', reason: '停更', priority: 1, guard: '', undoable: false, weight: 1, size: 1, forceApprove: true,
      payload: { type: 'creator', op: 'comeback', shopId: 's1', creators: [{ creatorId: id, handle: `h${id}`, nickname: '', text: 'x' }] }, people: [{ id, handle: `h${id}` }],
    })
    autopilotList = []
    found = [ask('901')]
    const before = sent.length
    await permit({ creator_nudge: 'auto', creator_reply: 'approve' })
    await aiManager.run('manual')
    assert.equal(sent.length, before, '催视频设成自动，不带上请再拍')
    await permit({ creator_nudge: 'approve', creator_reply: 'approve' })
    await aiManager.approve((await pendingOf('creator_nudge'))[0]!.id)
    assert.equal(sent.length, before + 1)
    now += HOUR / 2
    found = [ask('902')]
    assert.equal(await aiManager.creatorsHourly(now), 0, '开关没开')
    const saved = await aiManager.saveSettings({ caps: { creators: { kinds: { comeback: { auto: true } } } } as any })
    assert.deepEqual([saved.caps.creators.kinds.comeback, saved.caps.creators.kinds.newstyle.auto, saved.caps.ads.maxDailySpend], [{ auto: true, perShop: 3 }, false, 11_000_000], '只改这一项')
    assert.equal(await aiManager.creatorsHourly(now), 1)
    assert.deepEqual([sent.at(-1).creators[0].creatorId, sent.at(-1).auto], ['902', true])
    found = [ask('903')]
    await aiManager.run('manual')
    assert.equal(sent.at(-1).creators[0].creatorId, '903', '每天看店时也一样')
    await permit({ creator_reply: 'auto' })

    // 6.6 回消息回到一半软件关了：已经记了一笔，重开后收尾，照样占今天的额度
    const disk = async () => JSON.parse(await readFile(dbPath, 'utf8'))
    let half: any
    found = [reply('a6', 'Cảm ơn shop')]
    during = async () => { half = structuredClone((await disk()).actions.find((item: any) => item.key.includes('a6@'))) }
    now += HOUR / 6
    await aiManager.creatorsHourly(now)
    during = () => undefined
    assert.deepEqual([half?.status, half?.size, half?.by], ['running', 1, 'auto'])
    const doneNow = (await aiManager.state()).actions.filter((item) => item.key?.includes('a6@'))
    assert.deepEqual(doneNow.map((item) => item.status), ['done'], '做完只留一条')

    const cut = (await aiManager.state()).actions.find((item) => item.id === 'cut')!
    assert.deepEqual([cut.status, cut.size], ['done', 4], '重开后收尾，人数还在')

    // 7. 一键全停：只建议 / 关掉区域都立刻不做
    await aiManager.saveSettings({ mode: 'suggest' })
    found = [reply('a5', 'Cảm ơn shop')]
    assert.equal(await aiManager.creatorsHourly(now), 0)

    // 8. 每周复盘存下来
    await aiManager.review(now)
    assert.ok((await aiManager.state()).profitReview!.rows.length > 0)
    console.log('ai manager full auto smoke passed')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
