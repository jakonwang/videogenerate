/**
 * 达人邀约和私信（桌面端在店铺的联盟后台里替用户发）。
 * 这里只放类型和不碰平台的小函数：跳过谁、拆组、估时间、填话术变量。
 */
import { renderTemplate } from './creatorHubContacts'
import type { EffectStage, FitLevel, GoodsKind } from './creatorFit'

/** groups = 对平台上已有邀约组的批量操作（清理 / 结束 / 改商品 / 续期），一个组一行 */
export type OutreachKind = 'invite' | 'message' | 'groups' | 'samples'
/** running = 在发；verify = 平台要拖滑块，这个店暂停了；paused = 用户点了暂停 */
export type OutreachTaskStatus = 'running' | 'paused' | 'verify' | 'done' | 'stopped'
export type OutreachItemStatus = 'queued' | 'running' | 'done' | 'skipped' | 'failed' | 'stopped'
/** accepted / sampled / talked：自动跟进时，达人已接受、申请了样品、或者邀约后已经私信过，不再跟进；groupFull：补满时组都满了；conflict：平台没把这位加进组（多半已在同商品的邀约里）；taskMax：一个任务最多 2000 人 */
export type OutreachSkip = 'invited90d' | 'collaborated' | 'blocked' | 'messaged' | 'messageLimit' | 'duplicate' | 'dailyLimit' | 'accepted' | 'sampled' | 'talked' | 'groupFull' | 'conflict' | 'taskMax' | 'posted' | 'refused'
export const OUTREACH_SKIPS: OutreachSkip[] = ['invited90d', 'collaborated', 'blocked', 'messaged', 'messageLimit', 'duplicate', 'dailyLimit', 'accepted', 'sampled', 'talked', 'groupFull', 'conflict', 'taskMax', 'posted', 'refused']

/** 一个定向邀约组最多放这么多达人（和 ScoreHub 的做法一致） */
export const INVITE_GROUP_MAX = 50
/** 一次邀约最多带这么多个商品 */
export const INVITE_PRODUCT_MAX = 50
export const INVITE_MESSAGE_MAX = 500
export const MESSAGE_MAX = 2000
/** 一个任务最多这么多达人：再多就分几次发 */
export const OUTREACH_TASK_MAX = 2000
/** 平台：达人回复前最多发 5 条；不回复的，最后一条之后 30 天才能再发 */
export const MESSAGE_LIMIT_BEFORE_REPLY = 5
export const MESSAGE_QUIET_DAYS = 30
export const INVITE_COOLDOWN_DAYS = 90
const DAY = 86_400_000

/** 邀约默认话术（越南语；同组的人看到同一段话，所以不放达人名） */
export const DEFAULT_INVITE_MESSAGE = 'Chào bạn! {shop} mời bạn hợp tác quảng bá sản phẩm với hoa hồng {commission}, shop gửi mẫu miễn phí. Bạn xem lời mời và đăng ký giúp shop nhé, cảm ơn bạn!'

/** 广告佣金没设过时用的数：达人视频被投广告后带来的单，付给达人几个点（百分比） */
export const DEFAULT_ADS_COMMISSION = 3

export type OutreachProduct = { productId: string; title: string; thumb?: string; price?: number; currency?: string; /** 百分比，15 = 15% */ commission: number; /** 广告佣金，百分比；旧任务里没有 */ adsCommission?: number }

export type OutreachSettings = {
  /** 邀约：每批几个达人（一批 = 一个请求），批间隔几秒，再加 0 到 jitter 秒随机 */
  inviteBatch: number
  inviteGapSeconds: number
  /** 私信：每条之间隔几秒（要一个个打开聊天发） */
  messageGapSeconds: number
  jitterSeconds: number
  /** 每个店每天最多 */
  dailyInvites: number
  dailyMessages: number
}
export const OUTREACH_DEFAULT_SETTINGS: OutreachSettings = { inviteBatch: 10, inviteGapSeconds: 30, messageGapSeconds: 20, jitterSeconds: 15, dailyInvites: 200, dailyMessages: 100 }
export const OUTREACH_SETTING_LIMITS: Record<keyof OutreachSettings, [number, number]> = {
  inviteBatch: [1, INVITE_GROUP_MAX],
  inviteGapSeconds: [5, 600],
  messageGapSeconds: [8, 600],
  jitterSeconds: [0, 120],
  dailyInvites: [1, 5000],
  dailyMessages: [1, 1000],
}
export function cleanOutreachSettings(input: Partial<OutreachSettings> | undefined, base: OutreachSettings = OUTREACH_DEFAULT_SETTINGS): OutreachSettings {
  const out = { ...base }
  for (const key of Object.keys(OUTREACH_SETTING_LIMITS) as Array<keyof OutreachSettings>) {
    const value = Math.round(Number(input?.[key]))
    if (!Number.isFinite(value)) continue
    const [min, max] = OUTREACH_SETTING_LIMITS[key]
    out[key] = Math.min(max, Math.max(min, value))
  }
  return out
}

export type OutreachCounts = Record<OutreachItemStatus, number>
export const emptyCounts = (): OutreachCounts => ({ queued: 0, running: 0, done: 0, skipped: 0, failed: 0, stopped: 0 })

