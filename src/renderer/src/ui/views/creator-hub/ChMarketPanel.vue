<script setup lang="ts">
// 达人广场：直接翻平台（和平台「Find creators」同一个接口），翻到哪页读哪页；「不发给」规则在主进程里先排除掉。
import PageQueue from '../../components/PageQueue.vue'
import { isOwner } from '@/lib/teamAccess'
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { AlertTriangle, Bookmark, Check, ChevronDown, ChevronLeft, ChevronRight, Download, Eye, FolderPlus, Info, MessageSquare, Radio, RefreshCw, Search, Send, SlidersHorizontal, Trash2, UserSearch, Video, Zap } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import { CREATOR_HUB_GMV_GROUPS, CREATOR_HUB_UNITS_GROUPS } from '../../../../../shared/creatorHub'
import { FIT_LEVELS, GOODS_KINDS, fitOf, sellByOf, type FitLevel, type GoodsKind } from '../../../../../shared/creatorFit'
import { byPickRank } from '../../../../../shared/creatorPicks'
import { CREATOR_HUB_AGE_GROUPS, CREATOR_HUB_CONTACTED_DAY_OPTIONS, CREATOR_HUB_DEFAULT_EXCLUSIONS, type CreatorHubExclusions, type CreatorHubMarketMeta, type CreatorHubMarketPage, type CreatorHubMarketQuery, type CreatorHubMarketSort } from '../../../../../shared/creatorHubFind'
import { OUTREACH_TASK_MAX, type OutreachMark } from '../../../../../shared/creatorOutreach'
import { pageItems } from '../product-research/productResearchUtils'
import { brokenAvatars } from './brokenAvatars'
import { categoryLabel, daysAgoText, fitReasonText, FIT_TONE, initialOf, creatorHubError, formatCount, formatMoney, formatMoneyShort, formatPercent, joinNames, shopMoney, videoTime, type ProfileSaved } from './creatorHubFormat'
import ChBreakEven from './ChBreakEven.vue'
import ChCategoryPicker from './ChCategoryPicker.vue'
import ChQuickPickDialog from './ChQuickPickDialog.vue'
import ChExportDialog from './ChExportDialog.vue'
import ChGoodsMenu from './ChGoodsMenu.vue'
import ChRateCell from './ChRateCell.vue'
import ChSaveListDialog from './ChSaveListDialog.vue'

type Form = Omit<CreatorHubMarketQuery, 'shopId' | 'goods'>
type Template = { name: string; form: Form }

const props = defineProps<{ shop: CreatorHubShop | null; shops: CreatorHubShop[]; marks?: Record<string, OutreachMark>; preset?: { seq: number; from: string; query: Partial<CreatorHubMarketQuery> } | null; profileSaved?: ProfileSaved | null }>()
const emit = defineEmits<{
  invite: [rows: CreatorHubPoolRow[]]
  message: [rows: CreatorHubPoolRow[]]
  detail: [row: CreatorHubPoolRow]
  notify: [text: string, tone: 'success' | 'error' | 'info']
  saved: []
}>()
const { t, locale } = useI18n()
const api = window.api.tiktokCreatorHub

const FORM_KEY = 'creatorHub.marketForm'
const RULES_KEY = 'creatorHub.marketRules'
const TPL_KEY = 'creatorHub.marketTemplates'
const SORT_KEY = 'creatorHub.marketSort'
const GOODS_KEY = 'creatorHub.marketGoods'

function readJson<T>(key: string, fallback: T): T {
  try { const value = JSON.parse(localStorage.getItem(key) || 'null'); return value && typeof value === 'object' ? value as T : fallback } catch { return fallback }
}
function writeJson(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* storage unavailable */ }
}

/** 排序单独记：以前存的「成交额」不算数，第一次默认按适合程度 */
function savedSort(): CreatorHubMarketSort {
  try { return (localStorage.getItem(SORT_KEY) as CreatorHubMarketSort) || 'fit' } catch { return 'fit' }
}

function blankForm(): Form {
  return { keyword: '', categoryIds: [], followersMin: undefined, followersMax: undefined, gmvGroups: [], unitsGroups: [], starOnly: false, sort: savedSort(), gender: undefined, ageGroups: [], avgViewsMin: undefined, engagementMin: undefined, contentType: undefined, fulfillMin: undefined, fulfillKnown: undefined }
}
const form = reactive<Form>({ ...blankForm(), ...readJson<Form>(FORM_KEY, {}), sort: savedSort() })
const rules = reactive<CreatorHubExclusions>({ ...CREATOR_HUB_DEFAULT_EXCLUSIONS, ...readJson<Partial<CreatorHubExclusions>>(RULES_KEY, {}) })
const showMore = ref(false)
/** 收起来的筛选里有几个在用 */
const moreCount = computed(() => [form.followersMin || form.followersMax, form.gmvGroups?.length, form.unitsGroups?.length, form.avgViewsMin, form.engagementMin, form.gender, form.ageGroups?.length, form.contentType, form.starOnly].filter(Boolean).length)

// ===== 要带的货：默认是这家店在卖的，改过就按店记住 =====
const meta = ref<CreatorHubMarketMeta | null>(null)
const goods = ref<GoodsKind[]>([])
const jewelry = computed(() => Boolean(meta.value?.goods.length))
/** 不卖首饰的店不显示这一组；没读到就照样显示，让用户自己选 */
const showGoods = computed(() => !meta.value || jewelry.value || goods.value.length > 0)
const hasGoods = computed(() => goods.value.length > 0)
const goodsNames = (kinds: GoodsKind[]) => joinNames(kinds.map((kind) => t(`creatorHub.find.goods.${kind}`)), locale.value)
const SORTS = computed<CreatorHubMarketSort[]>(() => [...(hasGoods.value ? ['fit' as const] : []), 'fulfillment', 'gmv', 'units', 'followers', 'avgViews', 'engagement'])
const sortOf = (sort?: CreatorHubMarketSort): CreatorHubMarketSort => (sort && SORTS.value.includes(sort) ? sort : hasGoods.value ? 'fit' : 'gmv')
const templates = ref<Template[]>(readJson<Template[]>(TPL_KEY, []).filter((item) => item && item.name && item.form))
const activeTpl = ref('')
const tplOpen = ref(false)
const tplName = ref('')

