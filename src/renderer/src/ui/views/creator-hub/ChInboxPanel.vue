<script setup lang="ts">
// 收件箱（第四期）：左边所有达人会话（AI 分好类），中间对话（越南语下面带中文），右边达人资料和待办。
// 这页开着时每分钟从平台拉一次新消息；回复用中文写，发之前翻成达人的语言给你看一眼再发。
import PageQueue from '../../components/PageQueue.vue'
import { isOwner } from '@/lib/teamAccess'
import { vNeed } from '@/lib/teamNeed'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Archive, ArchiveRestore, Bot, Check, ExternalLink, Inbox, Languages, Loader2, RefreshCw, Search, Send, Settings2, ShieldAlert, Sparkles, Tag, Wand2, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubCreatorDetail, CreatorHubShop } from '../../../../../shared/creatorHub'
import { INBOX_CATEGORIES, type InboxAutoSettings, type InboxCategory, type InboxConversation, type InboxFilter, type InboxMessage, type InboxPage, type InboxSuggestion } from '../../../../../shared/creatorInbox'
import type { SampleReason, SampleReviewPage, SampleReviewRow } from '../../../../../shared/creatorSamples'
import { brokenAvatars } from './brokenAvatars'
import ChInboxAutoDialog from './ChInboxAutoDialog.vue'
import ChSampleReviewDialog from './ChSampleReviewDialog.vue'
import { initialOf, creatorHubError, formatCount, formatDate, formatDateTime, formatMoneyShort, formatPercent, shopMoney } from './creatorHubFormat'

