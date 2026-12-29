<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { askConfirm } from '@/lib/askUser'
import { can } from '@/lib/teamAccess'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { CalendarClock, Check, CheckCheck, Download, History, LoaderCircle, Plus, RefreshCw, Trash2, X } from 'lucide-vue-next'
import KmStatusFilter, { type KmStatus } from '../../components/km/KmStatusFilter.vue'
import type { BrandTemplate } from '../../../../../shared/brandTemplates'
import BrandCopyDialog from './BrandCopyDialog.vue'
import BrandLineupDialog from './BrandLineupDialog.vue'
import ListingImageViewer from './ListingImageViewer.vue'
import ProgressCard from './ProgressCard.vue'
import { heldOf, canApprove, countStates, isReady, isWorking, PROGRESS_STATES, type ProgressRow, type ProgressState } from './progressRows'
import { messageOf, type ProgressStore } from './useProgress'

/**
 * 商品管理 · 进度：上新和换图一张表。等你看图的排最前，看过点「可以，提交」才发到店铺。
 * 做图、换到店铺、恢复旧图、导出、改颜色件数、改图上的字都在这里。
 */
const props = defineProps<{ store: ProgressStore }>()
const emit = defineEmits<{ job: [id: string]; draft: [id: string]; publish: [ids: string[]]; history: []; plan: []; create: [] }>()
const { t } = useI18n()
const p = (key: string, params: Record<string, unknown> = {}) => t(`listing.progress.${key}`, params)
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.brand.${key}`, params)
const route = useRoute()
const router = useRouter()
const brandApi = window.api.brandTemplates
const hasPlan = Boolean(window.api.listingDrafts) && can('productLaunch.list')

const kind = ref('')
const shop = ref('')
const pool = computed(() => props.store.rows.value.filter((row) => (!kind.value || row.kind === kind.value) && (!shop.value || row.shops.some((entry) => entry.key === shop.value))))
const counts = computed(() => countStates(pool.value))
const shops = computed(() => [...new Map(props.store.rows.value.flatMap((row) => row.shops.map((entry) => [entry.key, entry.name] as const)))])
const TONE: Record<ProgressState, KmStatus['tone']> = { making: 'running', look: 'pending', review: 'running', failed: 'error', done: 'done' }
const items = computed<KmStatus[]>(() => [{ key: 'all', label: p('state.all'), count: counts.value.all, testid: 'progress-state-all' }, ...PROGRESS_STATES.map((key) => ({ key, label: p(`state.${key}`), count: counts.value[key], tone: TONE[key], testid: `progress-state-${key}` }))])
/** 筛选写在地址里；没写就先看等你看的 */
const state = computed(() => {
  const value = String(route.query.state || '')
  if (value === 'all' || (PROGRESS_STATES as readonly string[]).includes(value)) return value
  return counts.value.look ? 'look' : 'all'
})
const pick = (value: string) => void router.replace({ query: { ...route.query, state: value } })
const PAGE = 20
const limit = ref(PAGE)
const shown = computed(() => pool.value.filter((row) => state.value === 'all' || row.state === state.value))
watch([state, kind, shop], () => { limit.value = PAGE })

const busy = ref('')
const error = ref('')
const notice = ref('')
async function act(name: string, work: () => Promise<unknown>) {
  if (busy.value) return
  busy.value = name
  error.value = ''
  notice.value = ''
  try { await work() } catch (cause) { error.value = messageOf(cause) } finally {
    await props.store.load()
    busy.value = ''
  }
}

/* ---- 提交 ---- */
const KEEP = 'vg-swap-keep-old'
/** 换图时旧图接在新图后面，还是全部去掉 */
const keepOld = ref(localStorage.getItem(KEEP) !== '0')
watch(keepOld, (value) => localStorage.setItem(KEEP, value ? '1' : '0'))
const looking = computed(() => shown.value.filter((row) => row.state === 'look'))
const ready = computed(() => looking.value.filter(canApprove))
const hasSwap = computed(() => looking.value.some((row) => row.kind === 'swap'))
async function submit(rows: ProgressRow[]) {
  const swaps = rows.filter((row) => row.kind === 'swap').map((row) => row.brand!.id)
  if (swaps.length) await brandApi.swapLive({ ids: swaps, keepOld: keepOld.value })
  const forDraft = rows.filter((row) => row.kind === 'images' && row.brand!.draftId).map((row) => row.brand!.id)
  if (forDraft.length) await brandApi.applyToDraft(forDraft)
  for (const row of rows) if (row.job && row.item) await window.api.productLaunch.approveImages({ jobId: row.job.id, itemId: row.item.id })
  notice.value = forDraft.length ? k('applied', { count: forDraft.length }) : p('submitted', { count: rows.length })
}
const approve = (row: ProgressRow) => act('approve', () => submit([row]))
async function approveAll() {
  const rows = ready.value
  const swaps = rows.filter((row) => row.kind === 'swap').length
  const held = rows.reduce((sum, row) => sum + heldOf(row.brand).length, 0)
  const message = [p('confirmAll', { count: rows.length }), held ? p('confirmHeld', { count: held }) : '', swaps ? p(keepOld.value ? 'confirmKeep' : 'confirmDrop', { count: swaps }) : '', p('confirmReview')].filter(Boolean).join('\n')
  if (await askConfirm(message, { ok: p('approve') })) await act('approve', () => submit(rows))
}
async function restore(row: ProgressRow) {
  const live = row.brand!.live!
  if (!(await askConfirm(k('live.restoreConfirm', { name: row.name })))) return
  await act('restore', async () => {
    await brandApi.restoreLive({ shopKey: live.shopKey, productId: live.productId })
    notice.value = k('live.restored')
  })
}
const checkable = computed(() => pool.value.filter((row) => row.brand?.liveSwap?.status === 'review').length)
const checkLive = () => act('check', async () => {
  const { done, waiting } = await brandApi.checkLive()
  notice.value = k('live.checked', { done, waiting })
})

/* ---- 选中的一起导出、删除 ---- */
const picked = ref<string[]>([])
const chosen = computed(() => shown.value.filter((row) => row.brand && picked.value.includes(row.key) && !isWorking(row.brand)))
const chosenDrafts = computed(() => chosen.value.filter((row) => row.kind === 'images' && row.brand!.draftId && isReady(row.brand)))
const toggle = (key: string) => { picked.value = picked.value.includes(key) ? picked.value.filter((entry) => entry !== key) : [...picked.value, key] }
const exportRows = (rows: ProgressRow[]) => act('export', async () => {
  const { count } = await brandApi.export(rows.map((row) => row.brand!.id))
  if (count) notice.value = k('exported', { count })
})
async function removeRows(rows: ProgressRow[]) {
  const launch = rows.filter((row) => row.job)
  if (!(await askConfirm(launch.length ? p('removeLaunch', { count: Math.max(...launch.map((row) => row.job!.items.length)) }) : rows[0]?.draft ? t('listing.removeConfirm') : k('removeConfirm', { count: rows.length }), { danger: true }))) return
  await act('remove', async () => {
    for (const id of new Set(launch.map((row) => row.job!.id))) await window.api.productLaunch.remove(id)
    const brands = rows.filter((row) => !row.job && row.brand).map((row) => row.brand!.id)
    if (brands.length) await brandApi.remove(brands)
    for (const row of rows) if (row.draft) await window.api.listingDrafts.remove(row.draft.id)
    picked.value = []
  })
}

/* ---- 颜色件数、图上的字、放大看 ---- */
const lineupId = ref('')
const copyId = ref('')
const brandOf = (id: string) => props.store.brand.value?.items.find((item) => item.id === id)
const kit = computed(() => props.store.brand.value?.kit)
const templates = computed(() => props.store.brand.value?.templates || [])
const templateName = (template: BrandTemplate | undefined) => (template ? template.name || k(`template.${template.id}`) : k('templateGone'))
const waiting = computed(() => looking.value.filter((row) => row.need === 'colors'))
const confirmLineup = (input: Parameters<typeof brandApi.confirmLineup>[0]) => act('lineup', async () => {
  const { count } = await brandApi.confirmLineup(input)
  lineupId.value = ''
  notice.value = k('lineup.started', { count })
})
const viewer = ref<{ images: string[]; index: number; title: string } | null>(null)
const points = ref<number | null>(null)
onMounted(async () => {
  const pricing = await window.api.cloud.pricing().catch(() => null)
  if (pricing?.ok) points.value = pricing.models.find((model) => model.capability === 'image' && model.enabled && model.model === props.store.brand.value?.imageModel)?.points ?? pricing.defaults.points.image
})
</script>

<template>
  <div class="pg" data-testid="launch-progress">
    <KmStatusFilter :model-value="state" :items="items" @update:model-value="pick">
      <select v-model="kind" class="vg-select vg-select--sm" :aria-label="p('kindLabel')" data-testid="progress-kind"><option value="">{{ p('kindAll') }}</option><option v-for="value in ['new', 'swap', 'images']" :key="value" :value="value">{{ p(`kind.${value}`) }}</option></select>
      <select v-if="shops.length > 1" v-model="shop" class="vg-select vg-select--sm" :aria-label="t('listing.goods.allShops')"><option value="">{{ t('listing.goods.allShops') }}</option><option v-for="[key, name] in shops" :key="key" :value="key">{{ name }}</option></select>
      <button v-if="hasPlan" type="button" class="vg-btn" data-testid="launch-plan-tab" @click="emit('plan')"><CalendarClock :size="15" />{{ t('ai.launch.panePlan') }}</button>
      <button type="button" class="vg-btn" data-testid="launch-records" @click="emit('history')"><History :size="15" />{{ p('history') }}</button>
    </KmStatusFilter>

    <div v-if="error || store.error.value" class="vg-notice vg-notice--danger" role="alert"><span>{{ error || store.error.value }}</span><button v-if="error" type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('close')" @click="error = ''"><X :size="14" /></button></div>
    <div v-if="notice" class="vg-notice vg-notice--success" role="status"><Check :size="14" /><span>{{ notice }}</span></div>

    <section v-if="shown.length" class="vg-card vg-card--flush pg__sheet">
      <header class="pg__head">
        <template v-if="chosen.length">
          <h2>{{ k('selected', { count: chosen.length }) }}</h2>
          <span class="pg__gap" />
          <button v-if="chosenDrafts.length" type="button" class="vg-btn" :disabled="Boolean(busy)" data-testid="brand-apply" @click="act('approve', () => submit(chosenDrafts))">{{ k('apply', { count: chosenDrafts.length }) }}</button>
          <button type="button" class="vg-btn" :disabled="Boolean(busy)" v-need="'exportDelete'" data-testid="brand-export" @click="exportRows(chosen)"><Download :size="15" />{{ k('export') }}</button>
          <button type="button" class="vg-btn vg-btn--ghost" :disabled="Boolean(busy)" v-need="'exportDelete'" @click="removeRows(chosen)"><Trash2 :size="15" />{{ k('delete') }}</button>
          <button type="button" class="vg-btn vg-btn--ghost" @click="picked = []">{{ k('unselectAll') }}</button>
        </template>
        <template v-else>
          <h2>{{ p(state === 'look' ? 'state.look' : `state.${state}`) }}</h2>
          <p>{{ p(`hint.${state}`) }}</p>
          <span class="pg__gap" />
          <label v-if="hasSwap" class="pg__keep" :title="k(keepOld ? 'live.keepOldOn' : 'live.keepOldOff')"><input v-model="keepOld" type="checkbox" data-testid="progress-keep-old" />{{ p('keepOld') }}</label>
          <button v-if="checkable && ['review', 'all'].includes(state)" type="button" class="vg-btn" :disabled="Boolean(busy)" data-testid="brand-live-check" @click="checkLive"><LoaderCircle v-if="busy === 'check'" :size="15" class="vg-spin" /><RefreshCw v-else :size="15" />{{ k('live.check', { count: checkable }) }}</button>
          <button v-if="waiting.length > 1" type="button" class="vg-btn" :disabled="Boolean(busy)" data-testid="brand-lineup-all" @click="confirmLineup({ ids: waiting.map((row) => row.brand!.id) })">{{ k('lineup.all', { count: waiting.length }) }}</button>
          <button v-if="ready.length" type="button" class="vg-btn vg-btn--primary" :disabled="Boolean(busy)" v-need="hasSwap ? ['products','editShopProducts'] : false" data-testid="progress-approve-all" @click="approveAll"><LoaderCircle v-if="busy === 'approve'" :size="16" class="vg-spin" /><CheckCheck v-else :size="16" />{{ p('approveAll', { count: ready.length }) }}</button>
        </template>
      </header>
      <ProgressCard
        v-for="row in shown.slice(0, limit)" :key="row.key" :row="row" :templates="templates" :template-name="templateName" :selected="picked.includes(row.key)" :busy="Boolean(busy)"
        @toggle="toggle(row.key)" @view="viewer = $event" @act="act('item', $event)" @approve="approve(row)" @restore="restore(row)" @lineup="lineupId = row.brand!.id" @copy="copyId = row.brand!.id" @export="exportRows([row])" @remove="removeRows([row])"
        @draft="emit('draft', $event)" @publish="emit('publish', [$event])" @job="emit('job', $event)" @inbox="router.push('/inbox')"
      />
      <button v-if="shown.length > limit" type="button" class="vg-btn vg-btn--ghost pg__more" @click="limit += PAGE">{{ p('showMore', { count: shown.length - limit }) }}</button>
    </section>
    <div v-else-if="store.loaded.value" class="vg-card vg-empty" data-testid="progress-empty">
      <p>{{ p(counts.all ? 'emptyState' : 'empty') }}</p>
      <button v-if="!counts.all" type="button" class="vg-btn" @click="emit('create')"><Plus :size="15" />{{ p('goNew') }}</button>
      <button v-else type="button" class="vg-btn vg-btn--sm" @click="pick('all')">{{ p('seeAll') }}</button>
    </div>

    <BrandLineupDialog v-if="lineupId && brandOf(lineupId)" :item="brandOf(lineupId)!" :has-gift-box="Boolean(kit?.giftBoxPath)" :points="points" :busy="Boolean(busy)" @close="lineupId = ''" @confirm="confirmLineup" />
    <BrandCopyDialog v-if="copyId && brandOf(copyId)?.copy" :item="brandOf(copyId)!" :busy="Boolean(busy)" @close="copyId = ''" @save="act('copy', async () => { await brandApi.updateCopy({ id: copyId, copy: $event }); copyId = '' })" />
    <ListingImageViewer v-if="viewer" :images="viewer.images" :index="viewer.index" :title="viewer.title" @update:index="viewer.index = $event" @close="viewer = null" />
  </div>
</template>

<style scoped>
.pg { display: flex; flex-direction: column; gap: 14px; }
.pg .vg-select { width: auto; min-width: 124px; }
.pg__sheet { padding: 0; }
.pg__head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; min-height: 60px; padding: 11px 16px; }
.pg__head h2 { margin: 0; color: var(--km-text); font-size: 16px; font-weight: 600; }
.pg__head p { margin: 0; color: var(--km-muted); font-size: 13px; }
.pg__gap { flex: 1; }
.pg__keep { display: inline-flex; align-items: center; gap: 6px; padding: 0 6px; color: var(--km-muted); font-size: 13px; cursor: pointer; }
.pg__more { width: 100%; border-top: 1px solid var(--km-line); border-radius: 0; }
</style>
