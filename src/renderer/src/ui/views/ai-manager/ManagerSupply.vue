<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { vNeed } from '@/lib/teamNeed'
import { useRouter } from 'vue-router'
import { Check, Copy, Download, ExternalLink, Loader2, Package, PackagePlus, PackageSearch, Search, Sparkles, TriangleAlert } from 'lucide-vue-next'
import { recallPage, rememberPage } from '@/lib/pageCache'
import { SUPPLY_STATES, type SupplyGap, type SupplyIdea, type SupplyPick, type SupplyRestockRow, type SupplyResult, type SupplyState, type SupplyView } from '../../../../../shared/aiManagerSupply'
import { downloadXlsx } from '../product-research/productResearchUtils'
import { sourcingIntent } from '../product-research/sourcing/sourcingIntent'
import { formatMoney, imgSrc, shortMoney } from './useAiManager'

/** 商品页的两份清单：补货、上新。只列清单给建议，不下单、不改库存、不上架 */
const props = defineProps<{ mode: 'restock' | 'fresh' }>()
const { t, locale } = useI18n()
const router = useRouter()
const PAGE = 'ai-manager-supply'
const result = ref<SupplyResult | null>(recallPage<SupplyResult>(PAGE) ?? null)
const view = computed(() => (result.value && !('empty' in result.value) ? (result.value as SupplyView) : null))
const offline = computed(() => Boolean(result.value && 'empty' in result.value && result.value.offline))
const busy = ref('')
const error = ref('')
const form = reactive({ lead: 0, safety: 0 })
let alive = true

async function load() {
  busy.value ||= 'load'
  error.value = ''
  try {
    const next = await window.api.contentHub.aiManagerSupply?.()
    if (!alive || !next) return
    result.value = next
    rememberPage(PAGE, next)
  } catch (cause) {
    error.value = String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  } finally {
    busy.value = ''
  }
}
/** 两个天数和「冲第一」是同一份设置 */
async function saveDays() {
  busy.value = 'days'
  try {
    await window.api.contentHub.aiManagerGrowthSave?.({ leadDays: Number(form.lead), safetyDays: Number(form.safety) })
    await load()
  } catch (cause) {
    error.value = String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    busy.value = ''
  }
}
watch(view, (next) => { if (next) Object.assign(form, { lead: next.leadDays, safety: next.safetyDays }) }, { immediate: true })
let unsubscribe: (() => void) | undefined
onMounted(() => {
  void load()
  unsubscribe = window.api.contentHub.onChanged?.((event: { kind?: string }) => { if (event?.kind === 'sync' && !busy.value) void load() })
})
onBeforeUnmount(() => { alive = false; clearTimeout(copiedTimer); unsubscribe?.() })

const s = (key: string, values?: Record<string, unknown>) => t(`aiGrowth.supply.${key}`, values || {})
const num = (value: number) => value.toLocaleString(locale.value)
const short = (value: number) => `${shortMoney(value, locale.value)}${view.value?.currency ? ` ${view.value.currency}` : ''}`
const full = (value: number) => formatMoney(value, view.value?.currency)
const kindName = (kind: string) => t(`aiGrowth.kind.${kind}`)
const patternName = (pattern: string) => t(`aiGrowth.pattern.${pattern}`)
const hideBroken = (event: Event) => { (event.target as HTMLImageElement).style.visibility = 'hidden' }

/* ---- 补货 ---- */
const TONE: Record<SupplyState, string> = { buy: 'done', check: 'pending', unsure: 'paused', loss: 'error' }
const picked = ref<SupplyState | ''>('')
const counts = computed(() => Object.fromEntries(SUPPLY_STATES.map((state) => [state, (view.value?.rows || []).filter((row) => row.state === state).length])) as Record<SupplyState, number>)
const state = computed<SupplyState>(() => picked.value || SUPPLY_STATES.find((item) => counts.value[item]) || 'buy')
const rows = computed(() => (view.value?.rows || []).filter((row) => row.state === state.value))
const buy = computed(() => (view.value?.rows || []).filter((row) => row.state === 'buy'))
const total = computed(() => buy.value.reduce((sum, row) => sum + (row.money || 0), 0))
const noCost = computed(() => buy.value.filter((row) => row.money === null).length)
const totals = computed(() => [total.value ? s('total', { amount: short(total.value) }) : '', noCost.value ? s('totalMissing', { count: noCost.value }) : ''].filter(Boolean).map((text) => ` ${text}`).join(''))
function why(row: SupplyRestockRow) {
  const parts = row.flags.map((flag) => {
    if (flag === 'links' && row.shared) return s('flag.links', { stock: num(row.shared.stock), days: num(Math.max(0, row.shared.daysLeft)) })
    if (flag === 'gap') return s('flag.gap', { stock: num(row.countedStock || 0), backend: num(row.backendStock || 0) })
    if (flag === 'part') return s('flag.part', { units: num(row.whole7 || 0) })
    return s(`flag.${flag}`)
  })
  if (row.state === 'loss' && row.profit30 !== null) parts.unshift(s('flag.loss', { amount: short(-row.profit30) }))
  return [...parts, row.variants.map((part) => `${part.name} +${num(part.suggest)}`).join(' · ')].filter(Boolean).join(' · ') || row.shops.join(' · ')
}

