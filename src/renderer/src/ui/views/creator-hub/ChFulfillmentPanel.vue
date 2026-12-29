<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { brokenAvatars } from './brokenAvatars'
import { ArrowDownUp, Search, Users } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { ut } from '@/lib/uiText'
import type { CreatorHubCreatorStat, CreatorHubFulfillmentReport, CreatorHubShop } from '../../../../../shared/creatorHub'
import ChPager from './ChPager.vue'
import ChStatLine, { type StatItem } from './ChStatLine.vue'
import { initialOf, formatCount, formatDate, formatMoney, formatMoneyShort, formatPercent, rateTone, shopMoney, sumMoney } from './creatorHubFormat'

const props = defineProps<{ report: CreatorHubFulfillmentReport | null; shops: CreatorHubShop[]; showShop: boolean }>()
const emit = defineEmits<{ settings: [] }>()
const { t } = useI18n()

type SortKey = 'fulfillmentRate' | 'overdue' | 'shipped' | 'sampleCost' | 'lastAppliedAt'
const sort = reactive<{ key: SortKey; dir: 1 | -1 }>({ key: 'overdue', dir: -1 })
const filters = reactive({ q: '', onlyDue: true })
const page = ref(1)
const pageSize = ref(20)

const shopNames = computed(() => new Map(props.shops.map((item) => [item.id, item.name])))
const summary = computed(() => props.report?.summary)
// 样品成本合计：店铺同一个币种用当地币种，混了币种换成人民币
const sampleCost = computed(() => sumMoney(props.report?.creators || [], (item) => item.sampleCost, (item) => item.shopId, props.shops))
/** 还有几份寄出的样品没填成本（没算进合计） */
const missingCost = computed(() => (props.report?.creators || []).reduce((sum, item) => sum + item.missingCost, 0))

const stats = computed<StatItem[]>(() => [
  { key: 'rate', label: t('creatorHub.fulfillment.overallRate'), value: formatPercent(summary.value?.fulfillmentRate), title: t('creatorHub.fulfillment.rateHint') },
  { key: 'creators', label: t('creatorHub.fulfillment.creators'), value: formatCount(summary.value?.creators || 0) },
  { key: 'shipped', label: t('creatorHub.fulfillment.shipped'), value: formatCount(summary.value?.shipped || 0) },
  { key: 'fulfilled', label: t('creatorHub.fulfillment.fulfilled'), value: formatCount(summary.value?.fulfilled || 0) },
  { key: 'overdue', label: t('creatorHub.fulfillment.overdue'), value: formatCount(summary.value?.overdue || 0), tone: summary.value?.overdue ? 'warn' : undefined },
  { key: 'pending', label: t('creatorHub.fulfillment.pending'), value: formatCount(summary.value?.pending || 0) },
  { key: 'cost', label: t('creatorHub.fulfillment.sampleCost'), value: summary.value?.shipped && missingCost.value >= summary.value.shipped ? t('creatorHub.samples.noCost') : formatMoneyShort(sampleCost.value.value, sampleCost.value.currency), title: formatMoney(sampleCost.value.value, sampleCost.value.currency), sub: missingCost.value ? t('creatorHub.fulfillment.missingCost', { count: missingCost.value }) : undefined },
])

const filtered = computed(() => {
  const q = filters.q.trim().toLowerCase()
  const list = (props.report?.creators || []).filter((item) => {
    if (filters.onlyDue && item.fulfilled + item.overdue === 0) return false
    if (q && !`${item.creatorHandle} ${item.creatorNickname}`.toLowerCase().includes(q)) return false
    return true
  })
  const value = (item: CreatorHubCreatorStat) => sort.key === 'fulfillmentRate' ? (item.fulfillmentRate ?? -1) : item[sort.key]
  return list.sort((a, b) => (value(a) - value(b)) * sort.dir || b.shipped - a.shipped)
})
const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
watch(filters, () => { page.value = 1 })

function toggleSort(key: SortKey) {
  if (sort.key === key) sort.dir = sort.dir === 1 ? -1 : 1
  else { sort.key = key; sort.dir = key === 'fulfillmentRate' ? 1 : -1 }
}
</script>

