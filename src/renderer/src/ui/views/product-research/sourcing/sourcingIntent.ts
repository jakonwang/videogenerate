import { ref } from 'vue'

/**
 * 别的页面（竞品雷达「找货源」）想用一个关键词去挑货源：放在这里，
 * 挑货源页打开「新建挑款」、选好 1688 搜索并填上这个词，用完清掉。
 */
export const sourcingIntent = ref<{ keyword: string; at: number } | null>(null)

export function takeSourcingIntent() {
  const intent = sourcingIntent.value
  sourcingIntent.value = null
  return intent && Date.now() - intent.at < 60_000 ? intent : null
}
