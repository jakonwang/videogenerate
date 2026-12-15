<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  AlertCircle, ArrowLeft, Check, Coins, DatabaseZap, Download, Factory, Filter, Layers, Link2, Loader2, Package, Play, RotateCcw, ScanLine, Square, Star, Trophy, Upload,
} from 'lucide-vue-next'
import {
  API_SOURCE_PAGE,
  SOURCING_REJECT_LABEL,
  isApiSource,
  SOURCING_SCORE_MAX,
  sortByScore,
  type SourcingItem,
  type SourcingRunDetail,
} from '../../../../../../shared/sourcingPick'
import PrPager from '../PrPager.vue'
import SourcingStepper, { type SourcingStep } from './SourcingStepper.vue'

const props = defineProps<{ runId: string }>()
const emit = defineEmits<{ back: []; notify: [text: string, tone: 'info' | 'success' | 'error']; spent: [] }>()

const api = window.api.sourcingPick
const router = useRouter()
const detail = ref<SourcingRunDetail | null>(null)
const busy = ref('')
const view = ref<'all' | 'picked' | 'unpicked' | 'rejected'>('all')
const sortKey = ref<'score' | 'priceAsc' | 'priceDesc' | 'sales'>('score')
const categories = ref<string[]>([])
const factories = ref<string[]>([])
const minScore = ref(0)
const price = reactive({ min: '', max: '' })
const page = ref(1)
const pageSize = ref(50)
const topN = ref(60)
const topK = ref(12)
const hoverId = ref('')
const lightbox = ref('')
const writeOpen = ref(false)
const writeForm = reactive({ purchaseValue: '是', clearOthers: false })
const REFILL_LIMITS = [100, 300, 500, 1000, 2000]
const refillOpen = ref(false)
const refillLimit = ref(300)

let timer: ReturnType<typeof setInterval> | null = null
const running = computed(() => ['reading', 'filtering', 'scoring'].includes(detail.value?.run.status || ''))
const run = computed(() => detail.value?.run)
const items = computed(() => detail.value?.items || [])
const fileSrc = (path?: string) => (path ? `vg://file?path=${encodeURIComponent(path)}` : '')
const errorText = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))
const yuan = (fen: number) => `¥${(fen / 100).toFixed(2)}`
const salesText = (n: number) => (n >= 10000 ? `${(n / 10000).toFixed(1)}万` : String(n))
const hasSales = computed(() => items.value.some((item) => item.sales !== undefined))
watch(() => detail.value?.run.status, (status, previous) => {
  if (previous === 'reading' && status !== 'reading') emit('spent')
})
const dataCostText = computed(() => {
  const cost = run.value?.dataCost
  if (!cost?.calls) return ''
  return `数据费用 ${yuan(cost.fen)}${cost.points ? `（${cost.points} 点）` : ''}${cost.cached ? ` · 缓存免费 ${cost.cached} 次` : ''}`
})
const money = (value: number) => value.toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })

async function load() {
  try {
    detail.value = await api.getRun(props.runId)
  } catch (error) {
    emit('notify', errorText(error), 'error')
  }
}

watch(running, (value) => {
  // 读完货源 / 跑完后刷新顶部的数据费用
  if (!value) emit('spent')
  if (value && !timer) timer = setInterval(() => void load(), 1500)
  if (!value && timer) {
    clearInterval(timer)
    timer = null
  }
})

const scoredItems = computed(() => items.value.filter((item) => !item.rejected && item.score !== undefined))
const pickedItems = computed(() => items.value.filter((item) => item.picked))
const pickedCost = computed(() => pickedItems.value.reduce((sum, item) => sum + (item.price || 0) * (run.value?.profile.quantity || 1), 0))
const avgPicked = computed(() => (pickedItems.value.length ? Math.round(pickedItems.value.reduce((sum, item) => sum + (item.score || 0), 0) / pickedItems.value.length) : 0))
/** 没下到商品图而被淘汰的款：结束后也给个入口再下一次（图片地址失效、网络抖动都会这样） */
const noImageCount = computed(() => items.value.filter((item) => item.rejected === 'noimage').length)
const hardRejected = computed(() => items.value.filter((item) => item.rejected && item.rejected !== 'duplicate').length)

const categoryCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const item of scoredItems.value) counts.set(item.category || '其他', (counts.get(item.category || '其他') || 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1])
})
const factoryCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const item of items.value) if (!item.rejected && item.factory) counts.set(item.factory, (counts.get(item.factory) || 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
})
const histogram = computed(() => {
  const bins = Array.from({ length: 10 }, () => 0)
  for (const item of scoredItems.value) bins[Math.min(9, Math.floor((item.score || 0) / 10))] += 1
  const max = Math.max(1, ...bins)
  return bins.map((count, index) => ({ from: index * 10, count, height: Math.max(6, (count / max) * 100) }))
})

const filtered = computed(() => {
  const lo = Number(price.min) || 0
  const hi = Number(price.max) || Infinity
  const list = items.value.filter((item) => {
    if (view.value === 'picked' && !item.picked) return false
    if (view.value === 'unpicked' && (item.picked || item.rejected)) return false
    if (view.value === 'rejected' && !item.rejected) return false
    if (view.value === 'all' && item.rejected === 'duplicate') return false
    if (categories.value.length && !categories.value.includes(item.category || '其他')) return false
    if (factories.value.length && !factories.value.includes(item.factory)) return false
    if (minScore.value && (item.score ?? -1) < minScore.value) return false
    if (item.price !== undefined && (item.price < lo || item.price > hi)) return false
    return true
  })
  if (sortKey.value === 'score') return sortByScore(list)
  if (sortKey.value === 'sales') return [...list].sort((a, b) => (b.sales ?? -1) - (a.sales ?? -1))
  const dir = sortKey.value === 'priceAsc' ? 1 : -1
  return [...list].sort((a, b) => dir * ((a.price ?? Infinity) - (b.price ?? Infinity)))
})
const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
watch([view, categories, factories, minScore, () => price.min, () => price.max, sortKey], () => { page.value = 1 })

const counts = computed(() => ({
  all: items.value.filter((item) => item.rejected !== 'duplicate').length,
  picked: pickedItems.value.length,
  unpicked: items.value.filter((item) => !item.picked && !item.rejected).length,
  rejected: items.value.filter((item) => item.rejected).length,
}))

function toggle(list: typeof categories, value: string) {
  list.value = list.value.includes(value) ? list.value.filter((item) => item !== value) : [...list.value, value]
}
function resetFilters() {
  categories.value = []
  factories.value = []
  minScore.value = 0
  price.min = ''
  price.max = ''
}

function scoreClass(item: SourcingItem) {
  const score = item.score ?? 0
  return score >= 80 ? 's1' : score >= 60 ? 's2' : 's3'
}
function groupOthers(item: SourcingItem) {
  if (!item.groupId) return []
  return items.value.filter((other) => other.groupId === item.groupId && other.id !== item.id)
}
function popLeft(index: number) {
  return index % 5 >= 3
}

async function act<T>(name: string, task: () => Promise<T>) {
  busy.value = name
  try {
    return await task()
  } catch (error) {
    emit('notify', errorText(error), 'error')
    return undefined
  } finally {
    busy.value = ''
  }
}

