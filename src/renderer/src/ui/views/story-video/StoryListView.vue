<script setup lang="ts">
/**
 * 剧情创意：把商品编进小短剧或创意短片。这一页看全部；挑点子在弹窗里，看分镜、看成片进单独一页。
 */
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, ChevronDown, Clapperboard, Drama, Eye, FolderOpen, LoaderCircle, Play, Plus, RotateCcw, Search, Square, Trash2 } from 'lucide-vue-next'
import KmMenu from '../../components/km/KmMenu.vue'
import KmPageHead from '../../components/km/KmPageHead.vue'
import KmStatusFilter from '../../components/km/KmStatusFilter.vue'
import VideoPreviewModal from '../../components/VideoPreviewModal.vue'
import ViralJobRow from '../viral-shoot/ViralJobRow.vue'
import { askConfirm, notify } from '@/lib/askUser'
import { localMediaUrl, thumbnailUrl } from '@/lib/localMedia'
import { ut } from '@/lib/uiText'
import { vNeed } from '@/lib/teamNeed'
import type { ViralClipOutcome } from '../../../../../shared/viralShoot'
import { STORY_GENRES, storyBusy, storyCanGoOn, storySeriesId, type StoryCreateInput, type StoryJob } from '../../../../../shared/storyVideo'
import StoryCreateDialog from './StoryCreateDialog.vue'
import StoryIdeasDialog from './StoryIdeasDialog.vue'
import { barOf, byJob, kindText, progressText, seconds, sv } from './storyText'
import { useStoryJobs } from './useStoryJobs'

type FilterKey = 'all' | 'look' | 'running' | 'done' | 'failed'
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const { jobs, loaded, loadFailed, products, loadProducts, photos, acting, load, run } = useStoryJobs()
const api = window.api.storyVideo
const shellApi = window.api.shell

const keyword = ref('')
const filter = ref<FilterKey>('all')
const DONE_STEP = 24
const doneShown = ref(DONE_STEP)
const failedOpen = ref(false)
const reasonId = ref('')
const createOpen = ref(false)
/** 接着哪一集往下拍 */
const nextId = ref(String(route.query.next || ''))
/** 'g:办公室' 只看一类，'s:编号' 只看一部剧 */
const group = ref('')
const ideasId = ref(String(route.query.pick || ''))
const preview = ref<{ path: string; title: string } | null>(null)
const broken = reactive(new Set<string>())

