import { costEdited } from '../money/costSync'
import { randomUUID } from 'node:crypto'
import { creatorHubRepo } from '../tiktok-creator-hub/repo'
import {
  buildDashboard,
  dateRange,
  isValidDate,
  normalizeCode,
  shiftDate,
  suggestCode,
  zonedDate,
  makeCodeResolver,
  sumShopDays,
  type ShopCard,
  type ShopReport,
  type ShopsOverview,
  type SiAddMoveInput,
  type SiShopDay,
  type SiDailyRow,
  type SiMappingRow,
  type SiSettings,
  type SiDashboard,
  type SiShop,
  type SiShopState,
  type SiStockMove,
  type SiSyncProgress,
  type SiSyncStage,
} from '../../../shared/sellerInventory'
import { platformOf, storeProductId } from '../../../shared/shopPlatform'
import { shopPlatform } from '../shop-platforms'
import { storeProductsRepo } from '../store-products/repo'
import { openSellerCenter, SellerSession } from './browser'
import { NEEDS_VERIFY, sellerPace } from './sellerPace'
import type { SiSettlement } from '../../../shared/shopProfit'
import { fillSettlementGaps, GAP_PAGE } from './settlementGaps'
import { createSettlementReader, settlementsBusy } from './settlementReader'
import { parseCompassPage, parseOrderPage, parseProductCardPage, productCardBody, parseSellerId, parseSettlementPage, parseShopHealth, parseShopStatsMulti, shopStatsBodyMulti } from './parser'
import { learnFeeRate, type GmvStoreOption, type ShopAdLink, type ShopAdSetting } from '../../../shared/shopProfit'
import type { RealProfitView } from '../../../shared/realProfit'
import { cleanPeriod, loadRealProfit, profitSignalVersion, savedProfitSignal, saveProfitSignals, type ProfitShop } from './realProfit'
import { gmvAds } from './gmvAds'
import { analyzeShop, type MorningReport, type ReportSettings, type ShopAnalysis } from '../../../shared/shopAnalysis'
import { actionText, buildReportCard, findingText, reportNotification } from '../../../shared/shopReportText'
import type { BusinessShops } from '../../../shared/cloud/selling'
import { sellerInventoryRepo as repo, tableVersion } from './repo'
import { shopMoneyPlan } from '../money/rates'
import { normalizeCurrency, regionCurrency } from '../../../shared/displayCurrency'
import { costKey } from '../../../shared/creatorHubFulfillment'
import type { GmvMaxProductCost } from '../tiktok-gmv-max/types'
import { addTotals, classifyProduct, emptyTotals, PC_NEW_DAYS, PC_VERDICTS, ratesOf, type PcDay, type PcOverview, type PcProduct, type PcRestock, type PcTotals } from '../../../shared/productCards'
import { automationAllowed } from '../../lib/teamGate'

const DEFAULT_TZ = 'Asia/Ho_Chi_Minh'
const ORDER_PAGE_SIZE = 100
const COMPASS_PAGE_SIZE = 100
const MAX_ORDER_PAGES = 800
const MAX_COMPASS_DAYS_PER_SYNC = 120
const PRODUCT_CARD_PAGE_SIZE = 100
/** Recent orders are re-read on every sync so later cancellations are picked up. */
const ORDER_REFRESH_DAYS = 3
/** Once a day the whole last week is re-read: doing it every hour would double the order requests of a busy shop. */
const ORDER_WEEK_DAYS = 7
const API_DELAY_MS = 150
/** Seller-center calls run this many at a time per shop (measured: 8 in parallel take about as long as 1). */
const CONCURRENCY = 4
/** Days of shop stats per request: the stats API takes several query conditions at once. */
const SHOP_DAYS_PER_REQUEST = 30
/** Shops are re-synced in the background once their data is older than this. */
const AUTO_SYNC_AFTER_MS = 60 * 60_000

/** Timeouts, network errors and server errors are retried (twice, with a short pause); a login problem is not. */
function withRetries<T extends Pick<SellerSession, 'open' | 'api' | 'close'> & { recover?: () => Promise<void> }>(session: T): T {
  const transient = (error: unknown) => /SELLER_API_HTTP_(0|-1|429|5\d\d)|SELLER_API_BAD_JSON/.test(String((error as Error)?.message || error))
  const stuck = (error: unknown) => /SELLER_API_HTTP_(0|-1)\b/.test(String((error as Error)?.message || error))
  return {
    ...session,
    open: session.open.bind(session),
    close: session.close.bind(session),
    recover: session.recover?.bind(session),
    api: async (input: Parameters<SellerSession['api']>[0]) => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await session.api(input)
        } catch (error) {
          if (attempt >= 2 || !transient(error)) throw error
          // A timed-out request often means the page itself is stuck: reload it before trying again.
          if (stuck(error)) await session.recover?.()
          await deps.delay(1000 * (attempt + 1))
        }
      }
    },
  }
}

/** Runs `task` over `items`, `limit` at a time, keeping the input order of results. */
async function pool<T, R>(items: T[], limit: number, task: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await task(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

type ShopRecord = { id: string; platform?: string; name: string; region: string; loginState: string; timezone?: string; shopId?: string }

type Dependencies = {
  now: () => number
  listShops: () => ShopRecord[]
  createSession: (target: { shopKey: string; region: string }) => Pick<SellerSession, 'open' | 'api' | 'close'> & { recover?: () => Promise<void> }
  delay: (ms: number) => Promise<void>
  /** The login is shared with the creator hub, so its status is updated there too. */
  markLogin: (shopKey: string, state: 'valid' | 'expired') => void
  /** Desktop notification and Feishu delivery for the morning report (shared app settings). */
  deliver: (report: MorningReport, settings: ReportSettings) => Promise<MorningReport['delivered']>
  /** 投放库由投放的后台线程写 */
  saveAdProductCost: (item: GmvMaxProductCost) => Promise<unknown>
}

async function defaultDeliver(report: MorningReport, settings: ReportSettings): Promise<MorningReport['delivered']> {
  const { contentHubService } = await import('../content-hub/service')
  const { sendFeishuMessage } = await import('../content-hub/feishuPush')
  const automation = await contentHubService.getAutomationSettings()
  const delivered: MorningReport['delivered'] = {}
  if (settings.desktop && automation.desktopNotifications) {
    const { Notification, BrowserWindow } = await import('electron')
    if (Notification.isSupported()) {
      const message = reportNotification(report)
      const notification = new Notification({ title: message.title, body: message.body })
      notification.on('click', () => {
        const window = BrowserWindow.getAllWindows().find((item) => !item.isDestroyed())
        if (!window) return
        if (window.isMinimized()) window.restore()
        window.show()
        window.focus()
        void window.webContents.executeJavaScript("window.location.hash = '#/shops'").catch(() => undefined)
      })
      notification.show()
      delivered.desktop = true
    }
  }
  if (settings.feishu && automation.feishu.enabled && automation.feishu.webhookUrl) {
    try {
      const region = report.shops[0]?.region || 'VN'
      const currency = ({ VN: '₫', TH: '฿', MY: 'RM', PH: '₱', ID: 'Rp', SG: 'S$', US: '$', GB: '£' } as Record<string, string>)[region.toUpperCase()] || ''
      await sendFeishuMessage(automation.feishu, buildReportCard(report, 'zh-CN', currency))
      delivered.feishu = true
    } catch (error) {
      delivered.feishuError = error instanceof Error ? error.message : String(error)
    }
  }
  return delivered
}

let deps: Dependencies = {
  now: () => Date.now(),
  listShops: () => creatorHubRepo.listShops().map((shop) => ({ id: shop.id, name: shop.name, region: shop.region, loginState: shop.loginState, timezone: shop.timezone, shopId: shop.shopId })),
  createSession: (target) => new SellerSession(target, [], true),
  delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  markLogin: (shopKey, state) => {
    const shop = creatorHubRepo.getShop(shopKey)
    if (shop) creatorHubRepo.saveShop({ ...shop, loginState: state, lastVerifiedAt: Date.now(), updatedAt: Date.now() })
  },
  deliver: defaultDeliver,
  saveAdProductCost: async (item) => await (await import('../tiktok-gmv-max/workerClient')).gmvMaxWorkerClient.call('saveProductCost', [item]),
}

export function setSellerInventoryDependenciesForTest(next: Partial<Dependencies>) {
  deps = { ...deps, ...next }
}

const progress = new Map<string, SiSyncProgress>()

/**
 * Computed views (dashboards, reports, profit) are cached until the data changes. They run on the
 * main process, so recomputing them on every poll froze the whole app for up to a second.
 */
/** 数据没变时最多 5 分钟重算一次（云同步每分钟都会读经营看板） */
const VIEW_CACHE_MS = 5 * 60_000
/** 看板用到的表。商品管理写的表（商品、图片指纹、修改记录）不在里面：它们一直在写，别让看板跟着重算 */
const VIEW_TABLES = ['si_platform_skus', 'si_order_lines', 'si_compass', 'si_compass_fetch', 'si_shop_state', 'si_mappings', 'si_sku_settings', 'si_moves', 'si_settings', 'si_shop_daily', 'si_settlements', 'si_ad_links', 'si_shop_health', 'si_product_cards', 'si_product_card_fetch']
const viewCache = new Map<string, { version: string; value: unknown }>()
let viewCacheKey = ''
/** `tables`：这个结果只看哪几张表，别的表写了不用重算 */
function cached<T>(key: string, compute: () => T, tables = VIEW_TABLES): T {
  const shops = deps.listShops().map((shop) => `${shop.id},${shop.name},${shop.region},${shop.loginState},${shop.timezone}`).join(';')
  const current = `${repo.epoch()}|${zonedDate(deps.now(), DEFAULT_TZ)}|${Math.floor(deps.now() / VIEW_CACHE_MS)}|${profitSignalVersion()}|${shops}`
  if (current !== viewCacheKey) {
    viewCache.clear()
    viewCacheKey = current
  }
  const version = tableVersion(...tables)
  const hit = viewCache.get(key)
  if (hit?.version === version) return hit.value as T
  const value = compute()
  viewCache.set(key, { version, value })
  return value
}
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))
let schedulerTimer: ReturnType<typeof setInterval> | null = null
let reportRunning = false

