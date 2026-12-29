/**
 * 样品闭环（第三期）：审核建议、自动审核规则、催视频、样品效果。纯函数，有单测。
 *
 * 平台规则（12-18 从卖家中心样品页查到）：
 * - 审核接口 /api/v1/affiliate/sample/group/action，type 1 = 通过，2 = 拒绝（要带原因）；一次最多 5 个
 * - 拒绝原因：1 达人不符合要求，2 商品不可用，3 商品没货，99 其他；拒绝后达人 30 天后能再申请
 * - 申请 7 天不审自动取消（列表里 expired_in 是剩下的毫秒）
 */
import { postedRate } from './creatorHubFulfillment'
import type { CreatorMoneyMap } from './creatorMoney'
import type { CreatorHubCrmRow, CreatorHubSample } from './creatorHub'

const DAY = 86_400_000

export type SampleAction = 'approve' | 'reject'
export const SAMPLE_REJECT_REASONS = [1, 2, 3, 99] as const
export type SampleRejectReason = (typeof SAMPLE_REJECT_REASONS)[number]
/** 一次最多处理几个（平台限制） */
export const SAMPLE_BATCH_MAX = 5

/** 自动审核规则；某个条件是 null 就是不看这条 */
export type SampleRules = {
  /** 打开后软件每 30 分钟自动审一次 */
  enabled: boolean
  followersMin: number | null
  /** 近 30 天带货（店铺币种） */
  gmvMin: number | null
  /** 平台履约率 0..1 */
  platformRateMin: number | null
  /** 在我们店领样后几次没发视频就不再给 */
  noVideoMax: number | null
  skipBlocked: boolean
  /** 每天最多通过几个 */
  dailyMax: number | null
  /** 样品成本超过这个一律人工 */
  costManualAbove: number | null
  /** 符合的：自动通过，还是只给建议 */
  onPass: 'approve' | 'suggest'
  /** 不符合的：留给人看，还是自动拒绝 */
  onFail: 'keep' | 'reject'
}

export const DEFAULT_SAMPLE_RULES: SampleRules = {
  enabled: false,
  followersMin: 1500,
  gmvMin: null,
  platformRateMin: 0.7,
  noVideoMax: 2,
  skipBlocked: true,
  dailyMax: 20,
  costManualAbove: null,
  onPass: 'approve',
  onFail: 'keep',
}

const numOrNull = (value: unknown, min: number, max: number) => {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : null
}

export function cleanSampleRules(input: Partial<SampleRules> | undefined, base: SampleRules = DEFAULT_SAMPLE_RULES): SampleRules {
  const raw = { ...base, ...(input || {}) }
  return {
    enabled: Boolean(raw.enabled),
    followersMin: numOrNull(raw.followersMin, 0, 100_000_000),
    gmvMin: numOrNull(raw.gmvMin, 0, 1e13),
    platformRateMin: numOrNull(raw.platformRateMin, 0, 1),
    noVideoMax: raw.noVideoMax == null ? null : Math.round(numOrNull(raw.noVideoMax, 1, 20) ?? 2),
    skipBlocked: raw.skipBlocked !== false,
    dailyMax: raw.dailyMax == null ? null : Math.round(numOrNull(raw.dailyMax, 1, 500) ?? 20),
    costManualAbove: numOrNull(raw.costManualAbove, 0, 1e13),
    onPass: raw.onPass === 'suggest' ? 'suggest' : 'approve',
    onFail: raw.onFail === 'reject' ? 'reject' : 'keep',
  }
}

