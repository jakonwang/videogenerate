/**
 * AI 店长的每周复盘和对话（二期）。
 *
 * 复盘：数一数上周店长做了什么、你批准/拒绝了什么、哪些失败了，再对比投放前后两周，
 * 让大模型写总结和「记住的经验」；经验以后每天排计划都会参考。大模型出错就按规则写一份。
 * 对话：只回答问题，不做任何事；回答依据店长手里的数据（目标、本月数、简报、待批准、做过的事、经验）。
 */
import { extractJsonObjectText } from '../clone/aiResponse'
import type { AiManagerAction, AiManagerChatMessage, AiManagerReview, AiManagerSettings, AiManagerState } from '../../../shared/aiManager'
import type { CompleteFn } from './brain'
import { toolLabel } from './watch'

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
