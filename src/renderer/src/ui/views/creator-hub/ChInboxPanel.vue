<script setup lang="ts">
// 收件箱（第四期）：左边所有达人会话（AI 分好类），中间对话（越南语下面带中文），右边达人资料和待办。
// 「没回的」打开就是等最久的那位，建议回复先写好，点一下发出去并接着看下一位。
// 这页开着时每分钟从平台拉一次新消息；回复用中文写，发之前翻成达人的语言给你看一眼再发。
import PageQueue from '../../components/PageQueue.vue'
import { askConfirm } from '@/lib/askUser'
import { watchingInbox } from '@/lib/inboxWatching'
import { can, isOwner } from '@/lib/teamAccess'
import { vNeed } from '@/lib/teamNeed'
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { SUB_TOOLS } from './subTools'
import { Archive, ArchiveRestore, Bot, Check, ChevronDown, ExternalLink, Inbox, Languages, Loader2, RefreshCw, Search, Send, Settings2, ShieldAlert, Sparkles, Tag, Wand2, X, Zap } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubCreatorDetail, CreatorHubShop } from '../../../../../shared/creatorHub'
import { INBOX_CATEGORIES, INBOX_LATE_MS, nextWaiting, type InboxAutoSettings, type InboxCategory, type InboxConversation, type InboxDeal, type InboxFilter, type InboxMessage, type InboxPage, type InboxSuggestion, type InboxThread } from '../../../../../shared/creatorInbox'
import type { SampleReason, SampleReviewPage, SampleReviewRow } from '../../../../../shared/creatorSamples'
import { brokenAvatars } from './brokenAvatars'
import ChInboxAutoDialog from './ChInboxAutoDialog.vue'
import ChSampleReviewDialog from './ChSampleReviewDialog.vue'
import type { InboxTarget } from './inboxTarget'
import { initialOf, creatorHubError, formatCount, formatDate, formatDateTime, formatMoneyShort, formatPercent, sampleReasonText, shopMoney } from './creatorHubFormat'
import { useSampleRecords } from './sampleRecords'
import { findSparkCode, type SparkRecord } from '../../../../../shared/creatorLedger'
import { sellByOf } from '../../../../../shared/creatorFit'
import { suggestionFailed, suggestions } from './inboxSuggestions'
import './creator-inbox.css'

const props = defineProps<{ shops: CreatorHubShop[]; shopId?: string; tick: number; target?: InboxTarget | null; /** 没回的 / 全部聊天 */ view?: 'unreply' | 'all' }>()
const emit = defineEmits<{ notify: [text: string, tone: 'info' | 'success' | 'error']; opened: []; /** 有人回完了：没回的人数要更新 */ counted: [] }>()
const { t } = useI18n()
const tools = inject(SUB_TOOLS, ref(null))
const api = window.api.tiktokCreatorHub
const POLL_MS = 60_000
/** 从提醒跳过来：要打开的店和会话，等店铺列表到了、切好店再打开 */
let jumpTo: InboxTarget | null = props.target || null

/* ---------------- 店（收件箱一次看一个店） */
const pickedShop = ref('')
const shop = computed(() => props.shops.find((item) => item.id === (props.shopId || pickedShop.value)) || props.shops[0] || null)
function pickShop() {
  const has = (id?: string) => props.shops.some((item) => item.id === id)
  if (jumpTo?.shopId && has(jumpTo.shopId)) pickedShop.value = jumpTo.shopId
  else if (!has(pickedShop.value)) pickedShop.value = props.shops[0]?.id || ''
}
watch(() => props.shops, pickShop, { immediate: true })

/* ---------------- 会话列表 */
const page = ref<InboxPage | null>(null)
const filter = ref<InboxFilter>(props.target?.filter || (props.view === 'unreply' ? 'unreply' : 'all'))
const category = ref<InboxCategory | 'all'>('all')
const query = ref('')
const loading = ref(false)
/** 正在从平台读的店：换到别的店照样能马上读 */
const syncingShops = ref<Set<string>>(new Set())
const syncing = computed(() => Boolean(shop.value && syncingShops.value.has(shop.value.id)))
const syncError = ref('')
const now = ref(Date.now())

