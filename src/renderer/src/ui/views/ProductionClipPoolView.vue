<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
import { ut } from '@/lib/uiText'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, Ban, Bot, Camera, Check, Eye, EyeOff, Film, FolderInput, Loader, RefreshCw, ScanSearch, Sparkles, Trash2, Undo2, X } from 'lucide-vue-next'
import ProductPickField from '../components/ProductPickField.vue'
import ProductSelectDialog from '../components/ProductSelectDialog.vue'
import KmMenu from '../components/km/KmMenu.vue'
import KmPageHead from '../components/km/KmPageHead.vue'
import KmPager from '../components/km/KmPager.vue'
import KmTabs from '../components/km/KmTabs.vue'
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
import { vNeed } from '@/lib/teamNeed'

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
const previewId = ref('')
/** 按编号取最新的一份：在窗口里改了作用、停用后马上跟着变 */
const previewClip = computed(() => overview.value?.clips.find((c) => c.id === previewId.value) ?? null)
const tab = ref<'clips' | 'sources'>('clips')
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

/** 常用的作用直接放在筛选行，其余收进「更多作用」 */
const MAIN_ROLES: ClipRole[] = ['hook', 'wear', 'detail', 'demo', 'unboxing', 'comparison']
const moreRoles = computed<RoleFilter[]>(() => [...CLIP_ROLES.filter((r) => !MAIN_ROLES.includes(r)), ...(roleCounts.value.get('untagged') ? (['untagged'] as const) : [])])
const moreRoleOn = computed(() => moreRoles.value.includes(roleFilter.value))
const roleFilterLabel = (r: RoleFilter) => (r === 'all' ? t('production.pool.filters.all') : roleLabel(r === 'untagged' ? null : r))
const isMissing = (r: RoleFilter) => !onlyLivePhoto.value && Boolean(stats.value?.missingRoles.includes(r as ClipRole))
const originOptions = computed<OriginFilter[]>(() => (stats.value?.livePhoto ? ['all', 'real', 'ai', 'livePhoto'] : ['all', 'real', 'ai']))
const failedSources = computed(() => sources.value.filter((s) => s.status === 'failed').length)
const tabItems = computed(() => [
  { key: 'clips', label: t('production.pool.clipsTitle'), count: stats.value?.clipCount ?? 0 },
  { key: 'sources', label: t('production.pool.sources.title'), count: stats.value?.sourceCount ?? 0, alert: failedSources.value ? ut('k_lay_mix_failed_n', [failedSources.value]) : '', testid: 'pool-tab-sources' },
])

