<script setup lang="ts">
// 第一次用（或同步了很多单）时后台在整理订单：告诉用户在等什么、到哪了。别的页面照常能用。
import { onBeforeUnmount, ref, watch } from 'vue'
import { RefreshCw } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { formatCount } from './creatorHubFormat'

const props = defineProps<{ /** 这块内容还没出来 */ waiting: boolean }>()
const { t } = useI18n()
const progress = ref<{ done: number; total: number } | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
let round = 0
async function look(mine: number) {
  try {
    const value = await window.api.tiktokCreatorHub.orderIndexProgress()
    if (mine !== round) return
    progress.value = value
    timer = setTimeout(() => void look(mine), 1_000)
  } catch { if (mine === round) progress.value = null }
}
watch(() => props.waiting, (value) => {
  const mine = ++round
  clearTimeout(timer)
  if (value) timer = setTimeout(() => void look(mine), 600)
  else progress.value = null
}, { immediate: true })
onBeforeUnmount(() => { round += 1; clearTimeout(timer) })
</script>

<template>
  <div v-if="waiting && progress" class="vg-notice" role="status" data-testid="creator-hub-index-hint">
    <RefreshCw :size="16" class="vg-spin" />
    <span>{{ t('creatorHub.money.indexing') }}<template v-if="progress.total"> {{ t('creatorHub.money.indexingCount', { done: formatCount(progress.done), total: formatCount(progress.total) }) }}</template></span>
  </div>
</template>
