<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { CalendarCheck, Lightbulb, Loader2, RefreshCcw } from 'lucide-vue-next'
import { formatMoney, type useAiManager } from './useAiManager'

/** 每周复盘：总结、做得好的、问题、记住的经验、下周先做 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state, busy, review } = props.manager
const latest = computed(() => state.value?.latestReview || null)
const weekdays = computed(() => [0, 1, 2, 3, 4, 5, 6].map((day) => t(`aiManager.weekday.${day}`)))
const change = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null)
</script>

<template>
  <div class="vg-card aim-review" data-testid="ai-manager-review">
    <div class="aim-review__head">
      <h3><CalendarCheck :size="16" /> {{ t('aiManager.review.title') }}</h3>
      <small v-if="latest" class="vg-muted">{{ t('aiManager.review.week', { week: latest.week.slice(5).replace('-', '/') }) }} · {{ t(latest.usedAi ? 'aiManager.brief.byAi' : 'aiManager.brief.byRule') }}</small>
      <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :disabled="busy === 'review'" data-testid="ai-manager-review-now" @click="review">
        <Loader2 v-if="busy === 'review'" :size="12" class="vg-spin" /><RefreshCcw v-else :size="12" /> {{ t('aiManager.review.now') }}
      </button>
    </div>
    <template v-if="latest">
      <p class="aim-review__summary">{{ latest.summary }}</p>
      <div class="aim-review__nums vg-num">
        <span>{{ t('aiManager.review.done', { count: latest.numbers.done + latest.numbers.approved }) }}</span>
        <span>{{ t('aiManager.review.skipped', { count: latest.numbers.skipped }) }}</span>
        <span>{{ t('aiManager.review.failed', { count: latest.numbers.failed }) }}</span>
        <span v-if="latest.numbers.adGmv">GMV {{ formatMoney(latest.numbers.adGmv) }}<template v-if="change(latest.numbers.adGmv, latest.numbers.prevAdGmv) !== null"> ({{ change(latest.numbers.adGmv, latest.numbers.prevAdGmv)! >= 0 ? '+' : '' }}{{ change(latest.numbers.adGmv, latest.numbers.prevAdGmv) }}%)</template></span>
      </div>
      <div class="aim-review__cols">
        <div v-if="latest.wins.length"><h4>{{ t('aiManager.review.wins') }}</h4><ul><li v-for="(item, index) in latest.wins" :key="index">{{ item }}</li></ul></div>
        <div v-if="latest.problems.length"><h4>{{ t('aiManager.review.problems') }}</h4><ul><li v-for="(item, index) in latest.problems" :key="index">{{ item }}</li></ul></div>
        <div v-if="latest.nextWeek.length"><h4>{{ t('aiManager.review.nextWeek') }}</h4><ul><li v-for="(item, index) in latest.nextWeek" :key="index">{{ item }}</li></ul></div>
      </div>
      <p v-if="latest.aiError" class="vg-muted aim-review__note">{{ t('aiManager.brief.aiFailed', { error: latest.aiError }) }}</p>
    </template>
    <p v-else class="vg-muted aim-review__note">{{ t('aiManager.review.none', { day: weekdays[state?.settings.weeklyDay ?? 1], hour: state?.settings.weeklyHour ?? 8 }) }}</p>
    <div v-if="state?.lessons.length" class="aim-review__lessons" data-testid="ai-manager-lessons">
      <h4><Lightbulb :size="14" /> {{ t('aiManager.review.lessons') }}</h4>
      <ol><li v-for="(item, index) in state.lessons" :key="index">{{ item }}</li></ol>
      <small class="vg-muted">{{ t('aiManager.review.lessonsHint') }}</small>
    </div>
  </div>
</template>

<style scoped>
.aim-review { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; }
.aim-review__head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.aim-review__head h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14px; font-weight: 700; color: var(--theme-text); }
.aim-review__head h3 svg, .aim-review__lessons h4 svg { color: var(--vg-accent); }
.aim-review__head small { font-size: 12px; }
.aim-review__head .vg-btn { margin-left: auto; }
.aim-review__summary { margin: 0; font-size: 13px; line-height: 1.7; color: var(--theme-text-secondary); }
.aim-review__nums { display: flex; flex-wrap: wrap; gap: 6px; }
.aim-review__nums span { padding: 2px 8px; border-radius: 999px; background: var(--theme-panel-soft); font-size: 12px; color: var(--theme-text-secondary); }
.aim-review__cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
.aim-review h4 { display: flex; align-items: center; gap: 6px; margin: 0 0 4px; font-size: 12.5px; color: var(--theme-text); }
.aim-review ul, .aim-review ol { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; font-size: 12.5px; line-height: 1.55; color: var(--theme-text-secondary); }
.aim-review__lessons { padding: 10px 12px; border-radius: 10px; background: color-mix(in srgb, var(--vg-accent) 7%, var(--theme-panel-soft)); }
.aim-review__lessons small { display: block; margin-top: 6px; font-size: 11.5px; }
.aim-review__note { margin: 0; font-size: 12px; }
</style>
