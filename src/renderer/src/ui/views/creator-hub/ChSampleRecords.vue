<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { brokenAvatars } from './brokenAvatars'
import { ExternalLink, Package, Pencil, Search } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubProductCost, CreatorHubSample, CreatorHubSettings, CreatorHubShop } from '../../../../../shared/creatorHub'
import { classifySample, sampleCostParts, sampleDeadline } from '../../../../../shared/creatorHubFulfillment'
import { lowMoney, moneyInputText, parseMoneyInput } from '../../../../../shared/moneyInput'
import ChMoneyInput from './ChMoneyInput.vue'
import ChSkuThumb from './ChSkuThumb.vue'
import ChPager from './ChPager.vue'
import { initialOf, SAMPLE_STAGES, formatCount, formatDate, formatMoney, formatPercent, fulfillmentTone, rateTone, shopMoney, stageTone } from './creatorHubFormat'

const props = defineProps<{ samples: CreatorHubSample[]; costs: CreatorHubProductCost[]; settings: CreatorHubSettings; shops: CreatorHubShop[]; shopId?: string; showShop: boolean; preset?: { stage?: string; fulfillment?: string; token: number } | null }>()
const emit = defineEmits<{ saveCost: [payload: { id: string; costOverride: number | null }]; open: [shopId: string] }>()
const { t } = useI18n()

const filters = reactive({ q: '', stage: 'all', fulfillment: 'all' })
const page = ref(1)
const pageSize = ref(20)
const editing = ref('')
const editValue = ref('')
const now = Date.now()

// 算账用的成本（别处填过的进价也算上）；没读到前先用「样品成本」页填的
const bookCosts = ref<CreatorHubProductCost[] | null>(null)
let costSeq = 0
watch(() => [props.shopId, props.costs, props.samples], async () => {
  const id = ++costSeq
  try {
    const value = await window.api.tiktokCreatorHub.sampleCosts(props.shopId)
    if (id === costSeq) bookCosts.value = value
  } catch { if (id === costSeq) bookCosts.value = null }
}, { immediate: true })
const costMap = computed(() => new Map((bookCosts.value || props.costs).map((item) => [item.id, item])))
const shopNames = computed(() => new Map(props.shops.map((item) => [item.id, item.name])))

const rows = computed(() => props.samples.map((sample) => {
  const parts = sampleCostParts(sample, costMap.value)
  return {
    sample,
    state: classifySample(sample, props.settings, now),
    // 还没送到：平台没开始倒计时，估的日子不拿出来吓人
    deadline: !sample.fulfillmentExpireAt && sample.stage !== 'awaiting_content' && sample.stage !== 'completed' ? undefined : sampleDeadline(sample, props.settings),
    cost: parts?.total,
    noShipping: Boolean(parts) && sample.costOverride == null && parts!.shipping == null,
  }
}))

const stageCounts = computed(() => {
  const counts: Record<string, number> = { all: rows.value.length }
  for (const row of rows.value) counts[row.sample.stage] = (counts[row.sample.stage] || 0) + 1
  return counts
})

const filtered = computed(() => {
  const q = filters.q.trim().toLowerCase()
  return rows.value.filter(({ sample, state }) => {
    if (filters.stage !== 'all' && sample.stage !== filters.stage) return false
    if (filters.fulfillment !== 'all' && state !== filters.fulfillment) return false
    if (q && !`${sample.creatorHandle} ${sample.creatorNickname} ${sample.productTitle} ${sample.productId} ${sample.applyId}`.toLowerCase().includes(q)) return false
    return true
  })
})
const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
watch(filters, () => { page.value = 1 })
watch(() => props.preset?.token, () => {
  if (!props.preset) return
  filters.stage = props.preset.stage || 'all'
  filters.fulfillment = props.preset.fulfillment || 'all'
  filters.q = ''
}, { immediate: true })

function daysLeft(deadline: number) {
  return Math.ceil((deadline - now) / 86_400_000)
}

