<script setup lang="ts">
// 达人投入和回报：给达人花了多少（样品、运费、佣金、广告），收回多少（成交扣掉商品成本和平台扣费），到底赚不赚。
// 口径见 shared/creatorMoney.ts；和达人库、一本账是同一份账。没填进价的绝不当 0，在这里直接补。
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { AlertTriangle, ArrowDownUp, ChevronDown, Package, RefreshCw, Save, Search } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { ut } from '@/lib/uiText'
import type { CreatorHubProductCost, CreatorHubShop } from '../../../../../shared/creatorHub'
import { MONEY_DAYS, type CreatorMoneyOnly, type CreatorMoneyPage, type CreatorMoneyQuery, type CreatorMoneyReport, type CreatorMoneyRow, type CreatorMoneySort, type Money, type MoneyMissing } from '../../../../../shared/creatorMoney'
import { lowMoney, moneyInputText, parseMoneyInput } from '../../../../../shared/moneyInput'
import { recallPage, rememberPage, usePageLoader } from '../../../lib/pageCache'
import { brokenAvatars } from './brokenAvatars'
import ChLedgerDialog from './ChLedgerDialog.vue'
import ChMoneyInput from './ChMoneyInput.vue'
import ChPager from './ChPager.vue'
import ChStatLine, { type StatItem } from './ChStatLine.vue'
import { initialOf, creatorHubError, formatCount, formatDate, formatMoney, formatMoneyShort, formatPercent, shopMoney } from './creatorHubFormat'
import { timesText, useMoneyDays } from './creatorMoneyDays'

