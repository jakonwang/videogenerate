<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, ListChecks, Loader2, Target, TrendingUp } from 'lucide-vue-next'
import type { AiManagerGoals } from '../../../../../shared/aiManager'
import { currencyTag, formatMoney, type useAiManager } from './useAiManager'

/** 目标：只填三个数字，其余可选 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state, busy, save } = props.manager

const form = reactive<AiManagerGoals>({ monthlyGmv: 0, monthlyProfit: 0, minMarginPct: 20, monthlyTaskCap: 60, direction: '' })
watch(() => state.value?.settings.goals, (goals) => { if (goals) Object.assign(form, goals) }, { immediate: true })
const dirty = computed(() => {
  const goals = state.value?.settings.goals
  return Boolean(goals && (['monthlyGmv', 'monthlyProfit', 'minMarginPct', 'monthlyTaskCap', 'direction'] as const).some((key) => String(goals[key]) !== String(form[key])))
})
const stats = computed(() => state.value?.stats)
const cur = computed(() => state.value?.stats.currency || '')
const money = (value: number) => formatMoney(value, cur.value)
const goalPercent = computed(() => (form.monthlyGmv > 0 ? Math.min(100, Math.round(((stats.value?.adGmv || 0) / form.monthlyGmv) * 100)) : 0))
const elapsed = computed(() => Math.round((stats.value?.monthElapsed || 0) * 100))
const ahead = computed(() => goalPercent.value >= elapsed.value)
const plan = computed(() => state.value?.stats.plan || null)
const profit = computed(() => state.value?.stats.profit || null)
const statusTone: Record<string, string> = { ahead: 'vg-pill--green', on_track: 'vg-pill--accent', behind: 'vg-pill--amber', no_data: '' }
const submit = () => save({ goals: { ...form, monthlyGmv: Number(form.monthlyGmv) || 0, monthlyProfit: Number(form.monthlyProfit) || 0, minMarginPct: Number(form.minMarginPct) || 0, monthlyTaskCap: Number(form.monthlyTaskCap) || 0 } })
</script>

<template>
  <section class="aim-goals" data-testid="ai-manager-goals">
    <form class="vg-card aim-goals__card" @submit.prevent="submit">
      <h3><Target :size="16" /> {{ t('aiManager.goals.title') }}</h3>
      <label class="vg-field">
        <span class="vg-field__label">{{ t('aiManager.goals.gmv') }}{{ currencyTag(cur) }}</span>
        <input id="aim-goal-gmv" v-model.number="form.monthlyGmv" class="vg-input" type="number" min="0" step="100" inputmode="numeric" data-testid="ai-manager-goal-gmv" />
        <span class="vg-field__hint">{{ t('aiManager.goals.gmvHint') }}</span>
      </label>
      <label class="vg-field">
        <span class="vg-field__label">{{ t('aiManager.goals.profit') }}{{ currencyTag(cur) }} <small class="vg-muted">{{ t('aiManager.goals.optional') }}</small></span>
        <input id="aim-goal-profit" v-model.number="form.monthlyProfit" class="vg-input" type="number" min="0" step="100" inputmode="numeric" data-testid="ai-manager-goal-profit" />
        <span class="vg-field__hint">{{ t('aiManager.goals.profitHint') }}</span>
      </label>
      <label class="vg-field">
        <span class="vg-field__label">{{ t('aiManager.goals.margin') }}</span>
        <span class="aim-goals__unit"><input id="aim-goal-margin" v-model.number="form.minMarginPct" class="vg-input" type="number" min="0" max="90" inputmode="numeric" /><b>%</b></span>
        <span class="vg-field__hint">{{ t('aiManager.goals.marginHint') }}</span>
      </label>
      <label class="vg-field">
        <span class="vg-field__label">{{ t('aiManager.goals.tasks') }}</span>
        <span class="aim-goals__unit"><input id="aim-goal-tasks" v-model.number="form.monthlyTaskCap" class="vg-input" type="number" min="0" max="1000" inputmode="numeric" /><b>{{ t('aiManager.goals.tasksUnit') }}</b></span>
        <span class="vg-field__hint">{{ t('aiManager.goals.tasksHint') }}</span>
      </label>
      <label class="vg-field">
        <span class="vg-field__label">{{ t('aiManager.goals.direction') }} <small class="vg-muted">{{ t('aiManager.goals.optional') }}</small></span>
        <textarea id="aim-goal-direction" v-model="form.direction" class="vg-textarea" rows="3" maxlength="300" :placeholder="t('aiManager.goals.directionPlaceholder')"></textarea>
      </label>
      <div class="aim-goals__actions">
        <button type="submit" class="vg-btn vg-btn--primary" :disabled="!dirty || busy === 'settings'" data-testid="ai-manager-goal-save">
          <Loader2 v-if="busy === 'settings'" :size="14" class="vg-spin" /><Check v-else :size="14" /> {{ t('aiManager.goals.save') }}
        </button>
      </div>
    </form>

    <div class="vg-card aim-goals__card">
      <h3><TrendingUp :size="16" /> {{ t('aiManager.goals.progress') }}</h3>
      <template v-if="form.monthlyGmv > 0 && stats">
        <div class="aim-goals__row"><span>{{ t('aiManager.stats.gmv') }}</span><b class="vg-num">{{ money(stats.adGmv) }} / {{ money(form.monthlyGmv) }}</b></div>
        <div class="vg-progress"><span class="vg-progress__bar"><span class="vg-progress__fill" :style="{ width: `${goalPercent}%` }"></span></span></div>
        <p class="aim-goals__pace" :class="ahead ? 'is-ahead' : 'is-behind'">{{ t(ahead ? 'aiManager.goals.ahead' : 'aiManager.goals.behind', { progress: goalPercent, elapsed }) }}</p>
      </template>
      <p v-else class="vg-muted aim-goals__note">{{ t('aiManager.goals.noGoal') }}</p>
      <div v-if="stats" class="aim-goals__row"><span>{{ t('aiManager.stats.tasks') }}</span><b class="vg-num">{{ stats.tasksThisMonth }} / {{ form.monthlyTaskCap }}</b></div>
      <p class="vg-notice aim-goals__note">{{ t('aiManager.goals.howUsed') }}</p>
    </div>

    <div class="vg-card aim-goals__card aim-goals__plan" data-testid="ai-manager-plan">
      <h3><ListChecks :size="16" /> {{ t('aiManager.plan.title') }} <span v-if="plan" class="vg-pill" :class="statusTone[plan.status]">{{ t(`aiManager.plan.status.${plan.status}`) }}</span></h3>
      <template v-if="plan && plan.status !== 'no_data'">
        <p class="vg-muted aim-goals__note">{{ t(plan.basis === 'profit' ? 'aiManager.plan.introProfit' : 'aiManager.plan.introGmv', { days: plan.daysLeft, done: money(plan.done), goal: money(plan.goal) }) }}</p>
        <table class="aim-goals__table vg-num">
          <thead><tr><th></th><th>{{ t('aiManager.plan.need') }}</th><th>{{ t('aiManager.plan.now') }}</th></tr></thead>
          <tbody>
            <tr v-if="plan.basis === 'profit'"><td>{{ t('aiManager.plan.dailyProfit') }}</td><td>{{ money(plan.dailyProfitNeeded) }}</td><td :class="{ 'is-low': plan.dailyProfitNow < plan.dailyProfitNeeded }">{{ money(plan.dailyProfitNow) }}</td></tr>
            <tr><td>{{ t('aiManager.plan.dailyGmv') }}</td><td>{{ money(plan.dailyGmvNeeded) }}</td><td :class="{ 'is-low': plan.dailyGmvNow < plan.dailyGmvNeeded }">{{ money(plan.dailyGmvNow) }}</td></tr>
            <tr><td>{{ t('aiManager.plan.dailySpend', { roi: plan.roi || '—' }) }}</td><td>{{ money(plan.dailySpendNeeded) }}</td><td>{{ money(plan.dailySpendNow) }}</td></tr>
            <tr><td>{{ t('aiManager.plan.dailyCreatives') }}</td><td>{{ plan.dailyCreativesNeeded }}</td><td :class="{ 'is-low': plan.dailyCreativesNow < plan.dailyCreativesNeeded }">{{ plan.dailyCreativesNow }}</td></tr>
          </tbody>
        </table>
        <p class="aim-goals__pace" :class="plan.status === 'behind' ? 'is-behind' : 'is-ahead'">{{ t(`aiManager.plan.advice.${plan.status}`, { gap: Math.abs(plan.gapPct) }) }}</p>
      </template>
      <p v-else-if="plan" class="vg-muted aim-goals__note">{{ t('aiManager.plan.noData') }}</p>
      <p v-else class="vg-muted aim-goals__note">{{ t('aiManager.plan.noGoal') }}</p>
      <template v-if="profit?.missingCost.length">
        <h4 class="aim-goals__sub">{{ t('aiManager.plan.missingCost') }}</h4>
        <ul class="aim-goals__missing">
          <li v-for="item in profit.missingCost" :key="item.productId"><span>{{ item.name }}</span><b class="vg-num">{{ money(item.cost) }}</b></li>
        </ul>
        <small class="vg-muted">{{ t('aiManager.plan.missingCostHint') }}</small>
      </template>
    </div>
  </section>
</template>

<style scoped>
.aim-goals { display: grid; grid-template-columns: minmax(0, 1fr) minmax(300px, .9fr); gap: 14px; align-items: start; }
.aim-goals__card { display: flex; flex-direction: column; gap: 14px; padding: 16px 18px; }
.aim-goals__card h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14px; font-weight: 700; color: var(--theme-text); }
.aim-goals__card h3 svg { color: var(--vg-accent); }
.aim-goals__unit { display: flex; align-items: center; gap: 8px; }
.aim-goals__unit .vg-input { max-width: 160px; }
.aim-goals__unit b { font-weight: 500; color: var(--theme-text-muted); font-size: 12.5px; }
.aim-goals__actions { display: flex; }
.aim-goals__row { display: flex; justify-content: space-between; gap: 10px; font-size: 12.5px; color: var(--theme-text-secondary); }
.aim-goals__row b { color: var(--theme-text); }
.aim-goals__pace { margin: 0; font-size: 12.5px; }
.aim-goals__pace.is-ahead { color: var(--vg-green); }
.aim-goals__pace.is-behind { color: var(--vg-amber, #f59e0b); }
.aim-goals__note { margin: 0; font-size: 12px; }
.aim-goals__plan { grid-column: 1 / -1; }
.aim-goals__table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.aim-goals__table th { text-align: left; padding: 6px 8px; color: var(--theme-text-muted); font-weight: 500; border-bottom: 1px solid var(--theme-divider); }
.aim-goals__table td { padding: 7px 8px; border-bottom: 1px solid var(--theme-divider); color: var(--theme-text-secondary); }
.aim-goals__table td:first-child { color: var(--theme-text); }
.aim-goals__table td.is-low { color: var(--vg-amber, #f59e0b); font-weight: 600; }
.aim-goals__sub { margin: 4px 0 0; font-size: 12.5px; color: var(--theme-text); }
.aim-goals__missing { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; font-size: 12.5px; }
.aim-goals__missing li { display: flex; justify-content: space-between; gap: 10px; color: var(--theme-text-secondary); }
@media (max-width: 1000px) { .aim-goals { grid-template-columns: minmax(0, 1fr); } }
</style>
