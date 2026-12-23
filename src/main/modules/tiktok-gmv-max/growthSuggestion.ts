/**
 * 三种计划层面的建议（纯函数，只存成待批准，不会自己改投放）：
 *   1. 改回去：软件放量后花得更多、ROI 却跌破保本线
 *   2. 小步降目标 ROI：预算花不出去，但 ROI 明显高于真实保本线
 *   3. 加预算：预算基本花满，ROI 高于真实保本线
 * 保本线用结算口径的（settlementBreakEven.ts）；算不出的一律不放量。
 */
import { createHash } from 'node:crypto'
import { shiftDate } from './diagnosis'
import type { CampaignBreakEven } from './settlementBreakEven'
import type { GmvMaxCampaign, GmvMaxPolicy, GmvMaxProfitGuard, GmvMaxRecommendation } from './types'

const DAY_MS = 86_400_000
/** 目标 ROI 一次最多降一成，降完也不低于保本线的 1.15 倍 */
export const ROI_STEP = 0.1
export const TARGET_FLOOR = 1.15
/** 7 天实际 ROI 至少是保本线的这么多倍才放量 */
const LOWER_ROI_MARGIN = 1.2
const RAISE_BUDGET_MARGIN = 1.15
const RECENT_MARGIN = 1.1
const UNDERSPENT = 0.5
const SPENT_OUT = 0.8
const BUDGET_STEP = 0.2
const MIN_ORDERS = 20
const COOLDOWN_DAYS = 3
/** 主要的款库存撑不过这么多天（一般到货要 10 天），先补货，不劝放量 */
const MIN_STOCK_DAYS = 10
/** 按结算算只差一点的不劝停计划；和店长自动停计划的线（adGuard 的 PAUSE_MARGIN）一样 */
export const PAUSE_BELOW = 0.9
const REVERT_WINDOW_DAYS = 14
const REVERT_MIN_ORDERS = 10

export const REASON_LOWER_ROI = 'Budget is barely used while ROI is well above the settlement break-even; lower the target ROI one step.'
export const REASON_RAISE_BUDGET = 'The budget is almost used up and ROI is above the settlement break-even; raise the budget.'
export const REASON_REVERT = 'Spend went up after the last change but ROI fell below break-even; change it back.'

export type GrowthDay = { date: string; cost: number; revenue: number; orders: number; utilization: number }

/** TikTok 返回的「最后修改时间」是 UTC；在 TikTok 后台手动改的也算在里面 */
export function remoteModifiedAt(raw: Record<string, any> | undefined) {
  const text = String(raw?.campaign?.modify_time || raw?.modify_time || '')
  const at = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text) ? Date.parse(`${text.replace(' ', 'T')}Z`) : Number.NaN
  return Number.isFinite(at) ? at : 0
}

/** 3 天低于保本就算亏；3 天不到 20 单的，近 7 天也低于保本才算，免得几单的波动就喊亏钱 */
export function surelyLosing(line: number, three: { cost: number; revenue: number; orders: number }, week?: { cost: number; revenue: number }) {
  if (!(line > 0) || !(three.cost > 0) || three.revenue / three.cost >= line) return false
  return three.orders >= MIN_ORDERS || !week || !(week.cost > 0) || week.revenue / week.cost < line
}

/** 占这个计划两成以上成交的款，有一款快断货就算 */
export function shortOfStock(shares: Array<{ productId: string; revenue: number }>, stockDays: Map<string, number>) {
  const all = shares.reduce((sum, item) => sum + Math.max(0, item.revenue), 0)
  return all > 0 && shares.some((item) => item.revenue >= all * 0.2 && (stockDays.get(item.productId) ?? Infinity) < MIN_STOCK_DAYS)
}

const ceil1 = (value: number) => Math.ceil(value * 10 - 1e-6) / 10
const total = (days: GrowthDay[], pick: (day: GrowthDay) => number) => days.reduce((sum, day) => sum + pick(day), 0)
const roiOf = (days: GrowthDay[]) => { const cost = total(days, (day) => day.cost); return cost > 0 ? total(days, (day) => day.revenue) / cost : 0 }

