<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
import { isOwner } from '@/lib/teamAccess'
import { vNeed } from '@/lib/teamNeed'
import { usePageLoader } from '@/lib/pageCache'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AlarmClock, AlertTriangle, BarChart3, CalendarClock, Eraser, ExternalLink, Inbox, Layers, ListChecks, ListPlus, Loader2, MessageSquare, MessageSquareText, PackageCheck, Pause, Percent, Play, RotateCcw, Send, Settings2, ShieldAlert, Square, Trash2, Trophy, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { regionOffset, type OutreachFunnel, type OutreachBatchEffect, type OutreachItem, type OutreachItemStatus, type OutreachSettings, type OutreachTaskDetail, type OutreachTaskRow } from '../../../../../shared/creatorOutreach'
import { brokenAvatars } from './brokenAvatars'
import ChOutreachSettings from './ChOutreachSettings.vue'
import ChGroupsPanel from './ChGroupsPanel.vue'
import ChInboxPanel from './ChInboxPanel.vue'
import { initialOf, creatorHubError, formatCount, formatDate, formatDateTime, formatMoney, formatMoneyShort, formatPercent, shopMoney } from './creatorHubFormat'

type Sub = 'tasks' | 'groups' | 'inbox' | 'effect'
const props = defineProps<{ shops: CreatorHubShop[]; shopId?: string; showShop: boolean; tick: number; inboxToken?: number }>()
const emit = defineEmits<{ notify: [text: string, tone: 'info' | 'success' | 'error']; goDiscover: [] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub
const SUB_KEY = 'creatorHub.outreachSub'

const sub = ref<Sub>((['tasks', 'groups', 'inbox', 'effect'] as Sub[]).includes(localStorage.getItem(SUB_KEY) as Sub) ? (localStorage.getItem(SUB_KEY) as Sub) : 'tasks')
watch(sub, (value) => { try { localStorage.setItem(SUB_KEY, value) } catch { /* storage unavailable */ } })
// 别处点「去回复」：切到消息
watch(() => props.inboxToken, (value) => { if (value) sub.value = 'inbox' }, { immediate: true })

/* ---------------- 任务 */
const tasks = ref<OutreachTaskRow[]>([])
const tasksReady = ref(false)
const taskLoader = usePageLoader()
const effectLoader = usePageLoader()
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
  const shopId = props.shopId
  const fresh = await taskLoader.run(`creatorHub.outreachTasks:${shopId || ''}`, () => api.outreachList(shopId), (value) => { tasks.value = value; tasksReady.value = true })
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
  void loadDetail()
}
async function act(task: OutreachTaskRow, kind: 'pause' | 'resume' | 'stop' | 'retry' | 'remove') {
  if (kind === 'stop' && !(await askConfirm(t('creatorHub.outreach.tasks.stopConfirm'), { danger: true }))) return
  if (kind === 'remove' && !(await askConfirm(t('creatorHub.outreach.tasks.removeConfirm'), { danger: true }))) return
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
/** 时间段是按店铺当地时间定的，几点开始也按当地时间说 */
function shopTime(at: number, shopId: string) {
  const offset = regionOffset(props.shops.find((shop) => shop.id === shopId)?.region)
  return new Date(at + offset * 3_600_000).toISOString().slice(5, 16).replace('T', ' ')
}
function nextText(task: OutreachTaskRow) {
  if (!task.nextAt || task.status !== 'running') return '–'
  if (queuedByWindow(task)) return t('creatorHub.outreach.window.startsAtLocal', { time: shopTime(task.nextAt, task.shopId) })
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

/* ---------------- 效果 */
const funnel = ref<OutreachFunnel | null>(null)
async function loadEffect() {
  const shopId = props.shopId
  await effectLoader.run(`creatorHub.outreachEffect2:${shopId || ''}`, () => api.outreachFunnel(shopId), (value) => { funnel.value = value })
}
const money = (value: number) => formatMoney(value, funnel.value?.currency || shopMoney(props.shops, props.shopId || props.shops[0]?.id))
const spend = (batch: OutreachBatchEffect) => batch.spend ?? (batch.sampleCost || 0) + (batch.commissionPaid || 0)
const rate = (part: number, whole: number) => (whole ? formatPercent(part / whole, 0) : '–')
const batchMoney = (batch: { shopId?: string }, value: number) => formatMoneyShort(value, shopMoney(props.shops, batch.shopId || props.shopId || props.shops[0]?.id))

/* ---------------- 刷新 */
async function load() {
  try {
    if (sub.value === 'tasks') await loadTasks()
    else if (sub.value === 'effect') await loadEffect()
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
watch(sub, load)
watch(() => props.shopId, () => {
  openId.value = ''
  detail.value = null
  tasks.value = []
  tasksReady.value = false
  funnel.value = null
  void load()
  if (sub.value !== 'tasks') void loadTasks().catch(() => undefined)
})
// 后台推送：有任务变了
watch(() => props.tick, () => { void loadTasks().catch(() => undefined) })
onMounted(() => {
  void load()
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
const SUBS = [{ key: 'tasks', icon: ListChecks }, { key: 'groups', icon: Layers }, { key: 'inbox', icon: Inbox }, { key: 'effect', icon: BarChart3 }] as const
</script>

<template>
  <div class="vg-stack" data-testid="creator-outreach-panel">
    <div class="km-filterrow">
      <div class="vg-seg vg-seg--sm" role="tablist">
        <button v-for="item in SUBS" :key="item.key" type="button" class="vg-seg__btn" :class="{ 'is-active': sub === item.key }" role="tab" :aria-selected="sub === item.key" :data-testid="`creator-outreach-sub-${item.key}`" @click="sub = item.key"><component :is="item.icon" :size="14" />{{ t(`creatorHub.outreach.sub.${item.key}`) }}<span v-if="item.key === 'tasks' && attention" class="km-tag danger">{{ attention }}</span></button>
      </div>
      <div class="km-filterrow__right">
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
                      <small>{{ formatDateTime(task.createdAt) }}<template v-if="showShop && detail"> · {{ task.shopName }}</template><template v-if="task.products?.length"> · {{ t('creatorHub.outreach.effect.nProducts', { n: task.products.length }) }} · {{ task.products[0].commission }}%</template><template v-if="task.window"> · <CalendarClock :size="11" style="vertical-align: -1px" /> {{ windowText(task) }}</template><template v-if="task.follow"> · <AlarmClock :size="11" style="vertical-align: -1px" /> {{ t('creatorHub.outreach.follow.tag', { days: task.follow.days.join('/') }) }}</template></small>
                    </div>
                  </td>
                  <td v-if="showShop && !detail" class="vg-muted">{{ task.shopName }}</td>
                  <td>
                    <div class="co-prog">
                      <div class="vg-progress"><span class="vg-progress__bar"><span class="vg-progress__fill" :class="{ 'vg-progress__fill--fail': task.counts.failed > task.counts.done }" :style="{ width: `${percent(task)}%` }" /></span></div>
                      {{ t('creatorHub.outreach.tasks.progress', { done: sent(task), total: task.total }) }}
                    </div>
                    <div v-if="task.counts.failed || task.counts.skipped" class="vg-muted" style="font-size: 11.5px; margin-top: 3px">
                      <template v-for="(part, index) in progressParts(task)" :key="part.key"><template v-if="index"> · </template><span :style="part.key === 'failed' ? 'color: var(--km-danger)' : ''">{{ t(`creatorHub.outreach.itemStatus.${part.key}`) }} {{ part.count }}</span></template>
                    </div>
                  </td>
                  <td>
                    <span class="vg-pill" :class="statusTone(task)">{{ queuedByWindow(task) ? t('creatorHub.outreach.status.queued') : t(`creatorHub.outreach.status.${task.status}`) }}</span>
                    <div v-if="task.note && task.note !== 'user' && task.note !== 'window'" class="vg-muted" style="font-size: 11.5px; margin-top: 3px; max-width: 220px">{{ t(`creatorHub.outreach.note.${task.note}`) }}</div>
                  </td>
                  <td v-if="!detail" class="vg-muted ch-nowrap vg-num">{{ nextText(task) }}</td>
                  <td class="ch-nowrap" @click.stop>
                    <button v-if="task.status === 'running'" class="vg-icon-btn" :disabled="busyId === task.id" :title="t('creatorHub.outreach.tasks.pause')" @click="act(task, 'pause')"><Pause :size="14" /></button>
                    <button v-else-if="task.status === 'paused' || task.status === 'verify'" v-need="['creators','contactCreators']" class="vg-icon-btn" :disabled="busyId === task.id" :title="t('creatorHub.outreach.tasks.resume')" @click="act(task, 'resume')"><Play :size="14" /></button>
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
            <div v-if="detail.task.platformSkipped" class="co-tip"><AlertTriangle :size="13" />{{ t('creatorHub.outreach.tasks.platformSkipped', { count: detail.task.platformSkipped }) }}</div>
            <div v-if="detail.task.groups?.length" class="co-groups"><span v-for="group in detail.task.groups" :key="group.id">{{ group.name }} · {{ group.count }}</span></div>
            <div v-if="detail.task.message" class="co-bubble" style="background: var(--km-raised); color: var(--km-body); box-shadow: none; font-size: 13px">{{ detail.task.message }}</div>
          </div>
          <div class="co-filter">
            <button v-for="key in (['all', 'done', 'queued', 'skipped', 'failed'] as const)" :key="key" type="button" :class="{ 'is-on': itemFilter === key }" @click="itemFilter = key; shown = 200">{{ key === 'all' ? t('creatorHub.outreach.tasks.all') : t(`creatorHub.outreach.itemStatus.${key}`) }}</button>
          </div>
          <div class="co-dlist">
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
    <ChInboxPanel v-else-if="sub === 'inbox'" :shops="shops" :shop-id="shopId" :tick="tick" @notify="(text, tone) => emit('notify', text, tone)" />

    <!-- 效果 -->
    <template v-else>
      <div v-if="!funnel" class="vg-card vg-empty"><Loader2 v-if="effectLoader.loading.value" :size="22" class="vg-spin" /><button v-else class="vg-btn vg-btn--sm vg-btn--outline" @click="load">{{ t('creatorHub.actions.retry') }}</button></div>
      <div v-else-if="!funnel.invited" class="vg-card vg-empty">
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
        <div v-if="funnel.compare && (funnel.compare.messages.length > 1 || funnel.compare.commissions.length > 1 || funnel.compare.products.length)" class="ce-compare" data-testid="creator-hub-effect-compare">
          <div class="ce-card">
            <h4><MessageSquareText :size="13" />{{ t('creatorHub.outreach.effect.cmpMessage') }}</h4>
            <template v-if="funnel.compare.messages.length > 1">
              <p v-for="(item, i) in funnel.compare.messages" :key="item.text"><span :title="item.text">{{ t('creatorHub.outreach.effect.msgLabel', { n: String.fromCharCode(65 + i) }) }}「{{ item.text }}…」</span><b>{{ formatPercent(item.rate) }}</b></p>
              <small v-if="funnel.compare.messages[0].rate >= funnel.compare.messages[1].rate * 1.5 && funnel.compare.messages[1].rate > 0" class="is-good">{{ t('creatorHub.outreach.effect.msgAdvice', { times: (funnel.compare.messages[0].rate / funnel.compare.messages[1].rate).toFixed(1) }) }}</small>
              <small v-else>{{ t('creatorHub.outreach.effect.msgNote') }}</small>
            </template>
            <small v-else>{{ t('creatorHub.outreach.effect.needMore') }}</small>
          </div>
          <div class="ce-card">
            <h4><Percent :size="13" />{{ t('creatorHub.outreach.effect.cmpCommission') }}</h4>
            <template v-if="funnel.compare.commissions.length > 1">
              <p v-for="item in funnel.compare.commissions" :key="item.commission"><span>{{ t('creatorHub.outreach.effect.commissionLabel', { n: item.commission }) }} · {{ t('creatorHub.outreach.effect.sampledRate', { rate: formatPercent(item.rate, 0) }) }}</span><b>{{ item.roi != null ? t('creatorHub.ledger.times', { n: item.roi.toFixed(1) }) : '–' }}</b></p>
              <small>{{ t('creatorHub.outreach.effect.commissionNote') }}</small>
            </template>
            <small v-else>{{ t('creatorHub.outreach.effect.needMore') }}</small>
          </div>
          <div class="ce-card">
            <h4><Trophy :size="13" />{{ t('creatorHub.outreach.effect.cmpProduct') }}</h4>
            <template v-if="funnel.compare.products.length">
              <p v-for="item in funnel.compare.products.slice(0, 2)" :key="item.productId"><span :title="item.title">{{ item.title }}</span><b>{{ t('creatorHub.outreach.effect.shipToSold', { rate: formatPercent(item.rate, 0) }) }}</b></p>
              <small v-if="funnel.compare.products.length > 1">{{ t('creatorHub.outreach.effect.productWorst', { title: funnel.compare.products[funnel.compare.products.length - 1].title.slice(0, 24), shipped: funnel.compare.products[funnel.compare.products.length - 1].shipped, sold: funnel.compare.products[funnel.compare.products.length - 1].sold }) }}</small>
            </template>
            <small v-else>{{ t('creatorHub.outreach.effect.needMore') }}</small>
          </div>
        </div>
        <section class="vg-card vg-card--flush">
          <div class="vg-card__head" style="padding: 12px 16px"><span class="vg-card__title">{{ t('creatorHub.outreach.effect.batches') }}</span><span class="vg-muted" style="font-size: 12px">{{ t('creatorHub.outreach.effect.netHint') }}</span></div>
          <div class="ch-table-scroll">
            <table class="vg-table vg-table--compact">
              <thead><tr><th style="min-width: 210px">{{ t('creatorHub.outreach.effect.colBatch') }}</th><th v-if="showShop">{{ t('creatorHub.outreach.tasks.colShop') }}</th><th>{{ t('creatorHub.outreach.effect.colMessage') }}</th><th class="num">{{ t('creatorHub.outreach.effect.colFlow') }}</th><th class="num">{{ t('creatorHub.outreach.effect.gmv') }}</th><th class="num">{{ t('creatorHub.outreach.effect.colCost') }}</th><th class="num">{{ t('creatorHub.outreach.effect.colNet') }}</th><th class="num">{{ t('creatorHub.outreach.effect.colRoi') }}</th></tr></thead>
              <tbody>
                <tr v-for="batch in funnel.batches" :key="batch.taskId">
                  <td>
                    <div class="ch-person">
                      <img v-if="batch.products?.[0]?.thumb && !brokenAvatars.has(batch.products[0].thumb)" class="vg-avatar" style="border-radius: 6px" :src="batch.products[0].thumb" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(batch.products[0].thumb)" />
                      <div class="co-task-name"><b>{{ batch.name }}</b><small>{{ formatDate(batch.at) }}<template v-if="batch.products?.length"> · {{ t('creatorHub.outreach.effect.nProducts', { n: batch.products.length }) }}</template><template v-if="batch.groups"> · {{ t('creatorHub.outreach.effect.nGroups', { n: batch.groups }) }}</template></small></div>
                    </div>
                  </td>
                  <td v-if="showShop" class="vg-muted">{{ batch.shopName }}</td>
                  <td class="vg-muted"><span class="vg-ellipsis" style="max-width: 200px; display: inline-block" :title="batch.message">{{ batch.message || '–' }}</span><template v-if="batch.commission != null"> · {{ batch.commission }}%</template></td>
                  <td class="num">
                    <span class="ce-flow">
                      <span><b>{{ batch.invited }}</b><small>{{ t('creatorHub.outreach.effect.sent') }}</small></span>
                      <span><b>{{ batch.sampled }}</b><small>{{ rate(batch.sampled, batch.invited) }}</small></span>
                      <span><b>{{ batch.posted }}</b><small>{{ rate(batch.posted, batch.sampled) }}</small></span>
                      <span><b>{{ batch.sold }}</b><small>{{ rate(batch.sold, batch.posted) }}</small></span>
                    </span>
                  </td>
                  <td class="num">{{ batchMoney(batch, batch.gmv) }}</td>
                  <td class="num">{{ batchMoney(batch, spend(batch)) }}</td>
                  <td class="num" :style="{ color: (batch.net || 0) < 0 ? 'var(--km-danger)' : '' }">{{ batchMoney(batch, batch.net || 0) }}</td>
                  <td class="num" style="font-weight: 700" :style="{ color: batch.roi == null ? '' : batch.roi < 1 ? 'var(--km-danger)' : 'var(--km-success)' }"><span v-if="batch.costMissing" class="km-tag km-tag--neutral" :title="t('creatorHub.outreach.effect.incompleteHint')">{{ t('creatorHub.outreach.effect.incomplete') }}</span><template v-else>{{ batch.roi != null ? `${batch.roi.toFixed(1)}×` : '–' }}</template></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>
    </template>
  </div>
</template>
