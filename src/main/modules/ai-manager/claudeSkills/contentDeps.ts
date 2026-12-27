/** 出片、审核、发布这几类技能共用的依赖：全部接软件已有的服务，测试里可以换掉 */
import { stat } from 'node:fs/promises'
import type { JobCost } from './contentCost'
import type { HotSongs } from './contentMusic'
import type { AiManagerAction, AiManagerSettings } from '../../../../shared/aiManager'
import type { AutoPublishPost } from '../../../../shared/autoPublish'
import type { ProductionHold, ProductionWait } from '../../../../shared/dailyProduction'
import { codeFromTitle, isValidProductCode, normalizeProductCode } from '../../../../shared/productCode'
import type { MatrixAccountSettings } from '../../../../shared/publishMatrix'
import type { StoreProductRow } from '../../../../shared/storeProducts'
import type { ViralShootJob } from '../../../../shared/viralShoot'
import type { ContentItem, ReviewRecord } from '../../content-hub/types'
import type { Product } from '../../products/types'
import type { CreatokMusic, CreatokPublishTask } from '../../tiktok-publisher/types'
import type { ClaudeDoRecord } from '../claudeDo'
import type { GuardClipInput } from '../publishGuard'
import type { ProductionWork } from '../dailyProduction'
import type { OwnCreative } from '../ownVideos'
import type { ClaudeSkillContext } from './types'

export type Guard = { hold?: ProductionHold; monthTasks: number; /** 店长的数据没算出来，护栏看不了 */ unknown?: boolean }
export type ContentDeps = {
  /** 以前办过的指令：查你点头的原话、今天重做过几次 */
  orders: () => Promise<ClaudeDoRecord[]>
  settings: () => Promise<AiManagerSettings>
  saveProduction: (production: AiManagerSettings['production']) => Promise<AiManagerSettings>
  products: () => Promise<Product[]>
  // 出片
  jobs: () => Promise<ViralShootJob[]>
  /** 剧情创意的文案、有没有人说话 */
  story: (ref: string) => Promise<{ caption: string; speech: boolean; language?: string } | null>
  createJob: (input: { referencePath: string; productId: string; sourceRef?: string; lessons?: string[] }) => Promise<ViralShootJob>
  startJob: (id: string, captions?: string[]) => Promise<ViralShootJob>
  stopJob: (id: string) => Promise<ViralShootJob>
  retryJob: (id: string) => Promise<ViralShootJob>
  lessons: (product: Product) => Promise<string[]>
  guard: () => Promise<Guard>
  /** 占一个正在开的名额：店长同时出片时看得到，不会一起多开 */
  starting: <T>(run: () => Promise<T>) => Promise<T>
  /** 今天开过的（店长的和 Claude 的），按开拍时间算 */
  usedToday: (now: number) => Promise<{ works: ProductionWork[]; taken: ProductionWork[]; starting: number }>
  markStart: (ref: string, at: number) => Promise<unknown>
  recordAction: (action: AiManagerAction) => Promise<unknown>
  waiting: (productId: string) => Promise<ProductionWait | undefined>
  pendingReviews: () => Promise<number>
  spentToday: () => Promise<number | null>
  /** 每个任务记在账上的花费；账本里没有的不在里面 */
  costs: () => Promise<Map<string, JobCost>>
  // 审核
  records: () => Promise<ReviewRecord[]>
  content: (ref: string) => Promise<ContentItem | null>
  /** 成片文件的时间：看完之后又重新合成过，就不能按原来看的那条审 */
  stamp: (path: string) => Promise<string>
  decide: (input: { ref: string; decision: 'approved' | 'daily' | 'redo'; reason?: string; note: string; by?: 'auto' }) => Promise<unknown>
  // 发布
  tasks: () => Promise<CreatokPublishTask[]>
  accounts: () => Promise<Array<{ uid: string; name: string }>>
  rules: () => Promise<MatrixAccountSettings[]>
  storeProducts: (input: { code?: string; productIds?: string[] }) => Promise<StoreProductRow[]>
  inShowcase: (productId: string, uid: string) => Promise<boolean | undefined>
  song: (musicId: string, uid: string) => Promise<{ music?: CreatokMusic; later?: boolean }>
  /** 只读以前查过存下来的，不联网 */
  hotSongs: (market: string) => Promise<HotSongs>
  /** 去音乐库多查几首热门的，一次最多查 tries 首 */
  warmMusic: (market: string, uid: string, tries: number) => Promise<{ ready: CreatokMusic[]; later: number }>
  media: (path: string) => Promise<{ durationSec: number; hasAudio?: boolean }>
  autoPosts: () => Promise<AutoPublishPost[]>
  /** 自动发布里的那条，按成片编号或任务编号找 */
  autoPost: (key: string) => Promise<AutoPublishPost | undefined>
  autoMove: (taskId: string, scheduleAt: string) => Promise<unknown>
  autoSent: (ref: string) => Promise<boolean>
  autoCancel: (ref: string) => Promise<unknown>
  /** 同一批画面只发同一个号、和原片太像不发、同一个文件不重复发 */
  clipBlock: (clip: GuardClipInput, uid: string, tasks: CreatokPublishTask[], settings: AiManagerSettings) => Promise<string>
  createTask: (path: string, fields: Partial<CreatokPublishTask>) => Promise<CreatokPublishTask>
  updateTask: (id: string, patch: Partial<CreatokPublishTask>) => Promise<unknown>
  submit: (id: string) => Promise<CreatokPublishTask | undefined>
  // 成绩
  ads: (videoIds: string[], now: number) => Promise<{ creatives: OwnCreative[]; shop: { cost: number; revenue: number; orders: number }; currency: string }>
}

