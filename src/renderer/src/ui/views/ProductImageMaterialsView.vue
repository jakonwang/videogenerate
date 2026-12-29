<script setup lang="ts">
import { vFloatMenu } from '@/lib/floatMenu'
import { ut } from '@/lib/uiText'
import { askConfirm } from '@/lib/askUser'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useFullRowPaging } from '@/lib/fullRowPage'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { openAssetLibraryPicker } from '@/lib/assetLibraryPicker'
import { droppedPaths } from '@/lib/droppedFiles'
import {
  Boxes,
  Check,
  CircleCheck,
  CloudUpload,
  Download,
  Eye,
  FileVideo,
  Film,
  FolderOpen,
  Image as ImageIcon,
  ImagePlus,
  Images,
  Layers,
  Link2,
  ListPlus,
  LoaderCircle,
  MoreHorizontal,
  RefreshCcw,
  RotateCcw,
  Trash2,
  TriangleAlert,
  Wand2,
  WandSparkles,
  X,
} from 'lucide-vue-next'
import KmPageHead from '../components/km/KmPageHead.vue'
import KmPager from '../components/km/KmPager.vue'
import KmStatusFilter from '../components/km/KmStatusFilter.vue'
import KmTabs from '../components/km/KmTabs.vue'
import ToolActionBar from '../components/tools/ToolActionBar.vue'
import ProductPickField from '../components/ProductPickField.vue'
import VideoPreviewModal from '../components/VideoPreviewModal.vue'
import CategorySelect from '../components/product/CategorySelect.vue'
import { productCategoryLabel, productCategoryOptions } from '../../../../shared/productCategories'
import MaterialTile from '../components/product-materials/MaterialTile.vue'
import SceneSwapForm from '../components/product-materials/SceneSwapForm.vue'
import SceneSwapRecords from '../components/product-materials/SceneSwapRecords.vue'
import { useSceneSwapJobs, type SwapSource } from '../components/product-materials/sceneSwapJobs'
// The page brings its own stylesheet so the web version (which reuses this page) gets it too.
import '@/design-system/product-materials.css'
import { vNeed } from '@/lib/teamNeed'

type Category = string
type UsageStatus = 'unused' | 'used'

type BatchItem = {
  id: string
  category: Category
  status: 'queued' | 'processing' | 'completed' | 'partial_failed' | 'failed'
  totalVideos: number
  completedVideos: number
  failedVideos: number
  generatedImageCount: number
  currentSourceVideoPath?: string
  lastError?: string
  sourceItems: Array<{
    id: string
    sourceVideoPath: string
    sourceVideoName: string
    status: 'queued' | 'processing' | 'completed' | 'failed'
    generatedCount: number
    skippedCount: number
    error?: string
  }>
  updatedAt: number
}

type MaterialItem = {
  id: string
  category: Category
  sourceVideoName: string
  sourceVideoPath: string
  segmentIndex: number
  frameTimeSec: number
  localImagePath: string
  qiniuUrl: string
  materialOrigin?: 'original' | 'derived'
  derivedFromMaterialId?: string
  derivedVariantIndex?: number
  usageStatus: UsageStatus
  boundProductId?: string
  createdAt: number
}

type ProductItem = {
  id: string
  name: string
  type: string
  coverImagePath?: string
}

type ParserVideoItem = {
  id: string
  shareUrl: string
  videoId: string
  title?: string
  author?: string
  localVideoPath?: string
  thumbnailPath?: string
  status: 'processing' | 'completed' | 'failed'
  error?: string
  usedStatus: 'unused' | 'used'
  updatedAt: number
}

const { locale } = useI18n()
const router = useRouter()
const DESKTOP_USER_ID = 'desktop-local'
const ASSET_USAGE_PLUGIN = 'product-image-materials'

const activeTab = ref<'batch' | 'swap' | 'library'>('batch')
/** 换场景的原图从哪来：本地图片 / 拆解图 / 换景图 */
const swapSource = ref<'upload' | 'frames' | 'derived'>('upload')
/** 图片库看哪一类 */
const libraryKind = ref<'frames' | 'derived'>('derived')
const batchSourceMode = ref<'upload' | 'downloaded'>('upload')
const categories = ref<Category[]>(productCategoryOptions())
const selectedCategory = ref<Category>('general')
const pickedVideos = ref<string[]>([])
const parserVideos = ref<ParserVideoItem[]>([])
const selectedParserVideoIds = ref<string[]>([])
const batches = ref<BatchItem[]>([])
const materials = ref<MaterialItem[]>([])
const products = ref<ProductItem[]>([])
const filterCategory = ref<Category>('all')
const filterUsageStatus = ref<'all' | UsageStatus>('all')
const libraryPage = ref(1)
const backgroundPage = ref(1)
const parserVideoPage = ref(1)
const MATERIAL_PAGE_SIZES = [24, 32, 48, 64]
const materialPageBase = ref(24)
const libraryGrid = ref<HTMLElement | null>(null)
const backgroundGrid = ref<HTMLElement | null>(null)
const parserVideoGrid = ref<HTMLElement | null>(null)
const { pageSize: libraryPageSize, sizes: libraryPageSizes } = useFullRowPaging({ grid: libraryGrid, page: libraryPage, base: materialPageBase, choices: MATERIAL_PAGE_SIZES })
const { pageSize: backgroundPageSize, sizes: backgroundPageSizes } = useFullRowPaging({ grid: backgroundGrid, page: backgroundPage, base: materialPageBase, choices: MATERIAL_PAGE_SIZES })
const { pageSize: parserVideoPageSize, sizes: parserVideoPageSizes } = useFullRowPaging({ grid: parserVideoGrid, page: parserVideoPage, base: ref(12), choices: [8, 12, 16, 24] })
const selectedMaterialIds = ref<string[]>([])
const imageCategory = ref<Category>('general')
const sourceImagePaths = ref<string[]>([])
function fileBaseName(path: string) { return path.split(/[\\/]/).pop() || '' }
function filePreviewSrc(path: string) { return `vg://file?path=${encodeURIComponent(path)}` }
const selectedBackgroundMaterialIds = ref<string[]>([])
const loading = ref(false)
const submitting = ref(false)
const actionBusyId = ref('')
/** 图片卡右上角「更多」菜单当前打开的是哪张 */
const moreMenuId = ref('')
const errorText = ref('')
const notice = ref('')
const previewOpen = ref(false)
const previewSrc = ref<string | null>(null)
const previewTitle = ref('')
let refreshTimer: ReturnType<typeof setInterval> | null = null
let loadAllInFlight = false

