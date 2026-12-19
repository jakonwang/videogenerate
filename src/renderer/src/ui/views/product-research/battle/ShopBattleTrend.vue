<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed } from 'vue'
import { formatBig, type BattleMonth, type BattleStage } from '../../../../../../shared/shopBattle'
import { axisMoney, niceTicks } from './shopBattleView'

/** 月销售额走势：面积图（概览）或柱状图（销售趋势），坐标轴和最高点标注都由程序算 */
const props = withDefaults(defineProps<{ months: BattleMonth[]; currency: string; kind?: 'area' | 'bar'; stages?: BattleStage[]; fadeLastStage?: boolean; showAvg?: boolean }>(), {
  kind: 'area', stages: () => [], fadeLastStage: false, showAvg: false,
})

const money = (value: number) => formatBig(value, props.currency)
const ticks = computed(() => niceTicks(Math.max(0, ...props.months.map((item) => item.amount))))
const top = computed(() => ticks.value[ticks.value.length - 1] || 1)
const n = computed(() => props.months.length)
const xOf = (index: number) => (props.kind === 'area' ? (n.value > 1 ? (index / (n.value - 1)) * 100 : 50) : ((index + 0.5) / Math.max(1, n.value)) * 100)
const yOf = (amount: number) => (amount / top.value) * 100

const peakIndex = computed(() => props.months.reduce((best, item, index, list) => (item.amount > list[best].amount ? index : best), 0))
const peak = computed(() => props.months[peakIndex.value])

const linePath = computed(() => props.months.map((item, index) => `${index ? 'L' : 'M'}${(xOf(index) * 10).toFixed(1)},${(100 - yOf(item.amount)).toFixed(2)}`).join(' '))
const areaPath = computed(() => (n.value > 1 ? `${linePath.value} L1000,100 L0,100 Z` : ''))
/** 12 个月移动平均（不足 12 个月就用已有的月份平均） */
const avgPath = computed(() => props.months.map((_, index) => {
  const window = props.months.slice(Math.max(0, index - 11), index + 1)
  const value = window.reduce((sum, item) => sum + item.amount, 0) / window.length
  return `${index ? 'L' : 'M'}${(xOf(index) * 10).toFixed(1)},${(100 - yOf(value)).toFixed(2)}`
}).join(' '))

const xLabels = computed(() => {
  if (props.kind === 'area') {
    return props.months.flatMap((item, index) => (index === 0 || item.month.endsWith('-01') ? [{ left: xOf(index), text: item.month.slice(0, 4) }] : []))
      .filter((item, index, list) => index === 0 || item.left - list[index - 1].left > 6)
  }
  const step = Math.max(1, Math.ceil(n.value / 13))
  return props.months.flatMap((item, index) => (index % step === 0 ? [{ left: xOf(index), text: item.month.replace('-', '.') }] : []))
})

const stageOf = (month: string) => props.stages.findIndex((stage) => month >= stage.from && month <= stage.to)
const bars = computed(() => props.months.map((item, index) => {
  const stage = stageOf(item.month)
  return {
    ...item,
    height: Math.max(item.amount > 0 ? 0.6 : 0, yOf(item.amount)),
    peak: index === peakIndex.value,
    fading: props.fadeLastStage && stage >= 0 && stage === props.stages.length - 1,
    tip: ut('k_dc775977f1e1', [item.month, money(item.amount), formatBig(item.sold).replace(' ', ''), item.lives, item.videos]),
  }
}))
const bands = computed(() => {
  const out: Array<{ name: string; span: number; fading: boolean; odd: boolean }> = []
  bars.value.forEach((bar) => {
    const stage = stageOf(bar.month)
    const name = stage >= 0 ? props.stages[stage].name : ''
    const last = out[out.length - 1]
    if (last && last.name === name) last.span += 1
    else out.push({ name, span: 1, fading: bar.fading, odd: stage % 2 === 1 })
  })
  return out
})
const peakLeft = computed(() => xOf(peakIndex.value))
</script>

<template>
  <div class="sbt" :class="`is-${kind}`" data-testid="sb-chart">
    <div class="sbt__body">
      <div class="sbt__y">
        <span v-for="tick in ticks" :key="tick" :style="{ bottom: `${yOf(tick)}%` }">{{ axisMoney(tick, currency) }}</span>
      </div>
      <div class="sbt__plot">
        <i v-for="tick in ticks" :key="tick" class="sbt__grid" :style="{ bottom: `${yOf(tick)}%` }" />
        <svg v-if="kind === 'area'" viewBox="0 0 1000 100" preserveAspectRatio="none">
          <defs>
            <linearGradient id="sbt-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--theme-accent)" stop-opacity="0.42" />
              <stop offset="100%" stop-color="var(--theme-accent)" stop-opacity="0.02" />
            </linearGradient>
          </defs>
          <path :d="areaPath" fill="url(#sbt-fill)" />
          <path v-if="showAvg && n > 2" :d="avgPath" class="sbt__avg" />
          <path :d="linePath" class="sbt__line" />
        </svg>
        <div v-else class="sbt__bars">
          <div v-for="bar in bars" :key="bar.month" class="sbt__col" :class="{ 'is-peak': bar.peak, 'is-fading': bar.fading }" :title="bar.tip">
            <i :style="{ height: `${bar.height}%` }" />
          </div>
        </div>
        <template v-if="peak && peak.amount > 0">
          <i v-if="kind === 'area'" class="sbt__pk" :style="{ left: `${peakLeft}%`, height: `${yOf(peak.amount)}%` }" />
          <b v-if="kind === 'area'" class="sbt__dot" :style="{ left: `${peakLeft}%`, bottom: `${yOf(peak.amount)}%` }" />
          <em class="sbt__tip" :class="{ 'is-right': peakLeft > 82, 'is-left': peakLeft < 12 }" :style="{ left: `${peakLeft}%`, bottom: `calc(${yOf(peak.amount)}% + 12px)` }"><small>{{ ut('k_c06589c39545', [peak.month]) }}</small>{{ money(peak.amount) }}</em>
        </template>
      </div>
    </div>
    <div class="sbt__x"><span v-for="label in xLabels" :key="label.text" :style="{ left: `${label.left}%` }">{{ label.text }}</span></div>
    <div v-if="kind === 'bar' && stages.length" class="sbt__bands">
      <span v-for="(band, index) in bands" :key="index" :style="{ flex: band.span }" :class="{ 'is-fading': band.fading, 'is-odd': band.odd, 'is-empty': !band.name }" :title="band.name">{{ band.name }}</span>
    </div>
  </div>
</template>
