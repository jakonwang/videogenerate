<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { vNeed } from '@/lib/teamNeed'
import { useRouter } from 'vue-router'
import { AlertTriangle, Check, Loader2, RotateCcw } from 'lucide-vue-next'
import type { AiManagerProposal } from '../../../../../shared/aiManager'
import { AI_MANAGER_TOOL_ICONS } from './toolIcons'
import WaitNote from './WaitNote.vue'
import { imgSrc, proposalRoute, readableIds, problemText } from './useAiManager'

/** 总览里的一条待批准：图、做什么、为什么、按钮；全部依据和护栏在「待批准」页 */
const props = defineProps<{ item: AiManagerProposal; busy: string }>()
const emit = defineEmits<{ approve: []; skip: [] }>()
const { t } = useI18n()
const router = useRouter()

const icon = computed(() => AI_MANAGER_TOOL_ICONS[props.item.tool])
const TONE: Record<string, string> = { ads: 'warning', content: 'ai', publish: 'info', launch: 'success', creators: 'ai' }
const tagClass = computed(() => (props.item.status === 'failed' ? 'danger' : props.item.tool === 'reminder' ? 'warning' : TONE[props.item.area]))
const tagText = computed(() => (props.item.tool === 'reminder' ? t('aiManager.chip.reminder') : t(`aiManager.area.${props.item.area}`)))
const urgentWait = computed(() => props.item.waitReason.startsWith('over') || ['paused_after_errors', 'braked', 'ads_data_gap'].includes(props.item.waitReason))
/** 停下来的具体原因，直接写在卡片上 */
const waitNote = computed(() => (urgentWait.value && props.item.status === 'pending' ? readableIds(props.item.waitNote, t) : ''))
const locked = computed(() => Boolean(props.busy))
const isRunning = computed(() => props.item.status === 'running' || props.busy === props.item.id)
const imageFailed = ref(false)
/** 会改成什么、预计影响、花多少、能不能撤销：点「同意」前要看得到 */
const facts = computed(() => {
  const { change, evidence, tool, undoable } = props.item
  return [
    change && `${change.label} ${change.from} → ${change.to}`,
    evidence?.impact && `${evidence.impact.label} ${evidence.impact.value}`,
    evidence?.cost,
    tool !== 'reminder' && !undoable && t('aiManager.prop.notUndoable'),
  ].filter(Boolean).join(' · ')
})
</script>

<template>
  <article class="aim-prop" :class="`is-${item.status}`" :data-testid="`ai-manager-proposal-${item.tool}`">
    <span class="aim-prop__pic">
      <img v-if="item.imageUrl && !imageFailed" :src="imgSrc(item.imageUrl)" :alt="item.productName || ''" loading="lazy" referrerpolicy="no-referrer" @error="imageFailed = true" />
      <component :is="icon" v-else :size="18" />
    </span>
    <div class="aim-prop__body">
      <b :title="readableIds(item.title, t)">{{ readableIds(item.title, t) }}</b>
      <p :title="readableIds(item.reason, t)">{{ readableIds(item.reason, t) }}</p>
      <p v-if="facts" class="vg-num" :title="facts">{{ facts }}</p>
      <WaitNote v-if="waitNote" :text="waitNote" />
      <p v-if="item.status === 'failed'" class="aim-prop__error" :title="problemText(item.error, t)"><AlertTriangle :size="13" /> {{ problemText(item.error, t) }}</p>
      <p v-if="item.claude" class="aim-prop__claude" :title="item.claude.why" data-testid="ai-manager-claude-note"><span class="vg-pill" :class="item.claude.verdict === 'hold' ? 'vg-pill--amber' : 'vg-pill--violet'">{{ t(`aiManager.claude.${item.claude.verdict}`) }}</span> {{ item.claude.why }}</p>
    </div>
    <div class="aim-prop__tags">
      <span v-if="urgentWait" class="km-tag warning">{{ t(`aiManager.wait.${item.waitReason}`) }}</span>
      <span class="km-tag" :class="tagClass">{{ tagText }}</span>
    </div>
    <div class="aim-prop__ft">
      <span v-if="item.queued" class="vg-pill vg-pill--amber" :data-testid="`ai-manager-queued-${item.tool}`">{{ t(item.queued === 'skip' ? 'aiManager.prop.queuedSkip' : 'aiManager.prop.queuedApprove') }}</span>
      <template v-else-if="item.status === 'pending' || item.status === 'failed'">
        <template v-if="item.tool === 'reminder'">
          <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="locked" v-need="'contentHub.aiManagerApprove'" @click="emit('approve')">{{ t('aiManager.prop.gotIt') }}</button>
          <button v-if="item.route" type="button" class="vg-btn vg-btn--sm" @click="router.push(proposalRoute(item)!)">{{ t('aiManager.prop.goHandle') }}</button>
        </template>
        <template v-else>
          <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="locked" @click="emit('skip')">{{ t('aiManager.prop.skip') }}</button>
          <button type="button" class="vg-btn vg-btn--sm vg-btn--soft" :disabled="locked" :data-testid="`ai-manager-approve-${item.tool}`" v-need="'contentHub.aiManagerApprove'" @click="emit('approve')">
            <Loader2 v-if="isRunning" :size="13" class="vg-spin" /><RotateCcw v-else-if="item.status === 'failed'" :size="13" /><Check v-else :size="13" />
            {{ item.status === 'failed' ? t('aiManager.prop.retry') : t('aiManager.prop.approve') }}
          </button>
        </template>
      </template>
      <span v-else-if="item.status === 'running'" class="vg-muted aim-prop__state"><Loader2 :size="12" class="vg-spin" /> {{ t('aiManager.prop.doing') }}</span>
      <span v-else class="km-tag" :class="{ success: item.status === 'done' }">{{ item.doneToday ? t('aiManager.bulk.doneToday') : t(`aiManager.status.${item.status}`) }}</span>
    </div>
  </article>
</template>

<style scoped>
.aim-prop { display: grid; grid-template-columns: 40px minmax(0, 1fr) auto auto; gap: 12px; align-items: center; min-height: 64px; padding: 9px 16px; border-top: 1px solid var(--km-line); }
.aim-prop:is(.is-skipped, .is-acknowledged, .is-done, .is-expired) { opacity: .6; }
.aim-prop__pic { display: grid; place-items: center; width: 40px; height: 40px; overflow: hidden; border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-muted); }
.aim-prop__pic img { width: 100%; height: 100%; object-fit: cover; }
.aim-prop__body { display: flex; flex-direction: column; min-width: 0; }
.aim-prop__body > b, .aim-prop__body > p { overflow: hidden; margin: 0; text-overflow: ellipsis; white-space: nowrap; }
.aim-prop__body > b { color: var(--km-text); font-size: 14px; font-weight: 600; line-height: 22px; }
.aim-prop__body > p { color: var(--km-muted); font-size: 12px; line-height: 18px; }
.aim-prop__body > .aim-prop__error { color: var(--km-danger); }
.aim-prop__error svg { vertical-align: -2px; }
.aim-prop__body > .aim-prop__claude { display: -webkit-box; line-height: 24px; white-space: normal; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.aim-prop__tags { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
.aim-prop__ft { display: flex; align-items: center; justify-content: flex-end; gap: 4px; min-width: 132px; }
.aim-prop__state { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; }
@media (max-width: 700px) {
  .aim-prop { grid-template-columns: 40px minmax(0, 1fr); }
  .aim-prop__tags { display: none; }
  .aim-prop__ft { grid-column: 2; justify-content: flex-start; }
}
</style>
