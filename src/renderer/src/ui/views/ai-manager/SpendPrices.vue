<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Tags, X } from 'lucide-vue-next'
import { priceKey } from '../../../../../shared/spendPrice'
import type { SpendLedger, SpendModelRow } from '../../../../../shared/spendLedger'
import { useSpendText } from './spendText'

/** 单价和倍率：公开价 × 倍率 = 估算用的价；也可以自己填实际的价 */
const props = defineProps<{ ledger: SpendLedger; filling: boolean }>()
const emit = defineEmits<{ close: []; saved: []; fill: [] }>()
const { t } = useI18n()
const { money, platformName } = useSpendText()
const api = window.api.contentHub
type Unit = 'time' | 'image' | 'second'
const UNITS: Unit[] = ['second', 'time', 'image']
const error = ref('')
const box = ref<HTMLElement>()
onMounted(() => box.value?.focus())

/** 同一个模型看图、对话各有一行，价是同一个 */
const rows = computed(() => {
  const seen = new Map<string, SpendModelRow>()
  for (const row of props.ledger.models) {
    const key = priceKey(row.platform, row.model)
    const old = seen.get(key)
    seen.set(key, old ? { ...old, count: old.count + row.count, unpriced: old.unpriced + row.unpriced } : row)
  }
  return [...seen].map(([key, row]) => ({ key, row }))
})
const platforms = computed(() => [...new Set(rows.value.map(({ row }) => row.platform))].filter((platform) => platform === 'xibapi'))
const rateOf = (platform: string) => props.ledger.rates[platform]
const draft = reactive<Record<string, { unit: Unit; yuan: string }>>({})
const draftOf = (key: string, row: SpendModelRow) => (draft[key] ||= { unit: row.price && row.price.unit !== 'token' ? row.price.unit : row.use === 'video' ? 'second' : row.use === 'image' ? 'image' : 'time', yuan: row.own && row.price && row.price.unit !== 'token' ? String(row.price.yuan) : '' })
/** 公开价乘上倍率以后是多少 */
function listed(row: SpendModelRow) {
  const price = row.price
  if (!price || row.own) return ''
  const rate = rateOf(row.platform) ?? 1
  if (price.unit === 'token') return t('aiManager.ledger.tokens', { input: money(price.in * rate), output: money(price.out * rate) })
  const values = [...Object.entries(price.tiers || {}).map(([size, yuan]) => `${size} ${money(yuan * rate, 3)}`), money(price.yuan * rate, 3)]
  return `${values.join(' / ')} ${t(`aiManager.ledger.units.${price.unit}`)}`
}

async function run(task: () => Promise<unknown>) {
  error.value = ''
  try { await task(); emit('saved') } catch (cause) { error.value = String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }
}
function savePrice(key: string, row: SpendModelRow) {
  const { unit, yuan } = draftOf(key, row)
  const text = yuan.trim()
  if (!text && !row.own) return
  if (row.own && row.price && row.price.unit === unit && Number(text) === row.price.yuan && text) return
  void run(() => api.aiManagerSpendPrice({ platform: row.platform, model: row.model, unit, yuan: text ? Number(text) : null }))
}
const saveRate = (platform: string, event: Event) => { const value = (event.target as HTMLInputElement).value.trim(); if (value && Number(value) !== rateOf(platform)) void run(() => api.aiManagerSpendRate({ platform, rate: Number(value) })) }
const day = (at: number) => new Date(at).toLocaleDateString()
</script>

<template>
  <Teleport to="body">
    <div class="vg-scope vg-backdrop" @click.self="emit('close')" @keydown.esc="emit('close')">
      <section ref="box" class="vg-dialog vg-dialog--wide" role="dialog" aria-modal="true" aria-labelledby="spend-prices-title" tabindex="-1" data-testid="spend-prices-dialog">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Tags /></span>
            <div><h2 id="spend-prices-title">{{ t('aiManager.ledger.prices') }}</h2><p>{{ t('aiManager.ledger.pricesDesc', { day: day(ledger.listAt) }) }}</p></div>
          </div>
          <button type="button" class="vg-icon-btn" :aria-label="t('common.close')" @click="emit('close')"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body">
          <div v-if="error" class="vg-notice vg-notice--danger" role="alert">{{ error }}</div>
          <label v-for="platform in platforms" :key="platform" class="sp__rate">
            <span><b>{{ t('aiManager.ledger.rate', { platform: platformName(platform) }) }}</b><small>{{ t('aiManager.ledger.rateDesc') }}</small></span>
            <input class="vg-input" type="number" min="0.01" max="100" step="0.01" :value="rateOf(platform) ?? ''" placeholder="1" :data-testid="`spend-rate-${platform}`" @change="saveRate(platform, $event)" />
          </label>
          <p v-if="!rows.length" class="vg-muted">{{ t('aiManager.ledger.empty') }}</p>
          <table v-else class="vg-table vg-table--compact">
            <thead><tr><th>{{ t('aiManager.ledger.col.model') }}</th><th class="km-num">{{ t('aiManager.ledger.col.used') }}</th><th class="km-num">{{ t('aiManager.ledger.col.listed') }}</th><th>{{ t('aiManager.ledger.col.own') }}</th></tr></thead>
            <tbody>
              <tr v-for="{ key, row } in rows" :key="key">
                <td class="sp__model">{{ row.model }}<small>{{ platformName(row.platform) }}</small></td>
                <td class="km-num">{{ t('aiManager.ledger.times', { count: row.count.toLocaleString() }) }}</td>
                <td class="km-num">{{ listed(row) || (row.own ? '–' : t('aiManager.ledger.noPrice')) }}</td>
                <td><div class="sp__own">
                  <input v-model="draftOf(key, row).yuan" class="vg-input" type="number" min="0" step="0.001" :placeholder="t('aiManager.ledger.ownPlaceholder')" :aria-label="`${row.model} ${t('aiManager.ledger.col.own')}`" @change="savePrice(key, row)" />
                  <select v-model="draftOf(key, row).unit" class="vg-select" :aria-label="t('aiManager.ledger.unit')" @change="savePrice(key, row)"><option v-for="unit in UNITS" :key="unit" :value="unit">{{ t(`aiManager.ledger.units.${unit}`) }}</option></select>
                </div></td>
              </tr>
            </tbody>
          </table>
        </div>
        <footer class="vg-dialog__foot">
          <span>{{ t('aiManager.ledger.onlyLater') }}</span>
          <div class="vg-dialog__foot-actions">
            <button v-if="ledger.fillable" type="button" class="vg-btn" :disabled="filling" data-testid="spend-fill" @click="emit('fill')">{{ t('aiManager.ledger.fill', { count: ledger.fillable }) }}</button>
            <button type="button" class="vg-btn vg-btn--primary" @click="emit('close')">{{ t('aiManager.ledger.done') }}</button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.sp__rate { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 16px; border: 1px solid var(--km-line); border-radius: var(--km-radius-md); }
.sp__rate b { font-size: 14px; font-weight: 600; color: var(--km-text); }
.sp__rate .vg-input { flex: none; width: 96px; text-align: right; }
th.km-num { text-align: right; }
small { display: block; font-size: 12px; line-height: 18px; color: var(--km-muted); }
.sp__model { overflow-wrap: anywhere; }
.sp__own { display: flex; gap: 8px; }
.sp__own .vg-input { width: 104px; text-align: right; }
.sp__own .vg-select { width: 96px; }
</style>
