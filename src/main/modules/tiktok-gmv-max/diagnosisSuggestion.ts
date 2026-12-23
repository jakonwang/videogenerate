/**
 * 把「今天要处理」的诊断变成一条能执行的建议（纯函数，只存成待处理，不会自己改投放）。
 * 老的推荐规则只看预算：预算用到 80% 才建议加，默认档位又从不动目标 ROI。
 * 实际多数计划预算只用掉百分之几，管用的是目标 ROI，所以这里按诊断补上。
 */
import { createHash } from 'node:crypto'
import type { CampaignDiagnosis } from './diagnosis'
import type { GmvMaxCampaign, GmvMaxPolicy, GmvMaxProfitGuard, GmvMaxRecommendation } from './types'

/** 目标 ROI 只留一位小数，往保守（高）的方向取 */
const roiUp = (value: number) => Math.ceil(value * 10 - 1e-6) / 10

export function suggestionFromDiagnosis(input: {
  campaign: GmvMaxCampaign
  diagnosis: Pick<CampaignDiagnosis, 'code' | 'action' | 'window' | 'lines' | 'params'>
  policy: Pick<GmvMaxPolicy, 'preset'>
  profitGuard?: GmvMaxProfitGuard
  endDate: string
  startDate: string
  now: number
}): GmvMaxRecommendation | null {
  const { campaign, diagnosis, now } = input
  const budget = Number(campaign.budget)
  const roi = Number(campaign.roasBid)
  if (!(budget > 0) || !(roi > 0) || !(Number(diagnosis.lines.breakEvenRoi) > 0)) return null
  let actionType: 'budget' | 'roi' | 'status'
  let proposedBudget = campaign.budget
  let proposedRoasBid = campaign.roasBid
  let kind: GmvMaxRecommendation['kind']
  let reason: string
  const to = Number(diagnosis.action.to)
  if (diagnosis.action.kind === 'lower_roi' && to > 0) {
    if (roiUp(to) >= roi) return null
    actionType = 'roi'; kind = 'scale_up'; proposedRoasBid = String(roiUp(to))
    reason = 'Budget is barely used while ROI is on target; lower the target ROI one step.'
  } else if (diagnosis.action.kind === 'raise_roi' && to > 0) {
    if (roiUp(to) <= roi) return null
    actionType = 'roi'; kind = 'scale_down'; proposedRoasBid = String(roiUp(to))
    reason = 'ROI is below break-even and the target ROI is too low; raise the target ROI.'
  } else if (diagnosis.action.kind === 'raise_budget' && to > budget) {
    actionType = 'budget'; kind = 'scale_up'; proposedBudget = String(to)
    reason = 'The budget is almost used up and ROI is on target; raise the budget.'
  } else if (diagnosis.code === 'losing' && diagnosis.action.kind === 'review_offer') {
    actionType = 'status'; kind = 'scale_down'
    reason = 'ROI stays below break-even although the target ROI is high enough; pause the campaign.'
  } else return null

  const status = actionType === 'status'
  const key = createHash('sha256').update([campaign.id, 'diagnosis', actionType, kind, input.endDate, proposedBudget, proposedRoasBid].join(':')).digest('hex')
  return {
    id: key.slice(0, 32),
    campaignId: campaign.id,
    bindingId: campaign.bindingId,
    kind,
    actionType,
    status: 'pending',
    risk: status ? 'medium' : 'low',
    preset: input.policy.preset,
    currentBudget: campaign.budget,
    proposedBudget,
    currentRoasBid: campaign.roasBid,
    proposedRoasBid,
    reason,
    profitGuard: input.profitGuard,
    actionPayload: status ? { operationStatus: 'DISABLE' } : { budget: proposedBudget, roasBid: proposedRoasBid },
    rollbackPayload: status ? { operationStatus: campaign.operationStatus } : { budget: campaign.budget, roasBid: campaign.roasBid },
    reversible: true,
    // 要么你点头，要么过了额度检查才执行；老的自动投放不会碰它
    shadow: true,
    autoExecutable: false,
    evidence: {
      startDate: input.startDate,
      endDate: input.endDate,
      metricIds: [],
      consecutiveDays: diagnosis.window.days,
      totalOrders: String(diagnosis.window.orders),
      averageRoi: String(diagnosis.lines.actualRoi7d ?? 0),
      averageBudgetUtilization: String(diagnosis.window.avgUtilization),
      targetRoi: campaign.roasBid,
      dataFreshness: 'complete',
    },
    idempotencyKey: key,
    createdAt: now,
    updatedAt: now,
  }
}

/** 诊断给的优先；老规则的「降预算」在预算本来就花不掉一半时降了也没用，不出 */
export function pickCampaignSuggestion(fromRules: GmvMaxRecommendation | null, fromDiagnosis: GmvMaxRecommendation | null) {
  if (fromDiagnosis) return fromDiagnosis
  if (fromRules?.kind === 'scale_down' && (fromRules.actionType || 'budget') === 'budget' && Number(fromRules.evidence.averageBudgetUtilization) < 0.5) return null
  return fromRules
}
