<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
import { ut } from '@/lib/uiText'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  AlertTriangle,
  Ban,
  Bot,
  EyeOff,
  Camera,
  Film,
  FolderInput,
  Layers,
  Loader,
  RefreshCw,
  ScanSearch,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-vue-next'
import ProductPickField from '../components/ProductPickField.vue'
import ProductSelectDialog from '../components/ProductSelectDialog.vue'
import ChPager from './creator-hub/ChPager.vue'
import {
  CLIP_ROLES,
  effectiveClipRole,
  type ClipOrigin,
  type ClipRole,
  type MixPoolOverview,
  type MixPoolProgress,
  type PoolClip,
  type PoolSource,
} from '../../../../shared/mixPool'

type Product = { id: string; name: string; coverImagePath?: string; imageUrl?: string }
type Overview = MixPoolOverview & { running: boolean }
type RoleFilter = 'all' | 'untagged' | ClipRole
type OriginFilter = 'all' | 'real' | 'ai' | 'livePhoto'
type SortKey = 'hook' | 'quality' | 'time'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()

const products = ref<Product[]>([])
/** '' = 全部商品（默认） */
const productId = ref('')
const overview = ref<Overview | null>(null)
const progress = ref<MixPoolProgress | null>(null)
const busy = ref(false)
const notice = ref<{ tone: 'accent' | 'danger'; text: string } | null>(null)
const roleFilter = ref<RoleFilter>('all')
const originFilter = ref<OriginFilter>('all')
const sortKey = ref<SortKey>('hook')
const showDisabled = ref(false)
const previewClip = ref<PoolClip | null>(null)
const previewVideo = ref<HTMLVideoElement | null>(null)

const running = computed(() => Boolean(overview.value?.running) || (progress.value != null && progress.value.phase !== 'done'))
const stats = computed(() => overview.value?.stats)
const sources = computed<PoolSource[]>(() => overview.value?.sources ?? [])
const sourceById = computed(() => new Map(sources.value.map((s) => [s.id, s])))
const pendingCount = computed(
  () => sources.value.filter((s) => s.status === 'pending').length + (overview.value?.clips.filter((c) => c.tagStatus === 'untagged').length ?? 0),
)

/** 图生视频的片段：来源视频被标了「不像原款」就和停用一样，不进混剪 */
const clipSource = (clip: PoolClip) => sourceById.value.get(clip.sourceId)
const isLivePhotoClip = (clip: PoolClip) => clipSource(clip)?.kind === 'live_photo'
/** 只有图生视频的款用「首饰爆款剪法」，不需要钩子、口播类镜头，不提示镜头缺口 */
const onlyLivePhoto = computed(() => sources.value.length > 0 && sources.value.every((s) => s.kind === 'live_photo'))
const isOff = (clip: PoolClip) => Boolean(clip.disabled || clipSource(clip)?.mismatch)

const roleCounts = computed(() => {
  const m = new Map<RoleFilter, number>()
  const clips = (overview.value?.clips ?? []).filter((c) => !isOff(c))
  m.set('all', clips.length)
  m.set('untagged', clips.filter((c) => !effectiveClipRole(c)).length)
  for (const r of stats.value?.byRole ?? []) m.set(r.role, r.count)
  return m
})

const visibleClips = computed(() => {
  let list = (overview.value?.clips ?? []).slice()
  if (!showDisabled.value) list = list.filter((c) => !isOff(c))
  if (originFilter.value === 'livePhoto') list = list.filter(isLivePhotoClip)
  else if (originFilter.value !== 'all') list = list.filter((c) => c.origin === originFilter.value)
  if (roleFilter.value === 'untagged') list = list.filter((c) => !effectiveClipRole(c))
  else if (roleFilter.value !== 'all') list = list.filter((c) => effectiveClipRole(c) === roleFilter.value)
  if (sortKey.value === 'hook') list.sort((a, b) => (b.tags?.hookScore ?? -1) - (a.tags?.hookScore ?? -1))
  else if (sortKey.value === 'quality') list.sort((a, b) => (b.tags?.quality ?? -1) - (a.tags?.quality ?? -1))
  return list
})

const clipPage = ref(1)
const clipPageSize = ref(48)
const pagedClips = computed(() => visibleClips.value.slice((clipPage.value - 1) * clipPageSize.value, clipPage.value * clipPageSize.value))
const sourcePage = ref(1)
const sourcePageSize = ref(20)
const pagedSources = computed(() => sources.value.slice((sourcePage.value - 1) * sourcePageSize.value, sourcePage.value * sourcePageSize.value))
watch([roleFilter, originFilter, sortKey, showDisabled, productId], () => (clipPage.value = 1))
watch(productId, () => (sourcePage.value = 1))

