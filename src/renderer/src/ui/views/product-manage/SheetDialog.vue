<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, ArrowRight, Check, FileSpreadsheet, X } from 'lucide-vue-next'
import { BIG_DROP } from '../../../../../shared/storeEdits'
import type { SheetItem, SheetPlan, SheetSku } from '../../../../../shared/storeSheet'
import { countText, hideBroken, messageOf, priceText } from './goods'

/** 导入改好的 Excel：只列出改过的，看过改前改后再提交；填错的告诉用户在第几行 */
const props = defineProps<{ plan: SheetPlan }>()
const emit = defineEmits<{ close: []; started: [count: number] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.goods.sheet.${key}`, params)

const dialog = ref<HTMLElement | null>(null)
const confirmed = ref(false)
const busy = ref(false)
const error = ref('')
/** 一个商品可能有几十个规格，先列几个 */
const SHOWN = 4
const opened = ref(new Set<string>())
let opener: HTMLElement | null = null

const items = computed(() => props.plan.items)
const counts = computed(() => ([['title', items.value.filter((item) => item.newTitle).length], ['price', items.value.filter((item) => item.price.length).length], ['stock', items.value.filter((item) => item.stock.length).length]] as const).filter(([, count]) => count))
const big = computed(() => items.value.filter((item) => item.price.some((sku) => sku.big)).length)
const shopCount = computed(() => new Set(items.value.map((item) => item.shopKey)).size)
const tryFirst = computed(() => !props.plan.tried && items.value.length > 1)
type Change = SheetSku & { kind: 'price' | 'stock' }
const changes = (item: SheetItem): Change[] => [...item.price.map((sku) => ({ ...sku, kind: 'price' as const })), ...item.stock.map((sku) => ({ ...sku, kind: 'stock' as const }))]
const shown = (item: SheetItem) => (opened.value.has(item.id) ? changes(item) : changes(item).slice(0, SHOWN))
const show = (change: Change, value: number, currency: string) => (change.kind === 'price' ? (value ? priceText(value, currency) : '—') : countText(value, locale.value))
/** 改一项大约 5 秒，不同的店同时做 */
const minutes = computed(() => {
  const perShop = new Map<string, number>()
  for (const item of items.value) perShop.set(item.shopKey, (perShop.get(item.shopKey) || 0) + Number(Boolean(item.newTitle)) + Number(item.price.length > 0) + Number(item.stock.length > 0))
  return Math.max(1, Math.round((Math.max(0, ...perShop.values()) * 5) / 60))
})

onMounted(() => {
  opener = document.activeElement as HTMLElement | null
  dialog.value?.focus()
})
onBeforeUnmount(() => opener?.focus?.())

async function go(count: number) {
  if (busy.value || !confirmed.value) return
  busy.value = true
  error.value = ''
  try {
    // 响应式对象传不过去，拆成普通对象
    const picked = items.value.slice(0, count).map(({ id, title, newTitle, price, stock }) => ({ id, title, newTitle, price: price.map((sku) => ({ ...sku })), stock: stock.map((sku) => ({ ...sku })) }))
    emit('started', (await window.api.storeEdits.applySheet({ items: picked })).count)
  } catch (cause) { error.value = messageOf(cause) } finally { busy.value = false }
}
</script>

<template>
  <div class="vg-scope vg-backdrop" @click.self="emit('close')" @keydown.esc.stop="emit('close')">
    <section ref="dialog" class="vg-dialog vg-dialog--wide cd sh" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1" data-testid="sheet-dialog">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><FileSpreadsheet :size="26" /></span><div><h2 id="sheet-title">{{ k('title') }}</h2><p>{{ plan.file }}</p></div></div>
        <button type="button" class="vg-icon-btn" :aria-label="t('listing.goods.cancel')" @click="emit('close')"><X :size="20" /></button>
      </header>

      <div class="vg-dialog__body">
        <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
        <div class="cd__goods">
          <h3 data-testid="sheet-summary">{{ items.length ? k('found', { count: countText(items.length, locale), what: counts.map(([kind, count]) => k(`count.${kind}`, { count: countText(count, locale) })).join('、') }) : plan.problems.length || plan.skipped.length ? k('nothing') : k('same') }}</h3>
          <ul v-if="items.length" data-testid="sheet-list">
            <li v-for="item in items" :key="item.id" class="sh__item">
              <img v-if="item.thumb" :src="item.thumb" alt="" loading="lazy" @error="hideBroken" />
              <div class="sh__text">
                <template v-if="item.newTitle"><small :title="item.title">{{ item.title }}</small><b :title="item.newTitle">{{ item.newTitle }}</b></template>
                <b v-else :title="item.title">{{ item.title }}</b>
                <small v-if="item.code || shopCount > 1">{{ [item.code, shopCount > 1 ? item.shopName : ''].filter(Boolean).join(' · ') }}</small>
              </div>
              <div v-if="changes(item).length" class="sh__changes">
                <span v-for="change in shown(item)" :key="`${change.kind}${change.skuId}`"><em :title="change.name">{{ k(change.kind) }}<template v-if="change.name"> · {{ change.name }}</template></em><s>{{ show(change, change.from, item.currency) }}</s><ArrowRight :size="13" /><b :class="{ 'is-big': change.big }">{{ show(change, change.to, item.currency) }}</b></span>
                <button v-if="changes(item).length > SHOWN && !opened.has(item.id)" type="button" @click="opened = new Set([...opened, item.id])">{{ k('more', { count: changes(item).length - SHOWN }) }}</button>
              </div>
            </li>
          </ul>
          <p v-if="big" class="cd__note is-warn" data-testid="sheet-big"><AlertTriangle :size="14" />{{ t('listing.goods.change.big', { count: countText(big, locale), percent: BIG_DROP * 100 }) }}</p>
          <div v-if="plan.problems.length" class="sh__problems" data-testid="sheet-problems">
            <p class="cd__note is-warn"><AlertTriangle :size="14" />{{ k('problems', { count: countText(plan.problems.length, locale) }) }}</p>
            <ul><li v-for="(problem, index) in plan.problems.slice(0, 100)" :key="index"><b>{{ k('line', { line: problem.line }) }}</b><span>{{ k(`problem.${problem.kind}`, { value: problem.value || '' }) }}</span><small :title="problem.title">{{ problem.title }}</small></li></ul>
          </div>
          <p v-if="plan.skipped.length" class="cd__note" data-testid="sheet-skipped"><AlertTriangle :size="14" />{{ plan.skipped.map((item) => `${k(item.kind === 'title' ? 'titleName' : item.kind)}：${t(`listing.goods.change.skip.${item.reason}`, { count: countText(item.count, locale) })}`).join('；') }}</p>
        </div>
      </div>

      <footer class="vg-dialog__foot">
        <button v-if="items.length" type="button" class="cd__confirm" role="checkbox" :aria-checked="confirmed" data-testid="sheet-confirm" @click="confirmed = !confirmed"><i :class="{ 'is-on': confirmed }"><Check :size="13" /></i><span><b>{{ k(items.some((item) => item.newTitle) ? 'confirmTitle' : 'confirm') }}</b><small>{{ t('listing.goods.change.time', { count: minutes }) }}</small></span></button>
        <span v-else />
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ items.length ? t('listing.goods.cancel') : k('close') }}</button>
          <template v-if="items.length">
            <button type="button" class="vg-btn" :class="{ 'vg-btn--primary': !tryFirst }" :disabled="!confirmed || busy" v-need="['products','editShopProducts']" data-testid="sheet-all" @click="go(items.length)">{{ k('all', { count: countText(items.length, locale) }) }}</button>
            <button v-if="tryFirst" type="button" class="vg-btn vg-btn--primary" :disabled="!confirmed || busy" v-need="['products','editShopProducts']" data-testid="sheet-first" @click="go(1)">{{ t('listing.goods.change.first') }}</button>
          </template>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped src="./change-dialog.css"></style>
<style scoped>
.sh .cd__goods > ul { height: auto; max-height: 400px; }
.sh .sh__item { display: flex; gap: 12px; align-items: flex-start; padding: 11px 14px; }
.sh__item > img { flex: none; width: 40px; height: 40px; border-radius: 6px; background: var(--theme-panel-soft); object-fit: cover; }
.sh__text { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; }
.sh__text b, .sh__text small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sh__text b { font-size: 13px; font-weight: 400; }
.sh__changes { display: flex; flex: none; flex-direction: column; gap: 4px; width: 370px; font-size: 13px; font-variant-numeric: tabular-nums; }
.sh__changes span { display: grid; grid-template-columns: minmax(0, 1fr) auto 13px minmax(78px, auto); gap: 8px; align-items: center; }
.sh__changes em { overflow: hidden; color: var(--theme-text-muted); font-style: normal; text-overflow: ellipsis; white-space: nowrap; }
.sh__changes s { color: var(--theme-text-muted); text-decoration: none; }
.sh__changes svg { color: var(--theme-text-muted); }
.sh__changes b { font-weight: 600; text-align: right; }
.sh__changes b.is-big { color: var(--km-warning); }
.sh__changes button { align-self: flex-end; padding: 0; border: 0; background: none; color: var(--theme-text-secondary); font: inherit; font-size: 13px; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.sh__problems { display: flex; flex-direction: column; gap: 6px; }
.sh__problems ul { max-height: 150px; margin: 0; padding: 4px 0; overflow-y: auto; border: 1px solid var(--theme-divider); border-radius: 8px; list-style: none; }
.sh__problems li { display: grid; grid-template-columns: 76px minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: baseline; padding: 6px 14px; font-size: 13px; }
.sh__problems li b { font-weight: 600; }
.sh__problems li span { color: var(--theme-text-secondary); }
.sh__problems li small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 860px) { .sh .sh__item { flex-wrap: wrap; } .sh__text { flex-basis: 70%; } .sh__changes { width: 100%; } .sh__problems li { grid-template-columns: 64px minmax(0, 1fr); } .sh__problems li small { display: none; } }
</style>
