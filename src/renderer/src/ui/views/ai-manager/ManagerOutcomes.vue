<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { CheckCircle2, ChevronRight, Hourglass, Target, XCircle } from 'lucide-vue-next'
import { formatMoney, readableIds, type useAiManager } from './useAiManager'

/** 店长的决定准不准：做完 7 天自动核对，算命中率和估算多赚 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager>; compact?: boolean }>()
const { t } = useI18n()
const router = useRouter()
const { state } = props.manager

const summary = computed(() => state.value?.insights?.outcomes || null)
const rate = computed(() => (summary.value?.evaluated ? Math.round((summary.value.hits / summary.value.evaluated) * 100) : null))
const RING = 2 * Math.PI * 40
const items = computed(() => (props.compact ? (summary.value?.items || []).slice(0, 4) : summary.value?.items || []))
const day = (at: number) => new Date(at).toLocaleDateString([], { month: 'numeric', day: 'numeric' })
</script>

<template>
  <div class="aim-card aim-outcomes" data-testid="ai-manager-outcomes">
    <div class="aim-card__hd">
      <h3><Target :size="18" /> {{ t('aiManager.outcomes.title') }}</h3>
      <span class="aim-card__meta">{{ t('aiManager.outcomes.meta') }}</span>
      <button v-if="compact && (summary?.items.length || 0) > 4" type="button" class="vg-link aim-card__right" @click="router.replace({ query: { tab: 'outcomes' } })">{{ t('aiManager.outcomes.all') }} <ChevronRight :size="14" /></button>
    </div>
    <div class="aim-card__bd">
      <template v-if="summary">
        <div class="aim-outcomes__top">
          <div class="aim-outcomes__ring">
            <svg viewBox="0 0 100 100" aria-hidden="true">
              <circle cx="50" cy="50" r="40" class="is-track" />
              <circle v-if="rate !== null" cx="50" cy="50" r="40" class="is-fill" :stroke-dasharray="`${(RING * rate) / 100} ${RING}`" />
            </svg>
            <span><b class="vg-num">{{ rate === null ? '—' : `${rate}%` }}</b><small>{{ t('aiManager.outcomes.rate') }}</small></span>
          </div>
          <div class="aim-outcomes__nums">
            <div><small>{{ t('aiManager.outcomes.evaluated') }}</small><b class="vg-num">{{ summary.hits }} / {{ summary.evaluated }}</b></div>
            <div><small>{{ t('aiManager.outcomes.gained') }}</small><b class="vg-num" :class="summary.gained >= 0 ? 'is-up' : 'is-down'">{{ summary.gained ? `${summary.gained > 0 ? '+' : ''}${formatMoney(summary.gained, state?.stats.currency)}` : '—' }}</b></div>
            <div><small>{{ t('aiManager.outcomes.watching') }}</small><b class="vg-num">{{ summary.watching }}</b></div>
          </div>
        </div>
        <ul v-if="items.length" class="aim-outcomes__list">
          <li v-for="item in items" :key="item.actionId">
            <CheckCircle2 v-if="item.outcome.verdict === 'hit'" :size="16" class="is-up" />
            <XCircle v-else :size="16" class="is-down" />
            <div>
              <b :title="item.title">{{ readableIds(item.title, t) }}</b>
              <small class="vg-num">{{ day(item.at) }} · {{ t(`aiManager.outcomes.by.${item.by}`) }}<template v-if="item.expected"> · {{ t('aiManager.outcomes.expected', { text: item.expected }) }}</template></small>
            </div>
            <span class="aim-outcomes__res vg-num" :class="item.outcome.verdict === 'hit' ? 'is-up' : 'is-down'">{{ item.outcome.text }}</span>
          </li>
        </ul>
        <p v-else class="vg-muted aim-outcomes__empty"><Hourglass :size="14" /> {{ summary.watching ? t('aiManager.outcomes.waiting', { count: summary.watching }) : t('aiManager.outcomes.empty') }}</p>
      </template>
      <p v-else class="vg-muted aim-outcomes__empty">{{ t('aiManager.insightsMissing') }}</p>
    </div>
  </div>
</template>

<style scoped>
.aim-outcomes__top { display: flex; align-items: center; gap: 18px; margin-bottom: 14px; }
.aim-outcomes__ring { position: relative; flex: none; width: 112px; height: 112px; }
.aim-outcomes__ring svg { width: 100%; height: 100%; transform: rotate(-90deg); }
.aim-outcomes__ring circle { fill: none; stroke-width: 9; }
.aim-outcomes__ring .is-track { stroke: color-mix(in srgb, var(--theme-text) 10%, transparent); }
.aim-outcomes__ring .is-fill { stroke: var(--vg-accent); stroke-linecap: round; filter: drop-shadow(0 0 6px var(--aim-glow)); }
.aim-outcomes__ring > span { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.aim-outcomes__ring b { font-size: 24px; font-weight: 800; color: var(--theme-text); }
.aim-outcomes__ring small { font-size: 11.5px; color: var(--theme-text-muted); }
.aim-outcomes__nums { display: grid; flex: 1; gap: 8px; min-width: 0; }
.aim-outcomes__nums > div { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; padding: 7px 12px; border: 1px solid var(--theme-border); border-radius: 10px; background: color-mix(in srgb, var(--theme-root, #030c0f) 40%, transparent); }
.aim-outcomes__nums small { font-size: 12px; color: var(--theme-text-muted); }
.aim-outcomes__nums b { font-size: 16px; color: var(--theme-text); }
.aim-outcomes__nums b.is-up { color: var(--vg-green, var(--vg-accent)); }
.aim-outcomes__nums b.is-down { color: var(--vg-red); }
.aim-outcomes__list { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.aim-outcomes__list li { display: grid; grid-template-columns: 18px minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 9px 0; border-top: 1px solid var(--theme-divider); }
.aim-outcomes__list li > div { display: flex; flex-direction: column; min-width: 0; }
.aim-outcomes__list b { overflow: hidden; font-size: 13px; font-weight: 600; color: var(--theme-text); white-space: nowrap; text-overflow: ellipsis; }
.aim-outcomes__list small { font-size: 11.5px; color: var(--theme-text-muted); }
.aim-outcomes__res { font-size: 12.5px; font-weight: 700; white-space: nowrap; }
.aim-outcomes__empty { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12.5px; line-height: 1.6; }
</style>
