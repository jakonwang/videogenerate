/**
 * AI 店长（一期，跑在电脑主进程）：每天到点看一遍，权限内的自己做，超出的放进「待批准」，每件事都记进「做过的事」。
 *
 * 护栏顺序（全部在代码里）：区域开关 → 这件事的权限（不做的直接不提）→ 工作方式（只建议就全部等批准）
 *   → 权限是等批准 → 今天自动做的次数到上限 → 本月生成任务到上限 → 才自动执行。
 * 你批准的不受每日上限限制（那是你自己的决定）；你拒绝的 7 天内不再提。
 * 代替原来的「每日自动驾驶」：首次读取时把它的设置搬过来，以后由这里定时运行。
 */
import { randomUUID } from 'node:crypto'
import {
  AI_MANAGER_CREATOR_TOOLS,
  AI_MANAGER_TOOLS,
  aiManagerDayKey,
  aiManagerTool,
  normalizeAiManagerSettings,
  type AiManagerAction,
  type AiManagerApproveOptions,
  type AiManagerCreatorReport,
  type AiManagerAlert,
  type AiManagerChatMessage,
  type AiManagerCheck,
  type AiManagerPause,
  type AiManagerProposal,
  type AiManagerReview,
  type AiManagerRun,
  type AiManagerSettings,
  type AiManagerState,
  type AiManagerStats,
  type AiManagerToolKey,
  type AiManagerInsights,
  type AiManagerTarget,
} from '../../../shared/aiManager'
import { normalizeAutopilotSettings, type AutopilotDay, type AutopilotSettings } from '../../../shared/autopilot'
import { createJsonStore } from '../content-hub/stores'
import { autopilot, autopilotRunStatus, generateProposals, startAutopilotRun } from '../content-hub/autopilot'
import { gmvDataVersion, gmvMaxRepo } from '../tiktok-gmv-max/sqlite'
import { prepareAdMoney, adMoney } from '../tiktok-gmv-max/adCurrency'
import { gmvMaxWorkerClient } from '../tiktok-gmv-max/workerClient'
import { cloneRepo } from '../clone/repo'
import { generateChatCompletion } from '../clone/unifiedChat'
import { candidatesFromAutopilot, candidatesFromCloneRefs, candidatesFromGmv, candidatesFromMissingCost, candidatesFromPublish, candidatesFromResearch, finalizeCandidates, type CandidatePayload, type CloneNeed, type CloneReference, type ManagerCandidate } from './candidates'
import { computeGoalPlan, computeProfit, delegationTips } from './plan'
import { computeHealth, creativeBoard, dueForOutcome, evaluateOutcome, outcomeSummary, productBoard, savedMinutes, type CreativeDay, type ProductDay, type RangeTotals } from './insights'
import { reviewInbox } from '../content-hub/reviewInbox'
import { readProductMargins } from '../content-hub/productMargin'
import { productCodesService } from '../product-codes/service'
import { productResearchService } from '../product-research/service'
import { productLaunchService } from '../product-launch/service'
import { publishMatrixService } from '../tiktok-publisher/matrix'
import { creatokPublisherRepo } from '../tiktok-publisher/repo'
import { planDay, ruleBrief, type CompleteFn } from './brain'
import { BREAKER_PAUSE_MS, findAlerts, shouldPause, type GmvAlertInput } from './watch'
import { aiReview, answerQuestion, ruleReview, type ReviewInput } from './review'
import { existsSync } from 'node:fs'
import { competitorRadar } from '../content-hub/competitorRadar'
import { radarAuthorName, radarMetricLabel, radarMetricValue } from '../../../shared/competitorRadar'
import { contentIndex } from '../content-hub/contentIndex'
import { lineage, performanceLinkStore } from '../content-hub/stores'
import { verdictFor } from '../content-hub/performance'
import { productsRepo } from '../products/repo'
import { getAutoCloneStatus, startAutoClone, type AutoCloneResult } from '../clone/autoClone'
import { readAdCoverage } from '../tiktok-gmv-max/coverage'
import { applyCreatorDecision, creatorCandidates, creatorReport, executeCreator } from './creators'

const DAY = 86_400_000
const PROPOSAL_TTL = 2 * DAY
const SKIP_MEMORY = 7 * DAY
const UNDO_WINDOW = 7 * DAY
const KEEP_RUNS = 60
const KEEP_PROPOSALS_DAYS = 14
const KEEP_ACTIONS = 500
const HOUR = 3_600_000
const KEEP_ALERTS = 200
const KEEP_CHECKS = 72
const KEEP_REVIEWS = 12
const KEEP_CHAT = 60
/** 复刻爆款：同一个商品 + 同一条参考 14 天内不重复；参考雷达最近 14 天的爆款 */
const CLONE_REPEAT_MS = 14 * DAY
const CLONE_NEED_KINDS = new Set(['replenish', 'scale_winner', 'more_content'])

type AdTotals = { gmv: number; cost: number }
type AdSnapshot = AdTotals & Pick<AiManagerStats, 'adSource' | 'dataThrough' | 'currency' | 'recent' | 'adIssue'>

const shiftDay = (day: string, days: number) => {
  const [y, m, d] = day.split('-').map(Number)
  return aiManagerDayKey(new Date(y!, m! - 1, d! + days).getTime())
}

// 币种规则（全软件一样）：所有店铺同一个币种就用当地币种；混了币种就每个账户先换成人民币再相加
function campaignTotals(from: string, to: string) {
  const money = adMoney()
  const totals: AdTotals = { gmv: 0, cost: 0 }
  // 没在同步的店不算（不然本期少了它们，看起来像下滑）
  const skip = new Set(readAdCoverage().missing.map((item) => item.advertiserId))
  for (const row of gmvMaxRepo.listMetricsRange(from, to)) {
    if (skip.has(String(row.advertiserId))) continue
    const factor = money.advertiserFactor(row.advertiserId)
    totals.gmv += (Number(row.grossRevenue) || 0) * factor
    totals.cost += (Number(row.cost) || 0) * factor
  }
  return { currency: money.currency, ...totals }
}

function creativeTotals(from: string, to: string) {
  const row = gmvMaxRepo.creativeTotalsRange(from, to)
  return { gmv: row.revenue, cost: row.cost }
}

/** 一段日期的投放合计：计划日报优先，没有就用素材日报 */
function adRangeTotals(from: string, to: string) {
  const byCampaign = campaignTotals(from, to)
  if (byCampaign.gmv || byCampaign.cost) return byCampaign
  return { currency: byCampaign.currency, ...creativeTotals(from, to) }
}

/** 投放数据快照：本月合计（计划日报优先，缺了用素材日报）、最近 7 天、数据是否断了 */
function readAdSnapshot(fromDay: string, toDay: string, now: number): AdSnapshot {
  const latest = gmvMaxRepo.latestMetricDays()
  const dataThrough = [latest.campaign, latest.creative].filter(Boolean).sort().pop() || ''

  const month = campaignTotals(fromDay, toDay)
  let source: AdSnapshot['adSource'] = 'campaign'
  let totals: AdTotals = month
  if (!month.gmv && !month.cost) {
    totals = creativeTotals(fromDay, toDay)
    source = totals.gmv || totals.cost ? 'creative' : 'none'
  }
  let recent: AdSnapshot['recent'] = null
  if (dataThrough) {
    const from = shiftDay(dataThrough, -6)
    const byCampaign = campaignTotals(from, dataThrough)
    const pick = byCampaign.gmv || byCampaign.cost ? byCampaign : creativeTotals(from, dataThrough)
    if (pick.gmv || pick.cost) recent = { gmv: pick.gmv, cost: pick.cost, from, to: dataThrough }
  }
  const currency = month.currency

  // 授权过期：连接还标着已连接，但授权时间已经过了，之后就同步不到数据
  let adIssue: AdSnapshot['adIssue'] = null
  const expired = gmvMaxRepo.listConnections()
    .filter((item) => item.state === 'connected' && Number(item.expiresAt) > 0 && Number(item.expiresAt) < now)
    .sort((a, b) => Number(b.expiresAt) - Number(a.expiresAt))[0]
  const anyValid = gmvMaxRepo.listConnections().some((item) => item.state === 'connected' && (!item.expiresAt || Number(item.expiresAt) >= now))
  const missing = readAdCoverage(now).missing
  if (expired && !anyValid) adIssue = { kind: 'auth_expired', since: aiManagerDayKey(Number(expired.expiresAt)) }
  else if (missing.length) adIssue = { kind: 'missing_stores', since: missing[0]!.lastDataDate, stores: missing.map((item) => item.storeName) }
  else if (dataThrough && dataThrough < shiftDay(aiManagerDayKey(now), -2)) adIssue = { kind: 'stale', since: dataThrough }
  return { ...totals, adSource: source, dataThrough, currency, recent, adIssue }
}

