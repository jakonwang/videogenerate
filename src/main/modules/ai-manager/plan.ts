/**
 * AI 店长三期：利润、目标拆解、逐步放权。全是程序算，不调大模型。
 *
 * - 利润：按 TikTok 商品加总素材日报，乘上 GMV MAX 里填的利润率，减去花费。没填成本的商品不算进来，
 *   而是列成「在花钱但没填成本」，提醒你去补。
 * - 目标拆解：剩下的目标 ÷ 剩余天数 = 每天要做到多少；按最近 7 天的 ROI 推出每天要花多少，
 *   按最近 7 天「每条新素材带来多少成交」推出每天要出几条新素材。
 * - 逐步放权：某件事最近 14 天你批准了 5 次以上，没拒绝、没撤销、没失败，就建议改成自己做。
 */
import type { AiManagerAction, AiManagerDelegationTip, AiManagerGoalPlan, AiManagerProfit, AiManagerSettings, AiManagerToolKey } from '../../../shared/aiManager'

const DAY = 86_400_000
export const DELEGATE_MIN_APPROVALS = 5
const DELEGATE_WINDOW = 14 * DAY

/** 利润：rows 是按 TikTok 商品加总的成交额和花费；margins 是有成本的商品的利润率 */
export function computeProfit(input: {
  rows: Array<{ productId: string; revenue: number; cost: number }>
  margins: Map<string, { marginRate: number; adFactor?: number }>
  names: Map<string, string>
  window: AiManagerProfit['window']
}): AiManagerProfit | null {
  const rows = input.rows.filter((row) => row.revenue > 0 || row.cost > 0)
  if (!rows.length) return null
  let value = 0
  let revenue = 0
  let cost = 0
  let total = 0
  let totalCost = 0
  let goodsCost = 0
  const missing: AiManagerProfit['missingCost'] = []
  for (const row of rows) {
    total += row.revenue
    totalCost += row.cost
    const margin = input.margins.get(row.productId)
    if (!margin) {
      if (row.cost > 0) missing.push({ productId: row.productId, name: input.names.get(row.productId) || row.productId, cost: row.cost, revenue: row.revenue })
      continue
    }
    // 毛利率已经除过实际扣款倍数，金额要乘回来
    const adFactor = margin.adFactor || 1
    value += (row.revenue * margin.marginRate - row.cost) * adFactor
    goodsCost += row.revenue * (1 - margin.marginRate * adFactor)
    revenue += row.revenue
    cost += row.cost
  }
  return {
    value: Math.round(value),
    revenue: Math.round(revenue),
    cost: Math.round(cost),
    coverage: total > 0 ? revenue / total : 0,
    missingCost: missing.sort((a, b) => b.cost - a.cost).slice(0, 8),
    window: input.window,
    totalRevenue: Math.round(total),
    totalCost: Math.round(totalCost),
    goodsCost: Math.round(goodsCost),
  }
}

