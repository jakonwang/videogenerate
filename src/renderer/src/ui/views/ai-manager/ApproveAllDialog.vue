<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { CheckCheck, X } from 'lucide-vue-next'
import { bulkPlan, CANNOT_UNDO, type ManagerBulkLine } from '../../../../../shared/managerBulk'
import { readableIds, type useAiManager } from './useAiManager'

/** 点「全部同意」先看清单：按类写清会动到多少，确认了才做 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager> }>()
const { t } = useI18n()
const { confirming, heldNotes, closeConfirm, confirmAll } = props.manager
const lines = computed(() => bulkPlan(confirming.value || []))
const final = computed(() => lines.value.some((line) => CANNOT_UNDO.includes(line.kind)))
const lineText = (line: ManagerBulkLine) => (line.kind === 'invite' && line.commission.length
  ? t('aiManager.bulk.kind.inviteRate', { count: line.count, rate: line.commission.map((rate) => `${rate}%`).join(' / ') })
  : t(`aiManager.bulk.kind.${line.kind}`, { count: line.count }))
/** 开片、改投放逐条列出来；数字已经说清楚的不再列 */
const detailed = (line: ManagerBulkLine) => ['video', 'ad', 'launch', 'other'].includes(line.kind)

const okButton = ref<HTMLButtonElement>()
let before: HTMLElement | null = null
watch(confirming, async (open) => {
  if (!open) { before?.focus?.(); before = null; return }
  before = document.activeElement as HTMLElement | null
  await nextTick()
  okButton.value?.focus()
})
</script>

<template>
  <Teleport to="body">
    <div v-if="confirming" class="vg-scope vg-backdrop" @click.self="closeConfirm" @keydown.esc="closeConfirm">
      <section class="vg-dialog vg-dialog--sm" role="alertdialog" aria-modal="true" aria-labelledby="aim-bulk-title" data-testid="ai-manager-bulk-confirm">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><CheckCheck /></span>
            <div>
              <h2 id="aim-bulk-title">{{ t('aiManager.bulk.title', { count: confirming.length }) }}</h2>
              <p>{{ t('aiManager.bulk.desc') }}</p>
            </div>
          </div>
          <button type="button" class="vg-icon-btn" :aria-label="t('common.close')" @click="closeConfirm"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body">
          <ul class="aim-bulk">
            <li v-for="line in lines" :key="line.kind" :data-testid="`ai-manager-bulk-${line.kind}`">
              <b class="vg-num">{{ lineText(line) }}</b>
              <template v-if="detailed(line)">
                <span v-for="item in line.items" :key="item.id">{{ readableIds(item.title, t) }}<em v-if="item.change" class="vg-num">{{ item.change.label }} {{ item.change.from }} → {{ item.change.to }}</em></span>
              </template>
            </li>
          </ul>
          <p v-if="final" class="aim-bulk__note">{{ t('aiManager.bulk.final') }}</p>
          <p v-for="note in heldNotes" :key="note.key" class="aim-bulk__note">{{ t(`aiManager.bulk.solo.${note.key}`, { count: note.count }) }}</p>
        </div>
        <footer class="vg-dialog__foot">
          <div class="vg-dialog__foot-actions">
            <button type="button" class="vg-btn" data-testid="ai-manager-bulk-cancel" @click="closeConfirm">{{ t('common.cancel') }}</button>
            <button ref="okButton" type="button" class="vg-btn vg-btn--primary" data-testid="ai-manager-bulk-ok" @click="confirmAll">{{ t('aiManager.approveAllCount', { count: confirming.length }) }}</button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.aim-bulk { display: flex; flex-direction: column; gap: 12px; margin: 0; padding: 0; list-style: none; }
.aim-bulk li { display: flex; flex-direction: column; gap: 4px; }
.aim-bulk b { font-size: 14px; line-height: 20px; color: var(--km-text); }
.aim-bulk span { font-size: 13px; line-height: 20px; color: var(--km-muted); overflow-wrap: anywhere; }
.aim-bulk em { display: block; font-style: normal; color: var(--km-text); }
.aim-bulk__note { margin: 0; font-size: var(--km-size-caption); line-height: 1.5; color: var(--km-muted); }
</style>
