/**
 * 店长「每天出片」：一天总共做几条由你定，平均分给各个款，全天慢慢做完。
 *
 * 今天做了几条，以「爆款拍法」的任务记录为准：店长自己做的、Claude 派的、你批准的都算，
 * 所以关软件再打开不会多做。这里另外存一份简短的账：任务删掉了也还记得做过、没开成的、下载不了的参考。
 * 做完照旧进审核收件箱，不会自己发出去。
 */
import { existsSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { aiManagerDayKey } from '../../../shared/aiManager'
import type { AutoPublishSettings } from '../../../shared/autoPublish'
import {
  DRAWS_PER_CLIP,
  productShare,
  allocateProduction,
  isMainKind,
  productionKindLimits,
  productionReviewLimit,
  productionStartLimit,
  productionTries,
  referenceIdOf,
  type DailyProductionSettings,
  type DailyProductionView,
  type ProductionHold,
  type ProductionResult,
  type ProductionRow,
  type ProductionSkip,
  type ProductionWait,
} from '../../../shared/dailyProduction'
import { vetBlocks, type ReferenceVet } from '../../../shared/referenceVet'
import { pickStock, type ViralStockImage } from '../../../shared/viralImageStock'
import { isFirstImageFailure } from '../../../shared/viralShoot'
import { SHOOT_KINDS, VIRAL_KIND_RULES, shootKindOf, type ViralKind } from '../../../shared/viralKinds'
import { getAppPaths } from '../../lib/paths'
import { createJsonStore } from '../content-hub/stores'
import { watched } from './stateVersion'
import { referenceSource } from './productionSources'
import { referenceVets } from './referenceVet'
import { creditsToday } from './spend'
import type { ReviewRecord } from '../content-hub/types'
import { VIRAL_REF, startStockWork, startViralWork, viralWorks } from './viralWork'
import { automationAllowed } from '../../lib/teamGate'

const MINUTE = 60_000
const DAY = 86_400_000
/** 同一款 + 同一条参考几天内不重复 */
export const NO_REPEAT_MS = 7 * DAY
const KEEP_WORKS_MS = 14 * DAY
const REFERENCE_TTL = 6 * 3_600_000
/** 一次最多换几条参考去下载；下不了的几天内不再试 */
const REFERENCE_TRIES = 3
const BAD_REFERENCE_MS = 3 * DAY
const UNSUITABLE = /^这条参考不合适/
const UNSUITABLE_MS = 180 * DAY
/** 同一款一天试到这么多条都说参考不合适：今天不再换参考接着烧 */
const UNSUITABLE_PER_DAY = 3
/** 同一条参考全店一天最多给几款用：两款照同一条，拍出来几乎一个样 */
export const REFERENCE_PRODUCTS_PER_DAY = 1
/** 「近期出过单」看多少天 */
const RECENT_DAYS = 30
/** 哪条参考什么时候用过，记这么久 */
const KEEP_USES_MS = 180 * DAY
/** 做好没发的够发几天就先不出新的 */
const STOCK_DAYS = 2
const PRODUCT_FAILS = 2
/** 第一张画面就画不合格，换条参考多半还是这样：一次就算到头，今天不再花这个钱。你手动点「再做一次」不受影响 */
const failWeight = (error?: string) => (isFirstImageFailure(error) ? PRODUCT_FAILS : 1)
const PLATFORM_FAILS = 3
const PLATFORM_WAIT = 30 * MINUTE
const RECENT_DONE = 6
const RECENT_FAILS = 5
const MIN_FREE_BYTES = 5 * 1024 ** 3
const PER_CLIP_SAMPLES = 20
const PER_CLIP_GUESS = { images: 14, videos: 7, minutes: 15 }
const STUCK_MS = 60 * MINUTE

/** 没连上、平台维护、排队太多：不是片子做得不好，等一等再试 */
const PLATFORM_DOWN = /维护|超时|没连上|无法连接|连接失败|稍后|繁忙|timeout|timed out|generate failed|HTTP (429|5\d\d)|fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|network|terminated/i

export type ProductionWork = {
  /** viral:任务编号 */
  ref: string
  productId: string
  creativeId?: string
  at: number
  /** removed：你停掉或删掉了 */
  status: 'running' | 'done' | 'failed' | 'removed'
  endedAt?: number
  error?: string
  images: number
  videos: number
  /** 每个镜头先拍 1 条的新做法；老任务一上来拍 2 条，算平均用量时不能混进来 */
  singleTake?: boolean
  /** 大小是估的，因为画太大没做成 */
  tooBig?: true
  /** 从图库取图拍的 */
  stock?: true
}
export type ProductionProduct = { id: string; name: string; /** 按哪个品类拍；null = 不能拍 */ kind: ViralKind | null; hasImage: boolean; /** 没有一张够清楚的图 */ photoSmall?: boolean; imageUrl?: string; tiktokIds: string[] }
export type ProductionReference = {
  /** 视频的统一编号：TikTok 的就是视频编号，哪个来源都一样 */
  creativeId: string
  /** 商品库里的哪款；不是自己的款为空 */
  productId: string
  kind: ViralKind
  source: 'ad' | 'creator' | 'radar'
  orders: number
  roi: number
  /** 这些单是近几天里出的；竞品的不知道 */
  days?: number
  /** 为什么选它，给人看的 */
  why: string
}
/** 做好没发的：还没审的、通过了没发的；stuck 是其中缺东西发不了的 */
export type ProductionStock = { pending: number; waiting: number; stuck: number }
type StartFailure = { productId: string; at: number; error: string; platform: boolean }

/** 店长那边已经算好的：设置、刹车、本月做了几个、近 7 天投放 */
export type ProductionContext = {
  now: number
  settings: DailyProductionSettings
  managerOn: boolean
  autoMode: boolean
  contentOn: boolean
  permitted: boolean
  brakeReason?: string
  monthTasks: number
  monthCap: number
  minOrders: number
  adRows: Array<{ productId: string; cost: number; revenue: number; orders: number }>
  margins: Map<string, { marginRate: number; estimateRate?: number }>
  publish: AutoPublishSettings | null
}
export type ProductionStarted = { ref: string; product: ProductionProduct; reference: ProductionReference; index: number }

type Db = {
  schemaVersion: 1
  works: ProductionWork[]
  startFailures: StartFailure[]
  /** 到什么时候为止不用：「款id:参考id」是这款说不合适，只写参考 id 的是下载不了 */
  badReferences: Record<string, number>
  references: ProductionReference[]
  referencesAt: number
  results: ProductionResult[]
  /** 见 usesOf() */
  uses: Record<string, number>
}
const store = watched(createJsonStore<Db>('ai-manager-production.json', () => ({ schemaVersion: 1, works: [], startFailures: [], badReferences: {}, references: [], referencesAt: 0, results: [], uses: {} }), (db) => ({
  schemaVersion: 1,
  works: Array.isArray(db?.works) ? db.works : [],
  startFailures: Array.isArray(db?.startFailures) ? db.startFailures : [],
  badReferences: db?.badReferences && typeof db.badReferences === 'object' ? db.badReferences : {},
  // 老版本存的都是耳环的投放视频，没写品类：先用着，马上重读
  references: (Array.isArray(db?.references) ? db.references : []).map((item) => (item.kind ? item : { ...item, kind: 'earring' as const, source: 'ad' as const, why: `近 30 天投放出了 ${item.orders} 单、ROI ${item.roi}` })),
  referencesAt: Array.isArray(db?.references) && db.references.some((item) => !item.kind) ? 0 : Number(db?.referencesAt) || 0,
  results: Array.isArray(db?.results) ? db.results : [],
  uses: db?.uses && typeof db.uses === 'object' ? db.uses : {},
})))

type Deps = {
  works: () => Promise<{ works: ProductionWork[]; inFlight: number }>
  products: () => Promise<ProductionProduct[]>
  /** TikTok 商品 id → 全部规格加起来的可卖库存；读不到的不在里面 */
  stock: () => Promise<Map<string, number>>
  references: (products: ProductionProduct[], now: number) => Promise<ProductionReference[]>
  results: (now: number) => Promise<ProductionResult[]>
  toReview: () => Promise<number>
  stockToPublish: (settings: AutoPublishSettings) => Promise<ProductionStock>
  freeBytes: () => Promise<number>
  /** 今天出图和对话花了多少积分 */
  spentToday: (now: number) => Promise<number>
  download: (creativeId: string, reference: ProductionReference) => Promise<string>
  start: (input: { productId: string; referencePath: string; sourceRef: string }) => Promise<{ projectId: string }>
  setParallel: (count: number) => Promise<unknown>
  publishCapacity: (settings: AutoPublishSettings) => Promise<number>
  /** 这几款里，商品库、店铺、备注都没写大小的 */
  unsized: (productIds: string[]) => Promise<string[]>
  /** 你看过、点了通过的样片都是哪些款的 */
  sampled: () => Promise<string[]>
  /** 参考体检的结果；读不出来就当都没体检过 */
  vets: () => Promise<Record<string, ReferenceVet>>
  /** 「先挑图再拍」：图库里的图；从图库取图开一条，没有能用的图返回原因 */
  images: () => Promise<ViralStockImage[]>
  /** 各款图库里现在有几条视频的量，和最近成片太像的不算 */
  stockHave: (items: Array<{ productId: string; avoidRefs: string[] }>, now: number) => Promise<Map<string, number>>
  startStock: (input: { productId: string; dailyCount: number; avoidRefs: string[] }) => Promise<{ projectId: string; sourceRef?: string } | { reason: string }>
}

const defaultDeps: Deps = {
  works: viralWorks,
  products: async () => {
    const { productCodesService } = await import('../product-codes/service')
    const { photosTooSmall } = await import('../products/photoQuality')
    return await Promise.all((await productCodesService.linkedProducts()).map(async (item) => ({
      id: item.id,
      name: item.name,
      kind: shootKindOf(item),
      hasImage: [item.coverImagePath, ...(item.images || []).map((image) => image.filePath)].some((path) => Boolean(path && existsSync(path))),
      photoSmall: await photosTooSmall(item),
      imageUrl: item.coverImagePath || undefined,
      tiktokIds: (item.tiktokProductIds || []).map(String),
    })))
  },
  stock: async () => {
    const { sellerInventoryRepo } = await import('../seller-inventory/repo')
    const out = new Map<string, number>()
    for (const sku of sellerInventoryRepo.listPlatformSkus()) out.set(String(sku.productId), (out.get(String(sku.productId)) || 0) + Math.max(0, Number(sku.stockAvailable) || 0))
    return out
  },
  references: async (products, now) => (await import('./productionSources')).loadReferences(products, now),
  results: async (now) => (await import('./productionSources')).loadResults(now),
  toReview: async () => (await (await import('../content-hub/reviewInbox')).reviewInbox.counts()).pending,
  freeBytes: async () => {
    const disk = await statfs(getAppPaths().dataDir)
    return disk.bavail * disk.bsize
  },
  spentToday: creditsToday,
  download: async (_id, reference) => (await import('./productionSources')).downloadProductionReference(reference),
  start: startViralWork,
  setParallel: async (count) => (await import('../viral-shoot/service')).viralShootService.setParallel(count),
  stockToPublish: async (settings) => (await import('./autoPublish')).autoPublish.stock(settings),
  publishCapacity: async (settings) => (await import('./autoPublish')).publishCapacity(settings),
  unsized: async (ids) => {
    const { productsRepo } = await import('../products/repo')
    const { statedSize } = await import('../products/statedSize')
    const products = (await productsRepo.list()).filter((item) => ids.includes(item.id))
    const known = await Promise.all(products.map(async (item) => Boolean((await statedSize(shootKindOf(item), item))?.mm)))
    return products.filter((_, index) => !known[index]).map((item) => item.id)
  },
  sampled: async () => (await (await import('../content-hub/reviewInbox')).reviewInbox.records()).filter(isApprovedSample).map((item) => item.productId!),
  vets: referenceVets,
  images: async () => (await import('../viral-shoot/imageStock')).imageStock.list(),
  stockHave: async (items, now) => new Map((await (await import('../viral-shoot/imageStock')).imageStock.plan(items.map((item) => ({ ...item, perDay: 0 })), { now })).map((item) => [item.productId, item.have])),
  startStock: async (input) => startStockWork(input).catch(async (error) => {
    if (error instanceof (await import('../viral-shoot/service')).NoStock) return { reason: message(error) }
    throw error
  }),
}
let deps = defaultDeps

/** 新拍法做的、你自己看过点了通过的才算样片；自动通过、没点开看就批量通过的不算 */
export const isApprovedSample = (item: ReviewRecord) => Boolean(item.productId && item.ref.startsWith(VIRAL_REF) && item.decision === 'approved' && item.by !== 'auto' && !item.unseen)

/** needSize：画太大失败过、还没填真实大小的款；sampled：通过了样片的款 */
type Ready = { needSize: Set<string>; sampled: Set<string> }
async function readReady(works: ProductionWork[], products: ProductionProduct[]): Promise<Ready> {
  const tooBig = [...new Set(works.filter((item) => item.tooBig).map((item) => item.productId))]
  const [needSize, sampled] = await Promise.all([
    // 读不出来就当还没填、还没通过：宁可少排，不白花钱
    tooBig.length ? deps.unsized(tooBig).catch(() => tooBig) : [],
    products.some((item) => item.kind && !isMainKind(item.kind)) ? deps.sampled().catch(() => []) : [],
  ])
  return { needSize: new Set(needSize), sampled: new Set(sampled) }
}
/** 要你先办一件事才排的；主打品类以外的要有清楚的图、通过一条样片 */
function waitOf(product: ProductionProduct, ready?: Ready): ProductionWait | undefined {
  if (ready?.needSize.has(product.id)) return 'need_size'
  if (!product.kind || isMainKind(product.kind)) return undefined
  if (product.photoSmall) return 'photo_small'
  return ready?.sampled.has(product.id) ? undefined : 'no_sample'
}

const message = (error: unknown) => String((error as Error)?.message || error || '出错了').slice(0, 200)
const today = (at: number, now: number) => aiManagerDayKey(at) === aiManagerDayKey(now)
const tomorrowOf = (now: number) => new Date(now).setHours(24, 0, 0, 0)
/** 占不占今天的成片名额：没做成的不占（另有开工总数管着）；你自己停掉的，花过点数就算 */
const counts = (work: ProductionWork) => work.status === 'running' || work.status === 'done' || (work.status === 'removed' && work.images + work.videos > 0)
const unsuitable = (work: ProductionWork) => work.status === 'failed' && UNSUITABLE.test(work.error || '')
const platformDown = (error?: string) => PLATFORM_DOWN.test(error || '')
export const isPlatformDown = platformDown
export const isUnsuitable = (error?: string) => UNSUITABLE.test(error || '')

/** 存着的账 + 现在的任务：以任务为准；任务被删了，账还在 */
export function mergeWorks(saved: ProductionWork[], live: ProductionWork[], now: number): ProductionWork[] {
  const out = new Map<string, ProductionWork>(saved.map((item) => [item.ref, item.status === 'running' ? { ...item, status: 'removed', endedAt: now } : item]))
  const before = new Map(saved.map((item) => [item.ref, item]))
  // 做完以后改字幕、重看也会动更新时间：第一次看到做完的时间才算
  for (const item of live) {
    const old = before.get(item.ref)
    out.set(item.ref, old?.status === item.status && item.status !== 'running' ? { ...item, endedAt: old.endedAt, singleTake: item.singleTake ?? old.singleTake, ...(item.tooBig || old.tooBig ? { tooBig: true as const } : {}) } : item)
  }
  // 画太大的一直记着：没填尺寸就不能因为过了两周又排上
  return [...out.values()].filter((item) => item.tooBig || item.at > now - KEEP_WORKS_MS).sort((a, b) => a.at - b.at)
}

/** 投放确认在亏：成本填全、近 7 天够单数、按保本线算是亏的。说不准的不算亏 */
export function isLosing(product: ProductionProduct, input: Pick<ProductionContext, 'adRows' | 'margins' | 'minOrders'>) {
  let cost = 0
  let gross = 0
  let orders = 0
  for (const row of input.adRows) {
    if (!product.tiktokIds.includes(row.productId) || (!row.cost && !row.revenue)) continue
    // 结算口径和填的成本两个数，拿低的把关：换了来源也不会多出片
    const rate = input.margins.get(row.productId)
    const margin = Math.min(rate?.marginRate || 0, rate?.estimateRate ?? 1)
    if (margin <= 0) return false
    cost += row.cost
    gross += row.revenue * margin
    orders += row.orders
  }
  return orders >= input.minOrders && gross < cost
}

/** 拍法分析说「这条参考不合适」的：记下来，这款以后都不再拿它花钱 */
export function unsuitableReferences(works: ProductionWork[]): Record<string, number> {
  return Object.fromEntries(works.filter((item) => item.creativeId && unsuitable(item)).map((item) => [`${item.productId}:${item.creativeId}`, (item.endedAt || item.at) + UNSUITABLE_MS]))
}
/** 以前「不合适」是全店一起禁的：只写了参考 id，到期却在 3 天以后。不再认，下次写回时清掉 */
const oldBan = (key: string, until: number, now: number) => !key.includes(':') && until > now + BAD_REFERENCE_MS
/** 这款不能用的参考：下载不了的、这款说过不合适的、有 2 款都说不合适的 */
export function badFor(bad: Record<string, number>, productId: string, now: number): Set<string> {
  const out = new Set<string>()
  const said = new Map<string, number>()
  for (const [key, until] of Object.entries(bad)) {
    if (until <= now || oldBan(key, until, now)) continue
    const cut = key.indexOf(':')
    const id = key.slice(cut + 1)
    said.set(id, (said.get(id) || 0) + (cut < 0 ? 0 : 1))
    if (cut < 0 || key.slice(0, cut) === productId || said.get(id)! >= 2) out.add(id)
  }
  return out
}
/** 平台没连上、一分没花的不算用过：维护一上午不能把能照的参考都耗光。从图库取图、没拍过视频就停下的，图退回去了，也不算 */
const isUse = (item: ProductionWork) => !(item.status === 'failed' && !(item.images + item.videos) && platformDown(item.error))
  && !(item.stock && !item.videos && (item.status === 'failed' || item.status === 'removed'))
/** 这款 7 天内照过的参考 */
export const usedReferences = (works: ProductionWork[], productId: string, now: number) =>
  new Set(works.filter((item) => isUse(item) && item.productId === productId && item.at > now - NO_REPEAT_MS).map((item) => item.creativeId))

const TIER = { ad: 1, creator: 2, radar: 3 }
/** 连着这么多条都照着已经证明能卖的拍，下一条就换没试过的 */
const TRY_NEW_EVERY = 3
/** 每条参考最近一次是什么时候照的：「款id:参考id」→ 时间。做过的任务两周就清，这份留久一点，才知道哪些真没用过 */
function usesOf(works: ProductionWork[], saved: Record<string, number> = {}): Record<string, number> {
  const out = { ...saved }
  for (const work of works) {
    if (!work.creativeId || !isUse(work)) continue
    const key = `${work.productId}:${work.creativeId}`
    out[key] = Math.max(out[key] || 0, work.at)
  }
  return out
}
/** 参考用过的情况：一次算好给所有款用。saved 是 usesOf() 存下来的，比 works 记得久 */
export type ReferenceHistory = { /** 「款id:参考id」→ 最近一次 */ uses: Record<string, number>; /** 参考 id → 全店最近一次 */ usedAt: Map<string, number>; /** 今天已经给满几款的：再给就是全店照着同一条拍 */ full: Set<string> }
export function referenceHistory(works: ProductionWork[], now: number, saved?: Record<string, number>): ReferenceHistory {
  const uses = usesOf(works, saved)
  const usedAt = new Map<string, number>()
  for (const [key, at] of Object.entries(uses)) { const id = key.slice(key.indexOf(':') + 1); usedAt.set(id, Math.max(usedAt.get(id) || 0, at)) }
  const users = new Map<string, Set<string>>()
  // 说这款照不了的，什么都没做出来，参考还能给别的款
  for (const work of works) if (work.creativeId && isUse(work) && today(work.at, now) && !isUnsuitable(work.error)) users.set(work.creativeId, (users.get(work.creativeId) || new Set()).add(work.productId))
  return { uses, usedAt, full: new Set([...users].filter(([, products]) => products.size >= REFERENCE_PRODUCTS_PER_DAY).map(([id]) => id)) }
}

/**
 * 只借同品类的（「其他商品」只照自己的），没有同品类的就是空，不拿别的品类凑。
 * 不给：这款 7 天内照过的、今天已经给满几款的、下不了或说过不合适的、打回太多次的、体检说不能照拍的。
 * 先后：已经证明卖得好的 → 和这款今天拍过的摆法不一样的 → 近 30 天出过单的 → 没用过的 → 自己投放、同品类投放、达人、竞品 → 很久没用的 → 出单多的。
 */
export function referencesFor(product: Pick<ProductionProduct, 'id' | 'kind'>, input: { references: ProductionReference[]; works: ProductionWork[]; bad: Record<string, number>; results?: ProductionResult[]; /** 不给就只按 works 算 */ history?: ReferenceHistory; /** 体检结果；没体检过的照旧能用 */ vets?: Record<string, ReferenceVet>; now: number }): ProductionReference[] {
  const used = usedReferences(input.works, product.id, input.now)
  const bad = badFor(input.bad, product.id, input.now)
  const { uses, usedAt, full } = input.history || referenceHistory(input.works, input.now)
  const vets = input.vets || {}
  const learned = new Map((input.results || []).filter((item) => item.dim === 'reference' && (!item.kind || item.kind === product.kind)).map((item) => [item.key, item]))
  const kin = new Set(input.references.filter((item) => item.kind === product.kind).map((item) => item.creativeId))
  const recent = input.works.filter((item) => item.creativeId && kin.has(item.creativeId) && item.status !== 'failed' && isUse(item)).sort((a, b) => b.at - a.at).slice(0, TRY_NEW_EVERY)
  const tryNew = recent.length === TRY_NEW_EVERY && recent.every((item) => learned.get(item.creativeId!)?.verdict === 'good')
  const own = (item: ProductionReference) => item.productId === product.id
  const ownOnly = Boolean(product.kind) && VIRAL_KIND_RULES[product.kind!].references === 'own'
  const rank = (item: ProductionReference) => {
    const { verdict, avoid } = learned.get(item.creativeId) || {}
    if (verdict === 'bad') return 9
    if (avoid) return 8
    if (verdict === 'good') return tryNew ? 7 : 0
    return 1
  }
  const poses = new Set(input.works.flatMap((item) => (item.creativeId && item.productId === product.id && today(item.at, input.now) && isUse(item) && vets[item.creativeId]?.pose) || []))
  const samePose = (item: ProductionReference) => { const pose = vets[item.creativeId]?.pose; return Boolean(pose && poses.has(pose)) }
  // 老版本存的没写是几天内的单，都当近 30 天的
  const sold = (item: ProductionReference) => item.orders > 0 && (item.days ?? RECENT_DAYS) <= RECENT_DAYS
  // 这款自己的视频，别的款借去用过不算它用过
  const last = (item: ProductionReference) => (own(item) ? uses[`${product.id}:${item.creativeId}`] : usedAt.get(item.creativeId)) || 0
  const tier = (item: ProductionReference) => (own(item) && item.source === 'ad' ? 0 : TIER[item.source])
  const seen = new Set<string>()
  return input.references
    .filter((item) => item.kind === product.kind && (!ownOnly || own(item)) && !used.has(item.creativeId) && !full.has(item.creativeId) && !bad.has(item.creativeId) && learned.get(item.creativeId)?.avoid !== 'stop' && !vetBlocks(vets[item.creativeId], product.kind))
    // 每条先算好先后再排：几百条参考、几十个款，边比边算会卡
    .map((item) => ({ item, order: [rank(item), Number(samePose(item)), Number(!sold(item)), Number(Boolean(last(item))), tier(item), Number(!own(item)), last(item), -item.orders, -item.roi] }))
    .sort((a, b) => { const at = a.order.findIndex((value, index) => value !== b.order[index]); return at < 0 ? 0 : a.order[at]! - b.order[at]! })
    .map(({ item }) => item)
    // 一条视频挂了几个款：只算一条
    .filter((item) => !seen.has(item.creativeId) && seen.add(item.creativeId))
}

export type PlanInput = {
  settings: DailyProductionSettings
  products: ProductionProduct[]
  stock: Map<string, number>
  works: ProductionWork[]
  startFailures: StartFailure[]
  /** null：还没读过参考视频，先不判断 */
  references: ProductionReference[] | null
  bad: Record<string, number>
  results?: ProductionResult[]
  history?: ReferenceHistory
  vets?: Record<string, ReferenceVet>
  ready?: Ready
  /** 从图库取图拍时：库里现在真有图能用的款。只给它们分名额；有图就能拍，不用再有参考 */
  stocked?: Map<string, number>
} & Pick<ProductionContext, 'now' | 'adRows' | 'margins' | 'minOrders'>

/** 今天以前连着这么多条都没做过图小的款，今天第一个就给它：一天只做一两条时也轮得到 */
const SMALL_PHOTO_EVERY = 4
function smallPhotoTurn(input: Pick<PlanInput, 'products' | 'works' | 'now'>) {
  const small = new Set(input.products.filter((item) => item.photoSmall).map((item) => item.id))
  const recent = input.works.filter((item) => !today(item.at, input.now) && counts(item)).sort((a, b) => b.at - a.at).slice(0, SMALL_PHOTO_EVERY)
  return recent.length === SMALL_PHOTO_EVERY && !recent.some((item) => small.has(item.productId))
}

/** 今天每款分几条、哪些款跳过；next 是接下来该给哪些款做（最急的在前） */
export function planProduction(input: PlanInput): { rows: ProductionRow[]; next: ProductionProduct[]; total: number; attempts: number; tries: number } {
  const { settings, now } = input
  const chosen = settings.productIds.length > 0
  const history = input.history || referenceHistory(input.works, now)
  const byId = new Map(input.products.map((item) => [item.id, item]))
  const list = chosen ? settings.productIds.flatMap((id) => byId.get(id) || []) : input.products.filter((item) => item.kind && settings.kinds[item.kind].enabled)
  const todayWorks = input.works.filter((item) => today(item.at, now))
  const startedOf = (id: string) => todayWorks.filter((item) => item.productId === id && counts(item)).length
  // 连着几次没做成；中间做成过就重新算。平台的问题、参考不合适（会换一条）不算这款的；画太大的由 need_size 管，填好尺寸就能接着排
  const failsOf = (id: string) => {
    const ends = [
      ...todayWorks.filter((item) => item.productId === id && (item.status === 'done' || (item.status === 'failed' && !item.tooBig && !platformDown(item.error) && !unsuitable(item)))).map((item) => ({ at: item.endedAt || item.at, failed: item.status === 'failed' ? failWeight(item.error) : 0 })),
      ...input.startFailures.filter((item) => item.productId === id && !item.platform && today(item.at, now)).map((item) => ({ at: item.at, failed: 1 })),
    ].sort((x, y) => y.at - x.at)
    const good = ends.findIndex((item) => !item.failed)
    return (good < 0 ? ends : ends.slice(0, good)).reduce((sum, item) => sum + item.failed, 0)
  }
  const skipOf = (product: ProductionProduct): ProductionSkip | undefined => {
    if (!product.kind) return 'not_jewelry'
    if (!settings.kinds[product.kind].enabled) return 'kind_off'
    if (!product.hasImage) return 'no_image'
    const known = product.tiktokIds.flatMap((id) => (input.stock.has(id) ? [input.stock.get(id)!] : []))
    if (known.length && known.every((count) => count <= 0)) return 'no_stock'
    // 你亲自勾的款，亏不亏你说了算
    if (!chosen && isLosing(product, input)) return 'losing'
    const wait = waitOf(product, input.ready)
    if (wait) return wait
    // 今天的做满了，没什么好说的
    if (startedOf(product.id) >= settings.productMax) return undefined
    if (failsOf(product.id) >= PRODUCT_FAILS || todayWorks.filter((item) => item.productId === product.id && unsuitable(item)).length >= UNSUITABLE_PER_DAY) return 'failed_today'
    if (input.references && !input.stocked?.has(product.id) && !referencesFor(product, { references: input.references, works: input.works, bad: input.bad, results: input.results, history, vets: input.vets, now }).length) return 'no_reference'
    return undefined
  }
  // 前 7 天做得少的在前；一样多就卖得好的在前。今天的不算进来，免得一天里顺序变来变去
  const made = (id: string) => input.works.filter((item) => item.productId === id && !today(item.at, now) && item.at > now - 8 * DAY && item.status !== 'failed' && item.status !== 'removed').length
  const sold = (product: ProductionProduct) => input.adRows.reduce((sum, row) => sum + (product.tiktokIds.includes(row.productId) ? row.orders : 0), 0)
  const smallFirst = smallPhotoTurn(input)
  // 图太小的款容易认错款式：当成多做过一条往后排；隔几条轮到它一次，不会永远排不上
  // 前几天老做不成的款也往后排：只数做成的，它永远是「做得最少」，天天排第一、天天白花钱
  const failedBefore = (id: string) => input.works.filter((item) => item.productId === id && !today(item.at, now) && item.at > now - 8 * DAY && item.status === 'failed' && !platformDown(item.error) && !unsuitable(item)).length
  const late = (item: { product: ProductionProduct; made: number }) => item.made + failedBefore(item.product.id) + (item.product.photoSmall ? 1 : 0)
  const ranked = list.map((product) => ({ product, skip: skipOf(product), started: startedOf(product.id), made: made(product.id), sold: sold(product) }))
    .sort((a, b) => Number(Boolean(a.skip)) - Number(Boolean(b.skip)) || late(a) - late(b) || Number(Boolean(a.product.photoSmall)) - Number(Boolean(b.product.photoSmall)) || b.sold - a.sold)
  const canFilm = (item: { product: ProductionProduct; skip?: ProductionSkip }) => !item.skip && (!input.stocked || input.stocked.has(item.product.id))
  if (smallFirst) {
    const turn = ranked.findIndex((item) => canFilm(item) && item.product.photoSmall)
    if (turn > 0) ranked.unshift(...ranked.splice(turn, 1))
  }
  const open = ranked.filter(canFilm)
  const total = todayWorks.filter(counts).length
  const elsewhere = total - open.reduce((sum, item) => sum + item.started, 0)
  // 品类上限也要扣掉今天不再做的那些款已经用掉的
  const limits = productionKindLimits(settings.kinds)
  // 没做成的不占成片名额，但每个品类自己也最多开工 1.5 倍：新品类老做不好，不能一直试、把耳环的点数花光
  for (const kind of SHOOT_KINDS) {
    if (limits[kind] === undefined) continue
    const mine = todayWorks.filter((work) => byId.get(work.productId)?.kind === kind)
    limits[kind] = Math.min(limits[kind]!, mine.filter(counts).length + kindRoom(settings.kinds[kind].perDay, mine))
  }
  const openIds = new Set(open.map((item) => item.product.id))
  for (const work of todayWorks) {
    const kind = byId.get(work.productId)?.kind
    if (kind && limits[kind] !== undefined && counts(work) && !openIds.has(work.productId)) limits[kind]! -= 1
  }
  const targets = allocateProduction(settings.perDay - elsewhere, open.map((item) => ({ id: item.product.id, started: item.started, kind: item.product.kind, ...(input.stocked ? { most: item.started + input.stocked.get(item.product.id)! } : {}) })), limits, settings.productMax)
  return {
    total,
    attempts: todayWorks.length,
    tries: productionTries(todayWorks, settings.perDay),
    rows: ranked.map(({ product, skip, started }) => {
      const own = todayWorks.filter((item) => item.productId === product.id)
      return {
        productId: product.id,
        name: product.name,
        imageUrl: product.imageUrl,
        kind: product.kind || undefined,
        target: targets.get(product.id) ?? started,
        started: own.length,
        taken: started,
        done: own.filter((item) => item.status === 'done').length,
        failed: own.filter((item) => item.status === 'failed').length,
        ...(skip ? { skip } : {}),
        ...(product.photoSmall ? { photoSmall: true as const } : {}),
        ...(skip === 'need_size' ? { needSize: true as const } : {}),
      }
    }),
    // 排序是稳定的：一样多时按上面的先后
    next: open.filter((item) => item.started < targets.get(item.product.id)!).sort((a, b) => a.started - b.started).map((item) => item.product),
  }
}

/** 这个品类今天还能再开工几条 */
const kindRoom = (perDay: number, works: ProductionWork[]) => Math.max(0, Math.ceil(perDay * 1.5) - productionTries(works, perDay))

/** 现在要不要先停下来。kinds：商品 → 品类，新品类连着做不好由它自己的开工上限管，不连累耳环 */
export function productionHold(input: { context: ProductionContext; works: ProductionWork[]; startFailures: StartFailure[]; toReview: number; freeBytes: number | null; /** null：账本读不出来 */ spent?: number | null; stock?: ProductionStock | null; capacity?: number; kinds?: Map<string, ViralKind | null> }): ProductionHold | undefined {
  const { context, works } = input
  const { now, settings } = context
  if (!context.managerOn) return { kind: 'manager_off', reason: 'AI 店长没打开，打开后才会自己出片' }
  if (!context.autoMode) return { kind: 'permission', reason: '店长现在是「只建议」，改成「自己做」后才会自己出片' }
  if (!context.contentOn) return { kind: 'permission', reason: '店长的「内容」没打开，打开后才会自己出片' }
  if (!context.permitted) return { kind: 'permission', reason: '「出素材变体」没设成自己做，改过来后才会自己出片' }
  if (context.brakeReason) return { kind: 'braked', reason: context.brakeReason }
  if (context.monthTasks >= context.monthCap) return { kind: 'braked', reason: `这个月已经做了 ${context.monthTasks} 条，到了每月上限 ${context.monthCap}，把上限调高就接着做` }
  if (input.freeBytes !== null && input.freeBytes < MIN_FREE_BYTES) return { kind: 'disk', reason: `存视频的磁盘只剩 ${(input.freeBytes / 1024 ** 3).toFixed(1)} GB，清出 5 GB 以上就接着做` }
  if (settings.maxCredits > 0) {
    const { spent = 0 } = input
    // 设了上限却数不清花了多少：先停，别超了还不知道
    if (spent === null) return { kind: 'spend', reason: '今天花了多少积分读不出来，设了花费上限就先不开新的，读到了自动接着做' }
    if (spent >= settings.maxCredits) return { kind: 'spend', reason: `到花费上限，明天接着做：今天出图和对话花了约 ${spent.toLocaleString('en-US')} 积分，你定的是一天 ${settings.maxCredits.toLocaleString('en-US')}。已经开工的会做完`, resumeAt: tomorrowOf(now) }
  }

  const ended = [
    ...works.filter((item) => item.status === 'done' || (item.status === 'failed' && !unsuitable(item))).map((item) => ({ productId: item.productId, at: item.endedAt || item.at, failed: item.status === 'failed', platform: item.status === 'failed' && platformDown(item.error), error: item.error })),
    ...input.startFailures.map((item) => ({ productId: item.productId, at: item.at, failed: true, platform: item.platform, error: item.error })),
  ].sort((a, b) => b.at - a.at)
  // 平台的问题不算片子没做好，不然维护一上午就停一整天
  const recent = ended.filter((item) => !item.platform && today(item.at, now) && isMainKind(input.kinds?.get(item.productId) ?? 'earring')).slice(0, RECENT_DONE)
  if (recent.length === RECENT_DONE && recent.filter((item) => item.failed).length >= RECENT_FAILS) {
    return { kind: 'failures', reason: `最近 ${RECENT_DONE} 条有 ${recent.filter((item) => item.failed).length} 条没做成，今天先不做了，明天再试。最近一次：${(recent.find((item) => item.failed)?.error || '原因不明').slice(0, 60)}`, resumeAt: tomorrowOf(now) }
  }
  const started = works.filter((item) => today(item.at, now))
  const most = productionStartLimit(settings.perDay)
  if (productionTries(started, settings.perDay) >= most && started.filter(counts).length < settings.perDay) {
    return { kind: 'attempts', reason: `今天开工 ${started.length} 条、做成 ${started.filter((item) => item.status === 'done').length} 条，开工数到上限了（最多是目标的 1.5 倍，免得一直失败一直花钱），明天接着做`, resumeAt: tomorrowOf(now) }
  }
  const last = ended.slice(0, PLATFORM_FAILS)
  if (last.length === PLATFORM_FAILS && last.every((item) => item.platform) && now < last[0]!.at + PLATFORM_WAIT) {
    return { kind: 'platform', reason: `连着 ${PLATFORM_FAILS} 次没连上，或平台在维护，先歇 30 分钟，到点自动再试`, resumeAt: last[0]!.at + PLATFORM_WAIT }
  }
  const limit = productionReviewLimit(settings.perDay)
  if (input.toReview >= limit) return { kind: 'review_backlog', reason: `审核收件箱里有 ${input.toReview} 条还没看，看到 ${limit} 条以下就接着做` }
  if (input.stock) {
    const { pending, waiting, stuck } = input.stock
    const capacity = input.capacity || 0
    // 发得少也让你定的一天量先做完；一条都发不了的直接停
    if (pending + waiting > (capacity ? Math.max(capacity * STOCK_DAYS, settings.perDay) : 0)) {
      return { kind: 'publish_backlog', reason: `做好没发的有 ${pending + waiting} 条（没审 ${pending} 条、等着发 ${waiting} 条${stuck ? `，其中 ${stuck} 条缺东西发不了` : ''}），${capacity ? `现在一天最多发 ${capacity} 条，够发 ${STOCK_DAYS} 天多了` : '现在选的号今天一条都发不了'}，先不出新的；发掉一些自动接着做` }
    }
  }
  return undefined
}

/** 从图库取图拍的，任务里记的画图是 0 张：不混进平均；打开了「先挑图再拍」就按实际平均画几张估，不含头一次备货 */
export function perClipOf(works: ProductionWork[], pickFirst = false): DailyProductionView['perClip'] {
  if (pickFirst) return { ...perClipOf(works), images: DRAWS_PER_CLIP, estimated: true }
  const done = works.filter((item) => item.status === 'done' && item.singleTake && item.videos > 0 && item.images > 0).sort((a, b) => (b.endedAt || b.at) - (a.endedAt || a.at)).slice(0, PER_CLIP_SAMPLES)
  if (done.length < 3) return { ...PER_CLIP_GUESS, estimated: true }
  const average = (values: number[]) => Math.max(1, Math.round(values.reduce((sum, value) => sum + value, 0) / values.length))
  // 中途关过软件的能拖好几个小时，不算进平均
  const minutes = done.map((item) => ((item.endedAt || item.at) - item.at) / MINUTE).filter((value) => value > 0 && value < 180)
  return { images: average(done.map((item) => item.images)), videos: average(done.map((item) => item.videos)), minutes: minutes.length ? average(minutes) : PER_CLIP_GUESS.minutes, estimated: false }
}

/** 界面每分钟都会来读：几样慢的缓存一会儿 */
const cache = new Map<string, { at: number; value: Promise<unknown> }>()
function cached<T>(key: string, ttl: number, read: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < ttl) return hit.value as Promise<T>
  const value = read()
  cache.set(key, { at: Date.now(), value })
  value.catch(() => { if (cache.get(key)?.value === value) cache.delete(key) })
  return value
}

