<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, reactive, ref, watch } from 'vue'
import {
  ArrowLeft, ArrowRight, Banknote, Box, CalendarDays, ChevronDown, Download, Eye, Filter, LayoutGrid, List, MoreHorizontal,
  MousePointerClick, Pencil, Percent, Play, Plus, RotateCcw, ShoppingCart, Trash2, Tv, Undo2,
} from 'lucide-vue-next'
import type { ProductResearchLiveTestRecord } from '../../../../../shared/productResearch'
import { useSchemeWorkspace } from './useSchemeWorkspace'
import PrPager from './PrPager.vue'
import { vFloatMenu } from './floatMenu'
import PrThumb from './PrThumb.vue'
import PrLiveTestDialog from './PrLiveTestDialog.vue'
import PrConfirmDialog from './PrConfirmDialog.vue'
import {
  CONCLUSIONS, conclusionMeta, downloadCsv, formatDate, formatDay, formatNumber, formatPercent, marketOf, ratio, safeFileName,
} from './productResearchUtils'

const ws = useSchemeWorkspace()
const { scheme, liveTestRecords, candidateRows, productEdits, resultMap } = ws

const filters = reactive({ conclusion: 'all', from: '', to: '' })
const tab = ref<'list' | 'board'>('list')
const page = ref(1)
const pageSize = ref(10)
const checked = ref<string[]>([])
const dialogOpen = ref(false)
const editing = ref<ProductResearchLiveTestRecord | null>(null)
const rowMenu = ref('')
const batchMenu = ref(false)
const confirmDelete = ref<string[] | null>(null)

const currency = computed(() => marketOf(scheme.value?.market).currency || '本币')

/** 可测试商品：已保留的候选商品；若尚未保留任何商品，则退回全部候选商品。 */
const testableProducts = computed(() => {
  const kept = new Set(productEdits.value.filter((item) => item.kept).map((item) => item.resultId))
  const keptRows = candidateRows.value.filter((item) => kept.has(item.id))
  return keptRows.length ? keptRows : candidateRows.value
})

const codes = computed(() => new Map(productEdits.value.map((item) => [item.resultId, item.code || ''])))
const codeOf = (id: string) => codes.value.get(id) || ''

const filtered = computed(() => {
  const from = filters.from ? new Date(`${filters.from}T00:00:00`).getTime() : 0
  const to = filters.to ? new Date(`${filters.to}T23:59:59`).getTime() : 0
  return liveTestRecords.value
    .filter((item) => {
      if (filters.conclusion === 'none' && item.conclusion) return false
      if (filters.conclusion !== 'all' && filters.conclusion !== 'none' && item.conclusion !== filters.conclusion) return false
      if (from && item.updatedAt < from) return false
      if (to && item.updatedAt > to) return false
      return true
    })
    .sort((a, b) => b.revenue - a.revenue)
})
const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const allChecked = computed(() => filtered.value.length > 0 && filtered.value.every((item) => checked.value.includes(item.id)))

watch(filters, () => { page.value = 1 }, { deep: true })
watch(liveTestRecords, (list) => {
  const ids = new Set(list.map((item) => item.id))
  checked.value = checked.value.filter((id) => ids.has(id))
}, { deep: true })

const stats = computed(() => {
  const list = filtered.value
  const sum = (key: 'sessions' | 'views' | 'clicks' | 'orders' | 'revenue') => list.reduce((total, item) => total + (Number(item[key]) || 0), 0)
  const views = sum('views')
  const clicks = sum('clicks')
  const orders = sum('orders')
  const weightedRefund = orders ? list.reduce((total, item) => total + item.refundRate * item.orders, 0) / orders : 0
  return {
    products: new Set(list.map((item) => item.resultId)).size,
    sessions: sum('sessions'),
    views,
    clicks,
    orders,
    revenue: sum('revenue'),
    ctr: ratio(clicks, views),
    cvr: ratio(orders, clicks),
    refund: weightedRefund * 100,
  }
})

function toggleAll() {
  checked.value = allChecked.value ? [] : filtered.value.map((item) => item.id)
}

