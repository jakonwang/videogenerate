<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { ctrOf, EFFECT_DAYS, payRateOf, type ImageEffect } from '../../../../../shared/storeEdits'

/** 换图前后各 14 天的对比。没满 14 天只显示进度，不提前下结论 */
const props = defineProps<{ effect: ImageEffect; compact?: boolean }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.goods.rec.${key}`, params)

const percent = (value: number | undefined) => (value === undefined ? '—' : `${new Intl.NumberFormat(locale.value, { maximumFractionDigits: 2, minimumFractionDigits: 1 }).format(value * 100)}%`)
/** 前后读到的天数可能不一样，按每天比才公平 */
const daily = (value: number, days: number) => (days ? new Intl.NumberFormat(locale.value, { maximumFractionDigits: value / days < 10 ? 1 : 0 }).format(value / days) : '—')
const cells = computed(() => {
  const { before, after } = props.effect
  return [
    { key: 'viewers', before: daily(before.viewers, before.days), after: daily(after.viewers, after.days) },
    { key: 'ctr', before: percent(ctrOf(before)), after: percent(ctrOf(after)) },
    { key: 'pay', before: percent(payRateOf(before)), after: percent(payRateOf(after)) },
    { key: 'orders', before: daily(before.orders, before.days), after: daily(after.orders, after.days) },
  ]
})
const title = computed(() => (props.effect.state === 'ready' ? k(`verdict.${props.effect.verdict}`) : k(`effect.${props.effect.state}`)))
</script>

<template>
  <div v-if="effect.state === 'waiting'" class="ief" data-testid="image-effect">
    <b>{{ k('day', { day: effect.day, total: EFFECT_DAYS }) }}</b>
    <span class="ief__bar"><i :style="{ width: `${(effect.day / EFFECT_DAYS) * 100}%` }" /></span>
    <small v-if="!compact">{{ k('waitHint') }}</small>
  </div>
  <div v-else class="ief" :class="{ 'is-compact': compact }" data-testid="image-effect">
    <b :class="`is-${effect.verdict || effect.state}`">{{ title }}</b>
    <dl v-if="effect.state !== 'nodata'" :class="{ 'is-dim': effect.state === 'low' }">
      <div v-for="cell in cells" :key="cell.key" :title="k(`metric.${cell.key}`)"><dt>{{ k(`metric.${cell.key}`) }}</dt><dd>{{ cell.before }}<i>→</i><strong>{{ cell.after }}</strong></dd></div>
    </dl>
    <small v-if="!compact && effect.state === 'ready' && effect.shopBefore !== undefined && effect.shopAfter !== undefined">{{ k('shopRate', { before: percent(effect.shopBefore), after: percent(effect.shopAfter) }) }}</small>
    <small v-else-if="!compact && effect.state !== 'ready'">{{ k(`effectHint.${effect.state}`) }}</small>
  </div>
</template>

<style scoped>
.ief { display: flex; flex: 1; flex-direction: column; gap: 8px; min-width: 0; max-width: 640px; font-size: 13px; }
.ief > b { font-weight: 600; }
.ief > b.is-up { color: var(--theme-accent); }
.ief > b.is-down { color: var(--theme-danger-text); }
.ief small { color: var(--theme-text-muted); font-size: 12.5px; line-height: 1.6; }
.ief__bar { display: block; max-width: 420px; height: 5px; overflow: hidden; border-radius: 9px; background: var(--theme-control-hover); }
.ief__bar i { display: block; height: 100%; border-radius: inherit; background: var(--theme-accent); }
.ief dl { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px 18px; margin: 0; }
.ief dt { color: var(--theme-text-muted); font-size: 12px; }
.ief dd { display: flex; align-items: baseline; gap: 6px; margin: 2px 0 0; color: var(--theme-text-secondary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.ief dd i { color: var(--theme-text-muted); font-style: normal; }
.ief dd strong { color: var(--theme-text); font-size: 15px; font-weight: 600; }
.ief .is-dim { opacity: .6; }
.ief.is-compact { gap: 3px; max-width: 480px; }
.ief.is-compact > b { font-size: 12.5px; }
.ief.is-compact dt { display: none; }
.ief.is-compact dd { margin: 0; font-size: 12.5px; }
.ief.is-compact dd strong { font-size: 13px; }
@container records (max-width: 760px) { .ief dl { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
