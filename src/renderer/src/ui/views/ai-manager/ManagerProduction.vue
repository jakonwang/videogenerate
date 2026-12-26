<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { ChevronDown, Clapperboard, X } from 'lucide-vue-next'
import ProductSelectDialog, { type ProductOption } from '@/ui/components/ProductSelectDialog.vue'
import { CREDITS_PER_YUAN } from '../../../../../shared/aiSpend'
import { DAILY_PRODUCTION_MAX, PRODUCTION_CREDITS_MAX, PRODUCTION_KIND_MAX, PRODUCT_PER_DAY_MAX, allocateProduction, isMainKind, normalizeDailyProduction, productionKindLimits, type DailyProductionSettings, type ProductionKinds, type ProductionSkip } from '../../../../../shared/dailyProduction'
import { COLLECT_MAX_YUAN } from '../../../../../shared/referenceCollect'
import { SHOOT_KINDS, VIRAL_KIND_RULES, shootKindOf, type ViralKind } from '../../../../../shared/viralKinds'
import type { useAiManager } from './useAiManager'
import { useStockPanel } from './useStockPanel'

/** 设置 · 每天出片：一天做几条、哪些款，平均分；打开和加量先说清楚大约花多少再存 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const router = useRouter()
const { state, save } = props.manager
// 网页连着旧版电脑时没有品类设置，补上默认的
const settings = computed(() => normalizeDailyProduction(state.value!.settings.production))
const view = computed(() => state.value!.production)
const rows = computed(() => view.value?.rows || [])
/** 大小没写、画太大失败过的款：点了去商品库填 */
const needSize = computed(() => rows.value.filter((row) => row.needSize))
/** 会花点数的设置只能在电脑上改（网页转过来的后台也不收），网页上只能把它关掉 */
const locked = !/Electron/i.test(navigator.userAgent)

const PRESETS = [20, 50, 100]
const num = (value: number) => Math.round(value).toLocaleString()

// 点了马上显示：存完还要重读整页状态，可能要好几秒。存的时候又改了别的，攒着接着存，只传改过的那几项
const draft = shallowRef<DailyProductionSettings>(settings.value)
let queued: Partial<DailyProductionSettings> | null = null
let saving = false
watch(settings, (value) => { if (!saving) draft.value = value })
async function push(patch: Partial<DailyProductionSettings>) {
  draft.value = { ...draft.value, ...patch }
  queued = { ...queued, ...patch }
  if (saving) return
  saving = true
  try {
    while (queued) {
      const sent: Partial<DailyProductionSettings> = queued
      queued = null
      if (!(await save({ production: sent as DailyProductionSettings }))) break
    }
  } finally {
    queued = null
    saving = false
    draft.value = settings.value
  }
}

/** 先挑图再拍：旧版电脑、网页没有图库就不放这一行 */
const stock = useStockPanel(() => settings.value.pickFirst)
const { panel: stockPanel } = stock
const toLook = computed(() => (draft.value.pickFirst && stockPanel.value?.needsYou ? stockPanel.value.waiting.length : 0))
const togglePick = () => (draft.value.pickFirst ? void push({ pickFirst: false }) : ask('pick', { pickFirst: true }))

/** 正在输入的数字；null = 没在输入，显示存着的 */
const typed = ref<string | null>(null)
const toCount = (text: string) => {
  const value = Math.round(Number(text))
  return text.trim() && Number.isFinite(value) ? Math.min(DAILY_PRODUCTION_MAX, Math.max(1, value)) : null
}
const count = computed(() => (typed.value === null ? null : toCount(typed.value)) ?? draft.value.perDay)

