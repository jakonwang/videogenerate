<script setup lang="ts">
import { askConfirm, notify } from '@/lib/askUser'
import { ut } from '@/lib/uiText'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  AlertTriangle,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  Clapperboard,
  FileVideo,
  Film,
  FolderOpen,
  Layers,
  Loader,
  Music,
  Repeat,
  Rocket,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-vue-next'
import ProductPickField from '../components/ProductPickField.vue'
import KmMenu from '../components/km/KmMenu.vue'
import KmPageHead from '../components/km/KmPageHead.vue'
import type { MixPoolOverview } from '../../../../shared/mixPool'
import type { MixLedgerEntry } from '../../../../shared/mixInsights'
import {
  MIX_VOICES,
  estimateSpeechSec,
  type MixDraft,
  type MixFormula,
  type MixJobInput,
  type MixLanguage,
  type MixMode,
  type MixPreviewResult,
} from '../../../../shared/mixFormula'
import { vNeed } from '@/lib/teamNeed'

type Product = { id: string; name: string; coverImagePath?: string; imageUrl?: string }

/** 首饰爆款剪法（无口播）的音乐和字幕，下次打开还在 */
const SILENT_STORAGE_KEY = 'mixStudio.silentFinish'
function readSilentFinish(): { musicPaths: string[]; caption: string } {
  try {
    const raw = JSON.parse(localStorage.getItem(SILENT_STORAGE_KEY) || '{}')
    return { musicPaths: Array.isArray(raw.musicPaths) ? raw.musicPaths.map(String).slice(0, 50) : [], caption: String(raw.caption || '') }
  } catch {
    return { musicPaths: [], caption: '' }
  }
}
type Template = { id: string; name: string }

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
/** 内置公式的名字和说明跟随界面语言，自己提取的公式显示原文 */
const formulaText = (f: { id: string; name: string; description: string; source: string }) => f.source === 'builtin'
  ? { name: t(`production.mix.builtin.${f.id.slice(8)}.name`), desc: t(`production.mix.builtin.${f.id.slice(8)}.desc`) }
  : { name: f.name, desc: f.description }

const LANGUAGES: MixLanguage[] = ['vi-VN', 'zh-CN', 'en-US', 'th-TH', 'id-ID']

/** Starter lines for auto mode; the seller edits them. `{product}` → product name. */
const STARTER_LINES: Record<'vi-VN' | 'zh-CN' | 'en-US', { hooks: string[]; bodies: string[]; ctas: string[] }> = {
  'vi-VN': {
    hooks: [
      'Đừng mua {product} khi chưa xem video này!',
      'Ai cũng hỏi mình mua {product} ở đâu',
      'Giá này mà chất lượng thế này thì quá hời',
      'Mình đã tìm được {product} ưng nhất từ trước tới giờ',
    ],
    bodies: ['Nhìn cận cảnh mới thấy chi tiết làm rất kỹ.', 'Dùng hằng ngày mà vẫn rất bền đẹp.', 'Thiết kế đơn giản nhưng nhìn rất sang.', 'Phối đồ kiểu gì cũng hợp.'],
    ctas: ['Bấm vào giỏ hàng màu vàng để lấy ngay nhé!', 'Bấm giỏ hàng vàng bên dưới trước khi hết hàng nha!'],
  },
  'zh-CN': {
    hooks: ['别再乱买{product}了，先看这个！', '被问了无数次的{product}，今天说清楚', '这个价格能买到这种质感？', '姐妹们，这个{product}真的绝了'],
    bodies: ['近看细节做工非常细致。', '日常用了很久依然很新。', '简约设计但很显高级。', '怎么搭配都好看。'],
    ctas: ['喜欢的直接点左下角小黄车！', '库存不多，点小黄车带走吧！'],
  },
  'en-US': {
    hooks: [
      "Don't buy another {product} until you see this",
      'Everyone keeps asking where I got this {product}',
      "I can't believe this {product} is this good",
      'This is your sign to get the {product}',
    ],
    bodies: ['Look how clean the details are up close.', 'I use it every day and it still looks new.', 'Simple design but it looks so expensive.', 'Goes with literally everything.'],
    ctas: ['Tap the orange cart to grab yours!', 'Get it from the cart below before it sells out!'],
  },
}

const products = ref<Product[]>([])
const templates = ref<Template[]>([])
const formulas = ref<MixFormula[]>([])
const pool = ref<(MixPoolOverview & { running?: boolean }) | null>(null)
/** 选商品时有镜头的排前面，并写明有几个镜头 */
const clipCounts = computed(() => pool.value?.productClipCounts ?? {})
const sortedProducts = computed(() => products.value.slice().sort((a, b) => (clipCounts.value[b.id] ?? 0) - (clipCounts.value[a.id] ?? 0)))
const productNote = (p: { id: string }) => (clipCounts.value[p.id] ? ut('k_309e49080cde', [clipCounts.value[p.id]!]) : ut('k_58f1f4d506b4'))
/** 从图生视频带过来的几个款（按款分开混剪） */
const batchProductIds = ref<string[]>([])
const drafts = ref<MixDraft[]>([])
const previewWarnings = ref<string[]>([])
const scriptModel = ref('')
const busy = ref<'' | 'preview' | 'enqueue' | 'reference' | 'batch'>('')
/** 几个款一起出：做到第几个款 */
const batchProgress = ref('')
const notice = ref<{ tone: 'accent' | 'danger'; text: string } | null>(null)
const referenceName = ref('')
const learned = ref<MixPreviewResult['learned'] | null>(null)
/** Winner remake: a ledger entry (S/A video) whose formula, opener and hook idea are reused. */
const winner = ref<MixLedgerEntry | null>(null)

