/**
 * AI 店长自己改投放之前的最后一道检查。
 *
 * checkAdAction：纯函数。放量（加预算、降目标 ROI）和收紧（降预算、提目标 ROI、停计划）各一套规则；
 *   数缺了、不对、币种不明，一律留给你，绝不当成通过。
 * buildAdActionFacts：从本地投放库把要用的数取齐，不联网、不写库。
 */
import type { AiManagerCaps, CapVerdict } from '../../../shared/aiManagerCaps'
import { latestChange, shiftDate, type DiagnosisDay } from '../tiktok-gmv-max/diagnosis'
import { remoteModifiedAt } from '../tiktok-gmv-max/growthSuggestion'
import type { GmvMaxAccountBinding, GmvMaxDailyMetric, GmvMaxRecommendation } from '../tiktok-gmv-max/types'

const DAY_MS = 86_400_000
/** 放量至少比保本高多少 */
const RAISE_SAFETY = 1.15
/** 目标 ROI 一次最多降多少（%）、降完至少比保本高多少 */
const ROI_DOWN_MAX_PCT = 10
const ROI_FLOOR = 1.15
/** 收紧之前，7 日 ROI 要连续几天低于保本 */
const LOSING_DAYS = 3
/** 停计划比降预算重：至少比保本低一成，只差一点点的留给你 */
const PAUSE_MARGIN = 0.9
/** 今天的花费超过这么久没更新就当没有 */
const TODAY_FRESH_MS = 2 * 3_600_000

export type AdActionFacts = {
  kind: 'budget_up' | 'budget_down' | 'roi_down' | 'roi_up' | 'pause' | 'creative_stop'
  campaignId: string
  /** 预算或目标 ROI 的现值和新值；停计划、停素材是 1 → 0 */
  from: number
  to: number
  currency: string
  roi7d: number | null
  breakEvenRoi: number | null
  /** 按结算算的真实保本 ROI，一般比上面那条高；null 是算不出。放量必须有它 */
  settlementBreakEven?: number | null
  orders7d: number
  spend7d: number
  /** 全部计划近 7 天花费 */
  accountSpend7d: number
  accountAvgDailySpend: number
  /** 全部计划今天已经花的；没有新数就是 null */
  todaySpend: number | null
  /** 今天已经自动放量的合计（用 possibleExtraSpend 的数累加） */
  raisedTodayTotal: number
  lastChangeAt: number | null
  belowBreakEvenDays: number
  dataThrough: string
  today: string
  marginKnown: boolean
  /** TikTok 开着「自动加预算」时，一天最多能涨到基础预算的几倍（没开就是 1）：加的预算会跟着放大 */
  autoBudgetMultiple?: number
}

const KIND_LABEL: Record<AdActionFacts['kind'], string> = {
  budget_up: '加预算', budget_down: '降预算', roi_down: '降目标 ROI', roi_up: '提高目标 ROI', pause: '停计划', creative_stop: '停素材',
}

const ok = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
const money = (value: number) => Math.round(value).toLocaleString('en-US')
const fmt = (value: number, digits = 2) => String(Number(value.toFixed(digits)))
const EPS = 1e-6

/**
 * 这次最多可能多花多少（一天）。加预算按预算增量全额算；TikTok 开着自动加预算的，再乘它最多能涨的倍数。
 * 降目标 ROI 没有预算增量可算，按「这个计划的日均花费再来一倍」算，宁可多算。
 */
export function possibleExtraSpend(facts: Pick<AdActionFacts, 'kind' | 'from' | 'to' | 'spend7d' | 'autoBudgetMultiple'>) {
  if (facts.kind === 'budget_up') return (facts.to - facts.from) * Math.max(1, facts.autoBudgetMultiple ?? 1)
  if (facts.kind === 'roi_down') return facts.spend7d / 7
  return 0
}

