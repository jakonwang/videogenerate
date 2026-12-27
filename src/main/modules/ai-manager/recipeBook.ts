/**
 * 每条自己做的成片留一份配方，发出去后把成绩补上去（任务删了、达人中心只留 28 天，这里还在）。
 * 只读别处的数据，只写自己这一份账。
 */
import { kindOfTitle, referenceIdOf, type ProductionResult } from '../../../shared/dailyProduction'
import type { AiManagerOwnLearning, OwnRecipe } from '../../../shared/ownLearning'
import type { ViralShootJob } from '../../../shared/viralShoot'
import { shootKindOf, type ViralKind } from '../../../shared/viralKinds'
import { createJsonStore } from '../content-hub/stores'
import { withPast } from '../content-hub/reviewPast'
import { isStoryRef } from '../content-hub/storyLinks'
import type { ReviewRecord } from '../content-hub/types'
import { postedAtOf } from '../mix-studio/postMatch'
import type { CreatokPublishTask } from '../tiktok-publisher/types'
import { avoidReferences, learningView, recipeResults, refOfPost, rejectionsFrom, sceneOf, sureVideoId, uniqueVideos, withAvoid } from './ownLearning'
import type { OwnNumbers } from './heavyReads'
import type { OwnCreative } from './ownVideos'

const DAY = 86_400_000
const KEEP_MS = 400 * DAY
/** postId：这一行是哪条发布任务的成绩 */
type Row = OwnRecipe & { at: number; postId?: string }
const store = createJsonStore<{ schemaVersion: 1; recipes: Record<string, Row> }>('ai-manager-recipes.json', () => ({ schemaVersion: 1, recipes: {} }), (db) => ({
  schemaVersion: 1,
  recipes: db?.recipes && typeof db.recipes === 'object' ? db.recipes : {},
}))

type Product = { id: string; code: string; kind: ViralKind | null; tiktokIds: string[] }
type HubVideo = { itemId: string; productIds: string[]; views: number; orders: number }
export type RecipeInput = {
  now: number
  jobs: ViralShootJob[]
  posts: CreatokPublishTask[]
  hub: HubVideo[]
  creatives: OwnCreative[]
  products: Product[]
}

export function recipeOfJob(job: ViralShootJob): OwnRecipe {
  const shots = job.card?.shots || []
  const actions = shots.length ? shots.map((shot) => shot.action) : job.actions || []
  return {
    ref: `viral:${job.id}`,
    kind: job.kind || 'earring',
    productId: job.productId,
    code: job.productName,
    reference: referenceIdOf(job.sourceRef),
    opening: actions[0],
    actions: actions.length ? [...new Set(actions)] : undefined,
    scene: sceneOf(job.card?.room),
    face: shots.length ? shots.some((shot) => shot.faceVisible) : undefined,
    durationSec: shots.length ? Math.round(shots.reduce((sum, shot) => sum + shot.endSec - shot.startSec, 0) * 10) / 10 : undefined,
  }
}

const known = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>

/** 旧的那份 + 这次读到的：读不到的项留着以前记下的，播放和单数只往上走 */
export function mergeRecipes(saved: Record<string, Row>, input: RecipeInput): Record<string, Row> {
  const out: Record<string, Row> = Object.fromEntries(Object.entries(saved).filter(([, item]) => (item.postedAt || item.at) > input.now - KEEP_MS))
  // 没做成的没有配方；做好没发的也记，打回时要知道照的哪条参考
  for (const job of input.jobs) {
    if (job.status !== 'done' && job.status !== 'review') continue
    const ref = `viral:${job.id}`
    out[ref] = { ...out[ref], ...known(recipeOfJob(job)), ref, at: job.createdAt }
  }
  const byTiktok = new Map(input.products.flatMap((item) => item.tiktokIds.map((id) => [id, item] as const)))
  const byId = new Map(input.products.map((item) => [item.id, item]))
  const hub = new Map(input.hub.map((item) => [String(item.itemId), item]))
  const ads = new Map(input.creatives.map((item) => [item.creativeId, item]))
  const names = new Map(input.posts.flatMap((post) => (post.connectionUid && post.connectionName ? [[post.connectionUid, post.connectionName] as const] : [])))
  // 一条发布只占一行：先找它自己那行，再找已经记着这个视频编号的，都没有才新开。同一条成片发了几次，第一次用成片的编号，之后的各记各的
  const byPost = new Map(Object.values(out).flatMap((item) => (item.postId ? [[item.postId, item.ref] as const] : [])))
  const byVideo = new Map(Object.values(out).flatMap((item) => (item.videoId ? [[item.videoId, item.ref] as const] : [])))
  for (const post of [...input.posts].sort((a, b) => a.createdAt - b.createdAt)) {
    if (post.state !== 'published' || post.kind === 'photo' || post.noCart || !post.tiktokVideoId) continue
    const source = refOfPost(post)
    // 剧情创意不是照着爆款拍的：成绩不拿来教爆款复刻
    if (isStoryRef(source)) continue
    const ref = byPost.get(post.id) || byVideo.get(post.tiktokVideoId) || (out[source]?.videoId ? `publish:${post.id}` : source)
    byPost.set(post.id, ref)
    byVideo.set(post.tiktokVideoId, ref)
    const product = byId.get(post.localProductId || '') || byTiktok.get(String(post.productId || ''))
    const own = out[source]
    const seen = hub.get(post.tiktokVideoId)
    const ad = ads.get(post.tiktokVideoId)
    const before = out[ref]
    const same = before?.videoId === post.tiktokVideoId ? before : undefined
    out[ref] = {
      ...(own ? known({ kind: own.kind, productId: own.productId, code: own.code, reference: own.reference, opening: own.opening, actions: own.actions, scene: own.scene, face: own.face, durationSec: own.durationSec }) : {}),
      ...before,
      ...known({ kind: before?.kind || own?.kind || (product ? product.kind || undefined : kindOfTitle(post.productTitle || '') || undefined), productId: own?.productId || product?.id, code: own?.code || product?.code }),
      ref,
      postId: post.id,
      at: before?.at || post.createdAt,
      ...known({ music: post.music?.id ? { id: String(post.music.id), title: String(post.music.title || '') } : undefined, account: post.connectionUid ? { id: post.connectionUid, name: post.connectionName || names.get(post.connectionUid) || '' } : undefined }),
      postedAt: postedAtOf(post.tiktokVideoId),
      videoId: post.tiktokVideoId,
      sure: sureVideoId(post, seen?.productIds.map(String)) || Boolean(same?.sure && seen === undefined && post.postCheck?.status !== 'unknown'),
      views: Math.max(seen?.views || 0, same?.views || 0) || undefined,
      orders: Math.max(ad?.orders || 0, seen?.orders || 0, same?.orders || 0),
      spend: ad?.spend ?? same?.spend ?? 0,
      revenue: ad?.revenue ?? same?.revenue ?? 0,
    }
  }
  return out
}

