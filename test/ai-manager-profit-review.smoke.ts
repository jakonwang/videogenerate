import assert from 'node:assert/strict'
import { shiftDay } from '../src/main/modules/ai-manager/insights'
import { buildProfitReview, videoIdsOf, type ProfitReviewInput } from '../src/main/modules/ai-manager/profitReview'

const now = new Date(2026, 11, 23, 10).getTime()
const through = '2026-12-22'
const at = (day: string) => new Date(`${day}T10:00:00`).getTime()
const days = Array.from({ length: 60 }, (_, index) => shiftDay(through, index - 59))
let seq = 0
const act = (tool: string, day: string, extra: object = {}) => ({ id: `a${++seq}`, tool, at: at(day), title: tool, reason: '', by: 'auto', status: 'done', ...extra }) as any
const campaign = (id: string) => ({ target: { kind: 'campaign', id } })
const D = '2026-12-01'
const margins = new Map([['shop', { marginRate: 0.5 }], ...Array.from({ length: 9 }, (_, i) => [`p${i}`, { marginRate: 0.5 }] as const)])

/** 全店 D 以后翻倍；计划 c0..c8 各带一个商品，倍数自己定 */
function world(factors: number[], shopFactor = 2, extra: Partial<ProfitReviewInput> = {}): ProfitReviewInput {
  const products: ProfitReviewInput['products'] = []
  const campaigns: ProfitReviewInput['campaigns'] = []
  for (const statDay of days) {
    const later = statDay > D
    products.push({ productId: 'shop', statDay, revenue: 100_000 * (later ? shopFactor : 1), cost: 20_000 * (later ? shopFactor : 1) })
    factors.forEach((factor, i) => {
      const row = { productId: `p${i}`, statDay, revenue: 100 * (later ? factor : 1), cost: 20 * (later ? factor : 1) }
      products.push(row)
      campaigns.push({ ...row, campaignId: `c${i}` })
    })
  }
  return { now, actions: [], dataThrough: through, currency: 'VND', products, campaigns, creatives: [], videoIds: new Map(), margins, ...extra }
}
const ads = (count: number, extra: object = {}) => Array.from({ length: count }, (_, i) => act('ads_scale_up', D, { ...campaign(`c${i}`), ...extra }))

// 全店都翻倍，这几个计划也只是翻倍：不是店长的功劳
let row = buildProfitReview(world([2, 2, 2, 2, 2], 2, { actions: ads(5) })).rows[0]!
assert.deepEqual([row.count, row.measured, row.better, row.worse, row.verdict], [5, 5, 0, 0, 'keep'])
assert.ok(Math.abs(row.profitDelta!) <= 5)
// 全店没变，计划翻倍：每天多赚 30，7 天 210，5 个计划
row = buildProfitReview(world([2, 2, 2, 2, 2], 1, { actions: ads(5) })).rows[0]!
assert.deepEqual([row.better, row.verdict], [5, 'more'])
assert.ok(Math.abs(row.profitDelta! - 1050) <= 10, String(row.profitDelta))
// 全店翻倍，计划没涨：其实变差了
row = buildProfitReview(world([1, 1, 1, 1, 1], 2, { actions: ads(5) })).rows[0]!
assert.deepEqual([row.worse, row.verdict], [5, 'less'])
assert.ok(row.profitDelta! < 0)
// 不到 5 次一律看不出来
row = buildProfitReview(world([2, 2, 2, 2], 1, { actions: ads(4) })).rows[0]!
assert.deepEqual([row.measured, row.better, row.verdict], [4, 4, 'unknown'])
assert.match(row.why, /满 5 次/)
// 自动的和批准的分开，不合起来凑数
const split = buildProfitReview(world([2, 2, 2, 2, 2, 2], 1, { actions: [...ads(6).slice(0, 3), ...ads(6, { by: 'approved' }).slice(3)] })).rows
assert.deepEqual(split.map((item) => [item.by, item.measured, item.verdict]), [['approved', 3, 'unknown'], ['auto', 3, 'unknown']])

