import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** Claude 值班：数据包不带隐私；派活单只认给过的编号；只能收紧，不能放宽 */
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-claude-desk-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  globalThis.fetch = async () => { throw new Error('测试里不许联网') }
  try {
    const { claudeDesk, claudeCandidates, claudeDeskDir, parseClaudeOrders, setClaudeDeskTestDependencies, topicOf } = await import('../src/main/modules/ai-manager/claudeDesk')
    const { reviewStore } = await import('../src/main/modules/content-hub/stores')
    const { aiManagerDayKey, normalizeAiManagerSettings } = await import('../src/shared/aiManager')
    assert.ok(claudeDeskDir().startsWith(root), '只写临时目录')

    const start = new Date(2026, 11, 23, 9).getTime()
    let now = start
    const day = aiManagerDayKey(now)
    const menu = [1, 2, 3].map((n) => ({ ref: `m${n}`, productId: `p${n}`, productName: `款${n}`, creativeId: `76000000000000000${n}`, creativeName: n === 1 ? '爆款 @menu.author' : '爆款', orders: 9, cost: 10, revenue: 50, roi: 5 }))
    let menus = 0
    const videos = path.join(root, 'videos')
    await mkdir(videos)
    const item = async (ref: string, review: Record<string, unknown> = {}) => {
      const mediaPath = path.join(videos, `${ref.replace(':', '-')}.mp4`)
      await writeFile(mediaPath, ref)
      await utimes(mediaPath, 1000, 1000)
      await reviewStore.mutate((db) => { db.records[ref] = { ref, line: 'clone', decision: 'pending', firstSeenAt: 1, ...review } as any })
      return { ref, title: `${ref} @clip.author`, line: 'clone', mediaType: 'video', mediaPath, updatedAt: start }
    }
    await writeFile(path.join(videos, 'reference.mp4'), 'ref')
    const items = [await item('viral:1'), await item('viral:auto'), await item('viral:look'), await item('viral:autook'), await item('viral:user')]
    const record = async (ref: string) => (await reviewStore.read()).records[ref]!
    const decide = (ref: string, patch: Record<string, unknown>) => reviewStore.mutate((db) => { Object.assign(db.records[ref]!, patch) })
    setClaudeDeskTestDependencies({
      now: () => now,
      menu: async () => { menus += 1; return menu },
      creatives: async () => [],
      clips: async () => { const { records } = await reviewStore.read(); return items.map((entry) => ({ ...entry, review: records[entry.ref]! })).filter((entry) => entry.review.decision === 'pending') as any },
      productImage: async () => undefined,
      whiten: async () => undefined,
      isSent: async () => false,
      sheet: async (_video, out) => { await writeFile(out, 'jpg'); return 6 },
    })

    /* ---------- 数据包 ---------- */
    const proposal = (key: string, extra: Record<string, unknown> = {}) => ({ id: key, key, tool: 'variants', area: 'content', status: 'pending', title: `事情 ${key.slice(-1)}`, reason: '有依据', expiresAt: now + DAY, ...extra })
    const A = 'autopilot:replenish:7600000000000000011'
    const B = 'creators:samples:shop-secret-id:2026-12-23'
    const C = 'clone:p1:radar:abc'
    const [TA, TB] = ['creative:7600000000000000011', 'creators:samples:shop-secret-id'] as const
    assert.deepEqual([topicOf({ key: A }), topicOf({ key: 'autopilot:scale_winner:7600000000000000011' }), topicOf({ key: B }), topicOf({ key: 'gmv:x', topic: 'gmv:t' })], [TA, TA, TB, 'gmv:t'], '隔天编号变了也认得是同一件')
    const state = {
      settings: normalizeAiManagerSettings({}), running: false,
      stats: { adGmv: 1, adCost: 1, roi: 1, monthElapsed: 0.5 }, lessons: ['别学 @lesson.author'],
      insights: { products: [{ productId: 't1', name: '款1', quadrant: 'fix', imageUrl: 'https://img.test/product.jpg?token=PRODUCT_TOKEN' }], creatives: [{ creativeId: '1', name: '素材 @creative.author', imageUrl: 'https://img.test/a.jpg?token=CREATIVE_TOKEN' }] },
      alerts: [{ kind: 'action_failed', title: '没做成：发邀约', detail: 'FAILED_DETAIL', level: 'warning' }, { kind: 'ads_loss', title: '在亏钱', detail: 'LOSS_DETAIL', level: 'warning' }],
      pending: [
        proposal(A, { title: '补素材 @some_user.99' }),
        proposal(B, { tool: 'creator_samples', area: 'creators', people: [{ id: '1', handle: 'secret.handle' }], chats: [{ id: '1', handle: 'secret.handle', them: '私聊内容', reply: '' }] }),
        proposal(C, { tool: 'clone_video', title: '照爆款「抖音作者小美」给「款1」复刻一条', reason: '找到同品类的爆款：竞品 抖音作者小美 的视频播放 9 万' }),
        proposal('remind:1', { tool: 'reminder' }),
        proposal('autopilot:replenish:7600000000000000099', { status: 'running', title: '已经在做' }),
      ],
      actions: [{ at: now, tool: 'variants', title: '照 @action.author 做', by: 'auto', status: 'done' }],
    } as any
    const packFile = path.join(claudeDeskDir(), 'today.json')
    const readPack = async () => JSON.parse(await readFile(packFile, 'utf8'))

    assert.equal(await claudeDesk.writePack({ ...state, running: true }, now), false, '店长正在看：不写')
    assert.equal(existsSync(packFile), false)
    assert.equal(await claudeDesk.writePack(state, now), true)
    assert.equal(await claudeDesk.writePack(state, now + 60_000), false, '一小时内不重写')
    const packed = await readFile(packFile, 'utf8')
    for (const secret of ['secret.handle', '私聊内容', 'shop-secret-id', '抖音作者小美', 'FAILED_DETAIL', 'TOKEN', 'img.test', 'some_user', 'menu.author', 'clip.author', 'lesson.author', 'creative.author', 'action.author']) assert.ok(!packed.includes(secret), `数据包里不该有 ${secret}`)
    assert.match(packed, /@某账号/)
    assert.match(packed, /LOSS_DETAIL/, '别的提醒照样给原因')
    let pack = await readPack()
    assert.equal(pack.makeLeft, 2)
    assert.equal(pack.lastOrdersError, undefined)
    assert.deepEqual(pack.pending.map((row: any) => row.tool), ['variants', 'creator_samples', 'clone_video'], '只给等批准的')
    assert.ok(pack.pending.every((row: any) => /^k[0-9a-f]{8}$/.test(row.key)), '只给短编号')
    const [keyA, keyB] = pack.pending.map((row: any) => row.key) as string[]
    assert.equal(pack.clips.length, 5)
    assert.ok(pack.clips.every((clip: any) => existsSync(clip.frames)))
    assert.ok(pack.clips.every((clip: any) => existsSync(clip.reference)), '复刻片要带参考原片的画面')

    /* ---------- 解析 ---------- */
    const seen = { parts: '细圈、一颗圆钻、一颗星', checks: { same: true, stable: true, size: true, scene: true, clean: true } }
    const good = {
      day, summary: '先补素材', highlights: [{ tag: 'nope', text: 'x' }],
      make: [{ ref: 'm1', why: '卖得好' }, { ref: 'm9', why: '编的' }, { ref: 'm1', why: '重复' }, { ref: 'm2', why: 'y' }, { ref: 'm3', why: '超出' }],
      advice: [{ key: 'k1', verdict: 'hold', why: '数据才 1 天' }, { key: 'k1', verdict: 'approve', why: '替你同意' }, { key: A, verdict: 'do', why: '真编号不认' }, { key: 'k1', verdict: 'do', why: '' }],
      clips: [{ ref: 'viral:1', verdict: 'bad', why: '耳环变了' }, { ref: 'viral:2', verdict: 'ok', why: '没给过' }, { ref: 'viral:1', verdict: 'fine', why: '不认识的说法' }, { ref: 'viral:look', verdict: 'look', why: '看不清' }, { ref: 'viral:autook', verdict: 'ok', why: '没问题', ...seen }],
    }
    const known = { packDay: day, menu, keys: { k1: TA }, clipRefs: Object.fromEntries(['viral:1', 'viral:look', 'viral:autook'].map((ref) => [ref, { ref, stamp: '1', path: 'x' }])) }
    const parsed = parseClaudeOrders(good, known, now)
    assert.deepEqual(parsed.make.map((row) => row.item.ref), ['m1', 'm2'])
    const dailyOf = (checks: any) => parseClaudeOrders({ ...good, clips: [{ ref: 'viral:1', verdict: 'daily', why: '款式不对', checks }] }, known, now).clips['viral:1']!
    assert.match(dailyOf({ tidy: true, stable: true, natural: true, allowed: true }).why, /建议「只当日常发」/); assert.match(dailyOf({ tidy: true }).why, /还没核对/); assert.equal(dailyOf({}).ok, false)
    assert.deepEqual(parsed.advice, { [TA]: { verdict: 'hold', why: '数据才 1 天' } }, '短编号换回真编号')
    assert.deepEqual(parsed.clips, { 'viral:1': { ok: false, why: '耳环变了', stamp: '1', path: 'x' }, 'viral:look': { ok: false, look: true, why: '看不清', stamp: '1', path: 'x' }, 'viral:autook': { ok: true, why: '没问题', stamp: '1', path: 'x' } })
    assert.equal(parsed.highlights[0]!.tag, 'info')
    for (const lazy of [{}, { parts: seen.parts }, { ...seen, parts: '' }, { ...seen, checks: { ...seen.checks, scene: 'yes' } }]) {
      const clip = parseClaudeOrders({ ...good, clips: [{ ref: 'viral:1', verdict: 'ok', why: '没问题', ...lazy }] }, known, now).clips['viral:1']!
      assert.deepEqual([clip.ok, clip.look], [false, true], '没逐项看过，不算没问题')
      assert.match(clip.why, /^还没核对：/)
    }
    assert.equal(parsed.dropped, 3 + 3 + 2)
    assert.throws(() => parseClaudeOrders({ ...good, day: '2026-12-22' }, known, now), /不是今天/)
    assert.throws(() => parseClaudeOrders(good, { ...known, packDay: '2026-12-22' }, now), /不是今天/)
    assert.throws(() => parseClaudeOrders({ ...good, summary: '' }, known, now), /总结/)
    assert.throws(() => parseClaudeOrders(null, known, now), /有效/)
    const jobs = claudeCandidates(parsed, [{ key: `autopilot:replenish:${menu[0]!.creativeId}`, at: now - DAY, by: 'auto', status: 'done' }], now)
    assert.deepEqual(jobs.map((job) => [job.tool, job.product!.id]), [['variants', 'p2']], '3 天内照过的不再做')
    assert.deepEqual(claudeCandidates(parsed, [], now, [`autopilot:more_content:${menu[1]!.creativeId}`]).map((job) => job.product!.id), ['p1'], '你拒绝过的不再做')

    /* ---------- 收单 ---------- */
    const file = path.join(claudeDeskDir(), 'orders.json')
    let stamp = 0
    const send = async (body: unknown) => {
      await writeFile(file, typeof body === 'string' ? body : JSON.stringify(body))
      stamp += 1
      await utimes(file, stamp, stamp)
      return claudeDesk.takeOrders(now)
    }
    const order = (patch: Record<string, unknown> = {}) => ({ day: aiManagerDayKey(now), summary: '看完了', make: [], advice: [], clips: [], ...patch })
    assert.equal(await claudeDesk.takeOrders(now), false, '没有派活单')
    assert.equal(await claudeDesk.needsRun(now), false)

    // 坏 JSON：记下原因，不影响下一份
    assert.equal(await send('{坏的'), false)
    assert.equal(await claudeDesk.today(true, now), null)
    now += HOUR + 1
    assert.equal(await claudeDesk.writePack(state, now), true)
    assert.ok((await readPack()).lastOrdersError, '坏的派活单要告诉 Claude')
    assert.equal(menus, 1, '菜单一天只算一次')

    pack = await readPack()
    // 写包之后店长自动通过了三条、你自己通过了一条
    for (const ref of ['viral:auto', 'viral:look', 'viral:autook']) await decide(ref, { decision: 'approved', by: 'auto', decidedAt: now })
    await decide('viral:user', { decision: 'approved', decidedAt: now })
    const code = (ref: string) => pack.clips.find((clip: any) => clip.title.startsWith(ref + ' '))?.ref || ref
    const bad = (ref: string, verdict = 'bad') => ({ ref: code(ref), verdict, why: '第 3 格耳环变了', ...(verdict === 'ok' ? seen : {}) })
    assert.equal(await send(order({
      make: [{ ref: 'm1', why: '卖得好' }, { ref: 'm9', why: '编的' }],
      advice: [{ key: keyA, verdict: 'hold', why: '数据才 1 天' }, { key: 'k00000000', verdict: 'do', why: '编的' }],
      clips: [bad('viral:1'), bad('viral:auto'), bad('viral:look', 'look'), bad('viral:autook', 'ok'), bad('viral:user')],
    })), true, '上一份坏了，这份照收')
    assert.equal(await claudeDesk.takeOrders(now), false, '同一份只收一次')
    assert.equal((await record('viral:1')).claude!.ok, false)
    assert.equal((await record('viral:1')).decision, 'pending')
    assert.deepEqual([(await record('viral:auto')).decision, (await record('viral:auto')).by, (await record('viral:auto')).decidedAt], ['pending', undefined, undefined], '自动通过的退回来')
    assert.equal((await record('viral:look')).decision, 'pending', '拿不准的也退回来')
    assert.equal((await record('viral:look')).claude!.look, true)
    assert.deepEqual([(await record('viral:autook')).decision, (await record('viral:autook')).by], ['approved', 'auto'])
    assert.deepEqual([(await record('viral:user')).decision, (await record('viral:user')).claude], ['approved', undefined], '你自己通过的不动')

    // needsRun 最多 3 次；照着看过就不用了
    assert.deepEqual([await claudeDesk.needsRun(now), await claudeDesk.needsRun(now), await claudeDesk.needsRun(now), await claudeDesk.needsRun(now)], [true, true, true, false])
    assert.equal(await claudeDesk.today(false, now), null, '关了就当没有')
    const first = (await claudeDesk.today(true, now))!
    assert.equal(first.advice[TA]!.verdict, 'hold')
    assert.equal(claudeDesk.freshBrief(first, now)!.by, 'claude')
    assert.equal(claudeDesk.freshBrief(first, now + 3 * HOUR), null)

    // 编号对不上的条数写进下一份包；看过的成片不再给，文件重做过的重新给
    now += HOUR + 1
    // 旧包里的 A 已经不在待批准里了，只剩 B
    const later = { ...state, pending: [state.pending[1]] }
    await claudeDesk.writePack(later, now)
    pack = await readPack()
    assert.match(pack.lastOrdersError, /有 2 条没收/)
    assert.equal(pack.makeLeft, 1)
    assert.deepEqual(pack.clips, [], '都看过了')
    await utimes(items[0]!.mediaPath, 2000, 2000)
    now += HOUR + 1
    await claudeDesk.writePack(later, now)
    pack = await readPack()
    assert.deepEqual(pack.clips.map((clip: any) => clip.title.split(' ')[0]), ['viral:1'], '重做过的要重新看')
    assert.deepEqual(pack.pending.map((row: any) => row.key), [keyB])

    // 同一天第二份：累计最多 2 条，派过的留着；没提到的「先别做」还在；旧包里的编号照样认
    assert.equal(await send(order({ make: [{ ref: 'm2', why: '也不错' }, { ref: 'm3', why: '超出' }], advice: [{ key: keyB, verdict: 'hold', why: '先等等' }], clips: [bad('viral:1', 'ok')] })), true)
    let today = (await claudeDesk.today(true, now))!
    assert.deepEqual(today.make.map((row) => row.item.ref), ['m1', 'm2'])
    assert.deepEqual([today.advice[TA]!.verdict, today.advice[TB]!.verdict], ['hold', 'hold'])
    assert.equal((await record('viral:1')).claude!.ok, true, '重做后的新意见')
    assert.equal(await claudeDesk.needsRun(now), true, '新的一份重新算次数')
    await claudeDesk.markApplied(first)
    assert.equal(await claudeDesk.needsRun(now), true, '照旧的那份看完，不算新的这份看过')
    await claudeDesk.markApplied(today)
    assert.equal(await claudeDesk.needsRun(now), false)

    assert.equal(await send(order({ advice: [{ key: keyA, verdict: 'hold', why: '还是先别做' }] })), true)
    assert.equal((await claudeDesk.today(true, now))!.advice[TA]!.why, '还是先别做', '同一天旧包里的编号仍然认')
    const heldAt = now
    // 看完之后片子又重做了：意见说的是旧画面，不算；超出每天条数的也报给它
    await utimes(items[0]!.mediaPath, 3000, 3000)
    assert.equal(await send(order({ make: [{ ref: 'm3', why: '第三条' }], advice: [{ key: keyA, verdict: 'hold', why: '还是先别做' }], clips: [bad('viral:1')] })), true)
    assert.equal((await record('viral:1')).claude!.ok, true, '旧画面的意见不记到新片上')
    await claudeDesk.writePack(later, now + HOUR + 1)
    assert.match((await readPack()).lastOrdersError, /有 2 条没收/)
    assert.equal(await send(order({ advice: [{ key: keyA, verdict: 'hold', why: '还是先别做' }] })), true)
    now += HOUR + 1
    await claudeDesk.writePack(later, now + HOUR + 1)
    assert.equal((await readPack()).lastOrdersError, undefined, '都收进去了就不再报')

    // 第二天：派的活作废，「先别做」还有效；没提到的不解除，明确写 do 才解除
    now = start + DAY
    today = (await claudeDesk.today(true, now))!
    assert.deepEqual([today.make, today.summary, today.advice[TA]!.verdict], [[], '', 'hold'])
    assert.equal(claudeDesk.freshBrief(today, now), null)
    assert.equal(await claudeDesk.needsRun(now), false, '昨天的单不补跑')
    await claudeDesk.writePack(state, now)
    assert.equal(menus, 2, '新的一天重算菜单')
    assert.equal(await send(order()), true)
    assert.equal((await claudeDesk.today(true, now))!.advice[TA]!.verdict, 'hold')
    assert.equal(await send(order({ advice: [{ key: keyA, verdict: 'do', why: '数据够了' }] })), true)
    today = (await claudeDesk.today(true, now))!
    assert.deepEqual([today.advice[TA]!.verdict, today.advice[TB]!.verdict], ['do', 'hold'])
    assert.equal((await claudeDesk.today(true, start + 2 * DAY))!.advice[TA], undefined, '解除以后第三天也不再拦')
    assert.ok(await claudeDesk.today(true, heldAt + 48 * HOUR - 1))
    assert.equal(await claudeDesk.today(true, heldAt + 48 * HOUR), null, '满 48 小时作废')
    console.log('ai-manager-claude-desk smoke passed')
  } finally { await rm(root, { recursive: true, force: true }) }
}
void main().catch((error) => { console.error(error); process.exitCode = 1 })
