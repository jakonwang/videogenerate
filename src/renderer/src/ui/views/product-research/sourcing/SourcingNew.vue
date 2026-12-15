<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { takeSourcingIntent } from './sourcingIntent'
import { battleIntent } from '../battle/battleIntent'
import { ArrowLeft, Check, ChevronDown, Coins, Cookie, FileSpreadsheet, Flame, Image as ImageIcon, ImagePlus, Inbox, Search, Link2, Loader2, LogIn, Plus, RefreshCw, Save, SlidersHorizontal, Sparkles, Store, Trash2, X, AlertCircle } from 'lucide-vue-next'
import {
  emptySourcingTags,
  isApiSource,
  isPageSource,
  isShopSource,
  splitSourceEntries,
  API_SOURCE_PAGE,
  MAX_SOURCE_ENTRIES,
  SOURCING_SOURCE_KINDS,
  SOURCING_TAG_GROUPS,
  type SourcingFieldMap,
  type SourcingOrigin,
  type SourcingProfile,
  type SourcingSource,
  type SourcingSourceKind,
  type SourcingSourcePreview,
  type SourcingTagGroupKey,
  type SourcingTags,
  type PageLoginStatus,
} from '../../../../../../shared/sourcingPick'
import SourcingCookieDialog from './SourcingCookieDialog.vue'
import SourcingFeishuDialog from './SourcingFeishuDialog.vue'
import SourcingStepper, { type SourcingStep } from './SourcingStepper.vue'
import SourcingTrendDialog from './SourcingTrendDialog.vue'

const emit = defineEmits<{ started: [runId: string]; notify: [text: string, tone: 'info' | 'success' | 'error']; spent: [] }>()

const api = window.api.sourcingPick
const MAX_SAMPLES = 20
const PAGE_HINT = 20
const SOURCE_STYLE: Record<SourcingSourceKind, { color: string; mark: string }> = {
  feishu: { color: '#3370ff', mark: '飞' },
  excel: { color: '#1d6f42', mark: 'X' },
  '1688shop': { color: '#ff6a00', mark: '16' },
  '1688search': { color: '#ff6a00', mark: '搜' },
  douyinshop: { color: '#fe2c55', mark: '抖' },
  feigua: { color: '#16b364', mark: '瓜' },
  chanmama: { color: '#ff7750', mark: '蝉' },
  taobaoshop: { color: '#ff5000', mark: '店' },
  taobao: { color: '#ff5000', mark: '淘' },
  aliexpress: { color: '#e62e04', mark: 'Ali' },
}
const FIELD_LABELS: Array<{ key: keyof SourcingFieldMap; label: string }> = [
  { key: 'image', label: '图片' },
  { key: 'title', label: '名称' },
  { key: 'price', label: '单价' },
  { key: 'factory', label: '厂家' },
  { key: 'link', label: '链接' },
  { key: 'quantity', label: '数量' },
  { key: 'purchase', label: '是否购买' },
]

const profiles = ref<SourcingProfile[]>([])
const profileId = ref('')
const draft = reactive({
  name: '',
  sampleImages: [] as string[],
  description: '',
  tags: emptySourcingTags() as SourcingTags,
  maxPrice: '' as string,
  excludeFactories: '',
  quantity: '5',
})
const extracting = ref(false)
const saving = ref(false)
const dragOver = ref(false)
const newTag = reactive<Record<SourcingTagGroupKey, string>>({ elements: '', colors: '', craft: '', style: '', avoid: '' })
const adding = ref<SourcingTagGroupKey | ''>('')

const kind = ref<SourcingSourceKind>('feishu')
/** 从竞店分析带过来的：只要还用着那份画像，挑款记录就记下来源 */
const origin = ref<{ value: SourcingOrigin; profileId: string } | null>(null)
const activeOrigin = computed(() => (origin.value && origin.value.profileId === profileId.value ? origin.value.value : undefined))
function backToBattle() {
  if (origin.value) battleIntent.value = { runId: origin.value.value.runId, at: Date.now() }
}
const sourceInput = ref('')
const previewing = ref(false)
const preview = ref<SourcingSourcePreview | null>(null)
const fields = ref<SourcingFieldMap | null>(null)
const sourceError = ref('')
const mapOpen = ref(false)
const estimate = ref<{ total: number; afterFilter: number; aiCalls: number; data?: { calls: number; fen: number; points: number } } | null>(null)
const searchMode = ref<'keyword' | 'image'>('keyword')
const apiLimit = ref(100)
const API_LIMITS = [100, 300, 500, 1000, 2000]
/** 飞瓜一页约 12 秒、蝉妈妈约 10 秒，账号有次数限制：选多了提醒一下要多久、多少次 */
const pageLoad = computed(() => {
  if (!isPageSource(kind.value)) return null
  const words = Math.max(1, preview.value?.api?.entries?.filter((e) => e.ok).length || entryCount.value || 1)
  const pages = words * Math.ceil(apiLimit.value / 50)
  const minutes = Math.max(1, Math.round((pages * (kind.value === 'feigua' ? 12 : 10)) / 60))
  return { pages, minutes, heavy: apiLimit.value > 500 }
})
const trendOpen = ref(false)
const isApi = computed(() => isApiSource(kind.value))
const sourceOptions = computed<SourcingSource['options']>(() => (isApi.value ? { limit: apiLimit.value, mode: kind.value === '1688search' ? searchMode.value : undefined } : undefined))
const yuan = (fen: number) => `¥${(fen / 100).toFixed(2)}`
const costText = (fen: number, points: number) => (fen > 0 ? `${yuan(fen)}${points ? ` · ${points} 点` : ''}` : '免费')
const SOURCE_PLACEHOLDER: Record<string, string> = {
  feishu: 'https://xxx.feishu.cn/base/…?table=…&view=…',
  '1688shop': '一行一个店铺首页链接，如：\nhttps://aaa.1688.com\nhttps://bbb.1688.com',
  douyinshop: '在抖音打开这家店的任意一个商品 →「分享」→「复制链接」，整段粘进来，一家店一行\n会自动找到店铺 ID；知道店铺 ID 也可以直接填数字（店铺页分享出来的是口令，读不了）',
  taobaoshop: '一行一个链接：粘贴这家店里任意一个商品链接最稳，如：\nhttps://item.taobao.com/item.htm?id=…\nhttps://detail.tmall.com/item.htm?id=…',
  '1688search': '一行一个关键词，如：\n锆石 蝴蝶 戒指 开口\n珍珠 耳钉',
  taobao: '一行一个关键词，如：\n珍珠耳环 法式\n蝴蝶结 发夹',
  aliexpress: '一行一个英文关键词，如：\npearl earrings\nbutterfly ring',
  feigua: '一行一个关键词，如：\n手链 女\n蝴蝶结 发夹',
  chanmama: '一行一个关键词，如：\n手链 女\n蝴蝶结 发夹',
}
/** 填了几项（每家店 / 每个关键词都要单独读） */
const entryCount = computed(() => (isApi.value ? splitSourceEntries(kind.value, sourceInput.value, kind.value === '1688search' ? searchMode.value : undefined).length : 0))
const rawLineCount = computed(() => sourceInput.value.split(/\r?\n/).filter((line) => line.trim()).length)
const platformName = computed(() => API_SOURCE_PAGE[kind.value]?.name || '')
/** 每页大约多少钱（元），只用来在读取前提示；实际以云端价格表为准 */
const PAGE_YUAN: Partial<Record<SourcingSourceKind, string>> = { '1688shop': '0.10', '1688search': '0.10', douyinshop: '0.20', taobaoshop: '0.20', taobao: '0.20', aliexpress: '0.20' }
const starting = ref(false)
const feishuOpen = ref(false)

