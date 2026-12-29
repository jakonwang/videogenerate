/**
 * AI 店长（一期）：主进程和界面共用的类型、工具登记表、默认设置。
 *
 * 店长每天到点做一次：程序先把能做的事收成「候选」（自动驾驶的信号、GMV MAX 的建议、提醒），
 * 大模型按目标排优先级、写简报，最后由代码逐条按「区域开关 → 权限 → 每日上限 → 每月任务上限」决定：
 * 直接做 / 等批准 / 拦下。护栏全在代码里，大模型只能在候选里挑，不能自己编动作。
 */

import type { AiManagerProfitReview } from './aiManagerReview'
import type { AiManagerOwnLearning } from './ownLearning'
import { AI_MANAGER_CAPS_DEFAULTS, CREATOR_PICK_KINDS, normalizeAiManagerCaps, type AiManagerCaps } from './aiManagerCaps'
import { DAILY_PRODUCTION_DEFAULTS, normalizeDailyProduction, type DailyProductionSettings, type DailyProductionView } from './dailyProduction'
import { AUTO_PUBLISH_DEFAULTS, normalizeAutoPublish, tightenAutoPublish, type AutoPublishSettings, type AutoPublishView } from './autoPublish'

export type AiManagerMode = 'suggest' | 'auto'
export type AiManagerPermission = 'auto' | 'approve' | 'off'
export type AiManagerArea = 'content' | 'publish' | 'ads' | 'launch' | 'creators'
export type AiManagerToolKey = 'variants' | 'publish_drafts' | 'ads_stop_loss' | 'ads_scale_up' | 'launch_product' | 'publish_submit' | 'clone_video'
  | AiManagerCreatorTool
/** 第六期：达人（都会往平台发东西，默认全部等你批准） */
export type AiManagerCreatorTool = 'creator_samples' | 'creator_invite' | 'creator_groups' | 'creator_nudge' | 'creator_reply' | 'creator_spark'
export const AI_MANAGER_CREATOR_TOOLS: AiManagerCreatorTool[] = ['creator_samples', 'creator_invite', 'creator_groups', 'creator_nudge', 'creator_reply', 'creator_spark']

export type AiManagerToolMeta = {
  key: AiManagerToolKey
  area: AiManagerArea
  /** 默认：自己做 / 等批准 / 不做 */
  defaultPermission: AiManagerPermission
  /** 每天自动做的上限（你批准的不受限） */
  defaultLimit: number
  maxLimit: number
  /** 算不算一个生成任务（受每月任务上限约束） */
  generation: boolean
  /** 做完能不能撤销 */
  undoable: 'yes' | 'no' | 'sometimes'
}

/** 工具登记表：店长能做的每件事都在这里登记，界面和护栏都读这一份 */
export const AI_MANAGER_TOOLS: AiManagerToolMeta[] = [
  { key: 'variants', area: 'content', defaultPermission: 'auto', defaultLimit: 3, maxLimit: 20, generation: true, undoable: 'no' },
  { key: 'publish_drafts', area: 'publish', defaultPermission: 'auto', defaultLimit: 1, maxLimit: 5, generation: false, undoable: 'no' },
  { key: 'ads_stop_loss', area: 'ads', defaultPermission: 'approve', defaultLimit: 5, maxLimit: 20, generation: false, undoable: 'sometimes' },
  { key: 'ads_scale_up', area: 'ads', defaultPermission: 'approve', defaultLimit: 3, maxLimit: 10, generation: false, undoable: 'sometimes' },
  // 三期：把选品和发布接进来，链路闭环（都会对外、花钱，默认等你批准）
  { key: 'launch_product', area: 'launch', defaultPermission: 'approve', defaultLimit: 2, maxLimit: 10, generation: true, undoable: 'no' },
  { key: 'publish_submit', area: 'publish', defaultPermission: 'approve', defaultLimit: 1, maxLimit: 5, generation: false, undoable: 'no' },
  // 复刻爆款：照同品类的爆款视频从头复刻一条（要几十分钟、花点数，默认等你批准，每天最多 2 条）
  { key: 'clone_video', area: 'content', defaultPermission: 'approve', defaultLimit: 2, maxLimit: 5, generation: true, undoable: 'no' },
  // 六期：达人。上限按「份 / 人 / 条」算（不是次数）；都会在卖家中心里替你操作，默认等你批准
  { key: 'creator_samples', area: 'creators', defaultPermission: 'approve', defaultLimit: 20, maxLimit: 50, generation: false, undoable: 'no' },
  { key: 'creator_invite', area: 'creators', defaultPermission: 'approve', defaultLimit: 40, maxLimit: 200, generation: false, undoable: 'no' },
  { key: 'creator_groups', area: 'creators', defaultPermission: 'approve', defaultLimit: 200, maxLimit: 1000, generation: false, undoable: 'sometimes' },
  { key: 'creator_nudge', area: 'creators', defaultPermission: 'approve', defaultLimit: 30, maxLimit: 100, generation: false, undoable: 'no' },
  { key: 'creator_reply', area: 'creators', defaultPermission: 'approve', defaultLimit: 20, maxLimit: 50, generation: false, undoable: 'no' },
  { key: 'creator_spark', area: 'creators', defaultPermission: 'approve', defaultLimit: 5, maxLimit: 20, generation: false, undoable: 'no' },
]
export const AI_MANAGER_AREAS: AiManagerArea[] = ['launch', 'content', 'publish', 'ads', 'creators']
/** 上新的目标市场（和一键上新一致） */
export const AI_MANAGER_LAUNCH_MARKETS = ['VN', 'TH', 'ID', 'MY', 'PH', 'US'] as const
export type AiManagerLaunchMarket = (typeof AI_MANAGER_LAUNCH_MARKETS)[number]

