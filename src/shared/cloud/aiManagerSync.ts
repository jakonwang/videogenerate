/**
 * AI 店长的云端「看板 + 信箱 + 闹钟」（二期 b，方案 A）：大脑留在电脑上，云端只放这三样。
 *
 * - 看板：电脑把店长摘要写进同步（ai-manager-digest / current），电脑关着时网页和手机照样能看。
 * - 信箱：电脑不在线时，网页和手机上的同意、不要、改设置等写成一条「决定」（ai-manager-decisions），
 *   电脑同步时按顺序执行并把结果写回；超过 48 小时没执行的作废。
 * - 闹钟：你打开了「电脑没开时提醒我」，摘要里才带飞书机器人地址；云端每 10 分钟看一次，
 *   到了每日计划时间过 1 小时、今天还没看店、电脑也不在线，就推一条飞书（一天一次）。
 *
 * 电脑端、网页 / 手机、云端共用这一份。
 */
import type { AiManagerApproveOptions, AiManagerSettings, AiManagerState } from '../aiManager'

export const AI_MANAGER_DIGEST_ID = 'current'
export const AI_MANAGER_ALARM_ID = 'current'
export const AI_MANAGER_DECISION_TTL_MS = 48 * 3_600_000
/** 电脑多久没上报算不在线（电脑每分钟同步一次，在线状态每 50 秒写一次） */
export const DESKTOP_STALE_MS = 15 * 60_000

/** 闹钟要的东西：只有打开「电脑没开时提醒我」才会放进摘要 */
export type AiManagerAlarmConfig = {
  webhookUrl: string
  secret: string
  /** 每日计划几点（电脑时间） */
  dailyHour: number
  /** 电脑所在时区：new Date().getTimezoneOffset()，例如越南是 -420 */
  tzOffsetMinutes: number
}

export type AiManagerDigest = Omit<AiManagerState, 'running' | 'asking'> & {
  /** 电脑写这份摘要的时间 */
  at: number
  /** 最近一次「每日计划」是哪天（电脑本地日期） */
  dailyRanOn: string
  alarm?: AiManagerAlarmConfig
}

/** 云端闹钟记下的：哪天已经提醒过 */
export type AiManagerAlarmState = { lastSentDay: string; sentAt: number; error?: string }

export type AiManagerDecisionKind = 'approve' | 'skip' | 'approveAll' | 'acknowledgeAlert' | 'resumeTool' | 'undo' | 'saveSettings' | 'run' | 'dismissTip' | 'creatorSample' | 'creatorReply'
export type AiManagerDecision = {
  kind: AiManagerDecisionKind
  /** 待批准 / 做过的事 / 提醒的 id，或工具名 */
  target?: string
  /** 全部同意：你点的时候看到的那几条（电脑上线时新出的提案不会被顺带批准） */
  targets?: string[]
  patch?: Partial<AiManagerSettings>
  /** 同意时的调整（去掉哪些人、回复改成什么） */
  options?: AiManagerApproveOptions
  /** 手机上审样品 / 回消息 */
  creator?: { shopId: string; applyId?: string; action?: 'approve' | 'reject'; conversationId?: string; text?: string; zh?: string }
  /** 给人看的：排的是哪件事 */
  title?: string
  decidedAt: number
  /** 电脑执行后写回 */
  result?: 'done' | 'failed' | 'expired'
  resultAt?: number
  error?: string
}

/** 网页 / 手机在电脑离线时看到的状态 */
export type AiManagerOffline = { since: number; queued: number }

/** 按 UTF-8 字节算（服务器按字节和 256KB 比），留余量 */
const MAX_DIGEST_BYTES = 200 * 1024
const utf8Bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

/** 电脑端：把店长状态整理成摘要（去掉过程字段，控制大小） */
export function buildAiManagerDigest(state: AiManagerState, extra: { at: number; dailyRanOn: string; alarm?: AiManagerAlarmConfig }): AiManagerDigest {
  const { running: _running, asking: _asking, ...rest } = state
  const digest: AiManagerDigest = {
    ...rest,
    actions: rest.actions.slice(0, 60),
    chat: rest.chat.slice(-20),
    recentDecided: rest.recentDecided.slice(0, 30),
    at: extra.at,
    dailyRanOn: extra.dailyRanOn,
    ...(extra.alarm ? { alarm: extra.alarm } : {}),
  }
  // 单条同步记录有上限：太大就按顺序少带对话、做过的事、处理过的、待批准；每步都在变小，一定会结束
  const shrink: Array<() => boolean> = [
    () => (digest.chat.length ? ((digest.chat = digest.chat.slice(Math.ceil(digest.chat.length / 2))), true) : false),
    () => (digest.actions.length > 10 ? ((digest.actions = digest.actions.slice(0, Math.max(10, Math.floor(digest.actions.length / 2)))), true) : false),
    () => (digest.recentDecided.length ? ((digest.recentDecided = []), true) : false),
    () => (digest.actions.length ? ((digest.actions = []), true) : false),
    () => (digest.pending.length > 20 ? ((digest.pending = digest.pending.slice(0, 20)), true) : false),
    () => (digest.latestReview ? ((digest.latestReview = null), true) : false),
    // 达人日报里给手机审样品、回消息的列表：先砍一半，再不带
    () => (digest.creators?.shops.some((shop) => shop.samples.length > 5 || shop.inbox.length > 5)
      ? ((digest.creators = { ...digest.creators, shops: digest.creators.shops.map((shop) => ({ ...shop, samples: shop.samples.slice(0, Math.ceil(shop.samples.length / 2)), inbox: shop.inbox.slice(0, Math.ceil(shop.inbox.length / 2)) })) }), true)
      : false),
  ]
  while (utf8Bytes(digest) > MAX_DIGEST_BYTES) {
    if (!shrink.some((step) => step())) break
  }
  return digest
}

