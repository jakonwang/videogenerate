<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Bell, Building2, CheckCircle2, ChevronRight, ClipboardList, Coins, LoaderCircle, RefreshCcw, TrendingUp, User } from 'lucide-vue-next'
import { usePageLoader } from '@/lib/pageCache'
import UiSkeleton from '@/ui/components/UiSkeleton.vue'
import type { ShopCard, ShopsOverview, SiSyncProgress, SiSyncStage } from '../../../../shared/sellerInventory'
import ShopAccountsPanel from './shops/ShopAccountsPanel.vue'
import LiveAccountsSection from './shops/LiveAccountsSection.vue'
import LiveSessionsPanel from './shops/LiveSessionsPanel.vue'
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
const hasLive = Boolean(window.api.liveAccounts)
/** 商品分析：按款号看下一步，或按商品链接看商品卡 */
const hasStyles = Boolean(window.api.productCodes?.board)
const productView = ref<'styles' | 'links'>(hasStyles ? 'styles' : 'links')
type ShopsTab = 'business' | 'products' | 'live' | 'accounts'
function tabOf(value: unknown): ShopsTab {
  return value === 'accounts' || value === 'products' || (value === 'live' && hasLive) ? value : 'business'
}
/** 电脑上商品分析已经搬到「商品管理」；网页版没有店铺商品，还留在这里 */
const productsMoved = Boolean(window.api.storeProducts)
const tab = ref<ShopsTab>(tabOf(route.query.tab))
watch(() => [route.path, route.query.tab], ([path, value]) => {
  if (productsMoved && path === '/shops' && value === 'products') void router.replace('/launch?pane=analysis')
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
    tone: alertTone(alert) === 'vg-pill--red' ? 'danger' : 'warn',
    text: alertText(alert),
    title: alert.kind === 'syncFailed' ? friendlySyncError(card.shop.state.lastSyncError, locale.value) : '',
  }))
  for (const [stage, error] of Object.entries(card.shop.state.stageErrors || {})) {
    if (isSyncing(card.shop.shopKey)) break
    list.push({ tone: 'warn', text: friendlyStageError(stage as SiSyncStage, error, locale.value, true), title: friendlyStageError(stage as SiSyncStage, error, locale.value) })
  }
  return list.sort((a, b) => Number(b.tone === 'danger') - Number(a.tone === 'danger'))
}

const LINE = String.fromCharCode(10)

/** Footer lines: problems first, then the top analysis finding, or a single "all good". */
function notes(card: ShopCard) {
  const list: Array<{ tone: string; text: string; title: string }> = issues(card)
  if (card.topFinding && card.topFinding.level !== 'ok') list.push({ tone: card.topFinding.level === 'growth' ? 'ok' : card.topFinding.level === 'error' ? 'danger' : 'warn', text: findingText(card.topFinding, locale.value), title: '' })
  return list.length ? list : [{ tone: 'ok', text: t('shops.allClear'), title: '' }]
}

function visibleAlerts(card: ShopCard) {
  // While a shop is syncing, "not synced yet" is just noise.
  return card.alerts.filter((alert) => !(alert.kind === 'noData' && isSyncing(card.shop.shopKey)))
}