export function aiManagerTool(key: AiManagerToolKey) {
  return AI_MANAGER_TOOLS.find((item) => item.key === key)!
}

export type AiManagerGoals = {
  /** 本月投放 GMV 目标（GMV MAX 店铺币种），0 = 没填 */
  monthlyGmv: number
  /** 本月贡献利润目标（同币种），0 = 没填；填了就以利润为主 */
  monthlyProfit: number
  /** 最低利润率（%）：低于它的计划不建议加预算 */
  minMarginPct: number
  /** 店长每月最多自动发起几个生成任务 */
  monthlyTaskCap: number
  /** 一句话方向，交给大模型参考 */
  direction: string
}

/** Claude 直接办事的分组：出片、审成片、发布、商品、店铺、投放、达人 */
export const CLAUDE_GROUPS = ['make', 'review', 'publish', 'product', 'store', 'ads', 'creators'] as const
export type ClaudeGroup = (typeof CLAUDE_GROUPS)[number]
/** Claude 最近动手办的一件事 */
export type AiManagerClaudeWork = { id: string; at: number; group: ClaudeGroup; status: 'running' | 'done' | 'partial' | 'failed' | 'interrupted'; message: string }
const claudeGroups = (on: (group: ClaudeGroup) => boolean) => Object.fromEntries(CLAUDE_GROUPS.map((group) => [group, on(group)])) as Record<ClaudeGroup, boolean>

export type AiManagerSettings = {
  enabled: boolean
  mode: AiManagerMode
  /** 每天几点看一遍（电脑时间） */
  hour: number
  /** 让大模型排优先级、写简报；关掉就按固定规则排 */
  useAi: boolean
  /** 看店前先同步 GMV MAX 投放数据（数据不是最新、授权有效时） */
  syncAds: boolean
  /** 每小时用程序巡检一次（不花点数），有异常就提醒 */
  hourly: boolean
  /** 每周复盘：星期几（0=周日）、几点 */
  weeklyDay: number
  weeklyHour: number
  /** 异常提醒发到哪：电脑通知 / 飞书群（机器人地址在「设置 → 自动化」里配） */
  alertDesktop: boolean
  alertFeishu: boolean
  /** 上新到哪些市场 */
  launchMarkets: AiManagerLaunchMarket[]
  /** 电脑没开时让云端推飞书提醒（要把飞书机器人地址存到云端账号，所以默认关） */
  offlineAlarm: boolean
  /** 全天守店：开机自动打开、不休眠、意外退出自动重开（只对装着软件的电脑起作用，默认关） */
  alwaysOn: boolean
  /** Claude 值班：每小时给用户自己的 Claude 写一份数据，读回它的派活单（默认关） */
  claudeDesk: boolean
  /** Claude 直接办事：你点头后，照 Claude 写的指令批样品、回消息、同步投放、填成本（默认关，只能在这台电脑上打开） */
  claudeDirect: boolean
  /** 直接办事里要单独打开的几组（默认全关，只能在这台电脑上打开；总开关一关就全关） */
  claudeGroups: Record<ClaudeGroup, boolean>
  areas: Record<AiManagerArea, boolean>
  /** 审核通过的成片自动排时间发出去（默认关） */
  autoPublish: AutoPublishSettings
  /** 每天出片：一天总共做几条，平均分给各个款（默认关，只能在这台电脑上改） */
  production: DailyProductionSettings
  /** 六期：达人（同步时间、发邀约用什么、日报推不推飞书） */
  creators: AiManagerCreatorSettings
  permissions: Record<AiManagerToolKey, AiManagerPermission>
  limits: Record<AiManagerToolKey, number>
  /** 自动做的额度：超出的一律等你批（只能在这台电脑上改） */
  caps: AiManagerCaps
  goals: AiManagerGoals
}

export const AI_MANAGER_CREATOR_DEFAULTS: AiManagerCreatorSettings = { autoSync: true, syncHour: 8, offShops: [], message: '', productCount: 3, commission: 15, adsCommission: 3, freeSample: true, feishuDaily: false }
export const AI_MANAGER_DEFAULTS: AiManagerSettings = {
  enabled: false,
  mode: 'suggest',
  hour: 9,
  useAi: true,
  syncAds: true,
  hourly: true,
  weeklyDay: 1,
  weeklyHour: 8,
  alertDesktop: true,
  alertFeishu: true,
  offlineAlarm: false,
  alwaysOn: false,
  claudeDesk: false,
  claudeDirect: false,
  claudeGroups: claudeGroups(() => false),
  autoPublish: AUTO_PUBLISH_DEFAULTS,
  production: DAILY_PRODUCTION_DEFAULTS,
  // 上新会生成图片、文案、视频（花点数），默认关，你在设置里打开
  areas: { content: true, publish: true, ads: true, launch: false, creators: true },
  creators: AI_MANAGER_CREATOR_DEFAULTS,
  launchMarkets: ['VN'],
  permissions: Object.fromEntries(AI_MANAGER_TOOLS.map((tool) => [tool.key, tool.defaultPermission])) as Record<AiManagerToolKey, AiManagerPermission>,
  limits: Object.fromEntries(AI_MANAGER_TOOLS.map((tool) => [tool.key, tool.defaultLimit])) as Record<AiManagerToolKey, number>,
  caps: AI_MANAGER_CAPS_DEFAULTS,
  goals: { monthlyGmv: 0, monthlyProfit: 0, minMarginPct: 20, monthlyTaskCap: 60, direction: '' },
}

