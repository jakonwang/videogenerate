/**
 * Claude 看投放、改投放。
 *   - 指令里写的「现在是多少」只用来比对，真正的数都从 TikTok 和投放库重新读
 *   - 规则就是店长自己改投放那一套（adGuard）：block 永远不做；要你点头的先不做，把原因带回去，
 *     你看过原因、新指令照抄进 confirmed 才做；记录里要真有更早那次「要你点头」，而且你又说了新的话
 *   - 批准店长的投放待办、撤回一次收紧，也按这套查
 *   - 数据不新、幅度、冷却期、每天次数、每天花费上限这些，写了 confirmed 也不放行
 */
import { randomUUID } from 'node:crypto'
import type { AiManagerAction, AiManagerProposal, AiManagerSettings, AiManagerToolKey } from '../../../../shared/aiManager'
import { aiManagerDayKey } from '../../../../shared/aiManager'
import { plainProblem } from '../../../../shared/managerProblem'
import { blocksNewSuggestion, PENDING_SUGGESTION_MS } from '../../tiktok-gmv-max/changeSafety'
import type { GmvMaxCampaign, GmvMaxDailyMetric, GmvMaxRecommendation } from '../../tiktok-gmv-max/types'
import { checkAdAction, localDay, possibleExtraSpend, type AdActionFacts } from '../adGuard'
import { brakeFor } from '../brakes'
import { deps, errorText, list, text, when, type AdsData, type ManagerSnapshot } from './growthOpsDeps'
import type { ClaudeSkill, ClaudeSkillContext } from './types'

const DAY = 86_400_000
const UNDO_WINDOW = 7 * DAY
const DELETED = /delete/i
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
const same = (a: number, b: number) => Math.abs(a - b) < 0.005
const show = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 })
const storeOf = (data: AdsData, campaign: GmvMaxCampaign) => data.bindings.find((item) => item.id === campaign.bindingId)
/** 授权有效：同一个账户、同一家店有一条能用的连接 */
const connected = (data: AdsData, campaign: GmvMaxCampaign) => {
  const own = storeOf(data, campaign)
  const live = new Set(data.connections.filter((item) => item.state === 'connected').map((item) => item.id))
  return Boolean(own && data.bindings.some((item) => (item.id === own.id || item.active) && item.advertiserId === own.advertiserId && item.storeId === own.storeId && live.has(item.connectionId)))
}

/* ------------------------------------------------------------------ 看 */

