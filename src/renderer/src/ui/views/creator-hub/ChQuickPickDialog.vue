<script setup lang="ts">
// 快速选前 N 个：按当前筛选在后台一页页读平台，边读边排除，够数就停。关掉弹窗也继续读，读完自动选中。
import PageQueue from '../../components/PageQueue.vue'
import { isOwner } from '@/lib/teamAccess'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { AlertTriangle, Ban, Clock, Filter, Globe, History, ShieldAlert, X, Zap } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import { MARKET_PICK_MAX, type CreatorHubExclusions, type CreatorHubMarketQuery, type CreatorHubMarketSort, type CreatorHubPickProgress } from '../../../../../shared/creatorHubFind'
import { creatorHubError, formatCount, formatDuration } from './creatorHubFormat'

const props = defineProps<{ open: boolean; shop: CreatorHubShop | null; query: CreatorHubMarketQuery | null; rules: CreatorHubExclusions; condition: string; template?: string }>()
const emit = defineEmits<{ close: []; picked: [rows: CreatorHubPoolRow[]] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const QUICK = [100, 500, 1000, 2000, 5000]
const SORTS = computed<CreatorHubMarketSort[]>(() => [...(props.query?.goods?.length ? ['fit' as const] : []), 'fulfillment', 'gmv', 'units', 'avgViews', 'engagement', 'followers'])
/** 平台每次 20 人，每次约 1.2 秒（含间隔） */
const SECONDS_PER_READ = 1.2

const count = ref(500)
const sort = ref<CreatorHubMarketSort>('gmv')
const progress = ref<CreatorHubPickProgress | null>(null)
const error = ref('')
const needsVerify = ref(false)
/** 平台要拖滑块：打开这个店的后台让用户自己拖（软件不替人过验证），拖完再点开始，已读到的人不用重读 */
async function openVerify() {
  if (!props.shop) return
  try { await window.api.tiktokCreatorHub.openBackend({ id: props.shop.id, path: 'affiliate/creator' }) } catch (err) { error.value = creatorHubError(err, t) }
}
let timer: ReturnType<typeof setInterval> | null = null

const running = computed(() => progress.value?.status === 'running')
const finished = computed(() => progress.value && progress.value.status !== 'running')
/** 粗估：按排除 20% 算要读几次平台 */
const estimateReads = computed(() => Math.ceil(Math.max(1, Math.min(MARKET_PICK_MAX, count.value || 0)) / 20 / 0.8))
const estimateSeconds = computed(() => Math.round(estimateReads.value * SECONDS_PER_READ))
const percent = computed(() => {
  const value = progress.value
  if (!value) return 0
  if (value.status !== 'running') return 100
  return Math.min(99, Math.round((value.picked / Math.max(1, value.target)) * 100))
})
const remainSeconds = computed(() => {
  const value = progress.value
  if (!value || value.status !== 'running') return 0
  const left = Math.max(0, value.target - value.picked)
  const keptRate = value.picked + value.excluded > 0 ? value.picked / (value.picked + value.excluded) : 0.8
  return Math.round((left / 20 / Math.max(0.1, keptRate)) * SECONDS_PER_READ)
})
const rulesText = computed(() => {
  const parts: string[] = []
  if (props.rules.contactedDays) parts.push(t('creatorHub.find.ex.contacted', { days: props.rules.contactedDays }))
  if (props.rules.platformInvited) parts.push(t('creatorHub.find.ex.platformInvited'))
  if (props.rules.connected) parts.push(t('creatorHub.find.ex.connected'))
  if (props.rules.blocked) parts.push(t('creatorHub.find.ex.blocked'))
  if (props.rules.otherShopDays) parts.push(t('creatorHub.find.ex.otherShop', { days: props.rules.otherShopDays }))
  return parts.join('、') || t('creatorHub.find.pick.noRules')
})

async function poll() {
  const shop = props.shop
  if (!shop) return
  try {
    const value = await api.marketPickProgress(shop.id)
    // 等的时候换了店：这个店的人不能进到另一个店的选中里
    if (props.shop?.id !== shop.id) return
    progress.value = value
    if (value && value.status !== 'running') {
      stopPolling()
      if (value.status === 'failed' && value.error) {
        error.value = creatorHubError(value.error, t)
        needsVerify.value = value.error.includes('MARKET_VERIFY')
      }
      const rows = await api.marketPickResult(shop.id)
      if (rows.length && props.shop?.id === shop.id) emit('picked', rows)
    }
  } catch (err) { error.value = creatorHubError(err, t); stopPolling() }
}
function startPolling() {
  stopPolling()
  timer = setInterval(() => { void poll() }, 1000)
}
function stopPolling() {
  if (timer) clearInterval(timer)
  timer = null
}

async function start() {
  const shop = props.shop
  if (!shop || !props.query || running.value) return
  error.value = ''
  needsVerify.value = false
  try {
    progress.value = await api.marketPickStart({ query: { ...JSON.parse(JSON.stringify(props.query)), sort: sort.value }, rules: { ...props.rules }, count: Math.max(1, Math.min(MARKET_PICK_MAX, Math.round(count.value || 0))) })
    startPolling()
  } catch (err) { error.value = creatorHubError(err, t) }
}
async function stop() {
  if (props.shop) await api.marketPickStop(props.shop.id).catch(() => undefined)
}

watch(() => props.open, async (open) => {
  if (!open || !props.shop) return
  error.value = ''
  needsVerify.value = false
  sort.value = props.query?.sort && SORTS.value.includes(props.query.sort) ? props.query.sort : 'gmv'
  // 之前在读的话接着看进度
  const value = await api.marketPickProgress(props.shop.id).catch(() => null)
  progress.value = value?.status === 'running' ? value : null
  if (value?.status === 'running') startPolling()
})
// 关掉弹窗也继续问进度（读完要自动选中）
onBeforeUnmount(stopPolling)

const { dialogEl, requestClose } = useChDialog({ close: () => emit('close') })
</script>

<template>
  <Teleport to="body">
    <div v-if="open && shop" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog cf-dlg ch-page" role="dialog" aria-modal="true" data-testid="creator-hub-quick-pick-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Zap :size="19" /></span>
            <div>
              <h2>{{ t('creatorHub.find.pick.title') }}</h2>
              <span class="co-who"><Globe :size="13" />{{ t('creatorHub.find.src.market') }}<template v-if="template"> · {{ t('creatorHub.find.tpl') }}「{{ template }}」</template></span>
            </div>
          </div>
          <button class="vg-icon-btn" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <div class="co-label"><b>{{ t('creatorHub.find.pick.howMany') }}</b></div>
          <div class="cf-bignum">
            <input v-model.number="count" class="vg-input vg-num" type="number" min="1" :max="MARKET_PICK_MAX" :disabled="running" :aria-label="t('creatorHub.find.pick.howMany')" />
            <span class="vg-muted">{{ t('creatorHub.find.pick.people') }}</span>
            <div class="cf-qk"><button v-for="n in QUICK" :key="n" type="button" class="cf-chip" :class="{ 'is-on': count === n }" :disabled="running" @click="count = n">{{ n }}</button></div>
          </div>
          <div class="co-label"><b>{{ t('creatorHub.find.pick.byWhat') }}</b></div>
          <div class="co-chips"><button v-for="item in SORTS" :key="item" type="button" class="cf-chip" :class="{ 'is-on': sort === item }" :disabled="running" @click="sort = item">{{ t(`creatorHub.find.pick.sort.${item}`) }}</button></div>
          <div class="cf-rules">
            <div><Filter :size="14" style="color: var(--km-brand-text)" /><span>{{ t('creatorHub.find.pick.byFilter') }}{{ condition }}</span></div>
            <div><Ban :size="14" style="color: var(--vg-amber)" /><span>{{ t('creatorHub.find.pick.autoSkip') }}{{ rulesText }}</span></div>
            <div><History :size="14" style="color: var(--vg-blue)" /><span>{{ t('creatorHub.find.pick.reads', { reads: estimateReads }) }}</span><em>{{ t('creatorHub.find.pick.about', { time: formatDuration(estimateSeconds, t) }) }}</em></div>
          </div>
          <div class="cf-pace"><ShieldAlert :size="16" /><span>{{ t('creatorHub.find.pick.quotaNote') }}</span></div>
          <div v-if="progress" class="cf-progress" :class="{ 'is-failed': progress.status === 'failed' }" data-testid="creator-hub-quick-pick-progress">
            <div class="cf-progress__row">
              <span>
                <b><PageQueue v-if="running" name="market-pick" :cancel="false">{{ t('creatorHub.find.pick.reading', { pages: progress.pages }) }}</PageQueue><template v-else>{{ t(`creatorHub.find.pick.status.${progress.status}`) }}</template></b>
                <template v-if="running && progress.waiting"> · {{ t('creatorHub.find.pick.waiting') }}</template>
                <template v-if="running && (progress.batch || 1) > 1"> · {{ t('creatorHub.find.pick.batch', { batch: progress.batch, batches: progress.batches }) }}</template>
                · {{ t('creatorHub.find.pick.progress', { picked: formatCount(progress.picked), excluded: formatCount(progress.excluded) }) }}
              </span>
              <span v-if="running" class="vg-muted">{{ t('creatorHub.find.pick.left', { time: formatDuration(remainSeconds, t) }) }}</span>
              <span v-else-if="!progress.hasMore && progress.picked < progress.target" class="vg-muted">{{ t('creatorHub.find.pick.noMore') }}</span>
            </div>
            <div class="cf-progress__bar"><u :style="{ width: `${percent}%` }" /></div>
          </div>
          <div v-if="error" class="vg-notice vg-notice--danger cf-alert" role="alert"><AlertTriangle :size="16" /><span>{{ error }}</span><em><button v-if="needsVerify && isOwner()" class="vg-btn vg-btn--sm vg-btn--primary" @click="openVerify">{{ t('creatorHub.find.verify') }}</button></em></div>
        </div>
        <div class="vg-dialog__foot">
          <span class="co-tip"><Clock :size="13" />{{ t('creatorHub.find.pick.closeNote') }}</span>
          <div class="vg-dialog__foot-actions">
            <button v-if="running" class="vg-btn" @click="stop">{{ t('creatorHub.find.pick.stop') }}</button>
            <button v-else-if="finished" class="vg-btn" @click="requestClose">{{ t('creatorHub.actions.close') }}</button>
            <button class="vg-btn vg-btn--primary" :disabled="running || !count" data-testid="creator-hub-quick-pick-start" @click="start"><Zap :size="14" />{{ running ? t('creatorHub.find.pick.running') : t('creatorHub.find.pick.start', { count: formatCount(Math.min(MARKET_PICK_MAX, count || 0)) }) }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