const copy = computed(() => {
  if (locale.value === 'vi-VN') {
    return {
      pluginName: 'Tach anh doi canh',
      kicker: 'Kho vat lieu hinh anh san pham',
      title: 'Xu ly hang loat, quan ly hieu qua',
      subtitle: 'Tach video theo loat, lay khung hinh giua an toan, tai len Qiniu va duy tri thu vien anh co the tai su dung.',
      batches: 'Lo batch',
      materials: 'Vat lieu',
      processingCount: 'Dang xu ly',
      completedCount: 'Hoan thanh',
      workspace: 'Khong gian lam viec',
      workspaceHint: 'Tach video thanh anh, doi boi canh cho anh san pham',
      batchTab: 'Tach anh tu video',
      imageToImageTab: 'Anh sang anh',
      libraryTab: 'Thu vien vat lieu',
      queue: 'Hang doi xu ly',
      queueDesc: 'Tien trinh duoc tiep tuc tu dong va lam moi sau moi 4 giay.',
      category: 'Danh muc',
      uploadMyVideo: 'Tu tai video',
      pickVideos: 'Chon video',
      pickAssetVideos: 'Chon tu thu vien',
      queueBatch: 'Them vao hang doi',
      noDownloadedVideosSelected: 'Chua chon video da tai.',
      noDownloadedVideos: 'Chua co video da tai hoan tat. Hay dung plugin Tai video truoc.',
      downloadedVideo: 'Video da tai',
      backPlugin: 'Quay lai plugin',
      refresh: 'Lam moi',
      loadingBatches: 'Dang tai batch...',
      noBatches: 'Chua co batch.',
      retryFailed: 'Thu lai muc loi',
      materialLibrary: 'Thu vien vat lieu',
      materialLibraryDesc: 'Xem vat lieu theo dang album va quan ly nhanh tung anh.',
      materialLibraryHint: 'Man hinh rong hien 8 cot.',
      status: 'Trang thai',
      all: 'Tat ca',
      unused: 'Chua dung',
      used: 'Da dung',
      noMaterials: 'Khong co vat lieu nao phu hop bo loc hien tai.',
      segment: 'Canh',
      preview: 'Xem',
      openUrl: 'Mo lien ket',
      showFile: 'Hien tep',
      more: 'Them',
      bindProduct: 'Lien ket san pham',
      unbound: 'Chua lien ket',
      deleteMaterial: 'Xoa',
      deleteConfirm: 'Ban chac chan muon xoa anh vat lieu nay?',
      deleted: 'Da xoa anh vat lieu.',
      createdQueued: 'Da tao batch va dua vao hang doi.',
      selectSourceVideos: 'Chon video nguon',
      videoFilter: 'Video',
      footer: 'On dinh / xu ly loat / tu dong tiep tuc / quan ly nhanh',
    }
  }

  if (locale.value === 'zh-CN') {
    return {
      pluginName: '拆图换景',
      kicker: '商品图片素材库',
      title: ut('k_dcb4de1d0330'),
      subtitle: ut('k_10abdf5ae531'),
      batches: '批次',
      materials: '素材',
      processingCount: '处理中',
      completedCount: '已完成',
      workspace: '工作区',
      workspaceHint: '把视频拆成图片，给商品图换场景',
      batchTab: '视频拆图',
      imageToImageTab: '\u56fe\u751f\u56fe',
      libraryTab: '素材库',
      queue: '处理队列',
      queueDesc: '应用启动后会自动续跑，每 4 秒刷新一次状态。',
      category: '分类',
      segmentTime: '分镜时长（秒）',
      segmentHint: '建议 2-5 秒，过短增加数量，过长影响节奏。',
      uploadMyVideo: '上传我的视频',
      pickVideos: '选择视频',
      pickAssetVideos: '从素材库选择',
      queueBatch: '加入队列',
      noDownloadedVideosSelected: '暂未选择已下载视频。',
      noDownloadedVideos: '暂无已完成下载的视频，请先使用视频解析下载插件。',
      downloadedVideo: '已下载视频',
      backPlugin: '返回插件',
      refresh: '刷新',
      loadingBatches: '正在加载批次...',
      noBatches: '暂无批次。',
      retryFailed: '重试失败项',
      materialLibrary: '素材库',
      materialLibraryDesc: '以相册墙方式浏览素材，并直接进行单张管理。',
      materialLibraryHint: '宽屏下按 8 列相册布局显示',
      status: '状态',
      all: '全部',
      unused: '未使用',
      used: '已使用',
      noMaterials: '当前筛选条件下没有素材。',
      segment: '分镜',
      preview: '查看',
      openUrl: '打开链接',
      showFile: '显示文件',
      more: '更多',
      bindProduct: '绑定商品',
      unbound: '未绑定',
      deleteMaterial: '删除',
      deleteConfirm: '确定要删除这张素材图片吗？',
      deleted: '素材已删除。',
      createdQueued: '批次已创建，并已加入处理队列。',
      selectSourceVideos: '选择源视频',
      videoFilter: '视频',
      footer: '安全稳定 / 批量处理 / 自动续跑 / 快速高效',
    }
  }

  return {
    pluginName: 'Frames & Scenes',
    kicker: 'Product Image Materials',
    title: 'Batch processing, efficient management',
    subtitle: 'Split videos in batches, extract safe middle frames, upload to Qiniu, and maintain a reusable image-material library.',
    batches: 'Batches',
    materials: 'Materials',
    processingCount: 'Processing',
    completedCount: 'Completed',
    workspace: 'Workspace',
    workspaceHint: 'Split videos into pictures and swap the scene of product photos',
    batchTab: 'Split Video',
    imageToImageTab: 'Image to Image',
    libraryTab: 'Material Library',
    queue: 'Processing Queue',
    queueDesc: 'Processing resumes automatically and refreshes every 4 seconds.',
    category: 'Category',
    segmentTime: 'Segment Time (sec)',
    segmentHint: 'Use 2-5 seconds to balance volume and pacing.',
    uploadMyVideo: 'Upload My Video',
    pickVideos: 'Pick Videos',
    pickAssetVideos: 'Choose From Library',
    queueBatch: 'Queue Batch',
    noDownloadedVideosSelected: 'No downloaded videos selected.',
    noDownloadedVideos: 'No completed downloaded videos yet. Use the Video Parser Download plugin first.',
    downloadedVideo: 'Downloaded video',
    backPlugin: 'Back to Plugins',
    refresh: 'Refresh',
    loadingBatches: 'Loading batches...',
    noBatches: 'No batches yet.',
    retryFailed: 'Retry Failed',
    materialLibrary: 'Material Library',
    materialLibraryDesc: 'Browse materials like an album wall and manage each image inline.',
    materialLibraryHint: 'Shows 8 columns on wide screens.',
    status: 'Status',
    all: 'All',
    unused: 'Unused',
    used: 'Used',
    noMaterials: 'No materials matched the current filters.',
    segment: 'Segment',
    preview: 'View',
    openUrl: 'Open URL',
    showFile: 'Show File',
    more: 'More',
    bindProduct: 'Bind Product',
    unbound: 'Unbound',
    deleteMaterial: 'Delete',
    deleteConfirm: 'Delete this material image?',
    deleted: 'Material deleted.',
    createdQueued: 'Batch created and queued.',
    selectSourceVideos: 'Select source videos',
    videoFilter: 'Video',
    footer: 'Stable / Batch-ready / Auto-resume / High efficiency',
  }
})

const libraryBatchCopy = computed(() => {
  if (locale.value === 'vi-VN') {
    return {
      selectAll: 'Chon tat ca',
      clearSelection: 'Bo chon',
      selectedCount: 'Da chon',
      exportSelected: 'Xuat da chon',
      exportSuccess: 'Da xuat anh vat lieu.',
      exportPickDir: 'Chon thu muc xuat anh vat lieu',
    }
  }
  if (locale.value === 'zh-CN') {
    return {
      selectAll: '全选',
      clearSelection: '清空选择',
      selectedCount: '已选择',
      exportSelected: '批量导出',
      exportSuccess: '素材已导出。',
      exportPickDir: '选择素材导出文件夹',
    }
  }
  return {
    selectAll: 'Select All',
    clearSelection: 'Clear',
    selectedCount: 'Selected',
    exportSelected: 'Export Selected',
    exportSuccess: 'Materials exported.',
    exportPickDir: 'Choose material export folder',
  }
})

const batchDeleteCopy = computed(() => {
  if (locale.value === 'vi-VN') {
    return {
      action: 'Xoa da chon',
      confirm: 'Ban chac chan muon xoa cac anh vat lieu da chon?',
      success: 'Da xoa cac anh vat lieu da chon.',
    }
  }
  if (locale.value === 'zh-CN') {
    return {
      action: '批量删除',
      confirm: '确定要删除已选择的素材图片吗？',
      success: '已批量删除所选素材图片。',
    }
  }
  return {
    action: 'Delete Selected',
    confirm: 'Delete the selected material images?',
    success: 'Selected materials deleted.',
  }
})

const generationCopy = computed(() => {
  if (locale.value === 'vi-VN') {
    return {
      tab: 'Thu vien anh tach video',
      desc: 'Hien thi anh nguon va anh cat tu video de tiep tuc tao anh phai sinh hang loat.',
      hint: 'Anh duoc tao moi se vao thu vien anh phai sinh va khong tron vao danh sach anh nguon.',
      materialCount: 'So anh tao moi moi nguon',
      generate: 'Tao anh phai sinh',
      sourceOnly: 'Chon tat ca anh nguon hien tai',
      clearSelection: 'Bo chon',
      selected: 'Da chon',
      totalOutput: 'Tong dau ra',
      original: 'Anh goc',
      derived: 'Anh doi canh',
      derivedFrom: 'Tu',
      success: 'Da tao anh phai sinh:',
    }
  }
  if (locale.value === 'zh-CN') {
    return {
      tab: '\u89c6\u9891\u62c6\u89e3\u56fe\u7247\u5e93',
      desc: '\u6d4f\u89c8\u89c6\u9891\u62c6\u89e3\u5f97\u5230\u7684\u6e90\u56fe\uff0c\u9009\u62e9\u7d20\u6750\u751f\u6210\u884d\u751f\u56fe\u3002',
      hint: '\u65b0\u751f\u6210\u7684\u56fe\u7247\u4f1a\u8fdb\u5165\u300c\u884d\u751f\u56fe\u7d20\u6750\u5e93\u300d\uff0c\u4e0d\u518d\u4e0e\u6e90\u56fe\u6df7\u663e\u3002',
      materialCount: '\u6bcf\u5f20\u6e90\u56fe\u751f\u6210\u6570\u91cf',
      generate: '\u751f\u6210\u884d\u751f\u56fe',
      sourceOnly: '\u5168\u9009\u5f53\u524d\u6e90\u56fe',
      clearSelection: '\u6e05\u7a7a\u9009\u62e9',
      selected: '\u5df2\u9009',
      totalOutput: '\u603b\u8f93\u51fa',
      original: '原图',
      derived: '换景图',
      derivedFrom: '来自',
      success: '换景图已生成：',
    }
  }
  return {
    tab: 'Video Breakdown Image Library',
    desc: 'Show source images and video-cut frames here, then batch generate derived images from them.',
    hint: 'New outputs go into the derived library and no longer mix with source images.',
    materialCount: 'Variants per source image',
    generate: 'Generate Derived Images',
    sourceOnly: 'Select all visible source images',
    clearSelection: 'Clear Selection',
    selected: 'Selected',
    totalOutput: 'Total Output',
    original: 'Original',
    derived: 'New-scene image',
    derivedFrom: 'From',
    success: 'Derived images generated:',
  }
})

