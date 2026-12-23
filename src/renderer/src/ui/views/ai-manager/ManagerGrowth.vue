<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { Check, ChevronRight, CircleDollarSign, ExternalLink, Loader2, Package, PackagePlus, Pencil, Plus, Rocket, Search, Sparkles, TriangleAlert, Trophy, X } from 'lucide-vue-next'
import { recallPage, rememberPage } from '@/lib/pageCache'
import { GROWTH_SEARCH_MAX, type GrowthCandidate, type GrowthMain, type GrowthPatch, type GrowthResult, type GrowthSearch, type GrowthView } from '../../../../../shared/aiManagerGrowth'
import { sourcingIntent } from '../product-research/sourcing/sourcingIntent'
import { formatMoney, imgSrc, shortMoney } from './useAiManager'

/** 冲第一：离目标多远、哪些没填成本、这周看什么新款、主推款过没过关 */
const { t, locale } = useI18n()
const router = useRouter()
const result = ref<GrowthResult | null>(recallPage<GrowthResult>('ai-manager-growth') ?? null)
const view = computed(() => (result.value && !('empty' in result.value) ? (result.value as GrowthView) : null))
const offline = computed(() => Boolean(result.value && 'empty' in result.value && result.value.offline))
const busy = ref('')
const error = ref('')
const clean = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const form = reactive({ first: 0, second: 0 })
const editing = ref(false)
let alive = true
function apply(next: GrowthResult) {
  if (!alive) return
  result.value = next
  rememberPage('ai-manager-growth', next)
  if (!editing.value) [form.first, form.second] = next.settings.targets
}
async function call(key: string, run: () => Promise<GrowthResult> | undefined) {
  busy.value = key
  error.value = ''
  try {
    const next = await run()
    if (next) apply(next)
    return Boolean(next)
  } catch (cause) {
    error.value = clean(cause)
    return false
  } finally {
    busy.value = ''
  }
}
const load = () => call('load', () => window.api.contentHub.aiManagerGrowth?.())
const save = (key: string, patch: GrowthPatch) => call(key, () => window.api.contentHub.aiManagerGrowthSave?.(patch))
async function saveTargets() {
  if (await save('targets', { targets: [Number(form.first), Number(form.second)] })) { editing.value = false; [form.first, form.second] = result.value!.settings.targets }
}

let unsubscribe: (() => void) | undefined
onMounted(() => {
  if (result.value) apply(result.value)
  void load()
  unsubscribe = window.api.contentHub.onChanged?.((event: { kind?: string }) => { if (event?.kind === 'sync' && !busy.value) void load() })
})
onBeforeUnmount(() => { alive = false; unsubscribe?.() })

const money = (value: number) => formatMoney(value, view.value?.currency)
const short = (value: number) => `${shortMoney(value, locale.value)}${view.value?.currency ? ` ${view.value.currency}` : ''}`
const num = (value: number) => value.toLocaleString(locale.value)
const pct = (value: number, digits = 1) => `${Number((value * 100).toFixed(digits))}%`
const day = (value: string) => value.slice(5).replace('-', '/')
const kindName = (kind: string) => t(`aiGrowth.kind.${kind}`)
const hideBroken = (event: Event) => { (event.target as HTMLImageElement).style.visibility = 'hidden' }

/* 目标 */
const goal = computed(() => view.value?.goal)
const step = computed(() => (goal.value && goal.value.gmv30 >= goal.value.targets[0] ? 1 : 0))
const scale = computed(() => Math.max(goal.value?.targets[1] || 1, goal.value?.gmv30 || 0))
const left = computed(() => (goal.value ? goal.value.targets[step.value]! - goal.value.gmv30 : 0))
const trend = computed(() => (goal.value?.prev30 ? Math.round((goal.value.gmv30 / goal.value.prev30 - 1) * 100) : null))
const kindTotal = computed(() => (view.value?.kinds || []).reduce((total, row) => total + row.amount, 0))

/* 成本：先看前 10 */
const FIRST = 10
const allCost = ref(false)
const missing = computed(() => (allCost.value ? view.value?.missingCost || [] : (view.value?.missingCost || []).slice(0, FIRST)))

