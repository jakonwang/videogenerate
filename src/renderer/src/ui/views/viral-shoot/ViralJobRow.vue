<script setup lang="ts">
/** 紧凑行：小图 + 款号 + 一行说明 + 右边的操作；正在做、要看一眼、没做成三块共用 */
import { computed, ref, watch } from 'vue'
import { Gem } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'

const props = defineProps<{ name: string; images: string[] }>()
const at = ref(0)
watch(() => props.images.join('|'), () => { at.value = 0 })
const src = computed(() => thumbnailUrl(props.images[at.value], 48))
</script>

<template>
  <article class="vr">
    <span class="vg-thumb vr__thumb"><img v-if="src" :src="src" alt="" loading="lazy" @error="at += 1" /><Gem v-else :size="18" /></span>
    <div class="vr__main">
      <div class="vr__top"><strong class="vg-ellipsis" :title="name">{{ name }}</strong><slot name="state" /></div>
      <slot />
    </div>
    <div class="vr__actions"><slot name="actions" /></div>
  </article>
</template>

<style scoped>
.vr { display: flex; align-items: center; gap: 12px; min-width: 0; min-height: var(--km-row); padding: 8px 8px 8px 10px; border: 1px solid var(--km-line); border-radius: var(--km-radius-md); background: var(--km-raised); }
.vr__thumb img { width: 100%; height: 100%; object-fit: cover; }
.vr__main { display: flex; flex: 1; flex-direction: column; gap: 6px; min-width: 0; }
.vr__top { display: flex; align-items: center; gap: 10px; min-width: 0; }
.vr__top strong { flex: 1; min-width: 0; font-size: 14px; font-weight: 600; line-height: 20px; color: var(--km-text); }
.vr__actions { display: flex; flex: none; align-items: center; gap: 4px; }
</style>