/** 达人的设置。挑人模板（选达人页存的筛选条件）在界面上选好后连条件一起存下来，主进程照着去达人广场挑人 */
export type AiManagerCreatorTemplate = { name: string; query: Record<string, unknown>; rules?: Record<string, unknown> }
export type AiManagerCreatorSettings = {
  /** 每天自动同步达人数据（店长开着、达人区域开着时才跑） */
  autoSync: boolean
  /** 店铺当地时间几点同步 */
  syncHour: number
  /** 不同步、店长不管的店 */
  offShops: string[]
  /** 发邀约 / 补满：按哪个筛选模板挑人（没选就不提发邀约） */
  template?: AiManagerCreatorTemplate
  /** 邀约话术（空 = 内置邀约 1） */
  message: string
  /** 带近 7 天卖得最好的几个商品 */
  productCount: number
  /** 佣金 %，免费样品 */
  commission: number
  /** 广告佣金 %：达人的视频被投广告后带来的单付几个点 */
  adsCommission: number
  freeSample: boolean
  /** 找会卖什么的新达人；不填 = 不限 */
  inviteGoods?: 'necklace' | 'bracelet'
  /** 达人日报推到飞书群（默认关） */
  feishuDaily: boolean
}

function normalizeCreatorSettings(input: any): AiManagerCreatorSettings {
  const src = input && typeof input === 'object' ? input : {}
  const base = AI_MANAGER_CREATOR_DEFAULTS
  const template = src.template && typeof src.template === 'object' && src.template.name && src.template.query && typeof src.template.query === 'object'
    ? { name: String(src.template.name).slice(0, 40), query: src.template.query as Record<string, unknown>, rules: src.template.rules && typeof src.template.rules === 'object' ? src.template.rules as Record<string, unknown> : undefined }
    : undefined
  return {
    autoSync: src.autoSync !== false,
    syncHour: int(src.syncHour, base.syncHour, 0, 23),
    offShops: Array.isArray(src.offShops) ? [...new Set(src.offShops.map(String))].slice(0, 50) as string[] : [],
    template,
    message: String(src.message || '').slice(0, 500),
    productCount: int(src.productCount, base.productCount, 1, 10),
    commission: Math.min(80, Math.max(1, Math.round(Number(src.commission) || base.commission))),
    adsCommission: Math.min(80, Math.max(1, Math.round(Number(src.adsCommission) || base.adsCommission))),
    freeSample: src.freeSample !== false,
    inviteGoods: src.inviteGoods === 'necklace' || src.inviteGoods === 'bracelet' ? src.inviteGoods : undefined,
    feishuDaily: src.feishuDaily === true,
  }
}