/** 已经发出去的查询（改了筛选要点「搜索」才生效；排序、排除规则、翻页立刻生效） */
const applied = ref<Form>(JSON.parse(JSON.stringify(form)))
const result = ref<CreatorHubMarketPage | null>(null)
const page = ref(1)
const loading = ref(false)
const error = ref('')
/** 平台要拖滑块：给「去验证」按钮，打开这个店的后台让用户自己拖，软件不替人过验证 */
const needsVerify = ref(false)
async function openVerify() {
  if (!props.shop) return
  try { await window.api.tiktokCreatorHub.openBackend({ id: props.shop.id, path: 'affiliate/creator' }) } catch (err) { emit('notify', creatorHubError(err, t), 'error') }
}
const selected = ref<Map<string, CreatorHubPoolRow>>(new Map())
const pickOpen = ref(false)
const exportOpen = ref(false)
const saveOpen = ref(false)
let seq = 0

const rows = computed(() => result.value?.rows || [])
const knownPages = computed(() => Math.max(1, Math.ceil((result.value?.kept || 0) / (result.value?.pageSize || 40))))
// 页码只显示首尾和当前页附近几个，中间用「…」（拆开接着读以后会有几十页）
const pageButtons = computed(() => pageItems(page.value, knownPages.value))
const selectedRows = computed(() => [...selected.value.values()])
const allOnPage = computed(() => rows.value.length > 0 && rows.value.every((row) => selected.value.has(row.id)))
const dirty = computed(() => JSON.stringify(cleanForm(form)) !== JSON.stringify(cleanForm(applied.value)))
const currency = computed(() => shopMoney(props.shops, props.shop?.id))
const gmvLabel = (id: number) => CREATOR_HUB_GMV_GROUPS.find((item) => item.id === id)?.label || String(id)
const categoryName = (id: string) => categoryLabel(id, t)

function cleanForm(value: Form): Omit<CreatorHubMarketQuery, 'shopId'> {
  const num = (input: unknown) => { const n = Number(input); return Number.isFinite(n) && n > 0 ? n : undefined }
  const list = <T,>(input?: T[]) => (input && input.length ? [...input] : undefined)
  return {
    keyword: String(value.keyword || '').trim() || undefined,
    categoryIds: list(value.categoryIds),
    followersMin: num(value.followersMin),
    followersMax: num(value.followersMax),
    gmvGroups: list(value.gmvGroups),
    unitsGroups: list(value.unitsGroups),
    starOnly: value.starOnly || undefined,
    sort: sortOf(value.sort),
    goods: list(goods.value),
    gender: value.gender || undefined,
    ageGroups: list(value.ageGroups),
    avgViewsMin: num(value.avgViewsMin),
    engagementMin: num(value.engagementMin),
    contentType: value.contentType || undefined,
    fulfillMin: num(value.fulfillMin),
    fulfillKnown: value.fulfillMin && value.fulfillKnown ? true : undefined,
  }
}
/** 履约率：平台没有这个条件，读回来后软件自己筛，所以一选就生效 */
const RATE_OPTIONS = [
  { value: 'min80', min: 0.8, known: false }, { value: 'min50', min: 0.5, known: false },
  { value: 'only80', min: 0.8, known: true }, { value: 'only50', min: 0.5, known: true },
]
const rateText = (item: (typeof RATE_OPTIONS)[number]) => t(`creatorHub.find.rate.${item.known ? 'only' : 'min'}`, { n: item.min * 100 })
const rateOf = (value: Form) => RATE_OPTIONS.find((item) => item.min === value.fulfillMin && item.known === Boolean(value.fulfillKnown))
function setRate(value: string) {
  const picked = RATE_OPTIONS.find((item) => item.value === value)
  const next = { fulfillMin: picked?.min, fulfillKnown: picked?.known || undefined }
  Object.assign(form, next)
  applied.value = { ...applied.value, ...next }
  writeJson(FORM_KEY, cleanForm(form))
  void load(1)
}

/** 这个页面的记号：换了条件，后台就不再替旧条件往下读 */
const client = Math.random().toString(36).slice(2)
const root = ref<HTMLElement | null>(null)
/** 后来又读到人，排法变了；你已经在选或往下看了，就不自动动顺序，给个按钮 */
const canResort = ref(false)
const scrolled = () => (root.value?.getBoundingClientRect().top ?? 0) < 60
/** 先给了一页：再多读一点，让排在前面的更准 */
async function settle(id: number, query: CreatorHubMarketQuery) {
  try {
    const value = await api.marketBrowse({ query, rules: { ...rules }, page: page.value, client, settle: true })
    if (id !== seq || !result.value) return
    result.value = { ...value, rows: result.value.rows, page: result.value.page }
    if (page.value !== 1) return
    if (selected.value.size || scrolled()) canResort.value = true
    else void load(1, true)
  } catch { /* 多读的这点没读到不要紧，翻页时会再读 */ }
}

async function load(target = page.value, settled = false) {
  const shop = props.shop
  if (!shop) return
  const id = ++seq
  loading.value = true
  error.value = ''
  needsVerify.value = false
  canResort.value = false
  const query = { ...cleanForm(applied.value), shopId: shop.id }
  try {
    const value = await api.marketBrowse({ query, rules: { ...rules }, page: target, client, quick: true })
    if (id !== seq) return
    result.value = value
    page.value = value.page
    // 选中的人里这页有的，换成刚读到的
    if (value.rows.some((row) => selected.value.has(row.id))) {
      const next = new Map(selected.value)
      for (const row of value.rows) if (next.has(row.id)) next.set(row.id, row)
      selected.value = next
    }
    if (value.unsettled && !settled) void settle(id, query)
  } catch (err) {
    if (id !== seq) return
    error.value = creatorHubError(err, t)
    needsVerify.value = String((err as Error)?.message || err).includes('MARKET_VERIFY')
  } finally {
    if (id === seq) loading.value = false
  }
}

