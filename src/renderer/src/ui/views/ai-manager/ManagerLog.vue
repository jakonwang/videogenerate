<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { ArrowRight, ExternalLink, ListChecks, Loader2, Undo2 } from 'lucide-vue-next'
import { aiManagerDayKey, type AiManagerAction } from '../../../../../shared/aiManager'
import { useAiProducerStore } from '@/stores/aiProducer'
import type { useAiManager } from './useAiManager'

/** 做过的事：每条看得到是自动做的、你批准的，还是被护栏拦下的；能撤销的直接撤销 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const router = useRouter()
const ai = useAiProducerStore()
const { state, busy, undo } = props.manager

type Filter = 'today' | 'week' | 'blocked' | 'all'
const filter = ref<Filter>('today')
const now = Date.now()
const list = computed(() => (state.value?.actions || []).filter((item) => {
  if (filter.value === 'today') return aiManagerDayKey(item.at) === aiManagerDayKey(now)
  if (filter.value === 'week') return item.at > now - 7 * 86_400_000
  if (filter.value === 'blocked') return item.by === 'blocked'
  return true
}))
const byTone: Record<string, string> = { auto: 'vg-pill--accent', approved: 'vg-pill--blue', blocked: 'vg-pill--red' }
const statusTone: Record<string, string> = { done: 'vg-pill--green', running: 'vg-pill--amber', failed: 'vg-pill--red', blocked: '', undone: '' }
const canUndo = (item: AiManagerAction) => Boolean(item.undo && !item.undoneAt && item.status === 'done' && item.undo.until > Date.now())
const when = (at: number) => {
  const sameDay = aiManagerDayKey(at) === aiManagerDayKey(Date.now())
  return new Date(at).toLocaleString([], sameDay ? { hour: '2-digit', minute: '2-digit' } : { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
function openRun(item: AiManagerAction) {
  if (!item.conversationId) return
  ai.panelOpen = true
  void ai.selectConversation(item.conversationId)
}
</script>

<template>
  <section class="aim-log" data-testid="ai-manager-log">
    <div class="vg-toolbar">
      <div class="vg-seg vg-seg--sm">
        <button v-for="key in (['today', 'week', 'blocked', 'all'] as Filter[])" :key="key" type="button" class="vg-seg__btn" :class="{ 'is-active': filter === key }" @click="filter = key">{{ t(`aiManager.log.${key}`) }}</button>
      </div>
      <span class="vg-toolbar__spacer"></span>
      <span class="vg-muted aim-log__hint">{{ t('aiManager.log.hint') }}</span>
    </div>

    <div v-if="list.length" class="vg-table-wrap aim-log__wrap">
      <table class="vg-table">
        <thead>
          <tr><th>{{ t('aiManager.log.time') }}</th><th>{{ t('aiManager.log.what') }}</th><th>{{ t('aiManager.log.why') }}</th><th>{{ t('aiManager.log.by') }}</th><th>{{ t('aiManager.log.result') }}</th><th></th></tr>
        </thead>
        <tbody>
          <tr v-for="item in list" :key="item.id" :class="{ 'is-blocked': item.by === 'blocked' }">
            <td class="vg-num aim-log__time">{{ when(item.at) }}</td>
            <td>
              <b>{{ item.title }}</b>
              <small v-if="item.change" class="vg-num">{{ item.change.label }} {{ item.change.from }} <ArrowRight :size="11" /> {{ item.change.to }}</small>
            </td>
            <td class="aim-log__why">{{ item.reason }}</td>
            <td><span class="vg-pill" :class="byTone[item.by]">{{ t(`aiManager.by.${item.by}`) }}</span></td>
            <td class="aim-log__result">
              <span class="vg-pill" :class="statusTone[item.status]"><Loader2 v-if="item.status === 'running'" :size="11" class="vg-spin" />{{ t(`aiManager.actionStatus.${item.status}`) }}</span>
              <small v-if="item.result && item.by !== 'blocked'">{{ item.result }}</small>
            </td>
            <td class="aim-log__ops">
              <button v-if="canUndo(item)" type="button" class="vg-btn vg-btn--xs" :disabled="Boolean(busy)" :data-testid="`ai-manager-undo-${item.id}`" @click="undo(item.id)">
                <Loader2 v-if="busy === item.id" :size="12" class="vg-spin" /><Undo2 v-else :size="12" /> {{ t('aiManager.log.undo') }}
              </button>
              <button v-if="item.conversationId" type="button" class="vg-btn vg-btn--xs vg-btn--ghost" @click="openRun(item)">{{ t('aiManager.log.openRun') }}</button>
              <button v-else-if="item.route && item.by !== 'blocked'" type="button" class="vg-btn vg-btn--xs vg-btn--ghost" @click="router.push(item.route)"><ExternalLink :size="12" /> {{ t('aiManager.log.open') }}</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-else class="vg-empty aim-log__empty">
      <span class="vg-empty__icon"><ListChecks :size="22" /></span>
      <p>{{ t('aiManager.log.empty') }}</p>
    </div>
  </section>
</template>

<style scoped>
.aim-log { display: flex; flex-direction: column; gap: 12px; }
.aim-log__hint { font-size: 12px; }
.aim-log__wrap { overflow-x: auto; }
.aim-log__wrap table { min-width: 860px; }
.aim-log td { vertical-align: top; font-size: 12.5px; }
.aim-log td b { display: block; color: var(--theme-text); font-weight: 600; }
.aim-log td small { display: flex; align-items: center; gap: 3px; margin-top: 2px; color: var(--theme-text-muted); font-size: 11.5px; }
.aim-log__time { white-space: nowrap; color: var(--theme-text-muted); }
.aim-log__why { max-width: 320px; color: var(--theme-text-secondary); }
.aim-log__result { max-width: 260px; }
.aim-log__result .vg-pill { gap: 4px; }
.aim-log__ops { white-space: nowrap; text-align: right; }
.aim-log__ops .vg-btn + .vg-btn { margin-left: 6px; }
.aim-log tr.is-blocked td { background: color-mix(in srgb, var(--vg-red) 5%, transparent); }
.aim-log__empty { padding: 40px 0; }
</style>
