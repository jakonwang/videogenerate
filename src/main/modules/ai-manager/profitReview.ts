/**
 * AI 店长每周按利润复盘：每类动作做之前 7 天和之后 7 天比，自动做的和你批准的分开算。纯程序，不读库。
 *
 * 怎么算才老实：
 * - 扣掉全店涨跌：同期其他商品的成交、花费涨了多少，就当这个计划 / 商品本来也会涨多少，只算多出来的部分。
 * - 做视频的事只看那条视频自己的花费和成交（头 7 天），不拿整个商品的涨跌算。不知道是哪条视频就不算。
 * - 同一个目标 7 天内重复做，合成一次；前后 7 天里还做了别的事，分不清是谁的功劳，不算。
 * - 没到 7 天、数据不全、没填成本的不算；能核对的少于 5 次，一律「还看不出来」。
 * 就算这样也只是前后对比，不能证明就是这件事带来的。
 */
import { AI_MANAGER_TOOLS, aiManagerDayKey, type AiManagerAction, type AiManagerToolKey } from '../../../shared/aiManager'
import { AI_MANAGER_PROFIT_SKIPS, PROFIT_REVIEW_MIN_SAMPLES, type AiManagerProfitReview, type AiManagerProfitReviewRow, type AiManagerProfitSkip, type AiManagerProfitVerdict } from '../../../shared/aiManagerReview'
import { PROFIT_NOISE } from './brakes'
import { OUTCOME_DELAY_DAYS, shiftDay } from './insights'
import { computeProfit } from './plan'

export type { AiManagerProfitReview, AiManagerProfitReviewRow, AiManagerProfitSkip, AiManagerProfitVerdict } from '../../../shared/aiManagerReview'

/** 看最近多少天做的事 */
export const PROFIT_REVIEW_DAYS = 60
/** 投放数据要从最早那天往前多读 7 天 */
export const PROFIT_REVIEW_DATA_DAYS = PROFIT_REVIEW_DAYS + OUTCOME_DELAY_DAYS + 1
/** 有成本的成交要占到八成，利润才算得准 */
const MIN_COVERAGE = 0.8
/** 三分之二以上是同一个方向，才说多做 / 少做 */
const CLEAR_SHARE = 2 / 3

export type ProfitDay = { productId: string; statDay: string; revenue: number; cost: number }
export type ProfitReviewInput = {
  now: number
  actions: AiManagerAction[]
  /** 投放数据完整到哪天（brakes.completeThrough 的结果） */
  dataThrough: string
  currency: string
  /** 全店每个商品每天 */
  products: ProfitDay[]
  /** 改过的投放计划：每个计划、每个商品、每天 */
  campaigns: Array<ProfitDay & { campaignId: string }>
  /** 店长做出来的视频：每条、每个商品、每天 */
  creatives: Array<ProfitDay & { creativeId: string }>
  /** 动作 id → 它做出来、发出去的 TikTok 视频编号（videoIdsOf 的结果） */
  videoIds: Map<string, string[]>
  margins: Map<string, { marginRate: number; adFactor?: number }>
  /** 真实保本线太旧：先等数据，不说成没填成本 */
  marginsStale?: boolean
}

/** 这些事的成果是视频，只按视频自己的成绩算 */
export const VIDEO_TOOLS = new Set<AiManagerToolKey>(['variants', 'clone_video', 'publish_drafts', 'publish_submit'])

type Totals = { revenue: number; cost: number }
type Sample = { delta: number; base: number }

const sum = (rows: Totals[]): Totals => rows.reduce((total, row) => ({ revenue: total.revenue + row.revenue, cost: total.cost + row.cost }), { revenue: 0, cost: 0 })
const daysOf = (from: string, count: number) => Array.from({ length: count }, (_, index) => shiftDay(from, index))
const money = (value: number) => Math.round(value).toLocaleString('en-US')
const targetKey = (action: AiManagerAction) => (action.target ? (action.target.kind === 'campaign' ? `campaign:${action.target.id}` : `products:${[...action.target.ids].sort().join(',')}`) : '')

function sharesTarget(a: AiManagerAction, b: AiManagerAction) {
  if (!a.target || !b.target) return false
  if (a.target.kind === 'campaign' || b.target.kind === 'campaign') return targetKey(a) === targetKey(b)
  const ids = new Set(a.target.ids)
  return b.target.ids.some((id) => ids.has(id))
}

