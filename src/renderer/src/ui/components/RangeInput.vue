<script setup lang="ts">
import { computed } from 'vue'

type RangeValue = { min: number; max: number }

const props = withDefaults(
  defineProps<{
    modelValue: RangeValue
    step?: number
    min?: number
    max?: number
    separator?: string // "~" or "-"
    unit?: string // e.g. "s"
    disabled?: boolean
  }>(),
  {
    step: 1,
    separator: '~',
    disabled: false,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', v: RangeValue): void
}>()

const minValue = computed({
  get: () => props.modelValue.min,
  set: (v: number) => emit('update:modelValue', { min: v, max: Math.max(v, props.modelValue.max) }),
})

const maxValue = computed({
  get: () => props.modelValue.max,
  set: (v: number) => emit('update:modelValue', { min: Math.min(props.modelValue.min, v), max: v }),
})
</script>

<template>
  <div class="range-input" :class="{ 'is-disabled': disabled }">
    <input v-model.number="minValue" type="number" :step="step" :min="min" :max="max" :disabled="disabled" />
    <span>{{ separator }}</span>
    <input v-model.number="maxValue" type="number" :step="step" :min="min" :max="max" :disabled="disabled" />
    <span v-if="unit">{{ unit }}</span>
  </div>
</template>

<style scoped>
.range-input { display: flex; align-items: center; width: 100%; height: var(--km-control-md); padding: 0 12px; gap: 8px; border: 1px solid var(--km-control); border-radius: var(--km-radius-md); background: var(--km-canvas); }
.range-input:focus-within { border-color: var(--km-brand); }
.range-input.is-disabled { border-color: var(--km-border); background: var(--km-raised); }
.range-input input { flex: 1 1 0; width: 0; min-width: 0; height: 100%; padding: 0; border: 0 !important; outline: none; background: transparent !important; box-shadow: none !important; color: var(--km-text); font-size: 13px; font-variant-numeric: tabular-nums; appearance: textfield; }
.range-input input::-webkit-inner-spin-button { display: none; }
.range-input span { flex: none; color: var(--km-muted); font-size: 13px; }
</style>
