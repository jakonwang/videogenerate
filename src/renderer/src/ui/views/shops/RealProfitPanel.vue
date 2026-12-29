<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { AlertTriangle, ChevronDown, Info, LoaderCircle } from 'lucide-vue-next'
import { PROFIT_PERIODS, type ProfitPeriod, type RealCostTodo, type RealProfitView } from '../../../../../shared/realProfit'
import { usePageLoader } from '@/lib/pageCache'
import { ut } from '@/lib/uiText'
import ProfitBars from './ProfitBars.vue'
import { change, fmtChange, fmtMoneyIn, fmtMoneyShort, fmtNumber, fmtPercent } from './shopFormat'

/**
 * 真实盈利：平台结算给我的钱 − 商品成本 − 达人样品 − 广告费 − 广告多扣的（税费等）。
 * 不给 shopKey 是所有店合计 + 每家店；给了就只看那一家（同一份账，和合计对得上）。
 */
const props = defineProps<{ shopKey?: string; /** 单店页跟着页面选的天数 */ days?: number; /** 数据更新了就变，跟着重算 */ stamp?: number }>()
const { t, locale } = useI18n()
const router = useRouter()
const api = window.api.sellerInventory

type Term = 'payout' | 'goods' | 'samples' | 'ads' | 'adsExtra' | 'profit'
const PERIOD_KEY = 'shops.profitPeriod'
const savedPeriod = localStorage.getItem(PERIOD_KEY) as ProfitPeriod
const period = ref<ProfitPeriod>(PROFIT_PERIODS.includes(savedPeriod) ? savedPeriod : '30d')
const view = ref<RealProfitView | null>(null)
const { loading, run } = usePageLoader()
const errorText = ref('')
const open = ref<Term | ''>('')
const drafts = ref<Record<string, number | string | null>>({})
const saving = ref<string[]>([])
const costError = ref('')
const showAll = ref(false)
const costOpen = ref(false)
const warnOpen = ref(false)
const howOpen = ref(false)
const FEW = 5
/** 送到了没结算单的，几单不值得提醒 */
const LOST_WARN = 5

const total = computed(() => view.value?.total)
const single = computed(() => (props.shopKey ? view.value?.shops[0] : undefined))
const rows = computed(() => view.value?.todo || [])
const shownRows = computed(() => (showAll.value ? rows.value : rows.value.slice(0, FEW)))
const hasSales = computed(() => Boolean(total.value && (total.value.sales || total.value.payout || total.value.ads || total.value.samples)))

const money = (value: number | undefined, compact = true) => (compact ? fmtMoneyShort : fmtMoneyIn)(value, locale.value, view.value?.currency)
const count = (value: number) => fmtNumber(Math.round(value), locale.value)
const day = (date: string) => date.slice(5).replace('-', '/')
const messageOf = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))

/** 连着的几天写成一段：12/03–12/05 */
function dayList(dates: string[]) {
  const parts: string[][] = []
  for (const date of dates) {
    const last = parts[parts.length - 1]
    if (last && Date.parse(date) - Date.parse(last[last.length - 1]!) === 86_400_000) last.push(date)
    else parts.push([date])
  }
  return parts.map((part) => (part.length > 1 ? `${day(part[0]!)}–${day(part[part.length - 1]!)}` : day(part[0]!))).join(', ')
}

/** 有广告花费、但还算不出多扣多少的店 */
const extraUnknown = computed(() => (view.value?.shops || []).filter((shop) => (shop.totals.ads > 0 || Boolean(shop.adFee?.pays.length)) && shop.adFee?.rate === undefined))
const extraBlank = computed(() => extraUnknown.value.length > 0 && !(total.value!.adsExtra > 0))
const extraNote = computed(() => {
  const sum = total.value!
  if (extraUnknown.value.length) return extraBlank.value ? t('shops.real.adsExtraUnknown') : `${extraUnknown.value.map((shop) => shop.name).join(', ')}: ${t('shops.real.adsExtraUnknown')}`
  return sum.ads > 0 ? t('shops.real.adsExtraNote', { rate: fmtPercent(sum.adsExtra / sum.ads, locale.value, 1) }) : t('shops.real.adsExtraNone')
})