const clipCounts = computed(() => overview.value?.productClipCounts ?? {})
/** 有镜头的商品排前面 */
const sortedProducts = computed(() => products.value.slice().sort((a, b) => (clipCounts.value[b.id] ?? 0) - (clipCounts.value[a.id] ?? 0)))
const productNames = computed(() => new Map(products.value.map((p) => [p.id, p.name])))
const productNote = (p: { id: string }) => (clipCounts.value[p.id] ? ut('k_309e49080cde', [clipCounts.value[p.id]!]) : ut('k_58f1f4d506b4'))
const productName = (id: string) => productNames.value.get(id) ?? ut('k_14a393b94e99')

/** 同步、导入要落到某个商品上：看全部商品时先选一个再做 */
const pendingAction = ref<(() => Promise<void>) | null>(null)
function withProduct(action: () => Promise<void>) {
  if (productId.value) void action()
  else pendingAction.value = action
}
async function onActionProduct(id: string) {
  const action = pendingAction.value
  pendingAction.value = null
  if (!id || !action) return
  productId.value = id
  await nextTick()
  await action()
}

const progressPercent = computed(() => {
  const p = progress.value
  if (!p || !p.total) return 0
  return Math.round((p.done / p.total) * 100)
})

function fileUrl(filePath: string) {
  return `vg://file?path=${encodeURIComponent(filePath)}`
}
function roleLabel(role: ClipRole | null | undefined) {
  return role ? t(`production.pool.roles.${role}`) : t('production.pool.clip.untagged')
}
function originLabel(origin: ClipOrigin) {
  return t(`production.pool.origin.${origin}`)
}
function scoreTone(n: number | undefined) {
  if (n == null) return 'gray'
  return n >= 70 ? 'green' : n >= 45 ? 'amber' : 'red'
}
function secs(n: number | undefined) {
  return `${(Number(n) || 0).toFixed(1)}s`
}
function flash(text: string, tone: 'accent' | 'danger' = 'accent') {
  notice.value = { tone, text }
}

async function loadOverview() {
  const id = productId.value
  const next = await window.api.mixPool.overview(id)
  if (id !== productId.value) return
  // 网页版连着旧版电脑端：还不支持看全部，退回第一个商品
  if (!id && !next.productClipCounts && products.value[0]) {
    productId.value = products.value[0].id
    return
  }
  overview.value = next
}

async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
  busy.value = true
  notice.value = null
  try {
    return await fn()
  } catch (e: any) {
    flash(String(e?.message ?? e), 'danger')
    return undefined
  } finally {
    busy.value = false
  }
}

async function syncLinked() {
  const res = await run(() => window.api.mixPool.syncLinked(productId.value))
  if (!res) return
  if (res.added) flash(t('production.pool.toast.synced', { count: res.added }))
  // Nothing linked anywhere: say where we looked, so it's clear the product simply has no videos yet.
  else if (!res.found) flash(t('production.pool.toast.noneLinked'), 'danger')
  else flash(t('production.pool.toast.nothingNew'))
  await loadOverview()
  if (res.added) await startProcess()
}

async function importFiles(origin: ClipOrigin) {
  const res = await run(() => window.api.mixPool.importFiles({ productId: productId.value, origin }))
  if (!res) return
  if (res.added) flash(t('production.pool.toast.imported', { count: res.added }))
  await loadOverview()
  if (res.added) await startProcess()
}

async function startProcess() {
  progress.value = { productId: productId.value, phase: 'split', done: 0, total: 0 }
  await run(() => window.api.mixPool.process(productId.value))
}

async function retag(clipIds?: string[]) {
  const target = productId.value || overview.value?.clips.find((c) => c.id === clipIds?.[0])?.productId || ''
  if (!target) return
  progress.value = { productId: target, phase: 'tag', done: 0, total: 0 }
  await run(() => window.api.mixPool.retag({ productId: target, clipIds }))
}

function patchLocal(clip: PoolClip | null) {
  if (!clip || !overview.value) return
  const idx = overview.value.clips.findIndex((c) => c.id === clip.id)
  if (idx >= 0) overview.value.clips.splice(idx, 1, clip)
}