// ===== 飞瓜 / 蝉妈妈登录状态（用户自己的账号，在电脑上登录） =====
const logins = reactive<Partial<Record<SourcingSourceKind, { status: PageLoginStatus | null; busy: boolean }>>>({
  feigua: { status: null, busy: false },
  chanmama: { status: null, busy: false },
})
const login = computed(() => logins[kind.value])
const cookieOpen = ref(false)
const LOGIN_API: Partial<Record<SourcingSourceKind, { status: () => Promise<PageLoginStatus>; check: () => Promise<PageLoginStatus>; open: () => Promise<PageLoginStatus> }>> = {
  feigua: { status: () => api.feiguaStatus(), check: () => api.checkFeigua(), open: () => api.openFeiguaLogin() },
  chanmama: { status: () => api.chanmamaStatus(), check: () => api.checkChanmama(), open: () => api.openChanmamaLogin() },
}
async function loadLogin(fresh = false) {
  const target = login.value
  const calls = LOGIN_API[kind.value]
  if (!target || !calls) return
  target.busy = true
  try {
    target.status = fresh ? await calls.check() : await calls.status()
  } catch (error) {
    target.status = { loggedIn: false, checkedAt: Date.now(), error: errorText(error) }
  } finally {
    target.busy = false
  }
}
async function openLogin() {
  const target = login.value
  const calls = LOGIN_API[kind.value]
  const name = platformName.value
  if (!target || !calls) return
  target.busy = true
  try {
    target.status = await calls.open()
    if (target.status.loggedIn) emit('notify', `${name}已登录`, 'success')
  } catch (error) {
    emit('notify', errorText(error), 'error')
  } finally {
    target.busy = false
  }
}
function onCookieImported(status: PageLoginStatus) {
  cookieOpen.value = false
  logins.chanmama!.status = status
  emit('notify', '蝉妈妈已登录', 'success')
}
watch(kind, () => {
  if (login.value && !login.value.status && !login.value.busy) void loadLogin()
})

const tagCount = computed(() => SOURCING_TAG_GROUPS.reduce((sum, group) => sum + draft.tags[group.key].filter((tag) => tag.on).length, 0))
const hasTags = computed(() => SOURCING_TAG_GROUPS.some((group) => draft.tags[group.key].length))
const fileSrc = (path: string) => `vg://file?path=${encodeURIComponent(path)}`
const errorText = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))
const profileReady = computed(() => Boolean(draft.sampleImages.length || draft.description.trim()) && draft.tags.elements.some((tag) => tag.on))
const steps = computed<SourcingStep[]>(() => {
  const step1: SourcingStep = profileReady.value
    ? { title: '爆款画像', state: 'done', detail: `${draft.sampleImages.length} 张样图 · ${tagCount.value} 个特征` }
    : extracting.value
      ? { title: '爆款画像', state: 'running', detail: 'AI 正在看样图…' }
      : { title: '爆款画像', state: 'active', detail: draft.sampleImages.length ? `${draft.sampleImages.length} 张样图，下一步点「AI 提炼特征」` : '先放几张卖得好的图' }
  const step2: SourcingStep = preview.value
    ? { title: '货源', state: fields.value?.image ? 'done' : 'error', detail: fields.value?.image ? (preview.value.api ? `${preview.value.label} · 读前 ${estimate.value?.total ?? apiLimit.value} 款` : `${preview.value.label} · ${preview.value.total} 款`) : '没认出图片列，请在列对应里选' }
    : previewing.value
      ? { title: '货源', state: 'running', detail: '正在读取货源…' }
      : sourceError.value
        ? { title: '货源', state: 'error', detail: sourceError.value }
        : { title: '货源', state: profileReady.value ? 'active' : 'todo', detail: '飞书表格 / Excel / 1688 / 抖音 / 淘宝' }
  const step3: SourcingStep = {
    title: '挑款结果',
    state: canStart.value ? 'active' : 'todo',
    detail: canStart.value ? (estimate.value ? `可以开始 · 约 ${estimate.value.aiCalls} 次 AI 评分${estimate.value.data ? ` · 数据费 ${yuan(estimate.value.data.fen + (preview.value?.api?.spent.fen || 0))}` : ''}` : '可以开始') : '评分、筛选、导出',
  }
  return [step1, step2, step3]
})
const startHint = computed(() => {
  if (!draft.sampleImages.length && !draft.description.trim()) return '还差：放爆款样图'
  if (!draft.tags.elements.some((tag) => tag.on)) return '还差：AI 提炼特征（至少一个元素）'
  if (!preview.value) return '还差：读取货源'
  if (!fields.value?.image) return '还差：选图片列'
  return estimate.value ? `预筛后约 ${estimate.value.afterFilter} 款进入 AI 评分` : ''
})
const canStart = computed(() => Boolean(preview.value && fields.value?.image && (draft.sampleImages.length || draft.tags.elements.some((tag) => tag.on))))