async function togglePick(item: SourcingItem) {
  if (item.rejected || item.score === undefined) return
  const next = await act('pick', () => api.setPicked(props.runId, [item.id], !item.picked))
  if (next) detail.value = next
}
async function doPickTop() {
  const next = await act('top', () => api.pickTop(props.runId, topN.value))
  if (next) {
    detail.value = next
    view.value = 'picked'
    emit('notify', `已按评分取前 ${next.run.picked} 款`, 'success')
  }
}
async function doMarkTop() {
  if (!pickedItems.value.length) return emit('notify', '先勾选或「取前 N 款」入选', 'info')
  const next = await act('mark', () => api.markTop(props.runId, topK.value))
  if (next) detail.value = next
}
async function clearPicked() {
  const next = await act('clear', () => api.setPicked(props.runId, pickedItems.value.map((item) => item.id), false))
  if (next) detail.value = next
}
async function exportExcel() {
  const file = await act('export', () => api.exportExcel(props.runId))
  if (!file) return
  const saved = await window.api.saveFileAs({ sourcePath: file.path, defaultFileName: file.fileName, title: '导出带图 Excel' })
  if (saved?.ok) emit('notify', `已导出 ${file.count} 款`, 'success')
}
async function writeBack() {
  const result = await act('write', () => api.writeBack({ runId: props.runId, purchaseValue: writeForm.purchaseValue, clearOthers: writeForm.clearOthers }))
  if (!result) return
  writeOpen.value = false
  emit('notify', `已回写飞书：${result.updated} 款填好数量和「${writeForm.purchaseValue}」${result.cleared ? `，取消了 ${result.cleared} 条` : ''}`, 'success')
}
async function addToResearch() {
  const result = await act('research', () => api.addToResearch(props.runId))
  if (!result) return
  emit('notify', `已建选品方案，${result.count} 款进入「确定商品」`, 'success')
  void router.push({ name: 'product-research-detail', params: { schemeId: result.schemeId } })
}
async function resume() {
  await act('resume', () => api.resume(props.runId))
  await load()
}
function openRefill() {
  const was = run.value?.source.options?.limit || 100
  refillLimit.value = REFILL_LIMITS.find((n) => n >= was) || 2000
  refillOpen.value = true
}
async function refill() {
  const result = await act('refill', () => api.refill(props.runId, refillLimit.value))
  if (!result) return
  refillOpen.value = false
  emit('notify', '开始补读货源，读到的新货会接着评分', 'info')
  await load()
}
async function cancel() {
  await act('cancel', () => api.cancel(props.runId))
  await load()
}
function openLink(url?: string) {
  if (url) void window.api.openExternal(url)
}

const progress = computed(() => {
  const r = run.value
  if (!r) return 0
  if (r.status === 'reading') return 5
  if (r.status === 'filtering') return 15
  return r.toScore ? Math.round(15 + 85 * (r.scored / r.toScore)) : 100
})

const STAGES = ['reading', 'filtering', 'scoring', 'done'] as const
const steps = computed<SourcingStep[]>(() => {
  const r = run.value
  if (!r) return []
  const stopped = r.status === 'failed' || r.status === 'cancelled' || r.status === 'interrupted'
  // 停下来时算停在哪一步：有评分进度就是评分，读到了商品就是预筛，否则是读取
  const at = r.status === 'done' ? 3 : stopped ? (r.scored > 0 || r.toScore > 0 ? 2 : r.total > 0 ? 1 : 0) : STAGES.indexOf(r.status as (typeof STAGES)[number])
  const state = (index: number): SourcingStep['state'] => {
    if (index < at || (r.status === 'done' && index === 3)) return 'done'
    if (index > at) return 'todo'
    if (stopped) return 'error'
    return 'running'
  }
  const stopText = r.status === 'failed' ? '出错了' : r.status === 'cancelled' ? '已停止' : '软件关闭时中断'
  const rejected = r.rejected
  return [
    { title: '读取货源', state: state(0), detail: at > 0 ? `${r.source.label} · ${r.total} 款${r.dataCost?.fen ? ` · ${yuan(r.dataCost.fen)}` : ''}` : state(0) === 'error' ? stopText : '正在读取表格和图片…' },
    { title: '免费预筛', state: state(1), detail: at > 1 ? `淘汰 ${rejected} 款 · 同款合并 ${r.groups} 组` : at === 1 ? (stopped ? stopText : '按单价、厂家、同图筛选…') : '单价、厂家、同图合并' },
    {
      title: 'AI 评分',
      state: state(2),
      detail: at > 2 ? `已评 ${r.scored} 款 · AI 调用 ${r.aiCalls} 次` : at === 2 ? (stopped ? `${stopText} · 已评 ${r.scored}/${r.toScore}` : `已评 ${r.scored} / ${r.toScore} 款`) : '按爆款画像逐款打分',
      progress: r.toScore ? Math.round((r.scored / r.toScore) * 100) : 0,
    },
    { title: '挑选导出', state: r.status === 'done' ? (pickedItems.value.length ? 'done' : 'active') : 'todo', detail: r.status === 'done' ? (pickedItems.value.length ? `已入选 ${pickedItems.value.length} 款` : '取前 N 款，再导出或回写') : '评分完成后挑选' },
  ]
})