async function setRole(clip: PoolClip, value: string) {
  const roleOverride = value === '' ? null : (value as ClipRole)
  const next = await run(() => window.api.mixPool.updateClip({ id: clip.id, roleOverride }))
  patchLocal(next ?? null)
  await loadOverview()
}

/** 「不像原款」记在图生视频上，两边同步；这条视频切出的镜头一起停用或恢复 */
async function toggleLivePhotoMismatch(clip: PoolClip) {
  const src = clipSource(clip)
  if (!src?.ref) return
  await run(() => window.api.mixPool.setLivePhotoMismatch({ itemId: src.ref!, mismatch: !src.mismatch }))
  await loadOverview()
}

async function toggleDisabled(clip: PoolClip) {
  const next = await run(() => window.api.mixPool.updateClip({ id: clip.id, disabled: !clip.disabled }))
  patchLocal(next ?? null)
  await loadOverview()
}

async function setSourceOrigin(source: PoolSource, origin: ClipOrigin) {
  await run(() => window.api.mixPool.setSourceOrigin({ sourceId: source.id, origin }))
  await loadOverview()
}

async function resplit(source: PoolSource) {
  progress.value = { productId: source.productId, phase: 'split', done: 0, total: 0 }
  await run(() => window.api.mixPool.resplitSource({ productId: source.productId, sourceId: source.id }))
  await loadOverview()
}

async function removeSource(source: PoolSource) {
  if (!(await askConfirm(t('production.pool.sources.removeConfirm', { name: source.fileName }), { danger: true }))) return
  await run(() => window.api.mixPool.removeSource(source.id))
  await loadOverview()
}

function openPreview(clip: PoolClip) {
  previewClip.value = clip
}
function onPreviewLoaded() {
  const v = previewVideo.value
  const c = previewClip.value
  if (!v || !c) return
  v.currentTime = c.startSec
  void v.play().catch(() => undefined)
}
function onPreviewTime() {
  const v = previewVideo.value
  const c = previewClip.value
  if (v && c && v.currentTime >= c.endSec) v.currentTime = c.startSec
}

let offProgress: (() => void) | null = null
let reloadTimer: ReturnType<typeof setTimeout> | null = null

function scheduleReload() {
  if (reloadTimer) return
  reloadTimer = setTimeout(() => {
    reloadTimer = null
    void loadOverview()
  }, 600)
}

watch(productId, async (id) => {
  progress.value = null
  roleFilter.value = 'all'
  if (String(route.query.productId || '') !== id) void router.replace({ query: { ...route.query, productId: id || undefined } })
  await loadOverview()
})

onMounted(async () => {
  offProgress = window.api.mixPool.onProgress((p) => {
    if (productId.value && p.productId !== productId.value) return
    progress.value = p.phase === 'done' ? null : p
    scheduleReload()
  })
  products.value = ((await window.api.products.list()) as Product[]) ?? []
  const wanted = String(route.query.productId || '')
  // 默认看全部商品；从混剪工作台带着商品进来就只看那个商品
  const start = products.value.find((p) => p.id === wanted)?.id ?? ''
  if (start) productId.value = start
  else await loadOverview()
})

onBeforeUnmount(() => {
  offProgress?.()
  if (reloadTimer) clearTimeout(reloadTimer)
})
</script>