const clipPage = ref(1)
const clipPageSize = ref(48)
const pagedClips = computed(() => visibleClips.value.slice((clipPage.value - 1) * clipPageSize.value, clipPage.value * clipPageSize.value))
const sourcePage = ref(1)
const sourcePageSize = ref(20)
const pagedSources = computed(() => sources.value.slice((sourcePage.value - 1) * sourcePageSize.value, sourcePage.value * sourcePageSize.value))
watch([roleFilter, originFilter, sortKey, showDisabled, productId], () => (clipPage.value = 1))
watch(productId, () => (sourcePage.value = 1))
const lastPage = (total: number, size: number) => Math.max(1, Math.ceil(total / size))
watch([() => visibleClips.value.length, clipPageSize], ([total, size]) => (clipPage.value = Math.min(clipPage.value, lastPage(total, size))))
watch([() => sources.value.length, sourcePageSize], ([total, size]) => (sourcePage.value = Math.min(sourcePage.value, lastPage(total, size))))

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
/** 图生视频的镜头带原图，方便对比有没有变款 */
const refImage = (clip: PoolClip) => (isLivePhotoClip(clip) && clipSource(clip)?.refImagePath) || ''
const mismatchTitle = (clip: PoolClip) => (clipSource(clip)?.mismatchReason ? ut('k_bf03e3fc2fea', [clipSource(clip)!.mismatchReason!]) : ut('k_04e039c6a80c'))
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
  previewId.value = clip.id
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
    <KmPageHead :title="t('ai.nav.tabs.pool')" :desc="ut('k_lay_mix_pool_desc')" :icon="Film">
      <ProductPickField v-model="productId" class="pool__product" data-testid="pool-product-pick" :products="sortedProducts" :all-label="ut('k_4b2301945ea3')" :note="productNote" :aria-label="t('production.pool.product')" />
      <KmMenu :label="ut('k_lay_mix_add_clips')" testid="pool-add">
        <button type="button" :disabled="!products.length || busy || running" data-testid="pool-sync" :title="t('production.pool.hint')" @click="withProduct(syncLinked)"><RefreshCw :size="15" /> {{ t('production.pool.sync') }}</button>
        <button type="button" :disabled="!products.length || busy" @click="withProduct(() => importFiles('real'))"><Camera :size="15" /> {{ t('production.pool.importReal') }}</button>
        <button type="button" :disabled="!products.length || busy" @click="withProduct(() => importFiles('ai'))"><Bot :size="15" /> {{ t('production.pool.importAi') }}</button>
      </KmMenu>
      <button v-need="['create','spendPoints']" class="vg-btn vg-btn--primary" type="button" :disabled="busy || running || !pendingCount" @click="startProcess">
        <Loader v-if="running" :size="15" class="vg-spin" /><Sparkles v-else :size="15" />
        {{ running ? t('production.pool.processing') : t('production.pool.process', { count: pendingCount }) }}
      </button>
    </KmPageHead>

    <KmTabs :model-value="tab" :items="tabItems" @update:model-value="tab = $event as typeof tab">
      <span v-if="stats" class="vg-num">{{ ut('k_lay_mix_pool_line', [stats.taggedCount, stats.realCount, stats.aiCount]) }}</span>
    </KmTabs>

    <div v-if="progress && progress.phase !== 'done'" class="pool__progress">
      <span>{{ t(`production.pool.progress.${progress.phase}`, { done: progress.done, total: progress.total }) }}</span>
      <span class="vg-progress"><span class="vg-progress__bar"><span class="vg-progress__fill" :style="{ width: `${progressPercent}%` }" /></span><span>{{ progressPercent }}%</span></span>
      <span v-if="progress.message" class="vg-muted vg-ellipsis">{{ progress.message }}</span>
    </div>
    <div v-if="notice" class="vg-notice" :class="`vg-notice--${notice.tone}`">{{ notice.text }}</div>

    <template v-if="tab === 'clips'">
      <div class="km-filterrow">
        <div class="vg-seg vg-seg--sm">
          <button v-for="r in (['all', ...MAIN_ROLES] as RoleFilter[])" :key="r" class="vg-seg__btn" :class="{ 'is-active': roleFilter === r, 'is-missing': isMissing(r) }" type="button" @click="roleFilter = r">
            {{ roleFilterLabel(r) }} <span class="vg-num pool__n">{{ roleCounts.get(r) ?? 0 }}</span>
          </button>
          <KmMenu :label="moreRoleOn ? `${roleFilterLabel(roleFilter)} ${roleCounts.get(roleFilter) ?? 0}` : ut('k_lay_mix_more_roles')" class="pool__more" :class="{ 'is-on': moreRoleOn }" sm left testid="pool-more-roles">
            <button v-for="r in moreRoles" :key="r" type="button" :class="{ 'is-missing': isMissing(r) }" @click="roleFilter = r">
              {{ roleFilterLabel(r) }} <span class="vg-num pool__n">{{ roleCounts.get(r) ?? 0 }}</span>
            </button>
          </KmMenu>
        </div>
        <div class="km-filterrow__right">
          <select v-model="originFilter" class="vg-select" :aria-label="t('production.pool.sources.kind')">
            <option v-for="o in originOptions" :key="o" :value="o">{{ o === 'all' ? ut('k_lay_mix_all_sources') : o === 'livePhoto' ? ut('k_7a36e3422a72') : originLabel(o) }}</option>
          </select>
          <select v-model="sortKey" class="vg-select" :aria-label="t('production.pool.sort.label')">
            <option value="hook">{{ t('production.pool.sort.hook') }}</option>
            <option value="quality">{{ t('production.pool.sort.quality') }}</option>
            <option value="time">{{ t('production.pool.sort.time') }}</option>
          </select>
          <KmMenu sm testid="pool-more">
            <button type="button" role="menuitemcheckbox" :aria-checked="showDisabled" @click="showDisabled = !showDisabled"><Check v-if="showDisabled" :size="15" /><EyeOff v-else :size="15" /> {{ t('production.pool.showDisabled') }}</button>
            <button v-if="productId" v-need="['create','spendPoints']" type="button" :disabled="!stats?.clipCount || busy || running" @click="retag()"><ScanSearch :size="15" /> {{ t('production.pool.retagAll') }}</button>
          </KmMenu>
        </div>
      </div>

      <div v-if="stats?.mismatchCount" class="vg-notice vg-notice--danger">
        <AlertTriangle :size="16" />
        <span>{{ t('production.pool.mismatch.notice', { count: stats.mismatchCount }) }}</span>
      </div>
      <div v-if="overview?.clips.length && stats?.missingRoles?.length && !onlyLivePhoto" class="vg-notice vg-notice--warning">
        <AlertTriangle :size="16" />
        <span><b>{{ t('production.pool.missing.title') }}</b>{{ stats.missingRoles.map((r) => roleLabel(r)).join('、') }} — {{ t('production.pool.missing.desc') }}</span>
      </div>

      <div v-if="visibleClips.length" class="pool__grid">
        <article v-for="clip in pagedClips" :key="clip.id" class="pool-clip" :class="{ 'is-disabled': isOff(clip) }">
          <button class="pool-clip__media" type="button" :title="t('production.pool.preview')" @click="openPreview(clip)">
            <img :src="fileUrl(clip.thumbnailPath)" alt="" loading="lazy" />
            <span v-if="clip.tags?.matchesProduct === false" class="km-tag danger pool-clip__flag" :title="t('production.pool.mismatch.hint')">{{ t('production.pool.mismatch.badge') }}</span>
            <span v-else-if="clipSource(clip)?.mismatch" class="km-tag neutral pool-clip__flag" :title="mismatchTitle(clip)">{{ ut('k_37179ca8bb87') }}</span>
            <span class="pool-clip__dur vg-num">{{ secs(clip.durationSec) }}</span>
            <span v-if="refImage(clip)" class="pool-clip__orig" :title="ut('k_cd0f3ad8ddd8')">
              <img :src="fileUrl(refImage(clip))" alt="" loading="lazy" />
              <b>{{ ut('k_cd0f3ad8ddd8') }}</b>
            </span>
          </button>
          <div class="pool-clip__body">
            <div class="pool-clip__head">
              <strong class="vg-ellipsis" :title="clip.tags?.description">{{ roleLabel(effectiveClipRole(clip)) }}</strong>
              <small v-if="clip.roleOverride">{{ t('production.pool.clip.manual') }}</small>
              <small v-else-if="clip.tagProvider === 'heuristic'" :title="clip.tagError">{{ t('production.pool.clip.heuristic') }}</small>
              <KmMenu sm up :testid="`pool-clip-menu-${clip.id}`">
                <button type="button" @click="openPreview(clip)"><Eye :size="15" /> {{ ut('k_lay_mix_clip_open') }}</button>
                <button type="button" :disabled="running" @click="retag([clip.id])"><ScanSearch :size="15" /> {{ t('production.pool.clip.retag') }}</button>
                <button v-if="isLivePhotoClip(clip) && clipSource(clip)?.ref" type="button" :title="ut('k_04e039c6a80c')" :data-testid="`pool-mismatch-${clip.id}`" :disabled="busy" @click="toggleLivePhotoMismatch(clip)">
                  <Undo2 v-if="clipSource(clip)?.mismatch" :size="15" /><EyeOff v-else :size="15" /> {{ clipSource(clip)?.mismatch ? ut('k_79748ca1c6e5') : ut('k_37179ca8bb87') }}
                </button>
                <button type="button" @click="toggleDisabled(clip)"><Undo2 v-if="clip.disabled" :size="15" /><Ban v-else :size="15" /> {{ clip.disabled ? t('production.pool.clip.enable') : t('production.pool.clip.disable') }}</button>
              </KmMenu>
            </div>
            <button v-if="!productId" class="pool-clip__product" type="button" :title="`${productName(clip.productId)} · ${ut('k_8ce72220c650')}`" :disabled="!productNames.has(clip.productId)" @click="productId = clip.productId">{{ productName(clip.productId) }}</button>
            <div class="pool-clip__line">
              <span>{{ originLabel(clip.origin) }}</span>
              <span v-if="clip.tagStatus === 'failed'" class="pool-clip__issues" :title="clip.tagError || t('production.pool.clip.failed')">{{ ut('k_lay_mix_tag_failed') }}</span>
              <span v-else-if="clip.tags" class="vg-num" :title="`${t('production.pool.clip.quality')} ${clip.tags.quality}`">{{ sortKey === 'quality' ? `${t('production.pool.clip.quality')} ${clip.tags.quality}` : ut('k_lay_mix_hook_score', [clip.tags.hookScore]) }}</span>
            </div>
          </div>
        </article>
      </div>
      <div v-else class="vg-card">
        <div class="vg-empty">
          <span class="vg-empty__icon"><Film :size="24" /></span>
          <p>{{ overview?.clips.length ? t('production.pool.emptyFiltered') : t('production.pool.empty') }}</p>
        </div>
      </div>
      <KmPager v-model:page="clipPage" v-model:page-size="clipPageSize" :total="visibleClips.length" :sizes="[24, 48, 96]" />
    </template>

    <template v-else>
    <p class="vg-muted pool__hint">{{ t('production.pool.hint') }}</p>
    <section class="vg-card vg-card--flush">
      <div v-if="sources.length" class="pool__table">
        <table class="vg-table vg-table--compact">
          <thead>
            <tr>
              <th>{{ t('production.pool.sources.file') }}</th>
              <th v-if="!productId">{{ t('production.create.product') }}</th>
              <th>{{ t('production.pool.sources.kind') }}</th>
              <th>{{ t('production.pool.sources.origin') }}</th>
              <th>{{ t('production.pool.sources.status') }}</th>
              <th class="num">{{ t('production.pool.sources.clips') }}</th>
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
                  class="vg-pill"
                  :class="s.status === 'ready' ? 'vg-pill--green' : s.status === 'failed' ? 'vg-pill--red' : s.status === 'splitting' ? 'vg-pill--blue' : 'vg-pill--amber'"
                  :title="s.error"
                >
                  {{ t(`production.pool.sourceStatus.${s.status}`) }}
                </span>
              </td>
              <td class="num">{{ s.clipCount }}</td>
              <td>
                <div class="vg-row pool__row-actions">
                  <button class="vg-icon-btn vg-icon-btn--sm" type="button" :title="t('production.pool.sources.resplit')" :disabled="running" @click="resplit(s)">
                    <RefreshCw :size="14" />
                  </button>
                  <button v-need="['create','exportDelete']" class="vg-icon-btn vg-icon-btn--sm vg-icon-btn--danger" type="button" :title="t('production.pool.sources.remove')" @click="removeSource(s)">
                    <Trash2 :size="14" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="vg-empty">
        <span class="vg-empty__icon"><FolderInput :size="24" /></span>
        <p>{{ t('production.pool.sources.empty') }}</p>
      </div>
    </section>
    <KmPager v-model:page="sourcePage" v-model:page-size="sourcePageSize" :total="sources.length" :sizes="[20, 50, 100]" />
    </template>

    <ProductSelectDialog :open="Boolean(pendingAction)" :products="sortedProducts" :note="productNote" @close="pendingAction = null" @select="onActionProduct" />

    <div v-if="previewClip" class="vg-backdrop" @click.self="previewId = ''">
      <div class="vg-dialog pool__dialog" :class="{ 'pool__dialog--cmp': refImage(previewClip) }" role="dialog" aria-modal="true">
        <div class="vg-dialog__head">
          <span class="vg-dialog__title">{{ roleLabel(effectiveClipRole(previewClip)) }} · {{ secs(previewClip.durationSec) }}</span>
          <button class="vg-icon-btn" type="button" :aria-label="t('production.pool.close')" @click="previewId = ''"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <template v-if="refImage(previewClip)">
            <p class="pool__cmp-title"><ScanSearch :size="15" />{{ ut('k_5097abe789c6') }} <small class="vg-muted">{{ ut('k_172ee5e2c47b') }}</small></p>
            <div class="pool__cmp">
              <figure><img :src="fileUrl(refImage(previewClip))" alt="" /><figcaption>{{ ut('k_cd0f3ad8ddd8') }}</figcaption></figure>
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
              <button class="vg-btn vg-btn--sm vg-btn--ghost" type="button" @click="previewId = ''">{{ t('production.pool.close') }}</button>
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
          <div class="pool__info">
            <p v-if="previewClip.tags?.description">{{ previewClip.tags.description }}</p>
            <p v-if="previewClip.tags?.issues?.length" class="pool-clip__issues">{{ previewClip.tags.issues.join(' · ') }}</p>
            <p v-if="previewClip.tagStatus === 'failed'" class="pool-clip__issues">{{ previewClip.tagError || t('production.pool.clip.failed') }}</p>
            <p class="vg-muted">{{ sourceById.get(previewClip.sourceId)?.fileName }} · {{ secs(previewClip.startSec) }}–{{ secs(previewClip.endSec) }}<template v-if="previewClip.tags"> · {{ ut('k_lay_mix_hook_score', [previewClip.tags.hookScore]) }} · {{ t('production.pool.clip.quality') }} {{ previewClip.tags.quality }}</template></p>
          </div>
        </div>
        <div class="vg-dialog__foot pool__foot">
          <label>{{ t('production.pool.clip.override') }}
            <select class="vg-select" :value="previewClip.roleOverride ?? ''" @change="setRole(previewClip, ($event.target as HTMLSelectElement).value)">
              <option value="">{{ t('production.pool.clip.auto') }}</option>
              <option v-for="r in CLIP_ROLES" :key="r" :value="r">{{ roleLabel(r) }}</option>
            </select>
          </label>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" :disabled="running" @click="retag([previewClip.id])"><ScanSearch :size="15" /> {{ t('production.pool.clip.retag') }}</button>
            <button class="vg-btn" type="button" @click="toggleDisabled(previewClip)"><Undo2 v-if="previewClip.disabled" :size="15" /><Ban v-else :size="15" /> {{ previewClip.disabled ? t('production.pool.clip.enable') : t('production.pool.clip.disable') }}</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pool__product { width: 230px; }