/** 等你确认的改动：打开，或者开着的时候加量 */
const asking = ref<{ kind: 'on' | 'more' | 'pick'; patch: Partial<DailyProductionSettings> } | null>(null)
const okButton = ref<HTMLButtonElement | null>(null)
function ask(kind: 'on' | 'more' | 'pick', patch: Partial<DailyProductionSettings>) {
  asking.value = { kind, patch }
  void nextTick(() => okButton.value?.focus())
}
function closeAsk() {
  asking.value = null
  typed.value = null
}
function confirmAsk() {
  const patch = asking.value?.patch
  closeAsk()
  if (patch) void push(patch)
}
const toggle = () => (draft.value.enabled ? void push({ enabled: false }) : ask('on', { enabled: true }))
function setCount(text: string) {
  const next = toCount(text)
  if (next === null || next === draft.value.perDay) { typed.value = null; return }
  if (draft.value.enabled && next > draft.value.perDay) { typed.value = String(next); ask('more', { perDay: next }); return }
  typed.value = null
  void push({ perDay: next })
}
function setParallel(input: HTMLInputElement) {
  const next = Math.round(Number(input.value))
  if (!input.value.trim() || !Number.isFinite(next)) { input.value = String(draft.value.parallel); return }
  const parallel = Math.min(6, Math.max(1, next))
  input.value = String(parallel)
  if (parallel !== draft.value.parallel) void push({ parallel })
}
function setProductMax(input: HTMLInputElement) {
  const next = Math.round(Number(input.value))
  const productMax = input.value.trim() && Number.isFinite(next) ? Math.min(PRODUCT_PER_DAY_MAX, Math.max(1, next)) : draft.value.productMax
  input.value = String(productMax)
  if (productMax !== draft.value.productMax) void push({ productMax })
}
/** 自动找爆款参考：0 = 不花钱，只用本机已有的 */
function setCollectYuan(input: HTMLInputElement) {
  const next = Number(input.value)
  const maxYuan = input.value.trim() && Number.isFinite(next) ? Math.min(COLLECT_MAX_YUAN, Math.max(0, Math.round(next * 100) / 100)) : draft.value.collect.maxYuan
  input.value = String(maxYuan)
  if (maxYuan !== draft.value.collect.maxYuan) void push({ collect: { ...draft.value.collect, maxYuan } })
}
/** 空着或 0 = 不限 */
function setMaxCredits(input: HTMLInputElement) {
  const next = Math.round(Number(input.value))
  const maxCredits = Number.isFinite(next) ? Math.min(PRODUCTION_CREDITS_MAX, Math.max(0, next)) : draft.value.maxCredits
  input.value = maxCredits ? String(maxCredits) : ''
  if (maxCredits !== draft.value.maxCredits) void push({ maxCredits })
}

/* 哪些品类：默认只有耳环，别的先少做几条试 */
function setKind(kind: ViralKind, patch: Partial<ProductionKinds[ViralKind]>) {
  void push({ kinds: { ...draft.value.kinds, [kind]: { ...draft.value.kinds[kind], ...patch } } })
}
function setKindCount(kind: ViralKind, input: HTMLInputElement) {
  const next = Math.round(Number(input.value))
  const perDay = input.value.trim() && Number.isFinite(next) ? Math.min(PRODUCTION_KIND_MAX, Math.max(1, next)) : draft.value.kinds[kind].perDay
  input.value = String(perDay)
  if (perDay !== draft.value.kinds[kind].perDay) setKind(kind, { perDay })
}
const limitedKinds = computed(() => SHOOT_KINDS.filter((kind) => !isMainKind(kind) && draft.value.kinds[kind].enabled))
const kindSkip = (product: { type?: string; name?: string }): ProductionSkip | undefined => (draft.value.kinds[shootKindOf(product)].enabled ? undefined : 'kind_off')

