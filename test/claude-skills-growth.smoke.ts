import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { normalizeAiManagerSettings, type AiManagerAction } from '../src/shared/aiManager'
import type { AdActionFacts } from '../src/main/modules/ai-manager/adGuard'

/** Claude 看投放、改投放、管达人、批待办：对不上不做，上限绕不过，原文一字不改 */
const DAY = 86_400_000
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-skill-growth-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  process.env.VIDEOGENERATE_USER_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  globalThis.fetch = async () => { throw new Error('测试里不许联网') }
  try {
    const { growthOpsSkills, setGrowthOpsTestDependencies } = await import('../src/main/modules/ai-manager/claudeSkills/growthOps')
    const { judgeAdChange } = await import('../src/main/modules/ai-manager/claudeSkills/growthOpsAds')
    const { hideContacts } = await import('../src/main/modules/ai-manager/claudeSkills/growthOpsDeps')
    const skill = (name: string) => growthOpsSkills.find((item) => item.do === name)!
    assert.equal(new Set(growthOpsSkills.map((item) => item.do)).size, growthOpsSkills.length)
    for (const item of growthOpsSkills) {
      assert.ok(item.about && item.max > 0 && item.example.do === item.do, item.do)
      item.check?.(item.example)
    }

    let now = Date.parse('2026-12-23T03:00:00Z')
    const start = now
    const base = () => {
      const settings = normalizeAiManagerSettings({ enabled: true })
      settings.caps.ads.maxDailySpend = 5_000_000
      return settings
    }
    let settings = base()
    let actions: AiManagerAction[] = []
    let proposals: any[] = []
    let brakes: any[] = []
    let running = false
    let off = new Set<string>()
    const writes: any[] = []
    const context = { orderId: 'order-1', now: () => now, wait: async (ms: number) => { now += ms }, update: async () => undefined, groupOn: async (group: string) => !off.has(group) } as any
    const run = (command: any, ctx = context) => { const item = skill(command.do); item.check?.(command); return item.run(command, ctx) }
    const denied = async (command: any, why: RegExp, ctx = context) => {
      const before = writes.length
      const result = await Promise.resolve().then(() => run(command, ctx)).then((value) => { assert.notEqual(value.status, 'done', value.message); return value.message }, (error) => error.message as string)
      assert.match(result, why)
      assert.equal(writes.length, before, `不许动：${result}`)
    }

    /* ---------------- 投放 ---------------- */
    const facts: AdActionFacts = {
      kind: 'budget_up', campaignId: 'c1', from: 1_000_000, to: 1_100_000, currency: 'VND', roi7d: 6, breakEvenRoi: 2, settlementBreakEven: 3, orders7d: 30, spend7d: 700_000, accountSpend7d: 7_000_000,
      accountAvgDailySpend: 1_000_000, todaySpend: 300_000, raisedTodayTotal: 0, lastChangeAt: now - 5 * DAY, belowBreakEvenDays: 0, dataThrough: '2026-12-22', today: '2026-12-23', marginKnown: true,
    }
    let patch: Partial<AdActionFacts> = {}
    let campaign: any
    let state = 'connected'
    let applyMode = 'ok'
    let recs: any[] = []
    let synced = true
    /** 直接办事的记录：上一份问过、这一份是你又说的话 */
    let records: any[] = []
    const asked = (value: any) => { records = [{ id: 'order-1', userSaid: '好，加吧', at: now, results: [] }, { id: 'order-0', userSaid: '看看投放', at: now - 60_000, results: [value] }] }
    const reset = () => {
      settings = base(); actions = []; proposals = []; brakes = []; running = false; off = new Set(); patch = {}; state = 'connected'; applyMode = 'ok'; recs = []; synced = true; records = []
      campaign = { id: 'c1', bindingId: 'b1', advertiserId: 'a', storeId: 's', name: '耳环计划', operationStatus: 'ENABLE', budget: '1000000', roasBid: '5', lastSyncedAt: 0, raw: {} }
    }
    reset()
    let people = [{ creatorId: '1', handle: 'amy', nickname: 'Amy', level: 'B', gmv30: 900, orders: 3, samplesShipped: 1, noVideo: 0, blocked: false, blockHint: false, followers: 10 }] as any[]
    let pool: any[] = []
    let chats: any[] = []
    let marks: any[] = []
    let created: any
    let taskItems = (input: any) => input.creators.map((item: any) => ({ handle: item.handle, status: 'done' }))
    let planSkip: Record<string, string> = {}
    setGrowthOpsTestDependencies({
      manager: async () => ({ settings, running, proposals, actions, paused: {}, brakes }),
      recordAction: async (action) => { actions = [action, ...actions.filter((item) => item.id !== action.id)] },
      approve: async (id) => { writes.push(['approve', id]); const item = proposals.find((entry) => entry.id === id); item.status = 'done'; return item },
      skip: async (id) => { writes.push(['skip', id]); return proposals.find((entry) => entry.id === id) },
      records: async () => records,
      undo: async (id) => { writes.push(['undo', id]); return actions.find((item) => item.id === id)! },
      syncCampaigns: async () => { if (!synced) throw new Error('GMV_MAX_AUTH_EXPIRED'); campaign.lastSyncedAt = now },
      syncToday: async () => undefined,
      adsData: async () => ({
        campaigns: [{ ...campaign }], bindings: [{ id: 'b1', connectionId: 'x', advertiserId: 'a', storeId: 's', storeName: 'LUMÉE', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', active: true } as any], connections: [{ id: 'x', state }], missingStores: [],
        metrics: ['2026-12-10', '2026-12-22', '2026-12-23'].map((statDate) => ({ campaignId: 'c1', statDate, cost: '100', grossRevenue: '500', orders: '2', syncedAt: now })) as any,
      }),
      breakEvens: async () => new Map([['c1', { roi: 3, settled: true }]]),
      adSuggestions: async () => recs,
      adFacts: async (rec, _now, raised) => {
        const kind = rec.actionType === 'status' ? 'pause' : rec.actionType === 'budget' ? (Number(rec.proposedBudget) > Number(rec.currentBudget) ? 'budget_up' : 'budget_down') : Number(rec.proposedRoasBid) > Number(rec.currentRoasBid) ? 'roi_up' : 'roi_down'
        assert.equal(rec.evidence.settlementBreakEven, '3', '真实保本线由软件算好带进去')
        const [from, to] = kind === 'pause' ? [1, 0] : rec.actionType === 'budget' ? [Number(rec.currentBudget), Number(rec.proposedBudget)] : [Number(rec.currentRoasBid), Number(rec.proposedRoasBid)]
        return { ...facts, kind, from: from!, to: to!, raisedTodayTotal: raised, ...patch }
      },
      applyAd: async (input) => {
        writes.push(['apply', input])
        if (applyMode === 'unsure') { recs = [{ campaignId: 'c1', createdAt: now, actionPayload: { source: 'manual' }, writeAttempted: true, platformStateVerified: false, status: 'failed' }]; throw new Error('ETIMEDOUT') }
        if (applyMode === 'clean') { recs = [{ campaignId: 'c1', createdAt: now, actionPayload: { source: 'manual' }, writeAttempted: false, platformStateVerified: true, status: 'failed' }]; throw new Error('GMV_MAX_X') }
        if (input.budget) campaign.budget = String(input.budget)
        if (input.operationStatus) campaign.operationStatus = input.operationStatus
        return { id: 'rec1', status: 'executed', platformStateVerified: applyMode === 'ok', reversible: true } as any
      },
      shops: async () => [{ id: 's1', name: 'LUMÉE' }, { id: 's2', name: 'ARUA' }],
      ledger: async (id) => (id === 's1' ? people : []), pool: async (id) => (id === 's1' ? pool : []), conversations: async (id) => chats.filter((item) => item.shopId === id), marks: async () => marks, queued: async () => new Set(),
      messages: async () => [{ fromMe: false, kind: 'text', text: 'Zalo: 0912 345 678 nhé', at: 1 }] as any,
      sentTo: async () => [{ kind: 'message', text: 'chào', at: 1 }],
      samples: async () => [], videos: async () => [{ creatorId: '1', postedAt: now - 3 * DAY }],
      goods: async () => [{ productId: '99', title: 'Bông tai A-291', stock: 5 }, { productId: '98', title: 'Bông tai A-29', stock: 5 }],
      withDelivery: async (list) => list as any,
      plan: async (input) => { const bad = input.creators.map((item) => planSkip[item.creatorId]).filter(Boolean); return { ready: input.creators.length - bad.length, skipped: Object.fromEntries(bad.map((key) => [key, 1])) } as any },
      create: async (input) => { writes.push(['create', input.kind]); created = input; return { id: 't1' } },
      task: async () => ({ status: 'done', items: taskItems(created) as any }),
    })

    const raise = { do: 'ads_change', store: 'LUMÉE', campaign: 'c1', what: 'budget', from: 1_000_000, to: 1_100_000 }
    const tried: AiManagerAction = { id: 'old', at: now - 9 * DAY, key: 'gmv:1', tool: 'ads_scale_up', title: '', reason: '', by: 'approved', status: 'done', change: { label: '日预算', from: '', to: '' } }

    // 都合规：先记录再改，记进操作记录、能撤
    actions = [tried]
    let result = await run(raise)
    assert.equal(result.status, 'done', result.message)
    assert.deepEqual(writes.pop(), ['apply', { campaignId: 'c1', budget: 1_100_000 }])
    assert.deepEqual([actions[0]!.by, actions[0]!.status, actions[0]!.undo?.recommendationId, actions[0]!.extraSpend], ['auto', 'done', 'rec1', 100_000])
    assert.ok(!actions[0]!.key!.startsWith('gmv:'), '不算「你看着做成过」，不会替店长放开')
    const undoId = actions[0]!.id
    assert.equal((await run({ do: 'ads_undo', action: undoId })).status, 'done')
    assert.deepEqual(writes.pop(), ['undo', undoId])
    await denied({ do: 'ads_undo', action: 'old' }, /不能撤/)
    await denied({ do: 'ads_undo', action: 'nope' }, /没找到/)

    // 伪造当前值、对错店、对错计划、停着的
    const no = async (command: any, why: RegExp, set: () => void = () => undefined) => { reset(); actions = [tried]; set(); await denied(command, why) }
    await no({ ...raise, from: 900_000, to: 950_000 }, /现在是 1,000,000，不是指令里写的 900,000/)
    await no({ ...raise, store: 'ARUA' }, /对不上/)
    await no({ ...raise, campaign: 'c9' }, /没找到这个计划/)
    await no(raise, /停着/, () => { campaign.operationStatus = 'DISABLE' })
    // 超幅度、冷却期、次数、花费上限、数据旧、授权过期：写了 confirmed 也不行
    const hard = async (command: any, why: RegExp, set: () => void = () => undefined) => { await no(command, why, set); await no({ ...command, confirmed: '我同意' }, why, set) }
    await hard({ ...raise, to: 1_300_000 }, /改 30%，一次最多 20%/)
    await hard({ ...raise, to: 500_000 }, /改 50%，一次最多 20%/)
    await hard({ ...raise, what: 'roi', from: 5, to: 4.4 }, /一次最多 10%/)
    await hard(raise, /天前刚改过/, () => { patch = { lastChangeAt: now - DAY } })
    await hard(raise, /到每天 3 次的上限/, () => { actions.push(...[1, 2, 3].map((id) => ({ ...tried, id: String(id), at: now, by: 'auto' as const, key: `gmv:x${id}` }))) })
    await hard(raise, /超过上限/, () => { patch = { accountAvgDailySpend: 4_950_000 } })
    await hard(raise, /上限还是 0/, () => { settings.caps.ads.maxDailySpend = 0 })
    await hard(raise, /今天花了多少还不知道/, () => { patch = { todaySpend: null } })
    await hard(raise, /数据只到/, () => { patch = { dataThrough: '2026-12-20' } })
    await hard(raise, /真实保本 ROI 还算不出/, () => { patch = { settlementBreakEven: null } })
    await hard(raise, /授权过期/, () => { state = 'expired' })
    await hard(raise, /从 TikTok 读计划没成功/, () => { synced = false })
    await hard(raise, /亏着钱/, () => { patch = { roi7d: 2 } })
    await hard(raise, /先停/, () => { brakes = [{ key: 'profit_down', scope: 'all', reason: '利润连跌，先停' }] })
    await hard(raise, /关了这类/, () => { settings.permissions.ads_scale_up = 'off' })
    await hard(raise, /低于你设的底线/, () => { settings.goals.minMarginPct = 50 })
    await hard(raise, /还没核对完/, () => { recs = [{ status: 'failed', writeAttempted: true, updatedAt: now, createdAt: now }] })
    await hard(raise, /店长正在看店/, () => { running = true })
    await hard(raise, /开关关掉/, () => { off.add('ads') })
    await hard({ ...raise, what: 'status', from: 'ENABLE', to: 'DISABLE' }, /还在赚钱/)
    await no({ ...raise, what: 'status', from: 'DISABLE', to: 'ENABLE' }, /重新打开/)
    // 今天已经放量的会合并进花费上限
    await no(raise, /超过上限/, () => { actions.push({ ...tried, id: 'x', at: now, extraSpend: 4_000_000 }) })

    // 要点头的：先带原因回去；照抄原因才做；原因变了又不做；挡在后面的原因一起说
    reset(); actions = [tried]; patch = { orders7d: 5, roi7d: 3.2 }
    result = await run(raise)
    const reason = (result.detail as any).reason as string
    assert.equal(result.status, 'failed')
    assert.match(reason, /没到保本的 1.15 倍/); assert.match(reason, /只有 5 单/)
    assert.equal(writes.length, 0)
    await denied({ ...raise, confirmed: '同意' }, /要你点头/)
    // 记录里没问过、问的是别的计划或别的数、和那次是同一句话、更晚的记录：都不算点过头
    const first = result
    const yes = { ...raise, confirmed: reason }
    await denied(yes, /要你点头/)
    asked({ detail: { ...(first.detail as any), needsConfirm: undefined } }); await denied(yes, /要你点头/)
    asked({ detail: { ...(first.detail as any), about: 'c2:budget:1000000:1100000' } }); await denied(yes, /要你点头/)
    asked({ detail: { ...(first.detail as any), about: 'c1:budget:1000000:1050000' } }); await denied(yes, /要你点头/)
    asked(first); records[1].userSaid = ' 好，加吧 '; await denied(yes, /要你点头/)
    asked(first); records[1].at = now + 1; await denied(yes, /要你点头/)
    asked(first); records.shift(); await denied(yes, /要你点头/)
    asked(first)
    patch = { orders7d: 4, roi7d: 3.2 }
    await denied({ ...raise, confirmed: reason }, /要你点头/)
    patch = { orders7d: 5, roi7d: 3.2, lastChangeAt: now - DAY }
    await denied({ ...raise, confirmed: reason }, /刚改过/)
    patch = { orders7d: 5, roi7d: 3.2 }
    assert.equal((await run({ ...raise, confirmed: reason })).status, 'done')
    writes.length = 0
    // 没亲手试成过也要点头
    reset()
    result = await run(raise)
    assert.match((result.detail as any).reason, /第一次要你点头/)
    // 停主力计划：点头后做
    reset(); patch = { roi7d: 1, belowBreakEvenDays: 5, spend7d: 3_000_000 }
    const pause = { ...raise, what: 'status', from: 'ENABLE', to: 'DISABLE' }
    result = await run(pause)
    assert.match((result.detail as any).reason, /主力计划/)
    asked(result)
    assert.equal((await run({ ...pause, confirmed: (result.detail as any).reason })).status, 'done')
    // 停计划撤回等于放量：刹车、今天花费、每天上限都要过
    const stopped = actions[0]!
    recs = [{ id: 'rec1', campaignId: 'c1', status: 'executed', actionType: 'status', actionPayload: { operationStatus: 'DISABLE' }, currentBudget: '1000000', proposedBudget: '1000000', currentRoasBid: '5', proposedRoasBid: '5', evidence: { settlementBreakEven: '3' }, updatedAt: now, createdAt: now }]
    const back = { do: 'ads_undo', action: stopped.id }
    writes.length = 0
    brakes = [{ key: 'profit_down', scope: 'all', reason: '利润连跌，先停' }]; await denied(back, /先停/); brakes = []
    settings.caps.ads.maxDailySpend = 0; await denied(back, /上限还是 0/)
    settings.caps.ads.maxDailySpend = 1_900_000; await denied(back, /超过上限/)
    settings.caps.ads.maxDailySpend = 5_000_000
    patch = { todaySpend: null }; await denied(back, /还不知道/)
    patch = { todaySpend: 4_500_000 }; await denied(back, /超过上限/); patch = {}
    actions.push({ ...tried, id: 'more', at: now, status: 'failed', extraSpend: 3_500_000 }); await denied(back, /超过上限/); actions.pop()
    const kept = recs; recs = []; await denied(back, /找不到/); recs = kept
    off.add('ads'); await denied(back, /开关关掉/); off.clear()
    assert.equal((await run(back)).status, 'done')
    assert.deepEqual(writes.pop(), ['undo', stopped.id])
    assert.deepEqual([actions[0]!.tool, actions[0]!.status, actions[0]!.extraSpend], ['ads_scale_up', 'done', 1_000_000], '撤回也占今天的额度')
    // 降预算撤回：只算加回去的那一截
    reset(); campaign.budget = '800000'
    recs = [{ ...kept[0], actionType: 'budget', actionPayload: {}, proposedBudget: '800000' }]
    actions = [{ ...stopped, change: { label: '日预算', from: '1,000,000', to: '800,000' } }]
    settings.caps.ads.maxDailySpend = 1_100_000; await denied(back, /超过上限/)
    settings.caps.ads.maxDailySpend = 1_200_000; assert.equal((await run(back)).status, 'done')
    writes.length = 0
    // 前面的原因放行后，后面的 block 仍然拦
    assert.match(judgeAdChange({ ...facts, kind: 'roi_down', from: 3.4, to: 3.2, roi7d: 5, orders7d: 2 }, settings, start).stop!, /不能再降/)
    assert.ok(judgeAdChange({ ...facts, currency: '' }, settings, start).stop)

    // 结果说不准：写 partial、占次数；确定没写出去的才说没改
    for (const [mode, status] of [['unsure', 'partial'], ['clean', 'failed'], ['mismatch', 'partial']] as const) {
      reset(); actions = [tried]; applyMode = mode
      assert.equal((await run(raise)).status, status, mode)
      assert.equal(writes.length, 1); writes.length = 0
    }

    // 看投放
    reset()
    const ads = (await run({ do: 'ads', store: 'LUMÉE' })).detail as any
    assert.deepEqual(ads.campaigns[0].last7, { spend: 100, gmv: 500, orders: 2, roi: 5, days: 1 }, '今天没过完不算')
    assert.equal(ads.campaigns[0].last30.spend, 200)
    assert.deepEqual([ads.campaigns[0].breakEven, ads.campaigns[0].dataThrough, ads.campaigns[0].auth], [3, '2026-12-22', '有效'])

    /* ---------------- 达人 ---------------- */
    reset()
    const words = 'Chào Amy! Shop có mẫu mới nè.'
    const dm = { do: 'message', shop: 'LUMÉE', to: [{ handle: '@Amy', text: words }] }
    result = await run(dm)
    assert.equal(result.status, 'done', result.message)
    assert.equal(created.texts['1'], words, '一字不改')
    assert.deepEqual(created.window, { from: '09:00', to: '21:00' })
    assert.deepEqual([actions[0]!.tool, actions[0]!.by, actions[0]!.size, actions[0]!.taskIds], ['creator_nudge', 'auto', 1, ['t1']])
    writes.length = 0
    const noDm = async (why: RegExp, set: () => void) => { reset(); people = [{ ...people[0], level: 'B', blocked: false }]; chats = []; marks = []; planSkip = {}; set(); await denied(dm, why) }
    await noDm(/30 天内私信过/, () => { marks = [{ shopId: 's2', creatorId: '1', messagedAt: now - 20 * DAY, messages: 1 }] })
    await noDm(/7 天内还在聊/, () => { chats = [{ shopId: 's2', creatorId: '1', handle: 'amy', lastAt: now - 2 * DAY, lastFromMe: true }] })
    await noDm(/有话还没回/, () => { chats = [{ shopId: 's1', creatorId: '1', handle: 'amy', lastAt: now - 20 * DAY, unreply: true }] })
    await noDm(/拉黑/, () => { people[0].blocked = true })
    await noDm(/C 级/, () => { people[0].level = 'C' })
    await noDm(/5 条/, () => { marks = [{ shopId: 's1', creatorId: '1', messages: 5 }] })
    await noDm(/只还能发 0 条/, () => { actions = [{ id: 'a', at: now, tool: 'creator_reply', key: 'creators:reply:auto:s2:x', by: 'auto', status: 'done', size: 20, title: '', reason: '' }] })
    await noDm(/一天内刚私信过/, () => { planSkip = { 1: 'messaged' } })
    await noDm(/开关关掉/, () => { off.add('creators') })
    await noDm(/关了这类/, () => { settings.areas.creators = false })
    reset(); chats = []; marks = []; planSkip = {}; people[0].level = 'B'
    await denied({ ...dm, to: [...dm.to, { handle: 'ghost', text: words }] }, /整个没做.*ghost/)
    await denied({ ...dm, to: [...dm.to, ...dm.to] }, /写重复/)
    for (const body of ['Chào {name}', 'a  b', ' a', '0912345678', 'https://x.vn', '', 5]) await denied({ ...dm, to: [{ handle: 'amy', text: body }] }, /amy/)
    await denied({ ...dm, to: Array(11).fill(dm.to[0]) }, /最多 10/)
    // 说不准的、还在排队的不说成没发
    taskItems = (input) => input.creators.map((item: any) => ({ handle: item.handle, status: 'failed', error: 'OUTREACH_DM_UNSURE' }))
    assert.equal((await run(dm)).status, 'partial')
    reset(); taskItems = (input) => input.creators.map((item: any) => ({ handle: item.handle, status: 'queued' }))
    result = await run(dm); assert.equal(result.status, 'partial'); assert.match(result.message, /别再下一次/)
    taskItems = (input) => input.creators.map((item: any) => ({ handle: item.handle, status: 'done' }))
    writes.length = 0

    reset()
    const invite = { do: 'invite', shop: 'LUMÉE', handles: ['amy'], text: 'Chào bạn!', products: [{ product: 'A-291', commission: 15 }] }
    result = await run(invite)
    assert.equal(result.status, 'done', result.message)
    assert.deepEqual([created.products[0].productId, created.products[0].commission, created.products[0].adsCommission, created.freeSample, created.sampleAutoReview, created.creators[0].collaborated], ['99', 15, 3, false, false, true])
    settings.creators.adsCommission = 5; await run(invite)
    assert.deepEqual([created.products[0].commission, created.products[0].adsCommission], [15, 5], '广告佣金按店长设置')
    writes.length = 0
    await denied({ ...invite, products: [{ product: 'A-291', commission: 16 }] }, /超过你设的 15%/)
    await denied({ ...invite, products: [{ product: 'A-2', commission: 5 }] }, /没找到/)
    await denied({ ...invite, handles: Array(21).fill('amy') }, /最多 20/)
    planSkip = { 1: 'collaborated' }; await denied(invite, /已经合作过/); planSkip = {}

    // 看的不带联系方式
    for (const line of ['Địa chỉ của em là 12 Lê Lợi, Quận 1', 'địa chỉ em ở 12 Lê Lợi', 'Địa chỉ: 12 Lê Lợi', 'Zalo em là lananh88', 'zalo của mình là lananh88 nhé', '我的地址是 12 Lê Lợi', '微信号 lananh88']) assert.ok(!/Lê Lợi|lananh88/.test(hideContacts(line)!), hideContacts(line))
    for (const line of ['Zalo: 0912 345 678', 'zalo 0912.345.678', 'Zalo em là 0912-345-678 nhé', 'sđt +84 912 345 678', 'Zalo em là +84912345678', 'telegram: (091) 234 5678', 'zalo.me/0912345678']) assert.ok(!/\d{3}/.test(hideContacts(line)!), hideContacts(line))
    assert.equal(hideContacts('Bông tai đẹp quá, em nhận mẫu nhé 15%'), 'Bông tai đẹp quá, em nhận mẫu nhé 15%')
    assert.ok(!/\d{4}/.test(hideContacts('gọi +84 912.345.678 hoặc a@b.vn')!))
    chats = [{ shopId: 's1', conversationId: 'k', creatorId: '1', handle: 'amy', lastText: 'zalo.me/0912345678', lastAt: 5, unreply: true }]
    const chat = JSON.stringify((await run({ do: 'chat', shop: 'LUMÉE', handle: 'amy' })).detail)
    assert.ok(!/0912/.test(chat), chat); assert.match(chat, /chào/)
    const row = ((await run({ do: 'creators', shop: 'LUMÉE' })).detail as any)[0].creators[0]
    assert.deepEqual([row.handle, row.gmv30, row.quietDays, row.unanswered], ['amy', 900, 3, true])
    assert.equal(writes.length, 0, '只看的不动')

    /* ---------------- 待批准 ---------------- */
    reset()
    const proposal = (id: string, area: string, extra = {}) => ({ id, area, key: id, tool: 'variants', title: id, reason: 'x', status: 'pending', createdAt: now, expiresAt: now + DAY, ...extra })
    proposals = [proposal('p1', 'ads'), proposal('p2', 'content'), proposal('p3', 'creators', { people: [{ id: 'm1', handle: 'amy' }] }), proposal('p4', 'ads', { expiresAt: now - 1 }), proposal('p5', 'publish')]
    assert.equal(((await run({ do: 'proposals' })).detail as any[]).length, 4)
    assert.deepEqual(await Promise.all(['p1', 'p2', 'p3', 'p5'].map((id) => skill('approve').groupOf!({ id }))), ['ads', 'make', 'creators', 'publish'])
    off = new Set(['ads'])
    await denied({ do: 'approve', id: 'p1' }, /投放这组开关没打开/)
    await denied({ do: 'skip', id: 'p1' }, /投放这组开关没打开/)
    await denied({ do: 'approve', id: 'p2' }, /开关没打开/, { ...context, groupOn: undefined })
    await denied({ do: 'approve', id: 'p4' }, /不在待批准里/)
    await denied({ do: 'approve', id: 'p3', exclude: ['谁'] }, /不在这件事里/)
    assert.equal((await run({ do: 'approve', id: 'p2' })).status, 'done')
    assert.equal((await run({ do: 'skip', id: 'p5' })).status, 'done')
    assert.deepEqual(writes, [['approve', 'p2'], ['skip', 'p5']])
    await denied({ do: 'approve', id: 'p2' }, /不在待批准里/)
    // 没做成的、断在半路的：看得到，但 Claude 批不了
    proposals = [proposal('f1', 'content', { status: 'failed' }), proposal('f2', 'content', { status: 'running' })]
    assert.equal(((await run({ do: 'proposals' })).detail as any[])[0].mustBeUser, true)
    await denied({ do: 'approve', id: 'f1' }, /要你先去核对/)
    await denied({ do: 'approve', id: 'f2' }, /不在待批准里/)

    // 批准投放待办：和 ads_change 同一套检查
    const up = { id: 'r1', campaignId: 'c1', status: 'pending', kind: 'scale_up', actionType: 'budget', actionPayload: {}, currentBudget: '1000000', proposedBudget: '1100000', currentRoasBid: '5', proposedRoasBid: '5', evidence: {}, createdAt: now, updatedAt: now }
    const ok = { do: 'approve', id: 'ad' }
    const ready = (rec: any = {}, item: any = {}) => { reset(); writes.length = 0; actions = [tried]; recs = [{ ...up, ...rec }]; proposals = [proposal('ad', 'ads', { key: 'gmv:r1', tool: 'ads_scale_up', ...item })] }
    ready(); assert.equal((await run(ok)).status, 'done'); assert.deepEqual(writes, [['approve', 'ad']])
    const stop = async (why: RegExp, set: () => void, rec: any = {}, item: any = {}) => { ready(rec, item); set(); await denied(ok, why); await denied({ ...ok, confirmed: '我同意' }, why) }
    await stop(/亏着钱/, () => { patch = { roi7d: 1.1 } })
    await stop(/刚改过/, () => { patch = { lastChangeAt: now - 3600e3 } })
    await stop(/超过上限/, () => { patch = { accountAvgDailySpend: 9e6 } })
    await stop(/超过上限/, () => { actions.push({ ...tried, id: 'x', at: now, status: 'failed', extraSpend: 4e6 }) })
    await stop(/到每天 0 次/, () => { settings.limits.ads_scale_up = 0 })
    await stop(/先停/, () => { brakes = [{ key: 'profit_down', scope: 'all', reason: '利润连跌，先停' }] })
    await stop(/授权过期/, () => { state = 'expired' })
    await stop(/不是建议里写的/, () => { campaign.budget = '1050000' })
    await stop(/一次最多 20%/, () => undefined, { proposedBudget: '1500000' })
    await stop(/同时改/, () => undefined, { proposedRoasBid: '4.8' })
    await stop(/自己批/, () => undefined, { actionType: 'session' })
    await stop(/已经处理过/, () => undefined, { status: 'executed' })
    await stop(/找不到/, () => undefined, {}, { key: 'other' })
    // 没亲手试成过：先问，点过头才批
    ready(); actions = []
    result = await run(ok)
    assert.match((result.detail as any).reason, /第一次要你点头/); assert.equal(writes.length, 0)
    asked(result); assert.equal((await run({ ...ok, confirmed: (result.detail as any).reason })).status, 'done')
    // 停素材：过刹车和授权，再要你点头；换素材不批
    const cut = { kind: 'scale_down', actionType: 'creative', actionPayload: { operation: 'REMOVE' } }
    const cutItem = { tool: 'ads_stop_loss' }
    await stop(/先停/, () => { brakes = [{ key: 'profit_down', scope: 'all', reason: '利润连跌，先停' }] }, cut, cutItem)
    await stop(/授权过期/, () => { state = 'expired' }, cut, cutItem)
    await stop(/自己批/, () => undefined, { ...cut, actionPayload: { operation: 'ROTATE' } }, cutItem)
    ready(cut, cutItem); result = await run(ok)
    assert.match((result.detail as any).reason, /停素材要你点头/); assert.equal(writes.length, 0)
    asked(result); assert.equal((await run({ ...ok, confirmed: (result.detail as any).reason })).status, 'done')

    actions = [tried]
    assert.equal(((await run({ do: 'actions' })).detail as any[])[0].canUndo, false)

    // 店长里的两个小方法：快照不写库，记录进得去
    const { aiManager } = await import('../src/main/modules/ai-manager/service')
    const { readdir } = await import('node:fs/promises')
    const files = async () => (await readdir(root, { recursive: true })).filter((name) => String(name).endsWith('ai-manager.json')).length
    assert.equal((await aiManager.snapshot()).actions.length, 0)
    assert.equal(await files(), 0, '只读，不建文件')
    await aiManager.recordAction({ ...tried, at: Date.now(), status: 'running' })
    await aiManager.recordAction({ ...tried, at: Date.now(), status: 'done' })
    assert.deepEqual((await aiManager.snapshot()).actions.map((item) => item.status), ['done'], '同一条只留一份')

    // 店长那边：Claude 批的记成自动做的，不算亲手试成过；没做成、过期的不收；你自己批不受影响
    const { setAiManagerTestDependencies } = await import('../src/main/modules/ai-manager/service')
    const { createJsonStore } = await import('../src/main/modules/content-hub/stores')
    const db = createJsonStore<any>('ai-manager.json', () => ({}))
    setAiManagerTestDependencies({ now: () => now, adFacts: async () => ({ ...facts }), approveGmv: async () => {
      assert.equal((await aiManager.snapshot()).actions.find((item) => item.status === 'running')?.extraSpend, 100_000, '动手前先记下可能多花多少')
      return { status: 'executed' }
    } } as any)
    const payload = { type: 'gmv', recommendationId: 'r1', reversible: true, guarded: true }
    await db.mutate((value) => { value.actions = []; value.proposals = ['m1', 'm2', 'm3', 'm4'].map((id, index) => proposal(id, 'ads', { key: `gmv:${id}`, tool: 'ads_scale_up', payload, ...(index === 1 ? { status: 'failed' } : index === 2 ? { expiresAt: now } : {}) })) })
    await aiManager.approve('m1', {}, true)
    assert.deepEqual((await aiManager.snapshot()).actions.map((item) => [item.by, item.status, item.reason.startsWith('Claude ')]), [['auto', 'done', true]])
    for (const id of ['m2', 'm3']) await assert.rejects(aiManager.approve(id, {}, true), /你自己来批/)
    await aiManager.approve('m4')
    assert.equal((await aiManager.snapshot()).actions[0]!.by, 'approved')
    setAiManagerTestDependencies({})

    // adGuard 传对象：和传编号同一套规则，现值对不上就不给数
    const { buildAdActionFacts } = await import('../src/main/modules/ai-manager/adGuard')
    const { gmvMaxRepo } = await import('../src/main/modules/tiktok-gmv-max/sqlite')
    gmvMaxRepo.saveBinding({ id: 'b1', connectionId: 'x', advertiserId: 'a', advertiserName: 'a', storeId: 's', storeName: 's', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', campaignType: 'PRODUCT', active: true, updatedAt: now })
    gmvMaxRepo.saveCampaign({ ...campaign, campaignType: 'PRODUCT', promotionDaysEnabled: false })
    const draft = { id: 'none', campaignId: 'c1', actionType: 'budget', currentBudget: '1000000', proposedBudget: '1100000.00', currentRoasBid: '5', proposedRoasBid: '5', evidence: {} } as any
    const real = (await buildAdActionFacts(draft, now, 7))!
    assert.deepEqual([real.kind, real.from, real.to, real.raisedTodayTotal, real.dataThrough], ['budget_up', 1_000_000, 1_100_000, 7, ''])
    assert.equal(await buildAdActionFacts({ ...draft, currentBudget: '900000' }, now, 0), null)
    assert.equal(await buildAdActionFacts('none', now, 0), null, '没存进库')
    console.log('claude-skills-growth smoke: ok')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
