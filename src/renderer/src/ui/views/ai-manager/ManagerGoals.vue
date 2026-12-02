<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Loader2, Target, TrendingUp } from 'lucide-vue-next'
import type { AiManagerGoals } from '../../../../../shared/aiManager'
import { formatMoney, type useAiManager } from './useAiManager'

/** 目标：只填三个数字，其余可选 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state, busy, save } = props.manager

const form = reactive<AiManagerGoals>({ monthlyGmv: 0, minMarginPct: 20, monthlyTaskCap: 60, direction: '' })
watch(() => state.value?.settings.goals, (goals) => { if (goals) Object.assign(form, goals) }, { immediate: true })
const dirty = computed(() => {
  const goals = state.value?.settings.goals
  return Boolean(goals && (['monthlyGmv', 'minMarginPct', 'monthlyTaskCap', 'direction'] as const).some((key) => String(goals[key]) !== String(form[key])))
})
const stats = computed(() => state.value?.stats)
const goalPercent = computed(() => (form.monthlyGmv > 0 ? Math.min(100, Math.round(((stats.value?.adGmv || 0) / form.monthlyGmv) * 100)) : 0))
const elapsed = computed(() => Math.round((stats.value?.monthElapsed || 0) * 100))
const ahead = computed(() => goalPercent.value >= elapsed.value)
const submit = () => save({ goals: { ...form, monthlyGmv: Number(form.monthlyGmv) || 0, minMarginPct: Number(form.minMarginPct) || 0, monthlyTaskCap: Number(form.monthlyTaskCap) || 0 } })
</script>

<template>
  <section class="aim-goals" data-testid="ai-manager-goals">
    <form class="vg-card aim-goals__card" @submit.prevent="submit">
      <h3><Target :size="16" /> {{ t('aiManager.goals.title') }}</h3>
      <label class="vg-field">
        <span class="vg-field__label">{{ t('aiManager.goals.gmv') }}</span>
        <input id="aim-goal-gmv" v-model.number="form.monthlyGmv" class="vg-input" type="number" min="0" step="100" inputmode="numeric" data-testid="ai-manager-goal-gmv" />
        <span class="vg-field__hint">{{ t('aiManager.goals.gmvHint') }}</span>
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
        <div class="aim-goals__row"><span>{{ t('aiManager.stats.gmv') }}</span><b class="vg-num">{{ formatMoney(stats.adGmv) }} / {{ formatMoney(form.monthlyGmv) }}</b></div>
        <div class="vg-progress"><span class="vg-progress__bar"><span class="vg-progress__fill" :style="{ width: `${goalPercent}%` }"></span></span></div>
        <p class="aim-goals__pace" :class="ahead ? 'is-ahead' : 'is-behind'">{{ t(ahead ? 'aiManager.goals.ahead' : 'aiManager.goals.behind', { progress: goalPercent, elapsed }) }}</p>
      </template>
      <p v-else class="vg-muted aim-goals__note">{{ t('aiManager.goals.noGoal') }}</p>
      <div v-if="stats" class="aim-goals__row"><span>{{ t('aiManager.stats.tasks') }}</span><b class="vg-num">{{ stats.tasksThisMonth }} / {{ form.monthlyTaskCap }}</b></div>
      <p class="vg-notice aim-goals__note">{{ t('aiManager.goals.howUsed') }}</p>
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
@media (max-width: 1000px) { .aim-goals { grid-template-columns: minmax(0, 1fr); } }
</style>
