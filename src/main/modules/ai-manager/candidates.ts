/**
 * AI 店长的「候选」：程序先把今天能做的事收齐，大模型只能在这里面挑。
 *
 * 来源：
 *   - 每日自动驾驶的信号（止损提醒 / 补货 / 放大爆款 / 补素材 / 送去发布）
 *   - GMV MAX 自己算出来、还没处理的投放建议（降预算、加预算、调 ROI、停计划、换素材）
 * 利润护栏在这里先过一遍：利润率低于底线的计划不建议加预算，记成「被拦下」。
 */
import type { AutopilotProposal } from '../../../shared/autopilot'
import { AUTOPILOT_PRIORITY } from '../../../shared/autopilot'
import type { AiManagerArea, AiManagerChange, AiManagerSettings, AiManagerToolKey } from '../../../shared/aiManager'
import type { GmvMaxCampaign, GmvMaxRecommendation } from '../tiktok-gmv-max/types'

export const ADS_ROUTE = '/plugins/tiktok-gmv-max-optimizer'
const GMV_FRESH_MS = 3 * 86_400_000

export type CandidatePayload =
  | { type: 'autopilot'; proposal: AutopilotProposal }
  | { type: 'gmv'; recommendationId: string; reversible: boolean }
  | { type: 'reminder' }

export type ManagerCandidate = {
  /** 本次运行内的短编号（给大模型用） */
  id: string
  /** 跨天稳定的标识：去重、记住你拒绝过 */
  key: string
  tool: AiManagerToolKey | 'reminder'
  area: AiManagerArea
  title: string
  reason: string
  change?: AiManagerChange
  guard?: string
  undoable: boolean
  route?: string
  /** 小的先做 */
  priority: number
  /** 不管权限怎么设都要你批准（例如 GMV MAX 的影子建议） */
  forceApprove?: boolean
  payload: CandidatePayload
}

export type BlockedCandidate = { key: string; tool: AiManagerToolKey; title: string; reason: string; change?: AiManagerChange }

const num = (value: unknown) => Number(value) || 0
const fmt = (value: unknown, digits = 2) => {
  const n = Number(value)
  return Number.isFinite(n) ? String(Number(n.toFixed(digits))) : String(value ?? '')
}

export function candidatesFromAutopilot(proposals: AutopilotProposal[]): Array<Omit<ManagerCandidate, 'id'>> {
  const out: Array<Omit<ManagerCandidate, 'id'>> = []
  for (const proposal of proposals) {
    const priority = AUTOPILOT_PRIORITY.indexOf(proposal.kind)
    const key = `autopilot:${proposal.kind}:${proposal.creativeId || proposal.productId || 'all'}`
    if (proposal.kind === 'stop_loss') {
      out.push({
        key, tool: 'reminder', area: 'ads', title: proposal.title, priority,
        reason: proposal.reason.replace(/（自动驾驶[^）]*）/g, '').trim(),
        undoable: false, route: ADS_ROUTE, payload: { type: 'reminder' },
      })
    } else if (proposal.kind === 'publish_approved') {
      out.push({ key, tool: 'publish_drafts', area: 'publish', title: proposal.title, reason: proposal.reason, priority, guard: '只建发布草稿，不会自动提交', undoable: false, payload: { type: 'autopilot', proposal } })
    } else {
      out.push({ key, tool: 'variants', area: 'content', title: proposal.title, reason: proposal.reason, priority, guard: '亏钱的商品不补；同一条素材 3 天内不重复', undoable: false, payload: { type: 'autopilot', proposal } })
    }
  }
  return out
}

function isStopLoss(rec: GmvMaxRecommendation) {
  if (rec.kind === 'scale_down') return true
  const operation = String(rec.actionPayload?.operation || rec.actionPayload?.operationStatus || '').toUpperCase()
  if (rec.actionType === 'status' && operation !== 'ENABLE') return true
  if (rec.actionType === 'creative' && ['REMOVE', 'ROTATE', 'DISABLE', 'PAUSE'].includes(operation)) return true
  return false
}