async function readAds(command: any, context: ClaudeSkillContext) {
  const now = context.now()
  const day = aiManagerDayKey(now)
  const [data, lines, suggestions, snapshot] = await Promise.all([
    deps.adsData(shift(day, -31), shift(day, 1), now), deps.breakEvens().catch(() => null), deps.adSuggestions(), deps.manager(),
  ])
  const store = text(command.store, 120).toLowerCase()
  const rows = new Map<string, GmvMaxDailyMetric>()
  for (const metric of data.metrics) {
    const key = `${metric.campaignId}:${String(metric.statDate).slice(0, 10)}`
    if (!rows.has(key) || rows.get(key)!.syncedAt < metric.syncedAt) rows.set(key, metric)
  }
  const byCampaign = new Map<string, GmvMaxDailyMetric[]>()
  for (const metric of rows.values()) byCampaign.set(metric.campaignId, [...(byCampaign.get(metric.campaignId) || []), metric])
  const detail = data.campaigns.filter((item) => !DELETED.test(item.operationStatus || '')).flatMap((campaign) => {
    const binding = storeOf(data, campaign)
    if (store && binding?.storeName.trim().toLowerCase() !== store && campaign.storeId !== store) return []
    const today = localDay(binding?.timezone, now)
    // 当天没过完、或同步时那天还没过完的，不算整天
    const days = today ? (byCampaign.get(campaign.id) || []).filter((item) => String(item.statDate).slice(0, 10) < today && localDay(binding?.timezone, item.syncedAt) > String(item.statDate).slice(0, 10)) : []
    const total = (count: number) => {
      const own = days.filter((item) => String(item.statDate).slice(0, 10) >= shift(today, -count))
      if (!own.length) return '没有数据'
      const sum = (pick: (item: GmvMaxDailyMetric) => unknown) => own.reduce((all, item) => all + (Number(pick(item)) || 0), 0)
      const cost = sum((item) => item.cost)
      const gmv = sum((item) => item.grossRevenue)
      return { spend: cost, gmv, orders: sum((item) => item.orders), roi: cost > 0 ? Number((gmv / cost).toFixed(2)) : '还算不出', days: own.length }
    }
    const last30 = total(30)
    if (command.all !== true && campaign.operationStatus !== 'ENABLE' && (typeof last30 === 'string' || !last30.spend)) return []
    const line = lines?.get(campaign.id)
    return [{
      store: binding?.storeName, campaign: campaign.id, name: campaign.name, status: campaign.operationStatus === 'ENABLE' ? '投放中' : '已停', currency: binding?.currency || '币种不明',
      budget: Number(campaign.budget) || 0, targetRoi: Number(campaign.roasBid) || '没设', last7: total(7), last30,
      breakEven: line?.settled ? line.roi : '还算不出', breakEvenGuess: line && !line.settled ? line.roi : undefined,
      dataThrough: days.map((item) => String(item.statDate).slice(0, 10)).sort().pop() || '没有数据',
      auth: connected(data, campaign) ? '有效' : '过期或没连', readAt: when(campaign.lastSyncedAt),
      suggestions: suggestions.filter((item) => item.campaignId === campaign.id && item.status === 'pending' && now - item.createdAt < PENDING_SUGGESTION_MS && item.actionType !== 'session').map((item) => {
        const proposal = snapshot.proposals.find((entry) => entry.key === `gmv:${item.id}` && entry.status === 'pending')
        return { proposal: proposal?.id, what: proposal?.title || item.actionType || 'budget', reason: proposal?.reason, budget: item.proposedBudget !== item.currentBudget ? item.proposedBudget : undefined, targetRoi: item.proposedRoasBid !== item.currentRoasBid ? item.proposedRoasBid : undefined }
      }),
    }]
  }).sort((a, b) => (typeof b.last7 === 'string' ? 0 : b.last7.spend) - (typeof a.last7 === 'string' ? 0 : a.last7.spend))
  const notes = [data.missingStores.length ? `${data.missingStores.join('、')} 不在现在的投放授权里` : '', lines ? '' : '保本线这次没读出来', ...snapshot.brakes.filter((item) => item.scope !== 'all' ? item.scope.startsWith('ads') : true).map((item) => item.reason)].filter(Boolean)
  return { do: 'ads', status: 'done' as const, message: [`${detail.length} 个计划，明细在 detail 里`, ...notes].join('；'), detail: { limits: snapshot.settings.caps.ads, campaigns: detail } }
}

/* ------------------------------------------------------------------ 能不能改 */

