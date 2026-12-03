<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { ArrowRight, CheckCircle2, ExternalLink, Hourglass, ListChecks, Loader2, Undo2, XCircle } from 'lucide-vue-next'
import { aiManagerDayKey, type AiManagerAction } from '../../../../../shared/aiManager'
import { useAiProducerStore } from '@/stores/aiProducer'
import { readableIds, type useAiManager } from './useAiManager'

/** 做过的事：每条看得到是自动做的、你批准的，还是被护栏拦下的；7 天后核对的效果；能撤销的直接撤销 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const router = useRouter()
const ai = useAiProducerStore()
const { state, busy, undo } = props.manager

type Filter = 'today' | 'week' | 'blocked' | 'all'
const FILTERS: Filter[] = ['today', 'week', 'blocked', 'all']
const filter = ref<Filter>('today')
const now = Date.now()
const match = (item: AiManagerAction, key: Filter) => {
  if (key === 'today') return aiManagerDayKey(item.at) === aiManagerDayKey(now)
  if (key === 'week') return item.at > now - 7 * 86_400_000
  if (key === 'blocked') return item.by === 'blocked'
  return true
}
const actions = computed(() => state.value?.actions || [])
const list = computed(() => actions.value.filter((item) => match(item, filter.value)))
const count = (key: Filter) => actions.value.filter((item) => match(item, key)).length
const BY_TAG: Record<string, string> = { auto: 'aim-tag--green', approved: 'aim-tag--blue', blocked: 'aim-tag--red' }
const statusTone: Record<string, string> = { done: 'vg-pill--green', running: 'vg-pill--amber', failed: 'vg-pill--red', blocked: '', undone: '' }
const canUndo = (item: AiManagerAction) => Boolean(item.undo && !item.undoneAt && item.status === 'done' && item.undo.until > Date.now())
const watching = (item: AiManagerAction) => !item.outcome && Boolean(item.target) && item.status === 'done' && item.by !== 'blocked'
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
    <div class="aim-log__bar">
      <button v-for="key in FILTERS" :key="key" type="button" class="aim-log__filter" :class="{ 'is-active': filter === key }" @click="filter = key">
        {{ t(`aiManager.log.${key}`) }} <i class="vg-num">{{ count(key) }}</i>
      </button>
      <span class="aim-log__hint">{{ t('aiManager.log.hint') }}</span>
    </div>

    <div class="aim-card">
      <div v-if="list.length" class="aim-log__wrap">
        <table class="aim-table">
          <thead>
            <tr><th>{{ t('aiManager.log.time') }}</th><th>{{ t('aiManager.log.what') }}</th><th>{{ t('aiManager.log.by') }}</th><th>{{ t('aiManager.log.result') }}</th><th></th></tr>
          </thead>
          <tbody>
            <tr v-for="item in list" :key="item.id" :class="{ 'is-blocked': item.by === 'blocked' }">
              <td class="vg-num aim-log__time">{{ when(item.at) }}</td>
              <td class="aim-log__what">
                <b :title="item.title">{{ readableIds(item.title, t) }}</b>
                <span v-if="item.change" class="aim-chip vg-num">{{ item.change.label }} <s>{{ item.change.from }}</s><ArrowRight :size="12" /><b>{{ item.change.to }}</b></span>
                <p>{{ readableIds(item.reason, t) }}</p>
              </td>
              <td><span class="aim-tag" :class="BY_TAG[item.by]">{{ t(`aiManager.by.${item.by}`) }}</span></td>
              <td class="aim-log__result">
                <span class="vg-pill" :class="statusTone[item.status]"><Loader2 v-if="item.status === 'running'" :size="11" class="vg-spin" />{{ t(`aiManager.actionStatus.${item.status}`) }}</span>
                <small v-if="item.result && item.by !== 'blocked'">{{ readableIds(item.result, t) }}</small>
                <small v-if="item.outcome" class="aim-log__outcome vg-num" :class="item.outcome.verdict === 'hit' ? 'is-up' : 'is-down'">
                  <CheckCircle2 v-if="item.outcome.verdict === 'hit'" :size="13" /><XCircle v-else :size="13" />
                  {{ t('aiManager.log.checked', { text: item.outcome.text }) }}
                </small>
                <small v-else-if="watching(item)" class="aim-log__outcome"><Hourglass :size="13" /> {{ t('aiManager.log.watching') }}</small>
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
      <div v-else class="aim-log__empty">
        <ListChecks :size="24" />
        <p>{{ t('aiManager.log.empty') }}</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.aim-log { display: flex; flex-direction: column; gap: 14px; }
.aim-log__bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.aim-log__filter { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 14px; border: 1px solid var(--theme-border); border-radius: 999px; background: transparent; color: var(--theme-text-secondary); font: inherit; font-size: 13px; cursor: pointer; }
.aim-log__filter i { font-style: normal; font-size: 12px; color: var(--theme-text-muted); }
.aim-log__filter:hover { border-color: color-mix(in srgb, var(--vg-accent) 50%, transparent); color: var(--theme-text); }
.aim-log__filter.is-active { border-color: color-mix(in srgb, var(--vg-accent) 60%, transparent); background: color-mix(in srgb, var(--vg-accent) 14%, transparent); color: var(--theme-text); font-weight: 600; }
.aim-log__filter.is-active i { color: var(--vg-accent); }
.aim-log__hint { margin-left: auto; font-size: 12.5px; color: var(--theme-text-muted); }
.aim-log__wrap { overflow-x: auto; padding: 14px 16px 6px; }
.aim-log__wrap table { min-width: 760px; }
.aim-log td { vertical-align: top; }
.aim-log__time { width: 70px; white-space: nowrap; color: var(--theme-text-muted); }
.aim-log__what { min-width: 320px; }
.aim-log__what > b { display: block; margin-bottom: 4px; color: var(--theme-text); font-size: 13.5px; font-weight: 700; line-height: 1.5; }
.aim-log__what .aim-chip { margin-bottom: 4px; height: 24px; }
.aim-log__what .aim-chip s { color: var(--theme-text-muted); }
.aim-log__what p { margin: 0; font-size: 12.5px; line-height: 1.6; color: var(--theme-text-secondary); }
.aim-log__result { width: 260px; }
.aim-log__result small { display: flex; align-items: center; gap: 4px; margin-top: 6px; font-size: 12px; line-height: 1.5; color: var(--theme-text-muted); }
.aim-log__result .vg-pill { gap: 4px; }
.aim-log__outcome { font-weight: 600; }
.aim-log__ops { width: 1%; white-space: nowrap; text-align: right; }
.aim-log__ops .vg-btn + .vg-btn { margin-left: 6px; }
.aim-log tr.is-blocked td { background: color-mix(in srgb, var(--vg-red) 5%, transparent); }
.aim-log__empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 48px 0; color: var(--theme-text-muted); }
.aim-log__empty p { margin: 0; font-size: 13px; }
@media (max-width: 700px) { .aim-log__hint { margin-left: 0; width: 100%; } }
</style>
