<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SpendDay } from '../../../../../shared/spendLedger'
import { useSpendText } from './spendText'

/** 近 30 天每天花了多少：出视频、出图、看图和对话叠在一根柱子上 */
const props = defineProps<{ days: SpendDay[] }>()
const { t } = useI18n()
const { money, total } = useSpendText()
const SERIES = [
  { key: 'video', label: 'aiManager.ledger.uses.video', of: (day: SpendDay) => day.video },
  { key: 'image', label: 'aiManager.ledger.uses.image', of: (day: SpendDay) => day.image },
  { key: 'look', label: 'aiManager.ledger.lookChat', of: (day: SpendDay) => day.look + day.chat },
] as const
/** 顶上那条线取整齐的数 */
const top = computed(() => {
  const max = Math.max(...props.days.map((day) => day.total.yuan), 1)
  const unit = 10 ** Math.floor(Math.log10(max))
  return [1, 2, 5, 10].map((step) => step * unit).find((value) => value >= max)!
})
const drawn = (day: SpendDay) => SERIES.filter((one) => one.of(day) > 0)
const at = ref(-1)
const picked = computed(() => props.days[at.value])
const short = (day: string) => day.slice(5).replace('-', '/')
/** 每隔几天写一个日期，最后一天一定写 */
const labelled = (index: number) => (props.days.length - 1 - index) % 7 === 0
</script>

<template>
  <div class="aim-card chart" data-testid="spend-chart">
    <div class="aim-card__hd">
      <h3>{{ t('aiManager.ledger.daily') }}</h3>
      <div class="aim-card__right chart__legend"><span v-for="item in SERIES" :key="item.key"><i :class="`is-${item.key}`"></i>{{ t(item.label) }}</span></div>
    </div>
    <div class="aim-card__bd">
      <div class="chart__plot" @pointerleave="at = -1">
        <span class="chart__line" style="bottom: 100%"><em>{{ money(top) }}</em></span>
        <span class="chart__line" style="bottom: 50%"><em>{{ money(top / 2) }}</em></span>
        <div class="chart__bars">
          <button v-for="(day, index) in days" :key="day.day" type="button" class="chart__day" :class="{ 'is-on': at === index }" :aria-label="`${day.day} ${total(day.total)}`" @pointerenter="at = index" @focus="at = index" @blur="at = -1">
            <span class="chart__stack"><i v-for="item in drawn(day)" :key="item.key" :class="`is-${item.key}`" :style="{ height: `${(item.of(day) / top) * 100}%` }"></i></span>
            <small v-if="labelled(index)">{{ short(day.day) }}</small>
          </button>
        </div>
        <div v-if="picked" class="chart__tip" :class="{ 'is-left': at > days.length / 2 }" :style="{ '--at': (at + 0.5) / days.length }" role="status">
          <b>{{ short(picked.day) }}</b><b class="km-num">{{ total(picked.total) }}</b>
          <template v-for="item in SERIES" :key="item.key"><span><i :class="`is-${item.key}`"></i>{{ t(item.label) }}</span><span class="km-num">{{ money(item.of(picked)) }}</span></template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.is-video { background: var(--km-chart-2); }
.is-image { background: var(--km-chart-1); }
.is-look { background: var(--km-chart-4); }
.chart__legend { flex-wrap: wrap; gap: 4px 14px; font-size: 12px; color: var(--km-muted); }
.chart__legend span, .chart__tip span:not(.km-num) { display: inline-flex; align-items: center; gap: 6px; }
.chart__legend i, .chart__tip i { flex: none; width: 8px; height: 8px; border-radius: 2px; }
.chart__plot { position: relative; height: 200px; margin: 12px 0 24px; padding-left: 64px; border-bottom: 1px solid var(--km-border); }
.chart__line { position: absolute; right: 0; left: 0; border-top: 1px solid var(--km-line); }
.chart__line em { position: absolute; top: -9px; left: 0; padding-right: 8px; background: var(--km-panel); font-size: 12px; font-style: normal; line-height: 18px; font-variant-numeric: tabular-nums; color: var(--km-muted); }
.chart__bars { position: relative; display: flex; height: 100%; }
.chart__day { position: relative; display: flex; flex: 1; align-items: stretch; justify-content: center; min-width: 0; height: 100%; padding: 0 2px; border: 0; background: none; cursor: default; }
.chart__day.is-on { background: var(--km-hover); }
.chart__day:focus-visible { outline: 2px solid var(--km-brand); outline-offset: -2px; }
.chart__stack { display: flex; flex-direction: column-reverse; justify-content: flex-start; gap: 2px; width: 100%; max-width: 20px; height: 100%; }
.chart__stack i { flex: none; min-height: 1px; }
.chart__stack i:last-child { border-radius: 4px 4px 0 0; }
.chart__day small { position: absolute; top: calc(100% + 4px); left: 50%; font-size: 12px; line-height: 18px; white-space: nowrap; color: var(--km-muted); transform: translateX(-50%); font-variant-numeric: tabular-nums; }
.chart__tip { position: absolute; z-index: 2; top: 0; left: calc(64px + (100% - 64px) * var(--at) + 14px); display: grid; grid-template-columns: auto auto; gap: 4px 16px; padding: 10px 12px; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-raised); box-shadow: var(--km-shadow); font-size: 12px; line-height: 18px; white-space: nowrap; color: var(--km-body); pointer-events: none; }
.chart__tip.is-left { transform: translateX(calc(-100% - 28px)); }
.chart__tip b { color: var(--km-text); }
</style>
