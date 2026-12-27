<script setup lang="ts">
/** Muse 创意室：打开先看任务与成片，点「新建」才是表单。任务卡、参考图、商品行和图生视频共用。 */
import { ut } from '@/lib/uiText'
import { m } from '../components/muse/museText'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useVisiblePolling } from '@/composables/useVisiblePolling'
import {
  Captions, Check, CheckCircle2, CircleAlert, Download, FileImage, FolderOpen, Images, Info, KeyRound, LoaderCircle, Logs,
  Pause, Play, Plus, RefreshCcw, Search, SendHorizontal, ShieldCheck, Sparkles, Square, Trash2, X,
} from 'lucide-vue-next'
import { useRoute, useRouter } from 'vue-router'
import { openAssetLibraryPicker } from '@/lib/assetLibraryPicker'
import { droppedPaths } from '@/lib/droppedFiles'
import { useFullRowPaging } from '@/lib/fullRowPage'
import ProductLine from '../components/ProductLine.vue'
import RefImagePicker from '../components/RefImagePicker.vue'
import StepCard from '../components/StepCard.vue'
import VideoTaskCard from '../components/VideoTaskCard.vue'
import VideoTaskGrid from '../components/VideoTaskGrid.vue'
import KmFold from '../components/km/KmFold.vue'
import KmMenu from '../components/km/KmMenu.vue'
import KmPageHead from '../components/km/KmPageHead.vue'
import KmPager from '../components/km/KmPager.vue'
import KmStatusFilter from '../components/km/KmStatusFilter.vue'
import KmViewSwitch from '../components/km/KmViewSwitch.vue'
import SubtitleStudioDialog, { type SubtitleDialogSubmit } from '../components/subtitle/SubtitleStudioDialog.vue'
import StyleReferenceCard, { type StyleReference } from '../components/StyleReferenceCard.vue'
import MuseImageReviewDialog from '../components/muse/MuseImageReviewDialog.vue'
import StillPickDialog, { type StillPickSource } from './live-photo/StillPickDialog.vue'
import MuseMaterialDialog from '../components/muse/MuseMaterialDialog.vue'
import MusePromptCard from '../components/muse/MusePromptCard.vue'
import MuseDetailDialog from '../components/muse/MuseDetailDialog.vue'
import MuseVideoDialog from '../components/muse/MuseVideoDialog.vue'
import ProductSelectDialog from '../components/ProductSelectDialog.vue'
import MuseAccountDialog from '../components/muse/MuseAccountDialog.vue'
import { museError, museJobState, museQuotaPaused } from '../components/muse/museLabels'
import type { MuseAccount, MuseJob, MuseQueue } from '../../../../main/modules/muse-creative-studio/types'
import { vNeed } from '@/lib/teamNeed'

type Filter = 'all' | 'active' | 'image_review' | 'needs_review' | 'completed' | 'not_subtitled' | 'not_exported' | 'failed'
type Ask = { title: string; text: string; label: string; danger?: boolean; work: () => Promise<unknown> }

const FILTERS: Array<{ key: Filter; label: string; tone?: 'pending' | 'running' | 'done' | 'error' }> = [
  { key: 'all', get label() { return ut('k_778fc8f99453') } },
  { key: 'image_review', get label() { return ut('k_cb3afe9a7782') }, tone: 'pending' },
  { key: 'needs_review', get label() { return ut('k_76923ce76370') }, tone: 'pending' },
  { key: 'active', get label() { return ut('k_6f1972e48ec8') }, tone: 'running' },
  { key: 'completed', get label() { return ut('k_33246f6a5e5b') }, tone: 'done' },
  { key: 'failed', get label() { return ut('k_38b562e33268') }, tone: 'error' },
]
/** 做好的再细分，放下拉里 */
const DONE_FILTERS: Array<{ key: Filter; label: string }> = [
  { key: 'not_subtitled', get label() { return ut('k_46fd63ed6ea4') } },
  { key: 'not_exported', get label() { return ut('k_3875de324c45') } },
]
const PAGE_SIZES = [20, 40, 80]
const MAX_IMAGES = 50
const MAX_DETAILS = 4
const RULES = [
  '换图后先由你确认，通过才发给 Muse',
  '每个账号同时只跑 1 条，走自己的代理',
  '提示词只发送一次，结果不明转人工确认，不自动重发',
  '额度不足时换下一个账号；代理断开时等待恢复',
  '重启后自动找回已发送的，未发送的要手动继续',
]

const api = window.api.museCreative
const route = useRoute()
const router = useRouter()
/** 表单一直挂着（v-show），来回切换不丢没提交的内容 */
const activeTab = ref<'reference' | 'library'>('library')
function showTab(tab: 'reference' | 'library') {
  activeTab.value = tab
  document.querySelector('.ds-workspace, .web-workspace')?.scrollTo({ top: 0 })
}
const accounts = ref<MuseAccount[]>([])
const encryptionAvailable = ref(true)
const remote = ref(false)
const queue = ref<MuseQueue>({ jobs: [], paused: false, concurrency: 2, settings: { imageRetryLimit: 0, autoLocate: true } })
const products = ref<any[]>([])
const loading = ref(false)
const working = ref(false)
const error = ref('')
const accountsOpen = ref(false)
const productOpen = ref(false)
const ask = ref<Ask | null>(null)
const notice = ref('')
const playingId = ref('')
const detailId = ref('')
const selectedIds = ref<string[]>([])
const subtitleIds = ref<string[]>([])
const subtitleBusy = ref(false)
const filter = ref<Filter>('all')
const view = ref<'grid' | 'list'>('grid')
const page = ref(1)
const keyword = ref('')
const grid = ref<HTMLElement | null>(null)
const setGrid = (el: unknown) => { grid.value = (el as { $el?: HTMLElement } | null)?.$el ?? null }
const pageBase = ref(PAGE_SIZES[0]!)
const { pageSize, sizes: pageSizes } = useFullRowPaging({ grid, page, base: pageBase, choices: PAGE_SIZES, active: () => view.value === 'grid' })
const styleReference = ref<StyleReference | null>(null)
const styleProductIds = ref<string[]>([])
const materialsOpen = ref(false)
const reviewId = ref('')
const settingsOpen = ref(false)
const publishedRefs = ref(new Set<string>())
const settingsForm = reactive({ imageRetryLimit: 0, autoLocate: true })
const form = reactive({ accountId: '', imagePaths: [] as string[], prompt: '', durationSec: 10, aspect: '9:16', productId: '', swapProduct: false, detailImagePaths: [] as string[], useProductImages: false, reviewImage: true, mode: 'reference' as 'reference' | 'first_last', zoomPercent: 20 })

