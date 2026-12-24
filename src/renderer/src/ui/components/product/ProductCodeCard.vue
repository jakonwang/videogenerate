<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FileImage } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'
import type { ProductCodeLink } from '../../../../../shared/productCode'

/** 各店用这个款号在卖的商品 */
const props = defineProps<{ code?: string }>()
const { t } = useI18n()
const links = ref<ProductCodeLink[] | null>(null)

let request = 0
watch(() => props.code, async (code) => {
  const id = ++request
  links.value = null
  const api = window.api.productCodes
  const next = code && api ? await api.links(code).catch(() => null) : null
  if (id === request) links.value = next
}, { immediate: true })

const price = (value?: number) => (value === undefined ? '-' : value.toLocaleString())
</script>

<template>
  <article class="vg-card" data-testid="product-code-card">
    <div class="vg-card__head"><span class="vg-card__title">{{ ut('k_lay_goods_links') }} <span v-if="links" class="vg-count">{{ links.length }}</span></span></div>
    <p v-if="!code" class="pcode-hint">{{ t('productLibrary.code.hint') }}</p>
    <p v-else-if="links && !links.length" class="pcode-hint">{{ t('productLibrary.code.noLink') }}</p>
    <ul v-else-if="links" class="pcode-links">
      <li v-for="item in links" :key="`${item.shopKey}:${item.productId}`">
        <img v-if="item.image" :src="item.image" alt="" loading="lazy" /><span v-else class="pcode-links__ph"><FileImage :size="16" /></span>
        <div>
          <b :title="item.title">{{ item.title }}</b>
          <small>{{ item.shopName }} · {{ t('productLibrary.code.price') }} {{ price(item.price) }} · {{ t('productLibrary.code.stock') }} {{ item.stock }}<template v-if="item.shared"> · {{ t('productLibrary.code.shared') }}</template></small>
        </div>
      </li>
    </ul>
  </article>
</template>

<style scoped>
.pcode-hint { margin: 0; font-size: 13px; line-height: 1.5; color: var(--km-muted); }
.pcode-links { list-style: none; margin: 0; padding: 0; max-height: 260px; overflow: auto; }
.pcode-links li { display: flex; gap: 12px; align-items: center; min-width: 0; padding: 9px 0; border-top: 1px solid var(--km-line); }
.pcode-links li:first-child { padding-top: 0; border-top: 0; }
.pcode-links img, .pcode-links__ph { width: 40px; height: 40px; flex: none; border-radius: var(--km-radius-md); object-fit: cover; background: var(--km-raised); display: grid; place-items: center; color: var(--km-muted); }
.pcode-links div { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.pcode-links b { font-size: 13px; font-weight: 600; color: var(--km-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pcode-links small { font-size: 12px; color: var(--km-muted); font-variant-numeric: tabular-nums; }
</style>