const form = reactive({
  productId: '',
  mode: 'ai' as MixMode,
  formulaIds: [] as string[],
  count: 6,
  language: 'vi-VN' as MixLanguage,
  voice: MIX_VOICES['vi-VN'][0]!.id,
  templateId: '',
  outDir: '',
  keepOriginalAudio: false,
  allowAiClips: true,
  sellingPoints: '',
  useInsights: true,
  hookText: '',
  bodyText: '',
  ctaText: '',
  musicPaths: readSilentFinish().musicPaths,
  caption: readSilentFinish().caption,
})

const voices = computed(() => MIX_VOICES[form.language])
const poolStats = computed(() => pool.value?.stats)
const selectedFormulas = computed(() => formulas.value.filter((f) => form.formulaIds.includes(f.id)))
/** 一镜到底有一条视频就能出，其他剪法至少要 3 个镜头 */
const poolReady = computed(() => (poolStats.value?.taggedCount ?? 0) >= (selectedFormulas.value.length && selectedFormulas.value.every((f) => f.oneTake) ? 1 : 3))
/** 从图生视频勾选过来的视频：一镜到底只出这几条 */
const sourceRefs = ref<string[]>([])
const onlyPicked = computed(() => sourceRefs.value.length > 0 && selectedFormulas.value.some((f) => f.oneTake))
/** 选了无口播的首饰剪法：显示音乐 / 字幕；选了配口播的公式：显示语言 / 音色和文案 */
const anySilent = computed(() => selectedFormulas.value.some((f) => f.silent))
const templateHasMusic = computed(() => Boolean(templates.value.find((x) => x.id === form.templateId)?.bgm?.filePaths?.length))
const anyVoiced = computed(() => !selectedFormulas.value.length || selectedFormulas.value.some((f) => !f.silent) || Boolean(winner.value))
const isSilentDraft = (d: MixDraft) => Boolean(formulas.value.find((f) => f.id === d.formulaId)?.silent)
const batchProducts = computed(() => batchProductIds.value.map((id) => products.value.find((p) => p.id === id)).filter((p): p is Product => Boolean(p)))
const musicNames = computed(() => form.musicPaths.map((p) => p.split(/[\\/]/).pop() || p))
/** 平时只摆前 6 个公式；选中过的一直留着，取消勾选时不会突然消失 */
const showAllFormulas = ref(false)
const everPicked = ref<string[]>([])
watch(() => form.formulaIds.slice(), (ids) => (everPicked.value = [...new Set([...everPicked.value, ...ids])]))
const shownFormulas = computed(() => formulas.value.filter((f, i) => showAllFormulas.value || i < 6 || everPicked.value.includes(f.id)))
const productName = computed(() => products.value.find((p) => p.id === form.productId)?.name ?? '')
const formulaReady = computed(() => Boolean(form.formulaIds.length || winner.value))
const draftsEl = ref<HTMLElement | null>(null)
const totalShots = computed(() => drafts.value.reduce((a, d) => a + d.shots.length, 0))

function fileUrl(filePath: string) {
  return `vg://file?path=${encodeURIComponent(filePath)}`
}
function roleLabel(role: string) {
  const key = `production.pool.roles.${role}`
  const v = t(key)
  return v === key ? role : v
}
function lines(text: string) {
  return text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
}
function speechSec(d: MixDraft) {
  return estimateSpeechSec(d.voiceover, form.language)
}
function flash(text: string, tone: 'accent' | 'danger' = 'accent') {
  notice.value = { tone, text }
}

function fillStarterLines(lang: MixLanguage) {
  const s = STARTER_LINES[lang as keyof typeof STARTER_LINES] ?? STARTER_LINES['en-US']
  form.hookText = s.hooks.join('\n')
  form.bodyText = s.bodies.join('\n')
  form.ctaText = s.ctas.join('\n')
}

function toggleFormula(id: string) {
  const i = form.formulaIds.indexOf(id)
  if (i >= 0) form.formulaIds.splice(i, 1)
  else form.formulaIds.push(id)
}

function buildInput(): MixJobInput {
  return {
    productId: form.productId,
    mode: form.mode,
    formulaIds: [...form.formulaIds],
    count: Math.max(1, Math.min(50, Math.floor(Number(form.count) || 1))),
    language: form.language,
    voice: form.voice,
    templateId: form.templateId || undefined,
    outDir: form.outDir.trim(),
    keepOriginalAudio: form.keepOriginalAudio,
    allowAiClips: form.allowAiClips,
    sellingPoints: form.sellingPoints,
    useInsights: form.useInsights,
    winnerOf: winner.value?.id,
    hookLines: lines(form.hookText),
    bodyLines: lines(form.bodyText),
    ctaLines: lines(form.ctaText),
    musicPaths: anySilent.value ? [...form.musicPaths] : undefined,
    caption: anySilent.value ? form.caption.trim() : undefined,
    sourceRefs: onlyPicked.value ? [...sourceRefs.value] : undefined,
  }
}

