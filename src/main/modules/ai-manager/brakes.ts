/**
 * AI 店长自动刹车：放开自动做以后，情况不对就先停下来等你。全是纯程序，不读库、不调大模型。
 *
 * 什么时候松开：
 * - 投放数据落后、授权异常：数据补上、重新授权后自动松开。
 * - 今天花超了：第二天自动松开（或你把上限调高）。
 * - 某件事连着失败：最后一次失败过了 24 小时、或后来做成了一次就自动松开；也可以你点一下马上恢复。
 * - 利润连跌：要你点一下才恢复。利润可能只回升一天，自己松开会来回横跳。
 *   所以要存一份 BrakeMemory（见 nextBrakeMemory / resumeBrake）。
 */
import { AI_MANAGER_TOOLS, aiManagerDayKey, type AiManagerAction, type AiManagerArea, type AiManagerToolKey } from '../../../shared/aiManager'
import type { AiManagerCaps } from '../../../shared/aiManagerCaps'
import { shiftDay } from './insights'
import { computeProfit } from './plan'
import { toolLabel } from './watch'

const HOUR = 3_600_000
/** 波动小于 5% 不算跌 */
export const PROFIT_NOISE = 0.05
/** 连着失败只看最近 24 小时 */
export const FAILURE_WINDOW_MS = 24 * HOUR

export type DailyProfit = { day: string; profit: number | null }
export type BrakeInput = {
  now: number
  today: string
  /** 投放数据最新到哪天 */
  dataThrough: string
  dailyProfit: DailyProfit[]
  todaySpend: number | null
  maxDailySpend: number
  recentFailures: Partial<Record<AiManagerToolKey, number>>
  /** 授权问题：可以直接传 stats.adIssue.kind，也可以传一句中文；stale 不算授权问题，由 staleDays 管 */
  adIssue: string | null
  /** 存着的刹车记录；不传就当没有 */
  memory?: BrakeMemory | null
}
export type BrakeScope = 'all' | 'ads' | AiManagerToolKey
/** needsUser：要你点一下才恢复 */
export type Brake = { key: string; scope: BrakeScope; reason: string; needsUser?: boolean }

export type BrakeMemory = {
  /** 利润连跌踩下的刹车；你点恢复前一直在 */
  profitHold?: { at: number; reason: string } | null
  /** 你点恢复时利润看到哪天：这天和以前的下跌不再算 */
  profitResumedDay?: string
  /** 你点恢复某件事的时间：之前的失败不再算 */
  failuresClearedAt?: Partial<Record<AiManagerToolKey, number>>
}

const dayNumber = (day: string) => {
  const [y, m, d] = day.split('-').map(Number)
  return Math.round(Date.UTC(y!, m! - 1, d!) / 86_400_000)
}
const shortDay = (day: string) => day.slice(5).replace('-', '/')
const money = (value: number) => Math.round(value).toLocaleString('en-US')

/** 后一天比前一天真的跌了（跌幅到 5% 才算） */
const dropped = (before: number, after: number) => after < before && before - after >= Math.abs(before) * PROFIT_NOISE

/**
 * 到最近一个有数的整天为止，连着跌了几天。今天还没过完不算；
 * 中间缺一天就断开：不知道那天怎样，就不能说是连着跌。
 */
export function profitDownStreak(input: Pick<BrakeInput, 'dailyProfit' | 'today'> & { resumedDay?: string; maxLagDays?: number }) {
  const byDay = new Map(input.dailyProfit.filter((item) => item.day < input.today).map((item) => [item.day, item.profit]))
  const last = [...byDay].filter(([, profit]) => profit !== null && Number.isFinite(profit)).map(([day]) => day).sort().pop()
  // 最近的数太旧，说明不了现在
  if (!last || dayNumber(input.today) - dayNumber(last) > (input.maxLagDays ?? 3) + 1) return null
  let days = 0
  let day = last
  while (!input.resumedDay || day > input.resumedDay) {
    const after = byDay.get(day)
    const before = byDay.get(shiftDay(day, -1))
    if (after == null || before == null || !dropped(before, after)) break
    days += 1
    day = shiftDay(day, -1)
  }
  return { days, fromDay: day, toDay: last, from: byDay.get(day)!, to: byDay.get(last)! }
}

const AUTH_REASON: Record<string, string> = {
  auth_expired: 'TikTok 投放授权过期了',
  missing_stores: '有店铺不在 TikTok 投放授权里',
}

export function activeBrakes(input: BrakeInput, caps: AiManagerCaps['brakes']): Brake[] {
  const out: Brake[] = []

  const hold = input.memory?.profitHold
  const streak = profitDownStreak({ dailyProfit: input.dailyProfit, today: input.today, resumedDay: input.memory?.profitResumedDay, maxLagDays: caps.staleDays })
  if (hold) out.push({ key: 'profit_down', scope: 'all', reason: hold.reason, needsUser: true })
  else if (streak && streak.days >= caps.profitDownDays) {
    out.push({ key: 'profit_down', scope: 'all', reason: `利润连跌 ${streak.days} 天（${shortDay(streak.fromDay)} ${money(streak.from)} → ${shortDay(streak.toDay)} ${money(streak.to)}），先全部停下等你看`, needsUser: true })
  }

  if (input.adIssue && input.adIssue !== 'stale') {
    const reason = AUTH_REASON[input.adIssue] || input.adIssue
    out.push({ key: 'ads_auth', scope: 'ads', reason: `${reason}${input.dataThrough ? `，投放数据到 ${shortDay(input.dataThrough)}` : ''}，投放先不自动改` })
  }

  if (!input.dataThrough) out.push({ key: 'ads_stale', scope: 'ads', reason: '现在有 0 天的投放数据，投放先不自动改' })
  else {
    // 昨天的数据在就是正常的，落后从昨天开始数
    const behind = dayNumber(input.today) - 1 - dayNumber(input.dataThrough)
    if (behind >= caps.staleDays) out.push({ key: 'ads_stale', scope: 'ads', reason: `投放数据只到 ${shortDay(input.dataThrough)}，落后 ${behind} 天，投放先不自动改` })
  }

  if (input.maxDailySpend > 0 && input.todaySpend !== null && input.todaySpend > input.maxDailySpend) {
    out.push({ key: 'ads_spend', scope: 'ads', reason: `今天已经花了 ${money(input.todaySpend)}，超过每天上限 ${money(input.maxDailySpend)}，投放今天不再自动改` })
  }

  for (const { key } of AI_MANAGER_TOOLS) {
    const fails = input.recentFailures[key] || 0
    if (fails > 0 && fails >= caps.failures) out.push({ key: `failures:${key}`, scope: key, reason: `「${toolLabel(key)}」连着失败 ${fails} 次，先停下来` })
  }
  return out
}

