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

/** info 补资料；title 改标题；detail 改详情文字；price 改价格；stock 改库存；shelf 上下架；copy 复制到别的店；remove 删除、恢复商品 */
export type EditKind = 'info' | 'title' | 'detail' | 'price' | 'stock' | 'shelf' | 'copy' | 'remove'
export const EDIT_KINDS: EditKind[] = ['info', 'title', 'detail', 'price', 'stock', 'shelf', 'copy', 'remove']

/** 每种修改都有的；一个商品一行，存在本机数据库里 */
type EditBase = {
  id: string
  batchId: string
  platform: ShopPlatformId
  shopKey: string
  productId: string
  title: string
  thumb: string
  status: EditStatus
  error?: string
  /** 这一批是把哪一批改回去 */
  restores?: string
  submittedAt?: number
  createdAt: number
  updatedAt: number
}
/** 以前存的补资料没有 kind */
export type InfoEdit = EditBase & {
  kind?: 'info'
  /** 已经有的也改成新填的 */
  overwrite: boolean
  values: InfoValues
  /** 改之前店里是什么；没有的就是没填 */
  before?: InfoPartial
  /** 提交前商品内容的指纹（不含这三项），审核通过后再比一次 */
  guard?: string
}
/** from 是预览时（库存是提交前最后一次读到）的数，to 是改成多少 */
export type SkuChange = { skuId: string; name: string; from: number; to: number; /** 库存加减：按店里当时的数加减，不管预览时是多少 */ by?: number }
export type SkuEdit = EditBase & { kind: 'price' | 'stock'; currency?: string; skus: SkuChange[] }
/** from 是预览时的标题：提交前店里的和它不一样就不改 */
export type TitleEdit = EditBase & { kind: 'title'; from: string; to: string }
/** from、to 是整段 HTML，图片都在里面 */
export type DetailEdit = EditBase & { kind: 'detail'; from: string; to: string }
export type ShelfEdit = EditBase & { kind: 'shelf'; to: 'live' | 'off' }
/** gone 删除；back 从「已删除」里恢复 */
export type RemoveEdit = EditBase & { kind: 'remove'; to: 'gone' | 'back' }
/** shopKey 是复制到哪个店，productId 是新建出来的商品（建好之前是空的） */
export type CopyEdit = EditBase & { kind: 'copy'; source: { shopKey: string; productId: string }; codes: string[]; mode: CopyMode; stock: number; rule?: PriceRule }
export type CopyMode = 'draft' | 'live'
export type StoreEdit = InfoEdit | TitleEdit | DetailEdit | SkuEdit | ShelfEdit | CopyEdit | RemoveEdit
export const editKindOf = (row: { kind?: EditKind }): EditKind => row.kind || 'info'
export const isInfoEdit = (row: StoreEdit): row is InfoEdit => editKindOf(row) === 'info'
export const isSkuEdit = (row: StoreEdit): row is SkuEdit => row.kind === 'price' || row.kind === 'stock'

/* ---- 改价格 ---- */

/** round：none 不取整；whole 取整（越南盾到千）；nine 尾数 9（越南盾 99.900 这种） */
export type PriceRound = 'none' | 'whole' | 'nine'
export type PriceRule = { mode: 'set' | 'percent' | 'amount'; value: number; round: PriceRound }
const ZERO_DECIMALS = new Set(['VND', 'IDR', 'JPY', 'KRW'])
/** 一次降这么多，多半是填错了，要单独提醒 */
export const BIG_DROP = 0.3

/** 按规则算新价格；算不出来（没价格、小于等于 0）返回 undefined */
export function applyPriceRule(price: number | undefined, rule: PriceRule, currency = 'VND'): number | undefined {
  if (!Number.isFinite(rule.value) || (rule.mode !== 'set' && !price)) return undefined
  const whole = ZERO_DECIMALS.has(currency)
  let value = rule.mode === 'set' ? rule.value : rule.mode === 'percent' ? price! * (1 + rule.value / 100) : price! + rule.value
  const unit = whole ? 1000 : 1
  // 直接填的价格照填的来，不再取整
  if (rule.mode !== 'set' && rule.round !== 'none') {
    const rounded = Math.round(value / unit) * unit
    value = rule.round === 'nine' ? rounded - unit / 10 : rounded
  }
  return cleanPrice(value, currency)
}
export function cleanPrice(value: number | undefined, currency = 'VND') {
  if (value === undefined || !Number.isFinite(value)) return undefined
  const clean = ZERO_DECIMALS.has(currency) ? Math.round(value) : Math.round(value * 100) / 100
  return clean > 0 ? clean : undefined
}

