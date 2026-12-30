<script lang="ts">
/** 总览点过来的跳转只用一次：之后再点「寄样管理」留在上次看的那块 */
let usedPreset = 0
</script>

<script setup lang="ts">
// 寄样：待审 / 待发货 / 催视频 / 全部记录 / 寄样效果 / 履约率 / 样品成本。每页一行筛选加一行小字数据。
import { computed, onActivated, onBeforeUnmount, ref, watch } from 'vue'
import { isOwner } from '@/lib/teamAccess'
import { AlertTriangle, Bot, PackageOpen, RefreshCw, Store } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { usePageLoader } from '@/lib/pageCache'
import type { CreatorHubFulfillmentReport, CreatorHubProductCost, CreatorHubSample, CreatorHubSettings, CreatorHubShop } from '../../../../../shared/creatorHub'
import type { SampleReviewPage } from '../../../../../shared/creatorSamples'
import ChCostsPanel from './ChCostsPanel.vue'
import ChFulfillmentPanel from './ChFulfillmentPanel.vue'
import ChSampleEffect from './ChSampleEffect.vue'
import ChSampleNav from './ChSampleNav.vue'
import ChSampleRecords from './ChSampleRecords.vue'
import ChSampleReview from './ChSampleReview.vue'
import ChSampleRulesDialog from './ChSampleRulesDialog.vue'
import ChSampleShip from './ChSampleShip.vue'
import ChStatLine, { type StatItem } from './ChStatLine.vue'
import { creatorHubError, formatCount, formatDateTime, formatMoney, formatMoneyShort, formatPercent, sumMoney } from './creatorHubFormat'

const SUBS = ['review', 'ship', 'nudge', 'records', 'effect', 'fulfillment', 'costs'] as const
type Sub = (typeof SUBS)[number]
type Tone = 'success' | 'error' | 'info'

