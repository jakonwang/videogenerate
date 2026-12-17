<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, ArrowDown, ArrowUp, BarChart3, ChartColumn, ChevronRight, Clapperboard, Crown, FileImage, Flame, Lightbulb, LoaderCircle, PackageSearch, PieChart, Radio, RefreshCcw, Search, ShoppingBag, ShoppingCart, Store, Tag, TrendingDown, Truck } from 'lucide-vue-next'
import { STYLE_ACTIONS, type StyleAction, type StyleActionKind, type StyleBoard, type StyleRow } from '../../../../../shared/styleBoard'
import { formatMoney } from '../product-research/productResearchUtils'
import { usePageLoader } from '@/lib/pageCache'
import { fmtNumber, fmtPercent } from './shopFormat'
import StyleBoardDrawer from './StyleBoardDrawer.vue'

/**
 * 商品分析 → 按款号：店铺、商品卡、直播、广告合在一起，先告诉你每个款该做什么。
 * 版式跟「经营数据」一个色调：彩色指标卡 → 成交额排行 / 表现分布 / 经营建议 → 明细表。
 * 只展示现有数据算得准的内容（30 天合计、近 7 天对比前 7 天），不做按天走势。
 */
const { t, locale } = useI18n()
const PAGE = 30
const data = shallowRef<StyleBoard | null>(null)
const { loading, run } = usePageLoader()
const error = ref('')
/** 按动作筛（经营建议、下一步）；'all' = 有事要做，'' = 不按动作筛 */
const filter = ref<StyleActionKind | 'all' | ''>('')
type Tier = 'hot' | 'moving' | 'potential' | 'slow'
const TIERS: Tier[] = ['hot', 'moving', 'potential', 'slow']
const TIER_COLORS: Record<Tier, string> = { hot: '#14b8a6', moving: '#3b82f6', potential: '#8b5cf6', slow: '#64748b' }
const tier = ref<Tier | ''>('')
/** 爆款：商品库已标；动销：近 7 天有成交；潜力：近 30 天有成交；其余算滞销 */
const tierOf = (item: StyleRow): Tier => (item.hotType ? 'hot' : item.units7 > 0 ? 'moving' : item.units30 > 0 ? 'potential' : 'slow')
const query = ref('')
const shown = ref(PAGE)
const opened = ref<StyleRow | null>(null)

type SortKey = 'amount30' | 'units30' | 'cardCart' | 'cardPay' | 'liveGmv' | 'adsSpend' | 'adsRoi' | 'daysLeft'
const COLUMNS: SortKey[] = ['amount30', 'units30', 'adsRoi', 'cardCart', 'cardPay', 'liveGmv', 'adsSpend', 'daysLeft']
const sort = ref<SortKey | ''>('')
const desc = ref(true)

const ICONS = { restock: Truck, cutAds: TrendingDown, makeVideo: Clapperboard, livePush: Radio, fixPrice: Tag, fixDetail: ShoppingCart, gap: Store }
const TONES: Record<StyleActionKind, string> = { restock: 'red', cutAds: 'red', makeVideo: 'green', livePush: 'green', fixPrice: 'amber', fixDetail: 'amber', gap: 'blue' }

