import assert from 'node:assert/strict'
import { activeBrakes, brakeFor, completeThrough, dailyProfitSeries, nextBrakeMemory, profitDownStreak, recentFailureCounts, resumeBrake, type BrakeInput } from '../src/main/modules/ai-manager/brakes'
import { dailyDigest } from '../src/main/modules/ai-manager/review'
import { AI_MANAGER_CAPS_DEFAULTS } from '../src/shared/aiManagerCaps'

const caps = AI_MANAGER_CAPS_DEFAULTS.brakes
const now = new Date(2026, 11, 23, 10).getTime()
const today = '2026-12-23'
/** 从 lastDay 往前排 */
const series = (values: Array<number | null>, last = 22) => values.map((profit, index) => ({ day: `2026-12-${String(last - values.length + 1 + index).padStart(2, '0')}`, profit }))
const base: BrakeInput = { now, today, dataThrough: '2026-12-22', dailyProfit: series([100, 100, 100, 100]), todaySpend: 50, maxDailySpend: 0, recentFailures: {}, adIssue: null }
const keys = (patch: Partial<BrakeInput>) => activeBrakes({ ...base, ...patch }, caps).map((item) => item.key)

assert.deepEqual(keys({}), [], '一切正常不踩')
// 数据落后
assert.deepEqual(keys({ dataThrough: '2026-12-23' }), [])
assert.deepEqual(keys({ dataThrough: '2026-12-21' }), ['ads_stale'])
assert.deepEqual(activeBrakes({ ...base, dataThrough: '2026-12-21' }, { ...caps, staleDays: 2 }), [], '放宽到 2 天')
assert.deepEqual(keys({ dataThrough: '' }), ['ads_stale'])
assert.deepEqual(keys({ adIssue: 'auth_expired' }), ['ads_auth'])
assert.deepEqual(keys({ adIssue: 'stale' }), [], '数据旧由 staleDays 管')
// 利润连跌
assert.deepEqual(keys({ dailyProfit: series([100, 90, 80, 70]) }), ['profit_down'])
assert.deepEqual(keys({ dailyProfit: series([100, 90, 80]) }), [], '只跌 2 天')
assert.deepEqual(keys({ dailyProfit: series([100, 90, 87, 70]) }), [], '中间一天只跌 3%')
assert.deepEqual(keys({ dailyProfit: series([100, 90, null, 80, 70]) }), [], '缺一天就不能说连跌')
assert.deepEqual(keys({ dailyProfit: series([100, 90, 80, 70, null]), dataThrough: '2026-12-22' }), ['profit_down'], '最近一天还没数：看有数的那几天')
assert.deepEqual(keys({ dailyProfit: series([100, 90, 80, 10], 23) }), [], '今天没过完不算')
assert.deepEqual(keys({ dailyProfit: series([10, -10, -30, -50]) }), ['profit_down'], '亏得越来越多也是跌')
assert.deepEqual(keys({ dailyProfit: series([-50, -30, -10, 10]) }), [])
assert.equal(profitDownStreak({ dailyProfit: series([100, 90, 80, 70], 10), today }), null, '十多天前的下跌说明不了现在')
// 花超：正好到上限不算；读不到今天花费不乱停
assert.deepEqual(keys({ todaySpend: 100, maxDailySpend: 100 }), [])
assert.deepEqual(keys({ todaySpend: 101, maxDailySpend: 100 }), ['ads_spend'])
assert.deepEqual(keys({ todaySpend: null, maxDailySpend: 100 }), [])
assert.deepEqual(keys({ todaySpend: 1e9 }), [], '没填上限')
// 连着失败
assert.deepEqual(keys({ recentFailures: { creator_reply: 2, variants: 1 } }), ['failures:creator_reply'])

const many = activeBrakes({ ...base, dailyProfit: series([100, 90, 80, 70]), dataThrough: '2026-12-20', adIssue: 'auth_expired', todaySpend: 9, maxDailySpend: 5, recentFailures: { ads_stop_loss: 3, variants: 2 } }, caps)
assert.deepEqual(many.map((item) => item.key), ['profit_down', 'ads_auth', 'ads_stale', 'ads_spend', 'failures:variants', 'failures:ads_stop_loss'])
assert.equal(new Set(many.map((item) => item.key)).size, many.length)
for (const item of many) assert.match(item.reason, /\d/, item.key)
const noAll = many.slice(1)
assert.equal(brakeFor(many, 'creator_reply', 'creators')?.key, 'profit_down')
assert.equal(brakeFor(noAll, 'ads_scale_up', 'ads')?.key, 'ads_auth')
assert.equal(brakeFor(noAll, 'variants', 'content')?.key, 'failures:variants')
assert.equal(brakeFor(noAll, 'creator_reply', 'creators'), null)

