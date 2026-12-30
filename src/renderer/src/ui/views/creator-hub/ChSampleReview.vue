<script setup lang="ts">
// 审核：每个待审申请给建议（按自动审核规则算），每行能直接通过 / 拒绝，勾选多个一起处理。
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { isOwner } from '@/lib/teamAccess'
import { vNeed } from '@/lib/teamNeed'
import { Check, ClipboardCheck, ExternalLink, Search, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubSample, CreatorHubShop } from '../../../../../shared/creatorHub'
import { SAMPLE_EXPIRING_MS, type SampleReason, type SampleReviewPage, type SampleReviewRow, type SampleVerdict } from '../../../../../shared/creatorSamples'
import { brokenAvatars } from './brokenAvatars'
import ChPager from './ChPager.vue'
import ChSkuThumb from './ChSkuThumb.vue'
import ChSampleRecordLine from './ChSampleRecordLine.vue'
import ChSampleReviewDialog from './ChSampleReviewDialog.vue'
import { initialOf, formatCount, formatDate, formatMoney, formatPercent, rateTone, sampleReasonText, shopMoney, sumMoney } from './creatorHubFormat'
import { useSampleRecords } from './sampleRecords'

type Tone = 'success' | 'error' | 'info'
const props = defineProps<{ page: SampleReviewPage | null; loading?: boolean; shops: CreatorHubShop[]; shopId?: string; samples: CreatorHubSample[]; showShop: boolean; preset?: { expiring: boolean; token: number } | null }>()
const emit = defineEmits<{ notify: [text: string, tone?: Tone]; started: [count: number]; open: [shopId: string] }>()
const { t } = useI18n()

const verdict = ref<'all' | SampleVerdict>('all')
const expiringOnly = ref(false)
const query = ref('')
const pageNo = ref(1)
const pageSize = ref(20)
const picked = ref(new Set<string>())
const dialog = ref<{ approve: SampleReviewRow[]; reject: SampleReviewRow[]; keep: number; title: string } | null>(null)
const now = computed(() => (props.page ? Date.now() : 0))

watch(() => props.preset?.token, () => {
  if (!props.preset) return
  expiringOnly.value = props.preset.expiring
  verdict.value = 'all'
}, { immediate: true })

const rows = computed(() => props.page?.rows || [])
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return rows.value.filter((row) => {
    if (verdict.value !== 'all' && row.verdict !== verdict.value) return false
    if (expiringOnly.value && !isExpiring(row)) return false
    const s = row.sample
    if (q && !`${s.creatorHandle} ${s.creatorNickname} ${s.productTitle} ${s.productId} ${s.applyId}`.toLowerCase().includes(q)) return false
    return true
  })
})
const paged = computed(() => filtered.value.slice((pageNo.value - 1) * pageSize.value, pageNo.value * pageSize.value))

/* 换筛选、搜索后，看不见的不会被一起处理：操作条和弹窗只认当前筛选里的，停一下再把看不见的勾去掉（搜索打字时不来回丢）；翻页不去 */
let pruneTimer: ReturnType<typeof setTimeout> | null = null
watch([verdict, expiringOnly, query], () => {
  pageNo.value = 1
  if (pruneTimer) clearTimeout(pruneTimer)
  pruneTimer = setTimeout(() => {
    pruneTimer = null
    const kept = filtered.value.filter((row) => picked.value.has(row.sample.applyId)).map((row) => row.sample.applyId)
    const gone = picked.value.size - kept.length
    if (!gone) return
    picked.value = new Set(kept)
    emit('notify', t('creatorHub.samples.review.dropped', { n: gone }), 'info')
  }, 800)
})
onBeforeUnmount(() => { if (pruneTimer) clearTimeout(pruneTimer) })
/* 本店记录：列表出来后再读，慢或者读不到都不影响审核 */
const records = useSampleRecords(() => props.shopId)
watch(() => props.page, (page) => { if (page?.rows.length) void records.load() }, { immediate: true })
/** 每位达人在本店的全部申请，用来认「第一次要样品」 */
const known = computed(() => {
  const map = new Map<string, CreatorHubSample[]>()
  for (const sample of props.samples) {
    const key = `${sample.shopId}:${sample.creatorId}`
    const list = map.get(key)
    if (list) list.push(sample)
    else map.set(key, [sample])
  }
  return map
})
const recordOf = (row: SampleReviewRow) => records.recordOf(row.sample, known.value.get(`${row.sample.shopId}:${row.sample.creatorId}`))
// 列表刷新后，已经不在待审里的勾选去掉
watch(rows, (list) => {
  const ids = new Set(list.filter((row) => !row.queued).map((row) => row.sample.applyId))
  picked.value = new Set([...picked.value].filter((id) => ids.has(id)))
})