const inFilter = (job: MuseJob, key: Filter) =>
  key === 'all' || job.status === key
  || (key === 'active' && ['running', 'queued', 'swapping'].includes(job.status))
  || (key === 'failed' && job.status === 'cancelled')
  || (key === 'not_subtitled' && job.status === 'completed' && !job.subtitleVideoPath)
  || (key === 'not_exported' && job.status === 'completed' && !job.exportedAt)
const jobTitle = (job: MuseJob) => job.productName || job.prompt
/** 按商品名或款号找 */
const found = computed(() => {
  const word = keyword.value.trim().toLowerCase()
  return word ? queue.value.jobs.filter((job) => jobTitle(job).toLowerCase().includes(word)) : queue.value.jobs
})
const count = (key: Filter) => found.value.filter((job) => inFilter(job, key)).length
const statusItems = computed(() => FILTERS.map((item) => ({ key: item.key, label: item.label, tone: item.tone, count: count(item.key), testid: `muse-filter-${item.key}` })))
const doneFilter = computed(() => (DONE_FILTERS.some((item) => item.key === filter.value) ? filter.value : 'all'))
const filtered = computed(() => found.value.filter((job) => inFilter(job, filter.value)))
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize.value)))
const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const runningCount = computed(() => queue.value.jobs.filter((job) => job.status === 'running' || job.status === 'swapping').length)
const waitingSwap = (job: MuseJob) => job.status === 'swapping' && !job.image?.submitting && !job.image?.waiting
const queuedToSend = computed(() => queue.value.jobs.filter((job) => (job.status === 'queued' && !job.collect) || waitingSwap(job)).length)
const ready = computed(() => accounts.value.filter((item) => item.enabled && item.state === 'ready'))
const withQuota = computed(() => ready.value.filter((item) => !museQuotaPaused(item)))
const jobById = (id: string) => queue.value.jobs.find((job) => job.id === id) || null
const playing = computed(() => jobById(playingId.value))
const selectedJobs = computed(() => queue.value.jobs.filter((job) => selectedIds.value.includes(job.id)))
const selectedDone = computed(() => selectedJobs.value.filter((job) => job.status === 'completed' && job.result))
const selectedSubtitled = computed(() => selectedDone.value.filter((job) => job.subtitleVideoPath))
const selectedRemovable = computed(() => selectedJobs.value.filter((job) => !['running', 'queued', 'swapping'].includes(job.status)))
const selectedApprovable = computed(() => selectedJobs.value.filter((job) => job.status === 'image_review' && job.preparedImagePath))
const reviewing = computed(() => { const job = jobById(reviewId.value); return job?.status === 'image_review' ? job : null })
const allSelected = computed(() => Boolean(filtered.value.length) && filtered.value.every((job) => selectedIds.value.includes(job.id)))
const subtitlePreview = computed(() => { const job = jobById(subtitleIds.value[0] || ''); return job?.posterPath || job?.imagePath || '' })
const selectedProduct = computed(() => products.value.find((item) => item.id === form.productId))
const createCount = computed(() => (styleReference.value ? styleProductIds.value.length : form.imagePaths.length))
const swaps = computed(() => Boolean(styleReference.value) || form.swapProduct)
const canCreate = computed(() => Boolean(createCount.value && (styleReference.value || (form.prompt.trim() && ((!form.swapProduct && !form.useProductImages) || form.productId)))) && !working.value)
const waitingReason = computed(() => {
  if (!queuedToSend.value) return ''
  if (queue.value.paused) return m('队列已暂停，点「继续队列」后才会发送。')
  if (!queue.value.jobs.some((job) => job.status === 'queued')) return ''
  if (!ready.value.length) return m('没有可用账号，任务在等待。')
  if (!withQuota.value.length) return m('可用账号额度都不足，任务在等待；在账号管理里点「检测」可立即重试。')
  return ''
})

watch(pages, (total) => { if (page.value > total) page.value = total })
watch([filter, keyword], () => { page.value = 1; selectedIds.value = [] })

const previewSrc = (path?: string, width?: number) => (path ? `vg://file?path=${encodeURIComponent(path)}${width ? `&w=${width}` : ''}` : '')
const accountName = (id: string) => accounts.value.find((item) => item.id === id)?.name || ''
const time = (value: number) => new Date(value).toLocaleString()
const seconds = (from?: number, to?: number) => (from && to ? m('{0} 秒', Math.round((to - from) / 1000)) : '')
const timing = (job: MuseJob) => [
  [m('拿到对话'), seconds(job.timeline?.sentAt, job.timeline?.threadAt)],
  [m('出现视频'), seconds(job.timeline?.sentAt, job.timeline?.videoAt)],
].filter(([, value]) => value).map(([label, value]) => `${label} ${value}`).join(' · ')

async function refreshAccounts() {
  const result = await api.listAccounts()
  accounts.value = result.accounts
  encryptionAvailable.value = result.encryptionAvailable
  remote.value = Boolean(result.remote)
}

let lastRunning = 0
async function refreshQueue() {
  queue.value = await api.listJobs()
  if (runningCount.value !== lastRunning) await refreshAccounts()
  lastRunning = runningCount.value
}

async function refresh() {
  loading.value = true
  try {
    await Promise.all([refreshAccounts(), refreshQueue()])
  } catch (e) {
    error.value = museError(e)
  } finally {
    loading.value = false
  }
}

async function refreshPublished() {
  const tasks: any[] = await window.api.tiktokPublisher.listTasks().catch(() => [])
  publishedRefs.value = new Set(tasks.filter((task) => task.state === 'published' && task.sourceRef).map((task) => String(task.sourceRef)))
}
const isPublished = (job: MuseJob) => publishedRefs.value.has(`muse:${job.id}`)

const publish = (jobs: MuseJob[]) => act(async () => {
  const drafts: any[] = []
  for (const job of jobs) {
    drafts.push(...await window.api.tiktokPublisher.createDraftsFromPaths({
      paths: [job.subtitleVideoPath || job.result!.videoPath],
      defaults: { sourceRef: `muse:${job.id}`, posterPath: job.subtitleCoverPath || job.posterPath },
    }))
  }
  await router.push({ path: '/publish', query: { select: drafts.map((item) => item.id).join(',') } })
})

