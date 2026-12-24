<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'
import { normalizeProductCode } from '../../../../../shared/productCode'
import { HOT_TYPES } from '../../../../../shared/productCodeStats'
import { cleanSizeMm } from '../../../../../shared/productSize'
import { shootKindOf } from '../../../../../shared/viralKinds'
import CategorySelect from './CategorySelect.vue'
import { productCodeError } from './productCodeText'

/** 款式详情最前面的一行：款号、真实大小、类型、爆款类型，一个按钮一起保存 */
type Basics = { code?: string; realSizeMm?: number; type?: string; hotType?: string }
const props = defineProps<{ product: Basics & { id: string; name?: string }; usedTypes: string[]; save: (patch: Basics) => Promise<void>; focusSize?: boolean }>()
const { t } = useI18n()
const code = ref('')
const size = ref('')
const type = ref('')
const hotType = ref('')
const saving = ref(false)
const saved = ref(false)
const error = ref('')

// 分开盯着：后台刷新一项时，别把另一格没保存的字冲掉
watch(() => [props.product.id, props.product.code], () => { code.value = props.product.code || '' }, { immediate: true })
watch(() => [props.product.id, props.product.realSizeMm], () => { size.value = String(props.product.realSizeMm ?? '') }, { immediate: true })
watch(() => [props.product.id, props.product.type], () => { type.value = props.product.type || 'phone_case' }, { immediate: true })
watch(() => [props.product.id, props.product.hotType], () => { hotType.value = props.product.hotType || '' }, { immediate: true })
watch(() => props.product.id, () => { error.value = ''; saved.value = false })
watch([code, size, type, hotType], () => { error.value = '' })

const kind = computed(() => shootKindOf(props.product))
const typedSize = computed(() => String(size.value ?? '').trim())
const changedCode = computed(() => normalizeProductCode(code.value) !== normalizeProductCode(props.product.code))
const changedSize = computed(() => typedSize.value !== String(props.product.realSizeMm ?? ''))
const changedType = computed(() => type.value !== (props.product.type || 'phone_case'))
const changedHot = computed(() => hotType.value !== (props.product.hotType || ''))
const changed = computed(() => changedCode.value || changedSize.value || changedType.value || changedHot.value)
const hotOptions = computed(() => [...new Set([...HOT_TYPES, ...(props.product.hotType ? [props.product.hotType] : [])])])

const suggestion = ref<{ type: string; reason: string } | null>(null)
let request = 0
watch(() => props.product.code, async (value) => {
  const id = ++request
  const api = window.api.productCodes
  const detail = value && api ? await api.detail(value).catch(() => null) : null
  if (id === request) suggestion.value = detail?.suggestion ? { type: detail.suggestion, reason: detail.reason || '' } : null
}, { immediate: true })

const sizeInput = ref<HTMLInputElement | null>(null)
function showSize() {
  if (!props.focusSize || !sizeInput.value) return
  sizeInput.value.scrollIntoView({ block: 'center' })
  sizeInput.value.focus({ preventScroll: true })
}
onMounted(showSize)
watch(() => props.focusSize, showSize, { flush: 'post' })

async function run(patch: Basics) {
  saving.value = true
  saved.value = false
  error.value = ''
  try {
    await props.save(patch)
    saved.value = true
    window.setTimeout(() => (saved.value = false), 2000)
  } catch (reason) {
    error.value = productCodeError(reason, t)
  } finally {
    saving.value = false
  }
}

async function submit() {
  if (!changed.value || saving.value) return
  const patch: Basics = {}
  if (changedSize.value) {
    const mm = typedSize.value ? cleanSizeMm(kind.value, typedSize.value) : undefined
    if (typedSize.value && !mm) {
      error.value = t('productLibrary.realSize.bad')
      return
    }
    patch.realSizeMm = mm
  }
  if (changedCode.value) patch.code = normalizeProductCode(code.value)
  if (changedType.value) patch.type = type.value
  if (changedHot.value) patch.hotType = hotType.value
  await run(patch)
}
</script>

<template>
  <form class="vg-card pbf" novalidate data-testid="product-basics" @submit.prevent="submit">
    <label class="vg-field">
      <span class="vg-field__label">{{ t('productLibrary.code.title') }}</span>
      <input v-model="code" class="vg-input pbf__code" maxlength="80" :placeholder="t('productLibrary.code.placeholder')" data-testid="product-code-input" />
      <small>{{ ut('k_lay_goods_code_hint') }}</small>
    </label>
    <label class="vg-field" data-testid="product-real-size">
      <span class="vg-field__label">{{ t('productLibrary.realSize.title') }}</span>
      <span class="pbf__size">
        <input ref="sizeInput" v-model="size" class="vg-input" type="number" step="any" inputmode="decimal" :placeholder="t('productLibrary.realSize.auto')" data-testid="product-real-size-input" />
        <em>mm</em>
      </span>
      <small>{{ t(`productLibrary.realSize.how.${kind}`) }}</small>
    </label>
    <label class="vg-field">
      <span class="vg-field__label">{{ t('productLibrary.productType') }}</span>
      <CategorySelect v-model="type" :used="usedTypes" data-testid="product-type-select" />
    </label>
    <div class="vg-field">
      <label class="vg-field__label" for="product-hot-type">{{ t('productLibrary.hot.label') }}</label>
      <select id="product-hot-type" v-model="hotType" class="vg-select" data-testid="product-hot-type">
        <option value="">{{ t('productLibrary.hot.none') }}</option>
        <option v-for="item in hotOptions" :key="item" :value="item">{{ item }}</option>
      </select>
      <small v-if="suggestion && suggestion.type !== product.hotType" :title="suggestion.reason">{{ t('productLibrary.hot.suggest', { type: suggestion.type }) }} <button class="vg-link" type="button" :disabled="saving" @click="run({ hotType: suggestion.type })">{{ t('productLibrary.hot.use') }}</button></small>
    </div>
    <button class="vg-btn pbf__save" type="submit" :disabled="!changed || saving" data-testid="product-code-save"><Check :size="15" /> {{ saved && !changed ? t('ai.space.saved') : t('productLibrary.code.save') }}</button>
    <p v-if="error" class="pbf__error" role="alert">{{ error }}</p>
  </form>
</template>

<style scoped>
.pbf { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)) auto; gap: 8px 16px; align-items: start; }
.pbf small { color: var(--km-muted); font-size: 12px; line-height: 1.5; }
.pbf__code { text-transform: uppercase; }
.pbf__code::placeholder { text-transform: none; }
.pbf__size { position: relative; display: block; }
.pbf__size .vg-input { width: 100%; padding-right: 42px; }
.pbf__size em { position: absolute; right: 12px; top: 50%; color: var(--km-muted); font-size: 13px; font-style: normal; transform: translateY(-50%); }
/* 和输入框对齐：让出上面那行字 */
.pbf__save { margin-top: 26px; }
.pbf__error { grid-column: 1 / -1; margin: 0; color: var(--km-danger); font-size: 12px; }
@media (max-width: 1100px) {
  .pbf { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pbf__save { margin-top: 0; justify-self: start; }
}
</style>
