<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ExternalLink, ImageIcon, LoaderCircle, Undo2 } from 'lucide-vue-next'
import type { AfterSalesIssue, AfterSalesRate, AfterSalesView } from '../../../../../shared/afterSales'
import { usePageLoader } from '@/lib/pageCache'
import { ut } from '@/lib/uiText'
import { fmtMoneyIn, fmtNumber, fmtPercent } from './shopFormat'

/** 取消和退货：全店比率、各渠道对比、明显偏高要处理的款。只读本机已有的订单和结算 */
const props = defineProps<{ shopKey: string; stamp?: number }>()
const emit = defineEmits<{ open: [path: string] }>()
const { t, locale } = useI18n()
const view = ref<AfterSalesView | null>(null)
const { loading, run } = usePageLoader()

const shop = computed(() => view.value?.shop)
const totals = computed(() => shop.value ? [
  { key: 'cancel', value: shop.value.cancel, rise: shop.value.cancelRise, from: view.value!.cancelFrom, to: view.value!.cancelTo },
  { key: 'return', value: shop.value.returned, rise: shop.value.returnRise, from: view.value!.returnFrom, to: view.value!.returnTo },
] : [])
const day = (date: string) => date.slice(5).replace('-', '/')
/** 单太少的比率不显示 */
const rate = (value: AfterSalesRate) => (value.total < 20 ? '—' : fmtPercent(value.rate, locale.value))
const detail = (value: AfterSalesRate) => `${fmtNumber(value.count, locale.value)} / ${fmtNumber(value.total, locale.value)}`
const price = (value?: number) => fmtMoneyIn(value, locale.value, view.value?.currency)
const advice = (issue: AfterSalesIssue) => t(`shops.afterSales.advice.${issue.advice}`, {
  highPrice: price(issue.tiers?.high.price), high: `${issue.tiers?.high.count}/${issue.tiers?.high.total}`,
  lowPrice: price(issue.tiers?.low.price), low: `${issue.tiers?.low.count}/${issue.tiers?.low.total}`,
  part: `${issue.inLive?.count}/${issue.inLive?.total}`,
  spec: issue.spec || '', shop: view.value?.shopNames[issue.otherShop || ''] || '', rate: fmtPercent(issue.adviceRate, locale.value),
})

async function load() {
  const { shopKey } = props
  if (shop.value?.shopKey !== shopKey) view.value = null
  // 网页版连的电脑版本旧、没有这个接口时，显示成没有数据
  await run(`shops:afterSales:${shopKey}`, () => window.api.sellerInventory.getAfterSales({ shopKey }), (value) => { view.value = value }).catch((error) => console.warn('[shops] after-sales failed', error))
}
watch(() => [props.shopKey, props.stamp], () => { void load() }, { immediate: true })
</script>

