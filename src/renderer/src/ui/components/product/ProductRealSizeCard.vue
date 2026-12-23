<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Ruler } from 'lucide-vue-next'
import { cleanSizeMm } from '../../../../../shared/productSize'
import { shootKindOf } from '../../../../../shared/viralKinds'

/** 商品详情里的真实大小：填了，出图就照这个大小画 */
const props = defineProps<{ product: { id: string; name?: string; type?: string; realSizeMm?: number }; save: (mm?: number) => Promise<void>; focus?: boolean }>()
const { t } = useI18n()
const draft = ref('')
const saving = ref(false)
const error = ref('')
const kind = computed(() => shootKindOf(props.product))
const typed = computed(() => String(draft.value ?? '').trim())
const changed = computed(() => typed.value !== String(props.product.realSizeMm ?? ''))

watch(() => [props.product.id, props.product.realSizeMm], () => {
  draft.value = String(props.product.realSizeMm ?? '')
  error.value = ''
}, { immediate: true })

const input = ref<HTMLInputElement | null>(null)
onMounted(() => {
  if (!props.focus || !input.value) return
  input.value.scrollIntoView({ block: 'center' })
  input.value.focus({ preventScroll: true })
})

async function submit() {
  if (!changed.value || saving.value) return
  const mm = typed.value ? cleanSizeMm(kind.value, typed.value) : undefined
  if (typed.value && !mm) {
    error.value = t('productLibrary.realSize.bad')
    return
  }
  saving.value = true
  error.value = ''
  try {
    await props.save(mm)
    draft.value = String(mm ?? '')
  } catch (reason) {
    error.value = String((reason as Error)?.message || reason)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <article class="vg-card" data-testid="product-real-size">
    <div class="vg-card__head"><span class="vg-card__title"><Ruler :size="16" /> {{ t('productLibrary.realSize.title') }}</span></div>
    <form class="psize" novalidate @submit.prevent="submit">
      <input ref="input" v-model="draft" class="vg-input" type="number" step="any" inputmode="decimal" :aria-label="t('productLibrary.realSize.title')" :placeholder="t('productLibrary.realSize.auto')" data-testid="product-real-size-input" />
      <span>mm</span>
      <button class="vg-btn vg-btn--primary vg-btn--sm" type="submit" :disabled="!changed || saving" data-testid="product-real-size-save">{{ t('productLibrary.realSize.save') }}</button>
    </form>
    <p class="psize__note" :class="{ 'is-bad': error }" :role="error ? 'alert' : undefined">{{ error || t(`productLibrary.realSize.how.${kind}`) }}</p>
  </article>
</template>

<style scoped>
.psize { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--km-muted); }
.psize .vg-input { flex: 1; min-width: 0; }
.psize__note { margin: 8px 0 0; font-size: 12px; line-height: 1.5; color: var(--km-muted); }
.psize__note.is-bad { color: var(--km-danger); }
</style>