function alertTone(alert: ShopCard['alerts'][number]) {
  return alert.kind === 'stock' || alert.kind === 'noData' ? 'vg-pill--amber' : 'vg-pill--red'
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

// Links such as "update cookies" land on /shops?tab=accounts while this page is already open.
watch(() => route.query.tab, (value) => { tab.value = tabOf(value) })
watch(tab, (next) => {
  void router.replace({ query: next === 'business' ? {} : { tab: next } })
  if (next === 'business') void load()
})

onMounted(() => { void load() })
onBeforeUnmount(() => clearInterval(clock))
</script>

<template>
  <main class="vg-scope vg-page vg-dash shops-view" data-testid="shops">
    <header class="vg-page-head">
      <span class="vg-page-head__icon"><Building2 :size="20" /></span>
      <div class="vg-page-head__text">
        <h1>{{ t('shops.hubTitle') }}</h1>
        <p>{{ t('shops.hubSubtitle') }}</p>
      </div>
      <div class="vg-page-head__actions">
        <span v-if="syncing" class="vg-muted shops-view__sync"><LoaderCircle :size="14" class="vg-spin" />{{ runningText }}</span>
        <button type="button" class="vg-btn" :disabled="!overview?.cards.length" data-testid="shops-report" @click="reportOpen = true"><Bell :size="15" />{{ t('shops.report.button') }}</button>
        <button type="button" class="vg-btn vg-btn--primary" :disabled="syncing || !overview?.cards.length" data-testid="shops-sync" @click="syncAll"><RefreshCcw :size="15" :class="{ 'vg-spin': syncing }" />{{ t('shops.syncAll') }}</button>
      </div>
    </header>

    <nav class="vg-tabs shops-view__tabs">
      <button type="button" class="vg-tabs__btn" :class="{ 'is-active': tab === 'business' }" data-testid="shops-tab-business" @click="tab = 'business'">{{ t('shops.tabBusiness') }}</button>
      <button v-if="!productsMoved" type="button" class="vg-tabs__btn" :class="{ 'is-active': tab === 'products' }" data-testid="shops-tab-products" @click="tab = 'products'">{{ t('shops.tabProducts') }}</button>
      <button v-if="hasLive" type="button" class="vg-tabs__btn" :class="{ 'is-active': tab === 'live' }" data-testid="shops-tab-live" @click="tab = 'live'">{{ t('shops.live.tab') }}</button>
      <button type="button" class="vg-tabs__btn" :class="{ 'is-active': tab === 'accounts' }" data-testid="shops-tab-accounts" @click="tab = 'accounts'">{{ t('shops.tabAccounts') }}</button>
    </nav>

    <template v-if="tab === 'accounts'">
      <ShopAccountsPanel />
      <LiveAccountsSection v-if="hasLive" />
    </template>
    <LiveSessionsPanel v-else-if="tab === 'live'" @accounts="tab = 'accounts'" />
    <div v-else-if="tab === 'products'" class="shops-view__products">
      <div v-if="hasStyles" class="vg-seg vg-seg--sm">
        <button type="button" class="vg-seg__btn" :class="{ 'is-active': productView === 'styles' }" data-testid="product-view-styles" @click="productView = 'styles'">{{ t('shops.sb.byStyle') }}</button>
        <button type="button" class="vg-seg__btn" :class="{ 'is-active': productView === 'links' }" data-testid="product-view-links" @click="productView = 'links'">{{ t('shops.sb.byLink') }}</button>
      </div>
      <StyleBoardPanel v-if="productView === 'styles'" />
      <ProductCardsPanel v-else :shops="(overview?.cards || []).map((card) => ({ shopKey: card.shop.shopKey, name: card.shop.name, region: card.shop.region }))" @sync="syncAll" />
    </div>

    <template v-else>
      <div v-if="errorText" class="vg-notice vg-notice--danger"><AlertTriangle :size="16" /><span>{{ errorText }}</span></div>
      <div v-if="notice" class="vg-notice shops-view__notice" :class="`vg-notice--${notice.tone}`" data-testid="shops-notice">
        <CheckCircle2 v-if="notice.tone === 'accent'" :size="16" /><AlertTriangle v-else :size="16" /><span>{{ notice.text }}</span>
        <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" @click="notice = null">{{ t('shops.dismiss') }}</button>
      </div>
      <section v-if="overview && !overview.cards.length" class="vg-card vg-empty">
        <span class="vg-empty__icon"><Building2 :size="26" /></span>
        <h3>{{ t('shops.emptyTitle') }}</h3>
        <p>{{ t('shops.emptyDesc') }}</p>
        <button type="button" class="vg-btn vg-btn--primary" @click="tab = 'accounts'">{{ t('shops.add') }}</button>
      </section>

      <template v-else-if="overview">
        <section class="shops-sum" data-testid="shops-totals">
          <div class="shops-sum__item shops-sum__item--lead">
            <span class="shops-sum__label"><Coins :size="20" class="shops-sum__icon" />{{ t('shops.total.todayGmv') }}</span>
            <strong class="shops-sum__value">{{ totalMoney(overview.total.todayGmv, false) }}</strong>
            <small>{{ t('shops.vsYesterday', { value: totalMoney(overview.total.yesterdayGmv) }) }}</small>
          </div>
          <div class="shops-sum__item">
            <span class="shops-sum__label"><ClipboardList :size="20" class="shops-sum__icon" />{{ t('shops.total.todayOrders') }}</span>
            <strong class="shops-sum__value">{{ fmtNumber(overview.total.todayOrders, locale) }}</strong>
          </div>
          <div class="shops-sum__item">
            <span class="shops-sum__label"><User :size="20" class="shops-sum__icon" />{{ t('shops.total.todayVisitors') }}</span>
            <strong class="shops-sum__value">{{ fmtNumber(overview.total.todayVisitors, locale) }}</strong>
          </div>
          <div class="shops-sum__item">
            <span class="shops-sum__label"><TrendingUp :size="20" class="shops-sum__icon" />{{ t('shops.total.gmv7') }}</span>
            <strong class="shops-sum__value">{{ totalMoney(overview.total.gmv7, false) }}</strong>
            <small v-if="change(overview.total.gmv7, overview.total.gmvPrev7) !== undefined" class="shops-chg" :class="trend(overview.total.gmv7, overview.total.gmvPrev7)">
              <ArrowUpRight v-if="trend(overview.total.gmv7, overview.total.gmvPrev7) === 'up'" :size="12" /><ArrowDownRight v-else-if="trend(overview.total.gmv7, overview.total.gmvPrev7) === 'down'" :size="12" />{{ fmtChange(change(overview.total.gmv7, overview.total.gmvPrev7)) }} <span>{{ t('shops.vsPrevPeriod') }}</span>
            </small>
          </div>
        </section>

        <RealProfitPanel :stamp="profitStamp" />

        <section class="shops-view__grid">
          <button v-for="card in overview.cards" :key="card.shop.shopKey" type="button" class="vg-card shop-biz" :data-testid="`shop-biz-${card.shop.shopKey}`" @click="router.push(`/shops/${encodeURIComponent(card.shop.shopKey)}`)">
            <header class="shop-biz__head">
              <span class="shop-biz__avatar">{{ (card.shop.name || '?').slice(0, 1).toUpperCase() }}</span>
              <span class="shop-biz__name">
                <strong class="vg-ellipsis">{{ card.shop.name }}</strong>
                <small v-if="isSyncing(card.shop.shopKey)" class="shop-biz__fresh is-syncing"><LoaderCircle :size="11" class="vg-spin" />{{ t('shops.syncingShop') }}</small>
                <small v-else class="shop-biz__fresh" :class="{ 'is-stale': freshness(card).stale }" :data-testid="`shop-fresh-${card.shop.shopKey}`"><span class="shop-biz__region">{{ card.shop.region }}</span>{{ freshness(card).text }}</small>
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
                <defs><linearGradient :id="`spark-${card.shop.shopKey}`" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--vg-accent)" stop-opacity="0.28" /><stop offset="1" stop-color="var(--vg-accent)" stop-opacity="0" /></linearGradient></defs>
                <path :d="`${sparkPath(card)} L100,32 L0,32 Z`" :fill="`url(#spark-${card.shop.shopKey})`" stroke="none" />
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
              <span v-for="(item, index) in notes(card).slice(0, 3)" :key="index" class="shop-biz__issue" :class="`is-${item.tone}`" :title="item.title || item.text">
                <i></i><span class="vg-ellipsis">{{ item.text }}</span>
                <span v-if="index === 2 && notes(card).length > 3" class="shop-biz__more" :title="notes(card).slice(3).map((rest) => rest.title || rest.text).join(LINE)">+{{ notes(card).length - 3 }}</span>
              </span>
            </footer>
          </button>
        </section>
        <p class="shops-view__note">{{ t('shops.dataNote') }}</p>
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
.shops-view__tabs { overflow-y: hidden; flex-shrink: 0; }
.shops-view__sync { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; }
.shops-view__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 16px; }
.shops-view__loading { display: flex; flex-direction: column; gap: 16px; }
.shops-view__note { font-size: 12px; line-height: 1.6; margin: 0; color: var(--theme-text-muted); }
.shops-view__notice > span { flex: 1; white-space: pre-line; }

