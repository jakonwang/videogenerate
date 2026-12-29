<script setup lang="ts">
import { can } from '@/lib/teamAccess'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { AlertTriangle, Bell, Building2, CheckCircle2, ChevronRight, ClipboardList, Coins, LoaderCircle, RefreshCcw, TrendingUp, User } from 'lucide-vue-next'
import { usePageLoader } from '@/lib/pageCache'
import { ut } from '@/lib/uiText'
import KmPageHead from '@/ui/components/km/KmPageHead.vue'
import KmTabs, { type KmTab } from '@/ui/components/km/KmTabs.vue'
import UiSkeleton from '@/ui/components/UiSkeleton.vue'
import type { ShopCard, ShopsOverview, SiSyncProgress, SiSyncStage } from '../../../../shared/sellerInventory'
import ShopAccountsPanel from './shops/ShopAccountsPanel.vue'
import LiveAccountsSection from './shops/LiveAccountsSection.vue'
import ProductCardsPanel from './shops/ProductCardsPanel.vue'
import StyleBoardPanel from './shops/StyleBoardPanel.vue'
import { findingText } from '../../../../shared/shopReportText'
import RealProfitPanel from './shops/RealProfitPanel.vue'
import ShopReportDialog from './shops/ShopReportDialog.vue'
import { change, fmtChange, fmtMoney, fmtMoneyIn, fmtNumber, fmtPercent, syncStageText } from './shops/shopFormat'
import ShopGoodsLine from './product-manage/ShopGoodsLine.vue'
import type { StoreShop } from '../../../../shared/storeProducts'
import { useSyncWatcher } from './shops/useSyncWatcher'
import { freshnessText, friendlyStageError, friendlySyncError } from '../../../../shared/sellerSyncText'

/** 店铺: every shop's business at a glance; 账号 holds the shared logins. */
const { t, locale } = useI18n()
const router = useRouter()
const route = useRoute()
/** 直播账号的登录在电脑上，网页版没有 */
const hasLive = Boolean(window.api.liveAccounts) && can('liveAccounts.overview')
/** 商品分析：按款号看下一步，或按商品链接看商品卡 */
const hasStyles = Boolean(window.api.productCodes?.board) && can('productCodes.board')
const productView = ref<'styles' | 'links'>(hasStyles ? 'styles' : 'links')
type ShopsTab = 'business' | 'products' | 'accounts'
/** 电脑上商品分析已经搬到「商品管理」；网页版电脑太旧、没有店铺商品时还留在这里 */
const productsMoved = Boolean(window.api.storeProducts)
const isShops = (path: string) => path === '/shops' || path.startsWith('/shops/')
/** 顶栏已经分成「各店」（/shops）和「店铺账号」（/shops/accounts）：看哪一块由地址定 */
const tabNow = (): ShopsTab => (route.path.endsWith('/shops/accounts') ? 'accounts' : route.query.tab === 'products' && !productsMoved ? 'products' : 'business')
const tab = ref<ShopsTab>(tabNow())
const tabs = computed<KmTab[]>(() => (productsMoved || tab.value === 'accounts' ? [] : [
  { key: 'business', label: t('shops.tabBusiness'), testid: 'shops-tab-business' },
  { key: 'products', label: t('shops.tabProducts'), testid: 'shops-tab-products' },
]))
const goAccounts = (query?: Record<string, string>) => router.push({ path: '/shops/accounts', query })
/** 旧地址照样能用：账号、直播、商品分析都搬走了 */
watch(() => [route.path, route.query.tab], ([path, value]) => {
  if (path !== '/shops') return
  if (value === 'accounts') void router.replace({ path: '/shops/accounts', query: { ...route.query, tab: undefined } })
  else if (value === 'live' && hasLive) void router.replace('/insights-live?view=accounts')
  else if (value === 'products' && productsMoved) void router.replace('/launch?pane=analysis')
}, { immediate: true })
const overview = ref<ShopsOverview | null>(null)
/** 每个店的商品数，点了去「商品管理」 */
const goods = ref(new Map<string, StoreShop>())
async function loadGoods() {
  if (!window.api.storeProducts) return
  goods.value = new Map((await window.api.storeProducts.shops().catch(() => [])).map((shop) => [shop.shopKey, shop]))
}
const { loading, run } = usePageLoader()
const errorText = ref('')
const notice = ref<{ tone: 'accent' | 'warning' | 'danger'; text: string } | null>(null)
const reportOpen = ref(false)
/** 数据有更新时让盈利那块跟着重算 */
const profitStamp = ref(0)
const now = ref(Date.now())
const clock = setInterval(() => { now.value = Date.now() }, 30_000)
/** Shops sync side by side, so every running shop gets its own status. */
const runningText = computed(() => progress.value
  .filter((item) => item.status === 'running')
  .map((item) => `${overview.value?.cards.find((card) => card.shop.shopKey === item.shopKey)?.shop.name || ''} ${syncStageText(item, t, locale.value)}`.trim())
  .join(' · '))