function tzOf(shop: ShopRecord) {
  return shop.timezone || DEFAULT_TZ
}

function businessTimeZone(shops: ShopRecord[]) {
  return shops[0] ? tzOf(shops[0]) : DEFAULT_TZ
}

function requireShop(shopKey: string) {
  const shop = deps.listShops().find((item) => item.id === shopKey)
  if (!shop) throw new Error('SELLER_INVENTORY_SHOP_NOT_FOUND')
  return shop
}

function toShop(shop: ShopRecord): SiShop {
  return { shopKey: shop.id, name: shop.name, region: shop.region, loginState: shop.loginState, timezone: tzOf(shop), state: repo.getShopState(shop.id), platform: platformOf(shop) }
}

function sellerQuery(state: SiShopState, shop: ShopRecord) {
  return {
    ...(state.sellerId ? { oec_seller_id: state.sellerId, seller_id: state.sellerId } : {}),
    timezone_name: tzOf(shop),
  }
}

/** Offset of `timeZone` from UTC at instant `ms`. */
function tzOffsetMs(ms: number, timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms))
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value || 0)
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - Math.floor(ms / 1000) * 1000
  } catch {
    return 0
  }
}

/** Start of the shop-local day `date`, as an instant. */
export function dayStartMs(date: string, timeZone: string) {
  const utcMidnight = Date.parse(`${date}T00:00:00Z`)
  return utcMidnight - tzOffsetMs(utcMidnight, timeZone)
}

async function syncAccount(session: Pick<SellerSession, 'open' | 'api'>, shop: ShopRecord, state: SiShopState) {
  const json = await session.api({ method: 'POST', path: '/api/v1/seller/workbench/get_all_sellers', body: {} })
  const seller = parseSellerId(json, shop.region)
  if (!seller?.sellerId) throw new Error('SELLER_ACCOUNT_NOT_FOUND')
  state.sellerId = seller.sellerId
}

async function syncProducts(session: Pick<SellerSession, 'api'>, shop: ShopRecord, state: SiShopState, report: (detail: string) => void) {
  const platform = platformOf(shop)
  const now = deps.now()
  const context = { shop: { shopKey: shop.id, region: shop.region, timezone: tzOf(shop), sellerId: state.sellerId }, session, now, report, known: storeProductsRepo.skuReads(shop.id) }
  const { products, skus, partial, incomplete } = await shopPlatform(platform).readProducts(context)
  if (incomplete.length) {
    // 规格没读全的：上次读到的接着用，不当成删掉了
    const short = new Set(incomplete)
    const have = new Set(skus.map((sku) => sku.id))
    const kept = repo.listPlatformSkus([shop.id]).filter((sku) => short.has(sku.productId) && !have.has(sku.id))
    skus.push(...kept)
    for (const product of products) {
      if (short.has(product.productId)) product.skusAt = context.known.get(product.productId)?.at
      const extra = short.has(product.productId) ? kept.filter((sku) => sku.productId === product.productId) : []
      if (!extra.length) continue
      product.skus.push(...extra.map((sku) => ({ skuId: sku.skuId, code: sku.sellerSku, name: sku.skuName, price: sku.price, stock: Math.max(0, sku.stockAvailable) })))
      product.stock = product.skus.reduce((sum, sku) => sum + sku.stock, 0)
      const prices = product.skus.map((sku) => sku.price).filter((price): price is number => price !== undefined)
      if (prices.length) { product.priceMin = Math.min(...prices); product.priceMax = Math.max(...prices) }
    }
  }
  repo.upsertPlatformSkus(skus)
  repo.prunePlatformSkus(shop.id, new Set(skus.map((sku) => sku.id)))
  storeProductsRepo.replaceShop({ platform, shopKey: shop.id, products, now, keepDrafts: partial })
  // 商品库里以前存的 300×300 小图，拿到原图地址就在后台换掉；不耽误同步
  void import('../product-codes/clearImages').then(({ clearLibraryImages }) => clearLibraryImages()).catch((error) => console.warn('[seller-inventory] 小图没换成', String((error as Error)?.message || error).slice(0, 200)))
  state.productCount = products.filter((product) => product.status !== 'draft').length
  state.skuCount = skus.length
}

/** 列表接口只给第 1 张主图：其余的在同步最后慢慢补，一次补一部分，先补看的人多的 */
async function syncProductImages(session: Pick<SellerSession, 'api'>, shop: ShopRecord, state: SiShopState, automatic: boolean, report: (detail: string) => void) {
  const platform = platformOf(shop)
  const wanted = storeProductsRepo.missingImages(shop.id, automatic ? 8 : 20)
  const context = { shop: { shopKey: shop.id, region: shop.region, timezone: tzOf(shop), sellerId: state.sellerId }, session, now: deps.now() }
  let done = 0
  let failed = 0
  // 一个一个来：详情页、改商品也要读，别让它们排在几百张图后面
  await pool(wanted, 1, async (productId) => {
    // 连着失败说明接口有问题，别一直敲
    if (failed >= 8) return
    try {
      storeProductsRepo.saveImages(storeProductId(platform, shop.id, productId), await shopPlatform(platform).readImages(context, productId), deps.now())
      failed = 0
    } catch (error) {
      if (/SELLER_LOGIN_REQUIRED/.test(String((error as Error)?.message || error))) throw error
      failed += String((error as Error)?.message).includes(NEEDS_VERIFY) ? 8 : 1
    }
    done += 1
    report(`${done}/${wanted.length}`)
  })
}

async function syncOrders(session: Pick<SellerSession, 'api'>, shop: ShopRecord, state: SiShopState, settings: SiSettings, report: (detail: string) => void) {
  const timeZone = tzOf(shop)
  const today = zonedDate(deps.now(), timeZone)
  const initialFrom = shiftDate(today, -(Math.max(1, settings.orderWindowDays) - 1))
  // Continue from where the last sync stopped, re-reading the last 3 days (once a day the last week) for status changes.
  const lastCovered = state.ordersSyncedTo ? zonedDate(state.ordersSyncedTo, timeZone) : undefined
  const from = lastCovered ? shiftDate(lastCovered, -(state.ordersWeekReadOn === today ? ORDER_REFRESH_DAYS : ORDER_WEEK_DAYS)) : initialFrom
  const fromMs = dayStartMs(from, timeZone)
  let lines = 0
  const startedAt = deps.now()
  const fetchPage = async (page: number) => parseOrderPage(await session.api({
    method: 'POST',
    path: '/api/fulfillment/order/list',
    query: sellerQuery(state, shop),
    // Newest first; offset paging lets several pages load at once.
    body: { search_condition: { condition_list: {} }, offset: page * ORDER_PAGE_SIZE, count: ORDER_PAGE_SIZE, sort_info: '6', search_cursor: '', pagination_type: 0 },
  }), shop.id, timeZone)
  for (let page = 0; page < MAX_ORDER_PAGES; page += CONCURRENCY) {
    const batch = await pool(Array.from({ length: CONCURRENCY }, (_, index) => page + index), CONCURRENCY, fetchPage)
    let done = false
    for (const parsed of batch) {
      const kept = parsed.lines.filter((line) => line.createdAt >= fromMs)
      repo.upsertOrderLines(kept)
      lines += kept.length
      if (!parsed.orderCount || parsed.orderCount < ORDER_PAGE_SIZE || (parsed.oldestCreatedAt !== undefined && parsed.oldestCreatedAt < fromMs)) done = true
    }
    report(`${lines}`)
    if (done) break
    await deps.delay(API_DELAY_MS)
  }
  // Coverage is continuous from the first synced day: later syncs always overlap the previous one.
  if (!state.ordersFrom) state.ordersFrom = from
  state.ordersSyncedTo = startedAt
  state.ordersWeekReadOn = today
}

async function syncCompass(session: Pick<SellerSession, 'api'>, shop: ShopRecord, state: SiShopState, settings: SiSettings, report: (detail: string) => void) {
  const timeZone = tzOf(shop)
  const today = zonedDate(deps.now(), timeZone)
  const historyStart = shiftDate(today, -(Math.max(7, settings.historyDays) - 1))
  // Compass only fills the days before order coverage starts.
  const end = state.ordersFrom ? shiftDate(state.ordersFrom, -1) : shiftDate(today, -1)
  if (end < historyStart) return
  const fetched = repo.compassFetchedDates(shop.id)
  // A day is final once it was fetched at least two days after it ended.
  const missing = dateRange(historyStart, end).filter((date) => {
    const at = fetched.get(date)
    return !at || zonedDate(at, timeZone) < shiftDate(date, 2)
  }).reverse().slice(0, MAX_COMPASS_DAYS_PER_SYNC)
  let done = 0
  await pool(missing, CONCURRENCY, async (date) => {
    const rows = []
    for (let page = 0; page < 50; page += 1) {
      const json = await session.api({
        method: 'POST',
        path: '/api/v2/insights/seller/ttp/product/sku/list',
        query: { ...sellerQuery(state, shop), use_content_type_definition: '1' },
        headers: { 'x-tt-oec-region': shop.region.toUpperCase() },
        // The end date is exclusive: one day is [date, date + 1).
        body: { request: { time_descriptor: { start: date, end: shiftDate(date, 1) }, search: {}, filter: {}, list_control: { rules: [{ direction: 2, field: 'sku_gmv' }], pagination: { size: COMPASS_PAGE_SIZE, page } } } },
      })
      const pageRows = parseCompassPage(json, shop.id, date)
      rows.push(...pageRows)
      if (pageRows.length < COMPASS_PAGE_SIZE) break
    }
    repo.replaceCompassDay(shop.id, date, rows, deps.now())
    done += 1
    report(`${done}/${missing.length}`)
  })
}

