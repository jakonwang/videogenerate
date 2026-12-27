<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import PageQueue from '../../components/PageQueue.vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, ArrowRight, Check, ChevronDown, CircleArrowDown, CircleArrowUp, Package, Tag, Trash2, X } from 'lucide-vue-next'
import { applyPriceRule, applyStockRule, BIG_DROP, cleanPrice, STOCK_LIMIT, type ChangeKind, type ChangePlan, type ChangePlanRow, type ChangeSkip, type ChangeSku, type PriceRound } from '../../../../../shared/storeEdits'
import { symbolOfCurrency } from '../shops/shopFormat'
import { countText, hideBroken, messageOf, priceText } from './goods'

/** 批量改价格、改库存、上架、下架、删除：左边定规则，右边看每个商品改前改后，看过再提交。删除要多点一次 */
const props = defineProps<{ ids: string[]; kind: Exclude<ChangeKind, 'title' | 'detail'> }>()
const emit = defineEmits<{ close: []; started: [count: number] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.goods.change.${key}`, params)

/** less 降 / 减少；more 涨 / 增加；set 统一改成 */
type Way = 'less' | 'more' | 'set'
const isPrice = props.kind === 'price'
const isSku = isPrice || props.kind === 'stock'
const WAYS: Way[] = isPrice ? ['less', 'more', 'set'] : ['set', 'more', 'less']
const icon = { price: Tag, stock: Package, live: CircleArrowUp, off: CircleArrowDown, remove: Trash2 }[props.kind]

const dialog = ref<HTMLElement | null>(null)
const plan = ref<ChangePlan | null>(null)
const way = ref<Way>(WAYS[0])
const unit = ref<'percent' | 'amount'>('percent')
const typed = ref('')
const round = ref<PriceRound>('none')
/** 单独改过的规格：商品 id|规格 id → 填的内容 */
const own = ref<Record<string, string>>({})
const opened = ref(new Set<string>())
const confirmed = ref(false)
/** 删除：第一次点只是准备，再点一次才真的删 */
const armed = ref(0)
const isRemove = props.kind === 'remove'
const busy = ref(false)
const error = ref('')
let opener: HTMLElement | null = null

const ready = computed(() => plan.value?.ready || [])
const skipped = computed(() => Object.entries(plan.value?.skipped || {}) as Array<[ChangeSkip, number]>)
const currencies = computed(() => [...new Set(ready.value.map((row) => row.currency))])
/** 币种不一样时，按金额改没有意义 */
const mixed = computed(() => isPrice && currencies.value.length > 1)
const symbol = computed(() => symbolOfCurrency(currencies.value[0] || 'VND'))

/** 没有小数的币种里，39.000 和 39,000 的点和逗号都当分隔 */
function numberOf(raw: string, decimals: boolean) {
  const text = raw.replace(/\s/g, '')
  const plain = decimals ? text.replace(',', '.') : text.replace(/[.,]/g, '')
  return /^\d+(\.\d+)?$/.test(plain) ? Number(plain) : undefined
}
const hasDecimals = (currency: string) => isPrice && currency !== 'VND' && currency !== 'IDR'
const amount = computed(() => numberOf(typed.value, isPrice && way.value !== 'set' && unit.value === 'percent' ? true : hasDecimals(currencies.value[0] || 'VND')))
const signed = computed(() => (amount.value === undefined ? undefined : way.value === 'less' ? -amount.value : amount.value))

type Problem = 'promo' | 'zero' | 'invalid'
type SkuView = ChangeSku & { key: string; from: number; to?: number; by?: number; own: boolean; problem?: Problem; big: boolean }
function viewOf(row: ChangePlanRow, sku: ChangeSku): SkuView {
  const key = `${row.id}|${sku.skuId}`
  const from = isPrice ? sku.price! : sku.stock
  const mine = own.value[key]?.trim()
  const base = { ...sku, key, from, own: Boolean(mine), big: false }
  let to: number | undefined
  let by: number | undefined
  if (mine) {
    const value = numberOf(mine, hasDecimals(row.currency))
    to = isPrice ? cleanPrice(value, row.currency) : value !== undefined && value <= STOCK_LIMIT ? value : undefined
    if (to === undefined) return { ...base, problem: 'invalid' }
  } else if (signed.value === undefined) {
    return base
  } else if (isPrice) {
    to = applyPriceRule(from, { mode: way.value === 'set' ? 'set' : unit.value, value: signed.value, round: round.value }, row.currency)
    if (to === undefined) return { ...base, problem: 'zero' }
  } else {
    to = applyStockRule(from, { mode: way.value === 'set' ? 'set' : 'add', value: signed.value })
    // 加减的按店里当时的数算，不怕这会儿又卖出几件
    if (way.value !== 'set') by = signed.value
  }
  if (isPrice && to !== from && sku.promo !== undefined && to <= sku.promo) return { ...base, to, problem: 'promo' }
  return { ...base, to, by, big: isPrice && to < from * (1 - BIG_DROP) }
}
const rows = computed(() => ready.value.map((row) => {
  const skus = isSku ? row.skus.map((sku) => viewOf(row, sku)) : []
  const changed = skus.filter((sku) => sku.to !== undefined && sku.to !== sku.from)
  const problem = skus.find((sku) => sku.problem)
  return { row, skus, changed, problem, ok: !isSku || (changed.length > 0 && !problem), big: skus.some((sku) => sku.big) }
}))
type RowView = (typeof rows.value)[number]
const usable = computed(() => rows.value.filter((item) => item.ok))
const blocked = computed(() => rows.value.filter((item) => item.problem).length)
const big = computed(() => usable.value.filter((item) => item.big).length)
const tryFirst = computed(() => Boolean(plan.value && !plan.value.tried && usable.value.length > 1))
const shopCount = computed(() => new Set(ready.value.map((row) => row.shopKey)).size)
const show = (value: number, currency: string) => (isPrice ? priceText(value, currency) : countText(value, locale.value))
function range(values: number[], currency: string) {
  const low = Math.min(...values)
  const high = Math.max(...values)
  return low === high ? show(low, currency) : `${show(low, currency)} – ${show(high, currency)}`
}
const before = (item: RowView) => range(item.skus.map((sku) => sku.from), item.row.currency)
const after = (item: RowView) => range(item.skus.map((sku) => sku.to ?? sku.from), item.row.currency)
const placeholderOf = (sku: SkuView) => (sku.own || sku.to === undefined ? k('keep') : new Intl.NumberFormat(isPrice ? 'vi-VN' : locale.value).format(sku.to))
/** 每个大约 5 秒，不同的店同时做 */
const minutes = computed(() => {
  const perShop = new Map<string, number>()
  for (const { row } of usable.value) perShop.set(row.shopKey, (perShop.get(row.shopKey) || 0) + 1)
  return Math.max(1, Math.round((Math.max(0, ...perShop.values()) * 5) / 60))
})

// 改过任何一个数，都要重新确认
watch([way, unit, typed, round, own], () => { confirmed.value = false }, { deep: true })
function setWay(next: Way) {
  if (way.value === next) return
  // 「降 10」换成「统一改成」时，留着 10 会把价格改成 10
  if (way.value === 'set' || next === 'set') typed.value = ''
  way.value = next
}
function setUnit(next: 'percent' | 'amount') {
  if (unit.value === next) return
  typed.value = ''
  unit.value = next
}
onMounted(async () => {
  opener = document.activeElement as HTMLElement | null
  dialog.value?.focus()
  try {
    plan.value = await window.api.storeEdits.planChange({ ids: [...props.ids], kind: props.kind })
    // 只选了一个：直接展开，逐个规格改最方便
    if (isSku && plan.value.ready.length === 1) opened.value = new Set([plan.value.ready[0].id])
  } catch (cause) { error.value = messageOf(cause) }
})
onBeforeUnmount(() => opener?.focus?.())

function toggle(id: string) {
  const next = new Set(opened.value)
  if (!next.delete(id)) next.add(id)
  opened.value = next
}
async function go(count: number) {
  if (busy.value || !confirmed.value || !usable.value.length) return
  if (isRemove && armed.value !== count) { armed.value = count; return }
  busy.value = true
  error.value = ''
  const picked = usable.value.slice(0, count)
  try {
    const result = props.kind === 'price' || props.kind === 'stock'
      ? await window.api.storeEdits.changeSkus({ kind: props.kind, items: picked.map((item) => ({ id: item.row.id, skus: item.changed.map((sku) => ({ skuId: sku.skuId, from: sku.from, to: sku.to!, ...(sku.by === undefined ? {} : { by: sku.by }) })) })) })
      : props.kind === 'remove'
        ? await window.api.storeEdits.remove({ ids: picked.map((item) => item.row.id) })
        : await window.api.storeEdits.setShelf({ ids: picked.map((item) => item.row.id), to: props.kind })
    emit('started', result.count)
  } catch (cause) { error.value = messageOf(cause) } finally { busy.value = false }
}
</script>

<template>
  <div class="vg-scope vg-backdrop" @click.self="emit('close')" @keydown.esc.stop="emit('close')">
    <section ref="dialog" class="vg-dialog vg-dialog--wide cd" :class="{ 'is-narrow': !isSku }" role="dialog" aria-modal="true" aria-labelledby="change-title" tabindex="-1" data-testid="change-dialog">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><component :is="icon" :size="26" /></span><div><h2 id="change-title">{{ k(`title.${kind}`) }}</h2><p>{{ k(`hint.${kind}`) }}</p></div></div>
        <button type="button" class="vg-icon-btn" :aria-label="t('listing.goods.cancel')" @click="emit('close')"><X :size="20" /></button>
      </header>

      <div class="vg-dialog__body">
        <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
        <div class="cd__cols">
          <form v-if="isSku" class="cd__form" @submit.prevent>
            <div class="cd__tabs" role="radiogroup" :aria-label="k(`title.${kind}`)">
              <button v-for="item in WAYS" :key="item" type="button" role="radio" :aria-checked="way === item" :class="{ 'is-on': way === item }" :disabled="item === 'set' && mixed" :data-testid="`change-${item}`" @click="setWay(item)">{{ k(`way.${kind}.${item}`) }}</button>
            </div>
            <div class="cd__amount">
              <input v-model="typed" class="vg-input" type="text" inputmode="decimal" :placeholder="k(way === 'set' ? `fill.${kind}` : 'fill.by')" :aria-label="k(way === 'set' ? `fill.${kind}` : 'fill.by')" data-testid="change-amount" />
              <div v-if="isPrice && way !== 'set' && !mixed" class="cd__tabs"><button type="button" :class="{ 'is-on': unit === 'percent' }" @click="setUnit('percent')">%</button><button type="button" :class="{ 'is-on': unit === 'amount' }" data-testid="change-unit-amount" @click="setUnit('amount')">{{ symbol }}</button></div>
              <span v-else>{{ isPrice ? (way === 'set' ? symbol : '%') : k('pieces') }}</span>
            </div>
            <div v-if="isPrice && way !== 'set' && unit === 'percent'" class="cd__quick"><button v-for="value in ['5', '10', '15', '20']" :key="value" type="button" :class="{ 'is-on': typed === value }" @click="typed = value">{{ value }}%</button></div>
            <label v-if="isPrice && way !== 'set'" class="vg-field"><span class="vg-field__label">{{ k('round') }}</span>
              <select v-model="round" class="vg-select" data-testid="change-round"><option value="none">{{ k('rounds.none') }}</option><option value="whole">{{ k(symbol === '₫' ? 'rounds.whole' : 'rounds.wholeOther') }}</option><option value="nine">{{ k(symbol === '₫' ? 'rounds.nine' : 'rounds.nineOther') }}</option></select>
            </label>
            <p v-if="mixed" class="cd__note is-warn"><AlertTriangle :size="14" />{{ k('mixed') }}</p>
            <p class="cd__note">{{ k(`tip.${kind}`) }}</p>
          </form>

          <div class="cd__goods">
            <h3 v-if="!plan"><PageQueue name="store-read" @cancel="emit('close')" /></h3>
            <h3 v-else>{{ ready.length ? k('ready', { count: countText(ready.length, locale) }) : k(`none.${kind}`) }}</h3>
            <ul v-if="ready.length" data-testid="change-list">
              <li v-for="item in rows" :key="item.row.id">
                <div class="cd__row">
                  <img v-if="item.row.thumb" :src="item.row.thumb" alt="" loading="lazy" @error="hideBroken" />
                  <span class="cd__name"><b :title="item.row.title">{{ item.row.title }}</b>
                    <small v-if="item.problem" class="is-bad">{{ k(`problem.${item.problem.problem}`, { price: priceText(item.problem.promo, item.row.currency) }) }}</small>
                    <small v-else-if="isRemove && item.row.sold" class="is-bad">{{ k('selling', { count: countText(item.row.sold, locale) }) }}</small>
                    <small v-else>{{ [item.row.code, shopCount > 1 ? item.row.shopName : '', isSku && item.row.skus.length > 1 ? k('skus', { count: item.row.skus.length }) : ''].filter(Boolean).join(' · ') }}</small>
                  </span>
                  <span v-if="isSku" class="cd__change"><s>{{ before(item) }}</s><template v-if="item.changed.length && !item.problem"><ArrowRight :size="13" /><b :class="{ 'is-big': item.big }">{{ after(item) }}</b></template></span>
                  <button v-if="isSku" type="button" class="cd__open" :class="{ 'is-open': opened.has(item.row.id) }" :aria-expanded="opened.has(item.row.id)" :title="k('each')" :aria-label="k('each')" data-testid="change-open" @click="toggle(item.row.id)"><ChevronDown :size="16" /></button>
                </div>
                <ul v-if="opened.has(item.row.id)" class="cd__skus">
                  <li v-for="sku in item.skus" :key="sku.skuId">
                    <span :title="sku.name">{{ sku.name || t('listing.goods.oneSku') }}<small v-if="isPrice && sku.promo !== undefined"> · {{ k('promo', { price: priceText(sku.promo, item.row.currency) }) }}</small></span>
                    <s>{{ show(sku.from, item.row.currency) }}</s><ArrowRight :size="13" />
                    <input v-model="own[sku.key]" class="vg-input" :class="{ 'is-own': sku.own, 'is-bad': sku.problem }" type="text" inputmode="numeric" :placeholder="placeholderOf(sku)" :aria-label="sku.name" data-testid="change-own" />
                  </li>
                </ul>
              </li>
            </ul>
            <p v-if="big" class="cd__note is-warn" data-testid="change-big"><AlertTriangle :size="14" />{{ k('big', { count: countText(big, locale), percent: BIG_DROP * 100 }) }}</p>
            <p v-if="blocked" class="cd__note is-warn" data-testid="change-blocked"><AlertTriangle :size="14" />{{ k('blocked', { count: countText(blocked, locale) }) }}</p>
            <p v-if="skipped.length" class="cd__note" data-testid="change-skipped"><AlertTriangle :size="14" />{{ skipped.map(([reason, count]) => k(`skip.${reason}`, { count: countText(count, locale) })).join('；') }}</p>
          </div>
        </div>
      </div>

      <footer class="vg-dialog__foot">
        <button type="button" class="cd__confirm" role="checkbox" :aria-checked="confirmed" :disabled="!usable.length" data-testid="change-confirm" @click="confirmed = !confirmed; armed = 0"><i :class="{ 'is-on': confirmed }"><Check :size="13" /></i><span><b>{{ k(`confirm.${kind}`) }}</b><small>{{ k('time', { count: minutes }) }}</small></span></button>
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ t('listing.goods.cancel') }}</button>
          <button type="button" class="vg-btn" :class="isRemove ? 'vg-btn--danger' : { 'vg-btn--primary': !tryFirst }" :disabled="!confirmed || !usable.length || busy" v-need="['products','editShopProducts']" data-testid="change-all" @click="go(usable.length)">{{ isRemove && armed === usable.length ? k('again', { count: countText(armed, locale) }) : usable.length > 1 ? k(`all.${kind}`, { count: countText(usable.length, locale) }) : k(`title.${kind}`) }}</button>
          <button v-if="tryFirst" type="button" class="vg-btn" :class="isRemove ? 'vg-btn--danger' : 'vg-btn--primary'" :disabled="!confirmed || busy" v-need="['products','editShopProducts']" data-testid="change-first" @click="go(1)">{{ isRemove && armed === 1 ? k('again', { count: 1 }) : k('first') }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped src="./change-dialog.css"></style>