/** `?job=` from the content hub: show that job in the library. */
function showLinkedJob() {
  const id = String(route.query.job || '')
  if (!id || !jobById(id)) return
  showLibrary('all')
  detailId.value = id
  void router.replace({ path: route.path })
}

const accountsChanged = () => refreshAccounts().catch((e) => { error.value = museError(e) })

async function act(work: () => Promise<unknown>) {
  if (working.value) return
  working.value = true
  error.value = ''
  notice.value = ''
  try {
    await work()
    await refreshQueue()
  } catch (e) {
    error.value = museError(e)
  } finally {
    working.value = false
  }
}

async function confirmed() {
  const current = ask.value
  ask.value = null
  if (current) await act(current.work)
}

function addImages(paths: string[]) {
  form.imagePaths = Array.from(new Set([...form.imagePaths, ...paths])).slice(0, MAX_IMAGES)
}

async function dropImages(event: DragEvent) {
  error.value = ''
  const { paths, rejected } = await droppedPaths(event, ['jpg', 'jpeg', 'png', 'webp'])
  addImages(paths)
  if (rejected) error.value = ut('k_drop_only_image')
}

async function pickImages() {
  addImages(await window.api.pickFiles({ title: m('选择参考图'), filters: [{ name: m('图片'), extensions: ['jpg', 'jpeg', 'png', 'webp'] }], multiple: true }) || [])
}

async function pickDetails() {
  const paths = await window.api.pickFiles({ title: m('选择商品细节图'), filters: [{ name: m('图片'), extensions: ['jpg', 'jpeg', 'png', 'webp'] }], multiple: true }) || []
  const all = Array.from(new Set([...form.detailImagePaths, ...paths]))
  form.detailImagePaths = all.slice(0, MAX_DETAILS)
  notice.value = all.length > MAX_DETAILS ? m('商品细节图最多 {0} 张', MAX_DETAILS) : ''
}

async function pickFromLibrary() {
  const selected = await openAssetLibraryPicker({ type: 'image', multiple: true })
  if (selected?.length) addImages(selected.map((item) => item.filePath))
}

async function openProducts() {
  try {
    const rows = await window.api.products.list()
    products.value = Array.isArray(rows) ? rows : []
    productOpen.value = true
  } catch (e) {
    error.value = museError(e)
  }
}

function pickProduct(id: string) {
  form.productId = id
  productOpen.value = false
}

function pickStyleProducts(ids: string[]) {
  styleProductIds.value = ids
  productOpen.value = false
}

function openSettings() {
  Object.assign(settingsForm, queue.value.settings)
  settingsOpen.value = true
}

const saveSettings = () => act(async () => {
  await api.saveSettings({ ...settingsForm })
  settingsOpen.value = false
})

const approve = (jobs: MuseJob[]) => {
  ask.value = {
    title: m('通过 {0} 张换图', jobs.length),
    text: m('通过后会发给 Muse 生成 {0} 条视频，消耗 Muse 额度。{1}', jobs.length, queue.value.paused ? m('队列已暂停，要点「继续队列」才开始。') : ''),
    label: m('确定生成'),
    work: async () => {
      await api.approveImages(jobs.map((job) => job.id))
      reviewId.value = ''
      selectedIds.value = []
    },
  }
}

/** 贴真实商品出了几张图：挑一张再发给 Muse */
const stillPickId = ref('')
const stillPickJob = computed(() => jobById(stillPickId.value))
const stillPickSource = computed<StillPickSource | undefined>(() => {
  const id = stillPickId.value
  if (!id) return undefined
  return {
    load: () => api.getStillCandidates(id),
    pick: (index: number) => api.pickStill({ id, index }),
    regenerate: () => api.regenerateStills(id),
  }
})
async function onStillPicked() {
  stillPickId.value = ''
  await refresh()
}

const redoImage = (region: { x: number; y: number; width: number; height: number } | undefined, closing: boolean) => act(async () => {
  await api.redoImage({ id: reviewId.value, region, closing })
  reviewId.value = ''
})

function showLibrary(key: Filter) {
  keyword.value = ''
  filter.value = key
  showTab('library')
}

function askCreate() {
  const total = createCount.value
  const what = styleReference.value ? m('每个商品生成 1 条同款，共 {0} 条。', total) : m('每张参考图生成 1 条，共 {0} 条。', total)
  const cost = swaps.value
    ? m('会先换图 {0} 次，产生图片模型费用；{1}', styleReference.value && form.mode === 'first_last' ? total * 2 : total, form.reviewImage ? m('你确认换图后才发给 Muse。') : m('换图后直接发给 Muse，消耗 {0} 次额度。', total))
    : m('会发送 {0} 次并消耗 Muse 额度。', total)
  ask.value = {
    title: m('加入 {0} 条任务', total),
    text: `${what}${cost}${queue.value.paused ? m('队列已暂停，加入后要点「继续队列」才开始。') : ''}`,
    label: m('确定加入 {0} 条', total),
    work: async () => {
      await api.createJobs({ ...form, imagePaths: [...form.imagePaths], detailImagePaths: [...form.detailImagePaths], styleReferenceId: styleReference.value?.id, productIds: [...styleProductIds.value] })
      form.imagePaths = []
      form.detailImagePaths = []
      styleProductIds.value = []
      showLibrary('all')
    },
  }
}

function askResume() {
  ask.value = { title: m('继续队列'), text: m('会处理等待中的 {0} 条，消耗 Muse 额度；需要换图的会先产生图片费用。', queuedToSend.value), label: m('继续'), work: () => api.setQueuePaused(false) }
}

function askRetry(job: MuseJob) {
  ask.value = { title: m('重试任务'), text: job.image && !job.preparedImagePath ? m('会重新换图，产生图片模型费用。') : m('会重新发送 1 次，消耗 Muse 额度。'), label: m('确定重试'), work: () => api.retryJob(job.id) }
}

function askDismiss(job: MuseJob) {
  ask.value = { title: m('确认没有结果'), text: m('请先到 Muse 网页确认没有结果。标记后任务变成失败，可以重试。'), label: m('确认没有结果'), work: () => api.dismissJob(job.id) }
}

function askRemove(jobs: MuseJob[]) {
  const videos = jobs.filter((job) => job.result).length
  const what = jobs.length === 1 ? `「${jobTitle(jobs[0]).slice(0, 24)}」` : m('{0} 条任务', jobs.length)
  ask.value = {
    title: m('删除任务'),
    text: m('删除{0}{1}，不能恢复。已导出的文件会保留。', what, videos ? m('，包括 {0} 个视频文件和字幕版', videos) : ''),
    label: m('删除'),
    danger: true,
    work: async () => {
      const ids = jobs.map((job) => job.id)
      await api.removeJobs(ids)
      if (ids.includes(playingId.value)) playingId.value = ''
      selectedIds.value = selectedIds.value.filter((id) => !ids.includes(id))
    },
  }
}

