import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

/** Claude 管出片、审核、发布、看成绩：对不准不做、上限照旧、一条片子只发一次 */
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-claude-content-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  globalThis.fetch = async () => { throw new Error('测试里不许联网') }
  try {
    const { claudeSkills } = await import('../src/main/modules/ai-manager/claudeSkills')
    const { contentSkills } = await import('../src/main/modules/ai-manager/claudeSkills/content')
    const { setContentSkillsTestDependencies } = await import('../src/main/modules/ai-manager/claudeSkills/contentDeps')
    const { sumJobCosts } = await import('../src/main/modules/ai-manager/claudeSkills/contentCost')
    const { readHotSongs } = await import('../src/main/modules/ai-manager/claudeSkills/contentMusic')
    const { getAppPaths } = await import('../src/main/lib/paths')
    const { normalizeAiManagerSettings } = await import('../src/shared/aiManager')

    const groups = Object.fromEntries(contentSkills.map((item) => [item.do, item.group]))
    assert.deepEqual(groups, { clips: 'read', jobs: 'read', publish_list: 'read', results: 'read', music: 'read', music_refresh: 'publish', shoot: 'make', shoot_start: 'make', shoot_stop: 'make', shoot_recheck: 'make', production: 'make', review: 'review', publish: 'publish', publish_cancel: 'publish', publish_move: 'publish' })
    assert.equal(new Set(claudeSkills().map((item) => item.do)).size, claudeSkills().length, '技能名不能重')
    for (const skill of contentSkills) { assert.ok(skill.about && skill.max > 0); assert.equal(skill.example.do, skill.do); skill.check?.(skill.example) }

    const video = path.join(root, 'clip.mp4')
    await writeFile(video, 'x')
    const now = new Date('2026-12-24T10:00:00').getTime()
    const HOUR = 3_600_000
    // TikTok 视频编号的前 32 位是发布时间
    const VIDEO = String((BigInt(Math.floor((now - 30 * HOUR) / 1000)) << 32n) + 9n)
    const calls: string[] = []
    let on = true
    let settings: any
    let jobs: any[]
    let records: any[]
    let tasks: any[]
    let posts: any[]
    let orders: any[]
    let rows: any[]
    let guard: any
    let submitState: string
    let showcase: boolean | undefined
    let song: any
    let wait: any
    let pending = 0
    let decided: any
    let actions: any[]
    let starts: Map<string, number>
    let starting = 0
    let submitError: any
    let products: any[]
    let raced = 0
    const card = { suitable: true, reason: '', summary: 's', captions: ['Nhỏ xinh'], shots: [{ id: 's1', startSec: 0, endSec: 2, action: 'worn', setup: 1, framing: 'f', motion: 'm' }] }
    const job = (id: string, extra = {}) => ({ id, createdAt: now - 48 * HOUR, updatedAt: now, status: 'done', step: 'check', referencePath: video, productId: 'p1', productName: 'A-291', sourceRef: 'creative-ad:7300000000000000001', card, images: { 1: { path: 'a.png', tries: 1 } }, takes: { s1: [{ modelId: 'x', status: 'ok' }] }, usage: { images: 1, videos: 2 }, finalPath: video, ...extra })
    const task = (id: string, extra = {}) => ({ id, state: 'published', connectionUid: 'u1', connectionName: 'shop.one', productId: '111', productTitle: 'Bông tai A-291', scheduleAt: new Date(now - 30 * HOUR).toISOString(), createdAt: now - 40 * HOUR, updatedAt: now - 30 * HOUR, operationId: 'o', idempotencyKey: 'i', sourceVideoPath: 'old.mp4', ...extra })
    const ledger = [{ kind: 'image', job: 'viral:j1', credits: 600 }, { kind: 'image', job: 'viral:j1', own: true }, { kind: 'chat', job: 'viral:j1', credits: 400 }, { kind: 'chat', job: 'viral:j1' }, { kind: 'image', credits: 9999 },
      { kind: 'video', job: 'viral:j1', platform: 'a', taskId: 'v1', credits: 5 }, { kind: 'video', job: 'viral:j1', platform: 'a', taskId: 'v1', credits: 7, end: 'done' }, { kind: 'video', job: 'viral:j1', platform: 'b', taskId: 'v2' }, { kind: 'video', job: 'viral:j1', platform: 'b', taskId: 'v2', end: 'failed' }].map((row) => JSON.stringify(row)).concat('坏的')
    const reset = () => {
      calls.length = 0
      on = true
      settings = normalizeAiManagerSettings({ enabled: true })
      jobs = [job('j1')]
      records = [{ ref: 'viral:j1', line: 'clone', productId: 'p1', decision: 'approved', firstSeenAt: now, decidedAt: now }]
      tasks = [task('old', { tiktokVideoId: VIDEO })]
      posts = []
      orders = []
      rows = [{ productId: '111', shopKey: 'k1', shopName: 'Shop One', title: 'Bông tai A-291', status: 'live', conflict: false, stock: 5, sold: 3 }]
      guard = { monthTasks: 0 }
      submitState = 'published'
      showcase = true
      song = { music: { id: '7300000000000000002', title: 'Piano', duration: 60, play_url: 'u' } }
      wait = undefined
      pending = 0
      decided = undefined
      actions = []
      starts = new Map()
      starting = 0
      raced = 0
      submitError = { message: '被拒', notSent: true }
      products = [{ id: 'p1', type: '耳环', name: 'A-291', tiktokProductIds: ['111'], coverImagePath: 'cover.png', category: '耳环' }, { id: 'p2', type: '耳环', name: 'A-29', category: '耳环' }]
    }
    let seconds = 8; let blocked = ''
    setContentSkillsTestDependencies({
      orders: async () => orders, settings: async () => settings, saveProduction: async (production) => { calls.push('save'); settings = { ...settings, production }; return settings },
      products: async () => products,
      starting: async (go) => { starting += 1; try { return await go() } finally { starting -= 1 } },
      usedToday: async () => {
        const works: any[] = jobs.map((item) => ({ ref: `viral:${item.id}`, productId: item.productId, at: starts.get(`viral:${item.id}`) ?? (item.autoStart ? item.createdAt : 0), status: item.status, images: item.usage.images, videos: item.usage.videos })).filter((item) => new Date(item.at).toDateString() === new Date(now).toDateString())
        return { works, taken: works.filter((item) => item.status !== 'failed'), starting: starting + raced }
      },
      markStart: async (ref, at) => { starts.set(ref, at) }, recordAction: async (action) => { actions = [action, ...actions.filter((item) => item.id !== action.id)] },
      jobs: async () => jobs, lessons: async () => [], guard: async () => guard, waiting: async () => wait, pendingReviews: async () => pending, spentToday: async () => 10,
      createJob: async (input) => { calls.push(`create ${input.productId} ${input.sourceRef || '-'}`); const made: any = job('new', { status: 'analyzing', createdAt: now, usage: { images: 0, videos: 0 } }); jobs.push(made); return made },
      startJob: async (id, captions) => { calls.push(`start ${id} ${captions?.join('|') || '-'}`); jobs = jobs.map((item) => (item.id === id ? { ...item, status: 'running' } : item)); return jobs[0] },
      stopJob: async (id) => { calls.push(`stop ${id}`); return jobs[0] },
      retryJob: async (id) => { calls.push(`retry ${id}`); return job(id, { status: 'running' }) as any },
      records: async () => records, stamp: async () => '123',
      content: async (ref) => (ref === 'viral:j1' ? { ref, line: 'clone', projectRef: ref, productId: 'p1', productName: 'A-291', title: 't', status: 'ready', mediaPath: video, mediaType: 'video', route: '/', createdAt: now, updatedAt: now } : null),
      decide: async (input) => { calls.push('decide'); decided = input },
      tasks: async () => tasks, accounts: async () => [{ uid: 'u1', name: 'shop.one' }, { uid: 'u2', name: 'new.one' }], rules: async () => [],
      storeProducts: async () => rows, inShowcase: async () => showcase, song: async () => song, media: async () => ({ durationSec: seconds }), clipBlock: async (clip, uid) => { assert.deepEqual([clip.ref, uid], ['viral:j1', 'u1']); return blocked },
      costs: async () => sumJobCosts(ledger), hotSongs: readHotSongs, warmMusic: async (market, uid, tries) => { calls.push(`warm ${market} ${uid} ${tries}`); return { ready: [song.music], later: 0 } },
      autoPosts: async () => posts, autoPost: async (key) => posts.find((item) => item.ref === key || item.taskId === key),
      autoMove: async (id, scheduleAt) => { calls.push(`autoMove ${id}`); posts.find((item) => item.taskId === id).scheduleAt = scheduleAt; tasks.find((item) => item.id === id).scheduleAt = scheduleAt }, autoSent: async () => false, autoCancel: async (ref) => { calls.push(`autoCancel ${ref}`); tasks = tasks.filter((item) => item.sourceRef !== ref) },
      createTask: async (file, fields) => { calls.push('createTask'); const made: any = task('t-new', { state: 'draft', sourceVideoPath: file, ...fields }); tasks.push(made); return made },
      updateTask: async (id, patch) => { calls.push(`update ${id} ${Object.keys(patch).join(',')}`); tasks = tasks.map((item) => (item.id === id ? { ...item, ...patch } : item)) },
      submit: async (id) => { calls.push(`submit ${id}`); tasks = tasks.map((item) => (item.id === id ? { ...item, state: submitState, ...(submitState === 'failed' ? { error: submitError } : {}) } : item)); return tasks.find((item) => item.id === id) },
      ads: async () => ({ creatives: [{ creativeId: VIDEO, spend: 100, revenue: 400, orders: 4 }], shop: { cost: 1000, revenue: 2000, orders: 20 }, currency: 'VND' }),
    })
    const run = async (command: any, orderId = 'order-1') => {
      const skill = contentSkills.find((item) => item.do === command.do)!
      skill.check?.(command)
      return skill.run(command, { orderId, now: () => now, wait: async () => { jobs = jobs.map((item) => (item.status === 'analyzing' ? { ...item, status: 'ready' } : item)) }, update: async () => undefined, stillOn: async () => on })
    }
    const refuses = async (command: any, why: RegExp) => { const before = calls.length; await assert.rejects(() => run(command), why); assert.equal(calls.length, before, `没动手：${why}`) }

    // ---- 只看不动
    reset(); records[0].decision = 'pending'
    let out: any = await run({ do: 'clips' })
    assert.deepEqual([out.detail.length, out.detail[0].ref, out.detail[0].product, out.detail[0].file, out.detail[0].stamp, out.detail[0].productImage], [1, 'viral:j1', 'A-291', video, '123', 'cover.png'])
    out = await run({ do: 'jobs' }); assert.equal(out.detail[0].shots[0].videos[0].status, 'ok'); assert.equal(out.detail[0].folder, root)
    out = await run({ do: 'publish_list' }); assert.match(out.detail.schedule[0].stage, /真发出去/)
    out = await run({ do: 'results' }); assert.deepEqual(out.detail.videos[0].ads, { spend: 100, revenue: 400, orders: 4, roi: 4, verdict: 'winner' }); assert.equal(out.detail.currency, 'VND')
    jobs.push(job('j0')); out = await run({ do: 'jobs' })
    const costOf = (id: string) => out.detail.find((item: any) => item.jobId === id).cost
    assert.equal(costOf('j0'), '还算不出'); assert.deepEqual([costOf('j1').credits, costOf('j1').yuan, costOf('j1').images, costOf('j1').unpriced], [1000, 0.05, 2, 1])
    assert.deepEqual(costOf('j1').videos, { sent: 2, failed: 1, byPlatform: { a: { sent: 1, credits: 7 }, b: { sent: 1 } } }, '同一条视频不算两遍')
    // 音乐只读存下来的：别国的、没核实的不给
    out = await run({ do: 'music' }); assert.deepEqual(out.detail, [], '还没有缓存')
    const hit = (musicId: string, plays: number, region = 'VN') => ({ musicId, title: 't', plays, region, music: true, at: now })
    const known = (id: string) => ({ at: now, music: { id, title: `歌${id[0]}`, duration: 60, play_url: 'u' } })
    await mkdir(getAppPaths().dbDir, { recursive: true })
    await writeFile(path.join(getAppPaths().dbDir, 'hit-music.json'), JSON.stringify({ videos: { 1: hit('11111111', 900_000), 2: hit('22222222', 500_000), 3: hit('33333333', 900_000, 'TH'), 4: hit('44444444', 900_000), 5: hit('22222222', 200_000), 6: hit('55555555', 10) }, library: Object.fromEntries(['11111111', '22222222', '33333333', '55555555'].map((id) => [id, known(id)])) }))
    tasks.push(task('m', { music: { id: '11111111' }, scheduleAt: new Date(now - HOUR).toISOString() }))
    out = await run({ do: 'music' }); assert.deepEqual(out.detail.map((item: any) => [item.musicId, item.topPlays, item.usedIn7Days, item.videoIds.length]), [['22222222', 500_000, 0, 2], ['11111111', 900_000, 1, 1]]); assert.match(out.message, /另有 1 首/)
    assert.equal(calls.length, 0, '看的不动任何东西')
    await run({ do: 'music_refresh', account: 'shop.one' }); assert.deepEqual(calls, ['warm VN u1 4'])

    // ---- 出片
    reset()
    out = await run({ do: 'shoot', product: 'a-291', reference: video }); assert.equal(out.status, 'done'); assert.equal(out.detail.jobId, 'new'); assert.deepEqual(calls, ['create p1 -'], '只分析，不开拍')
    reset(); await run({ do: 'shoot', product: 'A-291', fromJob: 'j1' }); assert.deepEqual(calls, ['create p1 creative-ad:7300000000000000001'])
    reset(); await refuses({ do: 'shoot', product: 'A-2', reference: video }, /没有款号/)
    await refuses({ do: 'shoot', product: 'A-291', reference: path.join(root, 'none.mp4') }, /找不到这条参考/)
    await refuses({ do: 'shoot', product: 'A-291' }, /写一个/)
    guard = { monthTasks: 0, hold: { kind: 'braked', reason: '利润连跌' } }; await refuses({ do: 'shoot', product: 'A-291', reference: video }, /利润连跌/)
    guard = { monthTasks: 60 }; await refuses({ do: 'shoot', product: 'A-291', reference: video }, /每月上限/)
    guard = { monthTasks: 0 }; pending = 999; await refuses({ do: 'shoot', product: 'A-291', reference: video }, /没看/)
    pending = 0; settings.production.pickFirst = true; for (const command of [{ do: 'shoot', product: 'A-291', reference: video }, { do: 'shoot_start', job: 'j1' }]) { jobs = [job('j1', { status: 'ready' })]; await refuses(command, /先挑图再拍.*不能直接照参考开拍/) }
    assert.ok(!calls.some((call) => /^(create|start)/.test(call)), '没有绕过挑图'); settings.production.pickFirst = false; jobs = [job('j1')]
    wait = 'need_size'; await refuses({ do: 'shoot', product: 'A-291', reference: video }, /真实尺寸/)
    wait = undefined; settings.enabled = false; await refuses({ do: 'shoot', product: 'A-291', reference: video }, /没打开/)
    // 品类没打开：Claude 不能开拍；打开了才行。退回老复刻也只有首饰可以
    reset(); products[0].type = 'phone_strap'; jobs = [job('j1', { status: 'ready' })]; await refuses({ do: 'shoot_start', job: 'j1' }, /品类的出片没打开/); assert.deepEqual([calls.length, actions.length], [0, 0])
    settings.production.kinds.phone_strap = { ...settings.production.kinds.phone_strap, enabled: true }; await run({ do: 'shoot_start', job: 'j1' }); assert.ok(calls.length)
    {
      const { productsRepo } = await import('../src/main/modules/products/repo')
      const { needOldCloneAllowed } = await import('../src/main/modules/ai-manager/viralWork')
      const list = productsRepo.list
      productsRepo.list = async () => [{ id: 's', name: 'Dây treo điện thoại' }, { id: 'o', name: 'Ốp lưng điện thoại' }, { id: 'n', name: 'x', type: 'necklace' }] as never
      await assert.rejects(needOldCloneAllowed('s'), /手机挂绳.*没打开/); await assert.rejects(needOldCloneAllowed('o'), /没打开/); await needOldCloneAllowed('n')
      productsRepo.list = list
    }
    reset(); on = false; await refuses({ do: 'shoot', product: 'A-291', reference: video }, /开关刚刚关掉/)
    reset(); jobs = [job('j1', { status: 'ready' })]
    await run({ do: 'shoot_start', job: 'viral:j1', captions: [' Xinh '] }); assert.deepEqual(calls, ['start j1 Xinh'])
    await refuses({ do: 'shoot_start', job: 'j1', captions: ['a', 'b', 'c'] }, /1 到 2 句/)
    jobs.push(...Array.from({ length: 5 }, (_, index) => job(`d${index}`, { createdAt: now, autoStart: true }))); jobs[0].status = 'ready'; await refuses({ do: 'shoot_start', job: 'j1' }, /每天上限 5/)
    // 前几天建的任务今天才开拍，也算今天的；每次开拍都记一笔进月上限
    reset(); settings.production = { ...settings.production, enabled: true, perDay: 2 }; jobs = [1, 2, 3].map((id) => job(`o${id}`, { status: 'ready', usage: { images: 0, videos: 0 } }))
    await run({ do: 'shoot_start', job: 'o1' }); await run({ do: 'shoot_start', job: 'o2' }); await refuses({ do: 'shoot_start', job: 'o3' }, /每天上限 2/)
    assert.deepEqual(actions.map((item) => [item.tool, item.status, item.cloneProjectId, item.key.split(':')[1]]), [['variants', 'running', 'viral:o2', 'p1'], ['variants', 'running', 'viral:o1', 'p1']])
    assert.equal(starting, 0, '占的名额要还回去')
    // 每款一天最多 2 条；重做自己那条不算进去
    reset(); settings.production = { ...settings.production, enabled: true, perDay: 20, productMax: 2 }; records = []; jobs = [job('d1', { createdAt: now, autoStart: true }), job('d2', { createdAt: now, autoStart: true, status: 'review' }), job('j1', { status: 'ready' }), job('k1', { status: 'ready', productId: 'p2' })]
    await refuses({ do: 'shoot_start', job: 'j1' }, /到每款上限 2/); await refuses({ do: 'shoot', product: 'A-291', reference: video }, /到每款上限 2/); assert.equal(calls.length, 0)
    await run({ do: 'shoot_start', job: 'k1' }); await run({ do: 'shoot_recheck', job: 'd2' }); assert.deepEqual(calls, ['start k1 -', 'retry d2'])
    // 店长正好也在开一条：不会一起多开
    reset(); settings.production = { ...settings.production, enabled: true, perDay: 1 }; raced = 1; jobs = [job('j1', { status: 'ready' })]; await refuses({ do: 'shoot_start', job: 'j1' }, /每天上限 1/); assert.equal(actions.length, 0)
    reset()
    jobs = [job('j1', { status: 'ready', card: { ...card, suitable: false, reason: '太暗' } })]; await refuses({ do: 'shoot_start', job: 'j1' }, /太暗/)
    jobs = [job('j1')]; await refuses({ do: 'shoot_start', job: 'j1' }, /等开拍/); await refuses({ do: 'shoot_stop', job: 'j1' }, /已经结束/)
    jobs = [job('j1', { status: 'running' })]; await run({ do: 'shoot_stop', job: 'j1' }); assert.equal(calls.at(-1), 'stop j1')
    reset(); jobs = [job('j1', { status: 'review' })]; await refuses({ do: 'shoot_recheck', job: 'j1' }, /已经通过/)
    records = []; await run({ do: 'shoot_recheck', job: 'j1' }); assert.deepEqual(calls, ['retry j1']); assert.equal(actions.length, 1); assert.equal(starts.get('viral:j1'), now)
    orders = [{ id: 'x', at: now, results: [1, 2].map(() => ({ do: 'shoot_recheck', status: 'done', detail: { jobId: 'j1' } })) }]; await refuses({ do: 'shoot_recheck', job: 'j1' }, /试过几次/)

    // ---- 每天出片：往小随便改，往大要原话里有，不能打开
    reset(); settings.production = { ...settings.production, enabled: true, perDay: 20 }
    await run({ do: 'production', perDay: 5 }); assert.equal(settings.production.perDay, 5)
    orders = [{ id: 'order-1', at: now, userSaid: '每天做 300 条', results: [] }]; await refuses({ do: 'production', perDay: 30 }, /原话里没有/)
    orders[0].userSaid = '每天改成30条'; await run({ do: 'production', perDay: 30 }); assert.equal(settings.production.perDay, 30)
    await refuses({ do: 'production', perDay: 201 }, /1 到 200/); await refuses({ do: 'production', pause: false }, /电脑上/)
    await run({ do: 'production', pause: true }); assert.equal(settings.production.enabled, false); assert.equal(settings.production.perDay, 30)

    // ---- 审核
    const review = { do: 'review', ref: 'viral:j1', stamp: '123', decision: 'pass', why: '款式对', parts: '细圈、一颗圆钻', checks: { same: true, stable: true, size: true, scene: true, clean: true } }
    reset(); await refuses(review, /已经审过/)
    records[0].decision = 'pending'; await refuses({ ...review, stamp: '9' }, /重新看/); await refuses({ ...review, why: '' }, /why/); await refuses({ ...review, checks: undefined }, /还没核对/); await refuses({ ...review, parts: '' }, /零件/)
    await run(review); assert.deepEqual([decided.decision, decided.by], ['approved', 'auto'], '不拿来解锁自动发')
    await run({ ...review, decision: 'redo', reason: 'blurry' }); assert.deepEqual([decided.decision, decided.by, decided.reason], ['redo', undefined, 'blurry'])

    // 不能带货但画面干净：只当日常发，要逐项看过、至少 5 秒
    const daily = { ...review, decision: 'daily', checks: { tidy: true, stable: true, natural: true, allowed: true } }
    await refuses({ ...daily, checks: { ...daily.checks, natural: false } }, /不能当日常发：手和脸自然/); await refuses({ ...daily, checks: review.checks }, /还没核对/)
    seconds = 4.6; await refuses(daily, /4\.6 秒/); seconds = 8
    out = await run(daily); assert.deepEqual([decided.decision, decided.by], ['daily', 'auto']); assert.match(out.message, /不挂车/)

    // ---- 发布
    const publish = { do: 'publish', ref: 'viral:j1', account: '@shop.one', at: '2026-12-24 19:30', product: 'A-291', musicId: '7300000000000000002' }
    reset(); out = await run(publish); assert.equal(out.status, 'done'); assert.deepEqual(calls, ['createTask', 'submit t-new'])
    const made = tasks.find((item) => item.id === 't-new'); assert.deepEqual([made.productId, made.videoTitle, made.music.id, Date.parse(made.scheduleAt)], ['111', 'Nhỏ xinh', '7300000000000000002', new Date('2026-12-24T19:30:00').getTime()])
    await refuses(publish, /不重复发/)
    reset(); await refuses({ ...publish, musicId: undefined }, /先用 music 挑/); await refuses({ ...publish, musicId: 7300000000000000002 }, /加引号/)
    await refuses({ ...publish, account: 'shop' }, /没找到能用的号/); await refuses({ ...publish, account: 'new.one' }, /哪个店/)
    await refuses({ ...publish, product: 'A-29' }, /不是 A-29/); await refuses({ ...publish, shop: 'Other' }, /不是「Other」/)
    await refuses({ ...publish, at: '2026-12-24 10:05' }, /10 分钟/); await refuses({ ...publish, at: '2027-01-24 10:05' }, /7 天/); await refuses({ ...publish, at: '2026-12-25 03:00' }, /最近能发的是 2026-12-25 09:00/)
    tasks.push(task('near', { state: 'draft', scheduleAt: new Date('2026-12-24T18:30:00').toISOString() })); await refuses(publish, /隔 120 分钟/)
    reset(); showcase = false; await refuses(publish, /橱窗/)
    reset(); rows[0].stock = 0; await refuses(publish, /没库存/); rows[0].stock = 1; rows[0].title = 'Bông tai A-100'; await refuses(publish, /没有这款/)
    reset(); song = { later: true }; await refuses(publish, /查不了/)
    reset(); records[0].decision = 'pending'; await refuses(publish, /还没审核通过/)
    reset(); on = false; await refuses(publish, /开关刚刚关掉/)
    reset(); blocked = '和原片几乎一样'; await refuses(publish, /几乎一样.*照样发.*不能替你点/); blocked = ''
    reset(); submitState = 'result_unknown'; out = await run(publish); assert.equal(out.status, 'partial'); await refuses(publish, /不重复发/)
    reset(); submitState = 'failed'; assert.equal((await run(publish)).status, 'failed'); submitState = 'published'; calls.length = 0; assert.equal((await run(publish)).status, 'done'); assert.deepEqual(calls.map((item) => item.split(' ')[0]), ['update', 'submit'], '当场被退回的接着用，不多建一条')
    // 断线、超时、说不清的失败：平台可能收了，不能再发
    for (const error of [{ message: 'fetch failed' }, { message: 'x', notSent: true, jobId: '9' }, { message: 'x', resultUnknown: true }]) { reset(); submitState = 'failed'; submitError = error; assert.equal((await run(publish)).status, 'partial', error.message); submitState = 'published'; await refuses(publish, /不重复发/) }
    // 款号先认登记的：和名字对不上就不做
    reset(); products[0].code = 'A-300'; await refuses(publish, /对不准/); await refuses({ do: 'shoot', product: 'A-291', reference: video }, /对不准/); await refuses({ do: 'shoot', product: 'A-300', reference: video }, /对不准/)
    products[0].name = '蝴蝶结耳环'; products[0].code = 'a-291'; assert.equal((await run(publish)).status, 'done')
    // 时间按这台电脑的，带时区的不收
    await refuses({ ...publish, at: '2026-12-24T19:30:00Z' }, /这台电脑/)
    // 自动发布开着：没收走的不碰；收走了的先撤下来再排
    reset(); settings.autoPublish = { mode: 'approved', accounts: [{ uid: 'u1', name: 'shop.one' }], perDay: 5, since: now - HOUR }; await refuses(publish, /还没收走/)
    posts = [{ ref: 'viral:j1', title: 'A-291', status: 'scheduled', taskId: 'auto', scheduleAt: new Date(now + 5 * HOUR).toISOString(), at: now }]
    tasks.push(task('auto', { state: 'draft', sourceRef: 'viral:j1', createdBy: 'ai_producer', scheduleAt: posts[0].scheduleAt }))
    await run(publish); assert.deepEqual(calls, ['autoCancel viral:j1', 'createTask', 'submit t-new'])

    // ---- 取消、改时间：交给平台的都不动
    reset(); await refuses({ do: 'publish_cancel', id: 'old' }, /已经交给平台/); await refuses({ do: 'publish_move', id: 'old', at: '2026-12-24 20:00' }, /已经交给平台/)
    tasks.push(task('d1', { state: 'draft', sourceRef: 'x', createdBy: 'ai_producer', scheduleAt: new Date(now + 5 * HOUR).toISOString() }))
    out = await run({ do: 'publish_move', id: 'd1', at: '2026-12-24 20:00' }); assert.deepEqual(calls, ['update d1 scheduleAt']); assert.match(out.message, /不会自动发/, '自动发布里没有这条')
    posts = [{ ref: 'x', title: 'A-291', status: 'scheduled', taskId: 'd1', scheduleAt: tasks.at(-1).scheduleAt, at: now }]
    out = await run({ do: 'publish_move', id: 'd1', at: '2026-12-24 21:00' }); assert.match(out.message, /不会自动发/, '自动发布没开')
    settings.autoPublish = { mode: 'approved', accounts: [{ uid: 'u1', name: 'shop.one' }], perDay: 5, since: 1 }
    out = await run({ do: 'publish_move', id: 'd1', at: '2026-12-24 12:00' }); assert.match(out.message, /自动交给平台/); assert.deepEqual([posts[0].scheduleAt, calls.at(-1)], [new Date('2026-12-24T12:00:00').toISOString(), 'autoMove d1'])
    await refuses({ do: 'publish_move', id: 'd1', at: '2026-12-24 10:20' }, /半小时/); posts = []
    await run({ do: 'publish_cancel', id: 'd1' }); assert.equal(tasks.find((item) => item.id === 'd1').state, 'cancelled')
    posts = [{ ref: 'viral:j1', title: 'A-291', status: 'blocked', at: now }]; await run({ do: 'publish_cancel', ref: 'viral:j1' }); assert.equal(calls.at(-1), 'autoCancel viral:j1')
    console.log('claude-skills-content smoke ok')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