/** 往前读过以后，列表也多给一些 */
const listMax = ref(400)
let listSeq = 0
/** 「没回的」：名单一到就打开排第一（等最久）的那位 */
let wantFirst = props.view === 'unreply' && !props.target?.conversationId
function openFirst() {
  const first = page.value?.rows[0]
  if (!wantFirst || jumpTo || filter.value !== 'unreply' || !first || first.shopId !== shop.value?.id) return
  wantFirst = false
  if (!current.value || !needsReply(current.value)) void openThread(first)
}
async function loadList() {
  if (!shop.value) return
  // 先发后回的旧结果（换了店、换了筛选）不能盖住现在的
  const mine = ++listSeq
  try {
    const value = await api.inboxList({ shopId: shop.value.id, filter: filter.value, category: category.value, q: query.value, limit: listMax.value })
    if (mine === listSeq) { page.value = value; openFirst() }
  } catch (error) { if (mine === listSeq) emit('notify', creatorHubError(error, t), 'error') }
}
async function refresh(quiet = false) {
  const id = shop.value?.id
  if (!id || syncing.value || readingMore.value) return
  syncingShops.value = new Set([...syncingShops.value, id])
  if (!quiet) syncError.value = ''
  try {
    await api.inboxRefresh(id, quiet)
    if (shop.value?.id !== id) return
    syncError.value = ''
    await loadList()
    if (current.value) {
      const open = current.value
      // 正开着的会话可能不在现在的筛选里
      const fresh = page.value?.rows.find((row) => row.conversationId === open.conversationId)
        || (await api.inboxThread({ shopId: id, conversationId: open.conversationId, local: true }).catch(() => null))?.conversation
      if (current.value?.conversationId !== open.conversationId || shop.value?.id !== id) return
      if (fresh && fresh.lastAt !== current.value.lastAt) void openThread(fresh, true)
      else if (fresh) current.value = fresh
    }
  } catch (error) {
    if (shop.value?.id === id) syncError.value = creatorHubError(error, t)
  } finally {
    syncingShops.value = new Set([...syncingShops.value].filter((item) => item !== id))
  }
}
/** 往前读更早的会话：要在平台上一直往下翻，可能一分多钟 */
const moreShops = ref<Set<string>>(new Set())
const readingMore = computed(() => Boolean(shop.value && moreShops.value.has(shop.value.id)))
const readCount = () => (page.value ? page.value.counts.all + page.value.counts.archived : 0)
async function readMore() {
  const id = shop.value?.id
  if (!id || readingMore.value) return
  const before = readCount()
  moreShops.value = new Set([...moreShops.value, id])
  try {
    await api.inboxRefresh(id, false, true)
    if (shop.value?.id !== id) return
    listMax.value = 1000
    await loadList()
    if (shop.value?.id !== id) return
    const added = readCount() - before
    emit('notify', added > 0 ? t('creatorHub.inbox.moreDone', { n: added }) : t('creatorHub.inbox.moreNone'), added > 0 ? 'success' : 'info')
  } catch (error) {
    const text = creatorHubError(error, t)
    if (text && shop.value?.id === id) emit('notify', text, 'error')
  } finally {
    moreShops.value = new Set([...moreShops.value].filter((item) => item !== id))
  }
}
/** 平台上没回的比读进来的多：说清楚差在哪 */
const platformText = computed(() => {
  const total = page.value?.platformUnreply
  if (!total) return ''
  const read = page.value?.counts.unreply || 0
  return total > read ? t('creatorHub.inbox.platformUnreplyRead', { n: formatCount(total), m: formatCount(read) }) : t('creatorHub.inbox.platformUnreply', { n: formatCount(total) })
})
watch([filter, category], () => { void loadList() })
watch(() => props.view, (value) => {
  category.value = 'all'
  query.value = ''
  filter.value = value === 'unreply' ? 'unreply' : 'all'
  wantFirst = value === 'unreply' && !jumpTo?.conversationId
})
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
/** 对方在等我们回 */
const needsReply = (row: InboxConversation) => row.unreply && !row.lastFromMe && !row.archived
const isLate = (row: InboxConversation) => now.value - (row.creatorAt || row.lastAt) >= INBOX_LATE_MS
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
  wantFirst = false
  clearTimeout(autoTimer)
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
    detailBusy.value = true
    deal.value = null
    void api.getCreatorDetail({ shopId: row.shopId, creatorId: row.creatorId, handle: row.handle }).then((value) => { if (current.value?.conversationId === row.conversationId) detail.value = value }).catch(() => undefined).finally(() => { if (current.value?.conversationId === row.conversationId) detailBusy.value = false })
    // 先给本地存的
    const local = await api.inboxThread({ shopId: shop.value.id, conversationId: row.conversationId, local: true }).catch(() => null)
    if (seq !== threadSeq) return
    if (local) { messages.value = local.messages; deal.value = local.deal || null }
    scrollDown()
  }
  if (!quiet) { threadBusy.value = true; threadError.value = '' }
  try {
    const value = await api.inboxThread({ shopId: shop.value.id, conversationId: row.conversationId })
    if (seq !== threadSeq) return
    settleUnsure(messages.value, value.messages)
    current.value = value.conversation
    messages.value = value.messages
    threadError.value = ''
    if (value.deal) deal.value = value.deal
    scrollDown()
    planSuggestion(value.conversation)
    void loadList()
  } catch (error) {
    if (seq === threadSeq) threadError.value = creatorHubError(error, t)
  } finally {
    if (seq === threadSeq) threadBusy.value = false
  }
}
const sameText = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()
const sentInList = (list: InboxMessage[], line: InboxMessage) => list.some((item) => item.fromMe && !item.state && item.at > line.at - 600_000 && sameText(item.text, line.text))
/** 核对完：确实发出去的，草稿不用留了，免得又发一遍 */
function settleUnsure(before: InboxMessage[], after: InboxMessage[]) {
  for (const line of before) {
    if (line.state !== 'unsure') continue
    const now = after.find((item) => item.messageId === line.messageId)
    if (now?.state || !sentInList(after, line)) continue
    if (draft.value === (line.zh || line.text) || suggestion.value?.text === line.text) resetReply()
  }
}
/** 「核对一下」：到平台上再看一遍这条发没发出去 */
async function checkSent(line: InboxMessage) {
  const row = current.value
  if (!row || threadBusy.value) return
  await openThread(row)
  if (!isCurrent(row) || threadError.value) return
  const now = messages.value.find((item) => item.messageId === line.messageId)
  if (now?.state === 'unsure') emit('notify', t('creatorHub.inbox.checkedUnsure'), 'info')
  else if (now?.state === 'lost') emit('notify', t('creatorHub.inbox.checkedLost'), 'info')
  else if (sentInList(messages.value, line)) emit('notify', t('creatorHub.inbox.checkedSent'), 'success')
}
/** 没发出去、后来也没重发过的，才给「重新填进输入框」 */
const canRefill = (line: InboxMessage) => line.state === 'lost' && !messages.value.some((item) => item.fromMe && item.state !== 'lost' && item.at > line.at && sameText(item.text, line.text))
async function refill(line: InboxMessage) {
  const row = current.value
  const text = line.zh || line.text
  if (!row) return
  if (draft.value.trim() && draft.value !== text && !(await askConfirm(t('creatorHub.inbox.refillConfirm')))) return
  if (!isCurrent(row)) return
  draft.value = text
  // 译文还在，不用再翻一遍
  preview.value = { zh: text, text: line.text, lang: row.locale || 'vi' }
  confirmSend.value = false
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
  suggesting.value = false
  suggestedFor = ''
  preview.value = null
  confirmSend.value = false
  draft.value = ''
  writing.value = false
  autoNote.value = ''
}
/** 等结果的时候你可能已经点开了别人：结果只给原来那个人 */
const isCurrent = (row: InboxConversation) => current.value?.conversationId === row.conversationId && shop.value?.id === row.shopId

