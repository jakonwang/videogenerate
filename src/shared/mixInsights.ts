/**
 * Mix performance loop: every rendered mix video is kept in a ledger, linked to its TikTok GMV Max
 * creative once published, and its results are rolled up into scores per formula / hook style / hook shot.
 */

export type CreativeGrade = 'S' | 'A' | 'B' | 'C'

export type MixLedgerPerformance = {
  grade: CreativeGrade
  spend?: number
  gmv?: number
  roi?: number
  orders?: number
  /** 0-1 */
  ctr?: number
  /** 0-1 */
  cvr?: number
  play2sRate?: number
  playDepth?: number
  freshness?: 'fresh' | 'stale' | 'missing'
  syncedAt: number
}

export type MixLedgerLink = {
  creativeId: string
  campaignId: string
  creativeName: string
  coverUrl?: string
  externalUrl?: string
  method: 'auto' | 'manual'
  /** 按 TikTok 视频编号对上的，不是猜的 */
  byId?: boolean
  /** 0-1 confidence of the auto match. */
  confidence?: number
  linkedAt: number
}

/** 怎么剪的：一镜到底 / 同一组镜头剪几下 / 不同场景拼在一起 */
export type MixCutKind = 'one_take' | 'same_scene' | 'multi_scene'
/** 画面里在动什么：只轻轻动一下 / 手碰首饰 / 手里拿着 / 换个角度 / 照着同款模板动 */
export type MixMoveKind = 'gentle' | 'touch' | 'held' | 'angle' | 'template'

/** 这条成片是怎么做出来的，出片时记下，之后和成绩一起比 */
export type MixLedgerMaking = {
  cut: MixCutKind
  /** 用到的组（同一个人同一个地方） */
  sceneGroups: string[]
  /** 图生视频用的模型（清单 id 或接口模型名） */
  videoModels: string[]
  moves: MixMoveKind[]
}

/** 这条成片在 TikTok 上的一次发布（同一条可以发到几个号） */
export type MixLedgerPost = {
  /** TikTok 视频编号，和 GMV MAX 的素材编号是同一个 */
  itemId: string
  handle?: string
  title?: string
  postedAt?: number
  /** record = 发布记录里有编号；cover = 画面和封面对上 */
  matchedBy: 'record' | 'cover'
  views?: number
  orders?: number
  gmv?: number
  syncedAt?: number
}

export type MixLedgerEntry = {
  /** Render task id. */
  id: string
  productId: string
  outPath: string
  renderedAt: number
  durationSec?: number
  mode: 'auto' | 'ai'
  formulaId: string
  formulaName: string
  hookClipId: string
  hookThumbnailPath?: string
  clipIds: string[]
  title: string
  voiceover: string
  hookStyle?: string
  language: string
  /** Set when the video was sent to the publish center. */
  publishTaskIds?: string[]
  /** User asked to never auto-link this video again. */
  linkLocked?: boolean
  /** 旧版模板混剪做的：只进成片库，不参与剪法打分 */
  legacy?: boolean
  /** 成片自己的封面 */
  posterPath?: string
  /** 从成片库移除：记录留着给效果复盘用 */
  hidden?: boolean
  making?: MixLedgerMaking
  posts?: MixLedgerPost[]
  link?: MixLedgerLink
  performance?: MixLedgerPerformance
}

/** 成片库里的一条 */
export type MixLibraryItem = MixLedgerEntry & {
  publishState: 'none' | 'sent' | 'published'
  shots: Array<{ thumbnailPath?: string; role?: string }>
}

export type MixScoreRow = {
  key: string
  label: string
  /** Videos rendered with it. */
  rendered: number
  /** Videos with performance data. */
  measured: number
  sCount: number
  aCount: number
  /** Smoothed 0-1 conversion score (prior-weighted). */
  score: number
  /** Multiplier applied when planning (≈0.5-1.6). */
  weight: number
  avgCtr?: number
  avgCvr?: number
  avgRoi?: number
  /** 已经在 TikTok 上找到的条数 */
  posted: number
  avgViews?: number
  orders: number
  thumbnailPath?: string
}

export type MixMakingDim = 'cut' | 'videoModel' | 'move'

export type MixInsights = {
  productId?: string
  totals: { rendered: number; published: number; linked: number; measured: number; winners: number }
  /** 哪种做法更好：剪法 / 模型 / 动作 */
  makings: Record<MixMakingDim, MixScoreRow[]>
  formulas: MixScoreRow[]
  hookStyles: MixScoreRow[]
  hookClips: MixScoreRow[]
  generatedAt: number
}

export type MixCreativeOption = {
  creativeId: string
  campaignId: string
  name: string
  grade: CreativeGrade
  coverUrl?: string
  externalUrl?: string
  durationSeconds?: number
  /** 发布时间（从视频编号算出来） */
  postedAt?: number
  /** 已经下载到本机的封面 */
  coverPath?: string
  linkedTo?: string
}

export type MixRefreshResult = {
  creatives: number
  newlyLinked: number
  updated: number
  /** 这次新认出来的 TikTok 视频条数 */
  postsFound: number
  /** 画面太像、分不清是哪条成片的 TikTok 视频条数 */
  ambiguous: number
  /** 发布记录里新补上的视频编号 */
  idsFilled: number
  /** 店铺视频列表里有没有数据 */
  shopVideos: number
  /** GMV Max not connected / no SOP instance yet. */
  gmvMaxAvailable: boolean
  message?: string
}

export const GRADE_SCORE: Record<CreativeGrade, number> = { S: 1, A: 0.75, B: 0.4, C: 0.12 }

/** Score prior and pseudo-count: a single result can only move a formula partway from neutral. */
export const SCORE_PRIOR = 0.4
export const SCORE_PRIOR_WEIGHT = 2

/** 一种做法至少有这么多条投放数据，才拿来和别的比 */
export const MAKING_MIN_MEASURED = 5
/** 转化分至少差这么多，才说哪个更好 */
export const MAKING_MIN_GAP = 0.08

/** 有两种以上做法数据够了、分数又拉得开，才给结论；否则返回 null */
export function makingVerdict(rows: MixScoreRow[]): { best: MixScoreRow; other: MixScoreRow } | null {
  const ready = rows.filter((r) => r.measured >= MAKING_MIN_MEASURED).sort((a, b) => b.score - a.score)
  if (ready.length < 2 || ready[0]!.score - ready[1]!.score < MAKING_MIN_GAP) return null
  return { best: ready[0]!, other: ready[1]! }
}
