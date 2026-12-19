<script setup lang="ts">
import { computed } from 'vue'
import { platformOf, SHOP_PLATFORMS } from '../../../../../shared/shopPlatform'

/** 店铺旁边的平台小标记 */
const props = defineProps<{ platform?: string }>()
const info = computed(() => SHOP_PLATFORMS[platformOf(props)]!)
</script>

<template><span class="pfm" :title="info.name">{{ info.short }}</span></template>

<style scoped>
.pfm { display: inline-grid; flex: none; place-items: center; min-width: 20px; height: 17px; padding: 0 4px; border-radius: 6px; background: color-mix(in srgb, var(--theme-text) 14%, transparent); color: var(--theme-text-secondary); font-size: 12px; font-weight: 700; letter-spacing: .2px; }
</style>
