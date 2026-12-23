import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { bulkPlan, inApproveAll, OWNER_REPLY_GUARD, soloNotes } from '../src/shared/managerBulk'
import { madeToday, repeatedIds, scopesOf, soloOf } from '../src/main/modules/ai-manager/bulk'

/** 「全部同意」：要你来定的、要先补资料的不一起批；同款同参考不开两条；批之前的清单数得对 */
const REF = '7632944159057267988'
const DAY = 86_400_000
const now0 = new Date(2026, 11, 23, 20).getTime()

function pure() {
  const variant = (id: string, productId = 'a67', extra: any = {}) => ({ id, tool: 'variants', area: 'content', title: id, status: 'pending', createdAt: 1, payload: { type: 'autopilot', proposal: { productId, creativeId: REF } }, ...extra }) as any
  const clone = (id: string, extra: any = {}) => variant(id, 'a67', { tool: 'clone_video', payload: { type: 'clone', productId: 'a67', reference: { id: `creative-ad:${REF}` } }, ...extra })
  assert.deepEqual([...repeatedIds([variant('old'), clone('new', { createdAt: 2 }), variant('else', 'a68'), variant('failed', 'a67', { status: 'failed', createdAt: 9 })])], ['old'], '补素材和复刻照同一条也算重复，留最新的')
  const made = (extra: any) => madeToday({ id: 'x', payload: variant('x').payload, actions: [], proposals: [], works: [], now: now0, ...extra })
  const work = (status: string, at = now0 - 3_600_000) => ({ works: [{ productId: 'a67', creativeId: REF, status, at }] })
  assert.deepEqual([made({}), made(work('done')), made(work('failed')), made(work('done', now0 - DAY)), made(work('running', now0 - DAY)), made({ proposals: [clone('y', { status: 'running' })] })], [false, true, false, false, true, true])

  const creator = (op: string, more: any) => ({ tool: 'creator', area: 'creators', payload: { type: 'creator', op, shopId: 's', ...more } }) as any
  assert.equal(soloOf({ ...creator('reply', { replies: [] }), guard: OWNER_REPLY_GUARD }, new Map()), 'owner')
  assert.equal(soloOf({ ...creator('reply', { replies: [] }), guard: '不编价格' }, new Map()), undefined)
  assert.equal(soloOf(variant('v'), new Map([['a67', 'need_size']])), 'need_size')

  const row = (id: string, item: any, extra: any = {}) => ({ id, title: id, tool: item.tool, status: 'pending', scopes: scopesOf(item, 15), ...extra }) as any
  const items = [
    row('i1', creator('invite', { count: 12 })),
    row('i2', creator('invite', { count: 9, creators: [1, 2, 3], products: [{ commission: 20 }] })),
    row('m1', creator('comeback', { creators: [1, 2] })), row('m2', creator('nudge', { applyIds: ['a', 'b'], creators: { a: 'c1', b: 'c1' } })),
    row('s1', creator('samples', { items: [{ action: 'approve' }, { action: 'approve' }, { action: 'reject' }] })),
    row('v1', variant('v1')), row('g1', { tool: 'ads_scale_up', payload: { type: 'gmv' } }, { change: { label: '日预算', from: '80', to: '92' } }),
    { id: 'r1', title: 'r1', tool: 'reminder', status: 'pending' } as any,
  ]
  assert.deepEqual(bulkPlan(items).map((line) => [line.kind, line.count, line.commission]), [['invite', 15, [15, 20]], ['message', 3, []], ['sample', 2, []], ['sample_no', 1, []], ['video', 1, []], ['ad', 1, []], ['reminder', 1, []]])
  assert.deepEqual(bulkPlan(items).find((line) => line.kind === 'ad')!.items[0]!.change!.to, '92')

  const list = [{ status: 'pending' }, { status: 'pending', solo: 'owner' }, { status: 'pending', solo: 'owner' }, { status: 'pending', claude: { verdict: 'hold', why: '' } }, { status: 'failed' }, { status: 'pending', queued: 'approve' }] as any[]
  assert.equal(list.filter(inApproveAll).length, 1)
  assert.deepEqual(soloNotes(list), [{ key: 'owner', count: 2 }, { key: 'claude', count: 1 }])
}

async function locales() {
  const dir = path.join(__dirname, '../src/renderer/src/locales/ai-manager')
  const shape = (value: any): any => (typeof value === 'string' ? (value.match(/\{\w+\}/g) || []).sort().join() : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shape(item)])))
  const read = async (name: string) => JSON.parse(await readFile(path.join(dir, `${name}.json`), 'utf8')).bulk
  const zh = shape(await read('zh-CN'))
  for (const name of ['en-US', 'vi-VN', 'id-ID', 'ms-MY', 'th-TH', 'ja-JP', 'ko-KR']) assert.deepEqual(shape(await read(name)), zh, name)
}

