<script setup lang="ts">
// 审核确认：要通过、要拒绝的逐个列出来（能去掉，拒绝的每个选原因），提醒发货期限和今天的名额。点开始后建一个后台任务，每批最多 5 个。
import { computed, reactive, ref, watch } from 'vue'
import { vNeed } from '@/lib/teamNeed'
import { Check, ClipboardCheck, Coins, Info, Layers, RefreshCw, Truck, X } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { SAMPLE_BATCH_MAX, SAMPLE_REJECT_REASONS, rejectReasonFor, type SampleReason, type SampleRejectReason, type SampleReviewPage, type SampleReviewRow } from '../../../../../shared/creatorSamples'
import { has } from '@/lib/teamAccess'
import ChSampleRecordLine from './ChSampleRecordLine.vue'
import { creatorHubError, formatCount, formatMoney, formatMoneyShort, joinNames, shopMoney, sumMoney } from './creatorHubFormat'
import type { SampleRecord } from './sampleRecords'

const props = defineProps<{
  open: boolean
  title: string
  approve: SampleReviewRow[]
  reject: SampleReviewRow[]
  keep: number
  shops: CreatorHubShop[]
  page: SampleReviewPage | null
  reasonText: (row: SampleReviewRow, reason: SampleReason) => string
  /** 这位达人在本店的寄样记录 */
  recordOf: (row: SampleReviewRow) => SampleRecord
}>()
const emit = defineEmits<{ close: []; started: [count: number] }>()
const { t, locale } = useI18n()
const api = window.api.tiktokCreatorHub

const reasons = reactive<Record<string, SampleRejectReason>>({})
/** 在弹窗里点掉勾的：这次不动 */
const off = ref(new Set<string>())
function toggle(id: string) {
  const next = new Set(off.value)
  if (!next.delete(id)) next.add(id)
  off.value = next
}
const isOn = (row: SampleReviewRow) => !off.value.has(row.sample.applyId)
const approving = computed(() => props.approve.filter(isOn))
const rejecting = computed(() => props.reject.filter(isOn))
const leftOut = computed(() => props.approve.length + props.reject.length - approving.value.length - rejecting.value.length)
/** 软件没建议通过的排前面，先看到 */
const approveList = computed(() => [...props.approve].sort((a, b) => Number(a.verdict === 'approve') - Number(b.verdict === 'approve')))
const flagged = computed(() => approving.value.filter((row) => row.verdict !== 'approve').length)
const reasonsOf = (row: SampleReviewRow) => row.reasons.map((reason) => props.reasonText(row, reason)).filter(Boolean)
const costOf = (row: SampleReviewRow) => (row.cost != null ? formatMoney(row.cost, shopMoney(props.shops, row.sample.shopId)) : has('seeProfit') ? t('creatorHub.samples.noCost') : '')
const busy = ref(false)
const error = ref('')
/** 已经排上队的店：前一个店成了、后一个店出错，再点时只补没成的 */
const started = new Set<string>()
let count = 0
watch(() => props.open, (open) => {
  if (!open) return
  error.value = ''
  off.value = new Set()
  started.clear()
  count = 0
  for (const key of Object.keys(reasons)) delete reasons[key]
  for (const row of props.reject) reasons[row.sample.applyId] = rejectReasonFor(row.reasons)
})

const shopNames = computed(() => [...new Set([...props.approve, ...props.reject].map((row) => props.shops.find((shop) => shop.id === row.sample.shopId)?.name || ''))].filter(Boolean))
const cost = computed(() => {
  const sum = sumMoney(approving.value, (row) => row.cost || 0, (row) => row.sample.shopId, props.shops)
  return approving.value.some((row) => row.cost != null) ? formatMoneyShort(sum.value, sum.currency) : '–'
})
const costMissing = computed(() => has('seeProfit') ? approving.value.filter((row) => row.cost == null).length : 0)
const batches = computed(() => Math.ceil(approving.value.length / SAMPLE_BATCH_MAX) + Math.ceil(rejecting.value.length / SAMPLE_BATCH_MAX))
/** 今天按规则还能通过几个（只在选了一个店时显示） */
const leftToday = computed(() => {
  const max = props.page?.rules?.dailyMax
  if (max == null || !props.page?.rules) return null
  return Math.max(0, max - (props.page.approvedToday || 0))
})

async function start() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    // 选了多个店时每个店一个任务
    const byShop = new Map<string, Array<{ applyId: string; action: 'approve' | 'reject'; reason?: SampleRejectReason }>>()
    for (const row of approving.value) byShop.set(row.sample.shopId, [...(byShop.get(row.sample.shopId) || []), { applyId: row.sample.applyId, action: 'approve' }])
    for (const row of rejecting.value) byShop.set(row.sample.shopId, [...(byShop.get(row.sample.shopId) || []), { applyId: row.sample.applyId, action: 'reject', reason: reasons[row.sample.applyId] || 1 }])
    for (const [shopId, items] of byShop) {
      if (started.has(shopId)) continue
      const approve = items.filter((item) => item.action === 'approve').length
      const task = await api.samplesStart({ shopId, items, name: t('creatorHub.samples.review.taskName', { a: approve, r: items.length - approve }) })
      started.add(shopId)
      count += items.length
    }
    emit('started', count)
  } catch (err) { error.value = creatorHubError(err, t) } finally { busy.value = false }
}