export type OutreachGroup = { id: string; name: string; count: number }

export type OutreachTask = {
  id: string
  shopId: string
  kind: OutreachKind
  /** 邀约名称（只有自己看得到）；私信任务就是话术名 */
  name: string
  message: string
  /** 让 AI 改写的几种说法；有就轮流发 */
  variants?: string[]
  /** 私信：每位达人各发各的话（按达人编号），没写的用 message */
  texts?: Record<string, string>
  products?: OutreachProduct[]
  /** 邀约有效期到什么时候（毫秒） */
  endAt?: number
  freeSample?: boolean
  /** 免费样品：true = 平台自动通过达人的申请，false = 你在后台手动审核 */
  sampleAutoReview?: boolean
  status: OutreachTaskStatus
  /** 暂停的原因，给人看 */
  note?: string
  groups?: OutreachGroup[]
  /** 平台说已经邀约过 / 有冲突、没加进去的人数 */
  platformSkipped?: number
  /** 补满：只往 groups 里已有的组加人，不新建组 */
  fill?: boolean
  /** groups 任务：做什么 */
  op?: OutreachGroupOp
  opOptions?: OutreachGroupOpOptions
  /** 邀约：没接受的人自动私信跟进 */
  follow?: OutreachFollow
  /** 跟进关掉了（停了邀约、停了或删了跟进任务、或者自己关的）：不再建新的跟进 */
  followOff?: boolean
  /** 今天的量用完了，从这个时候接着发（店铺当地早上 9 点） */
  resumeAt?: number
  /** 平台额度满了 / 连不上网：到这个时候自动再试 */
  holdUntil?: number
  /** 邀约：每一轮跟进建的私信任务 */
  followTasks?: string[]
  /** 跟进私信任务：跟的是哪次邀约、第几次 */
  followOf?: { taskId: string; round: number }
  /** 只在每天这个时间段里发（店铺当地时间） */
  window?: OutreachWindow
  /** 先试发一小批，核对进组了才接着发 */
  trial?: OutreachTrial
  /** 给老达人发新品：合作过的也发；fallback = 平台不让再邀约时改发的私信；waitFor = 等那个任务试出结果 */
  repeat?: { fallback?: string; waitFor?: string; messageTask?: string }
  /** 软件按规则自动建的（自动审核、自动催视频） */
  auto?: 'review' | 'nudge'
  createdAt: number
  updatedAt: number
  finishedAt?: number
}

/** state：sending 在发这一小批；passed 核对过，接着发；failed 进组太少，停下等你看（点继续就照发） */
export type OutreachTrial = { size: number; pass: number; state: 'sending' | 'passed' | 'failed'; joined?: number; checkedAt?: number }
export const TRIAL_SIZE = 50
/** 试发的人里至少这么多进了组才算正常 */
export const TRIAL_PASS = 45

export type OutreachItem = {
  /** 发的时候判断的适合程度（效果页看选人准不准） */
  fit?: FitLevel
  id: string
  taskId: string
  shopId: string
  creatorId: string
  handle: string
  nickname: string
  avatar?: string
  status: OutreachItemStatus
  skip?: OutreachSkip
  error?: string
  /** 邀约：进了哪个组 */
  groupId?: string
  /** 发出去的那句（私信） */
  text?: string
  /** groups 任务：这个组做完的结果，给人看 */
  result?: OutreachGroupResult
  /** samples 任务：审哪个申请、通过还是拒绝 */
  applyId?: string
  sampleAction?: 'approve' | 'reject'
  rejectReason?: number
  productTitle?: string
  /** 催视频：这条私信催的是哪几份样品（申请编号）；真发出去才算催过 */
  nudgeFor?: string[]
  /** 平台说在排队审批（稍后生效） */
  sampleQueued?: boolean
  /** 提交到一半软件关了：接着办之前先看平台上还在不在待审；邀约先看平台上建没建好 */
  recheck?: boolean
  /** 邀约：这一批里有平台不收的人，拆小了重发，一次最多几个 */
  part?: number
  /** 邀约：上次要建的组叫什么（往已有的组里加人就没有） */
  inviteName?: string
  /** 续期：这个组要续到哪天。重跑按这个核对，不会再往后多续一次 */
  renewTo?: number
  at: number
}

/** 一个达人在一个店里，我们发过什么（达人池「合作情况」用） */
export type OutreachMark = { shopId: string; creatorId: string; invitedAt?: number; messagedAt?: number; messages: number }

export type OutreachTaskRow = OutreachTask & { shopName: string; counts: OutreachCounts; total: number; nextAt?: number }
export type OutreachTaskDetail = { task: OutreachTaskRow; items: OutreachItem[] }

export type OutreachCreator = { fit?: FitLevel; creatorId: string; handle: string; nickname: string; avatar?: string; invitedIn90d?: boolean; collaborated?: boolean; blocked?: boolean; /** 催视频：这条私信催的是哪几份样品 */ nudgeFor?: string[] }

