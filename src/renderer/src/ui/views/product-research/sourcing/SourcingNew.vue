<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { ut } from '@/lib/uiText'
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
import { SOURCE_STYLE } from './sourceStyle'
import SourcingCookieDialog from './SourcingCookieDialog.vue'
import SourcingFeishuDialog from './SourcingFeishuDialog.vue'
import SourcingStepper, { type SourcingStep } from './SourcingStepper.vue'
import SourcingTrendDialog from './SourcingTrendDialog.vue'

const emit = defineEmits<{ started: [runId: string]; notify: [text: string, tone: 'info' | 'success' | 'error']; spent: [] }>()

const api = window.api.sourcingPick
const MAX_SAMPLES = 20
const PAGE_HINT = 20
const FIELD_LABELS: Array<{ key: keyof SourcingFieldMap; label: string }> = [
  { key: 'image', get label() { return ut('k_be8da62ea113') } },
  { key: 'title', get label() { return ut('k_1be7ae4fc257') } },
  { key: 'price', get label() { return ut('k_0b370511a765') } },
  { key: 'factory', get label() { return ut('k_e1987177db97') } },
  { key: 'link', get label() { return ut('k_71502205499b') } },
  { key: 'quantity', get label() { return ut('k_b9ae89319036') } },
  { key: 'purchase', get label() { return ut('k_b228592bbe12') } },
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
const costText = (fen: number, points: number) => (fen > 0 ? `${yuan(fen)}${points ? ` · ${points} 点` : ''}` : ut('k_aa571eee0047'))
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
    if (target.status.loggedIn) emit('notify', ut('k_e7736d483972', [name]), 'success')
  } catch (error) {
    emit('notify', errorText(error), 'error')
  } finally {
    target.busy = false
  }
}
function onCookieImported(status: PageLoginStatus) {
  cookieOpen.value = false
  logins.chanmama!.status = status
  emit('notify', ut('k_0d442ca08bdf'), 'success')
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
    ? { title: ut('k_525986fab577'), state: 'done', detail: ut('k_4511b41ead7b', [draft.sampleImages.length, tagCount.value]) }
    : extracting.value
      ? { title: ut('k_525986fab577'), state: 'running', detail: ut('k_d6234236c422') }
      : { title: ut('k_525986fab577'), state: 'active', detail: draft.sampleImages.length ? ut('k_84e2ddad1648', [draft.sampleImages.length]) : ut('k_9680af8b35b3') }
  const step2: SourcingStep = preview.value
    ? { title: ut('k_eaab570a4553'), state: fields.value?.image ? 'done' : 'error', detail: fields.value?.image ? (preview.value.api ? ut('k_6bbbe7e105f1', [preview.value.label, estimate.value?.total ?? apiLimit.value]) : ut('k_c853b2069cad', [preview.value.label, preview.value.total])) : ut('k_aaf12067450d') }
    : previewing.value
      ? { title: ut('k_eaab570a4553'), state: 'running', detail: ut('k_9acb1fc93e81') }
      : sourceError.value
        ? { title: ut('k_eaab570a4553'), state: 'error', detail: sourceError.value }
        : { title: ut('k_eaab570a4553'), state: profileReady.value ? 'active' : 'todo', detail: ut('k_b159f38582c0') }
  const step3: SourcingStep = {
    title: ut('k_9dc59c8505d9'),
    state: canStart.value ? 'active' : 'todo',
    detail: canStart.value ? (estimate.value ? `可以开始 · 约 ${estimate.value.aiCalls} 次 AI 评分${estimate.value.data ? ` · 数据费 ${yuan(estimate.value.data.fen + (preview.value?.api?.spent.fen || 0))}` : ''}` : ut('k_0735df6baa26')) : ut('k_fe8463d0a6c0'),
  }
  return [step1, step2, step3]
})
const startHint = computed(() => {
  if (!draft.sampleImages.length && !draft.description.trim()) return ut('k_8635e03e0ae0')
  if (!draft.tags.elements.some((tag) => tag.on)) return ut('k_60c9d0729f36')
  if (!preview.value) return ut('k_0df7beeb10dc')
  if (!fields.value?.image) return ut('k_e89b5de1720d')
  return estimate.value ? ut('k_5ebc10f1f920', [estimate.value.afterFilter]) : ''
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
  if (paths.length && !images.length) emit('notify', ut('k_533275c8c7f4'), 'error')
}

async function pickSamples() {
  const paths = (await window.api.pickFiles({ title: ut('k_09f61593fb15'), filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })) as string[]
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
    emit('notify', ut('k_7bc2066f0cac'), 'success')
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
    if (!silent) emit('notify', ut('k_8ae51a077d12', [saved.name]), 'success')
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
  const paths = (await window.api.pickFiles({ title: ut('k_1b4c3fa6098a'), multiple: false, filters: [{ name: 'Excel', extensions: ['xlsx', 'xls', 'csv'] }] })) as string[]
  if (paths?.[0]) {
    sourceInput.value = paths[0]
    await readSource()
  }
}

async function pickSearchImage() {
  const paths = (await window.api.pickFiles({ title: ut('k_f3c91e04fec3'), multiple: false, filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })) as string[]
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
      sourceError.value = ut('k_d51aea9542e3')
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
    if (intent.limit) apiLimit.value = intent.limit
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
      <span class="sp-origin__tag"><i />{{ ut('k_9518b9db2d5d') }}</span>
      <span class="sp-origin__text">{{ activeOrigin.label }}</span>
      <small class="sp-origin__hint">{{ ut('k_17383239eb2a', [kind === '1688search' ? ut('k_f3df54bcc2a7') : '']) }}</small>
      <button class="prd-btn prd-btn--ghost prd-btn--sm" data-testid="sp-origin-back" @click="backToBattle"><ArrowLeft :size="13" />{{ ut('k_b1b9ff3c5512') }}</button>
    </div>

    <div class="sp-grid">
      <!-- ① 爆款画像 -->
      <section class="sp-card" data-testid="sp-profile">
        <header class="sp-card__head">
          <span class="sp-card__icon"><Sparkles :size="16" /></span>
          <h3>{{ ut('k_e4e1cb6e9ab6') }}</h3>
          <div class="sp-card__head-r">
            <select v-model="profileId" class="prd-select prd-select--sm" :title="ut('k_f9dab639beae')">
              <option value="">{{ ut('k_3d10405cb53f') }}</option>
              <option v-for="item in profiles" :key="item.id" :value="item.id">{{ item.name }}</option>
            </select>
            <input v-model="draft.name" class="prd-input prd-input--sm" :placeholder="ut('k_66d26fc0ac9f')" style="width: 190px" />
          </div>
        </header>
        <div class="sp-card__body">
          <div>
            <div class="sp-label"><b>{{ ut('k_7118b4b09bc3') }}</b>{{ ut('k_516b60434707', [draft.sampleImages.length, MAX_SAMPLES]) }}<button class="prd-btn prd-btn--soft prd-btn--sm sp-label__r" data-testid="sp-trend-open" @click="trendOpen = true"><Flame :size="13" />{{ ut('k_eb5045ac059a') }}</button></div>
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
              <span><b>{{ ut('k_5b08255cacc2') }}</b><small>{{ ut('k_77eada7bee19') }}</small></span>
            </button>
            <div v-else class="sp-samples">
              <div v-for="(path, index) in draft.sampleImages" :key="path" class="sp-sample">
                <img :src="fileSrc(path)" alt="" />
                <span class="sp-sample__no">{{ index + 1 }}</span>
                <button class="sp-sample__x" :title="ut('k_2f752c005ec5')" @click="draft.sampleImages.splice(index, 1)"><X :size="12" /></button>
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
              ><Plus :size="20" />{{ ut('k_edb04d3dba8b') }}</button>
            </div>
          </div>
          <div>
            <div class="sp-label"><b>{{ ut('k_4b1807e94c0b') }}</b>{{ ut('k_1fae0ef839fa') }}</div>
            <textarea v-model="draft.description" class="sp-textarea" rows="2" :placeholder="ut('k_55ff7c7be36a')" />
          </div>

          <div class="sp-ai">
            <div class="sp-ai__head">
              <Sparkles :size="15" />{{ ut('k_9d338018be2a') }}
              <span class="sp-muted">{{ hasTags ? ut('k_a29a18f1b0fe', [tagCount]) : '' }}</span>
              <button class="prd-btn prd-btn--sm" :class="hasTags ? 'prd-btn--outline' : 'prd-btn--soft'" :disabled="extracting || (!draft.sampleImages.length && !draft.description.trim())" data-testid="sp-extract" @click="extract">
                <Loader2 v-if="extracting" :size="13" class="prd-spin" /><Sparkles v-else :size="13" />{{ hasTags ? ut('k_4cb569e410ad') : ut('k_d1d5c707ecf7') }}
              </button>
            </div>
            <div v-if="!hasTags" class="sp-ai__empty">
              <p><b>{{ ut('k_6a76cc9493ac') }}</b>{{ ut('k_7663078a6d07') }}
                <span class="sp-ai__chips"><span>{{ ut('k_74f529b607aa') }}</span><span>{{ ut('k_8ef488603356') }}</span><span>{{ ut('k_731ce9ceba75') }}</span><span>{{ ut('k_a4ce420c69ae') }}</span><span>{{ ut('k_38bbbbd29bd2') }}</span></span>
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
                  :placeholder="ut('k_364e406ddcf0')"
                  autofocus
                  @keydown.enter="addTag(group.key)"
                  @blur="addTag(group.key)"
                />
                <button v-else class="sp-tag sp-tag--add" :title="ut('k_94191ce210d3')" @click="adding = group.key"><Plus :size="12" /></button>
              </div>
            </div>
          </div>

          <div>
            <div class="sp-label"><b>{{ ut('k_90772f0f0075') }}</b>{{ ut('k_db3293026133') }}</div>
            <div class="sp-conds">
              <label class="sp-field"><small>{{ ut('k_72b5d1fb1139') }}</small><span class="sp-field__row"><em>≤ ¥</em><input v-model="draft.maxPrice" inputmode="decimal" :placeholder="ut('k_09c4fc252cfb')" /></span></label>
              <label class="sp-field"><small>{{ ut('k_ec34a5984d0d') }}</small><span class="sp-field__row"><input v-model="draft.excludeFactories" :placeholder="ut('k_e78264152db5')" /></span></label>
              <label class="sp-field"><small>{{ ut('k_e1ba2ea11550') }}</small><span class="sp-field__row"><input v-model="draft.quantity" inputmode="numeric" /><em>{{ ut('k_f7b2a6ee68ec') }}</em></span></label>
            </div>
          </div>
        </div>
        <footer class="sp-card__foot">
          <button class="prd-btn prd-btn--ghost prd-btn--sm" :disabled="saving" @click="saveProfile()"><Save :size="13" />{{ profileId ? ut('k_8b78755290b5') : ut('k_65e81494107f') }}</button>
          <button v-if="profileId" class="prd-btn prd-btn--ghost prd-btn--sm" @click="newProfile"><Plus :size="13" />{{ ut('k_c0c4141dba79') }}</button>
          <button v-if="profileId" class="prd-btn prd-btn--ghost prd-btn--sm" style="margin-left: auto" @click="removeProfile"><Trash2 :size="13" />{{ ut('k_0d91b759616f') }}</button>
        </footer>
      </section>

      <!-- ② 货源 -->
      <section class="sp-card" data-testid="sp-source">
        <header class="sp-card__head" style="--sp-c: var(--prd-amber)">
          <span class="sp-card__icon"><Store :size="16" /></span>
          <h3>{{ ut('k_45b6f172d25d') }}</h3>
          <div class="sp-card__head-r">
            <button v-if="kind === 'feishu'" class="prd-btn prd-btn--ghost prd-btn--sm" @click="feishuOpen = true"><SlidersHorizontal :size="13" />{{ ut('k_3695fd14c39f') }}</button>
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
              :title="item.ready ? '' : ut('k_c8c4bd3f4e5e')"
              @click="kind = item.kind"
            >
              <span class="sp-src__logo" :style="{ background: SOURCE_STYLE[item.kind].color }">{{ SOURCE_STYLE[item.kind].mark }}</span>
              <div><b>{{ item.label }}</b><small>{{ item.ready ? item.hint : ut('k_5f1d166f921c') }}</small></div>
            </button>
          </div>

          <div v-if="kind === 'feishu'">
            <div class="sp-label"><b>{{ ut('k_772403544d2f') }}</b></div>
            <div class="sp-inline">
              <input v-model="sourceInput" class="prd-input" placeholder="https://xxx.feishu.cn/base/…?table=…&view=…" data-testid="sp-feishu-url" @keydown.enter="readSource" />
              <button class="prd-btn prd-btn--outline" :disabled="previewing || !sourceInput.trim()" @click="readSource"><Loader2 v-if="previewing" :size="14" class="prd-spin" /><Link2 v-else :size="14" />{{ ut('k_b6b97ac60d5d') }}</button>
            </div>
          </div>
          <div v-else-if="isShopSource(kind)">
            <div class="sp-label"><b>{{ ut('k_06ea2ebc546c', [platformName]) }}</b>{{ ut('k_1159fc186b2c', [kind === 'douyinshop' ? ut('k_8a9d5c207f84') : ut('k_e800a84db92b')]) }}</div>
            <div class="sp-multi">
              <textarea v-model="sourceInput" class="sp-textarea" rows="3" :placeholder="SOURCE_PLACEHOLDER[kind]" :data-testid="kind === '1688shop' ? 'sp-1688-input' : 'sp-shop-input'" @keydown.ctrl.enter="readSource" />
              <div class="sp-multi__bar">
                <span :class="{ 'is-warn': rawLineCount > MAX_SOURCE_ENTRIES }">{{ rawLineCount > MAX_SOURCE_ENTRIES ? ut('k_1f3401f9a1d9', [MAX_SOURCE_ENTRIES]) : entryCount > 1 ? ut('k_bb77a347b8f8', [entryCount]) : ut('k_30e0ec064c5e') }}</span>
                <button class="prd-btn prd-btn--outline" :disabled="previewing || !sourceInput.trim()" data-testid="sp-read" @click="readSource"><Loader2 v-if="previewing" :size="14" class="prd-spin" /><Link2 v-else :size="14" />{{ ut('k_b6b97ac60d5d') }}</button>
              </div>
            </div>
          </div>
          <div v-else-if="kind === '1688search'">
            <div class="sp-seg">
              <button :class="{ 'is-on': searchMode === 'keyword' }" @click="searchMode = 'keyword'"><Search :size="13" />{{ ut('k_cc1b21e80080') }}</button>
              <button :class="{ 'is-on': searchMode === 'image' }" data-testid="sp-mode-image" @click="searchMode = 'image'"><ImageIcon :size="13" />{{ ut('k_d0ec08ba93e0') }}</button>
            </div>
            <div v-if="searchMode === 'keyword'" class="sp-multi">
              <textarea v-model="sourceInput" class="sp-textarea" rows="2" :placeholder="SOURCE_PLACEHOLDER['1688search']" data-testid="sp-1688-input" @keydown.ctrl.enter="readSource" />
              <div class="sp-multi__bar">
                <span :class="{ 'is-warn': rawLineCount > MAX_SOURCE_ENTRIES }">{{ rawLineCount > MAX_SOURCE_ENTRIES ? ut('k_1688d8b0b3c6', [MAX_SOURCE_ENTRIES]) : entryCount > 1 ? ut('k_ad2af50795cf', [entryCount]) : ut('k_d761fd78cd53') }}</span>
                <button class="prd-btn prd-btn--outline" :disabled="previewing || !sourceInput.trim()" data-testid="sp-read" @click="readSource"><Loader2 v-if="previewing" :size="14" class="prd-spin" /><Search v-else :size="14" />{{ ut('k_f04090805c6e') }}</button>
              </div>
            </div>
            <div v-else class="sp-inline">
              <div v-if="sourceInput" class="sp-imgpick"><img :src="fileSrc(sourceInput)" alt="" /><span>{{ sourceInput.split(/[\\/]/).pop() }}</span></div>
              <button class="prd-btn prd-btn--outline" :class="{ 'prd-btn--block': !sourceInput }" :disabled="previewing" data-testid="sp-pick-search-image" @click="pickSearchImage"><Loader2 v-if="previewing" :size="14" class="prd-spin" /><ImagePlus v-else :size="14" />{{ sourceInput ? ut('k_e656beb0bd6c') : ut('k_261991b6acbc') }}</button>
            </div>
          </div>
          <div v-else-if="kind === 'taobao' || kind === 'aliexpress'">
            <div class="sp-label"><b>{{ ut('k_77ce766ef5ab', [kind === 'taobao' ? ut('k_c600f9668119') : 'AliExpress']) }}</b>{{ ut('k_7eeafe5a9e22', [kind === 'aliexpress' ? ut('k_4769daf65d9b') : '']) }}</div>
            <div class="sp-multi">
              <textarea v-model="sourceInput" class="sp-textarea" rows="2" :placeholder="SOURCE_PLACEHOLDER[kind]" data-testid="sp-market-input" @keydown.ctrl.enter="readSource" />
              <div class="sp-multi__bar">
                <span :class="{ 'is-warn': rawLineCount > MAX_SOURCE_ENTRIES }">{{ rawLineCount > MAX_SOURCE_ENTRIES ? ut('k_1688d8b0b3c6', [MAX_SOURCE_ENTRIES]) : entryCount > 1 ? ut('k_ad2af50795cf', [entryCount]) : ut('k_c893462ccec3') }}</span>
                <button class="prd-btn prd-btn--outline" :disabled="previewing || !sourceInput.trim()" data-testid="sp-read" @click="readSource"><Loader2 v-if="previewing" :size="14" class="prd-spin" /><Search v-else :size="14" />{{ ut('k_f04090805c6e') }}</button>
              </div>
            </div>
          </div>
          <div v-else-if="login">
            <div class="sp-feigua" :class="{ 'is-ok': login.status?.loggedIn, 'is-bad': login.status && !login.status.loggedIn }" :data-testid="`sp-${kind}-status`">
              <Loader2 v-if="login.busy" :size="14" class="prd-spin" /><Check v-else-if="login.status?.loggedIn" :size="14" /><AlertCircle v-else :size="14" />
              <span v-if="login.busy && !login.status">{{ ut('k_617333427fc6', [platformName]) }}</span>
              <span v-else-if="login.status?.loggedIn">{{ ut('k_e7736d483972', [platformName]) }}<template v-if="login.status.level">（{{ login.status.level }}）</template><template v-if="login.status.expiresText"> {{ ut('k_1180b786f046', [login.status.expiresText]) }}</template></span>
              <span v-else>{{ login.status?.error || ut('k_852ad0f4e15c', [platformName]) }}</span>
              <div class="sp-feigua__btns">
                <button class="prd-btn prd-btn--ghost prd-btn--sm" :disabled="login.busy" :title="ut('k_4fab98659cd2')" @click="loadLogin(true)"><RefreshCw :size="12" /></button>
                <button v-if="kind === 'chanmama'" class="prd-btn prd-btn--ghost prd-btn--sm" :disabled="login.busy" data-testid="sp-chanmama-paste" @click="cookieOpen = true"><Cookie :size="12" />{{ ut('k_192f7946c680') }}</button>
                <button class="prd-btn prd-btn--sm" :class="login.status?.loggedIn ? 'prd-btn--ghost' : 'prd-btn--outline'" :disabled="login.busy" :data-testid="`sp-${kind}-login`" @click="openLogin"><LogIn :size="12" />{{ login.status?.loggedIn ? ut('k_3f9d01ff8ffc') : ut('k_abca4de4e8a8', [platformName]) }}</button>
              </div>
            </div>
            <div class="sp-label"><b>{{ ut('k_916b01507b32', [platformName]) }}</b>{{ ut('k_f914473820fd') }}</div>
            <div class="sp-multi">
              <textarea v-model="sourceInput" class="sp-textarea" rows="2" :placeholder="SOURCE_PLACEHOLDER[kind]" :data-testid="`sp-${kind}-input`" @keydown.ctrl.enter="readSource" />
              <div class="sp-multi__bar">
                <span :class="{ 'is-warn': rawLineCount > MAX_SOURCE_ENTRIES }">{{ rawLineCount > MAX_SOURCE_ENTRIES ? ut('k_1688d8b0b3c6', [MAX_SOURCE_ENTRIES]) : entryCount > 1 ? ut('k_ad2af50795cf', [entryCount]) : ut('k_c893462ccec3') }}</span>
                <button class="prd-btn prd-btn--outline" :disabled="previewing || !sourceInput.trim()" data-testid="sp-read" @click="readSource"><Loader2 v-if="previewing" :size="14" class="prd-spin" /><Search v-else :size="14" />{{ ut('k_f04090805c6e') }}</button>
              </div>
            </div>
          </div>
          <div v-else-if="kind === 'excel'">
            <div class="sp-label"><b>{{ ut('k_ce18f452f76d') }}</b></div>
            <div class="sp-inline">
              <input v-model="sourceInput" class="prd-input" :placeholder="ut('k_8cedb65ded9a')" data-testid="sp-excel-path" @keydown.enter="readSource" />
              <button class="prd-btn prd-btn--outline" :disabled="previewing" data-testid="sp-pick-excel" @click="pickExcel"><Loader2 v-if="previewing" :size="14" class="prd-spin" /><FileSpreadsheet v-else :size="14" />{{ ut('k_70b208202ce5') }}</button>
            </div>
          </div>

          <div v-if="!preview && !sourceError && !previewing" class="sp-src-empty">
            <Inbox v-if="!isApi" :size="22" /><Coins v-else :size="22" />
            <span v-if="kind === 'feishu'">{{ ut('k_146bf1aa408a') }}</span>
            <span v-else-if="kind === 'excel'">{{ ut('k_76075621dc1b') }}</span>
            <span v-else-if="kind === 'douyinshop' || kind === 'taobaoshop'">{{ ut('k_0eec70549a4a', [platformName, API_SOURCE_PAGE[kind]?.size, PAGE_YUAN[kind]]) }}</span>
            <span v-else-if="kind === 'feigua'">{{ ut('k_17c150886e73') }}</span>
            <span v-else-if="kind === 'chanmama'">{{ ut('k_f72cb3fd6407') }}</span>
            <span v-else-if="kind === 'taobao' || kind === 'aliexpress'">{{ ut('k_e6c2aa43c915', [kind === 'taobao' ? ut('k_c600f9668119') : ' AliExpress ', PAGE_HINT]) }}</span>
            <span v-else>{{ ut('k_8b6d525de04a', [PAGE_HINT]) }}</span>
          </div>
          <div v-if="previewing && isPageSource(kind)" class="sp-feigua-load" data-testid="sp-page-wait"><span>{{ ut('k_bbd225a46464', [platformName]) }}</span></div>
          <div v-if="sourceError" class="sp-err"><AlertCircle :size="14" style="flex: none; margin-top: 2px" /><span>{{ sourceError }}</span></div>

          <template v-if="preview && fields">
            <div class="sp-ok"><Check :size="14" />{{ ut('k_544addc6f91b', [preview.label]) }}</div>
            <div v-if="preview.api" class="sp-mini">
              <div><small>{{ ut('k_d524836dfa94') }}</small><b>{{ preview.api.remoteTotal ?? (preview.api.hasMore ? `${preview.total}+` : preview.total) }}</b></div>
              <div><small>{{ ut('k_303ccdf68e2e') }}</small><b>{{ preview.total }}</b></div>
              <div><small>{{ ut('k_9e60f23c68d9') }}</small><b class="sp-mini__cost" data-testid="sp-preview-cost">{{ costText(preview.api.spent.fen, preview.api.spent.points) }}</b></div>
            </div>
            <div v-else class="sp-mini">
              <div><small>{{ ut('k_004922066efd') }}</small><b>{{ preview.total }}</b></div>
              <div><small>{{ ut('k_e1987177db97') }}</small><b>{{ preview.factories }}</b></div>
              <div><small>{{ ut('k_b69e0e0f2cf6') }}</small><b>{{ preview.withImage }}</b></div>
            </div>
            <ul v-if="preview.api?.entries" class="sp-entries" data-testid="sp-entries">
              <li v-for="(entry, i) in preview.api.entries" :key="i" :class="{ 'is-bad': !entry.ok }">
                <Check v-if="entry.ok" :size="13" /><AlertCircle v-else :size="13" />
                <b :title="entry.input">{{ entry.ok ? entry.label : entry.input }}</b>
                <span>{{ entry.ok ? ut('k_b06ffee9ba14', [entry.remoteTotal ?? (entry.hasMore ? `${entry.count}+` : entry.count)]) : entry.error }}</span>
              </li>
            </ul>
            <div v-if="preview.api" class="sp-limit">
              <span>{{ (preview.api.entries?.filter((e) => e.ok).length || 1) > 1 ? (isShopSource(kind) ? ut('k_8b5eb1a39799') : ut('k_63a921bc78bf')) : ut('k_c0772c76bbf2') }}</span>
              <div class="sp-seg sp-seg--sm">
                <button v-for="n in API_LIMITS" :key="n" :class="{ 'is-on': apiLimit === n }" :data-testid="`sp-limit-${n}`" @click="apiLimit = n">{{ n }}</button>
              </div>
              <small v-if="(preview.api.entries?.filter((e) => e.ok).length || 1) > 1" class="sp-limit__hint">{{ ut('k_a4754816eda8') }}</small>
            </div>
            <div v-if="pageLoad" class="sp-feigua-load" :class="{ 'is-warn': pageLoad.heavy }" data-testid="sp-feigua-load">
              <AlertCircle v-if="pageLoad.heavy" :size="13" />
              <span>{{ ut('k_71a2391e79a4', [platformName, pageLoad.pages, pageLoad.minutes]) }}<template v-if="pageLoad.heavy">{{ ut('k_7dfed78268ff') }}</template></span>
            </div>
            <div v-if="!fields.image" class="sp-err"><AlertCircle :size="14" style="flex: none; margin-top: 2px" /><span>{{ ut('k_a9db1d598a39') }}</span></div>
            <button v-if="!preview.api" class="sp-toggle" @click="mapOpen = !mapOpen"><SlidersHorizontal :size="13" />{{ ut('k_99f4ed24996f', [fields.image || '?', fields.title || '?', fields.price || '?', fields.factory || '?']) }}<ChevronDown :size="13" /></button>
            <div v-if="mapOpen && !preview.api" class="sp-map">
              <template v-for="field in FIELD_LABELS" :key="field.key">
                <span>{{ field.label }}</span>
                <select v-model="fields[field.key]" class="prd-select">
                  <option value="">{{ ut('k_bae858b92afa') }}</option>
                  <option v-for="column in preview.columns" :key="column.name" :value="column.name">{{ column.name }}</option>
                </select>
              </template>
            </div>
            <div class="sp-cost" data-testid="sp-estimate">
              <div><span>{{ ut('k_36d9c1cf9989') }}</span><span>{{ estimate ? ut('k_98c39f56b43a', [estimate.afterFilter]) : ut('k_701173443035') }}</span></div>
              <div><span>{{ ut('k_a706804a2002') }}</span><span>{{ ut('k_8ce98096ad2b') }}</span></div>
              <div><span>{{ ut('k_354c2850938c') }}</span><span>{{ estimate ? ut('k_37418b72a2b6', [estimate.aiCalls]) : '—' }}</span></div>
              <div v-if="estimate?.data"><span>{{ ut('k_10e1fc842eef', [platformName, estimate.data.calls]) }}</span><span>{{ costText(estimate.data.fen, estimate.data.points) }}</span></div>
              <div class="sp-cost__total"><span>{{ ut('k_43aa73025737') }}</span><span>{{ estimate ? ut('k_570585ab7099', [estimate.aiCalls]) : '—' }}</span></div>
              <div v-if="estimate?.data" class="sp-cost__total sp-cost__total--data" data-testid="sp-estimate-data"><span>{{ ut('k_e0f0c720d0e1') }}</span><span>{{ costText(estimate.data.fen + (preview?.api?.spent.fen || 0), estimate.data.points + (preview?.api?.spent.points || 0)) }}</span></div>
            </div>
          </template>
        </div>
        <footer class="sp-card__foot sp-card__foot--stack">
          <button class="prd-btn prd-btn--primary prd-btn--lg prd-btn--block" :disabled="!canStart || starting" data-testid="sp-start" v-need="['research', 'spendPoints']" @click="start">
            <Loader2 v-if="starting" :size="15" class="prd-spin" /><Sparkles v-else :size="15" />{{ ut('k_454d2244c116') }}
          </button>
          <div v-if="startHint" class="sp-start-hint">{{ startHint }}</div>
        </footer>
      </section>
    </div>
    <div class="sp-note"><span>{{ ut('k_6b6b67eff141') }}</span></div>

    <SourcingCookieDialog :open="cookieOpen" @close="cookieOpen = false" @imported="onCookieImported" />
    <SourcingFeishuDialog :open="feishuOpen" @close="feishuOpen = false" @saved="onFeishuSaved" />
    <SourcingTrendDialog :open="trendOpen" :room="MAX_SAMPLES - draft.sampleImages.length" @close="trendOpen = false" @added="addTrendSamples" @spent="emit('spent')" @notify="(text, tone) => emit('notify', text, tone)" />
  </div>
</template>