/** 填了成本的部分的利润；没填成本的占得多就算不准，返回 null */
function profitOf(rows: ProfitDay[], margins: ProfitReviewInput['margins']) {
  if (!rows.some((row) => row.revenue > 0 || row.cost > 0)) return { value: 0, enough: true }
  const byProduct = new Map<string, ProfitDay>()
  for (const row of rows) {
    const item = byProduct.get(row.productId) || { ...row, revenue: 0, cost: 0 }
    byProduct.set(row.productId, { ...item, revenue: item.revenue + row.revenue, cost: item.cost + row.cost })
  }
  const result = computeProfit({ rows: [...byProduct.values()], margins, names: new Map(), window: 'recent' })!
  // 只花钱没成交时按花费看有没有填成本
  const share = result.totalRevenue ? result.coverage : result.totalCost ? result.cost / result.totalCost : 0
  return { value: result.value, enough: share >= MIN_COVERAGE }
}

/** 调计划、改商品：前 7 天 vs 后 7 天，扣掉其他商品同期的涨跌 */
function measureTarget(action: AiManagerAction, input: ProfitReviewInput, byDay: Map<string, ProfitDay[]>): Sample | AiManagerProfitSkip {
  const target = action.target
  if (!target) return 'target'
  const day = aiManagerDayKey(action.at)
  if (!input.dataThrough || shiftDay(day, OUTCOME_DELAY_DAYS) > input.dataThrough) return 'waiting'
  const beforeDays = daysOf(shiftDay(day, -OUTCOME_DELAY_DAYS), OUTCOME_DELAY_DAYS)
  const afterDays = daysOf(shiftDay(day, 1), OUTCOME_DELAY_DAYS)
  // 全店哪天一条都没有，就是那天没同步到，不能当 0
  if ([...beforeDays, ...afterDays].some((item) => !byDay.get(item)?.length)) return 'data'
  const all = target.kind === 'campaign' ? input.campaigns.filter((row) => row.campaignId === target.id) : input.products.filter((row) => target.ids.includes(row.productId))
  const pick = (rows: ProfitDay[], days: string[]) => rows.filter((row) => days.includes(row.statDay))
  const before = pick(all, beforeDays)
  const after = pick(all, afterDays)
  if (!sum([...before, ...after]).cost && !sum([...before, ...after]).revenue) return 'data'
  const profitBefore = profitOf(before, input.margins)
  const profitAfter = profitOf(after, input.margins)
  if (!profitBefore.enough || !profitAfter.enough) return input.marginsStale ? 'waiting' : 'cost'

  // 其他商品同期涨跌：成交、花费分开算（利润有正有负，直接算比例会乱）
  const mine = target.kind === 'campaign' ? null : new Set(target.ids)
  const rest = (days: string[], own: ProfitDay[]) => {
    const total = sum(days.flatMap((item) => byDay.get(item) || []).filter((row) => !mine?.has(row.productId)))
    const part = mine ? { revenue: 0, cost: 0 } : sum(own)
    return { revenue: Math.max(0, total.revenue - part.revenue), cost: Math.max(0, total.cost - part.cost) }
  }
  const restBefore = rest(beforeDays, before)
  const restAfter = rest(afterDays, after)
  // 没有别的商品可比，就没法扣掉全店涨跌
  if (restBefore.revenue <= 0 || restBefore.cost <= 0) return 'data'
  const revenueRate = restAfter.revenue / restBefore.revenue
  const costRate = restAfter.cost / restBefore.cost
  const expected = profitOf(before.map((row) => ({ ...row, revenue: row.revenue * revenueRate, cost: row.cost * costRate })), input.margins)
  return { delta: profitAfter.value - expected.value, base: Math.abs(expected.value) }
}

/** TikTok 视频编号的前 32 位就是发布时间（秒） */
const postedDay = (id: string) => (/^\d{17,20}$/.test(id) ? aiManagerDayKey(Number(BigInt(id) >> 32n) * 1000) : '')

