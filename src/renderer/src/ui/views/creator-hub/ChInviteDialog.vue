<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { vNeed } from '@/lib/teamNeed'
import { AlarmClock, ArrowRight, CalendarClock, CalendarDays, Check, Gauge, Gift, Info, MessageSquare, Package, Plus, RefreshCw, Search, Send, Sparkles, Timer, Trash2, UserCheck, UserMinus, Users, X } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubMessageTemplate, CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import { DEFAULT_ADS_COMMISSION, DEFAULT_FOLLOW_DAYS, DEFAULT_FOLLOW_MESSAGES, DEFAULT_INVITE_MESSAGE, FOLLOW_DAY_LIMITS, INVITE_MESSAGE_MAX, MESSAGE_MAX, fillMessage, messageProblem, type OutreachFollow, type OutreachKind, type OutreachWindow, type OutreachPlan, type OutreachProduct, type OutreachProductOption, type OutreachSettings, type OutreachSkip, type OutreachTaskRow } from '../../../../../shared/creatorOutreach'
import { brokenAvatars } from './brokenAvatars'
import { initialOf, creatorHubError, formatCount, formatDuration, formatMoney, shopMoney } from './creatorHubFormat'
import ChOutreachSettings from './ChOutreachSettings.vue'

/**
 * 发邀约（三步：选商品 → 写内容 → 确认）和发私信（一步）共用这个弹窗。
 * 提交后在后台排队慢慢发，弹窗可以直接关。
 */
const props = defineProps<{ kind: OutreachKind | null; shop: CreatorHubShop | null; rows: CreatorHubPoolRow[]; templates: CreatorHubMessageTemplate[]; /** 打开时预先填好的话（比如要授权码） */ preset?: string; /** 话里的 {video} 按人换成是哪条视频 */ videoNames?: Record<string, string> }>()
const emit = defineEmits<{ close: []; created: [task: OutreachTaskRow] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

type Step = 'products' | 'content' | 'confirm'
const step = ref<Step>('products')
const busy = ref(false)
const error = ref('')
const isInvite = computed(() => props.kind === 'invite')
const steps = computed<Step[]>(() => (isInvite.value ? ['products', 'content', 'confirm'] : ['content']))
const max = computed(() => (isInvite.value ? INVITE_MESSAGE_MAX : MESSAGE_MAX))

/* ---------- 商品 */
const products = ref<OutreachProduct[]>([])
const options = ref<OutreachProductOption[]>([])
const optionTotal = ref(0)
const productQuery = ref('')
const loadingProducts = ref(false)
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

watch(() => props.kind, async (kind) => {
  if (!kind || !props.shop) { planSeq += 1; productSeq += 1; return }
  step.value = kind === 'invite' ? 'products' : 'content'
  error.value = ''
  plan.value = null
  variants.value = []
  picked.value = new Set()
  showSettings.value = false
  productQuery.value = ''
  endDate.value = dateInput(Date.now() + 30 * 86_400_000)
  freeSample.value = true
  autoReview.value = false
  name.value = `KLIPMILL ${dateInput(Date.now()).slice(5)}`
  templateId.value = ''
  message.value = props.preset || ''
  fillDefault()
  products.value = []
  void loadSettings()
  if (kind === 'invite') await loadProducts(true)
  else void refreshPlan()
}, { immediate: true })

/** 邀约多一个内置话术放最前面；Zalo 话术里有达人名，邀约用不上 */
const templateOptions = computed(() => (isInvite.value ? [{ id: 'invite-default', name: t('creatorHub.outreach.invite.defaultTemplate'), body: DEFAULT_INVITE_MESSAGE }, ...props.templates] : props.templates))
function fillDefault() {
  const first = templateOptions.value[0]
  if (message.value.trim() || !first) return
  templateId.value = first.id
  message.value = first.body
}
// 话术是打开弹窗后才读到的
watch(() => props.templates, fillDefault)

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
    if (first && !products.value.length) products.value = result.last.slice(0, 50).map((item) => ({ ...item, adsCommission: item.adsCommission ?? presetAds.value }))
  } catch (err) { if (mine === productSeq) error.value = creatorHubError(err, t) } finally { if (mine === productSeq) loadingProducts.value = false }
}
watch(productQuery, () => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => void loadProducts(), 300)
})

