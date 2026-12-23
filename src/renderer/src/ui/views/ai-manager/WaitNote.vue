<script setup lang="ts">
/** 为什么停下来等你：一行，长了省略，点一下看全 */
import { ref } from 'vue'
import { ChevronDown } from 'lucide-vue-next'

defineProps<{ text: string }>()
const open = ref(false)
</script>

<template>
  <button type="button" class="aim-wait" :class="{ 'is-open': open }" :title="open ? undefined : text" :aria-expanded="open" data-testid="ai-manager-wait-note" @click="open = !open"><span>{{ text }}</span><ChevronDown :size="14" /></button>
</template>

<style scoped>
.aim-wait { display: flex; align-items: flex-start; gap: 4px; max-width: 100%; margin-top: 3px; padding: 0; border: 0; background: none; font: inherit; font-size: 13px; line-height: 20px; text-align: left; color: var(--km-warning); cursor: pointer; }
.aim-wait span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.aim-wait svg { flex: none; margin-top: 3px; transition: transform var(--km-fast) var(--km-ease); }
.aim-wait.is-open span { overflow-wrap: anywhere; white-space: normal; }
.aim-wait.is-open svg { transform: rotate(180deg); }
.aim-wait:hover span { text-decoration: underline; }
.aim-wait:focus-visible { border-radius: var(--km-radius-sm); outline: 2px solid var(--km-focus); outline-offset: 2px; }
</style>
