<script setup lang="ts">
import { can } from '@/lib/teamAccess'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, ChevronRight, Package, Palette } from 'lucide-vue-next'
import KmPageHead from '../components/km/KmPageHead.vue'
import TeamDenied from '../components/team/TeamDenied.vue'
import { goodsSection, goodsTabs } from '../navigation/goodsTabs'
import BrandKitDialog from './product-launch/BrandKitDialog.vue'
import BrandTemplates from './product-launch/BrandTemplates.vue'
import ImageStyleDialog from './product-launch/ImageStyleDialog.vue'
import LaunchNew from './product-launch/LaunchNew.vue'
import LaunchPlan from './product-launch/LaunchPlan.vue'
import LaunchProgress from './product-launch/LaunchProgress.vue'
import LaunchRecords from './product-launch/LaunchRecords.vue'
import ListingEditor from './product-launch/ListingEditor.vue'
import ListingNew from './product-launch/ListingNew.vue'
import ListingPublish from './product-launch/ListingPublish.vue'
import ProgressPage from './product-launch/ProgressPage.vue'
import { useProgress } from './product-launch/useProgress'
import EditRecords from './product-manage/EditRecords.vue'
import StoreProducts from './product-manage/StoreProducts.vue'
import ProductAnalysis from './product-manage/ProductAnalysis.vue'

/**
 * 商品管理（地址还是 /launch），四个标签在顶栏（navigation/sectionTabs，和「库存补货」排在一起）：
 * - 店铺商品（电脑上默认，?pane=store）：所有店的商品一处查，选中就能换图、改价
 * - 上新（?pane=new）：拖照片 / 从我的款式选 / 贴 1688 链接（?pane=link）；只做图不上架是 ?pane=brand
 * - 进度（?pane=progress，&state= 筛选）：上新和换图一张表，看图、提交。
 *   改资料（?pane=edit&draft=）、发布到店铺（?pane=publish&ids=）、发布计划（?pane=plan）、
 *   历史记录（?pane=records 商品修改，?pane=launches 上新）、一次上新的步骤（?job=）都从这里进
 * - 商品分析（?pane=analysis）
 * 旧地址都能用：classic → 上新并打开「更多设置」，jobs、brand&view=done → 进度。
 * 网页版电脑不在线时没有 listingDrafts / storeProducts：只有上新和进度，在服务器上做。
 */
const { t } = useI18n()
const l = (key: string, params: Record<string, unknown> = {}) => t(`listing.${key}`, params)
const route = useRoute()
const router = useRouter()

const has = (name: string) => typeof window !== 'undefined' && Boolean((window as any).api?.[name])
const hasListing = has('listingDrafts')
const hasStore = has('storeProducts')
/** 限定店铺的成员：做图、一键上新（新建、步骤、发布计划、上新记录）、款式看板还不能用（问规则表） */
const canBrand = has('brandTemplates') && can('brandTemplates.state')
const canLaunch = can('productLaunch.list')

const PANES = ['store', 'new', 'link', 'brand', 'progress', 'edit', 'publish', 'plan', 'records', 'launches', 'analysis'] as const
type Pane = (typeof PANES)[number]
const home: Pane = hasStore ? 'store' : 'new'
const allowed: Record<Pane, boolean> = {
  store: hasStore, analysis: hasStore, records: hasStore,
  new: canLaunch, launches: canLaunch,
  link: hasListing, edit: hasListing, publish: hasListing,
  brand: hasListing && canBrand,
  plan: hasListing && canLaunch,
  progress: canLaunch || canBrand || hasListing,
}
const pane = computed<Pane>(() => {
  const value = String(route.query.pane || '')
  if (value === 'classic') return allowed.new ? 'new' : home
  if (value === 'jobs' || (value === 'brand' && route.query.view === 'done')) return allowed.progress ? 'progress' : home
  const known = (PANES as readonly string[]).includes(value) ? (value as Pane) : home
  if (allowed[known]) return known
  // 上新用不了照片那条路，还能贴 1688 链接
  if (known === 'new' && allowed.link) return 'link'
  if (known === 'records' && allowed.launches) return 'launches'
  if (known === 'launches' && allowed.records) return 'records'
  return allowed[home] ? home : 'progress'
})
const jobId = computed(() => (canLaunch ? String(route.query.job || '') : ''))
const draftId = computed(() => String(route.query.draft || ''))
const listOf = (value: unknown) => String(value || '').split(',').filter(Boolean)
const publishIds = computed(() => listOf(route.query.ids))
const liveIds = computed(() => listOf(route.query.live))
const go = (query: Record<string, string>) => router.push({ query })

