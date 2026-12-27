<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { ut } from '@/lib/uiText'
import { computed, nextTick, ref, watch } from 'vue'
import {
  Activity, ArrowLeft, ArrowRight, CalendarDays, ChevronRight, Database, Download, Eye, Gem, Gift, ImageOff, Layers, Lightbulb, Megaphone,
  Package, PlaySquare, Search, ShoppingBag, Sparkles, Star, Tag, TrendingUp, Video,
} from 'lucide-vue-next'
import {
  formatBig, nextSalesNode, stagesFromSections,
  type BattleChannelMix, type BattleOpportunity, type BattleProduct, type BattleSectionGroup, type BattleShop,
} from '../../../../../../shared/shopBattle'
import ShopBattleSections from './ShopBattleSections.vue'
import ShopBattleTrend from './ShopBattleTrend.vue'
import SbNum from './SbNum.vue'
import {
  buildPrintHtml, channelColor, channelShort, donutSegments, DONUT_COLORS, highlightParts, lifeStage, LIFE_STAGES, priceRange, sparkPaths, splitPoint, waitForImages,
} from './shopBattleView'

/** 单店报告看板：数字、图表、商品卡由程序用读到的数据画，文字结论来自 AI */
/** printMode：导出 PDF 用，6 个标签页依次排开、折叠块全部展开 */
const props = defineProps<{ shop: BattleShop; regionLabel: string; printMode?: boolean }>()
defineEmits<{ back: [] }>()

const TABS = [
  { id: 'overview', get label() { return ut('k_e394d4f5f99f') } },
  { id: 'trend', get label() { return ut('k_71b44b7567c4') } },
  { id: 'products', get label() { return ut('k_e81082ca43c2') } },
  { id: 'items', get label() { return ut('k_aa97b3295038') } },
  { id: 'traffic', get label() { return ut('k_1ff2e712c897') } },
  { id: 'chance', get label() { return ut('k_755626c1a57e') } },
] as const
type TabId = (typeof TABS)[number]['id']
const tab = ref<TabId>('overview')
watch(() => props.shop.sellerId, () => { tab.value = 'overview' })

const report = computed(() => props.shop.report!)
const facts = computed(() => props.shop.facts)
const board = computed(() => props.shop.dashboard)
const currency = computed(() => facts.value?.currency || '')
const money = (value: number) => formatBig(value, currency.value)
const count = (value: number) => (value > 0 ? formatBig(value).replace(' ', '') : '0')
const avatar = computed(() => board.value?.avatar || props.shop.avatar || '')

// ===== 章节（AI 解读） =====
const byGroup = (group: BattleSectionGroup) => report.value.sections.filter((section) => section.group === group)
const historySections = computed(() => byGroup('history'))
const productSections = computed(() => byGroup('products'))
const contentSections = computed(() => byGroup('content'))
const plainSections = computed(() => report.value.sections.filter((section) => !section.group))

// ===== 走势 =====
const months = computed(() => props.shop.history || [])
const range = ref<'12' | 'all'>('all')
const shownMonths = computed(() => (range.value === '12' ? months.value.slice(-12) : months.value))
const peak = computed(() => months.value.reduce<(typeof months.value)[number] | undefined>((best, item) => (!best || item.amount > best.amount ? item : best), undefined))
const lastFull = computed(() => [...months.value].reverse().find((month) => month.days >= 28))
const stages = computed(() => stagesFromSections(historySections.value, months.value[months.value.length - 1]?.month))
const years = computed(() => props.shop.years || [])
const fading = computed(() => !!peak.value && !!lastFull.value && lastFull.value.amount / peak.value.amount < 0.8)
/** 最近 5 个整月和去年同月比 */
const yoy = computed(() => {
  const full = months.value.filter((month) => month.days >= 28)
  return full.slice(-5).flatMap((month) => {
    const [year, mm] = month.month.split('-')
    const before = months.value.find((item) => item.month === `${Number(year) - 1}-${mm}`)
    if (!before || before.amount <= 0) return []
    return [{ label: ut('k_811a06f0b5cd', [Number(mm)]), change: Math.round(((month.amount - before.amount) / before.amount) * 1000) / 10 }]
  })
})
const yoyTop = computed(() => Math.max(10, ...yoy.value.map((item) => Math.abs(item.change))))
// ===== 店铺阶段（头部右侧） =====
const life = computed(() => lifeStage(months.value))
const LIFE_TITLE = ['刚起步，量还小', '在增长', '正在爆发', '正处在高峰', '高峰已过，回落中']
const lifePct = computed(() => (life.value ? Math.max(1, Math.round(life.value.ratio * 100)) : 0))
const nextNode = computed(() => {
  const today = new Date().toISOString().slice(0, 10)
  const node = nextSalesNode(today)
  if (!node) return undefined
  const days = Math.max(0, Math.round((Date.parse(node.date) - Date.parse(today)) / 86_400_000))
  return { text: ut('k_985cce63e16a', [node.date.slice(0, 4), node.name, Number(node.date.slice(5, 7)), Number(node.date.slice(8, 10))]), days }
})
const shopAge = computed(() => {
  const listed = facts.value?.listedAt
  const until = facts.value?.dataUpdatedAt || new Date().toISOString()
  if (!listed) return ''
  const monthsOpen = (Number(until.slice(0, 4)) - Number(listed.slice(0, 4))) * 12 + Number(until.slice(5, 7)) - Number(listed.slice(5, 7))
  return monthsOpen >= 12 ? ut('k_a8459828f404', [Math.floor(monthsOpen / 12) + 1]) : ut('k_a8a88ecae443', [Math.max(1, monthsOpen)])
})

// ===== 四个指标卡：走势小图 + 一行对比 =====
const fullMonths = computed(() => months.value.filter((month) => month.days >= 28))
const recent24 = computed(() => fullMonths.value.slice(-24))
const sparks = computed(() => ({
  amount: sparkPaths(recent24.value.map((month) => month.amount)),
  sold: sparkPaths(recent24.value.map((month) => month.sold)),
  price: sparkPaths(recent24.value.map((month) => (month.sold > 0 ? month.amount / month.sold : 0))),
}))
const thisYear = computed(() => years.value[years.value.length - 1])
const monthNow = computed(() => fullMonths.value[fullMonths.value.length - 1])
const monthPrev = computed(() => fullMonths.value[fullMonths.value.length - 2])
const change = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : undefined)
const soldChange = computed(() => (monthNow.value && monthPrev.value ? change(monthNow.value.sold, monthPrev.value.sold) : undefined))
const monthPrice = computed(() => (monthNow.value && monthNow.value.sold > 0 ? monthNow.value.amount / monthNow.value.sold : 0))
const priceChange = computed(() => (monthPrice.value && avgPrice.value ? change(monthPrice.value, avgPrice.value) : undefined))
const changeText = (value: number) => `${value > 0 ? '↑' : value < 0 ? '↓' : ''} ${Math.abs(value)}%`
const onSaleShare = computed(() => (facts.value && facts.value.totalProductCount > 0 ? Math.round((facts.value.productCount / facts.value.totalProductCount) * 100) : 0))