/* 自动写好建议：聊天读完、停在这位身上一会儿才写；同一条消息只写一次，不重复扣点 */
const AUTO_KEY = 'creatorHub.inboxAutoSuggest'
const canSuggest = computed(() => can('tiktokCreatorHub.inboxSuggest'))
const autoSuggest = ref(localStorage.getItem(AUTO_KEY) !== '0')
watch(autoSuggest, (on) => {
  try { localStorage.setItem(AUTO_KEY, on ? '1' : '0') } catch { /* storage unavailable */ }
  if (on && current.value && !threadBusy.value && !threadError.value) planSuggestion(current.value)
})
let autoTimer: ReturnType<typeof setTimeout> | undefined
/** 自动没写成：给一行字，不弹报错 */
const autoNote = ref('')
/** 自己写：把输入框打开 */
const writing = ref(false)
const editor = ref<HTMLTextAreaElement | null>(null)
/** 现在这条建议是针对哪条消息写的 */
let suggestedFor = ''
const askedKey = (row: InboxConversation) => {
  const last = messages.value.filter((item) => !item.fromMe).at(-1)
  return last ? `${row.shopId}|${row.conversationId}|${last.messageId}` : ''
}
function planSuggestion(row: InboxConversation) {
  clearTimeout(autoTimer)
  const key = askedKey(row)
  // 对方又说了新的，或者已经回过了：旧建议不能再发
  if (suggestion.value && (suggestedFor !== key || !needsReply(row))) suggestion.value = null
  if (!key || !needsReply(row) || suggestion.value || suggesting.value || draft.value.trim()) return
  const ready = suggestions.get(key)
  if (ready && !(ready instanceof Promise)) { suggestion.value = ready; suggestedFor = key; return }
  // 拒绝的、拉去站外的不自动花点数，要写自己点
  if (!autoSuggest.value || !canSuggest.value || row.category === 'no' || row.category === 'offsite') return
  if (suggestionFailed.has(key)) { autoNote.value = t('creatorHub.inbox.autoFailed'); return }
  autoTimer = setTimeout(() => { if (isCurrent(row) && !draft.value.trim() && askedKey(row) === key) void suggest(true) }, 600)
}
async function suggest(quiet = false) {
  const row = current.value
  if (!row || !shop.value) return
  clearTimeout(autoTimer)
  const key = askedKey(row)
  suggesting.value = true
  autoNote.value = ''
  try {
    const pending = suggestions.get(key)
    // 切走又切回来，上次那条还在写：接着等，不另写一条
    const job = quiet && pending ? Promise.resolve(pending) : api.inboxSuggest({ shopId: shop.value.id, conversationId: row.conversationId })
    if (key) suggestions.set(key, job)
    const value = await job
    if (key) { suggestions.set(key, value); suggestionFailed.delete(key) }
    if (isCurrent(row) && askedKey(row) === key) { suggestion.value = value; suggestedFor = key }
  } catch (error) {
    if (key) { suggestions.delete(key); suggestionFailed.add(key) }
    if (!isCurrent(row)) return
    if (quiet) autoNote.value = t('creatorHub.inbox.autoFailed')
    else emit('notify', creatorHubError(error, t), 'error')
  } finally { if (isCurrent(row)) suggesting.value = false }
}
async function writeMine(text = '') {
  if (text) draft.value = text
  writing.value = true
  await nextTick()
  editor.value?.focus()
}
function useSuggestion() {
  const value = suggestion.value
  if (!value) return
  void writeMine(value.zh)
  preview.value = { zh: value.zh, text: value.text, lang: value.lang }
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
/** 建议回复上直接发：原文和中文意思都已经摆在上面 */
const sendSuggestion = () => { const value = suggestion.value; return value ? send({ zh: value.zh, text: value.text, lang: value.lang }) : undefined }
async function send(line = preview.value) {
  const row = current.value
  if (!row || !shop.value || !line || sending.value) return
  sending.value = true
  // 回的是在等的人，才接着看下一位
  const goOn = needsReply(row)
  const before = filter.value === 'unreply' ? [...(page.value?.rows || [])] : []
  try {
    const value = await api.inboxSend({ shopId: shop.value.id, conversationId: row.conversationId, text: line.text, zh: line.zh })
    if (value.messages.at(-1)?.state === 'unsure') {
      // 不确定发没发出去：不说已回复，草稿留着
      if (isCurrent(row)) { showThread(value); confirmSend.value = false }
      emit('notify', t('creatorHub.inbox.sentUnsure'), 'info')
      void loadList()
      return
    }
    if (drafts.get(row.conversationId) === line.zh) drafts.delete(row.conversationId)
    if (isCurrent(row)) {
      showThread(value)
      if (draft.value === line.zh) draft.value = ''
      preview.value = null
      suggestion.value = null
      confirmSend.value = false
    }
    emit('counted')
    const next = goOn && isCurrent(row) ? await findNext(row, before) : undefined
    void loadList()
    if (goOn && next === null) emit('notify', t('creatorHub.inbox.allDone'), 'success')
    else emit('notify', t('creatorHub.inbox.sent', { handle: value.conversation.handle }), 'success')
    // 等的时候你点开了别人，或者又写了别的，就不跳
    if (next && isCurrent(row) && !draft.value.trim()) void openThread(next)
  } catch (error) {
    const already = String((error as Error)?.message).includes('INBOX_ALREADY_SENT')
    const text = creatorHubError(error, t)
    if (text) emit('notify', text, already ? 'info' : 'error')
    // 上一条其实已经发出去了：草稿不用留
    if (already && drafts.get(row.conversationId) === line.zh) drafts.delete(row.conversationId)
    if (already && isCurrent(row) && (draft.value === line.zh || suggestion.value?.text === line.text)) resetReply()
    // 发之前核对过一遍：把核对的结果显示出来
    if (/INBOX_(ALREADY_SENT|CHECK_FIRST)/.test(String((error as Error)?.message))) {
      const value = await api.inboxThread({ shopId: row.shopId, conversationId: row.conversationId, local: true }).catch(() => null)
      if (value && isCurrent(row)) showThread(value)
      void loadList()
    }
  } finally { sending.value = false }
}
/** 下一位没回的；null = 都回完了，读不到就留在这位 */
async function findNext(row: InboxConversation, before: InboxConversation[]) {
  try {
    const value = await api.inboxList({ shopId: row.shopId, filter: 'unreply', category: filter.value === 'unreply' ? category.value : 'all', limit: 1000 })
    return nextWaiting(before, value.rows, row.conversationId) || null
  } catch { return undefined }
}
/** 换成刚拿到的聊天；还没读完的旧结果作废，别把刚发的那条盖掉 */
function showThread(value: InboxThread) {
  threadSeq += 1
  threadBusy.value = false
  current.value = value.conversation
  messages.value = value.messages
  scrollDown()
}
/** 发完会接着看下一位的，按钮上写清楚 */
const sendText = computed(() => t(`creatorHub.inbox.${current.value && needsReply(current.value) ? 'sendNext' : 'confirmSend'}`))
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
/** 审核弹窗里「本店寄几发几」：打开弹窗才读，不拖慢收件箱 */
const records = useSampleRecords(() => shop.value?.id)
watch(sampleDialog, (value) => { if (value) void records.load() })
const recordOf = (row: SampleReviewRow) => records.recordOf(row.sample, detail.value?.samples)
function money(value: number) {
  return formatMoneyShort(value, shopMoney(props.shops, shop.value?.id))
}
function reasonText(_row: SampleReviewRow, reason: SampleReason) {
  return sampleReasonText(reason, t, money)
}
function onSampleStarted(count: number) {
  sampleDialog.value = null
  emit('notify', t('creatorHub.inbox.sampleStarted', { n: count }), 'success')
  void loadSamples()
}
const detailBusy = ref(false)
const deal = ref<InboxDeal | null>(null)
/** 平台没给的写「没读到」，不当 0 */
const stats = computed(() => {
  const pool = detail.value?.pool
  const crm = detail.value?.crm
  const none = detailBusy.value ? '…' : t('creatorHub.find.rate.unknown')
  const rate = detail.value?.platformRate ?? pool?.platformFulfillmentRate ?? crm?.fulfillmentRate
  const sellBy = pool ? sellByOf(pool) : undefined
  const gender = pool?.topGender
  const women = gender?.share == null ? undefined : /female|女|nữ/i.test(gender.key) ? gender.share : /male|男|nam/i.test(gender.key) ? 1 - gender.share : undefined
  const samples = detail.value?.samples || []
  const list = [
    { key: 'rate', label: t('creatorHub.find.rate.col'), value: rate != null ? formatPercent(rate, 0) : '', hint: t('creatorHub.find.rate.tip') },
    { key: 'views', label: t('creatorHub.inbox.views'), value: pool?.medianViews ? formatCount(pool.medianViews) : '' },
    { key: 'engagement', label: t('creatorHub.inbox.engagement'), value: pool?.engagementRate != null ? formatPercent(pool.engagementRate, 1) : '' },
    { key: 'gmv', label: t('creatorHub.inbox.gmv30'), value: pool?.gmv != null ? money(pool.gmv) : pool?.gmvRange || '' },
    { key: 'orders', label: t('creatorHub.inbox.ourOrders'), value: detail.value ? formatCount(detail.value.orders.count) : '' },
    { key: 'samples', label: t('creatorHub.inbox.samplesWithUs'), value: detail.value ? formatCount(samples.length) : '' },
    { key: 'sellBy', label: t('creatorHub.inbox.sellBy'), value: sellBy ? t(`creatorHub.find.sellBy.${sellBy}`) : '' },
    { key: 'women', label: t('creatorHub.inbox.women'), value: women != null ? formatPercent(women, 0) : '' },
  ]
  return list.map((item) => ({ ...item, known: Boolean(item.value), value: item.value || none }))
})
const followers = computed(() => detail.value?.pool?.followers ?? detail.value?.crm?.followers)
const timeline = computed(() => {
  const list: Array<{ at?: number; text: string }> = []
  if (deal.value) list.push({ at: deal.value.at, text: t('creatorHub.inbox.tlInvite') })
  for (const sample of (detail.value?.samples || []).slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 3)) list.push({ at: sample.createdAt, text: t('creatorHub.inbox.tlSample', { title: sample.productTitle }) })
  const video = detail.value?.videos?.slice().sort((a, b) => b.postedAt - a.postedAt)[0]
  if (video) list.push({ at: video.postedAt, text: t('creatorHub.inbox.tlVideo') })
  if (detail.value?.orders.count) list.push({ at: detail.value.orders.lastAt, text: t('creatorHub.inbox.tlOrders', { n: detail.value.orders.count }) })
  return list.sort((a, b) => (b.at || 0) - (a.at || 0))
})