export function checkAdAction(facts: AdActionFacts, caps: AiManagerCaps['ads'], staleDays: number, now: number): CapVerdict {
  const ask = (reason: string): CapVerdict => ({ verdict: 'ask', reason })
  const block = (reason: string): CapVerdict => ({ verdict: 'block', reason })
  const label = KIND_LABEL[facts?.kind]
  if (!label) return ask('有 1 个动作看不懂是什么，留给你决定')
  const raising = facts.kind === 'budget_up' || facts.kind === 'roi_down'

  // 一、数要齐
  const numbers: Array<[string, unknown]> = [
    ['现值', facts.from], ['新值', facts.to], ['近 7 天出单', facts.orders7d], ['近 7 天花费', facts.spend7d],
    ['全部计划近 7 天花费', facts.accountSpend7d], ['全部计划日均花费', facts.accountAvgDailySpend],
    ['今天已放量', facts.raisedTodayTotal], ['连续低于保本的天数', facts.belowBreakEvenDays],
    ['单次幅度上限', caps?.maxRaisePct], ['冷却天数', caps?.cooldownDays], ['每日花费上限', caps?.maxDailySpend],
    ['主力占比线', caps?.mainSharePct], ['最少单量', caps?.minOrders], ['数据落后上限', staleDays], ['当前时间', now],
  ]
  if (facts.lastChangeAt !== null) numbers.push(['上次改动时间', facts.lastChangeAt])
  if (facts.autoBudgetMultiple !== undefined) numbers.push(['自动加预算的倍数', facts.autoBudgetMultiple])
  if (facts.todaySpend !== null) numbers.push(['今天花费', facts.todaySpend])
  const bad = numbers.filter(([, value]) => !ok(value)).map(([name]) => name)
  if (!facts.campaignId) bad.push('计划编号')
  if (bad.length) return ask(`有 ${bad.length} 个数缺失或不对（${bad.join('、')}），不自动${label}`)
  if (!/^[A-Z]{3}$/.test(String(facts.currency || ''))) return ask(`币种不明，近 7 天花费 ${money(facts.spend7d)} 没法和上限比，不自动${label}`)

  // 二、数据要新
  if (!isDay(facts.dataThrough) || !isDay(facts.today)) return ask('投放数据的日期缺失，现在有 0 天能确认的数据，留给你')
  // 昨天的数在就算不落后；和「刹车」的算法一致
  const behind = Math.round((Date.parse(facts.today) - Date.parse(facts.dataThrough)) / DAY_MS) - 1
  if (behind < 0) return ask(`投放数据的日期 ${facts.dataThrough} 不早于今天，对不上，留给你`)
  if (behind >= Math.max(1, staleDays)) return ask(`投放数据只到 ${facts.dataThrough}，落后 ${behind} 天，不自动${label}`)

  // 单条素材的好坏，计划这一层的数看不出来
  if (facts.kind === 'creative_stop') return ask(`只有计划的数（近 7 天 ${facts.orders7d} 单），没有这条素材自己的数，停素材留给你`)

  // 三、保本线和 ROI
  if (!facts.marginKnown || !ok(facts.breakEvenRoi) || facts.breakEvenRoi <= 0) return ask(`商品成本没填全，算不出保本 ROI（近 7 天花了 ${money(facts.spend7d)} ${facts.currency}），不自动${label}`)
  if (!ok(facts.roi7d)) return ask(`近 7 天花费 ${money(facts.spend7d)} ${facts.currency}，算不出 ROI，不自动${label}`)
  const roi = facts.roi7d
  // 放量看两条线里高的那条；收紧还是按原来那条才自动做
  const real = facts.settlementBreakEven
  if (raising && real !== undefined && !(ok(real) && real > 0)) return ask(`真实保本 ROI 还算不出（近 7 天花了 ${money(facts.spend7d)} ${facts.currency}），不自动${label}`)
  const breakEven = raising ? Math.max(facts.breakEvenRoi, real || 0) : facts.breakEvenRoi

  // 四、方向要对
  const right = facts.kind === 'pause' ? true
    : facts.from > 0 && facts.to > 0 && (facts.kind === 'budget_up' || facts.kind === 'roi_up' ? facts.to > facts.from : facts.to < facts.from)
  if (!right) return ask(`${label}的数对不上（${fmt(facts.from)} → ${fmt(facts.to)}），留给你`)

  const sinceDays = facts.lastChangeAt === null ? null : (now - facts.lastChangeAt) / DAY_MS
  const cooling = sinceDays !== null && sinceDays < caps.cooldownDays
  const coolingText = `${fmt(Math.max(0, sinceDays || 0), 1)} 天前刚改过，要隔 ${caps.cooldownDays} 天才自动再改`

  if (raising) {
    if (roi < breakEven) return block(`近 7 天 ROI ${fmt(roi)}，低于保本 ${fmt(breakEven)}，亏着钱不${label}`)
    if (roi + EPS < breakEven * RAISE_SAFETY) return ask(`近 7 天 ROI ${fmt(roi)}，没到保本的 1.15 倍（${fmt(breakEven * RAISE_SAFETY)}），不自动${label}`)
    if (facts.orders7d < caps.minOrders) return ask(`近 7 天只有 ${facts.orders7d} 单，不到 ${caps.minOrders} 单，不自动${label}`)
    const pct = Math.abs(facts.to - facts.from) / facts.from * 100
    const maxPct = facts.kind === 'roi_down' ? Math.min(ROI_DOWN_MAX_PCT, caps.maxRaisePct) : caps.maxRaisePct
    if (pct > maxPct + EPS) return ask(`这次要${label} ${fmt(pct, 1)}%，超过一次最多 ${maxPct}%`)
    if (facts.kind === 'roi_down' && facts.to + EPS < breakEven * ROI_FLOOR) return block(`目标 ROI 降到 ${fmt(facts.to)}，低于保本的 1.15 倍（${fmt(breakEven * ROI_FLOOR)}），不能再降`)
    if (cooling) return ask(coolingText)
    if (caps.maxDailySpend <= 0) return ask('每天花费上限还是 0（没填），不自动放量')
    if (facts.todaySpend === null) return ask(`今天花了多少还不知道，没法和上限 ${money(caps.maxDailySpend)} ${facts.currency} 比，不自动${label}`)
    if (facts.todaySpend > caps.maxDailySpend) return ask(`今天已经花了 ${money(facts.todaySpend)} ${facts.currency}，超过上限 ${money(caps.maxDailySpend)}`)
    const expected = facts.accountAvgDailySpend + facts.raisedTodayTotal + possibleExtraSpend(facts)
    if (expected > caps.maxDailySpend) return ask(`${label}后一天最多可能花 ${money(expected)} ${facts.currency}，超过上限 ${money(caps.maxDailySpend)}`)
    return { verdict: 'auto', reason: `近 7 天 ROI ${fmt(roi)}、保本 ${fmt(breakEven)}、${facts.orders7d} 单，${label} ${fmt(pct, 1)}% 后一天最多花 ${money(expected)} ${facts.currency}，在上限 ${money(caps.maxDailySpend)} 内` }
  }

  // 目标 ROI 要提到多少是照结算线定的，比原来那条高：提得更多，不自动
  if (facts.kind === 'roi_up' && ok(real) && real > breakEven && roi < breakEven) return ask(`按结算算的保本是 ${fmt(real)}，比原来估的 ${fmt(breakEven)} 高，目标 ROI 提到 ${fmt(facts.to)} 要你点头`)
  if (roi >= breakEven && ok(real) && roi < real) return ask(`近 7 天 ROI ${fmt(roi)}，按结算算的保本是 ${fmt(real)}，可能在亏，${label}要你点头`)
  if (roi >= breakEven) return block(`近 7 天 ROI ${fmt(roi)}，高于保本 ${fmt(breakEven)}，还在赚钱，不${label}`)
  if (facts.orders7d < caps.minOrders) return ask(`近 7 天只有 ${facts.orders7d} 单，不到 ${caps.minOrders} 单，还不能断定亏钱`)
  if (facts.belowBreakEvenDays < LOSING_DAYS) return ask(`7 日 ROI 低于保本才 ${facts.belowBreakEvenDays} 天，不到 ${LOSING_DAYS} 天，先看看`)
  if (facts.kind === 'pause' && roi > breakEven * PAUSE_MARGIN) return ask(`近 7 天 ROI ${fmt(roi)}，只比保本 ${fmt(breakEven)} 低一点，停不停你定`)
  if (facts.accountSpend7d <= 0 || facts.accountSpend7d + EPS < facts.spend7d) return ask(`全部计划花费 ${money(facts.accountSpend7d)} 比这个计划的 ${money(facts.spend7d)} 还少，数对不上，留给你`)
  const share = facts.spend7d / facts.accountSpend7d * 100
  if (share + EPS >= caps.mainSharePct) return ask(`这个计划占近 7 天花费的 ${fmt(share, 1)}%，是主力计划（${caps.mainSharePct}% 以上），${label}要你点头`)
  if (cooling) return ask(coolingText)
  return { verdict: 'auto', reason: `7 日 ROI ${fmt(roi)} 连续 ${facts.belowBreakEvenDays} 天低于保本 ${fmt(breakEven)}，近 7 天 ${facts.orders7d} 单，只占花费 ${fmt(share, 1)}%，自动${label}` }
}

