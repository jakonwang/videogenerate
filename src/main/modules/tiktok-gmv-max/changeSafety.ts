/**
 * 改预算 / 目标 ROI 的几条小规则（纯函数）：
 *  - 只把真要改的那一项发给 TikTok
 *  - 执行时可以把建议的幅度压小，但绝不能放大
 *  - 哪些旧建议算「还在路上」，会挡住新的建议
 */
import type { GmvMaxRecommendation } from './types'

const DAY_MS = 86_400_000
/** 没人处理的建议放几天就不再挡新建议（和 AI 店长只看 3 天内的建议一致） */
export const PENDING_SUGGESTION_MS = 3 * DAY_MS

/** 这条旧建议会不会挡住同一计划的新建议：过期没处理的、早就失败的都不挡 */
export function blocksNewSuggestion(item: Pick<GmvMaxRecommendation, 'status' | 'actionType' | 'createdAt' | 'updatedAt' | 'writeAttempted' | 'platformStateVerified'>, now: number) {
  const recent = now - (Number(item.updatedAt) || Number(item.createdAt) || 0) < PENDING_SUGGESTION_MS
  if (item.status === 'approved' || item.status === 'executing') return recent
  const campaignLevel = ['budget', 'roi', 'status'].includes(item.actionType || 'budget')
  // 等你点头的素材建议还什么都没动，不挡预算和 ROI
  if (item.status === 'pending') return campaignLevel && now - (Number(item.createdAt) || 0) < PENDING_SUGGESTION_MS
  // 发出去了但没核对上的：结果不明，先别叠着改
  if (item.status === 'failed') return recent && Boolean(item.writeAttempted) && !item.platformStateVerified
  return false
}

const same = (a: unknown, b: unknown) => Math.abs(Number(a) - Number(b)) < 0.00005

/** campaign_gmv_max_update 的参数：官方只要求账户和计划编号，预算、目标 ROI 都是选填，没变的就不发 */
export function buildCampaignUpdateArgs(input: { advertiserId: string; campaignId: string; currentBudget: string; proposedBudget: string; currentRoasBid: string; proposedRoasBid: string }): Record<string, unknown> {
  const args: Record<string, unknown> = { advertiser_id: input.advertiserId, campaign_id: input.campaignId }
  for (const [key, from, to] of [['budget', input.currentBudget, input.proposedBudget], ['roas_bid', input.currentRoasBid, input.proposedRoasBid]] as const) {
    if (same(from, to)) continue
    const value = Number(to)
    if (!Number.isFinite(value) || value <= 0) throw new Error(`GMV_MAX_UPDATE_VALUE_INVALID:${key}`)
    args[key] = value
  }
  if (Object.keys(args).length === 2) throw new Error('GMV_MAX_UPDATE_NO_CHANGE')
  return args
}

export type GmvMaxApproveOverride = { budget?: number; roasBid?: number }

/** 执行时把幅度压小：新值必须在「现值」和「建议值」之间，方向不变；建议里没动的那一项不能趁机改 */
export function applyConservativeOverride(item: GmvMaxRecommendation, override?: GmvMaxApproveOverride | null): GmvMaxRecommendation {
  if (!override || (override.budget === undefined && override.roasBid === undefined)) return item
  if (!['budget', 'roi'].includes(item.actionType || 'budget')) throw new Error('GMV_MAX_OVERRIDE_UNSUPPORTED')
  const pick = (value: number | undefined, from: string, to: string) => {
    if (value === undefined) return to
    const current = Number(from)
    const proposed = Number(to)
    const inside = Number.isFinite(value) && Number.isFinite(current) && Number.isFinite(proposed) && value > 0
      && value !== current && value >= Math.min(current, proposed) && value <= Math.max(current, proposed)
    if (!inside) throw new Error('GMV_MAX_OVERRIDE_NOT_CONSERVATIVE')
    return String(value)
  }
  const proposedBudget = pick(override.budget, item.currentBudget, item.proposedBudget)
  const proposedRoasBid = pick(override.roasBid, item.currentRoasBid, item.proposedRoasBid)
  return { ...item, proposedBudget, proposedRoasBid, actionPayload: { ...item.actionPayload, budget: proposedBudget, roasBid: proposedRoasBid } }
}
