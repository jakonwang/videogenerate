/**
 * 每天最该改的 3 件（4D）：没填成本、断货、发货慢、差评、主图点击低，按影响的成交额排，只列 3 件。
 *
 * 前半部分是纯函数（测试直接喂数据），后半部分从店铺数据里取数。全是程序算，不花点数。
 * 后端只给类型和数字，文字在界面里翻译。
 *
 * 影响金额的口径（都换算成同一个币种、都按 7 天算，才能放在一起比）：
 * - 没填成本：这个款近 7 天的成交额（这些钱赚没赚算不出来）
 * - 断货 / 快断货：缺货的那几个规格近 7 天的成交额（没货就接不上了）；同款还有货的规格不算
 * - 主图点击低：点击率到店铺平均的话会多来的点击 × 每个点击带来的成交额（估算）
 * - 退货多、取消多：比店里平均多出来的那些单的金额（30 天折成 7 天）
 * - 发货慢、差评：出问题的订单数 × 店铺平均客单价，不拿全店成交额来压过商品问题
 */
import type { AiManagerState, AiManagerTopFix } from '../../../shared/aiManager'
import { PC_MIN_EXPECTED_BUYERS, PC_MIN_VIEWERS, addTotals, emptyTotals, ratesOf, type PcProduct, type PcTotals } from '../../../shared/productCards'
import { isValidProductCode } from '../../../shared/productCode'
import { shiftDate, sumShopDays, zonedDate, type SiCodeSummary } from '../../../shared/sellerInventory'
import { AFTER_SALES_DAYS, type AfterSalesIssue } from '../../../shared/afterSales'
import { indicatorPasses, type ShopHealth, type ShopHealthIndicator } from '../../../shared/shopAnalysis'

const DAY = 86_400_000
export const TOP_FIX_COUNT = 3
/** 超过 3 天没同步的店不拿来下结论 */
const STALE_MS = 3 * DAY
/** 待发货数随时在变，只认一天内读到的 */
const TODO_FRESH_MS = DAY
/** 比率类的样本：至少 30 单、其中 5 单出问题才算（真实见过 3 单迟发 2 单就显示 67%） */
const MIN_RATE_ORDERS = 30
const MIN_BAD_ORDERS = 5
const MIN_REVIEWS = 3
/** 断货：一周至少卖过 3 件才算还在卖；快断货是按销量估的，一天卖不到 1 件的估不准 */
const MIN_OUT_UNITS = 3
const MIN_LOW_UNITS = 7
/** 点击率不到店铺平均的七成才算明显低（和商品分析里「没人点」同一条线） */
const LOW_CTR_INDEX = 0.7

export type TopFixShop = {
  shopKey: string
  name: string
  /** 店铺数据最近一次同步成功的时间 */
  syncedAt?: number
  /** 近 7 个整天的成交额（已换算成显示币种）和订单数 */
  gmv7: number
  orders7: number
  health?: ShopHealth
}
export type TopFixSource = {
  now: number
  currency: string
  shops: TopFixShop[]
  /** 销售与库存看板（所有店合在一起，金额已换算） */
  items: SiCodeSummary[]
  /** 近 7 天商品卡数据（金额已换算） */
  cards: PcProduct[]
  /** 店铺规格（shopKey:skuId）→ 款号、商品 id */
  styleOf: Map<string, string>
  productOf: Map<string, { productId: string; title: string }>
  /** 填了成本的：款号 / 商家 SKU；TikTok 商品 id（投放里填的） */
  costCodes: Set<string>
  costProducts: Set<string>
  /** 投放成本表里有的商品：能直接打开填成本的窗口 */
  adProducts: Set<string>
  /** 退货、取消明显高的款（金额是店铺币种） */
  afterSales?: Array<AfterSalesIssue & { factor: number }>
}

