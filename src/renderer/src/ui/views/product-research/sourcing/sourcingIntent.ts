import { ref } from 'vue'
import type { SourcingOrigin, SourcingSourceKind } from '../../../../../../shared/sourcingPick'

/**
 * 别的页面想带着东西来挑货源：
 * - 竞品雷达「找货源」：只带一个关键词，选好 1688 搜索并填上这个词；
 * - 竞店分析「按这个方向挑货源」：还带上存好的画像、货源类型和来源（挑完能回到那次竞店分析）。
 * - 挑款记录「照这次再挑一次」：带上那次的画像、货源和读取数量。
 * 挑货源页打开「新建挑款」时取走，用完清掉。
 */
export type SourcingIntent = { keyword: string; at: number; kind?: SourcingSourceKind; profileId?: string; limit?: number; origin?: SourcingOrigin }

export const sourcingIntent = ref<SourcingIntent | null>(null)

export function takeSourcingIntent() {
  const intent = sourcingIntent.value
  sourcingIntent.value = null
  return intent && Date.now() - intent.at < 60_000 ? intent : null
}
