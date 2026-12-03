<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { AlertTriangle, ArrowRight, Bot, CheckCheck, Loader2, Play, Rocket, Sparkles } from 'lucide-vue-next'
import { aiManagerDayKey } from '../../../../../shared/aiManager'
import { useAiProducerStore } from '@/stores/aiProducer'
import { adDataNote, formatMoney, useAiManager } from '../../views/ai-manager/useAiManager'

/** 首页「AI 店长」卡片：开关和进度、今日简报、等你批准的事。代替原来的「每日自动驾驶」面板。 */
const { t } = useI18n()
const router = useRouter()
const ai = useAiProducerStore()
const { state, busy, error, pendingOnly, run, approveAll, save } = useAiManager()

const settings = computed(() => state.value?.settings)
const stats = computed(() => state.value?.stats)
const todayRun = computed(() => {
  const latest = state.value?.latestRun
  return latest && latest.day === aiManagerDayKey(Date.now()) && latest.status === 'done' ? latest : null
})
const goalPercent = computed(() => {
  const goal = settings.value?.goals.monthlyGmv || 0
  return goal > 0 ? Math.min(100, Math.round(((stats.value?.adGmv || 0) / goal) * 100)) : 0
})
const elapsedPercent = computed(() => Math.round((stats.value?.monthElapsed || 0) * 100))
const taskPercent = computed(() => {
  const cap = settings.value?.goals.monthlyTaskCap || 0
  return cap > 0 ? Math.min(100, Math.round(((stats.value?.tasksThisMonth || 0) / cap) * 100)) : 100
})
const areaCounts = computed(() => {
  const counts: Record<string, number> = {}
  for (const item of pendingOnly.value) {
    const key = item.tool === 'reminder' ? 'reminder' : item.waitReason === 'over_limit' || item.waitReason === 'over_monthly_cap' ? 'over' : item.area
    counts[key] = (counts[key] || 0) + 1
  }
  return Object.entries(counts)
})
const dataNote = computed(() => adDataNote(t, stats.value))
const chipTone: Record<string, string> = { content: 'vg-pill--accent', publish: 'vg-pill--violet', ads: 'vg-pill--blue', launch: 'vg-pill--green', reminder: 'vg-pill--red', over: 'vg-pill--amber' }
const tagTone: Record<string, string> = { loss: 'vg-pill--red', winner: 'vg-pill--green', content: 'vg-pill--accent', publish: 'vg-pill--violet', info: '' }

const openManager = (tab?: string) => router.push({ path: '/ai-manager', query: tab ? { tab } : undefined })
</script>

