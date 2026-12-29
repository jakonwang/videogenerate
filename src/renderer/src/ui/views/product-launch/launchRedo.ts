import { askConfirm } from '@/lib/askUser'
import type { BrandItemView } from '../../../../../shared/brandTemplates'
import type { LaunchStage } from '../../../../../shared/productLaunch'

type Say = (key: string) => string

/** 重做商品图：有没做成的只补那几张；都做成了就是整套重画、重新扣点，先问一句 */
export async function confirmRetry(stage: LaunchStage, brand: BrandItemView | null | undefined, say: Say) {
  if (stage !== 'images' || !brand) return true
  if (brand.copyError || brand.composeError || Object.values(brand.shots).some((shot) => shot.status === 'failed')) return true
  return askConfirm(say('redoAllConfirm'))
}

/** 跳过做图 = 直接拿实拍原图上架，先问一句 */
export const confirmSkip = async (stage: LaunchStage, say: Say) => stage !== 'images' || askConfirm(say('useOriginalConfirm'))
