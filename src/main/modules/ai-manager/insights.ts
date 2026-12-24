/**
 * AI 店长四期：经营看板。全是程序算，不调大模型、不花点数。
 *
 * - 商品四类：最近 7 天每个商品的 ROI × 花费。ROI 以保本线为准（填了成本），没填成本就和全店平均比；
 *   花费以中位数为界。放量 / 维持 / 优化 / 止损，每类给一个默认打法，有待批准的就写那件事。
 * - 素材变弱：视频素材头 3 天的点击率 vs 最近 3 天，掉了四成以上、投了 5 天以上就算变弱。
 * - 店铺健康分：利润进度、投放效率、素材新鲜、发布节奏、数据完整五项，每项 0~100，取平均。
 * - 决定准不准：店长做完 7 天后，拿前 7 天和后 7 天比，看有没有达到目的，估算多赚了多少。
 */
import {
  AI_MANAGER_QUADRANTS,
  aiManagerDayKey,
  type AiManagerAction,
  type AiManagerCreativeRow,
  type AiManagerGoalPlan,
  type AiManagerHealth,
  type AiManagerHealthPart,
  type AiManagerOutcome,
  type AiManagerOutcomeSummary,
  type AiManagerProductRow,
  type AiManagerProfit,
  type AiManagerQuadrant,
  type AiManagerStats,
  type AiManagerToolKey,
} from '../../../shared/aiManager'

const DAY = 86_400_000
export const OUTCOME_DELAY_DAYS = 7

export const shiftDay = (day: string, days: number) => {
  const [y, m, d] = day.split('-').map(Number)
  return aiManagerDayKey(new Date(y!, m! - 1, d! + days).getTime())
}
const clamp = (value: number, min = 0, max = 100) => Math.max(min, Math.min(max, value))
const fmt = (value: number, digits = 2) => String(Number(value.toFixed(digits)))
const money = (value: number) => Math.round(value).toLocaleString('en-US')

/* ------------------------------------------------------------------ 商品四类 */

export type ProductDay = { productId: string; statDay: string; cost: number; revenue: number; orders: number; creatives: number }

const DEFAULT_PLAN: Record<AiManagerQuadrant, string> = {
  scale: '加预算，补素材',
  keep: '小步试加预算',
  fix: '换素材或降预算',
  stop: '先停投，换素材再试',
}