/* 统计卡：全系统统一规范（变量见 design-system/theme-flat.css 的 --stat-*） */
.shops-sum { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
.shops-sum__item { --tone: var(--stat-c-green); display: flex; flex-direction: column; gap: 6px; min-width: 0; padding: 18px 20px; border: 1px solid var(--stat-border); border-radius: 12px; background: var(--stat-bg); box-shadow: var(--stat-shadow); color: var(--stat-text); }
.shops-sum__item:nth-child(1) { --tone: var(--stat-c-green); }
.shops-sum__item:nth-child(2) { --tone: var(--stat-c-violet); }
.shops-sum__item:nth-child(3) { --tone: var(--stat-c-violet); }
.shops-sum__item:nth-child(4) { --tone: var(--stat-c-green); }
.shops-sum__icon { flex: none; color: var(--tone); }
.shops-sum__label { display: flex; align-items: center; gap: 10px; font-size: 14px; font-weight: 500; color: var(--stat-muted); white-space: nowrap; }
.shops-sum__value { font-size: clamp(24px, 2vw, 32px); font-weight: 650; line-height: 1.2; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.shops-sum__item small { display: inline-flex; align-items: center; gap: 3px; font-size: 13px; color: var(--stat-muted); }
.shops-sum .shops-chg.up { color: var(--stat-up) !important; font-weight: 650; }
.shops-sum .shops-chg.down { color: var(--stat-down) !important; font-weight: 650; }
.shops-sum .shops-chg > span { margin-left: 4px; font-weight: 400; color: var(--stat-muted); }

.shops-chg { display: inline-flex; align-items: center; gap: 2px; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
.shops-chg > span { font-weight: 400; color: var(--theme-text-muted); margin-left: 2px; }
.shops-chg.up { color: var(--vg-green, #16a34a) !important; }
.shops-chg.down { color: var(--vg-red) !important; }
.shops-chg.flat { color: var(--theme-text-muted) !important; }

.shop-biz { display: flex; flex-direction: column; align-items: stretch; width: 100%; gap: 16px; padding: 18px 18px 0; text-align: left; font: inherit; color: inherit; cursor: pointer; overflow: hidden; transition: border-color .15s, box-shadow .15s, transform .15s; }
.shop-biz > * { align-self: stretch; }
.shop-biz:hover { border-color: color-mix(in srgb, var(--vg-accent) 45%, var(--theme-border)); box-shadow: 0 6px 24px rgba(0, 0, 0, .18); }
.shop-biz:hover .shop-biz__chevron { color: var(--km-brand-text); transform: translateX(2px); }
.shop-biz__head { display: flex; align-items: center; gap: 10px; min-width: 0; }
.shop-biz__avatar { width: 36px; height: 36px; border-radius: var(--km-radius-md); display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; font-size: 14px; font-weight: 600; background: var(--km-selected); color: var(--km-brand-text); }
.shop-biz__name { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.shop-biz__name strong { font-size: 16px; font-weight: 800; letter-spacing: .01em; }
.shop-biz__chevron { color: var(--theme-text-muted); transition: transform .15s, color .15s; flex-shrink: 0; }
.shop-biz__fresh { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--theme-text-muted); }
.shop-biz__fresh.is-stale { color: var(--vg-amber); }
.shop-biz__fresh.is-syncing { color: var(--km-brand-text); }
.shop-biz__region { padding: 0 5px; border-radius: 4px; border: 1px solid var(--theme-border); font-size: 12px; font-weight: 600; line-height: 15px; color: var(--theme-text-secondary); }
.shop-biz__main { display: grid; grid-template-columns: minmax(0, 1fr) minmax(120px, 42%); align-items: end; gap: 12px; }
.shop-biz__headline { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.shop-biz__label { font-size: 12px; color: var(--theme-text-muted); }
.shop-biz__gmv { font-size: 28px; font-weight: 800; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; line-height: 1.15; white-space: nowrap; }
.shop-biz__vs { font-size: 12px; color: var(--theme-text-muted); }
.shop-biz__spark { width: 100%; height: 44px; overflow: visible; }
.shop-biz__spark-line { fill: none; stroke: color-mix(in srgb, var(--km-chart-1) 70%, var(--km-muted)); stroke-width: 1.5; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
.shop-biz__facts { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); margin: 0; padding: 12px 0; border-top: 1px solid var(--theme-divider); }
.shop-biz__facts > div { min-width: 0; padding: 0 10px; border-left: 1px solid var(--theme-divider); }
.shop-biz__facts > div:first-child { padding-left: 0; border-left: 0; }
.shop-biz__facts dt { font-size: 12px; color: var(--theme-text-muted); white-space: nowrap; }
.shop-biz__facts dd { margin: 3px 0 0; display: flex; flex-direction: column; font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.shop-biz__facts dd.is-neg { color: var(--vg-red); }
.shop-biz__facts .shops-chg, .shop-biz__margin { font-size: 12px; }
.shop-biz__margin { font-weight: 500; color: var(--theme-text-muted); }
.shop-biz__margin.is-partial { color: var(--km-warning); }
.shop-biz__foot { display: flex; flex-direction: column; gap: 6px; margin: 0 -18px; padding: 10px 18px; border-top: 1px solid var(--theme-divider); background: color-mix(in srgb, var(--theme-panel-soft) 60%, transparent); }
.shop-biz__issue { flex: 1; display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 13px; color: var(--theme-text-secondary); }
.shop-biz__issue > .vg-ellipsis { flex: 1; min-width: 0; }
.shop-biz__issue i { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; background: var(--vg-green, #16a34a); }
.shop-biz__issue.is-warn i { background: var(--vg-amber); }
.shop-biz__issue.is-danger i { background: var(--vg-red); }
.shop-biz__issue.is-danger { color: var(--theme-text); }
.shop-biz__more { flex-shrink: 0; padding: 1px 7px; border-radius: 8px; border: 1px solid var(--theme-border); font-size: 12px; color: var(--theme-text-muted); }
@media (max-width: 960px) {
  .shops-sum { grid-template-columns: 1fr 1fr; }
}
</style>
