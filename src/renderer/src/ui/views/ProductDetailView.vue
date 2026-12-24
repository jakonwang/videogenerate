<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, onMounted, ref, toRaw, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  Boxes,
  ArrowLeft,
  Check,
  Edit3,
  FileText,
  History,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  Loader,
  PlaySquare,
  Plus,
  ScanSearch,
  SearchX,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import { droppedPaths } from '@/lib/droppedFiles'
import ProductSpacePanel from '../components/ai/ProductSpacePanel.vue'
import ProductStyleStats from '../components/product/ProductStyleStats.vue'
import { productCategoryLabel } from '../../../../shared/productCategories'
import { withNewCover, withoutImage } from '../../../../shared/productCover'
import ProductCodeCard from '../components/product/ProductCodeCard.vue'
import ProductBasicsForm from '../components/product/ProductBasicsForm.vue'
import KmFold from '../components/km/KmFold.vue'
import KmMenu from '../components/km/KmMenu.vue'
import KmPageHead from '../components/km/KmPageHead.vue'
import KmTabs, { type KmTab } from '../components/km/KmTabs.vue'
import KmViewSwitch from '../components/km/KmViewSwitch.vue'
import { useAiProducerStore } from '@/stores/aiProducer'
import VideoPreviewModal from '../components/VideoPreviewModal.vue'

type ProductType = string
type GalleryViewMode = 'grid' | 'list'

type ProductImageAsset = {
  id: string
  productId: string
  filePath: string
  fileName: string
  fileSize: number
  width?: number
  height?: number
  thumbnailPath?: string | null
  createdAt: number
  updatedAt: number
  isCover?: boolean
}

type ProductCanonicalDiagnostic = {
  originalPath: string
  sanitizedPath?: string
  status: 'kept' | 'sanitized' | 'failed'
  note?: string
  prompt?: string
  fallbackToOriginal?: boolean
}

type ProductAnalysis = {
  category?: string
  summary?: string
  coreSubject?: string
  connectionStructure?: string
  materialDetails?: string
  wearingPosition?: string
  surfaceDetails?: string
  colorDetails?: string
  geometryDetails?: string
  sizeScale?: string
  matchingRules?: string[]
}

type Product = {
  id: string
  name: string
  type: ProductType
  code?: string
  hotType?: string
  realSizeMm?: number
  images?: ProductImageAsset[]
  coverImagePath?: string
  livePhotoReferenceImagePath?: string
  realPhotoPaths?: string[]
  remark?: string
  analysisBoardPath?: string
  analysisBoardStatus?: 'idle' | 'processing' | 'done' | 'failed'
  analysisBoardPrompt?: string
  analysisBoardDiagnostics?: ProductCanonicalDiagnostic[]
  analysisBoardUpdatedAt?: number
  canonicalSourcePath?: string
  canonicalSourceStatus?: 'idle' | 'processing' | 'done' | 'failed'
  canonicalSourcePrompt?: string
  canonicalSourceDiagnostics?: ProductCanonicalDiagnostic[]
  canonicalSourceUpdatedAt?: number
  productAnalysis?: ProductAnalysis
  assets?: Record<string, Array<{ filePath?: string }>>
  createdAt: number
  updatedAt: number
}

type FeedbackTone = 'info' | 'success' | 'error'

const route = useRoute()
const router = useRouter()
const { t: tr, locale } = useI18n()
const aiProducer = useAiProducerStore()
// 从「没写真实大小」的提醒点过来：直接打开资料页，停在填大小的地方
const fillSize = computed(() => route.query.fill === 'size')
type DetailTab = 'space' | 'profile'
const spaceTab = ref<DetailTab>('space')
const tabItems = computed<KmTab[]>(() => [
  { key: 'space', label: tr('ai.space.tab'), testid: 'product-tab-space' },
  { key: 'profile', label: tr('ai.space.profileTab'), testid: 'product-tab-profile' },
])
/** 每个款只定一次：网址写明了听网址的；没写时，款号或尺寸没填先开资料，填齐了开空间 */
let tabChosenFor = ''
function chooseTab(product: Product) {
  if (tabChosenFor === product.id) return
  tabChosenFor = product.id
  const asked = String(route.query.tab || '')
  if (fillSize.value) spaceTab.value = 'profile'
  else if (asked === 'space' || asked === 'profile') spaceTab.value = asked
  else spaceTab.value = product.code && product.realSizeMm ? 'space' : 'profile'
}

function openAiPack() {
  if (!selected.value) return
  void aiProducer.open({ recipeId: 'product-content-pack', context: { recipePreset: { productId: selected.value.id } } })
}
const list = ref<Product[]>([])
const previewOpen = ref(false)
const previewSrc = ref<string | null>(null)
const previewTitle = ref('')
const editingName = ref(false)
const nameDraft = ref('')
const remarkDraft = ref('')
const savingName = ref(false)
const savingRemark = ref(false)
const uploading = ref(false)
const refreshingAnalysisBoard = ref(false)
const refreshingProductAnalysis = ref(false)
const analysisBoardPollTimer = ref<ReturnType<typeof window.setInterval> | null>(null)
const feedback = ref('')
const feedbackTone = ref<FeedbackTone>('info')
const galleryViewMode = ref<GalleryViewMode>('grid')

const usedTypes = computed(() => list.value.map((item) => item.type))

