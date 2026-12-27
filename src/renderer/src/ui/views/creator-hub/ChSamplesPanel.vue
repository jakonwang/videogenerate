<script lang="ts">
/** 总览点过来的跳转只用一次：之后再点「寄样管理」留在上次看的那块 */
let usedPreset = 0
</script>

<script setup lang="ts">
// 寄样管理：顶上一排待办，下面分「审核 / 发货与催视频 / 样品效果 / 履约率 / 样品成本 / 全部记录」。
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { isOwner } from '@/lib/teamAccess'
import { AlertTriangle, Bot, Coins, PackageOpen, RefreshCw, Store, Timer, Truck, Video } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { usePageLoader } from '@/lib/pageCache'
import type { CreatorHubFulfillmentReport, CreatorHubProductCost, CreatorHubSample, CreatorHubSettings, CreatorHubShop } from '../../../../../shared/creatorHub'
import type { SampleReviewPage } from '../../../../../shared/creatorSamples'
import ChCostsPanel from './ChCostsPanel.vue'
import ChFulfillmentPanel from './ChFulfillmentPanel.vue'
import ChSampleEffect from './ChSampleEffect.vue'
import ChSampleRecords from './ChSampleRecords.vue'
import ChSampleReview from './ChSampleReview.vue'
import ChSampleRulesDialog from './ChSampleRulesDialog.vue'
import ChSampleShip from './ChSampleShip.vue'
import { creatorHubError, formatCount, formatDateTime } from './creatorHubFormat'

const SUBS = ['review', 'ship', 'effect', 'fulfillment', 'costs', 'records'] as const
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
  preset?: { sub?: 'fulfillment' | 'costs'; stage?: string; fulfillment?: string; token: number } | null
  /** 顶上选的店；全部店铺时是 undefined */
  shopId?: string
  /** 邀约 / 审核任务有变化就 +1 */
  tick: number
}>()
const emit = defineEmits<{ saveCost: [payload: { id: string; costOverride: number | null }]; open: [shopId: string]; notify: [text: string, tone?: Tone]; goTasks: []; goCosts: []; reload: []; settings: []; saveProductCost: [payload: { shopId: string; productId: string; productTitle?: string; unitCost: number; shippingCost?: number }]; removeProductCost: [id: string] }>()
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
const shipPreset = ref<{ stage: string; token: number } | null>(null)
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
watch(() => [props.tick, props.samples], later)
onBeforeUnmount(() => { if (timer) clearTimeout(timer) })

watch(() => props.preset?.token, () => {
  if (!props.preset || props.preset.token === usedPreset) return
  usedPreset = props.preset.token
  if (props.preset.sub) sub.value = props.preset.sub
  else if (props.preset.stage === 'pending_review') sub.value = 'review'
  // 超期的大多已经被平台关掉，「发货与催视频」里只有还开着的；要在全部记录里看才和总览的数对得上
  else { recordsPreset.value = { ...props.preset }; sub.value = 'records' }
}, { immediate: true })

const todo = computed(() => page.value?.todo)
const daysTo = (ts?: number) => (ts ? Math.ceil((ts - now.value) / 86_400_000) : 0)
const rules = computed(() => page.value?.rules)
const counts = computed<Partial<Record<Sub, number>>>(() => ({ review: page.value?.counts.pending, ship: todo.value ? todo.value.toShip + todo.value.awaiting : 0, costs: todo.value?.missingCost, records: props.samples.length }))

