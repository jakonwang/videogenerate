<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

/**
 * 概览页的走势图：平滑曲线 + 淡渐变填充；gapFrom 之后（有店停同步、少算了）画成虚线并加分界线；
 * 鼠标移上去显示当天每条线的值。按实际像素宽度画，字和线不会被拉伸。
 */
export type TrendSeries = { key: string; label: string; color: string; values: Array<number | null>; area?: boolean }
export type TrendRefLine = { label: string; value: number; color: string }

const props = defineProps<{
  dates: string[]
  series: TrendSeries[]
  refLines?: TrendRefLine[]
  format: (value: number) => string
  axisFormat?: (value: number) => string
  /** 这一天（含）之后的数据不全 */
  gapFrom?: string
  height?: number
  ariaLabel: string
}>()

const box = ref<HTMLElement | null>(null)
const width = ref(720)
let observer: ResizeObserver | null = null
onMounted(() => {
  if (!box.value) return
  width.value = Math.max(280, Math.round(box.value.clientWidth) || 720)
  observer = new ResizeObserver((entries) => {
    const next = Math.round(entries[0]?.contentRect.width || 0)
    if (next > 0) width.value = Math.max(280, next)
  })
  observer.observe(box.value)
})
onBeforeUnmount(() => observer?.disconnect())

const height = computed(() => props.height || 240)
const hover = ref<number | null>(null)
const values = computed(() => [
  ...props.series.flatMap((serie) => serie.values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))),
  ...(props.refLines || []).map((line) => line.value),
])
const yMax = computed(() => {
  const max = Math.max(0, ...values.value)
  if (max <= 0) return 1
  const magnitude = 10 ** Math.floor(Math.log10(max))
  return Math.ceil((max * 1.1) / magnitude) * magnitude
})
const ticks = computed(() => [0, 0.5, 1].map((ratio) => ratio * yMax.value))
const axis = (value: number) => (props.axisFormat || props.format)(value)
const pad = computed(() => ({ top: 12, bottom: 28, left: Math.ceil(Math.max(30, ...ticks.value.map((tick) => axis(tick).length * 6.6)) + 12), right: 14 }))
const innerW = computed(() => width.value - pad.value.left - pad.value.right)
const innerH = computed(() => height.value - pad.value.top - pad.value.bottom)
const x = (index: number) => pad.value.left + (props.dates.length <= 1 ? innerW.value / 2 : (index / (props.dates.length - 1)) * innerW.value)
const y = (value: number) => pad.value.top + innerH.value - (value / yMax.value) * innerH.value
const gapIndex = computed(() => (props.gapFrom ? props.dates.findIndex((date) => date >= props.gapFrom!) : -1))

/** 平滑曲线（Catmull-Rom 转贝塞尔），断点（null）处断开 */
function smooth(points: Array<[number, number]>) {
  if (!points.length) return ''
  let d = `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[i + 2] || p2
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`
  }
  return d
}
function segment(serie: TrendSeries, from: number, to: number) {
  const points: Array<[number, number]> = []
  for (let index = from; index <= to; index++) {
    const value = serie.values[index]
    if (value === null || value === undefined || !Number.isFinite(value)) continue
    points.push([x(index), y(value)])
  }
  return points
}
const lines = computed(() => props.series.map((serie) => {
  const last = serie.values.length - 1
  const cut = gapIndex.value > 0 ? gapIndex.value - 1 : -1
  const solid = segment(serie, 0, cut >= 0 ? cut : last)
  const dashed = cut >= 0 ? segment(serie, cut, last) : []
  const all = segment(serie, 0, last)
  const bottom = pad.value.top + innerH.value
  const area = serie.area && all.length > 1 ? `${smooth(all)} L${all[all.length - 1][0].toFixed(1)},${bottom} L${all[0][0].toFixed(1)},${bottom} Z` : ''
  return { ...serie, solid: smooth(solid), dashed: smooth(dashed), area }
}))
const labelEvery = computed(() => Math.max(1, Math.ceil(props.dates.length / Math.max(2, Math.floor(innerW.value / 70)))))
const shortDate = (date: string) => date.slice(5, 10)

function onMove(event: MouseEvent) {
  if (!props.dates.length) return
  const rect = (event.currentTarget as SVGElement).getBoundingClientRect()
  const ratio = (event.clientX - rect.left - pad.value.left) / Math.max(1, innerW.value)
  hover.value = Math.min(props.dates.length - 1, Math.max(0, Math.round(ratio * (props.dates.length - 1))))
}
const tip = computed(() => {
  if (hover.value === null) return null
  const index = hover.value
  const left = x(index)
  return {
    left,
    flip: left > width.value * 0.62,
    date: props.dates[index],
    rows: props.series.map((serie) => ({ key: serie.key, label: serie.label, color: serie.color, value: serie.values[index] })),
    partial: gapIndex.value >= 0 && index >= gapIndex.value,
  }
})
</script>

