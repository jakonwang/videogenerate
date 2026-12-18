/** 一键上新 · 自动发：设置和发布计划页用的类型（主进程 product-launch/publish.ts 产出，界面和手机端共用） */
import type { ListingLogistics } from './listingDraft'
import type { MatrixAccountSettings } from './publishMatrix'
import type { LaunchListingState, LaunchMarket, LaunchPost, LaunchTargets } from './productLaunch'

export type LaunchPublishSettings = {
  /** 每个国家默认发到哪（新建上新时带出来） */
  targets: LaunchTargets
  /** 上架默认的包裹重量尺寸、库存 */
  logistics: ListingLogistics
  stock: number
  /** 全自动要先点「我知道风险」 */
  autoAck?: boolean
  /** 全部暂停：一条都不提交 */
  paused?: boolean
  /** 每个号连着失败几次 */
  failures?: Record<string, number>
}

/** supported：这台机器能不能自动发（服务器引擎 / 网页版不能） */
export type LaunchPublishSettingsView = LaunchPublishSettings & { supported: boolean }

export type LaunchPlanAccount = {
  uid: string
  name: string
  markets: LaunchMarket[]
  settings: MatrixAccountSettings
  failures: number
  /** 从今天起 7 天，每天排了几条（含这次上新以外的） */
  days: number[]
}

type Where = { jobId: string; itemId: string; productName: string; thumb?: string }
export type LaunchPlanPost = LaunchPost & Where
export type LaunchPlanListing = LaunchListingState & Where

export type LaunchPublishPlan = {
  paused: boolean
  autoAck: boolean
  accounts: LaunchPlanAccount[]
  posts: LaunchPlanPost[]
  listings: LaunchPlanListing[]
  /** 今天 0 点（days[0] 是这一天） */
  dayStart: number
}

/** 发布计划顶上的几个数 */
export function launchPlanSummary(plan: Pick<LaunchPublishPlan, 'posts' | 'listings'>) {
  const count = (status: LaunchPost['status'][]) => plan.posts.filter((post) => status.includes(post.status)).length
  return {
    approval: count(['approval']),
    waiting: count(['product', 'ready']),
    scheduled: count(['scheduled']),
    published: count(['published']),
    failed: count(['failed']),
    listingsLive: plan.listings.filter((entry) => entry.status === 'live').length,
    listingsReview: plan.listings.filter((entry) => ['queued', 'review'].includes(entry.status)).length,
    listingsMissing: plan.listings.filter((entry) => entry.status === 'missing').length,
  }
}
