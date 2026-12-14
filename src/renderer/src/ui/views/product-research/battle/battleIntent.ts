import { ref } from 'vue'

/** 挑货源页「回到竞店分析」：打开这次分析，并滚到「定方向」 */
export const battleIntent = ref<{ runId: string; at: number } | null>(null)

export function takeBattleIntent() {
  const intent = battleIntent.value
  battleIntent.value = null
  return intent && Date.now() - intent.at < 60_000 ? intent : null
}
