<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { AlertTriangle, ArrowRight, Bell, Check, Film, Loader2, RotateCcw, Send, ShoppingBag, TrendingDown, TrendingUp, Upload } from 'lucide-vue-next'
import type { AiManagerProposal } from '../../../../../shared/aiManager'
import { imgSrc, proposalRoute, readableIds } from './useAiManager'

/** 待批准页的一行：图 | 做什么 + 为什么 | 依据 | 按钮。列宽固定，所有行对齐 */
const props = defineProps<{ item: AiManagerProposal; busy: string }>()
const emit = defineEmits<{ approve: []; skip: [] }>()
const { t } = useI18n()
const router = useRouter()

const isReminder = computed(() => props.item.tool === 'reminder')
const icon = computed(() => ({ variants: Film, publish_drafts: Send, ads_stop_loss: TrendingDown, ads_scale_up: TrendingUp, launch_product: ShoppingBag, publish_submit: Upload, clone_video: Film, reminder: Bell }[props.item.tool]))
const TAG: Record<string, string> = { ads: 'aim-tag--amber', content: 'aim-tag--green', publish: 'aim-tag--violet', launch: 'aim-tag--blue' }
const tagClass = computed(() => (isReminder.value ? 'aim-tag--amber' : TAG[props.item.area]))
const tagText = computed(() => (isReminder.value ? t('aiManager.chip.reminder') : t(`aiManager.area.${props.item.area}`)))
/** 标题里「照「某条视频」」和原因重复，行里只留要做的事；完整标题放悬停提示 */
const fullTitle = computed(() => readableIds(props.item.title, t))
const title = computed(() => fullTitle.value.replace(/^照\s*「[^」]*」\s*/, '') || fullTitle.value)
const reason = computed(() => readableIds(props.item.reason, t))
const urgentWait = computed(() => props.item.waitReason.startsWith('over') || props.item.waitReason === 'paused_after_errors')
const locked = computed(() => Boolean(props.busy))
const isRunning = computed(() => props.item.status === 'running' || props.busy === props.item.id)
const imageFailed = ref(false)
const confidence = computed(() => props.item.evidence?.confidence || 0)
const metrics = computed(() => (props.item.evidence?.metrics || []).slice(0, 2))
</script>

<template>
  <div class="aim-row" :class="{ 'is-reminder': isReminder, 'is-failed': item.status === 'failed' }" :data-testid="`ai-manager-proposal-${item.tool}`">
    <span class="aim-row__pic" :class="{ 'has-image': item.imageUrl && !imageFailed }">
      <img v-if="item.imageUrl && !imageFailed" :src="imgSrc(item.imageUrl)" :alt="item.productName || ''" loading="lazy" referrerpolicy="no-referrer" @error="imageFailed = true" />
      <component :is="icon" v-else :size="20" />
    </span>

    <div class="aim-row__what">
      <b :title="fullTitle"><span class="aim-row__title">{{ title }}</span><span class="aim-tag" :class="tagClass">{{ tagText }}</span><span v-if="urgentWait" class="vg-pill vg-pill--amber">{{ t(`aiManager.wait.${item.waitReason}`) }}</span></b>
      <p :title="reason">{{ reason }}</p>
      <p v-if="item.status === 'failed'" class="aim-row__error"><AlertTriangle :size="12" /> {{ item.error }}</p>
    </div>

    <div class="aim-row__ev vg-num">
      <span v-for="(metric, index) in metrics" :key="index">{{ metric.label }} <b :class="metric.tone ? `is-${metric.tone}` : ''">{{ metric.value }}</b></span>
      <span v-if="item.change">{{ item.change.label }} <b><s>{{ item.change.from }}</s><ArrowRight :size="11" />{{ item.change.to }}</b></span>
      <span v-if="item.evidence?.impact">{{ item.evidence.impact.label }} <b :class="item.evidence.impact.tone ? `is-${item.evidence.impact.tone}` : ''">{{ item.evidence.impact.value }}</b></span>
      <span v-if="confidence">{{ t('aiManager.prop.confidence') }} <b class="aim-conf"><i v-for="n in 4" :key="n" :class="{ 'is-on': n <= confidence }"></i></b></span>
    </div>

    <div class="aim-row__act">
      <span v-if="item.queued" class="vg-pill vg-pill--amber" :data-testid="`ai-manager-queued-${item.tool}`">{{ t(item.queued === 'skip' ? 'aiManager.prop.queuedSkip' : 'aiManager.prop.queuedApprove') }}</span>
      <span v-else-if="item.status === 'running'" class="vg-muted aim-row__state"><Loader2 :size="12" class="vg-spin" /> {{ t('aiManager.prop.doing') }}</span>
      <div v-else class="aim-row__btns">
        <template v-if="isReminder">
          <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="locked" @click="emit('approve')">{{ t('aiManager.prop.gotIt') }}</button>
          <button v-if="item.route" type="button" class="vg-btn vg-btn--sm vg-btn--primary" @click="router.push(proposalRoute(item)!)">{{ t('aiManager.prop.goHandle') }}</button>
        </template>
        <template v-else>
          <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="locked" @click="emit('skip')">{{ t('aiManager.prop.skip') }}</button>
          <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="locked" :data-testid="`ai-manager-approve-${item.tool}`" @click="emit('approve')">
            <Loader2 v-if="isRunning" :size="13" class="vg-spin" /><RotateCcw v-else-if="item.status === 'failed'" :size="13" /><Check v-else :size="13" />
            {{ item.status === 'failed' ? t('aiManager.prop.retry') : t('aiManager.prop.approve') }}
          </button>
        </template>
      </div>
      <small v-if="!isReminder">{{ item.undoable ? t('aiManager.prop.undoable') : t('aiManager.prop.notUndoable') }}</small>
    </div>
  </div>
