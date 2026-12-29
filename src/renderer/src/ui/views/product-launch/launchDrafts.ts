import { ref } from 'vue'
import type { LaunchPhotoGroup, LaunchPhotoQuality } from '../../../../../shared/productLaunch'

/** 上新页里还没开始做的一款。放在组件外面：去看一眼店里的同款再回来，不用重新选照片 */
export type LaunchPhotoDraft = {
  key: string
  source: 'upload' | 'library'
  productId?: string
  paths: string[]
  name: string
  category: string
  note: string
  quality?: LaunchPhotoQuality
  same?: LaunchPhotoGroup['sameProduct']
  /** 每款自己填价格时用 */
  price: string
  /** 成本（人民币），按成本算时用 */
  cost: string
  sellingPoints: string
}
export const launchDrafts = ref<LaunchPhotoDraft[]>([])
