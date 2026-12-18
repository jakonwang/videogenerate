<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { CalendarClock, ChartColumn, ChevronRight, History, LayoutTemplate, Package, PackagePlus, Plus, Store } from 'lucide-vue-next'
import LaunchNew from './product-launch/LaunchNew.vue'
import LaunchRecords from './product-launch/LaunchRecords.vue'
import LaunchProgress from './product-launch/LaunchProgress.vue'
import LaunchPlan from './product-launch/LaunchPlan.vue'
import ListingNew from './product-launch/ListingNew.vue'
import ListingEditor from './product-launch/ListingEditor.vue'
import ListingPublish from './product-launch/ListingPublish.vue'
import BrandTemplates from './product-launch/BrandTemplates.vue'
import EditRecords from './product-manage/EditRecords.vue'
import StoreProducts from './product-manage/StoreProducts.vue'
import ProductAnalysis from './product-manage/ProductAnalysis.vue'
import type { ListingDraftView } from '../../../../shared/listingDraft'

/**
 * 商品管理（地址还是 /launch，旧入口都能用）：
 * - 店铺商品（电脑上默认）：所有店的商品一处查、认同款、带去换图（?pane=store）
 * - 商品分析：按款号 / 按商品链接（?pane=analysis，原来在「店铺管理」里）
 * - 上新，三步：① 添加商品（粘贴 1688 链接，?pane=new）→ ② 编辑资料（?pane=edit&draft=）→ ③ 发布到店铺（?pane=publish&ids=）
 *   第 ① 步也能改用白底图 / 商品库：出图 + 各国文案 + 视频（?pane=classic，?job= 看进度），那条路没有后面两步
 * - 批量做图：选商品 + 选场景模板 → 批量出整套主图和详情图 → 放进上架草稿，或换到在售商品（?pane=brand，&view=done 看做好的图）
 * - 发布计划：一键上新自动发的视频和商品排队情况（?pane=plan，只有电脑端）
 * - 记录：商品修改（?pane=records）和上新（?pane=jobs）
 * 网页版没有 listingDrafts（发布要用电脑上登录的店铺）：只留原来的流程
 */
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`ai.launch.${key}`, params)
const l = (key: string, params: Record<string, unknown> = {}) => t(`listing.${key}`, params)
const route = useRoute()
const router = useRouter()

const hasListing = typeof window !== 'undefined' && Boolean((window as any).api?.listingDrafts)
const jobId = computed(() => String(route.query.job || ''))
const hasStore = typeof window !== 'undefined' && Boolean((window as any).api?.storeProducts)
const PANES = ['store', 'analysis', 'new', 'classic', 'brand', 'plan', 'edit', 'publish', 'records', 'jobs'] as const
const pane = computed(() => {
  const value = String(route.query.pane || '')
  const known = (PANES as readonly string[]).includes(value) ? value : hasStore ? 'store' : 'new'
  if (!hasStore && (known === 'store' || known === 'analysis' || known === 'records')) return 'classic'
  if (!hasListing && (known === 'new' || known === 'brand' || known === 'plan' || known === 'edit' || known === 'publish')) return 'classic'
  return known
})
const draftId = computed(() => String(route.query.draft || ''))
const publishIds = computed(() => String(route.query.ids || '').split(',').filter(Boolean))
/** 上面高亮哪个标签：上新的几步算一个，两种记录算一个 */
const section = computed(() => {
  if (['new', 'classic', 'edit', 'publish'].includes(pane.value)) return 'launch'
  return pane.value === 'jobs' ? 'records' : pane.value
})
const STEPS = [{ pane: 'new', label: 'stepAdd' }, { pane: 'edit', label: 'paneEdit' }, { pane: 'publish', label: 'panePublish' }]
const drafts = ref<ListingDraftView[]>([])
/** 从店铺商品带去换图的商品，进了品牌模板就用掉 */
const swapIds = ref<string[]>([])
function swap(ids: string[]) {
  swapIds.value = ids
  void go({ pane: 'brand' })
}
/** 还没发到任何店铺的草稿，数字显示在「上新」上 */
const unpublished = computed(() => drafts.value.filter((draft) => draft.status !== 'published'))
async function loadDrafts() {
  if (hasListing) drafts.value = await window.api.listingDrafts.list().catch(() => drafts.value)
}
const go = (query: Record<string, string>) => router.push({ query })

