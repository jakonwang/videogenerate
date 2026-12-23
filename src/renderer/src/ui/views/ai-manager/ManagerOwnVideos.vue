<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Clapperboard } from 'lucide-vue-next'
import type { ProductionResult } from '../../../../../shared/dailyProduction'
import { formatMoney, type useAiManager } from './useAiManager'

/** 自己发出去的视频，按做法比：发了几条、投放给了多少、卖了几单 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state } = props.manager
const own = computed(() => state.value?.insights?.ownVideos || null)
const currency = computed(() => state.value?.stats.currency)
const roi = (row: { spend: number; revenue: number }) => (row.spend > 0 ? (row.revenue / row.spend).toFixed(2) : '—')
const day = (at: number) => new Date(at).toLocaleDateString([], { month: 'numeric', day: 'numeric' })
const learning = computed(() => own.value?.learning)
/** 参考、音乐、账号写名字，其他写做法 */
function styleName(item: ProductionResult) {
  if (item.dim === 'reference') return `${t('aiManager.ownVideos.learn.dims.reference')} ${t('aiManager.videoTail', { tail: item.key.slice(-6) })}`
  if (item.dim === 'face' || item.dim === 'length' || item.dim === 'scene') return t(`aiManager.ownVideos.learn.${item.dim}.${item.key}`)
  const name = item.dim === 'opening' || item.dim === 'moves' ? t(`aiManager.ownVideos.learn.action.${item.key}`) : item.label
  return `${t(`aiManager.ownVideos.learn.dims.${item.dim}`)} · ${name}`
}
const styleHint = (item: ProductionResult) => t('aiManager.ownVideos.result', { orders: item.orders, spend: formatMoney(item.spend, currency.value), roi: item.roi })
const TONE = { winner: 'success', weak: 'danger', early: 'neutral' } as const
</script>