<template>
  <div ref="box" class="tc" :style="{ height: `${height}px` }">
    <svg :width="width" :height="height" role="img" :aria-label="ariaLabel" @mousemove="onMove" @mouseleave="hover = null">
      <defs>
        <linearGradient v-for="line in lines" :id="`tc-${line.key}`" :key="line.key" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" :stop-color="line.color" stop-opacity=".22" />
          <stop offset="1" :stop-color="line.color" stop-opacity="0" />
        </linearGradient>
      </defs>
      <g class="tc-grid">
        <template v-for="tick in ticks" :key="tick">
          <line :x1="pad.left" :x2="width - pad.right" :y1="y(tick)" :y2="y(tick)" />
          <text :x="pad.left - 10" :y="y(tick) + 4" text-anchor="end">{{ axis(tick) }}</text>
        </template>
        <template v-for="(date, index) in dates" :key="date">
          <text v-if="index % labelEvery === 0 || index === dates.length - 1" :x="x(index)" :y="height - 8" text-anchor="middle">{{ shortDate(date) }}</text>
        </template>
      </g>
      <line v-if="gapIndex > 0" class="tc-gap" :x1="(x(gapIndex - 1) + x(gapIndex)) / 2" :x2="(x(gapIndex - 1) + x(gapIndex)) / 2" :y1="pad.top" :y2="pad.top + innerH" />
      <line v-for="line in refLines || []" :key="line.label" class="tc-ref" :x1="pad.left" :x2="width - pad.right" :y1="y(line.value)" :y2="y(line.value)" :stroke="line.color" />
      <path v-for="line in lines" v-show="line.area" :key="`a-${line.key}`" :d="line.area" :fill="`url(#tc-${line.key})`" />
      <template v-for="line in lines" :key="`l-${line.key}`">
        <path :d="line.solid" fill="none" :stroke="line.color" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />
        <path v-if="line.dashed" :d="line.dashed" fill="none" :stroke="line.color" stroke-width="2" stroke-dasharray="5 5" stroke-linecap="round" opacity=".85" />
      </template>
      <template v-if="tip">
        <line class="tc-cross" :x1="tip.left" :x2="tip.left" :y1="pad.top" :y2="pad.top + innerH" />
        <template v-for="row in tip.rows" :key="row.key">
          <circle v-if="typeof row.value === 'number'" :cx="tip.left" :cy="y(row.value)" r="4.5" class="tc-dot" :stroke="row.color" />
        </template>
      </template>
    </svg>
    <div v-if="tip" class="tc-tip" :style="{ left: `${tip.left}px` }" :class="{ 'is-flip': tip.flip }">
      <b>{{ tip.date }}</b>
      <span v-for="row in tip.rows" :key="row.key"><i :style="{ background: row.color }"></i>{{ row.label }}<em>{{ typeof row.value === 'number' ? format(row.value) : '—' }}</em></span>
      <small v-if="tip.partial">数据不全</small>
    </div>
  </div>
</template>

<style scoped>
.tc { position: relative; width: 100%; }
.tc svg { display: block; }
.tc-grid line { stroke: var(--theme-divider); }
.tc-grid text { fill: var(--theme-text-muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.tc-gap { stroke: var(--theme-border-control); stroke-dasharray: 3 4; }
.tc-ref { stroke-dasharray: 5 4; stroke-width: 1.4; opacity: .85; }
.tc-cross { stroke: var(--theme-text-muted); stroke-opacity: .35; }
.tc-dot { fill: var(--theme-panel); stroke-width: 2.5; }
.tc-tip { position: absolute; top: 6px; transform: translateX(14px); display: flex; flex-direction: column; gap: 4px; min-width: 150px; padding: 9px 11px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-panel); box-shadow: var(--theme-shadow-float); font-size: 12px; color: var(--theme-text-secondary); pointer-events: none; z-index: 2; }
.tc-tip.is-flip { transform: translateX(calc(-100% - 14px)); }
.tc-tip b { font-size: 12px; color: var(--theme-text-muted); font-weight: 600; }
.tc-tip span { display: flex; align-items: center; gap: 6px; }
.tc-tip i { width: 8px; height: 8px; border-radius: 50%; }
.tc-tip em { margin-left: auto; padding-left: 12px; font-style: normal; font-weight: 700; color: var(--theme-text); font-variant-numeric: tabular-nums; }
.tc-tip small { color: var(--theme-warning-text, #b45309); }
</style>