const nameOf = (job: StoryJob) => job.title || job.productName
const seriesMap = computed(() => {
  const map = new Map<string, StoryJob[]>()
  for (const job of jobs.value) map.set(storySeriesId(job), [...(map.get(storySeriesId(job)) ?? []), job])
  return map
})
const noOf = (job: StoryJob) => job.series?.no ?? 1
const episodesOf = (job: StoryJob) => seriesMap.value.get(storySeriesId(job)) ?? [job]
/** 第几集；没有续集的不写 */
const episodeText = (job: StoryJob) => (job.series || episodesOf(job).length > 1 ? sv('series.episode', { n: noOf(job) }) : '')
const genres = computed(() => STORY_GENRES.flatMap((genre) => { const n = jobs.value.filter((job) => job.genre === genre).length; return n ? [{ value: `g:${genre}`, text: `${sv(`genre.${genre}`)} (${n})` }] : [] }))
const series = computed(() => [...seriesMap.value].flatMap(([id, list]) => { const next = list.find((job) => job.series); return next ? [{ value: `s:${id}`, text: sv('series.count', { name: next.series!.name, n: list.length }) }] : [] }))
const inGroup = (job: StoryJob) => !group.value || group.value === `g:${job.genre}` || group.value === `s:${storySeriesId(job)}`
// 那一类删光了就看全部，不留空白页
watch([genres, series], () => { if (group.value && ![...genres.value, ...series.value].some((item) => item.value === group.value)) group.value = '' })
const found = computed(() => {
  const word = keyword.value.trim().toLowerCase()
  const list = jobs.value.filter((job) => inGroup(job) && (!word || `${job.title ?? ''}\n${job.productName}\n${job.series?.name ?? ''}`.toLowerCase().includes(word)))
  return [...list].sort((a, b) => b.createdAt - a.createdAt)
})
const failed = computed(() => found.value.filter((job) => job.status === 'failed' || job.status === 'stopped'))
const running = computed(() => found.value.filter((job) => storyBusy(job) && !failed.value.includes(job)).sort((a, b) => Number(Boolean(a.queued)) - Number(Boolean(b.queued)) || barOf(b) - barOf(a)))
const look = computed(() => found.value.filter((job) => ['pick', 'board', 'review'].includes(job.status) && !storyBusy(job)))
/** 同一部剧放在一起，从第 1 集往后排；整部剧按最新一集排先后 */
const done = computed(() => {
  const list = found.value.filter((job) => job.status === 'done' && !storyBusy(job))
  const newest = new Map<string, number>()
  for (const job of list) newest.set(storySeriesId(job), Math.max(newest.get(storySeriesId(job)) ?? 0, job.createdAt))
  return list.sort((a, b) => newest.get(storySeriesId(b))! - newest.get(storySeriesId(a))! || storySeriesId(a).localeCompare(storySeriesId(b)) || noOf(a) - noOf(b))
})
const filters = computed(() => [
  { key: 'all', label: sv('list.all'), count: found.value.length },
  { key: 'look', tone: 'pending' as const, label: sv('list.look'), count: look.value.length },
  { key: 'running', tone: 'running' as const, label: sv('list.running'), count: running.value.length },
  { key: 'done', tone: 'done' as const, label: sv('list.done'), count: done.value.length },
  { key: 'failed', tone: 'error' as const, label: sv('list.failed'), count: failed.value.length },
].map((item) => ({ ...item, testid: `story-filter-${item.key}` })))
const on = (key: FilterKey) => filter.value === 'all' || filter.value === key
const failedShown = computed(() => failedOpen.value || filter.value === 'failed' || failed.value.length === found.value.length)
const nothing = computed(() => !filters.value.find((item) => item.key === filter.value)?.count)

/** 有画面用画面，没有就用商品图；读不出来的换下一张 */
const pictures = (job: StoryJob, productFirst = false) => {
  const made = [job.coverPath, ...job.shots.map((shot) => job.images[shot.id]?.path)].filter((path): path is string => Boolean(path))
  const photo = photos.value.get(job.productId)
  return photo ? (productFirst ? [photo, ...made] : [...made, photo]) : made
}
const coverPath = (job: StoryJob) => pictures(job).find((path) => !broken.has(path))
const lookText = (job: StoryJob) => {
  if (job.status === 'pick') return sv('list.pickLine', { n: job.ideas.length })
  if (job.status === 'review') return sv('list.reviewLine')
  const doubt = job.shots.filter((shot) => job.images[shot.id]?.status !== 'ok').length
  return doubt ? sv('list.boardDoubt', { n: doubt }) : sv('list.boardLine', { n: job.shots.length })
}
const lookButton = (job: StoryJob) => sv(job.status === 'pick' ? 'steps.pick' : job.status === 'board' ? 'steps.board' : 'steps.final')
const open = (job: StoryJob) => { if (job.status === 'pick') ideasId.value = job.id; else void router.push(`/story/${job.id}`) }
const play = (job: StoryJob) => { if (job.finalPath) preview.value = { path: job.finalPath, title: nameOf(job) }; else open(job) }
const reason = (job: StoryJob) => job.error || sv(job.status === 'stopped' ? 'list.stopped' : 'list.failedLine')

/** 审核、发布走到哪了：查不到就不显示 */
const outcomes = ref<Record<string, ViralClipOutcome>>({})
const OUTCOME_TONE: Record<ViralClipOutcome, string> = { pending: 'warning', approved: 'success', rejected: 'danger', scheduled: 'info', published: 'success' }
let outcomesAt = 0
watch([jobs, done], async () => {
  if (!done.value.length || Date.now() - outcomesAt < 30_000) return
  outcomesAt = Date.now()
  outcomes.value = (await window.api.viralShoot?.outcomes().catch(() => null)) ?? {}
})
const outcomeOf = (job: StoryJob) => byJob(outcomes.value, job.id)

