<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { ChevronRight, Clapperboard, Eye, Loader2, Radio, Send, TrendingDown, Workflow } from 'lucide-vue-next'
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
type Creative = NonNullable<typeof insights.value>['creatives'][number]
/** 下降幅度：点击率比开始投时掉了多少（0～1） */
const dropOf = (item: Creative) => (item.ctrFrom > 0 ? Math.max(0, (item.ctrFrom - item.ctrTo) / item.ctrFrom) : 0)
/**
 * 红色只留给真要马上管的：点击率掉了一半以上，而且花费不小（至少是花费最多那条的 1/4，小花费掉到 0 多半只是样本少）。
 * 其余变弱的是「效果下降」（橙色）；已安排替补的降为紫色、整张变淡。
 */
const SEVERE_DROP = 0.5
const SEVERE_SPEND_SHARE = 0.25
const maxSpend = computed(() => Math.max(0, ...(insights.value?.creatives || []).map((item) => item.spend)))
function statusOf(item: Creative): { tone: string; key: string } | null {
  if (item.status === 'fatigue') {
    if (item.replaced) return { tone: 'violet', key: 'hasBackup' }
    const severe = dropOf(item) >= SEVERE_DROP && maxSpend.value > 0 && item.spend >= maxSpend.value * SEVERE_SPEND_SHARE
    return severe ? { tone: 'red', key: 'severe' } : { tone: 'orange', key: 'fatigue' }
  }
  if (item.status === 'hot') return { tone: 'green', key: 'hot' }
  return null
}
const sortKey = ref<'spend' | 'drop' | 'days'>('spend')
const cards = computed(() => {
  const list = [...(insights.value?.creatives || [])]
  const value = (item: Creative) => (sortKey.value === 'drop' ? dropOf(item) : sortKey.value === 'days' ? item.days : item.spend)
  list.sort((a, b) => value(b) - value(a))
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
          <li v-for="(step, index) in STEPS" :key="step.key" class="aim-flow__step" :class="`is-${step.key}`">
            <button type="button" :disabled="!step.route" @click="step.route && router.push(step.route)">
              <span class="aim-flow__icon"><component :is="step.icon" :size="16" :class="{ 'vg-spin': step.key === 'generating' && insights.pipeline.generating }" /></span>
              <b class="vg-num">{{ insights.pipeline[step.key] }}</b>
              <span>{{ t(`aiManager.creatives.step.${step.key}`) }}</span>
              <small v-if="step.key === 'fatigued'">{{ t('aiManager.creatives.replaced', { count: insights.pipeline.replaced }) }}</small>
            </button>
            <ChevronRight v-if="index < STEPS.length - 1" :size="16" class="aim-flow__arrow" />
          </li>
        </ol>
        <div v-if="!compact && cards.length > 1" class="aim-creatives__sort">
          <span>{{ t('aiManager.creatives.sortBy') }}</span>
          <button v-for="key in (['spend', 'drop', 'days'] as const)" :key="key" type="button" :class="{ 'is-on': sortKey === key }" @click="sortKey = key">{{ t(`aiManager.creatives.sort.${key}`) }}</button>
        </div>
        <div v-if="cards.length" class="aim-creatives__grid">
          <article v-for="item in cards" :key="item.creativeId" class="aim-creative" :class="[`is-${statusOf(item)?.tone || 'plain'}`, { 'is-quiet': item.replaced }]">
            <span class="aim-creative__pic">
              <img v-if="item.imageUrl && !failed.has(item.creativeId)" :src="imgSrc(item.imageUrl)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="failed = new Set([...failed, item.creativeId])" />
              <Clapperboard v-else :size="22" />
            </span>
            <div class="aim-creative__body">
              <span v-if="statusOf(item)" class="aim-tag aim-creative__tag" :class="`aim-tag--${statusOf(item)!.tone}`">{{ t(`aiManager.creatives.${statusOf(item)!.key}`) }}</span>
              <b :title="item.name">{{ readableIds(item.name || item.creativeId, t) }}</b>
              <small :title="item.productName">{{ item.productName || item.productId }}</small>
              <div class="aim-creative__ctr vg-num">
                <span>CTR {{ ctrText(item.ctrFrom) }} → <em :class="item.ctrTo >= item.ctrFrom ? 'is-up' : 'is-down'">{{ ctrText(item.ctrTo) }}</em></span>
                <svg viewBox="0 0 60 18" preserveAspectRatio="none" aria-hidden="true"><polyline :points="sparkPoints(item.ctr, 60, 18)" fill="none" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" /></svg>
              </div>
              <span class="aim-creative__meta vg-num"><span>{{ t('aiManager.creatives.daysOnly', { days: item.days }) }}</span><span>{{ t('aiManager.creatives.spendOnly', { spend: formatMoney(item.spend, state?.stats.currency) }) }}</span></span>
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
/* 素材生产线：每个阶段一种语义色（生成中蓝、待审核黄、待发布灰蓝、在投绿、效果下降橙），只上色图标；不画红框 */
.aim-flow { display: flex; align-items: stretch; gap: 6px; margin: 0 0 16px; padding: 0; list-style: none; }
.aim-flow__step { --c: var(--sem-gray); display: flex; flex: 1; align-items: center; gap: 6px; min-width: 0; }
.aim-flow__step.is-generating { --c: var(--sem-blue); }
.aim-flow__step.is-toReview { --c: var(--sem-amber); }
.aim-flow__step.is-toPublish { --c: var(--sem-slate); }
.aim-flow__step.is-live { --c: var(--sem-green); }
.aim-flow__step.is-fatigued { --c: var(--sem-orange); }
.aim-flow__step > button { display: grid; flex: 1; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 2px 10px; min-width: 0; padding: 12px 14px; border: 1px solid var(--stat-border); border-radius: 12px; background: var(--stat-bg); color: var(--theme-text); font: inherit; text-align: left; cursor: pointer; }
.aim-flow__step > button:disabled { cursor: default; }
.aim-flow__step > button { align-self: stretch; }
.aim-flow__step > button:hover:not(:disabled) { border-color: var(--stat-border-hover); }
.aim-flow__icon { grid-row: span 2; display: grid; place-items: center; width: 22px; color: var(--c); }
.aim-flow__step b { font-size: 22px; font-weight: 650; line-height: 1.15; }
.aim-flow__step span:not(.aim-flow__icon) { font-size: 13px; color: var(--theme-text-secondary); white-space: nowrap; }
.aim-flow__step small { grid-column: 2; font-size: 12px; color: var(--sem-violet); }
.aim-flow__arrow { flex: none; color: var(--theme-text-muted); }
.aim-creatives__sort { display: flex; align-items: center; gap: 4px; margin: -4px 0 12px; font-size: 13px; color: var(--theme-text-muted); }
.aim-creatives__sort > span { margin-right: 6px; }
.aim-creatives__sort button { height: 28px; padding: 0 10px; border: 0; border-radius: 8px; background: none; color: var(--theme-text-secondary); font: inherit; font-size: 13px; cursor: pointer; }
.aim-creatives__sort button:hover { color: var(--theme-text); }
.aim-creatives__sort button.is-on { background: color-mix(in srgb, var(--theme-accent) 14%, transparent); color: var(--theme-accent); font-weight: 600; }
.aim-creatives__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 12px; }
.aim-creative { --line: var(--sem-gray); display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 12px; padding: 12px; border: 1px solid var(--stat-border); border-radius: 12px; background: var(--stat-bg); }
.aim-creative.is-green { --line: var(--sem-green); }
.aim-creative.is-orange { --line: var(--sem-orange); }
.aim-creative.is-red { --line: var(--sem-red); }
.aim-creative.is-violet { --line: var(--sem-violet); }
.aim-creative.is-quiet { opacity: .62; }
.aim-creative.is-quiet:hover { opacity: 1; }
.aim-creative__pic { display: grid; place-items: center; width: 72px; height: 96px; overflow: hidden; border-radius: 8px; background: var(--theme-panel-soft); color: var(--theme-text-muted); }
.aim-creative__pic img { width: 100%; height: 100%; object-fit: cover; }
.aim-creative__body { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; min-width: 0; }
.aim-creative__tag { margin-bottom: 2px; }
.aim-creative__body > b { max-width: 100%; overflow: hidden; font-size: 13.5px; font-weight: 600; color: var(--theme-text); white-space: nowrap; text-overflow: ellipsis; }
.aim-creative__body > small { max-width: 100%; overflow: hidden; font-size: 12px; color: var(--theme-text-muted); white-space: nowrap; text-overflow: ellipsis; }
.aim-creative__ctr { display: flex; flex-direction: column; gap: 4px; align-self: stretch; margin-top: auto; font-size: 12.5px; color: var(--theme-text-secondary); }
.aim-creative__ctr em { font-style: normal; font-weight: 650; }
.aim-creative__ctr em.is-down { color: var(--line); }
.aim-creative__ctr em.is-up { color: var(--sem-green); }
.aim-creative__ctr svg { width: 100%; height: 18px; stroke: color-mix(in srgb, var(--line) 70%, var(--theme-text-muted)); opacity: .85; }
/* 花费和天数分两段，花费完整显示不截断 */
.aim-creative__meta { display: flex; flex-wrap: wrap; gap: 2px 10px; font-size: 12px; color: var(--theme-text-muted); }
@media (max-width: 900px) {
  .aim-flow { flex-wrap: wrap; }
  .aim-flow__step { flex: 1 1 140px; }
  .aim-flow__arrow { display: none; }
}
</style>