const shape = (reason: string) => reason.replace(/[\d.,%]+/g, '#')
/** 你看过原因可以放行的几条，各换成「这条没问题」的数再查下一条；不在这里的一律不放行 */
function relaxations(facts: AdActionFacts): AdActionFacts[] {
  const roi = facts.roi7d ?? 1
  const line = facts.breakEvenRoi || 0
  const real = facts.settlementBreakEven || 0
  if (facts.kind === 'budget_up' || facts.kind === 'roi_down') return [
    { ...facts, roi7d: Math.max(roi, Math.max(line, real) * 2) },
    { ...facts, orders7d: Math.max(facts.orders7d, 1e6) },
  ]
  return [
    ...(facts.marginKnown && line > 0 ? [] : [{ ...facts, marginKnown: true, breakEvenRoi: roi * 2 || 1, settlementBreakEven: undefined }]),
    ...(facts.roi7d === null ? [{ ...facts, roi7d: line / 2 }] : []),
    ...(real > line ? [{ ...facts, breakEvenRoi: real, settlementBreakEven: undefined }] : []),
    { ...facts, orders7d: Math.max(facts.orders7d, 1e6) },
    { ...facts, belowBreakEvenDays: 99 },
    { ...facts, roi7d: Math.min(roi, line / 2) },
    ...(facts.spend7d > 0 && facts.accountSpend7d >= facts.spend7d ? [{ ...facts, accountSpend7d: facts.spend7d * 1e6 }] : []),
  ]
}
/** 一条条查到底：stop 是不能做，ask 是全部要你点头的原因（不只第一条） */
export function judgeAdChange(facts: AdActionFacts, settings: Pick<AiManagerSettings, 'caps'>, now: number): { stop?: string; ask: string[] } {
  const { ads, brakes } = settings.caps
  if (facts.kind !== 'pause') {
    const max = facts.kind === 'roi_down' ? Math.min(10, ads.maxRaisePct) : ads.maxRaisePct
    const pct = Math.abs(facts.to - facts.from) / facts.from * 100
    if (!(pct <= max + 1e-6)) return { stop: `这次改 ${show(pct)}%，一次最多 ${max}%`, ask: [] }
  }
  const check = (value: AdActionFacts) => checkAdAction(value, ads, brakes.staleDays, now)
  const ask: string[] = []
  let current = facts
  for (let step = 0; step < 8; step += 1) {
    const result = check(current)
    if (result.verdict === 'auto') return { ask }
    if (result.verdict === 'block') return { stop: result.reason, ask: [] }
    const next = relaxations(current).find((item) => shape(check(item).reason) !== shape(result.reason))
    if (!next) return { stop: result.reason, ask: [] }
    ask.push(result.reason)
    current = next
  }
  return { stop: '要核对的太多，这次不改', ask: [] }
}

type Change = { what: 'budget' | 'roi' | 'status'; from: number; to: number; kind: AdActionFacts['kind']; tool: AiManagerToolKey; label: string }
const LABEL = { budget: '日预算', roi: '目标 ROI', status: '计划状态' } as const
function changeOf(command: any): Change {
  const what = command.what as Change['what']
  if (!(what in LABEL)) throw new Error('what 只能写 budget（日预算）、roi（目标 ROI）或 status（停计划）')
  if (what === 'status') {
    if (command.to === 'ENABLE') throw new Error('重新打开计划这里不做：没有近几天的数，判断不了该不该开。是店长或 Claude 停的用 ads_undo 撤回，别的你在投放页自己开')
    if (command.from !== 'ENABLE' || command.to !== 'DISABLE') throw new Error('停计划要写 from: "ENABLE"、to: "DISABLE"')
    return { what, from: 1, to: 0, kind: 'pause', tool: 'ads_stop_loss', label: LABEL[what] }
  }
  const { from, to } = command
  if (typeof from !== 'number' || typeof to !== 'number' || !(from > 0) || !(to > 0) || !Number.isFinite(from) || !Number.isFinite(to)) throw new Error('要写现在是多少（from）和改成多少（to），都是大于 0 的数字')
  if (same(from, to)) throw new Error('改前改后一样')
  if (Math.abs(to * 100 - Math.round(to * 100)) > 1e-6) throw new Error('最多两位小数')
  const up = to > from
  const raise = what === 'budget' ? up : !up
  return { what, from, to, kind: what === 'budget' ? (up ? 'budget_up' : 'budget_down') : up ? 'roi_up' : 'roi_down', tool: raise ? 'ads_scale_up' : 'ads_stop_loss', label: LABEL[what] }
}

/** 今天这类改动做了几次：店长自己做的和 Claude 办的合在一起，没做成的也算 */
const usedToday = (snapshot: ManagerSnapshot, tool: AiManagerToolKey, now: number) => snapshot.actions.filter((item) => item.tool === tool && item.by === 'auto' && aiManagerDayKey(item.at) === aiManagerDayKey(now)).length

