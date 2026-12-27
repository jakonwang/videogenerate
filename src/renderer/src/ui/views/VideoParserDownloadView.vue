<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { askConfirm } from '@/lib/askUser'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useFullRowPaging } from '@/lib/fullRowPage'
import { useRouter } from 'vue-router'
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  CircleCheck,
  ClipboardPaste,
  Copy,
  Download,
  FolderInput,
  FolderOpen,
  Images,
  KeyRound,
  Loader2,
  Play,
  RefreshCcw,
  Search,
  Settings2,
  Trash2,
  Video,
  X,
} from 'lucide-vue-next'
import VideoPreviewModal from '../components/VideoPreviewModal.vue'
import KmMenu from '../components/km/KmMenu.vue'
import KmPageHead from '../components/km/KmPageHead.vue'
import KmPager from '../components/km/KmPager.vue'
import KmStatusFilter from '../components/km/KmStatusFilter.vue'
import KmViewSwitch from '../components/km/KmViewSwitch.vue'
import { useCloudAuthStore } from '@/stores/cloudAuth'
import { PARSE_PLATFORM_IDS, detectPlatform, extractFirstUrl, parsePlatformLabel, type ParsePlatform } from '../../../../shared/videoParserPlatforms'
// Page layout lives with the page so the web version (which reuses this page) gets it too.
import '@/design-system/video-parser-download.css'
import { vNeed } from '@/lib/teamNeed'

type ParserVideoItem = {
  id: string
  shareUrl: string
  videoId: string
  platform?: ParsePlatform
  title?: string
  author?: string
  coverUrl?: string
  localVideoPath?: string
  thumbnailPath?: string
  status: 'processing' | 'completed' | 'failed'
  error?: string
  usedStatus: 'unused' | 'used'
  updatedAt: number
}

type StatusFilter = 'all' | 'processing' | 'completed' | 'failed'

const DESKTOP_USER_ID = 'desktop-local'
const PAGE_SIZES = [24, 48, 96]
const VIEW_KEY = 'vpd.view'
const PAGE_SIZE_KEY = 'vpd.pageSize'

const router = useRouter()
const shareInput = ref('')
const items = ref<ParserVideoItem[]>([])
const loading = ref(false)
const submitting = ref(false)
const notice = ref<{ tone: 'accent' | 'danger' | 'warning'; text: string } | null>(null)
const hasTikHubKey = ref(true)
const query = ref('')
const statusFilter = ref<StatusFilter>('all')
const platformFilter = ref<'all' | ParsePlatform>('all')
const sortNewest = ref(true)
const viewMode = ref<'grid' | 'list'>(readView())
const page = ref(1)
const pageBase = ref(readPageSize())
const cardGrid = ref<HTMLElement | null>(null)
const { pageSize, sizes: pageSizes } = useFullRowPaging({ grid: cardGrid, page, base: pageBase, choices: PAGE_SIZES, active: () => viewMode.value === 'grid' })
const selected = ref<Set<string>>(new Set())
const brokenPosterIds = ref<Set<string>>(new Set())
const busy = ref(false)
const preview = ref<{ src: string; fallback: string; poster: string | null; title: string } | null>(null)
let refreshTimer: ReturnType<typeof setInterval> | null = null
let noticeTimer: ReturnType<typeof setTimeout> | null = null

function readPageSize() {
  try {
    const value = Number(localStorage.getItem(PAGE_SIZE_KEY))
    return PAGE_SIZES.includes(value) ? value : PAGE_SIZES[0]
  } catch {
    return PAGE_SIZES[0]
  }
}
watch(pageBase, (size) => {
  try {
    localStorage.setItem(PAGE_SIZE_KEY, String(size))
  } catch {
    /* 存不了就算了 */
  }
})

function readView(): 'grid' | 'list' {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}
watch(viewMode, (mode) => {
  try {
    localStorage.setItem(VIEW_KEY, mode)
  } catch {
    /* 存不了就算了 */
  }
})

function say(tone: 'accent' | 'danger' | 'warning', text: string) {
  notice.value = { tone, text }
  if (noticeTimer) clearTimeout(noticeTimer)
  if (tone !== 'danger') noticeTimer = setTimeout(() => (notice.value = null), 5000)
}
const messageOf = (error: unknown) => String((error as Error)?.message ?? error)

