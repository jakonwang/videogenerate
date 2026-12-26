/**
 * 店长「每天出片」：你定一天总共做几条，平均分给各个款，全天慢慢做完。
 * 和「补素材」「复刻」共用同一个每天总数；做完照旧进审核收件箱，不会自己发出去。
 */
import { COLLECT_DEFAULTS, normalizeCollect, type CollectSettings } from './referenceCollect'
import { SHOOT_KINDS, VIRAL_KIND_RULES, type ViralKind } from './viralKinds'
export { kindOfTitle } from './viralKinds'

/** 每个品类要不要自己出片；perDay 是这个品类一天最多几条（耳环不另设，跟着总数走） */
export type ProductionKinds = Record<ViralKind, { enabled: boolean; perDay: number }>
export type DailyProductionSettings = {
  enabled: boolean
  /** 一天总共做几条 */
  perDay: number
  /** 每款一天最多几条。分几条按总数和图库里的图自动算，这里只封顶 */
  productMax: number
  /** 同时做几条：越多越快，平台也越容易排队 */
  parallel: number
  /** 空 = 全部能做的款；填了就只做这几款（商品库 id） */
  productIds: string[]
  kinds: ProductionKinds
  /** 一天出图和对话最多花多少平台积分，到了就不开新的；0 = 不限 */
  maxCredits: number
  /** 先挑图再拍：平时把图画好、挑好存着，出片只从图库取，没图就不拍 */
  pickFirst: boolean
  /** 参考不够时自己去搜同类热门视频；先挑图再拍打开时才跑 */
  collect: CollectSettings
}
export const DAILY_PRODUCTION_MAX = 200
/** 每款一天最多几条，你可以改；默认 5：同一款只发一个号，再多就像刷重复视频，参考也不够换 */
export const PRODUCT_PER_DAY = 5
export const PRODUCT_PER_DAY_MAX = 20
/** 总数平均下来每款几条。店长别处补素材、Claude 开拍时按这个数看这款满没满，款再多也留 2 条 */
export const productShare = ({ perDay, productMax }: Pick<DailyProductionSettings, 'perDay' | 'productMax'>, products: number) => Math.min(productMax, Math.max(2, Math.ceil(perDay / Math.max(1, products))))
export const PRODUCTION_CREDITS_MAX = 1_000_000_000
/** 新品类先少做几条试；默认几条在品类表里 */
export const PRODUCTION_KIND_MAX = 5
/** 主打品类（耳环）：不另设上限，跟着总数走 */
export const isMainKind = (kind: ViralKind) => Boolean(VIRAL_KIND_RULES[kind].daily.main)
const kindsFrom = (read: (kind: ViralKind) => { enabled: boolean; perDay: number }) => Object.fromEntries(SHOOT_KINDS.map((kind) => [kind, read(kind)])) as ProductionKinds
export const DAILY_PRODUCTION_DEFAULTS: DailyProductionSettings = {
  enabled: false, perDay: 50, productMax: PRODUCT_PER_DAY, parallel: 3, productIds: [], maxCredits: 0, pickFirst: false,
  kinds: kindsFrom((kind) => ({ enabled: VIRAL_KIND_RULES[kind].daily.enabled, perDay: VIRAL_KIND_RULES[kind].daily.perDay })),
  collect: COLLECT_DEFAULTS,
}
/** 失败的不占成片名额，但一天最多开工这么多条，免得一直失败一直花钱 */
export const productionStartLimit = (perDay: number) => Math.floor(perDay * 1.5)

/** 一分点数没花就停下的（平台没连上、参考一看就不合适）多给一天的量；再多就照样算开工，免得没完没了地试 */
export const productionTries = (works: Array<{ status: string; images: number; videos: number }>, perDay: number) => {
  const free = works.filter((work) => (work.status === 'failed' || work.status === 'removed') && !(work.images + work.videos)).length
  return works.length - Math.min(free, perDay)
}