/** 正在下载参考、还没建好任务的：店长补素材和这里同时开工时不会多做 */
let starting = 0
/** 其中知道是哪款的（现在只有每天出片自己开的） */
let startingIds: string[] = []
let ticking = 0

/** 取图被拦下的：款 id → 当时的说法和库里有哪些图。图变了、过了今天就不再提 */
const refusals = new Map<string, { at: number; reason: string; ready: string }>()
const readyIds = (images: ViralStockImage[], productId: string) => images.filter((image) => image.productId === productId && image.status === 'ready').map((image) => image.id).join()

/** 哪些款图库里现在真有图能用；有合格的图却用不了的，写明为什么。和真取图同一套规则 */
async function stockUse(images: ViralStockImage[], works: ProductionWork[], full: Set<string>, now: number, dailyCount: number) {
  const usable = new Set<string>()
  const blocked = new Map<string, string>()
  const ids = [...new Set(images.flatMap((image) => (image.status === 'ready' ? [image.productId] : [])))]
  const items = ids.map((productId) => {
    const used = usedReferences(works, productId, now)
    return { productId, own: stockRefsOf(images, productId, used), avoidRefs: stockRefsOf(images, productId, new Set([...used, ...full])) }
  })
  const have = ids.length ? await deps.stockHave(items.map(({ productId, avoidRefs }) => ({ productId, avoidRefs })), now) : new Map<string, number>()
  for (const { productId, own, avoidRefs } of items) {
    const pick = (refs: string[]) => pickStock(images, { productId, now, dailyCount, avoidRefs: refs })
    const picked = pick(avoidRefs)
    const refused = refusals.get(productId)
    if ('reason' in picked) blocked.set(productId, avoidRefs.length > own.length && !('reason' in pick(own)) ? `这款的图照的参考，今天已经给满 ${REFERENCE_PRODUCTS_PER_DAY} 款了，明天再拍` : picked.reason)
    else if (!have.get(productId)) blocked.set(productId, '这款合格的图和最近 14 天的成片太像，先不拍')
    else {
      usable.add(productId)
      if (refused && today(refused.at, now) && refused.ready === readyIds(images, productId)) blocked.set(productId, refused.reason)
    }
  }
  return { usable, blocked, have }
}