const viral = async () => (await import('../../viral-shoot/service')).viralShootService
const manager = async () => (await import('../service')).aiManager
const inbox = async () => (await import('../../content-hub/reviewInbox')).reviewInbox
const publisher = async () => (await import('../../tiktok-publisher/service')).creatokPublisherService
const auto = async () => (await import('../autoPublish')).autoPublish
const store = async () => (await import('../../store-products/service')).storeProductsService

const defaults: ContentDeps = {
  orders: async () => (await import('../claudeDo')).claudeDo.records(),
  settings: async () => (await manager()).settings(),
  saveProduction: async (production) => (await manager()).saveSettings({ production }),
  products: async () => (await import('../../products/repo')).productsRepo.list(),
  jobs: async () => (await viral()).list(),
  story: async (ref) => {
    const { findStory, storyCaption, storySpeaks } = await import('../../content-hub/storyLinks')
    const job = await findStory({ ref })
    return job ? { caption: storyCaption(job), speech: storySpeaks(job), language: job.language } : null
  },
  createJob: async (input) => (await viral()).create(input),
  startJob: async (id, captions) => (await viral()).start(id, captions ? { captions } : {}),
  stopJob: async (id) => (await viral()).stop(id),
  retryJob: async (id) => (await viral()).retry(id, { notYou: true }),
  lessons: async (product) => {
    const { shootKindOf } = await import('../../../../shared/viralKinds')
    const kind = shootKindOf(product)
    return kind ? (await import('../productionSources')).lessonsForKind(kind, product.id) : []
  },
  guard: async () => {
    const state = await (await manager()).glance()
    return { hold: state.production?.hold, monthTasks: state.stats.tasksThisMonth, unknown: !state.production }
  },
  starting: async (run) => (await import('../dailyProduction')).dailyProduction.starting(run),
  usedToday: async (now) => (await import('../dailyProduction')).dailyProduction.usedToday(now),
  markStart: async (ref, at) => (await import('../claudeShoots')).claudeShoots.mark(ref, at),
  recordAction: async (action) => (await manager()).recordAction(action),
  waiting: async (productId) => (await (await import('../dailyProduction')).dailyProduction.waiting(Date.now())).get(productId),
  pendingReviews: async () => (await (await inbox()).counts()).pending,
  spentToday: async () => {
    try {
      return (await (await import('../../clone/spendLog')).readSpend(new Date().setHours(0, 0, 0, 0))).entries.reduce((sum, item) => sum + (item.own ? 0 : item.credits || 0), 0)
    } catch { return null }
  },
  costs: async () => (await import('./contentCost')).readJobCosts(),
  records: async () => (await inbox()).records(),
  content: async (ref) => (await import('../../content-hub/contentIndex')).contentIndex.get(ref),
  stamp: async (path) => String(Math.round((await stat(path)).mtimeMs)),
  decide: async (input) => {
    // 走界面同一个入口，收件箱会跟着刷新；不是你亲自看的，不进品牌记忆
    const decision = { ...input, learn: false }
    return (await import('../../content-hub/service')).contentHubService.decideReview(decision)
  },
  tasks: async () => (await import('../../tiktok-publisher/repo')).creatokPublisherRepo.list(),
  accounts: async () => (await publisher()).connections(),
  rules: async () => (await import('../../tiktok-publisher/matrix')).publishMatrixService.accounts(),
  storeProducts: async ({ code, productIds }) => (code ? (await store()).style(code) : (await store()).byProductIds(productIds || [])),
  inShowcase: async (productId, uid) => (await import('../../tiktok-publisher/showcase')).inShowcase(productId, uid),
  song: async (musicId, uid) => (await import('../../content-hub/hitMusic')).hitMusic.song(musicId, uid),
  hotSongs: async (market) => (await import('./contentMusic')).readHotSongs(market),
  warmMusic: async (market, uid, tries) => (await import('../../content-hub/hitMusic')).hitMusic.warm(market, uid, tries),
  media: async (path) => (await import('../../ffmpeg/probe')).probeMedia(path),
  autoPosts: async () => (await (await auto()).view()).posts,
  autoPost: async (key) => (await auto()).find(key),
  autoMove: async (taskId, scheduleAt) => (await auto()).move(taskId, scheduleAt),
  autoSent: async (ref) => (await auto()).isSent(ref),
  autoCancel: async (ref) => (await auto()).cancel(ref),
  clipBlock: async (clip, uid, tasks, settings) => (await import('../autoPublish')).publishBlock(clip, uid, tasks, settings.autoPublish),
  createTask: async (path, fields) => (await (await publisher()).createDraftsFromPaths({ paths: [path], defaults: fields }))[0]!,
  updateTask: async (id, patch) => (await publisher()).updateTask(id, patch),
  submit: async (id) => (await (await publisher()).submit([id]))[0],
  ads: async (videoIds, now) => {
    const [{ gmvMaxRepo }, { prepareAdMoney }, { aiManagerDayKey }] = await Promise.all([import('../../tiktok-gmv-max/sqlite'), import('../../tiktok-gmv-max/adCurrency'), import('../../../../shared/aiManager')])
    const money = await prepareAdMoney()
    const shop = gmvMaxRepo.productDailyRange(aiManagerDayKey(now - 29 * 86_400_000), aiManagerDayKey(now)).reduce((sum, row) => ({ cost: sum.cost + row.cost, revenue: sum.revenue + row.revenue, orders: sum.orders + row.orders }), { cost: 0, revenue: 0, orders: 0 })
    return { creatives: gmvMaxRepo.creativeTotalsByIds(videoIds), shop, currency: money.currency }
  },
}

