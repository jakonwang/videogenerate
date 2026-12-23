<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Gauge } from 'lucide-vue-next'
import type { AiManagerCaps } from '../../../../../shared/aiManagerCaps'
import type { AiManagerSettings } from '../../../../../shared/aiManager'
import type { useAiManager } from './useAiManager'

/** 设置 · 自动做的额度：店长和 Claude 只能在里面自己做，超出的等你批 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state, save } = props.manager
const caps = computed(() => state.value!.settings.caps)
/** 额度只能在电脑上改，网页转过来的后台不收 */
const locked = !/Electron/i.test(navigator.userAgent)
const currency = computed(() => state.value!.stats.currency || '')

type Row = { group: keyof AiManagerCaps; key: string; min: number; max: number; step?: number; unit: string; percent?: boolean; wide?: boolean }
const ROWS: Row[] = [
  { group: 'ads', key: 'maxDailySpend', min: 0, max: 1e12, step: 100000, unit: 'money', wide: true },
  { group: 'ads', key: 'maxRaisePct', min: 5, max: 30, unit: 'pct' },
  { group: 'ads', key: 'cooldownDays', min: 3, max: 14, unit: 'days' },
  { group: 'ads', key: 'mainSharePct', min: 5, max: 100, unit: 'pct' },
  { group: 'creators', key: 'samplesPerShop', min: 0, max: 20, unit: 'samples' },
  { group: 'creators', key: 'minFulfillment', min: 30, max: 100, unit: 'pct', percent: true },
  { group: 'brakes', key: 'staleDays', min: 1, max: 3, unit: 'days' },
  { group: 'brakes', key: 'profitDownDays', min: 2, max: 7, unit: 'days' },
  { group: 'brakes', key: 'failures', min: 1, max: 3, unit: 'times' },
]
const GROUPS = ['ads', 'creators', 'brakes'] as const
const valueOf = (row: Row) => {
  const raw = (caps.value[row.group] as Record<string, number>)[row.key]!
  return row.percent ? Math.round(raw * 100) : raw
}
function change(row: Row, event: Event) {
  const input = event.target as HTMLInputElement
  const next = Number(input.value)
  if (input.value.trim() === '' || !Number.isFinite(next)) { input.value = String(valueOf(row)); return }
  void save({ caps: { [row.group]: { [row.key]: row.percent ? next / 100 : next } } as unknown as AiManagerSettings['caps'] })
}
const unitText = (row: Row) => (row.unit === 'money' ? currency.value : t(`aiManager.caps.unit.${row.unit}`))
</script>

<template>
  <div class="vg-card aim-caps" data-testid="ai-manager-caps">
    <h3><Gauge :size="16" /> {{ t('aiManager.caps.title') }}</h3>
    <p class="vg-muted">{{ t('aiManager.caps.desc') }}</p>
    <section v-for="group in GROUPS" :key="group">
      <b>{{ t(`aiManager.caps.${group}.title`) }}</b>
      <label v-for="row in ROWS.filter((item) => item.group === group)" :key="row.key" class="aim-caps__row">
        <span>{{ t(`aiManager.caps.${group}.${row.key}`) }}<small v-if="row.key === 'maxDailySpend' && !valueOf(row)">{{ t('aiManager.caps.noSpendCap') }}</small></span>
        <span class="aim-caps__input"><input class="vg-input vg-input--sm" :class="{ 'is-wide': row.wide }" type="number" :min="row.min" :max="row.max" :step="row.step || 1" :value="valueOf(row)" :disabled="locked" :data-testid="`ai-manager-cap-${row.key}`" @change="change(row, $event)" /><small>{{ unitText(row) }}</small></span>
      </label>
    </section>
  </div>
</template>

<style scoped>
.aim-caps { display: flex; flex-direction: column; gap: 10px; padding: 12px 16px; }
.aim-caps h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14px; font-weight: 700; color: var(--km-text); }
.aim-caps h3 svg { color: var(--km-brand-text); }
.aim-caps p { margin: 0; font-size: 12px; }
.aim-caps section { padding-top: 10px; border-top: 1px solid var(--km-border); }
.aim-caps section > b { font-size: 13px; font-weight: 600; color: var(--km-text); }
.aim-caps__row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 8px; font-size: 13px; color: var(--km-text); }
.aim-caps__row small { font-size: 12px; color: var(--km-muted); }
.aim-caps__row > span:first-child small { display: block; margin-top: 2px; }
.aim-caps__input { display: flex; align-items: center; gap: 6px; flex: none; }
.aim-caps__input .vg-input { width: 72px; text-align: right; font-variant-numeric: tabular-nums; }
.aim-caps__input .vg-input.is-wide { width: 132px; }
.aim-caps__input small { min-width: 32px; }
</style>
