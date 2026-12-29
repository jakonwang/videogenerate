<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { isOwner } from '@/lib/teamAccess'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowLeft, Check, ChevronDown, ChevronUp, Copy, CopyPlus, ExternalLink, ImagePlus, LoaderCircle } from 'lucide-vue-next'
import { isValidProductCode, normalizeProductCode } from '../../../../../shared/productCode'
import { SHOP_PLATFORMS } from '../../../../../shared/shopPlatform'
import type { ChangeKind } from '../../../../../shared/storeEdits'
import type { StoreProductRow, StoreShop } from '../../../../../shared/storeProducts'
import PlatformMark from './PlatformMark.vue'
import { countText, hideBroken, messageOf, picturesOf, priceText } from './goods'

/** 一个商品：大图看细节，右边是规格、同款在别的店的情况。←→ 换图，↑↓ 换商品，Esc 返回 */
const props = defineProps<{ id: string; position: { index: number; total: number } | null; shops: StoreShop[]; /** 能不能做图换图 */ canSwap?: boolean }>()
const emit = defineEmits<{ close: []; step: [by: number]; swap: [ids: string[]]; fill: [ids: string[]]; change: [kind: ChangeKind, ids: string[]]; copy: [ids: string[]]; changed: []; open: [id: string] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.goods.${key}`, params)

type Link = StoreProductRow & { price?: number; styleStock: number }
const product = ref<StoreProductRow | null>(null)
const links = ref<Array<{ code: string; rows: Link[] }>>([])
const at = ref(0)
const missing = ref(false)
const error = ref('')
const loadingImages = ref(false)
const imageNote = ref('')
const code = ref('')
const saving = ref(false)
const copied = ref(false)
const codeBox = ref<HTMLInputElement | null>(null)
const editing = ref(false)

let token = 0
let imageTimer: ReturnType<typeof setTimeout> | undefined
async function load() {
  const current = ++token
  clearTimeout(imageTimer)
  error.value = ''
  imageNote.value = ''
  missing.value = false
  editing.value = false
  const [row] = await window.api.storeProducts.get([props.id]).catch((cause) => { error.value = messageOf(cause); return [] })
  if (current !== token) return
  if (!row) { product.value = null; missing.value = !error.value; return }
  product.value = row
  at.value = 0
  code.value = row.codes[0] || ''
  void loadLinks(row, current)
  // 停在这个商品上才去读全部图片，一路按 ↓ 翻过去的不读
  loadingImages.value = !row.imagesAt
  if (!row.imagesAt) imageTimer = setTimeout(() => void loadImages(row.id, current), 350)
}
async function loadLinks(row: StoreProductRow, current: number) {
  const found = await Promise.all(row.codes.slice(0, 6).map(async (item) => ({ code: item, rows: (await window.api.storeProducts.style(item).catch(() => [])).filter((link) => link.id !== row.id) })))
  if (current === token) links.value = found.filter((item) => item.rows.length)
}
async function loadImages(id: string, current: number) {
  try {
    const row = await window.api.storeProducts.loadImages(id)
    if (current === token && product.value) product.value = { ...product.value, images: row.images, imagesAt: row.imagesAt }
  } catch {
    if (current === token) imageNote.value = k('imagesFailed')
  } finally {
    if (current === token) loadingImages.value = false
  }
}
watch(() => props.id, load, { immediate: true })

const pictures = computed(() => (product.value ? picturesOf(product.value) : []))
const platform = computed(() => (product.value ? SHOP_PLATFORMS[product.value.platform] : undefined))
const sellerCodes = computed(() => new Set(product.value?.skus.map((sku) => sku.code).filter(Boolean)))
/** 在售的能下架，下架的能上架；别的状态不给按钮 */
const shelfTo = computed<ChangeKind | ''>(() => (!platform.value?.capabilities.shelf ? '' : product.value?.status === 'live' ? 'off' : product.value?.status === 'off' ? 'live' : ''))
const canEditSkus = computed(() => Boolean(platform.value?.capabilities.editSkus && product.value?.status === 'live' && !product.value.revision))
const canEditTitle = computed(() => Boolean(platform.value?.capabilities.editTitle && product.value?.status === 'live' && !product.value.revision))
const missingText = computed(() => (product.value?.missing || []).map((key) => k(`missing.${key}`)).join('、'))
const day = (value: number | undefined) => (value ? new Date(value).toLocaleDateString(locale.value) : '')

const normalized = computed(() => normalizeProductCode(code.value))
async function saveCode(value: string) {
  if (!product.value || saving.value) return
  if (value && !isValidProductCode(value)) { error.value = k('codeInvalid'); return }
  saving.value = true
  error.value = ''
  try {
    await window.api.storeProducts.setCode({ ids: [product.value.id], code: value })
    emit('changed')
    await load()
  } catch (cause) { error.value = messageOf(cause) } finally { saving.value = false }
}
function editCode() {
  editing.value = true
  requestAnimationFrame(() => codeBox.value?.select())
}
async function openEditor() {
  if (!product.value) return
  error.value = ''
  try { await window.api.storeProducts.openEditor(product.value.id) } catch (cause) { error.value = messageOf(cause) }
}
async function copyId() {
  if (!product.value) return
  await navigator.clipboard.writeText(product.value.productId).catch(() => undefined)
  copied.value = true
  setTimeout(() => { copied.value = false }, 1500)
}

function onKey(event: KeyboardEvent) {
  const target = event.target as HTMLElement
  if (document.querySelector('.vg-dialog')) return
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) {
    if (event.key === 'Escape') editing.value = false
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Escape') emit('close')
  else if (event.key === 'ArrowLeft') at.value = Math.max(0, at.value - 1)
  else if (event.key === 'ArrowRight') at.value = Math.min(pictures.value.length - 1, at.value + 1)
  else if (event.key === 'ArrowDown') emit('step', 1)
  else if (event.key === 'ArrowUp') emit('step', -1)
  else return
  event.preventDefault()
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  token += 1
  clearTimeout(imageTimer)
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div class="sd" data-testid="goods-detail">
    <header class="sd__bar">
      <button type="button" class="vg-btn vg-btn--ghost" data-testid="goods-back" @click="emit('close')"><ArrowLeft :size="15" />{{ k('back') }}</button>
      <template v-if="position">
        <span>{{ k('position', { index: countText(position.index + 1, locale), total: countText(position.total, locale) }) }}</span>
        <button type="button" class="sd__step" :disabled="!position.index" :title="k('previous')" :aria-label="k('previous')" @click="emit('step', -1)"><ChevronUp :size="16" /></button>
        <button type="button" class="sd__step" :disabled="position.index + 1 >= position.total" :title="k('next')" :aria-label="k('next')" @click="emit('step', 1)"><ChevronDown :size="16" /></button>
      </template>
      <i />
      <template v-if="product">
        <button v-if="isOwner()" type="button" class="vg-btn" @click="openEditor"><ExternalLink :size="14" />{{ k('openSeller') }}</button>
        <button v-if="platform?.capabilities.copy && shops.length > 1 && product.status !== 'draft'" type="button" class="vg-btn" v-need="['products','editShopProducts']" data-testid="detail-copy" @click="emit('copy', [product.id])"><CopyPlus :size="14" />{{ k('copy.title') }}</button>
        <button v-if="canSwap && platform?.capabilities.editImages" type="button" class="vg-btn" :disabled="product.status !== 'live'" :title="product.status === 'live' ? '' : k('swapNone')" v-need="['products','editShopProducts']" @click="emit('swap', [product.id])"><ImagePlus :size="14" />{{ k('swap') }}</button>
      </template>
    </header>
    <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>

    <div v-if="missing" class="vg-empty"><p>{{ k('gone') }}</p></div>
    <div v-else-if="product" class="sd__body">
      <div class="sd__thumbs">
        <button v-for="(image, index) in pictures" :key="image.url + index" type="button" :class="{ 'is-on': at === index }" :aria-label="k('picture', { index: index + 1 })" @click="at = index"><img :src="image.thumb" alt="" @error="hideBroken" /></button>
        <span v-if="loadingImages" class="sd__loading"><LoaderCircle :size="18" class="vg-spin" /></span>
      </div>
      <div class="sd__big">
        <img v-if="pictures[at]" :key="pictures[at].url" :src="pictures[at].url || pictures[at].thumb" :alt="product.title" />
        <small v-if="imageNote">{{ imageNote }}</small>
      </div>

      <div class="sd__info">
        <div class="sd__code">
          <form v-if="editing" @submit.prevent="saveCode(normalized)">
            <input ref="codeBox" v-model="code" class="vg-input" type="text" :placeholder="k('codePlaceholder')" :aria-label="k('codeTitle')" data-testid="detail-code" />
            <button type="submit" class="vg-btn" :disabled="saving || !normalized || normalized === product.codes[0]"><LoaderCircle v-if="saving" :size="14" class="vg-spin" /><Check v-else :size="14" />{{ k('codeSave') }}</button>
            <button type="button" class="vg-btn vg-btn--ghost" @click="editing = false">{{ k('cancel') }}</button>
          </form>
          <template v-else>
            <h2 :class="{ 'is-none': !product.codes.length }">{{ product.codes.join(' / ') || k('noCode') }}</h2>
            <button type="button" class="sd__link" data-testid="detail-code-edit" @click="editCode">{{ product.codes.length ? k('changeCode') : k('setCode') }}</button>
            <button v-if="product.codeVia === 'manual'" type="button" class="sd__link" :disabled="saving" @click="saveCode('')">{{ k('codeReset') }}</button>
          </template>
        </div>
        <div class="sd__title">{{ product.title }}<span v-if="canEditTitle"><button type="button" class="sd__link" v-need="['products','editShopProducts']" data-testid="detail-title" @click="emit('change', 'title', [product.id])">{{ k('change.title.title') }}</button><button type="button" class="sd__link" v-need="['products','editShopProducts']" data-testid="detail-text" @click="emit('change', 'detail', [product.id])">{{ k('change.title.detail') }}</button></span></div>
        <p class="sd__meta"><PlatformMark :platform="product.platform" />{{ product.shopName }}<span>{{ k(`status.${product.status}`) }}</span><span v-if="product.revision">{{ k(`revision.${product.revision}`) }}</span><button v-if="shelfTo" type="button" class="sd__link" v-need="['products','editShopProducts']" data-testid="detail-shelf" @click="emit('change', shelfTo, [product.id])">{{ k(`change.title.${shelfTo}`) }}</button><button v-if="shelfTo && platform?.capabilities.remove && !product.revision" type="button" class="sd__link" v-need="['products','editShopProducts']" data-testid="detail-remove" @click="emit('change', 'remove', [product.id])">{{ k('change.title.remove') }}</button></p>

        <dl class="sd__facts">
          <div><dt>{{ k('col.price') }}<button v-if="canEditSkus" type="button" class="sd__link" v-need="['products','editShopProducts']" data-testid="detail-price" @click="emit('change', 'price', [product.id])">{{ k('change.edit') }}</button></dt><dd>{{ priceText(product.priceMin, product.currency) }}<small v-if="product.priceMax && product.priceMax > (product.priceMin || 0)">{{ k('upTo', { price: priceText(product.priceMax, product.currency) }) }}</small></dd></div>
          <div><dt>{{ k('col.stock') }}<button v-if="canEditSkus" type="button" class="sd__link" v-need="['products','editShopProducts']" data-testid="detail-stock" @click="emit('change', 'stock', [product.id])">{{ k('change.edit') }}</button></dt><dd>{{ countText(product.stock, locale) }}</dd></div>
          <div><dt>{{ k('col.viewsHint') }}</dt><dd>{{ countText(product.views, locale) }}</dd></div>
          <div><dt>{{ k('col.soldHint') }}</dt><dd>{{ countText(product.sold, locale) }}</dd></div>
        </dl>
        <p v-if="missingText" class="sd__missing">{{ k('missingNote', { names: missingText }) }} <button v-if="product.status === 'live' && platform?.capabilities.fillInfo" type="button" class="sd__link" v-need="['products','editShopProducts']" data-testid="detail-fill" @click="emit('fill', [product.id])">{{ k('fill.title') }}</button></p>

        <section v-if="product.skus.length">
          <h3>{{ k('skus', { count: product.skus.length }) }}</h3>
          <div class="sd__table">
            <div v-for="sku in product.skus" :key="sku.skuId"><span>{{ sku.name || k('oneSku') }}<small v-if="sku.code && sellerCodes.size > 1">{{ sku.code }}</small><small v-if="sku.promo !== undefined">{{ k('change.promo', { price: priceText(sku.promo, product.currency) }) }}</small></span><b>{{ priceText(sku.price, product.currency) }}</b><em :class="{ 'is-zero': !sku.stock }">{{ countText(sku.stock, locale) }}</em></div>
          </div>
        </section>

        <section v-if="links.length">
          <h3>{{ k('sameStyle') }}</h3>
          <template v-for="group in links" :key="group.code">
            <h4 v-if="product.codes.length > 1">{{ group.code }}</h4>
            <button v-for="link in group.rows" :key="link.id" type="button" class="sd__other" @click="emit('open', link.id)">
              <img v-if="picturesOf(link)[0]" :src="picturesOf(link)[0].thumb" alt="" @error="hideBroken" />
              <span><b><PlatformMark :platform="link.platform" />{{ link.shopName }}</b><small>{{ link.title }}</small></span>
              <span class="is-right"><b>{{ priceText(link.price, link.currency) }}</b><small>{{ link.status === 'live' || link.status === 'unknown' ? k('stockOf', { count: countText(link.styleStock, locale) }) : k(`status.${link.status}`) }}</small></span>
            </button>
          </template>
        </section>

        <p class="sd__foot"><button type="button" class="sd__link" @click="copyId">{{ copied ? k('copied') : `ID ${product.productId}` }}<Copy v-if="!copied" :size="12" /></button><span v-if="product.category">{{ product.category }}</span><span v-if="product.createdAt">{{ k('createdOn', { date: day(product.createdAt) }) }}</span></p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sd { display: flex; flex: 1; flex-direction: column; gap: 12px; min-height: 0; }
.sd button:not(.vg-btn) { border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
.sd img { display: block; object-fit: cover; background: var(--theme-panel-soft); }
.sd__bar { display: flex; flex: none; align-items: center; gap: 8px; color: var(--theme-text-muted); font-size: 13px; }
.sd__bar i { flex: 1; }
.sd__bar > span { margin-left: 6px; font-variant-numeric: tabular-nums; }
.sd .sd__step { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 8px; color: var(--theme-text-secondary); }
.sd .sd__step:hover:not(:disabled) { background: var(--theme-control-hover); }
.sd .sd__step:disabled { opacity: .35; cursor: default; }
.sd__body { display: grid; flex: 1; grid-template-columns: 78px minmax(0, 1fr) minmax(330px, 400px); gap: 16px; min-height: 0; }
.sd__thumbs { display: flex; flex-direction: column; gap: 8px; padding: 2px; overflow-y: auto; scrollbar-width: none; }
.sd .sd__thumbs button { flex: none; padding: 0; border-radius: 8px; }
.sd__thumbs img { width: 74px; height: 74px; border-radius: 8px; }
.sd__thumbs .is-on { box-shadow: 0 0 0 2px var(--theme-accent); }
.sd__loading { display: grid; flex: none; place-items: center; height: 74px; color: var(--theme-text-muted); }
.sd__big { position: relative; min-height: 320px; overflow: hidden; border-radius: 16px; background: var(--theme-panel); }
.sd__big img { position: absolute; inset: 0; width: 100%; height: 100%; background: none; object-fit: contain; }
.sd__big small { position: absolute; right: 12px; bottom: 12px; left: 12px; width: fit-content; margin: auto; padding: 7px 12px; border-radius: 8px; background: var(--theme-panel-soft); color: var(--theme-text-secondary); font-size: 13px; }
.sd__info { display: flex; flex-direction: column; gap: 14px; padding: 2px 6px 20px 4px; overflow-y: auto; }
.sd__info > * { flex: none; margin: 0; }
.sd__code { display: flex; align-items: baseline; gap: 14px; }
.sd__code form { display: flex; flex: 1; gap: 8px; }
.sd__code .vg-input { flex: 1; }
.sd h2 { margin: 0; font-size: 22px; font-weight: 700; }
.sd h2.is-none { color: var(--theme-text-muted); font-weight: 400; font-size: 18px; }
.sd .sd__link { display: inline-flex; align-items: center; gap: 5px; padding: 0; color: var(--theme-text-secondary); font-size: 13px; }
.sd .sd__link:hover { color: var(--theme-control-selected-text); }
.sd__title { color: var(--theme-text-secondary); font-size: 14px; line-height: 1.6; }
.sd__title span { display: flex; gap: 16px; margin-top: 4px; }
.sd .sd__title .sd__link { color: var(--theme-control-selected-text); }
.sd__meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--theme-text-secondary); font-size: 13px; }
.sd__meta > span:not(.pfm) { padding-left: 9px; border-left: 1px solid var(--theme-border-control); color: var(--theme-text-muted); }
.sd__facts { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 18px; padding: 15px 16px; border-radius: 12px; background: var(--theme-panel); }
.sd__facts dt { color: var(--theme-text-muted); font-size: 12px; }
.sd .sd__facts .sd__link { margin-left: 8px; color: var(--theme-control-selected-text); font-size: 12px; }
.sd__facts dd { margin: 2px 0 0; font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums; }
.sd__facts small { margin-left: 7px; color: var(--theme-text-muted); font-size: 12px; font-weight: 400; }
.sd__missing { color: var(--theme-text-secondary); font-size: 13px; line-height: 1.6; }
.sd__missing::before { content: ''; display: inline-block; width: 6px; height: 6px; margin-right: 8px; border-radius: 50%; background: var(--km-warning); vertical-align: 2px; }
.sd h3 { margin: 0 0 8px; font-size: 14px; font-weight: 600; }
.sd h4 { margin: 8px 0 2px; color: var(--theme-text-muted); font-size: 13px; font-weight: 400; }
.sd__table { max-height: 264px; overflow-y: auto; }
.sd__table > div { display: grid; grid-template-columns: minmax(0, 1fr) auto 62px; gap: 12px; align-items: center; min-height: 36px; border-bottom: 1px solid var(--theme-divider); font-size: 13px; }
.sd__table span { overflow: hidden; color: var(--theme-text-secondary); text-overflow: ellipsis; white-space: nowrap; }
.sd__table small { margin-left: 8px; color: var(--theme-text-muted); }
.sd__table b { font-variant-numeric: tabular-nums; font-weight: 600; }
.sd__table em { text-align: right; font-style: normal; font-variant-numeric: tabular-nums; }
.sd__table .is-zero { color: var(--theme-text-muted); }
.sd .sd__other { display: flex; align-items: center; gap: 12px; width: 100%; padding: 8px; border-radius: 8px; text-align: left; }
.sd .sd__other:hover { background: var(--theme-panel); }
.sd__other img { width: 46px; height: 46px; flex: none; border-radius: 8px; }
.sd__other > span { display: flex; flex: 1; flex-direction: column; gap: 3px; min-width: 0; }
.sd__other > .is-right { flex: none; align-items: flex-end; }
.sd__other b { display: flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 600; }
.sd__other small { overflow: hidden; color: var(--theme-text-muted); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.sd__foot { display: flex; flex-wrap: wrap; gap: 6px 14px; padding-top: 12px; border-top: 1px solid var(--theme-divider); color: var(--theme-text-muted); font-size: 13px; }
@media (max-width: 1100px) {
  .sd__body { grid-template-columns: 62px minmax(0, 1fr); overflow-y: auto; }
  .sd__big { min-height: 380px; }
  .sd__thumbs img { width: 58px; height: 58px; }
  .sd__thumbs { max-height: 380px; }
  .sd__info { grid-column: 1 / -1; overflow: visible; }
}
</style>
