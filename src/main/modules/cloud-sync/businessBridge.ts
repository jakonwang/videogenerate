import { createHash } from 'node:crypto'
import type { BusinessCreative, BusinessCreators, BusinessInsights, BusinessShops, SyncBusinessDigest } from '../../../shared/cloud/selling'

/**
 * 经营摘要：把电脑端的经营数据、达人中心、tk创意室整理成一份小摘要给手机看。
 * 每个模块各自取数，没开通 / 出错的模块直接跳过，不影响其它模块。
 * 数据源以接口注入，测试时不用加载这些大模块。
 */

export type BusinessSources = {
  /** 每个店铺是什么时候加进这台电脑的：换过店主时用来分清是谁的 */
  origins?: () => Promise<Array<{ id: string; createdAt: number }>>
  insights?: () => Promise<{
    rangeDays: number
    lines: Array<{ line: string; produced: number; approved: number; redo: number; published: number; approvalRate: number }>
    topProducts: Array<{ productName: string; produced: number; approved: number; published: number }>
    topRedoReasons: Array<{ reason: string; count: number }>
    publish: { total: number; published: number; failed: number; draft: number }
    recommendations: string[]
  }>
  creators?: () => Promise<{ totals: Omit<BusinessCreators, 'shopCount'> & { awaitingOverdue: number } & Record<string, unknown>; shops: unknown[] }>
  shops?: () => Promise<BusinessShops>
  creative?: () => Promise<Array<{ id: string; productName?: string; status: string; totalShots: number; completedShots: number; failedShots: number; lastError?: string; createdAt: number }>>
}

async function safely<T>(load: (() => Promise<T>) | undefined): Promise<T | undefined> {
  if (!load) return undefined
  try {
    return await load()
  } catch {
    return undefined // module not set up on this computer
  }
}

export async function buildBusinessDigest(sources: BusinessSources, now = Date.now()): Promise<SyncBusinessDigest> {
  const [insights, creators, creative, shops] = await Promise.all([
    safely(sources.insights),
    safely(sources.creators),
    safely(sources.creative),
    safely(sources.shops),
  ])
  const digest: SyncBusinessDigest = { generatedAt: now }
  if (shops && shops.shops.length) digest.shops = shops

  if (insights && (insights.lines.some((line) => line.produced > 0) || insights.publish.total > 0)) {
    digest.insights = {
      rangeDays: insights.rangeDays,
      lines: insights.lines.map(({ line, produced, approved, redo, published, approvalRate }) => ({ line, produced, approved, redo, published, approvalRate })),
      topProducts: insights.topProducts.slice(0, 8).map(({ productName, produced, approved, published }) => ({ productName, produced, approved, published })),
      topRedoReasons: insights.topRedoReasons.slice(0, 5),
      publish: insights.publish,
      recommendations: insights.recommendations.slice(0, 6),
    } satisfies BusinessInsights
  }

  if (creators && creators.shops.length) {
    const t = creators.totals
    digest.creators = {
      shopCount: creators.shops.length,
      gmv: t.gmv,
      previousGmv: t.previousGmv,
      commission: t.commission,
      orders: t.orders,
      previousOrders: t.previousOrders,
      itemsSold: t.itemsSold,
      videos: t.videos,
      lives: t.lives,
      creatorsWithSales: t.creatorsWithSales,
      creatorsPosting: t.creatorsPosting,
      pendingReview: t.pendingReview,
      awaitingContent: t.awaitingContent,
      overdueSamples: t.awaitingOverdue,
      fulfillmentRate: t.fulfillmentRate,
      sampleFunnel: t.sampleFunnel,
    } satisfies BusinessCreators
  }

  if (creative && creative.length) {
    const sorted = [...creative].sort((a, b) => b.createdAt - a.createdAt)
    digest.creative = {
      total: creative.length,
      running: creative.filter((task) => task.status === 'running').length,
      needsAttention: creative.filter((task) => task.status === 'requires_manual' || task.status === 'failed').length,
      completed: creative.filter((task) => task.status === 'completed').length,
      recent: sorted.slice(0, 15).map((task) => ({
        id: task.id,
        productName: task.productName || '未命名',
        status: task.status,
        totalShots: task.totalShots,
        completedShots: task.completedShots,
        failedShots: task.failedShots,
        lastError: task.lastError?.slice(0, 160),
        createdAt: task.createdAt,
      })),
    } satisfies BusinessCreative
  }
  return digest
}

export function businessFingerprint(digest: SyncBusinessDigest) {
  const { generatedAt: _generatedAt, ...content } = digest
  return createHash('sha1').update(JSON.stringify(content)).digest('hex')
}

export function isEmptyBusinessDigest(digest: SyncBusinessDigest) {
  return !digest.insights && !digest.creators && !digest.creative && !digest.shops
}

/** 同步每分钟跑一次，达人数据要整份重算（约 0.1 秒、在主线程）：最多 5 分钟算一次 */
const CREATORS_REFRESH_MS = 5 * 60_000
let creatorsCache: { at: number; value: any } | null = null

/** 默认数据源：按需加载电脑端各模块（只在需要时才加载） */
export const DEFAULT_BUSINESS_SOURCES: BusinessSources = {
  origins: async () => (await import('../tiktok-creator-hub/repo')).creatorHubRepo.listShops().map(({ id, createdAt }) => ({ id, createdAt })),
  insights: async () => (await import('../content-hub/service')).contentHubService.insights(7),
  creators: async () => {
    if (!creatorsCache || Date.now() - creatorsCache.at > CREATORS_REFRESH_MS) creatorsCache = { at: Date.now(), value: await (await import('../tiktok-creator-hub/service')).creatorHubService.getOverview() }
    return creatorsCache.value
  },
  creative: async () => (await import('../tiktok-creative-studio/service')).tiktokCreativeStudioService.listDigestRows(),
  shops: async () => (await import('../seller-inventory/service')).sellerInventoryService.businessDigest(),
}