/* 新款候选 */
function why(item: GrowthCandidate) {
  const goods = item.goods
  if (goods) {
    const change = goods.growth && Math.abs(goods.growth.rate) >= 0.05 ? t(`aiGrowth.candidate.growth.${goods.growth.from}`, { change: t(`aiGrowth.candidate.growth.${goods.growth.rate > 0 ? 'up' : 'down'}`, { value: pct(Math.abs(goods.growth.rate), 0) }) }) : ''
    return [
      goods.gapUnits ? t('aiGrowth.candidate.gapUnits', { units: num(Math.round(goods.gapUnits)), kind: kindName(item.kind) }) : '',
      change,
      t('aiGrowth.candidate.match', { score: item.params.score ?? 0 }),
    ].filter(Boolean).join(' · ')
  }
  return t(`aiGrowth.candidate.why.${item.source}`, { ...item.params, units: num(Number(item.params.units) || 0), codes: item.params.codes ? ` (${item.params.codes})` : '', kind: kindName(item.kind) })
}
const unknown = () => t('aiGrowth.unknown')
function facts(item: GrowthCandidate) {
  const goods = item.goods!
  return [
    [t('aiGrowth.candidate.sales'), goods.sales === null ? unknown() : num(goods.sales)],
    [t('aiGrowth.candidate.cost'), goods.cost === null ? unknown() : short(goods.cost)],
    [t('aiGrowth.candidate.refs'), goods.refs === null ? unknown() : t('aiGrowth.candidate.refsUnit', { count: goods.refs })],
  ].map(([label, value]) => `${label} ${value}`).join(' · ')
}
async function answer(item: GrowthCandidate, value: 'yes' | 'no' | 'undo') {
  // 只有方向、没有具体货的：点「要」就带着词去找货源
  if (await save(`answer:${item.key}`, { answer: { key: item.key, value } }) && value === 'yes' && !item.goods && canSource) findSource(item)
}
const openSource = (url: string) => void window.api.shell.openExternal(url)

/* 每周自动搜新货源：默认关，只能在电脑上打开 */
const locked = !/Electron/i.test(navigator.userAgent)
const searchOpen = ref(false)
const searchOn = computed(() => Boolean(view.value?.settings.search?.ali || view.value?.settings.search?.feigua))
const saveSearch = (search: Partial<GrowthSearch>) => save('search', { search })
const candidateName = (item: GrowthCandidate) => (item.source === 'gap' && item.pattern ? t('aiGrowth.candidate.name', { pattern: t(`aiGrowth.pattern.${item.pattern}`), kind: kindName(item.kind) }) : item.title || kindName(item.kind))
const canSource = Boolean(window.api.sourcingPick)
function findSource(item: GrowthCandidate) {
  sourcingIntent.value = { keyword: item.keyword, at: Date.now(), kind: '1688search' }
  void router.push({ name: 'product-research' })
}

/* 主推款 */
const pick = ref('')
const picked = computed(() => view.value?.mainOptions.find((item) => item.code.toLowerCase() === pick.value.trim().toLowerCase()))
async function addMain() {
  if (picked.value && await save('main', { main: { code: picked.value.code, on: true } })) pick.value = ''
}
const GATES = ['trial', 'push', 'scale'] as const
const gateDone = (item: GrowthMain, gate: (typeof GATES)[number]) => item.verdict === 'done' || GATES.indexOf(gate) < GATES.indexOf(item.gate)
const TONE = { go: 'info', wait: 'info', swap: 'danger', cost: 'warning', done: 'success', nodata: 'neutral' } as const
function say(item: GrowthMain) {
  const values = { left: Math.max(0, (item.gate === 'trial' ? 10 : 30) - item.videos), sold: item.soldFirst10, rate: item.clickToBuy === null ? '—' : pct(item.clickToBuy), roi: item.roi?.toFixed(2) ?? '—', line: item.breakEvenRoi?.toFixed(2) ?? '—', days: item.orders7.filter((orders) => orders >= 10).length }
  const key = item.verdict === 'wait' && item.gate !== 'scale' && !values.left ? 'waitAds' : item.verdict
  return t(`aiGrowth.main.say.${item.gate}.${key}`, values)
}
</script>

