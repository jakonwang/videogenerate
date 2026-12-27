<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { AlertCircle, ChevronDown, Clapperboard, Gem, Info, PauseCircle } from 'lucide-vue-next'
import { AI_SPEND_USES, CREDITS_PER_YUAN, type AiSpendSummary } from '../../../../../shared/aiSpend'
import type { SpendRange } from '../../../../../shared/spendLedger'
import { useSpendText } from './spendText'
import ManagerStockReview from './ManagerStockReview.vue'
import { imgSrc } from './useAiManager'
import { plainReason, useStockPanel } from './useStockPanel'
import type { useAiManager } from './useAiManager'

/** 总览 · 今天出片：做到第几条；停下来时说清原因；展开看每款 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const router = useRouter()
const route = useRoute()
const { state } = props.manager
const view = computed(() => (state.value?.settings.production?.enabled ? state.value.production : undefined))
/** 先挑图再拍：开着才有图库这几列；旧版电脑、网页没有就和以前一样 */
const pickFirst = computed(() => state.value?.settings.production?.pickFirst === true)
const stock = useStockPanel(() => pickFirst.value)
const { busy: stockBusy } = stock
/** 网页上电脑不在线时回来的是空的、enabled 是 false：不当成「没有要看的」 */
const stockPanel = computed(() => (stock.panel.value?.enabled ? stock.panel.value : null))
/** 重新打开会接着花点数画图，只能在电脑上点 */
const locked = !/Electron/i.test(navigator.userAgent)
/** 每天出片关着、也没有要看的，就不占地方 */
const showLook = computed(() => Boolean(pickFirst.value && stockPanel.value && (view.value || stockPanel.value.waiting.length)))
const rows = computed(() => {
  const all = view.value?.rows || []
  const stocks = new Map((stockPanel.value?.rows || []).map((row) => [row.productId, row]))
  const known = new Set(all.map((row) => row.productId))
  const list = all.map((row) => ({ ...row, stock: stocks.get(row.productId) }))
  // 图库里有、今天没排上的（多半是停了的）也要看得到
  for (const item of stocks.values()) if (!known.has(item.productId)) list.push({ productId: item.productId, name: item.name, imageUrl: item.imageUrl, target: item.target, started: 0, taken: 0, done: 0, failed: 0, stock: item })
  return list
    .filter((row) => row.target > 0 || row.started > 0 || row.failed > 0 || row.needSize || (row.stock && (row.stock.stopped || row.stock.why || row.stock.waiting || row.stock.ready || row.stock.drawing || row.stock.drawn)))
    .sort((a, b) => Number(Boolean(b.stock?.stopped)) - Number(Boolean(a.stock?.stopped)))
})
const stopped = computed(() => rows.value.filter((row) => row.stock?.stopped).length)
const restartFailed = ref<{ id: string; reason: string } | null>(null)
async function restart(id: string) {
  restartFailed.value = null
  try { await stock.restart(id) } catch (cause) { restartFailed.value = { id, reason: plainReason(cause) } }
}
/** 款图打不开就放个图标 */
const badThumb = ref(new Set<string>())
/** 发出去、花够钱看得出好坏的 */
const results = computed(() => (view.value?.results || []).slice(0, 12))
/** 还有能做的款；一款都不能做、也没开始过，就直说 */
const open = computed(() => (view.value?.rows || []).some((row) => !row.skip))
const none = computed(() => Boolean(view.value && !view.value.started && !open.value))
const finished = computed(() => Boolean(view.value && view.value.target > 0 && !view.value.running && (view.value.done >= view.value.target)))
const hold = computed(() => (finished.value ? undefined : view.value?.hold))
/** 进度条只在进行中显示：做完了，或停下来手上也没有在做的，就不放 */
const moving = computed(() => Boolean(view.value && view.value.target > 0 && !finished.value && (view.value.running > 0 || (!hold.value && open.value))))
const percent = computed(() => (view.value?.target ? Math.min(100, Math.round((view.value.done / view.value.target) * 100)) : 0))
const line = computed(() => {
  const now = view.value!
  if (none.value) return t('aiManager.production.todayNone')
  const parts = [t('aiManager.production.today', { done: now.done, target: now.target })]
  parts.push(t('aiManager.production.todayStarted', { count: now.started }))
  if (finished.value) parts.push(t('aiManager.production.todayFinished'))
  else if (now.running) parts.push(t('aiManager.production.todayRunning', { count: now.running }))
  if (now.failed) parts.push(t('aiManager.production.todayFailed', { count: now.failed }))
  if (now.publishCapacity) parts.push(t('aiManager.production.todayCan', { count: now.publishCapacity }))
  return parts.join(t('aiManager.production.comma'))
})
const resumeText = computed(() => {
  const at = hold.value?.resumeAt
  if (!at) return ''
  const date = new Date(at)
  const sameDay = date.toDateString() === new Date().toDateString()
  return t('aiManager.production.resumeAt', { time: date.toLocaleString([], { ...(sameDay ? {} : { month: 'numeric', day: 'numeric' }), hour: '2-digit', minute: '2-digit' }) })
})

