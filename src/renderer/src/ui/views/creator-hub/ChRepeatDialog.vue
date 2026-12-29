<script setup lang="ts">
// 给老达人发新品：只挑合作过、出过单的人。一个商品只属于一家店，所以每家店各选各的商品、各用各的账号发。
import { computed, ref, watch } from 'vue'
import { AlertTriangle, Check, ChevronDown, Gem, Gift, Info, Languages, Loader2, MessageSquareText, RefreshCw, Search, Send, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { vNeed } from '@/lib/teamNeed'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { DEFAULT_REPEAT_INVITE, DEFAULT_REPEAT_MESSAGE, GOODS_KINDS, REPEAT_MIN_ORDERS, REPEAT_RECENT_DAYS, goodsOf, repeatMatch, type RepeatCandidate, type RepeatFilters, type RepeatPage } from '../../../../../shared/creatorFit'
import { DEFAULT_ADS_COMMISSION, INVITE_MESSAGE_MAX, MESSAGE_MAX, messageProblem, type OutreachProduct, type OutreachProductOption, type OutreachTaskRow } from '../../../../../shared/creatorOutreach'
import { brokenAvatars } from './brokenAvatars'
import ChPager from './ChPager.vue'
import { creatorHubError, formatCount, formatMoney, formatMoneyShort, initialOf, joinNames, shopMoney } from './creatorHubFormat'
import { useChDialog } from './useChDialog'

const props = defineProps<{ open: boolean; shops: CreatorHubShop[]; /** 顶上选的店；全部店铺时没有 */ shopId?: string }>()
const emit = defineEmits<{ close: []; created: [tasks: OutreachTaskRow[]] }>()
const { t, locale } = useI18n()
const api = window.api.tiktokCreatorHub

const page = ref<RepeatPage | null>(null)
const loading = ref(false)
const busy = ref(false)
const error = ref('')
let seq = 0

const filters = ref<RepeatFilters>({ orders: true, recent: true, same: true, noVideo: true })
const FILTERS = ['orders', 'recent', 'same', 'noVideo'] as const
/** 没勾的人：默认符合的全部勾上，换筛选也不用重新勾 */
const off = ref(new Set<string>())
const at = ref(1)
const size = ref(20)

const products = ref<Record<string, OutreachProduct>>({})
const picking = ref('')
const query = ref('')
const options = ref<OutreachProductOption[]>([])
const last = ref<{ commission?: number; ads: number }>({ ads: DEFAULT_ADS_COMMISSION })
const loadingProducts = ref(false)
let productSeq = 0
let searchTimer: ReturnType<typeof setTimeout> | null = null

const showText = ref(false)
type TextKind = 'invite' | 'message'
const texts = ref<Record<TextKind, string>>({ invite: DEFAULT_REPEAT_INVITE, message: DEFAULT_REPEAT_MESSAGE })
const chinese = ref<Partial<Record<TextKind, { of: string; text: string }>>>({})
const translating = ref<TextKind | ''>('')
const MAX: Record<TextKind, number> = { invite: INVITE_MESSAGE_MAX, message: MESSAGE_MAX }

async function load() {
  const mine = ++seq
  loading.value = true
  error.value = ''
  try {
    const value = await api.repeatCandidates(props.shopId)
    if (mine === seq) page.value = value
  } catch (err) { if (mine === seq) error.value = creatorHubError(err, t) } finally { if (mine === seq) loading.value = false }
}
watch(() => props.open, (open) => {
  seq += 1
  productSeq += 1
  if (!open) return
  page.value = null
  filters.value = { orders: true, recent: true, same: true, noVideo: true }
  off.value = new Set()
  at.value = 1
  products.value = {}
  picking.value = ''
  showText.value = false
  texts.value = { invite: DEFAULT_REPEAT_INVITE, message: DEFAULT_REPEAT_MESSAGE }
  chinese.value = {}
  void load()
}, { immediate: true })

/* ---------- 每家店选一个商品 */
const lines = computed(() => props.shops.filter((shop) => page.value?.rows.some((row) => row.shopId === shop.id)).map((shop) => ({ shop, product: products.value[shop.id], expired: shop.loginState === 'expired' })))
const usable = computed(() => new Set(lines.value.filter((line) => line.product && !line.expired).map((line) => line.shop.id)))
const shopName = (id: string) => props.shops.find((shop) => shop.id === id)?.name || ''

async function loadOptions() {
  const shopId = picking.value
  if (!shopId) return
  const mine = ++productSeq
  loadingProducts.value = true
  try {
    const result = await api.outreachProducts({ shopId, q: query.value.trim() || undefined })
    if (mine !== productSeq) return
    options.value = result.rows
    last.value = { commission: result.last[0]?.commission, ads: result.adsCommission ?? DEFAULT_ADS_COMMISSION }
  } catch (err) { if (mine === productSeq) error.value = creatorHubError(err, t) } finally { if (mine === productSeq) loadingProducts.value = false }
}
function openPicker(shopId: string) {
  picking.value = picking.value === shopId ? '' : shopId
  options.value = []
  if (searchTimer) clearTimeout(searchTimer)
  query.value = ''
  void loadOptions()
}
function onQuery() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => void loadOptions(), 300)
}
function pick(option: OutreachProductOption) {
  const shopId = picking.value
  products.value = { ...products.value, [shopId]: { productId: option.productId, title: option.title, thumb: option.thumb, price: option.price, currency: option.currency, commission: products.value[shopId]?.commission ?? last.value.commission ?? 10, adsCommission: last.value.ads } }
  picking.value = ''
}
function setCommission(shopId: string, value: string) {
  const product = products.value[shopId]
  if (product) products.value = { ...products.value, [shopId]: { ...product, commission: Number(value) } }
}
const badPercent = (value: number) => !(value >= 1 && value <= 80)
const badCommission = computed(() => lines.value.some((line) => line.product && badPercent(line.product.commission)))
const priceText = (item: { price?: number; currency?: string }, shopId: string) => (item.price != null ? formatMoney(item.price, item.currency || shopMoney(props.shops, shopId)) : '')

