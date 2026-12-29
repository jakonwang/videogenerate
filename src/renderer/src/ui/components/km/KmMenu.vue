<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { ChevronDown, Ellipsis } from 'lucide-vue-next'
import { vFloatMenu } from '@/lib/floatMenu'
import { ut } from '@/lib/uiText'

/** 「更多」菜单：插槽里直接放 button。不给 label 就是「…」图标 */
defineProps<{ label?: string; sm?: boolean; up?: boolean; left?: boolean; testid?: string }>()
const open = ref(false)
const root = ref<HTMLElement | null>(null)
const outside = (event: Event) => { if (!root.value?.contains(event.target as Node)) open.value = false }
const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); open.value = false } }
const off = () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', onKey, true) }
watch(open, (on) => {
  off()
  if (on) { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', onKey, true) }
})
onBeforeUnmount(off)
</script>

<template>
  <span ref="root" class="vg-menu-wrap" @click.stop>
    <button type="button" class="vg-btn" :class="{ 'vg-btn--sm': sm, 'km-icon-btn': !label }" :title="label || ut('k_km_more')" :aria-label="label || ut('k_km_more')" aria-haspopup="menu" :aria-expanded="open" :data-testid="testid" @click="open = !open">
      <template v-if="label">{{ label }}<ChevronDown :size="14" /></template><Ellipsis v-else :size="16" />
    </button>
    <div v-if="open" v-float-menu class="vg-menu" :class="{ 'vg-menu--up': up, 'vg-menu--left': left }" role="menu" @click="open = false"><slot /></div>
  </span>
</template>
