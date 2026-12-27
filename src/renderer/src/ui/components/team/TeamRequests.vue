<script setup lang="ts">
/**
 * 「提交给店主批」：
 * - decide：审核收件箱里的「成员提交」一块，看内容、批准、退回并写原因。没有等着批的就不显示
 * - mine：成员在发布页看自己提交的状态
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Check, ClipboardCheck, LoaderCircle, RefreshCw, Undo2 } from 'lucide-vue-next'
import type { TeamRequest, TeamRequestStatus } from '../../../../../shared/cloud/team'
import { errorText, teamClient } from './teamClient'
import { askConfirm, askText, notify } from '@/lib/askUser'
import { has, teamAccess } from '@/lib/teamAccess'
import { detailText, teamTime, tt } from '@/lib/teamText'

const props = defineProps<{ mode: 'decide' | 'mine' }>()
const emit = defineEmits<{ decided: [] }>()
const TAG: Record<TeamRequestStatus, string> = { waiting: 'warning', approved: 'success', rejected: 'danger', failed: 'danger', expired: 'neutral' }
const SHOW = 5

const rows = ref<TeamRequest[]>([])
/** 这次刚处理完的：留在列表里显示结果，刷新后消失 */
const handled = ref(new Map<string, TeamRequest>())
const busy = ref('')
const loading = ref(false)
const all = ref(false)
/** 批准时云端按「批准」和要做的事各自的开关再查一遍 */
const allowed = computed(() => (props.mode === 'mine' ? Boolean(teamAccess.value) : has('approve')))
const list = computed(() => {
  const merged = rows.value.map((row) => handled.value.get(row.id) ?? row)
  for (const [id, row] of handled.value) if (!merged.some((item) => item.id === id)) merged.push(row)
  return merged.sort((a, b) => b.createdAt - a.createdAt)
})
const shown = computed(() => (all.value ? list.value : list.value.slice(0, SHOW)))
const waiting = computed(() => list.value.filter((row) => row.status === 'waiting').length)

async function load() {
  if (!allowed.value) return
  loading.value = true
  try {
    const next = await teamClient.requests(props.mode === 'decide' ? 'waiting' : undefined)
    rows.value = props.mode === 'mine' ? next.filter((row) => row.memberId === teamAccess.value?.memberId) : next
  } catch {
    // 没登录云端、云端还没更新：这一块不出现，不打扰审核
  } finally {
    loading.value = false
  }
}
async function decide(row: TeamRequest, approve: boolean) {
  if (busy.value) return
  let reason: string | undefined
  if (approve) {
    if (!(await askConfirm(tt('request.approveText'), { title: tt('request.approveTitle', { name: row.memberName }), ok: tt('request.approve') }))) return
  } else {
    const text = await askText(tt('request.rejectText'), '', { title: tt('request.rejectTitle'), ok: tt('request.reject') })
    if (text === null) return
    reason = text.trim()
  }
  busy.value = row.id
  try {
    const next = await teamClient.decideRequest(row.id, approve, reason)
    handled.value = new Map(handled.value).set(row.id, next)
    if (next.status === 'failed') notify(next.reason || tt('request.status.failed'), 'error')
    else notify(tt(approve ? 'request.approved' : 'request.rejected'), 'success')
    emit('decided')
  } catch (error) {
    notify(errorText(error), 'error')
    void load()
  } finally {
    busy.value = ''
  }
}
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => { void load(); if (allowed.value) timer = setInterval(() => { if (!document.hidden && !busy.value) void load() }, 60_000) })
onBeforeUnmount(() => clearInterval(timer))
defineExpose({ load })
</script>

<template>
  <section v-if="allowed && list.length" class="vg-card vg-card--flush tq" :data-testid="`team-requests-${mode}`">
    <header class="tq__head">
      <ClipboardCheck :size="16" /><b>{{ tt(mode === 'decide' ? 'request.title' : 'request.mine') }}</b>
      <span v-if="waiting" class="vg-count">{{ waiting }}</span>
      <button type="button" class="vg-icon-btn vg-icon-btn--sm tq__refresh" :disabled="loading" :title="tt('refresh')" :aria-label="tt('refresh')" @click="load"><RefreshCw :size="14" :class="{ 'vg-spin': loading }" /></button>
    </header>
    <article v-for="row in shown" :key="row.id" class="tq__row" :data-testid="`team-request-${row.id}`">
      <div class="tq__main">
        <b>{{ row.summary }}</b>
        <small><template v-if="mode === 'decide'">{{ row.memberName }} · </template><template v-if="row.shop">{{ row.shop }} · </template>{{ teamTime(row.createdAt) }}</small>
        <dl v-if="row.details.length"><div v-for="(line, index) in row.details" :key="index"><dt>{{ line.label }}</dt><dd>{{ detailText(line.value) }}</dd></div></dl>
        <p v-if="row.reason" class="tq__reason">{{ tt('request.reason', { text: row.reason }) }}</p>
      </div>
      <div v-if="mode === 'decide' && row.status === 'waiting'" class="tq__acts">
        <button type="button" class="vg-btn vg-btn--sm" data-testid="team-request-reject" :disabled="Boolean(busy)" @click="decide(row, false)"><Undo2 :size="14" /> {{ tt('request.reject') }}</button>
        <button type="button" class="vg-btn vg-btn--sm vg-btn--soft" data-testid="team-request-approve" :disabled="Boolean(busy)" @click="decide(row, true)"><LoaderCircle v-if="busy === row.id" :size="14" class="vg-spin" /><Check v-else :size="14" /> {{ tt('request.approve') }}</button>
      </div>
      <span v-else class="km-tag" :class="TAG[row.status]">{{ tt(`request.status.${row.status}`) }}</span>
    </article>
    <button v-if="list.length > SHOW" type="button" class="vg-btn vg-btn--ghost vg-btn--sm tq__all" @click="all = !all">{{ all ? tt('collapse') : tt('request.more', { count: list.length - SHOW }) }}</button>
  </section>
</template>

<style scoped>
.tq { flex: none; }
.tq__head { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 16px; border-bottom: 1px solid var(--km-line); color: var(--km-text); font-size: 14px; }
.tq__head > svg { color: var(--km-brand-text); }
.tq__refresh { margin-left: auto; }
.tq__row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 16px; }
.tq__row + .tq__row { border-top: 1px solid var(--km-line); }
.tq__main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.tq__main b { color: var(--km-text); font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
.tq__main small { color: var(--km-muted); font-size: 12px; }
.tq__main dl { display: flex; flex-wrap: wrap; gap: 6px 28px; margin: 6px 0 0; }
.tq__main dt { color: var(--km-muted); font-size: 12px; }
.tq__main dd { margin: 0; color: var(--km-body); font-size: 13px; overflow-wrap: anywhere; }
.tq__reason { margin: 4px 0 0; color: var(--km-body); font-size: 13px; }
.tq__acts { display: flex; flex: none; gap: 8px; }
.tq__all { margin: 4px 12px 10px; }
@media (max-width: 560px) { .tq__row { flex-wrap: wrap; } .tq__acts { width: 100%; justify-content: flex-end; } }
</style>
