<script setup lang="ts">
/**
 * 手机上直接显示电脑端页面时用的顶栏：返回 + 标题，并让开手机状态栏（这些页面自己没有手机页头）。
 * 电脑外壳里不显示。
 */
import PageHeader from './PageHeader.vue'

defineProps<{ title: string; back?: string }>()
</script>

<template>
  <div class="phone-bar"><PageHeader :title="title" :back="back || true" /></div>
</template>

<style scoped>
.phone-bar { height: calc(var(--m-header-h) + var(--m-safe-top)); }
</style>