/* ------------------------------------------------------------ 粘贴框：逐行识别平台 */

const shareKey = (url: string) => url.replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase()
const knownKeys = computed(() => new Map(items.value.map((item) => [shareKey(item.shareUrl), item])))

/** 粘贴的每一行：识别出的链接、平台，以及是否重复 / 已下载 */
const parsedLines = computed(() => {
  const seen = new Set<string>()
  return shareInput.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((text) => {
      const url = extractFirstUrl(text)
      const platform = url ? detectPlatform(url)?.platform : undefined
      const key = url ? shareKey(url) : ''
      const duplicate = Boolean(key) && seen.has(key)
      if (key) seen.add(key)
      const existing = key ? knownKeys.value.get(key) : undefined
      return { text, url, platform, duplicate, downloaded: existing?.status === 'completed' }
    })
})
const readyLines = computed(() => parsedLines.value.filter((line) => line.platform && !line.duplicate))
const newLines = computed(() => readyLines.value.filter((line) => !line.downloaded))
const unknownCount = computed(() => parsedLines.value.filter((line) => !line.platform).length)
const duplicateCount = computed(() => parsedLines.value.filter((line) => line.duplicate).length + readyLines.value.length - newLines.value.length)
const detectedPlatforms = computed(() => {
  const counts = new Map<ParsePlatform, number>()
  for (const line of readyLines.value) counts.set(line.platform!, (counts.get(line.platform!) ?? 0) + 1)
  return counts
})

async function pasteFromClipboard() {
  try {
    const text = (await navigator.clipboard.readText()).trim()
    if (!text) return say('warning', ut('k_cd20e226e0a7'))
    shareInput.value = shareInput.value.trim() ? `${shareInput.value.trim()}\n${text}` : text
  } catch {
    say('warning', ut('k_9b27a8e8c39a'))
  }
}

async function submitLinks() {
  if (!readyLines.value.length || submitting.value) return
  submitting.value = true
  try {
    const result = await window.api.videoParserDownload.importShareUrls({
      userId: DESKTOP_USER_ID,
      shareUrls: readyLines.value.map((line) => line.text),
    })
    shareInput.value = ''
    const failed = result.errors?.length ?? 0
    say(failed ? 'warning' : 'accent', failed ? ut('k_5c069fa4f15e', [result.items.length, failed, result.errors[0]?.message ?? '']) : ut('k_aae75e62b8a2', [result.items.length]))
    statusFilter.value = 'all'
    await loadAll()
  } catch (error) {
    say('danger', messageOf(error))
  } finally {
    submitting.value = false
  }
}

/* ------------------------------------------------------------ 视频库 */

const counts = computed(() => ({
  all: items.value.length,
  processing: items.value.filter((item) => item.status === 'processing').length,
  completed: items.value.filter((item) => item.status === 'completed').length,
  failed: items.value.filter((item) => item.status === 'failed').length,
}))
const statusItems = computed(() => [
  { key: 'all', label: ut('k_778fc8f99453'), count: counts.value.all },
  { key: 'processing', label: ut('k_327d59b5bd11'), count: counts.value.processing, tone: 'running' as const },
  { key: 'completed', label: ut('k_e99b48a29bdf'), count: counts.value.completed, tone: 'done' as const },
  { key: 'failed', label: ut('k_3e3c8068bb0e'), count: counts.value.failed, tone: 'error' as const },
])
/** 卡片和列表共用：一条视频只标一个状态 */
function stateOf(item: ParserVideoItem) {
  if (item.status === 'processing') return { tone: 'info', text: ut('k_327d59b5bd11') }
  if (item.status === 'failed') return { tone: 'danger', text: ut('k_3e3c8068bb0e') }
  return item.usedStatus === 'used' ? { tone: 'neutral', text: ut('k_004f7ff59bfb') } : { tone: 'success', text: ut('k_e99b48a29bdf') }
}
const platformsInLibrary = computed(() => PARSE_PLATFORM_IDS.filter((id) => items.value.some((item) => platformOf(item) === id)))

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  const list = items.value.filter((item) => {
    if (statusFilter.value !== 'all' && item.status !== statusFilter.value) return false
    if (platformFilter.value !== 'all' && platformOf(item) !== platformFilter.value) return false
    if (!q) return true
    return [item.title, item.author, item.shareUrl].some((text) => String(text || '').toLowerCase().includes(q))
  })
  return list.sort((a, b) => (sortNewest.value ? b.updatedAt - a.updatedAt : a.updatedAt - b.updatedAt))
})
const totalPages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize.value)))
/** 当前页的视频 */
const visible = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
watch([query, statusFilter, platformFilter, sortNewest], () => (page.value = 1))
// 删掉或筛选后页数变少：停在最后一页
watch(totalPages, (count) => {
  if (page.value > count) page.value = count
})

