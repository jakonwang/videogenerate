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
import type { AiManagerArea, AiManagerChange, AiManagerChatReply, AiManagerEvidence, AiManagerLaunchMarket, AiManagerPerson, AiManagerProfit, AiManagerSettings, AiManagerToolKey } from '../../../shared/aiManager'
import type { CreatorPayload } from './creators'
import { GROWTH_KIND_ZH, type GrowthCandidate } from '../../../shared/aiManagerGrowth'
import type { GmvMaxCampaign, GmvMaxRecommendation } from '../tiktok-gmv-max/types'
import { BUILTIN_PRODUCT_CATEGORIES, normalizeProductCategory, productCategoryLabel } from '../../../shared/productCategories'

export const ADS_ROUTE = '/plugins/tiktok-gmv-max-optimizer'
const GMV_FRESH_MS = 3 * 86_400_000

export type CandidatePayload =
  | { type: 'autopilot'; proposal: AutopilotProposal }
  | { type: 'gmv'; recommendationId: string; reversible: boolean; /** 改预算 / 目标 ROI / 停计划：自动做之前要过 adGuard；停素材不走它 */ guarded?: boolean; /** 店长自动放量时压小后的值 */ override?: { budget?: number; roasBid?: number } }
  | { type: 'launch'; resultId: string; imagePath: string; name: string; price: string; markets: AiManagerLaunchMarket[] }
  | { type: 'publish'; taskIds: string[]; accounts: Array<{ uid: string; name?: string }> }
  | { type: 'reminder' }
  | { type: 'clone'; productId: string; productName: string; reference: CloneReferencePick }
  | CreatorPayload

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
  /** 投放建议牵涉多少钱（只用来比大小，挑最该做的几条） */
  weight?: number
  /** 不管权限怎么设都要你批准（例如 GMV MAX 的影子建议） */
  forceApprove?: boolean
  /** Claude 派的活：排计划时不能丢 */
  fromClaude?: boolean
  /** 编号每天会变的事，隔天靠它认出是同一件 */
  topic?: string
  payload: CandidatePayload
  /** 依据、预计影响、把握（程序算的） */
  evidence?: AiManagerEvidence
  /** 动的是哪个商品（TikTok 商品 id 或商品库 id）、哪个投放计划：配商品图、事后核对效果 */
  product?: { kind: 'tiktok' | 'local'; id: string; name?: string }
  campaignId?: string
  /** 达人：涉及的人、回复，和每天上限比的人数 / 份数 */
  people?: AiManagerPerson[]
  chats?: AiManagerChatReply[]
  shopName?: string
  size?: number
}

export type BlockedCandidate = { key: string; tool: AiManagerToolKey; title: string; reason: string; change?: AiManagerChange }