export type OutreachPlanInput = {
  shopId: string; kind: OutreachKind; creators: OutreachCreator[]
  /** 超出今天上限的人排到后面几天接着发；不带就跳过 */
  spread?: boolean
  /** 给老达人发新品：合作过、90 天内邀约过的也发 */
  repeat?: boolean
}
export type OutreachPlan = {
  kind: OutreachKind
  shopId: string
  total: number
  ready: number
  skipped: Partial<Record<OutreachSkip, number>>
  /** 具体是谁被跳过（最多 200 位） */
  skippedWho?: Array<{ creatorId: string; skip: OutreachSkip }>
  /** 今天这个店还能发多少（已经算上排队里的） */
  leftToday: number
  /** 今天发几人；剩下的每天最多 perDay 人，还要 laterDays 天（0 = 今天就能发完） */
  today: number
  perDay: number
  laterDays: number
  groups: number
  seconds: number
  /** 列表里没带、发之前要看的：中位播放、履约率、最近的视频在卖哪类 */
  known?: Record<string, { medianViews?: number; rate?: number; goods?: GoodsKind }>
  /** 平台自己的额度（读不到就没有） */
  platform?: OutreachPlatformQuota
}

/**
 * 平台额度（卖家中心 quota/info，12-18 实录）：
 * 邀约按「近 24 小时建了几个邀约」限（LUMÉE 是 200 个，每个最多 50 人）；
 * 私信新达人按周限（豁免的店 is_unlimited），有的店还限「粉丝超过多少的新达人不能私信」。
 */
export type OutreachPlatformQuota = {
  at: number
  invite: { canInvite: boolean; groupsLeft: number; groupsLimit: number; groupsUsed: number }
  message: { unlimited: boolean; max: number; used: number; left: number; followerCap?: number }
}

export function parsePlatformQuota(json: any, now = Date.now()): OutreachPlatformQuota | null {
  if (Number(json?.code) !== 0 || !json?.data) return null
  const data = json.data
  const n = (value: unknown, fallback = 0) => {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : fallback
  }
  const rate = data.invitation_rate_limit_info || {}
  const groupsLimit = n(rate.group_cnt_limit_for24, -1)
  const groupsUsed = n(rate.current_group_cnt_for24)
  const quota = data.quota || {}
  const unlimited = Boolean(quota.is_unlimited || quota.is_quota_exempt) || n(quota.max_quota, -1) < 0
  const max = unlimited ? -1 : n(quota.max_quota)
  const used = n(quota.used_num)
  const followerCap = n(data.limit_rule?.reached_max_follower_cnt, -1)
  return {
    at: now,
    invite: { canInvite: rate.can_invite !== false, groupsLimit, groupsUsed, groupsLeft: groupsLimit < 0 ? -1 : Math.max(0, groupsLimit - groupsUsed) },
    message: { unlimited, max, used, left: unlimited ? -1 : Math.max(0, max - used), followerCap: followerCap > 0 ? followerCap : undefined },
  }
}

/** 平台额度换算成「这次最多能发几位」：邀约 = 剩几个邀约 × 每个邀约几人；私信 = 本周还能私信几位新达人；不限返回 Infinity */
export function platformCap(kind: OutreachKind, quota: OutreachPlatformQuota | null | undefined, perGroup: number) {
  if (!quota) return Infinity
  if (kind === 'invite') {
    if (!quota.invite.canInvite) return 0
    return quota.invite.groupsLeft < 0 ? Infinity : quota.invite.groupsLeft * Math.max(1, Math.min(INVITE_GROUP_MAX, perGroup))
  }
  return quota.message.unlimited ? Infinity : quota.message.left
}

export type OutreachStartInput = OutreachPlanInput & {
  name: string
  message: string
  variants?: string[]
  texts?: Record<string, string>
  products?: OutreachProduct[]
  endAt?: number
  freeSample?: boolean
  sampleAutoReview?: boolean
  follow?: OutreachFollow
  window?: OutreachWindow
  /** 先试发 50 人，正常再发剩下的 */
  trial?: boolean
}

/* ------------------------------------------------------------ 第二期：邀约组、跟进、定时 */

/**
 * 自动跟进：邀约发出 days[0] 天后还没接受，私信 messages[0]；再过 days[1] 天还没接受，私信 messages[1]。
 * 接受了、申请了样品、或者这期间私信过（手动或别的任务），就不再跟进。
 */
export type OutreachFollow = { days: number[]; messages: string[]; /** 每一轮 AI 改写的几种说法 */ variants?: string[][] }
export const FOLLOW_MAX_ROUNDS = 2
/** 内置跟进话术（越南语；私信里可以带达人名） */
export const DEFAULT_FOLLOW_MESSAGES = [
  'Chào {name}! Hôm trước {shop} đã gửi bạn lời mời hợp tác, hoa hồng {commission}, có mẫu miễn phí. Bạn xem lời mời giúp shop nhé, cần gì cứ nhắn shop ạ!',
  'Chào {name}, shop nhắn lần cuối về lời mời hợp tác {product} nè. Nếu bạn quan tâm thì đăng ký giúp shop nhé, cảm ơn bạn nhiều!',
]
export const DEFAULT_FOLLOW_DAYS = [3, 4]
export const FOLLOW_DAY_LIMITS: [number, number] = [1, 14]