.pool__progress { display: flex; align-items: center; gap: 12px; color: var(--km-body); font-size: 13px; }
.pool__progress .vg-progress { width: 220px; flex-shrink: 0; }
.pool__hint { font-size: 13px; }
.pool__n { color: var(--km-muted); font-weight: 400; }
.is-active .pool__n { color: inherit; }
.pool .is-missing { color: var(--km-warning); }
.pool__more.is-on :deep(> .vg-btn) { border-color: var(--km-brand); background: var(--km-selected); color: var(--km-brand-text); }
.pool__more:not(.is-on) :deep(> .vg-btn) { border-color: var(--km-border); color: var(--km-body); }
.pool__more .vg-menu button { justify-content: space-between; }
.pool__table { overflow: auto; }
.pool__file { max-width: 320px; }
.pool__file .vg-ellipsis { display: block; }
.pool__row-actions { justify-content: flex-end; flex-wrap: nowrap; }
.pool__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 14px 12px; }
.pool__dialog { max-width: 520px; }
.pool__dialog--cmp { max-width: 760px; }
.pool__cmp-title { display: flex; align-items: center; gap: 6px; font-weight: 600; }
.pool__cmp-title small { font-weight: 400; }
.pool__cmp { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.pool__cmp figure { position: relative; margin: 0; }
.pool__cmp img, .pool__cmp video { display: block; width: 100%; height: 50vh; border-radius: var(--km-radius-md); background: var(--km-canvas); object-fit: contain; }
.pool__cmp figcaption { position: absolute; left: 8px; top: 8px; padding: 1px 7px; border-radius: var(--km-radius-sm); background: var(--km-canvas); color: var(--km-text); font-size: 12px; }
.pool__cmp-reason { display: inline-flex; align-items: center; gap: 6px; color: var(--km-warning); font-size: 12px; }
.pool__video { display: block; width: 100%; max-height: 54vh; border-radius: var(--km-radius-md); background: var(--km-canvas); }
.pool__info { display: flex; flex-direction: column; gap: 6px; color: var(--km-body); font-size: 13px; }
.pool__foot label { display: flex; align-items: center; gap: 8px; white-space: nowrap; font-size: 13px; }

/* 卡片不裁切：「更多」菜单要能盖到图片外面 */
.pool-clip { display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); }
.pool-clip.is-disabled .pool-clip__media { opacity: .45; }
.pool-clip__media { position: relative; display: block; overflow: hidden; width: 100%; aspect-ratio: 5 / 6; padding: 0; border: 0; border-radius: 11px 11px 0 0; background: var(--km-raised); cursor: pointer; }
.pool-clip__media:focus-visible { outline: 2px solid var(--km-focus); outline-offset: -2px; }
.pool-clip__media > img { width: 100%; height: 100%; object-fit: cover; }
.pool-clip__flag { position: absolute; left: 8px; top: 8px; }
.pool-clip__orig { position: absolute; left: 6px; bottom: 6px; width: 30%; aspect-ratio: 9 / 16; overflow: hidden; border: 1px solid var(--km-control); border-radius: var(--km-radius-sm); }
.pool-clip__orig img { display: block; width: 100%; height: 100%; object-fit: cover; }
.pool-clip__orig b { position: absolute; inset: 0 0 auto; background: var(--km-canvas); color: var(--km-text); font-size: 11px; font-weight: 500; text-align: center; }
.pool-clip__dur { position: absolute; right: 8px; bottom: 8px; padding: 0 6px; border-radius: var(--km-radius-sm); background: var(--km-canvas); color: var(--km-text); font-size: 12px; line-height: 20px; }
.pool-clip__body { display: flex; flex-direction: column; gap: 4px; padding: 8px 6px 10px 12px; }
.pool-clip__head { display: flex; align-items: center; gap: 6px; }
.pool-clip__head strong { font-size: 13px; }
.pool-clip__head small { flex-shrink: 0; color: var(--km-muted); }
.pool-clip__head .vg-menu-wrap { margin-left: auto; }
.pool-clip__head .vg-menu-wrap :deep(> .vg-btn) { width: 28px; height: 26px; border-color: transparent; color: var(--km-muted); }
.pool-clip__product { overflow: hidden; padding: 0; border: 0; background: none; color: var(--km-muted); font-size: 12px; text-align: left; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.pool-clip__product:hover:not(:disabled) { color: var(--km-brand-text); }
.pool-clip__line { display: flex; justify-content: space-between; gap: 8px; padding-right: 6px; color: var(--km-muted); font-size: 12px; white-space: nowrap; }
.pool-clip__issues { color: var(--km-warning); }
</style>