const ideasJob = computed(() => jobs.value.find((job) => job.id === ideasId.value && job.status === 'pick'))
const ideasBusy = computed(() => (acting.has('choose') ? 'choose' : acting.has('more') ? 'more' : ''))
function closeIdeas() {
  ideasId.value = ''
  if (route.query.pick) void router.replace('/story')
}
async function more() {
  const id = ideasId.value
  if (await run('more', () => api.moreIdeas(id))) {
    closeIdeas()
    notify(sv('ideas.moreSent'), 'success')
  }
}
async function choose(ideaId: string) {
  const id = ideasId.value
  if (await run('choose', () => api.choose(id, ideaId))) void router.push(`/story/${id}`)
}

/** 总是接最后做好的那一集 */
const nextFrom = computed(() => { const job = jobs.value.find((item) => item.id === nextId.value); return job && [...episodesOf(job)].sort((a, b) => noOf(b) - noOf(a))[0] })
function closeCreate() {
  createOpen.value = false
  nextId.value = ''
  if (route.query.next) void router.replace('/story')
}
watch(nextFrom, (job) => { if (job && !createOpen.value) void openCreate() }, { immediate: true })

async function openCreate() {
  createOpen.value = true
  if (!products.value.length) await loadProducts().catch((error) => notify(String((error as Error)?.message || error), 'error'))
}
async function create(input: StoryCreateInput) {
  if (!(await run('create', () => api.create(input)))) return
  closeCreate()
  keyword.value = ''
  group.value = ''
  if (filter.value !== 'running') filter.value = 'all'
}
async function remove(job: StoryJob) {
  if (await askConfirm(sv('list.removeText', { name: nameOf(job) }), { title: sv('list.removeTitle'), ok: sv('list.remove'), danger: true })) await run(`remove:${job.id}`, () => api.remove(job.id))
}
const showFolder = (path: string) => void Promise.resolve(shellApi.showItemInFolder(path)).catch((error) => notify(String((error as Error)?.message || error), 'error'))
</script>