type StoredProposal = AiManagerProposal & { payload: CandidatePayload; target?: AiManagerTarget }
type Db = {
  schemaVersion: 1
  settings: AiManagerSettings
  migrated: boolean
  runs: AiManagerRun[]
  proposals: StoredProposal[]
  actions: AiManagerAction[]
  skipped: Array<{ key: string; title: string; at: number }>
  alerts: AiManagerAlert[]
  checks: AiManagerCheck[]
  paused: Partial<Record<AiManagerToolKey, AiManagerPause>>
  reviews: AiManagerReview[]
  lessons: string[]
  chat: AiManagerChatMessage[]
  /** 已经提议过上新、上过新的选品结果（不再重复提） */
  launched: Record<string, number>
  /** 你点了「不用」的放权建议（30 天内不再提） */
  dismissedTips: Partial<Record<AiManagerToolKey, number>>
  /** 每天一个店铺健康分（看比上周涨跌） */
  health: Array<{ day: string; score: number }>
}

const store = createJsonStore<Db>('ai-manager.json', () => ({ schemaVersion: 1, settings: normalizeAiManagerSettings(), migrated: false, runs: [], proposals: [], actions: [], skipped: [], alerts: [], checks: [], paused: {}, reviews: [], lessons: [], chat: [], launched: {}, dismissedTips: {}, health: [] }), (db) => ({
  schemaVersion: 1,
  settings: normalizeAiManagerSettings(db?.settings),
  migrated: Boolean(db?.migrated),
  runs: Array.isArray(db?.runs) ? db.runs : [],
  proposals: Array.isArray(db?.proposals) ? db.proposals : [],
  actions: Array.isArray(db?.actions) ? db.actions : [],
  skipped: Array.isArray(db?.skipped) ? db.skipped : [],
  alerts: Array.isArray(db?.alerts) ? db.alerts : [],
  checks: Array.isArray(db?.checks) ? db.checks : [],
  paused: db?.paused && typeof db.paused === 'object' ? db.paused : {},
  reviews: Array.isArray(db?.reviews) ? db.reviews : [],
  lessons: Array.isArray(db?.lessons) ? db.lessons : [],
  chat: Array.isArray(db?.chat) ? db.chat : [],
  launched: db?.launched && typeof db.launched === 'object' ? db.launched : {},
  dismissedTips: db?.dismissedTips && typeof db.dismissedTips === 'object' ? db.dismissedTips : {},
  health: Array.isArray(db?.health) ? db.health : [],
}))

/* ------------------------------------------------------------------ 依赖（测试可替换） */

type Deps = {
  now: () => number
  autopilotSettings: () => Promise<AutopilotSettings>
  autopilotProposals: (now: number, history: AutopilotDay[], settings: AutopilotSettings) => Promise<import('../../../shared/autopilot').AutopilotProposal[]>
  gmv: () => { recommendations: import('../tiktok-gmv-max/types').GmvMaxRecommendation[]; campaigns: import('../tiktok-gmv-max/types').GmvMaxCampaign[] }
  adTotals: (fromDay: string, toDay: string, now: number) => AdSnapshot
  startVariant: (proposal: import('../../../shared/autopilot').AutopilotProposal) => Promise<{ runId: string; conversationId: string }>
  variantStatus: (runId: string) => Promise<{ status: string; error?: string }>
  approveGmv: (id: string) => Promise<{ status?: string; lastError?: string }>
  rejectGmv: (id: string) => Promise<unknown>
  rollbackGmv: (id: string) => Promise<{ status?: string; lastError?: string }>
  complete: CompleteFn
  /** TikTok 投放授权：有效 / 过期 / 没连 */
  adConnection: () => 'valid' | 'expired' | 'none'
  /** 同步 GMV MAX 投放数据（和 GMV MAX 页面的「同步」按钮同一个任务） */
  syncAds: () => Promise<void>
  /** GMV MAX 自己算的告警：亏钱 / 超速 / 素材疲劳 */
  gmvAlerts: () => GmvAlertInput[] | Promise<GmvAlertInput[]>
  /** 一段日期的投放合计（复盘用） */
  adRange: (from: string, to: string) => { gmv: number; cost: number; currency: string }
  /** 按 TikTok 商品的成交额和花费、有成本的商品的利润率、商品名（算利润用） */
  profitRows: (from: string, to: string) => Array<{ productId: string; revenue: number; cost: number }>
  margins: (productIds: string[]) => Map<string, { marginRate: number }>
  productNames: () => Promise<Map<string, string>>
  /** 选品方案里标成候选的商品 */
  researchPicks: () => Promise<Array<{ resultId: string; title: string; imagePath: string; priceText: string; salesText?: string; schemeName: string; market: string }>>
  /** 一键上新 */
  launch: (payload: Extract<CandidatePayload, { type: 'launch' }>) => Promise<{ jobId: string }>
  /** 还没发出去的发布草稿、能发的矩阵账号、错峰分发 */
  publishDrafts: () => Promise<Array<{ id: string; title?: string }>>
  matrixAccounts: (today: string) => Promise<Array<{ uid: string; name?: string }>>
  distribute: (taskIds: string[], accounts: Array<{ uid: string; name?: string }>) => Promise<{ count: number }>
  /** 复刻爆款：能用的参考视频（竞品雷达的爆款 + 自己出过单的复刻成片）、商品分类 */
  cloneReferences: (now: number) => Promise<CloneReference[]>
  productCategories: () => Promise<Map<string, string>>
  /** 无人值守复刻：开跑（马上返回项目 id）、查进度、做完登记进内容库 */
  startClone: (payload: Extract<CandidatePayload, { type: 'clone' }>) => Promise<{ projectId: string }>
  cloneStatus: (projectId: string) => Promise<Pick<AutoCloneResult, 'status' | 'error' | 'finalVideoPath' | 'shotReports'>>
  registerClone: (input: { projectId: string; productId: string; sourceRef: string; finalVideoPath?: string }) => Promise<void>
  /** 看板：每个商品每天、每条视频素材每天的数；商品图；商品库 id → TikTok 商品 id */
  productDaily: (from: string, to: string) => ProductDay[]
  creativeDaily: (from: string, to: string) => CreativeDay[]
  productImages: (ids: string[]) => Map<string, { name: string; imageUrl: string }>
  localProducts: () => Promise<Map<string, { name: string; tiktokIds: string[]; cover?: string }>>
  /** 审核收件箱里等你看的、发布记录（看发布节奏） */
  reviewPending: () => Promise<number>
  publishTasks: () => Promise<Array<{ state: string; updatedAt: number }>>
  /** 一段日期某个投放计划 / 某些商品的成交和花费（核对效果用） */
  campaignRange: (campaignId: string, from: string, to: string) => RangeTotals
  productsRange: (ids: string[], from: string, to: string) => RangeTotals
}

/**
 * 投放汇总查询要扫几百 MB 的素材日报，每次 0.3～1 秒，而且是同步查询会卡住整个软件。
 * 店长状态被侧边栏、首页、云同步（每分钟）反复读：投放库没写过新数据就直接用上次的结果，最多 5 分钟重算一次。
 */
const AD_READ_TTL = 5 * 60_000
const adReadCache = new Map<string, { version: number; at: number; value: unknown }>()
function memoAdRead<T>(key: string, compute: () => T): T {
  const version = gmvDataVersion()
  const now = Date.now()
  const hit = adReadCache.get(key)
  if (hit && hit.version === version && now - hit.at < AD_READ_TTL) return hit.value as T
  const value = compute()
  if (adReadCache.size > 50) adReadCache.clear()
  adReadCache.set(key, { version, at: now, value })
  return value
}

