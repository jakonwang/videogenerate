/**
 * 商品管理 · 进度：上新（照片、1688 草稿）和换图、只做图排成一张表。
 * 这里只有纯函数：把后台的任务归成五种状态，页面和测试共用。
 */
import { isHeldShot, usableOutputs, type BrandItemView, type BrandShotState } from '../../../../../shared/brandTemplates'
import type { ListingDraftView } from '../../../../../shared/listingDraft'
import { LAUNCH_STAGES, itemStatus, type LaunchItem, type LaunchJob, type LaunchJobStatus } from '../../../../../shared/productLaunch'

export const PROGRESS_STATES = ['making', 'look', 'review', 'failed', 'done'] as const
export type ProgressState = (typeof PROGRESS_STATES)[number]
/** new 上新；swap 换图；images 只做图，不上架 */
export type ProgressKind = 'new' | 'swap' | 'images'
/** 等人做什么：colors 看颜色件数；images 看图；pick 挑图；info 补资料；publish 选店发布 */
export type ProgressNeed = 'colors' | 'images' | 'pick' | 'info' | 'publish' | ''
export type LaunchJobView = LaunchJob & { status: LaunchJobStatus }
export type ProgressRow = {
  key: string
  kind: ProgressKind
  state: ProgressState
  need: ProgressNeed
  name: string
  at: number
  shops: Array<{ key: string; name: string }>
  thumb: string
  error: string
  brand?: BrandItemView
  job?: LaunchJobView
  item?: LaunchItem
  draft?: ListingDraftView
}

/** 老软件（网页连着旧电脑）不带 held / ready，自己算 */
export const heldOf = (brand: BrandItemView | undefined) => (brand ? brand.held || Object.entries(brand.shots).filter(([, shot]) => isHeldShot(shot)).map(([key]) => key) : [])
export const isWorking = (brand: BrandItemView | undefined) => brand?.status === 'queued' || brand?.status === 'running'
/** 有能用的首图，可以提交 */
export const isReady = (brand: BrandItemView | undefined) => Boolean(brand && !isWorking(brand) && (brand.ready ?? usableOutputs(brand).some((output) => output.key.startsWith('cover:'))))
/** 你的实拍图：找到实拍就用实拍，没有就是出图时照着的那张 */
export const realPhotoOf = (row: Pick<ProgressRow, 'brand' | 'item' | 'thumb'>) => row.brand?.realPhotos?.[0] || row.brand?.refs[0] || row.brand?.sourceImages[0] || row.item?.sourceImagePath || row.thumb
/** 换图时店里的图不能算实拍 */
export const hasRealPhoto = (brand: BrandItemView | undefined) => !brand || !brand.live || Boolean(brand.realPhotos?.length)

const failedStage = (item: LaunchItem) => LAUNCH_STAGES.find((stage) => item.stages[stage]?.status === 'failed')

function launchState(item: LaunchItem, brand?: BrandItemView): Pick<ProgressRow, 'state' | 'need' | 'error'> {
  const failed = failedStage(item)
  const listings = item.publish?.listings || []
  const broken = listings.find((entry) => entry.status === 'failed' || entry.status === 'rejected')
  if (failed || broken) return { state: 'failed', need: '', error: (failed && item.stages[failed].error) || broken?.error || '' }
  if (brand?.status === 'confirm') return { state: 'look', need: 'colors', error: '' }
  if (item.stages.images?.status === 'waiting') return { state: 'look', need: 'images', error: '' }
  if (item.stages.pick?.status === 'waiting') return { state: 'look', need: item.brandItemId ? 'images' : 'pick', error: '' }
  const missing = listings.find((entry) => entry.status === 'missing')
  if (missing) return { state: 'look', need: 'info', error: missing.error || '' }
  if (listings.some((entry) => entry.status === 'review')) return { state: 'review', need: '', error: '' }
  if (itemStatus(item) === 'running' && listings.every((entry) => entry.status === 'creating' || entry.status === 'queued')) return { state: 'making', need: '', error: '' }
  return { state: 'done', need: '', error: '' }
}

function brandState(brand: BrandItemView): Pick<ProgressRow, 'state' | 'need' | 'error'> {
  const swap = brand.liveSwap?.status
  if (brand.status === 'confirm') return { state: 'look', need: 'colors', error: '' }
  if (isWorking(brand)) return { state: 'making', need: '', error: '' }
  if (swap === 'queued' || swap === 'running') return { state: 'making', need: '', error: '' }
  if (swap === 'failed') return { state: 'failed', need: '', error: brand.liveSwap?.error || '' }
  if (brand.status === 'failed') return { state: 'failed', need: '', error: brand.copyError || brand.composeError || Object.values(brand.shots).find((shot) => shot.error)?.error || '' }
  if (swap === 'review') return { state: 'review', need: '', error: '' }
  if (swap) return { state: 'done', need: '', error: '' }
  if (brand.live || (brand.draftId && !brand.appliedAt) || heldOf(brand).length) return { state: 'look', need: 'images', error: '' }
  return { state: 'done', need: '', error: '' }
}