/** 发给供应商的：只写款号、规格、数量和几天到货，不带店里的销量和库存 */
const copied = ref<'' | 'copied' | 'copyFailed'>('')
let copiedTimer: ReturnType<typeof setTimeout> | undefined
async function copyOrder() {
  if (!view.value) return
  const line = (name: string, count: number) => t('aiGrowth.restock.orderLine', { name, count })
  const lines = buy.value.flatMap((row) => (row.variants.length ? row.variants.map((part) => line(`${row.code || row.title} ${part.name}`, part.suggest)) : [line(row.code || row.title, row.suggest!)]))
  const text = [t('aiGrowth.restock.orderHead', { date: new Date().toLocaleDateString('sv-SE'), days: view.value.leadDays }), ...lines].join('\n')
  try { await navigator.clipboard.writeText(text); copied.value = 'copied' } catch { copied.value = 'copyFailed' }
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => { copied.value = '' }, 2500)
}

/* ---- 上新 ---- */
const title = (item: SupplyPick) => (item.source === 'library' && item.code && item.title !== item.code ? `${item.code} ${item.title}` : item.title)
function reasons(item: SupplyPick) {
  return [
    item.source === 'library' ? s('fresh.library') : '',
    item.like ? s('fresh.like', { code: item.like.code, kind: kindName(item.like.kind), units: num(item.like.units30), pattern: item.pattern ? patternName(item.pattern) : '' }) : s('fresh.kindSells', { kind: kindName(item.kind), units: num(item.kindUnits30) }),
    item.video ? s(item.video.samePattern ? 'fresh.videoSame' : 'fresh.video', { views: shortMoney(item.video.views, locale.value), orders: num(item.video.orders) }) : '',
    item.sales ? s('fresh.sales', { sales: num(item.sales) }) : '',
  ].filter(Boolean).join(' · ')
}
const ideaName = (item: SupplyIdea) => (item.source === 'gap' && item.pattern ? t('aiGrowth.candidate.name', { pattern: patternName(item.pattern), kind: kindName(item.kind) }) : item.title || kindName(item.kind))
const ideaWhy = (item: SupplyIdea) => t(`aiGrowth.candidate.why.${item.source}`, { ...item.params, units: num(Number(item.params.units) || 0), codes: item.params.codes ? ` (${item.params.codes})` : '', kind: kindName(item.kind) })
const gapWhy = (item: SupplyGap) => s(item.code ? 'gap.noRecord' : item.noneInLibrary ? 'gap.none' : 'gap.noCode')
const price = (item: SupplyGap) => (item.price.low === item.price.high ? short(item.price.main) : `${shortMoney(item.price.low, locale.value)}–${short(item.price.high)}`)
const canSource = Boolean(window.api.sourcingPick)
function findSource(keyword: string) {
  sourcingIntent.value = { keyword, at: Date.now(), kind: '1688search' }
  void router.push({ name: 'product-research' })
}
const openLink = (url: string) => void window.api.shell.openExternal(url)

