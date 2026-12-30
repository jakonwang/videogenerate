<script setup lang="ts">
/** 子菜单：纯文字，选中的变大变白，不用绿底（绿底留给筛选）。放在 .km-subrow 里，右边是这一页的操作 */
export type KmSubTab = { key: string; label: string; count?: number | string; alert?: number | string; title?: string; testid?: string }
defineProps<{ modelValue: string; items: KmSubTab[] }>()
defineEmits<{ 'update:modelValue': [value: string] }>()
</script>

<template>
  <div class="km-subtabs" role="tablist">
    <button v-for="item in items" :key="item.key" type="button" role="tab" class="km-subtabs__btn" :class="{ 'is-active': item.key === modelValue }" :aria-selected="item.key === modelValue" :title="item.title" :data-testid="item.testid" @click="$emit('update:modelValue', item.key)">
      {{ item.label }}<em v-if="item.count != null && item.count !== ''">{{ item.count }}</em><span v-if="item.alert" class="km-tag danger">{{ item.alert }}</span>
    </button>
  </div>
</template>