const readVets = () => deps.vets().catch((error) => { console.warn('[daily-production] 参考体检结果没读到', message(error)); return {} as Record<string, ReferenceVet> })

/** 现在的全部情况；stockDaily.ts 补图也用这一份 */
export async function productionSnapshot(context: ProductionContext, fresh: boolean) {
  const ttl = fresh ? 0 : 1 // 真要开工前，待审和磁盘看最新的
  const publish = context.publish
  const [db, live, products, stock, toReview, freeBytes, waiting, capacity, spent, vets, images] = await Promise.all([
    store.read(),
    deps.works(),
    cached('products', 5 * MINUTE, () => deps.products()),
    cached('stock', 5 * MINUTE, () => deps.stock().catch(() => new Map<string, number>())),
    cached('review', ttl * 30_000, () => deps.toReview().catch(() => 0)),
    cached('disk', ttl * MINUTE, () => deps.freeBytes().catch(() => null)),
    // 没开自动发布：你自己发，只看待审的
    publish ? cached(`waiting:${publish.since}`, ttl * 30_000, () => deps.stockToPublish(publish)).catch(() => null) : null,
    publish ? cached(`publish:${JSON.stringify(publish)}`, MINUTE, () => deps.publishCapacity(publish)).catch(() => 0) : 0,
    context.settings.maxCredits > 0 ? deps.spentToday(context.now).catch(() => null) : 0,
    // 体检只管「先挑图再拍」：关着时和以前一样选参考
    context.settings.pickFirst ? readVets() : ({} as Record<string, ReferenceVet>),
    context.settings.pickFirst ? deps.images() : null,
  ])
  const works = mergeWorks(db.works, live.works, context.now)
  const history = referenceHistory(works, context.now, db.uses)
  const bad = { ...db.badReferences, ...unsuitableReferences(works) }
  const ready = await readReady(works, products)
  const stocked = images ? await stockUse(images, works, history.full, context.now, context.settings.perDay) : undefined
  const planWith = (usable: Map<string, number> | undefined, references: ProductionReference[] | null, results = db.results) => planProduction({ ...context, products, stock, works, startFailures: db.startFailures, references, bad, results, history, vets, ready, stocked: usable })
  /** 今天拍哪些；先挑图再拍时每款最多拍图够的条数。without 是这一轮取图被拦下的款 */
  const plan = (references: ProductionReference[] | null, results = db.results, without = new Set<string>()) => planWith(stocked && new Map([...stocked.usable].filter((id) => !without.has(id)).map((id) => [id, stocked.have.get(id) || 0])), references, results)
  /** 不管图库里有没有图，按你定的条数该排哪些：补画和「今天要出几条」用 */
  const wish = (references: ProductionReference[] | null) => planWith(undefined, references)
  return { db, images, stocked, wish, works, history, vets, bad, inFlight: live.inFlight, products, toReview, capacity, plan, hold: productionHold({ context, works, startFailures: db.startFailures, toReview, freeBytes, spent, stock: waiting, capacity, kinds: new Map(products.map((item) => [item.id, item.kind])) }) }
}