const defaultDeps: Deps = {
  now: () => Date.now(),
  autopilotSettings: async () => autopilot.settings(),
  autopilotProposals: async (now, history, settings) => generateProposals(now, history, settings),
  gmv: () => {
    try {
      return { recommendations: gmvMaxRepo.listRecommendations(), campaigns: gmvMaxRepo.listCampaigns() }
    } catch {
      return { recommendations: [], campaigns: [] }
    }
  },
  adTotals: (fromDay, toDay, now) => {
    try {
      return memoAdRead(`adTotals|${fromDay}|${toDay}|${aiManagerDayKey(now)}`, () => readAdSnapshot(fromDay, toDay, now))
    } catch {
      return { gmv: 0, cost: 0, adSource: 'none', dataThrough: '', currency: '', recent: null, adIssue: null }
    }
  },
  startVariant: async (proposal) => startAutopilotRun(proposal),
  variantStatus: async (runId) => autopilotRunStatus(runId),
  // 投放的读写都交给 GMV MAX 的后台线程（和投放页面一样）：在主进程里跑会把几十万行素材日报读进主线程，整个软件卡死
  approveGmv: async (id) => gmvMaxWorkerClient.call<{ status?: string; lastError?: string }>('approveRecommendation', [id]),
  rejectGmv: async (id) => gmvMaxWorkerClient.call('rejectRecommendation', [id]),
  rollbackGmv: async (id) => gmvMaxWorkerClient.call<{ status?: string; lastError?: string }>('rollbackAction', [id]),
  adConnection: () => {
    try {
      const connected = gmvMaxRepo.listConnections().filter((item) => item.state === 'connected')
      if (!connected.length) return 'none'
      return connected.some((item) => !item.expiresAt || Number(item.expiresAt) >= Date.now()) ? 'valid' : 'expired'
    } catch {
      return 'none'
    }
  },
  syncAds: async () => {
    await gmvMaxWorkerClient.call('runSyncJob', [{ action: 'data' }])
    // 数据是后台线程写的，主进程的写库计数不会变：同步完清掉投放汇总缓存，马上用新数据
    adReadCache.clear()
  },
  gmvAlerts: async () => {
    try {
      return await gmvMaxWorkerClient.call<GmvAlertInput[]>('getAlerts')
    } catch {
      return []
    }
  },
  adRange: (from, to) => {
    try {
      return adRangeTotals(from, to)
    } catch {
      return { gmv: 0, cost: 0, currency: '' }
    }
  },
  profitRows: (from, to) => {
    try {
      return memoAdRead(`profitRows|${from}|${to}`, () => gmvMaxRepo.creativeTotalsByProduct(from, to))
    } catch {
      return []
    }
  },
  margins: (productIds) => readProductMargins(productIds),
  productNames: async () => {
    const map = new Map<string, string>()
    try {
      for (const product of await productCodesService.linkedProducts()) for (const id of product.tiktokProductIds || []) map.set(String(id), product.name)
    } catch {
      /* 商品库读不到：用 TikTok 商品 id 显示 */
    }
    return map
  },
  researchPicks: async () => productResearchService.launchCandidates(),
  launch: async (payload) => {
    const job = await productLaunchService.create({ markets: payload.markets, options: {}, items: [{ source: 'upload', imagePath: payload.imagePath, name: payload.name, price: payload.price }] }) as { id?: string }
    return { jobId: String(job?.id || '') }
  },
  publishDrafts: async () => (await creatokPublisherRepo.list())
    .filter((task) => task.state === 'draft' && task.kind !== 'photo' && !task.scheduleAt && (!task.variant || task.variant.status === 'ready'))
    .map((task) => ({ id: task.id, title: (task as { title?: string }).title })),
  matrixAccounts: async (today) => (await publishMatrixService.accounts())
    .filter((account) => account.dailyLimit > 0 && (!account.warmupUntil || account.warmupUntil < today))
    .map((account) => ({ uid: account.uid })),
  distribute: async (taskIds, accounts) => {
    const result = await publishMatrixService.distribute({ taskIds, accounts, videoVariants: true, captionVariants: true }) as { tasks?: unknown[]; items?: unknown[] } | unknown[]
    const list = Array.isArray(result) ? result : (result as { tasks?: unknown[]; items?: unknown[] })?.tasks || (result as { items?: unknown[] })?.items || []
    return { count: list.length || taskIds.length }
  },
  complete: async ({ system, prompt }) => {
    const credentials = await cloneRepo.getCredentials()
    return (await generateChatCompletion({ credentials, system, prompt, timeoutMs: 90_000 })).content
  },
  cloneReferences: async (now) => {
    const refs: CloneReference[] = []
    try {
      const radar = await competitorRadar.state()
      const notes = new Map(radar.competitors.map((item) => [item.handle, `${item.note || ''} ${item.nickname || ''}`]))
      for (const item of radar.breakouts.filter((entry) => entry.firstSeenAt >= now - CLONE_REPEAT_MS).slice(0, 40)) {
        refs.push({
          id: `radar:${item.id}`,
          source: 'radar',
          title: (item.desc || radarAuthorName(item)).replace(/\s+/g, ' ').trim().slice(0, 40),
          text: `${item.desc} ${notes.get(item.handle) || ''}`,
          score: item.multiple,
          evidence: `竞品 ${radarAuthorName(item)} 的视频${radarMetricLabel(item)} ${Math.round(radarMetricValue(item)).toLocaleString()}，是它平时的 ${Number(item.multiple.toFixed(1))} 倍`,
          radarVideoId: item.id,
        })
      }
    } catch {
      /* 雷达没配或读不到：只用内容库的 */
    }
    try {
      refs.push(...(await libraryCloneReferences(now)))
    } catch {
      /* 投放数据读不到：只用雷达的 */
    }
    return refs
  },
  productCategories: async () => new Map((await productsRepo.list()).map((item) => [item.id, String(item.type || '')])),
  startClone: async (payload) => {
    let videoPath = payload.reference.videoPath
    if (!videoPath && payload.reference.radarVideoId) {
      try {
        videoPath = (await competitorRadar.download(payload.reference.radarVideoId)).localVideoPath
      } catch (error) {
        throw new Error(`竞品爆款的原视频没下载下来：${errorText(error)}`)
      }
    }
    if (!videoPath) throw new Error('参考视频没有了，换一条爆款再试')
    const started = await startAutoClone({ referenceVideoPath: videoPath, productId: payload.productId, title: `复刻 · ${payload.productName}`, sourceRef: payload.reference.id })
    await lineage.record({ fromRef: payload.reference.id, toRef: `clone:${started.projectId}`, relation: 'derived_from', productId: payload.productId, meta: { by: 'ai-manager' } }).catch(() => null)
    contentIndex.invalidate()
    return { projectId: started.projectId }
  },
  cloneStatus: async (projectId) => getAutoCloneStatus(projectId),
  productDaily: (from, to) => {
    try { return memoAdRead(`productDaily|${from}|${to}`, () => gmvMaxRepo.productDailyRange(from, to)) } catch { return [] }
  },
  creativeDaily: (from, to) => {
    try { return memoAdRead(`creativeDaily|${from}|${to}`, () => gmvMaxRepo.creativeDailyRange(from, to)) } catch { return [] }
  },
  productImages: (ids) => {
    try {
      return new Map(gmvMaxRepo.productImagesByIds(ids).map((row) => [row.productId, { name: row.productName, imageUrl: row.imageUrl }]))
    } catch {
      return new Map()
    }
  },
  localProducts: async () => new Map((await productsRepo.list()).map((item) => [item.id, { name: item.name, tiktokIds: (item.tiktokProductIds || []).map(String), cover: String((item as any).coverImagePath || (item as any).imageUrl || '') }])),
  reviewPending: async () => (await reviewInbox.counts()).pending,
  publishTasks: async () => (await creatokPublisherRepo.list()).map((task) => ({ state: task.state, updatedAt: task.updatedAt })),
  campaignRange: (campaignId, from, to) => {
    try {
      const money = adMoney()
      const rows = gmvMaxRepo.listMetricsRange(from, to, [campaignId])
      return { revenue: rows.reduce((sum, row) => sum + (Number(row.grossRevenue) || 0) * money.advertiserFactor(row.advertiserId), 0), cost: rows.reduce((sum, row) => sum + (Number(row.cost) || 0) * money.advertiserFactor(row.advertiserId), 0) }
    } catch {
      return { revenue: 0, cost: 0 }
    }
  },
  productsRange: (ids, from, to) => {
    try {
      const rows = gmvMaxRepo.listCreativeDailyForProducts(ids, from, to)
      return { revenue: rows.reduce((sum, row) => sum + (Number(row.grossRevenue) || 0), 0), cost: rows.reduce((sum, row) => sum + (Number(row.cost) || 0), 0) }
    } catch {
      return { revenue: 0, cost: 0 }
    }
  },
  registerClone: async (input) => {
    // 复刻项目本来就在内容库里（clone:项目id）；这里补上来源和成片，刷新内容库
    if (input.sourceRef) await lineage.record({ fromRef: input.sourceRef, toRef: `clone:${input.projectId}`, relation: 'derived_from', productId: input.productId || undefined, meta: { by: 'ai-manager', finalVideoPath: input.finalVideoPath } }).catch(() => null)
    if (input.productId) await lineage.record({ fromRef: `product:${input.productId}`, toRef: `clone:${input.projectId}`, relation: 'product_of', productId: input.productId, meta: { by: 'ai-manager' } }).catch(() => null)
    contentIndex.invalidate()
  },
}

/** 自己出过单的复刻成片（出单验证里关联了投放素材、算得上爆款）：拿它的原参考视频给同品类的别的商品复刻 */
async function libraryCloneReferences(now: number): Promise<CloneReference[]> {
  const links = (await performanceLinkStore.read()).links
  const linked = Object.values(links).filter((link) => link.ref.startsWith('clone:'))
  if (!linked.length) return []
  const products = new Map((await productsRepo.list()).map((item) => [item.id, item]))
  const projects = new Map((await cloneRepo.listProjects()).map((item) => [item.id, item]))
  const from = aiManagerDayKey(now - 29 * DAY)
  const to = aiManagerDayKey(now)
  const out: CloneReference[] = []
  for (const link of linked) {
    const project = projects.get(link.ref.slice('clone:'.length))
    const productId = String(project?.productId || '')
    const product = products.get(productId)
    const videoPath = String(project?.referenceVideoPath || '')
    if (!project || !product || !videoPath || !existsSync(videoPath)) continue
    const rows = gmvMaxRepo.listCreativeDailyForProducts(product.tiktokProductIds || [], from, to)
    const total = { spend: 0, revenue: 0 }
    const mine = { spend: 0, revenue: 0, orders: 0 }
    for (const row of rows) {
      total.spend += Number(row.cost) || 0
      total.revenue += Number(row.grossRevenue) || 0
      if (row.creativeId !== link.creativeId) continue
      mine.spend += Number(row.cost) || 0
      mine.revenue += Number(row.grossRevenue) || 0
      mine.orders += Number(row.orders) || 0
    }
    if (verdictFor(mine, total.spend > 0 ? total.revenue / total.spend : 0) !== 'winner') continue
    const roi = mine.revenue / mine.spend
    const title = String(project.title || project.referenceVideoName || `复刻 ${project.id.slice(0, 6)}`)
    out.push({
      id: `clone:${project.id}`,
      source: 'library',
      title: title.slice(0, 40),
      text: `${title} ${product.name}`,
      category: String(product.type || ''),
      productId,
      score: roi,
      evidence: `你自己的复刻成片「${title.slice(0, 20)}」给「${product.name}」带来 ${mine.orders} 单，ROI ${Number(roi.toFixed(2))}`,
      videoPath,
    })
  }
  return out
}
let deps: Deps = defaultDeps
export function setAiManagerTestDependencies(next: Partial<Deps>) {
  deps = { ...defaultDeps, ...next }
  store.resetCache()
}

