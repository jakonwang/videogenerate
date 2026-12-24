import { prefetchCovers } from './avatarCache'
import { safeStorage } from 'electron'
import { randomUUID } from 'node:crypto'
import type {
  CreatorHubContactChannel,
  CreatorHubContactInput,
  CreatorHubFetchContactsResult,
  CreatorHubMessageTemplate,
  CreatorHubOrdersPage,
  CreatorHubOrdersQuery,
  CreatorHubPoolRow,
  CreatorHubCreatorDetail,
  CreatorHubCreatorPerf,
  CreatorHubCreatorProfile,
  CreatorHubDiscoverQuery,
  CreatorHubDiscoverResult,
  CreatorHubImportCookiesInput,
  CreatorHubPoolCreator,
  CreatorHubProductCost,
  CreatorHubSettings,
  CreatorHubShop,
  CreatorHubSyncJob,
  CreatorHubSyncProgress,
  CreatorHubSyncStage,
  CreatorHubVideo,
} from '../../../shared/creatorHub'
import { CREATOR_HUB_CONTACT_STATUSES, CREATOR_HUB_MARKET_CATEGORIES, CREATOR_HUB_SYNC_STAGES } from '../../../shared/creatorHub'
import { buildCrm, buildOverview, linkVideosToSamples } from '../../../shared/creatorHubAnalytics'
import { buildPool } from '../../../shared/creatorHubDiscovery'
import { DISCOVER_MAX_PAGES, discoverBody, parseCategoryTree, discoverLabel, parseDiscoverPage, parseProfile, profileBody } from './discoverParser'
import { applyContactInput, DEFAULT_TEMPLATES, mergeBioContact } from '../../../shared/creatorHubContacts'
import { analyticsWindow, creatorListBody, orderListBody, parseCreatorPage, parseOrderPage, parseVideoPage, videoListBody } from './analyticsParser'
import { clearShopSession, closeBackend, onBackendFound, openBackend, pageApi, replaceCookies, restoreCookies, setKnownBackend, snapshotCookies, withAffiliatePage, withKeptPage, type ShopTarget } from './browser'
import { compassLastPage, readDiscoverPages } from './discoverRun'
import { readAllOrders } from './syncOrders'
import { importIntoShop, type CookieImportDeps } from './cookieImport'
import { parseCookieEditorJson } from './cookies'
import { costKey, creatorStats, summarize } from '../../../shared/creatorHubFulfillment'
import { sampleCostList } from './sampleCosts'
import { creatorHubRepo, type StoredShop } from './repo'
import { parseSamplePage } from './sampleParser'
import { shopMoneyPlan } from '../money/rates'
import { createMarket } from './market'
import { crmRows } from './ledgerSources'
import { creatorMoneyService } from './moneyReport'
import { creatorSheetContent, creatorTokensFromFile } from './creatorSheet'
import { listCompetitorCreators } from './competitor'
import { parsePlatformQuota, type OutreachPlatformQuota } from '../../../shared/creatorOutreach'
import { buildMyCreators, type CreatorHubExclusions, type CreatorHubExportInput, type CreatorHubList, type CreatorHubListSummary, type CreatorHubMarketQuery } from '../../../shared/creatorHubFind'
import type { OutreachMark } from '../../../shared/creatorOutreach'

const PAGE_SIZE = 50
const MAX_PAGES = 200
/** 订单一页 50 单；够 90 天、每天约 1000 单 */
const MAX_ORDER_PAGES = 1800
const PAGE_DELAY_MS = 1000

const progress = new Map<string, CreatorHubSyncProgress>()
const discovering = new Set<string>()
let interruptedChecked = false

function publicShop(shop: StoredShop): CreatorHubShop {
  const { cookieEncrypted: _secret, ...rest } = shop
  return rest
}

const cookieDeps = {
  apply: replaceCookies,
  snapshot: snapshotCookies,
  restore: restoreCookies,
  clear: clearShopSession,
  account: (id: string, region: string) => withAffiliatePage({ id, region }, 'affiliate/platform/homepage', readAccount),
  encrypt,
}
let cookieRun = cookieDeps
/** 测试用：换成假的分区和核对函数，不连平台；不传就还原 */
export function setCookieImportDepsForTest(next?: Partial<Omit<typeof cookieDeps, keyof CookieImportDeps<unknown>>> & Partial<CookieImportDeps<any>>) {
  cookieRun = next ? { ...cookieDeps, ...next } : cookieDeps
}

function encrypt(value: string) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('CREATOR_HUB_SECURE_STORAGE_UNAVAILABLE')
  return safeStorage.encryptString(value).toString('base64')
}

let backendsLoaded = false
/** 店铺 → 打开后台用的目标；第一次用时把各店记住的后台灌进去，换后台时写回店铺记录 */
export function shopTarget(shop: CreatorHubShop): ShopTarget {
  if (!backendsLoaded) {
    backendsLoaded = true
    for (const item of creatorHubRepo.listShops()) setKnownBackend(item.id, item.backend)
    onBackendFound((id, backend) => {
      const stored = creatorHubRepo.getShop(id)
      if (stored && stored.backend !== backend) creatorHubRepo.saveShop({ ...stored, backend, updatedAt: Date.now() })
    })
  }
  return { id: shop.id, region: shop.region, shopId: shop.shopId || undefined }
}
const target = shopTarget

function requireShop(id: string) {
  const shop = creatorHubRepo.getShop(id)
  if (!shop) throw new Error('CREATOR_HUB_SHOP_NOT_FOUND')
  return shop
}

/** 两个店重名时，后加的带上店铺 ID 末 4 位，列表里才分得清 */
function freeShopName(name: string, shopId: string, ownId: string) {
  const taken = creatorHubRepo.listShops().some((item) => item.id !== ownId && item.name.toLowerCase() === name.toLowerCase())
  return taken ? `${name} (${shopId.slice(-4)})` : name
}

function ensureStartup() {
  if (interruptedChecked) return
  interruptedChecked = true
  creatorHubRepo.failInterruptedJobs()
}