function go(target: 'expiring' | 'toShip' | 'awaiting' | 'cost') {
  if (target === 'expiring') { sub.value = 'review'; reviewPreset.value = { expiring: Boolean(todo.value?.expiring), token: Date.now() } }
  else if (target === 'toShip') { sub.value = 'ship'; shipPreset.value = { stage: 'toShip', token: Date.now() } }
  else if (target === 'awaiting') { sub.value = 'ship'; shipPreset.value = { stage: 'awaiting', token: Date.now() } }
  else emit('goCosts')
}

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
    <div class="km-filterrow">
      <div class="vg-seg vg-seg--sm">
        <button v-for="key in SUBS" :key="key" type="button" class="vg-seg__btn" :class="{ 'is-active': sub === key }" :data-testid="`creator-hub-samples-sub-${key}`" @click="sub = key">
          {{ key === 'fulfillment' || key === 'costs' ? t(`creatorHub.tabs.${key}`) : t(`creatorHub.samples.sub.${key}`) }}
          <em v-if="counts[key]" class="cg-n">{{ formatCount(counts[key] || 0) }}</em>
        </button>
      </div>
      <div v-if="sub === 'review' || sub === 'ship'" class="km-filterrow__right">
        <template v-if="shop">
          <span v-if="page?.autoCheckedAt" class="vg-muted cg-synced">{{ t('creatorHub.samples.rules.checkedAt', { time: formatDateTime(page.autoCheckedAt) }) }}</span>
          <button v-if="isOwner()" type="button" class="vg-btn" data-testid="creator-hub-samples-rules" @click="rulesOpen = true"><Bot :size="14" />{{ rules?.enabled ? t('creatorHub.samples.rules.chipOn') : t('creatorHub.samples.rules.chipOff') }}</button>
          <button class="vg-btn" :disabled="syncing" data-testid="creator-hub-samples-sync" @click="sync"><RefreshCw :size="14" :class="{ 'vg-spin': syncing }" />{{ t('creatorHub.samples.review.sync') }}</button>
        </template>
        <span v-else class="cs-hint">{{ t('creatorHub.samples.pickShop') }}</span>
      </div>
    </div>

    <!-- 待办 -->
    <div v-if="sub === 'review' || sub === 'ship'" class="cg-quota cs-todo">
      <button type="button" class="cg-q cs-todo__card" :class="{ 'is-warn': (todo?.expiring || 0) > 0 }" data-testid="creator-hub-samples-todo-review" @click="go('expiring')">
        <small><Timer :size="13" />{{ t('creatorHub.samples.todo.pending') }}</small>
        <b class="vg-num">{{ todo ? formatCount(todo.pending) : '–' }}<span> {{ t('creatorHub.samples.todo.unit') }}</span></b>
        <p v-if="todo?.expiring" class="cg-amber">{{ t('creatorHub.samples.todo.expiring', { n: todo.expiring }) }}</p>
        <p v-else>{{ t('creatorHub.samples.todo.pendingHint') }}</p>
      </button>
      <button type="button" class="cg-q cs-todo__card" @click="go('toShip')">
        <small><Truck :size="13" />{{ t('creatorHub.samples.todo.toShip') }}</small>
        <b class="vg-num">{{ todo ? formatCount(todo.toShip) : '–' }}<span> {{ t('creatorHub.samples.todo.unit') }}</span></b>
        <p v-if="todo?.toShipFirst">{{ t('creatorHub.samples.todo.toShipFirst', { days: Math.max(0, daysTo(todo.toShipFirst)) }) }}</p>
        <p v-else>{{ t('creatorHub.samples.todo.toShipHint') }}</p>
      </button>
      <button type="button" class="cg-q cs-todo__card" :class="{ 'is-warn': (todo?.awaitingLate || 0) > 0 }" @click="go('awaiting')">
        <small><Video :size="13" />{{ t('creatorHub.samples.todo.awaiting') }}</small>
        <b class="vg-num">{{ todo ? formatCount(todo.awaiting) : '–' }}<span> {{ t('creatorHub.samples.todo.unit') }}</span></b>
        <p :class="{ 'cg-amber': todo?.awaitingLate }">{{ todo?.awaitingLate ? t('creatorHub.samples.todo.awaitingLate', { n: todo.awaitingLate }) : t('creatorHub.samples.todo.awaitingHint') }}</p>
      </button>
      <button type="button" class="cg-q cs-todo__card" @click="go('cost')">
        <small><Coins :size="13" />{{ t('creatorHub.samples.todo.cost') }}</small>
        <b class="vg-num">{{ todo ? formatCount(todo.missingCost) : '–' }}<span> {{ t('creatorHub.samples.todo.products') }}</span></b>
        <p>{{ t('creatorHub.samples.todo.costHint') }}</p>
      </button>
    </div>

    <div v-if="shop && page?.platformAuto && rules?.enabled" class="vg-notice vg-notice--warning"><AlertTriangle :size="16" /><span>{{ t('creatorHub.samples.rules.platformOnWarn') }}</span></div>

    <section v-if="sub === 'review' && failed && !page" class="vg-card vg-card--flush">
      <div class="vg-empty" role="alert">
        <span class="vg-empty__icon"><AlertTriangle :size="26" /></span>
        <h3>{{ failed }}</h3>
        <button class="vg-btn vg-btn--sm vg-btn--outline" @click="load"><RefreshCw :size="13" />{{ t('creatorHub.samples.retry') }}</button>
      </div>
    </section>
    <ChSampleReview
      v-else-if="sub === 'review'"
      :page="page"
      :loading="loading"
      :shops="shops"
      :show-shop="showShop"
      :preset="reviewPreset"
      @notify="(text, tone) => emit('notify', text, tone)"
      @started="emit('goTasks')"
      @changed="load"
      @open="(id) => emit('open', id)"
    />
    <ChSampleShip
      v-else-if="sub === 'ship'"
      :shop-id="shopId"
      :shops="shops"
      :show-shop="showShop"
      :tick="tick"
      :preset="shipPreset"
      @notify="(text, tone) => emit('notify', text, tone)"
      @started="emit('goTasks')"
      @open="(id) => emit('open', id)"
    />
    <ChSampleEffect v-else-if="sub === 'effect'" :shop-id="shopId" :shops="shops" :show-shop="showShop" :tick="tick" @notify="(text, tone) => emit('notify', text, tone)" />
    <ChFulfillmentPanel v-else-if="sub === 'fulfillment'" :report="report" :shops="shops" :show-shop="showShop" @settings="emit('settings')" />
    <template v-else-if="sub === 'costs'">
      <ChCostsPanel v-if="shop" :shop-id="shop.id" :shops="shops" :samples="samples" :costs="costs" :saving="savingCost" @save="(payload) => emit('saveProductCost', payload)" @remove="(id) => emit('removeProductCost', id)" />
      <div v-else class="vg-card vg-empty">
        <span class="vg-empty__icon"><Store :size="26" /></span>
        <h3>{{ t('creatorHub.costs.pickShopTitle') }}</h3>
        <p>{{ t('creatorHub.costs.pickShopDesc') }}</p>
      </div>
    </template>
    <ChSampleRecords v-else :samples="samples" :costs="costs" :settings="settings" :shops="shops" :shop-id="shopId" :show-shop="showShop" :preset="recordsPreset" @save-cost="(payload) => emit('saveCost', payload)" @open="(id) => emit('open', id)" />

    <p v-if="(sub === 'review' || sub === 'ship') && page && !samples.length" class="vg-muted cs-hint"><PackageOpen :size="13" /> {{ t('creatorHub.samples.syncFirst') }}</p>

    <ChSampleRulesDialog :open="rulesOpen" :shop="shop" :rules="rules || null" :platform-auto="page?.platformAuto" :approved-today="page?.approvedToday || 0" @close="rulesOpen = false" @saved="onRulesSaved" />
  </div>
</template>