function notNow(snapshot: ManagerSnapshot, tool: AiManagerToolKey, now: number): string | undefined {
  const { settings } = snapshot
  if (!settings.areas.ads || settings.permissions[tool] === 'off') return '店长设置里关了这类投放改动'
  if (snapshot.running) return '店长正在看店，等它看完再改'
  const brake = brakeFor(snapshot.brakes, tool, 'ads')
  if (brake) return brake.reason
  if (snapshot.paused[tool]) return snapshot.paused[tool]!.reason
  const used = usedToday(snapshot, tool, now)
  if (used >= settings.limits[tool]) return `这类改动今天已经 ${used} 次，到每天 ${settings.limits[tool]} 次的上限了`
  return undefined
}

const refuse = (why: string): never => { throw new Error(`没改：${why}`) }

/** 你真的看过原因又点了头：更早的一份指令里，同一件事回过「要你点头」、原因一样，而且这次你说的话和那次不是同一句 */
async function agreed(command: any, context: ClaudeSkillContext, about: string, reason: string) {
  if (text(command.confirmed, 2000) !== reason) return false
  const records = await deps.records()
  const said = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim()
  const own = records.find((item) => item.id === context.orderId)
  if (!own || !said(own.userSaid)) return false
  return records.some((item) => item.id !== own.id && item.at < own.at && said(item.userSaid) !== said(own.userSaid) && item.results.some(({ detail }) => {
    const asked = detail as { needsConfirm?: boolean; reason?: string; about?: string } | undefined
    return asked?.needsConfirm === true && asked.reason === reason && asked.about === about
  }))
}
const needsConfirm = (name: string, title: string, about: string, reason: string) => ({
  do: name, status: 'failed' as const, message: `没改，要你点头：${title}。原因：${reason}`,
  detail: { needsConfirm: true, reason, about, how: '把原因原样告诉用户；用户看过并同意后，用新编号重发这条，userSaid 写用户这次说的话，confirmed 照抄 reason' },
})
const groupClosed = async (context: ClaudeSkillContext) => Boolean((context.stillOn && !await context.stillOn()) || (context.groupOn && !await context.groupOn('ads')))

/** 从 TikTok 重新读一遍，找到这个计划，授权要有效 */
async function freshCampaign(id: string, startedAt: number, day: string, store?: string) {
  await deps.syncCampaigns().catch((error) => refuse(`从 TikTok 读计划没成功（${plainProblem(errorText(error))}）`))
  const data = await deps.adsData(day, day, startedAt)
  const campaign = data.campaigns.find((item) => item.id === id && !DELETED.test(item.operationStatus || ''))
  if (!campaign) return refuse('没找到这个计划')
  const binding = storeOf(data, campaign)
  if (store !== undefined && (!binding || (binding.storeName.trim().toLowerCase() !== store && binding.storeId !== store))) refuse(`这个计划是「${binding?.storeName || '不知道哪家'}」的，和指令里的店对不上`)
  if (!connected(data, campaign)) refuse('这家店的投放授权过期或没连，要你重新授权')
  if (campaign.lastSyncedAt < startedAt) refuse('这次没从 TikTok 读到这个计划，不敢照旧数改')
  return campaign
}
const raisedToday = (snapshot: ManagerSnapshot, now: number) => snapshot.actions.filter((item) => aiManagerDayKey(item.at) === aiManagerDayKey(now) && item.status !== 'undone').reduce((sum, item) => sum + (item.extraSpend || 0), 0)

