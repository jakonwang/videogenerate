/**
 * 每周新款：从挑过的货源里选出具体的货，按销量、毛利、参考视频、像不像爆款打分。
 * 纯函数，不联网、不花钱；取数在 pickSource.ts。
 */
import { GROWTH_KIND_ZH, growthKindOf, growthPatternsOf, type GrowthCandidate, type GrowthKind, type GrowthPattern } from '../../../../shared/aiManagerGrowth'
import { hammingDistance, SIMILAR_IMAGE_DISTANCE } from '../../../../shared/sourcingPick'
import { shiftDate } from '../../../../shared/sellerInventory'
import type { GrowthHint, GrowthStyle } from './compute'

/** 货源里的一款货 */
export type PickItem = {
  id: string
  kind: GrowthKind
  title: string
  image?: string
  url?: string
  hash?: string
  tags: string[]
  /** AI 评的像不像爆款，0～100 */
  match: number
  /** 进价（人民币）；抖音、淘宝上的零售价不算进价 */
  costCny?: number
  costText?: string
  sales?: number
  /** 同一款货上次读到的销量 */
  earlier?: number
}
/** 你点过「不要」的 */
export type Rejected = { key: string; kind: GrowthKind; pattern?: GrowthPattern; hash?: string; tags: string[]; url?: string; /** 方向的关键词：认不出图案时靠它比 */ keyword?: string; /** 没有具体货，整个方向都不要 */ whole: boolean; at: number }

export type PickFacts = {
  /** 1 块人民币换多少店铺的钱 */
  rate: number
  /** 每件头程（店铺币种）；没填过是 null */
  firstMile: number | null
  /** 平台结算下来占实付的几成；结算的单不够是 null */
  settledShare: number | null
  /** 每个品类有几条能照着拍的参考视频；没读到是 null */
  refs: Map<GrowthKind, number> | null
}

/** 直播间专拍链接、配件、定做的，看不出是哪款 */
const NOT_ONE_STYLE = /直播间|扣号|专属链接|专拍|补差|下单链接|配件|定制|定做|DIY|混批|盲盒/i
/** 大牌、卡通是别人的；银、金要资质 */
const NEEDS_RIGHTS = /周大福|周大生|周生生|周六福|老凤祥|中国黄金|潘多拉|施华洛|梵克|卡地亚|宝格丽|蒂芙尼|香奈儿|迪奥|芭比|barbie|迪士尼|disney|三丽鸥|kitty|库洛米|925|990|999|纯银|足银|足金|纯金|黄金/i
const KINDS: Partial<Record<GrowthKind, number>> = { necklace: 2, bracelet: 2, anklet: 1, ring: 1, earring: 1 }
/** 自己这个品类卖过这么多件，才拿实际售价来估 */
const MIN_UNITS = 10
const ENOUGH_REFS = 10
const clamp = (value: number) => Math.min(1, Math.max(0, value))
const near = (a?: string, b?: string) => Boolean(a && b && hammingDistance(a, b) <= SIMILAR_IMAGE_DISTANCE)

export const pickPattern = (item: Pick<PickItem, 'title' | 'tags'>) => growthPatternsOf(`${item.title} ${item.tags.join(' ')}`)[0]

