<script lang="ts">
/** 没发完的内容按「店铺 + 邀约或私信」记着，关掉、切走都在 */
const drafts = new Map<string, unknown>()
</script>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { vNeed } from '@/lib/teamNeed'
import { AlarmClock, ArrowRight, CalendarClock, CalendarDays, Check, ChevronDown, Languages, CircleCheck, CirclePause, Gauge, Gift, Info, MessageSquare, Package, Plus, RefreshCw, ScanSearch, Search, Send, SlidersHorizontal, Sparkles, Timer, Trash2, UserMinus, Users, X } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubMessageTemplate, CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import { DEFAULT_ADS_COMMISSION, DEFAULT_FOLLOW_DAYS, DEFAULT_FOLLOW_MESSAGES, FOLLOW_DAY_LIMITS, INVITE_MESSAGE_MAX, MESSAGE_MAX, OUTREACH_TASK_MAX, TRIAL_PASS, TRIAL_SIZE, estimateSeconds, fillMessage, messageProblem, regionOffset, windowState, type OutreachFollow, type OutreachKind, type OutreachWindow, type OutreachPlan, type OutreachProduct, type OutreachProductOption, type OutreachSettings, type OutreachSkip, type OutreachTaskRow } from '../../../../../shared/creatorOutreach'
import { FIT_LEVELS } from '../../../../../shared/creatorFit'
import { fillPraise, pitchLang, pitchLine, pitchText, praisedGoods, toggleLine, type PitchKind, type PitchReason } from '../../../../../shared/creatorPitch'
import { has } from '../../../lib/teamAccess'
import { breakEvenState, type ProductFact } from '../../../../../shared/productFacts'
import { creatorHubError, formatCount, formatDuration, formatMoney, formatPercent, rateTone, shopMoney } from './creatorHubFormat'
import ChOutreachSettings from './ChOutreachSettings.vue'

/**
 * 一次联系：右边一页看完谁、什么货、说什么，点一下就发；左边的名单还看得到。
 * 发邀约时，合作过的人平台不收邀约，自动改成私信介绍这款；提交后在后台排队慢慢发，关掉也会记住写到哪。
 */
const props = defineProps<{ kind: OutreachKind | null; shop: CreatorHubShop | null; rows: CreatorHubPoolRow[]; templates: CreatorHubMessageTemplate[]; /** 打开时预先填好的话（比如要授权码） */ preset?: string; /** 话里的 {video} 按人换成是哪条视频 */ videoNames?: Record<string, string> }>()
const emit = defineEmits<{ close: []; created: [tasks: OutreachTaskRow[]] }>()
const { t, locale } = useI18n()
const api = window.api.tiktokCreatorHub

const busy = ref(false)
const error = ref('')
const isInvite = computed(() => props.kind === 'invite')
const max = computed(() => (isInvite.value ? INVITE_MESSAGE_MAX : MESSAGE_MAX))

/* ---------- 商品 */
const products = ref<OutreachProduct[]>([])
const options = ref<OutreachProductOption[]>([])
const optionTotal = ref(0)
const productQuery = ref('')
const loadingProducts = ref(false)
/** 选商品的列表：选好了就收起来 */
const picking = ref(false)
/** 店长里预设的广告佣金，新加的商品先带上 */
const presetAds = ref(DEFAULT_ADS_COMMISSION)
const endDate = ref('')
const freeSample = ref(true)
const autoReview = ref(false)
let searchTimer: ReturnType<typeof setTimeout> | null = null
let productSeq = 0
let planSeq = 0

/* ---------- 内容 */
const templateId = ref('')
const message = ref('')
const variants = ref<string[]>([])
const picked = ref<Set<number>>(new Set())
const rewriting = ref(false)
const name = ref('')
const textarea = ref<HTMLTextAreaElement | null>(null)

/* ---------- 确认 */
const plan = ref<OutreachPlan | null>(null)
const settings = ref<OutreachSettings | null>(null)
const showSettings = ref(false)
/** 点了「去掉不太适合的」：只在这个弹窗里去掉，外面的勾选不动 */
const dropWeak = ref(false)
const people = computed(() => (dropWeak.value ? props.rows.filter((row) => row.fit?.level !== 'weak') : props.rows))
/** 发邀约时合作过的人：平台不收邀约，改发私信介绍这款 */
const oldPeople = computed(() => (isInvite.value ? people.value.filter((row) => row.collaborated && !row.blocked && !row.blockedByShop) : []))
const mainPeople = computed(() => { const olds = new Set(oldPeople.value); return people.value.filter((row) => !olds.has(row)) })
const oldMessage = ref('')
const oldPlan = ref<OutreachPlan | null>(null)
const sendOld = ref(true)
/** 两边都有人时，看哪一段话 */
const part = ref<'main' | 'old'>('main')
/** 前一个任务建好了、后一个没成：再点时只补没成的 */
let made: { main?: OutreachTaskRow; old?: OutreachTaskRow } = {}
const fitCounts = computed(() => FIT_LEVELS.map((level) => ({ level, count: people.value.filter((row) => row.fit?.level === level).length })))
const hasFit = computed(() => fitCounts.value.some((item) => item.count))
const weakCount = computed(() => fitCounts.value.find((item) => item.level === 'weak')?.count || 0)
async function removeWeak() {
  dropWeak.value = true
  await refreshPlan()
}
/** 人多时先试发一组，平台收了再发剩下的 */
const sendMode = ref<'trial' | 'all'>('trial')
const canTrial = computed(() => isInvite.value && (plan.value?.ready || 0) > TRIAL_SIZE)
const useTrial = computed(() => canTrial.value && sendMode.value === 'trial')
const trialRest = computed(() => Math.max(0, (plan.value?.ready || 0) - TRIAL_SIZE))
const moreSettings = ref(false)
const FIT_TONE = { strong: 'success', maybe: 'info', weak: 'neutral' } as const

/* ---------- 自动跟进 + 什么时候发（记住上次的选择） */
const SEND_KEY = 'creatorHub.outreachSendPrefs'
type SendPrefs = { follow: boolean; days: number[]; messages: string[]; aiFollow: boolean; scheduled: boolean; from: string; to: string; weekdays: boolean }
function readPrefs(): SendPrefs {
  const base: SendPrefs = { follow: false, days: [...DEFAULT_FOLLOW_DAYS], messages: [...DEFAULT_FOLLOW_MESSAGES], aiFollow: true, scheduled: false, from: '09:00', to: '21:00', weekdays: false }
  try { return { ...base, ...JSON.parse(localStorage.getItem(SEND_KEY) || '{}') } } catch { return base }
}
const prefs = ref<SendPrefs>(readPrefs())
watch(prefs, (value) => { try { localStorage.setItem(SEND_KEY, JSON.stringify(value)) } catch { /* storage unavailable */ } }, { deep: true })
const followTemplates = computed(() => [
  { id: 'follow-1', name: t('creatorHub.outreach.follow.default1'), body: DEFAULT_FOLLOW_MESSAGES[0] },
  { id: 'follow-2', name: t('creatorHub.outreach.follow.default2'), body: DEFAULT_FOLLOW_MESSAGES[1] },
  ...props.templates,
])
function pickFollowTemplate(round: number, id: string) {
  const template = followTemplates.value.find((item) => item.id === id)
  if (!template) return
  const messages = [...prefs.value.messages]
  messages[round] = template.body
  prefs.value = { ...prefs.value, messages }
}
const followProblem = computed(() => {
  if (!prefs.value.follow) return ''
  for (const text of prefs.value.messages.slice(0, 2)) {
    const issue = messageProblem(text, MESSAGE_MAX)
    if (issue && issue !== 'empty') return t(`creatorHub.outreach.errors.OUTREACH_MESSAGE_${issue.toUpperCase()}`)
  }
  return prefs.value.messages[0]?.trim() ? '' : t('creatorHub.outreach.errors.OUTREACH_MESSAGE_EMPTY')
})
const followMax = computed(() => (plan.value?.ready || 0) * prefs.value.messages.filter((item) => item.trim()).slice(0, 2).length)
const windowBad = computed(() => prefs.value.scheduled && (!prefs.value.from || !prefs.value.to || prefs.value.from === prefs.value.to))
function sendWindow(): OutreachWindow | undefined {
  return prefs.value.scheduled && !windowBad.value ? { from: prefs.value.from, to: prefs.value.to, weekdays: prefs.value.weekdays } : undefined
}
async function buildFollow(): Promise<OutreachFollow | undefined> {
  if (!isInvite.value || !prefs.value.follow) return undefined
  const messages = prefs.value.messages.slice(0, 2).map((item) => item.trim()).filter(Boolean)
  const days = prefs.value.days.slice(0, messages.length).map((item) => Math.min(FOLLOW_DAY_LIMITS[1], Math.max(FOLLOW_DAY_LIMITS[0], Math.round(Number(item) || 3))))
  let variants: string[][] | undefined
  if (prefs.value.aiFollow) {
    // AI 改写失败不挡发送，照原话发
    variants = await Promise.all(messages.map((text) => api.outreachRewrite({ text, kind: 'message', count: 5 }).catch(() => [] as string[])))
  }
  return { days, messages, variants }
}