const promptUi = computed(() => {
  if (locale.value === 'zh-CN') return {
    title: '\u751f\u6210\u63d0\u793a\u8bcd\u7248\u672c', version: '\u63d0\u793a\u8bcd\u7248\u672c', name: '\u7248\u672c\u540d\u79f0', content: '\u63d0\u793a\u8bcd\u5185\u5bb9', update: '\u4fdd\u5b58\u66f4\u65b0', copy: '\u590d\u5236\u4e3a\u65b0\u7248\u672c', activate: '\u542f\u7528\u7248\u672c', rollback: '\u56de\u6eda\u4e3a\u65b0\u7248\u672c', active: '\u5df2\u542f\u7528',
    source: '\u6e90\u56fe\u7247', assetLibrary: '\u4ece\u7d20\u6750\u5e93\u9009\u56fe', localUpload: '\u672c\u5730\u9009\u56fe', clearSource: '\u6e05\u9664\u6e90\u56fe', sourceHint: '\u652f\u6301 JPG\u3001PNG \u548c WEBP', category: '\u5546\u54c1\u5206\u7c7b', count: '\u751f\u6210\u6570\u91cf', generate: '\u751f\u6210\u884d\u751f\u56fe', empty: '\u5c1a\u672a\u9009\u62e9\u56fe\u7247',
    pickSourceTitle: '\u9009\u62e9\u6e90\u56fe\u7247', imageFilter: '\u56fe\u7247', saved: '\u63d0\u793a\u8bcd\u7248\u672c\u5df2\u4fdd\u5b58\u3002', activated: '\u63d0\u793a\u8bcd\u7248\u672c\u5df2\u542f\u7528\u3002', restored: '\u63d0\u793a\u8bcd\u7248\u672c\u5df2\u56de\u6eda\u4e3a\u65b0\u7684\u542f\u7528\u7248\u672c\u3002',
  }
  if (locale.value === 'vi-VN') return {
    title: 'Phien ban cau lenh', version: 'Phien ban', name: 'Ten phien ban', content: 'Noi dung cau lenh', update: 'Luu cap nhat', copy: 'Sao chep thanh phien ban moi', activate: 'Kich hoat', rollback: 'Khoi phuc thanh phien ban moi', active: 'Dang dung',
    source: 'Anh nguon', assetLibrary: 'Chon tu thu vien', localUpload: 'Chon anh tren may', clearSource: 'Xoa anh nguon', sourceHint: 'Ho tro JPG, PNG va WEBP', category: 'Danh muc san pham', count: 'So luong dau ra', generate: 'Tao anh phai sinh', empty: 'Chua chon anh',
    pickSourceTitle: 'Chon anh nguon', imageFilter: 'Hinh anh', saved: 'Da luu phien ban cau lenh.', activated: 'Da kich hoat phien ban cau lenh.', restored: 'Da khoi phuc thanh phien ban moi.',
  }
  return {
    title: 'Generation Prompt Versions', version: 'Prompt Version', name: 'Version Name', content: 'Prompt Content', update: 'Save Update', copy: 'Copy as New Version', activate: 'Activate Version', rollback: 'Rollback as New Version', active: 'Active',
    source: 'Source Image', assetLibrary: 'Choose From Asset Library', localUpload: 'Choose Local Image', clearSource: 'Clear Source Image', sourceHint: 'Supports JPG, PNG, and WEBP', category: 'Product Category', count: 'Output Count', generate: 'Generate Derived Images', empty: 'No image selected',
    pickSourceTitle: 'Select Source Image', imageFilter: 'Images', saved: 'Prompt version saved.', activated: 'Prompt version activated.', restored: 'Prompt version restored as a new active version.',
  }
})

/** Labels introduced by the redesigned layout. */
const uiText = computed(() => {
  if (locale.value === 'zh-CN') return {
    remove: '移除', history: '最近批次', imagesUnit: '张图',
    queueEmpty: '在左侧选择视频并加入队列，处理进度会在这里实时更新。',
    sourceEmpty: '先在「视频拆图」里拆视频，拆出来的图片会出现在这里。',
    clearAll: '清空', addMore: '继续添加', sourceMultiHint: '可一次选择多张',
  }
  if (locale.value === 'vi-VN') return {
    remove: 'Bo', history: 'Batch gan day', imagesUnit: 'anh',
    queueEmpty: 'Chon video ben trai va them vao hang doi; tien trinh se cap nhat tai day.',
    sourceEmpty: 'Hay tach video truoc; anh tach ra se hien thi tai day.',
    clearAll: 'Xoa het', addMore: 'Them anh', sourceMultiHint: 'Co the chon nhieu anh',
  }
  return {
    remove: 'Remove', history: 'Recent batches', imagesUnit: 'images',
    queueEmpty: 'Pick videos on the left and queue them; progress updates here automatically.',
    sourceEmpty: 'Break down a video first; extracted frames will show up here.',
    clearAll: 'Clear all', addMore: 'Add more', sourceMultiHint: 'Multiple images allowed',
  }
})

/** 换场景 / 图片库的文字 */
const swapUi = computed(() => {
  if (locale.value === 'zh-CN') return {
    tab: '换场景', libraryTab: '图片库',
    srcUpload: '本地图片', srcFrames: '拆解图', srcDerived: '换景图',
    framesEmpty: '还没有拆解图', derivedEmpty: '还没有换景图', derivedEmptyHint: '在「换场景」里换好的图会出现在这里。',
    goSwap: '去换场景',
  }
  if (locale.value === 'vi-VN') return {
    tab: 'Doi boi canh', libraryTab: 'Thu vien anh',
    srcUpload: 'Anh tren may', srcFrames: 'Anh tach', srcDerived: 'Anh doi canh',
    framesEmpty: 'Chua co anh tach', derivedEmpty: 'Chua co anh doi canh', derivedEmptyHint: 'Anh doi canh xong se hien thi tai day.',
    goSwap: 'Doi boi canh',
  }
  return {
    tab: 'Swap Scene', libraryTab: 'Library',
    srcUpload: 'Local images', srcFrames: 'Frames', srcDerived: 'New-scene',
    framesEmpty: 'No frames yet', derivedEmpty: 'No new-scene images yet', derivedEmptyHint: 'Images made in Swap Scene show up here.',
    goSwap: 'Swap scene',
  }
})

const olderBatches = computed(() => batches.value.slice(1, 6))

function stateClass(status: BatchItem['status'] | BatchItem['sourceItems'][number]['status']) {
  if (status === 'completed') return 'success'
  if (status === 'failed') return 'danger'
  if (status === 'processing') return 'info'
  return 'warning'
}

function batchProgress(batch: BatchItem) {
  if (!batch.totalVideos) return 0
  return Math.round(((batch.completedVideos + batch.failedVideos) / batch.totalVideos) * 100)
}

function fileName(path: string) {
  return String(path || '').split(/[\\/]/).pop() || path
}

function removePickedVideo(path: string) {
  pickedVideos.value = pickedVideos.value.filter((item) => item !== path)
}

function setLibraryCategory(value: Category) {
  filterCategory.value = value
  void loadAll()
}

function setLibraryUsage(value: 'all' | UsageStatus) {
  filterUsageStatus.value = value
  void loadAll()
}

const canSubmit = computed(() => pickedVideos.value.length > 0 && !submitting.value)
const downloadableParserVideos = computed(() =>
  parserVideos.value.filter((item) => item.status === 'completed' && item.localVideoPath),
)
const parserVideoTotalPages = computed(() => Math.max(1, Math.ceil(downloadableParserVideos.value.length / parserVideoPageSize.value)))
const pagedDownloadableParserVideos = computed(() => {
  const start = (parserVideoPage.value - 1) * parserVideoPageSize.value
  return downloadableParserVideos.value.slice(start, start + parserVideoPageSize.value)
})
const canSubmitDownloadedBatch = computed(() => selectedParserVideoIds.value.length > 0 && !submitting.value)

