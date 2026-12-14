<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Box, DollarSign, Eraser, Languages, Link2, LoaderCircle, Search, SlidersHorizontal, Sparkles, Stamp, Upload, X } from 'lucide-vue-next'
import { DEFAULT_LISTING_PRICING, LISTING_MAX_LINKS, listingPrice, normalizeListingOptions, parse1688Links, type ListingOptions } from '../../../../../shared/listingDraft'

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
const vnd = (value: number) => `₫${Math.round(value).toLocaleString('vi-VN')}`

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
  options.value.pricing = { ...DEFAULT_LISTING_PRICING }
}

onMounted(async () => {
  const [settings, list] = await Promise.all([window.api.listingDrafts.settings().catch(() => null), window.api.productWatermark.listTemplates().catch(() => [])])
  if (settings) options.value = normalizeListingOptions(settings.options)
  templates.value = Array.isArray(list) ? list : []
  if (options.value.watermarkTemplateId && !templates.value.some((item) => item.id === options.value.watermarkTemplateId)) options.value.watermarkTemplateId = ''
})
</script>

<template>
  <div class="lnw" data-testid="listing-new">
    <section class="vg-card lnw__card lnw__links">
      <div class="lnw__head"><span class="lnw__ico"><Link2 :size="16" /></span><h2>{{ k('pasteTitle') }}</h2><small>{{ k('pasteHint', { max: LISTING_MAX_LINKS }) }}</small></div>
      <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('close')" @click="error = ''"><X :size="14" /></button></div>
      <textarea v-model="links" class="vg-textarea lnw__area" rows="6" spellcheck="false" :placeholder="k('pastePlaceholder')" data-testid="listing-links" />
      <div class="lnw__found">
        <span v-if="parsed.ok.length" class="vg-pill vg-pill--accent">{{ k('foundCount', { count: parsed.ok.length }) }}</span>
        <span v-if="parsed.bad.length" class="vg-pill vg-pill--amber" :title="parsed.bad.join('\n')">{{ k('badCount', { count: parsed.bad.length }) }}</span>
        <span v-if="tooMany" class="vg-pill vg-pill--red">{{ k('tooMany', { max: LISTING_MAX_LINKS }) }}</span>
        <small>{{ k('collectCost') }}</small>
        <span class="lnw__alt"><small>{{ k('orElse') }}</small><button type="button" class="vg-btn vg-btn--sm" @click="emit('classic')"><Upload :size="14" />{{ k('classic') }}</button></span>
      </div>
      <ul v-if="parsed.ok.length" class="lnw__list">
        <li v-for="link in parsed.ok.slice(0, LISTING_MAX_LINKS)" :key="link.offerId || link.url"><Box :size="14" /><span>{{ link.url }}</span><code>{{ link.short ? k('shortLink') : link.offerId }}</code></li>
      </ul>
    </section>

    <aside class="vg-card lnw__card lnw__plan">
      <div class="lnw__head"><span class="lnw__ico"><Sparkles :size="16" /></span><h2>{{ k('planTitle') }}</h2><span class="vg-pill">{{ k('marketVN') }}</span></div>
      <div class="lnw__opt is-on">
        <span class="lnw__opt-ico"><Search :size="16" /></span>
        <span class="lnw__opt-text"><b>{{ k('optCollect') }}</b><small>{{ k('optCollectDesc') }}</small></span>
      </div>
      <div class="lnw__opt" :class="{ 'is-on': options.copy }">
        <span class="lnw__opt-ico"><Languages :size="16" /></span>
        <span class="lnw__opt-text"><b>{{ k('optCopy') }}</b><small>{{ k('optCopyDesc') }}</small></span>
        <button type="button" class="vg-switch" :class="{ 'is-on': options.copy }" role="switch" :aria-checked="options.copy" :aria-label="k('optCopy')" @click="options.copy = !options.copy"><span class="vg-switch__track"></span></button>
      </div>
      <div class="lnw__opt" :class="{ 'is-on': options.watermarkTemplateId }">
        <span class="lnw__opt-ico"><Stamp :size="16" /></span>
        <span class="lnw__opt-text"><b>{{ k('optWatermark') }}</b>
          <select v-model="options.watermarkTemplateId" class="vg-select vg-select--sm">
            <option value="">{{ k('noWatermark') }}</option>
            <option v-for="item in templates" :key="item.id" :value="item.id">{{ item.name }}</option>
          </select>
          <small v-if="!templates.length">{{ k('noTemplates') }}</small>
        </span>
      </div>
      <div class="lnw__opt is-on">
        <span class="lnw__opt-ico"><DollarSign :size="16" /></span>
        <span class="lnw__opt-text"><b>{{ k('optPricing') }}</b><small>{{ k('pricingLine', { rate: options.pricing.rate, markup: options.pricing.markup, shipping: vnd(options.pricing.shipping), stock: options.defaultStock }) }}</small><small class="lnw__eg">{{ k('pricingSample', { price: vnd(sample) }) }}</small></span>
      </div>
      <div class="lnw__opt is-off">
        <span class="lnw__opt-ico"><Eraser :size="16" /></span>
        <span class="lnw__opt-text"><b>{{ k('optCleanImages') }}</b><small>{{ k('nextPhase') }}</small></span>
      </div>

      <button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" :aria-expanded="advanced" @click="advanced = !advanced"><SlidersHorizontal :size="14" />{{ k('advanced') }}</button>
      <div v-if="advanced" class="lnw__adv">
        <label><span>{{ k('rate') }}</span><input v-model.number="options.pricing.rate" type="number" min="1" class="vg-input vg-input--sm" /></label>
        <label><span>{{ k('markup') }}</span><input v-model.number="options.pricing.markup" type="number" min="0.1" step="0.1" class="vg-input vg-input--sm" /></label>
        <label><span>{{ k('shipping') }}</span><input v-model.number="options.pricing.shipping" type="number" min="0" step="1000" class="vg-input vg-input--sm" /></label>
        <label><span>{{ k('roundTo') }}</span><input v-model.number="options.pricing.roundTo" type="number" min="1" class="vg-input vg-input--sm" /></label>
        <label><span>{{ k('defaultStock') }}</span><input v-model.number="options.defaultStock" type="number" min="0" class="vg-input vg-input--sm" /></label>
        <button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="resetPricing">{{ k('resetPricing') }}</button>
      </div>

      <button type="button" class="vg-btn vg-btn--primary vg-btn--lg vg-btn--block" :disabled="!canStart" data-testid="listing-start" @click="start"><LoaderCircle v-if="busy" :size="16" class="vg-spin" /><Sparkles v-else :size="16" />{{ k('start') }}</button>
      <small class="lnw__foot">{{ k('startHint') }}</small>
    </aside>
  </div>