// 利润连跌踩住不放，点恢复才松；看过的下跌不再算，又跌 3 天再踩
const falling = series([100, 90, 80, 70])
let memory = nextBrakeMemory(null, activeBrakes({ ...base, dailyProfit: falling }, caps), now)
assert.ok(memory.profitHold)
assert.deepEqual(keys({ dailyProfit: series([80, 70, 200, 300]), memory }), ['profit_down'], '回升了也要你点')
memory = resumeBrake(memory, 'profit_down', { now, today, dailyProfit: falling })
assert.equal(memory.profitResumedDay, '2026-12-22')
assert.deepEqual(keys({ dailyProfit: falling, memory }), [])
const later = (values: number[], day: number) => activeBrakes({ ...base, today: `2026-12-${day}`, dataThrough: `2026-12-${day - 1}`, dailyProfit: series(values, day - 1), memory }, caps).map((item) => item.key)
assert.deepEqual(later([100, 90, 80, 70, 60, 50], 25), [], '恢复后只新跌了 2 天')
assert.deepEqual(later([100, 90, 80, 70, 60, 50, 40], 26), ['profit_down'])

// 连着失败的次数
const action = (tool: string, status: string, hoursAgo: number, by = 'auto') => ({ id: `${tool}${hoursAgo}`, tool, status, by, at: now - hoursAgo * 3_600_000, title: `${tool}${hoursAgo}`, reason: '' }) as any
const acts = [action('variants', 'failed', 1), action('variants', 'running', 2), action('variants', 'failed', 3), action('variants', 'done', 4), action('variants', 'failed', 5), action('clone_video', 'done', 1), action('clone_video', 'failed', 2), action('creator_reply', 'failed', 30)]
assert.deepEqual(recentFailureCounts(acts, now), { variants: 2 })
assert.deepEqual(recentFailureCounts(acts, now, resumeBrake(null, 'failures:variants', { now: now - 2 * 3_600_000, today, dailyProfit: [] }).failuresClearedAt), { variants: 1 })

// 半截的一天不算
assert.equal(completeThrough({ dataThrough: '2026-12-23', today, syncedAt: now }), '2026-12-22')
assert.equal(completeThrough({ dataThrough: '2026-12-22', today, syncedAt: new Date(2026, 11, 22, 18).getTime() }), '2026-12-21', '昨天傍晚同步的，昨天只有半天')
assert.equal(completeThrough({ dataThrough: '', today }), '')
// 每天利润：跨月、缺数据、没填成本
const margins = new Map([['a', { marginRate: 0.5 }]])
const daily = dailyProfitSeries({ from: '2026-11-29', to: '2026-12-03', through: '2026-12-02', margins, rows: [
  { productId: 'a', statDay: '2026-11-29', revenue: 100, cost: 20 },
  { productId: 'b', statDay: '2026-11-30', revenue: 100, cost: 20 },
  { productId: 'a', statDay: '2026-12-02', revenue: 20, cost: 10 }, { productId: 'b', statDay: '2026-12-02', revenue: 999, cost: 1 },
  { productId: 'a', statDay: '2026-12-03', revenue: 100, cost: 20 },
] })
assert.deepEqual(daily.map((item) => item.profit), [30, null, null, 0, null], '算不出是 null，真的不赚不亏才是 0')

// 简报三段
const empty = dailyDigest({ today, now, actions: [action('variants', 'done', 48)], dailyProfit: [], currency: 'VND', brakes: [], pending: [] })
assert.deepEqual([empty.done.length, empty.profit.length, empty.todo.length], [1, 1, 1])
assert.match(String(empty.done[0]), /还没做/)
const digest = dailyDigest({ today, now, actions: acts.filter((item) => item.tool !== 'creator_reply'), dailyProfit: series([100, 80]), currency: 'VND', brakes: many, pending: [{ title: '加预算', status: 'pending' }] })
assert.equal(digest.done.length, 3)
assert.equal((digest.done[2] as any).more, 2, '7 件里三件同样没做成的并成一条')
assert.match(String(digest.profit[0]), /昨天赚 80 VND，比前一天少 20 VND/)
assert.equal(digest.todo.length, 3)
console.log('ai-manager-brakes smoke passed')
