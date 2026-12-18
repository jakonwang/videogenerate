<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { CalendarClock, LoaderCircle, Pause, PenLine, Play, RefreshCw, Store, TriangleAlert } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import { launchPlanSummary, type LaunchPlanPost, type LaunchPublishPlan } from '../../../../../shared/productLaunchPublish'

/**
 * 发布计划：一键上新「审核后自动发」「全自动」的视频和商品都在这里排队。
 * 每个号未来 7 天几点发什么、停了的号（连错两次自动停）、商品审核到哪了；能全部暂停。
 */
const emit = defineEmits<{ listing: [draftId: string]; job: [jobId: string] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`ai.launch.${key}`, params)

const plan = ref<LaunchPublishPlan | null>(null)
const busy = ref(false)
const error = ref('')
const summary = computed(() => (plan.value ? launchPlanSummary(plan.value) : null))
const DAY = 86_400_000
const days = computed(() => Array.from({ length: 7 }, (_, index) => (plan.value?.dayStart || Date.now()) + index * DAY))
const messageOf = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
const dayLabel = (at: number, index: number) => `${index === 0 ? k('today') : new Date(at).toLocaleDateString(String(locale.value), { weekday: 'short' })} ${new Date(at).toLocaleDateString(String(locale.value), { month: 'numeric', day: 'numeric' })}`
const time = (iso?: string) => (iso ? new Date(iso).toLocaleTimeString(String(locale.value), { hour: '2-digit', minute: '2-digit' }) : '')
const dayOf = (iso: string) => Math.floor((Date.parse(iso) - (plan.value?.dayStart || 0)) / DAY)
/** 某个号某一天的格子：排好的、发了的；今天那格也放还在等商品审核的 */
function cell(uid: string, index: number): LaunchPlanPost[] {
  const posts = plan.value?.posts.filter((post) => post.uid === uid) || []
  return posts.filter((post) => (post.scheduleAt && ['scheduled', 'published'].includes(post.status) ? dayOf(post.scheduleAt) === index : index === 0 && ['product', 'ready'].includes(post.status)))
}
const lastDay = computed(() => {
  const times = plan.value?.posts.filter((post) => post.status === 'scheduled' && post.scheduleAt).map((post) => Date.parse(post.scheduleAt!)) || []
  return times.length ? new Date(Math.max(...times)).toLocaleDateString(String(locale.value), { month: 'numeric', day: 'numeric' }) : ''
})
const todayPosted = computed(() => plan.value?.posts.filter((post) => post.status === 'published' && post.scheduleAt && dayOf(post.scheduleAt) === 0).length || 0)
const todayTotal = computed(() => plan.value?.posts.filter((post) => post.scheduleAt && ['scheduled', 'published'].includes(post.status) && dayOf(post.scheduleAt) === 0).length || 0)
const pausedAccounts = computed(() => plan.value?.accounts.filter((account) => account.settings.paused) || [])
const warmupLeft = (until?: string) => Boolean(until && until >= new Date().toISOString().slice(0, 10))

async function load() {
  try {
    plan.value = await window.api.productLaunch.publishPlan()
  } catch (cause) {
    error.value = messageOf(cause)
  }
}

async function act(work: () => Promise<unknown>) {
  busy.value = true
  error.value = ''
  try {
    await work()
    await load()
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    busy.value = false
  }
}

const togglePause = () => act(() => window.api.productLaunch.setPublishPaused({ paused: !plan.value?.paused }))
const resume = (uid: string) => act(() => window.api.productLaunch.resumeAccount({ uid }))
const refresh = () => act(() => window.api.productLaunch.publishNow())

let timer: ReturnType<typeof setInterval> | undefined
onMounted(async () => {
  await load()
  timer = setInterval(() => {
    if (!busy.value) void load()
  }, 15_000)
})
onUnmounted(() => clearInterval(timer))
</script>

