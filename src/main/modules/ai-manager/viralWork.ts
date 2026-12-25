/**
 * 店长出素材走「爆款拍法」：拿真在出单的那条投放视频当参考，用自己商品重新出图出视频、剪成整条。
 * 只做你在「每天出片」里打开的品类（默认只有耳环），其他返回 null，照旧走原来的做法。
 */
import type { AutopilotProposal } from '../../../shared/autopilot'
import { referenceIdOf, tiktokIdOf } from '../../../shared/dailyProduction'
import { problemPasses } from '../../../shared/managerProblem'
import { VIRAL_KIND_RULES, shootKindOf } from '../../../shared/viralKinds'
import { viralKindSpec } from '../../../shared/viralKindSpec'
import type { AutoCloneResult } from '../clone/autoClone'
import { downloadCreativeVideo, localCreativeVideo } from '../content-hub/creativeVideo'
import { lineage } from '../content-hub/stores'
import { productsRepo } from '../products/repo'
import { viralShootService } from '../viral-shoot/service'
import { claudeShoots } from './claudeShoots'
import type { ProductionReference, ProductionWork } from './dailyProduction'
import { lessonsForKind, referenceSource } from './productionSources'

/** 任务编号前缀：和老复刻的项目编号区分开，也是内容库里的编号 */
export const VIRAL_REF = 'viral:'
/** 店长一天最多自己开几条：一条就要几张图、七八条视频。打开「每天出片」后改用那里定的总数 */
export const VIRAL_AUTO_PER_DAY = 5
/** 审核收件箱里压着这么多没看，就先不再出新的 */
export const VIRAL_REVIEW_BACKLOG = 10

export async function isViralProduct(productId: string) {
  const product = (await productsRepo.list()).find((item) => item.id === productId)
  const kind = product && shootKindOf(product)
  return Boolean(kind && (await (await import('./service')).aiManager.settings()).production.kinds[kind].enabled)
}

/** 手机挂绳、其他商品没打开时，不能退回老做法（复刻、AI 制片人）去花钱：返回给人看的原因。首饰、已打开的返回空的 */
export async function closedGoods(productId: string): Promise<string> {
  const product = (await productsRepo.list()).find((item) => item.id === productId)
  const kind = product && shootKindOf(product)
  if (!kind || VIRAL_KIND_RULES[kind].jewelry || await isViralProduct(productId)) return ''
  return `「${viralKindSpec(kind).label}」这个品类的出片没打开，没有开工，也没花点数；要拍先在「每天出片」里打开它`
}
export async function needOldCloneAllowed(productId: string) {
  const closed = await closedGoods(productId)
  if (closed) throw new Error(closed)
}

export async function startViralWork(input: { productId: string; referencePath: string; sourceRef: string }) {
  const product = (await productsRepo.list()).find((item) => item.id === input.productId)
  const kind = product && shootKindOf(product)
  // 这一款反复出的毛病、同品类以前被打回的原因带上，别再犯一样的
  const lessons = kind ? await lessonsForKind(kind, input.productId) : []
  const job = await viralShootService.create({ referencePath: input.referencePath, productId: input.productId, autoStart: true, sourceRef: input.sourceRef, ...(lessons.length ? { lessons } : {}) })
  const ref = `${VIRAL_REF}${job.id}`
  await lineage.record({ fromRef: `product:${input.productId}`, toRef: ref, relation: 'product_of', productId: input.productId, meta: { by: 'ai-manager', sourceRef: input.sourceRef } }).catch(() => null)
  return { projectId: ref }
}

/** 从图库取一组挑好的图拍一条；现在没有能用的图就抛 NoStock，不现画 */
export async function startStockWork(input: { productId: string; dailyCount: number; avoidRefs: string[] }) {
  const product = (await productsRepo.list()).find((item) => item.id === input.productId)
  const kind = product && shootKindOf(product)
  const lessons = kind ? await lessonsForKind(kind, input.productId) : []
  const job = await viralShootService.create({ productId: input.productId, autoStart: true, stock: { dailyCount: input.dailyCount, avoidRefs: input.avoidRefs }, ...(lessons.length ? { lessons } : {}) })
  const ref = `${VIRAL_REF}${job.id}`
  await lineage.record({ fromRef: `product:${input.productId}`, toRef: ref, relation: 'product_of', productId: input.productId, meta: { by: 'ai-manager', sourceRef: job.sourceRef } }).catch(() => null)
  return { projectId: ref, sourceRef: job.sourceRef }
}

/** 给图库画图的任务：不是出片，不进 viralWorks()，也不占出片条数 */
export async function stockDrawJobs() {
  return (await viralShootService.stockDraws()).map((job) => ({
    id: job.id, productId: job.productId, creativeId: referenceIdOf(job.sourceRef), kind: job.kind, at: job.createdAt, endedAt: job.updatedAt, error: job.error, images: job.usage?.images || 0, before: job.paidFrom || 0,
    status: job.status === 'done' ? 'done' as const : job.status === 'failed' ? 'failed' as const : job.status === 'stopped' ? 'removed' as const : 'running' as const,
  }))
}