/** Product card funnel per product per day (Data Compass is T+1, so it stops at yesterday). */
async function syncProductCards(session: Pick<SellerSession, 'api'>, shop: ShopRecord, state: SiShopState, settings: SiSettings, report: (detail: string) => void) {
  const timeZone = tzOf(shop)
  const now = deps.now()
  const today = zonedDate(now, timeZone)
  const start = shiftDate(today, -Math.min(90, Math.max(14, settings.historyDays)))
  const end = shiftDate(today, -1)
  const offsetSeconds = Math.round(tzOffsetMs(now, timeZone) / 1000)
  const fetched = repo.productCardFetchedDates(shop.id)
  // A day is final once it was fetched at least two days after it ended; newest first.
  const missing = dateRange(start, end).filter((date) => {
    const at = fetched.get(date)
    return !at || zonedDate(at, timeZone) < shiftDate(date, 2)
  }).reverse().slice(0, MAX_COMPASS_DAYS_PER_SYNC)
  let done = 0
  await pool(missing, CONCURRENCY, async (date) => {
    const rows: PcDay[] = []
    for (let page = 0; page < 30; page += 1) {
      const parsed = parseProductCardPage(await session.api({
        method: 'POST',
        path: '/api/v4/insights/seller/shop/product/card/list',
        query: { ...sellerQuery(state, shop), use_content_type_definition: '1' },
        headers: { 'x-tt-oec-region': shop.region.toUpperCase() },
        body: productCardBody(date, shiftDate(date, 1), offsetSeconds, page, PRODUCT_CARD_PAGE_SIZE),
      }), shop.id, date)
      rows.push(...parsed.rows)
      if (!parsed.hasMore || parsed.rows.length < PRODUCT_CARD_PAGE_SIZE) break
    }
    repo.replaceProductCardDay(shop.id, date, rows, deps.now())
    done += 1
    report(`${done}/${missing.length}`)
  })
}

/** Shop KPIs per day from Data Compass. Today and yesterday are real time and are re-read on every sync. */
async function syncShopDaily(session: Pick<SellerSession, 'api'>, shop: ShopRecord, state: SiShopState, settings: SiSettings, report: (detail: string) => void) {
  const timeZone = tzOf(shop)
  const now = deps.now()
  const today = zonedDate(now, timeZone)
  const start = shiftDate(today, -(Math.max(7, settings.historyDays) - 1))
  const fetched = repo.shopDayFetchedAt(shop.id)
  const offsetMinutes = Math.round(tzOffsetMs(now, timeZone) / 60_000)
  const readyDate = shiftDate(today, -2)
  // Newest first, so a long first sync shows the recent days early.
  const dates = dateRange(start, today).filter((date) => {
    const at = fetched.get(date)
    return !at || zonedDate(at, timeZone) < shiftDate(date, 2)
  }).reverse()
  const chunks: string[][] = []
  for (let index = 0; index < dates.length; index += SHOP_DAYS_PER_REQUEST) chunks.push(dates.slice(index, index + SHOP_DAYS_PER_REQUEST))
  let done = 0
  await pool(chunks, CONCURRENCY, async (chunk) => {
    const json = await session.api({
      method: 'POST',
      path: '/api/v2/insights/seller/unified/query/us_overview_stats',
      query: { ...sellerQuery(state, shop), use_content_type_definition: '1' },
      headers: { 'x-tt-oec-region': shop.region.toUpperCase() },
      body: shopStatsBodyMulti(chunk, readyDate, offsetMinutes),
    })
    const days = parseShopStatsMulti(json, shop.id, chunk, deps.now())
    if (days.length) repo.upsertShopDays(days)
    done += chunk.length
    report(`${done}/${dates.length}`)
  })
}

const CURRENCY_SYMBOL: Record<string, string> = { VN: '₫', TH: '฿', MY: 'RM', PH: '₱', ID: 'Rp', SG: 'S$', US: '$', GB: '£' }
function currencySymbol(region: string) {
  return CURRENCY_SYMBOL[String(region || '').toUpperCase()] || ''
}
const SETTLEMENT_PAGE = 200
const MAX_PENDING_PAGES = 30
const MAX_SETTLED_PAGES = 12
/** 几个店同时在读，每个店少开几路 */
const SETTLEMENT_CONCURRENCY = 2

/** Settlements: every pending record (they change), and settled ones until we reach what we already have. */
async function syncFinance(session: Pick<SellerSession, 'api'>, shop: ShopRecord, state: SiShopState, report: (detail: string) => void, reportGap: (date: string) => void) {
  const timeZone = tzOf(shop)
  const base = { ...sellerQuery(state, shop), no_need_sku_record: 'true', pagination_type: '1', terminal_type: '1', statement_version: '0', need_total_amount: 'false' }
  const reader = createSettlementReader(deps.delay)
  const read = (status: 'pending' | 'settled', query: Record<string, string>) => {
    return reader(async (from, size) => parseSettlementPage(await session.api({ method: 'GET', path: '/api/v1/pay/statement/order/list', query: { ...base, ...query, from: String(from), size: String(size) } }), shop.id, status, timeZone))
  }
  const pages = (range: ReturnType<typeof read>) => (page: number) => range(page * SETTLEMENT_PAGE, SETTLEMENT_PAGE)
  const readSettled = read('settled', { page_type: '6', settlement_status: '2' })
  const withUntil = (error: unknown) => {
    const settledAt = repo.latestSettledAt(shop.id)
    const message = error instanceof Error ? error.message : String(error)
    // 带上现在用的是哪天为止的结算单，提醒里要说（见 sellerSyncText）
    return settledAt ? new Error(`${message} | until=${zonedDate(settledAt, timeZone)}`) : error
  }
  // 待结算和已结算各读各的：一边读不到，另一边照样更新。没读全就不动以前存的
  let pendingCount = 0
  let problem: unknown
  try {
    pendingCount = await syncPendingSettlements(shop, pages(read('pending', { page_type: '10', settlement_status: '1' })), report)
  } catch (error) {
    // 登录过期、断网这些，接着读也是白读
    if (!settlementsBusy(error)) throw error
    problem = error
  }
  try {
    await syncSettledSettlements(pages(readSettled), pendingCount, report)
  } catch (error) {
    problem ??= error
  }
  if (problem) throw withUntil(problem)

  // 最新的都读到了，再补以前漏掉的
  try {
    await fillSettlementGaps({
      state,
      today: zonedDate(deps.now(), timeZone),
      dayOf: (settledAt) => zonedDate(settledAt, timeZone),
      countByDay: () => {
        const days = new Map<string, number>()
        for (const { at, count } of repo.settledTimes(shop.id)) days.set(zonedDate(at, timeZone), (days.get(zonedDate(at, timeZone)) || 0) + count)
        return days
      },
      read: (from) => readSettled(from, GAP_PAGE),
      save: (records) => repo.upsertSettled(records),
      saveState: () => void repo.saveShopState(state),
      report: reportGap,
      pause: () => deps.delay(API_DELAY_MS),
    })
  } catch (error) {
    // 要登录、要拖滑块：照常停下来说。平台忙、断网：最新的已经有了，下次同步接着补
    if (/SELLER_LOGIN_REQUIRED/.test(String((error as Error)?.message)) || String((error as Error)?.message).includes(NEEDS_VERIFY)) throw withUntil(error)
    console.warn('[seller-inventory] 漏掉的结算单这次没补完，下次接着补', { shopKey: shop.id, message: String((error as Error)?.message || error) })
  }
}

type ReadSettlementPage = (page: number) => Promise<{ records: SiSettlement[]; count: number; total: number }>

async function syncPendingSettlements(shop: ShopRecord, fetchPending: ReadSettlementPage, report: (detail: string) => void) {
  const first = await fetchPending(0)
  const pageCount = Math.min(MAX_PENDING_PAGES, Math.max(1, Math.ceil((first.total || first.count) / SETTLEMENT_PAGE)))
  const rest = await pool(Array.from({ length: pageCount - 1 }, (_, index) => index + 1), SETTLEMENT_CONCURRENCY, fetchPending)
  const pending = [first, ...rest].flatMap((page) => page.records)
  report(`${pending.length}`)
  repo.replacePendingSettlements(shop.id, pending)
  return pending.length
}

