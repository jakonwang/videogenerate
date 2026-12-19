<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import {
  AlertCircle, ArrowRight, Battery, CheckCircle2, ChevronDown, CircleDot, Clock3, Copy, Download, ExternalLink, Filter, Info,
  Layers, ListChecks, Loader2, Package, Pencil, Play, Plus, RefreshCw, Search, Settings2, Smartphone, Trash2, Upload, XCircle,
} from 'lucide-vue-next'
import type { ProductResearchResult, ProductResearchTask } from '../../../../../shared/productResearch'
import { translateError, useSchemeWorkspace } from './useSchemeWorkspace'
import PrPager from './PrPager.vue'
import PrSource from './PrSource.vue'
import { researchCurrencyOf, researchSourceOf } from '../../../../../shared/productResearch'
import { vFloatMenu } from './floatMenu'
import PrThumb from './PrThumb.vue'
import PrPairingDialog from './PrPairingDialog.vue'
import PrConfirmDialog from './PrConfirmDialog.vue'
import {
  KEYWORD_STATUS_LABEL, TASK_STATUS_LABEL, downloadCsv, formatDate, formatDuration, formatNumber, formatPrice, marketOf, pickFile, priceOf,
  currenciesOf, currencyName, ratingOf, sourceLabel, sourcesOf, readKeywordFile, safeFileName, schemeStatusLabel, splitKeywords,
} from './productResearchUtils'

const ws = useSchemeWorkspace()
const { scheme, keywords, tasks, results, devices, endpoint, serverRunning, connectedDevices, activeTasks, failedTasks } = ws

// ===== Keywords =====
const selectedKw = ref<string[]>([])
const addingKw = ref(false)
const newKw = ref('')
const editingKw = ref('')
const editingKwValue = ref('')
const addInput = ref<HTMLInputElement | null>(null)
let selectionSeeded = false

watch(keywords, (list) => {
  const ids = new Set(list.map((item) => item.id))
  selectedKw.value = selectedKw.value.filter((id) => ids.has(id))
  if (!selectionSeeded && list.length) {
    selectionSeeded = true
    selectedKw.value = list.filter((item) => item.status !== 'collected').map((item) => item.id)
  }
}, { immediate: true, deep: true })

const kwAllSelected = computed(() => keywords.value.length > 0 && selectedKw.value.length === keywords.value.length)

function toggleAllKw() {
  selectedKw.value = kwAllSelected.value ? [] : keywords.value.map((item) => item.id)
}

async function openAdd() {
  addingKw.value = true
  await nextTick()
  addInput.value?.focus()
}

function submitAdd() {
  const values = splitKeywords(newKw.value)
  if (!values.length) return
  const before = new Set(keywords.value.map((item) => item.id))
  const added = ws.addKeywords(values)
  selectedKw.value.push(...keywords.value.filter((item) => !before.has(item.id)).map((item) => item.id))
  newKw.value = ''
  if (added < values.length) ws.notify(ut('k_1118322f798b', [added, values.length - added]))
}

async function importKw() {
  const file = await pickFile('.txt,.csv,.xlsx,.xls')
  if (!file) return
  try {
    const values = await readKeywordFile(file)
    const before = new Set(keywords.value.map((item) => item.id))
    const added = ws.addKeywords(values)
    selectedKw.value.push(...keywords.value.filter((item) => !before.has(item.id)).map((item) => item.id))
    ws.notify(`从 ${file.name} 导入 ${added} 个搜索词${values.length > added ? `（${values.length - added} 个重复已忽略）` : ''}`, added ? 'success' : 'info')
  } catch (error) {
    ws.notify(ut('k_3b64654fde97', [error instanceof Error ? error.message : String(error)]), 'error')
  }
}

function startEditKw(id: string, value: string) {
  editingKw.value = id
  editingKwValue.value = value
}

function commitEditKw() {
  if (editingKw.value && ws.renameKeyword(editingKw.value, editingKwValue.value)) editingKw.value = ''
}

const confirmDeleteKw = ref(false)
function deleteSelectedKw() {
  ws.removeKeywords(selectedKw.value)
  selectedKw.value = []
  confirmDeleteKw.value = false
}

function kwTone(status: string) {
  return status === 'collected' ? 'green' : status === 'running' ? 'blue' : status === 'failed' ? 'red' : ''
}

// ===== Collection settings =====
const settings = reactive({ sort: 'sales' as 'sales' | 'comprehensive', targetCount: 100, mode: 'batch' as 'batch' | 'supplement' })
const starting = ref(false)
const pairingOpen = ref(false)

const collectTargets = computed(() => {
  const chosen = keywords.value.filter((item) => selectedKw.value.includes(item.id))
  if (settings.mode === 'supplement') return chosen.filter((item) => item.status === 'collected' && ws.collectedFor(item.value) < settings.targetCount)
  return chosen.filter((item) => item.status !== 'running' && item.status !== 'collected')
})