const pickedIds = computed(() => new Set(products.value.map((item) => item.productId)))
function addProduct(option: OutreachProductOption) {
  if (pickedIds.value.has(option.productId) || products.value.length >= 50) return
  const commission = products.value[products.value.length - 1]?.commission ?? 10
  products.value = [...products.value, { productId: option.productId, title: option.title, thumb: option.thumb, price: option.price, currency: option.currency, commission, adsCommission: presetAds.value }]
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
  if (template) message.value = template.body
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
const VARS = computed(() => (isInvite.value ? ['shop', 'product', 'commission'] : ['name', 'handle', 'shop']))

const sample = computed(() => props.rows[0])
/** 每个人的话里写清楚是哪条视频 */
const withVideo = (text: string, creatorId: string) => text.replace(/\{video\}/g, () => props.videoNames?.[creatorId] || '')
const videoTexts = () => {
  if (!props.videoNames || !message.value.includes('{video}')) return undefined
  const all = [message.value, ...chosenVariants.value]
  return Object.fromEntries(creators().map((item, index) => [item.creatorId, withVideo(all[index % all.length]!, item.creatorId)]))
}
const preview = computed(() => fillMessage(withVideo(message.value, creators()[0]?.creatorId || ''), {
  name: isInvite.value ? undefined : sample.value?.nickname || sample.value?.handle,
  handle: isInvite.value ? undefined : sample.value?.handle,
  shop: props.shop?.name,
  product: products.value[0]?.title,
  commission: products.value[0]?.commission,
}))
const problem = computed(() => messageProblem(message.value, max.value))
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

/* ---------- 步骤 */
const canStart = computed(() => !followProblem.value && !windowBad.value)
const canNext = computed(() => {
  if (step.value === 'products') return products.value.length > 0 && !badCommission.value && Boolean(endDate.value) && endDate.value >= minDate
  if (step.value === 'content') return !problem.value
  return true
})
function creators() {
  return props.rows.map((row) => ({ creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar, invitedIn90d: row.invitedIn90d, collaborated: row.collaborated, blocked: row.blocked || row.blockedByShop }))
}
/** 先按本机记录出计划，马上能点；平台额度要联网读（5 分钟内用缓存），回来再按它更新一次 */
async function refreshPlan() {
  if (!props.shop || !props.kind) return
  const mine = ++planSeq
  const input = { shopId: props.shop.id, kind: props.kind, creators: creators() }
  const read = async () => {
    const value = await api.outreachPlan(input)
    if (mine === planSeq) plan.value = value
  }
  try {
    await read()
    void api.platformQuota({ shopId: input.shopId }).then(() => (mine === planSeq ? read() : undefined)).catch(() => undefined)
  } catch (err) { if (mine === planSeq) error.value = creatorHubError(err, t) }
}
async function next() {
  if (!canNext.value) return
  const index = steps.value.indexOf(step.value)
  step.value = steps.value[Math.min(steps.value.length - 1, index + 1)]
  if (step.value === 'confirm') await refreshPlan()
}
function back() {
  const index = steps.value.indexOf(step.value)
  if (index > 0) step.value = steps.value[index - 1]
}
function goStep(target: Step) {
  if (steps.value.indexOf(target) < steps.value.indexOf(step.value)) step.value = target
}
async function onSettingsSaved(value: OutreachSettings) {
  settings.value = value
  showSettings.value = false
  await refreshPlan()
}

const skipEntries = computed(() => Object.entries(plan.value?.skipped || {}).filter(([, count]) => count) as Array<[OutreachSkip, number]>)
const skippedTotal = computed(() => skipEntries.value.reduce((sum, [, count]) => sum + count, 0))
const groupNames = computed(() => {
  const count = plan.value?.groups || 0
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
  return isInvite.value ? !quota.invite.canInvite || (quota.invite.groupsLeft >= 0 && quota.invite.groupsLeft < (plan.value?.groups || 0)) : !quota.message.unlimited && quota.message.left < (plan.value?.ready || 0)
})
const paceText = computed(() => {
  const s = settings.value
  if (!s || !plan.value) return ''
  const time = formatDuration(plan.value.seconds, t)
  return isInvite.value
    ? t('creatorHub.outreach.invite.pace', { batch: s.inviteBatch, gap: s.inviteGapSeconds, left: plan.value.leftToday, time })
    : t('creatorHub.outreach.message.pace', { gap: s.messageGapSeconds, left: plan.value.leftToday, time })
})

async function start() {
  if (!props.shop || !props.kind || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const endAt = new Date(`${endDate.value}T23:59:59`).getTime()
    const follow = await buildFollow()
    // 界面里的商品是响应式对象，直接传给主进程会报「could not be cloned」，先转成普通数据
    const task = await api.outreachCreate(JSON.parse(JSON.stringify({
      shopId: props.shop.id,
      kind: props.kind,
      creators: creators(),
      name: name.value,
      message: message.value,
      variants: chosenVariants.value,
      texts: videoTexts(),
      products: isInvite.value ? products.value : products.value.slice(0, 1),
      endAt: isInvite.value ? endAt : undefined,
      freeSample: isInvite.value ? freeSample.value : undefined,
      sampleAutoReview: isInvite.value && freeSample.value ? autoReview.value : undefined,
      follow,
      window: sendWindow(),
    })))
    emit('created', task)
  } catch (err) { error.value = creatorHubError(err, t) } finally { busy.value = false }
}
function priceText(option: { price?: number; currency?: string }) {
  return option.price != null ? formatMoney(option.price, option.currency || shopMoney(props.shop ? [props.shop] : [], props.shop?.id)) : ''
}

const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => busy.value, content: () => [products.value, endDate.value, freeSample.value, autoReview.value, name.value, message.value, chosenVariants.value] })
</script>

