<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Package } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'

/** 任务行左边的商品图；没有图或图打不开就放一个图标，行高不变 */
const props = defineProps<{ src?: string }>()
const failed = ref(false)
watch(() => props.src, () => (failed.value = false))
const url = computed(() => (failed.value ? '' : thumbnailUrl(props.src, 48)))
</script>

<template>
  <span class="mix-thumb"><img v-if="url" :src="url" alt="" loading="lazy" @error="failed = true" /><Package v-else :size="18" /></span>
</template>

<style scoped>
.mix-thumb { display: grid; place-items: center; width: 40px; height: 40px; flex-shrink: 0; overflow: hidden; border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-muted); }
.mix-thumb img { width: 100%; height: 100%; object-fit: cover; }
</style>