const props = defineProps<{ shops: CreatorHubShop[]; shopId?: string; tick: number }>()
const emit = defineEmits<{ notify: [text: string, tone: 'info' | 'success' | 'error'] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub
const POLL_MS = 60_000

/* ---------------- 店（收件箱一次看一个店） */
const pickedShop = ref('')
const shop = computed(() => props.shops.find((item) => item.id === (props.shopId || pickedShop.value)) || props.shops[0] || null)
watch(() => props.shops, (list) => { if (!list.some((item) => item.id === pickedShop.value)) pickedShop.value = list[0]?.id || '' }, { immediate: true })

/* ---------------- 会话列表 */
const page = ref<InboxPage | null>(null)
const filter = ref<InboxFilter>('all')
const category = ref<InboxCategory | 'all'>('all')
const query = ref('')
const loading = ref(false)
/** 正在从平台读的店：换到别的店照样能马上读 */
const syncingShops = ref<Set<string>>(new Set())
const syncing = computed(() => Boolean(shop.value && syncingShops.value.has(shop.value.id)))
const syncError = ref('')
const now = ref(Date.now())

let listSeq = 0
async function loadList() {
  if (!shop.value) return
  // 先发后回的旧结果（换了店、换了筛选）不能盖住现在的
  const mine = ++listSeq
  try {
    const value = await api.inboxList({ shopId: shop.value.id, filter: filter.value, category: category.value, q: query.value, limit: 400 })
    if (mine === listSeq) page.value = value
  } catch (error) { if (mine === listSeq) emit('notify', creatorHubError(error, t), 'error') }
}
async function refresh(quiet = false) {
  const id = shop.value?.id
  if (!id || syncing.value) return
  syncingShops.value = new Set([...syncingShops.value, id])
  if (!quiet) syncError.value = ''
  try {
    await api.inboxRefresh(id, quiet)
    if (shop.value?.id !== id) return
    syncError.value = ''
    await loadList()
    if (current.value) {
      const fresh = page.value?.rows.find((row) => row.conversationId === current.value?.conversationId)
      if (fresh && fresh.lastAt !== current.value.lastAt) void openThread(fresh, true)
      else if (fresh) current.value = fresh
    }
  } catch (error) {
    if (shop.value?.id === id) syncError.value = creatorHubError(error, t)
  } finally {
    syncingShops.value = new Set([...syncingShops.value].filter((item) => item !== id))
  }
}
watch([filter, category], () => { void loadList() })
let queryTimer: ReturnType<typeof setTimeout> | undefined
watch(query, () => { clearTimeout(queryTimer); queryTimer = setTimeout(() => { void loadList() }, 250) })
watch(() => props.tick, () => { void loadList() })

const syncedText = computed(() => {
  const at = page.value?.syncedAt
  if (!at) return t('creatorHub.inbox.neverSynced')
  const minutes = Math.floor((now.value - at) / 60_000)
  return minutes < 1 ? t('creatorHub.inbox.justSynced') : t('creatorHub.inbox.syncedAgo', { n: minutes })
})

function waitText(row: InboxConversation) {
  if (row.lastFromMe || !row.unreply) return ''
  const hours = Math.floor((now.value - (row.creatorAt || row.lastAt)) / 3_600_000)
  if (hours < 1) return t('creatorHub.inbox.waitMin')
  if (hours < 24) return t('creatorHub.inbox.waitHours', { n: hours })
  return t('creatorHub.inbox.waitDays', { n: Math.floor(hours / 24) })
}
const CAT_ICON: Record<InboxCategory, string> = { sample: 'sample', commission: 'money', yes: 'yes', no: 'no', offsite: 'spam', other: 'other' }

/* ---------------- 对话 */
const current = ref<InboxConversation | null>(null)
const messages = ref<InboxMessage[]>([])
const threadBusy = ref(false)
const threadError = ref('')
const threadBox = ref<HTMLElement | null>(null)
let threadSeq = 0

async function openThread(row: InboxConversation, quiet = false) {
  if (!shop.value) return
  const seq = ++threadSeq
  const switched = current.value?.conversationId !== row.conversationId
  // 没发出去的草稿按会话留着，切回来还在
  if (switched && current.value) keepDraft(current.value.conversationId, draft.value)
  current.value = row
  if (switched) {
    resetReply()
    draft.value = drafts.get(row.conversationId) || ''
    catMenu.value = false
    messages.value = []
    threadBusy.value = !quiet
    threadError.value = ''
    detail.value = null
    void api.getCreatorDetail({ shopId: row.shopId, creatorId: row.creatorId, handle: row.handle }).then((value) => { if (current.value?.conversationId === row.conversationId) detail.value = value }).catch(() => undefined)
    // 先给本地存的
    const local = await api.inboxThread({ shopId: shop.value.id, conversationId: row.conversationId, local: true }).catch(() => null)
    if (seq !== threadSeq) return
    if (local) messages.value = local.messages
    scrollDown()
  }
  if (!quiet) { threadBusy.value = true; threadError.value = '' }
  try {
    const value = await api.inboxThread({ shopId: shop.value.id, conversationId: row.conversationId })
    if (seq !== threadSeq) return
    current.value = value.conversation
    messages.value = value.messages
    threadError.value = ''
    scrollDown()
    void loadList()
  } catch (error) {
    if (seq === threadSeq) threadError.value = creatorHubError(error, t)
  } finally {
    if (seq === threadSeq) threadBusy.value = false
  }
}
function scrollDown() {
  requestAnimationFrame(() => { if (threadBox.value) threadBox.value.scrollTop = threadBox.value.scrollHeight })
}

async function setCategory(value: InboxCategory) {
  const row = current.value
  if (!row || !shop.value) return
  catMenu.value = false
  try {
    const saved = await api.inboxSetCategory({ shopId: shop.value.id, conversationId: row.conversationId, category: value })
    if (isCurrent(row)) current.value = saved
    await loadList()
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
const catMenu = ref(false)
async function toggleArchive() {
  const row = current.value
  if (!row || !shop.value) return
  try {
    const saved = await api.inboxArchive({ shopId: shop.value.id, conversationId: row.conversationId, archived: !row.archived })
    if (isCurrent(row)) current.value = saved
    await loadList()
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
async function openBackend() {
  if (!current.value || !shop.value) return
  try {
    const result = await api.outreachOpenChat({ shopId: shop.value.id, creatorId: current.value.creatorId })
    if (!result.loggedIn) emit('notify', t('creatorHub.messages.loginExpired', { name: shop.value.name }), 'error')
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}

/* ---------------- AI 建议 + 回复 */
const suggestion = ref<InboxSuggestion | null>(null)
const suggesting = ref(false)
const draft = ref('')
/** 发出去之前给用户看的「翻好的那句」；draft 改了就作废 */
const preview = ref<{ zh: string; text: string; lang: string } | null>(null)
const translating = ref(false)
const sending = ref(false)
const confirmSend = ref(false)

/** 每个会话没发完的草稿 */
const drafts = new Map<string, string>()
function keepDraft(id: string, text: string) {
  if (text.trim()) drafts.set(id, text)
  else drafts.delete(id)
}
function resetReply() {
  suggestion.value = null
  preview.value = null
  confirmSend.value = false
  draft.value = ''
}
/** 等结果的时候你可能已经点开了别人：结果只给原来那个人 */
const isCurrent = (row: InboxConversation) => current.value?.conversationId === row.conversationId && shop.value?.id === row.shopId

async function suggest() {
  const row = current.value
  if (!row || !shop.value) return
  suggesting.value = true
  try {
    const value = await api.inboxSuggest({ shopId: shop.value.id, conversationId: row.conversationId })
    if (isCurrent(row)) suggestion.value = value
  } catch (error) { if (isCurrent(row)) emit('notify', creatorHubError(error, t), 'error') } finally { suggesting.value = false }
}
function useSuggestion() {
  if (!suggestion.value) return
  draft.value = suggestion.value.zh
  preview.value = { zh: suggestion.value.zh, text: suggestion.value.text, lang: suggestion.value.lang }
}
watch(draft, (value) => { if (preview.value && preview.value.zh !== value) { preview.value = null; confirmSend.value = false } })

async function prepare() {
  const row = current.value
  const zh = draft.value
  if (!row || !shop.value || !zh.trim()) return
  if (preview.value && preview.value.zh === draft.value) { confirmSend.value = true; return }
  translating.value = true
  try {
    const result = await api.inboxTranslate({ shopId: shop.value.id, conversationId: row.conversationId, text: zh })
    // 翻的时候换了人、或又改了字：这句作废，不能拿去发
    if (!isCurrent(row) || draft.value !== zh) return
    preview.value = { zh, text: result.text, lang: result.lang }
    confirmSend.value = true
  } catch (error) { if (isCurrent(row)) emit('notify', creatorHubError(error, t), 'error') } finally { translating.value = false }
}
async function send() {
  const row = current.value
  const line = preview.value
  if (!row || !shop.value || !line || sending.value) return
  sending.value = true
  try {
    const value = await api.inboxSend({ shopId: shop.value.id, conversationId: row.conversationId, text: line.text, zh: line.zh })
    if (drafts.get(row.conversationId) === line.zh) drafts.delete(row.conversationId)
    if (isCurrent(row)) {
      current.value = value.conversation
      messages.value = value.messages
      if (draft.value === line.zh) draft.value = ''
      preview.value = null
      suggestion.value = null
      confirmSend.value = false
    }
    emit('notify', t('creatorHub.inbox.sent', { handle: value.conversation.handle }), 'success')
    scrollDown()
    void loadList()
  } catch (error) { const text = creatorHubError(error, t); if (text) emit('notify', text, 'error') } finally { sending.value = false }
}
const langName = (code?: string) => (code ? t(`creatorHub.inbox.lang.${code}`, code) : '')

/* ---------------- 右边：达人资料、样品申请 */
const detail = ref<CreatorHubCreatorDetail | null>(null)
const samplePage = ref<SampleReviewPage | null>(null)
async function loadSamples() {
  const id = shop.value?.id
  if (!id) return
  const value = await api.samplesReview(id).catch(() => null)
  if (shop.value?.id === id) samplePage.value = value
}
const pending = computed<SampleReviewRow[]>(() => (current.value ? (samplePage.value?.rows || []).filter((row) => row.sample.creatorId === current.value?.creatorId && !row.queued) : []))
const sampleDialog = ref<{ approve: SampleReviewRow[]; reject: SampleReviewRow[] } | null>(null)
function money(value: number) {
  return formatMoneyShort(value, shopMoney(props.shops, shop.value?.id))
}
function reasonText(_row: SampleReviewRow, reason: SampleReason) {
  switch (reason.code) {
    case 'followers': return t('creatorHub.samples.reason.followers', { min: formatCount(reason.min) })
    case 'gmv': return reason.value > 0 ? t('creatorHub.samples.reason.gmv', { min: money(reason.min) }) : t('creatorHub.samples.reason.noGmv')
    case 'platformRate': return t('creatorHub.samples.reason.platformRate', { rate: formatPercent(reason.value, 0) })
    case 'noVideo': return t('creatorHub.samples.reason.noVideo', { n: reason.value })
    case 'blocked': return t('creatorHub.samples.reason.blocked')
    case 'cost': return t('creatorHub.samples.reason.cost', { max: money(reason.max) })
    case 'costMissing': return t('creatorHub.samples.reason.costMissing')
    case 'dailyMax': return t('creatorHub.samples.reason.dailyMax', { max: reason.max })
    case 'cannotApprove': return t('creatorHub.samples.reason.cannotApprove')
    case 'levelC': return t('creatorHub.samples.reason.levelC')
  }
  return ''
}
function onSampleStarted(count: number) {
  sampleDialog.value = null
  emit('notify', t('creatorHub.inbox.sampleStarted', { n: count }), 'success')
  void loadSamples()
}
const stats = computed(() => {
  const pool = detail.value?.pool
  const crm = detail.value?.crm
  return {
    followers: pool?.followers ?? crm?.followers,
    gmv: pool?.gmv,
    rate: crm?.fulfillmentRate,
    times: detail.value?.samples.length || 0,
  }
})
const timeline = computed(() => {
  const list: Array<{ at?: number; text: string }> = []
  for (const sample of (detail.value?.samples || []).slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 3)) list.push({ at: sample.createdAt, text: t('creatorHub.inbox.tlSample', { title: sample.productTitle }) })
  const video = detail.value?.videos?.slice().sort((a, b) => b.postedAt - a.postedAt)[0]
  if (video) list.push({ at: video.postedAt, text: t('creatorHub.inbox.tlVideo') })
  if (detail.value?.orders.count) list.push({ at: detail.value.orders.lastAt, text: t('creatorHub.inbox.tlOrders', { n: detail.value.orders.count }) })
  return list.sort((a, b) => (b.at || 0) - (a.at || 0))
})

/* ---------------- 自动回复 */
const auto = ref<(InboxAutoSettings & { usedToday: number }) | null>(null)
const autoOpen = ref(false)
async function loadAuto() {
  const id = shop.value?.id
  if (!id) return
  const value = await api.inboxAutoSettings(id)
  if (shop.value?.id === id) auto.value = value
}
/** 没读到现在的设置就不打开：不然一保存，会用默认值盖掉你原来设的 */
async function openAuto() {
  const id = shop.value?.id
  try {
    if (!auto.value) await loadAuto()
    if (auto.value && shop.value?.id === id) autoOpen.value = true
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
function onAutoSaved(value: InboxAutoSettings & { usedToday: number }) {
  auto.value = value
  autoOpen.value = false
  emit('notify', t('creatorHub.inbox.auto.saved'), 'success')
}

/* ---------------- 换店：上一个店的东西全清掉，别把话发给另一个店的人。放在最后：立即执行，要等上面的都声明好 */
watch(shop, async (value, old) => {
  if (value?.id === old?.id) return
  threadSeq += 1
  current.value = null
  messages.value = []
  threadBusy.value = false
  threadError.value = ''
  syncError.value = ''
  resetReply()
  catMenu.value = false
  sampleDialog.value = null
  samplePage.value = null
  auto.value = null
  page.value = null
  if (!value) return
  loading.value = true
  await loadList()
  if (shop.value?.id !== value.id) return
  loading.value = false
  void refresh(true)
  void loadAuto().catch(() => undefined)
  void loadSamples()
}, { immediate: true })

/* ---------------- 定时拉 */
let poll: ReturnType<typeof setInterval> | undefined
let clock: ReturnType<typeof setInterval> | undefined
let offChanged: (() => void) | undefined
onMounted(() => {
  poll = setInterval(() => { if (document.visibilityState === 'visible') void refresh(true) }, POLL_MS)
  clock = setInterval(() => { now.value = Date.now() }, 20_000)
  offChanged = api.onInboxChanged?.((payload) => { if (payload.shopId === shop.value?.id) void loadList() })
})
onBeforeUnmount(() => {
  clearInterval(poll)
  clearInterval(clock)
  clearTimeout(queryTimer)
  offChanged?.()
})
</script>

<template>
  <section class="vg-card vg-card--flush ci" data-testid="creator-inbox">
    <div class="ci-bar">
      <select v-if="!shopId && shops.length > 1" v-model="pickedShop" class="vg-input ci-shop" :aria-label="t('creatorHub.shopSwitch')">
        <option v-for="item in shops" :key="item.id" :value="item.id">{{ item.name }}</option>
      </select>
      <span class="ci-live" :class="{ 'is-err': syncError }">
        <span class="ci-dot" />
        <template v-if="syncError">{{ syncError }}</template>
        <PageQueue v-else-if="syncing" name="inbox-list">{{ t('creatorHub.inbox.syncing') }}</PageQueue>
        <template v-else>{{ syncedText }}</template>
      </span>
      <span v-if="page?.platformUnreply" class="vg-muted ci-plat">{{ t('creatorHub.inbox.platformUnreply', { n: formatCount(page.platformUnreply) }) }}</span>
      <span style="flex: 1" />
      <button class="vg-btn vg-btn--sm vg-btn--outline" :disabled="syncing" data-testid="creator-inbox-refresh" @click="refresh()"><RefreshCw :size="13" :class="{ 'ci-spin': syncing }" />{{ t('creatorHub.inbox.refresh') }}</button>
      <button v-if="isOwner()" class="ci-auto" :class="{ 'is-on': auto?.enabled }" data-testid="creator-inbox-auto" @click="openAuto"><span class="ci-dot" /><Bot :size="14" />{{ auto?.enabled ? t('creatorHub.inbox.auto.on', { n: auto.usedToday }) : t('creatorHub.inbox.auto.off') }}<Settings2 :size="13" /></button>
    </div>

    <div class="co-inbox ci-grid">
      <!-- 左：会话 -->
      <div class="co-conv">
        <div class="co-conv__bar"><label class="vg-search"><Search :size="15" /><input v-model="query" class="vg-input" :placeholder="t('creatorHub.inbox.search')" /></label></div>
        <div class="co-conv__seg">
          <button v-for="key in (['all', 'unread', 'unreply', 'archived'] as const)" :key="key" type="button" :class="{ 'is-on': filter === key }" @click="filter = key">{{ t(`creatorHub.inbox.filter.${key}`) }}<em v-if="key !== 'archived'">{{ page?.counts[key] ?? 0 }}</em></button>
        </div>
        <div class="ci-cats">
          <button type="button" :class="{ 'is-on': category === 'all' }" @click="category = 'all'">{{ t('creatorHub.inbox.cat.all') }}</button>
          <button v-for="key in INBOX_CATEGORIES" :key="key" type="button" :class="{ 'is-on': category === key }" @click="category = key">{{ t(`creatorHub.inbox.cat.${key}`) }}<em>{{ page?.categories[key] ?? 0 }}</em></button>
        </div>
        <div class="co-conv__list">
          <div v-if="loading" class="vg-empty"><Loader2 :size="20" class="ci-spin" /></div>
          <div v-else-if="!page?.rows.length" class="vg-empty ci-empty">
            <span class="vg-empty__icon"><Inbox :size="24" /></span>
            <p>{{ page?.syncedAt ? t('creatorHub.inbox.emptyFilter') : t('creatorHub.inbox.emptyFirst') }}</p>
          </div>
          <button v-for="row in page?.rows || []" :key="row.conversationId" type="button" class="co-conv__item ci-item" :class="{ 'is-on': current?.conversationId === row.conversationId }" :data-testid="`creator-inbox-conv-${row.conversationId}`" @click="openThread(row)">
            <span class="ci-av">
              <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" class="vg-avatar" :src="row.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.avatar)" />
              <span v-else class="vg-avatar">{{ initialOf(row.handle) }}</span>
              <em v-if="row.unread" class="ci-unread">{{ row.unread > 99 ? '99+' : row.unread }}</em>
            </span>
            <span class="vg-list__main">
              <span class="vg-list__title"><b class="vg-ellipsis">{{ row.handle }}</b><span>{{ formatDate(row.lastAt) }}</span></span>
              <span class="vg-list__sub" :class="{ 'ci-mine': row.lastFromMe }">{{ row.lastFromMe ? t('creatorHub.inbox.me') : '' }}{{ row.lastFromMe ? row.lastText : (row.lastZh || row.lastText) }}</span>
              <span class="ci-tags">
                <span v-if="row.lastFromMe" class="ci-k other">{{ t('creatorHub.inbox.mineNoReply') }}</span>
                <span v-else-if="row.category" class="ci-k" :class="CAT_ICON[row.category]">{{ t(`creatorHub.inbox.cat.${row.category}`) }}</span>
                <span v-if="row.autoReplied?.length" class="ci-k auto"><Bot :size="11" />{{ t('creatorHub.inbox.autoReplied') }}</span>
                <span v-if="waitText(row)" class="ci-wait">{{ waitText(row) }}</span>
              </span>
            </span>
          </button>
        </div>
      </div>

      <!-- 中：对话 -->
      <div class="co-chat">
        <template v-if="current">
          <div class="co-chat__head">
            <img v-if="current.avatar && !brokenAvatars.has(current.avatar)" class="vg-avatar" :src="current.avatar" alt="" referrerpolicy="no-referrer" />
            <span v-else class="vg-avatar">{{ initialOf(current.handle) }}</span>
            <span class="vg-list__main"><span class="vg-list__title">@{{ current.handle }}</span><span class="vg-list__sub">{{ langName(current.locale) ? t('creatorHub.inbox.speaks', { lang: langName(current.locale) }) : '' }}</span></span>
            <span class="ci-headacts">
              <span class="ci-catpick">
                <button v-if="!current.lastFromMe && current.category" type="button" class="ci-k" :class="CAT_ICON[current.category]" :title="t('creatorHub.inbox.changeCat')" @click="catMenu = !catMenu"><Tag :size="11" />{{ t(`creatorHub.inbox.cat.${current.category}`) }}</button>
                <span v-if="catMenu" class="ci-menu">
                  <button v-for="key in INBOX_CATEGORIES" :key="key" type="button" @click="setCategory(key)">{{ t(`creatorHub.inbox.cat.${key}`) }}</button>
                </span>
              </span>
              <button class="vg-btn vg-btn--sm vg-btn--ghost" :title="current.archived ? t('creatorHub.inbox.unarchive') : t('creatorHub.inbox.archive')" @click="toggleArchive"><ArchiveRestore v-if="current.archived" :size="14" /><Archive v-else :size="14" /></button>
              <button v-if="isOwner()" class="vg-btn vg-btn--sm vg-btn--soft" @click="openBackend"><ExternalLink :size="13" />{{ t('creatorHub.inbox.openBackend') }}</button>
            </span>
          </div>
          <div v-if="current.category === 'offsite' && !current.lastFromMe" class="ci-warn"><ShieldAlert :size="14" />{{ t('creatorHub.inbox.offsiteWarn') }}</div>
          <div ref="threadBox" class="co-msgs ci-msgs">
            <span v-if="threadBusy" class="co-sys"><Loader2 :size="12" class="ci-spin" /><PageQueue name="inbox-thread">{{ t('creatorHub.inbox.loadingThread') }}</PageQueue></span>
            <span v-if="threadError" class="co-sys ci-err">{{ threadError }}<button class="vg-link" data-testid="creator-inbox-thread-retry" @click="openThread(current)">{{ t('creatorHub.actions.retry') }}</button></span>
            <span v-if="!messages.length && !threadBusy && !threadError" class="co-sys">{{ t('creatorHub.inbox.noMessages') }}</span>
            <div v-for="message in messages" :key="message.messageId" class="ci-bub" :class="{ 'is-me': message.fromMe }">
              <div class="ci-tx" :class="{ 'is-card': message.kind === 'card' }">{{ message.text }}</div>
              <div v-if="message.zh && message.zh !== message.text" class="ci-tr"><Languages :size="12" />{{ message.zh }}</div>
              <span class="ci-mt">{{ message.fromMe ? (message.by === 'auto' ? t('creatorHub.inbox.byAuto') : message.by === 'app' ? t('creatorHub.inbox.byApp') : t('creatorHub.inbox.me')) : '' }}{{ formatDateTime(message.at) }}</span>
            </div>
          </div>

          <div v-if="suggestion" class="ci-ai">
            <div class="ci-ai__h"><Wand2 :size="14" />{{ t('creatorHub.inbox.aiTitle') }}
              <span class="ci-ai__r">
                <button class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="suggesting" @click="suggest">{{ t('creatorHub.inbox.another') }}</button>
                <button class="vg-btn vg-btn--sm vg-btn--primary" data-testid="creator-inbox-use-suggestion" @click="useSuggestion">{{ t('creatorHub.inbox.useIt') }}</button>
                <button class="vg-btn vg-btn--sm vg-btn--ghost" :aria-label="t('common.close', 'close')" @click="suggestion = null"><X :size="13" /></button>
              </span>
            </div>
            <div class="ci-ai__zh">{{ suggestion.zh }}</div>
            <div class="ci-ai__vi">{{ suggestion.text }}</div>
          </div>

          <div class="ci-cmp">
            <textarea v-model="draft" class="ci-ed" rows="2" maxlength="1000" :placeholder="t('creatorHub.inbox.placeholder')" data-testid="creator-inbox-draft" />
            <div v-if="preview && confirmSend" class="ci-pv"><Languages :size="13" /><span><b>{{ t('creatorHub.inbox.willSend', { lang: langName(preview.lang) }) }}</b>{{ preview.text }}</span></div>
            <div class="ci-ft">
              <button class="ci-qk" :disabled="suggesting" data-testid="creator-inbox-suggest" @click="suggest"><Loader2 v-if="suggesting" :size="13" class="ci-spin" /><Sparkles v-else :size="13" />{{ t('creatorHub.inbox.suggest') }}</button>
              <span class="ci-ft__r">
                <span class="ci-lang"><PageQueue name="inbox-send"><Languages :size="13" />{{ t('creatorHub.inbox.zhTo', { lang: langName(preview?.lang || current.locale || 'vi') }) }}</PageQueue></span>
                <template v-if="confirmSend && preview">
                  <button class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="sending" @click="confirmSend = false">{{ t('creatorHub.inbox.edit') }}</button>
                  <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="sending" data-testid="creator-inbox-send" @click="send"><Loader2 v-if="sending" :size="13" class="ci-spin" /><Send v-else :size="13" />{{ t('creatorHub.inbox.confirmSend') }}</button>
                </template>
                <button v-else v-need="['creators','spendPoints','contactCreators']" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="!draft.trim() || translating" data-testid="creator-inbox-prepare" @click="prepare"><Loader2 v-if="translating" :size="13" class="ci-spin" /><Send v-else :size="13" />{{ t('creatorHub.inbox.send') }}</button>
              </span>
            </div>
          </div>
        </template>
        <div v-else class="vg-empty"><p>{{ t('creatorHub.inbox.pick') }}</p></div>
      </div>

      <!-- 右：达人和待办 -->
      <div class="co-side">
        <template v-if="current">
          <div class="ci-me">
            <img v-if="current.avatar && !brokenAvatars.has(current.avatar)" class="vg-avatar" :src="current.avatar" alt="" referrerpolicy="no-referrer" />
            <span v-else class="vg-avatar">{{ initialOf(current.handle) }}</span>
            <span><b>@{{ current.handle }}</b><small>{{ detail?.pool?.nickname || detail?.crm?.creatorNickname || '' }}</small></span>
          </div>
          <div class="ci-stats">
            <div><small>{{ t('creatorHub.inbox.followers') }}</small><b>{{ stats.followers != null ? formatCount(stats.followers) : '–' }}</b></div>
            <div><small>{{ t('creatorHub.inbox.gmv30') }}</small><b>{{ stats.gmv != null ? money(stats.gmv) : '–' }}</b></div>
            <div><small>{{ t('creatorHub.inbox.rate') }}</small><b>{{ stats.rate != null ? formatPercent(stats.rate, 0) : '–' }}</b></div>
            <div><small>{{ t('creatorHub.inbox.samplesWithUs') }}</small><b>{{ stats.times }}</b></div>
          </div>
          <h5>{{ t('creatorHub.inbox.todo') }}</h5>
          <div v-if="!pending.length" class="vg-muted">{{ t('creatorHub.inbox.noTodo') }}</div>
          <div v-for="row in pending" :key="row.sample.applyId" class="ci-todo">
            <span><b>{{ t('creatorHub.inbox.pendingSample') }}</b> · {{ row.sample.productTitle }}</span>
            <small>{{ formatDate(row.sample.createdAt) }} · {{ t(`creatorHub.inbox.verdict.${row.verdict}`) }}</small>
            <span class="ci-todo__acts">
              <button class="vg-btn vg-btn--sm vg-btn--primary" @click="sampleDialog = { approve: [row], reject: [] }"><Check :size="13" />{{ t('creatorHub.samples.review.approve') }}</button>
              <button class="vg-btn vg-btn--sm vg-btn--outline cs-reject" @click="sampleDialog = { approve: [], reject: [row] }"><X :size="13" />{{ t('creatorHub.samples.review.reject') }}</button>
            </span>
          </div>
          <template v-if="timeline.length">
            <h5>{{ t('creatorHub.inbox.history') }}</h5>
            <div class="ci-hist"><div v-for="(step, index) in timeline" :key="index"><time>{{ formatDate(step.at) }}</time><span>{{ step.text }}</span></div></div>
          </template>
          <template v-if="current.categoryReason && !current.lastFromMe">
            <h5><Tag :size="12" /> {{ t('creatorHub.inbox.whyCat', { cat: t(`creatorHub.inbox.cat.${current.category || 'other'}`) }) }}</h5>
            <div class="vg-muted ci-why">{{ current.categoryReason }} · {{ t('creatorHub.inbox.whyFix') }}</div>
          </template>
        </template>
      </div>
    </div>

    <ChInboxAutoDialog v-if="shop" :open="autoOpen" :shop="shop" :value="auto" @close="autoOpen = false" @saved="onAutoSaved" @notify="(text, tone) => emit('notify', text, tone)" />
    <ChSampleReviewDialog
      :open="Boolean(sampleDialog)"
      :title="t('creatorHub.samples.review.dlgTitle')"
      :approve="sampleDialog?.approve || []"
      :reject="sampleDialog?.reject || []"
      :keep="0"
      :shops="shops"
      :page="samplePage"
      :reason-text="reasonText"
      @close="sampleDialog = null"
      @started="onSampleStarted"
    />
  </section>
</template>
