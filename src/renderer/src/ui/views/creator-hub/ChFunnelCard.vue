<script setup lang="ts">
// 寄样漏斗：申请 → 寄出 → 发视频 → 出单
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShopOverview } from '../../../../../shared/creatorHub'
import { formatCount, formatPercent } from './creatorHubFormat'

const props = defineProps<{ totals?: CreatorHubShopOverview }>()
const emit = defineEmits<{ fulfillment: [] }>()
const { t } = useI18n()
const funnel = computed(() => {
  const f = props.totals?.sampleFunnel
  if (!f) return []
  const steps: Array<{ label: string; value: number; rate?: number; hint?: string }> = [
    { label: t('creatorHub.overview.funnelApplications'), value: f.applications },
    { label: t('creatorHub.overview.funnelShipped'), value: f.shipped },
    // 和「发视频比例」同一个算法：还没到期的不算
    { label: t('creatorHub.overview.funnelFulfilled'), value: f.fulfilled, rate: props.totals?.fulfillmentRate, hint: t('creatorHub.fulfillment.rateHint') },
    { label: t('creatorHub.overview.funnelWithSales'), value: f.withSales },
  ]
  const max = Math.max(1, steps[0].value)
  return steps.map((step, index) => ({ ...step, width: Math.max(3, (step.value / max) * 100), rate: step.hint ? step.rate : index ? (steps[index - 1].value ? step.value / steps[index - 1].value : undefined) : undefined }))
})
</script>

<template>
  <section v-if="funnel.length" class="vg-card" data-testid="creator-hub-funnel">
    <div class="vg-card__head">
      <span class="vg-card__title">{{ t('creatorHub.overview.funnelTitle') }}</span>
      <button class="vg-link" :title="t('creatorHub.fulfillment.rateHint')" @click="emit('fulfillment')">{{ t('creatorHub.overview.fulfillmentRate', { rate: formatPercent(totals?.fulfillmentRate) }) }}</button>
    </div>
    <div class="ch-funnel">
      <div v-for="step in funnel" :key="step.label" class="ch-funnel__row">
        <span class="ch-funnel__label">{{ step.label }}</span>
        <div class="ch-funnel__track"><div class="ch-funnel__bar" :style="{ width: `${step.width}%` }" /></div>
        <span class="ch-funnel__value vg-num">{{ formatCount(step.value) }}</span>
        <span class="ch-funnel__rate vg-muted vg-num" :title="step.hint">{{ step.rate != null ? formatPercent(step.rate) : '' }}</span>
      </div>
    </div>
    <p class="vg-muted ch-small">{{ t('creatorHub.overview.funnelHint') }}</p>
  </section>
</template>