function isExpiring(row: SampleReviewRow) {
  return row.expireAt != null && row.expireAt > now.value && row.expireAt - now.value < SAMPLE_EXPIRING_MS
}
function leftText(row: SampleReviewRow) {
  if (!row.expireAt) return ''
  const hours = (row.expireAt - now.value) / 3_600_000
  // 超过 7 天平台还挂着的：不知道哪天取消，别说「明天」
  if (hours < 0) return t('creatorHub.samples.review.over7')
  if (hours <= 24) return t('creatorHub.samples.review.cancelTomorrow')
  return t('creatorHub.samples.review.daysLeft', { days: Math.ceil(hours / 24) })
}
const shopName = (row: SampleReviewRow) => props.shops.find((item) => item.id === row.sample.shopId)?.name || '-'
const money = (row: SampleReviewRow, value: number) => formatMoney(value, shopMoney(props.shops, row.sample.shopId))
function reasonText(row: SampleReviewRow, reason: SampleReason) {
  return sampleReasonText(reason, t, (value) => money(row, value))
}
const verdictTone: Record<SampleVerdict, string> = { approve: 'vg-pill--green', reject: 'vg-pill--red', review: 'vg-pill--amber' }

const selectable = computed(() => paged.value.filter((row) => !row.queued))
const allPicked = computed(() => selectable.value.length > 0 && selectable.value.every((row) => picked.value.has(row.sample.applyId)))
function toggle(id: string) {
  const next = new Set(picked.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  picked.value = next
}
function toggleAll() {
  const next = new Set(picked.value)
  if (allPicked.value) for (const row of selectable.value) next.delete(row.sample.applyId)
  else for (const row of selectable.value) next.add(row.sample.applyId)
  picked.value = next
}
const pickedRows = computed(() => filtered.value.filter((row) => picked.value.has(row.sample.applyId) && !row.queued))
const pickedSummary = computed(() => {
  const list = pickedRows.value
  const allApprove = list.length > 0 && list.every((row) => row.verdict === 'approve')
  const cost = sumMoney(list, (row) => row.cost || 0, (row) => row.sample.shopId, props.shops)
  return { allApprove, cost: list.some((row) => row.cost != null) ? formatMoney(cost.value, cost.currency) : '', costMissing: list.filter((row) => row.cost == null).length }
})

function open(approve: SampleReviewRow[], reject: SampleReviewRow[], keep = 0, title = t('creatorHub.samples.review.dlgTitle')) {
  if (!approve.length && !reject.length) return
  dialog.value = { approve, reject, keep, title }
}
function bySuggestion() {
  const free = filtered.value.filter((row) => !row.queued)
  open(free.filter((row) => row.verdict === 'approve'), free.filter((row) => row.verdict === 'reject'), free.filter((row) => row.verdict === 'review').length, t('creatorHub.samples.review.bySuggestion'))
}
function onStarted(count: number) {
  dialog.value = null
  picked.value = new Set()
  emit('started', count)
}
</script>

<template>
  <div class="vg-stack cs-page" data-testid="creator-hub-sample-review">
    <div class="km-subrow">
      <slot name="nav" />
      <div class="km-subrow__right">
        <button type="button" class="vg-btn vg-btn--soft" :disabled="!filtered.some((row) => !row.queued && row.verdict !== 'review')" :title="t('creatorHub.samples.review.suggestTip', { n: filtered.length })" data-testid="creator-hub-sample-by-suggestion" @click="bySuggestion"><ClipboardCheck :size="14" />{{ t('creatorHub.samples.review.bySuggestion') }}</button>
        <slot name="tools" />
      </div>
    </div>
    <slot name="stats" />

    <section class="vg-card vg-card--flush cg-card">
    <div class="km-tablebar">
        <label class="vg-search"><Search :size="15" /><input v-model="query" class="vg-input" :placeholder="t('creatorHub.samples.review.search')" /></label>
      <label class="cs-pick"><span>{{ t('creatorHub.samples.review.colVerdict') }}</span>
        <select v-model="verdict" class="vg-select" data-testid="creator-hub-sample-verdict">
          <option value="all">{{ t('creatorHub.samples.verdictTab.any') }} {{ formatCount(page?.counts.pending || 0) }}</option>
          <option v-for="key in (['approve', 'reject', 'review'] as const)" :key="key" :value="key">{{ t(`creatorHub.samples.verdictTab.${key}`) }} {{ formatCount(page?.counts[key] || 0) }}</option>
        </select>
      </label>
      <button type="button" class="km-filter__item" :class="{ 'is-on': expiringOnly }" :aria-pressed="expiringOnly" @click="expiringOnly = !expiringOnly">{{ t('creatorHub.samples.review.expiringOnly') }}<b v-if="page?.counts.expiring">{{ page.counts.expiring }}</b></button>
      <span class="km-tablebar__note"><slot name="note" /></span>
    </div>
    <div v-if="!rows.length" class="vg-empty">
      <span class="vg-empty__icon"><ClipboardCheck :size="26" /></span>
      <h3>{{ !page ? t('creatorHub.samples.review.loading') : t('creatorHub.samples.review.emptyTitle') }}</h3>
      <p v-if="page">{{ t('creatorHub.samples.review.emptyDesc') }}</p>
    </div>
    <template v-else>
      <div class="ch-table-scroll">
        <table class="cs-sticky vg-table vg-table--compact cs-table">
          <thead>
            <tr>
              <th class="cs-check"><input type="checkbox" :checked="allPicked" :aria-label="t('creatorHub.samples.review.pickAll')" @change="toggleAll" /></th>
              <th>{{ t('creatorHub.samples.colCreator') }}</th>
              <th>{{ t('creatorHub.samples.colProduct') }}</th>
              <th class="num">{{ t('creatorHub.samples.review.colGmv') }}</th>
              <th class="num">{{ t('creatorHub.samples.review.colPlays') }}</th>
              <th class="num">{{ t('creatorHub.samples.colPlatformRate') }}</th>
              <th>{{ t('creatorHub.samples.record.col') }}</th>
              <th class="num">{{ t('creatorHub.samples.review.colOne') }}</th>
              <th>{{ t('creatorHub.samples.review.colVerdict') }}</th>
              <th>{{ t('creatorHub.samples.review.colApply') }}</th>
              <th>{{ t('creatorHub.samples.colActions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in paged" :key="row.sample.id" :class="{ 'is-picked': picked.has(row.sample.applyId) }">
              <td class="cs-check"><input type="checkbox" :disabled="Boolean(row.queued)" :checked="picked.has(row.sample.applyId)" @change="toggle(row.sample.applyId)" /></td>
              <td>
                <div class="ch-person">
                  <img v-if="row.sample.creatorAvatar && !brokenAvatars.has(row.sample.creatorAvatar)" class="vg-avatar" :src="row.sample.creatorAvatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.sample.creatorAvatar)" />
                  <span v-else class="vg-avatar">{{ initialOf(row.sample.creatorNickname || row.sample.creatorHandle) }}</span>
                  <div class="vg-list__main"><span class="vg-list__title" :title="row.sample.creatorNickname">{{ row.sample.creatorNickname || row.sample.creatorHandle }}</span><span class="vg-list__sub">@{{ row.sample.creatorHandle }}<template v-if="showShop"> · {{ shopName(row) }}</template> · {{ t('creatorHub.samples.followers', { count: formatCount(row.sample.followers || 0) }) }}</span></div>
                </div>
              </td>
              <td>
                <div class="ch-person">
                  <ChSkuThumb :src="row.sample.skuImage" />
                  <div class="vg-list__main ch-product">
                    <span class="vg-list__title" :title="row.sample.productTitle">{{ row.sample.productTitle || row.sample.productId }}</span>
                    <span class="vg-list__sub">{{ row.sample.skuDesc || row.sample.skuId }}<template v-if="row.sample.commissionRate != null"> · {{ t('creatorHub.samples.review.commission', { rate: formatPercent(row.sample.commissionRate, 0) }) }}</template></span>
                  </div>
                </div>
              </td>
              <td class="num vg-num ch-nowrap">{{ row.sample.creatorGmvText || t('creatorHub.samples.review.gmvHidden') }}</td>
              <td class="num ch-nowrap"><div class="cl-two"><b class="vg-num" :class="{ 'vg-muted': row.medianViews == null }">{{ row.medianViews != null ? formatCount(row.medianViews) : t('creatorHub.find.rate.unknown') }}</b><small v-if="row.avgViews != null">{{ t('creatorHub.samples.review.avgPlays', { n: formatCount(row.avgViews) }) }}</small></div></td>
              <td class="num"><b class="vg-num cl-rate" :class="row.sample.platformFulfillmentRate != null ? `is-${rateTone(row.sample.platformFulfillmentRate)}` : 'is-none'">{{ row.sample.platformFulfillmentRate != null ? formatPercent(row.sample.platformFulfillmentRate, 0) : t('creatorHub.find.rate.unknown') }}</b></td>
              <td class="ch-nowrap"><ChSampleRecordLine :record="recordOf(row)" :currency="shopMoney(shops, row.sample.shopId)" /></td>
              <td class="num vg-num ch-nowrap">{{ row.cost != null ? money(row, row.cost) : t('creatorHub.samples.noCost') }}</td>
              <td class="cs-verdict">
                <span v-if="row.queued" class="vg-pill vg-pill--blue">{{ t(`creatorHub.samples.review.queued.${row.queued}`) }}</span>
                <template v-else>
                  <span class="vg-pill" :class="verdictTone[row.verdict]">{{ t(`creatorHub.samples.verdict.${row.verdict}`) }}</span>
                  <small v-if="row.reasons.length" class="vg-muted" :title="row.reasons.map((reason) => reasonText(row, reason)).join('；')">{{ reasonText(row, row.reasons[0]) }}</small>
                </template>
              </td>
              <td class="ch-nowrap"><div class="cl-two"><b :class="{ 'cg-amber': isExpiring(row) }">{{ leftText(row) }}</b><small class="vg-num">{{ t('creatorHub.samples.review.applyAt', { date: formatDate(row.sample.createdAt).slice(5) }) }}</small></div></td>
              <td class="ch-nowrap">
                <template v-if="!row.queued">
                  <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm" :data-testid="`creator-hub-sample-approve-${row.sample.applyId}`" @click="open([row], [], 0)"><Check :size="12" />{{ t('creatorHub.samples.review.approve') }}</button>
                  <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm cs-reject" @click="open([], [row], 0)"><X :size="12" />{{ t('creatorHub.samples.review.reject') }}</button>
                </template>
                <button v-if="isOwner()" class="vg-icon-btn" :title="t('creatorHub.shops.openBackend')" @click="emit('open', row.sample.shopId)"><ExternalLink :size="14" /></button>
              </td>
            </tr>
            <tr v-if="!paged.length"><td :colspan="11" class="vg-table__empty">{{ t('creatorHub.samples.noMatch') }}</td></tr>
          </tbody>
        </table>
      </div>
      <div class="ch-pager-wrap"><ChPager v-model:page="pageNo" v-model:page-size="pageSize" :total="filtered.length" /></div>
      <div v-if="pickedRows.length" class="cg-actbar" data-testid="creator-hub-sample-actbar">
        <b>{{ t('creatorHub.samples.review.picked', { n: pickedRows.length }) }}</b>
        <span class="vg-muted"><template v-if="pickedSummary.allApprove">{{ t('creatorHub.samples.review.allApprove') }}</template><template v-if="pickedSummary.cost"><template v-if="pickedSummary.allApprove"> · </template>{{ t('creatorHub.samples.review.costAbout', { cost: pickedSummary.cost }) }}</template><template v-if="pickedSummary.costMissing"><template v-if="pickedSummary.allApprove || pickedSummary.cost"> · </template>{{ t('creatorHub.samples.costMissingN', { n: pickedSummary.costMissing }) }}</template></span>
        <div class="cg-actbar__r">
          <button class="vg-btn vg-btn--sm vg-btn--ghost" @click="picked = new Set()">{{ t('creatorHub.samples.review.clearPick') }}</button>
          <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm vg-btn--outline cs-reject" @click="open([], pickedRows, 0)"><X :size="13" />{{ t('creatorHub.samples.review.reject') }}</button>
          <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm vg-btn--primary" data-testid="creator-hub-sample-approve-picked" @click="open(pickedRows, [], 0)"><Check :size="13" />{{ t('creatorHub.samples.review.approveN', { n: pickedRows.length }) }}</button>
        </div>
      </div>
    </template>

    <ChSampleReviewDialog
      :open="Boolean(dialog)"
      :title="dialog?.title || ''"
      :approve="dialog?.approve || []"
      :reject="dialog?.reject || []"
      :keep="dialog?.keep || 0"
      :shops="shops"
      :page="page"
      :reason-text="reasonText"
      :record-of="recordOf"
      @close="dialog = null"
      @started="onStarted"
    />
    </section>
  </div>
</template>