// 标签页上的小数字
const tabCount = (id: TabId) => {
  if (id === 'products' && facts.value?.productCount) return ut('k_b06ffee9ba14', [facts.value.productCount])
  if (id === 'items' && products.value.length) return String(products.value.length)
  if (id === 'traffic' && facts.value?.authorCount) return ut('k_91f331ccc726', [count(facts.value.authorCount)])
  return ''
}

// ===== 渠道 =====
const channels = computed(() => props.shop.channels || [])
const mix = (period: string, kind: BattleChannelMix['kind']) => channels.value.find((item) => item.period === period && item.kind === kind)
const overviewMix = computed(() => mix('28', 'content') || mix('28', 'source') || mix('90', 'content'))
const overviewDonut = computed(() => donutSegments((overviewMix.value?.rows || []).map((row, index) => ({ label: row.label, share: row.soldShare, color: channelColor(row.label, index) }))))
const cardChange = computed(() => {
  const now = mix('28', 'source')?.rows.find((row) => row.label === '商品卡')
  const before = mix('90', 'source')?.rows.find((row) => row.label === '商品卡')
  if (!now || !before) return ''
  const verb = now.soldShare > before.soldShare ? '升至' : now.soldShare < before.soldShare ? '降至' : '持平在'
  return ut('k_e26b9998b3dd', [before.soldShare, verb, now.soldShare])
})
const creator90 = computed(() => mix('90', 'source')?.rows.find((row) => row.label === '达人带货'))

// ===== 商品 =====
const products = computed(() => props.shop.products || [])
const teardownOf = (product: BattleProduct) => (report.value.teardowns || []).find((item) => item.productId === product.id)
const nameOf = (product: BattleProduct) => teardownOf(product)?.name || product.title
const nameById = (id: string, fallback: string) => {
  const product = products.value.find((item) => item.id === id)
  return product ? nameOf(product) : fallback
}
const mainChannel = (product: BattleProduct) => [...product.channels].sort((a, b) => parseFloat(b.share) - parseFloat(a.share))[0]
const hot = computed(() => [...products.value].filter((item) => item.sold28 > 0).sort((a, b) => b.sold28 - a.sold28))
/** 近 28 天全店销售额：用渠道表各行加起来 */
const total28 = computed(() => (mix('28', 'source') || mix('28', 'content'))?.rows.reduce((sum, row) => sum + row.amount, 0) || 0)
const hotTop = computed(() => hot.value.slice(0, 5))
const hotMax = computed(() => Math.max(1, ...hotTop.value.map((item) => item.amount28)))
const shareOf = (product: BattleProduct) => (total28.value > 0 ? Math.round((product.amount28 / total28.value) * 100) : 0)
const hotShare = computed(() => (total28.value > 0 ? Math.min(100, Math.round((hotTop.value.reduce((sum, item) => sum + item.amount28, 0) / total28.value) * 100)) : 0))
const isNew = (product: BattleProduct) => {
  const until = Date.parse(facts.value?.dataUpdatedAt?.slice(0, 10) || '')
  const listed = Date.parse(product.listedAt || '')
  return Number.isFinite(until) && Number.isFinite(listed) && until - listed <= 30 * 86_400_000 && until >= listed
}
const avgPrice = computed(() => (facts.value && facts.value.soldCount > 0 ? facts.value.saleAmount / facts.value.soldCount : 0))
const categoryDonut = computed(() => donutSegments((board.value?.categories || []).map((row, index) => ({ ...row, color: row.label === '其他' ? DONUT_COLORS[4] : DONUT_COLORS[index] }))))
const priceBars = computed(() => {
  const list = (hot.value.length ? hot.value : [...products.value].sort((a, b) => b.amountTotal - a.amountTotal)).filter((item) => item.avgPrice > 0).slice(0, 6)
  const max = Math.max(1, ...list.map((item) => item.avgPrice))
  return list.map((item) => ({ product: item, width: Math.max(4, (item.avgPrice / max) * 100) }))
})
const priceRows = computed(() => [...products.value].sort((a, b) => b.sold28 - a.sold28 || b.soldTotal - a.soldTotal))

// 爆款拆解：左边列表，右边详情
const itemSort = ref<'28' | 'all'>('28')
const itemQuery = ref('')
const itemList = computed(() => {
  const key = itemQuery.value.trim().toLowerCase()
  return [...products.value]
    .filter((item) => !key || nameOf(item).toLowerCase().includes(key) || item.title.toLowerCase().includes(key))
    .sort((a, b) => (itemSort.value === '28' ? b.sold28 - a.sold28 || b.soldTotal - a.soldTotal : b.soldTotal - a.soldTotal))
})
const pickedId = ref('')
const picked = computed(() => itemList.value.find((item) => item.id === pickedId.value) || itemList.value[0])
const FACTOR_ICON: Array<[RegExp, unknown]> = [[/款|货|品/, Gem], [/价/, Tag], [/打法|推|流量|渠道/, Megaphone], [/现状|近况|节奏/, Activity], [/礼|包装/, Gift]]
const factorIcon = (head: string) => FACTOR_ICON.find(([pattern]) => pattern.test(head))?.[1] ?? Sparkles

// ===== 直播 / 视频 =====
const liveMode = ref<'live' | 'video'>('live')
const live28 = computed(() => board.value?.lives.find((item) => item.period === '28') || board.value?.lives[0])
const video28 = computed(() => board.value?.videos.find((item) => item.period === '28') || board.value?.videos[0])
const video90 = computed(() => board.value?.videos.find((item) => item.period === '90') || video28.value)
const durationText = (minutes: number) => (minutes >= 60 ? ut('k_a407dd94a3c0', [Math.floor(minutes / 60), String(minutes % 60).padStart(2, '0')]) : ut('k_e509c2dedc08', [minutes]))
const dateText = (date: string) => (date ? ut('k_b33f8fa7f532', [Number(date.slice(5, 7)), Number(date.slice(8, 10))]) : '—')