const props = defineProps<{
  samples: CreatorHubSample[]
  costs: CreatorHubProductCost[]
  settings: CreatorHubSettings
  shops: CreatorHubShop[]
  showShop: boolean
  report: CreatorHubFulfillmentReport | null
  /** 正在保存成本的商品 */
  savingCost: string
  preset?: { sub?: 'fulfillment' | 'costs'; stage?: string; fulfillment?: string; token: number; who?: string } | null
  /** 顶上选的店；全部店铺时是 undefined */
  shopId?: string
  /** 邀约 / 审核任务有变化就 +1 */
  tick: number
}>()
const emit = defineEmits<{ saveCost: [payload: { id: string; costOverride: number | null }]; open: [shopId: string]; notify: [text: string, tone?: Tone, go?: { label: string; run: () => void }]; goTasks: []; goCosts: []; reload: []; settings: []; saveProductCost: [payload: { shopId: string; productId: string; productTitle?: string; unitCost: number; shippingCost?: number }]; removeProductCost: [id: string] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const SUB_KEY = 'creatorHub.samplesSub'
const sub = ref<Sub>(SUBS.find((key) => key === localStorage.getItem(SUB_KEY)) || 'review')
watch(sub, (value) => localStorage.setItem(SUB_KEY, value))

const page = ref<SampleReviewPage | null>(null)
const { loading, run } = usePageLoader()
/** 第一次就没读到时的原因（有旧内容时只弹提示） */
const failed = ref('')
const syncing = ref(false)
const rulesOpen = ref(false)
/** 发货页里要先选中的阶段（点待办卡片跳过去） */
const shipPreset = ref<{ stage: string; token: number; who?: string } | null>(null)
const recordsPreset = ref<{ stage?: string; fulfillment?: string; token: number } | null>(null)
const reviewPreset = ref<{ expiring: boolean; token: number } | null>(null)
const shop = computed(() => props.shops.find((item) => item.id === props.shopId) || null)
const now = ref(Date.now())

async function load() {
  const shopId = props.shopId
  failed.value = ''
  try {
    await run(`creator:samplesReview:${shopId || ''}`, () => api.samplesReview(shopId), (value) => { page.value = value })
  } catch (err) {
    failed.value = creatorHubError(err, t)
    if (page.value) emit('notify', failed.value, 'error')
  }
}
// 任务有进展时会连着来很多次，攒一下再读
let timer: ReturnType<typeof setTimeout> | null = null
function later() {
  if (timer) return
  timer = setTimeout(() => { timer = null; now.value = Date.now(); void load() }, 800)
}
watch(() => props.shopId, () => { page.value = null; void load() }, { immediate: true })
watch(() => props.tick, later)
// 样品和成本第一次读到时不用再读一遍，后来变了才读
watch([() => props.samples, () => props.costs], (_, [samples, costs]) => { if (samples.length || costs.length) later() })
onBeforeUnmount(() => { if (timer) clearTimeout(timer) })
// 切到别的页再回来：看到哪、勾了谁都还在，数字悄悄更新
let shownOnce = false
onActivated(() => { if (shownOnce) later(); shownOnce = true })

function toShip(stage: 'toShip' | 'awaiting' | 'overdue', who?: string) {
  shipPreset.value = { stage, token: Date.now(), who }
  sub.value = stage === 'toShip' ? 'ship' : 'nudge'
}
watch(() => props.preset?.token, () => {
  if (!props.preset || props.preset.token === usedPreset) return
  usedPreset = props.preset.token
  if (props.preset.sub) sub.value = props.preset.sub
  else if (props.preset.stage === 'pending_review') sub.value = 'review'
  // 「到货没发」「到期没发」到「催视频」就能直接催
  else if (props.preset.stage === 'awaiting' || props.preset.stage === 'overdue' || props.preset.stage === 'toShip') toShip(props.preset.stage, props.preset.who)
  else { recordsPreset.value = { ...props.preset }; sub.value = 'records' }
}, { immediate: true })

const todo = computed(() => page.value?.todo)
const daysTo = (ts?: number) => (ts ? Math.ceil((ts - now.value) / 86_400_000) : 0)
const rules = computed(() => page.value?.rules)
const counts = computed<Partial<Record<Sub, number>>>(() => ({ review: page.value?.counts.pending, ship: todo.value?.toShip, nudge: todo.value ? todo.value.awaiting + todo.value.overdue : undefined, costs: todo.value?.missingCost, records: props.samples.length }))

/** 正在后台审的（点了通过 / 拒绝，还没处理完） */
const working = computed(() => (page.value?.rows || []).filter((row) => row.queued).length)
function goTasks() {
  localStorage.setItem('creatorHub.outreachSub', 'tasks')
  emit('goTasks')
}
/** 审完、催完都留在这一页；想看进度点提示里的按钮 */
const sentStay = (text: string) => emit('notify', text, 'success', { label: t('creatorHub.samples.line.progress'), run: goTasks })

const sampleCost = computed(() => sumMoney(props.report?.creators || [], (item) => item.sampleCost, (item) => item.shopId, props.shops))
const missingCost = computed(() => (props.report?.creators || []).reduce((sum, item) => sum + item.missingCost, 0))
/** 一行小字：要办的在前，寄样总账在后。没读到的先不显示，不当 0 */
const stats = computed<StatItem[]>(() => {
  const out: StatItem[] = []
  const line = (key: string, values?: Record<string, unknown>) => t(`creatorHub.samples.line.${key}`, values || {})
  const todoNow = todo.value
  if (working.value) out.push({ key: 'working', label: line('working'), value: formatCount(working.value), sub: line('unit'), tone: 'good', go: goTasks, testid: 'creator-hub-samples-working' })
  if (todoNow) {
    out.push({ key: 'expiring', label: line('expiring'), value: formatCount(todoNow.expiring), sub: line('unit'), tone: todoNow.expiring ? 'warn' : undefined, title: t('creatorHub.samples.todo.pendingHint'), testid: 'creator-hub-samples-todo-review', go: () => { sub.value = 'review'; reviewPreset.value = { expiring: Boolean(todoNow.expiring), token: Date.now() } } })
    out.push({ key: 'toShip', label: t('creatorHub.samples.todo.toShip'), value: formatCount(todoNow.toShip), sub: todoNow.toShipFirst ? line('shipFirst', { days: Math.max(0, daysTo(todoNow.toShipFirst)) }) : line('unit'), title: t('creatorHub.samples.todo.toShipHint'), go: () => toShip('toShip') })
    out.push({ key: 'awaiting', label: t('creatorHub.samples.todo.awaiting'), value: formatCount(todoNow.awaiting), sub: todoNow.awaitingLate ? line('late', { n: todoNow.awaitingLate }) : line('unit'), tone: todoNow.awaitingLate ? 'warn' : undefined, title: t('creatorHub.samples.todo.awaitingHint'), go: () => toShip('awaiting') })
  }
  const all = props.report?.summary
  if (all) {
    out.push({ key: 'sent', label: line('sent'), value: formatCount(all.shipped), sub: line('unit') })
    out.push({ key: 'posted', label: line('posted'), value: formatCount(all.fulfilled), sub: line('unit') })
    out.push({ key: 'overdue', label: line('overdue'), value: formatCount(all.overdue), sub: line('unit'), tone: all.overdue ? 'warn' : undefined })
    out.push({ key: 'rate', label: t('creatorHub.fulfillment.colRate'), value: formatPercent(all.fulfillmentRate, 0), title: t('creatorHub.fulfillment.rateHint') })
    if (all.shipped > missingCost.value) out.push({ key: 'spent', label: line('spent'), value: formatMoneyShort(sampleCost.value.value, sampleCost.value.currency), title: formatMoney(sampleCost.value.value, sampleCost.value.currency) })
    if (missingCost.value) out.push({ key: 'missing', label: line('missing'), value: formatCount(missingCost.value), sub: todoNow?.missingCost ? line('missingOf', { n: todoNow.missingCost }) : line('unit'), tone: 'warn', title: t('creatorHub.samples.todo.costHint'), go: () => emit('goCosts') })
  }
  // 总账还没读到时，没填成本的商品数照样要看得到
  if (todoNow?.missingCost && (!all || !missingCost.value)) out.push({ key: 'missingProducts', label: t('creatorHub.samples.todo.cost'), value: formatCount(todoNow.missingCost), sub: t('creatorHub.samples.todo.products'), tone: 'warn', title: t('creatorHub.samples.todo.costHint'), go: () => emit('goCosts') })
  return out
})

/** 马上读一遍平台上的待审（只读） */
async function sync() {
  if (!props.shopId || syncing.value) return
  syncing.value = true
  try {
    const result = await api.samplesRefresh(props.shopId)
    emit('notify', t('creatorHub.samples.review.synced', { n: result.pending }), 'success')
    emit('reload')
    await load()
  } catch (err) { emit('notify', creatorHubError(err, t), 'error') } finally { syncing.value = false }
}
function onRulesSaved(enabled: boolean) {
  rulesOpen.value = false
  emit('notify', enabled ? t('creatorHub.samples.rules.savedOn') : t('creatorHub.samples.rules.savedOff'), 'success')
  void load()
}
</script>

<template>
  <div class="vg-stack cs" data-testid="creator-hub-samples">
    <div v-if="shop && page?.platformAuto && rules?.enabled" class="vg-notice vg-notice--warning"><AlertTriangle :size="16" /><span>{{ t('creatorHub.samples.rules.platformOnWarn') }}</span></div>

    <section v-if="sub === 'review' && failed && !page" class="vg-stack">
      <div class="km-subrow"><ChSampleNav v-model="sub" :items="SUBS" :counts="counts" /></div>
      <div class="vg-card vg-card--flush vg-empty" role="alert">
        <span class="vg-empty__icon"><AlertTriangle :size="26" /></span>
        <h3>{{ failed }}</h3>
        <button class="vg-btn vg-btn--sm vg-btn--outline" @click="load"><RefreshCw :size="13" />{{ t('creatorHub.samples.retry') }}</button>
      </div>
    </section>
    <!-- 换一页再回来，筛选、勾选、页码都还在 -->
    <KeepAlive v-else>
      <ChSampleReview
        v-if="sub === 'review'"
        :page="page"
        :loading="loading"
        :shops="shops"
        :shop-id="shopId"
        :samples="samples"
        :show-shop="showShop"
        :preset="reviewPreset"
        @notify="(text, tone) => emit('notify', text, tone)"
        @started="(count) => { sentStay(t('creatorHub.samples.review.startedStay', { n: count })); void load() }"
        @open="(id) => emit('open', id)"
      >
        <template #nav><ChSampleNav v-model="sub" :items="SUBS" :counts="counts" /></template>
        <template #tools>
          <template v-if="shop">
            <button v-if="isOwner()" type="button" class="vg-btn" data-testid="creator-hub-samples-rules" @click="rulesOpen = true"><Bot :size="14" />{{ rules?.enabled ? t('creatorHub.samples.rules.chipOn') : t('creatorHub.samples.rules.chipOff') }}</button>
            <button type="button" class="vg-btn" :disabled="syncing" data-testid="creator-hub-samples-sync" @click="sync"><RefreshCw :size="14" :class="{ 'vg-spin': syncing }" />{{ t('creatorHub.samples.review.sync') }}</button>
          </template>
        </template>
        <template #stats>
          <ChStatLine :items="stats" />
        </template>
        <template #note><template v-if="!shop">{{ t('creatorHub.samples.pickShop') }} · </template><template v-if="shop && page?.autoCheckedAt">{{ t('creatorHub.samples.rules.checkedAt', { time: formatDateTime(page.autoCheckedAt) }) }} · </template>{{ t('creatorHub.samples.line.sorted') }}</template>
      </ChSampleReview>
      <ChSampleShip
        v-else-if="sub === 'ship' || sub === 'nudge'"
        :key="sub"
        :mode="sub"
        :shop-id="shopId"
        :shops="shops"
        :show-shop="showShop"
        :tick="tick"
        :preset="shipPreset"
        @notify="(text, tone) => emit('notify', text, tone)"
        @started="(count) => sentStay(t('creatorHub.samples.ship.sentStay', { n: count }))"
        @open="(id) => emit('open', id)"
      >
        <template #nav><ChSampleNav v-model="sub" :items="SUBS" :counts="counts" /></template>
        <template #stats><ChStatLine :items="stats" /></template>
      </ChSampleShip>
      <ChSampleRecords v-else-if="sub === 'records'" :samples="samples" :costs="costs" :settings="settings" :shops="shops" :shop-id="shopId" :show-shop="showShop" :preset="recordsPreset" @save-cost="(payload) => emit('saveCost', payload)" @open="(id) => emit('open', id)">
        <template #nav><ChSampleNav v-model="sub" :items="SUBS" :counts="counts" /></template>
        <template #stats><ChStatLine :items="stats" /></template>
      </ChSampleRecords>
      <ChSampleEffect v-else-if="sub === 'effect'" :shop-id="shopId" :shops="shops" :show-shop="showShop" :tick="tick" @notify="(text, tone) => emit('notify', text, tone)">
        <template #nav><ChSampleNav v-model="sub" :items="SUBS" :counts="counts" /></template>
      </ChSampleEffect>
      <ChFulfillmentPanel v-else-if="sub === 'fulfillment'" :report="report" :shops="shops" :show-shop="showShop" @settings="emit('settings')">
        <template #nav><ChSampleNav v-model="sub" :items="SUBS" :counts="counts" /></template>
      </ChFulfillmentPanel>
      <ChCostsPanel v-else-if="shop" :key="shop.id" :shop-id="shop.id" :shops="shops" :samples="samples" :costs="costs" :saving="savingCost" @save="(payload) => emit('saveProductCost', payload)" @remove="(id) => emit('removeProductCost', id)">
        <template #nav><ChSampleNav v-model="sub" :items="SUBS" :counts="counts" /></template>
      </ChCostsPanel>
      <div v-else class="vg-stack">
        <div class="km-subrow"><ChSampleNav v-model="sub" :items="SUBS" :counts="counts" /></div>
        <div class="vg-card vg-empty">
          <span class="vg-empty__icon"><Store :size="26" /></span>
          <h3>{{ t('creatorHub.costs.pickShopTitle') }}</h3>
          <p>{{ t('creatorHub.costs.pickShopDesc') }}</p>
        </div>
      </div>
    </KeepAlive>

    <p v-if="(sub === 'review' || sub === 'ship' || sub === 'nudge') && page && report && !samples.length" class="vg-muted cs-hint"><PackageOpen :size="13" /> {{ t('creatorHub.samples.syncFirst') }}</p>

    <ChSampleRulesDialog :open="rulesOpen" :shop="shop" :rules="rules || null" :platform-auto="page?.platformAuto" :approved-today="page?.approvedToday || 0" @close="rulesOpen = false" @saved="onRulesSaved" />
  </div>
</template>