const int = (value: unknown, fallback: number, min: number, max: number) => {
  const n = Math.round(Number(value))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

export const REMOTE_CLOSE_ONLY = '这项只能在电脑上打开或调大，手机和网页上只能关'
/**
 * 手机、网页改设置：会自己动手、花钱、对外发东西的新开关只能关，不能开；自动做的额度、每天出片的条数只能在电脑上改。
 * 返回收下的那部分（只有改动过的项，存的时候和现在的合并）。
 */
export function closeOnlyRemote(patch: Partial<AiManagerSettings> | null | undefined, current?: Partial<AiManagerSettings>): Partial<AiManagerSettings> {
  const { alwaysOn, claudeDesk, claudeDirect, claudeGroups: groups, autoPublish, production, caps, ...rest } = patch || {}
  const closed = CLAUDE_GROUPS.filter((group) => groups?.[group] === false)
  const kinds = CREATOR_PICK_KINDS.filter((kind) => caps?.creators?.kinds?.[kind]?.auto === false)
  const scoutOff = (caps?.creators as { scoutSearch?: boolean } | undefined)?.scoutSearch === false
  const publish = tightenAutoPublish(autoPublish, normalizeAutoPublish(current?.autoPublish))
  return {
    ...rest,
    ...(alwaysOn === false ? { alwaysOn } : {}),
    ...(claudeDesk === false ? { claudeDesk } : {}),
    ...(claudeDirect === false ? { claudeDirect } : {}),
    ...(closed.length ? { claudeGroups: Object.fromEntries(closed.map((group) => [group, false])) as Record<ClaudeGroup, boolean> } : {}),
    ...(publish ? { autoPublish: publish as AutoPublishSettings } : {}),
    ...(production?.enabled === false ? { production: { enabled: false } as DailyProductionSettings } : {}),
    ...(kinds.length || scoutOff ? { caps: { creators: { ...(kinds.length ? { kinds: Object.fromEntries(kinds.map((kind) => [kind, { auto: false }])) } : {}), ...(scoutOff ? { scoutSearch: false } : {}) } } as unknown as AiManagerCaps } : {}),
  }
}
/** 有改动、但一项都不能收：要告诉用户，不能当作存好了 */
export const remoteRefused = (patch: object | null | undefined, kept: object) => Object.keys(patch || {}).length > 0 && !Object.keys(kept).length

export function normalizeAiManagerSettings(input: any = {}): AiManagerSettings {
  const src = input && typeof input === 'object' ? input : {}
  const base = AI_MANAGER_DEFAULTS
  const areas = { ...base.areas }
  for (const area of AI_MANAGER_AREAS) if (typeof src.areas?.[area] === 'boolean') areas[area] = src.areas[area]
  const permissions = { ...base.permissions }
  const limits = { ...base.limits }
  for (const tool of AI_MANAGER_TOOLS) {
    const mode = src.permissions?.[tool.key]
    if (mode === 'auto' || mode === 'approve' || mode === 'off') permissions[tool.key] = mode
    limits[tool.key] = int(src.limits?.[tool.key], tool.defaultLimit, 0, tool.maxLimit)
  }
  const goals = src.goals || {}
  return {
    enabled: Boolean(src.enabled),
    mode: src.mode === 'auto' ? 'auto' : 'suggest',
    hour: int(src.hour, base.hour, 0, 23),
    useAi: src.useAi !== false,
    syncAds: src.syncAds !== false,
    hourly: src.hourly !== false,
    weeklyDay: int(src.weeklyDay, base.weeklyDay, 0, 6),
    weeklyHour: int(src.weeklyHour, base.weeklyHour, 0, 23),
    alertDesktop: src.alertDesktop !== false,
    alertFeishu: src.alertFeishu !== false,
    offlineAlarm: src.offlineAlarm === true,
    alwaysOn: src.alwaysOn === true,
    claudeDesk: src.claudeDesk === true,
    claudeDirect: src.claudeDesk === true && src.claudeDirect === true,
    claudeGroups: claudeGroups((group) => src.claudeDesk === true && src.claudeDirect === true && src.claudeGroups?.[group] === true),
    autoPublish: normalizeAutoPublish(src.autoPublish),
    production: normalizeDailyProduction(src.production),
    launchMarkets: (() => {
      const list = (Array.isArray(src.launchMarkets) ? src.launchMarkets : []).filter((item: unknown) => (AI_MANAGER_LAUNCH_MARKETS as readonly string[]).includes(String(item)))
      return list.length ? [...new Set(list)] as AiManagerLaunchMarket[] : [...base.launchMarkets]
    })(),
    areas,
    creators: normalizeCreatorSettings(src.creators),
    permissions,
    limits,
    caps: normalizeAiManagerCaps(src.caps),
    goals: {
      monthlyGmv: Math.max(0, Math.min(1e10, Number(goals.monthlyGmv) || 0)),
      monthlyProfit: Math.max(0, Math.min(1e10, Number(goals.monthlyProfit) || 0)),
      minMarginPct: int(goals.minMarginPct, base.goals.minMarginPct, 0, 90),
      monthlyTaskCap: int(goals.monthlyTaskCap, base.goals.monthlyTaskCap, 0, 10_000),
      direction: String(goals.direction || '').slice(0, 300),
    },
  }
}

export type AiManagerHighlightTag = 'loss' | 'winner' | 'content' | 'publish' | 'info'
export type AiManagerBrief = { summary: string; highlights: Array<{ tag: AiManagerHighlightTag; text: string }>; by?: 'claude' }

export type AiManagerRun = {
  id: string
  day: string
  trigger: 'daily' | 'manual'
  startedAt: number
  finishedAt?: number
  status: 'running' | 'done' | 'failed'
  brief?: AiManagerBrief
  /** 这次有没有用到大模型（失败或关掉时按规则排） */
  usedAi: boolean
  aiError?: string
  counts: { done: number; pending: number; blocked: number }
  /** 看店前同步投放数据的结果（没同步就没有） */
  adSync?: { status: 'done' | 'failed'; error?: string; dataThrough?: string }
  error?: string
}

export type AiManagerChange = { label: string; from: string; to: string }

/** 提议的依据：几个关键数字、预计影响、把握（1~4 格）、要花什么。全部由程序按数据算，不让大模型编 */
export type AiManagerEvidence = {
  metrics: Array<{ label: string; value: string; tone?: 'good' | 'bad' }>
  impact?: { label: string; value: string; tone?: 'good' | 'bad' }
  confidence: 1 | 2 | 3 | 4
  cost?: string
}

/** 事后核对效果用：这件事动的是哪个投放计划 / 哪些 TikTok 商品 */
export type AiManagerTarget = { kind: 'campaign'; id: string } | { kind: 'products'; ids: string[] }

/** 做完 7 天后核对：前 7 天 vs 后 7 天 */
export type AiManagerOutcome = {
  verdict: 'hit' | 'miss'
  /** 给人看的结果，例如「ROI 1.31 → 2.05」 */
  text: string
  /** 估算多赚（负数 = 少赚）；没填成本算不出时为 null */
  gained: number | null
  at: number
}

export type AiManagerProposalStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped' | 'expired' | 'acknowledged'
export type AiManagerProposal = {
  id: string
  runId: string
  /** 同一件事的稳定标识，用来去重、记住你拒绝过 */
  key: string
  /** 提醒没有工具，只需要你知道 */
  tool: AiManagerToolKey | 'reminder'
  area: AiManagerArea
  title: string
  reason: string
  change?: AiManagerChange
  /** 受什么护栏限制（给人看的） */
  guard?: string
  /** 为什么没有自动做：模式是只建议 / 权限是等批准 / 超出上限 */
  waitReason: 'suggest_mode' | 'needs_approval' | 'over_limit' | 'over_monthly_cap' | 'reminder' | 'paused_after_errors' | 'ads_data_gap' | 'braked' | 'over_cap'
  /** 为什么没自己做，一句话（刹车、超出额度时有） */
  waitNote?: string
  /** 批准时你单独去掉的人：以后不自动发给他 */
  excluded?: string[]
  undoable: boolean
  route?: string
  status: AiManagerProposalStatus
  createdAt: number
  expiresAt: number
  decidedAt?: number
  error?: string
  actionId?: string
  /** 网页 / 手机：电脑不在线时已排队，等电脑上线执行 */
  queued?: 'approve' | 'skip'
  evidence?: AiManagerEvidence
  /** 商品图（TikTok 商品在 GMV MAX 成本表里的图） */
  imageUrl?: string
  productName?: string
  /** 达人：涉及哪些人（审样品带建议，同意时可以去掉某几个） */
  people?: AiManagerPerson[]
  /** 达人：回消息（达人说了什么、店长写的回复，同意时可以改字） */
  chats?: AiManagerChatReply[]
  shopName?: string
  /** 批了会动到多少（确认清单用）；不跟着「全部同意」走的原因；批的时候发现今天已经照这条做过 */
  scopes?: import('./managerBulk').ManagerScope[]
  solo?: import('./managerBulk').ManagerSolo
  doneToday?: true
  /** Claude 看过这条的意见；hold = 先别自动做 */
  claude?: { verdict: 'do' | 'hold'; why: string }
  /** 说的是哪件事：编号每天会变的（投放建议按数据重算），靠它认出是同一件 */
  topic?: string
}

export type AiManagerPerson = { id: string; handle: string; nickname?: string; avatar?: string; sub?: string; note?: string; advice?: 'approve' | 'reject' | 'skip' }
export type AiManagerChatReply = { id: string; handle: string; avatar?: string; them: string; themZh?: string; /** 我们请他拍视频，他答应了 */ agreed?: boolean; /** 他真正问什么（结合上下文） */ asking?: string; reply: string; replyZh?: string; at: number }
/** 同意时的调整：去掉哪些人、回复改成什么 */
export type AiManagerApproveOptions = { exclude?: string[]; texts?: Record<string, string> }

export type AiManagerActionStatus = 'running' | 'done' | 'failed' | 'blocked' | 'undone'
export type AiManagerAction = {
  id: string
  at: number
  runId?: string
  /** 同一件事的稳定标识（和待批准的 key 一致） */
  key?: string
  tool: AiManagerToolKey
  title: string
  reason: string
  change?: AiManagerChange
  /** auto：店长自己做的；approved：你批准的；blocked：被护栏拦下 */
  by: 'auto' | 'approved' | 'blocked'
  status: AiManagerActionStatus
  result?: string
  /** 能撤销时才有 */
  undo?: { kind: 'gmv_rollback'; recommendationId: string; until: number }
  undoneAt?: number
  conversationId?: string
  agentRunId?: string
  /** 复刻爆款：交给无人值守复刻的项目 id（跑完前状态是 running） */
  cloneProjectId?: string
  route?: string
  /** 做的时候预计的影响（给人看） */
  expected?: string
  target?: AiManagerTarget
  outcome?: AiManagerOutcome
  /** 达人：这件事涉及多少人 / 份 / 条（每天上限按这个算） */
  size?: number
  /** 出片：哪一款照哪条片做的，同一天不重复开 */
  work?: string
  /** 投放放量：一天最多可能多花多少（和每天花费上限比） */
  extraSpend?: number
  /** 达人：建了哪些达人中心任务、当场确认发成功几条 */
  taskIds?: string[]
  delivered?: number
  /** 达人回消息：没发出去的几条（会话@时间），下次留给你 */
  unsent?: string[]
}

export type AiManagerStats = {
  month: string
  /** 真实保本线超过 3 天没重算：利润还算不出（不是没填成本） */
  profitStale?: boolean
  /** 本月投放 GMV / 花费（GMV MAX，按店铺币种直接相加） */
  adGmv: number
  adCost: number
  roi: number
  /** 本月投放数从哪来：计划日报 / 素材日报加总（计划日报本月没数据时）/ 都没有 */
  adSource: 'campaign' | 'creative' | 'none'
  /** 投放数据最新到哪一天（YYYY-MM-DD，没有数据为空） */
  dataThrough: string
  /** 金额的币种（多个币种时取金额最大的那个，不同币种不相加） */
  currency: string
  /** 最近有数据的 7 天（截止到 dataThrough）：月初或同步断了时给个参考 */
  recent: { gmv: number; cost: number; from: string; to: string } | null
  /** 数据有问题：TikTok 授权过期 / 数据好几天没更新 / 有店不在现在的授权里（这些店不算进合计） */
  adIssue: { kind: 'auth_expired' | 'stale' | 'missing_stores'; since: string; stores?: string[] } | null
  /** 本月贡献利润（按 GMV MAX 里填的成本算；没填成本的商品不算进来） */
  profit: AiManagerProfit | null
  /** 目标拆解：每天要做到多少、现在做到多少 */
  plan: AiManagerGoalPlan | null
  /** 本月已过天数占比 0~1 */
  monthElapsed: number
  /** 本月店长发起的生成任务（自动 + 你批准的） */
  tasksThisMonth: number
  /** 今天各工具已自动做了几次 */
  autoToday: Record<AiManagerToolKey, number>
}

export type AiManagerProfit = {
  /** 贡献利润 = 有成本的商品：成交额 × 利润率 − 花费 */
  value: number
  /** 算进来的商品的成交额、花费 */
  revenue: number
  cost: number
  /** 有成本的成交额占全部成交额的比例 0~1 */
  coverage: number
  /** 在花钱但没填成本的商品（按花费排） */
  missingCost: Array<{ productId: string; name: string; cost: number; revenue: number }>
  /** 本月没数据时用的是最近 7 天 */
  window: 'month' | 'recent'
  /** 钱去哪了：全部商品的成交额、花费；有成本的商品的商品成本和平台费（成交额 × (1 − 利润率)） */
  totalRevenue?: number
  totalCost?: number
  goodsCost?: number
}

/* ------------------------------------------------------------------ 四期：经营看板（全是程序算，不花点数） */

/** 商品四类：放量（又赚又多）/ 维持（赚但量小）/ 优化（花得多不赚）/ 止损（不赚也没量） */
export type AiManagerQuadrant = 'scale' | 'keep' | 'fix' | 'stop'
export const AI_MANAGER_QUADRANTS: AiManagerQuadrant[] = ['scale', 'keep', 'fix', 'stop']

export type AiManagerProductRow = {
  /** TikTok 商品 id */
  productId: string
  name: string
  imageUrl?: string
  quadrant: AiManagerQuadrant
  /** 最近 7 天（截止到数据最新那天） */
  roi: number
  spend: number
  revenue: number
  orders: number
  /** 有花费的视频素材数 */
  creatives: number
  /** 保本 ROI（填了成本才有） */
  breakEvenRoi: number | null
  /** 结算单还不够，保本 ROI 是按填的成本估的 */
  breakEvenGuess?: boolean
  /** 7 天每天的成交额 */
  trend: number[]
  /** 店长对它的打算：有待批准的就写那件事，没有就按分类给默认打法 */
  plan: string
  planFromProposal: boolean
}

export type AiManagerCreativeRow = {
  creativeId: string
  name: string
  productId: string
  productName: string
  imageUrl?: string
  /** 最近 14 天有花费的天数 */
  days: number
  spend: number
  /** 点击率：头 3 天平均 → 最近 3 天平均（百分比） */
  ctrFrom: number
  ctrTo: number
  ctr: number[]
  status: 'fatigue' | 'hot' | 'steady'
  /** 已经安排了替补（出变体 / 复刻） */
  replaced: boolean
}

export type AiManagerHealthPart = 'profit' | 'ads' | 'fresh' | 'publish' | 'data'
export type AiManagerHealth = {
  score: number
  /** 7 天前的分（没记录为 null） */
  prevScore: number | null
  parts: Array<{ key: AiManagerHealthPart; score: number | null }>
}

export type AiManagerOutcomeSummary = {
  /** 最近 30 天核对过的 */
  evaluated: number
  hits: number
  /** 估算多赚（只算填了成本的） */
  gained: number
  /** 做了还不满 7 天、等着核对的 */
  watching: number
  items: Array<{ actionId: string; title: string; at: number; by: 'auto' | 'approved'; expected?: string; outcome: AiManagerOutcome }>
}

/** 自己发的视频是怎么做出来的 */
export type AiManagerOwnVideoLine = 'viral' | 'story' | 'clone' | 'livephoto' | 'creative' | 'mix' | 'upload'
export type AiManagerOwnVideo = {
  videoId: string
  line: AiManagerOwnVideoLine
  title: string
  productId: string
  productName: string
  postedAt: number
  spend: number
  revenue: number
  orders: number
  roi: number
  /** winner 卖得好；weak 花够了还不行；early 花得还少，看不出来 */
  verdict: 'winner' | 'weak' | 'early'
}
export type AiManagerOwnVideos = {
  days: number
  posted: number
  /** 认出了 TikTok 视频编号的 */
  identified: number
  /** 投放里花过钱的 */
  measured: number
  sold: number
  lines: Array<{ line: AiManagerOwnVideoLine; posted: number; measured: number; sold: number; winners: number; spend: number; revenue: number; orders: number }>
  videos: AiManagerOwnVideo[]
  /** 哪种拍法卖得好、哪种别再用、为什么被打回 */
  learning?: AiManagerOwnLearning
}

export type AiManagerInsights = {
  at: number
  health: AiManagerHealth
  products: AiManagerProductRow[]
  quadrants: Record<AiManagerQuadrant, number>
  pipeline: { generating: number; toReview: number; toPublish: number; live: number; fatigued: number; replaced: number }
  creatives: AiManagerCreativeRow[]
  outcomes: AiManagerOutcomeSummary
  ownVideos?: AiManagerOwnVideos | null
  /** 本月店长做成的事（自动 + 你批准的） */
  doneThisMonth: number
  /** 估算省下的时间（分钟）：每件事按人工大概要花的时间算 */
  savedMinutes: number
}

/** 目标拆解：按剩余天数和最近 7 天的效率倒推每天要做到多少 */
export type AiManagerGoalPlan = {
  basis: 'profit' | 'gmv'
  goal: number
  done: number
  daysLeft: number
  /** 剩下每天要做到的 GMV、花费（按最近 7 天 ROI 推）、利润（以利润为目标时） */
  dailyGmvNeeded: number
  dailySpendNeeded: number
  dailyProfitNeeded: number
  /** 最近 7 天每天实际做到的 */
  dailyGmvNow: number
  dailySpendNow: number
  dailyProfitNow: number
  roi: number
  /** 每天要出的新素材、要发的视频：按最近 7 天的「素材 → 成交」效率倒推 */
  dailyCreativesNeeded: number
  dailyCreativesNow: number
  /** 落后多少（正数 = 落后的百分比，负数 = 领先） */
  gapPct: number
  status: 'ahead' | 'on_track' | 'behind' | 'no_data'
}

/** 某件事你一直在批准、从没拒绝 / 撤销：建议改成自己做 */
export type AiManagerDelegationTip = { tool: AiManagerToolKey; approvals: number }

/** 每小时巡检发现的异常（同一件事一天只提醒一次） */
export type AiManagerAlertKind = 'ads_loss' | 'ads_overspend' | 'creative_fatigue' | 'data_stale' | 'auth_expired' | 'action_failed' | 'tool_paused' | 'approval_expiring'
  /** 断网、掉登录、硬盘快满、错过发布、软件反复出错：总览「要你处理的」里有，不在「要注意」里重复 */
  | 'self_run' | 'orders_waiting'
export type AiManagerAlert = {
  id: string
  key: string
  at: number
  kind: AiManagerAlertKind
  level: 'critical' | 'warning'
  title: string
  detail: string
  route?: string
  acknowledgedAt?: number
  /** 合并成一条的提醒里都有谁（投放计划名、没做成的事）；出现新的才再提醒 */
  items?: string[]
  /** 没做成的事：几件、为什么（shared/managerProblem.ts 的 key，界面按它翻译） */
  problem?: { key: string; count: number; tool: AiManagerToolKey }
  /** 没发货提醒：今天已经按「超过 24 小时」提醒过，不再为同一件事响第二次 */
  escalated?: true
  /** 没发货提醒：发完了，软件自己收起来的（不是你点的「知道了」） */
  settled?: true
}

/** 总览三段里的一行：能翻译的给 key（aiManager.digest.work.*）或 problem，其余是原文；more：后面还有几条没列 */
export type AiManagerDigestLine = string | { lead?: 'failed' | 'running' | 'undone' | 'waiting'; text?: string; key?: string; values?: Record<string, string | number>; problem?: AiManagerAlert['problem']; more?: number; /** 接在后面、点了能去处理的 */ links?: Array<{ text: string; route: string }> }

/** 最近一次自动同步投放数据：成没成、连着失败几次、投放建议算到哪天 */
export type AiManagerAdSync = { at: number; status: 'done' | 'failed'; error?: string; fails: number; evaluatedThrough?: string }

/** 一次每小时巡检：纯程序，不花点数 */
export type AiManagerCheck = { at: number; found: number; alerts: number }

/** 连续出错的事：暂时改成等你批准 */
export type AiManagerPause = { until: number; reason: string; at: number }

export type AiManagerReview = {
  id: string
  /** 复盘的是哪一周：周一的日期 */
  week: string
  at: number
  usedAi: boolean
  aiError?: string
  summary: string
  wins: string[]
  problems: string[]
  /** 记住的经验：以后每天排计划都会参考 */
  lessons: string[]
  nextWeek: string[]
  numbers: { done: number; approved: number; skipped: number; failed: number; blocked: number; adGmv: number; adCost: number; prevAdGmv: number; prevAdCost: number; currency?: string }
  /** 离「冲第一」的目标差多少、差在哪、下周做什么（程序算的） */
  growth?: import('./aiManagerGrowth').GrowthReview
}

export type AiManagerChatMessage = { id: string; role: 'user' | 'manager'; text: string; at: number; error?: boolean }

export type AiManagerState = {
  settings: AiManagerSettings
  stats: AiManagerStats
  latestRun: AiManagerRun | null
  runsToday: AiManagerRun[]
  pending: AiManagerProposal[]
  /** 最近处理过的待批准（给待批准页显示「已同意 / 不要」） */
  recentDecided: AiManagerProposal[]
  actions: AiManagerAction[]
  running: boolean
  /** 最近 24 小时还没点「知道了」的异常 */
  alerts: AiManagerAlert[]
  /** 今天的每小时巡检 */
  checksToday: AiManagerCheck[]
  /** 因连续出错暂时改成等批准的事 */
  paused: Partial<Record<AiManagerToolKey, AiManagerPause>>
  latestReview: AiManagerReview | null
  lessons: string[]
  chat: AiManagerChatMessage[]
  asking: boolean
  /** 建议改成自己做的事 */
  delegationTips: AiManagerDelegationTip[]
  /** 只在网页 / 手机上、电脑不在线时有：页面显示的是电脑最后一次上报的摘要 */
  offline?: { since: number; queued: number }
  /** 经营看板（老版本电脑上报的摘要里没有） */
  insights?: AiManagerInsights
  /** 六期：达人日报（没有接入达人中心的店就没有） */
  creators?: AiManagerCreatorReport
  /** 自动发布：合格率和排好的片子（老版本电脑上报的摘要里没有） */
  autoPublish?: AutoPublishView
  production?: DailyProductionView
  /** Claude 直接办事最近办的（新的在前） */
  claudeWork?: AiManagerClaudeWork[]
  /** 今天最该改的（最多 3 件）；没有问题、或老版本电脑上报的摘要里没有 */
  topFixes?: { currency: string; items: AiManagerTopFix[] }
  /** 正踩着的刹车；needsUser 的要你点恢复 */
  brakes?: AiManagerBrakeView[]
  /** 今天做了什么 / 利润怎样 / 要你处理什么 */
  digest?: { done: AiManagerDigestLine[]; profit: AiManagerDigestLine[]; todo: AiManagerDigestLine[] }
  /** 每周按利润复盘每类动作 */
  profitReview?: AiManagerProfitReview | null
}

export type AiManagerBrakeView = { key: string; reason: string; needsUser: boolean; canResume: boolean }

/** 今天最该改的一件事：只有类型和数字，文字在界面里翻译（aiManager.topFixes.*） */
export type AiManagerTopFixKind = 'missing_cost' | 'stock_out' | 'stock_low' | 'slow_dispatch' | 'bad_reviews' | 'low_ctr' | 'high_return' | 'high_cancel'
export type AiManagerTopFix = {
  id: string
  kind: AiManagerTopFixKind
  /** 款号、商品名或店名 */
  subject: string
  /** 哪几个店在卖（店铺自己的问题为空，subject 就是店名） */
  shops: string[]
  imageUrl?: string
  /** 用哪句话说明问题、句子里的数字 */
  text: 'cost' | 'out' | 'low' | 'outSome' | 'lowSome' | 'late' | 'fast' | 'urgent' | 'reviews' | 'ctr' | 'returned' | 'cancelled'
  params: Record<string, number>
  /** 影响的金额：近 7 天成交 / 相关订单金额 / 估计一周少卖 */
  amount: number
  amountKind: 'sold' | 'orders' | 'lost'
  /** 去处理的页面 */
  route: string
}

/* ------------------------------------------------------------------ 六期：达人日报（全是程序算，不花点数） */

export type AiManagerCreatorSeller = { handle: string; nickname?: string; avatar?: string; followers: number; gmv: number; note: 'sample' | 'first' | 'self' }
export type AiManagerCreatorTodo = { text: string; sub: string; proposalKey?: string; route?: string }
/** 手机上审样品、回消息用（电脑没开时也能看） */
export type AiManagerSampleItem = { applyId: string; creatorId: string; handle: string; nickname?: string; avatar?: string; followers: number; level?: 'A' | 'B' | 'C'; productTitle: string; productImage?: string; cost?: number; appliedAt: number; expireAt?: number; /** 平台给的样品履约率；没读到就没有，不当 0 */ platformRate?: number; shipped: number; videos: number; gmv: number; verdict: 'approve' | 'reject' | 'review'; why: string }
export type AiManagerInboxItem = { conversationId: string; creatorId: string; handle: string; nickname?: string; avatar?: string; level?: 'A' | 'B' | 'C'; gmv: number; lastText: string; lastZh?: string; lastAt: number }
/** rate：发出满 7 天的人里多少发了视频；不到 10 个是 null（还算不出） */
export type AiManagerEffectCount = { total: number; posted: number; sold: number; orders: number; rate: number | null }
/** key：话术是 comeback / newstyle / trynew / nudge / spark / follow / invite / other；款是款号或商品编号 */
export type AiManagerEffectRow = AiManagerEffectCount & { key: string; label?: string }
export type AiManagerCreatorEffect = { days: number; samples: AiManagerEffectCount; styles: AiManagerEffectRow[]; talks: AiManagerEffectRow[] }

export type AiManagerCreatorShop = {
  shopId: string
  shopName: string
  currency: string
  /** 昨天（店铺当地时间）和前天 */
  day: string
  gmv: number
  prevGmv: number
  orders: number
  newSellers: AiManagerCreatorSeller[]
  monthSellers: number
  pendingSamples: number
  needLook: number
  overdue: number
  nudgeToday: number
  replies: number
  repliesWaiting: number
  quota?: { used: number; limit: number }
  /** 店长自己发的达人私信：发了几条、确认成功几条 */
  autoSent?: { yesterday: { sent: number; ok: number }; today: { sent: number; ok: number } }
  /** 近 30 天批的样品、发的私信和邀约，后来多少人发了视频、出了单 */
  effect?: AiManagerCreatorEffect
  /** 复投名单：一共几人，哪些人不再够条件（只提示，移不移出你定） */
  repeat?: { total: number; out: Array<{ key: string; handle: string; nickname: string; out: import('./creatorLedger').LedgerRepeatOut }> }
  sync: { at?: number; state: 'ok' | 'expired' | 'failed' | 'off' | 'never'; error?: string }
  /** 店长说（程序拼的一段话） */
  summary: string
  todo: AiManagerCreatorTodo[]
  samples: AiManagerSampleItem[]
  inbox: AiManagerInboxItem[]
}
export type AiManagerCreatorReport = { at: number; shops: AiManagerCreatorShop[] }

/** 本地日期 YYYY-MM-DD */
export function aiManagerDayKey(at: number) {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