/** 目标拆解 */
export function computeGoalPlan(input: {
  settings: AiManagerSettings
  /** 本月已做到的 GMV、利润（利润算不出时为 null） */
  monthGmv: number
  monthProfit: number | null
  /** 最近 7 天合计 */
  recent: { gmv: number; cost: number; profit: number | null; days: number } | null
  /** 最近 7 天店长做成的新素材任务数 */
  recentCreatives: number
  now: number
}): AiManagerGoalPlan | null {
  const { goals } = input.settings
  const basis: AiManagerGoalPlan['basis'] | null = goals.monthlyProfit > 0 && input.monthProfit !== null ? 'profit' : goals.monthlyGmv > 0 ? 'gmv' : null
  if (!basis) return null
  const d = new Date(input.now)
  const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  const daysLeft = Math.max(1, daysInMonth - d.getDate() + 1)
  const goal = basis === 'profit' ? goals.monthlyProfit : goals.monthlyGmv
  const done = basis === 'profit' ? input.monthProfit || 0 : input.monthGmv
  const days = Math.max(1, input.recent?.days || 7)
  const dailyGmvNow = (input.recent?.gmv || 0) / days
  const dailySpendNow = (input.recent?.cost || 0) / days
  const dailyProfitNow = input.recent?.profit != null ? input.recent.profit / days : 0
  const roi = dailySpendNow > 0 ? dailyGmvNow / dailySpendNow : 0
  const remaining = Math.max(0, goal - done)
  // 利润目标：每天要的利润 → 按最近的「利润 / 成交额」比换成每天要的 GMV
  const profitPerGmv = dailyGmvNow > 0 && input.recent?.profit != null ? dailyProfitNow / dailyGmvNow : 0
  const dailyProfitNeeded = basis === 'profit' ? remaining / daysLeft : 0
  const dailyGmvNeeded = basis === 'profit' ? (profitPerGmv > 0 ? dailyProfitNeeded / profitPerGmv : 0) : remaining / daysLeft
  const dailySpendNeeded = roi > 0 ? dailyGmvNeeded / roi : 0
  const dailyCreativesNow = input.recentCreatives / days
  // 每条新素材带来多少成交：没数据时按每天至少 1 条算
  const gmvPerCreative = dailyCreativesNow > 0 && dailyGmvNow > 0 ? dailyGmvNow / dailyCreativesNow : 0
  const dailyCreativesNeeded = gmvPerCreative > 0 ? Math.ceil(dailyGmvNeeded / gmvPerCreative) : remaining > 0 ? 1 : 0
  const needed = basis === 'profit' ? dailyProfitNeeded : dailyGmvNeeded
  const now = basis === 'profit' ? dailyProfitNow : dailyGmvNow
  const hasData = dailyGmvNow > 0 || dailySpendNow > 0
  const gapPct = needed > 0 && hasData ? Math.round(((needed - now) / needed) * 100) : 0
  const status: AiManagerGoalPlan['status'] = !hasData ? 'no_data' : remaining <= 0 || gapPct <= -10 ? 'ahead' : gapPct <= 10 ? 'on_track' : 'behind'
  const round = (value: number) => Math.round(value)
  return {
    basis, goal, done: round(done), daysLeft,
    dailyGmvNeeded: round(dailyGmvNeeded), dailySpendNeeded: round(dailySpendNeeded), dailyProfitNeeded: round(dailyProfitNeeded),
    dailyGmvNow: round(dailyGmvNow), dailySpendNow: round(dailySpendNow), dailyProfitNow: round(dailyProfitNow),
    roi: Number(roi.toFixed(2)),
    dailyCreativesNeeded, dailyCreativesNow: Number(dailyCreativesNow.toFixed(1)),
    gapPct, status,
  }
}

/** 逐步放权：一直被你批准、从没拒绝 / 撤销 / 失败的事 */
export function delegationTips(input: {
  actions: AiManagerAction[]
  skipped: Array<{ key: string; at: number }>
  skippedTools: Map<string, AiManagerToolKey>
  settings: AiManagerSettings
  dismissed: Partial<Record<AiManagerToolKey, number>>
  now: number
}): AiManagerDelegationTip[] {
  const since = input.now - DELEGATE_WINDOW
  const tips: AiManagerDelegationTip[] = []
  for (const tool of Object.keys(input.settings.permissions) as AiManagerToolKey[]) {
    if (input.settings.permissions[tool] !== 'approve') continue
    if ((input.dismissed[tool] || 0) > input.now - 30 * DAY) continue
    const recent = input.actions.filter((item) => item.tool === tool && item.at >= since && item.by !== 'blocked')
    const approvals = recent.filter((item) => item.by === 'approved' && item.status === 'done').length
    const bad = recent.some((item) => item.status === 'failed' || item.status === 'undone')
    const rejected = input.skipped.some((item) => item.at >= since && input.skippedTools.get(item.key) === tool)
    if (approvals >= DELEGATE_MIN_APPROVALS && !bad && !rejected) tips.push({ tool, approvals })
  }
  return tips
}
