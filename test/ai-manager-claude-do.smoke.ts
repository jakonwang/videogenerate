import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as XLSX from 'xlsx'
import { configureAppPathRuntime } from '../src/main/lib/paths'

/** Claude 直接办事：默认关、不重复办、对不准不做、消息一字不改 */
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-claude-do-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  globalThis.fetch = async () => { throw new Error('测试里不许联网') }
  try {
    const { claudeDo, parseClaudeDo, setClaudeDoTestDependencies, CLAUDE_DO_FRESH } = await import('../src/main/modules/ai-manager/claudeDo')
    const { claudeDeskDir } = await import('../src/main/modules/ai-manager/claudeDesk')
    const { normalizeAiManagerSettings } = await import('../src/shared/aiManager')
    assert.equal(normalizeAiManagerSettings({}).claudeDirect, false, '默认关')
    assert.equal(normalizeAiManagerSettings({ claudeDirect: true }).claudeDirect, false, '值班没开，直接办事也不算开')
    assert.equal(normalizeAiManagerSettings({ claudeDesk: true, claudeDirect: true }).claudeDirect, true)

    // 手机、网页排队来的设置：只能关，不能开
    const { aiManager } = await import('../src/main/modules/ai-manager/service')
    const remote = (patch: object) => aiManager.applyDecision({ kind: 'saveSettings', patch, decidedAt: Date.now() } as any)
    await remote({ claudeDesk: true, claudeDirect: true }); assert.equal((await aiManager.settings()).claudeDesk, false, 'Claude 值班也只能在电脑上打开')
    await aiManager.saveSettings({ claudeDesk: true }); await remote({ claudeDirect: true })
    assert.deepEqual([(await aiManager.settings()).claudeDesk, (await aiManager.settings()).claudeDirect], [true, false])
    await aiManager.saveSettings({ claudeDirect: true }); assert.equal((await aiManager.settings()).claudeDirect, true)
    await remote({ hour: 8 }); assert.equal((await aiManager.settings()).claudeDirect, true)
    await remote({ claudeDirect: false }); assert.equal((await aiManager.settings()).claudeDirect, false)

    // 店长停了就一起关：之后从手机再开店长，不会跟着恢复
    await aiManager.saveSettings({ enabled: true, claudeDirect: true }); await remote({ enabled: false }); await remote({ enabled: true })
    assert.deepEqual([(await aiManager.settings()).enabled, (await aiManager.settings()).claudeDirect], [true, false])

    // 网页实时转过来的也一样：真的注册一遍，再按网页的走法调用
    const { recordIpcHandlers, runRelayCall } = await import('../src/main/modules/cloud-sync/relayWorker')
    const { registerContentHubIpc } = await import('../src/main/ipc/registerContentHubIpc')
    registerContentHubIpc(recordIpcHandlers({ handle: () => undefined } as any), () => null)
    ;(await import('../src/main/modules/content-hub/service')).contentHubService.stop() // 测试里不跑定时任务
    const web = async (patch: object) => { const answer = await runRelayCall({ id: 'w', ns: 'contentHub', method: 'aiManagerSaveSettings', args: [patch] } as any); assert.equal(answer.ok, true, JSON.stringify(answer)) }
    await web({ enabled: true, claudeDesk: true, claudeDirect: true }); assert.equal((await aiManager.settings()).claudeDirect, false)
    await aiManager.saveSettings({ claudeDirect: true }); await web({ claudeDirect: false }); assert.equal((await aiManager.settings()).claudeDirect, false)

    const dir = claudeDeskDir()
    assert.ok(dir.startsWith(root), '只写临时目录')
    await mkdir(dir, { recursive: true })
    let now = Date.now()
    let stamp = now
    const calls: string[] = []
    const sample = (applyId: string, creatorHandle: string, productTitle: string, extra = {}) => ({ sample: { applyId, creatorHandle, productTitle, followers: 1, createdAt: now, ...extra }, verdict: 'approve', reasons: [] })
    let samples = [sample('1', 'amy', 'Khuyên tai A-291'), sample('2', 'amy', 'Khuyên tai A-29'), sample('3', 'bob', 'Bông tai A-235'), sample('4', 'cat', 'Bông tai A-235', { canApprove: false })]
    let chat = [{ conversationId: 'c1', handle: 'amy', lastText: 'hi', lastAt: 1000, lastFromMe: false, unreply: true }, { conversationId: 'c2', handle: 'bob', lastText: 'ok', lastAt: 2000, lastFromMe: true, unreply: false }]
    let items: any[] = []
    let replyError = ''
    let savedCsv = ''
    let taskStatus = 'done'
    let unconfirmed: boolean | undefined
    let seen = 0
    let costRows: any[] = []
    let polls = 0
    const cost = { id: 'x', storeId: '7495886406403393880', productId: '1734126976254707032', sellingPrice: '98000', purchaseCost: '', firstMileCost: '389.1051', expectedReturnRate: '0.25', variants: [], updatedAt: 1 }
    const allDeps: Parameters<typeof setClaudeDoTestDependencies>[0] = {
      skills: () => [], // 先只看老的五种事；登记的技能在最后测
      now: () => now,
      wait: async (ms) => { now += ms },
      shops: async () => [{ id: 's1', name: 'LUMÉE JEWELRY' }, { id: 's2', name: 'ARUAGEMSVN' }],
      refreshSamples: async (id) => { calls.push(`refresh:${id}`) },
      pendingSamples: async (id) => (id === 's1' ? samples : []) as any,
      startSamples: async (_shop, list) => { calls.push(`samples:${list.map((item) => `${item.action}-${item.applyId}`).join(',')}`); items = list.map((item) => ({ applyId: item.applyId, status: 'done' })); return 't1' },
      sampleTask: async () => ({ status: taskStatus, items }),
      refreshInbox: async () => { calls.push('inbox') },
      conversations: async (id) => (id === 's1' ? chat : []) as any,
      reply: async (_shop, id, body, _zh, seenAt) => { calls.push(`reply:${id}:${body}`); seen = seenAt; if (replyError) throw new Error(replyError); return { unconfirmed } },
      startAdSync: async () => ({ jobId: 'j', status: 'running', progress: 5 }),
      adSync: async () => (++polls < 3 ? { jobId: 'j', status: 'running', progress: 50 } : { jobId: 'j', status: 'completed', progress: 100 }),
      costs: async () => (costRows.length ? costRows : [cost, { ...cost, id: 'y', campaignId: 'camp', sellingPrice: '1' }]) as any,
      saveCosts: async (csv) => { savedCsv = csv },
    }
    setClaudeDoTestDependencies(allDeps)
    const send = async (body: unknown, at = now) => {
      const file = path.join(dir, 'do.json')
      await writeFile(file, typeof body === 'string' ? body : JSON.stringify(body))
      stamp = Math.max(stamp + 1000, at); await utimes(file, stamp / 1000, stamp / 1000); if (at === now) now = stamp
    }
    const done = async () => JSON.parse(await readFile(path.join(dir, 'done.json'), 'utf8'))
    let n = 0
    const order = (commands: unknown[], extra = {}) => ({ id: `order-${++n}`, userSaid: '按清单办', commands, ...extra })
    const approve = (handle: string, product: string) => ({ do: 'samples', shop: 'LUMÉE JEWELRY', approve: [{ handle, product }] })

    // 开关没开：什么都不做，之后打开也不补做
    await send(order([approve('amy', 'A-291')]))
    assert.equal(await claudeDo.tick(false), null)
    assert.match((await done()).message, /没打开/)
    assert.equal(await claudeDo.tick(true), null, '同一份文件不再看')
    assert.deepEqual(calls, [])

    // 批样品：款号要完全对上，A-29 和 A-291 不混
    await send(order([{ do: 'samples', shop: 'lumée jewelry', approve: [{ handle: '@Amy', product: 'A-291' }], reject: [{ handle: 'bob', product: 'A-235' }] }]))
    let result = await claudeDo.tick(true)
    assert.equal(result!.status, 'done')
    assert.deepEqual(calls.splice(0), ['refresh:s1', 'samples:approve-1,reject-3'])
    assert.equal((await done()).status, 'done')
    await send(order([approve('amy', 'A-29')])); await claudeDo.tick(true)
    assert.deepEqual(calls.splice(0), ['refresh:s1', 'samples:approve-2'])

    // 还在排队、平台没处理完：不能说没办成，也不能说全办好
    items = []
    const start = async (_shop: string, list: any[]) => { items = list.map((item) => ({ applyId: item.applyId, status: 'queued' })); return 't2' }
    const base = { now: () => now, wait: async (ms: number) => { now += ms }, shops: async () => [{ id: 's1', name: 'LUMÉE JEWELRY' }], refreshSamples: async () => undefined, pendingSamples: async () => samples as any }
    const restore = () => setClaudeDoTestDependencies(allDeps)
    setClaudeDoTestDependencies({ ...base, startSamples: start as any, sampleTask: async () => ({ status: 'running', items }) })
    await send(order([approve('amy', 'A-291')])); result = await claudeDo.tick(true)
    assert.equal(result!.results[0]!.status, 'partial'); assert.match(result!.results[0]!.message, /软件会接着办/)
    setClaudeDoTestDependencies({ ...base, startSamples: start as any, sampleTask: async () => ({ status: 'done', items: items.map((item) => ({ ...item, status: 'done', sampleQueued: true })) }) })
    await send(order([approve('amy', 'A-291')])); result = await claudeDo.tick(true)
    assert.equal(result!.results[0]!.status, 'partial'); assert.match(result!.results[0]!.message, /再核对/)
    restore()

    // 有一个对不上，整条不做
    for (const bad of [[{ handle: 'amy', product: 'A-291' }, { handle: 'amy', product: 'A-2' }], [{ handle: 'amy' }], [{ handle: 'cat', product: 'A-235' }], [{ handle: 'amy', product: 'A-291' }, { handle: 'amy', product: 'A-291' }]]) {
      await send(order([{ do: 'samples', shop: 'LUMÉE JEWELRY', approve: bad }]))
      assert.equal((await claudeDo.tick(true))!.status, 'failed')
      assert.deepEqual(calls.splice(0), ['refresh:s1'])
    }
    await send(order([{ ...approve('amy', 'A-291'), shop: 'LUMEE' }])); assert.match((await claudeDo.tick(true))!.results[0]!.message, /没找到店铺/)
    assert.deepEqual(calls.splice(0), [])

    // 同一个编号不重做
    const again = order([approve('amy', 'A-291')])
    await send(again); await claudeDo.tick(true); calls.length = 0
    await send(again); assert.equal(await claudeDo.tick(true), null)
    assert.match((await done()).message, /已经办过/)
    assert.deepEqual(calls, [])

    // 过期、没写你点头的话、不认识的指令、坏文件：整份不做
    await send(order([approve('amy', 'A-291')]), now + 5000); now += CLAUDE_DO_FRESH * 2
    assert.equal(await claudeDo.tick(true), null); assert.match((await done()).message, /30 分钟/)
    await send(order([approve('amy', 'A-291')], { userSaid: '' })); assert.equal(await claudeDo.tick(true), null); assert.match((await done()).message, /原话/)
    await send(order([approve('amy', 'A-291'), { do: 'publish' }])); assert.equal(await claudeDo.tick(true), null); assert.match((await done()).message, /不认识/)
    await send('{坏的'); assert.equal(await claudeDo.tick(true), null); assert.equal((await done()).status, 'failed')
    assert.deepEqual(calls, [])
    assert.throws(() => parseClaudeDo(order(Array.from({ length: 11 }, () => ({ do: 'reply' })))), /10 条/)
    assert.throws(() => parseClaudeDo(order([{ do: 'samples', approve: Array.from({ length: 21 }, () => ({})) }])), /20 个/)
    assert.equal(parseClaudeDo({ id: 'look-1', commands: [{ do: 'list' }] }).commands.length, 1, '只看清单不用点头')

    // 回消息：一字不改；对方又说话了、已经回过、没写看的是哪条，都不发
    const reply = (extra = {}) => ({ do: 'reply', shop: 'LUMÉE JEWELRY', handle: 'amy', text: 'Dạ được ạ! 💕\nCảm ơn', seenAt: 1000, ...extra })
    await send(order([reply()])); assert.equal((await claudeDo.tick(true))!.status, 'done')
    assert.deepEqual(calls.splice(0), ['inbox', 'reply:c1:Dạ được ạ! 💕\nCảm ơn'])
    await send(order([reply({ seenAt: 999 }), reply({ seenAt: undefined }), reply({ handle: 'bob', seenAt: 2000 }), reply({ handle: 'nobody' })]))
    result = await claudeDo.tick(true)
    assert.deepEqual(result!.results.map((item) => item.status), ['failed', 'failed', 'failed', 'failed'])
    assert.match(result!.results[0]!.message, /又发了新消息/)
    assert.ok(!calls.splice(0).some((item) => item.startsWith('reply')))
    await send(order([reply()])); await claudeDo.tick(true); assert.equal(seen, 1000, '发之前还要在聊天页里再核对一次')
    for (const [code, want] of [['INBOX_NEW_MESSAGE', /又发了新消息/], ['INBOX_ALREADY_REPLIED', /已经回过/], ['INBOX_NOT_CHECKED', /没发/]] as const) {
      replyError = code; await send(order([reply()])); const [one] = (await claudeDo.tick(true))!.results
      assert.match(one!.message, want); assert.ok(!/可能已经发/.test(one!.message))
    }
    replyError = ''; unconfirmed = true; await send(order([reply()])); result = await claudeDo.tick(true)
    assert.equal(result!.results[0]!.status, 'partial'); assert.match(result!.results[0]!.message, /别直接重发/); unconfirmed = undefined
    replyError = 'timeout'; await send(order([reply()]))
    assert.match((await claudeDo.tick(true))!.results[0]!.message, /可能已经发出去/)
    calls.length = 0

    // 填成本：没写的保留原值，长编号不走样，旧值留底；有一个找不到整批不填
    await send(order([{ do: 'costs', rows: [{ storeId: cost.storeId, productId: cost.productId, variants: [{ name: '1 đôi', sellingPrice: '40191', purchaseCost: '8700' }] }] }]))
    result = await claudeDo.tick(true)
    assert.equal(result!.status, 'done', JSON.stringify(result))
    const book = XLSX.read(savedCsv, { type: 'string' })
    const [row] = XLSX.utils.sheet_to_json<any>(book.Sheets[book.SheetNames[0]!]!, { defval: '', raw: false })
    assert.deepEqual([row.storeId, row.productId, row.sellingPrice, row.firstMileCost, row.expectedReturnRate, JSON.parse(row.variants)[0].name], [cost.storeId, cost.productId, '98000', '389.1051', '0.25', '1 đôi'])
    assert.equal((result!.results[0]!.detail as any).before[0].sellingPrice, '98000')
    savedCsv = ''; await send(order([{ do: 'costs', rows: [{ storeId: cost.storeId, productId: cost.productId }, { storeId: '1', productId: '2' }] }]))
    assert.equal((await claudeDo.tick(true))!.status, 'failed'); assert.equal(savedCsv, '')

    // 多规格：只改写到的那一项，别的规格和字段都留着，还写回同一行；两行重复时改新的那行
    const variants = [{ id: 'v1', name: '1 đôi', skuId: '11', sellerSku: 'S1', sellingPrice: '98000', purchaseCost: '8700', firstMileCost: '389' }, { id: 'v2', name: '2 đôi', skuId: '22', sellingPrice: '150000', purchaseCost: '17400' }]
    costRows = [{ ...cost, id: 'old', updatedAt: 1 }, { ...cost, id: 'new', updatedAt: 9, skuCount: 2, variants }]
    const costs = (row: object) => order([{ do: 'costs', rows: [{ storeId: cost.storeId, productId: cost.productId, ...row }] }])
    await send(costs({ variants: [{ skuId: '11', sellingPrice: '40191' }] })); assert.equal((await claudeDo.tick(true))!.status, 'done')
    const saved = XLSX.read(savedCsv, { type: 'string' })
    const [line] = XLSX.utils.sheet_to_json<any>(saved.Sheets[saved.SheetNames[0]!]!, { defval: '', raw: false })
    assert.equal(line.id, 'new'); assert.deepEqual(JSON.parse(line.variants), [{ ...variants[0], sellingPrice: '40191' }, variants[1]])
    for (const bad of [[], [{ name: '3 đôi', sellingPrice: '1' }], [{ skuId: '11' }, { name: '1 đôi' }]]) {
      savedCsv = ''; await send(costs({ variants: bad })); assert.equal((await claudeDo.tick(true))!.status, 'failed'); assert.equal(savedCsv, '')
    }
    costRows = [{ ...cost, skuCount: 3 }]; await send(costs({ variants: [{ name: '1 đôi', sellingPrice: '1' }] }))
    assert.match((await claudeDo.tick(true))!.results[0]!.message, /3 个规格/); assert.equal(savedCsv, ''); costRows = []

    // 结果文件写不出去：事情照样算办了，后面的指令也不堵
    await rm(path.join(dir, 'done.json'), { force: true }); await rm(path.join(dir, 'done.json.bak'), { force: true }); await mkdir(path.join(dir, 'done.json.tmp'), { recursive: true }); calls.length = 0
    await send(order([approve('amy', 'A-291')])); assert.equal((await claudeDo.tick(true))!.status, 'done')
    await rm(path.join(dir, 'done.json.tmp'), { recursive: true }); calls.length = 0

    // 同步投放：等到真的完成才算办好
    await send(order([{ do: 'sync_ads' }], { userSaid: '' })); assert.equal((await claudeDo.tick(true))!.results[0]!.message, '投放数据同步好了'); assert.equal(polls, 3)

    // 办到一半关开关：剩下的不做
    let checks = 0
    await send(order([approve('amy', 'A-291'), reply()])); replyError = ''
    result = await claudeDo.tick(async () => ++checks <= 2)
    assert.deepEqual(result!.results.map((item) => item.status), ['done', 'failed'])
    assert.ok(!calls.splice(0).some((item) => item.startsWith('reply')))

    // 登记的技能：组开关、手机打不开、超量、没点头、办到一半关掉
    async function skillsPart() {
      const groups = async () => (await aiManager.settings()).claudeGroups
      assert.deepEqual(Object.values(normalizeAiManagerSettings({ claudeDesk: true, claudeDirect: true }).claudeGroups), Array(7).fill(false), '每组默认关')
      const open = { claudeDesk: true, claudeDirect: true, claudeGroups: { make: true, ads: true } } as any
      assert.equal(normalizeAiManagerSettings({ ...open, claudeDirect: false }).claudeGroups.make, false, '总开关关了就全关')
      await aiManager.saveSettings({ claudeDesk: true, claudeDirect: true })
      await remote({ claudeGroups: { make: true } }); await assert.rejects(web({ claudeGroups: { ads: true } }), /只能在电脑上打开/)
      assert.ok(!Object.values(await groups()).some(Boolean), '手机、网页打不开')
      await aiManager.saveSettings(open); await remote({ claudeGroups: { make: false, store: true } })
      assert.deepEqual([(await groups()).make, (await groups()).ads, (await groups()).store], [false, true, false], '手机能关一组，别的不动')
      await web({ claudeGroups: { ads: false } }); assert.equal((await groups()).ads, false)
      await aiManager.saveSettings(open); await remote({ claudeDirect: false }); await aiManager.saveSettings({ claudeDirect: true })
      assert.equal((await groups()).make, false, '总开关关过，再开时各组要重新打开')
      await aiManager.saveSettings({ ...open, enabled: true }); await remote({ enabled: false }); await remote({ enabled: true })
      assert.equal((await groups()).make, false, '店长停过也一样')

      const did: string[] = []
      let act = async (_context: any): Promise<any> => ({ do: 'make_it', status: 'done', message: '好了' })
      const fake = [
        { do: 'look', group: 'read', about: '', example: {}, max: 2, run: async () => ({ do: 'look', status: 'done', message: '看了' }) },
        { do: 'make_it', group: 'make', about: '', example: {}, max: 3, count: (c: any) => c.items.length, check: (c: any) => { if (!Array.isArray(c.items)) throw new Error('没写 items') }, run: async (c: any, context: any) => { did.push(c.items.join()); return act(context) } },
        { do: 'any', group: 'creators', groupOf: async (c: any) => c.about, about: '', example: {}, max: 3, run: async (c: any) => { did.push(`any:${c.about}`); return { do: 'any', status: 'done', message: '好' } } },
      ] as any
      setClaudeDoTestDependencies({ ...allDeps, skills: () => fake })
      let on: string[] = []
      const gate = async (group: string) => on.includes(group)
      const make = (...rows: string[]) => ({ do: 'make_it', items: rows })
      const refused = async (body: unknown, why: RegExp) => { await send(body); assert.equal(await claudeDo.tick(true, gate), null); assert.match((await done()).message, why); assert.deepEqual(did, []) }
      await refused(order([{ do: 'look' }, make('a')]), /「出片」这一组没打开，整份没做/)
      on = ['make']
      await refused(order([{ do: 'any', about: 'ads' }, make('a')]), /「投放」这一组没打开/)
      await refused(order([make('a', 'b'), make('c', 'd')]), /一次最多 3 个，写了 4 个/)
      await refused(order([make('a'), { do: 'make_it' }]), /没写 items/)
      await refused(order([make('a')], { userSaid: ' ' }), /原话/)
      await refused(order([make('a'), { do: 'constructor' }]), /不认识/)
      await send(order([make('a')])); assert.equal(await claudeDo.tick(false, gate), null); assert.deepEqual(did, [], '总开关关着，组开着也不办')
      await send(order([make('a')])); assert.equal(await claudeDo.tick(true), null); assert.deepEqual(did, [], '没接组开关就当全关')
      await send(order([{ do: 'look' }], { userSaid: '' })); assert.equal((await claudeDo.tick(true, gate))!.status, 'done', '只看的不用点头、不用开组')

      // 按内容归组：只开投放，能批投放的、不能批达人的；认不出的不做
      on = ['ads']
      await refused(order([{ do: 'any', about: 'ads' }, { do: 'any', about: 'creators' }]), /「达人」这一组没打开/)
      for (const about of ['', 'read', 'nope']) await refused(order([{ do: 'any', about }]), /认不出/)
      await send(order([{ do: 'any', about: 'ads' }])); assert.equal((await claudeDo.tick(true, gate))!.results[0]!.group, 'ads'); assert.deepEqual(did.splice(0), ['any:ads'])
      on = ['make']

      // 办到一半关掉这组：正在办的问得到，剩下的不办
      act = async (context) => { assert.equal(await context.stillOn(), true); on = []; return { do: 'make_it', status: await context.stillOn() ? 'done' : 'partial', message: '办了一半' } }
      await send(order([make('a'), make('b')])); let run = await claudeDo.tick(true, gate)
      assert.deepEqual([did.splice(0), run!.results.map((item) => item.status), /这一组没打开/.test(run!.results[1]!.message)], [['a'], ['partial', 'failed'], true])
      // 总开关中途关掉也停
      on = ['make', 'ads']; let live = true
      act = async () => { live = false; return { do: 'make_it', status: 'done', message: '好了' } }
      await send(order([make('a'), make('b')])); run = await claudeDo.tick(async () => live, gate)
      assert.deepEqual([did.splice(0), run!.results.map((item) => item.status)], [['a'], ['done', 'failed']])

      // 界面上的「最近办的」：新的在前，只看的不列，按实际那组归类
      await send(order([{ do: 'look' }, { do: 'any', about: 'ads' }])); await claudeDo.tick(true, gate); did.length = 0
      const work = await claudeDo.recentWork()
      assert.deepEqual([work[0]!.group, work[0]!.message, work.some((item) => item.message === '看了')], ['ads', '好', false])
      assert.equal((await aiManager.state()).claudeWork![0]!.message, '好')

      // 真的那份技能表：名字不重复、不抢老的五种、都有说明和示例；帮助和总览看得懂
      const { claudeSkills } = await import('../src/main/modules/ai-manager/claudeSkills')
      const { CLAUDE_SKILL_GROUPS } = await import('../src/main/modules/ai-manager/claudeSkills/types')
      const real = claudeSkills()
      const names = real.map((item) => item.do)
      assert.equal(new Set([...names, 'list', 'samples', 'reply', 'sync_ads', 'costs']).size, names.length + 5, '名字重复了')
      for (const item of real) {
        assert.ok(item.about && item.example.do === item.do && item.max > 0 && CLAUDE_SKILL_GROUPS.includes(item.group), item.do)
        assert.equal(parseClaudeDo(order([item.example]), real).commands.length, 1, `${item.do} 的示例要能收`)
      }
      setClaudeDoTestDependencies({ ...allDeps, skills: claudeSkills })
      // 真的「批准待办」：只开投放组时，投放的能批，达人的不能
      const { setGrowthOpsTestDependencies } = await import('../src/main/modules/ai-manager/claudeSkills/growthOps')
      const approved: string[] = []
      const todo = (id: string, area: string) => ({ id, area, key: id, tool: 'reminder', title: id, reason: 'x', status: 'pending', createdAt: now, expiresAt: now + 86_400_000 })
      const todos = [todo('raise', 'ads'), todo('mail', 'creators'), { ...todo('stuck', 'ads'), status: 'failed' }] as any[]
      setGrowthOpsTestDependencies({ manager: async () => ({ proposals: todos, actions: [] }) as any, approve: async (id) => { approved.push(id); return Object.assign(todos.find((item) => item.id === id), { status: 'done' }) } })
      on = ['ads']
      await refused(order([{ do: 'approve', id: 'mail' }]), /「达人」这一组没打开/)
      await refused(order([{ do: 'approve', id: 'raise' }, { do: 'approve', id: 'mail' }]), /「达人」这一组没打开/)
      assert.deepEqual(approved, [])
      await send(order([{ do: 'approve', id: 'raise' }])); run = await claudeDo.tick(true, gate)
      assert.deepEqual([approved, run!.status, (await claudeDo.recentWork())[0]!.group], [['raise'], 'done', 'ads'], '记成投放，不是达人')
      await send(order([{ do: 'approve', id: 'stuck' }])); run = await claudeDo.tick(true, gate)
      assert.deepEqual([approved.length, run!.status, (await claudeDo.recentWork())[0]!.group], [1, 'failed', 'ads'], '没办成的也记成投放')
      setGrowthOpsTestDependencies({})
      on = ['make']
      // 帮助、总览只看不动：除了这份指令自己的记录，数据目录里一个文件都不许变
      const { readdir, stat } = await import('node:fs/promises')
      const files = async () => Object.fromEntries(await Promise.all((await readdir(root, { recursive: true, withFileTypes: true })).filter((item) => item.isFile() && !/claude-do|claude-desk|\.db/.test(path.join(item.parentPath, item.name).slice(root.length))).map(async (item) => { const file = path.join(item.parentPath, item.name); return [file, `${(await stat(file)).mtimeMs}:${await readFile(file, 'base64')}`] as const })))
      const before = await files()
      assert.ok(Object.keys(before).some((file) => file.endsWith('ai-manager.json')))
      await send(order([{ do: 'help' }, { do: 'overview' }], { userSaid: '' })); run = await claudeDo.tick(true, gate)
      assert.deepEqual(await files(), before, '看总览不许写库')
      assert.deepEqual(run!.results.map((item) => item.status), ['done', 'done'], JSON.stringify(run!.results.map((item) => item.message)))
      const help = run!.results[0]!.detail as any
      assert.equal(help.skills.length, real.length + 5)
      assert.deepEqual([help.groups.find((item: any) => item.group === 'make').on, help.skills.find((item: any) => item.do === 'publish').on, help.skills.find((item: any) => item.do === 'samples').on], [true, false, true])
      const view = run!.results[1]!.detail as any
      assert.deepEqual([view.manager.on, view.month.profit, Array.isArray(view.pending), view.creators !== undefined], [true, '还算不出', true, true])
      restore(); calls.length = 0
    }

    // 看清单
    await send({ id: 'look-2', commands: [{ do: 'list', shop: 'LUMÉE JEWELRY' }] })
    result = await claudeDo.tick(true)
    const shop = (result!.results[0]!.detail as any)[0]
    assert.deepEqual([shop.samples.length, shop.messages.map((item: any) => `${item.handle}:${item.seenAt}`)], [4, ['amy:1000']])
    assert.deepEqual(calls, [], '没要求刷新就不碰平台')
    chat = [{ ...chat[0]!, lastText: 'Zalo: 0912 345 678 nhé, mail amy@x.com' }]
    await send({ id: 'look-3', commands: [{ do: 'list', shop: 'LUMÉE JEWELRY' }] }); await claudeDo.tick(true)
    assert.ok(!/0912|345 678|amy@x/.test(await readFile(path.join(dir, 'done.json'), 'utf8')), '电话、邮箱不写进结果文件')

    await skillsPart()

    // 办到一半软件关了：标成中断，不重做
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    setClaudeDoTestDependencies({ now: () => now, shops: async () => { await gate; return [] } })
    await send({ id: 'stuck-1', commands: [{ do: 'list' }] })
    const pending = claudeDo.tick(true)
    while (!(await claudeDo.records()).some((item) => item.id === 'stuck-1')) await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(await claudeDo.tick(true), null, '正在办的时候不插队')
    await claudeDo.recover()
    assert.equal((await claudeDo.records()).find((item) => item.id === 'stuck-1')!.status, 'interrupted')
    release(); await pending
    console.log('claude do smoke ok')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined) // 数据库文件还开着时删不掉，留给系统清
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
