<script setup lang="ts">
// 达人各页的数字条
import KmStatBar, { type StatItem } from '../../components/km/KmStatBar.vue'

export type { StatItem }
defineProps<{ items: StatItem[] }>()
</script>

<template>
  <KmStatBar :items="items" data-testid="creator-hub-stat-line" />
</template>