<template>
  <section class="grow" data-testid="ai-manager-growth">
    <div v-if="error" class="vg-notice vg-notice--danger">{{ error }}</div>
    <p v-if="!result && busy" class="vg-muted grow__note"><Loader2 :size="14" class="vg-spin" /> {{ t('aiGrowth.loading') }}</p>
    <div v-if="result && !view" class="aim-card"><div class="vg-empty"><Trophy :size="28" /><p>{{ t(offline ? 'aiGrowth.offline' : 'aiGrowth.empty') }}</p><button v-if="!offline" type="button" class="vg-btn vg-btn--sm" @click="router.push('/plugins/seller-inventory')">{{ t('aiGrowth.goSync') }}</button></div></div>

    <template v-if="view && goal">
      <div v-if="view.staleShops.length" class="km-banner warning"><TriangleAlert :size="16" /> {{ t('aiGrowth.stale', { shops: view.staleShops.join('、') }) }}</div>

      <!-- 目标 -->
      <div class="aim-card" data-testid="growth-goal">
        <div class="aim-card__hd">
          <h3><Trophy :size="18" /> {{ t('aiGrowth.goal.title') }}</h3>
          <span class="aim-card__meta vg-num" :title="t('aiGrowth.goal.gmvHint')">{{ day(goal.from) }}–{{ day(goal.to) }}</span>
          <button v-if="!editing" type="button" class="vg-btn vg-btn--sm vg-btn--ghost aim-card__right" data-testid="growth-edit" @click="editing = true"><Pencil :size="14" /> {{ t('aiGrowth.goal.edit') }}</button>
        </div>
        <div class="aim-card__bd grow__goal">
          <form v-if="editing" class="grow__form" @submit.prevent="saveTargets">
            <label>{{ t('aiGrowth.goal.first') }} ({{ view.currency }})<input id="growth-first" v-model.number="form.first" class="vg-input vg-input--sm" type="number" min="1" required /></label>
            <label>{{ t('aiGrowth.goal.second') }} ({{ view.currency }})<input id="growth-second" v-model.number="form.second" class="vg-input vg-input--sm" type="number" min="1" required /></label>
            <button type="submit" class="vg-btn vg-btn--sm" :disabled="busy === 'targets'"><Check :size="14" /> {{ t('aiGrowth.save') }}</button>
            <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" @click="editing = false; [form.first, form.second] = view.settings.targets">{{ t('aiGrowth.cancel') }}</button>
          </form>
          <div class="grow__now">
            <b class="vg-num" :title="`${money(goal.gmv30)} · ${t('aiGrowth.goal.gmvHint')}`">{{ short(goal.gmv30) }}</b>
            <span>{{ left > 0 ? t('aiGrowth.goal.left', { step: t(step ? 'aiGrowth.goal.second' : 'aiGrowth.goal.first'), left: short(left) }) : t('aiGrowth.goal.reached') }}</span>
            <span v-if="trend !== null" class="vg-num" :class="trend >= 0 ? 'is-up' : 'is-down'">{{ trend >= 0 ? '+' : '' }}{{ trend }}% <small>{{ t('aiGrowth.goal.vsPrev') }}</small></span>
          </div>
          <div class="grow__track">
            <div class="aim-bar"><i :style="{ width: `${(goal.gmv30 / scale) * 100}%` }"></i><u v-for="(target, index) in goal.targets" :key="index" :style="{ left: `calc(${(target / scale) * 100}% - 2px)` }"></u></div>
            <span v-for="(target, index) in goal.targets" :key="index" class="vg-num" :class="{ 'is-end': index === 1 }" :style="index === 1 ? undefined : { left: `${(target / scale) * 100}%` }">{{ t(index ? 'aiGrowth.goal.second' : 'aiGrowth.goal.first') }} {{ shortMoney(target, locale) }}</span>
          </div>
          <p v-if="goal.days < 30" class="vg-muted grow__note">{{ t('aiGrowth.goal.partial', { days: goal.days }) }}</p>

          <div class="grow__split">
            <div>
              <h4>{{ t('aiGrowth.goal.from') }}</h4>
              <ul class="grow__channels">
                <li v-for="item in goal.channels" :key="item.key"><span>{{ t(`aiGrowth.channel.${item.key}`) }}</span><div class="aim-bar"><i :style="{ width: `${item.share * 100}%` }"></i></div><b class="vg-num">{{ pct(item.share) }}</b><small class="vg-num" :title="money(item.amount)">{{ shortMoney(item.amount, locale) }}</small></li>
              </ul>
            </div>
            <div class="vg-table-wrap">
              <table class="vg-table vg-table--compact">
                <thead><tr :title="t('aiGrowth.goal.kindsHint')"><th>{{ t('aiGrowth.goal.kinds') }}</th><th class="num">{{ t('aiGrowth.goal.units') }}</th><th class="num">{{ t('aiGrowth.goal.amount') }}</th><th class="num">{{ t('aiGrowth.goal.share') }}</th></tr></thead>
                <tbody><tr v-for="row in view.kinds" :key="row.kind"><td>{{ kindName(row.kind) }}</td><td class="num">{{ num(row.units) }}</td><td class="num" :title="money(row.amount)">{{ shortMoney(row.amount, locale) }}</td><td class="num">{{ kindTotal ? pct(row.amount / kindTotal) : '—' }}</td></tr></tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <!-- 补货：清单在「商品」页 -->
      <div class="km-banner grow__moved" data-testid="growth-restock"><PackagePlus :size="16" /> {{ t('aiGrowth.supply.moved') }}<button type="button" class="vg-btn vg-btn--sm" @click="router.push({ path: '/ai-manager', query: { tab: 'products', list: 'restock' } })">{{ t('aiGrowth.supply.open') }} <ChevronRight :size="14" /></button></div>

      <!-- 缺成本 -->
      <div class="aim-card" data-testid="growth-cost">
        <div class="aim-card__hd"><h3><CircleDollarSign :size="18" /> {{ t('aiGrowth.cost.title') }} <i v-if="view.missingCostTotal" class="aim-count">{{ view.missingCostTotal }}</i></h3></div>
        <div class="aim-card__bd">
          <div v-if="view.uncostedKinds.length" class="km-banner warning grow__check"><TriangleAlert :size="16" /> {{ t('aiGrowth.cost.kinds', { kinds: view.uncostedKinds.map(kindName).join('、') }) }}</div>
          <template v-if="view.missingCost.length">
            <div class="vg-table-wrap">
              <table class="vg-table">
                <thead><tr><th>{{ t('aiGrowth.product') }}</th><th class="num">{{ t('aiGrowth.cost.units') }}</th><th class="num">{{ t('aiGrowth.cost.amount') }}</th><th></th></tr></thead>
                <tbody>
                  <tr v-for="item in missing" :key="item.key">
                    <td><div class="grow__item"><span class="aim-thumb"><img v-if="item.image" :src="imgSrc(item.image)" alt="" loading="lazy" @error="hideBroken" /><Package v-else :size="18" /></span><div><b :title="item.title">{{ item.code || item.title }}</b><small>{{ kindName(item.kind) }}</small></div></div></td>
                    <td class="num">{{ num(item.units30) }}</td>
                    <td class="num">{{ money(item.amount30) }}</td>
                    <td class="num"><button type="button" class="vg-btn vg-btn--sm" @click="router.push(item.route)">{{ t('aiGrowth.cost.fill') }} <ChevronRight :size="14" /></button></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <button v-if="view.missingCost.length > FIRST" type="button" class="vg-link grow__more" @click="allCost = !allCost">{{ allCost ? t('aiGrowth.less') : t('aiGrowth.all', { count: view.missingCost.length }) }}</button>
          </template>
          <p v-else class="vg-muted grow__note">{{ t('aiGrowth.cost.none') }}</p>
        </div>
      </div>

      <!-- 新款候选 -->
      <div class="aim-card" data-testid="growth-candidates">
        <div class="aim-card__hd"><h3><Sparkles :size="18" /> {{ t('aiGrowth.candidate.title') }}</h3><span class="aim-card__meta">{{ t('aiGrowth.candidate.meta') }}</span>
          <button v-if="view.settings.search && (!locked || searchOn)" type="button" class="vg-switch aim-card__right" :class="{ 'is-on': searchOn }" :aria-expanded="searchOpen" data-testid="growth-search" @click="searchOpen = !searchOpen"><span class="vg-switch__track"></span>{{ t('aiGrowth.candidate.search.title') }}</button>
        </div>
        <div class="aim-card__bd">
          <div v-if="searchOpen" class="grow__form grow__check" data-testid="growth-search-form">
            <label v-for="key in (['ali', 'feigua'] as const)" :key="key"><input type="checkbox" :checked="view.settings.search[key]" :disabled="busy === 'search' || (locked && !view.settings.search[key])" :data-testid="`growth-search-${key}`" @change="saveSearch({ [key]: ($event.target as HTMLInputElement).checked })" />{{ t(`aiGrowth.candidate.search.${key}`) }}</label>
            <label>{{ t('aiGrowth.candidate.search.perWeek') }}<select class="vg-select vg-select--sm" :value="view.settings.search.perWeek" :disabled="locked || busy === 'search'" @change="saveSearch({ perWeek: Number(($event.target as HTMLSelectElement).value) })"><option v-for="count in GROWTH_SEARCH_MAX" :key="count" :value="count">{{ t('aiGrowth.candidate.search.times', { count }) }}</option></select></label>
            <span v-if="locked">{{ t('aiGrowth.candidate.search.desktopOnly') }}</span>
            <span v-else-if="view.searched && (view.searched.used || view.searched.note)">{{ view.searched.running ? t('aiGrowth.candidate.search.running') : [view.searched.used ? t('aiGrowth.candidate.search.used', { used: view.searched.used }) : '', view.searched.note].filter(Boolean).join(' · ') }}</span>
          </div>
          <ul v-if="view.candidates.length" class="grow__candidates">
            <li v-for="item in view.candidates" :key="item.key" :class="{ 'is-no': item.answer === 'no' }" :data-testid="`growth-candidate-${item.source}`">
              <span class="aim-thumb"><img v-if="item.image" :src="imgSrc(item.image)" alt="" loading="lazy" @error="hideBroken" /><Sparkles v-else :size="18" /></span>
              <div class="grow__what">
                <b :title="candidateName(item)">{{ candidateName(item) }}</b>
                <p>{{ why(item) }}</p>
                <small v-if="item.goods" class="vg-num">{{ facts(item) }}</small>
                <p v-if="item.goods?.unsure" class="grow__care">{{ t('aiGrowth.candidate.unsure') }}</p>
                <p v-if="item.care" class="grow__care">{{ t(`aiGrowth.candidate.care.${item.care}`) }}</p>
              </div>
              <div class="grow__prices">
                <div class="grow__price"><small>{{ t('aiGrowth.candidate.price') }}</small><b class="vg-num">{{ item.price.low === item.price.high ? short(item.price.high) : `${shortMoney(item.price.low, locale)}–${short(item.price.high)}` }}</b></div>
                <div v-if="item.goods" class="grow__price" :title="t('aiGrowth.candidate.leftHint')"><small>{{ t('aiGrowth.candidate.left') }}</small><b class="vg-num">{{ item.goods.profit ? `${short(item.goods.profit.amount)} (${pct(item.goods.profit.rate, 0)})` : t('aiGrowth.unknown') }}</b></div>
              </div>
              <div class="grow__acts">
                <template v-if="item.answer === 'yes'">
                  <span v-if="item.goods" class="km-tag success">{{ t('aiGrowth.candidate.added') }}</span>
                  <button v-if="item.goods" type="button" class="vg-btn vg-btn--sm" @click="router.push({ name: 'product-research' })">{{ t('aiGrowth.candidate.go') }} <ChevronRight :size="14" /></button>
                  <button v-else-if="canSource" type="button" class="vg-btn vg-btn--sm" :title="item.keyword" @click="findSource(item)"><Search :size="14" /> {{ t('aiGrowth.candidate.find') }}</button>
                </template>
                <template v-else-if="item.answer === 'no'">
                  <small>{{ t('aiGrowth.candidate.skipped') }}</small>
                  <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="Boolean(busy)" @click="answer(item, 'undo')">{{ t('aiGrowth.candidate.undo') }}</button>
                </template>
                <template v-else>
                  <button v-if="item.goods?.url" type="button" class="vg-btn vg-btn--sm vg-btn--ghost" @click="openSource(item.goods.url)"><ExternalLink :size="14" /> {{ t('aiGrowth.candidate.link') }}</button>
                  <button type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" data-testid="growth-candidate-yes" @click="answer(item, 'yes')"><Loader2 v-if="busy === `answer:${item.key}`" :size="14" class="vg-spin" /><Check v-else :size="14" /> {{ t('aiGrowth.candidate.yes') }}</button>
                  <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="Boolean(busy)" data-testid="growth-candidate-no" @click="answer(item, 'no')"><X :size="14" /> {{ t('aiGrowth.candidate.no') }}</button>
                </template>
              </div>
            </li>
          </ul>
          <p v-else class="vg-muted grow__note">{{ t('aiGrowth.candidate.none') }}</p>
        </div>
      </div>

      <!-- 主推款 -->
      <div class="aim-card" data-testid="growth-mains">
        <div class="aim-card__hd">
          <h3><Rocket :size="18" /> {{ t('aiGrowth.main.title') }}</h3>
          <span class="aim-card__meta">{{ t('aiGrowth.main.meta') }}</span>
          <form class="aim-card__right grow__add" @submit.prevent="addMain">
            <input id="growth-main" v-model="pick" class="vg-input vg-input--sm" list="growth-main-options" autocomplete="off" :placeholder="t('aiGrowth.main.pick')" />
            <datalist id="growth-main-options"><option v-for="item in view.mainOptions" :key="item.code" :value="item.code">{{ kindName(item.kind) }} · {{ item.title }}</option></datalist>
            <button type="submit" class="vg-btn vg-btn--sm" :disabled="!picked || busy === 'main'" data-testid="growth-main-add"><Plus :size="14" /> {{ t('aiGrowth.main.add') }}</button>
          </form>
        </div>
        <div class="aim-card__bd">
          <ul v-if="view.mains.length" class="grow__mains">
            <li v-for="item in view.mains" :key="item.code">
              <span class="aim-thumb"><img v-if="item.image" :src="imgSrc(item.image)" alt="" loading="lazy" @error="hideBroken" /><Package v-else :size="18" /></span>
              <div class="grow__what">
                <div class="grow__name"><b :title="item.title">{{ item.code }}</b><small>{{ kindName(item.kind) }}</small><span class="km-tag" :class="TONE[item.verdict]">{{ t(`aiGrowth.main.verdict.${item.verdict}`) }}</span></div>
                <p>{{ say(item) }}</p>
                <small class="vg-num">{{ t('aiGrowth.main.facts', { videos: num(item.videos), sold: num(item.soldVideos), roi: item.roi?.toFixed(2) ?? '—', line: item.breakEvenRoi ? `${item.breakEvenGuess ? '≈' : ''}${item.breakEvenRoi.toFixed(2)}` : t('aiGrowth.unknown'), orders: item.orders7.join(' · ') }) }}</small>
              </div>
              <ol class="grow__gates"><li v-for="gate in GATES" :key="gate" :class="{ 'is-done': gateDone(item, gate), 'is-now': item.gate === gate && item.verdict !== 'done' }" :title="t(`aiGrowth.main.rule.${gate}`)"><Check v-if="gateDone(item, gate)" :size="13" />{{ t(`aiGrowth.main.gate.${gate}`) }}</li></ol>
              <button type="button" class="vg-icon-btn" :title="t('aiGrowth.main.remove')" :aria-label="t('aiGrowth.main.remove')" :disabled="busy === 'main'" @click="save('main', { main: { code: item.code, on: false } })"><X :size="16" /></button>
            </li>
          </ul>
          <p v-else class="vg-muted grow__note">{{ t('aiGrowth.main.none') }}</p>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.grow { display: grid; gap: 16px; min-width: 0; }
