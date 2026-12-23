/**
 * 手机审核的几个来源：成片、店长待批、AI 计划、只能回电脑办的提醒。全部用假数据，不碰真店铺、不联网、不花钱。
 * 运行：npx tsx test/chat-approval-sources.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'chat-sources-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

const DAY = 86_400_000
const factOf = (item: any, label: string) => item.facts.find((fact: any) => fact.label === label)?.value

async function review() {
  const { contentIndex } = await import('../src/main/modules/content-hub/contentIndex')
  const { reviewStore } = await import('../src/main/modules/content-hub/stores')
  const { reviewInbox } = await import('../src/main/modules/content-hub/reviewInbox')
  const { clipStamp } = await import('../src/main/modules/content-hub/clipStamp')
  const { createReviewSource } = await import('../src/main/modules/chat-approval/sources/review')
  const { assetLibraryService } = await import('../src/main/modules/asset-library/service')
  let archived = 0
  let onArchive = () => {}
  Object.assign(assetLibraryService, { listAllFolders: async () => [], createFolder: async () => ({ id: 'f' }), importFile: async () => { archived += 1; onArchive(); return { id: 'asset' } } })

  const make = (id: string) => {
    const mediaPath = join(root, `${id}.mp4`)
    writeFileSync(mediaPath, id)
    return { ref: `clone:${id}`, line: 'clone', projectRef: `clone:${id}`, productId: 'p', productName: 'A-29', title: `片子 ${id}`, status: 'ready', mediaPath, mediaType: 'video', route: '', createdAt: Date.now(), updatedAt: Date.now() } as any
  }
  const items = ['a', 'b', 'c', 'd', 'e'].map(make)
  contentIndex.listAll = async () => structuredClone(items)
  const record = async (id: string) => (await reviewStore.read()).records[`clone:${id}`]!
  const overwrite = (id: string, content: string) => {
    const file = join(root, `${id}.mp4`)
    writeFileSync(file, content)
    const at = new Date(Date.now() + 60_000)
    utimesSync(file, at, at)
  }

  let publishing = true
  const source = createReviewSource({ reviews: (decision) => reviewInbox.list({ decision }), decide: (input) => reviewInbox.decide(input), autoPublishOn: async () => publishing })
  const list = await source.list()
  assert.equal(list.length, 5)
  const card = (id: string) => list.find((item) => item.sourceId === `clone:${id}`)!
  assert.equal(card('a').version, clipStamp(items[0].mediaPath))
  assert.deepEqual([factOf(card('a'), '商品'), factOf(card('a'), '来自')], ['A-29', '爆款复刻'])
  assert.deepEqual(card('a').media, [{ type: 'video', path: items[0].mediaPath }])
  assert.deepEqual(card('a').risk, { approve: 'confirm', daily: 'confirm' }, '自动发布开着要再确认')

  // 看过以后文件被覆盖：不办、不归档
  overwrite('a', 'changed')
  assert.equal((await source.run(card('a'), 'approve', {})).status, 'failed')
  await assert.rejects(reviewInbox.decide({ ref: 'clone:a', decision: 'approved', expect: { stamp: card('a').version } }), /已经换过/)
  assert.deepEqual([(await record('a')).decision, archived], ['pending', 0])

  // 归档那一会儿换了文件、或电脑上刚好处理了：写进去之前再查一次
  onArchive = () => overwrite('b', 'changed in archive')
  await assert.rejects(reviewInbox.decide({ ref: 'clone:b', decision: 'approved', expect: { stamp: card('b').version } }), /已经换过/)
  onArchive = () => {}
  assert.equal((await record('b')).decision, 'pending')

  // 列出来以后文件没了：点通过不执行，也不再出现
  let asked = 0
  const watch = createReviewSource({ reviews: (decision) => reviewInbox.list({ decision }), decide: async () => { asked += 1 }, autoPublishOn: async () => false })
  rmSync(items[1].mediaPath)
  for (const action of ['approve', 'daily'] as const) assert.equal((await watch.run(card('b'), action, {})).status, 'failed')
  assert.deepEqual([asked, (await record('b')).decision, (await watch.get('clone:b')).state], [0, 'pending', 'gone'])
  assert.equal((await watch.list()).some((item) => item.sourceId === 'clone:b'), false)
  // 空文件、不是视频、读不出来的也不出来
  writeFileSync(items[1].mediaPath, '')
  assert.equal((await watch.get('clone:b')).state, 'gone')
  writeFileSync(items[1].mediaPath, 'b')
  assert.equal((await watch.get('clone:b')).state, 'open')
  assert.equal((await createReviewSource({ reviews: (decision) => reviewInbox.list({ decision }), autoPublishOn: async () => false, playable: () => false }).get('clone:b')).state, 'gone')
  Object.assign(items[1], { mediaType: 'image' })
  assert.equal((await watch.get('clone:b')).state, 'gone')

  // 正常通过；再点一次不办
  const done = await source.run(card('c'), 'approve', {})
  assert.equal(done.status, 'done', done.message)
  assert.deepEqual([(await record('c')).decision, (await record('c')).stamp], ['approved', card('c').version])
  assert.match((await source.run(card('c'), 'reject', {})).message, /已经处理过/)
  await assert.rejects(reviewInbox.decide({ ref: 'clone:c', decision: 'redo', expect: { stamp: card('c').version } }), /已经处理过/)
  assert.equal((await source.get('clone:c')).state, 'handled')
  assert.equal((await source.get('clone:none')).state, 'gone')

  // 退回：记下原因，说清楚不会自动重做
  const back = await source.run(card('d'), 'reject', { note: '链子断了' })
  assert.match(back.message, /已退回.*不会自动重做/)
  assert.deepEqual([(await record('d')).decision, (await record('d')).note], ['redo', '链子断了'])

  // 不带 expect 的照旧：处理过的可以改主意，换过的文件也照当时的记
  await reviewInbox.decide({ ref: 'clone:c', decision: 'discarded', learn: false })
  assert.equal((await record('c')).decision, 'discarded')
  await reviewInbox.decide({ ref: 'clone:a', decision: 'daily', learn: false })
  assert.deepEqual([(await record('a')).decision, (await record('a')).stamp], ['daily', clipStamp(items[0].mediaPath)])

  // 自动发布没开：点一下就办；Claude 看的是旧文件，意见不显示；没有文件、在重做的不给审
  publishing = false
  const e = items[4]
  await reviewStore.mutate((db) => { db.records[e.ref]!.claude = { ok: false, why: '变款了', at: 1, stamp: String(statSync(e.mediaPath).mtimeMs) } })
  let open: any = await source.get(e.ref)
  assert.deepEqual([open.item.risk, factOf(open.item, 'Claude 的意见')], [{}, '有问题：变款了'])
  await reviewStore.mutate((db) => { db.records[e.ref]!.claude!.stamp = '1' })
  open = await source.get(e.ref)
  assert.equal(factOf(open.item, 'Claude 的意见'), undefined)
  e.status = 'running'
  assert.equal((await source.get(e.ref)).state, 'gone')
  Object.assign(e, { status: 'ready', mediaPath: join(root, 'none.mp4') })
  assert.equal((await source.list()).some((item) => item.sourceId === e.ref), false)

  // 已经记下、后面刷新界面才出错：算办好了
  e.mediaPath = join(root, 'e.mp4')
  const shaky = createReviewSource({ reviews: (decision) => reviewInbox.list({ decision }), decide: async (input) => { await reviewInbox.decide(input); throw new Error('刷新失败') }, autoPublishOn: async () => false })
  assert.equal((await shaky.run((await shaky.list()).find((item) => item.sourceId === e.ref)!, 'daily', {})).status, 'done')
}

async function manager() {
  const { createManagerSource, adRefusal } = await import('../src/main/modules/chat-approval/sources/manager')
  const { hideContacts } = await import('../src/main/modules/ai-manager/claudeSkills/growthOpsDeps')
  const { normalizeAiManagerSettings } = await import('../src/shared/aiManager')
  const now = Date.now()
  const settings = { ...normalizeAiManagerSettings({}), claudeDesk: true }
  const base = { runId: 'r', reason: '因为', waitReason: 'needs_approval', undoable: true, status: 'pending', createdAt: now, expiresAt: now + DAY }
  const ad: any = { ...base, id: 'ad', key: 'gmv:1', topic: 'ads:c1', tool: 'ads_scale_up', area: 'ads', title: '加预算', change: { label: '日预算', from: '100', to: '110' }, guard: '一次最多 20%', imageUrl: 'https://x/a.jpg' }
  const reply: any = { ...base, id: 'reply', key: 'creators:reply:s1:k@100', tool: 'creator_reply', area: 'creators', title: '回复 1 位达人', undoable: false, shopName: '店', people: [{ id: 'k', handle: 'linh' }], chats: [{ id: 'k', handle: 'linh', them: 'zalo: 0912345678', reply: 'Chào bạn', replyZh: '你好', at: 100 }] }
  const reminder: any = { ...base, id: 'tip', key: 'cost:1', tool: 'reminder', area: 'ads', title: '没填成本', waitReason: 'reminder' }
  const clone: any = { ...base, id: 'clone', key: 'clone:1', tool: 'clone_video', area: 'content', title: '复刻', imageUrl: 'C:/a.jpg' }
  let proposals: any[] = [ad, reply, reminder, clone, { ...ad, id: 'old', expiresAt: now - 1 }, { ...ad, id: 'gone', status: 'skipped' }]
  let actions: any[] = []
  let talk: any = { creatorAt: 100, lastAt: 100, lastFromMe: false }
  let checkAd: () => Promise<string | undefined> = async () => undefined
  let held = false
  let approve = async (id: string): Promise<any> => {
    const item = proposals.find((entry) => entry.id === id)
    Object.assign(item, item.tool === 'reminder' ? { status: 'acknowledged' } : { status: 'done', actionId: `act-${id}` })
    if (item.tool !== 'reminder') actions.push({ id: `act-${id}`, status: 'done', result: '办好了', by: 'approved' })
    return item
  }
  const calls: string[] = []
  const reset = () => { proposals = structuredClone([ad, reply, reminder, clone]); actions = []; calls.length = 0; held = false; checkAd = async () => undefined; talk = { creatorAt: 100, lastAt: 100, lastFromMe: false } }
  const source = createManagerSource({
    snapshot: async () => structuredClone({ settings, proposals, actions }),
    extras: async (list) => new Map(list.map((item) => [item.id, { scopes: [], ...(item.id === 'reply' ? { replyShopId: 's1' } : {}), ...(item.id === 'clone' ? { solo: 'need_size' as const } : {}) }])),
    conversation: async () => talk,
    hide: async (text) => hideContacts(text),
    approve: async (id) => { calls.push(`approve:${id}`); return approve(id) },
    skip: async (id) => { calls.push(`skip:${id}`); const item = proposals.find((entry) => entry.id === id); item.status = 'skipped'; return item },
    held: async () => held,
    checkAd: async () => { calls.push('check'); return checkAd() },
    adUnsure: async () => false,
    now: () => now,
  })
  const get = async (id: string): Promise<any> => ((await source.get(id)) as any).item

  const list = await source.list()
  assert.deepEqual(list.map((item) => [item.sourceId, item.kind, item.actions.join(), item.risk.approve]), [
    ['ad', 'ads', 'approve,reject', 'confirm'], ['reply', 'creators', 'approve,reject', 'confirm'], ['tip', 'manager', 'ack', undefined], ['clone', 'manager', 'approve,reject', 'desktopOnly'],
  ], '过期的、处理过的不出来')
  assert.equal(list[0]!.topic, 'ads:c1')
  assert.deepEqual([factOf(list[0], '日预算'), list[0]!.media.length, list[3]!.media.length], ['100 → 110', 1, 0], '本机图不当网址发')
  assert.doesNotMatch(JSON.stringify(list), /0912345678/, '达人的电话不发出去')
  assert.match(list[1]!.reason!, /回他：Chào bạn（你好）/)
  assert.deepEqual(list[1]!.facts.slice(0, 2).map((fact) => fact.label), ['店铺', '达人'])
  assert.deepEqual([(await source.get('old')).state, (await source.get('gone')).state, (await source.get('none')).state], ['gone', 'handled', 'gone'])

  // 换标题、理由不算变；换数、换回复才算
  const version = list[0]!.version
  Object.assign(proposals[0], { title: '别的说法', reason: '别的理由' })
  assert.equal((await get('ad')).version, version)
  proposals[0].change = { ...ad.change, to: '120' }
  assert.notEqual((await get('ad')).version, version)
  assert.match((await source.run(list[0]!, 'approve', {})).message, /已经变了/)
  assert.deepEqual(calls, [])

  // 只能回电脑批的
  for (const waitReason of ['over_limit', 'over_monthly_cap', 'over_cap', 'braked', 'paused_after_errors', 'ads_data_gap']) {
    reset()
    proposals[0].waitReason = waitReason
    const item = await get('ad')
    assert.equal(item.risk.approve, 'desktopOnly', waitReason)
    assert.ok(item.desktopReason)
    assert.equal((await source.run(item, 'approve', {})).status, 'failed')
    assert.deepEqual(calls, [], '不核对也不执行')
  }
  reset()
  proposals[0].claude = { verdict: 'hold', why: '等数据' }
  assert.match((await get('ad')).desktopReason, /等数据/)

  // 投放核对没过、出错：什么都不执行
  for (const check of [async () => '要核对的数取不全', async () => { throw new Error('没改：这个计划现在是停着的') }]) {
    reset()
    checkAd = check
    const result = await source.run(await get('ad'), 'approve', {})
    assert.equal(result.status, 'failed')
    assert.match(result.message, /没有执行：(要核对的数取不全|这个计划现在是停着的)/)
    assert.deepEqual([calls, proposals[0].status], [['check'], 'pending'])
  }
  // 核对那一会儿内容变了也不执行
  reset()
  checkAd = async () => { proposals[0].change.to = '150'; return undefined }
  assert.match((await source.run(await get('ad'), 'approve', {})).message, /没有执行：内容已经变了/)
  assert.deepEqual(calls, ['check'])
  const needs = (reason: string) => ({ message: 'x', detail: { needsConfirm: true, reason } })
  assert.equal(adRefusal(undefined), undefined)
  assert.equal(adRefusal(needs('这类改动还没真做成过，第一次要你点头')), undefined, '手机上的确认就是点头')
  assert.match(adRefusal(needs('这类改动还没真做成过，第一次要你点头；只成交了 2 单'))!, /只成交了 2 单/)

  reset()
  held = true
  assert.match((await source.run(await get('ad'), 'approve', {})).message, /Claude 刚说先别做/)
  assert.deepEqual(calls, [])

  reset()
  assert.deepEqual(await source.run(await get('ad'), 'approve', {}), { status: 'done', message: '办好了' })
  assert.deepEqual(calls, ['check', 'approve:ad'])

  // 达人又说了新话：指纹变、只能回电脑、旧卡不能发
  reset()
  const before = await get('reply')
  talk = { creatorAt: 200, lastAt: 200, lastFromMe: false }
  const after = await get('reply')
  assert.notEqual(after.version, before.version)
  assert.equal(after.risk.approve, 'desktopOnly')
  assert.match((await source.run(before, 'approve', {})).message, /又有新消息/)
  assert.match((await source.run(after, 'approve', {})).message, /又有新消息/)
  assert.deepEqual(calls, [])
  talk = { creatorAt: 100, lastAt: 100, lastFromMe: false }
  proposals[1].chats[0].at = 101
  assert.notEqual((await get('reply')).version, before.version, '店长照新消息重写了也算变')

  // 回复太长手机上看不全：只能回电脑批
  reset()
  proposals[1].chats[0].reply = 'x'.repeat(3000)
  const long = await get('reply')
  assert.equal(long.risk.approve, 'desktopOnly')
  assert.match((await source.run(long, 'approve', {})).message, /看不全/)
  assert.deepEqual(calls, [])

  // 慢的跟到底；执行中途出错的不说没做
  reset()
  approve = async (id) => { const item = proposals.find((entry) => entry.id === id); Object.assign(item, { status: 'done', actionId: 'slow' }); actions.push({ id: 'slow', status: 'running', result: '正在挑人' }); return item }
  const slow = await source.run(await get('reply'), 'approve', {})
  assert.deepEqual([slow.status, slow.followId], ['running', 'slow'])
  Object.assign(actions[0], { status: 'done', result: '发好了' })
  assert.deepEqual(await source.follow!('slow'), { status: 'done', message: '发好了' })
  assert.equal((await source.follow!('none')).status, 'unknown')
  reset()
  approve = async (id) => { proposals.find((entry) => entry.id === id).status = 'running'; throw new Error('磁盘满了') }
  assert.equal((await source.run(await get('reply'), 'approve', {})).status, 'unknown')
  reset()
  approve = async () => { throw new Error('这条已经处理过了') }
  assert.equal((await source.run(await get('reply'), 'approve', {})).status, 'failed')

  reset()
  assert.equal((await source.run(await get('clone'), 'reject', {})).status, 'done', '不能在手机上批的也能说不要')
  assert.equal((await source.run(await get('tip'), 'approve', {})).status, 'failed')
  approve = async (id) => ({ ...proposals.find((entry) => entry.id === id), status: 'acknowledged' })
  assert.deepEqual(await source.run(await get('tip'), 'ack', {}), { status: 'done', message: '知道了' })
  assert.deepEqual(calls, ['skip:clone', 'approve:tip'])
}

async function agentRun() {
  const { createAgentRunSource } = await import('../src/main/modules/chat-approval/sources/agentRun')
  const now = Date.now()
  const run: any = { id: 'run', shortId: 'AB12', status: 'waiting_approval', activeRevision: 2, revisions: [{ version: 2, hash: 'h:2', summary: '做两条片' }], warningCount: 0, updatedAt: now }
  const runs = [run, { ...run, id: 'stale', updatedAt: now - 8 * DAY }, { ...run, id: 'busy', status: 'running' }]
  const calls: any[] = []
  const source = createAgentRunSource({ read: async () => ({ runs, steps: [{ runId: 'run', revision: 2, order: 1, title: '复刻', intentType: 'Intent.CommerceVideoCreate', input: {} }] as any }), approve: async (input) => { calls.push(input); run.status = 'running' }, reject: async () => { throw new Error('Run is not waiting for approval') }, now: () => now })
  const [item, ...rest] = await source.list()
  assert.equal(rest.length, 0)
  assert.deepEqual([item!.version, item!.risk.approve, item!.reason], ['2:h:2', 'confirm', '做两条片\n\n步骤：\n1. 复刻'])
  assert.match(factOf(item, '预计花费'), /16 次生成/)
  assert.equal((await source.run(item!, 'reject', {})).message, '这条已经处理过了')
  assert.match((await source.run({ ...item!, version: '1:h' }, 'approve', {})).message, /改过了/)
  assert.deepEqual([(await source.run(item!, 'approve', {})).followId, calls[0].revision, calls[0].planHash], ['run', 2, 'h:2'])
  assert.equal((await source.follow!('run')).status, 'running')
  Object.assign(run, { status: 'failed', error: 'Provider timeout' })
  assert.doesNotMatch((await source.follow!('run')).message, /Provider/)
}

async function notices() {
  const { createNoticeCollector } = await import('../src/main/modules/chat-approval/sources/notices')
  const start = new Date(2026, 11, 24, 12).getTime()
  let now = start
  let reads = 0
  const collect = createNoticeCollector({
    now: () => now,
    livePhotos: async () => { reads += 1; return [{ id: 'l', updatedAt: now, awaitingStillPick: true }, { id: 'old', updatedAt: now - 4 * DAY, awaitingStillPick: true }, { id: 'ok', updatedAt: now, packagingStatus: 'completed' }] as any },
    creativeTasks: async () => [{ id: 't', updatedAt: now, shots: [{ id: 's', awaitingStillPick: true }, { id: 'x', status: 'completed' }] }] as any,
    publishTasks: async () => [{ id: 'p', state: 'failed', updatedAt: now }, { id: 'd1', state: 'draft', updatedAt: now }, { id: 'd2', state: 'draft', updatedAt: now }] as any,
    launches: async () => [{ id: 'j', title: '上新', items: [{ id: 'i', productName: '耳环', pickUntil: 5, stages: { pick: { status: 'waiting' } } }] }] as any,
    outreach: async () => [{ id: 'o1', shopId: 's', status: 'verify' }, { id: 'o2', shopId: 's', status: 'verify' }, { id: 'o3', shopId: 'z', status: 'running' }] as any,
    shopNames: async () => new Map([['s', 'LUMÉE']]),
    storeEdits: async () => [1, 2].map((n) => ({ id: `e${n}`, batchId: 'b', shopKey: 'k', updatedAt: now, error: 'TikTok 要求拖一下滑块验证' })) as any,
    alerts: async () => [{ id: 'a', kind: 'ads_loss', level: 'critical', title: '在亏', detail: '', at: now }, { id: 'b', kind: 'self_run', level: 'warning', title: 'x', detail: '', at: now }, { id: 'c', kind: 'ads_loss', level: 'warning', title: 'x', detail: '', at: now, acknowledgedAt: 1 }] as any,
  })
  const first = await collect()
  assert.deepEqual(first.map((item) => item.key), ['livePhoto:l:pick', 'creative:t:s:pick', 'publish:p:failed', 'publish:drafts:2026-12-24', 'launch:j:i:pick:5', 'verify:creators:s:o1:2026-12-24', 'verify:storeEdits:k:b', 'alert:a'])
  assert.ok(first.every((item) => /电脑/.test(item.body)))
  now += 60_000
  assert.deepEqual((await collect()).map((item) => item.key), first.map((item) => item.key), '每分钟看，编号不变')
  assert.equal(reads, 1, '整张表五分钟才读一次')
  now += 5 * 60_000
  await collect()
  assert.equal(reads, 2)
  // 一样读不出来，别的照常
  const quiet = console.warn
  console.warn = () => {}
  const broken = createNoticeCollector({ now: () => start, livePhotos: async () => { throw new Error('坏了') }, creativeTasks: async () => [], publishTasks: async () => [], launches: async () => { throw new Error('坏了') }, outreach: async () => [], storeEdits: async () => [], alerts: async () => [{ id: 'a', kind: 'ads_loss', level: 'warning', title: '在亏', detail: '', at: start }] as any })
  assert.deepEqual((await broken()).map((item) => item.key), ['alert:a'])
  console.warn = quiet
}

/** 默认依赖真的接得上：临时目录里放一份店长记录，只读，不改文件 */
async function wired() {
  const { mkdirSync, readFileSync } = await import('node:fs')
  const { getAppPaths } = await import('../src/main/lib/paths')
  const { createManagerSource } = await import('../src/main/modules/chat-approval/sources/manager')
  const file = join(getAppPaths().dbDir, 'ai-manager.json')
  mkdirSync(getAppPaths().dbDir, { recursive: true })
  const now = Date.now()
  const proposal = { id: 'x', runId: 'r', key: 'creators:invite:s:1', tool: 'creator_invite', area: 'creators', title: '邀约', reason: '', waitReason: 'needs_approval', undoable: false, status: 'pending', createdAt: now, expiresAt: now + DAY, payload: { type: 'creator', op: 'invite', shopId: 's', count: 12 } }
  writeFileSync(file, JSON.stringify({ schemaVersion: 1, migrated: true, settings: {}, proposals: [proposal] }))
  const before = readFileSync(file, 'utf8')
  const { aiManager } = await import('../src/main/modules/ai-manager/service')
  const snapshot = async () => ({ settings: await aiManager.settings(), proposals: [{ ...proposal, payload: undefined } as any], actions: [] })
  const [item] = await createManagerSource({ snapshot }).list()
  assert.equal(factOf(item, '佣金'), '15%', '佣金从执行内容里算')
  assert.equal(readFileSync(file, 'utf8'), before)
}

