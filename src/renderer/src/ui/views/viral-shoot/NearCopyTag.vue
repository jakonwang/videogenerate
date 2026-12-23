<script setup lang="ts">
/** 「和原片很像」：悬停、点开都能看原因，并说明自动发布会停下等人 */
import { computed } from 'vue'
import { ut } from '@/lib/uiText'
import { NEAR_COPY } from '../../../../../shared/viralShoot'

const props = defineProps<{ why: string; open: boolean }>()
defineEmits<{ toggle: [] }>()
const lines = computed(() => [!props.why || props.why === NEAR_COPY ? ut('k_vs_near_why') : props.why, ut('k_vs_near_hold')])
</script>

<template>
  <span class="vg-menu-wrap near">
    <button type="button" class="km-tag warning near__tag" :title="lines.join('\n')" :aria-expanded="open" data-testid="viral-shoot-near" @click="$emit('toggle')">{{ ut('k_vs_near') }}</button>
    <span v-if="open" class="vg-menu near__box" role="note" data-testid="viral-shoot-near-why"><span v-for="line in lines" :key="line">{{ line }}</span></span>
  </span>
</template>

<style scoped>
.near { min-width: 0; max-width: 100%; }
.near__tag { display: block; max-width: 100%; overflow: hidden; border: 0; font-family: inherit; line-height: 22px; text-overflow: ellipsis; cursor: pointer; }
.near__tag:focus-visible { outline: 2px solid var(--km-focus); outline-offset: 2px; }
.near__box { gap: var(--km-space-8); width: 220px; padding: 10px 12px; font-size: 12px; font-weight: 400; line-height: 18px; white-space: normal; color: var(--km-body); }
</style>