const num = (value: unknown) => Number(value) || 0
const money = (value: number) => Math.round(value).toLocaleString('en-US')
const GENERATION_KINDS = new Set(['scale_winner', 'replenish'])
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
        product: proposal.productId ? { kind: 'local', id: proposal.productId, name: proposal.productName } : undefined,
      })
    } else if (proposal.kind === 'publish_approved') {
      out.push({ key, tool: 'publish_drafts', area: 'publish', title: proposal.title, reason: proposal.reason, priority, guard: '只建发布草稿，不会自动提交', undoable: false, payload: { type: 'autopilot', proposal }, evidence: { metrics: [], confidence: 3, cost: '只建草稿，不发出去' } })
    } else {
      out.push({
        key, tool: 'variants', area: 'content', title: proposal.title, reason: proposal.reason, priority, guard: '亏钱的商品不补；同一条素材 3 天内不重复', undoable: false, payload: { type: 'autopilot', proposal },
        ...(proposal.needsApproval ? { forceApprove: true } : {}),
        evidence: { metrics: [], confidence: GENERATION_KINDS.has(proposal.kind) ? 3 : 2, cost: '耳环按爆款拍法出整条（约 14 张图、7 条视频），其他花 1 次生成' },
        product: proposal.productId ? { kind: 'local', id: proposal.productId, name: proposal.productName } : undefined,
      })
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

/** 有按结算算的真实保本 ROI 就用它，没有才用软件估的 */
const breakEvenOf = (rec: GmvMaxRecommendation) => num(rec.evidence?.settlementBreakEven) || num(rec.profitGuard?.breakEvenRoi)

const guessMark = (rec: GmvMaxRecommendation) => (num(rec.evidence?.settlementBreakEven) ? '' : '（估算）')

function verbOf(rec: GmvMaxRecommendation, stopLoss: boolean) {
  if (rec.actionPayload?.revertOf) return rec.actionType === 'roi' ? '目标 ROI 改回去' : '日预算改回去'
  if (rec.actionType === 'status') return '暂停计划'
  if (rec.actionType === 'creative') return !stopLoss ? '调整素材' : num(rec.evidence?.totalOrders) > 0 ? '停掉亏钱的素材' : '停掉不出单的素材'
  if (rec.actionType === 'roi') return stopLoss ? '提高目标 ROI' : '降低目标 ROI 放量'
  return stopLoss ? '降低日预算' : '提高日预算'
}

export function candidatesFromGmv(input: { recommendations: GmvMaxRecommendation[]; campaigns: GmvMaxCampaign[]; settings: AiManagerSettings; now: number; currencyOf?: (advertiserId: string) => string }) {
  const names = new Map(input.campaigns.map((item) => [item.id, item.name]))
  // 改预算的钱是这个计划自己账户的币种
  const currencies = new Map(input.campaigns.map((item) => [item.id, input.currencyOf?.(String(item.advertiserId || '')) || '']))
  const candidates: Array<Omit<ManagerCandidate, 'id'>> = []
  const blocked: BlockedCandidate[] = []
  for (const rec of input.recommendations) {
    if (rec.status !== 'pending' || rec.actionType === 'session') continue
    if (input.now - num(rec.createdAt) > GMV_FRESH_MS) continue
    const stopLoss = isStopLoss(rec)
    // 换素材 / 加素材：替补没核对是不是同一款商品，不交给店长
    if (rec.actionType === 'creative' && ['ADD', 'ROTATE'].includes(String(rec.actionPayload?.operation || '').toUpperCase())) continue
    // 已经在排除名单里的素材不用再停一次
    if (rec.actionType === 'creative' && /campaign exclusion list/i.test(rec.reason || '')) continue
    // 还在赚钱的计划不算止损（只是没到你定的目标 ROI）
    const breakEven = breakEvenOf(rec)
    if (stopLoss && rec.actionType !== 'creative' && breakEven > 0 && num(rec.evidence?.averageRoi) >= breakEven) continue
    const tool: AiManagerToolKey = stopLoss ? 'ads_stop_loss' : 'ads_scale_up'
    const name = names.get(rec.campaignId) || rec.campaignId
    const title = `${verbOf(rec, stopLoss)}「${name}」`
    const e = rec.evidence || ({} as GmvMaxRecommendation['evidence'])
    const parts = [
      e.consecutiveDays ? `近 ${e.consecutiveDays} 天平均 ROI ${fmt(e.averageRoi)}` : '',
      e.targetRoi && rec.actionType !== 'creative' ? `目标 ROI ${fmt(e.targetRoi)}` : '',
      breakEven > 0 ? `保本 ROI ${fmt(breakEven)}${guessMark(rec)}` : '',
      e.averageBudgetUtilization && rec.actionType !== 'creative' ? `预算用了 ${fmt(num(e.averageBudgetUtilization) * (num(e.averageBudgetUtilization) <= 1.5 ? 100 : 1), 0)}%` : '',
      e.totalOrders ? `出单 ${fmt(e.totalOrders, 0)}` : '',
    ].filter(Boolean)
    const reason = `${parts.join('，') || 'GMV MAX 按近几天数据给出的建议'}。`
    const change = changeOf(rec)
    const evidence = gmvEvidence(rec, stopLoss, currencies.get(rec.campaignId))
    const key = `gmv:${rec.id}`
    // 利润护栏：利润率算得出来、又低于你设的底线，就不建议加预算
    if (!stopLoss && rec.profitGuard?.complete) {
      // 软件估的利润率偏高，有真实保本线就用低的那个
      const real = num(rec.evidence?.settlementBreakEven)
      const margin = Math.min(num(rec.profitGuard.contributionMarginRate), real > 0 ? (rec.profitGuard.adFactor || 1) / real : Infinity) * 100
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
      // 改预算、目标 ROI、停计划由 adGuard 逐条核对后决定能不能自己做
      forceApprove: rec.actionType === 'creative' && Boolean(rec.shadow),
      weight: Math.abs(num(rec.projectedNetProfitDelta)) || num(rec.currentBudget) * num(e.averageBudgetUtilization),
      payload: { type: 'gmv', recommendationId: rec.id, reversible: Boolean(rec.reversible && rec.rollbackPayload), guarded: rec.actionType !== 'creative' },
      evidence,
      campaignId: rec.campaignId,
      topic: ['gmv', tool, rec.campaignId, rec.actionType, rec.actionType === 'creative' ? JSON.stringify(rec.actionPayload || {}) : ''].join(':'),
    })
  }
  return { candidates, blocked }
}