export const STOCK_LIMIT = 999_999
export type StockRule = { mode: 'set' | 'add'; value: number }
export const applyStockRule = (stock: number, rule: StockRule) => Math.min(STOCK_LIMIT, Math.max(0, Math.round(rule.mode === 'set' ? rule.value : stock + rule.value)))

export type ChangeKind = 'title' | 'detail' | 'price' | 'stock' | 'live' | 'off' | 'remove'
/** 删除不容易反悔，一次少删一些 */
export const REMOVE_MAX = 100
export type ChangeSkip = 'isDraft' | 'notLive' | 'notOff' | 'live' | 'review' | 'draft' | 'unknown' | 'platform' | 'busy' | 'noPrice' | 'info' | 'tooMany'
export type ChangeSku = { skuId: string; name: string; price?: number; stock: number; /** 正在做活动：买家现在付的价格 */ promo?: number }
export type ChangePlanRow = { id: string; title: string; code: string; thumb: string; shopKey: string; shopName: string; region?: string; currency: string; skus: ChangeSku[]; /** 近 28 天订单 */ sold?: number | null }
export type ChangePlan = { ready: ChangePlanRow[]; skipped: Partial<Record<ChangeSkip, number>>; tried: boolean }
export type SkuChangeInput = { kind: 'price' | 'stock'; items: Array<{ id: string; skus: Array<{ skuId: string; from: number; to: number; by?: number }> }> }

/** 店里已经删除的商品 */
export type RemovedRow = { productId: string; title: string; thumb: string; price?: number; currency?: string; /** 什么时候删的 */ at?: number; /** 正在恢复 */ busy?: boolean }

export type TitleChangeInput = { items: Array<{ id: string; from: string; to: string }> }
/** want：用户另外想要的，比如「突出送礼」 */
export type TitleRewriteInput = { ids: string[]; want?: string }
export type TitleIdea = { id: string; title: string; zh: string }

/** 店里现在的详情。html 为空串也算读到；error：没读到或软件改不了 */
export type DetailRow = { id: string; html: string; text: string; images: number; error?: string }
export type DetailChangeInput = { items: Array<{ id: string; from: string; text: string }> }
export type DetailIdea = { id: string; text: string; zh: string }

/* ---- 复制到别的店 ---- */

export type CopySkip = 'noShop' | 'draft' | 'info' | 'unknown' | 'busy' | 'copied' | 'tooMany'
export type CopyPlanRow = { id: string; title: string; code: string; thumb: string; shopKey: string; shopName: string; currency: string; skus: ChangeSku[]; /** 目标店里已经有的同款 */ existing: Array<{ id: string; title: string; thumb: string }> }
export type CopyPlan = { ready: CopyPlanRow[]; skipped: Partial<Record<CopySkip, number>>; tried: boolean }
export type CopyTarget = { shopKey: string; name: string; loggedIn: boolean }
export type CopyInput = { ids: string[]; shopKey: string; mode: CopyMode; stock: number; rule?: PriceRule }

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
  /** 改标题：改前改后 */
  titles?: { from: string; to: string }
  /** 改详情：改前改后的文字 */
  texts?: { from: string; to: string }
  /** 改价格、改库存：每个规格改前改后 */
  skus?: SkuChange[]
  currency?: string
  effect?: ImageEffect
}
export type EditBatch = {
  id: string
  kind: EditKind | 'images'
  /** 上下架：改成哪一种；复制：存草稿还是直接提交；原来的店 */
  shelf?: 'live' | 'off'
  mode?: CopyMode
  /** 删除还是恢复 */
  place?: 'gone' | 'back'
  fromShops?: string[]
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
