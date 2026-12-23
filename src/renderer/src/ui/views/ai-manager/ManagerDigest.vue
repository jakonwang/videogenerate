<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { OctagonPause } from 'lucide-vue-next'
import type { AiManagerDigestLine } from '../../../../../shared/aiManager'
import { digestText, type useAiManager } from './useAiManager'

/** 总览最上面：正踩着的刹车 + 今天做了什么、利润怎样、要你处理什么 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state, busy, resumeTool } = props.manager
const PARTS = ['done', 'profit', 'todo'] as const
const router = useRouter()
const linksOf = (line: AiManagerDigestLine) => (typeof line === 'string' ? undefined : line.links)
const wordsOf = (line: AiManagerDigestLine) => digestText(typeof line === 'string' ? line : { ...line, links: undefined }, t)
</script>

<template>
  <div v-for="brake in state?.brakes || []" :key="brake.key" class="km-banner warning" :data-testid="`ai-manager-brake-${brake.key}`">
    <OctagonPause :size="16" />
    <span class="aim-digest__brake">{{ brake.reason }}</span>
    <button v-if="brake.canResume" type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" @click="resumeTool(`brake:${brake.key}`)">{{ t('aiManager.digest.resume') }}</button>
  </div>
  <section v-if="state?.digest" class="vg-card aim-digest" data-testid="ai-manager-digest">
    <div v-for="part in PARTS" :key="part">
      <h3>{{ t(`aiManager.digest.${part}`) }}</h3>
      <ul><li v-for="(line, index) in state.digest[part]" :key="index">{{ wordsOf(line) }}<span v-if="linksOf(line)" class="aim-digest__links"><button v-for="item in linksOf(line)" :key="item.route" type="button" class="vg-link" data-testid="ai-manager-digest-link" @click="router.push(item.route)">{{ item.text || t('aiManager.prop.goHandle') }}</button></span></li></ul>
    </div>
  </section>
</template>

<style scoped>
.aim-digest { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; padding: 14px 16px; }
.aim-digest h3 { margin: 0 0 6px; font-size: 13px; font-weight: 600; color: var(--km-text); }
.aim-digest ul { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; font-size: 13px; color: var(--km-body); overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.aim-digest__links button { margin-right: 10px; }
.aim-digest__brake { flex: 1; min-width: 0; }
@media (max-width: 760px) { .aim-digest { grid-template-columns: 1fr; } }
</style>