/* ---------------- 达人发来的授权码：存到了哪条视频、有没有填到广告后台 */
const sparks = ref<SparkRecord[]>([])
const applying = ref('')
async function loadSparks() {
  const id = shop.value?.id
  if (!id) return
  const value = await api.sparkList(id).catch(() => null)
  if (value && shop.value?.id === id) sparks.value = value.records
}
/** 聊天里有码的那几条 → 对应的记录 */
const codes = computed(() => new Map(messages.value.flatMap((message) => {
  const code = message.fromMe ? undefined : findSparkCode(message.text)
  return code ? [[message.messageId, sparks.value.find((item) => item.code === code) || null] as const] : []
})))
watch(() => messages.value.map((message) => message.messageId).join(), () => { if (codes.value.size) void loadSparks() })
function sparkVideo(record: SparkRecord) {
  const video = detail.value?.videos?.find((item) => item.id === record.videoId)
  return video ? t('creatorHub.spark.savedTo', { date: formatDate(video.postedAt) }) : t('creatorHub.spark.savedPlain')
}
async function applySpark(record: SparkRecord) {
  if (applying.value) return
  applying.value = record.videoId
  try {
    await api.sparkApply({ videoId: record.videoId })
    emit('notify', t('creatorHub.spark.applied'), 'success')
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') } finally {
    applying.value = ''
    await loadSparks()
  }
}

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

