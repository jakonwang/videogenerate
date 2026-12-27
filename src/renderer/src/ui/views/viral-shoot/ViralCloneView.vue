<script setup lang="ts">
/**
 * 爆款复刻新拍法：选爆款视频 + 选商品 → 看它怎么拍 → 看过预计张数再开始 → 出成片。
 * 任务存在本机，关掉软件再打开会接着做。
 */
import { useSpendText } from '../ai-manager/spendText'
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, Check, ChevronDown, ChevronLeft, CopyPlus, FileVideo, FolderOpen, Gem, Info, Layers, LoaderCircle, History, MoreHorizontal, Music, Play, Plus, RotateCcw, ScanSearch, Search, Square, Trash2, Undo2, Video, X } from 'lucide-vue-next'
import type { ProductOption } from '../../components/ProductSelectDialog.vue'
import ProductPickField from '../../components/ProductPickField.vue'
import KmMenu from '../../components/km/KmMenu.vue'
import KmPageHead from '../../components/km/KmPageHead.vue'
import KmStatusFilter from '../../components/km/KmStatusFilter.vue'
import NearCopyTag from './NearCopyTag.vue'
import ViralJobRow from './ViralJobRow.vue'
import VideoPreviewModal from '../../components/VideoPreviewModal.vue'
import { askConfirm, notify } from '@/lib/askUser'
import { localMediaUrl, thumbnailUrl } from '@/lib/localMedia'
import { ut } from '@/lib/uiText'
import { VIRAL_KIND_RULES, shootKindOf, type ViralKind } from '../../../../../shared/viralKinds'
import { isFirstImageFailure, PHOTO_UNCLEAR, viralFilms, viralShootEstimate, type ViralClipOutcome, type ViralShootJob } from '../../../../../shared/viralShoot'
import { vNeed } from '@/lib/teamNeed'

const { t, locale } = useI18n()
const router = useRouter()
const jobs = ref<ViralShootJob[]>([])
const keyword = ref('')
/** 搜索只在已读到的任务里找，下面几块和上面的数量都跟着变 */
const found = computed(() => {
  const word = keyword.value.trim().toLowerCase()
  return word ? jobs.value.filter((job) => job.productName.toLowerCase().includes(word)) : jobs.value
})
const loaded = ref(false)
const loadFailed = ref(false)
const filter = ref<FilterKey>('all')
/** 正在做的超过这么多先收起 */
const RUNNING_SHOWN = 6
/** 一行 8 个（窄了 6 个），两种都能排满 */
const DONE_STEP = 24
const allRunning = ref(false)
const failedOpen = ref(false)
const earlierOpen = ref(false)
const doneShown = ref(DONE_STEP)
/** 正在看哪一款的全部成片 */
const styleKey = ref('')
/** 点开看完整原因的那一条、打开着「更多」的那一条 */
const reasonId = ref('')
const menuId = ref('')
const outcomes = ref<Record<string, ViralClipOutcome>>({})
const OUTCOME_TONE: Record<ViralClipOutcome, string> = { pending: 'warning', approved: 'success', rejected: 'danger', scheduled: 'info', published: 'success' }
const OUTCOME_MS = 30_000
let outcomesAt = 0
const broken = reactive(new Set<string>())
const products = ref<ProductOption[]>([])
const creating = ref(false)
const createOpen = ref(false)
const form = reactive({ referencePath: '', productId: '', musicPath: '' })
/** 选的是刚开始支持的品类 */
const trial = computed(() => { const product = products.value.find((item) => item.id === form.productId); return Boolean(product && VIRAL_KIND_RULES[shootKindOf(product)].trial) })
/** 镜头动作的叫法：耳环、其他首饰（戴着）、不是首饰的（用着） */
const actionKey = (kind: ViralKind = 'earring') => (kind === 'earring' ? 'k_vs_action' : VIRAL_KIND_RULES[kind].jewelry ? 'k_vs_act' : 'k_vs_use')
const viewId = ref('')
const captions = ref<string[]>([])
const starting = ref(false)
const preview = ref<{ path: string; title: string } | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
let gone = false