.grow > * { min-width: 0; }
.grow__note { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; line-height: 1.6; }
.grow__moved { flex-wrap: wrap; }
.grow__moved .vg-btn { margin-left: auto; }
.grow__check { margin-bottom: 12px; }
.grow__more { align-self: flex-start; margin-top: 10px; font-size: 13px; }
.grow__goal { gap: 18px; }
.grow h4 { margin: 0 0 10px; font-size: var(--km-size-label); font-weight: var(--km-weight-label); color: var(--km-muted); }
.grow__now { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 16px; font-size: 14px; color: var(--km-body); }
.grow__now > b { font-size: var(--km-size-metric); font-weight: var(--km-weight-metric); line-height: var(--km-line-metric); color: var(--km-text); }
.grow__now small { font-size: 13px; color: var(--km-muted); }
.grow__track { position: relative; padding-bottom: 26px; }
.grow__track > span { position: absolute; top: 14px; transform: translateX(-50%); font-size: var(--km-size-caption); color: var(--km-muted); white-space: nowrap; }
.grow__track > span.is-end { right: 0; transform: none; }
.grow__split { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 28px; }
.grow__channels { display: grid; grid-template-columns: auto minmax(60px, 1fr) auto auto; gap: 14px 12px; margin: 0; padding: 0; list-style: none; font-size: 14px; color: var(--km-body); }
.grow__channels li { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; align-items: center; }
.grow__channels b, .grow__channels small { text-align: right; color: var(--km-text); font-weight: 600; }
.grow__channels small { font-size: 13px; font-weight: 400; color: var(--km-muted); }
.grow__form, .grow__add { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; font-size: 13px; color: var(--km-muted); }
.grow__form label { display: inline-flex; align-items: center; gap: 8px; }
.grow__form .vg-input { width: 160px; }
.grow__add { gap: 8px; }
.grow__add .vg-input { width: 180px; }
.grow__item { display: flex; align-items: center; gap: 12px; min-width: 200px; max-width: 460px; }
.grow__item > div { min-width: 0; }
.grow__item b, .grow__item small { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.grow__item b { font-weight: 600; color: var(--km-text); }
.grow__item small { font-size: var(--km-size-caption); color: var(--km-muted); }
.grow__candidates, .grow__mains { display: grid; margin: 0; padding: 0; list-style: none; column-gap: 16px; }
.grow__candidates { grid-template-columns: 40px minmax(0, 1fr) auto auto; }
.grow__mains { grid-template-columns: 40px minmax(0, 1fr) auto auto; }
.grow__candidates > li, .grow__mains > li { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; align-items: center; padding: 14px 0; border-top: 1px solid var(--km-line); }
.grow__candidates > li:first-child, .grow__mains > li:first-child { padding-top: 0; border-top: 0; }
.grow__candidates > li:last-child, .grow__mains > li:last-child { padding-bottom: 0; }
.grow__what { min-width: 0; }
.grow__what > b { display: block; overflow: hidden; font-size: 14px; font-weight: 600; color: var(--km-text); white-space: nowrap; text-overflow: ellipsis; }
.grow__what p { margin: 4px 0 0; font-size: 13px; line-height: 1.5; color: var(--km-body); }
.grow__what > small { display: block; margin-top: 4px; font-size: var(--km-size-caption); line-height: 1.5; color: var(--km-muted); }
.grow__what .grow__care { color: var(--km-warning); }
.grow__candidates .is-no .aim-thumb, .grow__candidates .is-no .grow__what, .grow__candidates .is-no .grow__prices { opacity: .5; }
.grow__acts { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; }
.grow__acts small { font-size: var(--km-size-caption); color: var(--km-muted); }
.grow__prices { display: grid; gap: 6px; }
.grow__name { display: flex; align-items: center; gap: 8px; font-size: 14px; color: var(--km-text); }
.grow__name small { font-size: var(--km-size-caption); color: var(--km-muted); }
.grow__price { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; white-space: nowrap; }
.grow__price small { font-size: var(--km-size-caption); color: var(--km-muted); }
.grow__price b { font-size: 14px; font-weight: 600; color: var(--km-text); }
.grow__gates { display: flex; justify-content: flex-end; gap: 6px; margin: 0; padding: 0; list-style: none; }
.grow__gates li { display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 10px; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); font-size: 13px; color: var(--km-muted); white-space: nowrap; }
.grow__gates li.is-done { color: var(--km-text); }
.grow__gates li.is-now { background: var(--km-raised); color: var(--km-text); font-weight: 600; }
@media (max-width: 1000px) { .grow__split { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .grow__candidates, .grow__mains { grid-template-columns: 40px minmax(0, 1fr) auto; }
  .grow__candidates > li, .grow__mains > li { row-gap: 10px; }
  .grow__candidates .grow__what { grid-column: 2 / -1; }
  .grow__prices { grid-column: 2 / -1; grid-template-columns: repeat(2, auto); justify-content: start; gap: 16px; }
  .grow__price { align-items: flex-start; }
  .grow__candidates .grow__acts { grid-column: 2 / -1; justify-content: flex-start; }
  .grow__mains > li { grid-template-areas: 'pic what close' '. gates gates'; }
  .grow__mains .aim-thumb { grid-area: pic; }
  .grow__mains .grow__what { grid-area: what; }
  .grow__mains .vg-icon-btn { grid-area: close; }
  .grow__gates { grid-area: gates; justify-content: flex-start; }
}
</style>