const productId = computed(() => String(route.params.productId || '').trim())
const selected = computed(() => list.value.find((item) => item.id === productId.value) ?? null)
const selectedImages = computed(() => selected.value?.images ?? [])
const hasImages = computed(() => selectedImages.value.length > 0)
const livePhotoReferenceImagePath = computed(() => String(selected.value?.livePhotoReferenceImagePath || '').trim())
const canonicalSourcePath = computed(() => String(selected.value?.canonicalSourcePath || '').trim())
const analysisBoardPath = computed(() => String(selected.value?.analysisBoardPath || '').trim())
const analysisBoardDiagnostics = computed(() => selected.value?.analysisBoardDiagnostics ?? selected.value?.canonicalSourceDiagnostics ?? [])
const selectedImageCount = computed(() => selectedImages.value.length)
const analysisBoardReady = computed(() => selected.value?.analysisBoardStatus === 'done' || Boolean(analysisBoardPath.value))
const canonicalSourceReady = computed(() => selected.value?.canonicalSourceStatus === 'done' || Boolean(canonicalSourcePath.value))
const canonicalStageStatus = computed<Product['canonicalSourceStatus']>(() => {
  if (canonicalSourcePath.value) return 'done'
  return selected.value?.canonicalSourceStatus ?? 'idle'
})
const analysisBoardStageStatus = computed<Product['analysisBoardStatus']>(() => {
  if (analysisBoardPath.value) return 'done'
  return selected.value?.analysisBoardStatus ?? 'idle'
})
const productAnalysisSnapshot = computed(() => {
  const analysis = selected.value?.productAnalysis
  if (!analysis) return null
  return {
    category: String(analysis.category || '').trim(),
    summary: String(analysis.summary || '').trim(),
    coreSubject: String(analysis.coreSubject || '').trim(),
    connectionStructure: String(analysis.connectionStructure || '').trim(),
    materialDetails: String(analysis.materialDetails || '').trim(),
    wearingPosition: String(analysis.wearingPosition || '').trim(),
    surfaceDetails: String(analysis.surfaceDetails || '').trim(),
    colorDetails: String(analysis.colorDetails || '').trim(),
    geometryDetails: String(analysis.geometryDetails || '').trim(),
    sizeScale: String(analysis.sizeScale || '').trim(),
    matchingRules: Array.isArray(analysis.matchingRules)
      ? analysis.matchingRules.map((item) => String(item || '').trim()).filter(Boolean)
      : [],
  }
})
const productAnalysisSections = computed(() => {
  const analysis = productAnalysisSnapshot.value
  if (!analysis) return []
  return [
    { key: 'coreSubject', title: 'Core Subject', desc: analysis.coreSubject },
    { key: 'connectionStructure', title: 'Connection Structure', desc: analysis.connectionStructure },
    { key: 'materialDetails', title: 'Material Details', desc: analysis.materialDetails },
    { key: 'colorDetails', title: 'Color Details', desc: analysis.colorDetails },
    { key: 'geometryDetails', title: 'Geometry Details', desc: analysis.geometryDetails },
    { key: 'surfaceDetails', title: 'Surface Details', desc: analysis.surfaceDetails },
    { key: 'wearingPosition', title: 'Wearing / Display Position', desc: analysis.wearingPosition },
    { key: 'sizeScale', title: 'Size / Scale', desc: analysis.sizeScale },
  ].filter((item) => item.desc)
})
const productAnalysisPrimarySections = computed(() =>
  productAnalysisSections.value.filter((item) => item.key === 'coreSubject' || item.key === 'geometryDetails'),
)
const productAnalysisSecondarySections = computed(() =>
  productAnalysisSections.value.filter((item) => item.key !== 'coreSubject' && item.key !== 'geometryDetails'),
)
const productFlowActiveStep = computed(() => {
  if (!hasImages.value) return 1
  if (!canonicalSourceReady.value) return 2
  if (!analysisBoardReady.value) return 3
  if (analysisBoardReady.value) return 4
  return 2
})

const pageTitle = computed(() => selected.value?.name || tr('autoUi.k_b4b756c20051'))
const stepItems = computed(() => [
  { number: 1, title: tr('autoUi.k_376da9f72940'), desc: hasImages.value ? tr('autoUi.k_e99b48a29bdf') : tr('autoUi.k_59a9eb4e6574') },
  { number: 2, title: tr('autoUi.k_7cc234042ef7'), desc: canonicalStatusLabel(canonicalStageStatus.value) },
  { number: 3, title: tr('autoUi.k_dce511108f5c'), desc: canonicalStatusLabel(analysisBoardStageStatus.value) },
  { number: 4, title: tr('autoUi.k_2ff97308c65a'), desc: analysisBoardReady.value ? tr('autoUi.k_ec5baa1975a2') : tr('autoUi.k_59a9eb4e6574') },
])
/** 多角度图现在到哪了，写在收起的标题下面 */
const stageText = computed(() => tr('autoUi.k_d64c41f40928', { p0: canonicalStatusValue(analysisBoardStageStatus.value), p1: productAnalysisSnapshot.value ? tr('autoUi.k_79c74f41ca9e') : tr('autoUi.k_aef4104370ae') }))
const working = computed(() => refreshingAnalysisBoard.value || refreshingProductAnalysis.value || analysisBoardStageStatus.value === 'processing')
const actionStatusText = computed(() => {
  if (refreshingAnalysisBoard.value) return tr('autoUi.k_7ac7d958f450')
  if (refreshingProductAnalysis.value) return tr('autoUi.k_169b2ea3be23')
  return tr('autoUi.k_5e6d2d976a9f')
})

function toFileUrl(filePath: string) {
  return `vg://file?path=${encodeURIComponent(filePath)}`
}

function canonicalStatusLabel(status?: Product['canonicalSourceStatus']) {
  if (status === 'done') return tr('autoUi.k_e99b48a29bdf')
  if (status === 'processing') return tr('autoUi.k_fcb979ef0b91')
  if (status === 'failed') return tr('autoUi.k_3e3c8068bb0e')
  return tr('autoUi.k_59a9eb4e6574')
}
function canonicalStatusValue(status?: Product['canonicalSourceStatus']) {
  if (status === 'done') return tr('autoUi.k_e99b48a29bdf')
  if (status === 'processing') return tr('autoUi.k_fcb979ef0b91')
  if (status === 'failed') return tr('autoUi.k_3e3c8068bb0e')
  return tr('autoUi.k_59a9eb4e6574')
}
function canonicalStatusHint(status?: Product['canonicalSourceStatus']) {
  if (status === 'done') return tr('autoUi.k_594fa15cbdaa')
  if (status === 'processing') return tr('autoUi.k_f164b8f467c2')
  if (status === 'failed') return tr('autoUi.k_1d487b742dea')
  return tr('autoUi.k_750ec810852f')
}

