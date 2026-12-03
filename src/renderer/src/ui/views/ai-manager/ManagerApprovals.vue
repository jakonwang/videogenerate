<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { CheckCheck, Loader2 } from 'lucide-vue-next'
import type { AiManagerProposal } from '../../../../../shared/aiManager'
import ProposalCard from './ProposalCard.vue'
import type { useAiManager } from './useAiManager'

/** 待批准：按区域筛，一条一卡片，可以全部同意 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { state, busy, approveAll, approve, skip } = props.manager

type Filter = 'all' | 'launch' | 'content' | 'publish' | 'ads' | 'reminder' | 'over'
const filter = ref<Filter>('all')
const open = computed(() => state.value?.pending || [])
const matches = (item: AiManagerProposal, key: Filter) => {
  if (key === 'all') return true
  if (key === 'reminder') return item.tool === 'reminder'
  if (key === 'over') return item.waitReason === 'over_limit' || item.waitReason === 'over_monthly_cap'
  return item.tool !== 'reminder' && item.area === key
}
const filters = computed(() => (['all', 'ads', 'launch', 'content', 'publish', 'reminder', 'over'] as Filter[])
  .map((key) => ({ key, count: open.value.filter((item) => matches(item, key)).length }))
  .filter((item) => item.key === 'all' || item.count))
const list = computed(() => open.value.filter((item) => matches(item, filter.value)))
const pendingCount = computed(() => open.value.filter((item) => item.status === 'pending').length)
</script>

<template>
  <section class="aim-ap" data-testid="ai-manager-approvals">
    <div class="vg-toolbar">
      <div class="aim-ap__chips">
        <button v-for="item in filters" :key="item.key" type="button" class="aim-ap__chip" :class="{ 'is-active': filter === item.key }" @click="filter = item.key">
          {{ t(`aiManager.chip.${item.key}`) }} {{ item.count }}
        </button>
      </div>
      <span class="vg-toolbar__spacer"></span>
      <span class="vg-muted aim-ap__hint">{{ t('aiManager.stats.expire') }}</span>
      <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="!pendingCount || Boolean(busy)" data-testid="ai-manager-approvals-all" @click="approveAll">
        <Loader2 v-if="busy === 'all'" :size="14" class="vg-spin" /><CheckCheck v-else :size="14" /> {{ t('aiManager.approveAllCount', { count: pendingCount }) }}
      </button>
    </div>

    <div v-if="list.length" class="aim-ap__list">
      <ProposalCard v-for="item in list" :key="item.id" :item="item" :busy="busy" @approve="approve(item.id)" @skip="skip(item.id)" />
    </div>
    <div v-else class="vg-empty aim-ap__empty">
      <span class="vg-empty__icon"><CheckCheck :size="22" /></span>
      <p>{{ t('aiManager.approvals.empty') }}</p>
    </div>

    <template v-if="state?.recentDecided.length">
      <h4 class="aim-ap__subhead">{{ t('aiManager.approvals.decided') }}</h4>
      <div class="aim-ap__list">
        <ProposalCard v-for="item in state.recentDecided" :key="item.id" :item="item" :busy="busy" compact />
      </div>
    </template>
  </section>
</template>

<style scoped>
.aim-ap { display: flex; flex-direction: column; gap: 12px; }
.aim-ap__chips { display: flex; flex-wrap: wrap; gap: 6px; }
.aim-ap__chip { height: 28px; padding: 0 11px; border: 1px solid var(--theme-border-control); border-radius: 999px; background: none; color: var(--theme-text-muted); font: inherit; font-size: 12.5px; cursor: pointer; }
.aim-ap__chip.is-active { border-color: color-mix(in srgb, var(--vg-accent) 55%, transparent); background: var(--vg-accent-soft); color: var(--theme-control-selected-text, var(--vg-accent)); }
.aim-ap__hint { font-size: 12px; }
.aim-ap__list { display: flex; flex-direction: column; gap: 10px; }
.aim-ap__empty { padding: 40px 0; }
.aim-ap__subhead { margin: 8px 0 0; font-size: 13px; color: var(--theme-text-muted); }
</style>