export function growthSuggestion(input: {
  campaign: GmvMaxCampaign
  policy: Pick<GmvMaxPolicy, 'preset'>
  profitGuard?: GmvMaxProfitGuard
  /** 只放完整的天 */
  days: GrowthDay[]
  /** 店铺当地的今天 */
  today: string
  breakEven: CampaignBreakEven
  /** 主要的款快断货了：不放量（改回去照常） */
  shortStock?: boolean
  /** 软件原来的保本线，只在真实线算不出时用来判断要不要改回去 */
  fallbackBreakEven?: number
  /** 这个计划的全部建议记录 */
  history: GmvMaxRecommendation[]
  /** 某个时间在店铺当地是哪天 */
  localDate: (at: number) => string
  lastChangeAt: number
  now: number
}): GmvMaxRecommendation | null {
  const { campaign, now } = input
  const budget = Number(campaign.budget)
  const target = Number(campaign.roasBid)
  if (!(budget > 0) || !(target > 0) || !/ENABLE|ACTIVE/i.test(campaign.operationStatus || '')) return null
  // 开关是开的，但 TikTok 说它实际停着：先不动
  if ((campaign.raw as Record<string, any> | undefined)?.campaign?.secondary_status === 'CAMPAIGN_STATUS_DISABLE') return null
  const yesterday = shiftDate(input.today, -1)
  const days = [...input.days].filter((day) => day.date < input.today).sort((a, b) => a.date.localeCompare(b.date))
  // 昨天的数还没到就先不提
  if (days.at(-1)?.date !== yesterday) return null
  const make = (patch: { type: 'budget' | 'roi'; kind: GmvMaxRecommendation['kind']; budget?: string; roi?: string; reason: string; window: GrowthDay[]; payload?: Record<string, unknown> }): GmvMaxRecommendation => {
    const proposedBudget = patch.budget ?? campaign.budget
    const proposedRoasBid = patch.roi ?? campaign.roasBid
    const key = createHash('sha256').update([campaign.id, 'growth', patch.type, patch.kind, yesterday, proposedBudget, proposedRoasBid].join(':')).digest('hex')
    return {
      id: key.slice(0, 32), campaignId: campaign.id, bindingId: campaign.bindingId, kind: patch.kind, actionType: patch.type,
      status: 'pending', risk: 'low', preset: input.policy.preset,
      currentBudget: campaign.budget, proposedBudget, currentRoasBid: campaign.roasBid, proposedRoasBid,
      reason: patch.reason, profitGuard: input.profitGuard,
      actionPayload: { budget: proposedBudget, roasBid: proposedRoasBid, ...patch.payload },
      rollbackPayload: { budget: campaign.budget, roasBid: campaign.roasBid },
      reversible: true, shadow: true, autoExecutable: false,
      evidence: {
        startDate: patch.window[0]!.date, endDate: yesterday, metricIds: [], consecutiveDays: patch.window.length,
        totalOrders: String(total(patch.window, (day) => day.orders)), averageRoi: roiOf(patch.window).toFixed(4),
        averageBudgetUtilization: (total(patch.window, (day) => day.utilization) / patch.window.length).toFixed(4),
        targetRoi: campaign.roasBid, dataFreshness: 'complete',
        settlementBreakEven: input.breakEven.roi ? input.breakEven.roi.toFixed(4) : undefined, settlementCoverage: Number(input.breakEven.coverage.toFixed(4)),
      },
      idempotencyKey: key, createdAt: now, updatedAt: now,
    }
  }

  const breakEven = input.breakEven.roi
  const reverted = revert()
  if (reverted) return reverted
  if (!breakEven || input.shortStock || now - input.lastChangeAt < COOLDOWN_DAYS * DAY_MS) return null
  const week = days.filter((day) => day.date >= shiftDate(input.today, -7))
  if (week.length < 7 || total(week, (day) => day.orders) < MIN_ORDERS) return null
  const roi = roiOf(week)
  if (roiOf(week.slice(-3)) < breakEven * RECENT_MARGIN) return null
  const used = total(week, (day) => day.utilization) / week.length
  if (used < UNDERSPENT && roi >= breakEven * LOWER_ROI_MARGIN) {
    const next = ceil1(Math.max(target * (1 - ROI_STEP), breakEven * TARGET_FLOOR))
    return next < target ? make({ type: 'roi', kind: 'scale_up', roi: String(next), reason: REASON_LOWER_ROI, window: week }) : null
  }
  if (used >= SPENT_OUT && roi >= breakEven * RAISE_BUDGET_MARGIN) {
    const raised = budget * (1 + BUDGET_STEP)
    return make({ type: 'budget', kind: 'scale_up', budget: String(budget >= 1000 ? Math.floor(raised) : Math.floor(raised * 100) / 100), reason: REASON_RAISE_BUDGET, window: week })
  }
  return null

  function revert(): GmvMaxRecommendation | null {
    const line = breakEven || input.fallbackBreakEven || 0
    const last = input.history
      .filter((item) => item.status === 'executed' && ['budget', 'roi'].includes(item.actionType || 'budget') && item.executedAt && now - item.executedAt < REVERT_WINDOW_DAYS * DAY_MS)
      .sort((a, b) => b.executedAt! - a.executedAt!)[0]
    // 只管最近一次，而且真的是放量（加了预算或降了目标 ROI；撤销记录会沿用原来的 kind，不能拿它判断）；现在的值已经不是那次改的就不动
    const loosened = Boolean(last) && (Number(last!.proposedBudget) > Number(last!.currentBudget) || Number(last!.proposedRoasBid) < Number(last!.currentRoasBid))
    if (!(line > 0) || !last || !loosened || Number(last.proposedBudget) !== budget || Number(last.proposedRoasBid) !== target) return null
    const changed = input.localDate(last.executedAt!)
    const after = days.filter((day) => day.date > changed)
    const before = days.filter((day) => day.date < changed && day.date >= shiftDate(changed, -7))
    if (after.length < 3 || !before.length || total(after, (day) => day.orders) < REVERT_MIN_ORDERS) return null
    const more = total(after, (day) => day.cost) / after.length > total(before, (day) => day.cost) / before.length * 1.1
    if (!more || roiOf(after) >= line) return null
    const budgetChanged = Number(last.currentBudget) !== Number(last.proposedBudget)
    return make({ type: budgetChanged ? 'budget' : 'roi', kind: 'scale_down', budget: last.currentBudget, roi: last.currentRoasBid, reason: REASON_REVERT, window: after, payload: { revertOf: last.id } })
  }
}