const filteredMaterials = computed(() =>
  materials.value.filter((item) => {
    if ((item.materialOrigin === 'derived') !== (libraryKind.value === 'derived')) return false
    if (filterCategory.value !== 'all' && item.category !== filterCategory.value) return false
    if (filterUsageStatus.value !== 'all' && item.usageStatus !== filterUsageStatus.value) return false
    return true
  }),
)
const derivedMaterials = computed(() => materials.value.filter((item) => item.materialOrigin === 'derived'))
const frameMaterials = computed(() => materials.value.filter((item) => item.materialOrigin !== 'derived'))
/** 换场景里可勾选的图（拆解图或换景图） */
const swapMaterials = computed(() => (swapSource.value === 'derived' ? derivedMaterials.value : frameMaterials.value))
const libraryTotalPages = computed(() => Math.max(1, Math.ceil(filteredMaterials.value.length / libraryPageSize.value)))
const backgroundTotalPages = computed(() => Math.max(1, Math.ceil(swapMaterials.value.length / backgroundPageSize.value)))
const pagedMaterials = computed(() => {
  const start = (libraryPage.value - 1) * libraryPageSize.value
  return filteredMaterials.value.slice(start, start + libraryPageSize.value)
})
const pagedBackgroundMaterials = computed(() => {
  const start = (backgroundPage.value - 1) * backgroundPageSize.value
  return swapMaterials.value.slice(start, start + backgroundPageSize.value)
})
const selectedVisibleCount = computed(() => pagedMaterials.value.filter((item) => selectedMaterialIds.value.includes(item.id)).length)
const allVisibleSelected = computed(() => pagedMaterials.value.length > 0 && selectedVisibleCount.value === pagedMaterials.value.length)
const selectedBackgroundVisibleCount = computed(() =>
  pagedBackgroundMaterials.value.filter((item) => selectedBackgroundMaterialIds.value.includes(item.id)).length,
)
const allBackgroundVisibleSelected = computed(
  () => pagedBackgroundMaterials.value.length > 0 && selectedBackgroundVisibleCount.value === pagedBackgroundMaterials.value.length,
)
/** 换场景的原图：本地图片，或图片库里勾选的图（换好的记在原图名下） */
const swapSources = computed<SwapSource[]>(() => {
  if (swapSource.value === 'upload') return sourceImagePaths.value.map((path) => ({ path, name: fileBaseName(path) }))
  const byId = new Map(materials.value.map((item) => [item.id, item]))
  return selectedBackgroundMaterialIds.value.flatMap((id) => {
    const item = byId.get(id)
    return item?.localImagePath ? [{ path: item.localImagePath, name: `${(item.sourceVideoName || 'image').replace(/\.[^.]+$/, '')}_${item.segmentIndex + 1}.jpg`, materialId: item.id }] : []
  })
})
const swapCategory = computed(() => (swapSource.value === 'upload' ? imageCategory.value : materials.value.find((item) => item.id === selectedBackgroundMaterialIds.value[0])?.category || 'general'))
const swapJobs = useSceneSwapJobs()
const swapBusy = swapJobs.busy
const swapOpenId = swapJobs.openId
let stopSwapJobs: (() => void) | undefined
const selectedDownloadedVideos = computed(() =>
  downloadableParserVideos.value.filter((item) => selectedParserVideoIds.value.includes(item.id)),
)

const latestBatch = computed(() => batches.value[0] || null)
const latestActive = computed(() => latestBatch.value?.status === 'processing' || latestBatch.value?.status === 'queued')

/** 当前来源选了几个视频 */
const batchCount = computed(() => (batchSourceMode.value === 'downloaded' ? selectedDownloadedVideos.value.length : pickedVideos.value.length))
const batchOk = computed(() => [batchCount.value && ut('k_lay_tools_videos_n', [batchCount.value]), ut('k_lay_tools_pm_cat_ok', [categoryLabel(selectedCategory.value)])].filter((item): item is string => Boolean(item)))
const batchReady = computed(() => (batchSourceMode.value === 'downloaded' ? canSubmitDownloadedBatch.value : canSubmit.value))
const swapForm = ref<InstanceType<typeof SceneSwapForm> | null>(null)
const pageTabs = computed(() => [
  { key: 'batch', label: copy.value.batchTab, testid: 'pm-tab-batch' },
  { key: 'swap', label: swapUi.value.tab, testid: 'pm-tab-swap' },
  { key: 'library', label: swapUi.value.libraryTab, count: materials.value.length, testid: 'pm-tab-library' },
])
const kindItems = computed(() => [
  { key: 'frames', label: swapUi.value.srcFrames, count: frameMaterials.value.length },
  { key: 'derived', label: swapUi.value.srcDerived, count: derivedMaterials.value.length },
])
const usageItems = computed(() => (['all', 'unused', 'used'] as const).map((key) => ({ key, label: copy.value[key] })))

function formatDateTime(value: number) {
  if (!value) return '-'
  try {
    return new Date(value).toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  } catch {
    return String(value)
  }
}

function categoryLabel(value: Category) {
  return value === 'all' ? copy.value.all : productCategoryLabel(value, locale.value)
}

function batchStatusLabel(status: BatchItem['status']) {
  if (locale.value === 'zh-CN') {
    if (status === 'queued') return ut('k_4dcbbcfa6154')
    if (status === 'processing') return ut('k_fcb979ef0b91')
    if (status === 'completed') return ut('k_e99b48a29bdf')
    if (status === 'partial_failed') return ut('k_7912043e5530')
    return ut('k_3e3c8068bb0e')
  }
  if (locale.value === 'vi-VN') {
    if (status === 'queued') return 'Dang doi'
    if (status === 'processing') return 'Dang xu ly'
    if (status === 'completed') return 'Hoan thanh'
    if (status === 'partial_failed') return 'Loi mot phan'
    return 'That bai'
  }
  if (status === 'queued') return 'Queued'
  if (status === 'processing') return 'Processing'
  if (status === 'completed') return 'Completed'
  if (status === 'partial_failed') return 'Partial Failed'
  return 'Failed'
}

function sourceStatusLabel(status: BatchItem['sourceItems'][number]['status']) {
  if (locale.value === 'zh-CN') {
    if (status === 'queued') return ut('k_4dcbbcfa6154')
    if (status === 'processing') return ut('k_fcb979ef0b91')
    if (status === 'completed') return ut('k_e99b48a29bdf')
    return ut('k_3e3c8068bb0e')
  }
  if (locale.value === 'vi-VN') {
    if (status === 'queued') return 'Dang doi'
    if (status === 'processing') return 'Dang xu ly'
    if (status === 'completed') return 'Hoan thanh'
    return 'That bai'
  }
  if (status === 'queued') return 'Queued'
  if (status === 'processing') return 'Processing'
  if (status === 'completed') return 'Completed'
  return 'Failed'
}

function shortMaterialId(id: string) {
  const value = String(id || '').trim()
  if (!value) return '-'
  return value.length > 10 ? value.slice(0, 10) : value
}

function materialOriginLabel(value?: MaterialItem['materialOrigin']) {
  return value === 'derived' ? generationCopy.value.derived : generationCopy.value.original
}

function backgroundMaterialTitle(item: MaterialItem) {
  if (item.materialOrigin === 'derived') {
    const source = shortMaterialId(item.derivedFromMaterialId || '')
    return `${generationCopy.value.derivedFrom} ${source}`
  }
  return `${copy.value.segment} ${item.segmentIndex + 1} · ${Number(item.frameTimeSec || 0).toFixed(1)}s`
}

async function loadAll() {
  if (loadAllInFlight) return
  loadAllInFlight = true
  loading.value = true
  try {
    const [nextCategories, nextBatches, nextMaterials, nextProducts, nextParserVideos] = await Promise.all([
      window.api.productImageMaterials.listCategories() as Promise<Category[]>,
      window.api.productImageMaterials.listBatches({ userId: DESKTOP_USER_ID }) as Promise<BatchItem[]>,
      window.api.productImageMaterials.listMaterials({
        userId: DESKTOP_USER_ID,
        filters: {
          category: filterCategory.value,
          usageStatus: filterUsageStatus.value,
        },
      }) as Promise<MaterialItem[]>,
      window.api.productImageMaterials.listProducts() as Promise<ProductItem[]>,
      window.api.videoParserDownload.listItems({ userId: DESKTOP_USER_ID }) as Promise<ParserVideoItem[]>,
    ])
    // 素材是按筛选条件读的，之前见过的自定义分类要留着
    categories.value = productCategoryOptions([...categories.value, ...nextCategories, ...nextBatches.map((item) => item.category), ...nextMaterials.map((item) => item.category), ...nextProducts.map((item) => item.type || '')])
    batches.value = nextBatches
    materials.value = nextMaterials
    products.value = nextProducts
    parserVideos.value = nextParserVideos
    const validIds = new Set(nextMaterials.map((item) => item.id))
    selectedMaterialIds.value = selectedMaterialIds.value.filter((item) => validIds.has(item))
    selectedBackgroundMaterialIds.value = selectedBackgroundMaterialIds.value.filter((item) => validIds.has(item))
    const validParserIds = new Set(nextParserVideos.filter((item) => item.status === 'completed' && item.localVideoPath).map((item) => item.id))
    selectedParserVideoIds.value = selectedParserVideoIds.value.filter((item) => validParserIds.has(item))
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    loading.value = false
    loadAllInFlight = false
  }
}

