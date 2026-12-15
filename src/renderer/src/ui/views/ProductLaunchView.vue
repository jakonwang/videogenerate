<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { ChevronRight, History, LayoutTemplate, Package, PenLine, Plus, Send, Zap } from 'lucide-vue-next'
import LaunchNew from './product-launch/LaunchNew.vue'
import LaunchProgress from './product-launch/LaunchProgress.vue'
import ListingNew from './product-launch/ListingNew.vue'
import ListingEditor from './product-launch/ListingEditor.vue'
import ListingPublish from './product-launch/ListingPublish.vue'
import BrandTemplates from './product-launch/BrandTemplates.vue'
import { thumbnailUrl } from '@/lib/localMedia'
import { jobCounts, type LaunchJob, type LaunchJobStatus } from '../../../../shared/productLaunch'

/**
 * 一键上新：
 * - 新建（默认）：粘贴 1688 链接 → 采集 → AI 优化 → 上架编辑 → 发到 TikTok 店铺（?pane=edit&draft= / ?pane=publish&ids=）
 * - 白底图 / 商品库：原来的出图 + 各国文案 + 视频流程（?pane=classic，?job= 看进度，?pane=jobs 看记录）
 * - 品牌模板：选商品 + 选场景模板 → 批量出整套主图和详情图 → 放进上架草稿（?pane=brand，&view=done 看做好的图）
 * 网页版没有 listingDrafts（发布要用电脑上登录的店铺）：只留原来的流程
 */
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`ai.launch.${key}`, params)
const l = (key: string, params: Record<string, unknown> = {}) => t(`listing.${key}`, params)
const route = useRoute()
const router = useRouter()

const hasListing = typeof window !== 'undefined' && Boolean((window as any).api?.listingDrafts)
const jobId = computed(() => String(route.query.job || ''))
const PANES = ['new', 'classic', 'brand', 'edit', 'publish', 'jobs'] as const
const pane = computed(() => {
  const value = String(route.query.pane || '')
  const known = (PANES as readonly string[]).includes(value) ? value : 'new'
  if (!hasListing && (known === 'new' || known === 'brand' || known === 'edit' || known === 'publish')) return 'classic'
  return known
})
const draftId = computed(() => String(route.query.draft || ''))
const publishIds = computed(() => String(route.query.ids || '').split(',').filter(Boolean))
const jobs = ref<Array<LaunchJob & { status: LaunchJobStatus }>>([])
const draftCount = ref(0)
const STATUS_PILL: Record<LaunchJobStatus, string> = { running: 'vg-pill--accent', paused: 'vg-pill--amber', review: 'vg-pill--amber', done: 'vg-pill--green', failed: 'vg-pill--red' }

async function loadJobs() {
  jobs.value = await window.api.productLaunch.list().catch(() => [])
  if (hasListing) draftCount.value = (await window.api.listingDrafts.list().catch(() => [])).length
}
const go = (query: Record<string, string>) => router.push({ query })

onMounted(loadJobs)
watch(() => route.query, loadJobs)
</script>