/** 每天 from–to（"09:00"–"21:00"，店铺当地时间），weekdays = 只在周一到周五 */
export type OutreachWindow = { from: string; to: string; weekdays?: boolean }

export type OutreachGroupOp = 'clean' | 'end' | 'products' | 'renew'
/** clean：cleanEnd = 删没接受的人、删空的组结束；cleanKeep = 只删人；minDays = 组建了不到几天不动 */
export type OutreachGroupOpOptions = {
  strategy?: 'cleanEnd' | 'cleanKeep'
  minDays?: number
  addProducts?: OutreachProduct[]
  removeProductIds?: string[]
  /** 改佣金：商品号 → 百分比 */
  commissions?: Record<string, number>
  /** 续期：到期时间往后推几天 */
  days?: number
}
export type OutreachGroupResult = { removed?: number; kept?: number; ended?: boolean; products?: number; /** 改商品后平台上的商品和佣金（重读得到） */ productList?: Array<{ productId: string; commission?: number }>; /** 续期后的到期时间 */ endAt?: number; newGroupId?: string; invited?: number }

export type OutreachGroupStatus = 'ongoing' | 'ended'
/** 平台上的一个定向邀约组（同步到本地的样子） */
export type OutreachPlatformGroup = {
  id: string
  shopId: string
  name: string
  status: OutreachGroupStatus
  startAt: number
  endAt: number
  updatedAt: number
  creators: number
  /** 已接受（把商品加进了橱窗） */
  accepted: number
  posted: number
  sampleApply: number
  sampleWait: number
  freeSample: boolean
  products: Array<{ productId: string; commission?: number; adsCommission?: number }>
  /** 软件建的（任务里记着这个组号） */
  ours: boolean
  syncedAt: number
}
export type OutreachGroupTab = 'ongoing' | 'ending' | 'ended'
export type OutreachGroupQuery = { shopId: string; tab: OutreachGroupTab; source?: 'all' | 'ours' | 'backend'; acceptedOnly?: boolean; notFull?: boolean; q?: string; page?: number; pageSize?: number }
export type OutreachGroupPage = { rows: OutreachPlatformGroup[]; total: number; page: number; pageSize: number }
export type OutreachGroupSummary = {
  shopId: string
  syncedAt?: number
  counts: Record<OutreachGroupTab, number>
  /** 进行中、建了超过 14 天还没人接受的组 */
  stale: number
  notFull: number
  /** 平台进行中邀约组上限（读不到就是 1000） */
  ongoingLimit: number
  week: { invited: number; accepted: number }
  quota?: OutreachPlatformQuota | null
  syncing: boolean
  error?: string
}
export const GROUP_ONGOING_LIMIT = 1000
export const GROUP_STALE_DAYS = 14
export const GROUP_ENDING_DAYS = 7

/** 选组：要么给组号，要么给范围 */
export type OutreachGroupScope = { groupIds?: string[]; tab?: OutreachGroupTab; staleOnly?: boolean }
export type OutreachGroupOpInput = { shopId: string; op: OutreachGroupOp; scope: OutreachGroupScope; options?: OutreachGroupOpOptions }
/** 开始前的预览（按本地同步的数字估，真正删多少要读了每个组才知道） */
export type OutreachGroupPreview = { groups: number; creators: number; accepted: number; remove: number; endGroups: number; seconds: number }
export type OutreachFillInput = { shopId: string; groupIds: string[]; creators: OutreachCreator[] }
export type OutreachFillPlan = { groups: Array<{ id: string; name: string; room: number }>; room: number; ready: number; skipped: Partial<Record<OutreachSkip, number>> }

const DAY_MS = 86_400_000