/** 每家店：怎么推出来的，加上这段时间里每笔扣款 */
function extraLines(): Line[] {
  const lines: Line[] = []
  for (const shop of view.value?.shops || []) {
    const fee = shop.adFee
    if (!fee) continue
    const own = (value: number) => fmtMoneyIn(value, locale.value, shop.currency)
    const name = props.shopKey ? '' : `${shop.name} · `
    const known = fee.rate !== undefined
    if (known || shop.totals.ads > 0 || fee.pays.length) lines.push({
      label: name + t('shops.real.d.adsExtra'),
      value: known ? own(shop.totals.adsExtra) : '—',
      hint: known ? t('shops.real.d.adsExtraHint', { from: day(fee.from!), to: day(fee.to!), paid: own(fee.paid!), spent: own(fee.spent!), rate: fmtPercent(fee.rate!, locale.value, 1) }) : t(`shops.real.d.adsExtraWhy.${fee.reason || 'none'}`),
    })
    for (const [index, pay] of fee.pays.entries()) lines.push({ label: name + t('shops.real.d.adsExtraPay', { date: day(pay.date) }), value: own(pay.amount), hint: index ? '' : t('shops.real.d.adsExtraPayHint') })
  }
  if (!lines.some((line) => line.hint === t('shops.real.d.adsExtraPayHint'))) lines.push({ label: t('shops.real.d.adsExtraNoPays'), hint: '' })
  return lines
}

const terms = computed(() => {
  const sum = total.value
  if (!sum) return []
  return [
    { key: 'payout' as const, sign: '', value: sum.payout, note: sum.estimated > 0 ? t('shops.real.estPart', { amount: money(sum.estimated) }) : t('shops.real.allSettled'), est: sum.estimated > 0, warn: false },
    { key: 'goods' as const, sign: '−', value: sum.goods, note: sum.missingUnits > 0 ? t('shops.real.goodsMissing', { value: fmtPercent(1 - (sum.costShare ?? 0), locale.value, 0) }) : t('shops.real.pieces', { n: count(sum.units) }), est: false, warn: sum.missingUnits > 0 },
    { key: 'samples' as const, sign: '−', value: sum.samples, note: sum.sampleMissing ? t('shops.real.samplesMissing', { n: count(sum.sampleMissing) }) : t('shops.real.parcels', { n: count(sum.sampleCount) }), est: false, warn: sum.sampleMissing > 0 },
    { key: 'ads' as const, sign: '−', value: sum.ads, note: sum.adsMissingDays.length ? t('shops.real.adsMissingShort') : t('shops.real.adsSplit', { product: money(sum.adsProduct), live: money(sum.adsLive) }), est: false, warn: sum.adsMissingDays.length > 0 },
    { key: 'adsExtra' as const, sign: '−', value: extraBlank.value ? undefined : sum.adsExtra, note: extraNote.value, est: sum.adsExtra > 0, warn: extraUnknown.value.length > 0 },
  ]
})

const previousRange = computed(() => {
  if (!view.value) return ''
  const { range: { prevStart, prevEnd }, previous } = view.value
  const text = `${day(prevStart)}–${day(prevEnd)}`
  return previous.roughDays ? t('shops.real.d.previousRough', { range: text, n: previous.roughDays }) : text
})