const collectBlocker = computed(() => {
  if (!keywords.value.length) return ut('k_e836ce2abb76')
  if (!selectedKw.value.length) return ut('k_5936950aa238')
  if (!devices.value.length) return ut('k_847c7b6cc5be')
  if (!collectTargets.value.length) return settings.mode === 'supplement' ? ut('k_22887ce52f94') : ut('k_784a0786c6d1')
  return ''
})

async function startCollect() {
  if (collectBlocker.value) {
    ws.notify(collectBlocker.value, 'error')
    if (!devices.value.length) pairingOpen.value = true
    return
  }
  starting.value = true
  settings.targetCount = Math.min(1000, Math.max(1, Math.round(settings.targetCount || 100)))
  await ws.startCollection({
    keywordIds: collectTargets.value.map((item) => item.id),
    sort: settings.sort,
    targetCount: settings.targetCount,
    supplementOnly: settings.mode === 'supplement',
  })
  starting.value = false
}

// ===== Devices =====
const deviceMenu = ref('')
function copyText(text: string, label = '已复制') {
  if (!text) return
  navigator.clipboard.writeText(text).then(() => ws.notify(label, 'success')).catch(() => {})
}

// ===== Tasks =====
function taskTone(status: string) {
  return status === 'completed' ? 'green' : status === 'running' ? 'blue' : status === 'failed' ? 'red' : status === 'queued' ? 'amber' : ''
}
function progress(task: ProductResearchTask) {
  return task.targetCount ? Math.min(100, Math.round((task.collectedCount / task.targetCount) * 100)) : 0
}
const taskPage = ref(1)
const taskPageSize = ref(10)
const pagedTasks = computed(() => tasks.value.slice((taskPage.value - 1) * taskPageSize.value, taskPage.value * taskPageSize.value))

// ===== Results =====
const resultQuery = ref('')
const filterOpen = ref(false)
const resultFilter = reactive({ keyword: '', source: '', min: '', max: '' })
const resultPage = ref(1)
const resultPageSize = ref(10)
const selectedResults = ref<string[]>([])
const batchMenu = ref(false)
const confirmDeleteResults = ref(false)

const resultSources = computed(() => sourcesOf(results.value))
const hasRating = computed(() => results.value.some((item) => ratingOf(item) !== undefined))
/** 价格只有同一币种时才能按区间筛选 */
const priceCurrency = computed(() => {
  const list = currenciesOf(resultFilter.source ? results.value.filter((item) => researchSourceOf(item) === resultFilter.source) : results.value)
  return list.length === 1 ? list[0] : ''
})
const priceMixed = computed(() => resultSources.value.length > 1 && !priceCurrency.value)
watch(priceMixed, (mixed) => { if (mixed) Object.assign(resultFilter, { min: '', max: '' }) })
/** 新的采集任务在前，同一任务内按平台的搜索排名 */
const taskOrder = computed(() => {
  const latest = new Map<string, number>()
  for (const item of results.value) latest.set(item.taskId, Math.max(latest.get(item.taskId) || 0, item.capturedAt))
  return latest
})
function byCollectOrder(a: ProductResearchResult, b: ProductResearchResult) {
  if (a.taskId !== b.taskId) return (taskOrder.value.get(b.taskId) || 0) - (taskOrder.value.get(a.taskId) || 0) || a.taskId.localeCompare(b.taskId)
  return a.rank - b.rank
}

const filteredResults = computed(() => {
  const q = resultQuery.value.trim().toLowerCase()
  const min = Number(resultFilter.min) || 0
  const max = Number(resultFilter.max) || 0
  return [...results.value].sort(byCollectOrder).filter((item) => {
    if (resultFilter.source && researchSourceOf(item) !== resultFilter.source) return false
    if (q && !`${item.title} ${item.id} ${item.productId || ''} ${item.shopName}`.toLowerCase().includes(q)) return false
    if (resultFilter.keyword && item.keyword !== resultFilter.keyword) return false
    if (min && (priceOf(item) || 0) < min) return false
    if (max && (priceOf(item) || 0) > max) return false
    return true
  })
})
const pagedResults = computed(() => filteredResults.value.slice((resultPage.value - 1) * resultPageSize.value, resultPage.value * resultPageSize.value))
const pageAllSelected = computed(() => pagedResults.value.length > 0 && pagedResults.value.every((item) => selectedResults.value.includes(item.id)))
const activeFilterCount = computed(() => [resultFilter.keyword, resultFilter.source, resultFilter.min, resultFilter.max].filter(Boolean).length)

watch([resultQuery, resultFilter], () => { resultPage.value = 1 })
watch(results, (list) => {
  const ids = new Set(list.map((item) => item.id))
  selectedResults.value = selectedResults.value.filter((id) => ids.has(id))
})

function togglePageResults() {
  const ids = pagedResults.value.map((item) => item.id)
  selectedResults.value = pageAllSelected.value ? selectedResults.value.filter((id) => !ids.includes(id)) : [...new Set([...selectedResults.value, ...ids])]
}

function addSelectedToCandidates() {
  batchMenu.value = false
  const added = ws.addCandidates(selectedResults.value)
  ws.notify(ut('k_c9a59e944255', [added]), 'success')
}

