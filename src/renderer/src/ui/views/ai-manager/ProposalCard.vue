<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { AlertTriangle, ArrowRight, Bell, Check, Film, ShoppingBag, Upload, Loader2, RotateCcw, Send, ShieldCheck, TrendingDown, TrendingUp, Undo2, X } from 'lucide-vue-next'
import type { AiManagerProposal } from '../../../../../shared/aiManager'
import { AREA_TONE } from './useAiManager'

/** 一条待批准：做什么、为什么（带数字）、改前改后、受什么限制、能不能撤销 */
const props = defineProps<{ item: AiManagerProposal; busy: string; compact?: boolean }>()
const emit = defineEmits<{ approve: []; skip: [] }>()
const { t } = useI18n()
const router = useRouter()

const icon = computed(() => ({ variants: Film, publish_drafts: Send, ads_stop_loss: TrendingDown, ads_scale_up: TrendingUp, launch_product: ShoppingBag, publish_submit: Upload, clone_video: Film, reminder: Bell }[props.item.tool]))
const waitTone: Record<string, string> = { paused_after_errors: 'vg-pill--amber', over_limit: 'vg-pill--amber', over_monthly_cap: 'vg-pill--amber', reminder: 'vg-pill--red', needs_approval: '', suggest_mode: '' }
const locked = computed(() => Boolean(props.busy))
const isRunning = computed(() => props.item.status === 'running' || props.busy === props.item.id)
</script>

<template>
  <article class="aim-prop" :class="[`is-${item.status}`, { 'is-risk': item.tool === 'ads_stop_loss' || item.tool === 'reminder', 'is-compact': compact }]" :data-testid="`ai-manager-proposal-${item.tool}`">
    <span v-if="!compact" class="aim-prop__icon"><component :is="icon" :size="18" /></span>
    <div class="aim-prop__body">
      <h5>
        <span class="aim-prop__title">{{ item.title }}</span>
        <span class="vg-pill" :class="AREA_TONE[item.area]">{{ t(`aiManager.area.${item.area}`) }}</span>
        <span v-if="!compact || item.waitReason.startsWith('over') || item.waitReason === 'paused_after_errors'" class="vg-pill" :class="waitTone[item.waitReason]">{{ t(`aiManager.wait.${item.waitReason}`) }}</span>
      </h5>
      <p class="aim-prop__why">{{ item.reason }}</p>
      <div v-if="!compact" class="aim-prop__meta">
        <span v-if="item.change" class="aim-prop__change vg-num">{{ item.change.label }} <s>{{ item.change.from }}</s><ArrowRight :size="12" />{{ item.change.to }}</span>
        <span v-if="item.guard"><ShieldCheck :size="13" />{{ item.guard }}</span>
        <span v-if="item.tool !== 'reminder'"><Undo2 :size="13" />{{ item.undoable ? t('aiManager.prop.undoable') : t('aiManager.prop.notUndoable') }}</span>
      </div>
      <p v-if="item.status === 'failed'" class="aim-prop__error"><AlertTriangle :size="13" /> {{ item.error }}</p>
    </div>
    <div class="aim-prop__actions">
      <span v-if="item.queued" class="vg-pill vg-pill--amber" :data-testid="`ai-manager-queued-${item.tool}`">{{ t(item.queued === 'skip' ? 'aiManager.prop.queuedSkip' : 'aiManager.prop.queuedApprove') }}</span>
      <template v-else-if="item.status === 'pending' || item.status === 'failed'">
        <template v-if="item.tool === 'reminder'">
          <button v-if="item.route" type="button" class="vg-btn vg-btn--xs vg-btn--primary" @click="router.push(item.route!)">{{ t('aiManager.prop.goHandle') }}</button>
          <button type="button" class="vg-btn vg-btn--xs" :disabled="locked" @click="emit('approve')"><Check :size="12" /> {{ t('aiManager.prop.gotIt') }}</button>
        </template>
        <template v-else>
          <button type="button" class="vg-btn vg-btn--xs vg-btn--primary" :disabled="locked" :data-testid="`ai-manager-approve-${item.tool}`" @click="emit('approve')">
            <Loader2 v-if="isRunning" :size="12" class="vg-spin" /><RotateCcw v-else-if="item.status === 'failed'" :size="12" /><Check v-else :size="12" />
            {{ item.status === 'failed' ? t('aiManager.prop.retry') : t('aiManager.prop.approve') }}
          </button>
          <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :disabled="locked" @click="emit('skip')"><X :size="12" /> {{ t('aiManager.prop.skip') }}</button>
        </template>
      </template>
      <span v-else-if="item.status === 'running'" class="vg-muted aim-prop__state"><Loader2 :size="12" class="vg-spin" /> {{ t('aiManager.prop.doing') }}</span>
      <span v-else class="vg-pill" :class="item.status === 'done' ? 'vg-pill--green' : ''">{{ t(`aiManager.status.${item.status}`) }}</span>
    </div>
  </article>
</template>

<style scoped>
.aim-prop { display: grid; grid-template-columns: 38px minmax(0, 1fr) auto; gap: 14px; align-items: start; padding: 14px 16px; border: 1px solid var(--theme-border); border-radius: 12px; background: var(--theme-panel); }
.aim-prop.is-compact { grid-template-columns: minmax(0, 1fr) auto; gap: 10px; padding: 10px 12px; background: var(--theme-panel-soft); }
.aim-prop.is-risk { border-left: 3px solid var(--vg-amber, #f59e0b); }
.aim-prop.is-skipped, .aim-prop.is-acknowledged, .aim-prop.is-done, .aim-prop.is-expired { opacity: .6; }
.aim-prop__icon { display: grid; place-items: center; width: 38px; height: 38px; border: 1px solid color-mix(in srgb, var(--vg-accent) 22%, transparent); border-radius: 10px; background: color-mix(in srgb, var(--vg-accent) 14%, var(--theme-panel)); color: var(--vg-accent); }
.aim-prop__body { min-width: 0; }
.aim-prop h5 { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 4px; font-size: 14px; font-weight: 600; color: var(--theme-text); }
.aim-prop.is-compact h5 { font-size: 13px; }
.aim-prop__title { min-width: 0; overflow-wrap: anywhere; }
.aim-prop__why { margin: 0 0 8px; font-size: 12.5px; line-height: 1.6; color: var(--theme-text-secondary); }
.aim-prop.is-compact .aim-prop__why { margin: 0; font-size: 12px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.aim-prop__meta { display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 12px; color: var(--theme-text-muted); }
.aim-prop__meta > span { display: inline-flex; align-items: center; gap: 5px; }
.aim-prop__change { padding: 2px 8px; border: 1px solid var(--theme-border); border-radius: 6px; background: var(--theme-input); color: var(--theme-text) !important; }
.aim-prop__change s { color: var(--theme-text-muted); }
.aim-prop__error { display: flex; align-items: center; gap: 5px; margin: 6px 0 0; color: var(--vg-red); font-size: 12px; }
.aim-prop__actions { display: flex; flex-direction: column; align-items: stretch; gap: 6px; min-width: 84px; }
.aim-prop.is-compact .aim-prop__actions { flex-direction: row; min-width: 0; }
.aim-prop__state { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; }
@media (max-width: 700px) {
  .aim-prop { grid-template-columns: minmax(0, 1fr); }
  .aim-prop__icon { display: none; }
  .aim-prop__actions { flex-direction: row; flex-wrap: wrap; }
}
</style>
