/**
 * 批量改店铺商品：补资料、换图的操作记录和换图前后对比。
 * 这里放类型和纯函数，主进程、页面、测试共用。
 */
import { shiftDate } from './sellerInventory'
import type { ShopPlatformId } from './shopPlatform'

export const INFO_KEYS = ['origin', 'company', 'address'] as const
export type InfoKey = (typeof INFO_KEYS)[number]
export type InfoValues = Record<InfoKey, string>
export type InfoPartial = Partial<InfoValues>
/** 一次最多改这么多商品 */
export const EDIT_MAX = 500
export const INFO_MAX_LENGTH = 300

/**
 * queued 排队；running 正在改；review 已提交，等平台审核；done 店铺里已经是新的；
 * failed 没改成；stopped 停下来了，这个没动；restored 已提交换回原来的
 */
export type EditStatus = 'queued' | 'running' | 'review' | 'done' | 'failed' | 'stopped' | 'restored'
export const EDIT_STATUSES: EditStatus[] = ['queued', 'running', 'review', 'done', 'failed', 'stopped', 'restored']

/** 补资料的一个商品；存在本机数据库里 */
export type InfoEdit = {
  id: string
  batchId: string
  platform: ShopPlatformId
  shopKey: string
  productId: string
  title: string
  thumb: string
  status: EditStatus
  /** 已经有的也改成新填的 */
  overwrite: boolean
  values: InfoValues
  /** 改之前店里是什么；没有的就是没填 */
  before?: InfoPartial
  error?: string
  /** 这一批是把哪一批改回去 */
  restores?: string
  submittedAt?: number
  /** 提交前商品内容的指纹（不含这三项），审核通过后再比一次 */
  guard?: string
  createdAt: number
  updatedAt: number
}

export type InfoSkip = 'notLive' | 'review' | 'draft' | 'complete' | 'unknown' | 'platform' | 'busy' | 'tooMany'
export type InfoPlanRow = { id: string; title: string; thumb: string; shopKey: string; shopName: string; missing: InfoKey[] }
export type InfoPlan = { ready: InfoPlanRow[]; skipped: Partial<Record<InfoSkip, number>>; /** 以前补成功过：不用再建议先试 1 个 */ tried: boolean }
export type InfoOption = { name: string; label: string }
/** used：店里已经填过的整套资料，用得最多的在前面 */
export type InfoChoices = { origins: InfoOption[]; used: Array<{ values: InfoValues; count: number }> }

export type EffectTotals = { days: number; viewers: number; clickUsers: number; buyers: number; orders: number }
/**
 * waiting 还没满 14 天；low 看的人太少；nodata 换图前或后没有商品数据；ready 可以看结果。
 * verdict 只比点击率：换主图最直接影响的就是它
 */
export type ImageEffect = {
  state: 'waiting' | 'low' | 'nodata' | 'ready'
  day: number
  before: EffectTotals
  after: EffectTotals
  /** 同一时间店里其他商品的点击率：一起涨跌就不是换图的原因 */
  shopBefore?: number
  shopAfter?: number
  verdict?: 'up' | 'down' | 'same'
}

export type EditRecordRow = {
  id: string
  productId: string
  shopKey: string
  shopName: string
  title: string
  status: EditStatus
  at: number
  error?: string
  thumb: string
  /** 换图：换之前、之后的主图 */
  beforeImage?: string
  afterImage?: string
  before?: InfoPartial
  values?: InfoValues
  effect?: ImageEffect
}
export type EditBatch = {
  id: string
  kind: 'info' | 'images'
  at: number
  shopNames: string[]
  rows: EditRecordRow[]
  counts: Record<EditStatus, number>
  canRestore: boolean
  restores?: boolean
  effect?: ImageEffect
}

export const EFFECT_DAYS = 14
/** 换图前后各要有这么多人看过，点击率才有参考价值 */
export const EFFECT_MIN_VIEWERS = 300

const day = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

/** 换图当天两边都不算：那天新旧图都有人看 */
export function effectWindows(swapDate: string, today: string, endDate?: string) {
  const yesterday = shiftDate(today, -1)
  const last = [shiftDate(swapDate, EFFECT_DAYS), yesterday, ...(endDate ? [shiftDate(endDate, -1)] : [])].sort()[0]
  return {
    before: { from: shiftDate(swapDate, -EFFECT_DAYS), to: shiftDate(swapDate, -1) },
    after: { from: shiftDate(swapDate, 1), to: last },
    day: Math.max(0, Math.min(EFFECT_DAYS, day(swapDate, last))),
  }
}

export const emptyEffectTotals = (): EffectTotals => ({ days: 0, viewers: 0, clickUsers: 0, buyers: 0, orders: 0 })
const rate = (part: number, whole: number) => (whole > 0 ? part / whole : undefined)
export const ctrOf = (totals: EffectTotals) => rate(totals.clickUsers, totals.viewers)
export const payRateOf = (totals: EffectTotals) => rate(totals.buyers, totals.clickUsers)

export function judgeEffect(input: { day: number; before: EffectTotals; after: EffectTotals; shopBefore?: number; shopAfter?: number }): ImageEffect {
  const { before, after } = input
  if (input.day < EFFECT_DAYS) return { ...input, state: 'waiting' }
  // 有几天没读到数据，前后就没法公平地比
  if (before.days < EFFECT_DAYS / 2 || after.days < EFFECT_DAYS / 2) return { ...input, state: 'nodata' }
  if (before.viewers < EFFECT_MIN_VIEWERS || after.viewers < EFFECT_MIN_VIEWERS) return { ...input, state: 'low' }
  const a = ctrOf(before)!
  const b = ctrOf(after)!
  const pooled = (before.clickUsers + after.clickUsers) / (before.viewers + after.viewers)
  const error = Math.sqrt(pooled * (1 - pooled) * (1 / before.viewers + 1 / after.viewers))
  const z = error > 0 ? (b - a) / error : 0
  return { ...input, state: 'ready', verdict: z >= 1.96 ? 'up' : z <= -1.96 ? 'down' : 'same' }
}

/** 一批商品合在一起看：人数多，比单个商品更可靠。每个商品的进度一样才合 */
export function mergeEffects(effects: ImageEffect[]): ImageEffect | undefined {
  if (!effects.length) return undefined
  const sum = (key: 'before' | 'after') => effects.reduce<EffectTotals>((total, effect) => ({
    days: Math.max(total.days, effect[key].days),
    viewers: total.viewers + effect[key].viewers,
    clickUsers: total.clickUsers + effect[key].clickUsers,
    buyers: total.buyers + effect[key].buyers,
    orders: total.orders + effect[key].orders,
  }), emptyEffectTotals())
  return judgeEffect({ day: Math.min(...effects.map((effect) => effect.day)), before: sum('before'), after: sum('after'), shopBefore: effects[0].shopBefore, shopAfter: effects[0].shopAfter })
}

export const countStatuses = (rows: Array<{ status: EditStatus }>) => {
  const counts = Object.fromEntries(EDIT_STATUSES.map((status) => [status, 0])) as Record<EditStatus, number>
  for (const row of rows) counts[row.status] += 1
  return counts
}
export const missingInfo = (info: InfoPartial) => INFO_KEYS.filter((key) => !info[key])
export const sameInfo = (a: InfoPartial, b: InfoPartial) => INFO_KEYS.every((key) => (a[key] || '') === (b[key] || ''))
