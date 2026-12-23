<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { AlertTriangle, ArrowRight, Check, Loader2, RotateCcw, ShieldCheck, X } from 'lucide-vue-next'
import type { AiManagerProposal } from '../../../../../shared/aiManager'
import { AI_MANAGER_TOOL_ICONS } from './toolIcons'
import WaitNote from './WaitNote.vue'
import { imgSrc, proposalRoute, readableIds, problemText } from './useAiManager'

/** 一条待批准：商品图、做什么、为什么、依据数字、预计影响、把握、能不能撤销 */
const props = defineProps<{ item: AiManagerProposal; busy: string; compact?: boolean }>()
const emit = defineEmits<{ approve: []; skip: [] }>()
const { t } = useI18n()
const router = useRouter()

const icon = computed(() => AI_MANAGER_TOOL_ICONS[props.item.tool])
const TAG: Record<string, string> = { ads: 'aim-tag--gray', content: 'aim-tag--gray', publish: 'aim-tag--gray', launch: 'aim-tag--gray', creators: 'aim-tag--gray' }
const tagClass = computed(() => (props.item.tool === 'reminder' ? 'aim-tag--blue' : TAG[props.item.area]))
const tagText = computed(() => (props.item.tool === 'reminder' ? t('aiManager.chip.reminder') : t(`aiManager.area.${props.item.area}`)))
const urgentWait = computed(() => props.item.waitReason.startsWith('over') || ['paused_after_errors', 'braked', 'ads_data_gap'].includes(props.item.waitReason))
/** 停下来的具体原因，直接写在卡片上 */
const waitNote = computed(() => (urgentWait.value && props.item.status === 'pending' ? readableIds(props.item.waitNote, t) : ''))
const showWait = computed(() => props.item.tool !== 'reminder' && (urgentWait.value || !props.compact))
const locked = computed(() => Boolean(props.busy))
const isRunning = computed(() => props.item.status === 'running' || props.busy === props.item.id)
const imageFailed = ref(false)
const confidence = computed(() => props.item.evidence?.confidence || 0)
</script>

<template>
  <article class="aim-prop" :class="[`is-${item.status}`, { 'is-reminder': item.tool === 'reminder', 'is-compact': compact }]" :data-testid="`ai-manager-proposal-${item.tool}`">
    <span v-if="!compact" class="aim-prop__pic" :class="{ 'has-image': item.imageUrl && !imageFailed }">
      <img v-if="item.imageUrl && !imageFailed" :src="imgSrc(item.imageUrl)" :alt="item.productName || ''" loading="lazy" referrerpolicy="no-referrer" @error="imageFailed = true" />
      <component :is="icon" v-else :size="24" />
    </span>
    <div class="aim-prop__body">
      <h5>
        <span class="aim-prop__title" :title="item.title">{{ readableIds(item.title, t) }}</span>
        <span class="aim-tag" :class="tagClass">{{ tagText }}</span>
        <span v-if="showWait" class="vg-pill" :class="{ 'vg-pill--amber': urgentWait }">{{ t(`aiManager.wait.${item.waitReason}`) }}</span>
      </h5>
      <WaitNote v-if="waitNote" :text="waitNote" />
      <p class="aim-prop__why">{{ readableIds(item.reason, t) }}</p>
      <div v-if="!compact && (item.evidence?.metrics.length || item.evidence?.impact || item.change)" class="aim-prop__ev">
        <span v-for="(metric, index) in item.evidence?.metrics || []" :key="index" class="aim-chip">{{ metric.label }} <b :class="metric.tone ? `is-${metric.tone}` : ''">{{ metric.value }}</b></span>
        <span v-if="item.change" class="aim-chip vg-num">{{ item.change.label }} <s>{{ item.change.from }}</s><ArrowRight :size="12" /><b>{{ item.change.to }}</b></span>
        <span v-if="item.evidence?.impact" class="aim-chip aim-prop__impact">{{ item.evidence.impact.label }} <b :class="item.evidence.impact.tone ? `is-${item.evidence.impact.tone}` : ''">{{ item.evidence.impact.value }}</b></span>
      </div>
      <p v-if="!compact && item.guard" class="aim-prop__guard"><ShieldCheck :size="13" /> {{ item.guard }}</p>
      <p v-if="item.status === 'failed'" class="aim-prop__error"><AlertTriangle :size="13" /> {{ problemText(item.error, t) }}</p>
      <p v-if="item.claude" class="aim-prop__claude" :title="item.claude.why" data-testid="ai-manager-claude-note"><span class="vg-pill" :class="item.claude.verdict === 'hold' ? 'vg-pill--amber' : 'vg-pill--violet'">{{ t(`aiManager.claude.${item.claude.verdict}`) }}</span> {{ item.claude.why }}</p>
      <div class="aim-prop__ft">
        <span v-if="item.queued" class="vg-pill vg-pill--amber" :data-testid="`ai-manager-queued-${item.tool}`">{{ t(item.queued === 'skip' ? 'aiManager.prop.queuedSkip' : 'aiManager.prop.queuedApprove') }}</span>
        <template v-else-if="item.status === 'pending' || item.status === 'failed'">
          <template v-if="item.tool === 'reminder'">
            <button v-if="item.route" type="button" class="vg-btn vg-btn--sm vg-btn--primary" @click="router.push(proposalRoute(item)!)">{{ t('aiManager.prop.goHandle') }}</button>
            <button type="button" class="vg-btn vg-btn--sm" :disabled="locked" @click="emit('approve')"><Check :size="13" /> {{ t('aiManager.prop.gotIt') }}</button>
          </template>
          <template v-else>
            <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="locked" :data-testid="`ai-manager-approve-${item.tool}`" @click="emit('approve')">
              <Loader2 v-if="isRunning" :size="13" class="vg-spin" /><RotateCcw v-else-if="item.status === 'failed'" :size="13" /><Check v-else :size="13" />
              {{ item.status === 'failed' ? t('aiManager.prop.retry') : t('aiManager.prop.approve') }}
            </button>
            <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="locked" @click="emit('skip')"><X :size="13" /> {{ t('aiManager.prop.skip') }}</button>
          </template>
        </template>
        <span v-else-if="item.status === 'running'" class="vg-muted aim-prop__state"><Loader2 :size="12" class="vg-spin" /> {{ t('aiManager.prop.doing') }}</span>
        <span v-else class="vg-pill" :class="item.status === 'done' ? 'vg-pill--green' : ''">{{ item.doneToday ? t('aiManager.bulk.doneToday') : t(`aiManager.status.${item.status}`) }}</span>
        <span v-if="!compact" class="aim-prop__meta">
          <template v-if="confidence">{{ t('aiManager.prop.confidence') }} <span class="aim-conf"><i v-for="n in 4" :key="n" :class="{ 'is-on': n <= confidence }"></i></span></template>
          <template v-if="item.tool !== 'reminder'"><span v-if="confidence" class="aim-prop__dot">·</span>{{ item.undoable ? t('aiManager.prop.undoable') : t('aiManager.prop.notUndoable') }}</template>
          <template v-if="item.evidence?.cost"><span v-if="confidence || item.tool !== 'reminder'" class="aim-prop__dot">·</span>{{ item.evidence.cost }}</template>
        </span>
      </div>
    </div>
  </article>