/* ------------------------------------------------------------------ 小工具 */

const monthStart = (now: number) => {
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime()
}
const errorText = (error: unknown) => String((error as Error)?.message || error).slice(0, 300)
const countsAsWork = (action: AiManagerAction) => action.by !== 'blocked' && action.status !== 'failed'

/** 商品名（TikTok 商品 id → 商品库名字）：读商品库较慢，每次 state() 前刷新一次 */
let cachedNames = new Map<string, string>()
let cachedLocal = new Map<string, { name: string; tiktokIds: string[]; cover?: string }>()
async function refreshNames() {
  cachedNames = await deps.productNames().catch(() => cachedNames)
  cachedLocal = await deps.localProducts().catch(() => cachedLocal)
}

/** 商品图：GMV MAX 成本表里有就用；没有就用商品库里绑了这个 TikTok 商品的封面 */
function productImagesWithLocal(ids: string[]) {
  const images = ids.length ? deps.productImages(ids) : new Map<string, { name: string; imageUrl: string }>()
  const missing = new Set(ids.filter((id) => !images.get(id)?.imageUrl))
  if (!missing.size) return images
  for (const local of cachedLocal.values()) {
    if (!local.cover) continue
    for (const id of local.tiktokIds) if (missing.has(id)) { images.set(id, { name: images.get(id)?.name || local.name, imageUrl: local.cover }); missing.delete(id) }
  }
  return images
}

/** 候选动的商品 → TikTok 商品 id、名字、商品图 */
function resolveProduct(product: ManagerCandidate['product']) {
  if (!product) return null
  const local = product.kind === 'local' ? cachedLocal.get(product.id) : undefined
  const tiktokIds = product.kind === 'tiktok' ? [product.id] : local?.tiktokIds || []
  const images = productImagesWithLocal(tiktokIds)
  const image = tiktokIds.map((id) => images.get(id)).find((item) => item?.imageUrl)
  const name = product.name || local?.name || (tiktokIds[0] ? cachedNames.get(tiktokIds[0]) : '') || image?.name || ''
  return { tiktokIds, name, imageUrl: image?.imageUrl || local?.cover || '' }
}

function targetOf(candidate: Pick<ManagerCandidate, 'campaignId' | 'product'>): AiManagerTarget | undefined {
  if (candidate.campaignId) return { kind: 'campaign', id: candidate.campaignId }
  const ids = resolveProduct(candidate.product)?.tiktokIds || []
  return ids.length ? { kind: 'products', ids } : undefined
}

function computeStats(db: Db, now: number): AiManagerStats {
  const start = monthStart(now)
  const today = aiManagerDayKey(now)
  const totals = deps.adTotals(aiManagerDayKey(start), today, now)
  const d = new Date(now)
  const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  const autoToday = Object.fromEntries(AI_MANAGER_TOOLS.map((tool) => [tool.key, 0])) as Record<AiManagerToolKey, number>
  let tasksThisMonth = 0
  for (const action of db.actions) {
    if (!countsAsWork(action)) continue
    if (action.at >= start && aiManagerTool(action.tool)?.generation) tasksThisMonth += 1
    // 达人的上限按人数 / 份数算，其余按次数
    if (action.by === 'auto' && aiManagerDayKey(action.at) === today) autoToday[action.tool] += (AI_MANAGER_CREATOR_TOOLS as string[]).includes(action.tool) ? Math.max(1, action.size || 0) : 1
  }
  // 利润：本月按商品算；本月没数据就用最近 7 天
  let profit: AiManagerStats['profit'] = null
  let recentProfit: number | null = null
  try {
    const names = cachedNames
    const monthRows = deps.profitRows(aiManagerDayKey(start), today)
    const recentRows = totals.recent ? deps.profitRows(totals.recent.from, totals.recent.to) : []
    const margins = deps.margins([...new Set([...monthRows, ...recentRows].map((row) => row.productId))])
    profit = computeProfit({ rows: monthRows, margins, names, window: 'month' }) ?? computeProfit({ rows: recentRows, margins, names, window: 'recent' })
    recentProfit = computeProfit({ rows: recentRows, margins, names, window: 'recent' })?.value ?? null
  } catch {
    profit = null
  }
  const since7 = now - 7 * DAY
  const recentCreatives = db.actions.filter((item) => item.at >= since7 && countsAsWork(item) && aiManagerTool(item.tool)?.generation).length
  const plan = computeGoalPlan({
    settings: db.settings,
    monthGmv: totals.gmv,
    monthProfit: profit && profit.window === 'month' ? profit.value : totals.gmv || totals.cost ? 0 : null,
    recent: totals.recent ? { gmv: totals.recent.gmv, cost: totals.recent.cost, profit: recentProfit, days: 7 } : null,
    recentCreatives,
    now,
  })
  return {
    month: today.slice(0, 7),
    profit,
    plan,
    adGmv: totals.gmv,
    adCost: totals.cost,
    roi: totals.cost > 0 ? totals.gmv / totals.cost : 0,
    adSource: totals.adSource,
    dataThrough: totals.dataThrough,
    currency: totals.currency,
    recent: totals.recent,
    adIssue: totals.adIssue,
    monthElapsed: Math.min(1, (d.getDate() - 1 + d.getHours() / 24) / daysInMonth),
    tasksThisMonth,
    autoToday,
  }
}

/* ------------------------------------------------------------------ 经营看板（四期） */

const INSIGHTS_TTL = 60_000
let insightsCache: { key: string; at: number; value: AiManagerInsights } | null = null
const CREATIVE_KEY = /^autopilot:[a-z_]+:(\d{8,25})$/

function productIdsOf(item: { target?: AiManagerTarget }) {
  return item.target?.kind === 'products' ? item.target.ids : []
}

async function computeInsights(db: Db, now: number, stats: AiManagerStats): Promise<AiManagerInsights> {
  const pendingList = db.proposals.filter((item) => item.status === 'pending')
  const cacheKey = `${stats.currency}|${stats.dataThrough}|${db.actions.length}|${db.actions.filter((item) => item.status === 'running').length}|${pendingList.map((item) => item.id).join(',')}|${aiManagerDayKey(now)}`
  if (insightsCache && insightsCache.key === cacheKey && now - insightsCache.at < INSIGHTS_TTL) return insightsCache.value
  const end = stats.dataThrough || aiManagerDayKey(now)
  const days = Array.from({ length: 7 }, (_, index) => shiftDay(end, index - 6))
  const productRows = deps.productDaily(days[0]!, end)
  const creativeRows = deps.creativeDaily(shiftDay(end, -13), end)
  const productIds = [...new Set([...productRows.map((row) => row.productId), ...creativeRows.map((row) => row.productId)].filter(Boolean))]
  const images = productImagesWithLocal(productIds)
  const margins = deps.margins(productIds)

  // 商品 → 待批准的事；已经安排了替补的素材 / 商品
  const plans = new Map<string, string>()
  for (const item of pendingList) for (const id of productIdsOf(item)) if (!plans.has(id)) plans.set(id, item.title)
  const since7 = now - 7 * DAY
  const replaced = new Set<string>()
  const replacedProducts = new Set<string>()
  const working = [...db.actions.filter((item) => item.at >= since7 && countsAsWork(item)), ...pendingList]
  for (const item of working) {
    if (item.tool !== 'variants' && item.tool !== 'clone_video') continue
    const creative = CREATIVE_KEY.exec(String(item.key || ''))?.[1]
    if (creative) replaced.add(creative)
    else for (const id of productIdsOf(item as { target?: AiManagerTarget })) replacedProducts.add(id)
  }
  const board = productBoard({ rows: productRows, days, margins, names: cachedNames, images, plans })
  const creatives = creativeBoard({ rows: creativeRows, dataThrough: end, names: cachedNames, images, replaced, replacedProducts })

  // 保本 ROI：有成本的商品按成交额加权
  let covered = 0
  let coveredMargin = 0
  for (const product of board.products) {
    const margin = margins.get(product.productId)?.marginRate || 0
    if (margin > 0) { covered += product.revenue; coveredMargin += product.revenue * margin }
  }
  const tasks = await deps.publishTasks().catch(() => [])
  const publishDays = tasks.length ? new Set(tasks.filter((task) => task.state === 'published' && task.updatedAt >= since7).map((task) => aiManagerDayKey(task.updatedAt))).size : null
  const health = computeHealth({ plan: stats.plan, stats, profit: stats.profit, breakEvenRoi: coveredMargin > 0 ? covered / coveredMargin : null, live: creatives.live, fatigued: creatives.fatigued, publishDays })
  const weekAgo = shiftDay(aiManagerDayKey(now), -7)
  const prev = [...db.health].filter((item) => item.day <= weekAgo).sort((a, b) => b.day.localeCompare(a.day))[0]
  const start = monthStart(now)
  const value: AiManagerInsights = {
    at: now,
    health: { ...health, prevScore: prev ? prev.score : null },
    products: board.products,
    quadrants: board.quadrants,
    pipeline: {
      generating: db.actions.filter((item) => item.status === 'running' && aiManagerTool(item.tool)?.generation).length,
      toReview: await deps.reviewPending().catch(() => 0),
      toPublish: (await deps.publishDrafts().catch(() => [])).length,
      live: creatives.live,
      fatigued: creatives.fatigued,
      replaced: creatives.replaced,
    },
    creatives: creatives.creatives,
    outcomes: outcomeSummary(db.actions, now),
    doneThisMonth: db.actions.filter((item) => item.at >= start && item.by !== 'blocked' && item.status === 'done').length,
    savedMinutes: savedMinutes(db.actions, start),
  }
  insightsCache = { key: cacheKey, at: now, value }
  return value
}