function loadDraft(profile: SourcingProfile | null) {
  draft.name = profile?.name || ''
  draft.sampleImages = [...(profile?.sampleImages || [])]
  draft.description = profile?.description || ''
  draft.tags = profile ? JSON.parse(JSON.stringify(profile.tags)) : emptySourcingTags()
  draft.maxPrice = profile?.maxPrice ? String(profile.maxPrice) : ''
  draft.excludeFactories = (profile?.excludeFactories || []).join('，')
  draft.quantity = String(profile?.quantity || 5)
}

async function loadProfiles() {
  profiles.value = await api.listProfiles()
  if (!profileId.value && profiles.value[0]) {
    profileId.value = profiles.value[0].id
    loadDraft(profiles.value[0])
  }
}

watch(profileId, (id, previous) => {
  if (id === previous) return
  loadDraft(profiles.value.find((item) => item.id === id) || null)
})

function addSamples(paths: string[]) {
  const images = paths.filter((path) => /\.(jpe?g|png|webp|bmp|gif)$/i.test(path))
  for (const path of images) if (!draft.sampleImages.includes(path) && draft.sampleImages.length < MAX_SAMPLES) draft.sampleImages.push(path)
  if (paths.length && !images.length) emit('notify', '只能放图片（jpg / png / webp）', 'error')
}

async function pickSamples() {
  const paths = (await window.api.pickFiles({ title: '选择爆款图', filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })) as string[]
  addSamples(paths || [])
}

function onDrop(event: DragEvent) {
  dragOver.value = false
  const files = Array.from(event.dataTransfer?.files || [])
  addSamples(files.map((file) => window.api.getPathForFile(file)).filter(Boolean))
}

async function extract() {
  extracting.value = true
  try {
    const tags = await api.extractTags({ sampleImages: [...draft.sampleImages], description: draft.description })
    draft.tags = tags
    emit('notify', '已从样图里看出爆款特征，点标签可以取消', 'success')
  } catch (error) {
    emit('notify', errorText(error), 'error')
  } finally {
    extracting.value = false
  }
}

function addTag(group: SourcingTagGroupKey) {
  const label = newTag[group].trim()
  if (label && !draft.tags[group].some((tag) => tag.label === label)) draft.tags[group].push({ label, on: true })
  newTag[group] = ''
  adding.value = ''
}

function profilePayload() {
  return {
    id: profileId.value || undefined,
    name: draft.name.trim() || '我的爆款画像',
    sampleImages: [...draft.sampleImages],
    description: draft.description,
    tags: JSON.parse(JSON.stringify(draft.tags)) as SourcingTags,
    maxPrice: Number(draft.maxPrice) > 0 ? Number(draft.maxPrice) : undefined,
    excludeFactories: draft.excludeFactories.split(/[,，、;；\n]/).map((item) => item.trim()).filter(Boolean),
    quantity: Math.max(1, Math.round(Number(draft.quantity) || 5)),
  }
}

async function saveProfile(silent = false) {
  saving.value = true
  try {
    const saved = await api.saveProfile(profilePayload())
    await loadProfiles()
    profileId.value = saved.id
    loadDraft(saved)
    if (!silent) emit('notify', `画像「${saved.name}」已保存`, 'success')
    return saved
  } finally {
    saving.value = false
  }
}

async function removeProfile() {
  if (!profileId.value) return
  await api.deleteProfile(profileId.value)
  profileId.value = ''
  loadDraft(null)
  await loadProfiles()
}

function newProfile() {
  profileId.value = ''
  loadDraft(null)
}

// ===== 货源 =====
watch([kind, searchMode], () => {
  sourceInput.value = ''
  preview.value = null
  fields.value = null
  sourceError.value = ''
  estimate.value = null
})

async function pickExcel() {
  const paths = (await window.api.pickFiles({ title: '选择货源表格', multiple: false, filters: [{ name: 'Excel', extensions: ['xlsx', 'xls', 'csv'] }] })) as string[]
  if (paths?.[0]) {
    sourceInput.value = paths[0]
    await readSource()
  }
}

async function pickSearchImage() {
  const paths = (await window.api.pickFiles({ title: '选择要搜同款的商品图', multiple: false, filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })) as string[]
  if (paths?.[0]) {
    sourceInput.value = paths[0]
    await readSource()
  }
}

function addTrendSamples(paths: string[]) {
  addSamples(paths)
  emit('spent')
}