/** 搜索接口（invitation_group/search）的一页 → 本地组 */
export function parseGroupList(json: any, shopId: string, ours: Set<string>, now: number): { rows: OutreachPlatformGroup[]; total: number } {
  const data = json?.data || {}
  const list: any[] = Array.isArray(data.invitation_list) ? data.invitation_list : []
  const num = (value: unknown) => {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  const rows = list.filter((item) => item?.id).map((item) => {
    const endAt = num(item.end_time)
    const id = String(item.id)
    return {
      id,
      shopId,
      name: String(item.name || ''),
      // group_status 1 = 进行中；到期了的平台也可能还标 1，按到期时间再判一次
      status: (Number(item.group_status) === 1 && (!endAt || endAt > now) ? 'ongoing' : 'ended') as OutreachGroupStatus,
      startAt: num(item.start_time),
      endAt,
      updatedAt: num(item.update_time),
      creators: num(item.creator_cnt),
      accepted: num(item.creator_added_cnt),
      posted: num(item.creator_posted_cnt),
      sampleApply: num(item.sample_detail?.apply_total),
      sampleWait: num(item.sample_detail?.wait_approve_cnt),
      freeSample: Boolean(item.free_sample_rule?.has_free_sample),
      products: (Array.isArray(item.product_list) ? item.product_list : []).filter((product: any) => product?.product_id).map((product: any) => ({ productId: String(product.product_id), commission: product.target_commission != null ? num(product.target_commission) / 100 : undefined, adsCommission: product.target_ads_commission != null ? num(product.target_ads_commission) / 100 : undefined })),
      ours: ours.has(id),
      syncedAt: now,
    }
  })
  return { rows, total: num(data.total) }
}

/** 组在哪个页签 */
export function groupTab(group: Pick<OutreachPlatformGroup, 'status' | 'endAt'>, now: number): OutreachGroupTab {
  if (group.status === 'ended') return 'ended'
  return group.endAt && group.endAt - now <= GROUP_ENDING_DAYS * DAY_MS ? 'ending' : 'ongoing'
}
export const isStaleGroup = (group: Pick<OutreachPlatformGroup, 'status' | 'startAt' | 'accepted'>, now: number) => group.status === 'ongoing' && group.accepted === 0 && group.startAt > 0 && now - group.startAt > GROUP_STALE_DAYS * DAY_MS

/** 组详情里的一个达人 */
export type OutreachGroupCreator = { creatorId: string; handle: string; nickname: string; accepted: boolean; raw: any }
export function groupCreators(invitation: any): OutreachGroupCreator[] {
  const list: any[] = Array.isArray(invitation?.creator_id_list) ? invitation.creator_id_list : []
  return list.map((entry) => {
    const base = entry?.base_info || {}
    return {
      creatorId: String(base.creator_oec_id || base.creator_id || ''),
      handle: String(base.user_name || ''),
      nickname: String(base.nick_name || ''),
      accepted: Number(entry?.product_add_cnt) > 0,
      raw: entry,
    }
  }).filter((item) => /^\d+$/.test(item.creatorId))
}

/**
 * 清理一个组：留下已接受的、有样品申请或发过视频的（protect），删掉其余；
 * 组建了不到 minDays 天不动（给达人留时间）。
 */
export function cleanPlan(invitation: any, input: { strategy: 'cleanEnd' | 'cleanKeep'; minDays: number; protect: Set<string>; now: number }) {
  const creators = groupCreators(invitation)
  const startAt = Number(invitation?.start_time) || 0
  if (startAt && input.now - startAt < input.minDays * DAY_MS) return { keep: creators, remove: [] as OutreachGroupCreator[], end: false, tooNew: true }
  const keep = creators.filter((item) => item.accepted || input.protect.has(item.creatorId))
  const remove = creators.filter((item) => !keep.includes(item))
  return { keep, remove, end: input.strategy === 'cleanEnd' && keep.length === 0 && creators.length > 0, tooNew: false }
}

/**
 * 整组保存（invitation_group/update）要发的内容：和后台「编辑邀约」一样，
 * 字段跟新建时相同，达人列表是改完之后的全部人。
 */
export function groupUpdateBody(invitation: any, change: { creators?: OutreachGroupCreator[]; products?: Array<{ productId: string; commission: number; adsCommission?: number }>; endAt?: number }) {
  const products = change.products
    ? change.products.map((item) => ({ product_id: item.productId, target_commission: Math.round(item.commission * 100), ...(item.adsCommission != null ? { target_ads_commission: Math.round(item.adsCommission * 100) } : {}) }))
    : (Array.isArray(invitation?.product_list) ? invitation.product_list : []).map((item: any) => ({ product_id: String(item.product_id), target_commission: Number(item.target_commission) || 0, ...(item.target_ads_commission != null ? { target_ads_commission: Number(item.target_ads_commission) } : {}) }))
  const creators = change.creators ?? groupCreators(invitation)
  const rule = invitation?.free_sample_rule || {}
  return {
    invitation: {
      id: String(invitation?.id || ''),
      name: String(invitation?.name || ''),
      message: String(invitation?.message || ''),
      contacts_info: (Array.isArray(invitation?.contacts_info) ? invitation.contacts_info : []).map((item: any) => ({ field: item.field, value: item.value, ...(item.country_code ? { country_code: item.country_code } : {}) })),
      group_type: Number(invitation?.group_type) || 1,
      free_sample_rule: { has_free_sample: Boolean(rule.has_free_sample), is_free_sample_auto_review: Boolean(rule.is_free_sample_auto_review), sample_setting_type: Number(rule.sample_setting_type) || 0 },
      end_time: change.endAt ? String(Math.round(change.endAt)) : String(invitation?.end_time || ''),
      product_list: products,
      creator_id_list: creators.map((item) => ({ base_info: { creator_id: '', nick_name: '', creator_oec_id: item.creatorId } })),
      delivery_requirements: invitation?.delivery_requirements || { content_option: 1 },
    },
  }
}

/** 组详情里的商品（改商品用） */
export function groupProducts(invitation: any): Array<{ productId: string; commission: number; adsCommission?: number }> {
  return (Array.isArray(invitation?.product_list) ? invitation.product_list : []).filter((item: any) => item?.product_id).map((item: any) => ({
    productId: String(item.product_id),
    commission: (Number(item.target_commission) || 0) / 100,
    adsCommission: item.target_ads_commission != null ? Number(item.target_ads_commission) / 100 : undefined,
  }))
}

/** 改商品：加、删、改佣金；删到一个都不剩返回 null（应该改成结束） */
export function applyProductChange(current: Array<{ productId: string; commission: number; adsCommission?: number }>, options: OutreachGroupOpOptions) {
  const remove = new Set(options.removeProductIds || [])
  const next = current.filter((item) => !remove.has(item.productId)).map((item) => {
    const commission = options.commissions?.[item.productId]
    return commission != null ? { ...item, commission } : item
  })
  for (const product of options.addProducts || []) if (!next.some((item) => item.productId === product.productId)) next.push({ productId: product.productId, commission: product.commission, adsCommission: product.adsCommission })
  if (!next.length) return null
  return next.slice(0, GROUP_PRODUCT_MAX)
}
export const GROUP_PRODUCT_MAX = 100

/* ---------- 定时段 ---------- */

/** 店铺所在地和 UTC 差几小时（东南亚为主；不知道的按越南） */
export const REGION_UTC_OFFSET: Record<string, number> = { VN: 7, TH: 7, ID: 7, MY: 8, SG: 8, PH: 8, CN: 8, JP: 9, KR: 9, GB: 0, UK: 0, US: -5, MX: -6, BR: -3 }
export const regionOffset = (region?: string) => REGION_UTC_OFFSET[String(region || 'VN').toUpperCase()] ?? 7

const minutesOf = (text: string) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim())
  if (!match) return -1
  const value = Number(match[1]) * 60 + Number(match[2])
  return value >= 0 && value <= 24 * 60 ? value : -1
}
export function cleanWindow(input: Partial<OutreachWindow> | undefined | null): OutreachWindow | undefined {
  if (!input) return undefined
  const from = minutesOf(String(input.from || ''))
  const to = minutesOf(String(input.to || ''))
  if (from < 0 || to < 0 || from === to) return undefined
  return { from: String(input.from).trim().padStart(5, '0'), to: String(input.to).trim().padStart(5, '0'), weekdays: Boolean(input.weekdays) || undefined }
}

