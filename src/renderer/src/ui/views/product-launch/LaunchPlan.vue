<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { isOwner } from '@/lib/teamAccess'
import { computed, ref } from 'vue'
import { useVisiblePolling } from '@/composables/useVisiblePolling'
import { useI18n } from 'vue-i18n'
import { CalendarClock, CirclePause, LoaderCircle, Pause, PenLine, Play, RefreshCw, Store } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'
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
/** 要处理的事：停了的号、缺资料或没发上去的商品 */
const stuckListings = computed(() => plan.value?.listings.filter((entry) => entry.draftId && ['missing', 'failed', 'rejected'].includes(entry.status)) || [])
const stoppedText = (uid: string) => k('accountStoppedText', { count: cell(uid, 0).length + (plan.value?.posts.filter((post) => post.uid === uid && post.status === 'scheduled').length || 0) })
const LISTING_TAGS: Record<string, string> = { live: 'success', draft: 'success', creating: 'info', queued: 'info', review: 'info', missing: 'warning', rejected: 'danger', failed: 'danger' }
/** 小方块里的字：店名都以相同的字开头时，取最后一个字才分得开 */
const initialOf = (name: string) => { const chars = [...name.trim()]; return (new Set(plan.value?.accounts.map((account) => [...account.name.trim()][0])).size === plan.value?.accounts.length ? chars[0] : chars[chars.length - 1]) || '' }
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

/** 有排着的视频，或商品还在建、在审 */
const moving = computed(() => Boolean(plan.value?.posts.some((post) => ['product', 'ready', 'scheduled'].includes(post.status)) || plan.value?.listings.some((entry) => ['creating', 'queued', 'review'].includes(entry.status))))
useVisiblePolling(() => { if (!busy.value) return load() }, { immediate: true, interval: () => (!plan.value || moving.value ? 15_000 : 60_000) })
</script>

<template>
  <div class="lpl" data-testid="launch-plan">
    <div class="lpl__head">
      <template v-if="plan && summary">
        <span class="lpl__stat">{{ k('kpiQueued') }}<b>{{ summary.scheduled + summary.waiting + summary.approval }}</b>{{ lastDay ? k('kpiQueuedSub', { date: lastDay }) : k('kpiQueuedNone', { count: summary.approval }) }}</span>
        <span class="lpl__stat">{{ k('kpiToday') }}<b>{{ todayPosted }} / {{ todayTotal }}</b>{{ k('kpiTodaySub', { count: Math.max(0, todayTotal - todayPosted) }) }}</span>
        <span class="lpl__stat">{{ k('kpiPaused') }}<b>{{ pausedAccounts.length }}</b></span>
        <span class="lpl__stat">{{ k('kpiReview') }}<b>{{ summary.listingsReview }}</b></span>
      </template>
      <div class="lpl__actions">
        <button type="button" class="vg-btn km-icon-btn" :disabled="busy" :title="k('refresh')" v-need="'productLaunch.publishNow'" :aria-label="k('refresh')" @click="refresh"><LoaderCircle v-if="busy" :size="15" class="vg-spin" /><RefreshCw v-else :size="15" /></button>
        <button v-if="isOwner()" type="button" class="vg-btn" :class="{ 'vg-btn--primary': plan?.paused }" :disabled="busy || !plan" data-testid="plan-pause" @click="togglePause"><Play v-if="plan?.paused" :size="14" /><Pause v-else :size="14" />{{ plan?.paused ? k('planResumeAll') : k('planPauseAll') }}</button>
      </div>
    </div>

    <div v-if="error" class="vg-notice vg-notice--danger" role="alert">{{ error }}</div>
    <p v-if="plan?.paused" class="vg-notice vg-notice--warning">{{ k('planPausedBanner') }}</p>

    <template v-if="plan && summary">
      <section v-if="pausedAccounts.length || stuckListings.length" class="vg-card vg-card--flush" data-testid="plan-todo">
        <h2 class="lpl__title">{{ ut('k_lay_goods_todo') }}<span class="vg-count">{{ pausedAccounts.length + stuckListings.length }}</span></h2>
        <div v-for="account in pausedAccounts" :key="account.uid" class="km-todo">
          <CirclePause class="lpl__warn" :size="20" />
          <span class="vg-list__main"><b>{{ ut('k_lay_goods_stopped', [account.name]) }}</b><small><template v-if="account.failures">{{ k('failuresN', { count: account.failures }) }} · </template>{{ stoppedText(account.uid) }}</small></span>
          <button v-if="isOwner()" type="button" class="vg-btn vg-btn--sm" :disabled="busy" :data-testid="`plan-resume-${account.uid}`" @click="resume(account.uid)"><Play :size="14" />{{ k('resume') }}</button>
        </div>
        <div v-for="entry in stuckListings" :key="`${entry.jobId}-${entry.itemId}-${entry.shopKey}`" class="km-todo">
          <img v-if="entry.thumb" :src="thumbnailUrl(entry.thumb, 64)" alt="" /><Store v-else class="lpl__muted" :size="20" />
          <span class="vg-list__main"><b>{{ entry.productName }}</b><small>{{ entry.shopName }}<template v-if="entry.error"> · {{ entry.error }}</template></small></span>
          <span class="km-tag" :class="entry.status === 'missing' ? 'warning' : 'danger'">{{ k(`listingStatus.${entry.status}`) }}</span>
          <button type="button" class="vg-btn vg-btn--sm" @click="emit('listing', entry.draftId!)"><PenLine :size="14" />{{ entry.status === 'missing' ? k('goFix') : k('openDraft') }}</button>
        </div>
      </section>

      <div v-if="!plan.accounts.length && !plan.listings.length" class="vg-card lpl__empty"><CalendarClock :size="22" /><span>{{ k('planEmpty') }}</span></div>

      <section v-if="plan.accounts.length" class="vg-card vg-card--flush">
      <h2 class="lpl__title">{{ ut('k_lay_goods_week') }}</h2>
      <div class="lpl__grid" role="table" :aria-label="k('planTitle')">
        <div class="lpl__row lpl__row--head" role="row"><span role="columnheader">{{ k('colAccount') }}</span><span v-for="(at, index) in days" :key="at" role="columnheader">{{ dayLabel(at, index) }}</span></div>
        <div v-for="account in plan.accounts" :key="account.uid" class="lpl__row" role="row">
          <span class="lpl__acct" role="cell"><i>{{ initialOf(account.name) }}</i>
            <span><b>{{ account.name }}</b><small v-if="account.settings.paused" class="lpl__warn">{{ k('accountPaused') }}<template v-if="account.failures"> · {{ k('failuresN', { count: account.failures }) }}</template></small><small v-else>{{ account.markets.join(' / ') || '—' }} · {{ warmupLeft(account.settings.warmupUntil) ? k('warmupUntil', { date: account.settings.warmupUntil!.slice(5) }) : k('perDay', { count: account.settings.dailyLimit }) }}</small></span>
          </span>
          <div v-if="account.settings.paused" class="lpl__stopped" role="cell">
            <CirclePause :size="15" /><span>{{ stoppedText(account.uid) }}</span>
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
      </section>

      <section v-if="plan.listings.length" class="vg-card vg-card--flush">
        <h2 class="lpl__title">{{ k('listingsTitle') }}<small v-if="summary.listingsReview">{{ k('checkEvery') }}</small></h2>
        <div v-for="entry in plan.listings" :key="`${entry.jobId}-${entry.itemId}-${entry.shopKey}`" class="km-todo">
          <img v-if="entry.thumb" :src="thumbnailUrl(entry.thumb, 64)" alt="" /><Store v-else class="lpl__muted" :size="20" />
          <span class="vg-list__main"><b>{{ entry.productName }}</b><small>{{ entry.shopName }}<template v-if="entry.error"> · {{ entry.error }}</template></small></span>
          <small class="lpl__muted">{{ new Date(entry.at).toLocaleString(String(locale), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) }}</small>
          <span class="km-tag" :class="LISTING_TAGS[entry.status]">{{ k(`listingStatus.${entry.status}`) }}</span>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.lpl { display: flex; flex-direction: column; gap: 14px; }