async function deleteSelectedResults() {
  confirmDeleteResults.value = false
  batchMenu.value = false
  await ws.removeResults(selectedResults.value)
  selectedResults.value = []
}

function exportResults(onlySelected = false) {
  batchMenu.value = false
  const list = onlySelected ? results.value.filter((item) => selectedResults.value.includes(item.id)) : filteredResults.value
  if (!list.length) { ws.notify(ut('k_5632b26f097e')); return }
  downloadCsv(`${safeFileName(scheme.value?.name || '选品')}_采集结果`, ['序号', '平台', '商品名称', '搜索词', '店铺', '价格', '价格数值', '币种', '销量', '销量数值', '评分', '排名', '商品链接', '采集时间'],
    list.map((item, index) => [index + 1, sourceLabel(researchSourceOf(item)), item.title, item.keyword, item.shopName, item.priceText, priceOf(item) ?? '', researchCurrencyOf(item), item.salesText, item.salesValue ?? '', ratingOf(item) ?? '', item.rank, item.productUrl || '', formatDate(item.capturedAt)]))
}

function openLink(url?: string) {
  if (!url) return
  void window.api.shell.openExternal(url)
}

// ===== Footer =====
const lastError = computed(() => failedTasks.value[0]?.error || '')
const canNext = computed(() => results.value.length > 0)
const market = computed(() => marketOf(scheme.value?.market))
</script>

