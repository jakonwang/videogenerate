<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, CircleAlert, CircleCheck, Gift, ImagePlus, LoaderCircle, Package, PenLine, Plus, Sparkles, Trash2, X } from 'lucide-vue-next'
import { ut } from '@/lib/uiText'
import ProductSelectDialog from '@/ui/components/ProductSelectDialog.vue'
import { thumbnailUrl } from '@/lib/localMedia'
import BrandLivePicker from './BrandLivePicker.vue'
import BrandSceneDialog from './BrandSceneDialog.vue'
import { brandDemo } from './brandDemos'
import { BRAND_MAX_COVERS, BRAND_MAX_ITEMS, BRAND_SHOTS, brandImagesPerProduct, type BrandLiveRow, type BrandShot, type BrandTemplate } from '../../../../../shared/brandTemplates'
import { messageOf, type ProgressStore } from './useProgress'
import type { ListingDraftView } from '../../../../../shared/listingDraft'
import { SHOP_MARKET_CODES, type ShopMarket } from '../../../../../shared/shopMarket'

/** 商品管理 · 只做图：选商品 → 选模板 → 出整套主图和详情图，不上架。做好的图在「进度」里看、导出、放进草稿或换到店铺 */
const props = defineProps<{ store: ProgressStore; /** 地址里带过来要换图的在售商品 */ liveIds?: string[] }>()
const emit = defineEmits<{ created: []; kit: [] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.brand.${key}`, params)

type Pick = { key: string; draftId?: string; productId?: string; live?: { shopKey: string; productId: string }; path: string; name: string; facts: string }
type Product = { id: string; name: string; coverImagePath?: string; images?: Array<{ filePath: string; isCover?: boolean }> }

const state = props.store.brand
const drafts = ref<ListingDraftView[]>([])
const products = ref<Product[]>([])
const picks = ref<Pick[]>([])
const SOURCES = [{ key: 'draft', label: 'fromDraft' }, { key: 'live', label: 'fromLive' }, { key: 'upload', label: 'fromUpload' }, { key: 'library', label: 'fromLibrary' }] as const
const source = ref<(typeof SOURCES)[number]['key']>('draft')
const byFile = computed(() => source.value === 'upload' || source.value === 'library')
const pickerOpen = ref(false)
/** 图上的字用哪个国家的语言；草稿和在售商品按它自己的国家，不用选 */
const market = ref<ShopMarket>('VN')
const regions = ref<string[]>([])
const marketChoices = computed(() => SHOP_MARKET_CODES.filter((code) => regions.value.includes(code)))
const needMarket = computed(() => marketChoices.value.length > 1 && (byFile.value || picks.value.some((pick) => !pick.draftId && !pick.live)))
const sceneOpen = ref(false)
const livePicker = ref<InstanceType<typeof BrandLivePicker> | null>(null)
const templateIds = ref<string[]>(['life'])
const shots = ref<BrandShot[]>([...BRAND_SHOTS])
const giftBox = ref(false)
const busy = ref('')
const error = ref('')
const notice = ref('')
const points = ref<number | null>(null)

const kit = computed(() => state.value?.kit || null)
const kitReady = computed(() => Boolean(kit.value?.updatedAt && kit.value.brandName))
const templates = computed(() => state.value?.templates || [])
const usableDrafts = computed(() => drafts.value.filter((draft) => draft.status !== 'running' && draft.sourceImages.length))
const perProduct = computed(() => brandImagesPerProduct(templateIds.value, shots.value, giftBox.value && Boolean(kit.value?.giftBoxPath)))
const total = computed(() => perProduct.value * picks.value.length)
const blocked = computed(() => (!picks.value.length ? k('needProduct') : !templateIds.value.length ? k('needTemplate') : ''))

const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value))
const templateName = (template: BrandTemplate | undefined) => (template ? template.name || k(`template.${template.id}`) : k('templateGone'))
const templateImage = (template: BrandTemplate) => (template.scenePath ? thumbnailUrl(template.scenePath, 260) : brandDemo(template.id))

async function load() {
  await props.store.load()
  if (!state.value) return
  const known = new Set(templates.value.map((template) => template.id))
  templateIds.value = templateIds.value.filter((id) => known.has(id))
}

async function act(name: string, work: () => Promise<unknown>) {
  if (busy.value) return
  busy.value = name
  error.value = ''
  notice.value = ''
  try {
    await work()
    await load()
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    busy.value = ''
  }
}

/* ---- 选商品 ---- */
let seq = 0
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i
const baseName = (path: string) => (path.split(/[\\/]/).pop() || '').replace(/\.[^.]+$/, '')
const coverOf = (product: Product) => product.coverImagePath || product.images?.find((image) => image.isCover)?.filePath || product.images?.[0]?.filePath || ''

function add(entries: Array<Omit<Pick, 'key'>>) {
  const room = Math.max(0, BRAND_MAX_ITEMS - picks.value.length)
  if (entries.length > room) error.value = k('tooMany', { max: BRAND_MAX_ITEMS })
  picks.value.push(...entries.slice(0, room).map((entry) => ({ ...entry, key: `b${(seq += 1)}` })))
}
function toggleDraft(draft: ListingDraftView) {
  error.value = ''
  const at = picks.value.findIndex((pick) => pick.draftId === draft.id)
  if (at >= 0) picks.value.splice(at, 1)
  else add([{ draftId: draft.id, path: draft.sourceImages[0], name: draft.source.title || draft.title, facts: '' }])
}
function addUploads(paths: string[]) {
  error.value = ''
  const images = paths.filter((path) => IMAGE_EXT.test(path))
  if (paths.length && !images.length) error.value = k('onlyImages')
  add(images.map((path) => ({ path, name: baseName(path), facts: '' })))
}
async function pickImages() {
  addUploads(((await window.api.pickFiles({ title: k('pickImages'), filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }], multiple: true })) as string[]) || [])
}
function onDrop(event: DragEvent) {
  addUploads(Array.from(event.dataTransfer?.files || []).map((file) => window.api.getPathForFile(file)).filter(Boolean))
}
function pickProducts(ids: string[]) {
  pickerOpen.value = false
  error.value = ''
  picks.value = picks.value.filter((pick) => !pick.productId || ids.includes(pick.productId))
  const have = new Set(picks.value.map((pick) => pick.productId))
  add(ids.filter((id) => !have.has(id)).flatMap((id) => products.value.filter((product) => product.id === id)).map((product) => ({ productId: product.id, path: coverOf(product), name: product.name, facts: '' })))
}

function toggleLive({ shopKey, row }: { shopKey: string; row: BrandLiveRow }) {
  error.value = ''
  const at = picks.value.findIndex((pick) => pick.live?.productId === row.productId)
  if (at >= 0) picks.value.splice(at, 1)
  else add([{ live: { shopKey, productId: row.productId }, path: row.thumb, name: row.name.slice(0, 60), facts: '' }])
}
/** 店铺商品页带过来的：缺必填资料、有没提交完的修改的换不了，说明白留在原处 */
async function takeLive(ids: string[]) {
  source.value = 'live'
  const rows = await window.api.storeProducts.get(ids).catch(() => [])
  const shops = new Set((await window.api.brandTemplates.liveShops().catch(() => [])).map((shop) => shop.shopKey))
  const usable = rows.filter((row) => shops.has(row.shopKey) && row.status === 'live' && !row.missing?.length && !row.revision)
  add(usable.map((row) => ({ live: { shopKey: row.shopKey, productId: row.productId }, path: row.image?.thumb || row.images[0]?.thumb || '', name: row.title.slice(0, 60), facts: '' })))
  if (usable.length < ids.length) error.value = k('live.leftOut', { count: ids.length - usable.length })
}
async function restoreLive(target: { shopKey: string; productId: string }, name: string) {
  if (!(await askConfirm(k('live.restoreConfirm', { name })))) return
  void act('restore', async () => {
    await window.api.brandTemplates.restoreLive({ shopKey: target.shopKey, productId: target.productId })
    notice.value = k('live.restored')
    void livePicker.value?.reload()
  })
}

/* ---- 模板 ---- */
function toggleTemplate(id: string) {
  error.value = ''
  if (templateIds.value.includes(id)) templateIds.value = templateIds.value.filter((item) => item !== id)
  else if (templateIds.value.length >= BRAND_MAX_COVERS) error.value = k('tooManyTemplates', { max: BRAND_MAX_COVERS })
  else templateIds.value = [...templateIds.value, id]
}
function toggleShot(shot: BrandShot) {
  if (shot === 'cover') return
  shots.value = shots.value.includes(shot) ? shots.value.filter((item) => item !== shot) : [...shots.value, shot]
}
async function removeTemplate(template: BrandTemplate) {
  if (!(await askConfirm(k('removeTemplateConfirm', { name: template.name || '' }), { danger: true }))) return
  await act('template', () => window.api.brandTemplates.removeTemplate(template.id))
}
function onSceneCreated(id: string) {
  sceneOpen.value = false
  if (templateIds.value.length < BRAND_MAX_COVERS) templateIds.value = [...templateIds.value, id]
  void load()
}

const start = () =>
  act('start', async () => {
    await window.api.brandTemplates.create(plain({
      items: picks.value.map((pick) => ({ draftId: pick.draftId, productId: pick.productId, live: pick.live, imagePaths: pick.draftId || pick.productId || pick.live ? undefined : [pick.path], name: pick.name, facts: pick.facts })),
      templateIds: templateIds.value,
      shots: shots.value,
      giftBox: giftBox.value && Boolean(kit.value?.giftBoxPath),
      market: market.value,
    }))
    picks.value = []
    emit('created')
  })

onMounted(async () => {
  const [, rows, library, pricing, shops] = await Promise.all([
    load().catch((cause) => { error.value = messageOf(cause) }),
    window.api.listingDrafts.list().catch(() => []),
    window.api.products.list().catch(() => []),
    window.api.cloud.pricing().catch(() => null),
    window.api.listingDrafts.shops().catch(() => []),
  ])
  regions.value = shops.map((shop) => shop.region)
  if (marketChoices.value.length && !marketChoices.value.includes(market.value)) market.value = marketChoices.value[0]
  drafts.value = rows
  products.value = Array.isArray(library) ? library : []
  if (!usableDrafts.value.length) source.value = 'upload'
  if (props.liveIds?.length) await takeLive([...props.liveIds])
  giftBox.value = Boolean(kit.value?.giftBoxPath)
  if (pricing?.ok) points.value = pricing.models.find((model) => model.capability === 'image' && model.enabled && model.model === state.value?.imageModel)?.points ?? pricing.defaults.points.image
})
/** 填好品牌资料回来，礼盒照片可能刚放上 */
watch(() => kit.value?.giftBoxPath, (path) => { giftBox.value = Boolean(path) })
</script>

<template>
  <div class="brt" data-testid="brand-templates">
    <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('close')" @click="error = ''"><X :size="14" /></button></div>
    <div v-if="notice" class="vg-notice vg-notice--success" role="status"><Check :size="14" /><span>{{ notice }}</span></div>

      <section class="vg-card brt__card">
        <div class="brt__step"><h2>1 {{ k('step1') }}</h2><p>{{ k('selected', { count: picks.length }) }} · {{ k('step1Hint', { max: BRAND_MAX_ITEMS }) }}</p>
          <div class="vg-seg vg-seg--sm" role="group" :aria-label="k('step1')">
            <button v-for="item in SOURCES" :key="item.key" type="button" class="vg-seg__btn" :class="{ 'is-active': source === item.key }" :aria-pressed="source === item.key" :data-testid="`brand-source-${item.key}`" @click="source = item.key">{{ k(item.label) }}</button>
          </div>
        </div>
        <label v-if="needMarket" class="brt__market"><span>{{ k('textLang') }}</span><select v-model="market" class="vg-select vg-select--sm" data-testid="brand-market"><option v-for="code in marketChoices" :key="code" :value="code">{{ t(`ai.launch.market.${code}`) }} · {{ t(`ai.launch.lang.${code}`) }}</option></select></label>
        <div v-if="source === 'draft'" class="brt__drafts">
          <button v-for="draft in usableDrafts" :key="draft.id" type="button" class="brt__draft" :class="{ 'is-on': picks.some((pick) => pick.draftId === draft.id) }" :title="draft.source.title" @click="toggleDraft(draft)">
            <img :src="thumbnailUrl(draft.sourceImages[0], 120)" alt="" /><span>{{ draft.source.title || draft.title }}</span><em><Check :size="11" /></em>
          </button>
          <p v-if="!usableDrafts.length" class="brt__empty">{{ k('noDrafts') }}</p>
        </div>
        <BrandLivePicker v-else-if="source === 'live'" ref="livePicker" :picked="picks.flatMap((pick) => (pick.live ? [pick.live.productId] : []))" :busy="Boolean(busy)" @toggle="toggleLive" @restore="restoreLive({ shopKey: $event.shopKey, productId: $event.row.productId }, $event.row.name)" />
        <ul v-if="picks.length || byFile" class="brt__picks" @dragover.prevent @drop.prevent="onDrop">
          <li v-for="pick in picks" :key="pick.key">
            <img v-if="pick.path" :src="pick.live ? pick.path : thumbnailUrl(pick.path, 160)" alt="" />
            <span class="brt__pick">
              <span><input v-model="pick.name" class="vg-input vg-input--sm" :placeholder="k('name')" :aria-label="k('name')" maxlength="60" /><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('remove')" :title="k('remove')" @click="picks = picks.filter((item) => item.key !== pick.key)"><X :size="14" /></button></span>
              <input v-model="pick.facts" class="vg-input vg-input--sm" :placeholder="k(pick.live ? 'live.facts' : pick.draftId ? 'factsDraft' : 'factsPlaceholder')" :aria-label="k('facts')" maxlength="300" />
            </span>
          </li>
        </ul>
        <button v-if="byFile" type="button" class="brt__drop" :class="{ 'is-wide': !picks.length }" @dragover.prevent @drop.prevent="onDrop" @click="source === 'upload' ? pickImages() : (pickerOpen = true)">
          <component :is="source === 'upload' ? ImagePlus : Package" :size="18" /><b>{{ k(source === 'upload' ? 'pickImages' : 'pickProducts') }}</b><small>{{ k(source === 'upload' ? 'dropHint' : 'libraryHint') }}</small>
        </button>
      </section>

      <section class="vg-card brt__card">
        <div class="brt__step"><h2>2 {{ k('step2') }}</h2><p>{{ k('step2Hint', { max: BRAND_MAX_COVERS }) }}</p></div>
        <div class="brt__templates">
          <div v-for="template in templates" :key="template.id" class="brt__template" :class="{ 'is-on': templateIds.includes(template.id) }">
            <button type="button" class="brt__template-pick" :aria-pressed="templateIds.includes(template.id)" :data-testid="`brand-template-${template.id}`" @click="toggleTemplate(template.id)">
              <span class="brt__cover"><img :src="templateImage(template)" alt="" /><i v-if="templateIds.includes(template.id)">{{ templateIds.indexOf(template.id) === 0 ? k('mainTemplate') : k('altTemplate', { n: templateIds.indexOf(template.id) + 1 }) }}</i></span>
              <b>{{ templateName(template) }}</b><small>{{ template.builtin ? k(`templateFor.${template.id}`) : k('mine') }}</small>
            </button>
            <button v-if="!template.builtin" type="button" class="vg-icon-btn vg-icon-btn--sm brt__template-del" :aria-label="k('removeTemplate')" :title="k('removeTemplate')" @click="removeTemplate(template)"><Trash2 :size="13" /></button>
          </div>
          <button type="button" class="brt__template brt__template--new" @click="sceneOpen = true"><Plus :size="22" /><b>{{ k('newTemplate') }}</b><small>{{ k('newTemplateHint') }}</small></button>
        </div>
      </section>

      <section class="vg-card brt__card brt__shots">
        <h2>3 {{ k('step3') }}</h2>
        <button v-for="shot in BRAND_SHOTS" :key="shot" type="button" class="vg-chip brt__shot" :class="{ 'is-on': shots.includes(shot) }" :aria-pressed="shots.includes(shot)" :disabled="shot === 'cover'" @click="toggleShot(shot)"><Check v-if="shots.includes(shot)" :size="12" />{{ k(`shot.${shot}`) }}</button>
        <p>{{ k('step3Hint') }}</p>
        <label class="brt__gift"><Gift :size="15" /><span>{{ k('giftBox') }}</span>
          <button type="button" class="vg-switch" :class="{ 'is-on': giftBox && kit?.giftBoxPath }" role="switch" :aria-checked="giftBox && Boolean(kit?.giftBoxPath)" :aria-label="k('giftBox')" :disabled="!kit?.giftBoxPath" @click="giftBox = !giftBox"><span class="vg-switch__track"></span></button>
          <small v-if="!kit?.giftBoxPath">{{ k('giftBoxNone') }}</small>
        </label>
      </section>

      <div class="km-actionbar">
        <span :class="picks.length ? 'km-ok' : 'km-lack'"><component :is="picks.length ? CircleCheck : CircleAlert" />{{ picks.length ? ut('k_lay_goods_n_products', [picks.length]) : ut('k_lay_goods_no_product') }}</span>
        <span :class="templateIds.length ? 'km-ok' : 'km-lack'"><component :is="templateIds.length ? CircleCheck : CircleAlert" />{{ templateIds.length ? ut('k_lay_goods_n_templates', [templateIds.length]) : ut('k_lay_goods_no_template') }}</span>
        <small class="brt__sum">{{ k('sumPer') }} {{ perProduct }}<template v-if="total"> · {{ k('sumTotal') }} {{ total }}</template></small>
        <div class="km-actionbar__right">
          <small v-if="!kitReady" class="brt__sum">{{ k('kitHint') }}</small>
          <small v-else-if="points !== null && total" class="brt__sum" :title="k('startHint')">{{ k('estimate') }} {{ k('pointsAbout', { points: points * total }) }} · {{ k('estimateNote') }}</small>
          <button v-if="!kitReady" type="button" class="vg-btn vg-btn--primary" data-testid="brand-kit-fill" @click="emit('kit')"><PenLine :size="16" />{{ k('kitFill') }}</button>
          <button v-else type="button" class="vg-btn vg-btn--primary" :disabled="Boolean(blocked) || Boolean(busy)" data-testid="brand-start" @click="start"><LoaderCircle v-if="busy === 'start'" :size="16" class="vg-spin" /><Sparkles v-else :size="16" />{{ k('start') }}</button>
        </div>
      </div>

    <ProductSelectDialog :open="pickerOpen" :products="products" multiple :selected-ids="picks.filter((pick) => pick.productId).map((pick) => pick.productId!)" @close="pickerOpen = false" @select="pickProducts([$event])" @select-many="pickProducts" />
    <BrandSceneDialog v-if="sceneOpen" :points="points" @close="sceneOpen = false" @created="onSceneCreated" />
  </div>
</template>

<style scoped>
.brt__market { display: flex; align-items: center; gap: 10px; font-size: 13px; color: var(--km-muted); }
.brt__market select { width: auto; }
.brt { display: flex; flex: 1; flex-direction: column; gap: 14px; }
.brt__card { display: flex; flex-direction: column; gap: 12px; }
.brt__card h2 { margin: 0; flex-shrink: 0; font-size: 14px; font-weight: 600; color: var(--km-text); }
.brt__card p { margin: 0; font-size: 13px; color: var(--km-muted); }
.brt__step { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.brt__step .vg-seg { margin-left: auto; }
.brt__drafts { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 10px; max-height: 300px; overflow-y: auto; }
.brt__draft { position: relative; display: flex; flex-direction: column; align-items: stretch; gap: 6px; padding: 6px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-panel-soft); color: var(--theme-text-secondary); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.brt__draft img { width: 100%; aspect-ratio: 1; border-radius: 6px; object-fit: cover; background: var(--km-raised); }
.brt__draft span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.brt__draft em { position: absolute; top: 11px; right: 11px; display: none; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: var(--theme-accent); color: var(--theme-on-accent); }
.brt__draft.is-on { border-color: var(--theme-accent); }
.brt__draft.is-on em { display: grid; }
.brt__empty { grid-column: 1 / -1; margin: 0; padding: 14px; font-size: 13px; color: var(--theme-text-muted); }
.brt__picks { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin: 0; padding: 0; list-style: none; }
.brt__picks:empty { display: none; }
.brt__picks li { display: flex; gap: 10px; min-width: 0; padding: 8px; border: 1px solid var(--km-line); border-radius: var(--km-radius-md); }
.brt__picks img { width: 70px; height: 70px; flex-shrink: 0; border-radius: var(--km-radius-sm); object-fit: cover; background: var(--km-raised); }
.brt__pick { display: flex; flex: 1; flex-direction: column; gap: 6px; min-width: 0; }
.brt__pick > span { display: flex; gap: 4px; }
.brt__pick .vg-input { flex: 1; width: 100%; min-width: 0; }
.brt__drop { display: flex; align-items: center; justify-content: center; gap: 10px; min-height: 52px; padding: 10px 16px; border: 1px dashed var(--km-control); border-radius: var(--km-radius-md); background: none; color: var(--km-text); font: inherit; font-size: 13px; cursor: pointer; }
.brt__drop.is-wide { min-height: 88px; }
.brt__drop:hover { background: var(--km-hover); }
.brt__drop b { font-weight: 600; }
.brt__drop small { color: var(--km-muted); font-size: 12px; }
.brt__templates { display: grid; grid-template-columns: repeat(auto-fill, minmax(122px, 1fr)); gap: 12px; }
.brt__template { position: relative; min-width: 0; border: 1px solid var(--theme-border); border-radius: 12px; background: var(--theme-panel-soft); overflow: hidden; }
.brt__template.is-on { border-color: var(--theme-accent); }
.brt__template-pick { display: flex; flex-direction: column; align-items: stretch; gap: 3px; width: 100%; padding: 0 0 10px; border: 0; background: none; color: var(--theme-text); font: inherit; text-align: left; cursor: pointer; }
.brt__template-pick b { padding: 7px 12px 0; font-size: 14px; font-weight: 600; }
.brt__template-pick small { padding: 0 12px; font-size: 12px; color: var(--theme-text-muted); }
.brt__cover { position: relative; display: block; aspect-ratio: 6 / 5; background: var(--theme-input); }
.brt__cover img { display: block; width: 100%; height: 100%; object-fit: cover; }
.brt__cover i { position: absolute; top: 8px; left: 8px; padding: 3px 8px; border-radius: 6px; background: var(--km-panel); color: var(--km-brand-text); font-size: 12px; font-style: normal; font-weight: 600; }
.brt__template-del { position: absolute; top: 8px; right: 8px; background: var(--theme-panel); }
.brt__template--new { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; min-height: 200px; padding: 14px; border-style: dashed; color: var(--theme-text-secondary); font: inherit; font-size: 13px; text-align: center; cursor: pointer; }
.brt__template--new small { font-size: 12px; color: var(--theme-text-muted); }
.brt__shots { flex-flow: row wrap; align-items: center; gap: 8px 10px; }
.brt__shot { display: inline-flex; align-items: center; gap: 5px; height: 32px; padding: 0 12px; border: 1px solid var(--theme-border-control); cursor: pointer; }
.brt__shot.is-on { border-color: color-mix(in srgb, var(--theme-accent) 55%, transparent); background: var(--theme-accent-soft); color: var(--theme-control-selected-text); }
.brt__shot:disabled { cursor: default; }
.brt__gift { display: flex; align-items: center; gap: 8px; margin-left: auto; font-size: 13px; color: var(--theme-text-secondary); }
.brt__gift small { font-size: 12px; color: var(--theme-text-muted); }
.brt__sum { color: var(--km-muted); font-size: 13px; }
@media (max-width: 1360px) { .brt__picks { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
