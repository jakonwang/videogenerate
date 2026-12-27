<script setup lang="ts">
import { can } from '@/lib/teamAccess'
import { computed } from 'vue'
import { AlertTriangle, ChevronRight, Clapperboard, Clock3, Coins, LayoutDashboard, MessageSquareReply, Package, ShoppingBag, Store, TrendingUp, Users, Wallet, type LucideIcon } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubOverview, CreatorHubShop, CreatorHubShopOverview } from '../../../../../shared/creatorHub'
import { ut } from '@/lib/uiText'
import { INBOX_CATEGORIES, type InboxSummary } from '../../../../../shared/creatorInbox'
import ChIndexHint from './ChIndexHint.vue'
import ChMoneySection from './ChMoneySection.vue'
import { formatCount, formatDateTime, formatMoney, formatMoneyShort, formatPercent, rateTone, regionMoney } from './creatorHubFormat'

const props = defineProps<{ overview: CreatorHubOverview | null; shops: CreatorHubShop[]; showShops: boolean; inbox?: InboxSummary[]; shopId?: string }>()
const emit = defineEmits<{ go: [target: Target]; saved: []; notify: [text: string, tone: 'success' | 'error' | 'info'] }>()
const { t } = useI18n()

const totals = computed(() => props.overview?.totals)
// 合计：店铺同一个币种用当地币种，混了币种是换算后的人民币；每家店的行用自己店的币种
const totalCurrency = computed(() => props.overview?.currency || regionMoney(props.shops[0]?.region) || undefined)
const shopNames = computed(() => new Map(props.shops.map((item) => [item.id, item])))
const expiredShops = computed(() => props.shops.filter((item) => item.loginState === 'expired'))
const neverSynced = computed(() => props.shops.filter((item) => !item.lastSyncAt))
const needWork = computed(() => props.shops.filter((item) => expiredShops.value.includes(item) || neverSynced.value.includes(item)))
// 待回复（收件箱）：按类别数没回的，只算打开过消息页的店
const inboxTodo = computed(() => {
  const list = (props.inbox || []).filter((item) => props.shops.some((shop) => shop.id === item.shopId))
  if (!list.length) return null
  const total = list.reduce((sum, item) => sum + item.unreply, 0)
  const parts = INBOX_CATEGORIES.map((key) => ({ key, n: list.reduce((sum, item) => sum + (item.categories[key] || 0), 0) })).filter((item) => item.n > 0)
  const wait = Math.max(0, ...list.map((item) => item.oldestWaitMs || 0))
  return { total, sub: parts.map((item) => `${t(`creatorHub.inbox.cat.${item.key}`)} ${item.n}`).join(' · '), wait }
})
function waitText(ms: number) {
  const hours = Math.floor(ms / 3_600_000)
  return hours < 1 ? t('creatorHub.inbox.waitMin') : hours < 24 ? t('creatorHub.inbox.waitHours', { n: hours }) : t('creatorHub.inbox.waitDays', { n: Math.floor(hours / 24) })
}

function change(current?: number, previous?: number) {
  if (current == null || previous == null || previous === 0) return undefined
  return (current - previous) / previous
}

/** 盾写全了会挤掉旁边的涨跌：卡片上缩写，鼠标停上去看全数 */
const brief = (value: number) => (Math.abs(value) >= 1e6 ? formatMoneyShort(value, totalCurrency.value) : formatMoney(value, totalCurrency.value))
const kpis = computed(() => {
  const value = totals.value
  if (!value) return []
  return [
    { key: 'gmv', icon: TrendingUp, label: t('creatorHub.overview.gmv'), value: brief(value.gmv), title: formatMoney(value.gmv, totalCurrency.value), delta: change(value.gmv, value.previousGmv) },
    { key: 'commission', icon: Coins, label: t('creatorHub.overview.commission'), value: brief(value.commission), title: formatMoney(value.commission, totalCurrency.value), delta: change(value.commission, value.previousCommission) },
    { key: 'orders', icon: ShoppingBag, label: t('creatorHub.overview.orders'), value: formatCount(value.orders), delta: change(value.orders, value.previousOrders) },
    { key: 'refunds', icon: Wallet, label: t('creatorHub.overview.refunds'), value: brief(value.refundedGmv), title: formatMoney(value.refundedGmv, totalCurrency.value), delta: undefined },
    { key: 'videos', icon: Clapperboard, label: t('creatorHub.overview.content'), value: `${formatCount(value.videos)} / ${formatCount(value.lives)}`, delta: undefined },
    { key: 'creators', icon: Users, label: t('creatorHub.overview.creators'), value: `${formatCount(value.creatorsWithSales)} / ${formatCount(value.creatorsPosting)}`, delta: undefined },
  ]
})