export type ShopRow = { productId: string; cost: number; revenue: number; orders: number }
/** 少于这么多单，平均数靠不住，这个品类先不下结论 */
const SHOP_MIN_ORDERS = 20
export function shopsByKind(rows: ShopRow[], kindOf: (tiktokId: string) => ViralKind | null) {
  const out: Partial<Record<ViralKind, { cost: number; revenue: number; orders: number }>> = {}
  for (const row of rows) {
    const kind = kindOf(row.productId)
    if (!kind) continue
    const sum = out[kind] ||= { cost: 0, revenue: 0, orders: 0 }
    sum.cost += row.cost
    sum.revenue += row.revenue
    sum.orders += row.orders
  }
  for (const kind of Object.keys(out) as ViralKind[]) if (out[kind]!.orders < SHOP_MIN_ORDERS) delete out[kind]
  return out
}

export function learnFrom(given: { recipes: OwnRecipe[]; records: ReviewRecord[]; shops: ReturnType<typeof shopsByKind>; products: Product[]; now: number }): Learned {
  const input = { ...given, recipes: uniqueVideos(given.recipes), records: given.records.filter((item) => !isStoryRef(item.ref)) }
  const results = withAvoid(recipeResults(input), avoidReferences(input.records, input.recipes, input.now))
  const names = new Map(input.products.map((item) => [item.id, item.code]))
  return {
    results,
    view: learningView({ recipes: input.recipes, results, rejections: rejectionsFrom(withPast(input.records), input.now), unsure: input.recipes.filter((item) => item.videoId && !item.sure).length, nameOf: (id) => names.get(id), now: input.now }),
  }
}

type Learned = { results: ProductionResult[]; view: AiManagerOwnLearning }
let running: Promise<Learned> | null = null
/** 读一遍最新的，补进账里，再算。几处同时要只跑一遍；numbers 是别处刚读好的，免得再读 */
export function ownLearning(now: number, numbers?: OwnNumbers) {
  running ||= run(now, numbers).finally(() => { running = null })
  return running
}

/** 发出去的视频编号 */
export const ownVideoIds = (posts: Array<{ state?: string; tiktokVideoId?: string }>) => [...new Set(posts.flatMap((post) => (post.state === 'published' && post.tiktokVideoId ? [post.tiktokVideoId] : [])))]
/** 投放、达人中心的数在后台线程里读 */
export const loadOwnNumbers = async (ids: string[], now: number) => (await import('../tiktok-gmv-max/workerClient')).gmvMaxWorkerClient.call<OwnNumbers>('manager:ownNumbers', [{ ids, now }])

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))

async function run(now: number, given?: OwnNumbers): Promise<Learned> {
  const [{ creatokPublisherRepo }, { viralShootService }, { productsRepo }, { reviewInbox }] = await Promise.all([
    import('../tiktok-publisher/repo'), import('../viral-shoot/service'), import('../products/repo'), import('../content-hub/reviewInbox'),
  ])
  const posts = await creatokPublisherRepo.list()
  const numbers = given ?? await loadOwnNumbers(ownVideoIds(posts), now)
  await breathe()
  const jobs = await viralShootService.list()
  await breathe()
  const [library, records] = await Promise.all([productsRepo.list(), reviewInbox.records()])
  const products = library.map((item): Product => ({ id: item.id, code: item.name, kind: shootKindOf(item), tiktokIds: (item.tiktokProductIds || []).map(String) }))
  await breathe()
  const saved = (await store.read()).recipes
  const fresh = mergeRecipes(saved, { now, jobs, posts, hub: numbers.hub, creatives: numbers.creatives, products })
  await breathe()
  if (JSON.stringify(fresh) !== JSON.stringify(saved)) await store.mutate((db) => { db.recipes = fresh })
  await breathe()
  const kinds = new Map(products.flatMap((item) => item.tiktokIds.map((id) => [id, item.kind] as const)))
  const titles = new Map(numbers.shop.map((row) => [row.productId, row.title]))
  const shops = shopsByKind(numbers.shop, (id) => (kinds.has(id) ? kinds.get(id)! : kindOfTitle(titles.get(id) || '')))
  return learnFrom({ recipes: Object.values(fresh), records, shops, products, now })
}

export function resetRecipeBookForTest() { store.resetCache(); running = null }
