<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { BarChart3, CheckCheck, Layers, TrendingUp } from 'lucide-vue-next'
import { adDataNote, currencyTag, formatMoney, recentLabel, sparkPoints, type useAiManager } from './useAiManager'

/** 总览顶上四张彩色数据卡：GMV（绿）、利润（紫）、生成任务（蓝）、等批准（金） */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const router = useRouter()
const { state, pendingOnly } = props.manager

const settings = computed(() => state.value!.settings)
const stats = computed(() => state.value!.stats)
const insights = computed(() => state.value?.insights)
const pct = (done: number, goal: number) => (goal > 0 ? Math.min(100, Math.round((done / goal) * 100)) : 0)
const elapsed = computed(() => Math.round(stats.value.monthElapsed * 100))
const gmvPct = computed(() => pct(stats.value.adGmv, settings.value.goals.monthlyGmv))
const profitPct = computed(() => pct(Math.max(0, stats.value.profit?.value || 0), settings.value.goals.monthlyProfit))
const taskPct = computed(() => pct(stats.value.tasksThisMonth, settings.value.goals.monthlyTaskCap))
const dataNote = computed(() => adDataNote(t, stats.value))
const recent = computed(() => recentLabel(t, stats.value))
/** 近 7 天每天的成交（各商品加总），画在 GMV 卡底部 */
const trend = computed(() => {
  const products = insights.value?.products || []
  if (!products.length) return []
  return products[0]!.trend.map((_, index) => products.reduce((sum, item) => sum + (item.trend[index] || 0), 0))
})
const trendChange = computed(() => {
  const list = trend.value
  // 有店没在同步 / 数据停了：前几天有它们、后几天没有，比出来是假的下滑，不显示
  if (list.length < 7 || stats.value.adIssue) return null
  const head = list.slice(0, 3).reduce((a, b) => a + b, 0)
  const tail = list.slice(-3).reduce((a, b) => a + b, 0)
  return head > 0 ? Math.round(((tail - head) / head) * 100) : null
})
const profitGap = computed(() => (stats.value.plan?.basis === 'profit' ? stats.value.plan : null))
const roi = computed(() => (recent.value ? recent.value.roi : stats.value.roi))
const hours = computed(() => Math.round(((insights.value?.savedMinutes || 0) / 60) * 10) / 10)
</script>

