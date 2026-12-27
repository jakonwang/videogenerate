/**
 * 首图图库：并发取图、退回、重启恢复、不重样、补画数量、停款、带图开任务不再画首图、旧流程不变。
 * 全是本机假的，不联网、不花钱。运行：npx tsx test/viral-image-stock.smoke.ts
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const root = mkdtempSync(join(tmpdir(), 'viral-stock-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
const DAY = 86_400_000
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const shared = await import('../src/shared/viralImageStock')
  const { imageStock, setStockLookForTest } = await import('../src/main/modules/viral-shoot/imageStock')
  const { viralShootService: service, setViralShootTestDependencies, resetViralShootForTest, runViralShootUpkeepForTest } = await import('../src/main/modules/viral-shoot/service')
  const { viralJobStore } = await import('../src/main/modules/viral-shoot/jobStore')

  const reference = join(root, 'ref.mp4')
  writeFileSync(reference, 'video')
  const shotOf = (action: string, setup = 1, over: object = {}) => ({ id: `s${setup}`, startSec: 0, endSec: 3, frameSec: 1, action, setup, framing: 'f', motion: 'm', faceVisible: false, ...over }) as never
  const card = (room = 'r', person = 'p') => ({ suitable: true, reason: '', summary: '', person, room, shots: [], captions: ['a'] }) as never
  /** 每张图画面不同，指纹才不会撞；seed 一样就是同一张画面 */
  const picture = async (seed: number) => {
    const path = join(root, `pic_${seed}_${Math.random().toString(36).slice(2)}.png`)
    let state = seed * 7919 + 1
    const data = Buffer.from(Array.from({ length: 9 * 12 }, () => (state = (state * 1103515245 + 12345) % 2147483648) % 256))
    await sharp(data, { raw: { width: 9, height: 12, channels: 1 } }).resize(90, 120, { kernel: 'nearest' }).png().toFile(path)
    return path
  }
  let batch = 0
  let seed = 100
  const add = async (productId: string, poses: string[], over: { scene?: string; outfit?: string; at?: number; seed?: number; samePlace?: boolean; ref?: string } = {}) => {
    const images = await Promise.all(poses.map(async (pose, index) => ({ shot: shotOf(pose, index + 1), path: await picture(over.seed ?? ++seed), box: [1, 2, 3, 4] as [number, number, number, number], bottom: 0.6 })))
    const added = await imageStock.add({ batchId: `b${++batch}`, productId, productName: productId, kind: 'earring', card: card(over.scene ?? `room ${batch}`, over.outfit ?? `outfit ${batch}`), images, referencePath: reference, referenceId: over.ref ?? `ref:${batch}`, now: over.at })
    return await imageStock.judge(added[0]!.groupId, { images: Object.fromEntries(added.map((image) => [image.id, { ok: true }])), samePlace: over.samePlace ?? true })
  }
  const of = async (id: string) => (await imageStock.list()).find((image) => image.id === id)!
  const take = (jobId: string, productId: string, over: object = {}) => imageStock.take({ jobId, productId, dailyCount: 20, ...over })
  const got = (result: Awaited<ReturnType<typeof take>>) => { assert.ok('images' in result, JSON.stringify(result)); return result.images }
  const refused = (result: Awaited<ReturnType<typeof take>>, why: RegExp) => { assert.ok('reason' in result, '不该取到'); assert.match(result.reason, why) }

  // ---- 入库：待挑的取不到；同一批重复交不会多出来；结论要给全
  const raw = { batchId: 'once', productId: 'in', productName: 'in', kind: 'earring' as const, card: card(), images: [{ shot: shotOf('hold', 1, { closePct: 70 }), path: await picture(1) }, { shot: shotOf('worn', 2), path: await picture(2) }], failures: [{ shot: shotOf('hold'), reason: '多一颗钻' }], referencePath: reference }
  const once = await imageStock.add(raw)
  assert.equal((await imageStock.add(raw)).length, 3)
  assert.equal((await imageStock.list('in')).length, 3)
  const [bad, one, two] = once
  assert.deepEqual([bad!.status, bad!.path, one!.status, one!.distance, two!.distance], ['discarded', undefined, 'pending', 'close', 'mid'])
  assert.ok(one!.look && existsSync(one!.path!) && existsSync(one!.referencePath!))
  refused(await take('x', 'in'), /没有合格的图/)
  await assert.rejects(imageStock.judge(one!.groupId, { images: { [one!.id]: { ok: true } } }), /没给结论/)
  // 没确认是同一个人、同一个场景：拆开，一条只有一张
  await imageStock.judge(one!.groupId, { images: { [one!.id]: { ok: true }, [two!.id]: { ok: true } } })
  assert.equal(got(await take('in1', 'in')).length, 1)
  assert.equal(got(await take('in2', 'in')).length, 1)
  // 问了没答上来：同一次画的、同一个人物描述，照样一组，留提醒；明说不是的才拆
  for (const [samePlace, together] of [[null, true], [false, false]] as const) for (const auto of [true, false]) {
    const mine = await imageStock.add({ ...raw, batchId: `ask${samePlace}${auto}`, productId: 'ask', failures: [] })
    if (auto) await imageStock.judge(mine[0]!.groupId, { images: Object.fromEntries(mine.map((image) => [image.id, { ok: true }])), samePlace })
    else await imageStock.picked(mine[0]!.groupId, { samePlace, doubts: { [mine[0]!.id]: '颜色' } })
    const now = (await imageStock.list('ask')).filter((image) => image.batchId === mine[0]!.batchId)
    assert.equal(new Set(now.map((image) => image.groupId)).size, together ? 1 : 2)
    assert.deepEqual(now.map((image) => /没问出是不是同一个人/.test(image.picked?.doubt ?? '')), [together, together])
    if (!auto) assert.match(now[0]!.picked!.doubt!, /^颜色/)
  }
  // 两张里坏一张：剩一张照样能用
  const half = await imageStock.add({ ...raw, batchId: 'half', productId: 'half', failures: [] })
  await imageStock.judge(half[0]!.groupId, { images: { [half[0]!.id]: { ok: false, reason: '杆在耳垂前' }, [half[1]!.id]: { ok: true } }, samePlace: true })
  assert.deepEqual(got(await take('h1', 'half', { now: Date.now() + 15 * DAY })).map((image) => image.id), [half[1]!.id])

  // 不合格的只留算数用的，拍法卡不存；合格的还在
  const [slim, whole] = await imageStock.list('half')
  assert.deepEqual([slim!.card, slim!.shot, slim!.look, slim!.scene, slim!.verdict!.reason], [undefined, undefined, undefined, '', '杆在耳垂前'])
  assert.ok(whole!.card && whole!.shot && slim!.path)
  whole!.card!.person = slim!.verdict!.reason = '改了复制出来的'
  assert.ok(!JSON.stringify(await imageStock.list('half')).includes('改了复制出来的'))

  // ---- 并发：8 条同时取 5 组，各取各的，一组两张不拆散
  for (let i = 0; i < 5; i += 1) await add('race', [['hold', 'worn'], ['touch', 'rest'], ['pair', 'compare'], ['tray', 'turn'], ['puton', 'tray']][i]!)
  const race = await Promise.all(Array.from({ length: 8 }, (_, i) => take(`r${i}`, 'race', { dailyCount: 60 })))
  const won = race.flatMap((result) => ('images' in result ? [result.images] : []))
  assert.equal(won.length, 5)
  assert.ok(won.every((group) => group.length === 2 && group[0]!.groupId === group[1]!.groupId))
  assert.equal(new Set(won.flat().map((image) => image.id)).size, 10)
  refused(await take('r0', 'race'), /已经取过/)

  // ---- 退回、算用掉
  await imageStock.settle('r0', 'free')
  assert.equal((await of(won[0]![0]!.id)).status, 'ready')
  assert.equal((await of(won[0]![0]!.id)).jobId, undefined)
  assert.equal(await imageStock.filmed('r0'), false, '退回去了就不能再拿它拍')
  assert.equal(await imageStock.filmed('r1'), true)
  await imageStock.settle('r1', 'unsure')
  assert.equal((await of(won[1]![0]!.id)).status, 'used', '说不准的不退')

  // ---- 不重样：同款 7 天内摆法加场景不重复；过了 7 天可以；换场景可以
  const t0 = Date.now()
  await add('rep', ['hold'], { scene: 'White desk.', at: 1 })
  await add('rep', ['hold'], { scene: 'white desk', at: 2 })
  assert.equal(got(await take('p1', 'rep', { now: t0 })).length, 1)
  refused(await take('p2', 'rep', { now: t0 + 6 * DAY }), /7 天内/)
  assert.equal(got(await take('p2', 'rep', { now: t0 + 8 * DAY })).length, 1)
  // 衣服轮换：先用没穿过的，再用最久没穿的
  for (const [i, outfit] of ['red', 'red', 'blue'].entries()) await add('wear', ['hold'], { outfit, scene: `w${i}`, at: i + 1 })
  const outfits: string[] = []
  for (let i = 0; i < 3; i += 1) outfits.push(got(await take(`w${i}`, 'wear', { now: t0 + (20 + i) * DAY }))[0]!.outfit)
  assert.deepEqual(outfits, ['red', 'blue', 'red'])
  // 参考最近用过的先不取
  await add('ref', ['hold'], { ref: 'video:9' })
  refused(await take('v1', 'ref', { avoidRefs: ['video:9'], now: t0 + 40 * DAY }), /参考最近用过/)
  // 和最近 14 天的成片太像：别的款拍过的也算
  await add('like1', ['hold'], { seed: 7 })
  await add('like2', ['worn'], { seed: 7 })
  got(await take('l1', 'like1', { now: t0 + 60 * DAY }))
  refused(await take('l2', 'like2', { now: t0 + 70 * DAY }), /太像/)
  got(await take('l2', 'like2', { now: t0 + 75 * DAY }))

  // ---- 摆法：用得少的先用；没有别的摆法可选时照样拍，不少拍
  assert.deepEqual([1, 2, 6, 9, 16, 20].map(shared.stockPoseLimit), [2, 2, 2, 3, 5, 6])
  for (let i = 0; i < 10; i += 1) await add(`pose${i}`, ['hold'])
  const later = t0 + 100 * DAY
  const day = await Promise.all(Array.from({ length: 10 }, (_, i) => take(`d${i}`, `pose${i}`, { now: later, dailyCount: 10 })))
  assert.equal(day.filter((result) => 'images' in result).length, 10, '全是手拿也拍满 10 条')
  await add('mixed', ['hold'], { at: 1 })
  await add('mixed', ['tray'], { at: 2 })
  assert.equal(got(await take('m1', 'mixed', { now: later }))[0]!.pose, 'tray', '今天手拿用得多，后画的托盘先用')
  assert.equal(got(await take('m2', 'mixed', { now: later }))[0]!.pose, 'hold')

  // ---- 指纹比对：和发布查重的结果一模一样，平的、不标准的也一样
  const { sameFootage } = await import('../src/shared/publishGuard')
  let state = 12345
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647
  const hash = () => Array.from({ length: 16 }, () => Math.floor(random() * 16).toString(16)).join('')
  const flip = (look: string, count: number) => {
    const digits = [...look]
    for (let i = 0; i < count; i += 1) { const at = Math.floor(random() * 16); digits[at] = (parseInt(digits[at]!, 16) ^ (1 << Math.floor(random() * 4))).toString(16) }
    return digits.join('')
  }
  let alike = 0
  for (let i = 0; i < 20_000; i += 1) {
    const a = i % 5 ? hash() : flip(i % 2 ? '0000000000000000' : 'ffffffffffffffff', 4 + i % 9)
    const b = flip(a, i % 12)
    const want = sameFootage([a, a], [b, b])
    alike += Number(want)
    assert.equal(shared.looksAlike(a, b), want, `${a} ${b}`)
  }
  assert.ok(alike > 5000 && alike < 15_000)
  for (const [a, b] of [['ABCDEF0123456789', 'abcdef0123456789'], ['abc', 'abc'], ['zzzzzzzzzzzzzzzz', hash()]] as const) assert.equal(shared.looksAlike(a, b), sameFootage([a, a], [b, b]))

  // ---- 补画数量、停款
  const now = Date.now()
  const fake = (over: object) => ({ id: Math.random().toString(), groupId: Math.random().toString(), batchId: 'b', createdAt: now, productId: 'n', productName: 'n', kind: 'earring', pose: 'hold', distance: 'close', scene: Math.random().toString(), outfit: 'o', light: '', shot: shotOf('hold'), card: card(), status: 'ready', verdict: { ok: true, reason: '', at: now }, ...over }) as never
  const plan = (images: never[], over: object = {}) => shared.planStockRefill(images, [{ productId: 'n', perDay: 2 }], { now, ...over })[0]!
  assert.deepEqual([plan([]).missing, plan([]).draw], [4, 16], '没画过的按 4 张中 1 张算')
  const failed = (count: number, over: object = {}) => Array.from({ length: count }, () => fake({ status: 'discarded', verdict: { ok: false, reason: '多一颗钻', at: now }, createdAt: now + 1, ...over }))
  const some = plan([fake({}), fake({}), ...failed(4)])
  assert.deepEqual([some.have, some.missing, some.rate, some.draw], [2, 2, 0.3, 7])
  assert.equal(plan([fake({ scene: 's' }), fake({ scene: 's' })]).have, 1, '库里自己撞的只算一组')
  assert.equal(plan([fake({}), fake({}), fake({}), fake({})]).draw, 0)
  assert.equal(plan([], { perVideo: 2 }).draw, 20, '一轮不会画过停的线')
  // 长期停只看连着 20 张：放在前几天画的，免得先碰到「今天先停」
  const earlier = (count: number) => failed(count, { createdAt: now - 3 * DAY })
  assert.equal(plan(earlier(19)).draw, 1)
  const stopped = plan(failed(20))
  assert.equal(stopped.draw, 0)
  assert.match(stopped.stopped!, /连着画了 20 张.*款式画错 20 张/, '按类数，不把写给模型的英文给人看')
  assert.ok(plan(failed(20), { restarted: { n: now + 2 } }).draw > 0, '换过图重新打开')
  assert.equal(plan([...failed(20, { createdAt: now - DAY }), fake({})]).stopped, undefined, '后来有合格的，不算一直不合格')

  // 同一天连着 6 张款式或大小画错：今天先停，明天自己放开；露脸、有字这些不算进去也不打断；合格一张重新数
  const wrong = (reason: string, over: object = {}) => fake({ status: 'discarded', verdict: { ok: false, reason, at: now }, createdAt: now + 1, ...over })
  const [bigOne, shapeOne, messOne] = ['the earrings are drawn too big, make them clearly smaller: they measure about 18 mm next to the ear, they must be 13 mm', '和真货放大比不一样', 'Remove the watermark in the bottom-left corner.']
  const five = [wrong(bigOne), wrong(bigOne), wrong(bigOne), wrong(shapeOne), wrong(shapeOne)]
  assert.equal(plan([...five, wrong(messOne), wrong(messOne)]).stopped, undefined, '杂项不算进去')
  const paused = plan([...five, wrong(messOne), wrong(bigOne)])
  assert.deepEqual([paused.draw, /今天连着 6 张画错（画得太大 4 张、款式画错 2 张）.*明天/.test(paused.stopped!), /[a-z]/i.test(paused.stopped!)], [0, true, false], '杂项也不打断')
  assert.equal(plan([...five, wrong(bigOne)], { now: now + DAY }).stopped, undefined, '第二天自己放开')
  assert.equal(plan([...five, wrong(bigOne)], { restarted: { n: now + 2 } }).stopped, undefined, '重新开始也放开')
  assert.equal(plan([...five, fake({ createdAt: now + 2 }), wrong(bigOne, { createdAt: now + 3 })]).stopped, undefined, '中间合格过，重新数')
  // 同一天画满 10 张、合格不到一成：中间碰巧过了一张也停（A-264、A-286，12-27）
  const few = (n: number, goods = 1) => Array.from({ length: n }, (_, i) => (i % 5 === 2 && i < goods * 5 ? fake({ createdAt: now + 1 + i }) : wrong(messOne, { createdAt: now + 1 + i })))
  const low = plan(few(10))
  assert.deepEqual([low.draw, /今天画了 10 张，只有 1 张合格.*真实尺寸.*重新开始/.test(low.stopped!), /[a-z]/i.test(low.stopped!)], [0, true, false])
  assert.match(plan(few(10, 0)).stopped!, /没有一张合格/)
  assert.equal(plan(few(9)).stopped, undefined, '不到 10 张先不停')
  assert.equal(plan(few(10, 2)).stopped, undefined, '10 张过了 2 张：接着画')
  assert.equal(plan(few(10), { now: now + DAY }).stopped, undefined, '第二天自己放开')
  assert.equal(plan(few(10), { restarted: { n: now + 50 } }).stopped, undefined, '重新开始从头数')
  assert.equal(shared.stockStopReason([...five, wrong(bigOne)] as never, 'n'), undefined, '只停今天的不留旧记录')
  for (const [reason, kind] of [
    ['Keep the full face out of the photo.', 'mess'], ['Remove the visible necklace.', 'mess'], [shared.STOCK_BLUR_REASON, 'blur'], ['你看过，和真货不一样', 'design'],
    ['the background is no longer the kind of place of the reference video: wrong is the light; go back to the same kind of place', 'place'],
    ['an earring stands or floats with nothing holding it: its lowest part must be gripped behind the finger', 'loose'],
    ['round accent: wrong outline, it must be Round face with small claws', 'design'], ['remove what does not belong there: a chain.. marquise: wrong outline, it must be Elongated', 'design'],
    ['the pendant is drawn too big, make it smaller. Remove the visible text', 'big'],
  ] as const) assert.equal(shared.stockFault(reason), kind, reason)

  // 算出来有几条，真去取就是几条
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]!
  let total = 0
  for (let round = 0; round < 300; round += 1) {
    const lookPool = Array.from({ length: 6 }, hash)
    const images: any[] = []
    for (let g = 0; g < 14; g += 1) {
      const status = pick(['ready', 'ready', 'ready', 'used'])
      const base = { groupId: `g${g}`, productId: pick(['n', 'n', 'n', 'x']), status, referenceId: pick([undefined, 'r1', 'r2', 'r3', 'r4', 'r5', 'r6']), scene: pick(['a', 'b', 'c', 'd']), outfit: pick(['red', 'blue']), createdAt: now - g, ...(status === 'used' ? { jobId: `u${g}`, takenAt: now - pick([0, 3, 9, 20]) * DAY } : {}) }
      for (let k = 0; k < pick([1, 2]); k += 1) images.push(fake({ ...base, pose: pick(['hold', 'worn', 'tray', 'rest']), look: random() < 0.3 ? pick(lookPool) : hash() }))
    }
    const [avoidRefs, looks] = [[pick(['r1', 'zz'])], [pick(lookPool)]]
    const { have } = shared.planStockRefill(images, [{ productId: 'n', perDay: 2, avoidRefs }], { now, looks })[0]!
    let real = 0
    for (;;) {
      const result = shared.pickStock(images, { productId: 'n', now, dailyCount: 3, avoidRefs, looks })
      if ('reason' in result) break
      real += 1
      for (const image of result.images) Object.assign(image, { status: 'reserved', jobId: `t${real}`, takenAt: now })
    }
    assert.equal(have, real)
    total += real
  }
  assert.ok(total > 500)

  // 速度：50 款、12000 条记录、3000 个指纹
  const big = Array.from({ length: 12_000 }, (_, n) => fake({ productId: `q${n % 50}`, look: hash(), ...(n % 85 === 0 ? {} : n % 14 === 0 ? { status: 'used', jobId: `j${n}`, takenAt: now - DAY } : { status: 'discarded', verdict: { ok: false, reason: 'x', at: now } }) }))
  const many = Array.from({ length: 3000 }, hash)
  const times = Array.from({ length: 3 }, () => {
    const from = performance.now()
    shared.planStockRefill(big, Array.from({ length: 50 }, (_, n) => ({ productId: `q${n}`, perDay: 2 })), { now, looks: many })
    return performance.now() - from
  })
  console.log(`算 50 款补画：${times.map((ms) => ms.toFixed(0)).join('、')} 毫秒`)
  assert.ok(Math.min(...times) < 200)

  // ---- 带图开任务
  const calls = { read: 0, draw: 0, submit: [] as string[], captions: 0 }
  let hold = false
  let kitFails = false
  let drawOk = true
  let verdict: () => unknown = () => ({ same: true, confidence: 0.9, reason: '' })
  let onSubmit: () => void = () => undefined
  let onDraw: (input: any) => Promise<void> = async () => undefined
  let no = 0
  let composed: any
  const engine = {
    readyProduct: async (product: object) => ({ product, photoSmall: false }), productFiles: async () => ['p.jpg'],
    readCard: async () => { calls.read += 1; return { suitable: true, reason: '', summary: '', person: `person ${calls.read}`, room: `place ${calls.read}`, captions: ['a'], shots: [shotOf('worn', 1, { endSec: 2 }), shotOf('hold', 2, { startSec: 2, endSec: 5 }), shotOf('tray', 3, { startSec: 5, endSec: 9 })] } },
    checkCaptions: async ({ captions }: { captions: string[] }) => { calls.captions += 1; return { ok: true, captions, reason: '' } },
    rewriteCaptions: async () => [], forgetKit: async () => undefined,
    productKit: async () => { if (kitFails) throw new Error('假的：看不了'); return { images: ['p.jpg'], design: 'bow stud', mm: 12 } },
    makeImage: async (input: any) => { const { outPath } = input; await onDraw(input); if (!input.asked) calls.draw += 1; writeFileSync(outPath, await sharp(await picture(1000 + calls.draw)).png().toBuffer()); return { tooBig: false, images: 1 } },
    checkImage: async () => (drawOk ? { ok: true, reason: '', bottom: 0.6 } : { ok: false, reason: '少一片花瓣' }),
    videoModels: async () => ['m1'],
    submitVideo: async ({ shot, imagePath }: { shot: { id: string }; imagePath: string }) => { onSubmit(); assert.ok(existsSync(imagePath)); calls.submit.push(shot.id); return `t${++no}` },
    queryVideo: async () => (hold ? { status: 'running' } : { status: 'succeeded', url: 'u' }),
    download: async (_url: string, path: string) => writeFileSync(path, 'v'),
    checkVideo: async () => verdict(), compose: async (input: { outPath: string }) => { composed = input; writeFileSync(input.outPath, 'final') },
    checkFinal: async () => [], clipSeconds: async () => 7,
  } as never
  const products = ['s1', 's2', 's3', 's4', 's5', 's6', 'old', 'fill', 'never', 'owed', 'swap', 'cut', 'chain'].map((id) => ({ id, name: id, type: id === 'chain' ? 'necklace' : 'earring' })) as never
  let clock: (() => number) | undefined
  const setup = () => setViralShootTestDependencies({ engine, listProducts: async () => products, pollMs: 1, redoGuard: async () => undefined, now: clock })
  setup()
  const job = async (id: string) => structuredClone((await viralJobStore.read()).get(id))
  const until = async (id: string, statuses: string[]) => {
    for (let i = 0; i < 1000; i += 1) {
      const item = await job(id)
      if (item && statuses.includes(item.status)) return item
      await wait(5)
    }
    throw new Error(`等不到 ${statuses}: ${JSON.stringify(await job(id))}`)
  }
  const statusOf = async (productId: string) => (await imageStock.list(productId)).map((image) => image.status).join()
  const becomes = async (productId: string, status: string) => { for (let i = 0; i < 400; i += 1) { if (await statusOf(productId) === status) return; await wait(5) } throw new Error(`${productId} 是 ${await statusOf(productId)}，不是 ${status}`) }
  const stock = { dailyCount: 60 }

  // 跳过看拍法、画首图，直接拍；成片检查照旧；交视频之前已经记成已用
  await add('s1', ['turn', 'tray'])
  let atSubmit = ''
  onSubmit = () => { void statusOf('s1').then((status) => { atSubmit ||= status }) }
  const made = await service.create({ productId: 's1', autoStart: true, stock })
  assert.deepEqual(made.stock!.imageIds.length, 2)
  const done = await until(made.id, ['done', 'review', 'failed'])
  onSubmit = () => undefined
  assert.equal(done.status, 'done', done.error)
  assert.deepEqual([calls.read, calls.draw, calls.submit.sort().join(), calls.captions, done.usage.images], [0, 0, 's1,s2', 1, 0])
  assert.equal(atSubmit, 'used,used')
  assert.ok(existsSync(done.referencePath) && done.sourceRef!.startsWith('ref:'))
  assert.ok(done.card!.shots.reduce((sum, shot) => sum + shot.endSec - shot.startSec, 0) >= 6)
  await becomes('s1', 'used,used')
  await assert.rejects(service.create({ productId: 's1', stock }), /没有合格的图/)
  assert.ok((await service.list()).some((item) => item.id === made.id))

  // 没拍视频就失败：退回；再做一次先占回来。退回后被别的任务用了，就不能再用
  await add('s2', ['turn'])
  kitFails = true
  const broke = await service.create({ productId: 's2', autoStart: true, stock })
  await until(broke.id, ['failed'])
  await becomes('s2', 'ready')
  kitFails = false
  await service.retry(broke.id)
  assert.equal((await until(broke.id, ['done', 'failed'])).status, 'done')
  await becomes('s2', 'used')
  await add('s3', ['touch'])
  kitFails = true
  const lost = await service.create({ productId: 's3', autoStart: true, stock })
  await until(lost.id, ['failed'])
  await becomes('s3', 'ready')
  kitFails = false
  const other = await service.create({ productId: 's3', stock })
  assert.equal(other.status, 'ready', '不是自动的等人点开始')
  await wait(60)
  await assert.rejects(service.retry(lost.id), /不能再用/)
  // 没开始就停、就删：退回
  await service.stop(other.id)
  assert.equal(await statusOf('s3'), 'ready')
  const again = await service.create({ productId: 's3', stock })
  await service.remove(again.id)
  assert.equal(await statusOf('s3'), 'ready')

  // 拍过、但拍坏了：算用掉；不当场重画；拍变两次就不再花钱
  await add('s4', ['worn'])
  verdict = () => ({ same: false, design: true, confidence: 0.9, reason: '变成了花' })
  calls.submit.length = 0
  const spoiled = await service.create({ productId: 's4', autoStart: true, stock })
  await until(spoiled.id, ['failed'])
  await becomes('s4', 'used')
  assert.equal(calls.draw, 0, '图库的片子从头到尾不画图')
  assert.equal(calls.submit.length, 2)
  verdict = () => ({ same: true, confidence: 0.9, reason: '' })

  // ---- 重启：正在拍的接着等，不重复交；占着的不丢；取了图、任务还没存下就断电的退回
  await add('s5', ['pair'])
  await add('s6', ['rest'])
  hold = true
  calls.submit.length = 0
  const running = await service.create({ productId: 's5', autoStart: true, stock })
  while (!calls.submit.length) await wait(5)
  await wait(30)
  got(await imageStock.take({ jobId: 'ghost', productId: 's6', dailyCount: 60 }))
  resetViralShootForTest()
  await wait(50)
  assert.equal(await statusOf('s6'), 'reserved', '占用是存在盘上的')
  hold = false
  await service.list()
  assert.equal(await statusOf('s6'), 'ready')
  assert.equal(await statusOf('s5'), 'used')
  assert.equal((await until(running.id, ['done', 'failed'])).status, 'done')
  assert.equal(calls.submit.length, 1)
  assert.equal(await statusOf('s5'), 'used')

  // ---- 照原片节奏拼：戴着、托盘来回切 4 段，只拍 2 条视频；图和画面不会对错；字幕说「摊开手」、片里没有手，换成通用句，不多核对一次
  const [wear, box] = [[shotOf('worn', 2, { startSec: 1, endSec: 3 }), shotOf('worn', 2, { startSec: 4, endSec: 6 })], [shotOf('tray', 1, { startSec: 0, endSec: 1 }), shotOf('tray', 1, { startSec: 3, endSec: 4 })]] as any[][]
  const cut = await imageStock.add({
    batchId: 'cut', productId: 'cut', productName: 'cut', kind: 'earring', card: { ...(card() as object), captions: ['Xòe tay, thấy sao lấp lánh', 'Một chút lấp lánh bên tai'] } as never, referencePath: reference,
    images: [{ shot: wear![0], shots: wear, path: await picture(8101), box: [1, 1, 1, 1] }, { shot: box![0], shots: box, opening: true, path: await picture(8102), box: [2, 2, 2, 2] }],
  })
  await imageStock.judge(cut[0]!.groupId, { images: Object.fromEntries(cut.map((image) => [image.id, { ok: true }])), samePlace: true })
  calls.submit.length = calls.captions = 0
  const sliced = await until((await service.create({ productId: 'cut', autoStart: true, stock })).id, ['done', 'review', 'failed'])
  assert.equal(sliced.status, 'done', sliced.error)
  assert.deepEqual(sliced.card!.shots.map((one) => [one.action, one.setup, Math.round((one.endSec - one.startSec) * 10) / 10]), [['tray', 2, 1], ['worn', 1, 2], ['tray', 2, 1], ['worn', 1, 2]])
  assert.deepEqual([calls.submit.length, calls.captions, sliced.usage.images], [2, 1, 0])
  assert.deepEqual([sliced.boxes!['1'], sliced.boxes!['2']], [[1, 1, 1, 1], [2, 2, 2, 2]])
  const cutPaths = composed.clips.map((clip: any) => clip.path)
  assert.deepEqual([cutPaths.length, new Set(cutPaths).size, cutPaths[0] === cutPaths[2], cutPaths[1] === cutPaths[3]], [4, 2, true, true])
  assert.ok(composed.clips[2].from >= composed.clips[0].to - 0.01, '同一条视频里接着往后剪')
  assert.ok(!composed.captions.some((line: string) => /Xòe/.test(line)) && composed.captions.length === 2, JSON.stringify(composed.captions))
  assert.deepEqual([sliced.card!.captions, sliced.captionCheck!.result, sliced.captionCheck!.reason], [composed.captions, 'rewritten', '字幕说的动作片里没有'])

  // ---- 旧流程不变：没带图的照旧看拍法、画图、出现在列表里，图库一张不动
  const before = JSON.stringify(await imageStock.list())
  calls.read = calls.draw = 0
  const old = await service.create({ referencePath: reference, productId: 'old', autoStart: true })
  assert.equal((await until(old.id, ['done', 'failed'])).status, 'done')
  assert.deepEqual([calls.read, calls.draw], [1, 3])
  assert.equal(JSON.stringify(await imageStock.list()), before)
  await assert.rejects(service.create({ productId: 'old' }), /找不到这条爆款视频/)

  // ---- 补画：要人调才画；画好进库等挑，不拍视频、不进列表；连着画错就停
  calls.submit.length = calls.draw = 0
  const refs = Array.from({ length: 9 }, (_, i) => ({ path: reference, sourceRef: `new:${i}` }))
  const [filled] = await service.refillStock([{ productId: 'fill', perDay: 1, references: refs }])
  assert.deepEqual([filled!.missing, filled!.jobIds.length], [2, 1])
  assert.match((await service.refillStock([{ productId: 'fill', perDay: 1, references: refs }]))[0]!.skipped!, /还没画完/)
  await until(filled!.jobIds[0]!, ['done'])
  const fresh = await imageStock.list('fill')
  assert.deepEqual(fresh.map((image) => [image.status, image.pose, image.referenceId]), [['pending', 'worn', 'new:0'], ['pending', 'hold', 'new:0'], ['pending', 'tray', 'new:0']], '三个画面都留')
  assert.deepEqual(fresh.map((image) => [Boolean(image.opening), image.shots!.length]), [[true, 1], [false, 1], [false, 1]])
  assert.equal(fresh[0]!.groupId, fresh[1]!.groupId)
  assert.deepEqual([calls.draw, calls.submit.length], [3, 0])
  assert.ok(!(await service.list()).some((item) => item.id === filled!.jobIds[0]))
  assert.ok((await service.stockDraws()).some((item) => item.id === filled!.jobIds[0]))
  drawOk = false
  let rounds = 0
  for (; rounds < 12; rounds += 1) {
    const [result] = await service.refillStock([{ productId: 'never', perDay: 2, references: refs }])
    if (result!.stopped) { assert.match(result!.skipped!, /今天连着 \d+ 张画错（款式画错 \d+ 张）/); assert.equal(result!.jobIds.length, 0); break }
    for (const id of result!.jobIds) await until(id, ['done'])
  }
  const tries = (await imageStock.list('never')).length
  // 同一天全是款式画错，6 张就停，不用再等到 20 张；已经开了的那几组画完才算
  assert.ok(tries >= 6 && tries < 15, `画了 ${tries} 张才停`)
  assert.ok((await imageStock.list('never')).every((image) => image.status === 'discarded' && !image.path))
  await imageStock.restart('never', Date.now() + 1)
  assert.equal((await imageStock.plan([{ productId: 'never', perDay: 2 }]))[0]!.stopped, undefined)

  // ---- 平台收了图、一直没给结果：已经判了不合格的先记上；下一轮先接着取那张，不另花钱画
  calls.draw = 0
  let down = true
  const bought: string[] = []
  onDraw = async (input) => {
    if (!down) return
    if (!input.asked && !bought.length) { bought.push('first'); return }
    if (!input.asked) { bought.push(`task${bought.length}`); await input.onTask({ taskId: bought.at(-1), model: 'm' }) }
    throw Object.assign(new Error('出图超时'), { maybePaid: true, taskId: input.asked?.taskId ?? bought.at(-1) })
  }
  const owedItem = [{ productId: 'owed', perDay: 1, references: refs }]
  const [lent] = await service.refillStock(owedItem)
  const stuck = await until(lent!.jobIds[0]!, ['failed', 'done'])
  assert.equal(stuck.status, 'failed')
  assert.ok(Object.values(stuck.images).some((image) => image.asked))
  assert.deepEqual((await imageStock.list('owed')).map((image) => [image.status, image.verdict?.reason]), [['discarded', '少一片花瓣']], '报错之前判过的要记上，还在平台上的不算')
  // 再来一轮还是没有：接着的是同一条任务，没过的不重复记
  await wait(60)
  assert.deepEqual((await service.refillStock(owedItem))[0]!.jobIds, lent!.jobIds)
  await until(lent!.jobIds[0]!, ['analyzing', 'running']).catch(() => undefined)
  await service.stop(lent!.jobIds[0]!)
  await wait(60)
  assert.equal((await imageStock.list('owed')).length, 1)
  await viralJobStore.read().then((jobs) => { jobs.get(lent!.jobIds[0]!)!.status = 'failed' })
  down = false
  drawOk = true
  const paid = bought.length
  calls.draw = 0
  assert.deepEqual((await service.refillStock(owedItem))[0]!.jobIds, lent!.jobIds)
  assert.equal((await until(lent!.jobIds[0]!, ['failed', 'done'])).status, 'done')
  assert.deepEqual([bought.length, calls.draw], [paid, 2], '第一张取回来的，没另买；只多画了另外两个画面')
  assert.deepEqual((await imageStock.list('owed')).map((image) => image.status), ['discarded', 'pending', 'pending', 'pending'])
  onDraw = async () => undefined

  // ---- 圈形耳环手拿会换成戴着、放盒子：换完又和拍过的一样，就不花钱画
  const usual = { readCard: engine.readCard, productKit: engine.productKit }
  Object.assign(engine, {
    readCard: async () => ({ suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [shotOf('pair', 1), shotOf('rest', 2)] }),
    varyCard: async () => ({ person: 'p', room: 'r', labels: { scene: 'home_desk', outfit: 'shirt', light: 'soft' } }),
    productKit: async () => ({ images: ['p.jpg'], design: 'gold hoop earring', mm: 12 }),
  })
  const drawSwap = async (shots: unknown[], poses: string[], productId = 'swap') => {
    calls.draw = 0
    Object.assign(engine, { readCard: async () => ({ suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: structuredClone(shots) }) })
    const swap = await service.create({ referencePath: reference, productId, imagesOnly: true, vary: { combos: poses.map((pose) => ({ pose: pose as never, scene: 'home_desk' })), outfits: [] } })
    const ended = await until(swap.id, ['done', 'failed'])
    return { status: ended.status, error: ended.error ?? '', draws: calls.draw, images: (await imageStock.list(productId)).filter((image) => image.batchId === swap.id) }
  }
  // 开头要换动作、一大半要换动作：画之前就停，店长认得出是参考不合适
  const opener = await drawSwap([shotOf('pair', 1), shotOf('worn', 2)], [])
  assert.deepEqual([opener.status, opener.draws, opener.images.length], ['failed', 0, 0])
  assert.match(opener.error, /^这条参考不合适：开头/)
  const most = await drawSwap([shotOf('worn', 1), shotOf('pair', 2), shotOf('rest', 3)], [])
  assert.deepEqual([most.status, most.draws], ['failed', 0])
  assert.match(most.error, /^这条参考不合适：一大半/)
  // 只换一个不要紧；换完和拍过的一样，那张不画
  const partly = await drawSwap([shotOf('hold', 1), shotOf('pair', 2)], ['worn'])
  assert.deepEqual([partly.status, partly.images.map((image) => image.pose), partly.images[0]!.opening], ['done', ['hold'], true], partly.error)
  // 开头那个摆法和场景拍过了：整条换参考，不拿别的镜头当开头
  const again2 = await drawSwap([shotOf('hold', 1), shotOf('worn', 2)], ['hold'])
  assert.deepEqual([again2.status, again2.draws], ['failed', 0])
  assert.match(again2.error, /^这条参考的摆法和场景最近都拍过/)
  // 第二张换了动作、换完和拍过的一样：只少画那张，开头照画
  const mid = await drawSwap([shotOf('worn', 1), shotOf('pair', 2)], ['tray'])
  assert.deepEqual([mid.status, mid.images.map((image) => image.pose)], ['done', ['worn']], mid.error)
  // 小件多的项链，手碰着的开头改成只戴着：还是戴着这一类，照画，不算换掉开头
  Object.assign(engine, { productKit: async () => ({ images: ['p.jpg'], design: 'x', mm: 12, facts: Array.from({ length: 12 }, (_, i) => ({ part: `p${i}`, look: 'x' })) }) })
  const calm = await drawSwap([shotOf('touch', 1), shotOf('hold', 2)], [], 'chain')
  assert.deepEqual([calm.status, calm.images.map((image) => [image.pose, Boolean(image.opening)])], ['done', [['worn', true], ['hold', false]]], calm.error)
  Object.assign(engine, { ...usual, varyCard: undefined })

  // ---- 画面指纹没算完：看补画数量不用等，真取图要等算全；几处一起要只算一遍
  await add('slow', ['hold'], { seed: 4242 })
  const lookJobs = (await viralJobStore.read())
  for (let i = 0; i < 40; i += 1) lookJobs.set(`old${i}`, { ...lookJobs.get(old.id)!, id: `old${i}`, createdAt: Date.now(), images: { 1: { tries: 1, path: await picture(i === 39 ? 4242 : 5000 + i) } } })
  let release = () => undefined as void
  const gate = new Promise<void>((resolve) => { release = resolve })
  let reads = 0
  const realLook = (await imageStock.list('slow'))[0]!.look
  setStockLookForTest(async (path) => { reads += 1; await gate; return path.includes('pic_4242_') ? realLook : undefined })
  const quick = await Promise.race([Promise.all([1, 2].map(() => imageStock.plan([{ productId: 'slow', perDay: 1 }]))), wait(3000).then(() => null)])
  assert.equal(quick?.[0]![0]!.have, 1, '没算完先用已有的，不等')
  const slowTake = take('slow1', 'slow')
  assert.equal(await Promise.race([slowTake, wait(100).then(() => 'wait')]), 'wait')
  release()
  refused(await slowTake, /太像/)
  assert.equal(reads, 40, '同一张只算一次')
  assert.equal((await imageStock.plan([{ productId: 'slow', perDay: 1 }]))[0]!.have, 0)
  setStockLookForTest(null)
  for (let i = 0; i < 40; i += 1) lookJobs.delete(`old${i}`)

  // ---- 每天收拾：用过的图 14 天后删文件，合格的不碰
  const s1 = await imageStock.list('s1')
  assert.ok(existsSync(s1[0]!.path!))
  clock = () => Date.now() + 15 * DAY
  setup()
  assert.ok(!(await service.stockDraws()).some((item) => item.id === filled!.jobIds[0]), '结束超过 14 天的画图任务不再带出来')
  await runViralShootUpkeepForTest()
  assert.ok(!existsSync(s1[0]!.path!) && !existsSync(s1[0]!.referencePath!))
  const [kept] = await imageStock.list('s3')
  assert.ok(existsSync(kept!.path!) && existsSync(kept!.referencePath!))
  console.log('viral-image-stock smoke OK')
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) }).finally(() => rmSync(root, { recursive: true, force: true }))