/** GMV MAX 建议的依据：近几天 ROI、保本 ROI、出单；改预算时按「每多花 1 块赚 ROI ÷ 保本 ROI − 1 块」估每天多赚 / 少亏 */
export function gmvEvidence(rec: GmvMaxRecommendation, stopLoss: boolean, currency = ''): AiManagerEvidence {
  const e = rec.evidence || ({} as GmvMaxRecommendation['evidence'])
  const roi = num(e.averageRoi)
  const breakEven = breakEvenOf(rec)
  const metrics: AiManagerEvidence['metrics'] = []
  if (roi > 0) metrics.push({ label: e.consecutiveDays ? `近 ${e.consecutiveDays} 天 ROI` : '近几天 ROI', value: fmt(roi), tone: breakEven > 0 ? (roi < breakEven ? 'bad' : 'good') : undefined })
  if (breakEven > 0) metrics.push({ label: `保本 ROI${guessMark(rec)}`, value: fmt(breakEven) })
  if (num(e.totalOrders) > 0) metrics.push({ label: '出单', value: fmt(e.totalOrders, 0) })
  let impact: AiManagerEvidence['impact']
  const from = num(rec.currentBudget)
  const to = num(rec.proposedBudget)
  if (rec.actionType !== 'roi' && rec.actionType !== 'status' && rec.actionType !== 'creative' && from > 0 && to > 0 && from !== to && roi > 0 && breakEven > 0) {
    const delta = (to - from) * (roi / breakEven - 1)
    if (delta > 0) impact = { label: stopLoss ? '预计每天少亏' : '预计每天多赚', value: `${money(delta)} ${currency}`.trim(), tone: 'good' }
  }
  const days = num(e.consecutiveDays)
  let confidence: AiManagerEvidence['confidence'] = days >= 5 ? 4 : days >= 3 ? 3 : 2
  if (rec.shadow && confidence > 2) confidence = 2
  return { metrics, impact, confidence }
}

/** 合并、去掉你最近拒绝过的、排好序、编上短号 */
/** 投放建议一天可能有几十条：按每日上限只留最该做的（止损看花得多的，加预算看赚得多的） */
export function topAdCandidates(list: Array<Omit<ManagerCandidate, 'id'>>, settings: AiManagerSettings) {
  const worth = (item: Omit<ManagerCandidate, 'id'>) => item.weight || 0
  return (['ads_stop_loss', 'ads_scale_up'] as const).flatMap((tool) =>
    list.filter((item) => item.tool === tool).sort((a, b) => worth(b) - worth(a)).slice(0, Math.max(1, settings.limits[tool])))
}