/* 哪些款：空 = 全部。后台只给在做的款，挑款时再读一遍商品库，没在做的才勾得上 */
const picking = ref(false)
const library = shallowRef<Array<{ id: string; name: string; type?: string; coverImagePath?: string }> | null>(null)
async function openPicker() {
  try { library.value = await window.api.products.list() } catch { library.value = null }
  picking.value = true
}
/** 选的款刚改、后台还没按新的重算 */
const stale = computed(() => draft.value.productIds.join() !== settings.value.productIds.join() || JSON.stringify(draft.value.kinds) !== JSON.stringify(settings.value.kinds))
const chosen = computed(() => rows.value.filter((row) => !draft.value.productIds.length || draft.value.productIds.includes(row.productId)))
const ready = computed(() => chosen.value.filter((row) => !row.skip))
type Choice = ProductOption & { skip?: ProductionSkip; known: boolean }
const offKind = (item: Choice) => item.skip === 'kind_off' || item.skip === 'not_jewelry'
const choices = computed<Choice[]>(() => {
  const list: Choice[] = rows.value.map((row) => ({ id: row.productId, name: row.name || row.productId, imageUrl: row.imageUrl, skip: row.skip, known: true }))
  const seen = new Set(list.map((item) => item.id))
  for (const item of library.value || []) if (!seen.has(item.id)) list.push({ id: item.id, name: item.name || item.id, imageUrl: item.coverImagePath, skip: kindSkip(item), known: false })
  const rank = (item: Choice) => (offKind(item) ? 2 : item.skip ? 1 : 0)
  return list.sort((a, b) => rank(a) - rank(b))
})
/** 「全部」里有哪些：亏钱的店长自己不会做，要你亲自勾 */
const inAll = (item: Choice) => !offKind(item) && item.skip !== 'losing'
const pickedIds = computed(() => choices.value.filter((item) => (draft.value.productIds.length ? draft.value.productIds.includes(item.id) : inAll(item))).map((item) => item.id))
const skipText = (skip: ProductionSkip) => t(`aiManager.production.skip.${skip}`)
const choice = (product: ProductOption) => product as Choice
const blocked = (product: ProductOption) => (offKind(choice(product)) ? skipText(choice(product).skip!) : '')
const note = (product: ProductOption) => {
  const { skip, known } = choice(product)
  if (skip === 'losing') return t('aiManager.production.losingPick')
  return skip ? skipText(skip) : known ? t('aiManager.production.canMake') : t('aiManager.production.notPicked')
}
function pick(ids: string[]) {
  // 正好是「全部」就存成全部，以后新上的款也算；读不到商品库时不敢当成全部
  const whole = (library.value || !draft.value.productIds.length) && choices.value.every((item) => ids.includes(item.id) === inAll(item))
  const next = whole ? [] : ids
  if (next.join() !== draft.value.productIds.join()) void push({ productIds: next })
}
const skipped = computed(() => {
  const groups = new Map<ProductionSkip, number>()
  // 缺尺寸的下面单独列，能点进去填
  for (const row of chosen.value) if (row.skip && row.skip !== 'need_size') groups.set(row.skip, (groups.get(row.skip) || 0) + 1)
  return [...groups].map(([skip, products]) => t('aiManager.production.skipGroup', { reason: skipText(skip), products })).join(t('aiManager.production.sep'))
})

/** 每款分到几条；还在重算、没有能做的款时是空的 */
const plan = computed(() => (stale.value ? [] : [...allocateProduction(count.value, ready.value.map((row) => ({ id: row.productId, started: row.taken ?? row.started, kind: row.kind })), productionKindLimits(draft.value.kinds), draft.value.productMax).values()]))
/** 实际能做几条：每款有上限，款少就做不满；算不出来时按你定的数 */
const amount = computed(() => (plan.value.length ? plan.value.reduce((sum, each) => sum + each, 0) : count.value))
const capped = computed(() => (amount.value < count.value ? t('aiManager.production.capped', { each: draft.value.productMax, count: amount.value }) : ''))
/** 30 条分给 20 款：10 款各 2 条、10 款各 1 条 */
const preview = computed(() => {
  if (stale.value) return t('aiManager.loading')
  if (!ready.value.length) return t('aiManager.production.noProducts')
  const groups = new Map<number, number>()
  for (const each of plan.value) groups.set(each, (groups.get(each) || 0) + 1)
  const idle = groups.get(0) || 0
  const parts = [...groups].filter(([each]) => each > 0).sort((a, b) => b[0] - a[0]).map(([each, products]) => t('aiManager.production.each', { products, count: each }))
  const text = t('aiManager.production.split', { count: amount.value, products: plan.value.length - idle, parts: parts.join(t('aiManager.production.sep')) })
  return idle ? `${text}${t('aiManager.production.idle', { products: idle })}` : text
})
const cost = computed(() => {
  const per = view.value?.perClip
  if (!per) return null
  const hours = (amount.value * per.minutes) / draft.value.parallel / 60
  return { images: num(amount.value * per.images), videos: num(amount.value * per.videos), hours: hours >= 10 ? num(hours) : String(Math.max(0.1, Math.round(hours * 10) / 10)), tooLong: hours > 24, estimated: per.estimated }
})
/** 先挑图再拍：现在的图够出几条，没有这一项就不显示 */
const stockReady = computed(() => (draft.value.pickFirst ? view.value?.stockReady : undefined))
const capacity = computed(() => view.value?.publishCapacity || 0)
// 客户走云端扣点数，不花平台积分：读不到花费就不显示这一项
const showCredits = ref(false)
void window.api.contentHub.aiManagerSpend?.().then((spend) => { showCredits.value = Boolean(spend) }, () => undefined)
</script>

