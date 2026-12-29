<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { isOwner } from '@/lib/teamAccess'
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, CircleArrowDown, CircleArrowUp, ClipboardCheck, CopyPlus, ExternalLink, FileText, LoaderCircle, Package, PenLine, Sparkles, Tag, Trash2, Type, X } from 'lucide-vue-next'
import { BRAND_MAX_ITEMS, brandImagesPerProduct, type BrandCategory, type BrandShot } from '../../../../../shared/brandTemplates'
import { kindOfTitle } from '../../../../../shared/viralKinds'
import { thumbnailUrl } from '@/lib/localMedia'
import LookPicker from '../product-launch/LookPicker.vue'
import type { ProgressStore } from '../product-launch/useProgress'
import { isValidProductCode, normalizeProductCode } from '../../../../../shared/productCode'
import { SHOP_PLATFORMS } from '../../../../../shared/shopPlatform'
import type { ChangeKind } from '../../../../../shared/storeEdits'
import type { StoreProductRow } from '../../../../../shared/storeProducts'
import { countText, hideBroken, messageOf, picturesOf } from './goods'

/** 选中商品后右边的操作面板：换图、补资料、改标题详情、改价格库存、上下架、复制、认作同一款、去商家后台、删除 */
const props = defineProps<{ ids: string[]; /** 有两个以上的店才能复制 */ canCopy: boolean; store: ProgressStore; /** 限定店铺的成员还不能做图 */ canBrand: boolean }>()
const emit = defineEmits<{ close: []; more: [ids: string[]]; started: []; templates: [ids: string[]]; kit: []; fill: []; change: [kind: ChangeKind]; copy: []; changed: []; said: [message: string]; open: [id: string]; editor: [id: string] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.goods.${key}`, params)

/** 一次最多给这么多商品设款号（主进程同样的上限） */
const MAX_CODE = 500
const CHANGES = [{ kind: 'title', icon: Type }, { kind: 'detail', icon: FileText }, { kind: 'price', icon: Tag }, { kind: 'stock', icon: Package }, { kind: 'live', icon: CircleArrowUp }, { kind: 'off', icon: CircleArrowDown }] as const
const products = ref<StoreProductRow[]>([])
const siblings = ref<string[]>([])
const code = ref('')
const busy = ref(false)
const error = ref('')

let token = 0
watch(() => props.ids, async (ids) => {
  const current = ++token
  error.value = ''
  siblings.value = []
  const rows = await window.api.storeProducts.get(ids.slice(0, MAX_CODE)).catch(() => [])
  if (current !== token) return
  products.value = rows
  const codes = [...new Set(rows.flatMap((item) => item.codes))]
  code.value = codes.length === 1 ? codes[0] : ''
  if (!codes.length || codes.length > 10 || ids.length > 100) return
  const links = await Promise.all(codes.map((item) => window.api.storeProducts.style(item).catch(() => [])))
  if (current === token) siblings.value = [...new Set(links.flat().map((item) => item.id))].filter((id) => !ids.includes(id))
}, { immediate: true })

/* ---- 换图：在这里选好首图风格就开始，做好后到「进度」看 ---- */
const SWAP_TEMPLATES = ['life']
const SWAP_SHOTS: BrandShot[] = ['cover', 'wear', 'hold', 'macro']
const looks = ref<string[]>([])
const shopKeys = shallowRef<Set<string> | null>(null)
const library = shallowRef<Array<{ id: string; coverImagePath?: string; images?: Array<{ filePath: string }>; tiktokProductIds?: string[] }>>([])
const points = ref<number | null>(null)
onMounted(async () => {
  if (!props.canBrand) return
  const [shops, products, pricing] = await Promise.all([window.api.brandTemplates.liveShops().catch(() => null), window.api.products.list().catch(() => []), window.api.cloud.pricing().catch(() => null)])
  if (shops) shopKeys.value = new Set(shops.map((shop) => shop.shopKey))
  library.value = Array.isArray(products) ? products : []
  if (pricing?.ok) points.value = pricing.models.find((model) => model.capability === 'image' && model.enabled && model.model === props.store.brand.value?.imageModel)?.points ?? pricing.defaults.points.image
})
/** 缺必填资料、有没提交完的修改的，平台不收新图 */
const swappable = computed(() => products.value.filter((item) => item.status === 'live' && !item.missing?.length && !item.revision && SHOP_PLATFORMS[item.platform]?.capabilities.editImages && (!shopKeys.value || shopKeys.value.has(item.shopKey))))
const realPhoto = (item: StoreProductRow) => {
  const own = library.value.filter((entry) => entry.tiktokProductIds?.includes(item.productId))
  return own.length === 1 ? own[0].coverImagePath || own[0].images?.[0]?.filePath || '' : ''
}
const withReal = computed(() => swappable.value.filter(realPhoto).length)
const fan = computed(() => products.value.filter((item) => realPhoto(item) || picturesOf(item).length).slice(0, 3))
const categories = computed(() => [...new Set(swappable.value.map((item): BrandCategory => { const kind = kindOfTitle(item.title); return kind === 'earring' || kind === 'necklace' || kind === 'bracelet' || kind === 'ring' ? kind : 'other' }))])
const kit = computed(() => props.store.brand.value?.kit)
const brandReady = computed(() => Boolean(kit.value?.updatedAt && kit.value.brandName))
const images = computed(() => swappable.value.length * brandImagesPerProduct(SWAP_TEMPLATES, SWAP_SHOTS, Boolean(kit.value?.giftBoxPath)))
const swapHint = computed(() => {
  if (!swappable.value.length) return k('swapNone')
  if (swappable.value.length > BRAND_MAX_ITEMS) return k('swapTooMany', { count: BRAND_MAX_ITEMS })
  return [swappable.value.length < props.ids.length ? k('swapSome', { count: swappable.value.length }) : '', k('swapHint')].filter(Boolean).join(' ')
})
async function swap() {
  if (busy.value) return
  busy.value = true
  swapError.value = ''
  try {
    await window.api.brandTemplates.create({
      items: swappable.value.map((item) => ({ live: { shopKey: item.shopKey, productId: item.productId }, name: item.title.slice(0, 60) })),
      templateIds: SWAP_TEMPLATES,
      shots: SWAP_SHOTS,
      giftBox: Boolean(kit.value?.giftBoxPath),
      looks: [...looks.value],
    })
    emit('started')
  } catch (cause) { swapError.value = messageOf(cause) } finally { busy.value = false }
}
const swapError = ref('')
/** 一次读不了几万个：选得多时按读到的这些判断，准确数字在弹窗里 */
const lacking = computed(() => products.value.filter((item) => item.status === 'live' && item.missing?.length && SHOP_PLATFORMS[item.platform]?.capabilities.fillInfo).length)
const currentCodes = computed(() => [...new Set(products.value.flatMap((item) => item.codes))])
const hasMixed = computed(() => products.value.some((item) => item.codes.length > 1))
const manual = computed(() => products.value.some((item) => item.codeVia === 'manual'))
const normalized = computed(() => normalizeProductCode(code.value))
const unchanged = computed(() => currentCodes.value.length === 1 && currentCodes.value[0] === normalized.value && products.value.every((item) => item.codes.length))

async function save(value: string) {
  if (busy.value) return
  if (value && !isValidProductCode(value)) { error.value = k('codeInvalid'); return }
  busy.value = true
  error.value = ''
  try {
    products.value = await window.api.storeProducts.setCode({ ids: [...props.ids], code: value })
    emit('said', value ? k('codeSaved', { count: props.ids.length, code: value }) : k('codeCleared', { count: props.ids.length }))
    emit('changed')
  } catch (cause) { error.value = messageOf(cause) } finally { busy.value = false }
}
</script>

<template>
  <aside class="sp" data-testid="goods-selection">
    <header><b>{{ k('picked', { count: countText(ids.length, locale) }) }}</b><button type="button" :aria-label="k('unpick')" :title="k('unpick')" data-testid="goods-unpick" @click="emit('close')"><X :size="16" /></button></header>
    <div class="sp__body">
      <div v-if="fan.length" class="sp__fan">
        <button v-for="item in fan" :key="item.id" type="button" :title="item.title" @click="emit('open', item.id)"><img :src="realPhoto(item) ? thumbnailUrl(realPhoto(item), 72) : picturesOf(item)[0].thumb" alt="" @error="hideBroken" /></button>
        <small v-if="canBrand && swappable.length">{{ withReal === swappable.length ? k('realAll') : withReal ? k('realSome', { count: swappable.length - withReal }) : k('realNone') }}</small>
      </div>
      <button v-if="siblings.length" type="button" class="vg-btn vg-btn--sm sp__more" data-testid="goods-siblings" @click="emit('more', siblings)">{{ k('addSiblings', { count: siblings.length }) }}</button>

      <section v-if="canBrand" class="is-first">
        <template v-if="swappable.length">
          <h4>{{ k('newLook') }}</h4>
          <LookPicker v-model="looks" :categories="categories" />
        </template>
        <button v-if="swappable.length && !brandReady" type="button" class="vg-btn vg-btn--primary sp__main" data-testid="goods-kit" @click="emit('kit')"><PenLine :size="15" />{{ t('listing.brand.kitFill') }}</button>
        <button v-else type="button" class="vg-btn vg-btn--primary sp__main" :disabled="busy || !swappable.length || swappable.length > BRAND_MAX_ITEMS" v-need="['products','editShopProducts','spendPoints']" data-testid="goods-swap" @click="swap"><LoaderCircle v-if="busy" :size="15" class="vg-spin" /><Sparkles v-else :size="15" />{{ k('swapCount', { count: swappable.length }) }}</button>
        <p v-if="swapError" class="sp__error" role="alert">{{ swapError }}</p>
        <p>{{ swapHint }}<template v-if="points !== null && swappable.length && swappable.length <= BRAND_MAX_ITEMS"> {{ k('swapCost', { images, points: images * points }) }}</template></p>
        <button v-if="swappable.length && swappable.length <= BRAND_MAX_ITEMS" type="button" class="sp__link" data-testid="goods-templates" @click="emit('templates', swappable.map((item) => item.id))">{{ k('otherTemplates') }}</button>
      </section>

      <section v-if="lacking">
        <button type="button" class="vg-btn sp__main" v-need="['products','editShopProducts']" data-testid="goods-fill" @click="emit('fill')"><ClipboardCheck :size="15" />{{ k('fill.title') }}</button>
        <p>{{ ids.length > MAX_CODE ? k('fill.panelMany') : k('fill.panel', { count: countText(lacking, locale) }) }}</p>
      </section>

      <section>
        <div class="sp__grid"><button v-for="item in CHANGES" :key="item.kind" type="button" class="vg-btn" v-need="['products','editShopProducts']" :data-testid="`goods-${item.kind}`" @click="emit('change', item.kind)"><component :is="item.icon" :size="14" />{{ k(`change.title.${item.kind}`) }}</button></div>
        <button v-if="canCopy" type="button" class="vg-btn sp__main" v-need="['products','editShopProducts']" data-testid="goods-copy" @click="emit('copy')"><CopyPlus :size="15" />{{ k('copy.title') }}</button>
      </section>

      <section>
        <h4>{{ k('codeTitle') }}</h4>
        <form class="sp__code" @submit.prevent="save(normalized)">
          <input v-model="code" class="vg-input" type="text" :placeholder="currentCodes.length > 1 ? k('codeMany', { count: currentCodes.length }) : k('codePlaceholder')" :aria-label="k('codeTitle')" data-testid="goods-code" />
          <button type="submit" class="vg-btn" :disabled="busy || !normalized || unchanged || ids.length > MAX_CODE" data-testid="goods-code-save"><LoaderCircle v-if="busy" :size="14" class="vg-spin" /><Check v-else :size="14" />{{ k('codeSave') }}</button>
        </form>
        <p v-if="error" class="sp__error" role="alert">{{ error }}</p>
        <p v-else>{{ ids.length > MAX_CODE ? k('codeTooMany', { count: MAX_CODE }) : hasMixed ? k('codeMixed') : k('codeHint') }}</p>
        <button v-if="manual && ids.length <= MAX_CODE" type="button" class="sp__link" :disabled="busy" @click="save('')">{{ k('codeReset') }}</button>
      </section>

      <section>
        <button v-if="ids.length === 1 && isOwner()" type="button" class="vg-btn sp__main" @click="emit('editor', ids[0])"><ExternalLink :size="14" />{{ k('openSeller') }}</button>
        <button type="button" class="sp__link sp__remove" v-need="['products','editShopProducts']" data-testid="goods-remove" @click="emit('change', 'remove')"><Trash2 :size="13" />{{ k('change.title.remove') }}</button>
      </section>
    </div>
  </aside>
</template>

<style scoped>
.sp { display: flex; flex: none; flex-direction: column; width: 320px; overflow: hidden; border: 1px solid var(--theme-border); border-radius: 12px; background: var(--theme-panel); animation: sp-in .2s cubic-bezier(.2, .8, .2, 1); }
@keyframes sp-in { from { opacity: 0; transform: translateX(14px); } }
.sp header { display: flex; flex: none; align-items: center; justify-content: space-between; height: 52px; padding: 0 10px 0 18px; border-bottom: 1px solid var(--theme-divider); font-size: 14px; }
.sp header button { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 8px; color: var(--theme-text-muted); }
.sp header button:hover { background: var(--theme-control-hover); color: var(--theme-text); }
.sp button:not(.vg-btn, .lk__one, .vg-seg__btn) { border: 0; background: none; font: inherit; cursor: pointer; }
.sp__body { flex: 1; min-height: 0; overflow-y: auto; }
.sp__fan { display: flex; align-items: center; gap: 10px; margin: 16px 18px 14px; }
.sp__fan button { flex: none; padding: 0; border-radius: var(--km-radius-md); }
.sp__fan img { display: block; width: 60px; height: 60px; border-radius: var(--km-radius-md); background: var(--km-raised); object-fit: cover; }
.sp__fan small { min-width: 0; color: var(--km-muted); font-size: 12px; line-height: 1.5; }
.sp__more { display: flex; width: calc(100% - 36px); margin: 0 18px 14px; justify-content: center; }
.sp section { display: flex; flex-direction: column; gap: 8px; padding: 16px 18px; border-top: 1px solid var(--theme-divider); }
.sp section.is-first { border-top: 0; padding-top: 0; }
.sp h4 { margin: 0; font-size: 14px; font-weight: 600; }
.sp p { margin: 0; color: var(--theme-text-muted); font-size: 13px; line-height: 1.6; }
.sp .sp__error { color: var(--theme-danger-text); }
.sp__main { width: 100%; height: 38px; justify-content: center; }
.sp__grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.sp__grid .vg-btn { height: 36px; justify-content: center; padding: 0 8px; }
.sp__code { display: flex; gap: 8px; }
.sp__code .vg-input { flex: 1; }
.sp .sp__link { align-self: flex-start; padding: 0; color: var(--theme-text-secondary); font-size: 13px; text-decoration: underline; text-underline-offset: 3px; }
.sp .sp__link:hover { color: var(--theme-text); }
.sp .sp__remove { display: flex; align-items: center; gap: 6px; color: var(--theme-text-muted); text-decoration: none; }
.sp .sp__remove:hover { color: var(--theme-danger-text); }
@media (max-width: 1240px) { .sp { position: absolute; top: 0; right: 0; bottom: 0; z-index: 10; box-shadow: var(--theme-shadow-dialog); } }
@media (prefers-reduced-motion: reduce) { .sp { animation: none; } }
</style>
