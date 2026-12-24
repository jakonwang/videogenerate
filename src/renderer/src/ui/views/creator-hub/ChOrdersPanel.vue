<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { AlertCircle, CheckCircle2, Coins, Receipt, RefreshCw, RotateCcw, Search, ShoppingBag, TrendingUp } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { recallPage, usePageLoader } from '@/lib/pageCache'
import type { CreatorHubOrder, CreatorHubOrdersPage, CreatorHubOrderTotals, CreatorHubShop } from '../../../../../shared/creatorHub'
import ChIndexHint from './ChIndexHint.vue'
import ChPager from './ChPager.vue'
import { isLongValue, creatorHubError, formatCount, formatDateTime, formatMoney, formatPercent, shopMoney, sumMoney } from './creatorHubFormat'

// 几万单在主进程里筛选、加总、分页，这里只拿当前页
const props = defineProps<{ shopId?: string; reloadToken?: number; shops: CreatorHubShop[]; showShop: boolean; windowDays: number }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const filters = reactive({ q: '', content: 'all', state: 'all' })
/** 停下打字再搜，不是每个字都查一次 */
const search = ref('')
const view = ref<'orders' | 'creators'>('orders')
const page = ref(1)
const pageSize = ref(20)
const data = shallowRef<CreatorHubOrdersPage | null>(null)
const error = ref('')
const shopNames = computed(() => new Map(props.shops.map((item) => [item.id, item.name])))
const { loading, run } = usePageLoader()

let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(() => filters.q, (value) => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => { search.value = value.trim() }, 200)
})
onBeforeUnmount(() => clearTimeout(searchTimer))

let shownShop: string | undefined
async function load() {
  const query = { shopId: props.shopId, view: view.value, q: search.value, content: filters.content, state: filters.state, page: page.value, pageSize: pageSize.value }
  const key = `creator:orders:${JSON.stringify(query)}`
  const shop = props.shopId || ''
  // 换到没看过的店：别让上一个店的单子留在屏幕上
  if (shownShop !== shop && recallPage(key) === undefined) data.value = null
  error.value = ''
  try {
    await run(key, () => api.ordersPage(query), (value) => {
      data.value = value
      shownShop = shop
    })
    // 单子变少后停在了不存在的页：跟着主进程给的页码走
    if (data.value && !loading.value && data.value.page !== page.value) page.value = data.value.page
  } catch (err) { error.value = creatorHubError(err, t) }
}
// 换条件回到第 1 页；一起变的只查一次
watch([() => props.shopId, search, () => filters.content, () => filters.state, view, pageSize], () => { page.value = 1 }, { flush: 'sync' })
watch([() => props.shopId, () => props.reloadToken, search, () => filters.content, () => filters.state, view, page, pageSize], () => void load(), { immediate: true })

function stateOf(order: CreatorHubOrder) {
  if (order.refundQuantity > 0 || order.returnQuantity > 0) return 'refunded'
  return order.settledAt ? 'settled' : 'unsettled'
}
const totals = computed<CreatorHubOrderTotals[]>(() => data.value?.totals || [])
const summary = computed(() => ({ orders: totals.value.reduce((sum, row) => sum + row.orders, 0), refunded: totals.value.reduce((sum, row) => sum + row.refunded, 0) }))
// 汇总金额：店铺同一个币种用当地币种，混了币种换成人民币；明细行用自己店的币种
const money = computed(() => {
  const sum = (pick: (row: CreatorHubOrderTotals) => number) => sumMoney(totals.value, pick, (row) => row.shopId, props.shops)
  return { amount: sum((row) => row.amount), estCommission: sum((row) => row.estCommission), actualCommission: sum((row) => row.actualCommission), adsCommission: sum((row) => row.adsCommission) }
})
const rowMoney = (value: number, shopId: string) => formatMoney(value, shopMoney(props.shops, shopId))
const pagedOrders = computed(() => data.value?.orders || [])
const pagedCreators = computed(() => data.value?.creators || [])

function stateTone(state: string) {
  return state === 'settled' ? 'vg-pill--green' : state === 'refunded' ? 'vg-pill--red' : 'vg-pill--amber'
}
</script>

