<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { Bell, CheckCheck, ListChecks, Loader2, Package, ShieldCheck } from 'lucide-vue-next'
import type { AiManagerArea, AiManagerProposal } from '../../../../../shared/aiManager'
import ApprovalRow from './ApprovalRow.vue'
import { imgSrc, proposalRoute, readableIds, type useAiManager } from './useAiManager'

/** 待批准：左边按类分组、一行一条；同类提醒合并；右边汇总、规矩、最近决定 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const router = useRouter()
const { state, busy, approvable, heldNotes, approveAll, approve, skip } = props.manager

type Filter = 'all' | 'launch' | 'content' | 'publish' | 'ads' | 'creators' | 'reminder' | 'over'
const filter = ref<Filter>('all')
const open = computed(() => state.value?.pending || [])
const isReminder = (item: AiManagerProposal) => item.tool === 'reminder'
const matches = (item: AiManagerProposal, key: Filter) => {
  if (key === 'all') return true
  if (key === 'reminder') return isReminder(item)
  if (key === 'over') return item.waitReason === 'over_limit' || item.waitReason === 'over_monthly_cap'
  return !isReminder(item) && item.area === key
}
const filters = computed(() => (['all', 'ads', 'launch', 'content', 'publish', 'creators', 'reminder', 'over'] as Filter[])
  .map((key) => ({ key, count: open.value.filter((item) => matches(item, key)).length }))
  .filter((item) => item.key === 'all' || item.count))
const list = computed(() => open.value.filter((item) => matches(item, filter.value)))

/* 分组：投放、上新、出素材、发布，提醒放最后 */
const AREAS: AiManagerArea[] = ['ads', 'creators', 'launch', 'content', 'publish']
const groups = computed(() => AREAS
  .map((area) => ({ area, items: list.value.filter((item) => !isReminder(item) && item.area === area) }))
  .filter((group) => group.items.length))

/* 没填成本的提醒：两条以上合成一行，下面小表逐个填 */
const reminders = computed(() => list.value.filter(isReminder))
const costItems = computed(() => reminders.value.filter((item) => item.key.startsWith('cost:')))
const mergeCost = computed(() => costItems.value.length >= 2)
const otherReminders = computed(() => (mergeCost.value ? reminders.value.filter((item) => !item.key.startsWith('cost:')) : reminders.value))
const costName = (item: AiManagerProposal) => item.productName || item.title.match(/「([^」]+)」/)?.[1] || item.title
const costValue = (item: AiManagerProposal) => item.evidence?.metrics[0]?.value || ''
const costTotal = computed(() => {
  const first = costValue(costItems.value[0] || ({} as AiManagerProposal))
  const unit = first.replace(/[\d.,\s-]/g, '').trim()
  const sum = costItems.value.reduce((total, item) => total + (Number(costValue(item).replace(/[^\d.-]/g, '')) || 0), 0)
  return `${Math.round(sum).toLocaleString()} ${unit}`.trim()
})
/** 直接打开 GMV MAX 里这件商品的成本编辑；合并行先开花钱最多的那件 */
const costItemRoute = (item: AiManagerProposal) => proposalRoute(item)!
const costRoute = computed(() => {
  const top = [...costItems.value].sort((a, b) => (Number(costValue(b).replace(/[^\d.-]/g, '')) || 0) - (Number(costValue(a).replace(/[^\d.-]/g, '')) || 0))[0]
  return top ? costItemRoute(top) : undefined
})
const costFailed = ref(new Set<string>())
const ackAllCost = async () => {
  for (const item of costItems.value.filter((entry) => entry.status === 'pending')) await approve(item.id)
}

/* 右侧汇总 */
const toApprove = computed(() => open.value.filter((item) => !isReminder(item) && item.status === 'pending'))
const reminderCount = computed(() => open.value.filter(isReminder).length)
const undoableCount = computed(() => toApprove.value.filter((item) => item.undoable).length)
const EXPIRE_HOURS = 48
const hoursLeft = computed(() => {
  const soonest = Math.min(...open.value.filter((item) => item.status === 'pending').map((item) => item.expiresAt))
  return Number.isFinite(soonest) ? Math.max(1, Math.round((soonest - Date.now()) / 3_600_000)) : 0
})
const timePct = computed(() => Math.min(100, Math.round((hoursLeft.value / EXPIRE_HOURS) * 100)))
const stats = computed(() => state.value?.stats)
const taskCap = computed(() => state.value?.settings.goals.monthlyTaskCap || 0)
/** 护栏只在右侧写一次，不在每条里重复 */
const rules = computed(() => [...new Set(open.value.flatMap((item) => String(item.guard || '').split(/[；;]/)).map((text) => text.trim()).filter(Boolean))].slice(0, 6))
const decided = computed(() => (state.value?.recentDecided || []).slice(0, 6))
</script>

