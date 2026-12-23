/**
 * AI 店长的每周复盘和对话（二期）。
 *
 * 复盘：数一数上周店长做了什么、你批准/拒绝了什么、哪些失败了，再对比投放前后两周，
 * 让大模型写总结和「记住的经验」；经验以后每天排计划都会参考。大模型出错就按规则写一份。
 * 对话：只回答问题，不做任何事；回答依据店长手里的数据（目标、本月数、简报、待批准、做过的事、经验）。
 */
import { extractJsonObjectText } from '../clone/aiResponse'
import { aiManagerDayKey, type AiManagerAction, type AiManagerChatMessage, type AiManagerDigestLine, type AiManagerProposal, type AiManagerReview, type AiManagerSettings, type AiManagerState } from '../../../shared/aiManager'
import type { Brake, DailyProfit } from './brakes'
import type { CompleteFn } from './brain'
import { shiftDay } from './insights'
import { hideVideoIds, videoWork } from '../../../shared/managerProblem'
import { chatOf, failureAlerts, replyChats, toolLabel } from './watch'

export type ReviewInput = {
  week: string
  actions: AiManagerAction[]
  skipped: Array<{ title: string; at: number }>
  ads: { gmv: number; cost: number; prevGmv: number; prevCost: number; currency: string }
  previousLessons: string[]
  settings: AiManagerSettings
}

const MAX_LESSONS = 8
const roi = (gmv: number, cost: number) => (cost > 0 ? Number((gmv / cost).toFixed(2)) : 0)
const pct = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : 0)

export function reviewNumbers(input: ReviewInput): AiManagerReview['numbers'] {
  const work = input.actions.filter((item) => item.by !== 'blocked')
  return {
    done: work.filter((item) => item.by === 'auto' && item.status !== 'failed').length,
    approved: work.filter((item) => item.by === 'approved' && item.status !== 'failed').length,
    skipped: input.skipped.length,
    failed: work.filter((item) => item.status === 'failed').length,
    blocked: input.actions.filter((item) => item.by === 'blocked').length,
    adGmv: input.ads.gmv,
    adCost: input.ads.cost,
    prevAdGmv: input.ads.prevGmv,
    prevAdCost: input.ads.prevCost,
    currency: input.ads.currency,
  }
}

/** 不用大模型时的复盘 */
export function ruleReview(input: ReviewInput): Omit<AiManagerReview, 'id' | 'at' | 'usedAi' | 'aiError'> {
  const n = reviewNumbers(input)
  const wins: string[] = []
  const problems: string[] = []
  if (n.adGmv && n.prevAdGmv) {
    const change = pct(n.adGmv, n.prevAdGmv)
    ;(change >= 0 ? wins : problems).push(`投放 GMV ${change >= 0 ? '涨' : '跌'}了 ${Math.abs(change)}%，ROI ${roi(n.prevAdGmv, n.prevAdCost)} → ${roi(n.adGmv, n.adCost)}`)
  }
  if (n.done + n.approved) wins.push(`店长做成了 ${n.done + n.approved} 件事（自动 ${n.done}，你批准 ${n.approved}）`)
  if (n.failed) problems.push(`${n.failed} 件事没做成，去「做过的事」看原因`)
  const byTool = new Map<string, number>()
  for (const item of input.actions.filter((entry) => entry.status === 'failed')) byTool.set(item.tool, (byTool.get(item.tool) || 0) + 1)
  const lessons = [...input.previousLessons]
  if (n.skipped >= 3) lessons.unshift(`上周你拒绝了 ${n.skipped} 件事，同类建议要少提，理由要更充分`)
  for (const [tool, count] of byTool) if (count >= 2) lessons.unshift(`「${toolLabel(tool as AiManagerAction['tool'])}」上周失败 ${count} 次，先查原因再做`)
  return {
    week: input.week,
    summary: `上周店长做成 ${n.done + n.approved} 件事，你拒绝 ${n.skipped} 件，失败 ${n.failed} 件，护栏拦下 ${n.blocked} 件。${n.adGmv ? `投放 GMV ${Math.round(n.adGmv).toLocaleString()} ${input.ads.currency}，ROI ${roi(n.adGmv, n.adCost)}。` : '上周没有投放数据。'}`,
    wins,
    problems,
    lessons: [...new Set(lessons)].slice(0, MAX_LESSONS),
    nextWeek: n.failed ? ['先把失败的事处理掉'] : [],
    numbers: n,
  }
}