/**
 * 把放量幅度压到上限以内。加预算：新值 ≤ 现值 ×(1+pct%)；降目标 ROI（to 比 from 小）：新值 ≥ 现值 ×(1−pct%)，并留一位小数。
 * 压完的数传给执行：approveRecommendation(id, { budget }) 或 approveRecommendation(id, { roasBid })。
 * 数不对就返回现值（等于不改，checkAdAction 会拦下）。
 */
export function clampRaise(from: number, to: number, pct: number) {
  if (![from, to, pct].every((value) => ok(value)) || from <= 0 || to <= 0) return from
  if (to > from) {
    const limit = from * (1 + pct / 100)
    if (to <= limit + EPS) return to
    // 越南盾这类大数不留小数
    return from >= 1000 ? Math.floor(limit + EPS) : Math.floor(limit * 100 + EPS) / 100
  }
  if (to < from) {
    const limit = from * (1 - pct / 100)
    return to >= limit - EPS ? to : Math.min(from, Math.ceil(limit * 10 - EPS) / 10)
  }
  return from
}

/* ------------------------------------------------------------------ 取数 */

const parse = (value: unknown) => {
  const text = String(value ?? '').trim()
  return /^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : Number.NaN
}

/** 店铺当地的日期；时区不认识就返回空，不拿别的时区凑数 */
export function localDay(timezone: string | undefined, at: number) {
  if (!timezone) return ''
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
  } catch {
    return ''
  }
}

