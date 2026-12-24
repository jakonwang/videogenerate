<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { BarChart3, ClipboardList, Film, Gauge, Layers, Package, ShieldAlert, ShoppingCart, Wallet } from 'lucide-vue-next'

/**
 * A single row of headline numbers, each with an optional change against the previous period.
 * goodWhenUp: true = rising is good (GMV), false = rising is bad, null = neutral (spend).
 */
export type GmvKpi = { key: string; label: string; value: string; change?: number | null; goodWhenUp?: boolean | null; hint?: string; sub?: string }

defineProps<{ items: GmvKpi[]; compare: boolean }>()
const { t } = useI18n()
/** 每个指标的图标；没列出的用仪表盘 */
const ICONS: Record<string, unknown> = { gmv: ShoppingCart, spend: Wallet, roi: BarChart3, profit: Layers, orders: ClipboardList, risk: ShieldAlert, todo: ShieldAlert, videos: Film, products: Package }

/** 一段文字大约占多少个数字宽（中文字比数字宽），用来把大数字缩到卡片里 */
const textUnits = (value: string) => Math.max(6, [...value].reduce((sum, char) => sum + (char.charCodeAt(0) > 255 ? 1.6 : 1), 0))
function tone(value: number | null | undefined, goodWhenUp: boolean | null | undefined) {
  if (value == null || Math.abs(value) < 0.005 || goodWhenUp == null) return 'is-flat'
  return value > 0 === goodWhenUp ? 'is-up' : 'is-down'
}
function text(value: number) {
  if (Math.abs(value) < 0.005) return '0%'
  return `${value > 0 ? '▲' : '▼'} ${Math.min(999, Math.abs(value * 100)).toFixed(1)}%`
}
</script>

<template>
  <div class="gmv-kpistrip" :style="{ '--kpi-count': items.length }">
    <div v-for="kpi in items" :key="kpi.key" class="gmv-kpistrip__item" :data-kpi="kpi.key">
      <i class="gmv-kpistrip__icon" aria-hidden="true"><component :is="ICONS[kpi.key] || Gauge" :size="22" /></i>
      <div>
        <span>{{ kpi.label }}</span>
        <p>
          <strong :title="kpi.value" :style="{ '--chars': textUnits(kpi.value) }">{{ kpi.value }}</strong>
          <em v-if="kpi.sub" class="gmv-kpistrip__sub">{{ kpi.sub }}</em>
          <small v-if="compare && kpi.change !== undefined" :class="['gmv-kpistrip__change', tone(kpi.change, kpi.goodWhenUp)]" :title="t('gmvV2.compare.vsPrevious')">
            <template v-if="kpi.change !== null">{{ text(kpi.change) }}</template>
            <i v-else>{{ t('gmvV2.compare.noPrevious') }}</i>
          </small>
          <small v-else-if="kpi.hint" class="gmv-kpistrip__hint" :title="kpi.hint">{{ kpi.hint }}</small>
        </p>
      </div>
    </div>
  </div>
</template>
