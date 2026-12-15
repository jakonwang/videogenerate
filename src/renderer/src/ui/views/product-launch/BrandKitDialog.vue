<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { BadgeCheck, ImagePlus, LoaderCircle, X } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import type { BrandKit, BrandKitInput } from '../../../../../shared/brandTemplates'

/** 品牌资料：填一次，所有模板共用 */
const props = defineProps<{ kit: BrandKit }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.brand.${key}`, params)

const IMAGES = ['wordmarkPath', 'logoPath', 'giftBoxPath'] as const
const brandName = ref(props.kit.brandName)
const accent = ref(props.kit.accent)
const policy = ref(props.kit.policy)
const policyVi = ref(props.kit.policyVi)
const images = ref<Record<(typeof IMAGES)[number], string>>({ wordmarkPath: props.kit.wordmarkPath || '', logoPath: props.kit.logoPath || '', giftBoxPath: props.kit.giftBoxPath || '' })
const busy = ref(false)
const error = ref('')

async function pick(key: (typeof IMAGES)[number]) {
  const paths = (await window.api.pickFiles({ title: k(`kit.${key}`), filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }], multiple: false })) as string[]
  if (paths?.[0]) images.value[key] = paths[0]
}

async function save() {
  if (busy.value || !brandName.value.trim()) return
  busy.value = true
  error.value = ''
  try {
    const input: BrandKitInput = { brandName: brandName.value, accent: accent.value, policy: policy.value, policyVi: policyVi.value }
    for (const key of IMAGES) if (images.value[key] !== (props.kit[key] || '')) input[key] = images.value[key] || null
    await window.api.brandTemplates.saveKit(input)
    emit('saved')
  } catch (cause) {
    error.value = String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="vg-scope vg-backdrop" @click.self="!busy && emit('close')" @keydown.esc="!busy && emit('close')">
    <section class="vg-dialog vg-dialog--wide" role="dialog" aria-modal="true" aria-labelledby="brand-kit-title" data-testid="brand-kit">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><BadgeCheck :size="26" /></span><div><h2 id="brand-kit-title">{{ k('kitTitle') }}</h2><p>{{ k('kit.hint') }}</p></div></div>
        <button type="button" class="vg-icon-btn" :aria-label="k('close')" :disabled="busy" @click="emit('close')"><X :size="20" /></button>
      </header>
      <div class="vg-dialog__body">
        <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
        <div class="bkd__row">
          <label class="vg-field bkd__name"><span class="vg-field__label">{{ k('kit.brandName') }}</span><input v-model="brandName" class="vg-input" maxlength="30" :placeholder="k('kit.brandNamePlaceholder')" data-testid="brand-kit-name" /></label>
          <label class="vg-field"><span class="vg-field__label">{{ k('kit.accent') }}</span><span class="bkd__color"><input v-model="accent" type="color" /><code>{{ accent }}</code></span></label>
        </div>
        <div class="bkd__images">
          <div v-for="key in IMAGES" :key="key" class="bkd__image">
            <button type="button" class="bkd__drop" :aria-label="k(`kit.${key}`)" @click="pick(key)"><img v-if="images[key]" :src="thumbnailUrl(images[key], 240)" alt="" /><ImagePlus v-else :size="22" /></button>
            <b>{{ k(`kit.${key}`) }}</b><small>{{ k(`kit.${key}Hint`) }}</small>
            <button v-if="images[key]" type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="images[key] = ''">{{ k('remove') }}</button>
          </div>
        </div>
        <label class="vg-field"><span class="vg-field__label">{{ k('kit.policy') }}</span><textarea v-model="policy" class="vg-textarea" rows="3" maxlength="1200" :placeholder="k('kit.policyPlaceholder')" /><span class="vg-field__hint">{{ k('kit.policyHint') }}</span></label>
        <label v-if="kit.policyVi && policy === kit.policy" class="vg-field"><span class="vg-field__label">{{ k('kit.policyVi') }}</span><textarea v-model="policyVi" class="vg-textarea" rows="3" maxlength="1500" /></label>
      </div>
      <footer class="vg-dialog__foot"><div class="vg-dialog__foot-actions">
        <button type="button" class="vg-btn" :disabled="busy" @click="emit('close')">{{ k('cancel') }}</button>
        <button type="button" class="vg-btn vg-btn--primary" :disabled="busy || !brandName.trim()" data-testid="brand-kit-save" @click="save"><LoaderCircle v-if="busy" :size="16" class="vg-spin" />{{ k('kit.save') }}</button>
      </div></footer>
    </section>
  </div>
</template>

<style scoped>
.bkd__row { display: flex; gap: 16px; }
.bkd__name { flex: 1; }
.bkd__color { display: flex; align-items: center; gap: 8px; height: 36px; font-size: 12px; color: var(--theme-text-muted); }
.bkd__color input { width: 44px; height: 32px; padding: 2px; border: 1px solid var(--theme-border-control); border-radius: 8px; background: var(--theme-input); cursor: pointer; }
.bkd__images { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
.bkd__image { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--theme-text); }
.bkd__image small { font-size: 12px; line-height: 1.5; color: var(--theme-text-muted); }
.bkd__image .vg-btn { align-self: flex-start; }
.bkd__drop { display: grid; place-items: center; height: 120px; margin-bottom: 4px; padding: 10px; overflow: hidden; border: 1.5px dashed var(--theme-border-control); border-radius: 10px; background: var(--theme-input); color: var(--theme-accent); cursor: pointer; }
.bkd__drop:has(img) { border-style: solid; background: #fff; }
.bkd__drop img { max-width: 100%; max-height: 98px; object-fit: contain; }
@media (max-width: 700px) { .bkd__row { flex-direction: column; } .bkd__images { grid-template-columns: 1fr; } }
</style>
