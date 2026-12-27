<script setup lang="ts">
import { computed } from 'vue'
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'

/** 翻页：左边总数，右边页码。只有一页时只显示总数；总数是 0 时整条不显示 */
const props = defineProps<{ page: number; total: number; pageSize: number; sizes?: number[]; /** 左边的字；不传就是「共 N 条」 */ label?: string }>()
const emit = defineEmits<{ 'update:page': [value: number]; 'update:pageSize': [value: number] }>()
const pages = computed(() => Math.max(1, Math.ceil(props.total / Math.max(1, props.pageSize))))
/** 第一页、最后一页、当前页前后各一页；0 表示省略号 */
const shown = computed(() => {
  const last = pages.value
  const list = [...new Set([1, props.page - 1, props.page, props.page + 1, last])].filter((n) => n >= 1 && n <= last).sort((a, b) => a - b)
  return list.flatMap((n, i) => (i && n - list[i - 1] > 1 ? [n - list[i - 1] === 2 ? n - 1 : 0, n] : [n]))
})
const go = (n: number) => emit('update:page', Math.min(Math.max(1, n), pages.value))
</script>

<template>
  <footer v-if="total > 0" class="vg-pager km-pager">
    <span class="vg-num">{{ label || ut('k_km_pager_total', [total, pageSize]) }}</span>
    <div v-if="pages > 1 || sizes" class="vg-pager__group">
      <template v-if="pages > 1">
        <button type="button" class="vg-pg" :disabled="page <= 1" :aria-label="ut('k_km_prev')" :title="ut('k_km_prev')" @click="go(page - 1)"><ChevronLeft :size="14" /></button>
        <template v-for="(n, i) in shown" :key="i">
          <span v-if="!n" class="vg-pg is-gap">…</span>
          <button v-else type="button" class="vg-pg" :class="{ 'is-active': n === page }" :aria-current="n === page ? 'page' : undefined" @click="go(n)">{{ n }}</button>
        </template>
        <button type="button" class="vg-pg" :disabled="page >= pages" :aria-label="ut('k_km_next')" :title="ut('k_km_next')" @click="go(page + 1)"><ChevronRight :size="14" /></button>
      </template>
      <select v-if="sizes" class="vg-select vg-select--sm" :value="pageSize" :aria-label="ut('k_km_page_size')" @change="emit('update:pageSize', Number(($event.target as HTMLSelectElement).value))">
        <option v-for="n in sizes" :key="n" :value="n">{{ ut('k_km_per_page', [n]) }}</option>
      </select>
    </div>
  </footer>
</template>