/** Settled, newest first, a batch of pages at a time; stop once a batch is mostly records we already have. */
async function syncSettledSettlements(fetchSettled: ReadSettlementPage, pendingCount: number, report: (detail: string) => void) {
  // 先读第一页看总共多少：小店不去要根本没有的后几页
  const first = await fetchSettled(0)
  const pages = Math.min(MAX_SETTLED_PAGES, first.total ? Math.ceil(first.total / SETTLEMENT_PAGE) : MAX_SETTLED_PAGES)
  for (let page = 0; page < pages; page += CONCURRENCY) {
    const batch = await pool(Array.from({ length: Math.min(CONCURRENCY, pages - page) }, (_, index) => page + index), SETTLEMENT_CONCURRENCY, async (index) => (index ? await fetchSettled(index) : first))
    const records = batch.flatMap((parsed) => parsed.records)
    const known = repo.knownSettlementIds(records.map((record) => record.id))
    repo.upsertSettled(records)
    report(`${pendingCount} + ${Math.min(pages, page + CONCURRENCY) * SETTLEMENT_PAGE}`)
    if (batch.some((parsed) => parsed.count < SETTLEMENT_PAGE) || known.size >= records.length * 0.9) break
  }
}

/** Suggests the GMV Max store of a shop: same id as the seller account or shop, or the same name. */
function suggestStore(shop: ShopRecord, stores: GmvStoreOption[]) {
  const state = repo.getShopState(shop.id)
  const shopId = (deps.listShops().find((item) => item.id === shop.id) as ShopRecord & { shopId?: string })?.shopId
  const byId = stores.filter((store) => store.storeId === state.sellerId || (shopId && store.storeId === shopId))
  if (byId.length === 1) return byId[0]
  const name = shop.name.trim().toLowerCase()
  const byName = stores.filter((store) => store.storeName.trim().toLowerCase() === name)
  return byName.length === 1 ? byName[0] : undefined
}

/** 用户选过就用选的；没选过的按店铺编号自动对上 */
function profitShop(shop: ShopRecord, stores: GmvStoreOption[]): ProfitShop {
  const link = repo.getAdLink(shop.id)
  const store = link ? stores.find((item) => item.storeId === link.storeId) : suggestStore(shop, stores)
  // rate 1 是「同币种」的默认值，币种不一样时不能当汇率用
  const sameCurrency = !store?.currency || store.currency === regionCurrency(shop.region)
  return { shopKey: shop.id, name: shop.name, region: shop.region, timezone: tzOf(shop), store, rate: link && (sameCurrency || link.rate !== 1) ? link.rate : undefined }
}

let profitFailedAt = 0

async function syncHealth(session: Pick<SellerSession, 'api'>, shop: ShopRecord, state: SiShopState) {
  const query = sellerQuery(state, shop)
  const [homeTask, performance, violation] = [
    await session.api({ method: 'GET', path: '/api/v1/seller/home_task/get', query }),
    await session.api({ method: 'GET', path: '/api/v1/seller/growth_center/performance/list', query }),
    await session.api({ method: 'GET', path: '/api/v1/seller/growth_center/violation/overview/get', query }),
  ]
  repo.saveShopHealth(parseShopHealth({ homeTask, performance, violation }, shop.id, deps.now()))
}

/** 几家店一起算时，币种不一样的店先把金额换成人民币（同一个币种原样相加） */
function dailyRows(shops: ShopRecord[], today: string, settings: SiSettings): SiDailyRow[] {
  const money = shopMoneyPlan(shops)
  return shops.flatMap((shop) => {
    const rows = cached(dailyKey(shop, today, settings), () => dailyParts(shop, today, settings).flatMap((read) => read()), DAILY_TABLES)
    const factor = money.shopFactor(shop.id)
    return factor === 1 ? rows : rows.map((row) => ({ ...row, amount: row.amount * factor }))
  })
}

const DAILY_TABLES = ['si_order_lines', 'si_compass']
const dailyKey = (shop: ShopRecord, today: string, settings: SiSettings) => `daily|${shop.id}|${today}|${settings.historyDays}|${repo.getShopState(shop.id).ordersFrom || ''}`
/** 一次读几天的订单：一家店几万行，一口气读完主线程会顿一下 */
const DAILY_STEP = 4

/** 每天每个 SKU 的销量，分成几段读；按天汇总的，分段和一次读完结果一样 */
function dailyParts(shop: ShopRecord, today: string, settings: SiSettings): Array<() => SiDailyRow[]> {
  const historyStart = shiftDate(today, -(Math.max(7, settings.historyDays) - 1))
  const { ordersFrom } = repo.getShopState(shop.id)
  const parts = [() => repo.dailyFromCompass(shop.id, historyStart, ordersFrom || shiftDate(today, 1))]
  if (!ordersFrom) return parts
  for (let from = ordersFrom > historyStart ? ordersFrom : historyStart; ; from = shiftDate(from, DAILY_STEP)) {
    const next = shiftDate(from, DAILY_STEP)
    const start = from
    if (next > today) { parts.push(() => repo.dailyFromOrders(shop.id, start)); return parts }
    parts.push(() => repo.dailyFromOrders(shop.id, start, next))
  }
}

/** 先一段一段读好放进缓存，中间让出主线程；读的时候数据变了就不用这份 */
async function warmDaily(shop: ShopRecord, today: string) {
  const settings = repo.getSettings()
  const key = dailyKey(shop, today, settings)
  const version = tableVersion(...DAILY_TABLES)
  if (viewCache.get(key)?.version === version) return
  const rows: SiDailyRow[] = []
  for (const read of dailyParts(shop, today, settings)) {
    await breathe()
    rows.push(...read())
  }
  if (tableVersion(...DAILY_TABLES) === version) cached(key, () => rows, DAILY_TABLES)
}

function unitsByDateForCode(code: string, today: string) {
  const shops = deps.listShops()
  const dashboard = buildDashboard({
    today,
    days: repo.getSettings().historyDays,
    shops: shops.map(toShop),
    platformSkus: repo.listPlatformSkus(),
    daily: dailyRows(shops, today, repo.getSettings()),
    mappings: repo.listMappings(),
    moves: [],
    skuSettings: [],
    settings: repo.getSettings(),
  })
  const cells = dashboard.matrix[code] || {}
  return new Map(Object.entries(cells).map(([date, cell]) => [date, cell.units]))
}

const RESTOCK_ORDER: PcRestock[] = ['urgent', 'soon', 'ok', 'unknown']
const RESTOCK_BY_RISK: Record<string, PcRestock> = { out: 'urgent', urgent: 'urgent', reorder: 'soon', healthy: 'ok', overstock: 'ok', unknown: 'unknown' }

type PcDaily = PcProduct['daily'][number]

