<script setup lang="ts">
import type { Component } from 'vue'
import { ArrowLeft } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'

/** 页头：返回（二级页才有）→ 图标 → 标题 → 一句话；右边放操作，次要在左，唯一的主按钮在最右 */
defineProps<{ title: string; desc?: string; icon?: Component; back?: boolean }>()
defineEmits<{ back: [] }>()
</script>

<template>
  <header class="vg-page-head">
    <button v-if="back" type="button" class="vg-btn km-icon-btn" data-testid="page-back" :title="ut('k_km_back')" :aria-label="ut('k_km_back')" @click="$emit('back')"><ArrowLeft :size="16" /></button>
    <span v-if="icon" class="vg-page-head__icon"><component :is="icon" /></span>
    <div class="vg-page-head__text">
      <h1>{{ title }}<slot name="title" /></h1>
      <p v-if="desc || $slots.desc" :title="desc"><slot name="desc">{{ desc }}</slot></p>
    </div>
    <div v-if="$slots.default" class="vg-page-head__actions"><slot /></div>
  </header>
</template>
