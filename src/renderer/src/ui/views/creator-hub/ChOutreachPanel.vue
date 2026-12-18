<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AlarmClock, AlertTriangle, BarChart3, CalendarClock, Eraser, ExternalLink, Inbox, Layers, ListChecks, ListPlus, MessageSquare, PackageCheck, Pause, Play, RotateCcw, Search, Send, Settings2, ShieldAlert, Square, Trash2, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubCreatorDetail, CreatorHubShop } from '../../../../../shared/creatorHub'
import type { OutreachConversation, OutreachFunnel, OutreachItem, OutreachItemStatus, OutreachSettings, OutreachTaskDetail, OutreachTaskRow } from '../../../../../shared/creatorOutreach'
import { brokenAvatars } from './brokenAvatars'
import ChOutreachSettings from './ChOutreachSettings.vue'
import ChGroupsPanel from './ChGroupsPanel.vue'
import { creatorHubError, formatCount, formatDate, formatDateTime, formatMoney, formatPercent, shopMoney } from './creatorHubFormat'

type Sub = 'tasks' | 'groups' | 'inbox' | 'effect'
const props = defineProps<{ shops: CreatorHubShop[]; shopId?: string; showShop: boolean; tick: number }>()
const emit = defineEmits<{ notify: [text: string, tone: 'info' | 'success' | 'error']; goDiscover: [] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub
const SUB_KEY = 'creatorHub.outreachSub'

const sub = ref<Sub>((['tasks', 'groups', 'inbox', 'effect'] as Sub[]).includes(localStorage.getItem(SUB_KEY) as Sub) ? (localStorage.getItem(SUB_KEY) as Sub) : 'tasks')
watch(sub, (value) => { try { localStorage.setItem(SUB_KEY, value) } catch { /* storage unavailable */ } })

/* ---------------- 任务 */
const tasks = ref<OutreachTaskRow[]>([])
const openId = ref('')
const detail = ref<OutreachTaskDetail | null>(null)
const itemFilter = ref<'all' | OutreachItemStatus>('all')
const shown = ref(200)
const busyId = ref('')
const settings = ref<OutreachSettings | null>(null)
const showSettings = ref(false)
const now = ref(Date.now())
let clock: ReturnType<typeof setInterval> | null = null

const verifyShops = computed(() => {
  const ids = [...new Set(tasks.value.filter((task) => task.status === 'verify').map((task) => task.shopId))]
  return ids.map((id) => props.shops.find((shop) => shop.id === id)).filter(Boolean) as CreatorHubShop[]
})
const attention = computed(() => tasks.value.filter((task) => task.status === 'verify' || (task.status === 'paused' && task.note && task.note !== 'user')).length)
const anyWaiting = computed(() => tasks.value.some((task) => task.nextAt))

async function loadTasks() {
  tasks.value = await api.outreachList(props.shopId)
  if (openId.value) await loadDetail()
}
async function loadDetail() {
  if (!openId.value) { detail.value = null; return }
  try { detail.value = await api.outreachDetail(openId.value) } catch { openId.value = ''; detail.value = null }
}
function openTask(id: string) {
  if (openId.value === id) { openId.value = ''; detail.value = null; return }
  openId.value = id
  itemFilter.value = 'all'
  shown.value = 200
  void loadDetail()
}
async function act(task: OutreachTaskRow, kind: 'pause' | 'resume' | 'stop' | 'retry' | 'remove') {
  if (kind === 'stop' && !window.confirm(t('creatorHub.outreach.tasks.stopConfirm'))) return
  if (kind === 'remove' && !window.confirm(t('creatorHub.outreach.tasks.removeConfirm'))) return
  busyId.value = task.id
  try {
    if (kind === 'pause') await api.outreachPause(task.id)
    else if (kind === 'resume') await api.outreachResume(task.id)
    else if (kind === 'stop') await api.outreachStop(task.id)
    else if (kind === 'retry') await api.outreachRetry(task.id)
    else {
      await api.outreachRemove(task.id)
      if (openId.value === task.id) { openId.value = ''; detail.value = null }
    }
    await loadTasks()
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') } finally { busyId.value = '' }
}
async function openVerify(shop: CreatorHubShop) {
  try { await api.outreachOpenVerify(shop.id) } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
async function verified(shop: CreatorHubShop) {
  try { await api.outreachVerified(shop.id); await loadTasks() } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
async function toggleSettings() {
  showSettings.value = !showSettings.value
  if (showSettings.value && !settings.value) settings.value = await api.outreachSettings()
}
function onSettingsSaved(value: OutreachSettings) {
  settings.value = value
  showSettings.value = false
  emit('notify', t('creatorHub.outreach.settings.saved'), 'success')
}

const sent = (task: OutreachTaskRow) => task.counts.done + task.counts.skipped + task.counts.failed + task.counts.stopped
const percent = (task: OutreachTaskRow) => (task.total ? Math.round((sent(task) / task.total) * 100) : 0)
function statusTone(task: OutreachTaskRow) {
  if (queuedByWindow(task)) return 'vg-pill--blue'
  if (task.status === 'running') return 'vg-pill--accent'
  if (task.status === 'verify') return 'vg-pill--solid-amber'
  if (task.status === 'paused') return task.note && task.note !== 'user' ? 'vg-pill--amber' : ''
  if (task.status === 'done') return 'vg-pill--green'
  return ''
}
/** 任务种类标签：邀约 / 私信 / 清理 / 补满 / 跟进 / 改商品… */
function kindKey(task: OutreachTaskRow) {
  if (task.kind === 'groups') return `op.${task.op || 'clean'}`
  if (task.kind === 'samples') return task.auto ? 'samplesAuto' : 'samples'
  if (task.auto === 'nudge') return 'nudge'
  if (task.fill) return 'fill'
  if (task.followOf) return 'follow'
  return task.kind
}
function kindClass(task: OutreachTaskRow) {
  if (task.kind === 'groups' || task.fill) return 'is-groups'
  if (task.kind === 'samples') return 'is-samples'
  if (task.auto === 'nudge') return 'is-follow'
  if (task.followOf) return 'is-follow'
  return `is-${task.kind}`
}
function kindLabel(task: OutreachTaskRow) {
  const key = kindKey(task)
  if (key === 'follow') return t('creatorHub.outreach.kind.follow', { round: task.followOf?.round || 1 })
  return t(`creatorHub.outreach.kind.${key}`)
}
/** 定时发送的任务：现在不在时间段里 → 显示「排队」 */
const queuedByWindow = (task: OutreachTaskRow) => task.status === 'running' && task.note === 'window'
function windowText(task: OutreachTaskRow) {
  const w = task.window
  if (!w) return ''
  return t('creatorHub.outreach.window.daily') + ` ${w.from}–${w.to}` + (w.weekdays ? ` · ${t('creatorHub.outreach.window.weekdays')}` : '')
}
function itemResult(item: OutreachItem) {
  const r = item.result
  if (!r) return ''
  const parts: string[] = []
  if (r.removed != null) parts.push(t('creatorHub.outreach.result.removed', { n: r.removed }))
  if (r.kept != null) parts.push(t('creatorHub.outreach.result.kept', { n: r.kept }))
  if (r.ended) parts.push(t('creatorHub.outreach.result.ended'))
  if (r.products != null) parts.push(t('creatorHub.outreach.result.products', { n: r.products }))
  if (r.endAt) parts.push(t('creatorHub.outreach.result.extended', { date: formatDate(r.endAt) }))
  return parts.join(' · ')
}
function nextText(task: OutreachTaskRow) {
  if (!task.nextAt || task.status !== 'running') return '–'
  if (queuedByWindow(task)) return t('creatorHub.outreach.window.startsAt', { time: formatDateTime(task.nextAt) })
  const seconds = Math.max(0, Math.round((task.nextAt - now.value) / 1000))
  return seconds > 6 * 3600 ? t('creatorHub.outreach.tasks.nextTomorrow') : t('creatorHub.outreach.tasks.nextIn', { seconds })
}
const filteredItems = computed(() => (detail.value?.items || []).filter((item) => itemFilter.value === 'all' || item.status === itemFilter.value))
function itemTone(item: OutreachItem) {
  return item.status === 'done' ? 'vg-pill--green' : item.status === 'failed' ? 'vg-pill--red' : item.status === 'skipped' ? 'vg-pill--amber' : item.status === 'running' ? 'vg-pill--accent' : ''
}
function progressParts(task: OutreachTaskRow) {
  return (['done', 'skipped', 'failed'] as const).filter((key) => task.counts[key]).map((key) => ({ key, count: task.counts[key] }))
}
function itemNote(item: OutreachItem) {
  if (item.skip) return t(`creatorHub.outreach.skip.${item.skip}`)
  const dm = item.error?.match(/OUTREACH_DM_([A-Z_]+)/)
  if (dm) {
    const key = `creatorHub.outreach.dmError.${dm[1]}`
    const text = t(key)
    if (text !== key) return text
  }
  if (item.error) return creatorHubError(item.error, t)
  if (item.result) return itemResult(item)
  if (item.sampleAction) {
    const what = item.sampleAction === 'approve' ? t('creatorHub.samples.review.approve') : `${t('creatorHub.samples.review.reject')} · ${t(`creatorHub.samples.rejectReason.${item.rejectReason || 1}`)}`
    return `${what}${item.sampleQueued ? ` · ${t('creatorHub.samples.review.queuedOnPlatform')}` : ''} · ${item.productTitle || ''}`
  }
  if (item.text) return item.text
  return ''
}

/* ---------------- 消息 */
const conversations = ref<OutreachConversation[]>([])
const convQuery = ref('')
const convTab = ref<'all' | 'invited' | 'messaged'>('all')
const convKey = ref('')
const convDetail = ref<CreatorHubCreatorDetail | null>(null)
const convCounts = computed(() => ({ all: conversations.value.length, invited: conversations.value.filter((item) => item.invitedAt).length, messaged: conversations.value.filter((item) => item.messages.length).length }))
const convList = computed(() => {
  const q = convQuery.value.trim().toLowerCase()
  return conversations.value.filter((item) => {
    if (convTab.value === 'invited' && !item.invitedAt) return false
    if (convTab.value === 'messaged' && !item.messages.length) return false
    return !q || `${item.handle} ${item.nickname}`.toLowerCase().includes(q)
  }).slice(0, 300)
})
const current = computed(() => conversations.value.find((item) => `${item.shopId}:${item.creatorId}` === convKey.value) || null)
async function loadInbox() {
  conversations.value = await api.outreachConversations(props.shopId)
  if (!current.value && conversations.value[0]) pickConversation(conversations.value[0])
}
function pickConversation(item: OutreachConversation) {
  convKey.value = `${item.shopId}:${item.creatorId}`
  convDetail.value = null
  void api.getCreatorDetail({ shopId: item.shopId, creatorId: item.creatorId, handle: item.handle }).then((value) => {
    if (convKey.value === `${item.shopId}:${item.creatorId}`) convDetail.value = value
  }).catch(() => undefined)
}
async function openChat(item: OutreachConversation) {
  try {
    const result = await api.outreachOpenChat({ shopId: item.shopId, creatorId: item.creatorId })
    if (!result.loggedIn) emit('notify', t('creatorHub.messages.loginExpired', { name: item.shopName }), 'error')
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
const timeline = computed(() => {
  const item = current.value
  const value = convDetail.value
  if (!item) return []
  const list: Array<{ yes: boolean; text: string; at?: number }> = []
  if (item.invitedAt) list.push({ yes: true, text: t('creatorHub.outreach.inbox.tl.invited'), at: item.invitedAt })
  if (item.messages.length) list.push({ yes: true, text: t('creatorHub.outreach.inbox.tl.messaged', { count: item.messages.length }), at: item.messages[item.messages.length - 1].at })
  const sample = value?.samples?.slice().sort((a, b) => b.createdAt - a.createdAt)[0]
  list.push({ yes: Boolean(sample), text: t('creatorHub.outreach.inbox.tl.sample'), at: sample?.createdAt })
  const video = value?.videos?.slice().sort((a, b) => b.postedAt - a.postedAt)[0]
  list.push({ yes: Boolean(video), text: t('creatorHub.outreach.inbox.tl.video'), at: video?.postedAt })
  list.push({ yes: Boolean(value?.orders.count), text: t('creatorHub.outreach.inbox.tl.order', { count: value?.orders.count || 0 }), at: value?.orders.lastAt })
  return list
})

/* ---------------- 效果 */
const funnel = ref<OutreachFunnel | null>(null)
async function loadEffect() {
  funnel.value = await api.outreachFunnel(props.shopId)
}
const money = (value: number) => formatMoney(value, shopMoney(props.shops, props.shopId || props.shops[0]?.id))
const rate = (part: number, whole: number) => (whole ? formatPercent(part / whole, 0) : '–')

/* ---------------- 刷新 */
async function load() {
  try {
    if (sub.value === 'tasks') await loadTasks()
    else if (sub.value === 'inbox') await loadInbox()
    else if (sub.value === 'effect') await loadEffect()
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
watch(sub, load)
watch(() => props.shopId, () => { openId.value = ''; detail.value = null; convKey.value = ''; void load() })
// 后台推送：有任务变了
watch(() => props.tick, () => { if (sub.value === 'tasks') void loadTasks().catch(() => undefined) })
onMounted(() => {
  void load()
  clock = setInterval(() => { if (sub.value === 'tasks' && anyWaiting.value) now.value = Date.now() }, 1000)
})
onBeforeUnmount(() => { if (clock) clearInterval(clock) })
/** 邀约组页开了任务：切到任务页看进度 */
function onGroupTask(task: OutreachTaskRow) {
  emit('notify', t('creatorHub.outreach.groups.started', { name: task.name }), 'success')
  sub.value = 'tasks'
  openId.value = ''
  void loadTasks().then(() => openTask(task.id)).catch(() => undefined)
}
</script>

<template>
  <div class="vg-stack" data-testid="creator-outreach-panel">
    <div class="co-head">
      <div class="co-sub" role="tablist">
        <button type="button" :class="{ 'is-on': sub === 'tasks' }" @click="sub = 'tasks'"><ListChecks :size="14" />{{ t('creatorHub.outreach.sub.tasks') }}<em v-if="attention">{{ attention }}</em></button>
        <button type="button" :class="{ 'is-on': sub === 'groups' }" data-testid="creator-outreach-sub-groups" @click="sub = 'groups'"><Layers :size="14" />{{ t('creatorHub.outreach.sub.groups') }}</button>
        <button type="button" :class="{ 'is-on': sub === 'inbox' }" @click="sub = 'inbox'"><Inbox :size="14" />{{ t('creatorHub.outreach.sub.inbox') }}</button>
        <button type="button" :class="{ 'is-on': sub === 'effect' }" @click="sub = 'effect'"><BarChart3 :size="14" />{{ t('creatorHub.outreach.sub.effect') }}</button>
      </div>
      <span class="vg-toolbar__spacer" style="flex: 1" />
      <button v-if="sub === 'tasks'" class="vg-btn vg-btn--sm vg-btn--outline" @click="toggleSettings"><Settings2 :size="13" />{{ t('creatorHub.outreach.settings.title') }}</button>
      <button class="vg-btn vg-btn--sm vg-btn--primary" @click="emit('goDiscover')"><Send :size="13" />{{ t('creatorHub.outreach.bar.invite') }}</button>
    </div>

    <!-- 任务 -->
    <template v-if="sub === 'tasks'">
      <ChOutreachSettings v-if="showSettings && settings" :settings="settings" @saved="onSettingsSaved" />
      <div v-for="shop in verifyShops" :key="shop.id" class="co-verify" data-testid="creator-outreach-verify">
        <ShieldAlert :size="20" />
        <div><b>{{ t('creatorHub.outreach.tasks.verifyTitle', { shop: shop.name }) }}</b>{{ t('creatorHub.outreach.tasks.verifyDesc') }}</div>
        <div class="co-verify__actions">
          <button class="vg-btn vg-btn--sm vg-btn--outline" @click="openVerify(shop)"><ExternalLink :size="13" />{{ t('creatorHub.outreach.tasks.verifyOpen') }}</button>
          <button class="vg-btn vg-btn--sm vg-btn--primary" @click="verified(shop)"><Play :size="13" />{{ t('creatorHub.outreach.tasks.verifyDone') }}</button>
        </div>
      </div>

      <div v-if="!tasks.length" class="vg-card vg-empty">
        <span class="vg-empty__icon"><Send :size="26" /></span>
        <h3>{{ t('creatorHub.outreach.tasks.empty') }}</h3>
        <p>{{ t('creatorHub.outreach.tasks.emptyDesc') }}</p>
        <p class="vg-muted" style="font-size: 12px">{{ t('creatorHub.outreach.tasks.scorehub') }}</p>
      </div>
      <div v-else class="co-taskwrap" :class="{ 'has-drawer': Boolean(detail) }">
        <section class="vg-card vg-card--flush">
          <div class="ch-table-scroll">
            <table class="vg-table vg-table--compact">
              <thead>
                <tr>
                  <th>{{ t('creatorHub.outreach.tasks.colName') }}</th>
                  <th v-if="showShop">{{ t('creatorHub.outreach.tasks.colShop') }}</th>
                  <th>{{ t('creatorHub.outreach.tasks.colProgress') }}</th>
                  <th>{{ t('creatorHub.outreach.tasks.colStatus') }}</th>
                  <th v-if="!detail">{{ t('creatorHub.outreach.tasks.colNext') }}</th>
                  <th>{{ t('creatorHub.samples.colActions') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="task in tasks" :key="task.id" class="co-rowbtn" :class="{ 'co-row-on': openId === task.id }" @click="openTask(task.id)">
                  <td>
                    <div class="co-task-name">
                      <b><span class="co-kind" :class="kindClass(task)"><Eraser v-if="task.kind === 'groups'" :size="11" /><PackageCheck v-else-if="task.kind === 'samples'" :size="11" /><ListPlus v-else-if="task.fill" :size="11" /><AlarmClock v-else-if="task.followOf" :size="11" /><Send v-else-if="task.kind === 'invite'" :size="11" /><MessageSquare v-else :size="11" />{{ kindLabel(task) }}</span><span class="vg-ellipsis">{{ task.name }}</span></b>
                      <small>{{ formatDateTime(task.createdAt) }}<template v-if="task.products?.length"> · {{ task.products.length }} SP · {{ task.products[0].commission }}%</template><template v-if="task.window"> · <CalendarClock :size="11" style="vertical-align: -1px" /> {{ windowText(task) }}</template><template v-if="task.follow"> · <AlarmClock :size="11" style="vertical-align: -1px" /> {{ t('creatorHub.outreach.follow.tag', { days: task.follow.days.join('/') }) }}</template></small>
                    </div>
                  </td>
                  <td v-if="showShop" class="vg-muted">{{ task.shopName }}</td>
                  <td>
                    <div class="co-prog">
                      <div class="vg-progress"><span class="vg-progress__bar"><span class="vg-progress__fill" :class="{ 'vg-progress__fill--fail': task.counts.failed > task.counts.done }" :style="{ width: `${percent(task)}%` }" /></span></div>
                      {{ t('creatorHub.outreach.tasks.progress', { done: sent(task), total: task.total }) }}
                    </div>
                    <div v-if="task.counts.failed || task.counts.skipped" class="vg-muted" style="font-size: 11.5px; margin-top: 3px">
                      <template v-for="(part, index) in progressParts(task)" :key="part.key"><template v-if="index"> · </template><span :style="part.key === 'failed' ? 'color: var(--vg-red)' : ''">{{ t(`creatorHub.outreach.itemStatus.${part.key}`) }} {{ part.count }}</span></template>
                    </div>
                  </td>
                  <td>
                    <span class="vg-pill" :class="statusTone(task)">{{ queuedByWindow(task) ? t('creatorHub.outreach.status.queued') : t(`creatorHub.outreach.status.${task.status}`) }}</span>
                    <div v-if="task.note && task.note !== 'user' && task.note !== 'window'" class="vg-muted" style="font-size: 11.5px; margin-top: 3px; max-width: 220px">{{ t(`creatorHub.outreach.note.${task.note}`) }}</div>
                  </td>
                  <td v-if="!detail" class="vg-muted ch-nowrap vg-num">{{ nextText(task) }}</td>
                  <td class="ch-nowrap" @click.stop>
                    <button v-if="task.status === 'running'" class="vg-icon-btn" :disabled="busyId === task.id" :title="t('creatorHub.outreach.tasks.pause')" @click="act(task, 'pause')"><Pause :size="14" /></button>
                    <button v-else-if="task.status === 'paused' || task.status === 'verify'" class="vg-icon-btn" :disabled="busyId === task.id" :title="t('creatorHub.outreach.tasks.resume')" @click="act(task, 'resume')"><Play :size="14" /></button>
                    <button v-if="task.status !== 'done' && task.status !== 'stopped'" class="vg-icon-btn" :disabled="busyId === task.id" :title="t('creatorHub.outreach.tasks.stop')" @click="act(task, 'stop')"><Square :size="13" /></button>
                    <button v-if="task.counts.failed || task.counts.stopped" class="vg-icon-btn" :disabled="busyId === task.id" :title="t('creatorHub.outreach.tasks.retry')" @click="act(task, 'retry')"><RotateCcw :size="14" /></button>
                    <button v-if="task.status !== 'running'" class="vg-icon-btn vg-icon-btn--danger" :disabled="busyId === task.id" :title="t('creatorHub.outreach.tasks.remove')" @click="act(task, 'remove')"><Trash2 :size="14" /></button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <aside v-if="detail" class="co-drawer" data-testid="creator-outreach-detail">
          <div class="co-drawer__head">
            <div class="co-drawer__title"><span class="co-kind" :class="kindClass(detail.task)">{{ kindLabel(detail.task) }}</span><span class="vg-ellipsis">{{ detail.task.name }}</span><button class="vg-icon-btn" :aria-label="t('creatorHub.actions.close')" @click="openTask(detail.task.id)"><X :size="15" /></button></div>
            <div class="co-mini">
              <div><small>{{ t('creatorHub.outreach.itemStatus.done') }}</small><b>{{ detail.task.counts.done }}</b></div>
              <div><small>{{ t('creatorHub.outreach.itemStatus.queued') }}</small><b>{{ detail.task.counts.queued + detail.task.counts.running }}</b></div>
              <div><small>{{ t('creatorHub.outreach.itemStatus.skipped') }}</small><b>{{ detail.task.counts.skipped }}</b></div>
              <div><small>{{ t('creatorHub.outreach.itemStatus.failed') }}</small><b :style="detail.task.counts.failed ? 'color: var(--vg-red)' : ''">{{ detail.task.counts.failed }}</b></div>
            </div>
            <div v-if="detail.task.platformSkipped" class="co-tip"><AlertTriangle :size="13" />{{ t('creatorHub.outreach.tasks.platformSkipped', { count: detail.task.platformSkipped }) }}</div>
            <div v-if="detail.task.groups?.length" class="co-groups"><span v-for="group in detail.task.groups" :key="group.id">{{ group.name }} · {{ group.count }}</span></div>
            <div v-if="detail.task.message" class="co-bubble" style="background: var(--theme-panel-soft); color: var(--theme-text-secondary); box-shadow: none; font-size: 12.5px">{{ detail.task.message }}</div>
          </div>
          <div class="co-filter">
            <button v-for="key in (['all', 'done', 'queued', 'skipped', 'failed'] as const)" :key="key" type="button" :class="{ 'is-on': itemFilter === key }" @click="itemFilter = key; shown = 200">{{ key === 'all' ? t('creatorHub.outreach.tasks.all') : t(`creatorHub.outreach.itemStatus.${key}`) }}</button>
          </div>
          <div class="co-dlist">
            <div v-for="item in filteredItems.slice(0, shown)" :key="item.id" class="co-dlist__item">
              <img v-if="item.avatar && !brokenAvatars.has(item.avatar)" class="vg-avatar" :src="item.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(item.avatar)" />
              <span v-else class="vg-avatar">{{ (item.nickname || item.handle || '?').slice(0, 1) }}</span>
              <span class="vg-list__main"><span class="vg-list__title vg-ellipsis">{{ item.nickname || item.handle }}</span><span class="vg-list__sub vg-ellipsis" :title="itemNote(item)"><template v-if="detail.task.kind !== 'groups'">@{{ item.handle }}</template><template v-if="itemNote(item)"><template v-if="detail.task.kind !== 'groups'"> · </template>{{ itemNote(item) }}</template></span></span>
              <span class="vg-pill" :class="itemTone(item)">{{ t(`creatorHub.outreach.itemStatus.${item.status}`) }}</span>
            </div>
            <div v-if="filteredItems.length > shown" class="co-dlist__more"><button class="vg-link" @click="shown += 200">{{ t('creatorHub.outreach.tasks.more', { count: filteredItems.length - shown }) }}</button></div>
          </div>
          <div v-if="detail.task.counts.failed" class="co-drawer__foot">
            <button class="vg-btn vg-btn--sm vg-btn--soft" :disabled="busyId === detail.task.id" @click="act(detail.task, 'retry')"><RotateCcw :size="13" />{{ t('creatorHub.outreach.tasks.retry') }}</button>
          </div>
        </aside>
      </div>
    </template>

    <!-- 邀约组 -->
    <ChGroupsPanel v-else-if="sub === 'groups'" :shops="shops" :shop-id="shopId" :tick="tick" @notify="(text, tone) => emit('notify', text, tone)" @started="onGroupTask" />

    <!-- 消息 -->
    <section v-else-if="sub === 'inbox'" class="vg-card vg-card--flush">
      <div v-if="!conversations.length" class="vg-empty">
        <span class="vg-empty__icon"><Inbox :size="26" /></span>
        <h3>{{ t('creatorHub.outreach.inbox.empty') }}</h3>
      </div>
      <div v-else class="co-inbox">
        <div class="co-conv">
          <div class="co-conv__bar"><label class="vg-search"><Search :size="15" /><input v-model="convQuery" class="vg-input" :placeholder="t('creatorHub.outreach.inbox.search')" /></label></div>
          <div class="co-conv__seg">
            <button v-for="key in (['all', 'invited', 'messaged'] as const)" :key="key" type="button" :class="{ 'is-on': convTab === key }" @click="convTab = key">{{ t(`creatorHub.outreach.inbox.tabs.${key}`) }}<em>{{ convCounts[key] }}</em></button>
          </div>
          <div class="co-conv__list">
            <button v-for="item in convList" :key="`${item.shopId}:${item.creatorId}`" type="button" class="co-conv__item" :class="{ 'is-on': convKey === `${item.shopId}:${item.creatorId}` }" @click="pickConversation(item)">
              <img v-if="item.avatar && !brokenAvatars.has(item.avatar)" class="vg-avatar" :src="item.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(item.avatar)" />
              <span v-else class="vg-avatar">{{ (item.nickname || item.handle || '?').slice(0, 1) }}</span>
              <span class="vg-list__main">
                <span class="vg-list__title"><span class="vg-ellipsis" style="margin: 0; color: inherit; font-size: inherit; font-weight: 600">{{ item.nickname || item.handle }}</span><span>{{ formatDate(item.lastAt) }}</span></span>
                <span class="vg-list__sub">{{ item.messages.length ? item.messages[item.messages.length - 1].text : t('creatorHub.outreach.inbox.invitedAt', { time: formatDate(item.invitedAt) }) }}</span>
              </span>
            </button>
          </div>
        </div>
        <div class="co-chat">
          <template v-if="current">
            <div class="co-chat__head">
              <img v-if="current.avatar && !brokenAvatars.has(current.avatar)" class="vg-avatar" :src="current.avatar" alt="" referrerpolicy="no-referrer" />
              <span v-else class="vg-avatar">{{ (current.nickname || current.handle || '?').slice(0, 1) }}</span>
              <span class="vg-list__main"><span class="vg-list__title">{{ current.nickname || current.handle }}</span><span class="vg-list__sub">@{{ current.handle }}<template v-if="showShop"> · {{ current.shopName }}</template></span></span>
              <button class="vg-btn vg-btn--sm vg-btn--soft" data-testid="creator-outreach-open-chat" @click="openChat(current)"><ExternalLink :size="13" />{{ t('creatorHub.outreach.inbox.openChat') }}</button>
            </div>
            <div class="co-msgs">
              <span v-if="current.invitedAt" class="co-sys"><Send :size="12" />{{ t('creatorHub.outreach.inbox.invitedAt', { time: formatDateTime(current.invitedAt) }) }}</span>
              <div v-for="(message, index) in current.messages" :key="index" class="co-msg">{{ message.text }}<small>{{ formatDateTime(message.at) }}</small></div>
            </div>
            <div class="co-chat__foot co-tip"><MessageSquare :size="13" />{{ t('creatorHub.outreach.inbox.openChatHint') }}</div>
          </template>
          <div v-else class="vg-empty"><p>{{ t('creatorHub.outreach.inbox.pick') }}</p></div>
        </div>
        <div class="co-side">
          <template v-if="current">
            <h5>{{ t('creatorHub.outreach.inbox.timeline') }}</h5>
            <div class="co-tl">
              <div v-for="(step, index) in timeline" :key="index" :class="{ 'is-yes': step.yes }"><i /><span>{{ step.text }}<small v-if="step.at">{{ formatDate(step.at) }}</small></span></div>
            </div>
            <div v-if="convDetail?.pool" class="vg-stack" style="gap: 6px">
              <div class="co-kv"><span>{{ t('creatorHub.outreach.inbox.followers') }}</span>{{ formatCount(convDetail.pool.followers) }}</div>
              <div class="co-kv"><span>GMV</span>{{ convDetail.pool.gmvRange || '–' }}</div>
              <div class="co-kv"><span>{{ t('creatorHub.outreach.inbox.shop') }}</span>{{ current.shopName }}</div>
            </div>
          </template>
        </div>
      </div>
    </section>

    <!-- 效果 -->
    <template v-else>
      <div v-if="!funnel || !funnel.invited" class="vg-card vg-empty">
        <span class="vg-empty__icon"><BarChart3 :size="26" /></span>
        <h3>{{ t('creatorHub.outreach.effect.empty') }}</h3>
        <p>{{ t('creatorHub.outreach.effect.hint') }}</p>
      </div>
      <template v-else>
        <div class="co-funnel">
          <div class="co-fn"><small>{{ t('creatorHub.outreach.effect.creators') }}</small><b>{{ formatCount(funnel.creators) }}</b><span class="vg-muted">{{ t('creatorHub.outreach.effect.invited') }} {{ formatCount(funnel.invited) }}</span><div class="co-fn__bar"><u style="width: 100%" /></div></div>
          <div class="co-fn"><small>{{ t('creatorHub.outreach.effect.sampled') }}</small><b>{{ formatCount(funnel.sampled) }}</b><span>{{ rate(funnel.sampled, funnel.creators) }}</span><div class="co-fn__bar"><u :style="{ width: `${funnel.creators ? (funnel.sampled / funnel.creators) * 100 : 0}%` }" /></div></div>
          <div class="co-fn"><small>{{ t('creatorHub.outreach.effect.posted') }}</small><b>{{ formatCount(funnel.posted) }}</b><span>{{ rate(funnel.posted, funnel.creators) }}</span><div class="co-fn__bar"><u :style="{ width: `${funnel.creators ? (funnel.posted / funnel.creators) * 100 : 0}%` }" /></div></div>
          <div class="co-fn"><small>{{ t('creatorHub.outreach.effect.sold') }}</small><b>{{ formatCount(funnel.sold) }}</b><span>{{ rate(funnel.sold, funnel.creators) }}</span><div class="co-fn__bar"><u :style="{ width: `${funnel.creators ? (funnel.sold / funnel.creators) * 100 : 0}%` }" /></div></div>
          <div class="co-fn"><small>{{ t('creatorHub.outreach.effect.gmv') }}</small><b>{{ money(funnel.gmv) }}</b></div>
        </div>
        <section class="vg-card vg-card--flush">
          <div class="vg-card__head" style="padding: 12px 16px"><span class="vg-card__title">{{ t('creatorHub.outreach.effect.batches') }}</span><span class="vg-muted" style="font-size: 12px">{{ t('creatorHub.outreach.effect.hint') }}</span></div>
          <div class="ch-table-scroll">
            <table class="vg-table vg-table--compact">
              <thead><tr><th>{{ t('creatorHub.outreach.effect.colBatch') }}</th><th v-if="showShop">{{ t('creatorHub.outreach.tasks.colShop') }}</th><th class="num">{{ t('creatorHub.outreach.effect.colCommission') }}</th><th class="num">{{ t('creatorHub.outreach.effect.creators') }}</th><th class="num">{{ t('creatorHub.outreach.effect.sampled') }}</th><th class="num">{{ t('creatorHub.outreach.effect.posted') }}</th><th class="num">{{ t('creatorHub.outreach.effect.sold') }}</th><th class="num">{{ t('creatorHub.outreach.effect.gmv') }}</th></tr></thead>
              <tbody>
                <tr v-for="batch in funnel.batches" :key="batch.taskId">
                  <td><div class="co-task-name"><b>{{ batch.name }}</b><small>{{ formatDate(batch.at) }}</small></div></td>
                  <td v-if="showShop" class="vg-muted">{{ batch.shopName }}</td>
                  <td class="num">{{ batch.commission != null ? `${batch.commission}%` : '–' }}</td>
                  <td class="num">{{ batch.invited }}</td>
                  <td class="num">{{ batch.sampled }} <span class="vg-muted">{{ rate(batch.sampled, batch.invited) }}</span></td>
                  <td class="num">{{ batch.posted }} <span class="vg-muted">{{ rate(batch.posted, batch.invited) }}</span></td>
                  <td class="num">{{ batch.sold }} <span class="vg-muted">{{ rate(batch.sold, batch.invited) }}</span></td>
                  <td class="num">{{ money(batch.gmv) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>
    </template>
  </div>
</template>
