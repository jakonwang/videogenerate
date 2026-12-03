<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { WifiOff, Bot, CheckCheck, Clock3, Coins, LayoutGrid, ListChecks, Loader2, Pause, Play, Settings2, Sparkles, Target, TrendingUp, BarChart3 } from 'lucide-vue-next'
import { adDataNote, formatMoney, recentLabel, useAiManager } from './ai-manager/useAiManager'
import ProposalCard from './ai-manager/ProposalCard.vue'
import ManagerApprovals from './ai-manager/ManagerApprovals.vue'
import ManagerLog from './ai-manager/ManagerLog.vue'
import ManagerGoals from './ai-manager/ManagerGoals.vue'
import ManagerSettings from './ai-manager/ManagerSettings.vue'
import ManagerAlerts from './ai-manager/ManagerAlerts.vue'
import ManagerReview from './ai-manager/ManagerReview.vue'
import ManagerChat from './ai-manager/ManagerChat.vue'

/** AI 店长页：总览 / 待批准 / 做过的事 / 目标 / 设置 */
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const manager = useAiManager()
const { state, busy, error, pendingOnly, run, approveAll, save } = manager

type Tab = 'overview' | 'approvals' | 'log' | 'goals' | 'settings'
const TABS: Array<{ key: Tab; icon: unknown }> = [
  { key: 'overview', icon: LayoutGrid },
  { key: 'approvals', icon: CheckCheck },
  { key: 'log', icon: ListChecks },
  { key: 'goals', icon: Target },
  { key: 'settings', icon: Settings2 },
]
const tab = computed<Tab>(() => (TABS.some((item) => item.key === route.query.tab) ? (route.query.tab as Tab) : 'overview'))
const setTab = (key: Tab) => router.replace({ query: { ...route.query, tab: key } })