export function productBoard(input: {
  /** 最近 7 天（截止到数据最新那天）每个商品每天的数 */
  rows: ProductDay[]
  days: string[]
  margins: Map<string, { marginRate: number; guess?: boolean }>
  names: Map<string, string>
  images: Map<string, { name: string; imageUrl: string }>
  /** 商品 → 待批准的事 */
  plans: Map<string, string>
}): { products: AiManagerProductRow[]; quadrants: Record<AiManagerQuadrant, number> } {
  const byProduct = new Map<string, { spend: number; revenue: number; orders: number; creatives: number; trend: Map<string, number> }>()
  for (const row of input.rows) {
    const entry = byProduct.get(row.productId) || { spend: 0, revenue: 0, orders: 0, creatives: 0, trend: new Map() }
    entry.spend += row.cost
    entry.revenue += row.revenue
    entry.orders += row.orders
    entry.creatives = Math.max(entry.creatives, row.creatives)
    entry.trend.set(row.statDay, (entry.trend.get(row.statDay) || 0) + row.revenue)
    byProduct.set(row.productId, entry)
  }
  const list = [...byProduct.entries()].filter(([, item]) => item.spend > 0)
  const quadrants = Object.fromEntries(AI_MANAGER_QUADRANTS.map((key) => [key, 0])) as Record<AiManagerQuadrant, number>
  if (!list.length) return { products: [], quadrants }
  const totalSpend = list.reduce((sum, [, item]) => sum + item.spend, 0)
  const totalRevenue = list.reduce((sum, [, item]) => sum + item.revenue, 0)
  const storeRoi = totalSpend > 0 ? totalRevenue / totalSpend : 0
  const spends = list.map(([, item]) => item.spend).sort((a, b) => a - b)
  const mid = Math.floor(spends.length / 2)
  const medianSpend = spends.length % 2 ? spends[mid]! : (spends[mid - 1]! + spends[mid]!) / 2
  const products = list.map(([productId, item]): AiManagerProductRow => {
    const roi = item.revenue / item.spend
    const margin = input.margins.get(productId)?.marginRate || 0
    const breakEvenRoi = margin > 0 ? 1 / margin : null
    // 赚不赚钱：有保本线就要高出保本线 20%；没有就和全店平均比
    const goodRoi = breakEvenRoi ? roi >= breakEvenRoi * 1.2 : roi >= storeRoi
    const bigSpend = list.length === 1 ? true : item.spend >= medianSpend
    const quadrant: AiManagerQuadrant = goodRoi ? (bigSpend ? 'scale' : 'keep') : bigSpend ? 'fix' : 'stop'
    quadrants[quadrant] += 1
    const pending = input.plans.get(productId)
    const image = input.images.get(productId)
    return {
      productId,
      name: input.names.get(productId) || image?.name || productId,
      imageUrl: image?.imageUrl || undefined,
      quadrant,
      roi: Number(roi.toFixed(2)),
      spend: Math.round(item.spend),
      revenue: Math.round(item.revenue),
      orders: item.orders,
      creatives: item.creatives,
      breakEvenRoi: breakEvenRoi ? Number(breakEvenRoi.toFixed(2)) : null,
      ...(input.margins.get(productId)?.guess ? { breakEvenGuess: true } : {}),
      trend: input.days.map((day) => Math.round(item.trend.get(day) || 0)),
      plan: pending || DEFAULT_PLAN[quadrant],
      planFromProposal: Boolean(pending),
    }
  })
  products.sort((a, b) => b.spend - a.spend)
  return { products: products.slice(0, 200), quadrants }
}

/* ------------------------------------------------------------------ 素材变弱 */

export type CreativeDay = { creativeId: string; productId: string; statDay: string; cost: number; revenue: number; ctr: number; creativeName: string }

const avg = (list: number[]) => (list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : 0)

export function creativeBoard(input: {
  /** 最近 14 天（截止到数据最新那天） */
  rows: CreativeDay[]
  dataThrough: string
  names: Map<string, string>
  images: Map<string, { name: string; imageUrl: string }>
  /** 已经安排了替补的素材 id、整个商品（复刻 / 给商品补素材） */
  replaced: Set<string>
  replacedProducts: Set<string>
}): { creatives: AiManagerCreativeRow[]; live: number; fatigued: number; replaced: number } {
  const recentFrom = shiftDay(input.dataThrough, -2)
  const byCreative = new Map<string, { productId: string; name: string; days: Map<string, { cost: number; ctr: number }> }>()
  for (const row of input.rows) {
    const entry = byCreative.get(row.creativeId) || { productId: row.productId, name: row.creativeName, days: new Map() }
    const day = entry.days.get(row.statDay) || { cost: 0, ctr: 0 }
    day.cost += row.cost
    day.ctr = Math.max(day.ctr, row.ctr)
    entry.days.set(row.statDay, day)
    if (!entry.name && row.creativeName) entry.name = row.creativeName
    byCreative.set(row.creativeId, entry)
  }
  // 点击率有的接口给 0.0152，有的给 1.52：都小于 0.2 就当小数
  const allCtr = input.rows.map((row) => row.ctr).filter((value) => value > 0)
  const scale = allCtr.length && Math.max(...allCtr) <= 0.2 ? 100 : 1
  const out: AiManagerCreativeRow[] = []
  let live = 0
  let fatigued = 0
  let replaced = 0
  for (const [creativeId, entry] of byCreative) {
    const days = [...entry.days.entries()].filter(([, day]) => day.cost > 0).sort((a, b) => a[0].localeCompare(b[0]))
    if (!days.length) continue
    const isLive = days.some(([day]) => day >= recentFrom)
    if (!isLive) continue
    live += 1
    const ctr = days.map(([, day]) => Number((day.ctr * scale).toFixed(2)))
    const ctrFrom = avg(ctr.slice(0, 3))
    const ctrTo = avg(ctr.slice(-3))
    const spend = days.reduce((sum, [, day]) => sum + day.cost, 0)
    let status: AiManagerCreativeRow['status'] = 'steady'
    if (days.length >= 5 && ctrFrom > 0 && ctrTo <= ctrFrom * 0.6) status = 'fatigue'
    else if (days.length <= 5 && ctrTo >= ctrFrom && ctrTo > 0) status = 'hot'
    const isReplaced = input.replaced.has(creativeId) || input.replacedProducts.has(entry.productId)
    if (status === 'fatigue') {
      fatigued += 1
      if (isReplaced) replaced += 1
    }
    out.push({
      creativeId,
      name: entry.name || `#${creativeId.slice(-6)}`,
      productId: entry.productId,
      productName: input.names.get(entry.productId) || input.images.get(entry.productId)?.name || entry.productId,
      imageUrl: input.images.get(entry.productId)?.imageUrl || undefined,
      days: days.length,
      spend: Math.round(spend),
      ctrFrom: Number(ctrFrom.toFixed(2)),
      ctrTo: Number(ctrTo.toFixed(2)),
      ctr: ctr.slice(-10),
      status,
      replaced: isReplaced,
    })
  }
  const rank = { fatigue: 0, hot: 1, steady: 2 }
  out.sort((a, b) => rank[a.status] - rank[b.status] || b.spend - a.spend)
  return { creatives: out.slice(0, 24), live, fatigued, replaced }
}

