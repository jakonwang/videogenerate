<script setup lang="ts">
// 寄样里的几页
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import KmSubTabs from '../../components/km/KmSubTabs.vue'
import { formatCount } from './creatorHubFormat'

const props = defineProps<{ items: readonly string[]; counts: Record<string, number | undefined> }>()
const value = defineModel<string>({ required: true })
const { t } = useI18n()
const count = (key: string) => (props.counts[key] || (props.counts[key] === 0 && ['review', 'ship', 'nudge'].includes(key)) ? formatCount(props.counts[key] || 0) : undefined)
const tabs = computed(() => props.items.map((key) => ({ key, label: t(`creatorHub.samples.sub.${key}`), count: count(key), testid: `creator-hub-samples-sub-${key}` })))
</script>

<template>
  <KmSubTabs v-model="value" :items="tabs" />
</template>
