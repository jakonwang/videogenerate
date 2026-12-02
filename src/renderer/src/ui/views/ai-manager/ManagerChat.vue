<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Loader2, MessageCircle, SendHorizontal, Trash2 } from 'lucide-vue-next'
import type { useAiManager } from './useAiManager'

/** 问店长：只回答问题，不做事；根据店长手里的数据回答 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state, busy, ask, clearChat } = props.manager
const question = ref('')
const list = ref<HTMLElement | null>(null)
const QUICK = ['today', 'best', 'whyNot'] as const

async function send(text = question.value) {
  const value = text.trim()
  if (!value || state.value?.asking) return
  question.value = ''
  await ask(value)
}

watch(() => state.value?.chat.length, async () => {
  await nextTick()
  list.value?.scrollTo({ top: list.value.scrollHeight })
})
</script>

<template>
  <div class="vg-card aim-chat" data-testid="ai-manager-chat">
    <div class="aim-chat__head">
      <h3><MessageCircle :size="16" /> {{ t('aiManager.chat.title') }}</h3>
      <button v-if="state?.chat.length" type="button" class="vg-icon-btn vg-icon-btn--sm" :title="t('aiManager.chat.clear')" :aria-label="t('aiManager.chat.clear')" :disabled="busy === 'clearChat'" @click="clearChat"><Trash2 :size="14" /></button>
    </div>
    <div v-if="state?.chat.length" ref="list" class="aim-chat__list">
      <div v-for="item in state.chat" :key="item.id" class="aim-chat__msg" :class="[`is-${item.role}`, { 'aim-chat__msg--error': item.error }]">{{ item.text }}</div>
      <div v-if="state.asking" class="aim-chat__msg is-manager is-thinking"><Loader2 :size="13" class="vg-spin" /> {{ t('aiManager.chat.thinking') }}</div>
    </div>
    <p v-else class="vg-muted aim-chat__hint">{{ t('aiManager.chat.hint') }}</p>
    <div class="aim-chat__quick">
      <button v-for="key in QUICK" :key="key" type="button" :disabled="state?.asking" @click="send(t(`aiManager.chat.quick.${key}`))">{{ t(`aiManager.chat.quick.${key}`) }}</button>
    </div>
    <form class="aim-chat__ask" @submit.prevent="send()">
      <input id="aim-chat-input" v-model="question" class="vg-input" maxlength="500" :placeholder="t('aiManager.chat.placeholder')" :aria-label="t('aiManager.chat.title')" data-testid="ai-manager-chat-input" />
      <button type="submit" class="vg-btn vg-btn--primary" :disabled="!question.trim() || state?.asking" :aria-label="t('aiManager.chat.send')" data-testid="ai-manager-chat-send">
        <Loader2 v-if="state?.asking" :size="14" class="vg-spin" /><SendHorizontal v-else :size="14" />
      </button>
    </form>
  </div>
</template>

<style scoped>
.aim-chat { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; }
.aim-chat__head { display: flex; align-items: center; justify-content: space-between; }
.aim-chat__head h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14px; font-weight: 700; color: var(--theme-text); }
.aim-chat__head h3 svg { color: var(--vg-accent); }
.aim-chat__list { display: flex; flex-direction: column; gap: 8px; max-height: 320px; overflow-y: auto; }
.aim-chat__msg { max-width: 92%; padding: 8px 11px; border-radius: 12px; font-size: 12.5px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
.aim-chat__msg.is-user { align-self: flex-end; border-bottom-right-radius: 4px; background: var(--vg-accent-soft); color: var(--theme-text); }
.aim-chat__msg.is-manager { align-self: flex-start; border-bottom-left-radius: 4px; background: var(--theme-panel-soft); color: var(--theme-text-secondary); }
.aim-chat__msg.aim-chat__msg--error { color: var(--vg-red); }
.aim-chat__msg.is-thinking { display: inline-flex; align-items: center; gap: 6px; }
.aim-chat__hint { margin: 0; font-size: 12px; }
.aim-chat__quick { display: flex; flex-wrap: wrap; gap: 6px; }
.aim-chat__quick button { height: 24px; padding: 0 9px; border: 1px solid var(--theme-border-control); border-radius: 999px; background: none; color: var(--theme-text-muted); font: inherit; font-size: 11.5px; cursor: pointer; }
.aim-chat__quick button:hover:not(:disabled) { color: var(--theme-text); }
.aim-chat__ask { display: flex; gap: 8px; }
.aim-chat__ask .vg-input { flex: 1; min-width: 0; }
</style>
