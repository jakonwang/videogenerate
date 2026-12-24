<script setup lang="ts">
import { ref, useId, type Component } from 'vue'
import { ChevronDown } from 'lucide-vue-next'

/** 默认收起的一块：说明、规则、日志、高级设置。标题下写一句当前状态，不展开也知道现在是什么 */
const props = defineProps<{ title: string; desc?: string; icon?: Component; open?: boolean; testid?: string }>()
const emit = defineEmits<{ toggle: [open: boolean] }>()
const shown = ref(!!props.open)
const id = useId()
function toggle() {
  shown.value = !shown.value
  emit('toggle', shown.value)
}
</script>

<template>
  <section class="vg-card vg-card--flush km-fold">
    <div class="km-fold__head">
      <button type="button" class="km-fold__btn" :aria-expanded="shown" :aria-controls="id" :data-testid="testid" @click="toggle">
        <component :is="icon" v-if="icon" :size="18" />
        <span class="km-fold__text"><b>{{ title }}</b><small v-if="desc">{{ desc }}</small></span>
        <ChevronDown class="km-fold__arrow" :class="{ 'is-open': shown }" :size="16" />
      </button>
      <slot name="actions" />
    </div>
    <div v-if="shown" :id="id" class="km-fold__body"><slot /></div>
  </section>
</template>
