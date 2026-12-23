<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { ChevronRight, ListTodo, Package, Store } from 'lucide-vue-next'
import type { AiManagerTopFix } from '../../../../../shared/aiManager'
import { formatMoney, imgSrc, type useAiManager } from './useAiManager'

/** 今天最该改的：没填成本、断货、发货慢、差评、主图没人点，按影响的成交额排最多 3 件；没有问题整块不显示 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t, locale } = useI18n()
const router = useRouter()
const { state } = props.manager

const items = computed(() => state.value?.topFixes?.items || [])
const isShop = (item: AiManagerTopFix) => item.kind === 'slow_dispatch' || item.kind === 'bad_reviews'
const words = (item: AiManagerTopFix) => t(`aiManager.topFixes.text.${item.text}`, Object.fromEntries(Object.entries(item.params).map(([key, value]) => [key, value.toLocaleString(locale.value)])))
const hideBroken = (event: Event) => { (event.target as HTMLImageElement).style.visibility = 'hidden' }
</script>

<template>
  <div v-if="items.length" class="aim-card" data-testid="ai-manager-top-fixes">
    <div class="aim-card__hd">
      <h3><ListTodo :size="18" /> {{ t('aiManager.topFixes.title') }}</h3>
      <span class="aim-card__meta">{{ t('aiManager.topFixes.meta') }}</span>
    </div>
    <ul class="aim-card__bd fixes">
      <li v-for="item in items" :key="item.id" :data-testid="`ai-manager-top-fix-${item.kind}`">
        <span class="aim-thumb"><img v-if="item.imageUrl" :src="imgSrc(item.imageUrl)" alt="" loading="lazy" @error="hideBroken" /><component :is="isShop(item) ? Store : Package" v-else :size="18" /></span>
        <div class="fixes__what">
          <div class="fixes__name">
            <b :title="item.subject">{{ item.subject }}</b>
            <span class="vg-pill" :class="item.kind === 'stock_out' ? 'vg-pill--red' : 'vg-pill--amber'">{{ t(`aiManager.topFixes.kind.${item.kind}`) }}</span>
            <small v-if="item.shops.length" :title="item.shops.join(' · ')">{{ item.shops.join(' · ') }}</small>
          </div>
          <p>{{ words(item) }}</p>
        </div>
        <div class="fixes__money"><small>{{ t(`aiManager.topFixes.amount.${item.amountKind}`) }}</small><b class="vg-num">{{ formatMoney(item.amount, state?.topFixes?.currency) }}</b></div>
        <button type="button" class="vg-btn vg-btn--sm" @click="router.push(item.route)">{{ t(`aiManager.topFixes.go.${item.kind}`) }} <ChevronRight :size="14" /></button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
/* 三行共用一套列宽：金额、按钮上下对齐 */
.fixes { display: grid !important; grid-template-columns: 40px minmax(0, 1fr) auto auto; column-gap: 16px; margin: 0; list-style: none; }
.fixes li { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; align-items: center; padding: 12px 0; border-top: 1px solid var(--km-line); }
.fixes li:first-child { padding-top: 0; border-top: 0; }
.fixes li:last-child { padding-bottom: 0; }
.fixes__what { min-width: 0; }
.fixes__name { display: flex; align-items: center; gap: 8px; min-width: 0; }
.fixes__name .vg-pill { flex: none; }
.fixes__name b { overflow: hidden; font-size: 14px; font-weight: 600; color: var(--km-text); white-space: nowrap; text-overflow: ellipsis; }
.fixes__name small { flex: 0 1 auto; min-width: 60px; overflow: hidden; font-size: var(--km-size-caption); color: var(--km-muted); white-space: nowrap; text-overflow: ellipsis; }
.fixes p { margin: 4px 0 0; font-size: 13px; line-height: 1.5; color: var(--km-body); }
.fixes__money { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; white-space: nowrap; }
.fixes__money small { font-size: var(--km-size-caption); color: var(--km-muted); }
.fixes__money b { font-size: 14px; font-weight: 600; color: var(--km-text); }
.fixes .vg-btn { justify-content: center; width: 100%; }
@media (max-width: 760px) {
  .fixes { grid-template-columns: 40px minmax(0, 1fr) auto; }
  .fixes li { row-gap: 8px; }
  .fixes__what { grid-column: 2 / -1; }
  .fixes__money { grid-column: 2; align-items: flex-start; }
}
</style>
