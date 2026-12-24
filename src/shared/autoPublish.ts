/**
 * 店长自动发布：你在审核收件箱通过的成片（或检查全过的成片）自动排时间发出去。
 * 默认关；「检查全过的自动发」要最近看过的 20 条里至少 16 条通过才解锁，掉下来自动退回只发你通过的。
 * 合格率每个品类单独算：耳环攒够了，项链、手链还得自己攒。
 */
import type { PostStage } from './postStage'
import { PUBLISH_HOLDS, type PublishHold } from './publishGuard'
import type { ViralKind } from './viralKinds'

export type AutoPublishMode = 'off' | 'approved' | 'checked'
export type AutoPublishSettings = {
  mode: AutoPublishMode
  accounts: Array<{ uid: string; name: string }>
  /** 所有账号加起来一天最多几条 */
  perDay: number
  /** 从什么时候开始算：打开之前通过的老片子不发 */
  since: number
  /** 日常发（不挂车）：默认关；perDay 是每个号一天最多几条，不占上面的条数 */
  daily: { on: boolean; perDay: number }
  /** 商品 → 固定发哪个号；比发布历史优先 */
  homes: Record<string, { uid: string; title: string }>
}
export const DAILY_POST_MAX = 5
export const AUTO_PUBLISH_MAX = 200
export const AUTO_PUBLISH_DEFAULTS: AutoPublishSettings = { mode: 'off', accounts: [], perDay: 5, since: 0, daily: { on: false, perDay: 1 }, homes: {} }

export type AutoPublishPost = {
  ref: string
  title: string
  productId?: string
  /** blocked：缺东西发不了，补上后自动接着排；published：平台收下了，真发出去没有看 stage */
  status: 'blocked' | 'scheduled' | 'published' | 'failed' | 'skipped'
  reason?: string
  taskId?: string
  uid?: string
  accountName?: string
  scheduleAt?: string
  /** 没经过你看、检查全过自己通过的 */
  auto?: boolean
  /** 自动配的音乐 */
  music?: { title: string; author?: string }
  /** 从什么时候开始等热门音乐 */
  musicSince?: number
  /** Claude 觉得有问题先撤下来的：你再点通过就重新排 */
  recalled?: boolean
  /** 日常发：不挂车 */
  daily?: true
  /** 新规则下排的；没有这个又已经排好的，是定规则之前排的 */
  guarded?: true
  /** 定规则之前就排好的：时间和号都不动，不按新规则拦 */
  kept?: true
  /** 单独改过时间的：前面有空位也不挪 */
  pinned?: true
  /** 被哪几条拦下了，人可以点「照样发」 */
  holds?: PublishHold[]
  /** 人点过「照样发」的 */
  released?: PublishHold[]
  releasedAt?: number
  /** 放行了但要让你知道的，比如参考视频的来源没查到 */
  note?: string
  /** 只在给界面看时算：交出去以后到哪一步了 */
  stage?: PostStage
  /** 在 TikTok 上的视频编号 */
  videoId?: string
  /** 日常发的播放量 */
  views?: number
  at: number
}

export type AutoPublishRate = { reviewed: number; approved: number; unlocked: boolean }
/** other：认不出品类的，永远不自动通过 */
export type PublishKind = ViralKind | 'other'
export type AutoPublishView = { /** 耳环的 */ rate: AutoPublishRate; /** 其他看过片子的品类 */ kinds?: Array<AutoPublishRate & { kind: ViralKind }>; posts: AutoPublishPost[] }

export const RATE_WINDOW = 20
export const RATE_NEED = 16
/** 放开以后每几条留一条给你抽看 */
export const SPOT_CHECK_EVERY = 5

export function normalizeAutoPublish(input: any): AutoPublishSettings {
  const src = input && typeof input === 'object' ? input : {}
  const perDay = Math.round(Number(src.perDay))
  const each = Math.round(Number(src.daily?.perDay))
  const seen = new Set<string>()
  return {
    mode: src.mode === 'approved' || src.mode === 'checked' ? src.mode : 'off',
    accounts: (Array.isArray(src.accounts) ? src.accounts : [])
      .map((item: any) => ({ uid: String(item?.uid || '').trim(), name: String(item?.name || item?.uid || '').slice(0, 80) }))
      .filter((item: { uid: string }) => item.uid && !seen.has(item.uid) && seen.add(item.uid))
      .slice(0, 50),
    perDay: Number.isFinite(perDay) ? Math.min(AUTO_PUBLISH_MAX, Math.max(1, perDay)) : AUTO_PUBLISH_DEFAULTS.perDay,
    since: Math.max(0, Number(src.since) || 0),
    daily: { on: src.daily?.on === true, perDay: Number.isFinite(each) ? Math.min(DAILY_POST_MAX, Math.max(1, each)) : AUTO_PUBLISH_DEFAULTS.daily.perDay },
    homes: Object.fromEntries(Object.entries((src.homes && typeof src.homes === 'object' ? src.homes : {}) as Record<string, any>)
      .map(([id, item]) => [id, { uid: String(item?.uid || '').trim(), title: String(item?.title || '').slice(0, 80) }] as const)
      .filter(([id, item]) => id && item.uid)
      .slice(-500)),
  }
}

/** 手机、网页改自动发布：只收往紧里改的（退一档、去掉账号、少发几条）；没有可收的返回 undefined */
export function tightenAutoPublish(patch: Partial<AutoPublishSettings> | undefined, current: AutoPublishSettings): Partial<AutoPublishSettings> | undefined {
  const rank: AutoPublishMode[] = ['off', 'approved', 'checked']
  const out: Partial<AutoPublishSettings> = {}
  if (patch?.mode && rank.includes(patch.mode) && rank.indexOf(patch.mode) < rank.indexOf(current.mode)) out.mode = patch.mode
  if (Array.isArray(patch?.accounts)) {
    const accounts = current.accounts.filter((item) => patch!.accounts!.some((entry) => entry?.uid === item.uid))
    if (accounts.length < current.accounts.length) out.accounts = accounts
  }
  const perDay = Math.round(Number(patch?.perDay))
  if (perDay >= 1 && perDay < current.perDay) out.perDay = perDay
  const each = Math.round(Number(patch?.daily?.perDay))
  const daily = { on: current.daily.on && patch?.daily?.on !== false, perDay: each >= 1 && each < current.daily.perDay ? each : current.daily.perDay }
  if (daily.on !== current.daily.on || daily.perDay !== current.daily.perDay) out.daily = daily
  return Object.keys(out).length ? out : undefined
}

/** 能点「照样发」的：停着、而且只是被这几条规则拦下 */
export const canRelease = (post: AutoPublishPost) => post.status === 'blocked' && Boolean(post.holds?.some((code) => PUBLISH_HOLDS.includes(code)))
/** 要给这款选一个号的 */
export const needsHome = (post: AutoPublishPost) => post.status === 'blocked' && Boolean(post.productId) && Boolean(post.holds?.includes('pick'))

/** 合格率只算你亲自看过的新拍法成片 */
export function autoPublishRate(records: Array<{ ref: string; decision: string; decidedAt?: number; by?: string }>): AutoPublishRate {
  const recent = records
    .filter((item) => item.ref.startsWith('viral:') && item.decision !== 'pending' && item.decision !== 'daily' && item.by !== 'auto' && item.decidedAt)
    .sort((a, b) => b.decidedAt! - a.decidedAt!)
    .slice(0, RATE_WINDOW)
  const approved = recent.filter((item) => item.decision === 'approved').length
  return { reviewed: recent.length, approved, unlocked: recent.length >= RATE_WINDOW && approved >= RATE_NEED }
}