const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => busy.value, content: () => [reasons, [...off.value]] })
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog co-dlg co-dlg--narrow cg-dlg cs-dlg" role="dialog" aria-modal="true" data-testid="creator-hub-sample-review-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><ClipboardCheck :size="19" /></span>
            <div><h2>{{ title }}</h2><span class="co-who">{{ joinNames(shopNames, locale) }}</span></div>
          </div>
          <button class="vg-icon-btn" :disabled="busy" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <div class="co-sum">
            <div class="is-ok"><small><Check :size="13" />{{ t('creatorHub.samples.review.approve') }}</small><b class="vg-num">{{ formatCount(approving.length) }}</b></div>
            <div :class="{ 'is-warn': rejecting.length }"><small><X :size="13" />{{ t('creatorHub.samples.review.reject') }}</small><b class="vg-num">{{ formatCount(rejecting.length) }}</b></div>
            <div><small><Layers :size="13" />{{ t('creatorHub.samples.review.keepCol') }}</small><b class="vg-num">{{ formatCount(keep + leftOut) }}</b></div>
            <div><small><Coins :size="13" />{{ t('creatorHub.samples.colCost') }}</small><b class="vg-num">{{ cost }}</b></div>
          </div>
          <div v-if="costMissing" class="co-pace"><Info :size="15" /><span>{{ t('creatorHub.samples.costMissingHint', { n: costMissing }) }}</span></div>

          <section v-if="approve.length" class="cs-sect" data-testid="creator-hub-sample-approve-list">
            <h4>{{ t('creatorHub.samples.review.approveList') }}<small>{{ t('creatorHub.samples.review.listHint') }}<template v-if="flagged"> · <em class="cg-amber">{{ t('creatorHub.samples.review.flagged', { n: flagged }) }}</em></template></small></h4>
            <div class="cs-people">
              <label v-for="row in approveList" :key="row.sample.applyId" class="cs-people__row" :class="{ 'is-off': !isOn(row) }">
                <input type="checkbox" :checked="isOn(row)" :disabled="busy" @change="toggle(row.sample.applyId)" />
                <span class="vg-list__main">
                  <span class="vg-list__title vg-ellipsis">@{{ row.sample.creatorHandle }}<small class="vg-muted" :title="row.sample.productTitle"> · {{ row.sample.productTitle || row.sample.productId }}</small></span>
                  <span class="vg-list__sub"><ChSampleRecordLine :record="recordOf(row)" :currency="shopMoney(shops, row.sample.shopId)" named /></span>
                </span>
                <span v-if="row.verdict !== 'approve'" class="km-tag cs-people__why" :class="row.verdict === 'reject' ? 'danger' : 'warning'" :title="reasonsOf(row).join('\n')"><span class="vg-ellipsis">{{ t(`creatorHub.samples.verdict.${row.verdict}`) }}<template v-if="reasonsOf(row).length"> · {{ reasonsOf(row)[0] }}</template></span></span>
                <span class="cs-people__cost vg-num">{{ costOf(row) }}</span>
              </label>
            </div>
          </section>

          <section v-if="reject.length" class="cs-sect">
            <h4>{{ t('creatorHub.samples.review.rejectList') }}<small>{{ t('creatorHub.samples.review.listHint') }}</small></h4>
            <div class="cs-people">
            <div v-for="row in reject" :key="row.sample.applyId" class="cs-people__row" :class="{ 'is-off': !isOn(row) }">
              <input type="checkbox" :checked="isOn(row)" :disabled="busy" :aria-label="row.sample.creatorHandle" @change="toggle(row.sample.applyId)" />
              <span class="vg-list__main">
                <span class="vg-list__title vg-ellipsis">@{{ row.sample.creatorHandle }}<template v-if="row.reasons.length"> · {{ reasonText(row, row.reasons[0]) }}</template></span>
                <span class="vg-list__sub vg-ellipsis"><ChSampleRecordLine :record="recordOf(row)" :currency="shopMoney(shops, row.sample.shopId)" named /> · {{ row.sample.productTitle }}</span>
              </span>
              <label class="cs-rejects__why">{{ t('creatorHub.samples.review.reasonLabel') }}
                <select v-model.number="reasons[row.sample.applyId]" class="vg-select vg-select--sm" :disabled="busy || !isOn(row)">
                  <option v-for="code in SAMPLE_REJECT_REASONS" :key="code" :value="code">{{ t(`creatorHub.samples.rejectReason.${code}`) }}</option>
                </select>
              </label>
            </div>
            </div>
            <p class="vg-muted cs-note">{{ t('creatorHub.samples.review.rejectNote') }}</p>
          </section>

          <div v-if="approving.length" class="co-pace"><Truck :size="15" /><span>{{ t('creatorHub.samples.review.shipNote', { n: approving.length }) }}<template v-if="leftToday != null"> {{ t('creatorHub.samples.review.leftToday', { n: leftToday }) }}</template></span></div>
          <div v-if="batches > 1" class="co-pace"><Info :size="15" /><span>{{ t('creatorHub.samples.review.batchNote', { max: SAMPLE_BATCH_MAX, n: batches }) }}</span></div>
          <div v-if="error" class="vg-notice vg-notice--danger"><Info :size="16" /><span>{{ error }}</span></div>
        </div>
        <div class="vg-dialog__foot">
          <span class="co-tip"><Info :size="13" />{{ t('creatorHub.samples.review.checkAfter') }}</span>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn vg-btn--outline" :disabled="busy" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
            <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--primary" :disabled="busy || (!approving.length && !rejecting.length)" data-testid="creator-hub-sample-review-start" @click="start">
              <RefreshCw v-if="busy" :size="14" class="vg-spin" /><Check v-else :size="14" />{{ !rejecting.length ? t('creatorHub.samples.review.approveN', { n: approving.length }) : !approving.length ? t('creatorHub.samples.review.rejectN', { n: rejecting.length }) : t('creatorHub.samples.review.startBtn', { a: approving.length, r: rejecting.length }) }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