/** 现在在不在时间段里；不在就给下一次开始的时间（毫秒） */
export function windowState(window: OutreachWindow | undefined, now: number, offsetHours: number): { open: boolean; nextAt?: number } {
  if (!window) return { open: true }
  const from = minutesOf(window.from)
  const to = minutesOf(window.to)
  if (from < 0 || to < 0) return { open: true }
  const shift = offsetHours * 3_600_000
  const local = new Date(now + shift)
  const dayStartLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate())
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes()
  const workday = (day: number) => !window.weekdays || (day !== 0 && day !== 6)
  const inside = from < to ? minute >= from && minute < to : minute >= from || minute < to
  // 跨夜的时段，凌晨那一段算前一天的
  const sessionDay = from > to && minute < to ? new Date(dayStartLocal - DAY_MS).getUTCDay() : local.getUTCDay()
  if (inside && workday(sessionDay)) return { open: true }
  for (let add = 0; add <= 8; add += 1) {
    const day = dayStartLocal + add * DAY_MS
    const start = day + from * 60_000
    if (start <= now + shift) continue
    if (!workday(new Date(day).getUTCDay())) continue
    return { open: false, nextAt: start - shift }
  }
  return { open: false, nextAt: now + DAY_MS }
}

export function cleanFollow(input: Partial<OutreachFollow> | undefined | null): OutreachFollow | undefined {
  if (!input) return undefined
  const messages = (Array.isArray(input.messages) ? input.messages : []).map((item) => String(item || '').trim())
  const days = (Array.isArray(input.days) ? input.days : []).map((item) => Math.round(Number(item)))
  const rounds: Array<{ day: number; message: string }> = []
  for (let index = 0; index < FOLLOW_MAX_ROUNDS; index += 1) {
    const day = days[index]
    const message = messages[index]
    if (!message || !Number.isFinite(day)) break
    if (messageProblem(message, MESSAGE_MAX)) throw new Error(`OUTREACH_FOLLOW_${String(messageProblem(message, MESSAGE_MAX)).toUpperCase()}`)
    rounds.push({ day: Math.min(FOLLOW_DAY_LIMITS[1], Math.max(FOLLOW_DAY_LIMITS[0], day)), message })
  }
  if (!rounds.length) return undefined
  const variants = rounds.map((_, index) => (Array.isArray(input.variants?.[index]) ? input.variants![index] : []).map((item) => String(item || '').trim()).filter((item) => item && !messageProblem(item, MESSAGE_MAX)).slice(0, 5))
  return { days: rounds.map((item) => item.day), messages: rounds.map((item) => item.message), variants: variants.some((list) => list.length) ? variants : undefined }
}

/** 第 round 次跟进（0 开始）该什么时候发：邀约时间 + 前面各轮天数之和 */
export function followDueAt(invitedAt: number, follow: OutreachFollow, round: number) {
  let total = 0
  for (let index = 0; index <= round && index < follow.days.length; index += 1) total += follow.days[index]
  return invitedAt + total * DAY_MS
}

/**
 * 一个邀约过的达人这一轮要不要跟进：
 * 接受了 / 申请样品了 / 邀约之后私信过（不管是谁发的）就不跟。
 */
