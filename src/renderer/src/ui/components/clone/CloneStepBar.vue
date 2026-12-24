<script setup lang="ts">
import { Check } from 'lucide-vue-next'

/** 复刻项目的六步条：放在标题下面，点哪一步看哪一步 */
defineProps<{ items: Array<{ key: string; title: string; desc: string; done: boolean; active: boolean }> }>()
defineEmits<{ select: [key: string] }>()
</script>

<template>
  <ol class="cwf-bar">
    <li v-for="(item, index) in items" :key="item.key" :class="{ 'is-done': item.done }">
      <button type="button" class="cwf-step" :class="{ 'is-done': item.done, 'is-active': item.active }" :title="`${item.title} · ${item.desc}`" :aria-current="item.active ? 'step' : undefined" @click="$emit('select', item.key)">
        <span class="cwf-step__no"><Check v-if="item.done && !item.active" :size="14" /><template v-else>{{ index + 1 }}</template></span>
        <span class="cwf-step__label">{{ item.title }}</span>
      </button>
    </li>
  </ol>
</template>

<style scoped>
.cwf-bar { display: flex; align-items: center; margin: 0; padding: 0 0 12px; border-bottom: 1px solid var(--km-line); list-style: none; }
.cwf-bar li { display: flex; flex: 1 1 auto; align-items: center; min-width: 0; }
.cwf-bar li:last-child { flex: 0 0 auto; }
.cwf-bar li:not(:last-child)::after { content: ''; flex: 1; min-width: 12px; height: 1px; margin: 0 12px; background: var(--km-border); }
.cwf-bar .is-done:not(:last-child)::after { background: var(--km-brand); }
.cwf-step { display: inline-flex; align-items: center; gap: 10px; min-width: 0; padding: 0; border: 0; background: none; color: var(--km-muted); font-size: 14px; cursor: pointer; }
.cwf-step:hover, .cwf-step.is-done { color: var(--km-body); }
.cwf-step.is-active { color: var(--km-text); font-weight: 600; }
.cwf-step__no { display: grid; place-items: center; width: 24px; height: 24px; flex-shrink: 0; border: 1px solid var(--km-control); border-radius: 50%; font-size: 12px; font-variant-numeric: tabular-nums; }
.cwf-step.is-done .cwf-step__no { border-color: transparent; background: var(--km-selected); color: var(--km-brand-text); }
.cwf-step.is-active .cwf-step__no { border-color: var(--km-brand); background: none; color: var(--km-brand-text); }
.cwf-step__label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 窄屏只写当前这一步的名字，其余留编号 */
@media (max-width: 900px) { .cwf-step:not(.is-active) .cwf-step__label { display: none; } .cwf-bar li:not(:last-child)::after { margin: 0 6px; } }
</style>