<template>
  <section class="aim-ap" data-testid="ai-manager-approvals">
    <div class="aim-card aim-ap__main">
      <div class="aim-ap__hd">
        <div class="aim-ap__chips">
          <button v-for="item in filters" :key="item.key" type="button" class="aim-ap__chip" :class="{ 'is-active': filter === item.key }" @click="filter = item.key">
            {{ t(`aiManager.chip.${item.key}`) }} {{ item.count }}
          </button>
        </div>
        <span class="aim-ap__sort">{{ t('aiManager.approvals.sortHint') }}</span>
      </div>

      <template v-if="list.length">
        <template v-for="group in groups" :key="group.area">
          <div class="aim-ap__band"><i></i>{{ t(`aiManager.area.${group.area}`) }} · {{ t('aiManager.approvals.groupCount', { count: group.items.length }) }}</div>
          <ApprovalRow v-for="item in group.items" :key="item.id" :item="item" :busy="busy" @approve="(options) => approve(item.id, options)" @skip="skip(item.id)" />
        </template>

        <template v-if="reminders.length">
          <div class="aim-ap__band is-amber"><i></i>{{ t('aiManager.chip.reminder') }} · {{ t('aiManager.approvals.groupCount', { count: reminders.length }) }}<small v-if="mergeCost">{{ t('aiManager.approvals.merged') }}</small></div>
          <template v-if="mergeCost">
            <div class="aim-ap__cost" data-testid="ai-manager-cost-group">
              <span class="aim-ap__bell"><Bell :size="20" /></span>
              <div class="aim-ap__what">
                <b>{{ t('aiManager.approvals.costGroup', { count: costItems.length }) }}<span class="aim-tag aim-tag--amber">{{ t('aiManager.chip.reminder') }}</span></b>
                <p>{{ t('aiManager.approvals.costWhy') }}</p>
              </div>
              <div class="aim-ap__ev vg-num"><span>{{ t('aiManager.approvals.costTotal') }} <b>{{ costTotal }}</b></span></div>
              <div class="aim-ap__btns">
                <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="Boolean(busy)" @click="ackAllCost">{{ t('aiManager.approvals.allGotIt') }}</button>
                <button v-if="costRoute" type="button" class="vg-btn vg-btn--sm vg-btn--primary" @click="router.push(costRoute!)">{{ t('aiManager.approvals.fillCost') }}</button>
              </div>
            </div>
            <div class="aim-ap__mini vg-num">
              <div v-for="item in costItems" :key="item.id">
                <span class="aim-ap__thumb">
                  <img v-if="item.imageUrl && !costFailed.has(item.id)" :src="imgSrc(item.imageUrl)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="costFailed = new Set([...costFailed, item.id])" />
                  <Package v-else :size="14" />
                </span>
                <b :title="costName(item)">{{ costName(item) }}</b>
                <span class="aim-ap__amt">{{ costValue(item) }}</span>
                <button type="button" class="vg-btn vg-btn--sm" @click="router.push(costItemRoute(item))">{{ t('aiManager.approvals.fillOne') }}</button>
              </div>
            </div>
          </template>
          <ApprovalRow v-for="item in otherReminders" :key="item.id" :item="item" :busy="busy" @approve="approve(item.id)" @skip="skip(item.id)" />
        </template>
      </template>
      <div v-else class="vg-empty aim-ap__empty">
        <span class="vg-empty__icon"><CheckCheck :size="22" /></span>
        <p>{{ t('aiManager.approvals.empty') }}</p>
      </div>
    </div>

    <aside class="aim-ap__side">
      <div class="aim-card aim-ap__sum">
        <span class="aim-ap__label">{{ t('aiManager.approvals.summary') }}</span>
        <div class="aim-ap__big vg-num">{{ toApprove.length }}<small>{{ t('aiManager.approvals.summaryCount', { remind: reminderCount }) }}</small></div>
        <template v-if="hoursLeft">
          <div class="aim-ap__bar"><i :style="{ width: `${timePct}%` }"></i></div>
          <span class="aim-ap__expire">{{ t('aiManager.approvals.expireIn', { hours: hoursLeft }) }}</span>
        </template>
        <dl class="aim-ap__kv vg-num">
          <template v-if="stats && taskCap"><dt>{{ t('aiManager.stats.tasks') }}</dt><dd>{{ stats.tasksThisMonth }} / {{ taskCap }}</dd></template>
          <dt>{{ t('aiManager.approvals.undoable') }}</dt><dd>{{ t('aiManager.approvals.groupCount', { count: undoableCount }) }}</dd>
        </dl>
        <button type="button" class="vg-btn vg-btn--primary aim-ap__all" :disabled="!approvable.length || Boolean(busy)" data-testid="ai-manager-approvals-all" @click="approveAll">
          <Loader2 v-if="busy === 'all'" :size="14" class="vg-spin" /><CheckCheck v-else :size="14" /> {{ t('aiManager.approveAllCount', { count: approvable.length }) }}
        </button>
        <div v-if="heldNotes.length" class="aim-ap__held" data-testid="ai-manager-held-note"><p v-for="note in heldNotes" :key="note.key">{{ t(`aiManager.bulk.solo.${note.key}`, { count: note.count }) }}</p></div>
      </div>

      <div v-if="rules.length" class="aim-card">
        <div class="aim-ap__side-hd"><ShieldCheck :size="16" /> {{ t('aiManager.approvals.rules') }}</div>
        <ul class="aim-ap__rules">
          <li v-for="rule in rules" :key="rule"><ShieldCheck :size="14" />{{ rule }}</li>
        </ul>
      </div>

      <div v-if="decided.length" class="aim-card">
        <div class="aim-ap__side-hd"><ListChecks :size="16" /> {{ t('aiManager.approvals.decided') }}</div>
        <div class="aim-ap__decided">
          <div v-for="item in decided" :key="item.id">
            <span :title="readableIds(item.title, t)">{{ readableIds(item.title, t) }}</span>
            <span class="vg-pill" :class="{ 'vg-pill--green': item.status === 'done' }">{{ item.doneToday ? t('aiManager.bulk.doneToday') : t(`aiManager.status.${item.status}`) }}</span>
          </div>
        </div>
      </div>
    </aside>
  </section>
