<script setup lang="ts">
import { can } from '@/lib/teamAccess'
import { computed, onMounted, ref, watch } from 'vue'
import { useVisiblePolling } from '@/composables/useVisiblePolling'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { ChevronRight, Package, Plus } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'
import KmPageHead from '../components/km/KmPageHead.vue'
import TeamDenied from '../components/team/TeamDenied.vue'
import KmTabs, { type KmTab } from '../components/km/KmTabs.vue'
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
/** 限定店铺的成员：批量做图、一键上新（新建、进度、发布计划、上新记录）、款式看板还不能用（问规则表） */
const canBrand = can('brandTemplates.state')
const canLaunch = can('productLaunch.list')
const jobId = computed(() => (canLaunch ? String(route.query.job || '') : ''))
const hasStore = typeof window !== 'undefined' && Boolean((window as any).api?.storeProducts)
const PANES = ['store', 'analysis', 'new', 'classic', 'brand', 'plan', 'edit', 'publish', 'records', 'jobs'] as const
const pane = computed(() => {
  const value = String(route.query.pane || '')
  const known = (PANES as readonly string[]).includes(value) ? value : hasStore ? 'store' : 'new'
  if (!hasStore && (known === 'store' || known === 'analysis' || known === 'records')) return 'classic'
  if (!hasListing && (known === 'new' || known === 'brand' || known === 'plan' || known === 'edit' || known === 'publish')) return 'classic'
  if ((known === 'brand' && !canBrand) || (known === 'plan' && !canLaunch) || (known === 'classic' && !canLaunch)) return hasStore ? 'store' : 'new'
  if (known === 'jobs' && !canLaunch) return hasStore ? 'records' : 'new'
  return known
})
const draftId = computed(() => String(route.query.draft || ''))
const publishIds = computed(() => String(route.query.ids || '').split(',').filter(Boolean))
/** 上面高亮哪个标签：上新的几步算一个，两种记录算一个 */
const section = computed(() => {
  if (['new', 'classic', 'edit', 'publish'].includes(pane.value)) return 'launch'
  return pane.value === 'jobs' ? 'records' : pane.value
})
const desc = computed(() => {
  if (pane.value === 'classic') return k('subtitle')
  if (section.value === 'launch') return l('subtitle')
  if (section.value === 'brand') return ut('k_lay_goods_brand_desc')
  if (section.value === 'plan') return k('planSub')
  return hasStore ? l('goods.subtitle') : l('goods.webSubtitle')
})
const tabs = computed<KmTab[]>(() => [
  ...(hasStore ? [{ key: 'store', label: l('goods.paneStore'), testid: 'launch-store' }, { key: 'analysis', label: l('goods.paneAnalysis'), testid: 'launch-analysis' }] : []),
  { key: 'launch', label: k('paneLaunch'), count: unpublished.value.length || undefined, testid: 'launch-flow' },
  ...(hasListing && canBrand ? [{ key: 'brand', label: l('paneBrand'), testid: 'launch-brand' }] : []),
  ...(hasListing && canLaunch ? [{ key: 'plan', label: k('panePlan'), testid: 'launch-plan-tab' }] : []),
  { key: 'records', label: k('paneJobs'), testid: 'launch-records' },
])
function openTab(key: string) {
  if (key === 'launch') return openLaunch()
  if (key === 'store') return go({})
  return go({ pane: key === 'records' && !hasStore ? 'jobs' : key })
}
const brandDone = computed(() => route.query.view === 'done')
const brandCount = ref(0)
/** 商品分析：按款号看下一步，或按商品链接看商品卡 */
const hasBoard = typeof window !== 'undefined' && Boolean((window as any).api?.productCodes?.board) && can('productCodes.board')
const analysis = ref<'styles' | 'links'>(hasBoard ? 'styles' : 'links')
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

const draftsBusy = computed(() => drafts.value.some((draft) => draft.status === 'running' || draft.publishes.some((entry) => entry.status === 'queued' || entry.status === 'running')))
onMounted(() => void loadDrafts())
// 编辑、删除、发布都会改变没发布的数量；没有在采集、在发布的就慢慢看
useVisiblePolling(loadDrafts, { interval: () => (draftsBusy.value ? 5_000 : 15_000), enabled: () => hasListing && section.value === 'launch' && !jobId.value })
watch(() => route.query, loadDrafts)
</script>