/** 改投放前的全部检查：ads_change 和批准投放待办共用。过不了就抛错；ask 是要你点头的原因 */
async function checkChange(change: Change, campaignId: string, store: string | undefined, context: ClaudeSkillContext) {
  const startedAt = context.now()
  const early = notNow(await deps.manager(), change.tool, startedAt)
  if (early) refuse(early)

  // 现在到底是多少，以 TikTok 上刚读到的为准
  const day = aiManagerDayKey(startedAt)
  const campaign = await freshCampaign(campaignId, startedAt, day, store)
  if (campaign.operationStatus !== 'ENABLE') refuse('这个计划现在是停着的')
  const actual = change.what === 'budget' ? Number(campaign.budget) : Number(campaign.roasBid)
  if (change.what !== 'status' && !same(actual, change.from)) refuse(`${change.label}现在是 ${show(actual || 0)}，不是${store === undefined ? '建议' : '指令'}里写的 ${show(change.from)}，要重新看过再改`)
  if ((await deps.adSuggestions(campaign.id)).some((item) => item.status !== 'pending' && blocksNewSuggestion(item, context.now()))) refuse('这个计划上一次改动还没核对完')

  const raising = change.tool === 'ads_scale_up'
  if (raising) await deps.syncToday().catch((error) => refuse(`今天花了多少没读到（${plainProblem(errorText(error))}）`))
  const line = (await deps.breakEvens().catch(() => new Map<string, { roi: number; settled: boolean }>())).get(campaign.id)
  const now = context.now()
  const snapshot = await deps.manager()
  const late = notNow(snapshot, change.tool, now)
  if (late) refuse(late)
  const raised = raisedToday(snapshot, now)
  // 只借它的形状去取数：现值来自刚读到的计划，花费、成交、保本线由 adGuard 从投放库重新算
  const status = change.what === 'status'
  const draft: GmvMaxRecommendation = {
    id: `claude:${context.orderId}`, campaignId: campaign.id, bindingId: campaign.bindingId, kind: raising ? 'scale_up' : 'scale_down', actionType: change.what, status: 'pending', risk: 'low', preset: 'roi_guard',
    currentBudget: campaign.budget, proposedBudget: change.what === 'budget' ? change.to.toFixed(2) : campaign.budget, currentRoasBid: campaign.roasBid, proposedRoasBid: change.what === 'roi' ? change.to.toFixed(2) : campaign.roasBid,
    reason: '', evidence: { startDate: day, endDate: day, metricIds: [], consecutiveDays: 0, totalOrders: '0', averageRoi: '0', averageBudgetUtilization: '0', targetRoi: campaign.roasBid, dataFreshness: 'preliminary', ...(line?.settled ? { settlementBreakEven: String(line.roi) } : {}) },
    actionPayload: status ? { operationStatus: 'DISABLE' } : {}, autoExecutable: false, idempotencyKey: '', createdAt: now, updatedAt: now,
  } as GmvMaxRecommendation
  const facts = await deps.adFacts(draft, now, raised).catch(() => null)
  if (!facts || facts.kind !== change.kind || facts.campaignId !== campaign.id || !same(facts.from, change.from) || !same(facts.to, change.to)) return refuse('要核对的数取不全')
  const verdict = judgeAdChange(facts, snapshot.settings, now)
  if (verdict.stop) refuse(verdict.stop)
  if (raising) {
    const margin = 100 / Math.max(facts.breakEvenRoi || 0, facts.settlementBreakEven || 0)
    if (margin < snapshot.settings.goals.minMarginPct) refuse(`利润率 ${show(margin)}%，低于你设的底线 ${snapshot.settings.goals.minMarginPct}%`)
  }
  const tried = snapshot.actions.some((item) => item.tool === change.tool && item.by === 'approved' && item.status === 'done' && item.change?.label === change.label && item.key?.startsWith('gmv:'))
  const reason = [...(tried ? [] : ['这类改动还没真做成过，第一次要你点头']), ...verdict.ask].join('；')
  const title = status ? `暂停计划「${campaign.name}」` : `${change.label} ${show(change.from)} → ${show(change.to)}「${campaign.name}」`
  const about = `${campaign.id}:${change.what}:${change.from}:${change.to}`
  return { campaign, facts, reason, title, about, now, day, status }
}