function dateInput(ts: number) {
  const date = new Date(ts)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
const minDate = dateInput(Date.now() + 86_400_000)

/* ---------- 告诉达人为什么要接 */
const reasons = ref<PitchReason[]>(['sold', 'sample', 'praise'])
const facts = ref<Record<string, Partial<ProductFact>>>({})
const factOf = (id?: string) => {
  const fact = facts.value[id || '']
  const listed = options.value.find((item) => item.productId === id)
  return { ...fact, stock: fact?.stock ?? listed?.stock, sold28: fact?.sold28 ?? listed?.sold }
}
const mainFact = computed(() => factOf(products.value[0]?.productId))
function breakEvenText(id: string) {
  const state = breakEvenState(facts.value[id] as ProductFact)
  return state === 'orders' ? t('creatorHub.reach.breakEven', { n: formatCount(facts.value[id]!.breakEvenOrders!) }) : t(`creatorHub.reach.back.${state}`)
}
const lang = computed(() => pitchLang(props.shop?.region))
const mainPitch = computed<PitchKind>(() => (isInvite.value ? 'invite' : people.value.length && people.value.every((row) => row.collaborated) ? 'old' : 'message'))
const composed = (kind: PitchKind, zh = false) => pitchText({ kind, lang: zh ? 'zh' : lang.value, reasons: reasons.value, sold: mainFact.value.sold28 })
/** 上次软件拼的那段：没改过就跟着商品和勾选重拼，改过的只动对应那句 */
const auto = { main: '', old: '' }
function recompose() {
  const main = composed(mainPitch.value)
  if (!props.preset && message.value === auto.main) message.value = main
  auto.main = main
  const old = composed('old')
  if (oldMessage.value === auto.old) oldMessage.value = old
  auto.old = old
}
/** 列表里没带的（中位播放、履约率、最近卖什么），发送计划会补上 */
const known = computed(() => ({ ...plan.value?.known, ...oldPlan.value?.known }))
const goodsFor = (row?: CreatorHubPoolRow) => praisedGoods(row?.topVideos) || (row ? known.value[row.creatorId]?.goods : undefined)
const rateOf = (row: CreatorHubPoolRow) => row.platformFulfillmentRate ?? known.value[row.creatorId]?.rate
const viewsOf = (row: CreatorHubPoolRow) => row.medianViews || known.value[row.creatorId]?.medianViews
const canSay = (reason: PitchReason) => {
  if (reason === 'sold') return Boolean(pitchLine('sold', lang.value, mainFact.value.sold28))
  if (reason === 'praise') return (!isInvite.value || oldPeople.value.length > 0) && people.value.some(goodsFor)
  return true
}
function toggleReason(reason: PitchReason) {
  const on = !reasons.value.includes(reason)
  reasons.value = on ? [...reasons.value, reason] : reasons.value.filter((item) => item !== reason)
  if (reason === 'sample') freeSample.value = on
  const line = pitchLine(reason, lang.value, mainFact.value.sold28)
  recompose()
  if (!props.preset && message.value !== auto.main && !(reason === 'praise' && isInvite.value)) message.value = toggleLine(message.value, line, on)
  if (oldMessage.value !== auto.old) oldMessage.value = toggleLine(oldMessage.value, line, on)
}
watch(freeSample, (on) => { if (isInvite.value && reasons.value.includes('sample') !== on) toggleReason('sample') })
watch([() => mainFact.value.sold28, mainPitch], recompose)
async function loadFacts() {
  const ids = products.value.map((item) => item.productId).filter((id) => !facts.value[id])
  if (!props.shop || !ids.length) return
  const shopId = props.shop.id
  try {
    const value = await api.outreachProductFacts({ shopId, productIds: ids })
    if (props.shop?.id === shopId) facts.value = { ...facts.value, ...value }
  } catch { /* 读不到就只显示列表里有的 */ }
}
watch(() => products.value.map((item) => item.productId).join(), () => void loadFacts())

/* ---------- 关掉也记住 */
type Draft = { products: OutreachProduct[]; endDate: string; freeSample: boolean; autoReview: boolean; name: string; message: string; oldMessage: string; auto: { main: string; old: string }; reasons: PitchReason[]; variants: string[]; picked: number[]; templateId: string }
let draftKey = ''
function keepDraft() {
  if (!draftKey) return
  const value: Draft = { products: products.value, endDate: endDate.value, freeSample: freeSample.value, autoReview: autoReview.value, name: name.value, message: message.value, oldMessage: oldMessage.value, auto: { ...auto }, reasons: reasons.value, variants: variants.value, picked: [...picked.value], templateId: templateId.value }
  drafts.set(draftKey, JSON.parse(JSON.stringify(value)))
}

watch(() => props.kind, async (kind) => {
  if (!kind || !props.shop) { planSeq += 1; productSeq += 1; draftKey = ''; return }
  error.value = ''
  plan.value = null
  oldPlan.value = null
  made = {}
  part.value = 'main'
  sendOld.value = true
  showSettings.value = false
  dropWeak.value = false
  sendMode.value = 'trial'
  moreSettings.value = false
  picking.value = false
  productQuery.value = ''
  chinese.value = null
  facts.value = {}
  // 要授权码这种预先填好的话，每次都是新的
  draftKey = props.preset ? '' : `${props.shop.id}:${kind}`
  const saved = drafts.get(draftKey) as Draft | undefined
  reasons.value = saved?.reasons || ['sold', 'sample', 'praise']
  endDate.value = saved && saved.endDate >= minDate ? saved.endDate : dateInput(Date.now() + 30 * 86_400_000)
  freeSample.value = saved?.freeSample ?? true
  autoReview.value = saved?.autoReview ?? false
  name.value = saved?.name || `KLIPMILL ${dateInput(Date.now()).slice(5)}`
  variants.value = saved?.variants || []
  picked.value = new Set(saved?.picked || [])
  templateId.value = saved?.templateId || (props.preset ? '' : 'auto')
  products.value = saved?.products || []
  if (saved) Object.assign(auto, saved.auto)
  else { auto.main = composed(mainPitch.value); auto.old = composed('old') }
  message.value = props.preset || saved?.message || auto.main
  oldMessage.value = saved?.oldMessage || auto.old
  void loadSettings()
  void refreshPlan()
  if (!props.preset) { await loadProducts(true); void loadFacts() }
}, { immediate: true })

const templateOptions = computed(() => (props.preset ? props.templates : [{ id: 'auto', name: t('creatorHub.reach.autoTemplate'), body: '' }, ...props.templates]))

async function loadSettings() {
  try { settings.value = await api.outreachSettings() } catch { /* 用默认 */ }
}
async function loadProducts(first = false) {
  if (!props.shop) return
  const mine = ++productSeq
  loadingProducts.value = true
  try {
    const result = await api.outreachProducts({ shopId: props.shop.id, q: productQuery.value.trim() || undefined })
    if (mine !== productSeq) return
    options.value = result.rows
    optionTotal.value = result.total
    presetAds.value = result.adsCommission ?? DEFAULT_ADS_COMMISSION
    if (first && !products.value.length) products.value = result.last.slice(0, isInvite.value ? 50 : 1).map((item) => ({ ...item, adsCommission: item.adsCommission ?? presetAds.value }))
    // 这家店还没选过商品：直接把列表打开
    if (first && isInvite.value && !products.value.length) picking.value = true
  } catch (err) { if (mine === productSeq) error.value = creatorHubError(err, t) } finally { if (mine === productSeq) loadingProducts.value = false }
}
watch(productQuery, () => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => void loadProducts(), 300)
})

