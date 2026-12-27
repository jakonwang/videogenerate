<script setup lang="ts">
/** 成员头像：名字的最后一个字（英文名取首字母） */
import { computed } from 'vue'
const props = defineProps<{ name: string }>()
const letter = computed(() => { const chars = [...props.name.trim()]; const last = chars[chars.length - 1] ?? '?'; return /[a-z]/i.test(chars[0] ?? '') ? chars[0]!.toUpperCase() : last })
</script>

<template><span class="team-av" aria-hidden="true">{{ letter }}</span></template>

<style scoped>
.team-av { display: inline-grid; place-items: center; width: 32px; height: 32px; flex: none; border-radius: 50%; background: var(--km-neutral-bg); color: var(--km-neutral); font-size: 13px; font-weight: 600; }
</style>