/** 「照爆款多做几条 / 补素材」：品类没开、或没有投放视频编号，返回 null。maySwap：参考下不下来能不能换一条，只有店长自己做的才行；点过同意的只照那一条 */
export async function startViralVariant(proposal: AutopilotProposal, { maySwap }: { maySwap: boolean }) {
  if (!proposal.productId || !proposal.creativeId || !(await isViralProduct(proposal.productId))) return null
  const picked = await referenceOrLocal(proposal.creativeId, async () => {
    if (!maySwap) return []
    const product = (await productsRepo.list()).find((item) => item.id === proposal.productId)
    return product ? (await import('./dailyProduction')).dailyProduction.referencesOf({ id: product.id, kind: shootKindOf(product) }, Date.now()) : []
  })
  const started = await startViralWork({ productId: proposal.productId, referencePath: picked.path, sourceRef: picked.sourceRef })
  return { ...started, ...(picked.swapped ? { note: '原来那条参考没下载下来，换了一条同品类、本机已有的爆款。' } : {}) }
}

/** 先下你要的那条；实在下不下来，换一条本机已经有文件的（不联网）。都没有就照原来的原因报没做成 */
export async function referenceOrLocal(creativeId: string, others: () => Promise<ProductionReference[]>, download: (id: string) => Promise<string> = downloadReference, local: (id: string) => Promise<string | undefined> = localCreativeVideo): Promise<{ path: string; sourceRef: string; swapped?: true }> {
  try {
    return { path: await download(creativeId), sourceRef: creativeSource(creativeId) }
  } catch (error) {
    for (const item of await others().catch(() => [])) {
      const id = tiktokIdOf(item.creativeId)
      if (!id || id === creativeId) continue
      const path = await local(id)
      if (path) return { path, sourceRef: referenceSource(item), swapped: true }
    }
    throw error
  }
}

const CREATIVE_SOURCE = 'creative-ad:'
export const creativeSource = (creativeId: string) => `${CREATIVE_SOURCE}${creativeId}`

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
/** 把投放视频下载到本机（下载过的直接用）；网络断一下的等一会儿再试，最多 3 次 */
export async function downloadReference(creativeId: string, download: typeof downloadCreativeVideo = downloadCreativeVideo, wait = sleep) {
  let video = await download({ creativeId })
  for (const ms of [5_000, 20_000]) {
    if (video.status !== 'failed' || !problemPasses(video.error)) break
    await wait(ms)
    video = await download({ creativeId })
  }
  if (video.status !== 'completed' || !video.localVideoPath) throw new Error(`参考视频没下载下来：${video.error || '请稍后再试'}`)
  return video.localVideoPath
}

/** 店长开过的每一条（自己做的、Claude 派的、你批准的），和现在一共有几条没做完（含你自己手动开的） */
export async function viralWorks(): Promise<{ works: ProductionWork[]; inFlight: number }> {
  const [jobs, claude] = await Promise.all([viralShootService.list(), claudeShoots.starts()])
  const open = (status: string) => status === 'analyzing' || status === 'running'
  // 店长开的改成每个镜头先拍 1 条、不合格再补；以前的老任务一上来就拍 2 条。放久了明细会清掉，看不出来就不写
  const singleTake = (takes: Record<string, unknown[]> = {}) => {
    const shots = Object.values(takes).filter((list) => list.length)
    return shots.length ? shots.filter((list) => list.length === 1).length * 2 > shots.length : undefined
  }
  // 当时大小是估的，又因为画太大没做成：填上真实大小多半就好
  const tooBig = (job: (typeof jobs)[number]) => job.status === 'failed' && !job.kit?.mmSure
    && Object.values(job.images || {}).some((image) => !image.path && (Boolean(image.tooBig) || /drawn too big/.test(image.reason || '')))
  return {
    inFlight: jobs.filter((job) => open(job.status)).length,
    works: jobs.filter((job) => job.autoStart || claude.has(`${VIRAL_REF}${job.id}`)).map((job) => ({
      ref: `${VIRAL_REF}${job.id}`,
      productId: job.productId,
      creativeId: referenceIdOf(job.sourceRef),
      // Claude 开拍、重做的按真开拍那天算
      at: claude.get(`${VIRAL_REF}${job.id}`) ?? job.createdAt,
      // 你自己停掉的不算没做成
      status: open(job.status) ? 'running' : job.status === 'done' || job.status === 'review' ? 'done' : job.status === 'failed' ? 'failed' : 'removed',
      endedAt: open(job.status) ? undefined : job.updatedAt,
      error: job.error,
      images: job.usage?.images || 0,
      videos: job.usage?.videos || 0,
      ...(job.stock ? { stock: true as const } : {}),
      singleTake: open(job.status) ? undefined : singleTake(job.takes),
      ...(tooBig(job) ? { tooBig: true as const } : {}),
    })),
  }
}

export async function viralWorkStatus(ref: string): Promise<Pick<AutoCloneResult, 'status' | 'error' | 'finalVideoPath' | 'shotReports'>> {
  const job = (await viralShootService.list()).find((item) => item.id === ref.slice(VIRAL_REF.length))
  if (!job) return { status: 'failed', error: '这条复刻已经删掉了', shotReports: [] }
  if (job.status === 'done' || job.status === 'review') return { status: 'done', finalVideoPath: job.finalPath, shotReports: [] }
  if (job.status === 'failed') return { status: 'failed', error: job.error || '没做出合格的成片', shotReports: [] }
  if (job.status === 'stopped') return { status: 'failed', error: '你停掉了这条', shotReports: [] }
  return { status: 'running', shotReports: [] }
}