<template>
  <div class="vg-scope vg-page pool">
    <header class="vg-page-head">
      <span class="vg-page-head__icon"><Film :size="20" /></span>
      <div class="vg-page-head__text">
        <h1>{{ t('production.pool.title') }}</h1>
        <p>{{ t('production.pool.desc') }}</p>
      </div>
      <div class="vg-page-head__actions">
        <ProductPickField v-model="productId" class="pool__product" data-testid="pool-product-pick" :products="sortedProducts" :all-label="ut('k_4b2301945ea3')" :note="productNote" :aria-label="t('production.pool.product')" />
      </div>
    </header>

    <section class="vg-card pool__actions">
      <div class="vg-toolbar">
        <button class="vg-btn" type="button" :disabled="!products.length || busy || running" data-testid="pool-sync" @click="withProduct(syncLinked)">
          <RefreshCw :size="15" /> {{ t('production.pool.sync') }}
        </button>
        <button class="vg-btn" type="button" :disabled="!products.length || busy" @click="withProduct(() => importFiles('real'))">
          <Camera :size="15" /> {{ t('production.pool.importReal') }}
        </button>
        <button class="vg-btn" type="button" :disabled="!products.length || busy" @click="withProduct(() => importFiles('ai'))">
          <Bot :size="15" /> {{ t('production.pool.importAi') }}
        </button>
        <span class="vg-toolbar__spacer" />
        <button v-if="productId" class="vg-btn vg-btn--ghost" type="button" :disabled="!stats?.clipCount || busy || running" @click="retag()">
          <ScanSearch :size="15" /> {{ t('production.pool.retagAll') }}
        </button>
        <button class="vg-btn vg-btn--primary" type="button" :disabled="busy || running || !pendingCount" @click="startProcess">
          <Loader v-if="running" :size="15" class="vg-spin" /><Sparkles v-else :size="15" />
          {{ running ? t('production.pool.processing') : t('production.pool.process', { count: pendingCount }) }}
        </button>
      </div>
      <p class="vg-muted pool__hint">{{ t('production.pool.hint') }}</p>
      <div v-if="progress && progress.phase !== 'done'" class="pool__progress">
        <div class="vg-row">
          <span>{{ t(`production.pool.progress.${progress.phase}`, { done: progress.done, total: progress.total }) }}</span>
          <span v-if="progress.message" class="vg-muted vg-ellipsis">{{ progress.message }}</span>
        </div>
        <div class="vg-progress"><div class="vg-progress__bar"><div class="vg-progress__fill" :style="{ width: `${progressPercent}%` }" /></div></div>
      </div>
      <div v-if="notice" class="vg-notice" :class="`vg-notice--${notice.tone}`">{{ notice.text }}</div>
    </section>

    <section class="vg-stats">
      <div class="vg-stat">
        <span class="vg-stat__icon"><Film :size="17" /></span>
        <span class="vg-stat__body"><span class="vg-stat__label">{{ t('production.pool.stats.clips') }}</span><span class="vg-stat__value">{{ stats?.clipCount ?? 0 }}</span></span>
      </div>
      <div class="vg-stat">
        <span class="vg-stat__icon vg-stat__icon--blue"><ScanSearch :size="17" /></span>
        <span class="vg-stat__body"><span class="vg-stat__label">{{ t('production.pool.stats.tagged') }}</span><span class="vg-stat__value">{{ stats?.taggedCount ?? 0 }}</span></span>
      </div>
      <div class="vg-stat">
        <span class="vg-stat__icon vg-stat__icon--amber"><Camera :size="17" /></span>
        <span class="vg-stat__body"><span class="vg-stat__label">{{ t('production.pool.stats.realVsAi') }}</span><span class="vg-stat__value">{{ stats?.realCount ?? 0 }} / {{ stats?.aiCount ?? 0 }}</span></span>
      </div>
      <div class="vg-stat">
        <span class="vg-stat__icon vg-stat__icon--violet"><Layers :size="17" /></span>
        <span class="vg-stat__body"><span class="vg-stat__label">{{ t('production.pool.stats.sources') }}</span><span class="vg-stat__value">{{ stats?.sourceCount ?? 0 }}</span></span>
      </div>
    </section>

    <div v-if="stats?.mismatchCount" class="vg-notice vg-notice--danger pool__gap">
      <AlertTriangle :size="16" />
      <span>{{ t('production.pool.mismatch.notice', { count: stats.mismatchCount }) }}</span>
    </div>

    <div v-if="stats?.missingRoles?.length && !onlyLivePhoto" class="vg-notice vg-notice--warning pool__gap">
      <AlertTriangle :size="16" />
      <span>
        <strong>{{ t('production.pool.missing.title') }}</strong>
        {{ stats.missingRoles.map((r) => roleLabel(r)).join('、') }} — {{ t('production.pool.missing.desc') }}
      </span>
    </div>

    <section class="vg-card">
      <div class="vg-card__head">
        <span class="vg-card__title"><Film :size="16" /> {{ t('production.pool.clipsTitle') }}</span>
        <div class="vg-row">
          <div class="vg-seg vg-seg--sm">
            <button
              v-for="o in ((stats?.livePhoto ? ['all', 'real', 'ai', 'livePhoto'] : ['all', 'real', 'ai']) as OriginFilter[])"
              :key="o"
              class="vg-seg__btn"
              :class="{ 'is-active': originFilter === o }"
              type="button"
              @click="originFilter = o"
            >
              {{ o === 'all' ? t('production.pool.filters.all') : o === 'livePhoto' ? ut('k_7a36e3422a72') : originLabel(o) }}
            </button>
          </div>
          <select v-model="sortKey" class="vg-select vg-select--sm" :aria-label="t('production.pool.sort.label')">
            <option value="hook">{{ t('production.pool.sort.hook') }}</option>
            <option value="quality">{{ t('production.pool.sort.quality') }}</option>
            <option value="time">{{ t('production.pool.sort.time') }}</option>
          </select>
          <label class="vg-row pool__check"><input v-model="showDisabled" type="checkbox" /> {{ t('production.pool.showDisabled') }}</label>
        </div>
      </div>

      <div class="vg-seg vg-seg--sm pool__roles">
        <button class="vg-seg__btn" :class="{ 'is-active': roleFilter === 'all' }" type="button" @click="roleFilter = 'all'">
          {{ t('production.pool.filters.all') }} <span class="vg-count">{{ roleCounts.get('all') ?? 0 }}</span>
        </button>
        <button
          v-for="r in CLIP_ROLES"
          :key="r"
          class="vg-seg__btn"
          :class="{ 'is-active': roleFilter === r, 'is-missing': !onlyLivePhoto && stats?.missingRoles.includes(r) }"
          type="button"
          @click="roleFilter = r"
        >
          {{ roleLabel(r) }} <span class="vg-count">{{ roleCounts.get(r) ?? 0 }}</span>
        </button>
        <button v-if="roleCounts.get('untagged')" class="vg-seg__btn" :class="{ 'is-active': roleFilter === 'untagged' }" type="button" @click="roleFilter = 'untagged'">
          {{ t('production.pool.clip.untagged') }} <span class="vg-count">{{ roleCounts.get('untagged') }}</span>
        </button>
      </div>

      <div v-if="visibleClips.length" class="pool__grid">
        <article v-for="clip in pagedClips" :key="clip.id" class="pool-clip" :class="{ 'is-disabled': isOff(clip) }">
          <button class="vg-media pool-clip__media" type="button" :title="t('production.pool.preview')" @click="openPreview(clip)">
            <img :src="fileUrl(clip.thumbnailPath)" alt="" loading="lazy" />
            <span class="vg-media__badge vg-row pool-clip__badges">
              <span class="vg-pill vg-pill--solid" :class="clip.origin === 'ai' ? 'vg-pill--solid-blue' : clip.origin === 'real' ? '' : 'vg-pill--solid-amber'">
                {{ originLabel(clip.origin) }}
              </span>
            </span>
            <span class="pool-clip__dur vg-num">{{ secs(clip.durationSec) }}</span>
            <span v-if="isLivePhotoClip(clip) && clipSource(clip)?.refImagePath" class="pool-clip__orig" :title="ut('k_cd0f3ad8ddd8')">
              <img :src="fileUrl(clipSource(clip)!.refImagePath!)" alt="" loading="lazy" />
              <b>{{ ut('k_cd0f3ad8ddd8') }}</b>
            </span>
          </button>
          <div class="pool-clip__body">
            <button v-if="!productId" class="pool-clip__product" type="button" :title="`${productName(clip.productId)} · ${ut('k_8ce72220c650')}`" :disabled="!productNames.has(clip.productId)" @click="productId = clip.productId">{{ productName(clip.productId) }}</button>
            <div class="vg-row pool-clip__head">
              <span class="vg-pill vg-pill--accent">{{ roleLabel(effectiveClipRole(clip)) }}</span>
              <span v-if="clip.tags?.matchesProduct === false" class="vg-pill vg-pill--solid vg-pill--solid-red" :title="t('production.pool.mismatch.hint')">
                {{ t('production.pool.mismatch.badge') }}
              </span>
              <span v-if="clipSource(clip)?.mismatch" class="vg-pill" :title="clipSource(clip)?.mismatchReason ? ut('k_bf03e3fc2fea', [clipSource(clip)!.mismatchReason!]) : ut('k_04e039c6a80c')">{{ ut('k_37179ca8bb87') }}</span>
              <span v-if="clip.roleOverride" class="vg-muted pool-clip__tiny">{{ t('production.pool.clip.manual') }}</span>
              <span v-else-if="clip.tagProvider === 'heuristic'" class="vg-muted pool-clip__tiny">{{ t('production.pool.clip.heuristic') }}</span>
            </div>
            <div v-if="clip.tags" class="vg-row pool-clip__scores">
              <span class="vg-pill vg-pill--dot" :class="`vg-pill--${scoreTone(clip.tags.hookScore)}`">{{ t('production.pool.clip.hook') }} {{ clip.tags.hookScore }}</span>
              <span class="vg-pill vg-pill--dot" :class="`vg-pill--${scoreTone(clip.tags.quality)}`">{{ t('production.pool.clip.quality') }} {{ clip.tags.quality }}</span>
            </div>
            <p v-if="clip.tags?.description" class="pool-clip__desc">{{ clip.tags.description }}</p>
            <p v-if="clip.tags?.issues?.length" class="pool-clip__issues">{{ clip.tags.issues.join(' · ') }}</p>
            <p v-if="clip.tagStatus === 'failed'" class="pool-clip__issues" :title="clip.tagError">{{ t('production.pool.clip.failed') }}</p>
            <button
              v-if="isLivePhotoClip(clip) && clipSource(clip)?.ref"
              class="vg-btn vg-btn--xs"
              :class="clipSource(clip)?.mismatch ? '' : 'vg-btn--ghost'"
              type="button"
              :title="ut('k_04e039c6a80c')"
              :data-testid="`pool-mismatch-${clip.id}`"
              :disabled="busy"
              @click="toggleLivePhotoMismatch(clip)"
            >
              <Undo2 v-if="clipSource(clip)?.mismatch" :size="13" /><EyeOff v-else :size="13" />{{ clipSource(clip)?.mismatch ? ut('k_79748ca1c6e5') : ut('k_37179ca8bb87') }}
            </button>
            <div class="vg-row pool-clip__foot">
              <select
                class="vg-select vg-select--sm"
                :value="clip.roleOverride ?? ''"
                :aria-label="t('production.pool.clip.override')"
                @change="setRole(clip, ($event.target as HTMLSelectElement).value)"
              >
                <option value="">{{ t('production.pool.clip.auto') }}</option>
                <option v-for="r in CLIP_ROLES" :key="r" :value="r">{{ roleLabel(r) }}</option>
              </select>
              <button class="vg-icon-btn vg-icon-btn--sm" type="button" :title="t('production.pool.clip.retag')" :disabled="running" @click="retag([clip.id])">
                <ScanSearch :size="14" />
              </button>
              <button
                class="vg-icon-btn vg-icon-btn--sm"
                type="button"
                :title="clip.disabled ? t('production.pool.clip.enable') : t('production.pool.clip.disable')"
                @click="toggleDisabled(clip)"
              >
                <Undo2 v-if="clip.disabled" :size="14" /><Ban v-else :size="14" />
              </button>
            </div>
          </div>
        </article>
      </div>
      <ChPager v-if="visibleClips.length > 24" v-model:page="clipPage" v-model:page-size="clipPageSize" class="pool__pager" :total="visibleClips.length" :page-sizes="[24, 48, 96]" />
      <div v-if="!visibleClips.length" class="vg-empty">
        <span class="vg-empty__icon"><Film :size="24" /></span>
        <p>{{ overview?.clips.length ? t('production.pool.emptyFiltered') : t('production.pool.empty') }}</p>
      </div>
    </section>

    <section class="vg-card">
      <div class="vg-card__head">
        <span class="vg-card__title"><FolderInput :size="16" /> {{ t('production.pool.sources.title') }}</span>
      </div>
      <div v-if="sources.length" class="vg-table-wrap">
        <table class="vg-table vg-table--compact">
          <thead>
            <tr>
              <th>{{ t('production.pool.sources.file') }}</th>
              <th v-if="!productId">{{ t('production.create.product') }}</th>
              <th>{{ t('production.pool.sources.kind') }}</th>
              <th>{{ t('production.pool.sources.origin') }}</th>
              <th>{{ t('production.pool.sources.status') }}</th>
              <th>{{ t('production.pool.sources.clips') }}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in pagedSources" :key="s.id">
              <td class="pool__file" :title="s.filePath">
                <span class="vg-ellipsis">{{ s.fileName }}</span>
                <small v-if="s.durationSec" class="vg-muted vg-num">{{ secs(s.durationSec) }}</small>
              </td>
              <td v-if="!productId" class="pool__file" :title="productName(s.productId)"><span class="vg-ellipsis">{{ productName(s.productId) }}</span></td>
              <td>{{ t(`production.pool.sourceKind.${s.kind}`) }}<small v-if="s.kind === 'product_asset' && s.ref" class="vg-muted"> · {{ s.ref }}</small></td>
              <td>
                <select class="vg-select vg-select--sm" :value="s.origin" @change="setSourceOrigin(s, ($event.target as HTMLSelectElement).value as ClipOrigin)">
                  <option value="real">{{ originLabel('real') }}</option>
                  <option value="ai">{{ originLabel('ai') }}</option>
                  <option value="unknown">{{ originLabel('unknown') }}</option>
                </select>
              </td>
              <td>
                <span
                  class="vg-pill vg-pill--dot"
                  :class="s.status === 'ready' ? 'vg-pill--green' : s.status === 'failed' ? 'vg-pill--red' : s.status === 'splitting' ? 'vg-pill--blue' : 'vg-pill--amber'"
                  :title="s.error"
                >
                  {{ t(`production.pool.sourceStatus.${s.status}`) }}
                </span>
              </td>
              <td class="vg-num">{{ s.clipCount }}</td>
              <td>
                <div class="vg-row pool__row-actions">
                  <button class="vg-icon-btn vg-icon-btn--sm" type="button" :title="t('production.pool.sources.resplit')" :disabled="running" @click="resplit(s)">
                    <RefreshCw :size="14" />
                  </button>
                  <button class="vg-icon-btn vg-icon-btn--sm vg-icon-btn--danger" type="button" :title="t('production.pool.sources.remove')" @click="removeSource(s)">
                    <Trash2 :size="14" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <ChPager v-if="sources.length > 20" v-model:page="sourcePage" v-model:page-size="sourcePageSize" class="pool__pager" :total="sources.length" />
      <div v-if="!sources.length" class="vg-empty">
        <span class="vg-empty__icon"><FolderInput :size="24" /></span>
        <p>{{ t('production.pool.sources.empty') }}</p>
      </div>
    </section>

    <ProductSelectDialog :open="Boolean(pendingAction)" :products="sortedProducts" :note="productNote" @close="pendingAction = null" @select="onActionProduct" />

    <div v-if="previewClip" class="vg-backdrop" @click.self="previewClip = null">
      <div class="vg-dialog pool__dialog" :class="{ 'pool__dialog--cmp': isLivePhotoClip(previewClip) && clipSource(previewClip)?.refImagePath }" role="dialog" aria-modal="true">
        <div class="vg-dialog__head">
          <span class="vg-dialog__title">{{ roleLabel(effectiveClipRole(previewClip)) }} · {{ secs(previewClip.startSec) }}–{{ secs(previewClip.endSec) }}</span>
          <button class="vg-icon-btn" type="button" :aria-label="t('production.pool.close')" @click="previewClip = null"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <template v-if="isLivePhotoClip(previewClip) && clipSource(previewClip)?.refImagePath">
            <p class="pool__cmp-title"><ScanSearch :size="15" />{{ ut('k_5097abe789c6') }} <small class="vg-muted">{{ ut('k_172ee5e2c47b') }}</small></p>
            <div class="pool__cmp">
              <figure><img :src="fileUrl(clipSource(previewClip)!.refImagePath!)" alt="" /><figcaption>{{ ut('k_cd0f3ad8ddd8') }}</figcaption></figure>
              <figure>
                <video
                  ref="previewVideo"
                  :src="fileUrl(previewClip.filePath)"
                  muted
                  playsinline
                  controls
                  @loadedmetadata="onPreviewLoaded"
                  @timeupdate="onPreviewTime"
                />
                <figcaption>{{ ut('k_fa4e33b69853') }}</figcaption>
              </figure>
            </div>
            <div class="vg-row pool__cmp-actions">
              <span v-if="clipSource(previewClip)?.mismatchReason" class="pool__cmp-reason" data-testid="pool-mismatch-reason">
                <ScanSearch :size="13" />{{ ut('k_bf03e3fc2fea', [clipSource(previewClip)!.mismatchReason!]) }}
              </span>
              <span class="vg-toolbar__spacer" />
              <button class="vg-btn vg-btn--sm vg-btn--ghost" type="button" @click="previewClip = null">{{ t('production.pool.close') }}</button>
              <button class="vg-btn vg-btn--sm" :class="clipSource(previewClip)?.mismatch ? '' : 'vg-btn--primary'" type="button" :disabled="busy" @click="toggleLivePhotoMismatch(previewClip)">
                <Undo2 v-if="clipSource(previewClip)?.mismatch" :size="13" /><EyeOff v-else :size="13" />{{ clipSource(previewClip)?.mismatch ? ut('k_946e6ca6c16f') : ut('k_9f52c7c8b3a9') }}
              </button>
            </div>
          </template>
          <video
            v-else
            ref="previewVideo"
            class="pool__video"
            :src="fileUrl(previewClip.filePath)"
            muted
            playsinline
            controls
            @loadedmetadata="onPreviewLoaded"
            @timeupdate="onPreviewTime"
          />
          <p v-if="previewClip.tags?.description">{{ previewClip.tags.description }}</p>
          <p class="vg-muted pool-clip__tiny">{{ sourceById.get(previewClip.sourceId)?.fileName }}</p>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pool { width: min(1408px, 100%); margin: 0 auto; }
