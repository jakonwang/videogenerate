<script setup lang="ts">
// 「数据到几点」：按这一页真正靠的那几项算，取所选店里最旧的；没读成、超过一天的标出来，能直接再同步。
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop, CreatorHubSyncStage } from '../../../../../shared/creatorHub'
import { formatDateTime, joinNames, staleText } from './creatorHubFormat'
import { dataTimeOf, stageTime } from './dataTime'

const props = defineProps<{ shops: CreatorHubShop[]; stages: CreatorHubSyncStage[]; running: boolean; /** 统计区间，写进提示里 */ range?: string }>()
const emit = defineEmits<{ sync: [shopIds: string[]] }>()
const { t, locale } = useI18n()

const now = ref(Date.now())
const clock = setInterval(() => { now.value = Date.now() }, 60_000)
onBeforeUnmount(() => clearInterval(clock))

const time = computed(() => dataTimeOf(props.shops, props.stages, now.value))
const short = (at: number) => formatDateTime(at).slice(5)
const many = computed(() => props.shops.length > 1)
const text = computed(() => {
  const value = time.value
  if (value.failed) return `${many.value ? `${joinNames(value.failed.shops, locale.value)} · ` : ''}${staleText(value.failed.stages, value.failed.at, t, locale.value)}`
  if (value.never.length) return many.value ? t('creatorHub.dataTime.neverShops', { names: joinNames(value.never, locale.value) }) : t('creatorHub.dataTime.never')
  return value.at ? t('creatorHub.dataTime.at', { time: short(value.at) }) : ''
})
const warn = computed(() => Boolean(time.value.failed || time.value.never.length || time.value.old))
const detail = computed(() => props.shops.map((shop) => `${many.value ? `${shop.name}: ` : ''}${props.stages.map((stage) => { const at = stageTime(shop, stage); return `${t(`creatorHub.sync.stage.${stage}`)} ${at ? short(at) : '–'}` }).join(' · ')}`).concat(props.range || []).join('\n'))
</script>

<template>
  <span v-if="text" class="ch-datatime" data-testid="creator-hub-data-time">
    <span :class="warn ? 'km-tag warning' : 'vg-num'" :title="`${text}\n${detail}`"><span class="vg-ellipsis">{{ text }}</span></span>
    <span v-if="warn && running" class="ch-nowrap">{{ t('creatorHub.shops.syncing') }}</span>
    <button v-else-if="warn" type="button" class="vg-link" data-testid="creator-hub-data-time-sync" @click="emit('sync', time.shopIds)">{{ t('creatorHub.shops.sync') }}</button>
  </span>
</template>