async function load() {
  try {
    if (!await run('shops:styleBoard', () => window.api.productCodes.board(), (value) => { data.value = value })) return
    error.value = ''
    if (opened.value) opened.value = data.value?.items.find((item) => item.code === opened.value?.code) || null
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}
onMounted(load)
watch([filter, tier, query, sort], () => { shown.value = PAGE })

const money = (value: number | undefined) => (value === undefined ? '—' : formatMoney(value, data.value?.currency || ''))
const num = (value: number | undefined) => fmtNumber(value, locale.value)
const pct = (value: number | undefined, digits = 1) => fmtPercent(value, locale.value, digits)
const per = (part: number, whole: number) => (whole > 0 ? part / whole : undefined)
const compact = (value: number) => new Intl.NumberFormat(locale.value, { notation: 'compact', maximumFractionDigits: 1 }).format(value)

function reason(action: StyleAction) {
  const p = action.params
  const value = (key: string) => {
    const raw = p[key]
    if (typeof raw !== 'number') return raw
    if (['cvr', 'cartRate', 'cartToOrder', 'ctr'].includes(key)) return pct(raw)
    if (key === 'roi') return raw.toFixed(2)
    if (key === 'gpm' || key === 'spend') return money(raw)
    if (key === 'avg') return 'roi' in p ? raw.toFixed(2) : 'gpm' in p ? money(raw) : pct(raw)
    return num(raw)
  }
  return t(`shops.sb.reason.${action.reason}`, Object.fromEntries(Object.keys(p).map((key) => [key, value(key)])))
}

function valueOf(item: StyleRow, key: SortKey): number | undefined {
  switch (key) {
    case 'cardCart': return item.cardRates?.cartRate
    case 'cardPay': return item.cardRates?.clickToPay
    case 'liveGmv': return item.live?.gmv
    case 'adsSpend': return item.ads?.spend
    case 'adsRoi': return item.ads ? per(item.ads.revenue, item.ads.spend) : undefined
    default: return item[key]
  }
}
function textOf(item: StyleRow, key: SortKey) {
  const value = valueOf(item, key)
  if (value === undefined) return '—'
  if (key === 'amount30' || key === 'liveGmv' || key === 'adsSpend') return money(value)
  if (key === 'adsRoi') return value.toFixed(2)
  if (key === 'units30') return num(value)
  if (key === 'daysLeft') return t('shops.sb.days', { n: Math.max(0, Math.floor(value)) })
  return pct(value)
}
function sortBy(key: SortKey) {
  if (sort.value === key) desc.value = !desc.value
  else {
    sort.value = key
    desc.value = key !== 'daysLeft'
  }
}

const visible = computed(() => {
  const words = query.value.trim().toLowerCase()
  let list = data.value?.items || []
  if (tier.value) list = list.filter((item) => tierOf(item) === tier.value)
  if (filter.value === 'all') list = list.filter((item) => item.actions.length)
  else if (filter.value) list = list.filter((item) => item.actions.some((action) => action.kind === filter.value))
  if (words) list = (data.value?.items || []).filter((item) => `${item.code} ${item.name}`.toLowerCase().includes(words))
  const key = sort.value
  if (!key) return list
  return [...list].sort((a, b) => {
    const left = valueOf(a, key)
    const right = valueOf(b, key)
    if (left === undefined || right === undefined) return (left === undefined ? 1 : 0) - (right === undefined ? 1 : 0)
    return (left - right) * (desc.value ? -1 : 1)
  })
})
/** 选了某个动作，就把这个动作的依据放在前面 */
const mainAction = (item: StyleRow) => item.actions.find((action) => action.kind === filter.value) || item.actions[0]
const otherActions = (item: StyleRow) => item.actions.filter((action) => action !== mainAction(item))
const withActions = computed(() => (data.value?.items || []).filter((item) => item.actions.length).length)
const coverage = computed(() => {
  const items = data.value?.items || []
  return { live: items.filter((item) => item.live).length, ads: items.filter((item) => item.ads).length }
})

/* ---------- 上半部分：指标卡、排行、分布、建议 ---------- */
const tierCounts = computed(() => {
  const counts: Record<Tier, number> = { hot: 0, moving: 0, potential: 0, slow: 0 }
  for (const item of data.value?.items || []) counts[tierOf(item)] += 1
  return counts
})
function pickTier(next: Tier | '') {
  tier.value = tier.value === next ? '' : next
  filter.value = ''
}
function pickAction(kind: StyleActionKind | 'all') {
  filter.value = filter.value === kind ? '' : kind
  tier.value = ''
}
const kpis = computed(() => {
  const items = data.value?.items || []
  const moving = items.filter((item) => item.units7 > 0).length
  const movedBefore = items.filter((item) => item.unitsPrev7 > 0).length
  const total = items.reduce((sum, item) => sum + item.amount30, 0)
  const hotAmount = items.filter((item) => item.hotType).reduce((sum, item) => sum + item.amount30, 0)
  return [
    { key: 'styles', tone: 'teal', icon: ShoppingBag, value: num(items.length), extra: '', delta: 0, foot: t('shops.sb.dash.foot.todo', { n: withActions.value }), pick: () => pickTier('') },
    { key: 'moving', tone: 'violet', icon: Flame, value: num(moving), extra: items.length ? `(${pct(moving / items.length)})` : '', delta: moving - movedBefore, foot: moving === movedBefore ? t('shops.sb.dash.foot.movingHint') : t('shops.sb.dash.foot.vsPrev'), pick: () => pickTier('moving') },
    { key: 'hot', tone: 'blue', icon: Crown, value: num(tierCounts.value.hot), extra: '', delta: 0, foot: total > 0 ? t('shops.sb.dash.foot.share', { p: pct(hotAmount / total) }) : '', pick: () => pickTier('hot') },
    { key: 'restock', tone: 'orange', icon: Truck, value: num(data.value?.counts.restock || 0), extra: '', delta: 0, foot: t('shops.sb.dash.foot.restock'), pick: () => pickAction('restock') },
  ]
})
const TOP = 8
const top = computed(() => {
  const list = [...(data.value?.items || [])].filter((item) => item.amount30 > 0).sort((a, b) => b.amount30 - a.amount30).slice(0, TOP)
  const max = list[0]?.amount30 || 1
  return list.map((item) => ({ item, height: Math.max(4, Math.round((item.amount30 / max) * 100)) }))
})
const donut = computed(() => {
  const total = data.value?.items.length || 0
  if (!total) return 'var(--theme-panel-soft)'
  let from = 0
  const stops = TIERS.map((name) => {
    const share = (tierCounts.value[name] / total) * 100
    const stop = `${TIER_COLORS[name]} ${from}% ${from + share}%`
    from += share
    return stop
  })
  return `conic-gradient(${stops.join(', ')})`
})
/** 经营建议：要处理的款最多的三件事，点了就筛出来 */
const advice = computed(() => {
  const counts = data.value?.counts
  if (!counts) return []
  return STYLE_ACTIONS.filter((kind) => counts[kind]).sort((a, b) => counts[b] - counts[a]).slice(0, 3)
})
</script>

<template>
  <div class="sb" data-testid="style-board">
    <div v-if="error" class="vg-notice vg-notice--danger"><AlertTriangle :size="16" /><span>{{ error }}</span></div>
    <section v-if="loading && !data" class="vg-empty"><LoaderCircle :size="22" class="vg-spin" /></section>
    <section v-else-if="data && !data.items.length" class="vg-card vg-empty">
      <span class="vg-empty__icon"><PackageSearch :size="26" /></span>
      <h3>{{ t('shops.sb.emptyTitle') }}</h3>
      <p>{{ t('shops.sb.emptyDesc') }}</p>
    </section>
    <template v-else-if="data">
      <section class="sb-kpis">
        <button v-for="kpi in kpis" :key="kpi.key" type="button" class="sb-kpi" :class="`sb-kpi--${kpi.tone}`" :data-testid="`style-kpi-${kpi.key}`" @click="kpi.pick()">
          <span class="sb-kpi__icon"><component :is="kpi.icon" :size="24" /></span>
          <span class="sb-kpi__copy">
            <span class="sb-kpi__label">{{ t(`shops.sb.dash.kpi.${kpi.key}`) }}</span>
            <span class="sb-kpi__value">{{ kpi.value }}<small v-if="kpi.extra">{{ kpi.extra }}</small></span>
            <span class="sb-kpi__foot"><b v-if="kpi.delta" :class="kpi.delta > 0 ? 'is-up' : 'is-down'">{{ kpi.delta > 0 ? '▲ +' : '▼ ' }}{{ kpi.delta }}</b>{{ kpi.foot }}</span>
          </span>
          <svg class="sb-kpi__wave" viewBox="0 0 120 60" preserveAspectRatio="none" aria-hidden="true"><path d="M0 52 C 22 46, 30 30, 50 34 S 78 44, 92 22 S 112 10, 120 6 V60 H0 Z" fill="currentColor" /></svg>
        </button>
      </section>

      <section class="sb-mid">
        <article class="vg-card sb-panel">
          <header class="sb-panel__head"><h2 class="vg-section-title"><ChartColumn :size="17" />{{ t('shops.sb.dash.topTitle', { n: top.length }) }}</h2><span>{{ t('shops.sb.dash.topHint', { n: data.days }) }}</span></header>
          <div v-if="top.length" class="sb-bars">
            <button v-for="row in top" :key="row.item.code" type="button" class="sb-bar" :title="`${row.item.code} · ${money(row.item.amount30)}`" @click="opened = row.item">
              <span class="sb-bar__value">{{ compact(row.item.amount30) }}</span>
              <span class="sb-bar__track"><i :style="{ height: `${row.height}%` }" /></span>
              <span class="sb-bar__label">{{ row.item.code }}</span>
            </button>
          </div>
          <p v-else class="sb-panel__none">{{ t('shops.sb.noMatch') }}</p>
        </article>

        <article class="vg-card sb-panel">
          <header class="sb-panel__head"><h2 class="vg-section-title"><PieChart :size="17" />{{ t('shops.sb.dash.distTitle') }}</h2></header>
          <div class="sb-dist">
            <div class="sb-donut" :style="{ background: donut }"><div><b>{{ num(data.items.length) }}</b><small>{{ t('shops.sb.dash.total') }}</small></div></div>
            <ul class="sb-legend">
              <li v-for="name in TIERS" :key="name">
                <button type="button" :class="{ 'is-active': tier === name }" :title="t(`shops.sb.dash.tierDesc.${name}`)" @click="pickTier(name)">
                  <i :style="{ background: TIER_COLORS[name] }" /><span>{{ t(`shops.sb.dash.tier.${name}`) }}<em>{{ t(`shops.sb.dash.tierDesc.${name}`) }}</em></span><b>{{ num(tierCounts[name]) }}</b><small>{{ pct(tierCounts[name] / data.items.length) }}</small>
                </button>
              </li>
            </ul>
          </div>
        </article>

        <article class="vg-card sb-panel">
          <header class="sb-panel__head"><h2 class="vg-section-title"><Lightbulb :size="17" />{{ t('shops.sb.dash.adviceTitle') }}</h2><button type="button" class="vg-btn vg-btn--sm" :disabled="loading" @click="load"><LoaderCircle v-if="loading" :size="13" class="vg-spin" /><RefreshCcw v-else :size="13" />{{ t('shops.sb.refresh') }}</button></header>
          <div v-if="advice.length" class="sb-advice">
            <button v-for="kind in advice" :key="kind" type="button" class="sb-advice__row" :class="[`tone-${TONES[kind]}`, { 'is-active': filter === kind }]" :data-testid="`style-action-${kind}`" :title="t(`shops.sb.actionDesc.${kind}`)" @click="pickAction(kind)">
              <span class="sb-advice__icon"><component :is="ICONS[kind]" :size="17" /></span>
              <span class="sb-advice__text"><strong>{{ t('shops.sb.dash.advice', { n: data.counts[kind], action: t(`shops.sb.action.${kind}`) }) }}</strong><small>{{ t(`shops.sb.actionDesc.${kind}`) }}</small></span>
              <ChevronRight :size="16" />
            </button>
          </div>
          <p v-else class="sb-panel__none">{{ t('shops.sb.dash.adviceNone') }}</p>
        </article>
      </section>

      <section class="sb-filters">
        <div class="sb-chips" role="group">
          <button type="button" class="sb-chip" :class="{ 'is-active': !tier && !filter }" @click="tier = ''; filter = ''">{{ t('shops.sb.dash.tier.all') }} ({{ data.items.length }})</button>
          <button v-for="name in TIERS" :key="name" type="button" class="sb-chip" :class="{ 'is-active': tier === name }" :data-testid="`style-tier-${name}`" @click="pickTier(name)">{{ t(`shops.sb.dash.tier.${name}`) }} ({{ tierCounts[name] }})</button>
          <button type="button" class="sb-chip" :class="{ 'is-active': filter === 'all' }" @click="pickAction('all')">{{ t('shops.sb.todo') }} ({{ withActions }})</button>
          <button v-if="filter && filter !== 'all'" type="button" class="sb-chip is-active" @click="filter = ''">{{ t(`shops.sb.action.${filter}`) }} ({{ visible.length }}) ×</button>
        </div>
        <label class="vg-search"><Search :size="14" /><input v-model="query" class="vg-input vg-input--sm" :placeholder="t('shops.sb.search')" /></label>
      </section>

      <section class="vg-card sb-list">
        <div class="sb-scroll">
          <table class="sb-table">
            <thead>
              <tr><th>{{ t('shops.sb.style') }}</th><th>{{ t('shops.sb.dash.col.tags') }}</th><th v-for="key in COLUMNS" :key="key" class="num sb-sort" :class="{ 'is-active': sort === key }" @click="sortBy(key)"><span>{{ t(`shops.sb.dash.col.${key}`) }}<ArrowDown v-if="sort === key && desc" :size="11" /><ArrowUp v-else-if="sort === key" :size="11" /></span></th><th>{{ t('shops.sb.dash.col.next') }}</th><th class="num">{{ t('shops.sb.dash.col.op') }}</th></tr>
            </thead>
            <tbody>
              <tr v-for="item in visible.slice(0, shown)" :key="item.code" data-testid="style-row" tabindex="0" @click="opened = item" @keydown.enter="opened = item">
                <td><span class="sb-prod"><img v-if="item.image" :src="item.image" alt="" loading="lazy" /><span v-else class="sb-ph"><FileImage :size="15" /></span><span><b>{{ item.code }}</b><small :title="item.name">{{ item.name }}</small></span></span></td>
                <td class="sb-tags">
                  <span class="sb-pill" :class="`sb-pill--${tierOf(item)}`" :title="t(`shops.sb.dash.tierDesc.${tierOf(item)}`)">{{ item.hotType || t(`shops.sb.dash.tier.${tierOf(item)}`) }}</span>
                  <span v-for="action in otherActions(item).slice(0, 1)" :key="action.kind" class="sb-pill sb-pill--soft" :title="reason(action)">{{ t(`shops.sb.action.${action.kind}`) }}</span>
                </td>
                <td v-for="key in COLUMNS" :key="key" class="num" :class="{ 'is-low': key === 'daysLeft' && (item.risk === 'out' || item.risk === 'urgent'), 'is-strong': key === 'amount30' }">{{ textOf(item, key) }}</td>
                <td class="sb-next">
                  <span v-if="mainAction(item)" class="sb-do" :class="`tone-${TONES[mainAction(item).kind]}`" :title="reason(mainAction(item))"><component :is="ICONS[mainAction(item).kind]" :size="13" />{{ t(`shops.sb.action.${mainAction(item).kind}`) }}</span>
                  <small v-else>{{ t('shops.sb.dash.ok') }}</small>
                </td>
                <td class="num"><button type="button" class="vg-icon-btn vg-icon-btn--sm" :title="t('shops.sb.dash.detail')" :aria-label="t('shops.sb.dash.detail')" @click.stop="opened = item"><BarChart3 :size="14" /></button></td>
              </tr>
              <tr v-if="!visible.length"><td :colspan="COLUMNS.length + 4" class="sb-none">{{ t('shops.sb.noMatch') }}</td></tr>
            </tbody>
          </table>
        </div>
        <button v-if="shown < visible.length" type="button" class="vg-btn vg-btn--ghost sb-more" @click="shown += PAGE">{{ t('shops.live.more') }}</button>
        <p class="sb-foot">{{ t('shops.sb.hint', { n: data.days, live: coverage.live, ads: coverage.ads }) }}</p>
      </section>
    </template>
    <StyleBoardDrawer v-if="opened && data" :row="opened" :baseline="data.baseline" :currency="data.currency" :reason="reason" @close="opened = null" @changed="load" />
  </div>
</template>

<style scoped>
/* 色调跟「经营数据」一致（InsightsView 的 dash-kpi） */
.sb { --sb-teal: #14b8a6; --sb-violet: #8b5cf6; --sb-blue: #3b82f6; --sb-orange: #f97316; --sb-line: color-mix(in srgb, var(--vg-accent) 16%, var(--theme-border)); display: flex; flex-direction: column; gap: 14px; }
.sb-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; }
.sb-kpi { --tone: #14b8a6; position: relative; display: flex; align-items: center; gap: 14px; min-width: 0; min-height: 100px; padding: 14px 16px; overflow: hidden; border: 1px solid color-mix(in srgb, var(--tone) 55%, transparent); border-radius: 14px; background: radial-gradient(120% 140% at 0% 0%, color-mix(in srgb, var(--tone) calc(55% * var(--tile-scale, 1)), transparent), transparent 60%), linear-gradient(135deg, color-mix(in srgb, var(--tone) calc(42% * var(--tile-scale, 1)), var(--theme-panel)), color-mix(in srgb, var(--tone) calc(14% * var(--tile-scale, 1)), var(--theme-panel))); box-shadow: 0 10px 30px color-mix(in srgb, var(--tone) 22%, transparent), inset 0 1px 0 color-mix(in srgb, #fff 18%, transparent); color: var(--theme-text); font: inherit; text-align: left; transition: transform .18s, border-color .18s, box-shadow .18s; }
.sb-kpi:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--tone) 70%, transparent); }
.sb-kpi { cursor: pointer; }
.sb-kpi--violet { --tone: #8b5cf6; }
.sb-kpi--blue { --tone: #3b82f6; }
.sb-kpi--orange { --tone: #f97316; }
.sb-kpi__icon { position: relative; z-index: 1; display: inline-flex; align-items: center; justify-content: center; width: 46px; height: 46px; flex-shrink: 0; border-radius: 12px; background: color-mix(in srgb, var(--tone) var(--tile-icon-tone, 0%), rgb(255 255 255 / .16)); border: 1px solid color-mix(in srgb, #fff 22%, transparent); color: #fff; box-shadow: inset 0 1px 0 color-mix(in srgb, #fff 25%, transparent); }
.sb-kpi__copy { position: relative; z-index: 1; display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.sb-kpi__label { font-size: 13px; color: color-mix(in srgb, var(--tile-ink) 82%, transparent); white-space: nowrap; }
.sb-kpi__value { font-size: 26px; font-weight: 800; line-height: 1.15; letter-spacing: -.01em; color: var(--tile-ink); font-variant-numeric: tabular-nums; white-space: nowrap; }
.sb-kpi__value small { margin-left: 8px; font-size: 14px; font-weight: 600; color: color-mix(in srgb, var(--tile-ink) 80%, transparent); }
.sb-kpi__foot { display: flex; align-items: center; gap: 8px; min-height: 18px; font-size: 12.5px; color: color-mix(in srgb, var(--tile-ink) 78%, transparent); white-space: nowrap; }
.sb-kpi__foot b { display: inline-flex; align-items: center; gap: 2px; font-weight: 700; font-variant-numeric: tabular-nums; color: color-mix(in srgb, var(--tile-ink) 85%, transparent); }
.sb-kpi__foot b.is-up { color: var(--tile-up, #6ee7b7); }
.sb-kpi__foot b.is-down { color: var(--tile-down, #fca5a5); }
.sb-kpi__wave { position: absolute; right: 0; bottom: 0; width: 46%; height: 78%; opacity: .22; color: var(--tile-ink); pointer-events: none; }

.sb-mid { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, .9fr); gap: 14px; }
.sb-panel { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.sb-panel__head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.sb-panel__head > span { font-size: 12px; color: var(--theme-text-muted); }
.sb-panel__none { margin: auto; padding: 24px 0; font-size: 12.5px; color: var(--theme-text-muted); }
.sb-bars { flex: 1; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); align-items: end; gap: 10px; min-height: 176px; }
/* 按钮在桌面端内核里不会把拉伸后的高度交给内部 flex，柱子轨道必须给固定高度，不能靠 flex:1 撑开 */
.sb-bar { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 6px; min-width: 0; padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
.sb-bar__value { font-size: 11px; color: var(--theme-text-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.sb-bar__track { flex: none; display: flex; align-items: flex-end; width: 100%; max-width: 34px; height: 180px; border-bottom: 1px solid var(--sb-line); }
.sb-bar__track i { display: block; width: 100%; border-radius: 5px 5px 0 0; background: linear-gradient(180deg, #2dd4bf, color-mix(in srgb, var(--sb-teal) 55%, transparent)); transition: filter .15s; }
.sb-bar:hover .sb-bar__track i { filter: brightness(1.2); }
.sb-bar__label { max-width: 100%; overflow: hidden; font-size: 11.5px; text-overflow: ellipsis; white-space: nowrap; }
.sb-dist { flex: 1; display: flex; align-items: center; gap: 20px; }
.sb-donut { position: relative; flex: none; width: 138px; aspect-ratio: 1; border-radius: 50%; }
.sb-donut > div { position: absolute; inset: 20px; display: flex; flex-direction: column; align-items: center; justify-content: center; border-radius: 50%; background: var(--theme-panel); }
.sb-donut b { font-size: 24px; font-weight: 800; line-height: 1.1; font-variant-numeric: tabular-nums; }
.sb-donut small { font-size: 11.5px; color: var(--theme-text-muted); }
.sb-legend { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; }
.sb-legend button { display: grid; grid-template-columns: 9px minmax(0, 1fr) auto 46px; align-items: center; gap: 9px; width: 100%; padding: 7px 8px; border: 0; border-radius: 8px; background: none; color: inherit; font: inherit; font-size: 12.5px; text-align: left; cursor: pointer; }
.sb-legend button:hover, .sb-legend button.is-active { background: color-mix(in srgb, var(--vg-accent) 8%, transparent); }
.sb-legend i { width: 9px; height: 9px; border-radius: 50%; }
.sb-legend span { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.sb-legend em { overflow: hidden; font-size: 11px; font-style: normal; color: var(--theme-text-muted); text-overflow: ellipsis; white-space: nowrap; }
.sb-legend b { font-weight: 700; font-variant-numeric: tabular-nums; }
.sb-legend small { text-align: right; color: var(--theme-text-muted); font-variant-numeric: tabular-nums; }
.tone-red { --tone: var(--vg-red, #f87171); }
.tone-green { --tone: var(--vg-accent); }
.tone-amber { --tone: var(--vg-amber, #d97706); }
.tone-blue { --tone: #60a5fa; }
.sb-advice { display: flex; flex-direction: column; gap: 8px; }
.sb-advice__row { display: flex; align-items: center; gap: 11px; padding: 10px 12px; border: 1px solid transparent; border-radius: 10px; background: var(--theme-panel-soft); color: inherit; font: inherit; text-align: left; cursor: pointer; transition: border-color .15s; }
.sb-advice__row:hover, .sb-advice__row.is-active { border-color: var(--tone); }
.sb-advice__row > svg { flex: none; color: var(--theme-text-muted); }
.sb-advice__icon { width: 32px; height: 32px; flex: none; display: grid; place-items: center; border-radius: 9px; color: var(--tone); background: color-mix(in srgb, var(--tone) 16%, transparent); }
.sb-advice__text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.sb-advice__text strong { font-size: 13px; font-weight: 600; }
.sb-advice__text small { overflow: hidden; font-size: 11.5px; color: var(--theme-text-muted); text-overflow: ellipsis; white-space: nowrap; }

.sb-filters { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.sb-filters .vg-search { margin-left: auto; width: 240px; }
.sb-chips { display: flex; flex-wrap: wrap; gap: 2px; padding: 3px; border: 1px solid var(--theme-border); border-radius: 12px; background: color-mix(in srgb, var(--theme-panel) 70%, transparent); }
.sb-chip { height: 30px; padding: 0 16px; border: 0; border-radius: 9px; background: none; color: var(--theme-text-secondary, var(--theme-text-muted)); font: inherit; font-size: 13px; font-weight: 500; white-space: nowrap; cursor: pointer; }
.sb-chip:hover { color: var(--theme-text); }
.sb-chip.is-active { background: var(--vg-accent); color: var(--theme-on-accent-bright); font-weight: 700; box-shadow: 0 2px 12px color-mix(in srgb, var(--vg-accent) 45%, transparent); }

.sb-list { display: flex; flex-direction: column; gap: 10px; overflow: hidden; }
/* 和「按商品链接」的表一样：表格在限高的框里滚，表头固定在上面 */
.sb-scroll { overflow: auto; max-height: 680px; }
.sb-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.sb-table thead { position: sticky; top: 0; z-index: 1; }
.sb-table th { padding: 10px 9px; text-align: left; font-size: 12px; font-weight: 500; color: var(--theme-text-muted); white-space: nowrap; background: color-mix(in srgb, var(--theme-panel) 94%, var(--vg-accent)); box-shadow: inset 0 -1px 0 var(--sb-line); }
.sb-table td { padding: 11px 9px; border-top: 1px solid var(--theme-divider); font-variant-numeric: tabular-nums; }
.sb-table tbody tr { cursor: pointer; }
.sb-table tbody tr:hover, .sb-table tbody tr:focus-visible { background: color-mix(in srgb, var(--vg-accent) 6%, transparent); outline: none; }
.sb-table .num { text-align: right; white-space: nowrap; }
.sb-sort { cursor: pointer; user-select: none; }
.sb-sort span { display: inline-flex; align-items: center; gap: 3px; }
.sb-sort:hover, .sb-sort.is-active { color: var(--vg-accent) !important; }
.is-strong { font-weight: 650; }
.is-low { color: var(--vg-red); }
.sb-prod { display: flex; align-items: center; gap: 11px; }
.sb-prod img, .sb-ph { width: 44px; height: 44px; flex: none; border-radius: 8px; object-fit: cover; background: var(--theme-panel-soft); display: grid; place-items: center; color: var(--theme-text-muted); }
.sb-prod > span:last-child { width: 170px; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.sb-prod b { font-weight: 650; white-space: nowrap; }
.sb-prod small { font-size: 11.5px; color: var(--theme-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sb-tags { white-space: nowrap; }
.sb-pill { display: inline-block; margin-right: 6px; padding: 0 10px; border-radius: 999px; font-size: 11.5px; font-weight: 600; line-height: 22px; color: var(--pill); background: color-mix(in srgb, var(--pill) 18%, transparent); }
.sb-pill--hot { --pill: #f87171; }
.sb-pill--moving { --pill: #60a5fa; }
.sb-pill--potential { --pill: #a78bfa; }
.sb-pill--slow { --pill: #94a3b8; }
.sb-pill--soft { --pill: var(--theme-text-muted); font-weight: 500; }
.sb-next { white-space: nowrap; }
.sb-next small { font-size: 12px; color: var(--theme-text-muted); }
.sb-do { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 12px; border: 1px solid color-mix(in srgb, var(--tone) 55%, transparent); border-radius: 999px; font-size: 12px; font-weight: 600; color: var(--tone); background: color-mix(in srgb, var(--tone) 10%, transparent); }
.sb-none { padding: 34px !important; text-align: center; color: var(--theme-text-muted); }
.sb-more { align-self: center; }
.sb-foot { margin: 0; font-size: 11.5px; color: var(--theme-text-muted); }
@media (max-width: 1280px) {
  .sb-mid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .sb-mid > :first-child { grid-column: 1 / -1; }
}
@media (max-width: 900px) {
  .sb-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .sb-mid { grid-template-columns: minmax(0, 1fr); }
}
</style>