<template>
  <TeamDenied v-if="!canLaunch && !hasStore" :denied="{ kind: 'shops' }" />
  <div v-else class="vg-page vg-scope launch" :class="{ 'is-fixed': !jobId && pane === 'store' }" data-testid="product-launch">
    <LaunchProgress v-if="jobId" :key="jobId" :job-id="jobId" @back="go({ pane: 'jobs' })" @again="go({ pane: 'classic' })" @listing="go({ pane: 'edit', draft: $event })" @plan="go({ pane: 'plan' })" />

    <template v-else>
      <KmPageHead :icon="Package" :title="l('goods.title')" :desc="desc">
        <button v-if="hasStore && section !== 'launch'" type="button" class="vg-btn" :class="{ 'vg-btn--primary': pane === 'store' }" data-testid="launch-new" @click="go({ pane: 'new' })"><Plus :size="15" />{{ k('paneNew') }}</button>
      </KmPageHead>

      <KmTabs :model-value="section" :items="tabs" :aria-label="l('goods.title')" @update:model-value="openTab">
        <div v-if="section === 'brand'" class="vg-seg vg-seg--sm">
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': !brandDone }" :aria-pressed="!brandDone" data-testid="brand-view-new" @click="go({ pane: 'brand' })">{{ l('brand.viewNew') }}</button>
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': brandDone }" :aria-pressed="brandDone" data-testid="brand-view-done" @click="go({ pane: 'brand', view: 'done' })">{{ l('brand.viewDone') }}<span v-if="brandCount" class="vg-count">{{ brandCount }}</span></button>
        </div>
        <div v-else-if="section === 'analysis' && hasBoard" class="vg-seg vg-seg--sm">
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': analysis === 'styles' }" :aria-pressed="analysis === 'styles'" data-testid="product-view-styles" @click="analysis = 'styles'">{{ t('shops.sb.byStyle') }}</button>
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': analysis === 'links' }" :aria-pressed="analysis === 'links'" data-testid="product-view-links" @click="analysis = 'links'">{{ t('shops.sb.byLink') }}</button>
        </div>
        <div v-else-if="section === 'records' && hasStore && canLaunch" class="vg-seg vg-seg--sm" role="group" :aria-label="k('paneJobs')">
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': pane === 'records' }" :aria-pressed="pane === 'records'" data-testid="records-edits" @click="go({ pane: 'records' })">{{ l('goods.rec.title') }}</button>
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': pane === 'jobs' }" :aria-pressed="pane === 'jobs'" data-testid="records-launch" @click="go({ pane: 'jobs' })">{{ k('paneLaunch') }}</button>
        </div>
      </KmTabs>

      <ol v-if="section === 'launch' && pane !== 'classic'" class="launch__steps" data-testid="launch-steps">
        <li v-for="(step, index) in STEPS" :key="step.pane">
          <ChevronRight v-if="index" :size="15" class="launch__arrow" />
          <button type="button" class="launch__step" :class="{ 'is-active': pane === step.pane }" :aria-current="pane === step.pane ? 'step' : undefined" :data-testid="`launch-step-${step.pane}`" @click="go({ pane: step.pane })"><i>{{ index + 1 }}</i>{{ l(step.label) }}</button>
        </li>
      </ol>

      <StoreProducts v-if="pane === 'store'" @swap="swap" @records="go({ pane: 'records' })" />
      <EditRecords v-else-if="pane === 'records'" />
      <ProductAnalysis v-else-if="pane === 'analysis'" :view="analysis" />
      <ListingNew v-else-if="pane === 'new'" @created="go({ pane: 'edit', draft: $event[0] || '' })" @classic="go({ pane: 'classic' })" />
      <template v-else-if="pane === 'classic'">
        <button v-if="hasListing" type="button" class="vg-btn vg-btn--ghost vg-btn--sm launch__back" @click="go({ pane: 'new' })">{{ l('back1688') }}</button>
        <LaunchNew @created="go({ job: $event })" />
      </template>
      <BrandTemplates v-else-if="pane === 'brand'" :live-ids="swapIds" @used="swapIds = []" :view="brandDone ? 'done' : 'new'" @count="brandCount = $event" @view="go($event === 'done' ? { pane: 'brand', view: 'done' } : { pane: 'brand' })" @editor="go({ pane: 'edit', draft: $event })" />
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
.launch__arrow { color: var(--km-muted); }
.launch__step { display: inline-flex; align-items: center; gap: 8px; height: var(--km-control-md); padding: 0 14px 0 8px; border: 1px solid transparent; border-radius: var(--km-radius-md); background: transparent; color: var(--km-muted); font: inherit; font-size: 13px; cursor: pointer; }
.launch__step i { display: grid; place-items: center; width: 22px; height: 22px; border-radius: var(--km-radius-sm); background: var(--km-raised); font-size: 12px; font-style: normal; font-weight: 600; }
.launch__step:hover { background: var(--km-hover); color: var(--km-text); }
.launch__step.is-active { border-color: var(--km-brand); background: color-mix(in srgb, var(--km-brand) 12%, transparent); color: var(--km-text); font-weight: 600; }
.launch__step.is-active i { background: var(--km-brand); color: var(--km-ink); }
</style>