<template>
  <div class="vg-card aim-prod" data-testid="ai-manager-production">
    <header>
      <h3><Clapperboard :size="16" /> {{ t('aiManager.production.title') }}</h3>
      <button type="button" class="vg-switch" :class="{ 'is-on': draft.enabled }" role="switch" :aria-checked="draft.enabled" :aria-label="t('aiManager.production.title')" :disabled="locked && !draft.enabled" data-testid="ai-manager-production-toggle" @click="toggle"><span class="vg-switch__track"></span></button>
    </header>
    <p class="vg-muted">{{ t('aiManager.production.desc') }}<template v-if="locked"> {{ t('aiManager.production.desktopOnly') }}</template></p>

    <div class="aim-prod__line">
      <label for="aim-prod-count">{{ t('aiManager.production.perDay') }}</label>
      <div class="aim-prod__count">
        <button v-for="preset in PRESETS" :key="preset" type="button" class="vg-chip" :class="{ 'is-active': count === preset }" :aria-pressed="count === preset" :disabled="locked" :data-testid="`ai-manager-production-preset-${preset}`" @mousedown.prevent @click="setCount(String(preset))">{{ preset }}</button>
        <input id="aim-prod-count" class="vg-input vg-input--sm" type="number" min="1" :max="DAILY_PRODUCTION_MAX" inputmode="numeric" :value="typed ?? draft.perDay" :disabled="locked" data-testid="ai-manager-production-count" @input="typed = ($event.target as HTMLInputElement).value" @change="setCount(($event.target as HTMLInputElement).value)" />
        <small>{{ t('aiManager.production.unit') }}</small>
      </div>
    </div>

    <div class="aim-prod__line">
      <label for="aim-prod-product-max">{{ t('aiManager.production.productMax') }}<small>{{ t('aiManager.production.productMaxDesc') }}</small></label>
      <div class="aim-prod__count">
        <input id="aim-prod-product-max" class="vg-input vg-input--sm" type="number" min="1" :max="PRODUCT_PER_DAY_MAX" inputmode="numeric" :value="draft.productMax" :disabled="locked" data-testid="ai-manager-production-product-max" @change="setProductMax($event.target as HTMLInputElement)" />
        <small>{{ t('aiManager.production.unit') }}</small>
      </div>
    </div>

    <div class="aim-prod__line">
      <b>{{ t('aiManager.production.kindsTitle') }}</b>
      <div class="aim-prod__kinds" role="group" :aria-label="t('aiManager.production.kindsTitle')">
        <button v-for="kind in SHOOT_KINDS" :key="kind" type="button" class="vg-chip" :class="{ 'is-active': draft.kinds[kind].enabled }" :aria-pressed="draft.kinds[kind].enabled" :disabled="locked" :data-testid="`ai-manager-production-kind-${kind}`" @click="setKind(kind, { enabled: !draft.kinds[kind].enabled })">{{ t(`aiManager.production.kinds.${kind}`) }}<small v-if="VIRAL_KIND_RULES[kind].trial">{{ t('aiManager.production.kindTrial') }}</small></button>
      </div>
      <div v-if="limitedKinds.length" class="aim-prod__kind-max">
        <small>{{ t('aiManager.production.kindMax') }}</small>
        <label v-for="kind in limitedKinds" :key="kind">{{ t(`aiManager.production.kinds.${kind}`) }}
          <input class="vg-input vg-input--sm" type="number" min="1" :max="PRODUCTION_KIND_MAX" inputmode="numeric" :value="draft.kinds[kind].perDay" :disabled="locked" :data-testid="`ai-manager-production-kind-max-${kind}`" @change="setKindCount(kind, $event.target as HTMLInputElement)" />
        </label>
      </div>
    </div>

    <div v-if="view" class="aim-prod__line">
      <div>
        <b>{{ t('aiManager.production.which') }}</b>
        <small data-testid="ai-manager-production-which">{{ draft.productIds.length ? t('aiManager.production.some', { products: stale ? draft.productIds.length : chosen.length }) : t('aiManager.production.all') }}</small>
        <small v-if="skipped && !stale" data-testid="ai-manager-production-skipped">{{ t('aiManager.production.skipped', { list: skipped }) }}</small>
        <small v-if="needSize.length" class="aim-prod__sizes" data-testid="ai-manager-production-need-size">{{ t('aiManager.digest.work.needSize') }} <button v-for="row in needSize" :key="row.productId" type="button" class="vg-link" @click="router.push(`/products/${row.productId}?fill=size`)">{{ row.name || row.productId }}</button></small>
      </div>
      <span class="aim-prod__pick">
        <button v-if="draft.productIds.length && !locked" type="button" class="vg-link" data-testid="ai-manager-production-all" @click="push({ productIds: [] })">{{ t('aiManager.production.useAll') }}</button>
        <button type="button" class="vg-btn vg-btn--sm" :disabled="locked" data-testid="ai-manager-production-pick" @click="openPicker">{{ t('aiManager.production.pick') }}</button>
      </span>
    </div>

    <div v-if="stock.supported" class="aim-prod__line" data-testid="ai-manager-production-pick-first">
      <div>
        <b>{{ t('aiManager.stock.switch') }}</b>
        <small>{{ t('aiManager.stock.switchDesc') }}</small>
        <small v-if="toLook"><button type="button" class="vg-link" data-testid="ai-manager-production-look" @click="router.push({ path: '/ai-manager', query: { tab: 'overview', look: '1' } })">{{ t('aiManager.stock.goLook', { count: toLook }) }}</button></small>
      </div>
      <button type="button" class="vg-switch" :class="{ 'is-on': draft.pickFirst }" role="switch" :aria-checked="draft.pickFirst" :aria-label="t('aiManager.stock.switch')" :disabled="locked && !draft.pickFirst" data-testid="ai-manager-production-pick-first-toggle" @click="togglePick"><span class="vg-switch__track"></span></button>
    </div>

    <div v-if="view" class="aim-prod__sum">
      <b data-testid="ai-manager-production-preview">{{ preview }}</b>
      <small v-if="capped" class="is-warn" data-testid="ai-manager-production-capped">{{ capped }}</small>
      <small v-if="stockReady !== undefined" data-testid="ai-manager-production-stock-ready">{{ t('aiManager.production.stockReady', { count: stockReady }) }}</small>
      <small v-if="cost" data-testid="ai-manager-production-cost">{{ t('aiManager.production.cost', cost) }}<template v-if="cost.estimated"> {{ t('aiManager.production.estimated') }}</template></small>
      <small v-if="cost?.tooLong" class="is-warn" data-testid="ai-manager-production-too-long">{{ t('aiManager.production.tooLong') }}</small>
      <small v-if="capacity > 0 && capacity < amount" class="is-warn" data-testid="ai-manager-production-capacity">{{ t('aiManager.production.capacity', { count: capacity }) }}</small>
    </div>

    <details class="aim-prod__adv">
      <summary>{{ t('aiManager.production.advanced') }} <ChevronDown :size="14" /></summary>
      <div class="aim-prod__line">
        <label for="aim-prod-parallel">{{ t('aiManager.production.parallel') }}<small>{{ t('aiManager.production.parallelDesc') }}</small></label>
        <input id="aim-prod-parallel" class="vg-input vg-input--sm" type="number" min="1" max="6" inputmode="numeric" :value="draft.parallel" :disabled="locked" data-testid="ai-manager-production-parallel" @change="setParallel($event.target as HTMLInputElement)" />
      </div>
      <div v-if="draft.pickFirst" class="aim-prod__line">
        <label for="aim-prod-collect">{{ t('aiManager.production.collect') }}<small>{{ t('aiManager.production.collectDesc') }}</small></label>
        <span class="aim-prod__pick">
          <template v-if="draft.collect.enabled">
            <small>{{ t('aiManager.production.collectYuan') }}</small>
            <input id="aim-prod-collect" class="vg-input vg-input--sm" type="number" min="0" :max="COLLECT_MAX_YUAN" step="0.5" inputmode="decimal" :value="draft.collect.maxYuan" :disabled="locked" data-testid="ai-manager-production-collect-yuan" @change="setCollectYuan($event.target as HTMLInputElement)" />
          </template>
          <button type="button" class="vg-switch" :class="{ 'is-on': draft.collect.enabled }" role="switch" :aria-checked="draft.collect.enabled" :aria-label="t('aiManager.production.collect')" :disabled="locked && !draft.collect.enabled" data-testid="ai-manager-production-collect" @click="push({ collect: { ...draft.collect, enabled: !draft.collect.enabled } })"><span class="vg-switch__track"></span></button>
        </span>
      </div>
      <div v-if="showCredits || draft.maxCredits" class="aim-prod__line">
        <label for="aim-prod-credits">{{ t('aiManager.production.maxCredits') }}<small>{{ t('aiManager.production.maxCreditsDesc') }}<template v-if="draft.maxCredits"> {{ t('aiManager.production.maxCreditsYuan', { yuan: (draft.maxCredits / CREDITS_PER_YUAN).toFixed(2) }) }}</template></small></label>
        <input id="aim-prod-credits" class="vg-input vg-input--sm aim-prod__credits" type="number" min="0" step="10000" inputmode="numeric" :placeholder="t('aiManager.production.maxCreditsNone')" :value="draft.maxCredits || ''" :disabled="locked" data-testid="ai-manager-production-max-credits" @change="setMaxCredits($event.target as HTMLInputElement)" />
      </div>
    </details>

    <Teleport to="body">
      <ProductSelectDialog :open="picking" :products="choices" multiple :selected-ids="pickedIds" :disabled-reason="blocked" :note="note" :description="t('aiManager.production.pickDesc')" :count-text="(products) => t('aiManager.production.pickCount', { products })" @close="picking = false" @select-many="pick" />
      <div v-if="asking" class="vg-scope vg-backdrop" @click.self="closeAsk" @keydown.esc="closeAsk">
        <section class="vg-dialog vg-dialog--sm" role="alertdialog" aria-modal="true" aria-labelledby="aim-prod-ask" data-testid="ai-manager-production-confirm">
          <header class="vg-dialog__head">
            <div class="vg-dialog__title">
              <span class="vg-dialog__title-icon"><Clapperboard /></span>
              <div>
                <h2 id="aim-prod-ask">{{ asking.kind === 'pick' ? t('aiManager.stock.confirmTitle') : t('aiManager.production.confirmTitle', { count }) }}</h2>
                <p>{{ asking.kind === 'pick' ? t('aiManager.stock.confirmDesc') : t('aiManager.production.confirmDesc') }}</p>
              </div>
            </div>
            <button type="button" class="vg-icon-btn" :aria-label="t('common.close')" @click="closeAsk"><X :size="20" /></button>
          </header>
          <div v-if="asking.kind === 'pick'" class="vg-dialog__body aim-prod__ask">
            <p>{{ t('aiManager.stock.confirmNote') }}</p>
            <p v-if="!draft.enabled">{{ t('aiManager.stock.confirmOff') }}</p>
          </div>
          <div v-else class="vg-dialog__body aim-prod__ask">
            <dl v-if="cost" class="vg-kv">
              <dt>{{ t('aiManager.production.confirmImages') }}</dt><dd>{{ t('aiManager.production.about', { value: cost.images }) }}</dd>
              <dt>{{ t('aiManager.production.confirmVideos') }}</dt><dd>{{ t('aiManager.production.about', { value: cost.videos }) }}</dd>
              <dt>{{ t('aiManager.production.confirmHours') }}</dt><dd>{{ t('aiManager.production.about', { value: cost.hours }) }}</dd>
            </dl>
            <p v-if="capped">{{ capped }}</p>
            <p>{{ t('aiManager.production.confirmNote') }}<template v-if="cost?.estimated"> {{ t('aiManager.production.estimated') }}</template></p>
          </div>
          <footer class="vg-dialog__foot">
            <div class="vg-dialog__foot-actions">
              <button type="button" class="vg-btn" data-testid="ai-manager-production-cancel" @click="closeAsk">{{ t('common.cancel') }}</button>
              <button ref="okButton" type="button" class="vg-btn vg-btn--primary" data-testid="ai-manager-production-ok" @click="confirmAsk">{{ asking.kind !== 'more' ? t('aiManager.production.confirmOn') : t('aiManager.production.confirmMore', { count }) }}</button>
            </div>
          </footer>
        </section>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.aim-prod { display: flex; flex-direction: column; gap: 10px; padding: 12px 16px; }