async function readSource() {
  sourceError.value = ''
  preview.value = null
  estimate.value = null
  previewing.value = true
  try {
    const result = await api.previewSource({ kind: kind.value, input: sourceInput.value, options: sourceOptions.value ? { ...sourceOptions.value } : undefined })
    if (result.api) emit('spent')
    preview.value = result
    fields.value = { ...result.fields }
    if (!result.fields.image) mapOpen.value = true
    await refreshEstimate()
  } catch (error) {
    const text = errorText(error)
    if (/FEISHU_NOT_CONFIGURED/.test(text)) {
      sourceError.value = '还没设置飞书应用，设置好后再点「读取」'
      feishuOpen.value = true
    } else sourceError.value = text
  } finally {
    previewing.value = false
  }
}

let estimateTimer: ReturnType<typeof setTimeout> | null = null
async function refreshEstimate() {
  if (!preview.value || !fields.value) return
  try {
    const payload = profilePayload()
    estimate.value = await api.estimate({
      source: { kind: kind.value, input: sourceInput.value, label: preview.value.label, fields: { ...fields.value }, options: sourceOptions.value ? { ...sourceOptions.value } : undefined },
      maxPrice: payload.maxPrice,
      excludeFactories: payload.excludeFactories,
    })
  } catch {
    estimate.value = null
  }
}
watch(() => [draft.maxPrice, draft.excludeFactories, fields.value && JSON.stringify(fields.value), apiLimit.value], () => {
  if (estimateTimer) clearTimeout(estimateTimer)
  estimateTimer = setTimeout(() => void refreshEstimate(), 500)
})

async function start() {
  if (!preview.value || !fields.value) return
  starting.value = true
  try {
    const profile = await saveProfile(true)
    const run = await api.start({
      profileId: profile.id,
      source: { kind: kind.value, input: sourceInput.value, label: preview.value.label, fields: { ...fields.value }, options: sourceOptions.value ? { ...sourceOptions.value } : undefined },
      origin: activeOrigin.value ? { ...activeOrigin.value } : undefined,
    })
    emit('started', run.id)
  } catch (error) {
    emit('notify', errorText(error), 'error')
  } finally {
    starting.value = false
  }
}

function onFeishuSaved() {
  feishuOpen.value = false
  if (sourceInput.value.trim()) void readSource()
}

onMounted(async () => {
  // 从竞品雷达「找货源」或竞店分析「按这个方向挑货源」过来：选好货源类型并填上词，用户点「读取」才花钱
  const intent = takeSourcingIntent()
  if (intent) {
    kind.value = intent.kind || '1688search'
    searchMode.value = 'keyword'
    // 换来源会清空输入框（上面的 watch），等它跑完再填
    if (intent.keyword) void nextTick(() => { sourceInput.value = intent.keyword })
  }
  await loadProfiles()
  if (intent?.profileId && profiles.value.some((item) => item.id === intent.profileId)) {
    profileId.value = intent.profileId
    if (intent.origin) origin.value = { value: intent.origin, profileId: intent.profileId }
  }
})
</script>

