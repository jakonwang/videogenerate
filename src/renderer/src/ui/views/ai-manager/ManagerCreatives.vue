<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { ChevronRight, Clapperboard, Eye, Flame, Loader2, Radio, Send, TrendingDown, Workflow } from 'lucide-vue-next'
import { formatMoney, imgSrc, readableIds, sparkPoints, type useAiManager } from './useAiManager'

/** 素材生产线：生成中 → 待审核 → 待发布 → 在投 → 变弱要换；下面是在投素材的点击率走势 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager>; compact?: boolean }>()
const { t } = useI18n()
const router = useRouter()
const { state } = props.manager

const insights = computed(() => state.value?.insights)
const STEPS = [
  { key: 'generating', icon: Loader2, route: '/production/tasks' },
  { key: 'toReview', icon: Eye, route: '/inbox' },
  { key: 'toPublish', icon: Send, route: '/publish' },
  { key: 'live', icon: Radio, route: '/plugins/tiktok-gmv-max-optimizer' },
  { key: 'fatigued', icon: TrendingDown, route: '' },
] as const
const cards = computed(() => {
  const list = insights.value?.creatives || []
  return props.compact ? list.slice(0, 4) : list
})
const failed = ref(new Set<string>())
const ctrText = (value: number) => `${value ? value.toFixed(2) : '0'}%`
</script>

<template>
  <div class="aim-card aim-creatives" data-testid="ai-manager-creatives">
    <div class="aim-card__hd">
      <h3><Workflow :size="18" /> {{ t('aiManager.creatives.title') }}</h3>
      <span class="aim-card__meta">{{ t('aiManager.creatives.meta') }}</span>
      <button v-if="compact && (insights?.creatives.length || 0) > 4" type="button" class="vg-link aim-card__right" @click="router.replace({ query: { tab: 'creatives' } })">{{ t('aiManager.creatives.all', { count: insights!.creatives.length }) }} <ChevronRight :size="14" /></button>
    </div>
    <div class="aim-card__bd">
      <template v-if="insights">
        <ol class="aim-flow">
          <li v-for="(step, index) in STEPS" :key="step.key" class="aim-flow__step" :class="[`is-${step.key}`, { 'is-hot': step.key === 'fatigued' && insights.pipeline.fatigued }]">
            <button type="button" :disabled="!step.route" @click="step.route && router.push(step.route)">
              <span class="aim-flow__icon"><component :is="step.icon" :size="16" :class="{ 'vg-spin': step.key === 'generating' && insights.pipeline.generating }" /></span>
              <b class="vg-num">{{ insights.pipeline[step.key] }}</b>
              <span>{{ t(`aiManager.creatives.step.${step.key}`) }}</span>
              <small v-if="step.key === 'fatigued'">{{ t('aiManager.creatives.replaced', { count: insights.pipeline.replaced }) }}</small>
            </button>
            <ChevronRight v-if="index < STEPS.length - 1" :size="16" class="aim-flow__arrow" />
          </li>
        </ol>
        <div v-if="cards.length" class="aim-creatives__grid">
          <article v-for="item in cards" :key="item.creativeId" class="aim-creative" :class="`is-${item.status}`">
            <span class="aim-creative__pic">
              <img v-if="item.imageUrl && !failed.has(item.creativeId)" :src="imgSrc(item.imageUrl)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="failed = new Set([...failed, item.creativeId])" />
              <Clapperboard v-else :size="22" />
              <span v-if="item.status === 'fatigue'" class="aim-tag" :class="item.replaced ? 'aim-tag--green' : 'aim-tag--red'">{{ t(item.replaced ? 'aiManager.creatives.hasBackup' : 'aiManager.creatives.fatigue') }}</span>
              <span v-else-if="item.status === 'hot'" class="aim-tag aim-tag--amber"><Flame :size="12" /> {{ t('aiManager.creatives.hot') }}</span>
            </span>
            <div class="aim-creative__body">
              <b :title="item.name">{{ readableIds(item.name || item.creativeId, t) }}</b>
              <small :title="item.productName">{{ item.productName || item.productId }}</small>
              <div class="aim-creative__ctr vg-num">
                <span>CTR {{ ctrText(item.ctrFrom) }} → <em :class="item.ctrTo >= item.ctrFrom ? 'is-up' : 'is-down'">{{ ctrText(item.ctrTo) }}</em></span>
                <svg viewBox="0 0 60 18" preserveAspectRatio="none" aria-hidden="true"><polyline :points="sparkPoints(item.ctr, 60, 18)" fill="none" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" /></svg>
              </div>
              <small class="vg-num">{{ t('aiManager.creatives.days', { days: item.days, spend: formatMoney(item.spend, state?.stats.currency) }) }}</small>
            </div>
          </article>
        </div>
        <p v-else class="vg-muted aim-creatives__empty">{{ t('aiManager.creatives.empty') }}</p>
      </template>
      <p v-else class="vg-muted aim-creatives__empty">{{ t('aiManager.insightsMissing') }}</p>
    </div>
  </div>
</template>

<style scoped>
.aim-flow { display: flex; align-items: stretch; gap: 6px; margin: 0 0 16px; padding: 0; list-style: none; }
.aim-flow__step { display: flex; flex: 1; align-items: center; gap: 6px; min-width: 0; }
.aim-flow__step > button { display: grid; flex: 1; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 2px 10px; min-width: 0; padding: 11px 12px; border: 1px solid var(--theme-border); border-radius: 12px; background: color-mix(in srgb, var(--theme-root, #030c0f) 40%, var(--theme-panel)); color: var(--theme-text); font: inherit; text-align: left; cursor: pointer; }
.aim-flow__step > button:disabled { cursor: default; }
.aim-flow__step > button:hover:not(:disabled) { border-color: color-mix(in srgb, var(--vg-accent) 50%, transparent); }
.aim-flow__icon { grid-row: span 2; display: grid; place-items: center; width: 32px; height: 32px; border-radius: 9px; background: color-mix(in srgb, var(--vg-accent) 14%, transparent); color: var(--vg-accent); }
.aim-flow__step b { font-size: 20px; font-weight: 800; line-height: 1.1; }
.aim-flow__step span:not(.aim-flow__icon) { font-size: 12px; color: var(--theme-text-muted); white-space: nowrap; }
.aim-flow__step small { grid-column: 2; font-size: 11px; color: var(--vg-accent); }
.aim-flow__step.is-hot > button { border-color: color-mix(in srgb, var(--vg-red) 50%, transparent); background: linear-gradient(150deg, color-mix(in srgb, var(--vg-red) 10%, var(--theme-panel)), var(--theme-panel) 70%); }
.aim-flow__step.is-hot .aim-flow__icon { background: color-mix(in srgb, var(--vg-red) 16%, transparent); color: var(--vg-red); }
.aim-flow__arrow { flex: none; color: var(--theme-text-muted); }
.aim-creatives__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
.aim-creative { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 12px; padding: 10px; border: 1px solid var(--theme-border); border-radius: 12px; background: color-mix(in srgb, var(--theme-root, #030c0f) 35%, var(--theme-panel)); }
.aim-creative.is-fatigue { border-color: color-mix(in srgb, var(--vg-red) 35%, var(--theme-border)); }
.aim-creative__pic { position: relative; display: grid; place-items: center; width: 72px; height: 96px; overflow: hidden; border-radius: 9px; background: linear-gradient(160deg, color-mix(in srgb, var(--vg-accent) 16%, var(--theme-panel)), var(--theme-panel-soft)); color: var(--vg-accent); }
.aim-creative__pic img { width: 100%; height: 100%; object-fit: cover; }
.aim-creative__pic .aim-tag { position: absolute; left: 4px; bottom: 4px; min-width: 0; height: 18px; padding: 0 5px; gap: 2px; font-size: 10.5px; display: inline-flex; align-items: center; }
.aim-creative__body { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.aim-creative__body b { overflow: hidden; font-size: 13px; color: var(--theme-text); white-space: nowrap; text-overflow: ellipsis; }
.aim-creative__body small { overflow: hidden; font-size: 11.5px; color: var(--theme-text-muted); white-space: nowrap; text-overflow: ellipsis; }
.aim-creative__ctr { display: flex; flex-direction: column; gap: 4px; margin-top: auto; font-size: 12px; color: var(--theme-text-secondary); }
.aim-creative__ctr em { font-style: normal; font-weight: 700; }
.aim-creative__ctr svg { width: 100%; height: 18px; stroke: var(--vg-accent); }
.aim-creative.is-fatigue .aim-creative__ctr svg { stroke: var(--vg-red); }
.aim-creatives__empty { margin: 0; font-size: 12.5px; line-height: 1.6; }
@media (max-width: 900px) {
  .aim-flow { flex-wrap: wrap; }
  .aim-flow__step { flex: 1 1 140px; }
  .aim-flow__arrow { display: none; }
}
</style>