<template>
  <div class="lpl" data-testid="launch-plan">
    <div class="lpl__head">
      <div><h2>{{ k('planTitle') }}</h2><p>{{ k('planSub') }}</p></div>
      <div class="lpl__actions">
        <button type="button" class="vg-btn" :disabled="busy" :aria-label="k('refresh')" @click="refresh"><LoaderCircle v-if="busy" :size="14" class="vg-spin" /><RefreshCw v-else :size="14" /></button>
        <button type="button" class="vg-btn" :class="plan?.paused ? 'vg-btn--primary' : 'lpl__pause'" :disabled="busy || !plan" data-testid="plan-pause" @click="togglePause"><Play v-if="plan?.paused" :size="14" /><Pause v-else :size="14" />{{ plan?.paused ? k('planResumeAll') : k('planPauseAll') }}</button>
      </div>
    </div>

    <div v-if="error" class="vg-notice vg-notice--danger" role="alert">{{ error }}</div>
    <p v-if="plan?.paused" class="vg-notice vg-notice--warning">{{ k('planPausedBanner') }}</p>

    <template v-if="plan && summary">
      <div class="vg-stats">
        <div class="vg-stat"><span class="vg-stat__body"><span class="vg-stat__label">{{ k('kpiQueued') }}</span><span class="vg-stat__value">{{ summary.scheduled + summary.waiting + summary.approval }}</span><small class="lpl__kpi-sub">{{ lastDay ? k('kpiQueuedSub', { date: lastDay }) : k('kpiQueuedNone', { count: summary.approval }) }}</small></span></div>
        <div class="vg-stat"><span class="vg-stat__body"><span class="vg-stat__label">{{ k('kpiToday') }}</span><span class="vg-stat__value">{{ todayPosted }}<small> / {{ todayTotal }}</small></span><small class="lpl__kpi-sub">{{ k('kpiTodaySub', { count: Math.max(0, todayTotal - todayPosted) }) }}</small></span></div>
        <div class="vg-stat"><span class="vg-stat__body"><span class="vg-stat__label">{{ k('kpiPaused') }}</span><span class="vg-stat__value" :class="{ 'lpl__warn': pausedAccounts.length }">{{ pausedAccounts.length }}</span><small class="lpl__kpi-sub">{{ pausedAccounts.map((account) => account.name).join('、') || '—' }}</small></span></div>
        <div class="vg-stat"><span class="vg-stat__body"><span class="vg-stat__label">{{ k('kpiReview') }}</span><span class="vg-stat__value lpl__blue">{{ summary.listingsReview }}</span><small class="lpl__kpi-sub">{{ summary.listingsMissing ? k('kpiMissing', { count: summary.listingsMissing }) : k('kpiReviewSub') }}</small></span></div>
      </div>

      <div v-if="!plan.accounts.length && !plan.listings.length" class="lpl__empty"><CalendarClock :size="22" /><span>{{ k('planEmpty') }}</span></div>

      <div v-if="plan.accounts.length" class="lpl__grid" role="table" :aria-label="k('planTitle')">
        <div class="lpl__row lpl__row--head" role="row"><span role="columnheader">{{ k('colAccount') }}</span><span v-for="(at, index) in days" :key="at" role="columnheader">{{ dayLabel(at, index) }}</span></div>
        <div v-for="account in plan.accounts" :key="account.uid" class="lpl__row" :class="{ 'is-paused': account.settings.paused }" role="row">
          <span class="lpl__acct" role="cell"><i />
            <span><b>{{ account.name }}</b><small v-if="account.settings.paused" class="lpl__warn">{{ k('accountPaused') }}<template v-if="account.failures"> · {{ k('failuresN', { count: account.failures }) }}</template></small><small v-else>{{ account.markets.join(' / ') || '—' }} · {{ warmupLeft(account.settings.warmupUntil) ? k('warmupUntil', { date: account.settings.warmupUntil!.slice(5) }) : k('perDay', { count: account.settings.dailyLimit }) }}</small></span>
          </span>
          <div v-if="account.settings.paused" class="lpl__stopped" role="cell">
            <TriangleAlert :size="15" /><span>{{ k('accountStoppedText', { count: cell(account.uid, 0).length + plan.posts.filter((post) => post.uid === account.uid && post.status === 'scheduled').length }) }}</span>
            <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="busy" :data-testid="`plan-resume-${account.uid}`" @click="resume(account.uid)">{{ k('resume') }}</button>
          </div>
          <template v-else>
            <span v-for="(at, index) in days" :key="at" class="lpl__cell" role="cell">
              <button v-for="post in cell(account.uid, index)" :key="post.key" type="button" class="lpl__slot" :class="`is-${post.status}`" :title="`${post.productName}${post.error ? ` · ${post.error}` : ''}`" @click="emit('job', post.jobId)">
                <img v-if="post.thumb" :src="thumbnailUrl(post.thumb, 40)" alt="" />{{ post.status === 'published' ? `${time(post.scheduleAt)} ${k('posted')}` : post.status === 'scheduled' ? time(post.scheduleAt) : k('waitProduct') }}
              </button>
            </span>
          </template>
        </div>
      </div>

      <div v-if="plan.listings.length" class="lpl__list">
        <div class="lpl__li lpl__li--head"><span />{{ k('listingsTitle') }}<span>{{ k('colStatus') }}</span></div>
        <div v-for="entry in plan.listings" :key="`${entry.jobId}-${entry.itemId}-${entry.shopKey}`" class="lpl__li">
          <span class="lpl__thumb"><img v-if="entry.thumb" :src="thumbnailUrl(entry.thumb, 64)" alt="" /><Store v-else :size="16" /></span>
          <span class="lpl__text"><b>{{ entry.productName }} · {{ entry.shopName }}</b><small>{{ new Date(entry.at).toLocaleString(String(locale), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }}<template v-if="entry.error"> · {{ entry.error }}</template></small></span>
          <span class="vg-pill" :class="{ 'vg-pill--green': ['live', 'draft'].includes(entry.status), 'vg-pill--blue': ['creating', 'queued', 'review'].includes(entry.status), 'vg-pill--amber': entry.status === 'missing', 'vg-pill--red': ['rejected', 'failed'].includes(entry.status) }">{{ k(`listingStatus.${entry.status}`) }}</span>
          <button v-if="entry.draftId && ['missing', 'failed', 'rejected'].includes(entry.status)" type="button" class="vg-btn vg-btn--sm" @click="emit('listing', entry.draftId!)"><PenLine :size="14" />{{ entry.status === 'missing' ? k('goFix') : k('openDraft') }}</button>
          <small v-else-if="entry.status === 'review'" class="lpl__muted">{{ k('checkEvery') }}</small>
          <span v-else />
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.lpl { display: flex; flex-direction: column; gap: 14px; }
.lpl__head { display: flex; align-items: flex-start; gap: 12px; }
.lpl__head h2 { margin: 0; font-size: 18px; color: var(--theme-text); }
.lpl__head p { margin: 4px 0 0; font-size: 12.5px; color: var(--theme-text-muted); }
.lpl__actions { display: flex; gap: 8px; margin-left: auto; }
.lpl__pause { border-color: color-mix(in srgb, var(--theme-warning-text) 55%, transparent); color: var(--theme-warning-text); }
.lpl__kpi-sub { display: block; margin-top: 2px; overflow: hidden; font-size: 11.5px; color: var(--theme-text-muted); text-overflow: ellipsis; white-space: nowrap; }
.vg-stat__value small { font-size: 13px; color: var(--theme-text-muted); }
.lpl__warn { color: var(--theme-warning-text) !important; }
.lpl__blue { color: var(--theme-info-text, #5b9cf5); }
.lpl__empty { display: flex; align-items: center; gap: 10px; padding: 22px; border: 1px dashed var(--theme-border-control); border-radius: 12px; color: var(--theme-text-muted); font-size: 13px; }
.lpl__grid { border: 1px solid var(--theme-border); border-radius: 12px; overflow: auto; }
.lpl__row { display: grid; grid-template-columns: 190px repeat(7, minmax(110px, 1fr)); min-width: 960px; border-top: 1px solid var(--theme-divider); }
.lpl__row--head { border-top: 0; background: var(--theme-panel-soft); font-size: 12px; color: var(--theme-text-muted); }
.lpl__row--head > span { padding: 9px 10px; }
.lpl__row > * + * { border-left: 1px solid var(--theme-divider); }
.lpl__acct { display: flex; align-items: center; gap: 10px; padding: 10px; }
.lpl__acct > i { width: 26px; height: 26px; flex-shrink: 0; border-radius: 50%; background: linear-gradient(135deg, var(--theme-accent), #8b7cf6); }
.lpl__acct > span { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.lpl__acct b { overflow: hidden; font-size: 13px; color: var(--theme-text); text-overflow: ellipsis; white-space: nowrap; }
.lpl__acct small { font-size: 11.5px; color: var(--theme-text-muted); }
.lpl__row.is-paused { background: repeating-linear-gradient(135deg, transparent 0 10px, color-mix(in srgb, var(--theme-warning-text) 5%, transparent) 10px 20px); }
.lpl__stopped { grid-column: 2 / -1; display: flex; align-items: center; gap: 10px; padding: 10px 14px; font-size: 12.5px; color: var(--theme-warning-text); }
.lpl__stopped button { margin-left: auto; }
.lpl__cell { display: flex; flex-direction: column; gap: 4px; padding: 6px; }
.lpl__slot { display: flex; align-items: center; gap: 6px; height: 24px; padding: 0 6px; border: 1px solid color-mix(in srgb, var(--theme-accent) 35%, transparent); border-radius: 6px; background: color-mix(in srgb, var(--theme-accent) 8%, var(--theme-panel)); color: var(--theme-control-selected-text); font: inherit; font-size: 11.5px; text-align: left; cursor: pointer; }
.lpl__slot img { width: 16px; height: 16px; border-radius: 3px; object-fit: cover; }
.lpl__slot.is-published { border-color: var(--theme-border); background: var(--theme-panel-soft); color: var(--theme-text-muted); }
.lpl__slot.is-product, .lpl__slot.is-ready { border-color: color-mix(in srgb, #5b9cf5 40%, transparent); background: color-mix(in srgb, #5b9cf5 10%, var(--theme-panel)); color: var(--theme-info-text, #5b9cf5); }
.lpl__list { border: 1px solid var(--theme-border); border-radius: 12px; overflow: hidden; }
.lpl__li { display: grid; grid-template-columns: 44px minmax(0, 1fr) 130px 150px; gap: 12px; align-items: center; padding: 10px 14px; border-top: 1px solid var(--theme-divider); }
.lpl__li--head { border-top: 0; background: var(--theme-panel-soft); font-size: 12px; color: var(--theme-text-muted); }
.lpl__thumb { display: grid; place-items: center; width: 44px; height: 44px; overflow: hidden; border-radius: 8px; background: var(--theme-panel-soft); color: var(--theme-text-muted); }
.lpl__thumb img { width: 100%; height: 100%; object-fit: cover; }
.lpl__text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.lpl__text b { overflow: hidden; font-size: 13px; color: var(--theme-text); text-overflow: ellipsis; white-space: nowrap; }
.lpl__text small { overflow: hidden; font-size: 12px; color: var(--theme-text-muted); text-overflow: ellipsis; white-space: nowrap; }
.lpl__muted { font-size: 12px; color: var(--theme-text-muted); }
</style>