<template>
  <div class="sp">
    <SourcingStepper :steps="steps" />

    <div v-if="activeOrigin" class="sp-origin" data-testid="sp-origin">
      <span class="sp-origin__tag"><i />来自竞店拆解</span>
      <span class="sp-origin__text">{{ activeOrigin.label }}</span>
      <small class="sp-origin__hint">画像、参考图、进价上限已经带过来了{{ kind === '1688search' ? '，搜索词也填好了，点「读取」就能开始' : '' }}</small>
      <button class="prd-btn prd-btn--ghost prd-btn--sm" data-testid="sp-origin-back" @click="backToBattle"><ArrowLeft :size="13" />回到竞店拆解</button>
    </div>

    <div class="sp-grid">
      <!-- ① 爆款画像 -->
      <section class="sp-card" data-testid="sp-profile">
        <header class="sp-card__head">
          <span class="sp-card__icon"><Sparkles :size="16" /></span>
          <h3>① 爆款画像</h3>
          <div class="sp-card__head-r">
            <select v-model="profileId" class="prd-select prd-select--sm" title="已存画像">
              <option value="">＋ 新画像</option>
              <option v-for="item in profiles" :key="item.id" :value="item.id">{{ item.name }}</option>
            </select>
            <input v-model="draft.name" class="prd-input prd-input--sm" placeholder="画像名称，如：越南戒指爆款" style="width: 190px" />
          </div>
        </header>
        <div class="sp-card__body">
          <div>
            <div class="sp-label"><b>爆款样图</b>{{ draft.sampleImages.length }} / {{ MAX_SAMPLES }} 张<button class="prd-btn prd-btn--soft prd-btn--sm sp-label__r" data-testid="sp-trend-open" @click="trendOpen = true"><Flame :size="13" />从抖音 / TikTok 找爆款</button></div>
            <button
              v-if="!draft.sampleImages.length"
              class="sp-drop"
              :class="{ 'is-drag': dragOver }"
              data-testid="sp-add-sample"
              @click="pickSamples"
              @dragover.prevent="dragOver = true"
              @dragleave="dragOver = false"
              @drop.prevent="onDrop"
            >
              <span class="sp-drop__icon"><ImagePlus :size="24" /></span>
              <span><b>拖入爆款图，或点击选择</b><small>自己店里卖得好的、竞品的、截图都行 · 3–10 张效果最好 · jpg / png / webp</small></span>
            </button>
            <div v-else class="sp-samples">
              <div v-for="(path, index) in draft.sampleImages" :key="path" class="sp-sample">
                <img :src="fileSrc(path)" alt="" />
                <span class="sp-sample__no">{{ index + 1 }}</span>
                <button class="sp-sample__x" title="移除" @click="draft.sampleImages.splice(index, 1)"><X :size="12" /></button>
              </div>
              <button
                v-if="draft.sampleImages.length < MAX_SAMPLES"
                class="sp-add"
                :class="{ 'is-drag': dragOver }"
                data-testid="sp-add-sample"
                @click="pickSamples"
                @dragover.prevent="dragOver = true"
                @dragleave="dragOver = false"
                @drop.prevent="onDrop"
              ><Plus :size="20" />继续添加</button>
            </div>
          </div>
          <div>
            <div class="sp-label"><b>一句话描述</b>可不填</div>
            <textarea v-model="draft.description" class="sp-textarea" rows="2" placeholder="比如：越南卖得好，细圈开口可调，带锆石，蝴蝶/蝴蝶结/小花这类元素，看起来精致不廉价" />
          </div>

          <div class="sp-ai">
            <div class="sp-ai__head">
              <Sparkles :size="15" />AI 从样图里看出的爆款特征
              <span class="sp-muted">{{ hasTags ? `点标签可取消 · 选中 ${tagCount} 个` : '' }}</span>
              <button class="prd-btn prd-btn--sm" :class="hasTags ? 'prd-btn--outline' : 'prd-btn--primary'" :disabled="extracting || (!draft.sampleImages.length && !draft.description.trim())" data-testid="sp-extract" @click="extract">
                <Loader2 v-if="extracting" :size="13" class="prd-spin" /><Sparkles v-else :size="13" />{{ hasTags ? '重新提炼' : 'AI 提炼特征' }}
              </button>
            </div>
            <div v-if="!hasTags" class="sp-ai__empty">
              <p><b>AI 会看你的样图</b>，总结出它们共同的元素、颜色、工艺和风格，再按这些特征去货源里打分。提炼出来的标签可以点掉或补充。
                <span class="sp-ai__chips"><span>元素</span><span>颜色</span><span>工艺</span><span>风格</span><span>不要的特征</span></span>
              </p>
            </div>
            <div v-for="group in (hasTags ? SOURCING_TAG_GROUPS : [])" :key="group.key" class="sp-tagrow">
              <span>{{ group.label }}</span>
              <div class="sp-tags">
                <button
                  v-for="tag in draft.tags[group.key]"
                  :key="tag.label"
                  class="sp-tag"
                  :class="{ 'is-on': tag.on, 'is-avoid': group.key === 'avoid' }"
                  @click="tag.on = !tag.on"
                ><X v-if="group.key === 'avoid'" :size="11" />{{ tag.label }}</button>
                <input
                  v-if="adding === group.key"
                  v-model="newTag[group.key]"
                  class="sp-tag-input"
                  placeholder="回车添加"
                  autofocus
                  @keydown.enter="addTag(group.key)"
                  @blur="addTag(group.key)"
                />
                <button v-else class="sp-tag sp-tag--add" title="添加" @click="adding = group.key"><Plus :size="12" /></button>
              </div>
            </div>
          </div>

          <div>
            <div class="sp-label"><b>硬条件</b>不满足的直接淘汰，不花 AI 点数</div>
            <div class="sp-conds">
              <label class="sp-field"><small>单价上限</small><span class="sp-field__row"><em>≤ ¥</em><input v-model="draft.maxPrice" inputmode="decimal" placeholder="不限" /></span></label>
              <label class="sp-field"><small>排除厂家（多个用逗号隔开）</small><span class="sp-field__row"><input v-model="draft.excludeFactories" placeholder="不排除" /></span></label>
              <label class="sp-field"><small>每款采购数量</small><span class="sp-field__row"><input v-model="draft.quantity" inputmode="numeric" /><em>个</em></span></label>
            </div>
          </div>
        </div>
        <footer class="sp-card__foot">
          <button class="prd-btn prd-btn--ghost prd-btn--sm" :disabled="saving" @click="saveProfile()"><Save :size="13" />{{ profileId ? '保存画像' : '存为画像，下次直接用' }}</button>
          <button v-if="profileId" class="prd-btn prd-btn--ghost prd-btn--sm" @click="newProfile"><Plus :size="13" />新画像</button>
          <button v-if="profileId" class="prd-btn prd-btn--ghost prd-btn--sm" style="margin-left: auto" @click="removeProfile"><Trash2 :size="13" />删除画像</button>
        </footer>
      </section>

      <!-- ② 货源 -->
      <section class="sp-card" data-testid="sp-source">
        <header class="sp-card__head" style="--sp-c: var(--prd-amber)">
          <span class="sp-card__icon"><Store :size="16" /></span>
          <h3>② 货源</h3>
          <div class="sp-card__head-r">
            <button v-if="kind === 'feishu'" class="prd-btn prd-btn--ghost prd-btn--sm" @click="feishuOpen = true"><SlidersHorizontal :size="13" />飞书应用</button>
          </div>
        </header>
        <div class="sp-card__body">
          <div class="sp-srcs">
            <button
              v-for="item in SOURCING_SOURCE_KINDS"
              :key="item.kind"
              class="sp-src"
              :class="{ 'is-on': kind === item.kind }"
              :disabled="!item.ready"
              :title="item.ready ? '' : '下一步接入'"
              @click="kind = item.kind"
            >
              <span class="sp-src__logo" :style="{ background: SOURCE_STYLE[item.kind].color }">{{ SOURCE_STYLE[item.kind].mark }}</span>
              <div><b>{{ item.label }}</b><small>{{ item.ready ? item.hint : '即将支持' }}</small></div>
            </button>
          </div>

          <div v-if="kind === 'feishu'">
            <div class="sp-label"><b>多维表格链接</b></div>
            <div class="sp-inline">
              <input v-model="sourceInput" class="prd-input" placeholder="https://xxx.feishu.cn/base/…?table=…&view=…" data-testid="sp-feishu-url" @keydown.enter="readSource" />
              <button class="prd-btn prd-btn--outline" :disabled="previewing || !sourceInput.trim()" @click="readSource"><Loader2 v-if="previewing" :size="14" class="prd-spin" /><Link2 v-else :size="14" />读取</button>
            </div>
          </div>
          <div v-else-if="isShopSource(kind)">
            <div class="sp-label"><b>{{ platformName }}店铺链接</b>{{ kind === 'douyinshop' ? '带月销量' : '按销量从高到低读' }}，可以一次填多家，一行一个</div>
            <div class="sp-multi">
              <textarea v-model="sourceInput" class="sp-textarea" rows="3" :placeholder="SOURCE_PLACEHOLDER[kind]" :data-testid="kind === '1688shop' ? 'sp-1688-input' : 'sp-shop-input'" @keydown.ctrl.enter="readSource" />
              <div class="sp-multi__bar">
                <span :class="{ 'is-warn': rawLineCount > MAX_SOURCE_ENTRIES }">{{ rawLineCount > MAX_SOURCE_ENTRIES ? `最多 ${MAX_SOURCE_ENTRIES} 家，多出的不读` : entryCount > 1 ? `${entryCount} 行，读到的店铺合在一起挑` : 'Ctrl + 回车 读取' }}</span>
                <button class="prd-btn prd-btn--outline" :disabled="previewing || !sourceInput.trim()" data-testid="sp-read" @click="readSource"><Loader2 v-if="previewing" :size="14" class="prd-spin" /><Link2 v-else :size="14" />读取</button>
              </div>
            </div>
          </div>
          <div v-else-if="kind === '1688search'">
            <div class="sp-seg">
              <button :class="{ 'is-on': searchMode === 'keyword' }" @click="searchMode = 'keyword'"><Search :size="13" />关键词</button>
              <button :class="{ 'is-on': searchMode === 'image' }" data-testid="sp-mode-image" @click="searchMode = 'image'"><ImageIcon :size="13" />以图搜同款</button>
            </div>
            <div v-if="searchMode === 'keyword'" class="sp-multi">
              <textarea v-model="sourceInput" class="sp-textarea" rows="2" :placeholder="SOURCE_PLACEHOLDER['1688search']" data-testid="sp-1688-input" @keydown.ctrl.enter="readSource" />
              <div class="sp-multi__bar">
                <span :class="{ 'is-warn': rawLineCount > MAX_SOURCE_ENTRIES }">{{ rawLineCount > MAX_SOURCE_ENTRIES ? `最多 ${MAX_SOURCE_ENTRIES} 个，多出的不搜` : entryCount > 1 ? `${entryCount} 个关键词，会合在一起挑` : '一行一个关键词 · Ctrl + 回车 搜索' }}</span>
                <button class="prd-btn prd-btn--outline" :disabled="previewing || !sourceInput.trim()" data-testid="sp-read" @click="readSource"><Loader2 v-if="previewing" :size="14" class="prd-spin" /><Search v-else :size="14" />搜索</button>
              </div>
            </div>
            <div v-else class="sp-inline">
              <div v-if="sourceInput" class="sp-imgpick"><img :src="fileSrc(sourceInput)" alt="" /><span>{{ sourceInput.split(/[\\/]/).pop() }}</span></div>
              <button class="prd-btn prd-btn--outline" :class="{ 'prd-btn--block': !sourceInput }" :disabled="previewing" data-testid="sp-pick-search-image" @click="pickSearchImage"><Loader2 v-if="previewing" :size="14" class="prd-spin" /><ImagePlus v-else :size="14" />{{ sourceInput ? '换一张' : '选择爆款图，搜 1688 同款' }}</button>
            </div>
          </div>
          <div v-else-if="kind === 'taobao' || kind === 'aliexpress'">
            <div class="sp-label"><b>{{ kind === 'taobao' ? '淘宝' : 'AliExpress' }}关键词</b>按销量从高到低读{{ kind === 'aliexpress' ? '，价格是美元' : '' }}，可以一次填多个，一行一个</div>
            <div class="sp-multi">
              <textarea v-model="sourceInput" class="sp-textarea" rows="2" :placeholder="SOURCE_PLACEHOLDER[kind]" data-testid="sp-market-input" @keydown.ctrl.enter="readSource" />
              <div class="sp-multi__bar">
                <span :class="{ 'is-warn': rawLineCount > MAX_SOURCE_ENTRIES }">{{ rawLineCount > MAX_SOURCE_ENTRIES ? `最多 ${MAX_SOURCE_ENTRIES} 个，多出的不搜` : entryCount > 1 ? `${entryCount} 个关键词，会合在一起挑` : 'Ctrl + 回车 搜索' }}</span>
                <button class="prd-btn prd-btn--outline" :disabled="previewing || !sourceInput.trim()" data-testid="sp-read" @click="readSource"><Loader2 v-if="previewing" :size="14" class="prd-spin" /><Search v-else :size="14" />搜索</button>
              </div>
            </div>
          </div>
          <div v-else-if="login">
            <div class="sp-feigua" :class="{ 'is-ok': login.status?.loggedIn, 'is-bad': login.status && !login.status.loggedIn }" :data-testid="`sp-${kind}-status`">
              <Loader2 v-if="login.busy" :size="14" class="prd-spin" /><Check v-else-if="login.status?.loggedIn" :size="14" /><AlertCircle v-else :size="14" />
              <span v-if="login.busy && !login.status">正在看{{ platformName }}登录了没有…</span>
              <span v-else-if="login.status?.loggedIn">{{ platformName }}已登录<template v-if="login.status.level">（{{ login.status.level }}）</template><template v-if="login.status.expiresText"> · 到期 {{ login.status.expiresText }}</template></span>
              <span v-else>{{ login.status?.error || `${platformName}还没登录` }}</span>
              <div class="sp-feigua__btns">
                <button class="prd-btn prd-btn--ghost prd-btn--sm" :disabled="login.busy" title="重新检查" @click="loadLogin(true)"><RefreshCw :size="12" /></button>
                <button v-if="kind === 'chanmama'" class="prd-btn prd-btn--ghost prd-btn--sm" :disabled="login.busy" data-testid="sp-chanmama-paste" @click="cookieOpen = true"><Cookie :size="12" />粘贴 Cookie</button>
                <button class="prd-btn prd-btn--sm" :class="login.status?.loggedIn ? 'prd-btn--ghost' : 'prd-btn--outline'" :disabled="login.busy" :data-testid="`sp-${kind}-login`" @click="openLogin"><LogIn :size="12" />{{ login.status?.loggedIn ? '重新登录' : `登录${platformName}` }}</button>
              </div>
            </div>
            <div class="sp-label"><b>{{ platformName }}搜索关键词</b>搜全抖音的商品，按近 30 天销量从高到低读，可以一次填多个，一行一个</div>
            <div class="sp-multi">
              <textarea v-model="sourceInput" class="sp-textarea" rows="2" :placeholder="SOURCE_PLACEHOLDER[kind]" :data-testid="`sp-${kind}-input`" @keydown.ctrl.enter="readSource" />
              <div class="sp-multi__bar">
                <span :class="{ 'is-warn': rawLineCount > MAX_SOURCE_ENTRIES }">{{ rawLineCount > MAX_SOURCE_ENTRIES ? `最多 ${MAX_SOURCE_ENTRIES} 个，多出的不搜` : entryCount > 1 ? `${entryCount} 个关键词，会合在一起挑` : 'Ctrl + 回车 搜索' }}</span>
                <button class="prd-btn prd-btn--outline" :disabled="previewing || !sourceInput.trim()" data-testid="sp-read" @click="readSource"><Loader2 v-if="previewing" :size="14" class="prd-spin" /><Search v-else :size="14" />搜索</button>
              </div>
            </div>
          </div>
          <div v-else-if="kind === 'excel'">
            <div class="sp-label"><b>Excel 表格</b></div>
            <div class="sp-inline">
              <input v-model="sourceInput" class="prd-input" placeholder="点「选择」，或粘贴 .xlsx 文件路径后回车" data-testid="sp-excel-path" @keydown.enter="readSource" />
              <button class="prd-btn prd-btn--outline" :disabled="previewing" data-testid="sp-pick-excel" @click="pickExcel"><Loader2 v-if="previewing" :size="14" class="prd-spin" /><FileSpreadsheet v-else :size="14" />选择</button>
            </div>
          </div>

          <div v-if="!preview && !sourceError && !previewing" class="sp-src-empty">
            <Inbox v-if="!isApi" :size="22" /><Coins v-else :size="22" />
            <span v-if="kind === 'feishu'">在飞书里打开要挑的那张表，复制地址粘贴到上面，点「读取」。会自动认出图片、名称、单价、厂家这些列。</span>
            <span v-else-if="kind === 'excel'">选一个 Excel 文件，第一行是表头。会自动认出图片、名称、单价、厂家这些列。</span>
            <span v-else-if="kind === 'douyinshop' || kind === 'taobaoshop'">读取{{ platformName }}数据按页收费（每页约 {{ API_SOURCE_PAGE[kind]?.size }} 款约 ¥{{ PAGE_YUAN[kind] }}），每家店先读第 1 页给你看，开始挑款时再读剩下的。粘商品链接时会多查一次商品详情来找到店铺。这里是零售价，进货价一般更低；相同内容 24 小时内重复读取免费。</span>
            <span v-else-if="kind === 'feigua'">读的是你自己登录的飞瓜页面，不扣点。每页 50 款，带价格、近 30 天销量、店铺和抖音链接；翻页之间会停几秒，每个关键词先读第 1 页给你看。共享账号有次数限制，每读一页算一次搜索，建议先读 100–500 款。</span>
            <span v-else-if="kind === 'chanmama'">读的是你自己登录的蝉妈妈页面，不扣点。每页 50 款，带近 30 天销量、店铺和抖音链接；蝉妈妈列表不显示价格，所以这些款没有单价，也不会按单价筛掉。每个关键词先读第 1 页给你看，每读一页算一次搜索，建议先读 100–500 款。</span>
            <span v-else-if="kind === 'taobao' || kind === 'aliexpress'">读取{{ kind === 'taobao' ? '淘宝' : ' AliExpress ' }}数据按页收费（每页约 {{ PAGE_HINT }} 款约 ¥0.20），每个关键词先读第 1 页给你看，开始挑款时再读剩下的。这里是零售价，进货价一般更低；相同内容 24 小时内重复读取免费。</span>
            <span v-else>读取 1688 数据按页收费（每页 {{ PAGE_HINT }} 款约 ¥0.10），每一项先读第 1 页给你看，开始挑款时再读剩下的。相同内容 24 小时内重复读取免费。</span>
          </div>
          <div v-if="previewing && isPageSource(kind)" class="sp-feigua-load" data-testid="sp-page-wait"><span>正在打开{{ platformName }}搜索，一般要 20 秒左右；网络慢时会自动重试，可能要等一两分钟</span></div>
          <div v-if="sourceError" class="sp-err"><AlertCircle :size="14" style="flex: none; margin-top: 2px" /><span>{{ sourceError }}</span></div>

          <template v-if="preview && fields">
            <div class="sp-ok"><Check :size="14" />已读到「{{ preview.label }}」</div>
            <div v-if="preview.api" class="sp-mini">
              <div><small>平台上约</small><b>{{ preview.api.remoteTotal ?? (preview.api.hasMore ? `${preview.total}+` : preview.total) }}</b></div>
              <div><small>已读第 1 页</small><b>{{ preview.total }}</b></div>
              <div><small>读取花费</small><b class="sp-mini__cost" data-testid="sp-preview-cost">{{ costText(preview.api.spent.fen, preview.api.spent.points) }}</b></div>
            </div>
            <div v-else class="sp-mini">
              <div><small>商品</small><b>{{ preview.total }}</b></div>
              <div><small>厂家</small><b>{{ preview.factories }}</b></div>
              <div><small>有图</small><b>{{ preview.withImage }}</b></div>
            </div>
            <ul v-if="preview.api?.entries" class="sp-entries" data-testid="sp-entries">
              <li v-for="(entry, i) in preview.api.entries" :key="i" :class="{ 'is-bad': !entry.ok }">
                <Check v-if="entry.ok" :size="13" /><AlertCircle v-else :size="13" />
                <b :title="entry.input">{{ entry.ok ? entry.label : entry.input }}</b>
                <span>{{ entry.ok ? `${entry.remoteTotal ?? (entry.hasMore ? `${entry.count}+` : entry.count)} 款` : entry.error }}</span>
              </li>
            </ul>
            <div v-if="preview.api" class="sp-limit">
              <span>{{ (preview.api.entries?.filter((e) => e.ok).length || 1) > 1 ? (isShopSource(kind) ? '每家店读多少款' : '每个词读多少款') : '读多少款' }}</span>
              <div class="sp-seg sp-seg--sm">
                <button v-for="n in API_LIMITS" :key="n" :class="{ 'is-on': apiLimit === n }" :data-testid="`sp-limit-${n}`" @click="apiLimit = n">{{ n }}</button>
              </div>
              <small v-if="(preview.api.entries?.filter((e) => e.ok).length || 1) > 1" class="sp-limit__hint">合计最多 5000 款</small>
            </div>
            <div v-if="pageLoad" class="sp-feigua-load" :class="{ 'is-warn': pageLoad.heavy }" data-testid="sp-feigua-load">
              <AlertCircle v-if="pageLoad.heavy" :size="13" />
              <span>要翻{{ platformName }} {{ pageLoad.pages }} 页（约 {{ pageLoad.minutes }} 分钟），每页算一次搜索<template v-if="pageLoad.heavy">；账号次数有限，读太多可能被限次，限次后会停下并保留已读到的款</template></span>
            </div>
            <div v-if="!fields.image" class="sp-err"><AlertCircle :size="14" style="flex: none; margin-top: 2px" /><span>没认出图片列，请在下面「列对应」里选</span></div>
            <button v-if="!preview.api" class="sp-toggle" @click="mapOpen = !mapOpen"><SlidersHorizontal :size="13" />列对应：{{ fields.image || '?' }} / {{ fields.title || '?' }} / {{ fields.price || '?' }} / {{ fields.factory || '?' }}<ChevronDown :size="13" /></button>
            <div v-if="mapOpen && !preview.api" class="sp-map">
              <template v-for="field in FIELD_LABELS" :key="field.key">
                <span>{{ field.label }}</span>
                <select v-model="fields[field.key]" class="prd-select">
                  <option value="">（没有）</option>
                  <option v-for="column in preview.columns" :key="column.name" :value="column.name">{{ column.name }}</option>
                </select>
              </template>
            </div>
            <div class="sp-cost" data-testid="sp-estimate">
              <div><span>单价、厂家预筛（免费）</span><span>{{ estimate ? `剩 ${estimate.afterFilter} 款` : '计算中…' }}</span></div>
              <div><span>同图合并（免费）</span><span>开始后自动合并</span></div>
              <div><span>AI 评分（每次 8 款）</span><span>{{ estimate ? `约 ${estimate.aiCalls} 次` : '—' }}</span></div>
              <div v-if="estimate?.data"><span>读取剩下的{{ platformName }}数据（{{ estimate.data.calls }} 页）</span><span>{{ costText(estimate.data.fen, estimate.data.points) }}</span></div>
              <div class="sp-cost__total"><span>预计 AI 调用</span><span>{{ estimate ? `最多 ${estimate.aiCalls} 次` : '—' }}</span></div>
              <div v-if="estimate?.data" class="sp-cost__total sp-cost__total--data" data-testid="sp-estimate-data"><span>预计数据费用</span><span>{{ costText(estimate.data.fen + (preview?.api?.spent.fen || 0), estimate.data.points + (preview?.api?.spent.points || 0)) }}</span></div>
            </div>
          </template>
        </div>
        <footer class="sp-card__foot sp-card__foot--stack">
          <button class="prd-btn prd-btn--primary prd-btn--lg prd-btn--block" :disabled="!canStart || starting" data-testid="sp-start" @click="start">
            <Loader2 v-if="starting" :size="15" class="prd-spin" /><Sparkles v-else :size="15" />开始挑款
          </button>
          <div v-if="startHint" class="sp-start-hint">{{ startHint }}</div>
        </footer>
      </section>
    </div>
    <div class="sp-note"><span>评分 = 爆款元素 40 + 精致度 25 + 价格优势 20 + 不重复 15 · 单价、厂家、同图合并都在 AI 评分前免费完成 · 1688 / 抖音 / 淘宝 / TikTok 数据按次计费，24 小时内重复读取免费</span></div>

    <SourcingCookieDialog :open="cookieOpen" @close="cookieOpen = false" @imported="onCookieImported" />
    <SourcingFeishuDialog :open="feishuOpen" @close="feishuOpen = false" @saved="onFeishuSaved" />
    <SourcingTrendDialog :open="trendOpen" :room="MAX_SAMPLES - draft.sampleImages.length" @close="trendOpen = false" @added="addTrendSamples" @spent="emit('spent')" @notify="(text, tone) => emit('notify', text, tone)" />
  </div>
</template>
