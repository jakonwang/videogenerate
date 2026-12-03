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
import type { AiManagerArea, AiManagerChange, AiManagerLaunchMarket, AiManagerProfit, AiManagerSettings, AiManagerToolKey } from '../../../shared/aiManager'
import type { GmvMaxCampaign, GmvMaxRecommendation } from '../tiktok-gmv-max/types'
import { BUILTIN_PRODUCT_CATEGORIES, normalizeProductCategory, productCategoryLabel } from '../../../shared/productCategories'

export const ADS_ROUTE = '/plugins/tiktok-gmv-max-optimizer'
const GMV_FRESH_MS = 3 * 86_400_000

export type CandidatePayload =
  | { type: 'autopilot'; proposal: AutopilotProposal }
  | { type: 'gmv'; recommendationId: string; reversible: boolean }
  | { type: 'launch'; resultId: string; imagePath: string; name: string; price: string; markets: AiManagerLaunchMarket[] }
  | { type: 'publish'; taskIds: string[]; accounts: Array<{ uid: string; name?: string }> }
  | { type: 'reminder' }
  | { type: 'clone'; productId: string; productName: string; reference: CloneReferencePick }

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

/* ------------------------------------------------------------------ 三期：上新、提交发布、补成本 */

export const COST_ROUTE = '/plugins/tiktok-gmv-max-optimizer'

const MARKET_WORDS: Array<[AiManagerLaunchMarket, RegExp]> = [
  ['VN', /越南|vietnam|\bvn\b/i], ['TH', /泰国|thai|\bth\b/i], ['ID', /印尼|印度尼西亚|indonesia|\bid\b/i],
  ['MY', /马来|malaysia|\bmy\b/i], ['PH', /菲律宾|philippin|\bph\b/i], ['US', /美国|\busa?\b|united states/i],
]

/** 选品方案写了市场就用方案的，没写或认不出就用设置里的 */
export function launchMarketsFor(schemeMarket: string, fallback: AiManagerLaunchMarket[]): AiManagerLaunchMarket[] {
  const hit = MARKET_WORDS.filter(([, re]) => re.test(schemeMarket)).map(([code]) => code)
  return hit.length ? hit : fallback
}

/** 选品方案里你标成候选、还没上新的商品 → 提议上新 */
export function candidatesFromResearch(input: {
  picks: Array<{ resultId: string; title: string; imagePath: string; priceText: string; salesText?: string; schemeName: string; market: string }>
  launched: Set<string>
  settings: AiManagerSettings
}): Array<Omit<ManagerCandidate, 'id'>> {
  return input.picks
    .filter((item) => !input.launched.has(item.resultId))
    .slice(0, 10)
    .map((item) => {
      const markets = launchMarketsFor(item.market, input.settings.launchMarkets)
      return {
        key: `launch:${item.resultId}`,
        tool: 'launch_product' as const,
        area: 'launch' as const,
        title: `上新「${item.title.slice(0, 40)}」`,
        reason: `选品方案「${item.schemeName || '未命名'}」里你标成了候选${item.priceText ? `，售价 ${item.priceText}` : ''}${item.salesText ? `，销量 ${item.salesText}` : ''}。会生成主图、上架文案和投放视频，上到 ${markets.join('、')}。`,
        priority: 2.8,
        guard: '一键上新只做商品资料和视频草稿，不会自动上架到店铺',
        undoable: false,
        route: '/launch',
        payload: { type: 'launch' as const, resultId: item.resultId, imagePath: item.imagePath, name: item.title, price: item.priceText, markets },
      }
    })
}