type FilterKey = 'all' | 'running' | 'look' | 'done' | 'failed'
const busy = (job: ViralShootJob) => job.status === 'analyzing' || job.status === 'running'
const styleOf = (job: ViralShootJob) => job.productId || job.productName
/** 真正在做的在前，做得越靠后越靠前；排队的放后面 */
const running = computed(() => found.value.filter(busy).sort((a, b) => Number(Boolean(a.queued)) - Number(Boolean(b.queued)) || stepIndex(b) - stepIndex(a)))
const look = computed(() => found.value.filter((job) => job.status === 'ready' || (job.status === 'review' && !job.kept)))
const done = computed(() => found.value.filter((job) => job.status === 'done' || (job.status === 'review' && job.kept)))
const failed = computed(() => found.value.filter((job) => job.status === 'failed' || job.status === 'stopped'))
/** 同一款后来做成过：旧的失败不用再管 */
const lastDone = computed(() => {
  const last = new Map<string, number>()
  for (const job of done.value) last.set(styleOf(job), Math.max(last.get(styleOf(job)) ?? 0, job.updatedAt))
  return last
})
const madeLater = (job: ViralShootJob) => (lastDone.value.get(styleOf(job)) ?? 0) > job.updatedAt
const failedNow = computed(() => failed.value.filter((job) => !madeLater(job)))
const failedEarlier = computed(() => failed.value.filter(madeLater))
/** 同一款叠成一张，最新的在上面 */
const styles = computed(() => {
  const groups = new Map<string, ViralShootJob[]>()
  for (const job of done.value) groups.set(styleOf(job), [...(groups.get(styleOf(job)) ?? []), job])
  return [...groups].map(([key, list]) => ({ key, list, top: list[0]! }))
})
const openStyle = computed(() => styles.value.find((item) => item.key === styleKey.value))
const cards = computed(() => (openStyle.value ? openStyle.value.list.map((job) => ({ key: job.id, list: [job], top: job })) : styles.value.slice(0, doneShown.value)))
const filters = computed(() => [
  { key: 'all', label: ut('k_vs_all'), count: found.value.length },
  { key: 'look', tone: 'pending' as const, label: ut('k_vs_sec_look'), count: look.value.length },
  { key: 'running', tone: 'running' as const, label: ut('k_vs_sec_running'), count: running.value.length },
  { key: 'done', tone: 'done' as const, label: ut('k_vs_sec_done'), count: done.value.length },
  { key: 'failed', tone: 'error' as const, label: ut('k_vs_status_failed'), count: failed.value.length },
].map((item) => ({ ...item, testid: `viral-shoot-filter-${item.key}` })))
const on = (key: FilterKey) => filter.value === 'all' || filter.value === key
/** 只看没做成的、或者除了没做成的什么都没有，就不用再点一下展开 */
const failedShown = computed(() => failedOpen.value || filter.value === 'failed' || failed.value.length === found.value.length)
const earlierShown = computed(() => earlierOpen.value || !failedNow.value.length)
const nothing = computed(() => !(filters.value.find((item) => item.key === filter.value)?.count))
function setFilter(key: string) {
  filter.value = key as FilterKey
  styleKey.value = ''
}
const viewing = computed(() => jobs.value.find((job) => job.id === viewId.value))
/** 没填真实尺寸：认过商品的看认出来的准不准；还没认的看资料里写没写，刚在商品库填上的不再提醒 */
const sizeMissing = computed(() => {
  const job = viewing.value
  if (!job) return false
  if (job.kit) return !job.kit.mmSure
  return Boolean(job.sizeMissing) && !products.value.find((item) => item.id === job.productId)?.realSizeMm
})
const estimate = computed(() => (viewing.value?.card ? viralShootEstimate(viewing.value.card, viewing.value.kind) : null))
const fileName = (path?: string) => String(path || '').split(/[\\/]/).pop() || ''
const errorText = (error: unknown) => String((error as Error)?.message || error).replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '')

const STEPS = ['k_vs_s_card', 'k_vs_s_images', 'k_vs_s_videos', 'k_vs_s_compose']
const stepIndex = (job: ViralShootJob) => (job.status === 'analyzing' || !job.card || job.step === 'card' ? 0 : job.step === 'images' ? 1 : job.step === 'videos' ? 2 : 3)

function progress(job: ViralShootJob) {
  if (job.queued) return ut('k_vs_queued')
  const at = stepIndex(job)
  if (at === 1) return `${ut('k_vs_s_images')} ${Object.values(job.images).filter((image) => image.path).length}/${new Set(job.card!.shots.map((shot) => shot.setup)).size}`
  if (at === 2) {
    const films = viralFilms(job.card!.shots)
    return `${ut('k_vs_s_videos')} ${films.filter(({ shot }) => job.takes[shot.id]?.some((take) => take.status === 'ok')).length}/${films.length}`
  }
  return at === 0 ? ut('k_vs_s_card') : ut(job.step === 'check' ? 'k_vs_step_check' : 'k_vs_step_compose')
}

/** 失败原因说成一句短话；认不出来的用原话的第一句，点开都能看到原话 */
const WHY: Array<[RegExp, string]> = [
  [/^这条参考不合适/, 'k_vs_why_unfit'],
  [/改小过还是太大/, 'k_vs_why_size'],
  [/不是商品图的问题/, 'k_vs_why_picture'],
  [/没看清商品|商品没有图片/, 'k_vs_why_photo'],
  [/没有一条视频合格/, 'k_vs_why_video'],
  [/余额|额度|点数不|insufficient|quota|balance/i, 'k_vs_why_money'],
  [/fetch failed|timeout|timed out|超时|ECONN|ENOTFOUND|socket|network|HTTP [45]|一直没回答|没查到结果/i, 'k_vs_why_network'],
]
function why(job: ViralShootJob) {
  const error = job.error || ''
  if (!error) return job.status === 'stopped' ? ut('k_vs_status_stopped') : ut('k_vs_status_failed')
  if (error.startsWith(PHOTO_UNCLEAR)) return ut('k_vs_why_photo')
  const known = WHY.find(([words]) => words.test(error))
  if (known) return ut(known[1])
  return isFirstImageFailure(error) ? ut('k_vs_why_image') : error.split(/[。；\n]/)[0]!
}