// ===== 机会 =====
const OPP_ICON: Array<[RegExp, unknown]> = [[/新品|上新|礼/, Gift], [/内容|视频|直播/, PlaySquare], [/渠道/, Layers], [/季|波动|淡/, TrendingUp], [/价/, Tag], [/节|备货|窗口/, CalendarDays]]
const oppIcon = (title: string) => OPP_ICON.find(([pattern]) => pattern.test(title))?.[1] ?? Lightbulb
const opportunities = computed<BattleOpportunity[]>(() => {
  if (report.value.opportunities?.length) return report.value.opportunities
  // 旧版报告没有机会表：用弱点凑出来
  return report.value.weaknesses.map((item) => {
    const { head, body } = splitPoint(item)
    return { title: head || ut('k_2ed6f899e485'), evidence: body, action: '', priority: '中' as const }
  })
})
const hasAction = computed(() => opportunities.value.some((item) => item.action))
const oppFilter = ref<'all' | BattleOpportunity['priority']>('all')
const shownOpps = computed(() => opportunities.value.filter((item) => oppFilter.value === 'all' || item.priority === oppFilter.value))
const PRIORITY_TONE: Record<string, string> = { 高: 'high', 中: 'mid', 低: 'low', 待验证: 'wait' }

// ===== 导出 PDF =====
/** 导出时爆款逐个列出：有 AI 拆解的全部，没有就取近 28 天卖得最多的 6 款 */
const printItems = computed(() => {
  const torn = [...products.value].filter((item) => teardownOf(item)).sort((a, b) => b.amountTotal - a.amountTotal)
  return torn.length ? torn : hot.value.slice(0, 6)
})
const detailItems = computed(() => (props.printMode ? printItems.value : picked.value ? [picked.value] : []))
const tabNo = (id: TabId) => String(TABS.findIndex((item) => item.id === id) + 1).padStart(2, '0')
const tabLabel = (id: TabId) => TABS.find((item) => item.id === id)?.label || ''
const printing = ref(false)
const exportState = ref<{ busy: boolean; text: string; error: boolean }>({ busy: false, text: '', error: false })
const printHost = ref<HTMLElement>()
async function exportPdf() {
  if (exportState.value.busy) return
  exportState.value = { busy: true, text: ut('k_3d6b408d82df'), error: false }
  printing.value = true
  try {
    await nextTick()
    const host = printHost.value
    if (!host || !host.querySelector('.sbr-pane')) throw new Error(ut('k_fa01ea4c4243'))
    await waitForImages(host)
    const html = buildPrintHtml(host.innerHTML, `${props.shop.name} 竞店分析报告`)
    printing.value = false
    const result = await window.api.shopBattle.exportPdf({ html, fileName: `${props.shop.name}-竞店分析-${new Date().toISOString().slice(0, 10)}` })
    exportState.value = result ? { busy: false, text: ut('k_35f670828a53'), error: false } : { busy: false, text: '', error: false }
  } catch (error) {
    exportState.value = { busy: false, text: ut('k_6bf67c5f46d6', [error instanceof Error ? error.message : String(error)]), error: true }
  } finally {
    printing.value = false
  }
}
</script>