type Line = { label: string; value?: string; hint: string }
const detail = computed<Line[]>(() => {
  const sum = total.value
  if (!sum || !open.value) return []
  const lines: Array<Line | false> = open.value === 'payout' ? [
    { label: t('shops.real.d.settled'), value: money(sum.settled, false), hint: t('shops.real.d.settledHint', { n: count(sum.settledOrders) }) },
    sum.adjustments !== 0 && { label: t('shops.real.d.adjust'), value: money(sum.adjustments, false), hint: t('shops.real.d.adjustHint') },
    sum.estimated > 0 && { label: t('shops.real.d.estimated'), value: money(sum.estimated, false), hint: single.value?.payoutRate !== undefined ? t('shops.real.d.estimatedHint', { n: count(sum.openOrders), rate: fmtPercent(single.value.payoutRate, locale.value, 1) }) : t('shops.real.d.estimatedHintAll', { n: count(sum.openOrders) }) },
    sum.unknownSales > 0 && { label: t('shops.real.d.unknown'), value: money(sum.unknownSales, false), hint: t('shops.real.d.unknownHint') },
    { label: t('shops.real.d.sales'), value: money(sum.sales, false), hint: t('shops.real.d.salesHint', { n: count(sum.orders), cancelled: count(sum.cancelled) }) },
  ] : open.value === 'goods' ? [
    { label: t('shops.real.d.goods'), value: money(sum.goods, false), hint: t('shops.real.d.goodsHint', { n: count(sum.units) }) },
    sum.goodsEstimated > 0 && { label: t('shops.real.d.goodsEst'), value: money(sum.goodsEstimated, false), hint: t('shops.real.d.goodsEstHint') },
    sum.returned > 0 && { label: t('shops.real.d.returned'), hint: t('shops.real.d.returnedHint', { n: count(sum.returned) }) },
    sum.missingUnits > 0 && { label: t('shops.real.d.missing'), hint: t('shops.real.d.missingHint', { n: count(sum.missingUnits), amount: money(sum.missingSales, false) }) },
  ] : open.value === 'samples' ? [
    { label: t('shops.real.d.samples'), value: money(sum.samples, false), hint: t('shops.real.d.samplesHint', { n: count(sum.sampleCount) }) },
    sum.sampleMissing > 0 && { label: t('shops.real.d.samplesMissing'), hint: t('shops.real.d.samplesMissingHint', { n: count(sum.sampleMissing) }) },
    sum.sampleShippingUnknown > 0 && { label: t('shops.real.d.samplesShip'), hint: t('shops.real.d.samplesShipHint', { n: count(sum.sampleShippingUnknown) }) },
  ] : open.value === 'ads' ? [
    { label: t('shops.real.d.adsProduct'), value: money(sum.adsProduct, false), hint: t('shops.real.d.adsProductHint') },
    { label: t('shops.real.d.adsLive'), value: money(sum.adsLive, false), hint: t('shops.real.d.adsLiveHint') },
    sum.adsCredit > 0 && { label: t('shops.real.d.adsCredit'), value: money(sum.adsCredit, false), hint: t('shops.real.d.adsCreditHint') },
  ] : open.value === 'adsExtra' ? extraLines() : [
    { label: t('shops.real.profit'), value: money(sum.profit, false), hint: t('shops.real.d.profitHint') },
    { label: t('shops.real.d.margin'), value: fmtPercent(sum.margin, locale.value, 1), hint: t('shops.real.d.marginHint') },
    Boolean(view.value?.comparable) && { label: t('shops.real.d.previous'), value: money(view.value!.previous.profit, false), hint: previousRange.value },
  ]
  return lines.filter((line): line is Line => Boolean(line))
})