const pickedIds = computed(() => new Set(products.value.map((item) => item.productId)))
const maxProducts = computed(() => (isInvite.value ? 50 : 1))
function addProduct(option: OutreachProductOption) {
  if (pickedIds.value.has(option.productId) || products.value.length >= maxProducts.value) return
  const commission = products.value[products.value.length - 1]?.commission ?? 10
  products.value = [...products.value, { productId: option.productId, title: option.title, thumb: option.thumb, price: option.price, currency: option.currency, commission, adsCommission: presetAds.value }]
}
/** 换一款：第一款换成这个，佣金照旧 */
function swapProduct(option: OutreachProductOption) {
  const old = products.value[0]
  products.value = products.value.filter((item) => item.productId !== option.productId).slice(1)
  addProduct(option)
  const added = products.value.pop()
  if (added) products.value = [{ ...added, commission: old?.commission ?? added.commission, adsCommission: old?.adsCommission ?? added.adsCommission }, ...products.value]
  picking.value = false
}
function removeProduct(id: string) {
  products.value = products.value.filter((item) => item.productId !== id)
}
function setCommission(id: string, key: 'commission' | 'adsCommission', value: string) {
  const number = Number(value)
  products.value = products.value.map((item) => (item.productId === id && Number.isFinite(number) ? { ...item, [key]: number } : item))
}
const badPercent = (value: number | undefined) => !(Number(value) >= 1 && Number(value) <= 80)
const badCommission = computed(() => products.value.some((item) => badPercent(item.commission) || badPercent(item.adsCommission)))

function pickTemplate(id: string) {
  templateId.value = id
  const template = templateOptions.value.find((item) => item.id === id)
  if (template) message.value = id === 'auto' ? auto.main : template.body
  variants.value = []
  picked.value = new Set()
}
async function insertVar(key: string) {
  const el = textarea.value
  const token = `{${key}}`
  if (!el) { message.value += token; return }
  const start = el.selectionStart ?? message.value.length
  const end = el.selectionEnd ?? start
  message.value = `${message.value.slice(0, start)}${token}${message.value.slice(end)}`
  await nextTick()
  el.focus()
  el.setSelectionRange(start + token.length, start + token.length)
}
const VARS = computed(() => (isInvite.value ? ['shop', 'product', 'commission'] : products.value.length ? ['name', 'handle', 'shop', 'product', 'commission'] : ['name', 'handle', 'shop']))

const sample = computed(() => mainPeople.value[0] || people.value[0])
/** 每个人的话里写清楚是哪条视频、夸的是哪类货 */
const withVideo = (text: string, row?: CreatorHubPoolRow) => fillPraise(text.replace(/\{video\}/g, () => props.videoNames?.[row?.creatorId || ''] || ''), lang.value, goodsFor(row))
const personal = (text: string) => text.includes('{video}') || text.includes('{goods}')
/** 每个人的话不一样时，一个个写好 */
function textsFor(rows: CreatorHubPoolRow[], all: string[]) {
  if (!all.some(personal)) return undefined
  return Object.fromEntries(rows.map((row, index) => [row.creatorId, withVideo(all[index % all.length]!, row)]))
}
/** 任务上记的那段话：按人变的那句不留占位 */
const plainText = (text: string) => fillPraise(text, lang.value, undefined)
const showOld = computed(() => oldPeople.value.length > 0 && (part.value === 'old' || !mainPeople.value.length))
const activeText = computed({ get: () => (showOld.value ? oldMessage.value : message.value), set: (value: string) => { if (showOld.value) oldMessage.value = value; else message.value = value } })
const activeSample = computed(() => (showOld.value ? oldPeople.value[0] : sample.value))
const filled = (text: string, row?: CreatorHubPoolRow, group = isInvite.value && !showOld.value) => fillMessage(withVideo(text, row), {
  name: group ? undefined : row?.nickname || row?.handle,
  handle: group ? undefined : row?.handle,
  shop: props.shop?.name,
  product: products.value[0]?.title,
  commission: products.value[0]?.commission,
})
const preview = computed(() => filled(activeText.value, activeSample.value))
/** 没改过的话直接给中文意思；改过的点一下再译 */
const isZh = computed(() => locale.value.startsWith('zh'))
const chinese = ref<{ of: string; text: string } | null>(null)
const translating = ref(false)
const ownMeaning = computed(() => {
  const kind = showOld.value ? 'old' : mainPitch.value
  if (activeText.value !== (showOld.value ? auto.old : auto.main)) return ''
  const row = activeSample.value
  return fillMessage(fillPraise(composed(kind, true), 'zh', goodsFor(row)), { name: kind === 'invite' ? undefined : row?.nickname || row?.handle, shop: props.shop?.name, product: products.value[0]?.title, commission: products.value[0]?.commission })
})
const meaning = computed(() => ownMeaning.value || (chinese.value?.of === preview.value ? chinese.value.text : ''))
async function translate() {
  const text = preview.value
  if (!text || translating.value) return
  translating.value = true
  try { chinese.value = { of: text, text: await api.outreachChinese({ text }) } } catch (err) { error.value = creatorHubError(err, t) } finally { translating.value = false }
}
const oldProblem = computed(() => (willOld.value ? messageProblem(oldMessage.value, MESSAGE_MAX) : undefined))
/** 要发给老达人的有几位 */
const willOld = computed(() => sendOld.value && oldPeople.value.length > 0)
const activeProblem = computed(() => (showOld.value ? messageProblem(oldMessage.value, MESSAGE_MAX) : problem.value))
const activeMax = computed(() => (showOld.value ? MESSAGE_MAX : max.value))
const problem = computed(() => (mainPeople.value.length ? messageProblem(message.value, max.value) : undefined))
/** 跟进话术填好变量后的样子（用第一个达人的名字） */
const followPreview = (round: number) => fillMessage(prefs.value.messages[round] || '', {
  name: sample.value?.nickname || sample.value?.handle,
  handle: sample.value?.handle,
  shop: props.shop?.name,
  product: products.value[0]?.title,
  commission: products.value[0]?.commission,
})
const chosenVariants = computed(() => variants.value.filter((_, index) => picked.value.has(index)))

async function rewrite() {
  if (!message.value.trim() || rewriting.value) return
  rewriting.value = true
  error.value = ''
  try {
    variants.value = await api.outreachRewrite({ text: message.value, kind: props.kind || 'invite', count: 5 })
    picked.value = new Set(variants.value.map((_, index) => index))
  } catch (err) { error.value = creatorHubError(err, t) } finally { rewriting.value = false }
}
function toggleVariant(index: number) {
  const next = new Set(picked.value)
  if (next.has(index)) next.delete(index)
  else next.add(index)
  picked.value = next
}

