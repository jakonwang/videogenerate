import { ut } from '@/lib/uiText'
import type { PhotoCheck } from '../../../../../shared/photoPicks'

const day = (at: number) => {
  const date = new Date(at)
  return `${date.getMonth() + 1}-${date.getDate()}`
}

/** 图片下面的一行小字：只说最要紧的一件事；没问题就是空的 */
export function photoCheckText(check?: PhotoCheck): string {
  if (!check) return ''
  if (check.used) return check.used.times > 1 ? ut('k_photo_used_times', [check.used.times, day(check.used.at)]) : ut('k_photo_used_once', [day(check.used.at), check.used.account])
  if (check.inDraft) return ut('k_photo_in_draft')
  if (check.sameAs !== undefined) return ut('k_photo_same_as', [check.sameAs + 1])
  return check.small ? ut('k_photo_small') : ''
}