/** 为什么这款今天不做 */
export type ProductionSkip = 'kind_off' | 'not_jewelry' | 'no_image' | 'no_stock' | 'losing' | 'no_reference' | 'failed_today' | ProductionWait
/** 要你先办一件事才会排：补真实尺寸、补清楚的图、通过一条样片。办好自动恢复 */
export type ProductionWait = 'need_size' | 'photo_small' | 'no_sample'

export type ProductionRow = {
  productId: string
  name: string
  imageUrl?: string
  kind?: ViralKind
  /** 今天分到几条 */
  target: number
  /** 开工几条（含没做成的） */
  started: number
  /** 占了名额的：在做的和做好的 */
  taken: number
  done: number
  failed: number
  skip?: ProductionSkip
  /** 商品图太小，款式容易看错：先做图清楚的款，它往后排 */
  photoSmall?: true
  /** 哪儿都没写真实大小，又因为画太大失败过：填上之前不再排 */
  needSize?: true
}

/** 今天先停下来的原因；自己会恢复的写 resumeAt */
export type ProductionHold = {
  kind: 'review_backlog' | 'publish_backlog' | 'attempts' | 'spend' | 'disk' | 'platform' | 'failures' | 'manager_off' | 'permission' | 'braked'
  reason: string
  resumeAt?: number
}

/** 自己发出去的片子按参考、拍法、音乐、账号汇总；花的钱不够就是 early，不下结论 */
export type ProductionResult = {
  dim: 'reference' | 'opening' | 'moves' | 'scene' | 'face' | 'length' | 'music' | 'account'
  /** 各品类分开算 */
  kind?: ViralKind
  key: string
  label: string
  posted: number
  spend: number
  revenue: number
  orders: number
  roi: number
  verdict: 'good' | 'bad' | 'early'
  /** 花过投放钱的有几条 */
  measured?: number
  /** 和自己同品类片子的平均比：1 = 一样；数少的往 1 靠 */
  score?: number
  /** 照这条参考拍的连着被打回：less 少用、stop 不用 */
  avoid?: 'less' | 'stop'
}

export type DailyProductionView = {
  day: string
  target: number
  /** 今天一共开工几条（含没做成的），到 startLimit 就停 */
  started: number
  startLimit: number
  running: number
  done: number
  failed: number
  /** 审核收件箱里还没看的 */
  toReview: number
  /** 待审到这个数就先不出新的 */
  reviewLimit: number
  hold?: ProductionHold
  rows: ProductionRow[]
  /** 一条片子平均用多少（最近做成的算出来；没有就用估计） */
  perClip: { images: number; videos: number; minutes: number; estimated: boolean }
  /** 按现在选的账号和发布间隔，一天最多能发几条；0 = 没开自动发布 */
  publishCapacity: number
  /** 先挑图再拍：图库里现在能用的图够出几条；没打开就没有 */
  stockReady?: number
  /** 已经看得出好坏的 */
  results: ProductionResult[]
}