<template>
  <div class="vg-page vg-scope launch" data-testid="product-launch">
    <LaunchProgress v-if="jobId" :key="jobId" :job-id="jobId" @back="go({ pane: 'jobs' })" @again="go({ pane: 'classic' })" />

    <template v-else>
      <header class="vg-page-head">
        <span class="vg-page-head__icon"><Zap :size="20" /></span>
        <div class="vg-page-head__text">
          <h1>{{ k('title') }}</h1>
          <p>{{ hasListing ? l('subtitle') : k('subtitle') }}</p>
        </div>
      </header>

      <nav class="gs-tabs" :aria-label="k('title')">
        <button type="button" class="gs-tab" :class="{ 'is-active': pane === 'new' || pane === 'classic' }" @click="go(hasListing ? {} : { pane: 'classic' })"><Plus :size="15" />{{ k('paneNew') }}</button>
        <template v-if="hasListing">
          <button type="button" class="gs-tab" :class="{ 'is-active': pane === 'brand' }" data-testid="launch-brand" @click="go({ pane: 'brand' })"><LayoutTemplate :size="15" />{{ l('paneBrand') }}</button>
          <button type="button" class="gs-tab" :class="{ 'is-active': pane === 'edit' }" @click="go({ pane: 'edit' })"><PenLine :size="15" />{{ l('paneEdit') }}<span v-if="draftCount" class="vg-count">{{ draftCount }}</span></button>
          <button type="button" class="gs-tab" :class="{ 'is-active': pane === 'publish' }" @click="go({ pane: 'publish' })"><Send :size="15" />{{ l('panePublish') }}</button>
        </template>
        <button type="button" class="gs-tab" :class="{ 'is-active': pane === 'jobs' }" @click="go({ pane: 'jobs' })"><History :size="15" />{{ k('paneJobs') }}<span v-if="jobs.length" class="vg-count">{{ jobs.length }}</span></button>
      </nav>

      <ListingNew v-if="pane === 'new'" @created="go({ pane: 'edit', draft: $event[0] || '' })" @classic="go({ pane: 'classic' })" />
      <template v-else-if="pane === 'classic'">
        <button v-if="hasListing" type="button" class="vg-btn vg-btn--ghost vg-btn--sm launch__back" @click="go({})">{{ l('back1688') }}</button>
        <LaunchNew @created="go({ job: $event })" />
      </template>
      <BrandTemplates v-else-if="pane === 'brand'" :view="route.query.view === 'done' ? 'done' : 'new'" @view="go($event === 'done' ? { pane: 'brand', view: 'done' } : { pane: 'brand' })" @editor="go({ pane: 'edit', draft: $event })" />
      <ListingEditor v-else-if="pane === 'edit'" :draft-id="draftId" @select="go({ pane: 'edit', draft: $event })" @publish="go({ pane: 'publish', ids: $event.join(',') })" />
      <ListingPublish v-else-if="pane === 'publish'" :draft-ids="publishIds" @edit="go({ pane: 'edit', draft: $event })" />

      <div v-else class="launch__jobs">
        <button v-for="job in jobs" :key="job.id" type="button" class="vg-card launch__job" @click="go({ job: job.id })">
          <span class="launch__covers"><span v-for="item in job.items.slice(0, 3)" :key="item.id" class="launch__cover"><img v-if="item.sourceImagePath" :src="thumbnailUrl(item.sourceImagePath, 64)" alt="" /><Package v-else :size="18" /></span></span>
          <span class="launch__job-text">
            <b>{{ job.title }}</b>
            <small>{{ job.markets.join(' · ') || '—' }} · {{ new Date(job.createdAt).toLocaleString() }}</small>
          </span>
          <span class="launch__job-counts">{{ k('jobCounts', jobCounts(job)) }}</span>
          <span class="vg-pill vg-pill--dot" :class="STATUS_PILL[job.status]">{{ k(`jobStatus.${job.status}`) }}</span>
          <ChevronRight :size="16" />
        </button>
        <div v-if="!jobs.length" class="vg-empty">
          <span class="vg-empty__icon"><Zap :size="22" /></span>
          <p>{{ k('noJobs') }}</p>
          <button type="button" class="vg-btn vg-btn--primary" @click="go({ pane: 'classic' })"><Plus :size="14" />{{ k('paneNew') }}</button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.launch { display: flex; flex-direction: column; gap: 14px; min-height: 100%; }
.launch__back { align-self: flex-start; }
.launch__jobs { display: flex; flex-direction: column; gap: 10px; }
.launch__job { display: flex; align-items: center; gap: 14px; padding: 12px 16px; color: var(--theme-text); font: inherit; text-align: left; cursor: pointer; }
.launch__job:hover { border-color: var(--theme-border-control); }
.launch__covers { display: flex; flex-shrink: 0; }
.launch__cover { display: grid; place-items: center; width: 44px; height: 44px; margin-left: -10px; overflow: hidden; border: 2px solid var(--theme-panel); border-radius: 9px; background: #fff; color: var(--theme-text-muted); }
.launch__cover:first-child { margin-left: 0; }
.launch__cover img { width: 100%; height: 100%; object-fit: contain; }
.launch__job-text { display: flex; flex: 1; flex-direction: column; gap: 3px; min-width: 0; }
.launch__job-text b { overflow: hidden; font-size: 14px; text-overflow: ellipsis; white-space: nowrap; }
.launch__job-text small { font-size: 12px; color: var(--theme-text-muted); }
.launch__job-counts { font-size: 12px; color: var(--theme-text-secondary); white-space: nowrap; }
</style>