<template>
  <div class="vg-stack" data-testid="creator-hub-fulfillment">
    <div class="km-filterrow">
      <slot name="nav" />
      <button type="button" class="km-filter__item" :class="{ 'is-on': filters.onlyDue }" :aria-pressed="filters.onlyDue" @click="filters.onlyDue = !filters.onlyDue">{{ t('creatorHub.fulfillment.onlyDue') }}</button>
      <div class="km-filterrow__right">
        <div class="vg-search">
          <Search :size="15" />
          <input v-model="filters.q" class="vg-input" :placeholder="t('creatorHub.fulfillment.search')" />
        </div>
      </div>
    </div>

    <ChStatLine :items="stats" />

    <section class="vg-card vg-card--flush">
      <div v-if="!report?.creators.length" class="vg-empty">
        <span class="vg-empty__icon"><Users :size="26" /></span>
        <h3>{{ report ? t('creatorHub.fulfillment.emptyTitle') : t('creatorHub.samples.review.loading') }}</h3>
        <p v-if="report">{{ t('creatorHub.samples.emptyDesc') }}</p>
      </div>
      <template v-else>
        <div class="ch-table-scroll">
          <table class="vg-table vg-table--compact">
            <thead>
              <tr>
                <th>{{ t('creatorHub.samples.colCreator') }}</th>
                <th v-if="showShop">{{ t('creatorHub.samples.colShop') }}</th>
                <th class="num"><span class="ch-sort" :title="t('creatorHub.fulfillment.rateHint')" :class="{ 'is-active': sort.key === 'fulfillmentRate' }" @click="toggleSort('fulfillmentRate')">{{ t('creatorHub.fulfillment.colRate') }}<ArrowDownUp :size="12" /></span></th>
                <th class="num">{{ t('creatorHub.samples.colPlatformRate') }}</th>
                <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'shipped' }" @click="toggleSort('shipped')">{{ t('creatorHub.fulfillment.colShipped') }}<ArrowDownUp :size="12" /></span></th>
                <th class="num">{{ t('creatorHub.fulfillment.colFulfilled') }}</th>
                <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'overdue' }" @click="toggleSort('overdue')">{{ t('creatorHub.fulfillment.colOverdue') }}<ArrowDownUp :size="12" /></span></th>
                <th class="num">{{ t('creatorHub.fulfillment.colPending') }}</th>
                <th class="num"><span class="ch-sort" :class="{ 'is-active': sort.key === 'sampleCost' }" @click="toggleSort('sampleCost')">{{ t('creatorHub.fulfillment.colCost') }}<ArrowDownUp :size="12" /></span></th>
                <th><span class="ch-sort" :class="{ 'is-active': sort.key === 'lastAppliedAt' }" @click="toggleSort('lastAppliedAt')">{{ t('creatorHub.fulfillment.colLastApplied') }}<ArrowDownUp :size="12" /></span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in paged" :key="`${item.shopId}:${item.creatorId || item.creatorHandle}`">
                <td>
                  <div class="ch-person">
                    <img v-if="item.creatorAvatar && !brokenAvatars.has(item.creatorAvatar)" class="vg-avatar" :src="item.creatorAvatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(item.creatorAvatar)" />
                    <span v-else class="vg-avatar">{{ initialOf(item.creatorNickname || item.creatorHandle) }}</span>
                    <div class="vg-list__main">
                      <span class="vg-list__title">{{ item.creatorNickname || item.creatorHandle }}</span>
                      <span class="vg-list__sub">@{{ item.creatorHandle }} · {{ t('creatorHub.samples.followers', { count: formatCount(item.followers) }) }}</span>
                    </div>
                  </div>
                </td>
                <td v-if="showShop" class="vg-muted">{{ shopNames.get(item.shopId) || '-' }}</td>
                <td class="num">
                  <span v-if="item.fulfillmentRate != null" class="vg-pill" :class="`vg-pill--${rateTone(item.fulfillmentRate)}`">{{ formatPercent(item.fulfillmentRate) }}</span>
                  <span v-else class="vg-muted">{{ t('creatorHub.fulfillment.notDue') }}</span>
                </td>
                <td class="num"><b class="vg-num cl-rate" :class="item.platformFulfillmentRate != null ? `is-${rateTone(item.platformFulfillmentRate)}` : 'is-none'">{{ item.platformFulfillmentRate != null ? formatPercent(item.platformFulfillmentRate) : t('creatorHub.find.rate.unknown') }}</b></td>
                <td class="num">{{ item.shipped }}</td>
                <td class="num">{{ item.fulfilled }}</td>
                <td class="num"><span :class="{ 'ch-error-line': item.overdue > 0 }">{{ item.overdue }}</span></td>
                <td class="num">{{ item.pending }}</td>
                <td class="num ch-nowrap">
                  <template v-if="!item.shipped">–</template>
                  <template v-else-if="item.missingCost < item.shipped">{{ formatMoney(item.sampleCost, shopMoney(shops, item.shopId)) }}</template>
                  <small v-if="item.missingCost" class="vg-chip cs-missing" :title="t('creatorHub.fulfillment.missingCostHint')">{{ t('creatorHub.fulfillment.missingCost', { count: item.missingCost }) }}</small>
                </td>
                <td class="vg-num ch-nowrap">{{ formatDate(item.lastAppliedAt) }}</td>
              </tr>
              <tr v-if="!paged.length"><td :colspan="showShop ? 10 : 9" class="vg-table__empty">{{ t('creatorHub.samples.noMatch') }}</td></tr>
            </tbody>
          </table>
        </div>
        <div class="ch-pager-wrap"><ChPager v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" /></div>
      </template>
    </section>
    <p class="vg-muted ch-small">{{ t('creatorHub.fulfillment.rule', { window: report?.settings.fulfillmentWindowDays ?? 30, buffer: report?.settings.logisticsBufferDays ?? 7 }) }} <button type="button" class="vg-link" data-testid="creator-hub-fulfillment-settings" @click="emit('settings')">{{ ut('k_lay_shops_hub_edit_rules') }}</button></p>
  </div>
</template>