/* ------------------------------------------------------------------ 店铺健康分 */

export function computeHealth(input: {
  plan: AiManagerGoalPlan | null
  stats: Pick<AiManagerStats, 'recent' | 'adIssue' | 'adSource'>
  profit: AiManagerProfit | null
  /** 有成本的商品按成交额加权的保本 ROI */
  breakEvenRoi: number | null
  live: number
  fatigued: number
  /** 最近 7 天每天有没有发出视频（没用过发布为 null） */
  publishDays: number | null
}): Omit<AiManagerHealth, 'prevScore'> {
  const parts: AiManagerHealth['parts'] = []
  const push = (key: AiManagerHealthPart, score: number | null) => parts.push({ key, score: score === null ? null : Math.round(clamp(score)) })
  const plan = input.plan
  push('profit', !plan || plan.status === 'no_data' ? null : plan.status === 'ahead' ? 100 : plan.status === 'on_track' ? 85 : clamp(100 - plan.gapPct, 10, 80))
  const recent = input.stats.recent
  const roi = recent && recent.cost > 0 ? recent.gmv / recent.cost : 0
  push('ads', recent && recent.cost > 0 ? (roi / ((input.breakEvenRoi || 2) * 1.5)) * 100 : null)
  push('fresh', input.live > 0 ? (1 - input.fatigued / input.live) * 100 : null)
  push('publish', input.publishDays === null ? null : (input.publishDays / 7) * 100)
  const dataScore = input.stats.adIssue ? 20 : input.stats.adSource === 'none' ? 30 : 30 + (input.profit?.coverage ?? 0) * 70
  push('data', dataScore)
  const known = parts.filter((item) => item.score !== null).map((item) => item.score!)
  return { score: known.length ? Math.round(avg(known)) : 0, parts }
}

/* ------------------------------------------------------------------ 决定准不准 */

export type RangeTotals = { revenue: number; cost: number }