const one = (actions: any[], extra: Partial<ProfitReviewInput> = {}) => buildProfitReview(world([2, 2], 1, { actions, ...extra })).rows
// 没到 7 天（12-16 要等到 12-23 的数）
assert.deepEqual(one([act('ads_scale_up', '2026-12-16', campaign('c0'))])[0]!.skipped, { waiting: 1 })
assert.equal(one([act('ads_scale_up', '2026-12-15', campaign('c0'))])[0]!.measured, 1)
// 没填成本、某天没同步、没目标
assert.deepEqual(one([act('ads_scale_up', D, campaign('c0'))], { margins: new Map([['shop', { marginRate: 0.5 }]]) })[0]!.skipped, { cost: 1 })
const holed = world([2, 2], 1)
assert.deepEqual(one([act('ads_scale_up', D, campaign('c0'))], { products: holed.products.filter((item) => item.statDay !== '2026-12-04') })[0]!.skipped, { data: 1 })
assert.deepEqual(one([act('creator_reply', D)])[0]!.skipped, { target: 1 })
assert.equal(one([act('creator_reply', D)])[0]!.profitDelta, null)
// 重复做合成一次；前后还动过别的，分不清
assert.deepEqual(one([act('ads_scale_up', D, campaign('c0')), act('ads_scale_up', '2026-12-04', campaign('c0'))])[0]!.skipped, { repeat: 1 })
for (const item of one([act('ads_scale_up', D, campaign('c0')), act('ads_stop_loss', '2026-12-05', campaign('c0'))])) assert.deepEqual(item.skipped, { mixed: 1 })
// 失败的、撤销的、拦下的不进来
assert.deepEqual(one([act('ads_scale_up', D, { ...campaign('c0'), status: 'failed' }), act('ads_scale_up', D, { ...campaign('c0'), status: 'undone' }), act('ads_scale_up', D, { by: 'blocked', status: 'blocked' })]), [])

// 做视频：商品涨了一倍也不算它的，只看那条视频
const vid = (day: string, n: number) => String((BigInt(at(day) / 1000) << 32n) + BigInt(n))
const [good, dud, fresh] = [vid('2026-12-03', 1), vid('2026-12-03', 2), vid('2026-12-20', 3)]
const video = (extra: object = {}) => act('variants', D, { target: { kind: 'products', ids: ['p0'] }, ...extra })
assert.deepEqual(one([video()])[0]!.skipped, { video: 1 }, '不知道是哪条视频就不算')
const made = [video(), video(), video(), video()]
const videoRow = one(made, {
  videoIds: new Map([[made[0].id, [good]], [made[1].id, [dud]], [made[2].id, [fresh]], [made[3].id, [good]]]),
  creatives: [
    { creativeId: good, productId: 'p0', statDay: '2026-12-04', revenue: 100, cost: 20 },
    { creativeId: good, productId: 'p0', statDay: '2026-12-10', revenue: 100, cost: 20 },
    { creativeId: good, productId: 'p0', statDay: '2026-12-11', revenue: 9999, cost: 20 },
  ],
})[0]!
assert.deepEqual([videoRow.measured, videoRow.better, videoRow.worse, videoRow.profitDelta], [2, 1, 0, 60], '只算头 7 天；没花到钱的算 0')
assert.deepEqual(videoRow.skipped, { waiting: 1, repeat: 1 })

// 对上视频编号：参考的那条爆款不能算成它做的
const clone = act('clone_video', D, { cloneProjectId: 'x1', key: `autopilot:scale_winner:${good}` })
const viral = act('variants', D, { cloneProjectId: 'viral:v1' })
const run = act('variants', D, { agentRunId: 'r1' })
const ids = videoIdsOf({ actions: [clone, viral, run], runRefs: new Map([['r1', ['clone:x2', 'publish:t9']]]), posts: [
  { id: 't1', state: 'published', sourceRef: 'viral:v1', tiktokVideoId: '11' }, { id: 't2', state: 'draft', sourceRef: 'clone:x1', tiktokVideoId: '12' }, { id: 't9', state: 'published', tiktokVideoId: '13' },
], links: { 'clone:x2': { creativeId: '14', method: 'manual' }, 'clone:x1': { creativeId: '15', method: 'auto' } } })
assert.deepEqual([ids.get(clone.id), ids.get(viral.id), ids.get(run.id)], [undefined, ['11'], ['14', '13']])
assert.deepEqual(buildProfitReview(world([], 1)).rows, [])
console.log('ai-manager-profit-review smoke passed')
