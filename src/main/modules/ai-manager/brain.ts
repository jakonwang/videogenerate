/**
 * AI 店长的大脑（一期）：一次对话，读目标、本月进度和候选清单，挑出今天该做的、排好先后，写三行简报。
 * 只能在候选里挑：返回里不认识的编号一律丢掉；止损和提醒不能被丢掉。大模型出错就按固定规则排。
 */
import { extractJsonObjectText } from '../clone/aiResponse'
import type { AiManagerBrief, AiManagerHighlightTag, AiManagerSettings, AiManagerStats } from '../../../shared/aiManager'
import type { ManagerCandidate } from './candidates'

export type CompleteFn = (input: { system: string; prompt: string }) => Promise<string>

const TAGS: AiManagerHighlightTag[] = ['loss', 'winner', 'content', 'publish', 'info']

function mustKeep(candidate: ManagerCandidate) {
  return candidate.tool === 'reminder' || candidate.tool === 'ads_stop_loss'
}

function tagOf(candidate: ManagerCandidate): AiManagerHighlightTag {
  if (candidate.key.startsWith('new_styles:')) return 'info'
  if (candidate.tool === 'reminder' || candidate.tool === 'ads_stop_loss') return 'loss'
  if (candidate.tool === 'ads_scale_up') return 'winner'
  if (candidate.tool === 'publish_drafts') return 'publish'
  if (candidate.payload.type === 'autopilot' && candidate.payload.proposal.kind === 'scale_winner') return 'winner'
  return 'content'
}

/** 不用大模型时的简报：数一数今天有什么事 */
export function ruleBrief(candidates: ManagerCandidate[], stats: AiManagerStats, settings: AiManagerSettings): AiManagerBrief {
  const losses = candidates.filter((item) => tagOf(item) === 'loss').length
  const content = candidates.filter((item) => item.tool === 'variants' || item.tool === 'clone_video').length
  const ads = candidates.filter((item) => item.area === 'ads' && item.tool !== 'reminder').length
  const parts = [
    losses ? `${losses} 件止损` : '',
    content ? `${content} 件补素材` : '',
    ads - Math.min(ads, losses) > 0 ? `${ads - Math.min(ads, losses)} 件投放调整` : '',
    candidates.some((item) => item.tool === 'publish_drafts') ? '1 件发布' : '',
  ].filter(Boolean)
  const issue = stats.adIssue?.kind === 'auth_expired'
    ? `TikTok 投放授权 ${stats.adIssue.since} 已过期，数据停在 ${stats.dataThrough || '—'}，请先到 GMV MAX 重新授权。`
    : stats.adIssue?.kind === 'missing_stores' ? `${(stats.adIssue.stores || []).slice(0, 4).join('、')} 的投放数据停在 ${stats.adIssue.since}，不在现在的 TikTok 授权里，合计没算它们；请到 GMV MAX 重新授权时把这些店也勾上。`
    : stats.adIssue?.kind === 'stale' ? `投放数据停在 ${stats.adIssue.since}，好几天没同步了，请到 GMV MAX 看看。` : ''
  const noData = issue || (stats.adSource === 'none'
    ? `本月还没有投放数据${stats.dataThrough ? `（最新到 ${stats.dataThrough}）` : ''}，先去 GMV MAX 同步。`
    : '')
  const pace = stats.plan?.status === 'behind' ? `目标进度落后 ${stats.plan.gapPct}%，每天要做到 ${stats.plan.basis === 'profit' ? `利润 ${stats.plan.dailyProfitNeeded}` : `GMV ${stats.plan.dailyGmvNeeded}`}。` : ''
  const goal = noData ? noData : pace ? pace : settings.goals.monthlyGmv > 0
    ? `本月投放 GMV ${Math.round(stats.adGmv)}，目标 ${Math.round(settings.goals.monthlyGmv)}（${Math.round((stats.adGmv / settings.goals.monthlyGmv) * 100)}%，时间过去 ${Math.round(stats.monthElapsed * 100)}%）。`
    : ''
  const summary = candidates.length ? `${goal}今天发现 ${candidates.length} 件事：${parts.join('、') || '其他'}。` : `${goal}今天没发现需要处理的事。`
  return { summary, highlights: candidates.slice(0, 3).map((item) => ({ tag: tagOf(item), text: `${item.title}：${item.reason}`.slice(0, 120) })) }
}