function search() {
  similarFrom.value = ''
  applied.value = JSON.parse(JSON.stringify(form))
  writeJson(FORM_KEY, cleanForm(form))
  page.value = 1
  void load(1)
}
function setSort(sort: CreatorHubMarketSort) {
  if (sortOf(applied.value.sort) === sort) return
  form.sort = sort
  applied.value = { ...applied.value, sort }
  try { localStorage.setItem(SORT_KEY, sort) } catch { /* storage unavailable */ }
  void load(1)
}
function toggleGoods(kind: GoodsKind) {
  const shop = props.shop
  if (!shop) return
  goods.value = GOODS_KINDS.filter((item) => (item === kind) !== goods.value.includes(item))
  writeJson(GOODS_KEY, { ...readJson<Record<string, GoodsKind[]>>(GOODS_KEY, {}), [shop.id]: goods.value })
  // 选中的人不一定在这页，先按新的货自己算一遍
  selected.value = new Map([...selected.value].map(([id, row]) => [id, { ...row, fit: hasGoods.value ? fitOf({ videos: row.topVideos || [], categories: row.categories, videoGmv: row.videoGmv, liveGmv: row.liveGmv, goods: goods.value, links: row.links }) : undefined }]))
  void load(1)
}
async function go(target: number) {
  if (target < 1 || loading.value) return
  if (target > knownPages.value && !result.value?.hasMore) return
  await load(target)
  await nextTick()
  if (scrolled()) root.value?.scrollIntoView({ block: 'start' })
}
watch(rules, () => { writeJson(RULES_KEY, { ...rules }); if (result.value) void load(1) }, { deep: true })
/** 找相似：从「我的达人」点过来，带着那个达人的类目 / 粉丝段 / 受众性别来搜（先于下面的首次读取） */
const similarFrom = ref('')
let shopReady = false
let enterSeq = 0
/** 进一家店：没改过「要带的货」就先问这家店在卖什么，再读第 1 页 */
async function enterShop(id: string) {
  const my = ++enterSeq
  meta.value = null
  const saved = readJson<Record<string, GoodsKind[]>>(GOODS_KEY, {})[id]
  goods.value = Array.isArray(saved) ? GOODS_KINDS.filter((kind) => saved.includes(kind)) : []
  const read = (async () => {
    try {
      const value = await api.marketMeta({ shopId: id })
      if (my !== enterSeq) return
      meta.value = value
      if (!saved) goods.value = [...value.goods]
    } catch { /* 读不到就让用户自己选 */ }
  })()
  if (!saved) await read
  if (my === enterSeq) void load(1)
}
watch(() => props.preset?.seq, () => {
  const preset = props.preset
  if (!preset) return
  Object.assign(form, blankForm(), { sort: form.sort }, JSON.parse(JSON.stringify(preset.query)))
  similarFrom.value = preset.from
  applied.value = JSON.parse(JSON.stringify(form))
  page.value = 1
  if (shopReady && props.shop) void load(1)
}, { immediate: true })
watch(() => props.shop?.id, (id) => { seq += 1; enterSeq += 1; result.value = null; error.value = ''; selected.value = new Map(); loading.value = Boolean(id); if (id) void enterShop(id) }, { immediate: true })
shopReady = true
// 详情里改了资料（拉黑、标签）：这页马上按新的来，拉黑的人也从选中里去掉
watch(() => props.profileSaved, (saved) => {
  if (!saved || saved.shopId !== props.shop?.id) return
  if (saved.blocked && rules.blocked && selected.value.has(saved.id)) {
    const next = new Map(selected.value)
    next.delete(saved.id)
    selected.value = next
  }
  if (result.value) void load()
})

function toggleIn<T>(list: T[] | undefined, value: T): T[] {
  const next = [...(list || [])]
  const index = next.indexOf(value)
  if (index >= 0) next.splice(index, 1)
  else next.push(value)
  return next
}
function resetForm() {
  Object.assign(form, blankForm())
  activeTpl.value = ''
}

// ===== 模板 =====
function applyTemplate(item: Template) {
  Object.assign(form, blankForm(), JSON.parse(JSON.stringify(item.form)), { sort: form.sort })
  activeTpl.value = item.name
  tplOpen.value = false
  search()
}
function saveTemplate() {
  const name = tplName.value.trim().slice(0, 30)
  if (!name) return
  templates.value = [{ name, form: cleanForm(form) }, ...templates.value.filter((item) => item.name !== name)].slice(0, 20)
  writeJson(TPL_KEY, templates.value)
  activeTpl.value = name
  tplName.value = ''
  tplOpen.value = false
  emit('notify', t('creatorHub.find.tplSaved', { name }), 'success')
}
function removeTemplate(name: string) {
  templates.value = templates.value.filter((item) => item.name !== name)
  writeJson(TPL_KEY, templates.value)
  if (activeTpl.value === name) activeTpl.value = ''
}
function closeTplMenu(event: MouseEvent) {
  if (!(event.target as HTMLElement)?.closest?.('.cf-tpl')) tplOpen.value = false
}
watch(tplOpen, (open) => { if (open) document.addEventListener('mousedown', closeTplMenu); else document.removeEventListener('mousedown', closeTplMenu) })
onBeforeUnmount(() => document.removeEventListener('mousedown', closeTplMenu))

