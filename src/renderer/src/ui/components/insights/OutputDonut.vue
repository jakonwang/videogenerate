<script setup lang="ts">
import { computed } from 'vue'

/** Ring chart of how the period's output splits across production lines, with a legend beside it. */
export type DonutSegment = { key: string; label: string; value: number; color: string }

const props = defineProps<{ segments: DonutSegment[]; totalLabel: string; locale: string }>()

const SIZE = 150
const STROKE = 18
const R = (SIZE - STROKE) / 2
const C = 2 * Math.PI * R

const total = computed(() => props.segments.reduce((sum, row) => sum + row.value, 0))
const arcs = computed(() => {
  let offset = 0
  return props.segments.filter((row) => row.value > 0).map((row) => {
    const length = (row.value / total.value) * C
    const arc = { key: row.key, color: row.color, dash: `${Math.max(0, length - (props.segments.length > 1 ? 2 : 0))} ${C}`, offset: -offset }
    offset += length
    return arc
  })
})

function share(value: number) {
  if (!total.value) return '0%'
  const pct = (value / total.value) * 100
  return `${new Intl.NumberFormat(props.locale, { maximumFractionDigits: 1 }).format(pct)}%`
}
</script>

<template>
  <div class="donut-wrap">
  <div class="donut">
    <div class="donut__ring">
      <svg :viewBox="`0 0 ${SIZE} ${SIZE}`" aria-hidden="true">
        <circle :cx="SIZE / 2" :cy="SIZE / 2" :r="R" class="donut__track" :stroke-width="STROKE" />
        <circle
          v-for="arc in arcs"
          :key="arc.key"
          :cx="SIZE / 2"
          :cy="SIZE / 2"
          :r="R"
          fill="none"
          :stroke="arc.color"
          :stroke-width="STROKE"
          :stroke-dasharray="arc.dash"
          :stroke-dashoffset="arc.offset"
          :transform="`rotate(-90 ${SIZE / 2} ${SIZE / 2})`"
          class="donut__arc"
        />
      </svg>
      <span class="donut__center">
        <strong class="vg-num">{{ new Intl.NumberFormat(locale).format(total) }}</strong>
        <span>{{ totalLabel }}</span>
      </span>
    </div>
    <ul class="donut__legend">
      <li v-for="row in segments" :key="row.key">
        <i :style="{ background: row.color }"></i>
        <span class="donut__name" :title="row.label">{{ row.label }}</span>
        <span class="donut__count vg-num">{{ row.value }}</span>
        <span class="donut__share vg-num">{{ share(row.value) }}</span>
      </li>
    </ul>
  </div>
  </div>
</template>

<style scoped>
.donut-wrap { flex: 1; display: flex; border-top: 1px solid var(--km-line); container-type: inline-size; }
.donut { display: flex; flex: 1; align-items: center; justify-content: center; gap: 24px; min-width: 0; padding: 14px 16px; }
.donut__ring { position: relative; flex-shrink: 0; width: 124px; height: 124px; }
.donut__ring svg { display: block; width: 100%; height: 100%; }
.donut__track { fill: none; stroke: var(--km-raised); }
.donut__center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.donut__center strong { color: var(--km-text); font-size: 22px; font-weight: 600; line-height: 1.2; }
.donut__center span { color: var(--km-muted); font-size: 12px; }
.donut__legend { display: flex; flex: 1; flex-direction: column; gap: 10px; min-width: 0; max-width: 280px; margin: 0; padding: 0; list-style: none; }
.donut__legend li { display: grid; grid-template-columns: 8px minmax(0, 1fr) auto 44px; gap: 8px; align-items: center; color: var(--km-muted); font-size: 13px; }
.donut__legend i { width: 8px; height: 8px; border-radius: 50%; }
.donut__name { overflow: hidden; color: var(--km-body); text-overflow: ellipsis; white-space: nowrap; }
.donut__count, .donut__share { text-align: right; }
.donut__count { color: var(--km-text); font-weight: 600; }
/* 太窄时圆环和图例上下放，名字不被截断 */
@container (max-width: 320px) {
  .donut { flex-direction: column; gap: 14px; }
  .donut__legend { width: 100%; max-width: none; }
}
</style>