async function main() {
  pure(); await locales()
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-bulk-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  globalThis.fetch = async () => { throw new Error('测试里不许联网') }
  try {
    const { aiManager, setAiManagerTestDependencies } = await import('../src/main/modules/ai-manager/service')
    let now = now0
    let list: any[] = []
    let creators: any[] = []
    let works: any[] = []
    let wait = new Map<string, any>()
    const started: string[] = []
    const sent: string[] = []
    const work = (kind: string, productId: string, creativeId: string) => ({ id: `${kind}${productId}`, kind, productId, productName: productId, creativeId, title: `${productId} 出片`, reason: '', action: { type: 'plan', source: 'creative' }, status: 'pending' })
    const reply = (id: string, guard: string) => ({ key: `creators:reply:s1:${id}`, tool: 'creator_reply', area: 'creators', title: id, reason: '', guard, undoable: false, priority: 1, forceApprove: true, payload: { type: 'creator', op: 'reply', shopId: 's1', replies: [{ conversationId: id, text: 'hi' }] } })
    const base: any = {
      now: () => now,
      autopilotSettings: async () => ({ enabled: true, hour: 9, maxTasksPerDay: 9, mode: 'suggest', includePublish: false }),
      autopilotProposals: async () => structuredClone(list), gmv: () => ({ recommendations: [], campaigns: [] }),
      adTotals: () => ({ gmv: 0, cost: 0, adSource: 'campaign', dataThrough: '2026-12-22', currency: 'VND', recent: null, adIssue: null }),
      adConnection: () => 'none', syncAds: async () => undefined, evaluateAds: async () => undefined, gmvAlerts: () => [],
      adRange: () => ({ gmv: 0, cost: 0, currency: 'VND' }), profitRows: () => [], margins: () => new Map(), productNames: async () => new Map(),
      researchPicks: async () => [], publishDrafts: async () => [], matrixAccounts: async () => [], cloneReferences: async () => [], productCategories: async () => new Map(),
      productDaily: () => [], creativeDaily: () => [], productImages: () => new Map(), localProducts: async () => new Map(), ownVideos: async () => null, publishTasks: async () => [],
      campaignRange: () => ({ revenue: 0, cost: 0 }), productsRange: () => ({ revenue: 0, cost: 0 }), reviewPending: async () => 0,
      creatorCandidates: async () => structuredClone(creators),
      executeCreator: async (payload: any) => { sent.push(payload.replies[0].conversationId); return { result: 'ok', size: 1 } as any },
      isViralProduct: async () => true, viralWorks: async () => works, productionWaiting: async () => wait,
      startViralVariant: async (proposal: any) => { started.push(`${proposal.productId}:${proposal.creativeId}`); return { projectId: `viral:${started.length}` } },
      cloneStatus: async () => ({ status: 'running', shotReports: [] }) as any,
      complete: async () => { throw new Error('测试里不调大模型') },
    }
    setAiManagerTestDependencies(base)
    await aiManager.saveSettings({ enabled: true, mode: 'suggest', useAi: false, claudeDesk: false, areas: { creators: true, launch: false, publish: false } } as any)
    const pending = async () => (await aiManager.state()).pending.filter((item) => item.status === 'pending')

    // 1、4. 要你来定的回复、缺尺寸的款留着；清单里的数带出来
    list = [work('replenish', 'p1', REF), work('replenish', 'p2', '7100000000000000002')]
    creators = [reply('常见', '不编价格'), reply('砍价', OWNER_REPLY_GUARD)]
    wait = new Map([['p2', 'need_size']])
    await aiManager.run('manual')
    const seen = await pending()
    assert.deepEqual(Object.fromEntries(seen.map((item) => [item.title, item.solo])), { 'p1 出片': undefined, 'p2 出片': 'need_size', 常见: undefined, 砍价: 'owner' })
    assert.deepEqual(seen.find((item) => item.title === '常见')!.scopes, [{ kind: 'message', count: 1 }])
    // 网页 / 手机排的队里就算带了它们的编号，也不会一起批
    await aiManager.applyDecision({ kind: 'approveAll', targets: seen.filter((item) => item.solo || item.title === '常见').map((item) => item.id), decidedAt: now } as any)
    assert.deepEqual([sent, started], [['常见'], []])
    assert.deepEqual(await aiManager.approveAll(['没看到过的']), { ok: 0, failed: 0 }, '清单里没有的不批')
    assert.deepEqual(await aiManager.approveAll(), { ok: 1, failed: 0 })
    assert.deepEqual([sent, started], [['常见'], [`p1:${REF}`]])
    const left = await pending()
    assert.deepEqual(left.map((item) => item.title).sort(), ['p2 出片', '砍价'].sort())
    await aiManager.approve(left.find((item) => item.title === '砍价')!.id); assert.deepEqual(sent, ['常见', '砍价'], '单独点照样做')
    await aiManager.approve(left.find((item) => item.title === 'p2 出片')!.id); assert.equal(started.length, 2)

    // 2. 别处今天已经照这条做过：不再开，标出来；没做成的可以再开
    now += DAY; creators = []; wait = new Map(); started.length = 0
    list = [work('replenish', 'p3', REF), work('replenish', 'p4', '7100000000000000004')]
    works = [{ productId: 'p3', creativeId: REF, status: 'done', at: now }, { productId: 'p4', creativeId: '7100000000000000004', status: 'failed', at: now }]
    await aiManager.run('manual')
    assert.deepEqual(await aiManager.approveAll(), { ok: 1, failed: 0, repeated: 1 })
    assert.deepEqual(started, ['p4:7100000000000000004'])
    const state = await aiManager.state()
    assert.equal(state.recentDecided.find((item) => item.title === 'p3 出片')!.doneToday, true)
    assert.ok(!state.pending.some((item) => item.title === 'p3 出片'))

    // 数不清哪些款要补资料：当没准备好，不一起批
    now += DAY; works = []; started.length = 0; list = [work('replenish', 'p5', '7100000000000000005')]
    setAiManagerTestDependencies({ ...base, productionWaiting: async () => { throw new Error('读不出来') } })
    await aiManager.run('manual')
    assert.equal((await pending())[0]!.solo, 'no_sample')
    assert.deepEqual(await aiManager.approveAll(), { ok: 0, failed: 0 }); assert.deepEqual(started, [])
    console.log('ai-manager-bulk-approve smoke passed')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