type Snapshot = Awaited<ReturnType<typeof productionSnapshot>>
/** 参考和自己片子的成绩，放久了重读一遍 */
export async function freshReferences(state: Snapshot, now: number) {
  let { references, results } = state.db
  if (now - state.db.referencesAt > REFERENCE_TTL || now < state.db.referencesAt) {
    references = await deps.references(state.products, now)
    results = await deps.results(now).catch((error) => { console.warn('[daily-production] 自己片子的成绩没读到', message(error)); return results })
    await store.mutate((db) => { db.references = references; db.referencesAt = now; db.results = results })
  }
  return { references, results }
}

/** 采到新参考了：下次用的时候马上重读，不等过期 */
export const staleReferences = () => store.mutate((db) => { db.referencesAt = 0 })

/** 下载参考视频。视频本身没了的几天内不再试；网络问题过会儿还能下 */
export async function fetchReference(reference: ProductionReference, now: number): Promise<{ path: string } | { error: string }> {
  try {
    return { path: await deps.download(reference.creativeId, reference) }
  } catch (caught) {
    const error = message(caught)
    if (!platformDown(error)) await store.mutate((db) => { db.badReferences[reference.creativeId] = now + BAD_REFERENCE_MS })
    return { error }
  }
}

/** 图上记的参考写法（creative-ad:…、radar:…）里，编号在 ids 里的那些 */
export const stockRefsOf = (images: ViralStockImage[], productId: string, ids: Set<string | undefined>) =>
  [...new Set(images.flatMap((image) => (image.productId === productId && image.referenceId && ids.has(referenceIdOf(image.referenceId)) ? [image.referenceId] : [])))]