async function changeAds(command: any, context: ClaudeSkillContext) {
  const change = changeOf(command)
  const { campaign, facts, reason, title, about, now, day, status } = await checkChange(change, text(command.campaign, 40), text(command.store, 120).toLowerCase(), context)
  if (reason && !await agreed(command, context, about, reason)) return needsConfirm('ads_change', title, about, reason)
  if (await groupClosed(context)) refuse('投放这组开关关掉了')

  const action: AiManagerAction = {
    id: randomUUID(), at: now, key: `claude:ads:${campaign.id}:${change.what}:${context.orderId}`, tool: change.tool, title, reason: `Claude 办的${reason ? `，你看过原因后同意：${reason}` : ''}`,
    change: { label: change.label, from: status ? '投放中' : show(change.from), to: status ? '暂停' : show(change.to) }, by: 'auto', status: 'running', result: '正在改。一直停在这里就是改到一半软件关了，先去投放页核对',
    route: '/plugins/tiktok-gmv-max-optimizer', target: { kind: 'campaign', id: campaign.id }, extraSpend: possibleExtraSpend(facts) || undefined,
  }
  // 先记下再动手：半路断了也占今天的次数，不会再改一遍
  await deps.recordAction(action)
  try {
    const done = await deps.applyAd({ campaignId: campaign.id, ...(status ? { operationStatus: 'DISABLE' } : change.what === 'budget' ? { budget: change.to } : { roasBid: change.to }) })
    const after = (await deps.adsData(day, day, now)).campaigns.find((item) => item.id === campaign.id)
    const matches = done?.status === 'executed' && done.platformStateVerified && after && (status ? after.operationStatus === 'DISABLE' : same(Number(change.what === 'budget' ? after.budget : after.roasBid), change.to))
    const undo = done?.status === 'executed' && done.reversible ? { kind: 'gmv_rollback' as const, recommendationId: done.id, until: context.now() + UNDO_WINDOW } : undefined
    await deps.recordAction({ ...action, status: 'done', result: matches ? '已改好，并核对了 TikTok 上的实际状态' : '改了，但读回来对不上，先去投放页看一眼', undo })
    return { do: 'ads_change', status: matches ? 'done' as const : 'partial' as const, message: matches ? `${title}：改好了，TikTok 上核对过` : `${title}：提交了，但读回来对不上，先到投放页看一眼，别再改`, detail: { action: action.id, canUndo: Boolean(undo) } }
  } catch (error) {
    const last = (await deps.adSuggestions(campaign.id).catch(() => [])).filter((item) => item.createdAt >= now && item.actionPayload?.source === 'manual').sort((a, b) => b.createdAt - a.createdAt)[0]
    // 肯定没写出去的才说没改；说不准的不让重做
    const unsure = !last || Boolean(last.writeAttempted && !last.platformStateVerified)
    const why = plainProblem(errorText(error))
    await deps.recordAction({ ...action, status: 'failed', extraSpend: unsure ? action.extraSpend : undefined, result: unsure ? `说不准改没改成（${why}），先去投放页核对` : `没改成：${why}` })
    return { do: 'ads_change', status: unsure ? 'partial' as const : 'failed' as const, message: unsure ? `${title}：说不准改没改成（${why}），先到投放页看一眼，别再改` : `${title}：没改成，${why}`, detail: { action: action.id } }
  }
}

