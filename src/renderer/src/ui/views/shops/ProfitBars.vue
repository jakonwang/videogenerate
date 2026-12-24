<script setup lang="ts">
import { computed } from 'vue'

/** 每天赚了多少：赚的朝上，亏的朝下（折线图画不了负数） */
const props = defineProps<{ days: Array<{ date: string; profit: number }>; format: (value: number) => string; label: string }>()

const hasLoss = computed(() => props.days.some((day) => day.profit < 0))
const bars = computed(() => {
  const max = Math.max(1, ...props.days.map((day) => Math.abs(day.profit)))
  return props.days.map((day) => ({ ...day, height: `${Math.max((Math.abs(day.profit) / max) * 100, 2)}%` }))
})
const short = (date: string) => date.slice(5).replace('-', '/')
</script>

<template>
  <div class="bars">
    <div class="bars__plot" :class="{ 'has-neg': hasLoss }" role="img" :aria-label="label">
      <div v-for="day in bars" :key="day.date" class="bars__bar" :title="`${short(day.date)}  ${format(day.profit)}`">
        <span class="bars__pos"><i v-if="day.profit > 0" :style="{ height: day.height }"></i></span>
        <span class="bars__neg"><i v-if="day.profit < 0" :style="{ height: day.height }"></i></span>
      </div>
    </div>
    <div class="bars__axis"><span>{{ short(days[0]?.date || '') }}</span><span>{{ short(days[days.length - 1]?.date || '') }}</span></div>
  </div>
</template>

<style scoped>
.bars { display: flex; flex-direction: column; gap: 4px; }
.bars__plot { display: flex; justify-content: space-between; gap: 4px; height: 64px; }
.bars__plot.has-neg { height: 96px; }
.bars__plot:not(.has-neg) .bars__neg { display: none; }
.bars__bar { flex: 1; display: flex; flex-direction: column; }
.bars__pos, .bars__neg { flex: 1; display: flex; justify-content: center; }
.bars__pos { align-items: flex-end; border-bottom: 1px solid var(--km-line); }
.bars__neg { align-items: flex-start; }
.bars i { display: block; width: 100%; max-width: 28px; }
.bars__pos i { background: color-mix(in srgb, var(--km-chart-1) 60%, transparent); border-radius: 3px 3px 0 0; }
.bars__neg i { background: color-mix(in srgb, var(--km-danger) 60%, transparent); border-radius: 0 0 3px 3px; }
.bars__bar:hover i { filter: brightness(1.25); }
.bars__axis { display: flex; justify-content: space-between; font-size: 12px; font-variant-numeric: tabular-nums; color: var(--km-muted); }
</style>