const api = window.api.sellerInventory
const region = computed(() => overview.value?.cards[0]?.shop.region)
const { progress, syncing, started, markLoaded } = useSyncWatcher({ refresh: () => load(), onFinished: finished })

function isSyncing(shopKey: string) {
  return progress.value.some((item) => item.shopKey === shopKey && item.status === 'running')
}

function freshness(card: ShopCard) {
  return freshnessText(card.shop.state.lastSyncAt, now.value, locale.value)
}

/** How a sync the user started ended, in one sentence. Background updates stay quiet unless they fail. */
function finished(jobs: SiSyncProgress[]) {
  const name = (shopKey: string) => overview.value?.cards.find((card) => card.shop.shopKey === shopKey)?.shop.name || ''
  const failed = jobs.filter((job) => job.status === 'failed')
  const partial = jobs.filter((job) => job.status === 'done' && job.stageErrors && Object.keys(job.stageErrors).length)
  if (failed.length) notice.value = { tone: 'danger', text: failed.map((job) => `${name(job.shopKey)}：${friendlySyncError(job.error, locale.value)}`).join('\n') }
  else if (partial.length) notice.value = { tone: 'warning', text: partial.flatMap((job) => Object.entries(job.stageErrors || {}).map(([stage, error]) => `${name(job.shopKey)}：${friendlyStageError(stage as SiSyncStage, error, locale.value)}`)).join('\n') }
  else if (jobs.some((job) => !job.automatic)) notice.value = { tone: 'accent', text: t('shops.syncDone') }
  if (notice.value?.tone === 'accent') setTimeout(() => { if (notice.value?.tone === 'accent') notice.value = null }, 4000)
}

/** 每张店铺卡片用自己店的币种 */
function money(value: number | undefined, compact = true, shopRegion = region.value) {
  return fmtMoney(value, locale.value, shopRegion, compact)
}

/** 合计：同一个币种用当地币种，混了币种是换算后的人民币 */
function totalMoney(value: number | undefined, compact = true) {
  const currency = overview.value?.total.currency
  return currency ? fmtMoneyIn(value, locale.value, currency, compact) : money(value, compact)
}

function sparkPath(card: ShopCard) {
  const max = Math.max(1, ...card.spark.map((point) => point.gmv))
  const step = card.spark.length > 1 ? 100 / (card.spark.length - 1) : 0
  return card.spark.map((point, index) => `${index ? 'L' : 'M'}${(index * step).toFixed(1)},${(30 - (point.gmv / max) * 28).toFixed(1)}`).join(' ')
}

function alertText(alert: ShopCard['alerts'][number]) {
  if (alert.kind === 'gmvDrop') return t('shops.alert.gmvDrop', { value: fmtChange(alert.value) })
  if (alert.kind === 'stock') return t('shops.alert.stock', { n: alert.value })
  if (alert.kind === 'health') return t('shops.alert.health', { n: alert.value })
  if (alert.kind === 'urgentShip') return t('shops.alert.urgentShip', { n: alert.value })
  return t(`shops.alert.${alert.kind}`)
}

/** up / down / flat, where a change that rounds to 0.0% counts as flat. */
function trend(current: number, previous: number) {
  const value = change(current, previous)
  if (value === undefined || Math.abs(value) < 0.0005) return 'flat'
  return value > 0 ? 'up' : 'down'
}