export async function planDay(input: {
  candidates: ManagerCandidate[]
  settings: AiManagerSettings
  stats: AiManagerStats
  /** 你最近拒绝过的事（标题） */
  rejected: string[]
  /** 每周复盘记住的经验 */
  lessons?: string[]
  complete: CompleteFn
}): Promise<{ brief: AiManagerBrief; picks: ManagerCandidate[] }> {
  const { candidates, settings, stats } = input
  if (!candidates.length) return { brief: ruleBrief(candidates, stats, settings), picks: [] }
  const system = [
    '你是一家 TikTok 小店的 AI 店长。老板给了目标，你每天看一遍数据，决定今天先做什么。',
    '只能从 candidates 里挑，用它们的 id，不能编新的事。',
    '优先级：先止损，再补疲劳素材、放大赚钱的，再发布；离月目标越远越要放大爆款，利润低的不要放大。',
    '老板最近拒绝过的同类事少提。lessons 是每周复盘记住的经验，排计划时照着做。',
    'kind 为 clone_video 是「照同品类的爆款视频从头复刻一条」：只在商品素材疲劳或卖得好要补素材、又有对得上的爆款参考时才有；一条要几十分钟、花点数，同一个商品 variants（照自己的素材出变体）能解决的优先 variants，clone_video 一天挑一两条就够。',
    'kind 以 creator_ 开头的是达人的事（审样品、催视频、要授权码、清理邀约组、发邀约、回消息）：投放成交大部分来自达人视频，都要选上，快到期的样品排前面。',
    'month.adSource 为 none 表示本月投放数据还没同步到（dataThrough 是最新日期），不要据此说成交为 0，要提醒先同步数据。',
    'month.plan 是目标拆解：status 为 behind 时优先放大爆款、补素材、上新，ahead 时不必加预算；gapPct 是落后的百分比。month.profit 是贡献利润，coverage 低说明很多商品没填成本。',
    'month.adIssue 不为空时（auth_expired 授权过期 / stale 数据停了 / missing_stores 有店没同步、合计不含这些店，不要说成下滑），简报第一句必须先说这件事和该怎么做；判断用 month.recent（最近 7 天）。',
    '只返回 JSON：{"summary":"两三句话的今日简报","highlights":[{"tag":"loss|winner|content|publish|info","text":"一句话，带数字"}],"picks":["c1","c3"]}',
    'highlights 最多 3 条；picks 按先后排序，不值得做的可以不选。全部用简体中文，不提系统内部名称。',
  ].join('\n')
  const prompt = JSON.stringify({
    goals: settings.goals,
    month: { adGmv: Math.round(stats.adGmv), adCost: Math.round(stats.adCost), roi: Number(stats.roi.toFixed(2)), elapsedPercent: Math.round(stats.monthElapsed * 100), tasksThisMonth: stats.tasksThisMonth, adSource: stats.adSource, dataThrough: stats.dataThrough, currency: stats.currency, recent: stats.recent, adIssue: stats.adIssue, plan: stats.plan, profit: stats.profit ? { value: stats.profit.value, coverage: Number(stats.profit.coverage.toFixed(2)), window: stats.profit.window } : null },
    rejectedRecently: input.rejected.slice(0, 20),
    lessons: (input.lessons || []).slice(0, 8),
    candidates: candidates.map((item) => ({ id: item.id, kind: item.tool, title: item.title, reason: item.reason, change: item.change })),
  })
  const raw = await input.complete({ system, prompt })
  const parsed = JSON.parse(extractJsonObjectText(raw))
  const byId = new Map(candidates.map((item) => [item.id, item]))
  const picked: ManagerCandidate[] = []
  for (const id of Array.isArray(parsed?.picks) ? parsed.picks : []) {
    const item = byId.get(String(id))
    if (item && !picked.includes(item)) picked.push(item)
  }
  // 止损和提醒不能被漏掉：没选上的按原顺序放到最前面
  const kept = candidates.filter((item) => mustKeep(item) && !picked.includes(item))
  // 达人的事是程序按规则算好的（样品到期就作废）：AI 可以排先后，不能丢；Claude 派的活也一样
  const creators = candidates.filter((item) => (item.area === 'creators' || item.fromClaude) && !picked.includes(item))
  const picks = [...kept, ...picked, ...creators]
  const summary = String(parsed?.summary || '').trim().slice(0, 400)
  const highlights = (Array.isArray(parsed?.highlights) ? parsed.highlights : [])
    .map((item: any) => ({ tag: TAGS.includes(item?.tag) ? item.tag : 'info', text: String(item?.text || '').trim().slice(0, 160) }))
    .filter((item: { text: string }) => item.text)
    .slice(0, 3)
  if (!summary) throw new Error('AI 没有写简报')
  return { brief: { summary, highlights }, picks }
}