const progress = useProgress()
const section = computed(() => goodsSection({ pane: pane.value }))
// 顶栏的标签：有没有店铺商品、数字都从这里写过去
goodsTabs.store = hasStore
watch(progress.open, (value) => { goodsTabs.progress = value || undefined }, { immediate: true })

/** 二级页：标签行下面写清楚在哪，点左边回去 */
const STEPS = [{ pane: 'link', label: 'stepAdd' }, { pane: 'edit', label: 'paneEdit' }, { pane: 'publish', label: 'panePublish' }] as const
const inSteps = computed(() => STEPS.some((step) => step.pane === pane.value))
const subTitle = computed(() => (pane.value === 'brand' ? l('brand.makeOnly') : pane.value === 'plan' ? t('ai.launch.panePlan') : pane.value === 'records' || pane.value === 'launches' ? l('progress.history') : ''))
const back = () => go({ pane: ['link', 'brand'].includes(pane.value) && allowed.new ? 'new' : 'progress' })

/** 商品分析：按款号看下一步，或按商品链接看商品卡 */
const hasBoard = hasStore && Boolean(window.api.productCodes?.board) && can('productCodes.board')
const analysis = ref<'styles' | 'links'>(hasBoard ? 'styles' : 'links')

/* ---- 图片风格：品牌资料、礼盒、模板 ---- */
const styleOpen = ref(false)
const kitOpen = ref(false)
const kit = computed(() => progress.brand.value?.kit)
const brandReady = computed(() => Boolean(kit.value?.updatedAt && kit.value.brandName))
async function kitSaved() {
  kitOpen.value = false
  await progress.load()
  // 做好的图换上新的品牌字，不扣点
  const made = (progress.brand.value?.items || []).filter((item) => item.outputs.length && !['confirm', 'queued', 'running'].includes(item.status)).map((item) => item.id)
  if (made.length) await window.api.brandTemplates.recompose(made).catch(() => undefined)
  void progress.load()
}
function makeOnly() {
  styleOpen.value = false
  void go({ pane: 'brand' })
}
async function started(query: Record<string, string>) {
  await progress.load()
  await go(query)
}

onMounted(async () => {
  if (hasStore) goodsTabs.storeTotal = (await window.api.storeProducts.counts({}).catch(() => null))?.all
})
</script>

