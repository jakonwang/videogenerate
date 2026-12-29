<script setup lang="ts">
/** 经营数据 → 直播：全部直播（达人和自己各卖了多少、今天该推哪几款、有什么不对劲）/ 自己的直播号（每一场、时段、按款号，原来在「店铺」里）。 */
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { AlertTriangle, ChevronRight, Radio, RefreshCcw } from 'lucide-vue-next'
import type { LiveBoard, LiveBoardAdvice, LiveBoardAlert, LiveBoardClue, LiveBoardStyle } from '../../../../shared/liveBoard'
import { usePageLoader } from '@/lib/pageCache'
import { can, canOpen } from '@/lib/teamAccess'
import KmPageHead from '../components/km/KmPageHead.vue'
import UiSkeleton from '../components/UiSkeleton.vue'
import LiveSessionsPanel from './shops/LiveSessionsPanel.vue'
import { change, fmtChange, fmtMoneyIn, fmtNumber, fmtPercent } from './shops/shopFormat'

const TOP = 8
const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const { loading, run } = usePageLoader()
/** 两块内容各看各的权限：成员可能只有一块；直播账号的登录在电脑上，网页版没有 */
const canAll = can('tiktokGmvMax.getLiveBoard')
const canAccounts = Boolean(window.api.liveAccounts) && can('liveAccounts.overview')
type View = 'all' | 'accounts'
const viewOf = (value: unknown): View => (canAccounts && (value === 'accounts' || !canAll) ? 'accounts' : 'all')
const view = ref<View>(viewOf(route.query.view))
function show(next: View) {
  view.value = next
  void router.replace({ query: next === 'accounts' ? { view: next } : {} })
}
watch(() => [route.path, route.query.view], ([path, value]) => { if (path === '/insights-live') view.value = viewOf(value) })
const days = ref<7 | 30>(7)
const board = shallowRef<LiveBoard | null>(null)
const ready = ref(false)
const error = ref('')
const allRooms = ref(false)
const allStyles = ref(false)
const allAlerts = ref(false)