/** 款的问题：名字、图、哪几个店在卖统一由 rankFixes 补上 */
type GroupFix = Omit<AiManagerTopFix, 'subject' | 'shops'>
/** owner：同一个款有几个问题时只留影响最大的 */
export type RankedFix = AiManagerTopFix & { owner: string }

type Group = { owner: string; code: string; title: string; image?: string; shops: Set<string>; products: Map<string, number>; items: Array<{ item: SiCodeSummary; share: number }> }

const shopOf = (skuKey: string) => skuKey.slice(0, skuKey.lastIndexOf(':'))
const encode = encodeURIComponent

/** 看板的一行一行规格 → 按款合并；没有款号的按商品合并 */
function groupByStyle(source: TopFixSource, fresh: Set<string>) {
  const groups = new Map<string, Group>()
  for (const item of source.items) {
    if (item.units7 <= 0) continue
    // 没同步的店卖的部分不算
    const share = item.shops.filter((shop) => fresh.has(shop.shopKey)).reduce((sum, shop) => sum + shop.units7, 0) / item.units7
    if (share <= 0) continue
    const skuKeys = item.skuKeys.filter((key) => fresh.has(shopOf(key)))
    const products = skuKeys.map((key) => source.productOf.get(key)).filter((row): row is { productId: string; title: string } => Boolean(row))
    const code = skuKeys.map((key) => source.styleOf.get(key)).find(Boolean) || (item.mapped && isValidProductCode(item.key) ? item.key : '')
    // 商品已经删掉、又没有款号：没地方可改
    if (!code && !products.length) continue
    const owner = code ? `style:${code}` : `product:${products[0]!.productId}`
    const group = groups.get(owner) || { owner, code, title: products[0]?.title || item.name, image: item.image, shops: new Set<string>(), products: new Map<string, number>(), items: [] }
    group.image ||= item.image
    for (const shop of item.shops) if (shop.units7 > 0 && fresh.has(shop.shopKey)) group.shops.add(shop.shopKey)
    for (const product of products) group.products.set(product.productId, Math.max(group.products.get(product.productId) || 0, item.amount7))
    group.items.push({ item, share })
    groups.set(owner, group)
  }
  return groups
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

function costFix(group: Group, source: TopFixSource): GroupFix | null {
  if (source.costCodes.has(group.code) || group.items.some(({ item }) => source.costCodes.has(item.key))) return null
  const products = [...group.products].sort((a, b) => b[1] - a[1]).map(([id]) => id)
  if (products.some((id) => source.costProducts.has(id))) return null
  const editable = products.find((id) => source.adProducts.has(id))
  return {
    id: `cost:${group.owner}`,
    kind: 'missing_cost',
    text: 'cost',
    params: { units: Math.round(sum(group.items.map(({ item, share }) => item.units7 * share))) },
    amount: sum(group.items.map(({ item, share }) => item.amount7 * share)),
    amountKind: 'sold',
    route: editable ? `/plugins/tiktok-gmv-max-optimizer?tab=profit&productId=${encode(editable)}` : inventoryRoute(group.items.map(({ item }) => item), group.title),
  }
}

/** 销售与库存按款号搜；没有款号的，一个规格按规格搜，几个规格按商品名开头搜 */
function inventoryRoute(rows: SiCodeSummary[], title: string) {
  const text = rows.length === 1 || isValidProductCode(rows[0]!.key) ? rows[0]!.key : [...title].slice(0, 40).join('').trim()
  return `/plugins/seller-inventory?q=${encode(text)}`
}

function stockFix(group: Group): GroupFix | null {
  const at = (risk: SiCodeSummary['risk']) => group.items.filter(({ item }) => item.risk === risk)
  const units = (list: Group['items']) => sum(list.map(({ item }) => item.units7))
  const out = units(at('out')) >= MIN_OUT_UNITS
  const rows = out ? at('out') : at('urgent').filter(({ item }) => item.units7 >= MIN_LOW_UNITS)
  if (!rows.length) return null
  const some = rows.length < group.items.length || rows.length > 1
  return {
    id: `stock:${group.owner}`,
    kind: out ? 'stock_out' : 'stock_low',
    text: some ? (out ? 'outSome' : 'lowSome') : out ? 'out' : 'low',
    params: {
      count: rows.length,
      units: Math.round(units(rows)),
      stock: Math.max(0, Math.round(sum(rows.map(({ item }) => item.stock || 0)))),
      days: Math.max(1, Math.round(Math.min(...rows.map(({ item }) => item.daysLeft ?? 0)))),
    },
    amount: sum(rows.map(({ item, share }) => item.amount7 * share)),
    amountKind: 'sold',
    route: inventoryRoute(rows.map(({ item }) => item), group.title),
  }
}

/** 主图点击低：曝光够、点击率明显低于自己店的平均 */
function clickFixes(source: TopFixSource, fresh: Set<string>, ownerOf: Map<string, string>, soldOut: Set<string>): RankedFix[] {
  const totals = new Map<string, PcTotals>()
  for (const card of source.cards) totals.set(card.shopKey, addTotals(totals.get(card.shopKey) || emptyTotals(), card.totals))
  // 商品卡数据 T+1，单独断了好几天的店也不算
  const since = new Date(source.now - STALE_MS - DAY).toISOString().slice(0, 10)
  const covered = new Set(source.cards.filter((card) => card.daily.some((day) => day.viewers > 0 && day.date >= since)).map((card) => card.shopKey))
  return source.cards.flatMap((card): RankedFix[] => {
    const shop = totals.get(card.shopKey)!
    const rates = ratesOf(shop)
    if (!fresh.has(card.shopKey) || !covered.has(card.shopKey) || card.totals.viewers < PC_MIN_VIEWERS) return []
    if (card.ctrIndex === undefined || card.ctrIndex >= LOW_CTR_INDEX || !rates.ctr) return []
    const owner = ownerOf.get(`${card.shopKey}:${card.productId}`) || `product:${card.productId}`
    // 没货的先补货，换主图没用
    if (card.stock === 0 || soldOut.has(owner)) return []
    // 点击够多就用商品自己的「每个点击成交多少」，不够就用店铺平均，免得一两单带偏
    const enough = card.totals.clickUsers * (rates.clickToPay || 0) >= PC_MIN_EXPECTED_BUYERS
    const perClick = enough ? card.totals.gmv / card.totals.clickUsers : shop.clickUsers ? shop.gmv / shop.clickUsers : 0
    return [{
      id: `ctr:${card.key}`,
      owner,
      kind: 'low_ctr',
      text: 'ctr',
      subject: owner.startsWith('style:') ? owner.slice('style:'.length) : card.name,
      shops: [card.shopName],
      imageUrl: card.image,
      params: { viewers: card.totals.viewers, rate: percent(card.totals.clickUsers / card.totals.viewers), average: percent(rates.ctr) },
      amount: Math.max(0, card.totals.viewers * rates.ctr - card.totals.clickUsers) * perClick,
      amountKind: 'lost',
      route: `/launch?q=${encode(card.productId)}`,
    }]
  })
}

const percent = (value: number) => Math.round(value * 1000) / 10

/** 指标名里带着统计窗口：_s7d_e1d 是 7 天，_s37d_e8d 是 30 天 */
function windowDays(key: string) {
  const match = /_s(\d+)d_e(\d+)d/.exec(key)
  return match ? Math.max(1, Number(match[1]) - Number(match[2]) + 1) : 7
}

/** 发货指标没达标：出问题的有多少单（换算成 7 天）；样本太小返回 null */
function badDispatch(item: ShopHealthIndicator, late: boolean) {
  const value = item.value
  if (value === undefined || !Number.isFinite(value) || indicatorPasses(item) || item.defective < MIN_BAD_ORDERS) return null
  const badRate = late ? value : 1 - value
  if (badRate <= 0 || item.defective / badRate < MIN_RATE_ORDERS) return null
  return { text: late ? 'late' as const : 'fast' as const, orders: (item.defective * 7) / windowDays(item.key), params: { count: item.defective, days: windowDays(item.key), rate: percent(value), target: percent(item.target) } }
}

function shopFixes(shop: TopFixShop, now: number): RankedFix[] {
  const health = shop.health
  if (!health || now - health.fetchedAt > STALE_MS || shop.orders7 <= 0) return []
  const orderValue = shop.gmv7 / shop.orders7
  const base = { subject: shop.name, shops: [], amountKind: 'orders' as const, route: `/shops/${encode(shop.shopKey)}` }
  const out: RankedFix[] = []
  const slow: Array<{ text: 'late' | 'fast' | 'urgent'; orders: number; params: Record<string, number> }> = []
  for (const item of health.indicators) {
    const late = item.key.includes('late_dispatch')
    const bad = late || item.key.includes('fast_dispatch') ? badDispatch(item, late) : null
    if (bad) slow.push(bad)
  }
  // 平台把所有待发货都标成「急」（真实数据 248/248），积压超过一天的单量才算发得慢
  const urgent = health.todo.urgentToShip
  if (now - health.fetchedAt <= TODO_FRESH_MS && urgent >= MIN_BAD_ORDERS && urgent > shop.orders7 / 7) slow.push({ text: 'urgent', orders: urgent, params: { count: urgent } })
  const worst = slow.sort((a, b) => b.orders - a.orders)[0]
  if (worst) out.push({ ...base, id: `dispatch:${shop.shopKey}`, owner: `dispatch:${shop.shopKey}`, kind: 'slow_dispatch', text: worst.text, params: worst.params, amount: worst.orders * orderValue })
  const reviews = health.todo.negativeReviews
  if (reviews >= MIN_REVIEWS) out.push({ ...base, id: `reviews:${shop.shopKey}`, owner: `reviews:${shop.shopKey}`, kind: 'bad_reviews', text: 'reviews', params: { count: reviews }, amount: reviews * orderValue })
  return out
}

/** 退货、取消明显高出店里平均的款 */
function afterSalesFixes(source: TopFixSource, fresh: Set<string>, names: Map<string, string>): RankedFix[] {
  return (source.afterSales || []).filter((issue) => fresh.has(issue.shopKey)).map((issue) => ({
    id: `sales:${issue.id}`,
    owner: issue.group.startsWith('product:') ? issue.group : `style:${issue.group}`,
    kind: issue.metric === 'return' ? 'high_return' : 'high_cancel',
    text: issue.metric === 'return' ? 'returned' : 'cancelled',
    subject: issue.name,
    shops: [names.get(issue.shopKey) || ''].filter(Boolean),
    imageUrl: issue.image,
    params: { count: issue.value.count, total: issue.value.total, rate: percent(issue.value.rate), average: percent(issue.average) },
    amount: ((issue.amount * 7) / AFTER_SALES_DAYS) * issue.factor,
    amountKind: 'orders',
    route: `/shops/${encode(issue.shopKey)}`,
  }))
}

/** 找出全部问题，影响大的在前 */
export function rankFixes(source: TopFixSource): RankedFix[] {
  const freshShops = source.shops.filter((shop) => shop.syncedAt && source.now - shop.syncedAt <= STALE_MS)
  const fresh = new Set(freshShops.map((shop) => shop.shopKey))
  if (!fresh.size) return []
  const names = new Map(source.shops.map((shop) => [shop.shopKey, shop.name]))
  const list: RankedFix[] = []
  const ownerOf = new Map<string, string>()
  const soldOut = new Set<string>()
  for (const group of groupByStyle(source, fresh).values()) {
    for (const { item } of group.items) {
      for (const key of item.skuKeys) {
        const product = source.productOf.get(key)
        if (product) ownerOf.set(`${shopOf(key)}:${product.productId}`, group.owner)
      }
    }
    if (group.items.every(({ item }) => item.risk === 'out')) soldOut.add(group.owner)
    // 金额一样时先说断货
    for (const fix of [stockFix(group), costFix(group, source)]) {
      if (fix) list.push({ ...fix, owner: group.owner, subject: group.code || group.title, imageUrl: group.image, shops: [...group.shops].map((key) => names.get(key) || '').filter(Boolean) })
    }
  }
  list.push(...afterSalesFixes(source, fresh, names), ...clickFixes(source, fresh, ownerOf, soldOut), ...freshShops.flatMap((shop) => shopFixes(shop, source.now)))
  return list.filter((item) => Number.isFinite(item.amount) && Math.round(item.amount) > 0).sort((a, b) => b.amount - a.amount)
}

/** 取前 3 件，同一个款只占一件。hideCost：旁边「等你批准」里已经有补成本提醒，这里就不再说一遍 */
export function topFixes(ranked: RankedFix[], options: { currency: string; hideCost?: boolean }): AiManagerState['topFixes'] {
  const seen = new Set<string>()
  const items: AiManagerTopFix[] = []
  for (const { owner, ...fix } of ranked) {
    if (options.hideCost && fix.kind === 'missing_cost') continue
    if (seen.has(owner)) continue
    seen.add(owner)
    items.push({ ...fix, amount: Math.round(fix.amount * 100) / 100 })
    if (items.length >= TOP_FIX_COUNT) break
  }
  return items.length ? { currency: options.currency, items } : undefined
}

/* ------------------------------------------------------------------ 取数 */

/** 看板在主进程里算，一次一块，中间让一下，别让整个软件顿住 */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))

