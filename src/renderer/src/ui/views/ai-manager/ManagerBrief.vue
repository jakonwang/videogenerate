<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { vNeed } from '@/lib/teamNeed'
import { ChevronDown, Loader2, Play, Sun } from 'lucide-vue-next'
import ManagerDigest from './ManagerDigest.vue'
import type { useAiManager } from './useAiManager'

/** 今日简报：店铺健康分 + 店长的话 + 今天做了什么；要点和今天的运行点开看 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state, busy, run } = props.manager

/** 要点和今天的运行默认收起 */
const more = ref(false)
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
  <div class="aim-card aim-brief" data-testid="ai-manager-brief">
    <div class="aim-card__hd">
      <h3><Sun :size="20" /> {{ t('aiManager.brief.title') }}</h3>
      <span v-if="latest" class="aim-card__right">{{ dateTime(latest.finishedAt || latest.startedAt) }} · {{ t(latest.brief?.by === 'claude' ? 'aiManager.brief.byClaude' : latest.usedAi ? 'aiManager.brief.byAi' : 'aiManager.brief.byRule') }}</span>
    </div>
    <div class="aim-card__bd">
      <div v-if="health" class="aim-brief__health" data-testid="ai-manager-health">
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
      </div>
      <small v-if="healthDelta !== null" class="aim-brief__delta">{{ t('aiManager.health.vsLastWeek') }} <b :class="healthDelta >= 0 ? 'is-up' : 'is-down'">{{ healthDelta >= 0 ? '+' : '' }}{{ healthDelta }}</b></small>
      <p v-if="state?.running" class="vg-muted aim-brief__wait"><Loader2 :size="14" class="vg-spin" /> {{ t('aiManager.running') }}</p>
      <p v-else-if="latest?.brief" class="aim-brief__text" :class="{ 'is-open': more }" data-testid="ai-manager-summary">{{ latest.brief.summary }}</p>
      <p v-else-if="latest?.status === 'failed'" class="aim-brief__error">{{ latest.error }}</p>
      <div v-else class="aim-brief__empty">
        <p class="vg-muted">{{ t('aiManager.brief.never') }}</p>
        <button type="button" class="vg-btn vg-btn--sm" :disabled="busy === 'run'" v-need="'contentHub.aiManagerRun'" @click="run"><Play :size="14" /> {{ t('aiManager.runNow') }}</button>
      </div>
      <ManagerDigest :manager="manager" />
      <template v-if="more">
        <ul v-if="!state?.running && latest?.brief?.highlights.length" class="aim-brief__lines">
          <li v-for="(line, index) in latest.brief.highlights" :key="index"><span class="aim-tag" :class="TAG[line.tag] || 'aim-tag--blue'">{{ t(`aiManager.tag.${line.tag}`) }}</span><span>{{ line.text }}</span></li>
        </ul>
        <p v-if="latest?.aiError" class="vg-muted aim-brief__note">{{ t('aiManager.brief.aiFailed', { error: latest.aiError }) }}</p>
        <p v-if="settings.hourly && settings.enabled" class="vg-muted aim-brief__note">{{ t('aiManager.timeline.free') }}</p>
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
      </template>
      <button type="button" class="vg-link aim-brief__more" :aria-expanded="more" data-testid="ai-manager-brief-more" @click="more = !more">{{ more ? t('ai.home.briefCollapse') : t('aiManager.timeline.title') }} <ChevronDown :size="13" :class="{ 'is-open': more }" /></button>
    </div>
  </div>
</template>

<style scoped>
.aim-brief .aim-card__hd { min-height: 56px; padding: 10px 16px; flex-wrap: nowrap; }
.aim-brief .aim-card__hd h3 { flex: none; font-size: 15px; }
.aim-brief .aim-card__right { overflow: hidden; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.aim-brief .aim-card__bd { gap: 10px; padding: 2px 16px 14px; }
.aim-brief__health { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 16px; align-items: center; }
.aim-ring { position: relative; width: 96px; height: 96px; }
.aim-ring svg { width: 100%; height: 100%; transform: rotate(-90deg); }
.aim-ring__track { stroke: var(--km-raised); }
.aim-ring__fill { stroke: var(--km-brand); transition: stroke-dashoffset .6s ease; }
.aim-ring > div { position: absolute; inset: 0; display: grid; place-content: center; text-align: center; }
.aim-ring b { color: var(--km-text); font-size: 26px; font-weight: 600; line-height: 1; }
.aim-ring small { margin-top: 4px; color: var(--km-muted); font-size: 12px; }
.aim-brief__parts { display: flex; flex-direction: column; gap: 4px; min-width: 0; margin: 0; padding: 0; list-style: none; }
.aim-brief__parts li { display: grid; grid-template-columns: minmax(52px, auto) minmax(0, 1fr) 24px; gap: 10px; align-items: center; color: var(--km-muted); font-size: 12px; line-height: 18px; }
.aim-brief__parts li span:last-child { color: var(--km-text); text-align: right; }
.aim-brief__bar { height: 4px; overflow: hidden; border-radius: 4px; background: var(--km-raised); }
.aim-brief__bar i { display: block; height: 100%; border-radius: 4px; background: var(--km-brand); }
.aim-brief__bar i.is-low { background: var(--km-warning); }
.aim-brief__delta { color: var(--km-muted); font-size: 12px; }
.aim-brief__text { display: -webkit-box; margin: 0; overflow: hidden; color: var(--km-text); font-size: 13px; line-height: 20px; -webkit-box-orient: vertical; -webkit-line-clamp: 3; }
.aim-brief__text.is-open { display: block; }
.aim-brief__lines { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
.aim-brief__lines li { display: flex; align-items: flex-start; gap: 8px; color: var(--km-body); font-size: 13px; line-height: 22px; }
.aim-brief__wait { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 13px; }
.aim-brief__note { margin: 0; font-size: 12px; }
.aim-brief__error { margin: 0; color: var(--km-danger); font-size: 13px; }
.aim-brief__empty { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
.aim-brief__empty p { margin: 0; font-size: 13px; }
.aim-brief__more { display: inline-flex; align-items: center; align-self: flex-start; gap: 3px; margin-top: auto; font-size: 13px; }
.aim-brief__more .is-open { transform: rotate(180deg); }
.aim-brief__timeline { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.aim-brief__timeline li { display: grid; grid-template-columns: 40px 14px minmax(0, 1fr); gap: 8px; padding: 4px 0; color: var(--km-body); font-size: 13px; line-height: 20px; }
.aim-brief__timeline time { color: var(--km-muted); }
.aim-brief__timeline b { color: var(--km-text); font-weight: 600; }
.aim-brief__timeline small { display: block; font-size: 12px; }
.aim-brief__rail { position: relative; }
.aim-brief__rail::before { content: ''; position: absolute; top: 10px; bottom: -14px; left: 6px; width: 1px; background: var(--km-line); }
.aim-brief__timeline li:last-child .aim-brief__rail::before { display: none; }
.aim-brief__rail i { position: absolute; top: 6px; left: 3px; width: 7px; height: 7px; border-radius: 50%; background: var(--km-brand); }
.aim-brief__timeline li.is-failed .aim-brief__rail i { background: var(--km-danger); }
.aim-brief__timeline li:is(.is-running, .is-alert) .aim-brief__rail i { background: var(--km-warning); }
.aim-brief__timeline li.is-check .aim-brief__rail i { background: var(--km-control); }
</style>
