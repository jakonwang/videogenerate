<script setup lang="ts">
/** 数字条：一格一个数，名字在上、数在下；能点的那几格点了去处理 */
export type StatItem = { key: string; label: string; value: string; /** 跟在数字后面的小字 */ sub?: string; tone?: 'good' | 'warn' | 'bad'; title?: string; go?: () => void; testid?: string }
defineProps<{ items: StatItem[] }>()
</script>

<template>
  <div class="km-statbar">
    <component :is="item.go ? 'button' : 'div'" v-for="item in items" :key="item.key" :type="item.go ? 'button' : undefined" class="km-statbar__it" :class="[item.tone && `is-${item.tone}`, { 'is-go': item.go }]" :title="item.title" :data-testid="item.testid" @click="item.go?.()">
      <span v-if="item.label" class="km-statbar__label">{{ item.label }}</span>
      <span class="km-statbar__value"><b>{{ item.value }}</b><small v-if="item.sub">{{ item.sub }}</small></span>
    </component>
  </div>
</template>