</template>

<style scoped>
.aim-ap { display: grid; grid-template-columns: minmax(0, 8fr) minmax(280px, 4fr); gap: 16px; align-items: start; }
.aim-ap__main { overflow: hidden; }
.aim-ap__hd { display: flex; align-items: center; gap: 10px; padding: 14px 18px; border-bottom: 1px solid var(--theme-divider); }
.aim-ap__chips { display: flex; flex-wrap: wrap; gap: 6px; }
.aim-ap__chip { height: 28px; padding: 0 12px; border: 1px solid var(--theme-border-control); border-radius: 999px; background: none; color: var(--theme-text-muted); font: inherit; font-size: 13px; cursor: pointer; }
.aim-ap__chip.is-active { border-color: color-mix(in srgb, var(--vg-accent) 55%, transparent); background: var(--vg-accent-soft); color: var(--theme-control-selected-text, var(--vg-accent)); font-weight: 600; }
.aim-ap__sort { margin-left: auto; font-size: 13px; color: var(--theme-text-muted); }

/* 分组色带 */
.aim-ap__band { --c: var(--theme-text-secondary); display: flex; align-items: center; gap: 8px; padding: 8px 18px; border-bottom: 1px solid var(--theme-divider); background: none; font-size: 13px; font-weight: 700; color: var(--theme-text-secondary); }
.aim-ap__band.is-amber { --c: var(--sem-amber); }
.aim-ap__band i { width: 8px; height: 8px; border-radius: 50%; background: var(--c); }
.aim-ap__band small { margin-left: auto; font-weight: 400; color: var(--theme-text-muted); }