/** 做完满 7 天的事：拿前 7 天和后 7 天比，记下达没达到目的 */
async function evaluateOutcomes(now: number, dataThrough: string) {
  const db = await store.read()
  const due = db.actions.filter((item) => dueForOutcome(item, dataThrough, now)).slice(0, 20)
  if (!due.length) return
  const results = new Map<string, NonNullable<AiManagerAction['outcome']>>()
  for (const action of due) {
    const target = action.target!
    const day = aiManagerDayKey(action.at)
    const range = (from: string, to: string) => (target.kind === 'campaign' ? deps.campaignRange(target.id, from, to) : deps.productsRange(target.ids, from, to))
    let margin: number | null = null
    if (target.kind === 'products') {
      const map = deps.margins(target.ids)
      const rates = target.ids.map((id) => map.get(id)?.marginRate || 0).filter((rate) => rate > 0)
      margin = rates.length ? rates.reduce((sum, rate) => sum + rate, 0) / rates.length : null
    }
    const outcome = evaluateOutcome({ tool: action.tool, before: range(shiftDay(day, -7), shiftDay(day, -1)), after: range(shiftDay(day, 1), shiftDay(day, 7)), margin, now, currency: adMoney().currency })
    if (outcome) results.set(action.id, outcome)
  }
  if (!results.size) return
  await store.mutate((state) => {
    for (const item of state.actions) {
      const outcome = results.get(item.id)
      if (outcome && !item.outcome) item.outcome = outcome
    }
  })
}

/** 自动驾驶的「3 天内同一条素材不重复」靠历史判断：用店长做过的事拼一份给它 */
function historyFromActions(actions: AiManagerAction[]): AutopilotDay[] {
  const proposals = actions
    .filter((item) => item.key?.startsWith('autopilot:') && countsAsWork(item))
    .map((item) => {
      const [, kind, target] = item.key!.split(':')
      return { id: item.id, kind, creativeId: /^\d{8,25}$/.test(target || '') ? target : undefined, title: item.title, reason: item.reason, action: { type: 'route', route: '' }, status: 'done', decidedAt: item.at } as any
    })
  return proposals.length ? [{ day: 'ai-manager', generatedAt: 0, proposals }] : []
}

function stripPayload(item: StoredProposal): AiManagerProposal {
  const { payload: _payload, target: _target, ...rest } = item
  return rest
}

const impactText = (evidence?: AiManagerProposal['evidence']) => (evidence?.impact ? `${evidence.impact.label} ${evidence.impact.value}` : undefined)

/** 第一次用：把「每日自动驾驶」的设置搬过来 */
async function migrateIfNeeded() {
  const db = await store.read()
  if (db.migrated) return
  let old: AutopilotSettings | null = null
  try {
    old = normalizeAutopilotSettings(await deps.autopilotSettings())
  } catch {
    old = null
  }
  await store.mutate((state) => {
    if (state.migrated) return
    if (old) {
      state.settings = normalizeAiManagerSettings({
        ...state.settings,
        enabled: old.enabled,
        hour: old.hour,
        mode: old.mode,
        limits: { ...state.settings.limits, variants: old.maxTasksPerDay },
        permissions: { ...state.settings.permissions, publish_drafts: old.includePublish ? state.settings.permissions.publish_drafts : 'off' },
      })
    }
    state.migrated = true
  })
}

/* ------------------------------------------------------------------ 执行 */

async function execute(input: { key?: string; tool: AiManagerToolKey; title: string; reason: string; change?: AiManagerProposal['change']; route?: string; payload: CandidatePayload; by: 'auto' | 'approved'; runId?: string; target?: AiManagerTarget; expected?: string; options?: AiManagerApproveOptions; size?: number }): Promise<AiManagerAction> {
  const now = deps.now()
  const action: AiManagerAction = { id: randomUUID(), at: now, runId: input.runId, key: input.key, tool: input.tool, title: input.title, reason: input.reason, change: input.change, by: input.by, status: 'running', route: input.route, target: input.target, expected: input.expected }
  try {
    if (input.payload.type === 'autopilot') {
      const started = await deps.startVariant(input.payload.proposal)
      action.agentRunId = started.runId
      action.conversationId = started.conversationId
      action.result = input.tool === 'publish_drafts' ? '已交给 AI 制片人建发布草稿' : '已交给 AI 制片人出片，做完会进审核收件箱'
    } else if (input.payload.type === 'gmv') {
      const result = await deps.approveGmv(input.payload.recommendationId)
      if (result?.status === 'failed') throw new Error(result.lastError || 'GMV MAX 没有改成功')
      action.status = 'done'
      action.result = 'GMV MAX 已改好，并核对了 TikTok 上的实际状态'
      if (input.payload.reversible) action.undo = { kind: 'gmv_rollback', recommendationId: input.payload.recommendationId, until: now + UNDO_WINDOW }
    } else if (input.payload.type === 'launch') {
      const { jobId } = await deps.launch(input.payload)
      action.status = 'done'
      action.result = '已开始上新：生成主图、上架文案和投放视频，去「商品管理 → 记录 → 上新」看进度'
      action.route = '/launch?pane=jobs'
      const resultId = input.payload.resultId
      await store.mutate((db) => { db.launched[resultId] = deps.now() })
      void jobId
    } else if (input.payload.type === 'publish') {
      const { count } = await deps.distribute(input.payload.taskIds, input.payload.accounts)
      action.status = 'done'
      action.result = `已错峰排好 ${count} 条发布，去「视频发布」看排期`
      action.route = '/publish'
    } else if (input.payload.type === 'creator') {
      // 达人：交给达人中心建后台任务；发邀约 / 补满要先挑人，在后台做完再把结果写回来
      const settings = (await store.read()).settings
      const done = await executeCreator(input.payload, input.options, settings.creators)
      action.size = done.size || input.size
      action.route = done.route
      action.result = done.result
      action.status = done.background ? 'running' : 'done'
      if (done.background) {
        const id = action.id
        void done.background().then(
          (result) => store.mutate((db) => { const item = db.actions.find((entry) => entry.id === id); if (item) { item.status = 'done'; item.result = result } }),
          (error) => store.mutate((db) => { const item = db.actions.find((entry) => entry.id === id); if (item) { item.status = 'failed'; item.result = errorText(error); tripBreaker(db, item.tool, deps.now()) } }),
        )
      }
    } else if (input.payload.type === 'clone') {
      // 无人值守复刻：开跑就返回，跑完由 sync() 收尾（成片进内容库）
      const { projectId } = await deps.startClone(input.payload)
      action.cloneProjectId = projectId
      action.route = `/clone/${projectId}`
      action.result = '已开始复刻：分析参考视频 → 写脚本 → 出图 → 出视频 → 合成，全程自动挑，做完进内容库'
    } else {
      throw new Error('提醒不需要执行')
    }
  } catch (error) {
    action.status = 'failed'
    action.result = errorText(error)
  }
  await store.mutate((db) => {
    db.actions = [action, ...db.actions].slice(0, KEEP_ACTIONS)
    if (action.status === 'failed') tripBreaker(db, action.tool, deps.now())
  })
  return action
}

/** 熔断：同一件事 24 小时内连着失败 3 次，暂时改成等你批准 24 小时 */
function tripBreaker(db: Db, tool: AiManagerToolKey, now: number) {
  const current = db.paused[tool]
  if (current && current.until > now) return
  const reason = shouldPause(db.actions, tool, now)
  if (reason) db.paused[tool] = { at: now, until: now + BREAKER_PAUSE_MS, reason: `最近连续 3 次没做成（${reason.slice(0, 80)}）` }
}

function activePauses(db: Db, now: number) {
  return Object.fromEntries(Object.entries(db.paused).filter(([, pause]) => pause && pause.until > now)) as Partial<Record<AiManagerToolKey, AiManagerPause>>
}

/** 周一的日期：复盘按周记 */
function weekKey(at: number) {
  const d = new Date(at)
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7))
  return aiManagerDayKey(monday.getTime())
}