export type AdDay = { date: string; cost: number; revenue: number; orders: number }

/** 从昨天往回数，「截至那天的 7 日 ROI」连续几天低于保本 */
export function countBelowBreakEvenDays(days: AdDay[], dataThrough: string, breakEven: number | null, maxDays = 14) {
  if (!breakEven || breakEven <= 0 || !isDay(dataThrough)) return 0
  let count = 0
  for (; count < maxDays; count += 1) {
    const end = shiftDate(dataThrough, -count)
    const start = shiftDate(end, -6)
    const window = days.filter((day) => day.date >= start && day.date <= end)
    const cost = window.reduce((sum, day) => sum + day.cost, 0)
    // 那天的数没有、或者 7 天都没花钱：连续到此为止
    if (!window.some((day) => day.date === end) || !(cost > 0)) break
    if (!(window.reduce((sum, day) => sum + day.revenue, 0) / cost < breakEven)) break
  }
  return count
}

function actionOf(rec: GmvMaxRecommendation): Pick<AdActionFacts, 'kind' | 'from' | 'to'> | null {
  const type = rec.actionType || 'budget'
  const operation = String(rec.actionPayload?.operationStatus || rec.actionPayload?.operation || '').toUpperCase()
  if (type === 'status') return operation === 'DISABLE' ? { kind: 'pause', from: 1, to: 0 } : null
  if (type === 'creative') return operation === 'REMOVE' ? { kind: 'creative_stop', from: 1, to: 0 } : null
  if (type !== 'budget' && type !== 'roi') return null
  const budget = { from: parse(rec.currentBudget), to: parse(rec.proposedBudget) }
  const roi = { from: parse(rec.currentRoasBid), to: parse(rec.proposedRoasBid) }
  const budgetChanged = budget.from !== budget.to
  const roiChanged = roi.from !== roi.to
  // 一条建议同时动预算和 ROI：一次检查管不住两样，留给人
  if (budgetChanged === roiChanged) return null
  if (budgetChanged) return { kind: budget.to > budget.from ? 'budget_up' : 'budget_down', ...budget }
  return { kind: roi.to > roi.from ? 'roi_up' : 'roi_down', ...roi }
}