</template>

<style scoped>
.aim-prop { display: grid; grid-template-columns: 64px minmax(0, 1fr); gap: 14px; padding: 14px; border: 1px solid var(--theme-border); border-radius: 12px; background: color-mix(in srgb, var(--theme-root, #030c0f) 40%, var(--theme-panel)); }
.aim-prop.is-reminder { border-color: var(--theme-border); }
.aim-prop.is-compact { grid-template-columns: minmax(0, 1fr); padding: 10px 12px; }
.aim-prop.is-skipped, .aim-prop.is-acknowledged, .aim-prop.is-done, .aim-prop.is-expired { opacity: .6; }
.aim-prop__pic { display: grid; place-items: center; width: 64px; height: 64px; overflow: hidden; border: 1px solid var(--theme-border); border-radius: 12px; background: var(--km-panel); color: var(--km-brand-text); }
.aim-prop__pic img { width: 100%; height: 100%; object-fit: cover; }
.aim-prop__body { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.aim-prop h5 { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; margin: 0; font-size: 14px; font-weight: 700; line-height: 1.45; color: var(--theme-text); }
.aim-prop.is-compact h5 { font-size: 13px; }
.aim-prop__title { min-width: 0; overflow-wrap: anywhere; }
.aim-prop .aim-tag { height: 20px; min-width: 0; font-size: 12px; }
.aim-prop__why { margin: 0; font-size: 13px; line-height: 1.6; color: var(--theme-text-secondary); }
.aim-prop.is-compact .aim-prop__why { font-size: 12px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.aim-prop__ev { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
.aim-prop__ev s { color: var(--theme-text-muted); }
.aim-prop__impact { border-color: color-mix(in srgb, var(--vg-accent) 35%, transparent); }
.aim-prop__guard { display: flex; align-items: center; gap: 5px; margin: 0; color: var(--theme-text-muted); font-size: 12px; }
.aim-prop__guard svg { flex: none; color: var(--km-brand-text); }
.aim-prop__claude { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; margin: 0; font-size: 13px; line-height: 24px; color: var(--km-muted); }
.aim-prop__error { display: flex; align-items: center; gap: 5px; margin: 0; color: var(--vg-red); font-size: 12px; }
.aim-prop__ft { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 4px; }
.aim-prop__meta { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-left: auto; font-size: 12px; color: var(--theme-text-muted); }
.aim-prop__dot { opacity: .6; }
.aim-prop__state { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; }
@media (max-width: 700px) {
  .aim-prop { grid-template-columns: 48px minmax(0, 1fr); }
  .aim-prop__pic { width: 48px; height: 48px; }
  .aim-prop__meta { margin-left: 0; }
}
</style>
