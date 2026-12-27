<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import PageQueue from '../../../components/PageQueue.vue'
import { ut } from '@/lib/uiText'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  AlertCircle, ArrowLeft, Check, DatabaseZap, Download, Factory, Filter, Link2, Loader2, Package, Play, RotateCcw, Square, Star, Trophy, Upload,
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
import { SOURCE_STYLE, runTitle } from './sourceStyle'

const props = defineProps<{ runId: string; pickedOnly?: boolean }>()
const emit = defineEmits<{ back: []; notify: [text: string, tone: 'info' | 'success' | 'error']; spent: [] }>()

const api = window.api.sourcingPick
const router = useRouter()
const detail = ref<SourcingRunDetail | null>(null)
const busy = ref('')
const view = ref<'all' | 'picked' | 'unpicked' | 'rejected'>(props.pickedOnly ? 'picked' : 'all')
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
const salesText = (n: number) => (n >= 10000 ? ut('k_605a26fe2e82', [(n / 10000).toFixed(1)]) : String(n))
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

/** 模板里 ref 会自动取值，直接传 ref 进来拿到的是数组，所以按名字找 */
function toggle(kind: 'categories' | 'factories', value: string) {
  const list = kind === 'categories' ? categories : factories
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
    emit('notify', ut('k_f32420a56a15', [next.run.picked]), 'success')
  }
}
async function doMarkTop() {
  if (!pickedItems.value.length) return emit('notify', ut('k_993c7f9bb321'), 'info')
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
  const saved = await window.api.saveFileAs({ sourcePath: file.path, defaultFileName: file.fileName, title: ut('k_8fbdc64d73c1') })
  if (saved?.ok) emit('notify', ut('k_421dc3184cf8', [file.count]), 'success')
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
  emit('notify', ut('k_44f702ccb9c0', [result.count]), 'success')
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
  emit('notify', ut('k_437efdf12498'), 'info')
  await load()
}
async function cancel() {
  await act('cancel', () => api.cancel(props.runId))
  await load()
}
function openLink(url?: string) {
  if (url) void window.api.shell.openExternal(url)
}

const progress = computed(() => {
  const r = run.value
  if (!r) return 0
  if (r.status === 'reading') return 5
  if (r.status === 'filtering') return 15
  return r.toScore ? Math.round(15 + 85 * (r.scored / r.toScore)) : 100
})

