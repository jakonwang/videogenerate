<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, CalendarCheck, CalendarDays, CircleCheck, Lightbulb, Loader2, RefreshCcw } from 'lucide-vue-next'
import { AI_MANAGER_PROFIT_SKIPS, PROFIT_REVIEW_MIN_SAMPLES, type AiManagerProfitReview, type AiManagerProfitReviewRow } from '../../../../../shared/aiManagerReview'
import { formatMoney, type useAiManager } from './useAiManager'

/** 每周复盘：四个小数字、本月的钱去哪了、学到的经验、下周先做 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state, busy, review } = props.manager
const latest = computed(() => state.value?.latestReview || null)
const weekdays = computed(() => [0, 1, 2, 3, 4, 5, 6].map((day) => t(`aiManager.weekday.${day}`)))
const change = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null)

const mini = computed(() => {
  const n = latest.value?.numbers
  if (!n) return []
  // 以前存的复盘没记币种，用当前统计的币种
  const currency = n.currency || state.value?.stats.currency
  const roi = n.adCost > 0 ? n.adGmv / n.adCost : 0
  const prevRoi = n.prevAdCost > 0 ? n.prevAdGmv / n.prevAdCost : 0
  return [
    { key: 'done', value: String(n.done + n.approved), delta: null as number | null, sub: t('aiManager.review.skippedFailed', { skipped: n.skipped, failed: n.failed }) },
    { key: 'gmv', value: formatMoney(n.adGmv, currency), delta: change(n.adGmv, n.prevAdGmv), sub: '' },
    { key: 'cost', value: formatMoney(n.adCost, currency), delta: change(n.adCost, n.prevAdCost), sub: '' },
    { key: 'roi', value: roi ? roi.toFixed(2) : '—', delta: roi && prevRoi ? change(roi, prevRoi) : null, sub: '' },
  ]
})

/** 本月的钱去哪了：成交额拆成广告花费、商品成本和平台费、利润、没填成本的部分 */
const money = computed(() => {
  const p = state.value?.stats.profit
  if (!p || !p.totalRevenue) return null
  const total = p.totalRevenue
  const ads = Math.min(total, p.totalCost || 0)
  const goods = Math.min(total - ads, p.goodsCost || 0)
  const profit = Math.max(0, Math.min(total - ads - goods, p.value))
  const other = Math.max(0, total - ads - goods - profit)
  const parts = [
    { key: 'ads', value: ads },
    { key: 'goods', value: goods },
    { key: 'profit', value: profit },
    { key: 'other', value: other },
  ].filter((item) => item.value > 0)
  return { total, parts: parts.map((item) => ({ ...item, pct: Math.round((item.value / total) * 1000) / 10 })), loss: p.value < 0 ? p.value : 0 }
})
/** 经营复盘按类别分组，每组只出一次彩色标题：做得好 = 绿，需关注 = 黄，经验 = 灰，下周计划 = 蓝 */
const reviewGroups = computed(() => [
  { key: 'win', tone: 'green', icon: CircleCheck, items: latest.value?.wins || [] },
  { key: 'problem', tone: 'amber', icon: AlertTriangle, items: latest.value?.problems || [] },
  { key: 'lesson', tone: 'gray', icon: Lightbulb, items: (state.value?.lessons || []).slice(0, 3) },
  { key: 'next', tone: 'blue', icon: CalendarDays, items: latest.value?.nextWeek || [] },
].filter((group) => group.items.length))