export async function loadTopFixSource(now: number): Promise<TopFixSource | null> {
  const { sellerInventoryService } = await import('../seller-inventory/service')
  const shops = sellerInventoryService.listShops()
  if (!shops.some((shop) => shop.state.lastSyncAt && now - shop.state.lastSyncAt <= STALE_MS)) return null
  const [{ sellerInventoryRepo }, { shopMoneyPlan }, { productCodesService, matchSkuCodes }, { computeProductMargins, readMarginSources }] = await Promise.all([
    import('../seller-inventory/repo'), import('../money/rates'), import('../product-codes/service'), import('../content-hub/productMargin'),
  ])
  await breathe()
  // 和「销售与库存」「商品分析」页面同样的参数，算过的直接用
  const dashboard = sellerInventoryService.getDashboard({ days: 30 })
  await breathe()
  const cards = sellerInventoryService.getProductCards({ days: 7 }).products
  await breathe()
  const context = await productCodesService.matchContext()
  const styleOf = matchSkuCodes(context.store, context.known)
  const productOf = new Map(context.store.skus.map((sku) => [sku.id, { productId: sku.productId, title: sku.productName }]))
  await breathe()
  const sold = new Set(dashboard.items.filter((item) => item.units7 > 0).flatMap((item) => item.skuKeys).map((key) => productOf.get(key)?.productId || '').filter(Boolean))
  const costs = readMarginSources()
  const productCosts = costs.productCosts.filter((item) => sold.has(item.productId))
  const money = shopMoneyPlan(shops.map((shop) => ({ id: shop.shopKey, region: shop.region })))
  const { readAfterSales } = await import('../seller-inventory/afterSales')
  // 退货分析出错不影响别的几类
  const afterSales = await readAfterSales(now).catch((error) => { console.warn('[ai-manager] after-sales failed', String((error as Error)?.message || error).slice(0, 200)); return [] })
  return {
    afterSales: afterSales.flatMap((shop) => shop.issues.map((issue) => ({ ...issue, factor: money.shopFactor(shop.shopKey) }))),
    now,
    currency: money.currency,
    items: dashboard.items,
    cards,
    styleOf,
    productOf,
    costCodes: new Set(sellerInventoryRepo.listSkuSettings().filter((item) => typeof item.cost === 'number' && item.cost >= 0).map((item) => item.code)),
    costProducts: new Set(computeProductMargins({ productIds: [...sold], productCosts, storeCosts: costs.storeCosts }).keys()),
    adProducts: new Set(productCosts.map((item) => item.productId)),
    shops: shops.map((shop) => {
      const today = zonedDate(now, shop.timezone)
      const week = sumShopDays(sellerInventoryRepo.listShopDays(shop.shopKey, shiftDate(today, -7), shiftDate(today, -1)))
      const { lastSyncAt, ordersSyncedTo } = shop.state
      return {
        shopKey: shop.shopKey,
        name: shop.name,
        // 订单那一步没成功时，整次同步照样算完成：按两个里旧的算
        syncedAt: lastSyncAt && ordersSyncedTo ? Math.min(lastSyncAt, ordersSyncedTo) : lastSyncAt,
        gmv7: week.gmv * money.shopFactor(shop.shopKey),
        orders7: week.orders,
        health: sellerInventoryRepo.getShopHealth(shop.shopKey) || undefined,
      }
    }),
  }
}