function buildProductCards(input?: { days?: number; shopKey?: string }): PcOverview {
  const span = Math.min(90, Math.max(1, Math.trunc(Number(input?.days) || 7)))
  const allShops = deps.listShops()
  const shops = input?.shopKey ? allShops.filter((shop) => shop.id === input.shopKey) : allShops
  const money = shopMoneyPlan(shops)
  // Data Compass is T+1: the period ends with yesterday, a complete day.
  const end = shiftDate(zonedDate(deps.now(), businessTimeZone(allShops)), -1)
  const start = shiftDate(end, -(span - 1))
  const prevStart = shiftDate(start, -span)
  const dates = dateRange(start, end)
  const totals = emptyTotals()
  const prevTotals = emptyTotals()
  const dailyTotals = new Map<string, PcDaily>(dates.map((date) => [date, { date, viewers: 0, clickUsers: 0, cartUsers: 0, buyers: 0, gmv: 0 }]))
  const products: PcProduct[] = []
  const resolve = makeCodeResolver(repo.listMappings())
  const items = new Map(sellerInventoryService.getDashboard({ days: 30 }).items.map((item) => [item.key, item]))
  let lastFetchedAt = 0
  let stored = 0
  for (const record of shops) {
    const fetchedDates = repo.productCardFetchedDates(record.id)
    for (const at of fetchedDates.values()) lastFetchedAt = Math.max(lastFetchedAt, at)
    // A product only counts as new when it first showed up after the stored history began.
    const historyStart = [...fetchedDates.keys()].sort()[0] || end
    const factor = money.shopFactor(record.id)
    const rows = factor === 1 ? repo.listProductCardDays(record.id, prevStart, end) : repo.listProductCardDays(record.id, prevStart, end).map((row) => ({ ...row, gmv: row.gmv * factor }))
    stored += rows.length
    const firstSeen = repo.productCardFirstSeen(record.id)
    // Product -> unified SKU codes of its variants (seller SKU, or the manual mapping).
    const codesByProduct = new Map<string, Set<string>>()
    for (const sku of repo.listPlatformSkus([record.id])) {
      const { key, mapped } = resolve(record.id, sku.skuId, sku.sellerSku)
      if (!mapped) continue
      const set = codesByProduct.get(sku.productId) || new Set<string>()
      set.add(key)
      codesByProduct.set(sku.productId, set)
    }
    type Entry = { current: PcTotals; previous: PcTotals; name: string; image?: string; lastDate: string; days: Map<string, PcDay> }
    const byProduct = new Map<string, Entry>()
    const shopTotals = emptyTotals()
    for (const row of rows) {
      const entry: Entry = byProduct.get(row.productId) || { current: emptyTotals(), previous: emptyTotals(), name: row.name, image: row.image, lastDate: '', days: new Map<string, PcDay>() }
      if (row.date >= entry.lastDate) {
        entry.lastDate = row.date
        entry.name = row.name || entry.name
        entry.image = row.image || entry.image
      }
      if (row.date >= start) {
        addTotals(entry.current, row)
        addTotals(shopTotals, row)
        entry.days.set(row.date, row)
        const day = dailyTotals.get(row.date)
        if (day) {
          day.viewers += row.viewers
          day.clickUsers += row.clickUsers
          day.cartUsers += row.cartUsers
          day.buyers += row.buyers
          day.gmv += row.gmv
        }
      } else {
        addTotals(entry.previous, row)
        addTotals(prevTotals, row)
      }
      byProduct.set(row.productId, entry)
    }
    addTotals(totals, shopTotals)
    const shopRates = ratesOf(shopTotals)
    for (const [productId, entry] of byProduct) {
      if (!entry.current.viewers && !entry.current.buyers) continue
      const codes = [...(codesByProduct.get(productId) || [])].sort()
      const linked = codes.map((code) => items.get(code)).filter((item): item is NonNullable<typeof item> => Boolean(item))
      const withStock = linked.filter((item) => item.stock !== undefined)
      const daysLeft = linked.map((item) => item.daysLeft).filter((value): value is number => value !== undefined)
      const restock = linked.map((item) => RESTOCK_BY_RISK[item.risk] || 'unknown').sort((a, b) => RESTOCK_ORDER.indexOf(a) - RESTOCK_ORDER.indexOf(b))[0] || 'unknown'
      const { verdict, ctrIndex, clickToPayIndex } = classifyProduct(entry.current, shopRates)
      const first = firstSeen.get(productId)
      products.push({
        key: `${record.id}:${productId}`,
        shopKey: record.id,
        shopName: record.name,
        productId,
        name: entry.name,
        image: entry.image,
        codes,
        totals: entry.current,
        rates: ratesOf(entry.current),
        prevTotals: entry.previous,
        prevRates: ratesOf(entry.previous),
        viewersChange: entry.previous.viewers ? (entry.current.viewers - entry.previous.viewers) / entry.previous.viewers : undefined,
        gmvChange: entry.previous.gmv ? (entry.current.gmv - entry.previous.gmv) / entry.previous.gmv : undefined,
        ctrIndex,
        clickToPayIndex,
        verdict,
        firstSeen: first,
        isNew: Boolean(first && first > historyStart && first >= shiftDate(end, -(PC_NEW_DAYS - 1))),
        stock: withStock.length ? withStock.reduce((sum, item) => sum + (item.stock || 0), 0) : undefined,
        daysLeft: daysLeft.length ? Math.min(...daysLeft) : undefined,
        restock,
        suggestQty: linked.reduce((sum, item) => sum + (item.suggestQty || 0), 0),
        daily: dates.map((date) => {
          const day = entry.days.get(date)
          return { date, viewers: day?.viewers || 0, clickUsers: day?.clickUsers || 0, cartUsers: day?.cartUsers || 0, buyers: day?.buyers || 0, gmv: day?.gmv || 0 }
        }),
      })
    }
  }
  products.sort((a, b) => b.totals.gmv - a.totals.gmv || b.totals.viewers - a.totals.viewers)
  const counts = Object.fromEntries(PC_VERDICTS.map((verdict) => [verdict, 0])) as PcOverview['counts']
  for (const product of products) counts[product.verdict] += 1
  return {
    start,
    end,
    days: span,
    shops: shops.map((shop) => ({ shopKey: shop.id, name: shop.name, region: shop.region })),
    totals,
    rates: ratesOf(totals),
    prevTotals,
    prevRates: ratesOf(prevTotals),
    daily: [...dailyTotals.values()],
    products,
    counts,
    restockCount: products.filter((product) => (product.verdict === 'winner' || product.verdict === 'potential') && (product.restock === 'urgent' || product.restock === 'soon')).length,
    newCount: products.filter((product) => product.isNew).length,
    lastFetchedAt: lastFetchedAt || undefined,
    empty: stored === 0,
    currency: money.currency,
  }
}

export type ShopSales = {
  currency: string
  gmv: number
  previousGmv: number | null
  orders: number
  previousOrders: number | null
  creatorGmv: number
  previousCreatorGmv: number | null
  /** 这段时间一天数据都没有的店 */
  missingShops: string[]
  /** 有数的店里，缺得最多的缺了几天 */
  missingDays: number
}