async function pickSourceImage() {
  const paths = await window.api.pickFiles({
    title: promptUi.value.pickSourceTitle,
    filters: [{ name: promptUi.value.imageFilter, extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    multiple: true,
  })
  if (Array.isArray(paths)) addSourceImages(paths)
}

async function pickSourceImageFromAssetLibrary() {
  const selected = await openAssetLibraryPicker({ type: 'image', multiple: true, usagePlugin: ASSET_USAGE_PLUGIN })
  if (selected?.length) addSourceImages(selected.map((item) => item.filePath))
}

function addSourceImages(paths: string[]) {
  const next = [...sourceImagePaths.value]
  for (const path of paths) if (path && !next.includes(path)) next.push(path)
  sourceImagePaths.value = next
}

function removeSourceImage(path: string) {
  sourceImagePaths.value = sourceImagePaths.value.filter((item) => item !== path)
}

function clearSourceImage() {
  sourceImagePaths.value = []
}

function toggleMaterialSelection(materialId: string) {
  const next = new Set(selectedMaterialIds.value)
  if (next.has(materialId)) next.delete(materialId)
  else next.add(materialId)
  selectedMaterialIds.value = Array.from(next)
}

function toggleBackgroundMaterialSelection(materialId: string) {
  const next = new Set(selectedBackgroundMaterialIds.value)
  if (next.has(materialId)) next.delete(materialId)
  else next.add(materialId)
  selectedBackgroundMaterialIds.value = Array.from(next)
}

function toggleSelectAllVisible() {
  if (allVisibleSelected.value) {
    const visibleIds = new Set(pagedMaterials.value.map((item) => item.id))
    selectedMaterialIds.value = selectedMaterialIds.value.filter((item) => !visibleIds.has(item))
    return
  }
  const next = new Set(selectedMaterialIds.value)
  pagedMaterials.value.forEach((item) => next.add(item.id))
  selectedMaterialIds.value = Array.from(next)
}

function clearSelectedMaterials() {
  selectedMaterialIds.value = []
}

function toggleSelectAllBackgroundVisible() {
  if (allBackgroundVisibleSelected.value) {
    const visibleIds = new Set(pagedBackgroundMaterials.value.map((item) => item.id))
    selectedBackgroundMaterialIds.value = selectedBackgroundMaterialIds.value.filter((item) => !visibleIds.has(item))
    return
  }
  const next = new Set(selectedBackgroundMaterialIds.value)
  pagedBackgroundMaterials.value.forEach((item) => next.add(item.id))
  selectedBackgroundMaterialIds.value = Array.from(next)
}

function clearSelectedBackgroundMaterials() {
  selectedBackgroundMaterialIds.value = []
}

watch([filterCategory, filterUsageStatus, libraryKind], () => {
  libraryPage.value = 1
  selectedMaterialIds.value = []
})

watch(swapSource, () => {
  backgroundPage.value = 1
  selectedBackgroundMaterialIds.value = []
})

watch([filteredMaterials, libraryPageSize], () => {
  if (libraryPage.value > libraryTotalPages.value) {
    libraryPage.value = libraryTotalPages.value
  }
})

watch([swapMaterials, backgroundPageSize], () => {
  if (backgroundPage.value > backgroundTotalPages.value) {
    backgroundPage.value = backgroundTotalPages.value
  }
})

watch([downloadableParserVideos, parserVideoPageSize], () => {
  if (parserVideoPage.value > parserVideoTotalPages.value) {
    parserVideoPage.value = parserVideoTotalPages.value
  }
})

watch(batchSourceMode, (value) => {
  if (value === 'downloaded') {
    parserVideoPage.value = 1
  }
})

const VIDEO_EXTENSIONS = ['mp4', 'mov', 'mkv', 'webm']
const videoDragOver = ref(false)
async function dropVideos(event: DragEvent) {
  videoDragOver.value = false
  errorText.value = ''
  const { paths, rejected } = await droppedPaths(event, VIDEO_EXTENSIONS)
  if (paths.length) pickedVideos.value = Array.from(new Set([...pickedVideos.value, ...paths]))
  if (rejected) errorText.value = ut('k_drop_only_video')
}

async function pickVideos() {
  const files = await window.api.pickFiles({
    title: copy.value.selectSourceVideos,
    multiple: true,
    filters: [{ name: copy.value.videoFilter, extensions: VIDEO_EXTENSIONS }],
  })
  pickedVideos.value = Array.from(new Set((files || []).map(String).filter(Boolean)))
}

async function pickVideosFromAssetLibrary() {
  const selected = await openAssetLibraryPicker({ type: 'video', multiple: true, usagePlugin: ASSET_USAGE_PLUGIN })
  if (!selected?.length) return
  pickedVideos.value = Array.from(new Set([...pickedVideos.value, ...selected.map((item) => item.filePath)]))
}

function toggleParserVideoSelection(videoId: string) {
  const next = new Set(selectedParserVideoIds.value)
  if (next.has(videoId)) next.delete(videoId)
  else next.add(videoId)
  selectedParserVideoIds.value = Array.from(next)
}

function parserVideoThumb(item: ParserVideoItem) {
  const text = String(item.thumbnailPath || '').trim()
  return text ? `vg://file?path=${encodeURIComponent(text)}` : ''
}

function parserVideoLabel(item: ParserVideoItem) {
  return String(item.title || item.author || item.videoId || copy.value.downloadedVideo).trim()
}

function materialPreviewSrc(item: MaterialItem) {
  const localPath = String(item.localImagePath || '').trim()
  if (localPath) return `vg://file?path=${encodeURIComponent(localPath)}`
  return String(item.qiniuUrl || '').trim()
}

function openMaterialPreview(item: MaterialItem) {
  const src = materialPreviewSrc(item)
  if (!src) return
  previewSrc.value = src
  previewTitle.value = `${categoryLabel(item.category)} · ${shortMaterialId(item.id)}`
  previewOpen.value = true
}

function closePreview() {
  previewOpen.value = false
  previewSrc.value = null
  previewTitle.value = ''
}

async function submitBatch() {
  const useDownloaded = batchSourceMode.value === 'downloaded'
  if ((useDownloaded && !canSubmitDownloadedBatch.value) || (!useDownloaded && !canSubmit.value)) return
  submitting.value = true
  errorText.value = ''
  notice.value = ''
  try {
    await window.api.productImageMaterials.createBatch({
      userId: DESKTOP_USER_ID,
      category: selectedCategory.value,
      sourceVideoPaths: useDownloaded ? [] : Array.from(pickedVideos.value),
      parserVideoIds: useDownloaded ? Array.from(selectedParserVideoIds.value) : [],
    })
    pickedVideos.value = []
    selectedParserVideoIds.value = []
    notice.value = copy.value.createdQueued
    await loadAll()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    submitting.value = false
  }
}

async function retryBatch(batchId: string) {
  actionBusyId.value = batchId
  errorText.value = ''
  try {
    await window.api.productImageMaterials.retryBatch({ userId: DESKTOP_USER_ID, batchId })
    await loadAll()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    actionBusyId.value = ''
  }
}

async function setUsageStatus(materialId: string, usageStatus: UsageStatus) {
  actionBusyId.value = materialId
  errorText.value = ''
  try {
    await window.api.productImageMaterials.updateUsageStatus({
      userId: DESKTOP_USER_ID,
      materialId,
      usageStatus,
    })
    await loadAll()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    actionBusyId.value = ''
  }
}

async function bindProduct(materialId: string, productId: string) {
  actionBusyId.value = materialId
  errorText.value = ''
  try {
    await window.api.productImageMaterials.bindProduct({
      userId: DESKTOP_USER_ID,
      materialId,
      productId: productId || undefined,
    })
    await loadAll()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    actionBusyId.value = ''
  }
}

async function deleteMaterial(materialId: string) {
  if (!(await askConfirm(copy.value.deleteConfirm, { danger: true }))) return
  actionBusyId.value = materialId
  errorText.value = ''
  notice.value = ''
  try {
    await window.api.productImageMaterials.deleteMaterial({
      userId: DESKTOP_USER_ID,
      materialId,
    })
    selectedMaterialIds.value = selectedMaterialIds.value.filter((item) => item !== materialId)
    notice.value = copy.value.deleted
    await loadAll()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    actionBusyId.value = ''
  }
}

async function deleteSelectedMaterials() {
  const materialIds = selectedMaterialIds.value.filter(Boolean)
  if (!materialIds.length) return
  if (!(await askConfirm(batchDeleteCopy.value.confirm, { danger: true }))) return
  actionBusyId.value = 'delete-materials'
  errorText.value = ''
  notice.value = ''
  try {
    await window.api.productImageMaterials.deleteMaterials({
      userId: DESKTOP_USER_ID,
      materialIds,
    })
    selectedMaterialIds.value = []
    notice.value = batchDeleteCopy.value.success
    await loadAll()
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    actionBusyId.value = ''
  }
}

async function exportSelectedMaterials() {
  const materialIds = selectedMaterialIds.value.filter(Boolean)
  if (!materialIds.length) return
  const outputDir = await window.api.pickDir({ title: libraryBatchCopy.value.exportPickDir })
  if (!outputDir) return
  actionBusyId.value = 'export-materials'
  errorText.value = ''
  notice.value = ''
  try {
    await window.api.productImageMaterials.exportMaterials({
      userId: DESKTOP_USER_ID,
      materialIds,
      outputDir,
    })
    notice.value = libraryBatchCopy.value.exportSuccess
  } catch (error: any) {
    errorText.value = error?.message ?? String(error)
  } finally {
    actionBusyId.value = ''
  }
}

/** 换场景：开始后清掉已选的原图，避免重复提交 */
function onSwapStarted() {
  if (swapSource.value === 'upload') sourceImagePaths.value = []
  else selectedBackgroundMaterialIds.value = []
}

/** 图片库里勾好的图带到「换场景」 */
function goSwapFromLibrary() {
  if (!selectedMaterialIds.value.length) return
  const ids = [...selectedMaterialIds.value]
  swapSource.value = libraryKind.value
  selectedMaterialIds.value = []
  // 换来源时会清空勾选，等它清完再放进去
  setTimeout(() => { selectedBackgroundMaterialIds.value = ids }, 0)
  activeTab.value = 'swap'
}

function openPublicUrl(url: string) {
  if (!url) return
  window.open(url, '_blank', 'noopener,noreferrer')
}

async function showInFolder(path: string) {
  if (!path) return
  await window.api.shell.showItemInFolder(path)
}

onMounted(async () => {
  stopSwapJobs = swapJobs.mount(() => void loadAll())
  await loadAll()
  refreshTimer = setInterval(() => {
    if (document.visibilityState === 'hidden' || loadAllInFlight) return
    const hasActiveWork = batches.value.some((item) => item.status === 'queued' || item.status === 'processing')
      || parserVideos.value.some((item) => item.status === 'processing')
    if (!hasActiveWork) return
    void loadAll()
  }, 8000)
})

onUnmounted(() => {
  stopSwapJobs?.()
  if (refreshTimer) clearInterval(refreshTimer)
})
</script>

<template>
  <div class="vg-scope vg-page pm">
    <KmPageHead :icon="WandSparkles" :title="copy.pluginName" :desc="copy.workspaceHint" data-testid="product-image-materials-title">
      <button class="vg-btn" data-testid="product-image-materials-refresh" type="button" :disabled="loading" @click="loadAll">
        <RefreshCcw :size="14" :class="{ 'vg-spin': loading }" />{{ copy.refresh }}
      </button>
    </KmPageHead>

    <KmTabs :model-value="activeTab" :items="pageTabs" @update:model-value="activeTab = $event as typeof activeTab" />

    <div v-if="notice" class="vg-notice vg-notice--accent pm-flash">
      <CircleCheck :size="15" /><span>{{ notice }}</span>
      <button class="vg-icon-btn vg-icon-btn--sm" type="button" :aria-label="uiText.remove" @click="notice = ''"><X :size="13" /></button>
    </div>
    <div v-if="errorText" class="vg-notice vg-notice--danger pm-flash">
      <TriangleAlert :size="15" /><span>{{ errorText }}</span>
      <button class="vg-icon-btn vg-icon-btn--sm" type="button" :aria-label="uiText.remove" @click="errorText = ''"><X :size="13" /></button>
    </div>

    <!-- ============ 视频拆图 ============ -->
    <template v-if="activeTab === 'batch'">
      <div class="km-form">
        <div class="pm-col">
          <section class="vg-card">
            <div class="vg-card__head">
              <span class="vg-card__title">1 {{ ut('k_lay_tools_pm_videos') }} <small>{{ ut('k_lay_tools_pm_picked', [batchCount]) }}</small></span>
              <div class="vg-card__actions">
                <button v-if="batchSourceMode === 'downloaded' && batchCount" class="vg-link vg-link--muted" type="button" @click="selectedParserVideoIds = []">{{ libraryBatchCopy.clearSelection }}</button>
                <div class="vg-seg vg-seg--sm">
                  <button class="vg-seg__btn" :class="{ 'is-active': batchSourceMode === 'upload' }" type="button" @click="batchSourceMode = 'upload'">{{ copy.uploadMyVideo }}</button>
                  <button class="vg-seg__btn" :class="{ 'is-active': batchSourceMode === 'downloaded' }" type="button" data-testid="product-image-materials-source-downloaded" @click="batchSourceMode = 'downloaded'">{{ ut('k_lay_tools_pm_downloaded') }} <span class="vg-num">{{ downloadableParserVideos.length }}</span></button>
                </div>
              </div>
            </div>

            <template v-if="batchSourceMode === 'upload'">
              <div class="pm-pick">
                <button
                  class="pm-drop"
                  :class="{ 'is-over': videoDragOver }"
                  data-testid="product-image-materials-drop"
                  type="button"
                  @click="pickVideos"
                  @dragover.prevent="videoDragOver = true"
                  @dragleave="videoDragOver = false"
                  @drop.prevent="dropVideos"
                >
                  <CloudUpload :size="24" />
                  <strong>{{ ut('k_lay_tools_pm_drop') }}</strong>
                  <span>{{ ut('k_lay_tools_pm_formats') }}</span>
                </button>
                <div class="pm-pick__btns">
                  <button class="vg-btn" data-testid="product-image-materials-local-videos" type="button" @click="pickVideos">
                    <FolderOpen :size="15" />{{ copy.pickVideos }}
                  </button>
                  <button class="vg-btn" data-testid="product-image-materials-library-videos" type="button" @click="pickVideosFromAssetLibrary">
                    <Images :size="15" />{{ copy.pickAssetVideos }}
                  </button>
                </div>
              </div>
              <div v-if="pickedVideos.length" class="pm-files" data-testid="product-image-materials-picked">
                <div v-for="item in pickedVideos" :key="item" class="pm-file">
                  <FileVideo :size="16" />
                  <button class="pm-file__name" type="button" :title="item" @click="showInFolder(item)">{{ fileName(item) }}</button>
                  <button class="vg-icon-btn vg-icon-btn--sm" type="button" :title="uiText.remove" :aria-label="uiText.remove" @click="removePickedVideo(item)"><X :size="14" /></button>
                </div>
              </div>
            </template>

            <div v-else-if="!downloadableParserVideos.length" class="vg-empty">
              <span class="vg-empty__icon"><Download :size="22" /></span>
              <p>{{ copy.noDownloadedVideos }}</p>
            </div>
            <template v-else>
              <div ref="parserVideoGrid" class="pm-videos">
                <button
                  v-for="item in pagedDownloadableParserVideos"
                  :key="item.id"
                  class="pm-video"
                  :class="{ 'is-on': selectedParserVideoIds.includes(item.id) }"
                  type="button"
                  :aria-pressed="selectedParserVideoIds.includes(item.id)"
                  @click="toggleParserVideoSelection(item.id)"
                >
                  <span class="pm-video__thumb">
                    <img v-if="parserVideoThumb(item)" :src="parserVideoThumb(item)" alt="" loading="lazy" decoding="async" />
                    <Film v-else :size="20" />
                    <span class="pm-video__check"><Check v-if="selectedParserVideoIds.includes(item.id)" :size="12" :stroke-width="3" /></span>
                  </span>
                  <span class="pm-video__body">
                    <strong :title="parserVideoLabel(item)">{{ parserVideoLabel(item) }}</strong>
                    <small><template v-if="item.usedStatus === 'used'">{{ copy.used }} · </template>{{ item.author || item.videoId }}</small>
                  </span>
                </button>
              </div>
              <KmPager
                v-if="downloadableParserVideos.length > 8"
                v-model:page="parserVideoPage"
                v-model:page-size="parserVideoPageSize"
                class="pm-pages"
                :total="downloadableParserVideos.length"
                :sizes="parserVideoPageSizes"
              />
            </template>
          </section>

          <section class="vg-card">
            <div class="vg-card__head">
              <span class="vg-card__title">2 {{ ut('k_lay_tools_pm_cat') }} <small>{{ ut('k_lay_tools_pm_cat_hint') }}</small></span>
            </div>
            <CategorySelect v-model="selectedCategory" class="pm-cat" :used="categories" data-testid="batch-category" />
          </section>
        </div>

        <aside class="pm-col">
          <section class="vg-card">
            <div class="vg-card__head">
              <span class="vg-card__title">{{ copy.queue }} <small v-if="latestActive" :title="copy.queueDesc">{{ ut('k_lay_tools_pm_auto') }}</small></span>
            </div>
            <div v-if="loading && !batches.length" class="vg-empty"><RefreshCcw :size="20" class="vg-spin" /><p>{{ copy.loadingBatches }}</p></div>
            <div v-else-if="!latestBatch" class="vg-empty">
              <span class="vg-empty__icon"><Boxes :size="22" /></span>
              <h3>{{ copy.noBatches }}</h3>
              <p>{{ uiText.queueEmpty }}</p>
            </div>
            <template v-else>
              <div class="pm-line">
                <b>{{ categoryLabel(latestBatch.category) }}</b><small class="vg-num">{{ formatDateTime(latestBatch.updatedAt) }}</small>
                <span class="km-tag" :class="stateClass(latestBatch.status)">{{ batchStatusLabel(latestBatch.status) }}</span>
              </div>
              <div v-if="latestActive" class="vg-progress pm-progress">
                <div class="vg-progress__bar"><div class="vg-progress__fill" :style="{ width: `${batchProgress(latestBatch)}%` }" /></div>
                <span>{{ batchProgress(latestBatch) }}%</span>
              </div>
              <p class="pm-sum vg-num">{{ ut('k_lay_tools_pm_sum', [latestBatch.totalVideos, latestBatch.completedVideos, latestBatch.failedVideos, latestBatch.generatedImageCount]) }}</p>
              <div class="pm-queue">
                <div v-for="item in latestBatch.sourceItems" :key="item.id" class="pm-file">
                  <FileVideo :size="16" />
                  <div class="vg-list__main">
                    <span class="vg-list__title" :title="item.sourceVideoName">{{ item.sourceVideoName }}</span>
                    <span v-if="item.error" class="vg-list__sub pm-err" :title="item.error">{{ item.error }}</span>
                    <span v-else-if="item.status === 'completed' || item.generatedCount" class="vg-list__sub vg-num">{{ ut('k_lay_tools_pm_row', [item.generatedCount, item.skippedCount]) }}</span>
                  </div>
                  <span class="km-tag" :class="stateClass(item.status)">{{ sourceStatusLabel(item.status) }}</span>
                </div>
              </div>
              <button v-if="latestBatch.status === 'failed' || latestBatch.status === 'partial_failed'" v-need="['create','spendPoints']" class="vg-btn vg-btn--sm vg-btn--block pm-retry" type="button" :disabled="actionBusyId === latestBatch.id" @click="retryBatch(latestBatch.id)">
                <RotateCcw :size="13" />{{ copy.retryFailed }}
              </button>
            </template>
          </section>

          <section v-if="olderBatches.length" class="vg-card">
            <div class="vg-card__head"><span class="vg-card__title">{{ uiText.history }}</span></div>
            <div v-for="item in olderBatches" :key="item.id" class="pm-line pm-line--row">
              <b>{{ categoryLabel(item.category) }}</b><small class="vg-num">{{ formatDateTime(item.updatedAt) }}</small>
              <small class="vg-num pm-line__end">{{ item.completedVideos }}/{{ item.totalVideos }} · {{ item.generatedImageCount }} {{ uiText.imagesUnit }}</small>
              <span class="km-tag" :class="stateClass(item.status)">{{ batchStatusLabel(item.status) }}</span>
              <button v-if="item.status === 'failed' || item.status === 'partial_failed'" class="vg-icon-btn vg-icon-btn--sm" type="button" :title="copy.retryFailed" :aria-label="copy.retryFailed" :disabled="actionBusyId === item.id" @click="retryBatch(item.id)"><RotateCcw :size="14" /></button>
            </div>
          </section>
        </aside>
      </div>

      <ToolActionBar :ok="batchOk" :lack="batchCount ? [] : [ut('k_lay_tools_video')]" :note="ut('k_lay_tools_pm_note')">
        <button class="vg-btn vg-btn--primary vg-btn--lg" v-need="['create','spendPoints']" data-testid="product-image-materials-queue" type="button" :disabled="!batchReady" @click="submitBatch">
          <LoaderCircle v-if="submitting" :size="16" class="vg-spin" /><ListPlus v-else :size="16" />{{ copy.queueBatch }}{{ batchCount ? `（${batchCount}）` : '' }}
        </button>
      </ToolActionBar>
    </template>

    <!-- ============ 换场景 ============ -->
    <template v-else-if="activeTab === 'swap'">
      <!-- 点开某批时，批次面板直接顶替选图区显示在上面；返回再回来 -->
      <div :class="{ 'km-form': !swapOpenId }">
        <div class="pm-swap-main">
          <section v-if="!swapOpenId" class="vg-card">
            <div class="vg-card__head">
              <span class="vg-card__title">1 {{ ut('k_lay_tools_pm_origin') }} <small>{{ ut('k_lay_tools_pm_picked', [swapSources.length]) }}</small></span>
              <div class="vg-card__actions">
                <button v-if="swapSource === 'upload' && sourceImagePaths.length" class="vg-link vg-link--muted" data-testid="product-image-materials-clear-image" type="button" :disabled="swapBusy" @click="clearSourceImage">{{ uiText.clearAll }}</button>
                <div class="vg-seg vg-seg--sm" data-testid="swap-source">
                  <button type="button" class="vg-seg__btn" :class="{ 'is-active': swapSource === 'upload' }" :disabled="swapBusy" @click="swapSource = 'upload'">{{ swapUi.srcUpload }}</button>
                  <button type="button" class="vg-seg__btn" :class="{ 'is-active': swapSource === 'frames' }" :disabled="swapBusy" @click="swapSource = 'frames'">{{ swapUi.srcFrames }} <span class="vg-num">{{ frameMaterials.length }}</span></button>
                  <button type="button" class="vg-seg__btn" :class="{ 'is-active': swapSource === 'derived' }" :disabled="swapBusy" @click="swapSource = 'derived'">{{ swapUi.srcDerived }} <span class="vg-num">{{ derivedMaterials.length }}</span></button>
                </div>
              </div>
            </div>

            <!-- 本地图片 -->
            <div v-if="swapSource === 'upload'" class="pm-pick">
              <button v-if="!sourceImagePaths.length" class="pm-drop" data-testid="product-image-materials-source-preview" type="button" @click="pickSourceImage">
                <ImagePlus :size="24" />
                <strong>{{ promptUi.pickSourceTitle }}</strong>
                <span>{{ promptUi.sourceHint }} · {{ uiText.sourceMultiHint }}</span>
              </button>
              <div v-else class="pm-source-grid" data-testid="product-image-materials-source-grid">
                <div v-for="path in sourceImagePaths" :key="path" class="pm-source-grid__item" :title="path">
                  <img :src="filePreviewSrc(path)" :alt="fileBaseName(path)" />
                  <button class="pm-tool pm-source-grid__remove" type="button" :disabled="swapBusy" :title="uiText.remove" :aria-label="uiText.remove" @click="removeSourceImage(path)">
                    <X :size="12" />
                  </button>
                </div>
                <button class="pm-source-grid__add" type="button" :disabled="swapBusy" :title="uiText.addMore" @click="pickSourceImage">
                  <ImagePlus :size="18" /><small>{{ uiText.addMore }}</small>
                </button>
              </div>
              <div class="pm-pick__btns">
                <button class="vg-btn" data-testid="product-image-materials-local-image" type="button" @click="pickSourceImage"><FolderOpen :size="15" />{{ promptUi.localUpload }}</button>
                <button class="vg-btn" data-testid="product-image-materials-library-image" type="button" @click="pickSourceImageFromAssetLibrary"><Images :size="15" />{{ promptUi.assetLibrary }}</button>
              </div>
            </div>

            <!-- 拆解图 / 换景图 -->
            <div v-else-if="!swapMaterials.length" class="vg-empty">
              <span class="vg-empty__icon"><ImageIcon :size="22" /></span>
              <h3>{{ swapSource === 'frames' ? swapUi.framesEmpty : swapUi.derivedEmpty }}</h3>
              <p>{{ swapSource === 'frames' ? uiText.sourceEmpty : swapUi.derivedEmptyHint }}</p>
              <button v-if="swapSource === 'frames'" class="vg-btn" type="button" @click="activeTab = 'batch'"><Film :size="15" />{{ copy.batchTab }}</button>
            </div>
            <template v-else>
              <div class="pm-pickbar">
                <label class="pm-check"><input type="checkbox" :checked="allBackgroundVisibleSelected" @change="toggleSelectAllBackgroundVisible" />{{ libraryBatchCopy.selectAll }}</label>
                <button v-if="selectedBackgroundMaterialIds.length" class="vg-link vg-link--muted" type="button" @click="clearSelectedBackgroundMaterials">{{ generationCopy.clearSelection }}</button>
              </div>
              <div ref="backgroundGrid" class="pm-gallery">
                <MaterialTile
                  v-for="item in pagedBackgroundMaterials"
                  :key="item.id"
                  :src="item.qiniuUrl"
                  :title="shortMaterialId(item.id)"
                  :selected="selectedBackgroundMaterialIds.includes(item.id)"
                  @toggle="toggleBackgroundMaterialSelection(item.id)"
                  @preview="openMaterialPreview(item)"
                >
                  <template #tools>
                    <button class="pm-tool" type="button" :title="copy.preview" :aria-label="copy.preview" @click.stop="openMaterialPreview(item)"><Eye :size="14" /></button>
                  </template>
                  <template #aside><span class="km-tag neutral">{{ categoryLabel(item.category) }}</span></template>
                  <div class="pm-tile__meta">{{ backgroundMaterialTitle(item) }}<template v-if="item.usageStatus === 'used'"> · {{ copy.used }}</template></div>
                </MaterialTile>
              </div>
              <KmPager
                v-if="swapMaterials.length > 24"
                v-model:page="backgroundPage"
                v-model:page-size="backgroundPageSize"
                class="pm-pages"
                :total="swapMaterials.length"
                :sizes="backgroundPageSizes"
              />
            </template>
          </section>
          <SceneSwapRecords />
        </div>

        <SceneSwapForm v-if="!swapOpenId" ref="swapForm" :sources="swapSources" :category="swapCategory" @started="onSwapStarted">
          <div v-if="swapSource === 'upload'" class="vg-field">
            <label>{{ promptUi.category }}</label>
            <CategorySelect v-model="imageCategory" :used="categories" data-testid="image-category" />
          </div>
        </SceneSwapForm>
      </div>

      <ToolActionBar v-if="!swapOpenId && swapForm" :ok="swapForm.ok" :lack="swapForm.lack" :note="swapForm.note">
        <button class="vg-btn vg-btn--primary vg-btn--lg" v-need="['create','spendPoints']" data-testid="product-image-materials-generate" type="button" :disabled="!swapForm.canStart" @click="swapForm.start()">
          <LoaderCircle v-if="swapBusy" :size="16" class="vg-spin" /><Wand2 v-else :size="16" />{{ swapForm.label }}
        </button>
      </ToolActionBar>
    </template>

    <!-- ============ 图片库：拆解图 / 换景图 ============ -->
    <template v-else>
      <KmStatusFilter :model-value="libraryKind" :items="kindItems" data-testid="library-kind" @update:model-value="libraryKind = $event as typeof libraryKind">
        <select class="vg-select" :value="filterCategory" :aria-label="copy.category" @change="setLibraryCategory(($event.target as HTMLSelectElement).value)">
          <option value="all">{{ copy.category }}：{{ copy.all }}</option>
          <option v-for="item in categories" :key="item" :value="item">{{ categoryLabel(item) }}</option>
        </select>
        <div class="vg-seg vg-seg--sm">
          <button v-for="item in usageItems" :key="item.key" type="button" class="vg-seg__btn" :class="{ 'is-active': filterUsageStatus === item.key }" @click="setLibraryUsage(item.key)">{{ item.label }}</button>
        </div>
      </KmStatusFilter>

      <section class="vg-card">
        <div v-if="!filteredMaterials.length" class="vg-empty">
          <span class="vg-empty__icon"><Layers :size="22" /></span>
          <h3>{{ copy.noMaterials }}</h3>
          <p>{{ libraryKind === 'frames' ? uiText.sourceEmpty : swapUi.derivedEmptyHint }}</p>
        </div>
        <template v-else>
          <div class="pm-pickbar pm-pickbar--sticky">
            <label class="pm-check"><input type="checkbox" :checked="allVisibleSelected" @change="toggleSelectAllVisible" />{{ libraryBatchCopy.selectAll }}</label>
            <span class="vg-muted">{{ ut('k_lay_tools_pm_picked', [selectedMaterialIds.length]) }}</span>
            <button v-if="selectedMaterialIds.length" class="vg-link vg-link--muted" type="button" @click="clearSelectedMaterials">{{ libraryBatchCopy.clearSelection }}</button>
            <span class="vg-toolbar__spacer" />
            <button v-need="['create','exportDelete']" class="vg-btn vg-btn--sm vg-btn--danger" type="button" :disabled="!selectedMaterialIds.length || actionBusyId === 'delete-materials'" @click="deleteSelectedMaterials"><Trash2 :size="13" />{{ batchDeleteCopy.action }}</button>
            <button class="vg-btn vg-btn--sm" type="button" :disabled="!selectedMaterialIds.length || actionBusyId === 'export-materials'" @click="exportSelectedMaterials"><Download :size="13" />{{ libraryBatchCopy.exportSelected }}</button>
            <button class="vg-btn vg-btn--sm" :class="{ 'vg-btn--primary': selectedMaterialIds.length }" type="button" data-testid="library-go-swap" :disabled="!selectedMaterialIds.length" @click="goSwapFromLibrary"><Wand2 :size="13" />{{ swapUi.goSwap }}</button>
          </div>
          <div ref="libraryGrid" class="pm-gallery">
          <MaterialTile
            v-for="item in pagedMaterials"
            :key="item.id"
            :src="item.qiniuUrl"
            :title="shortMaterialId(item.id)"
            :selected="selectedMaterialIds.includes(item.id)"
            @toggle="toggleMaterialSelection(item.id)"
            @preview="openMaterialPreview(item)"
          >
            <template #tools>
              <!-- 悬停操作：预览 / 打开文件 / 更多（链接、删除收进更多） -->
              <button class="pm-tool" type="button" :title="copy.preview" :aria-label="copy.preview" @click.stop="openMaterialPreview(item)"><Eye :size="14" /></button>
              <button class="pm-tool" type="button" :title="copy.showFile" :aria-label="copy.showFile" @click.stop="showInFolder(item.localImagePath)"><FolderOpen :size="14" /></button>
              <span class="vg-menu-wrap">
                <button class="pm-tool" type="button" :title="copy.more" :aria-label="copy.more" :aria-expanded="moreMenuId === item.id" @click.stop="moreMenuId = moreMenuId === item.id ? '' : item.id"><MoreHorizontal :size="14" /></button>
                <div v-if="moreMenuId === item.id" v-float-menu class="vg-menu" @click.stop @mouseleave="moreMenuId = ''">
                  <button type="button" @click="moreMenuId = ''; openPublicUrl(item.qiniuUrl)"><Link2 :size="14" />{{ copy.openUrl }}</button>
                  <button v-need="['create','exportDelete']" type="button" class="danger" :disabled="actionBusyId === item.id" @click="moreMenuId = ''; deleteMaterial(item.id)"><Trash2 :size="14" />{{ copy.deleteMaterial }}</button>
                </div>
              </span>
            </template>
            <template #aside><span class="km-tag neutral">{{ categoryLabel(item.category) }}</span></template>
            <div class="pm-tile__meta">{{ backgroundMaterialTitle(item) }}</div>
            <div class="pm-tile__row">
              <button
                class="pm-usage"
                :class="{ 'is-used': item.usageStatus === 'used' }"
                type="button"
                :disabled="actionBusyId === item.id"
                :title="item.usageStatus === 'used' ? copy.unused : copy.used"
                @click="setUsageStatus(item.id, item.usageStatus === 'used' ? 'unused' : 'used')"
              >
                <Check v-if="item.usageStatus === 'used'" :size="13" :stroke-width="2.4" /><i v-else />{{ item.usageStatus === 'used' ? copy.used : copy.unused }}
              </button>
              <ProductPickField
                class="pm-tile__bind"
                :class="{ 'is-bound': !!item.boundProductId }"
                small
                :model-value="item.boundProductId || ''"
                :products="products"
                :all-label="copy.unbound"
                :aria-label="copy.bindProduct"
                @change="bindProduct(item.id, $event)"
              />
            </div>
          </MaterialTile>
          </div>
        </template>
      </section>
      <KmPager
        v-if="filteredMaterials.length > 24"
        v-model:page="libraryPage"
        v-model:page-size="libraryPageSize"
        :total="filteredMaterials.length"
        :sizes="libraryPageSizes"
      />
    </template>

    <VideoPreviewModal :open="previewOpen" :src="previewSrc" :title="previewTitle" media-type="image" @close="closePreview" />
  </div>
</template>