/* ---- 导出 ---- */
async function exportSheet() {
  const data = view.value
  if (!data) return
  busy.value = 'export'
  error.value = ''
  const heads = (keys: string[]) => keys.map((key) => s(`col.${key}`))
  const name = (prefix: string) => `${prefix}-${new Date().toLocaleDateString('sv-SE')}`
  const cur = data.currency
  try {
    if (props.mode === 'restock') {
      await downloadXlsx(name(s('file')), [{
        name: s('file'),
        head: heads(['code', 'title', 'state', 'reason', 'shops', 'units7', 'units30', 'daily', 'stock', 'daysLeft', 'suggest', 'variants', 'unitCost', 'money', 'profit30', 'currency', 'real']),
        rows: data.rows.map((row) => [row.code, row.title, s(`state.${row.state}`), why(row), row.shops.join(' / '), row.units7, row.units30, row.daily, row.stock, row.daysLeft, row.suggest, row.variants.map((part) => `${part.name} ${part.suggest}`).join(' / '), row.unitCost ?? s('noCost'), row.money, row.profit30, cur, '']),
      }])
    } else {
      await downloadXlsx(name(s('fresh.file')), [
        { name: s('fresh.title'), head: heads(['title', 'code', 'kind', 'reason', 'price', 'unitCost', 'left', 'currency', 'link']), rows: data.picks.map((item) => [item.title, item.code || '', kindName(item.kind), reasons(item), item.price && Math.round(item.price), item.cost === null ? s('noCost') : Math.round(item.cost), item.left && Math.round(item.left.amount), cur, item.url || '']) },
        { name: s('gap.title'), head: heads(['kind', 'code', 'title', 'reason', 'units30', 'units7', 'amount30', 'price', 'currency', 'shops']), rows: data.gaps.map((item) => [kindName(item.kind), item.code || '', item.title, gapWhy(item), item.units30, item.units7, item.amount30, item.price.main, cur, item.shops.join(' / ')]) },
      ])
    }
  } catch (cause) {
    error.value = String((cause as Error)?.message || cause)
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <section class="supply" :data-testid="`ai-manager-supply-${mode}`">
    <div v-if="error" class="vg-notice vg-notice--danger">{{ error }}</div>
    <p v-if="!result && busy" class="vg-muted supply__note"><Loader2 :size="14" class="vg-spin" /> {{ t('aiGrowth.loading') }}</p>
    <div v-if="result && !view" class="aim-card"><div class="vg-empty"><Package :size="28" /><p>{{ t(offline ? 'aiGrowth.offline' : 'aiGrowth.empty') }}</p><button v-if="!offline" type="button" class="vg-btn vg-btn--sm" @click="router.push('/plugins/seller-inventory')">{{ t('aiGrowth.goSync') }}</button></div></div>
    <div v-if="view?.staleShops.length" class="km-banner warning"><TriangleAlert :size="16" /> {{ t('aiGrowth.stale', { shops: view.staleShops.join('、') }) }}</div>

    <!-- 补货 -->
    <div v-if="view && mode === 'restock'" class="aim-card">
      <div class="aim-card__hd">
        <h3><PackagePlus :size="18" /> {{ s('title') }}</h3>
        <form class="supply__days" :title="s('rule')" @change="saveDays" @submit.prevent>
          <label>{{ t('aiGrowth.restock.lead') }}<input id="supply-lead" v-model.number="form.lead" class="vg-input vg-input--sm" type="number" min="1" max="90" :disabled="busy === 'days'" /></label>
          <label>{{ s('target') }}<input id="supply-target" v-model.number="form.safety" class="vg-input vg-input--sm" type="number" min="0" max="90" :disabled="busy === 'days'" /></label>
        </form>
        <div class="aim-card__right supply__acts">
          <button type="button" class="vg-btn vg-btn--sm" :disabled="!view.rows.length || busy === 'export'" data-testid="supply-export" v-need="'exportDelete'" @click="exportSheet"><Download :size="14" /> {{ s('export') }}</button>
          <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="!buy.length" data-testid="supply-copy" @click="copyOrder"><Check v-if="copied === 'copied'" :size="14" /><Copy v-else :size="14" /> {{ t(copied ? `aiGrowth.restock.${copied}` : 'aiGrowth.restock.copy') }}</button>
        </div>
      </div>
      <div class="aim-card__bd">
        <div class="km-banner warning supply__gap"><TriangleAlert :size="16" /> {{ t('aiGrowth.restock.check') }}</div>
        <div class="km-filter supply__gap">
          <button v-for="item in SUPPLY_STATES" :key="item" type="button" class="km-filter__item" :class="[TONE[item], { 'is-on': state === item, 'is-zero': !counts[item] }]" :aria-pressed="state === item" :data-testid="`supply-state-${item}`" @click="picked = item">{{ s(`state.${item}`) }} <b>{{ counts[item] }}</b></button>
        </div>
        <p class="vg-muted supply__note supply__gap">{{ s(`stateHint.${state}`) }}{{ state === 'buy' ? totals : '' }}</p>
        <div v-if="rows.length" class="vg-table-wrap">
          <table class="vg-table">
            <thead><tr><th>{{ t('aiGrowth.product') }}</th><th class="num">{{ s('col.daily') }}</th><th class="num">{{ s('col.stock') }}</th><th class="num">{{ s('col.daysLeft') }}</th><th v-if="state === 'buy'" class="num">{{ s('col.suggest') }}</th><th v-if="state === 'buy'" class="num">{{ s('col.money') }}</th><th class="num" :title="s('profitHint')">{{ s('col.profit30') }}</th></tr></thead>
            <tbody>
              <tr v-for="row in rows" :key="row.key" :data-testid="`supply-row-${row.code}`">
                <td><div class="supply__item"><span class="aim-thumb"><img v-if="row.image" :src="imgSrc(row.image)" alt="" loading="lazy" @error="hideBroken" /><Package v-else :size="18" /></span><div><b :title="row.title">{{ row.code || row.title }}</b><small :title="why(row)">{{ why(row) }}</small></div></div></td>
                <td class="num">{{ num(row.daily) }}</td>
                <td class="num">{{ num(row.stock) }}<small v-if="row.countedStock !== undefined && row.whole7 === undefined" class="supply__sub">{{ t('aiGrowth.restock.counted', { count: num(row.countedStock) }) }}</small></td>
                <td class="num" :class="{ 'is-short': row.daysLeft < view.leadDays }">{{ num(row.daysLeft) }}</td>
                <td v-if="state === 'buy'" class="num"><b>{{ num(row.suggest || 0) }}</b></td>
                <td v-if="state === 'buy'" class="num" :title="row.money === null ? undefined : full(row.money)">{{ row.money === null ? s('noCost') : short(row.money) }}</td>
                <td class="num" :class="{ 'is-loss': (row.profit30 || 0) < 0 }" :title="row.profit30 === null ? undefined : full(row.profit30)">{{ row.profit30 === null ? t('aiGrowth.unknown') : `${row.profitGuess ? '≈' : ''}${short(row.profit30)}` }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="vg-muted supply__note">{{ s('none') }}</p>
        <p v-if="view.noAds" class="vg-muted supply__note supply__foot">{{ s('noAds') }}</p>
        <p v-if="view.skipped" class="vg-muted supply__note supply__foot">{{ t('aiGrowth.restock.skipped', { count: view.skipped }) }}</p>
      </div>
    </div>

    <!-- 上新 -->
    <template v-if="view && mode === 'fresh'">
      <div v-if="view.gaps.length" class="aim-card" data-testid="supply-gaps">
        <div class="aim-card__hd"><h3><PackageSearch :size="18" /> {{ s('gap.title') }} <i class="aim-count">{{ view.gaps.length }}</i></h3></div>
        <div class="aim-card__bd">
          <div class="vg-table-wrap">
            <table class="vg-table">
              <thead><tr><th>{{ t('aiGrowth.product') }}</th><th class="num">{{ s('col.units30') }}</th><th class="num">{{ s('col.units7') }}</th><th class="num">{{ s('col.amount30') }}</th><th class="num">{{ s('col.price') }}</th></tr></thead>
              <tbody>
                <tr v-for="item in view.gaps" :key="item.key" :data-testid="`supply-gap-${item.code || item.kind}`">
                  <td><div class="supply__item"><span class="aim-thumb"><img v-if="item.image" :src="imgSrc(item.image)" alt="" loading="lazy" @error="hideBroken" /><Package v-else :size="18" /></span><div><b :title="item.title">{{ item.code ? `${item.code} · ${kindName(item.kind)}` : kindName(item.kind) }}</b><small :title="item.title">{{ gapWhy(item) }}<template v-if="!item.code"> · {{ s('gap.links', { count: item.links }) }}</template></small></div></div></td>
                  <td class="num">{{ num(item.units30) }}</td>
                  <td class="num">{{ num(item.units7) }}</td>
                  <td class="num" :title="full(item.amount30)">{{ short(item.amount30) }}</td>
                  <td class="num">{{ price(item) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="aim-card" data-testid="supply-picks">
        <div class="aim-card__hd">
          <h3><Sparkles :size="18" /> {{ s('fresh.title') }} <i v-if="view.picks.length" class="aim-count">{{ view.picks.length }}</i></h3>
          <button type="button" class="vg-btn vg-btn--sm aim-card__right" :disabled="!(view.picks.length || view.gaps.length) || busy === 'export'" data-testid="supply-export" v-need="'exportDelete'" @click="exportSheet"><Download :size="14" /> {{ s('export') }}</button>
        </div>
        <div class="aim-card__bd">
          <ul v-if="view.picks.length || view.ideas.length" class="supply__list">
            <li v-for="item in view.picks" :key="item.key" :data-testid="`supply-pick-${item.source}`">
              <span class="aim-thumb"><img v-if="item.image" :src="imgSrc(item.image)" alt="" loading="lazy" @error="hideBroken" /><Sparkles v-else :size="18" /></span>
              <div class="supply__what">
                <b :title="title(item)">{{ title(item) }}</b>
                <p>{{ reasons(item) }}</p>
                <p v-if="item.unsure" class="supply__care">{{ t('aiGrowth.candidate.unsure') }}</p>
                <p v-if="item.care" class="supply__care">{{ t(`aiGrowth.candidate.care.${item.care}`) }}</p>
              </div>
              <dl class="supply__facts">
                <div><dt>{{ t('aiGrowth.candidate.price') }}</dt><dd>{{ item.price === null ? t('aiGrowth.unknown') : short(item.price) }}</dd></div>
                <div><dt>{{ t('aiGrowth.candidate.cost') }}</dt><dd>{{ item.cost === null ? s('noCost') : short(item.cost) }}</dd></div>
                <div :title="t('aiGrowth.candidate.leftHint')"><dt>{{ t('aiGrowth.candidate.left') }}</dt><dd>{{ item.left ? short(item.left.amount) : t('aiGrowth.unknown') }}</dd></div>
              </dl>
              <button v-if="item.url" type="button" class="vg-btn vg-btn--sm" @click="openLink(item.url)"><ExternalLink :size="14" /> {{ t('aiGrowth.candidate.link') }}</button>
              <span v-else></span>
            </li>
            <li v-for="item in view.ideas" :key="item.key" data-testid="supply-idea">
              <span class="aim-thumb"><Search :size="18" /></span>
              <div class="supply__what"><b>{{ ideaName(item) }} <span class="km-tag neutral">{{ s('fresh.idea') }}</span></b><p>{{ ideaWhy(item) }}</p></div>
              <span></span>
              <button v-if="canSource" type="button" class="vg-btn vg-btn--sm" :title="item.keyword" @click="findSource(item.keyword)"><Search :size="14" /> {{ t('aiGrowth.candidate.find') }}</button>
              <span v-else></span>
            </li>
          </ul>
          <p v-else class="vg-muted supply__note">{{ s('fresh.none') }}</p>
          <p v-if="view.dropped.noCost" class="vg-muted supply__note supply__foot">{{ s('fresh.dropped', { count: num(view.dropped.noCost) }) }}</p>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.supply { display: grid; gap: 16px; min-width: 0; }
.supply > * { min-width: 0; }
.supply__note { margin: 0; font-size: 13px; line-height: 1.6; }
.supply__gap { margin-bottom: 12px; }
.supply__foot { margin-top: 10px; }
.supply__days { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; font-size: 13px; color: var(--km-muted); }
.supply__days label { display: inline-flex; align-items: center; gap: 8px; }
.supply__days .vg-input { width: 64px; }
.supply__acts { display: flex; flex-wrap: wrap; gap: 8px; }
.supply__item { display: flex; align-items: center; gap: 12px; min-width: 200px; max-width: 520px; }
.supply__item > div { min-width: 0; }
.supply__item b, .supply__item small { display: block; }
.supply__item b { overflow: hidden; font-weight: 600; color: var(--km-text); white-space: nowrap; text-overflow: ellipsis; }
.supply__item small, .supply__sub { font-size: var(--km-size-caption); line-height: 1.5; color: var(--km-muted); white-space: normal; }
.supply__sub { display: block; }
.is-short { color: var(--km-warning); }
.is-loss { color: var(--km-danger); }
.supply__list { display: grid; grid-template-columns: 40px minmax(0, 1fr) auto auto; column-gap: 16px; margin: 0; padding: 0; list-style: none; }
.supply__list > li { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; align-items: center; padding: 14px 0; border-top: 1px solid var(--km-line); }
.supply__list > li:first-child { padding-top: 0; border-top: 0; }
.supply__list > li:last-child { padding-bottom: 0; }
.supply__what { min-width: 0; }
.supply__what > b { display: block; overflow: hidden; font-size: 14px; font-weight: 600; color: var(--km-text); white-space: nowrap; text-overflow: ellipsis; }
.supply__what p { margin: 4px 0 0; font-size: 13px; line-height: 1.5; color: var(--km-body); }
.supply__what .supply__care { color: var(--km-warning); }
.supply__facts { display: grid; grid-template-columns: repeat(3, minmax(88px, auto)); gap: 16px; margin: 0; text-align: right; white-space: nowrap; }
.supply__facts dt { font-size: var(--km-size-caption); color: var(--km-muted); }
.supply__facts dd { margin: 2px 0 0; font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--km-text); }
@media (max-width: 1000px) {
  .supply__list { grid-template-columns: 40px minmax(0, 1fr); }
  .supply__list > li { row-gap: 10px; }
  .supply__facts, .supply__list .vg-btn { grid-column: 2; justify-self: start; text-align: left; }
}
</style>