<template>
  <section class="aim-kpis" data-testid="ai-manager-kpis">
    <div class="aim-kpi aim-kpi--green">
      <span class="aim-kpi__ic"><TrendingUp :size="24" /></span>
      <div class="aim-kpi__body">
        <span class="aim-kpi__lb">{{ t('aiManager.stats.gmv') }}{{ currencyTag(stats.currency) }}</span>
        <span class="aim-kpi__v vg-num">{{ formatMoney(stats.adGmv) }}<small v-if="settings.goals.monthlyGmv">/ {{ formatMoney(settings.goals.monthlyGmv) }}</small></span>
        <span v-if="settings.goals.monthlyGmv" class="aim-bar"><i :style="{ width: `${gmvPct}%` }"></i><u :style="{ left: `${elapsed}%` }"></u></span>
        <span class="aim-kpi__sub" :class="{ 'is-warn': dataNote?.warn }" data-testid="ai-manager-data-note">
          <template v-if="settings.goals.monthlyGmv">{{ t('aiManager.kpi.reached', { pct: gmvPct }) }} · </template>
          <template v-if="dataNote">{{ dataNote.text }}</template>
          <button v-if="dataNote?.warn" type="button" class="vg-link" @click="router.push('/plugins/tiktok-gmv-max-optimizer')">{{ t('aiManager.stats.sync') }}</button>
          <button v-else-if="!settings.goals.monthlyGmv" type="button" class="vg-link" @click="router.replace({ query: { tab: 'goals' } })">{{ t('aiManager.card.setGoal') }}</button>
        </span>
      </div>
      <span v-if="trendChange !== null" class="aim-kpi__chg" :class="trendChange >= 0 ? 'is-up' : 'is-down'">{{ trendChange >= 0 ? '↑ +' : '↓ ' }}{{ trendChange }}%<small>{{ t('aiManager.kpi.vs3d') }}</small></span>
      <svg v-if="trend.length > 1" class="aim-kpi__deco" viewBox="0 0 200 60" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="aim-kpi-g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".32" /><stop offset="1" stop-color="currentColor" stop-opacity="0" /></linearGradient></defs>
        <polygon :points="`0,60 ${sparkPoints(trend, 200, 56)} 200,60`" fill="url(#aim-kpi-g)" />
        <polyline :points="sparkPoints(trend, 200, 56)" fill="none" stroke="currentColor" stroke-width="2" />
      </svg>
    </div>

    <div class="aim-kpi aim-kpi--violet" data-testid="ai-manager-profit">
      <span class="aim-kpi__ic"><BarChart3 :size="24" /></span>
      <div v-if="stats.profit" class="aim-kpi__body">
        <span class="aim-kpi__lb">{{ t(stats.profit.window === 'month' ? 'aiManager.stats.profit' : 'aiManager.stats.profitRecent') }}{{ currencyTag(stats.currency) }}</span>
        <span class="aim-kpi__v vg-num" :class="{ 'is-down': stats.profit.value < 0 }">{{ formatMoney(stats.profit.value) }}<small v-if="settings.goals.monthlyProfit">/ {{ formatMoney(settings.goals.monthlyProfit) }}</small></span>
        <span v-if="settings.goals.monthlyProfit" class="aim-bar"><i :style="{ width: `${profitPct}%` }"></i><u :style="{ left: `${elapsed}%` }"></u></span>
        <span class="aim-kpi__sub">
          ROI {{ roi ? roi.toFixed(2) : '—' }}
          <template v-if="profitGap && profitGap.status === 'behind'"> · <span class="is-down">{{ t('aiManager.kpi.behind', { pct: profitGap.gapPct }) }}</span></template>
          <template v-else-if="profitGap && profitGap.status === 'ahead'"> · <span class="is-up">{{ t('aiManager.kpi.ahead') }}</span></template>
          · {{ t('aiManager.stats.coverage', { pct: Math.round(stats.profit.coverage * 100) }) }}
        </span>
      </div>
      <div v-else class="aim-kpi__body">
        <span class="aim-kpi__lb">{{ t('aiManager.stats.roi') }}</span>
        <span class="aim-kpi__v vg-num">{{ roi ? roi.toFixed(2) : '—' }}</span>
        <span class="aim-kpi__sub">{{ t('aiManager.kpi.noCost') }}</span>
      </div>
      <svg class="aim-kpi__deco aim-kpi__deco--bars" viewBox="0 0 130 80" aria-hidden="true"><g fill="currentColor"><rect x="10" y="50" width="14" height="30" rx="3" opacity=".3" /><rect x="32" y="38" width="14" height="42" rx="3" opacity=".4" /><rect x="54" y="44" width="14" height="36" rx="3" opacity=".35" /><rect x="76" y="24" width="14" height="56" rx="3" opacity=".5" /><rect x="98" y="10" width="14" height="70" rx="3" opacity=".65" /></g></svg>
    </div>

    <div class="aim-kpi aim-kpi--blue">
      <span class="aim-kpi__ic"><Layers :size="24" /></span>
      <div class="aim-kpi__body">
        <span class="aim-kpi__lb">{{ t('aiManager.stats.tasks') }}</span>
        <span class="aim-kpi__v vg-num">{{ stats.tasksThisMonth }}<small>/ {{ settings.goals.monthlyTaskCap }}</small></span>
        <span class="aim-bar"><i :style="{ width: `${taskPct}%` }"></i></span>
        <span class="aim-kpi__sub">{{ t('aiManager.kpi.done', { count: insights?.doneThisMonth ?? 0 }) }}<template v-if="hours"> · {{ t('aiManager.kpi.saved', { hours }) }}</template></span>
      </div>
      <svg class="aim-kpi__deco aim-kpi__deco--layers" viewBox="0 0 120 80" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2"><path d="M60 20 100 38 60 56 20 38z" /><path d="M20 50 60 68 100 50" /></g></svg>
    </div>

    <div class="aim-kpi aim-kpi--gold">
      <span class="aim-kpi__ic"><CheckCheck :size="24" /></span>
      <div class="aim-kpi__body">
        <span class="aim-kpi__lb">{{ t('aiManager.stats.pending') }}</span>
        <span class="aim-kpi__v vg-num">{{ pendingOnly.length }}<small>{{ t('aiManager.card.items') }}</small></span>
        <span class="aim-kpi__sub">{{ t('aiManager.stats.expire') }}</span>
      </div>
      <svg class="aim-kpi__deco aim-kpi__deco--hills" viewBox="0 0 140 80" preserveAspectRatio="none" aria-hidden="true"><g fill="currentColor"><path d="M0 80 L30 50 L55 62 L85 30 L110 44 L140 18 L140 80Z" opacity=".22" /><path d="M40 80 L70 58 L95 66 L140 40 L140 80Z" opacity=".32" /></g></svg>
    </div>
  </section>
