/** 一张场景图出一组镜头：场景图本身 + 手碰首饰 + 手里拿着 + 换个角度 */
import type { HitShotKey } from './hitVideo'

export type LivePhotoShotKey = 'main' | 'touch' | 'held' | 'angle'
export const LIVE_PHOTO_SHOT_KEYS: LivePhotoShotKey[] = ['main', 'touch', 'held', 'angle']
/** 任务上记的镜头：一组 4 个镜头，或者爆款拍法的 3 段 */
export type LivePhotoGroupKey = LivePhotoShotKey | HitShotKey
export type JewelryKind = 'ear' | 'neck' | 'hand'

/** 只有首饰能出一组；其他商品返回 null */
export function resolveShotGroupKind(productType?: string): JewelryKind | null {
  const type = String(productType || '').toLowerCase()
  if (/earring|ear_/.test(type) || type === 'ear') return 'ear'
  if (/necklace|pendant/.test(type)) return 'neck'
  if (/(^|_)rings?$|bracelet|bangle/.test(type)) return 'hand'
  return null
}
