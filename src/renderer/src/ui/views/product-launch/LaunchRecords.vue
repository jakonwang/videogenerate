<script setup lang="ts">
import { isOwner } from '@/lib/teamAccess'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronRight, ExternalLink, History, Package, Plus } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import { jobCounts, type LaunchJob, type LaunchJobStatus } from '../../../../../shared/productLaunch'
import type { ListingDraftView, ListingPublish } from '../../../../../shared/listingDraft'

/** 商品管理 · 记录 · 上新：白底图 / 商品库做的上新，和 1688 草稿发到店铺的结果，按时间排在一起 */
const emit = defineEmits<{ job: [id: string]; draft: [id: string]; create: [] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`ai.launch.${key}`, params)
const l = (key: string, params: Record<string, unknown> = {}) => t(`listing.${key}`, params)

type Row =
  | { kind: 'job'; id: string; at: number; job: LaunchJob & { status: LaunchJobStatus } }
  | { kind: 'publish'; id: string; at: number; draft: ListingDraftView; entry: ListingPublish }

const jobs = ref<Array<LaunchJob & { status: LaunchJobStatus }>>([])
const drafts = ref<ListingDraftView[]>([])
const loaded = ref(false)
const hasListing = Boolean((window as any).api?.listingDrafts)
const rows = computed<Row[]>(() => [
  ...jobs.value.map((job): Row => ({ kind: 'job', id: job.id, at: job.createdAt, job })),
  ...drafts.value.flatMap((draft) => draft.publishes.map((entry): Row => ({ kind: 'publish', id: `${draft.id}:${entry.shopKey}`, at: entry.at, draft, entry }))),
].sort((a, b) => b.at - a.at))

const JOB_PILL: Record<LaunchJobStatus, string> = { running: 'vg-pill--accent', waiting: 'vg-pill--amber', paused: 'vg-pill--amber', review: 'vg-pill--amber', done: 'vg-pill--green', failed: 'vg-pill--red' }
const PUBLISH_PILL: Record<ListingPublish['status'], string> = { queued: '', running: 'vg-pill--accent', done: 'vg-pill--green', failed: 'vg-pill--red' }
const publishText = (entry: ListingPublish) => l(entry.status === 'done' && entry.mode === 'live' ? 'pub.submitted' : `pub.${entry.status}`)
const cover = (draft: ListingDraftView) => draft.images[0]?.path || draft.sourceImages[0] || ''
const timeOf = (at: number) => new Date(at).toLocaleString(locale.value)
const openSeller = (entry: ListingPublish) => window.api.sellerInventory.openSellerCenter(entry.shopKey, `/product/edit/${entry.tiktokProductId}`)

let alive = true
let timer: ReturnType<typeof setTimeout> | undefined
async function load() {
  const [nextJobs, nextDrafts] = await Promise.all([
    window.api.productLaunch.list().catch(() => jobs.value),
    hasListing ? window.api.listingDrafts.list().catch(() => drafts.value) : [],
  ])
  if (!alive) return
  jobs.value = nextJobs
  drafts.value = nextDrafts
  loaded.value = true
  timer = setTimeout(load, 5_000)
}
onMounted(load)
onUnmounted(() => { alive = false; clearTimeout(timer) })
</script>

<template>
  <div class="lrec" data-testid="launch-history">
    <template v-for="row in rows" :key="row.id">
      <button v-if="row.kind === 'job'" type="button" class="vg-card lrec__row" @click="emit('job', row.job.id)">
        <span class="lrec__covers"><span v-for="item in row.job.items.slice(0, 3)" :key="item.id" class="lrec__cover"><img v-if="item.sourceImagePath" :src="thumbnailUrl(item.sourceImagePath, 64)" alt="" /><Package v-else :size="18" /></span></span>
        <span class="lrec__text"><b>{{ row.job.title }}</b><small>{{ row.job.markets.join(' · ') || '—' }} · {{ timeOf(row.at) }}</small></span>
        <span class="lrec__counts">{{ k('jobCounts', jobCounts(row.job)) }}</span>
        <span class="vg-pill vg-pill--dot" :class="JOB_PILL[row.job.status]">{{ k(`jobStatus.${row.job.status}`) }}</span>
        <ChevronRight :size="16" />
      </button>
      <div v-else class="vg-card lrec__row" data-testid="launch-history-publish">
        <button type="button" class="lrec__open" @click="emit('draft', row.draft.id)">
          <span class="lrec__cover"><img v-if="cover(row.draft)" :src="thumbnailUrl(cover(row.draft), 96)" alt="" /><Package v-else :size="18" /></span>
          <span class="lrec__text"><b>{{ row.draft.title || row.draft.source.title }}</b><small>{{ row.entry.shopName }} · {{ timeOf(row.at) }}</small><small v-if="row.entry.error" class="lrec__error">{{ row.entry.error }}</small></span>
        </button>
        <button v-if="row.entry.tiktokProductId && isOwner()" type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="openSeller(row.entry)"><ExternalLink :size="12" />{{ l('openSeller') }}</button>
        <span class="vg-pill vg-pill--dot" :class="PUBLISH_PILL[row.entry.status]">{{ publishText(row.entry) }}</span>
        <ChevronRight :size="16" />
      </div>
    </template>
    <div v-if="loaded && !rows.length" class="vg-empty">
      <span class="vg-empty__icon"><History :size="22" /></span>
      <p>{{ k('noJobs') }}</p>
      <button type="button" class="vg-btn" @click="emit('create')"><Plus :size="14" />{{ k('paneNew') }}</button>
    </div>
  </div>
</template>

<style scoped>
.lrec { display: flex; flex-direction: column; gap: 10px; }
.lrec__row { display: flex; align-items: center; gap: 14px; padding: 12px 16px; color: var(--theme-text); font: inherit; text-align: left; }
button.lrec__row { cursor: pointer; }
.lrec__row:hover { border-color: var(--theme-border-control); }
.lrec__open { display: flex; flex: 1; align-items: center; gap: 14px; min-width: 0; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.lrec__covers { display: flex; flex-shrink: 0; }
.lrec__cover { display: grid; flex-shrink: 0; place-items: center; width: 44px; height: 44px; overflow: hidden; border: 2px solid var(--theme-panel); border-radius: 8px; background: var(--km-raised); color: var(--theme-text-muted); }
.lrec__cover + .lrec__cover { margin-left: -10px; }
.lrec__cover img { width: 100%; height: 100%; object-fit: contain; }
.lrec__text { display: flex; flex: 1; flex-direction: column; gap: 3px; min-width: 0; }
.lrec__text b { overflow: hidden; font-size: 14px; text-overflow: ellipsis; white-space: nowrap; }
.lrec__text small { font-size: 12px; color: var(--theme-text-muted); }
.lrec__text .lrec__error { color: var(--theme-danger-text); }
.lrec__counts { font-size: 12px; color: var(--theme-text-secondary); white-space: nowrap; }
</style>