</template>

<style scoped>
.aim-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; }
.aim-kpi { --tone: var(--vg-accent); position: relative; overflow: hidden; display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 14px; align-items: start; min-height: 118px; padding: 18px 18px 16px; border: 1px solid color-mix(in srgb, var(--tone) 40%, transparent); border-radius: 16px; background: linear-gradient(135deg, color-mix(in srgb, var(--tone) 26%, var(--theme-panel)), color-mix(in srgb, var(--tone) 6%, var(--theme-panel)) 60%); }
.aim-kpi--green { --tone: var(--vg-accent); box-shadow: 0 0 30px -12px color-mix(in srgb, var(--vg-accent) 50%, transparent); border-color: color-mix(in srgb, var(--vg-accent) 55%, transparent); }
.aim-kpi--violet { --tone: #8b5cf6; }
.aim-kpi--blue { --tone: #3b82f6; }
.aim-kpi--gold { --tone: #eab308; }
.aim-kpi__ic { display: grid; place-items: center; width: 52px; height: 52px; border-radius: 50%; color: #fff; background: linear-gradient(145deg, color-mix(in srgb, var(--tone) 90%, #fff), color-mix(in srgb, var(--tone) 75%, #000)); box-shadow: 0 6px 18px -6px color-mix(in srgb, var(--tone) 70%, transparent); }
.aim-kpi__body { position: relative; z-index: 1; display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.aim-kpi__lb { font-size: 13px; color: var(--theme-text-secondary); }
.aim-kpi__v { display: flex; align-items: baseline; gap: 6px; font-size: 24px; font-weight: 800; line-height: 1.15; color: var(--theme-text); white-space: nowrap; }
.aim-kpi__v small { font-size: 12.5px; font-weight: 500; color: var(--theme-text-secondary); }
.aim-kpi .aim-bar { max-width: 240px; margin: 3px 0 2px; }
.aim-kpi--violet .aim-bar > i { background: #a78bfa; }
.aim-kpi--blue .aim-bar > i { background: #38bdf8; }
.aim-kpi__sub { font-size: 12px; line-height: 1.5; color: var(--theme-text-secondary); }
.aim-kpi__sub.is-warn { color: var(--vg-amber, #f59e0b); }
.aim-kpi__sub .vg-link { margin-left: 4px; font-size: 12px; }
.aim-kpi__chg { position: absolute; z-index: 1; top: 16px; right: 16px; text-align: right; font-size: 13px; font-weight: 700; }
.aim-kpi__chg small { display: block; font-size: 11.5px; font-weight: 400; color: var(--theme-text-secondary); }
.aim-kpi__deco { position: absolute; right: 0; bottom: 0; width: 58%; height: 44px; color: color-mix(in srgb, var(--tone) 80%, #fff); pointer-events: none; opacity: .4; }
.aim-kpi__deco--bars { width: 120px; height: 74px; color: #a78bfa; opacity: .5; }
.aim-kpi__deco--layers { width: 110px; height: 74px; color: #60a5fa; opacity: .35; }
.aim-kpi__deco--hills { width: 140px; height: 74px; color: #fbbf24; opacity: .55; }
@media (max-width: 1200px) { .aim-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 560px) { .aim-kpis { grid-template-columns: minmax(0, 1fr); } }
</style>