.aim-prod header:not(.vg-dialog__head) { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.aim-prod h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14px; font-weight: 700; color: var(--km-text); }
.aim-prod h3 svg { color: var(--km-brand-text); }
.aim-prod p { margin: 0; font-size: 12px; }
.aim-prod .vg-switch:disabled { opacity: .5; cursor: not-allowed; }
.aim-prod__line { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; padding-top: 10px; border-top: 1px solid var(--km-border); }
.aim-prod__line > :first-child { flex: 1; min-width: 120px; font-size: 13px; font-weight: 600; color: var(--km-text); }
.aim-prod__line b { font-weight: 600; }
.aim-prod small { font-size: 12px; font-weight: 400; color: var(--km-muted); }
.aim-prod__line > :first-child small { display: block; margin-top: 2px; }
.aim-prod__sizes .vg-link + .vg-link { margin-left: 8px; }
.aim-prod__count, .aim-prod__pick { display: flex; align-items: center; gap: 6px; flex: none; }
.aim-prod__count .vg-chip { min-width: 40px; height: var(--km-control-sm); justify-content: center; border-radius: var(--km-radius-md); font-variant-numeric: tabular-nums; }
.aim-prod__kinds { display: flex; flex-wrap: wrap; gap: 6px; }
.aim-prod__kind-max { display: flex; flex-basis: 100%; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px 14px; }
.aim-prod__kind-max label { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--km-body); }
.aim-prod__pick { gap: 12px; }
.aim-prod__pick .vg-link { font-size: 12px; }
.aim-prod .vg-input { width: 72px; text-align: right; font-variant-numeric: tabular-nums; }
.aim-prod .aim-prod__credits { width: 128px; }
.aim-prod__sum { display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border-radius: var(--km-radius-md); background: var(--km-raised); font-variant-numeric: tabular-nums; }
.aim-prod__sum b { font-size: 13px; font-weight: 600; color: var(--km-text); }
.aim-prod__sum .is-warn { color: var(--km-warning); }
.aim-prod__adv summary { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--km-muted); list-style: none; cursor: pointer; }
.aim-prod__adv summary::-webkit-details-marker { display: none; }
.aim-prod__adv summary svg { transition: transform var(--km-fast) var(--km-ease); }
.aim-prod__adv[open] summary svg { transform: rotate(180deg); }
.aim-prod__adv .aim-prod__line { margin-top: 8px; }
.aim-prod__ask dl { margin: 0; }
.aim-prod__ask dd { text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }
.aim-prod__ask p { font-size: 13px; line-height: 1.6; color: var(--km-body); }
</style>