/** 这件事做完 7 天了、数据也到了：前 7 天 vs 后 7 天 */
export function evaluateOutcome(input: {
  tool: AiManagerToolKey
  before: RangeTotals
  after: RangeTotals
  /** 利润率（填了成本才有） */
  margin: number | null
  /** 后台每花 1 块、店铺余额实际扣几块；margin 已经除过它 */
  adFactor?: number
  now: number
  /** 金额的币种（统计页同一规则） */
  currency?: string
}): AiManagerOutcome | null {
  const { before, after, margin } = input
  const unit = input.currency ? ` ${input.currency}` : ''
  if (!before.cost && !before.revenue && !after.cost && !after.revenue) return null
  const roiBefore = before.cost > 0 ? before.revenue / before.cost : 0
  const roiAfter = after.cost > 0 ? after.revenue / after.cost : 0
  const profitBefore = margin ? before.revenue * margin - before.cost : null
  const profitAfter = margin ? after.revenue * margin - after.cost : null
  const gained = profitBefore !== null && profitAfter !== null ? Math.round((profitAfter - profitBefore) * (input.adFactor || 1)) : null
  let hit: boolean
  let text: string
  if (input.tool === 'ads_stop_loss') {
    hit = gained !== null ? gained > 0 : roiAfter > roiBefore
    text = `ROI ${fmt(roiBefore)} → ${fmt(roiAfter)}`
  } else if (input.tool === 'ads_scale_up') {
    hit = gained !== null ? gained > 0 : after.revenue > before.revenue && roiAfter >= roiBefore * 0.85
    text = `成交 ${money(before.revenue / 7)} → ${money(after.revenue / 7)}${unit} /天`
  } else {
    hit = gained !== null ? gained > 0 : after.revenue > before.revenue * 1.05
    text = `成交 ${money(before.revenue / 7)} → ${money(after.revenue / 7)}${unit} /天`
  }
  return { verdict: hit ? 'hit' : 'miss', text, gained, at: input.now }
}

const OUTCOME_TOOLS = new Set<AiManagerToolKey>(['ads_stop_loss', 'ads_scale_up', 'variants', 'clone_video'])

/** 哪些事该核对了：做成了、有目标、满 7 天、数据也到了那天之后 7 天 */
export function dueForOutcome(action: AiManagerAction, dataThrough: string, now: number) {
  if (!action.target || action.outcome || action.status !== 'done' || action.by === 'blocked') return false
  if (!OUTCOME_TOOLS.has(action.tool)) return false
  // 太久以前的（前后都没投放数据、一直判不了的）不再看
  if (now - action.at < OUTCOME_DELAY_DAYS * DAY || now - action.at > 45 * DAY) return false
  return Boolean(dataThrough) && dataThrough >= shiftDay(aiManagerDayKey(action.at), OUTCOME_DELAY_DAYS)
}

export function outcomeSummary(actions: AiManagerAction[], now: number): AiManagerOutcomeSummary {
  const since = now - 30 * DAY
  const recent = actions.filter((item) => item.at >= since && item.by !== 'blocked')
  const evaluated = recent.filter((item) => item.outcome).sort((a, b) => (b.outcome!.at - a.outcome!.at) || b.at - a.at)
  const watching = recent.filter((item) => !item.outcome && item.target && item.status === 'done' && OUTCOME_TOOLS.has(item.tool)).length
  return {
    evaluated: evaluated.length,
    hits: evaluated.filter((item) => item.outcome!.verdict === 'hit').length,
    gained: evaluated.reduce((sum, item) => sum + (item.outcome!.gained || 0), 0),
    watching,
    items: evaluated.slice(0, 20).map((item) => ({ actionId: item.id, title: item.title, at: item.at, by: item.by as 'auto' | 'approved', expected: item.expected, outcome: item.outcome! })),
  }
}

/* ------------------------------------------------------------------ 省了多少时间 */

/** 每件事人工大概要花的分钟数（只用来给个感觉，不精确） */
const MINUTES: Record<AiManagerToolKey, number> = {
  variants: 30, clone_video: 60, publish_drafts: 10, publish_submit: 20, ads_stop_loss: 10, ads_scale_up: 10, launch_product: 60,
  creator_samples: 15, creator_invite: 40, creator_groups: 30, creator_nudge: 20, creator_reply: 15, creator_spark: 10,
}
export function savedMinutes(actions: AiManagerAction[], since: number) {
  return actions
    .filter((item) => item.at >= since && item.by !== 'blocked' && item.status === 'done')
    .reduce((sum, item) => sum + (MINUTES[item.tool] || 10), 0)
}