<template>
  <section class="aim-card" data-testid="ai-manager-card">
    <div class="aim-card__id">
      <div class="aim-card__row">
        <span class="aim-card__logo" :class="{ 'is-on': settings?.enabled }"><Bot :size="22" /></span>
        <div class="aim-card__name">
          <strong>{{ t('aiManager.title') }}</strong>
          <small v-if="!settings">…</small>
          <small v-else-if="!settings.enabled">{{ t('aiManager.card.off') }}</small>
          <small v-else>{{ t(settings.mode === 'auto' ? 'aiManager.card.onAuto' : 'aiManager.card.onSuggest', { hour: settings.hour }) }}</small>
        </div>
        <button v-if="settings" type="button" class="vg-switch" :class="{ 'is-on': settings.enabled }" :aria-label="t('aiManager.enable')" data-testid="ai-manager-enabled" @click="save({ enabled: !settings.enabled })"><span class="vg-switch__track"></span></button>
      </div>
      <template v-if="settings && stats">
        <div class="aim-card__meter">
          <div class="aim-card__meter-label">
            <span>{{ t('aiManager.stats.gmv') }}</span>
            <b v-if="settings.goals.monthlyGmv" class="vg-num">{{ formatMoney(stats.adGmv) }} / {{ formatMoney(settings.goals.monthlyGmv) }}</b>
            <button v-else type="button" class="vg-link" @click="openManager('goals')">{{ t('aiManager.card.setGoal') }}</button>
          </div>
          <div class="vg-progress"><span class="vg-progress__bar"><span class="vg-progress__fill" :style="{ width: `${goalPercent}%` }"></span></span></div>
          <small v-if="dataNote?.warn" class="aim-card__warn">{{ dataNote.text }}</small>
          <small v-else-if="settings.goals.monthlyGmv" class="vg-muted">{{ t('aiManager.card.goalPace', { progress: goalPercent, elapsed: elapsedPercent }) }}</small>
        </div>
        <div class="aim-card__meter">
          <div class="aim-card__meter-label"><span>{{ t('aiManager.stats.tasks') }}</span><b class="vg-num">{{ stats.tasksThisMonth }} / {{ settings.goals.monthlyTaskCap }}</b></div>
          <div class="vg-progress"><span class="vg-progress__bar"><span class="vg-progress__fill" :style="{ width: `${taskPercent}%` }"></span></span></div>
        </div>
      </template>
      <button type="button" class="vg-link aim-card__pipeline" data-testid="home-autopilot-start" @click="ai.open({ recipeId: 'autopilot' })"><Rocket :size="13" /> {{ t('aiManager.card.pipeline') }}</button>
    </div>

    <div class="aim-card__brief">
      <p v-if="state?.offline" class="aim-card__offline" data-testid="ai-manager-card-offline">{{ t('aiManager.offline.short', { time: new Date(state.offline.since).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }) }}<template v-if="state.offline.queued"> {{ t('aiManager.offline.queued', { count: state.offline.queued }) }}</template></p>
      <button v-if="state?.alerts.length" type="button" class="aim-card__alert" data-testid="ai-manager-card-alerts" @click="openManager()">
        <AlertTriangle :size="14" /> {{ t('aiManager.alerts.title', { count: state.alerts.length }) }} · {{ state.alerts[0]!.title }}
      </button>
      <h4><Sparkles :size="15" /> {{ t('aiManager.brief.title') }}
        <small v-if="todayRun">{{ new Date(todayRun.finishedAt || todayRun.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }} · {{ t(todayRun.usedAi ? 'aiManager.brief.byAi' : 'aiManager.brief.byRule') }}</small>
      </h4>
      <template v-if="state?.running">
        <p class="vg-muted aim-card__wait"><Loader2 :size="14" class="vg-spin" /> {{ t('aiManager.running') }}</p>
      </template>
      <template v-else-if="todayRun?.brief">
        <ul v-if="todayRun.brief.highlights.length" class="aim-card__lines">
          <li v-for="(line, index) in todayRun.brief.highlights" :key="index"><span class="vg-pill" :class="tagTone[line.tag]">{{ t(`aiManager.tag.${line.tag}`) }}</span><span>{{ line.text }}</span></li>
        </ul>
        <p v-else class="aim-card__summary">{{ todayRun.brief.summary }}</p>
      </template>
      <p v-else class="vg-muted aim-card__wait">{{ settings?.enabled ? t('aiManager.brief.notYet', { hour: settings.hour }) : t('aiManager.card.offDesc') }}</p>
      <div class="aim-card__brief-actions">
        <button v-if="!state?.running" type="button" class="vg-btn vg-btn--sm" :disabled="busy === 'run'" data-testid="ai-manager-run" @click="run"><Play :size="13" /> {{ t('aiManager.runNow') }}</button>
        <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" @click="openManager()">{{ t('aiManager.card.open') }} <ArrowRight :size="13" /></button>
      </div>
      <small v-if="error" class="aim-card__error">{{ error }}</small>
    </div>

    <div class="aim-card__pending">
      <div>
        <div class="vg-muted aim-card__pending-label">{{ t('aiManager.card.waiting') }}</div>
        <div class="aim-card__big"><b class="vg-num" data-testid="ai-manager-pending-count">{{ pendingOnly.length }}</b><span class="vg-muted">{{ t('aiManager.card.items') }}</span></div>
      </div>
      <div v-if="areaCounts.length" class="aim-card__chips">
        <span v-for="[key, count] in areaCounts" :key="key" class="vg-pill" :class="chipTone[key]">{{ t(`aiManager.chip.${key}`) }} {{ count }}</span>
      </div>
      <div class="aim-card__actions">
        <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="!pendingOnly.length || Boolean(busy)" data-testid="ai-manager-approve-all" @click="approveAll">
          <Loader2 v-if="busy === 'all'" :size="13" class="vg-spin" /><CheckCheck v-else :size="13" /> {{ t('aiManager.approveAll') }}
        </button>
        <button type="button" class="vg-btn vg-btn--sm" :disabled="!pendingOnly.length" @click="openManager('approvals')">{{ t('aiManager.card.review') }}</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.aim-card { display: grid; grid-template-columns: minmax(220px, 1fr) minmax(0, 1.6fr) minmax(210px, 0.95fr); border: 1px solid color-mix(in srgb, var(--vg-accent) 35%, var(--theme-border)); border-radius: 14px; background: linear-gradient(120deg, color-mix(in srgb, var(--vg-accent) 9%, var(--theme-panel)), var(--theme-panel) 45%); }
.aim-card > div { min-width: 0; padding: 16px 18px; }
.aim-card > div + div { border-left: 1px solid var(--theme-divider); }
.aim-card__id { display: flex; flex-direction: column; gap: 12px; }
.aim-card__row { display: flex; align-items: center; gap: 12px; }
.aim-card__logo { position: relative; display: grid; place-items: center; width: 46px; height: 46px; flex-shrink: 0; border: 1px solid color-mix(in srgb, var(--vg-accent) 35%, transparent); border-radius: 13px; background: linear-gradient(145deg, color-mix(in srgb, var(--vg-accent) 50%, var(--theme-panel)), color-mix(in srgb, var(--vg-accent) 12%, var(--theme-panel))); color: #d9fff4; }
.aim-card__logo.is-on::after { content: ''; position: absolute; right: -3px; bottom: -3px; width: 12px; height: 12px; border: 2px solid var(--theme-panel); border-radius: 50%; background: var(--vg-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--vg-accent) 25%, transparent); }
.aim-card__name { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.aim-card__name strong { font-size: 16px; color: var(--theme-text); }
.aim-card__name small { font-size: 12px; color: var(--theme-text-muted); }
.aim-card__meter { display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
.aim-card__meter-label { display: flex; justify-content: space-between; gap: 8px; color: var(--theme-text-muted); }
.aim-card__meter-label b { color: var(--theme-text); font-weight: 600; }
.aim-card__meter small { font-size: 11.5px; }
.aim-card__warn { color: var(--vg-amber, #f59e0b); line-height: 1.45; }
.aim-card__pipeline { display: inline-flex; align-items: center; gap: 5px; align-self: flex-start; font-size: 12px; }
.aim-card__brief { display: flex; flex-direction: column; gap: 10px; }
.aim-card__offline { margin: 0; font-size: 12px; color: var(--vg-amber, #f59e0b); }
.aim-card__alert { display: flex; align-items: center; gap: 6px; padding: 6px 10px; border: 1px solid color-mix(in srgb, var(--vg-amber, #f59e0b) 40%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--vg-amber, #f59e0b) 10%, transparent); color: var(--theme-warning-text, #fde68a); font: inherit; font-size: 12px; text-align: left; cursor: pointer; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.aim-card__brief h4 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 13px; color: var(--theme-text); }
.aim-card__brief h4 svg { color: var(--vg-accent); }
.aim-card__brief h4 small { color: var(--theme-text-muted); font-weight: 400; font-size: 12px; }
.aim-card__lines { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.aim-card__lines li { display: flex; align-items: flex-start; gap: 9px; font-size: 12.5px; line-height: 1.55; color: var(--theme-text-secondary); }
.aim-card__lines .vg-pill { flex-shrink: 0; margin-top: 1px; }
.aim-card__summary { margin: 0; font-size: 12.5px; line-height: 1.6; color: var(--theme-text-secondary); }
.aim-card__wait { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12.5px; }
.aim-card__brief-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: auto; }
.aim-card__error { color: var(--vg-red); font-size: 12px; }
.aim-card__pending { display: flex; flex-direction: column; justify-content: space-between; gap: 10px; }
.aim-card__pending-label { margin-bottom: 6px; font-size: 12px; }
.aim-card__big { display: flex; align-items: baseline; gap: 8px; }
.aim-card__big b { font-size: 30px; line-height: 1; font-weight: 800; color: var(--theme-warning-text, #fde68a); }
.aim-card__chips { display: flex; flex-wrap: wrap; gap: 6px; }
.aim-card__actions { display: flex; flex-wrap: wrap; gap: 8px; }
@media (max-width: 1100px) {
  .aim-card { grid-template-columns: 1fr 1fr; }
  .aim-card__brief { grid-column: 1 / -1; order: 3; border-left: 0 !important; border-top: 1px solid var(--theme-divider); }
}
@media (max-width: 700px) {
  .aim-card { grid-template-columns: minmax(0, 1fr); }
  .aim-card > div + div { border-left: 0; border-top: 1px solid var(--theme-divider); }
}
</style>