/** 出图和对话花了多少；旧版电脑没有这个接口、读不到时不显示 */
const spend = shallowRef<AiSpendSummary | null>(null)
const spentToday = shallowRef<SpendRange>()
const { money, total } = useSpendText()
let spendAt = 0
watch(view, async (now) => {
  if (!now || Date.now() - spendAt < 60_000) return
  spendAt = Date.now()
  spend.value = (await window.api.contentHub.aiManagerSpend?.().catch(() => null)) ?? null
  // 有账本的写全部花费（带做视频的），点开看明细
  spentToday.value = spend.value ? (await window.api.contentHub.aiManagerSpendLedger?.().catch(() => null))?.ranges.today : undefined
}, { immediate: true })
const num = (value: number) => Math.round(value).toLocaleString()
const yuan = (credits: number) => (credits / CREDITS_PER_YUAN).toFixed(2)
const spendLine = computed(() => {
  if (!spend.value) return ''
  if (spentToday.value) {
    const { total: sum, perGood, good } = spentToday.value
    return [t('aiManager.ledger.todayLine', { money: total(sum) }), ...(perGood === undefined ? [] : [t('aiManager.ledger.perGood', { money: money(perGood), count: good })])].join(t('aiManager.production.comma'))
  }
  const { since, today } = spend.value
  if (!since) return t('aiManager.production.spend.none')
  const priced = AI_SPEND_USES.reduce((sum, use) => sum + today.uses[use].count, 0) - today.unpriced
  // 只有不知道价钱的，不能写成花了 0
  if (!priced) return today.unpriced ? t('aiManager.production.spend.unpriced', { count: today.unpriced }) : t('aiManager.production.spend.zero')
  const parts = [t('aiManager.production.spend.today', { credits: num(today.credits), yuan: yuan(today.credits) })]
  if (today.perClip !== undefined) parts.push(t('aiManager.production.spend.perClip', { credits: num(today.perClip) }))
  if (new Date(since).toDateString() === new Date().toDateString()) parts.push(t('aiManager.production.spend.since', { time: new Date(since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }))
  return parts.join(t('aiManager.production.comma'))
})
const spendRows = computed(() => (spend.value?.since ? AI_SPEND_USES.map((use) => ({ use, today: spend.value!.today.uses[use], week: spend.value!.week.uses[use] })) : []))
</script>

<template>
  <ManagerStockReview v-if="showLook" :stock="stock" />
  <details v-if="view" class="vg-card aim-today" data-testid="ai-manager-production-today">
    <summary>
      <Clapperboard :size="16" />
      <b data-testid="ai-manager-production-line">{{ line }}</b>
      <span v-if="moving" class="vg-progress" role="progressbar" :aria-valuenow="percent" aria-valuemin="0" aria-valuemax="100" data-testid="ai-manager-production-progress"><span class="vg-progress__bar"><i class="vg-progress__fill" :style="{ width: `${percent}%` }"></i></span></span>
      <button v-if="spendLine && spentToday" type="button" class="vg-link aim-today__spend" data-testid="ai-manager-production-spend" @click.prevent="router.replace({ query: { ...route.query, tab: 'spend' } })">{{ spendLine }}</button>
      <span v-else-if="spendLine" class="aim-today__spend" data-testid="ai-manager-production-spend">{{ spendLine }}</span>
      <span v-if="rows.length || results.length || spendRows.length" class="aim-today__more">{{ t('aiManager.production.byProduct') }} <ChevronDown :size="14" /></span>
      <span v-if="hold" class="aim-today__hold" data-testid="ai-manager-production-hold">
        <PauseCircle :size="14" /><span>{{ hold.reason }}<template v-if="resumeText"> · {{ resumeText }}</template></span>
        <button v-if="view.toReview && (hold.kind === 'review_backlog' || hold.kind === 'publish_backlog')" type="button" class="vg-btn vg-btn--sm" @click.prevent="router.push('/inbox')">{{ t('aiManager.production.goReview') }}</button>
      </span>
      <span v-if="stockPanel?.note" class="aim-today__note" data-testid="ai-manager-stock-note"><Info :size="14" /><span>{{ stockPanel.note }}</span></span>
      <span v-if="stopped" class="aim-today__hold" data-testid="ai-manager-stock-stopped"><PauseCircle :size="14" /><span>{{ t('aiManager.stock.stoppedCount', { count: stopped }) }}</span></span>
    </summary>
    <div v-if="rows.length || results.length || spendRows.length" class="aim-today__table">
      <table v-if="spend && spendRows.length" class="vg-table vg-table--compact" data-testid="ai-manager-production-spend-uses">
        <thead><tr><th>{{ t('aiManager.production.spend.title') }}</th><th class="aim-today__sold">{{ t('aiManager.production.spend.colToday') }}</th><th class="aim-today__sold">{{ t('aiManager.production.spend.colWeek') }}</th></tr></thead>
        <tbody>
          <tr v-for="row in spendRows" :key="row.use">
            <td>{{ t(`aiManager.production.spend.uses.${row.use}`) }}</td>
            <td v-for="(part, index) in [row.today, row.week]" :key="index" class="aim-today__sold">{{ num(part.credits) }}<small>{{ t('aiManager.production.spend.times', { count: num(part.count) }) }}</small></td>
          </tr>
          <tr>
            <td>{{ t('aiManager.production.spend.total') }}<small>{{ t('aiManager.production.spend.note') }}</small></td>
            <td v-for="(part, index) in [spend.today, spend.week]" :key="index" class="aim-today__sold">{{ num(part.credits) }}<small>{{ t('aiManager.production.spend.yuan', { yuan: yuan(part.credits) }) }}</small><small v-if="part.perClip !== undefined">{{ t('aiManager.production.spend.perClip', { credits: num(part.perClip) }) }}</small><small v-if="part.unpriced">{{ t('aiManager.production.spend.unpriced', { count: num(part.unpriced) }) }}</small><small v-if="part.own">{{ t('aiManager.production.spend.own', { count: num(part.own) }) }}</small></td>
          </tr>
        </tbody>
      </table>
      <table v-if="rows.length" class="vg-table vg-table--compact" :class="{ 'aim-today__stock': stockPanel }" data-testid="ai-manager-production-rows">
        <thead><tr><th>{{ t('aiManager.production.col.product') }}</th><th class="num">{{ t('aiManager.production.col.target') }}</th><template v-if="stockPanel"><th class="num">{{ t('aiManager.stock.colReady') }}</th><th class="num">{{ t('aiManager.stock.colWaiting') }}</th><th class="num">{{ t('aiManager.stock.colWeek') }}</th></template><th class="num">{{ t('aiManager.production.col.started') }}</th><th class="num">{{ t('aiManager.production.col.done') }}</th><th class="num">{{ t('aiManager.production.col.failed') }}</th></tr></thead>
        <tbody>
          <tr v-for="row in rows" :key="row.productId">
            <td><div class="aim-today__item"><span v-if="stockPanel" class="aim-thumb"><img v-if="row.imageUrl && !badThumb.has(row.imageUrl)" :src="imgSrc(row.imageUrl)" alt="" loading="lazy" @error="badThumb.add(row.imageUrl)" /><Gem v-else :size="16" /></span><div><span class="aim-today__name" :title="row.name">{{ row.name || row.productId }}</span><small v-if="row.stock?.drawing && !row.stock.stopped">{{ t('aiManager.stock.drawing') }}</small><small v-if="row.stock?.stopped" class="aim-today__stop" :data-testid="`ai-manager-stock-stop-${row.productId}`"><span>{{ t('aiManager.stock.stopped', { reason: row.stock.stopped }) }}</span><span v-if="locked">{{ t('aiManager.production.desktopOnly') }}</span><button v-else type="button" class="vg-btn vg-btn--xs" :disabled="Boolean(stockBusy)" v-need="'contentHub.aiManagerStockRestart'" :data-testid="`ai-manager-stock-restart-${row.productId}`" @click="restart(row.productId)">{{ t('aiManager.stock.restart') }}</button></small><small v-else-if="row.stock?.why" :data-testid="`ai-manager-stock-why-${row.productId}`">{{ row.stock.why }}</small><small v-if="restartFailed?.id === row.productId" class="is-bad" role="alert"><AlertCircle :size="12" /> {{ t('aiManager.stock.restartFailed') }}<template v-if="restartFailed.reason"> {{ restartFailed.reason }}</template></small><small v-if="row.skip && row.skip !== 'need_size' && !(row.skip === 'no_reference' && row.stock?.why)">{{ t(`aiManager.production.skip.${row.skip}`) }}</small><small v-else-if="row.photoSmall">{{ t('aiManager.production.photoSmall') }}</small><small v-if="row.needSize"><button type="button" class="vg-link" data-testid="ai-manager-production-need-size" @click="router.push(`/products/${row.productId}?fill=size`)">{{ t('aiManager.production.needSize') }}</button></small></div></div></td>
            <td class="num" :data-label="t('aiManager.production.col.target')">{{ row.target }}</td><template v-if="stockPanel"><td class="num" :data-label="t('aiManager.stock.colReady')">{{ row.stock ? row.stock.ready : '—' }}</td><td class="num" :data-label="t('aiManager.stock.colWaiting')">{{ row.stock ? row.stock.waiting : '—' }}</td><td class="num aim-today__week" :data-label="t('aiManager.stock.colWeek')"><template v-if="row.stock?.drawn">{{ t('aiManager.stock.passed', { count: row.stock.passed }) }}<small>{{ t('aiManager.stock.drawn', { count: row.stock.drawn }) }}</small></template><template v-else>—</template></td></template><td class="num" :data-label="t('aiManager.production.col.started')">{{ row.started }}</td><td class="num" :data-label="t('aiManager.production.col.done')">{{ row.done }}</td><td class="num" :class="{ 'is-bad': row.failed }" :data-label="t('aiManager.production.col.failed')">{{ row.failed }}</td>
          </tr>
        </tbody>
      </table>
      <table v-if="results.length" class="vg-table vg-table--compact" data-testid="ai-manager-production-results">
        <thead><tr><th>{{ t('aiManager.production.results') }}</th><th></th><th></th></tr></thead>
        <tbody>
          <tr v-for="item in results" :key="`${item.dim}|${item.key}`">
            <td>{{ item.label }}<small>{{ t(`aiManager.production.dims.${item.dim}`) }}</small></td>
            <td class="aim-today__sold">{{ t('aiManager.production.resultLine', { orders: item.orders, roi: item.roi }) }}</td>
            <td><span class="vg-pill" :class="item.verdict === 'good' ? 'vg-pill--green' : 'vg-pill--amber'">{{ t(`aiManager.production.${item.verdict}`) }}</span></td>
          </tr>
        </tbody>
      </table>
    </div>
  </details>
</template>

<style scoped>
.aim-today { padding: 0; }
.aim-today summary { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; padding: 12px 16px; font-size: 13px; color: var(--km-body); list-style: none; cursor: pointer; }
.aim-today summary::-webkit-details-marker { display: none; }
.aim-today summary > svg { flex: none; color: var(--km-brand-text); }
.aim-today summary b { font-weight: 600; color: var(--km-text); font-variant-numeric: tabular-nums; }
.aim-today .vg-progress { flex: 1; max-width: 320px; }
.aim-today .vg-progress > .vg-progress__bar { width: auto; }
.aim-today__spend { font-size: 12px; color: var(--km-muted); font-variant-numeric: tabular-nums; }
.aim-today__more { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; font-size: 12px; color: var(--km-muted); }
.aim-today__more svg { transition: transform var(--km-fast) var(--km-ease); }
.aim-today[open] .aim-today__more svg { transform: rotate(180deg); }
.aim-today__hold { display: flex; flex-basis: 100%; align-items: center; gap: 8px; color: var(--km-warning); }
.aim-today__hold svg { flex: none; }
.aim-today__hold span { min-width: 0; overflow-wrap: anywhere; }
.aim-today__table { max-height: 360px; overflow: auto; border-top: 1px solid var(--km-line); }
.aim-today__table :is(th, td):first-child { padding-left: 16px; }
.aim-today__table :is(th, td):last-child { padding-right: 16px; }
.aim-today__table td small { display: block; font-size: 12px; color: var(--km-muted); }
.aim-today__table .num { width: 88px; }
.aim-today__sold { text-align: right; font-variant-numeric: tabular-nums; }
.aim-today__table .is-bad { color: var(--km-danger); }
.aim-today__note { display: flex; flex-basis: 100%; align-items: center; gap: 8px; }
.aim-today__note svg { flex: none; }
.aim-today__note span { min-width: 0; overflow-wrap: anywhere; }
.aim-today__item { display: flex; align-items: center; gap: 10px; min-width: 0; }
.aim-today__item > div { min-width: 0; }
.aim-today__name { display: -webkit-box; overflow: hidden; overflow-wrap: anywhere; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.aim-today__table td .aim-today__stop { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; color: var(--km-warning); }
.aim-today__table .aim-today__week { width: 112px; white-space: nowrap; }
@media (max-width: 1100px) {
  .aim-today__stock :is(th, td) { padding-inline: 8px; }
  .aim-today__stock .num { width: 68px; }
  .aim-today__stock th { white-space: normal; }
}
/* 很窄时一款一块：名字一行，数字带上名称排在下面 */
@media (max-width: 860px) {
  .aim-today__stock, .aim-today__stock tbody { display: block; }
  .aim-today__stock thead { display: none; }
  .aim-today__stock tr { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 8px 12px; padding: 12px 16px; border-bottom: 1px solid var(--km-line); }
  .aim-today__stock tr:last-child { border-bottom: 0; }
  .aim-today__stock tr > td, .aim-today__stock tr > td.num { display: block; width: auto; height: auto; padding: 0; border: 0; text-align: left; white-space: normal; }
  .aim-today__table .aim-today__stock tr > td { padding: 0; }
  .aim-today__stock tr > td:first-child { grid-column: 1 / -1; }
  .aim-today__stock td[data-label]::before { content: attr(data-label); display: block; font-size: 12px; color: var(--km-muted); }
}
</style>
