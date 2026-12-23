/** 补货清单、选品上新清单的取数：只读本机已有的数据，不联网、不花钱、不改任何东西。大表在投放后台线程里读。 */
import { readFile, stat } from 'node:fs/promises'
import { growthKindOf, type GrowthKind } from '../../../../shared/aiManagerGrowth'
import type { SupplyResult, SupplyRestockRow } from '../../../../shared/aiManagerSupply'
import { codeFromTitle, normalizeProductCode } from '../../../../shared/productCode'
import { productCoverPath } from '../../../../shared/productCover'
import { shiftDate } from '../../../../shared/sellerInventory'
import type { Product } from '../../products/types'
import type { SupplyNumbers } from '../heavyReads'
import { growthGaps, staleShops, VIDEO_PRICE_VND, type GrowthHint, type GrowthSource, type GrowthStyle } from './compute'
import { isRejected, rankPicks, salePrices, type PickFacts, type PickItem } from './picks'
import { loadPickFacts, loadPickItems } from './pickSource'
import { growth } from './service'
import { loadGrowthHints } from './source'
import { supplyGapKind, supplyGaps, supplyIdeas, supplyPicks, supplyRestock, type SupplyDays, type SupplyMoney } from './supply'

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))
const quiet = <T>(what: string, run: Promise<T>, fallback: T) => run.catch((error) => { console.warn(`[ai-manager] supply ${what}`, String(error).slice(0, 200)); return fallback })

type Deps = {
  now: () => number
  basis: typeof growth.basis
  library: () => Promise<Product[]>
  margins: (productIds: string[]) => Promise<SupplyMoney['margins']>
  numbers: (source: GrowthSource) => Promise<SupplyNumbers>
  costs: (source: GrowthSource) => Promise<SupplyMoney['cost']>
  picks: (now: number) => Promise<PickItem[]>
  pickFacts: (source: GrowthSource, now: number) => Promise<PickFacts>
  hints: (now: number, currency: string) => Promise<GrowthHint[]>
  hash: (path: string) => Promise<string>
  rate: (from: string, to: string) => Promise<number>
}

/** 单件进价：商品上填的优先，再是款号上填的；几个链接、几个规格不一样时按贵的算 */
async function loadCosts(source: GrowthSource): Promise<SupplyMoney['cost']> {
  const [{ sellerInventoryRepo }, { readMarginSources }, { crossRate }] = await Promise.all([import('../../seller-inventory/repo'), import('../../content-hub/productMargin'), import('../../money/rates')])
  const positive = (value: unknown) => (Number(value) > 0 ? Number(value) : 0)
  const byCode = new Map(sellerInventoryRepo.listSkuSettings().map((item) => [normalizeProductCode(item.code), positive(item.cost)]))
  const byProduct = new Map<string, { cost: number; at: number }>()
  for (const item of readMarginSources().productCosts) {
    const cost = (positive(item.purchaseCost) || Math.max(0, ...(item.variants || []).map((variant) => positive(variant.purchaseCost)))) * crossRate(item.currency || source.currency, source.currency)
    if (item.campaignId || !cost || (byProduct.get(item.productId)?.at || 0) > item.updatedAt) continue
    byProduct.set(item.productId, { cost, at: item.updatedAt })
  }
  return (style: GrowthStyle) => Math.max(0, ...[...style.products.keys()].map((id) => byProduct.get(id)?.cost || 0)) || byCode.get(style.code) || Math.max(0, ...style.skus.map((sku) => byCode.get(`#${sku.skuId}`) || 0)) || null
}

const hashes = new Map<string, string>()
/** 商品库封面图的指纹：图没换就用算过的 */
async function coverHash(path: string): Promise<string> {
  const { size, mtimeMs } = await stat(path)
  const key = `${path}|${size}|${mtimeMs}`
  const known = hashes.get(key)
  if (known !== undefined) return known
  const value = await (await import('../../sourcing-pick/images')).imageHash(await readFile(path))
  if (hashes.size > 2000) hashes.clear()
  hashes.set(key, value)
  return value
}