<template>
  <section v-if="shop && (shop.cancel.total || shop.returned.total)" class="vg-card after" data-testid="shop-after-sales">
    <header class="after__head">
      <h2 class="vg-section-title">{{ t('shops.afterSales.title') }}</h2>
      <button type="button" class="vg-btn vg-btn--sm" @click="emit('open', '/order/return?subTab=all&tab=to_process')"><ExternalLink :size="14" /> {{ t('shops.afterSales.open') }}</button>
    </header>

    <div class="after__top">
      <div v-for="item in totals" :key="item.key" class="after__total">
        <span>{{ t(`shops.afterSales.${item.key}`) }}</span>
        <strong>{{ rate(item.value) }}</strong>
        <small>{{ t('shops.afterSales.orders', { value: detail(item.value), from: day(item.from), to: day(item.to) }) }}</small>
        <small v-if="item.rise" class="after__rise">{{ t('shops.afterSales.rise', { value: fmtNumber(item.rise * 100, locale, 1) }) }}</small>
        <small v-if="item.key === 'cancel'">{{ t('shops.afterSales.cancelNote') }}</small>
      </div>
      <table v-if="shop.channels.length > 1" class="vg-table vg-table--compact after__channels">
        <thead><tr><th>{{ t('shops.afterSales.channelTitle') }}</th><th class="num">{{ t('shops.afterSales.cancel') }}</th><th class="num">{{ t('shops.afterSales.return') }}</th></tr></thead>
        <tbody>
          <tr v-for="row in shop.channels" :key="row.channel">
            <td>{{ t(`shops.afterSales.channel.${row.channel}`) }}</td>
            <td class="num" :title="detail(row.cancel)">{{ rate(row.cancel) }}</td>
            <td class="num" :title="detail(row.returned)">{{ rate(row.returned) }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <p v-if="!shop.issues.length" class="after__none">{{ t('shops.afterSales.none') }}</p>
    <div v-else class="vg-table-wrap after__issues">
      <table class="vg-table vg-table--compact">
        <thead><tr><th>{{ t('shops.afterSales.issues') }}</th><th></th><th class="num">{{ t('shops.afterSales.rate') }}</th><th class="num">{{ t('shops.afterSales.average') }}</th><th>{{ t('shops.afterSales.check') }}</th></tr></thead>
        <tbody>
          <tr v-for="issue in shop.issues" :key="issue.id" :data-testid="`after-sales-${issue.metric}`">
            <td>
              <div class="after__product">
                <span class="vg-thumb vg-thumb--sm"><img v-if="issue.image" :src="issue.image" alt="" loading="lazy" /><ImageIcon v-else :size="13" /></span>
                <strong class="vg-ellipsis" :title="issue.name">{{ issue.name }}</strong>
              </div>
            </td>
            <td><span class="km-tag warning">{{ t(`shops.afterSales.kind.${issue.metric}`) }}</span></td>
            <td class="num"><strong>{{ fmtPercent(issue.value.rate, locale) }}</strong><small class="after__count">{{ detail(issue.value) }}</small></td>
            <td class="num">{{ fmtPercent(issue.average, locale) }}</td>
            <td class="after__advice">{{ advice(issue) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
  <section v-else-if="loading" class="vg-card vg-empty"><LoaderCircle :size="22" class="vg-spin" /></section>
  <section v-else class="vg-card vg-empty">
    <span class="vg-empty__icon"><Undo2 :size="22" /></span>
    <h3>{{ ut('k_lay_shops_after_empty') }}</h3>
    <p>{{ ut('k_lay_shops_after_empty_desc') }}</p>
    <button type="button" class="vg-btn" @click="emit('open', '/order/return?subTab=all&tab=to_process')"><ExternalLink :size="14" />{{ t('shops.afterSales.open') }}</button>
  </section>
</template>

<style scoped>
.after { display: flex; flex-direction: column; gap: 16px; }
.after__head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.after__top { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 2fr); gap: 16px; align-items: start; }
.after__total { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.after__total span, .after__total small { font-size: var(--km-size-caption); color: var(--km-muted); }
.after__total strong { font-size: 24px; font-weight: 600; line-height: 1.2; color: var(--km-text); font-variant-numeric: tabular-nums; }
.after__total .after__rise { color: var(--km-warning); }
.after .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.after__channels .num:last-child { width: 45%; }
.after__channels th.num { white-space: normal; }
.after__none { margin: 0; font-size: 13px; color: var(--km-body); }
.after__product { display: flex; align-items: center; gap: 8px; max-width: 260px; }
.after__product .vg-thumb { flex-shrink: 0; overflow: hidden; }
.after__product img { width: 100%; height: 100%; object-fit: cover; }
.after__count { display: block; font-size: var(--km-size-caption); color: var(--km-muted); }
.after__advice { min-width: 240px; white-space: normal; line-height: 1.5; color: var(--km-body); }
@media (max-width: 960px) { .after__top { grid-template-columns: 1fr 1fr; } .after__channels { grid-column: 1 / -1; } }
</style>
