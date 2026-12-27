<script setup lang="ts">
import { askConfirm, notify } from '@/lib/askUser'
import SubtitleStudioDialog, { type SubtitleDialogSubmit } from '@/ui/components/subtitle/SubtitleStudioDialog.vue'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useFullRowPaging } from '@/lib/fullRowPage'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, ArrowDownWideNarrow, ArrowUpNarrowWide, Captions, CheckCircle2, ChevronDown, Copy, Download, ExternalLink, FolderInput, FolderOpen, Hand, LoaderCircle, Pencil, Play, Plus, ScrollText, Search, Sparkles, Trash2, Video, Wand2, X } from 'lucide-vue-next'
import RuntimeLogDialog from '../components/RuntimeLogDialog.vue'
import VideoTaskCard from '../components/VideoTaskCard.vue'
import VideoTaskGrid from '../components/VideoTaskGrid.vue'
import KmMenu from '../components/km/KmMenu.vue'
import KmPageHead from '../components/km/KmPageHead.vue'
import KmPager from '../components/km/KmPager.vue'
import KmStatusFilter from '../components/km/KmStatusFilter.vue'
import KmViewSwitch from '../components/km/KmViewSwitch.vue'
import { ut } from '@/lib/uiText'
import { vNeed } from '@/lib/teamNeed'

type CloneProjectSummary = {
  id: string
  title: string
  description?: string
  groupId?: string
  groupName?: string
  archived?: boolean
  status: string
  runMode: 'auto' | 'manual'
  createdAt: number
  updatedAt: number
  currentStep: string
  progressPercent: number
  referenceVideoName: string
  referenceVideoPath: string
  coverAssetPath: string
  previewOutputPath: string
  previewReportPath: string
  outputDir: string
  finalOutputPath: string
  subtitleOverlayActive?: boolean
  subtitleOriginalOutputPath?: string
  subtitleOutputPath?: string
  selectedModelIdentityName: string
  productReferenceImageCount: number
  shotCount: number
  generatedImageCount: number
  generatedVideoCount: number
  lastError: string
}

type CloneTaskGroup = {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  sortOrder: number
  taskCount: number
}

type RuntimeLogItem = {
  id: string
  level: 'info' | 'success' | 'error'
  message: string
  time: number
}

type SubtitlePresetId = 'viral-hook' | 'deal-punch' | 'premium-drop'

type SubtitleCaptionStyle = {
  fontName: string
  fontSize: number
  fontColor: string
  strokeColor: string
  strokeWidth: number
  shadowColor: string
  shadowBlur: number
  position: 'top' | 'center' | 'bottom'
  textAlign: 'left' | 'center' | 'right'
  safeMargin: number
  maxLines: number
  maxWidthRatio: number
  lineGap: number
  bottomMargin: number
}

const router = useRouter()
const { t, locale } = useI18n()
const loading = ref(false)
const creating = ref(false)
const removingId = ref('')
const exporting = ref(false)
const rows = ref<CloneProjectSummary[]>([])
const groups = ref<CloneTaskGroup[]>([])
const query = ref('')
const selectedIds = ref<string[]>([])
const activeGroupId = ref<'__all__' | '__ungrouped__' | string>('__all__')
const errorDialogOpen = ref(false)
const errorDialogTitle = ref('')
const errorDialogMessage = ref('')
const renameDialogOpen = ref(false)
const renameDraft = ref('')
const renamingId = ref('')
const savingRename = ref(false)
const groupDialogOpen = ref(false)
const groupDialogMode = ref<'create' | 'rename' | 'move_single' | 'move_batch'>('create')
const groupDraft = ref('')
const editingGroupId = ref('')
const movingProjectIds = ref<string[]>([])
const moveTargetGroupId = ref<'__ungrouped__' | string>('')
const savingGroup = ref(false)
const batchExportMessage = ref('')
const createRunMode = ref<'auto' | 'manual' | ''>('')
const statusFilter = ref<'all' | 'draft' | 'running' | 'ready_for_review' | 'completed' | 'failed'>('all')
const sortOrder = ref<'created_desc' | 'created_asc'>('created_desc')
const currentPage = ref(1)
const createMenuOpen = ref(false)
const viewMode = ref<'list' | 'grid'>('list')
const cardGrid = ref<HTMLElement | null>(null)
const setCardGrid = (el: unknown) => { cardGrid.value = (el as { $el?: HTMLElement } | null)?.$el ?? null }
const { pageSize, sizes: pageSizeOptions } = useFullRowPaging({ grid: cardGrid, page: currentPage, base: ref(10), choices: [10, 20, 50, 100], active: () => viewMode.value === 'grid' })
const runtimeLogs = ref<RuntimeLogItem[]>([])
const runtimeDialogOpen = ref(false)
const videoPreviewDialogOpen = ref(false)
const videoPreviewItem = ref<CloneProjectSummary | null>(null)
const videoPreviewSaving = ref(false)
const subtitleFeatureReady = ref(false)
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
let offRuntimeLog: (() => void) | undefined
const cloneApi = window.api.clone as any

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

function defaultSubtitleCaptionStyle(): SubtitleCaptionStyle {
  return {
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
  }
}

function safeText(value: unknown, fallback = '') {
  const text = String(value ?? '').replace(/\uFFFD/g, '').trim()
  return text || fallback
}

function pushRuntimeLog(message: string, level: RuntimeLogItem['level'] = 'info') {
  const text = safeText(message, '')
  if (!text) return
  const last = runtimeLogs.value[0]
  if (last?.message === text && last.level === level) return
  runtimeLogs.value = [
    { id: `${Date.now()}-${Math.random().toString(16).slice(2)}`, level, message: text, time: Date.now() },
    ...runtimeLogs.value,
  ].slice(0, 200)
}

function hasCloneGroupApi(method: 'listCloneGroups' | 'createCloneGroup' | 'renameCloneGroup' | 'removeCloneGroup' | 'assignCloneProjectsToGroup') {
  return typeof cloneApi?.[method] === 'function'
}

const cloneGroupListReady = computed(() => hasCloneGroupApi('listCloneGroups'))
const cloneGroupCreateReady = computed(() => hasCloneGroupApi('createCloneGroup'))
const cloneGroupRenameReady = computed(() => hasCloneGroupApi('renameCloneGroup'))
const cloneGroupRemoveReady = computed(() => hasCloneGroupApi('removeCloneGroup'))
const cloneGroupAssignReady = computed(() => hasCloneGroupApi('assignCloneProjectsToGroup'))

const filteredRows = computed(() => {
  const keyword = query.value.trim().toLowerCase()
  const list = rows.value.filter((item) => {
    const currentGroup = activeGroupId.value
    const itemGroupId = String(item.groupId || '').trim()
    if (currentGroup === '__ungrouped__' && itemGroupId) return false
    if (currentGroup !== '__all__' && currentGroup !== '__ungrouped__' && itemGroupId !== currentGroup) return false
    const statusText = String(item.status || '').toLowerCase()
    if (statusFilter.value === 'draft' && statusText !== 'draft') return false
    if (statusFilter.value === 'running' && !(statusText.includes('running') || statusText.includes('generating') || statusText === 'analyzed' || statusText === 'materials_ready')) return false
    if (statusFilter.value === 'ready_for_review' && statusText !== 'ready_for_review') return false
    if (statusFilter.value === 'completed' && !(statusText.includes('done') || statusText.includes('complete') || statusText === 'completed')) return false
    if (statusFilter.value === 'failed' && !(statusText.includes('fail') || statusText.includes('error'))) return false
    if (!keyword) return true
    const haystack = [item.title, item.description, item.referenceVideoName, item.selectedModelIdentityName, item.lastError].filter(Boolean).join(' ').toLowerCase()
    return haystack.includes(keyword)
  })
  return list.sort((a, b) => {
    const delta = Number(b.createdAt || 0) - Number(a.createdAt || 0)
    return sortOrder.value === 'created_desc' ? delta : -delta
  })
})

const stats = computed(() => ({
  review: rows.value.filter((item) => String(item.status || '').toLowerCase() === 'ready_for_review').length,
  all: rows.value.length,
  draft: rows.value.filter((item) => String(item.status || '').toLowerCase() === 'draft').length,
  running: rows.value.filter((item) => {
    const status = String(item.status || '').toLowerCase()
    return status.includes('running') || status.includes('generating') || status === 'analyzed' || status === 'materials_ready'
  }).length,
  completed: rows.value.filter((item) => {
    const status = String(item.status || '').toLowerCase()
    return status.includes('done') || status.includes('complete') || status === 'completed'
  }).length,
  failed: rows.value.filter((item) => {
    const status = String(item.status || '').toLowerCase()
    return status.includes('fail') || status.includes('error')
  }).length,
  pendingOutput: rows.value.filter((item) => !String(item.finalOutputPath || '').trim()).length,
}))