/** 做视频：这几条视频从开始花钱那天起 7 天，自己赚了多少。没有「之前」可比，也就不用扣全店涨跌 */
function measureVideos(ids: string[], input: ProfitReviewInput, byCreative: Map<string, ProfitDay[]>): Sample | AiManagerProfitSkip {
  if (!ids.length) return 'video'
  const rows: ProfitDay[] = []
  for (const id of ids) {
    const mine = byCreative.get(id) || []
    const start = mine.filter((row) => row.cost > 0 || row.revenue > 0).map((row) => row.statDay).sort()[0] || postedDay(id)
    if (!start) return 'data'
    const end = shiftDay(start, OUTCOME_DELAY_DAYS - 1)
    if (!input.dataThrough || end > input.dataThrough) return 'waiting'
    rows.push(...mine.filter((row) => row.statDay >= start && row.statDay <= end))
  }
  // 发出去 7 天一分钱没花到：就是没带来利润，算 0，不能当没发生
  const profit = profitOf(rows, input.margins)
  return profit.enough ? { delta: profit.value, base: 0 } : input.marginsStale ? 'waiting' : 'cost'
}

const SKIP_TEXT: Record<AiManagerProfitSkip, string> = {
  waiting: '还没满 7 天',
  video: '不知道对应哪条 TikTok 视频',
  cost: '商品没填成本',
  mixed: '同时还做了别的事，分不清',
  repeat: '7 天内重复做，合成一次算',
  data: '投放数据不全',
  target: '不直接对应投放计划或商品',
}

function explain(row: Omit<AiManagerProfitReviewRow, 'why'>, currency: string) {
  const skipped = AI_MANAGER_PROFIT_SKIPS.filter((key) => row.skipped[key]).sort((a, b) => row.skipped[b]! - row.skipped[a]!).map((key) => `${row.skipped[key]} 次${SKIP_TEXT[key]}`).join('，')
  if (row.verdict === 'unknown') return `做了 ${row.count} 次，能核对 ${row.measured} 次，满 ${PROFIT_REVIEW_MIN_SAMPLES} 次才下结论${skipped ? `（${skipped}）` : ''}`
  const change = `${row.profitDelta! >= 0 ? '多赚' : '少赚'} ${money(Math.abs(row.profitDelta!))}${currency ? ` ${currency}` : ''}`
  const basis = VIDEO_TOOLS.has(row.tool) ? '只算这些视频自己头 7 天的' : '已扣掉全店同期涨跌'
  return `核对 ${row.measured} 次，${row.better} 次变好、${row.worse} 次变差，合计${change}（${basis}，只作参考）`
}

function verdictOf(samples: Sample[], better: number, worse: number, delta: number): AiManagerProfitVerdict {
  if (samples.length < PROFIT_REVIEW_MIN_SAMPLES) return 'unknown'
  if (better / samples.length >= CLEAR_SHARE && delta > 0) return 'more'
  if (worse / samples.length >= CLEAR_SHARE && delta < 0) return 'less'
  return 'keep'
}