/** 填了成本、改了库存要马上看到；别的数据 10 分钟重算一次（店长状态每分钟都会被云同步读） */
async function sourceStamp() {
  const [{ tableVersion }, { gmvDataStamp }] = await Promise.all([import('../seller-inventory/repo'), import('../tiktok-gmv-max/sqlite')])
  let ads = ''
  try { ads = gmvDataStamp() } catch { /* 没有投放库 */ }
  return `${tableVersion('si_sku_settings', 'si_moves', 'si_mappings')}|${ads}`
}

type Reader = { load: (now: number) => Promise<TopFixSource | null>; stamp: () => Promise<string> }
const defaultReader: Reader = { load: loadTopFixSource, stamp: sourceStamp }
let reader = defaultReader
const TTL = 10 * 60_000
let cache: { stamp: string; at: number; currency: string; ranked: RankedFix[] } | null = null
let loading: Promise<void> | null = null

export function setTopFixesReaderForTest(next?: Partial<Reader>) {
  reader = { ...defaultReader, ...next }
  cache = null
}

function refresh(now: number, stamp: string) {
  loading ||= reader.load(now)
    .then((source) => { cache = { stamp, at: now, currency: source?.currency || '', ranked: source ? rankFixes(source) : [] } })
    // 出错就先不显示，等下一轮再算，别每次读状态都重试
    .catch((error) => { console.warn('[ai-manager] top fixes failed', String((error as Error)?.message || error).slice(0, 200)); cache = { stamp, at: now, currency: '', ranked: [] } })
    .finally(() => { loading = null })
  return loading
}

/** 简报「要你处理的」里那一行：退货、取消明显高的款（用上面算好的，最多 3 款） */
export function afterSalesLinks() {
  const seen = new Set<string>()
  return (cache?.ranked || []).filter((fix) => (fix.kind === 'high_return' || fix.kind === 'high_cancel') && !seen.has(fix.owner) && Boolean(seen.add(fix.owner)))
    .slice(0, 3).map((fix) => ({ text: `${[...fix.subject].slice(0, 20).join('')} ${fix.params.rate}%`, route: `${fix.route}?style=${encode(fix.subject)}` }))
}

export async function readTopFixes(now: number, options: { hideCost?: boolean } = {}): Promise<AiManagerState['topFixes']> {
  const stamp = await reader.stamp()
  if (!cache || cache.stamp !== stamp) await refresh(now, stamp)
  // 只是到点了：先给上次的，后台算新的，打开总览不用等
  else if (now - cache.at >= TTL) void refresh(now, stamp)
  return cache ? topFixes(cache.ranked, { currency: cache.currency, hideCost: options.hideCost }) : undefined
}