export async function aiReview(input: ReviewInput, complete: CompleteFn): Promise<Omit<AiManagerReview, 'id' | 'at' | 'usedAi' | 'aiError'>> {
  const n = reviewNumbers(input)
  const system = [
    '你是一家 TikTok 小店的 AI 店长，现在做上周复盘。',
    '根据数据写：summary（三四句话）、wins（做得好的，带数字）、problems（问题，带数字）、lessons（以后排计划要记住的经验，每条一句话、能直接照着做）、nextWeek（下周先做的两三件事）。',
    '老板拒绝过的事说明他不认同，要从中总结经验。之前的经验还成立的保留，过时的去掉，lessons 最多 8 条。',
    '只返回 JSON：{"summary":"","wins":[],"problems":[],"lessons":[],"nextWeek":[]}。全部用简体中文，不提系统内部名称。',
  ].join('\n')
  const prompt = JSON.stringify({
    goals: input.settings.goals,
    numbers: { ...n, roi: roi(n.adGmv, n.adCost), prevRoi: roi(n.prevAdGmv, n.prevAdCost), currency: input.ads.currency },
    actions: input.actions.slice(0, 60).map((item) => ({ what: item.title, tool: item.tool, by: item.by, status: item.status, result: item.result, why: item.reason })),
    rejectedByOwner: input.skipped.slice(0, 30).map((item) => item.title),
    previousLessons: input.previousLessons,
  })
  const parsed = JSON.parse(extractJsonObjectText(await complete({ system, prompt })))
  const list = (value: unknown, max: number) => (Array.isArray(value) ? value.map((item) => String(item || '').trim().slice(0, 160)).filter(Boolean).slice(0, max) : [])
  const summary = String(parsed?.summary || '').trim().slice(0, 600)
  if (!summary) throw new Error('AI 没有写复盘')
  return { week: input.week, summary, wins: list(parsed.wins, 5), problems: list(parsed.problems, 5), lessons: list(parsed.lessons, MAX_LESSONS), nextWeek: list(parsed.nextWeek, 4), numbers: n }
}

/** 问店长：只回答，不做事 */
export async function answerQuestion(input: { question: string; history: AiManagerChatMessage[]; state: Omit<AiManagerState, 'chat' | 'asking'> }, complete: CompleteFn) {
  const { state } = input
  const system = [
    '你是一家 TikTok 小店的 AI 店长，老板在问你问题。',
    '只根据下面给的店铺数据回答，数据里没有的就直说不知道、建议去哪里看，不要编数字。',
    '你在对话里不能直接做事；老板要你做什么，告诉他去「待批准」同意，或在设置里调整权限。',
    '回答简短直接，先给结论再给理由，用简体中文，不提系统内部名称和字段名。',
  ].join('\n')
  const context = {
    goals: state.settings.goals,
    mode: state.settings.mode,
    month: { adGmv: Math.round(state.stats.adGmv), adCost: Math.round(state.stats.adCost), roi: Number(state.stats.roi.toFixed(2)), currency: state.stats.currency, dataThrough: state.stats.dataThrough, dataIssue: state.stats.adIssue, last7Days: state.stats.recent, tasksThisMonth: state.stats.tasksThisMonth },
    todayBrief: state.latestRun?.brief,
    todayProduction: state.settings.production.enabled ? state.production && { done: state.production.done, running: state.production.running, failed: state.production.failed, target: state.production.target, stoppedBecause: state.production.hold?.reason } : undefined,
    pending: state.pending.filter((item) => item.status === 'pending').map((item) => ({ what: item.title, why: item.reason, waiting: item.waitReason })),
    recentActions: state.actions.slice(0, 25).map((item) => ({ at: new Date(item.at).toISOString().slice(0, 16), what: item.title, by: item.by, status: item.status, result: item.result })),
    alerts: state.alerts.map((item) => `${item.title}：${item.detail}`),
    pausedTools: Object.keys(state.paused),
    lessons: state.lessons,
    lastReview: state.latestReview ? { week: state.latestReview.week, summary: state.latestReview.summary } : null,
    permissions: state.settings.permissions,
    limits: state.settings.limits,
  }
  const history = input.history.slice(-8).map((item) => `${item.role === 'user' ? '老板' : '店长'}：${item.text}`).join('\n')
  const prompt = `店铺数据：${JSON.stringify(context)}\n\n${history ? `之前的对话：\n${history}\n\n` : ''}老板现在问：${input.question}`
  const text = String(await complete({ system, prompt })).trim()
  if (!text) throw new Error('店长没有回答')
  return text.slice(0, 2000)
}

