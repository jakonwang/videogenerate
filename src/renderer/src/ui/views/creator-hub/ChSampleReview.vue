<script setup lang="ts">
// 审核：每个待审申请给建议（按自动审核规则算），每行能直接通过 / 拒绝，勾选多个一起处理。
import { computed, ref, watch } from 'vue'
import { isOwner } from '@/lib/teamAccess'
import { vNeed } from '@/lib/teamNeed'
import { Check, ClipboardCheck, ExternalLink, Search, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { SAMPLE_EXPIRING_MS, type SampleReason, type SampleReviewPage, type SampleReviewRow, type SampleVerdict } from '../../../../../shared/creatorSamples'
import { brokenAvatars } from './brokenAvatars'
import ChPager from './ChPager.vue'
import ChSkuThumb from './ChSkuThumb.vue'
import ChSampleReviewDialog from './ChSampleReviewDialog.vue'
import { initialOf, formatCount, formatDate, formatMoney, formatPercent, shopMoney, sumMoney } from './creatorHubFormat'

type Tone = 'success' | 'error' | 'info'
const props = defineProps<{ page: SampleReviewPage | null; loading?: boolean; shops: CreatorHubShop[]; showShop: boolean; preset?: { expiring: boolean; token: number } | null }>()
const emit = defineEmits<{ notify: [text: string, tone?: Tone]; started: []; changed: []; open: [shopId: string] }>()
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
watch([verdict, expiringOnly, query], () => { pageNo.value = 1 })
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
const money = (row: SampleReviewRow, value: number) => formatMoney(value, shopMoney(props.shops, row.sample.shopId))
function reasonText(row: SampleReviewRow, reason: SampleReason) {
  switch (reason.code) {
    case 'followers': return t('creatorHub.samples.reason.followers', { min: formatCount(reason.min) })
    case 'gmv': return reason.value > 0 ? t('creatorHub.samples.reason.gmv', { min: money(row, reason.min) }) : t('creatorHub.samples.reason.noGmv')
    case 'platformRate': return t('creatorHub.samples.reason.platformRate', { rate: formatPercent(reason.value, 0) })
    case 'noVideo': return t('creatorHub.samples.reason.noVideo', { n: reason.value })
    case 'blocked': return t('creatorHub.samples.reason.blocked')
    case 'cost': return t('creatorHub.samples.reason.cost', { max: money(row, reason.max) })
    case 'costMissing': return t('creatorHub.samples.reason.costMissing')
    case 'dailyMax': return t('creatorHub.samples.reason.dailyMax', { max: reason.max })
    case 'cannotApprove': return t('creatorHub.samples.reason.cannotApprove')
    case 'levelC': return t('creatorHub.samples.reason.levelC')
  }
  return ''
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
const pickedRows = computed(() => rows.value.filter((row) => picked.value.has(row.sample.applyId) && !row.queued))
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
  const free = rows.value.filter((row) => !row.queued)
  open(free.filter((row) => row.verdict === 'approve'), free.filter((row) => row.verdict === 'reject'), free.filter((row) => row.verdict === 'review').length, t('creatorHub.samples.review.bySuggestion'))
}
function onStarted(count: number) {
  dialog.value = null
  picked.value = new Set()
  emit('notify', t('creatorHub.samples.review.started', { n: count }), 'success')
  emit('changed')
  emit('started')
}
</script>

<template>
  <section class="vg-card vg-card--flush cg-card" data-testid="creator-hub-sample-review">
    <div class="cg-fbar">
      <div class="vg-seg vg-seg--sm">
        <button v-for="key in (['all', 'approve', 'reject', 'review'] as const)" :key="key" type="button" class="vg-seg__btn" :class="{ 'is-active': verdict === key }" @click="verdict = key">
          {{ t(`creatorHub.samples.verdictTab.${key}`) }}<em class="cg-n">{{ formatCount(key === 'all' ? page?.counts.pending || 0 : page?.counts[key] || 0) }}</em>
        </button>
      </div>
      <button type="button" class="co-chip" :class="{ 'is-on': expiringOnly }" @click="expiringOnly = !expiringOnly">{{ t('creatorHub.samples.review.expiringOnly') }}<template v-if="page?.counts.expiring"> · {{ page.counts.expiring }}</template></button>
      <label class="vg-search" style="margin-left: auto; width: 240px"><Search :size="15" /><input v-model="query" class="vg-input" :placeholder="t('creatorHub.samples.review.search')" /></label>
      <button class="vg-btn vg-btn--sm vg-btn--soft" :disabled="!rows.some((row) => !row.queued && row.verdict !== 'review')" data-testid="creator-hub-sample-by-suggestion" @click="bySuggestion"><ClipboardCheck :size="13" />{{ t('creatorHub.samples.review.bySuggestion') }}</button>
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
              <th>{{ t('creatorHub.samples.review.colVerdict') }}</th>
              <th v-if="showShop">{{ t('creatorHub.samples.colShop') }}</th>
              <th>{{ t('creatorHub.samples.review.colApply') }}</th>
              <th class="num">{{ t('creatorHub.samples.review.colFollowers') }}</th>
              <th class="num">{{ t('creatorHub.samples.review.colGmv') }}</th>
              <th class="num">{{ t('creatorHub.samples.colPlatformRate') }}</th>
              <th class="num">{{ t('creatorHub.samples.colCost') }}</th>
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
                  <div class="vg-list__main"><span class="vg-list__title" :title="row.sample.creatorNickname">{{ row.sample.creatorNickname || row.sample.creatorHandle }}</span><span class="vg-list__sub">@{{ row.sample.creatorHandle }}</span></div>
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
              <td class="cs-verdict">
                <span v-if="row.queued" class="vg-pill vg-pill--blue">{{ t(`creatorHub.samples.review.queued.${row.queued}`) }}</span>
                <template v-else>
                  <span class="vg-pill" :class="verdictTone[row.verdict]">{{ t(`creatorHub.samples.verdict.${row.verdict}`) }}</span>
                  <small v-if="row.reasons.length" class="vg-muted" :title="row.reasons.map((reason) => reasonText(row, reason)).join('；')">{{ reasonText(row, row.reasons[0]) }}</small>
                </template>
              </td>
              <td v-if="showShop" class="vg-muted">{{ shops.find((item) => item.id === row.sample.shopId)?.name || '-' }}</td>
              <td class="ch-nowrap"><div class="cg-acc"><b class="vg-num">{{ formatDate(row.sample.createdAt).slice(5) }}</b><small :class="isExpiring(row) ? 'cg-amber' : 'vg-muted'">{{ leftText(row) }}</small></div></td>
              <td class="num vg-num">{{ formatCount(row.sample.followers || 0) }}</td>
              <td class="num vg-num">{{ row.sample.creatorGmvText || '-' }}</td>
              <td class="num vg-num">{{ formatPercent(row.sample.platformFulfillmentRate, 0) }}</td>
              <td class="num vg-num ch-nowrap">{{ row.cost != null ? money(row, row.cost) : t('creatorHub.samples.noCost') }}</td>
              <td class="ch-nowrap">
                <template v-if="!row.queued">
                  <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm" :data-testid="`creator-hub-sample-approve-${row.sample.applyId}`" @click="open([row], [], 0)"><Check :size="12" />{{ t('creatorHub.samples.review.approve') }}</button>
                  <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm cs-reject" @click="open([], [row], 0)"><X :size="12" />{{ t('creatorHub.samples.review.reject') }}</button>
                </template>
                <button v-if="isOwner()" class="vg-icon-btn" :title="t('creatorHub.shops.openBackend')" @click="emit('open', row.sample.shopId)"><ExternalLink :size="14" /></button>
              </td>
            </tr>
            <tr v-if="!paged.length"><td :colspan="showShop ? 11 : 10" class="vg-table__empty">{{ t('creatorHub.samples.noMatch') }}</td></tr>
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
      @close="dialog = null"
      @started="onStarted"
    />
  </section>
</template>
