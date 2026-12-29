/** 每个店铺商品用过哪种首图拍法：换图或上架成功后记一笔，做图记录删了也还在。 */
import { usableOutputs, type BrandItem, type BrandSwapRecord } from '../../../shared/brandTemplates'
import type { ListingDraft } from '../../../shared/listingDraft'
import { createJsonStore } from '../content-hub/stores'

export type ImageUse = {
  id: string
  source: 'swap' | 'launch'
  shopKey: string
  productId: string
  title: string
  at: number
  category?: BrandItem['category']
  /** 不知道是哪种拍法（别的模板、别的电脑换的）就不写 */
  look?: string
  /** 换回原图的时间 */
  until?: number
}
type Db = { schemaVersion: 1; uses: ImageUse[] }

export const imageUsesStore = createJsonStore<Db>('image-results.json', () => ({ schemaVersion: 1, uses: [] }), (db) => ({ schemaVersion: 1, uses: Array.isArray(db?.uses) ? db.uses : [] }))

export type UseSources = {
  swaps: BrandSwapRecord[]
  items: BrandItem[]
  drafts: Array<Pick<ListingDraft, 'id' | 'title' | 'source' | 'images' | 'brandImages' | 'publishes'>>
}

/** 真正进店的首图是没被拦下的里面排最前面的那张（可能是 cover:life-2），备选首图不算 */
export function lookOfItem(item: BrandItem): string | undefined {
  const cover = usableOutputs(item).find((output) => output.key.startsWith('cover:'))
  return (cover && item.shots[cover.key]?.look) || undefined
}

export function collectUses({ swaps, items, drafts }: UseSources): ImageUse[] {
  const found: ImageUse[] = []
  for (const swap of swaps) {
    if (!swap.submittedAt || !['review', 'done', 'restored'].includes(swap.status)) continue
    const item = items.find((entry) => entry.live?.shopKey === swap.shopKey && entry.live.productId === swap.productId && entry.liveSwap?.batch && entry.liveSwap.batch === swap.batch)
    found.push({ id: `${swap.shopKey}:${swap.productId}:${swap.batch || swap.submittedAt}`, source: 'swap', shopKey: swap.shopKey, productId: swap.productId, title: swap.name, at: swap.submittedAt, category: item?.category, look: item && lookOfItem(item), until: swap.restoredAt })
  }
  for (const draft of drafts) {
    const sent = draft.publishes.filter((entry) => entry.status === 'done' && entry.mode === 'live' && entry.tiktokProductId)
    if (!sent.length) continue
    const launchId = draft.source?.launch?.itemId
    const item = items.find((entry) => (entry.draftId === draft.id && entry.appliedAt) || (launchId && entry.launchItemId === launchId))
    if (!item) continue
    // 放进草稿以后首图又被人换过：不知道是哪种
    const first = draft.images[0]
    const same = !draft.brandImages?.length || first?.path === draft.brandImages[0] || first?.original === draft.brandImages[0]
    for (const entry of sent) found.push({ id: `${entry.shopKey}:${entry.tiktokProductId}:draft:${draft.id}`, source: 'launch', shopKey: entry.shopKey, productId: entry.tiktokProductId!, title: draft.title || item.name, at: entry.at, category: item.category, look: same ? lookOfItem(item) : undefined })
  }
  return found
}

/** 新的加上，旧的只补拍法和换回时间，第一次记下的不改。返回全部 */
export async function saveUses(found: ImageUse[]): Promise<ImageUse[]> {
  const merge = (uses: ImageUse[]) => {
    const known = new Map(uses.map((use) => [use.id, use]))
    let changed = false
    for (const use of found) {
      const old = known.get(use.id)
      if (!old) known.set(use.id, use)
      else if ((!old.look && use.look) || (use.until && old.until !== use.until)) known.set(use.id, { ...old, look: old.look || use.look, category: old.category || use.category, until: use.until || old.until })
      else continue
      changed = true
    }
    return changed ? [...known.values()] : null
  }
  const { uses } = await imageUsesStore.read()
  if (!merge(uses)) return uses
  return await imageUsesStore.mutate((db) => (db.uses = merge(db.uses) || db.uses))
}