const settings = computed(() => state.value?.settings)
const stats = computed(() => state.value?.stats)
const latest = computed(() => state.value?.latestRun || null)
const goalPercent = computed(() => {
  const goal = settings.value?.goals.monthlyGmv || 0
  return goal > 0 ? Math.min(100, Math.round(((stats.value?.adGmv || 0) / goal) * 100)) : 0
})
const taskPercent = computed(() => {
  const cap = settings.value?.goals.monthlyTaskCap || 0
  return cap > 0 ? Math.min(100, Math.round(((stats.value?.tasksThisMonth || 0) / cap) * 100)) : 100
})
const dataNote = computed(() => adDataNote(t, stats.value))
const recent = computed(() => recentLabel(t, stats.value))
const tagTone: Record<string, string> = { loss: 'vg-pill--red', winner: 'vg-pill--green', content: 'vg-pill--accent', publish: 'vg-pill--violet', info: '' }
/** 今天的运行：每日计划 / 手动看一遍 + 每小时巡检，按时间倒序 */
const timeline = computed(() => {
  const runs = (state.value?.runsToday || []).map((item) => ({ kind: 'run' as const, at: item.startedAt, run: item }))
  const checks = (state.value?.checksToday || []).map((item) => ({ kind: 'check' as const, at: item.at, check: item }))
  return [...runs, ...checks].sort((a, b) => b.at - a.at).slice(0, 10)
})
const time = (at?: number) => (at ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')
const dateTime = (at?: number) => (at ? new Date(at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
</script>

<template>
  <main class="vg-scope vg-page aim" data-testid="ai-manager-page">
    <header class="vg-page-head">
      <span class="vg-page-head__icon"><Bot :size="20" /></span>
      <div class="vg-page-head__text">
        <h1>{{ t('aiManager.title') }}
          <span v-if="settings?.enabled" class="vg-pill vg-pill--green vg-pill--dot">{{ t('aiManager.statusOn') }}</span>
          <span v-else-if="settings" class="vg-pill">{{ t('aiManager.statusOff') }}</span>
        </h1>
        <p>{{ t('aiManager.desc', { hour: settings?.hour ?? 9 }) }}</p>
      </div>
      <div v-if="settings" class="vg-page-head__actions">
        <span class="vg-muted aim__label">{{ t('aiManager.mode.label') }}</span>
        <div class="vg-seg vg-seg--sm" role="group" :aria-label="t('aiManager.mode.label')">
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': settings.mode === 'suggest' }" @click="save({ mode: 'suggest' })">{{ t('aiManager.mode.suggest') }}</button>
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': settings.mode === 'auto' }" data-testid="ai-manager-mode-auto" @click="save({ mode: 'auto' })">{{ t('aiManager.mode.auto') }}</button>
        </div>
        <button type="button" class="vg-btn vg-btn--sm" data-testid="ai-manager-toggle" @click="save({ enabled: !settings.enabled })">
          <template v-if="settings.enabled"><Pause :size="14" /> {{ t('aiManager.pause') }}</template>
          <template v-else><Play :size="14" /> {{ t('aiManager.enable') }}</template>
        </button>
        <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="state?.running || busy === 'run'" data-testid="ai-manager-run-now" @click="run">
          <Loader2 v-if="state?.running || busy === 'run'" :size="14" class="vg-spin" /><Play v-else :size="14" />
          {{ state?.running ? t('aiManager.running') : t('aiManager.runNow') }}
        </button>
      </div>
    </header>

    <nav class="aim__tabs" role="tablist" :aria-label="t('aiManager.title')">
      <button v-for="item in TABS" :key="item.key" type="button" role="tab" class="aim__tab" :class="{ 'is-active': tab === item.key }" :aria-selected="tab === item.key" :data-testid="`ai-manager-tab-${item.key}`" @click="setTab(item.key)">
        <component :is="item.icon" :size="15" />{{ t(`aiManager.tabs.${item.key}`) }}
        <span v-if="item.key === 'approvals' && pendingOnly.length" class="aim__count">{{ pendingOnly.length }}</span>
      </button>
    </nav>

    <div v-if="state?.offline" class="vg-notice vg-notice--warning aim__offline" data-testid="ai-manager-offline">
      <WifiOff :size="15" />
      <span>{{ t('aiManager.offline.banner', { time: dateTime(state.offline.since) }) }}<template v-if="state.offline.queued"> {{ t('aiManager.offline.queued', { count: state.offline.queued }) }}</template></span>
    </div>
    <div v-if="error" class="vg-notice vg-notice--danger">{{ error }}</div>

    <template v-if="state && settings && stats">
      <!-- 总览 -->
      <section v-if="tab === 'overview'" class="aim__overview">
        <ManagerAlerts :manager="manager" />
        <div v-for="tip in state.delegationTips" :key="tip.tool" class="vg-notice vg-notice--accent aim__tip" :data-testid="`ai-manager-tip-${tip.tool}`">
          <Sparkles :size="15" />
          <span>{{ t('aiManager.tips.text', { tool: t(`aiManager.tool.${tip.tool}.label`), count: tip.approvals }) }}</span>
          <button type="button" class="vg-btn vg-btn--xs vg-btn--primary" :disabled="Boolean(busy)" @click="save({ permissions: { ...settings.permissions, [tip.tool]: 'auto' } })">{{ t('aiManager.tips.accept') }}</button>
          <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :disabled="Boolean(busy)" @click="manager.dismissTip(tip.tool)">{{ t('aiManager.tips.dismiss') }}</button>
        </div>
        <div class="vg-stats aim__stats">
          <div class="vg-stat">
            <span class="vg-stat__icon"><TrendingUp :size="17" /></span>
            <span class="vg-stat__body">
              <span class="vg-stat__label">{{ t('aiManager.stats.gmv') }}</span>
              <span class="vg-stat__value vg-num">{{ formatMoney(stats.adGmv) }}<small v-if="settings.goals.monthlyGmv" class="aim__of"> / {{ formatMoney(settings.goals.monthlyGmv) }}</small></span>
              <span v-if="settings.goals.monthlyGmv" class="vg-progress"><span class="vg-progress__bar"><span class="vg-progress__fill" :style="{ width: `${goalPercent}%` }"></span></span></span>
              <button v-else type="button" class="vg-link aim__sub" @click="setTab('goals')">{{ t('aiManager.card.setGoal') }}</button>
              <span v-if="recent" class="aim__sub vg-muted vg-num">{{ t('aiManager.stats.recentGmv', { gmv: formatMoney(recent.gmv) }) }} {{ stats.currency }}</span>
              <span v-if="dataNote" class="aim__sub aim__data" :class="{ 'is-warn': dataNote.warn }" data-testid="ai-manager-data-note">
                {{ dataNote.text }}
                <button v-if="dataNote.warn" type="button" class="vg-link" @click="router.push('/plugins/tiktok-gmv-max-optimizer')">{{ t('aiManager.stats.sync') }}</button>
              </span>
            </span>
          </div>
          <div v-if="stats.profit" class="vg-stat" data-testid="ai-manager-profit">
            <span class="vg-stat__icon vg-stat__icon--blue"><BarChart3 :size="17" /></span>
            <span class="vg-stat__body">
              <span class="vg-stat__label">{{ t(stats.profit.window === 'month' ? 'aiManager.stats.profit' : 'aiManager.stats.profitRecent') }}</span>
              <span class="vg-stat__value vg-num" :class="{ 'aim__neg': stats.profit.value < 0 }">{{ formatMoney(stats.profit.value) }}<small v-if="settings.goals.monthlyProfit" class="aim__of"> / {{ formatMoney(settings.goals.monthlyProfit) }}</small></span>
              <span class="aim__sub vg-muted">ROI {{ (recent ? recent.roi : stats.roi) ? (recent ? recent.roi : stats.roi).toFixed(2) : '—' }} · {{ t('aiManager.stats.coverage', { pct: Math.round(stats.profit.coverage * 100) }) }}</span>
              <button v-if="stats.profit.missingCost.length" type="button" class="vg-link aim__sub aim__data is-warn" @click="router.push('/plugins/tiktok-gmv-max-optimizer')">{{ t('aiManager.stats.missingCost', { count: stats.profit.missingCost.length }) }}</button>
            </span>
          </div>
          <div v-else class="vg-stat">
            <span class="vg-stat__icon vg-stat__icon--blue"><BarChart3 :size="17" /></span>
            <span class="vg-stat__body">
              <span class="vg-stat__label">{{ t('aiManager.stats.roi') }}</span>
              <template v-if="recent">
                <span class="vg-stat__value vg-num">{{ recent.roi ? recent.roi.toFixed(2) : '—' }}</span>
                <span class="aim__sub vg-muted">{{ recent.label }} · {{ t('aiManager.stats.cost', { cost: formatMoney(recent.cost) }) }}</span>
              </template>
              <template v-else>
                <span class="vg-stat__value vg-num">{{ stats.roi ? stats.roi.toFixed(2) : '—' }}</span>
                <span class="aim__sub vg-muted">{{ t('aiManager.stats.cost', { cost: formatMoney(stats.adCost) }) }} {{ stats.currency }}</span>
              </template>
            </span>
          </div>
          <div class="vg-stat">
            <span class="vg-stat__icon vg-stat__icon--violet"><Coins :size="17" /></span>
            <span class="vg-stat__body">
              <span class="vg-stat__label">{{ t('aiManager.stats.tasks') }}</span>
              <span class="vg-stat__value vg-num">{{ stats.tasksThisMonth }}<small class="aim__of"> / {{ settings.goals.monthlyTaskCap }}</small></span>
              <span class="vg-progress"><span class="vg-progress__bar"><span class="vg-progress__fill" :style="{ width: `${taskPercent}%` }"></span></span></span>
            </span>
          </div>
          <div class="vg-stat">
            <span class="vg-stat__icon vg-stat__icon--amber"><CheckCheck :size="17" /></span>
            <span class="vg-stat__body">
              <span class="vg-stat__label">{{ t('aiManager.stats.pending') }}</span>
              <span class="vg-stat__value vg-num">{{ pendingOnly.length }}</span>
              <span class="aim__sub vg-muted">{{ t('aiManager.stats.expire') }}</span>
            </span>
          </div>
        </div>

        <div class="aim__grid">
          <div class="aim__col">
          <div class="vg-card aim__panel">
            <div class="aim__panel-head">
              <h3><Sparkles :size="16" /> {{ t('aiManager.brief.title') }}</h3>
              <small v-if="latest" class="vg-muted">{{ dateTime(latest.finishedAt || latest.startedAt) }} · {{ t(latest.usedAi ? 'aiManager.brief.byAi' : 'aiManager.brief.byRule') }}</small>
            </div>
            <p v-if="state.running" class="vg-muted aim__wait"><Loader2 :size="14" class="vg-spin" /> {{ t('aiManager.running') }}</p>
            <template v-else-if="latest?.brief">
              <p class="aim__summary" data-testid="ai-manager-summary">{{ latest.brief.summary }}</p>
              <ul v-if="latest.brief.highlights.length" class="aim__lines">
                <li v-for="(line, index) in latest.brief.highlights" :key="index"><span class="vg-pill" :class="tagTone[line.tag]">{{ t(`aiManager.tag.${line.tag}`) }}</span><span>{{ line.text }}</span></li>
              </ul>
              <p v-if="latest.aiError" class="vg-muted aim__note">{{ t('aiManager.brief.aiFailed', { error: latest.aiError }) }}</p>
            </template>
            <p v-else-if="latest?.status === 'failed'" class="aim__error">{{ latest.error }}</p>
            <div v-else class="aim__empty">
              <p class="vg-muted">{{ t('aiManager.brief.never') }}</p>
              <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="busy === 'run'" @click="run"><Play :size="14" /> {{ t('aiManager.runNow') }}</button>
            </div>

            <h4 class="aim__subhead"><Clock3 :size="14" /> {{ t('aiManager.timeline.title') }}</h4>
            <ol v-if="timeline.length" class="aim__timeline">
              <li v-for="entry in timeline" :key="`${entry.kind}:${entry.at}`" :class="entry.kind === 'run' ? `is-${entry.run.status}` : entry.check.alerts ? 'is-alert' : 'is-check'">
                <time class="vg-num">{{ time(entry.at) }}</time>
                <span class="aim__rail"><i></i></span>
                <div v-if="entry.kind === 'check'">
                  {{ t('aiManager.timeline.hourly') }} · {{ entry.check.found ? t('aiManager.timeline.found', { found: entry.check.found, alerts: entry.check.alerts }) : t('aiManager.timeline.allGood') }}
                  <small class="vg-muted">{{ t('aiManager.timeline.free') }}</small>
                </div>
                <div v-else>
                  {{ t(`aiManager.timeline.${entry.run.trigger}`) }} ·
                  <template v-if="entry.run.status === 'running'">{{ t('aiManager.running') }}</template>
                  <template v-else-if="entry.run.status === 'failed'">{{ t('aiManager.timeline.failed') }}</template>
                  <template v-else>{{ t('aiManager.timeline.counts', entry.run.counts) }}</template>
                  <small class="vg-muted">{{ t(entry.run.usedAi ? 'aiManager.brief.byAi' : 'aiManager.brief.byRule') }}</small>
                  <small v-if="entry.run.adSync?.status === 'done'" class="vg-muted">{{ t('aiManager.timeline.synced', { day: entry.run.adSync.dataThrough || '—' }) }}</small>
                  <small v-else-if="entry.run.adSync?.status === 'failed'" class="aim__error">{{ t('aiManager.timeline.syncFailed', { error: entry.run.adSync.error }) }}</small>
                </div>
              </li>
            </ol>
            <p v-else class="vg-muted aim__note">{{ settings.enabled ? t('aiManager.timeline.none', { hour: settings.hour }) : t('aiManager.timeline.off') }}</p>
          </div>
          <ManagerReview :manager="manager" />
          </div>

          <div class="aim__col">
          <div class="vg-card aim__panel">
            <div class="aim__panel-head">
              <h3><CheckCheck :size="16" /> {{ t('aiManager.card.waiting') }} <span v-if="pendingOnly.length" class="vg-pill vg-pill--amber">{{ pendingOnly.length }}</span></h3>
              <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="!pendingOnly.length || Boolean(busy)" @click="approveAll"><CheckCheck :size="14" /> {{ t('aiManager.approveAll') }}</button>
            </div>
            <div v-if="pendingOnly.length" class="aim__mini">
              <ProposalCard v-for="item in pendingOnly.slice(0, 3)" :key="item.id" :item="item" :busy="busy" compact @approve="manager.approve(item.id)" @skip="manager.skip(item.id)" />
              <button v-if="pendingOnly.length > 3" type="button" class="vg-link" @click="setTab('approvals')">{{ t('aiManager.seeAll', { count: pendingOnly.length }) }}</button>
            </div>
            <p v-else class="vg-muted aim__note">{{ t('aiManager.approvals.empty') }}</p>
          </div>
          <ManagerChat :manager="manager" />
          </div>
        </div>
      </section>

      <ManagerApprovals v-else-if="tab === 'approvals'" :manager="manager" />
      <ManagerLog v-else-if="tab === 'log'" :manager="manager" />
      <ManagerGoals v-else-if="tab === 'goals'" :manager="manager" />
      <ManagerSettings v-else :manager="manager" />
    </template>
    <div v-else-if="!error" class="vg-muted aim__wait"><Loader2 :size="14" class="vg-spin" /> {{ t('aiManager.loading') }}</div>
  </main>
</template>

<style scoped>
.aim { display: flex; flex-direction: column; gap: 14px; }
.aim__label { font-size: 12px; }
.aim__tip { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12.5px; }
.aim__tip span { flex: 1; min-width: 200px; }
.aim__neg { color: var(--vg-red); }
.aim__offline { display: flex; align-items: center; gap: 8px; font-size: 12.5px; }
.aim__tabs { display: flex; gap: 26px; border-bottom: 1px solid var(--theme-divider); overflow-x: auto; overflow-y: hidden; scrollbar-width: none; }
.aim__tabs::-webkit-scrollbar { display: none; }
.aim__tab { position: relative; display: inline-flex; align-items: center; gap: 7px; height: 40px; padding: 0; border: 0; background: none; color: var(--theme-text-muted); font: inherit; font-size: 13.5px; font-weight: 500; white-space: nowrap; cursor: pointer; }
.aim__tab:hover { color: var(--theme-text); }
.aim__tab.is-active { color: var(--theme-text); font-weight: 600; }
.aim__tab.is-active::after { content: ''; position: absolute; inset: auto 0 -1px; height: 2px; border-radius: 2px; background: var(--vg-accent); }
.aim__count { display: inline-grid; place-items: center; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px; background: var(--theme-warning-soft, #493316); color: var(--theme-warning-text, #fde68a); font-size: 11px; font-weight: 700; }
.aim__overview { display: flex; flex-direction: column; gap: 14px; }
.aim__stats { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.aim__stats .vg-stat__body { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 4px; }
.aim__stats .vg-progress { margin-top: 2px; }
.aim__of { font-size: 12px; font-weight: 500; color: var(--theme-text-muted); }
.aim__sub { align-self: flex-start; font-size: 11.5px; }
.aim__data { color: var(--theme-text-muted); line-height: 1.45; }
.aim__data.is-warn { color: var(--vg-amber, #f59e0b); }
.aim__data .vg-link { margin-left: 4px; font-size: 11.5px; }
.aim__col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.aim__grid { display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(300px, 1fr); gap: 14px; align-items: start; }
.aim__panel { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px; }
.aim__panel-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.aim__panel-head h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14px; font-weight: 700; color: var(--theme-text); }
.aim__panel-head h3 svg, .aim__subhead svg { color: var(--vg-accent); }
.aim__summary { margin: 0; font-size: 13px; line-height: 1.75; color: var(--theme-text-secondary); }
.aim__lines { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.aim__lines li { display: flex; align-items: flex-start; gap: 9px; font-size: 12.5px; line-height: 1.55; color: var(--theme-text-secondary); }
.aim__lines .vg-pill { flex-shrink: 0; margin-top: 1px; }
.aim__note { margin: 0; font-size: 12px; }
.aim__error { margin: 0; color: var(--vg-red); font-size: 12.5px; }
.aim__wait { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12.5px; }
.aim__empty { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.aim__empty p { margin: 0; font-size: 12.5px; }
.aim__subhead { display: flex; align-items: center; gap: 7px; margin: 4px 0 0; font-size: 13px; color: var(--theme-text); }
.aim__timeline { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.aim__timeline li { display: grid; grid-template-columns: 48px 14px minmax(0, 1fr); gap: 10px; padding: 6px 0; font-size: 12.5px; color: var(--theme-text-secondary); }
.aim__timeline time { color: var(--theme-text-muted); font-size: 12px; }
.aim__timeline small { display: block; font-size: 11.5px; }
.aim__rail { position: relative; }
.aim__rail::before { content: ''; position: absolute; left: 6px; top: 0; bottom: -12px; width: 1px; background: var(--theme-divider); }
.aim__timeline li:last-child .aim__rail::before { display: none; }
.aim__rail i { position: absolute; top: 5px; left: 2px; width: 9px; height: 9px; border-radius: 50%; background: var(--vg-accent); }
.aim__timeline li.is-failed .aim__rail i { background: var(--vg-red); }
.aim__timeline li.is-running .aim__rail i, .aim__timeline li.is-alert .aim__rail i { background: var(--vg-amber, #f59e0b); }
.aim__timeline li.is-check .aim__rail i { background: var(--theme-border-control); }
.aim__mini { display: flex; flex-direction: column; gap: 8px; }
@media (max-width: 1100px) {
  .aim__grid { grid-template-columns: minmax(0, 1fr); }
  .aim__stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 520px) { .aim__stats { grid-template-columns: minmax(0, 1fr); } }
</style>
