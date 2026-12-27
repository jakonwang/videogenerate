<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
import { vNeed } from '@/lib/teamNeed'
// 一键清理：删掉没接受的人（删空的组结束）/ 只删人 / 整组结束。已接受、申请过样品、发过视频的人永远不删。
import { computed, ref, watch } from 'vue'
import { CircleX, Eraser, Info, Package, RefreshCw, Store, Timer, UserCheck, UserX, Video, X } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { GROUP_ENDING_DAYS, type OutreachGroupPreview, type OutreachGroupScope, type OutreachGroupSummary, type OutreachPlatformGroup, type OutreachTaskRow } from '../../../../../shared/creatorOutreach'
import { creatorHubError, formatCount, formatDuration } from './creatorHubFormat'

const props = defineProps<{ open: boolean; shop: CreatorHubShop | null; picked: OutreachPlatformGroup[]; summary: OutreachGroupSummary | null }>()
const emit = defineEmits<{ close: []; started: [task: OutreachTaskRow] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

type Strategy = 'cleanEnd' | 'cleanKeep' | 'end'
type Range = 'picked' | 'ongoing' | 'ending' | 'stale'
const strategy = ref<Strategy>('cleanEnd')
const range = ref<Range>('picked')
const minDays = ref(7)
const preview = ref<OutreachGroupPreview | null>(null)
const busy = ref(false)
const error = ref('')
let seq = 0

const ranges = computed<Range[]>(() => (props.picked.length ? ['picked', 'stale', 'ongoing', 'ending'] : ['stale', 'ongoing', 'ending']))
function scope(): OutreachGroupScope {
  if (range.value === 'picked') return { groupIds: props.picked.map((row) => row.id) }
  if (range.value === 'stale') return { tab: 'ongoing', staleOnly: true }
  return { tab: range.value }
}
const rangeCount = (key: Range) => {
  const counts = props.summary?.counts
  if (key === 'picked') return props.picked.length
  if (key === 'stale') return props.summary?.stale || 0
  if (key === 'ongoing') return (counts?.ongoing || 0) + (counts?.ending || 0)
  return counts?.ending || 0
}
const accepted = computed(() => preview.value?.accepted || 0)
/** 选中的组里建了不到 N 天的：这次先不删（给达人时间看邀约） */
const tooNew = computed(() => {
  if (strategy.value === 'end' || range.value !== 'picked') return 0
  const limit = Date.now() - Math.max(0, Math.round(minDays.value || 0)) * 86_400_000
  return props.picked.filter((row) => row.startAt > limit).length
})

async function refresh() {
  if (!props.shop || !props.open) return
  const id = ++seq
  try {
    const value = await api.groupsPreview({ shopId: props.shop.id, op: strategy.value === 'end' ? 'end' : 'clean', scope: scope(), options: { strategy: strategy.value === 'cleanKeep' ? 'cleanKeep' : 'cleanEnd', minDays: Math.max(0, Math.round(minDays.value || 0)) } })
    if (id === seq) preview.value = value
  } catch (err) { if (id === seq) error.value = creatorHubError(err, t) }
}
watch(() => props.open, (open) => {
  if (!open) return
  error.value = ''
  strategy.value = 'cleanEnd'
  range.value = props.picked.length ? 'picked' : 'stale'
  minDays.value = 7
  preview.value = null
  void refresh()
})
watch([strategy, range, minDays], () => { void refresh() })

async function start() {
  if (!props.shop || busy.value || !preview.value?.groups) return
  if (strategy.value === 'end' && !(await askConfirm(t('creatorHub.outreach.groups.endConfirm', { count: preview.value.groups }), { danger: true }))) return
  busy.value = true
  error.value = ''
  try {
    const op = strategy.value === 'end' ? 'end' : 'clean'
    const task = await api.groupsStart({
      shopId: props.shop.id,
      op,
      scope: scope(),
      options: { strategy: strategy.value === 'cleanKeep' ? 'cleanKeep' : 'cleanEnd', minDays: Math.max(0, Math.round(minDays.value || 0)) },
      name: t(`creatorHub.outreach.groups.taskName.${op}`, { count: preview.value.groups }),
    })
    emit('started', task)
  } catch (err) { error.value = creatorHubError(err, t) } finally { busy.value = false }
}

const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => busy.value })
</script>

