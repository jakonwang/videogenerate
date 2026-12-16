<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowLeft, Check, LoaderCircle } from 'lucide-vue-next'
import { isValidProductCode, normalizeProductCode } from '../../../../../shared/productCode'
import type { IdentityItem, IdentityQueue, StoreProductRow } from '../../../../../shared/storeProducts'
import PlatformMark from './PlatformMark.vue'
import { countText, hideBroken, messageOf, picturesOf, priceText } from './goods'

/** 确认同款：软件拿不准的由人点一下。只改本机的款号，店铺里的商品不动；点错可以撤销 */
const emit = defineEmits<{ close: []; open: [id: string] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.goods.identity.${key}`, params)
const g = (key: string, params: Record<string, unknown> = {}) => t(`listing.goods.${key}`, params)

type Kind = IdentityItem['kind']
const KINDS: Kind[] = ['conflict', 'similar', 'group', 'duplicate']
const STEP = 30
const queue = ref<IdentityQueue | null>(null)
const kind = ref<Kind | ''>('')
const limit = ref(STEP)
const busy = ref('')
const error = ref('')
/** 已经处理的先从画面拿掉，不等重新计算 */
const handled = ref(new Set<string>())
const codes = ref<Record<string, string>>({})
const dropped = ref<Record<string, string[]>>({})
const undo = ref<{ text: string; run: () => Promise<unknown>; key: string } | null>(null)

let timer: ReturnType<typeof setTimeout> | undefined
let token = 0
async function load() {
  const current = ++token
  clearTimeout(timer)
  try {
    const next = await window.api.storeProducts.identity()
    if (current !== token) return
    queue.value = next
    handled.value = new Set()
    if (next.scan.running) timer = setTimeout(load, 2500)
  } catch (cause) { if (current === token) error.value = messageOf(cause) }
}
const left = computed(() => (queue.value?.items || []).filter((item) => !handled.value.has(item.key)))
/** 列表一次只给前一百多组，数量按总数显示 */
const countOf = (value: Kind) => (left.value.some((item) => item.kind === value) ? (queue.value?.counts[value] || 0) - (queue.value?.items || []).filter((item) => item.kind === value && handled.value.has(item.key)).length : 0)
const tabs = computed(() => KINDS.filter((value) => countOf(value)))
const active = computed<Kind | ''>(() => (kind.value && countOf(kind.value) ? kind.value : tabs.value[0] || ''))
const rows = computed(() => left.value.filter((item) => item.kind === active.value))
const shown = computed(() => rows.value.slice(0, limit.value))
function pickKind(value: Kind) {
  kind.value = value
  limit.value = STEP
}

const codeFor = (item: IdentityItem) => codes.value[item.key] ?? (item === rows.value[0] || item.kind !== 'group' ? queue.value?.nextCode || '' : '')
const keptOf = (item: Extract<IdentityItem, { kind: 'group' }>) => item.products.filter((product) => !dropped.value[item.key]?.includes(product.id))
function toggleKept(item: Extract<IdentityItem, { kind: 'group' }>, id: string) {
  const list = dropped.value[item.key] || []
  dropped.value = { ...dropped.value, [item.key]: list.includes(id) ? list.filter((value) => value !== id) : [...list, id] }
}

async function act(item: IdentityItem, text: string, run: () => Promise<unknown>, back: () => Promise<unknown>) {
  if (busy.value) return
  busy.value = item.key
  error.value = ''
  try {
    await run()
    handled.value = new Set([...handled.value, item.key])
    undo.value = { text, run: back, key: item.key }
    void load()
  } catch (cause) { error.value = messageOf(cause) } finally { busy.value = '' }
}
/** 撤销款号：原来是手工设的放回原款号，其余回到自动识别 */
async function restore(products: StoreProductRow[]) {
  const before = new Map<string, string[]>()
  for (const product of products) {
    const code = product.codeVia === 'manual' ? product.codes[0] || '' : ''
    before.set(code, [...(before.get(code) || []), product.id])
  }
  for (const [code, ids] of before) await window.api.storeProducts.setCode({ ids, code })
}
function assign(item: IdentityItem, products: StoreProductRow[], value: string) {
  const code = normalizeProductCode(value)
  if (!isValidProductCode(code)) { error.value = g('codeInvalid'); return }
  void act(item, g('codeSaved', { count: products.length, code }), () => window.api.storeProducts.setCode({ ids: products.map((product) => product.id), code }), () => restore(products))
}
function reject(item: Extract<IdentityItem, { kind: 'similar' }>) {
  const each = (undoing: boolean) => Promise.all(item.candidates.map((candidate) => window.api.storeProducts.dismiss({ id: item.product.id, code: candidate.code, undo: undoing })))
  void act(item, k('rejected'), () => each(false), () => each(true))
}
function ignore(item: IdentityItem) {
  void act(item, k('ignored'), () => window.api.storeProducts.dismiss({ key: item.key }), () => window.api.storeProducts.dismiss({ key: item.key, undo: true }))
}
async function revert() {
  const last = undo.value
  if (!last || busy.value) return
  busy.value = last.key
  try {
    await last.run()
    undo.value = null
    await load()
  } catch (cause) { error.value = messageOf(cause) } finally { busy.value = '' }
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && !/^(INPUT|TEXTAREA)$/.test((event.target as HTMLElement).tagName)) emit('close')
}
onMounted(() => { void load(); window.addEventListener('keydown', onKey) })
onBeforeUnmount(() => { token += 1; clearTimeout(timer); window.removeEventListener('keydown', onKey) })
</script>

<template>
  <div class="si" data-testid="goods-identity-page">
    <header class="si__bar">
      <button type="button" class="vg-btn vg-btn--ghost" data-testid="identity-back" @click="emit('close')"><ArrowLeft :size="15" />{{ g('back') }}</button>
      <h2>{{ k('title') }}</h2>
      <p>{{ k('hint') }}</p>
    </header>
    <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>

    <div class="si__sheet">
      <div class="si__tabs">
        <button v-for="value in tabs" :key="value" type="button" :class="{ 'is-on': active === value }" :aria-pressed="active === value" :data-testid="`identity-${value}`" @click="pickKind(value)">{{ k(`kind.${value}`) }}<b>{{ countText(countOf(value), locale) }}</b></button>
        <i />
        <small v-if="queue?.scan.running"><LoaderCircle :size="13" class="vg-spin" />{{ k('scanning', { done: queue.scan.done, total: queue.scan.total }) }}</small>
      </div>
      <div class="si__list">
        <p v-if="active" class="si__note">{{ k(`note.${active}`) }}</p>
        <article v-for="item in shown" :key="item.key" :class="{ 'is-busy': busy === item.key }" data-testid="identity-item">
          <template v-if="item.kind === 'conflict'">
            <button type="button" class="si__pic" @click="emit('open', item.product.id)"><img v-if="picturesOf(item.product)[0]" :src="picturesOf(item.product)[0].thumb" alt="" @error="hideBroken" /></button>
            <div class="si__text"><b>{{ item.product.title }}</b><small><PlatformMark :platform="item.product.platform" />{{ item.product.shopName }}</small></div>
            <div class="si__acts"><button v-for="code in item.codes" :key="code" type="button" class="vg-btn" :disabled="Boolean(busy)" @click="assign(item, [item.product], code)">{{ k('is', { code }) }}</button></div>
          </template>

          <template v-else-if="item.kind === 'similar'">
            <button type="button" class="si__pic" @click="emit('open', item.product.id)"><img v-if="picturesOf(item.product)[0]" :src="picturesOf(item.product)[0].thumb" alt="" @error="hideBroken" /><small>{{ k('unknown') }}</small></button>
            <button v-for="candidate in item.candidates.slice(0, 3)" :key="candidate.code" type="button" class="si__pic" @click="emit('open', candidate.product.id)"><img v-if="picturesOf(candidate.product)[0]" :src="picturesOf(candidate.product)[0].thumb" alt="" @error="hideBroken" /><small>{{ candidate.code }}</small></button>
            <div class="si__text"><b>{{ item.product.title }}</b><small><PlatformMark :platform="item.product.platform" />{{ item.product.shopName }} · {{ priceText(item.product.priceMin, item.product.currency) }}</small></div>
            <div class="si__acts">
              <button v-for="candidate in item.candidates.slice(0, 3)" :key="candidate.code" type="button" class="vg-btn" :disabled="Boolean(busy)" @click="assign(item, [item.product], candidate.code)"><Check :size="14" />{{ k('is', { code: candidate.code }) }}</button>
              <button type="button" class="vg-btn vg-btn--ghost" :disabled="Boolean(busy)" data-testid="identity-reject" @click="reject(item)">{{ k('isNot') }}</button>
            </div>
          </template>

          <template v-else-if="item.kind === 'group'">
            <div class="si__group">
              <button v-for="product in item.products" :key="product.id" type="button" class="si__pic" :class="{ 'is-off': dropped[item.key]?.includes(product.id) }" :title="product.title" :aria-pressed="!dropped[item.key]?.includes(product.id)" @click="toggleKept(item, product.id)"><img v-if="picturesOf(product)[0]" :src="picturesOf(product)[0].thumb" alt="" @error="hideBroken" /><small>{{ product.shopName }}</small></button>
            </div>
            <form class="si__acts" @submit.prevent="assign(item, keptOf(item), codeFor(item))">
              <input class="vg-input" type="text" :value="codeFor(item)" :placeholder="g('codePlaceholder')" :aria-label="g('codeTitle')" @input="codes = { ...codes, [item.key]: ($event.target as HTMLInputElement).value }" />
              <button type="submit" class="vg-btn" :disabled="Boolean(busy) || !keptOf(item).length || !codeFor(item)" data-testid="identity-group"><Check :size="14" />{{ k('sameOnes', { count: keptOf(item).length }) }}</button>
              <button type="button" class="vg-btn vg-btn--ghost" :disabled="Boolean(busy)" @click="ignore(item)">{{ k('notSame') }}</button>
            </form>
          </template>

          <template v-else>
            <div class="si__text is-narrow"><b>{{ item.code }}</b><small><PlatformMark :platform="item.products[0]?.platform" />{{ item.products[0]?.shopName }}</small></div>
            <div class="si__group">
              <button v-for="product in item.products" :key="product.id" type="button" class="si__pic" :title="product.title" @click="emit('open', product.id)"><img v-if="picturesOf(product)[0]" :src="picturesOf(product)[0].thumb" alt="" @error="hideBroken" /><small>{{ priceText(product.priceMin, product.currency) }} · {{ g('stockOf', { count: countText(product.stock, locale) }) }}</small></button>
            </div>
            <div class="si__acts"><button type="button" class="vg-btn" :disabled="Boolean(busy)" data-testid="identity-ignore" @click="ignore(item)">{{ k('fine') }}</button></div>
          </template>
        </article>
        <button v-if="rows.length > limit" type="button" class="vg-btn vg-btn--sm si__more" @click="limit += STEP">{{ k('more', { count: rows.length - limit }) }}</button>
        <div v-if="queue && !left.length" class="vg-empty" data-testid="identity-empty"><h3>{{ k('emptyTitle') }}</h3><p>{{ queue.counts.unknown ? k('emptyUnknown', { count: countText(queue.counts.unknown, locale) }) : k('empty') }}</p></div>
        <div v-else-if="!queue && !error" class="vg-empty"><LoaderCircle :size="20" class="vg-spin" /><p>{{ k('loading') }}</p></div>
      </div>
    </div>
    <div v-if="undo" class="si__undo" role="status"><span>{{ undo.text }}</span><button type="button" data-testid="identity-undo" @click="revert">{{ k('undo') }}</button></div>
  </div>
</template>

<style scoped>
.si { display: flex; flex: 1; flex-direction: column; gap: 12px; min-height: 0; }
.si button:not(.vg-btn) { border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
.si__bar { display: flex; flex: none; align-items: center; gap: 12px; }
.si__bar h2 { margin: 0; font-size: 16px; }
.si__bar p { margin: 0; color: var(--theme-text-muted); font-size: 13px; }
.si__sheet { display: flex; flex: 1; flex-direction: column; min-height: 0; overflow: hidden; border: 1px solid var(--theme-divider); border-radius: 14px; background: color-mix(in srgb, var(--theme-panel) 55%, var(--theme-root)); }
.si__tabs { display: flex; flex: none; align-items: center; gap: 2px; min-height: 52px; padding: 0 14px; border-bottom: 1px solid var(--theme-divider); }
.si__tabs i { flex: 1; }
.si__tabs small { display: flex; align-items: center; gap: 7px; color: var(--theme-text-muted); font-size: 12.5px; }
.si .si__tabs button { display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 11px; border-radius: 8px; color: var(--theme-text-muted); font-size: 13px; }
.si .si__tabs button:hover { color: var(--theme-text); }
.si .si__tabs button.is-on { background: var(--theme-control-hover); color: var(--theme-text); font-weight: 600; }
.si__tabs b { font-size: 12px; font-weight: 400; }
.si__list { flex: 1; min-height: 0; padding: 0 18px 24px; overflow-y: auto; }
.si__note { margin: 14px 0 4px; color: var(--theme-text-muted); font-size: 13px; line-height: 1.6; }
.si article { display: flex; align-items: center; gap: 14px; padding: 14px 0; border-bottom: 1px solid var(--theme-divider); }
.si article.is-busy { opacity: .5; }
.si .si__pic { display: flex; flex: none; flex-direction: column; gap: 6px; width: 104px; padding: 0; text-align: left; }
.si__pic img { display: block; width: 104px; height: 104px; border-radius: 10px; background: var(--theme-panel-soft); object-fit: cover; }
.si__pic small { overflow: hidden; color: var(--theme-text-muted); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.si__pic.is-off img { opacity: .25; }
.si__group { display: flex; flex: 1; flex-wrap: wrap; gap: 10px; min-width: 0; }
.si__text { display: flex; flex: 1; flex-direction: column; gap: 6px; min-width: 0; }
.si__text.is-narrow { flex: 0 0 170px; }
.si__text b { display: -webkit-box; overflow: hidden; font-size: 14px; font-weight: 600; line-height: 1.5; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.si__text small { display: flex; align-items: center; gap: 7px; color: var(--theme-text-muted); font-size: 12.5px; }
.si__acts { display: flex; flex: none; flex-wrap: wrap; justify-content: flex-end; gap: 8px; max-width: 420px; }
.si__acts .vg-input { width: 112px; height: 34px; }
.si__more { display: flex; margin: 16px auto 0; }
.si .vg-empty { padding: 80px 20px; }
.si .vg-empty h3 { margin: 0; color: var(--theme-text); font-size: 15px; }
.si .vg-empty p { margin: 0; font-size: 13px; }
.si__undo { position: fixed; right: 26px; bottom: 26px; z-index: 2200; display: flex; align-items: center; gap: 16px; padding: 11px 14px 11px 18px; border: 1px solid var(--theme-border-control); border-radius: 11px; background: var(--theme-panel-soft); box-shadow: var(--theme-shadow-float); font-size: 13px; }
.si .si__undo button { padding: 2px 6px; border-radius: 6px; color: var(--theme-control-selected-text); font-weight: 600; }
@media (max-width: 1180px) { .si article { flex-wrap: wrap; } .si__acts { max-width: none; } }
</style>