/** 按利润复盘每类动作；老版本电脑上报的摘要里没有这一段，就不显示 */
const profitReview = computed(() => (state.value as { profitReview?: AiManagerProfitReview | null } | null)?.profitReview || null)
const allUnknown = computed(() => Boolean(profitReview.value?.rows.length) && profitReview.value!.rows.every((row) => row.verdict === 'unknown'))
const VERDICT_TONE = { more: 'success', keep: 'info', less: 'danger', unknown: 'neutral' } as const
/** 没核对的原因：多的在前 */
const skipText = (row: AiManagerProfitReviewRow) => AI_MANAGER_PROFIT_SKIPS.filter((key) => row.skipped[key]).sort((a, b) => row.skipped[b]! - row.skipped[a]!).map((key) => t(`aiManager.profitReview.skip.${key}`, { count: row.skipped[key] })).join(' · ')
const deltaText = (row: AiManagerProfitReviewRow) => (row.profitDelta === null ? '—' : `${row.profitDelta > 0 ? '+' : ''}${formatMoney(row.profitDelta, profitReview.value?.currency)}`)
</script>

<template>
  <div class="aim-card aim-review" data-testid="ai-manager-review">
    <div class="aim-card__hd">
      <h3><CalendarCheck :size="18" /> {{ t('aiManager.review.title') }}</h3>
      <span v-if="latest" class="aim-card__meta">{{ t('aiManager.review.week', { week: latest.week.slice(5).replace('-', '/') }) }} · {{ t(latest.usedAi ? 'aiManager.brief.byAi' : 'aiManager.brief.byRule') }}</span>
      <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost aim-card__right" :disabled="busy === 'review'" data-testid="ai-manager-review-now" @click="review">
        <Loader2 v-if="busy === 'review'" :size="12" class="vg-spin" /><RefreshCcw v-else :size="12" /> {{ t('aiManager.review.now') }}
      </button>
    </div>
    <div class="aim-card__bd">
      <template v-if="latest">
        <div class="aim-review__mini">
          <div v-for="item in mini" :key="item.key" class="aim-review__stat">
            <small>{{ t(`aiManager.review.stat.${item.key}`) }}</small>
            <b class="vg-num">{{ item.value }}</b>
            <span v-if="item.delta !== null" class="vg-num" :class="item.delta >= 0 ? 'is-up' : 'is-down'">{{ item.delta >= 0 ? '+' : '' }}{{ item.delta }}% {{ t('aiManager.review.vsLastWeek') }}</span>
            <span v-else-if="item.sub">{{ item.sub }}</span>
          </div>
        </div>
        <p class="aim-review__summary">{{ latest.summary }}</p>
        <div v-if="latest.growth" class="aim-review__growth" data-testid="ai-manager-review-growth">
          <h4>{{ latest.growth.gap }}</h4>
          <ul v-if="latest.growth.why.length || latest.growth.next.length"><li v-for="item in latest.growth.why" :key="item">{{ item }}</li><li v-for="item in latest.growth.next" :key="item"><b>{{ t('aiGrowth.review.next') }}</b> {{ item }}</li></ul>
        </div>
      </template>
      <p v-else class="vg-muted aim-review__note">{{ t('aiManager.review.none', { day: weekdays[state?.settings.weeklyDay ?? 1], hour: state?.settings.weeklyHour ?? 8 }) }}</p>

      <div v-if="money" class="aim-review__money" data-testid="ai-manager-money">
        <h4>{{ t('aiManager.review.money.title') }} <small class="vg-num">{{ t('aiManager.review.money.total', { total: formatMoney(money.total, state?.stats.currency) }) }}</small></h4>
        <div class="aim-review__bar"><i v-for="part in money.parts" :key="part.key" :class="`is-${part.key}`" :style="{ width: `${part.pct}%` }" :title="`${t(`aiManager.review.money.${part.key}`)} ${part.pct}%`">{{ part.pct >= 6 ? `${part.pct}%` : '' }}</i></div>
        <ul class="aim-review__legend">
          <li v-for="part in money.parts" :key="part.key"><i :class="`is-${part.key}`"></i>{{ t(`aiManager.review.money.${part.key}`) }} <b class="vg-num">{{ formatMoney(part.value, state?.stats.currency) }}</b><small class="vg-num">{{ part.pct }}%</small></li>
        </ul>
        <p v-if="money.loss" class="aim-review__loss vg-num">{{ t('aiManager.review.money.loss', { value: formatMoney(-money.loss, state?.stats.currency) }) }}</p>
      </div>

      <div v-if="profitReview" class="aim-review__profit" data-testid="ai-manager-profit-review">
        <h4>{{ t('aiManager.profitReview.title') }} <small v-if="profitReview.rows.length" class="vg-num">{{ t('aiManager.profitReview.meta', { days: profitReview.days, day: profitReview.dataThrough ? profitReview.dataThrough.slice(5).replace('-', '/') : '—' }) }}</small></h4>
        <p v-if="!profitReview.rows.length" class="vg-muted aim-review__note">{{ t('aiManager.profitReview.empty') }}</p>
        <template v-else>
          <p v-if="allUnknown" class="aim-review__profit-hint">{{ t('aiManager.profitReview.allUnknown') }} {{ t('aiManager.profitReview.need', { min: PROFIT_REVIEW_MIN_SAMPLES }) }}</p>
          <div class="vg-table-wrap">
            <table class="vg-table vg-table--compact">
              <thead><tr><th>{{ t('aiManager.profitReview.tool') }}</th><th class="num">{{ t('aiManager.profitReview.compare') }}</th><th class="num">{{ t('aiManager.profitReview.delta') }}</th></tr></thead>
              <tbody>
                <tr v-for="row in profitReview.rows" :key="`${row.tool}-${row.by}`">
                  <td class="aim-review__profit-tool">
                    <div><b>{{ t(`aiManager.tool.${row.tool}.label`) }}</b><small>{{ t(`aiManager.profitReview.by.${row.by}`) }}</small><span class="km-tag" :class="VERDICT_TONE[row.verdict]">{{ t(`aiManager.profitReview.verdict.${row.verdict}`) }}</span></div>
                    <small class="vg-num">{{ t('aiManager.profitReview.counts', { count: row.count, measured: row.measured }) }}<template v-if="skipText(row)"> · {{ skipText(row) }}</template></small>
                  </td>
                  <td class="num">{{ row.measured ? t('aiManager.profitReview.betterWorse', { better: row.better, worse: row.worse }) : '—' }}</td>
                  <td class="num aim-review__profit-delta" :class="{ 'is-loss': row.verdict === 'less', 'is-early': row.verdict === 'unknown' }">{{ deltaText(row) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="vg-muted aim-review__note aim-review__profit-note">{{ t('aiManager.profitReview.note') }}</p>
        </template>
      </div>

      <div v-if="reviewGroups.length" class="aim-review__groups" data-testid="ai-manager-lessons">
        <div v-for="group in reviewGroups" :key="group.key" class="aim-review__group" :class="`is-${group.tone}`">
          <span class="aim-review__gname"><component :is="group.icon" :size="18" />{{ t(`aiManager.review.tag.${group.key}`) }}</span>
          <ul><li v-for="(item, index) in group.items" :key="index">{{ item }}</li></ul>
        </div>
      </div>
      <small v-if="state?.lessons.length" class="vg-muted aim-review__note">{{ t('aiManager.review.lessonsHint') }}</small>
      <p v-if="latest?.aiError" class="vg-muted aim-review__note">{{ t('aiManager.brief.aiFailed', { error: latest.aiError }) }}</p>
    </div>
  </div>
</template>

<style scoped>
.aim-review .aim-card__bd { gap: 14px; }
.aim-review__mini { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.aim-review__stat { display: flex; flex-direction: column; gap: 3px; min-width: 0; padding: 10px 12px; border: 1px solid var(--theme-border); border-radius: 12px; background: color-mix(in srgb, var(--theme-root, #030c0f) 40%, transparent); }
.aim-review__stat small { font-size: 12px; color: var(--theme-text-muted); }
.aim-review__stat b { overflow: hidden; font-size: 18px; font-weight: 800; color: var(--theme-text); white-space: nowrap; text-overflow: ellipsis; }
.aim-review__stat span { font-size: 12px; color: var(--theme-text-muted); }
.aim-review__summary { margin: 0; font-size: 13px; line-height: 1.7; color: var(--theme-text-secondary); }
.aim-review__growth { padding: 12px 14px; border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-body); font-size: 13px; line-height: 1.6; }
.aim-review__growth h4 { margin: 0; font-size: 14px; font-weight: 600; color: var(--km-text); }
.aim-review__growth ul { margin: 6px 0 0; padding: 0 0 0 16px; }
.aim-review__growth b { font-weight: 600; color: var(--km-text); }
.aim-review__money h4 { display: flex; align-items: baseline; gap: 8px; margin: 0 0 8px; font-size: 13px; color: var(--theme-text); }
.aim-review__money h4 small { font-size: 12px; font-weight: 500; color: var(--theme-text-muted); }
/* 资金分布：多色比例条（降低饱和度），比例写在条里 */
.aim-review__bar { display: flex; height: 22px; overflow: hidden; border-radius: 6px; background: var(--stat-track); }
.aim-review__bar i { display: flex; align-items: center; justify-content: center; min-width: 0; overflow: hidden; font-size: 12px; font-style: normal; font-weight: 600; color: var(--km-ink); white-space: nowrap; }
.aim-review__bar i + i { border-left: 2px solid var(--theme-panel); }
.is-ads { background: var(--km-info); }
.is-goods { background: var(--km-ai); }
.is-profit { background: var(--km-success); }
.is-other { background: color-mix(in srgb, var(--theme-text) 26%, transparent); }
.aim-review__legend { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 10px 0 0; padding: 0; list-style: none; font-size: 13px; color: var(--theme-text-secondary); }
.aim-review__legend li { display: inline-flex; align-items: center; gap: 6px; }
.aim-review__legend li > i { width: 10px; height: 10px; border-radius: 3px; }
.aim-review__legend b { color: var(--theme-text); font-weight: 600; }
.aim-review__loss { margin: 6px 0 0; font-size: 13px; color: var(--sem-red); }
/* 哪类事真的赚钱 */
.aim-review__profit h4 { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; margin: 0 0 8px; font-size: 13px; color: var(--km-text); }
.aim-review__profit h4 small { font-size: 12px; font-weight: 500; color: var(--km-muted); }
.aim-review__profit-hint { margin: 0 0 8px; font-size: 13px; line-height: 1.6; color: var(--km-body); }
.aim-review__profit-tool { min-width: 140px; }
.aim-review__profit-tool > div { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.aim-review__profit-tool b { font-weight: 600; color: var(--km-text); }
.aim-review__profit-tool small { font-size: 12px; color: var(--km-muted); }
.aim-review__profit-tool > small { display: block; margin-top: 2px; line-height: 1.5; }
.aim-review__profit-delta { color: var(--km-text); white-space: nowrap; }
.aim-review__profit-delta.is-loss { color: var(--km-danger); }
.aim-review__profit-delta.is-early { color: var(--km-muted); }
.aim-review__profit .aim-review__profit-note { margin-top: 8px; line-height: 1.6; }
/* 经营复盘：每组一个彩色标题 + 竖分隔 + 内容，组间细分割线 */
.aim-review__groups { display: flex; flex-direction: column; }
.aim-review__group { --c: var(--sem-gray); display: grid; grid-template-columns: 112px minmax(0, 1fr); align-items: start; padding: 10px 0; border-top: 1px solid var(--theme-divider); }
.aim-review__group.is-green { --c: var(--sem-green); }
.aim-review__group.is-amber { --c: var(--sem-amber); }
.aim-review__group.is-blue { --c: var(--sem-blue); }
.aim-review__gname { display: inline-flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 600; color: var(--c); }
.aim-review__group ul { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0 0 0 14px; border-left: 1px solid var(--theme-divider); list-style: none; font-size: 14px; line-height: 1.6; color: var(--theme-text); }
.aim-review__note { margin: 0; font-size: 12px; }
@media (max-width: 700px) { .aim-review__mini { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
