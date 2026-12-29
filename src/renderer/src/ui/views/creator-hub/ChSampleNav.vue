<script setup lang="ts">
// 寄样里的几页：放在每一页自己的筛选行最前面，不单独占一行
import { useI18n } from 'vue-i18n'
import { formatCount } from './creatorHubFormat'

defineProps<{ items: readonly string[]; counts: Record<string, number | undefined> }>()
const value = defineModel<string>({ required: true })
const { t } = useI18n()
</script>

<template>
  <div class="vg-seg vg-seg--sm" role="tablist">
    <button v-for="key in items" :key="key" type="button" role="tab" class="vg-seg__btn" :class="{ 'is-active': value === key }" :aria-selected="value === key" :data-testid="`creator-hub-samples-sub-${key}`" @click="value = key">
      {{ t(`creatorHub.samples.sub.${key}`) }}<em v-if="counts[key] || (counts[key] === 0 && ['review', 'ship', 'nudge'].includes(key))" class="cg-n">{{ formatCount(counts[key] || 0) }}</em>
    </button>
  </div>
</template>
