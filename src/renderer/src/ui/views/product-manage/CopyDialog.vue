<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, ArrowRight, Check, CopyPlus, X } from 'lucide-vue-next'
import { applyPriceRule, STOCK_LIMIT, type CopyMode, type CopyPlan, type CopyPlanRow, type CopySkip, type CopyTarget, type PriceRule } from '../../../../../shared/storeEdits'
import { countText, hideBroken, messageOf, priceText } from './goods'

/** 把选中的商品照样建到另一个店。目标店已经有同款的默认不选，免得重复上架 */
const props = defineProps<{ ids: string[] }>()
const emit = defineEmits<{ close: []; started: [count: number] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.goods.copy.${key}`, params)

const WAYS = ['same', 'more', 'less'] as const
const MODES: CopyMode[] = ['draft', 'live']
const dialog = ref<HTMLElement | null>(null)
const targets = ref<CopyTarget[] | null>(null)
const target = ref('')
const plan = ref<CopyPlan | null>(null)
const stock = ref('')
const way = ref<(typeof WAYS)[number]>('same')
const percent = ref('')
const mode = ref<CopyMode>('draft')
/** 已经有同款、但用户还是要再上一个的 */
const again = ref(new Set<string>())
const confirmed = ref(false)
const busy = ref(false)
const error = ref('')
let opener: HTMLElement | null = null

let token = 0
async function loadPlan() {
  const current = ++token
  plan.value = null
  if (!target.value) return
  error.value = ''
  try {
    const found = await window.api.storeEdits.planCopy({ ids: [...props.ids], shopKey: target.value, mode: mode.value })
    if (current === token) plan.value = found
  } catch (cause) { if (current === token) error.value = messageOf(cause) }
}
onMounted(async () => {
  opener = document.activeElement as HTMLElement | null
  dialog.value?.focus()
  try {
    targets.value = await window.api.storeEdits.copyTargets({ ids: [...props.ids] })
    const usable = targets.value.filter((item) => item.loggedIn)
    if (usable.length === 1) target.value = usable[0].shopKey
  } catch (cause) { error.value = messageOf(cause) }
})
onBeforeUnmount(() => { token += 1; opener?.focus?.() })
watch(target, () => { again.value = new Set() })
watch([target, mode], loadPlan)
watch([target, mode, stock, way, percent, again], () => { confirmed.value = false })

const targetName = computed(() => targets.value?.find((item) => item.shopKey === target.value)?.name || '')
const stockNumber = computed(() => (/^\d+$/.test(stock.value.trim()) && Number(stock.value) <= STOCK_LIMIT ? Number(stock.value) : undefined))
const percentNumber = computed(() => {
  const value = Number(percent.value.trim().replace(',', '.'))
  return value > 0 && (way.value === 'more' || value < 100) ? value : undefined
})
const rule = computed<PriceRule | undefined>(() => (way.value === 'same' || percentNumber.value === undefined ? undefined : { mode: 'percent', value: way.value === 'less' ? -percentNumber.value : percentNumber.value, round: 'whole' }))
const ready = computed(() => plan.value?.ready || [])
const skipped = computed(() => Object.entries(plan.value?.skipped || {}) as Array<[CopySkip, number]>)
const isOn = (row: CopyPlanRow) => !row.existing.length || again.value.has(row.id)
const usable = computed(() => ready.value.filter(isOn))
const filled = computed(() => Boolean(target.value && stockNumber.value !== undefined && (way.value === 'same' || rule.value)))
const tryFirst = computed(() => Boolean(plan.value && !plan.value.tried && usable.value.length > 1))
function priceOf(row: CopyPlanRow, withRule: boolean) {
  const prices = row.skus.map((sku) => (withRule && rule.value ? applyPriceRule(sku.price, rule.value, row.currency) : sku.price)).filter((price): price is number => Boolean(price))
  if (!prices.length) return '—'
  const low = Math.min(...prices)
  const high = Math.max(...prices)
  return low === high ? priceText(low, row.currency) : `${priceText(low, row.currency)} – ${priceText(high, row.currency)}`
}
/** 每个要重新传图，大约半分钟 */
const minutes = computed(() => Math.max(1, Math.round(usable.value.length * 0.5)))
function toggle(row: CopyPlanRow) {
  const next = new Set(again.value)
  if (!next.delete(row.id)) next.add(row.id)
  again.value = next
}
async function go(count: number) {
  if (busy.value || !confirmed.value || !filled.value || !usable.value.length) return
  busy.value = true
  error.value = ''
  try {
    const result = await window.api.storeEdits.copy({ ids: usable.value.slice(0, count).map((row) => row.id), shopKey: target.value, mode: mode.value, stock: stockNumber.value!, ...(rule.value ? { rule: { ...rule.value } } : {}) })
    emit('started', result.count)
  } catch (cause) { error.value = messageOf(cause) } finally { busy.value = false }
}
</script>

<template>
  <div class="vg-scope vg-backdrop" @click.self="emit('close')" @keydown.esc.stop="emit('close')">
    <section ref="dialog" class="vg-dialog vg-dialog--wide cd" role="dialog" aria-modal="true" aria-labelledby="copy-title" tabindex="-1" data-testid="copy-dialog">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><CopyPlus :size="26" /></span><div><h2 id="copy-title">{{ k('title') }}</h2><p>{{ k('hint') }}</p></div></div>
        <button type="button" class="vg-icon-btn" :aria-label="t('listing.goods.cancel')" @click="emit('close')"><X :size="20" /></button>
      </header>

      <div class="vg-dialog__body">
        <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
        <div class="cd__cols">
          <form class="cd__form" @submit.prevent>
            <label class="vg-field"><span class="vg-field__label">{{ k('target') }}</span>
              <select v-model="target" class="vg-select" :disabled="!targets?.length" data-testid="copy-target">
                <option value="" disabled>{{ targets && !targets.length ? k('noTarget') : k('pickTarget') }}</option>
                <option v-for="item in targets" :key="item.shopKey" :value="item.shopKey" :disabled="!item.loggedIn">{{ item.loggedIn ? item.name : k('login', { name: item.name }) }}</option>
              </select>
              <small v-if="targets && !targets.length">{{ k('noTargetHint') }}</small>
            </label>
            <label class="vg-field"><span class="vg-field__label">{{ k('stock') }}</span><input v-model="stock" class="vg-input" type="text" inputmode="numeric" :placeholder="k('stockHint')" data-testid="copy-stock" /></label>
            <div class="vg-field"><span class="vg-field__label">{{ k('price') }}</span>
              <div class="cd__tabs" role="radiogroup" :aria-label="k('price')"><button v-for="item in WAYS" :key="item" type="button" role="radio" :aria-checked="way === item" :class="{ 'is-on': way === item }" :data-testid="`copy-price-${item}`" @click="way = item">{{ k(`way.${item}`) }}</button></div>
              <div v-if="way !== 'same'" class="cd__amount"><input v-model="percent" class="vg-input" type="text" inputmode="decimal" :placeholder="k('percent')" :aria-label="k('percent')" data-testid="copy-percent" /><span>%</span></div>
            </div>
            <div class="vg-field"><span class="vg-field__label">{{ k('after') }}</span>
              <div class="cd__choice" role="radiogroup" :aria-label="k('after')"><button v-for="item in MODES" :key="item" type="button" role="radio" :aria-checked="mode === item" :class="{ 'is-on': mode === item }" :data-testid="`copy-${item}`" @click="mode = item"><b>{{ k(`mode.${item}`) }}</b><small>{{ k(`modeHint.${item}`) }}</small></button></div>
            </div>
          </form>

          <div class="cd__goods">
            <h3>{{ plan ? (ready.length ? k('ready', { count: countText(usable.length, locale) }) : k('none')) : target ? '' : k('pickFirst') }}</h3>
            <ul v-if="ready.length" data-testid="copy-list">
              <li v-for="row in ready" :key="row.id">
                <div class="cd__row">
                  <button v-if="row.existing.length" type="button" class="cd__confirm" role="checkbox" :aria-checked="isOn(row)" :title="k('again')" :aria-label="k('again')" data-testid="copy-again" @click="toggle(row)"><i :class="{ 'is-on': isOn(row) }"><Check :size="13" /></i></button>
                  <img v-if="row.thumb" :src="row.thumb" alt="" loading="lazy" @error="hideBroken" />
                  <span class="cd__name"><b :title="row.title">{{ row.title }}</b><small :title="row.existing[0]?.title">{{ row.existing.length ? k('existing', { shop: targetName }) : [row.code, row.shopName, row.skus.length > 1 ? t('listing.goods.change.skus', { count: row.skus.length }) : ''].filter(Boolean).join(' · ') }}</small></span>
                  <span class="cd__change"><template v-if="rule"><s>{{ priceOf(row, false) }}</s><ArrowRight :size="13" /></template><b>{{ priceOf(row, true) }}</b></span>
                </div>
              </li>
            </ul>
            <p v-if="skipped.length" class="cd__note"><AlertTriangle :size="14" />{{ skipped.map(([reason, count]) => k(`skip.${reason}`, { count: countText(count, locale) })).join('；') }}</p>
            <p class="cd__note">{{ k('tip') }}</p>
          </div>
        </div>
      </div>

      <footer class="vg-dialog__foot">
        <button type="button" class="cd__confirm" role="checkbox" :aria-checked="confirmed" :disabled="!usable.length || !filled" data-testid="copy-confirm" @click="confirmed = !confirmed"><i :class="{ 'is-on': confirmed }"><Check :size="13" /></i><span><b>{{ k(`confirm.${mode}`) }}</b><small>{{ t('listing.goods.change.time', { count: minutes }) }}</small></span></button>
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ t('listing.goods.cancel') }}</button>
          <button type="button" class="vg-btn" :class="{ 'vg-btn--primary': !tryFirst }" :disabled="!confirmed || !filled || !usable.length || busy" v-need="['products','editShopProducts']" data-testid="copy-all" @click="go(usable.length)">{{ usable.length > 1 ? k('all', { count: countText(usable.length, locale) }) : k('one') }}</button>
          <button v-if="tryFirst" type="button" class="vg-btn vg-btn--primary" :disabled="!confirmed || !filled || busy" v-need="['products','editShopProducts']" data-testid="copy-first" @click="go(1)">{{ k('first') }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped src="./change-dialog.css"></style>
