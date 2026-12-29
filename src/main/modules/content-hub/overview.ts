import { productCodesService } from '../product-codes/service'
import { contentIndex } from './contentIndex'
import { getHealthReport } from './healthCheck'
import { createSpineReads, productSpine } from './productSpine'
import { reviewInbox } from './reviewInbox'
import { brandMemoryStore, reviewStore } from './stores'
import { gmvMaxRepo } from '../tiktok-gmv-max/sqlite'
import { readAdCoverage } from '../tiktok-gmv-max/coverage'
import { adMoney, prepareAdMoney } from '../tiktok-gmv-max/adCurrency'
import { sellerInventoryService } from '../seller-inventory/service'
import { creatorHubRepo } from '../tiktok-creator-hub/repo'
import { inboxService } from '../creator-outreach/inbox'
import { storeProductsService } from '../store-products/service'
import { sampleCostList } from '../tiktok-creator-hub/sampleCosts'
import { buildOverview as buildCreatorOverview } from '../../../shared/creatorHubAnalytics'
import {
  computeOverview,
  type AdsTotals,
  type OverviewAdsInput,
  type OverviewCreatorsInput,
  type OverviewNosaleInput,
  type OverviewProductInput,
  type OverviewReport,
  type OverviewShopInput,
} from '../../../shared/overviewReport'
import type { ReportFeedback, ReportItem, ReportReview } from '../../../shared/contentReports'
import { crossRate, shopMoneyPlan } from '../money/rates'
import { NOSALE_VIEWS, STORE_METRIC_DAYS } from '../../../shared/storeProducts'
import { CNY } from '../../../shared/displayCurrency'

/**
 * Gathers every module's numbers for the business overview. Each source is optional: a module the
 * user never set up (or one that fails to read) is reported as "not connected", never as zero.
 */

const DAY = 86_400_000
/** Product spine reads several stores per product; cap the work for very large catalogues. */
const MAX_PRODUCTS = 40

