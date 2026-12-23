<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AiManagerClaudeWork } from '../../../../../shared/aiManager'
import type { useAiManager } from './useAiManager'

/** 做过的事 · Claude 直接办事最近办的：时间、哪类、结果 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const rows = computed(() => (props.manager.state.value?.claudeWork || []).slice(0, 10))
const TONE: Record<AiManagerClaudeWork['status'], string> = { running: 'info', done: 'success', partial: 'warning', interrupted: 'warning', failed: 'danger' }
const statusText = (status: AiManagerClaudeWork['status']) => (status === 'partial' || status === 'interrupted' ? t(`aiManager.claude.work.${status}`) : t(`aiManager.actionStatus.${status}`))
const time = (at: number) => new Date(at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
</script>

<template>
  <div v-if="rows.length" class="aim-card" data-testid="ai-manager-claude-work">
    <div class="aim-cw__hd">{{ t('aiManager.claude.work.title') }}</div>
    <div v-for="row in rows" :key="row.id" class="aim-cw__row">
      <div><time class="vg-num">{{ time(row.at) }}</time><b>{{ t(`aiManager.claude.groups.${row.group}.name`) }}</b><span class="km-tag" :class="TONE[row.status]">{{ statusText(row.status) }}</span></div>
      <p :title="row.message">{{ row.message }}</p>
    </div>
  </div>
</template>

<style scoped>
.aim-cw__hd { padding: 14px 18px; border-bottom: 1px solid var(--km-border); font-size: 14px; font-weight: 700; color: var(--km-text); }
.aim-cw__row { padding: 10px 18px; border-bottom: 1px solid var(--km-border); font-size: 13px; }
.aim-cw__row:last-child { border-bottom: 0; }
.aim-cw__row > div { display: flex; align-items: center; gap: 8px; color: var(--km-text); }
.aim-cw__row time { font-size: 12px; color: var(--km-muted); }
.aim-cw__row b { font-weight: 600; }
.aim-cw__row .km-tag { margin-left: auto; }
.aim-cw__row p { display: -webkit-box; margin: 4px 0 0; overflow: hidden; color: var(--km-muted); overflow-wrap: anywhere; -webkit-box-orient: vertical; -webkit-line-clamp: 3; }
</style>