const photos = computed(() => new Map(products.value.map((item) => [item.id, item.coverImagePath || item.imageUrl || item.image || item.cover_url || item.image_url || ''])))
/** 有出好的画面用画面，没有就用商品图 */
const pictures = (job: ViralShootJob, productFirst = false) => {
  const made = Object.values(job.images).flatMap((item) => (item.path ? [item.path] : []))
  const photo = photos.value.get(job.productId)
  return [...(productFirst && photo ? [photo] : []), ...made, ...(!productFirst && photo ? [photo] : [])]
}
const cover = (job: ViralShootJob) => thumbnailUrl(pictures(job).find((path) => !broken.has(path)), 360)
const coverFailed = (job: ViralShootJob) => {
  const path = pictures(job).find((item) => !broken.has(item))
  if (path) broken.add(path)
}
const when = (at: number) => new Date(at).toLocaleString(locale.value, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
const canReanalyze = (job: ViralShootJob) => ['ready', 'failed', 'stopped'].includes(job.status) && !job.usage.images && !job.usage.videos
/** 叠着的几条里有一条很像就标出来 */
const nearOf = (list: ViralShootJob[]) => list.find((job) => job.nearCopy)?.nearCopy
const toggleMenu = (id: string) => { menuId.value = menuId.value === id ? '' : id }
const play = (job: ViralShootJob) => { if (job.finalPath) preview.value = { path: job.finalPath, title: job.productName } }
function openCover(item: { key: string; list: ViralShootJob[]; top: ViralShootJob }) {
  if (item.list.length > 1) styleKey.value = item.key
  else play(item.top)
}
const closeMenu = (event: Event) => { if (!(event.target as HTMLElement).closest?.('.vg-menu-wrap')) menuId.value = '' }

/** 审核、发布走到哪了：不用跟着每 3 秒查一次，查不到就不显示 */
async function loadOutcomes() {
  if (!done.value.length || Date.now() - outcomesAt < OUTCOME_MS) return
  outcomesAt = Date.now()
  try {
    outcomes.value = await window.api.viralShoot.outcomes()
  } catch (error) {
    console.warn('[viral-shoot] outcomes failed', error)
    outcomes.value = {}
  }
}

/** 每条花了多少；读不到、客户版就不写 */
const costs = ref<Record<string, { yuan: number; unpriced: number }>>({})
let costsAt = 0
async function loadCosts() {
  if (Date.now() - costsAt < 30_000) return
  costsAt = Date.now()
  costs.value = (await window.api.viralShoot.costs?.().catch(() => null)) ?? {}
}
const costMoney = (job: ViralShootJob) => { const cost = costs.value[`viral:${job.id}`]; return cost && (cost.yuan || cost.unpriced) ? spendTotal({ ...cost, count: cost.yuan ? Infinity : cost.unpriced, est: false }) : '' }
const costText = (job: ViralShootJob) => { const money = costMoney(job); return money && ut('k_vs_cost', [money]) }

async function load() {
  clearTimeout(timer)
  try {
    jobs.value = await window.api.viralShoot.list()
    loadFailed.value = false
  } catch (error) {
    loadFailed.value = true
    console.warn('[viral-shoot] list failed', error)
  }
  loaded.value = true
  void loadOutcomes()
  void loadCosts()
  if (!gone) timer = setTimeout(load, jobs.value.some(busy) ? 3000 : 15000)
}

async function loadProducts() {
  products.value = ((await window.api.products.list()) as ProductOption[]) ?? []
}

async function openCreate() {
  createOpen.value = true
  if (!products.value.length) await loadProducts()
}

async function pick(kind: 'video' | 'music') {
  const extensions = kind === 'video' ? ['mp4', 'mov', 'webm', 'mkv', 'm4v'] : ['mp3', 'm4a', 'wav', 'aac', 'flac']
  const picked = (await window.api.pickFiles({ multiple: false, filters: [{ name: kind === 'video' ? 'Video' : 'Audio', extensions }] })) as string[] | null
  const path = Array.isArray(picked) ? picked[0] : undefined
  if (path) form[kind === 'video' ? 'referencePath' : 'musicPath'] = path
}

async function create() {
  if (creating.value || !form.referencePath || !form.productId) return
  creating.value = true
  try {
    await window.api.viralShoot.create({ ...form })
    createOpen.value = false
    form.referencePath = ''
    await load()
  } catch (error) {
    notify(errorText(error), 'error')
  } finally {
    creating.value = false
  }
}

function openCard(job: ViralShootJob) {
  viewId.value = job.id
  captions.value = [job.card?.captions[0] || '', job.card?.captions[1] || '']
}

async function run(action: () => Promise<unknown>) {
  try {
    await action()
  } catch (error) {
    notify(errorText(error), 'error')
  }
  await load()
}

/** 能找回来的成片：重做前留下的几版；重做没成、旧片还在的 */
const oldClips = (job: ViralShootJob): Array<{ path?: string; label: string }> => [
  ...(job.oldFinals ?? []).map((old) => ({ path: old.path, label: ut('k_vs_restore_old', [when(old.at)]) })),
  ...(!job.oldFinals?.length && job.finalPath && ['failed', 'stopped'].includes(job.status) ? [{ label: ut('k_vs_restore_last') }] : []),
]
const restoreClip = (job: ViralShootJob, path?: string) => run(async () => {
  await viralApi.restoreFinal(job.id, path)
  notify(ut('k_vs_restored'), 'success')
})

async function start() {
  if (!viewing.value || starting.value) return
  starting.value = true
  const id = viewing.value.id
  await run(async () => {
    await window.api.viralShoot.start(id, { captions: [...captions.value] })
    viewId.value = ''
  })
  starting.value = false
}

async function remove(job: ViralShootJob) {
  const ok = await askConfirm(ut('k_vs_remove_text'), { title: ut('k_vs_remove_title'), ok: ut('k_vs_remove'), danger: true })
  if (ok) await run(() => window.api.viralShoot.remove(job.id))
}

onMounted(() => {
  void load()
  // 只为了小图，读不到就用占位图标
  loadProducts().catch((error) => console.warn('[viral-shoot] products failed', error))
  document.addEventListener('pointerdown', closeMenu)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', closeMenu)
  gone = true
  clearTimeout(timer)
})
// 模板里读不到 window，按钮要用的先取出来
const viralApi = window.api.viralShoot
const { total: spendTotal } = useSpendText()
const shellApi = window.api.shell
</script>

<template>
  <div class="vg-scope vg-page vs" data-testid="viral-shoot-list">
    <KmPageHead :icon="CopyPlus" :title="t('ai.nav.tabs.clone')" :desc="ut('k_vs_new_desc')">
      <KmMenu :label="ut('k_km_more')" testid="viral-shoot-more">
        <button type="button" data-testid="viral-shoot-old" @click="router.push('/clone-old')"><History :size="14" />{{ ut('k_vs_old') }}</button>
      </KmMenu>
      <button type="button" class="vg-btn vg-btn--primary" data-testid="viral-shoot-create" @click="openCreate"><Plus :size="16" />{{ ut('k_vs_new') }}</button>
    </KmPageHead>

    <KmStatusFilter v-if="jobs.length" :model-value="filter" :items="filters" @update:model-value="setFilter">
      <label class="vg-search"><Search :size="16" /><input v-model="keyword" class="vg-input" type="search" data-testid="viral-shoot-search" :placeholder="ut('k_lay_video_search')" :aria-label="ut('k_lay_video_search')" /></label>
    </KmStatusFilter>

    <div v-if="(on('look') && look.length) || (on('running') && running.length)" class="vs__two">
      <section v-if="on('look') && look.length" class="vg-card vs__sec" data-testid="viral-shoot-look">
        <header class="vs__head"><h2>{{ ut('k_vs_sec_look') }}<span class="vg-count">{{ look.length }}</span></h2></header>
        <div class="vs__rows">
          <ViralJobRow v-for="job in look" :key="job.id" :name="job.productName" :images="pictures(job, true)" :data-job-id="job.id" :data-status="job.status">
            <template v-if="job.nearCopy" #state><NearCopyTag :why="job.nearCopy.why" :open="menuId === `near:${job.id}`" @toggle="toggleMenu(`near:${job.id}`)" /></template>
            <button v-if="job.problems?.length" type="button" class="vs__why is-warn" :class="{ 'is-open': reasonId === job.id }" :aria-expanded="reasonId === job.id" :title="job.problems.join('\n')" @click="reasonId = reasonId === job.id ? '' : job.id">{{ job.problems.join('；') }}</button>
            <span v-else class="vs__why">{{ ut(job.status === 'ready' ? 'k_vs_ready_line' : 'k_vs_status_review') }}</span>
            <template #actions>
              <button v-if="job.status === 'ready'" type="button" class="vg-btn vg-btn--sm" data-testid="viral-shoot-view" @click="openCard(job)">{{ ut('k_vs_view') }}</button>
              <template v-else-if="job.finalPath">
                <button type="button" class="vg-icon-btn" data-testid="viral-shoot-watch" :title="ut('k_vs_watch')" :aria-label="`${ut('k_vs_watch')} ${job.productName}`" @click="play(job)"><Play :size="16" /></button>
                <button type="button" class="vg-btn vg-btn--sm" data-testid="viral-shoot-keep" @click="run(() => viralApi.keep(job.id))"><Check :size="14" />{{ ut('k_vs_keep') }}</button>
              </template>
              <button v-else v-need="['create','spendPoints']" type="button" class="vg-btn vg-btn--sm" :title="ut('k_vs_retry_hint')" @click="run(() => viralApi.retry(job.id))"><RotateCcw :size="14" />{{ ut('k_vs_retry') }}</button>
              <span class="vg-menu-wrap">
                <button type="button" class="vg-icon-btn" :title="ut('k_vs_more')" :aria-label="ut('k_vs_more')" :aria-expanded="menuId === job.id" @click="menuId = menuId === job.id ? '' : job.id"><MoreHorizontal :size="16" /></button>
                <div v-if="menuId === job.id" class="vg-menu" @click="menuId = ''">
                  <button v-if="job.status === 'review'" type="button" :title="ut('k_vs_retry_hint')" @click="run(() => viralApi.retry(job.id))"><RotateCcw :size="14" />{{ ut('k_vs_retry') }}</button>
                  <button v-if="canReanalyze(job)" type="button" :title="ut('k_vs_reanalyze_hint')" @click="run(() => viralApi.reanalyze(job.id))"><ScanSearch :size="14" />{{ ut('k_vs_reanalyze') }}</button>
                  <button v-if="job.finalPath" type="button" @click="run(() => shellApi.showItemInFolder(job.finalPath!))"><FolderOpen :size="14" />{{ ut('k_vs_folder') }}</button>
                  <button v-for="old in oldClips(job)" :key="old.path || 'last'" type="button" data-testid="viral-shoot-restore" @click="restoreClip(job, old.path)"><Undo2 :size="14" />{{ old.label }}</button>
                  <button v-need="['create','exportDelete']" type="button" class="danger" @click="remove(job)"><Trash2 :size="14" />{{ ut('k_vs_remove') }}</button>
                </div>
              </span>
            </template>
          </ViralJobRow>
        </div>
      </section>

      <section v-if="on('running') && running.length" class="vg-card vs__sec" data-testid="viral-shoot-running">
        <header class="vs__head">
          <h2>{{ ut('k_vs_sec_running') }}<span class="vg-count">{{ running.length }}</span></h2>
          <button v-if="running.length > RUNNING_SHOWN" type="button" class="vg-link" data-testid="viral-shoot-running-all" @click="allRunning = !allRunning">{{ allRunning ? ut('k_vs_fold') : ut('k_vs_show_all', [running.length]) }}</button>
        </header>
        <div class="vs__rows">
          <ViralJobRow v-for="job in allRunning ? running : running.slice(0, RUNNING_SHOWN)" :key="job.id" :name="job.productName" :images="pictures(job, true)" :data-job-id="job.id" :data-status="job.status">
            <template #state><span class="vs__step" :class="{ 'is-wait': job.queued }">{{ progress(job) }}</span></template>
            <ol class="vs__steps" :aria-label="progress(job)">
              <li v-for="(step, i) in STEPS" :key="step" :title="ut(step)" :class="{ 'is-done': i < stepIndex(job), 'is-now': i === stepIndex(job) && !job.queued }" />
            </ol>
            <template #actions><button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" :title="ut('k_vs_stop')" :aria-label="`${ut('k_vs_stop')} ${job.productName}`" @click="run(() => viralApi.stop(job.id))"><Square :size="14" />{{ ut('k_vs_stop') }}</button></template>
          </ViralJobRow>
        </div>
      </section>
    </div>

    <section v-if="on('done') && done.length" class="vg-card vs__sec vs__made" data-testid="viral-shoot-done">
      <header class="vs__head">
        <h2 v-if="!openStyle">{{ ut('k_vs_sec_done') }}<span class="vg-count">{{ done.length }}</span></h2>
        <h2 v-else><button type="button" class="vg-btn vg-btn--sm" data-testid="viral-shoot-back" @click="styleKey = ''"><ChevronLeft :size="14" />{{ ut('k_vs_back') }}</button><span class="vg-ellipsis">{{ openStyle.top.productName }}</span><span class="vg-count">{{ openStyle.list.length }}</span></h2>
      </header>
      <div class="vs__grid">
        <article v-for="item in cards" :key="item.key" class="vs__item" :class="{ 'is-stack': item.list.length > 1 }" :data-job-id="item.top.id" :data-status="item.top.status">
          <button type="button" class="vs__media" :disabled="item.list.length < 2 && !item.top.finalPath" :aria-label="`${item.list.length > 1 ? ut('k_vs_show_all', [item.list.length]) : ut('k_vs_play')} ${item.top.productName}`" @click="openCover(item)">
            <img v-if="cover(item.top)" :src="cover(item.top)" alt="" loading="lazy" @error="coverFailed(item.top)" />
            <Gem v-else :size="28" />
            <span v-if="item.list.length > 1" class="vs__stack"><Layers :size="12" />{{ ut('k_vs_clips', [item.list.length]) }}</span>
            <span v-else-if="item.top.finalPath" class="vs__play"><Play :size="18" /></span>
          </button>
          <div class="vs__body">
            <div class="vs__title">
              <strong class="vg-ellipsis" :title="item.top.productName">{{ item.top.productName }}</strong>
              <template v-if="item.list.length < 2">
              <span class="vg-menu-wrap">
                <button type="button" class="vg-icon-btn vg-icon-btn--sm" :title="ut('k_vs_more')" :aria-label="ut('k_vs_more')" :aria-expanded="menuId === item.top.id" @click="menuId = menuId === item.top.id ? '' : item.top.id"><MoreHorizontal :size="16" /></button>
                <div v-if="menuId === item.top.id" class="vg-menu vg-menu--up" @click="menuId = ''">
                  <p class="vs__used">{{ ut('k_vs_usage', [item.top.usage.images, item.top.usage.videos]) }}<template v-if="costText(item.top)"> · {{ costText(item.top) }}</template></p>
                  <button v-if="item.top.finalPath" type="button" @click="play(item.top)"><Play :size="14" />{{ ut('k_vs_play') }}</button>
                  <button v-if="item.top.finalPath" type="button" @click="run(() => shellApi.showItemInFolder(item.top.finalPath!))"><FolderOpen :size="14" />{{ ut('k_vs_folder') }}</button>
                  <button v-for="old in oldClips(item.top)" :key="old.path || 'last'" type="button" data-testid="viral-shoot-restore" @click="restoreClip(item.top, old.path)"><Undo2 :size="14" />{{ old.label }}</button>
                  <button v-need="['create','exportDelete']" type="button" class="danger" @click="remove(item.top)"><Trash2 :size="14" />{{ ut('k_vs_remove') }}</button>
                </div>
              </span>
              </template>
            </div>
            <span class="vs__line vg-ellipsis">{{ when(item.top.updatedAt) }}<template v-if="item.list.length < 2 && costMoney(item.top)"> · {{ costMoney(item.top) }}</template></span>
            <span class="vs__outcome"><span v-if="outcomes[item.top.id]" class="km-tag" :class="OUTCOME_TONE[outcomes[item.top.id]!]" data-testid="viral-shoot-outcome">{{ ut(`k_vs_out_${outcomes[item.top.id]}`) }}</span><span v-if="item.list.length < 2 && item.top.lightOff" class="km-tag info" :title="ut('k_vs_light_off_why')" data-testid="viral-shoot-light-off">{{ ut('k_vs_light_off') }}</span><NearCopyTag v-if="nearOf(item.list)" :why="nearOf(item.list)!.why" :open="menuId === `near:${item.key}`" @toggle="toggleMenu(`near:${item.key}`)" /></span>
          </div>
        </article>
      </div>
      <button v-if="!openStyle && styles.length > doneShown" type="button" class="vg-btn vs__more" @click="doneShown += DONE_STEP">{{ ut('k_vs_more_styles', [Math.min(DONE_STEP, styles.length - doneShown)]) }}</button>
    </section>

    <section v-if="on('failed') && failed.length" class="vg-card vs__sec" data-testid="viral-shoot-failed">
      <button type="button" class="vs__head vs__fold" data-testid="viral-shoot-failed-toggle" :aria-expanded="failedShown" @click="failedOpen = !failedShown">
        <h2>{{ ut('k_vs_status_failed') }}<span class="vg-count">{{ failed.length }}</span></h2>
        <ChevronDown :size="16" :class="{ 'is-up': failedShown }" />
      </button>
      <template v-if="failedShown">
        <template v-for="part in [{ key: 'now', list: failedNow }, { key: 'earlier', list: failedEarlier }]" :key="part.key">
          <button v-if="part.key === 'earlier' && part.list.length" type="button" class="vg-link vg-link--muted vs__earlier" data-testid="viral-shoot-earlier" :aria-expanded="earlierShown" @click="earlierOpen = !earlierShown">{{ ut('k_vs_earlier', [part.list.length]) }}<ChevronDown :size="14" :class="{ 'is-up': earlierShown }" /></button>
          <div v-if="part.list.length && (part.key === 'now' || earlierShown)" class="vs__rows is-single">
            <ViralJobRow v-for="job in part.list" :key="job.id" :name="job.productName" :images="pictures(job, true)" :data-job-id="job.id" :data-status="job.status">
              <template #state><span class="vs__line">{{ when(job.updatedAt) }}<template v-if="costText(job)"> · {{ costText(job) }}</template></span></template>
              <button v-if="job.error" type="button" class="vs__why is-link" :class="{ 'is-open': reasonId === job.id }" :aria-expanded="reasonId === job.id" @click="reasonId = reasonId === job.id ? '' : job.id">{{ reasonId === job.id ? job.error : why(job) }}</button>
              <span v-else class="vs__why">{{ why(job) }}</span>
              <template #actions>
                <button type="button" class="vg-btn vg-btn--sm" :title="ut('k_vs_retry_hint')" @click="run(() => viralApi.retry(job.id))"><RotateCcw :size="14" />{{ ut('k_vs_retry') }}</button>
                <span class="vg-menu-wrap">
                  <button type="button" class="vg-icon-btn" :title="ut('k_vs_more')" :aria-label="ut('k_vs_more')" :aria-expanded="menuId === job.id" @click="menuId = menuId === job.id ? '' : job.id"><MoreHorizontal :size="16" /></button>
                  <div v-if="menuId === job.id" class="vg-menu" @click="menuId = ''">
                    <button v-if="canReanalyze(job)" type="button" :title="ut('k_vs_reanalyze_hint')" @click="run(() => viralApi.reanalyze(job.id))"><ScanSearch :size="14" />{{ ut('k_vs_reanalyze') }}</button>
                    <button v-if="job.finalPath" type="button" @click="run(() => shellApi.showItemInFolder(job.finalPath!))"><FolderOpen :size="14" />{{ ut('k_vs_folder') }}</button>
                    <button v-for="old in oldClips(job)" :key="old.path || 'last'" type="button" data-testid="viral-shoot-restore" @click="restoreClip(job, old.path)"><Undo2 :size="14" />{{ old.label }}</button>
                    <button v-need="['create','exportDelete']" type="button" class="danger" @click="remove(job)"><Trash2 :size="14" />{{ ut('k_vs_remove') }}</button>
                  </div>
                </span>
              </template>
            </ViralJobRow>
          </div>
        </template>
      </template>
    </section>

    <section v-if="nothing" class="vg-card vg-empty vs__empty">
      <span class="vg-empty__icon"><LoaderCircle v-if="!loaded" :size="24" class="vg-spin" /><AlertTriangle v-else-if="loadFailed" :size="24" /><Video v-else :size="24" /></span>
      <template v-if="loaded && loadFailed && !jobs.length">
        <h3>{{ ut('k_vs_load_failed') }}</h3>
        <button type="button" class="vg-btn" @click="load">{{ ut('k_vs_reload') }}</button>
      </template>
      <h3 v-else-if="loaded && jobs.length">{{ ut(keyword.trim() ? 'k_lay_video_not_found' : 'k_vs_none') }}</h3>
      <template v-else-if="loaded">
        <h3>{{ ut('k_vs_empty') }}</h3>
        <p>{{ ut('k_lay_video_clone_empty') }}</p>
        <button type="button" class="vg-btn" @click="openCreate"><Plus :size="16" />{{ ut('k_vs_new') }}</button>
      </template>
    </section>
  </div>

  <Teleport to="body">
    <div v-if="createOpen" class="vg-scope vg-backdrop" @click.self="createOpen = false">
      <div class="vg-dialog" role="dialog" aria-modal="true" data-testid="viral-shoot-create-dialog">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Video /></span>
            <div><h2>{{ ut('k_vs_new') }}</h2><p>{{ ut('k_vs_new_desc') }}</p></div>
          </div>
          <button type="button" class="vg-icon-btn" :aria-label="ut('k_vs_close')" @click="createOpen = false"><X :size="16" /></button>
        </header>
        <div class="vg-dialog__body">
          <div class="vg-field">
            <span class="vg-field__label">{{ ut('k_vs_video') }}</span>
            <button type="button" class="vg-btn vs__file" data-testid="viral-shoot-video" :title="form.referencePath" @click="pick('video')"><FileVideo :size="15" /><span class="vg-ellipsis">{{ fileName(form.referencePath) || ut('k_vs_video_pick') }}</span></button>
          </div>
          <div class="vg-field">
            <span class="vg-field__label">{{ ut('k_vs_product') }}</span>
            <ProductPickField v-model="form.productId" :products="products" :aria-label="ut('k_vs_product')" />
            <span v-if="trial" class="vg-field__hint" data-testid="viral-shoot-trial"><span class="km-tag info">{{ ut('k_vs_trial') }}</span> {{ ut('k_vs_trial_note') }}</span>
            <span v-else class="vg-field__hint">{{ ut('k_vs_product_hint') }}</span>
          </div>
          <div class="vg-field">
            <span class="vg-field__label">{{ ut('k_vs_music') }}</span>
            <div class="vs__music">
              <button type="button" class="vg-btn vs__file" :title="form.musicPath" @click="pick('music')"><Music :size="15" /><span class="vg-ellipsis">{{ fileName(form.musicPath) || ut('k_vs_music_pick') }}</span></button>
              <button v-if="form.musicPath" type="button" class="vg-icon-btn" :aria-label="ut('k_vs_remove')" @click="form.musicPath = ''"><X :size="14" /></button>
            </div>
          </div>
        </div>
        <footer class="vg-dialog__foot">
          <span>{{ ut('k_vs_free_hint') }}</span>
          <div class="vg-dialog__foot-actions">
            <button type="button" class="vg-btn" @click="createOpen = false">{{ ut('k_vs_cancel') }}</button>
            <button type="button" class="vg-btn vg-btn--primary" v-need="['create','spendPoints']" data-testid="viral-shoot-analyze" :disabled="creating || !form.referencePath || !form.productId" @click="create"><LoaderCircle v-if="creating" class="vg-spin" />{{ ut('k_vs_analyze') }}</button>
          </div>
        </footer>
      </div>
    </div>

    <div v-if="viewing?.card && estimate" class="vg-scope vg-backdrop" @click.self="viewId = ''">
      <div class="vg-dialog" role="dialog" aria-modal="true" data-testid="viral-shoot-card-dialog">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Video /></span>
            <div><h2>{{ ut('k_vs_card_title') }}</h2><p>{{ viewing.productName }}</p></div>
          </div>
          <button type="button" class="vg-icon-btn" :aria-label="ut('k_vs_close')" @click="viewId = ''"><X :size="16" /></button>
        </header>
        <div class="vg-dialog__body">
          <div v-if="!viewing.card.suitable" class="km-banner warning"><AlertTriangle :size="15" />{{ ut('k_vs_unsuitable', [viewing.card.reason]) }}</div>
          <div v-if="viewing.photoSmall" class="km-banner warning" data-testid="viral-shoot-photo-small"><AlertTriangle :size="15" />{{ ut('k_vs_photo_small') }}</div>
          <div v-if="sizeMissing" class="km-banner" data-testid="viral-shoot-size-missing"><Info :size="15" />{{ ut('k_vs_size_missing') }}</div>
          <div class="vs__card">
            <video class="vs__ref" :src="localMediaUrl(viewing.referencePath)" controls muted playsinline preload="metadata" />
            <div class="vs__plan">
              <p>{{ viewing.card.summary }}</p>
              <ol>
                <li v-for="(shot, i) in viewing.card.shots" :key="shot.id">
                  <span>{{ i + 1 }}. {{ ut(`${actionKey(viewing.kind)}_${shot.action}`) }}</span>
                  <em>{{ ut('k_vs_seconds', [(shot.endSec - shot.startSec).toFixed(1)]) }}</em>
                </li>
              </ol>
            </div>
          </div>
          <div class="vg-field">
            <span class="vg-field__label">{{ ut('k_vs_captions') }}</span>
            <input v-model="captions[0]" class="vg-input" maxlength="80" :aria-label="`${ut('k_vs_captions')} 1`" />
            <input v-model="captions[1]" class="vg-input" maxlength="80" :aria-label="`${ut('k_vs_captions')} 2`" />
            <span class="vg-field__hint">{{ ut('k_vs_captions_hint') }}</span>
          </div>
        </div>
        <footer class="vg-dialog__foot">
          <span>{{ ut('k_vs_estimate', [estimate.images, estimate.videos, estimate.maxImages, estimate.maxVideos]) }}</span>
          <div class="vg-dialog__foot-actions">
            <button type="button" class="vg-btn" @click="viewId = ''">{{ ut('k_vs_cancel') }}</button>
            <button type="button" class="vg-btn vg-btn--primary" v-need="['create','spendPoints']" data-testid="viral-shoot-start" :disabled="starting" @click="start">{{ ut('k_vs_start') }}</button>
          </div>
        </footer>
      </div>
    </div>
    <VideoPreviewModal :open="Boolean(preview)" :src="preview ? localMediaUrl(preview.path) : null" :title="preview?.title" @close="preview = null" />
  </Teleport>
</template>

<style scoped>
/* 要看一眼和正在做并排；只有一块时占满，窗口窄了上下排 */
.vs__two { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
@media (min-width: 1400px) { .vs__two { grid-template-columns: repeat(auto-fit, minmax(480px, 1fr)); } }
.vs__sec { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px 16px; }
.vs__head { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; min-height: 24px; }
.vs__head h2 { display: flex; align-items: center; gap: 8px; min-width: 0; margin: 0; font-size: 14px; font-weight: 600; line-height: 24px; color: var(--km-text); }
.vs__fold { width: 100%; margin: -14px 0 -16px; padding: 14px 0 16px; border: 0; background: none; color: var(--km-muted); cursor: pointer; }
.vs__fold[aria-expanded='true'] { margin-bottom: 0; padding-bottom: 0; }
.vs__fold:hover { color: var(--km-text); }
.vs__fold svg, .vs__earlier svg { transition: transform var(--km-fast) var(--km-ease); }
.vs__fold svg.is-up, .vs__earlier svg.is-up { transform: rotate(180deg); }
.vs__earlier { display: inline-flex; align-items: center; align-self: flex-start; gap: 4px; min-height: 24px; }
/* 最多两列，放不下就一列 */
.vs__rows { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, max(400px, calc(50% - 5px))), 1fr)); gap: 10px; }
.vs__rows.is-single { grid-template-columns: minmax(0, 1fr); gap: 8px; }
.vs__step { flex: none; font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; color: var(--km-info); }
.vs__step.is-wait { color: var(--km-muted); }
.vs__steps { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; margin: 0; padding: 0; list-style: none; }
.vs__steps li { height: 4px; border-radius: var(--km-radius-pill); background: var(--km-border); }
.vs__steps li.is-done { background: var(--km-info); }
.vs__steps li.is-now { background: color-mix(in srgb, var(--km-info) 45%, var(--km-border)); }
.vs__why { display: block; width: 100%; min-width: 0; padding: 0; overflow: hidden; border: 0; background: none; font: inherit; font-size: 12px; line-height: 18px; text-align: left; text-overflow: ellipsis; white-space: nowrap; color: var(--km-muted); }
.vs__why.is-warn { color: var(--km-warning); cursor: pointer; }
.vs__why.is-link { color: var(--km-body); cursor: pointer; }
.vs__why.is-link:hover, .vs__why.is-warn:hover { text-decoration: underline; }
.vs__why.is-open { overflow-wrap: anywhere; white-space: normal; }
/* 一行 8 个；一张不到 110px 宽时改成 6 个 */
.vs__made { container-type: inline-size; }
.vs__grid { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: var(--km-space-16) var(--km-space-12); }
/* 最左一列的菜单往右开，不伸到页面外 */
.vs__grid > :nth-child(8n + 1) .vg-menu, .vs__grid > :nth-child(8n + 1) :deep(.near__box) { right: auto; left: 0; }
@container (max-width: 963px) {
  .vs__grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }
  .vs__grid > :nth-child(8n + 1) .vg-menu, .vs__grid > :nth-child(8n + 1) :deep(.near__box) { right: 0; left: auto; }
  .vs__grid > :nth-child(6n + 1) .vg-menu, .vs__grid > :nth-child(6n + 1) :deep(.near__box) { right: auto; left: 0; }
}
.vs__item { position: relative; min-width: 0; }
.vs__media { position: relative; display: flex; align-items: center; justify-content: center; width: 100%; aspect-ratio: 9 / 16; padding: 0; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-raised); color: var(--km-muted); cursor: pointer; }
.vs__media:disabled { cursor: default; }
.vs__media:focus-visible { outline: 2px solid var(--km-focus); outline-offset: 3px; }
.vs__media img { width: 100%; height: 100%; object-fit: cover; }
/* 叠着的几张：上边露出一条边 */
.vs__item.is-stack::before { content: ''; position: absolute; top: -5px; right: 10px; left: 10px; height: 20px; border: 1px solid var(--km-control); border-radius: var(--km-radius-lg); background: var(--km-hover); }
.vs__stack { position: absolute; top: 6px; right: 6px; display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 6px; border-radius: var(--km-radius-sm); background: var(--km-panel); color: var(--km-text); font-size: 12px; font-weight: 600; }
.vs__play { position: absolute; right: 8px; bottom: 8px; display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: color-mix(in srgb, var(--km-canvas) 72%, transparent); color: var(--km-text); transition: background var(--km-fast) var(--km-ease); }
.vs__media:hover .vs__play, .vs__media:focus-visible .vs__play { background: var(--km-panel); }
.vs__body { display: flex; flex-direction: column; padding: 8px 2px 0; }
.vs__title { display: flex; align-items: center; gap: 4px; min-width: 0; height: 28px; }
.vs__title strong { flex: 1; min-width: 0; font-size: 14px; font-weight: 600; color: var(--km-text); }
.vs__line { font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; color: var(--km-muted); }
/* 没有状态也占着这一行，卡片一样高 */
.vs__outcome { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; min-height: 28px; }
/* 说明框跟着卡片对齐，不跟着小标签：最右一列也不伸到页面外 */
.vs__outcome :deep(.near) { position: static; }
.vs__outcome :deep(.near__box) { top: auto; bottom: 32px; }
.vs__outcome .km-tag { display: block; line-height: 22px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vs__used { margin: 0; padding: 6px 10px; border-bottom: 1px solid var(--km-line); font-size: 12px; line-height: 18px; white-space: nowrap; font-variant-numeric: tabular-nums; color: var(--km-muted); }
.vs__more { align-self: center; }
.vs__empty { min-height: 320px; }
.vs__file { justify-content: flex-start; min-width: 0; width: 100%; }
.vs__music { display: flex; align-items: center; gap: 8px; }
.vs__card { display: flex; gap: 16px; }
.vs__ref { flex: none; width: 150px; aspect-ratio: 9 / 16; border-radius: var(--km-radius-md); background: var(--km-raised); object-fit: contain; }
.vs__plan { flex: 1; min-width: 0; }
.vs__plan p { margin: 0 0 12px; font-size: 14px; line-height: 22px; color: var(--km-text); }
.vs__plan ol { margin: 0; padding: 0; list-style: none; }
.vs__plan li { display: flex; justify-content: space-between; gap: 12px; padding: 8px 0; border-top: 1px solid var(--km-line); font-size: 13px; color: var(--km-body); }
.vs__plan em { font-style: normal; font-variant-numeric: tabular-nums; color: var(--km-muted); }
</style>