function openNew() {
  if (!testableProducts.value.length) {
    ws.notify(ut('k_44ca749339fd'), 'error')
    return
  }
  editing.value = null
  dialogOpen.value = true
}
function openEdit(record: ProductResearchLiveTestRecord) {
  rowMenu.value = ''
  editing.value = record
  dialogOpen.value = true
}
// ===== 直播后台回填 =====
const hasLive = Boolean(window.api.liveAccounts)
const filling = ref(false)
/** 按款号把方案创建以后的直播数据填进测试记录；人工改过的项不动 */
async function fillFromLive() {
  filling.value = true
  try {
    const live = await window.api.liveAccounts.overview({ since: scheme.value?.createdAt || 0 })
    if (!live.accounts.length) { ws.notify(ut('k_fa5b21515619'), 'error'); return }
    const byCode = new Map(live.codes.filter((item) => item.currency === currency.value).map((item) => [item.code, item]))
    let added = 0
    let updated = 0
    let kept = 0
    for (const product of testableProducts.value) {
      const data = byCode.get(codeOf(product.id))
      if (!data) continue
      const next = { sessions: data.sessions, views: data.exposures, clicks: data.clicks, orders: data.orders, revenue: Math.round(data.gmv) }
      const record = liveTestRecords.value.find((item) => item.resultId === product.id)
      if (!record) {
        ws.upsertTestRecord({ resultId: product.id, ...next, refundRate: 0, hostFeedback: '', conclusion: '', auto: { ...next, at: Date.now() } })
        added += 1
        continue
      }
      if (!record.auto) { kept += 1; continue }
      const patch: Partial<typeof next> = {}
      for (const key of Object.keys(next) as Array<keyof typeof next>) if (record[key] === record.auto[key]) patch[key] = next[key]
      const { schemeId: _scheme, updatedAt: _time, ...rest } = record
      ws.upsertTestRecord({ ...rest, ...patch, auto: { ...record.auto, ...next, at: Date.now() } })
      updated += 1
    }
    if (!added && !updated && !kept) ws.notify(testableProducts.value.some((item) => codeOf(item.id)) ? ut('k_cd4a9907f8e7') : ut('k_197ef5f2605a'))
    else ws.notify(`已填入：新增 ${added} 条，更新 ${updated} 条${kept ? `，${kept} 条是手工记录没有动` : ''}`, 'success')
  } catch (error) {
    ws.notify(ut('k_bfe9f96ffe2f', [error instanceof Error ? error.message : String(error)]), 'error')
  } finally {
    filling.value = false
  }
}

function saveRecord(draft: Parameters<typeof ws.upsertTestRecord>[0]) {
  ws.upsertTestRecord(draft)
  dialogOpen.value = false
  ws.notify(draft.id ? ut('k_c3729c1ac338') : ut('k_d0c62c4d5df5'), 'success')
}

function setConclusion(ids: string[], conclusion: ProductResearchLiveTestRecord['conclusion']) {
  batchMenu.value = false
  rowMenu.value = ''
  if (!ids.length) { ws.notify(ut('k_850a69b7d993')); return }
  ws.setConclusion(ids, conclusion)
  ws.notify(ut('k_0d7d10437181', [ids.length]), 'success')
}

function doDelete() {
  if (!confirmDelete.value) return
  ws.removeTestRecords(confirmDelete.value)
  ws.notify(ut('k_47fdf64ae902', [confirmDelete.value.length]))
  confirmDelete.value = null
}

function exportData() {
  if (!filtered.value.length) { ws.notify(ut('k_f03598d30ae3')); return }
  downloadCsv(`${safeFileName(scheme.value?.name || '选品')}_直播测试`, ['序号', '商品名称', '款号', '测试场次', '曝光人数', '点击人数', '成交订单', `成交金额(${currency.value})`, '点击率', '转化率', '退款/负反馈率', '主播反馈', '测试结论', '更新时间'],
    filtered.value.map((item, index) => {
      const result = resultMap.value.get(item.resultId)
      return [index + 1, result?.title || item.resultId, codeOf(item.resultId), item.sessions, item.views, item.clicks, item.orders, item.revenue,
        formatPercent(ratio(item.clicks, item.views)), formatPercent(ratio(item.orders, item.clicks)), formatPercent(item.refundRate * 100), item.hostFeedback, conclusionMeta(item.conclusion)?.label || '未下结论', formatDate(item.updatedAt)]
    }))
}

function conclusionTone(value: string) {
  return value === 'excellent' ? 'green' : value === 'potential' ? 'amber' : value === 'observe' ? 'blue' : value === 'eliminate' ? 'red' : ''
}