/** 点「上新」：有没发布的草稿就接着编辑，没有就从添加商品开始 */
async function openLaunch() {
  if (!hasListing) return go({ pane: 'classic' })
  await loadDrafts()
  const next = unpublished.value[0]
  return go(next ? { pane: 'edit', draft: next.id } : { pane: 'new' })
}

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  void loadDrafts()
  // 编辑、删除、发布都会改变没发布的数量
  timer = setInterval(() => { if (section.value === 'launch') void loadDrafts() }, 5_000)
})
onUnmounted(() => clearInterval(timer))
watch(() => route.query, loadDrafts)
</script>

<template>
  <div class="vg-page vg-scope launch" :class="{ 'is-fixed': !jobId && pane === 'store' }" data-testid="product-launch">
    <LaunchProgress v-if="jobId" :key="jobId" :job-id="jobId" @back="go({ pane: 'jobs' })" @again="go({ pane: 'classic' })" @listing="go({ pane: 'edit', draft: $event })" @plan="go({ pane: 'plan' })" />

    <template v-else>
      <header class="vg-page-head">
        <span class="vg-page-head__icon"><Package :size="20" /></span>
        <div class="vg-page-head__text">
          <h1>{{ l('goods.title') }}</h1>
          <p>{{ pane === 'classic' ? k('subtitle') : section === 'launch' ? l('subtitle') : hasStore ? l('goods.subtitle') : l('goods.webSubtitle') }}</p>
        </div>
        <div v-if="hasStore" class="vg-page-head__actions"><button type="button" class="vg-btn vg-btn--primary" data-testid="launch-new" @click="go({ pane: 'new' })"><Plus :size="15" />{{ k('paneNew') }}</button></div>
      </header>

      <nav class="gs-tabs" :aria-label="l('goods.title')">
        <template v-if="hasStore">
          <button type="button" class="gs-tab" :class="{ 'is-active': section === 'store' }" data-testid="launch-store" @click="go({})"><Store :size="15" />{{ l('goods.paneStore') }}</button>
          <button type="button" class="gs-tab" :class="{ 'is-active': section === 'analysis' }" data-testid="launch-analysis" @click="go({ pane: 'analysis' })"><ChartColumn :size="15" />{{ l('goods.paneAnalysis') }}</button>
        </template>
        <button type="button" class="gs-tab" :class="{ 'is-active': section === 'launch' }" data-testid="launch-flow" @click="openLaunch"><PackagePlus :size="15" />{{ k('paneLaunch') }}<span v-if="unpublished.length" class="vg-count">{{ unpublished.length }}</span></button>
        <button v-if="hasListing" type="button" class="gs-tab" :class="{ 'is-active': section === 'brand' }" data-testid="launch-brand" @click="go({ pane: 'brand' })"><LayoutTemplate :size="15" />{{ l('paneBrand') }}</button>
        <button v-if="hasListing" type="button" class="gs-tab" :class="{ 'is-active': section === 'plan' }" data-testid="launch-plan-tab" @click="go({ pane: 'plan' })"><CalendarClock :size="15" />{{ k('panePlan') }}</button>
        <button type="button" class="gs-tab" :class="{ 'is-active': section === 'records' }" data-testid="launch-records" @click="go({ pane: hasStore ? 'records' : 'jobs' })"><History :size="15" />{{ k('paneJobs') }}</button>
      </nav>

      <ol v-if="section === 'launch' && pane !== 'classic'" class="launch__steps" data-testid="launch-steps">
        <li v-for="(step, index) in STEPS" :key="step.pane">
          <ChevronRight v-if="index" :size="15" class="launch__arrow" />
          <button type="button" class="launch__step" :class="{ 'is-active': pane === step.pane }" :aria-current="pane === step.pane ? 'step' : undefined" :data-testid="`launch-step-${step.pane}`" @click="go({ pane: step.pane })"><i>{{ index + 1 }}</i>{{ l(step.label) }}</button>
        </li>
      </ol>
      <div v-if="section === 'records' && hasStore" class="vg-seg vg-seg--sm launch__seg" role="tablist" :aria-label="k('paneJobs')">
        <button type="button" role="tab" class="vg-seg__btn" :class="{ 'is-active': pane === 'records' }" :aria-selected="pane === 'records'" data-testid="records-edits" @click="go({ pane: 'records' })">{{ l('goods.rec.title') }}</button>
        <button type="button" role="tab" class="vg-seg__btn" :class="{ 'is-active': pane === 'jobs' }" :aria-selected="pane === 'jobs'" data-testid="records-launch" @click="go({ pane: 'jobs' })">{{ k('paneLaunch') }}</button>
      </div>

      <StoreProducts v-if="pane === 'store'" @swap="swap" @records="go({ pane: 'records' })" />
      <EditRecords v-else-if="pane === 'records'" />
      <ProductAnalysis v-else-if="pane === 'analysis'" />
      <ListingNew v-else-if="pane === 'new'" @created="go({ pane: 'edit', draft: $event[0] || '' })" @classic="go({ pane: 'classic' })" />
      <template v-else-if="pane === 'classic'">
        <button v-if="hasListing" type="button" class="vg-btn vg-btn--ghost vg-btn--sm launch__back" @click="go({ pane: 'new' })">{{ l('back1688') }}</button>
        <LaunchNew @created="go({ job: $event })" />
      </template>
      <BrandTemplates v-else-if="pane === 'brand'" :live-ids="swapIds" @used="swapIds = []" :view="route.query.view === 'done' ? 'done' : 'new'" @view="go($event === 'done' ? { pane: 'brand', view: 'done' } : { pane: 'brand' })" @editor="go({ pane: 'edit', draft: $event })" />
      <LaunchPlan v-else-if="pane === 'plan'" @listing="go({ pane: 'edit', draft: $event })" @job="go({ job: $event })" />
      <ListingEditor v-else-if="pane === 'edit'" :draft-id="draftId" @select="go({ pane: 'edit', draft: $event })" @publish="go({ pane: 'publish', ids: $event.join(',') })" />
      <ListingPublish v-else-if="pane === 'publish'" :draft-ids="publishIds" @edit="go({ pane: 'edit', draft: $event })" />

      <LaunchRecords v-else @job="go({ job: $event })" @draft="go({ pane: 'edit', draft: $event })" @create="go({ pane: hasListing ? 'new' : 'classic' })" />
    </template>
  </div>
</template>

<style scoped>
.launch { display: flex; flex-direction: column; gap: 14px; min-height: 100%; }
/* 店铺商品：页面不滚，只有列表自己滚 */
.launch.is-fixed { height: 100%; min-height: 560px; }
.launch__back { align-self: flex-start; }
.launch__steps { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0; padding: 0; list-style: none; }
.launch__steps li { display: flex; align-items: center; gap: 8px; }
.launch__arrow { color: var(--theme-text-muted); }
.launch__step { display: inline-flex; align-items: center; gap: 8px; height: 34px; padding: 0 14px 0 7px; border: 1px solid var(--theme-border); border-radius: 999px; background: transparent; color: var(--theme-text-secondary); font: inherit; font-size: 13px; cursor: pointer; }
.launch__step i { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--theme-control-hover); font-size: 12px; font-style: normal; font-weight: 600; }
.launch__step:hover { color: var(--theme-text); border-color: var(--theme-border-control); }
.launch__step.is-active { border-color: var(--theme-accent); background: var(--theme-accent-soft); color: var(--theme-text); font-weight: 600; }
.launch__step.is-active i { background: var(--theme-accent); color: var(--theme-on-accent-strong); }
.launch__seg { align-self: flex-start; }
</style>
