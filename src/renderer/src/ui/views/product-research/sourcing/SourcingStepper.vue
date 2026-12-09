<script setup lang="ts">
import { Check, Loader2 } from 'lucide-vue-next'

export type SourcingStep = {
  title: string
  /** 这一步现在的情况，比如「4 张样图 · 9 个特征」 */
  detail: string
  state: 'done' | 'active' | 'running' | 'todo' | 'error'
  /** 正在跑时的进度 0–100 */
  progress?: number
}

defineProps<{ steps: SourcingStep[] }>()
</script>

<template>
  <ol class="sp-stepper" data-testid="sp-stepper">
    <li v-for="(step, index) in steps" :key="step.title" class="sp-stepper__item" :class="`is-${step.state}`">
      <span class="sp-stepper__dot">
        <Check v-if="step.state === 'done'" :size="15" :stroke-width="3" />
        <Loader2 v-else-if="step.state === 'running'" :size="15" class="prd-spin" />
        <template v-else>{{ index + 1 }}</template>
      </span>
      <div class="sp-stepper__text">
        <b>{{ step.title }}</b>
        <small>{{ step.detail }}</small>
        <span v-if="step.state === 'running' && step.progress !== undefined" class="sp-stepper__bar"><i :style="{ width: `${step.progress}%` }" /></span>
      </div>
      <span v-if="index < steps.length - 1" class="sp-stepper__line" />
    </li>
  </ol>
</template>
