<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { Package, Rocket, ShieldCheck, Wrench, OctagonX, ChevronRight } from 'lucide-vue-next'
import { AI_MANAGER_QUADRANTS, type AiManagerQuadrant } from '../../../../../shared/aiManager'
import { currencyTag, formatMoney, imgSrc, readableIds, sparkPoints, type useAiManager } from './useAiManager'

/** 商品投放策略：四类（放量 / 维持 / 优化 / 止损）+ 每个商品的数字和 AI 优化建议 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager>; compact?: boolean }>()
const { t } = useI18n()
const router = useRouter()
const { state } = props.manager

const insights = computed(() => state.value?.insights)
const cur = computed(() => currencyTag(state.value?.stats.currency))
const filter = ref<AiManagerQuadrant | ''>('')
const ICON = { scale: Rocket, keep: ShieldCheck, fix: Wrench, stop: OctagonX }
const rows = computed(() => {
  const list = insights.value?.products || []
  const picked = filter.value ? list.filter((item) => item.quadrant === filter.value) : list
  return props.compact ? picked.slice(0, 5) : picked
})
const failed = ref(new Set<string>())
const pick = (key: AiManagerQuadrant) => {
  if (props.compact) return router.replace({ query: { tab: 'products' } })
  filter.value = filter.value === key ? '' : key
}
const roiText = (value: number) => (value ? value.toFixed(2) : '—')
</script>

<template>
  <div class="aim-card aim-products" data-testid="ai-manager-products">
    <div class="aim-card__hd">
      <h3><Package :size="18" /> {{ t('aiManager.products.title') }}</h3>
      <span class="aim-card__meta">{{ t('aiManager.products.meta') }}</span>
      <button v-if="compact && insights?.products.length" type="button" class="vg-link aim-card__right" @click="router.replace({ query: { tab: 'products' } })">{{ t('aiManager.products.all', { count: insights.products.length }) }} <ChevronRight :size="14" /></button>
    </div>
    <div class="aim-card__bd">
      <template v-if="insights?.products.length">
        <div class="aim-products__quads">
          <button v-for="key in AI_MANAGER_QUADRANTS" :key="key" type="button" class="aim-quad" :class="[`aim-quad--${key}`, { 'is-active': filter === key }]" :data-testid="`ai-manager-quad-${key}`" @click="pick(key)">
            <span class="aim-quad__icon"><component :is="ICON[key]" :size="20" :stroke-width="1.8" /></span>
            <span class="aim-quad__name">{{ t(`aiManager.products.quad.${key}`) }}</span>
            <b class="vg-num">{{ insights.quadrants[key] }}</b>
            <small>{{ t(`aiManager.products.quadHint.${key}`) }}</small>
          </button>
        </div>
        <div class="aim-products__wrap" :class="{ 'is-fixed': !compact }">
          <table class="aim-table">
            <thead>
              <tr>
                <th>{{ t('aiManager.products.col.product') }}</th>
                <th>{{ t('aiManager.products.col.type') }}</th>
                <th class="is-right">ROI</th>
                <th class="is-right">{{ t('aiManager.products.col.spend') }}{{ cur }}</th>
                <th v-if="!compact" class="is-right">{{ t('aiManager.products.col.revenue') }}{{ cur }}</th>
                <th v-if="!compact" class="is-right">{{ t('aiManager.products.col.orders') }}</th>
                <th class="aim-products__trend">{{ t('aiManager.products.col.trend') }}</th>
                <th>{{ t('aiManager.products.col.plan') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in rows" :key="item.productId">
                <td>
                  <span class="aim-products__name">
                    <span class="aim-thumb">
                      <img v-if="item.imageUrl && !failed.has(item.productId)" :src="imgSrc(item.imageUrl)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="failed = new Set([...failed, item.productId])" />
                      <Package v-else :size="16" />
                    </span>
                    <span class="aim-products__text"><b :title="item.name">{{ item.name || item.productId }}</b><small v-if="!compact" class="vg-num">{{ t('aiManager.products.creatives', { count: item.creatives }) }}</small></span>
                  </span>
                </td>
                <td><span class="aim-pill-quad" :class="`aim-pill-quad--${item.quadrant}`">{{ t(`aiManager.products.quad.${item.quadrant}`) }}</span></td>
                <td class="is-right vg-num">
                  <b :class="item.breakEvenRoi ? (item.roi >= item.breakEvenRoi ? 'is-up' : 'is-down') : ''">{{ roiText(item.roi) }}</b>
                  <small v-if="item.breakEvenRoi" class="aim-products__be" :title="item.breakEvenGuess ? t('ai.perf.guessNote') : undefined">{{ t('aiManager.products.be', { roi: `${item.breakEvenGuess ? '≈' : ''}${item.breakEvenRoi.toFixed(2)}` }) }}</small>
                </td>
                <td class="is-right vg-num">{{ formatMoney(item.spend) }}</td>
                <td v-if="!compact" class="is-right vg-num">{{ formatMoney(item.revenue) }}</td>
                <td v-if="!compact" class="is-right vg-num">{{ item.orders }}</td>
                <td class="aim-products__trend">
                  <svg class="aim-products__spark" viewBox="0 0 80 28" preserveAspectRatio="none" aria-hidden="true">
                    <polyline :points="sparkPoints(item.trend, 80, 28)" fill="none" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />
                  </svg>
                </td>
                <td class="aim-products__plan" :class="{ 'is-proposal': item.planFromProposal }">{{ readableIds(item.plan, t) }}</td>
              </tr>
              <tr v-if="!rows.length"><td :colspan="compact ? 6 : 8" class="aim-products__none">{{ t('aiManager.products.none') }}</td></tr>
            </tbody>
          </table>
        </div>
        <button v-if="!compact && filter" type="button" class="vg-link aim-products__clear" @click="filter = ''">{{ t('aiManager.products.clear') }}</button>
      </template>
      <p v-else class="vg-muted aim-products__empty">{{ t('aiManager.products.empty') }}</p>
    </div>
  </div>
</template>

<style scoped>
.aim-products__quads { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 14px; }
.aim-quad { --q: var(--km-brand); display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 6px 8px; padding: 14px 16px; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); color: var(--km-text); font: inherit; text-align: left; cursor: pointer; transition: border-color var(--km-fast) var(--km-ease), background var(--km-fast) var(--km-ease); }
.aim-quad:hover { border-color: var(--km-control); }
/* 选中：品牌绿描边 + 浅底（再点一次取消筛选） */
.aim-quad.is-active { border-color: var(--km-brand); background: color-mix(in srgb, var(--km-brand) 6%, var(--km-panel)); }
.aim-quad--scale { --q: var(--km-success); }
.aim-quad--keep { --q: var(--km-info); }
.aim-quad--fix { --q: var(--km-warning); }
.aim-quad--stop { --q: var(--km-danger); }
/* 四种策略只有图标着色，数字白色 */
.aim-quad__icon { display: grid; place-items: center; width: 20px; height: 20px; color: var(--q); }
.aim-quad__name { font-size: 14px; font-weight: 500; color: var(--km-body); }
.aim-quad b { font-size: 24px; font-weight: var(--km-weight-metric); color: var(--km-text); font-variant-numeric: tabular-nums; }
.aim-quad small { grid-column: 1 / -1; font-size: var(--km-size-caption); color: var(--km-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.aim-products__wrap { overflow-x: auto; container-type: inline-size; }
/* 卡片很窄时先收起趋势线，别让建议那列被挤出去 */
@container (max-width: 600px) { .aim-products__trend { display: none; } }
/* 商品标签页：四类卡和表头不动，只滚商品列表 */
/* 总览里的窄表：收一点商品名和建议的宽度，不出横向滚动条 */
.aim-products__wrap:not(.is-fixed) .aim-products__text b { max-width: 130px; }
.aim-products__wrap:not(.is-fixed) .aim-products__spark { width: 60px; }
.aim-products__wrap:not(.is-fixed) .aim-products__plan { min-width: 110px; }
.aim-products__wrap.is-fixed { max-height: max(320px, calc(100vh - 460px)); overflow-y: auto; overscroll-behavior: contain; }
.aim-products__wrap.is-fixed thead th { position: sticky; top: 0; z-index: 1; }
.aim-products__name { display: flex; align-items: center; gap: 10px; min-width: 150px; }
.aim-products__text { display: flex; flex-direction: column; min-width: 0; }
.aim-products__text b { max-width: 220px; overflow: hidden; color: var(--km-text); font-weight: 600; white-space: nowrap; text-overflow: ellipsis; }
.aim-products__text small, .aim-products__be { display: block; white-space: nowrap; font-size: var(--km-size-caption); color: var(--km-muted); }
/* 趋势线：低饱和青绿 */
.aim-products__spark { width: 80px; height: 28px; stroke: color-mix(in srgb, var(--km-chart-1) 65%, var(--km-muted)); }
.aim-products__plan { min-width: 160px; font-size: 13px; line-height: 1.5; color: var(--km-body); }
.aim-products__plan.is-proposal { color: var(--km-text); }
.aim-products__none { padding: 28px 12px; text-align: center; color: var(--theme-text-muted); }
.aim-products__clear { align-self: flex-start; margin-top: 10px; font-size: 12px; }
.aim-products__empty { margin: 0; font-size: 13px; line-height: 1.6; }
@media (max-width: 760px) { .aim-products__quads { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