</template>

<style scoped>
.lnw { display: grid; grid-template-columns: minmax(0, 8fr) minmax(300px, 4fr); gap: 14px; align-items: start; }
.lnw__card { display: flex; flex-direction: column; gap: 12px; padding: 16px 18px; }
.lnw__head { display: flex; align-items: center; gap: 10px; }
.lnw__head h2 { margin: 0; font-size: 15px; font-weight: 600; color: var(--theme-text); }
.lnw__head small, .lnw__head .vg-pill { margin-left: auto; font-size: 12px; color: var(--theme-text-muted); }
.lnw__ico { display: grid; place-items: center; width: 28px; height: 28px; flex-shrink: 0; border-radius: 8px; background: var(--theme-accent-soft); color: var(--theme-control-selected-text); }
.lnw__area { width: 100%; min-height: 140px; font-family: inherit; font-size: 13px; resize: vertical; }
.lnw__found { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; color: var(--theme-text-muted); }
.lnw__alt { display: flex; align-items: center; gap: 8px; margin-left: auto; }
.lnw__list { display: flex; flex-direction: column; gap: 0; margin: 0; padding: 0; list-style: none; border: 1px solid var(--theme-border); border-radius: 10px; overflow: hidden; }
.lnw__list li { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-bottom: 1px solid var(--theme-divider); font-size: 12.5px; color: var(--theme-text-secondary); }
.lnw__list li:last-child { border-bottom: 0; }
.lnw__list li > svg { color: var(--theme-accent); flex-shrink: 0; }
.lnw__list li span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lnw__list code { font-size: 11.5px; color: var(--theme-text-muted); }
.lnw__opt { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border: 1px solid var(--theme-border); border-radius: 11px; background: var(--theme-input); }
.lnw__opt.is-on { border-color: color-mix(in srgb, var(--theme-accent) 45%, transparent); }
.lnw__opt.is-off { opacity: .55; }
.lnw__opt-ico { display: grid; place-items: center; width: 30px; height: 30px; flex-shrink: 0; border-radius: 8px; background: var(--theme-panel-soft); color: var(--theme-text-secondary); }
.lnw__opt.is-on .lnw__opt-ico { background: var(--theme-accent-soft); color: var(--theme-control-selected-text); }
.lnw__opt-text { display: flex; flex: 1; flex-direction: column; gap: 4px; min-width: 0; font-size: 13px; color: var(--theme-text); }
.lnw__opt-text b { font-weight: 500; }
.lnw__opt-text small { font-size: 12px; color: var(--theme-text-muted); }
.lnw__opt-text .lnw__eg { color: var(--theme-control-selected-text); }
.lnw__opt .vg-switch { margin-top: 4px; }
.lnw__adv { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; padding: 10px; border-radius: 10px; background: var(--theme-panel-soft); }
.lnw__adv label { display: flex; flex-direction: column; gap: 3px; font-size: 11.5px; color: var(--theme-text-muted); }
.lnw__foot { text-align: center; font-size: 11.5px; color: var(--theme-text-muted); }
@media (max-width: 980px) { .lnw { grid-template-columns: 1fr; } }
</style>