/** 开着自动加预算：最高预算 ÷ 基础预算；开着却没给最高预算就是 NaN（会留给你） */
function autoBudgetMultiple(raw: Record<string, any> | undefined) {
  const campaign = raw?.campaign || raw
  if (!campaign?.auto_budget_enabled && !campaign?.auto_budget?.auto_budget_enabled) return 1
  return parse(campaign.auto_budget?.maximum_budget) / parse(campaign.budget)
}

/** 今天到现在一共花了多少（近 7 天花过钱的计划合计）；少一个计划的新数、币种不一样，都算不知道 */
export async function readTodaySpend(now: number): Promise<number | null> {
  const { gmvMaxRepo } = await import('../tiktok-gmv-max/sqlite')
  const campaigns = new Map(gmvMaxRepo.listCampaigns().map((item) => [item.id, item]))
  const bindings = new Map(gmvMaxRepo.listBindings().map((item) => [item.id, item]))
  const day = localDay('Asia/Ho_Chi_Minh', now)
  const spenders = new Set(gmvMaxRepo.listMetricsRange(shiftDate(day, -7), day).filter((item) => parse(item.cost) > 0).map((item) => item.campaignId))
  const currencies = new Set<string>()
  let total = 0
  for (const id of spenders) {
    const binding = bindings.get(campaigns.get(id)?.bindingId || '')
    const today = localDay(binding?.timezone, now)
    if (!today) return null
    currencies.add(String(binding?.currency || ''))
    let latest: { at: number; cost: number } | null = null
    for (const item of gmvMaxRepo.listRealtimeSamplesSplit(id, 'from', today)) {
      const at = item.sampledAt || item.syncedAt
      if ((item.localDate || String(item.statDate).slice(0, 10)) === today && (!latest || at > latest.at)) latest = { at, cost: parse(item.cumulativeCost ?? item.cost) }
    }
    if (!latest || now - latest.at > TODAY_FRESH_MS || !ok(latest.cost)) return null
    total += latest.cost
  }
  return spenders.size && currencies.size === 1 ? total : null
}

