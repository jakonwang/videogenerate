import assert from 'node:assert/strict'
import { avoidReferences, learningView, productDemands, recipeResults, refOfPost, rejectReasons, rejectionsFrom, sceneOf, sureVideoId } from '../src/main/modules/ai-manager/ownLearning'
import { learnFrom, mergeRecipes, recipeOfJob, shopsByKind } from '../src/main/modules/ai-manager/recipeBook'
import { lessonsForProduct } from '../src/main/modules/ai-manager/productionSources'

const now = Date.now()
const DAY = 86_400_000
const vid = (n: number, at = now - DAY) => String((BigInt(Math.floor(at / 1000)) << 32n) + BigInt(n))
const same = (a: unknown, b: unknown, why?: string) => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), why)

/* 打回原因：用户 12-23 真写过的话 */
const cases: Array<[string, string[]]> = [
  ['盒子上已经放着一只，手里又拿着一对，一共出现三只耳环', ['pieces']],
  ['真货的椭圆框和中间横杠上镶满小钻，片子里成了光面银圈，一颗钻都没有', ['material']],
  ['中途转脸时变成另一个人，全片必须是同一张脸；耳朵已戴一只时手里只能再拿一只，不能同时出现三只', ['face', 'pieces']],
  ['开头第 1 秒人没动，背景却从黑墙变成金色墙；项链忽有忽无', ['background', 'pieces']],
  ['另一只手突然从脸前扫过挡住耳环，还少了一个镜头', ['hands']],
  ['款式对；第 16、18 秒链子有几帧碎掉，重新出一条', ['design']],
  ['耳环太大', ['size']],
  ['重新出一条', ['other']],
]
for (const [note, want] of cases) assert.deepEqual(rejectReasons(note), want, note)
assert.deepEqual(rejectReasons(undefined, 'weird_motion'), ['hands'])
assert.deepEqual(rejectReasons(), [], '没写原因就丢掉的不猜')

/* 来源和编号 */
const id = '4e98769e-cc07-47c3-b98d-db202653980b'
assert.equal(refOfPost({ id: 'p', sourceVideoPath: `E:\\x\\plugin-live-photo\\${id}\\a.mp4` }), `livephoto:${id}`)
assert.equal(refOfPost({ id: 'p', sourceTaskId: 't', sourceShotId: 's' }), 'creative:t:s')
assert.equal(refOfPost({ id: 'p', sourceVideoPath: 'E:\\下载\\a.mp4' }), 'publish:p')
const due = (sec: number) => new Date(now - DAY + sec * 1000).toISOString()
assert.equal(sureVideoId({ tiktokVideoId: vid(1), scheduleAt: due(5) }), true)
assert.equal(sureVideoId({ tiktokVideoId: vid(1), scheduleAt: due(120) }), false, '差两分钟的多半是同款另一条')
assert.equal(sureVideoId({ tiktokVideoId: vid(1), scheduleAt: due(120), postCheck: { status: 'posted' } }), true)
assert.equal(sceneOf('A quiet dressing corner in a different apartment'), 'dressing')
assert.equal(sceneOf(''), undefined)

/* 成绩：数不够不说，品类分开 */
const shops = { earring: { cost: 1000, revenue: 4000, orders: 100 }, ring: { cost: 1000, revenue: 4000, orders: 100 } }
let n = 100
const clip = (more: object) => ({ ref: `viral:${++n}`, kind: 'earring' as const, sure: true, videoId: vid(n), postedAt: now - DAY, ...more })
const recipes = [
  ...[3, 2, 1].map((orders) => clip({ opening: 'hold', reference: 'R', spend: 20, revenue: orders * 45, orders })),
  ...[1, 2, 3].map(() => clip({ opening: 'tray', spend: 40, revenue: 0, orders: 0 })),
  ...[1, 2].map(() => clip({ opening: 'turn', spend: 90, revenue: 0, orders: 0 })),
  ...[1, 2, 3].map(() => clip({ kind: 'ring', opening: 'hold', spend: 40, revenue: 0, orders: 0 })),
  clip({ opening: 'hold', sure: false, spend: 999, revenue: 0, orders: 0 }),
]
const results = recipeResults({ recipes, shops, now })
const say = (dim: string, key: string, kind = 'earring') => results.find((item) => item.dim === dim && item.key === key && item.kind === kind)
assert.equal(say('opening', 'hold')!.verdict, 'good')
assert.equal(say('opening', 'hold')!.posted, 3, '编号没核实的不算')
assert.equal(say('opening', 'tray')!.verdict, 'bad')
assert.equal(say('opening', 'turn')!.verdict, 'early', '不到 3 条，花再多也不下结论')
assert.equal(say('opening', 'hold', 'ring')!.verdict, 'bad', '戒指自己算，不沾耳环的光')
assert.ok(recipeResults({ recipes, shops: {}, now }).every((item) => item.verdict === 'early'), '店里这个品类没有平均可比，不下结论')
assert.equal(recipeResults({ recipes: [clip({ opening: 'hold', spend: 5, revenue: 200, orders: 6 }), clip({ opening: 'hold', spend: 5 }), clip({ opening: 'hold', spend: 5 })], shops, now }).find((item) => item.dim === 'opening')!.verdict, 'early', '只靠一条撑着的不算')
assert.deepEqual(Object.keys(shopsByKind([{ productId: 'a', cost: 1, revenue: 1, orders: 19 }, { productId: 'b', cost: 1, revenue: 1, orders: 20 }], (x) => (x === 'a' ? 'ring' : 'earring'))), ['earring'])

