/**
 * 店长要读的几样大数据：在投放后台线程里跑（gmvMaxWorker 的 manager:xxx），不占主线程。
 * 这里不能引用 electron 或别的服务，只读库。
 */
import { aiManagerDayKey } from '../../../shared/aiManager'
import { kindOfTitle, referenceIdOf } from '../../../shared/dailyProduction'
import { growthKindOf, growthPatternsOf, type GrowthKind, type GrowthPattern } from '../../../shared/aiManagerGrowth'
import type { ViralKind } from '../../../shared/viralKinds'
import { creatorHubRepo } from '../tiktok-creator-hub/repo'
import { gmvMaxRepo } from '../tiktok-gmv-max/sqlite'
import { prepareAdMoney } from '../tiktok-gmv-max/adCurrency'
import { invalidateAdCoverage } from '../tiktok-gmv-max/coverage'
import { readAdSnapshot } from './adTotals'
import { ownHandlesOf } from './comeback'
import type { ProductionProduct, ProductionReference } from './dailyProduction'
import type { OwnCreative } from './ownVideos'

const DAY = 86_400_000
const MIN_ORDERS = 3
const MIN_ROI = 2
const DAYS = 30
/** 近 30 天不到这么多条的品类，再往前找 */
const FEW = 10
const FAR_DAYS = 180

type AdRow = { creativeId: string; productId: string; cost: number; grossRevenue: number; orders: number }
export type ReferenceInput = {
  products: ProductionProduct[]
  /** 不在商品库里的店铺商品：编号 → 名称 */
  titles: Map<string, string>
  ads: AdRow[]
  /** 往前多找的那几个品类 */
  farAds?: AdRow[]
  creators: Array<{ itemId: string; title: string; productIds: string[]; productTitles: string[]; orders: number }>
  radar: Array<{ id: string; desc: string; note?: string; multiple: number }>
}

const ownerMap = (products: ProductionProduct[]) => new Map(products.flatMap((item) => item.tiktokIds.map((id) => [id, item] as const)))

/** 几个来源合成一份：同一条视频只留最靠得住的来源；认不出品类的不要 */
export function buildReferences(input: ReferenceInput): ProductionReference[] {
  const owner = ownerMap(input.products)
  const kindOf = (tiktokId: string, title = '') => { const own = owner.get(tiktokId); return own ? own.kind : kindOfTitle(title || input.titles.get(tiktokId) || '') }
  const out: ProductionReference[] = []
  const seen = new Set<string>()
  const addAds = (rows: AdRow[], days: number) => {
    const sums = new Map<string, { creativeId: string; tiktokId: string; productId: string; cost: number; revenue: number; orders: number }>()
    for (const row of rows) {
      const creativeId = String(row.creativeId)
      const tiktokId = String(row.productId)
      if (!/^\d{8,25}$/.test(creativeId)) continue
      const productId = owner.get(tiktokId)?.id || ''
      const key = `${productId || tiktokId}|${creativeId}`
      const sum = sums.get(key) || { creativeId, tiktokId, productId, cost: 0, revenue: 0, orders: 0 }
      sum.cost += Number(row.cost) || 0
      sum.revenue += Number(row.grossRevenue) || 0
      sum.orders += Number(row.orders) || 0
      sums.set(key, sum)
    }
    const found: ProductionReference[] = []
    for (const sum of sums.values()) {
      if (sum.orders < MIN_ORDERS || sum.cost <= 0 || sum.revenue / sum.cost < MIN_ROI || seen.has(sum.creativeId)) continue
      const kind = kindOf(sum.tiktokId)
      const roi = Number((sum.revenue / sum.cost).toFixed(2))
      if (kind) found.push({ creativeId: sum.creativeId, productId: sum.productId, kind, source: 'ad', orders: sum.orders, roi, days, why: `近 ${days} 天投放出了 ${sum.orders} 单、ROI ${roi}` })
    }
    // 一条视频挂了几个款：每个款都留着，这样轮到哪个款都算「同款」
    for (const item of found) seen.add(item.creativeId)
    out.push(...found.sort((a, b) => b.orders - a.orders || b.roi - a.roi))
  }
  addAds(input.ads, DAYS)
  addAds(input.farAds || [], FAR_DAYS)
  for (const video of [...input.creators].sort((a, b) => b.orders - a.orders)) {
    const creativeId = String(video.itemId)
    if (video.orders < MIN_ORDERS || !/^\d{8,25}$/.test(creativeId) || seen.has(creativeId)) continue
    const kinds = new Set(video.productIds.map((id, index) => kindOf(String(id), video.productTitles[index])))
    // 一条视频挂了几种品类，说不清是照着哪种拍的
    const kind = kinds.size === 1 ? [...kinds][0] : null
    if (!kind) continue
    seen.add(creativeId)
    out.push({ creativeId, productId: video.productIds.map((id) => owner.get(String(id))?.id).find(Boolean) || '', kind, source: 'creator', orders: video.orders, roi: 0, days: 28, why: `达人带货近 28 天出了 ${video.orders} 单` })
  }
  for (const video of [...input.radar].sort((a, b) => b.multiple - a.multiple)) {
    const creativeId = referenceIdOf(`radar:${video.id}`)!
    const kind = kindOfTitle(video.desc) || kindOfTitle(video.note || '')
    if (!kind || seen.has(creativeId)) continue
    seen.add(creativeId)
    out.push({ creativeId, productId: '', kind, source: 'radar', orders: 0, roi: 0, why: `竞品爆款，是它平时的 ${Number(video.multiple.toFixed(1))} 倍` })
  }
  return out
}