</template>

<style scoped>
.aim-row { display: grid; grid-template-columns: 52px minmax(0, 1fr) 220px 176px; gap: 16px; align-items: center; padding: 14px 18px; border-bottom: 1px solid var(--theme-divider); transition: background .15s; }
.aim-row:hover { background: color-mix(in srgb, var(--vg-accent) 4%, transparent); }
.aim-row__pic { display: grid; place-items: center; width: 52px; height: 52px; overflow: hidden; border: 1px solid var(--theme-border); border-radius: 10px; background: linear-gradient(145deg, color-mix(in srgb, var(--vg-accent) 14%, var(--theme-panel)), var(--theme-panel-soft)); color: var(--vg-accent); }
.aim-row.is-reminder .aim-row__pic { border-color: color-mix(in srgb, var(--vg-amber, #f59e0b) 30%, transparent); background: color-mix(in srgb, var(--vg-amber, #f59e0b) 8%, var(--theme-panel)); color: var(--vg-amber, #f59e0b); }
.aim-row__pic img { width: 100%; height: 100%; object-fit: cover; }
.aim-row__what { min-width: 0; }
.aim-row__what b { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 14px; font-weight: 700; color: var(--theme-text); }
.aim-row__title { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.aim-row__what .aim-tag { flex: none; height: 18px; font-size: 11px; }
.aim-row__what .vg-pill { flex: none; }
.aim-row__what p { margin: 3px 0 0; overflow: hidden; font-size: 12.5px; color: var(--theme-text-muted); white-space: nowrap; text-overflow: ellipsis; }
.aim-row__what .aim-row__error { display: flex; align-items: center; gap: 4px; color: var(--vg-red); }
.aim-row__ev { display: flex; flex-direction: column; gap: 3px; min-width: 0; font-size: 12.5px; color: var(--theme-text-muted); }
.aim-row__ev span { display: flex; justify-content: space-between; gap: 10px; white-space: nowrap; }
.aim-row__ev b { display: inline-flex; align-items: center; gap: 3px; overflow: hidden; color: var(--theme-text); font-weight: 600; text-overflow: ellipsis; }
.aim-row__ev b.is-bad { color: var(--vg-red); }
.aim-row__ev b.is-good { color: var(--vg-green, var(--vg-accent)); }
.aim-row__ev s { color: var(--theme-text-muted); font-weight: 400; }
.aim-row__act { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
.aim-row__btns { display: flex; gap: 6px; }
.aim-row__act small { font-size: 11.5px; color: var(--theme-text-muted); }
.aim-row__state { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; }
@media (max-width: 900px) {
  .aim-row { grid-template-columns: 44px minmax(0, 1fr); }
  .aim-row__pic { width: 44px; height: 44px; }
  .aim-row__ev, .aim-row__act { grid-column: 2; align-items: flex-start; }
}
</style>
