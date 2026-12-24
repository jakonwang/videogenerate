<script setup lang="ts">
/** 页内标签：统一下划线；右边的插槽放时间范围之类的小控件 */
export type KmTab = { key: string; label: string; count?: number | string; alert?: string; testid?: string }
defineProps<{ modelValue: string; items: KmTab[] }>()
defineEmits<{ 'update:modelValue': [value: string] }>()
</script>

<template>
  <div class="km-tabrow">
    <nav class="vg-tabs" role="tablist">
      <button v-for="item in items" :key="item.key" type="button" role="tab" class="vg-tabs__btn" :class="{ 'is-active': item.key === modelValue }" :aria-selected="item.key === modelValue" :data-testid="item.testid" @click="$emit('update:modelValue', item.key)">
        {{ item.label }}<span v-if="item.count != null && item.count !== ''" class="vg-count">{{ item.count }}</span><span v-if="item.alert" class="km-tag danger">{{ item.alert }}</span>
      </button>
    </nav>
    <div v-if="$slots.default" class="km-tabrow__right"><slot /></div>
  </div>
</template>
