/**
 * 「每天出片」要的外部资料：同品类的参考视频、以往被打回的原因、自己发出去的片子成绩。
 * 只读本机已有的数据，不联网、不花钱。
 */
import { tiktokIdOf, type ProductionResult } from '../../../shared/dailyProduction'
import { VIRAL_KIND_RULES, shootKindOf, type ViralKind } from '../../../shared/viralKinds'
import { withPast } from '../content-hub/reviewPast'
import type { ReviewRecord } from '../content-hub/types'
import type { ProductionProduct, ProductionReference } from './dailyProduction'
export { buildReferences } from './heavyReads'
import { aboutOneStyle, commonDemands, productDemands, rejectionsFrom } from './ownLearning'

const DAY = 86_400_000
/** 雷达只用最近的爆款 */
const RADAR_DAYS = 30

/** 投放库、达人中心在后台线程里读（主线程上要一两秒，界面会卡住） */
export async function loadReferences(products: ProductionProduct[], now: number): Promise<ProductionReference[]> {
  const radar = await import('../content-hub/competitorRadar').then(async ({ competitorRadar }) => {
    const state = await competitorRadar.state()
    const notes = new Map(state.competitors.map((item) => [item.handle, item.note || '']))
    return state.breakouts.filter((item) => !item.isImage && item.firstSeenAt > now - RADAR_DAYS * DAY).map((item) => ({ id: item.id, desc: item.desc, note: notes.get(item.handle), multiple: item.multiple }))
  }).catch(() => [])
  const { gmvMaxWorkerClient } = await import('../tiktok-gmv-max/workerClient')
  const found = await gmvMaxWorkerClient.call<ProductionReference[]>('manager:references', [{ products: products.map(({ id, name, kind, hasImage, tiktokIds }) => ({ id, name, kind, hasImage, tiktokIds })), radar, now }])
  // 自动采来的、本机早就下载过的排在后面；读不到不影响原来的
  return await (await import('./referenceCollect')).withCollected(found).catch((error) => { console.warn('[daily-production] 采来的参考没读到', (error as Error)?.message || error); return found })
}

/* ------------------------------------------------------------------ 打回原因 */

const LESSON_DAYS = 60
const LESSONS = 5
const LESSON_CHARS = 120
const REASONS: Record<string, string> = { product_mismatch: '商品和实物不像', weird_motion: '动作别扭', blurry: '画面模糊', bad_composition: '构图不好', off_brand: '不符合店里的风格', subtitle_issue: '字幕有问题' }
/** 人写的话只当资料：去掉链接、账号和换行，截短 */
const plain = (value?: string) => String(value || '').replace(/https?:\/\/\S+|@[\p{L}\p{N}_.-]+/gu, '').replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, LESSON_CHARS)

/** 同品类最近被打回的原因：写了话的在前（新拍法的更靠前），只选了类别的合并成一句 */
export function lessonsFrom(records: ReviewRecord[], kindOf: (productId?: string) => ViralKind | null, kind: ViralKind, now: number): string[] {
  const back = records
    .filter((item) => (item.decision === 'redo' || item.decision === 'discarded') && item.by !== 'auto' && (item.line === 'clone' || item.line === 'livephoto') && (item.decidedAt || 0) > now - LESSON_DAYS * DAY && kindOf(item.productId) === kind)
    .sort((a, b) => Number(b.ref.startsWith('viral:')) - Number(a.ref.startsWith('viral:')) || b.decidedAt! - a.decidedAt!)
  const notes = back.map((item) => plain(item.note)).filter(Boolean)
  const counts = new Map<string, number>()
  for (const item of back) {
    const label = plain(item.note) ? '' : REASONS[item.reason || '']
    if (label) counts.set(label, (counts.get(label) || 0) + 1)
  }
  const grouped = [...counts].sort((a, b) => b[1] - a[1]).map(([label, count]) => `${label}（被打回 ${count} 次）`)
  const seen = new Set<string>()
  return [...notes, ...grouped].filter((line) => {
    const key = line.replace(/[\s\p{P}]/gu, '').toLowerCase()
    return key && !seen.has(key) && seen.add(key)
  }).slice(0, LESSONS)
}

/** 给这一款的要求排最前：它自己反复被打回的毛病、写过的话；再是同品类的，但别的款长什么样不拿来要求它 */
export function lessonsForProduct(records: ReviewRecord[], kindOf: (productId?: string) => ViralKind | null, kind: ViralKind, productId: string, now: number): string[] {
  records = withPast(records)
  const mine = records.filter((item) => item.productId === productId)
  // 「其他商品」里什么都有，手机壳的毛病不拿来要求衣服
  const others = VIRAL_KIND_RULES[kind].references === 'own' ? [] : records.filter((item) => item.productId !== productId && kindOf(item.productId) === kind)
  return [...new Set([...productDemands(rejectionsFrom(mine, now), productId).slice(0, 2), ...lessonsFrom(mine, kindOf, kind, now), ...commonDemands(rejectionsFrom(others, now)).slice(0, 2), ...lessonsFrom(others.filter((item) => !aboutOneStyle(item.note)), kindOf, kind, now)].map((line) => line.slice(0, LESSON_CHARS)))].slice(0, LESSONS)
}

export async function lessonsForKind(kind: ViralKind, productId = '', now = Date.now()): Promise<string[]> {
  try {
    const [{ reviewInbox }, { productsRepo }] = await Promise.all([import('../content-hub/reviewInbox'), import('../products/repo')])
    const kinds = new Map((await productsRepo.list()).map((item) => [item.id, shootKindOf(item)]))
    return lessonsForProduct(await reviewInbox.records(), (id) => kinds.get(id || '') ?? null, kind, productId, now)
  } catch (error) {
    console.warn('[daily-production] 打回原因没读到', (error as Error)?.message || error)
    return []
  }
}

/* ------------------------------------------------------------------ 自己发的片子成绩 */

export async function loadResults(now: number): Promise<ProductionResult[]> {
  return (await (await import('./recipeBook')).ownLearning(now)).results
}

/** 下载参考视频：竞品雷达的走雷达（抖音、小红书没有固定链接），其他都是 TikTok 编号 */
export async function downloadProductionReference(reference: ProductionReference) {
  if (reference.source === 'radar') {
    const id = reference.creativeId.replace(/^radar:/, '')
    const { downloadCreativeVideo, localCreativeVideo } = await import('../content-hub/creativeVideo')
    const have = await localCreativeVideo(id)
    if (have) return have
    // 自动采来的不在竞品雷达里，按 TikTok 编号下
    const collected = await (await import('./referenceCollect')).collectedVideo(id)
    if (collected) return (await import('./viralWork')).downloadReference(id, (input) => downloadCreativeVideo({ ...input, handle: collected.handle }))
    const { competitorRadar } = await import('../content-hub/competitorRadar')
    return (await competitorRadar.download(id)).localVideoPath
  }
  return (await import('./viralWork')).downloadReference(reference.creativeId)
}

/** 存进任务里的来源；TikTok 的统一写法，配音乐时也认得 */
export const referenceSource = (reference: Pick<ProductionReference, 'creativeId' | 'source'>) =>
  reference.source === 'radar' ? `radar:${reference.creativeId.replace(/^radar:/, '')}` : `creative-ad:${tiktokIdOf(reference.creativeId) || reference.creativeId}`