/* ------------------------------------------------------------------ 每日简报的三段 */

export type DailyDigest = Record<'done' | 'profit' | 'todo', AiManagerDigestLine[]>

const DIGEST_MAX = 3
const amountText = (value: number, currency: string) => `${Math.round(value).toLocaleString('en-US')}${currency ? ` ${currency}` : ''}`
/** 最多 3 条；还有更多就在最后一条后面说一声 */
function digestList(items: AiManagerDigestLine[], empty: string, max = DIGEST_MAX): AiManagerDigestLine[] {
  const all = [...new Map(items.filter(Boolean).map((item) => [JSON.stringify(item), item])).values()]
  if (!all.length) return [empty]
  const shown = all.slice(0, max)
  const last = shown[max - 1]
  if (last && all.length > max) shown[max - 1] = { ...(typeof last === 'string' ? { text: last } : last), more: all.length - max }
  return shown
}

/** 今天做的事：没做成的和「要注意」同一套合并、后来做成了就不算；回消息合成一句 */
function doneLines(today: AiManagerAction[], all: AiManagerAction[], now: number, productOf?: (key: string) => string | undefined): AiManagerDigestLine[] {
  const work = (item: AiManagerAction): Exclude<AiManagerDigestLine, string> => {
    const chats = item.tool === 'creator_reply' && item.key ? new Set(replyChats(item.key)).size : 0
    return chats ? { key: 'reply', values: { count: chats } } : videoWork(item, productOf) || { text: hideVideoIds(item.title) }
  }
  const failed = failureAlerts(today, now, all).map((alert): AiManagerDigestLine => {
    const first = today.find((item) => item.id === alert.items![0])!
    const count = alert.items!.length
    return count > 1 ? { problem: alert.problem || { key: '', count, tool: first.tool } } : { lead: 'failed', ...work(first) }
  })
  const answered = new Set<string>()
  const rest: AiManagerDigestLine[] = []
  let replyAt = -1
  for (const item of [...today].sort((a, b) => b.at - a.at)) {
    if (item.status === 'failed') continue
    if (item.status === 'running' || item.status === 'undone') { rest.push({ lead: item.status, ...work(item) }); continue }
    const chats = item.tool === 'creator_reply' && item.key ? replyChats(item.key) : []
    if (!chats.length) { rest.push(work(item)); continue }
    const unsent = new Set((item.unsent || []).map(chatOf))
    for (const id of chats) if (!unsent.has(id)) answered.add(id)
    if (replyAt < 0) replyAt = rest.length
  }
  if (answered.size) rest.splice(replyAt, 0, { key: 'replied', values: { count: answered.size } })
  return [...failed, ...rest]
}