<template>
  <div class="aim-card" data-testid="ai-manager-own-videos">
    <div class="aim-card__hd">
      <h3><Clapperboard :size="18" /> {{ t('aiManager.ownVideos.title') }}</h3>
      <span class="aim-card__meta">{{ t('aiManager.ownVideos.meta', { days: own?.days || 90 }) }}</span>
    </div>
    <div class="aim-card__bd">
      <template v-if="own?.posted">
        <p class="vg-muted own__sum">{{ t('aiManager.ownVideos.summary', { posted: own.posted, identified: own.identified, measured: own.measured, sold: own.sold }) }}</p>
        <div class="vg-table-wrap">
          <table class="vg-table own__table">
            <thead><tr><th>{{ t('aiManager.ownVideos.line') }}</th><th class="is-num">{{ t('aiManager.ownVideos.posted') }}</th><th class="is-num">{{ t('aiManager.ownVideos.measured') }}</th><th class="is-num">{{ t('aiManager.ownVideos.sold') }}</th><th class="is-num">{{ t('aiManager.ownVideos.spend') }}</th><th class="is-num">{{ t('aiManager.ownVideos.revenue') }}</th><th class="is-num">ROI</th></tr></thead>
            <tbody>
              <tr v-for="row in own.lines" :key="row.line">
                <td>{{ t(`aiManager.ownVideos.lines.${row.line}`) }}</td>
                <td class="is-num vg-num">{{ row.posted }}</td><td class="is-num vg-num">{{ row.measured }}</td><td class="is-num vg-num">{{ row.sold }}</td>
                <td class="is-num vg-num">{{ formatMoney(row.spend, currency) }}</td><td class="is-num vg-num">{{ formatMoney(row.revenue, currency) }}</td><td class="is-num vg-num">{{ roi(row) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="learning && (learning.kinds.length || learning.rejects.length)" class="own__learn" data-testid="ai-manager-own-learning">
          <h4>{{ t('aiManager.ownVideos.learn.title') }}</h4>
          <template v-for="row in learning.kinds" :key="row.kind">
            <div class="own__name">{{ t(`aiManager.production.kinds.${row.kind}`) }}<small class="vg-num">{{ t('aiManager.ownVideos.learn.measured', { count: row.measured, orders: row.orders }) }}</small></div>
            <div class="own__cell">
              <div v-if="row.good.length"><b>{{ t('aiManager.ownVideos.learn.good') }}</b><span v-for="item in row.good" :key="`${item.dim}|${item.key}`" class="km-tag success" :title="styleHint(item)">{{ styleName(item) }}</span></div>
              <div v-if="row.bad.length"><b>{{ t('aiManager.ownVideos.learn.bad') }}</b><span v-for="item in row.bad" :key="`${item.dim}|${item.key}`" class="km-tag danger" :title="styleHint(item)">{{ styleName(item) }}</span></div>
              <span v-if="!row.good.length && !row.bad.length" class="vg-muted">{{ t('aiManager.ownVideos.learn.early') }}</span>
            </div>
          </template>
          <template v-if="learning.rejects.length">
            <div class="own__name">{{ t('aiManager.ownVideos.learn.rejects') }}</div>
            <div class="own__cell"><div><span v-for="item in learning.rejects" :key="item.reason" class="km-tag neutral">{{ t(`aiManager.ownVideos.learn.reason.${item.reason}`) }} {{ item.count }}</span></div></div>
          </template>
          <template v-if="learning.repeated.length">
            <div class="own__name">{{ t('aiManager.ownVideos.learn.repeated') }}</div>
            <div class="own__cell"><div><span v-for="item in learning.repeated" :key="`${item.productId}|${item.reason}`" class="km-tag warning">{{ t('aiManager.ownVideos.learn.times', { name: item.name, reason: t(`aiManager.ownVideos.learn.reason.${item.reason}`), count: item.count }) }}</span></div></div>
          </template>
          <p v-if="learning.stopped" class="vg-muted">{{ t('aiManager.ownVideos.learn.stopped', { count: learning.stopped }) }}</p>
          <p v-if="learning.unsure" class="vg-muted">{{ t('aiManager.ownVideos.learn.unsure', { count: learning.unsure }) }}</p>
        </div>
        <ul v-if="own.videos.length" class="own__list">
          <li v-for="video in own.videos.slice(0, 8)" :key="video.videoId">
            <span class="km-tag" :class="TONE[video.verdict]">{{ t(`aiManager.ownVideos.verdict.${video.verdict}`) }}</span>
            <div><b :title="video.title">{{ video.title || t('aiManager.videoTail', { tail: video.videoId.slice(-6) }) }}</b><small class="vg-num">{{ day(video.postedAt) }} · {{ t(`aiManager.ownVideos.lines.${video.line}`) }} · {{ t('aiManager.videoTail', { tail: video.videoId.slice(-6) }) }}</small></div>
            <span class="vg-num own__res">{{ t('aiManager.ownVideos.result', { orders: video.orders, spend: formatMoney(video.spend, currency), roi: video.roi }) }}</span>
          </li>
        </ul>
      </template>
      <p v-else class="vg-muted">{{ t('aiManager.ownVideos.empty') }}</p>
    </div>
  </div>
</template>

<style scoped>
.own__sum { margin: 0 0 12px; }
.own__table .is-num { text-align: right; }
.own__learn { display: grid; grid-template-columns: 160px minmax(0, 1fr); gap: 10px 16px; margin: 16px 0 0; padding-top: 12px; border-top: 1px solid var(--km-border); }
.own__learn h4, .own__learn p { grid-column: 1 / -1; margin: 0; }
.own__learn h4 { font-size: 14px; font-weight: 600; color: var(--km-text); }
.own__name { display: flex; flex-direction: column; color: var(--km-text); }
.own__name small { color: var(--km-muted); }
.own__cell { display: flex; flex-direction: column; justify-content: center; gap: 8px; }
.own__cell > div { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.own__cell b { margin-right: 4px; font-weight: 500; color: var(--km-body); }
@media (max-width: 640px) { .own__learn { grid-template-columns: minmax(0, 1fr); } }
.own__list { margin: 12px 0 0; padding: 0; list-style: none; }
.own__list li { display: grid; grid-template-columns: 76px minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 10px 0; border-top: 1px solid var(--km-border); }
.own__list li > div { display: flex; flex-direction: column; min-width: 0; }
.own__list b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; color: var(--km-text); }
.own__list small, .own__res { color: var(--km-muted); }
.own__list .km-tag { justify-self: start; }
</style>
