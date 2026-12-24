<script setup lang="ts">
import { computed, watch } from 'vue'
import KmPager from '@/ui/components/km/KmPager.vue'

// 筛选后页数变少时把页码拉回来；外观和别的页面同一个翻页
const props = withDefaults(defineProps<{ total: number; page: number; pageSize: number; pageSizes?: number[] }>(), { pageSizes: () => [20, 50, 100] })
const emit = defineEmits<{ 'update:page': [value: number]; 'update:pageSize': [value: number] }>()
const totalPages = computed(() => Math.max(1, Math.ceil(props.total / props.pageSize)))
watch(totalPages, (pages) => { if (props.page > pages) emit('update:page', pages) })
function changeSize(value: number) {
  emit('update:pageSize', value)
  emit('update:page', 1)
}
</script>

<template>
  <KmPager :page="page" :page-size="pageSize" :total="total" :sizes="pageSizes" @update:page="(value) => emit('update:page', value)" @update:page-size="changeSize" />
</template>