const statusItems = computed(() => [
  { key: 'all', label: ut('k_778fc8f99453'), count: stats.value.all },
  { key: 'draft', label: t('cloneTasks.stats.draft'), count: stats.value.draft, tone: 'paused' as const },
  { key: 'running', label: t('cloneTasks.stats.running'), count: stats.value.running, tone: 'running' as const },
  // 平时没有这种任务，有了才多出一格
  ...(stats.value.review || statusFilter.value === 'ready_for_review' ? [{ key: 'ready_for_review', label: t('cloneTasks.status.review'), count: stats.value.review, tone: 'pending' as const }] : []),
  { key: 'completed', label: t('cloneTasks.stats.completed'), count: stats.value.completed, tone: 'done' as const },
  { key: 'failed', label: t('cloneTasks.status.failed'), count: stats.value.failed, tone: 'error' as const },
])
const pageDesc = computed(() => [ut('k_lay_video_old_desc'), stats.value.pendingOutput ? ut('k_lay_video_no_final', [stats.value.pendingOutput]) : ''].filter(Boolean).join(' '))

const groupSidebarItems = computed(() => {
  const ungroupedCount = rows.value.filter((item) => !String(item.groupId || '').trim()).length
  const dynamicGroups = groups.value.filter((item) => item.id !== '__ungrouped__')
  return [
    { id: '__all__', name: t('cloneTasks.groups.all'), taskCount: rows.value.length, system: true },
    { id: '__ungrouped__', name: t('cloneTasks.groups.ungrouped'), taskCount: ungroupedCount, system: true },
    ...dynamicGroups.map((item) => ({ id: item.id, name: item.name, taskCount: item.taskCount, system: false })),
  ]
})
/** 正在看的是自己建的分组时，菜单里才有改名和删除 */
const activeOwnGroup = computed(() => groups.value.find((item) => item.id === activeGroupId.value && item.id !== '__ungrouped__') || null)

const activeGroupLabel = computed(() => {
  const current = groupSidebarItems.value.find((item) => item.id === activeGroupId.value)
  return current?.name || t('cloneTasks.groups.all')
})

const selectedSet = computed(() => new Set(selectedIds.value))
const selectedRows = computed(() => filteredRows.value.filter((item) => selectedSet.value.has(item.id)))
const exportableSelectedCount = computed(() => selectedRows.value.filter((item) => String(item.finalOutputPath || '').trim()).length)
const subtitleEligibleSelectedRows = computed(() => selectedRows.value.filter((item) => String(item.finalOutputPath || '').trim()))
const subtitleEligibleSelectedCount = computed(() => subtitleEligibleSelectedRows.value.length)
const runningSelectedCount = computed(() => selectedRows.value.filter((item) => isRunningTask(item)).length)
const pageCount = computed(() => Math.max(1, Math.ceil(filteredRows.value.length / pageSize.value)))
const pagedRows = computed(() => {
  const page = Math.max(1, Math.min(currentPage.value, pageCount.value))
  const start = (page - 1) * pageSize.value
  return filteredRows.value.slice(start, start + pageSize.value)
})
const allCurrentPageSelected = computed(() => pagedRows.value.length > 0 && pagedRows.value.every((item) => selectedSet.value.has(item.id)))
function humanStep(step?: string) {
  if (step === 'reference_analysis') return t('cloneTasks.steps.reference')
  if (step === 'script_generation') return t('cloneTasks.steps.script')
  if (step === 'identity_grid') return t('cloneTasks.steps.identity')
  if (step === 'storyboard_design') return t('cloneTasks.steps.storyboard')
  if (step === 'storyboard_videos') return t('cloneTasks.steps.videos')
  if (step === 'final_compose') return t('cloneTasks.steps.compose')
  return t('cloneTasks.steps.pending')
}

function humanStatus(status?: string) {
  const text = String(status || '').toLowerCase()
  if (text === 'draft') return t('cloneTasks.status.draft')
  if (text.includes('done') || text.includes('complete')) return t('cloneTasks.status.completed')
  if (text.includes('fail') || text.includes('error')) return t('cloneTasks.status.failed')
  if (text.includes('running') || text.includes('generating') || text === 'analyzed' || text === 'materials_ready') return t('cloneTasks.status.running')
  if (text === 'ready_for_review') return t('cloneTasks.status.review')
  return t('cloneTasks.status.running')
}

function humanRunMode(runMode?: 'auto' | 'manual') {
  return runMode === 'auto' ? t('cloneTasks.runMode.auto') : t('cloneTasks.runMode.manual')
}

function statusTone(status?: string) {
  const text = String(status || '').toLowerCase()
  if (text.includes('done') || text.includes('complete')) return 'success'
  if (text.includes('fail') || text.includes('error')) return 'danger'
  if (text === 'draft') return 'neutral'
  if (text === 'ready_for_review') return 'warning'
  return 'info'
}

function shortPath(input?: string) {
  const text = String(input || '').trim()
  if (!text) return '--'
  const parts = text.split(/[/\\]/).filter(Boolean)
  return parts.slice(-1)[0] || '--'
}

function compactError(input?: string, max = 44) {
  const text = String(input || '').replace(/\s+/g, ' ').trim()
  if (!text) return ''
  return text.length > max ? `${text.slice(0, max)}...` : text
}

function toFileSrc(input?: string, version?: string | number) {
  const text = String(input || '').trim()
  if (!text) return ''
  if (/^(https?:|data:|vg:|file:)/i.test(text)) return text
  const versionText = String(version ?? '').trim()
  return versionText
    ? `vg://file?path=${encodeURIComponent(text)}&v=${encodeURIComponent(versionText)}`
    : `vg://file?path=${encodeURIComponent(text)}`
}

function itemPlayableVideoPath(item?: CloneProjectSummary | null) {
  if (!item) return ''
  return String(item.finalOutputPath || item.previewOutputPath || '').trim()
}

function itemHasAppliedSubtitle(item?: CloneProjectSummary | null) {
  return Boolean(item?.subtitleOverlayActive && String(item?.subtitleOutputPath || '').trim())
}

function itemCoverSrc(item: CloneProjectSummary) {
  return toFileSrc(
    item.coverAssetPath ||
      item.previewOutputPath ||
      item.finalOutputPath ||
      item.referenceVideoPath ||
      '',
  )
}

function formatTime(value?: number) {
  if (!value) return '--'
  return new Date(value).toLocaleString(locale.value)
}

/** 今天的只写钟点，更早的写日期 */
function shortTime(value?: number) {
  if (!value) return '--'
  const date = new Date(value)
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(locale.value)
}

function stepIndex(step?: string) {
  if (step === 'reference_analysis') return 0
  if (step === 'script_generation') return 1
  if (step === 'identity_grid') return 2
  if (step === 'storyboard_design') return 3
  if (step === 'storyboard_videos') return 4
  if (step === 'final_compose') return 5
  return 0
}

const STEPS = ['reference_analysis', 'script_generation', 'identity_grid', 'storyboard_design', 'storyboard_videos', 'final_compose']
const stepState = (item: CloneProjectSummary, index: number) => (index < stepIndex(item.currentStep) || item.progressPercent >= 100 ? 'done' : index === stepIndex(item.currentStep) ? 'active' : 'waiting')
const progressText = (item: CloneProjectSummary) => (statusTone(item.status) === 'success' ? ut('k_lay_video_all_steps') : `${t('cloneUi.stepOf', { n: Math.min(6, stepIndex(item.currentStep) + 1) })} · ${humanStep(item.currentStep)}`)
const taskSub = (item: CloneProjectSummary) => [humanRunMode(item.runMode), item.selectedModelIdentityName].filter(Boolean).join(' · ')
const taskTip = (item: CloneProjectSummary) => [item.title, taskSub(item), shortPath(item.referenceVideoName || item.referenceVideoPath)].filter((text) => text && text !== '--').join('\n')
const canSubtitle = (item: CloneProjectSummary) => subtitleFeatureReady.value && Boolean(item.finalOutputPath) && !itemHasAppliedSubtitle(item)

function toggleSortOrder() {
  sortOrder.value = sortOrder.value === 'created_desc' ? 'created_asc' : 'created_desc'
  currentPage.value = 1
}

function syncSelectionWithRows(list: CloneProjectSummary[]) {
  const available = new Set(list.map((item) => item.id))
  selectedIds.value = selectedIds.value.filter((id) => available.has(id))
}

function toggleSelected(id: string) {
  if (!id) return
  if (selectedSet.value.has(id)) {
    selectedIds.value = selectedIds.value.filter((item) => item !== id)
    return
  }
  selectedIds.value = [...selectedIds.value, id]
}