const funnel = computed(() => {
  const f = totals.value?.sampleFunnel
  if (!f) return []
  const steps = [
    { label: t('creatorHub.overview.funnelApplications'), value: f.applications },
    { label: t('creatorHub.overview.funnelShipped'), value: f.shipped },
    { label: t('creatorHub.overview.funnelFulfilled'), value: f.fulfilled },
    { label: t('creatorHub.overview.funnelWithSales'), value: f.withSales },
  ]
  const max = Math.max(1, steps[0].value)
  return steps.map((step, index) => ({ ...step, width: Math.max(3, (step.value / max) * 100), rate: index ? (steps[index - 1].value ? step.value / steps[index - 1].value : undefined) : undefined }))
})

type Target = 'samples-review' | 'samples-overdue' | 'costs' | 'shops' | 'fulfillment' | 'inbox'
/** 待处理：点一条就到能办的地方；0 件的也留着位置，免得每天位置都在变 */
const todos = computed(() => {
  const value = totals.value
  const inbox = inboxTodo.value
  const list: Array<{ key: string; go: Target; icon: LucideIcon; tone: string; title: string; sub: string; n: number; testid?: string }> = []
  if (inbox) list.push({ key: 'inbox', go: 'inbox', icon: MessageSquareReply, tone: 'info', title: `${t('creatorHub.inbox.card.title')}${inbox.total && inbox.wait ? ` · ${waitText(inbox.wait)}` : ''}`, sub: inbox.total ? inbox.sub : t('creatorHub.inbox.card.empty'), n: inbox.total, testid: 'creator-hub-overview-inbox' })
  list.push(
    { key: 'review', go: 'samples-review', icon: Package, tone: 'warning', title: t('creatorHub.overview.todoReview'), sub: t('creatorHub.samples.todo.pendingHint'), n: value?.pendingReview || 0 },
    { key: 'overdue', go: 'samples-overdue', icon: AlertTriangle, tone: 'danger', title: t('creatorHub.overview.todoOverdue'), sub: t('creatorHub.overview.todoOverdueHint'), n: value?.overdueSamples || 0 },
    { key: 'awaiting', go: 'samples-overdue', icon: Clock3, tone: 'neutral', title: t('creatorHub.overview.todoAwaiting'), sub: t('creatorHub.overview.todoAwaitingHint'), n: value?.awaitingContent || 0 },
    { key: 'cost', go: 'costs', icon: Wallet, tone: 'warning', title: t('creatorHub.overview.todoCost'), sub: t('creatorHub.overview.todoCostHint'), n: value?.productsMissingCost || 0 },
  )
  if (needWork.value.length) list.push({ key: 'shops', go: 'shops', icon: Store, tone: 'danger', title: t('creatorHub.overview.todoShops'), sub: needWork.value.map((item) => item.name).join(', '), n: needWork.value.length })
  return list
})

function shopRow(item: CreatorHubShopOverview) {
  return shopNames.value.get(item.shopId)
}
</script>

