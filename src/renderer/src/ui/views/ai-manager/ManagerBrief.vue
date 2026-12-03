<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Clock3, Loader2, Play, Sun } from 'lucide-vue-next'
import type { useAiManager } from './useAiManager'

/** 今日简报：店长的话 + 实心标签的要点 + 店铺健康分 + 今天的运行 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state, busy, run } = props.manager

const settings = computed(() => state.value!.settings)
const latest = computed(() => state.value?.latestRun || null)
const health = computed(() => state.value?.insights?.health || null)
const TAG: Record<string, string> = { loss: 'aim-tag--red', winner: 'aim-tag--green', content: 'aim-tag--violet', publish: 'aim-tag--amber', info: 'aim-tag--blue' }
const RING = 2 * Math.PI * 44
const healthDelta = computed(() => (health.value && health.value.prevScore !== null ? health.value.score - health.value.prevScore : null))
/** 今天的运行：每日计划 / 手动看一遍 + 每小时巡检，按时间倒序 */
const timeline = computed(() => {
  const runs = (state.value?.runsToday || []).map((item) => ({ kind: 'run' as const, at: item.startedAt, run: item }))
  const checks = (state.value?.checksToday || []).map((item) => ({ kind: 'check' as const, at: item.at, check: item }))
  return [...runs, ...checks].sort((a, b) => b.at - a.at).slice(0, 6)
})
const time = (at?: number) => (at ? new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')
const dateTime = (at?: number) => (at ? new Date(at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
</script>

<template>
  <div class="aim-card aim-card--glow aim-brief" data-testid="ai-manager-brief">
    <div class="aim-card__hd">
      <h3><Sun :size="20" /> {{ t('aiManager.brief.title') }}</h3>
      <span v-if="latest" class="aim-card__right">{{ dateTime(latest.finishedAt || latest.startedAt) }} · {{ t(latest.usedAi ? 'aiManager.brief.byAi' : 'aiManager.brief.byRule') }}</span>
    </div>
    <div class="aim-card__bd">
      <div class="aim-brief__top" :class="{ 'has-health': health }">
        <div class="aim-brief__main">
          <p v-if="state?.running" class="vg-muted aim-brief__wait"><Loader2 :size="14" class="vg-spin" /> {{ t('aiManager.running') }}</p>
          <template v-else-if="latest?.brief">
            <p class="aim-brief__text" data-testid="ai-manager-summary">{{ latest.brief.summary }}</p>
            <ul v-if="latest.brief.highlights.length" class="aim-brief__lines">
              <li v-for="(line, index) in latest.brief.highlights" :key="index"><span class="aim-tag" :class="TAG[line.tag] || 'aim-tag--blue'">{{ t(`aiManager.tag.${line.tag}`) }}</span><span>{{ line.text }}</span></li>
            </ul>
            <p v-if="latest.aiError" class="vg-muted aim-brief__note">{{ t('aiManager.brief.aiFailed', { error: latest.aiError }) }}</p>
          </template>
          <p v-else-if="latest?.status === 'failed'" class="aim-brief__error">{{ latest.error }}</p>
          <div v-else class="aim-brief__empty">
            <p class="vg-muted">{{ t('aiManager.brief.never') }}</p>
            <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="busy === 'run'" @click="run"><Play :size="14" /> {{ t('aiManager.runNow') }}</button>
          </div>
        </div>
        <div v-if="health" class="aim-brief__health aim-inset" data-testid="ai-manager-health">
          <div class="aim-ring">
            <svg viewBox="0 0 104 104" aria-hidden="true">
              <circle cx="52" cy="52" r="44" fill="none" class="aim-ring__track" stroke-width="9" />
              <circle cx="52" cy="52" r="44" fill="none" class="aim-ring__fill" stroke-width="9" stroke-linecap="round" :stroke-dasharray="RING" :stroke-dashoffset="RING * (1 - health.score / 100)" />
            </svg>
            <div><b class="vg-num">{{ health.score }}</b><small>{{ t('aiManager.health.title') }}</small></div>
          </div>
          <ul class="aim-brief__parts">
            <li v-for="part in health.parts" :key="part.key" :title="t(`aiManager.health.hint.${part.key}`)">
              <span>{{ t(`aiManager.health.${part.key}`) }}</span>
              <span class="aim-brief__bar"><i :class="{ 'is-low': part.score !== null && part.score < 60 }" :style="{ width: `${part.score ?? 0}%` }"></i></span>
              <span class="vg-num">{{ part.score ?? '—' }}</span>
            </li>
          </ul>
          <small v-if="healthDelta !== null" class="aim-brief__delta">{{ t('aiManager.health.vsLastWeek') }} <b :class="healthDelta >= 0 ? 'is-up' : 'is-down'">{{ healthDelta >= 0 ? '+' : '' }}{{ healthDelta }}</b></small>
        </div>
      </div>

      <h4 class="aim-brief__subhead"><Clock3 :size="17" /> {{ t('aiManager.timeline.title') }}<span v-if="settings.hourly && settings.enabled">{{ t('aiManager.timeline.free') }}</span></h4>
      <ol v-if="timeline.length" class="aim-brief__timeline">
        <li v-for="entry in timeline" :key="`${entry.kind}:${entry.at}`" :class="entry.kind === 'run' ? `is-${entry.run.status}` : entry.check.alerts ? 'is-alert' : 'is-check'">
          <time class="vg-num">{{ time(entry.at) }}</time>
          <span class="aim-brief__rail"><i></i></span>
          <div v-if="entry.kind === 'check'">
            <b>{{ t('aiManager.timeline.hourly') }}</b> · {{ entry.check.found ? t('aiManager.timeline.found', { found: entry.check.found, alerts: entry.check.alerts }) : t('aiManager.timeline.allGood') }}
          </div>
          <div v-else>
            <b>{{ t(`aiManager.timeline.${entry.run.trigger}`) }}</b> ·
            <template v-if="entry.run.status === 'running'">{{ t('aiManager.running') }}</template>
            <template v-else-if="entry.run.status === 'failed'">{{ t('aiManager.timeline.failed') }}</template>
            <template v-else>{{ t('aiManager.timeline.counts', entry.run.counts) }}</template>
            <small class="vg-muted">{{ t(entry.run.usedAi ? 'aiManager.brief.byAi' : 'aiManager.brief.byRule') }}</small>
            <small v-if="entry.run.adSync?.status === 'done'" class="vg-muted">{{ t('aiManager.timeline.synced', { day: entry.run.adSync.dataThrough || '—' }) }}</small>
            <small v-else-if="entry.run.adSync?.status === 'failed'" class="aim-brief__error">{{ t('aiManager.timeline.syncFailed', { error: entry.run.adSync.error }) }}</small>
          </div>
        </li>
      </ol>
      <p v-else class="vg-muted aim-brief__note">{{ settings.enabled ? t('aiManager.timeline.none', { hour: settings.hour }) : t('aiManager.timeline.off') }}</p>
      <svg class="aim-brief__art" viewBox="0 0 200 150" aria-hidden="true">
        <defs>
          <linearGradient id="aim-arrow" x1="0" x2="1" y1="1" y2="0"><stop offset="0" stop-color="currentColor" stop-opacity="0" /><stop offset=".55" stop-color="currentColor" stop-opacity=".55" /><stop offset="1" stop-color="currentColor" stop-opacity=".95" /></linearGradient>
          <filter id="aim-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="4" /></filter>
        </defs>
        <g opacity=".22" fill="currentColor"><rect x="70" y="92" width="14" height="40" rx="2" /><rect x="92" y="78" width="14" height="54" rx="2" /><rect x="114" y="86" width="14" height="46" rx="2" /><rect x="136" y="62" width="14" height="70" rx="2" /></g>
        <path d="M8 128 C60 126 90 110 118 86 S160 46 180 24" fill="none" stroke="url(#aim-arrow)" stroke-width="9" stroke-linecap="round" filter="url(#aim-glow)" />
        <path d="M8 128 C60 126 90 110 118 86 S160 46 180 24" fill="none" stroke="url(#aim-arrow)" stroke-width="5" stroke-linecap="round" />
        <path d="M160 18 L188 14 L184 42 Z" fill="currentColor" opacity=".9" />
      </svg>
    </div>
  </div>
</template>

<style scoped>
.aim-brief { overflow: hidden; }
.aim-brief .aim-card__bd { position: relative; }
.aim-brief__top { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; }
.aim-brief__top.has-health { grid-template-columns: minmax(0, 1fr) 176px; }
.aim-brief__text { margin: 0; font-size: 14.5px; line-height: 1.8; color: var(--theme-text); }
.aim-brief__lines { display: flex; flex-direction: column; gap: 9px; margin: 12px 0 0; padding: 0; list-style: none; }
.aim-brief__lines li { display: flex; align-items: flex-start; gap: 10px; font-size: 13.5px; line-height: 1.6; color: var(--theme-text-secondary); }
.aim-brief__wait { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; }
.aim-brief__note { margin: 6px 0 0; font-size: 12px; }
.aim-brief__error { margin: 0; color: var(--vg-red); font-size: 12.5px; }
.aim-brief__empty { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.aim-brief__empty p { margin: 0; font-size: 13px; }
.aim-brief__health { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 14px 12px; align-self: start; }
.aim-ring { position: relative; width: 104px; height: 104px; }
.aim-ring svg { width: 104px; height: 104px; transform: rotate(-90deg); }
.aim-ring__track { stroke: color-mix(in srgb, var(--theme-text) 8%, transparent); }
.aim-ring__fill { stroke: var(--vg-accent); filter: drop-shadow(0 0 6px color-mix(in srgb, var(--vg-accent) 70%, transparent)); transition: stroke-dashoffset .6s ease; }
.aim-ring > div { position: absolute; inset: 0; display: grid; place-content: center; text-align: center; }
.aim-ring b { font-size: 30px; font-weight: 800; line-height: 1; color: var(--theme-text); }
.aim-ring small { margin-top: 4px; font-size: 11.5px; color: var(--theme-text-muted); }
.aim-brief__parts { display: flex; flex-direction: column; gap: 6px; width: 100%; margin: 0; padding: 0; list-style: none; }
.aim-brief__parts li { display: grid; grid-template-columns: 52px minmax(0, 1fr) 22px; gap: 7px; align-items: center; font-size: 11.5px; color: var(--theme-text-muted); }
.aim-brief__parts li span:last-child { text-align: right; color: var(--theme-text-secondary); }
.aim-brief__bar { height: 5px; overflow: hidden; border-radius: 5px; background: color-mix(in srgb, var(--theme-text) 8%, transparent); }
.aim-brief__bar i { display: block; height: 100%; border-radius: 5px; background: var(--vg-accent); }
.aim-brief__bar i.is-low { background: var(--vg-amber, #f59e0b); }
.aim-brief__delta { font-size: 11.5px; color: var(--theme-text-muted); }
.aim-brief__subhead { position: relative; z-index: 1; display: flex; align-items: center; gap: 8px; margin: 18px 0 8px; font-size: 15px; font-weight: 800; color: var(--theme-text); }
.aim-brief__subhead svg { color: var(--vg-accent); }
.aim-brief__subhead span { margin-left: auto; font-size: 12px; font-weight: 400; color: var(--theme-text-muted); }
.aim-brief__timeline { position: relative; z-index: 1; display: flex; flex-direction: column; margin: 0; padding: 0 0 0 0; list-style: none; max-width: calc(100% - 150px); }
.aim-brief__timeline li { display: grid; grid-template-columns: 48px 18px minmax(0, 1fr); gap: 10px; padding: 5px 0; font-size: 13px; color: var(--theme-text-secondary); }
.aim-brief__timeline time { color: var(--theme-text-muted); }
.aim-brief__timeline b { color: var(--theme-text); font-weight: 600; }
.aim-brief__timeline small { display: block; font-size: 11.5px; }
.aim-brief__rail { position: relative; }
.aim-brief__rail::before { content: ''; position: absolute; left: 8px; top: 0; bottom: -10px; width: 1px; background: var(--theme-divider); }
.aim-brief__timeline li:last-child .aim-brief__rail::before { display: none; }
.aim-brief__rail i { position: absolute; top: 7px; left: 4px; width: 9px; height: 9px; border-radius: 50%; background: var(--vg-accent); box-shadow: 0 0 8px var(--vg-accent); }
.aim-brief__timeline li.is-failed .aim-brief__rail i { background: var(--vg-red); box-shadow: none; }
.aim-brief__timeline li.is-running .aim-brief__rail i, .aim-brief__timeline li.is-alert .aim-brief__rail i { background: var(--vg-amber, #f59e0b); box-shadow: none; }
.aim-brief__timeline li.is-check .aim-brief__rail i { background: var(--theme-border-control); box-shadow: none; }
.aim-brief__art { position: absolute; right: 14px; bottom: 10px; width: 170px; height: 128px; color: var(--vg-accent); pointer-events: none; }
@media (max-width: 760px) {
  .aim-brief__top.has-health { grid-template-columns: minmax(0, 1fr); }
  .aim-brief__timeline { max-width: none; }
  .aim-brief__art { display: none; }
}
</style>