const int = (value: unknown, fallback: number, min: number, max: number) => {
  if (value === undefined || value === null || value === '') return fallback
  const n = Math.round(Number(value))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

export function normalizeDailyProduction(input: any): DailyProductionSettings {
  const src = input && typeof input === 'object' ? input : {}
  const d = DAILY_PRODUCTION_DEFAULTS
  return {
    enabled: src.enabled === true,
    perDay: int(src.perDay, d.perDay, 1, DAILY_PRODUCTION_MAX),
    productMax: int(src.productMax, d.productMax, 1, PRODUCT_PER_DAY_MAX),
    parallel: int(src.parallel, d.parallel, 1, 6),
    maxCredits: int(src.maxCredits, d.maxCredits, 0, PRODUCTION_CREDITS_MAX),
    pickFirst: src.pickFirst === true,
    productIds: [...new Set((Array.isArray(src.productIds) ? src.productIds : []).map((id: unknown) => String(id || '').trim()).filter(Boolean))].slice(0, 500) as string[],
    kinds: kindsFrom((kind) => {
      const value = src.kinds?.[kind]
      const base = d.kinds[kind]
      if (isMainKind(kind)) return { ...base, enabled: value?.enabled !== false }
      return { enabled: value?.enabled === true, perDay: int(value?.perDay, base.perDay, 1, PRODUCTION_KIND_MAX) }
    }),
    collect: normalizeCollect(src.collect),
  }
}

/** 待审压到一天的量就先不出新的：做了没人看，点数就白花了 */
export const productionReviewLimit = (perDay: number) => Math.max(10, perDay)

/** 估计当天要拍的一条平均画几张（2026-12-26 实际：16 条画了 150 张，那时一组最多 2 个画面）。不含头一次备货 */
export const DRAWS_PER_CLIP = 10
/** 给图库补画，一天最多画几张：当天要拍的每条最多算这么多 */
export const DRAW_LIMIT_PER_CLIP = 16
/** 备用图还缺时，一天至少许画这么多：够 3 组耳环用到头（一组最多 22 张）。一天只出一两条的，头一天才备得起来 */
export const STOCK_DRAW_FLOOR = 66
/** spare：备用图现在还缺几条的。备齐了就是 0，不会天天放宽；最多和当天要拍的一样多，所以一天最多是「条数 × 32」（条数很少时 STOCK_DRAW_FLOOR） */
export function productionDrawLimit(perDay: number, perClip = DRAW_LIMIT_PER_CLIP, spare = 0) {
  const own = Math.max(1, perDay) * perClip
  return spare > 0 ? Math.max(STOCK_DRAW_FLOOR, own + Math.min(own, spare * perClip)) : own
}

/**
 * 平均分：每款先给一样多，除不尽的多出来几条按 order（近几天做得少的在前）往下给。
 * started 已经超过平均数的款不收回，差的从其他款里匀，总数不变。
 * 每款最多 most 条（算几天的量时按天数放大），都满了就剩着不分。
 * 款上的 most：这款最多几条（含 started），先挑图再拍时就是图库里的图够出几条；不够的名额让给图多的款。
 * limits：这个品类今天还能放几条（含 started）；满了就不再给这个品类的款。
 */
export function allocateProduction(perDay: number, products: Array<{ id: string; started: number; kind?: ViralKind | null; most?: number }>, limits: Partial<Record<ViralKind, number>> = {}, most = PRODUCT_PER_DAY): Map<string, number> {
  const out = new Map(products.map((item) => [item.id, item.started]))
  const used = new Map<ViralKind, number>()
  for (const item of products) if (item.kind) used.set(item.kind, (used.get(item.kind) || 0) + item.started)
  const open = (item: { id: string; kind?: ViralKind | null; most?: number }) => out.get(item.id)! < Math.min(most, item.most ?? Infinity) && (!item.kind || (used.get(item.kind) || 0) < (limits[item.kind] ?? Infinity))
  let left = perDay - products.reduce((sum, item) => sum + item.started, 0)
  while (left > 0) {
    const able = products.filter(open)
    if (!able.length) break
    const low = Math.min(...able.map((item) => out.get(item.id)!))
    for (const item of able) {
      if (left <= 0) break
      if (out.get(item.id) !== low || !open(item)) continue
      out.set(item.id, low + 1)
      if (item.kind) used.set(item.kind, (used.get(item.kind) || 0) + 1)
      left -= 1
    }
  }
  return out
}

/** 除了主打品类，每个品类一天最多几条 */
export const productionKindLimits = (kinds: ProductionKinds): Partial<Record<ViralKind, number>> =>
  Object.fromEntries(SHOOT_KINDS.filter((kind) => !isMainKind(kind)).map((kind) => [kind, kinds[kind].perDay]))

const TIKTOK_ID = /^\d{8,25}$/
/** 参考视频的统一编号：投放、达人、竞品雷达说的是同一条 TikTok 视频时，编号一样 */
export function referenceIdOf(sourceRef?: string): string | undefined {
  const ref = String(sourceRef || '').trim()
  if (!ref) return undefined
  const id = ref.replace(/^(creative-ad|radar):/, '')
  return TIKTOK_ID.test(id) ? id : ref
}
/** 是 TikTok 视频才有（能去看原片配的音乐） */
export const tiktokIdOf = (sourceRef?: string) => { const id = referenceIdOf(sourceRef); return id && TIKTOK_ID.test(id) ? id : undefined }