/** 批准店长的投放待办之前：和 ads_change 一样查；返回结果就是先不批 */
export async function checkAdProposal(item: Pick<AiManagerProposal, 'key' | 'tool' | 'title'>, command: any, context: ClaudeSkillContext) {
  const id = item.key.startsWith('gmv:') ? item.key.slice(4) : ''
  const rec = id ? (await deps.adSuggestions()).find((entry) => entry.id === id) : undefined
  if (!rec || rec.status !== 'pending') return refuse('这条投放建议已经处理过或找不到了')
  if (context.now() - rec.createdAt >= PENDING_SUGGESTION_MS) refuse('这条投放建议放太久了，等店长出新的')
  const tool = item.tool
  if (tool === 'reminder') return undefined
  const type = rec.actionType || 'budget'
  const operation = String(rec.actionPayload?.operationStatus || rec.actionPayload?.operation || '').toUpperCase()
  let reason: string
  let about: string
  if (type === 'creative') {
    if (operation !== 'REMOVE') refuse('加素材、换素材要你自己批')
    const early = notNow(await deps.manager(), tool, context.now())
    if (early) refuse(early)
    const startedAt = context.now()
    await freshCampaign(rec.campaignId, startedAt, aiManagerDayKey(startedAt))
    const late = notNow(await deps.manager(), tool, context.now())
    if (late) refuse(late)
    reason = '只有计划的数，没有这条素材自己的数，停素材要你点头'
    about = `${rec.campaignId}:creative:${rec.id}`
  } else {
    const budget = [Number(rec.currentBudget), Number(rec.proposedBudget)] as const
    const roi = [Number(rec.currentRoasBid), Number(rec.proposedRoasBid)] as const
    let change: Change
    if (type === 'status') change = changeOf({ what: 'status', from: 'ENABLE', to: operation })
    else if (type === 'budget' || type === 'roi') {
      if (same(...budget) === same(...roi)) return refuse('这条同时改预算和目标 ROI，或看不出改什么，要你自己批')
      const [from, to] = same(...budget) ? roi : budget
      change = changeOf({ what: same(...budget) ? 'roi' : 'budget', from, to })
    } else return refuse('这类投放改动要你自己批')
    if (change.tool !== item.tool) refuse('这条待办和投放建议对不上')
    ;({ reason, about } = await checkChange(change, rec.campaignId, undefined, context))
  }
  if (reason && !await agreed(command, context, about, reason)) return needsConfirm('approve', item.title, about, reason)
  if (await groupClosed(context)) refuse('投放这组开关关掉了')
  return undefined
}

/** 撤回一次收紧（降预算、提目标 ROI、停计划、停素材）等于放量：看刹车和今天的花费上限，返回一天最多可能多花多少 */
async function checkUndoRaise(action: AiManagerAction, context: ClaudeSkillContext) {
  const no = (why: string): never => { throw new Error(`没撤：${why}`) }
  const stopped = (snapshot: ManagerSnapshot) => {
    const why = brakeFor(snapshot.brakes, 'ads_scale_up', 'ads')?.reason || snapshot.paused.ads_scale_up?.reason
    if (why) no(why)
    if (snapshot.settings.caps.ads.maxDailySpend <= 0) no('每天花费上限还是 0（没填），撤回会多花钱')
  }
  stopped(await deps.manager())
  const rec = (await deps.adSuggestions()).find((item) => item.id === action.undo!.recommendationId)
  if (!rec) return no('找不到当时改了什么，算不出撤回会多花多少')
  const startedAt = context.now()
  const day = aiManagerDayKey(startedAt)
  const campaign = await freshCampaign(rec.campaignId, startedAt, day)
  await deps.syncToday().catch((error) => no(`今天花了多少没读到（${plainProblem(errorText(error))}）`))
  const now = context.now()
  const snapshot = await deps.manager()
  stopped(snapshot)
  // 只借「停计划」的形状取花费，不真的停
  const facts = await deps.adFacts({ ...rec, actionType: 'status', actionPayload: { operationStatus: 'DISABLE' } }, now, raisedToday(snapshot, now)).catch(() => null)
  if (!facts || facts.campaignId !== campaign.id || !/^[A-Z]{3}$/.test(facts.currency || '')) return no('要核对的数取不全')
  const type = rec.actionType || 'budget'
  const daily = facts.spend7d / 7
  const times = Math.max(1, facts.autoBudgetMultiple ?? 1)
  const budget = Number(campaign.budget)
  const extra = type === 'status' ? budget * times
    : type === 'creative' ? daily
      : Math.max(0, Number(rec.currentBudget) - budget) * times + (Number(rec.currentRoasBid) < Number(campaign.roasBid) ? daily : 0)
  const max = snapshot.settings.caps.ads.maxDailySpend
  if (facts.todaySpend === null) no('今天花了多少还不知道，没法和上限比')
  const total = Math.max(facts.todaySpend!, facts.accountAvgDailySpend) + facts.raisedTodayTotal + extra
  if (!Number.isFinite(total)) no('要核对的数取不全')
  if (total > max) no(`撤回后一天最多可能花 ${show(total)} ${facts.currency}，超过上限 ${show(max)}`)
  return { extra, campaignId: campaign.id }
}