/** 审核通过、已建好的发布草稿 → 提议错峰发到矩阵账号 */
export function candidatesFromPublish(input: { drafts: Array<{ id: string; title?: string }>; accounts: Array<{ uid: string; name?: string }> }): Array<Omit<ManagerCandidate, 'id'>> {
  if (!input.drafts.length || !input.accounts.length) return []
  const drafts = input.drafts.slice(0, 20)
  const ids = drafts.map((item) => item.id).sort()
  return [{
    key: `publish_submit:${ids.join(',').slice(0, 200)}`,
    tool: 'publish_submit',
    area: 'publish',
    title: `把 ${drafts.length} 条发布草稿错峰发到 ${input.accounts.length} 个号`,
    reason: `这些草稿还没发出去。会按每个号的每日上限、间隔和可发时段错峰排期，每个号拿到不同的视频和文案变体。`,
    priority: 3.5,
    guard: '按矩阵账号的每日上限、间隔、养号期排期；同一条视频给不同号会出变体',
    undoable: false,
    route: '/publish',
    payload: { type: 'publish', taskIds: drafts.map((item) => item.id), accounts: input.accounts },
  }]
}

/** 在花钱但没填成本的商品 → 提醒补成本（算不出利润，店长也不会给它加预算） */
export function candidatesFromMissingCost(profit: AiManagerProfit | null, currency: string): Array<Omit<ManagerCandidate, 'id'>> {
  if (!profit) return []
  return profit.missingCost.slice(0, 3).map((item) => ({
    key: `cost:${item.productId}`,
    tool: 'reminder' as const,
    area: 'ads' as const,
    title: `「${item.name}」没填成本`,
    reason: `${profit.window === 'month' ? '本月' : '最近 7 天'}花了 ${Math.round(item.cost).toLocaleString()} ${currency}，算不出利润，店长也不会给它加预算。去 GMV MAX 的成本设置里填上。`,
    priority: 0.5,
    undoable: false,
    route: COST_ROUTE,
    payload: { type: 'reminder' as const },
  }))
}

/* ------------------------------------------------------------------ 复刻爆款：素材不够 + 有同品类爆款参考 → 照它复刻一条 */

/** 复刻用的参考视频：竞品雷达的爆款，或你自己出过单的复刻成片的原参考视频 */
export type CloneReference = {
  /** 稳定标识（radar:视频id / clone:项目id） */
  id: string
  source: 'radar' | 'library'
  title: string
  /** 用来认品类的文字：视频文案、竞品备注、商品名等 */
  text: string
  /** 内容库里的：那个商品的分类 */
  category?: string
  /** 内容库里的：那条成片是哪个商品的（同一个商品的爆款由「出素材变体」去做，这里不重复） */
  productId?: string
  /** 越大越好：雷达是播放倍数，内容库是 ROI */
  score: number
  /** 给人看的一句数字 */
  evidence: string
  /** 本地已有的参考视频（内容库的） */
  videoPath?: string
  /** 雷达的：执行时再下载 */
  radarVideoId?: string
}
export type CloneReferencePick = Pick<CloneReference, 'id' | 'source' | 'title' | 'videoPath' | 'radarVideoId'>

/** 要补素材的商品（来自自动驾驶的补货 / 放大爆款 / 补素材信号） */
export type CloneNeed = { productId: string; productName: string; category: string; why: string }

const CATEGORY_WORDS: Record<string, string[]> = {
  phone_case: ['phone case', 'phonecase', 'iphone case', 'ốp lưng', 'ốp điện thoại', '手机壳'],
  earring: ['earring', 'earrings', 'bông tai', 'khuyên tai', '耳环', '耳钉', '耳饰'],
  necklace: ['necklace', 'pendant', 'dây chuyền', 'vòng cổ', '项链', '吊坠'],
  ring: ['ring', 'rings', 'nhẫn', '戒指'],
  bracelet: ['bracelet', 'bangle', 'vòng tay', 'lắc tay', '手链', '手镯'],
  clothes: ['clothes', 'clothing', 'outfit', 'dress', 'quần áo', 'váy', 'đầm', '衣服', '连衣裙', '穿搭'],
  bag: ['bag', 'handbag', 'backpack', 'túi xách', '包包', '手提包', '背包'],
  shoes: ['shoes', 'sneaker', 'sneakers', 'sandals', 'giày', '鞋子', '运动鞋'],
  toy: ['toy', 'toys', 'đồ chơi', '玩具'],
}