<template>
  <div class="vg-scope vg-page sl" data-testid="story-list">
    <KmPageHead :icon="Drama" :title="t('ai.nav.tabs.story')" :desc="sv('list.desc')">
      <button type="button" class="vg-btn vg-btn--primary" data-testid="story-create" @click="openCreate"><Plus :size="16" />{{ sv('list.new') }}</button>
    </KmPageHead>

    <KmStatusFilter v-if="jobs.length" :model-value="filter" :items="filters" @update:model-value="filter = $event as FilterKey">
      <select v-if="genres.length || series.length" v-model="group" class="vg-select sl__group" data-testid="story-group" :aria-label="sv('list.group')">
        <option value="">{{ sv('list.groupAll') }}</option>
        <optgroup v-if="genres.length" :label="sv('list.groupGenre')"><option v-for="item in genres" :key="item.value" :value="item.value">{{ item.text }}</option></optgroup>
        <optgroup v-if="series.length" :label="sv('list.groupSeries')"><option v-for="item in series" :key="item.value" :value="item.value">{{ item.text }}</option></optgroup>
      </select>
      <label class="vg-search"><Search :size="16" /><input v-model="keyword" class="vg-input" type="search" data-testid="story-search" :placeholder="sv('list.search')" :aria-label="sv('list.search')" /></label>
    </KmStatusFilter>

    <div v-if="(on('look') && look.length) || (on('running') && running.length)" class="sl__two">
      <section v-if="on('look') && look.length" class="vg-card sl__sec" data-testid="story-look">
        <h2>{{ sv('list.look') }}<span class="vg-count">{{ look.length }}</span></h2>
        <ViralJobRow v-for="job in look" :key="job.id" :name="nameOf(job)" :images="pictures(job, true)" :data-job-id="job.id" :data-status="job.status">
          <template #state><span class="km-tag neutral">{{ [episodeText(job), kindText(job)].filter(Boolean).join(' · ') }}</span></template>
          <span class="sl__line vg-ellipsis" :title="`${job.productName} · ${lookText(job)}`">{{ lookText(job) }}</span>
          <template #actions>
            <button type="button" class="vg-btn vg-btn--sm" data-testid="story-open" @click="open(job)">{{ lookButton(job) }}</button>
            <KmMenu sm testid="story-more">
              <button v-need="['create','exportDelete']" type="button" class="danger" @click="remove(job)"><Trash2 :size="14" />{{ sv('list.remove') }}</button>
            </KmMenu>
          </template>
        </ViralJobRow>
      </section>

      <section v-if="on('running') && running.length" class="vg-card sl__sec" data-testid="story-running">
        <h2>{{ sv('list.running') }}<span class="vg-count">{{ running.length }}</span></h2>
        <ViralJobRow v-for="job in running" :key="job.id" :name="nameOf(job)" :images="pictures(job, true)" :data-job-id="job.id" :data-status="job.status">
          <template #state><span class="km-tag neutral">{{ [episodeText(job), kindText(job)].filter(Boolean).join(' · ') }}</span><span class="sl__step" :class="{ 'is-wait': job.queued }">{{ progressText(job) }}</span></template>
          <ol class="sl__steps" :aria-label="progressText(job)"><li v-for="i in 4" :key="i" :class="{ 'is-done': i - 1 < barOf(job), 'is-now': i - 1 === barOf(job) && !job.queued }" /></ol>
          <template #actions>
            <button v-if="job.status !== 'thinking'" type="button" class="vg-icon-btn" :title="sv('list.view')" :aria-label="`${sv('list.view')} ${nameOf(job)}`" @click="open(job)"><Eye :size="16" /></button>
            <button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" data-testid="story-stop" :aria-label="`${sv('list.stop')} ${nameOf(job)}`" :disabled="acting.has(`stop:${job.id}`)" @click="run(`stop:${job.id}`, () => api.stop(job.id))"><Square :size="14" />{{ sv('list.stop') }}</button>
          </template>
        </ViralJobRow>
      </section>
    </div>

    <section v-if="on('done') && done.length" class="vg-card sl__sec sl__made" data-testid="story-done">
      <h2>{{ sv('list.done') }}<span class="vg-count">{{ done.length }}</span></h2>
      <div class="sl__grid">
        <article v-for="job in done.slice(0, doneShown)" :key="job.id" class="sl__item" :data-job-id="job.id">
          <button type="button" class="sl__media" :title="sv('list.play')" :aria-label="`${sv('list.play')} ${nameOf(job)}`" @click="play(job)">
            <img v-if="coverPath(job)" :src="thumbnailUrl(coverPath(job), 360)" alt="" loading="lazy" @error="broken.add(coverPath(job)!)" />
            <Drama v-else :size="28" />
            <span v-if="job.finalPath" class="sl__play"><Play :size="16" /></span>
          </button>
          <div class="sl__title">
            <strong class="vg-ellipsis" :title="nameOf(job)">{{ nameOf(job) }}</strong>
            <KmMenu sm up testid="story-done-more">
              <button type="button" @click="open(job)"><Eye :size="14" />{{ sv('list.view') }}</button>
              <button v-if="storyCanGoOn(job)" v-need="['create','spendPoints']" type="button" data-testid="story-next" @click="nextId = job.id"><Clapperboard :size="14" />{{ sv('series.go') }}</button>
              <button v-if="job.finalPath" type="button" @click="showFolder(job.finalPath)"><FolderOpen :size="14" />{{ sv('final.folder') }}</button>
              <button v-need="['create','exportDelete']" type="button" class="danger" @click="remove(job)"><Trash2 :size="14" />{{ sv('list.remove') }}</button>
            </KmMenu>
          </div>
          <small class="vg-ellipsis" data-testid="story-kind-line"><template v-if="episodeText(job)">{{ episodeText(job) }} · </template>{{ kindText(job) }}<template v-if="job.finalSec"> · {{ seconds(Math.round(job.finalSec)) }}</template></small>
          <small class="vg-ellipsis" :title="job.productName">{{ job.productName }}</small>
          <span class="sl__outcome"><span v-if="outcomeOf(job)" class="km-tag" :class="OUTCOME_TONE[outcomeOf(job)!]" data-testid="story-outcome">{{ ut(`k_vs_out_${outcomeOf(job)}`) }}</span></span>
        </article>
      </div>
      <button v-if="done.length > doneShown" type="button" class="vg-btn sl__more" @click="doneShown += DONE_STEP">{{ sv('list.showMore', { n: Math.min(DONE_STEP, done.length - doneShown) }) }}</button>
    </section>

    <section v-if="on('failed') && failed.length" class="vg-card sl__sec" data-testid="story-failed">
      <button type="button" class="sl__fold" data-testid="story-failed-toggle" :aria-expanded="failedShown" @click="failedOpen = !failedShown">
        <h2>{{ sv('list.failed') }}<span class="vg-count">{{ failed.length }}</span></h2><ChevronDown :size="16" :class="{ 'is-up': failedShown }" />
      </button>
      <template v-if="failedShown">
        <ViralJobRow v-for="job in failed" :key="job.id" :name="nameOf(job)" :images="pictures(job, true)" :data-job-id="job.id" :data-status="job.status">
          <template #state><span class="km-tag neutral">{{ [episodeText(job), kindText(job)].filter(Boolean).join(' · ') }}</span></template>
          <button type="button" class="sl__why" :class="{ 'is-open': reasonId === job.id }" :title="reason(job)" :aria-expanded="reasonId === job.id" @click="reasonId = reasonId === job.id ? '' : job.id">{{ reason(job) }}</button>
          <template #actions>
            <button v-need="['create','spendPoints']" type="button" class="vg-btn vg-btn--sm" data-testid="story-retry" :title="sv('list.retryHint')" :disabled="acting.has(`retry:${job.id}`)" @click="run(`retry:${job.id}`, () => api.retry(job.id))"><RotateCcw :size="14" />{{ sv('list.retry') }}</button>
            <KmMenu sm testid="story-more">
              <button v-if="job.shots.length" type="button" @click="open(job)"><Eye :size="14" />{{ sv('list.view') }}</button>
              <button v-need="['create','exportDelete']" type="button" class="danger" @click="remove(job)"><Trash2 :size="14" />{{ sv('list.remove') }}</button>
            </KmMenu>
          </template>
        </ViralJobRow>
      </template>
    </section>

    <section v-if="nothing" class="vg-card vg-empty sl__empty" data-testid="story-empty">
      <span class="vg-empty__icon"><LoaderCircle v-if="!loaded" :size="24" class="vg-spin" /><AlertTriangle v-else-if="loadFailed && !jobs.length" :size="24" /><Drama v-else :size="24" /></span>
      <template v-if="loaded && loadFailed && !jobs.length">
        <h3>{{ sv('list.loadFailed') }}</h3>
        <button type="button" class="vg-btn" @click="load">{{ sv('list.reload') }}</button>
      </template>
      <h3 v-else-if="loaded && jobs.length">{{ sv(keyword.trim() ? 'list.notFound' : 'list.none') }}</h3>
      <template v-else-if="loaded">
        <h3>{{ sv('list.empty') }}</h3>
        <p>{{ sv('list.emptyText') }}</p>
        <button type="button" class="vg-btn" data-testid="story-empty-create" @click="openCreate"><Plus :size="16" />{{ sv('list.emptyGo') }}</button>
      </template>
    </section>
  </div>

  <StoryCreateDialog v-if="createOpen" :key="nextId" :from="nextFrom" :no="nextFrom && noOf(nextFrom) + 1" :products="products" :busy="acting.has('create')" @close="closeCreate" @create="create" />
  <StoryIdeasDialog v-if="ideasJob" :job="ideasJob" :busy="ideasBusy" @close="closeIdeas" @more="more" @choose="choose" />
  <Teleport to="body"><VideoPreviewModal :open="Boolean(preview)" :src="preview ? localMediaUrl(preview.path) : null" :title="preview?.title" @close="preview = null" /></Teleport>
