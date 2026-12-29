<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
import { isOwner } from '@/lib/teamAccess'
import { vNeed } from '@/lib/teamNeed'
import { usePageLoader } from '@/lib/pageCache'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AlarmClock, AlertTriangle, BarChart3, CalendarClock, Eraser, ExternalLink, Inbox, Layers, ListChecks, ListPlus, Loader2, MessageSquare, PackageCheck, Pause, Play, RotateCcw, Send, Settings2, ShieldAlert, Square, Timer, Trash2, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { regionOffset, type OutreachItem, type OutreachItemStatus, type OutreachSettings, type OutreachSkip, type OutreachTaskDetail, type OutreachTaskRow } from '../../../../../shared/creatorOutreach'
import { brokenAvatars } from './brokenAvatars'
import ChEffectPanel from './ChEffectPanel.vue'
import ChOutreachSettings from './ChOutreachSettings.vue'
import ChGroupsPanel from './ChGroupsPanel.vue'
import ChInboxPanel from './ChInboxPanel.vue'
import type { InboxTarget } from './inboxTarget'
import { initialOf, creatorHubError, formatCount, formatDate, formatDateTime } from './creatorHubFormat'

/** 没回的、全部聊天是同一页，只是先看哪些 */
type Sub = 'unreply' | 'inbox' | 'tasks' | 'groups' | 'effect'
const SUBS = [{ key: 'unreply', icon: Inbox }, { key: 'inbox', icon: MessageSquare }, { key: 'tasks', icon: ListChecks }, { key: 'groups', icon: Layers }, { key: 'effect', icon: BarChart3 }] as const
const props = defineProps<{ shops: CreatorHubShop[]; shopId?: string; showShop: boolean; tick: number; inboxTarget?: InboxTarget | null; /** 从「今天」点过来：打开这个任务 */ taskTarget?: string }>()
const emit = defineEmits<{ notify: [text: string, tone: 'info' | 'success' | 'error']; goDiscover: []; /** 去达人广场找很适合的人 */ goFind: []; goSamples: [stage: 'toShip' | 'awaiting']; inboxOpened: []; taskOpened: [] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub
const SUB_KEY = 'creatorHub.outreachSub'

const sub = ref<Sub>(SUBS.find((item) => item.key === localStorage.getItem(SUB_KEY))?.key || 'unreply')
watch(sub, (value) => { try { localStorage.setItem(SUB_KEY, value) } catch { /* storage unavailable */ } })
// 别处点「去回复」、新回复提醒：切到消息
watch(() => props.inboxTarget, (value) => { if (value) sub.value = value.conversationId && !value.filter ? 'inbox' : 'unreply' }, { immediate: true })
/** 几位在等回话（和顶上店铺的范围一样） */
const waiting = ref(0)
let waitSeq = 0
async function loadWaiting() {
  const mine = ++waitSeq
  const rows = await api.inboxSummary(props.shopId).catch(() => null)
  if (rows && mine === waitSeq) waiting.value = rows.reduce((sum, row) => sum + row.unreply, 0)
}

/* ---------------- 任务 */
const tasks = ref<OutreachTaskRow[]>([])
const tasksReady = ref(false)
const taskLoader = usePageLoader()
const openId = ref('')
const detail = ref<OutreachTaskDetail | null>(null)
const itemFilter = ref<'all' | OutreachItemStatus>('all')
const shown = ref(200)
/** 详情里组名、话术很长时先收着 */
const showGroups = ref(false)
const showMessage = ref(false)
const GROUPS_SHOWN = 3
const longMessage = (text: string) => text.length > 90 || text.split('\n').length > 3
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
const waitUntil = (task: OutreachTaskRow) => (task.status === 'running' ? task.nextAt || task.holdUntil || task.resumeAt : undefined)
const anyWaiting = computed(() => tasks.value.some(waitUntil))

async function loadTasks() {
  const shopId = props.shopId
  const fresh = await taskLoader.run(`creatorHub.outreachTasks:${shopId || ''}`, () => api.outreachList(shopId), (value) => { tasks.value = value; tasksReady.value = true; now.value = Date.now() })
  if (fresh && openId.value) await loadDetail()
}
async function loadDetail() {
  const id = openId.value
  if (!id) { detail.value = null; return }
  try {
    const value = await api.outreachDetail(id)
    // 点得快时，先点的那个后回来：不要盖住现在打开的
    if (openId.value === id) detail.value = value
  } catch { if (openId.value === id) { openId.value = ''; detail.value = null } }
}
function openTask(id: string) {
  if (openId.value === id) { openId.value = ''; detail.value = null; return }
  openId.value = id
  itemFilter.value = 'all'
  shown.value = 200
  showGroups.value = false
  showMessage.value = false
  void loadDetail()
}
watch(() => props.taskTarget, (id) => {
  if (!id) return
  sub.value = 'tasks'
  if (openId.value !== id) openTask(id)
  emit('taskOpened')
}, { immediate: true })
/** 停止、删除前说清楚：邀约和它的自动跟进是连着的 */
function confirmText(task: OutreachTaskRow, kind: 'stop' | 'remove') {
  const tail = task.followOf ? 'FollowTask' : task.follow && !task.followOff ? 'Follow' : ''
  return t(`creatorHub.outreach.tasks.${kind}Confirm${tail}`)
}
async function toggleFollow(task: OutreachTaskRow) {
  busyId.value = task.id
  try {
    await api.outreachFollow(task.id, Boolean(task.followOff))
    await loadTasks()
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') } finally { busyId.value = '' }
}
async function act(task: OutreachTaskRow, kind: 'pause' | 'resume' | 'stop' | 'retry' | 'remove') {
  if ((kind === 'stop' || kind === 'remove') && !(await askConfirm(confirmText(task, kind), { danger: true }))) return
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
  if (showSettings.value) { showSettings.value = false; return }
  try {
    if (!settings.value) settings.value = await api.outreachSettings()
    showSettings.value = true
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
function onSettingsSaved(value: OutreachSettings) {
  settings.value = value
  showSettings.value = false
  emit('notify', t('creatorHub.outreach.settings.saved'), 'success')
}

/** 要发的人：跳过的不算 */
const toSend = (task: OutreachTaskRow) => Math.max(0, task.total - task.counts.skipped)
const percent = (task: OutreachTaskRow) => (toSend(task) ? Math.round((task.counts.done / toSend(task)) * 100) : 0)
const progressText = (task: OutreachTaskRow) => t(`creatorHub.outreach.tasks.${task.kind === 'invite' || task.kind === 'message' ? 'progress' : 'progressDone'}`, { done: task.counts.done, total: toSend(task) })
/** 今天发完了 / 额度满了 / 断网：还在进行，只是在等，到点自己接着来 */
const isWaiting = (task: OutreachTaskRow) => task.status === 'running' && ['dailyLimit', 'quota', 'offline', 'trialCheck', 'waitTrial'].includes(task.note || '')
function statusText(task: OutreachTaskRow) {
  return t(`creatorHub.outreach.status.${queuedByWindow(task) ? 'queued' : isWaiting(task) ? 'waiting' : task.status}`)
}
function noteText(task: OutreachTaskRow) {
  if (!task.note || task.note === 'user' || task.note === 'window') return ''
  // 试发没过：下面那句「只进组 N 人」已经说清楚了
  if (task.note === 'trialLow' && task.trial?.state === 'failed') return ''
  return t(`creatorHub.outreach.note.${task.note === 'quota' && task.status === 'running' ? 'quotaWait' : task.note}`)
}
/** 先试发一小批：正在试、试过了正常、进组太少停下了 */
function trialText(task: OutreachTaskRow) {
  const trial = task.trial
  // 改发私信的、停掉的：只说结果，不说试发
  if (!trial || task.note === 'repeatRefused' || (trial.state === 'sending' && ['done', 'stopped'].includes(task.status))) return ''
  return t(`creatorHub.outreach.trial.state.${trial.state}`, { n: trial.joined ?? 0, size: trial.size })
}
const trialStopped = (task: OutreachTaskRow) => task.trial?.state === 'failed' && task.status === 'paused'
const resumeText = (task: OutreachTaskRow) => (trialStopped(task) ? t('creatorHub.outreach.trial.sendRest', { n: formatCount(task.counts.queued + task.counts.running) }) : t('creatorHub.outreach.tasks.resume'))
/** 平台不让再邀约老达人时，改发的那个私信任务 */
const messageTask = (task: OutreachTaskRow) => tasks.value.find((item) => item.id === task.repeat?.messageTask)
function statusTone(task: OutreachTaskRow) {
  if (queuedByWindow(task) || (isWaiting(task) && task.note === 'dailyLimit')) return 'vg-pill--blue'
  if (isWaiting(task)) return 'vg-pill--amber'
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
/** 时间段和每天的量都按店铺当地时间算，几点开始也按当地时间说：今天 21:05 / 明天 09:00 / 01-06 09:00 */
const shopOffset = (shopId: string) => regionOffset(props.shops.find((shop) => shop.id === shopId)?.region)
function shopTime(at: number, shopId: string) {
  const shift = shopOffset(shopId) * 3_600_000
  const text = new Date(at + shift).toISOString()
  const days = Math.floor((at + shift) / 86_400_000) - Math.floor((now.value + shift) / 86_400_000)
  if (days === 0) return t('creatorHub.outreach.tasks.nextToday', { time: text.slice(11, 16) })
  if (days === 1) return t('creatorHub.outreach.tasks.nextTomorrow', { time: text.slice(11, 16) })
  return text.slice(5, 16).replace('T', ' ')
}
function nextText(task: OutreachTaskRow) {
  const at = waitUntil(task)
  if (!at) return '–'
  if (queuedByWindow(task)) return t('creatorHub.outreach.window.startsAtLocal', { time: shopTime(at, task.shopId) })
  const seconds = Math.round((at - now.value) / 1000)
  if (seconds <= 0) return t('creatorHub.outreach.tasks.nextSoon')
  if (seconds <= 180) return t('creatorHub.outreach.tasks.nextIn', { seconds })
  // 电脑和店铺不在一个时区时说明是店铺当地的时间
  const sameClock = shopOffset(task.shopId) * 60 === -new Date(at).getTimezoneOffset()
  const time = sameClock ? shopTime(at, task.shopId) : t('creatorHub.outreach.tasks.shopLocal', { time: shopTime(at, task.shopId) })
  if (!isWaiting(task)) return time
  return t(`creatorHub.outreach.tasks.${task.note === 'dailyLimit' ? 'nextResume' : 'nextRetry'}`, { time })
}
const filteredItems = computed(() => (detail.value?.items || []).filter((item) => itemFilter.value === 'all' || item.status === itemFilter.value))
/** 按原因数一数跳过了多少人，多的在前 */
const skipSummary = computed(() => {
  const counts = new Map<OutreachSkip, number>()
  for (const item of detail.value?.items || []) if (item.status === 'skipped' && item.skip) counts.set(item.skip, (counts.get(item.skip) || 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])
})
function itemTone(item: OutreachItem) {
  return item.status === 'done' ? 'vg-pill--green' : item.status === 'failed' ? 'vg-pill--red' : item.status === 'skipped' ? 'vg-pill--amber' : item.status === 'running' ? 'vg-pill--accent' : ''
}
function progressParts(task: OutreachTaskRow) {
  return (['failed', 'skipped', 'stopped'] as const).filter((key) => task.counts[key]).map((key) => ({ key, count: task.counts[key] }))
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

/* ---------------- 效果：看最近几天发的，记住上次选的 */
const DAYS_KEY = 'creatorHub.outreachEffectDays'
const EFFECT_DAYS = [30, 90, 0] as const
const effectDays = ref(((): number => { const value = Number(localStorage.getItem(DAYS_KEY) ?? 30); return (EFFECT_DAYS as readonly number[]).includes(value) ? value : 30 })())
watch(effectDays, (value) => { try { localStorage.setItem(DAYS_KEY, String(value)) } catch { /* storage unavailable */ } })

/* ---------------- 刷新 */
async function load() {
  try {
    if (sub.value === 'tasks') await loadTasks()
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
watch(sub, load)
watch(() => props.shopId, () => {
  openId.value = ''
  detail.value = null
  tasks.value = []
  tasksReady.value = false
  void load()
  void loadWaiting()
  if (sub.value !== 'tasks') void loadTasks().catch(() => undefined)
})
// 后台推送：有任务变了
watch(() => props.tick, () => { void loadTasks().catch(() => undefined); void loadWaiting() })
onMounted(() => {
  void load()
  void loadWaiting()
  // 停在别的子页时，「任务」上的提醒数字也要有
  if (sub.value !== 'tasks') void loadTasks().catch(() => undefined)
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
    <div class="km-filterrow">
      <div class="vg-seg vg-seg--sm" role="tablist">
        <button v-for="item in SUBS" :key="item.key" type="button" class="vg-seg__btn" :class="{ 'is-active': sub === item.key }" role="tab" :aria-selected="sub === item.key" :data-testid="`creator-outreach-sub-${item.key}`" @click="sub = item.key"><component :is="item.icon" :size="14" />{{ t(`creatorHub.outreach.sub.${item.key}`) }}<span v-if="item.key === 'unreply' && waiting" class="vg-num">{{ waiting }}</span><span v-if="item.key === 'tasks' && attention" class="km-tag danger">{{ attention }}</span></button>
      </div>
      <div class="km-filterrow__right">
        <select v-if="sub === 'effect'" v-model.number="effectDays" class="vg-select" :aria-label="t('creatorHub.outreach.effect.days.label')" data-testid="creator-hub-effect-days">
          <option v-for="n in EFFECT_DAYS" :key="n" :value="n">{{ n ? t('creatorHub.outreach.effect.days.recent', { n }) : t('creatorHub.outreach.effect.days.all') }}</option>
        </select>
        <button v-if="sub === 'tasks'" class="vg-btn" :aria-expanded="showSettings" @click="toggleSettings"><Settings2 :size="14" />{{ t('creatorHub.outreach.settings.title') }}</button>
        <button class="vg-btn" :class="{ 'vg-btn--primary': sub === 'tasks' && !verifyShops.length }" @click="emit('goDiscover')"><Send :size="14" />{{ t('creatorHub.outreach.bar.invite') }}</button>
      </div>
    </div>

    <!-- 任务 -->
    <template v-if="sub === 'tasks'">
      <ChOutreachSettings v-if="showSettings && settings" :settings="settings" @saved="onSettingsSaved" />
      <div v-for="shop in verifyShops" :key="shop.id" class="co-verify" data-testid="creator-outreach-verify">
        <ShieldAlert :size="20" />
        <div><b>{{ t('creatorHub.outreach.tasks.verifyTitle', { shop: shop.name }) }}</b>{{ t('creatorHub.outreach.tasks.verifyDesc') }}</div>
        <div class="co-verify__actions">
          <button v-if="isOwner()" class="vg-btn vg-btn--sm vg-btn--outline" @click="openVerify(shop)"><ExternalLink :size="13" />{{ t('creatorHub.outreach.tasks.verifyOpen') }}</button>
          <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm vg-btn--primary" @click="verified(shop)"><Play :size="13" />{{ t('creatorHub.outreach.tasks.verifyDone') }}</button>
        </div>
      </div>

      <div v-if="!tasks.length && !tasksReady" class="vg-card vg-empty"><Loader2 v-if="taskLoader.loading.value" :size="22" class="vg-spin" /><button v-else class="vg-btn vg-btn--sm vg-btn--outline" @click="load">{{ t('creatorHub.actions.retry') }}</button></div>
      <div v-else-if="!tasks.length" class="vg-card vg-empty">
        <span class="vg-empty__icon"><Send :size="26" /></span>
        <h3>{{ t('creatorHub.outreach.tasks.empty') }}</h3>
        <p>{{ t('creatorHub.outreach.tasks.emptyDesc') }}</p>
        <p class="vg-muted" style="font-size: 12px">{{ t('creatorHub.outreach.tasks.scorehub') }}</p>
      </div>
      <div v-else class="co-taskwrap" :class="{ 'has-drawer': Boolean(detail) }">
        <section class="vg-card vg-card--flush">
          <div class="ch-table-scroll">
            <table class="vg-table vg-table--compact co-tasks">
              <thead>
                <tr>
                  <th>{{ t('creatorHub.outreach.tasks.colName') }}</th>
                  <th v-if="showShop && !detail">{{ t('creatorHub.outreach.tasks.colShop') }}</th>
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
                      <small>{{ formatDateTime(task.createdAt) }}<template v-if="showShop && detail"> · {{ task.shopName }}</template><template v-if="task.products?.length"> · {{ t('creatorHub.outreach.effect.nProducts', { n: task.products.length }) }} · {{ task.products[0].commission }}%</template><template v-if="task.window"> · <CalendarClock :size="11" style="vertical-align: -1px" /> {{ windowText(task) }}</template><template v-if="task.follow && !task.followOff"> · <AlarmClock :size="11" style="vertical-align: -1px" /> {{ t('creatorHub.outreach.follow.tag', { days: task.follow.days.join('/') }) }}</template></small>
                    </div>
                  </td>
                  <td v-if="showShop && !detail" class="vg-muted">{{ task.shopName }}</td>
                  <td>
                    <div class="co-prog">
                      <div v-if="task.status !== 'done' && task.status !== 'stopped'" class="vg-progress"><span class="vg-progress__bar"><span class="vg-progress__fill" :class="{ 'vg-progress__fill--fail': task.counts.failed > task.counts.done }" :style="{ width: `${percent(task)}%` }" /></span></div>
                      {{ progressText(task) }}
                    </div>
                    <div v-if="progressParts(task).length" class="co-prog__sub">
                      <template v-for="(part, index) in progressParts(task)" :key="part.key"><template v-if="index"> · </template><span :class="`is-${part.key}`">{{ t(`creatorHub.outreach.itemStatus.${part.key}`) }} {{ part.count }}</span></template>
                    </div>
                  </td>
                  <td>
                    <span class="vg-pill" :class="statusTone(task)">{{ statusText(task) }}</span>
                    <div v-if="noteText(task)" class="vg-muted" style="font-size: 12px; margin-top: 3px; max-width: 220px">{{ noteText(task) }}</div>
                    <div v-if="trialText(task)" class="co-trial" :class="`is-${task.trial?.state}`" data-testid="creator-outreach-trial">{{ trialText(task) }}</div>
                  </td>
                  <td v-if="!detail" class="vg-muted ch-nowrap vg-num">{{ nextText(task) }}</td>
                  <td class="ch-nowrap" @click.stop>
                    <button v-if="task.status === 'running'" class="vg-icon-btn" :disabled="busyId === task.id" :title="t('creatorHub.outreach.tasks.pause')" @click="act(task, 'pause')"><Pause :size="14" /></button>
                    <button v-else-if="task.status === 'paused' || task.status === 'verify'" v-need="['creators','contactCreators']" class="vg-icon-btn" :disabled="busyId === task.id" :title="resumeText(task)" :aria-label="resumeText(task)" @click="act(task, 'resume')"><Play :size="14" /></button>
                    <button v-if="task.status !== 'done' && task.status !== 'stopped'" class="vg-icon-btn" :disabled="busyId === task.id" :title="t('creatorHub.outreach.tasks.stop')" @click="act(task, 'stop')"><Square :size="13" /></button>
                    <button v-if="task.counts.failed || task.counts.stopped" v-need="['creators','contactCreators']" class="vg-icon-btn" :disabled="busyId === task.id" :title="t('creatorHub.outreach.tasks.retry')" @click="act(task, 'retry')"><RotateCcw :size="14" /></button>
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
              <div><small>{{ t('creatorHub.outreach.itemStatus.failed') }}</small><b :style="detail.task.counts.failed ? 'color: var(--km-danger)' : ''">{{ detail.task.counts.failed }}</b></div>
            </div>
            <div v-if="trialText(detail.task)" class="co-tip co-trial" :class="`is-${detail.task.trial?.state}`"><AlertTriangle v-if="detail.task.trial?.state === 'failed'" :size="13" /><ListChecks v-else :size="13" />{{ trialText(detail.task) }}</div>
            <div v-if="noteText(detail.task)" class="co-tip"><AlertTriangle :size="13" /><span>{{ noteText(detail.task) }}<template v-if="messageTask(detail.task)"> <button type="button" class="vg-link" @click="openTask(messageTask(detail.task)!.id)">{{ t('creatorHub.outreach.trial.openMessage') }}</button></template></span></div>
            <button v-if="trialStopped(detail.task)" v-need="['creators','contactCreators']" type="button" class="vg-btn vg-btn--sm" :disabled="busyId === detail.task.id" data-testid="creator-outreach-trial-resume" @click="act(detail.task, 'resume')"><Play :size="13" />{{ resumeText(detail.task) }}</button>
            <div v-if="waitUntil(detail.task)" class="co-tip"><Timer :size="13" />{{ t('creatorHub.outreach.tasks.colNext') }}: {{ nextText(detail.task) }}</div>
            <div v-if="detail.task.platformSkipped && !skipSummary.some(([reason]) => reason === 'conflict')" class="co-tip"><AlertTriangle :size="13" />{{ t('creatorHub.outreach.tasks.platformSkipped', { count: detail.task.platformSkipped }) }}</div>
            <template v-if="detail.task.kind === 'invite' && detail.task.follow">
              <button v-need="['creators','contactCreators']" type="button" class="co-followsw vg-switch" :class="{ 'is-on': !detail.task.followOff }" role="switch" :aria-checked="!detail.task.followOff" :disabled="busyId === detail.task.id" data-testid="creator-outreach-follow-switch" @click="toggleFollow(detail.task)">
                <AlarmClock :size="14" class="co-blue" /><b>{{ t('creatorHub.outreach.follow.title') }}</b><span class="vg-muted">{{ t('creatorHub.outreach.follow.tag', { days: detail.task.follow.days.join('/') }) }}</span><span class="vg-switch__track" />
              </button>
              <span class="co-tip">{{ t('creatorHub.outreach.follow.switchHint') }}</span>
            </template>
            <div v-if="(detail.task.groups?.length || 0) > GROUPS_SHOWN" class="co-more"><Layers :size="14" class="vg-muted" />{{ t('creatorHub.outreach.tasks.groupsCount', { n: detail.task.groups?.length }) }}<button type="button" class="vg-link" :aria-expanded="showGroups" data-testid="creator-outreach-groups-toggle" @click="showGroups = !showGroups">{{ showGroups ? t('creatorHub.outreach.tasks.collapse') : t('creatorHub.outreach.tasks.expand') }}</button></div>
            <div v-if="detail.task.groups?.length && (showGroups || detail.task.groups.length <= GROUPS_SHOWN)" class="co-groups"><span v-for="group in detail.task.groups" :key="group.id">{{ group.name }} · {{ group.count }}</span></div>
            <div v-if="detail.task.message" class="co-said">
              <p :class="{ 'is-clamped': !showMessage && longMessage(detail.task.message) }">{{ detail.task.message }}</p>
              <button v-if="longMessage(detail.task.message)" type="button" class="vg-link" :aria-expanded="showMessage" @click="showMessage = !showMessage">{{ showMessage ? t('creatorHub.outreach.tasks.collapse') : t('creatorHub.outreach.tasks.expand') }}</button>
            </div>
          </div>
          <div class="co-filter">
            <button v-for="key in (['all', 'done', 'queued', 'skipped', 'failed'] as const)" :key="key" type="button" :class="{ 'is-on': itemFilter === key }" @click="itemFilter = key; shown = 200">{{ key === 'all' ? t('creatorHub.outreach.tasks.all') : t(`creatorHub.outreach.itemStatus.${key}`) }}</button>
          </div>
          <div class="co-dlist">
            <div v-if="skipSummary.length && (itemFilter === 'all' || itemFilter === 'skipped')" class="co-why" data-testid="creator-outreach-skip-summary">
              <small>{{ t('creatorHub.outreach.tasks.skipWhy') }}</small>
              <div v-for="[reason, count] in skipSummary" :key="reason"><span>{{ t(`creatorHub.outreach.skip.${reason}`) }}</span><b>{{ count }}</b></div>
            </div>
            <div v-for="item in filteredItems.slice(0, shown)" :key="item.id" class="co-dlist__item">
              <img v-if="item.avatar && !brokenAvatars.has(item.avatar)" class="vg-avatar" :src="item.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(item.avatar)" />
              <span v-else class="vg-avatar">{{ initialOf(item.nickname || item.handle) }}</span>
              <span class="vg-list__main"><span class="vg-list__title vg-ellipsis">{{ item.nickname || item.handle }}</span><span class="vg-list__sub vg-ellipsis" :title="itemNote(item)"><template v-if="detail.task.kind !== 'groups'">@{{ item.handle }}</template><template v-if="itemNote(item)"><template v-if="detail.task.kind !== 'groups'"> · </template>{{ itemNote(item) }}</template></span></span>
              <span class="vg-pill" :class="itemTone(item)">{{ t(`creatorHub.outreach.itemStatus.${item.status}`) }}</span>
            </div>
            <div v-if="filteredItems.length > shown" class="co-dlist__more"><button class="vg-link" @click="shown += 200">{{ t('creatorHub.outreach.tasks.more', { count: filteredItems.length - shown }) }}</button></div>
          </div>
          <div v-if="detail.task.counts.failed" class="co-drawer__foot">
            <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm vg-btn--soft" :disabled="busyId === detail.task.id" @click="act(detail.task, 'retry')"><RotateCcw :size="13" />{{ t('creatorHub.outreach.tasks.retry') }}</button>
          </div>
        </aside>
      </div>
    </template>

    <!-- 邀约组 -->
    <ChGroupsPanel v-else-if="sub === 'groups'" :shops="shops" :shop-id="shopId" :tick="tick" @notify="(text, tone) => emit('notify', text, tone)" @started="onGroupTask" />

    <!-- 消息：收件箱（第四期） -->
    <ChInboxPanel v-else-if="sub === 'inbox' || sub === 'unreply'" :view="sub === 'unreply' ? 'unreply' : 'all'" :shops="shops" :shop-id="shopId" :tick="tick" :target="inboxTarget" @counted="loadWaiting" @opened="emit('inboxOpened')" @notify="(text, tone) => emit('notify', text, tone)" />

    <!-- 效果 -->
    <ChEffectPanel v-else :shops="shops" :shop-id="shopId" :show-shop="showShop" :days="effectDays || undefined" @notify="(text, tone) => emit('notify', text, tone)" @go-find="emit('goFind')" @go-samples="(stage) => emit('goSamples', stage)" @go-tasks="sub = 'tasks'" />
  </div>
</template>
