<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { LIVE_PHOTO_SHOT_KEYS, resolveShotGroupKind } from '../../../../shared/livePhotoShots'
import { estimateLivePhotoImages, livePhotoBatchEnd, LIVE_PHOTO_BATCH_SIZE, LIVE_PHOTO_IMAGE_CONFIRM } from '../../../../shared/livePhotoBatch'
import { askConfirm, notify } from '@/lib/askUser'
import SubtitleStudioDialog, { type SubtitleDialogSubmit } from '@/ui/components/subtitle/SubtitleStudioDialog.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useFullRowPaging } from '@/lib/fullRowPage'
import { useRoute, useRouter } from 'vue-router'
import { useCloudAuthStore } from '@/stores/cloudAuth'
import { useI18n } from 'vue-i18n'
import BatchDeleteDialog from '../components/BatchDeleteDialog.vue'
import MaterialPickerDialog, { type MaterialPickerItem } from '../components/MaterialPickerDialog.vue'
import ProductSelectDialog from '../components/ProductSelectDialog.vue'
import StyleReferenceCard, { type StyleReference } from '../components/StyleReferenceCard.vue'
import UiModelSelect, { type UiModelSelectGroup } from '../components/UiModelSelect.vue'
import RuntimeLogDialog from '../components/RuntimeLogDialog.vue'
import LivePhotoTaskCard, { type LivePhotoCardAction, type LivePhotoCardCaps } from './live-photo/LivePhotoTaskCard.vue'
import LivePhotoTaskDetail from './live-photo/LivePhotoTaskDetail.vue'
import ProductPlacementDialog from './live-photo/ProductPlacementDialog.vue'
import HitVideoForm from './live-photo/HitVideoForm.vue'
import StillPickDialog from './live-photo/StillPickDialog.vue'
import RegenerateVideoDialog, { type RegenerateVideoChoice } from './live-photo/RegenerateVideoDialog.vue'
import ChPager from './creator-hub/ChPager.vue'
// The page brings its own stylesheets so the web version (which reuses this page) gets them too.
import type { LivePhotoItem, LivePhotoQualityReport } from './live-photo/types'
import '@/design-system/live-photo.css'
import '@/design-system/live-photo-page.css'
import { webApiClient } from '@/lib/webApiClient'
import { openAssetLibraryPicker } from '@/lib/assetLibraryPicker'
import {
  AlertTriangle,
  Captions,
  CheckCircle2,
  ChevronDown,
  Clock3,
  FileImage,
  Film,
  FolderOpen,
  Grid2x2,
  ImagePlus,
  LayoutGrid,
  List,
  LoaderCircle,
  Logs,
  MoreHorizontal,
  PanelBottomOpen,
  PanelTopOpen,
  Package,
  Pause,
  Play,
  RefreshCcw,
  ScanLine,
  Scissors,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-vue-next'
import { LivePhotoVideoModelOption, VIDEO_MODEL_STORAGE_KEY, readSavedVideoChoice, videoZoomOptions, Product, ProductImageMaterialOption, readPlacementMode, PLACEMENT_MODE_STORAGE_KEY, readSwapProduct, SWAP_PRODUCT_STORAGE_KEY, LivePhotoPromptVersion, SubtitlePresetId, SubtitleCaptionStyle, defaultSubtitleCaptionStyle, LivePhotoSettings, fileNameOf, livePhotoDisplayVideoPath, itemHasAppliedSubtitle, previewSrc, livePhotoThumbnailPath, itemHasSubtitle, canCorrectReplacementRegion, canRetryImageOnce, canContinueWithVideo, showPath, openPath, sanitizeVisibleText, LIBRARY_REFRESH_DEDUP_WINDOW_MS, loadWithTimeout, dedupePaths, splitExistingReferencePaths, clampRegionValue, LIBRARY_REFRESH_INTERVAL_MS, livePhotoProductBlockedReason, replacementRegionCorners, formatTime, isPoseRedrawnProductType } from './LivePhotoGeneratorView.helpers'

const router = useRouter()
const route = useRoute()
const cloudAuth = useCloudAuthStore()
void cloudAuth.ensureLoaded()
/** 电脑端本地模式（没登录）：后台配置的模型要登录后才会下发 */
const cloudSignedOut = computed(() => cloudAuth.status?.loggedIn === false)
const { t, locale } = useI18n()

const uiText = computed(() => ({
  workspaceTitle: ut('k_7a36e3422a72'),
  workspaceHint: t('livePhoto.workspace.hint'),
  heroTitle: t('livePhoto.hero.title'),
  heroDesc: t('livePhoto.hero.desc'),
  completed: t('livePhoto.hero.completed'),
  tabReference: t('livePhoto.tabs.reference'),
  tabLibrary: t('livePhoto.tabs.library'),
  referenceTitle: t('livePhoto.reference.title'),
  referenceNote: t('livePhoto.workspace.referenceNote'),
  referenceImage: t('livePhoto.reference.referenceImage'),
  referenceUploadTitle: t('livePhoto.workspace.referenceUploadTitle'),
  referenceUploadDesc: t('livePhoto.workspace.referenceUploadDesc'),
  materialLibrarySelect: t('livePhoto.workspace.materialLibrarySelect'),
  materialLibraryDesc: t('livePhoto.workspace.materialLibraryDesc'),
  materialLibraryClose: t('common.close'),
  materialLibraryEmpty: t('livePhoto.workspace.materialLibraryEmpty'),
  materialLibrarySelected: t('livePhoto.workspace.selected'),
  materialLibraryAddSelected: t('livePhoto.workspace.materialLibraryAddSelected'),
  materialLibrarySelectAll: t('livePhoto.workspace.selectAll'),
  materialLibraryClear: t('livePhoto.workspace.clear'),
  previousPage: t('livePhoto.workspace.previousPage'),
  nextPage: t('livePhoto.workspace.nextPage'),
  perPage: t('livePhoto.workspace.perPage'),
  referenceQueuedSuffix: t('livePhoto.workspace.referenceQueuedSuffix'),
  pendingTasks: t('livePhoto.workspace.pendingTasks'),
  missingImage: t('livePhoto.workspace.missingImage'),
  product: t('livePhoto.reference.product'),
  delete: t('common.remove'),
  createTaskPrefix: t('livePhoto.workspace.createTaskPrefix'),
  referenceSafe: t('livePhoto.workspace.referenceSafe'),
  rulesTitle: t('livePhoto.rules.title'),
  rulesVersion: t('livePhoto.rules.version'),
  ruleIdentity: t('livePhoto.rules.items.identity'),
  ruleReplace: t('livePhoto.rules.items.replaceOnly'),
  ruleMotion: t('livePhoto.rules.items.motion'),
  rulePackage: t('livePhoto.rules.items.package'),
  outputTitle: t('livePhoto.workspace.outputTitle'),
  outputDesc: t('livePhoto.workspace.outputDesc'),
  settingsTitle: t('livePhoto.workspace.settingsTitle'),
  standardPackage: t('livePhoto.workspace.standardPackage'),
  recommended: t('livePhoto.workspace.recommended'),
  standardPackageDesc: t('livePhoto.workspace.standardPackageDesc'),
  resolution: t('livePhoto.workspace.resolution'),
  frameRate: t('livePhoto.workspace.frameRate'),
  quality: t('livePhoto.workspace.quality'),
  libraryTitle: t('livePhoto.library.title'),
  itemUnit: t('livePhoto.workspace.itemUnit'),
  filter: t('livePhoto.workspace.filter'),
  exportSelectedPrefix: t('livePhoto.actions.exportSelected'),
  packagingMetadata: t('livePhoto.library.packagingMetadata'),
  preview: t('livePhoto.library.preview'),
  metadata: t('livePhoto.library.metadata'),
  reveal: t('livePhoto.library.reveal'),
  regenerate: t('livePhoto.library.regenerate'),
  referenceCreatedPrefix: t('livePhoto.workspace.referenceCreatedPrefix'),
  referenceCreatedSuffix: t('livePhoto.workspace.referenceCreatedSuffix'),
  runtimeLogTitlePrefix: t('livePhoto.workspace.runtimeLogTitle'),
}))

/** Short labels for the reference-source buttons (previously hard-coded Chinese). */
const lpText = computed(() => {
  if (locale.value === 'zh-CN') return { localPick: '继续添加', assetLibrary: '从素材库选择' }
  if (locale.value === 'vi-VN') return { localPick: 'Tải ảnh lên', assetLibrary: 'Từ thư viện' }
  return { localPick: 'Upload images', assetLibrary: 'From asset library' }
})

const loading = ref(false)
const creatingReference = ref(false)
const videoModels = ref<LivePhotoVideoModelOption[]>([])
const selectedVideoModelId = ref('')
const selectedVideoDurationSec = ref(0)
const selectedVideoResolution = ref('')
const selectedVideoZoomPercent = ref<number>(20)
/** 出视频前把画面拉近到首饰：默认开 */
const selectedVideoCloseUp = ref(true)
/** 当前启用的视频提示词是不是「首饰真人实拍感」：是就提示推荐的模型和尾帧 */
const realLifeVideoPromptActive = ref(false)
const realLifeSettingsHint = computed(() =>
  realLifeVideoPromptActive.value && Boolean(selectedVideoModel.value) && (!/minimax-h3/.test(selectedVideoModel.value?.id ?? '') || (selectedVideoModel.value?.lastFrame && selectedVideoZoomPercent.value !== 0)),
)
const selectedVideoModel = computed(() => videoModels.value.find((item) => item.id === selectedVideoModelId.value))

function saveVideoChoice() {
  try {
    localStorage.setItem(
      VIDEO_MODEL_STORAGE_KEY,
      JSON.stringify({ id: selectedVideoModelId.value, duration: selectedVideoDurationSec.value, resolution: selectedVideoResolution.value, zoom: selectedVideoZoomPercent.value, closeUp: selectedVideoCloseUp.value }),
    )
  } catch {
    // 本机记不住上次的选择也不影响生成
  }
}

async function loadVideoModels() {
  try {
    const result = await window.api.livePhoto.listVideoModels()
    videoModels.value = Array.isArray(result?.models) ? result.models : []
    const saved = readSavedVideoChoice()
    const pick = videoModels.value.find((item) => item.id === saved.id) ?? videoModels.value.find((item) => item.id === result?.defaultModelId)
    selectedVideoModelId.value = pick?.id ?? ''
    const sameModel = Boolean(pick && saved.id === pick.id)
    selectedVideoDurationSec.value = pick && sameModel && pick.durations.includes(Number(saved.duration)) ? Number(saved.duration) : pick?.defaultDuration ?? 0
    selectedVideoResolution.value = pick && sameModel && pick.resolutions.includes(String(saved.resolution)) ? String(saved.resolution) : pick?.defaultResolution ?? ''
    selectedVideoZoomPercent.value = (videoZoomOptions as readonly number[]).includes(Number(saved.zoom)) ? Number(saved.zoom) : 20
    selectedVideoCloseUp.value = saved.closeUp !== false
  } catch {
    videoModels.value = []
  }
}

function reloadVideoModelsIfEmpty() {
  if (!videoModels.value.length) void loadVideoModels()
}

// 登录状态变了（登录 / 退出）就重新取模型清单
watch(() => cloudAuth.status?.loggedIn, (now, before) => {
  if (before !== undefined && now !== before) void loadVideoModels()
})

/** 模型按平台分组给选择器；右侧小字是时长 */
const videoModelGroups = computed<UiModelSelectGroup[]>(() => {
  const groups = new Map<string, UiModelSelectGroup>()
  for (const model of videoModels.value) {
    const group = groups.get(model.platform) ?? { key: model.platform, title: model.platformLabel, items: [] }
    const d = model.durations
    const meta = d.length === 1 ? `${d[0]} 秒` : `${d[0]}–${d[d.length - 1]} 秒`
    group.items.push({ value: model.id, label: model.label, meta })
    groups.set(model.platform, group)
  }
  return [...groups.values()]
})
const videoDurationItems = computed(() => (selectedVideoModel.value?.durations ?? []).map((sec) => ({ value: String(sec), label: ut('k_186d77cad7f8', [sec]) })))
const videoResolutionItems = computed(() => (selectedVideoModel.value?.resolutions ?? []).map((res) => ({ value: res, label: res === 'lite' ? ut('k_68e09f351144') : res })))
const videoDurationValue = computed({
  get: () => String(selectedVideoDurationSec.value || ''),
  set: (value: string) => {
    selectedVideoDurationSec.value = Number(value) || 0
    saveVideoChoice()
  },
})
const videoResolutionValue = computed({
  get: () => selectedVideoResolution.value,
  set: (value: string) => {
    selectedVideoResolution.value = value
    saveVideoChoice()
  },
})

function setVideoCloseUp(value: boolean) {
  selectedVideoCloseUp.value = value
  saveVideoChoice()
}

async function loadActiveVideoPrompt() {
  try {
    const versions = (await window.api.livePhoto.listPromptVersions('video')) as LivePhotoPromptVersion[]
    realLifeVideoPromptActive.value = Array.isArray(versions) && versions.some((item) => item.active && item.id === 'live-photo-video-real-life')
  } catch {
    realLifeVideoPromptActive.value = false
  }
}

function setVideoZoomPercent(value: number) {
  selectedVideoZoomPercent.value = value
  saveVideoChoice()
}

function onVideoModelChange() {
  const model = selectedVideoModel.value
  if (model && !model.durations.includes(selectedVideoDurationSec.value)) selectedVideoDurationSec.value = model.defaultDuration
  if (model && !model.resolutions.includes(selectedVideoResolution.value)) selectedVideoResolution.value = model.defaultResolution
  saveVideoChoice()
}

/** 提交任务时带上选的模型和时长；没选 = 沿用设置里的视频接口 */
function videoChoicePayload() {
  if (!selectedVideoModel.value) return {}
  return {
    videoModelId: selectedVideoModel.value.id,
    videoDurationSec: selectedVideoDurationSec.value || undefined,
    videoResolution: selectedVideoResolution.value || undefined,
    videoZoomPercent: selectedVideoModel.value.lastFrame ? selectedVideoZoomPercent.value : undefined,
    // 只记「不拉近」，默认自动
    videoCloseUp: selectedVideoCloseUp.value ? undefined : false,
  }
}
const exporting = ref(false)
const notice = ref('')
const errorText = ref('')
const activeTab = ref<'reference' | 'library'>('reference')
const items = ref<LivePhotoItem[]>([])
const libraryPage = ref(1)
const LIBRARY_PAGE_SIZES = [24, 48, 96]
const libraryPageBase = ref(LIBRARY_PAGE_SIZES[0]!)
const libraryGrid = ref<HTMLElement | null>(null)
const libraryTotal = ref(0)
const libraryTotalPages = ref(1)
const libraryStats = ref({ total: 0, running: 0, failed: 0, paused: 0, held: 0, needsYou: 0 })
const libraryViewMode = ref<'grid' | 'list'>('grid')
const { pageSize: libraryPageSize, sizes: libraryPageSizes } = useFullRowPaging({ grid: libraryGrid, page: libraryPage, base: libraryPageBase, choices: LIBRARY_PAGE_SIZES, active: () => libraryViewMode.value === 'grid' })
const products = ref<Product[]>([])
const productImageMaterials = ref<ProductImageMaterialOption[]>([])
const libraryFilter = ref<'all' | 'needs_you' | 'failed' | 'running' | 'paused' | 'success_not_exported' | 'success_exported' | 'success_not_subtitled'>('all')
function setLibraryFilter(value: string) { if (['all', 'needs_you', 'failed', 'running', 'paused', 'success_not_exported', 'success_exported', 'success_not_subtitled'].includes(value)) libraryFilter.value = value as typeof libraryFilter.value }
/** 只有总数、需要你处理和三种进行状态有统计，其余筛选不显示数字 */
function libraryFilterCount(key: string): number | null {
  return key === 'all' ? libraryStats.value.total : key === 'needs_you' ? libraryStats.value.needsYou : key === 'running' ? libraryStats.value.running : key === 'failed' ? libraryStats.value.failed : key === 'paused' ? libraryStats.value.paused : null
}
const libraryStatusFilters = computed(() => [
  { key: 'all', label: t('common.all') },
  ...(libraryStats.value.needsYou ? [{ key: 'needs_you', label: ut('k_needs_you') }] : []),
  { key: 'running', label: t('livePhoto.workspace.running') },
  { key: 'failed', label: t('livePhoto.status.failed') },
  { key: 'paused', label: t('livePhoto.workspace.paused') },
  { key: 'success_not_exported', label: t('livePhoto.workspace.successNotExported') },
  { key: 'success_exported', label: t('livePhoto.workspace.successExported') },
  { key: 'success_not_subtitled', label: t('livePhoto.workspace.successNotSubtitled') },
])
const selectedProductId = ref('')
// 同款模板: one reference clip copied onto several products.
const styleReference = ref<StyleReference | null>(null)
const styleProductIds = ref<string[]>([])
const styleProductPickerOpen = ref(false)
const productPickerOpen = ref(false)
const referenceImagePaths = ref<string[]>([])
const referenceMissingPaths = ref<string[]>([])
const referenceMaterialIds = ref<string[]>([])
const materialPickerOpen = ref(false)
const livePhotoRetrySettingsOpen = ref(false)
const selectedMaterialImageIds = ref<string[]>([])
const selectedLibraryIds = ref<string[]>([])
const batchDeleteOpen = ref(false)
const batchDeleteBusy = ref(false)
const runtimeDialogOpen = ref(false)
const runtimeLogs = ref<Array<{ id: string; level: 'info' | 'success' | 'error'; message: string; time: number }>>([])
const runtimeDialogTitle = ref('')
const detailDialogOpen = ref(false)
const detailDialogItem = ref<LivePhotoItem | null>(null)
const replacementRegionDialogOpen = ref(false)
/** 贴真实商品：正在「调整摆放」的任务 */
const placementDialogItem = ref<LivePhotoItem | null>(null)
const stillPickDialogItem = ref<LivePhotoItem | null>(null)
/** 「重新生成」时选模型的弹窗（任务有图才弹；没图直接从头重做） */
const regenerateDialogItem = ref<LivePhotoItem | null>(null)
const regenerateBusy = ref(false)
const placementMode = ref<'auto' | 'confirm'>(readPlacementMode())
function setPlacementMode(value: 'auto' | 'confirm') {
  placementMode.value = value
  try {
    localStorage.setItem(PLACEMENT_MODE_STORAGE_KEY, value)
  } catch {
    // 存不了就只在这次有效
  }
}
/** 商品换图：true = 换成所选商品（默认）；false = 不换图，参考图直接生成视频（和 Muse 一样，记在本机） */
const swapProduct = ref<boolean>(readSwapProduct())
/** 爆款拍法：不用参考图，选好商品直接出一条剪好的成片 */
const hitMode = ref(false)
function onHitCreated(created: unknown[], count: number) {
  mergeLivePhotoItems(created as LivePhotoItem[])
  notice.value = ut('k_hit_created', [count])
  errorText.value = ''
  activeTab.value = 'library'
  void refreshLibraryItems()
}
function setSwapProduct(value: boolean) {
  swapProduct.value = value
  try {
    localStorage.setItem(SWAP_PRODUCT_STORAGE_KEY, value ? '1' : '0')
  } catch {
    // 存不了就只在这次有效
  }
}
/** 抠图用的商品图：默认商品主图；商品有多张图时可以换一张（单只、白底最好） */
const cutoutSourcePath = ref('')
const replacementRegionDialogItem = ref<LivePhotoItem | null>(null)
const replacementRegionStage = ref<HTMLElement | null>(null)
const replacementRegionBusy = ref(false)
const replacementRegionDraft = reactive({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 })
const replacementRegionInteraction = ref<{
  mode: 'draw' | 'move' | 'resize'
  corner?: 'nw' | 'ne' | 'sw' | 'se'
  startX: number
  startY: number
  initial: { x: number; y: number; width: number; height: number }
} | null>(null)
const livePhotoSettingsBusy = ref(false)
const promptVersions = ref<LivePhotoPromptVersion[]>([])
const promptKind = ref<'image' | 'video'>('image')
const selectedPromptVersionId = ref('')
const promptEditorName = ref('')
const promptEditorText = ref('')
const promptDrafts = reactive<Record<'image' | 'video', { versionId: string; name: string; text: string }>>({
  image: { versionId: '', name: '', text: '' },
  video: { versionId: '', name: '', text: '' },
})
let promptVersionLoadSequence = 0
const promptVersionBusy = ref(false)
const subtitleDialogOpen = ref(false)
const subtitleDialogBusy = ref(false)
const subtitleDialogMode = ref<'batch' | 'single'>('batch')
const subtitleDialogTab = ref<'title' | 'template' | 'style'>('title')
const subtitleTargetIds = ref<string[]>([])
const subtitleTitleStrategy = ref<'single_for_all' | 'random_pool'>('single_for_all')
const subtitleTitleText = ref('')
const subtitleTitlePoolText = ref('')
const subtitleSelectedPreset = ref<SubtitlePresetId>('viral-hook')
const subtitleCaptionStyle = reactive<SubtitleCaptionStyle>(defaultSubtitleCaptionStyle())
const subtitleDialogItem = ref<LivePhotoItem | null>(null)
const videoDialogItemId = ref('')
const livePhotoSettings = ref<LivePhotoSettings>({
  referenceMotionTemplate: 'push_in',
  outputResolution: '2160x2880',
  frameRate: '30',
  quality: 'high',
  qualityCheckerEnabled: true,
  qualityPassThreshold: 0.88,
  qualityRetryFloor: 0.65,
  retryLimit: 2,
  pasteStillCount: 1,
  updatedAt: 0,
})

const resolutionOptions = computed(() => [
  { value: '1080x1440', label: '1080 x 1440', note: t('autoUi.k_881de32901d5') },
  { value: '2160x2880', label: '2160 x 2880', note: t('autoUi.k_4ef41efedb3c') },
  { value: '3024x4032', label: '3024 x 4032', note: t('autoUi.k_83fb35964da6') },
] as const)

const frameRateOptions = computed(() => [
  { value: '24', label: '24 fps', note: t('autoUi.k_219a6464c9db') },
  { value: '30', label: '30 fps', note: t('autoUi.k_e162faa756b1') },
] as const)

const qualityOptions = computed(() => [
  { value: 'medium', label: t('autoUi.k_1ec9333876bf'), note: t('autoUi.k_9ca96203a16a') },
  { value: 'high', label: t('autoUi.k_491e64d88f53'), note: t('autoUi.k_2b90e9f980de') },
] as const)

const selectedProduct = computed(() => products.value.find((item) => item.id === selectedProductId.value) || null)
/** 一张场景图出 4 个同人同景的镜头，做完能直接混剪；只有首饰、换商品时能选 */
const shotGroupAvailable = computed(() => !styleReference.value && swapProduct.value && Boolean(resolveShotGroupKind(selectedProduct.value?.type)))
const shotGroupOn = ref(false)
const shotGroupActive = computed(() => shotGroupAvailable.value && shotGroupOn.value)
const newTaskCount = computed(() => referenceImagePaths.value.length * (shotGroupActive.value ? LIVE_PHOTO_SHOT_KEYS.length : 1))
/** 这次提交要做几条、预计出几张图（按钮旁边写着，太多就再问一次） */
const planTaskCount = computed(() => (styleReference.value ? styleProductIds.value.length : newTaskCount.value))
const planShotsPerGroup = computed(() => (!styleReference.value && shotGroupActive.value ? LIVE_PHOTO_SHOT_KEYS.length : 1))
function planImages(tasks: number) {
  return estimateLivePhotoImages({
    tasks,
    stillCount: Number(livePhotoSettings.value.pasteStillCount) || 1,
    swapProduct: Boolean(styleReference.value) || swapProduct.value,
    shotsPerGroup: planShotsPerGroup.value,
  })
}
const planImageCount = computed(() => planImages(planTaskCount.value))
/** 先做几条：同款批量不分批；一组镜头不拆开 */
const planFirstBatch = computed(() => {
  if (styleReference.value) return planTaskCount.value
  const shots = planShotsPerGroup.value
  return livePhotoBatchEnd(Array.from({ length: planTaskCount.value }, (_, index) => index), (index) => (shots > 1 ? String(Math.floor(index / shots)) : undefined))
})
const planText = computed(() => {
  if (!planTaskCount.value) return ''
  const total = ut('k_plan_images', [planImageCount.value])
  return planFirstBatch.value < planTaskCount.value ? `${total}${ut('k_plan_batch', [planFirstBatch.value])}` : total
})
async function confirmPlan() {
  if (planImageCount.value <= LIVE_PHOTO_IMAGE_CONFIRM) return true
  const rest = planTaskCount.value - planFirstBatch.value
  const text = rest > 0
    ? ut('k_plan_confirm_batch', [planTaskCount.value, planImageCount.value, planFirstBatch.value, planImages(planFirstBatch.value), rest])
    : ut('k_plan_confirm', [planTaskCount.value, planImageCount.value])
  return askConfirm(text, { title: ut('k_plan_confirm_title'), ok: rest > 0 ? ut('k_plan_confirm_ok', [planFirstBatch.value]) : ut('k_plan_confirm_ok_all') })
}
const selectedProductPoseRedrawn = computed(() => isPoseRedrawnProductType(selectedProduct.value?.type))
const cutoutCandidates = computed(() => {
  const product = selectedProduct.value
  if (!product) return [] as string[]
  const paths = [product.coverImagePath, ...(product.images || []).map((image) => image.filePath)]
    .map((path) => String(path || '').trim())
    .filter(Boolean)
  return Array.from(new Set(paths)).slice(0, 8)
})
/** 手动选的抠图商品图；没选 = 让软件按参考图里原商品的角度自动挑（包括六视图里的各个角度） */
const selectedCutoutSource = computed(() => (cutoutCandidates.value.includes(cutoutSourcePath.value) ? cutoutSourcePath.value : ''))
const selectedProductAnalysisBoardRef = computed(() => String(selectedProduct.value?.analysisBoardPath || '').trim())
/** 加载失败的主图（分析板存在临时目录里，可能已被清理）：换成商品原图，和后台取图规则一致 */
const missingMasterRefs = ref(new Set<string>())
const selectedProductLivePhotoRef = computed(() => {
  const candidates = [
    selectedProductAnalysisBoardRef.value,
    String(selectedProduct.value?.canonicalSourcePath || '').trim(),
    String(selectedProduct.value?.livePhotoReferenceImagePath || '').trim(),
  ].filter(Boolean)
  return candidates.find((path) => !missingMasterRefs.value.has(path)) || candidates[candidates.length - 1] || ''
})
function onMasterImageError(path: string) {
  if (missingMasterRefs.value.has(path)) return
  missingMasterRefs.value = new Set([...missingMasterRefs.value, path])
}
// 不换图时商品只用来归类成片，没有主图也能做
const selectedProductReadyForLivePhoto = computed(() => !swapProduct.value || Boolean(selectedProductLivePhotoRef.value))
const primaryReferenceImage = computed(() => referenceImagePaths.value[0] || '')
const referenceTaskRows = computed(() =>
  referenceImagePaths.value.map((path, index) => ({
    id: `${index}-${path}`,
    path,
    fileName: fileNameOf(path),
    missing: referenceMissingPaths.value.includes(path),
  })),
)
const unboundMaterialOptions = computed(() =>
  productImageMaterials.value.filter((item) => item.materialOrigin === 'derived' && String(item.localImagePath || '').trim()),
)
const materialPickerItems = computed<MaterialPickerItem[]>(() =>
  unboundMaterialOptions.value.map((item) => ({
    id: item.id,
    src: item.qiniuUrl,
    name: fileNameOf(item.localImagePath),
    used: item.usageStatus === 'used',
  })),
)
const selectedMaterialOptions = computed(() =>
  unboundMaterialOptions.value.filter((item) => selectedMaterialImageIds.value.includes(item.id)),
)

const filteredLibraryItems = computed(() => items.value)
const selectedLibraryItems = computed(() => filteredLibraryItems.value.filter((item) => selectedLibraryIds.value.includes(item.id)))
/** 批量混剪只在电脑端（网页版没有素材池） */
const mixAvailable = typeof (window as any).api?.mixPool?.setLivePhotoMismatch === 'function'
const itemProductId = (item: LivePhotoItem) => String(item.productId || item.productSnapshot?.id || '').trim()
const canMixItem = (item: LivePhotoItem) => mixAvailable && Boolean(livePhotoDisplayVideoPath(item)) && Boolean(itemProductId(item))
/** 勾选里能拿去混剪的：有成片、挂了商品、没标「不像原款」 */
const mixableSelectedItems = computed(() => selectedLibraryItems.value.filter((item) => canMixItem(item) && !item.mixExcluded))
const mixMovingBusy = ref(false)
const subtitleEligibleSelectedItems = computed(() => selectedLibraryItems.value.filter((item) => Boolean(livePhotoDisplayVideoPath(item))))
const subtitleEligibleSelectedCount = computed(() => subtitleEligibleSelectedItems.value.length)
const subtitleRevertEligibleSelectedCount = computed(() =>
  selectedLibraryItems.value.filter((item) => Boolean(item.subtitleOverlay?.active)).length,
)
const videoDialogItem = computed(() => items.value.find((item) => item.id === videoDialogItemId.value) || null)
const pagedLibraryItems = computed(() => filteredLibraryItems.value)
const runningLibraryItems = computed(() =>
  items.value.filter((item) => item.packagingStatus === 'processing' || item.autoFlowStatus?.status === 'running'),
)
const failedLibraryItems = computed(() =>
  items.value.filter(
    (item) =>
      item.packagingStatus === 'failed' ||
      item.autoFlowStatus?.status === 'failed_retryable' ||
      item.autoFlowStatus?.status === 'failed_terminal',
  ),
)
// 等下一批的、等挑图的有自己的按钮，不算在「恢复已暂停」里
const pausedLibraryItems = computed(() => items.value.filter((item) => Boolean(item.autoFlowStatus?.paused) && !item.heldForNextBatch && !item.awaitingStillPick && !item.waitingShot))
const retryableFailedLibraryItems = computed(() =>
  failedLibraryItems.value.filter(
    (item) => item.autoFlowStatus?.status === 'failed_retryable' || item.autoFlowStatus?.status === 'failed_terminal',
  ),
)

let libraryAutoRefreshTimer: ReturnType<typeof setInterval> | null = null
let pageVisibleRefreshTimer: ReturnType<typeof setTimeout> | null = null
let lastLibraryRefreshAt = 0

function itemStatusLabel(status: LivePhotoItem['packagingStatus']) {
  if (status === 'completed') return t('livePhoto.status.completed')
  if (status === 'failed') return t('livePhoto.status.failed')
  if (status === 'processing') return t('livePhoto.status.processing')
  return t('livePhoto.status.draft')
}

function liveTaskStatusLabel(item: LivePhotoItem) {
  const autoStatus = String(item.autoFlowStatus?.status || '').trim()
  if (item.packagingStatus === 'completed' || autoStatus === 'done') return t('autoUi.k_e99b48a29bdf')
  if (autoStatus === 'failed_terminal') return t('autoUi.k_3e3c8068bb0e')
  if (autoStatus === 'failed_retryable') return t('autoUi.k_26c89557cf8f')
  if (item.packagingStatus === 'failed') return t('autoUi.k_3e3c8068bb0e')
  if (item.packagingStatus === 'processing' || autoStatus === 'running') return t('autoUi.k_594249700590')
  return t('autoUi.k_4dcbbcfa6154')
}

function resetSubtitleDialog() {
  subtitleDialogOpen.value = false
  subtitleDialogBusy.value = false
  subtitleDialogMode.value = 'batch'
  subtitleDialogTab.value = 'title'
  subtitleTargetIds.value = []
  subtitleDialogItem.value = null
  subtitleTitleStrategy.value = 'single_for_all'
  subtitleTitleText.value = ''
  subtitleTitlePoolText.value = ''
  subtitleSelectedPreset.value = 'viral-hook'
  Object.assign(subtitleCaptionStyle, defaultSubtitleCaptionStyle())
}

function applySubtitlePreset(presetId: SubtitlePresetId) {
  const preset = subtitlePresets.value.find((item) => item.id === presetId)
  if (!preset) return
  subtitleSelectedPreset.value = preset.id
  Object.assign(subtitleCaptionStyle, defaultSubtitleCaptionStyle(), preset.style)
}

function defaultSubtitleTitleForItems(items: LivePhotoItem[]) {
  return (
    items
      .map((item) => String(item.sourceShotLabel || item.sourceProjectTitle || item.productSnapshot?.name || item.id || '').trim())
      .find(Boolean) || '图生视频'
  )
}

function openBatchSubtitleDialog() {
  const targets = subtitleEligibleSelectedItems.value
  if (!targets.length) {
    notify(t('autoUi.k_e151dcc1a8d1'))
    return
  }
  applySubtitlePreset(subtitleSelectedPreset.value)
  subtitleDialogMode.value = 'batch'
  subtitleDialogTab.value = 'title'
  subtitleTargetIds.value = targets.map((item) => item.id)
  if (subtitleTitleStrategy.value === 'single_for_all' && !String(subtitleTitleText.value || '').trim()) {
    subtitleTitleText.value = defaultSubtitleTitleForItems(targets)
  }
  subtitleDialogOpen.value = true
}

function openSingleSubtitleDialog(item: LivePhotoItem) {
  if (!livePhotoDisplayVideoPath(item)) {
    notify(t('autoUi.k_ecd306161e2b'))
    return
  }
  applySubtitlePreset(subtitleSelectedPreset.value)
  subtitleDialogMode.value = 'single'
  subtitleDialogTab.value = 'title'
  subtitleTargetIds.value = [item.id]
  subtitleDialogItem.value = item
  if (subtitleTitleStrategy.value === 'single_for_all' && !String(subtitleTitleText.value || '').trim()) {
    subtitleTitleText.value = defaultSubtitleTitleForItems([item])
  }
  subtitleDialogOpen.value = true
}
async function revertSelectedSubtitles() { const ids = subtitleEligibleSelectedItems.value.filter(itemHasAppliedSubtitle).map((item) => item.id); if (!ids.length || !(await askConfirm(t('autoUi.k_ceb6710c577d'), { danger: true }))) return; subtitleDialogBusy.value = true; try { const result = await window.api.livePhoto.revertSubtitleVideosFromItems({ ids }); selectedLibraryIds.value = selectedLibraryIds.value.filter((id) => !ids.includes(id)); await loadAll(); notice.value = `${Number(result?.reverted || 0)} subtitles reverted` } catch (error: any) { errorText.value = error?.message ?? String(error) } finally { subtitleDialogBusy.value = false } }

async function revertSubtitleFromItem(item: LivePhotoItem) {
  if (!item?.id) return
  if (!itemHasAppliedSubtitle(item)) {
    notify(t('autoUi.k_21f9743c8890'))
    return
  }
  const ok = await askConfirm(t('autoUi.k_ceb6710c577d'), { danger: true })
  if (!ok) return
  subtitleDialogBusy.value = true
  try {
    await window.api.livePhoto.revertSubtitleVideoFromItem({ id: item.id })
    await loadAll()
    notice.value = t('autoUi.k_b3b598ffcdd4')
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    subtitleDialogBusy.value = false
  }
}

function closeSubtitleDialog() {
  if (subtitleDialogBusy.value) return
  resetSubtitleDialog()
}

function buildSubtitleTitleConfig() {
  const pool = subtitleTitlePoolText.value
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
  if (subtitleTitleStrategy.value === 'random_pool') {
    if (!pool.length) throw new Error(t('autoUi.k_83cd75f8d97e'))
    return {
      strategy: 'random_pool' as const,
      singleText: '',
      titlePool: pool,
    }
  }
  const singleText = String(subtitleTitleText.value || '').trim()
  if (!singleText) throw new Error(t('autoUi.k_7c43db8ada86'))
  return {
    strategy: 'single_for_all' as const,
    singleText,
    titlePool: [],
  }
}

/** 新弹窗交来的标题和样式，放进原来的变量后走原来的提交 */
function onSubtitleDialogSubmit(payload: SubtitleDialogSubmit) {
  subtitleTitleStrategy.value = payload.titleStrategy
  subtitleTitleText.value = payload.titleText
  subtitleTitlePoolText.value = payload.titlePoolText
  Object.assign(subtitleCaptionStyle, payload.captionStyle)
  void submitSubtitleDialog()
}

async function submitSubtitleDialog() {
  if (subtitleDialogBusy.value) return
  const targets = filteredLibraryItems.value.filter((item) => subtitleTargetIds.value.includes(item.id) && Boolean(livePhotoDisplayVideoPath(item)))
  if (!targets.length) {
    notify(t('autoUi.k_0fd62a176bf0'))
    return
  }
  subtitleDialogBusy.value = true
  try {
    notice.value = t('autoUi.k_3e3db9ad55d3')
    const titleConfig = buildSubtitleTitleConfig()
    const sourceItems = targets.map((item) => ({
      id: `live-photo-${item.id}`,
      sourceType: 'upload' as const,
      sourceVideoPath: livePhotoDisplayVideoPath(item),
      sourceProjectId: item.id,
      sourceProjectTitle: item.sourceProjectTitle || item.productSnapshot?.name,
      fileName: item.sourceShotLabel || item.productSnapshot?.name || item.id,
      coverImagePath: item.posterPath || undefined,
    }))
    const result = await window.api.livePhoto.generateSubtitleVideosForItems({
      name: t('autoUi.k_af6e189c6973', { p0: new Date().toLocaleString('zh-CN') }),
      subtitleMode: 'static_title',
      subtitleSource: 'manual',
      exportEngine: 'ass_fallback',
      titleRenderMode: 'overlay_image',
      sourceItems,
      titleConfig,
      titleItems: [],
      overlayImageConfig: {
        canvasWidth: 1080,
        canvasHeight: 1920,
        ...subtitleCaptionStyle,
      },
      captionStyle: {
        ...subtitleCaptionStyle,
      },
      layoutPolicy: {
        maxLines: subtitleCaptionStyle.maxLines,
        maxWidthRatio: subtitleCaptionStyle.maxWidthRatio,
        reflowStrategy: 'balanced',
        avoidPosition: 'auto',
      },
    })
    const failedOutputs = (result.outputs || []).filter((item) => item.renderStatus === 'failed')
    const sourceById = new Map((result.sourceItems || []).map((item) => [item.id, item] as const))
    const targetBySourceItemId = new Map(targets.map((item) => [`live-photo-${item.id}`, item.id] as const))
    let appliedCount = 0
    for (const output of result.outputs || []) {
      if (output.renderStatus !== 'success' || !String(output.outputVideoPath || '').trim()) continue
      const source = sourceById.get(output.sourceItemId)
      const livePhotoId =
        String(source?.sourceProjectId || '').trim() ||
        String(targetBySourceItemId.get(String(output.sourceItemId || '').trim()) || '').trim() ||
        String(output.sourceItemId || '')
          .trim()
          .replace(/^live-photo-/, '')
      if (!livePhotoId) continue
      await window.api.livePhoto.applySubtitleVideoToItem({
        id: livePhotoId,
        subtitleVideoPath: String(output.outputVideoPath || '').trim(),
        subtitleCoverImagePath: String(output.coverImagePath || '').trim() || undefined,
      })
      appliedCount += 1
    }
    await loadAll()
    if (!appliedCount) {
      const firstError = String(failedOutputs[0]?.error || '').trim()
      notify(firstError || t('autoUi.k_b6c2689e5042'), 'error')
      return
    }
    resetSubtitleDialog()
    notice.value = t('autoUi.k_960abbf38680', { p0: appliedCount })
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
    notify(errorText.value, 'error')
  } finally {
    subtitleDialogBusy.value = false
  }
}

const subtitlePresets = computed<Array<{
  id: SubtitlePresetId
  name: string
  summary: string
  style: Partial<SubtitleCaptionStyle>
}>>(() => [
  {
    id: 'viral-hook',
    name: t('autoUi.k_469e324ba51b'),
    summary: t('autoUi.k_4590ac4b0a19'),
    style: {
      fontName: 'SimHei',
      fontSize: 68,
      fontColor: '#FFFFFF',
      strokeColor: '#101116',
      strokeWidth: 8,
      shadowColor: 'rgba(0, 0, 0, 0.34)',
      shadowBlur: 10,
      position: 'bottom',
      textAlign: 'center',
      safeMargin: 10,
      maxLines: 2,
      maxWidthRatio: 0.8,
      lineGap: 6,
      bottomMargin: 188,
    },
  },
  {
    id: 'deal-punch',
    name: t('autoUi.k_16d824cf7aac'),
    summary: t('autoUi.k_e11f729375a4'),
    style: {
      fontName: 'Microsoft YaHei',
      fontSize: 64,
      fontColor: '#FFF7D6',
      strokeColor: '#17181F',
      strokeWidth: 6,
      shadowColor: 'rgba(4, 6, 12, 0.42)',
      shadowBlur: 12,
      position: 'bottom',
      textAlign: 'center',
      safeMargin: 11,
      maxLines: 2,
      maxWidthRatio: 0.76,
      lineGap: 6,
      bottomMargin: 194,
    },
  },
  {
    id: 'premium-drop',
    name: t('autoUi.k_f958549b03fe'),
    summary: t('autoUi.k_7d570b2ce11a'),
    style: {
      fontName: 'Noto Sans SC',
      fontSize: 58,
      fontColor: '#F8FAFF',
      strokeColor: '#12131A',
      strokeWidth: 2,
      shadowColor: 'rgba(5, 8, 16, 0.56)',
      shadowBlur: 16,
      position: 'bottom',
      textAlign: 'center',
      safeMargin: 14,
      maxLines: 2,
      maxWidthRatio: 0.68,
      lineGap: 8,
      bottomMargin: 212,
    },
  },
])

function cardCaps(item: LivePhotoItem): LivePhotoCardCaps {
  return {
    thumb: previewSrc(livePhotoThumbnailPath(item)),
    productThumb: previewSrc(item.productSnapshot?.coverImagePath),
    hasVideo: Boolean(livePhotoDisplayVideoPath(item)),
    hasSubtitle: itemHasSubtitle(item),
    hasAppliedSubtitle: itemHasAppliedSubtitle(item),
    hasMetadata: Boolean(item.packagingMetadataBridgePath),
    canRegion: canCorrectReplacementRegion(item) && !item.replaceMode,
    // 耳环、戒指不看摆放（按原商品姿态重画）：只有升级前就在等确认的旧任务还给入口，确认一下就能接着跑
    canPlacement: item.replaceMode === 'paste' && item.sourceType === 'reference_replace' && (Boolean(item.awaitingPlacement) || (item.packagingStatus !== 'processing' && !isPoseRedrawnProductType(item.productSnapshot?.type))),
    // 出过候选图就能挑（做完视频后也能换一张重做，5.0.181 图中图的任务靠这个救回来）
    canPickStill: (item.replaceMode === 'paste' || (item.replaceMode === 'hit' && item.shotGroup?.key !== 'puton')) && Boolean(item.stillCandidates?.length) && (Boolean(item.awaitingStillPick) || item.packagingStatus !== 'processing'),
    canRetryImage: canRetryImageOnce(item),
    canContinueVideo: canContinueWithVideo(item),
    subtitleBusy: subtitleDialogBusy.value,
    canMix: canMixItem(item),
  }
}

/** 「不像原款」：不拿去混剪，素材池里也会停用；再点一次恢复 */
async function toggleMixExcluded(item: LivePhotoItem) {
  try {
    const res = await window.api.mixPool.setLivePhotoMismatch({ itemId: item.id, mismatch: !item.mixExcluded })
    items.value = items.value.map((entry) => (entry.id === item.id ? { ...entry, mixExcluded: res.mixExcluded } : entry))
    notice.value = res.mixExcluded ? ut('k_56935a36bbd3') : ut('k_1899f5515c34')
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  }
}

/** 勾选的成片拿去批量混剪：按商品同步进素材池（后台切镜识别），跳到混剪工作台。每个款只勾了一条就选「一镜到底」，否则选「首饰爆款剪法」 */
async function sendSelectedToMix() {
  const byProduct = new Map<string, number>()
  for (const item of mixableSelectedItems.value) byProduct.set(itemProductId(item), (byProduct.get(itemProductId(item)) ?? 0) + 1)
  if (!byProduct.size) return
  const refs = mixableSelectedItems.value.map((item) => item.id).join(',')
  mixMovingBusy.value = true
  try {
    for (const productId of byProduct.keys()) {
      await window.api.mixPool.syncLinked(productId)
      await window.api.mixPool.process(productId)
    }
    const products = [...byProduct.keys()]
    await router.push({ path: '/production/mix', query: { productId: products[0], products: products.join(','), formula: [...byProduct.values()].every((n) => n === 1) ? 'builtin:one_take' : 'builtin:jewelry_cuts', refs, from: 'livePhoto' } })
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    mixMovingBusy.value = false
  }
}

/** 卡片和详情弹窗的操作统一在这里分发 */
function onTaskAction(item: LivePhotoItem, action: LivePhotoCardAction) {
  switch (action) {
    case 'select': return toggleLibrarySelection(item.id)
    case 'details': return openTaskDetail(item)
    case 'play': return openVideoDialog(item)
    case 'retry':
      if (item.generatedStillPath && videoModels.value.length) {
        regenerateDialogItem.value = item
        return
      }
      return void retryItem(item)
    case 'retryImage': return void retryItem(item)
    case 'continueVideo': return void continueWithVideo(item)
    case 'region': return void openReplacementRegionEditor(item)
    case 'placement':
      placementDialogItem.value = item
      return
    case 'pickStill':
      stillPickDialogItem.value = item
      return
    case 'resume': return void resumeItemAutoFlow(item)
    case 'pause': return void pauseItemAutoFlow(item)
    case 'logs': return void openRuntimeLogs(item)
    case 'subtitle': return void openSingleSubtitleDialog(item)
    case 'revertSubtitle': return void revertSubtitleFromItem(item)
    case 'reveal': return void showPath(livePhotoDisplayVideoPath(item))
    case 'metadata': return void openPath(item.packagingMetadataBridgePath)
    case 'mixExclude': return void toggleMixExcluded(item)
    case 'delete': return void removeItem(item.id)
  }
}

function onStillPicked(updated: unknown, regenerated: boolean) {
  stillPickDialogItem.value = null
  if (updated && typeof updated === 'object') mergeLivePhotoItems([updated as LivePhotoItem])
  notice.value = regenerated ? ut('k_9213471c80e4') : ut('k_a1d9b282c656')
  void refreshLibraryItems()
}

function onPlacementConfirmed(updated: unknown) {
  placementDialogItem.value = null
  if (updated && typeof updated === 'object') mergeLivePhotoItems([updated as LivePhotoItem])
  notice.value = ut('k_84a9a5c700b3')
  void refreshLibraryItems()
}

function openTaskDetail(item: LivePhotoItem) {
  void (async () => {
    detailDialogItem.value = await loadLivePhotoItemDetail(item)
    detailDialogOpen.value = true
  })()
}

function openVideoDialog(item: LivePhotoItem) {
  if (!livePhotoDisplayVideoPath(item)) return
  videoDialogItemId.value = item.id
}

function closeVideoDialog() {
  if (subtitleDialogBusy.value) return
  videoDialogItemId.value = ''
}

function closeTaskDetail() {
  detailDialogOpen.value = false
  detailDialogItem.value = null
}

function referenceMotionTemplateLabel(value: LivePhotoSettings['referenceMotionTemplate']) {
  if (value === 'push_out') return t('autoUi.k_1e4c40cf5d5f')
  if (value === 'ambient_sway') return t('autoUi.k_e95355896fde')
  return t('autoUi.k_1e4c40cf5d5f')
}

async function loadLivePhotoSettings() {
  try {
    const next = await window.api.livePhoto.getSettings()
    if (next && typeof next === 'object') {
      livePhotoSettings.value = {
        ...livePhotoSettings.value,
        ...next,
      }
    }
  } catch {
    // Keep in-memory defaults when settings are temporarily unavailable.
  }
}

async function saveLivePhotoSettings(closeRetrySettings = false) {
  livePhotoSettingsBusy.value = true
  errorText.value = ''
  try {
    livePhotoSettings.value.retryLimit = Math.max(0, Math.min(20, Math.floor(Number(livePhotoSettings.value.retryLimit) || 0)))
    const settingsSnapshot: LivePhotoSettings = {
      referenceMotionTemplate: livePhotoSettings.value.referenceMotionTemplate,
      outputResolution: livePhotoSettings.value.outputResolution,
      frameRate: livePhotoSettings.value.frameRate,
      quality: livePhotoSettings.value.quality,
      qualityCheckerEnabled: livePhotoSettings.value.qualityCheckerEnabled,
      qualityPassThreshold: livePhotoSettings.value.qualityPassThreshold,
      qualityRetryFloor: livePhotoSettings.value.qualityRetryFloor,
      retryLimit: livePhotoSettings.value.retryLimit,
      pasteStillCount: Math.max(1, Math.min(6, Math.floor(Number(livePhotoSettings.value.pasteStillCount) || 1))),
      updatedAt: livePhotoSettings.value.updatedAt,
    }
    const next = await window.api.livePhoto.saveSettings(settingsSnapshot)
    livePhotoSettings.value = {
      ...livePhotoSettings.value,
      ...next,
    }
    notice.value = closeRetrySettings
      ? t('livePhoto.workspace.retrySettingsSaved')
      : t('autoUi.k_9e5018e7d5b4')
    if (closeRetrySettings) livePhotoRetrySettingsOpen.value = false
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    livePhotoSettingsBusy.value = false
  }
}

function selectPromptVersion(id: string) {
  selectedPromptVersionId.value = id
  const selected = promptVersions.value.find((item) => item.id === id)
  promptEditorName.value = selected?.name || ''
  promptEditorText.value = selected?.prompt || ''
  savePromptDraft()
}

function savePromptDraft() {
  promptDrafts[promptKind.value] = {
    versionId: selectedPromptVersionId.value,
    name: promptEditorName.value,
    text: promptEditorText.value,
  }
}

watch([selectedPromptVersionId, promptEditorName, promptEditorText], savePromptDraft, { flush: 'sync' })

async function loadPromptManagement(kind: 'image' | 'video' = promptKind.value) {
  if (promptKind.value !== kind) return
  const requestId = ++promptVersionLoadSequence
  const versions = await window.api.livePhoto.listPromptVersions(kind) as LivePhotoPromptVersion[]
  if (requestId !== promptVersionLoadSequence || promptKind.value !== kind) return
  promptVersions.value = Array.isArray(versions) ? versions : []
  const draft = { ...promptDrafts[kind] }
  const selected = promptVersions.value.find((item) => item.id === draft.versionId)
    || promptVersions.value.find((item) => item.active)
    || promptVersions.value[0]
  if (!selected) {
    selectedPromptVersionId.value = ''
    promptEditorName.value = ''
    promptEditorText.value = ''
    savePromptDraft()
    return
  }
  selectedPromptVersionId.value = selected.id
  promptEditorName.value = draft.versionId === selected.id ? draft.name : selected.name
  promptEditorText.value = draft.versionId === selected.id ? draft.text : selected.prompt
  savePromptDraft()
}

async function createPromptVersion() {
  promptVersionBusy.value = true
  errorText.value = ''
  try {
    const created = await window.api.livePhoto.createPromptVersion({
      name: String(promptEditorName.value || '').trim() || 'Live Photo Product Replacement',
      prompt: promptEditorText.value,
      kind: promptKind.value,
    }) as LivePhotoPromptVersion
    await loadPromptManagement()
    selectPromptVersion(created.id)
    notice.value = t('autoUi.k_dc9af490c182', { p0: created.version })
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    promptVersionBusy.value = false
  }
}

async function updatePromptVersion() {
  if (!selectedPromptVersionId.value) return
  promptVersionBusy.value = true
  errorText.value = ''
  try {
    const updated = await window.api.livePhoto.updatePromptVersion({
      id: selectedPromptVersionId.value,
      name: promptEditorName.value,
      prompt: promptEditorText.value,
      kind: promptKind.value,
    }) as LivePhotoPromptVersion
    await loadPromptManagement()
    await refreshLibraryItems(true)
    notice.value = updated.active
      ? t('autoUi.k_4016d80ac671')
      : t('autoUi.k_5384b125af47')
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    promptVersionBusy.value = false
  }
}

async function activatePromptVersion() {
  if (!selectedPromptVersionId.value) return
  promptVersionBusy.value = true
  try {
    await window.api.livePhoto.activatePromptVersion({ id: selectedPromptVersionId.value, kind: promptKind.value })
    await loadPromptManagement()
    await refreshLibraryItems(true)
    void loadActiveVideoPrompt()
    notice.value = t('autoUi.k_975c2f826062')
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    promptVersionBusy.value = false
  }
}

async function rollbackPromptVersion() {
  if (!selectedPromptVersionId.value) return
  promptVersionBusy.value = true
  try {
    const next = await window.api.livePhoto.rollbackPromptVersion({ id: selectedPromptVersionId.value, kind: promptKind.value }) as LivePhotoPromptVersion
    await loadPromptManagement()
    await refreshLibraryItems(true)
    selectPromptVersion(next.id)
    notice.value = t('autoUi.k_3c2338025732', { p0: next.version })
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    promptVersionBusy.value = false
  }
}

async function switchPromptKind(kind: 'image' | 'video') {
  if (promptKind.value === kind) return
  savePromptDraft()
  const draft = { ...promptDrafts[kind] }
  promptKind.value = kind
  selectedPromptVersionId.value = draft.versionId
  promptEditorName.value = draft.name
  promptEditorText.value = draft.text
  await loadPromptManagement(kind)
}

function openRuntimeLogs(item: LivePhotoItem) {
  void (async () => {
    const detailedItem = await loadLivePhotoItemDetail(item)
    const targetLabel = sanitizeVisibleText(String(detailedItem.sourceShotLabel || detailedItem.productSnapshot?.name || detailedItem.id || ''), detailedItem.id)
    runtimeDialogTitle.value = `${uiText.value.runtimeLogTitlePrefix} · ${targetLabel}`
    runtimeLogs.value = Array.isArray(detailedItem.logs) ? [...detailedItem.logs].slice().reverse() : []
    runtimeDialogOpen.value = true
  })()
}

function mergeLivePhotoItems(nextItems: LivePhotoItem[]) {
  const map = new Map<string, LivePhotoItem>()
  for (const item of items.value) {
    if (item?.id) map.set(item.id, item)
  }
  for (const item of nextItems) {
    if (item?.id) map.set(item.id, item)
  }
  items.value = Array.from(map.values()).sort(
    (a, b) =>
      Number(b.createdAt || 0) - Number(a.createdAt || 0) ||
      String(b.id).localeCompare(String(a.id)),
  )
}

async function refreshLibraryItems(force = false) {
  const nowTs = Date.now()
  if (!force && nowTs - lastLibraryRefreshAt < LIBRARY_REFRESH_DEDUP_WINDOW_MS) return
  const pageSize = libraryPageSize.value
  try {
    lastLibraryRefreshAt = nowTs
    const nextPage = await loadWithTimeout(
      window.api.livePhoto.listSummaries({
        page: libraryPage.value,
        pageSize,
        filter: libraryFilter.value,
      }) as Promise<{
        items: LivePhotoItem[]
        filter: string
        page: number
        pageSize: number
        total: number
        totalPages: number
        stats?: { total?: number; running?: number; failed?: number; paused?: number; held?: number; needsYou?: number }
      }>,
      4000,
    )
    // 等结果时窗口变宽窄了：按新条数的那次会接着回来，这次的不用
    if (pageSize !== libraryPageSize.value) return
    const normalizedItems = Array.isArray(nextPage?.items) ? nextPage.items : []
    items.value = normalizedItems
    libraryPage.value = Math.max(1, Number(nextPage?.page || 1) || 1)
    libraryTotal.value = Math.max(0, Number(nextPage?.total || 0) || 0)
    libraryTotalPages.value = Math.max(1, Number(nextPage?.totalPages || 1) || 1)
    libraryStats.value = {
      total: Math.max(0, Number(nextPage?.stats?.total || 0) || 0),
      running: Math.max(0, Number(nextPage?.stats?.running || 0) || 0),
      failed: Math.max(0, Number(nextPage?.stats?.failed || 0) || 0),
      paused: Math.max(0, Number(nextPage?.stats?.paused || 0) || 0),
      held: Math.max(0, Number(nextPage?.stats?.held || 0) || 0),
      needsYou: Math.max(0, Number(nextPage?.stats?.needsYou || 0) || 0),
    }
    // 都处理完了：这个筛选会收起，回到「全部」
    if (libraryFilter.value === 'needs_you' && !libraryStats.value.needsYou) {
      lastLibraryRefreshAt = 0
      libraryFilter.value = 'all'
    }
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  }
}

async function loadLivePhotoItemDetail(item: LivePhotoItem) {
  const itemId = String(item?.id || '').trim()
  if (!itemId) return item
  try {
    const detailed = await loadWithTimeout(window.api.livePhoto.get(itemId) as Promise<LivePhotoItem | null>, 4000)
    if (detailed && typeof detailed === 'object') {
      items.value = items.value.map((entry) => (entry.id === detailed.id ? { ...entry, ...detailed } : entry))
      return detailed
    }
  } catch {
    // Keep current summary item when detail loading is temporarily unavailable.
  }
  return item
}

async function refreshLibraryItemsWithWarmup() {
  await refreshLibraryItems()
  if (items.value.length) return
  if (pageVisibleRefreshTimer) {
    clearTimeout(pageVisibleRefreshTimer)
    pageVisibleRefreshTimer = null
  }
  pageVisibleRefreshTimer = setTimeout(() => {
    void refreshLibraryItems()
  }, 1200)
}

function goToLibraryPage(nextPage: number) {
  const safePage = Math.max(1, Math.min(libraryTotalPages.value || 1, Number(nextPage || 1) || 1))
  if (safePage === libraryPage.value) return
  libraryPage.value = safePage
  void refreshLibraryItems(true)
}

watch(libraryPageSize, () => void refreshLibraryItems(true))

watch(libraryFilter, () => {
  libraryPage.value = 1
  void refreshLibraryItems()
})

async function loadAll() {
  loading.value = true
  try {
    await refreshLibraryItems()
    try {
      const nextProducts = await loadWithTimeout(window.api.products.list() as Promise<Product[]>, 4000)
      products.value = Array.isArray(nextProducts) ? nextProducts : []
    } catch {
      // Keep previous products when the companion query is slow.
    }
    try {
      await refreshProductImageMaterials()
    } catch {
      // Keep previous material options when the companion query is slow.
    }
    if (!selectedProductId.value && products.value[0]) selectedProductId.value = products.value[0].id
    try {
      await loadPromptManagement()
    } catch {
      // Prompt management is optional for older installations.
    }
  } finally {
    loading.value = false
  }
}

async function refreshProductImageMaterials() {
  const nextMaterials = await loadWithTimeout(
    window.api.productImageMaterials.listMaterials({
      userId: 'desktop-local',
      filters: { category: 'all', usageStatus: 'all' },
    }) as Promise<ProductImageMaterialOption[]>,
    4000,
  )
  productImageMaterials.value = Array.isArray(nextMaterials) ? nextMaterials : []
  const validMaterialIds = new Set(productImageMaterials.value.map((item) => item.id))
  selectedMaterialImageIds.value = selectedMaterialImageIds.value.filter((item) => validMaterialIds.has(item))
}

async function pickReferenceImage() {
  const pickFilesOverride = (window as any).__VG_TEST_pickFiles as
    | ((payload: {
        title?: string
        filters?: Array<{ name: string; extensions: string[] }>
        multiple?: boolean
      }) => Promise<string[]>)
    | undefined
  const paths = await (pickFilesOverride ?? window.api.pickFiles)({
    title: t('livePhoto.pickers.referenceImageTitle'),
    filters: [{ name: t('livePhoto.pickers.imagesFilter'), extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    multiple: true,
  })
  const mergedPaths = dedupePaths([...referenceImagePaths.value, ...(Array.isArray(paths) ? paths : [])])
  const { existingPaths, missingPaths } = await splitExistingReferencePaths(mergedPaths)
  referenceImagePaths.value = mergedPaths
  referenceMissingPaths.value = missingPaths
  if (!existingPaths.length && mergedPaths.length) {
    notice.value = ''
  } else if (missingPaths.length) {
    notice.value = t('autoUi.k_74cad9baa9fd', { p0: missingPaths.length })
  }
}

async function pickReferenceImageFromLibrary() {
  const selected = await openAssetLibraryPicker({ type: 'image', multiple: true })
  if (!selected?.length) return
  const mergedPaths = dedupePaths([...referenceImagePaths.value, ...selected.map((item) => item.filePath)])
  const { existingPaths, missingPaths } = await splitExistingReferencePaths(mergedPaths)
  referenceImagePaths.value = mergedPaths
  referenceMissingPaths.value = missingPaths
  if (!existingPaths.length && mergedPaths.length) notice.value = ''
  else if (missingPaths.length) notice.value = t('autoUi.k_74cad9baa9fd', { p0: missingPaths.length })
}

function openMaterialPicker() {
  materialPickerOpen.value = true
}

function closeMaterialPicker() {
  materialPickerOpen.value = false
}



function materialIdsFromPaths(paths: string[]) {
  const pathSet = new Set((paths || []).map((item) => String(item || '').trim()).filter(Boolean))
  return productImageMaterials.value
    .filter((item) => pathSet.has(String(item.localImagePath || '').trim()))
    .map((item) => item.id)
}

async function appendMaterialImagesAsReferences() {
  const selectedIds = selectedMaterialOptions.value.map((item) => item.id)
  if (!selectedIds.length) return
  const resolved = await window.api.productImageMaterials.resolveMaterialImages({
    userId: 'desktop-local',
    materialIds: selectedIds,
  }) as ProductImageMaterialOption[]
  const resolvedById = new Map(resolved.map((item) => [item.id, item]))
  productImageMaterials.value = productImageMaterials.value.map((item) => resolvedById.get(item.id) || item)
  const selectedPaths = selectedIds.map((id) => String(resolvedById.get(id)?.localImagePath || '').trim()).filter(Boolean)
  if (!selectedPaths.length) return
  const mergedPaths = dedupePaths([...referenceImagePaths.value, ...selectedPaths])
  const { existingPaths, missingPaths } = await splitExistingReferencePaths(mergedPaths)
  referenceImagePaths.value = mergedPaths
  referenceMissingPaths.value = missingPaths
  referenceMaterialIds.value = dedupePaths([...referenceMaterialIds.value, ...selectedMaterialOptions.value.map((item) => item.id)])
  selectedMaterialImageIds.value = []
  closeMaterialPicker()
  await Promise.all(selectedIds.map((materialId) =>
    window.api.productImageMaterials.updateUsageStatus({
      userId: 'desktop-local',
      materialId,
      usageStatus: 'used',
    }).catch(() => null),
  ))
  productImageMaterials.value = productImageMaterials.value.map((item) =>
    selectedIds.includes(item.id) ? { ...item, usageStatus: 'used' } : item,
  )
  if (!existingPaths.length && mergedPaths.length) {
    notice.value = ''
  } else if (missingPaths.length) {
    notice.value = t('autoUi.k_74cad9baa9fd', { p0: missingPaths.length })
  }
}

function removeReferenceImage(path: string) {
  referenceImagePaths.value = referenceImagePaths.value.filter((item) => item !== path)
  referenceMissingPaths.value = referenceMissingPaths.value.filter((item) => item !== path)
  const removedMaterialIds = new Set(materialIdsFromPaths([path]))
  if (removedMaterialIds.size) {
    referenceMaterialIds.value = referenceMaterialIds.value.filter((item) => !removedMaterialIds.has(item))
  }
}

async function createStyleReferenceItems() {
  const template = styleReference.value
  const productIds = [...styleProductIds.value]
  if (!template || !productIds.length) return
  creatingReference.value = true
  errorText.value = ''
  notice.value = ''
  try {
    const result = await window.api.livePhoto.createFromStyleReference({ styleReferenceId: template.id, productIds, ...videoChoicePayload() })
    notice.value = ut('k_b06bbf152aea', [result?.count ?? productIds.length])
    styleProductIds.value = []
    activeTab.value = 'library'
    void refreshLibraryItems()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    creatingReference.value = false
  }
}

async function createReferenceItem() {
  if (creatingReference.value) return
  if (styleReference.value) return (await confirmPlan()) ? createStyleReferenceItems() : undefined
  if (!referenceImagePaths.value.length || !selectedProductId.value) return
  if (!selectedProductReadyForLivePhoto.value) {
    errorText.value = t('autoUi.k_df905e7370e1')
    notice.value = ''
    return
  }
  if (!(await confirmPlan())) return
  creatingReference.value = true
  errorText.value = ''
  notice.value = ''
  try {
    const { existingPaths, missingPaths } = await splitExistingReferencePaths(referenceImagePaths.value)
    if (!existingPaths.length) {
      throw new Error(t('autoUi.k_35ccc4d3cae8'))
    }
    if (missingPaths.length) {
      notice.value = t('autoUi.k_74cad9baa9fd', { p0: missingPaths.length })
      referenceImagePaths.value = existingPaths
      referenceMissingPaths.value = missingPaths
    }
    activeTab.value = 'library'
    await nextTick()
    const referencePathsSnapshot = [...existingPaths]
    const referenceMaterialIdsSnapshot = [...new Set(referenceMaterialIds.value.filter((materialId) =>
      existingPaths.some((path) => materialIdsFromPaths([path]).includes(materialId)),
    ))]
    const selectedProductIdSnapshot = selectedProductId.value
    const videoChoiceSnapshot = videoChoicePayload()
    const placementModeSnapshot = placementMode.value
    const swapProductSnapshot = swapProduct.value
    const shotGroupSnapshot = shotGroupActive.value
    const newTaskCountSnapshot = existingPaths.length * (shotGroupSnapshot ? LIVE_PHOTO_SHOT_KEYS.length : 1)
    const cutoutSourceSnapshot = selectedCutoutSource.value
    notice.value =
      newTaskCountSnapshot > 1
        ? `${uiText.value.referenceCreatedPrefix} ${newTaskCountSnapshot} ${uiText.value.referenceCreatedSuffix}`
        : t('livePhoto.messages.referenceCreated')
    referenceImagePaths.value = []
    referenceMissingPaths.value = []
    referenceMaterialIds.value = []
    creatingReference.value = false
    void (async () => {
      if (referenceMaterialIdsSnapshot.length) {
        await Promise.all(
          referenceMaterialIdsSnapshot.map((materialId) =>
            window.api.productImageMaterials.updateUsageStatus({
              userId: 'desktop-local',
              materialId,
              usageStatus: 'used',
            }).catch(() => null),
          ),
        )
      }
      const created = await window.api.livePhoto.enqueueReference({
        referenceImagePaths: referencePathsSnapshot,
        productId: selectedProductIdSnapshot,
        motionTemplate: livePhotoSettings.value.referenceMotionTemplate,
        ...videoChoiceSnapshot,
        placementMode: placementModeSnapshot,
        cutoutSourcePath: swapProductSnapshot ? cutoutSourceSnapshot || undefined : undefined,
        swapProduct: swapProductSnapshot,
        shotGroup: shotGroupSnapshot || undefined,
        holdRest: true,
      })
      const createdItems = (Array.isArray(created) ? created : [created]).filter(Boolean) as LivePhotoItem[]
      mergeLivePhotoItems(createdItems)
      await window.api.livePhoto.startReference({
        ids: createdItems.filter((item) => !item.heldForNextBatch).map((item) => item.id),
        motionTemplate: livePhotoSettings.value.referenceMotionTemplate,
      })
    })()
      .catch((error: any) => {
        // 上面先提示了「已创建」，其实一个都没建成：撤掉提示，报错说人话
        notice.value = ''
        errorText.value = referenceCreateErrorText(error)
      })
      .finally(() => {
        void refreshProductImageMaterials().catch(() => null)
        void refreshLibraryItems()
      })
    return
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  }
  creatingReference.value = false
}

function referenceCreateErrorText(error: any) {
  const raw = String(error?.message ?? error).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
  if (/structured product reference/i.test(raw)) return ut('k_1cead09492ab')
  if (/valid authoritative Live Photo reference/i.test(raw)) return ut('k_e63df2eecf40')
  if (/Selected product does not exist/i.test(raw)) return ut('k_4a8a04f5323b')
  return ut('k_f5a3b9208e55', [raw])
}

async function exportSelected() {
  if (!selectedLibraryIds.value.length) return
  exporting.value = true
  errorText.value = ''
  notice.value = ''
  try {
    const pickDirOverride = (window as any).__VG_TEST_pickDir as
      | ((payload: { title?: string }) => Promise<string>)
      | undefined
    const pickedDir = await (pickDirOverride ?? window.api.pickDir)({ title: t('livePhoto.pickers.exportDirectoryTitle') })
    const outputDir = String(pickedDir || '').trim()
    if (!outputDir) {
      notice.value = t('autoUi.k_94870c503eed')
      return
    }
    const result = await window.api.livePhoto.exportItems({
      ids: [...selectedLibraryIds.value],
      outputDir,
      settings: {
        ...livePhotoSettings.value,
      },
    })
    const exportedCount = Number(result?.exported?.length || 0)
    const skipped = Array.isArray(result?.skipped) ? result.skipped : []
    if (!exportedCount && skipped.length) {
      const reasonText = skipped
        .map((item: { id?: string; reason?: string }) => String(item?.reason || '').trim())
        .filter(Boolean)
        .slice(0, 3)
        .join('；')
      notice.value = reasonText ? t('autoUi.k_0e2d25ce06fd', { p0: reasonText }) : t('autoUi.k_b737560f461e')
    } else {
      notice.value = t('livePhoto.messages.exportedCount', { count: exportedCount })
      if (skipped.length) {
        notice.value += t('autoUi.k_ffb217ae79d6', { p0: skipped.length })
      }
    }
    selectedLibraryIds.value = selectedLibraryIds.value.filter((id) => !result?.exported?.some((item: { id: string }) => item.id === id))
    await loadAll()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    exporting.value = false
  }
}

async function removeItem(id: string) {
  await window.api.livePhoto.remove(id)
  selectedLibraryIds.value = selectedLibraryIds.value.filter((item) => item !== id)
  await loadAll()
}

function openBatchDelete() {
  if (selectedLibraryIds.value.length) batchDeleteOpen.value = true
}

async function confirmBatchDelete() {
  if (!selectedLibraryIds.value.length || batchDeleteBusy.value) return
  batchDeleteBusy.value = true
  errorText.value = ''
  notice.value = ''
  const ids = [...selectedLibraryIds.value]
  const failedIds: string[] = []
  let deletedCount = 0
  try {
    for (const id of ids) {
      try {
        await window.api.livePhoto.remove(id)
        deletedCount += 1
      } catch {
        failedIds.push(id)
      }
    }
    selectedLibraryIds.value = failedIds
    batchDeleteOpen.value = false
    await loadAll()
    if (deletedCount) notice.value = t('autoUi.k_e988f0111f99', { p0: deletedCount })
    if (failedIds.length) errorText.value = t('autoUi.k_2e4898151fcc', { p0: failedIds.length })
  } finally {
    batchDeleteBusy.value = false
  }
}

function replacementRegionStyle() {
  return {
    left: `${replacementRegionDraft.x * 100}%`,
    top: `${replacementRegionDraft.y * 100}%`,
    width: `${replacementRegionDraft.width * 100}%`,
    height: `${replacementRegionDraft.height * 100}%`,
  }
}

async function openReplacementRegionEditor(item: LivePhotoItem) {
  const detail = await loadLivePhotoItemDetail(item)
  const region = detail.replacementRegion
  replacementRegionDraft.x = Number(region?.x ?? 0.25)
  replacementRegionDraft.y = Number(region?.y ?? 0.25)
  replacementRegionDraft.width = Number(region?.width ?? 0.5)
  replacementRegionDraft.height = Number(region?.height ?? 0.5)
  replacementRegionDialogItem.value = detail
  replacementRegionDialogOpen.value = true
}

function closeReplacementRegionEditor() {
  if (replacementRegionBusy.value) return
  replacementRegionInteraction.value = null
  replacementRegionDialogOpen.value = false
  replacementRegionDialogItem.value = null
}

function normalizedRegionPointer(event: PointerEvent) {
  const stage = replacementRegionStage.value
  if (!stage) return { x: 0, y: 0 }
  const bounds = stage.getBoundingClientRect()
  return {
    x: clampRegionValue((event.clientX - bounds.left) / Math.max(1, bounds.width), 0, 1),
    y: clampRegionValue((event.clientY - bounds.top) / Math.max(1, bounds.height), 0, 1),
  }
}

function beginReplacementRegionInteraction(event: PointerEvent, mode: 'draw' | 'move' | 'resize', corner?: 'nw' | 'ne' | 'sw' | 'se') {
  const point = normalizedRegionPointer(event)
  replacementRegionStage.value?.setPointerCapture(event.pointerId)
  const initial = { ...replacementRegionDraft }
  if (mode === 'draw') {
    replacementRegionDraft.x = point.x
    replacementRegionDraft.y = point.y
    replacementRegionDraft.width = 0.02
    replacementRegionDraft.height = 0.02
  }
  replacementRegionInteraction.value = {
    mode,
    corner,
    startX: point.x,
    startY: point.y,
    initial: mode === 'draw' ? { x: point.x, y: point.y, width: 0, height: 0 } : initial,
  }
}

function updateReplacementRegionInteraction(event: PointerEvent) {
  const interaction = replacementRegionInteraction.value
  if (!interaction) return
  const point = normalizedRegionPointer(event)
  const dx = point.x - interaction.startX
  const dy = point.y - interaction.startY
  const initial = interaction.initial
  if (interaction.mode === 'draw') {
    replacementRegionDraft.x = Math.min(initial.x, point.x)
    replacementRegionDraft.y = Math.min(initial.y, point.y)
    replacementRegionDraft.width = Math.max(0.02, Math.abs(point.x - initial.x))
    replacementRegionDraft.height = Math.max(0.02, Math.abs(point.y - initial.y))
    return
  }
  if (interaction.mode === 'move') {
    replacementRegionDraft.x = clampRegionValue(initial.x + dx, 0, 1 - initial.width)
    replacementRegionDraft.y = clampRegionValue(initial.y + dy, 0, 1 - initial.height)
    return
  }
  let left = initial.x
  let top = initial.y
  let right = initial.x + initial.width
  let bottom = initial.y + initial.height
  if (interaction.corner?.includes('w')) left = clampRegionValue(initial.x + dx, 0, right - 0.02)
  if (interaction.corner?.includes('e')) right = clampRegionValue(initial.x + initial.width + dx, left + 0.02, 1)
  if (interaction.corner?.includes('n')) top = clampRegionValue(initial.y + dy, 0, bottom - 0.02)
  if (interaction.corner?.includes('s')) bottom = clampRegionValue(initial.y + initial.height + dy, top + 0.02, 1)
  replacementRegionDraft.x = left
  replacementRegionDraft.y = top
  replacementRegionDraft.width = right - left
  replacementRegionDraft.height = bottom - top
}

function endReplacementRegionInteraction(event: PointerEvent) {
  replacementRegionInteraction.value = null
  if (replacementRegionStage.value?.hasPointerCapture(event.pointerId)) {
    replacementRegionStage.value.releasePointerCapture(event.pointerId)
  }
}

async function saveReplacementRegionAndRetry() {
  const item = replacementRegionDialogItem.value
  if (!item?.id) return
  replacementRegionBusy.value = true
  errorText.value = ''
  try {
    await window.api.livePhoto.retry({
      id: item.id,
      motionTemplate: livePhotoSettings.value.referenceMotionTemplate,
      retryMode: 'manual_once',
      replacementRegion: { ...replacementRegionDraft },
    })
    notice.value = t('autoUi.k_24ad33fba50a')
    replacementRegionBusy.value = false
    closeReplacementRegionEditor()
    closeTaskDetail()
    await refreshLibraryItemsWithWarmup()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    replacementRegionBusy.value = false
  }
}

async function retryItem(item: LivePhotoItem) {
  if (!item?.id) return
  errorText.value = ''
  notice.value = ''
  try {
    await window.api.livePhoto.retry({
      id: item.id,
      motionTemplate: livePhotoSettings.value.referenceMotionTemplate,
      retryMode: 'manual_once',
    })
    notice.value = item.packagingStatus === 'failed' ? t('livePhoto.messages.retried') : t('livePhoto.messages.regenerated')
    await loadAll()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  }
}

/** 弹窗里选好模型后重新生成：默认只重做视频，保留现在的图 */
async function regenerateWithChoice(item: LivePhotoItem, choice: RegenerateVideoChoice) {
  regenerateBusy.value = true
  errorText.value = ''
  notice.value = ''
  try {
    await window.api.livePhoto.retry({
      id: item.id,
      motionTemplate: livePhotoSettings.value.referenceMotionTemplate,
      retryMode: 'manual_once',
      videoOnly: choice.scope === 'video' ? true : undefined,
      forceImageStage: choice.scope === 'all' ? true : undefined,
      videoModelId: choice.videoModelId,
      videoDurationSec: choice.videoDurationSec,
      videoResolution: choice.videoResolution,
    })
    regenerateDialogItem.value = null
    closeTaskDetail()
    notice.value = item.packagingStatus === 'failed' ? t('livePhoto.messages.retried') : t('livePhoto.messages.regenerated')
    await loadAll()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    regenerateBusy.value = false
  }
}

async function retryFailedItems() {
  const targets = retryableFailedLibraryItems.value
  if (!targets.length) return
  errorText.value = ''
  notice.value = ''
  try {
    await Promise.all(
      targets.map((item) =>
        window.api.livePhoto.retry({
          id: item.id,
          motionTemplate: livePhotoSettings.value.referenceMotionTemplate,
          retryMode: 'manual_once',
        }),
      ),
    )
    notice.value = t('autoUi.k_b6ae72694d09', { p0: targets.length })
    await refreshLibraryItemsWithWarmup()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  }
}

async function pauseRunningItems() {
  const targets = runningLibraryItems.value.filter((item) => !item.autoFlowStatus?.paused)
  if (!targets.length) return
  errorText.value = ''
  try {
    await Promise.all(targets.map((item) => window.api.livePhoto.pauseAutoFlow({ id: item.id })))
    notice.value = t('autoUi.k_ab2158ab7049', { p0: targets.length })
    await refreshLibraryItemsWithWarmup()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  }
}

const nextBatchBusy = ref(false)
/** 批量提交时先放着的：看过前一批效果，再做下一批 */
async function startNextBatch() {
  if (nextBatchBusy.value) return
  nextBatchBusy.value = true
  errorText.value = ''
  notice.value = ''
  try {
    const result = await window.api.livePhoto.startReference({ nextBatch: true, motionTemplate: livePhotoSettings.value.referenceMotionTemplate })
    notice.value = ut('k_next_batch_started', [result?.queued ?? 0])
    await refreshLibraryItems(true)
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    nextBatchBusy.value = false
  }
}

async function resumePausedItems() {
  const targets = pausedLibraryItems.value
  if (!targets.length) return
  errorText.value = ''
  try {
    await Promise.all(
      targets.map((item) =>
        window.api.livePhoto.resumeAutoFlow({
          id: item.id,
          motionTemplate: livePhotoSettings.value.referenceMotionTemplate,
        }),
      ),
    )
    notice.value = t('autoUi.k_4562082cd7d4', { p0: targets.length })
    await refreshLibraryItemsWithWarmup()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  }
}

function toggleSelectAllFiltered() {
  const currentIds = filteredLibraryItems.value.map((item) => item.id)
  const allSelected = currentIds.length > 0 && currentIds.every((id) => selectedLibraryIds.value.includes(id))
  if (allSelected) {
    selectedLibraryIds.value = selectedLibraryIds.value.filter((id) => !currentIds.includes(id))
    return
  }
  selectedLibraryIds.value = Array.from(new Set([...selectedLibraryIds.value, ...currentIds]))
}

async function pauseItemAutoFlow(item: LivePhotoItem) {
  errorText.value = ''
  try {
    await window.api.livePhoto.pauseAutoFlow({ id: item.id })
    await refreshLibraryItems()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  }
}

async function resumeItemAutoFlow(item: LivePhotoItem) {
  errorText.value = ''
  try {
    await window.api.livePhoto.resumeAutoFlow({
      id: item.id,
      motionTemplate: livePhotoSettings.value.referenceMotionTemplate,
    })
    await refreshLibraryItems()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  }
}

async function continueWithVideo(item: LivePhotoItem) {
  errorText.value = ''
  try {
    await window.api.livePhoto.continueWithVideo({
      id: item.id,
      motionTemplate: livePhotoSettings.value.referenceMotionTemplate,
    })
    notice.value = t('livePhoto.workspace.continueWithVideoStarted')
    await refreshLibraryItemsWithWarmup()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  }
}

function toggleLibrarySelection(id: string) {
  if (selectedLibraryIds.value.includes(id)) selectedLibraryIds.value = selectedLibraryIds.value.filter((item) => item !== id)
  else selectedLibraryIds.value = [...selectedLibraryIds.value, id]
}

onMounted(async () => {
  await loadAll()
  await loadLivePhotoSettings()
  void loadVideoModels()
  void loadActiveVideoPrompt()
  window.addEventListener('focus', refreshLibraryItemsWithWarmup)
  // 刚登录时后台设置是异步下发的，回到窗口时再取一次模型清单
  window.addEventListener('focus', reloadVideoModelsIfEmpty)
  document.addEventListener('visibilitychange', handleVisibilityRefresh)
})

onBeforeUnmount(() => {
  if (libraryAutoRefreshTimer) {
    clearInterval(libraryAutoRefreshTimer)
    libraryAutoRefreshTimer = null
  }
  if (pageVisibleRefreshTimer) {
    clearTimeout(pageVisibleRefreshTimer)
    pageVisibleRefreshTimer = null
  }
  window.removeEventListener('focus', refreshLibraryItemsWithWarmup)
  window.removeEventListener('focus', reloadVideoModelsIfEmpty)
  document.removeEventListener('visibilitychange', handleVisibilityRefresh)
})

function handleVisibilityRefresh() {
  if (document.visibilityState === 'visible') {
    void refreshLibraryItemsWithWarmup()
  }
}

watch(activeTab, async (tab) => {
  if (tab === 'library') {
    await refreshLibraryItemsWithWarmup()
    return
  }
})

watch(
  activeTab,
  (tab) => {
    if (libraryAutoRefreshTimer) {
      clearInterval(libraryAutoRefreshTimer)
      libraryAutoRefreshTimer = null
    }
    if (tab === 'library') {
      libraryAutoRefreshTimer = setInterval(() => {
        void refreshLibraryItemsWithWarmup()
      }, LIBRARY_REFRESH_INTERVAL_MS)
    }
  },
  { immediate: true },
)

</script>

<template>
  <div class="live-photo-page lp" data-testid="live-photo-page">
    <div class="vg-scope lp-main">
      <!-- ============ head + tabs ============ -->
      <section class="lp-top">
        <header class="lp-head">
          <div class="lp-head__icon"><Sparkles :size="20" /></div>
          <div class="lp-head__text">
            <h1>{{ uiText.workspaceTitle }}</h1>
            <p>{{ uiText.workspaceHint }}</p>
          </div>
          <div class="lp-head__actions">
            <button class="lp-util" data-testid="live-photo-open-retry-settings" type="button" @click="livePhotoRetrySettingsOpen = true">
              <Settings :size="14" />{{ t('livePhoto.workspace.retryGuard') }}<em>{{ livePhotoSettings.retryLimit ?? 0 }}</em>
            </button>
            <button class="lp-util lp-util--icon" data-testid="live-photo-refresh" type="button" :title="t('livePhoto.hero.refresh')" :aria-label="t('livePhoto.hero.refresh')" :disabled="loading" @click="loadAll">
              <RefreshCcw :size="14" :class="{ 'vg-spin': loading }" />
            </button>
          </div>
        </header>

        <nav class="lp-tabs" role="tablist">
          <button class="lp-tab" data-testid="live-photo-tab-reference" :class="{ 'is-active': activeTab === 'reference' }" role="tab" type="button" @click="activeTab = 'reference'">
            <ImagePlus :size="15" />{{ uiText.tabReference }}
          </button>
          <button class="lp-tab" data-testid="live-photo-tab-library" :class="{ 'is-active': activeTab === 'library' }" role="tab" type="button" @click="activeTab = 'library'">
            <FolderOpen :size="15" />{{ uiText.tabLibrary }}<em>{{ libraryStats.total }}</em>
          </button>
        </nav>
      </section>

      <div v-if="notice" class="vg-notice vg-notice--accent lp-flash" data-testid="live-photo-notice">
        <CheckCircle2 :size="15" /><span>{{ notice }}</span>
        <button class="vg-icon-btn vg-icon-btn--sm" type="button" @click="notice = ''"><X :size="13" /></button>
      </div>
      <div v-if="errorText" class="vg-notice vg-notice--danger lp-flash" data-testid="live-photo-error">
        <AlertTriangle :size="15" /><span>{{ errorText }}</span>
        <button class="vg-icon-btn vg-icon-btn--sm" type="button" @click="errorText = ''"><X :size="13" /></button>
      </div>

      <!-- ============ 从参考图创建 ============ -->
      <section v-if="activeTab === 'reference'" class="lp-create">
        <div class="lp-col">
          <article class="lp-card">
            <header class="lp-card__head">
              <span class="lp-num">1</span>
              <div class="lp-card__title">
                <h2>{{ hitMode ? ut('k_hit_method_hit') : uiText.referenceTitle }}</h2>
                <p>{{ hitMode ? ut('k_hit_method_note') : uiText.referenceNote }}</p>
              </div>
            </header>

            <div class="lp-field" data-testid="live-photo-method">
              <div class="lp-field__label"><span>{{ ut('k_hit_method') }}</span><small>{{ hitMode ? ut('k_hit_method_note') : ut('k_hit_method_ref_note') }}</small></div>
              <div class="lp-seg" role="group" :aria-label="ut('k_hit_method')">
                <button type="button" :class="{ 'is-on': !hitMode }" @click="hitMode = false">{{ ut('k_hit_method_ref') }}</button>
                <button type="button" :class="{ 'is-on': hitMode }" data-testid="live-photo-hit-mode" @click="hitMode = true">{{ ut('k_hit_method_hit') }}</button>
              </div>
            </div>

            <HitVideoForm
              v-if="hitMode"
              :product="selectedProduct"
              :preview-src="previewSrc"
              :model-ids="videoModels.map((model) => model.id)"
              :models-loaded="!loading"
              @pick-product="productPickerOpen = true"
              @created="onHitCreated"
              @failed="errorText = $event"
            />
            <template v-else>
            <div class="lp-field">
              <StyleReferenceCard v-model="styleReference" bare :uses-last-frame="Boolean(selectedVideoModel?.lastFrame)" />
            </div>

            <div v-if="!styleReference" class="lp-field">
              <div class="lp-field__label">
                <span>{{ uiText.referenceImage }}</span>
                <small v-if="referenceImagePaths.length" class="vg-num">{{ referenceImagePaths.length }} {{ uiText.referenceQueuedSuffix }}</small>
              </div>

              <div v-if="referenceTaskRows.length" class="lp-refs">
                <div v-for="row in referenceTaskRows" :key="row.id" class="lp-ref" :class="{ 'is-missing': row.missing }" :title="row.path">
                  <img v-if="!row.missing" :src="previewSrc(row.path)" alt="" loading="lazy" decoding="async" />
                  <span v-else class="lp-ref__missing"><AlertTriangle :size="16" />{{ uiText.missingImage }}</span>
                  <span class="lp-ref__name">{{ row.fileName }}</span>
                  <button class="lp-ref__remove" type="button" :title="uiText.delete" :aria-label="uiText.delete" @click="removeReferenceImage(row.path)"><X :size="12" /></button>
                </div>
                <button :title="t('uiHint.addImage')" :aria-label="t('uiHint.addImage')" class="lp-ref lp-ref--add" type="button" @click="pickReferenceImage"><ImagePlus :size="18" /></button>
              </div>
              <button v-else class="lp-drop" data-testid="live-photo-pick-reference" type="button" @click="pickReferenceImage">
                <span class="lp-drop__icon"><ImagePlus :size="22" /></span>
                <strong>{{ uiText.referenceUploadTitle }}</strong>
                <small>{{ uiText.referenceUploadDesc }}</small>
              </button>

              <div class="lp-row lp-row--fill">
                <button v-if="referenceTaskRows.length" class="vg-btn" data-testid="live-photo-pick-reference" type="button" @click="pickReferenceImage">
                  <ImagePlus :size="15" />{{ lpText.localPick }}
                </button>
                <button class="vg-btn" type="button" @click="pickReferenceImageFromLibrary">
                  <FolderOpen :size="15" />{{ lpText.assetLibrary }}
                </button>
                <button class="vg-btn" data-testid="live-photo-open-material-picker" type="button" @click="openMaterialPicker">
                  <LayoutGrid :size="15" />{{ uiText.materialLibrarySelect }}<em class="lp-btn-count">{{ unboundMaterialOptions.length }}</em>
                </button>
              </div>
              <input :value="primaryReferenceImage" data-testid="live-photo-reference-path" class="sr-only" readonly />
            </div>

            <div class="lp-field">
              <div class="lp-field__label"><span>{{ uiText.product }}</span></div>
              <div v-if="styleReference" class="lp-product">
                <button class="lp-product__pick" type="button" @click="styleProductPickerOpen = true">
                  <span class="lp-product__thumb"><Package :size="16" /></span>
                  <span class="lp-product__name">
                    <strong>{{ styleProductIds.length ? ut('k_eac420b43dbc', [styleProductIds.length]) : ut('k_9d148e2ce0e3') }}</strong>
                    <small>{{ ut('k_fa29ffbe12b3') }}</small>
                  </span>
                  <ChevronDown :size="15" class="lp-product__chev" />
                </button>
              </div>
              <div v-else class="lp-product">
                <button class="lp-product__pick" data-testid="live-photo-product-select" type="button" @click="productPickerOpen = true">
                  <span class="lp-product__thumb">
                    <img v-if="selectedProduct?.coverImagePath" :src="previewSrc(selectedProduct.coverImagePath)" alt="" />
                    <Package v-else :size="16" />
                  </span>
                  <span class="lp-product__name">
                    <strong>{{ selectedProduct?.name || t('livePhoto.workspace.selectProduct') }}</strong>
                    <small v-if="selectedProduct">{{ selectedProduct.type }}</small>
                  </span>
                  <ChevronDown :size="15" class="lp-product__chev" />
                </button>
                <div v-if="swapProduct || selectedProductLivePhotoRef" class="lp-master" :class="{ 'is-missing': !selectedProductLivePhotoRef }">
                  <button v-if="selectedProductLivePhotoRef" class="lp-master__thumb" type="button" :title="selectedProductLivePhotoRef" @click="openPath(selectedProductLivePhotoRef)">
                    <img :src="previewSrc(selectedProductLivePhotoRef)" alt="" @error="onMasterImageError(selectedProductLivePhotoRef)" />
                  </button>
                  <span v-else class="lp-master__thumb"><AlertTriangle :size="15" /></span>
                  <span class="lp-master__text">
                    <small>{{ t('livePhoto.workspace.primaryImage') }}</small>
                    <strong v-if="selectedProductLivePhotoRef" :title="selectedProductLivePhotoRef">{{ fileNameOf(selectedProductLivePhotoRef) }}</strong>
                    <strong v-else>{{ t('livePhoto.workspace.primaryImageRequired') }}</strong>
                  </span>
                </div>
              </div>
            </div>
            <div v-if="!styleReference" class="lp-field" data-testid="live-photo-swap-product">
              <div class="lp-field__label">
                <span>{{ ut('k_c8d366a213a7') }}</span>
                <small>{{ swapProduct ? ut('k_afdfd62219d3') : ut('k_cf0d14fcce9d') }}</small>
              </div>
              <div class="lp-seg" role="group" :aria-label="ut('k_c8d366a213a7')">
                <button type="button" :class="{ 'is-on': !swapProduct }" data-testid="live-photo-keep-original" @click="setSwapProduct(false)">{{ ut('k_de7f823a605d') }}</button>
                <button type="button" :class="{ 'is-on': swapProduct }" @click="setSwapProduct(true)">{{ ut('k_ce16528979e9') }}</button>
              </div>
            </div>
            <div v-if="shotGroupAvailable" class="lp-field" data-testid="live-photo-shot-group">
              <div class="lp-field__label">
                <span>{{ ut('k_shot_group_label') }}</span>
                <small>{{ shotGroupOn ? ut('k_shot_group_on_note') : ut('k_shot_group_off_note') }}</small>
              </div>
              <div class="lp-seg" role="group" :aria-label="ut('k_shot_group_label')">
                <button type="button" :class="{ 'is-on': !shotGroupOn }" @click="shotGroupOn = false">{{ ut('k_shot_group_off') }}</button>
                <button type="button" :class="{ 'is-on': shotGroupOn }" data-testid="live-photo-shot-group-on" @click="shotGroupOn = true">{{ ut('k_shot_group_on') }}</button>
              </div>
            </div>
            <div v-if="!styleReference && swapProduct" class="lp-field" data-testid="live-photo-placement-mode">
              <div class="lp-field__label">
                <span>{{ ut('k_ea69e69bf7ca') }}</span>
                <small>{{ selectedProductPoseRedrawn ? ut('k_b6b7615ec936') : ut('k_287f0a464925') }}</small>
              </div>
              <p v-if="selectedProductPoseRedrawn" class="lp-field__note" data-testid="live-photo-placement-auto-note">{{ ut('k_63c8f0897724') }}</p>
              <div v-else class="lp-seg" role="group" :aria-label="ut('k_ea69e69bf7ca')">
                <button type="button" :class="{ 'is-on': placementMode === 'auto' }" @click="setPlacementMode('auto')">{{ ut('k_8e8fab17d798') }}</button>
                <button type="button" :class="{ 'is-on': placementMode === 'confirm' }" @click="setPlacementMode('confirm')">{{ ut('k_d060fda4f1c4') }}</button>
              </div>
              <div v-if="cutoutCandidates.length" class="lp-cutout">
                <small>{{ ut('k_a1cf657d32a7') }}</small>
                <div class="lp-cutout__list">
                  <button type="button" class="lp-cutout__item lp-cutout__auto" :class="{ 'is-on': !selectedCutoutSource }" @click="cutoutSourcePath = ''">{{ ut('k_4afad877551a') }}</button>
                  <button
                    v-for="path in cutoutCandidates"
                    :key="path"
                    type="button"
                    class="lp-cutout__item"
                    :class="{ 'is-on': path === selectedCutoutSource }"
                    :title="fileNameOf(path)"
                    @click="cutoutSourcePath = path"
                  >
                    <img :src="previewSrc(path)" alt="" loading="lazy" decoding="async" />
                  </button>
                </div>
              </div>
            </div>

            <div class="lp-field" data-testid="live-photo-video-model">
              <div class="lp-field__label">
                <span>{{ ut('k_5c293e15cd0c') }}</span>
                <small v-if="selectedVideoModel?.note">{{ selectedVideoModel.note }}</small>
              </div>
              <!-- 没有可用模型：一般是视频平台还没填 Key（本地模式），告诉用户去哪里配 -->
              <div v-if="!videoModels.length && cloudSignedOut" class="lp-video-model-empty">
                <span>{{ ut('k_2c8c5dc49e75') }}</span>
                <button class="vg-btn vg-btn--sm" type="button" @click="router.push({ path: '/login', query: { next: route.fullPath } })">{{ ut('k_6c01b0cfd0e4') }}</button>
              </div>
              <div v-else-if="!videoModels.length" class="lp-video-model-empty">
                <span>{{ ut('k_eb0d4c75f980') }}</span>
                <button class="vg-btn vg-btn--sm" type="button" @click="router.push({ path: '/settings', query: { section: 'platforms' } })">{{ ut('k_1f2998c9c8d5') }}</button>
              </div>
              <div v-else class="lp-row lp-video-model">
                <UiModelSelect
                  v-model="selectedVideoModelId"
                  class="lp-video-model__model"
                  :groups="videoModelGroups"
                  searchable
                  :placeholder="ut('k_4ce0af19d1d9')"
                  @change="onVideoModelChange"
                />
                <UiModelSelect
                  v-if="selectedVideoModel"
                  v-model="videoDurationValue"
                  class="lp-video-model__duration"
                  :items="videoDurationItems"
                  :caption="ut('k_29d0552d2e4c')"
                  :disabled="videoDurationItems.length < 2"
                />
                <UiModelSelect
                  v-if="selectedVideoModel"
                  v-model="videoResolutionValue"
                  class="lp-video-model__resolution"
                  :items="videoResolutionItems"
                  :caption="ut('k_5f6ab300dd48')"
                  :disabled="videoResolutionItems.length < 2"
                />
              </div>
            </div>

            <div v-if="selectedVideoModel?.lastFrame" class="lp-field" data-testid="live-photo-video-last-frame">
              <div class="lp-field__label">
                <span>{{ ut('k_35b122414c8c') }}</span>
                <small v-if="styleReference">{{ ut('k_9daaca68f244') }}</small>
                <small v-else-if="selectedVideoZoomPercent">{{ ut('k_09ad8704fef8', [selectedVideoZoomPercent]) }}</small>
                <small v-else>{{ ut('k_5941d029407f') }}</small>
              </div>
              <div v-if="!styleReference" class="lp-seg" role="group" :aria-label="ut('k_4aacc75d54b0')">
                <button
                  v-for="option in videoZoomOptions"
                  :key="option"
                  type="button"
                  :class="{ 'is-on': selectedVideoZoomPercent === option }"
                  @click="setVideoZoomPercent(option)"
                >
                  {{ option ? `${option}%` : ut('k_1957f914e00e') }}
                </button>
              </div>
            </div>

            <div v-if="!styleReference" class="lp-field" data-testid="live-photo-video-close-up">
              <div class="lp-field__label">
                <span>{{ ut('k_e60d620a0cb3') }}</span>
                <small>{{ selectedVideoCloseUp ? ut('k_c37917fe15be') : ut('k_79f0c809b124') }}</small>
              </div>
              <div class="lp-seg" role="group" :aria-label="ut('k_e60d620a0cb3')">
                <button type="button" :class="{ 'is-on': selectedVideoCloseUp }" @click="setVideoCloseUp(true)">{{ ut('k_4afad877551a') }}</button>
                <button type="button" :class="{ 'is-on': !selectedVideoCloseUp }" @click="setVideoCloseUp(false)">{{ ut('k_97debfac7cf4') }}</button>
              </div>
              <small v-if="realLifeSettingsHint" class="lp-field__hint">{{ ut('k_0f71270d956e') }}</small>
            </div>

            <footer class="lp-card__foot">
              <span class="lp-safe"><ShieldCheck :size="14" />{{ !styleReference && !swapProduct ? ut('k_6841df2aeebc') : uiText.referenceSafe }}</span>
              <span v-if="planImageCount" class="lp-plan" data-testid="live-photo-plan">{{ planText }}</span>
              <button class="vg-btn vg-btn--primary vg-btn--lg" data-testid="live-photo-create-reference" type="button" :disabled="creatingReference || (styleReference ? !styleProductIds.length : !referenceImagePaths.length || !selectedProductId || !selectedProductReadyForLivePhoto)" @click="createReferenceItem">
                <LoaderCircle v-if="creatingReference" :size="16" class="vg-spin" />
                <Sparkles v-else :size="16" />
                {{ creatingReference ? t('livePhoto.actions.creating') : styleReference ? ut('k_c21e5e25db9a', [styleProductIds.length]) : `${uiText.createTaskPrefix} (${newTaskCount})` }}
              </button>
            </footer>
            </template>
          </article>
        </div>

        <div v-if="hitMode" class="lp-col">
          <article class="lp-card">
            <header class="lp-card__head">
              <span class="lp-num">2</span>
              <div class="lp-card__title">
                <h2>{{ ut('k_hit_cut_title') }}</h2>
                <p>{{ ut('k_hit_cut_note') }}</p>
              </div>
            </header>
            <ol class="lp-rules">
              <li v-for="n in 4" :key="n"><span>{{ n }}</span>{{ ut(`k_hit_cut_${n}`) }}</li>
            </ol>
            <footer class="lp-card__foot"><span class="lp-safe">{{ ut('k_hit_cut_where') }}</span></footer>
          </article>
        </div>
        <div v-else class="lp-col">
          <article class="lp-card">
            <header class="lp-card__head">
              <span class="lp-num">2</span>
              <div class="lp-card__title">
                <h2>{{ uiText.rulesTitle }}</h2>
                <p>{{ uiText.outputDesc }}</p>
              </div>
              <span class="vg-chip">{{ uiText.rulesVersion }}</span>
            </header>
            <ol class="lp-rules">
              <li><span>1</span>{{ uiText.ruleIdentity }}</li>
              <li><span>2</span>{{ uiText.ruleReplace }}</li>
              <li><span>3</span>{{ uiText.ruleMotion }}</li>
              <li><span>4</span>{{ uiText.rulePackage }}</li>
            </ol>
          </article>

          <article class="lp-card">
            <header class="lp-card__head">
              <span class="lp-num">3</span>
              <div class="lp-card__title">
                <h2>{{ t('livePhoto.workspace.promptVersion') }}</h2>
              </div>
              <div class="lp-seg" role="tablist">
                <button :class="{ 'is-on': promptKind === 'image' }" type="button" role="tab" :aria-selected="promptKind === 'image'" :disabled="promptVersionBusy" @click="switchPromptKind('image')">{{ t('promptKind.image') }}</button>
                <button :class="{ 'is-on': promptKind === 'video' }" type="button" role="tab" :aria-selected="promptKind === 'video'" :disabled="promptVersionBusy" @click="switchPromptKind('video')">{{ t('promptKind.video') }}</button>
              </div>
            </header>
            <div class="vg-form-grid">
              <label class="vg-field">
                <span class="vg-field__label">{{ t('livePhoto.workspace.promptVersion') }}</span>
                <select v-model="selectedPromptVersionId" class="vg-select" @change="selectPromptVersion(selectedPromptVersionId)">
                  <option v-for="version in promptVersions" :key="version.id" :value="version.id">
                    V{{ version.version }} · {{ version.name }}{{ version.active ? ` · ${t('livePhoto.workspace.activeVersion')}` : '' }}
                  </option>
                </select>
              </label>
              <label class="vg-field">
                <span class="vg-field__label">{{ t('livePhoto.workspace.versionName') }}</span>
                <input v-model="promptEditorName" class="vg-input" type="text" placeholder="Live Photo Product Replacement" />
              </label>
            </div>
            <label class="vg-field">
              <span class="vg-field__label">{{ t('livePhoto.workspace.promptContent') }}</span>
              <textarea v-model="promptEditorText" class="vg-textarea lp-prompt" rows="10" spellcheck="false" />
              <span v-if="promptKind === 'video'" class="vg-field__hint">{{ t('livePhoto.workspace.productRulesHint', { slot: '{product_rules}' }) }}</span>
            </label>
            <footer class="lp-card__foot">
              <button class="vg-btn vg-btn--sm vg-btn--ghost" type="button" :disabled="promptVersionBusy || !selectedPromptVersionId" @click="rollbackPromptVersion"><RefreshCcw :size="13" />{{ t('livePhoto.workspace.rollbackVersion') }}</button>
              <div class="lp-row">
                <button class="vg-btn vg-btn--sm" type="button" :disabled="promptVersionBusy || !promptEditorText.trim()" @click="createPromptVersion">{{ t('livePhoto.workspace.copyVersion') }}</button>
                <button class="vg-btn vg-btn--sm" type="button" :disabled="promptVersionBusy || !selectedPromptVersionId" @click="activatePromptVersion">{{ t('livePhoto.workspace.activateVersion') }}</button>
                <button class="vg-btn vg-btn--sm vg-btn--primary" type="button" :disabled="promptVersionBusy || !selectedPromptVersionId" @click="updatePromptVersion">{{ t('livePhoto.workspace.updateVersion') }}</button>
              </div>
            </footer>
          </article>
        </div>
      </section>

      <!-- ============ 库 / 导出 ============ -->
      <section v-else class="lp-card lp-card--flush lp-library">
        <header class="lp-toolbar">
          <label class="lp-check lp-toolbar__all">
            <input type="checkbox" :disabled="!filteredLibraryItems.length" :checked="!!selectedLibraryItems.length && selectedLibraryItems.length === filteredLibraryItems.length" :aria-label="t('livePhoto.workspace.selectFiltered')" :title="t('livePhoto.workspace.selectFiltered')" @change="toggleSelectAllFiltered" />
          </label>
          <nav class="lp-filters" :aria-label="uiText.libraryTitle">
            <button v-for="filterItem in libraryStatusFilters" :key="filterItem.key" type="button" class="lp-filter" :class="{ 'is-active': libraryFilter === filterItem.key }" :aria-pressed="libraryFilter === filterItem.key" @click="setLibraryFilter(filterItem.key)">{{ filterItem.label }}<em v-if="libraryFilterCount(filterItem.key) !== null">{{ libraryFilterCount(filterItem.key) }}</em></button>
          </nav>
          <div class="lp-seg" :aria-label="t('livePhoto.workspace.viewMode')">
            <button :class="{ 'is-on': libraryViewMode === 'grid' }" type="button" :aria-label="t('livePhoto.workspace.gridView')" :aria-pressed="libraryViewMode === 'grid'" @click="libraryViewMode = 'grid'"><Grid2x2 :size="14" /></button>
            <button :class="{ 'is-on': libraryViewMode === 'list' }" type="button" :aria-label="t('livePhoto.workspace.listView')" :aria-pressed="libraryViewMode === 'list'" @click="libraryViewMode = 'list'"><List :size="14" /></button>
          </div>
        </header>

        <!-- 批量操作：选中了，或有失败 / 暂停 / 运行中的任务时才出现 -->
        <div v-if="libraryStats.held || selectedLibraryIds.length || retryableFailedLibraryItems.length || pausedLibraryItems.length || runningLibraryItems.length" class="lp-selbar" :class="{ 'is-live': selectedLibraryIds.length }">
          <span v-if="selectedLibraryIds.length">{{ t('livePhoto.workspace.selected') }} <b class="vg-num">{{ selectedLibraryIds.length }}</b></span>
          <button v-if="libraryStats.held" class="vg-btn vg-btn--sm" data-testid="live-photo-next-batch" type="button" :disabled="nextBatchBusy" :title="ut('k_next_batch_hint')" @click="startNextBatch">
            <LoaderCircle v-if="nextBatchBusy" :size="13" class="vg-spin" /><Play v-else :size="13" />{{ ut('k_next_batch', [Math.min(LIVE_PHOTO_BATCH_SIZE, libraryStats.held), libraryStats.held]) }}
          </button>
          <button v-if="retryableFailedLibraryItems.length" class="vg-btn vg-btn--sm vg-btn--ghost" type="button" @click="retryFailedItems">
            <RefreshCcw :size="13" />{{ t('livePhoto.workspace.retryFailed') }} ({{ retryableFailedLibraryItems.length }})
          </button>
          <button v-if="pausedLibraryItems.length" class="vg-btn vg-btn--sm vg-btn--ghost" type="button" @click="resumePausedItems">
            <Play :size="13" />{{ t('livePhoto.workspace.resumePaused') }} ({{ pausedLibraryItems.length }})
          </button>
          <button v-if="runningLibraryItems.length" class="vg-btn vg-btn--sm vg-btn--ghost" type="button" @click="pauseRunningItems">
            <Pause :size="13" />{{ t('livePhoto.workspace.pauseRunning') }} ({{ runningLibraryItems.length }})
          </button>
          <span class="vg-toolbar__spacer" />
          <template v-if="selectedLibraryIds.length">
            <button v-if="subtitleRevertEligibleSelectedCount" class="vg-btn vg-btn--sm" type="button" @click="revertSelectedSubtitles">{{ t('livePhoto.workspace.revertSubtitles') }}</button>
            <button v-if="subtitleEligibleSelectedCount" class="vg-btn vg-btn--sm" type="button" @click="openBatchSubtitleDialog">
              <Captions :size="13" />{{ t('livePhoto.workspace.batchSubtitles') }} ({{ subtitleEligibleSelectedCount }})
            </button>
            <button class="vg-btn vg-btn--sm vg-btn--danger" type="button" @click="openBatchDelete">
              <Trash2 :size="13" />{{ t('livePhoto.workspace.batchDelete') }} ({{ selectedLibraryIds.length }})
            </button>
            <button v-if="mixableSelectedItems.length" class="vg-btn vg-btn--sm" data-testid="live-photo-send-to-mix" type="button" :disabled="mixMovingBusy" :title="ut('k_ec7210bb20bc')" @click="sendSelectedToMix">
              <LoaderCircle v-if="mixMovingBusy" :size="13" class="vg-spin" /><Scissors v-else :size="13" />{{ ut('k_3a75a646d904', [mixableSelectedItems.length]) }}
            </button>
            <button class="vg-btn vg-btn--sm vg-btn--primary" data-testid="live-photo-export-selected" type="button" :disabled="exporting" @click="exportSelected">
              <Package :size="13" />{{ exporting ? t('livePhoto.actions.exporting') : `${uiText.exportSelectedPrefix} (${selectedLibraryIds.length})` }}
            </button>
          </template>
        </div>

        <div v-if="!filteredLibraryItems.length" class="vg-empty lp-empty" data-testid="live-photo-empty">
          <span class="vg-empty__icon"><FolderOpen :size="22" /></span>
          <h3>{{ t('livePhoto.library.emptyTitle') }}</h3>
          <p>{{ t('livePhoto.library.emptyDesc') }}</p>
          <button class="vg-btn vg-btn--primary" type="button" @click="activeTab = 'reference'"><ImagePlus :size="15" />{{ uiText.tabReference }}</button>
        </div>

        <div v-else ref="libraryGrid" class="lp-items" :class="libraryViewMode === 'list' ? 'lp-items--list' : 'lp-items--grid'">
          <div v-if="libraryViewMode === 'list'" class="lp-list-head" aria-hidden="true">
            <span>{{ t('lpTask.list.task') }}</span><span>{{ t('lpTask.list.progress') }}</span><span>{{ t('lpTask.list.time') }}</span>
          </div>
          <LivePhotoTaskCard
            v-for="item in pagedLibraryItems"
            :key="item.id"
            :item="item"
            :caps="cardCaps(item)"
            :selected="selectedLibraryIds.includes(item.id)"
            :list="libraryViewMode === 'list'"
            :time="formatTime(item.updatedAt)"
            @action="onTaskAction(item, $event)"
          />
        </div>

        <!-- 右下角有悬浮的「任务日志」按钮，翻页放左边，避免被挡住 -->
        <footer v-if="filteredLibraryItems.length" class="lp-pager" data-testid="live-photo-pager">
          <ChPager
            :total="libraryTotal || filteredLibraryItems.length"
            :page="libraryPage"
            :page-size="libraryPageSize"
            :page-sizes="libraryPageSizes"
            @update:page="goToLibraryPage"
            @update:page-size="libraryPageSize = $event"
          />
        </footer>
      </section>
    </div>

    <MaterialPickerDialog
      v-model:selected="selectedMaterialImageIds"
      :open="materialPickerOpen"
      :items="materialPickerItems"
      :title="uiText.materialLibrarySelect"
      :confirm-label="uiText.materialLibraryAddSelected"
      :empty-text="uiText.materialLibraryEmpty"
      test-id-prefix="live-photo"
      @close="closeMaterialPicker"
      @confirm="appendMaterialImagesAsReferences"
    />

    <div
      v-if="livePhotoRetrySettingsOpen"
      class="vg-scope vg-backdrop lp-dialog-backdrop"
      @click.self="!livePhotoSettingsBusy && (livePhotoRetrySettingsOpen = false)"
    >
      <section class="vg-dialog lp-retry-dialog" role="dialog" aria-modal="true" aria-labelledby="live-photo-retry-settings-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><RefreshCcw /></span>
            <div>
              <h2 id="live-photo-retry-settings-title">{{ t('livePhoto.workspace.retrySettingsTitle') }}</h2>
              <p>{{ t('livePhoto.workspace.retrySettingsDesc') }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :disabled="livePhotoSettingsBusy" :aria-label="t('common.close')" @click="livePhotoRetrySettingsOpen = false">
            <X :size="20" />
          </button>
        </header>
        <div class="vg-dialog__body">
          <div class="live-photo-retry-settings-hero">
            <div class="live-photo-retry-settings-icon"><RefreshCcw class="h-5 w-5" /></div>
            <div>
              <span>{{ t('livePhoto.workspace.retryAutomaticRecovery') }}</span>
              <strong>{{ livePhotoSettings.retryLimit ?? 0 }} {{ t('livePhoto.workspace.retryAttemptUnit') }}</strong>
              <small>{{ t('livePhoto.workspace.retryManualOnly') }}</small>
            </div>
          </div>
          <div class="lp-retry-dialog__fields">
            <label class="live-photo-retry-settings-field">
              <div>
                <span>{{ t('livePhoto.workspace.retryMaximum') }}</span>
                <small>{{ t('livePhoto.workspace.retryRangeHint') }}</small>
              </div>
              <div class="live-photo-retry-settings-input">
                <input v-model.number="livePhotoSettings.retryLimit" type="number" min="0" max="20" step="1" inputmode="numeric" />
                <span>{{ t('livePhoto.workspace.retryAttemptUnit') }}</span>
              </div>
            </label>
            <label class="live-photo-retry-settings-field">
              <div>
                <span>{{ ut('k_1fd9f8559e01') }}</span>
                <small>{{ ut('k_243bd616f362') }}</small>
              </div>
              <div class="live-photo-retry-settings-input">
                <input v-model.number="livePhotoSettings.pasteStillCount" data-testid="live-photo-paste-still-count" type="number" min="1" max="6" step="1" inputmode="numeric" />
                <span>{{ ut('k_9273cc90ea18') }}</span>
              </div>
            </label>
          </div>
        </div>
        <footer class="vg-dialog__foot">
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" :disabled="livePhotoSettingsBusy" @click="livePhotoRetrySettingsOpen = false">{{ t('common.cancel') }}</button>
            <button class="vg-btn vg-btn--primary" type="button" :disabled="livePhotoSettingsBusy" @click="saveLivePhotoSettings(true)">
              {{ livePhotoSettingsBusy ? t('livePhoto.workspace.saving') : t('livePhoto.workspace.retrySave') }}
            </button>
          </div>
        </footer>
      </section>
    </div>

    <LivePhotoTaskDetail
      v-if="detailDialogOpen && detailDialogItem"
      :item="detailDialogItem"
      :caps="{ ...cardCaps(detailDialogItem), videoPath: livePhotoDisplayVideoPath(detailDialogItem) }"
      :file-src="previewSrc"
      :format-time="formatTime"
      @close="closeTaskDetail"
      @action="onTaskAction(detailDialogItem, $event)"
      @open="openPath"
      @reveal="showPath"
    />

    <div v-if="videoDialogItem" class="vg-scope vg-backdrop lp-dialog-backdrop" @click.self="closeVideoDialog">
      <section class="vg-dialog vg-dialog--wide lp-video-dialog" role="dialog" aria-modal="true" :aria-label="t('autoUi.k_1bb36d91a68c')">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Film /></span>
            <div>
              <h2>{{ videoDialogItem.sourceShotLabel || videoDialogItem.productSnapshot?.name || t('autoUi.k_9609fccf1585') }}</h2>
              <p>{{ itemHasAppliedSubtitle(videoDialogItem) ? t('autoUi.k_6d27a746c36c') : t('autoUi.k_1a73a0bbb20c') }} · {{ formatTime(videoDialogItem.createdAt) }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :disabled="subtitleDialogBusy" :aria-label="t('autoUi.k_03a55b6d4114')" @click="closeVideoDialog">
            <X :size="20" />
          </button>
        </header>
        <div class="vg-dialog__body lp-video-dialog__body">
          <video
            class="live-photo-video-dialog__player"
            controls
            autoplay
            playsinline
            preload="metadata"
            :src="previewSrc(livePhotoDisplayVideoPath(videoDialogItem))"
          ></video>
        </div>
        <footer class="vg-dialog__foot">
          <span class="lp-video-dialog__meta">{{ fileNameOf(livePhotoDisplayVideoPath(videoDialogItem)) }} · {{ liveTaskStatusLabel(videoDialogItem) }}</span>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" :disabled="subtitleDialogBusy" @click="openSingleSubtitleDialog(videoDialogItem)">
              <Captions :size="16" /> {{ t('autoUi.k_9475af4a63e9') }}
            </button>
            <button
              v-if="itemHasAppliedSubtitle(videoDialogItem)"
              class="vg-btn"
              type="button"
              :disabled="subtitleDialogBusy"
              @click="revertSubtitleFromItem(videoDialogItem)"
            >
              <RefreshCcw :size="16" /> {{ t('autoUi.k_6d32dea55ea6') }}
            </button>
            <button class="vg-btn vg-btn--primary" type="button" :disabled="subtitleDialogBusy" @click="closeVideoDialog">{{ t('autoUi.k_6c14bd7f6f9e') }}</button>
          </div>
        </footer>
      </section>
    </div>

    <!-- 批量添加字幕：和「视频批量字幕」同一套标题 / 样式 / 实时预览 -->
    <SubtitleStudioDialog
      :open="subtitleDialogOpen"
      :mode="subtitleDialogMode"
      :count="subtitleTargetIds.length"
      :busy="subtitleDialogBusy"
      :preview-image="filteredLibraryItems.find((item) => subtitleTargetIds.includes(item.id))?.posterPath || ''"
      @close="closeSubtitleDialog"
      @submit="onSubtitleDialogSubmit"
    >
      <template #actions>
        <button
          v-if="subtitleDialogMode === 'single' && subtitleDialogItem && itemHasAppliedSubtitle(subtitleDialogItem)"
          type="button"
          class="vg-btn"
          :disabled="subtitleDialogBusy"
          @click="revertSubtitleFromItem(subtitleDialogItem)"
        >{{ t('autoUi.k_5d2a55f19c91') }}</button>
      </template>
    </SubtitleStudioDialog>

    <ProductPlacementDialog
      v-if="placementDialogItem"
      :item-id="placementDialogItem.id"
      :title="placementDialogItem.productSnapshot?.name"
      :preview-src="previewSrc"
      @close="placementDialogItem = null"
      @confirmed="onPlacementConfirmed"
    />
    <RegenerateVideoDialog
      v-if="regenerateDialogItem"
      :item="regenerateDialogItem"
      :models="videoModels"
      :groups="videoModelGroups"
      :fallback-model-id="selectedVideoModelId"
      :busy="regenerateBusy"
      @close="regenerateDialogItem = null"
      @confirm="(choice) => regenerateDialogItem && regenerateWithChoice(regenerateDialogItem, choice)"
    />
    <StillPickDialog
      v-if="stillPickDialogItem"
      :item-id="stillPickDialogItem.id"
      :title="stillPickDialogItem.productSnapshot?.name"
      :preview-src="previewSrc"
      @close="stillPickDialogItem = null"
      @picked="(updated) => onStillPicked(updated, false)"
      @regenerated="(updated) => onStillPicked(updated, true)"
    />
    <div v-if="replacementRegionDialogOpen && replacementRegionDialogItem" class="vg-scope vg-backdrop" @click.self="!replacementRegionBusy && closeReplacementRegionEditor()">
      <section class="vg-dialog vg-dialog--wide lp-region-dialog" role="dialog" aria-modal="true" aria-labelledby="lp-region-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><ScanLine /></span>
            <div>
              <h2 id="lp-region-title">{{ t('autoUi.k_329d5e81ce23') }}</h2>
              <p>{{ replacementRegionDialogItem.productSnapshot?.name || replacementRegionDialogItem.id }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :aria-label="t('autoUi.k_6c14bd7f6f9e')" :disabled="replacementRegionBusy" @click="closeReplacementRegionEditor"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body lp-region-dialog__body">
        <div
          ref="replacementRegionStage"
          class="replacement-region-stage"
          @pointerdown.self="beginReplacementRegionInteraction($event, 'draw')"
          @pointermove="updateReplacementRegionInteraction"
          @pointerup="endReplacementRegionInteraction"
          @pointercancel="endReplacementRegionInteraction"
        >
          <img :src="previewSrc(replacementRegionDialogItem.referenceImagePath)" alt="replacement region source" draggable="false" />
          <div
            class="replacement-region-box"
            :style="replacementRegionStyle()"
            @pointerdown.stop="beginReplacementRegionInteraction($event, 'move')"
          >
            <span
              v-for="corner in replacementRegionCorners"
              :key="corner"
              class="replacement-region-handle"
              :class="`is-${corner}`"
              @pointerdown.stop="beginReplacementRegionInteraction($event, 'resize', corner)"
            ></span>
          </div>
        </div>
        </div>
        <footer class="vg-dialog__foot">
          <div class="replacement-region-dialog__meta">
            <span>{{ t('autoUi.k_223bacf5d4b9') }} {{ replacementRegionDialogItem.replacementRegion?.revision || 0 }}</span>
            <span>{{ Math.round(replacementRegionDraft.width * 100) }}% x {{ Math.round(replacementRegionDraft.height * 100) }}%</span>
          </div>
          <div class="vg-dialog__foot-actions">
            <button type="button" class="vg-btn" :disabled="replacementRegionBusy" @click="closeReplacementRegionEditor">{{ t('autoUi.k_4d0b4688c787') }}</button>
            <button type="button" class="vg-btn vg-btn--primary" :disabled="replacementRegionBusy" @click="saveReplacementRegionAndRetry">
              <LoaderCircle v-if="replacementRegionBusy" :size="16" class="animate-spin" /><ScanLine v-else :size="16" />
              {{ replacementRegionBusy ? t('autoUi.k_d70d425039f2') : t('autoUi.k_c33516da3121') }}
            </button>
          </div>
        </footer>
      </section>
    </div>

    <BatchDeleteDialog
      :open="batchDeleteOpen"
      :count="selectedLibraryIds.length"
      :busy="batchDeleteBusy"
      @close="batchDeleteOpen = false"
      @confirm="confirmBatchDelete"
    />

    <ProductSelectDialog
      :open="productPickerOpen"
      :products="products"
      :selected-id="selectedProductId"
      @close="productPickerOpen = false"
      @select="selectedProductId = $event"
    />
    <ProductSelectDialog
      :open="styleProductPickerOpen"
      :products="products"
      multiple
      :selected-ids="styleProductIds"
      :disabled-reason="livePhotoProductBlockedReason"
      @close="styleProductPickerOpen = false"
      @select-many="styleProductIds = $event"
    />

    <RuntimeLogDialog
      v-model="runtimeDialogOpen"
      :logs="runtimeLogs"
      :title="runtimeDialogTitle || t('autoUi.k_a8ce402665f3')"
      :description="t('autoUi.k_bd11660cb06b')"
      :hint="t('autoUi.k_7ca26501dd28')"
      :fab-label="t('autoUi.k_e29c909bf39f')"
    />
  </div>
</template>

<style scoped src="./LivePhotoGeneratorView.css"></style>