<template>
  <div class="vg-stack" data-testid="creator-hub-orders">
    <ChIndexHint :waiting="!data && !error" />
    <!-- 还没读到就别显示 0，免得以为没订单 -->
    <div v-if="!data" class="vg-stats ch-stats"><div v-for="n in 6" :key="n" class="vg-stat"><span class="vg-skeleton" style="height: 38px; width: 100%" /></div></div>
    <div v-else class="vg-stats ch-stats">
      <div class="vg-stat"><span class="vg-stat__icon vg-stat__icon--blue"><ShoppingBag :size="17" /></span><div class="vg-stat__body"><span class="vg-stat__label">{{ t('creatorHub.orders.count') }}</span><span class="vg-stat__value">{{ formatCount(summary.orders) }}</span></div></div>
      <div class="vg-stat"><span class="vg-stat__icon"><TrendingUp :size="17" /></span><div class="vg-stat__body"><span class="vg-stat__label">{{ t('creatorHub.orders.amount') }}</span><span class="vg-stat__value" :class="{ 'is-long': isLongValue(formatMoney(money.amount.value, money.amount.currency)) }">{{ formatMoney(money.amount.value, money.amount.currency) }}</span></div></div>
      <div class="vg-stat"><span class="vg-stat__icon vg-stat__icon--violet"><Coins :size="17" /></span><div class="vg-stat__body"><span class="vg-stat__label">{{ t('creatorHub.orders.estCommission') }}</span><span class="vg-stat__value" :class="{ 'is-long': isLongValue(formatMoney(money.estCommission.value, money.estCommission.currency)) }">{{ formatMoney(money.estCommission.value, money.estCommission.currency) }}</span></div></div>
      <div class="vg-stat"><span class="vg-stat__icon"><CheckCircle2 :size="17" /></span><div class="vg-stat__body"><span class="vg-stat__label">{{ t('creatorHub.orders.actualCommission') }}</span><span class="vg-stat__value" :class="{ 'is-long': isLongValue(formatMoney(money.actualCommission.value, money.actualCommission.currency)) }">{{ formatMoney(money.actualCommission.value, money.actualCommission.currency) }}</span></div></div>
      <div class="vg-stat"><span class="vg-stat__icon vg-stat__icon--amber"><Receipt :size="17" /></span><div class="vg-stat__body"><span class="vg-stat__label">{{ t('creatorHub.orders.adsCommission') }}</span><span class="vg-stat__value" :class="{ 'is-long': isLongValue(formatMoney(money.adsCommission.value, money.adsCommission.currency)) }">{{ formatMoney(money.adsCommission.value, money.adsCommission.currency) }}</span></div></div>
      <div class="vg-stat"><span class="vg-stat__icon vg-stat__icon--red"><RotateCcw :size="17" /></span><div class="vg-stat__body"><span class="vg-stat__label">{{ t('creatorHub.orders.refunded') }}</span><span class="vg-stat__value">{{ formatCount(summary.refunded) }}<small>{{ formatPercent(summary.orders ? summary.refunded / summary.orders : undefined) }}</small></span></div></div>
    </div>

    <div class="km-filterrow">
      <div class="vg-seg vg-seg--sm">
        <button class="vg-seg__btn" :class="{ 'is-active': view === 'orders' }" @click="view = 'orders'">{{ t('creatorHub.orders.viewOrders') }}</button>
        <button class="vg-seg__btn" :class="{ 'is-active': view === 'creators' }" @click="view = 'creators'">{{ t('creatorHub.orders.viewCreators') }}</button>
      </div>
      <span class="vg-muted ch-small-inline">{{ t('creatorHub.orders.windowHint', { days: windowDays }) }}</span>
      <div class="km-filterrow__right">
        <select v-model="filters.content" class="vg-select" :aria-label="t('creatorHub.orders.colContent')">
          <option value="all">{{ t('creatorHub.orders.allContent') }}</option>
          <option value="video">{{ t('creatorHub.orders.content.video') }}</option>
          <option value="live">{{ t('creatorHub.orders.content.live') }}</option>
          <option value="showcase">{{ t('creatorHub.orders.content.showcase') }}</option>
          <option value="other">{{ t('creatorHub.orders.content.other') }}</option>
        </select>
        <select v-model="filters.state" class="vg-select" :aria-label="t('creatorHub.orders.colState')">
          <option value="all">{{ t('creatorHub.orders.allStates') }}</option>
          <option value="unsettled">{{ t('creatorHub.orders.state.unsettled') }}</option>
          <option value="settled">{{ t('creatorHub.orders.state.settled') }}</option>
          <option value="refunded">{{ t('creatorHub.orders.state.refunded') }}</option>
        </select>
        <div class="vg-search">
          <Search :size="15" />
          <input v-model="filters.q" class="vg-input" :placeholder="t('creatorHub.orders.search')" />
        </div>
      </div>
    </div>

    <section class="vg-card vg-card--flush">
      <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><AlertCircle :size="16" /><span>{{ t('creatorHub.common.loadFailed') }}：{{ error }}</span><button class="vg-link" @click="load">{{ t('creatorHub.common.retry') }}</button></div>
      <div v-if="!data" class="cf-loading"><template v-if="!error"><RefreshCw :size="16" class="vg-spin" />{{ t('creatorHub.common.loading') }}</template></div>
      <div v-else-if="data.empty" class="vg-empty">
        <span class="vg-empty__icon"><Receipt :size="26" /></span>
        <h3>{{ t('creatorHub.orders.emptyTitle') }}</h3>
        <p>{{ t('creatorHub.videos.emptyDesc') }}</p>
      </div>
      <template v-else>
        <div class="ch-table-scroll">
          <table v-if="!data.creators.length" class="vg-table vg-table--compact">
            <thead>
              <tr>
                <th>{{ t('creatorHub.orders.colOrder') }}</th>
                <th>{{ t('creatorHub.samples.colProduct') }}</th>
                <th>{{ t('creatorHub.samples.colCreator') }}</th>
                <th v-if="showShop">{{ t('creatorHub.samples.colShop') }}</th>
                <th>{{ t('creatorHub.orders.colContent') }}</th>
                <th class="num">{{ t('creatorHub.orders.colAmount') }}</th>
                <th class="num">{{ t('creatorHub.orders.colRate') }}</th>
                <th class="num">{{ t('creatorHub.orders.estCommission') }}</th>
                <th class="num">{{ t('creatorHub.orders.actualCommission') }}</th>
                <th class="num">{{ t('creatorHub.orders.adsCommission') }}</th>
                <th>{{ t('creatorHub.orders.colState') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="order in pagedOrders" :key="order.id">
                <td><div class="vg-list__main"><span class="vg-list__title vg-num">{{ order.orderId }}</span><span class="vg-list__sub">{{ formatDateTime(order.createdAt) }}</span></div></td>
                <td><div class="vg-list__main ch-product"><span class="vg-list__title" :title="order.productTitle">{{ order.productTitle || order.productId || '-' }}</span><span class="vg-list__sub vg-num">SKU {{ order.skuId }}</span></div></td>
                <td><div class="vg-list__main"><span class="vg-list__title">{{ order.creatorNickname || order.creatorHandle || '-' }}</span><span class="vg-list__sub">@{{ order.creatorHandle }}</span></div></td>
                <td v-if="showShop" class="vg-muted">{{ shopNames.get(order.shopId) || '-' }}</td>
                <td><span class="vg-chip">{{ t(`creatorHub.orders.content.${order.contentType}`) }}</span></td>
                <td class="num ch-nowrap">{{ rowMoney(order.amount, order.shopId) }}<small v-if="order.quantity > 1" class="vg-muted"> x{{ order.quantity }}</small></td>
                <td class="num">{{ formatPercent(order.standardRate) }}</td>
                <td class="num">{{ rowMoney(order.estCommission, order.shopId) }}</td>
                <td class="num">{{ order.actualCommission != null ? rowMoney(order.actualCommission, order.shopId) : '-' }}</td>
                <td class="num">{{ rowMoney(order.estAdsCommission, order.shopId) }}</td>
                <td><span class="vg-pill vg-pill--dot" :class="stateTone(stateOf(order))">{{ t(`creatorHub.orders.state.${stateOf(order)}`) }}</span></td>
              </tr>
              <tr v-if="!pagedOrders.length"><td :colspan="showShop ? 11 : 10" class="vg-table__empty">{{ t('creatorHub.samples.noMatch') }}</td></tr>
            </tbody>
          </table>
          <table v-else class="vg-table vg-table--compact">
            <thead>
              <tr>
                <th>{{ t('creatorHub.samples.colCreator') }}</th>
                <th v-if="showShop">{{ t('creatorHub.samples.colShop') }}</th>
                <th class="num">{{ t('creatorHub.orders.count') }}</th>
                <th class="num">{{ t('creatorHub.orders.colAmount') }}</th>
                <th class="num">{{ t('creatorHub.orders.colCommissionTotal') }}</th>
                <th class="num">{{ t('creatorHub.orders.content.video') }} / {{ t('creatorHub.orders.content.live') }}</th>
                <th class="num">{{ t('creatorHub.orders.refunded') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in pagedCreators" :key="row.key">
                <td><div class="vg-list__main"><span class="vg-list__title">{{ row.nickname || row.handle || '-' }}</span><span class="vg-list__sub">@{{ row.handle }}</span></div></td>
                <td v-if="showShop" class="vg-muted">{{ shopNames.get(row.shopId) || '-' }}</td>
                <td class="num">{{ row.orders }}</td>
                <td class="num">{{ rowMoney(row.amount, row.shopId) }}</td>
                <td class="num">{{ rowMoney(row.commission, row.shopId) }}</td>
                <td class="num">{{ row.video }} / {{ row.live }}</td>
                <td class="num"><span :class="{ 'ch-error-line': row.refunded > 0 }">{{ row.refunded }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="ch-pager-wrap"><ChPager v-model:page="page" v-model:page-size="pageSize" :total="data.total" /></div>
      </template>
    </section>
  </div>
</template>