function toggleSelectCurrentPage() {
  if (!pagedRows.value.length) return
  if (allCurrentPageSelected.value) {
    const currentPageIdSet = new Set(pagedRows.value.map((item) => item.id))
    selectedIds.value = selectedIds.value.filter((id) => !currentPageIdSet.has(id))
    return
  }
  const merged = new Set(selectedIds.value)
  for (const item of pagedRows.value) merged.add(item.id)
  selectedIds.value = Array.from(merged)
}

function goToPage(page: number) {
  currentPage.value = Math.max(1, Math.min(page, pageCount.value))
}

async function exportSelectedFinalVideos() {
  if (exporting.value) return
  if (!selectedIds.value.length) {
    notify(t('autoUi.k_ef895767d0b6'))
    return
  }
  const dir = await window.api.pickDir({ title: t('autoUi.k_202d29a7c806') })
  if (!dir) return
  exporting.value = true
  batchExportMessage.value = ''
  pushRuntimeLog(`[clone-task-list] export selected count=${selectedIds.value.length}`, 'info')
  try {
    const cloneProjectIds = selectedIds.value.map((id) => String(id || '').trim()).filter(Boolean)
    const result = await window.api.clone.exportFinalVideos({
      cloneProjectIds,
      outputDir: String(dir || '').trim(),
    }) as {
      outputDir: string
      total: number
      exported: Array<{ cloneProjectId: string; title: string; sourcePath: string; targetPath: string }>
      skipped: Array<{ cloneProjectId: string; title: string; reason: string }>
    }
    const exportedCount = result.exported.length
    const skippedCount = result.skipped.length
    batchExportMessage.value = skippedCount
      ? t('autoUi.k_9d347860fb9d', { p0: exportedCount, p1: skippedCount })
      : t('autoUi.k_c9833ddf9991', { p0: exportedCount })
    pushRuntimeLog(`[clone-task-list] export completed exported=${exportedCount} skipped=${skippedCount}`, skippedCount ? 'info' : 'success')
    if (exportedCount > 0) {
      await window.api.shell.openPath(result.outputDir)
    } else {
      notify(t('autoUi.k_7741dce6b726'))
    }
  } catch (error: any) {
    const message = String(error?.message ?? error ?? t('autoUi.k_40d21428a00a'))
    batchExportMessage.value = message
    pushRuntimeLog(`[clone-task-list] export failed message=${safeText(message, 'unknown error')}`, 'error')
    notify(message, 'error')
  } finally {
    exporting.value = false
  }
}

async function refresh() {
  loading.value = true
  pushRuntimeLog('[clone-task-list] refresh list', 'info')
  try {
    rows.value = (await window.api.clone.listProjectSummaries()) as CloneProjectSummary[]
    if (cloneGroupListReady.value) {
      groups.value = (await cloneApi.listCloneGroups()) as CloneTaskGroup[]
    } else {
      groups.value = []
    }
    const availableGroupIds = new Set([
      '__all__',
      '__ungrouped__',
      ...groups.value.map((item) => String(item.id || '').trim()).filter(Boolean),
    ])
    if (!availableGroupIds.has(String(activeGroupId.value || '').trim())) {
      activeGroupId.value = '__all__'
    }
    if (videoPreviewItem.value?.id) {
      videoPreviewItem.value = rows.value.find((item) => item.id === videoPreviewItem.value?.id) || null
      if (!videoPreviewItem.value) {
        videoPreviewDialogOpen.value = false
      }
    }
    syncSelectionWithRows(rows.value)
    goToPage(currentPage.value)
    pushRuntimeLog(`[clone-task-list] refresh completed total=${rows.value.length}`, 'success')
  } finally {
    loading.value = false
  }
}

async function ensureSubtitleFeatureReady() {
  try {
    subtitleFeatureReady.value = true
    return true
  } catch {
    subtitleFeatureReady.value = false
    return false
  }
}