const props = defineProps<{ shops: CreatorHubShop[]; shopId?: string; /** 总览刷新过一次就跟着刷新 */ tick?: unknown; /** 加一次就打开「没填成本」 */ fill?: number }>()
const emit = defineEmits<{ saved: []; notify: [text: string, tone: 'success' | 'error' | 'info'] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub
const days = useMoneyDays()

const report = ref<CreatorMoneyReport | null>(null)
const failed = ref('')
const loader = usePageLoader()
const loading = loader.loading
const shownFor = ref('')
const scope = computed(() => `${props.shopId || ''}:${days.value}`)
async function loadReport() {
  const key = scope.value
  if (shownFor.value !== key) { report.value = null; failed.value = '' }
  try {
    await loader.run(`creator:money:${key}`, () => api.creatorMoney({ shopId: props.shopId, days: days.value }), (value) => { report.value = value; shownFor.value = key; failed.value = '' })
  } catch (error) {
    failed.value = creatorHubError(error, t)
  }
}

/* ---------- 明细：按达人 / 按商品 / 按店 */
type By = 'creator' | 'product' | 'shop'
const by = ref<By>('creator')
const only = ref<CreatorMoneyOnly>('all')
const sort = ref<{ key: CreatorMoneySort; dir: 1 | -1 }>({ key: 'net', dir: -1 })
const q = ref('')
const page = ref(1)
const pageSize = ref(10)
const rows = ref<CreatorMoneyPage | null>(null)
const rowsBusy = ref(false)
const rowsFailed = ref('')
let rowsSeq = 0
async function loadRows() {
  if (by.value === 'shop') return
  const mine = ++rowsSeq
  const query: CreatorMoneyQuery = { shopId: props.shopId, days: days.value, by: by.value, sort: sort.value.key, dir: sort.value.dir, only: only.value, q: q.value.trim(), page: page.value, pageSize: pageSize.value }
  // 打开页面先给上次那一页
  const first = !query.q && query.page === 1 && query.only === 'all' && query.sort === 'net' && query.dir === -1
  const key = `creator:moneyRows:${query.by}:${scope.value}:${query.pageSize}`
  const last = first ? recallPage<CreatorMoneyPage>(key) : undefined
  if (last) rows.value = last
  rowsBusy.value = true
  rowsFailed.value = ''
  try {
    const value = await api.creatorMoneyRows(query)
    if (first) rememberPage(key, value)
    if (mine !== rowsSeq) return
    rows.value = value
    if (value.page !== page.value) page.value = value.page
  } catch (error) {
    if (mine !== rowsSeq) return
    // 有旧内容就留着只提示；没有就在表格里说清楚、给重试
    if (rows.value) emit('notify', creatorHubError(error, t), 'error')
    else rowsFailed.value = creatorHubError(error, t)
  } finally {
    if (mine === rowsSeq) rowsBusy.value = false
  }
}
function reload() { void loadReport(); void loadRows() }
watch(scope, () => { rows.value = null; page.value = 1; reload() }, { immediate: true })
watch(() => props.tick, (value, before) => { if (before) reload() })
/** 自己的号不进排名，单独说一句；鼠标放上去看是哪几个 */
const ownLine = computed(() => {
  const own = by.value === 'creator' ? rows.value?.own || [] : []
  if (!own.length) return null
  const sums = new Map<string, number>()
  for (const row of own) sums.set(row.currency, (sums.get(row.currency) || 0) + row.money.gmv)
  return { text: t('creatorHub.own.line', { n: formatCount(own.length), money: [...sums].map(([currency, value]) => formatMoney(value, currency)).join(' + ') }), names: own.map((row) => `${row.name}  ${formatMoney(row.money.gmv, row.currency)}  ${t('creatorHub.money.net')} ${formatMoney(row.money.net, row.currency)}`).join('\n') }
})
watch([by, only, sort], () => { rows.value = by.value === 'shop' ? rows.value : null; page.value = 1; void loadRows() })
watch([page, pageSize], () => { void loadRows() })
let typing: ReturnType<typeof setTimeout> | undefined
watch(q, () => { clearTimeout(typing); typing = setTimeout(() => { page.value = 1; void loadRows() }, 250) })
onBeforeUnmount(() => clearTimeout(typing))
function toggleSort(key: CreatorMoneySort) {
  sort.value = sort.value.key === key ? { key, dir: sort.value.dir === 1 ? -1 : 1 } : { key, dir: -1 }
}

/* ---------- 合计 */
const cash = (value: number) => formatMoney(value, report.value?.currency || shopMoney(props.shops, props.shopId || props.shops[0]?.id))
const m = computed(() => report.value?.money)
const range = computed(() => {
  const shops = report.value?.shops || []
  return shops.length ? { start: Math.min(...shops.map((shop) => shop.start)), end: Math.max(...shops.map((shop) => shop.end)) - 1 } : null
})
const change = (now?: number, before?: number) => (now == null || !before || before < 0 ? undefined : (now - before) / before)
const cards = computed(() => {
  const value = m.value
  if (!value) return []
  const before = report.value?.previous
  const bothFull = Boolean(before && before.complete && value.complete)
  return [
    { key: 'gmv', label: t('creatorHub.money.gmv'), value: cash(value.gmv), delta: change(value.gmv, before?.gmv), sub: t('creatorHub.money.ordersCount', { n: formatCount(value.orders) }), bad: false },
    { key: 'invest', label: t('creatorHub.money.invest'), value: cash(value.invest), delta: change(value.invest, before?.invest), sub: t('creatorHub.money.investSub'), bad: false },
    { key: 'net', label: t(value.complete ? 'creatorHub.money.net' : 'creatorHub.money.netMost'), value: cash(value.net), delta: bothFull ? change(value.net, before?.net) : undefined, sub: t('creatorHub.money.netSub'), bad: value.net < 0, partial: !value.complete },
    { key: 'roi', label: t('creatorHub.money.roi'), value: timesText(value.roi), delta: undefined, sub: t(value.complete ? (value.invest > 0 ? 'creatorHub.money.roiSub' : 'creatorHub.money.roiNoInvest') : 'creatorHub.money.roiWait'), bad: value.roi != null && value.roi < 1, partial: !value.complete },
  ]
})
/** 涨跌写在数字后面；不完整的标出来 */
const stats = computed<StatItem[]>(() => cards.value.map((card) => ({
  key: card.key, label: card.label, value: card.value, testid: `creator-hub-money-${card.key}`, tone: card.bad ? 'bad' as const : undefined, title: card.delta != null ? `${card.sub}\n${t('creatorHub.money.vsPrevious')}` : card.sub,
  sub: [card.partial ? t('creatorHub.money.partial') : '', card.sub, card.delta != null ? `${card.delta >= 0 ? '↑' : '↓'} ${formatPercent(Math.abs(card.delta))}` : ''].filter(Boolean).join(' · '),
})))
/** 一家店都没有投放数据：广告花费是不知道，不是 0 */
const noAds = computed(() => Boolean(report.value?.shops.length) && report.value!.shops.every((shop) => shop.adTotal == null))
const investLines = computed(() => {
  const value = m.value
  if (!value) return []
  const goods = value.missingSamples ? t('creatorHub.money.samplesMissing', { n: value.samples, m: value.missingSamples }) : t('creatorHub.money.samplesCount', { n: value.samples })
  return [
    { label: t('creatorHub.money.sampleGoods'), value: value.sampleGoods, sub: goods, warn: value.missingSamples > 0 },
    { label: t('creatorHub.money.sampleShipping'), value: value.sampleShipping, sub: value.missingShipping + value.missingSamples ? t('creatorHub.money.shippingMissing', { n: value.missingShipping + value.missingSamples }) : '', warn: true },
    { label: t('creatorHub.money.commission'), value: value.commission, sub: '', warn: false },
    { label: t('creatorHub.money.adsCommission'), value: value.adsCommission, sub: '', warn: false },
    { label: t('creatorHub.money.adSpend'), value: noAds.value ? null : value.adSpend, sub: t(noAds.value ? 'creatorHub.money.adSpendNone' : 'creatorHub.money.adSpendSub'), warn: noAds.value },
  ]
})
const backLines = computed(() => {
  const value = m.value
  if (!value) return []
  return [
    { label: t('creatorHub.money.gmv'), value: value.gmv, sub: value.lost > 0 ? t('creatorHub.money.lost', { money: cash(value.lost) }) : '', warn: false },
    { label: `− ${t('creatorHub.money.productCost')}`, value: value.productCost, sub: value.missingGmv > 0 ? t('creatorHub.money.costMissing', { rate: formatPercent(value.missingGmv / value.gmv, 0) }) : '', warn: true },
    { label: `− ${t('creatorHub.money.fee')}`, value: value.fee, sub: value.feeEst > 0 ? t('creatorHub.money.feeEst', { money: cash(value.feeEst) }) : t('creatorHub.money.feeSub'), warn: false },
  ]
})
const shopName = (id: string) => props.shops.find((shop) => shop.id === id)?.name || ''
/** 数据不够的地方：直接摆出来，不藏 */
const warnings = computed(() => {
  const out: string[] = []
  for (const shop of report.value?.shops || []) {
    const name = shopName(shop.shopId)
    if (shop.coveredFrom == null) out.push(t('creatorHub.money.warn.noOrders', { shop: name }))
    else if (shop.short) out.push(t('creatorHub.money.warn.short', { shop: name, date: formatDate(shop.start) }))
    if (shop.gapDays) out.push(t('creatorHub.money.warn.gap', { shop: name, n: shop.gapDays }))
    if (shop.adTotal == null) out.push(t('creatorHub.money.warn.noAds', { shop: name }))
    if (shop.money.missingFeeGmv > 0) out.push(t('creatorHub.money.warn.noFee', { shop: name }))
  }
  return out
})
const notes = computed(() => {
  const value = report.value
  if (!value) return []
  const out = [t('creatorHub.money.note.platform'), t('creatorHub.money.note.window'), t('creatorHub.money.note.fee')]
  for (const shop of value.shops) {
    const currency = shop.currency
    if (shop.adTotal != null) out.push(t('creatorHub.money.note.ads', { shop: shopName(shop.shopId), used: formatMoney(shop.money.adSpend, currency), total: formatMoney(shop.adTotal, currency), rest: formatMoney(Math.max(0, shop.adTotal - shop.money.adSpend), currency) }))
  }
  if (value.converted) out.push(t('creatorHub.money.note.converted'))
  const gaps = Math.max(0, ...value.shops.map((shop) => shop.previousGapDays))
  const noPrevious = value.shops.filter((shop) => !shop.previous).map((shop) => shopName(shop.shopId))
  if (noPrevious.length) out.push(t('creatorHub.money.note.noPrevious', { shop: noPrevious.join(', ') }))
  else if (gaps) out.push(t('creatorHub.money.note.previousGap', { n: gaps }))
  return out
})
const notesOpen = ref(false)
const warningsOpen = ref(false)
const missingOpen = ref(Boolean(props.fill))
watch(() => props.fill, () => { missingOpen.value = true })

/* ---------- 缺成本的商品：在这里直接填 */
const MISSING_FIRST = 5
const showAll = ref(false)
const missing = computed(() => report.value?.missing || [])
const shownMissing = computed(() => (showAll.value ? missing.value : missing.value.slice(0, MISSING_FIRST)))
const missingKey = (row: MoneyMissing) => `${row.shopId}:${row.productId}`
const moneyOf = (row: MoneyMissing) => shopMoney(props.shops, row.shopId)
const drafts = reactive<Record<string, { unit: string; ship: string }>>({})
watch(missing, (list) => { for (const row of list) drafts[missingKey(row)] ||= { unit: moneyInputText(row.unitCost, moneyOf(row)), ship: '' } }, { immediate: true })
const valueOf = (text: string | undefined, row: MoneyMissing, saved?: number) => { const read = parseMoneyInput(text, moneyOf(row), saved); return read.state === 'ok' ? read.value : undefined }
const unitOf = (row: MoneyMissing) => valueOf(drafts[missingKey(row)]?.unit, row, row.unitCost)
const shipOf = (row: MoneyMissing) => valueOf(drafts[missingKey(row)]?.ship, row)
/** 同店别的商品填的成本：看这个是不是明显偏小；读不到就只看有没有少打 0 */
const bookCosts = ref<CreatorHubProductCost[]>([])
let costSeq = 0
watch([missingOpen, () => props.shopId, missing], async ([open]) => {
  if (!open) return
  const mine = ++costSeq
  const list = await api.sampleCosts(props.shopId).catch(() => [] as CreatorHubProductCost[])
  if (mine === costSeq) bookCosts.value = list
})
const otherCosts = (row: MoneyMissing) => bookCosts.value.filter((item) => item.shopId === row.shopId && item.productId !== row.productId)
const lowUnit = (row: MoneyMissing) => lowMoney(unitOf(row), { others: otherCosts(row).map((item) => item.unitCost), currency: moneyOf(row) })
const lowShip = (row: MoneyMissing) => lowMoney(shipOf(row), { others: otherCosts(row).map((item) => (item.shippingUnknown ? undefined : item.shippingCost)), currency: moneyOf(row) })
const asked = ref('')
const askKey = (row: MoneyMissing) => `${missingKey(row)}|${drafts[missingKey(row)]?.unit}|${drafts[missingKey(row)]?.ship}`
const asking = (row: MoneyMissing) => asked.value === askKey(row)
const savingKey = ref('')
function canSave(row: MoneyMissing) {
  const draft = drafts[missingKey(row)]
  if (!draft || !((unitOf(row) || 0) > 0)) return false
  if (draft.ship.trim() && shipOf(row) == null) return false
  // 进价早就有了、只差运费的：运费要填
  return row.unitCost == null || shipOf(row) != null
}
async function saveCost(row: MoneyMissing) {
  const key = missingKey(row)
  if (!canSave(row) || savingKey.value) return
  // 明显偏小：先提醒，内容没变再点一次才存
  if ((lowUnit(row) || lowShip(row)) && !asking(row)) { asked.value = askKey(row); return }
  asked.value = ''
  savingKey.value = key
  try {
    await api.saveCost({ shopId: row.shopId, productId: row.productId, productTitle: row.title, unitCost: unitOf(row)!, shippingCost: shipOf(row) })
    delete drafts[key]
    await Promise.all([loadReport(), loadRows()])
    emit('notify', t('creatorHub.money.costSaved'), 'success')
    emit('saved')
  } catch (error) {
    emit('notify', creatorHubError(error, t), 'error')
  } finally {
    savingKey.value = ''
  }
}

/* ---------- 表格 */
type Row = CreatorMoneyRow
const shopRows = computed<Row[]>(() => (report.value?.shops || []).map((shop) => ({ key: shop.shopId, shopId: shop.shopId, id: shop.shopId, currency: shop.currency, name: shopName(shop.shopId), money: shop.money })))
const tableRows = computed(() => (by.value === 'shop' ? shopRows.value : rows.value?.rows || []))
const views = computed<By[]>(() => (!props.shopId && props.shops.length > 1 ? ['creator', 'product', 'shop'] : ['creator', 'product']))
watch(views, (list) => { if (!list.includes(by.value)) by.value = 'creator' })
const COLUMNS: Array<{ key: string; sort?: CreatorMoneySort }> = [{ key: 'gmv', sort: 'gmv' }, { key: 'cost' }, { key: 'sample', sort: 'samples' }, { key: 'commissionAll', sort: 'commission' }, { key: 'adSpend', sort: 'adSpend' }, { key: 'invest', sort: 'invest' }, { key: 'net', sort: 'net' }, { key: 'roi', sort: 'roi' }]
const short = (row: Row, value: number) => (value ? formatMoneyShort(value, row.currency) : '—')
const full = (row: Row, value: number) => formatMoney(value, row.currency)
const costTitle = (row: Row) => `${t('creatorHub.money.productCost')} ${full(row, row.money.productCost)} · ${t('creatorHub.money.fee')} ${full(row, row.money.fee)}`
const sampleTitle = (row: Row) => `${t('creatorHub.money.sampleGoods')} ${full(row, row.money.sampleGoods)} · ${t('creatorHub.money.sampleShipping')} ${full(row, row.money.sampleShipping)}`
const commissionTitle = (row: Row) => `${t('creatorHub.money.commission')} ${full(row, row.money.commission)} · ${t('creatorHub.money.adsCommission')} ${full(row, row.money.adsCommission)}`
const lacksSample = (money: Money) => money.missingSamples + money.missingShipping > 0
const bookKey = ref<string | null>(null)
async function setRepeat(key: string, repeat: boolean) {
  try {
    const out = await api.setRepeat({ keys: [key], repeat })
    emit('notify', t(repeat ? 'creatorHub.ledger.repeatAdded' : 'creatorHub.ledger.repeatRemoved', { count: out.changed }), 'success')
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
</script>

<template>
  <div class="vg-stack cm" data-testid="creator-hub-money">
    <div class="km-filterrow">
      <slot name="nav" />
      <div class="km-filterrow__right">
      <RefreshCw v-if="loading && report" :size="13" class="vg-spin cm-spin" />
      <span v-if="range" class="vg-muted cm-range">{{ formatDate(range.start) }} – {{ formatDate(range.end) }}</span>
      <div class="vg-seg vg-seg--sm" role="tablist">
        <button v-for="item in MONEY_DAYS" :key="item" type="button" class="vg-seg__btn" :class="{ 'is-active': days === item }" :data-testid="`creator-hub-money-days-${item}`" @click="days = item">{{ t('creatorHub.money.days', { n: item }) }}</button>
      </div>
      </div>
    </div>

    <div v-if="failed && !report" class="vg-empty"><AlertTriangle :size="22" /><p>{{ failed }}</p><button class="vg-btn vg-btn--sm" @click="reload">{{ t('creatorHub.money.retry') }}</button></div>
    <p v-else-if="!report" class="vg-muted cm-first"><span class="vg-skeleton cm-skeleton" />{{ t('creatorHub.money.counting') }}</p>
    <template v-else-if="m">
      <ChStatLine :items="stats" />
      <section class="vg-card vg-card--flush">
      <div v-if="missing.length" class="km-todo cm-attn">
        <AlertTriangle :size="16" />
        <span class="vg-list__main"><span class="vg-list__title">{{ t('creatorHub.money.missing.title', { n: missing.length }) }}</span><span class="vg-list__sub">{{ t('creatorHub.money.missing.desc', { money: cash(m.missingGmv) }) }}</span></span>
        <button type="button" class="vg-btn vg-btn--sm" :aria-expanded="missingOpen" data-testid="creator-hub-money-missing-toggle" @click="missingOpen = !missingOpen">{{ ut('k_lay_shops_hub_fill') }}<ChevronDown :size="14" :class="{ 'is-open': missingOpen }" /></button>
      </div>
      <div v-if="missing.length && missingOpen" class="cm-missing" data-testid="creator-hub-money-missing">
        <div v-for="row in shownMissing" :key="missingKey(row)" class="cm-miss">
          <img v-if="row.thumb && !brokenAvatars.has(row.thumb)" class="vg-thumb vg-thumb--sm" :src="row.thumb" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.thumb)" />
          <span v-else class="vg-thumb vg-thumb--sm cm-noimg"><Package :size="15" /></span>
          <div class="vg-list__main">
            <span class="vg-list__title" :title="row.title">{{ row.title }}</span>
            <span class="vg-list__sub"><template v-if="shops.length > 1">{{ shopName(row.shopId) }} · </template><template v-if="row.gmv">{{ t('creatorHub.money.missing.gmv', { money: formatMoney(row.gmv, shopMoney(shops, row.shopId)) }) }}</template><template v-if="row.gmv && row.samples"> · </template><template v-if="row.samples">{{ t('creatorHub.money.missing.samples', { n: row.samples }) }}</template></span>
          </div>
          <template v-if="drafts[missingKey(row)]">
            <label><small>{{ t('creatorHub.money.missing.unit') }}</small><ChMoneyInput v-model="drafts[missingKey(row)].unit" :currency="moneyOf(row)" :saved="row.unitCost" :low="lowUnit(row)" :asking="asking(row) && Boolean(lowUnit(row))" :placeholder="moneyOf(row)" @keyup.enter="saveCost(row)" /></label>
            <label v-if="row.samples"><small>{{ t('creatorHub.money.missing.ship') }}</small><ChMoneyInput v-model="drafts[missingKey(row)].ship" :currency="moneyOf(row)" :low="lowShip(row)" :asking="asking(row) && Boolean(lowShip(row))" :placeholder="row.unitCost != null ? moneyOf(row) : t('creatorHub.money.missing.optional')" @keyup.enter="saveCost(row)" /></label>
          </template>
          <button class="vg-btn vg-btn--sm vg-btn--soft" :disabled="!canSave(row) || Boolean(savingKey)" @click="saveCost(row)"><RefreshCw v-if="savingKey === missingKey(row)" :size="13" class="vg-spin" /><Save v-else :size="13" />{{ t('creatorHub.actions.save') }}</button>
        </div>
        <button v-if="missing.length > MISSING_FIRST" type="button" class="vg-link" @click="showAll = !showAll">{{ showAll ? t('creatorHub.money.missing.less') : t('creatorHub.money.missing.more', { n: missing.length - MISSING_FIRST }) }}</button>
      </div>

      <div v-if="warnings.length" class="km-todo cm-attn">
        <AlertTriangle :size="16" />
        <span class="vg-list__main"><span class="vg-list__title">{{ ut('k_lay_shops_warn_count', [warnings.length]) }}</span><span v-if="!warningsOpen" class="vg-list__sub" :title="warnings[0]">{{ warnings[0] }}</span></span>
        <button type="button" class="vg-btn vg-btn--sm" :aria-expanded="warningsOpen" data-testid="creator-hub-money-warnings-toggle" @click="warningsOpen = !warningsOpen">{{ ut('k_lay_shops_look') }}<ChevronDown :size="14" :class="{ 'is-open': warningsOpen }" /></button>
      </div>
      <ul v-if="warnings.length && warningsOpen" class="cm-list" data-testid="creator-hub-money-warnings"><li v-for="text in warnings" :key="text">{{ text }}</li></ul>

      <div class="km-filterrow cm-tools">
        <div class="vg-seg vg-seg--sm">
          <button v-for="item in views" :key="item" type="button" class="vg-seg__btn" :class="{ 'is-active': by === item }" :data-testid="`creator-hub-money-by-${item}`" @click="by = item">{{ t(`creatorHub.money.by.${item}`) }}</button>
        </div>
        <div v-if="by !== 'shop'" class="km-filterrow__right">
          <span class="cm-count">{{ t('creatorHub.money.creatorsLine', { n: formatCount(report.creators), lose: formatCount(report.losing) }) }}</span>
          <span v-if="ownLine" class="cm-count" :title="ownLine.names" data-testid="creator-money-own">{{ ownLine.text }}</span>
          <select v-model="only" class="vg-select" :aria-label="t('creatorHub.money.only.all')">
            <option v-for="item in ['all', 'earn', 'lose', 'unsure']" :key="item" :value="item">{{ t(`creatorHub.money.only.${item}`) }}</option>
          </select>
          <div class="vg-search"><Search :size="14" /><input v-model="q" class="vg-input" :placeholder="t(`creatorHub.money.search.${by}`)" /></div>
        </div>
      </div>
      <div class="ch-table-scroll" :class="{ 'is-busy': rowsBusy && rows }">
        <table class="vg-table vg-table--compact cm-table" data-testid="creator-hub-money-table">
          <thead>
            <tr>
              <th>{{ t(`creatorHub.money.col.${by}`) }}</th>
              <th v-for="col in COLUMNS" :key="col.key" class="num">
                <span v-if="col.sort && by !== 'shop'" class="ch-sort" :class="{ 'is-active': sort.key === col.sort }" @click="toggleSort(col.sort)">{{ t(`creatorHub.money.col.${col.key}`) }}<ArrowDownUp :size="12" /></span>
                <template v-else>{{ t(`creatorHub.money.col.${col.key}`) }}</template>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in tableRows" :key="row.key">
              <td>
                <component :is="by === 'creator' ? 'button' : 'div'" class="ch-person cm-who" :type="by === 'creator' ? 'button' : undefined" @click="by === 'creator' && (bookKey = row.key)">
                  <template v-if="by !== 'shop'">
                    <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" :class="by === 'creator' ? 'vg-avatar' : 'vg-thumb vg-thumb--sm'" :src="row.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.avatar)" />
                    <span v-else-if="by === 'creator'" class="vg-avatar">{{ initialOf(row.name) }}</span>
                    <span v-else class="vg-thumb vg-thumb--sm cm-noimg"><Package :size="15" /></span>
                  </template>
                  <span class="vg-list__main">
                    <span class="vg-list__title" :title="row.name">{{ row.name }}</span>
                    <span v-if="by !== 'shop'" class="vg-list__sub"><template v-if="row.handle">@{{ row.handle }}</template><template v-else>ID {{ row.id }}</template><template v-if="!shopId && shops.length > 1"> · {{ shopName(row.shopId) }}</template></span>
                  </span>
                </component>
              </td>
              <td class="num" :title="full(row, row.money.gmv)">{{ short(row, row.money.gmv) }}<small>{{ t('creatorHub.money.ordersCount', { n: formatCount(row.money.orders) }) }}</small></td>
              <td class="num" :title="costTitle(row)">{{ short(row, row.money.productCost + row.money.fee) }}<small v-if="row.money.missingGmv > 0" class="is-warn">{{ t('creatorHub.money.lackCost') }}</small></td>
              <td class="num" :title="sampleTitle(row)">{{ short(row, row.money.sampleGoods + row.money.sampleShipping) }}<small v-if="row.money.samples" :class="{ 'is-warn': lacksSample(row.money) }">{{ lacksSample(row.money) ? t('creatorHub.money.lackCost') : t('creatorHub.money.samplesCount', { n: row.money.samples }) }}</small></td>
              <td class="num" :title="commissionTitle(row)">{{ short(row, row.money.commission + row.money.adsCommission) }}</td>
              <td class="num" :title="full(row, row.money.adSpend)">{{ short(row, row.money.adSpend) }}</td>
              <td class="num" :title="full(row, row.money.invest)">{{ short(row, row.money.invest) }}</td>
              <td class="num" :class="{ 'is-bad': row.money.net < 0 }" :title="full(row, row.money.net)">{{ row.money.complete || row.money.net < 0 ? short(row, row.money.net) : t('creatorHub.money.atMost', { money: short(row, row.money.net) }) }}</td>
              <td class="num" :class="{ 'is-bad': row.money.roi != null && row.money.roi < 1 }"><span v-if="!row.money.complete" class="km-tag neutral">{{ t('creatorHub.money.partial') }}</span><template v-else>{{ timesText(row.money.roi) }}</template></td>
            </tr>
            <tr v-if="!tableRows.length"><td :colspan="COLUMNS.length + 1" class="vg-table__empty"><template v-if="rowsFailed && by !== 'shop'">{{ rowsFailed }} <button class="vg-link" @click="loadRows">{{ t('creatorHub.money.retry') }}</button></template><template v-else>{{ rowsBusy ? t('creatorHub.ledger.loading') : t('creatorHub.money.empty') }}</template></td></tr>
          </tbody>
        </table>
      </div>
      <div v-if="by !== 'shop' && rows && rows.total > 10" class="ch-pager-wrap"><ChPager v-model:page="page" v-model:page-size="pageSize" :total="rows.total" :page-sizes="[10, 20, 50, 100]" /></div>
      <div class="cm-how">
        <button type="button" class="vg-link" :aria-expanded="notesOpen" data-testid="creator-hub-money-notes" @click="notesOpen = !notesOpen">{{ t(notesOpen ? 'creatorHub.money.notesClose' : 'creatorHub.money.notesOpen') }}<ChevronDown :size="14" :class="{ 'is-open': notesOpen }" /></button>
        <template v-if="notesOpen">
          <p>{{ t('creatorHub.money.rule') }}</p>
          <div class="cm-split">
            <div class="cm-lines">
              <h4>{{ t('creatorHub.money.investTitle') }}</h4>
              <div v-for="line in investLines" :key="line.label" class="cm-line"><span>{{ line.label }}</span><small :class="{ 'is-warn': line.warn }">{{ line.sub }}</small><b>{{ line.value == null ? '—' : cash(line.value) }}</b></div>
              <div class="cm-line is-sum"><span>{{ t('creatorHub.money.invest') }}</span><small /><b>{{ cash(m.invest) }}</b></div>
            </div>
            <div class="cm-lines">
              <h4>{{ t('creatorHub.money.backTitle') }}</h4>
              <div v-for="line in backLines" :key="line.label" class="cm-line"><span>{{ line.label }}</span><small :class="{ 'is-warn': line.warn }">{{ line.sub }}</small><b>{{ cash(line.value) }}</b></div>
              <div class="cm-line is-sum"><span>= {{ t('creatorHub.money.back') }}</span><small /><b>{{ cash(m.back) }}</b></div>
              <div class="cm-line"><span>− {{ t('creatorHub.money.invest') }}</span><small /><b>{{ cash(m.invest) }}</b></div>
              <div class="cm-line is-sum"><span>= {{ t(m.complete ? 'creatorHub.money.net' : 'creatorHub.money.netMost') }}</span><small /><b :class="{ 'is-bad': m.net < 0 }">{{ cash(m.net) }}</b></div>
            </div>
          </div>
          <ul class="cm-list"><li v-for="text in notes" :key="text">{{ text }}</li></ul>
        </template>
      </div>
      </section>
    </template>

    <ChLedgerDialog :row-key="bookKey" :shop-id="shopId" :shops="shops" plain @close="bookKey = null" @repeat="(row, on) => setRepeat(row.key, on)" @notify="(text, tone) => emit('notify', text, tone)" />
  </div>
</template>
