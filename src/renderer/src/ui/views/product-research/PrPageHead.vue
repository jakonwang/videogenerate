<script setup lang="ts">
import type { Component } from 'vue'

/**
 * 选品中心每一页最上面那行：图标 + 页名 + 一句话说明，右边放辅助信息和一个主按钮。
 * 颜色按步骤分：看对手=蓝、找货=青绿、定品=琥珀。
 */
defineProps<{ icon: Component; title: string; desc: string; tone: 'blue' | 'green' | 'amber' }>()
</script>

<template>
  <header class="sp-card__head pr-pagehead" :class="`is-${tone}`" data-testid="pr-pagehead">
    <span class="sp-card__icon"><component :is="icon" :size="15" /></span>
    <div class="pr-pagehead__text"><h3>{{ title }}</h3><small>{{ desc }}</small></div>
    <div class="sp-card__head-r"><slot /></div>
  </header>
</template>