export function needsFollow(input: { invitedAt: number; accepted: boolean; sampled: boolean; messagedAt?: number; lastFollowAt?: number }) {
  if (input.accepted || input.sampled) return false
  const after = input.lastFollowAt || input.invitedAt
  if (input.messagedAt && input.messagedAt > input.invitedAt && input.messagedAt > after + 60_000) return false
  return true
}

export type OutreachFunnel = {
  invited: number
  creators: number
  sampled: number
  posted: number
  sold: number
  gmv: number
  currency?: string
  /** 接受了邀约、或者申请了样品的人 */
  responded: number
  /** 寄出了样品；拿样的人里发了视频的；发视频的人里出单的 */
  shipped: number
  shippedPosted: number
  postedSold: number
  /** 人掉在哪一步 */
  stage: EffectStage
  /** 选人准不准：发的时候判断过适合程度的人 */
  fit: Array<{ level: FitLevel; invited: number; responded: number }>
  /** 邀约组数据到什么时候（几家店取最早的） */
  groupsAt?: number
  batches: Array<OutreachBatchEffect>
  /** 第五期：话术 / 佣金 / 商品哪个更划算 */
  compare?: OutreachCompare
}

export type OutreachBatchEffect = {
  responded: number; shipped: number; shippedPosted: number; postedSold: number
  stage: EffectStage
  /** 「很适合」的占多少；没判断过就没有 */
  strongShare?: number
  taskId: string; name: string; shopId?: string; shopName: string; at: number; commission?: number; invited: number; sampled: number; posted: number; sold: number; gmv: number
  /** 话术开头（比较用） */
  message?: string
  products?: Array<{ productId: string; title: string; thumb?: string }>
  groups?: number
  /** 这批人在本店的一本账：样品成本、佣金、净赚（带来成交 − 商品成本 − 样品 − 佣金）、回本 */
  sampleCost?: number; commissionPaid?: number; net?: number; roi?: number
  /** 总投入（样品 + 佣金 + 广告） */
  spend?: number
  /** 有商品没填成本：净赚只是「最多赚这么多」，不给倍数 */
  costMissing?: boolean
}
export type OutreachCompare = {
  messages: Array<{ text: string; invited: number; responded: number; rate: number }>
  commissions: Array<{ commission: number; invited: number; sampled: number; rate: number; roi?: number }>
  products: Array<{ productId: string; title: string; shipped: number; sold: number; rate: number }>
}

export type OutreachChange = { taskIds: string[]; shopIds: string[] }

/** 「消息」页：和一个达人之间我们发过的东西 */
export type OutreachConversation = { shopId: string; shopName: string; creatorId: string; handle: string; nickname: string; avatar?: string; lastAt: number; invitedAt?: number; messages: Array<{ at: number; text: string; taskName: string }> }

export type OutreachProductOption = { productId: string; title: string; thumb?: string; price?: number; currency?: string; stock: number; sold: number | null }
export type OutreachProductList = { total: number; rows: OutreachProductOption[]; last: OutreachProduct[]; /** 店长「设置 → 达人」里预设的广告佣金 */ adsCommission?: number }

/* ------------------------------------------------------------ 小函数 */

/** 达人在这个店里能不能发；返回跳过原因 */
export function skipReason(kind: OutreachKind, creator: OutreachCreator, mark: OutreachMark | undefined, now: number, repeat = false): OutreachSkip | undefined {
  if (creator.blocked) return 'blocked'
  if (kind === 'invite') {
    if (repeat) return undefined
    if (creator.collaborated) return 'collaborated'
    if (creator.invitedIn90d || (mark?.invitedAt && now - mark.invitedAt < INVITE_COOLDOWN_DAYS * DAY)) return 'invited90d'
    return undefined
  }
  if (mark && mark.messages >= MESSAGE_LIMIT_BEFORE_REPLY) return 'messageLimit'
  // 一天内刚私信过的不再打扰
  if (mark?.messagedAt && now - mark.messagedAt < DAY) return 'messaged'
  return undefined
}

/** 选中的达人里哪些发、哪些跳过；spread = 超出今天上限的人也收下，后面几天发 */
export function planOutreach(input: { kind: OutreachKind; creators: OutreachCreator[]; marks: Map<string, OutreachMark>; busy: Set<string>; leftToday: number; spread?: boolean; repeat?: boolean; settings: OutreachSettings; now: number }) {
  const skipped: Partial<Record<OutreachSkip, number>> = {}
  const ready: OutreachCreator[] = []
  const seen = new Set<string>()
  /** 具体是谁被跳过 */
  const skippedWho: Array<{ creatorId: string; skip: OutreachSkip }> = []
  const skip = (reason: OutreachSkip, creatorId: string) => { skipped[reason] = (skipped[reason] || 0) + 1; skippedWho.push({ creatorId, skip: reason }) }
  for (const creator of input.creators) {
    const id = String(creator.creatorId || '').trim()
    if (!/^\d+$/.test(id)) continue
    if (seen.has(id) || input.busy.has(id)) { skip('duplicate', id); continue }
    seen.add(id)
    const reason = skipReason(input.kind, creator, input.marks.get(id), input.now, input.repeat)
    if (reason) skip(reason, id)
    else if (ready.length >= OUTREACH_TASK_MAX) skip('taskMax', id)
    else if (!input.spread && ready.length >= input.leftToday) skip('dailyLimit', id)
    else ready.push({ ...creator, creatorId: id })
  }
  return { ready, skipped, skippedWho }
}