/** 「今天做了什么 / 利润怎样 / 要你处理什么」：每段最多 3 条，没有就说没有。全是程序拼的，不调大模型 */
export function dailyDigest(input: {
  today: string
  /** 今天做的事按时间新的在前；别的日子的会自动去掉 */
  actions: AiManagerAction[]
  /** 全部做过的事（含每天出片），看没做成的后来好了没有；不给就只看 actions */
  allActions?: AiManagerAction[]
  now: number
  /** 这件事是给哪一款做的（款号）；标题里只有视频编号时用 */
  productOf?: (key: string) => string | undefined
  /** dailyProfitSeries 的结果，最好带近 14 天 */
  dailyProfit: DailyProfit[]
  /** 「今天出片 12/50」：每天出片合成一句，不一条条列 */
  production?: string
  productionHold?: string
  /** 填上真实大小才能接着出片的款 */
  needSize?: Array<{ productId: string; name: string }>
  /** 退货、取消明显高的款：点了去看是哪个规格、哪个渠道 */
  afterSales?: Array<{ text: string; route: string }>
  currency: string
  brakes: Brake[]
  /** 断网、掉登录、硬盘满这类：每件都列出来，不收进「还有几条」 */
  needs?: AiManagerDigestLine[]
  pending: Array<Pick<AiManagerProposal, 'title' | 'status'> & { key?: string }>
}): DailyDigest {
  const today = input.actions.filter((item) => aiManagerDayKey(item.at) === input.today && item.by !== 'blocked')
  const done = doneLines(today, input.allActions || input.actions, input.now, input.productOf)

  const past = input.dailyProfit.filter((item) => item.day < input.today).sort((a, b) => a.day.localeCompare(b.day))
  const known = past.filter((item): item is { day: string; profit: number } => item.profit !== null)
  const last = known[known.length - 1]
  const profit: string[] = []
  if (last) {
    const yesterday = shiftDay(input.today, -1)
    const name = last.day === yesterday ? '昨天' : `${last.day.slice(5).replace('-', '/')}（最近有数的一天）`
    const before = past.find((item) => item.day === shiftDay(last.day, -1))?.profit
    const change = before == null ? '' : last.profit === before ? '，和前一天一样' : `，比前一天${last.profit > before ? '多' : '少'} ${amountText(Math.abs(last.profit - before), input.currency)}`
    profit.push(`${name}${last.profit < 0 ? '亏' : '赚'} ${amountText(Math.abs(last.profit), input.currency)}${change}`)
    const week = known.filter((item) => item.day > shiftDay(last.day, -7))
    if (week.length > 1) profit.push(`最近 7 天${week.length < 7 ? `有数的 ${week.length} 天` : ''}一共${week.reduce((sum, item) => sum + item.profit, 0) < 0 ? '亏' : '赚'} ${amountText(Math.abs(week.reduce((sum, item) => sum + item.profit, 0)), input.currency)}`)
  }

  const waiting = input.pending.filter((item) => item.status === 'pending')
  const needs = input.needs || []
  const todo: AiManagerDigestLine[] = [...needs, ...(input.productionHold ? [`出片先停着：${input.productionHold}`] : []), ...(input.needSize?.length ? [{ key: 'needSize', links: input.needSize.map((item) => ({ text: item.name || item.productId, route: `/products/${item.productId}?fill=size` })) }] : []), ...(input.afterSales?.length ? [{ key: 'afterSales', links: input.afterSales }] : []), ...input.brakes.map((item) => `${item.reason}${item.needsUser ? '，看过后点「恢复」' : ''}`), ...waiting.map((item): AiManagerDigestLine => ({ lead: 'waiting', ...(videoWork(item, input.productOf) || { text: hideVideoIds(item.title) }) }))]
  return {
    done: digestList([input.production || '', ...done], '今天还没做什么'),
    profit: digestList(profit, '利润还算不出来：投放数据没到，或商品没填成本'),
    todo: digestList(todo, '没有要你处理的', needs.length + DIGEST_MAX),
  }
}