<template>
  <Teleport to="body">
    <div v-if="kind && shop" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog co-dlg" :class="{ 'co-dlg--narrow': !isInvite }" role="dialog" aria-modal="true" :data-testid="`creator-outreach-${kind}-dialog`">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Send v-if="isInvite" :size="19" /><Users v-else :size="19" /></span>
            <div>
              <h2>{{ isInvite ? t('creatorHub.outreach.invite.title') : t('creatorHub.outreach.message.title') }}</h2>
              <span class="co-who">
                <img v-if="sample?.avatar && !brokenAvatars.has(sample.avatar)" class="vg-avatar" :src="sample.avatar" alt="" referrerpolicy="no-referrer" />
                {{ t('creatorHub.outreach.invite.to', { count: rows.length }) }} · {{ shop.name }}
              </span>
            </div>
          </div>
          <button class="vg-icon-btn" :disabled="busy" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>

        <div v-if="isInvite" class="co-steps">
          <button v-for="(item, index) in steps" :key="item" type="button" class="co-steps__item" :class="{ 'is-on': step === item, 'is-done': steps.indexOf(step) > index }" @click="goStep(item)">
            <em><Check v-if="steps.indexOf(step) > index" :size="12" /><template v-else>{{ index + 1 }}</template></em>{{ t(`creatorHub.outreach.invite.steps.${item}`) }}
          </button>
        </div>

        <div class="vg-dialog__body">
          <!-- ① 选商品 -->
          <template v-if="step === 'products'">
            <div class="co-label"><Package :size="15" /><b>{{ t('creatorHub.outreach.invite.products') }}</b>{{ t('creatorHub.outreach.invite.productsHint') }}<span class="co-right">{{ t('creatorHub.outreach.invite.picked', { count: products.length }) }}</span></div>
            <table v-if="products.length" class="vg-table vg-table--compact co-ptable co-ptable--pct">
              <thead>
                <tr>
                  <th>{{ t('creatorHub.outreach.invite.products') }}</th>
                  <th class="num co-ptable__pct">{{ t('creatorHub.outreach.invite.commission') }}</th>
                  <th class="num co-ptable__pct">{{ t('creatorHub.outreach.invite.adsCommission') }}</th>
                  <th class="co-ptable__act" />
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in products" :key="item.productId">
                  <td>
                    <div class="vg-row">
                      <img v-if="item.thumb" class="co-thumb" :src="item.thumb" alt="" referrerpolicy="no-referrer" />
                      <span v-else class="co-thumb" />
                      <span class="vg-list__main co-title"><span class="vg-list__title vg-ellipsis">{{ item.title || item.productId }}</span><span class="vg-list__sub">ID {{ item.productId }}<template v-if="priceText(item)"> · {{ priceText(item) }}</template></span></span>
                    </div>
                  </td>
                  <td class="num">
                    <label class="co-commission" :class="{ 'vg-input--error': badPercent(item.commission) }">
                      <input type="number" min="1" max="80" step="0.5" :value="item.commission" :aria-label="t('creatorHub.outreach.invite.commission')" @input="setCommission(item.productId, 'commission', ($event.target as HTMLInputElement).value)" /><span>%</span>
                    </label>
                  </td>
                  <td class="num">
                    <label class="co-commission" :class="{ 'vg-input--error': badPercent(item.adsCommission) }">
                      <input type="number" min="1" max="80" step="0.5" :value="item.adsCommission" :aria-label="t('creatorHub.outreach.invite.adsCommission')" data-testid="creator-invite-ads-commission" @input="setCommission(item.productId, 'adsCommission', ($event.target as HTMLInputElement).value)" /><span>%</span>
                    </label>
                  </td>
                  <td class="num"><button class="vg-icon-btn" :title="t('creatorHub.outreach.invite.remove')" @click="removeProduct(item.productId)"><Trash2 :size="14" /></button></td>
                </tr>
              </tbody>
            </table>
            <div class="co-picker">
              <div class="co-picker__head">
                <label class="vg-search" style="flex: 1">
                  <Search :size="15" />
                  <input v-model="productQuery" class="vg-input" :placeholder="t('creatorHub.outreach.invite.searchProduct')" />
                </label>
                <RefreshCw v-if="loadingProducts" :size="14" class="vg-spin vg-muted" />
              </div>
              <div class="co-picker__list">
                <div v-if="!options.length && !loadingProducts" class="co-picker__item vg-muted">{{ t('creatorHub.outreach.invite.noProducts') }}</div>
                <div v-for="option in options" :key="option.productId" class="co-picker__item">
                  <img v-if="option.thumb" class="co-thumb" :src="option.thumb" alt="" referrerpolicy="no-referrer" />
                  <span v-else class="co-thumb" />
                  <span class="vg-list__main"><span class="vg-list__title vg-ellipsis">{{ option.title }}</span><span class="vg-list__sub">{{ priceText(option) }}<template v-if="option.sold != null"> · {{ formatCount(option.sold) }}</template></span></span>
                  <button v-if="pickedIds.has(option.productId)" class="vg-btn vg-btn--xs vg-btn--ghost" disabled><Check :size="12" />{{ t('creatorHub.outreach.invite.added') }}</button>
                  <button v-else class="vg-btn vg-btn--xs vg-btn--soft" :disabled="products.length >= 50" @click="addProduct(option)"><Plus :size="12" />{{ t('creatorHub.outreach.invite.add') }}</button>
                </div>
              </div>
            </div>
            <div class="co-row2">
              <label class="co-box"><CalendarDays :size="15" class="vg-muted" />{{ t('creatorHub.outreach.invite.endAt') }}<input v-model="endDate" class="vg-input vg-input--sm" type="date" :min="minDate" /></label>
              <button type="button" class="co-box vg-switch" :class="{ 'is-on': freeSample }" :title="t('creatorHub.outreach.invite.freeSampleHint')" @click="freeSample = !freeSample">
                <Gift :size="15" class="vg-muted" />{{ t('creatorHub.outreach.invite.freeSample') }}<span class="vg-switch__track" style="margin-left: auto" />
              </button>
            </div>
            <div v-if="freeSample" class="co-box">
              <span class="vg-muted">{{ t('creatorHub.outreach.invite.sampleReview') }}</span>
              <div class="vg-seg vg-seg--sm" style="margin-left: auto">
                <button type="button" class="vg-seg__btn" :class="{ 'is-active': !autoReview }" @click="autoReview = false">{{ t('creatorHub.outreach.invite.reviewManual') }}</button>
                <button type="button" class="vg-seg__btn" :class="{ 'is-active': autoReview }" @click="autoReview = true">{{ t('creatorHub.outreach.invite.reviewAuto') }}</button>
              </div>
            </div>
            <span v-if="freeSample" class="co-tip">{{ autoReview ? t('creatorHub.outreach.invite.reviewAutoHint') : t('creatorHub.outreach.invite.reviewManualHint') }}</span>
          </template>

          <!-- ② 写内容 -->
          <div v-else-if="step === 'content'" class="co-cols">
            <div class="vg-stack" style="gap: 10px">
              <div v-if="templateOptions.length" class="co-chips">
                <button v-for="item in templateOptions" :key="item.id" type="button" class="co-chip" :class="{ 'is-on': templateId === item.id }" @click="pickTemplate(item.id)">{{ item.name }}</button>
              </div>
              <div class="co-label"><b>{{ isInvite ? t('creatorHub.outreach.invite.message') : t('creatorHub.outreach.message.content') }}</b><span class="co-right vg-num">{{ message.length }}/{{ max }}</span></div>
              <textarea ref="textarea" v-model="message" class="vg-textarea co-textarea" :maxlength="max" :class="{ 'vg-input--error': problem && problem !== 'empty' }" data-testid="creator-outreach-message" />
              <div class="co-vars">
                {{ t('creatorHub.outreach.invite.vars') }}
                <button v-for="key in VARS" :key="key" type="button" class="co-var" @click="insertVar(key)">{{ t(`creatorHub.outreach.invite.var.${key}`) }}</button>
              </div>
              <span v-if="problem && problem !== 'empty'" class="vg-field__error">{{ t(`creatorHub.outreach.errors.OUTREACH_MESSAGE_${problem.toUpperCase()}`) }}</span>
              <div class="co-tip"><Info :size="13" />{{ isInvite ? t('creatorHub.outreach.invite.messageHint') : t('creatorHub.outreach.message.contentHint') }}</div>
              <div class="vg-row">
                <button class="vg-btn vg-btn--sm vg-btn--soft" :disabled="rewriting || !message.trim()" @click="rewrite"><RefreshCw v-if="rewriting" :size="13" class="vg-spin" /><Sparkles v-else :size="13" />{{ rewriting ? t('creatorHub.outreach.invite.rewriting') : t('creatorHub.outreach.invite.rewrite') }}</button>
                <span class="vg-muted" style="font-size: 12px">{{ t('creatorHub.outreach.invite.rewriteHint') }}</span>
              </div>
              <div v-if="variants.length" class="co-variants">
                <label v-for="(item, index) in variants" :key="index" class="co-variant"><input type="checkbox" :checked="picked.has(index)" @change="toggleVariant(index)" /><span>{{ item }}</span></label>
              </div>
              <div v-if="isInvite" class="vg-field">
                <label class="vg-field__label" for="co-invite-name">{{ t('creatorHub.outreach.invite.name') }}</label>
                <input id="co-invite-name" v-model="name" class="vg-input" maxlength="40" />
              </div>
            </div>
            <div class="vg-stack" style="gap: 8px">
              <span class="co-label">{{ t('creatorHub.outreach.invite.preview') }}</span>
              <div class="co-phone">
                <div class="co-phone__head"><span class="vg-avatar">{{ initialOf(shop.name) }}</span>{{ shop.name }}</div>
                <div class="co-bubble">{{ preview || '…' }}</div>
                <div v-if="isInvite && products.length" class="co-inv">
                  <div class="co-inv__t">{{ shop.name }} {{ t('creatorHub.outreach.invite.previewCard') }}<span>{{ products[0].commission }}%</span></div>
                  <div class="co-inv__p">
                    <img v-if="products[0].thumb" class="co-thumb" :src="products[0].thumb" alt="" referrerpolicy="no-referrer" />
                    <div class="vg-ellipsis">{{ products[0].title }}<small v-if="products.length > 1">+{{ products.length - 1 }}</small></div>
                  </div>
                  <div class="co-inv__b">{{ t('creatorHub.outreach.invite.previewBtn') }}</div>
                </div>
              </div>
              <div v-if="!isInvite && plan" class="co-pace"><Timer :size="15" /><span>{{ paceText }}</span></div>
              <div v-if="!isInvite && quotaText" class="co-pace" :class="{ 'is-warn': quotaTight }" data-testid="creator-outreach-quota"><Gauge :size="15" /><span>{{ quotaText }}</span></div>
              <div v-if="!isInvite" class="co-tip"><Info :size="13" />{{ t('creatorHub.outreach.message.how') }}</div>
            </div>
          </div>

          <!-- ③ 确认 -->
          <template v-if="step === 'confirm' || (!isInvite && plan)">
            <template v-if="step === 'confirm'">
              <div class="co-sum">
                <div><small><Users :size="13" />{{ t('creatorHub.outreach.invite.statSelected') }}</small><b>{{ plan?.total ?? rows.length }}</b></div>
                <div class="is-ok"><small><UserCheck :size="13" />{{ t('creatorHub.outreach.invite.statReady') }}</small><b>{{ plan?.ready ?? '–' }}</b></div>
                <div class="is-warn"><small><UserMinus :size="13" />{{ t('creatorHub.outreach.invite.statSkipped') }}</small><b>{{ skippedTotal }}</b></div>
                <div><small><Package :size="13" />{{ t('creatorHub.outreach.invite.statGroups') }}</small><b>{{ plan?.groups ?? '–' }}</b></div>
              </div>
              <div v-if="groupNames.length" class="vg-stack" style="gap: 6px">
                <div class="co-groups"><span v-for="item in groupNames" :key="item">{{ item }}</span><span v-if="(plan?.groups || 0) > 10">…</span></div>
                <span class="co-tip">{{ t('creatorHub.outreach.invite.groupsHint') }}</span>
              </div>
            </template>
            <div v-if="skipEntries.length" class="co-skips">
              <div v-for="[reason, count] in skipEntries" :key="reason"><UserMinus :size="14" class="vg-muted" />{{ t(`creatorHub.outreach.skip.${reason}`) }}<span>{{ count }}</span></div>
            </div>
            <div v-if="step === 'confirm' && plan" class="co-pace"><Timer :size="15" /><span>{{ paceText }}</span><button class="vg-link" @click="showSettings = !showSettings">{{ t('creatorHub.outreach.invite.adjust') }}</button></div>
            <div v-if="step === 'confirm' && quotaText" class="co-pace" :class="{ 'is-warn': quotaTight }" data-testid="creator-outreach-quota"><Gauge :size="15" /><span>{{ quotaText }}</span></div>
            <!-- 自动跟进（只有邀约有） -->
            <div v-if="step === 'confirm'" class="co-sect" data-testid="creator-outreach-follow">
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
            <div v-if="step === 'confirm' || (!isInvite && plan)" class="co-sect" data-testid="creator-outreach-window">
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
            <div v-if="!isInvite && plan" class="vg-row"><button class="vg-link" @click="showSettings = !showSettings">{{ t('creatorHub.outreach.settings.title') }}</button></div>
            <ChOutreachSettings v-if="showSettings && settings" :settings="settings" @saved="onSettingsSaved" />
            <div v-if="plan && !plan.ready" class="vg-notice vg-notice--warning"><Info :size="16" /><span>{{ t('creatorHub.outreach.invite.noneLeft') }}</span></div>
          </template>

          <div v-if="error" class="vg-notice vg-notice--danger"><Info :size="16" /><span>{{ error }}</span></div>
        </div>

        <div class="vg-dialog__foot">
          <span class="co-tip"><Info :size="13" />{{ t('creatorHub.outreach.invite.background') }}</span>
          <div class="vg-dialog__foot-actions">
            <button v-if="steps.indexOf(step) > 0" class="vg-btn vg-btn--outline" :disabled="busy" @click="back">{{ t('creatorHub.outreach.invite.back') }}</button>
            <button v-else class="vg-btn vg-btn--outline" :disabled="busy" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
            <button v-if="step !== 'confirm' && isInvite" class="vg-btn vg-btn--primary" :disabled="!canNext" data-testid="creator-outreach-next" @click="next">{{ t('creatorHub.outreach.invite.next') }}</button>
            <button v-else v-need="['creators','contactCreators']" class="vg-btn vg-btn--primary" :disabled="busy || !plan?.ready || Boolean(problem) || !canStart" data-testid="creator-outreach-start" @click="start">
              <RefreshCw v-if="busy" :size="14" class="vg-spin" /><CalendarClock v-else-if="prefs.scheduled" :size="14" /><Send v-else :size="14" />{{ busy ? t('creatorHub.outreach.invite.starting') : prefs.scheduled ? t('creatorHub.outreach.window.start', { from: prefs.from, count: plan?.ready || 0 }) : isInvite ? t('creatorHub.outreach.invite.start', { count: plan?.ready || 0 }) : t('creatorHub.outreach.message.start', { count: plan?.ready || 0 }) }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