/** 同一类提醒（投放在亏钱、没填成本）合成一条，不再一个商品一张卡 */
export function mergeReminders(list: Array<Omit<ManagerCandidate, 'id'>>): Array<Omit<ManagerCandidate, 'id'>> {
  const GROUPS = [
    { prefix: 'autopilot:stop_loss:', title: (n: number) => `${n} 个商品投放在亏钱`, route: ADS_ROUTE },
    { prefix: 'cost:', title: (n: number) => `${n} 个商品没填成本，算不出利润`, route: `${COST_ROUTE}?tab=profit` },
  ]
  let out = list
  for (const group of GROUPS) {
    const same = out.filter((item) => item.tool === 'reminder' && item.key.startsWith(group.prefix))
    if (same.length < 2) continue
    const names = [...new Set(same.map((item) => item.product?.name || item.title))]
    const first = same[0]!
    const merged: Omit<ManagerCandidate, 'id'> = {
      ...first, key: `${group.prefix}all`, title: group.title(same.length), route: group.route, product: undefined, evidence: undefined,
      reason: same.map((item) => `${item.title}：${item.reason}`).join('\n').slice(0, 900) || names.join('、'),
      priority: Math.min(...same.map((item) => item.priority)),
    }
    out = out.flatMap((item) => (item === first ? [merged] : same.includes(item) ? [] : [item]))
  }
  return out
}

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
        guard: '上新只做商品资料和视频草稿，不会自动上架到店铺',
        undoable: false,
        route: '/launch?pane=jobs',
        payload: { type: 'launch' as const, resultId: item.resultId, imagePath: item.imagePath, name: item.title, price: item.priceText, markets },
        evidence: {
          metrics: [item.priceText ? { label: '售价', value: item.priceText } : null, item.salesText ? { label: '销量', value: item.salesText } : null, { label: '市场', value: markets.join('、') }].filter(Boolean) as AiManagerEvidence['metrics'],
          confidence: 2 as const,
          cost: '生成主图、文案和视频，不会自动上架',
        },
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
    evidence: { metrics: [{ label: '草稿', value: `${drafts.length} 条` }, { label: '账号', value: `${input.accounts.length} 个` }], confidence: 3, cost: '不花点数' },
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
    route: `${COST_ROUTE}?tab=profit&productId=${encodeURIComponent(item.productId)}`,
    payload: { type: 'reminder' as const },
    evidence: { metrics: [{ label: profit.window === 'month' ? '本月花费' : '近 7 天花费', value: `${money(item.cost)} ${currency}`.trim(), tone: 'bad' as const }], confidence: 4 as const },
    product: { kind: 'tiktok' as const, id: item.productId, name: item.name },
  }))
}

/** 每周一条：这几款新的要不要进。只提醒，在「冲第一」里点要 / 不要，不下单 */
export function candidatesFromNewStyles(weekly: { week: string; waiting: GrowthCandidate[] } | null): Array<Omit<ManagerCandidate, 'id'>> {
  if (!weekly?.waiting.length) return []
  const names = weekly.waiting.map((item) => {
    const profit = item.goods ? (item.goods.profit ? `，每件约剩 ${Math.round(item.goods.profit.rate * 100)}%` : '，毛利还算不出') : ''
    return `${GROWTH_KIND_ZH[item.kind]}「${(item.title || item.keyword).slice(0, 16)}」${profit}`
  })
  return [{
    key: `new_styles:${weekly.week}`, tool: 'reminder', area: 'content', title: `这周 ${weekly.waiting.length} 个新款，要不要进`,
    reason: `${names.join('；')}。点「要」会放进选品方案，不会替你下单。`,
    priority: 0.8, undoable: false, route: '/ai-manager?tab=growth', payload: { type: 'reminder' },
  }]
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
      evidence: { metrics: [{ label: '参考', value: ref.source === 'library' ? '自己出过单的成片' : '竞品爆款' }], confidence: ref.source === 'library' ? 3 : 2, cost: '耳环约 14 张图、7 条视频，其他花 1 次生成；约几十分钟' },
      product: { kind: 'local', id: need.productId, name: need.productName },
    })
  }
  return out
}