<template>
  <div class="vg-stack" data-testid="creator-hub-overview">
    <div v-if="!shops.length" class="vg-card vg-empty">
      <span class="vg-empty__icon"><LayoutDashboard :size="26" /></span>
      <h3>{{ t('creatorHub.overview.emptyTitle') }}</h3>
      <p>{{ t('creatorHub.noShopNotice') }}</p>
      <button class="vg-btn vg-btn--primary" @click="emit('go', 'shops')">{{ t('creatorHub.shops.add') }}</button>
    </div>
    <template v-else>
      <ChIndexHint :waiting="!overview" />
      <div class="vg-stats cm-kpis">
        <div v-for="item in kpis" :key="item.key" class="vg-stat">
          <span class="vg-stat__icon"><component :is="item.icon" :size="18" /></span>
          <div class="vg-stat__body">
            <span class="vg-stat__label">{{ item.label }}</span>
            <span class="vg-stat__value" :title="item.title || item.value">{{ item.value }}<small v-if="item.delta != null" class="ch-delta" :class="item.delta >= 0 ? 'is-up' : 'is-down'" :title="formatPercent(Math.abs(item.delta))">{{ item.delta >= 0 ? '+' : '−' }}{{ formatPercent(Math.abs(item.delta), 0) }}</small></span>
          </div>
        </div>
      </div>

      <section class="vg-card vg-card--flush">
        <div class="vg-card__head"><span class="vg-card__title">{{ t('creatorHub.overview.todoTitle') }}<small>{{ ut('k_lay_shops_hub_todo') }}</small></span></div>
        <div class="ch-todos">
          <button v-for="item in todos" :key="item.key" type="button" class="ch-todo" :data-testid="item.testid" @click="emit('go', item.go)">
            <component :is="item.icon" :size="18" :class="`tone-${item.n ? item.tone : 'neutral'}`" />
            <span class="vg-list__main"><span class="vg-list__title">{{ item.title }}</span><span class="vg-list__sub" :title="item.sub">{{ item.sub }}</span></span>
            <b class="vg-num" :class="{ 'is-zero': !item.n }">{{ item.n }}</b><ChevronRight :size="16" class="vg-muted" />
          </button>
        </div>
      </section>

      <ChMoneySection v-if="can('tiktokCreatorHub.creatorMoney')" :shops="shops" :shop-id="shopId" :tick="overview" @saved="emit('saved')" @notify="(text, tone) => emit('notify', text, tone)" />

      <div class="ch-overview-grid" :class="{ 'is-single': !(showShops && overview?.shops.length) }">
        <section class="vg-card">
          <div class="vg-card__head">
            <span class="vg-card__title">{{ t('creatorHub.overview.funnelTitle') }}</span>
            <button class="vg-link" @click="emit('go', 'fulfillment')">{{ t('creatorHub.overview.fulfillmentRate', { rate: formatPercent(totals?.fulfillmentRate) }) }}</button>
          </div>
          <div class="ch-funnel">
            <div v-for="step in funnel" :key="step.label" class="ch-funnel__row">
              <span class="ch-funnel__label">{{ step.label }}</span>
              <div class="ch-funnel__track"><div class="ch-funnel__bar" :style="{ width: `${step.width}%` }" /></div>
              <span class="ch-funnel__value vg-num">{{ formatCount(step.value) }}</span>
              <span class="ch-funnel__rate vg-muted vg-num">{{ step.rate != null ? formatPercent(step.rate) : '' }}</span>
            </div>
          </div>
          <p class="vg-muted ch-small">{{ t('creatorHub.overview.funnelHint') }}</p>
        </section>

        <section v-if="showShops && overview?.shops.length" class="vg-card vg-card--flush">
          <div class="vg-card__head"><span class="vg-card__title">{{ t('creatorHub.overview.byShop') }}</span></div>
          <div class="ch-table-scroll">
            <table class="vg-table vg-table--compact">
              <thead>
                <tr>
                  <th>{{ t('creatorHub.shops.colShop') }}</th>
                  <th class="num">{{ t('creatorHub.overview.gmv') }}</th>
                  <th class="num">{{ t('creatorHub.overview.commission') }}</th>
                  <th class="num">{{ t('creatorHub.overview.orders') }}</th>
                  <th class="num">{{ t('creatorHub.overview.todoReview') }}</th>
                  <th class="num">{{ t('creatorHub.overview.todoOverdue') }}</th>
                  <th class="num">{{ t('creatorHub.tabs.fulfillment') }}</th>
                  <th>{{ t('creatorHub.shops.colLogin') }}</th>
                  <th>{{ t('creatorHub.shops.colSync') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in overview.shops" :key="item.shopId">
                  <td>{{ shopRow(item)?.name || item.shopId }}</td>
                  <td class="num">{{ formatMoney(item.gmv, regionMoney(shopRow(item)?.region) || undefined) }}</td>
                  <td class="num">{{ formatMoney(item.commission, regionMoney(shopRow(item)?.region) || undefined) }}</td>
                  <td class="num">{{ formatCount(item.orders) }}</td>
                  <td class="num">{{ item.pendingReview }}</td>
                  <td class="num"><span :class="{ 'ch-error-line': item.overdueSamples > 0 }">{{ item.overdueSamples }}</span></td>
                  <td class="num"><span v-if="item.fulfillmentRate != null" class="vg-pill" :class="`vg-pill--${rateTone(item.fulfillmentRate)}`">{{ formatPercent(item.fulfillmentRate) }}</span><span v-else class="vg-muted">-</span></td>
                  <td><span class="km-tag" :class="shopRow(item)?.loginState === 'valid' ? 'success' : shopRow(item)?.loginState === 'expired' ? 'danger' : 'warning'">{{ t(`creatorHub.login.${shopRow(item)?.loginState || 'none'}`) }}</span></td>
                  <td class="vg-muted ch-nowrap">{{ formatDateTime(shopRow(item)?.lastSyncAt) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>