/** 摘要内容变了没有（不看写入时间） */
export function digestFingerprint(digest: AiManagerDigest) {
  const { at: _at, ...rest } = digest
  return JSON.stringify(rest)
}

/** 决定还该不该执行 */
export function decisionExpired(decision: AiManagerDecision, now: number) {
  return now - decision.decidedAt > AI_MANAGER_DECISION_TTL_MS
}

/** 网页 / 手机：电脑不在线时，用摘要 + 还在排队的决定拼出页面要的状态 */
export function offlineState(digest: AiManagerDigest, decisions: Array<{ id: string; data: AiManagerDecision }>, now: number): AiManagerState & { offline: AiManagerOffline } {
  const queued = decisions.filter((item) => !item.data.result && !decisionExpired(item.data, now)).map((item) => item.data).sort((a, b) => a.decidedAt - b.decidedAt)
  const { at, dailyRanOn: _ran, alarm: _alarm, ...state } = digest
  let settings = state.settings
  for (const item of queued) if (item.kind === 'saveSettings' && item.patch) settings = mergeSettings(settings, item.patch)
  const queuedTargets = new Set(queued.filter((item) => item.target).map((item) => `${item.kind}:${item.target}`))
  const approveAllIds = new Set(queued.filter((item) => item.kind === 'approveAll').flatMap((item) => item.targets || []))
  const seenAll = queued.some((item) => item.kind === 'acknowledgeAlert' && item.target === 'all')
  // 手机上已经排队审过 / 回过的，从列表里拿掉
  const queuedSamples = new Set(queued.filter((item) => item.kind === 'creatorSample').map((item) => item.creator?.applyId || ''))
  const queuedReplies = new Set(queued.filter((item) => item.kind === 'creatorReply').map((item) => item.creator?.conversationId || ''))
  const creators = state.creators && (queuedSamples.size || queuedReplies.size)
    ? { ...state.creators, shops: state.creators.shops.map((shop) => ({ ...shop, samples: shop.samples.filter((item) => !queuedSamples.has(item.applyId)), inbox: shop.inbox.filter((item) => !queuedReplies.has(item.conversationId)) })) }
    : state.creators
  return {
    ...state,
    creators,
    settings,
    pending: state.pending.map((item) => (queuedTargets.has(`approve:${item.id}`) || queuedTargets.has(`skip:${item.id}`) || (approveAllIds.has(item.id) && item.status === 'pending')
      ? { ...item, queued: queuedTargets.has(`skip:${item.id}`) ? 'skip' as const : 'approve' as const }
      : item)),
    alerts: state.alerts.filter((item) => !seenAll && !queuedTargets.has(`acknowledgeAlert:${item.id}`)),
    running: false,
    asking: false,
    offline: { since: at, queued: queued.length },
  }
}

function mergeSettings(current: AiManagerSettings, patch: Partial<AiManagerSettings>): AiManagerSettings {
  return {
    ...current,
    ...patch,
    areas: { ...current.areas, ...(patch.areas || {}) },
    permissions: { ...current.permissions, ...(patch.permissions || {}) },
    limits: { ...current.limits, ...(patch.limits || {}) },
    goals: { ...current.goals, ...(patch.goals || {}) },
    creators: { ...current.creators, ...(patch.creators || {}) },
  }
}

/** 电脑所在时区的「今天」和钟点 */
export function localClock(now: number, tzOffsetMinutes: number) {
  const local = new Date(now - tzOffsetMinutes * 60_000)
  const day = `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}-${String(local.getUTCDate()).padStart(2, '0')}`
  return { day, hour: local.getUTCHours(), minute: local.getUTCMinutes() }
}

/** 云端闹钟：现在该不该提醒「电脑没开，今天店长没看店」 */
export function alarmDue(input: { now: number; digest: Pick<AiManagerDigest, 'alarm' | 'dailyRanOn' | 'settings'>; desktopSeenAt: number; lastSentDay?: string }) {
  const alarm = input.digest.alarm
  if (!alarm || !input.digest.settings.enabled || !input.digest.settings.offlineAlarm) return null
  const { day, hour, minute } = localClock(input.now, alarm.tzOffsetMinutes)
  if (hour * 60 + minute < Math.min((alarm.dailyHour + 1) * 60, 23 * 60 + 59)) return null
  if (input.digest.dailyRanOn === day || input.lastSentDay === day) return null
  if (input.now - input.desktopSeenAt < DESKTOP_STALE_MS) return null
  return { day }
}

/** 闹钟推到飞书的文字 */
export function alarmMessage(input: { day: string; dailyHour: number; desktopSeenAt: number; tzOffsetMinutes: number }) {
  const seen = input.desktopSeenAt ? localClock(input.desktopSeenAt, input.tzOffsetMinutes) : null
  const seenText = seen ? `电脑最后在线是 ${seen.day.slice(5)} ${String(seen.hour).padStart(2, '0')} 点前后。` : ''
  return `KLIPMILL AI 店长：今天（${input.day}）到了 ${input.dailyHour}:00 还没看店，电脑好像没开。${seenText}打开电脑上的 KLIPMILL，店长会马上补看一遍；在网页或手机上批准的事也会在那时执行。`
}

