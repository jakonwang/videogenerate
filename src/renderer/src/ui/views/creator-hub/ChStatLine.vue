<script lang="ts">
export type StatItem = {
  key: string
  label: string
  value: string
  /** 数字后面的小字：单位、说明 */
  sub?: string
  tone?: 'warn' | 'bad' | 'good'
  title?: string
  testid?: string
  /** 有就能点 */
  go?: () => void
}
</script>

<script setup lang="ts">
// 一行小字数据：原来的统计卡都改成这个，数字一个不少，只省空白
defineProps<{ items: StatItem[] }>()
</script>

<template>
  <div class="ch-statline" data-testid="creator-hub-stat-line">
    <component :is="item.go ? 'button' : 'span'" v-for="item in items" :key="item.key" :type="item.go ? 'button' : undefined" class="ch-statline__it" :class="[item.tone && `is-${item.tone}`, { 'is-go': item.go }]" :title="item.title" :data-testid="item.testid" @click="item.go?.()">
      {{ item.label }}<b class="vg-num">{{ item.value }}</b><template v-if="item.sub">{{ item.sub }}</template>
    </component>
    <span v-if="$slots.default" class="ch-statline__right"><slot /></span>
  </div>
</template>
