<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { FileText, Plus, X } from 'lucide-vue-next'
import { BRAND_MAX_SPECS, type BrandCopy, type BrandItemView } from '../../../../../shared/brandTemplates'
import { shopMarketOf } from '../../../../../shared/shopMarket'

/** 改图上的字：只重新排版，不扣点 */
const props = defineProps<{ item: BrandItemView; busy: boolean }>()
const emit = defineEmits<{ close: []; save: [copy: BrandCopy] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.brand.${key}`, params)
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value))

const FIELDS = [
  { key: 'name', max: 40 },
  { key: 'moodTitle', max: 40 },
  { key: 'moodText', max: 180 },
  { key: 'craftTitle', max: 50 },
  { key: 'craftText', max: 130 },
] as const
const copy = ref<BrandCopy>(plain(props.item.copy!))
const dialog = ref<HTMLElement | null>(null)
onMounted(() => dialog.value?.focus())
</script>

<template>
  <div class="vg-scope vg-backdrop" @click.self="emit('close')" @keydown.esc="emit('close')">
    <form ref="dialog" class="vg-dialog vg-dialog--wide bcd" role="dialog" aria-modal="true" aria-labelledby="brand-copy-title" tabindex="-1" data-testid="brand-copy-dialog" @submit.prevent="emit('save', plain(copy))">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><FileText :size="24" /></span><div><h2 id="brand-copy-title">{{ k('editCopy') }}</h2><p>{{ k('editHint', { lang: t(`ai.launch.lang.${shopMarketOf(props.item.market)}`) }) }}</p></div></div>
        <button type="button" class="vg-icon-btn" :aria-label="k('close')" @click="emit('close')"><X :size="20" /></button>
      </header>
      <div class="vg-dialog__body bcd__body">
        <label v-for="field in FIELDS" :key="field.key" :class="{ 'is-wide': field.max > 100 }"><span>{{ k(`field.${field.key}`) }}</span><input v-model="copy[field.key]" class="vg-input" :maxlength="field.max" /></label>
        <div class="bcd__specs">
          <span>{{ k('specs') }}</span>
          <div v-for="(spec, index) in copy.specs" :key="index"><input v-model="spec.label" class="vg-input" :placeholder="k('specLabel')" maxlength="28" /><input v-model="spec.value" class="vg-input" :placeholder="k('specValue')" maxlength="60" /><button type="button" class="vg-icon-btn" :aria-label="k('remove')" @click="copy.specs.splice(index, 1)"><X :size="15" /></button></div>
          <button v-if="copy.specs.length < BRAND_MAX_SPECS" type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="copy.specs.push({ label: '', value: '' })"><Plus :size="14" />{{ k('addSpec') }}</button>
        </div>
      </div>
      <footer class="vg-dialog__foot"><div class="vg-dialog__foot-actions">
        <button type="button" class="vg-btn" @click="emit('close')">{{ k('cancel') }}</button>
        <button type="submit" class="vg-btn vg-btn--primary" :disabled="busy || !copy.name.trim()">{{ k('saveCopy') }}</button>
      </div></footer>
    </form>
  </div>
</template>

<style scoped>
.bcd { outline: none; }
.bcd__body { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.bcd label, .bcd__specs { display: flex; flex-direction: column; gap: 6px; min-width: 0; color: var(--km-muted); font-size: 13px; }
.bcd .is-wide, .bcd__specs { grid-column: 1 / -1; }
.bcd__specs > div { display: grid; grid-template-columns: 1fr 2fr 36px; gap: 8px; }
.bcd__specs > .vg-btn { align-self: flex-start; }
</style>