/* 打回：参考少用、不用；同款要求 */
const made = (ref: string, reference: string) => ({ ref, reference })
const back = (ref: string, productId: string, days: number, more: object = {}) => ({ ref, line: 'clone', productId, decision: 'redo', note: '一共三只耳环', firstSeenAt: 0, decidedAt: now - days * DAY, ...more }) as any
const refs = [made('v1', 'A'), made('v2', 'A'), made('v3', 'A'), made('v4', 'B'), made('v5', 'B'), made('v6', 'C'), made('v7', 'C'), made('v8', 'D'), made('v9', 'D'), made('v10', 'D')]
const records = [back('v1', 'p1', 1), back('v2', 'p2', 2), back('v3', 'p1', 3), back('v4', 'p1', 1), back('v5', 'p1', 2), back('v6', 'p1', 1), back('v7', 'p1', 2, { decision: 'approved' }), back('v8', 'p9', 1), back('v9', 'p9', 2), back('v10', 'p9', 3)]
assert.deepEqual([...avoidReferences(records, refs, now)], [['A', 'stop'], ['B', 'less'], ['D', 'less']], '通过过就重新数；只在一款上出毛病的不怪参考')
assert.equal(avoidReferences(records.map((item) => ({ ...item, decidedAt: now - 70 * DAY })), refs, now).size, 0, '太久的不算')
const rejected = rejectionsFrom(records, now)
assert.match(productDemands(rejected, 'p1')[0]!, /打回 5 次：件数/)
assert.deepEqual(productDemands(rejected, 'p2'), [], '一次不算反复')
assert.equal(rejectionsFrom([back('x', 'p', 0, { decision: 'pending', note: undefined, claude: { ok: false, why: '圈断了', at: now } })], now).length, 1)
assert.equal(rejectionsFrom([back('x', 'p', 0, { decision: 'pending', claude: { ok: false, look: true, why: '圈断了', at: now } }), back('y', 'p', 0, { note: undefined })], now).length, 0, '拿不准的、没写原因的不算')
const lessons = lessonsForProduct([back('viral:a', 'p1', 1), back('viral:b', 'p1', 2), back('viral:c', 'p2', 1, { note: '商品是五颗光面银珠' }), back('viral:d', 'p2', 1, { note: '背景突然变黑' })], () => 'earring', 'earring', 'p1', now)
assert.match(lessons[0]!, /这款已经因为这个毛病被打回 2 次/)
assert.ok(lessons.includes('背景突然变黑') && !lessons.some((line) => line.includes('五颗')), '别的款长什么样不拿来要求这一款')
assert.ok(lessons.length <= 5 && lessons.every((line) => line.length <= 120))