const boardColumns = computed(() => [
  ...CONCLUSIONS.map((item) => ({ key: item.value as string, label: item.label, icon: item.icon, tone: conclusionTone(item.value) })),
  { key: '', label: ut('k_dd50d1fd4ff2'), icon: '…', tone: '' },
].map((column) => ({ ...column, items: filtered.value.filter((item) => (item.conclusion || '') === column.key) })))

const concluded = computed(() => liveTestRecords.value.filter((item) => item.conclusion).length)
const today = formatDay(Date.now())
</script>

<template>
  <div class="slt">
    <section class="prd-card slt-main">
      <div class="prd-section-head">
        <h2><Tv :size="22" />{{ ut('k_14438a30145f') }}</h2>
        <p>{{ ut('k_cdc2df3a5e9a') }}</p>
        <div class="prd-section-head__right">
          <label class="slt-filter"><Filter :size="13" />{{ ut('k_62e951a692ff') }}
            <select v-model="filters.conclusion" class="prd-select prd-select--sm">
              <option value="all">{{ ut('k_1a4c26d92d7d') }}</option>
              <option v-for="item in CONCLUSIONS" :key="item.value" :value="item.value">{{ item.label }}</option>
              <option value="none">{{ ut('k_dd50d1fd4ff2') }}</option>
            </select>
          </label>
          <label class="slt-filter"><CalendarDays :size="13" />{{ ut('k_44b45cd46046') }}
            <input v-model="filters.from" type="date" class="prd-input prd-input--sm" :max="filters.to || today" />
            <span>–</span>
            <input v-model="filters.to" type="date" class="prd-input prd-input--sm" :min="filters.from" :max="today" />
            <button v-if="filters.from || filters.to" class="prd-icon-btn" :title="ut('k_fe2fe2fab3b5')" @click="filters.from = ''; filters.to = ''"><RotateCcw :size="12" /></button>
          </label>
          <button v-if="hasLive" class="prd-btn prd-btn--outline" :disabled="filling" :title="ut('k_949af666f667')" @click="fillFromLive"><Tv :size="14" />{{ filling ? ut('k_f950213ab758') : ut('k_24022096f614') }}</button>
          <button class="prd-btn" :class="{ 'prd-btn--primary': !concluded }" @click="openNew"><Plus :size="15" />{{ ut('k_a4188ad56fbf') }}</button>
          <button class="prd-btn prd-btn--outline" @click="exportData"><Download :size="14" />{{ ut('k_437d69f3e30b') }}</button>
        </div>
      </div>

      <div class="prd-stats slt-stats">
        <div class="prd-stat"><span class="prd-stat__icon"><Box :size="16" /></span><div><div class="prd-stat__label">{{ ut('k_a7536ee06256') }}</div><div class="prd-stat__value">{{ stats.products }}<small>{{ ut('k_f7b2a6ee68ec') }}</small></div></div></div>
        <div class="prd-stat"><span class="prd-stat__icon"><Play :size="16" /></span><div><div class="prd-stat__label">{{ ut('k_5ef531738e72') }}</div><div class="prd-stat__value">{{ stats.sessions }}<small>{{ ut('k_79efb0f3bc33') }}</small></div></div></div>
        <div class="prd-stat"><span class="prd-stat__icon"><Eye :size="16" /></span><div><div class="prd-stat__label">{{ ut('k_1201dd4f8a15') }}</div><div class="prd-stat__value">{{ formatNumber(stats.views) }}</div></div></div>
        <div class="prd-stat"><span class="prd-stat__icon"><MousePointerClick :size="16" /></span><div><div class="prd-stat__label">{{ ut('k_1aac66d6c460') }}</div><div class="prd-stat__value">{{ formatNumber(stats.clicks) }}</div></div></div>
        <div class="prd-stat"><span class="prd-stat__icon"><ShoppingCart :size="16" /></span><div><div class="prd-stat__label">{{ ut('k_ad1be7e92d1f') }}</div><div class="prd-stat__value">{{ formatNumber(stats.orders) }}</div></div></div>
        <div class="prd-stat"><span class="prd-stat__icon"><Banknote :size="16" /></span><div><div class="prd-stat__label">{{ ut('k_5ac60d781caf') }}</div><div class="prd-stat__value">{{ formatNumber(stats.revenue) }}</div></div></div>
        <div class="prd-stat"><span class="prd-stat__icon"><Percent :size="16" /></span><div><div class="prd-stat__label">{{ ut('k_6a50db66a5fc') }}</div><div class="prd-stat__value">{{ formatPercent(stats.ctr) }}</div></div></div>
        <div class="prd-stat"><span class="prd-stat__icon"><Filter :size="16" /></span><div><div class="prd-stat__label">{{ ut('k_547710141780') }}</div><div class="prd-stat__value">{{ formatPercent(stats.cvr) }}</div></div></div>
        <div class="prd-stat"><span class="prd-stat__icon"><Undo2 :size="16" /></span><div><div class="prd-stat__label">{{ ut('k_20ae409a72be') }}</div><div class="prd-stat__value">{{ formatPercent(stats.refund) }}</div></div></div>
      </div>

      <div class="prd-seg">
        <button class="prd-seg__btn" :class="{ 'is-active': tab === 'list' }" @click="tab = 'list'"><List :size="14" />{{ ut('k_cae5aacc8c3e', [filtered.length]) }}</button>
        <button class="prd-seg__btn" :class="{ 'is-active': tab === 'board' }" @click="tab = 'board'"><LayoutGrid :size="14" />{{ ut('k_0909c7d07966') }}</button>
      </div>

      <template v-if="!liveTestRecords.length">
        <div class="prd-empty slt-empty">
          <div class="prd-empty__icon"><Box :size="26" /></div>
          <h3>{{ ut('k_0b706a1f743d') }}</h3>
          <p>{{ ut('k_68b94a26effd') }}</p>
          <button class="prd-btn prd-btn--soft prd-btn--sm" @click="openNew"><Plus :size="13" />{{ ut('k_a4188ad56fbf') }}</button>
        </div>
      </template>

      <template v-else-if="tab === 'list'">
        <div class="prd-table-wrap">
          <table class="prd-table">
            <thead>
              <tr>
                <th class="chk"><input type="checkbox" :checked="allChecked" :aria-label="ut('k_3e44b2a93338')" @change="toggleAll" /></th>
                <th>#</th><th>{{ ut('k_751c5853892e') }}</th><th class="num">{{ ut('k_5ef531738e72') }}</th><th class="num">{{ ut('k_4a16c2627684') }}</th><th class="num">{{ ut('k_501b6dbba3aa') }}</th><th class="num">{{ ut('k_afda19275ee3') }}</th>
                <th class="num">{{ ut('k_12a83bf3040f', [currency]) }}</th><th class="num" :title="ut('k_2e77860200d5')">{{ ut('k_40f68a266fcf') }}</th><th class="num" :title="ut('k_d9e9218bf6ce')">{{ ut('k_b1dca7b539fa') }}</th>
                <th class="num">{{ ut('k_52d873964ce8') }}</th><th>{{ ut('k_e2ac5c8f99aa') }}</th><th>{{ ut('k_397b82bb6797') }}</th><th>{{ ut('k_62e951a692ff') }}</th><th class="center">{{ ut('k_f3ea6d345e2a') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!paged.length"><td colspan="15" class="prd-empty-cell">{{ ut('k_9840588409b1') }}</td></tr>
              <tr v-for="(record, index) in paged" :key="record.id" :class="{ 'is-selected': checked.includes(record.id) }">
                <td class="chk"><input v-model="checked" type="checkbox" :value="record.id" /></td>
                <td class="muted">{{ (page - 1) * pageSize + index + 1 }}</td>
                <td>
                  <div class="prd-product">
                    <PrThumb :result="resultMap.get(record.resultId)" />
                    <div class="prd-product__meta">
                      <span class="prd-product__name" :title="resultMap.get(record.resultId)?.title">{{ resultMap.get(record.resultId)?.title || ut('k_14a393b94e99') }}</span>
                      <span class="prd-product__sub">{{ ut('k_ad48e55bbd6c', [codeOf(record.resultId) || ut('k_e7149333ad17')]) }}</span>
                    </div>
                  </div>
                </td>
                <td class="num nowrap">{{ ut('k_5645483f33fb', [record.sessions]) }}</td>
                <td class="num">{{ formatNumber(record.views) }}</td>
                <td class="num">{{ formatNumber(record.clicks) }}</td>
                <td class="num">{{ formatNumber(record.orders) }}</td>
                <td class="num nowrap">{{ formatNumber(record.revenue) }}</td>
                <td class="num prd-num-green">{{ formatPercent(ratio(record.clicks, record.views)) }}</td>
                <td class="num prd-num-green">{{ formatPercent(ratio(record.orders, record.clicks)) }}</td>
                <td class="num" :class="{ 'prd-num-red': record.refundRate >= 0.04 }">{{ formatPercent(record.refundRate * 100) }}</td>
                <td><span class="slt-feedback" :title="record.hostFeedback">{{ record.hostFeedback || '-' }}</span></td>
                <td>
                  <span v-if="record.conclusion" class="prd-pill" :class="`prd-pill--${conclusionTone(record.conclusion)}`">{{ conclusionMeta(record.conclusion)?.icon }} {{ conclusionMeta(record.conclusion)?.label }}</span>
                  <span v-else class="muted">-</span>
                </td>
                <td>
                  <span v-if="record.conclusion" class="prd-pill" :class="`prd-pill--solid-${conclusionTone(record.conclusion)}`">{{ conclusionMeta(record.conclusion)?.label }}</span>
                  <span v-else class="prd-pill">{{ ut('k_d0c3b6b413c9') }}</span>
                </td>
                <td class="center nowrap">
                  <button class="prd-icon-btn" :title="ut('k_a7f814c0a40d')" @click="openEdit(record)"><Pencil :size="14" /></button>
                  <div class="prd-menu-wrap">
                    <button class="prd-icon-btn" :title="ut('k_9b0c6c7858bf')" @click="rowMenu = rowMenu === record.id ? '' : record.id"><MoreHorizontal :size="14" /></button>
                    <div v-if="rowMenu === record.id" v-float-menu class="prd-menu">
                      <button v-for="item in CONCLUSIONS" :key="item.value" :disabled="record.conclusion === item.value" @click="setConclusion([record.id], item.value)">{{ ut('k_6e4ad3056dcb', [item.icon, item.label]) }}</button>
                      <button class="danger" @click="rowMenu = ''; confirmDelete = [record.id]"><Trash2 :size="13" />{{ ut('k_8f22c9908ed4') }}</button>
                    </div>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <PrPager v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" :page-sizes="[10, 20, 50]">
          <template #left>
            <label class="slt-all"><input type="checkbox" :checked="allChecked" @change="toggleAll" />{{ ut('k_3e44b2a93338') }}</label>
            <span>{{ ut('k_743aaf951e5d') }} <b class="prd-num-green">{{ checked.length }}</b> {{ ut('k_a1304560c23f') }}</span>
            <div class="prd-menu-wrap">
              <button class="prd-btn prd-btn--sm" :disabled="!checked.length" @click="batchMenu = !batchMenu">{{ ut('k_96cef8881cf9') }}<ChevronDown :size="13" /></button>
              <div v-if="batchMenu" v-float-menu class="prd-menu prd-menu--up prd-menu--left">
                <button v-for="item in CONCLUSIONS" :key="item.value" @click="setConclusion(checked, item.value)">{{ item.icon }} {{ item.label }}</button>
                <button @click="setConclusion(checked, '')">{{ ut('k_c582e69aa9ce') }}</button>
              </div>
            </div>
            <button class="prd-btn prd-btn--sm prd-btn--danger" :disabled="!checked.length" @click="confirmDelete = [...checked]"><Trash2 :size="13" />{{ ut('k_362aedce377d') }}</button>
          </template>
        </PrPager>
      </template>

      <div v-else class="slt-board">
        <div v-for="column in boardColumns" :key="column.key || 'none'" class="slt-board__col">
          <div class="slt-board__head"><span class="prd-pill" :class="column.tone && `prd-pill--${column.tone}`">{{ column.icon }} {{ column.label }}</span><b>{{ column.items.length }}</b></div>
          <div v-if="!column.items.length" class="slt-board__empty">{{ ut('k_199cdf5e1a87') }}</div>
          <article v-for="record in column.items" :key="record.id" class="slt-card" @click="openEdit(record)">
            <div class="slt-card__top">
              <PrThumb :result="resultMap.get(record.resultId)" size="sm" />
              <span class="prd-product__name" :title="resultMap.get(record.resultId)?.title">{{ resultMap.get(record.resultId)?.title || ut('k_14a393b94e99') }}</span>
            </div>
            <div class="slt-card__metrics">
              <span>{{ ut('k_4483df6e289b') }} <b>{{ formatNumber(record.revenue) }}</b></span>
              <span>{{ ut('k_bbcdf72b52a8') }} <b>{{ formatPercent(ratio(record.orders, record.clicks)) }}</b></span>
              <span>{{ ut('k_061e0f6050de') }} <b>{{ record.sessions }}</b></span>
            </div>
            <div class="slt-card__move" @click.stop>
              <button v-for="item in CONCLUSIONS.filter((c) => c.value !== record.conclusion)" :key="item.value" class="prd-chip" :title="ut('k_51923c7cccc3', [item.label])" @click="setConclusion([record.id], item.value)">{{ item.icon }} {{ item.label }}</button>
            </div>
          </article>
        </div>
      </div>
    </section>

    <footer class="prd-footer">
      <div class="prd-footer__left">{{ ut('k_ae899a1ef076') }} <b>{{ new Set(liveTestRecords.map((item) => item.resultId)).size }}</b> {{ ut('k_676d8d91c3e8') }} <b>{{ concluded }}</b> {{ ut('k_f7b2a6ee68ec') }}</div>
      <div class="prd-footer__right">
        <span v-if="!concluded" class="prd-footer__hint">{{ ut('k_e4481e4dcfbf') }}</span>
        <button class="prd-btn prd-btn--outline prd-btn--lg" @click="ws.goStep(3)"><ArrowLeft :size="16" />{{ ut('k_e739a7e22dec') }}</button>
        <button class="prd-btn prd-btn--lg" :class="{ 'prd-btn--primary': concluded }" :disabled="!concluded" @click="ws.goStep(5)">{{ ut('k_a8d85904a481') }}<ArrowRight :size="16" /></button>
      </div>
    </footer>

    <PrLiveTestDialog :open="dialogOpen" :record="editing" :products="testableProducts" :records="liveTestRecords" :currency="currency" :codes="codes" @close="dialogOpen = false" @save="saveRecord" />
    <PrConfirmDialog :open="Boolean(confirmDelete)" :title="ut('k_b6d1754496b3')" :message="ut('k_312fc1db9a4a', [confirmDelete?.length || 0])" :confirm-text="ut('k_3755f56f2f83')" @close="confirmDelete = null" @confirm="doDelete" />
  </div>
</template>

<style scoped>
.slt { display: flex; flex-direction: column; gap: 12px; }
.slt-main { display: flex; flex-direction: column; gap: 14px; }
.slt-filter { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--theme-text-secondary); white-space: nowrap; }
.slt-filter .prd-input { width: 130px; }
.slt-stats { grid-template-columns: repeat(auto-fit, minmax(128px, 1fr)); gap: 8px; }
.slt-stats .prd-stat { padding: 10px; gap: 9px; }
.slt-stats .prd-stat__icon { width: 30px; height: 30px; }
.slt-stats .prd-stat__value { font-size: 18px; }
.slt-feedback { display: inline-block; max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 3px 8px; border-radius: 6px; background: var(--theme-panel-soft); border: 1px solid var(--theme-border); font-size: 12px; }
.slt-all { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
.slt-empty { border: 1px dashed var(--theme-border-control); border-radius: 8px; }
.slt-board { display: grid; grid-template-columns: repeat(5, minmax(200px, 1fr)); gap: 10px; overflow-x: auto; }
.slt-board__col { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 8px; background: var(--theme-panel-soft); border: 1px solid var(--theme-border); min-height: 200px; }
.slt-board__head { display: flex; align-items: center; justify-content: space-between; }
.slt-board__empty { padding: 20px 0; text-align: center; font-size: 12px; color: var(--theme-text-muted); }
.slt-card { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 8px; background: var(--theme-panel); border: 1px solid var(--theme-border); cursor: pointer; }
.slt-card:hover { border-color: color-mix(in srgb, var(--theme-accent) 50%, transparent); }
.slt-card__top { display: flex; gap: 8px; align-items: center; }
.slt-card__top .prd-product__name { font-size: 12px; }
.slt-card__metrics { display: flex; justify-content: space-between; gap: 6px; flex-wrap: wrap; font-size: 12px; color: var(--theme-text-muted); }
.slt-card__metrics b { color: var(--theme-text); }
.slt-card__move { display: flex; flex-wrap: wrap; gap: 4px; }
.slt-card__move .prd-chip { cursor: pointer; }
.slt-card__move .prd-chip:hover { color: var(--km-brand-text); border-color: var(--theme-accent); }
.muted { color: var(--theme-text-muted); }
</style>