async function readAccount(contents: Electron.WebContents) {
  const json = await pageApi(contents, { method: 'GET', path: '/api/v1/affiliate/account/info_v2' })
  const shop = json?.data?.shop
  if (Number(json?.code) !== 0 || !shop?.shop_id) {
    const detail = `account code=${json?.code ?? 'none'} ${String(json?.message || json?.msg || '').slice(0, 80)}`.trim()
    console.warn('[creator-hub] account check failed', detail)
    throw new Error(`CREATOR_HUB_LOGIN_EXPIRED:${detail}`)
  }
  return {
    shopId: String(shop.shop_id),
    name: String(shop.shop_name || ''),
    region: String(shop.region || '').toUpperCase(),
    shopCode: shop.shop_code ? String(shop.shop_code) : undefined,
    timezone: shop.timezone?.name ? String(shop.timezone.name) : undefined,
    sellerName: json?.data?.global_seller?.global_seller_name ? String(json.data.global_seller.global_seller_name) : undefined,
  }
}

async function markLogin(shop: StoredShop, state: CreatorHubShop['loginState'], extra: Partial<StoredShop> = {}) {
  return creatorHubRepo.saveShop({ ...shop, ...extra, loginState: state, lastVerifiedAt: Date.now(), updatedAt: Date.now() })
}

/** 本店邀约 / 私信过的人（key = `${shopId}:${creatorId}`）；邀约模块反过来依赖这里，所以用到时再加载 */
async function outreachMarks(shopId?: string): Promise<Record<string, OutreachMark>> {
  const { outreachRepo } = await import('../creator-outreach/repo')
  return Object.fromEntries(outreachRepo.marks(shopId).map((mark) => [`${mark.shopId}:${mark.creatorId}`, mark]))
}

/** 达人广场每页都要把平台数据和本店记录合起来；本店记录 30 秒内复用，翻页不重复算 */
/** 平台额度缓存（发邀约 / 私信前读，发送计划同步取用） */
const quotaCache = new Map<string, OutreachPlatformQuota>()
export const cachedPlatformQuota = (shopId: string) => quotaCache.get(shopId) || null

const decorateCache = new Map<string, { at: number; crm: ReturnType<typeof creatorHubService.listCrm>; profiles: ReturnType<typeof creatorHubRepo.listProfiles>; samples: ReturnType<typeof creatorHubRepo.listSamples>; contacts: ReturnType<typeof creatorHubRepo.listContacts> }>()
function decorate(shopId: string, rows: CreatorHubPoolCreator[]) {
  let ctx = decorateCache.get(shopId)
  if (!ctx || Date.now() - ctx.at > 30_000) {
    ctx = { at: Date.now(), crm: creatorHubService.listCrm(shopId), profiles: creatorHubRepo.listProfiles(shopId), samples: creatorHubRepo.listSamples(shopId), contacts: creatorHubRepo.listContacts(shopId) }
    decorateCache.set(shopId, ctx)
  }
  // 达人库里存过的人带上本地的收藏 / 名单
  const library = new Map(creatorHubRepo.poolByIds(rows.map((row) => row.id)).map((row) => [row.id, row]))
  const merged = rows.map((row) => { const saved = library.get(row.id); return saved ? { ...row, starred: saved.starred, sources: saved.sources, lists: saved.lists } : row })
  return buildPool({ pool: merged, crm: ctx.crm, profiles: ctx.profiles, samples: ctx.samples, contacts: ctx.contacts })
}

const STARTED_AT = Date.now()

const market = createMarket({
  shop: (id) => requireShop(id),
  target: (shop) => target(shop),
  decorate,
  marks: (shopId) => outreachMarks(shopId),
  onLoginExpired: async (shopId) => { const shop = creatorHubRepo.getShop(shopId); if (shop) await markLogin(shop, 'expired') },
})

