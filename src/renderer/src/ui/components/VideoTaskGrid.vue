<script setup lang="ts">
/** 装 VideoTaskCard 的容器：看卡片时排成网格，看列表时带表头 */
import { ref } from 'vue'
import { ut } from '@/lib/uiText'

defineProps<{ list: boolean; picking?: boolean; /** 没有分步进度的任务：列表里不留进度这一列 */ noSteps?: boolean }>()
const root = ref<HTMLElement | null>(null)
defineExpose({ root })
</script>

<template>
  <div ref="root" :class="list ? 'vg-card vg-card--flush lp-items lp-items--list vtg-list' + (noSteps ? ' is-plain' : '') : 'lp-items lp-items--grid vtg'" :data-picking="picking || undefined">
    <div v-if="list" class="vtg-list__head" aria-hidden="true"><span>{{ ut('k_3172b317f9fc') }}</span><span>{{ ut('k_62e951a692ff') }}</span><span v-if="!noSteps">{{ ut('k_acf014bff8d8') }}</span></div>
    <slot />
  </div>
</template>

<style scoped>
.vtg { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 13px; }
/* 勾了一条以后，其他卡片的勾选框也一直显示 */
.vtg[data-picking] :deep(.vtc__check) { opacity: 1; }
.vtg-list { --vtc-cols: 24px 40px minmax(0, 1fr) 104px 130px minmax(0, .7fr) 130px 30px; overflow: visible; }
.vtg-list.is-plain { --vtc-cols: 24px 40px minmax(0, 1.4fr) 104px 0 minmax(0, 1fr) 130px 30px; }
.vtg-list__head { display: grid; grid-template-columns: var(--vtc-cols); column-gap: 14px; align-items: center; height: var(--km-head); padding: 0 12px 0 16px; color: var(--km-muted); font-size: 13px; font-weight: 500; }
.vtg-list__head > :first-child { grid-column: 2 / 4; }
</style>