async function load() {
  try {
    if (!await run(`insights:live:${days.value}`, () => window.api.tiktokGmvMax.getLiveBoard({ days: days.value }), (value) => { board.value = value; ready.value = true })) return
    error.value = ''
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}
watch([view, days], ([next]) => { if (next === 'all') void load() }, { immediate: true })

const money = (value: number) => fmtMoneyIn(value, locale.value, board.value?.currency, true)
const percent = (value: number | null) => (value === null ? t('liveBoard.unclear') : fmtPercent(value, locale.value))
const roi = (value: number | null | undefined) => (typeof value === 'number' ? value.toFixed(2) : t('liveBoard.unknown'))
const versus = (now: number, before: number | null) => (before ? t('liveBoard.versus', { days: days.value, change: fmtChange(change(now, before)) }) : '')

const cards = computed(() => {
  const data = board.value
  if (!data) return []
  return [
    { key: 'creator', value: money(data.creator.gmv), note: [t('liveBoard.units', { count: fmtNumber(data.creator.units ?? 0, locale.value) }), versus(data.creator.gmv, data.creator.prevGmv)] },
    { key: 'own', value: money(data.own.gmv), note: [versus(data.own.gmv, data.own.prevGmv)] },
    { key: 'cancel', value: data.creator.cancelRate === null ? t('liveBoard.unknown') : fmtPercent(data.creator.cancelRate, locale.value), note: [t('liveBoard.ownCancel')] },
    { key: 'ads', value: money(data.ads.spend), note: [`ROI ${roi(data.ads.roi)}`, versus(data.ads.spend, data.ads.prevSpend)] },
  ].map((card) => ({ ...card, note: card.note.filter(Boolean).join(' · ') }))
})
const rooms = computed(() => (allRooms.value ? board.value?.rooms : board.value?.rooms.slice(0, TOP)) ?? [])
const styles = computed(() => (allStyles.value ? board.value?.styles : board.value?.styles.slice(0, TOP)) ?? [])
const alerts = computed(() => (allAlerts.value ? board.value?.alerts : board.value?.alerts.slice(0, 3)) ?? [])
const TONE: Record<LiveBoardAdvice, string> = { push: 'success', unknownProfit: 'neutral', noStock: 'warning', cancelHigh: 'warning', noProfit: 'danger', few: 'neutral', watch: 'neutral' }

/** 看到问题直接去处理：缺货看这款的商品，没填进价去「店铺」的真实盈利里填 */
const canGoods = Boolean(window.api.storeProducts) && canOpen('/launch')
const canCost = can('sellerInventory.getRealProfit') && canOpen('/shops')
function fixLink(item: LiveBoardStyle) {
  if (item.advice === 'noStock' && item.code && canGoods) return { path: '/launch', query: { q: item.code } }
  if (item.advice === 'unknownProfit' && canCost) return { path: '/shops', query: { focus: 'profit' } }
  return null
}

/** 取消集中在哪；看不出就说看不出 */
function clueText(clue: LiveBoardClue | null) {
  if (!clue) return t('liveBoard.clue.none')
  return t(`liveBoard.clue.${clue.kind}`, { name: clue.kind === 'day' ? clue.name.slice(5) : clue.kind === 'creator' ? `@${clue.name}` : clue.name, rate: fmtPercent(clue.rate, locale.value, 0), rest: fmtPercent(clue.rest, locale.value, 0) })
}
function alertText(item: LiveBoardAlert) {
  if (item.kind === 'silent') return t('liveBoard.alert.silent', { creator: `@${item.creator}`, shop: item.shop, days: item.days, money: money(item.money) })
  return t(item.before === null ? 'liveBoard.alert.cancelNew' : 'liveBoard.alert.cancel', {
    style: item.style, shop: item.shop, source: t(`liveBoard.source.${item.source}`), cancelled: item.cancelled, orders: item.orders,
    rate: fmtPercent(item.rate, locale.value, 0), before: item.before === null ? '' : fmtPercent(item.before, locale.value, 0),
  })
}
</script>

<template>
  <main class="vg-scope vg-page lb" data-testid="live-board">
    <KmPageHead :icon="Radio" :title="t('liveBoard.title')" :desc="view === 'all' && board ? t('liveBoard.range', { from: board.from, to: board.through }) : undefined">
      <div v-if="view === 'all'" class="vg-seg">
        <button v-for="value in ([7, 30] as const)" :key="value" type="button" class="vg-seg__btn" :class="{ 'is-active': days === value }" :data-testid="`live-board-${value}`" @click="days = value">{{ t('liveBoard.days', { count: value }) }}</button>
      </div>
      <button v-if="view === 'all'" type="button" class="vg-btn km-icon-btn" :disabled="loading" :title="t('liveBoard.refresh')" :aria-label="t('liveBoard.refresh')" @click="load"><RefreshCcw :size="15" :class="{ 'vg-spin': loading }" /></button>
    </KmPageHead>

    <div v-if="canAccounts" class="lb__views">
      <div v-if="canAll" class="vg-seg vg-seg--sm">
        <button v-for="item in (['all', 'accounts'] as const)" :key="item" type="button" class="vg-seg__btn" :class="{ 'is-active': view === item }" :data-testid="`live-view-${item}`" @click="show(item)">{{ t(`liveBoard.view.${item}`) }}</button>
      </div>
      <small>{{ t(`liveBoard.viewNote.${view}`) }}</small>
    </div>

    <LiveSessionsPanel v-if="view === 'accounts'" @accounts="router.push('/shops/accounts')" />
    <template v-else>
    <div v-if="error" class="vg-notice vg-notice--danger">{{ error }}</div>
    <template v-if="!ready && !error">
      <UiSkeleton variant="kpis" :count="4" />
      <UiSkeleton variant="list" :count="6" />
    </template>

    <div v-else-if="ready && !board" class="vg-empty">
      <span class="vg-empty__icon"><Radio :size="26" /></span>
      <h3>{{ t('liveBoard.empty') }}</h3>
      <RouterLink class="vg-btn vg-btn--sm vg-btn--primary" to="/plugins/tiktok-creator-hub">{{ t('liveBoard.goSync') }}</RouterLink>
    </div>

    <template v-else-if="board">
      <section class="lb__cards">
        <div v-for="card in cards" :key="card.key" class="km-metric" :data-testid="`live-board-card-${card.key}`">
          <span class="km-metric__label" :title="card.key === 'creator' || card.key === 'own' ? t('liveBoard.gmvHint') : undefined">{{ t(`liveBoard.card.${card.key}`) }}</span>
          <strong class="km-metric__value">{{ card.value }}</strong>
          <span class="km-metric__cmp">{{ card.note }}</span>
        </div>
      </section>

      <section v-if="alerts.length" class="vg-card" data-testid="live-board-alerts">
        <h2 class="vg-section-title"><AlertTriangle :size="16" /> {{ t('liveBoard.alerts') }}</h2>
        <ul class="lb__alerts">
          <li v-for="item in alerts" :key="item.key"><span class="km-tag warning">{{ t(`liveBoard.kind.${item.kind}`) }}</span><div><span :title="alertText(item)">{{ alertText(item) }}</span><small v-if="item.kind === 'cancel'">{{ clueText(item.clue) }}</small></div></li>
        </ul>
        <button v-if="board.alerts.length > 3" type="button" class="vg-link" @click="allAlerts = !allAlerts">{{ allAlerts ? t('liveBoard.less') : t('liveBoard.all', { count: board.alerts.length }) }}</button>
      </section>

      <section class="lb__block" data-testid="live-board-styles">
        <h2 class="vg-section-title">{{ t('liveBoard.styles') }} <small>{{ t('liveBoard.stylesNote') }}</small></h2>
        <div class="vg-table-wrap">
          <table class="vg-table">
            <thead><tr>
              <th>{{ t('liveBoard.col.style') }}</th><th>{{ t('liveBoard.col.advice') }}</th><th class="num">{{ t('liveBoard.col.gmv') }}</th><th class="num">{{ t('liveBoard.col.units') }}</th>
              <th class="num">{{ t('liveBoard.col.cancel') }}</th><th class="num">{{ t('liveBoard.col.stock') }}</th><th class="num" :title="t('liveBoard.marginHint')">{{ t('liveBoard.col.margin') }}</th>
            </tr></thead>
            <tbody>
              <tr v-for="item in styles" :key="item.key">
                <td><div class="lb__style"><img v-if="item.image" :src="item.image" alt="" loading="lazy" /><span v-else class="lb__noimg" /><div><b v-if="item.code">{{ item.code }}</b><span :title="item.name">{{ item.name }}</span></div></div></td>
                <td>
                  <RouterLink v-if="fixLink(item)" class="km-tag lb__fix" :class="TONE[item.advice]" :to="fixLink(item)!" :title="t(`liveBoard.fix.${item.advice}`)" :data-testid="`live-fix-${item.advice}`">{{ t(`liveBoard.advice.${item.advice}`) }}<ChevronRight :size="12" /></RouterLink>
                  <span v-else class="km-tag" :class="TONE[item.advice]">{{ t(`liveBoard.advice.${item.advice}`) }}</span>
                </td>
                <td class="num">{{ money(item.gmv) }}</td>
                <td class="num">{{ fmtNumber(item.units, locale) }}</td>
                <td class="num">{{ percent(item.cancelRate) }}<small v-if="item.clue" class="lb__clue" :title="clueText(item.clue)">{{ clueText(item.clue) }}</small></td>
                <td class="num">{{ item.stock === null ? t('liveBoard.unknown') : fmtNumber(item.stock, locale) }}</td>
                <td class="num">{{ item.margin === null ? t('liveBoard.unknown') : fmtPercent(item.margin, locale, 0) }}</td>
              </tr>
              <tr v-if="!styles.length"><td colspan="7" class="center">{{ t('liveBoard.none') }}</td></tr>
            </tbody>
          </table>
        </div>
        <button v-if="board.styles.length > TOP" type="button" class="vg-link" @click="allStyles = !allStyles">{{ allStyles ? t('liveBoard.less') : t('liveBoard.all', { count: board.styles.length }) }}</button>
      </section>

      <section class="lb__block" data-testid="live-board-rooms">
        <h2 class="vg-section-title">{{ t('liveBoard.rooms') }}</h2>
        <div class="vg-table-wrap">
          <table class="vg-table vg-table--compact">
            <thead><tr>
              <th>{{ t('liveBoard.col.room') }}</th><th>{{ t('liveBoard.col.shop') }}</th><th class="num">{{ t('liveBoard.col.gmv') }}</th><th class="num">{{ t('liveBoard.col.orders') }}</th>
              <th class="num">{{ t('liveBoard.col.cancel') }}</th><th>{{ t('liveBoard.col.top') }}</th><th class="num">{{ t('liveBoard.col.spend') }}</th><th class="num">ROI</th><th class="num">{{ t('liveBoard.col.last') }}</th>
            </tr></thead>
            <tbody>
              <tr v-for="item in rooms" :key="item.key">
                <td><div class="lb__room"><span class="km-tag" :class="item.kind === 'own' ? 'info' : 'neutral'">{{ t(`liveBoard.who.${item.kind}`) }}</span><b :title="item.name">{{ item.kind === 'creator' ? `@${item.name}` : item.name }}</b></div></td>
                <td>{{ item.shop }}</td>
                <td class="num">{{ money(item.gmv) }}</td>
                <td class="num">{{ fmtNumber(item.orders, locale) }}</td>
                <td class="num">{{ percent(item.cancelRate) }}</td>
                <td><span class="lb__top" :title="item.topStyle">{{ item.topStyle || t('liveBoard.unclear') }}</span></td>
                <td class="num">{{ item.adSpend === undefined ? '—' : money(item.adSpend) }}</td>
                <td class="num">{{ item.adSpend === undefined ? '—' : roi(item.adRoi) }}</td>
                <td class="num">{{ item.lastDay.slice(5) || '—' }}</td>
              </tr>
              <tr v-if="!rooms.length"><td colspan="9" class="center">{{ t('liveBoard.none') }}</td></tr>
            </tbody>
          </table>
        </div>
        <button v-if="board.rooms.length > TOP" type="button" class="vg-link" @click="allRooms = !allRooms">{{ allRooms ? t('liveBoard.less') : t('liveBoard.all', { count: board.rooms.length }) }}</button>
      </section>
    </template>
    </template>
  </main>
</template>

<style scoped>
.lb__cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
.lb__views { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.lb__views small { color: var(--km-muted); font-size: 12px; }
.lb__fix { display: inline-flex; align-items: center; gap: 2px; text-decoration: none; }
.lb__fix:hover { text-decoration: underline; }
.lb__block { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.lb__block > .vg-link, .vg-card > .vg-link { align-self: flex-start; }
.lb__alerts { display: flex; flex-direction: column; gap: 10px; margin: 12px 0; padding: 0; list-style: none; }
.lb__alerts li { display: flex; align-items: center; gap: 10px; min-width: 0; color: var(--km-body); font-size: 13px; }
.lb__alerts li > div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.lb__alerts li > div > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lb__alerts small, .lb__clue { color: var(--km-muted); font-size: var(--km-size-caption); }
.lb__clue { display: block; max-width: 220px; margin-left: auto; line-height: 1.4; white-space: normal; overflow-wrap: anywhere; }
.lb__style { display: flex; align-items: center; gap: 10px; min-width: 0; }
.lb__style img, .lb__noimg { width: 40px; height: 40px; flex: none; border-radius: var(--km-radius-sm); object-fit: cover; background: var(--km-raised); }
.lb__style div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.lb__style b, .lb__room b { color: var(--km-text); font-weight: 600; }
.lb__style span, .lb__top { display: block; max-width: 300px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lb__style div span { color: var(--km-muted); font-size: 12px; }
.lb__room { display: flex; align-items: center; gap: 8px; }
.lb__top { max-width: 200px; }
</style>