/* ---------- 能不能发 */
const productsOk = computed(() => (isInvite.value ? products.value.length > 0 && Boolean(endDate.value) && endDate.value >= minDate : true) && !(products.value.length && badCommission.value))
/** 话里写了商品、佣金却没选商品：发出去是半句话 */
const needProduct = computed(() => !products.value.length && !props.preset && [mainPeople.value.length ? message.value : '', willOld.value ? oldMessage.value : ''].some((text) => /\{(product|commission)\}/.test(text)))
const canStart = computed(() => !followProblem.value && !windowBad.value && productsOk.value && !needProduct.value && !problem.value && !oldProblem.value)
const readyMain = computed(() => (mainPeople.value.length ? plan.value?.ready || 0 : 0))
const readyOld = computed(() => (willOld.value ? oldPlan.value?.ready || 0 : 0))
const readyAll = computed(() => readyMain.value + readyOld.value)
const loadingPlan = computed(() => Boolean((mainPeople.value.length && !plan.value) || (oldPeople.value.length && !oldPlan.value)))
function creators() {
  // 试发先挑最适合的：同一档里保持原来的先后
  const rank = (row: CreatorHubPoolRow) => (row.fit ? FIT_LEVELS.indexOf(row.fit.level) : FIT_LEVELS.length)
  const list = useTrial.value && hasFit.value ? [...mainPeople.value].sort((a, b) => rank(a) - rank(b)) : mainPeople.value
  return toCreators(list)
}
function toCreators(list: CreatorHubPoolRow[]) {
  return list.map((row) => ({ fit: row.fit?.level, creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar, invitedIn90d: row.invitedIn90d, collaborated: row.collaborated, blocked: row.blocked || row.blockedByShop }))
}
/** 先按本机记录出计划，马上能点；平台额度要联网读（5 分钟内用缓存），回来再按它更新一次 */
async function refreshPlan() {
  if (!props.shop || !props.kind) return
  const mine = ++planSeq
  const shopId = props.shop.id
  const kind = props.kind
  const read = async () => {
    const [main, old] = await Promise.all([
      mainPeople.value.length ? api.outreachPlan({ shopId, kind, creators: creators(), spread: true }) : null,
      oldPeople.value.length ? api.outreachPlan({ shopId, kind: 'message', creators: toCreators(oldPeople.value), spread: true }) : null,
    ])
    if (mine === planSeq) { plan.value = main; oldPlan.value = old }
  }
  try {
    await read()
    void api.platformQuota({ shopId }).then(() => (mine === planSeq ? read() : undefined)).catch(() => undefined)
  } catch (err) { if (mine === planSeq) error.value = creatorHubError(err, t) }
}
/** 每个人怎么联系；跳过的写原因 */
const skips = computed(() => new Map([...(plan.value?.skippedWho || []), ...(oldPlan.value?.skippedWho || [])].map((item) => [item.creatorId, item.skip])))
const SHOWN = 100
const oldIds = computed(() => new Set(oldPeople.value.map((row) => row.creatorId)))
function wayOf(row: CreatorHubPoolRow) {
  const skip = skips.value.get(row.creatorId)
  if (skip) return { tone: 'is-off', text: t('creatorHub.reach.way.skip', { why: t(`creatorHub.outreach.skip.${skip}`) }) }
  if (oldIds.value.has(row.creatorId)) return sendOld.value ? { tone: 'is-old', text: t('creatorHub.reach.way.old') } : { tone: 'is-off', text: t('creatorHub.reach.way.oldOff') }
  return { tone: '', text: t(`creatorHub.reach.way.${isInvite.value ? 'invite' : 'message'}`) }
}
/** 今天还剩多少名额、这些人哪天发完 */
const leftText = computed(() => [
  plan.value && mainPeople.value.length ? t(`creatorHub.reach.left.${isInvite.value ? 'invite' : 'message'}`, { n: formatCount(plan.value.leftToday) }) : '',
  oldPlan.value && willOld.value ? t('creatorHub.reach.left.message', { n: formatCount(oldPlan.value.leftToday) }) : '',
  readyAll.value && !spread.value && !(willOld.value && oldPlan.value && oldPlan.value.today < oldPlan.value.ready) && !prefs.value.scheduled ? t('creatorHub.reach.left.today', { n: formatCount(readyAll.value) }) : '',
].filter(Boolean).join(isZh.value ? '，' : ' · '))
async function onSettingsSaved(value: OutreachSettings) {
  settings.value = value
  showSettings.value = false
  await refreshPlan()
}