async function undoAds(command: any, context: ClaudeSkillContext) {
  const id = text(command.action, 60)
  const snapshot = await deps.manager()
  const action = snapshot.actions.find((item) => item.id === id)
  if (!action || !['ads_scale_up', 'ads_stop_loss'].includes(action.tool)) throw new Error('没找到这条投放记录')
  if (!action.undo || action.status !== 'done' || action.undoneAt || action.undo.until < context.now()) throw new Error('这条不能撤：撤过了、过了 7 天，或本来就撤不回')
  if (snapshot.running) throw new Error('店长正在看店，等它看完再撤')
  const raise = action.tool === 'ads_stop_loss' ? await checkUndoRaise(action, context) : undefined
  if (await groupClosed(context)) throw new Error('没撤：投放这组开关关掉了')
  // 撤回收紧也占今天的放量额度，先记下再动手
  const row: AiManagerAction | undefined = raise && {
    id: randomUUID(), at: context.now(), key: `claude:ads_undo:${raise.campaignId}:${context.orderId}`, tool: 'ads_scale_up', title: `撤回「${action.title}」`, reason: 'Claude 办的', by: 'auto', status: 'running',
    result: '正在撤。一直停在这里就是撤到一半软件关了，先去投放页核对', route: '/plugins/tiktok-gmv-max-optimizer', target: { kind: 'campaign', id: raise.campaignId }, extraSpend: raise.extra || undefined,
  }
  if (row) await deps.recordAction(row)
  try {
    await deps.undo(id)
    if (row) await deps.recordAction({ ...row, status: 'done', result: '已撤回' })
  } catch (error) {
    if (row) await deps.recordAction({ ...row, status: 'failed', result: `没确认撤好（${plainProblem(errorText(error))}），先去投放页核对` })
    return { do: 'ads_undo', status: 'partial' as const, message: `「${action.title}」没确认撤好（${plainProblem(errorText(error))}），先到投放页看一眼，别再撤` }
  }
  return { do: 'ads_undo', status: 'done' as const, message: `已撤回「${action.title}」，TikTok 上核对过` }
}

export const adsSkills: ClaudeSkill[] = [
  { do: 'ads', group: 'read', about: '看各投放计划：预算、目标 ROI、近 7/30 天花费成交、真实保本 ROI、数据到哪天、授权、待批建议。store 不写就看全部，all 写 true 连停了的也列', example: { do: 'ads', store: 'LUMÉE JEWELRY' }, max: 3, run: readAds },
  {
    do: 'ads_change', group: 'ads', about: '改一个计划的日预算、目标 ROI，或停掉它。from 写现在的值，对不上就不改。回「要你点头」时把原因原样告诉用户，用户同意后用新编号重发，userSaid 写用户新说的话，confirmed 照抄原因。不能重新打开计划',
    example: { do: 'ads_change', store: 'LUMÉE JEWELRY', campaign: '1234567890', what: 'budget', from: 1000000, to: 1100000 }, max: 3,
    check: (command) => { if (!text(command.store) || !text(command.campaign)) throw new Error('要写哪家店（store）、哪个计划（campaign 编号）'); changeOf(command) },
    run: changeAds,
  },
  {
    do: 'ads_undo', group: 'ads', about: '撤回一次投放改动（7 天内）。撤回降预算、停计划这类会多花钱，过不了每天花费上限就不撤。action 用 actions 里列出的编号', example: { do: 'ads_undo', action: '做过的事的编号' }, max: 3,
    check: (command) => { if (!text(command.action) || list(command.action).length) throw new Error('没写要撤哪一条（action）') },
    run: undoAds,
  },
]