/** Everything that needs a look, most serious first; the card shows the first and a +N for the rest. */
function issues(card: ShopCard) {
  const list = visibleAlerts(card).map((alert) => ({
    tone: alert.kind === 'stock' || alert.kind === 'noData' ? 'warning' : 'danger',
    text: alertText(alert),
    title: alert.kind === 'syncFailed' ? friendlySyncError(card.shop.state.lastSyncError, locale.value) : '',
  }))
  for (const [stage, error] of Object.entries(card.shop.state.stageErrors || {})) {
    if (isSyncing(card.shop.shopKey)) break
    list.push({ tone: 'warning', text: friendlyStageError(stage as SiSyncStage, error, locale.value, true), title: friendlyStageError(stage as SiSyncStage, error, locale.value) })
  }
  return list.sort((a, b) => Number(b.tone === 'danger') - Number(a.tone === 'danger'))
}

const LINE = String.fromCharCode(10)

/** 卡片底部的标签：先是问题，再是分析里最要紧的一条；都没有就是「运行正常」。最多露 3 个，分析是整句话，有问题标签时收进 +N */
function notes(card: ShopCard) {
  const found = issues(card)
  const list = [...found]
  if (card.topFinding && card.topFinding.level !== 'ok') list.push({ tone: card.topFinding.level === 'growth' ? 'success' : card.topFinding.level === 'error' ? 'danger' : 'warning', text: findingText(card.topFinding, locale.value), title: '' })
  if (!list.length) list.push({ tone: 'success', text: t('shops.allClear'), title: '' })
  const shown = Math.min(3, found.length || 1)
  return { shown: list.slice(0, shown), rest: list.slice(shown) }
}

function visibleAlerts(card: ShopCard) {
  // While a shop is syncing, "not synced yet" is just noise.
  return card.alerts.filter((alert) => !(alert.kind === 'noData' && isSyncing(card.shop.shopKey)))
}

async function load() {
  try {
    if (!await run('shops:overview', () => api.getShopsOverview(), (value) => { overview.value = value })) return
    void loadGoods()
    profitStamp.value += 1
    errorText.value = ''
    void markLoaded()
  } catch (error) {
    errorText.value = friendlySyncError(error, locale.value)
  }
}

async function syncAll() {
  notice.value = null
  const result = await api.sync()
  if (!result.started) notice.value = { tone: 'accent', text: friendlySyncError('SELLER_INVENTORY_SYNC_RUNNING', locale.value) }
  await started()
}

watch(() => [route.path, route.query.tab], () => { if (isShops(route.path)) tab.value = tabNow() })
/** ?focus=profit：别处点「没填进价」过来，数据出来后滚到真实盈利 */
const profitBox = ref<HTMLElement | null>(null)
watch([overview, () => route.query.focus], async ([data, focus]) => {
  if (!data || focus !== 'profit' || route.path !== '/shops') return
  await nextTick()
  profitBox.value?.scrollIntoView({ block: 'start' })
  void router.replace({ query: { ...route.query, focus: undefined } })
}, { flush: 'post' })
watch(tab, (next) => { if (next === 'business') void load() })

onMounted(() => { void load() })
onBeforeUnmount(() => clearInterval(clock))
</script>

