<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, ref, watch } from 'vue'
import { thumbnailUrl } from '@/lib/localMedia'
import { Check, LayoutGrid, Package, Search, X } from 'lucide-vue-next'

export type ProductOption = {
  id: string
  name: string
  coverImagePath?: string
  imageUrl?: string
  image?: string
  cover_url?: string
  image_url?: string
  livePhotoReferenceImagePath?: string
  analysisBoardPath?: string
  realSizeMm?: number
}

const props = defineProps<{
  open: boolean
  products: ProductOption[]
  selectedId?: string
  /** Pick several products (同款批量); confirms with selectMany. */
  multiple?: boolean
  selectedIds?: string[]
  /** Optional per-product reason it can't be picked, shown on the card. */
  disabledReason?: (product: ProductOption) => string
  /** 单选时多一张「全部商品 / 不绑定」卡片，选中返回 '' */
  allLabel?: string
  /** 名称下面的一行小字，代替 ID */
  note?: (product: ProductOption) => string
  /** 标题下的说明、底栏的已选说明；不传用默认的（每个商品生成一条视频） */
  description?: string
  countText?: (count: number) => string
}>()

const emit = defineEmits<{
  close: []
  select: [id: string]
  selectMany: [ids: string[]]
}>()

const query = ref('')
const labels = {
  title: '\u9009\u62e9\u5546\u54c1',
  description: '\u901a\u8fc7\u5c01\u9762\u548c\u540d\u79f0\u5feb\u901f\u9009\u62e9\u672c\u6b21\u4efb\u52a1\u4f7f\u7528\u7684\u5546\u54c1\u3002',
  search: '\u641c\u7d22\u5546\u54c1\u540d\u79f0\u6216 ID',
  selected: '\u5f53\u524d\u9009\u4e2d',
  empty: '\u6ca1\u6709\u627e\u5230\u5339\u914d\u7684\u5546\u54c1',
  count: '\u4e2a\u5546\u54c1',
} as const

const filteredProducts = computed(() => {
  const keyword = query.value.trim().toLowerCase()
  if (!keyword) return props.products
  return props.products.filter((product) => `${product.name} ${product.id}`.toLowerCase().includes(keyword))
})

const showAll = computed(() => Boolean(props.allLabel) && !props.multiple && !query.value.trim())
function selectAll() {
  emit('select', '')
  emit('close')
}

const picked = ref<string[]>([])

watch(() => props.open, (open) => {
  if (!open) return
  query.value = ''
  picked.value = [...(props.selectedIds || [])]
})

function isSelected(id: string) {
  return props.multiple ? picked.value.includes(id) : props.selectedId === id
}

function blockedReason(product: ProductOption) {
  return props.multiple && props.disabledReason ? props.disabledReason(product) : ''
}

function confirmMany() {
  emit('selectMany', [...picked.value])
  emit('close')
}

function productImage(product: ProductOption) {
  return product.coverImagePath || product.imageUrl || product.image || product.cover_url || product.image_url || ''
}

function selectProduct(id: string) {
  if (props.multiple) {
    const product = props.products.find((item) => item.id === id)
    if (product && blockedReason(product)) return
    picked.value = picked.value.includes(id) ? picked.value.filter((item) => item !== id) : [...picked.value, id]
    return
  }
  emit('select', id)
  emit('close')
}
</script>