/* 配方：成片 + 发布 + 成绩对上；任务删了、成绩读不到了还在 */
const job = { id, createdAt: now - 2 * DAY, status: 'done', kind: 'earring', productId: 'p1', productName: 'A-1', sourceRef: 'creative-ad:7654119323400670484', card: { room: 'bedroom desk', shots: [{ action: 'tray', startSec: 0, endSec: 4, faceVisible: false }, { action: 'worn', startSec: 4, endSec: 9.5, faceVisible: true }] } } as any
same(recipeOfJob(job), { ref: `viral:${id}`, kind: 'earring', productId: 'p1', code: 'A-1', reference: '7654119323400670484', opening: 'tray', actions: ['tray', 'worn'], scene: 'desk', face: true, durationSec: 9.5 })
const post = (key: string, video: number, more: object = {}) => ({ id: key, state: 'published', createdAt: now, updatedAt: now, sourceRef: `viral:${id}`, sourceVideoPath: '', tiktokVideoId: vid(video), scheduleAt: due(1), productId: 't1', productTitle: 'Bông tai', connectionUid: 'u', connectionName: 'shop', music: { id: 9, title: 'song' }, ...more }) as any
const input = { now, jobs: [job], posts: [post('a', 1), post('b', 2, { connectionName: undefined }), post('c', 3, { sourceRef: undefined }), post('d', 4, { state: 'draft' })], hub: [{ itemId: vid(1), productIds: ['t1'], views: 500, orders: 4 }], creatives: [{ creativeId: vid(1), spend: 10, revenue: 50, orders: 2 }], products: [{ id: 'p1', code: 'A-1', kind: 'earring' as const, tiktokIds: ['t1'] }] }
const book = mergeRecipes({}, input)
assert.deepEqual(Object.keys(book).sort(), [`viral:${id}`, 'publish:b', 'publish:c'].sort())
same([book[`viral:${id}`]!.views, book[`viral:${id}`]!.orders, book[`viral:${id}`]!.music, book[`viral:${id}`]!.account], [500, 4, { id: '9', title: 'song' }, { id: 'u', name: 'shop' }])
assert.equal(book['publish:b']!.opening, 'tray', '同一条片子发第二次，配方照抄')
assert.equal(book['publish:b']!.account!.name, 'shop', '没记名字的从同一个号的别的记录拿')
assert.equal(book['publish:c']!.kind, 'earring'); assert.equal(book['publish:c']!.opening, undefined, '自己上传的没有拍法，不猜')
same(mergeRecipes(book, input), book, '再读一遍不变')
// 后来冒出一条更早建的同源发布：各占各的行，同一个视频编号不出现两次
const orders = (rows: any) => learnFrom({ recipes: Object.values(rows), records: [], shops, products: input.products, now }).view.kinds[0]!.orders
const early = mergeRecipes(book, { ...input, posts: [...input.posts, post('z', 7, { createdAt: now - DAY })] })
assert.equal(new Set(Object.values(early).map((item) => item.videoId)).size, Object.keys(early).length)
assert.equal(early[`viral:${id}`]!.videoId, vid(1), '原来那行不被抢走'); assert.equal(orders(early), 4)
// 平台核实后换了编号：还是原来那行，旧编号不留下
const moved = mergeRecipes(book, { ...input, posts: [post('a', 8), ...input.posts.slice(1)] })
assert.equal(moved[`viral:${id}`]!.videoId, vid(8)); assert.ok(!Object.values(moved).some((item) => item.videoId === vid(1))); assert.equal(moved[`viral:${id}`]!.orders, 0, '旧编号的单数不带过来')
// 账里已经有两行同一个编号的：只算一次，留有拍法的那行
const twice = { ...book, 'publish:x': { ...book[`viral:${id}`]!, ref: 'publish:x', postId: undefined, opening: undefined, reference: undefined } }
assert.equal(orders(twice), 4, '单数不算双份')
assert.equal(recipeResults({ recipes: Object.values(twice), shops, now }).find((item) => item.dim === 'account')!.orders, 4)
const later = mergeRecipes(book, { ...input, jobs: [], hub: [], creatives: [] })
same([later[`viral:${id}`]!.views, later[`viral:${id}`]!.spend, later[`viral:${id}`]!.scene], [500, 10, 'desk'])
const out = learnFrom({ recipes: Object.values(book), records: [back('v', 'p1', 1), back('w', 'p1', 1)], shops, products: input.products, now })
assert.equal(out.view.kinds[0]!.posted, 3); assert.equal(out.view.repeated[0]!.name, 'A-1'); assert.equal(out.view.rejects[0]!.reason, 'pieces')
assert.deepEqual(learningView({ recipes: [], results: [], rejections: [], unsure: 0, nameOf: () => '', now }).kinds, [])
console.log('ai-manager-own-learning smoke passed')
