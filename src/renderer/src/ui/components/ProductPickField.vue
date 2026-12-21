<script setup lang="ts">
/**
 * 选商品的输入框：显示当前商品的封面和名称，点开是可搜索的商品窗口（ProductSelectDialog）。
 * 商品多的时候原生下拉框要一直往下翻，所有要选商品的地方都用它，不再写 <select>。
 * allLabel：允许「全部商品 / 不绑定」这类空选项，选中时值是 ''。
 */
import { computed, ref } from 'vue'
import { LayoutGrid, Package } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import { ut } from '@/lib/uiText'
import ProductSelectDialog, { type ProductOption } from './ProductSelectDialog.vue'

const props = defineProps<{
  modelValue?: string
  products: ProductOption[]
  allLabel?: string
  placeholder?: string
  /** 商品卡片上的一行小字，代替 ID（例如有几个镜头） */
  note?: (product: ProductOption) => string
  inputId?: string
  ariaLabel?: string
  small?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [id: string]; change: [id: string] }>()

const open = ref(false)
const selected = computed(() => props.products.find((item) => item.id === props.modelValue))
const cover = computed(() => {
  const p = selected.value
  return thumbnailUrl(p?.coverImagePath || p?.imageUrl || p?.image || p?.cover_url || p?.image_url, 48)
})
const text = computed(() => selected.value?.name || (props.modelValue ? ut('k_14a393b94e99') : props.allLabel || props.placeholder || ut('k_7e156c05ae32')))

function pick(id: string) {
  if (id === (props.modelValue || '')) return
  emit('update:modelValue', id)
  emit('change', id)
}
</script>

<template>
  <div class="ppf vg-scope">
    <button :id="inputId" class="vg-select ppf__btn" :class="{ 'vg-select--sm': small }" type="button" aria-haspopup="dialog" :aria-label="ariaLabel ? `${ariaLabel}：${text}` : undefined" :title="text" :disabled="disabled" @click="open = true">
      <span class="ppf__thumb">
        <img v-if="cover" :src="cover" alt="" />
        <LayoutGrid v-else-if="allLabel && !modelValue" :size="14" />
        <Package v-else :size="14" />
      </span>
      <span class="ppf__name" :class="{ 'is-empty': !selected && !allLabel }">{{ text }}</span>
    </button>
    <Teleport to="body">
      <ProductSelectDialog :open="open" :products="products" :selected-id="modelValue || ''" :all-label="allLabel" :note="note" @close="open = false" @select="pick" />
    </Teleport>
  </div>
</template>

<style scoped>
.ppf { min-width: 0; }
.ppf__btn { display: flex; align-items: center; gap: 8px; width: 100%; max-width: none; padding-left: 6px; text-align: left; }
.ppf__thumb { display: grid; place-items: center; width: 24px; height: 24px; flex-shrink: 0; overflow: hidden; border-radius: var(--km-radius-sm); background: var(--km-panel); color: var(--km-muted); }
.ppf__btn.vg-select--sm .ppf__thumb { width: 20px; height: 20px; }
.ppf__thumb img { width: 100%; height: 100%; object-fit: cover; }
.ppf__name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ppf__name.is-empty { color: var(--km-muted); }
</style>
