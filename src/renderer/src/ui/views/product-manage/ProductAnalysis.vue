<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import ProductCardsPanel from '../shops/ProductCardsPanel.vue'
import StyleBoardPanel from '../shops/StyleBoardPanel.vue'

/** 商品管理 · 商品分析：按款号看下一步，或按商品链接看商品卡（原来在「店铺管理」里） */
const { t } = useI18n()
const hasBoard = Boolean(window.api.productCodes?.board)
const view = ref<'styles' | 'links'>(hasBoard ? 'styles' : 'links')
const shops = ref<Array<{ shopKey: string; name: string; region: string }>>([])
const sync = () => window.api.sellerInventory.sync()

onMounted(async () => {
  const rows = await window.api.sellerInventory.listShops().catch(() => [])
  shops.value = rows.map((shop) => ({ shopKey: shop.shopKey, name: shop.name, region: shop.region }))
})
</script>

<template>
  <div class="vg-dash pan" data-testid="product-analysis">
    <div v-if="hasBoard" class="vg-seg vg-seg--sm">
      <button type="button" class="vg-seg__btn" :class="{ 'is-active': view === 'styles' }" data-testid="product-view-styles" @click="view = 'styles'">{{ t('shops.sb.byStyle') }}</button>
      <button type="button" class="vg-seg__btn" :class="{ 'is-active': view === 'links' }" data-testid="product-view-links" @click="view = 'links'">{{ t('shops.sb.byLink') }}</button>
    </div>
    <StyleBoardPanel v-if="view === 'styles'" />
    <ProductCardsPanel v-else :shops="shops" @sync="sync" />
  </div>
</template>

<style scoped>
.pan { display: flex; flex-direction: column; gap: 12px; }
.pan > .vg-seg { align-self: flex-start; }
</style>