const selectedItems = computed(() => items.value.filter((item) => selected.value.has(item.id)))
const allVisibleSelected = computed(() => visible.value.length > 0 && visible.value.every((item) => selected.value.has(item.id)))

function toggleSelect(id: string) {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
}
function toggleSelectAll() {
  const next = new Set(selected.value)
  if (allVisibleSelected.value) visible.value.forEach((item) => next.delete(item.id))
  else visible.value.forEach((item) => next.add(item.id))
  selected.value = next
}
const clearSelection = () => (selected.value = new Set())

function platformOf(item: ParserVideoItem): ParsePlatform {
  return item.platform || detectPlatform(item.shareUrl)?.platform || 'tiktok'
}
const titleOf = (item: ParserVideoItem) => item.title?.trim() || (item.status === 'processing' ? ut('k_a0f28b2e0043') : ut('k_3b31f717c836'))
const hasVideo = (item: ParserVideoItem) => item.status === 'completed' && Boolean(String(item.localVideoPath || '').trim())
/** 网页版的视频在云端：「打开文件」就是下载到这台电脑 */
const isCloudFile = (item: ParserVideoItem) => String(item.localVideoPath || '').startsWith('cloudfile:')

function mediaUrl(filePath?: string) {
  const text = String(filePath || '').trim()
  return text ? `vg://file?path=${encodeURIComponent(text)}` : ''
}
function fileVideoUrl(filePath?: string) {
  const text = String(filePath || '').trim()
  if (!text) return ''
  const normalized = text.replace(/\\/g, '/')
  return encodeURI(`file://${/^[a-z]:/i.test(normalized) ? `/${normalized}` : normalized}`)
}
function posterUrl(item: ParserVideoItem) {
  if (brokenPosterIds.value.has(item.id)) return ''
  return mediaUrl(item.thumbnailPath) || String(item.coverUrl || '').trim()
}
function markPosterBroken(id: string) {
  brokenPosterIds.value = new Set(brokenPosterIds.value).add(id)
}

function formatTime(value: number) {
  if (!value) return ''
  const diff = Date.now() - value
  if (diff < 60_000) return ut('k_9e636642d6d4')
  if (diff < 3_600_000) return ut('k_lay_tools_minutes_ago', [Math.floor(diff / 60_000)])
  if (diff < 86_400_000) return ut('k_lay_tools_hours_ago', [Math.floor(diff / 3_600_000)])
  const d = new Date(value)
  return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function openPreview(item: ParserVideoItem) {
  if (!hasVideo(item)) return
  preview.value = { src: fileVideoUrl(item.localVideoPath), fallback: mediaUrl(item.localVideoPath), poster: posterUrl(item) || null, title: titleOf(item) }
}

async function loadAll() {
  loading.value = true
  try {
    const [nextItems, credentials] = await Promise.all([
      window.api.videoParserDownload.listItems({ userId: DESKTOP_USER_ID }) as Promise<ParserVideoItem[]>,
      window.api.clone.getModelCredentials() as Promise<{ tikhubApiKey?: string }>,
    ])
    items.value = nextItems
    const ids = new Set(nextItems.map((item) => item.id))
    selected.value = new Set([...selected.value].filter((id) => ids.has(id)))
    hasTikHubKey.value = Boolean(String(credentials?.tikhubApiKey || '').trim())
  } catch (error) {
    say('danger', messageOf(error))
  } finally {
    loading.value = false
  }
}

/* ------------------------------------------------------------ 单条 / 批量操作 */

async function retry(list: ParserVideoItem[]) {
  const failed = list.filter((item) => item.status === 'failed')
  if (!failed.length) return say('warning', ut('k_7ec06039b445'))
  busy.value = true
  try {
    for (const item of failed) await window.api.videoParserDownload.retryItem({ userId: DESKTOP_USER_ID, id: item.id })
    say('accent', ut('k_50529ea86081', [failed.length]))
    await loadAll()
  } catch (error) {
    say('danger', messageOf(error))
  } finally {
    busy.value = false
  }
}

async function remove(list: ParserVideoItem[]) {
  if (!list.length) return
  if (!(await askConfirm(list.length === 1 ? ut('k_2ca1e0602d70') : ut('k_3f85f0517573', [list.length]), { danger: true }))) return
  busy.value = true
  try {
    for (const item of list) await window.api.videoParserDownload.deleteItem({ userId: DESKTOP_USER_ID, id: item.id })
    say('accent', ut('k_a8f8115de60d', [list.length]))
    clearSelection()
    await loadAll()
  } catch (error) {
    say('danger', messageOf(error))
  } finally {
    busy.value = false
  }
}

async function copyLinks(list: ParserVideoItem[]) {
  const text = list.map((item) => item.shareUrl).filter(Boolean).join('\n')
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    say('accent', list.length === 1 ? ut('k_c66304f38c64') : ut('k_cf1e7424ee5e', [list.length]))
  } catch {
    say('danger', ut('k_45fc071a1d21'))
  }
}