function canonicalDiagnosticStatusLabel(status: ProductCanonicalDiagnostic['status']) {
  if (status === 'sanitized') return tr('autoUi.k_0601341b26ac')
  if (status === 'kept') return tr('autoUi.k_ef299d4cdd93')
  return tr('autoUi.k_763284f0fbc6')
}

function productTypeLabel(type: ProductType) {
  return productCategoryLabel(type, locale.value)
}

function shortFileName(filePath?: string) {
  const value = String(filePath || '').trim()
  if (!value) return '-'
  return value.split(/[/\\]/).pop() || value
}

function formatDateTime(ts?: number) {
  if (!ts) return '-'
  try {
    return new Date(ts).toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return '-'
  }
}

const formatShort = (ts?: number) => (ts ? new Date(ts).toLocaleString(locale.value, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '-')

function toPlainProduct(product: Product): Product {
  const raw = toRaw(product) as Product
  return {
    ...raw,
    assets: raw.assets ? Object.fromEntries(Object.entries(raw.assets).map(([key, items]) => [key, [...items]])) : undefined,
    images: (raw.images ?? []).map((item) => ({ ...item })),
    canonicalSourceDiagnostics: (raw.canonicalSourceDiagnostics ?? []).map((item) => ({ ...item })),
  }
}

async function saveProductPatch(patch: Partial<Product>) {
  if (!selected.value) return
  const base = toPlainProduct(selected.value)
  await window.api.products.upsert({
    ...base,
    ...patch,
  })
  await refresh()
}

async function refresh() {
  list.value = (await window.api.products.list()) as Product[]
  if (!selected.value) return
  chooseTab(selected.value)
  nameDraft.value = selected.value.name ?? ''
  remarkDraft.value = selected.value.remark ?? ''
}

function stopCanonicalPolling() {
  if (analysisBoardPollTimer.value) {
    window.clearInterval(analysisBoardPollTimer.value)
    analysisBoardPollTimer.value = null
  }
}

function startCanonicalPolling() {
  stopCanonicalPolling()
  analysisBoardPollTimer.value = window.setInterval(async () => {
    await refresh()
    const status = selected.value?.analysisBoardStatus || selected.value?.canonicalSourceStatus
    if (status !== 'processing') {
      stopCanonicalPolling()
    }
  }, 1200)
}

async function saveProductName() {
  if (!selected.value) return
  const nextName = nameDraft.value.trim()
  if (!nextName) {
    feedbackTone.value = 'error'
    feedback.value = tr('autoUi.k_b19642d6c9dd')
    return
  }
  if (nextName === selected.value.name) {
    editingName.value = false
    return
  }
  savingName.value = true
  feedback.value = ''
  feedbackTone.value = 'info'
  try {
    await saveProductPatch({ name: nextName })
    editingName.value = false
    feedbackTone.value = 'success'
    feedback.value = tr('autoUi.k_2f0a28677465')
  } catch (error: any) {
    feedbackTone.value = 'error'
    feedback.value = String(error?.message ?? error ?? tr('autoUi.k_3f51890ceb7e'))
  } finally {
    savingName.value = false
  }
}

function startEditName() {
  if (!selected.value) return
  nameDraft.value = selected.value.name ?? ''
  editingName.value = true
}

function cancelEditName() {
  nameDraft.value = selected.value?.name ?? ''
  editingName.value = false
}

async function removeProduct() {
  if (!selected.value) return
  await window.api.products.remove(selected.value.id)
  void router.push('/products')
}

const PRODUCT_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif']
async function uploadImages() {
  await importProductImage(async () => {
    const pickFilesOverride = (window as any).__VG_TEST_pickFiles as
      | ((input: { title: string; multiple: boolean; filters: Array<{ name: string; extensions: string[] }> }) => Promise<string[]>)
      | undefined
    const pickFiles = pickFilesOverride ?? window.api.pickFiles
    return (await pickFiles({
      title: tr('autoUi.k_0f6e4fcf79f7'),
      multiple: false,
      filters: [{ name: 'Images', extensions: PRODUCT_IMAGE_EXTENSIONS }],
    })) as string[]
  })
}

const imageDragOver = ref(false)
async function dropProductImage(event: DragEvent) {
  imageDragOver.value = false
  if (uploading.value) return
  await importProductImage(async () => {
    const { paths, rejected } = await droppedPaths(event, PRODUCT_IMAGE_EXTENSIONS)
    if (rejected && !paths.length) throw new Error(ut('k_drop_only_image'))
    return paths
  })
}

/** 商品图只留一张：多给的只用第一张 */
async function importProductImage(getPaths: () => Promise<string[]>) {
  if (!selected.value) return
  feedback.value = ''
  feedbackTone.value = 'info'
  uploading.value = true
  try {
    const paths = await getPaths()
    if (!paths.length) return

    const current = toPlainProduct(selected.value)
    const filePath = paths[0]!
    let fileSize = 0
    let width: number | undefined
    let height: number | undefined
    try {
      const info = await window.api.media.getInfo(filePath)
      fileSize = Number(info.fileSize ?? 0)
      width = typeof info.width === 'number' ? info.width : undefined
      height = typeof info.height === 'number' ? info.height : undefined
    } catch {
      // ignore local probe failure
    }
    const added: ProductImageAsset = {
      id: crypto.randomUUID(),
      productId: current.id,
      filePath,
      fileName: filePath.split(/[/\\]/).pop() ?? filePath,
      fileSize,
      width,
      height,
      thumbnailPath: filePath,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isCover: true,
    }
    await window.api.products.upsert({ ...current, ...withNewCover(current, added) })
    await refresh()
    feedbackTone.value = 'success'
    feedback.value = tr('autoUi.k_ce0fd017d226', { p0: 1 })
  } catch (error: any) {
    feedbackTone.value = 'error'
    feedback.value = String(error?.message ?? error ?? tr('autoUi.k_1d0e79b2f6d0'))
  } finally {
    uploading.value = false
  }
}

const MAX_REAL_PHOTOS = 6
const realPhotos = computed(() => selected.value?.realPhotoPaths ?? [])

async function saveRealPhotos(paths: string[]) {
  if (!selected.value) return
  try {
    await saveProductPatch({ realPhotoPaths: paths })
    await refresh()
  } catch (error: any) {
    feedbackTone.value = 'error'
    feedback.value = String(error?.message ?? error)
  }
}

async function addRealPhotos() {
  const pickFiles = (window as any).__VG_TEST_pickFiles ?? window.api.pickFiles
  const paths = (await pickFiles({
    title: ut('k_real_photo_title'),
    multiple: true,
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
  })) as string[]
  if (paths?.length) await saveRealPhotos([...realPhotos.value, ...paths].slice(0, MAX_REAL_PHOTOS))
}

async function setCover(imageId: string) {
  if (!selected.value) return
  const nextImages = (selected.value.images ?? []).map((item) => ({
    ...item,
    isCover: item.id === imageId,
    updatedAt: Date.now(),
  }))
  const cover = nextImages.find((item) => item.id === imageId)
  try {
    feedback.value = ''
    feedbackTone.value = 'info'
    await saveProductPatch({
      images: nextImages,
      coverImagePath: cover?.filePath,
      livePhotoReferenceImagePath: selected.value.livePhotoReferenceImagePath || cover?.filePath,
    })
    feedbackTone.value = 'success'
    feedback.value = tr('autoUi.k_efcd07809518')
  } catch (error: any) {
    feedbackTone.value = 'error'
    feedback.value = String(error?.message ?? error ?? tr('autoUi.k_9b5c3c8f2f43'))
  }
}

async function removeImage(imageId: string) {
  if (!selected.value) return
  try {
    feedback.value = ''
    feedbackTone.value = 'info'
    await saveProductPatch(withoutImage(toPlainProduct(selected.value), imageId))
    feedbackTone.value = 'success'
    feedback.value = tr('autoUi.k_b5d5bf6cbedf')
  } catch (error: any) {
    feedbackTone.value = 'error'
    feedback.value = String(error?.message ?? error ?? tr('autoUi.k_d04f16a549c8'))
  }
}

const hasCodeStats = Boolean(window.api.productCodes)

async function saveRemark() {
  if (!selected.value) return
  savingRemark.value = true
  feedback.value = ''
  feedbackTone.value = 'info'
  try {
    await saveProductPatch({ remark: remarkDraft.value })
    feedbackTone.value = 'success'
    feedback.value = tr('autoUi.k_856480e2c5e1')
  } catch (error: any) {
    feedbackTone.value = 'error'
    feedback.value = String(error?.message ?? error ?? tr('autoUi.k_5a7a18ede132'))
  } finally {
    savingRemark.value = false
  }
}

async function setLivePhotoReferenceImage(imageId: string) {
  if (!selected.value) return
  const target = (selected.value.images ?? []).find((item) => item.id === imageId)
  if (!target?.filePath) return
  try {
    feedback.value = ''
    feedbackTone.value = 'info'
    await saveProductPatch({
      livePhotoReferenceImagePath: target.filePath,
    })
    feedbackTone.value = 'success'
    feedback.value = tr('autoUi.k_dbd461ea511f')
  } catch (error: any) {
    feedbackTone.value = 'error'
    feedback.value = String(error?.message ?? error ?? tr('autoUi.k_035c205a5a4c'))
  }
}

async function refreshAnalysisBoard() {
  if (!selected.value) return
  feedbackTone.value = 'info'
  feedback.value = tr('autoUi.k_515bf9aa00f7')
  refreshingAnalysisBoard.value = true
  try {
    list.value = list.value.map((item) =>
      item.id === selected.value?.id
        ? {
            ...item,
            analysisBoardStatus: 'processing',
            analysisBoardUpdatedAt: Date.now(),
            canonicalSourceStatus: 'processing',
            canonicalSourceUpdatedAt: Date.now(),
          }
        : item,
    )
    await window.api.products.refreshCanonicalSource({ productId: selected.value.id, force: true })
    startCanonicalPolling()
    await refresh()
    feedbackTone.value = 'success'
    feedback.value = tr('autoUi.k_0690eb48f525')
  } catch (error: any) {
    feedbackTone.value = 'error'
    feedback.value = String(error?.message ?? error ?? tr('autoUi.k_54dd3a1f97df'))
  } finally {
    refreshingAnalysisBoard.value = false
  }
}

async function refreshProductAnalysis() {
  if (!selected.value) return
  feedbackTone.value = 'info'
  feedback.value = tr('autoUi.k_e019fc9d00d7')
  refreshingProductAnalysis.value = true
  try {
    await window.api.products.refreshProductAnalysis({ productId: selected.value.id })
    await refresh()
    feedbackTone.value = 'success'
    feedback.value = tr('autoUi.k_ae9e8db6b394')
  } catch (error: any) {
    feedbackTone.value = 'error'
    feedback.value = String(error?.message ?? error ?? tr('autoUi.k_8689ec87d769'))
  } finally {
    refreshingProductAnalysis.value = false
  }
}

function openPreview(filePath: string, title: string) {
  previewSrc.value = toFileUrl(filePath)
  previewTitle.value = title
  previewOpen.value = true
}

function closePreview() {
  previewOpen.value = false
  previewSrc.value = null
  previewTitle.value = ''
}

// 停在同一个款、只换了标签参数时也要跟着切
watch(() => [route.query.tab, route.query.fill], () => {
  tabChosenFor = ''
  if (selected.value) chooseTab(selected.value)
})

onMounted(refresh)
onMounted(startCanonicalPolling)
watch(productId, () => {
  stopCanonicalPolling()
  void refresh()
  startCanonicalPolling()
})
</script>

<template>
  <div class="vg-scope vg-page pd" data-testid="product-detail-page">
    <template v-if="selected">
      <KmPageHead back :icon="Boxes" title="" @back="router.push('/products')">
        <template #title>
          <div v-if="editingName" class="pd-title__edit">
            <input
              v-model="nameDraft"
              class="vg-input"
              data-testid="product-name-input"
              type="text"
              maxlength="80"
              @keydown.enter.prevent="saveProductName"
              @keydown.esc.prevent="cancelEditName"
            />
            <button class="vg-btn vg-btn--sm" :disabled="savingName" data-testid="product-name-save-button" type="button" @click="saveProductName">
              {{ savingName ? tr('autoUi.k_d70d425039f2') : tr('autoUi.k_fadf24dbc5a9') }}
            </button>
            <button class="vg-btn vg-btn--sm" type="button" @click="cancelEditName">{{ tr('autoUi.k_4d0b4688c787') }}</button>
          </div>
          <template v-else>
            <span data-testid="product-detail-name">{{ pageTitle }}</span>
            <button :title="tr('uiHint.edit')" :aria-label="tr('uiHint.edit')" class="vg-icon-btn vg-icon-btn--sm" data-testid="product-name-edit-button" type="button" @click="startEditName"><Edit3 :size="14" /></button>
          </template>
        </template>
        <template #desc>{{ ut('k_lay_goods_detail_desc', [productTypeLabel(selected.type), selectedImageCount, formatShort(selected.updatedAt), selected.id.slice(0, 8)]) }}</template>
        <button class="vg-btn" :disabled="uploading" data-testid="product-upload-button" type="button" @click="uploadImages">
          <Upload :size="15" /> {{ uploading ? tr('autoUi.k_ba72be007133') : tr('autoUi.k_59b308c817cd') }}
        </button>
        <KmMenu testid="product-detail-more">
          <button :disabled="refreshingAnalysisBoard || !hasImages" data-testid="product-refresh-canonical-button" type="button" @click="refreshAnalysisBoard"><Sparkles :size="14" /> {{ tr('autoUi.k_27a715d5991e') }}</button>
          <button class="danger" data-testid="product-delete-button" type="button" @click="removeProduct"><Trash2 :size="14" /> {{ tr('autoUi.k_1c4e19354208') }}</button>
        </KmMenu>
        <button class="vg-btn vg-btn--primary" data-testid="product-ai-make-button" type="button" @click="openAiPack">
          <Wand2 :size="15" /> {{ tr('ai.space.makeShort') }}
        </button>
      </KmPageHead>

      <KmTabs v-model="spaceTab" :items="tabItems" />

      <div v-if="working" class="vg-notice"><Loader :size="16" class="vg-spin" /><span>{{ actionStatusText }}</span></div>
      <div v-else-if="feedback" class="vg-notice" :class="feedbackTone === 'error' ? 'vg-notice--danger' : 'vg-notice--accent'" data-testid="product-detail-feedback"><span>{{ feedback }}</span></div>

      <ProductStyleStats v-if="spaceTab === 'space' && selected.code && hasCodeStats" :code="selected.code" />
      <ProductSpacePanel v-if="spaceTab === 'space'" :product-id="selected.id" :product-name="selected.name" />

      <div v-show="spaceTab === 'profile'" class="pd-profile">
        <ProductBasicsForm :product="selected" :used-types="usedTypes" :save="saveProductPatch" :focus-size="fillSize" />

        <div class="pd-grid">
          <article class="vg-card">
            <div class="vg-card__head">
              <span class="vg-card__title">{{ ut('k_lay_goods_images') }} <span class="vg-count">{{ selectedImageCount }}</span></span>
              <KmViewSwitch v-model="galleryViewMode" />
            </div>

            <div v-if="selectedImages.length" class="pd-images" :class="{ 'is-list': galleryViewMode === 'list' }" data-testid="product-images-grid">
              <article v-for="image in selectedImages" :key="image.id" class="pd-image" :data-testid="`product-image-card-${image.id}`">
                <button class="pd-image__media" type="button" @click="openPreview(image.filePath, image.fileName)">
                  <img :src="thumbnailUrl(image.filePath, 320)" alt="" loading="lazy" decoding="async" />
                </button>
                <div class="pd-image__foot">
                  <span v-if="image.isCover" class="km-tag success">{{ tr('autoUi.k_b8bb31e17014') }}</span>
                  <span v-if="livePhotoReferenceImagePath === image.filePath" class="km-tag neutral" :title="tr('autoUi.k_43e228224b35')">{{ ut('k_7a36e3422a72') }}</span>
                  <button v-if="!image.isCover && livePhotoReferenceImagePath !== image.filePath" class="vg-link" :data-testid="`product-set-cover-${image.id}`" type="button" @click="setCover(image.id)">{{ tr('autoUi.k_b7607a6106bb') }}</button>
                  <KmMenu class="pd-image__more" sm :testid="`product-image-menu-${image.id}`">
                    <button v-if="!image.isCover && livePhotoReferenceImagePath === image.filePath" :data-testid="`product-set-cover-${image.id}`" type="button" @click="setCover(image.id)"><ImageIcon :size="14" /> {{ tr('autoUi.k_b7607a6106bb') }}</button>
                    <button v-if="livePhotoReferenceImagePath !== image.filePath" :data-testid="`product-set-live-photo-ref-${image.id}`" type="button" @click="setLivePhotoReferenceImage(image.id)"><PlaySquare :size="14" /> {{ tr('autoUi.k_5ea5cbe5b672') }}</button>
                    <button class="danger" :data-testid="`product-delete-image-${image.id}`" type="button" @click="removeImage(image.id)"><Trash2 :size="14" /> {{ tr('autoUi.k_3755f56f2f83') }}</button>
                  </KmMenu>
                </div>
              </article>
              <button
                class="pd-upload"
                :class="{ 'is-over': imageDragOver }"
                data-testid="product-image-drop"
                type="button"
                @click="uploadImages"
                @dragover.prevent="imageDragOver = true"
                @dragleave="imageDragOver = false"
                @drop.prevent="dropProductImage"
              >
                <Plus :size="22" />
                <strong>{{ tr('autoUi.k_59b308c817cd') }}</strong>
                <span>{{ ut('k_lay_goods_drop_here') }}</span>
              </button>
            </div>

            <div v-else class="vg-empty" data-testid="product-images-empty">
              <span class="vg-empty__icon"><ImageIcon :size="24" /></span>
              <h3>{{ tr('autoUi.k_3ac724a49cd2') }}</h3>
              <p>{{ tr('autoUi.k_dfebb5a654b9') }}</p>
              <button class="vg-btn" type="button" @click="uploadImages"><Plus :size="15" /> {{ tr('autoUi.k_59b308c817cd') }}</button>
            </div>
          </article>

          <div class="pd-side">
            <ProductCodeCard :code="selected.code" />
            <article class="vg-card pd-remark">
              <div class="vg-card__head">
                <span class="vg-card__title">{{ tr('autoUi.k_5b4af310d47c') }}</span>
                <button class="vg-btn vg-btn--sm" :disabled="savingRemark" data-testid="product-remark-save-button" type="button" @click="saveRemark">{{ savingRemark ? tr('autoUi.k_d70d425039f2') : tr('autoUi.k_606e82096d63') }}</button>
              </div>
              <textarea v-model="remarkDraft" class="vg-textarea" rows="4" :placeholder="tr('autoUi.k_4f0c7877ed93')" :aria-label="tr('autoUi.k_5b4af310d47c')" data-testid="product-remark-input"></textarea>
            </article>
          </div>
        </div>

        <article class="vg-card" data-testid="product-real-photos">
          <div class="vg-card__head pd-real__head">
            <span class="vg-card__title">{{ ut('k_real_photo_title') }} <span class="vg-count">{{ realPhotos.length }}</span></span>
            <span class="pd-real__hint">{{ ut('k_real_photo_hint') }}</span>
          </div>
          <div class="pd-images pd-images--real">
            <article v-for="(path, index) in realPhotos" :key="path" class="pd-image">
              <button class="pd-image__media" type="button" @click="openPreview(path, ut('k_real_photo_title'))">
                <img :src="thumbnailUrl(path, 320)" alt="" loading="lazy" decoding="async" />
              </button>
              <div class="pd-image__foot pd-image__foot--end">
                <button class="vg-icon-btn vg-icon-btn--sm vg-icon-btn--danger" type="button" :title="ut('k_real_photo_remove')" :aria-label="ut('k_real_photo_remove')" @click="saveRealPhotos(realPhotos.filter((_, i) => i !== index))"><Trash2 :size="14" /></button>
              </div>
            </article>
            <button v-if="realPhotos.length < MAX_REAL_PHOTOS" class="pd-upload" type="button" data-testid="product-add-real-photo" @click="addRealPhotos">
              <Plus :size="22" />
              <strong>{{ ut('k_real_photo_add') }}</strong>
              <span>{{ ut('k_real_photo_add_hint') }}</span>
            </button>
          </div>
        </article>

        <KmFold :title="tr('autoUi.k_ff7656c30444')" :desc="stageText" :icon="LayoutGrid" :open="analysisBoardStageStatus === 'failed'" data-testid="product-canonical-source-panel">
          <template #actions>
            <button class="vg-btn vg-btn--sm pd-fold__btn" :disabled="refreshingAnalysisBoard || refreshingProductAnalysis || !hasImages" type="button" @click="refreshAnalysisBoard">{{ refreshingAnalysisBoard ? tr('autoUi.k_d4f52968578a') : tr('autoUi.k_dabe751bf59b') }}</button>
          </template>
          <div class="vg-stack">
            <ol class="pd-flow">
              <li
                v-for="step in stepItems"
                :key="step.number"
                class="pd-flow__step"
                :class="{ 'is-done': step.number < productFlowActiveStep, 'is-active': step.number === productFlowActiveStep }"
              >
                <span class="pd-flow__num"><Check v-if="step.number < productFlowActiveStep" :size="13" /><template v-else>{{ step.number }}</template></span>
                <span class="pd-flow__copy"><strong>{{ step.title }}</strong><small>{{ step.desc }}</small></span>
              </li>
            </ol>
            <div v-if="analysisBoardPath" class="pd-board">
              <button class="pd-board__media" data-testid="product-canonical-preview" type="button" @click="openPreview(analysisBoardPath, tr('autoUi.k_ff7656c30444'))">
                <img :src="thumbnailUrl(analysisBoardPath, 640)" alt="Product Analysis Board" decoding="async" />
              </button>
              <div class="vg-stack pd-board__body">
                <dl class="vg-kv">
                  <dt>{{ tr('autoUi.k_9190b6bf7713') }}</dt><dd>{{ shortFileName(analysisBoardPath) }}</dd>
                  <dt>{{ tr('autoUi.k_2213d2e64aff') }}</dt><dd class="vg-num">{{ formatDateTime(selected.analysisBoardUpdatedAt || selected.canonicalSourceUpdatedAt) }}</dd>
                </dl>
                <button class="vg-btn vg-btn--soft vg-btn--sm" type="button" @click="openPreview(analysisBoardPath, tr('autoUi.k_ff7656c30444'))">{{ tr('autoUi.k_552647d32c4b') }}</button>
              </div>
            </div>
            <div v-else class="vg-notice" :class="{ 'vg-notice--danger': analysisBoardStageStatus === 'failed' }">
              <Info :size="16" />
              <span><b>{{ canonicalStatusValue(analysisBoardStageStatus) }}</b><br />{{ analysisBoardStageStatus === 'failed' ? tr('autoUi.k_c90e34c224cb') : canonicalStatusHint(analysisBoardStageStatus) }}</span>
            </div>
            <div v-if="analysisBoardDiagnostics.length" class="vg-stack pd-diag">
              <div v-for="(item, index) in analysisBoardDiagnostics" :key="`${item.originalPath}-${index}`" class="vg-card vg-card--soft pd-diag__item">
                <dl class="vg-kv">
                  <dt>{{ tr('autoUi.k_8542beb99054') }}</dt><dd>{{ canonicalDiagnosticStatusLabel(item.status) }}</dd>
                  <dt>{{ tr('autoUi.k_cd0f3ad8ddd8') }}</dt><dd>{{ shortFileName(item.originalPath) }}</dd>
                  <template v-if="item.sanitizedPath"><dt>{{ tr('autoUi.k_ded698ae1e7e') }}</dt><dd>{{ shortFileName(item.sanitizedPath) }}</dd></template>
                </dl>
                <p v-if="item.note" class="vg-muted pd-diag__note">{{ item.note }}</p>
              </div>
            </div>
          </div>
        </KmFold>

        <KmFold :title="tr('autoUi.k_a63100cd721e')" :desc="productAnalysisSections.length ? tr('autoUi.k_deb4673d0f5d') : tr('autoUi.k_aba8f1ef66ed')" :icon="ScanSearch" data-testid="product-analysis-panel">
          <template #actions>
            <button class="vg-btn vg-btn--sm pd-fold__btn" :disabled="refreshingProductAnalysis || refreshingAnalysisBoard || !hasImages" type="button" @click="refreshProductAnalysis">{{ refreshingProductAnalysis ? tr('autoUi.k_e75aa98ee967') : tr('autoUi.k_bf0d744b504c') }}</button>
          </template>
          <div v-if="productAnalysisSnapshot" class="vg-stack pd-analysis">
            <div class="pd-analysis__summary">
              <p v-if="productAnalysisSnapshot.summary">{{ productAnalysisSnapshot.summary }}</p>
              <div class="vg-row">
                <span class="vg-chip">Category · {{ productAnalysisSnapshot.category || tr('autoUi.k_face982a4aae') }}</span>
                <span v-for="rule in productAnalysisSnapshot.matchingRules" :key="rule" class="vg-pill vg-pill--accent">{{ rule }}</span>
              </div>
            </div>
            <div v-if="productAnalysisPrimarySections.length" class="pd-analysis__grid pd-analysis__grid--hero">
              <div v-for="item in productAnalysisPrimarySections" :key="item.key" class="pd-analysis__item is-hero">
                <span>{{ item.title }}</span>
                <p>{{ item.desc }}</p>
              </div>
            </div>
            <div class="pd-analysis__grid">
              <div v-for="item in productAnalysisSecondarySections" :key="item.key" class="pd-analysis__item">
                <span>{{ item.title }}</span>
                <p>{{ item.desc }}</p>
              </div>
            </div>
          </div>
          <div v-else class="vg-notice">
            <Info :size="16" />
            <span><b>{{ tr('autoUi.k_233a0e76b7b5') }}</b><br />{{ tr('autoUi.k_9f3fe6cd1003') }}</span>
          </div>
        </KmFold>

        <KmFold :title="ut('k_lay_goods_rules')" :icon="History">
          <div class="vg-stack">
            <div class="vg-notice">
              <FileText :size="15" />
              <span><b>{{ tr('autoUi.k_84bd36a8dda3') }} · {{ tr('autoUi.k_5404b48fd379') }}</b><br />{{ tr('autoUi.k_df5b3cd5d128') }}</span>
            </div>
            <ol class="pd-log">
              <li class="is-green">
                <time>{{ formatDateTime(selected.updatedAt) }}</time>
                <p>{{ tr('autoUi.k_4146b80a32a5') }} {{ selectedImageCount }} {{ tr('autoUi.k_2d45b5becee8') }}</p>
              </li>
              <li class="is-amber">
                <time>{{ formatDateTime(selected.analysisBoardUpdatedAt || selected.canonicalSourceUpdatedAt || selected.createdAt) }}</time>
                <p>{{ tr('autoUi.k_adc25bacb2c8') }}{{ canonicalStatusValue(selected.analysisBoardStatus || selected.canonicalSourceStatus) }}。</p>
              </li>
              <li class="is-blue">
                <time>{{ formatDateTime(selected.createdAt) }}</time>
                <p>{{ tr('autoUi.k_003e7f8e23fa') }}</p>
              </li>
              <li class="is-gray">
                <time>{{ formatDateTime(selected.createdAt) }}</time>
                <p>{{ tr('autoUi.k_f7f2bec5ecdb') }}</p>
              </li>
            </ol>
          </div>
        </KmFold>
      </div>
    </template>

    <section v-else class="vg-card">
      <div class="vg-empty">
        <span class="vg-empty__icon"><SearchX :size="24" /></span>
        <p>{{ tr('autoUi.k_c2dcc0b6ff43') }}</p>
        <button class="vg-btn" type="button" @click="router.push('/products')"><ArrowLeft :size="15" /> {{ tr('autoUi.k_cac1a287bf6d') }}</button>
      </div>
    </section>
  </div>

  <VideoPreviewModal :open="previewOpen" :src="previewSrc" :title="previewTitle" media-type="image" @close="closePreview" />
</template>

<style scoped>
.pd-profile { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.pd-title__edit { display: inline-flex; align-items: center; gap: 8px; }
.pd-title__edit .vg-input { width: min(360px, 40vw); }

.pd-grid { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); gap: 14px; }
.pd-side { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.pd-remark { display: flex; flex: 1; flex-direction: column; }
.pd-remark .vg-textarea { flex: 1; min-height: 96px; }

.pd-images { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 12px; }
.pd-images--real { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
.pd-image { display: flex; flex-direction: column; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-panel); }
.pd-image:hover { border-color: var(--km-control); }
.pd-image__media { aspect-ratio: 6 / 5; padding: 0; border: 0; border-radius: calc(var(--km-radius-md) - 1px) calc(var(--km-radius-md) - 1px) 0 0; background: var(--km-raised); cursor: zoom-in; overflow: hidden; }
.pd-image__media img { width: 100%; height: 100%; object-fit: cover; display: block; }
.pd-image__foot { display: flex; align-items: center; gap: 6px; min-height: 36px; padding: 2px 4px 2px 10px; font-size: 12px; }
.pd-image__foot--end { justify-content: flex-end; }
.pd-image__more { margin-left: auto; }
.pd-image__more :deep(.km-icon-btn) { border-color: transparent; background: transparent; }
.pd-real__head { justify-content: flex-start; }
.pd-real__hint { min-width: 0; font-size: 12px; color: var(--km-muted); }
.pd-fold__btn { margin-right: 14px; }
.pd-upload { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; min-height: 150px; padding: 12px; border: 1px dashed var(--km-control); border-radius: var(--km-radius-md); background: transparent; color: var(--km-muted); cursor: pointer; }
.pd-upload:hover, .pd-upload.is-over { border-color: var(--km-brand); color: var(--km-brand-text); }
.pd-upload strong { font-size: 13px; font-weight: 600; color: var(--km-text); }
.pd-upload span { font-size: 12px; }
.pd-images.is-list { grid-template-columns: 1fr; }
.pd-images.is-list .pd-image { flex-direction: row; align-items: center; }
.pd-images.is-list .pd-image__media { width: 72px; border-radius: calc(var(--km-radius-md) - 1px) 0 0 calc(var(--km-radius-md) - 1px); flex-shrink: 0; }
.pd-images.is-list .pd-image__foot { flex: 1; }
.pd-images.is-list .pd-upload { min-height: 64px; flex-direction: row; }

/* Flow steps */
.pd-flow { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; counter-reset: none; }
.pd-flow__step { position: relative; display: flex; gap: 10px; padding: 10px; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-raised); }
.pd-flow__step.is-active { border-color: var(--km-brand); background: var(--km-selected); }
.pd-flow__num { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 50%; flex-shrink: 0; background: var(--km-panel); border: 1px solid var(--km-control); color: var(--km-muted); font-size: 12px; font-weight: 700; }
.pd-flow__step.is-done .pd-flow__num { background: var(--km-selected); border-color: var(--km-control); color: var(--km-brand-text); }
.pd-flow__step.is-active .pd-flow__num { background: var(--km-brand); border-color: var(--km-brand); color: var(--km-ink); }
.pd-flow__copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.pd-flow__copy strong { font-size: 12px; font-weight: 700; }
.pd-flow__copy small { font-size: 12px; color: var(--km-muted); line-height: 1.4; }

/* Analysis board */
.pd-board { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); gap: 14px; align-items: start; }
.pd-board__media { padding: 0; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-raised); overflow: hidden; cursor: zoom-in; }
.pd-board__media img { width: 100%; display: block; }
.pd-board__body { gap: 10px; }
.pd-board__body .vg-kv { font-size: 12px; }
.pd-board__body .vg-btn { align-self: flex-start; }
.pd-diag { margin-top: 12px; gap: 8px; }
.pd-diag__item { padding: 10px 12px; }
.pd-diag__item .vg-kv { font-size: 12px; }
.pd-diag__note { margin-top: 6px; font-size: 12px; }