let asking = false

/** 达人日报：算一次要读不少本地数据，1 分钟内复用 */
let creatorCache: { at: number; value: AiManagerCreatorReport | undefined } | null = null
async function cachedCreatorReport(db: Db, now: number) {
  if (creatorCache && now - creatorCache.at < 60_000) return creatorCache.value
  const pendingKeys = db.proposals.filter((item) => item.status === 'pending' && item.area === 'creators').map((item) => ({ key: item.key, title: item.title, reason: item.reason }))
  const value = await creatorReport({ settings: db.settings, now, pendingKeys }).catch((error) => { console.warn('[ai-manager] creator report failed', errorText(error)); return undefined })
  creatorCache = { at: now, value }
  return value
}
export function invalidateCreatorReport() { creatorCache = null }

let running = false

export const aiManager = {
  async state(): Promise<AiManagerState> {
    await migrateIfNeeded()
    await this.sync()
    await this.expire()
    await refreshNames()
    await prepareAdMoney().catch(() => undefined)
    const now = deps.now()
    const today = aiManagerDayKey(now)
    const before = await store.read()
    const stats = computeStats(before, now)
    await evaluateOutcomes(now, stats.dataThrough).catch(() => undefined)
    const db = await store.read()
    let insights: AiManagerInsights | undefined
    try {
      insights = await computeInsights(db, now, stats)
      if (insights.health.score > 0 && !db.health.some((item) => item.day === today)) {
        const score = insights.health.score
        await store.mutate((state) => { state.health = [...state.health.filter((item) => item.day !== today), { day: today, score }].slice(-60) })
      }
    } catch {
      insights = undefined
    }
    const runs = [...db.runs].sort((a, b) => b.startedAt - a.startedAt)
    const creators = await cachedCreatorReport(db, now)
    const skippedTools = new Map(db.proposals.filter((item) => item.tool !== 'reminder').map((item) => [item.key, item.tool as AiManagerToolKey]))
    return {
      settings: db.settings,
      stats,
      insights,
      creators,
      latestRun: runs[0] || null,
      runsToday: runs.filter((run) => run.day === today),
      pending: db.proposals.filter((item) => item.status === 'pending' || item.status === 'running' || item.status === 'failed').map(stripPayload),
      recentDecided: db.proposals.filter((item) => ['done', 'skipped', 'acknowledged'].includes(item.status) && (item.decidedAt || 0) > now - DAY).map(stripPayload),
      actions: db.actions.slice(0, 200),
      running,
      alerts: db.alerts.filter((item) => !item.acknowledgedAt && item.at > now - DAY),
      checksToday: db.checks.filter((item) => aiManagerDayKey(item.at) === today),
      paused: activePauses(db, now),
      latestReview: [...db.reviews].sort((a, b) => b.at - a.at)[0] || null,
      lessons: db.lessons,
      chat: db.chat.slice(-30),
      asking,
      delegationTips: db.settings.mode === 'auto' ? delegationTips({ actions: db.actions, skipped: db.skipped, skippedTools, settings: db.settings, dismissed: db.dismissedTips, now }) : [],
    }
  },

  /** 只读设置（定时任务用，不算整页状态） */
  async settings() {
    await migrateIfNeeded()
    return (await store.read()).settings
  },

  async saveSettings(patch: Partial<AiManagerSettings>) {
    await migrateIfNeeded()
    return store.mutate((db) => {
      const current = db.settings
      db.settings = normalizeAiManagerSettings({
        ...current,
        ...patch,
        areas: { ...current.areas, ...(patch.areas || {}) },
        permissions: { ...current.permissions, ...(patch.permissions || {}) },
        limits: { ...current.limits, ...(patch.limits || {}) },
        goals: { ...current.goals, ...(patch.goals || {}) },
        creators: { ...current.creators, ...(patch.creators || {}) },
      })
      creatorCache = null
      return db.settings
    })
  },

  /** 看一遍全店：收候选 → 大模型排序写简报 → 按护栏执行或放进待批准 */
  async run(trigger: 'daily' | 'manual' = 'manual'): Promise<AiManagerRun> {
    if (running) throw new Error('店长正在看，请稍等')
    running = true
    await migrateIfNeeded()
    const now = deps.now()
    const run: AiManagerRun = { id: randomUUID(), day: aiManagerDayKey(now), trigger, startedAt: now, status: 'running', usedAi: false, counts: { done: 0, pending: 0, blocked: 0 } }
    try {
      await store.mutate((db) => { db.runs = [run, ...db.runs].slice(0, KEEP_RUNS) })
      // 0. 投放数据不是最新（截至昨天）、授权有效：先同步一遍再看（同步要几分钟，失败也照样看）
      const before = await store.read()
      if (before.settings.syncAds && before.settings.areas.ads && deps.adConnection() === 'valid') {
        const latest = computeStats(before, now).dataThrough
        if (!latest || latest < shiftDay(aiManagerDayKey(now), -1)) {
          try {
            await deps.syncAds()
            run.adSync = { status: 'done', dataThrough: computeStats(before, deps.now()).dataThrough }
          } catch (error) {
            run.adSync = { status: 'failed', error: errorText(error) }
          }
        }
      }
      const db = await store.read()
      const settings = db.settings
      const skipped = db.skipped.filter((item) => item.at > now - SKIP_MEMORY)

      // 1. 收候选（区域关了、权限是「不做」的事直接不提）
      const autopilotSettings = normalizeAutopilotSettings({ enabled: true, includePublish: true })
      const fromAutopilot = await deps.autopilotProposals(now, historyFromActions(db.actions), autopilotSettings).catch(() => [])
      const gmv = candidatesFromGmv({ ...deps.gmv(), settings, now, currencyOf: (id) => adMoney().advertiserCurrency(id) })
      // 三期：上新（选品方案里标成候选的）、提交发布（还没发的草稿）、补成本提醒
      await refreshNames()
      const stats0 = computeStats(db, now)
      const extra: Array<Omit<ManagerCandidate, 'id'>> = []
      if (settings.areas.launch && settings.permissions.launch_product !== 'off') {
        extra.push(...candidatesFromResearch({ picks: await deps.researchPicks().catch(() => []), launched: new Set(Object.keys(db.launched)), settings }))
      }
      if (settings.areas.publish && settings.permissions.publish_submit !== 'off') {
        const drafts = await deps.publishDrafts().catch(() => [])
        if (drafts.length) extra.push(...candidatesFromPublish({ drafts, accounts: await deps.matrixAccounts(aiManagerDayKey(now)).catch(() => []) }))
      }
      if (settings.areas.ads) extra.push(...candidatesFromMissingCost(stats0.profit, stats0.currency))
      // 复刻爆款：素材疲劳 / 在赚钱要补素材的商品，找得到同品类的爆款参考才提
      if (settings.areas.content && settings.permissions.clone_video !== 'off') {
        const categories = await deps.productCategories().catch(() => new Map<string, string>())
        const needs: CloneNeed[] = fromAutopilot
          .filter((item) => item.productId && CLONE_NEED_KINDS.has(item.kind))
          .map((item) => ({ productId: item.productId!, productName: item.productName || item.productId!, category: categories.get(item.productId!) || '', why: item.reason }))
        if (needs.length) {
          const cloneActions = db.actions.filter((item) => item.tool === 'clone_video' && item.key)
          const recentKeys = new Set(cloneActions.filter((item) => countsAsWork(item) && item.at >= now - CLONE_REPEAT_MS).map((item) => item.key!))
          const busyProducts = new Set(cloneActions.filter((item) => item.status === 'running').map((item) => item.key!.split(':')[1] || ''))
          extra.push(...candidatesFromCloneRefs({ needs, references: await deps.cloneReferences(now).catch(() => []), recentKeys, busyProducts }))
        }
      }
      // 六期：达人（审样品、催视频、要授权码、清理补满邀约组、发邀约、回消息）
      if (settings.areas.creators) {
        const recentKeys = new Set(db.actions.filter((item) => item.key && countsAsWork(item) && item.at >= now - DAY).map((item) => item.key!))
        extra.push(...await creatorCandidates({ settings, now, recentKeys, useAi: settings.useAi }).catch((error) => { console.warn('[ai-manager] creator candidates failed', errorText(error)); return [] }))
      }
      const allowed = (tool: AiManagerToolKey | 'reminder', area: keyof AiManagerSettings['areas']) =>
        settings.areas[area] && (tool === 'reminder' || settings.permissions[tool] !== 'off')
      const candidates = finalizeCandidates(
        [...candidatesFromAutopilot(fromAutopilot), ...gmv.candidates, ...extra].filter((item) => allowed(item.tool, item.area)),
        new Set(skipped.map((item) => item.key)),
      )
      const blocked = gmv.blocked.filter((item) => allowed(item.tool, 'ads'))

      // 2. 大模型挑、排、写简报；出错就按规则
      const stats = computeStats(db, now)
      let picks: ManagerCandidate[] = candidates
      run.brief = ruleBrief(candidates, stats, settings)
      if (settings.useAi && candidates.length) {
        try {
          const planned = await planDay({ candidates, settings, stats, rejected: skipped.map((item) => item.title), lessons: db.lessons, complete: deps.complete })
          picks = planned.picks
          run.brief = planned.brief
          run.usedAi = true
        } catch (error) {
          run.aiError = errorText(error)
        }
      }

      // 3. 旧的待批准被今天的新计划替换（还成立的会重新出现）
      await store.mutate((state) => {
        for (const item of state.proposals) {
          if (item.status === 'pending') { item.status = 'expired'; item.error = '已被新的计划替换'; item.decidedAt = now }
        }
        // 被护栏拦下的记一笔（同一件事一天只记一次）
        for (const item of blocked) {
          const already = state.actions.some((action) => action.by === 'blocked' && action.title === item.title && aiManagerDayKey(action.at) === run.day)
          if (already) continue
          state.actions.unshift({ id: randomUUID(), at: now, runId: run.id, tool: item.tool, title: item.title, reason: item.reason, change: item.change, by: 'blocked', status: 'blocked', result: item.reason })
          run.counts.blocked += 1
        }
      })

      // 4. 按护栏逐条决定
      const used = { ...stats.autoToday }
      let tasks = stats.tasksThisMonth
      const proposals: StoredProposal[] = []
      const propose = (candidate: ManagerCandidate, waitReason: AiManagerProposal['waitReason']) => {
        const product = resolveProduct(candidate.product)
        proposals.push({
          id: randomUUID(), runId: run.id, key: candidate.key, tool: candidate.tool, area: candidate.area, title: candidate.title, reason: candidate.reason,
          change: candidate.change, guard: candidate.guard, waitReason, undoable: candidate.undoable, route: candidate.route,
          status: 'pending', createdAt: now, expiresAt: now + PROPOSAL_TTL, payload: candidate.payload,
          evidence: candidate.evidence, imageUrl: product?.imageUrl || undefined, productName: product?.name || undefined, target: targetOf(candidate),
          people: candidate.people, chats: candidate.chats, shopName: candidate.shopName,
        })
      }
      const pauses = activePauses(db, now)
      for (const candidate of picks) {
        if (candidate.tool === 'reminder') { propose(candidate, 'reminder'); continue }
        const tool = aiManagerTool(candidate.tool)
        if (settings.mode === 'suggest') { propose(candidate, 'suggest_mode'); continue }
        if (settings.permissions[tool.key] === 'approve' || candidate.forceApprove) { propose(candidate, 'needs_approval'); continue }
        if (pauses[tool.key]) { propose(candidate, 'paused_after_errors'); continue }
        const size = tool.area === 'creators' ? Math.max(1, candidate.size || 1) : 1
        if (used[tool.key] + (tool.area === 'creators' ? size : 1) > settings.limits[tool.key] && (tool.area === 'creators' || used[tool.key] >= settings.limits[tool.key])) { propose(candidate, 'over_limit'); continue }
        if (tool.generation && tasks >= settings.goals.monthlyTaskCap) { propose(candidate, 'over_monthly_cap'); continue }
        const action = await execute({ ...candidate, tool: tool.key, by: 'auto', runId: run.id, target: targetOf(candidate), expected: impactText(candidate.evidence), size: candidate.size })
        if (action.status !== 'failed') {
          used[tool.key] += tool.area === 'creators' ? Math.max(1, action.size || size) : 1
          if (tool.generation) tasks += 1
        }
        run.counts.done += 1
      }
      run.counts.pending = proposals.length
      run.status = 'done'
      run.finishedAt = deps.now()
      await store.mutate((state) => {
        const cutoff = now - KEEP_PROPOSALS_DAYS * DAY
        state.proposals = [...proposals, ...state.proposals.filter((item) => item.createdAt > cutoff)]
        state.runs = state.runs.map((item) => (item.id === run.id ? run : item))
      })
      return run
    } catch (error) {
      run.status = 'failed'
      run.error = errorText(error)
      run.finishedAt = deps.now()
      await store.mutate((state) => { state.runs = state.runs.map((item) => (item.id === run.id ? run : item)) })
      throw error
    } finally {
      running = false
    }
  },

  /** 到点了而且今天还没看过：看一遍。返回要通知的内容（没运行返回 null） */
  async runDaily(now = deps.now()): Promise<AiManagerRun | null> {
    await migrateIfNeeded()
    const db = await store.read()
    if (!db.settings.enabled || running || new Date(now).getHours() < db.settings.hour) return null
    const today = aiManagerDayKey(now)
    if (db.runs.some((item) => item.day === today && item.trigger === 'daily')) return null
    return this.run('daily')
  },

  async approve(id: string, options: AiManagerApproveOptions = {}) {
    const db = await store.read()
    const proposal = db.proposals.find((item) => item.id === id)
    if (!proposal) throw new Error('这条不存在或已过期')
    if (proposal.status !== 'pending' && proposal.status !== 'failed') throw new Error('这条已经处理过了')
    const now = deps.now()
    if (proposal.tool === 'reminder') {
      return store.mutate((state) => {
        const item = state.proposals.find((entry) => entry.id === id)!
        item.status = 'acknowledged'
        item.decidedAt = now
        return stripPayload(item)
      })
    }
    await store.mutate((state) => {
      const item = state.proposals.find((entry) => entry.id === id)!
      item.status = 'running'
      item.decidedAt = now
      item.error = undefined
    })
    const action = await execute({ key: proposal.key, tool: proposal.tool, title: proposal.title, reason: proposal.reason, change: proposal.change, route: proposal.route, payload: proposal.payload, by: 'approved', runId: proposal.runId, target: proposal.target, expected: impactText(proposal.evidence), options })
    return store.mutate((state) => {
      const item = state.proposals.find((entry) => entry.id === id)!
      item.actionId = action.id
      item.status = action.status === 'failed' ? 'failed' : 'done'
      item.error = action.status === 'failed' ? action.result : undefined
      return stripPayload(item)
    })
  },

  /** 全部同意：提醒标成知道了，其余逐条执行；出错的留着 */
  async approveAll() {
    const db = await store.read()
    const ids = db.proposals.filter((item) => item.status === 'pending').map((item) => item.id)
    let ok = 0
    let failed = 0
    for (const id of ids) {
      try {
        const result = await this.approve(id)
        if (result.status === 'failed') failed += 1
        else ok += 1
      } catch {
        failed += 1
      }
    }
    return { ok, failed }
  },

  /** 不要：记住 7 天；GMV MAX 的建议同时在那边标成拒绝 */
  async skip(id: string) {
    const db = await store.read()
    const proposal = db.proposals.find((item) => item.id === id)
    if (!proposal) throw new Error('这条不存在或已过期')
    if (proposal.status !== 'pending' && proposal.status !== 'failed') throw new Error('这条已经处理过了')
    if (proposal.payload.type === 'gmv') await deps.rejectGmv(proposal.payload.recommendationId).catch(() => undefined)
    const now = deps.now()
    return store.mutate((state) => {
      const item = state.proposals.find((entry) => entry.id === id)!
      item.status = 'skipped'
      item.decidedAt = now
      if (item.tool !== 'reminder') state.skipped = [{ key: item.key, title: item.title, at: now }, ...state.skipped.filter((entry) => entry.at > now - SKIP_MEMORY && entry.key !== item.key)].slice(0, 200)
      return stripPayload(item)
    })
  },

  async undo(actionId: string) {
    const db = await store.read()
    const action = db.actions.find((item) => item.id === actionId)
    if (!action) throw new Error('这条记录不存在')
    if (!action.undo) throw new Error('这件事不能撤销')
    if (action.undoneAt) throw new Error('已经撤销过了')
    if (deps.now() > action.undo.until) throw new Error('超过 7 天，不能撤销了')
    const result = await deps.rollbackGmv(action.undo.recommendationId)
    if (result?.status === 'failed') throw new Error(result.lastError || '撤销没有成功')
    return store.mutate((state) => {
      const item = state.actions.find((entry) => entry.id === actionId)!
      item.status = 'undone'
      item.undoneAt = deps.now()
      return { ...item }
    })
  },

  /** 交给 AI 制片人的事：看看跑完没有 */
  async sync() {
    const db = await store.read()
    const active = db.actions.filter((item) => item.status === 'running' && item.agentRunId)
    for (const action of active) {
      try {
        const { status, error } = await deps.variantStatus(action.agentRunId!)
        const next = status === 'completed' ? 'done' : ['failed', 'cancelled'].includes(status) ? 'failed' : null
        if (!next) continue
        await store.mutate((state) => {
          const item = state.actions.find((entry) => entry.id === action.id)
          if (!item) return
          item.status = next
          if (next === 'failed') {
            item.result = error || '执行失败，打开 AI 制片人查看'
            tripBreaker(state, item.tool, deps.now())
          }
          else item.result = item.tool === 'publish_drafts' ? '发布草稿已建好，去「视频发布」确认' : '已出片，去审核收件箱看'
        })
      } catch {
        /* 执行记录被删了：保持原样 */
      }
    }
    // 复刻爆款：跑完了就把成片登记进内容库；没跑成记失败（巡检会按「没做成」提醒）
    const cloning = db.actions.filter((item) => item.status === 'running' && item.cloneProjectId)
    for (const action of cloning) {
      try {
        const result = await deps.cloneStatus(action.cloneProjectId!)
        if (result.status === 'running') continue
        if (result.status === 'done') {
          const [, productId = '', ...rest] = String(action.key || '').split(':')
          await deps.registerClone({ projectId: action.cloneProjectId!, productId, sourceRef: rest.join(':'), finalVideoPath: result.finalVideoPath }).catch(() => undefined)
        }
        await store.mutate((state) => {
          const item = state.actions.find((entry) => entry.id === action.id)
          if (!item || item.status !== 'running') return
          if (result.status === 'done') {
            const retried = result.shotReports.filter((shot) => shot.retried).length
            item.status = 'done'
            item.result = `已复刻好成片（${result.shotReports.length} 个镜头${retried ? `，其中 ${retried} 个自动重做过` : ''}），进了内容库，去复刻项目看`
          } else {
            item.status = 'failed'
            item.result = result.error || '复刻没跑完，打开复刻项目看看'
            tripBreaker(state, item.tool, deps.now())
          }
        })
      } catch {
        /* 查不到进度：下次再看 */
      }
    }
  },

  /** 每小时巡检：只用程序看，不花点数。返回这次新发现的提醒（没到时间或关掉了返回 null） */
  async runHourly(now = deps.now()): Promise<AiManagerAlert[] | null> {
    await migrateIfNeeded()
    const before = await store.read()
    if (!before.settings.enabled || !before.settings.hourly) return null
    const last = before.checks.reduce((max, item) => Math.max(max, item.at), 0)
    if (now - last < HOUR - 5 * 60_000) return null
    await this.sync()
    await this.expire()
    await evaluateOutcomes(now, computeStats(await store.read(), now).dataThrough).catch(() => undefined)
    const db = await store.read()
    const found = findAlerts({
      now,
      gmvAlerts: db.settings.areas.ads ? await deps.gmvAlerts() : [],
      stats: computeStats(db, now),
      actions: db.actions,
      pending: db.proposals,
      paused: activePauses(db, now),
    })
    return store.mutate((state) => {
      const known = new Set(state.alerts.map((item) => item.key))
      const fresh: AiManagerAlert[] = found.filter((item) => !known.has(item.key)).map((item) => ({ ...item, id: randomUUID(), at: now }))
      state.alerts = [...fresh, ...state.alerts].slice(0, KEEP_ALERTS)
      state.checks = [{ at: now, found: found.length, alerts: fresh.length }, ...state.checks].slice(0, KEEP_CHECKS)
      return fresh
    })
  },

  /** 提醒点「知道了」；传 all 就全部知道了 */
  async acknowledgeAlert(id: string) {
    const now = deps.now()
    return store.mutate((db) => {
      for (const item of db.alerts) if (item.id === id || (id === 'all' && !item.acknowledgedAt)) item.acknowledgedAt = now
      return true
    })
  },

  /** 解除熔断：你确认问题处理好了 */
  async resumeTool(tool: AiManagerToolKey) {
    return store.mutate((db) => {
      delete db.paused[tool]
      return true
    })
  },

  /** 每周复盘：到了设定的星期几和钟点、这周还没复盘过就复盘一次 */
  async runWeekly(now = deps.now()): Promise<AiManagerReview | null> {
    await migrateIfNeeded()
    const db = await store.read()
    const d = new Date(now)
    if (!db.settings.enabled || d.getDay() !== db.settings.weeklyDay || d.getHours() < db.settings.weeklyHour) return null
    if (db.reviews.some((item) => item.week === weekKey(now))) return null
    return this.review(now)
  },

  /** 复盘过去 7 天：数字 + 大模型写总结和经验；经验以后每天排计划都会参考 */
  async review(now = deps.now()): Promise<AiManagerReview> {
    const db = await store.read()
    const today = aiManagerDayKey(now)
    const since = now - 7 * DAY
    const ads = deps.adRange(shiftDay(today, -7), shiftDay(today, -1))
    const prev = deps.adRange(shiftDay(today, -14), shiftDay(today, -8))
    const input: ReviewInput = {
      week: weekKey(now),
      actions: db.actions.filter((item) => item.at >= since),
      skipped: db.skipped.filter((item) => item.at >= since),
      ads: { gmv: ads.gmv, cost: ads.cost, prevGmv: prev.gmv, prevCost: prev.cost, currency: ads.currency || prev.currency },
      previousLessons: db.lessons,
      settings: db.settings,
    }
    let body = ruleReview(input)
    let usedAi = false
    let aiError: string | undefined
    if (db.settings.useAi) {
      try {
        body = await aiReview(input, deps.complete)
        usedAi = true
      } catch (error) {
        aiError = errorText(error)
      }
    }
    const review: AiManagerReview = { ...body, id: randomUUID(), at: now, usedAi, aiError }
    await store.mutate((state) => {
      state.reviews = [review, ...state.reviews.filter((item) => item.week !== review.week)].slice(0, KEEP_REVIEWS)
      state.lessons = review.lessons
    })
    return review
  },

  /** 问店长：只回答，不做事 */
  async ask(question: string) {
    const text = String(question || '').trim().slice(0, 500)
    if (!text) throw new Error('先输入问题')
    if (asking) throw new Error('店长还在回答上一个问题')
    asking = true
    const mine: AiManagerChatMessage = { id: randomUUID(), role: 'user', text, at: deps.now() }
    try {
      await store.mutate((db) => { db.chat = [...db.chat, mine].slice(-KEEP_CHAT) })
      const { chat, asking: _asking, ...rest } = await this.state()
      let reply: AiManagerChatMessage
      try {
        reply = { id: randomUUID(), role: 'manager', text: await answerQuestion({ question: text, history: chat.slice(0, -1), state: rest }, deps.complete), at: deps.now() }
      } catch (error) {
        reply = { id: randomUUID(), role: 'manager', text: `没答上来：${errorText(error)}`, at: deps.now(), error: true }
      }
      await store.mutate((db) => { db.chat = [...db.chat, reply].slice(-KEEP_CHAT) })
      return reply
    } finally {
      asking = false
    }
  },

  async clearChat() {
    return store.mutate((db) => {
      db.chat = []
      return true
    })
  },

  /** 放权建议点了「不用」：30 天内不再提 */
  async dismissTip(tool: AiManagerToolKey) {
    const now = deps.now()
    return store.mutate((db) => {
      db.dismissedTips[tool] = now
      return true
    })
  },

  /** 最近一次「每日计划」是哪天（云端闹钟用来判断今天看过店没有） */
  async dailyRanOn() {
    const db = await store.read()
    return db.runs.filter((item) => item.trigger === 'daily').map((item) => item.day).sort().pop() || ''
  },

  /** 执行网页 / 手机在电脑离线时排队的一条决定 */
  async applyDecision(decision: import('../../../shared/cloud/aiManagerSync').AiManagerDecision) {
    const target = String(decision.target || '')
    switch (decision.kind) {
      case 'approve': {
        const result = await this.approve(target, decision.options)
        if (result.status === 'failed') throw new Error(result.error || '执行失败')
        return
      }
      case 'skip': await this.skip(target); return
      case 'approveAll': {
        // 只批准你点「全部同意」时看到的那几条；那之后才出的新提案留给你看
        const db = await store.read()
        const ids = (decision.targets || []).filter((id) => db.proposals.some((item) => item.id === id && item.status === 'pending'))
        let failed = 0
        for (const id of ids) {
          const result = await this.approve(id).catch(() => null)
          if (!result || result.status === 'failed') failed += 1
        }
        if (failed) throw new Error(`${failed} 件没做成`)
        return
      }
      case 'acknowledgeAlert': await this.acknowledgeAlert(target || 'all'); return
      case 'resumeTool': await this.resumeTool(target as AiManagerToolKey); return
      case 'undo': await this.undo(target); return
      case 'saveSettings': await this.saveSettings(decision.patch || {}); return
      case 'run': if (!running) await this.run('manual'); return
      case 'dismissTip': await this.dismissTip(target as AiManagerToolKey); return
      // 手机上审样品、回消息（电脑不在线时排的队）
      case 'creatorSample':
        if (!decision.creator?.shopId || !decision.creator.applyId) throw new Error('缺少样品信息')
        await applyCreatorDecision({ kind: 'creatorSample', shopId: decision.creator.shopId, applyId: decision.creator.applyId, action: decision.creator.action === 'reject' ? 'reject' : 'approve' })
        creatorCache = null
        return
      case 'creatorReply':
        if (!decision.creator?.shopId || !decision.creator.conversationId || !decision.creator.text) throw new Error('缺少回复内容')
        await applyCreatorDecision({ kind: 'creatorReply', shopId: decision.creator.shopId, conversationId: decision.creator.conversationId, text: decision.creator.text, zh: decision.creator.zh })
        creatorCache = null
        return
      default: throw new Error('不认识的操作')
    }
  },

  /** 48 小时没处理的待批准作废 */
  async expire() {
    const now = deps.now()
    const db = await store.read()
    if (!db.proposals.some((item) => item.status === 'pending' && item.expiresAt <= now)) return
    await store.mutate((state) => {
      for (const item of state.proposals) {
        if (item.status === 'pending' && item.expiresAt <= now) { item.status = 'expired'; item.error = '48 小时没处理，已作废'; item.decidedAt = now }
      }
    })
  },
}