// ===== 选人 =====
function toggleRow(row: CreatorHubPoolRow) {
  const next = new Map(selected.value)
  if (next.has(row.id)) next.delete(row.id)
  else next.set(row.id, row)
  selected.value = next
}
function togglePage() {
  const next = new Map(selected.value)
  if (allOnPage.value) rows.value.forEach((row) => next.delete(row.id))
  else rows.value.forEach((row) => next.set(row.id, row))
  selected.value = next
}
const pickingStrong = ref(false)
/** 把「很适合」的全选上（已经读到的里面） */
async function pickStrong() {
  const shop = props.shop
  if (!shop || pickingStrong.value) return
  pickingStrong.value = true
  try {
    const value = await api.marketBrowse({ query: { ...cleanForm(applied.value), shopId: shop.id }, rules: { ...rules }, page: 1, strong: true })
    if (props.shop?.id !== shop.id) return
    const next = new Map(selected.value)
    for (const row of value.rows) next.set(row.id, row)
    selected.value = next
  } catch (err) { emit('notify', creatorHubError(err, t), 'error') } finally { pickingStrong.value = false }
}
/** 已选的人各有多少很适合、可以试、不太适合 */
const pickedFit = computed(() => {
  if (!hasGoods.value || !selected.value.size) return ''
  const count: Record<FitLevel, number> = { strong: 0, maybe: 0, weak: 0 }
  for (const row of selectedRows.value) if (row.fit) count[row.fit.level] += 1
  if (count.strong === selected.value.size) return t('creatorHub.find.fit.allStrong')
  return FIT_LEVELS.filter((level) => count[level]).map((level) => `${t(`creatorHub.find.fit.${level}`)} ${count[level]}`).join(' · ')
})
function onPicked(picked: CreatorHubPoolRow[]) {
  const next = new Map(selected.value)
  for (const row of picked) next.set(row.id, row)
  selected.value = next
  pickOpen.value = false
  emit('notify', t('creatorHub.find.pick.done', { count: picked.length }), 'success')
}
function outreach(kind: 'invite' | 'message') {
  // 越适合的越先发
  const list = byPickRank(selectedRows.value).slice(0, OUTREACH_TASK_MAX)
  if (!list.length) return
  if (kind === 'invite') emit('invite', list)
  else emit('message', list)
}
defineExpose({ clearSelection: () => { selected.value = new Map() } })
async function saveToLibrary(payload: { listId?: string; newListName?: string }) {
  const shop = props.shop
  if (!shop || !selected.value.size) return
  try {
    const value = await api.saveToLibrary({ shopId: shop.id, ids: [...selected.value.keys()], source: 'market', ...payload })
    saveOpen.value = false
    emit('notify', t('creatorHub.find.savedToLibrary', { added: value.added, updated: value.updated }), 'success')
    emit('saved')
  } catch (err) { emit('notify', creatorHubError(err, t), 'error') }
}

