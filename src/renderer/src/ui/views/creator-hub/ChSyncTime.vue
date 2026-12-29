<script setup lang="ts">
// 店铺列表里的「最近同步」：时间 + 哪几项没更新（原因在提示里，说人话）
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { CREATOR_HUB_SYNC_STAGES, type CreatorHubShop } from '../../../../../shared/creatorHub'
import { creatorHubError, formatDateTime, staleText } from './creatorHubFormat'
import { stageTime, syncProblems } from './dataTime'

const props = defineProps<{ shop?: CreatorHubShop }>()
const { t, locale } = useI18n()
const name = (stage: string) => t(`creatorHub.sync.stage.${stage}`)
const problems = computed(() => (props.shop ? syncProblems(props.shop) : {}))
const bad = computed(() => CREATOR_HUB_SYNC_STAGES.filter((stage) => problems.value[stage]))
const text = computed(() => {
  const times = bad.value.map((stage) => stageTime(props.shop!, stage))
  if (bad.value.length === CREATOR_HUB_SYNC_STAGES.length) return t('creatorHub.shops.syncFailed')
  return staleText(bad.value, times.every(Boolean) ? Math.min(...(times as number[])) : undefined, t, locale.value)
})
const why = computed(() => {
  const list = bad.value.map((stage) => [name(stage), creatorHubError(problems.value[stage], t)] as const)
  // 整次都没成是同一个原因，说一遍就行
  return new Set(list.map(([, reason]) => reason)).size === 1 ? list[0]![1] : list.map(([stage, reason]) => `${stage}: ${reason}`).join('\n')
})
const times = computed(() => (props.shop ? CREATOR_HUB_SYNC_STAGES.map((stage) => `${name(stage)} ${formatDateTime(stageTime(props.shop!, stage))}`).join('\n') : ''))
</script>

<template>
  <div class="vg-muted vg-num ch-nowrap" :title="times">{{ formatDateTime(shop?.lastSyncAt) }}</div>
  <div v-if="bad.length" class="ch-stale" :title="why">{{ text }}</div>
</template>
