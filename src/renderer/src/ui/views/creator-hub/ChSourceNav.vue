<script setup lang="ts">
// 找达人的三个来源：达人广场｜合作过｜名单
import { useI18n } from 'vue-i18n'
import { FIND_SOURCES, type FindSource } from './creatorHubFormat'

defineProps<{ modelValue: FindSource }>()
defineEmits<{ 'update:modelValue': [value: FindSource] }>()
const { t } = useI18n()
</script>

<template>
  <div class="vg-seg vg-seg--sm cf-srcnav" role="tablist">
    <button v-for="item in FIND_SOURCES" :key="item" type="button" class="vg-seg__btn" :class="{ 'is-active': modelValue === item }" role="tab" :aria-selected="modelValue === item" :title="t(`creatorHub.find.src.${item}Desc`)" :data-testid="`creator-hub-src-${item}`" @click="$emit('update:modelValue', item)">{{ t(`creatorHub.find.src.${item}`) }}</button>
  </div>
</template>