async function pickMusic() {
  const picked = (await window.api.pickFiles({ title: ut('k_1e8c135e1070'), multiple: true, filters: [{ name: 'Audio', extensions: ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac'] }] })) as string[] | null
  if (Array.isArray(picked) && picked.length) form.musicPaths = [...new Set([...form.musicPaths, ...picked])].slice(0, 50)
}

async function loadPool() {
  pool.value = form.productId ? await window.api.mixPool.overview(form.productId) : null
}

async function loadFormulas() {
  formulas.value = await window.api.mixStudio.listFormulas()
  form.formulaIds = form.formulaIds.filter((id) => formulas.value.some((f) => f.id === id))
  // 从图生视频过来会指定「首饰爆款剪法」；平时默认三个配口播的内置公式
  const wanted = String(route.query.formula || '')
  if (!form.formulaIds.length && wanted && formulas.value.some((f) => f.id === wanted)) form.formulaIds = [wanted]
  if (!form.formulaIds.length) form.formulaIds = formulas.value.filter((f) => f.source === 'builtin' && !f.silent).slice(0, 3).map((f) => f.id)
}

async function extractFromReference() {
  busy.value = 'reference'
  notice.value = null
  try {
    const f = await window.api.mixStudio.formulaFromReference({ name: referenceName.value.trim() || undefined })
    if (!f) return
    referenceName.value = ''
    await loadFormulas()
    if (!form.formulaIds.includes(f.id)) form.formulaIds.unshift(f.id)
    flash(t('production.mix.formula.extracted', { name: f.name, count: f.beats.length }))
  } catch (e: any) {
    flash(String(e?.message ?? e), 'danger')
  } finally {
    busy.value = ''
  }
}

async function removeFormula(f: MixFormula) {
  if (!(await askConfirm(t('production.mix.formula.removeConfirm', { name: f.name }), { danger: true }))) return
  await window.api.mixStudio.removeFormula(f.id)
  await loadFormulas()
}

async function generate() {
  notice.value = null
  if (!form.productId) return flash(t('production.mix.validation.product'), 'danger')
  if (!form.formulaIds.length && !winner.value) return flash(t('production.mix.validation.formula'), 'danger')
  busy.value = 'preview'
  try {
    const res = await window.api.mixStudio.preview(buildInput())
    drafts.value = res.drafts
    previewWarnings.value = res.warnings
    scriptModel.value = res.scriptModel ?? ''
    learned.value = res.learned ?? null
    await nextTick()
    draftsEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  } catch (e: any) {
    flash(String(e?.message ?? e), 'danger')
  } finally {
    busy.value = ''
  }
}

/**
 * 从图生视频带来的几个款一起出：每个款按同样的设置生成方案后直接渲染（素材池还在切镜识别的先等它做完）。
 * 不逐条审方案，适合「首饰爆款剪法」这种无口播的套路。
 */
async function renderAllProducts() {
  notice.value = null
  if (!form.outDir.trim()) return flash(t('production.mix.validation.outDir'), 'danger')
  if (!form.formulaIds.length) return flash(t('production.mix.validation.formula'), 'danger')
  if (anySilent.value && !(await confirmSilent())) return
  busy.value = 'batch'
  let enqueued = 0
  const failed: string[] = []
  try {
    for (const [i, p] of batchProducts.value.entries()) {
      batchProgress.value = ut('k_f8e7c76fa371', [i + 1, batchProducts.value.length, p.name])
      for (let n = 0; n < 240 && (await window.api.mixPool.overview(p.id)).running; n++) await new Promise((r) => setTimeout(r, 2000))
      try {
        const input = { ...buildInput(), productId: p.id, winnerOf: undefined }
        const res = await window.api.mixStudio.preview(input)
        const out = await window.api.mixStudio.enqueue(JSON.parse(JSON.stringify({ input, drafts: res.drafts })))
        enqueued += out.enqueued
        if (!out.enqueued) failed.push(p.name)
      } catch (e: any) {
        failed.push(`${p.name}（${String(e?.message ?? e).slice(0, 60)}）`)
      }
    }
    if (enqueued) {
      if (failed.length) notify(ut('k_1d908a97c014', [enqueued, failed.join('、')]), 'warning')
      void router.push('/production/tasks')
    } else flash(ut('k_db7ec39afa15', [failed.join('、')]), 'danger')
  } finally {
    busy.value = ''
    batchProgress.value = ''
  }
}

function clearWinner() {
  winner.value = null
  if (route.query.winner) void router.replace({ query: { ...route.query, winner: undefined } })
}

async function loadWinner(id: string, productId: string) {
  const list = await window.api.mixStudio.ledger(productId)
  const e = list.find((x) => x.id === id) ?? null
  winner.value = e
  if (e) {
    form.mode = 'ai'
    form.language = (e.language as MixLanguage) || form.language
    form.count = Math.min(form.count, 6)
  }
}

function removeDraft(id: string) {
  drafts.value = drafts.value.filter((d) => d.id !== id)
}

/** 首饰剪法没口播：没音乐就是整条静音，先问清楚再出片。返回 false = 先不出 */
async function confirmSilent(silentDrafts?: MixDraft[]) {
  if (templateHasMusic.value || (anySilent.value && form.musicPaths.length)) return true
  // 图生视频本身没有声音，留原声只对实拍镜头有用
  if (form.keepOriginalAudio && silentDrafts?.every((d) => d.shots.some((s) => s.origin !== 'ai'))) return true
  return askConfirm(ut('k_mix_no_music_text'), { title: ut('k_mix_no_music_title'), ok: ut('k_mix_no_music_ok') })
}

async function pickOutDir() {
  const dir = await window.api.pickDir({ title: t('production.create.pickOutputDir') })
  if (dir) form.outDir = dir
}

async function renderAll() {
  notice.value = null
  if (!form.outDir.trim()) return flash(t('production.mix.validation.outDir'), 'danger')
  const silentDrafts = drafts.value.filter(isSilentDraft)
  if (silentDrafts.length && !(await confirmSilent(silentDrafts))) return
  busy.value = 'enqueue'
  try {
    // Plain clones: the drafts are reactive proxies and IPC needs structured-cloneable data.
    const payload = JSON.parse(JSON.stringify({ input: buildInput(), drafts: drafts.value }))
    const res = await window.api.mixStudio.enqueue(payload)
    if (!res.enqueued) return flash(t('production.mix.enqueueNone', { skipped: res.skipped }), 'danger')
    void router.push('/production/tasks')
  } catch (e: any) {
    flash(String(e?.message ?? e), 'danger')
  } finally {
    busy.value = ''
  }
}

watch(
  () => form.language,
  (lang) => {
    if (!voices.value.some((v) => v.id === form.voice)) form.voice = MIX_VOICES[lang][0]!.id
    fillStarterLines(lang)
  },
)
watch(
  () => [form.musicPaths, form.caption] as const,
  () => localStorage.setItem(SILENT_STORAGE_KEY, JSON.stringify({ musicPaths: form.musicPaths, caption: form.caption })),
  { deep: true },
)
// 素材池在后台切镜识别（比如刚从图生视频带过来），做完自动刷新
let offPoolProgress: (() => void) | null = null
onBeforeUnmount(() => offPoolProgress?.())
watch(
  () => form.productId,
  async (id) => {
    drafts.value = []
    if (winner.value && winner.value.productId !== id) clearWinner()
    await loadPool()
  },
)

onMounted(async () => {
  offPoolProgress = window.api.mixPool.onProgress((p) => {
    if (p.productId === form.productId && p.phase === 'done') void loadPool()
  })
  sourceRefs.value = String(route.query.refs || '').split(',').map((x) => x.trim()).filter(Boolean)
  if (route.query.formula === 'builtin:one_take' && sourceRefs.value.length) form.count = Math.min(50, sourceRefs.value.length)
  batchProductIds.value = String(route.query.products || '').split(',').map((x) => x.trim()).filter(Boolean)
  fillStarterLines(form.language)
  const [p, tpl] = await Promise.all([window.api.products.list(), window.api.templates.list(), loadFormulas()])
  products.value = (p as Product[]) ?? []
  templates.value = (tpl as Template[]) ?? []
  const wanted = String(route.query.productId || '')
  form.productId = products.value.find((x) => x.id === wanted)?.id ?? products.value[0]?.id ?? ''
  const winnerId = String(route.query.winner || '')
  if (winnerId && form.productId) await loadWinner(winnerId, form.productId)
  try {
    const paths = await window.api.getPaths()
    const base = String((paths as any)?.dataDir ?? '').replace(/[\\/]+$/, '')
    if (base) form.outDir = `${base}${base.includes('\\') ? '\\' : '/'}exports`
  } catch {
    /* user picks a folder */
  }
})
</script>

<template>
  <div class="vg-scope vg-page mix">
    <KmPageHead :title="t('ai.nav.tabs.mix')" :desc="ut('k_lay_mix_studio_desc')" :icon="Wand2">
      <button class="vg-btn" type="button" @click="router.push({ path: '/production/mix/insights', query: { productId: form.productId } })"><BarChart3 :size="15" /> {{ ut('k_ca25efe6857d') }}</button>
      <button class="vg-btn" type="button" @click="router.push({ path: '/production/pool', query: { productId: form.productId } })"><Film :size="15" /> {{ t('ai.nav.tabs.pool') }}</button>
      <KmMenu testid="mix-more"><button type="button" @click="router.push('/production/create')"><Layers :size="15" /> {{ t('production.mix.legacy') }}</button></KmMenu>
    </KmPageHead>

    <div v-if="winner" class="vg-notice vg-notice--accent mix__notice">
      <Repeat :size="16" />
      <span>
        <strong>{{ t('production.mix.winner.title') }}</strong>
        「{{ winner.title }}」<template v-if="winner.performance"> · {{ winner.performance.grade }}</template> · {{ winner.formulaName }} — {{ t('production.mix.winner.desc') }}
      </span>
      <button class="vg-btn vg-btn--sm" type="button" @click="clearWinner">{{ t('production.mix.winner.cancel') }}</button>
    </div>

    <div class="km-form">
      <div class="mix__col">
        <section class="vg-card">
          <div class="vg-card__head">
            <span class="vg-card__title">1 {{ t('production.create.product') }}</span>
            <div v-if="anyVoiced" class="mix__mode">
              <span class="vg-muted">{{ t(form.mode === 'ai' ? 'production.mix.mode.aiDesc' : 'production.mix.mode.autoDesc') }}</span>
              <div class="vg-seg vg-seg--sm">
                <button v-for="m in (['ai', 'auto'] as const)" :key="m" class="vg-seg__btn" :class="{ 'is-active': form.mode === m }" type="button" @click="form.mode = m">{{ t(`production.mix.mode.${m}`) }}</button>
              </div>
            </div>
          </div>
          <div v-if="batchProducts.length > 1" class="vg-notice vg-notice--info mix__notice" data-testid="mix-batch-products">
            <Layers :size="16" />
            <span>{{ ut('k_86d212f8cb2a') }}</span>
            <button v-for="p in batchProducts" :key="p.id" class="vg-btn vg-btn--sm" :class="{ 'vg-btn--soft': p.id === form.productId }" type="button" @click="form.productId = p.id">{{ p.name }}</button>
          </div>
          <div class="mix__grid">
            <div class="vg-field mix__wide">
              <label for="mx-product">{{ t('production.create.product') }}<span class="vg-req">*</span></label>
              <ProductPickField v-model="form.productId" input-id="mx-product" data-testid="mix-product-pick" :products="sortedProducts" :note="productNote" :placeholder="t(products.length ? 'production.mix.validation.product' : 'production.pool.noProducts')" :disabled="!products.length" />
            </div>
            <div class="vg-field">
              <label for="mx-count">{{ t('production.create.quantity') }}</label>
              <input id="mx-count" v-model.number="form.count" class="vg-input" type="number" min="1" max="50" />
            </div>
            <div v-if="anyVoiced" class="vg-field">
              <label for="mx-lang">{{ t('production.mix.language') }}</label>
              <select id="mx-lang" v-model="form.language" class="vg-select">
                <option v-for="l in LANGUAGES" :key="l" :value="l">{{ t(`production.mix.languages.${l}`) }}</option>
              </select>
            </div>
            <div v-if="anyVoiced" class="vg-field">
              <label for="mx-voice">{{ t('production.mix.voice') }}</label>
              <select id="mx-voice" v-model="form.voice" class="vg-select">
                <option v-for="v in voices" :key="v.id" :value="v.id">{{ v.label }}</option>
              </select>
            </div>
            <template v-if="anySilent">
              <div class="vg-field" data-testid="mix-music">
                <label>{{ ut('k_afb3c40c3929') }}</label>
                <div class="vg-row mix__music">
                  <button class="vg-btn" type="button" @click="pickMusic"><Music :size="15" />{{ form.musicPaths.length ? ut('k_0fad25479e7b', [form.musicPaths.length]) : ut('k_eac38f8783a5') }}</button>
                  <button v-if="form.musicPaths.length" class="vg-icon-btn vg-icon-btn--sm" type="button" :title="ut('k_c5d35a2c463b')" :aria-label="ut('k_c5d35a2c463b')" @click="form.musicPaths = []"><X :size="14" /></button>
                </div>
                <span class="vg-field__hint" :class="{ 'vg-ellipsis': form.musicPaths.length }" :title="musicNames.join('\n')">{{ form.musicPaths.length ? musicNames.join('、') : templateHasMusic ? ut('k_84fe40225956') : ut('k_8ab8ed635684') }}</span>
              </div>
              <div class="vg-field mix__wide" data-testid="mix-caption">
                <label for="mx-caption">{{ ut('k_aaa5f2e9f006') }}</label>
                <textarea id="mx-caption" v-model="form.caption" class="vg-textarea" rows="2" :placeholder="ut('k_mix_caption_placeholder')" />
                <span class="vg-field__hint">{{ ut('k_mix_caption_hint') }}</span>
              </div>
            </template>
          </div>
          <p v-if="poolStats" class="mix__pool">
            <Film :size="15" /> {{ t('production.mix.poolLine', { clips: poolStats.clipCount, tagged: poolStats.taggedCount, real: poolStats.realCount, ai: poolStats.aiCount }) }}
            <template v-if="poolStats.livePhoto"> · {{ poolStats.livePhoto.mismatched ? ut('k_cc71acea0c4a', [poolStats.livePhoto.sources - poolStats.livePhoto.mismatched, poolStats.livePhoto.mismatched]) : ut('k_dcbd670b2a0a', [poolStats.livePhoto.sources]) }}</template>
          </p>
          <div v-if="onlyPicked" class="vg-notice vg-notice--info mix__notice" data-testid="mix-only-picked">
            <Clapperboard :size="16" />
            <span>{{ ut('k_mix_only_picked', [sourceRefs.length]) }}</span>
            <button class="vg-btn vg-btn--sm" type="button" @click="sourceRefs = []">{{ ut('k_mix_use_all') }}</button>
          </div>
          <div v-if="pool?.running" class="vg-notice vg-notice--info mix__notice" data-testid="mix-pool-running">
            <Loader :size="16" class="vg-spin" />
            <span>{{ ut('k_ca82c95afabf') }}</span>
          </div>
          <div v-else-if="!poolReady" class="vg-notice vg-notice--warning mix__notice">
            <AlertTriangle :size="16" />
            <span>{{ t('production.mix.poolEmpty') }}</span>
            <button class="vg-btn vg-btn--sm" type="button" @click="router.push({ path: '/production/pool', query: { productId: form.productId } })">
              {{ t('production.mix.goPool') }}
            </button>
          </div>
          <div v-else-if="anyVoiced && poolStats?.missingRoles?.length" class="vg-notice vg-notice--warning mix__notice">
            <AlertTriangle :size="16" />
            <span>{{ t('production.pool.missing.title') }} {{ poolStats.missingRoles.map(roleLabel).join('、') }}</span>
          </div>
        </section>

        <section class="vg-card" :class="{ 'mix__locked': winner }">
          <div class="vg-card__head">
            <span class="vg-card__title">2 {{ ut('k_lay_mix_formula') }} <small>{{ form.formulaIds.length ? ut('k_lay_mix_formula_n', [form.formulaIds.length]) : t('production.mix.formula.hint') }}</small></span>
            <div class="vg-row mix__ref">
              <input v-model="referenceName" class="vg-input vg-input--sm mix__refname" :placeholder="t('production.mix.formula.namePlaceholder')" :aria-label="t('production.mix.formula.namePlaceholder')" />
              <button v-need="['create','spendPoints']" class="vg-btn vg-btn--sm" type="button" :disabled="busy !== ''" @click="extractFromReference">
                <Loader v-if="busy === 'reference'" :size="14" class="vg-spin" /><FileVideo v-else :size="14" />
                {{ busy === 'reference' ? t('production.mix.formula.extracting') : t('production.mix.formula.fromReference') }}
              </button>
            </div>
          </div>
          <div class="mix__formulas">
            <article
              v-for="f in shownFormulas"
              :key="f.id"
              class="mix-formula"
              :class="{ 'is-active': form.formulaIds.includes(f.id) }"
              role="checkbox"
              :aria-checked="form.formulaIds.includes(f.id)"
              tabindex="0"
              @click="toggleFormula(f.id)"
              @keydown.enter.prevent="toggleFormula(f.id)"
              @keydown.space.prevent="toggleFormula(f.id)"
            >
              <div class="vg-row mix-formula__head">
                <strong>{{ formulaText(f).name }}</strong>
                <span class="vg-pill" :class="f.source === 'reference' ? 'vg-pill--blue' : f.source === 'custom' ? 'vg-pill--blue' : ''">
                  {{ t(`production.mix.formula.source.${f.source}`) }}
                </span>
                <span class="vg-toolbar__spacer" />
                <button
                  v-if="f.source !== 'builtin'"
                  class="vg-icon-btn vg-icon-btn--sm vg-icon-btn--danger"
                  type="button"
                  :title="t('production.mix.formula.remove')"
                  @click.stop="removeFormula(f)"
                >
                  <Trash2 :size="13" />
                </button>
                <Check v-if="form.formulaIds.includes(f.id)" :size="16" class="mix-formula__check" />
              </div>
              <p class="mix-formula__desc">{{ formulaText(f).desc }}</p>
              <div class="mix-formula__beats">
                <span v-for="(b, i) in f.beats" :key="i" class="vg-chip" :class="{ 'is-optional': b.optional }">{{ roleLabel(b.role) }}</span>
              </div>
            </article>
          </div>
          <button v-if="showAllFormulas || shownFormulas.length < formulas.length" class="mix__all" type="button" data-testid="mix-all-formulas" @click="showAllFormulas = !showAllFormulas">
            {{ showAllFormulas ? ut('k_lay_mix_formula_less') : ut('k_lay_mix_formula_all', [formulas.length]) }} <ChevronUp v-if="showAllFormulas" :size="14" /><ChevronDown v-else :size="14" />
          </button>
        </section>
      </div>

      <section class="vg-card mix__side">
        <span class="vg-card__title">3 {{ t('production.mix.step3').replace(/^\s*3[.、\s]*/, '') }}</span>
        <div v-if="anyVoiced && form.mode === 'ai'" class="vg-field">
          <label for="mx-sp">{{ t('production.mix.sellingPoints') }}</label>
          <textarea id="mx-sp" v-model="form.sellingPoints" class="vg-textarea" rows="7" :placeholder="t('production.mix.sellingPointsPlaceholder')" />
          <span class="vg-field__hint">{{ t('production.mix.sellingPointsHint') }}</span>
        </div>
        <template v-else-if="anyVoiced">
        <div class="vg-field">
          <label for="mx-hooks">{{ t('production.mix.lines.hook') }}</label>
          <textarea id="mx-hooks" v-model="form.hookText" class="vg-textarea" rows="5" />
        </div>
        <div class="vg-field">
          <label for="mx-bodies">{{ t('production.mix.lines.body') }}</label>
          <textarea id="mx-bodies" v-model="form.bodyText" class="vg-textarea" rows="5" />
        </div>
        <div class="vg-field">
          <label for="mx-ctas">{{ t('production.mix.lines.cta') }}</label>
          <textarea id="mx-ctas" v-model="form.ctaText" class="vg-textarea" rows="5" />
        </div>
        <span class="vg-field__hint">{{ t('production.mix.lines.hint') }}</span>
        </template>
        <div class="vg-field">
          <label for="mx-tpl">{{ t('production.mix.template') }}</label>
          <select id="mx-tpl" v-model="form.templateId" class="vg-select">
            <option value="">{{ t('production.mix.templateNone') }}</option>
            <option v-for="item in templates" :key="item.id" :value="item.id">{{ item.name }}</option>
          </select>
        </div>
        <div class="vg-field mix__outdir">
          <label for="mx-out">{{ t('production.create.outputDir') }}<span class="vg-req">*</span></label>
          <div class="vg-row">
            <input id="mx-out" v-model="form.outDir" class="vg-input" />
            <button :title="t('uiHint.folder')" :aria-label="t('uiHint.folder')" class="vg-btn" type="button" @click="pickOutDir"><FolderOpen :size="15" /></button>
          </div>
        </div>
        <div class="mix__checks">
          <label class="vg-row mix__check"><input v-model="form.keepOriginalAudio" type="checkbox" /> {{ t('production.mix.keepOriginalAudio') }}</label>
          <label class="vg-row mix__check"><input v-model="form.allowAiClips" type="checkbox" /> {{ t('production.mix.allowAiClips') }}</label>
          <label class="vg-row mix__check"><input v-model="form.useInsights" type="checkbox" /> {{ t('production.mix.useInsights') }}</label>
        </div>
      </section>
    </div>

    <section v-if="drafts.length" ref="draftsEl" class="vg-card mix__draftcard">
      <div class="vg-card__head">
        <span class="vg-card__title">
          {{ t('production.mix.draftsTitle', { count: drafts.length }) }}
          <small>{{ t('production.mix.draftsDesc', { shots: totalShots }) }}<template v-if="scriptModel"> · {{ scriptModel }}</template></small>
        </span>
      </div>
      <div v-if="learned" class="vg-notice vg-notice--accent mix__notice">
        <BarChart3 :size="16" />
        <span>
          {{ t('production.mix.learned', { measured: learned.measured, winners: learned.winnerRefs }) }}
          {{ learned.formulaShares.map((f) => `${f.formulaName} ×${f.count}`).join('，') }}
        </span>
      </div>
      <div v-if="previewWarnings.length" class="vg-notice vg-notice--warning mix__notice">
        <AlertTriangle :size="16" /><span>{{ previewWarnings.join('；') }}</span>
      </div>
      <div class="mix__drafts">
        <article v-for="(d, idx) in drafts" :key="d.id" class="mix-draft">
          <div class="vg-row mix-draft__head">
            <strong class="vg-num">#{{ idx + 1 }}</strong>
            <span class="vg-pill vg-pill--accent">{{ d.formulaName }}</span>
            <span class="vg-pill vg-num">{{ d.totalDurationSec.toFixed(1) }}s</span>
            <span v-if="d.scriptSource === 'ai'" class="vg-pill vg-pill--violet">AI</span>
            <span v-if="d.hookStyle && d.scriptSource === 'ai'" class="vg-muted mix-draft__style vg-ellipsis" :title="d.hookStyle">{{ d.hookStyle }}</span>
            <span class="vg-toolbar__spacer" />
            <button class="vg-icon-btn vg-icon-btn--sm" type="button" :title="t('production.mix.removeDraft')" @click="removeDraft(d.id)"><X :size="14" /></button>
          </div>
          <div class="mix-draft__strip">
            <figure v-for="(s, i) in d.shots" :key="i" class="mix-shot" :title="s.description">
              <img :src="fileUrl(s.thumbnailPath)" alt="" loading="lazy" />
              <figcaption>
                <span>{{ roleLabel(s.role) }}</span>
                <span class="vg-num">{{ s.durationSec.toFixed(1) }}s</span>
              </figcaption>
              <span v-if="s.origin === 'ai'" class="mix-shot__ai">AI</span>
            </figure>
          </div>
          <div class="vg-field">
            <label :for="`mx-title-${d.id}`">{{ isSilentDraft(d) ? ut('k_aaa5f2e9f006') : t('production.mix.draftTitle') }}</label>
            <input :id="`mx-title-${d.id}`" v-model="d.title" class="vg-input" />
          </div>
          <div v-if="!isSilentDraft(d)" class="vg-field">
            <label :for="`mx-vo-${d.id}`">
              {{ t('production.mix.voiceover') }}
              <small class="vg-muted vg-num">≈ {{ speechSec(d).toFixed(1) }}s</small>
            </label>
            <textarea :id="`mx-vo-${d.id}`" v-model="d.voiceover" class="vg-textarea" rows="3" />
          </div>
          <p v-if="d.warnings.length" class="mix-draft__warn">{{ d.warnings.join('；') }}</p>
        </article>
      </div>
    </section>

    <div class="km-actionbar">
      <span :class="form.productId ? 'km-ok' : 'km-lack'"><CircleCheck v-if="form.productId" :size="15" /><CircleAlert v-else :size="15" /> {{ productName || t('production.mix.validation.product') }}</span>
      <span :class="formulaReady ? 'km-ok' : 'km-lack'"><CircleCheck v-if="formulaReady" :size="15" /><CircleAlert v-else :size="15" /> {{ formulaReady ? ut('k_lay_mix_formula_count', [form.formulaIds.length || 1]) : t('production.mix.validation.formula') }}</span>
      <span :class="poolReady ? 'km-ok' : 'km-lack'"><CircleCheck v-if="poolReady" :size="15" /><CircleAlert v-else :size="15" /> {{ ut(poolReady ? 'k_lay_mix_clips_ok' : 'k_lay_mix_clips_lack') }}</span>
      <div class="km-actionbar__right">
        <span v-if="notice" class="mix__say" :class="`is-${notice.tone}`" role="status" :title="notice.text">{{ notice.text }}</span>
        <span v-else class="vg-muted mix__say">{{ batchProgress || (drafts.length ? '' : ut('k_lay_mix_will_make', [form.count])) }}</span>
        <button
          v-if="batchProducts.length > 1"
          class="vg-btn"
          type="button"
          v-need="['create','spendPoints']"
          data-testid="mix-batch-render"
          :disabled="busy !== ''"
          :title="ut('k_f5d0610ec1ee')"
          @click="renderAllProducts"
        >
          <Loader v-if="busy === 'batch'" :size="16" class="vg-spin" /><Rocket v-else :size="16" />
          {{ ut('k_2d1fddc69c4f', [batchProducts.length, form.count]) }}
        </button>
        <button v-need="['create','spendPoints']" class="vg-btn" :class="{ 'vg-btn--primary': !drafts.length }" type="button" :disabled="busy !== '' || !poolReady" @click="generate">
          <Loader v-if="busy === 'preview'" :size="16" class="vg-spin" /><Sparkles v-else :size="16" />
          {{ busy === 'preview' ? t('production.mix.generating') : drafts.length ? ut('k_lay_mix_regen') : t('production.mix.generate') }}
        </button>
        <button v-if="drafts.length" v-need="['create','spendPoints']" class="vg-btn vg-btn--primary" type="button" :disabled="busy !== ''" @click="renderAll">
          <Loader v-if="busy === 'enqueue'" :size="16" class="vg-spin" /><Rocket v-else :size="16" />
          {{ t('production.mix.renderAll', { count: drafts.length }) }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mix__col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.mix__side { display: flex; flex-direction: column; gap: 14px; }
.mix__mode { display: flex; align-items: center; gap: 12px; min-width: 0; font-size: 13px; }
.mix__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
.mix__wide { grid-column: span 2; }
.mix__pool { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 14px 0 0; padding-top: 12px; border-top: 1px solid var(--km-border); color: var(--km-body); font-size: 13px; }
.mix__outdir .vg-row { flex-wrap: nowrap; }
.mix__outdir .vg-input { flex: 1; min-width: 0; }
.mix__checks { display: flex; flex-direction: column; gap: 10px; padding-top: 14px; border-top: 1px solid var(--km-border); }
.mix__check { gap: 8px; color: var(--km-body); font-size: 13px; cursor: pointer; }
.mix__notice { display: flex; align-items: center; gap: 8px; }
.vg-card .mix__notice { margin-top: 12px; }
.mix__notice span { flex: 1; }
.mix__ref { flex-wrap: nowrap; }
.mix__refname { width: 150px; }
.mix__music { flex-wrap: nowrap; }
.mix__music .vg-btn { flex: 1; }
.mix__all { display: flex; align-items: center; gap: 4px; margin: 12px auto 0; padding: 4px 10px; border: 0; background: none; color: var(--km-muted); font-size: 13px; cursor: pointer; }
.mix__all:hover { color: var(--km-text); }
.mix__say { max-width: 420px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
.mix__say.is-danger { color: var(--km-danger); }
.mix__say.is-accent { color: var(--km-brand-text); }
.mix__draftcard { scroll-margin-top: 16px; }
.mix__locked { opacity: 0.5; pointer-events: none; }
.mix__formulas { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; }
.mix-formula { display: flex; flex-direction: column; gap: 6px; padding: 12px; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); cursor: pointer; outline: none; }
.mix-formula:focus-visible { box-shadow: 0 0 0 2px var(--km-brand); }
.mix-formula.is-active { border-color: var(--km-brand); background: var(--km-selected); }
.mix-formula__head { gap: 6px; flex-wrap: nowrap; }
.mix-formula__head strong { font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mix-formula__check { color: var(--km-brand-text); flex-shrink: 0; }
.mix-formula__desc { margin: 0; font-size: 12px; line-height: 1.5; color: var(--km-muted); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.mix-formula__beats { display: flex; flex-wrap: wrap; gap: 4px; }
.mix-formula__beats .vg-chip { font-size: 12px; }
.mix-formula__beats .is-optional { opacity: 0.6; border-style: dashed; }
.mix__drafts { display: grid; grid-template-columns: repeat(auto-fill, minmax(420px, 1fr)); gap: 12px; margin-top: 12px; }
.mix-draft { display: flex; flex-direction: column; gap: 10px; padding: 12px; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); min-width: 0; }
.mix-draft__head { gap: 6px; flex-wrap: nowrap; }
.mix-draft__style { font-size: 12px; min-width: 0; }
.mix-draft__strip { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 4px; }
.mix-shot { position: relative; margin: 0; flex: 0 0 64px; }
.mix-shot img { width: 64px; height: 114px; object-fit: cover; border-radius: 6px; border: 1px solid var(--km-border); display: block; background: var(--km-raised); }
.mix-shot figcaption { display: flex; flex-direction: column; font-size: 12px; line-height: 1.3; color: var(--km-muted); margin-top: 3px; }
.mix-shot figcaption span:first-child { color: var(--km-body); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mix-shot__ai { position: absolute; top: 4px; left: 4px; padding: 0 4px; border-radius: 4px; font-size: 12px; background: var(--km-canvas); color: var(--km-text); }
.mix-draft__warn { margin: 0; font-size: 12px; color: var(--km-warning); }
@media (max-width: 1100px) {
  .mix__drafts { grid-template-columns: 1fr; }
}
</style>
