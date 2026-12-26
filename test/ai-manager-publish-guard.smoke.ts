/** 自动发布两道关和日常发：同一批画面只发同一个号、参考自家旧片隔 30 天、像原片的等人点、同一个文件不重发、旧排期原样保留、不挂车单独排。 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime, getAppPaths } from '../src/main/lib/paths'
import { autoPublishRate, canRelease, needsHome, normalizeAutoPublish, tightenAutoPublish } from '../src/shared/autoPublish'
import { dailyCaption, dailyPost } from '../src/shared/dailyPost'
import { frameHash, guardClip, sameFootage } from '../src/shared/publishGuard'
import { clipState } from '../src/shared/spendLedger'
import { geelarkAccountUid } from '../src/shared/geelark'

const root = mkdtempSync(join(tmpdir(), 'vg-publish-guard-'))
process.env.VIDEOGENERATE_DATA_DIR = root
configureAppPathRuntime({ dataDir: root, userDataDir: root })
const MIN = 60_000
const DAY = 86_400_000
/** 编号前 32 位是发布时间 */
const idAt = (at: number) => String((BigInt(Math.floor(at / 1000)) << 32n) + 7n)

async function main() {
  // ---- 规则
  const now0 = new Date(2026, 11, 24, 10).getTime()
  const accounts = [{ uid: 'A', name: 'chunyvizrpa' }, { uid: 'B', name: 'strapstudio.vn' }, { uid: 'V', name: 'virgihreng7', paused: true }]
  const other = { id: '1', author: 'someone' }
  const run = (patch: any) => guardClip({ source: other, kin: [], accounts, now: now0, ...patch })
  assert.deepEqual(run({}), { holds: [] })
  assert.equal(run({ kin: [{ uid: 'B', sent: false, at: 1 }] }).only, 'B', '跟着排过的号走')
  assert.equal(run({ kin: [{ uid: 'A', sent: false, at: 1 }, { uid: 'B', sent: true, at: 9 }] }).only, 'B', '真发过的优先')
  const paused = run({ kin: [{ uid: 'V', sent: true, at: 1 }] })
  assert.deepEqual([paused.only, paused.holds[0]!.code], ['V', 'account']); assert.match(paused.holds[0]!.reason, /发过 virgihreng7.*暂停/)
  assert.deepEqual(run({ kin: [{ uid: 'V', sent: true, at: 1 }], released: ['account'] }), { holds: [] })
  const old = run({ source: { id: '1', own: { uid: 'B' }, postedAt: now0 - 14 * DAY } })
  assert.deepEqual(old.holds.map((item) => item.code), ['own']); assert.match(old.holds[0]!.reason, /strapstudio\.vn.*30 天/)
  assert.deepEqual(run({ source: { id: '1', own: { uid: 'B' }, postedAt: now0 - 31 * DAY } }), { only: 'B', holds: [] }, '隔满了回原来的号')
  assert.match(run({ source: { id: '1', own: { uid: 'A' }, postedAt: now0 - 44 * DAY }, kin: [{ uid: 'B', sent: false, at: 1 }] }).holds[0]!.reason, /两个号会重复/, 'A-286 那种：参考是自家另一个号的')
  assert.match(run({ source: { nickname: 'Blingg Blingg' } }).holds[0]!.reason, /来源不明.*Blingg/)
  assert.match(run({ source: { id: '1', pending: true } }).holds[0]!.reason, /还在查/); assert.match(run({ source: { footage: 'wait' } }).holds[0]!.reason, /还在和自家/); assert.equal(run({ source: { footage: 'blind' } }).holds[0]!.code, 'unknown')
  assert.deepEqual(run({ source: { id: '1', own: {}, pending: true, postedAt: 1 } }).holds.map((item) => item.code), ['unknown'], '知道是自家的、还不知道哪个号：先等查到')
  const clear = run({ source: { footage: 'clear', missing: 2 } }); assert.deepEqual(clear.holds, []); assert.match(clear.note!, /^来源没查到，画面没撞上自家的（有 2 条/)
  assert.deepEqual(run({ source: { footage: 'clear', nearCopy: { why: 'x' } } }).holds.map((item) => item.code), ['copy'], '像原片的不因为画面没撞上就放行')
  assert.equal(run({ source: { ...other, nearCopy: { why: '同一张椅子、同一件衣服' } } }).holds[0]!.code, 'copy')
  assert.deepEqual(run({ source: { none: true } }), { holds: [] })
  // 一款发过几个号：指定的优先；没指定、发过两个的要人选；单条成片还是跟它自己发过的号
  const both = [{ uid: 'B', sent: true, at: 1 }, { uid: 'B', sent: true, at: 2 }, { uid: 'V', sent: true, at: 3 }]
  const ask = run({ history: both }); assert.deepEqual([ask.only, ask.holds.map((item) => item.code)], [undefined, ['pick']]); assert.match(ask.holds[0]!.reason, /这款在两个号都发过（strapstudio\.vn、virgihreng7），请选以后发哪个/)
  assert.deepEqual(run({ history: both, home: 'B' }), { only: 'B', holds: [] }); assert.deepEqual(run({ history: both.slice(0, 2) }), { only: 'B', holds: [] })
  assert.equal(run({ history: both, home: 'B', kin: [{ uid: 'A', sent: true, at: 1 }] }).only, 'A'); assert.equal(run({ home: 'V' }).holds[0]!.code, 'pick')

  // ---- 画面指纹
  const scene = (seed: number) => frameHash(Array.from({ length: 72 }, (_, i) => Math.floor(Math.abs(Math.sin(seed * 91.7 + i * 12.9898) * 43758.5453) % 1 * 255)))
  const clip = [1, 3, 5, 7, 9, 11].map(scene)
  assert.equal(sameFootage(clip, clip.slice(2, 5)), true, '从成片里拆出来的分镜')
  assert.equal(sameFootage(clip, [21, 23, 25, 27].map(scene)), false)
  assert.equal(sameFootage(Array(5).fill(frameHash(Array(72).fill(9))), Array(5).fill(frameHash(Array(72).fill(9)))), false, '纯色画面不算')

  // ---- 文案
  assert.equal(dailyCaption('Bông tai A-291 xinh xinh! Mua ngay chỉ 99k. Lấp lánh mỗi ngày'), 'Bông tai xinh xinh! Lấp lánh mỗi ngày')
  assert.equal(dailyCaption('Bông tai ngôi sao lấp lánh #53', ['Bông tai ngôi sao']), 'lấp lánh')
  assert.equal(dailyCaption('Bấm vào giỏ hàng nhé'), ''); assert.equal(dailyCaption('今天戴这副，¥39 下单'), '今天戴这副')
  const cleaned = dailyPost({ noCart: true as const, productId: '17', productTitle: 'Hoa', videoTitle: 'Hoa xinh', aiGenerated: false })
  assert.deepEqual([cleaned.productId, cleaned.productTitle, cleaned.videoTitle, cleaned.aiGenerated], [undefined, undefined, 'xinh', true])
  const cart = { productId: '17', videoTitle: 'A-1 99k' }; assert.equal(dailyPost(cart), cart, '没标记的原样，不会变成不挂车')

  // ---- 统计、设置
  assert.equal(clipState('made', 'daily'), 'daily'); assert.equal(autoPublishRate([{ ref: 'viral:1', decision: 'daily', decidedAt: 1 }]).reviewed, 0, '不进合格率')
  const cfg0 = normalizeAutoPublish({ mode: 'approved', accounts: [{ uid: 'A' }], daily: { on: true, perDay: 3 } })
  assert.equal(tightenAutoPublish({ daily: { on: true, perDay: 5 } }, cfg0), undefined); assert.deepEqual(tightenAutoPublish({ daily: { on: false, perDay: 3 } }, cfg0), { daily: { on: false, perDay: 3 } })
  assert.equal(tightenAutoPublish({ daily: { on: true, perDay: 1 } }, normalizeAutoPublish({ mode: 'approved' })), undefined, '手机网页打不开')

  // ---- 真的数据怎么读
  const { publishReleases, setPublishGuardTestDependencies, markFileSent } = await import('../src/main/modules/ai-manager/publishGuard')
  const { autoPublish, publishBlock, setAutoPublishTestDependencies } = await import('../src/main/modules/ai-manager/autoPublish')
  let now = now0
  let jobs: any[] = []; let edges: any[] = []; let recs: any[] = []; let list: any[] = []; let sent: string[] = []; let rules: any[] = []; let frames: Record<string, string[]> = {}; let authors: Record<string, any> = {}
  let ownNames: any = { accounts: {}, names: [] }; let downloads: any[] = []; let asked: string[] = []; const slow: Record<string, string[]> = {}
  const dir = join(root, 'clips'); mkdirSync(dir, { recursive: true })
  const file = (name: string, body = name) => { const path = join(dir, `${name}.mp4`); writeFileSync(path, body); return path }
  const store = () => join(getAppPaths().dbDir, 'ai-manager-publish.json')
  let onlyB = false
  const wire = () => {
    setPublishGuardTestDependencies({ jobs: async () => jobs, edges: async () => edges, author: async (id) => authors[id] || (id === '7700000000000000001' ? { handle: 'someone' } : { tried: true }), own: async () => ownNames, downloads: async () => downloads, trace: async () => undefined, warmAuthors: async (ids) => { asked = ids }, kept: async (path) => frames[path], frames: async (path) => { if (!frames[path] && slow[path]) frames[path] = slow[path]; return frames[path] || [] } })
    setAutoPublishTestDependencies({
      facts: (guard, input, tasks, picked) => guard.facts(input, tasks, picked), markSent: markFileSent,
      now: () => now, syncInbox: async () => undefined, records: async () => structuredClone(recs), kinds: async () => new Map(), warmMusic: async () => undefined, inShowcase: async (_id, uid) => !onlyB || uid === 'B', learned: async () => [],
      media: async (path) => ({ hasAudio: !path.includes('silent'), durationSec: path.includes('short') ? 4 : 12 }), views: async () => new Map([['7721955190005402888', 1234]]),
      content: async (ref) => ({ ref, title: ref, productName: 'A-9', productId: recs.find((item) => item.ref === ref)?.productId || 'p', mediaPath: join(dir, `${ref.split(':')[1]}.mp4`), mediaType: 'video' }) as any,
      viral: async () => ({ passed: true, caption: 'Xinh xinh A-9! Mua ngay 99k' }), shopProduct: async () => ({ id: '17', title: 'Bông tai' }), tasks: async () => structuredClone(list),
      createTask: async (path, fields) => { const task = { id: `n${list.length}`, state: 'draft', createdAt: now, updatedAt: now, sourceVideoPath: path, ...fields } as any; list.push(task); return structuredClone(task) },
      updateTask: async (id, patch) => Object.assign(list.find((item) => item.id === id), patch), removeTask: async (id) => { list = list.filter((item) => item.id !== id) },
      submit: async (id) => { const task = list.find((item) => item.id === id); sent.push(task.sourceRef); Object.assign(task, { state: 'published', remoteJobId: 'r', updatedAt: now }); return structuredClone(task) },
      accounts: async () => rules, pauseAccount: async () => undefined,
    })
  }
  const G = geelarkAccountUid('phone1', 'tiktok')
  const cfg = (uids: string[], patch: any = {}) => normalizeAutoPublish({ mode: 'approved', accounts: uids.map((uid) => ({ uid, name: `号${uid}` })), perDay: 20, since: 1, ...patch })
  const reset = (posts: any[] = []) => {
    now += 60 * DAY; jobs = []; edges = []; recs = []; list = []; sent = []; frames = {}; authors = { '7700000000000000001': { handle: 'someone' } }
    rules = ['A', 'B', G].map((uid) => ({ uid, dailyLimit: 20, minGapMinutes: 60, activeStartHour: 0, activeEndHour: 24 }))
    writeFileSync(store(), JSON.stringify({ schemaVersion: 1, posts })); wire()
  }
  mkdirSync(getAppPaths().dbDir, { recursive: true })
  const add = (name: string, patch: any = {}) => { const { source = 'creative-ad:7700000000000000001', job = {}, ...rest } = patch; recs.push({ ref: `viral:${name}`, line: 'clone', productId: name, decision: 'approved', firstSeenAt: now, decidedAt: now, ...rest }); jobs.push({ id: name, productId: rest.productId || name, sourceRef: source, ...job }); return file(name) }
  const post = async (ref: string) => (await autoPublish.view()).posts.find((item) => item.ref === ref)!
  const taskOf = (ref: string) => list.find((item) => item.sourceRef === ref)

  // 同一款照同一条拍的、存档的、手动发过分镜的：都跟着原来的号
  reset(); add('a1', { productId: 'same' }); add('a2', { productId: 'same' }); await autoPublish.tick(cfg(['A', 'B']), 'VN')
  assert.equal(taskOf('viral:a1').connectionUid, taskOf('viral:a2').connectionUid, '同款同参考只去一个号')
  reset(); add('b1'); list.push({ id: 'shot', state: 'published', connectionUid: 'B', sourceRef: 'asset:s1', sourceVideoPath: file('shot'), createdAt: 1, updatedAt: now - DAY }); edges = [{ fromRef: 'viral:b1', toRef: 'asset:s1', relation: 'archived_as' }]
  await autoPublish.tick(cfg(['A', 'B']), 'VN'); assert.equal(taskOf('viral:b1').connectionUid, 'B')
  reset(); add('b2'); const hand = file('b2-hand'); list.push({ id: 'hand', state: 'published', connectionUid: 'B', localProductId: 'b2', sourceVideoPath: hand, createdAt: 1, updatedAt: now - DAY }); frames = { [join(dir, 'b2.mp4')]: clip, [hand]: clip.slice(1, 4) }
  await autoPublish.tick(cfg(['A', 'B']), 'VN'); assert.equal(taskOf('viral:b2').connectionUid, 'B', '来源对不上就比画面')
  // 那个号停了：不换号，等人点「照样发」
  rules.find((item) => item.uid === 'B').paused = true; add('b3', { productId: 'b2' }); await autoPublish.tick(cfg(['A', 'B']), 'VN')
  let held = await post('viral:b3'); assert.deepEqual([held.status, held.holds, canRelease(held)], ['blocked', ['account'], true]); assert.match(held.reason!, /号B/); assert.equal(taskOf('viral:b3'), undefined)
  await autoPublish.release('viral:b3'); await autoPublish.tick(cfg(['A', 'B']), 'VN')
  held = await post('viral:b3'); assert.deepEqual([held.status, held.accountName, held.released], ['scheduled', '号A', ['account']]); assert.ok(held.releasedAt)
  assert.deepEqual((await publishReleases()).map((item) => [item.ref, item.codes]), [['viral:b3', ['account']]], '点了要留记录')
  await assert.rejects(() => autoPublish.release('viral:b3'), /不能点/)

  // 参考是自家旧片、来源不明、和原片几乎一样
  reset(); const ownId = idAt(now - 14 * DAY); list.push({ id: 'own', state: 'published', connectionUid: 'B', connectionName: 'strapstudio.vn', tiktokVideoId: ownId, sourceVideoPath: 'gone.mp4', createdAt: 1, updatedAt: now - 14 * DAY })
  add('c1', { source: `creative-ad:${ownId}` }); add('c2', { source: undefined, job: { sourceRef: undefined } }); add('c3', { job: { nearCopy: { why: '衣服和椅子一样' } } }); add('c4')
  await autoPublish.tick(cfg(['A', 'B']), 'VN')
  assert.deepEqual(await Promise.all(['c1', 'c2', 'c3', 'c4'].map(async (name) => (await post(`viral:${name}`)).holds?.[0])), ['own', 'unknown', 'copy', undefined])
  assert.match((await post('viral:c3')).reason!, /和原片几乎一样.*衣服和椅子一样/); assert.equal((await post('viral:c4')).status, 'scheduled')
  now += 17 * DAY; await autoPublish.tick(cfg(['A', 'B']), 'VN'); assert.equal(taskOf('viral:c1').connectionUid, 'B', '隔满 30 天自己排回原来的号')
  const block = (name: string, uid: string) => publishBlock({ ref: `viral:${name}`, path: join(dir, `${name}.mp4`), productId: name, taskId: taskOf(`viral:${name}`)?.id }, uid, list, cfg(['A', 'B']))
  assert.match(await block('c3', 'A'), /几乎一样/, 'Claude 自己指定号也过同样的关'); assert.equal(await block('c4', taskOf('viral:c4').connectionUid), ''); assert.match(await block('c1', 'A'), /只能用 strapstudio|只能用 号B/)

  // 有编号的：作者是自家另一个号、没连着的自家号、别人、还没查、查过没查到
  reset(); authors = { '7706443069649947924': { handle: 'chunyvizrpa' }, '7717666102515387656': { handle: 'strapstudio.vn' }, '7700000000000000005': { nickname: 'Blingg Blingg', own: true }, '7700000000000000006': {} }
  ownNames = { accounts: { old: 'chunyvizrpa' }, names: ['chunyvizrpa'] }
  const shot = async (name: string, id: string) => { const { createClipGuard } = await import('../src/main/modules/ai-manager/publishGuard'); add(name, { source: `creative-ad:${id}` }); return (await createClipGuard().facts({ ref: `viral:${name}`, path: join(dir, `${name}.mp4`) }, list, [{ uid: 'B', name: 'strapstudio.vn' }])).source }
  assert.deepEqual((await shot('s1', '7706443069649947924')).own, { uid: 'old' }, '以前连过的号也算自家'); assert.deepEqual((await shot('s2', '7717666102515387656')).own, { uid: 'B' })
  const adOwn = await shot('s3', '7700000000000000005'); assert.deepEqual([Boolean(adOwn.own), adOwn.author], [true, 'Blingg Blingg'], '投放后台里是自家号的')
  assert.equal((await shot('s4', '7700000000000000006')).pending, true); const lost = await shot('s5', '7700000000000000007'); assert.deepEqual([lost.pending, lost.own, lost.author], [undefined, undefined, undefined])
  assert.deepEqual([(await shot('s6', '7700000000000000001')).own], [undefined])

  // 没有编号的本地视频：没撞上自家的放行并写明，撞上的停，欠太多没读完的等
  const { warmSources } = await import('../src/main/modules/ai-manager/publishGuard')
  const local = { source: undefined, job: { sourceRef: undefined, referencePath: 'ref.mp4', finalPath: 'x' } }
  reset(); add('n1', local); frames['ref.mp4'] = [21, 23, 25, 27].map(scene)
  const mineFile = file('mine'); frames[mineFile] = clip; list.push({ id: 'mine', state: 'published', connectionUid: 'B', localProductId: 'zz', sourceVideoPath: mineFile, createdAt: 1, updatedAt: now - 5 * DAY })
  await autoPublish.tick(cfg(['A', 'B']), 'VN'); const passed = await post('viral:n1'); assert.deepEqual([passed.status, passed.note], ['scheduled', '来源没查到，画面没撞上自家的'])
  reset(); add('n2', local); frames['ref.mp4'] = clip.slice(1, 5); frames[mineFile] = clip; list.push({ id: 'mine', state: 'published', connectionUid: 'B', localProductId: 'zz', sourceVideoPath: mineFile, createdAt: 1, updatedAt: now - 5 * DAY })
  await autoPublish.tick(cfg(['A', 'B']), 'VN'); assert.deepEqual((await post('viral:n2')).holds, ['own'], '画面是自家发过的')
  reset(); add('n3', local); add('n4', { source: 'creative-ad:7700000000000000009', job: { finalPath: 'x' } }); frames['ref.mp4'] = [21, 23, 25, 27].map(scene)
  for (let i = 0; i < 12; i += 1) { const path = file(`old${i}`); slow[path] = clip; downloads.push({ path, name: 'strapstudio.vn', videoId: idAt(now - 9 * DAY) }) }
  await autoPublish.tick(cfg(['A', 'B']), 'VN'); assert.match((await post('viral:n3')).reason!, /还在和自家/)
  await warmSources(async () => list); assert.deepEqual(asked, ['7700000000000000009']); await autoPublish.tick(cfg(['A', 'B']), 'VN'); assert.equal((await post('viral:n3')).status, 'scheduled', '比完自己接着排')

  // 同一个文件：发过的不重发，没有放行按钮；原文件删了也认得
  reset(); add('d1'); await autoPublish.tick(cfg(['A']), 'VN'); now = Date.parse(taskOf('viral:d1').scheduleAt) - 10 * MIN; await autoPublish.tick(cfg(['A']), 'VN'); assert.deepEqual(sent, ['viral:d1'])
  rmSync(join(dir, 'd1.mp4')); list = []; add('d2'); file('d2', 'd1'); await autoPublish.tick(cfg(['A']), 'VN')
  const twin = await post('viral:d2'); assert.deepEqual([twin.status, twin.holds, list.length], ['skipped', undefined, 0]); assert.match(twin.reason!, /同一个文件/); assert.equal(canRelease(twin), false); await assert.rejects(() => autoPublish.release('viral:d2'), /不能点/)

  // 升级前排好的：不撤、不改时间、不换号，到点照发；之后新来的照新规则
  reset(); const at = new Date(now + 5 * 60 * MIN).toISOString(); add('e1', { job: { nearCopy: { why: 'x' } } }); add('e2', { source: undefined, job: { sourceRef: undefined } })
  list = ['e1', 'e2'].map((name, i) => ({ id: name, state: 'draft', createdBy: 'ai_producer', sourceRef: `viral:${name}`, connectionUid: 'B', productId: '17', localProductId: name, scheduleAt: i ? new Date(now + 9 * 60 * MIN).toISOString() : at, sourceVideoPath: join(dir, `${name}.mp4`), createdAt: 1, updatedAt: 1 }))
  const before = structuredClone(list)
  writeFileSync(store(), JSON.stringify({ schemaVersion: 1, posts: list.map((item) => ({ ref: item.sourceRef, title: 'A-291', status: 'scheduled', taskId: item.id, uid: 'B', accountName: '号B', scheduleAt: item.scheduleAt, at: 1 })) })); wire()
  await autoPublish.tick(cfg(['A', 'B']), 'VN'); await autoPublish.tick(cfg(['A', 'B']), 'VN')
  assert.deepEqual(list, before, '旧排期原样保留'); assert.deepEqual((await Promise.all(['e1', 'e2'].map((name) => post(`viral:${name}`)))).map((item) => [item.status, item.uid]), [['scheduled', 'B'], ['scheduled', 'B']])
  now = Date.parse(at) - 10 * MIN; await autoPublish.tick(cfg(['A', 'B']), 'VN'); assert.deepEqual(sent, ['viral:e1'], '到点照发')

  // 一款在两个号都发过：停下来让人选，没有「照样发」；选好了自己接着排，设置存得住
  reset(); add('h1'); for (const [i, uid] of ['A', 'B'].entries()) list.push({ id: `h-${uid}`, state: 'published', connectionUid: uid, localProductId: 'h1', sourceVideoPath: 'gone.mp4', createdAt: 1, updatedAt: now - (40 + i) * DAY })
  await autoPublish.tick(cfg(['A', 'B']), 'VN'); const choose = await post('viral:h1')
  assert.deepEqual([choose.status, choose.productId, needsHome(choose), canRelease(choose), taskOf('viral:h1')], ['blocked', 'h1', true, false, undefined]); assert.match(choose.reason!, /两个号都发过/)
  const homes = { homes: { h1: { uid: 'B', title: 'A-36' } } }; assert.deepEqual(cfg(['A', 'B'], homes).homes, homes.homes); assert.equal(tightenAutoPublish({ homes: { h1: { uid: 'A', title: '' } } }, cfg(['A', 'B'], homes)), undefined, '网页手机改不了')
  await autoPublish.tick(cfg(['A', 'B'], homes), 'VN'); assert.equal(taskOf('viral:h1').connectionUid, 'B')

  // 没发过的新款先给别的号；发过的老款还跟着主力号；别的号橱窗没有才回主力号；你自己建的、过了时间没交的草稿不算发过
  const busy = () => { for (let i = 0; i < 6; i += 1) list.push({ id: `b${i}`, state: 'published', connectionUid: 'B', productId: `s${i}`, localProductId: i ? `old${i}` : 'w2', sourceVideoPath: 'gone.mp4', createdAt: 1, updatedAt: now - 40 * DAY }) }
  reset(); busy(); for (const name of ['w1', 'w2', 'w3', 'w4']) add(name)
  for (const uid of ['A', 'B']) list.push({ id: `dr-${uid}`, state: 'draft', createdBy: uid === 'A' ? 'user' : 'ai_producer', connectionUid: uid, localProductId: 'w4', sourceVideoPath: 'other.mp4', scheduleAt: new Date(now + (uid === 'A' ? DAY : -DAY)).toISOString(), createdAt: 1, updatedAt: 1 })
  await autoPublish.tick(cfg(['B', 'A']), 'VN')
  assert.deepEqual(['w1', 'w2', 'w3', 'w4'].map((name) => taskOf(`viral:${name}`)?.connectionUid), ['A', 'B', 'A', 'A'])
  reset(); busy(); add('w5'); onlyB = true
  await autoPublish.tick(cfg(['B', 'A']), 'VN'); assert.equal(taskOf('viral:w5').connectionUid, 'B'); assert.match((await post('viral:w5')).reason!, /新款想先给 号A.*橱窗/)
  onlyB = false

  // 重做：没交的撤下来，重新点通过才再排；正在交的不让重做
  reset(); add('r1'); await autoPublish.tick(cfg(['A']), 'VN'); const first = taskOf('viral:r1').id
  taskOf('viral:r1').state = 'uploading'; await assert.rejects(() => autoPublish.holdForRedo('viral:r1'), /不能重做/); taskOf('viral:r1').state = 'draft'
  now += MIN; await autoPublish.holdForRedo('viral:r1'); assert.deepEqual([list.length, (await post('viral:r1')).status, (await post('viral:r1')).recalled], [0, 'skipped', true])
  await autoPublish.tick(cfg(['A']), 'VN'); assert.equal(list.length, 0, '没重新通过就不排'); now += MIN; recs[0].decidedAt = now
  await autoPublish.tick(cfg(['A']), 'VN'); assert.equal((await post('viral:r1')).status, 'scheduled'); assert.ok(first); await autoPublish.holdForRedo('viral:none')
  recs[0].past = [{ decision: 'redo', decidedAt: now - MIN }]; const rate = (await autoPublish.view()).rate; assert.deepEqual([rate.reviewed, rate.approved], [2, 1], '打回过又通过的算 2 条、通过 1 条')

  // ---- 日常发
  reset(); add('f1', { decision: 'daily' }); await autoPublish.tick(cfg(['A', G]), 'VN')
  assert.match((await post('viral:f1')).reason!, /没打开/); assert.equal(list.length, 0, '默认关')
  const daily = { daily: { on: true, perDay: 1 } }
  await autoPublish.tick(cfg(['A'], daily), 'VN'); assert.match((await post('viral:f1')).reason!, /带货授权/); assert.equal(list.length, 0, '带货授权的号不建任务')
  add('f2', { decision: 'daily' }); add('f3', { decision: 'daily', productId: 'f2' }); add('f-short', { decision: 'daily' }); add('f-silent', { decision: 'daily' }); add('sale')
  await autoPublish.tick(cfg(['A', G], daily), 'VN')
  const made = taskOf('viral:f1'); assert.deepEqual([made.noCart, made.connectionUid, made.productId, made.videoTitle, made.aiGenerated], [true, G, undefined, 'Xinh xinh !', true]); assert.doesNotMatch(made.videoTitle, /A-9|99k|Mua/)
  assert.notEqual(new Date(taskOf('viral:f2').scheduleAt).toDateString(), new Date(made.scheduleAt).toDateString(), '一个号一天一条')
  assert.match((await post('viral:f3')).reason!, /7 天内/); assert.match((await post('viral:f-short')).reason!, /4 秒/); assert.match((await post('viral:f-silent')).reason!, /没有声音/)
  assert.equal(taskOf('viral:sale').noCart, undefined); assert.equal(taskOf('viral:sale').productId, '17')
  assert.equal((await autoPublish.stock(cfg(['A', G], daily))).waiting, 1, '日常的不算带货存货')
  // 改回通过：撤下来重新按带货排；没标记的永远要商品
  recs.find((item) => item.ref === 'viral:f2').decision = 'approved'; await autoPublish.tick(cfg(['A', G], daily), 'VN')
  assert.deepEqual([list.filter((item) => item.sourceRef === 'viral:f2').length, taskOf('viral:f2').noCart, taskOf('viral:f2').productId], [1, undefined, '17'])
  now = Date.parse(made.scheduleAt) - 10 * MIN; await autoPublish.tick(cfg(['A', G], daily), 'VN'); assert.ok(sent.includes('viral:f1'))
  taskOf('viral:f1').tiktokVideoId = '7721955190005402888'; assert.equal((await post('viral:f1')).views, 1234)

  // 日常发不占带货条数，间隔照样守
  reset(); rules = [{ uid: G, dailyLimit: 1, minGapMinutes: 60, activeStartHour: 0, activeEndHour: 24 }]; add('g1'); add('g2', { decision: 'daily' }); await autoPublish.tick(cfg([G], daily), 'VN')
  const [sale, free] = ['viral:g1', 'viral:g2'].map((ref) => Date.parse(taskOf(ref).scheduleAt)); assert.ok(Math.abs(sale! - free!) >= 60 * MIN); assert.equal(new Date(sale!).toDateString(), new Date(free!).toDateString())

  assert.ok(existsSync(join(getAppPaths().dbDir, 'ai-manager-publish-guard.json')) && readFileSync(store(), 'utf8').length)
  // Claude 的技能里没有「照样发」
  const { contentSkills } = await import('../src/main/modules/ai-manager/claudeSkills/content')
  assert.ok(!contentSkills.some((item) => /release|force/.test(item.do)))
  console.log('ai-manager-publish-guard smoke OK')
}
main().then(() => 0, (error) => { console.error(error); return 1 }).then((code) => { try { rmSync(root, { recursive: true, force: true }) } catch { /* 占用着就留给系统 */ } process.exit(code) })