<template>
  <TeamDenied v-if="!canLaunch && !hasStore" :denied="{ kind: 'shops' }" />
  <div v-else class="vg-page vg-scope launch" :class="{ 'is-fixed': !jobId && pane === 'store' }" data-testid="product-launch">
    <LaunchProgress v-if="jobId" :key="jobId" :job-id="jobId" @look="go({ pane: 'progress', state: 'look' })" @back="go({ pane: 'progress' })" @again="go({ pane: 'new' })" @listing="go({ pane: 'edit', draft: $event })" @plan="go({ pane: 'plan' })" />

    <template v-else>
      <KmPageHead :icon="Package" :title="l('goods.title')" :desc="hasStore ? l('goods.subtitle') : l('goods.webSubtitle')">
        <div v-if="pane === 'analysis' && hasBoard" class="vg-seg vg-seg--sm">
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': analysis === 'styles' }" :aria-pressed="analysis === 'styles'" data-testid="product-view-styles" @click="analysis = 'styles'">{{ t('shops.sb.byStyle') }}</button>
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': analysis === 'links' }" :aria-pressed="analysis === 'links'" data-testid="product-view-links" @click="analysis = 'links'">{{ t('shops.sb.byLink') }}</button>
        </div>
        <button v-if="canBrand" type="button" class="vg-btn" data-testid="launch-style" @click="styleOpen = true"><Palette :size="16" />{{ l('brand.styleTitle') }}</button>
      </KmPageHead>

      <div v-if="inSteps || subTitle" class="launch__sub">
        <button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" data-testid="launch-back" @click="back"><ArrowLeft :size="15" />{{ l(section === 'new' && allowed.new ? 'tab.new' : 'tab.progress') }}</button>
        <ol v-if="inSteps" class="launch__steps" data-testid="launch-steps">
          <li v-for="(step, index) in STEPS" :key="step.pane">
            <ChevronRight v-if="index" :size="15" class="launch__arrow" />
            <button type="button" class="launch__step" :class="{ 'is-active': pane === step.pane }" :aria-current="pane === step.pane ? 'step' : undefined" :data-testid="`launch-step-${step.pane}`" @click="go({ pane: step.pane })"><i>{{ index + 1 }}</i>{{ l(step.label) }}</button>
          </li>
        </ol>
        <h2 v-else>{{ subTitle }}</h2>
        <div v-if="(pane === 'records' || pane === 'launches') && allowed.records && allowed.launches" class="vg-seg vg-seg--sm" role="group" :aria-label="subTitle">
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': pane === 'records' }" :aria-pressed="pane === 'records'" data-testid="records-edits" @click="go({ pane: 'records' })">{{ l('goods.rec.title') }}</button>
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': pane === 'launches' }" :aria-pressed="pane === 'launches'" data-testid="records-launch" @click="go({ pane: 'launches' })">{{ l('tab.new') }}</button>
        </div>
      </div>

      <StoreProducts v-if="pane === 'store'" :store="progress" :can-brand="canBrand" @started="started({ pane: 'progress' })" @records="go({ pane: 'records' })" @templates="go({ pane: 'brand', live: $event.join(',') })" @kit="kitOpen = true" />
      <LaunchNew v-else-if="pane === 'new'" :brand-ready="brandReady || !canBrand" :gift-box="Boolean(kit?.giftBoxPath)" :can-link="allowed.link" :more="route.query.pane === 'classic'" @created="started(canBrand ? { pane: 'progress' } : { job: $event })" @link="go({ pane: 'link' })" @style="kitOpen = true" />
      <ListingNew v-else-if="pane === 'link'" @created="go({ pane: 'edit', draft: $event[0] || '' })" @classic="go({ pane: 'new' })" />
      <BrandTemplates v-else-if="pane === 'brand'" :store="progress" :live-ids="liveIds" @created="started({ pane: 'progress' })" @kit="kitOpen = true" />
      <ProgressPage v-else-if="pane === 'progress'" :store="progress" @job="go({ job: $event })" @draft="go({ pane: 'edit', draft: $event })" @publish="go({ pane: 'publish', ids: $event.join(',') })" @history="go({ pane: hasStore ? 'records' : 'launches' })" @plan="go({ pane: 'plan' })" @create="go({ pane: 'new' })" />
      <ListingEditor v-else-if="pane === 'edit'" :draft-id="draftId" @select="go({ pane: 'edit', draft: $event })" @publish="go({ pane: 'publish', ids: $event.join(',') })" />
      <ListingPublish v-else-if="pane === 'publish'" :draft-ids="publishIds" @edit="go({ pane: 'edit', draft: $event })" />
      <LaunchPlan v-else-if="pane === 'plan'" @listing="go({ pane: 'edit', draft: $event })" @job="go({ job: $event })" />
      <EditRecords v-else-if="pane === 'records'" />
      <LaunchRecords v-else-if="pane === 'launches'" @job="go({ job: $event })" @draft="go({ pane: 'edit', draft: $event })" @create="go({ pane: 'new' })" />
      <ProductAnalysis v-else :view="analysis" />
    </template>

    <ImageStyleDialog v-if="styleOpen" :store="progress" @close="styleOpen = false" @kit="kitOpen = true" @make="makeOnly" />
    <BrandKitDialog v-if="kitOpen && kit" :kit="kit" @close="kitOpen = false" @saved="kitSaved" />
  </div>
</template>

<style scoped>
.launch { display: flex; flex-direction: column; gap: 14px; min-height: 100%; }
/* 店铺商品：页面不滚，只有列表自己滚 */
.launch.is-fixed { height: 100%; min-height: 560px; }
.launch__sub { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; }
.launch__sub h2 { margin: 0; color: var(--km-text); font-size: 16px; font-weight: 600; }
.launch__sub > .vg-seg { margin-left: auto; }
.launch__steps { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0; padding: 0; list-style: none; }
.launch__steps li { display: flex; align-items: center; gap: 8px; }
.launch__arrow { color: var(--km-muted); }
.launch__step { display: inline-flex; align-items: center; gap: 8px; height: var(--km-control-md); padding: 0 14px 0 8px; border: 1px solid transparent; border-radius: var(--km-radius-md); background: transparent; color: var(--km-muted); font: inherit; font-size: 13px; cursor: pointer; }
.launch__step i { display: grid; place-items: center; width: 22px; height: 22px; border-radius: var(--km-radius-sm); background: var(--km-raised); font-size: 12px; font-style: normal; font-weight: 600; }
.launch__step:hover { background: var(--km-hover); color: var(--km-text); }
.launch__step.is-active { border-color: var(--km-brand); background: color-mix(in srgb, var(--km-brand) 12%, transparent); color: var(--km-text); font-weight: 600; }
.launch__step.is-active i { background: var(--km-brand); color: var(--km-ink); }
</style>