<template>
  <Teleport to="body">
    <div v-if="open && shop" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog co-dlg co-dlg--narrow cg-dlg" role="dialog" aria-modal="true" data-testid="creator-outreach-clean-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Eraser :size="19" /></span>
            <div><h2>{{ t('creatorHub.outreach.groups.cleanTitle') }}</h2><span class="co-who"><Store :size="13" />{{ shop.name }}</span></div>
          </div>
          <button class="vg-icon-btn" :disabled="busy" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <div class="cg-opts">
            <button v-for="key in (['cleanEnd', 'cleanKeep', 'end'] as const)" :key="key" type="button" class="cg-opt" :class="{ 'is-on': strategy === key }" @click="strategy = key">
              <span class="cg-opt__rd" />
              <span><b>{{ t(`creatorHub.outreach.groups.strategy.${key}`) }}</b><small>{{ t(`creatorHub.outreach.groups.strategyHint.${key}`) }}</small></span>
              <em v-if="key === 'cleanEnd'">{{ t('creatorHub.outreach.groups.recommended') }}</em>
            </button>
          </div>
          <div class="cg-row">
            <span class="vg-muted">{{ t('creatorHub.outreach.groups.range') }}</span>
            <div class="vg-seg vg-seg--sm">
              <button v-for="key in ranges" :key="key" type="button" class="vg-seg__btn" :class="{ 'is-active': range === key }" @click="range = key">{{ t(`creatorHub.outreach.groups.rangeOf.${key}`, { n: formatCount(rangeCount(key)), days: GROUP_ENDING_DAYS }) }}</button>
            </div>
            <label v-if="strategy !== 'end'" class="co-seq__days" style="margin-left: auto">{{ t('creatorHub.outreach.groups.minDaysPre') }}<input v-model.number="minDays" class="vg-input vg-input--sm vg-num" type="number" min="0" max="60" />{{ t('creatorHub.outreach.groups.minDaysPost') }}</label>
          </div>
          <div v-if="tooNew" class="vg-notice vg-notice--warning"><Info :size="16" /><span>{{ t('creatorHub.outreach.groups.tooNew', { n: tooNew, days: minDays }) }}</span></div>
          <div class="co-sum">
            <div class="is-warn"><small><UserX :size="13" />{{ strategy === 'end' ? t('creatorHub.outreach.groups.pvPeople') : t('creatorHub.outreach.groups.pvRemove') }}</small><b class="vg-num">{{ preview ? formatCount(strategy === 'end' ? preview.creators : preview.remove) : '–' }}</b></div>
            <div><small><CircleX :size="13" />{{ t('creatorHub.outreach.groups.pvEnd') }}</small><b class="vg-num">{{ preview ? formatCount(preview.endGroups) : '–' }}</b></div>
            <div class="is-ok"><small><UserCheck :size="13" />{{ t('creatorHub.outreach.groups.pvKeep') }}</small><b class="vg-num">{{ preview ? formatCount(accepted) : '–' }}</b></div>
            <div><small><Timer :size="13" />{{ t('creatorHub.outreach.groups.pvTime') }}</small><b class="vg-num">{{ preview ? formatDuration(preview.seconds, t) : '–' }}</b></div>
          </div>
          <div v-if="strategy !== 'end'" class="co-skips">
            <div><UserCheck :size="14" class="vg-muted" />{{ t('creatorHub.outreach.groups.keepAccepted') }}<span>{{ formatCount(accepted) }}</span></div>
            <div><Package :size="14" class="vg-muted" />{{ t('creatorHub.outreach.groups.keepSample') }}<span>{{ t('creatorHub.outreach.groups.always') }}</span></div>
            <div><Video :size="14" class="vg-muted" />{{ t('creatorHub.outreach.groups.keepVideo') }}<span>{{ t('creatorHub.outreach.groups.always') }}</span></div>
          </div>
          <div class="co-pace"><Info :size="15" /><span>{{ strategy === 'end' ? t('creatorHub.outreach.groups.endNote') : t('creatorHub.outreach.groups.cleanNote') }}</span></div>
          <div v-if="error" class="vg-notice vg-notice--danger"><Info :size="16" /><span>{{ error }}</span></div>
        </div>
        <div class="vg-dialog__foot">
          <span class="co-tip"><Info :size="13" />{{ t('creatorHub.outreach.groups.checkAfter') }}</span>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn vg-btn--outline" :disabled="busy" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
            <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--primary" :disabled="busy || !preview?.groups" data-testid="creator-outreach-clean-start" @click="start"><RefreshCw v-if="busy" :size="14" class="vg-spin" /><Eraser v-else :size="14" />{{ t('creatorHub.outreach.groups.cleanStart', { n: formatCount(preview?.groups || 0) }) }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