/** 影响准不准的事，一件一行 */
const warnings = computed(() => {
  const data = view.value
  if (!data || !total.value) return []
  const list: Array<{ text: string; action?: { label: string; run: () => void } }> = []
  const sum = total.value
  const toAds = { label: t('shops.real.w.adsGo'), run: () => { void router.push('/plugins/tiktok-gmv-max-optimizer') } }
  const name = (shop: { name: string }) => (props.shopKey ? '' : `${shop.name}: `)
  // 没填进价的单独一行，带「去填进价」
  if (sum.missingSales > 0 && !rows.value.length) list.push({ text: t('shops.real.w.missing', { amount: money(sum.missingSales) }) })
  if (sum.sampleMissing > 0) list.push({ text: t('shops.real.w.samples', { n: count(sum.sampleMissing) }), action: { label: t('shops.real.w.samplesGo'), run: () => { void router.push('/plugins/tiktok-creator-hub?tab=costs') } } })
  for (const shop of data.shops) {
    if (!shop.adStore) list.push({ text: name(shop) + t('shops.real.w.noAdStore'), action: toAds })
    else if (shop.totals.adsMissingDays.length) list.push({ text: name(shop) + t('shops.real.w.adsMissing', { days: dayList(shop.totals.adsMissingDays) }), action: toAds })
    if (shop.totals.adsPartialDays.length) list.push({ text: name(shop) + t('shops.real.w.adsPartial', { days: dayList(shop.totals.adsPartialDays) }), action: toAds })
    if (shop.totals.ads > 0 && shop.adFee && shop.adFee.rate === undefined) list.push({ text: name(shop) + t('shops.real.w.adsExtra') })
    if (shop.unknownMoney) list.push({ text: name(shop) + t('shops.real.w.unknownMoney', { n: shop.unknownMoney.count, types: shop.unknownMoney.types.join(', '), amount: fmtMoneyShort(shop.unknownMoney.amount, locale.value, shop.currency) }) })
    if (shop.totals.unknownSales > 0) list.push({ text: name(shop) + t('shops.real.w.unknown', { amount: fmtMoneyShort(shop.totals.unknownSales, locale.value, shop.currency) }) })
    if (shop.totals.lostOrders >= LOST_WARN) list.push({ text: name(shop) + t('shops.real.w.lost', { n: count(shop.totals.lostOrders) }) })
    if (shop.totals.noDataDays > 0) list.push({ text: name(shop) + t('shops.real.w.noData', { n: shop.totals.noDataDays }) })
    if (shop.totals.roughDays > 0) list.push({ text: name(shop) + t('shops.real.w.rough', { n: shop.totals.roughDays }) })
  }
  for (const ad of data.strayAds) list.push({ text: t('shops.real.w.stray', { name: ad.name, amount: fmtMoneyShort(ad.cost, locale.value, ad.currency) }) })
  return list
})

async function load() {
  const query = { period: props.shopKey ? props.days || 30 : period.value, ...(props.shopKey ? { shopKey: props.shopKey } : {}) }
  if (props.shopKey && view.value && view.value.shops[0]?.shopKey !== props.shopKey) view.value = null
  try {
    const fresh = await run(`shops:real:${query.shopKey || 'all'}:${query.period}`, () => api.getRealProfit(query), (value) => { if (value?.total && value.todo) view.value = value })
    if (fresh) errorText.value = ''
  } catch (error) {
    errorText.value = messageOf(error)
  }
}

function pickPeriod(next: ProfitPeriod) {
  if (next === period.value) return
  period.value = next
  localStorage.setItem(PERIOD_KEY, next)
}

const canFill = (row: RealCostTodo) => Boolean(row.productId || (row.code && !row.code.startsWith('#')))
async function saveCost(row: RealCostTodo) {
  const draft = drafts.value[row.key]
  if (draft === undefined || draft === null || draft === '' || saving.value.includes(row.key)) return
  const cost = Number(draft)
  if (!(cost > 0)) { costError.value = t('shops.real.costInvalid'); return }
  costError.value = ''
  saving.value = [...saving.value, row.key]
  try {
    await api.saveMissingCost({ shopKey: row.shopKey, code: row.code || undefined, productId: row.productId || undefined, name: row.name, cost })
    delete drafts.value[row.key]
    await load()
  } catch (error) {
    costError.value = t('shops.real.costFailed', { error: messageOf(error) })
  } finally {
    saving.value = saving.value.filter((key) => key !== row.key)
  }
}

watch(() => [props.shopKey, props.days, period.value, props.stamp], () => { void load() }, { immediate: true })
</script>