/** 打开时框里的数（单独改过的，或按商品算出来的）：没改过就不存 */
const editSaved = ref<number | undefined>()
/** 提醒过「偏小」的那个写法：同样的内容再确认一次才存 */
const asked = ref<string | null>(null)
const editor = ref<HTMLElement[]>([])
const readEdit = (sample: CreatorHubSample) => parseMoneyInput(editValue.value, shopMoney(props.shops, sample.shopId), editSaved.value)
function lowOf(sample: CreatorHubSample) {
  const read = readEdit(sample)
  if (read.state !== 'ok' || read.value === editSaved.value) return null
  const others = [...costMap.value.values()].flatMap((item) => (item.shopId === sample.shopId && item.productId !== sample.productId ? [item.unitCost + item.shippingCost] : []))
  return lowMoney(read.value, { others, price: sample.skuPrice, currency: shopMoney(props.shops, sample.shopId) })
}
function startEdit(sample: CreatorHubSample, current?: number) {
  // 上一个还有话要说（看不懂、偏小）：先别关掉它
  if (editing.value && paged.value.some((row) => row.sample.id === editing.value)) return
  editing.value = sample.id
  asked.value = null
  editSaved.value = sample.costOverride ?? current
  editValue.value = moneyInputText(editSaved.value, shopMoney(props.shops, sample.shopId))
  void nextTick(() => editor.value[0]?.querySelector('input')?.select())
}
/** sure：按了回车或「就按这个存」；只是点到别处的，偏小时只提醒、不存 */
function commitEdit(sample: CreatorHubSample, sure = false) {
  if (editing.value !== sample.id) return
  const read = readEdit(sample)
  // 看不懂：留在这里让人改（Esc 放弃）
  if (read.state === 'bad') return
  if (read.state === 'ok' && read.value !== editSaved.value && lowOf(sample) && !(sure && asked.value === editValue.value)) { asked.value = editValue.value; return }
  editing.value = ''
  if (read.state === 'empty') {
    // 清空 = 取消单独改，回到商品的成本
    if (sample.costOverride != null) emit('saveCost', { id: sample.id, costOverride: null })
    return
  }
  if (read.value !== editSaved.value) emit('saveCost', { id: sample.id, costOverride: read.value })
}
</script>