function draftState(draft: ListingDraftView): Pick<ProgressRow, 'state' | 'need' | 'error'> {
  const failed = draft.publishes.find((entry) => entry.status === 'failed')
  if (draft.status === 'running' || draft.publishes.some((entry) => entry.status === 'queued' || entry.status === 'running')) return { state: 'making', need: '', error: '' }
  if (draft.status === 'failed') return { state: 'failed', need: '', error: Object.values(draft.stages).find((stage) => stage.status === 'failed')?.error || '' }
  if (failed) return { state: 'failed', need: '', error: `${failed.shopName}：${failed.error || ''}` }
  if (draft.status === 'published') return { state: 'done', need: '', error: '' }
  return { state: 'look', need: draft.status === 'ready' ? 'publish' : 'info', error: '' }
}

const ORDER: Record<ProgressState, number> = { look: 0, failed: 1, making: 2, review: 3, done: 4 }

export function progressRows(input: { jobs: LaunchJobView[]; brands: BrandItemView[]; drafts: ListingDraftView[] }): ProgressRow[] {
  const brands = new Map(input.brands.map((brand) => [brand.id, brand]))
  const used = new Set<string>()
  const rows: ProgressRow[] = []
  for (const job of input.jobs) {
    for (const item of job.items) {
      const brand = (item.brandItemId && brands.get(item.brandItemId)) || input.brands.find((entry) => entry.launchItemId === item.id)
      if (brand) used.add(brand.id)
      const shops = Object.values(job.targets || {}).flatMap((target) => (target?.shopKey ? [{ key: target.shopKey, name: target.shopName || target.shopKey }] : []))
      rows.push({ key: `job:${job.id}:${item.id}`, kind: 'new', name: item.productName, at: job.createdAt, shops, thumb: item.images[0] || item.sourceImagePath, brand, job, item, ...launchState(item, brand) })
    }
  }
  for (const brand of input.brands) {
    if (used.has(brand.id)) continue
    // 一键上新的记录删掉了，图还在：当成只做图
    rows.push({
      key: `brand:${brand.id}`, kind: brand.live ? 'swap' : 'images', name: brand.name, at: brand.createdAt,
      shops: brand.live ? [{ key: brand.live.shopKey, name: brand.live.shopName }] : [],
      thumb: brand.outputs[0]?.path || realPhotoOf({ brand, thumb: '' }), brand, ...brandState(brand),
    })
  }
  for (const draft of input.drafts) {
    // 一键上新自动建的草稿，跟着上面那一条走
    if (draft.source.launch && input.jobs.some((job) => job.id === draft.source.launch!.jobId)) continue
    rows.push({
      key: `draft:${draft.id}`, kind: 'new', name: draft.code || draft.source.title || draft.title, at: draft.createdAt,
      shops: draft.publishes.map((entry) => ({ key: entry.shopKey, name: entry.shopName })),
      thumb: draft.images[0]?.path || draft.sourceImages[0] || '', draft, ...draftState(draft),
    })
  }
  return rows.sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.at - a.at)
}

export const countStates = (rows: ProgressRow[]) => {
  const counts: Record<ProgressState | 'all', number> = { all: rows.length, making: 0, look: 0, review: 0, failed: 0, done: 0 }
  for (const row of rows) counts[row.state] += 1
  return counts
}

/** 看过就能直接提交的：不缺资料、不用再确认颜色，有能用的首图 */
export const canApprove = (row: ProgressRow) => row.state === 'look' && row.need === 'images' && isReady(row.brand) && row.kind !== 'images'

export type ProgressShot = BrandShotState & { key: string; output: string; held: boolean }
/** 图的顺序：首图、佩戴、手持、细节……备选首图放后面。第一张没被拦下的首图就是要用的那张 */
export function shotsOf(brand: BrandItemView): ProgressShot[] {
  const held = new Set(heldOf(brand))
  const all = Object.entries(brand.shots).map(([key, shot]) => ({ ...shot, key, held: held.has(key), output: brand.outputs.find((output) => output.key === key)?.path || '' }))
  const covers = all.filter((shot) => shot.shot === 'cover')
  const main = covers.find((shot) => shot.status === 'done' && !shot.held) || covers[0]
  return [...(main ? [main] : []), ...all.filter((shot) => shot.shot !== 'cover'), ...covers.filter((shot) => shot !== main)]
}