const defaultDeps: Deps = {
  now: () => Date.now(),
  basis: () => growth.basis(),
  library: async () => (await import('../../products/repo')).productsRepo.list(),
  margins: async (ids) => (await import('../../content-hub/productMargin')).readProductMargins(ids),
  numbers: async (source) => {
    const [{ gmvMaxWorkerClient }, { prepareAdMoney }, { crossRate }] = await Promise.all([import('../../tiktok-gmv-max/workerClient'), import('../../tiktok-gmv-max/adCurrency'), import('../../money/rates')])
    const { currency } = await prepareAdMoney()
    const factor = currency ? crossRate(currency, source.currency) : 1
    const found = await gmvMaxWorkerClient.call<SupplyNumbers>('manager:supply', [{ from: shiftDate(source.today, -30), to: shiftDate(source.today, -1) }])
    return { ...found, ads: found.ads.map((row) => ({ ...row, spend: row.spend * factor })) }
  },
  costs: loadCosts,
  picks: loadPickItems,
  pickFacts: loadPickFacts,
  hints: loadGrowthHints,
  hash: coverHash,
  rate: async (from, to) => (await import('../../money/rates')).crossRate(from, to),
}
let deps = defaultDeps
/** 挑过的货、参考资料变得慢：一小时读一次 */
let slow: { key: string; at: number; value: Promise<{ items: PickItem[]; facts: PickFacts | null; hints: GrowthHint[] }> } | null = null
const TTL = 10 * 60_000

/** 同一份数只算一次：没变、没过期就用上次的，正在算就一起等 */
function shared<T>() {
  let cache: { key: string; at: number; value: T } | null = null
  let loading: { key: string; run: Promise<T> } | null = null
  return {
    clear() { cache = null; loading = null },
    get(key: string, build: () => Promise<T>): Promise<T> {
      if (cache?.key === key && deps.now() - cache.at < TTL) return Promise.resolve(cache.value)
      if (loading?.key === key) return loading.run
      const run: Promise<T> = build().then((value) => { if (loading?.run === run) cache = { key, at: deps.now(), value }; return value }).finally(() => { if (loading?.run === run) loading = null })
      loading = { key, run }
      return run
    },
  }
}
type Basis = Awaited<ReturnType<typeof growth.basis>>
/** 补货清单本身：算得快，不用等上新那部分（读货源、比图片） */
export type SupplyStock = { at: number; currency: string; leadDays: number; safetyDays: number; rows: SupplyRestockRow[]; skipped: number; days: SupplyDays[]; noAds?: true; staleShops: string[] }
type StockStage = { stock: SupplyStock; library: Product[]; cost: SupplyMoney['cost']; numbers: SupplyNumbers | null }
const stocks = shared<StockStage>()
const views = shared<SupplyResult>()
const SLOW_TTL = 60 * 60_000

export function setSupplyDependenciesForTest(next?: Partial<Deps>) { deps = { ...defaultDeps, ...next }; stocks.clear(); views.clear(); slow = null }

const kindOf = (product: Product): GrowthKind => {
  const own = growthKindOf(product.name, true)
  // 名字里没写的看商品库里选的品类
  return own === 'other' && ['earring', 'necklace', 'bracelet', 'ring'].includes(product.type) ? (product.type as GrowthKind) : own
}

async function buildStock({ styles, settings }: Basis, source: GrowthSource): Promise<StockStage> {
  const productIds = [...new Set(styles.filter((style) => style.units30 > 0).flatMap((style) => [...style.products.keys()]))]
  const [library, margins, cost, numbers] = await Promise.all([
    deps.library(), quiet('margins', deps.margins(productIds), new Map() as SupplyMoney['margins']), deps.costs(source),
    quiet('ads', deps.numbers(source), null),
  ])
  await breathe()
  const ads = numbers?.ads.length ? new Map(numbers.ads.map((row) => [row.productId, row.spend])) : null
  const { rows, skipped, days } = supplyRestock(styles, source, settings, { margins, ads, cost })
  return {
    stock: { at: deps.now(), currency: source.currency, leadDays: settings.leadDays, safetyDays: settings.safetyDays, rows, skipped, days, ...(ads ? {} : { noAds: true as const }), staleShops: staleShops(source) },
    library, cost, numbers,
  }
}

const stockStage = (basis: Basis, source: GrowthSource) => stocks.get([basis.at, basis.settings.leadDays, basis.settings.safetyDays].join('|'), () => buildStock(basis, source))

