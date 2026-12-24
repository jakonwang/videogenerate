<script setup lang="ts">
/** 标准状态筛选栏：左边状态带数量，右边插槽放搜索、下拉、视图切换（样式在 km-components.css 的 .km-filter） */
export type KmStatus = { key: string; label: string; count?: number | string; tone?: 'pending' | 'running' | 'done' | 'error' | 'paused'; testid?: string }
defineProps<{ modelValue: string; items: KmStatus[] }>()
defineEmits<{ 'update:modelValue': [value: string] }>()
</script>

<template>
  <div class="km-filterrow">
    <div class="km-filter" role="group">
      <button v-for="item in items" :key="item.key" type="button" class="km-filter__item" :class="[item.tone, { 'is-on': item.key === modelValue, 'is-zero': item.count === 0 }]" :aria-pressed="item.key === modelValue" :data-testid="item.testid" @click="$emit('update:modelValue', item.key)">
        {{ item.label }} <b v-if="item.count != null">{{ item.count }}</b>
      </button>
    </div>
    <div v-if="$slots.default" class="km-filterrow__right"><slot /></div>
  </div>
</template>