/** 平台给的金额文字转数字：「16.035.248₫」「$1,234.56」「1.234,5 RM」 */
export function parseMoneyText(text: string | undefined | null): number | undefined {
  const raw = String(text ?? '').trim()
  if (!raw) return undefined
  const digits = raw.replace(/[^\d.,-]/g, '')
  if (!/\d/.test(digits)) return undefined
  const lastDot = digits.lastIndexOf('.')
  const lastComma = digits.lastIndexOf(',')
  let normal: string
  if (lastDot >= 0 && lastComma >= 0) {
    // 后出现的那个是小数点
    normal = lastDot > lastComma ? digits.replace(/,/g, '') : digits.replace(/\./g, '').replace(',', '.')
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? '.' : ','
    const parts = digits.split(sep)
    // 「16.035.248」「1,234」：分隔符后面正好 3 位，是千分位
    const thousands = parts.length > 2 || parts[parts.length - 1].length === 3
    normal = thousands ? parts.join('') : parts.join('.')
  } else normal = digits
  const value = Number(normal)
  return Number.isFinite(value) ? value : undefined
}

/** 审核建议的理由（界面翻译） */
export type SampleReason =
  | { code: 'followers'; value: number; min: number }
  | { code: 'gmv'; value: number; min: number }
  | { code: 'platformRate'; value: number; min: number }
  /** value 漏发几次，posted 发过几次（在我们店） */
  | { code: 'noVideo'; value: number; max: number; posted: number }
  | { code: 'blocked' }
  | { code: 'cost'; value: number; max: number }
  | { code: 'costMissing' }
  | { code: 'dailyMax'; max: number }
  | { code: 'cannotApprove' }
  | { code: 'levelC' }

export type SampleVerdict = 'approve' | 'reject' | 'review'

export type SampleVerdictContext = {
  /** 拉黑的达人 */
  blocked: Set<string>
  /** 每个达人在我们店领样后发过几次、到期没发几次 */
  record: Map<string, { posted: number; missed: number }>
  /** 这个申请的样品成本（没录就是 undefined） */
  cost?: number
  /** 升降级规则降到 C 的达人：不再自动通过样品 */
  levelC?: Set<string>
}

/**
 * 按规则判一个待审申请：
 * - 硬伤（拉黑、领样不发、粉丝 / 带货 / 履约不够）→ 建议拒绝；
 * - 成本超、平台说不能通过 → 要人看；
 * - 都符合 → 建议通过。
 * - 发得比漏得多的老达人：偶尔漏发、粉丝或带货不够，只提醒你看，不建议拒绝。
 * 「每天最多通过」不在这里算（要看今天已经通过了几个），由调用方按顺序截断。
 */
export function sampleVerdict(sample: Pick<CreatorHubSample, 'creatorId' | 'followers' | 'creatorGmvText' | 'platformFulfillmentRate' | 'canApprove'>, rules: SampleRules, ctx: SampleVerdictContext): { verdict: SampleVerdict; reasons: SampleReason[] } {
  const hard: SampleReason[] = []
  const soft: SampleReason[] = []
  if (rules.skipBlocked && ctx.blocked.has(sample.creatorId)) hard.push({ code: 'blocked' })
  if (ctx.levelC?.has(sample.creatorId)) soft.push({ code: 'levelC' })
  const { posted, missed } = ctx.record.get(sample.creatorId) || { posted: 0, missed: 0 }
  // 自己店里的记录比粉丝数、平台比例更说明问题
  const proven = posted > missed ? soft : hard
  if (rules.noVideoMax != null && missed >= rules.noVideoMax) proven.push({ code: 'noVideo', value: missed, max: rules.noVideoMax, posted })
  if (rules.followersMin != null && (sample.followers || 0) < rules.followersMin) proven.push({ code: 'followers', value: sample.followers || 0, min: rules.followersMin })
  if (rules.gmvMin != null) {
    const gmv = parseMoneyText(sample.creatorGmvText) ?? 0
    if (gmv < rules.gmvMin) proven.push({ code: 'gmv', value: gmv, min: rules.gmvMin })
  }
  if (rules.platformRateMin != null && sample.platformFulfillmentRate != null && sample.platformFulfillmentRate < rules.platformRateMin) {
    proven.push({ code: 'platformRate', value: sample.platformFulfillmentRate, min: rules.platformRateMin })
  }
  if (sample.canApprove === false) soft.push({ code: 'cannotApprove' })
  if (rules.costManualAbove != null) {
    if (ctx.cost == null) soft.push({ code: 'costMissing' })
    else if (ctx.cost > rules.costManualAbove) soft.push({ code: 'cost', value: ctx.cost, max: rules.costManualAbove })
  }
  if (hard.length) return { verdict: 'reject', reasons: [...hard, ...soft] }
  if (soft.length) return { verdict: 'review', reasons: soft }
  return { verdict: 'approve', reasons: [] }
}