/* ---------------- 从提醒跳过来：切好店再打开那个会话 */
let readyShop = ''
async function openTarget() {
  const want = jumpTo
  const id = shop.value?.id
  if (!want || !id || readyShop !== id || (want.shopId && want.shopId !== id)) return
  jumpTo = null
  emit('opened')
  if (!want.conversationId) return
  const seq = threadSeq
  try {
    // 会话可能不在现在的筛选里：按编号取
    const { conversation } = await api.inboxThread({ shopId: id, conversationId: want.conversationId, local: true })
    // 等的时候你已经点开了别人，就不抢
    if (shop.value?.id === id && seq === threadSeq) await openThread(conversation)
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}

/* ---------------- 换店：上一个店的东西全清掉，别把话发给另一个店的人。放在最后：立即执行，要等上面的都声明好 */
watch(shop, async (value, old) => {
  if (value?.id === old?.id) return
  readyShop = value?.id || ''
  watchingInbox.value = readyShop
  threadSeq += 1
  current.value = null
  messages.value = []
  threadBusy.value = false
  threadError.value = ''
  syncError.value = ''
  clearTimeout(autoTimer)
  wantFirst = props.view === 'unreply' && !jumpTo?.conversationId
  resetReply()
  catMenu.value = false
  sampleDialog.value = null
  sparks.value = []
  samplePage.value = null
  auto.value = null
  page.value = null
  listMax.value = 400
  if (!value) return
  loading.value = true
  void openTarget()
  await loadList()
  if (shop.value?.id !== value.id) return
  loading.value = false
  void refresh(true)
  void loadAuto().catch(() => undefined)
  void loadSamples()
}, { immediate: true })
watch(() => props.target, (value) => {
  if (!value) return
  jumpTo = value
  if (value.filter) { filter.value = value.filter; category.value = 'all'; query.value = '' }
  wantFirst = !value.conversationId && filter.value === 'unreply'
  pickShop()
  void openTarget()
  if (wantFirst) void loadList()
})

/* ---------------- 定时拉 */
let poll: ReturnType<typeof setInterval> | undefined
let clock: ReturnType<typeof setInterval> | undefined
let offChanged: (() => void) | undefined
let offSpark: (() => void) | undefined
onMounted(() => {
  poll = setInterval(() => { if (document.visibilityState === 'visible') void refresh(true) }, POLL_MS)
  clock = setInterval(() => { now.value = Date.now() }, 20_000)
  offSpark = api.onSparkChanged?.(() => { void loadSparks() })
  offChanged = api.onInboxChanged?.((payload) => { if (payload.shopId === shop.value?.id) void loadList() })
})
onBeforeUnmount(() => {
  watchingInbox.value = ''
  clearInterval(poll)
  clearInterval(clock)
  clearTimeout(queryTimer)
  clearTimeout(autoTimer)
  offChanged?.()
  offSpark?.()
})
</script>

<template>
  <section class="vg-card vg-card--flush ci" data-testid="creator-inbox">
    <div class="ci-bar">
      <Teleport v-if="tools" :to="tools">
      <select v-if="!shopId && shops.length > 1" v-model="pickedShop" class="vg-select co-shoppick" :aria-label="t('creatorHub.shopSwitch')">
        <option v-for="item in shops" :key="item.id" :value="item.id">{{ item.name }}</option>
      </select>
      </Teleport>
      <span class="ci-live" :class="{ 'is-err': syncError }">
        <span class="ci-dot" />
        <template v-if="syncError">{{ syncError }}</template>
        <PageQueue v-else-if="syncing" name="inbox-list">{{ t('creatorHub.inbox.syncing') }}</PageQueue>
        <template v-else>{{ syncedText }}</template>
      </span>
      <span v-if="platformText" class="vg-muted ci-plat">{{ platformText }}</span>
      <span style="flex: 1" />
      <button class="vg-btn vg-btn--sm vg-btn--outline" :disabled="syncing || readingMore" data-testid="creator-inbox-refresh" @click="refresh()"><RefreshCw :size="13" :class="{ 'ci-spin': syncing }" />{{ t('creatorHub.inbox.refresh') }}</button>
      <label v-if="canSuggest" class="ci-switch ci-switch--sm" :title="t('creatorHub.inbox.autoWriteHint')"><input v-model="autoSuggest" type="checkbox" data-testid="creator-inbox-auto-suggest" /><span />{{ t('creatorHub.inbox.autoWrite') }}</label>
      <button v-if="isOwner()" class="ci-auto" :class="{ 'is-on': auto?.enabled }" data-testid="creator-inbox-auto" @click="openAuto"><span class="ci-dot" /><Bot :size="14" />{{ auto?.enabled ? t('creatorHub.inbox.auto.on', { n: auto.usedToday }) : t('creatorHub.inbox.auto.off') }}<Settings2 :size="13" /></button>
    </div>

    <div class="co-inbox ci-grid">
      <!-- 左：会话 -->
      <div class="co-conv">
        <div class="co-conv__bar"><label class="vg-search"><Search :size="15" /><input v-model="query" class="vg-input" :placeholder="t('creatorHub.inbox.search')" /></label></div>
        <div v-if="view !== 'unreply' || filter !== 'unreply'" class="co-conv__seg">
          <button v-for="key in (['all', 'unread', 'unreply', 'archived'] as const)" :key="key" type="button" :class="{ 'is-on': filter === key }" @click="filter = key">{{ t(`creatorHub.inbox.filter.${key}`) }}<em v-if="key !== 'archived'">{{ page?.counts[key] ?? 0 }}</em></button>
        </div>
        <div class="ci-cats">
          <button type="button" :class="{ 'is-on': category === 'all' }" @click="category = 'all'">{{ t('creatorHub.inbox.cat.all') }}</button>
          <button v-for="key in INBOX_CATEGORIES" :key="key" type="button" :class="{ 'is-on': category === key }" @click="category = key">{{ t(`creatorHub.inbox.cat.${key}`) }}<em>{{ page?.categories[key] ?? 0 }}</em></button>
        </div>
        <small v-if="filter === 'unreply'" class="ci-order">{{ t('creatorHub.inbox.oldestFirst') }}</small>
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
                <span v-if="row.unsureAt" class="km-tag warning" data-testid="creator-inbox-unsure">{{ t('creatorHub.inbox.stateUnsure') }}</span>
                <span v-if="row.lastFromMe && !row.unsureAt" class="ci-k other">{{ t('creatorHub.inbox.mineNoReply') }}</span>
                <span v-else-if="row.category && !row.lastFromMe" class="ci-k" :class="CAT_ICON[row.category]">{{ t(`creatorHub.inbox.cat.${row.category}`) }}</span>
                <span v-if="row.autoReplied?.length" class="ci-k auto"><Bot :size="11" />{{ t('creatorHub.inbox.autoReplied') }}</span>
                <span v-if="waitText(row)" class="ci-wait" :class="{ 'is-late': isLate(row) }">{{ waitText(row) }}</span>
              </span>
            </span>
          </button>
          <div v-if="page?.more && filter !== 'archived' && !loading" class="ci-more">
            <button type="button" class="vg-btn vg-btn--sm vg-btn--outline" :disabled="readingMore" data-testid="creator-inbox-more" @click="readMore"><Loader2 v-if="readingMore" :size="13" class="ci-spin" /><ChevronDown v-else :size="13" />{{ t('creatorHub.inbox.more') }}</button>
            <small v-if="readingMore"><PageQueue name="inbox-list">{{ t('creatorHub.inbox.moreBusy') }}</PageQueue></small>
          </div>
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
              <span v-if="codes.has(message.messageId)" class="ci-state ci-spark" data-testid="creator-inbox-spark">
                <template v-if="codes.get(message.messageId)">
                  <span class="km-tag" :class="codes.get(message.messageId)!.ads?.state === 'ok' ? 'success' : 'info'">{{ codes.get(message.messageId)!.ads?.state === 'ok' ? t('creatorHub.spark.inAds') : sparkVideo(codes.get(message.messageId)!) }}</span>
                  <button v-if="isOwner() && codes.get(message.messageId)!.ads?.state !== 'ok'" type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(applying)" :title="t('creatorHub.spark.applyTip')" data-testid="creator-inbox-spark-apply" @click="applySpark(codes.get(message.messageId)!)"><Loader2 v-if="applying" :size="13" class="ci-spin" /><Zap v-else :size="13" />{{ codes.get(message.messageId)!.ads ? t('creatorHub.spark.applyAgain') : t('creatorHub.spark.apply') }}</button>
                  <small v-if="codes.get(message.messageId)!.ads?.state === 'failed'" class="ci-err">{{ creatorHubError(codes.get(message.messageId)!.ads?.error, t) }}</small>
                </template>
                <span v-else class="vg-muted">{{ t('creatorHub.spark.noVideo') }}</span>
              </span>
              <span v-if="message.state === 'unsure'" class="ci-state"><span class="km-tag warning">{{ t('creatorHub.inbox.stateUnsure') }}</span><button type="button" class="vg-link" :disabled="threadBusy || sending" data-testid="creator-inbox-check" @click="checkSent(message)">{{ t('creatorHub.inbox.check') }}</button></span>
              <span v-else-if="message.state === 'lost'" class="ci-state"><span class="km-tag danger">{{ t('creatorHub.inbox.stateLost') }}</span><button v-if="canRefill(message)" type="button" class="vg-link" :disabled="sending" data-testid="creator-inbox-refill" @click="refill(message)">{{ t('creatorHub.inbox.refill') }}</button></span>
            </div>
          </div>

          <div v-if="suggestion" class="ci-ai" data-testid="creator-inbox-suggestion">
            <div class="ci-ai__h"><Wand2 :size="14" />{{ t('creatorHub.inbox.aiTitle') }}<span v-if="!suggestion.sure" class="km-tag warning">{{ t('creatorHub.inbox.needYou') }}</span><button class="vg-icon-btn" :aria-label="t('creatorHub.actions.close')" @click="suggestion = null"><X :size="13" /></button></div>
            <small v-if="suggestion.asking">{{ t('creatorHub.inbox.asking') }}{{ suggestion.asking }}</small>
            <small v-if="suggestion.about">{{ t('creatorHub.inbox.about') }}{{ suggestion.about }}</small>
            <div class="ci-ai__out">{{ suggestion.text }}</div>
            <div class="ci-ai__mean">{{ t('creatorHub.inbox.means') }}{{ suggestion.zh }}</div>
            <div v-if="!draft.trim()" class="ci-ai__acts">
              <button v-need="['creators','spendPoints']" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="suggesting || sending" @click="suggest()"><Loader2 v-if="suggesting" :size="13" class="ci-spin" />{{ t('creatorHub.inbox.another') }}</button>
              <button class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="sending" data-testid="creator-inbox-use-suggestion" @click="useSuggestion">{{ t('creatorHub.inbox.useIt') }}</button>
              <button class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="sending" data-testid="creator-inbox-write" @click="writeMine()">{{ t('creatorHub.inbox.writeMine') }}</button>
              <button v-if="!writing" v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="sending || suggesting" data-testid="creator-inbox-send-suggestion" @click="sendSuggestion"><Loader2 v-if="sending" :size="13" class="ci-spin" /><Send v-else :size="13" />{{ sendText }}</button>
            </div>
          </div>
          <div v-else-if="autoNote" class="ci-note">{{ autoNote }}</div>

          <div v-if="!suggestion || writing || draft.trim()" class="ci-cmp">
            <textarea ref="editor" v-model="draft" class="ci-ed" rows="2" maxlength="1000" :placeholder="t('creatorHub.inbox.placeholder')" data-testid="creator-inbox-draft" @focus="writing = true" />
            <div v-if="preview && confirmSend" class="ci-pv"><Languages :size="13" /><span><b>{{ t('creatorHub.inbox.willSend', { lang: langName(preview.lang) }) }}</b>{{ preview.text }}</span></div>
            <div class="ci-ft">
              <button class="ci-qk" :disabled="suggesting" data-testid="creator-inbox-suggest" @click="suggest()"><Loader2 v-if="suggesting" :size="13" class="ci-spin" /><Sparkles v-else :size="13" />{{ suggesting ? t('creatorHub.inbox.suggesting') : t('creatorHub.inbox.suggest') }}</button>
              <span class="ci-ft__r">
                <span class="ci-lang"><PageQueue name="inbox-send"><Languages :size="13" />{{ t('creatorHub.inbox.zhTo', { lang: langName(preview?.lang || current.locale || 'vi') }) }}</PageQueue></span>
                <template v-if="confirmSend && preview">
                  <button class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="sending" @click="confirmSend = false">{{ t('creatorHub.inbox.edit') }}</button>
                  <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="sending" data-testid="creator-inbox-send" @click="send()"><Loader2 v-if="sending" :size="13" class="ci-spin" /><Send v-else :size="13" />{{ sendText }}</button>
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
            <span><b>@{{ current.handle }}</b><small>{{ [detail?.pool?.nickname || detail?.crm?.creatorNickname, followers != null ? t('creatorHub.inbox.fans', { n: formatCount(followers) }) : ''].filter(Boolean).join(' · ') }}</small></span>
          </div>
          <div class="ci-stats">
            <div v-for="item in stats" :key="item.key" :title="item.hint" :data-testid="`creator-inbox-stat-${item.key}`"><small>{{ item.label }}</small><b :class="{ 'is-none': !item.known }">{{ item.value }}</b></div>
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
          <template v-if="deal">
            <h5>{{ t('creatorHub.inbox.deal') }}</h5>
            <div class="ci-deal" data-testid="creator-inbox-deal">
              <img v-if="deal.thumb" class="co-thumb" :src="deal.thumb" alt="" referrerpolicy="no-referrer" />
              <span><b>{{ deal.title }}</b><small>{{ t('creatorHub.inbox.dealRate', { n: deal.commission }) }}<template v-if="deal.more"> · {{ t('creatorHub.inbox.dealMore', { n: deal.more }) }}</template></small></span>
            </div>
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
      :record-of="recordOf"
      @close="sampleDialog = null"
      @started="onSampleStarted"
    />
  </section>
</template>