<template>
  <div class="sbr" :class="{ 'is-print': printMode }" :data-testid="printMode ? undefined : 'sb-report'">
    <!-- 店铺头 -->
    <header class="sbr-head">
      <div class="sbr-hero">
        <div class="sbr-hero__left">
          <div class="sbr-head__main">
            <img v-if="avatar" class="sbr-head__logo" :src="avatar" alt="" referrerpolicy="no-referrer" />
            <i v-else class="sbr-head__logo sbr-ph"><ShoppingBag :size="22" /></i>
            <div class="sbr-head__name">
              <small class="sbr-eyebrow">{{ ut('k_c42d14ac80db') }}</small>
              <h1 :title="shop.name">{{ shop.name }}</h1>
              <p>
                <span>{{ ut('k_5f8c4521c626', [regionLabel]) }}</span>
                <span v-if="facts?.category">{{ facts.category }}</span>
                <span v-if="facts?.rating" class="sbr-head__star"><Star :size="12" />{{ facts.rating }}</span>
                <span v-if="facts?.listedAt">{{ ut('k_fa299a91afe5', [facts.listedAt.slice(0, 7), shopAge ? ` · ${shopAge}` : '']) }}</span>
              </p>
            </div>
          </div>
          <div class="sbr-hero__ops">
            <template v-if="!printMode">
              <button class="prd-btn prd-btn--primary prd-btn--sm sbr-back" data-testid="sb-report-export" :disabled="exportState.busy" v-need="'exportDelete'" @click="exportPdf"><Download :size="14" />{{ exportState.busy ? ut('k_5f4131821985') : ut('k_c6cbf10b8b90') }}</button>
              <button class="prd-btn prd-btn--ghost prd-btn--sm sbr-back" data-testid="sb-report-back" @click="$emit('back')"><ArrowLeft :size="14" />{{ ut('k_4885b69a1ccf') }}</button>
              <small v-if="exportState.text" class="sbr-export-msg" :class="{ 'is-error': exportState.error }">{{ exportState.text }}</small>
            </template>
            <small class="sbr-head__date">{{ printMode ? ut('k_7b9b7f6e9935', [facts?.dataUpdatedAt?.slice(0, 10) || '—']) : ut('k_5161ce06a5ed', [facts?.dataUpdatedAt?.slice(0, 10) || '—']) }}</small>
          </div>
        </div>
        <div v-if="life" class="sbr-life" :class="{ 'is-down': life.index === 4 }" data-testid="sb-life">
          <div class="sbr-life__top"><small class="sbr-eyebrow">{{ ut('k_7458eab6c28a') }}</small><small>{{ ut('k_d00c2a1a177a') }}</small></div>
          <div class="sbr-life__title"><b>{{ LIFE_TITLE[life.index] }}</b><span>{{ ut('k_feebefd8583b', [life.month]) }} <em>{{ lifePct }}%</em></span></div>
          <div class="sbr-life__track"><i :style="{ left: `${life.index * 25}%` }" /></div>
          <div class="sbr-life__stages"><span v-for="(name, index) in LIFE_STAGES" :key="name" :class="{ 'is-on': index === life.index }">{{ name }}</span></div>
          <div v-if="nextNode" class="sbr-life__next"><em>{{ ut('k_4e61267291ff') }}</em>{{ nextNode.text }}{{ nextNode.days ? ut('k_ed1c6abd4b59', [nextNode.days]) : '' }}</div>
        </div>
      </div>
      <nav v-if="!printMode" class="sbr-tabs">
        <button v-for="item in TABS" :key="item.id" :class="{ 'is-active': tab === item.id }" @click="tab = item.id">{{ item.label }}<em v-if="tabCount(item.id)">{{ tabCount(item.id) }}</em></button>
      </nav>
    </header>

    <!-- 店铺概览 -->
    <section v-if="printMode || tab === 'overview'" class="sbr-pane">
      <h2 v-if="printMode" class="sbr-print-title"><i>{{ tabNo('overview') }}</i>{{ tabLabel('overview') }}</h2>
      <div class="sbr-insight">
        <i class="sbr-insight__q">“</i>
        <div>
          <small class="sbr-eyebrow">{{ ut('k_eb63703aaeab') }}</small>
          <p><template v-for="(part, index) in highlightParts(report.headline)" :key="index"><b v-if="part.hl">{{ part.text }}</b><template v-else>{{ part.text }}</template></template></p>
        </div>
      </div>
      <div v-if="facts" class="sbr-kpis">
        <div class="sbr-kpi">
          <small><Database :size="14" />{{ ut('k_3e88fe6be8c4') }}</small>
          <b><SbNum :text="money(facts.saleAmount)" /></b>
          <svg v-if="sparks.amount" class="sbr-spark" viewBox="0 0 300 40" preserveAspectRatio="none"><path :d="sparks.amount.area" class="is-area" /><path :d="sparks.amount.line" class="is-line" /></svg>
          <div v-if="thisYear" class="sbr-kpi__ft"><span>{{ ut('k_86e8a2fc7a29', [thisYear.year, money(thisYear.amount)]) }}</span><em v-if="facts.saleAmount > 0">{{ ut('k_c7cd734d0df0', [Math.round((thisYear.amount / facts.saleAmount) * 100)]) }}</em></div>
        </div>
        <div class="sbr-kpi">
          <small><ShoppingBag :size="14" />{{ ut('k_d92cb3baea86') }}</small>
          <b><SbNum :text="ut('k_caed2e1be7af', [count(facts.soldCount)])" /></b>
          <svg v-if="sparks.sold" class="sbr-spark" viewBox="0 0 300 40" preserveAspectRatio="none"><path :d="sparks.sold.area" class="is-area" /><path :d="sparks.sold.line" class="is-line" /></svg>
          <div v-if="monthNow" class="sbr-kpi__ft"><span>{{ ut('k_b107af4dfb40', [monthNow.month, count(monthNow.sold)]) }}</span><em v-if="soldChange !== undefined" :class="soldChange >= 0 ? 'is-up' : 'is-down'">{{ ut('k_ad1f29f92073', [changeText(soldChange)]) }}</em></div>
        </div>
        <div class="sbr-kpi">
          <small><Tag :size="14" />{{ ut('k_c44ba31b00f6') }}</small>
          <b><SbNum :text="money(avgPrice)" /></b>
          <svg v-if="sparks.price" class="sbr-spark" viewBox="0 0 300 40" preserveAspectRatio="none"><path :d="sparks.price.area" class="is-area" /><path :d="sparks.price.line" class="is-line" /></svg>
          <div v-if="monthPrice" class="sbr-kpi__ft"><span>{{ monthNow!.month }} {{ money(monthPrice) }}</span><em v-if="priceChange !== undefined" :class="priceChange >= 0 ? 'is-up' : 'is-down'">{{ ut('k_d6fc70811e09', [changeText(priceChange)]) }}</em></div>
        </div>
        <div class="sbr-kpi">
          <small><Package :size="14" />{{ ut('k_5dd304452b24') }}</small>
          <b><SbNum :text="ut('k_b06ffee9ba14', [facts.productCount])" /></b>
          <div class="sbr-kpi__meter"><i :style="{ width: `${Math.max(2, onSaleShare)}%` }" /></div>
          <div class="sbr-kpi__ft"><span>{{ ut('k_953a70e82d70', [facts.totalProductCount]) }}</span><em>{{ ut('k_b5f30f62e0ac', [onSaleShare]) }}</em></div>
        </div>
      </div>
      <div class="sbr-row sbr-row--trend">
        <div v-if="months.length" class="sbr-card">
          <div class="sbr-card__head">
            <h3>{{ ut('k_ceb9d62d6feb') }}</h3><small>{{ ut('k_7bae1e0954ac') }}</small>
            <div v-if="!printMode" class="sbr-seg"><button :class="{ 'is-active': range === '12' }" @click="range = '12'">{{ ut('k_3d232bdb8c91') }}</button><button :class="{ 'is-active': range === 'all' }" @click="range = 'all'">{{ ut('k_778fc8f99453') }}</button></div>
          </div>
          <ShopBattleTrend :months="shownMonths" :currency="currency" kind="area" show-avg />
          <div class="sbr-legend"><span><i :style="{ background: 'var(--theme-accent)' }" />{{ ut('k_a938584c7831') }}</span><span><i class="is-dash" />{{ ut('k_d33229cd5406') }}</span><span><i class="is-dot" />{{ ut('k_5d5dcc104880') }}</span></div>
        </div>
        <div v-if="overviewMix" class="sbr-card sbr-chan">
          <div class="sbr-card__head"><h3>{{ ut('k_210d3814e34e') }}</h3><small>{{ ut('k_ed92ce4d73a7', [overviewMix.period]) }}</small></div>
          <div class="sbr-chan__bar"><i v-for="seg in overviewDonut" :key="seg.label" :style="{ flex: Math.max(0.5, seg.share), background: seg.color }" /></div>
          <ul class="sbr-chan__rows">
            <li v-for="(row, index) in overviewMix.rows" :key="row.label">
              <i :style="{ background: channelColor(row.label, index) }" />
              <span><b>{{ row.label }}</b><small>{{ ut('k_ea6812eab8b1', [count(row.sold), money(row.amount)]) }}</small></span>
              <em>{{ Math.round(row.soldShare) }}%</em>
            </li>
          </ul>
          <p v-if="cardChange" class="sbr-chan__note">{{ cardChange }}</p>
        </div>
      </div>
      <div v-if="hot.length" class="sbr-card">
        <div class="sbr-card__head"><h3>{{ ut('k_eec22dcfbcb3') }}</h3><small>{{ ut('k_c08920db9c1a', [hotShare ? ut('k_f968a1747fad', [hotTop.length, hotShare]) : '']) }}</small><button v-if="!printMode" class="sbr-link" @click="tab = 'items'">{{ ut('k_ed2172fd7894') }}<ArrowRight :size="14" /></button></div>
        <table class="sbr-table sbr-hot">
          <thead><tr><th style="width: 52px">#</th><th>{{ ut('k_004922066efd') }}</th><th class="num">{{ ut('k_07e0a0f1b15b') }}</th><th class="num" style="width: 300px">{{ ut('k_1cbad786cf99', [total28 ? ut('k_8138bd7f42ed') : '']) }}</th><th style="width: 100px">{{ ut('k_ab53a388df15') }}</th></tr></thead>
          <tbody>
            <tr v-for="(product, index) in hotTop" :key="product.id" class="is-click" @click="pickedId = product.id; tab = 'items'">
              <td class="sbr-hot__rank" :class="{ 'is-top': index < 3 }">{{ String(index + 1).padStart(2, '0') }}</td>
              <td>
                <div class="sbr-prod">
                  <img v-if="product.cover" :src="product.cover" alt="" referrerpolicy="no-referrer" loading="lazy" /><i v-else class="sbr-ph"><ImageOff :size="14" /></i>
                  <span class="sbr-prod__text"><b><span :title="product.title">{{ nameOf(product) }}</span><em v-if="isNew(product)" class="sbr-new">{{ ut('k_b24dd99fdbde') }}</em></b><small>{{ ut('k_457f253b76fb', [product.listedAt || '—', product.avgPrice ? ut('k_2712b3144d8d', [money(product.avgPrice)]) : '']) }}</small></span>
                </div>
              </td>
              <td class="num sbr-hot__sold">{{ product.sold28.toLocaleString() }}</td>
              <td class="num">
                <div class="sbr-hot__amt"><b>{{ money(product.amount28) }}</b><i><u :style="{ width: `${Math.max(3, (product.amount28 / hotMax) * 100)}%` }" /></i><small v-if="total28">{{ shareOf(product) }}%</small></div>
              </td>
              <td><span v-if="mainChannel(product)" class="sbr-tag">{{ channelShort(mainChannel(product)!.label) }}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="report.loop?.length" class="sbr-card">
        <div class="sbr-card__head"><h3>{{ ut('k_22f8e938aad9') }}</h3><small>{{ ut('k_fa4b2b041aaf') }}</small></div>
        <ol class="sbr-timeline" :style="{ '--n': report.loop.length }">
          <li v-for="(step, index) in report.loop" :key="index" :class="{ 'is-last': index === report.loop.length - 1 }">
            <i />
            <small>STEP {{ String(index + 1).padStart(2, '0') }}</small>
            <b>{{ step.title }}</b>
            <p><template v-for="(part, k) in highlightParts(step.detail)" :key="k"><strong v-if="part.hl">{{ part.text }}</strong><template v-else>{{ part.text }}</template></template></p>
          </li>
        </ol>
      </div>
      <details v-if="report.keyPoints.length" class="sbr-ai" :open="printMode">
        <summary><Sparkles :size="14" />{{ ut('k_0b74cf1fd1ee') }}<small>{{ ut('k_29a5be590922', [report.keyPoints.length]) }}</small></summary>
        <ul class="sbr-points">
          <li v-for="(item, index) in report.keyPoints" :key="index"><b>{{ splitPoint(item).head }}</b><span>{{ splitPoint(item).body }}</span></li>
        </ul>
      </details>
    </section>

    <!-- 销售趋势 -->
    <section v-if="printMode || tab === 'trend'" class="sbr-pane">
      <h2 v-if="printMode" class="sbr-print-title"><i>{{ tabNo('trend') }}</i>{{ tabLabel('trend') }}</h2>
      <div v-if="months.length" class="sbr-card">
        <div class="sbr-card__head">
          <h3>{{ ut('k_d87bc0c896a4') }}</h3>
          <small v-if="stages.length">{{ ut('k_6d15a813595b', [stages.length]) }}</small>
          <div v-if="!printMode" class="sbr-seg"><button :class="{ 'is-active': range === 'all' }" @click="range = 'all'">{{ ut('k_778fc8f99453') }}</button><button :class="{ 'is-active': range === '12' }" @click="range = '12'">{{ ut('k_3d232bdb8c91') }}</button></div>
        </div>
        <ShopBattleTrend :months="shownMonths" :currency="currency" kind="bar" :stages="stages" :fade-last-stage="fading" />
      </div>
      <div class="sbr-row sbr-row--half">
        <div v-if="years.length" class="sbr-card">
          <div class="sbr-card__head"><h3>{{ ut('k_d7f936000235') }}</h3></div>
          <table class="sbr-table sbr-table--center">
            <thead><tr><th>{{ ut('k_c668c7a28f7c') }}</th><th>{{ ut('k_1002a2a014cc') }}</th><th>{{ ut('k_31ce1fba3891') }}</th><th>{{ ut('k_c44ba31b00f6') }}</th><th>{{ ut('k_be479c830da9') }}</th></tr></thead>
            <tbody>
              <tr v-for="year in years" :key="year.year">
                <td><b>{{ year.year }}</b><small v-if="year.months < 12">{{ ut('k_af68e94e0017', [year.months]) }}</small></td>
                <td>{{ money(year.amount) }}</td><td>{{ ut('k_bd148134294a', [count(year.sold)]) }}</td><td>{{ money(year.avgPrice) }}</td><td>{{ ut('k_811a06f0b5cd', [year.peakMonth.slice(5)]) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="yoy.length" class="sbr-card">
          <div class="sbr-card__head"><h3>{{ ut('k_bc7ccd42fe91') }}</h3><small>{{ ut('k_88d76c1ca7f3') }}</small></div>
          <div class="sbr-yoy">
            <div v-for="item in yoy" :key="item.label" class="sbr-yoy__col">
              <div class="sbr-yoy__up"><i v-if="item.change > 0" :style="{ height: `${(item.change / yoyTop) * 78}%` }"><em>+{{ item.change }}%</em></i></div>
              <div class="sbr-yoy__down"><i v-if="item.change < 0" :style="{ height: `${(-item.change / yoyTop) * 78}%` }"><em>{{ item.change }}%</em></i></div>
              <small>{{ item.label }}</small>
            </div>
          </div>
        </div>
      </div>
      <details v-if="historySections.length" class="sbr-ai" open>
        <summary><Sparkles :size="14" />{{ ut('k_eee737677064') }}<small>{{ ut('k_8cf94b32fd96', [historySections.length]) }}</small></summary>
        <ShopBattleSections :sections="historySections" />
      </details>
    </section>

    <!-- 选品与定价 -->
    <section v-if="printMode || tab === 'products'" class="sbr-pane">
      <h2 v-if="printMode" class="sbr-print-title"><i>{{ tabNo('products') }}</i>{{ tabLabel('products') }}</h2>
      <div class="sbr-row sbr-row--half">
        <div v-if="categoryDonut.length" class="sbr-card">
          <div class="sbr-card__head"><h3>{{ ut('k_751b884e382b') }}</h3><small>{{ ut('k_c320a30b41a2') }}</small></div>
          <div class="sbr-donut">
            <div class="sbr-donut__ring">
              <svg viewBox="0 0 42 42"><circle v-for="seg in categoryDonut" :key="seg.label" cx="21" cy="21" r="15.915" :stroke="seg.color" :stroke-dasharray="seg.dash" :stroke-dashoffset="seg.offset" /></svg>
              <span><small>{{ ut('k_76be90cdd462') }}</small><b class="is-sm">{{ ut('k_bd148134294a', [count(board?.categorySold || 0)]) }}</b></span>
            </div>
            <ul>
              <li v-for="seg in categoryDonut" :key="seg.label"><i :style="{ background: seg.color }" />{{ seg.label }}<b>{{ seg.share }}%</b></li>
            </ul>
          </div>
        </div>
        <div v-if="priceBars.length" class="sbr-card">
          <div class="sbr-card__head"><h3>{{ ut('k_4d7c48d1b2f3') }}</h3><small>{{ hot.length ? ut('k_65b67bb35bfc') : ut('k_9fa231d00610') }}</small></div>
          <div class="sbr-hbars">
            <div v-for="bar in priceBars" :key="bar.product.id"><span :title="bar.product.title">{{ nameOf(bar.product) }}</span><i><b :style="{ width: `${bar.width}%` }" /></i><em>{{ money(bar.product.avgPrice) }}</em></div>
          </div>
        </div>
      </div>
      <div v-if="priceRows.length" class="sbr-card">
        <div class="sbr-card__head"><h3>{{ ut('k_d431e2a66c57') }}</h3></div>
        <table class="sbr-table">
          <thead><tr><th>{{ ut('k_47b74133f281') }}</th><th class="num">{{ ut('k_7431f90501d6') }}</th><th class="num">{{ ut('k_7fa0eef32dc1') }}</th><th class="num is-hl">{{ ut('k_4d7f0e914366') }}</th><th class="num">{{ ut('k_ed49eb48814c') }}</th><th class="num">{{ ut('k_d92cb3baea86') }}</th></tr></thead>
          <tbody>
            <tr v-for="product in priceRows" :key="product.id">
              <td><div class="sbr-prod"><img v-if="product.cover" :src="product.cover" alt="" referrerpolicy="no-referrer" loading="lazy" /><i v-else class="sbr-ph"><ImageOff :size="14" /></i><b :title="product.title">{{ nameOf(product) }}</b></div></td>
              <td class="num">{{ priceRange(product.price, currency) }}</td>
              <td class="num is-dim">{{ priceRange(product.originalPrice, currency) }}</td>
              <td class="num is-hl"><b>{{ money(product.avgPrice) }}</b></td>
              <td class="num">{{ product.sold28 ? ut('k_caed2e1be7af', [product.sold28.toLocaleString()]) : '—' }}</td>
              <td class="num">{{ product.soldTotal ? ut('k_caed2e1be7af', [count(product.soldTotal)]) : '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <details v-if="productSections.length" class="sbr-ai" open>
        <summary><Sparkles :size="14" />{{ ut('k_5a1515cf40ba') }}<small>{{ ut('k_8cf94b32fd96', [productSections.length]) }}</small></summary>
        <ShopBattleSections :sections="productSections" />
      </details>
    </section>

    <!-- 爆款拆解 -->
    <h2 v-if="printMode" class="sbr-print-title is-break"><i>{{ tabNo('items') }}</i>{{ tabLabel('items') }}</h2>
    <section v-if="printMode || tab === 'items'" class="sbr-pane sbr-items">
      <aside v-if="!printMode" class="sbr-card sbr-items__list">
        <div class="sbr-card__head">
          <h3>{{ ut('k_b69a84ebe588') }}</h3>
          <select v-model="itemSort" class="sbr-select"><option value="28">{{ ut('k_7949bbc921fa') }}</option><option value="all">{{ ut('k_884c1331c135') }}</option></select>
        </div>
        <label class="sbr-search"><Search :size="14" /><input v-model="itemQuery" :placeholder="ut('k_5e4e90c2d495')" /></label>
        <button v-for="(product, index) in itemList" :key="product.id" class="sbr-pick" :class="{ 'is-active': picked?.id === product.id }" @click="pickedId = product.id">
          <span class="sbr-pick__no" :class="index < 3 && `is-top${index + 1}`">{{ index + 1 }}</span>
          <img v-if="product.cover" :src="product.cover" alt="" referrerpolicy="no-referrer" loading="lazy" />
          <i v-else class="sbr-ph"><ImageOff :size="14" /></i>
          <span class="sbr-pick__text"><b :title="product.title">{{ nameOf(product) }}</b><small>{{ ut('k_8027c321980d', [itemSort === '28' ? ut('k_7949bbc921fa') : ut('k_884c1331c135'), (itemSort === '28' ? product.sold28 : product.soldTotal).toLocaleString()]) }}</small></span>
          <ChevronRight :size="16" />
        </button>
        <p v-if="!itemList.length" class="sbr-empty">{{ ut('k_8d0b88b5d4a1') }}</p>
      </aside>
      <div v-for="item in detailItems" :key="item.id" class="sbr-card sbr-detail" data-testid="sb-teardown">
        <div class="sbr-detail__top">
          <img v-if="item.cover" class="sbr-detail__img" :src="item.cover" alt="" referrerpolicy="no-referrer" />
          <i v-else class="sbr-detail__img sbr-ph"><ImageOff :size="28" /></i>
          <div class="sbr-detail__info">
            <div class="sbr-detail__title">
              <h2 :title="item.title">{{ nameOf(item) }}</h2>
              <span class="sbr-chip" :class="item.offShelf ? 'is-off' : 'is-node'">{{ item.offShelf ? ut('k_b07628f2f19a') : ut('k_19f18d2c2234') }}</span>
            </div>
            <p v-if="teardownOf(item)?.tag" class="sbr-detail__tag">{{ teardownOf(item)?.tag }}</p>
            <dl>
              <div><dt><CalendarDays :size="15" />{{ ut('k_08bd000cc5e8') }}</dt><dd>{{ item.listedAt || '—' }}</dd></div>
              <div><dt><Tag :size="15" />{{ ut('k_4e9f2fb9ca12') }}</dt><dd>{{ priceRange(item.price, currency) }}</dd></div>
              <div><dt><Video :size="15" />{{ ut('k_8d29ed2f5dcd') }}</dt><dd>{{ ut('k_67ae16515082', [item.authors, item.videos, item.lives]) }}</dd></div>
            </dl>
          </div>
        </div>
        <div class="sbr-detail__kpis">
          <div><small>{{ ut('k_ed49eb48814c') }}</small><b><SbNum :text="ut('k_caed2e1be7af', [item.sold28.toLocaleString()])" /></b></div>
          <div><small>{{ ut('k_3e88fe6be8c4') }}</small><b><SbNum :text="money(item.amountTotal)" /></b><em>{{ ut('k_44cdd9645ea3', [count(item.soldTotal)]) }}</em></div>
          <div><small>{{ ut('k_4d7f0e914366') }}</small><b><SbNum :text="money(item.avgPrice)" /></b></div>
        </div>
        <div v-if="item.channels.length" class="sbr-detail__box">
          <h4>{{ ut('k_3390569155e8') }}</h4>
          <div class="sbr-detail__mix">
            <p>{{ ut('k_0e3245f95b9c', [mainChannel(item)?.label]) }} <b>{{ mainChannel(item)?.share }}</b><small>{{ ut('k_b1264495948a') }}</small></p>
            <div class="sbr-bar"><i v-for="(channel, index) in item.channels" :key="channel.label" :style="{ width: channel.share, background: channelColor(channel.label, index) }" /></div>
            <div class="sbr-legend"><span v-for="(channel, index) in item.channels" :key="channel.label"><i :style="{ background: channelColor(channel.label, index) }" />{{ channel.label }} {{ channel.share }}</span></div>
          </div>
        </div>
        <div v-if="teardownOf(item)?.points.length" class="sbr-detail__box">
          <h4>{{ ut('k_9044a92e7bea') }}</h4>
          <div class="sbr-factors">
            <div v-for="(point, index) in teardownOf(item)!.points" :key="index">
              <component :is="factorIcon(splitPoint(point).head)" :size="20" />
              <span><b>{{ splitPoint(point).head || ut('k_daa243a42749', [index + 1]) }}</b><p>{{ splitPoint(point).body }}</p></span>
            </div>
          </div>
        </div>
        <p v-else class="sbr-empty">{{ ut('k_7fd0aa7d4439') }}</p>
      </div>
    </section>

    <!-- 流量与达人 -->
    <section v-if="printMode || tab === 'traffic'" class="sbr-pane">
      <h2 v-if="printMode" class="sbr-print-title"><i>{{ tabNo('traffic') }}</i>{{ tabLabel('traffic') }}</h2>
      <div v-if="cardChange" class="sbr-banner"><Sparkles :size="17" /><b>{{ ut('k_79f1490bb8f9') }}</b><span><template v-for="(part, k) in highlightParts(cardChange)" :key="k"><strong v-if="part.hl">{{ part.text }}</strong><template v-else>{{ part.text }}</template></template></span></div>
      <div v-if="channels.length" class="sbr-row sbr-row--half" data-testid="sb-channels">
        <div v-for="kind in (['source', 'content'] as const).filter((k) => mix('28', k) || mix('90', k))" :key="kind" class="sbr-card">
          <div class="sbr-card__head"><h3>{{ ut('k_fc7fabbfda6e', [kind === 'source' ? ut('k_1f47c3ec6e1c') : ut('k_dd9151d5281e')]) }}</h3></div>
          <div class="sbr-stack">
            <div v-for="period in ['28', '90'].filter((p) => mix(p, kind))" :key="period" class="sbr-stack__row">
              <small>{{ ut('k_88b918fe1c00', [period]) }}</small>
              <div class="sbr-stack__bar">
                <i v-for="(row, index) in mix(period, kind)!.rows" :key="row.label" :style="{ width: `${row.soldShare}%`, background: channelColor(row.label, index) }" :title="ut('k_4625ec0679ab', [row.label, row.soldShare, count(row.sold), money(row.amount)])">{{ row.soldShare >= 9 ? `${Math.round(row.soldShare)}%` : '' }}</i>
              </div>
            </div>
            <div class="sbr-legend is-center"><span v-for="(row, index) in (mix('28', kind) || mix('90', kind))!.rows" :key="row.label"><i :style="{ background: channelColor(row.label, index) }" />{{ channelShort(row.label) }}</span></div>
          </div>
        </div>
      </div>
      <div class="sbr-row sbr-row--traffic">
        <div v-if="live28 || video28" class="sbr-card">
          <div class="sbr-card__head">
            <h3>{{ printMode ? ut('k_90e6652d9855') : liveMode === 'live' ? ut('k_e1c479f175aa') : ut('k_ea7cc1edcf3c') }}</h3>
            <div v-if="!printMode" class="sbr-seg"><button :class="{ 'is-active': liveMode === 'live' }" @click="liveMode = 'live'">{{ ut('k_249a2559594b') }}</button><button :class="{ 'is-active': liveMode === 'video' }" @click="liveMode = 'video'">{{ ut('k_11e66c5efe7e') }}</button></div>
          </div>
          <template v-if="(printMode || liveMode === 'live') && live28">
            <div class="sbr-minis">
              <div><Video :size="18" /><span><small>{{ ut('k_9450f648c30b', [live28.period]) }}</small><b><SbNum :text="ut('k_5645483f33fb', [live28.count.toLocaleString()])" /></b></span></div>
              <div><Layers :size="18" /><span><small>{{ ut('k_8a6499ec6000') }}</small><b><SbNum :text="ut('k_caed2e1be7af', [live28.avgSold])" /></b></span></div>
              <div><Eye :size="18" /><span><small>{{ ut('k_209bb5b1deae') }}</small><b><SbNum :text="ut('k_d0686db48c2a', [live28.avgViewers.toLocaleString()])" /></b></span></div>
            </div>
            <table class="sbr-table">
              <thead><tr><th>{{ ut('k_b6fed9af8313') }}</th><th>{{ ut('k_944314b3dd7c') }}</th><th>{{ ut('k_29d0552d2e4c') }}</th><th class="num">{{ ut('k_31ce1fba3891') }}</th><th class="num">{{ ut('k_1002a2a014cc') }}</th></tr></thead>
              <tbody>
                <tr v-for="item in live28.list.slice(0, 5)" :key="item.date + item.title"><td>{{ dateText(item.date) }}</td><td class="is-clip" :title="item.title">{{ item.title }}</td><td>{{ durationText(item.minutes) }}</td><td class="num">{{ ut('k_caed2e1be7af', [item.sold.toLocaleString()]) }}</td><td class="num">{{ money(item.amount) }}</td></tr>
              </tbody>
            </table>
          </template>
          <template v-if="(printMode || liveMode === 'video') && video28">
            <div class="sbr-minis">
              <div><PlaySquare :size="18" /><span><small>{{ ut('k_f48a22824a98', [video28.period]) }}</small><b><SbNum :text="ut('k_2a23e842e5d2', [video28.count.toLocaleString()])" /></b></span></div>
              <div><Database :size="18" /><span><small>{{ ut('k_c625534df824') }}</small><b><SbNum :text="money(video28.amount)" /></b></span></div>
              <div><Layers :size="18" /><span><small>{{ ut('k_3c72b678d226') }}</small><b><SbNum :text="money(video28.count ? video28.amount / video28.count : 0)" /></b></span></div>
            </div>
            <table class="sbr-table">
              <thead><tr><th>{{ ut('k_42c14bee76f6') }}</th><th>{{ ut('k_004922066efd') }}</th><th class="num">{{ ut('k_21925350deba') }}</th><th class="num">{{ ut('k_31ce1fba3891') }}</th><th class="num">{{ ut('k_1002a2a014cc') }}</th></tr></thead>
              <tbody>
                <tr v-for="item in video28.list.slice(0, 5)" :key="item.author + item.sold"><td class="is-clip">{{ item.author }}</td><td class="is-clip" :title="item.product">{{ nameById(item.productId, item.product) }}</td><td class="num">{{ count(item.plays) }}</td><td class="num">{{ ut('k_caed2e1be7af', [item.sold.toLocaleString()]) }}</td><td class="num">{{ money(item.amount) }}</td></tr>
              </tbody>
            </table>
          </template>
          <p v-if="!printMode && !(liveMode === 'live' ? live28 : video28)" class="sbr-empty">{{ ut('k_89e310c79e3e', [liveMode === 'live' ? ut('k_249a2559594b') : ut('k_11e66c5efe7e')]) }}</p>
        </div>
        <div v-if="creator90 || video90?.list.length" class="sbr-card">
          <div class="sbr-card__head"><h3>{{ ut('k_95b469f52af3') }}</h3><small>{{ ut('k_0e9926eb9f4d') }}</small></div>
          <div v-if="creator90" class="sbr-minis is-two">
            <div><ShoppingBag :size="18" /><span><small>{{ ut('k_bd77e4c926f7') }}</small><b><SbNum :text="ut('k_caed2e1be7af', [count(creator90.sold)])" /></b><em>{{ ut('k_c7cd734d0df0', [creator90.soldShare]) }}</em></span></div>
            <div><Database :size="18" /><span><small>{{ ut('k_098e5f48da8a') }}</small><b><SbNum :text="money(creator90.amount)" /></b><em>{{ ut('k_c7cd734d0df0', [creator90.amountShare]) }}</em></span></div>
          </div>
          <template v-if="video90?.list.length">
            <h4 class="sbr-subhead">{{ ut('k_d19056d34517') }}</h4>
            <ul class="sbr-creators">
              <li v-for="item in video90.list.slice(0, 4)" :key="item.author + item.sold">
                <img v-if="item.avatar" :src="item.avatar" alt="" referrerpolicy="no-referrer" loading="lazy" />
                <i v-else class="sbr-ph" />
                <span><b>{{ item.author }}</b><small :title="item.product">{{ nameById(item.productId, item.product) }}</small></span>
                <em>{{ ut('k_caed2e1be7af', [item.sold.toLocaleString()]) }}</em>
              </li>
            </ul>
          </template>
        </div>
      </div>
      <details v-if="contentSections.length" class="sbr-ai" open>
        <summary><Sparkles :size="14" />{{ ut('k_0fea47a6fd0f') }}<small>{{ ut('k_8cf94b32fd96', [contentSections.length]) }}</small></summary>
        <ShopBattleSections :sections="contentSections" />
      </details>
      <details v-if="plainSections.length" class="sbr-ai" :open="printMode">
        <summary><Sparkles :size="14" />{{ ut('k_3f02c37a7564') }}<small>{{ ut('k_8cf94b32fd96', [plainSections.length]) }}</small></summary>
        <ShopBattleSections :sections="plainSections" />
      </details>
    </section>

    <!-- 机会分析 -->
    <section v-if="printMode || tab === 'chance'" class="sbr-pane">
      <h2 v-if="printMode" class="sbr-print-title"><i>{{ tabNo('chance') }}</i>{{ tabLabel('chance') }}</h2>
      <div class="sbr-banner"><Sparkles :size="17" /><b>{{ ut('k_62709233dbc3') }}</b><span><template v-for="(part, k) in highlightParts(report.advice || report.card.gap || report.headline)" :key="k"><strong v-if="part.hl">{{ part.text }}</strong><template v-else>{{ part.text }}</template></template></span></div>
      <div v-if="opportunities.length" class="sbr-card">
        <div class="sbr-card__head">
          <h3>{{ ut('k_f50114f3f0ac') }}</h3>
          <select v-if="!printMode" v-model="oppFilter" class="sbr-select"><option value="all">{{ ut('k_0c91968eb8c0') }}</option><option value="高">{{ ut('k_b096b3f5acd6') }}</option><option value="中">{{ ut('k_0869071c92c0') }}</option><option value="低">{{ ut('k_b9ee259b7f6c') }}</option><option value="待验证">{{ ut('k_0b48e4bdd8a1') }}</option></select>
        </div>
        <table class="sbr-table sbr-opps">
          <thead><tr><th>{{ ut('k_f5eb94cb268c') }}</th><th>{{ ut('k_15a7d58f239f') }}</th><th v-if="hasAction">{{ ut('k_a77d2fb1b073') }}</th><th>{{ ut('k_7cabe771ebff') }}</th></tr></thead>
          <tbody>
            <tr v-for="(item, index) in shownOpps" :key="index">
              <td><div class="sbr-opp"><component :is="oppIcon(item.title)" :size="20" /><b>{{ item.title }}</b></div></td>
              <td>{{ item.evidence }}</td>
              <td v-if="hasAction">{{ item.action || '—' }}</td>
              <td><span class="sbr-level" :class="`is-${PRIORITY_TONE[item.priority]}`">{{ item.priority }}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="report.plan?.length" class="sbr-card">
        <div class="sbr-card__head"><h3>{{ ut('k_deeadbf85050') }}</h3><small>{{ ut('k_26d9205ac9f1') }}</small></div>
        <ol class="sbr-plan">
          <li v-for="(step, index) in report.plan" :key="index"><i /><b>{{ step.when }}</b><span>{{ step.what }}</span></li>
        </ol>
      </div>
      <div v-if="report.card.holds || report.card.gap" class="sbr-row sbr-row--half">
        <div v-if="report.card.holds" class="sbr-card sbr-note"><small>{{ ut('k_e3cdd63a2523') }}</small><p>{{ report.card.holds }}</p></div>
        <div v-if="report.card.gap" class="sbr-card sbr-note is-accent"><small>{{ ut('k_fbfe2f68d08c') }}</small><p>{{ report.card.gap }}</p></div>
      </div>
      <details class="sbr-ai sbr-limits" :open="printMode">
        <summary>{{ ut('k_4384ed6073dd') }}</summary>
        <ul>
          <li>{{ ut('k_c8f51c2b3a7c') }}</li>
          <li v-if="shop.missing.length">{{ ut('k_3db2de1ea98a', [shop.missing.join('、')]) }}</li>
          <li v-for="(item, index) in report.limits" :key="index">{{ item }}</li>
        </ul>
      </details>
    </section>

    <!-- 导出用：屏幕外排一份完整报告，拼成 HTML 交给主进程出 PDF -->
    <div v-if="printing" ref="printHost" class="sbr-print-host" aria-hidden="true">
      <ShopBattleReport :shop="shop" :region-label="regionLabel" print-mode />
    </div>
  </div>
</template>