function changeOf(rec: GmvMaxRecommendation): AiManagerChange | undefined {
  if (rec.actionType === 'roi') return { label: '目标 ROI', from: fmt(rec.currentRoasBid), to: fmt(rec.proposedRoasBid) }
  if (rec.actionType === 'status') return { label: '计划状态', from: '投放中', to: '暂停' }
  if (rec.actionType === 'creative') return undefined
  if (rec.currentBudget && rec.proposedBudget && rec.currentBudget !== rec.proposedBudget) return { label: '日预算', from: fmt(rec.currentBudget), to: fmt(rec.proposedBudget) }
  return undefined
}

function verbOf(rec: GmvMaxRecommendation, stopLoss: boolean) {
  if (rec.actionType === 'status') return '暂停计划'
  if (rec.actionType === 'creative') return stopLoss ? '换掉疲劳素材' : '调整素材'
  if (rec.actionType === 'roi') return stopLoss ? '提高目标 ROI' : '降低目标 ROI 放量'
  return stopLoss ? '降低日预算' : '提高日预算'
}

export function candidatesFromGmv(input: { recommendations: GmvMaxRecommendation[]; campaigns: GmvMaxCampaign[]; settings: AiManagerSettings; now: number }) {
  const names = new Map(input.campaigns.map((item) => [item.id, item.name]))
  const candidates: Array<Omit<ManagerCandidate, 'id'>> = []
  const blocked: BlockedCandidate[] = []
  for (const rec of input.recommendations) {
    if (rec.status !== 'pending' || rec.actionType === 'session') continue
    if (input.now - num(rec.createdAt) > GMV_FRESH_MS) continue
    const stopLoss = isStopLoss(rec)
    const tool: AiManagerToolKey = stopLoss ? 'ads_stop_loss' : 'ads_scale_up'
    const name = names.get(rec.campaignId) || rec.campaignId
    const title = `${verbOf(rec, stopLoss)}「${name}」`
    const e = rec.evidence || ({} as GmvMaxRecommendation['evidence'])
    const parts = [
      e.consecutiveDays ? `近 ${e.consecutiveDays} 天平均 ROI ${fmt(e.averageRoi)}` : '',
      e.targetRoi ? `目标 ROI ${fmt(e.targetRoi)}` : '',
      rec.profitGuard?.breakEvenRoi && num(rec.profitGuard.breakEvenRoi) > 0 ? `保本 ROI ${fmt(rec.profitGuard.breakEvenRoi)}` : '',
      e.averageBudgetUtilization ? `预算用了 ${fmt(num(e.averageBudgetUtilization) * (num(e.averageBudgetUtilization) <= 1.5 ? 100 : 1), 0)}%` : '',
      e.totalOrders ? `出单 ${fmt(e.totalOrders, 0)}` : '',
    ].filter(Boolean)
    const reason = `${parts.join('，') || 'GMV MAX 按近几天数据给出的建议'}。`
    const change = changeOf(rec)
    const key = `gmv:${rec.id}`
    // 利润护栏：利润率算得出来、又低于你设的底线，就不建议加预算
    if (!stopLoss && rec.profitGuard?.complete) {
      const margin = num(rec.profitGuard.contributionMarginRate) * 100
      if (margin > 0 && margin < input.settings.goals.minMarginPct) {
        blocked.push({ key, tool, title, change, reason: `利润率 ${fmt(margin, 1)}%，低于你设的底线 ${input.settings.goals.minMarginPct}%，不建议加预算` })
        continue
      }
    }
    candidates.push({
      key, tool, area: 'ads', title, reason, change,
      priority: stopLoss ? -1 : 2.5,
      guard: 'GMV MAX 改之前、改之后都会核对 TikTok 的实际状态',
      undoable: Boolean(rec.reversible && rec.rollbackPayload),
      route: ADS_ROUTE,
      forceApprove: Boolean(rec.shadow),
      payload: { type: 'gmv', recommendationId: rec.id, reversible: Boolean(rec.reversible && rec.rollbackPayload) },
    })
  }
  return { candidates, blocked }
}

/** 合并、去掉你最近拒绝过的、排好序、编上短号 */
export function finalizeCandidates(list: Array<Omit<ManagerCandidate, 'id'>>, skippedKeys: Set<string>): ManagerCandidate[] {
  const seen = new Set<string>()
  return list
    .filter((item) => !skippedKeys.has(item.key) && !seen.has(item.key) && seen.add(item.key))
    .sort((a, b) => a.priority - b.priority)
    .map((item, index) => ({ ...item, id: `c${index + 1}` }))
}
