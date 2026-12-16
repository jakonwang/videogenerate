<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import type { StoreFilter, StoreShop } from '../../../../../shared/storeProducts'
import { countText } from './goods'

/** 店铺卡片上的一行商品情况，点哪个就去「商品管理」看哪些。卡片本身是按钮，所以这里用 span + role=link */
const props = defineProps<{ shop?: StoreShop }>()
const { t, locale } = useI18n()
const router = useRouter()
const parts = computed(() => (['live', 'stock', 'info', 'nosale'] as StoreFilter[]).map((key) => ({ key, count: props.shop?.counts[key] || 0 })).filter((item) => item.count))
const go = (filter: StoreFilter) => void router.push({ path: '/launch', query: { shop: props.shop!.shopKey, ...(filter === 'all' ? {} : { filter }) } })
</script>

<template>
  <span v-if="shop?.products" class="sgl" data-testid="shop-goods">
    <span role="link" tabindex="0" @click.stop="go('all')" @keydown.enter.stop.prevent="go('all')">{{ t('listing.goods.shopGoods', { count: countText(shop.products, locale) }) }}</span>
    <span v-for="item in parts" :key="item.key" role="link" tabindex="0" @click.stop="go(item.key)" @keydown.enter.stop.prevent="go(item.key)">{{ t(`listing.goods.filter.${item.key}`) }} {{ countText(item.count, locale) }}</span>
  </span>
</template>

<style scoped>
.sgl { display: flex; flex-wrap: wrap; gap: 4px 14px; padding-top: 10px; border-top: 1px solid var(--theme-divider); color: var(--theme-text-muted); font-size: 12.5px; }
.sgl > span { cursor: pointer; }
.sgl > span:first-child { color: var(--theme-text-secondary); font-weight: 600; }
.sgl > span:hover { color: var(--theme-control-selected-text); }
.sgl > span:focus-visible { outline: 2px solid var(--theme-accent); outline-offset: 2px; border-radius: 4px; }
</style>