export function estimateSeconds(kind: OutreachKind, count: number, settings: OutreachSettings) {
  if (count <= 0) return 0
  const jitter = settings.jitterSeconds / 2
  if (kind === 'message') return Math.round(count * (settings.messageGapSeconds + jitter + 8))
  const batches = Math.ceil(count / Math.max(1, settings.inviteBatch))
  return Math.round(batches * 6 + (batches - 1) * (settings.inviteGapSeconds + jitter))
}

/** 邀约要建几个组：每组最多 50 人 */
export const groupCount = (count: number) => Math.ceil(Math.max(0, count) / INVITE_GROUP_MAX)

/** 第几个组的名字：只有一个组就用原名，多个就加 ①②③… */
export function groupName(name: string, index: number, total: number) {
  const base = String(name || '').trim().slice(0, 40)
  if (total <= 1) return base
  const marks = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'
  return `${base} ${index < marks.length ? marks[index] : `(${index + 1})`}`
}

/** 话术变量：{name} 达人名、{handle}、{shop} 店铺名、{product} 第一个商品、{commission} 佣金 */
/** 私信里叫商品的短名：去掉开头货号，在第一个分隔符处截断，最长 50 字（不切断单词） */
export function shortProductName(title: string | undefined, max = 50) {
  let name = String(title || '').replace(/\s+/g, ' ').trim()
  name = name.replace(/^[$#№]\s*\d+[\s.:-]*/, '').trim()
  const cut = name.search(/\s[–—-]\s|[,;|(（，；【\[]/)
  if (cut > 0) name = name.slice(0, cut).trim()
  if (name.length > max) {
    const space = name.lastIndexOf(' ', max)
    name = name.slice(0, space > max / 2 ? space : max).trim()
  }
  return name || String(title || '').trim().slice(0, max)
}

export function fillMessage(body: string, vars: { name?: string; handle?: string; shop?: string; product?: string; commission?: number; followers?: number }) {
  const commission = vars.commission != null && Number.isFinite(vars.commission) ? `${vars.commission}%` : undefined
  const filled = renderTemplate(body, { name: vars.name || vars.handle, handle: vars.handle, shop: vars.shop, product: vars.product ? shortProductName(vars.product) : undefined, commission, followers: vars.followers })
  // 没值的变量别原样发出去
  return filled.replace(/\{(name|handle|shop|product|commission|followers|video)\}/g, '').replace(/[ \t]{2,}/g, ' ').trim()
}

/** 第几个达人用哪种说法 */
export const variantFor = (message: string, variants: string[] | undefined, index: number) => {
  const all = [message, ...(variants || [])].map((item) => String(item || '').trim()).filter(Boolean)
  return all[index % Math.max(1, all.length)] || message
}

/** 邀约文案里不能放联系方式和链接，平台会拒 */
export function messageProblem(text: string, max: number): string | undefined {
  const value = String(text || '').trim()
  if (!value) return 'empty'
  if (value.length > max) return 'tooLong'
  if (/https?:\/\/|www\.|zalo\.me|wa\.me|t\.me\//i.test(value)) return 'link'
  if (/(?<!\d)(\+?84|0)\d{9}(?!\d)|(?<!\d)\d{10,11}(?!\d)/.test(value.replace(/[\s.-]/g, ''))) return 'phone'
  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(value)) return 'email'
  return undefined
}

export function countItems(items: Array<Pick<OutreachItem, 'status'>>): OutreachCounts {
  const counts = emptyCounts()
  for (const item of items) counts[item.status] += 1
  return counts
}

/** 店铺当地那天的 0 点 */
export function shopDayStart(now: number, offsetHours: number) {
  const shift = offsetHours * 3_600_000
  return Math.floor((now + shift) / DAY_MS) * DAY_MS - shift
}

/** 今天发不完的，后面还要几天：前面还排着 ahead 人，这次 count 人 */
export function spreadDays(input: { count: number; ahead: number; left: number; perDay: number }) {
  const today = Math.min(input.count, Math.max(0, input.left - input.ahead))
  const rest = input.count - today
  return { today, laterDays: rest > 0 ? Math.ceil((Math.max(0, input.ahead - input.left) + rest) / Math.max(1, input.perDay)) : 0 }
}

/** 邀约到期日：分几天发的，后面建的组跟着往后推，每个组的有效天数一样 */
export function groupEndAt(task: Pick<OutreachTask, 'endAt' | 'createdAt'>, now: number, offsetHours: number) {
  const end = task.endAt || task.createdAt + 30 * DAY_MS
  return end + Math.max(0, shopDayStart(now, offsetHours) - shopDayStart(task.createdAt, offsetHours))
}

/** 当天（本地时间）0 点 */
export function dayStart(now: number) {
  const date = new Date(now)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}