export const sellerInventoryService = {
  listShops(): SiShop[] {
    return deps.listShops().map(toShop)
  },

  getDashboard(input?: { days?: number; shopKey?: string }) {
    return cached(`dashboard|${input?.shopKey || ''}|${input?.days || 30}`, () => {
      const allShops = deps.listShops()
      const shops = input?.shopKey ? allShops.filter((shop) => shop.id === input.shopKey) : allShops
      const settings = repo.getSettings()
      const today = zonedDate(deps.now(), businessTimeZone(allShops))
      const currency = shopMoneyPlan(shops).currency
      const board = buildDashboard({
        today,
        days: Math.min(settings.historyDays, Math.max(7, Math.trunc(Number(input?.days) || 30))),
        shops: shops.map(toShop),
        platformSkus: repo.listPlatformSkus(shops.map((shop) => shop.id)),
        daily: dailyRows(shops, today, settings),
        mappings: repo.listMappings(),
        moves: repo.listMoves(),
        skuSettings: repo.listSkuSettings(),
        settings,
        oneShop: shops.length < allShops.length,
      })
      return { ...board, currency }
    })
  },

  /**
   * 经营数据总览用：全店成交（店铺后台的数，直播、视频、商品卡都在里面），到昨天为止的 `days` 天。
   * 达人那部分是同一份数据里的达人直播 + 达人视频，所以一定是总成交的一部分。
   * 上一期只比本期有数的那几天；对应的天缺了就不比，不把缺数看成下滑。
   */
  getShopSales(days: number): ShopSales | null {
    const shops = deps.listShops()
    if (!shops.length) return null
    const money = shopMoneyPlan(shops)
    const result: ShopSales = { currency: money.currency, gmv: 0, previousGmv: 0, orders: 0, previousOrders: 0, creatorGmv: 0, previousCreatorGmv: 0, missingShops: [], missingDays: 0 }
    let comparable = true
    for (const shop of shops) {
      const today = zonedDate(deps.now(), tzOf(shop))
      const from = shiftDate(today, -days)
      const rows = repo.listShopDays(shop.id, shiftDate(from, -days), shiftDate(today, -1))
      const current = rows.filter((row) => row.date >= from)
      if (!current.length) { result.missingShops.push(shop.name); continue }
      result.missingDays = Math.max(result.missingDays, days - current.length)
      const wanted = new Set(current.map((row) => shiftDate(row.date, -days)))
      const before = rows.filter((row) => row.date < from && wanted.has(row.date))
      if (before.length < current.length) comparable = false
      const now = sumShopDays(current)
      const past = sumShopDays(before)
      const factor = money.shopFactor(shop.id)
      result.gmv += now.gmv * factor
      result.orders += now.orders
      result.creatorGmv += (now.affiliateLiveGmv + now.affiliateVideoGmv) * factor
      result.previousGmv = (result.previousGmv || 0) + past.gmv * factor
      result.previousOrders = (result.previousOrders || 0) + past.orders
      result.previousCreatorGmv = (result.previousCreatorGmv || 0) + (past.affiliateLiveGmv + past.affiliateVideoGmv) * factor
    }
    if (result.missingShops.length === shops.length) return null
    if (!comparable) result.previousGmv = result.previousOrders = result.previousCreatorGmv = null
    return result
  },

  /** 总览的断货提醒：和「库存补货」页的「今天要处理」是同一批 */
  async getStockAlerts(): Promise<Array<{ sku: string; risk: string; daysToStockout?: number; averageDaily: number }>> {
    const shops = deps.listShops()
    const today = zonedDate(deps.now(), businessTimeZone(shops))
    await repo.warmPlatformSkus(breathe)
    for (const shop of shops) await warmDaily(shop, today)
    return this.getDashboard({ days: 30 }).items
      .filter((item) => (item.risk === 'out' && item.units7 > 0) || item.risk === 'urgent' || item.risk === 'reorder')
      .map((item) => ({ sku: item.key, risk: item.risk === 'out' ? 'out_of_stock' : 'reorder', daysToStockout: item.daysLeft ?? undefined, averageDaily: item.units7 / 7 }))
  },

  /** Dashboards grouped by the given SKU -> code map (style codes): all shops together, and each shop. */
  getCodeDashboards(mappings: Map<string, string>): { all: SiDashboard; byShop: Map<string, SiDashboard> } {
    const allShops = deps.listShops()
    const settings = repo.getSettings()
    const today = zonedDate(deps.now(), businessTimeZone(allShops))
    const build = (shops: ShopRecord[]): SiDashboard => ({
      ...buildDashboard({
        today,
        days: Math.min(settings.historyDays, 31),
        shops: shops.map(toShop),
        platformSkus: repo.listPlatformSkus(shops.map((shop) => shop.id)),
        daily: dailyRows(shops, today, settings),
        mappings,
        moves: repo.listMoves(),
        skuSettings: repo.listSkuSettings(),
        settings,
        oneShop: shops.length < allShops.length,
      }),
      currency: shopMoneyPlan(shops).currency,
    })
    return { all: build(allShops), byShop: new Map(allShops.map((shop) => [shop.id, build([shop])])) }
  },

  /** 店铺 page: one card per shop with today, yesterday, 7-day trend and alerts. */
  getShopsOverview(): ShopsOverview {
    return cached('overview', () => {
      const shops = deps.listShops()
      const today = zonedDate(deps.now(), businessTimeZone(shops))
      const cards: ShopCard[] = shops.map((record) => {
        const shop = toShop(record)
        const shopToday = zonedDate(deps.now(), tzOf(record))
        const days = repo.listShopDays(record.id, shiftDate(shopToday, -14), shopToday)
        const byDate = new Map(days.map((day) => [day.date, day]))
        // Complete days only, so the change compares like with like.
        const gmv7 = sumShopDays(days.filter((day) => day.date >= shiftDate(shopToday, -7) && day.date < shopToday)).gmv
        const gmvPrev7 = sumShopDays(days.filter((day) => day.date >= shiftDate(shopToday, -14) && day.date < shiftDate(shopToday, -7))).gmv
        const shopDashboard = this.getDashboard({ shopKey: record.id, days: 30 })
        const stock = shopDashboard.kpi
        const health = repo.getShopHealth(record.id)
        const profit = this.profitSignal(record.id)
        const analysis = analyzeShop({ shopKey: record.id, today: shopToday, days, skus: shopDashboard.items, health, profit, currency: currencySymbol(record.region) })
        const alerts: ShopCard['alerts'] = []
        if (record.loginState === 'expired' || String(shop.state.lastSyncError || '').includes('LOGIN')) alerts.push({ kind: 'login' })
        else if (shop.state.lastSyncError) alerts.push({ kind: 'syncFailed' })
        if (!days.length) alerts.push({ kind: 'noData' })
        // Today is still running, so the drop check compares the last 7 full days with the 7 before.
        const last7 = sumShopDays(days.filter((day) => day.date >= shiftDate(shopToday, -7) && day.date < shopToday)).gmv
        const before7 = sumShopDays(days.filter((day) => day.date >= shiftDate(shopToday, -14) && day.date < shiftDate(shopToday, -7))).gmv
        if (before7 > 0 && last7 < before7 * 0.8) alerts.push({ kind: 'gmvDrop', value: (last7 - before7) / before7 })
        if (stock.outCount + stock.reorderCount > 0) alerts.push({ kind: 'stock', value: stock.outCount + stock.reorderCount })
        if (health?.todo.urgentToShip) alerts.push({ kind: 'urgentShip', value: health.todo.urgentToShip })
        const failing = analysis.findings.filter((item) => item.key === 'healthFail').length
        if (failing) alerts.push({ kind: 'health', value: failing })
        return {
          shop,
          today: byDate.get(shopToday),
          yesterday: byDate.get(shiftDate(shopToday, -1)),
          gmv7,
          gmvPrev7,
          spark: dateRange(shiftDate(shopToday, -13), shopToday).map((date) => ({ date, gmv: byDate.get(date)?.gmv || 0 })),
          outOfStock: stock.outCount,
          reorder: stock.reorderCount,
          alerts,
          profit7: profit?.profit7,
          margin7: profit?.margin7,
          profitPartial: profit?.partial || undefined,
          topFinding: analysis.findings.find((item) => item.level === 'error' || item.level === 'warning') || analysis.findings.find((item) => item.level === 'growth'),
        }
      })
      // 合计：店铺同一个币种就原样相加，混了币种先换成人民币
      const money = shopMoneyPlan(shops)
      const total = { todayGmv: 0, todayOrders: 0, todayVisitors: 0, yesterdayGmv: 0, gmv7: 0, gmvPrev7: 0, currency: money.currency }
      for (const card of cards) {
        const factor = money.shopFactor(card.shop.shopKey)
        total.todayGmv += (card.today?.gmv || 0) * factor
        total.todayOrders += card.today?.orders || 0
        total.todayVisitors += card.today?.visitors || 0
        total.yesterdayGmv += (card.yesterday?.gmv || 0) * factor
        total.gmv7 += card.gmv7 * factor
        total.gmvPrev7 += card.gmvPrev7 * factor
      }
      return { today, cards, total, syncing: this.isSyncing() }
    })
  },

  /**
   * 给页面用：一家店一家店地算，中间让出主线程，同步期间反复刷新也不会让整个软件顿一下。
   * 算好的每一块都进缓存，最后拼总览时不用再算。
   */
  async loadShopsOverview(): Promise<ShopsOverview> {
    // 盈利在后台线程算，和看板同时进行。昨天的已经有了就不等，算出新数页面自己会再刷新一次
    const profit = this.refreshProfitSignals()
    const known = deps.listShops().every((shop) => this.profitSignal(shop.id))
    await repo.warmPlatformSkus(breathe)
    const today = zonedDate(deps.now(), businessTimeZone(deps.listShops()))
    for (const shop of deps.listShops()) {
      await warmDaily(shop, today)
      await breathe()
      this.getDashboard({ shopKey: shop.id, days: 30 })
    }
    if (known) await breathe()
    else await profit
    return this.getShopsOverview()
  },

  /** One shop's daily metrics over `days`, the same span before it, and its best SKUs. */
  getShopReport(input: { shopKey: string; days?: number }): ShopReport {
    return cached(`report|${input?.shopKey}|${input?.days || 30}`, () => {
      const record = requireShop(String(input?.shopKey || ''))
      const span = Math.min(365, Math.max(7, Math.trunc(Number(input?.days) || 30)))
      const today = zonedDate(deps.now(), tzOf(record))
      const start = shiftDate(today, -(span - 1))
      const prevStart = shiftDate(start, -span)
      const days = repo.listShopDays(record.id, start, today)
      const previous = repo.listShopDays(record.id, prevStart, shiftDate(start, -1))
      const dashboard = this.getDashboard({ shopKey: record.id, days: Math.min(span, 90) })
      const health = repo.getShopHealth(record.id)
      // Analysis always looks at yesterday and the last two weeks, whatever range the page shows.
      const recent = repo.listShopDays(record.id, shiftDate(today, -15), today)
      return {
        shop: toShop(record),
        today,
        start,
        end: today,
        days,
        previous,
        // Period totals stop at yesterday; today has its own "so far" strip on the page.
        totals: sumShopDays(days.filter((day) => day.date < today)),
        previousTotals: sumShopDays(previous.filter((day) => day.date < shiftDate(start, -1))),
        topSkus: [...dashboard.items].sort((a, b) => b.amount7 - a.amount7).slice(0, 15),
        outOfStock: dashboard.kpi.outCount,
        reorder: dashboard.kpi.reorderCount,
        analysis: analyzeShop({ shopKey: record.id, today, days: recent, skus: dashboard.items, health, profit: this.profitSignal(record.id), currency: currencySymbol(record.region) }),
        health,
      }
    })
  },

  /** 商品分析: product card funnel per product over the last `days` complete days, with a verdict each. */
  getProductCards(input?: { days?: number; shopKey?: string }): PcOverview {
    return cached(`productCards|${input?.shopKey || ''}|${input?.days || 7}`, () => buildProductCards(input))
  },

  analyzeShop(shopKey: string): ShopAnalysis {
    return cached(`analysis|${shopKey}`, () => {
      const record = requireShop(shopKey)
      const today = zonedDate(deps.now(), tzOf(record))
      const dashboard = this.getDashboard({ shopKey, days: 30 })
      return analyzeShop({ shopKey, today, days: repo.listShopDays(shopKey, shiftDate(today, -15), today), skus: dashboard.items, health: repo.getShopHealth(shopKey), profit: this.profitSignal(shopKey), currency: currencySymbol(record.region) })
    })
  },

  /** 近 7 天真实盈利，给店铺卡片、分析、早报、手机同步读；还没算到昨天就先没有，后台去算 */
  profitSignal(shopKey: string) {
    const signal = savedProfitSignal(shopKey, zonedDate(deps.now(), businessTimeZone(deps.listShops())))
    if (!signal) void this.refreshProfitSignals()
    return signal
  },

  /** 重算近 7 天的真实盈利并存下来；算不出来不影响别的数 */
  async refreshProfitSignals() {
    if (!deps.listShops().length || (profitFailedAt && deps.now() - profitFailedAt < 60_000)) return
    try {
      await this.getRealProfit({ period: '7d' })
      profitFailedAt = 0
    } catch (error) {
      profitFailedAt = deps.now()
      console.warn('[seller-inventory] real profit unavailable', error instanceof Error ? error.message : error)
    }
  },

  /** 真实盈利：所有店合计 + 每家店；给了 shopKey 就只看那一家（同一份账切出来的，和合计对得上） */
  async getRealProfit(input?: { period?: unknown; shopKey?: string }): Promise<RealProfitView> {
    if (input?.shopKey) requireShop(input.shopKey)
    const stores = gmvAds.listStores()
    const period = cleanPeriod(input?.period)
    const shops = deps.listShops().map((shop) => profitShop(shop, stores))
    const view = await loadRealProfit({ shops, stores, period, now: deps.now(), only: input?.shopKey })
    if (period === '7d' && !input?.shopKey) saveProfitSignals(view)
    return view
  },

  /** 从真实盈利里填缺的进价：有款号的填到款号（各店共用），没有的填到投放的商品成本，投放没有这个商品就填到达人中心的商品成本 */
  async saveMissingCost(input: { shopKey: string; code?: string; productId?: string; name?: string; cost: number }) {
    const record = requireShop(String(input?.shopKey || ''))
    const cost = Number(input?.cost)
    if (!Number.isFinite(cost) || cost <= 0) throw new Error('SHOP_PROFIT_COST_INVALID')
    const code = normalizeCode(input.code)
    if (code && !code.startsWith('#')) {
      this.saveSkuSettings({ code, cost })
      return { savedTo: 'sku' as const }
    }
    const productId = String(input.productId || '')
    if (!productId) throw new Error('SHOP_PROFIT_PRODUCT_UNKNOWN')
    const store = profitShop(record, gmvAds.listStores()).store
    const current = store ? gmvAds.productCost(store.storeId, productId) : undefined
    // 投放按广告账户的币种记；和店铺币种一样才能直接填进去
    if (current && normalizeCurrency(current.currency || store!.currency || regionCurrency(record.region)) === regionCurrency(record.region)) {
      await deps.saveAdProductCost({ ...current, purchaseCost: String(cost) })
      return { savedTo: 'ads' as const }
    }
    creatorHubRepo.saveCost({ ...(creatorHubRepo.listCosts(record.id).find((item) => item.id === costKey(record.id, productId)) || { shippingCost: 0, shippingUnknown: true }), id: costKey(record.id, productId), shopId: record.id, productId, productTitle: String(input.name || '').trim() || undefined, unitCost: cost, updatedAt: deps.now() })
    costEdited({ productIds: [productId] })
    return { savedTo: 'creator' as const }
  },

  /** 平台扣费占成交的比例（只从结算单学）；结算太少就没有 */
  feeRate(shopKey: string) {
    return cached(`feeRate|${shopKey}`, () => {
      const record = requireShop(shopKey)
      return learnFeeRate(repo.listSettlements(record.id, shiftDate(zonedDate(deps.now(), tzOf(record)), -45))).rate
    }, ['si_settlements'])
  },

  /** 这家店的广告费算哪个投放店 */
  getAdLink(input: { shopKey: string }): ShopAdSetting {
    const record = requireShop(String(input?.shopKey || ''))
    const stores = gmvAds.listStores()
    const suggested = suggestStore(record, stores)
    const saved = repo.getAdLink(record.id)
    const link = saved || (suggested ? { shopKey: record.id, storeId: suggested.storeId, rate: 1, adCurrency: suggested.currency, updatedAt: 0 } : undefined)
    return { adLink: link, automatic: !saved, adStores: stores.map((store) => ({ ...store, suggested: store.storeId === suggested?.storeId })) }
  },

  setAdLink(input: { shopKey: string; storeId?: string; rate?: number }) {
    const record = requireShop(String(input?.shopKey || ''))
    if (!input?.storeId) {
      repo.saveAdLink(null, record.id)
      return { ok: true as const }
    }
    const store = gmvAds.listStores().find((item) => item.storeId === input.storeId)
    if (!store) throw new Error('SELLER_INVENTORY_AD_STORE_NOT_FOUND')
    const rate = Number(input.rate)
    const link: ShopAdLink = { shopKey: record.id, storeId: store.storeId, rate: Number.isFinite(rate) && rate > 0 ? rate : 1, adCurrency: store.currency, updatedAt: deps.now() }
    repo.saveAdLink(link, record.id)
    return { ok: true as const }
  },

  /** Phone summary (经营数据 → 店铺): today, yesterday, 7-day profit and the top findings, in Chinese. */
  businessDigest(): BusinessShops {
    return cached('digest', () => {
      const overview = this.getShopsOverview()
      const SYMBOL: Record<string, string> = { VN: '₫', TH: '฿', MY: 'RM', PH: '₱', ID: 'Rp', SG: 'S$', US: '$', GB: '£' }
      return {
        shops: overview.cards.map((card) => {
          const analysis = this.analyzeShop(card.shop.shopKey)
          return {
            shopKey: card.shop.shopKey,
            name: card.shop.name,
            region: card.shop.region,
            currency: SYMBOL[card.shop.region.toUpperCase()] || '',
            lastSyncAt: card.shop.state.lastSyncAt,
            loginExpired: card.alerts.some((alert) => alert.kind === 'login'),
            today: card.today ? { gmv: card.today.gmv, orders: card.today.orders, visitors: card.today.visitors, conversion: card.today.conversion } : undefined,
            yesterdayGmv: card.yesterday?.gmv,
            gmvChangeDay: analysis.gmvChangeDay,
            gmv7: card.gmv7,
            gmvChange7: card.gmvPrev7 ? (card.gmv7 - card.gmvPrev7) / card.gmvPrev7 : undefined,
            profit7: card.profit7,
            margin7: card.margin7,
            profitPartial: card.profitPartial,
            healthFailing: card.alerts.find((alert) => alert.kind === 'health')?.value || 0,
            urgentShip: card.alerts.find((alert) => alert.kind === 'urgentShip')?.value || 0,
            findings: analysis.findings.slice(0, 6).map((finding) => ({ level: finding.level, text: findingText(finding, 'zh-CN'), action: actionText(finding, 'zh-CN') || undefined })),
          }
        }),
      }
    })
  },

  /** Builds the morning report for every shop and delivers it (desktop + Feishu, per settings). */
  async generateReport(input?: { deliver?: boolean }): Promise<MorningReport> {
    const shops = deps.listShops()
    const settings = repo.getReportSettings()
    await this.refreshProfitSignals()
    const report: MorningReport = {
      id: randomUUID(),
      date: zonedDate(deps.now(), businessTimeZone(shops)),
      createdAt: deps.now(),
      shops: shops.map((shop) => ({ shopKey: shop.id, name: shop.name, region: shop.region, analysis: this.analyzeShop(shop.id) })),
      delivered: {},
    }
    if (input?.deliver !== false) report.delivered = await deps.deliver(report, settings)
    return repo.saveReport(report)
  },

  listReports() {
    return repo.listReports()
  },

  getReportSettings() {
    return repo.getReportSettings()
  },

  saveReportSettings(input: Partial<ReportSettings>) {
    const current = repo.getReportSettings()
    const hour = Number(input?.hour)
    return repo.saveReportSettings({
      enabled: input?.enabled ?? current.enabled,
      hour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : current.hour,
      desktop: input?.desktop ?? current.desktop,
      feishu: input?.feishu ?? current.feishu,
    })
  },

  /**
   * Runs the morning report once a day after `hour` (business time zone): syncs every shop first so
   * yesterday is complete, then analyses and delivers. Called by the scheduler every few minutes.
   */
  async runScheduledReport() {
    const settings = repo.getReportSettings()
    const shops = deps.listShops()
    if (!settings.enabled || !shops.length || reportRunning) return null
    const timeZone = businessTimeZone(shops)
    const now = deps.now()
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(new Date(now)))
    const today = zonedDate(now, timeZone)
    if (hour < settings.hour || repo.listReports(1).some((item) => item.date === today)) return null
    reportRunning = true
    try {
      if (!this.isSyncing()) await this.sync()
      return await this.generateReport()
    } finally {
      reportRunning = false
    }
  },

  /** Changes whenever synced or edited data changes; pages reload only when it moved. */
  dataVersion() {
    return repo.version() + profitSignalVersion()
  },

  /**
   * Keeps data fresh without the user pressing anything: every shop is re-synced when its last
   * sync is older than an hour. Runs quietly; the 店铺 page shows the time of the last update.
   */
  async runAutoSync() {
    const shops = deps.listShops()
    if (!shops.length || this.isSyncing() || reportRunning) return null
    const stale = shops.filter((shop) => {
      const state = repo.getShopState(shop.id)
      // A shop whose login expired waits for the user; retrying every hour would only fail again.
      if (String(state.lastSyncError || '').includes('LOGIN') || shop.loginState === 'expired') return false
      return !state.lastSyncAt || deps.now() - state.lastSyncAt > AUTO_SYNC_AFTER_MS
    })
    if (!stale.length) return null
    const results = await Promise.all(stale.map((shop) => this.syncShop(shop.id, undefined, true)))
    this.warmViews()
    return results
  },

  /** Computes the 店铺 and 库存补货 views after a sync, so opening them is instant. */
  warmViews() {
    setTimeout(() => {
      void this.loadShopsOverview()
        .then(() => { this.getDashboard({ days: 30 }) })
        .catch((error) => console.warn('[seller-inventory] warming views failed', error))
    }, 200)
  },

  startScheduler() {
    if (schedulerTimer) return
    const tick = async () => {
      try {
        // The morning report syncs first itself; otherwise keep data fresh hourly.
        if (!automationAllowed()) return
        const report = await this.runScheduledReport()
        if (!report && automationAllowed()) await this.runAutoSync()
      } catch (error) {
        console.warn('[seller-inventory] scheduled work failed', error)
      }
    }
    schedulerTimer = setInterval(() => { void tick() }, 10 * 60_000)
    setTimeout(() => { void tick() }, 90_000)
  },

  stopScheduler() {
    if (schedulerTimer) clearInterval(schedulerTimer)
    schedulerTimer = null
  },

  getProgress(): SiSyncProgress[] {
    return [...progress.values()]
  },

  isSyncing() {
    return [...progress.values()].some((item) => item.status === 'running')
  },

  /** Syncs one shop, or every shop side by side (each in its own window). Returns once all have finished. */
  async sync(input?: { shopKey?: string; stages?: SiSyncStage[] }) {
    const shops = input?.shopKey ? [requireShop(input.shopKey)] : deps.listShops()
    const results = await Promise.all(shops.map((shop) => this.syncShop(shop.id, input?.stages)))
    this.warmViews()
    return results
  },

  async syncShop(shopKey: string, stages: SiSyncStage[] = ['account', 'products', 'orders', 'compass', 'productCard', 'health', 'finance', 'shopDaily', 'productImages'], automatic = false): Promise<SiSyncProgress> {
    const shop = requireShop(shopKey)
    if (progress.get(shopKey)?.status === 'running') throw new Error('SELLER_INVENTORY_SYNC_RUNNING')
    const job: SiSyncProgress = { shopKey, status: 'running', startedAt: deps.now(), automatic }
    progress.set(shopKey, job)
    const settings = repo.getSettings()
    const state = repo.getShopState(shopKey)
    const session = withRetries(deps.createSession({ shopKey, region: shop.region }))
    const report = (stage: SiSyncStage) => (detail: string) => { job.stage = stage; job.detail = detail }
    try {
      // Shop numbers first (店铺 fills in within a minute), then products, orders and history.
      // A failing step is recorded and the next one still runs; only a lost login stops the sync.
      const stageErrors: Partial<Record<SiSyncStage, string>> = {}
      const step = async (stage: SiSyncStage, page: string | null, run: () => Promise<void>) => {
        if (!stages.includes(stage)) return
        job.stage = stage
        job.detail = ''
        try {
          if (page) await session.open(page)
          await run()
          repo.saveShopState(state)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (message.includes('SELLER_LOGIN_REQUIRED') || message.includes('SELLER_ACCOUNT_NOT_FOUND')) throw error
          stageErrors[stage] = message
          job.stageErrors = { ...stageErrors }
          console.warn('[seller-inventory] sync step failed', { shopKey, stage, message })
        }
      }
      job.stage = 'account'
      await session.open('/compass/data-overview')
      if (stages.includes('account') || !state.sellerId) await syncAccount(session, shop, state)
      await step('shopDaily', null, () => syncShopDaily(session, shop, state, settings, report('shopDaily')))
      await step('health', null, () => syncHealth(session, shop, state))
      await step('products', '/product/manage', () => syncProducts(session, shop, state, report('products')))
      await step('orders', '/order', () => syncOrders(session, shop, state, settings, report('orders')))
      await step('compass', '/compass/product-analysis', () => syncCompass(session, shop, state, settings, report('compass')))
      await step('productCard', '/compass/single-product-card', () => syncProductCards(session, shop, state, settings, report('productCard')))
      // Settlements are the slowest and only feed profit, so they come last.
      await step('finance', null, () => syncFinance(session, shop, state, report('finance'), (date) => { job.gapDate = date }).finally(() => { job.gapDate = undefined }))
      await step('productImages', null, () => syncProductImages(session, shop, state, automatic, report('productImages')))
      state.stageErrors = Object.keys(stageErrors).length ? stageErrors : undefined
      state.lastSyncAt = deps.now()
      state.lastSyncError = undefined
      job.status = 'done'
      deps.markLogin(shopKey, 'valid')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      state.lastSyncError = message
      job.status = 'failed'
      job.error = message
      if (message.includes('SELLER_LOGIN_REQUIRED')) deps.markLogin(shopKey, 'expired')
      console.warn('[seller-inventory] sync failed', { shopKey, stage: job.stage, message })
    } finally {
      session.close()
      repo.saveShopState(state)
      job.finishedAt = deps.now()
    }
    return job
  },

  async openSellerCenter(shopKey: string, path?: string) {
    const shop = requireShop(shopKey)
    sellerPace.clear(shopKey)
    // Only seller-center paths of this site; never a full URL from elsewhere.
    const safePath = typeof path === 'string' && /^\/[A-Za-z0-9/_?&=%.,-]*$/.test(path) ? path : '/homepage'
    return await openSellerCenter({ shopKey, region: shop.region }, safePath)
  },

  listMappings(): SiMappingRow[] {
    return cached('mappings', () => {
      const shops = new Map(deps.listShops().map((shop) => [shop.id, shop]))
      const mappings = repo.listMappings()
      const skus = repo.listPlatformSkus().filter((sku) => shops.has(sku.shopKey))
      const singleSku = new Map<string, number>()
      for (const sku of skus) singleSku.set(`${sku.shopKey}:${sku.productId}`, (singleSku.get(`${sku.shopKey}:${sku.productId}`) || 0) + 1)
      const dashboard = this.getDashboard({ days: 30 })
      const units30 = new Map<string, number>()
      for (const item of dashboard.items) for (const key of item.skuKeys) units30.set(key, item.units30)
      return skus.map((sku) => ({
        skuKey: sku.id,
        shopKey: sku.shopKey,
        shopName: shops.get(sku.shopKey)?.name || sku.shopKey,
        skuId: sku.skuId,
        productName: sku.productName,
        skuName: sku.skuName,
        image: sku.image,
        sellerSku: sku.sellerSku,
        mappedCode: mappings.get(sku.id),
        suggestion: suggestCode({ productName: sku.productName, sellerSku: sku.sellerSku, singleSku: singleSku.get(`${sku.shopKey}:${sku.productId}`) === 1 }),
        units30: units30.get(sku.id) || 0,
      })).sort((a, b) => Number(Boolean(a.sellerSku || a.mappedCode)) - Number(Boolean(b.sellerSku || b.mappedCode)) || b.units30 - a.units30)
    })
  },

  setMapping(input: { skuKey: string; code: string }) {
    const skuKey = String(input?.skuKey || '').trim()
    if (!skuKey.includes(':')) throw new Error('SELLER_INVENTORY_SKU_REQUIRED')
    repo.setMappings([{ skuKey, code: normalizeCode(input?.code) }])
    return { ok: true as const }
  },

  /** Applies every suggestion to platform SKUs that have neither a seller SKU nor a manual code. */
  applySuggestions() {
    const entries = this.listMappings()
      .filter((row) => !row.sellerSku && !row.mappedCode && row.suggestion)
      .map((row) => ({ skuKey: row.skuKey, code: row.suggestion as string }))
    repo.setMappings(entries)
    return { applied: entries.length }
  },

  /** Saves the fields given; fields left out keep their value, null clears one. */
  saveSkuSettings(input: { code: string; name?: string | null; leadDays?: number | null; safetyDays?: number | null; cost?: number | null }) {
    const code = normalizeCode(input?.code)
    if (!code || code.startsWith('#')) throw new Error('SELLER_INVENTORY_CODE_REQUIRED')
    const current = repo.listSkuSettings().find((item) => item.code === code)
    const days = (value: unknown) => (value === '' || value == null || !Number.isFinite(Number(value)) ? undefined : Math.min(365, Math.max(0, Math.trunc(Number(value)))))
    const pick = <T>(key: keyof typeof input, parse: (value: unknown) => T | undefined, fallback: T | undefined) => (key in (input || {}) ? parse(input[key]) : fallback)
    const cost = (value: unknown) => (value === '' || value == null || !Number.isFinite(Number(value)) || Number(value) < 0 ? undefined : Number(value))
    const nextCost = pick('cost', cost, current?.cost)
    const saved = repo.saveSkuSettings({
      code,
      name: pick('name', (value) => String(value || '').trim().slice(0, 120) || undefined, current?.name),
      leadDays: pick('leadDays', days, current?.leadDays),
      safetyDays: pick('safetyDays', days, current?.safetyDays),
      cost: nextCost,
      updatedAt: deps.now(),
      costUpdatedAt: nextCost === current?.cost ? current?.costUpdatedAt ?? current?.updatedAt : deps.now(),
    })
    if (nextCost && nextCost !== current?.cost) costEdited({ codes: [code] })
    return saved
  },

  listMoves(input?: { code?: string }) {
    return repo.listMoves(input?.code ? normalizeCode(input.code) : undefined)
  },

  addMove(input: SiAddMoveInput): SiStockMove {
    const code = normalizeCode(input?.code)
    if (!code || code.startsWith('#')) throw new Error('SELLER_INVENTORY_CODE_REQUIRED')
    if (!['count', 'inbound', 'adjust'].includes(input?.kind)) throw new Error('SELLER_INVENTORY_MOVE_KIND_INVALID')
    const shops = deps.listShops()
    const today = zonedDate(deps.now(), businessTimeZone(shops))
    const date = isValidDate(input?.date) ? String(input.date) : today
    if (date > today) throw new Error('SELLER_INVENTORY_DATE_IN_FUTURE')
    const quantity = Math.trunc(Number(input?.quantity))
    if (!Number.isFinite(quantity)) throw new Error('SELLER_INVENTORY_QUANTITY_INVALID')
    if (input.kind === 'count' && quantity < 0) throw new Error('SELLER_INVENTORY_QUANTITY_INVALID')
    if (input.kind === 'inbound' && quantity <= 0) throw new Error('SELLER_INVENTORY_QUANTITY_INVALID')
    if (input.kind === 'adjust' && quantity === 0) throw new Error('SELLER_INVENTORY_QUANTITY_INVALID')
    const unitCost = Number(input?.unitCost)
    const move: SiStockMove = {
      id: randomUUID(),
      code,
      date,
      kind: input.kind,
      quantity,
      // A count is the stock "now": sales of that day already synced must not be deducted again.
      soldAtSave: input.kind === 'count' ? unitsByDateForCode(code, today).get(date) || 0 : undefined,
      unitCost: Number.isFinite(unitCost) && unitCost > 0 ? unitCost : undefined,
      note: String(input?.note || '').trim().slice(0, 200) || undefined,
      createdAt: deps.now(),
    }
    return repo.addMove(move)
  },

  removeMove(id: string) {
    repo.removeMove(String(id || ''))
    return { ok: true as const }
  },

  getSettings() {
    return repo.getSettings()
  },

  saveSettings(input: Partial<SiSettings>) {
    const current = repo.getSettings()
    const clamp = (value: unknown, fallback: number, min: number, max: number) => (Number.isFinite(Number(value)) ? Math.min(max, Math.max(min, Math.trunc(Number(value)))) : fallback)
    return repo.saveSettings({
      leadDays: clamp(input?.leadDays, current.leadDays, 0, 180),
      safetyDays: clamp(input?.safetyDays, current.safetyDays, 0, 180),
      coverDays: clamp(input?.coverDays, current.coverDays, 1, 365),
      historyDays: clamp(input?.historyDays, current.historyDays, 7, 365),
      orderWindowDays: clamp(input?.orderWindowDays, current.orderWindowDays, 1, 60),
    })
  },
}
