<script setup lang="ts">
import { onMounted, ref } from 'vue'
import ProductCardsPanel from '../shops/ProductCardsPanel.vue'
import StyleBoardPanel from '../shops/StyleBoardPanel.vue'

/** 商品管理 · 商品分析：按款号看下一步，或按商品链接看商品卡；看哪种由标签行右边切换 */
defineProps<{ view: 'styles' | 'links' }>()
const shops = ref<Array<{ shopKey: string; name: string; region: string }>>([])
const sync = () => window.api.sellerInventory.sync()

onMounted(async () => {
  const rows = await window.api.sellerInventory.listShops().catch(() => [])
  shops.value = rows.map((shop) => ({ shopKey: shop.shopKey, name: shop.name, region: shop.region }))
})
</script>

<template>
  <div class="vg-dash pan" data-testid="product-analysis">
    <StyleBoardPanel v-if="view === 'styles'" />
    <ProductCardsPanel v-else :shops="shops" @sync="sync" />
  </div>
</template>

<style scoped>
.pan { display: flex; flex-direction: column; gap: 12px; }
</style>