<template>
  <div class="sc">
    <div class="sc-row sc-row--top">
      <!-- 方案摘要 -->
      <section class="prd-card">
        <div class="prd-card__head"><div class="prd-card__title"><Layers :size="17" />{{ ut('k_d29c7b9b3e69') }}</div></div>
        <dl class="sc-summary">
          <dt>{{ ut('k_5fd61b9aa9cf') }}</dt><dd>{{ scheme?.name }}<button class="prd-icon-btn sc-inline-btn" :title="ut('k_2c8403e351e0')" @click="copyText(scheme?.name || '')"><Copy :size="12" /></button></dd>
          <dt>{{ ut('k_f43bee7e5a26') }}</dt><dd class="sc-summary__need" :title="scheme?.need">{{ scheme?.need || '-' }}</dd>
          <dt>{{ ut('k_2dd7a9d2dafe') }}</dt><dd>{{ market.flag }} {{ market.label }}（TikTok Shop）</dd>
          <dt>{{ ut('k_84e3802f60a7') }}</dt><dd>{{ formatDate(scheme?.createdAt) }}</dd>
          <dt>{{ ut('k_dec2ecb7c69b') }}</dt><dd><span class="prd-pill prd-pill--green">{{ schemeStatusLabel(scheme?.status) }}</span></dd>
        </dl>
        <div class="sc-summary__stats">
          <span>{{ ut('k_8e7107da9faa') }} <b>{{ keywords.length }}</b></span>
          <span>{{ ut('k_2e7801908294') }} <b>{{ formatNumber(results.length) }}</b></span>
          <span>{{ ut('k_0461e4db1948') }} <b>{{ ws.candidateIds.value.length }}</b></span>
        </div>
      </section>

      <!-- 手机连接状态 -->
      <section class="prd-card">
        <div class="prd-card__head"><div class="prd-card__title"><Smartphone :size="17" />{{ ut('k_78b19ede7f10') }}</div></div>
        <div class="sc-phone">
          <div class="sc-phone__status" :class="{ 'is-on': serverRunning }">
            <CheckCircle2 v-if="serverRunning" :size="26" /><AlertCircle v-else :size="26" />
            <div><b>{{ serverRunning ? ut('k_594249700590') : ut('k_b2ba9634d9cf') }}</b><small>{{ ut('k_291b7746ae8a', [connectedDevices.length]) }}</small></div>
          </div>
          <div class="sc-phone__endpoint">
            <small>{{ ut('k_86e118291ed4') }}</small>
            <div class="sc-copy-field"><span>{{ endpoint || ut('k_bc0aa3466008') }}</span><button class="prd-icon-btn" :title="ut('k_3211e688d3b2')" :disabled="!endpoint" @click="copyText(endpoint, ut('k_966381bdd660'))"><Copy :size="13" /></button></div>
          </div>
          <div class="sc-phone__actions">
            <button class="prd-btn prd-btn--primary" @click="pairingOpen = true"><Smartphone :size="15" />{{ ut('k_047db3a3efdf') }}</button>
            <button class="prd-btn prd-btn--outline" @click="ws.refreshSnapshot(false)"><RefreshCw :size="14" />{{ ut('k_7cc7f07a2c03') }}</button>
          </div>
        </div>
        <div class="prd-table-wrap sc-devices">
          <table class="prd-table prd-table--compact">
            <thead><tr><th>{{ ut('k_4433eb13beca') }}</th><th>{{ ut('k_733db658ad47') }}</th><th>{{ ut('k_b639d60c4140') }}</th><th>{{ ut('k_8a03e2fccc01') }}</th><th>{{ ut('k_714e30582a27') }}</th><th class="center">{{ ut('k_f3ea6d345e2a') }}</th></tr></thead>
            <tbody>
              <tr v-if="!devices.length"><td colspan="6" class="prd-empty-cell">{{ ut('k_f7582ead5526') }}</td></tr>
              <tr v-for="device in devices" :key="device.id">
                <td><span class="sc-device"><Smartphone :size="15" />{{ device.name }}</span></td>
                <td class="muted">{{ device.model || device.id.slice(0, 12) }}</td>
                <td><span class="prd-pill" :class="device.connected ? 'prd-pill--green' : ''">{{ device.connected ? ut('k_0373ff923114') : ut('k_211357d22f4d') }}</span></td>
                <td><span v-if="device.batteryLevel !== undefined" class="sc-battery"><Battery :size="15" />{{ device.batteryLevel }}%</span><span v-else class="muted">-</span></td>
                <td class="muted nowrap">{{ formatDate(device.lastSeenAt) }}</td>
                <td class="center">
                  <div class="prd-menu-wrap">
                    <button class="prd-icon-btn" :title="ut('k_9b0c6c7858bf')" @click="deviceMenu = deviceMenu === device.id ? '' : device.id"><ChevronDown :size="14" /></button>
                    <div v-if="deviceMenu === device.id" v-float-menu class="prd-menu" @click="deviceMenu = ''">
                      <button @click="copyText(device.id, ut('k_def2461a9c00'))"><Copy :size="13" />{{ ut('k_5b3ca227ad9e') }}</button>
                      <button @click="pairingOpen = true"><RefreshCw :size="13" />{{ ut('k_3a266bbb4f30') }}</button>
                    </div>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <div class="sc-row sc-row--mid">
      <!-- 搜索词列表 -->
      <section class="prd-card">
        <div class="prd-card__head">
          <div class="prd-card__title"><Search :size="17" />{{ ut('k_00c3dbe7feb6') }}<small>{{ ut('k_1853a60a81af', [keywords.length]) }}</small></div>
          <div class="prd-card__actions">
            <button class="prd-btn prd-btn--sm" @click="openAdd"><Plus :size="13" />{{ ut('k_2cd9e6ce817d') }}</button>
            <button class="prd-btn prd-btn--sm" @click="importKw"><Upload :size="13" />{{ ut('k_c79759d0fe74') }}</button>
            <button class="prd-btn prd-btn--sm prd-btn--danger" :disabled="!selectedKw.length" @click="confirmDeleteKw = true"><Trash2 :size="13" />{{ ut('k_3755f56f2f83') }}</button>
          </div>
        </div>
        <div v-if="addingKw" class="sc-kw-add">
          <input ref="addInput" v-model="newKw" class="prd-input prd-input--sm" :placeholder="ut('k_c4691fb54cb4')" @keyup.enter="submitAdd" @keyup.esc="addingKw = false" />
          <button class="prd-btn prd-btn--sm prd-btn--primary" :disabled="!newKw.trim()" @click="submitAdd">{{ ut('k_94191ce210d3') }}</button>
          <button class="prd-btn prd-btn--sm prd-btn--ghost" @click="addingKw = false; newKw = ''">{{ ut('k_4d0b4688c787') }}</button>
        </div>
        <div class="prd-table-wrap sc-kw-table">
          <table class="prd-table prd-table--compact">
            <thead><tr><th class="chk"><input type="checkbox" :checked="kwAllSelected" :aria-label="ut('k_ffd7160d3728')" @change="toggleAllKw" /></th><th>#</th><th>{{ ut('k_8e7107da9faa') }}</th><th class="num">{{ ut('k_2e7801908294') }}</th><th>{{ ut('k_62e951a692ff') }}</th><th class="center">{{ ut('k_f3ea6d345e2a') }}</th></tr></thead>
            <tbody>
              <tr v-if="!keywords.length"><td colspan="6" class="prd-empty-cell">{{ ut('k_a6723942763f') }}</td></tr>
              <tr v-for="(kw, index) in keywords" :key="kw.id" :class="{ 'is-selected': selectedKw.includes(kw.id) }">
                <td class="chk"><input v-model="selectedKw" type="checkbox" :value="kw.id" /></td>
                <td class="muted">{{ index + 1 }}</td>
                <td>
                  <input v-if="editingKw === kw.id" v-model="editingKwValue" class="prd-input prd-input--sm" @keyup.enter="commitEditKw" @keyup.esc="editingKw = ''" @blur="commitEditKw" />
                  <span v-else>{{ kw.value }}</span>
                </td>
                <td class="num">{{ ws.collectedFor(kw.value) }}</td>
                <td>
                  <span class="prd-pill" :class="kwTone(kw.status) && `prd-pill--${kwTone(kw.status)}`">
                    <Loader2 v-if="kw.status === 'running'" :size="11" class="prd-spin" /><CheckCircle2 v-else-if="kw.status === 'collected'" :size="11" /><XCircle v-else-if="kw.status === 'failed'" :size="11" /><CircleDot v-else :size="11" />
                    {{ KEYWORD_STATUS_LABEL[kw.status] }}
                  </span>
                </td>
                <td class="center nowrap">
                  <button class="prd-icon-btn" :title="ut('k_a7f814c0a40d')" :disabled="kw.status === 'running'" @click="startEditKw(kw.id, kw.value)"><Pencil :size="13" /></button>
                  <button class="prd-icon-btn prd-icon-btn--danger" :title="ut('k_3755f56f2f83')" :disabled="kw.status === 'running'" @click="ws.removeKeywords([kw.id])"><Trash2 :size="13" /></button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="sc-kw-foot">
          <label><input type="checkbox" :checked="kwAllSelected" @change="toggleAllKw" /> {{ ut('k_ba58757fed22', [selectedKw.length, keywords.length]) }}</label>
          <button class="prd-link prd-link--muted" :disabled="!selectedKw.length" @click="selectedKw = []">{{ ut('k_fbef9e1d0f6f') }}</button>
        </div>
      </section>

      <!-- 采集设置 -->
      <section class="prd-card sc-settings">
        <div class="prd-card__head"><div class="prd-card__title"><Settings2 :size="17" />{{ ut('k_c67aa9f06d5c') }}</div></div>
        <div class="sc-settings__grid">
          <div class="sc-settings__fields">
            <div class="sc-field"><span>{{ ut('k_bbfab5bdfbe1') }}</span><PrSource :item="{ source: 'douyin' }" /></div>
            <label class="sc-field"><span>{{ ut('k_3bf3689a6916') }}</span>
              <select v-model="settings.sort" class="prd-select"><option value="sales">{{ ut('k_e1876364c267') }}</option><option value="comprehensive">{{ ut('k_208ae4efb33e') }}</option></select>
            </label>
            <label class="sc-field"><span>{{ ut('k_78ceff8d8118') }}</span>
              <input v-model.number="settings.targetCount" type="number" min="1" max="1000" class="prd-input sc-num" />
            </label>
            <div class="sc-switches">
              <label class="prd-switch" :class="{ 'prd-switch--on': settings.mode === 'batch' }" @click.prevent="settings.mode = 'batch'">
                <span class="prd-switch__track" />{{ ut('k_df3d17499d7c') }}<small>{{ ut('k_1a29d95aede1') }}</small>
              </label>
              <label class="prd-switch" :class="{ 'prd-switch--on': settings.mode === 'supplement' }" @click.prevent="settings.mode = settings.mode === 'supplement' ? 'batch' : 'supplement'">
                <span class="prd-switch__track" />{{ ut('k_7e81d1a702a0') }}<small>{{ ut('k_763463056b0d') }}</small>
              </label>
            </div>
          </div>
          <div class="sc-settings__go">
            <button class="prd-btn prd-btn--primary prd-btn--lg sc-start" :disabled="starting" @click="startCollect">
              <Loader2 v-if="starting" :size="18" class="prd-spin" /><Play v-else :size="18" fill="currentColor" />{{ ut('k_dc6daec103bc') }}
            </button>
            <span class="sc-settings__hint" :class="{ 'is-warn': collectBlocker }">
              <Info :size="12" />{{ collectBlocker || ut('k_accfc65ffb8f', [collectTargets.length, settings.targetCount]) }}
            </span>
          </div>
        </div>
      </section>
    </div>

    <!-- 采集任务记录 -->
    <section class="prd-card">
      <div class="prd-card__head"><div class="prd-card__title"><ListChecks :size="17" />{{ ut('k_91bbc22130d5') }}<small>{{ ut('k_ec917b5ed079') }}</small></div></div>
      <div class="prd-table-wrap">
        <table class="prd-table prd-table--compact">
          <thead><tr><th>#</th><th>{{ ut('k_8e7107da9faa') }}</th><th>{{ ut('k_62e951a692ff') }}</th><th>{{ ut('k_acf014bff8d8') }}</th><th class="num">{{ ut('k_41162519d223') }}</th><th class="num">{{ ut('k_2e7801908294') }}</th><th>{{ ut('k_e8868af6eb6c') }}</th><th>{{ ut('k_a9704e1997b9') }}</th><th>{{ ut('k_918468e7557e') }}</th><th class="center">{{ ut('k_f3ea6d345e2a') }}</th></tr></thead>
          <tbody>
            <tr v-if="!tasks.length"><td colspan="10" class="prd-empty-cell">{{ ut('k_039ef03bb991') }}</td></tr>
            <tr v-for="(task, index) in pagedTasks" :key="task.id">
              <td class="muted">{{ (taskPage - 1) * taskPageSize + index + 1 }}</td>
              <td><b>{{ task.keyword }}</b></td>
              <td>
                <span class="prd-pill" :class="taskTone(task.status) && `prd-pill--${taskTone(task.status)}`">
                  <Loader2 v-if="task.status === 'running'" :size="11" class="prd-spin" /><Clock3 v-else-if="task.status === 'queued'" :size="11" /><CheckCircle2 v-else-if="task.status === 'completed'" :size="11" /><XCircle v-else-if="task.status === 'failed'" :size="11" />
                  {{ TASK_STATUS_LABEL[task.status] }}
                </span>
              </td>
              <td><div class="prd-progress"><div class="prd-progress__bar"><div class="prd-progress__fill" :class="{ 'prd-progress__fill--fail': task.status === 'failed' }" :style="{ width: `${progress(task)}%` }" /></div><span>{{ progress(task) }}%</span></div></td>
              <td class="num">{{ task.targetCount }}</td>
              <td class="num">{{ task.collectedCount }}</td>
              <td class="nowrap muted">{{ formatDate(task.startedAt || task.dispatchedAt) }}</td>
              <td class="nowrap">{{ task.startedAt ? formatDuration((task.completedAt || Date.now()) - task.startedAt) : '-' }}</td>
              <td><span v-if="task.error" class="prd-num-red sc-err" :title="task.error">{{ translateError(task.error) }}</span><span v-else class="muted">-</span></td>
              <td class="center nowrap">
                <button v-if="task.collectedCount > 0" class="prd-btn prd-btn--xs" @click="resultFilter.keyword = task.keyword; filterOpen = true">{{ ut('k_0ef38438801b') }}</button>
                <button v-if="task.status === 'queued' || task.status === 'running'" class="prd-btn prd-btn--xs prd-btn--danger" @click="ws.cancelTask(task.id)">{{ ut('k_4d0b4688c787') }}</button>
                <button v-if="task.status === 'failed' || task.status === 'cancelled'" class="prd-btn prd-btn--xs" @click="ws.retryTask(task)"><RefreshCw :size="11" />{{ ut('k_e2d53a6d3a6a') }}</button>
                <button v-if="task.status !== 'queued' && task.status !== 'running'" class="prd-icon-btn prd-icon-btn--danger" :title="ut('k_a00849372603')" @click="ws.removeTask(task.id)"><Trash2 :size="13" /></button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <PrPager v-if="tasks.length > taskPageSize" v-model:page="taskPage" v-model:page-size="taskPageSize" :total="tasks.length" :unit="ut('k_c5680a85b137')" :page-sizes="[10, 20, 50]" />
    </section>

    <!-- 采集商品结果 -->
    <section class="prd-card">
      <div class="prd-card__head">
        <div class="prd-card__title"><Package :size="17" />{{ ut('k_00c92625241e') }}<small>{{ ut('k_e266d268fd97', [formatNumber(filteredResults.length)]) }}</small></div>
        <div class="prd-card__actions">
          <div class="prd-search"><Search :size="14" /><input v-model="resultQuery" class="prd-input prd-input--sm sc-search" :placeholder="ut('k_fc25a0987382')" /></div>
          <button class="prd-btn prd-btn--sm" :class="{ 'prd-btn--soft': filterOpen || activeFilterCount }" @click="filterOpen = !filterOpen"><Filter :size="13" />{{ ut('k_dcce9a144a40') }}<template v-if="activeFilterCount">（{{ activeFilterCount }}）</template></button>
          <button class="prd-btn prd-btn--sm" @click="exportResults()"><Download :size="13" />{{ ut('k_188896795f1d') }}</button>
        </div>
      </div>
      <div v-if="filterOpen" class="sc-filter">
        <label>{{ ut('k_b361e34df983') }}
          <select v-model="resultFilter.keyword" class="prd-select prd-select--sm"><option value="">{{ ut('k_778fc8f99453') }}</option><option v-for="kw in keywords" :key="kw.id" :value="kw.value">{{ kw.value }}</option></select>
        </label>
        <label v-if="resultSources.length > 1">{{ ut('k_9efd200e70ef') }}
          <select v-model="resultFilter.source" class="prd-select prd-select--sm"><option value="">{{ ut('k_778fc8f99453') }}</option><option v-for="value in resultSources" :key="value" :value="value">{{ sourceLabel(value) }}</option></select>
        </label>
        <label :title="priceMixed ? ut('k_aaa963539cd6') : ''">{{ ut('k_7943ea4ebb32', [priceMixed ? ut('k_4b98ed6536a6') : currencyName(priceCurrency)]) }}
          <input v-model="resultFilter.min" :disabled="priceMixed" type="number" class="prd-input prd-input--sm sc-price" :placeholder="ut('k_99b3aef430ec')" />—<input v-model="resultFilter.max" :disabled="priceMixed" type="number" class="prd-input prd-input--sm sc-price" :placeholder="ut('k_2cd489b0a572')" />
        </label>
        <button class="prd-link" @click="Object.assign(resultFilter, { keyword: '', source: '', min: '', max: '' })">{{ ut('k_4bbc4e5fd9db') }}</button>
      </div>
      <div class="prd-table-wrap">
        <table class="prd-table">
          <thead>
            <tr>
              <th class="chk"><input type="checkbox" :checked="pageAllSelected" :aria-label="ut('k_b82f2ebbd900')" @change="togglePageResults" /></th>
              <th>#</th><th>{{ ut('k_751c5853892e') }}</th><th>{{ ut('k_e4b9d694867e') }}</th><th class="num">{{ ut('k_99620280e64f') }}</th><th class="num">{{ ut('k_31ce1fba3891') }}</th><th v-if="hasRating">{{ ut('k_26355cc6bc14') }}</th><th class="center">{{ ut('k_0bf014430dbe') }}</th><th>{{ ut('k_f9fb10d4a84e') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!pagedResults.length"><td colspan="9" class="prd-empty-cell">{{ results.length ? ut('k_673af31825ea') : ut('k_46105fd8dcac') }}</td></tr>
            <tr v-for="(item, index) in pagedResults" :key="item.id" :class="{ 'is-selected': selectedResults.includes(item.id) }">
              <td class="chk"><input v-model="selectedResults" type="checkbox" :value="item.id" /></td>
              <td class="muted">{{ (resultPage - 1) * resultPageSize + index + 1 }}</td>
              <td>
                <div class="prd-product">
                  <PrThumb :result="item" />
                  <div class="prd-product__meta">
                    <span class="prd-product__name" :title="item.title">{{ item.title }}</span>
                    <span class="prd-product__sub">{{ item.keyword }}<template v-if="item.shopName"> | {{ item.shopName }}</template></span>
                  </div>
                </div>
              </td>
              <td class="nowrap"><PrSource :item="item" /></td>
              <td class="num">{{ formatPrice(item) }}</td>
              <td class="num prd-num-green">{{ item.salesValue !== undefined ? formatNumber(item.salesValue) : item.salesText || '-' }}</td>
              <td v-if="hasRating" class="nowrap"><template v-if="ratingOf(item) !== undefined"><span class="prd-star">★</span> {{ ratingOf(item)!.toFixed(1) }}</template><span v-else class="muted">-</span></td>
              <td class="center">
                <button v-if="item.productUrl" class="prd-icon-btn" :title="ut('k_0b4ce434575e')" @click="openLink(item.productUrl)"><ExternalLink :size="14" /></button>
                <button v-else class="prd-icon-btn" :title="ut('k_c024f94f682b')" @click="copyText(item.title, ut('k_42316ef8ca05'))"><Copy :size="14" /></button>
              </td>
              <td class="nowrap muted">{{ formatDate(item.capturedAt) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <PrPager v-model:page="resultPage" v-model:page-size="resultPageSize" :total="filteredResults.length">
        <template #left>
          <span>{{ ut('k_743aaf951e5d') }} <b class="prd-num-green">{{ selectedResults.length }}</b> {{ ut('k_a1304560c23f') }}</span>
          <div class="prd-menu-wrap">
            <button class="prd-btn prd-btn--sm" :disabled="!selectedResults.length" @click="batchMenu = !batchMenu">{{ ut('k_eae7c2c8a99d') }}<ChevronDown :size="13" /></button>
            <div v-if="batchMenu" v-float-menu class="prd-menu prd-menu--up prd-menu--left">
              <button @click="addSelectedToCandidates"><Plus :size="13" />{{ ut('k_631d17a9add4') }}</button>
              <button @click="exportResults(true)"><Download :size="13" />{{ ut('k_4c95a69342fe') }}</button>
              <button class="danger" @click="batchMenu = false; confirmDeleteResults = true"><Trash2 :size="13" />{{ ut('k_42b7a0e01134') }}</button>
            </div>
          </div>
        </template>
      </PrPager>
    </section>

    <!-- Footer -->
    <footer class="prd-footer">
      <div class="prd-footer__left">
        <div v-if="activeTasks.length" class="prd-status-box prd-status-box--running"><Loader2 :size="18" class="prd-spin" /><div><b>{{ ut('k_8c9bdbb6610d', [tasks.length - activeTasks.length, tasks.length]) }}</b><small>{{ ut('k_317ef82ab5ba') }}</small></div></div>
        <div v-else-if="!results.length" class="prd-status-box"><AlertCircle :size="18" /><div><b>{{ ut('k_35eeffe47a8b') }}</b><small>{{ ut('k_fd4e00751ab0') }}</small></div></div>
        <div v-else class="prd-status-box prd-status-box--running"><CheckCircle2 :size="18" /><div><b>{{ ut('k_63fba38118df', [formatNumber(results.length)]) }}</b><small>{{ ut('k_13cc7b7882f0') }}</small></div></div>
        <div v-if="lastError" class="prd-status-box prd-status-box--error"><XCircle :size="18" /><div><b>{{ ut('k_c9cc62345d10', [lastError]) }}</b><small>{{ ut('k_9f4d38290ad1') }}</small></div></div>
      </div>
      <div class="prd-footer__right">
        <span v-if="!canNext" class="prd-footer__hint">{{ ut('k_a3e1a5944d74') }}<br />{{ ut('k_a2f8d6956cb2') }}</span>
        <button class="prd-btn prd-btn--primary prd-btn--lg" :disabled="!canNext" @click="ws.goStep(2)">{{ ut('k_2e5078eb2533') }}<ArrowRight :size="17" /></button>
      </div>
    </footer>

    <PrPairingDialog :open="pairingOpen" @close="pairingOpen = false" @paired="(name) => { ws.notify(`${name} 已连接`, 'success'); ws.refreshSnapshot() }" />
    <PrConfirmDialog :open="confirmDeleteKw" :title="ut('k_d90041c1c7c2')" :message="ut('k_b5d1845a242e', [selectedKw.length])" :confirm-text="ut('k_3755f56f2f83')" @close="confirmDeleteKw = false" @confirm="deleteSelectedKw" />
    <PrConfirmDialog :open="confirmDeleteResults" :title="ut('k_ddfb3ee9a497')" :message="ut('k_54c4d0d68745', [selectedResults.length])" :confirm-text="ut('k_3755f56f2f83')" @close="confirmDeleteResults = false" @confirm="deleteSelectedResults" />
  </div>
</template>

<style scoped>
.sc { display: flex; flex-direction: column; gap: 12px; }
.sc-row { display: grid; gap: 12px; }
.sc-row--top { grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); }
.sc-row--mid { grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); }
.sc-summary { display: grid; grid-template-columns: 82px minmax(0, 1fr); margin: 0; border: 1px solid var(--theme-border); border-radius: 8px; overflow: hidden; }
.sc-summary dt, .sc-summary dd { margin: 0; padding: 7px 12px; border-bottom: 1px solid var(--theme-divider); font-size: 12px; display: flex; align-items: center; gap: 6px; min-width: 0; }
.sc-summary dt { color: var(--theme-text-muted); background: var(--theme-panel-soft); }
.sc-summary dt:nth-last-of-type(1), .sc-summary dd:last-of-type { border-bottom: 0; }
.sc-summary__need { display: block !important; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sc-inline-btn { width: 22px; height: 22px; }
.sc-summary__stats { display: flex; gap: 18px; margin-top: 10px; font-size: 12px; color: var(--theme-text-muted); }
.sc-summary__stats b { color: var(--km-brand-text); font-size: 14px; margin-left: 3px; }
.sc-phone { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 14px; align-items: center; margin-bottom: 10px; }
.sc-phone__status { display: flex; align-items: center; gap: 10px; padding: 8px 16px; border-radius: 8px; background: var(--theme-panel-soft); border: 1px solid var(--theme-border); color: #9ca3af; }
.sc-phone__status.is-on { color: var(--km-brand-text); border-color: color-mix(in srgb, var(--theme-accent) 35%, transparent); }
.sc-phone__status b { display: block; color: var(--theme-text); font-size: 16px; }
.sc-phone__status small { color: var(--theme-text-muted); font-size: 12px; }
.sc-phone__endpoint { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.sc-phone__endpoint small { font-size: 12px; color: var(--theme-text-muted); }
.sc-copy-field { display: flex; align-items: center; justify-content: space-between; gap: 6px; height: 32px; padding: 0 4px 0 10px; border-radius: 6px; background: var(--theme-input); border: 1px solid var(--theme-border); font-size: 12px; min-width: 0; }
.sc-copy-field span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sc-phone__actions { display: inline-flex; gap: 8px; }
.sc-devices { max-height: 186px; }
.sc-device { display: inline-flex; align-items: center; gap: 7px; }
.sc-device svg, .sc-battery svg { color: var(--km-brand-text); }
.sc-battery { display: inline-flex; align-items: center; gap: 5px; }
.sc-kw-add { display: flex; gap: 8px; margin-bottom: 8px; }
.sc-kw-add .prd-input { flex: 1; }
.sc-kw-table { max-height: 236px; }
.sc-kw-foot { display: flex; justify-content: space-between; align-items: center; margin-top: 8px; font-size: 12px; color: var(--theme-text-secondary); }
.sc-kw-foot label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
.sc-settings__grid { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 18px; align-items: center; }
.sc-settings__fields { display: flex; flex-direction: column; gap: 14px; }
.sc-field { display: grid; grid-template-columns: 170px minmax(0, 220px); align-items: center; gap: 10px; font-size: 13px; color: var(--theme-text-secondary); }
.sc-num { width: 120px; }
.sc-switches { display: flex; flex-direction: column; gap: 12px; }
.sc-settings__go { display: flex; flex-direction: column; align-items: stretch; gap: 8px; min-width: 200px; }
.sc-start { height: 46px; font-size: 16px; }
.sc-settings__hint { display: inline-flex; align-items: flex-start; gap: 5px; font-size: 12px; color: var(--theme-text-muted); line-height: 1.4; max-width: 220px; }
.sc-settings__hint.is-warn { color: var(--km-warning); }
.sc-err { display: inline-block; max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.sc-search { width: 200px; }
.sc-filter { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; padding: 10px 12px; margin-bottom: 10px; border-radius: 8px; background: var(--theme-panel-soft); border: 1px solid var(--theme-border); font-size: 12px; color: var(--theme-text-secondary); }
.sc-filter label { display: inline-flex; align-items: center; gap: 8px; }
.sc-price { width: 100px; }
@media (max-width: 1280px) {
  .sc-row--top, .sc-row--mid { grid-template-columns: 1fr; }
}
@media (max-width: 760px) {
  .sc-phone, .sc-settings__grid { grid-template-columns: 1fr; }
  .sc-field { grid-template-columns: 1fr; }
}
</style>