/** 拒绝时平台要的原因：都是达人的问题，选「达人不符合要求」 */
export const rejectReasonFor = (_reasons: SampleReason[]): SampleRejectReason => 1

/** 一个待审申请在审核页上的样子 */
export type SampleReviewRow = {
  sample: CreatorHubSample
  verdict: SampleVerdict
  reasons: SampleReason[]
  cost?: number
  /** 平台多久后自动取消（毫秒，按同步时间推算） */
  expireAt?: number
  /** 已经在排队 / 正在处理 */
  queued?: SampleAction
  /** 最近视频播放的中位数、平均数；没在达人广场见过这个人就没有 */
  medianViews?: number
  avgViews?: number
}

export type SampleReviewPage = {
  rows: SampleReviewRow[]
  counts: { pending: number; approve: number; reject: number; review: number; expiring: number }
  todo: { pending: number; expiring: number; toShip: number; toShipFirst?: number; /** 到货没发、没到期 */ awaiting: number; /** 其中到货超过 7 天 */ awaitingLate: number; /** 到期还没发、还能催的 */ overdue: number; missingCost: number }
  /** 今天已经通过了几个（软件里点的 + 自动审的） */
  approvedToday: number
  rules?: SampleRules
  autoCheckedAt?: number
  /** 平台后台的自动审核开着没有（读不到是 undefined） */
  platformAuto?: boolean
  syncedAt?: number
}

/** 「快过期」：2 天内会被平台自动取消 */
export const SAMPLE_EXPIRING_MS = 2 * DAY

export function sampleExpireAt(sample: Pick<CreatorHubSample, 'reviewExpireAt' | 'createdAt'>) {
  return sample.reviewExpireAt || sample.createdAt + 7 * DAY
}

export type SampleReviewItemInput = { applyId: string; action: SampleAction; reason?: SampleRejectReason }
export type SampleReviewStartInput = { shopId: string; items: SampleReviewItemInput[]; name?: string; auto?: boolean }

/* ------------------------------------------------------------ 催视频 */

export type SampleNudge = {
  enabled: boolean
  /** 到货后第几天催第一次、第一次后再过几天催第二次（第二个为 0 就只催一次） */
  days: [number, number]
  messages: [string, string]
}

export const DEFAULT_NUDGE_MESSAGES: [string, string] = [
  'Chào {name}! Mẫu {product} đã tới tay bạn chưa ạ? Bạn lên video giúp shop khi tiện nhé, cần thêm thông tin sản phẩm cứ nhắn shop!',
  'Chào {name}, shop nhắn lại về video cho mẫu {product} nè. Bạn đăng giúp shop trong tuần này được không ạ? Cảm ơn bạn nhiều!',
]

export const DEFAULT_SAMPLE_NUDGE: SampleNudge = { enabled: false, days: [5, 5], messages: [...DEFAULT_NUDGE_MESSAGES] as [string, string] }