<template>
  <section class="vg-card vg-card--flush real" data-testid="real-profit" :aria-busy="loading">
    <header class="real__head">
      <h2 class="vg-section-title">{{ t('shops.real.title') }}</h2>
      <span class="real__sub">
        <template v-if="view">{{ t('shops.real.range', { start: day(view.range.start), end: day(view.range.end) }) }}<template v-if="view.converted"> · {{ t('shops.real.converted') }}</template></template>
        <LoaderCircle v-if="loading" :size="13" class="vg-spin" />
      </span>
      <div v-if="!shopKey" class="vg-seg vg-seg--sm">
        <button v-for="item in PROFIT_PERIODS" :key="item" type="button" class="vg-seg__btn" :class="{ 'is-active': period === item }" :data-testid="`profit-period-${item}`" @click="pickPeriod(item)">{{ t(`shops.real.period.${item}`) }}</button>
      </div>
    </header>

    <div v-if="errorText" class="vg-notice vg-notice--danger real__notice"><AlertTriangle :size="15" /><span>{{ t('shops.real.failed', { error: errorText }) }}</span><button type="button" class="vg-btn vg-btn--xs" :disabled="loading" @click="load">{{ t('shops.real.retry') }}</button></div>
    <div v-if="!view && !errorText" class="real__wait"><LoaderCircle :size="18" class="vg-spin" />{{ t('shops.real.loading') }}</div>
    <p v-else-if="view && !hasSales" class="real__wait">{{ t('shops.real.empty') }}</p>

    <template v-if="view && total && hasSales">
      <div class="real__eq">
        <button v-for="term in terms" :key="term.key" type="button" class="real__term" :class="{ 'is-open': open === term.key }" :aria-expanded="open === term.key" :data-testid="`real-term-${term.key}`" @click="open = open === term.key ? '' : term.key">
          <span class="real__label"><b v-if="term.sign">{{ term.sign }}</b><span class="vg-ellipsis" :title="t(`shops.real.${term.key}`)">{{ t(`shops.real.${term.key}`) }}</span><i v-if="term.est" class="km-tag neutral">{{ t('shops.real.est') }}</i><ChevronDown :size="13" /></span>
          <strong>{{ money(term.value) }}</strong>
          <small :class="{ 'is-warn': term.warn }" :title="term.note">{{ term.note }}</small>
        </button>
        <button type="button" class="real__term real__term--result" :class="{ 'is-open': open === 'profit' }" :aria-expanded="open === 'profit'" data-testid="real-term-profit" @click="open = open === 'profit' ? '' : 'profit'">
          <span class="real__label"><b>=</b><span class="vg-ellipsis">{{ t('shops.real.profit') }}</span><i v-if="total.incomplete" class="km-tag warning" :title="t('shops.real.incompleteHint')">{{ t('shops.real.incomplete') }}</i><ChevronDown :size="13" /></span>
          <strong :class="{ 'is-loss': total.profit < 0 }" data-testid="real-profit-value">{{ money(total.profit, false) }}</strong>
          <small>{{ t('shops.real.margin', { value: fmtPercent(total.margin, locale, 1) }) }}<template v-if="view.comparable && view.previous.profit > 0"> · {{ fmtChange(change(total.profit, view.previous.profit)) }} {{ t('shops.vsPrevPeriod') }}<template v-if="view.previous.roughDays"> ({{ t('shops.real.est') }})</template></template></small>
        </button>
      </div>

      <dl v-if="detail.length" class="real__detail" data-testid="real-detail">
        <div v-for="(line, index) in detail" :key="index"><dt>{{ line.label }}</dt><dd class="real__detail-hint">{{ line.hint }}</dd><dd class="real__detail-value">{{ line.value }}</dd></div>
      </dl>

      <div v-if="rows.length" class="km-todo">
        <AlertTriangle :size="16" class="real__warn-icon" />
        <span class="vg-list__main"><strong>{{ ut('k_lay_shops_cost_missing', [rows.length]) }}</strong><span class="real__sub">{{ ut('k_lay_shops_cost_hint') }}</span></span>
        <button type="button" class="vg-btn vg-btn--sm" :aria-expanded="costOpen" data-testid="real-missing-toggle" @click="costOpen = !costOpen">{{ costOpen ? t('shops.real.less') : ut('k_lay_shops_fill_cost') }}<ChevronDown :size="14" :class="{ 'real__up': costOpen }" /></button>
      </div>
      <div v-if="rows.length && costOpen" class="real__cost" data-testid="real-missing">
        <div v-if="costError" class="vg-notice vg-notice--danger real__notice"><AlertTriangle :size="15" /><span>{{ costError }}</span></div>
        <div class="vg-table-wrap real__wrap">
          <table class="vg-table vg-table--compact">
            <thead><tr><th>{{ t('shops.real.col.product') }}</th><th v-if="!shopKey">{{ t('shops.real.col.shop') }}</th><th class="num">{{ t('shops.real.col.units') }}</th><th class="num">{{ t('shops.real.col.sales') }}</th><th class="num">{{ t('shops.real.col.cost') }}</th></tr></thead>
            <tbody>
              <tr v-for="row in shownRows" :key="row.key">
                <td><span class="real__product" :title="row.name"><strong v-if="row.code">{{ row.code }}</strong><span class="vg-ellipsis">{{ row.name || row.productId }}</span></span></td>
                <td v-if="!shopKey"><span class="real__in-shops">{{ row.shops.join(' / ') }}</span></td>
                <td class="num">{{ count(row.units) }}</td>
                <td class="num">{{ money(row.sales) }}</td>
                <td class="num">
                  <span v-if="canFill(row)" class="real__fill"><LoaderCircle v-if="saving.includes(row.key)" :size="13" class="vg-spin" /><input v-model="drafts[row.key]" type="number" min="0" step="any" class="vg-input vg-input--sm" :disabled="saving.includes(row.key)" :placeholder="row.currency" :aria-label="t('shops.real.col.cost')" :data-testid="`real-cost-${row.key}`" @change="saveCost(row)" /></span>
                  <small v-else class="real__sub">{{ t('shops.real.cannotFill') }}</small>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <button v-if="rows.length > FEW" type="button" class="vg-link real__more" @click="showAll = !showAll">{{ showAll ? t('shops.real.less') : t('shops.real.more', { n: rows.length - FEW }) }}</button>
      </div>
      <div v-if="warnings.length" class="km-todo">
        <Info :size="16" class="real__info-icon" />
        <span class="vg-list__main"><span>{{ ut('k_lay_shops_warn_count', [warnings.length]) }}</span></span>
        <button type="button" class="vg-btn vg-btn--sm" :aria-expanded="warnOpen" data-testid="real-warnings-toggle" @click="warnOpen = !warnOpen">{{ warnOpen ? t('shops.real.less') : ut('k_lay_shops_look') }}<ChevronDown :size="14" :class="{ 'real__up': warnOpen }" /></button>
      </div>
      <ul v-if="warnings.length && warnOpen" class="real__warnings" data-testid="real-warnings">
        <li v-for="(item, index) in warnings" :key="index"><AlertTriangle :size="13" /><span>{{ item.text }}</span><button v-if="item.action" type="button" class="vg-link" @click="item.action.run()">{{ item.action.label }}</button></li>
      </ul>

      <div v-if="!shopKey" class="vg-table-wrap real__wrap">
        <table class="vg-table vg-table--compact" data-testid="real-shops">
          <thead><tr><th>{{ t('shops.real.col.shop') }}</th><th class="num">{{ t('shops.real.payout') }}</th><th class="num">{{ t('shops.real.goods') }}</th><th class="num">{{ t('shops.real.samples') }}</th><th class="num">{{ t('shops.real.ads') }}</th><th class="num">{{ t('shops.real.adsExtra') }}</th><th class="num">{{ t('shops.real.profit') }}</th><th class="num">{{ t('shops.real.d.margin') }}</th><th class="num">{{ t('shops.real.col.settled') }}</th></tr></thead>
          <tbody>
            <tr v-for="shop in view.shops" :key="shop.shopKey" :data-testid="`real-shop-${shop.shopKey}`">
              <td><button type="button" class="vg-link real__shop" @click="router.push(`/shops/${encodeURIComponent(shop.shopKey)}`)">{{ shop.name }}</button></td>
              <td class="num">{{ fmtMoneyShort(shop.totals.payout, locale, shop.currency) }}</td>
              <td class="num" :class="{ 'is-warn': shop.totals.missingUnits > 0 }">{{ shop.totals.goods === 0 && shop.totals.missingUnits > 0 ? t('shops.real.notFilled') : fmtMoneyShort(shop.totals.goods, locale, shop.currency) }}</td>
              <td class="num">{{ fmtMoneyShort(shop.totals.samples, locale, shop.currency) }}</td>
              <td class="num">{{ fmtMoneyShort(shop.totals.ads, locale, shop.currency) }}</td>
              <td class="num">{{ shop.totals.ads > 0 && shop.adFee?.rate === undefined ? '—' : fmtMoneyShort(shop.totals.adsExtra, locale, shop.currency) }}</td>
              <td class="num real__cell"><i v-if="shop.totals.incomplete" class="km-tag warning" :title="t('shops.real.incompleteHint')">{{ t('shops.real.incomplete') }}</i> <strong :class="{ 'is-loss': shop.totals.profit < 0 }">{{ fmtMoneyShort(shop.totals.profit, locale, shop.currency) }}</strong></td>
              <td class="num">{{ fmtPercent(shop.totals.margin, locale, 1) }}</td>
              <td class="num">{{ fmtPercent(shop.totals.settledShare, locale, 0) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="view.days.length > 1" class="real__block">
        <span class="real__caption">{{ t('shops.real.daily') }}</span>
        <ProfitBars :days="view.days" :format="(value: number) => money(value, false)" :label="t('shops.real.daily')" />
      </div>
    </template>
    <slot />
    <div v-if="view" class="real__how">
      <button type="button" class="vg-link vg-link--muted" :aria-expanded="howOpen" @click="howOpen = !howOpen">{{ ut('k_lay_shops_how') }}<ChevronDown :size="13" :class="{ 'real__up': howOpen }" /></button>
      <template v-if="howOpen">
        <p v-if="total && hasSales">{{ t('shops.real.settledShare', { value: fmtPercent(total.settledShare, locale, 0) }) }} · {{ t('shops.real.commission', { creator: money(total.commission), ads: money(total.adsCommission) }) }}</p>
        <p>{{ t('shops.real.note') }}</p>
      </template>
    </div>
  </section>
</template>

<style scoped>
.real { display: flex; flex-direction: column; }
.real__head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 10px; min-height: 56px; padding: 10px 16px; }
.real__head .vg-section-title { margin: 0; }
.real__notice { margin: 0 16px 12px; }
.real__head .vg-seg { margin-left: auto; }
.real__sub { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--km-muted); }
.real__wait { display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 150px; margin: 0; font-size: 13px; color: var(--km-muted); }
.real__eq { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)) minmax(0, 1.4fr); border-top: 1px solid var(--km-line); }
.real__term { display: flex; flex-direction: column; align-items: stretch; gap: 4px; min-width: 0; padding: 12px 16px; border: 0; border-left: 1px solid var(--km-line); background: transparent; color: var(--km-text); font: inherit; text-align: left; cursor: pointer; transition: background var(--km-fast) var(--km-ease); }
.real__term:first-child { border-left: 0; }
.real__term:hover { background: var(--km-hover); }
.real__term.is-open { background: var(--km-raised); }
.real__term:focus-visible { outline: 2px solid var(--km-brand); outline-offset: -2px; }
.real__label { display: flex; align-items: center; gap: 5px; min-height: 22px; font-size: 12px; color: var(--km-muted); white-space: nowrap; }
.real__label svg { flex: none; margin-left: auto; transition: transform var(--km-fast) var(--km-ease); }
.real__term.is-open .real__label svg { transform: rotate(180deg); }
.real .km-tag { font-style: normal; }
.real__term > strong { font-size: 18px; font-weight: 600; line-height: 1.3; font-variant-numeric: tabular-nums; white-space: nowrap; }
.real__term--result > strong { font-size: 22px; }
.real__term > small { font-size: 12px; line-height: 1.4; color: var(--km-muted); }
.real .is-warn { color: var(--km-warning); }
.real__detail { display: flex; flex-direction: column; margin: 0; padding: 4px 16px; border-top: 1px solid var(--km-line); background: var(--km-raised); font-size: 13px; max-height: 420px; overflow-y: auto; }
.real__detail > div { display: grid; grid-template-columns: minmax(120px, 200px) minmax(0, 1fr) auto; align-items: baseline; gap: 12px; padding: 8px 0; }
.real__detail > div + div { border-top: 1px solid var(--km-line); }
.real__detail dt { color: var(--km-text); }
.real__detail dd { margin: 0; }
.real__detail-value { color: var(--km-text); font-variant-numeric: tabular-nums; }
.real__detail-hint { color: var(--km-muted); line-height: 1.5; }
.real .km-todo .vg-list__main { display: flex; flex-flow: row wrap; align-items: baseline; gap: 2px 10px; color: var(--km-text); font-size: 14px; }
.real .km-todo strong { font-weight: 600; }
.real__warn-icon { flex: none; color: var(--km-warning); }
.real__info-icon { flex: none; color: var(--km-muted); }
.real__up { transform: rotate(180deg); }
.real__warnings { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 2px 16px 14px 44px; list-style: none; font-size: 13px; line-height: 1.5; color: var(--km-body); }
.real__warnings li { display: flex; align-items: flex-start; gap: 8px; }
.real__warnings svg { flex: none; margin-top: 3px; color: var(--km-warning); }
.real__block { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 14px 16px; border-top: 1px solid var(--km-line); }
.real__caption { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; font-size: 12px; color: var(--km-muted); }
.real .real__wrap { flex-shrink: 0; border: 0; border-top: 1px solid var(--km-line); border-radius: 0; }
.real__shop { text-align: left; white-space: nowrap; }
.real__cell { white-space: nowrap; }
.real__cell strong { color: var(--km-text); }
.real strong.is-loss { color: var(--km-danger); }
.real__product { display: flex; align-items: center; gap: 8px; max-width: 380px; }
.real__product strong { flex: none; color: var(--km-text); }
.real__in-shops { font-size: 12px; color: var(--km-muted); }
.real__fill { display: inline-flex; align-items: center; gap: 6px; }
.real__fill input { width: 116px; text-align: right; }
.real__more { display: block; margin: 10px 16px 12px; }
.real__how { padding: 10px 16px; border-top: 1px solid var(--km-line); }
.real__how .vg-link { display: inline-flex; align-items: center; gap: 4px; font-size: 13px; }
.real__how p { margin: 8px 0 0; font-size: 13px; line-height: 1.6; color: var(--km-body); }
@media (max-width: 1360px) {
  .real__eq { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .real__term:nth-child(n + 4) { border-top: 1px solid var(--km-line); }
  .real__term:nth-child(3n + 1) { border-left: 0; }
}
@media (max-width: 700px) {
  .real__eq { grid-template-columns: 1fr 1fr; }
  .real__term { border-left: 1px solid var(--km-line); }
  .real__term:nth-child(odd) { border-left: 0; }
  .real__term:nth-child(n + 3) { border-top: 1px solid var(--km-line); }
  .real__detail > div { grid-template-columns: 1fr auto; }
  .real__detail-hint { grid-column: 1 / -1; grid-row: 2; }
}
</style>