export function buildProfitReview(input: ProfitReviewInput): AiManagerProfitReview {
  const since = input.now - PROFIT_REVIEW_DAYS * 86_400_000
  // 失败的、拦下的、还在做的、撤销了的都没有完整的「之后 7 天」
  const done = input.actions.filter((item) => item.at >= since && item.at <= input.now && item.status === 'done' && item.by !== 'blocked').sort((a, b) => a.at - b.at)
  // 撤销过的也动过那个目标：判断「分不清」时要算上
  const touched = input.actions.filter((item) => item.by !== 'blocked' && (item.status === 'done' || item.status === 'undone') && !VIDEO_TOOLS.has(item.tool))
  const byDay = new Map<string, ProfitDay[]>()
  for (const row of input.products) byDay.set(row.statDay, [...(byDay.get(row.statDay) || []), row])
  const byCreative = new Map<string, ProfitDay[]>()
  for (const row of input.creatives) byCreative.set(row.creativeId, [...(byCreative.get(row.creativeId) || []), row])

  const gap = (a: number, b: number) => Math.abs(Math.round((new Date(`${aiManagerDayKey(a)}T12:00:00Z`).getTime() - new Date(`${aiManagerDayKey(b)}T12:00:00Z`).getTime()) / 86_400_000))
  const groups = new Map<string, { row: Omit<AiManagerProfitReviewRow, 'why'>; samples: Sample[] }>()
  /** 同一个目标上一次算进来的时间（不分自动还是批准，免得同一段涨跌算两遍） */
  const counted = new Map<string, number>()
  const usedVideos = new Set<string>()
  for (const action of done) {
    const by = action.by as 'auto' | 'approved'
    const groupKey = `${action.tool}|${by}`
    const group = groups.get(groupKey) || { row: { tool: action.tool, by, count: 0, measured: 0, better: 0, worse: 0, profitDelta: null, verdict: 'unknown' as const, skipped: {} }, samples: [] }
    groups.set(groupKey, group)
    group.row.count += 1
    let result: Sample | AiManagerProfitSkip
    if (VIDEO_TOOLS.has(action.tool)) {
      const known = [...new Set(input.videoIds.get(action.id) || [])]
      const fresh = known.filter((id) => !usedVideos.has(`${action.tool}:${id}`))
      result = known.length && !fresh.length ? 'repeat' : measureVideos(fresh, input, byCreative)
      if (typeof result !== 'string') for (const id of fresh) usedVideos.add(`${action.tool}:${id}`)
    } else {
      const key = `${action.tool}|${targetKey(action)}`
      const previous = counted.get(key)
      if (action.target && previous !== undefined && gap(action.at, previous) <= OUTCOME_DELAY_DAYS) result = 'repeat'
      else if (touched.some((item) => item.id !== action.id && item.tool !== action.tool && sharesTarget(item, action) && gap(item.at, action.at) <= OUTCOME_DELAY_DAYS)) result = 'mixed'
      else result = measureTarget(action, input, byDay)
      if (typeof result !== 'string') counted.set(key, action.at)
    }
    if (typeof result === 'string') group.row.skipped[result] = (group.row.skipped[result] || 0) + 1
    else group.samples.push(result)
  }

  const order = new Map(AI_MANAGER_TOOLS.map((tool, index) => [tool.key, index]))
  const rows = [...groups.values()].map(({ row, samples }): AiManagerProfitReviewRow => {
    const better = samples.filter((item) => item.delta > item.base * PROFIT_NOISE).length
    const worse = samples.filter((item) => item.delta < -item.base * PROFIT_NOISE).length
    const delta = samples.reduce((total, item) => total + item.delta, 0)
    const next = { ...row, measured: samples.length, better, worse, profitDelta: samples.length ? Math.round(delta) : null, verdict: verdictOf(samples, better, worse, delta) }
    return { ...next, why: explain(next, input.currency) }
  })
  rows.sort((a, b) => order.get(a.tool)! - order.get(b.tool)! || a.by.localeCompare(b.by))
  return { at: input.now, days: PROFIT_REVIEW_DAYS, dataThrough: input.dataThrough, currency: input.currency, rows }
}

/**
 * 每件事做出来、发出去的是哪几条 TikTok 视频。只认编号，不猜文案。
 * 参考的那条爆款不是它做的，不算。
 */
export function videoIdsOf(input: {
  actions: AiManagerAction[]
  /** AI 制片人那次执行做出来的内容编号（clone:项目id、creative:任务:镜头 …）；执行 id → 编号 */
  runRefs: Map<string, string[]>
  /** 发布记录 */
  posts: Array<{ id: string; state?: string; sourceRef?: string; sourceTaskId?: string; sourceShotId?: string; tiktokVideoId?: string }>
  /** 出单验证里你自己关联的（content-performance.json 的 links，只收 manual 的） */
  links?: Record<string, { creativeId: string; method: string }>
}): Map<string, string[]> {
  const byRef = new Map<string, Set<string>>()
  const add = (ref: string, id: string) => { if (ref && id) byRef.set(ref, (byRef.get(ref) || new Set()).add(id)) }
  for (const post of input.posts) {
    if (post.state !== 'published' || !post.tiktokVideoId) continue
    add(`publish:${post.id}`, post.tiktokVideoId)
    add(post.sourceRef || (post.sourceTaskId && post.sourceShotId ? `creative:${post.sourceTaskId}:${post.sourceShotId}` : ''), post.tiktokVideoId)
  }
  for (const [ref, link] of Object.entries(input.links || {})) if (link.method === 'manual') add(ref, link.creativeId)
  const out = new Map<string, string[]>()
  for (const action of input.actions) {
    const refs = [...(action.agentRunId ? input.runRefs.get(action.agentRunId) || [] : [])]
    if (action.cloneProjectId) refs.push(action.cloneProjectId.includes(':') ? action.cloneProjectId : `clone:${action.cloneProjectId}`)
    const ids = [...new Set(refs.flatMap((ref) => [...(byRef.get(ref) || [])]))]
    if (ids.length) out.set(action.id, ids)
  }
  return out
}