/** 「今天出片」里只列这几样，其他的在「我们发的视频卖得怎么样」里看 */
const RESULT_DIMS = new Set<ProductionResult['dim']>(['reference', 'music', 'account'])

export const dailyProduction = {
  /** 出单最多的带货视频（TikTok 视频编号），多的在前 */
  async bestSellers() {
    return [...new Set([...(await store.read()).references].filter((item) => item.orders > 0).sort((a, b) => b.orders - a.orders).map((item) => item.creativeId))]
  },

  /** 自己片子的成绩（上次算好的那份）：发布挑号、配乐排先后用 */
  async learned() {
    return (await store.read()).results
  },

  /** 这款还能照着拍的参考（上次读到的那份），合适的在前：原来那条下不下来时，换一条用 */
  async referencesOf(product: Pick<ProductionProduct, 'id' | 'kind'>, now: number) {
    // 只有关着「先挑图再拍」时店长才会自己换参考，所以不看体检
    const [db, live] = await Promise.all([store.read(), deps.works()])
    const works = mergeWorks(db.works, live.works, now)
    return referencesFor(product, { references: db.references, works, bad: { ...db.badReferences, ...unsuitableReferences(works) }, results: db.results, history: referenceHistory(works, now, db.uses), now })
  },

  /** 今天已经开了几条（含正在开的），run() 补素材前也看这个数 */
  async countToday(now: number) {
    const [db, live] = await Promise.all([store.read(), deps.works()])
    return mergeWorks(db.works, live.works, now).filter((item) => today(item.at, now) && counts(item)).length + starting
  },

  /** 今天开过的每一条；taken 是占名额的，starting 是正在开、还没建好的 */
  async usedToday(now: number) {
    const [db, live] = await Promise.all([store.read(), deps.works()])
    const works = mergeWorks(db.works, live.works, now).filter((item) => today(item.at, now))
    return { works, taken: works.filter(counts), starting }
  },

  /** 做好的每一条是什么时候做好的（近 14 天），算平均每条花多少用 */
  async doneTimes(now: number) {
    const [db, live] = await Promise.all([store.read(), deps.works()])
    return mergeWorks(db.works, live.works, now).filter((item) => item.status === 'done').map((item) => item.endedAt || item.at)
  },

  /** 试过、说不合适或下载不了的参考，按款问 */
  async badReferences(now: number): Promise<(productId: string) => Set<string>> {
    const [db, live] = await Promise.all([store.read(), deps.works()])
    const bad = { ...db.badReferences, ...unsuitableReferences(mergeWorks(db.works, live.works, now)) }
    return (productId) => badFor(bad, productId, now)
  },

  /** 哪些款要你先办一件事才排（补尺寸、补图、通过样片）；店长补素材、复刻和 Claude 派活也照这个 */
  async waiting(now: number): Promise<Map<string, ProductionWait>> {
    const [db, live, products] = await Promise.all([store.read(), deps.works(), cached('products', 5 * MINUTE, () => deps.products())])
    const ready = await readReady(mergeWorks(db.works, live.works, now), products)
    return new Map(products.flatMap((item) => { const wait = waitOf(item, ready); return wait ? [[item.id, wait] as const] : [] }))
  },

  /** 店长补素材、复刻也占这里的名额：这款今天是不是不能再开了（或者没勾这款、这条参考试过不合适、7 天内照过、今天给满了几款）。数不清就当满了 */
  async full(context: ProductionContext, productId: string, creativeId = ''): Promise<boolean> {
    const picked = context.settings.productIds
    if (picked.length && !picked.includes(productId)) return true
    // 只从图库取图拍：店长自己补素材、复刻要现画，不再自动开，留给你点
    if (context.settings.pickFirst) return true
    const state = await productionSnapshot(context, true)
    if (creativeId && (badFor(state.bad, productId, context.now).has(creativeId) || usedReferences(state.works, productId, context.now).has(creativeId) || state.history.full.has(creativeId))) return true
    if (state.works.some((item) => item.productId === productId && today(item.at, context.now) && item.status === 'failed' && !item.tooBig && isFirstImageFailure(item.error))) return true
    const plan = state.plan(null)
    const { settings, now } = context
    if (state.works.filter((item) => item.productId === productId && today(item.at, now) && counts(item)).length + startingIds.filter((id) => id === productId).length >= productShare(settings, plan.rows.filter((row) => !row.skip).length)) return true
    if (plan.total + starting >= settings.perDay || plan.tries + starting >= productionStartLimit(settings.perDay)) return true
    if (state.hold && ['review_backlog', 'publish_backlog', 'attempts', 'spend', 'disk'].includes(state.hold.kind)) return true
    const kind = state.products.find((item) => item.id === productId)?.kind
    const limit = kind ? productionKindLimits(settings.kinds)[kind] : undefined
    if (limit === undefined) return false
    const kinds = new Map(state.products.map((item) => [item.id, item.kind]))
    const mine = state.works.filter((item) => today(item.at, now) && kinds.get(item.productId) === kind)
    return mine.filter(counts).length >= limit || !kindRoom(settings.kinds[kind!].perDay, mine)
  },

  /** 店长别处开新拍法时套一层，占住名额 */
  async starting<T>(run: () => Promise<T>, productId = ''): Promise<T> {
    starting += 1
    startingIds.push(productId)
    try { return await run() } finally { starting -= 1; startingIds.splice(startingIds.indexOf(productId), 1) }
  },

  async setParallel(settings: DailyProductionSettings) {
    // 没打开时用软件原来的：同时做 2 条
    await deps.setParallel(settings.enabled ? settings.parallel : 2)
  },

  /**
   * 往前推一步：正在做的少于设定数就补上，多备 1 条排队，做完马上接着做。返回这次开了几条。
   * 每开一条前都重新看一遍设置和今天的数：中途关掉、改小，马上听你的。
   */
  async tick(readContext: () => Promise<ProductionContext>, onStarted: (started: ProductionStarted) => Promise<void>): Promise<number> {
    if (ticking && Date.now() - ticking < STUCK_MS) return 0
    const mine = ticking = Date.now()
    const tried = new Set<string>()
    const refused = new Set<string>()
    let opened = 0
    let room = 0
    try {
      for (;;) {
        const context = await readContext()
        if (!context.settings.enabled || ticking !== mine || !automationAllowed()) break
        const { now, settings } = context
        const state = await productionSnapshot(context, true)
        await store.mutate((db) => {
          db.works = mergeWorks(db.works, state.works, now)
          // 取了图还没拍视频的先不记：没拍成会退回
          db.uses = Object.fromEntries(Object.entries(usesOf(db.works.filter((item) => !(item.stock && item.status === 'running' && !item.videos)), db.uses)).filter(([, at]) => at > now - KEEP_USES_MS))
          db.startFailures = db.startFailures.filter((item) => item.at > now - 2 * DAY)
          db.badReferences = Object.fromEntries(Object.entries({ ...db.badReferences, ...state.bad }).filter(([key, until]) => until > now && !oldBan(key, until, now)))
        })
        // 少于设定数才补；一补就补到多备 1 条
        if (!opened && !tried.size) room = state.inFlight < settings.parallel ? settings.parallel + 1 : 0
        if (state.hold || state.inFlight + starting >= Math.min(room, settings.parallel + 1)) break
        const { references, results } = await freshReferences(state, now)
        const plan = state.plan(references, results, refused)
        if (plan.total + starting >= settings.perDay || plan.tries + starting >= productionStartLimit(settings.perDay)) break
        // 先挑图再拍：plan 只排图库里有图能用的款，没图就不拍
        const next = plan.next
        const product = next.find((item) => !tried.has(item.id))
        if (!product) break
        tried.add(product.id)
        const target = plan.rows.find((row) => row.productId === product.id)!.target
        const options = state.stocked ? [] : referencesFor(product, { references, works: state.works, bad: state.bad, results, history: state.history, vets: state.vets, now }).slice(0, REFERENCE_TRIES)
        const started = await this.starting(async () => {
          let error = ''
          /** 准备好了、马上要开：这期间关掉了、名额用完了就不开 */
          const mayStart = async () => {
            const latest = await readContext()
            if (!automationAllowed() || !latest.settings.enabled || !latest.managerOn || latest.settings.pickFirst !== settings.pickFirst || ticking !== mine) return false
            // 这期间别处（店长补素材、Claude 开拍）可能把名额用完了；正在开的里有自己这条
            const used = await this.usedToday(latest.now)
            return used.taken.length + used.starting <= latest.settings.perDay && used.taken.filter((item) => item.productId === product.id).length + startingIds.filter((id) => id === product.id).length <= Math.min(target, latest.settings.productMax)
          }
          if (state.stocked) {
            if (!await mayStart()) return null
            const avoid = new Set([...usedReferences(state.works, product.id, now), ...state.history.full])
            try {
              const made = await deps.startStock({ productId: product.id, dailyCount: settings.perDay, avoidRefs: stockRefsOf(state.images!, product.id, avoid) })
              if ('reason' in made) return made
              const creativeId = referenceIdOf(made.sourceRef) || ''
              return { ref: made.projectId, reference: references.find((item) => item.creativeId === creativeId) || { creativeId, productId: '', kind: product.kind!, source: 'ad' as const, orders: 0, roi: 0, why: '用图库里挑好的图' } }
            } catch (caught) {
              return { error: message(caught), platform: platformDown(message(caught)) }
            }
          }
          for (const reference of options) {
            const got = await fetchReference(reference, now)
            if ('error' in got) {
              error = got.error
              continue
            }
            // 下载要几分钟
            if (!await mayStart()) return null
            try {
              return { ref: (await deps.start({ productId: product.id, referencePath: got.path, sourceRef: referenceSource(reference) })).projectId, reference }
            } catch (caught) {
              return { error: message(caught), platform: platformDown(message(caught)) }
            }
          }
          return { error, platform: true }
        }, product.id)
        if (!started) break
        // 图都撞了最近拍过的：先不拍这款，不算没做成，名额让给别的款
        if ('reason' in started) {
          refused.add(product.id)
          refusals.set(product.id, { at: now, reason: started.reason!, ready: readyIds(state.images!, product.id) })
          continue
        }
        refusals.delete(product.id)
        if ('error' in started) {
          console.warn('[daily-production] 没开成', product.name, started.error)
          await store.mutate((db) => { db.startFailures.push({ productId: product.id, at: context.now, error: started.error!, platform: started.platform! }) })
          continue
        }
        opened += 1
        // 同一轮里别的款还没轮到就先给别的款；都轮过了再从头来
        if (next.every((item) => tried.has(item.id))) tried.clear()
        await onStarted({ ref: started.ref, product, reference: started.reference, index: plan.attempts + 1 })
      }
    } finally {
      if (ticking === mine) ticking = 0
    }
    return opened
  },

  async view(context: ProductionContext): Promise<DailyProductionView> {
    const { now, settings } = context
    const state = await productionSnapshot(context, false)
    const plan = state.plan(state.db.referencesAt ? state.db.references : null)
    const mine = state.works.filter((item) => today(item.at, now))
    // 能做的款都做满了，今天就到这儿；一款能做的都没有时照旧按你定的数显示
    // 先挑图再拍：今天要出几条照旧按能做的款算，没图的正在补
    const all = state.stocked ? state.wish(state.db.referencesAt ? state.db.references : null) : plan
    const open = all.rows.filter((row) => !row.skip)
    const most = plan.total + open.reduce((sum, row) => sum + Math.max(0, row.target - row.taken), 0)
    return {
      day: aiManagerDayKey(now),
      target: open.length ? Math.min(settings.perDay, most) : settings.perDay,
      started: plan.attempts,
      startLimit: productionStartLimit(settings.perDay),
      running: mine.filter((item) => item.status === 'running').length,
      done: mine.filter((item) => item.status === 'done').length,
      failed: mine.filter((item) => item.status === 'failed').length,
      toReview: state.toReview,
      reviewLimit: productionReviewLimit(settings.perDay),
      // 今天的已经开够了，就没什么好停的
      hold: settings.enabled && plan.total < settings.perDay && (all.next.length || !open.length) ? state.hold : undefined,
      rows: plan.rows,
      perClip: perClipOf(state.works, settings.pickFirst),
      publishCapacity: state.capacity,
      ...(state.stocked ? { stockReady: plan.rows.reduce((sum, row) => sum + (!row.skip && state.stocked!.usable.has(row.productId) ? state.stocked!.have.get(row.productId) || 0 : 0), 0) } : {}),
      results: state.db.results.filter((item) => item.verdict !== 'early' && RESULT_DIMS.has(item.dim)),
    }
  },
}

export function setDailyProductionTestDependencies(next: Partial<Deps> | null) {
  deps = next ? { ...defaultDeps, ...next } : defaultDeps
  resetState()
}
/** 测试用：模拟关掉软件再打开 */
export function resetDailyProductionForTest() { resetState() }
function resetState() {
  refusals.clear()
  cache.clear()
  store.resetCache()
  starting = 0
  startingIds = []
  ticking = 0
}