/** 默认的投放核对：Claude 的开关全关也能核，核对时只读，不改投放、不写记录 */
async function adCheck() {
  const { setGrowthOpsTestDependencies } = await import('../src/main/modules/ai-manager/claudeSkills/growthOpsDeps')
  const { createManagerSource } = await import('../src/main/modules/chat-approval/sources/manager')
  const { normalizeAiManagerSettings } = await import('../src/shared/aiManager')
  const now = Date.now()
  const settings = normalizeAiManagerSettings({ enabled: true })
  assert.deepEqual([settings.claudeDesk, settings.claudeDirect, settings.claudeGroups.ads], [false, false, false])
  settings.caps.ads.maxDailySpend = 5_000_000
  const campaign = { id: 'c1', bindingId: 'b1', advertiserId: 'a', storeId: 's', name: '计划', operationStatus: 'ENABLE', budget: '1000000', roasBid: '5', lastSyncedAt: 0 }
  let roi7d = 6
  const never = async (): Promise<never> => { throw new Error('核对时不许动') }
  setGrowthOpsTestDependencies({
    manager: async () => ({ settings, running: false, proposals: [], actions: [], paused: {}, brakes: [] }),
    recordAction: never, approve: never, skip: never, undo: never, applyAd: never, records: never,
    syncCampaigns: async () => { campaign.lastSyncedAt = Date.now() + 1000 }, syncToday: async () => undefined,
    adsData: async () => ({ campaigns: [campaign], bindings: [{ id: 'b1', connectionId: 'x', advertiserId: 'a', storeId: 's', storeName: '店', active: true }], connections: [{ id: 'x', state: 'connected' }], missingStores: [], metrics: [] }) as any,
    breakEvens: async () => new Map([['c1', { roi: 3, settled: true }]]),
    adSuggestions: async (id) => (id ? [] : [{ id: '1', campaignId: 'c1', status: 'pending', actionType: 'budget', createdAt: now, currentBudget: '1000000', proposedBudget: '1100000', currentRoasBid: '5', proposedRoasBid: '5' }]) as any,
    adFacts: async () => ({ kind: 'budget_up', campaignId: 'c1', from: 1_000_000, to: 1_100_000, currency: 'VND', roi7d, breakEvenRoi: 2, settlementBreakEven: 3, orders7d: 30, spend7d: 700_000, accountSpend7d: 7_000_000, accountAvgDailySpend: 1_000_000, todaySpend: 300_000, raisedTodayTotal: 0, lastChangeAt: now - 5 * DAY, belowBreakEvenDays: 0, dataThrough: '2026-12-23', today: '2026-12-24', marginKnown: true }) as any,
  })
  const proposal: any = { id: 'ad', key: 'gmv:1', tool: 'ads_scale_up', area: 'ads', title: '加预算', reason: '', waitReason: 'needs_approval', undoable: true, status: 'pending', createdAt: now, expiresAt: now + DAY }
  let approved = 0
  const source = createManagerSource({
    snapshot: async () => ({ settings, proposals: [proposal], actions: [{ id: 'x', status: 'done', result: '改好了' } as any] }), extras: async () => new Map([['ad', { scopes: [] }]]), held: async () => false,
    approve: async () => { approved += 1; return { ...proposal, status: 'done', actionId: 'x' } },
  })
  const [item] = await source.list()
  const good = await source.run(item!, 'approve', {})
  assert.deepEqual([good.status, approved], ['done', 1], good.message)
  roi7d = 3.1
  const bad = await source.run(item!, 'approve', {})
  assert.deepEqual([bad.status, approved], ['failed', 1], bad.message)
}

async function main() {
  await review()
  await manager()
  await agentRun()
  await notices()
  await wired()
  await adCheck()
  console.log('chat-approval-sources smoke OK')
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) }).finally(() => rmSync(root, { recursive: true, force: true }))