<template>
  <main class="vg-scope vg-page shops-view" data-testid="shops">
    <KmPageHead :title="tab === 'accounts' ? ut('k_lay_shops_shop_logins') : t('shops.hubTitle')" :desc="tab === 'accounts' ? undefined : ut('k_lay_shops_desc')" :icon="Building2">
      <span v-if="syncing" class="vg-muted shops-view__sync"><LoaderCircle :size="14" class="vg-spin" /><span class="vg-ellipsis" :title="runningText">{{ runningText }}</span></span>
      <button type="button" class="vg-btn" :disabled="!overview?.cards.length" data-testid="shops-report" @click="reportOpen = true"><Bell :size="15" />{{ t('shops.report.button') }}</button>
      <button type="button" class="vg-btn" :class="{ 'vg-btn--primary': tab !== 'accounts' && (!overview || overview.cards.length) }" :disabled="syncing || !overview?.cards.length" data-testid="shops-sync" @click="syncAll"><RefreshCcw :size="15" :class="{ 'vg-spin': syncing }" />{{ t('shops.syncAll') }}</button>
    </KmPageHead>

    <KmTabs v-if="tabs.length" :model-value="tab" :items="tabs" @update:model-value="router.replace({ path: '/shops', query: $event === 'products' ? { tab: 'products' } : {} })" />

    <!-- 同步的进度（在页头）和结果：每个分栏都看得到 -->
    <div v-if="errorText" class="vg-notice vg-notice--danger"><AlertTriangle :size="16" /><span>{{ errorText }}</span></div>
    <div v-if="notice" class="vg-notice shops-view__notice" :class="`vg-notice--${notice.tone}`" data-testid="shops-notice">
      <CheckCircle2 v-if="notice.tone === 'accent'" :size="16" /><AlertTriangle v-else :size="16" /><span>{{ notice.text }}</span>
      <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" @click="notice = null">{{ t('shops.dismiss') }}</button>
    </div>
    <template v-if="tab === 'accounts'">
      <ShopAccountsPanel />
      <LiveAccountsSection v-if="hasLive" />
    </template>
    <div v-else-if="tab === 'products'" class="vg-dash shops-view__products">
      <div v-if="hasStyles" class="vg-seg vg-seg--sm">
        <button type="button" class="vg-seg__btn" :class="{ 'is-active': productView === 'styles' }" data-testid="product-view-styles" @click="productView = 'styles'">{{ t('shops.sb.byStyle') }}</button>
        <button type="button" class="vg-seg__btn" :class="{ 'is-active': productView === 'links' }" data-testid="product-view-links" @click="productView = 'links'">{{ t('shops.sb.byLink') }}</button>
      </div>
      <StyleBoardPanel v-if="productView === 'styles'" />
      <ProductCardsPanel v-else :shops="(overview?.cards || []).map((card) => ({ shopKey: card.shop.shopKey, name: card.shop.name, region: card.shop.region }))" @sync="syncAll" />
    </div>

    <template v-else>
      <section v-if="overview && !overview.cards.length" class="vg-card vg-empty">
        <span class="vg-empty__icon"><Building2 :size="26" /></span>
        <h3>{{ t('shops.emptyTitle') }}</h3>
        <p>{{ t('shops.emptyDesc') }}</p>
        <button type="button" class="vg-btn vg-btn--primary" @click="goAccounts({ add: '1' })">{{ t('shops.add') }}</button>
      </section>

      <template v-else-if="overview">
        <p class="shops-view__note vg-muted" :title="t('shops.dataNote')">{{ ut('k_lay_shops_data_note') }}</p>
        <section class="vg-stats shops-stats" data-testid="shops-totals">
          <div class="vg-stat">
            <span class="vg-stat__icon"><Coins :size="17" /></span>
            <span class="vg-stat__body"><span class="vg-stat__label">{{ t('shops.total.todayGmv') }}</span><span class="shops-stats__line"><span class="vg-stat__value">{{ totalMoney(overview.total.todayGmv, false) }}</span><small>{{ t('shops.vsYesterday', { value: totalMoney(overview.total.yesterdayGmv) }) }}</small></span></span>
          </div>
          <div class="vg-stat">
            <span class="vg-stat__icon"><ClipboardList :size="17" /></span>
            <span class="vg-stat__body"><span class="vg-stat__label">{{ t('shops.total.todayOrders') }}</span><span class="vg-stat__value">{{ fmtNumber(overview.total.todayOrders, locale) }}</span></span>
          </div>
          <div class="vg-stat">
            <span class="vg-stat__icon"><User :size="17" /></span>
            <span class="vg-stat__body"><span class="vg-stat__label">{{ t('shops.total.todayVisitors') }}</span><span class="vg-stat__value">{{ fmtNumber(overview.total.todayVisitors, locale) }}</span></span>
          </div>
          <div class="vg-stat">
            <span class="vg-stat__icon"><TrendingUp :size="17" /></span>
            <span class="vg-stat__body"><span class="vg-stat__label">{{ t('shops.total.gmv7') }}</span><span class="shops-stats__line"><span class="vg-stat__value" :title="totalMoney(overview.total.gmv7, false)">{{ totalMoney(overview.total.gmv7) }}</span>
              <small v-if="change(overview.total.gmv7, overview.total.gmvPrev7) !== undefined">{{ t('shops.vsPrevPeriod') }} <span class="shops-chg" :class="trend(overview.total.gmv7, overview.total.gmvPrev7)">{{ fmtChange(change(overview.total.gmv7, overview.total.gmvPrev7)) }}</span></small>
            </span></span>
          </div>
        </section>

        <section class="shops-view__grid">
          <button v-for="card in overview.cards" :key="card.shop.shopKey" type="button" class="vg-card shop-biz" :data-testid="`shop-biz-${card.shop.shopKey}`" @click="router.push(`/shops/${encodeURIComponent(card.shop.shopKey)}`)">
            <header class="shop-biz__head">
              <span class="shop-biz__avatar">{{ (card.shop.name || '?').slice(0, 1).toUpperCase() }}</span>
              <span class="shop-biz__name">
                <strong class="vg-ellipsis">{{ card.shop.name }}</strong>
                <small v-if="isSyncing(card.shop.shopKey)" class="shop-biz__fresh is-syncing"><LoaderCircle :size="11" class="vg-spin" />{{ t('shops.syncingShop') }}</small>
                <small v-else class="shop-biz__fresh" :class="{ 'is-stale': freshness(card).stale }" :data-testid="`shop-fresh-${card.shop.shopKey}`">{{ card.shop.region }} · {{ freshness(card).text }}</small>
              </span>
              <ChevronRight :size="16" class="shop-biz__chevron" />
            </header>

            <div class="shop-biz__main">
              <div class="shop-biz__headline">
                <span class="shop-biz__label">{{ t('shops.metric.todayGmv') }}</span>
                <strong class="shop-biz__gmv">{{ money(card.today?.gmv, false, card.shop.region) }}</strong>
                <span class="shop-biz__vs">{{ t('shops.vsYesterday', { value: money(card.yesterday?.gmv, true, card.shop.region) }) }}</span>
              </div>
              <svg viewBox="0 0 100 32" preserveAspectRatio="none" class="shop-biz__spark" aria-hidden="true">
                <path :d="sparkPath(card)" class="shop-biz__spark-line" />
              </svg>
            </div>

            <dl class="shop-biz__facts">
              <div><dt>{{ t('shops.metric.orders') }}</dt><dd>{{ fmtNumber(card.today?.orders, locale) }}</dd></div>
              <div><dt>{{ t('shops.metric.visitors') }}</dt><dd>{{ fmtNumber(card.today?.visitors, locale) }}</dd></div>
              <div><dt>{{ t('shops.metric.conversion') }}</dt><dd>{{ fmtPercent(card.today?.conversion, locale, 2) }}</dd></div>
              <div>
                <dt>{{ t('shops.metric.gmv7') }}</dt>
                <dd>
                  {{ money(card.gmv7, true, card.shop.region) }}
                  <span v-if="change(card.gmv7, card.gmvPrev7) !== undefined" class="shops-chg" :class="trend(card.gmv7, card.gmvPrev7)">{{ fmtChange(change(card.gmv7, card.gmvPrev7)) }}</span>
                </dd>
              </div>
              <div>
                <dt>{{ t('shops.metric.profit7') }}</dt>
                <dd :class="{ 'is-neg': (card.profit7 ?? 0) < 0 }">
                  {{ card.profit7 === undefined ? '—' : money(card.profit7, true, card.shop.region) }}
                  <span v-if="card.profitPartial" class="shop-biz__margin is-partial" :title="t('shops.real.incompleteHint')">{{ t('shops.real.incomplete') }}</span>
                  <span v-else-if="card.margin7 !== undefined" class="shop-biz__margin">{{ fmtPercent(card.margin7, locale, 0) }}</span>
                </dd>
              </div>
            </dl>

            <ShopGoodsLine :shop="goods.get(card.shop.shopKey)" />
            <footer class="shop-biz__foot">
              <template v-for="note in [notes(card)]" :key="card.shop.shopKey">
                <span v-for="(item, index) in note.shown" :key="index" class="km-tag" :class="item.tone" :title="item.title || item.text"><span class="vg-ellipsis">{{ item.text }}</span></span>
                <span v-if="note.rest.length" class="km-tag neutral" :title="note.rest.map((item) => item.title || item.text).join(LINE)">+{{ note.rest.length }}</span>
              </template>
            </footer>
          </button>
        </section>

        <div v-if="can('sellerInventory.getRealProfit')" ref="profitBox"><RealProfitPanel :stamp="profitStamp" /></div>
      </template>
      <section v-else-if="!errorText" class="shops-view__loading">
        <UiSkeleton variant="kpis" :count="4" style="--skel-cols: 4" />
        <UiSkeleton variant="grid" :count="3" style="--skel-card: 380px; --skel-cover: 16 / 6" />
      </section>
    </template>
    <ShopReportDialog :open="reportOpen" @close="reportOpen = false" />
  </main>