onMounted(async () => {
  await load()
  if (running.value && !timer) timer = setInterval(() => void load(), 1500)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})
</script>

<template>
  <div v-if="run" class="sp" data-testid="sp-result">
    <div class="sp-bar">
      <button class="prd-btn prd-btn--ghost prd-btn--sm" @click="emit('back')"><ArrowLeft :size="14" />挑款记录</button>
      <div>
        <b style="font-size: 16px">{{ run.name }}<span v-if="run.origin" class="sp-from" :title="run.origin.label">竞店拆解</span></b>
        <div class="sp-muted">{{ run.source.label }} · {{ run.total }} 款 · {{ new Date(run.createdAt).toLocaleString() }}{{ run.aiCalls ? ` · AI 调用 ${run.aiCalls} 次` : '' }}<template v-if="dataCostText"> · <span class="sp-datacost" data-testid="sp-run-datacost">{{ dataCostText }}</span></template>{{ run.model ? ` · ${run.model}` : '' }}</div>
      </div>
      <div class="sp-bar__r">
        <button class="prd-btn prd-btn--outline" :disabled="!!busy || !scoredItems.length" data-testid="sp-export" @click="exportExcel"><Loader2 v-if="busy === 'export'" :size="14" class="prd-spin" /><Download v-else :size="14" />{{ busy === 'export' ? '正在取高清图，约 1 分钟' : '导出带图 Excel' }}</button>
        <button v-if="isApiSource(run.source.kind)" class="prd-btn prd-btn--outline" :disabled="!!busy || running" data-testid="sp-refill" @click="openRefill"><DatabaseZap :size="14" />补读货源</button>
        <button v-if="run.source.kind === 'feishu'" class="prd-btn prd-btn--outline" :disabled="!!busy || !pickedItems.length" @click="writeOpen = true"><Upload :size="14" />回写飞书</button>
        <button class="prd-btn prd-btn--primary" :disabled="!!busy || !pickedItems.length" @click="addToResearch"><Package :size="14" />入选款加入选品</button>
      </div>
    </div>

    <SourcingStepper :steps="steps" />

    <div v-if="running || run.status !== 'done' || run.error || noImageCount" class="sp-progress" :class="{ 'is-error': run.status === 'failed' }" data-testid="sp-progress">
      <Loader2 v-if="running" :size="16" class="prd-spin" /><AlertCircle v-else :size="16" />
      <span v-if="!running && run.status === 'done' && !run.error && noImageCount" data-testid="sp-noimage-note">有 {{ noImageCount }} 款没下到商品图，没参加评分。重新下载不再收数据费，下到图的款会接着做 AI 评分</span>
      <span v-else>{{ run.stageText }}<template v-if="run.error">：{{ run.error }}</template></span>
      <div v-if="running" class="sp-progress__bar"><i :style="{ width: `${progress}%` }" /></div>
      <span v-else style="flex: 1" />
      <button v-if="running" class="prd-btn prd-btn--outline prd-btn--sm" @click="cancel"><Square :size="12" />停止</button>
      <button v-else class="prd-btn prd-btn--soft prd-btn--sm" :disabled="!!busy" @click="resume"><Play :size="12" />{{ run.status === 'done' && !run.error && noImageCount ? '重新下载图片' : '继续' }}</button>
    </div>

    <div v-if="run.readGaps && !running" class="sp-progress" data-testid="sp-read-gaps">
      <AlertCircle :size="16" />
      <span>货源没读全：<template v-if="run.readGaps.pages">有 {{ run.readGaps.pages }} 页（约 {{ run.readGaps.items }} 款）平台一直采集失败</template><template v-if="run.readGaps.pages && run.readGaps.entries.length">；</template><template v-if="run.readGaps.entries.length">{{ run.readGaps.entries.length }} 项没读全（{{ run.readGaps.entries.join('；') }}）</template>。读不到的不收费，过一会儿点右上角「补读货源」可以补上</span>
    </div>

    <div class="sp-kpis">
      <div class="sp-kpi" style="--sp-c: var(--prd-blue)">
        <span class="sp-kpi__icon"><ScanLine :size="18" /></span>
        <div style="flex: 1; min-width: 0">
          <small>扫描商品</small><b>{{ run.total }}</b>
          <div class="sp-funnel">
            <i :style="{ width: `${run.total ? (hardRejected / run.total) * 100 : 0}%`, background: 'var(--theme-text-muted)' }" />
            <i :style="{ width: `${run.total ? (run.toScore / run.total) * 100 : 0}%`, background: 'var(--prd-blue)' }" />
          </div>
          <p>预筛淘汰 {{ hardRejected }} · AI 评分 {{ run.scored }}/{{ run.toScore }}</p>
        </div>
      </div>
      <div class="sp-kpi" style="--sp-c: var(--prd-violet)">
        <span class="sp-kpi__icon"><Layers :size="18" /></span>
        <div><small>同款合并</small><b>{{ run.groups }}<em>组</em></b><p>同图不同价，默认留最便宜</p></div>
      </div>
      <div class="sp-kpi" style="--sp-c: var(--prd-green)">
        <span class="sp-kpi__icon"><Star :size="18" /></span>
        <div><small>已入选</small><b>{{ pickedItems.length }}<em>款</em></b><p>{{ pickedItems.length ? `平均 ${avgPicked} 分 · 共 ${pickedItems.length * run.profile.quantity} 个` : '勾选卡片或「取前 N 款」' }}</p></div>
      </div>
      <div class="sp-kpi" style="--sp-c: var(--prd-amber)">
        <span class="sp-kpi__icon"><Coins :size="18" /></span>
        <div><small>预计采购</small><b>¥{{ money(pickedCost) }}</b><p>{{ pickedItems.length ? `每款 ${run.profile.quantity} 个 · 均价 ¥${money(pickedCost / pickedItems.length / run.profile.quantity)}` : '—' }}</p></div>
      </div>
    </div>

    <div class="sp-result">
      <aside class="sp-card">
        <header class="sp-card__head">
          <span class="sp-card__icon"><Filter :size="15" /></span><h3>筛选</h3>
          <div class="sp-card__head-r"><button class="prd-btn prd-btn--ghost prd-btn--sm" @click="resetFilters"><RotateCcw :size="12" />重置</button></div>
        </header>
        <div class="sp-card__body sp-filter">
          <div class="sp-filter__grp">
            <div class="sp-label"><b>分类</b>AI 自动归类</div>
            <button class="sp-fl" :class="{ 'is-on': !categories.length }" @click="categories = []"><span>全部</span><em>{{ scoredItems.length }}</em></button>
            <button v-for="[name, count] in categoryCounts" :key="name" class="sp-fl" :class="{ 'is-on': categories.includes(name) }" @click="toggle(categories, name)"><span>{{ name }}</span><em>{{ count }}</em></button>
          </div>
          <div class="sp-filter__grp">
            <div class="sp-label"><b>评分</b>{{ minScore ? `≥ ${minScore}` : '不限' }}</div>
            <div class="sp-hist">
              <button v-for="bin in histogram" :key="bin.from" :class="{ 'is-on': minScore && bin.from >= minScore }" :style="{ height: `${bin.height}%` }" :title="`${bin.from}–${bin.from + 9} 分：${bin.count} 款，点击只看 ≥ ${bin.from}`" @click="minScore = minScore === bin.from ? 0 : bin.from" />
            </div>
            <div class="sp-muted" style="display: flex; justify-content: space-between"><span>0</span><span>100</span></div>
          </div>
          <div class="sp-filter__grp">
            <div class="sp-label"><b>单价</b>元</div>
            <div class="sp-range"><input v-model="price.min" class="prd-input" placeholder="最低" /><span class="sp-muted">–</span><input v-model="price.max" class="prd-input" placeholder="最高" /></div>
          </div>
          <div v-if="factoryCounts.length" class="sp-filter__grp">
            <div class="sp-label"><b>厂家</b></div>
            <button v-for="[name, count] in factoryCounts" :key="name" class="sp-fl" :class="{ 'is-on': factories.includes(name) }" :title="name" @click="toggle(factories, name)"><span>{{ name }}</span><em>{{ count }}</em></button>
          </div>
        </div>
      </aside>

      <section class="sp-card sp-wallcard">
        <div class="sp-wallbar">
          <button class="sp-chip" :class="{ 'is-on': view === 'all' }" @click="view = 'all'">全部 {{ counts.all }}</button>
          <button class="sp-chip" :class="{ 'is-on': view === 'picked' }" @click="view = 'picked'">已入选 {{ counts.picked }}</button>
          <button class="sp-chip" :class="{ 'is-on': view === 'unpicked' }" @click="view = 'unpicked'">未选 {{ counts.unpicked }}</button>
          <button class="sp-chip" :class="{ 'is-on': view === 'rejected' }" @click="view = 'rejected'">淘汰 {{ counts.rejected }}</button>
          <div class="sp-bar__r">
            <select v-model="sortKey" class="prd-select prd-select--sm">
              <option value="score">评分从高到低</option>
              <option value="priceAsc">单价从低到高</option>
              <option value="priceDesc">单价从高到低</option>
              <option v-if="hasSales" value="sales">平台销量从高到低</option>
            </select>
            <span class="prd-btn prd-btn--sm" style="padding-right: 4px">
              <button class="sp-toggle" style="color: inherit" :disabled="!!busy || !scoredItems.length" data-testid="sp-pick-top" @click="doPickTop"><Star :size="13" />按评分取前</button>
              <input v-model.number="topN" class="prd-input sp-num" type="number" min="1" />款
            </span>
            <span class="prd-btn prd-btn--sm" style="padding-right: 4px">
              <button class="sp-toggle" style="color: inherit" :disabled="!!busy" @click="doMarkTop"><Trophy :size="13" />标出最爆 TOP</button>
              <input v-model.number="topK" class="prd-input sp-num" type="number" min="1" />
            </span>
          </div>
        </div>
        <div v-if="pickedItems.length" class="sp-selbar">
          <Check :size="14" style="color: var(--theme-accent)" />已入选 <b>{{ pickedItems.length }}</b> 款 · 每款 {{ run.profile.quantity }} 个 · 合计 <b>¥{{ money(pickedCost) }}</b>
          <button class="prd-btn prd-btn--ghost prd-btn--sm" style="margin-left: auto" :disabled="!!busy" @click="clearPicked">清空入选</button>
        </div>

        <div v-if="!paged.length" class="prd-empty" style="padding: 48px 16px; text-align: center; color: var(--theme-text-muted)">
          {{ running ? '正在挑款，评好的款会陆续出现在这里…' : '没有符合筛选条件的款' }}
        </div>
        <div v-else class="sp-wall">
          <div
            v-for="(item, index) in paged"
            :key="item.id"
            class="sp-item"
            :class="{ 'is-picked': item.picked, 'is-rejected': item.rejected }"
            :style="{ zIndex: hoverId === item.id ? 5 : undefined }"
            data-testid="sp-item"
          >
            <div class="sp-item__img" @mouseenter="hoverId = item.id" @mouseleave="hoverId = ''" @click="lightbox = item.imagePath || ''">
              <img v-if="item.imagePath" :src="fileSrc(item.imagePath)" alt="" loading="lazy" />
              <span v-if="item.score !== undefined" class="sp-score" :class="scoreClass(item)">{{ item.score }}</span>
              <span v-else-if="item.rejected" class="sp-score s3">—</span>
              <span v-if="item.rank" class="sp-rank"><Trophy :size="11" />TOP{{ item.rank }}</span>
              <span v-if="(item.groupSize || 0) > 1" class="sp-group"><Layers :size="11" />同款 {{ item.groupSize }} 家</span>
              <button v-if="!item.rejected && item.score !== undefined" class="sp-check" :title="item.picked ? '取消入选' : '入选'" @click.stop="togglePick(item)"><Check v-if="item.picked" :size="15" :stroke-width="3" /></button>
            </div>
            <div class="sp-item__body">
              <div class="sp-price" :class="{ 'is-bad': item.rejected === 'price' }">
                <b><small>¥</small>{{ item.price ?? (item.priceText || '—') }}</b>
                <em v-if="item.sales !== undefined" class="sp-sales" title="平台销量">销 {{ salesText(item.sales) }}</em>
                <span>{{ item.rejected ? SOURCING_REJECT_LABEL[item.rejected] : item.category }}</span>
              </div>
              <div class="sp-itags"><i v-for="tag in item.tags.slice(0, 3)" :key="tag">{{ tag }}</i></div>
              <div class="sp-reason" :title="item.title">{{ item.reason || item.title || '—' }}</div>
              <div class="sp-foot">
                <Factory :size="12" style="flex: none" /><span :title="item.factory">{{ item.factory || '未知厂家' }}</span>
                <button v-if="item.url" @click="openLink(item.url)"><Link2 :size="12" />链接</button>
              </div>
            </div>

            <div v-if="hoverId === item.id && item.scores" class="sp-pop" :class="{ 'is-left': popLeft(index) }">
              <h4>评分明细 <b>{{ item.score }}</b></h4>
              <div class="sp-bar-row" style="--sp-c: var(--theme-accent)"><span>爆款元素</span><i><i :style="{ width: `${(item.scores.element / SOURCING_SCORE_MAX.element) * 100}%` }" /></i><span>{{ item.scores.element }}/{{ SOURCING_SCORE_MAX.element }}</span></div>
              <div class="sp-bar-row" style="--sp-c: var(--prd-blue)"><span>精致度</span><i><i :style="{ width: `${(item.scores.finesse / SOURCING_SCORE_MAX.finesse) * 100}%` }" /></i><span>{{ item.scores.finesse }}/{{ SOURCING_SCORE_MAX.finesse }}</span></div>
              <div class="sp-bar-row" style="--sp-c: var(--prd-amber)"><span>价格优势</span><i><i :style="{ width: `${(item.scores.price / SOURCING_SCORE_MAX.price) * 100}%` }" /></i><span>{{ item.scores.price }}/{{ SOURCING_SCORE_MAX.price }}</span></div>
              <div class="sp-bar-row" style="--sp-c: var(--prd-violet)"><span>不重复</span><i><i :style="{ width: `${(item.scores.unique / SOURCING_SCORE_MAX.unique) * 100}%` }" /></i><span>{{ item.scores.unique }}/{{ SOURCING_SCORE_MAX.unique }}</span></div>
              <div v-if="item.scores.heat !== undefined" class="sp-bar-row" style="--sp-c: var(--prd-red)" data-testid="sp-heat"><span>市场热度</span><i><i :style="{ width: `${(item.scores.heat / SOURCING_SCORE_MAX.heat) * 100}%` }" /></i><span>{{ item.scores.heat }}/{{ SOURCING_SCORE_MAX.heat }}</span></div>
              <p v-if="item.scores.heat !== undefined" class="sp-muted" style="margin-top: 2px">热度按 1688 销量在本次候选里的排名算；加上热度后总分按 110 折回 100</p>
              <p>{{ item.reason || '—' }}<br /><span class="sp-muted">{{ item.title }}</span></p>
              <div v-if="groupOthers(item).length" class="sp-pop__others">
                <span>同款其他货源</span>
                <div v-for="other in groupOthers(item).slice(0, 5)" :key="other.id"><span>{{ other.factory || '未知厂家' }}</span><b>¥{{ other.price ?? other.priceText }}</b></div>
              </div>
            </div>
          </div>
        </div>
        <div v-if="filtered.length > pageSize" style="padding: 0 14px 14px">
          <PrPager v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" :page-sizes="[50, 100, 200]" unit="款" />
        </div>
      </section>
    </div>

    <Teleport to="body">
      <div v-if="lightbox" class="sp-lightbox" @click="lightbox = ''"><img :src="fileSrc(lightbox)" alt="" /></div>
      <div v-if="refillOpen && run" class="vg-scope prd-backdrop" data-testid="sp-refill-dialog" @click.self="busy !== 'refill' && (refillOpen = false)">
        <div class="prd-dialog" role="dialog" aria-modal="true">
          <div class="prd-dialog__head">
            <div class="prd-dialog__title">
              <span class="prd-dialog__title-icon"><DatabaseZap :size="19" /></span>
              <div><h2>补读货源</h2><p>把「{{ run.source.label }}」再读一遍，只加这次还没有的款，接着下图、合并和 AI 评分；已经评过的款和入选不变。</p></div>
            </div>
          </div>
          <div class="prd-dialog__body" style="display: flex; flex-direction: column; gap: 12px; padding: 16px 24px">
            <div class="sp-limit">
              <span>{{ run.source.input.includes('\n') ? '每一项读多少款' : '读多少款' }}</span>
              <div class="sp-seg sp-seg--sm">
                <button v-for="n in REFILL_LIMITS" :key="n" :class="{ 'is-on': refillLimit === n }" :data-testid="`sp-refill-limit-${n}`" @click="refillLimit = n">{{ n }}</button>
              </div>
            </div>
            <p class="sp-muted" style="margin: 0; font-size: 12.5px; line-height: 1.6">
              平台一时采集失败的页会自动多试几次。24 小时内读过的页免费；更早的页要重新收数据费（{{ API_SOURCE_PAGE[run.source.kind]?.name || '' }} 每页约 {{ API_SOURCE_PAGE[run.source.kind]?.size || 20 }} 款），新读到的款评分照常扣点。
            </p>
          </div>
          <div class="prd-dialog__foot">
            <div class="prd-dialog__foot-actions">
              <button class="prd-btn prd-btn--outline" :disabled="busy === 'refill'" @click="refillOpen = false">取消</button>
              <button class="prd-btn prd-btn--primary" :disabled="busy === 'refill'" data-testid="sp-refill-go" @click="refill">{{ busy === 'refill' ? '开始中…' : '开始补读' }}</button>
            </div>
          </div>
        </div>
      </div>
      <div v-if="writeOpen" class="vg-scope prd-backdrop" @click.self="busy !== 'write' && (writeOpen = false)">
        <div class="prd-dialog" role="dialog" aria-modal="true">
          <div class="prd-dialog__head">
            <div class="prd-dialog__title">
              <span class="prd-dialog__title-icon"><Upload :size="19" /></span>
              <div><h2>回写飞书</h2><p>{{ pickedItems.length }} 款入选款：「{{ run.source.fields.quantity || '数量' }}」填 {{ run.profile.quantity }}，「{{ run.source.fields.purchase || '是否购买' }}」填下面的值。</p></div>
            </div>
          </div>
          <div class="prd-dialog__body" style="display: flex; flex-direction: column; gap: 12px; padding: 16px 24px">
            <label class="prd-field"><span>「{{ run.source.fields.purchase || '是否购买' }}」填</span><input v-model="writeForm.purchaseValue" class="prd-input" /></label>
            <label style="display: flex; gap: 8px; align-items: flex-start; font-size: 13px; line-height: 1.5">
              <input v-model="writeForm.clearOthers" type="checkbox" style="margin-top: 3px" />
              <span>同时把这个视图里<b>其他</b>已填「{{ writeForm.purchaseValue }}」的记录取消（清空数量和是否购买），表里只留这 {{ pickedItems.length }} 款</span>
            </label>
          </div>
          <div class="prd-dialog__foot">
            <div class="prd-dialog__foot-actions">
              <button class="prd-btn prd-btn--outline" :disabled="busy === 'write'" @click="writeOpen = false">取消</button>
              <button class="prd-btn prd-btn--primary" :disabled="busy === 'write' || !writeForm.purchaseValue.trim()" @click="writeBack">{{ busy === 'write' ? '回写中…' : '回写' }}</button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
  <div v-else class="sp-muted" style="padding: 40px; text-align: center"><Loader2 :size="16" class="prd-spin" /></div>
</template>