/** 返回 null：建议不存在、动作不支持、或者计划现在的值已经和建议里的不一样，都应该留给你 */
export async function buildAdActionFacts(recommendation: string | GmvMaxRecommendation, now: number, raisedTodayTotal: number): Promise<AdActionFacts | null> {
  // 用到时才加载投放库，纯规则的测试不用带数据库
  const { gmvMaxRepo } = await import('../tiktok-gmv-max/sqlite')
  const { policyFor, profitDataSnapshot } = await import('../tiktok-gmv-max/bindingSync')
  const { aggregatedCreativeMetricsForProfit, profitGuardFor } = await import('../tiktok-gmv-max/profitPacing')
  const { listV2Changes } = await import('../tiktok-gmv-max/v2Workspace')

  const rec = typeof recommendation === 'string' ? gmvMaxRepo.getRecommendation(recommendation) : recommendation
  if (!rec) return null
  const action = actionOf(rec)
  if (!action) return null
  const campaigns = new Map(gmvMaxRepo.listCampaigns().map((item) => [item.id, item]))
  const campaign = campaigns.get(rec.campaignId)
  if (!campaign) return null
  if (action.kind !== 'pause' && action.kind !== 'creative_stop'
    && (parse(campaign.budget) !== parse(rec.currentBudget) || parse(campaign.roasBid) !== parse(rec.currentRoasBid))) return null
  const bindings = new Map<string, GmvMaxAccountBinding>(gmvMaxRepo.listBindings().map((item) => [item.id, item]))
  const binding = bindings.get(campaign.bindingId)
  const today = localDay(binding?.timezone, now)
  if (!binding || !today) return null

  // 多取几天：各店时区不同，还要往回数 7 日 ROI
  const rows = new Map<string, { metric: GmvMaxDailyMetric; date: string }>()
  for (const metric of gmvMaxRepo.listMetricsRange(shiftDate(today, -31), shiftDate(today, 1))) {
    const date = String(metric.statDate).slice(0, 10)
    const zone = bindings.get(campaigns.get(metric.campaignId)?.bindingId || '')?.timezone
    // 那天当地还没过完就同步下来的，不是完整的一天
    if (!(localDay(zone, metric.syncedAt) > date)) continue
    const key = `${metric.campaignId}:${date}`
    const current = rows.get(key)
    if (!current || metric.syncedAt > current.metric.syncedAt) rows.set(key, { metric, date })
  }
  const windowStart = shiftDate(today, -7)
  const own: AdDay[] = []
  const latestByAccount = new Map<string, string>()
  const spendingAccounts = new Set<string>()
  const spenders = new Set<string>()
  const currencies = new Set<string>()
  const accountDates = new Set<string>()
  let accountSpend7d = 0
  for (const { metric, date } of rows.values()) {
    const cost = parse(metric.cost)
    const owner = campaigns.get(metric.campaignId)
    if (metric.campaignId === campaign.id) own.push({ date, cost, revenue: parse(metric.grossRevenue), orders: parse(metric.orders) })
    if (date < shiftDate(today, -14) || date >= today) continue
    const account = String(metric.advertiserId || owner?.advertiserId || '')
    if (cost > 0) spendingAccounts.add(account)
    if (date > (latestByAccount.get(account) || '')) latestByAccount.set(account, date)
    if (date < windowStart) continue
    accountSpend7d += cost
    accountDates.add(date)
    if (cost !== 0) {
      spenders.add(metric.campaignId)
      currencies.add(String(bindings.get(owner?.bindingId || '')?.currency || '').trim().toUpperCase())
    }
  }
  const currency = String(binding.currency || '').trim().toUpperCase()
  // 混着几种币的花费不能直接相加，和上限没法比：当成币种不明
  const mixed = [...currencies].some((item) => item !== currency)

  const ownLatest = own.reduce((latest, day) => (day.date < today && day.date > latest ? day.date : latest), '')
  // 花过钱的账户都要看：有一家店停了同步，合计就会偏小
  const dataThrough = !ownLatest ? '' : [...spendingAccounts].map((account) => latestByAccount.get(account) || '').reduce((earliest, date) => (date < earliest ? date : earliest), ownLatest)
  const window = own.filter((day) => day.date >= windowStart && day.date < today)
  const total = (pick: (day: AdDay) => number) => window.reduce((sum, day) => sum + pick(day), 0)
  const spend7d = total((day) => day.cost)
  const revenue7d = total((day) => day.revenue)

  const range = { startDate: shiftDate(today, -30), endDate: shiftDate(today, -1) }
  const profitData = profitDataSnapshot(range, [campaign.id], { creativeMetrics: aggregatedCreativeMetricsForProfit(range, [campaign.id]) })
  const guard = profitGuardFor(campaign, policyFor(campaign.id), profitData)
  const breakEven = guard.complete ? parse(guard.breakEvenRoi) : Number.NaN
  const breakEvenRoi = breakEven > 0 ? breakEven : null

  // 今天花费：花过钱的计划都要有两小时内的数，少一个就当不知道
  let todaySpend: number | null = spenders.size ? 0 : null
  for (const id of spenders) {
    const localToday = localDay(bindings.get(campaigns.get(id)?.bindingId || '')?.timezone, now)
    const sample = localToday ? gmvMaxRepo.listRealtimeSamplesSplit(id, 'from', localToday)
      .filter((item) => (item.localDate || String(item.statDate).slice(0, 10)) === localToday)
      .reduce<{ at: number; cost: number } | null>((latest, item) => {
        const at = item.sampledAt || item.syncedAt
        return !latest || at > latest.at ? { at, cost: parse(item.cumulativeCost ?? item.cost) } : latest
      }, null) : null
    if (!sample || now - sample.at > TODAY_FRESH_MS || !ok(sample.cost)) { todaySpend = null; break }
    todaySpend = (todaySpend || 0) + sample.cost
  }

  // 上次改动：TikTok 上的修改时间、你手动记的、软件改的、日报里目标 ROI 前后不一样，取最近的
  const changes = [remoteModifiedAt(campaign.raw as Record<string, any> | undefined)]
  for (const change of listV2Changes()) if (change.campaignId === campaign.id) changes.push(change.at)
  for (const item of gmvMaxRepo.listRecommendations()) {
    if (item.campaignId === campaign.id && ['budget', 'roi', 'status'].includes(item.actionType || 'budget') && (item.status === 'executed' || item.writeAttempted)) changes.push(item.executedAt || item.updatedAt)
  }
  for (const audit of gmvMaxRepo.listAuditsRange(now - 30 * DAY_MS, now + DAY_MS)) {
    if (audit.campaignId === campaign.id && audit.status === 'succeeded' && /budget|roi|status/.test(audit.action)) changes.push(audit.completedAt || audit.createdAt)
  }
  const days: DiagnosisDay[] = [...rows.values()].filter(({ metric }) => metric.campaignId === campaign.id)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ metric, date }) => {
      const raw = metric.raw as Record<string, any> | undefined
      return { date, cost: 0, grossRevenue: 0, orders: 0, budgetUtilization: 0, targetRoi: parse(raw?.metrics?.roas_bid ?? raw?.roas_bid) || undefined }
    })
  const reported = latestChange({ changes: [], days })
  // 日报只知道是哪天改的，按那天结束算（不能晚于现在）
  if (reported) changes.push(Math.min(now, reported.at + DAY_MS))
  const lastChangeAt = Math.max(0, ...changes.filter((at) => Number.isFinite(at)))

  return {
    ...action,
    campaignId: campaign.id,
    currency: mixed ? '' : currency,
    roi7d: spend7d > 0 && Number.isFinite(revenue7d) ? revenue7d / spend7d : null,
    breakEvenRoi,
    // 出建议时在后台线程算好的，跟着建议走
    settlementBreakEven: Number(rec.evidence?.settlementBreakEven) > 0 ? Number(rec.evidence.settlementBreakEven) : null,
    orders7d: total((day) => day.orders),
    spend7d,
    accountSpend7d,
    accountAvgDailySpend: accountDates.size ? accountSpend7d / accountDates.size : Number.NaN,
    todaySpend,
    raisedTodayTotal,
    lastChangeAt: lastChangeAt > 0 ? lastChangeAt : null,
    belowBreakEvenDays: countBelowBreakEvenDays(own, dataThrough, breakEvenRoi),
    dataThrough,
    today,
    marginKnown: Boolean(guard.complete && breakEvenRoi),
    autoBudgetMultiple: autoBudgetMultiple(campaign.raw as Record<string, any> | undefined),
  }
}