<template>
  <div v-if="open" class="vg-scope vg-backdrop product-dialog-backdrop" @click.self="emit('close')">
    <section class="vg-dialog vg-dialog--xl product-dialog__panel" role="dialog" aria-modal="true" aria-labelledby="product-dialog-title">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title">
          <span class="vg-dialog__title-icon"><Package /></span>
          <div>
            <h2 id="product-dialog-title">{{ labels.title }}</h2>
            <p>{{ description || labels.description }}</p>
          </div>
        </div>
        <button type="button" class="vg-icon-btn" :aria-label="ut('k_6c14bd7f6f9e')" @click="emit('close')"><X :size="20" /></button>
      </header>
      <div class="vg-dialog__body product-dialog__body">
      <div class="product-dialog__toolbar">
        <label class="product-dialog__search">
          <Search class="h-4 w-4" />
          <input v-model="query" type="text" :placeholder="labels.search" autofocus />
        </label>
        <span>{{ filteredProducts.length }} {{ labels.count }}</span>
      </div>
      <div v-if="filteredProducts.length || showAll" class="product-dialog__grid">
        <button v-if="showAll" type="button" class="product-dialog__card" :class="{ selected: !selectedId }" data-testid="product-dialog-all" @click="selectAll">
          <div class="product-dialog__cover">
            <LayoutGrid class="h-6 w-6" />
            <span v-if="!selectedId" class="product-dialog__selected"><Check class="h-3 w-3" />{{ labels.selected }}</span>
          </div>
          <div class="product-dialog__copy"><strong>{{ allLabel }}</strong></div>
        </button>
        <button
          v-for="product in filteredProducts"
          :key="product.id"
          type="button"
          class="product-dialog__card"
          :class="{ selected: isSelected(product.id), blocked: blockedReason(product) }"
          :title="blockedReason(product) || undefined"
          @click="selectProduct(product.id)"
        >
          <div class="product-dialog__cover">
            <img v-if="productImage(product)" :src="thumbnailUrl(productImage(product), 260)" alt="" loading="lazy" decoding="async" />
            <Package v-else class="h-6 w-6" />
            <span v-if="isSelected(product.id)" class="product-dialog__selected"><Check class="h-3 w-3" />{{ labels.selected }}</span>
          </div>
          <div class="product-dialog__copy">
            <strong>{{ product.name }}</strong>
            <small v-if="blockedReason(product)" class="product-dialog__blocked">{{ blockedReason(product) }}</small>
            <small v-else-if="note">{{ note(product) }}</small>
            <small v-else>ID: {{ product.id }}</small>
          </div>
        </button>
      </div>
      <div v-else class="product-dialog__empty"><Package class="h-7 w-7" /><span>{{ labels.empty }}</span></div>
      </div>
      <footer class="vg-dialog__foot">
        <span v-if="multiple">{{ countText ? countText(picked.length) : ut('k_5c10da0fc5cb', [picked.length]) }}</span>
        <span v-else>{{ ut('k_246eaee7e96c') }}</span>
        <div class="vg-dialog__foot-actions">
          <button v-if="multiple && picked.length" type="button" class="vg-btn" @click="picked = []">{{ ut('k_84fcd70d4280') }}</button>
          <button type="button" class="vg-btn" @click="emit('close')">{{ ut('k_4d0b4688c787') }}</button>
          <button v-if="multiple" type="button" class="vg-btn vg-btn--primary" :disabled="!picked.length" @click="confirmMany">{{ ut('k_9d7ac14ff81b', [picked.length]) }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.product-dialog-backdrop{z-index:2000}
.product-dialog__panel{height:min(780px,92vh)}.product-dialog__body{flex:1;min-height:0;overflow:hidden;gap:14px}
.product-dialog__toolbar{display:flex;align-items:center;justify-content:space-between;gap:14px}
.product-dialog__search{min-width:260px;max-width:520px;flex:1;display:grid;grid-template-columns:18px minmax(0,1fr);gap:8px;align-items:center;padding:0 12px;border:1px solid var(--theme-border-control);border-radius:8px;background:var(--theme-input);color:var(--theme-text-muted)}.product-dialog__search:focus-within{border-color:var(--color-focus);box-shadow:0 0 0 3px var(--theme-accent-soft)}.product-dialog__search input{min-height:40px;border:0;outline:0;background:transparent;color:var(--theme-text);font-size:13px}.product-dialog__toolbar>span{color:var(--theme-text-muted);font-size:12px}
.product-dialog__grid{flex:1;min-height:0;overflow:auto;align-content:start;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;padding:2px}.product-dialog__card{min-width:0;display:grid;gap:9px;padding:9px;border:1px solid var(--theme-border);border-radius:8px;background:var(--theme-panel);color:var(--theme-text);text-align:left;transition:border-color .16s ease,background-color .16s ease}.product-dialog__card:hover{border-color:var(--theme-border-control);background:var(--theme-control-hover)}.product-dialog__card.selected{border-color:var(--theme-accent);background:var(--theme-accent-soft);box-shadow:inset 0 0 0 1px var(--theme-accent)}
.product-dialog__cover{position:relative;aspect-ratio:1;border-radius:6px;overflow:hidden;display:grid;place-items:center;background:var(--theme-panel-soft);color:var(--theme-text-muted)}.product-dialog__cover img{width:100%;height:100%;object-fit:cover}.product-dialog__selected{position:absolute;right:7px;top:7px;display:inline-flex;align-items:center;gap:4px;padding:4px 7px;border-radius:999px;background:var(--theme-accent);color:var(--theme-on-accent);font-size:12px}
.product-dialog__copy{display:grid;gap:4px;min-width:0}.product-dialog__copy strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}.product-dialog__copy small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--theme-text-muted);font-size:12px}.product-dialog__empty{min-height:280px;display:grid;place-items:center;align-content:center;gap:10px;color:var(--theme-text-muted);font-size:12px}
.product-dialog__card.blocked{opacity:.55;cursor:not-allowed}.product-dialog__blocked{color:var(--color-warning,#b7791f)!important;white-space:normal!important}
@media(max-width:900px){.product-dialog__grid{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:640px){.product-dialog__toolbar{align-items:stretch;flex-direction:column}.product-dialog__search{min-width:0;max-width:none}.product-dialog__grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