/** 标题下面一行：这次从多少款里挑的、花了多少 */
const facts = computed(() => {
  const r = run.value
  if (!r) return []
  return [
    new Date(r.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }),
    r.total ? `扫描 ${r.total} 款` : '',
    r.groups ? `同款合并 ${r.groups} 组` : '',
    r.scored ? `评分 ${r.scored} 款` : '',
  ].filter(Boolean)
})
const techNote = computed(() => [run.value?.aiCalls ? `AI 调用 ${run.value.aiCalls} 次` : '', run.value?.model || '', dataCostText.value].filter(Boolean).join(' · '))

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
    <div class="sp-head">
      <button class="prd-btn prd-btn--outline prd-btn--sm" @click="emit('back')"><ArrowLeft :size="14" />{{ ut('k_32b7399451b8') }}</button>
      <div class="sp-head__text">
        <b><span :title="run.name">{{ runTitle(run) }}</span><span v-if="run.origin" class="sp-from" :title="run.origin.label">{{ ut('k_a3ea9fde49b2') }}</span></b>
        <div class="sp-head__facts">
          <i :style="{ background: SOURCE_STYLE[run.source.kind]?.color }">{{ SOURCE_STYLE[run.source.kind]?.mark }}</i>
          <span class="sp-head__source" :title="run.source.label">{{ run.source.label }}</span>
          <span :title="techNote">{{ facts.join(' · ') }}<template v-if="run.dataCost?.calls"> · <span data-testid="sp-run-datacost">{{ ut('k_c255ac799512', [yuan(run.dataCost.fen)]) }}</span></template></span>
        </div>
      </div>
      <div class="sp-bar__r">
        <button class="prd-btn prd-btn--outline" :disabled="!!busy || !scoredItems.length" data-testid="sp-export" v-need="'exportDelete'" @click="exportExcel"><Loader2 v-if="busy === 'export'" :size="14" class="prd-spin" /><Download v-else :size="14" />{{ busy === 'export' ? ut('k_5ae0c42ee198') : ut('k_8fbdc64d73c1') }}</button>
        <button v-if="isApiSource(run.source.kind)" class="prd-btn prd-btn--outline" :disabled="!!busy || running" data-testid="sp-refill" @click="openRefill"><DatabaseZap :size="14" />{{ ut('k_ed3c245906c4') }}</button>
        <button v-if="run.source.kind === 'feishu'" class="prd-btn prd-btn--outline" :disabled="!!busy || !pickedItems.length" @click="writeOpen = true"><Upload :size="14" />{{ ut('k_82728947d1e0') }}</button>
        <button class="prd-btn prd-btn--primary" :disabled="!!busy || !pickedItems.length" @click="addToResearch"><Package :size="14" />{{ ut('k_996e68d8b319') }}</button>
      </div>
    </div>

    <div v-if="running || run.status !== 'done' || run.error || noImageCount" class="sp-progress" :class="{ 'is-error': run.status === 'failed' }" data-testid="sp-progress">
      <Loader2 v-if="running" :size="16" class="prd-spin" /><AlertCircle v-else :size="16" />
      <span v-if="!running && run.status === 'done' && !run.error && noImageCount" data-testid="sp-noimage-note">{{ ut('k_7ab88884ecd8', [noImageCount]) }}</span>
      <span v-else><PageQueue :name="`sourcing:${runId}`" :cancel="false">{{ run.stageText }}</PageQueue><template v-if="run.error">：{{ run.error }}</template></span>
      <div v-if="running" class="sp-progress__bar"><i :style="{ width: `${progress}%` }" /></div>
      <span v-else style="flex: 1" />
      <button v-if="running" class="prd-btn prd-btn--outline prd-btn--sm" @click="cancel"><Square :size="12" />{{ ut('k_a17f70a8d3d6') }}</button>
      <button v-else class="prd-btn prd-btn--soft prd-btn--sm" :disabled="!!busy" v-need="['research', 'spendPoints']" @click="resume"><Play :size="12" />{{ run.status === 'done' && !run.error && noImageCount ? ut('k_9d2c5b65315c') : ut('k_1fc1afc5c55e') }}</button>
    </div>

    <div v-if="run.readGaps && !running" class="sp-progress" data-testid="sp-read-gaps">
      <AlertCircle :size="16" />
      <span>{{ ut('k_92003d6dcb9b') }}<template v-if="run.readGaps.pages">{{ ut('k_ca8c5d778245', [run.readGaps.pages, run.readGaps.items]) }}</template><template v-if="run.readGaps.pages && run.readGaps.entries.length">；</template><template v-if="run.readGaps.entries.length">{{ ut('k_1d2b8af7f2a1', [run.readGaps.entries.length, run.readGaps.entries.join('；')]) }}</template>{{ ut('k_92610297e2d6') }}</span>
    </div>

    <div class="sp-result">
      <aside class="sp-card">
        <header class="sp-card__head">
          <span class="sp-card__icon"><Filter :size="15" /></span><h3>{{ ut('k_dcce9a144a40') }}</h3>
          <div class="sp-card__head-r"><button class="prd-btn prd-btn--ghost prd-btn--sm" @click="resetFilters"><RotateCcw :size="12" />{{ ut('k_3d81345303ab') }}</button></div>
        </header>
        <div class="sp-card__body sp-filter">
          <div class="sp-filter__grp">
            <div class="sp-label"><b>{{ ut('k_435c5259e4df') }}</b>{{ ut('k_f238cb86defb') }}</div>
            <button class="sp-fl" :class="{ 'is-on': !categories.length }" @click="categories = []"><span>{{ ut('k_778fc8f99453') }}</span><em>{{ scoredItems.length }}</em></button>
            <button v-for="[name, count] in categoryCounts" :key="name" class="sp-fl" :class="{ 'is-on': categories.includes(name) }" @click="toggle('categories', name)"><span>{{ name }}</span><em>{{ count }}</em></button>
          </div>
          <div class="sp-filter__grp">
            <div class="sp-label"><b>{{ ut('k_2f58566ce0e3') }}</b>{{ minScore ? `≥ ${minScore}` : ut('k_09c4fc252cfb') }}</div>
            <div class="sp-hist">
              <button v-for="bin in histogram" :key="bin.from" :class="{ 'is-on': minScore && bin.from >= minScore }" :style="{ height: `${bin.height}%` }" :title="ut('k_57f8a3b44ba8', [bin.from, bin.from + 9, bin.count, bin.from])" @click="minScore = minScore === bin.from ? 0 : bin.from" />
            </div>
            <div class="sp-muted" style="display: flex; justify-content: space-between"><span>0</span><span>100</span></div>
          </div>
          <div class="sp-filter__grp">
            <div class="sp-label"><b>{{ ut('k_0b370511a765') }}</b>{{ ut('k_622f3c5acb0e') }}</div>
            <div class="sp-range"><input v-model="price.min" class="prd-input" :placeholder="ut('k_99b3aef430ec')" /><span class="sp-muted">–</span><input v-model="price.max" class="prd-input" :placeholder="ut('k_2cd489b0a572')" /></div>
          </div>
          <div v-if="factoryCounts.length" class="sp-filter__grp">
            <div class="sp-label"><b>{{ ut('k_e1987177db97') }}</b></div>
            <button v-for="[name, count] in factoryCounts" :key="name" class="sp-fl" :class="{ 'is-on': factories.includes(name) }" :title="name" @click="toggle('factories', name)"><span>{{ name }}</span><em>{{ count }}</em></button>
          </div>
        </div>
      </aside>

      <section class="sp-card sp-wallcard">
        <div class="sp-wallbar">
          <button class="sp-chip" :class="{ 'is-on': view === 'all' }" @click="view = 'all'">{{ ut('k_fc009286438c', [counts.all]) }}</button>
          <button class="sp-chip" :class="{ 'is-on': view === 'picked' }" @click="view = 'picked'">{{ ut('k_f51417767441', [counts.picked]) }}</button>
          <button class="sp-chip" :class="{ 'is-on': view === 'unpicked' }" @click="view = 'unpicked'">{{ ut('k_fbbdbf2b1e2a', [counts.unpicked]) }}</button>
          <button class="sp-chip" :class="{ 'is-on': view === 'rejected' }" @click="view = 'rejected'">{{ ut('k_ee7dfa61da27', [counts.rejected]) }}</button>
          <div class="sp-bar__r">
            <select v-model="sortKey" class="prd-select prd-select--sm">
              <option value="score">{{ ut('k_0bbc5a539b63') }}</option>
              <option value="priceAsc">{{ ut('k_8b04c1dbbe6c') }}</option>
              <option value="priceDesc">{{ ut('k_b3332fbd6f34') }}</option>
              <option v-if="hasSales" value="sales">{{ ut('k_2412fe656fca') }}</option>
            </select>
            <span class="prd-btn prd-btn--sm" style="padding-right: 4px">
              <button class="sp-toggle" style="color: inherit" :disabled="!!busy || !scoredItems.length" data-testid="sp-pick-top" @click="doPickTop"><Star :size="13" />{{ ut('k_26eea475ab2f') }}</button>
              <input v-model.number="topN" class="prd-input sp-num" type="number" min="1" />{{ ut('k_c97aed09bc45') }}
            </span>
            <span class="prd-btn prd-btn--sm" style="padding-right: 4px">
              <button class="sp-toggle" style="color: inherit" :disabled="!!busy" @click="doMarkTop"><Trophy :size="13" />{{ ut('k_379e02b226e8') }}</button>
              <input v-model.number="topK" class="prd-input sp-num" type="number" min="1" />
            </span>
          </div>
        </div>
        <div v-if="pickedItems.length" class="sp-selbar">
          <Check :size="14" style="color: var(--km-brand-text)" />{{ ut('k_4ec9db924cfb') }} <b>{{ pickedItems.length }}</b> {{ ut('k_c97aed09bc45') }} <span class="sp-muted">{{ ut('k_9598d9a22739', [avgPicked, run.profile.quantity, money(pickedCost / pickedItems.length / run.profile.quantity)]) }}</span> {{ ut('k_364ae6b4a0b1') }} <b>¥{{ money(pickedCost) }}</b>
          <button class="prd-btn prd-btn--ghost prd-btn--sm" style="margin-left: auto" :disabled="!!busy" @click="clearPicked">{{ ut('k_4002c329b97f') }}</button>
        </div>

        <div v-if="!paged.length" class="prd-empty" style="padding: 48px 16px; text-align: center; color: var(--theme-text-muted)">
          {{ running ? ut('k_4fd0fa94be88') : ut('k_8ab407ffc1f1') }}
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
              <span v-if="(item.groupSize || 0) > 1" class="sp-group"><Layers :size="11" />{{ ut('k_06bbf2203900', [item.groupSize]) }}</span>
              <button v-if="!item.rejected && item.score !== undefined" class="sp-check" :title="item.picked ? ut('k_b12d53ec43f4') : ut('k_603521645684')" @click.stop="togglePick(item)"><Check v-if="item.picked" :size="15" :stroke-width="3" /></button>
            </div>
            <div class="sp-item__body">
              <div class="sp-price" :class="{ 'is-bad': item.rejected === 'price' }">
                <b><small>¥</small>{{ item.price ?? (item.priceText || '—') }}</b>
                <em v-if="item.sales !== undefined" class="sp-sales" :title="ut('k_f8da3a23b199')">{{ ut('k_00b095966c18', [salesText(item.sales)]) }}</em>
                <span>{{ item.rejected ? SOURCING_REJECT_LABEL[item.rejected] : item.category }}</span>
              </div>
              <div class="sp-itags"><i v-for="tag in item.tags.slice(0, 3)" :key="tag">{{ tag }}</i></div>
              <div class="sp-reason" :title="item.title">{{ item.reason || item.title || '—' }}</div>
              <div class="sp-foot">
                <Factory :size="12" style="flex: none" /><span :title="item.factory">{{ item.factory || ut('k_684b3fe0df29') }}</span>
                <button v-if="item.url" @click="openLink(item.url)"><Link2 :size="12" />{{ ut('k_71502205499b') }}</button>
              </div>
            </div>

            <div v-if="hoverId === item.id && item.scores" class="sp-pop" :class="{ 'is-left': popLeft(index) }">
              <h4>{{ ut('k_0a32eb23c6a9') }} <b>{{ item.score }}</b></h4>
              <div class="sp-bar-row" style="--sp-c: var(--theme-accent)"><span>{{ ut('k_451954efcc08') }}</span><i><i :style="{ width: `${(item.scores.element / SOURCING_SCORE_MAX.element) * 100}%` }" /></i><span>{{ item.scores.element }}/{{ SOURCING_SCORE_MAX.element }}</span></div>
              <div class="sp-bar-row" style="--sp-c: var(--prd-blue)"><span>{{ ut('k_e1cfd1de8bde') }}</span><i><i :style="{ width: `${(item.scores.finesse / SOURCING_SCORE_MAX.finesse) * 100}%` }" /></i><span>{{ item.scores.finesse }}/{{ SOURCING_SCORE_MAX.finesse }}</span></div>
              <div class="sp-bar-row" style="--sp-c: var(--prd-amber)"><span>{{ ut('k_c67be819aee1') }}</span><i><i :style="{ width: `${(item.scores.price / SOURCING_SCORE_MAX.price) * 100}%` }" /></i><span>{{ item.scores.price }}/{{ SOURCING_SCORE_MAX.price }}</span></div>
              <div class="sp-bar-row" style="--sp-c: var(--prd-violet)"><span>{{ ut('k_d081b5aa6a66') }}</span><i><i :style="{ width: `${(item.scores.unique / SOURCING_SCORE_MAX.unique) * 100}%` }" /></i><span>{{ item.scores.unique }}/{{ SOURCING_SCORE_MAX.unique }}</span></div>
              <div v-if="item.scores.heat !== undefined" class="sp-bar-row" style="--sp-c: var(--prd-red)" data-testid="sp-heat"><span>{{ ut('k_5b082a562bec') }}</span><i><i :style="{ width: `${(item.scores.heat / SOURCING_SCORE_MAX.heat) * 100}%` }" /></i><span>{{ item.scores.heat }}/{{ SOURCING_SCORE_MAX.heat }}</span></div>
              <p v-if="item.scores.heat !== undefined" class="sp-muted" style="margin-top: 2px">{{ ut('k_40f7aec7ee73') }}</p>
              <p>{{ item.reason || '—' }}<br /><span class="sp-muted">{{ item.title }}</span></p>
              <div v-if="groupOthers(item).length" class="sp-pop__others">
                <span>{{ ut('k_cbffb6ac8cf4') }}</span>
                <div v-for="other in groupOthers(item).slice(0, 5)" :key="other.id"><span>{{ other.factory || ut('k_684b3fe0df29') }}</span><b>¥{{ other.price ?? other.priceText }}</b></div>
              </div>
            </div>
          </div>
        </div>
        <div v-if="filtered.length > pageSize" style="padding: 0 14px 14px">
          <PrPager v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" :page-sizes="[50, 100, 200]" :unit="ut('k_c97aed09bc45')" />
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
              <div><h2>{{ ut('k_ed3c245906c4') }}</h2><p>{{ ut('k_2e33fe2a4658', [run.source.label]) }}</p></div>
            </div>
          </div>
          <div class="prd-dialog__body" style="display: flex; flex-direction: column; gap: 12px; padding: 16px 24px">
            <div class="sp-limit">
              <span>{{ run.source.input.includes('\n') ? ut('k_a686c094a11b') : ut('k_c0772c76bbf2') }}</span>
              <div class="sp-seg sp-seg--sm">
                <button v-for="n in REFILL_LIMITS" :key="n" :class="{ 'is-on': refillLimit === n }" :data-testid="`sp-refill-limit-${n}`" @click="refillLimit = n">{{ n }}</button>
              </div>
            </div>
            <p class="sp-muted" style="margin: 0; font-size: 13px; line-height: 1.6">
              {{ ut('k_94627cbcc46d', [API_SOURCE_PAGE[run.source.kind]?.name || '', API_SOURCE_PAGE[run.source.kind]?.size || 20]) }}
            </p>
          </div>
          <div class="prd-dialog__foot">
            <div class="prd-dialog__foot-actions">
              <button class="prd-btn prd-btn--outline" :disabled="busy === 'refill'" @click="refillOpen = false">{{ ut('k_4d0b4688c787') }}</button>
              <button class="prd-btn prd-btn--primary" :disabled="busy === 'refill'" data-testid="sp-refill-go" v-need="['research', 'spendPoints']" @click="refill">{{ busy === 'refill' ? ut('k_cea333ca08c4') : ut('k_09606de0dacb') }}</button>
            </div>
          </div>
        </div>
      </div>
      <div v-if="writeOpen" class="vg-scope prd-backdrop" @click.self="busy !== 'write' && (writeOpen = false)">
        <div class="prd-dialog" role="dialog" aria-modal="true">
          <div class="prd-dialog__head">
            <div class="prd-dialog__title">
              <span class="prd-dialog__title-icon"><Upload :size="19" /></span>
              <div><h2>{{ ut('k_82728947d1e0') }}</h2><p>{{ ut('k_0845a21db5e7', [pickedItems.length, run.source.fields.quantity || ut('k_b9ae89319036'), run.profile.quantity, run.source.fields.purchase || ut('k_b228592bbe12')]) }}</p></div>
            </div>
          </div>
          <div class="prd-dialog__body" style="display: flex; flex-direction: column; gap: 12px; padding: 16px 24px">
            <label class="prd-field"><span>{{ ut('k_b0ff0e73dccc', [run.source.fields.purchase || ut('k_b228592bbe12')]) }}</span><input v-model="writeForm.purchaseValue" class="prd-input" /></label>
            <label style="display: flex; gap: 8px; align-items: flex-start; font-size: 13px; line-height: 1.5">
              <input v-model="writeForm.clearOthers" type="checkbox" style="margin-top: 3px" />
              <span>{{ ut('k_5edf894ad926') }}<b>{{ ut('k_1a26edf94a81') }}</b>{{ ut('k_20c8c63801ea', [writeForm.purchaseValue, pickedItems.length]) }}</span>
            </label>
          </div>
          <div class="prd-dialog__foot">
            <div class="prd-dialog__foot-actions">
              <button class="prd-btn prd-btn--outline" :disabled="busy === 'write'" @click="writeOpen = false">{{ ut('k_4d0b4688c787') }}</button>
              <button class="prd-btn prd-btn--primary" :disabled="busy === 'write' || !writeForm.purchaseValue.trim()" @click="writeBack">{{ busy === 'write' ? ut('k_8185f33c5e78') : ut('k_344e79cf1d88') }}</button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
  <div v-else class="sp-muted" style="padding: 40px; text-align: center"><Loader2 :size="16" class="prd-spin" /></div>
</template>