async function saveToLibrary(list: ParserVideoItem[]) {
  const paths = list.filter(hasVideo).map((item) => item.localVideoPath!)
  if (!paths.length) return say('warning', ut('k_53d32d34ecc9'))
  busy.value = true
  try {
    await window.api.assetLibrary.importPaths({ paths, folderId: null })
    say('accent', ut('k_c04ecc1851ad', [paths.length]))
  } catch (error) {
    say('danger', messageOf(error))
  } finally {
    busy.value = false
  }
}

async function openFile(item: ParserVideoItem) {
  if (!item.localVideoPath) return
  await window.api.shell.showItemInFolder(item.localVideoPath)
}

async function downloadSelected(list: ParserVideoItem[]) {
  const ready = list.filter(hasVideo)
  if (!ready.length) return say('warning', ut('k_53d32d34ecc9'))
  for (const item of ready) await openFile(item)
}

function goMakeImages() {
  if (router.hasRoute('plugin-product-image-materials')) void router.push({ name: 'plugin-product-image-materials' })
  else void router.push('/product-images')
}

const cloudAuth = useCloudAuthStore()
void cloudAuth.ensureLoaded()
/** 商业版托管模式：TikHub 由平台统一提供，用户没有地方填 Key，不显示「打开设置」 */
const managedAi = computed(() => Boolean(cloudAuth.status?.managedSettings))
const onWeb = computed(() => items.value.some(isCloudFile))

onMounted(async () => {
  await loadAll()
  refreshTimer = setInterval(() => {
    if (document.hidden || !items.value.some((item) => item.status === 'processing')) return
    void loadAll()
  }, 4000)
})

onUnmounted(() => {
  if (refreshTimer) clearInterval(refreshTimer)
  if (noticeTimer) clearTimeout(noticeTimer)
})
</script>