export const creatorHubService = {
  listShops() {
    ensureStartup()
    return creatorHubRepo.listShops().map(publicShop)
  },

  /**
   * Imports a Cookie-Editor JSON export. A new shop is created unless `shopId` points to an
   * existing one; the cookies are verified against the affiliate account API before saving, and a
   * cookie that belongs to a shop already in the list refreshes that shop instead of duplicating it.
   */
  async importCookies(input: CreatorHubImportCookiesInput) {
    ensureStartup()
    const parsed = parseCookieEditorJson(input.cookieJson)
    if (!parsed.hasSession) throw new Error('CREATOR_HUB_COOKIE_NO_SESSION')
    const existing = input.shopId ? requireShop(input.shopId) : undefined
    // 加密用不了就早点说，别等换完登录才发现存不下
    const cookieEncrypted = cookieRun.encrypt(input.cookieJson)
    let duplicate = false
    const shop = await importIntoShop(cookieRun, {
      stagingId: randomUUID(),
      cookies: parsed.cookies,
      verify: async (stagingId) => {
        const account = { ...(await cookieRun.account(stagingId, existing?.region || 'VN')), stagingId }
        if (existing?.shopId && existing.shopId !== account.shopId) throw new Error(`CREATOR_HUB_COOKIE_SHOP_MISMATCH:${account.name || account.shopId}`)
        return account
      },
      decide: (account) => {
        // 核对的这几秒里店可能被删了
        if (existing) return requireShop(existing.id)
        const found = creatorHubRepo.findShopByShopId(account.shopId)
        duplicate = Boolean(found)
        return found
      },
      save: (account, target) => {
        // 店铺记录可能刚改过（改名、同步写了结果），用最新的
        const base = target && requireShop(target.id)
        const now = Date.now()
        const id = base?.id || account.stagingId
        const next: StoredShop = {
          id,
          // 自己改过的名字留着，别被后台的名字盖掉
          name: freeShopName(input.name?.trim().slice(0, 80) || base?.name || account.name || account.shopId, account.shopId, id),
          region: account.region || base?.region || 'VN',
          shopId: account.shopId,
          shopCode: account.shopCode,
          sellerName: account.sellerName,
          timezone: account.timezone,
          backend: base?.backend,
          loginState: 'valid',
          cookieImportedAt: now,
          cookieExpiresAt: parsed.expiresAt,
          lastVerifiedAt: now,
          lastSyncAt: base?.lastSyncAt,
          lastSyncError: undefined,
          createdAt: base?.createdAt || now,
          updatedAt: now,
          cookieEncrypted,
        }
        creatorHubRepo.saveShop(next)
        return next
      },
    })
    return { shop: publicShop(shop), merged: duplicate, cookies: parsed.cookies.length, skipped: parsed.skipped }
  },

  async verifyShop(id: string) {
    const shop = requireShop(id)
    try {
      const account = await withAffiliatePage(target(shop), 'affiliate/platform/homepage', readAccount)
      if (shop.shopId && account.shopId !== shop.shopId) throw new Error(`CREATOR_HUB_COOKIE_SHOP_MISMATCH:${account.name || account.shopId}`)
      return publicShop(await markLogin(shop, 'valid', { name: shop.name || account.name }))
    } catch (error) {
      if (String((error as Error)?.message).includes('LOGIN_EXPIRED')) return publicShop(await markLogin(shop, 'expired'))
      throw error
    }
  },

  renameShop(id: string, name: string) {
    const shop = requireShop(id)
    const trimmed = String(name || '').trim().slice(0, 80)
    if (!trimmed) throw new Error('CREATOR_HUB_SHOP_NAME_REQUIRED')
    if (creatorHubRepo.listShops().some((item) => item.id !== id && item.name.toLowerCase() === trimmed.toLowerCase())) throw new Error('CREATOR_HUB_SHOP_NAME_TAKEN')
    return publicShop(creatorHubRepo.saveShop({ ...shop, name: trimmed, updatedAt: Date.now() }))
  },

  async removeShop(id: string) {
    requireShop(id)
    if (progress.get(id)?.status === 'running') throw new Error('CREATOR_HUB_SYNC_RUNNING')
    closeBackend(id)
    await clearShopSession(id)
    creatorHubRepo.removeShop(id)
    return { ok: true as const }
  },

  async openBackend(id: string, path?: string) {
    const shop = requireShop(id)
    const result = await openBackend(target(shop), path)
    if (!result.loggedIn) await markLogin(shop, 'expired')
    return result
  },

  /**
   * Read-only sync of one shop, stage by stage: sample applications, creator performance,
   * videos (both over the analytics window) and affiliate orders. A login failure stops the
   * sync; any other stage failure is recorded and the remaining stages still run.
   */
  async syncShop(id: string, stages: CreatorHubSyncStage[] = CREATOR_HUB_SYNC_STAGES) {
    ensureStartup()
    const shop = requireShop(id)
    if (progress.get(id)?.status === 'running') throw new Error('CREATOR_HUB_SYNC_RUNNING')
    const settings = creatorHubRepo.getSettings()
    const job: CreatorHubSyncJob = { id: randomUUID(), shopId: id, status: 'running', startedAt: Date.now(), pages: 0, rows: 0, stageRows: {}, stageErrors: {} }
    const update = (patch: Partial<CreatorHubSyncJob>) => {
      Object.assign(job, patch)
      progress.set(id, { shopId: id, stage: job.stage, pages: job.pages, rows: job.rows, total: job.total, status: job.status, stageErrors: job.stageErrors, error: job.error })
    }
    update({})
    creatorHubRepo.saveSyncJob(job)
    const query: Record<string, string> = { shop_region: shop.region }
    if (shop.shopId) query.oec_seller_id = shop.shopId
    /** 现在用着的网页；两页之间有用户在等就让位，回来接着读下一页（页码、游标都还在） */
    let live!: Electron.WebContents
    let advance: () => Promise<Electron.WebContents> = async () => live
    const pause = async () => {
      await new Promise((resolve) => setTimeout(resolve, PAGE_DELAY_MS))
      live = await advance()
    }
    const begin = (stage: CreatorHubSyncStage) => { update({ stage, pages: 0, rows: 0, total: undefined }); creatorHubRepo.saveSyncJob(job) }
    const step = (rows: number, total?: number) => { update({ pages: job.pages + 1, rows: job.rows + rows, total: total ?? job.total }); creatorHubRepo.saveSyncJob(job) }
    /** 读到上限还没读完的项目：已读到的照存，但要让用户知道没读全 */
    const cut: Partial<Record<CreatorHubSyncStage, string>> = {}
    const COMPASS = '/api/v1/oec/affiliate/compass/transaction/detail_list/get'

    const runners: Record<CreatorHubSyncStage, () => Promise<number>> = {
      samples: async () => {
        let saved = 0
        for (let page = 1; page <= MAX_PAGES; page += 1) {
          const json = await pageApi(live, {
            method: 'POST',
            path: '/api/v1/affiliate/sample/group/list',
            query,
            // search_key 3 returns one row per application (view_type 2) instead of creator groups.
            body: { tab: 0, cur_page: page, page_size: PAGE_SIZE, search_params: [{ search_key: 3, search_type: 2, value: '' }], order_params: [] },
          })
          const parsed = parseSamplePage(json, id)
          if (parsed.rows.length) creatorHubRepo.upsertSamples(parsed.rows)
          saved += parsed.rows.length
          step(parsed.rows.length, parsed.total)
          if (!parsed.hasMore || !parsed.rows.length) break
          await pause()
        }
        return saved
      },
      creators: async () => {
        const window = analyticsWindow(settings.analyticsWindowDays, shop.region)
        const rows = new Map<string, CreatorHubCreatorPerf>()
        for (let page = 1; page <= MAX_PAGES; page += 1) {
          const json = await pageApi(live, { method: 'POST', path: COMPASS, query, body: creatorListBody(window, shop.region, page, PAGE_SIZE) })
          const parsed = parseCreatorPage(json, id, window)
          const before = rows.size
          for (const row of parsed.rows) if (!rows.has(row.id)) rows.set(row.id, row)
          step(rows.size - before, parsed.total)
          if (compassLastPage({ page, pageSize: PAGE_SIZE, got: parsed.rows.length, fresh: rows.size - before, total: parsed.total })) break
          if (page === MAX_PAGES) cut.creators = String(rows.size)
          else await pause()
        }
        creatorHubRepo.replaceCreatorPerf(id, [...rows.values()])
        return rows.size
      },
      videos: async () => {
        const window = analyticsWindow(settings.analyticsWindowDays, shop.region)
        const rows = new Map<string, CreatorHubVideo>()
        for (let page = 1; page <= MAX_PAGES; page += 1) {
          const json = await pageApi(live, { method: 'POST', path: COMPASS, query, body: videoListBody(window, shop.region, page, PAGE_SIZE) })
          const parsed = parseVideoPage(json, id, window)
          const before = rows.size
          for (const row of parsed.rows) if (!rows.has(row.id)) rows.set(row.id, row)
          step(rows.size - before, parsed.total)
          if (compassLastPage({ page, pageSize: PAGE_SIZE, got: parsed.rows.length, fresh: rows.size - before, total: parsed.total })) break
          if (page === MAX_PAGES) cut.videos = String(rows.size)
          else await pause()
        }
        creatorHubRepo.replaceVideos(id, [...rows.values()])
        prefetchCovers([...rows.values()].map((row) => row.cover))
        return rows.size
      },
      orders: async () => {
        const end = Date.now()
        const window = { start: end - settings.orderWindowDays * 86_400_000, end }
        const result = await readAllOrders({
          fetch: async (cursor) => parseOrderPage(await pageApi(live, { method: 'POST', path: '/api/oec/pay/statement/order/seller/orders/list', query, body: orderListBody(window, cursor) }), id),
          save: (rows) => creatorHubRepo.upsertOrders(rows),
          step,
          pause,
          wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          maxPages: MAX_ORDER_PAGES,
        })
        if (result.cut) cut.orders = String(result.saved)
        return result.saved
      },
    }

    try {
      await withAffiliatePage(target(shop), 'affiliate/sample/sample-request', async (first, next) => {
        live = first
        advance = next
        for (const [index, stage] of stages.entries()) {
          begin(stage)
          try {
            if (index) live = await next()
            const saved = await runners[stage]()
            job.stageRows = { ...job.stageRows, [stage]: saved }
            if (cut[stage]) job.stageErrors = { ...job.stageErrors, [stage]: `CREATOR_HUB_SYNC_TRUNCATED:${cut[stage]}` }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            if (message.includes('LOGIN_EXPIRED')) throw error
            console.warn('[creator-hub] sync stage failed', { stage, message })
            job.stageErrors = { ...job.stageErrors, [stage]: message }
          }
          creatorHubRepo.saveSyncJob(job)
          await new Promise((resolve) => setTimeout(resolve, PAGE_DELAY_MS))
        }
      })
      const failedStages = Object.keys(job.stageErrors || {}) as CreatorHubSyncStage[]
      const allFailed = failedStages.length === stages.length && !Object.keys(cut).length
      update({ status: allFailed ? 'failed' : 'completed', finishedAt: Date.now(), error: allFailed ? job.stageErrors?.[failedStages[0]] : undefined })
      creatorHubRepo.saveSyncJob(job)
      creatorHubRepo.saveShop({
        ...requireShop(id),
        loginState: 'valid',
        lastSyncAt: Date.now(),
        lastSyncError: failedStages.length ? failedStages.map((stage) => stage + ': ' + job.stageErrors?.[stage]).join('; ').slice(0, 400) : undefined,
        lastVerifiedAt: Date.now(),
        updatedAt: Date.now(),
      })
      if (allFailed) throw new Error(job.error || 'CREATOR_HUB_SYNC_FAILED')
      return job
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (job.status !== 'failed') {
        update({ status: 'failed', finishedAt: Date.now(), error: message })
        creatorHubRepo.saveSyncJob(job)
      }
      const latest = requireShop(id)
      creatorHubRepo.saveShop({ ...latest, loginState: message.includes('LOGIN_EXPIRED') ? 'expired' : latest.loginState, lastSyncError: message, updatedAt: Date.now() })
      throw error
    }
  },

  /** Sample list only. */
  syncSamples(id: string) {
    return creatorHubService.syncShop(id, ['samples'])
  },

  getSyncProgress(id: string) {
    return progress.get(id) || null
  },

  listSyncJobs(id: string) {
    return creatorHubRepo.listSyncJobs(id)
  },

  listSamples(shopId?: string) {
    return creatorHubRepo.listSamples(shopId)
  },

  updateSample(payload: { id: string; costOverride?: number | null; note?: string | null }) {
    if (payload.costOverride != null && (!Number.isFinite(Number(payload.costOverride)) || Number(payload.costOverride) < 0)) throw new Error('CREATOR_HUB_COST_INVALID')
    return creatorHubRepo.updateSampleLocal(payload.id, payload)
  },

  /** 样品算账用的成本（别处填过的进价也算上），「样品成本」页编辑的是 listCosts */
  sampleCosts(shopId?: string) {
    return sampleCostList(shopId)
  },

  listCosts(shopId?: string) {
    return creatorHubRepo.listCosts(shopId)
  },

  saveCost(payload: { shopId: string; productId: string; skuId?: string; productTitle?: string; unitCost: number; shippingCost?: number }) {
    requireShop(payload.shopId)
    const productId = String(payload.productId || '').trim()
    if (!productId) throw new Error('CREATOR_HUB_PRODUCT_REQUIRED')
    const unitCost = Number(payload.unitCost)
    // 运费没填就是不知道：以前填过的留着，没填过的标出来，不当成 0
    const before = creatorHubRepo.listCosts(payload.shopId).find((item) => item.id === costKey(payload.shopId, productId, String(payload.skuId || '').trim() || undefined))
    const given = payload.shippingCost != null
    const shippingCost = Number(given ? payload.shippingCost : before?.shippingCost || 0)
    const shippingUnknown = !given && (!before || Boolean(before.shippingUnknown)) ? true : undefined
    if (!Number.isFinite(unitCost) || unitCost < 0 || !Number.isFinite(shippingCost) || shippingCost < 0) throw new Error('CREATOR_HUB_COST_INVALID')
    const skuId = String(payload.skuId || '').trim() || undefined
    const cost: CreatorHubProductCost = {
      id: costKey(payload.shopId, productId, skuId),
      shopId: payload.shopId,
      productId,
      skuId,
      productTitle: payload.productTitle?.trim() || undefined,
      unitCost,
      shippingCost,
      shippingUnknown,
      updatedAt: Date.now(),
    }
    return creatorHubRepo.saveCost(cost)
  },

  removeCost(id: string) {
    creatorHubRepo.removeCost(id)
    return { ok: true as const }
  },

  getSettings() {
    return creatorHubRepo.getSettings()
  },

  saveSettings(input: Partial<CreatorHubSettings>) {
    const current = creatorHubRepo.getSettings()
    const clamp = (value: unknown, fallback: number, max: number) => {
      const parsed = Math.round(Number(value))
      return Number.isFinite(parsed) && parsed >= 0 && parsed <= max ? parsed : fallback
    }
    return creatorHubRepo.saveSettings({
      fulfillmentWindowDays: Math.max(1, clamp(input.fulfillmentWindowDays, current.fulfillmentWindowDays, 365)),
      logisticsBufferDays: clamp(input.logisticsBufferDays, current.logisticsBufferDays, 60),
      analyticsWindowDays: Math.max(1, clamp(input.analyticsWindowDays, current.analyticsWindowDays, 90)),
      orderWindowDays: Math.max(1, clamp(input.orderWindowDays, current.orderWindowDays, 90)),
    })
  },

  /** Videos in the analytics window, each flagged with the sample it came from (if any). */
  /** 视频分析列表：同 listVideos，去掉页面用不到的字段，分段做不卡界面 */
  async videoRows(shopId?: string) {
    const pause = () => new Promise<void>((resolve) => setImmediate(resolve))
    const videos = creatorHubRepo.listVideos(shopId)
    await pause()
    const samples = creatorHubRepo.listSamples(shopId)
    await pause()
    const links = linkVideosToSamples(videos, samples)
    await pause()
    return videos.map(({ productImpressions: _a, productClicks: _b, refundedItems: _c, refundedGmv: _d, shares: _e, comments: _f, likes: _g, aov: _h, itemsSold: _i, productIds: _j, syncedAt: _k, ...video }) => ({ ...video, sampleId: links.get(video.id) }))
  },
  listVideos(shopId?: string) {
    const videos = creatorHubRepo.listVideos(shopId)
    const links = linkVideosToSamples(videos, creatorHubRepo.listSamples(shopId))
    return videos.map((video) => ({ ...video, sampleId: links.get(video.id) }))
  },

  /** 联盟订单页：筛选、搜索、合计、分页都在数据库里做 */
  async ordersPage(input: CreatorHubOrdersQuery): Promise<CreatorHubOrdersPage> {
    const since = Date.now() - creatorHubRepo.getSettings().orderWindowDays * 86_400_000
    const filter = { shopId: input.shopId || undefined, since, q: input.q, content: input.content, state: input.state }
    const pageSize = Math.min(200, Math.max(1, Math.round(Number(input.pageSize) || 20)))
    const totals = await creatorHubRepo.orderTotals(filter)
    const empty = !totals.length && !(await creatorHubRepo.hasOrders(filter.shopId, since))
    const byCreator = input.view === 'creators'
    const all = byCreator ? await creatorHubRepo.orderCreators(filter) : []
    const total = byCreator ? all.length : totals.reduce((sum, row) => sum + row.orders, 0)
    const page = Math.min(Math.max(1, Math.ceil(total / pageSize)), Math.max(1, Math.round(Number(input.page) || 1)))
    const offset = (page - 1) * pageSize
    return { empty, page, total, totals, orders: byCreator || !total ? [] : await creatorHubRepo.orderPage(filter, pageSize, offset), creators: all.slice(offset, offset + pageSize) }
  },

  /** 全部订单（量大）；页面请用 ordersPage */
  listOrders(shopId?: string) {
    const settings = creatorHubRepo.getSettings()
    // 分小段读，中间让出
    return creatorHubRepo.readOrders(shopId, Date.now() - settings.orderWindowDays * 86_400_000)
  },

  listCrm: (shopId?: string) => crmRows(shopId),

  saveProfile(payload: { shopId: string; creatorId: string; tags?: string[]; note?: string; blocked?: boolean }) {
    requireShop(payload.shopId)
    const creatorId = String(payload.creatorId || '').trim()
    if (!creatorId) throw new Error('CREATOR_HUB_CREATOR_REQUIRED')
    const id = payload.shopId + ':' + creatorId
    const current = creatorHubRepo.listProfiles(payload.shopId).find((item) => item.id === id)
    const tags = [...new Set((payload.tags ?? current?.tags ?? []).map((tag) => String(tag).trim().slice(0, 24)).filter(Boolean))].slice(0, 12)
    const profile: CreatorHubCreatorProfile = {
      ...current,
      id,
      shopId: payload.shopId,
      creatorId,
      tags,
      note: payload.note !== undefined ? (String(payload.note).trim().slice(0, 500) || undefined) : current?.note,
      blocked: payload.blocked ?? current?.blocked ?? false,
      updatedAt: Date.now(),
    }
    return creatorHubRepo.saveProfile(profile)
  },

  async getOverview(shopId?: string) {
    const settings = creatorHubRepo.getSettings()
    const allShops = creatorHubRepo.listShops()
    const shopIds = shopId ? [shopId] : allShops.map((shop) => shop.id)
    const money = shopMoneyPlan(allShops.filter((shop) => shopIds.includes(shop.id)))
    const samples = creatorHubRepo.listSamples(shopId)
    // 只查寄过样的达人带成了什么，不用把几万单都读出来
    const orders = await creatorMoneyService.soldPairs(shopId, Date.now() - settings.orderWindowDays * 86_400_000, samples.map((sample) => sample.creatorId))
    const perf = creatorHubRepo.listCreatorPerf(shopId)
    // 分段算，中间让一下界面
    await new Promise<void>((resolve) => setImmediate(resolve))
    const costs = sampleCostList(shopId, samples)
    await new Promise<void>((resolve) => setImmediate(resolve))
    return buildOverview({
      money: { currency: money.currency, factor: money.shopFactor },
      shopIds,
      perf,
      samples,
      costs,
      orders,
      settings,
    })
  },

  /** Per-creator fulfilment table plus totals for one shop (or all shops). */
  getFulfillment(shopId?: string) {
    const settings = creatorHubRepo.getSettings()
    const samples = creatorHubRepo.listSamples(shopId)
    const stats = creatorStats(samples, sampleCostList(shopId, samples), settings)
    return { settings, creators: stats, summary: summarize(stats) }
  },

  // ===== Creator discovery (read-only marketplace search) =====

  /**
   * Runs one marketplace search inside the shop's logged-in affiliate page and stores the
   * creators it returns in the shop's pool. Read-only: nothing is sent to creators.
   */
  async discoverCreators(query: CreatorHubDiscoverQuery): Promise<CreatorHubDiscoverResult> {
    ensureStartup()
    const shop = requireShop(query.shopId)
    if (discovering.has(shop.id)) throw new Error('CREATOR_HUB_DISCOVER_RUNNING')
    const pages = Math.min(DISCOVER_MAX_PAGES, Math.max(1, Math.round(Number(query.pages) || 3)))
    const label = discoverLabel(query, (id) => CREATOR_HUB_MARKET_CATEGORIES.find((item) => item.id === id)?.name || id)
    discovering.add(shop.id)
    try {
      const params: Record<string, string> = { shop_region: shop.region }
      if (shop.shopId) params.oec_seller_id = shop.shopId
      const result = await withAffiliatePage(target(shop), 'affiliate/creator', async (first, next) => {
        let contents = first
        // 类目要按「一级 + 二级」成对传：先读一次平台类目树
        const tree = query.categoryIds?.length
          ? parseCategoryTree(await pageApi(contents, { method: 'POST', path: '/api/v1/oec/affiliate/creator/marketplace/option', query: params, body: { option_req_params_list: [{ option_type: 2 }] } }).catch(() => null))
          : undefined
        return await readDiscoverPages({
          pages,
          save: (rows) => creatorHubRepo.upsertPool(rows, label),
          read: async (cursor, index) => {
            if (index > 0) await new Promise((resolve) => setTimeout(resolve, 1200 + Math.round(Math.random() * 800)))
            if (index > 0) contents = await next()
            return parseDiscoverPage(await pageApi(contents, { method: 'POST', path: '/api/v1/oec/affiliate/creator/marketplace/find', query: params, body: discoverBody(query, cursor, tree) }), shop.id)
          },
        })
      })
      if (result.stopped?.includes('LOGIN_EXPIRED')) await markLogin(requireShop(shop.id), 'expired')
      else creatorHubRepo.saveShop({ ...requireShop(shop.id), loginState: 'valid', lastVerifiedAt: Date.now(), updatedAt: Date.now() })
      return result
    } catch (error) {
      if (String((error as Error)?.message).includes('LOGIN_EXPIRED')) await markLogin(requireShop(shop.id), 'expired')
      throw error
    } finally {
      discovering.delete(shop.id)
    }
  },

  /** Pool creators of one shop (or all shops), scored against the shop's own history. */
  listPool(shopId?: string) {
    return buildPool({
      pool: creatorHubRepo.listPool(shopId),
      crm: creatorHubService.listCrm(shopId),
      profiles: creatorHubRepo.listProfiles(shopId),
      samples: creatorHubRepo.listSamples(shopId),
      contacts: creatorHubRepo.listContacts(shopId),
    })
  },

  /**
   * 和 listPool 同样的行、同样的打分，给列表用：分段读不卡界面，并去掉列表用不到的大字段
   * （热门视频占了一半多）；要看热门视频等完整资料用 getCreatorDetail。
   */
  async poolRows(shopId?: string): Promise<CreatorHubPoolRow[]> {
    // 分几段做，中间让一下，别把软件卡住
    const pause = () => new Promise<void>((resolve) => setImmediate(resolve))
    const pool = await creatorHubRepo.readPool(shopId)
    await pause()
    const samples = creatorHubRepo.listSamples(shopId)
    await pause()
    const perf = creatorHubRepo.listCreatorPerf(shopId)
    const costs = sampleCostList(shopId)
    await pause()
    const profiles = creatorHubRepo.listProfiles(shopId)
    const crm = buildCrm({ perf, samples, costs, profiles, settings: creatorHubRepo.getSettings() })
    await pause()
    const rows = buildPool({ pool, crm, profiles, samples, contacts: creatorHubRepo.listContacts(shopId) })
    await pause()
    return rows.map(({ videoGmv: _a, liveGmv: _b, medianViews: _c, liveAvgViewers: _d, videoGpmMin: _e, videoGpmMax: _f, firstSeenAt: _g, region: _h, ...row }) => ({ ...row, medianViews: 0, liveAvgViewers: 0, firstSeenAt: 0, topVideos: [] }))
  },
  /** 页签上的人数、用过的标签：不用为了一个数字读整个达人库 */
  poolSummary(shopId?: string) {
    void creatorHubRepo.warmOrderIndex().catch((error) => console.warn('[creator-hub] 订单索引没建成', error instanceof Error ? error.message : error))
    // stamp 没变 = 达人库和上次读的一样，界面不用再读一遍（样品会随时间变逾期，所以最多认 10 分钟）
    return { stamp: `${STARTED_AT}|${creatorHubRepo.changeStamp()}|${Math.floor(Date.now() / 600_000)}`, total: creatorHubRepo.poolCount(shopId), tags: [...new Set(creatorHubRepo.listProfiles(shopId).flatMap((row) => row.tags || []))].sort() }
  },

  // ===== Creator contacts (Zalo outreach; nothing is sent from here) =====

  /**
   * Reads the profile (bio + "shared contact info" flag) of up to 50 creators inside the shop's
   * logged-in backend, one request every 1.5-2.5 s, and keeps any Zalo / phone / email found in the bio.
   */
  async fetchContacts(payload: { shopId: string; creators: Array<{ creatorId: string; handle: string }> }): Promise<CreatorHubFetchContactsResult> {
    ensureStartup()
    const shop = requireShop(payload.shopId)
    const creators = (payload.creators || []).filter((item) => /^\d+$/.test(String(item.creatorId || ''))).slice(0, 50)
    if (!creators.length) throw new Error('CREATOR_HUB_CREATOR_REQUIRED')
    if (discovering.has(shop.id)) throw new Error('CREATOR_HUB_DISCOVER_RUNNING')
    discovering.add(shop.id)
    const result: CreatorHubFetchContactsResult = { checked: 0, failed: 0, withZalo: 0, withPhone: 0, withEmail: 0, onBackend: 0 }
    try {
      const params: Record<string, string> = { shop_region: shop.region }
      if (shop.shopId) params.oec_seller_id = shop.shopId
      await withAffiliatePage(target(shop), 'affiliate/creator', async (first, next) => {
        let contents = first
        for (const [index, creator] of creators.entries()) {
          if (index > 0) await new Promise((resolve) => setTimeout(resolve, 1500 + Math.round(Math.random() * 1000)))
          if (index > 0) contents = await next()
          try {
            const parsed = parseProfile(await pageApi(contents, { method: 'POST', path: '/api/v1/oec/affiliate/creator/marketplace/profile', query: params, body: profileBody(creator.creatorId) }))
            const id = `${shop.id}:${creator.creatorId}`
            const contact = creatorHubRepo.saveContact(mergeBioContact(creatorHubRepo.getContact(id), { shopId: shop.id, creatorId: creator.creatorId, handle: parsed.handle || creator.handle, bio: parsed.bio, contactInfoAvailable: parsed.contactInfoAvailable, now: Date.now() }))
            result.checked += 1
            if (contact.zalo) result.withZalo += 1
            if (contact.phone) result.withPhone += 1
            if (contact.email) result.withEmail += 1
            if (contact.contactInfoAvailable) result.onBackend += 1
          } catch (error) {
            if (String((error as Error)?.message).includes('LOGIN_EXPIRED')) throw error
            console.warn('[creator-hub] profile read failed', { message: (error as Error)?.message })
            result.failed += 1
          }
        }
      })
      return result
    } catch (error) {
      if (String((error as Error)?.message).includes('LOGIN_EXPIRED')) await markLogin(requireShop(shop.id), 'expired')
      throw error
    } finally {
      discovering.delete(shop.id)
    }
  },

  saveContact(input: CreatorHubContactInput) {
    requireShop(input.shopId)
    const creatorId = String(input.creatorId || '').trim()
    if (!creatorId) throw new Error('CREATOR_HUB_CREATOR_REQUIRED')
    const status = input.status && CREATOR_HUB_CONTACT_STATUSES.includes(input.status) ? input.status : undefined
    const id = `${input.shopId}:${creatorId}`
    return creatorHubRepo.saveContact(applyContactInput(creatorHubRepo.getContact(id), { ...input, creatorId, status }, Date.now()))
  },

  /** Records that a message went out (the user sends it in Zalo); a new contact moves to "contacted". */
  logContact(payload: { shopId: string; creatorId: string; handle: string; channel: CreatorHubContactChannel; note?: string }) {
    requireShop(payload.shopId)
    const creatorId = String(payload.creatorId || '').trim()
    if (!creatorId) throw new Error('CREATOR_HUB_CREATOR_REQUIRED')
    const now = Date.now()
    const id = `${payload.shopId}:${creatorId}`
    const previous = creatorHubRepo.getContact(id) || applyContactInput(undefined, { shopId: payload.shopId, creatorId, handle: payload.handle }, now)
    const channel: CreatorHubContactChannel = ['zalo', 'email', 'phone', 'other'].includes(payload.channel) ? payload.channel : 'other'
    return creatorHubRepo.saveContact({
      ...previous,
      status: previous.status === 'none' ? 'contacted' : previous.status,
      lastContactAt: now,
      log: [{ at: now, channel, note: payload.note ? String(payload.note).slice(0, 200) : undefined }, ...previous.log].slice(0, 50),
      updatedAt: now,
    })
  },

  listTemplates(): CreatorHubMessageTemplate[] {
    return creatorHubRepo.getTemplates() ?? DEFAULT_TEMPLATES.map((item) => ({ ...item, updatedAt: 0 }))
  },

  saveTemplate(payload: { id?: string; name: string; body: string }) {
    const name = String(payload.name || '').trim().slice(0, 40)
    const body = String(payload.body || '').trim().slice(0, 2000)
    if (!name || !body) throw new Error('CREATOR_HUB_TEMPLATE_REQUIRED')
    const list = creatorHubService.listTemplates()
    const id = payload.id && list.some((item) => item.id === payload.id) ? payload.id : randomUUID()
    const next = { id, name, body, updatedAt: Date.now() }
    return creatorHubRepo.saveTemplates(list.some((item) => item.id === id) ? list.map((item) => (item.id === id ? next : item)) : [...list, next])
  },

  removeTemplate(id: string) {
    return creatorHubRepo.saveTemplates(creatorHubService.listTemplates().filter((item) => item.id !== id))
  },

  /** Opens the creator's page in the shop's backend window (to read contact info the platform shows there). */
  async openCreatorBackend(payload: { shopId: string; creatorId: string }) {
    const creatorId = String(payload.creatorId || '')
    if (!/^\d+$/.test(creatorId)) throw new Error('CREATOR_HUB_CREATOR_REQUIRED')
    return creatorHubService.openBackend(payload.shopId, `affiliate/creator/detail?cid=${creatorId}`)
  },

  setPoolStar(payload: { ids: string[]; starred: boolean }) {
    const ids = (payload.ids || []).map(String).filter(Boolean)
    creatorHubRepo.setPoolStar(ids, Boolean(payload.starred))
    return { ok: true as const, count: ids.length }
  },

  removePool(ids: string[]) {
    const list = (ids || []).map(String).filter(Boolean)
    creatorHubRepo.removePool(list)
    return { ok: true as const, count: list.length }
  },

  // ===== 第一期「找人」：达人广场 / 快速选人 / 指定达人 / 名单 / 我的达人 / 导出 =====

  marketBrowse(payload: { query: CreatorHubMarketQuery; rules?: Partial<CreatorHubExclusions>; page: number }) {
    ensureStartup()
    return market.browse(payload.query, payload.rules, payload.page)
  },
  marketPickStart(payload: { query: CreatorHubMarketQuery; rules?: Partial<CreatorHubExclusions>; count: number }) {
    ensureStartup()
    return market.startPick(payload.query, payload.rules, payload.count)
  },
  marketPickProgress(shopId: string) { return market.pickProgress(shopId) },
  marketWarm(shopId: string) { ensureStartup(); void market.warm(requireShop(shopId).id) },
  marketPickStop(shopId: string) { market.stopPick(shopId) },
  marketPickResult(shopId: string) { return market.pickResult(shopId) },

  importStart(payload: { shopId: string; text: string }) {
    ensureStartup()
    return market.startImport(requireShop(payload.shopId).id, String(payload.text || '').slice(0, 200_000))
  },
  importProgress(shopId: string) { return market.importProgress(shopId) },
  importStop(shopId: string) { market.stopImport(shopId) },
  /** Excel / CSV 文件内容（界面读好传来的字节）→ 里面的账号 / 链接 / ID 文字 */
  /** 平台额度（邀约 24 小时还能建几个、私信新达人本周还剩几位）；5 分钟内用缓存 */
  async platformQuota(shopId: string, fresh = false) {
    const cached = quotaCache.get(shopId)
    if (!fresh && cached && Date.now() - cached.at < 5 * 60_000) return cached
    const shop = requireShop(shopId)
    const params: Record<string, string> = { shop_region: shop.region }
    if (shop.shopId) params.oec_seller_id = shop.shopId
    try {
      const quota = await withKeptPage(target(shop), async (contents) => parsePlatformQuota(await pageApi(contents, { method: 'POST', path: '/api/v1/oec/affiliate/seller/quota/info', query: params, body: {} })))
      if (quota) quotaCache.set(shopId, quota)
      return quota || cached || null
    } catch (error) {
      console.log('[creator-hub] quota read failed', { shopId, error: String((error as Error)?.message || error).slice(0, 120) })
      return cached || null
    }
  },

  /** 竞品达人：竞店分析（FastMoss）里给对手带货的达人，按店铺分 */
  competitorCreators() {
    return listCompetitorCreators()
  },

  importFileText(payload: { name: string; data: Uint8Array | number[] }) {
    const bytes = payload.data instanceof Uint8Array ? payload.data : Uint8Array.from(payload.data || [])
    return { text: creatorTokensFromFile(String(payload.name || ''), bytes) }
  },

  /** 把达人广场 / 导入找到的人存进达人库（可选放进某个名单，或新建一个名单） */
  saveToLibrary(payload: { shopId: string; ids: string[]; listId?: string; newListName?: string; source: 'market' | 'import' }) {
    const shop = requireShop(payload.shopId)
    const rows = market.rawRows(shop.id, (payload.ids || []).map(String))
    if (!rows.length) throw new Error('CREATOR_HUB_LIBRARY_NOTHING')
    const saved = creatorHubRepo.upsertPool(rows, payload.source === 'import' ? 'Import' : 'Market')
    let listId = payload.listId
    const name = String(payload.newListName || '').trim().slice(0, 40)
    if (!listId && name) listId = creatorHubService.createList(name).id
    if (listId) creatorHubRepo.setListMembers(rows.map((row) => row.id), listId, true)
    if (payload.source === 'import') market.clearImport(shop.id)
    decorateCache.delete(shop.id)
    return { ...saved, listId }
  },

  listLists(shopId?: string): CreatorHubListSummary[] {
    const counts = creatorHubRepo.listCounts(shopId)
    return creatorHubRepo.listLists().map((list) => ({ ...list, count: counts.get(list.id) || 0 }))
  },
  createList(name: string): CreatorHubList {
    const trimmed = String(name || '').trim().slice(0, 40)
    if (!trimmed) throw new Error('CREATOR_HUB_LIST_NAME_REQUIRED')
    const existing = creatorHubRepo.listLists().find((item) => item.name === trimmed)
    if (existing) return existing
    const now = Date.now()
    return creatorHubRepo.saveList({ id: randomUUID(), name: trimmed, createdAt: now, updatedAt: now })
  },
  renameList(payload: { id: string; name: string }) {
    const list = creatorHubRepo.listLists().find((item) => item.id === payload.id)
    const trimmed = String(payload.name || '').trim().slice(0, 40)
    if (!list || !trimmed) throw new Error('CREATOR_HUB_LIST_NAME_REQUIRED')
    return creatorHubRepo.saveList({ ...list, name: trimmed, updatedAt: Date.now() })
  },
  removeList(id: string) { creatorHubRepo.removeList(id) },
  setListMembers(payload: { ids: string[]; listId: string; member: boolean }) {
    return { changed: creatorHubRepo.setListMembers((payload.ids || []).map(String), payload.listId, Boolean(payload.member)) }
  },

  /** 我的达人：和本店有过往来的人（申请过样品、合作过、带过货、被我们邀约 / 私信过） */
  async listMyCreators(shopId?: string) {
    const marks = await outreachMarks(shopId)
    const replied = new Set(creatorHubRepo.listContacts(shopId).filter((item) => item.status === 'replied' || item.status === 'agreed').map((item) => item.id))
    const rows = buildMyCreators(creatorHubService.listCrm(shopId), marks, replied)
    // 只被邀约 / 私信过的人：从达人库补上名字和头像；再补上联系方式、类目、受众（「有联系方式」分组和找相似用）
    const pool = new Map(creatorHubRepo.poolByIds(rows.map((row) => row.key)).map((row) => [row.id, row]))
    const contacts = new Map(creatorHubRepo.listContacts(shopId).map((item) => [item.id, item]))
    return rows.map((row) => {
      const known = pool.get(row.key)
      const contact = contacts.get(row.key)
      const extra = {
        hasContact: Boolean(contact?.zalo || contact?.phone || contact?.email || contact?.contactInfoAvailable),
        categories: known?.categories,
        topGender: known?.topGender,
      }
      if (row.creatorHandle || !known) return { ...row, ...extra }
      return { ...row, ...extra, creatorHandle: known.handle, creatorNickname: known.nickname, creatorAvatar: known.avatar, followers: known.followers }
    })
  },

  /** 导出达人（表头和内容由界面按当前语言准备好），弹框让用户选保存位置 */
  listContacts() { return creatorHubRepo.listContacts() },
  async exportCreators(input: CreatorHubExportInput) {
    const { dialog, BrowserWindow } = await import('electron')
    const ext = input.format === 'csv' ? 'csv' : 'xlsx'
    const safeName = String(input.fileName || 'creators').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80)
    const owner = BrowserWindow.getFocusedWindow()
    const options = { defaultPath: `${safeName}.${ext}`, filters: [{ name: ext === 'csv' ? 'CSV' : 'Excel', extensions: [ext] }] }
    const picked = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return { saved: false as const }
    const content = creatorSheetContent({ ...input, format: ext })
    const { writeFile } = await import('node:fs/promises')
    await writeFile(picked.filePath, content.data)
    return { saved: true as const, path: picked.filePath, count: content.count }
  },

  /** Everything known about one creator in one shop: pool data, CRM row, samples, videos and orders. */
  async getCreatorDetail(payload: { shopId: string; creatorId?: string; handle?: string }): Promise<CreatorHubCreatorDetail> {
    const shopId = requireShop(payload.shopId).id
    const creatorId = String(payload.creatorId || '').trim()
    const handle = String(payload.handle || '').trim().toLowerCase()
    if (!creatorId && !handle) throw new Error('CREATOR_HUB_CREATOR_REQUIRED')
    const matches = (row: { creatorId: string; creatorHandle?: string; handle?: string }) =>
      (creatorId && row.creatorId === creatorId) || (handle && String(row.creatorHandle ?? row.handle ?? '').toLowerCase() === handle)
    // 只读这一个人：达人库按编号（没有就按账号）找，订单在索引里直接合计
    const saved = (creatorId && creatorHubRepo.getPoolCreator(`${shopId}:${creatorId}`)) || (handle && creatorHubRepo.poolByHandle(shopId, handle)) || undefined
    const orders = await creatorHubRepo.creatorOrderTotals(shopId, [creatorId, saved?.creatorId || ''], handle)
    const crmRows = creatorHubService.listCrm(shopId)
    const allSamples = creatorHubRepo.listSamples(shopId)
    const pool = saved && buildPool({ pool: [saved], crm: crmRows, profiles: creatorHubRepo.listProfiles(shopId), samples: allSamples, contacts: creatorHubRepo.listContacts(shopId) })[0]
    const crm = crmRows.find((row) => matches(row))
    const samples = allSamples.filter((row) => matches(row) || (pool && row.creatorHandle.toLowerCase() === pool.handle.toLowerCase()))
    const videos = creatorHubRepo.listVideos(shopId).filter((row) => matches(row) || (pool && (row.creatorId === pool.creatorId || row.creatorHandle.toLowerCase() === pool.handle.toLowerCase())))
    const contact = creatorHubRepo.listContacts(shopId).find((row) => matches(row) || (pool && row.creatorId === pool.creatorId))
    return {
      pool,
      crm,
      contact,
      samples,
      videos,
      orders,
    }
  },
}