function toggleSelected(id: string) {
  selectedIds.value = selectedIds.value.includes(id) ? selectedIds.value.filter((item) => item !== id) : [...selectedIds.value, id]
}

function toggleAll() {
  selectedIds.value = allSelected.value ? [] : filtered.value.map((job) => job.id)
}

function openSubtitles(jobs: MuseJob[]) {
  playingId.value = ''
  subtitleIds.value = jobs.map((job) => job.id)
}

async function submitSubtitles(payload: SubtitleDialogSubmit) {
  subtitleBusy.value = true
  await act(async () => {
    const style = { ...payload.captionStyle }
    const result = await api.addSubtitles({
      ids: [...subtitleIds.value],
      titleConfig: { ...payload.titleConfig, titlePool: [...payload.titleConfig.titlePool] },
      captionStyle: style,
      layoutPolicy: { maxLines: style.maxLines, maxWidthRatio: style.maxWidthRatio, reflowStrategy: 'balanced', avoidPosition: 'auto' },
    })
    notice.value = m('已给 {0} 条视频添加字幕{1}', result.done, result.failed ? m('，{0} 条失败', result.failed) : '')
    selectedIds.value = []
  })
  subtitleBusy.value = false
  subtitleIds.value = []
}

const revertSubtitles = (jobs: MuseJob[]) => act(async () => {
  const { done } = await api.revertSubtitles(jobs.map((job) => job.id))
  notice.value = m('已撤销 {0} 条字幕', done)
})

async function exportVideos(jobs: MuseJob[]) {
  const outputDir = await window.api.pickDir({ title: m('选择导出文件夹') })
  if (!outputDir) return
  await act(async () => {
    const { done } = await api.exportJobs({ ids: jobs.map((job) => job.id), outputDir })
    notice.value = m('已导出 {0} 条视频', done)
    selectedIds.value = []
  })
}

const play = (job: MuseJob) => { if (job.result) playingId.value = job.id }
const reveal = (job: MuseJob) => job.result && window.api.shell.showItemInFolder(job.subtitleVideoPath || job.result.videoPath)
/** 打不开的封面往后换一张，最后用商品图 */
const broken = ref(new Set<string>())
const markBroken = (path: string) => { broken.value = new Set(broken.value).add(path) }
const cover = (job: MuseJob) => [job.subtitleCoverPath, job.posterPath, job.preparedImagePath, job.imagePath, products.value.find((item) => item.id === job.productId)?.coverImagePath].find((path) => path && !broken.value.has(path)) || ''