/** 这件事被哪条刹车拦住：先看全停，再看投放，再看这件事自己 */
export function brakeFor(brakes: Brake[], tool: AiManagerToolKey, area: AiManagerArea): Brake | null {
  return brakes.find((item) => item.scope === 'all')
    || (area === 'ads' ? brakes.find((item) => item.scope === 'ads') : undefined)
    || brakes.find((item) => item.scope === tool)
    || null
}

/** 算完刹车后存一次：利润连跌要一直踩住，直到你点恢复。没变化就原样返回 */
export function nextBrakeMemory(memory: BrakeMemory | null | undefined, brakes: Brake[], now: number): BrakeMemory {
  const current = memory || {}
  const profit = brakes.find((item) => item.key === 'profit_down')
  if (!profit || current.profitHold) return current
  return { ...current, profitHold: { at: now, reason: profit.reason } }
}

/** 你点了「恢复」：dailyProfit 传当时那份，已经看过的下跌以后不再算 */
export function resumeBrake(memory: BrakeMemory | null | undefined, key: string, input: { now: number; today: string; dailyProfit: DailyProfit[] }): BrakeMemory {
  const current = memory || {}
  if (key === 'profit_down') {
    const last = input.dailyProfit.filter((item) => item.day < input.today && item.profit !== null).map((item) => item.day).sort().pop()
    return { ...current, profitHold: null, profitResumedDay: last || shiftDay(input.today, -1) }
  }
  if (key.startsWith('failures:')) {
    const tool = key.slice('failures:'.length) as AiManagerToolKey
    return { ...current, failuresClearedAt: { ...current.failuresClearedAt, [tool]: input.now } }
  }
  // 数据、授权、花费：问题解决了自己会松开，点了也不能跳过
  return current
}

/** 每件事最近 24 小时里，从最后一次往回数连着失败了几次（做成一次就清零；还在做的、撤销的不算） */
export function recentFailureCounts(actions: AiManagerAction[], now: number, clearedAt: BrakeMemory['failuresClearedAt'] = {}): Partial<Record<AiManagerToolKey, number>> {
  const out: Partial<Record<AiManagerToolKey, number>> = {}
  const closed = new Set<AiManagerToolKey>()
  const recent = actions
    .filter((item) => item.by !== 'blocked' && (item.status === 'done' || item.status === 'failed') && item.at > now - FAILURE_WINDOW_MS && item.at > (clearedAt?.[item.tool] || 0))
    .sort((a, b) => b.at - a.at)
  for (const item of recent) {
    if (closed.has(item.tool)) continue
    if (item.status === 'done') closed.add(item.tool)
    else out[item.tool] = (out[item.tool] || 0) + 1
  }
  return out
}

/**
 * 投放数据完整到哪天。同步的时候当天还没过完，那天的数就是半截的：
 * 同步那天的前一天才算完整（凌晨 2 点前同步的再往前一天，越南比这边晚 1 小时，平台也要结算）。
 */
export function completeThrough(input: { dataThrough: string; today: string; syncedAt?: number | null }): string {
  if (!input.dataThrough) return ''
  const days = [input.dataThrough, shiftDay(input.today, -1)]
  if (input.syncedAt) days.push(shiftDay(aiManagerDayKey(input.syncedAt - 2 * HOUR), -1))
  return days.sort()[0]!
}

/**
 * 每天的利润，和店长别处同一个口径（computeProfit：填了成本的商品 成交额 × 毛利率 − 花费）。
 * 每个日历天一条；那天没数据、或在卖的商品都没填成本，就是 null，不当 0。
 */
export function dailyProfitSeries(input: {
  /** 每个商品每天的成交额和花费（productDaily 的结果） */
  rows: Array<{ productId: string; statDay: string; revenue: number; cost: number }>
  margins: Map<string, { marginRate: number; adFactor?: number }>
  /** 投放数据完整到哪天（completeThrough 的结果）；之后的天都是 null */
  through: string
  /** 从哪天到哪天，含两头 */
  from: string
  to: string
}): DailyProfit[] {
  const byDay = new Map<string, typeof input.rows>()
  for (const row of input.rows) byDay.set(row.statDay, [...(byDay.get(row.statDay) || []), row])
  const out: DailyProfit[] = []
  for (let day = input.from; day <= input.to; day = shiftDay(day, 1)) {
    const result = input.through && day <= input.through ? computeProfit({ rows: byDay.get(day) || [], margins: input.margins, names: new Map(), window: 'recent' }) : null
    out.push({ day, profit: result && (result.revenue || result.cost) ? result.value : null })
  }
  return out
}