/* Product analysis */
.pd-analysis { gap: 10px; }
.pd-analysis__summary p { font-size: 13px; line-height: 1.6; color: var(--km-muted); margin-bottom: 8px; }
.pd-analysis__grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.pd-analysis__item { padding: 10px 12px; border-radius: var(--km-radius-md); background: var(--km-raised); border: 1px solid var(--km-border); min-width: 0; }
.pd-analysis__item.is-hero { border-color: var(--km-control); background: var(--km-selected); }
.pd-analysis__item span { font-size: 12px; font-weight: 700; color: var(--km-muted); }
.pd-analysis__item.is-hero span { color: var(--km-brand-text); }
.pd-analysis__item p { margin-top: 3px; font-size: 12px; line-height: 1.55; color: var(--km-text); overflow-wrap: anywhere; }

/* Log timeline */
.pd-log { position: relative; margin: 0; padding: 0 0 0 18px; list-style: none; display: flex; flex-direction: column; gap: 12px; }
.pd-log::before { content: ''; position: absolute; left: 4px; top: 6px; bottom: 6px; width: 1px; background: var(--km-line); }
.pd-log li { position: relative; display: flex; flex-direction: column; gap: 2px; }
.pd-log li::before { content: ''; position: absolute; left: -18px; top: 4px; width: 9px; height: 9px; border-radius: 50%; background: var(--km-muted); box-shadow: 0 0 0 3px var(--km-panel); }
.pd-log li.is-green::before { background: var(--km-success); }
.pd-log li.is-amber::before { background: var(--km-warning); }
.pd-log li.is-blue::before { background: var(--km-info); }
.pd-log time { font-size: 12px; color: var(--km-muted); font-variant-numeric: tabular-nums; }
.pd-log p { font-size: 12px; color: var(--km-text); line-height: 1.5; }

@media (max-width: 1360px) {
  .pd-grid { grid-template-columns: minmax(0, 1fr); }
}
</style>
