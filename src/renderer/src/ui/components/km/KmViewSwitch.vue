<script setup lang="ts">
import { LayoutGrid, List } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'

/** 卡片 / 列表 切换 */
defineProps<{ modelValue: 'grid' | 'list' }>()
defineEmits<{ 'update:modelValue': [value: 'grid' | 'list'] }>()
</script>

<template>
  <span class="km-view" role="group">
    <button type="button" :class="{ 'is-on': modelValue === 'grid' }" :aria-pressed="modelValue === 'grid'" :title="ut('k_km_view_grid')" :aria-label="ut('k_km_view_grid')" @click="$emit('update:modelValue', 'grid')"><LayoutGrid :size="15" /></button>
    <button type="button" :class="{ 'is-on': modelValue === 'list' }" :aria-pressed="modelValue === 'list'" :title="ut('k_km_view_list')" :aria-label="ut('k_km_view_list')" @click="$emit('update:modelValue', 'list')"><List :size="15" /></button>
  </span>
</template>