export function cleanNudge(input: Partial<SampleNudge> | undefined, base: SampleNudge = DEFAULT_SAMPLE_NUDGE): SampleNudge {
  const raw = { ...base, ...(input || {}) }
  const days = Array.isArray(raw.days) ? raw.days : base.days
  const messages = Array.isArray(raw.messages) ? raw.messages : base.messages
  const first = Math.round(Math.min(30, Math.max(1, Number(days[0]) || 5)))
  const second = Math.round(Math.min(30, Math.max(0, Number(days[1]) || 0)))
  const text = (value: unknown, fallback: string) => String(value ?? '').trim().slice(0, 500) || fallback
  return { enabled: Boolean(raw.enabled), days: [first, second], messages: [text(messages[0], DEFAULT_NUDGE_MESSAGES[0]), String(messages[1] ?? '').trim().slice(0, 500)] }
}

/** 一个样品被催过几次、最后一次什么时候 */
export type SampleNudgeMark = { shopId: string; applyId: string; count: number; lastAt: number }

/** 到货时间：平台不给，就用「进到这个阶段的时间」；老数据没有，就按申请时间 + 物流天数估 */
export function arrivedAt(sample: Pick<CreatorHubSample, 'stage' | 'stageSince' | 'createdAt'>, logisticsBufferDays: number) {
  if (sample.stage === 'awaiting_content' && sample.stageSince) return sample.stageSince
  return sample.createdAt + logisticsBufferDays * DAY
}

/** 下一次该催是什么时候；不用再催了是 undefined */
export function nextNudgeAt(arrived: number, nudge: Pick<SampleNudge, 'days'>, mark?: Pick<SampleNudgeMark, 'count' | 'lastAt'>) {
  const count = mark?.count || 0
  if (count === 0) return arrived + nudge.days[0] * DAY
  if (count === 1 && nudge.days[1] > 0) return (mark?.lastAt || arrived) + nudge.days[1] * DAY
  return undefined
}

export type SampleShipRow = {
  sample: CreatorHubSample
  /** 通过后到期要发货（待发货才有） */
  shipBy?: number
  arrivedAt?: number
  /** 履约截止（平台给的；没有就按设置估）；还在路上、倒计时没开始是 undefined */
  deadline?: number
  nudges: number
  lastNudgeAt?: number
  nextNudgeAt?: number
  /** 催的私信已经在排队，还没发出去 */
  nudgeQueued?: boolean
  overdue: boolean
  /** 平台还没改状态，但已经查到这位达人申请后发了这个商品的视频 */
  postedAt?: number
}

/** 样品到了、还在等视频（已经查到视频的不算，不再催） */
export const waitingVideo = (row: Pick<SampleShipRow, 'sample' | 'postedAt'>) => row.sample.stage === 'awaiting_content' && !row.postedAt

/** 催视频只在店铺当地这个时段发 */
export const NUDGE_WINDOW = { from: '09:00', to: '21:00' }
export const NUDGE_AFTER_DAYS = 7

/** 今天该催的：到货满 7 天还没发、催过不到 2 次、离上次满 3 天、没有正在排队的（店长、日报都按这个数） */
export const nudgeReady = (row: SampleShipRow, now: number) => waitingVideo(row) && !row.nudgeQueued && row.arrivedAt != null && now - row.arrivedAt > NUDGE_AFTER_DAYS * DAY
  && row.nudges < 2 && (!row.lastNudgeAt || now - row.lastNudgeAt > 3 * DAY)

export type SampleShipPage = {
  rows: SampleShipRow[]
  counts: { toShip: number; shipped: number; awaiting: number; posted: number; overdue: number }
  nudge?: SampleNudge
}

/* ------------------------------------------------------------ 样品效果 */

export type SampleAdvice = 'again' | 'stop' | 'wait'

/**
 * 值得再寄：发过视频、出过单、样品 ROI 至少 5 倍（没录成本就看有没有出单）；
 * 别再寄：领了 2 次以上都没发，或者发了 3 次以上一单没出；
 * 其它：再看看。
 */