// ===== 显示 =====
function gmvText(row: CreatorHubPoolRow) {
  return row.gmv != null ? formatMoneyShort(row.gmv, currency.value) : row.gmvRange || ''
}
const fitText = (row: CreatorHubPoolRow) => fitReasonText(row.fit, t, locale.value)
const soldProducts = (row: CreatorHubPoolRow) => [...new Set((row.topVideos || []).flatMap((video) => video.products))]
const videoPlays = (row: CreatorHubPoolRow) => (row.topVideos || []).reduce((sum, video) => sum + (video.plays || 0), 0)
/** 「2 天前 · 57K 播放」：最近一条是哪天发的、这几条一共多少播放 */
function videoNote(row: CreatorHubPoolRow) {
  const last = Math.max(0, ...(row.topVideos || []).map((video) => videoTime(video) || 0))
  const plays = videoPlays(row)
  return [daysAgoText(last || undefined, t), plays ? t('creatorHub.find.plays', { n: formatCount(plays) }) : ''].filter(Boolean).join(' · ')
}
type RelationTag = { key: string; tone: string; text: string }
/** 和本店、和别的店的往来 */
function relations(row: CreatorHubPoolRow): RelationTag[] {
  const tags: RelationTag[] = []
  const mark = props.marks?.[row.id]
  if (row.ourSamples) tags.push({ key: 'samples', tone: 'info', text: t('creatorHub.discover.ourSamples', { count: row.ourSamples }) })
  else if (row.collaborated) tags.push({ key: 'collab', tone: 'info', text: t('creatorHub.discover.collaborated') })
  if (mark?.invitedAt) tags.push({ key: 'invited', tone: 'warning', text: t('creatorHub.outreach.marks.invited', { date: markDate(mark.invitedAt) }) })
  else if (row.invitedIn90d) tags.push({ key: 'platform', tone: 'warning', text: t('creatorHub.discover.invited') })
  if (mark?.messagedAt) tags.push({ key: 'messaged', tone: 'info', text: t('creatorHub.outreach.marks.messaged', { date: markDate(mark.messagedAt) }) })
  for (const link of row.links || []) {
    const shop = link.shopName
    if (link.orders) tags.push({ key: `${link.shopId}:orders`, tone: 'info', text: t('creatorHub.find.link.orders', { shop, n: link.orders }) })
    else if (link.samples) tags.push({ key: `${link.shopId}:samples`, tone: 'info', text: t('creatorHub.find.link.worked', { shop }) })
    const at = Math.max(link.invitedAt || 0, link.messagedAt || 0)
    if (!at) continue
    const days = Math.max(0, Math.floor((Date.now() - at) / 86_400_000))
    const kind = at === link.invitedAt ? 'invited' : 'messaged'
    tags.push({ key: `${link.shopId}:${kind}`, tone: 'warning', text: t(`creatorHub.find.link.${kind}${days ? '' : 'Today'}`, { shop, days }) })
  }
  return tags
}
function markDate(ts?: number) {
  if (!ts) return ''
  const date = new Date(ts)
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
const conditionText = computed(() => {
  const value = cleanForm(applied.value)
  const parts: string[] = []
  if (value.goods?.length) parts.push(`${t('creatorHub.find.goodsLabel')} ${goodsNames(value.goods)}`)
  if (value.keyword) parts.push(`“${value.keyword}”`)
  if (value.categoryIds?.length) parts.push(value.categoryIds.map(categoryName).join('/'))
  if (value.followersMin || value.followersMax) parts.push(`${t('creatorHub.find.followers')} ${value.followersMin ? formatCount(value.followersMin) : '0'}–${value.followersMax ? formatCount(value.followersMax) : '∞'}`)
  if (value.gmvGroups?.length) parts.push(`GMV ${value.gmvGroups.map(gmvLabel).join('/')}`)
  const rate = rateOf(applied.value)
  if (rate) parts.push(rateText(rate))
  if (value.gender) parts.push(t(`creatorHub.find.gender.${value.gender}`))
  if (value.avgViewsMin) parts.push(`${t('creatorHub.find.avgViews')} ≥ ${formatCount(value.avgViewsMin)}`)
  if (value.engagementMin) parts.push(`${t('creatorHub.find.engagement')} ≥ ${value.engagementMin}%`)
  return parts.join(' · ') || t('creatorHub.find.noCondition')
})
const exportFileName = computed(() => `${t('creatorHub.find.src.market')}_${props.shop?.name || ''}_${new Date().toISOString().slice(0, 10)}`)
</script>

<template>
  <div ref="root" class="vg-stack" data-testid="creator-hub-market">
    <div v-if="!shop" class="vg-card vg-empty">
      <span class="vg-empty__icon"><UserSearch :size="26" /></span>
      <h3>{{ t('creatorHub.find.pickShopTitle') }}</h3>
      <p>{{ t('creatorHub.find.pickShopDesc') }}</p>
    </div>
    <template v-else>
      <div class="km-subrow">
        <slot name="nav" />
        <div class="km-subrow__right"><slot name="tools" /></div>
      </div>
      <section class="vg-card vg-card--flush cf-market">
        <div class="cf-fbox">
          <div class="cf-frow cf-frow--main">
            <label class="vg-search cf-key">
              <Search :size="15" />
              <input v-model="form.keyword" class="vg-input" :placeholder="t('creatorHub.find.keyword')" :aria-label="t('creatorHub.find.keyword')" data-testid="creator-hub-market-keyword" @keydown.enter="search" />
            </label>
            <ChCategoryPicker v-model="form.categoryIds!" :shop-id="shop.id" :jewelry="jewelry" />
            <ChGoodsMenu v-if="showGoods" :goods="goods" :text="goodsNames(goods)" :disabled="loading && !result" @toggle="toggleGoods" />
            <select class="vg-select cf-ratepick" :class="{ 'is-on': rateOf(applied) }" :value="rateOf(applied)?.value || ''" :title="t('creatorHub.find.rate.tip')" :aria-label="t('creatorHub.find.rate.col')" data-testid="creator-hub-market-rate" @change="setRate(($event.target as HTMLSelectElement).value)">
              <option value="">{{ t('creatorHub.find.rate.any') }}</option>
              <option v-for="item in RATE_OPTIONS" :key="item.value" :value="item.value">{{ rateText(item) }}</option>
            </select>
            <button type="button" class="vg-btn vg-btn--ghost" :aria-expanded="showMore" data-testid="creator-hub-market-more" @click="showMore = !showMore"><SlidersHorizontal :size="14" />{{ t('creatorHub.find.moreFilters') }}<span v-if="moreCount" class="vg-count">{{ moreCount }}</span></button>
            <button type="button" class="vg-btn vg-btn--outline" :class="{ 'is-dirty': dirty }" :disabled="loading" data-testid="creator-hub-market-search" @click="search"><RefreshCw v-if="loading" :size="14" class="vg-spin" /><Search v-else :size="14" />{{ t('creatorHub.find.search') }}</button>
            <span class="cf-frow__rt">
              <select class="vg-select cf-sortpick" :value="sortOf(applied.sort)" :disabled="loading" :title="t('creatorHub.find.sortBy')" :aria-label="t('creatorHub.find.sortBy')" data-testid="creator-hub-market-sort" @change="setSort(($event.target as HTMLSelectElement).value as CreatorHubMarketSort)"><option v-for="item in SORTS" :key="item" :value="item">{{ t('creatorHub.find.sortBy') }} · {{ t(`creatorHub.find.sort.${item}`) }}</option></select>
            </span>
          </div>
          <div v-if="showMore" class="cf-frow cf-morebox">
            <span class="cf-range"><em>{{ t('creatorHub.find.followers') }}</em><input v-model.number="form.followersMin" type="number" min="0" :placeholder="t('creatorHub.discover.min')" :aria-label="t('creatorHub.discover.min')" />–<input v-model.number="form.followersMax" type="number" min="0" :placeholder="t('creatorHub.discover.max')" :aria-label="t('creatorHub.discover.max')" /></span>
            <span class="cf-chips"><em>GMV</em><button v-for="item in CREATOR_HUB_GMV_GROUPS" :key="item.id" type="button" class="cf-chip" :class="{ 'is-on': form.gmvGroups?.includes(item.id) }" @click="form.gmvGroups = toggleIn(form.gmvGroups, item.id)">{{ item.label }}</button></span>
            <span class="cf-chips"><em>{{ t('creatorHub.find.units') }}</em><button v-for="item in CREATOR_HUB_UNITS_GROUPS" :key="item.id" type="button" class="cf-chip" :class="{ 'is-on': form.unitsGroups?.includes(item.id) }" @click="form.unitsGroups = toggleIn(form.unitsGroups, item.id)">{{ item.label }}</button></span>
            <span class="cf-range"><em>{{ t('creatorHub.find.avgViews') }} ≥</em><input v-model.number="form.avgViewsMin" type="number" min="0" placeholder="5000" :aria-label="t('creatorHub.find.avgViews')" /></span>
            <span class="cf-range"><em>{{ t('creatorHub.find.engagement') }} ≥</em><input v-model.number="form.engagementMin" type="number" min="0" max="100" step="0.5" placeholder="3" style="width: 40px" :aria-label="t('creatorHub.find.engagement')" />%</span>
            <span class="cf-chips"><em>{{ t('creatorHub.find.audience') }}</em>
              <button type="button" class="cf-chip" :class="{ 'is-on': form.gender === 'female' }" @click="form.gender = form.gender === 'female' ? undefined : 'female'">{{ t('creatorHub.find.gender.female') }}</button>
              <button type="button" class="cf-chip" :class="{ 'is-on': form.gender === 'male' }" @click="form.gender = form.gender === 'male' ? undefined : 'male'">{{ t('creatorHub.find.gender.male') }}</button>
            </span>
            <span class="cf-chips"><button v-for="item in CREATOR_HUB_AGE_GROUPS" :key="item.id" type="button" class="cf-chip" :class="{ 'is-on': form.ageGroups?.includes(item.id) }" @click="form.ageGroups = toggleIn(form.ageGroups, item.id)">{{ item.label }}</button></span>
            <span class="cf-chips">
              <button type="button" class="cf-chip" :class="{ 'is-on': form.contentType === 'video' }" @click="form.contentType = form.contentType === 'video' ? undefined : 'video'">{{ t('creatorHub.find.video') }}</button>
              <button type="button" class="cf-chip" :class="{ 'is-on': form.contentType === 'live' }" @click="form.contentType = form.contentType === 'live' ? undefined : 'live'">{{ t('creatorHub.find.live') }}</button>
            </span>
            <button type="button" class="cf-chip" :class="{ 'is-on': form.starOnly }" @click="form.starOnly = !form.starOnly">{{ t('creatorHub.find.risingStar') }}</button>
            <span class="cf-frow__rt">
            <div class="cf-tpl">
              <button type="button" class="cf-tpl__btn" :aria-expanded="tplOpen" @click="tplOpen = !tplOpen"><Bookmark :size="14" />{{ t('creatorHub.find.tpl') }}<b>{{ activeTpl || t('creatorHub.find.tplNone') }}</b><ChevronDown :size="14" /></button>
              <div v-if="tplOpen" class="cf-tpl__menu" role="menu">
                <div v-if="!templates.length" class="cf-tpl__empty">{{ t('creatorHub.find.tplEmpty') }}</div>
                <div v-for="item in templates" :key="item.name" class="cf-tpl__item">
                  <button type="button" :title="item.name" @click="applyTemplate(item)">{{ item.name }}</button>
                  <button type="button" class="vg-icon-btn" :title="t('creatorHub.find.tplRemove')" @click="removeTemplate(item.name)"><Trash2 :size="13" /></button>
                </div>
                <div class="cf-tpl__save">
                  <input v-model="tplName" class="vg-input" maxlength="30" :placeholder="t('creatorHub.find.tplNamePlaceholder')" @keydown.enter="saveTemplate" />
                  <button type="button" class="vg-btn vg-btn--sm vg-btn--soft" :disabled="!tplName.trim()" @click="saveTemplate">{{ t('creatorHub.find.tplSave') }}</button>
                </div>
              </div>
            </div>
              <button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="resetForm">{{ t('creatorHub.find.reset') }}</button>
            </span>
          </div>
        </div>

        <div v-if="similarFrom" class="vg-notice vg-notice--accent cf-alert" data-testid="creator-hub-market-similar"><UserSearch :size="16" /><span>{{ t('creatorHub.find.similar.banner', { handle: similarFrom, condition: conditionText }) }}</span><em><button class="vg-btn vg-btn--sm vg-btn--outline" @click="similarFrom = ''">{{ t('creatorHub.find.similar.dismiss') }}</button></em></div>
        <div class="cf-reshead">
          <span v-if="result" class="cf-sumline" data-testid="creator-hub-market-summary">
            <template v-if="hasGoods && result.fit"><b class="vg-num">{{ t('creatorHub.find.fit.sum', { loaded: formatCount(result.loaded), strong: formatCount(result.fit.strong), maybe: formatCount(result.fit.maybe) }) }}</b></template>
            <template v-else>{{ t('creatorHub.find.loaded', { loaded: formatCount(result.loaded) }) }}，{{ t('creatorHub.find.keptPre') }}<b class="vg-num">{{ formatCount(result.kept) }}</b>{{ t('creatorHub.find.keptPost') }}</template>
          </span>
          <span v-if="result && rateOf(applied)" data-testid="creator-hub-market-rate-note">{{ t('creatorHub.find.rate.hidden', { known: formatCount(result.withFulfillment || 0), n: formatCount(result.lowFulfillment || 0) }) }}</span>
          <span v-if="loading"><PageQueue name="market" :cancel="Boolean(result)">{{ result?.splits ? '' : t('creatorHub.find.loading') }}</PageQueue></span>
          <button v-else-if="canResort" type="button" class="vg-link" data-testid="creator-hub-market-resort" @click="load(1)">{{ t('creatorHub.find.resort') }}</button>
          <div class="cf-exs">
            <span class="vg-muted" :title="t('creatorHub.find.exNote')">{{ t('creatorHub.find.exclude') }}</span>
            <span class="cf-ex" :class="{ 'is-off': !rules.contactedDays }" :title="t('creatorHub.find.ex.contactedHint')">
              <Check v-if="rules.contactedDays" :size="13" />
              <select v-model.number="rules.contactedDays" :aria-label="t('creatorHub.find.ex.contactedLabel')">
                <option :value="0">{{ t('creatorHub.find.ex.contactedOff') }}</option>
                <option v-for="days in CREATOR_HUB_CONTACTED_DAY_OPTIONS" :key="days" :value="days">{{ t('creatorHub.find.ex.contacted', { days }) }}</option>
              </select>
              <b v-if="rules.contactedDays && result">{{ result.excludedByReason.contacted }}<template v-if="result.excludedByReason.queued"> · {{ t('creatorHub.outreach.itemStatus.queued') }} {{ result.excludedByReason.queued }}</template></b>
            </span>
            <button v-if="shops.length > 1" type="button" class="cf-ex" :class="{ 'is-off': !rules.otherShopDays }" :aria-pressed="Boolean(rules.otherShopDays)" :title="t('creatorHub.find.ex.otherShopHint')" data-testid="creator-hub-ex-other-shop" @click="rules.otherShopDays = rules.otherShopDays ? 0 : 30"><Check v-if="rules.otherShopDays" :size="13" />{{ t('creatorHub.find.ex.otherShop', { days: rules.otherShopDays || 30 }) }}<b v-if="rules.otherShopDays && result">{{ result.excludedByReason.otherShop }}</b></button>
            <button type="button" class="cf-ex" :class="{ 'is-off': !rules.platformInvited }" :aria-pressed="rules.platformInvited" :title="t('creatorHub.find.ex.platformInvitedHint')" @click="rules.platformInvited = !rules.platformInvited"><Check v-if="rules.platformInvited" :size="13" />{{ t('creatorHub.find.ex.platformInvited') }}<b v-if="rules.platformInvited && result">{{ result.excludedByReason.platformInvited }}</b></button>
            <button type="button" class="cf-ex" :class="{ 'is-off': !rules.connected }" :aria-pressed="rules.connected" :title="t('creatorHub.find.ex.connectedHint')" @click="rules.connected = !rules.connected"><Check v-if="rules.connected" :size="13" />{{ t('creatorHub.find.ex.connected') }}<b v-if="rules.connected && result">{{ result.excludedByReason.connected }}</b></button>
            <button type="button" class="cf-ex" :class="{ 'is-off': !rules.blocked }" :aria-pressed="rules.blocked" @click="rules.blocked = !rules.blocked"><Check v-if="rules.blocked" :size="13" />{{ t('creatorHub.find.ex.blocked') }}<b v-if="rules.blocked && result?.excludedByReason.blocked">{{ result.excludedByReason.blocked }}</b></button>
            <span v-if="result?.excludedByReason.own" class="vg-muted" :title="t('creatorHub.own.hint')" data-testid="creator-hub-ex-own">{{ t('creatorHub.own.tag') }} {{ result.excludedByReason.own }}</span>
          </div>
        </div>

        <div v-if="error" class="vg-notice vg-notice--danger cf-alert" role="alert"><AlertTriangle :size="16" /><span>{{ error }}</span><em><button v-if="needsVerify && isOwner()" class="vg-btn vg-btn--sm vg-btn--primary" @click="openVerify">{{ t('creatorHub.find.verify') }}</button><button class="vg-btn vg-btn--sm vg-btn--outline" @click="load(page)">{{ t('creatorHub.find.retry') }}</button></em></div>
        <div v-if="loading && !result" class="cf-loading"><RefreshCw :size="16" class="vg-spin" /><PageQueue name="market">{{ t('creatorHub.find.loading') }}</PageQueue></div>
        <div v-else-if="result && !rows.length && !loading" class="vg-empty">
          <span class="vg-empty__icon"><UserSearch :size="26" /></span>
          <h3>{{ t('creatorHub.find.emptyTitle') }}</h3>
          <p>{{ result.excluded ? t('creatorHub.find.emptyExcluded', { count: result.excluded }) : t('creatorHub.find.emptyDesc') }}</p>
        </div>
        <div v-else-if="result" class="ch-table-scroll cf-table-wrap" :class="{ 'is-busy': loading }">
          <table class="vg-table vg-table--compact" data-testid="creator-hub-market-table">
            <thead>
              <tr>
                <th class="chk"><input type="checkbox" :checked="allOnPage" :aria-label="t('creatorHub.discover.selectPage')" @change="togglePage" /></th>
                <th>{{ t('creatorHub.samples.colCreator') }}</th>
                <th v-if="hasGoods">{{ t('creatorHub.find.fit.col') }}</th>
                <th>{{ t('creatorHub.find.colSold') }}</th>
                <th class="num">{{ t('creatorHub.find.gmv30') }}</th>
                <th class="num" :title="t('creatorHub.find.viewsTip')">{{ t('creatorHub.find.colViews') }}</th>
                <th class="num">{{ t('creatorHub.find.engagement') }}</th>
                <th :title="t('creatorHub.find.rate.tip')">{{ t('creatorHub.find.rate.col') }}</th>
                <th>{{ t('creatorHub.find.colSellBy') }}</th>
                <th>{{ t(shops.length > 1 ? 'creatorHub.find.colShops' : 'creatorHub.find.withShop') }}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id" :class="{ 'is-selected': selected.has(row.id) }">
                <td class="chk"><input type="checkbox" :checked="selected.has(row.id)" :aria-label="row.handle" @change="toggleRow(row)" /></td>
                <td>
                  <button class="ch-person ch-person-btn" type="button" @click="emit('detail', row)">
                    <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" class="vg-avatar" :src="row.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.avatar)" />
                    <span v-else class="vg-avatar">{{ initialOf(row.nickname || row.handle) }}</span>
                    <span class="vg-list__main">
                      <span class="vg-list__title">{{ row.nickname || row.handle }}</span>
                      <span class="vg-list__sub">@{{ row.handle }} · {{ t('creatorHub.find.my.fans', { count: formatCount(row.followers) }) }}<template v-if="row.level"> · Lv.{{ row.level }}</template><template v-if="row.risingStar"> · {{ t('creatorHub.find.risingStar') }}</template></span>
                    </span>
                  </button>
                </td>
                <td v-if="hasGoods" class="cf-fit">
                  <template v-if="row.fit"><span class="km-tag" :class="FIT_TONE[row.fit.level]">{{ t(`creatorHub.find.fit.${row.fit.level}`) }}</span><small :title="fitText(row)">{{ fitText(row) }}</small></template>
                </td>
                <td class="cf-sold">
                  <span v-if="soldProducts(row).length" :title="soldProducts(row).join('\n')">{{ soldProducts(row).slice(0, 2).join(' · ') }}</span>
                  <span v-else class="vg-muted">{{ t(row.topVideos?.length ? 'creatorHub.find.noProducts' : 'creatorHub.find.noVideos') }}</span>
                  <small v-if="videoNote(row)">{{ videoNote(row) }}</small>
                </td>
                <td class="num ch-nowrap" :title="row.gmv != null ? formatMoney(row.gmv, currency) : ''">
                  <template v-if="gmvText(row)">{{ gmvText(row) }}</template><span v-else class="vg-muted">{{ t('creatorHub.find.notPublic') }}</span>
                  <small>{{ t('creatorHub.find.unitsN', { n: formatCount(row.unitsSold) }) }}</small>
                </td>
                <td class="num ch-nowrap" :title="t('creatorHub.find.viewsTip')">{{ formatCount(row.medianViews || row.avgViews) }}<small>{{ t('creatorHub.find.avgOf', { n: formatCount(row.avgViews) }) }}</small></td>
                <td class="num">{{ formatPercent(row.engagementRate, 1) }}</td>
                <td><ChRateCell :rate="row.platformFulfillmentRate" :samples="row.ourSamples" :posted="row.ourFulfilled" /></td>
                <td class="ch-nowrap">
                  <span v-if="sellByOf(row)" class="cf-by"><Radio v-if="sellByOf(row) === 'live'" :size="14" /><Video v-else :size="14" />{{ t(`creatorHub.find.sellBy.${sellByOf(row)}`) }}</span>
                  <span v-else class="vg-muted">{{ t('creatorHub.find.notPublic') }}</span>
                </td>
                <td class="cf-relcell"><div v-for="tags in [relations(row)]" :key="row.id" class="cf-rel" :title="tags.map((tag) => tag.text).join('\n')">
                  <span class="km-tag" :class="tags[0]?.tone || 'neutral'">{{ tags[0]?.text || t('creatorHub.find.never') }}</span>
                  <small v-if="tags.length > 1">{{ tags.slice(1).map((tag) => tag.text).join(' · ') }}</small>
                </div></td>
                <td><button class="vg-icon-btn" :title="t('creatorHub.discover.detail')" @click="emit('detail', row)"><Eye :size="14" /></button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="result && rows.length" class="cf-pager">
          <span>{{ t('creatorHub.find.perPage', { count: result.pageSize }) }}</span>
          <button class="vg-pg" :disabled="page <= 1 || loading" :aria-label="t('creatorHub.pager.prev')" @click="go(page - 1)"><ChevronLeft :size="14" /></button>
          <template v-for="(n, i) in pageButtons" :key="`${n}-${i}`"><button v-if="n === '…'" class="vg-pg is-gap" disabled>…</button><button v-else class="vg-pg" :class="{ 'is-active': n === page }" :disabled="loading" @click="go(n)">{{ n }}</button></template>
          <button v-if="result.hasMore" class="vg-pg is-gap" disabled>…</button>
          <button class="vg-pg" :disabled="loading || (page >= knownPages && !result.hasMore)" :aria-label="t('creatorHub.pager.next')" data-testid="creator-hub-market-next" @click="go(page + 1)"><ChevronRight :size="14" /></button>
          <span v-if="result.hasMore">{{ t(hasGoods && sortOf(applied.sort) === 'fit' ? 'creatorHub.find.fit.first' : 'creatorHub.find.fit.goOn') }}</span>
          <span v-if="result.splits" class="vg-muted cf-split" data-testid="creator-hub-market-split"><Info :size="13" />{{ t('creatorHub.find.splitNote', { n: result.splits + 1 }) }}</span>
        </div>

      <div class="co-bar cf-bar" data-testid="creator-hub-market-bar">
        <span v-if="selected.size" class="co-bar__stack">
          <template v-for="row in selectedRows.slice(0, 4)" :key="row.id">
            <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" class="vg-avatar" :src="row.avatar" alt="" referrerpolicy="no-referrer" />
            <span v-else class="vg-avatar">{{ initialOf(row.nickname || row.handle) }}</span>
          </template>
        </span>
        <span class="co-bar__count">{{ t('creatorHub.outreach.bar.selected', { count: selected.size }) }}</span>
        <button type="button" class="vg-btn vg-btn--sm vg-btn--ghost" data-testid="creator-hub-quick-pick" @click="pickOpen = true"><Zap :size="13" />{{ t('creatorHub.find.pick.open') }}</button>
        <button v-if="selected.size" class="vg-link vg-link--muted" @click="selected = new Map()">{{ t('creatorHub.outreach.bar.clear') }}</button>
        <button v-if="hasGoods && result?.fit?.strong" type="button" class="vg-btn vg-btn--sm vg-btn--ghost" :disabled="loading || pickingStrong" data-testid="creator-hub-pick-strong" @click="pickStrong"><RefreshCw v-if="pickingStrong" :size="13" class="vg-spin" /><Check v-else :size="13" />{{ t('creatorHub.find.fit.pickStrong', { n: formatCount(result.fit.strong) }) }}</button>
        <span v-if="pickedFit" class="vg-muted cf-pickedfit">{{ pickedFit }}</span>
        <ChBreakEven v-if="result" class="vg-muted" :shop-id="shop?.id" :goods="hasGoods ? goods : []" brief />
        <span v-if="selected.size > OUTREACH_TASK_MAX" class="co-bar__note"><AlertTriangle :size="14" /><span>{{ t('creatorHub.find.overTaskMax', { max: OUTREACH_TASK_MAX }) }}</span></span>
        <div class="co-bar__actions">
          <button class="vg-btn vg-btn--sm vg-btn--outline" :disabled="!selected.size" data-testid="creator-hub-export-btn" @click="exportOpen = true"><Download :size="13" />{{ t('creatorHub.find.export.open') }}</button>
          <button class="vg-btn vg-btn--sm vg-btn--outline" :disabled="!selected.size" data-testid="creator-hub-save-library" @click="saveOpen = true"><FolderPlus :size="13" />{{ t('creatorHub.find.saveLibrary') }}</button>
          <button class="vg-btn vg-btn--sm vg-btn--outline" :disabled="!selected.size" @click="outreach('message')"><MessageSquare :size="13" />{{ t('creatorHub.outreach.bar.message') }}</button>
          <button class="vg-btn vg-btn--sm vg-btn--primary" :disabled="!selected.size" @click="outreach('invite')"><Send :size="13" />{{ t('creatorHub.outreach.bar.invite') }}</button>
        </div>
      </div>
      </section>
    </template>

    <ChQuickPickDialog
      :open="pickOpen"
      :shop="shop"
      :query="shop ? { ...cleanForm(applied), shopId: shop.id } : null"
      :rules="rules"
      :condition="conditionText"
      :template="activeTpl"
      @close="pickOpen = false"
      @picked="onPicked"
    />
    <ChExportDialog :open="exportOpen" :rows="selectedRows" :all-rows="selectedRows" :shops="shops" :marks="marks" :source="t('creatorHub.find.src.market')" :file-name="exportFileName" @close="exportOpen = false" @notify="(text, tone) => emit('notify', text, tone)" />
    <ChSaveListDialog :open="saveOpen" :count="selected.size" @close="saveOpen = false" @save="saveToLibrary" />
  </div>
</template>