function resetSubtitleDialog() {
  subtitleDialogOpen.value = false
  subtitleDialogBusy.value = false
  subtitleDialogMode.value = 'batch'
  subtitleDialogTab.value = 'title'
  subtitleTargetIds.value = []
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

function openBatchSubtitleDialog() {
  if (!subtitleEligibleSelectedCount.value) {
    notify(t('autoUi.k_edebd6eca212'))
    return
  }
  applySubtitlePreset(subtitleSelectedPreset.value)
  subtitleDialogMode.value = 'batch'
  subtitleDialogTab.value = 'title'
  subtitleTargetIds.value = subtitleEligibleSelectedRows.value.map((item) => item.id)
  subtitleDialogOpen.value = true
}

function openSingleSubtitleDialog(item: CloneProjectSummary) {
  if (!String(item.finalOutputPath || '').trim()) {
    notify(t('autoUi.k_611c5541cc75'))
    return
  }
  applySubtitlePreset(subtitleSelectedPreset.value)
  subtitleDialogMode.value = 'single'
  subtitleDialogTab.value = 'title'
  subtitleTargetIds.value = [item.id]
  subtitleDialogOpen.value = true
}

function closeSubtitleDialog() {
  if (subtitleDialogBusy.value) return
  resetSubtitleDialog()
}

/** 新弹窗交来的标题和样式，放进原来的变量后走原来的提交 */
function onSubtitleDialogSubmit(payload: SubtitleDialogSubmit) {
  subtitleTitleStrategy.value = payload.titleStrategy
  subtitleTitleText.value = payload.titleText
  subtitleTitlePoolText.value = payload.titlePoolText
  Object.assign(subtitleCaptionStyle, payload.captionStyle)
  void submitSubtitleDialog()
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

async function submitSubtitleDialog() {
  if (subtitleDialogBusy.value) return
  const targets = rows.value.filter((item) => subtitleTargetIds.value.includes(item.id) && String(item.finalOutputPath || '').trim())
  if (!targets.length) {
    notify(t('autoUi.k_30b14820e92b'))
    return
  }
  subtitleDialogBusy.value = true
  try {
    const ready = await ensureSubtitleFeatureReady()
    if (!ready) throw new Error(t('autoUi.k_4e5144b22529'))
    const titleConfig = buildSubtitleTitleConfig()
    const sourceItems = targets.map((item) => ({
      id: `clone-${item.id}`,
      sourceType: 'clone_final' as const,
      sourceVideoPath: String(item.finalOutputPath || '').trim(),
      sourceProjectId: item.id,
      sourceProjectTitle: item.title,
      fileName: item.title || item.referenceVideoName || item.id,
      coverImagePath: item.coverAssetPath || undefined,
    }))
    pushRuntimeLog(`[clone-task-list] subtitle submit count=${targets.length}`, 'info')
    const result = await window.api.clone.generateSubtitleVideosForProjects({
      name: t('autoUi.k_f5cd5ed7c729', { p0: new Date().toLocaleString('zh-CN') }),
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
    const sourceById = new Map((result.sourceItems || []).map((item) => [item.id, item] as const))
    const targetBySourceItemId = new Map(targets.map((item) => [`clone-${item.id}`, item.id] as const))
    const appliedProjectIds = new Set<string>()
    for (const output of result.outputs || []) {
      if (output.renderStatus !== 'success' || !String(output.outputVideoPath || '').trim()) continue
      const source = sourceById.get(output.sourceItemId)
      const cloneProjectId =
        String(source?.sourceProjectId || '').trim() ||
        String(targetBySourceItemId.get(String(output.sourceItemId || '').trim()) || '').trim() ||
        String(output.sourceItemId || '')
          .trim()
          .replace(/^clone-/, '')
      if (!cloneProjectId) continue
      await window.api.clone.applySubtitleVideoToProject({
        cloneProjectId,
        subtitleVideoPath: String(output.outputVideoPath || '').trim(),
        subtitleCoverImagePath: String(output.coverImagePath || '').trim() || undefined,
      })
      appliedProjectIds.add(cloneProjectId)
    }
    await refresh()
    pushRuntimeLog(`[clone-task-list] subtitle applied count=${appliedProjectIds.size}`, 'success')
    if (!appliedProjectIds.size) {
      notify(t('autoUi.k_af898b777e0a'))
      return
    }
    resetSubtitleDialog()
  } catch (error: any) {
    const message = String(error?.message ?? error ?? t('autoUi.k_7666d6b95883'))
    pushRuntimeLog(`[clone-task-list] subtitle failed message=${safeText(message, 'unknown error')}`, 'error')
    notify(message, 'error')
  } finally {
    subtitleDialogBusy.value = false
  }
}

async function revertSubtitleFromPreview() {
  const item = videoPreviewItem.value
  if (!item?.id) return
  if (!itemHasAppliedSubtitle(item)) {
    notify(t('autoUi.k_21f9743c8890'))
    return
  }
  const ok = await askConfirm(t('autoUi.k_3fd479589dc0'), { danger: true })
  if (!ok) return
  videoPreviewSaving.value = true
  try {
    await window.api.clone.revertSubtitleVideoFromProject({ cloneProjectId: item.id })
    await refresh()
    pushRuntimeLog(`[clone-task-list] subtitle reverted id=${item.id}`, 'success')
  } catch (error: any) {
    const message = String(error?.message ?? error ?? t('autoUi.k_cd66ecbed04b'))
    pushRuntimeLog(`[clone-task-list] subtitle revert failed message=${safeText(message, 'unknown error')}`, 'error')
    notify(message, 'error')
  } finally {
    videoPreviewSaving.value = false
  }
}

watch([query, statusFilter], () => {
  currentPage.value = 1
})

watch(filteredRows, () => {
  if (currentPage.value > pageCount.value) {
    currentPage.value = pageCount.value
  }
})

watch(pageSize, () => {
  if (currentPage.value > pageCount.value) {
    currentPage.value = pageCount.value
  }
})

async function createTask(runModeOverride?: 'auto' | 'manual') {
  if (creating.value) return
  const nextRunMode = runModeOverride || createRunMode.value
  if (!nextRunMode) return
  creating.value = true
  pushRuntimeLog(`[clone-task-list] create task mode=${nextRunMode}`, 'info')
  try {
    const res = (await window.api.clone.createDraftProject({
      locale: 'zh-CN',
      strength: 'structure',
      runMode: nextRunMode,
    })) as { project?: { id?: string } }
    const id = String(res?.project?.id || '').trim()
    if (id) {
      pushRuntimeLog(`[clone-task-list] create task completed id=${id}`, 'success')
      if (!runModeOverride) createRunMode.value = ''
      void router.push(`/clone/${id}`)
      return
    }
    pushRuntimeLog('[clone-task-list] create task missing project id', 'error')
    console.error('[clone-task-list] create-task-missing-id', res)
  } catch (error) {
    pushRuntimeLog(`[clone-task-list] create task failed message=${safeText((error as any)?.message ?? error, 'unknown error')}`, 'error')
    console.error('[clone-task-list] create-task-error', error)
  } finally {
    creating.value = false
  }
}

async function removeTaskWithMode(id: string, force = false) {
  if (!id) return
  removingId.value = id
  pushRuntimeLog(`[clone-task-list] remove task id=${id} force=${force ? 'true' : 'false'}`, 'info')
  try {
    await window.api.clone.removeProject({ cloneProjectId: id, force })
    await refresh()
    pushRuntimeLog(`[clone-task-list] remove task completed id=${id}`, 'success')
  } finally {
    removingId.value = ''
  }
}

function isRunningTask(item: CloneProjectSummary) {
  const statusText = String(item?.status || '').trim().toLowerCase()
  return statusText.includes('running') || statusText.includes('generating') || statusText === 'analyzed' || statusText === 'materials_ready'
}

async function confirmRemoveTask(item: CloneProjectSummary) {
  if (!item?.id) return
  const title = item.title || item.id
  const running = isRunningTask(item)
  const ok = await askConfirm(t(running ? 'autoUi.k_99c39b2e596c' : 'autoUi.k_359076513d55', { p0: title }), { danger: true })
  if (!ok) return
  await removeTaskWithMode(item.id, running)
}

async function confirmBatchRemoveTasks() {
  if (removingId.value) return
  if (!selectedRows.value.length) {
    notify(t('autoUi.k_5b94c8359e3c'))
    return
  }
  const total = selectedRows.value.length
  const runningCount = runningSelectedCount.value
  const message = runningCount
    ? t('autoUi.k_341eddf3a668', { p0: total, p1: runningCount })
    : t('autoUi.k_c2fe11a9ecb4', { p0: total })
  const ok = await askConfirm(message, { danger: true })
  if (!ok) return
  batchExportMessage.value = ''
  pushRuntimeLog(`[clone-task-list] batch remove selected count=${total} running=${runningCount}`, 'info')
  try {
    for (const item of selectedRows.value) {
      await removeTaskWithMode(item.id, isRunningTask(item))
    }
    selectedIds.value = []
    pushRuntimeLog(`[clone-task-list] batch remove completed count=${total}`, 'success')
  } catch (error: any) {
    const messageText = String(error?.message ?? error ?? t('autoUi.k_b59edb270d91'))
    pushRuntimeLog(`[clone-task-list] batch remove failed message=${safeText(messageText, 'unknown error')}`, 'error')
    notify(messageText, 'error')
  }
}

function openRenameDialog(item: CloneProjectSummary) {
  if (!item?.id) return
  renamingId.value = item.id
  renameDraft.value = String(item.title || '').trim()
  renameDialogOpen.value = true
}

function closeRenameDialog() {
  if (savingRename.value) return
  renameDialogOpen.value = false
  renamingId.value = ''
  renameDraft.value = ''
}

async function submitRename() {
  const cloneProjectId = String(renamingId.value || '').trim()
  const title = String(renameDraft.value || '').trim()
  if (!cloneProjectId) return
  if (!title) {
    notify(t('autoUi.k_95b1ba060985'))
    return
  }
  savingRename.value = true
  try {
    await window.api.clone.updateProjectMeta({ cloneProjectId, title })
    await refresh()
    closeRenameDialog()
  } catch (error: any) {
    notify(t('autoUi.k_9910887469a0', { p0: String(error?.message ?? error ?? t('autoUi.k_5f76edc5de7b')) }), 'error')
  } finally {
    savingRename.value = false
  }
}

function openCreateGroupDialog() {
  if (!cloneGroupCreateReady.value) return
  groupDialogMode.value = 'create'
  groupDraft.value = ''
  editingGroupId.value = ''
  movingProjectIds.value = []
  moveTargetGroupId.value = ''
  groupDialogOpen.value = true
}

function openRenameGroupDialog(group: CloneTaskGroup) {
  if (!group?.id || group.id === '__ungrouped__' || !cloneGroupRenameReady.value) return
  groupDialogMode.value = 'rename'
  groupDraft.value = String(group.name || '').trim()
  editingGroupId.value = group.id
  movingProjectIds.value = []
  moveTargetGroupId.value = ''
  groupDialogOpen.value = true
}

function openMoveSingleDialog(item: CloneProjectSummary) {
  if (!item?.id) return
  if (!hasCloneGroupApi('assignCloneProjectsToGroup')) return
  groupDialogMode.value = 'move_single'
  movingProjectIds.value = [item.id]
  moveTargetGroupId.value = String(item.groupId || '').trim() || '__ungrouped__'
  groupDraft.value = ''
  editingGroupId.value = ''
  groupDialogOpen.value = true
}

function openMoveBatchDialog() {
  if (!hasCloneGroupApi('assignCloneProjectsToGroup')) return
  if (!selectedIds.value.length) {
    notify(t('autoUi.k_e0461d4f37a4'))
    return
  }
  groupDialogMode.value = 'move_batch'
  movingProjectIds.value = [...selectedIds.value]
  moveTargetGroupId.value = '__ungrouped__'
  groupDraft.value = ''
  editingGroupId.value = ''
  groupDialogOpen.value = true
}

function closeGroupDialog() {
  if (savingGroup.value) return
  groupDialogOpen.value = false
  groupDialogMode.value = 'create'
  groupDraft.value = ''
  editingGroupId.value = ''
  movingProjectIds.value = []
  moveTargetGroupId.value = ''
}

async function submitGroupDialog() {
  savingGroup.value = true
  try {
    if (groupDialogMode.value === 'create') {
      if (!hasCloneGroupApi('createCloneGroup')) return
      const name = String(groupDraft.value || '').trim()
      if (!name) {
        notify(t('autoUi.k_c8f0c4c18bb0'))
        return
      }
      await cloneApi.createCloneGroup({ name })
    } else if (groupDialogMode.value === 'rename') {
      if (!hasCloneGroupApi('renameCloneGroup')) return
      const groupId = String(editingGroupId.value || '').trim()
      const name = String(groupDraft.value || '').trim()
      if (!groupId) return
      if (!name) {
        notify(t('autoUi.k_c8f0c4c18bb0'))
        return
      }
      await cloneApi.renameCloneGroup({ groupId, name })
    } else {
      if (!hasCloneGroupApi('assignCloneProjectsToGroup')) return
      const groupId = moveTargetGroupId.value === '__ungrouped__' ? undefined : String(moveTargetGroupId.value || '').trim() || undefined
      if (!movingProjectIds.value.length) return
      await cloneApi.assignCloneProjectsToGroup({
        cloneProjectIds: movingProjectIds.value,
        groupId,
      })
    }
    await refresh()
    closeGroupDialog()
  } catch (error: any) {
    notify(String(error?.message ?? error ?? t('autoUi.k_09e424b5e896')), 'error')
  } finally {
    savingGroup.value = false
  }
}

async function confirmRemoveGroup(group: CloneTaskGroup) {
  if (!group?.id || group.id === '__ungrouped__') return
  if (!cloneGroupRemoveReady.value) return
  const ok = await askConfirm(t('autoUi.k_c751ada771d4', { p0: group.name }), { danger: true })
  if (!ok) return
  try {
    await cloneApi.removeCloneGroup({ groupId: group.id })
    if (activeGroupId.value === group.id) activeGroupId.value = '__ungrouped__'
    await refresh()
  } catch (error: any) {
    notify(String(error?.message ?? error ?? t('autoUi.k_3e61ca4d78d6')), 'error')
  }
}

function openTask(id: string) {
  if (!id) return
  void router.push(`/clone/${id}`)
}

function openVideoPreview(item: CloneProjectSummary) {
  if (!itemPlayableVideoPath(item)) {
    openTask(item.id)
    return
  }
  videoPreviewItem.value = item
  videoPreviewDialogOpen.value = true
}

function closeVideoPreview() {
  if (videoPreviewSaving.value) return
  videoPreviewDialogOpen.value = false
  videoPreviewItem.value = null
}

async function savePreviewVideo() {
  const sourcePath = itemPlayableVideoPath(videoPreviewItem.value)
  if (!sourcePath || videoPreviewSaving.value) return
  videoPreviewSaving.value = true
  try {
    const result = await window.api.saveFileAs({
      sourcePath,
      defaultFileName: sourcePath.split(/[\\/]/).pop() || 'video.mp4',
      title: t('autoUi.k_c9c7b18b7dc3'),
    })
    if (result?.ok && !result?.canceled) {
      pushRuntimeLog(`[clone-task-list] save preview video success path=${safeText(result.filePath, '')}`, 'success')
    }
  } catch (error: any) {
    const message = String(error?.message ?? error ?? t('autoUi.k_48e14333c941'))
    pushRuntimeLog(`[clone-task-list] save preview video failed message=${safeText(message, 'unknown error')}`, 'error')
    notify(message, 'error')
  } finally {
    videoPreviewSaving.value = false
  }
}

async function revealPreviewVideo() {
  const sourcePath = itemPlayableVideoPath(videoPreviewItem.value)
  if (!sourcePath) return
  await window.api.shell.showItemInFolder(sourcePath)
}

function openErrorDialog(item: CloneProjectSummary) {
  const text = String(item.lastError || '').trim()
  if (!text) return
  errorDialogTitle.value = item.title || item.id
  errorDialogMessage.value = text
  errorDialogOpen.value = true
}

function closeErrorDialog() {
  errorDialogOpen.value = false
  errorDialogTitle.value = ''
  errorDialogMessage.value = ''
}

function handlePointerDown(event: Event) {
  const target = event.target as HTMLElement | null
  if (!target?.closest('.ctl-create')) createMenuOpen.value = false
}

/** 电脑端的「爆款复刻」是新拍法，这里是旧版；网页没有新拍法，这里就是复刻 */
const isOldTool = Boolean(window.api.viralShoot)

function startTask(mode: 'auto' | 'manual') {
  createMenuOpen.value = false
  void createTask(mode)
}

function clearFilters() {
  statusFilter.value = 'all'
  query.value = ''
  activeGroupId.value = '__all__'
}

const brokenCovers = ref(new Set<string>())
function isVideoSrc(src: string) {
  return /\.(mp4|mov|webm|mkv|m4v)(?:$|[?&#])/i.test(decodeURIComponent(src))
}
function coverKind(item: CloneProjectSummary): 'image' | 'video' | 'none' {
  const src = itemCoverSrc(item)
  if (!src || brokenCovers.value.has(item.id)) return 'none'
  return isVideoSrc(src) ? 'video' : 'image'
}
function markCoverBroken(id: string) {
  const next = new Set(brokenCovers.value)
  next.add(id)
  brokenCovers.value = next
}

function onRowDblClick(event: MouseEvent, id: string) {
  if ((event.target as HTMLElement | null)?.closest('button, input, label')) return
  openTask(id)
}

onMounted(() => {
  document.addEventListener('pointerdown', handlePointerDown)
  offRuntimeLog = window.api.clone.onRuntimeLog?.((payload) => {
    const message = safeText(payload?.message ?? payload, '')
    if (!message) return
    const level = payload?.level === 'error' || payload?.level === 'success' ? payload.level : 'info'
    pushRuntimeLog(message, level)
  })
  void ensureSubtitleFeatureReady()
  void refresh()
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handlePointerDown)
  offRuntimeLog?.()
  offRuntimeLog = undefined
})
</script>

<template>
  <div class="vg-scope vg-page ctl-page">
    <KmPageHead :title="isOldTool ? ut('k_vs_old') : t('cloneTasks.title')" :desc="pageDesc" :icon="Copy" :back="isOldTool" @back="router.push('/clone')">
      <button type="button" class="vg-btn km-icon-btn" data-testid="clone-list-logs" :title="t('cloneUi.runLog')" :aria-label="t('cloneUi.runLog')" @click="runtimeDialogOpen = true"><ScrollText :size="16" /></button>
      <div class="ctl-create">
        <button type="button" class="vg-btn vg-btn--primary ctl-create-btn" data-testid="clone-create-task" :disabled="creating" @click="startTask('auto')">
          <LoaderCircle v-if="creating" :size="16" class="vg-spin" /><Plus v-else :size="16" />
          {{ creating ? t('cloneTasks.actions.creating') : t('cloneTasks.actions.create') }}
          <span class="ctl-create-btn__more" role="button" tabindex="0" data-testid="clone-create-task-more" :title="t('cloneUi.createTitle')" :aria-label="t('cloneUi.createTitle')" @click.stop="createMenuOpen = !createMenuOpen" @keydown.enter.stop.prevent="createMenuOpen = !createMenuOpen">
            <ChevronDown :size="14" />
          </span>
        </button>
        <div v-if="createMenuOpen" class="ctl-create__menu" role="menu">
          <div class="ctl-create__title">{{ t('cloneUi.createTitle') }}</div>
          <button type="button" class="ctl-create__option" role="menuitem" data-testid="clone-create-auto" @click="startTask('auto')">
            <Sparkles :size="18" />
            <span class="ctl-create__copy"><strong>{{ t('cloneTasks.runMode.auto') }}</strong><small>{{ t('cloneUi.autoDesc') }}</small></span>
          </button>
          <button type="button" class="ctl-create__option" role="menuitem" @click="startTask('manual')">
            <Hand :size="18" />
            <span class="ctl-create__copy"><strong>{{ t('cloneTasks.runMode.manual') }}</strong><small>{{ t('cloneUi.manualDesc') }}</small></span>
          </button>
        </div>
      </div>
    </KmPageHead>

    <KmStatusFilter :model-value="statusFilter" :items="statusItems" @update:model-value="statusFilter = $event as typeof statusFilter">
      <label class="vg-search"><Search :size="15" /><input v-model="query" class="vg-input" type="search" data-testid="clone-list-search" :placeholder="t('cloneUi.search')" :aria-label="t('cloneUi.search')" /></label>
      <KmMenu :label="activeGroupLabel" testid="clone-list-groups">
        <button v-for="group in groupSidebarItems" :key="group.id" type="button" role="menuitem" :class="{ 'is-checked': activeGroupId === group.id }" @click="activeGroupId = group.id"><FolderOpen :size="14" /><span class="ctl-menu__label">{{ group.name }}</span><em>{{ group.taskCount }}</em></button>
        <hr v-if="cloneGroupCreateReady || activeOwnGroup" class="ctl-menu__line" />
        <button v-if="cloneGroupCreateReady" type="button" role="menuitem" @click="openCreateGroupDialog"><Plus :size="14" />{{ t('cloneTasks.groups.create') }}</button>
        <template v-if="activeOwnGroup">
          <button v-if="cloneGroupRenameReady" type="button" role="menuitem" @click="openRenameGroupDialog(activeOwnGroup)"><Pencil :size="14" />{{ t('cloneTasks.actions.rename') }} · {{ activeOwnGroup.name }}</button>
          <button v-if="cloneGroupRemoveReady" type="button" role="menuitem" class="danger" @click="confirmRemoveGroup(activeOwnGroup)"><Trash2 :size="14" />{{ t('cloneTasks.actions.delete') }} · {{ activeOwnGroup.name }}</button>
        </template>
      </KmMenu>
      <button class="vg-btn" type="button" @click="toggleSortOrder">
        <ArrowDownWideNarrow v-if="sortOrder === 'created_desc'" :size="15" /><ArrowUpNarrowWide v-else :size="15" />
        {{ sortOrder === 'created_desc' ? t('cloneTasks.sort.newest') : t('cloneTasks.sort.oldest') }}
      </button>
      <KmViewSwitch v-model="viewMode" />
    </KmStatusFilter>

    <div v-if="selectedIds.length" class="ctl-selbar" data-testid="clone-list-selection">
      <span>{{ t('cloneTasks.selectedCount', { count: selectedIds.length }) }}</span>
      <button type="button" class="vg-link" @click="selectedIds = []">{{ t('cloneUi.clearSelection') }}</button>
      <span class="ctl-selbar__gap" />
      <button type="button" class="vg-btn vg-btn--sm" :disabled="exporting || !exportableSelectedCount" @click="exportSelectedFinalVideos"><Download :size="14" />{{ exporting ? t('cloneTasks.actions.exporting') : t('cloneUi.exportFinals') }} ({{ exportableSelectedCount }})</button>
      <button v-if="cloneGroupAssignReady" type="button" class="vg-btn vg-btn--sm" @click="openMoveBatchDialog"><FolderInput :size="14" />{{ t('cloneUi.move') }}</button>
      <button v-if="subtitleFeatureReady" v-need="['create','spendPoints']" type="button" class="vg-btn vg-btn--sm" :disabled="!subtitleEligibleSelectedCount" @click="openBatchSubtitleDialog"><Captions :size="14" />{{ t('cloneUi.subtitle') }} ({{ subtitleEligibleSelectedCount }})</button>
      <button v-need="['create','exportDelete']" type="button" class="vg-btn vg-btn--sm vg-btn--danger" :disabled="Boolean(removingId)" @click="confirmBatchRemoveTasks"><Trash2 :size="14" />{{ removingId ? t('cloneTasks.actions.deleting') : t('cloneUi.delete') }}</button>
    </div>

    <!-- ---------- List ---------- -->
    <div v-if="filteredRows.length && viewMode === 'list'" class="vg-table-wrap ctl-table">
      <table class="vg-table">
        <thead>
          <tr>
            <th class="chk"><input type="checkbox" :checked="allCurrentPageSelected" :title="t('cloneUi.selectPage')" :aria-label="t('cloneUi.selectPage')" @change="toggleSelectCurrentPage" /></th>
            <th>{{ ut('k_3172b317f9fc') }}</th>
            <th>{{ ut('k_62e951a692ff') }}</th>
            <th>{{ t('cloneTasks.columns.progress') }}</th>
            <th class="is-extra">{{ t('cloneUi.group') }}</th>
            <th class="num is-extra">{{ t('cloneTasks.steps.videos') }}</th>
            <th class="is-extra">{{ ut('k_lay_video_final') }}</th>
            <th class="is-extra">{{ t('cloneTasks.columns.updated') }}</th>
            <th class="num">{{ t('cloneTasks.columns.actions') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in pagedRows" :key="item.id" :data-project-id="item.id" :class="{ 'is-selected': selectedSet.has(item.id) }" @dblclick="onRowDblClick($event, item.id)">
            <td class="chk"><input type="checkbox" :checked="selectedSet.has(item.id)" :aria-label="item.title" @change="toggleSelected(item.id)" /></td>
            <td>
              <div class="ctl-task">
                <button type="button" class="ctl-thumb" :title="itemPlayableVideoPath(item) ? t('cloneUi.play') : t('cloneUi.open')" :aria-label="itemPlayableVideoPath(item) ? t('cloneUi.play') : t('cloneUi.open')" @click="openVideoPreview(item)">
                  <img v-if="coverKind(item) === 'image'" :src="itemCoverSrc(item)" alt="" loading="lazy" decoding="async" @error="markCoverBroken(item.id)" />
                  <video v-else-if="coverKind(item) === 'video'" :src="`${itemCoverSrc(item)}#t=0.5`" muted preload="metadata" @error="markCoverBroken(item.id)" />
                  <Video v-else :size="18" />
                </button>
                <div class="ctl-task__copy">
                  <button type="button" class="ctl-task__name" :title="taskTip(item)" @click="openTask(item.id)">{{ item.title }}</button>
                  <small>{{ taskSub(item) }}</small>
                </div>
              </div>
            </td>
            <td><span class="km-tag" :class="statusTone(item.status)">{{ humanStatus(item.status) }}</span></td>
            <td>
              <span class="ctl-progress">
                <span :class="{ 'vg-muted': statusTone(item.status) === 'success' }">{{ progressText(item) }}</span>
                <span v-if="statusTone(item.status) === 'info'" class="ctl-steps" :title="`${item.progressPercent}%`"><i v-for="index in 6" :key="index" :class="`is-${stepState(item, index - 1)}`" /></span>
                <button v-if="item.lastError" type="button" class="vg-link" :title="compactError(item.lastError, 120)" @click="openErrorDialog(item)">{{ t('cloneTasks.actions.viewError') }}</button>
              </span>
            </td>
            <td class="is-extra"><span class="vg-ellipsis ctl-group">{{ item.groupName || t('cloneTasks.groups.ungrouped') }}</span></td>
            <td class="num is-extra" :title="t('cloneTasks.materialCount', { images: item.productReferenceImageCount || 0, videos: item.generatedVideoCount || 0 })">{{ item.shotCount ? `${item.generatedVideoCount || 0}/${item.shotCount}` : '—' }}</td>
            <td class="is-extra" :class="{ 'vg-muted': !item.finalOutputPath }">{{ item.finalOutputPath ? ut('k_79c74f41ca9e') : ut('k_aef4104370ae') }}</td>
            <td class="is-extra" :title="formatTime(item.updatedAt)">{{ shortTime(item.updatedAt) }}</td>
            <td class="num">
              <span class="ctl-actions">
                <button type="button" class="vg-btn vg-btn--sm" @click="openTask(item.id)">{{ ut('k_65fc81e16119') }}</button>
                <KmMenu sm testid="clone-row-more">
                  <button v-if="itemPlayableVideoPath(item)" type="button" role="menuitem" @click="openVideoPreview(item)"><Play :size="14" />{{ t('cloneUi.play') }}</button>
                  <button type="button" role="menuitem" @click="openRenameDialog(item)"><Pencil :size="14" />{{ t('cloneTasks.actions.rename') }}</button>
                  <button v-if="cloneGroupAssignReady" type="button" role="menuitem" @click="openMoveSingleDialog(item)"><FolderInput :size="14" />{{ t('cloneUi.move') }}</button>
                  <button v-if="canSubtitle(item)" type="button" role="menuitem" @click="openSingleSubtitleDialog(item)"><Captions :size="14" />{{ t('cloneUi.subtitle') }}</button>
                  <button v-need="['create','exportDelete']" type="button" role="menuitem" class="danger" :disabled="removingId === item.id" @click="confirmRemoveTask(item)"><Trash2 :size="14" />{{ t('cloneTasks.actions.delete') }}</button>
                </KmMenu>
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- ---------- Grid ---------- -->
    <VideoTaskGrid v-else-if="filteredRows.length" :ref="setCardGrid" class="ctl-cards" :list="false" :picking="selectedIds.length > 0">
      <VideoTaskCard
        v-for="item in pagedRows"
        :key="item.id"
        :data-project-id="item.id"
        :title="item.title"
        :sub="taskTip(item).split('\n').slice(1).join('\n')"
        :thumb="coverKind(item) === 'none' ? '' : itemCoverSrc(item)"
        :thumb-video="coverKind(item) === 'video'"
        :playable="Boolean(itemPlayableVideoPath(item))"
        :tone="statusTone(item.status)"
        :state="humanStatus(item.status)"
        :note="shortTime(item.updatedAt)"
        :note-tip="formatTime(item.updatedAt)"
        :line="item.lastError ? compactError(item.lastError, 60) : progressText(item)"
        :line-tone="item.lastError ? 'danger' : undefined"
        :steps="statusTone(item.status) === 'info' ? STEPS.map((step, index) => ({ state: stepState(item, index), title: humanStep(step) })) : undefined"
        :action="item.lastError ? { label: t('cloneTasks.actions.viewError') } : undefined"
        :selected="selectedSet.has(item.id)"
        :labels="{ select: ut('k_70b208202ce5'), open: itemPlayableVideoPath(item) ? t('cloneUi.play') : t('cloneUi.open'), detail: t('cloneUi.open') }"
        @open="openVideoPreview(item)"
        @detail="openTask(item.id)"
        @select="toggleSelected(item.id)"
        @action="openErrorDialog(item)"
        @broken="markCoverBroken(item.id)"
        @dblclick="onRowDblClick($event, item.id)"
      >
        <template #menu>
          <KmMenu sm up>
            <button type="button" role="menuitem" @click="openTask(item.id)"><ExternalLink :size="14" />{{ t('cloneUi.open') }}</button>
            <button v-if="itemPlayableVideoPath(item)" type="button" role="menuitem" @click="openVideoPreview(item)"><Play :size="14" />{{ t('cloneUi.play') }}</button>
            <button type="button" role="menuitem" @click="openRenameDialog(item)"><Pencil :size="14" />{{ t('cloneTasks.actions.rename') }}</button>
            <button v-if="cloneGroupAssignReady" type="button" role="menuitem" @click="openMoveSingleDialog(item)"><FolderInput :size="14" />{{ t('cloneUi.move') }}</button>
            <button v-if="canSubtitle(item)" type="button" role="menuitem" @click="openSingleSubtitleDialog(item)"><Captions :size="14" />{{ t('cloneUi.subtitle') }}</button>
            <button v-need="['create','exportDelete']" type="button" role="menuitem" class="danger" :disabled="removingId === item.id" @click="confirmRemoveTask(item)"><Trash2 :size="14" />{{ t('cloneTasks.actions.delete') }}</button>
          </KmMenu>
        </template>
      </VideoTaskCard>
    </VideoTaskGrid>

    <!-- ---------- Empty ---------- -->
    <div v-else class="vg-card vg-empty ctl-empty">
      <span class="vg-empty__icon"><LoaderCircle v-if="loading" :size="24" class="vg-spin" /><Wand2 v-else :size="24" /></span>
      <template v-if="loading"><h3>{{ t('cloneTasks.empty.loading') }}</h3><p>{{ t('cloneTasks.empty.wait') }}</p></template>
      <template v-else-if="rows.length">
        <h3>{{ t('cloneUi.noMatch') }}</h3><p>{{ t('cloneUi.noMatchDesc') }}</p>
        <button type="button" class="vg-btn" @click="clearFilters">{{ t('cloneUi.clearFilter') }}</button>
      </template>
      <template v-else>
        <h3>{{ t('cloneTasks.empty.title') }}</h3><p>{{ t('cloneTasks.empty.desc') }}</p>
        <div class="ctl-empty__actions">
          <button type="button" class="vg-btn" :disabled="creating" @click="startTask('auto')"><Sparkles :size="16" />{{ t('cloneTasks.runMode.auto') }}</button>
          <button type="button" class="vg-btn" :disabled="creating" @click="startTask('manual')"><Hand :size="16" />{{ t('cloneTasks.runMode.manual') }}</button>
        </div>
      </template>
    </div>

    <KmPager v-model:page="currentPage" v-model:page-size="pageSize" :total="filteredRows.length" :sizes="pageSizeOptions" />

    <transition name="vg-toast">
      <div v-if="batchExportMessage && !selectedIds.length" class="vg-toast vg-toast--success ctl-toast">
        <CheckCircle2 :size="16" /><span>{{ batchExportMessage }}</span>
        <button type="button" class="vg-icon-btn vg-icon-btn--sm" @click="batchExportMessage = ''"><X :size="14" /></button>
      </div>
    </transition>

    <!-- ============ Dialogs ============ -->
    <div v-if="errorDialogOpen" class="vg-backdrop" @click.self="closeErrorDialog">
      <section class="vg-dialog vg-dialog--wide" role="dialog" aria-modal="true" @click.stop>
        <header class="vg-dialog__head">
          <div class="vg-dialog__title"><span class="vg-dialog__title-icon ctl-icon-danger"><AlertTriangle :size="20" /></span><div><h2>{{ t('autoUi.k_6bd471fe24ae') }}</h2><p>{{ errorDialogTitle }}</p></div></div>
          <button type="button" class="vg-icon-btn" :aria-label="t('cloneUi.close')" @click="closeErrorDialog"><X :size="18" /></button>
        </header>
        <div class="vg-dialog__body"><pre class="ctl-error-text">{{ errorDialogMessage }}</pre></div>
      </section>
    </div>

    <div v-if="renameDialogOpen" class="vg-backdrop" @click.self="closeRenameDialog">
      <form class="vg-dialog ctl-dialog-sm" role="dialog" aria-modal="true" @click.stop @submit.prevent="submitRename">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><Pencil :size="20" /></span><div><h2>{{ t('autoUi.k_29f5ec945b98') }}</h2><p>{{ t('autoUi.k_cf099d4c47c6') }}</p></div></div>
          <button type="button" class="vg-icon-btn" :disabled="savingRename" @click="closeRenameDialog"><X :size="18" /></button>
        </header>
        <div class="vg-dialog__body">
          <label class="vg-field"><span class="vg-field__label">{{ t('autoUi.k_2e3046989973') }}</span><input v-model.trim="renameDraft" class="vg-input" type="text" maxlength="80" autofocus :placeholder="t('autoUi.k_5169b9ecce30')" /></label>
        </div>
        <footer class="vg-dialog__foot"><div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" :disabled="savingRename" @click="closeRenameDialog">{{ t('autoUi.k_4d0b4688c787') }}</button>
          <button type="submit" class="vg-btn vg-btn--primary" :disabled="savingRename || !renameDraft.trim()">{{ savingRename ? t('autoUi.k_d70d425039f2') : t('autoUi.k_fadf24dbc5a9') }}</button>
        </div></footer>
      </form>
    </div>

    <div v-if="videoPreviewDialogOpen && videoPreviewItem" class="vg-backdrop" @click.self="closeVideoPreview">
      <section class="vg-dialog vg-dialog--wide ctl-preview" role="dialog" aria-modal="true" @click.stop>
        <header class="vg-dialog__head">
          <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><Play :size="20" /></span><div><h2>{{ videoPreviewItem.title || t('autoUi.k_891a69798937') }}</h2><p>{{ safeText(shortPath(itemPlayableVideoPath(videoPreviewItem)), t('autoUi.k_b31b6e8ace7e')) }}</p></div></div>
          <button type="button" class="vg-icon-btn" :disabled="videoPreviewSaving" @click="closeVideoPreview"><X :size="18" /></button>
        </header>
        <div class="ctl-preview__body">
          <div class="ctl-preview__player">
            <video v-if="itemPlayableVideoPath(videoPreviewItem)" :src="toFileSrc(itemPlayableVideoPath(videoPreviewItem), videoPreviewItem.updatedAt)" controls preload="metadata" autoplay />
            <div v-else class="ctl-preview__empty"><Video :size="28" />{{ t('autoUi.k_7422247d9267') }}</div>
          </div>
          <aside class="ctl-preview__side">
            <dl class="ctl-kv">
              <div><dt>{{ t('cloneTasks.columns.stage') }}</dt><dd><span class="km-tag" :class="statusTone(videoPreviewItem.status)">{{ humanStatus(videoPreviewItem.status) }}</span></dd></div>
              <div><dt>{{ t('autoUi.k_2b43bab7b2d0').replace(/[:：]\s*$/, '') }}</dt><dd>{{ videoPreviewItem.selectedModelIdentityName || t('autoUi.k_9e035909e964') }}</dd></div>
              <div><dt>{{ t('cloneUi.updated') }}</dt><dd>{{ formatTime(videoPreviewItem.updatedAt) }}</dd></div>
            </dl>
            <div class="ctl-preview__actions">
              <button type="button" class="vg-btn vg-btn--primary" :disabled="!videoPreviewItem.id" @click="openTask(videoPreviewItem.id)"><ExternalLink :size="15" />{{ t('autoUi.k_0d428278d9d4') }}</button>
              <button type="button" class="vg-btn" :disabled="!itemPlayableVideoPath(videoPreviewItem) || videoPreviewSaving" @click="savePreviewVideo"><Download :size="15" />{{ videoPreviewSaving ? t('autoUi.k_d70d425039f2') : t('autoUi.k_1ec4db03f027') }}</button>
              <button type="button" class="vg-btn" :disabled="!itemPlayableVideoPath(videoPreviewItem)" @click="revealPreviewVideo"><FolderOpen :size="15" />{{ t('autoUi.k_1213bb4b8d53') }}</button>
              <button v-if="subtitleFeatureReady && !itemHasAppliedSubtitle(videoPreviewItem)" type="button" class="vg-btn" :disabled="!itemPlayableVideoPath(videoPreviewItem) || videoPreviewSaving" @click="openSingleSubtitleDialog(videoPreviewItem)"><Captions :size="15" />{{ t('autoUi.k_6e4c3e5ffee8') }}</button>
              <button v-if="itemHasAppliedSubtitle(videoPreviewItem)" type="button" class="vg-btn" :disabled="videoPreviewSaving" @click="revertSubtitleFromPreview">{{ videoPreviewSaving ? t('autoUi.k_ecd814390988') : t('autoUi.k_5d2a55f19c91') }}</button>
            </div>
          </aside>
        </div>
      </section>
    </div>

    <!-- 批量添加字幕：和「视频批量字幕」同一套标题 / 样式 / 实时预览 -->
    <SubtitleStudioDialog
      :open="subtitleDialogOpen"
      :mode="subtitleDialogMode"
      :count="subtitleTargetIds.length"
      :busy="subtitleDialogBusy"
      :preview-image="rows.find((item) => subtitleTargetIds.includes(item.id))?.coverAssetPath || ''"
      @close="closeSubtitleDialog"
      @submit="onSubtitleDialogSubmit"
    />

    <div v-if="groupDialogOpen" class="vg-backdrop" @click.self="closeGroupDialog">
      <form class="vg-dialog ctl-dialog-sm" role="dialog" aria-modal="true" @click.stop @submit.prevent="submitGroupDialog">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><FolderInput :size="20" /></span>
            <div>
              <h2>{{ groupDialogMode === 'create' ? t('autoUi.k_fa4ff6b10e32') : groupDialogMode === 'rename' ? t('autoUi.k_8f62b6b255c3') : groupDialogMode === 'move_batch' ? t('autoUi.k_b6c2525a1fb6') : t('autoUi.k_fe238ad8bfec') }}</h2>
              <p>{{ groupDialogMode === 'move_batch' ? t('autoUi.k_dcf7ccbc9a09', { p0: movingProjectIds.length }) : groupDialogMode === 'move_single' ? t('autoUi.k_5cbed79340b3') : t('autoUi.k_905f3ead8016') }}</p>
            </div>
          </div>
          <button type="button" class="vg-icon-btn" :disabled="savingGroup" @click="closeGroupDialog"><X :size="18" /></button>
        </header>
        <div class="vg-dialog__body">
          <label v-if="groupDialogMode === 'create' || groupDialogMode === 'rename'" class="vg-field">
            <span class="vg-field__label">{{ t('autoUi.k_65731c12ae52') }}</span>
            <input v-model.trim="groupDraft" class="vg-input" type="text" maxlength="40" autofocus :placeholder="t('autoUi.k_5b44baabf1b4')" />
          </label>
          <label v-else class="vg-field">
            <span class="vg-field__label">{{ t('autoUi.k_b8fdfa5a79c0') }}</span>
            <select v-model="moveTargetGroupId" class="vg-input vg-select">
              <option value="__ungrouped__">{{ t('autoUi.k_8de957a7b7a2') }}</option>
              <option v-for="group in groups.filter((item) => item.id !== '__ungrouped__')" :key="group.id" :value="group.id">{{ group.name }}</option>
            </select>
          </label>
        </div>
        <footer class="vg-dialog__foot"><div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" :disabled="savingGroup" @click="closeGroupDialog">{{ t('autoUi.k_4d0b4688c787') }}</button>
          <button type="submit" class="vg-btn vg-btn--primary" :disabled="savingGroup || ((groupDialogMode === 'create' || groupDialogMode === 'rename') ? !groupDraft.trim() : false)">{{ savingGroup ? t('autoUi.k_d70d425039f2') : t('autoUi.k_fadf24dbc5a9') }}</button>
        </div></footer>
      </form>
    </div>

    <RuntimeLogDialog
      v-model="runtimeDialogOpen"
      :logs="runtimeLogs"
      :title="t('autoUi.k_a8ce402665f3')"
      :description="t('autoUi.k_ae7c05c666c4')"
      :hint="t('autoUi.k_cae376183ef8')"
      :empty-description="t('autoUi.k_f8ea28d7b865')"
      no-fab
    />
  </div>
</template>

<style scoped>
.ctl-create { position: relative; }
.ctl-create-btn__more { display: inline-flex; align-items: center; align-self: stretch; margin-right: -6px; padding: 0 2px 0 8px; border-left: 1px solid color-mix(in srgb, var(--km-ink) 30%, transparent); cursor: pointer; }
.ctl-create__menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: var(--km-z-dropdown); width: 320px; padding: 6px; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-raised); box-shadow: var(--km-shadow); }
.ctl-create__title { padding: 6px 10px; color: var(--km-muted); font-size: 12px; font-weight: 600; }
.ctl-create__option { display: flex; align-items: flex-start; gap: 12px; width: 100%; padding: 10px; border: 0; border-radius: var(--km-radius-md); background: none; color: var(--km-text); text-align: left; cursor: pointer; }
.ctl-create__option:hover { background: var(--km-hover); }
.ctl-create__option > svg { flex-shrink: 0; margin-top: 2px; color: var(--km-brand-text); }
.ctl-create__copy { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.ctl-create__copy strong { font-size: 13px; }
.ctl-create__copy small { color: var(--km-muted); font-size: 12px; line-height: 1.5; }
.is-checked { color: var(--km-brand-text); }
.ctl-menu__label { flex: 1; max-width: 220px; overflow: hidden; text-overflow: ellipsis; }
.vg-menu em { color: var(--km-muted); font-style: normal; font-variant-numeric: tabular-nums; }
.ctl-menu__line { width: 100%; margin: 4px 0; border: 0; border-top: 1px solid var(--km-line); }
.ctl-selbar { position: sticky; top: 0; z-index: var(--km-z-sticky); display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 48px; padding: 7px 10px 7px 16px; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-body); font-size: 13px; }
.ctl-selbar__gap { flex: 1; }

/* 更多菜单要能伸出表格 */
.ctl-table { overflow: visible; background: var(--km-panel); }
.ctl-table th { white-space: nowrap; }
.ctl-table th:first-child { border-top-left-radius: var(--km-radius-lg); }
.ctl-table th:last-child { border-top-right-radius: var(--km-radius-lg); }
.ctl-task { display: flex; align-items: center; gap: 12px; min-width: 0; }
.ctl-task__copy { display: flex; flex-direction: column; min-width: 0; }
.ctl-task__copy small { overflow: hidden; max-width: 320px; color: var(--km-muted); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.ctl-task__name { max-width: 320px; padding: 0; overflow: hidden; border: 0; background: none; color: var(--km-text); font-size: 14px; font-weight: 600; text-align: left; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.ctl-task__name:hover { color: var(--km-brand-text); }
.ctl-thumb { display: grid; place-items: center; width: 40px; height: 48px; flex-shrink: 0; padding: 0; overflow: hidden; border: 0; border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-muted); cursor: pointer; }
.ctl-thumb :is(img, video) { width: 100%; height: 100%; object-fit: cover; }
.ctl-progress { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
.ctl-progress > span:first-child { white-space: nowrap; }
.ctl-steps { display: inline-grid; grid-template-columns: repeat(6, 12px); gap: 3px; }
.ctl-steps i { height: 4px; border-radius: 2px; background: var(--km-border); }
.ctl-steps .is-done { background: var(--km-info); }
.ctl-steps .is-active { background: color-mix(in srgb, var(--km-info) 45%, var(--km-border)); }
.ctl-group { display: inline-block; max-width: 120px; vertical-align: middle; }
.ctl-actions { display: inline-flex; align-items: center; gap: 6px; }
.ctl-actions :deep(.km-icon-btn) { border-color: transparent; background: none; }
.ctl-empty { min-height: 320px; }
.ctl-empty__actions { display: flex; gap: 8px; margin-top: 8px; }

/* ---------- dialogs ---------- */
.ctl-dialog-sm { max-width: 460px; }
.vg-dialog__title-icon.ctl-icon-danger { color: var(--km-danger); }
.ctl-error-text { max-height: 50vh; overflow: auto; margin: 0; padding: 12px 14px; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-body); font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; word-break: break-word; }
.ctl-toast { gap: 10px; }
.ctl-preview { max-width: 960px; }
.ctl-preview__body { display: grid; grid-template-columns: minmax(0, 1fr) 280px; min-height: 0; }
.ctl-preview__player { display: grid; place-items: center; min-height: 420px; max-height: 72vh; padding: 16px; background: var(--km-canvas); }
.ctl-preview__player video { max-width: 100%; max-height: calc(72vh - 32px); border-radius: var(--km-radius-sm); }
.ctl-preview__empty { display: flex; flex-direction: column; align-items: center; gap: 8px; color: var(--km-muted); font-size: 13px; }
.ctl-preview__side { display: flex; flex-direction: column; gap: 16px; padding: 16px; border-left: 1px solid var(--km-line); }
.ctl-preview__actions { display: flex; flex-direction: column; gap: 8px; }
.ctl-preview__actions .vg-btn { justify-content: flex-start; }
.ctl-kv { display: flex; flex-direction: column; margin: 0; }
.ctl-kv > div { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--km-line); font-size: 12px; }
.ctl-kv dt { color: var(--km-muted); }
.ctl-kv dd { margin: 0; text-align: right; overflow-wrap: anywhere; }

@media (max-width: 1360px) { .ctl-task__name, .ctl-task__copy small { max-width: 190px; } }
/* 手机（网页版和手机 App 用的是同一个页面）：只留任务、状态和操作 */
@media (max-width: 767px) {
  .ctl-table :is(.is-extra, th:nth-child(4), td:nth-child(4)) { display: none; }
  .ctl-task__name, .ctl-task__copy small { max-width: 40vw; }
  .ctl-preview__body { grid-template-columns: minmax(0, 1fr); }
}
</style>