</template>

<style scoped>
.shops-view { display: flex; flex-direction: column; gap: 16px; }
.shops-view__products { display: flex; flex-direction: column; align-items: stretch; gap: 14px; }
.shops-view__products > .vg-seg { align-self: flex-start; }
.shops-view__sync { display: inline-flex; align-items: center; gap: 6px; min-width: 0; max-width: 420px; font-size: 13px; }
.shops-view__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 16px; }
.shops-view__loading { display: flex; flex-direction: column; gap: 16px; }
.shops-view__note { margin: 0; font-size: 12px; }
.shops-view__notice > span { flex: 1; white-space: pre-line; }

.shops-stats { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.shops-stats__line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 8px; }
.shops-stats small { color: var(--km-muted); font-size: 12px; }

.shops-chg { color: var(--km-muted); font-size: 12px; font-weight: 500; font-variant-numeric: tabular-nums; }
.shops-chg.up { color: var(--km-success); }
.shops-chg.down { color: var(--km-danger); }

.shop-biz { display: flex; flex-direction: column; align-items: stretch; width: 100%; gap: 12px; padding: 18px; text-align: left; font: inherit; color: inherit; cursor: pointer; transition: border-color .15s; }
.shop-biz > * { align-self: stretch; }
.shop-biz:hover { border-color: var(--km-control); }
.shop-biz:hover .shop-biz__chevron { color: var(--km-brand-text); transform: translateX(2px); }
.shop-biz__head { display: flex; align-items: center; gap: 10px; min-width: 0; }
.shop-biz__avatar { width: 36px; height: 36px; border-radius: var(--km-radius-md); display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; font-size: 14px; font-weight: 600; background: var(--km-selected); color: var(--km-brand-text); }
.shop-biz__name { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.shop-biz__name strong { font-size: 16px; font-weight: 600; }
.shop-biz__chevron { color: var(--km-muted); transition: transform .15s, color .15s; flex-shrink: 0; }
.shop-biz__fresh { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--km-muted); }
.shop-biz__fresh.is-stale { color: var(--km-warning); }
.shop-biz__fresh.is-syncing { color: var(--km-brand-text); }
.shop-biz__main { display: grid; grid-template-columns: minmax(0, 1fr) minmax(120px, 42%); align-items: end; gap: 12px; }
.shop-biz__headline { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.shop-biz__label { font-size: 12px; color: var(--km-muted); }
.shop-biz__gmv { font-size: 26px; font-weight: 600; font-variant-numeric: tabular-nums; line-height: 1.15; white-space: nowrap; }
.shop-biz__vs { font-size: 12px; color: var(--km-muted); }
.shop-biz__spark { width: 100%; height: 44px; overflow: visible; }
.shop-biz__spark-line { fill: none; stroke: var(--km-chart-1); stroke-width: 1.5; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
.shop-biz__facts { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); margin: 0; padding-top: 12px; border-top: 1px solid var(--km-line); }
.shop-biz__facts > div { min-width: 0; padding: 0 10px; border-left: 1px solid var(--km-line); }
.shop-biz__facts > div:first-child { padding-left: 0; border-left: 0; }
.shop-biz__facts dt { font-size: 12px; color: var(--km-muted); white-space: nowrap; }
.shop-biz__facts dd { margin: 3px 0 0; display: flex; flex-direction: column; font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.shop-biz__facts dd.is-neg { color: var(--km-danger); }
.shop-biz__facts .shops-chg, .shop-biz__margin { font-size: 12px; }
.shop-biz__margin { font-weight: 500; color: var(--km-muted); }
.shop-biz__margin.is-partial { color: var(--km-warning); }
.shop-biz__foot { display: flex; flex-wrap: wrap; gap: 6px; margin-top: auto; }
.shop-biz__foot .km-tag { flex: 0 1 auto; min-width: 0; max-width: 100%; }
@media (max-width: 960px) {
  .shops-stats { grid-template-columns: 1fr 1fr; }
}
</style>