const TONES: Record<string, 'info' | 'warning' | 'success' | 'danger'> = { 'ts-state--run': 'info', 'ts-state--warn': 'warning', 'ts-state--ok': 'success', 'ts-state--err': 'danger' }
/** 一条任务的完整说明：卡片上停在名字才看到，列表里写在名字下面 */
const jobSub = (job: MuseJob) => [
  accountName(job.accountId),
  job.result ? `${job.result.width}×${job.result.height} · ${job.result.durationSec.toFixed(1)} ${m('秒')}` : `${job.durationSec} ${m('秒')} · ${job.aspect}`,
  job.zoomPercent ? `${m('首尾帧')}${job.preparedLastFramePath ? '' : ` ${job.zoomPercent}%`}` : '',
  job.detailImagePaths?.length ? m('细节图 {0} 张', job.detailImagePaths.length) : '',
  job.clone ? (job.clone.status === 'done' ? m('已换入复刻') : job.clone.status === 'skipped' ? m('复刻未自动替换') : m('来自复刻')) : '',
  timing(job) ? `${m('发出后：')}${timing(job)}` : '',
].filter(Boolean).join(' · ')
const jobNote = (job: MuseJob) => {
  if (job.status !== 'completed') return new Date(job.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return isPublished(job) ? m('已发布') : job.exportedAt ? m('已导出') : job.subtitleVideoPath ? m('字幕版') : `${job.durationSec} ${m('秒')}`
}
/** 当下最该点的那一个 */
function jobAction(job: MuseJob): { label: string; testid?: string; run: () => unknown } | undefined {
  if (job.status === 'image_review') {
    return job.image?.awaitingPick
      ? { label: m('挑图'), testid: 'muse-open-still-pick', run: () => { stillPickId.value = job.id } }
      : { label: job.preparedImagePath ? m('确认换图') : m('处理换图'), testid: 'muse-open-review', run: () => { reviewId.value = job.id } }
  }
  if (job.status === 'needs_review') return job.threadPath ? { label: m('找回'), run: () => act(() => api.collectJob(job.id)) } : { label: m('没有结果'), run: () => askDismiss(job) }
  if (job.status === 'failed' || job.status === 'cancelled') return { label: m('重试'), run: () => askRetry(job) }
  return undefined
}
/** 有在跑的、排队的才刷得勤；没有就慢慢看，后台和别的页面也会加任务 */
const queueActive = computed(() => runningCount.value > 0 || (!queue.value.paused && queuedToSend.value > 0))
useVisiblePolling(refreshQueue, { interval: () => (queueActive.value ? 2_000 : 10_000) })
onMounted(() => {
  void refresh().then(showLinkedJob)
  void refreshPublished()
})
</script>

<template>
  <div class="vg-scope vg-page mu" data-testid="muse-page">
    <KmPageHead v-if="activeTab === 'library'" :title="m('Muse创意室')" :desc="ut('k_lay_video_mu_desc')" :icon="Sparkles">
      <button class="vg-btn km-icon-btn" type="button" :title="m('刷新')" :aria-label="m('刷新')" :disabled="loading" @click="refresh"><RefreshCcw :size="16" :class="{ 'vg-spin': loading }" /></button>
      <button class="vg-btn" type="button" data-testid="muse-open-accounts" @click="accountsOpen = true"><KeyRound :size="16" />{{ m('账号管理') }} {{ accounts.length }}</button>
      <button class="vg-btn" type="button" data-testid="muse-settings" @click="openSettings"><ShieldCheck :size="16" />{{ m('换图设置') }}</button>
      <span class="mu-queue">
        <button v-if="queue.paused" class="vg-btn" type="button" data-testid="muse-resume" @click="askResume"><Play :size="16" />{{ m('继续队列') }} {{ queuedToSend }}</button>
        <button v-else class="vg-btn" type="button" :title="m('不再发送新的，已在运行的会跑完')" data-testid="muse-pause" @click="act(() => api.setQueuePaused(true))"><Pause :size="16" />{{ m('暂停队列') }} {{ queuedToSend }}</button>
        <KmMenu v-if="queuedToSend" testid="muse-queue-more"><button type="button" role="menuitem" @click="act(() => api.cancelQueuedJobs())">{{ m('取消排队') }} {{ queuedToSend }}</button></KmMenu>
      </span>
      <button class="vg-btn vg-btn--primary" type="button" data-testid="muse-new" @click="showTab('reference')"><Plus :size="16" />{{ ut('k_lay_video_new') }}</button>
    </KmPageHead>
    <KmPageHead v-else back :title="ut('k_lay_video_mu_new')" :desc="ut('k_lay_video_mu_new_desc')" :icon="Sparkles" @back="showTab('library')" />

    <p v-if="error" class="vg-notice vg-notice--danger" role="alert">{{ m(error) }}</p>
    <p v-if="notice" class="vg-notice vg-notice--accent" data-testid="muse-notice">{{ notice }}</p>
    <p v-if="waitingReason" class="vg-notice vg-notice--warning" data-testid="muse-waiting">{{ waitingReason }}</p>

    <!-- ============ 新建 ============ -->
    <section v-show="activeTab === 'reference'" class="mu-create">
      <div class="km-form">
        <div class="mu-col">
          <StepCard :no="1" :title="ut('k_5149ae9c3017')" :note="styleReference ? '' : form.imagePaths.length ? ut('k_lay_video_picked', [form.imagePaths.length]) : `${m('支持 JPG、PNG、WEBP，可多选，最多')} ${MAX_IMAGES} ${m('张，每张生成 1 条视频')}`">
            <template v-if="!styleReference && form.imagePaths.length" #actions><button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" @click="form.imagePaths = []">{{ m('清空') }}</button></template>
            <RefImagePicker
              v-if="!styleReference"
              :paths="form.imagePaths"
              :remove-text="m('移除')"
              pick-testid="muse-pick"
              scene-testid="muse-open-materials"
              @pick="pickImages"
              @library="pickFromLibrary"
              @scene="materialsOpen = true"
              @remove="(path) => form.imagePaths = form.imagePaths.filter((item) => item !== path)"
              @dropped="dropImages"
            />
            <div :class="{ 'mu-line': !styleReference }"><StyleReferenceCard v-model="styleReference" bare :uses-last-frame="form.mode === 'first_last'" /></div>
          </StepCard>

          <StepCard :no="2" :title="m('商品')">
            <template v-if="!styleReference" #actions>
              <div class="vg-seg vg-seg--sm" role="group" :aria-label="m('商品换图')" :title="m('参考图里已经是你的商品就不用换图；换图会调用图片模型并产生费用')">
                <button type="button" class="vg-seg__btn" :class="{ 'is-active': !form.swapProduct }" :aria-pressed="!form.swapProduct" @click="form.swapProduct = false">{{ m('不换图') }}</button>
                <button type="button" class="vg-seg__btn" :class="{ 'is-active': form.swapProduct }" :aria-pressed="form.swapProduct" data-testid="muse-swap" @click="form.swapProduct = true">{{ m('换成所选商品') }}</button>
              </div>
            </template>
            <ProductLine
              v-if="styleReference"
              :title="styleProductIds.length ? m('已选 {0} 个商品', styleProductIds.length) : m('选择商品（可多选）')"
              :sub="m('每个商品生成 1 条同款视频，参考画面里的商品会换成它')"
              :button="styleProductIds.length ? ut('k_lay_video_change_product') : ut('k_photo_pick_product')"
              @pick="openProducts"
            />
            <ProductLine
              v-else
              :title="selectedProduct?.name || (form.swapProduct ? m('选择要换上的商品') : m('选择商品（可选）'))"
              :sub="form.swapProduct ? m('参考图里的商品会换成它') : form.useProductImages ? m('用于归类成片和提供细节图') : m('只用于归类成片')"
              :image="previewSrc(selectedProduct?.coverImagePath, 120)"
              :button="selectedProduct ? ut('k_lay_video_change_product') : ut('k_photo_pick_product')"
              testid="muse-product"
              @pick="openProducts"
            >
              <button v-if="form.productId" type="button" class="vg-btn vg-btn--ghost" @click="form.productId = ''">{{ m('清除') }}</button>
            </ProductLine>
            <div class="mu-line" data-testid="muse-details">
              <div class="mu-detail">
                <Images :size="16" />
                <span class="mu-detail__text">{{ m('商品细节图') }}<small v-if="form.useProductImages && !styleReference && !form.productId" class="is-lack">{{ m('请先在上面选择商品') }}</small><small v-else>{{ ut('k_lay_video_detail_tip', [MAX_DETAILS]) }}</small></span>
                <button type="button" class="vg-btn vg-btn--sm" :class="{ 'is-active': form.useProductImages }" :aria-pressed="form.useProductImages" data-testid="muse-use-product-images" @click="form.useProductImages = !form.useProductImages"><Check v-if="form.useProductImages" :size="14" />{{ ut('k_lay_video_use_mine') }}</button>
                <button v-if="!styleReference && form.detailImagePaths.length < MAX_DETAILS" type="button" class="vg-btn vg-btn--sm" data-testid="muse-pick-details" @click="pickDetails">{{ m('上传细节图') }}</button>
              </div>
              <div v-if="!styleReference && form.detailImagePaths.length" class="mu-thumbs">
                <figure v-for="path in form.detailImagePaths" :key="path" :title="path">
                  <img :src="previewSrc(path, 160)" :alt="m('商品细节图')" loading="lazy" />
                  <button type="button" :title="m('移除')" :aria-label="m('移除')" @click="form.detailImagePaths = form.detailImagePaths.filter((item) => item !== path)"><X :size="12" /></button>
                </figure>
              </div>
            </div>
          </StepCard>

          <StepCard :no="3" :title="ut('k_7debf9cb0372')">
            <div class="mu-set">
              <label class="vg-field"><span class="vg-field__label">{{ m('生成模式') }}</span>
                <select v-model="form.mode" class="vg-select" data-testid="muse-first-last"><option value="reference">{{ m('参考图生视频') }}</option><option value="first_last">{{ m('首尾帧') }}</option></select>
              </label>
              <label v-if="form.mode === 'first_last' && !styleReference" class="vg-field"><span class="vg-field__label">{{ m('推近比例') }}</span>
                <select v-model="form.zoomPercent" class="vg-select"><option v-for="n in [10, 20, 30, 40, 50]" :key="n" :value="n">{{ n }}%</option></select>
              </label>
              <label v-if="!styleReference" class="vg-field"><span class="vg-field__label">{{ m('视频时长') }}</span>
                <select v-model="form.durationSec" class="vg-select"><option v-for="n in [5, 6, 8, 10]" :key="n" :value="n">{{ n }} {{ m('秒') }}</option></select>
              </label>
              <label v-if="!styleReference" class="vg-field"><span class="vg-field__label">{{ m('画面比例') }}</span>
                <select v-model="form.aspect" class="vg-select"><option v-for="a in ['9:16', '16:9', '1:1']" :key="a" :value="a">{{ a }}</option></select>
              </label>
              <label v-if="swaps" class="vg-field"><span class="vg-field__label">{{ m('换图确认') }}</span>
                <select v-model="form.reviewImage" class="vg-select" data-testid="muse-review-mode"><option :value="true">{{ m('我确认后再生成') }}</option><option :value="false">{{ m('直接生成') }}</option></select>
              </label>
            </div>
            <div class="mu-hints">
              <span v-if="form.mode === 'first_last'">{{ styleReference ? m('参考视频的首帧和尾帧都会换上商品，每条换图 2 次；尾帧失败时用首帧放大') : m('自动把首帧放大作为尾帧，一起发给 Muse；Muse 不一定严格遵守') }}</span>
              <span v-if="!styleReference">{{ m('时长和比例写在提示词里，以 Muse 实际输出为准') }}</span>
              <span v-if="swaps && !form.reviewImage">{{ m('建议先确认，避免商品不准时浪费 Muse 额度') }}</span>
            </div>
          </StepCard>
        </div>

        <aside class="mu-col">
          <section class="vg-card mu-acc">
            <header><KeyRound :size="18" /><span class="vg-list__main"><b>{{ m('账号') }}</b><small>{{ ut('k_lay_video_acc_ready', [withQuota.length, accounts.length]) }}</small></span><button class="vg-btn vg-btn--sm" type="button" @click="accountsOpen = true">{{ m('账号管理') }}</button></header>
            <label><span>{{ ut('k_lay_video_acc_which') }}</span>
              <select v-model="form.accountId" class="vg-select" :aria-label="m('账号')"><option value="">{{ m('自动分配') }}</option><option v-for="item in accounts" :key="item.id" :value="item.id">{{ item.name }}</option></select>
            </label>
            <div class="mu-acc__row"><span>{{ m('同时运行') }}</span>
              <div class="vg-seg vg-seg--sm" role="group" :aria-label="m('同时运行')"><button v-for="n in [1, 2]" :key="n" type="button" class="vg-seg__btn" :class="{ 'is-active': queue.concurrency === n }" :aria-pressed="queue.concurrency === n" @click="act(() => api.setQueueConcurrency(n))">{{ n }} {{ m('条') }}</button></div>
            </div>
          </section>
          <MusePromptCard v-model="form.prompt" :style-active="Boolean(styleReference)" />
          <KmFold :title="m('执行规则')" :desc="m('每条只发送一次，加入前会再确认')" :icon="Info">
            <ul class="mu-rules"><li v-for="rule in RULES" :key="rule">{{ m(rule) }}</li></ul>
          </KmFold>
        </aside>
      </div>

      <footer class="km-actionbar">
        <span v-if="styleReference" :class="styleProductIds.length ? 'km-ok' : 'km-lack'"><component :is="styleProductIds.length ? CheckCircle2 : CircleAlert" />{{ styleProductIds.length ? m('已选 {0} 个商品', styleProductIds.length) : ut('k_lay_video_product_lack') }}</span>
        <template v-else>
          <span :class="form.imagePaths.length ? 'km-ok' : 'km-lack'"><component :is="form.imagePaths.length ? CheckCircle2 : CircleAlert" />{{ form.imagePaths.length ? ut('k_lay_video_ref_ok', [form.imagePaths.length]) : ut('k_lay_video_ref_lack') }}</span>
          <span v-if="form.swapProduct || form.useProductImages" class="mu-bar__product" :class="form.productId ? 'km-ok' : 'km-lack'"><component :is="form.productId ? CheckCircle2 : CircleAlert" /><span class="vg-ellipsis">{{ selectedProduct?.name || ut('k_lay_video_product_lack') }}</span></span>
          <span v-if="!form.prompt.trim()" class="km-lack"><CircleAlert />{{ m('提示词') }}</span>
        </template>
        <span :class="withQuota.length ? 'km-ok' : 'km-lack'"><component :is="withQuota.length ? CheckCircle2 : CircleAlert" />{{ m('可用账号') }} {{ withQuota.length }}</span>
        <div class="km-actionbar__right">
          <span v-if="createCount" class="vg-num">{{ ut('k_lay_video_will', [createCount]) }}</span>
          <button class="vg-btn vg-btn--primary" type="button" :disabled="!canCreate" v-need="['create','spendPoints']" data-testid="muse-start" @click="askCreate"><LoaderCircle v-if="working" :size="16" class="vg-spin" /><Sparkles v-else :size="16" />{{ ut('k_lay_video_create', [createCount]) }}</button>
        </div>
      </footer>
    </section>

    <!-- ============ 任务与成片 ============ -->
    <section v-if="activeTab === 'library'" class="mu-library" data-testid="muse-library">
      <KmStatusFilter :model-value="filter" :items="statusItems" @update:model-value="filter = $event as Filter">
        <label class="vg-search"><Search :size="15" /><input v-model="keyword" class="vg-input" type="search" data-testid="muse-search" :placeholder="ut('k_lay_video_search')" :aria-label="ut('k_lay_video_search')" /></label>
        <label v-if="filtered.length" class="mu-all"><input type="checkbox" :checked="allSelected" data-testid="muse-select-all" @change="toggleAll" />{{ m('全选') }}</label>
        <select class="vg-select mu-done" :value="doneFilter" :aria-label="ut('k_vs_back')" @change="filter = ($event.target as HTMLSelectElement).value as Filter">
          <option value="all">{{ ut('k_vs_back') }}</option>
          <option v-for="item in DONE_FILTERS" :key="item.key" :value="item.key">{{ item.label }} {{ count(item.key) }}</option>
        </select>
        <KmViewSwitch v-model="view" />
      </KmStatusFilter>

      <div v-if="selectedJobs.length" class="mu-selbar" data-testid="muse-selection">
        <span>{{ m('已选') }} <b class="vg-num">{{ selectedJobs.length }}</b> / {{ filtered.length }}</span>
        <button class="vg-link" type="button" @click="selectedIds = []">{{ m('清空') }}</button>
        <span class="mu-selbar__gap" />
        <button v-if="selectedApprovable.length" class="vg-btn vg-btn--sm" type="button" :disabled="working" @click="approve(selectedApprovable)"><Check :size="13" />{{ m('通过换图 (') }}{{ selectedApprovable.length }})</button>
        <button v-if="selectedSubtitled.length" class="vg-btn vg-btn--sm" type="button" :disabled="working" @click="revertSubtitles(selectedSubtitled)"><Captions :size="13" />{{ m('撤销字幕 (') }}{{ selectedSubtitled.length }})</button>
        <button class="vg-btn vg-btn--sm" type="button" :disabled="working || !selectedDone.length" v-need="['create','spendPoints']" data-testid="muse-batch-subtitle" @click="openSubtitles(selectedDone)"><Captions :size="13" />{{ m('批量添加字幕 (') }}{{ selectedDone.length }})</button>
        <button class="vg-btn vg-btn--sm" type="button" :disabled="working || !selectedDone.length" data-testid="muse-publish" @click="publish(selectedDone)"><SendHorizontal :size="13" />{{ m('去发布 (') }}{{ selectedDone.length }})</button>
        <button class="vg-btn vg-btn--sm" type="button" :disabled="working || !selectedDone.length" @click="exportVideos(selectedDone)"><Download :size="13" />{{ m('导出 (') }}{{ selectedDone.length }})</button>
        <button v-need="['create','exportDelete']" class="vg-btn vg-btn--sm vg-btn--danger" type="button" :disabled="working || !selectedRemovable.length" @click="askRemove(selectedRemovable)"><Trash2 :size="13" />{{ m('批量删除 (') }}{{ selectedRemovable.length }})</button>
      </div>

      <div v-if="!paged.length" class="vg-card vg-empty mu-empty">
        <span class="vg-empty__icon"><FileImage :size="22" /></span>
        <h3 v-if="keyword.trim()">{{ ut('k_lay_video_not_found') }}</h3>
        <template v-else>
          <h3>{{ m('还没有任务') }}</h3>
          <p>{{ m('上传参考图并创建任务后，进度和成片会显示在这里。') }}</p>
          <button class="vg-btn" type="button" @click="showTab('reference')"><Plus :size="15" />{{ ut('k_lay_video_new') }}</button>
        </template>
      </div>

      <VideoTaskGrid v-else :ref="setGrid" :list="view === 'list'" :picking="selectedIds.length > 0" no-steps>
        <VideoTaskCard
          v-for="job in paged"
          :key="job.id"
          data-testid="muse-job"
          :title="jobTitle(job)"
          :sub="jobSub(job)"
          :thumb="previewSrc(cover(job), view === 'grid' ? 480 : 160)"
          :playable="Boolean(job.result)"
          :tone="TONES[museJobState(job).tone] || 'neutral'"
          :state="museJobState(job).label"
          :note="view === 'list' && job.status !== 'completed' ? '' : jobNote(job)"
          :line="job.error ? m(job.error) : view === 'list' ? time(job.createdAt) : ''"
          :line-tone="job.error ? (job.status === 'failed' ? 'danger' : 'warning') : undefined"
          :action="jobAction(job)"
          :selected="selectedIds.includes(job.id)"
          :list="view === 'list'"
          :labels="{ select: m('选择'), open: job.result ? m('播放') : m('参考图'), detail: m('详情与日志') }"
          detail-testid="muse-job-detail"
          @open="job.result ? play(job) : (detailId = job.id)"
          @detail="detailId = job.id"
          @select="toggleSelected(job.id)"
          @action="jobAction(job)?.run()"
          @broken="markBroken(cover(job))"
        >
          <template #menu>
            <KmMenu sm up testid="muse-job-more">
              <button v-if="['running', 'queued', 'swapping', 'image_review'].includes(job.status)" type="button" role="menuitem" @click="act(() => api.cancelJob(job.id))"><Square :size="14" />{{ m('停止') }}</button>
              <button v-if="job.status === 'needs_review' && job.threadPath" type="button" role="menuitem" @click="askDismiss(job)"><Check :size="14" />{{ m('没有结果') }}</button>
              <button v-if="job.result" type="button" role="menuitem" @click="play(job)"><Play :size="14" />{{ m('播放') }}</button>
              <button v-if="job.result" type="button" role="menuitem" :disabled="working" @click="openSubtitles([job])"><Captions :size="14" />{{ m('字幕') }}</button>
              <button type="button" role="menuitem" @click="detailId = job.id"><Logs :size="14" />{{ m('详情与日志') }}</button>
              <button v-if="job.result" type="button" role="menuitem" @click="reveal(job)"><FolderOpen :size="14" />{{ m('打开位置') }}</button>
              <button v-if="!['running', 'queued', 'swapping'].includes(job.status)" v-need="['create','exportDelete']" type="button" role="menuitem" class="danger" @click="askRemove([job])"><Trash2 :size="14" />{{ m('删除') }}</button>
            </KmMenu>
          </template>
        </VideoTaskCard>
      </VideoTaskGrid>

      <KmPager v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" :sizes="pageSizes" />
    </section>

    <MuseAccountDialog :open="accountsOpen" :accounts="accounts" :encryption-available="encryptionAvailable" :remote="remote" @close="accountsOpen = false" @changed="accountsChanged" />
    <ProductSelectDialog :open="productOpen" :products="products" :selected-id="form.productId" :multiple="Boolean(styleReference)" :selected-ids="styleProductIds" @close="productOpen = false" @select="pickProduct" @select-many="pickStyleProducts" />
    <MuseMaterialDialog :open="materialsOpen" @close="materialsOpen = false" @pick="addImages" />
    <StillPickDialog
      v-if="stillPickId && stillPickSource"
      :item-id="stillPickId"
      :title="stillPickJob ? jobTitle(stillPickJob) : ''"
      :preview-src="previewSrc"
      :source="stillPickSource"
      @close="stillPickId = ''"
      @picked="onStillPicked"
      @regenerated="onStillPicked"
    />
    <MuseImageReviewDialog :job="reviewing" :title="reviewing ? jobTitle(reviewing) : ''" :busy="working" @close="reviewId = ''" @approve="reviewing && approve([reviewing])" @redo="redoImage" />

    <div v-if="settingsOpen" class="vg-scope vg-backdrop" @click.self="settingsOpen = false">
      <form class="vg-dialog mu-ask" role="dialog" aria-modal="true" aria-labelledby="mu-set-title" @submit.prevent="saveSettings">
        <header class="vg-dialog__head"><div class="vg-dialog__title"><span class="vg-dialog__title-icon"><ShieldCheck :size="20" /></span><div><h2 id="mu-set-title">{{ m('换图设置') }}</h2><p>{{ m('对之后新建的任务生效') }}</p></div></div></header>
        <div class="vg-dialog__body mu-settings">
          <label class="vg-field"><span class="vg-field__label">{{ m('换图失败自动重试次数（0–5）') }}</span><input v-model.number="settingsForm.imageRetryLimit" class="vg-input" type="number" min="0" max="5" step="1" /></label>
          <p class="vg-muted">{{ m('每次重试都可能产生图片费用，默认不自动重试。') }}</p>
          <label class="ts-check"><input v-model="settingsForm.autoLocate" type="checkbox" />{{ m('自动识别参考图里的商品位置（会调用 AI 分析）') }}</label>
          <p class="vg-muted">{{ m('关闭后按画面中央区域替换，可在确认时手动框选。') }}</p>
        </div>
        <footer class="vg-dialog__foot"><span /><div class="vg-dialog__foot-actions"><button class="vg-btn" type="button" @click="settingsOpen = false">{{ m('取消') }}</button><button class="vg-btn vg-btn--primary" type="submit" :disabled="working">{{ m('保存') }}</button></div></footer>
      </form>
    </div>

    <MuseVideoDialog :job="playing" :title="playing ? jobTitle(playing) : ''" :busy="working" @close="playingId = ''" @subtitle="playing && openSubtitles([playing])" @revert="playing && revertSubtitles([playing])" @export="playing && exportVideos([playing])" @reveal="playing && reveal(playing)" @remove="playing && askRemove([playing])" />
    <MuseDetailDialog :job-id="detailId" :account-name="accountName(jobById(detailId)?.accountId || '')" @close="detailId = ''" />
    <SubtitleStudioDialog :open="Boolean(subtitleIds.length)" :mode="subtitleIds.length > 1 ? 'batch' : 'single'" :count="subtitleIds.length" :busy="subtitleBusy" :preview-image="subtitlePreview" @close="subtitleIds = []" @submit="submitSubtitles" />

    <div v-if="ask" class="vg-scope vg-backdrop mu-ask-mask" @click.self="ask = null">
      <section class="vg-dialog mu-ask" role="alertdialog" aria-modal="true" aria-labelledby="mu-ask-title">
        <header class="vg-dialog__head"><div class="vg-dialog__title"><div><h2 id="mu-ask-title">{{ ask.title }}</h2><p>{{ ask.text }}</p></div></div></header>
        <footer class="vg-dialog__foot"><span />
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" @click="ask = null">{{ m('取消') }}</button>
            <button class="vg-btn" :class="ask.danger ? 'vg-btn--danger' : 'vg-btn--primary'" type="button" data-testid="muse-confirm" @click="confirmed">{{ ask.label }}</button>
          </div>
        </footer>
      </section>
    </div>
  </div>