.lpl__head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 22px; min-height: var(--km-control-md); }
.lpl__stat { color: var(--km-muted); font-size: 13px; }
.lpl__stat b { margin: 0 5px; color: var(--km-text); font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; }
.lpl__actions { display: flex; gap: 10px; margin-left: auto; }
.lpl__title { display: flex; align-items: center; gap: 10px; min-height: 44px; margin: 0; padding: 0 16px; color: var(--km-text); font-size: 14px; font-weight: 600; }
.lpl__title small { color: var(--km-muted); font-size: 13px; font-weight: 400; }
.lpl__warn { color: var(--km-warning); }
.lpl__empty { display: flex; align-items: center; gap: 10px; padding: 22px; color: var(--km-muted); font-size: 13px; }
.lpl__grid { overflow: auto; border-top: 1px solid var(--km-line); }
.lpl__row { display: grid; grid-template-columns: 190px repeat(7, minmax(110px, 1fr)); min-width: 960px; }
.lpl__row + .lpl__row { border-top: 1px solid var(--km-line); }
.lpl__row--head { background: var(--km-raised); font-size: 13px; color: var(--km-muted); }
.lpl__row--head > span { padding: 9px 10px; }
.lpl__row--head > span:first-child { padding-left: 16px; }
.lpl__row > * + * { border-left: 1px solid var(--km-line); }
.lpl__acct { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 10px 10px 10px 16px; }
.lpl__acct > i { display: grid; place-items: center; width: 28px; height: 28px; flex-shrink: 0; border-radius: var(--km-radius-sm); background: var(--km-selected); color: var(--km-brand-text); font-size: 12px; font-style: normal; font-weight: 600; }
.lpl__acct > span { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.lpl__acct b { overflow: hidden; font-size: 13px; color: var(--km-text); text-overflow: ellipsis; white-space: nowrap; }
.lpl__acct small { font-size: 12px; color: var(--km-muted); }
.lpl__acct small.lpl__warn { color: var(--km-warning); }
.lpl__stopped { grid-column: 2 / -1; display: flex; align-items: center; gap: 8px; padding: 10px 14px; font-size: 13px; color: var(--km-muted); }
.lpl__cell { display: flex; flex-direction: column; gap: 4px; padding: 8px; }
.lpl__slot { display: flex; align-items: center; gap: 6px; height: 26px; padding: 0 6px; border: 0; border-radius: var(--km-radius-sm); background: var(--km-success-bg); color: var(--km-text); font: inherit; font-size: 12px; font-variant-numeric: tabular-nums; text-align: left; cursor: pointer; }
.lpl__slot:hover { background: var(--km-hover); }
.lpl__slot img { width: 18px; height: 18px; border-radius: 4px; object-fit: cover; }
.lpl__slot.is-published { background: var(--km-raised); color: var(--km-muted); }
.lpl__slot.is-product, .lpl__slot.is-ready { background: var(--km-info-bg); color: var(--km-info); }
.lpl__muted { font-size: 12px; color: var(--km-muted); }
</style>