const skipEntries = computed(() => [...new Set([...Object.keys(plan.value?.skipped || {}), ...Object.keys(oldPlan.value?.skipped || {})])].map((reason) => [reason, (plan.value?.skipped[reason as OutreachSkip] || 0) + (oldPlan.value?.skipped[reason as OutreachSkip] || 0)] as const).filter(([reason, count]) => count && reason !== 'taskMax') as Array<[OutreachSkip, number]>)
/** 超过一个任务的人数上限：不算「跳过」，单独说一句 */
const overMax = computed(() => plan.value?.skipped.taskMax || 0)
const skippedTotal = computed(() => skipEntries.value.reduce((sum, [, count]) => sum + count, 0))
const groupNames = computed(() => {
  const count = isInvite.value ? plan.value?.groups || 0 : 0
  const marks = '①②③④⑤⑥⑦⑧⑨⑩'
  return count <= 1 ? (count ? [name.value] : []) : Array.from({ length: Math.min(count, 10) }, (_, index) => `${name.value} ${marks[index] || index + 1}`)
})
/** 平台额度那一行：邀约看近 24 小时还能建几个，私信看本周还能私信几位新达人 */
const quotaText = computed(() => {
  const quota = plan.value?.platform
  if (!quota) return ''
  if (isInvite.value) {
    if (!quota.invite.canInvite) return t('creatorHub.outreach.quota.inviteBlocked')
    if (quota.invite.groupsLeft < 0) return t('creatorHub.outreach.quota.inviteUnlimited')
    return t('creatorHub.outreach.quota.invite', { left: quota.invite.groupsLeft, limit: quota.invite.groupsLimit, batch: settings.value?.inviteBatch || 10, people: quota.invite.groupsLeft * (settings.value?.inviteBatch || 10) })
  }
  const base = quota.message.unlimited ? t('creatorHub.outreach.quota.messageUnlimited') : t('creatorHub.outreach.quota.message', { left: quota.message.left, max: quota.message.max })
  return quota.message.followerCap ? `${base}${t('creatorHub.outreach.quota.followerCap', { n: formatCount(quota.message.followerCap) })}` : base
})
const quotaTight = computed(() => {
  const quota = plan.value?.platform
  if (!quota) return false
  return isInvite.value ? !quota.invite.canInvite || (!spread.value && quota.invite.groupsLeft >= 0 && quota.invite.groupsLeft < (plan.value?.groups || 0)) : !quota.message.unlimited && quota.message.left < (plan.value?.ready || 0)
})
/** 今天发不完、要分几天发：今天几人、哪天开始、大约哪天发完（都按店铺当地日期） */
const spread = computed(() => {
  const value = plan.value
  if (!value || !(value.today < value.ready)) return null
  const DAY = 86_400_000
  const hours = regionOffset(props.shop?.region)
  const now = Date.now()
  const dayOf = (at: number) => Math.floor((at + hours * 3_600_000) / DAY)
  const window = sendWindow()
  const offDay = (day: number) => Boolean(window?.weekdays) && [0, 6].includes(new Date(day * DAY).getUTCDay())
  const today = dayOf(now)
  const first = dayOf(windowState(window, now, hours).nextAt ?? now)
  let start = value.today ? first : Math.max(first, today + 1)
  while (offDay(start)) start += 1
  let end = start
  for (let left = value.laterDays - (value.today ? 0 : 1); left > 0;) {
    end += 1
    if (!offDay(end)) left -= 1
  }
  return { today: value.today && start === today ? value.today : 0, start, end }
})
const dayText = (day: number) => new Intl.DateTimeFormat(locale.value, { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(day * 86_400_000))
const spreadText = computed(() => {
  const value = plan.value
  const days = spread.value
  if (!value || !days) return ''
  if (!days.today) return t('creatorHub.outreach.invite.spreadFrom', { start: dayText(days.start), perDay: value.perDay, date: dayText(days.end) })
  return t('creatorHub.outreach.invite.spread', { today: days.today, rest: value.ready - days.today, perDay: value.perDay, date: dayText(days.end) })
})
const paceText = computed(() => {
  const s = settings.value
  if (!s || !plan.value) return ''
  // 要分几天发的，几分钟这种预计时间会误导，只说节奏
  if (spread.value) return isInvite.value ? t('creatorHub.outreach.invite.paceShort', { batch: s.inviteBatch, gap: s.inviteGapSeconds }) : t('creatorHub.outreach.message.paceShort', { gap: s.messageGapSeconds })
  const time = formatDuration(plan.value.seconds, t)
  return isInvite.value
    ? t('creatorHub.outreach.invite.pace', { batch: s.inviteBatch, gap: s.inviteGapSeconds, left: plan.value.leftToday, time })
    : t('creatorHub.outreach.message.pace', { gap: s.messageGapSeconds, left: plan.value.leftToday, time })
})

/** 试发那条时间线：剩下的人大约多久发完 */
const restTime = computed(() => {
  if (!plan.value || !settings.value) return ''
  return spread.value ? t('creatorHub.outreach.trial.days', { n: Math.max(1, spread.value.end - spread.value.start + 1) }) : formatDuration(estimateSeconds('invite', trialRest.value, settings.value), t)
})
const trialSteps = computed(() => [
  { key: 'send', icon: Send, tone: 'info', title: t('creatorHub.outreach.trial.stepSend', { n: TRIAL_SIZE }), desc: t(`creatorHub.outreach.trial.${hasFit.value ? 'stepSendBest' : 'stepSendFirst'}`, { n: TRIAL_SIZE }), time: settings.value ? formatDuration(estimateSeconds('invite', TRIAL_SIZE, settings.value), t) : '' },
  { key: 'check', icon: ScanSearch, tone: 'info', title: t('creatorHub.outreach.trial.stepCheck'), desc: t('creatorHub.outreach.trial.stepCheckDesc', { n: TRIAL_SIZE }), time: t('creatorHub.outreach.duration.minutes', { n: 1 }) },
  { key: 'rest', icon: CircleCheck, tone: 'success', title: t('creatorHub.outreach.trial.stepRest', { pass: TRIAL_PASS, rest: formatCount(trialRest.value) }), desc: spreadText.value || paceText.value, time: restTime.value },
  { key: 'stop', icon: CirclePause, tone: 'warning', title: t('creatorHub.outreach.trial.stepStop', { pass: TRIAL_PASS }), desc: t('creatorHub.outreach.trial.stepStopDesc'), time: t('creatorHub.outreach.trial.waitYou') },
])
/** 人多时把跟进、定时、节奏收起来；填错了要让人看得到 */
const moreOpen = computed(() => moreSettings.value || Boolean(followProblem.value) || windowBad.value)
const moreSummary = computed(() => [
  t(`creatorHub.outreach.trial.${prefs.value.follow ? 'followOn' : 'followOff'}`),
  prefs.value.scheduled ? `${t('creatorHub.outreach.window.daily')} ${prefs.value.from}–${prefs.value.to}` : t('creatorHub.outreach.window.now'),
].join(' · '))

async function start() {
  if (!props.shop || !props.kind || busy.value || !canStart.value || !readyAll.value) return
  busy.value = true
  error.value = ''
  try {
    const shopId = props.shop.id
    const endAt = new Date(`${endDate.value}T23:59:59`).getTime()
    // 界面里的商品是响应式对象，直接传给主进程会报「could not be cloned」，先转成普通数据
    const create = (input: Parameters<typeof api.outreachCreate>[0]) => api.outreachCreate(JSON.parse(JSON.stringify(input)))
    if (readyMain.value && !made.main) {
      const follow = await buildFollow()
      const list = creators()
      const byId = new Map(mainPeople.value.map((row) => [row.creatorId, row]))
      made.main = await create({
        shopId,
        kind: props.kind,
        creators: list,
        spread: true,
        trial: useTrial.value || undefined,
        name: name.value,
        message: plainText(message.value),
        variants: chosenVariants.value.map(plainText),
        texts: isInvite.value ? undefined : textsFor(list.map((item) => byId.get(item.creatorId)!), [message.value, ...chosenVariants.value]),
        products: isInvite.value ? products.value : products.value.slice(0, 1),
        endAt: isInvite.value ? endAt : undefined,
        freeSample: isInvite.value ? freeSample.value : undefined,
        sampleAutoReview: isInvite.value && freeSample.value ? autoReview.value : undefined,
        follow,
        window: sendWindow(),
      })
    }
    if (readyOld.value && !made.old) {
      made.old = await create({ shopId, kind: 'message', creators: toCreators(oldPeople.value), spread: true, name: name.value, message: plainText(oldMessage.value), texts: textsFor(oldPeople.value, [oldMessage.value]), products: products.value.slice(0, 1), window: sendWindow() })
    }
    drafts.delete(draftKey)
    draftKey = ''
    emit('created', [made.main, made.old].filter(Boolean) as OutreachTaskRow[])
  } catch (err) { error.value = creatorHubError(err, t) } finally { busy.value = false }
}
function close() {
  keepDraft()
  emit('close')
}
function priceText(option: { price?: number; currency?: string }) {
  return option.price != null ? formatMoney(option.price, option.currency || shopMoney(props.shop ? [props.shop] : [], props.shop?.id)) : ''
}

const { dialogEl, requestClose } = useChDialog({ close, busy: () => busy.value })
</script>

<template>
  <Teleport to="body">
    <div v-if="kind && shop" class="vg-scope ch-side cc-side">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog ch-detail cc-dlg" role="dialog" :aria-label="t('creatorHub.reach.title', { n: formatCount(people.length) })" :data-testid="`creator-outreach-${kind}-dialog`">
        <div class="vg-dialog__head">
          <div class="cc-head"><h2>{{ t('creatorHub.reach.title', { n: formatCount(people.length) }) }}</h2><span class="vg-muted vg-ellipsis">{{ shop.name }} · {{ t('creatorHub.reach.keep') }}</span></div>
          <button class="vg-icon-btn" :disabled="busy" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>

        <div class="vg-dialog__body cc-body">
          <!-- 谁 -->
          <section class="cc-people" data-testid="creator-contact-people">
            <div class="cc-row cc-row--head"><span>{{ t('creatorHub.reach.col.who') }}</span><span class="num">{{ t('creatorHub.find.rate.col') }}</span><span class="num">{{ t('creatorHub.reach.col.views') }}</span><span>{{ t('creatorHub.reach.col.way') }}</span></div>
            <div class="cc-rows">
              <div v-for="row in people.slice(0, SHOWN)" :key="row.id" class="cc-row">
                <b class="vg-ellipsis" :title="`@${row.handle}`">{{ row.nickname || row.handle }}</b>
                <span class="num"><b v-if="rateOf(row) != null" class="cc-rate" :class="`is-${rateTone(rateOf(row))}`">{{ formatPercent(rateOf(row)!, 0) }}</b><span v-else class="vg-muted">{{ t('creatorHub.find.rate.unknown') }}</span></span>
                <span class="num vg-num">{{ viewsOf(row) ? formatCount(viewsOf(row)!) : '–' }}</span>
                <span class="cc-way vg-ellipsis" :class="wayOf(row).tone" :title="wayOf(row).text">{{ wayOf(row).text }}</span>
              </div>
            </div>
            <div v-if="people.length > SHOWN" class="cc-foot vg-muted">{{ t('creatorHub.reach.rest', { n: formatCount(people.length - SHOWN) }) }}</div>
          </section>
          <div v-if="hasFit || oldPeople.length || skippedTotal" class="cc-sum">
            <span v-if="hasFit" class="co-fit" data-testid="creator-outreach-fit">
              <span v-for="item in fitCounts" :key="item.level"><i class="km-tag" :class="FIT_TONE[item.level]">{{ t(`creatorHub.outreach.fit.${item.level}`) }}</i><b>{{ formatCount(item.count) }}</b></span>
              <button v-if="weakCount && weakCount < people.length" type="button" class="vg-btn vg-btn--sm" data-testid="creator-outreach-drop-weak" :disabled="busy" @click="removeWeak">{{ t('creatorHub.outreach.trial.dropWeak', { n: formatCount(weakCount) }) }}</button>
            </span>
            <button v-if="oldPeople.length" type="button" class="cc-check" role="checkbox" :aria-checked="sendOld" data-testid="creator-contact-old" @click="sendOld = !sendOld"><i class="cc-box" :class="{ 'is-on': sendOld }"><Check v-if="sendOld" :size="11" /></i>{{ t('creatorHub.reach.oldToo', { n: formatCount(oldPeople.length) }) }}</button>
            <span v-if="skipEntries.length" class="cc-skips"><UserMinus :size="13" /><template v-for="([reason, count], index) in skipEntries" :key="reason"><template v-if="index"> · </template>{{ t(`creatorHub.outreach.skip.${reason}`) }} {{ formatCount(count) }}</template></span>
          </div>
          <div v-if="overMax" class="co-pace is-warn" data-testid="creator-outreach-task-max"><Users :size="15" /><span>{{ t('creatorHub.outreach.invite.taskMax', { max: OUTREACH_TASK_MAX, count: overMax }) }}</span></div>

          <!-- 什么货 -->
          <section v-if="!preset" class="cc-goods">
            <div v-for="(item, index) in products" :key="item.productId" class="cc-good" :class="{ 'is-small': index > 0 }">
              <img v-if="item.thumb" class="co-thumb" :src="item.thumb" alt="" referrerpolicy="no-referrer" />
              <span v-else class="co-thumb cc-nothumb"><Package :size="16" /></span>
              <div class="cc-good__main">
                <b class="vg-ellipsis" :title="item.title">{{ item.title || item.productId }}</b>
                <small>
                  <span v-if="priceText(item)">{{ priceText(item) }}</span>
                  <span v-if="factOf(item.productId).stock != null">{{ t('creatorHub.reach.stock', { n: formatCount(factOf(item.productId).stock) }) }}</span>
                  <span v-if="factOf(item.productId).sold28 != null">{{ t('creatorHub.reach.sold', { n: formatCount(factOf(item.productId).sold28) }) }}</span>
                  <span v-if="factOf(item.productId).creators30">{{ t('creatorHub.reach.creators', { n: formatCount(factOf(item.productId).creators30) }) }}</span>
                  <span v-if="factOf(item.productId).sampleCost != null">{{ t('creatorHub.reach.sampleCost', { money: formatMoney(factOf(item.productId).sampleCost!, factOf(item.productId).currency || shopMoney([shop], shop.id)) }) }}</span>
                  <span v-if="facts[item.productId] && has('seeProfit')">{{ breakEvenText(item.productId) }}</span>
                </small>
                <div class="cc-good__pct">
                  <label class="co-commission" :class="{ 'vg-input--error': badPercent(item.commission) }"><em>{{ t('creatorHub.outreach.invite.commission') }}</em><input type="number" min="1" max="80" step="0.5" :value="item.commission" :aria-label="t('creatorHub.outreach.invite.commission')" @input="setCommission(item.productId, 'commission', ($event.target as HTMLInputElement).value)" /><span>%</span></label>
                  <label v-if="isInvite" class="co-commission" :class="{ 'vg-input--error': badPercent(item.adsCommission) }"><em>{{ t('creatorHub.outreach.invite.adsCommission') }}</em><input type="number" min="1" max="80" step="0.5" :value="item.adsCommission" :aria-label="t('creatorHub.outreach.invite.adsCommission')" data-testid="creator-invite-ads-commission" @input="setCommission(item.productId, 'adsCommission', ($event.target as HTMLInputElement).value)" /><span>%</span></label>
                </div>
              </div>
              <button v-if="index === 0" type="button" class="vg-btn vg-btn--sm" data-testid="creator-contact-swap" :aria-expanded="picking" @click="picking = !picking">{{ t(isInvite ? 'creatorHub.reach.change' : 'creatorHub.reach.changeOne') }}</button>
              <button type="button" class="vg-icon-btn" :title="t('creatorHub.outreach.invite.remove')" :aria-label="t('creatorHub.outreach.invite.remove')" @click="removeProduct(item.productId)"><Trash2 :size="14" /></button>
            </div>
            <button v-if="!products.length" type="button" class="vg-btn cc-pickbtn" data-testid="creator-contact-pick" @click="picking = !picking"><Package :size="14" />{{ t('creatorHub.reach.pick') }}</button>
            <div v-if="picking" class="co-picker" data-testid="creator-contact-picker">
              <div class="co-picker__head">
                <label class="vg-search" style="flex: 1"><Search :size="15" /><input v-model="productQuery" class="vg-input" :placeholder="t('creatorHub.outreach.invite.searchProduct')" /></label>
                <RefreshCw v-if="loadingProducts" :size="14" class="vg-spin vg-muted" />
                <span v-if="isInvite" class="vg-muted">{{ t('creatorHub.outreach.invite.picked', { count: products.length }) }}</span>
              </div>
              <div class="co-picker__list">
                <div v-if="!options.length && !loadingProducts" class="co-picker__item vg-muted">{{ t('creatorHub.outreach.invite.noProducts') }}</div>
                <div v-for="option in options" :key="option.productId" class="co-picker__item">
                  <img v-if="option.thumb" class="co-thumb" :src="option.thumb" alt="" referrerpolicy="no-referrer" />
                  <span v-else class="co-thumb" />
                  <span class="vg-list__main"><span class="vg-list__title vg-ellipsis">{{ option.title }}</span><span class="vg-list__sub">{{ [priceText(option), option.sold != null ? t('creatorHub.reach.sold', { n: formatCount(option.sold) }) : '', t('creatorHub.reach.stock', { n: formatCount(option.stock) })].filter(Boolean).join(' · ') }}</span></span>
                  <button v-if="pickedIds.has(option.productId)" class="vg-btn vg-btn--xs vg-btn--ghost" disabled><Check :size="12" />{{ t('creatorHub.outreach.invite.added') }}</button>
                  <template v-else>
                    <button v-if="products.length" class="vg-btn vg-btn--xs" @click="swapProduct(option)">{{ t('creatorHub.reach.useThis') }}</button>
                    <button v-if="products.length < maxProducts" class="vg-btn vg-btn--xs vg-btn--soft" @click="addProduct(option)"><Plus :size="12" />{{ t('creatorHub.outreach.invite.add') }}</button>
                  </template>
                </div>
              </div>
            </div>
          </section>

          <!-- 为什么要接 -->
          <section v-if="!preset" class="cc-sec">
            <h4>{{ t('creatorHub.reach.why') }}</h4>
            <div class="cc-whys">
              <button v-for="reason in (['sold', 'sample', 'praise'] as const)" :key="reason" type="button" class="cc-check" role="checkbox" :aria-checked="reasons.includes(reason) && canSay(reason)" :disabled="!canSay(reason)" :data-testid="`creator-contact-why-${reason}`" @click="toggleReason(reason)">
                <i class="cc-box" :class="{ 'is-on': reasons.includes(reason) && canSay(reason) }"><Check v-if="reasons.includes(reason) && canSay(reason)" :size="11" /></i>
                {{ reason === 'sold' ? (canSay('sold') ? t('creatorHub.reach.reason.sold', { n: formatCount(mainFact.sold28) }) : t('creatorHub.reach.reason.soldFew')) : reason === 'praise' && isInvite ? t('creatorHub.reach.reason.praiseOld') : t(`creatorHub.reach.reason.${reason}`) }}
              </button>
            </div>
          </section>

          <!-- 说什么 -->
          <section class="cc-sec">
            <div class="cc-sec__head">
              <h4>{{ t('creatorHub.reach.text') }}</h4>
              <div v-if="oldPeople.length && mainPeople.length" class="vg-seg vg-seg--sm">
                <button type="button" class="vg-seg__btn" :class="{ 'is-active': !showOld }" data-testid="creator-contact-part-main" @click="part = 'main'">{{ t('creatorHub.reach.partInvite', { n: formatCount(mainPeople.length) }) }}</button>
                <button type="button" class="vg-seg__btn" :class="{ 'is-active': showOld }" data-testid="creator-contact-part-old" @click="part = 'old'">{{ t('creatorHub.reach.partOld', { n: formatCount(oldPeople.length) }) }}</button>
              </div>
              <select v-if="!showOld && templateOptions.length" class="vg-select vg-select--sm" :value="templateId" :aria-label="t('creatorHub.outreach.invite.template')" @change="pickTemplate(($event.target as HTMLSelectElement).value)">
                <option value="" disabled>{{ t('creatorHub.outreach.invite.template') }}</option>
                <option v-for="item in templateOptions" :key="item.id" :value="item.id">{{ item.name }}</option>
              </select>
            </div>
            <textarea ref="textarea" v-model="activeText" class="vg-textarea co-textarea cc-text" rows="4" :maxlength="activeMax" :class="{ 'vg-input--error': activeProblem && activeProblem !== 'empty' }" :aria-label="t('creatorHub.reach.text')" data-testid="creator-outreach-message" />
            <div class="co-vars">
              {{ t('creatorHub.outreach.invite.vars') }}
              <button v-for="key in showOld ? ['name', 'handle', 'shop', 'product', 'commission'] : VARS" :key="key" type="button" class="co-var" @click="insertVar(key)">{{ t(`creatorHub.outreach.invite.var.${key}`) }}</button>
              <span class="cc-count vg-num">{{ activeText.length }}/{{ activeMax }}</span>
            </div>
            <span v-if="activeProblem && activeProblem !== 'empty'" class="vg-field__error">{{ t(`creatorHub.outreach.errors.OUTREACH_MESSAGE_${activeProblem.toUpperCase()}`) }}</span>
            <div class="cc-see" data-testid="creator-contact-preview">
              <small>{{ t('creatorHub.reach.sees') }}</small>
              <p>{{ preview || '…' }}</p>
              <p v-if="isZh && meaning" class="cc-zh">{{ t('creatorHub.reach.meaning') }}{{ meaning }}</p>
              <button v-else-if="isZh" type="button" class="vg-link cc-zh" :disabled="translating || !preview" @click="translate"><RefreshCw v-if="translating" :size="13" class="vg-spin" /><Languages v-else :size="13" />{{ t('creatorHub.multi.chinese') }}</button>
            </div>
            <div v-if="!showOld" class="vg-row">
              <button class="vg-btn vg-btn--sm" :disabled="rewriting || !message.trim()" data-testid="creator-contact-rewrite" @click="rewrite"><RefreshCw v-if="rewriting" :size="13" class="vg-spin" /><Sparkles v-else :size="13" />{{ rewriting ? t('creatorHub.outreach.invite.rewriting') : t('creatorHub.outreach.invite.rewrite') }}</button>
              <span class="vg-muted cc-small">{{ t('creatorHub.outreach.invite.rewriteHint') }}</span>
            </div>
            <div v-if="!showOld && variants.length" class="co-variants">
              <label v-for="(item, index) in variants" :key="index" class="co-variant"><input type="checkbox" :checked="picked.has(index)" @change="toggleVariant(index)" /><span>{{ item }}</span></label>
            </div>
          </section>

          <!-- 人多时怎么发 -->
          <div v-if="canTrial" class="co-mode" role="radiogroup" :aria-label="t('creatorHub.outreach.trial.title')" data-testid="creator-outreach-mode">
            <b class="co-mode__title">{{ t('creatorHub.outreach.trial.title') }}</b>
            <button type="button" class="co-mode__item" :class="{ 'is-on': sendMode === 'trial' }" role="radio" :aria-checked="sendMode === 'trial'" data-testid="creator-outreach-mode-trial" @click="sendMode = 'trial'">
              <i class="co-mode__dot" /><span><b>{{ t('creatorHub.outreach.trial.trial', { n: TRIAL_SIZE }) }}<em class="km-tag info">{{ t('creatorHub.outreach.trial.recommended') }}</em></b><small>{{ t('creatorHub.outreach.trial.trialDesc', { n: TRIAL_SIZE }) }}</small></span>
            </button>
            <ol v-if="useTrial" class="co-line">
              <li v-for="item in trialSteps" :key="item.key">
                <component :is="item.icon" :size="15" :class="`is-${item.tone}`" />
                <div><b>{{ item.title }}</b><small v-if="item.desc" :data-testid="item.key === 'rest' ? 'creator-outreach-spread' : undefined">{{ item.desc }}</small></div>
                <span>{{ item.time }}</span>
              </li>
            </ol>
            <button type="button" class="co-mode__item" :class="{ 'is-on': sendMode === 'all' }" role="radio" :aria-checked="sendMode === 'all'" data-testid="creator-outreach-mode-all" @click="sendMode = 'all'">
              <i class="co-mode__dot" /><span><b>{{ t('creatorHub.outreach.trial.all') }}</b><small>{{ t('creatorHub.outreach.trial.allDesc', { n: formatCount(plan?.ready || 0) }) }}</small></span>
            </button>
          </div>

          <p v-if="leftText" class="cc-small vg-muted">{{ leftText }}</p>
          <div v-if="spreadText && !useTrial" class="co-pace" data-testid="creator-outreach-spread"><CalendarDays :size="15" /><span>{{ spreadText }}</span></div>
          <div v-if="quotaText && quotaTight" class="co-pace is-warn" data-testid="creator-outreach-quota"><Gauge :size="15" /><span>{{ quotaText }}</span></div>

          <!-- 更多设置 -->
          <button type="button" class="co-morebtn" :aria-expanded="moreOpen" data-testid="creator-outreach-more" @click="moreSettings = !moreOpen"><SlidersHorizontal :size="14" /><b>{{ t('creatorHub.outreach.trial.more') }}</b><span>{{ moreSummary }}</span><ChevronDown :size="14" :class="{ 'is-open': moreOpen }" /></button>
          <template v-if="moreOpen">
            <template v-if="isInvite">
              <div class="co-row2">
                <label class="co-box"><CalendarDays :size="15" class="vg-muted" />{{ t('creatorHub.outreach.invite.endAt') }}<input v-model="endDate" class="vg-input vg-input--sm" type="date" :min="minDate" /></label>
                <button type="button" class="co-box vg-switch" :class="{ 'is-on': freeSample }" :title="t('creatorHub.outreach.invite.freeSampleHint')" @click="freeSample = !freeSample"><Gift :size="15" class="vg-muted" />{{ t('creatorHub.outreach.invite.freeSample') }}<span class="vg-switch__track" style="margin-left: auto" /></button>
              </div>
              <div v-if="freeSample" class="co-box" data-testid="creator-contact-review">
                <span class="vg-muted">{{ t('creatorHub.outreach.invite.sampleReview') }}</span>
                <div class="vg-seg vg-seg--sm" style="margin-left: auto">
                  <button type="button" class="vg-seg__btn" :class="{ 'is-active': !autoReview }" @click="autoReview = false">{{ t('creatorHub.outreach.invite.reviewManual') }}</button>
                  <button type="button" class="vg-seg__btn" :class="{ 'is-active': autoReview }" @click="autoReview = true">{{ t('creatorHub.outreach.invite.reviewAuto') }}</button>
                </div>
              </div>
              <span v-if="freeSample" class="co-tip">{{ autoReview ? t('creatorHub.outreach.invite.reviewAutoHint') : t('creatorHub.outreach.invite.reviewManualHint') }}</span>
              <div class="vg-field"><label class="vg-field__label" for="co-invite-name">{{ t('creatorHub.outreach.invite.name') }}</label><input id="co-invite-name" v-model="name" class="vg-input" maxlength="40" /></div>
              <div v-if="groupNames.length" class="co-groups"><span v-for="item in groupNames" :key="item">{{ item }}</span><span v-if="(plan?.groups || 0) > 10">…</span></div>
              <span class="co-tip">{{ t('creatorHub.outreach.invite.groupsHint') }}</span>
            </template>
            <!-- 自动跟进（只有邀约有） -->
            <div v-if="isInvite" class="co-sect" data-testid="creator-outreach-follow">
              <button type="button" class="co-sect__head vg-switch" :class="{ 'is-on': prefs.follow }" @click="prefs = { ...prefs, follow: !prefs.follow }">
                <AlarmClock :size="15" class="co-violet" /><b>{{ t('creatorHub.outreach.follow.title') }}</b><span class="vg-muted">{{ t('creatorHub.outreach.follow.hint') }}</span><span class="vg-switch__track" style="margin-left: auto" />
              </button>
              <div v-if="prefs.follow" class="co-sect__body">
                <div v-for="round in [0, 1]" :key="round" class="co-seq">
                  <span class="co-seq__step"><template v-if="round === 0"><Send :size="13" />{{ t('creatorHub.outreach.follow.afterInvite') }}</template><template v-else>{{ t('creatorHub.outreach.follow.afterFirst') }}</template></span>
                  <label class="co-seq__days"><input v-model.number="prefs.days[round]" class="vg-input vg-input--sm vg-num" type="number" :min="FOLLOW_DAY_LIMITS[0]" :max="FOLLOW_DAY_LIMITS[1]" :aria-label="t('creatorHub.outreach.follow.days')" />{{ t('creatorHub.outreach.follow.daysNoAccept') }}</label>
                  <ArrowRight :size="13" class="vg-muted" />
                  <MessageSquare :size="13" class="vg-muted" />
                  <select class="vg-select vg-select--sm" :aria-label="t('creatorHub.outreach.follow.template')" @change="pickFollowTemplate(round, ($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''">
                    <option value="">{{ t('creatorHub.outreach.follow.pickTemplate') }}</option>
                    <option v-for="item in followTemplates" :key="item.id" :value="item.id">{{ item.name }}</option>
                  </select>
                  <button v-if="round === 1 && prefs.messages[1]" type="button" class="vg-link" @click="prefs = { ...prefs, messages: [prefs.messages[0], ''] }">{{ t('creatorHub.outreach.follow.noSecond') }}</button>
                  <button v-else-if="round === 1" type="button" class="vg-link" @click="pickFollowTemplate(1, 'follow-2')">{{ t('creatorHub.outreach.follow.addSecond') }}</button>
                  <textarea v-if="round === 0 || prefs.messages[1]" v-model="prefs.messages[round]" class="vg-textarea co-seq__text" :maxlength="MESSAGE_MAX" rows="2" />
                  <span v-if="(round === 0 || prefs.messages[1]) && followPreview(round)" class="co-seq__preview vg-muted">{{ t('creatorHub.outreach.follow.sendsAs') }}{{ followPreview(round) }}</span>
                </div>
                <div class="co-seq__foot">
                  <button type="button" class="co-chip" :class="{ 'is-on': prefs.aiFollow }" @click="prefs = { ...prefs, aiFollow: !prefs.aiFollow }"><Sparkles :size="12" />{{ t('creatorHub.outreach.follow.ai') }}</button>
                  <span class="vg-muted">{{ t('creatorHub.outreach.follow.summary', { max: formatCount(followMax) }) }}</span>
                </div>
                <span v-if="followProblem" class="vg-field__error">{{ followProblem }}</span>
              </div>
            </div>
            <!-- 什么时候发 -->
            <div class="co-sect" data-testid="creator-outreach-window">
              <div class="co-sect__head"><CalendarClock :size="15" class="co-blue" /><b>{{ t('creatorHub.outreach.window.title') }}</b><span class="vg-muted">{{ t('creatorHub.outreach.window.hint') }}</span></div>
              <div class="co-sect__body co-sect__row">
                <div class="vg-seg vg-seg--sm">
                  <button type="button" class="vg-seg__btn" :class="{ 'is-active': !prefs.scheduled }" @click="prefs = { ...prefs, scheduled: false }">{{ t('creatorHub.outreach.window.now') }}</button>
                  <button type="button" class="vg-seg__btn" :class="{ 'is-active': prefs.scheduled }" @click="prefs = { ...prefs, scheduled: true }">{{ t('creatorHub.outreach.window.scheduled') }}</button>
                </div>
                <template v-if="prefs.scheduled">
                  <label class="co-seq__days"><input v-model="prefs.from" class="vg-input vg-input--sm vg-num" type="time" :aria-label="t('creatorHub.outreach.window.from')" />–<input v-model="prefs.to" class="vg-input vg-input--sm vg-num" type="time" :aria-label="t('creatorHub.outreach.window.to')" /></label>
                  <button type="button" class="co-chip" :class="{ 'is-on': prefs.weekdays }" @click="prefs = { ...prefs, weekdays: !prefs.weekdays }">{{ t('creatorHub.outreach.window.weekdays') }}</button>
                </template>
              </div>
            </div>
            <div v-if="paceText" class="co-pace"><Timer :size="15" /><span>{{ paceText }}</span><button class="vg-link" @click="showSettings = !showSettings">{{ t('creatorHub.outreach.invite.adjust') }}</button></div>
            <div v-if="quotaText && !quotaTight" class="co-pace" data-testid="creator-outreach-quota"><Gauge :size="15" /><span>{{ quotaText }}</span></div>
            <ChOutreachSettings v-if="showSettings && settings" :settings="settings" @saved="onSettingsSaved" />
            <span v-if="!isInvite || oldPeople.length" class="co-tip"><Info :size="13" />{{ t('creatorHub.outreach.message.how') }}</span>
          </template>

          <div v-if="!loadingPlan && !readyAll" class="vg-notice vg-notice--warning"><Info :size="16" /><span>{{ t('creatorHub.outreach.invite.noneLeft') }}</span></div>
          <div v-if="needProduct || (isInvite && !products.length && !loadingProducts)" class="vg-notice vg-notice--warning"><Info :size="16" /><span>{{ t('creatorHub.reach.needProduct') }}</span></div>
          <div v-if="error" class="vg-notice vg-notice--danger"><Info :size="16" /><span>{{ error }}</span></div>
        </div>

        <div class="vg-dialog__foot">
          <span class="vg-muted cc-small">{{ isInvite && prefs.follow ? t('creatorHub.reach.followOn', { d: prefs.days[0], n: prefs.messages.filter((item) => item.trim()).slice(0, 2).length }) : t('creatorHub.reach.stay') }}</span>
          <div class="vg-dialog__foot-actions">
            <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--primary" :disabled="busy || loadingPlan || !readyAll || !canStart" data-testid="creator-outreach-start" @click="start">
              <RefreshCw v-if="busy" :size="14" class="vg-spin" /><CalendarClock v-else-if="prefs.scheduled" :size="14" /><Send v-else :size="14" />{{ busy ? t('creatorHub.outreach.invite.starting') : useTrial ? t('creatorHub.outreach.trial.start', { n: TRIAL_SIZE }) : prefs.scheduled ? t('creatorHub.outreach.window.start', { from: prefs.from, count: readyAll }) : t('creatorHub.reach.send', { n: formatCount(readyAll) }) }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