function localDate(time: number) {
  const date = new Date(time)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function num(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function emptyTotals(): AdsTotals {
  return { spend: 0, revenue: 0, orders: 0 }
}

function addTo(totals: AdsTotals, row: { cost: unknown; grossRevenue: unknown; orders: unknown }, factor = 1) {
  totals.spend += num(row.cost) * factor
  totals.revenue += num(row.grossRevenue) * factor
  totals.orders += num(row.orders)
}

/**
 * Most sources are synchronous SQLite reads on the main process. Running them back to back froze
 * the whole app for about a second whenever the home page opened; yielding between them lets
 * clicks, window moves and other IPC through.
 */
function yieldToEventLoop() {
  return new Promise<void>((resolve) => setImmediate(resolve))
}

async function safely<T>(read: () => T | Promise<T>, fallback: T): Promise<T> {
  await yieldToEventLoop()
  try {
    return await read()
  } catch {
    return fallback
  }
}

/** 只算到昨天：今天的投放日报和店铺成交都还没出全，算进来会看成下滑 */
export function readAdsInput(rangeDays: number, at: number): OverviewAdsInput | null {
  const now = at - DAY
  const currentStart = localDate(now - (rangeDays - 1) * DAY)
  const previousStart = localDate(now - (rangeDays * 2 - 1) * DAY)
  const end = localDate(now)
  const allMetrics = gmvMaxRepo.listMetricsRange(previousStart, end)
  if (!allMetrics.length && !gmvMaxRepo.listBindings().length) return null
  // 没在同步的店不算进来：本期没有它们、上期有，合计会显示成假的下滑
  const coverage = readAdCoverage(at)
  const skip = new Set(coverage.missing.map((item) => item.advertiserId))
  const metrics = skip.size ? allMetrics.filter((row) => !skip.has(String(row.advertiserId))) : allMetrics

  // 币种规则：所有店铺同一个币种就用当地币种；混了币种就每个账户先换成人民币再相加
  const money = adMoney()
  const currency = money.currency
  const names = new Map(gmvMaxRepo.listCampaigns().map((campaign) => [campaign.id, campaign.name]))

  const current = emptyTotals()
  const previous = emptyTotals()
  // 本期最后几天还没同步到时，上一期也只比同样那几天（不然少了几天会看成下滑）
  const currentDays = new Set<string>()
  for (const row of metrics) { const date = String(row.statDate).slice(0, 10); if (date >= currentStart) currentDays.add(date) }
  const comparable = new Set<string>()
  for (let index = 0; index < rangeDays; index += 1) {
    if (currentDays.has(localDate(now - (rangeDays - 1 - index) * DAY))) comparable.add(localDate(now - (rangeDays * 2 - 1 - index) * DAY))
  }
  const campaigns = new Map<string, { id: string; name: string; current: AdsTotals; previous: AdsTotals }>()
  for (const row of metrics) {
    const factor = money.advertiserFactor(row.advertiserId)
    const isCurrent = String(row.statDate).slice(0, 10) >= currentStart
    if (!isCurrent && currentDays.size && !comparable.has(String(row.statDate).slice(0, 10))) continue
    const entry = campaigns.get(row.campaignId) || { id: row.campaignId, name: names.get(row.campaignId) || row.campaignId, current: emptyTotals(), previous: emptyTotals() }
    addTo(isCurrent ? current : previous, row, factor)
    addTo(isCurrent ? entry.current : entry.previous, row, factor)
    campaigns.set(row.campaignId, entry)
  }
  let pendingActions = 0
  for (const count of gmvMaxRepo.pendingRecommendationCountsByCampaign().values()) pendingActions += count

  const byDate = new Map<string, AdsTotals>()
  for (const row of metrics) {
    const date = String(row.statDate).slice(0, 10)
    const totals = byDate.get(date) || emptyTotals()
    addTo(totals, row, money.advertiserFactor(row.advertiserId))
    byDate.set(date, totals)
  }
  const days = Array.from({ length: rangeDays }, (_, index) => {
    const date = localDate(now - (rangeDays - 1 - index) * DAY)
    const previousDate = localDate(now - (rangeDays * 2 - 1 - index) * DAY)
    return { date, current: byDate.get(date) || emptyTotals(), previous: byDate.get(previousDate) || emptyTotals(), hasCurrent: byDate.has(date), hasPrevious: byDate.has(previousDate) }
  })

  return {
    currency,
    current,
    previous,
    campaigns: [...campaigns.values()],
    pendingActions,
    otherCurrencies: [],
    trend: { currency, days, lastDataDate: [...byDate.keys()].sort().pop() },
    coverage,
  }
}

export async function readCreatorsInput(now: number): Promise<OverviewCreatorsInput | null> {
  const shops = creatorHubRepo.listShops()
  if (!shops.length) return null
  const settings = creatorHubRepo.getSettings()
  const money = shopMoneyPlan(shops)
  const samples = creatorHubRepo.listSamples()
  const { totals } = buildCreatorOverview({
    money: { currency: money.currency, factor: money.shopFactor },
    shopIds: shops.map((shop) => shop.id),
    perf: creatorHubRepo.listCreatorPerf(),
    samples,
    // 和达人管理总览同一份成本（别处填过的进价也算），两边「缺成本」是同一个数
    costs: sampleCostList(undefined, samples),
    // 订单只影响寄样漏斗的「已出单」，下面不返回它：不用读几万单，也不用等订单索引
    orders: [],
    settings,
    now,
  })
  return {
    currency: money.currency,
    windowDays: settings.analyticsWindowDays,
    gmv: totals.gmv,
    previousGmv: totals.previousGmv,
    orders: totals.orders,
    previousOrders: totals.previousOrders,
    awaitingContent: totals.awaitingContent,
    // 只报还能催的；平台已经关掉的催不了
    overdueSamples: totals.awaitingOverdue,
    pendingReview: totals.pendingReview,
    productsMissingCost: totals.productsMissingCost,
    replies: readReplies(shops, now),
  }
}

/** 没回的消息：达人管理「今天」页就是读这一份。读不到不影响达人的其他数字 */
function readReplies(shops: Array<{ id: string; name: string }>, now: number) {
  try {
    const names = new Map(shops.map((shop) => [shop.id, shop.name]))
    return inboxService.summary().map((row) => ({ shopId: row.shopId, name: names.get(row.shopId) || row.shopId, count: row.unreply, oldestAt: row.oldestWaitMs === undefined ? undefined : now - row.oldestWaitMs }))
  } catch {
    return []
  }
}

/** 有人看没人买：直接用「店铺商品」页的同名筛选，数字和点过去看到的一样 */
export async function readNosaleInput(): Promise<OverviewNosaleInput | null> {
  const { total, rows } = await storeProductsService.list({ filter: 'nosale', sort: 'views', asc: false, limit: 3 })
  return { total, days: STORE_METRIC_DAYS, minViews: NOSALE_VIEWS, top: rows.map((row) => ({ name: row.codes[0] || shortTitle(row.title), views: row.views || 0 })) }
}
const shortTitle = (title: string) => (title.length > 24 ? `${title.slice(0, 24)}…` : title)

async function readProductsInput(items: ReportItem[], rangeDays: number, now: number): Promise<OverviewProductInput[]> {
  const since = now - rangeDays * DAY
  const products = (await productCodesService.linkedProducts())
    .filter((product) => (product.tiktokProductIds || []).length > 0)
    .slice(0, MAX_PRODUCTS)
  const rows: OverviewProductInput[] = []
  const reads = createSpineReads({ bulk: true })
  for (const product of products) {
    const spine = await safely(() => productSpine.build(product.id, now, reads), null)
    if (!spine) continue
    rows.push({
      productId: product.id,
      productName: product.name,
      tiktokProductIds: product.tiktokProductIds,
      adsDays: spine.ads?.windowDays,
      adsSpend: spine.ads?.spend || 0,
      adsRoi: spine.ads ? spine.ads.roi : null,
      newContent: items.filter((item) => item.productId === product.id && item.line !== 'publish' && item.status === 'ready' && item.updatedAt >= since).length,
      signals: spine.signals.map((signal) => ({ key: signal.key, params: signal.params })),
    })
  }
  return rows
}

const scaleTotals = (totals: AdsTotals, factor: number): AdsTotals => ({ ...totals, spend: totals.spend * factor, revenue: totals.revenue * factor })

/** 全店、投放、达人的币种不一样时，都换成人民币，整页一个币种 */
function alignCurrencies(ads: OverviewAdsInput | null, creators: OverviewCreatorsInput | null, shop: OverviewShopInput | null) {
  const currencies = new Set([ads?.currency, creators?.currency, shop?.currency].filter(Boolean))
  if (currencies.size < 2) return { ads, creators, shop }
  const factorOf = (currency?: string) => (currency ? crossRate(currency, CNY) : 1)
  const adsFactor = factorOf(ads?.currency)
  const creatorsFactor = factorOf(creators?.currency)
  const shopFactor = factorOf(shop?.currency)
  const scaled = (value: number | null) => (value === null ? null : value * shopFactor)
  return {
    shop: shop && { ...shop, currency: CNY, gmv: shop.gmv * shopFactor, previousGmv: scaled(shop.previousGmv), creatorGmv: shop.creatorGmv * shopFactor, previousCreatorGmv: scaled(shop.previousCreatorGmv) },
    ads: ads && {
      ...ads,
      currency: CNY,
      current: scaleTotals(ads.current, adsFactor),
      previous: scaleTotals(ads.previous, adsFactor),
      campaigns: ads.campaigns.map((item) => ({ ...item, current: scaleTotals(item.current, adsFactor), previous: scaleTotals(item.previous, adsFactor) })),
      trend: ads.trend ? { ...ads.trend, currency: CNY, days: ads.trend.days.map((day) => ({ ...day, current: scaleTotals(day.current, adsFactor), previous: scaleTotals(day.previous, adsFactor) })) } : ads.trend,
    },
    creators: creators && { ...creators, currency: CNY, gmv: creators.gmv * creatorsFactor, previousGmv: creators.previousGmv === undefined ? undefined : creators.previousGmv * creatorsFactor },
  }
}

export async function buildBusinessOverview(rangeDays = 7, now = Date.now()): Promise<OverviewReport> {
  const days = [1, 7, 14, 30, 90].includes(rangeDays) ? rangeDays : 7
  const [items, reviewDb, memory, counts] = await Promise.all([
    contentIndex.listAll() as Promise<unknown> as Promise<ReportItem[]>,
    reviewStore.read(),
    brandMemoryStore.read(),
    safely(() => reviewInbox.counts(), { pending: 0 } as { pending: number }),
  ])
  await prepareAdMoney().catch(() => undefined)
  const rawAds = await safely(() => readAdsInput(days, now), null)
  const rawCreators = await safely(() => readCreatorsInput(now), null)
  const rawShop = await safely<OverviewShopInput | null>(() => sellerInventoryService.getShopSales(days), null)
  const { ads, creators, shop } = alignCurrencies(rawAds, rawCreators, rawShop)
  const inventory = await safely(() => sellerInventoryService.getStockAlerts(), null)
  const products = await safely(() => readProductsInput(items, days, now), [])
  const nosale = await safely(() => readNosaleInput(), null)
  const health = await safely(async () => (await getHealthReport(30 * 60_000)).items, [])
  const report = computeOverview({
    rangeDays: days,
    now,
    content: {
      items,
      reviews: reviewDb.records as unknown as Record<string, ReportReview>,
      feedback: memory.feedback as unknown as ReportFeedback[],
      pendingReviews: counts.pending,
    },
    ads,
    creators,
    shop,
    inventory: inventory?.length ? inventory : null,
    products,
    nosale,
    health,
  })
  return { ...report, trend: ads?.trend ?? null }
}

/** How long a built overview is reused. Ads and creator syncs land in their own stores, so a short
 * expiry keeps the numbers fresh; content changes clear it straight away (invalidateBusinessOverview). */
const OVERVIEW_TTL_MS = 60_000
const overviewCache = new Map<number, { at: number; report: Promise<OverviewReport> }>()

/**
 * The overview for the home page and the daily brief. Calls that arrive together (the home page
 * asks for the overview and the brief at the same time) share one build, and reopening the page
 * within a minute reuses it instead of reading every store again.
 */
export function getBusinessOverview(rangeDays = 7): Promise<OverviewReport> {
  const now = Date.now()
  const cached = overviewCache.get(rangeDays)
  if (cached && now - cached.at < OVERVIEW_TTL_MS) return cached.report
  const report = buildBusinessOverview(rangeDays, now)
  overviewCache.set(rangeDays, { at: now, report })
  report.catch(() => {
    if (overviewCache.get(rangeDays)?.report === report) overviewCache.delete(rangeDays)
  })
  return report
}

export function invalidateBusinessOverview() {
  overviewCache.clear()
}