.pool__product { width: min(320px, 100%); }
.pool__pager { margin-top: 12px; }
.pool-clip__product { padding: 0; border: 0; background: none; color: var(--km-muted); font-size: 12px; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.pool-clip__product:hover:not(:disabled) { color: var(--km-brand-text); }
.pool__actions { display: flex; flex-direction: column; gap: 10px; }
.pool__hint { font-size: 12px; margin: 0; }
.pool__progress { display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
.pool__gap { display: flex; align-items: center; gap: 8px; }
.pool__roles { margin-bottom: 12px; }
.pool__roles .vg-seg__btn.is-missing:not(.is-active) { border-color: color-mix(in srgb, var(--vg-amber) 50%, transparent); color: var(--vg-amber); }
.pool__check { font-size: 12px; color: var(--theme-text-muted); gap: 6px; cursor: pointer; }
.pool__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 12px; }
.pool__file { max-width: 280px; }
.pool__file .vg-ellipsis { display: block; }
.pool__row-actions { justify-content: flex-end; flex-wrap: nowrap; }
.pool__dialog { width: min(440px, calc(100vw - 32px)); }
.pool__dialog--cmp { width: min(760px, calc(100vw - 32px)); }
.pool__cmp-title { display: flex; align-items: center; gap: 6px; margin: 0 0 10px; font-weight: 600; }
.pool__cmp-title small { font-weight: 400; font-size: 12px; }
.pool__cmp { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.pool__cmp figure { margin: 0; position: relative; }
.pool__cmp img, .pool__cmp video { width: 100%; height: 56vh; object-fit: contain; border-radius: var(--km-radius-md); background: #000; display: block; }
.pool__cmp figcaption { position: absolute; left: 8px; top: 8px; padding: 1px 7px; border-radius: var(--km-radius-sm); background: rgb(0 0 0 / .6); color: #fff; font-size: 12px; }
.pool__cmp-actions { margin-top: 12px; gap: 8px; }
.pool__cmp-reason { display: inline-flex; align-items: center; gap: 6px; font-size: var(--km-font-12, 12px); color: var(--km-warning); }
.pool__video { width: 100%; max-height: 62vh; border-radius: var(--vg-radius-sm); background: #000; display: block; margin-bottom: 10px; }

.pool-clip { display: flex; flex-direction: column; border: 1px solid var(--theme-border); border-radius: var(--vg-radius); background: var(--theme-panel); overflow: hidden; min-width: 0; }
.pool-clip.is-disabled { opacity: 0.45; }
.pool-clip__media { --vg-media-ratio: 9 / 16; border: 0; border-radius: 0; padding: 0; cursor: pointer; }
.pool-clip__badges { gap: 4px; }
.pool-clip__orig { position: absolute; left: 6px; bottom: 6px; width: 34%; aspect-ratio: 9 / 16; border-radius: var(--km-radius-sm); overflow: hidden; border: 1.5px solid rgb(255 255 255 / .85); box-shadow: var(--km-shadow); }
.pool-clip__orig img { width: 100%; height: 100%; object-fit: cover; display: block; }
.pool-clip__orig b { position: absolute; left: 0; right: 0; top: 0; font-size: 10px; text-align: center; background: rgb(0 0 0 / .6); color: #fff; }
.pool-clip__dur { position: absolute; right: 6px; bottom: 6px; padding: 1px 6px; border-radius: 6px; font-size: 12px; background: rgb(0 0 0 / 0.62); color: #fff; }
.pool-clip__body { display: flex; flex-direction: column; gap: 6px; padding: 8px; flex: 1; }
.pool-clip__head { gap: 6px; }
.pool-clip__scores { gap: 4px; }
.pool-clip__scores .vg-pill { font-size: 12px; }
.pool-clip__tiny { font-size: 12px; }
.pool-clip__desc { margin: 0; font-size: 12px; line-height: 1.45; color: var(--theme-text-secondary); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.pool-clip__issues { margin: 0; font-size: 12px; color: var(--vg-amber); }
.pool-clip__foot { margin-top: auto; gap: 4px; flex-wrap: nowrap; }
.pool-clip__foot .vg-select { flex: 1; min-width: 0; }
</style>