<template>
  <div class="vg-stack" data-testid="creator-hub-sample-records">
    <div class="km-filterrow">
      <slot name="nav" />
      <select v-model="filters.stage" class="vg-select" :aria-label="t('creatorHub.samples.stageFilter')">
        <option value="all">{{ t('creatorHub.samples.allStages') }} ({{ stageCounts.all || 0 }})</option>
        <option v-for="stage in SAMPLE_STAGES" :key="stage" :value="stage">{{ t(`creatorHub.stage.${stage}`) }} ({{ stageCounts[stage] || 0 }})</option>
      </select>
      <select v-model="filters.fulfillment" class="vg-select" :aria-label="t('creatorHub.samples.fulfillmentFilter')">
        <option value="all">{{ t('creatorHub.samples.allFulfillment') }}</option>
        <option value="overdue">{{ t('creatorHub.fulfillmentState.overdue') }}</option>
        <option value="pending">{{ t('creatorHub.fulfillmentState.pending') }}</option>
        <option value="fulfilled">{{ t('creatorHub.fulfillmentState.fulfilled') }}</option>
      </select>
      <div class="km-filterrow__right">
        <div class="vg-search">
          <Search :size="15" />
          <input v-model="filters.q" class="vg-input" :placeholder="t('creatorHub.samples.search')" />
        </div>
      </div>
    </div>

    <slot name="stats" />

    <section class="vg-card vg-card--flush">
      <div v-if="!samples.length" class="vg-empty">
        <span class="vg-empty__icon"><Package :size="26" /></span>
        <h3>{{ t('creatorHub.samples.emptyTitle') }}</h3>
        <p>{{ t('creatorHub.samples.emptyDesc') }}</p>
      </div>
      <template v-else>
        <div class="ch-table-scroll">
          <table class="cs-sticky vg-table vg-table--compact">
            <thead>
              <tr>
                <th>{{ t('creatorHub.samples.colCreator') }}</th>
                <th>{{ t('creatorHub.samples.colProduct') }}</th>
                <th v-if="showShop">{{ t('creatorHub.samples.colShop') }}</th>
                <th>{{ t('creatorHub.samples.colStage') }}</th>
                <th>{{ t('creatorHub.samples.colApplied') }}</th>
                <th>{{ t('creatorHub.samples.colDeadline') }}</th>
                <th>{{ t('creatorHub.samples.colFulfillment') }}</th>
                <th class="num">{{ t('creatorHub.samples.colPlatformRate') }}</th>
                <th class="num">{{ t('creatorHub.samples.colCost') }}</th>
                <th>{{ t('creatorHub.samples.colActions') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="{ sample, state, deadline, cost, noShipping } in paged" :key="sample.id">
                <td>
                  <div class="ch-person">
                    <img v-if="sample.creatorAvatar && !brokenAvatars.has(sample.creatorAvatar)" class="vg-avatar" :src="sample.creatorAvatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(sample.creatorAvatar)" />
                    <span v-else class="vg-avatar">{{ initialOf(sample.creatorNickname || sample.creatorHandle) }}</span>
                    <div class="vg-list__main">
                      <span class="vg-list__title" :title="sample.creatorNickname">{{ sample.creatorNickname || sample.creatorHandle }}</span>
                      <span class="vg-list__sub">@{{ sample.creatorHandle }} · {{ t('creatorHub.samples.followers', { count: formatCount(sample.followers) }) }}</span>
                    </div>
                  </div>
                </td>
                <td>
                  <div class="ch-person">
                    <ChSkuThumb :src="sample.skuImage" />
                    <div class="vg-list__main ch-product">
                      <span class="vg-list__title" :title="sample.productTitle">{{ sample.productTitle || sample.productId }}</span>
                      <span class="vg-list__sub">{{ sample.skuDesc || sample.skuId }}</span>
                    </div>
                  </div>
                </td>
                <td v-if="showShop" class="vg-muted">{{ shopNames.get(sample.shopId) || '-' }}</td>
                <td><span class="vg-pill" :class="stageTone(sample.stage) && `vg-pill--${stageTone(sample.stage)}`">{{ t(`creatorHub.stage.${sample.stage}`) }}</span></td>
                <td class="vg-num ch-nowrap">{{ formatDate(sample.createdAt) }}</td>
                <td class="vg-num ch-nowrap">
                  <template v-if="deadline == null">{{ state === 'pending' ? t('creatorHub.samples.ship.deadlineOnArrival') : '–' }}</template>
                  <template v-else-if="state === 'pending'">{{ t('creatorHub.samples.daysLeft', { days: daysLeft(deadline) }) }}</template>
                  <template v-else-if="state === 'overdue'"><span class="ch-error-line">{{ t('creatorHub.samples.daysOver', { days: -daysLeft(deadline) }) }}</span></template>
                  <template v-else>{{ formatDate(deadline) }}</template>
                </td>
                <td><span class="vg-pill vg-pill--dot" :class="fulfillmentTone(state) && `vg-pill--${fulfillmentTone(state)}`">{{ t(`creatorHub.fulfillmentState.${state}`) }}</span></td>
                <td class="num"><b class="vg-num cl-rate" :class="sample.platformFulfillmentRate != null ? `is-${rateTone(sample.platformFulfillmentRate)}` : 'is-none'">{{ sample.platformFulfillmentRate != null ? formatPercent(sample.platformFulfillmentRate) : t('creatorHub.find.rate.unknown') }}</b></td>
                <td class="num ch-nowrap">
                  <div v-if="editing === sample.id" ref="editor" class="cr-edit">
                    <ChMoneyInput
                      v-model="editValue"
                      :currency="shopMoney(shops, sample.shopId)"
                      :saved="editSaved"
                      :low="lowOf(sample)"
                      :asking="asked === editValue"
                      :aria-label="t('creatorHub.samples.colCost')"
                      :placeholder="t('creatorHub.samples.costPlaceholder')"
                      @keyup.enter="commitEdit(sample, true)"
                      @keyup.esc="editing = ''"
                      @blur="commitEdit(sample)"
                    />
                    <button v-if="asked === editValue && lowOf(sample)" class="vg-btn vg-btn--sm" @mousedown.prevent @click="commitEdit(sample, true)">{{ t('creatorHub.costInput.confirm') }}</button>
                  </div>
                  <button v-else class="ch-cost-btn" :title="t('creatorHub.samples.editCost')" @click="startEdit(sample, cost)">
                    <span :class="{ 'vg-muted': cost == null }">{{ cost == null ? t('creatorHub.samples.noCost') : formatMoney(cost, shopMoney(shops, sample.shopId)) }}</span>
                    <small v-if="noShipping" class="vg-muted">{{ t('creatorHub.samples.noShipping') }}</small>
                    <small v-if="sample.costOverride != null" class="vg-chip">{{ t('creatorHub.samples.override') }}</small>
                    <Pencil :size="12" />
                  </button>
                </td>
                <td><button class="vg-icon-btn" :title="t('creatorHub.shops.openBackend')" @click="emit('open', sample.shopId)"><ExternalLink :size="15" /></button></td>
              </tr>
              <tr v-if="!paged.length"><td :colspan="showShop ? 10 : 9" class="vg-table__empty">{{ t('creatorHub.samples.noMatch') }}</td></tr>
            </tbody>
          </table>
        </div>
        <div class="ch-pager-wrap"><ChPager v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" /></div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.cr-edit { display: inline-flex; flex-direction: column; align-items: flex-end; gap: 6px; }
</style>
