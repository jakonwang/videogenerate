<script setup lang="ts">
/** 页头右边的四步：挑点子 → 看分镜 → 拍视频 → 看成片 */
import { CheckCircle2 } from 'lucide-vue-next'
import { sv } from './storyText'

defineProps<{ at: number }>()
const STEPS = ['pick', 'board', 'shoot', 'final']
</script>

<template>
  <ol class="ss" data-testid="story-steps">
    <li v-for="(step, i) in STEPS" :key="step" :class="{ 'is-done': i < at, 'is-now': i === at }" :aria-current="i === at ? 'step' : undefined">
      <CheckCircle2 v-if="i < at" :size="18" /><u v-else>{{ i + 1 }}</u>{{ sv(`steps.${step}`) }}
    </li>
  </ol>
</template>

<style scoped>
.ss { display: flex; align-items: center; margin: 0; padding: 0; list-style: none; font-size: 13px; line-height: 20px; color: var(--km-muted); }
.ss li { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.ss li + li::before { content: ''; width: 28px; height: 1px; margin: 0 4px 0 10px; background: var(--km-border); }
.ss u { display: grid; place-items: center; width: 20px; height: 20px; border: 1px solid var(--km-control); border-radius: 50%; font-size: 12px; text-decoration: none; }
.ss .is-done { color: var(--km-body); }
.ss .is-done svg { color: var(--km-success); }
.ss .is-now { font-weight: 600; color: var(--km-brand-text); }
.ss .is-now u { border-color: var(--km-brand); }
@media (max-width: 1279px) { .ss li + li::before { width: 14px; margin-left: 8px; } }
</style>