/** 达人中心没同步过就当没有 */
function hubVideos() { try { return creatorHubRepo.listVideos() } catch { return [] } }

export function readReferences({ products, radar, now }: { products: ProductionProduct[]; radar: ReferenceInput['radar']; now: number }): ProductionReference[] {
  const owner = ownerMap(products)
  const day = (back: number) => aiManagerDayKey(now - back * DAY)
  const today = aiManagerDayKey(now)
  const titles = new Map<string, string>()
  const kindOf = (id: string) => (owner.has(id) ? owner.get(id)!.kind : kindOfTitle(titles.get(id) || ''))
  // 先看哪些商品出过单，再只读这些商品的素材
  const sellers = (days: number, kinds?: Set<ViralKind>) => {
    const ids = gmvMaxRepo.listProductAdTotals(day(days - 1), today, '').filter((row) => Number(row.orders) >= MIN_ORDERS).map((row) => String(row.productId))
    for (const row of gmvMaxRepo.productImagesByIds(ids.filter((id) => !owner.has(id) && !titles.has(id)))) titles.set(row.productId, row.productName)
    return ids.filter((id) => { const kind = kindOf(id); return kind && (!kinds || kinds.has(kind)) })
  }
  const input = { products, titles, ads: gmvMaxRepo.listCreativeDailyForProducts(sellers(DAYS), day(DAYS - 1), today), creators: hubVideos(), radar }
  const near = buildReferences(input)
  const wanted = new Set(products.flatMap((item) => (item.kind && near.filter((entry) => entry.kind === item.kind).length < FEW ? [item.kind] : [])))
  if (!wanted.size) return near
  const far = sellers(FAR_DAYS, wanted)
  return far.length ? buildReferences({ ...input, farAds: gmvMaxRepo.listCreativeDailyForProducts(far, day(FAR_DAYS - 1), today) }) : near
}

export type OwnNumbers = {
  creatives: OwnCreative[]
  hub: Array<{ itemId: string; productIds: string[]; views: number; orders: number }>
  /** 全店近 30 天，每个商品一行 */
  shop: Array<{ productId: string; title: string; cost: number; revenue: number; orders: number }>
}
/** 自己发的视频的投放成绩、播放，和全店近 30 天的平均 */
export function readOwnNumbers({ ids, now }: { ids: string[]; now: number }): OwnNumbers {
  if (!ids.length) return { creatives: [], hub: [], shop: [] }
  const mine = new Set(ids)
  const sums = new Map<string, OwnNumbers['shop'][number]>()
  for (const row of gmvMaxRepo.productDailyRange(aiManagerDayKey(now - 29 * DAY), aiManagerDayKey(now))) {
    const sum = sums.get(row.productId) || { productId: row.productId, title: '', cost: 0, revenue: 0, orders: 0 }
    sum.cost += row.cost
    sum.revenue += row.revenue
    sum.orders += row.orders
    sums.set(row.productId, sum)
  }
  for (const row of gmvMaxRepo.productImagesByIds([...sums.keys()])) sums.get(row.productId)!.title = row.productName
  return {
    creatives: gmvMaxRepo.creativeTotalsByIds(ids),
    hub: hubVideos().filter((item) => mine.has(String(item.itemId))).map((item) => ({ itemId: String(item.itemId), productIds: item.productIds.map(String), views: item.views, orders: item.orders })),
    shop: [...sums.values()],
  }
}

