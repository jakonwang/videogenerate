<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { BarChart3, Clock, Layers, TrendingUp } from 'lucide-vue-next'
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
      <div class="aim-kpi__body">
        <span class="aim-kpi__lb"><TrendingUp :size="20" class="aim-kpi__ic" />{{ t('aiManager.stats.gmv') }}{{ currencyTag(stats.currency) }}</span>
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
    </div>

    <div class="aim-kpi aim-kpi--violet" data-testid="ai-manager-profit">
      <div v-if="stats.profit" class="aim-kpi__body">
        <span class="aim-kpi__lb"><BarChart3 :size="20" class="aim-kpi__ic" />{{ t(stats.profit.window === 'month' ? 'aiManager.stats.profit' : 'aiManager.stats.profitRecent') }}{{ currencyTag(stats.currency) }}</span>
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
        <span class="aim-kpi__lb"><BarChart3 :size="20" class="aim-kpi__ic" />{{ t('aiManager.stats.roi') }}</span>
        <span class="aim-kpi__v vg-num">{{ roi ? roi.toFixed(2) : '—' }}</span>
        <span class="aim-kpi__sub">{{ stats.profitStale ? `${t('aiManager.stats.profit')} · ${t('aiManager.creators.effect.unknown')}` : t('aiManager.kpi.noCost') }}</span>
      </div>
    </div>

    <div class="aim-kpi aim-kpi--blue">
      <div class="aim-kpi__body">
        <span class="aim-kpi__lb"><Layers :size="20" class="aim-kpi__ic" />{{ t('aiManager.stats.tasks') }}</span>
        <span class="aim-kpi__v vg-num">{{ stats.tasksThisMonth }}<small>/ {{ settings.goals.monthlyTaskCap }}</small></span>
        <span class="aim-bar"><i :style="{ width: `${taskPct}%` }"></i></span>
        <span class="aim-kpi__sub">{{ t('aiManager.kpi.done', { count: insights?.doneThisMonth ?? 0 }) }}<template v-if="hours"> · {{ t('aiManager.kpi.saved', { hours }) }}</template></span>
      </div>
    </div>

    <div class="aim-kpi aim-kpi--gold">
      <div class="aim-kpi__body">
        <span class="aim-kpi__lb"><Clock :size="20" class="aim-kpi__ic" />{{ t('aiManager.stats.pending') }}</span>
        <span class="aim-kpi__v vg-num">{{ pendingOnly.length }}<small>{{ t('aiManager.card.items') }}</small></span>
        <span class="aim-kpi__sub is-warn"><Clock :size="14" />{{ t('aiManager.stats.expire') }}</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* 统计卡：全系统统一规范（变量见 design-system/theme-flat.css 的 --stat-*） */
.aim-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
.aim-kpi { --tone: var(--stat-c-green); position: relative; display: flex; flex-direction: column; min-width: 0; padding: 18px 20px; border: 1px solid var(--stat-border); border-radius: 12px; background: var(--stat-bg); box-shadow: var(--stat-shadow); }
.aim-kpi--green { --tone: var(--stat-c-green); }
.aim-kpi--violet { --tone: var(--stat-c-violet); }
.aim-kpi--blue { --tone: var(--stat-c-blue); }
.aim-kpi--gold { --tone: var(--stat-c-amber); }
.aim-kpi__ic { flex: none; color: var(--tone); }
.aim-kpi__body { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.aim-kpi__lb { display: flex; align-items: center; gap: 10px; padding-right: 64px; font-size: 14px; font-weight: 500; color: var(--stat-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.aim-kpi__v { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 6px; font-size: clamp(24px, 2vw, 32px); font-weight: 650; line-height: 1.2; color: var(--stat-text); white-space: nowrap; }
.aim-kpi__v.is-down { color: var(--stat-down); }
.aim-kpi__v small { font-size: 16px; font-weight: 500; color: var(--stat-muted); }
.aim-kpi .aim-bar { max-width: 220px; height: 6px; margin: 2px 0; background: var(--stat-track); }
.aim-kpi .aim-bar > i { background: var(--tone); }
.aim-kpi__sub { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; font-size: 13px; line-height: 1.5; color: var(--stat-muted); }
.aim-kpi__sub.is-warn { color: var(--stat-warn); }
.aim-kpi__sub .vg-link { margin-left: 4px; font-size: 13px; }
.aim-kpi__chg { position: absolute; top: 18px; right: 20px; text-align: right; font-size: 13px; font-weight: 650; }
.aim-kpi__chg.is-up { color: var(--stat-up); }
.aim-kpi__chg.is-down { color: var(--stat-down); }
.aim-kpi__sub .is-up { color: var(--stat-up); }
.aim-kpi__sub .is-down { color: var(--stat-down); }
.aim-kpi__chg small { display: block; font-size: 12px; font-weight: 400; color: var(--stat-muted); }
@media (max-width: 1200px) { .aim-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 560px) { .aim-kpis { grid-template-columns: minmax(0, 1fr); } }
</style>
