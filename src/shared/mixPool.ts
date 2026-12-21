/**
 * Mix pool (混剪素材池): every usable shot for a product, split out of its source
 * videos and tagged by the role it can play in a conversion-oriented TikTok edit.
 * Shared by main (storage / analysis) and renderer (pool page).
 */

/** The job a shot can do inside a selling video. Order = typical story order. */
export const CLIP_ROLES = [
  'hook',
  'pain_point',
  'unboxing',
  'demo',
  'wear',
  'detail',
  'comparison',
  'proof',
  'cta',
  'broll',
] as const

export type ClipRole = (typeof CLIP_ROLES)[number]

/** Roles a complete conversion edit needs at least one shot for. */
export const CORE_CLIP_ROLES: ClipRole[] = ['hook', 'demo', 'detail', 'proof', 'cta']

/** real = shot by a camera; ai = model generated; unknown = not stated. */
export type ClipOrigin = 'real' | 'ai' | 'unknown'

export type PoolSourceKind = 'product_asset' | 'clone_output' | 'creative_studio' | 'muse_studio' | 'live_photo' | 'import'

export type PoolSourceStatus = 'pending' | 'splitting' | 'ready' | 'failed'

export type PoolSource = {
  id: string
  productId: string
  kind: PoolSourceKind
  filePath: string
  fileName: string
  origin: ClipOrigin
  /** Product segment key (hook/show/detail…) or clone project id the source came from. */
  ref?: string
  durationSec?: number
  width?: number
  height?: number
  status: PoolSourceStatus
  error?: string
  /**
   * live_photo only: the seller marked this video「不像原款」(the jewelry changed shape), so none of its shots
   * go into edits. Read from the Live Photo item on every overview, so both pages stay in step.
   */
  mismatch?: boolean
  /** live_photo only: the still the video was made from, shown next to the shots for comparison. */
  refImagePath?: string
  /** 软件和原图比对认为变了款时的原因（一句话） */
  mismatchReason?: string
  /** 后半段变了款：只能用到这一秒 */
  goodUntilSec?: number
  /** 软件拿整条视频和原图比对过，确认是同一款（没比过 = undefined） */
  matchVerified?: boolean
  /** 同一组 = 看起来是同一个人、同一个地方、一次拍的；没分过组就各算各的 */
  sceneGroup?: string
  clipCount: number
  createdAt: number
  updatedAt: number
}

export type ClipShotScale = 'close' | 'medium' | 'wide'
export type ClipMotion = 'static' | 'slow' | 'fast'

export type ClipTags = {
  role: ClipRole
  secondaryRoles: ClipRole[]
  /** One short sentence: what happens in the shot. */
  description: string
  hasProduct: boolean
  hasHand: boolean
  hasFace: boolean
  /** Burned-in text / captions / platform UI visible. */
  hasText: boolean
  /** Model judgement that the frames look AI generated. */
  looksAi: boolean
  /**
   * false = the item on screen is clearly a different product than this one (other design/colour/type).
   * Such shots never go into this product's edits unless a role is assigned by hand.
   */
  matchesProduct?: boolean
  shotScale: ClipShotScale
  motion: ClipMotion
  /** 0-100 visual quality (sharpness, lighting, framing). */
  quality: number
  /** 0-100 how well this works as the first 1-2 seconds. */
  hookScore: number
  issues: string[]
}

export type ClipTagStatus = 'untagged' | 'tagging' | 'tagged' | 'failed'

export type PoolClip = {
  id: string
  productId: string
  sourceId: string
  /** Source video; the clip is the [startSec, endSec) range inside it. */
  filePath: string
  startSec: number
  endSec: number
  durationSec: number
  origin: ClipOrigin
  /** Representative frames (start / mid / end), JPG. */
  framePaths: string[]
  thumbnailPath: string
  tagStatus: ClipTagStatus
  tags?: ClipTags
  /** "ai:<model>" or "heuristic". */
  tagProvider?: string
  tagError?: string
  /** Manual correction from the pool page; wins over tags.role. */
  roleOverride?: ClipRole
  disabled?: boolean
  createdAt: number
  updatedAt: number
}

export type MixPoolRoleStat = {
  role: ClipRole
  count: number
  realCount: number
  totalSec: number
}

export type MixPoolOverview = {
  /** '' = 全部商品 */
  productId: string
  /** 每个商品有几个可用镜头：选商品时显示，有镜头的排前面 */
  productClipCounts?: Record<string, number>
  sources: PoolSource[]
  clips: PoolClip[]
  stats: {
    sourceCount: number
    clipCount: number
    taggedCount: number
    realCount: number
    aiCount: number
    byRole: MixPoolRoleStat[]
    /** Core roles with no usable shot yet. */
    missingRoles: ClipRole[]
    /** Shots the AI judged to show a different product (excluded from edits). */
    mismatchCount: number
    /** Live Photo videos in the pool, and how many the seller marked「不像原款」. */
    livePhoto?: { sources: number; mismatched: number }
  }
}

export type MixPoolProgress = {
  productId: string
  phase: 'split' | 'tag' | 'done'
  done: number
  total: number
  message?: string
}

/** 图生视频多在后半段变款：剪进多镜头成片时只用前面这一段 */
const LIVE_HEAD_RATIO = 0.55
const LIVE_HEAD_MIN_SEC = 3.2
export function liveHeadSec(durationSec: number) {
  return Math.min(durationSec, Math.max(LIVE_HEAD_MIN_SEC, durationSec * LIVE_HEAD_RATIO))
}

const BAD_ISSUE = /出画|变形|畸变|扭曲|融化|重影|水印|非本商品|多余(的)?手指|手指(异常|变形)|其他(款式)?(的)?(耳|首|饰)/
const TAIL_ISSUE = /末帧|尾帧|结尾|最后/

/**
 * AI 镜头里一眼穿帮的问题（变形、重影、水印、耳朵上还有别的首饰）：返回那句问题，没有就是 null。
 * 只查 AI 镜头；手动指定过用途的镜头算用户看过，不拦。`headOnly`：只用前半段时，只出现在末尾的问题不算。
 */
export function blockingClipIssue(clip: Pick<PoolClip, 'origin' | 'tags' | 'roleOverride'>, headOnly = false): string | null {
  if (clip.origin !== 'ai' || clip.roleOverride) return null
  return (clip.tags?.issues ?? []).find((x) => BAD_ISSUE.test(x) && !(headOnly && TAIL_ISSUE.test(x))) ?? null
}

export function effectiveClipRole(clip: Pick<PoolClip, 'roleOverride' | 'tags'>): ClipRole | null {
  return clip.roleOverride ?? clip.tags?.role ?? null
}