export function sampleAdvice(row: Pick<CreatorHubCrmRow, 'samplesShipped' | 'fulfilled' | 'overdue' | 'gmv' | 'sampleCost' | 'sampleCostMissing' | 'blocked'>, money?: { net: number; complete: boolean }): SampleAdvice {
  if (row.blocked) return 'stop'
  if (row.overdue >= 2 && row.fulfilled === 0) return 'stop'
  if (row.fulfilled >= 3 && row.gmv <= 0) return 'stop'
  // 账算得清就看是不是真赚；算不清才看成交够不够样品成本的 5 倍
  if (money?.complete) return row.fulfilled > 0 && row.gmv > 0 && money.net > 0 ? 'again' : 'wait'
  if (row.fulfilled > 0 && row.gmv > 0 && (row.sampleCost <= 0 || row.sampleCostMissing || row.gmv / row.sampleCost >= 5)) return 'again'
  return 'wait'
}

export type SampleEffectRow = {
  creatorId: string
  shopId: string
  handle: string
  nickname: string
  avatar?: string
  followers: number
  shipped: number
  fulfilled: number
  overdue: number
  /** 填过成本的那几份加起来 */
  cost: number
  /** 有几份没填成本 */
  costMissing: number
  /** 近 90 天成交（取消、退掉的不算） */
  gmv: number
  /** 近 90 天净赚：成交减掉商品进价、平台扣费、佣金、广告、样品；成本没填全就没有 */
  net?: number
  /** 每投入 1 块收回几块；成本没填全就没有 */
  roi?: number
  advice: SampleAdvice
}

export type SampleEffectPage = {
  rows: SampleEffectRow[]
  summary: { shipped: number; creators: number; cost: number; costMissing: number; fulfilled: number; fulfilledRate?: number; gmv: number; wasted: number; wastedCost: number }
  counts: { all: number; again: number; stop: number; wait: number }
}

export function buildSampleEffect(crm: CreatorHubCrmRow[], money: CreatorMoneyMap['rows'] = {}): SampleEffectPage {
  const rows: SampleEffectRow[] = crm
    .filter((row) => row.samplesShipped > 0)
    .map((row) => {
      const account = money[`${row.shopId}:${row.creatorId}`]
      const gmv = account ? account.gmv : row.gmv
      return {
      creatorId: row.creatorId,
      shopId: row.shopId,
      handle: row.creatorHandle,
      nickname: row.creatorNickname,
      avatar: row.creatorAvatar,
      followers: row.followers,
      shipped: row.samplesShipped,
      fulfilled: row.fulfilled,
      overdue: row.overdue,
      cost: row.sampleCost,
      costMissing: row.sampleCostMissing || 0,
      gmv,
      net: account?.complete ? account.net : undefined,
      roi: account?.complete ? account.roi : undefined,
      advice: sampleAdvice({ ...row, gmv }, account),
      }
    })
    // 赚得多的在前，算不清的按成交接着排，亏的在最后
    .sort((a, b) => Number((b.net ?? 0) >= 0) - Number((a.net ?? 0) >= 0) || (b.net ?? 0) - (a.net ?? 0) || b.gmv - a.gmv)
  const summary = rows.reduce((acc, row) => {
    acc.shipped += row.shipped
    acc.cost += row.cost
    acc.costMissing += row.costMissing
    acc.fulfilled += row.fulfilled
    acc.gmv += row.gmv
    if (row.advice === 'stop' || (row.fulfilled === 0 && row.overdue > 0)) {
      acc.wasted += 1
      acc.wastedCost += row.cost
    }
    return acc
  }, { shipped: 0, creators: rows.length, cost: 0, costMissing: 0, fulfilled: 0, gmv: 0, wasted: 0, wastedCost: 0 } as SampleEffectPage['summary'])
  summary.fulfilledRate = postedRate(summary.fulfilled, rows.reduce((sum, row) => sum + row.overdue, 0))
  const counts = { all: rows.length, again: 0, stop: 0, wait: 0 }
  for (const row of rows) counts[row.advice] += 1
  return { rows, summary, counts }
}