async function build(basis: Basis): Promise<SupplyResult> {
  const { source, styles, settings, rejected } = basis
  if (!source) return { empty: true, settings }
  const now = deps.now()
  const { stock, library, cost, numbers } = await stockStage(basis, source)
  await breathe()
  const codes = new Set(library.map((product) => normalizeProductCode(product.code)).filter(Boolean))
  const gaps = supplyGaps(styles, source, {
    codes, tiktokIds: new Set(library.flatMap((product) => (product.tiktokProductIds || []).map(String))),
    kinds: new Set(library.map((product) => supplyGapKind(kindOf(product), product.name))),
  })

  /* 上新 */
  const slowKey = `${source.today}|${source.currency}`
  if (slow?.key !== slowKey || now - slow.at >= SLOW_TTL) {
    const value = (async () => {
      const items = await quiet('picks', deps.picks(now), [] as PickItem[])
      return { items, facts: await quiet('facts', deps.pickFacts(source, now), null), hints: await quiet('hints', deps.hints(now, source.currency), [] as GrowthHint[]) }
    })()
    slow = { key: slowKey, at: now, value }
  }
  const { items, facts, hints } = await slow.value
  const prices = salePrices(styles)
  const priced = items.filter((item) => item.costCny)
  const factor = await deps.rate('VND', source.currency || 'VND')
  const gapHints = growthGaps(styles).filter((gap) => !isRejected(gap, rejected))
  const goods = facts ? rankPicks({ items: priced, styles, gaps: gapHints, rejected, facts, today: source.today, price: { low: VIDEO_PRICE_VND.low * factor, high: VIDEO_PRICE_VND.high * factor }, limit: 100, perKind: 20 }) : []
  const ownHashes: string[] = []
  for (const product of library) {
    const path = productCoverPath(product)
    const hash = path ? await deps.hash(path).catch(() => '') : ''
    if (hash) ownHashes.push(hash)
  }
  // 商品库里有资料、有款号，店里一个在卖的链接都没有。标题写的款号也认：有的链接商家编码填成了别的款
  const onSale = new Set(styles.filter((style) => style.live).flatMap((style) => [style.code, ...style.products.keys(), ...style.skus.filter((sku) => sku.live).map((sku) => codeFromTitle(sku.title, codes))]))
  const waiting = library.filter((product) => product.code && !onSale.has(normalizeProductCode(product.code)) && !(product.tiktokProductIds || []).some((id) => onSale.has(String(id))))
  const styleOf = (code: string) => styles.find((style) => style.code === code)
  const { picks, dropped } = supplyPicks({
    goods, ownHashes, styles, videos: numbers?.videos || [], prices, settledShare: facts?.settledShare ?? null, firstMile: facts?.firstMile ?? null,
    library: waiting.map((product) => {
      const code = normalizeProductCode(product.code)
      return { id: product.id, code, title: product.name, kind: kindOf(product), image: productCoverPath(product) || undefined, cost: cost(styleOf(code) || ({ code, products: new Map((product.tiktokProductIds || []).map((id) => [String(id), 0])), skus: [] } as unknown as GrowthStyle)) }
    }),
  })
  return {
    at: now, today: source.today, currency: source.currency, leadDays: settings.leadDays, safetyDays: settings.safetyDays,
    rows: stock.rows, skipped: stock.skipped, ...(stock.noAds ? { noAds: true as const } : {}), picks, ideas: supplyIdeas([...gapHints, ...hints.filter((hint) => !isRejected(hint, rejected))], picks), gaps,
    dropped: { noCost: dropped.noCost + items.length - priced.length, owned: dropped.owned }, staleShops: stock.staleShops,
  }
}

/** 数据、天数、你说过「不要」的没变，就用上次算的 */
export async function supplyView(): Promise<SupplyResult> {
  const basis = await deps.basis()
  const key = [basis.at, basis.settings.leadDays, basis.settings.safetyDays, basis.rejected.length].join('|')
  return views.get(key, () => build(basis))
}

/** 只要补货：每周复盘、Claude 的 stock 用。和 supplyView 里的是同一份 */
export async function supplyStock(): Promise<SupplyStock | { empty: true }> {
  const basis = await deps.basis()
  return basis.source ? (await stockStage(basis, basis.source)).stock : { empty: true }
}
