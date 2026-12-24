<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import type { AiManagerDigestLine } from '../../../../../shared/aiManager'
import { digestText, type useAiManager } from './useAiManager'

/** 今日简报里的三段：今天做了什么、利润怎样、要你处理什么 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state } = props.manager
const PARTS = ['done', 'profit', 'todo'] as const
const router = useRouter()
const linksOf = (line: AiManagerDigestLine) => (typeof line === 'string' ? undefined : line.links)
const wordsOf = (line: AiManagerDigestLine) => digestText(typeof line === 'string' ? line : { ...line, links: undefined }, t)
</script>

<template>
  <section v-if="state?.digest" class="aim-digest" data-testid="ai-manager-digest">
    <div v-for="part in PARTS.filter((key) => state?.digest?.[key].length)" :key="part">
      <h3>{{ t(`aiManager.digest.${part}`) }}</h3>
      <ul><li v-for="(line, index) in state.digest[part]" :key="index">{{ wordsOf(line) }}<span v-if="linksOf(line)" class="aim-digest__links"><button v-for="item in linksOf(line)" :key="item.route" type="button" class="vg-link" data-testid="ai-manager-digest-link" @click="router.push(item.route)">{{ item.text || t('aiManager.prop.goHandle') }}</button></span></li></ul>
    </div>
  </section>
</template>

<style scoped>
.aim-digest { display: flex; flex-direction: column; gap: 10px; }
.aim-digest h3 { margin: 0; font-size: 13px; font-weight: 600; line-height: 20px; color: var(--km-text); }
.aim-digest ul { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; font-size: 13px; line-height: 20px; color: var(--km-body); overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.aim-digest__links button { margin-right: 10px; font-size: 13px; }
</style>