/* ---------- 挑谁 */
const kindsOf = computed(() => Object.fromEntries(Object.entries(products.value).map(([shopId, product]) => [shopId, goodsOf(product.title)])))
const kindNames = computed(() => joinNames(GOODS_KINDS.filter((kind) => Object.values(kindsOf.value).some((kinds) => kinds.includes(kind))).map((kind) => t(`creatorHub.outreach.repeat.kind.${kind}`)), locale.value))
function filterText(key: (typeof FILTERS)[number]) {
  if (key === 'same') return kindNames.value ? t('creatorHub.outreach.repeat.filter.sameOf', { kinds: kindNames.value }) : t('creatorHub.outreach.repeat.filter.same')
  return t(`creatorHub.outreach.repeat.filter.${key}`, { n: key === 'orders' ? REPEAT_MIN_ORDERS : REPEAT_RECENT_DAYS })
}
const matched = computed(() => {
  const now = Date.now()
  return (page.value?.rows || []).filter((row) => repeatMatch(row, filters.value, kindsOf.value[row.shopId] || [], now)).sort((a, b) => b.orders - a.orders)
})
const paged = computed(() => matched.value.slice((at.value - 1) * size.value, at.value * size.value))
const hasNet = computed(() => Boolean(page.value?.rows.some((row) => row.net != null)))
const chosen = computed(() => matched.value.filter((row) => usable.value.has(row.shopId) && !off.value.has(row.key)))
const able = computed(() => matched.value.filter((row) => usable.value.has(row.shopId)))
const allOn = computed(() => able.value.length > 0 && chosen.value.length === able.value.length)
watch(filters, () => { at.value = 1 }, { deep: true })
function toggle(key: string) {
  const next = new Set(off.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  off.value = next
}
function toggleAll() {
  const next = new Set(off.value)
  const on = allOn.value
  for (const row of able.value) { if (on) next.add(row.key); else next.delete(row.key) }
  off.value = next
}
/** 这款已经邀约过的、或者平台不让再邀约的：改发私信 */
const invitedBefore = (row: RepeatCandidate) => row.invited.includes(products.value[row.shopId]?.productId || '')
function wayOf(row: RepeatCandidate) {
  if (!products.value[row.shopId]) return { tone: 'neutral', text: t('creatorHub.outreach.repeat.way.pickFirst') }
  if (!usable.value.has(row.shopId)) return { tone: 'neutral', text: t('creatorHub.outreach.repeat.way.expired') }
  if (invitedBefore(row)) return { tone: 'neutral', text: t('creatorHub.outreach.repeat.way.invited') }
  if (page.value?.verdict === 'no') return { tone: 'neutral', text: t('creatorHub.outreach.repeat.way.message') }
  return { tone: 'info', text: t('creatorHub.outreach.repeat.way.invite') }
}
function netText(row: RepeatCandidate) {
  if (!row.net) return '—'
  const text = formatMoneyShort(row.net, shopMoney(props.shops, row.shopId))
  return row.complete === false && row.net > 0 ? t('creatorHub.money.atMost', { money: text }) : text
}

/* ---------- 发送 */
/** 还不知道平台让不让再邀约合作过的人：先发 1 个试 */
const tryFirst = computed(() => !page.value?.verdict && chosen.value.some((row) => !invitedBefore(row)))
const perShop = computed(() => lines.value.map((line) => ({ shop: line.shop, count: chosen.value.filter((row) => row.shopId === line.shop.id).length })).filter((item) => item.count))
const footText = computed(() => (perShop.value.length ? t('creatorHub.outreach.repeat.foot', { list: perShop.value.map((item) => t('creatorHub.outreach.repeat.footShop', { shop: item.shop.name, n: formatCount(item.count) })).join(' · ') }) : t('creatorHub.outreach.repeat.footNone')))
const problems = computed(() => Object.fromEntries((['invite', 'message'] as const).map((kind) => {
  const issue = messageProblem(texts.value[kind], MAX[kind])
  return [kind, issue ? t(`creatorHub.outreach.errors.OUTREACH_MESSAGE_${issue.toUpperCase()}`) : '']
})) as Record<TextKind, string>)
const textBad = computed(() => Boolean(problems.value.invite || problems.value.message))

async function translate(kind: TextKind) {
  const text = texts.value[kind].trim()
  if (!text || translating.value) return
  translating.value = kind
  error.value = ''
  try { chinese.value = { ...chinese.value, [kind]: { of: text, text: await api.outreachChinese({ text }) } } } catch (err) { error.value = creatorHubError(err, t) } finally { translating.value = '' }
}
async function start() {
  if (busy.value || !chosen.value.length || textBad.value || badCommission.value) return
  busy.value = true
  error.value = ''
  try {
    const tasks = await api.repeatStart(JSON.parse(JSON.stringify({
      shops: perShop.value.map(({ shop }) => ({ shopId: shop.id, product: products.value[shop.id], creatorIds: chosen.value.filter((row) => row.shopId === shop.id).map((row) => row.creatorId) })),
      inviteMessage: texts.value.invite.trim(),
      message: texts.value.message.trim(),
    })))
    emit('created', tasks)
  } catch (err) { error.value = creatorHubError(err, t) } finally { busy.value = false }
}
const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => busy.value, content: () => [products.value, [...off.value], texts.value] })
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog co-dlg co-dlg--narrow" role="dialog" aria-modal="true" data-testid="creator-hub-repeat-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Gift :size="19" /></span>
            <div><h2>{{ t('creatorHub.outreach.repeat.title') }}</h2><span class="vg-muted">{{ t('creatorHub.outreach.repeat.sub') }}</span></div>
          </div>
          <button class="vg-icon-btn" :disabled="busy" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>

        <div class="vg-dialog__body">
          <div v-if="!page" class="vg-empty"><Loader2 v-if="loading" :size="22" class="vg-spin" /><button v-else class="vg-btn vg-btn--sm" @click="load">{{ t('creatorHub.actions.retry') }}</button></div>
          <div v-else-if="!page.rows.length" class="vg-empty">
            <span class="vg-empty__icon"><Gift :size="26" /></span>
            <h3>{{ t('creatorHub.outreach.repeat.empty') }}</h3>
            <p>{{ t('creatorHub.outreach.repeat.emptyDesc') }}</p>
          </div>
          <template v-else>
            <div class="cx-shops">
              <template v-for="line in lines" :key="line.shop.id">
                <div class="cx-shop" :data-testid="`creator-hub-repeat-shop-${line.shop.id}`">
                  <img v-if="line.product?.thumb" class="co-thumb" :src="line.product.thumb" alt="" referrerpolicy="no-referrer" />
                  <span v-else class="co-thumb cr-nothumb"><Gem :size="18" /></span>
                  <div v-if="line.product"><b class="vg-ellipsis" :title="line.product.title">{{ line.product.title }}</b><small>{{ [line.shop.name, priceText(line.product, line.shop.id)].filter(Boolean).join(' · ') }}</small></div>
                  <div v-else><b>{{ line.shop.name }}</b><small>{{ t('creatorHub.outreach.repeat.noProduct') }}</small></div>
                  <span v-if="line.expired" class="km-tag danger">{{ t('creatorHub.outreach.repeat.way.expired') }}</span>
                  <template v-else>
                    <label v-if="line.product" class="co-commission" :class="{ 'vg-input--error': badPercent(line.product.commission) }"><span>{{ t('creatorHub.outreach.invite.commission') }}</span><input type="number" min="1" max="80" step="0.5" :value="line.product.commission" :aria-label="t('creatorHub.outreach.invite.commission')" @input="setCommission(line.shop.id, ($event.target as HTMLInputElement).value)" /><span>%</span></label>
                    <button type="button" class="vg-btn vg-btn--sm" :aria-expanded="picking === line.shop.id" :data-testid="`creator-hub-repeat-pick-${line.shop.id}`" @click="openPicker(line.shop.id)">{{ t(line.product ? 'creatorHub.outreach.repeat.change' : 'creatorHub.outreach.repeat.pick') }}</button>
                  </template>
                </div>
                <div v-if="picking === line.shop.id" class="cr-picker">
                  <div class="co-picker__head">
                    <label class="vg-search" style="flex: 1"><Search :size="15" /><input v-model="query" class="vg-input" :placeholder="t('creatorHub.outreach.invite.searchProduct')" @input="onQuery" /></label>
                    <RefreshCw v-if="loadingProducts" :size="14" class="vg-spin vg-muted" />
                  </div>
                  <div class="co-picker__list">
                    <div v-if="!options.length && !loadingProducts" class="co-picker__item vg-muted">{{ t('creatorHub.outreach.invite.noProducts') }}</div>
                    <div v-for="option in options" :key="option.productId" class="co-picker__item">
                      <img v-if="option.thumb" class="co-thumb" :src="option.thumb" alt="" loading="lazy" referrerpolicy="no-referrer" />
                      <span v-else class="co-thumb" />
                      <span class="vg-list__main"><span class="vg-list__title vg-ellipsis">{{ option.title }}</span><span class="vg-list__sub">{{ priceText(option, line.shop.id) }}</span></span>
                      <button type="button" class="vg-btn vg-btn--xs" @click="pick(option)">{{ t('creatorHub.outreach.repeat.use') }}</button>
                    </div>
                  </div>
                </div>
              </template>
            </div>

            <div class="cr-filters">
              <span class="vg-muted">{{ t('creatorHub.outreach.repeat.who') }}</span>
              <button v-for="key in FILTERS" :key="key" type="button" class="co-chip" :class="{ 'is-on': filters[key] }" :aria-pressed="filters[key]" :data-testid="`creator-hub-repeat-filter-${key}`" @click="filters = { ...filters, [key]: !filters[key] }"><Check v-if="filters[key]" :size="13" />{{ filterText(key) }}</button>
            </div>

            <div class="cr-table">
              <table class="vg-table vg-table--compact" data-testid="creator-hub-repeat-table">
                <thead>
                  <tr>
                    <th class="chk"><input type="checkbox" :checked="allOn" :disabled="!able.length" :aria-label="t('creatorHub.outreach.repeat.all')" @change="toggleAll" /></th>
                    <th>{{ t('creatorHub.outreach.repeat.matched', { n: formatCount(matched.length) }) }}</th>
                    <th class="num">{{ t('creatorHub.outreach.repeat.orders') }}</th>
                    <th v-if="hasNet" class="num">{{ t('creatorHub.outreach.repeat.net90') }}</th>
                    <th>{{ t('creatorHub.outreach.repeat.how') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-if="!matched.length"><td :colspan="hasNet ? 5 : 4" class="vg-muted">{{ t('creatorHub.outreach.repeat.nobody') }}</td></tr>
                  <tr v-for="row in paged" :key="row.key">
                    <td class="chk"><input type="checkbox" :checked="usable.has(row.shopId) && !off.has(row.key)" :disabled="!usable.has(row.shopId)" :aria-label="row.nickname || row.handle" @change="toggle(row.key)" /></td>
                    <td>
                      <div class="cr-person">
                        <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" class="vg-avatar" :src="row.avatar" alt="" loading="lazy" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.avatar)" />
                        <span v-else class="vg-avatar">{{ initialOf(row.nickname || row.handle) }}</span>
                        <span class="vg-list__main"><span class="vg-list__title vg-ellipsis">{{ row.nickname || row.handle }}</span><span class="vg-list__sub">{{ t('creatorHub.outreach.repeat.followers', { n: formatCount(row.followers) }) }} · {{ shopName(row.shopId) }}</span></span>
                      </div>
                    </td>
                    <td class="num">{{ t('creatorHub.money.ordersCount', { n: formatCount(row.orders) }) }}</td>
                    <td v-if="hasNet" class="num" :class="{ 'oe-loss': (row.net || 0) < 0 }">{{ netText(row) }}</td>
                    <td><span class="km-tag" :class="wayOf(row).tone">{{ wayOf(row).text }}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
            <ChPager v-if="matched.length > 20" v-model:page="at" v-model:page-size="size" :total="matched.length" />

            <div v-if="tryFirst" class="km-banner warning cr-note" data-testid="creator-hub-repeat-first"><AlertTriangle :size="16" /><div><b>{{ t('creatorHub.outreach.repeat.firstTitle') }}</b><span>{{ t(chosen.length > 1 ? 'creatorHub.outreach.repeat.firstDesc' : 'creatorHub.outreach.repeat.firstOnly', { n: formatCount(chosen.length - 1) }) }}</span></div></div>
            <div v-else-if="page.verdict === 'no'" class="km-banner cr-note"><Info :size="16" /><div><span>{{ t('creatorHub.outreach.repeat.noInvite') }}</span></div></div>

            <div class="co-sect">
              <button type="button" class="co-sect__head" :aria-expanded="showText || textBad" data-testid="creator-hub-repeat-texts" @click="showText = !showText"><MessageSquareText :size="15" class="co-blue" /><b>{{ t('creatorHub.outreach.repeat.texts') }}</b><ChevronDown :size="14" class="cr-arrow" :class="{ 'is-open': showText || textBad }" /></button>
              <div v-if="showText || textBad" class="co-sect__body">
                <div v-for="kind in (['invite', 'message'] as const)" :key="kind" class="cr-text">
                  <div class="co-label"><b>{{ t(`creatorHub.outreach.repeat.text.${kind}`) }}</b><span class="co-right vg-num">{{ texts[kind].length }}/{{ MAX[kind] }}</span></div>
                  <textarea v-model="texts[kind]" class="vg-textarea" rows="3" :maxlength="MAX[kind]" :class="{ 'vg-input--error': problems[kind] }" :aria-label="t(`creatorHub.outreach.repeat.text.${kind}`)" :data-testid="`creator-hub-repeat-text-${kind}`" />
                  <span v-if="problems[kind]" class="vg-field__error">{{ problems[kind] }}</span>
                  <div v-if="chinese[kind]?.of === texts[kind].trim()" class="cx-zh"><Languages :size="14" />{{ chinese[kind]?.text }}</div>
                  <button v-else type="button" class="vg-link cx-zh" :disabled="Boolean(translating) || !texts[kind].trim()" @click="translate(kind)"><RefreshCw v-if="translating === kind" :size="14" class="vg-spin" /><Languages v-else :size="14" />{{ t('creatorHub.multi.chinese') }}</button>
                </div>
              </div>
            </div>
          </template>
          <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><Info :size="16" /><span>{{ error }}</span></div>
        </div>

        <div class="vg-dialog__foot">
          <span class="vg-muted">{{ page?.rows.length ? footText : '' }}</span>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" :disabled="busy" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
            <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--primary" :disabled="busy || !chosen.length || textBad || badCommission" data-testid="creator-hub-repeat-start" @click="start"><RefreshCw v-if="busy" :size="14" class="vg-spin" /><Send v-else :size="14" />{{ tryFirst ? t('creatorHub.outreach.repeat.startFirst') : t('creatorHub.multi.send', { n: formatCount(chosen.length) }) }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