export type SupplyNumbers = { ads: Array<{ productId: string; spend: number }>; videos: Array<{ kind: GrowthKind; patterns: GrowthPattern[]; views: number; orders: number }> }
/** 补货、上新清单要的：每个商品近 30 天广告费；每个品类、图案播放最高的带货视频（不带达人是谁） */
export function readSupplyNumbers({ from, to }: { from: string; to: string }): SupplyNumbers {
  const best = new Map<string, SupplyNumbers['videos'][number]>()
  for (const video of hubVideos()) {
    const title = [...new Set(video.productTitles)].join(' ')
    const kinds = new Set(video.productTitles.map((item) => growthKindOf(item, true)))
    // 没出过单的不拿来当参考；挂了几种品类的说不清拍的是哪种
    if (kinds.size !== 1 || !(video.orders > 0) || !(video.views > 0)) continue
    const kind = [...kinds][0]!
    const patterns = growthPatternsOf(title)
    for (const key of [`${kind}`, ...patterns.map((pattern) => `${kind}:${pattern}`)]) if (video.views > (best.get(key)?.views || 0)) best.set(key, { kind, patterns, views: video.views, orders: video.orders })
  }
  return { ads: gmvMaxRepo.listProductAdTotals(from, to, '').map((row) => ({ productId: String(row.productId), spend: Number(row.spend) || 0 })), videos: [...new Set(best.values())] }
}

const textOf = (value: unknown) => String(value || '').trim()
/** 店铺自己绑的号、广告主名下授权的号算自家；AUTH_CODE 是达人给的授权，不算 */
const OWN_IDENTITY = new Set(['TTS_TT', 'BC_AUTH_TT'])
/** 参考视频是谁发的、哪些号是自家的：从投放素材和达人中心里认 */
export function readVideoAuthors({ ids, posted }: { ids: string[]; posted: string[] }) {
  const own = new Set<string>()
  const wanted = new Set(ids)
  const videos = new Map<string, { id: string; handle?: string; nickname?: string; own?: true }>()
  for (const asset of gmvMaxRepo.listCreativeAssets()) {
    const identity = (asset.raw as { identity_info?: Record<string, unknown> } | undefined)?.identity_info
    if (!identity) continue
    const mine = OWN_IDENTITY.has(textOf(identity.identity_type))
    const handle = textOf(identity.user_name)
    const nickname = textOf(identity.display_name)
    if (mine) for (const name of [handle, nickname]) if (name) own.add(name)
    if (!wanted.has(asset.creativeId) || (!mine && !handle && !nickname)) continue
    videos.set(asset.creativeId, { ...videos.get(asset.creativeId), id: asset.creativeId, ...(handle ? { handle: handle.toLowerCase() } : {}), ...(nickname ? { nickname } : {}), ...(mine ? { own: true as const } : {}) })
  }
  const hub = hubVideos()
  for (const handle of ownHandlesOf(hub.map((item) => ({ itemId: String(item.itemId), creatorHandle: item.creatorHandle || '' })), new Set(posted))) if (handle) own.add(handle)
  for (const video of hub) {
    const id = String(video.itemId)
    if (wanted.has(id) && video.creatorHandle) videos.set(id, { ...videos.get(id), id, handle: video.creatorHandle.replace(/^@/, '').toLowerCase() })
  }
  return { own: [...own], videos: [...videos.values()] }
}

export type AdSummaryInput = { kind: 'totals'; from: string; to: string; now: number } | { kind: 'profitRows' | 'productDaily' | 'creativeDaily'; from: string; to: string }
/** 店长状态、刹车要的投放汇总（谁来读、存多久见 adReads.ts） */
export function readAdSummary(input: AdSummaryInput) {
  if (input.kind === 'totals') return readAdSnapshot(input.from, input.to, input.now)
  if (input.kind === 'profitRows') return gmvMaxRepo.creativeTotalsByProduct(input.from, input.to)
  return input.kind === 'productDaily' ? gmvMaxRepo.productDailyRange(input.from, input.to) : gmvMaxRepo.creativeDailyRange(input.from, input.to)
}
/** 后台线程里：先备好汇率，店铺授权也重新看，和主线程算出来的一样 */
async function adSummaryInWorker(input: AdSummaryInput) {
  await prepareAdMoney().catch(() => undefined)
  if (input.kind === 'totals') invalidateAdCoverage()
  return readAdSummary(input)
}

export const managerReads: Record<string, (input: any) => unknown> = { 'manager:references': readReferences, 'manager:ownNumbers': readOwnNumbers, 'manager:supply': readSupplyNumbers, 'manager:videoAuthors': readVideoAuthors, 'manager:adSummary': adSummaryInWorker }