<template>
  <div class="vg-scope vg-page vpd">
    <KmPageHead back :icon="Download" :title="ut('k_19710478d31a')" :desc="ut('k_lay_tools_vpd_desc')" @back="router.push('/plugins')">
      <button class="vg-btn km-icon-btn" type="button" :disabled="loading" :title="ut('k_38108eaa1d32')" :aria-label="ut('k_38108eaa1d32')" @click="loadAll"><RefreshCcw :size="16" :class="{ 'vg-spin': loading }" /></button>
    </KmPageHead>

    <div v-if="notice" class="vg-notice" :class="`vg-notice--${notice.tone}`">
      <span>{{ notice.text }}</span>
      <button class="vg-icon-btn vg-icon-btn--sm" type="button" :aria-label="ut('k_6c14bd7f6f9e')" @click="notice = null"><X :size="13" /></button>
    </div>

    <section v-if="!hasTikHubKey" class="vg-card vpd-key">
      <span class="vpd-key__icon"><KeyRound :size="22" /></span>
      <div class="vpd-key__text">
        <h2>{{ managedAi ? ut('k_e72477196f56') : ut('k_06f1c178ad3b') }}</h2>
        <p>{{ managedAi ? ut('k_b00258c95846') : ut('k_a4a432f7b4ba') }}</p>
      </div>
      <button v-if="!managedAi" class="vg-btn vg-btn--primary" type="button" @click="router.push('/settings')"><Settings2 :size="15" />{{ ut('k_857329ea0167') }}</button>
    </section>

    <template v-else>
      <!-- 粘贴框：一直在顶部 -->
      <section class="vg-card vpd-paste">
        <div class="vg-card__head">
          <span class="vg-card__title">{{ ut('k_27e8ec7af122') }} <small>{{ ut('k_lay_tools_vpd_line') }}</small></span>
          <div v-if="detectedPlatforms.size" class="vpd-platforms">
            <span v-for="[id, count] in detectedPlatforms" :key="id" class="km-tag neutral">{{ parsePlatformLabel(id) }} {{ count }}</span>
          </div>
        </div>
        <textarea
          v-model="shareInput"
          class="vg-textarea vpd-paste__input"
          rows="3"
          spellcheck="false"
          :placeholder="ut('k_70d2b60c19d5')"
          @keydown.ctrl.enter.prevent="submitLinks"
          @keydown.meta.enter.prevent="submitLinks"
        ></textarea>
        <div class="vpd-paste__foot">
          <template v-if="parsedLines.length">
            <span v-if="readyLines.length" class="km-ok"><CircleCheck />{{ ut('k_c42498ff688f', [readyLines.length]) }}</span>
            <span v-if="duplicateCount">{{ ut('k_39e783a39398', [duplicateCount]) }}</span>
            <span v-if="unknownCount" class="km-lack">{{ ut('k_e5d6d6e6c151', [unknownCount]) }}</span>
          </template>
          <div class="vpd-paste__actions">
            <span>{{ ut('k_lay_tools_shortcut_go') }}</span>
            <button v-if="shareInput" class="vg-btn vg-btn--ghost" type="button" @click="shareInput = ''">{{ ut('k_84fcd70d4280') }}</button>
            <button class="vg-btn" type="button" @click="pasteFromClipboard"><ClipboardPaste :size="14" />{{ ut('k_3ee2dfda6102') }}</button>
            <button class="vg-btn vg-btn--primary" type="button" :disabled="!readyLines.length || submitting" @click="submitLinks">
              <Loader2 v-if="submitting" :size="15" class="vg-spin" /><Download v-else :size="15" />
              {{ readyLines.length ? ut('k_62c5ac763792', [readyLines.length]) : ut('k_92f35590d597') }}
            </button>
          </div>
        </div>
      </section>

      <!-- 视频库 -->
      <KmStatusFilter v-model="statusFilter" :items="statusItems">
        <label class="vg-search vpd-search">
          <Search :size="15" />
          <input v-model="query" class="vg-input" :placeholder="ut('k_2107b7306f15')" />
        </label>
        <select v-model="platformFilter" class="vg-select vpd-platform-select" :aria-label="ut('k_e4b9d694867e')">
          <option value="all">{{ ut('k_52e2ac824851') }}</option>
          <option v-for="id in platformsInLibrary" :key="id" :value="id">{{ parsePlatformLabel(id) }}</option>
        </select>
        <button class="vg-btn" type="button" @click="sortNewest = !sortNewest">
          <ArrowDownWideNarrow v-if="sortNewest" :size="14" /><ArrowUpNarrowWide v-else :size="14" />{{ sortNewest ? ut('k_7e805a1230c0') : ut('k_d3844a02b413') }}
        </button>
        <KmViewSwitch v-model="viewMode" />
      </KmStatusFilter>

      <div v-if="filtered.length" class="vpd-selectbar">
        <label class="vpd-check">
          <input type="checkbox" :checked="allVisibleSelected" @change="toggleSelectAll" />
          <span>{{ selected.size ? ut('k_898bc9581d84', [selected.size]) : totalPages > 1 ? ut('k_442a316a859e', [filtered.length]) : ut('k_bcb8b7c57e0b', [filtered.length]) }}</span>
        </label>
        <template v-if="selected.size">
          <button class="vg-btn vg-btn--sm" type="button" :disabled="busy" @click="downloadSelected(selectedItems)">
            <component :is="onWeb ? Download : FolderOpen" :size="14" />{{ onWeb ? ut('k_a37b3f7cdce9') : ut('k_5ebf32972986') }}
          </button>
          <button class="vg-btn vg-btn--sm" type="button" :disabled="busy" @click="saveToLibrary(selectedItems)"><FolderInput :size="14" />{{ ut('k_943dc73f820a') }}</button>
          <button class="vg-btn vg-btn--sm" type="button" @click="copyLinks(selectedItems)"><Copy :size="14" />{{ ut('k_abb22bd95c4a') }}</button>
          <button v-if="selectedItems.some((item) => item.status === 'failed')" class="vg-btn vg-btn--sm" type="button" :disabled="busy" @click="retry(selectedItems)"><RefreshCcw :size="14" />{{ ut('k_8af761b2b4bf') }}</button>
          <button v-need="['create','exportDelete']" class="vg-btn vg-btn--sm vg-btn--danger" type="button" :disabled="busy" @click="remove(selectedItems)"><Trash2 :size="14" />{{ ut('k_3755f56f2f83') }}</button>
          <button class="vg-btn vg-btn--sm vg-btn--ghost" type="button" @click="clearSelection">{{ ut('k_4d0b4688c787') }}</button>
        </template>
        <template v-else>
          <span class="vg-toolbar__spacer"></span>
          <button v-if="counts.failed" class="vg-btn vg-btn--sm" type="button" :disabled="busy" @click="retry(items)"><RefreshCcw :size="14" />{{ ut('k_450c04d8ec58', [counts.failed]) }}</button>
          <button v-if="counts.completed" class="vg-btn vg-btn--sm" type="button" @click="goMakeImages"><Images :size="14" />{{ ut('k_4d7895905b63') }}</button>
        </template>
      </div>

      <div v-if="!filtered.length" class="vg-card vg-empty vpd-empty">
        <span class="vg-empty__icon"><Video :size="22" /></span>
        <p v-if="items.length">{{ ut('k_e62a0784b198') }}</p>
        <p v-else>{{ ut('k_c5dc266971b2') }}</p>
      </div>

      <!-- 卡片 -->
      <div v-else-if="viewMode === 'grid'" ref="cardGrid" class="vpd-grid">
        <article v-for="item in visible" :key="item.id" class="vpd-card" :class="{ 'is-selected': selected.has(item.id) }">
          <div class="vpd-card__media" :class="{ 'is-ready': hasVideo(item) }" @click="openPreview(item)">
            <img v-if="posterUrl(item)" :src="posterUrl(item)" alt="" loading="lazy" decoding="async" @error="markPosterBroken(item.id)" />
            <span v-else class="vpd-card__noposter"><Video :size="26" /></span>
            <label class="vpd-card__check" @click.stop>
              <input type="checkbox" :checked="selected.has(item.id)" :aria-label="titleOf(item)" @change="toggleSelect(item.id)" />
            </label>
            <span v-if="item.status === 'processing'" class="vpd-card__play"><Loader2 :size="15" class="vg-spin" /></span>
            <button v-else-if="hasVideo(item)" class="vpd-card__play" type="button" :title="ut('k_de61aa8e1cbc')" :aria-label="ut('k_de61aa8e1cbc')" @click.stop="openPreview(item)"><Play :size="15" /></button>
          </div>
          <div class="vpd-card__body">
            <strong class="vg-ellipsis" :title="[titleOf(item), item.author].filter(Boolean).join(' · ')">{{ titleOf(item) }}</strong>
            <small v-if="item.status === 'failed'" class="vpd-card__error vg-ellipsis" :title="item.error">{{ item.error || ut('k_e0dab22b1a28') }}</small>
            <small v-else class="vg-ellipsis" :title="item.author || item.shareUrl">{{ parsePlatformLabel(platformOf(item)) }} · {{ formatTime(item.updatedAt) }}</small>
            <div class="vpd-card__foot">
              <span class="km-tag" :class="stateOf(item).tone">{{ stateOf(item).text }}</span>
              <span class="vpd-card__actions">
                <button v-if="item.status === 'failed'" class="vg-btn vg-btn--sm" type="button" :disabled="busy" @click="retry([item])">{{ ut('k_e2d53a6d3a6a') }}</button>
                <button v-else class="vg-btn vg-btn--sm km-icon-btn" type="button" :disabled="!hasVideo(item)" :title="ut('k_943dc73f820a')" :aria-label="ut('k_943dc73f820a')" @click="saveToLibrary([item])"><FolderInput :size="15" /></button>
                <KmMenu sm up>
                  <button type="button" :disabled="!hasVideo(item)" @click="openFile(item)"><component :is="isCloudFile(item) ? Download : FolderOpen" :size="14" />{{ isCloudFile(item) ? ut('k_a37b3f7cdce9') : ut('k_5ebf32972986') }}</button>
                  <button type="button" @click="copyLinks([item])"><Copy :size="14" />{{ ut('k_abb22bd95c4a') }}</button>
                  <button v-need="['create','exportDelete']" type="button" class="danger" @click="remove([item])"><Trash2 :size="14" />{{ ut('k_3755f56f2f83') }}</button>
                </KmMenu>
              </span>
            </div>
          </div>
        </article>
      </div>

      <!-- 列表 -->
      <div v-else class="vg-table-wrap">
        <table class="vg-table vg-table--compact">
          <thead>
            <tr>
              <th class="vpd-col-check"></th>
              <th>{{ ut('k_fa4e33b69853') }}</th>
              <th>{{ ut('k_e4b9d694867e') }}</th>
              <th>{{ ut('k_62e951a692ff') }}</th>
              <th>{{ ut('k_89b4aa6364ce') }}</th>
              <th class="vpd-col-actions"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in visible" :key="item.id" :class="{ 'is-selected': selected.has(item.id) }">
              <td class="vpd-col-check"><input type="checkbox" :checked="selected.has(item.id)" :aria-label="titleOf(item)" @change="toggleSelect(item.id)" /></td>
              <td>
                <div class="vpd-row-video">
                  <button class="vg-thumb vpd-row-thumb" type="button" :disabled="!hasVideo(item)" @click="openPreview(item)">
                    <img v-if="posterUrl(item)" :src="posterUrl(item)" alt="" loading="lazy" @error="markPosterBroken(item.id)" />
                    <Video v-else :size="16" />
                  </button>
                  <div class="vpd-row-text">
                    <strong class="vg-ellipsis" :title="titleOf(item)">{{ titleOf(item) }}</strong>
                    <span class="vg-ellipsis" :class="{ 'vpd-card__error': item.status === 'failed' }" :title="item.error">{{ item.status === 'failed' && item.error ? item.error : item.author || item.shareUrl }}</span>
                  </div>
                </div>
              </td>
              <td>{{ parsePlatformLabel(platformOf(item)) }}</td>
              <td><span class="km-tag" :class="stateOf(item).tone">{{ stateOf(item).text }}</span></td>
              <td class="vg-muted">{{ formatTime(item.updatedAt) }}</td>
              <td class="vpd-col-actions">
                <span class="vpd-card__actions">
                  <button v-if="item.status === 'failed'" class="vg-btn vg-btn--sm" type="button" :disabled="busy" @click="retry([item])">{{ ut('k_e2d53a6d3a6a') }}</button>
                  <button v-else class="vg-btn vg-btn--sm km-icon-btn" type="button" :disabled="!hasVideo(item)" :title="ut('k_943dc73f820a')" :aria-label="ut('k_943dc73f820a')" @click="saveToLibrary([item])"><FolderInput :size="15" /></button>
                  <KmMenu sm>
                    <button type="button" :disabled="!hasVideo(item)" @click="openPreview(item)"><Play :size="14" />{{ ut('k_de61aa8e1cbc') }}</button>
                    <button type="button" :disabled="!hasVideo(item)" @click="openFile(item)"><component :is="isCloudFile(item) ? Download : FolderOpen" :size="14" />{{ isCloudFile(item) ? ut('k_a37b3f7cdce9') : ut('k_5ebf32972986') }}</button>
                    <button type="button" @click="copyLinks([item])"><Copy :size="14" />{{ ut('k_abb22bd95c4a') }}</button>
                    <button v-need="['create','exportDelete']" type="button" class="danger" @click="remove([item])"><Trash2 :size="14" />{{ ut('k_3755f56f2f83') }}</button>
                  </KmMenu>
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <KmPager v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" :sizes="pageSizes" />
    </template>

    <VideoPreviewModal
      :open="Boolean(preview)"
      :src="preview?.src ?? null"
      :fallback-src="preview?.fallback ?? null"
      :poster="preview?.poster ?? null"
      :title="preview?.title ?? ''"
      media-type="video"
      @close="preview = null"
    />
  </div>
</template>