/** 换依赖只改里面的内容，别的文件拿着的还是同一个 */
export const deps: ContentDeps = { ...defaults }
export function setContentSkillsTestDependencies(next: Partial<ContentDeps>) { Object.assign(deps, defaults, next) }

export const text = (value: unknown, max = 200) => String(value ?? '').trim().slice(0, max)
export const need = (ok: unknown, message: string) => { if (!ok) throw new Error(message) }
export const errorText = (error: unknown) => text((error as Error)?.message || error) || '没说原因'
/** 查了半天才动手：动手前再看一眼开关有没有被关掉 */
export const needOn = async (context: ClaudeSkillContext) => need(!context.stillOn || await context.stillOn(), '开关刚刚关掉了，没做')
export const when = (at: number) => new Date(at).toLocaleString('sv-SE').slice(0, 16)
export const dayStart = (at: number) => new Date(at).setHours(0, 0, 0, 0)

/** 商品的款号：先认登记的款号，没登记才看名字；两个写的不一样就说不清 */
export function codeOfProduct(product: Pick<Product, 'name' | 'code'>): { code: string; conflict?: string } {
  const own = normalizeProductCode(product.code)
  const named = codeFromTitle(product.name) || (isValidProductCode(product.name) ? normalizeProductCode(product.name) : '')
  return own && named && own !== named ? { code: own, conflict: named } : { code: own || named }
}

/** 按款号找商品：要完全对上，而且只有一个 */
export async function productOf(value: unknown): Promise<Product> {
  const code = normalizeProductCode(text(value, 40))
  const hits = (await deps.products()).map((product) => ({ product, ...codeOfProduct(product) })).filter((item) => code && (item.code === code || item.conflict === code))
  if (hits.length !== 1) throw new Error(hits.length > 1 ? `有 ${hits.length} 个商品都对得上款号 ${code}` : `商品库里没有款号「${code}」`)
  const [hit] = hits
  if (hit!.conflict) throw new Error(`这个商品登记的款号是 ${hit!.code}，名字里写的是 ${hit!.conflict}，对不准，先到商品库改一致`)
  return hit!.product
}
