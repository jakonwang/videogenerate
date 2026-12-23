<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronDown } from 'lucide-vue-next'
import { CLAUDE_GROUPS, type AiManagerSettings, type ClaudeGroup } from '../../../../../shared/aiManager'
import type { useAiManager } from './useAiManager'

/** 设置 · Claude 直接办事：每组单独打开，默认收起；网页、手机上只能关 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state, save } = props.manager
// 老版本电脑上报的摘要里没有这一项
const groups = computed<Partial<Record<ClaudeGroup, boolean>>>(() => state.value?.settings.claudeGroups || {})
const count = computed(() => CLAUDE_GROUPS.filter((group) => groups.value[group]).length)
const locked = !/Electron/i.test(navigator.userAgent)
const toggle = (group: ClaudeGroup) => save({ claudeGroups: { [group]: !groups.value[group] } as AiManagerSettings['claudeGroups'] })
</script>

<template>
  <details class="aim-cg" data-testid="ai-manager-claude-groups">
    <summary>{{ t('aiManager.claude.groups.title') }}<span v-if="count" class="km-tag neutral">{{ t('aiManager.claude.groups.count', { count }) }}</span><ChevronDown :size="16" /></summary>
    <div v-for="group in CLAUDE_GROUPS" :key="group" class="aim-cg__row">
      <div>{{ t(`aiManager.claude.groups.${group}.name`) }}<small>{{ t(`aiManager.claude.groups.${group}.desc`) }}</small></div>
      <button type="button" class="vg-switch" :class="{ 'is-on': groups[group] }" role="switch" :aria-checked="Boolean(groups[group])" :aria-label="t(`aiManager.claude.groups.${group}.name`)" :disabled="locked && !groups[group]" :data-testid="`ai-manager-claude-group-${group}`" @click="toggle(group)"><span class="vg-switch__track"></span></button>
    </div>
  </details>
</template>

<style scoped>
.aim-cg { border-bottom: 1px solid var(--km-border); font-size: 13px; color: var(--km-text); }
.aim-cg summary { display: flex; align-items: center; gap: 8px; padding: 11px 0; list-style: none; cursor: pointer; }
.aim-cg summary::-webkit-details-marker { display: none; }
.aim-cg summary svg { margin-left: auto; color: var(--km-muted); transition: transform .15s; }
.aim-cg[open] summary svg { transform: rotate(180deg); }
.aim-cg__row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 9px 0 9px 12px; border-top: 1px solid var(--km-border); }
.aim-cg__row small { display: block; font-size: 12px; color: var(--km-muted); }
</style>