/** 一个分类能在视频文案里认出来的词（「通用」认不出品类，返回空） */
export function cloneCategoryKeywords(category: unknown): string[] {
  const key = normalizeProductCategory(category)
  if (!key || key === 'general') return []
  const builtin = (BUILTIN_PRODUCT_CATEGORIES as readonly string[]).includes(key)
  const words = builtin
    ? [...(CATEGORY_WORDS[key] || []), productCategoryLabel(key, 'zh-CN'), productCategoryLabel(key, 'en-US'), productCategoryLabel(key, 'vi-VN')]
    : [key]
  return [...new Set(words.map((word) => word.trim().toLowerCase()).filter((word) => word.length >= 2))]
}

function mentions(textLower: string, word: string) {
  // 英文按整词认（ring 不能认成 earring / spring）；其他文字直接找
  if (/^[a-z0-9 ]+$/.test(word)) return new RegExp(`(^|[^a-z0-9])${word.replace(/ /g, '\\s*')}($|[^a-z0-9])`, 'i').test(textLower)
  return textLower.includes(word)
}

/** 这条参考视频是不是这个商品的品类 */
export function cloneReferenceMatches(need: Pick<CloneNeed, 'category'>, reference: Pick<CloneReference, 'text' | 'category'>) {
  const category = normalizeProductCategory(need.category)
  if (!category || category === 'general') return false
  if (reference.category && normalizeProductCategory(reference.category) === category) return true
  const lower = String(reference.text || '').toLowerCase()
  return cloneCategoryKeywords(category).some((word) => mentions(lower, word))
}

/**
 * 每个要补素材的商品找一条同品类的爆款参考（自己出过单的优先，其次竞品雷达播放倍数高的）；
 * 找不到就不提。最近复刻过的（商品 + 参考）、正在复刻的商品不再提。
 */
export function candidatesFromCloneRefs(input: {
  needs: CloneNeed[]
  references: CloneReference[]
  /** 最近做过 / 正在做的 key（clone:商品:参考） */
  recentKeys: Set<string>
  /** 正在复刻的商品 */
  busyProducts: Set<string>
  limit?: number
}): Array<Omit<ManagerCandidate, 'id'>> {
  const ranked = [...input.references].sort((a, b) => (a.source === b.source ? b.score - a.score : a.source === 'library' ? -1 : 1))
  const out: Array<Omit<ManagerCandidate, 'id'>> = []
  const seenProducts = new Set<string>()
  const usedRefs = new Set<string>()
  for (const need of input.needs) {
    if (out.length >= (input.limit ?? 2)) break
    if (seenProducts.has(need.productId) || input.busyProducts.has(need.productId)) continue
    const ref = ranked.find((item) => item.productId !== need.productId && !usedRefs.has(item.id) && !input.recentKeys.has(`clone:${need.productId}:${item.id}`) && cloneReferenceMatches(need, item))
    if (!ref) continue
    seenProducts.add(need.productId)
    usedRefs.add(ref.id)
    out.push({
      key: `clone:${need.productId}:${ref.id}`,
      tool: 'clone_video',
      area: 'content',
      title: `照爆款「${ref.title.slice(0, 30)}」给「${need.productName}」复刻一条`,
      reason: `${need.why.replace(/[。.]$/, '')}。找到同品类的爆款：${ref.evidence}。会自动分析、写脚本、出图、出视频、合成，全程不用你挑，大约要几十分钟。`,
      priority: 3.2,
      guard: '只复刻同品类的爆款；同一个商品同一条参考不重复；做完进内容库，不会自动发布',
      undoable: false,
      route: '/clone',
      payload: { type: 'clone', productId: need.productId, productName: need.productName, reference: { id: ref.id, source: ref.source, title: ref.title, videoPath: ref.videoPath, radarVideoId: ref.radarVideoId } },
    })
  }
  return out
}
