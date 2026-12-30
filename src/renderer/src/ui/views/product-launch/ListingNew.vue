<script setup lang="ts">
import { can } from '@/lib/teamAccess'
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Box, CircleAlert, CircleCheck, DollarSign, ImagePlus, Languages, LoaderCircle, Sparkles, Stamp, Upload, X } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'
import { LISTING_MAX_LINKS, listingPrice, normalizeListingOptions, parse1688Links, type ListingOptions, type ListingPricing } from '../../../../../shared/listingDraft'
import { SHOP_MARKET_CODES, marketPrice, shopMarket, type ShopMarket } from '../../../../../shared/shopMarket'

/** 一键上新 · 新建：粘贴 1688 链接 + 选优化方案 → 开始采集并优化 */
const emit = defineEmits<{ created: [ids: string[]]; classic: [] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.${key}`, params)

const links = ref('')
const options = ref<ListingOptions>(normalizeListingOptions({}))
const templates = ref<Array<{ id: string; name: string }>>([])
const advanced = ref(false)
const busy = ref(false)
const error = ref('')

const parsed = computed(() => parse1688Links(links.value))
const tooMany = computed(() => parsed.value.ok.length > LISTING_MAX_LINKS)
const canStart = computed(() => parsed.value.ok.length > 0 && !tooMany.value && !busy.value)
/** 例子：成本 ¥30 的商品卖多少 */
const sample = computed(() => listingPrice(30, options.value.pricing))
const messageOf = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')

/* ---- 上到哪个国家：文案语言、币种、定价跟着换 ---- */
const regions = ref<string[]>([])
/** 有店的国家才列出来，只有一个国家就不用选 */
const marketChoices = computed(() => SHOP_MARKET_CODES.filter((code) => code === options.value.market || regions.value.includes(code)))
const pricings = ref<Partial<Record<ShopMarket, ListingPricing>>>({})
const symbol = computed(() => shopMarket(options.value.market).symbol)
const lang = computed(() => t(`ai.launch.lang.${options.value.market}`))
const marketName = (code: ShopMarket) => t(`ai.launch.market.${code}`)
const money = (value: number) => marketPrice(value, options.value.market)
function setMarket(market: ShopMarket) {
  pricings.value[options.value.market] = { ...options.value.pricing }
  options.value.pricing = { ...(pricings.value[market] || shopMarket(market).pricing) }
  options.value.market = market
}

async function start() {
  if (!canStart.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await window.api.listingDrafts.create({ links: links.value, options: JSON.parse(JSON.stringify(options.value)) })
    links.value = ''
    emit('created', result.drafts.map((draft) => draft.id))
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    busy.value = false
  }
}

function resetPricing() {
  options.value.pricing = { ...shopMarket(options.value.market).pricing }
}

onMounted(async () => {
  const [settings, list, shops] = await Promise.all([window.api.listingDrafts.settings().catch(() => null), window.api.productWatermark.listTemplates({ ownerComputer: true }).catch(() => []), window.api.listingDrafts.shops().catch(() => [])])
  if (settings) {
    options.value = normalizeListingOptions(settings.options)
    pricings.value = settings.pricings || {}
  }
  regions.value = shops.map((shop) => shop.region)
  // 上次的国家已经没有店了：换到有店的
  if (regions.value.length && !regions.value.includes(options.value.market)) {
    const open = SHOP_MARKET_CODES.find((code) => regions.value.includes(code))
    if (open) setMarket(open)
  }
  templates.value = Array.isArray(list) ? list : []
  if (options.value.watermarkTemplateId && !templates.value.some((item) => item.id === options.value.watermarkTemplateId)) options.value.watermarkTemplateId = ''
})
</script>

<template>
  <div class="lnw" data-testid="listing-new">
    <section class="vg-card lnw__links">
      <div class="lnw__head"><h2>{{ k('pasteTitle') }}</h2><small>{{ k('pasteHint', { max: LISTING_MAX_LINKS }) }}</small>
        <span class="lnw__found">
          <span v-if="parsed.ok.length" class="km-tag success">{{ k('foundCount', { count: parsed.ok.length }) }}</span>
          <span v-if="parsed.bad.length" class="km-tag warning" :title="parsed.bad.join('\n')">{{ k('badCount', { count: parsed.bad.length }) }}</span>
          <span v-if="tooMany" class="km-tag danger">{{ k('tooMany', { max: LISTING_MAX_LINKS }) }}</span>
        </span>
      </div>
      <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('close')" @click="error = ''"><X :size="14" /></button></div>
      <textarea v-model="links" class="vg-textarea lnw__area" rows="8" spellcheck="false" :placeholder="k('pastePlaceholder')" :aria-label="k('pasteTitle')" data-testid="listing-links" />
      <ul v-if="parsed.ok.length" class="lnw__list">
        <li v-for="link in parsed.ok.slice(0, LISTING_MAX_LINKS)" :key="link.offerId || link.url"><CircleCheck :size="15" /><span>{{ link.url }}</span><small>{{ link.short ? k('shortLink') : link.offerId }}</small></li>
      </ul>
      <div v-if="can('productLaunch.create')" class="lnw__alt"><ImagePlus :size="16" /><span>{{ ut('k_lay_goods_nolink') }}</span><button type="button" class="vg-btn" @click="emit('classic')"><Upload :size="15" />{{ k('classic') }}</button></div>
    </section>

    <aside class="vg-card vg-card--flush lnw__plan">
      <div class="lnw__head"><h2>{{ k('planTitle') }}</h2>
        <select v-if="marketChoices.length > 1" class="vg-select vg-select--sm lnw__found lnw__market" :value="options.market" :aria-label="k('marketPick')" data-testid="listing-market" @change="setMarket(($event.target as HTMLSelectElement).value as ShopMarket)"><option v-for="code in marketChoices" :key="code" :value="code">{{ k('marketShop', { market: marketName(code) }) }}</option></select>
        <span v-else class="km-tag neutral lnw__found">{{ k('marketShop', { market: marketName(options.market) }) }}</span>
      </div>
      <div class="lnw__opt"><Box :size="17" /><span class="lnw__text"><b>{{ k('optCollect') }}</b><small>{{ k('optCollectDesc') }}</small></span><small>{{ ut('k_lay_goods_must') }}</small></div>
      <div class="lnw__opt"><Languages :size="17" /><span class="lnw__text"><b>{{ k('optCopy', { lang }) }}</b><small>{{ k('optCopyDesc', { market: marketName(options.market) }) }}</small></span>
        <button type="button" class="vg-switch" :class="{ 'is-on': options.copy }" role="switch" :aria-checked="options.copy" :aria-label="k('optCopy', { lang })" @click="options.copy = !options.copy"><span class="vg-switch__track"></span></button>
      </div>
      <div class="lnw__opt"><Stamp :size="17" /><span class="lnw__text"><b>{{ k('optWatermark') }}</b><small>{{ templates.length ? ut('k_lay_goods_wm_main') : k('noTemplates') }}</small></span>
        <select v-model="options.watermarkTemplateId" class="vg-select lnw__select" :aria-label="k('optWatermark')">
          <option value="">{{ k('noWatermark') }}</option>
          <option v-for="item in templates" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
      </div>
      <div class="lnw__opt"><DollarSign :size="17" /><span class="lnw__text"><b>{{ k('optPricing') }}</b><small>{{ k('pricingLine', { rate: options.pricing.rate, markup: options.pricing.markup, shipping: money(options.pricing.shipping), stock: options.defaultStock }) }}</small><small>{{ k('pricingSample', { price: money(sample) }) }}</small></span>
        <button type="button" class="vg-btn vg-btn--sm" :title="k('advanced')" :aria-expanded="advanced" data-testid="listing-pricing" @click="advanced = !advanced">{{ ut('k_lay_goods_edit') }}</button>
      </div>
      <div v-if="advanced" class="lnw__adv">
        <label><span>{{ k('rate', { symbol }) }}</span><input v-model.number="options.pricing.rate" type="number" min="0.01" step="any" class="vg-input vg-input--sm" /></label>
        <label><span>{{ k('markup') }}</span><input v-model.number="options.pricing.markup" type="number" min="0.1" step="0.1" class="vg-input vg-input--sm" /></label>
        <label><span>{{ k('shipping', { symbol }) }}</span><input v-model.number="options.pricing.shipping" type="number" min="0" step="any" class="vg-input vg-input--sm" /></label>
        <label><span>{{ k('roundTo', { symbol }) }}</span><input v-model.number="options.pricing.roundTo" type="number" min="0.01" step="any" class="vg-input vg-input--sm" /></label>
        <label><span>{{ k('defaultStock') }}</span><input v-model.number="options.defaultStock" type="number" min="0" class="vg-input vg-input--sm" /></label>
        <button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="resetPricing">{{ k('resetPricing') }}</button>
      </div>
      <p class="lnw__next">{{ k('nextPhase') }}：{{ k('optCleanImages') }}</p>
    </aside>
  </div>
  <div class="km-actionbar">
    <span :class="parsed.ok.length ? 'km-ok' : 'km-lack'"><component :is="parsed.ok.length ? CircleCheck : CircleAlert" />{{ parsed.ok.length ? ut('k_lay_goods_n_products', [parsed.ok.length]) : ut('k_lay_goods_no_product') }}</span>
    <span v-if="options.copy" class="km-ok"><CircleCheck />{{ k('optCopy', { lang }) }}</span>
    <div class="km-actionbar__right">
      <small class="lnw__hint">{{ k('collectCost') }} · {{ k('startHint') }}</small>
      <button type="button" class="vg-btn vg-btn--primary" :disabled="!canStart" data-testid="listing-start" @click="start"><LoaderCircle v-if="busy" :size="16" class="vg-spin" /><Sparkles v-else :size="16" />{{ k('startCollect') }}</button>
    </div>
  </div>
</template>

<style scoped>
.lnw { display: grid; grid-template-columns: minmax(0, 1fr) 440px; gap: 14px; align-items: start; }
.lnw__links { display: flex; flex-direction: column; gap: 14px; }
.lnw__head { display: flex; align-items: center; gap: 10px; }
.lnw__head h2 { margin: 0; font-size: 14px; font-weight: 600; color: var(--km-text); }
.lnw__head small, .lnw__hint { font-size: 13px; color: var(--km-muted); }
.lnw__found { display: flex; gap: 8px; margin-left: auto; }
.lnw__plan .lnw__head { min-height: 44px; padding: 0 16px; }
.lnw__area { width: 100%; min-height: 180px; font-family: inherit; font-size: 13px; resize: vertical; }
.lnw__list { margin: 0; padding: 0; list-style: none; border: 1px solid var(--km-line); border-radius: var(--km-radius-md); overflow: hidden; }
.lnw__list li { display: flex; align-items: center; gap: 10px; min-height: 38px; padding: 0 12px; font-size: 13px; color: var(--km-body); }
.lnw__list li + li { border-top: 1px solid var(--km-line); }
.lnw__list li > svg { color: var(--km-success); flex-shrink: 0; }
.lnw__list li span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lnw__list small { font-size: 12px; color: var(--km-muted); font-variant-numeric: tabular-nums; }
.lnw__alt { display: flex; align-items: center; gap: 10px; padding-top: 14px; border-top: 1px solid var(--km-line); font-size: 13px; color: var(--km-text); }
.lnw__alt > button { margin-left: auto; }
.lnw__opt { display: flex; align-items: center; gap: 14px; min-height: 64px; padding: 12px 16px; border-top: 1px solid var(--km-line); }
.lnw__opt > svg { flex-shrink: 0; color: var(--km-muted); }
.lnw__opt > :not(svg, .lnw__text) { flex-shrink: 0; }
.lnw__opt small, .lnw__next { font-size: 12px; line-height: 1.5; color: var(--km-muted); }
.lnw__text { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; font-size: 13px; color: var(--km-text); }
.lnw__text b { font-weight: 600; }
.lnw__market { width: auto; }
.lnw__select { width: 132px; }
.lnw__adv { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; align-items: end; margin: 0 16px 14px 47px; }
.lnw__adv label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--km-muted); }
.lnw__next { margin: 0; padding: 12px 16px; border-top: 1px solid var(--km-line); }
@media (max-width: 1360px) { .lnw { grid-template-columns: minmax(0, 1fr); } }
</style>