/** 关键词归一：不分大小写、标点和词的先后；只写了品类名（「项链」）的太宽，不拿来比 */
export function wordsKey(keyword: string | undefined, kind: GrowthKind) {
  const words = String(keyword || '').normalize('NFKC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean).sort().join(' ')
  return words === GROWTH_KIND_ZH[kind] ? '' : words
}

/** 这款和你说过「不要」的像不像 */
export function isRejected(item: { key?: string; kind: GrowthKind; pattern?: GrowthPattern; hash?: string; tags?: string[]; url?: string; keyword?: string }, rejected: Rejected[]) {
  return rejected.some((old) => {
    if (item.key && item.key === old.key) return true
    if (item.url && item.url === old.url) return true
    if (near(item.hash, old.hash)) return true
    if (item.kind !== old.kind) return false
    // 两边都认不出图案：同品类、同关键词就是同一个方向（换一次竞店分析，编号会变）
    if (old.whole && !item.pattern && !old.pattern) { const words = wordsKey(item.keyword, item.kind); return Boolean(words) && words === wordsKey(old.keyword, old.kind) }
    if (!item.pattern || item.pattern !== old.pattern) return false
    if (old.whole) return true
    // 同品类同图案，颜色、做法的标签也有一多半一样
    const shared = (item.tags || []).filter((tag) => old.tags.includes(tag)).length
    return shared >= 2 && shared * 2 > Math.min(item.tags?.length || 0, old.tags.length)
  })
}

/** 店里同图案的耳环近 7 天比前 7 天涨了多少 */
export function patternTrends(styles: GrowthStyle[], today: string): Map<GrowthPattern, number> {
  const sums = new Map<GrowthPattern, [number, number]>()
  const d7 = shiftDate(today, -7)
  const d14 = shiftDate(today, -14)
  for (const style of styles) {
    if (style.kind !== 'earring') continue
    for (const pattern of growthPatternsOf(style.title)) {
      const sum = sums.get(pattern) || [0, 0]
      for (const [date, units] of style.byDate) {
        if (date >= today || date < d14) continue
        sum[date >= d7 ? 0 : 1] += units
      }
      sums.set(pattern, sum)
    }
  }
  return new Map([...sums].filter(([, [, before]]) => before >= 20).map(([pattern, [now, before]]) => [pattern, now / before - 1]))
}

/** 这个品类自己店里平均卖多少钱一件；卖得太少是 null */
export function salePrices(styles: GrowthStyle[]): Map<GrowthKind, number> {
  const sums = new Map<GrowthKind, [number, number]>()
  for (const style of styles) {
    const sum = sums.get(style.kind) || [0, 0]
    sum[0] += style.amount30
    sum[1] += style.units30
    sums.set(style.kind, sum)
  }
  return new Map([...sums].filter(([, [, units]]) => units >= MIN_UNITS).map(([kind, [amount, units]]) => [kind, amount / units]))
}

export function rankPicks(input: { items: PickItem[]; styles: GrowthStyle[]; gaps: GrowthHint[]; rejected: Rejected[]; facts: PickFacts; today: string; price: { low: number; high: number }; limit: number; /** 同一品类最多几款；不写就按每周候选的 */ perKind?: number }): GrowthCandidate[] {
  const { facts, price } = input
  const trends = patternTrends(input.styles, input.today)
  const sale = salePrices(input.styles)
  const gaps = new Map(input.gaps.map((gap) => [`${gap.kind}:${gap.pattern}`, gap]))
  // 店里正在卖、有库存的：同品类同图案就算有了
  const owned = new Set(input.styles.filter((style) => style.skus.some((sku) => sku.live && sku.stock > 0)).flatMap((style) => growthPatternsOf(style.title).map((pattern) => `${style.kind}:${pattern}`)))
  const scored: GrowthCandidate[] = []
  for (const item of input.items) {
    if (!KINDS[item.kind] || NOT_ONE_STYLE.test(item.title) || NEEDS_RIGHTS.test(item.title)) continue
    // 戒指只做开口可调的
    if (item.kind === 'ring' && !/开口|可调/.test(item.title)) continue
    const pattern = pickPattern(item)
    if (pattern && owned.has(`${item.kind}:${pattern}`)) continue
    const key = `picked:${item.id}`
    if (isRejected({ ...item, key, pattern }, input.rejected)) continue
    const salePrice = sale.get(item.kind) ?? (price.low + price.high) / 2
    const cost = item.costCny ? item.costCny * facts.rate : null
    const left = cost === null || facts.settledShare === null || facts.firstMile === null ? null : salePrice * facts.settledShare - cost - facts.firstMile
    if (left !== null && left <= 0) continue
    const profit = left === null ? null : { amount: left, rate: left / salePrice }
    const own = item.earlier && item.sales ? item.sales / item.earlier - 1 : null
    const trend = pattern ? trends.get(pattern) : undefined
    const growth = own !== null ? { rate: own, from: 'item' as const } : trend !== undefined ? { rate: trend, from: 'pattern' as const } : null
    const refs = facts.refs ? facts.refs.get(item.kind) || 0 : null
    const gap = pattern ? gaps.get(`${item.kind}:${pattern}`) : undefined
    const score = 15 * clamp(Math.log10((item.sales || 0) + 1) / 5) + 15 * clamp((growth?.rate || 0) / 0.5) + 30 * clamp((profit?.rate || 0) / 0.5)
      + 15 * clamp((refs || 0) / ENOUGH_REFS) + 15 * clamp((item.match - 70) / 30) + (gap ? 10 : 0)
    scored.push({
      key, source: 'picked', kind: item.kind, pattern, image: item.image, title: item.title, params: { score: Math.round(item.match) },
      price: { low: salePrice, high: salePrice }, keyword: item.title.slice(0, 30), ...(pattern === 'clover' ? { care: 'clover' as const } : {}),
      goods: { score: Math.round(score), url: item.url, cost, costText: item.costText || '', costCny: item.costCny ?? null, profit, salePrice, sales: item.sales || null, growth, refs, ...(gap ? { gapUnits: Number(gap.params.units) || 0 } : {}), ...(pattern ? {} : { unsure: true }), hash: item.hash, tags: item.tags },
    })
  }
  scored.sort((a, b) => b.goods!.score - a.goods!.score)
  const out: GrowthCandidate[] = []
  const used = new Map<GrowthKind, number>()
  for (const item of scored) {
    if (out.length >= input.limit) break
    if ((used.get(item.kind) || 0) >= (input.perKind ?? KINDS[item.kind]!)) continue
    if (out.some((other) => near(other.goods!.hash, item.goods!.hash) || (item.kind === other.kind && (item.pattern ? item.pattern === other.pattern : other.goods!.unsure)))) continue
    used.set(item.kind, (used.get(item.kind) || 0) + 1)
    out.push(item)
  }
  return out
}

/** 按标题认品类；标题没写的按这次挑款搜的是什么 */
export const itemKind = (title: string, run: GrowthKind | null): GrowthKind => {
  const own = growthKindOf(title, true)
  return own !== 'other' ? own : run || 'other'
}

/** 这周去搜什么：先搜店里缺的图案，再搜重点品类的新款 */
export function searchPlan(gaps: Array<Pick<GrowthHint, 'kind' | 'keyword' | 'pattern'>>, rejected: Rejected[], done: string[]): Array<{ kind: GrowthKind; keyword: string }> {
  const list = [
    ...gaps.filter((gap) => !isRejected(gap, rejected)).map((gap) => ({ kind: gap.kind, keyword: gap.keyword })),
    ...(['necklace', 'bracelet', 'anklet'] as const).map((kind) => ({ kind: kind as GrowthKind, keyword: `${GROWTH_KIND_ZH[kind]} 新款 钛钢` })),
  ]
  // 项链、手链轮着来
  const first = new Set<GrowthKind>()
  const lead = list.filter((item) => !first.has(item.kind) && first.add(item.kind))
  return [...lead, ...list.filter((item) => !lead.includes(item))].filter((item) => !done.includes(item.keyword))
}