</template>

<style scoped>
.sl__group { width: auto; max-width: 220px; }
.sl__two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 480px), 1fr)); gap: 14px; }
.sl__sec { display: flex; flex-direction: column; gap: 8px; padding: 10px 16px 14px; }
.sl__sec h2 { display: flex; align-items: center; gap: 8px; min-width: 0; margin: 0; font-size: 15px; font-weight: 600; line-height: 24px; color: var(--km-text); }
/* 名字后面跟类型，进度靠右 */
.sl :deep(.vr__top strong) { flex: 0 1 auto; }
/* 行里、卡片上的「…」不带边框 */
.sl :deep(.km-icon-btn) { border-color: transparent; color: var(--km-muted); }
.sl__line { font-size: 12px; line-height: 18px; color: var(--km-muted); }
.sl__step { flex: none; margin-left: auto; font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; color: var(--km-info); }
.sl__step.is-wait { color: var(--km-muted); }
.sl__steps { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; margin: 0; padding: 0; list-style: none; }
.sl__steps li { height: 4px; border-radius: var(--km-radius-pill); background: var(--km-border); }
.sl__steps li.is-done { background: var(--km-info); }
.sl__steps li.is-now { background: color-mix(in srgb, var(--km-info) 45%, var(--km-border)); }
.sl__made { container-type: inline-size; }
.sl__grid { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 16px; padding-top: 6px; }
/* 最左一列的菜单往右开 */
.sl__grid > :nth-child(8n + 1) :deep(.vg-menu) { right: auto; left: 0; }
@container (max-width: 963px) {
  .sl__grid { grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 16px 12px; }
  .sl__grid > :nth-child(8n + 1) :deep(.vg-menu) { right: 0; left: auto; }
  .sl__grid > :nth-child(6n + 1) :deep(.vg-menu) { right: auto; left: 0; }
}
.sl__item { min-width: 0; }
.sl__media { position: relative; display: grid; place-items: center; width: 100%; aspect-ratio: 9 / 16; padding: 0; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-raised); color: var(--km-muted); cursor: pointer; }
.sl__media img { width: 100%; height: 100%; object-fit: cover; }
.sl__play { position: absolute; right: 8px; bottom: 8px; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; background: color-mix(in srgb, var(--km-canvas) 72%, transparent); color: var(--km-text); transition: background var(--km-fast) var(--km-ease); }
.sl__media:hover .sl__play, .sl__media:focus-visible .sl__play { background: var(--km-panel); }
.sl__title { display: flex; align-items: center; gap: 4px; height: 28px; margin-top: 4px; }
.sl__title strong { flex: 1; min-width: 0; font-size: 13px; font-weight: 600; color: var(--km-text); }
.sl__title :deep(.km-icon-btn) { width: 26px; height: 26px; }
.sl__item small { display: block; font-size: 12px; line-height: 18px; color: var(--km-muted); }
.sl__outcome { display: flex; min-height: 27px; padding-top: 5px; }
.sl__more { align-self: center; margin-top: 6px; }
.sl__fold { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 0; border: 0; background: none; color: var(--km-muted); cursor: pointer; }
.sl__fold:hover { color: var(--km-text); }
.sl__fold svg { transition: transform var(--km-fast) var(--km-ease); }
.sl__fold svg.is-up { transform: rotate(180deg); }
.sl__why { display: block; width: 100%; min-width: 0; padding: 0; overflow: hidden; border: 0; background: none; font: inherit; font-size: 12px; line-height: 18px; text-align: left; text-overflow: ellipsis; white-space: nowrap; color: var(--km-body); cursor: pointer; }
.sl__why:hover { text-decoration: underline; }
.sl__why.is-open { overflow-wrap: anywhere; white-space: normal; }
.sl__empty { min-height: 320px; }
</style>