/* 合并后的成本提醒：列宽和 ApprovalRow 一致 */
.aim-ap__cost { display: grid; grid-template-columns: 52px minmax(0, 1fr) 220px 176px; gap: 16px; align-items: center; padding: 14px 18px 10px; }
.aim-ap__bell { display: grid; place-items: center; width: 52px; height: 52px; border: 1px solid color-mix(in srgb, var(--vg-amber, #f59e0b) 30%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--vg-amber, #f59e0b) 8%, var(--theme-panel)); color: var(--vg-amber, #f59e0b); }
.aim-ap__what { min-width: 0; }
.aim-ap__what b { display: flex; align-items: center; gap: 6px; font-size: 14px; color: var(--theme-text); }
.aim-ap__what .aim-tag { height: 18px; font-size: 12px; }
.aim-ap__what p { margin: 3px 0 0; font-size: 13px; color: var(--theme-text-muted); }
.aim-ap__ev span { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; color: var(--theme-text-muted); white-space: nowrap; }
.aim-ap__ev b { color: var(--theme-text); }
.aim-ap__btns { display: flex; justify-content: flex-end; gap: 6px; }
.aim-ap__mini { margin: 0 18px 14px 86px; border: 1px solid var(--theme-divider); border-radius: 8px; overflow: hidden; }
.aim-ap__mini > div { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto 64px; align-items: center; gap: 12px; padding: 7px 12px; border-bottom: 1px solid var(--theme-divider); font-size: 13px; }
.aim-ap__mini > div:last-child { border-bottom: 0; }
.aim-ap__mini b { overflow: hidden; color: var(--theme-text); font-weight: 600; white-space: nowrap; text-overflow: ellipsis; }
.aim-ap__mini .vg-btn { justify-self: end; }
.aim-ap__thumb { display: grid; place-items: center; width: 30px; height: 30px; overflow: hidden; border: 1px solid var(--theme-border); border-radius: 6px; background: var(--theme-panel-soft); color: var(--theme-text-muted); }
.aim-ap__thumb img { width: 100%; height: 100%; object-fit: cover; }
.aim-ap__amt { color: var(--theme-text-muted); }
.aim-ap__empty { padding: 48px 0; }

/* 右侧 */
.aim-ap__side { position: sticky; top: 12px; display: flex; flex-direction: column; gap: 16px; }
.aim-ap__sum { padding: 18px; }
.aim-ap__label { font-size: 13px; color: var(--theme-text-muted); }
.aim-ap__big { display: flex; align-items: baseline; gap: 8px; margin-top: 2px; font-size: 30px; font-weight: 800; line-height: 1.15; color: var(--theme-text); }
.aim-ap__big small { font-size: 14px; font-weight: 500; color: var(--theme-text-muted); }
.aim-ap__bar { height: 6px; margin-top: 12px; overflow: hidden; border-radius: 3px; background: var(--theme-panel-soft); }
.aim-ap__bar i { display: block; height: 100%; border-radius: 3px; background: var(--sem-amber); }
.aim-ap__expire { display: block; margin-top: 6px; font-size: 12px; color: var(--theme-text-muted); }
.aim-ap__kv { display: grid; grid-template-columns: 1fr auto; gap: 10px 12px; margin: 14px 0 16px; font-size: 13px; }
.aim-ap__kv dt { color: var(--theme-text-muted); }
.aim-ap__kv dd { margin: 0; text-align: right; font-weight: 700; color: var(--theme-text); }
.aim-ap__all { width: 100%; }
.aim-ap__held { margin: 8px 0 0; font-size: var(--km-size-caption); line-height: 1.5; color: var(--km-muted); }
.aim-ap__held p { margin: 0; }
.aim-ap__side-hd { display: flex; align-items: center; gap: 8px; padding: 14px 18px; border-bottom: 1px solid var(--theme-divider); font-size: 14px; font-weight: 800; color: var(--theme-text); }
.aim-ap__side-hd svg { color: var(--km-brand-text); }
.aim-ap__rules { margin: 0; padding: 8px 18px 14px; list-style: none; }
.aim-ap__rules li { display: flex; gap: 8px; margin: 6px 0; font-size: 13px; line-height: 1.5; color: var(--theme-text-secondary); }
.aim-ap__rules li svg { flex: none; margin-top: 2px; color: var(--km-brand-text); }
.aim-ap__decided > div { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; padding: 9px 18px; border-bottom: 1px solid var(--theme-divider); font-size: 13px; color: var(--theme-text-secondary); }
.aim-ap__decided > div:last-child { border-bottom: 0; }
.aim-ap__decided span:first-child { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
@media (max-width: 1100px) {
  .aim-ap { grid-template-columns: minmax(0, 1fr); }
  .aim-ap__side { position: static; }
}
@media (max-width: 900px) {
  .aim-ap__cost { grid-template-columns: 44px minmax(0, 1fr); }
  .aim-ap__bell { width: 44px; height: 44px; }
  .aim-ap__ev, .aim-ap__btns { grid-column: 2; justify-content: flex-start; }
  .aim-ap__mini { margin-left: 18px; }
}
</style>
