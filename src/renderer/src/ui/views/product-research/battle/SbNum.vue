<script setup lang="ts">
import { computed } from 'vue'

/** 大号数字：「3133.10 亿盾」拆成数字和单位，单位写小一号；数字用等宽的 DIN 风格字体 */
const props = defineProps<{ text: string | number }>()
const parts = computed(() => {
  const text = String(props.text ?? '')
  const match = text.match(/^([-+]?[\d.,]+)\s*(.*)$/)
  return match ? { num: match[1], unit: match[2].replace(/\s+/g, '') } : { num: text, unit: '' }
})
</script>

<template>
  <span class="sb-num">{{ parts.num }}<small v-if="parts.unit">{{ ` ${parts.unit}` }}</small></span>
</template>
