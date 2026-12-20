<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { askConfirm } from '@/lib/askUser'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useFullRowPaging } from '@/lib/fullRowPage'
import { useRouter } from 'vue-router'
import {
  AlertTriangle,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  FolderInput,
  FolderOpen,
  Images,
  KeyRound,
  LayoutGrid,
  Link2,
  List,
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
import MaterialPager from '../components/product-materials/MaterialPager.vue'
import { useCloudAuthStore } from '@/stores/cloudAuth'
import { PARSE_PLATFORM_IDS, detectPlatform, extractFirstUrl, parsePlatformLabel, type ParsePlatform } from '../../../../shared/videoParserPlatforms'
// Page layout lives with the page so the web version (which reuses this page) gets it too.
import '@/design-system/video-parser-download.css'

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
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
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
    <header class="vg-page-head">
      <span class="vg-page-head__icon"><Download :size="20" /></span>
      <div class="vg-page-head__text">
        <h1>{{ ut('k_19710478d31a') }}</h1>
        <p>{{ ut('k_0178938f94bb') }}</p>
      </div>
      <div class="vg-page-head__actions">
        <button class="vg-btn vg-btn--sm" type="button" :disabled="loading" @click="loadAll">
          <RefreshCcw :size="14" :class="{ 'vg-spin': loading }" />{{ ut('k_38108eaa1d32') }}
        </button>
      </div>
    </header>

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
        <div class="vpd-paste__head">
          <span class="vpd-paste__title"><Link2 :size="16" />{{ ut('k_27e8ec7af122') }}</span>
          <div class="vpd-platforms">
            <span
              v-for="id in PARSE_PLATFORM_IDS"
              :key="id"
              class="vpd-platform"
              :class="[`vpd-platform--${id}`, { 'is-on': detectedPlatforms.has(id) }]"
            >
              {{ parsePlatformLabel(id) }}<b v-if="detectedPlatforms.get(id)">{{ detectedPlatforms.get(id) }}</b>
            </span>
          </div>
        </div>
        <textarea
          v-model="shareInput"
          class="vg-textarea vpd-paste__input"
          rows="4"
          spellcheck="false"
          :placeholder="ut('k_70d2b60c19d5')"
          @keydown.ctrl.enter.prevent="submitLinks"
          @keydown.meta.enter.prevent="submitLinks"
        ></textarea>
        <div class="vpd-paste__foot">
          <div class="vpd-paste__summary">
            <template v-if="parsedLines.length">
              <span class="vg-pill vg-pill--green vg-pill--dot">{{ ut('k_c42498ff688f', [readyLines.length]) }}</span>
              <span v-if="duplicateCount" class="vg-pill vg-pill--amber">{{ ut('k_39e783a39398', [duplicateCount]) }}</span>
              <span v-if="unknownCount" class="vg-pill vg-pill--red">{{ ut('k_e5d6d6e6c151', [unknownCount]) }}</span>
            </template>
            <span v-else class="vg-muted">{{ ut('k_18b79c592f31') }}</span>
          </div>
          <div class="vg-row">
            <button v-if="shareInput" class="vg-btn vg-btn--ghost vg-btn--sm" type="button" @click="shareInput = ''">{{ ut('k_84fcd70d4280') }}</button>
            <button class="vg-btn vg-btn--sm" type="button" @click="pasteFromClipboard"><ClipboardPaste :size="14" />{{ ut('k_3ee2dfda6102') }}</button>
            <button class="vg-btn vg-btn--primary" type="button" :disabled="!readyLines.length || submitting" @click="submitLinks">
              <Loader2 v-if="submitting" :size="15" class="vg-spin" /><Download v-else :size="15" />
              {{ readyLines.length ? ut('k_62c5ac763792', [readyLines.length]) : ut('k_92f35590d597') }}
            </button>
          </div>
        </div>
      </section>

      <!-- 视频库 -->
      <section class="vg-card vg-card--flush vpd-library">
        <div class="vpd-toolbar">
          <div class="vg-seg vg-seg--sm" role="tablist">
            <button
              v-for="tab in ([['all', ut('k_778fc8f99453')], ['processing', ut('k_327d59b5bd11')], ['completed', ut('k_e99b48a29bdf')], ['failed', ut('k_3e3c8068bb0e')]] as const)"
              :key="tab[0]"
              type="button"
              class="vg-seg__btn"
              :class="{ 'is-active': statusFilter === tab[0] }"
              @click="statusFilter = tab[0]"
            >
              {{ tab[1] }}<span class="vpd-count" :class="{ 'is-red': tab[0] === 'failed' && counts.failed }">{{ counts[tab[0]] }}</span>
            </button>
          </div>
          <div class="vg-toolbar__spacer"></div>
          <label class="vg-search vpd-search">
            <Search :size="15" />
            <input v-model="query" class="vg-input vg-input--sm" :placeholder="ut('k_2107b7306f15')" />
          </label>
          <select v-model="platformFilter" class="vg-select vg-select--sm vpd-platform-select" :aria-label="ut('k_e4b9d694867e')">
            <option value="all">{{ ut('k_52e2ac824851') }}</option>
            <option v-for="id in platformsInLibrary" :key="id" :value="id">{{ parsePlatformLabel(id) }}</option>
          </select>
          <button class="vg-btn vg-btn--sm" type="button" @click="sortNewest = !sortNewest">
            <ArrowDownWideNarrow v-if="sortNewest" :size="14" /><ArrowUpNarrowWide v-else :size="14" />{{ sortNewest ? ut('k_7e805a1230c0') : ut('k_d3844a02b413') }}
          </button>
          <div class="vg-seg vg-seg--sm" role="group" :aria-label="ut('k_75589922ea22')">
            <button type="button" class="vg-seg__btn" :class="{ 'is-active': viewMode === 'grid' }" :title="ut('k_46b64b21f010')" @click="viewMode = 'grid'"><LayoutGrid :size="14" /></button>
            <button type="button" class="vg-seg__btn" :class="{ 'is-active': viewMode === 'list' }" :title="ut('k_d46f82fdf073')" @click="viewMode = 'list'"><List :size="14" /></button>
          </div>
        </div>

        <div v-if="filtered.length" class="vpd-selectbar" :class="{ 'is-active': selected.size }">
          <label class="vpd-check">
            <input type="checkbox" :checked="allVisibleSelected" @change="toggleSelectAll" />
            <span>{{ selected.size ? ut('k_898bc9581d84', [selected.size]) : totalPages > 1 ? ut('k_442a316a859e', [filtered.length]) : ut('k_bcb8b7c57e0b', [filtered.length]) }}</span>
          </label>
          <template v-if="selected.size">
            <button class="vg-btn vg-btn--xs" type="button" :disabled="busy" @click="downloadSelected(selectedItems)">
              <component :is="onWeb ? Download : FolderOpen" :size="13" />{{ onWeb ? ut('k_a37b3f7cdce9') : ut('k_5ebf32972986') }}
            </button>
            <button class="vg-btn vg-btn--xs" type="button" :disabled="busy" @click="saveToLibrary(selectedItems)"><FolderInput :size="13" />{{ ut('k_943dc73f820a') }}</button>
            <button class="vg-btn vg-btn--xs" type="button" @click="copyLinks(selectedItems)"><Copy :size="13" />{{ ut('k_abb22bd95c4a') }}</button>
            <button v-if="selectedItems.some((item) => item.status === 'failed')" class="vg-btn vg-btn--xs" type="button" :disabled="busy" @click="retry(selectedItems)"><RefreshCcw :size="13" />{{ ut('k_8af761b2b4bf') }}</button>
            <button class="vg-btn vg-btn--xs vg-btn--danger" type="button" :disabled="busy" @click="remove(selectedItems)"><Trash2 :size="13" />{{ ut('k_3755f56f2f83') }}</button>
            <button class="vg-btn vg-btn--xs vg-btn--ghost" type="button" @click="clearSelection">{{ ut('k_4d0b4688c787') }}</button>
          </template>
          <template v-else>
            <div class="vg-toolbar__spacer"></div>
            <button v-if="counts.failed" class="vg-btn vg-btn--xs" type="button" :disabled="busy" @click="retry(items)"><RefreshCcw :size="13" />{{ ut('k_450c04d8ec58', [counts.failed]) }}</button>
            <button v-if="counts.completed" class="vg-btn vg-btn--xs vg-btn--soft" type="button" @click="goMakeImages"><Images :size="13" />{{ ut('k_4d7895905b63') }}</button>
          </template>
        </div>

        <div v-if="!filtered.length" class="vg-empty vpd-empty">
          <span class="vg-empty__icon"><Video :size="22" /></span>
          <p v-if="items.length">{{ ut('k_e62a0784b198') }}</p>
          <p v-else>{{ ut('k_c5dc266971b2') }}</p>
        </div>

        <!-- 卡片 -->
        <div v-else-if="viewMode === 'grid'" ref="cardGrid" class="vpd-grid">
          <article
            v-for="item in visible"
            :key="item.id"
            class="vpd-card"
            :class="{ 'is-selected': selected.has(item.id), [`is-${item.status}`]: true }"
          >
            <div class="vpd-card__media" @click="hasVideo(item) ? openPreview(item) : undefined">
              <img v-if="posterUrl(item)" :src="posterUrl(item)" alt="" loading="lazy" decoding="async" @error="markPosterBroken(item.id)" />
              <span v-else class="vpd-card__noposter"><Video :size="26" /></span>
              <label class="vpd-card__check" @click.stop>
                <input type="checkbox" :checked="selected.has(item.id)" @change="toggleSelect(item.id)" />
              </label>
              <span class="vpd-badge" :class="`vpd-platform--${platformOf(item)}`">{{ parsePlatformLabel(platformOf(item)) }}</span>
              <span v-if="item.usedStatus === 'used'" class="vpd-card__used">{{ ut('k_004f7ff59bfb') }}</span>
              <div v-if="item.status === 'processing'" class="vpd-card__state">
                <Loader2 :size="22" class="vg-spin" /><span>{{ ut('k_65188d08a262') }}</span>
              </div>
              <div v-else-if="item.status === 'failed'" class="vpd-card__state is-failed" @click.stop>
                <AlertTriangle :size="20" />
                <span class="vpd-card__error" :title="item.error">{{ item.error || ut('k_e0dab22b1a28') }}</span>
                <button class="vg-btn vg-btn--xs vg-btn--primary" type="button" :disabled="busy" @click="retry([item])"><RefreshCcw :size="12" />{{ ut('k_e2d53a6d3a6a') }}</button>
              </div>
              <span v-else class="vpd-card__play"><Play :size="20" /></span>
            </div>
            <div class="vpd-card__body">
              <strong class="vpd-card__title" :title="titleOf(item)">{{ titleOf(item) }}</strong>
              <div class="vpd-card__meta">
                <span class="vg-ellipsis">{{ item.author || item.shareUrl }}</span>
                <span>{{ formatTime(item.updatedAt) }}</span>
              </div>
            </div>
            <div class="vpd-card__actions">
              <button class="vg-icon-btn vg-icon-btn--sm" type="button" :disabled="!hasVideo(item)" :title="isCloudFile(item) ? ut('k_a37b3f7cdce9') : ut('k_5ebf32972986')" @click="openFile(item)">
                <component :is="isCloudFile(item) ? Download : FolderOpen" :size="14" />
              </button>
              <button class="vg-icon-btn vg-icon-btn--sm" type="button" :disabled="!hasVideo(item)" :title="ut('k_943dc73f820a')" @click="saveToLibrary([item])"><FolderInput :size="14" /></button>
              <button class="vg-icon-btn vg-icon-btn--sm" type="button" :title="ut('k_abb22bd95c4a')" @click="copyLinks([item])"><Copy :size="14" /></button>
              <button class="vg-icon-btn vg-icon-btn--sm vg-icon-btn--danger" type="button" :title="ut('k_3755f56f2f83')" @click="remove([item])"><Trash2 :size="14" /></button>
            </div>
          </article>
        </div>

        <!-- 列表 -->
        <div v-else class="vg-table-wrap vpd-table-wrap">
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
                <td class="vpd-col-check"><input type="checkbox" :checked="selected.has(item.id)" @change="toggleSelect(item.id)" /></td>
                <td>
                  <div class="vpd-row-video">
                    <button class="vg-thumb vpd-row-thumb" type="button" :disabled="!hasVideo(item)" @click="openPreview(item)">
                      <img v-if="posterUrl(item)" :src="posterUrl(item)" alt="" loading="lazy" @error="markPosterBroken(item.id)" />
                      <Video v-else :size="16" />
                    </button>
                    <div class="vpd-row-text">
                      <strong class="vg-ellipsis" :title="titleOf(item)">{{ titleOf(item) }}</strong>
                      <span class="vg-ellipsis">{{ item.author || item.shareUrl }}</span>
                    </div>
                  </div>
                </td>
                <td><span class="vpd-badge is-inline" :class="`vpd-platform--${platformOf(item)}`">{{ parsePlatformLabel(platformOf(item)) }}</span></td>
                <td>
                  <span v-if="item.status === 'processing'" class="vg-pill vg-pill--blue"><Loader2 :size="12" class="vg-spin" />{{ ut('k_327d59b5bd11') }}</span>
                  <span v-else-if="item.status === 'failed'" class="vg-pill vg-pill--red" :title="item.error">{{ ut('k_3e3c8068bb0e') }}</span>
                  <span v-else-if="item.usedStatus === 'used'" class="vg-pill vg-pill--amber">{{ ut('k_004f7ff59bfb') }}</span>
                  <span v-else class="vg-pill vg-pill--green"><CheckCircle2 :size="12" />{{ ut('k_e99b48a29bdf') }}</span>
                </td>
                <td class="vg-muted">{{ formatTime(item.updatedAt) }}</td>
                <td class="vpd-col-actions">
                  <div class="vg-row">
                    <button v-if="item.status === 'failed'" class="vg-icon-btn vg-icon-btn--sm" type="button" :title="ut('k_e2d53a6d3a6a')" @click="retry([item])"><RefreshCcw :size="14" /></button>
                    <button class="vg-icon-btn vg-icon-btn--sm" type="button" :disabled="!hasVideo(item)" :title="ut('k_de61aa8e1cbc')" @click="openPreview(item)"><Play :size="14" /></button>
                    <button class="vg-icon-btn vg-icon-btn--sm" type="button" :disabled="!hasVideo(item)" :title="isCloudFile(item) ? ut('k_a37b3f7cdce9') : ut('k_5ebf32972986')" @click="openFile(item)">
                      <component :is="isCloudFile(item) ? Download : FolderOpen" :size="14" />
                    </button>
                    <button class="vg-icon-btn vg-icon-btn--sm" type="button" :title="ut('k_abb22bd95c4a')" @click="copyLinks([item])"><Copy :size="14" /></button>
                    <button class="vg-icon-btn vg-icon-btn--sm vg-icon-btn--danger" type="button" :title="ut('k_3755f56f2f83')" @click="remove([item])"><Trash2 :size="14" /></button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <MaterialPager
          v-if="filtered.length > PAGE_SIZES[0]"
          v-model:page="page"
          v-model:page-size="pageSize"
          class="vpd-pager"
          :total-pages="totalPages"
          :total="filtered.length"
          :sizes="pageSizes"
          :labels="{ prev: ut('k_b41561d80765'), next: ut('k_67a246a344ae'), perPage: ut('k_309c98d313b7'), items: ut('k_bce2ef61514a') }"
        />
      </section>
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
