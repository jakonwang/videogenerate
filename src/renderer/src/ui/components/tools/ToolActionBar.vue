<script setup lang="ts">
import { CircleAlert, CircleCheck } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'

/** 工具页底部操作条：左边写齐了什么、还差什么，右边一句提示和唯一的主按钮（插槽）。放在页面根节点最后 */
defineProps<{ ok?: string[]; lack?: string[]; note?: string }>()
</script>

<template>
  <footer class="km-actionbar tool-bar">
    <div class="tool-bar__state">
      <span v-for="text in ok" :key="text" class="km-ok" :title="text"><CircleCheck /><span class="vg-ellipsis">{{ text }}</span></span>
      <span v-if="lack?.length" class="km-lack" data-testid="tool-lack"><CircleAlert />{{ ut('k_lay_tools_lack', [lack.join(ut('k_lay_tools_sep'))]) }}</span>
    </div>
    <div class="km-actionbar__right">
      <span v-if="note || $slots.note" class="tool-bar__note"><slot name="note">{{ note }}</slot></span>
      <slot />
    </div>
  </footer>
</template>

<style scoped>
.tool-bar__state { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 18px; min-width: 0; }
.tool-bar__state .km-ok { max-width: 260px; min-width: 0; }
.tool-bar__state svg { flex-shrink: 0; }
.tool-bar .km-actionbar__right { flex-shrink: 0; max-width: 62%; }
.tool-bar__note { min-width: 0; text-align: right; line-height: 1.4; }
</style>
