/**
 * AI 店长（一期）：主进程和界面共用的类型、工具登记表、默认设置。
 *
 * 店长每天到点做一次：程序先把能做的事收成「候选」（自动驾驶的信号、GMV MAX 的建议、提醒），
 * 大模型按目标排优先级、写简报，最后由代码逐条按「区域开关 → 权限 → 每日上限 → 每月任务上限」决定：
 * 直接做 / 等批准 / 拦下。护栏全在代码里，大模型只能在候选里挑，不能自己编动作。
 */

export type AiManagerMode = 'suggest' | 'auto'
export type AiManagerPermission = 'auto' | 'approve' | 'off'
export type AiManagerArea = 'content' | 'publish' | 'ads'
export type AiManagerToolKey = 'variants' | 'publish_drafts' | 'ads_stop_loss' | 'ads_scale_up'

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
]
export const AI_MANAGER_AREAS: AiManagerArea[] = ['content', 'publish', 'ads']

export function aiManagerTool(key: AiManagerToolKey) {
  return AI_MANAGER_TOOLS.find((item) => item.key === key)!
}

export type AiManagerGoals = {
  /** 本月投放 GMV 目标（GMV MAX 店铺币种），0 = 没填 */
  monthlyGmv: number
  /** 最低利润率（%）：低于它的计划不建议加预算 */
  minMarginPct: number
  /** 店长每月最多自动发起几个生成任务 */
  monthlyTaskCap: number
  /** 一句话方向，交给大模型参考 */
  direction: string
}

export type AiManagerSettings = {
  enabled: boolean
  mode: AiManagerMode
  /** 每天几点看一遍（电脑时间） */
  hour: number
  /** 让大模型排优先级、写简报；关掉就按固定规则排 */
  useAi: boolean
  /** 看店前先同步 GMV MAX 投放数据（数据不是最新、授权有效时） */
  syncAds: boolean
  areas: Record<AiManagerArea, boolean>
  permissions: Record<AiManagerToolKey, AiManagerPermission>
  limits: Record<AiManagerToolKey, number>
  goals: AiManagerGoals
}

export const AI_MANAGER_DEFAULTS: AiManagerSettings = {
  enabled: false,
  mode: 'suggest',
  hour: 9,
  useAi: true,
  syncAds: true,
  areas: { content: true, publish: true, ads: true },
  permissions: Object.fromEntries(AI_MANAGER_TOOLS.map((tool) => [tool.key, tool.defaultPermission])) as Record<AiManagerToolKey, AiManagerPermission>,
  limits: Object.fromEntries(AI_MANAGER_TOOLS.map((tool) => [tool.key, tool.defaultLimit])) as Record<AiManagerToolKey, number>,
  goals: { monthlyGmv: 0, minMarginPct: 20, monthlyTaskCap: 60, direction: '' },
}

const int = (value: unknown, fallback: number, min: number, max: number) => {
  const n = Math.round(Number(value))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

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
    areas,
    permissions,
    limits,
    goals: {
      monthlyGmv: Math.max(0, Math.min(1e10, Number(goals.monthlyGmv) || 0)),
      minMarginPct: int(goals.minMarginPct, base.goals.minMarginPct, 0, 90),
      monthlyTaskCap: int(goals.monthlyTaskCap, base.goals.monthlyTaskCap, 0, 1000),
      direction: String(goals.direction || '').slice(0, 300),
    },
  }
}

export type AiManagerHighlightTag = 'loss' | 'winner' | 'content' | 'publish' | 'info'
export type AiManagerBrief = { summary: string; highlights: Array<{ tag: AiManagerHighlightTag; text: string }> }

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
  waitReason: 'suggest_mode' | 'needs_approval' | 'over_limit' | 'over_monthly_cap' | 'reminder'
  undoable: boolean
  route?: string
  status: AiManagerProposalStatus
  createdAt: number
  expiresAt: number
  decidedAt?: number
  error?: string
  actionId?: string
}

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
  route?: string
}

export type AiManagerStats = {
  month: string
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
  /** 数据有问题：TikTok 授权过期 / 数据好几天没更新 */
  adIssue: { kind: 'auth_expired' | 'stale'; since: string } | null
  /** 本月已过天数占比 0~1 */
  monthElapsed: number
  /** 本月店长发起的生成任务（自动 + 你批准的） */
  tasksThisMonth: number
  /** 今天各工具已自动做了几次 */
  autoToday: Record<AiManagerToolKey, number>
}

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
}

/** 本地日期 YYYY-MM-DD */
export function aiManagerDayKey(at: number) {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