</template>

<style scoped>
.mu-create { display: flex; flex: 1; flex-direction: column; gap: 14px; min-width: 0; }
.mu-col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.mu-line { padding-top: 14px; border-top: 1px solid var(--km-line); }
.mu-detail { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; color: var(--km-text); font-size: 13px; }
.mu-detail > svg { flex-shrink: 0; color: var(--km-muted); }
.mu-detail__text { flex: 1; min-width: 200px; }
.mu-detail__text small { margin-left: 8px; color: var(--km-muted); font-size: 13px; }
.mu-detail__text small.is-lack { color: var(--km-warning); }
.mu-detail .is-active { border-color: var(--km-brand); background: var(--km-selected); color: var(--km-brand-text); }
.mu-thumbs { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
.mu-thumbs figure { position: relative; width: 64px; height: 64px; margin: 0; }
.mu-thumbs img { width: 100%; height: 100%; border-radius: var(--km-radius-md); object-fit: cover; }
.mu-thumbs button { position: absolute; top: -6px; right: -6px; display: grid; place-items: center; width: 20px; height: 20px; padding: 0; border: 1px solid var(--km-border); border-radius: 50%; background: var(--km-raised); color: var(--km-body); cursor: pointer; }
.mu-set { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 14px; }
.mu-hints { display: flex; flex-direction: column; gap: 4px; margin: 0; color: var(--km-muted); font-size: 13px; }
.mu-acc { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px; }
.mu-acc header { display: flex; align-items: center; gap: 12px; }
.mu-acc header > svg { flex-shrink: 0; color: var(--km-muted); }
.mu-acc header b { font-size: 14px; font-weight: 600; }
.mu-acc header small { color: var(--km-muted); font-size: 12px; }
.mu-acc label, .mu-acc__row { display: flex; align-items: center; justify-content: space-between; gap: 12px; color: var(--km-body); font-size: 13px; }
.mu-acc .vg-select { width: 60%; }
.mu-rules { display: flex; flex-direction: column; gap: 8px; margin: 0; padding-left: 18px; list-style: disc; color: var(--km-body); font-size: 13px; line-height: 1.6; }
.mu-bar__product { min-width: 0; max-width: 260px; }
.mu-library { display: flex; flex: 1; flex-direction: column; gap: 14px; min-width: 0; }
.mu-queue { display: inline-flex; gap: 4px; }
.mu-all { display: inline-flex; align-items: center; gap: 8px; color: var(--km-body); cursor: pointer; white-space: nowrap; }
.mu-done { width: auto; min-width: 120px; }
.mu-selbar { position: sticky; top: 0; z-index: var(--km-z-sticky); display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 48px; padding: 7px 10px 7px 16px; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-body); font-size: 13px; }
.mu-selbar__gap { flex: 1; }
.mu-empty { padding: 72px 16px; }
.mu-ask-mask { z-index: 2300; }
.mu-ask { width: min(460px, 100%); }
.mu-settings { display: flex; flex-direction: column; gap: 10px; }
.mu-settings p { margin: 0; font-size: 12px; }
</style>
