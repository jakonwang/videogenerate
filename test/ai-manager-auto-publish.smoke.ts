/** 店长自动发布：默认不发、老片子不发、不重发、缺东西说清楚、错过时间重排、失败停号、合格率够了才放开、留抽看。 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime, getAppPaths } from '../src/main/lib/paths'
import { autoPublishRate, normalizeAutoPublish } from '../src/shared/autoPublish'
import { normalizeAiManagerSettings } from '../src/shared/aiManager'

const root = mkdtempSync(join(tmpdir(), 'vg-auto-publish-'))
process.env.VIDEOGENERATE_DATA_DIR = root
configureAppPathRuntime({ dataDir: root, userDataDir: root })
const MIN = 60_000

async function main() {
  assert.equal(normalizeAiManagerSettings({}).autoPublish.mode, 'off', '默认关')
  assert.deepEqual(normalizeAutoPublish({ mode: 'x', perDay: 999, accounts: [{ uid: 'a' }, { uid: 'a' }, {}] }), { mode: 'off', accounts: [{ uid: 'a', name: 'a' }], perDay: 200, since: 0, daily: { on: false, perDay: 1 }, homes: {} }, '日常发默认关')
  const seen = (n: number, ok: number) => Array.from({ length: n }, (_, i) => ({ ref: `viral:r${i}`, decision: i < ok ? 'approved' : 'redo', decidedAt: i + 1 }))
  assert.equal(autoPublishRate(seen(19, 19)).unlocked, false, '不到 20 条不放开')
  assert.equal(autoPublishRate(seen(20, 15)).unlocked, false)
  assert.equal(autoPublishRate(seen(20, 16)).unlocked, true)
  assert.equal(autoPublishRate(seen(20, 20).map((item) => ({ ...item, by: 'auto' }))).reviewed, 0, '自动通过的不算你看过')

  const { autoPublish, autoPublishTakes, publishCapacity, setAutoPublishTestDependencies } = await import('../src/main/modules/ai-manager/autoPublish')
  let now = new Date(2026, 11, 24, 10, 0, 0).getTime()
  const since = now
  const records: any[] = []
  const tasks: any[] = []
  const submitted: string[] = []
  const paused: string[] = []
  const accountRules: any[] = []
  const passed = new Set<string>()
  let submitState = 'published'
  let shop: any = { id: '17', title: 'Bông tai' }
  let caption: string | undefined = 'Lấp lánh mỗi ngày'
  const review = (ref: string, decision: string, extra: any = {}) => { const item = { ref, line: 'clone', decision, firstSeenAt: now, decidedAt: decision === 'pending' ? undefined : now, ...extra }; records.push(item); return item }
  setAutoPublishTestDependencies({
    now: () => now, kinds: async () => new Map<string, any>([['ear', 'earring'], ['neck', 'necklace'], ['bag', 'other']]), syncInbox: async () => undefined, records: async () => structuredClone(records), media: async () => ({ hasAudio: true, durationSec: 12 }),
    content: async (ref) => ({ ref, line: 'clone', title: ref, productName: ref, productId: 'p', mediaPath: `${ref}.mp4`, mediaType: 'video' }) as any,
    viral: async (ref) => (ref.startsWith('viral:') ? { passed: passed.has(ref), caption } : null),
    autoApprove: async (ref) => { Object.assign(records.find((item) => item.ref === ref), { decision: 'approved', decidedAt: now, by: 'auto' }) },
    spotCheck: async (ref) => { records.find((item) => item.ref === ref).spotCheck = true },
    shopProduct: async () => shop, tasks: async () => structuredClone(tasks),
    createTask: async (path, defaults) => { const task = { id: `t${tasks.length}`, state: 'draft', updatedAt: now, sourceVideoPath: path, ...defaults } as any; tasks.push(task); return task },
    updateTask: async (id, patch) => Object.assign(tasks.find((item) => item.id === id), patch),
    removeTask: async (id) => { tasks.splice(tasks.findIndex((item) => item.id === id), 1) },
    inShowcase: async () => undefined,
    submit: async (id) => { submitted.push(id); const task = tasks.find((item) => item.id === id); task.state = submitState; if (submitState === 'failed') task.error = { message: '平台拒绝' }; return structuredClone(task) },
    accounts: async () => accountRules, pauseAccount: async (uid) => { paused.push(uid) },
  })
  const on = (patch: any = {}) => normalizeAutoPublish({ mode: 'approved', accounts: [{ uid: 'A' }, { uid: 'B' }], perDay: 2, since, ...patch })
  const post = async (ref: string) => saved().find((item) => item.ref === ref)

  review('viral:old', 'approved', { decidedAt: since - 1 })
  review('viral:1', 'approved'); review('viral:2', 'approved'); review('viral:3', 'approved')
  review('viral:no', 'redo'); review('viral:wait', 'pending')
  review('creative:x', 'approved', { line: 'creative' })
  review('viral:mine', 'approved'); tasks.push({ id: 'mine', sourceRef: 'viral:mine', state: 'draft', updatedAt: 1 })
  await autoPublish.tick(on({ mode: 'off' }), 'VN'); await autoPublish.tick(on({ accounts: [] }), 'VN')
  assert.equal(tasks.length, 1, '关着、没选号都不动')

  // 处理完的攒了 900 条：挪走旧的，但你说过不发的、发过又删了任务的都不会再排（下面数任务时会发现）
  const saved = () => JSON.parse(readFileSync(join(getAppPaths().dbDir, 'ai-manager-publish.json'), 'utf8')).posts as any[]
  mkdirSync(getAppPaths().dbDir, { recursive: true })
  for (let i = 0; i < 900; i += 1) review(`clone:q-${i}`, 'approved'); review('clone:hold', 'pending')
  writeFileSync(join(getAppPaths().dbDir, 'ai-manager-publish.json'), JSON.stringify({ schemaVersion: 1, posts: [{ ref: 'clone:hold', title: '', status: 'skipped', recalled: true, at: 0 }, ...Array.from({ length: 900 }, (_, i) => ({ ref: `clone:q-${i}`, title: '', status: i % 2 ? 'published' : 'skipped', at: i + 1 }))] }))
  await autoPublish.tick(on(), 'VN')
  assert.equal(saved().filter((item) => item.ref.startsWith('clone:q-')).length, 500); assert.ok(saved().some((item) => item.ref === 'clone:hold'), '等你重新点头的不挪走')
  assert.equal(await autoPublish.isSent('clone:q-1'), true, '挪走了也记得发过'); assert.equal(await autoPublish.isSent('clone:q-2'), false)
  assert.deepEqual(tasks.slice(1).map((item) => item.sourceRef), ['viral:1', 'viral:2', 'viral:3'], '只发打开以后你通过的成片，你自己建过草稿的不管')
  assert.ok(tasks.slice(1).every((item) => item.aiGenerated && item.productId === '17' && item.videoTitle === 'Lấp lánh mỗi ngày'))
  assert.deepEqual(new Set(tasks.slice(1, 3).map((item) => item.connectionUid)).size, 2, '分到两个号')
  const days = tasks.slice(1).map((item) => new Date(item.scheduleAt).getDate())
  assert.deepEqual(days, [24, 24, 25], '一天最多 2 条')
  assert.equal(submitted.length, 0, '没到点不提交')
  await autoPublish.tick(on(), 'VN'); assert.equal(tasks.length, 4, '再跑一遍不重复建')

  // 到点：提交一次；关掉就不提交
  now = Date.parse(tasks[1].scheduleAt) - 15 * MIN
  await autoPublish.tick(on({ mode: 'off' }), 'VN'); assert.equal(submitted.length, 0)
  await autoPublish.tick(on(), 'VN'); await autoPublish.tick(on(), 'VN')
  assert.equal(submitted.filter((id) => id === 't1').length, 1); assert.equal((await post('viral:1'))!.status, 'published')
  // 撤回审核、取消：草稿也删掉
  records.find((item) => item.ref === 'viral:3').decision = 'redo'
  await autoPublish.tick(on(), 'VN')
  assert.equal((await post('viral:3'))!.status, 'skipped'); assert.ok(!tasks.some((item) => item.sourceRef === 'viral:3'))

  // 电脑关了一天：重新排，不补发过去的时间
  review('viral:late', 'approved'); await autoPublish.tick(on(), 'VN')
  const before = submitted.length
  now += 3 * 24 * 60 * MIN
  await autoPublish.tick(on(), 'VN')
  assert.equal(submitted.length, before); assert.ok(Date.parse((await post('viral:late'))!.scheduleAt!) > now)
  await autoPublish.cancel('viral:late'); assert.equal((await post('viral:late'))!.status, 'skipped')
  await assert.rejects(autoPublish.cancel('viral:1'), /已经发出去/)

  // 缺东西：说清楚，补上接着排
  shop = { reason: '店里没找到' }; review('viral:4', 'approved'); await autoPublish.tick(on(), 'VN')
  assert.deepEqual([(await post('viral:4'))!.status, (await post('viral:4'))!.reason], ['blocked', '店里没找到'])
  shop = { id: '17', title: 'Bông tai' }; caption = 'Đẹp tốt nhất'; await autoPublish.tick(on(), 'VN')
  assert.match((await post('viral:4'))!.reason!, /不能用的词/)
  caption = 'Xinh'; await autoPublish.tick(on(), 'VN'); assert.equal((await post('viral:4'))!.status, 'scheduled')

  // 失败 2 次停号；不确定有没有发出去的绝不重发
  const only = on({ accounts: [{ uid: 'A' }], perDay: 20 })
  await autoPublish.cancel('viral:4')
  submitState = 'failed'
  for (const ref of ['viral:5', 'viral:6']) {
    review(ref, 'approved'); await autoPublish.tick(only, 'VN')
    now = Date.parse((await post(ref))!.scheduleAt!) - 10 * MIN
    await autoPublish.tick(only, 'VN'); assert.match((await post(ref))!.reason!, /平台拒绝/)
  }
  assert.deepEqual(paused, ['A'])
  submitState = 'result_unknown'; review('viral:7', 'approved'); await autoPublish.tick(only, 'VN')
  now = Date.parse((await post('viral:7'))!.scheduleAt!) - 10 * MIN
  await autoPublish.tick(only, 'VN'); const count = submitted.length
  await autoPublish.tick(only, 'VN'); assert.equal(submitted.length, count); assert.equal((await post('viral:7'))!.status, 'failed')

  // 检查全过的自动发：没解锁不放，解锁后有问题的不放、每 5 条留 1 条、一天不超上限
  submitState = 'published'
  const checked = on({ mode: 'checked', perDay: 6 })
  for (let i = 0; i < 9; i += 1) { review(`viral:n${i}`, 'pending'); if (i) passed.add(`viral:n${i}`) }
  await autoPublish.tick(checked, 'VN')
  assert.ok(!records.some((item) => item.by === 'auto'))
  for (let i = 0; i < 20; i += 1) records.push({ ref: `viral:seen${i}`, line: 'clone', decision: 'approved', firstSeenAt: 1, decidedAt: now + i - 10 ** 9 * 0 })
  for (const item of records) if (item.ref.startsWith('viral:seen')) tasks.push({ id: item.ref, sourceRef: item.ref, state: 'published', updatedAt: 1 })
  // 没点开看过就批量通过的不算你看过：不能靠一次全选解锁
  for (const item of records) if (item.ref.startsWith('viral:seen')) item.unseen = true
  assert.equal((await autoPublish.view()).rate.unlocked, false)
  await autoPublish.tick(checked, 'VN'); assert.ok(!records.some((item) => item.by === 'auto'))
  for (const item of records) delete item.unseen
  await autoPublish.tick(checked, 'VN')
  const autos = records.filter((item) => item.by === 'auto').map((item) => item.ref)
  assert.equal(autos.length, 6); assert.ok(!autos.includes('viral:n0'), '有问题的留给你')
  assert.equal(records.filter((item) => item.spotCheck).length, 1)
  await autoPublish.tick(checked, 'VN'); assert.equal(records.filter((item) => item.by === 'auto').length, 6, '当天不再多放')
  // Claude 值班开着：它说有问题、拿不准的不自动通过；关着就不受影响
  now += 24 * 60 * MIN
  const notes: any = { 'viral:c-bad': { ok: false }, 'viral:c-look': { ok: false, look: true }, 'viral:c-ok': { ok: true }, 'viral:c-none': undefined }
  for (const item of records) if (item.decision === 'pending') item.spotCheck = true
  for (const [ref, claude] of Object.entries(notes)) { review(ref, 'pending', { claude: claude && { ...(claude as any), why: 'x', at: now } }); passed.add(ref) }
  const autoOf = () => records.filter((item) => item.ref.startsWith('viral:c-') && item.by === 'auto').map((item) => item.ref).sort()
  const left = () => records.filter((item) => item.ref.startsWith('viral:c-') && item.spotCheck).map((item) => item.ref)
  const wide = on({ mode: 'checked', perDay: 20 })
  await autoPublish.tick(wide, 'VN', true); await autoPublish.tick(wide, 'VN', true)
  assert.deepEqual([...autoOf(), ...left()].sort(), ['viral:c-none', 'viral:c-ok'], 'Claude 说不行的一条都不放，别的照旧')
  assert.ok(!tasks.some((item) => ['viral:c-bad', 'viral:c-look'].includes(item.sourceRef)))
  await autoPublish.tick(wide, 'VN', false); await autoPublish.tick(wide, 'VN', false)
  assert.deepEqual([...autoOf(), ...left()].sort(), Object.keys(notes).sort(), '关掉值班后按原来的规则放')
  // 自动通过、排好了又被 Claude 退回：先撤下来；你再点通过就重新排，你点「不发了」的不恢复
  now += 24 * 60 * MIN
  const back = review('viral:back', 'approved', { by: 'auto' })
  await autoPublish.tick(only, 'VN', true)
  {
    const queued = (await post('viral:back'))!
    assert.ok(['scheduled', 'blocked'].includes(queued.status))
    Object.assign(back, { decision: 'pending', by: undefined, decidedAt: undefined, claude: { ok: false, look: true, why: 'x', at: now } })
    await autoPublish.tick(only, 'VN', true)
    assert.equal((await post('viral:back'))!.status, 'skipped'); assert.match((await post('viral:back'))!.reason!, /Claude 觉得有问题/)
    now += MIN; Object.assign(back, { decision: 'approved', decidedAt: now })
    await autoPublish.tick(only, 'VN', true)
    assert.equal((await post('viral:back'))!.status, queued.status, '你点了通过就重新排')
    await autoPublish.cancel('viral:back'); await autoPublish.tick(only, 'VN', true)
    assert.equal((await post('viral:back'))!.status, 'skipped', '你说不发就不发')
  }

  // 品类单独算：耳环早就放开了，项链要自己攒够 20 条；认不出品类的永远不自动通过
  {
    now += 24 * 60 * MIN
    for (const item of records) if (item.decision === 'pending') item.spotCheck = true
    for (const [ref, productId] of [['viral:k-ear', 'ear'], ['viral:k-gone', 'gone'], ['viral:k-neck', 'neck'], ['viral:k-bag', 'bag']]) { review(ref!, 'pending', { productId }); passed.add(ref!) }
    const before = await autoPublish.stock(wide)
    assert.ok(before.pending >= 3)
    await autoPublish.tick(wide, 'VN')
    const of = (ref: string) => records.find((item) => item.ref === ref)
    assert.ok(of('viral:k-ear').by === 'auto' || of('viral:k-ear').spotCheck, '耳环照旧')
    assert.equal(of('viral:k-gone').decision, 'pending', '商品删了、说不清品类的留给你看')
    assert.equal(of('viral:k-neck').decision, 'pending'); assert.equal(of('viral:k-bag').decision, 'pending')
    for (let i = 0; i < 20; i += 1) { records.push({ ref: `viral:neck${i}`, line: 'clone', productId: 'neck', decision: 'approved', firstSeenAt: 1, decidedAt: now - i - 1 }); tasks.push({ id: `neck${i}`, sourceRef: `viral:neck${i}`, state: 'published', updatedAt: 1 }) }
    assert.deepEqual((await autoPublish.view()).kinds!.map((item) => [item.kind, item.reviewed, item.unlocked]), [['necklace', 20, true]])
    await autoPublish.tick(wide, 'VN'); await autoPublish.tick(wide, 'VN')
    assert.ok(of('viral:k-neck').by === 'auto' || of('viral:k-neck').spotCheck, '攒够了才放')
    assert.equal(of('viral:k-bag').decision, 'pending')
  }

  // 一天最多能发几条：每天条数、间隔、时段、暂停、养号期都算，再和每天上限取小
  {
    const rule = (uid: string, patch: any = {}) => ({ uid, dailyLimit: 10, minGapMinutes: 60, activeStartHour: 9, activeEndHour: 23, ...patch })
    const cap = (rules: any[] | Error, patch: any = {}) => {
      setAutoPublishTestDependencies({ now: () => now, accounts: async () => { if (rules instanceof Error) throw rules; return rules }, shopOf: async (uid) => (uid === 'unknown' ? undefined : 'shop') })
      return publishCapacity(normalizeAutoPublish({ mode: 'approved', perDay: 200, accounts: (rules instanceof Error ? [{ uid: 'A' }] : rules).map((item: any) => ({ uid: item.uid })), ...patch }))
    }
    const day = (add: number) => { const d = new Date(now + add * 24 * 60 * MIN); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
    assert.equal(await cap([rule('A'), rule('B')]), 20, '每天条数管着')
    assert.equal(await cap([rule('A', { minGapMinutes: 240 })]), 4, '9 点到 23 点隔 4 小时只排得下 4 条')
    assert.equal(await cap([rule('A', { activeStartHour: 20, activeEndHour: 22 })]), 2, '时段短')
    assert.equal(await cap([rule('A'), rule('B', { paused: true }), rule('C', { warmupUntil: day(2) }), rule('D', { warmupUntil: day(-1) })]), 20, '暂停、养号的不算')
    assert.equal(await cap([rule('A'), rule('B')], { perDay: 7 }), 7)
    assert.equal(await cap([rule('A'), rule('unknown')]), 10, '认不出是哪个店的号发不了，不算')
    const takes = (record: any, patch: any = {}) => autoPublishTakes(on(patch), { line: 'clone', decidedAt: since, ...record })
    assert.deepEqual([takes({}), takes({ decidedAt: since - 1 }), takes({ line: 'creative' }), takes({}, { mode: 'off' }), takes({}, { accounts: [] })], [true, false, false, false, false], '自动发布会接手的不另建草稿')
    assert.equal(await cap([rule('A')], { mode: 'off' }), 0); assert.equal(await cap([]), 0); assert.equal(await cap(new Error('读不到')), 0)
    assert.equal(await cap([], { accounts: [{ uid: 'new' }] }), 3, '没设过规则的号按默认一天 3 条')
  }

  // 没声音的成片：去音乐库按风格搜，挑合适、最近没用过的；搜不到不发
  {
    now += 40 * 24 * 60 * MIN
    const recs = ['a', 'b', 'c'].map((name) => ({ ref: `viral:m-${name}`, line: 'clone', decision: 'approved', firstSeenAt: now, decidedAt: now }))
    let list: any[] = []; let silent = true; let library: any[] | Error = []; let hot: any[] = []; let hotLibrary: any[] = []; let hotDown = true; const queries: string[] = []
    const lastDeps: Parameters<typeof setAutoPublishTestDependencies>[0] = {
      now: () => now, syncInbox: async () => undefined, records: async () => structuredClone(recs) as any,
      content: async (ref) => ({ ref, title: ref, productId: ref, mediaPath: `${ref}.mp4`, mediaType: 'video' }) as any,
      viral: async () => ({ passed: true, caption: 'Xinh', look: 'a dim cosy room at night' }), media: async () => ({ hasAudio: !silent, durationSec: 13 }),
      hotMusic: async (market) => { assert.equal(market, 'VN'); return hot }, warmMusic: async () => undefined, hotSong: async (id) => (hotDown ? { later: true } : { music: hotLibrary.find((item) => item.id === id) }), searchMusic: async (query, uid) => { assert.equal(uid, 'A'); queries.push(query); if (library instanceof Error) throw library; return library },
      shopProduct: async () => ({ id: '17', title: 'Bông tai' }), tasks: async () => structuredClone(list),
      createTask: async (_path, defaults) => { const task = { id: `s${list.length}`, state: 'draft', updatedAt: now, ...defaults } as any; list.push(task); return structuredClone(task) },
      updateTask: async (id, patch) => Object.assign(list.find((item) => item.id === id), patch), removeTask: async () => undefined, submit: async () => undefined,
      accounts: async () => [{ uid: 'A', dailyLimit: 20, minGapMinutes: 30, activeStartHour: 0, activeEndHour: 24 }] as any, pauseAccount: async () => undefined,
    }
    setAutoPublishTestDependencies(lastDeps)
    const rules = normalizeAutoPublish({ mode: 'approved', accounts: [{ uid: 'A' }], perDay: 20, since: now })
    const song = (id: string, title: string, duration = 60) => ({ id, title, duration: String(duration), play_url: 'u' })
    await autoPublish.tick(rules, 'VN')
    assert.equal(list.length, 0, '搜不到就不排'); assert.match((await post('viral:m-a'))!.reason, /没搜到/); assert.ok(queries.includes('romantic piano'), '暗的房间搜安静浪漫的')
    library = new Error('连不上'); await autoPublish.tick(rules, 'VN'); assert.match((await post('viral:m-a'))!.reason, /没搜成：连不上/)
    // 别人的原声、太短、不搭的都不要；用户以前用过的也算用过
    library = [song('x1', 'original sound - ai đó'), song('x2', 'Piano ngắn', 8), song('x3', 'Epic Battle'), song('m1', 'Soft Piano'), song('m2', 'Little Things'), song('m3', 'Day and Night')]
    list = [{ id: 'old', state: 'published', updatedAt: now - 9e6, music: { id: 'm1', title: 'Soft Piano' } }]
    await autoPublish.tick(rules, 'VN')
    assert.deepEqual(list.slice(1).map((item) => item.music?.id), ['m2', 'm3', 'm1'], '没用过的先上，都用过才重复最久的')
    assert.equal((await post('viral:m-a'))!.music.title, list.find((item) => item.sourceRef === 'viral:m-a').music.title)
    // 当地爆款的音乐排最前：不能用的、太短的跳过；7 天内用过的换下一首；一时查不了先等，等了 3 小时再按风格搜
    hot = ['11', '12', '15', '13', '14'].map((musicId) => ({ musicId, creativeId: musicId, plays: 1e6 })); hotLibrary = [song('12', 'ngắn', 9), song('13', 'âm thanh gốc - remix', 14), song('14', 'Hot 2')]
    recs.push(...['h', 'i', 'j'].map((name) => ({ ref: `viral:m-${name}`, line: 'clone', decision: 'approved', firstSeenAt: now, decidedAt: now })))
    const before = list.length; await autoPublish.tick(rules, 'VN'); assert.equal(list.length, before); assert.match((await post('viral:m-h'))!.reason, /查不了/)
    hotDown = false; await autoPublish.tick(rules, 'VN'); assert.deepEqual(list.slice(-3).map((item) => item.music.id).slice(0, 2), ['13', '14']); assert.ok(/^m/.test(list.at(-1).music.id), '爆款的都用过了才按风格搜')
    hotDown = true; recs.push({ ref: 'viral:m-k', line: 'clone', decision: 'approved', firstSeenAt: now, decidedAt: now })
    hot = [{ musicId: '21', title: '', plays: 1e6 }]; await autoPublish.tick(rules, 'VN'); assert.equal((await post('viral:m-k'))!.status, 'blocked')
    now += 181 * MIN; await autoPublish.tick(rules, 'VN'); assert.ok(/^m/.test(list.at(-1).music.id), '等久了不能一直不发')
    // 不知道是哪个店的号挂不了车：换下一个号，都不行才停下说原因
    const nobody = async () => ({ reason: '不知道这个号是哪个店的' }); const shop = async () => ({ id: '17', title: 'Bông tai' })
    const only = (ok: string[]) => setAutoPublishTestDependencies({ ...lastDeps, accounts: async () => ['A', 'B'].map((uid) => ({ uid, dailyLimit: 20, minGapMinutes: 30, activeStartHour: 0, activeEndHour: 24 })) as any, shopProduct: async (_id: string, uid: string) => (ok.includes(uid) ? shop() : nobody()) })
    const two = normalizeAutoPublish({ ...rules, accounts: [{ uid: 'A' }, { uid: 'B' }] }); hotDown = false; hot = []
    recs.push({ ref: 'viral:m-s', line: 'clone', decision: 'approved', firstSeenAt: now, decidedAt: now })
    only([]); await autoPublish.tick(two, 'VN'); assert.match((await post('viral:m-s'))!.reason, /哪个店/)
    only(['A']); await autoPublish.tick(two, 'VN'); assert.equal((await post('viral:m-s'))!.uid, 'A', '最闲的 B 挂不了，换 A')
    setAutoPublishTestDependencies(lastDeps)
    silent = false; recs.push({ ref: 'viral:m-d', line: 'clone', decision: 'approved', firstSeenAt: now, decidedAt: now })
    await autoPublish.tick(rules, 'VN')
    assert.equal(list.at(-1).music, undefined, '自己有声音的不再加，免得盖住人声')
  }

  // 量大的时候：同款岔开、一轮只读一次任务、处理完的挪走也不重发、中途退出不重复建
  {
    now += 40 * 24 * 60 * MIN
    const recs: any[] = []; let list: any[] = []; const sent: string[] = []
    let reads = 0; let crash = false; let revoke = ''; let sendState = 'published'
    const productOf = (ref: string) => ref.split(':')[1]!.split('-')[0]!
    const add = (ref: string, patch: any = {}) => recs.push({ ref, line: 'clone', decision: 'approved', firstSeenAt: now, decidedAt: now, ...patch })
    setAutoPublishTestDependencies({
      now: () => now, syncInbox: async () => undefined, records: async () => structuredClone(recs), media: async () => ({ hasAudio: true, durationSec: 12 }),
      content: async (ref) => ({ ref, title: ref, productId: productOf(ref), mediaPath: `${ref}.mp4`, mediaType: 'video' }) as any,
      viral: async () => ({ passed: true, caption: 'Xinh' }), autoApprove: async () => { throw new Error('不该自动通过') }, spotCheck: async () => undefined,
      shopProduct: async () => ({ id: '17', title: 'Bông tai' }), tasks: async () => { reads += 1; return structuredClone(list) },
      createTask: async (path, defaults) => { const task = { id: `m${list.length}-${defaults.sourceRef}`, state: 'draft', updatedAt: now, ...defaults } as any; list.push(task); if (crash) throw new Error('断电'); return structuredClone(task) },
      updateTask: async (id, patch) => Object.assign(list.find((item) => item.id === id), patch), removeTask: async (id) => { list = list.filter((item) => item.id !== id) },
      submit: async (id) => { sent.push(id); const task = list.find((item) => item.id === id); task.state = sendState; if (revoke) recs.find((item) => item.ref === revoke).decision = 'redo'; return structuredClone(task) },
      accounts: async () => ['X', 'Y', 'Z'].map((uid) => ({ uid, dailyLimit: 20, minGapMinutes: 30, activeStartHour: 0, activeEndHour: 24 })), pauseAccount: async () => undefined,
    })
    const big = normalizeAutoPublish({ mode: 'approved', accounts: [{ uid: 'X' }, { uid: 'Y' }, { uid: 'Z' }], perDay: 60, since: now })
    const beside = () => ['X', 'Y', 'Z'].reduce((sum, uid) => { const row = list.filter((item) => item.connectionUid === uid).sort((a, b) => Date.parse(a.scheduleAt) - Date.parse(b.scheduleAt)); return sum + row.filter((item, i) => i && item.localProductId === row[i - 1].localProductId).length }, 0)
    for (const [product, count] of [['a', 40], ['b', 30], ['c', 20], ['d', 10]] as const) for (let i = 0; i < count; i += 1) add(`viral:${product}-${i}`)
    await autoPublish.tick(big, 'VN')
    assert.equal(list.length, 100); assert.equal(new Set(list.map((item) => item.sourceRef)).size, 100)
    assert.ok(beside() <= 3, `同一个号别连着发同款：${beside()}`)
    assert.equal(reads, 1, '没到点时一轮只读一次任务')
    const perDay = new Map<number, number>(); for (const item of list) { const d = new Date(item.scheduleAt).setHours(0, 0, 0, 0); perDay.set(d, (perDay.get(d) || 0) + 1) }
    assert.ok(Math.max(...perDay.values()) <= 60)
    // 只有一款、一个号：错不开也照排
    const solo = normalizeAutoPublish({ mode: 'approved', accounts: [{ uid: 'X' }], perDay: 60, since: now })
    for (let i = 0; i < 3; i += 1) add(`viral:z-${i}`)
    await autoPublish.tick(solo, 'VN'); assert.equal(list.filter((item) => item.localProductId === 'z').length, 3)

    // 建完任务还没记下就断了：下次认出来接着用，不多建
    crash = true; add('viral:k-1'); await autoPublish.tick(big, 'VN'); crash = false
    await autoPublish.tick(big, 'VN'); assert.equal(list.filter((item) => item.sourceRef === 'viral:k-1').length, 1)
    // 等着排的时候你自己建了发布：不再替你发一条
    crash = true; add('viral:k-2'); await autoPublish.tick(big, 'VN'); crash = false
    Object.assign(list.find((item) => item.sourceRef === 'viral:k-2'), { connectionUid: 'mine', scheduleAt: undefined })
    await autoPublish.tick(big, 'VN'); assert.equal(list.filter((item) => item.sourceRef === 'viral:k-2').length, 1)
    assert.ok(!sent.length)

    // 同一轮里前一条还在上传，你撤回了后一条：不提交
    list = list.filter((item) => item.state !== 'draft'); recs.length = 0
    now += 5 * 24 * 60 * MIN; const near = normalizeAutoPublish({ mode: 'approved', accounts: [{ uid: 'X' }, { uid: 'Y' }], perDay: 60, since: now })
    add('viral:r-1'); add('viral:s-1'); await autoPublish.tick(near, 'VN')
    const pair = list.filter((item) => ['viral:r-1', 'viral:s-1'].includes(item.sourceRef)).sort((a, b) => Date.parse(a.scheduleAt) - Date.parse(b.scheduleAt))
    now = Date.parse(pair[1].scheduleAt) - 19 * MIN; revoke = pair[1].sourceRef
    await autoPublish.tick(near, 'VN'); revoke = ''
    assert.deepEqual(sent, [pair[0].id], '撤回的没有提交')
    await autoPublish.tick(near, 'VN'); assert.ok(!list.some((item) => item.id === pair[1].id)); assert.equal(sent.length, 1)

    // 交给平台不等于已经发布：没到点、到点没看到、看到了分开说；都算发过，不重发
    const stageOf = async (ref: string) => { const item = (await autoPublish.view()).posts.find((entry) => entry.ref === ref)!; return [item.status, item.stage, item.videoId] }
    const handed = list.find((item) => item.id === pair[0].id)
    assert.deepEqual(await stageOf(handed.sourceRef), ['published', 'handed', undefined], '排期还没到，只能说交给平台了')
    now = Date.parse(handed.scheduleAt) + 11 * MIN
    assert.deepEqual(await stageOf(handed.sourceRef), ['published', 'late', undefined])
    handed.tiktokVideoId = '7721955190005402888'
    assert.deepEqual(await stageOf(handed.sourceRef), ['published', 'seen', '7721955190005402888'])
    assert.equal(await autoPublish.isSent(handed.sourceRef), true)
    // 平台收下后又说没发成：照实改，不重发；你自己重新交了就改回来
    delete handed.tiktokVideoId; Object.assign(handed, { state: 'failed', error: { message: '审核没过' } })
    await autoPublish.tick(near, 'VN'); await autoPublish.tick(near, 'VN')
    assert.equal((await post(handed.sourceRef))!.status, 'failed'); assert.match((await post(handed.sourceRef))!.reason, /审核没过/); assert.equal(sent.length, 1, '不重发')
    handed.state = 'published'; await autoPublish.tick(near, 'VN'); assert.equal((await post(handed.sourceRef))!.status, 'published'); assert.equal(sent.length, 1)

    // 空草稿：接过来排，还是那一条；补过账号的、改过的、交过平台的、你自己建的都不碰
    const empty = (ref: string, patch: any = {}) => { add(ref); list.push({ id: `e-${ref}`, state: 'draft', createdBy: 'ai_producer', createdAt: now, updatedAt: now, sourceRef: ref, localProductId: productOf(ref), videoTitle: 'A-21', ...patch }) }
    const keep: Record<string, any> = { 'viral:g-acct': { connectionUid: 'mine' }, 'viral:g-edit': { updatedAt: now + 60_000 }, 'viral:g-job': { remoteJobId: '9' }, 'viral:g-err': { error: { message: 'x' } }, 'viral:g-user': { createdBy: undefined } }
    empty('viral:g-1'); for (const [ref, patch] of Object.entries(keep)) empty(ref, patch)
    empty('viral:g-two'); list.push({ id: 'sent-two', state: 'published', sourceRef: 'viral:g-two', createdAt: 1, updatedAt: 1 })
    const kept = JSON.stringify(list.filter((item) => item.sourceRef in keep || item.sourceRef === 'viral:g-two'))
    await autoPublish.tick(near, 'VN'); await autoPublish.tick(near, 'VN')
    const mine = list.filter((item) => item.sourceRef === 'viral:g-1')
    assert.deepEqual([mine.length, mine[0].id, mine[0].productId, mine[0].videoTitle], [1, 'e-viral:g-1', '17', 'Xinh'], '接着用原来那条草稿，不多建'); assert.ok(mine[0].connectionUid && mine[0].scheduleAt)
    assert.equal(JSON.stringify(list.filter((item) => item.sourceRef in keep || item.sourceRef === 'viral:g-two')), kept, '别的都不碰')
    now = Date.parse(mine[0].scheduleAt) - 10 * MIN; await autoPublish.tick(near, 'VN'); await autoPublish.tick(near, 'VN')
    assert.equal(sent.filter((id) => id === 'e-viral:g-1').length, 1, '只提交一次')

  }

  // 橱窗：平台说「没加进橱窗」不算号的失败；先发成功过的号；能查的先查；加好了自动接着发；一条片子始终只有一条任务
  {
    const REFUSAL = 'Only active content products added to Showcase can be published'
    let recs: any[] = []; let list: any[] = []; let listed: Record<string, boolean | undefined> = {}; let asked: string[] = []; let sent: string[] = []; let refuse = new Set<string>(); let silent = false; const stopped: string[] = []
    const add = (ref: string) => { recs.push({ ref, line: 'clone', decision: 'approved', firstSeenAt: now, decidedAt: now }) }
    const wired: Parameters<typeof setAutoPublishTestDependencies>[0] = {
      now: () => now, syncInbox: async () => undefined, records: async () => structuredClone(recs), media: async () => ({ hasAudio: !silent, durationSec: 12 }), kinds: async () => new Map(),
      content: async (ref) => ({ ref, title: ref, productName: 'A-1002', productId: 'p', mediaPath: `${ref}.mp4`, mediaType: 'video' }) as any,
      viral: async () => ({ passed: true, caption: 'Xinh' }), shopProduct: async () => ({ id: '17', title: 'Bông tai' }), warmMusic: async () => undefined, hotMusic: async () => [], searchMusic: async () => [{ id: 'm9', title: 'Soft Piano', duration: '60', play_url: 'u' }],
      inShowcase: async (id, uid) => { asked.push(uid); return listed[uid] }, tasks: async () => structuredClone(list),
      createTask: async (path, defaults) => { const task = { id: `w${list.length}`, state: 'draft', updatedAt: now, sourceVideoPath: path, operationId: 'o', idempotencyKey: 'k', ...defaults } as any; list.push(task); return structuredClone(task) },
      updateTask: async (id, patch) => Object.assign(list.find((item) => item.id === id), patch), removeTask: async (id) => { list = list.filter((item) => item.id !== id) },
      submit: async (id) => { const task = list.find((item) => item.id === id); sent.push(task.connectionUid); Object.assign(task, refuse.has(task.connectionUid) ? { state: 'failed', error: { message: REFUSAL, resultUnknown: false } } : { state: 'published', remoteJobId: '1' }, { updatedAt: now }); return structuredClone(task) },
      accounts: async () => ['A', 'B'].map((uid) => ({ uid, dailyLimit: 20, minGapMinutes: 30, activeStartHour: 0, activeEndHour: 24 })) as any, pauseAccount: async (uid) => { stopped.push(uid) },
    }
    const file = join(getAppPaths().dbDir, 'ai-manager-publish.json')
    const load = (value: any) => { writeFileSync(file, JSON.stringify(value)); setAutoPublishTestDependencies(wired) }
    const db = () => JSON.parse(readFileSync(file, 'utf8'))
    const fresh = () => { now += 5 * 24 * 60 * MIN; recs = []; list = []; listed = {}; asked = []; sent = []; refuse = new Set(); silent = false; load({ schemaVersion: 1, posts: [], autoCount: 0, failures: {} }) }
    const cfg = (...uids: string[]) => normalizeAutoPublish({ mode: 'approved', accounts: uids.map((uid) => ({ uid, name: `号${uid}` })), perDay: 20, since: 1 })
    const only = () => { const own = list.filter((item) => item.sourceRef); assert.equal(own.length, 1, '一条片子只有一条任务'); return own[0] }
    const due = () => { now = Date.parse(only().scheduleAt) - 10 * MIN }

    // 没查成、到点被拒：不算失败、不停号、提醒一次；一天内不再往这个号排，满一天再试一次
    fresh(); refuse.add('A'); add('viral:w1'); await autoPublish.tick(cfg('A'), 'VN'); due()
    assert.equal((await autoPublish.tick(cfg('A'), 'VN')).failed, 1)
    assert.deepEqual([(await post('viral:w1'))!.status, (await post('viral:w1'))!.reason], ['blocked', '在 TikTok 把「A-1002」加进 号A 的橱窗，加好了会自动接着发'])
    assert.equal((await autoPublish.tick(cfg('A'), 'VN')).failed, 0, '只提醒一次'); assert.equal(only().state, 'failed')
    assert.equal(db().failures.A || 0, 0); assert.deepEqual(stopped, [])
    now += 25 * 60 * MIN; await autoPublish.tick(cfg('A'), 'VN'); assert.deepEqual([only().state, only().error, only().idempotencyKey === 'k'], ['draft', undefined, false], '过一天再试')
    due(); await autoPublish.tick(cfg('A'), 'VN'); assert.equal(sent.length, 2); await autoPublish.tick(cfg('A'), 'VN'); assert.equal((await post('viral:w1'))!.status, 'blocked')
    // 查到没有 → 查到有了：马上接着排，那条旧的失败任务不会再把它拦下
    list.push({ id: 'manual', state: 'failed', connectionUid: 'A', productId: '17', error: { message: REFUSAL }, updatedAt: now })
    listed.A = false; await autoPublish.tick(cfg('A'), 'VN'); assert.equal((await post('viral:w1'))!.status, 'blocked')
    listed.A = true; refuse.clear(); await autoPublish.tick(cfg('A'), 'VN'); await autoPublish.tick(cfg('A'), 'VN'); assert.equal((await post('viral:w1'))!.status, 'scheduled')
    due(); await autoPublish.tick(cfg('A'), 'VN'); assert.equal((await post('viral:w1'))!.status, 'published')

    // 换号：被 A 拒了就去 B，还是那条任务；说清楚 A 要加橱窗。等的时候你自己又建了一条就不再替你发
    fresh(); refuse.add('A'); add('viral:w2'); await autoPublish.tick(cfg('A'), 'VN'); due(); await autoPublish.tick(cfg('A', 'B'), 'VN'); await autoPublish.tick(cfg('A', 'B'), 'VN')
    assert.equal(only().connectionUid, 'B'); assert.equal((await post('viral:w2'))!.reason, '号A 的橱窗里没有这款，换到 号B 发')
    await autoPublish.tick(cfg('A', 'B'), 'VN'); assert.match((await post('viral:w2'))!.reason, /橱窗/); due(); await autoPublish.tick(cfg('A', 'B'), 'VN'); await autoPublish.tick(cfg('A', 'B'), 'VN'); assert.deepEqual(sent, ['A', 'B'])
    fresh(); refuse.add('A'); add('viral:w3'); await autoPublish.tick(cfg('A'), 'VN'); due(); await autoPublish.tick(cfg('A'), 'VN')
    list.push({ id: 'own', state: 'draft', sourceRef: 'viral:w3', connectionUid: 'B', createdAt: 1, updatedAt: 1 }); await autoPublish.tick(cfg('A', 'B'), 'VN'); assert.equal((await post('viral:w3'))!.status, 'skipped')
    // 你手动重试发成了：认成已发
    fresh(); refuse.add('A'); add('viral:w4'); await autoPublish.tick(cfg('A'), 'VN'); due(); await autoPublish.tick(cfg('A'), 'VN'); Object.assign(only(), { state: 'published', error: undefined, updatedAt: now + 1 })
    await autoPublish.tick(cfg('A'), 'VN'); assert.equal((await post('viral:w4'))!.status, 'published'); assert.equal(sent.length, 1)

    // 事先查：没有就不排给它；两个号都没有就不建任务；已经排好的提前换号
    fresh(); listed = { A: false, B: true }; add('viral:w5'); await autoPublish.tick(cfg('A', 'B'), 'VN'); assert.equal(only().connectionUid, 'B')
    // 都一样时按选号的顺序，随机错开的那几分钟不影响挑哪个号（以前第一个号抽到的分钟多就会排到后面）
    const random = Math.random; let turn = 0; Math.random = () => (turn++ % 2 ? 0 : 0.99)
    try { fresh(); listed = {}; add('viral:w5b'); await autoPublish.tick(cfg('A', 'B'), 'VN'); assert.equal(only().connectionUid, 'A') } finally { Math.random = random }
    fresh(); listed = { A: false, B: false }; add('viral:w6'); assert.equal((await autoPublish.tick(cfg('A', 'B'), 'VN')).failed, 1); assert.equal(list.length, 0); assert.match((await post('viral:w6'))!.reason, /加进 号A 或 号B 的橱窗（加一个就行）/)
    fresh(); add('viral:w7'); await autoPublish.tick(cfg('A'), 'VN'); assert.equal(only().connectionUid, 'A'); listed = { A: false, B: true }; await autoPublish.tick(cfg('A', 'B'), 'VN'); assert.equal(only().connectionUid, 'B'); assert.equal(sent.length, 0)

    // 发成功过的号优先，也不用再查；别的失败照样算、照样停号
    fresh(); for (let i = 0; i < 4; i += 1) list.push({ id: `h${i}`, state: 'published', connectionUid: 'B', productId: '17', scheduleAt: new Date(now - i * 60 * MIN).toISOString(), updatedAt: now - i })
    add('viral:w8'); await autoPublish.tick(cfg('A', 'B'), 'VN'); assert.equal(only().connectionUid, 'B', 'B 今天排得多也先给它'); await autoPublish.tick(cfg('A', 'B'), 'VN'); assert.deepEqual(asked, [])

    // 以前记成失败的那条：接过来等橱窗，号的失败数减回去
    fresh(); add('viral:w9'); list.push({ id: 'old', sourceRef: 'viral:w9', state: 'failed', connectionUid: 'A', productId: '17', scheduleAt: new Date(now).toISOString(), error: { message: REFUSAL }, updatedAt: now - 1 })
    load({ schemaVersion: 1, posts: [{ ref: 'viral:w9', title: 'A-1002', status: 'failed', reason: REFUSAL, taskId: 'old', uid: 'A', accountName: '号A', at: now }], failures: { A: 1 } })
    assert.equal((await autoPublish.tick(cfg('A'), 'VN')).failed, 1); assert.equal((await post('viral:w9'))!.status, 'blocked'); assert.equal(db().failures.A, 0)
    listed.B = true; await autoPublish.tick(cfg('A', 'B'), 'VN'); assert.equal(only().connectionUid, 'B')

    // 配乐规则之前排的没声音又没配乐：不提交，补上音乐重新排
    fresh(); add('viral:w10'); await autoPublish.tick(cfg('A'), 'VN'); assert.equal(only().music, undefined); silent = true; due()
    await autoPublish.tick(cfg('A'), 'VN'); assert.equal(sent.length, 0); assert.equal(only().music.id, 'm9')
  }

  // 往前补空位：上限调高后后面的自动提前；定规则前排的、自己改过时间的、发布页改过的、暂停的不动；同款不挤到同一天
  {
    const H = 60 * MIN
    const base = new Date(2027, 0, 10, 8, 0, 0).getTime(); now = base
    const at = (day: number, hour: number) => new Date(2027, 0, 10 + day, hour, 0, 0).toISOString()
    const list: any[] = []; const rules: any[] = [{ uid: 'A', dailyLimit: 1, minGapMinutes: 120, activeStartHour: 9, activeEndHour: 23 }]
    const recs: any[] = []; const settings = normalizeAutoPublish({ mode: 'approved', accounts: [{ uid: 'A', name: '号A' }], perDay: 9, since: 1 })
    const wired2 = { now: () => now, records: async () => structuredClone(recs), tasks: async () => structuredClone(list), accounts: async () => structuredClone(rules), updateTask: async (id: string, patch: any) => Object.assign(list.find((item) => item.id === id), patch), submit: async () => { throw new Error('没到点不该提交') }, inShowcase: async () => true, media: async () => ({ hasAudio: true, durationSec: 9 }) as any }
    const load = (rows: Array<[string, string, string, any?]>) => {
      list.length = 0; recs.length = 0
      const posts = rows.map(([ref, when, product, extra]) => { recs.push({ ref, line: 'clone', decision: 'approved', firstSeenAt: 2, decidedAt: 2 }); list.push({ id: `T${ref}`, sourceRef: ref, state: 'draft', connectionUid: 'A', productId: '17', localProductId: product, scheduleAt: when, sourceVideoPath: `${ref}.mp4`, updatedAt: 1 }); return { ref, title: ref, status: 'scheduled', taskId: `T${ref}`, uid: 'A', accountName: '号A', scheduleAt: when, guarded: true, at: 1, ...extra } })
      writeFileSync(join(getAppPaths().dbDir, 'ai-manager-publish.json'), JSON.stringify({ schemaVersion: 1, posts, failures: {} })); setAutoPublishTestDependencies(wired2)
    }
    const dayOf = (ref: string) => new Date(list.find((item) => item.sourceRef === ref).scheduleAt).getDate() - 10
    const same = async (ref: string) => assert.equal((await post(ref))!.scheduleAt, list.find((item) => item.sourceRef === ref).scheduleAt, '任务和排期的时间要一致')
    load([['viral:a', at(0, 12), 'p1'], ['viral:b', at(1, 12), 'p2'], ['viral:c', at(2, 12), 'p3']])
    await autoPublish.tick(settings, 'VN'); assert.deepEqual(['viral:b', 'viral:c'].map(dayOf), [1, 2], '没空位不动')
    rules[0].dailyLimit = 3; await autoPublish.tick(settings, 'VN')
    assert.deepEqual(['viral:a', 'viral:b', 'viral:c'].map(dayOf), [0, 0, 0]); for (const ref of ['viral:a', 'viral:b', 'viral:c']) await same(ref)
    const times = list.map((item) => Date.parse(item.scheduleAt)).sort((a, b) => a - b)
    assert.ok(times[1]! - times[0]! >= 2 * H && times[2]! - times[1]! >= 2 * H && times[0]! >= new Date(2027, 0, 10, 9).getTime(), '间隔和时段照守')
    const settled = JSON.stringify(list); await autoPublish.tick(settings, 'VN'); assert.equal(JSON.stringify(list), settled, '补好了不再来回改')
    load([['viral:a', at(0, 12), 'p1'], ['viral:b', at(2, 12), 'p1'], ['viral:c', at(3, 12), 'p3', { guarded: undefined }], ['viral:d', at(4, 12), 'p4', { pinned: true }], ['viral:e', at(5, 12), 'p5']])
    list.find((item) => item.sourceRef === 'viral:e').scheduleAt = at(6, 15)
    await autoPublish.tick(settings, 'VN'); assert.deepEqual(['viral:a', 'viral:b', 'viral:c', 'viral:d', 'viral:e'].map(dayOf), [0, 1, 3, 4, 6])
    // 总条数的上限也守；暂停的号不动；改时间就钉住
    load([['viral:a', at(0, 12), 'p1'], ['viral:b', at(1, 12), 'p2']]); await autoPublish.tick({ ...settings, perDay: 1 }, 'VN'); assert.equal(dayOf('viral:b'), 1)
    rules[0].paused = true; await autoPublish.tick(settings, 'VN'); assert.equal(dayOf('viral:b'), 1); delete rules[0].paused
    // 发布页标「已排期」的名单：只有排好的；号从自动发布里去掉就不算
    assert.deepEqual((await autoPublish.queuedTaskIds(settings)).sort(), ['Tviral:a', 'Tviral:b']); assert.deepEqual(await autoPublish.queuedTaskIds({ ...settings, accounts: [] }), [])
    await autoPublish.move('Tviral:b', at(3, 10)); await autoPublish.tick(settings, 'VN'); assert.equal(list[1].scheduleAt, at(3, 10)); assert.equal((await post('viral:b'))!.pinned, true)
  }

  // 查橱窗：按编号对得上才算有；整个列表都空、报错都算没查成；结果记一会儿
  {
    const { inShowcase, isShowcaseRefusal } = await import('../src/main/modules/tiktok-publisher/showcase')
    let calls = 0; const page = (all: string[]) => async (_uid: string, options: { query?: string }) => { calls += 1; return { items: all.filter((id) => !options.query || id.includes(options.query)).map((id) => ({ id })) } }
    assert.equal(await inShowcase('17', 'u1', page(['17', '99']), 1), true); assert.equal(await inShowcase('17', 'u1', page([]), 2), true); assert.equal(calls, 1)
    assert.equal(await inShowcase('17', 'u2', page(['1799']), 1), false); assert.equal(await inShowcase('17', 'u2', page(['17']), 16 * MIN), true)
    assert.equal(await inShowcase('17', 'u3', page([]), 1), undefined); assert.equal(await inShowcase('17', 'u4', async () => { throw new Error('x') }, 1), undefined)
    assert.equal(isShowcaseRefusal({ message: 'Unoriginal content' }), false)
  }
  console.log('ai-manager-auto-publish smoke OK')
}
main().then(() => 0, (error) => { console.error(error); return 1 }).then((code) => { try { rmSync(root, { recursive: true, force: true }) } catch { /* 占用着就留给系统 */ } process.exit(code) })
