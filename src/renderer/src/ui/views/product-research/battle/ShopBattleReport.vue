<script setup lang="ts">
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
  { id: 'overview', label: '店铺概览' },
  { id: 'trend', label: '销售趋势' },
  { id: 'products', label: '选品与定价' },
  { id: 'items', label: '爆款拆解' },
  { id: 'traffic', label: '流量与达人' },
  { id: 'chance', label: '机会分析' },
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
    return [{ label: `${Number(mm)}月`, change: Math.round(((month.amount - before.amount) / before.amount) * 1000) / 10 }]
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
  return { text: `${node.date.slice(0, 4)} ${node.name}（${Number(node.date.slice(5, 7))} 月 ${Number(node.date.slice(8, 10))} 日）`, days }
})
const shopAge = computed(() => {
  const listed = facts.value?.listedAt
  const until = facts.value?.dataUpdatedAt || new Date().toISOString()
  if (!listed) return ''
  const monthsOpen = (Number(until.slice(0, 4)) - Number(listed.slice(0, 4))) * 12 + Number(until.slice(5, 7)) - Number(listed.slice(5, 7))
  return monthsOpen >= 12 ? `第 ${Math.floor(monthsOpen / 12) + 1} 年` : `开店 ${Math.max(1, monthsOpen)} 个月`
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
  if (id === 'products' && facts.value?.productCount) return `${facts.value.productCount} 款`
  if (id === 'items' && products.value.length) return String(products.value.length)
  if (id === 'traffic' && facts.value?.authorCount) return `${count(facts.value.authorCount)} 达人`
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
  return `商品卡销量占比从近 90 天的 ${before.soldShare}% ${verb}近 28 天的 ${now.soldShare}%。`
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
const durationText = (minutes: number) => (minutes >= 60 ? `${Math.floor(minutes / 60)}小时${String(minutes % 60).padStart(2, '0')}分` : `${minutes}分`)
const dateText = (date: string) => (date ? `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日` : '—')

// ===== 机会 =====
const OPP_ICON: Array<[RegExp, unknown]> = [[/新品|上新|礼/, Gift], [/内容|视频|直播/, PlaySquare], [/渠道/, Layers], [/季|波动|淡/, TrendingUp], [/价/, Tag], [/节|备货|窗口/, CalendarDays]]
const oppIcon = (title: string) => OPP_ICON.find(([pattern]) => pattern.test(title))?.[1] ?? Lightbulb
const opportunities = computed<BattleOpportunity[]>(() => {
  if (report.value.opportunities?.length) return report.value.opportunities
  // 旧版报告没有机会表：用弱点凑出来
  return report.value.weaknesses.map((item) => {
    const { head, body } = splitPoint(item)
    return { title: head || '可乘之机', evidence: body, action: '', priority: '中' as const }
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
  exportState.value = { busy: true, text: '正在生成 PDF…', error: false }
  printing.value = true
  try {
    await nextTick()
    const host = printHost.value
    if (!host || !host.querySelector('.sbr-pane')) throw new Error('报告排版没有完成，请重试')
    await waitForImages(host)
    const html = buildPrintHtml(host.innerHTML, `${props.shop.name} 竞店分析报告`)
    printing.value = false
    const result = await window.api.shopBattle.exportPdf({ html, fileName: `${props.shop.name}-竞店分析-${new Date().toISOString().slice(0, 10)}` })
    exportState.value = result ? { busy: false, text: '已导出', error: false } : { busy: false, text: '', error: false }
  } catch (error) {
    exportState.value = { busy: false, text: `导出失败：${error instanceof Error ? error.message : String(error)}`, error: true }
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
              <small class="sbr-eyebrow">竞店报告 · FastMoss 数据</small>
              <h1 :title="shop.name">{{ shop.name }}</h1>
              <p>
                <span>{{ regionLabel }}站</span>
                <span v-if="facts?.category">{{ facts.category }}</span>
                <span v-if="facts?.rating" class="sbr-head__star"><Star :size="12" />{{ facts.rating }}</span>
                <span v-if="facts?.listedAt">{{ facts.listedAt.slice(0, 7) }} 开店{{ shopAge ? ` · ${shopAge}` : '' }}</span>
              </p>
            </div>
          </div>
          <div class="sbr-hero__ops">
            <template v-if="!printMode">
              <button class="prd-btn prd-btn--primary prd-btn--sm sbr-back" data-testid="sb-report-export" :disabled="exportState.busy" @click="exportPdf"><Download :size="14" />{{ exportState.busy ? '导出中…' : '导出报告' }}</button>
              <button class="prd-btn prd-btn--ghost prd-btn--sm sbr-back" data-testid="sb-report-back" @click="$emit('back')"><ArrowLeft :size="14" />返回对比</button>
              <small v-if="exportState.text" class="sbr-export-msg" :class="{ 'is-error': exportState.error }">{{ exportState.text }}</small>
            </template>
            <small class="sbr-head__date">{{ printMode ? `竞店拆解报告 · 数据来自 FastMoss · 更新于 ${facts?.dataUpdatedAt?.slice(0, 10) || '—'}` : `数据更新于 ${facts?.dataUpdatedAt?.slice(0, 10) || '—'}` }}</small>
          </div>
        </div>
        <div v-if="life" class="sbr-life" :class="{ 'is-down': life.index === 4 }" data-testid="sb-life">
          <div class="sbr-life__top"><small class="sbr-eyebrow">店铺阶段</small><small>按月销售额判断</small></div>
          <div class="sbr-life__title"><b>{{ LIFE_TITLE[life.index] }}</b><span>{{ life.month }} 是峰值的 <em>{{ lifePct }}%</em></span></div>
          <div class="sbr-life__track"><i :style="{ left: `${life.index * 25}%` }" /></div>
          <div class="sbr-life__stages"><span v-for="(name, index) in LIFE_STAGES" :key="name" :class="{ 'is-on': index === life.index }">{{ name }}</span></div>
          <div v-if="nextNode" class="sbr-life__next"><em>下个节点</em>{{ nextNode.text }}{{ nextNode.days ? `，还有 ${nextNode.days} 天` : '' }}</div>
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
          <small class="sbr-eyebrow">核心洞察 · AI 总结</small>
          <p><template v-for="(part, index) in highlightParts(report.headline)" :key="index"><b v-if="part.hl">{{ part.text }}</b><template v-else>{{ part.text }}</template></template></p>
        </div>
      </div>
      <div v-if="facts" class="sbr-kpis">
        <div class="sbr-kpi">
          <small><Database :size="14" />累计销售额</small>
          <b><SbNum :text="money(facts.saleAmount)" /></b>
          <svg v-if="sparks.amount" class="sbr-spark" viewBox="0 0 300 40" preserveAspectRatio="none"><path :d="sparks.amount.area" class="is-area" /><path :d="sparks.amount.line" class="is-line" /></svg>
          <div v-if="thisYear" class="sbr-kpi__ft"><span>{{ thisYear.year }} 年 {{ money(thisYear.amount) }}</span><em v-if="facts.saleAmount > 0">占 {{ Math.round((thisYear.amount / facts.saleAmount) * 100) }}%</em></div>
        </div>
        <div class="sbr-kpi">
          <small><ShoppingBag :size="14" />累计销量</small>
          <b><SbNum :text="`${count(facts.soldCount)} 件`" /></b>
          <svg v-if="sparks.sold" class="sbr-spark" viewBox="0 0 300 40" preserveAspectRatio="none"><path :d="sparks.sold.area" class="is-area" /><path :d="sparks.sold.line" class="is-line" /></svg>
          <div v-if="monthNow" class="sbr-kpi__ft"><span>{{ monthNow.month }} 卖 {{ count(monthNow.sold) }} 件</span><em v-if="soldChange !== undefined" :class="soldChange >= 0 ? 'is-up' : 'is-down'">环比 {{ changeText(soldChange) }}</em></div>
        </div>
        <div class="sbr-kpi">
          <small><Tag :size="14" />客单价</small>
          <b><SbNum :text="money(avgPrice)" /></b>
          <svg v-if="sparks.price" class="sbr-spark" viewBox="0 0 300 40" preserveAspectRatio="none"><path :d="sparks.price.area" class="is-area" /><path :d="sparks.price.line" class="is-line" /></svg>
          <div v-if="monthPrice" class="sbr-kpi__ft"><span>{{ monthNow!.month }} {{ money(monthPrice) }}</span><em v-if="priceChange !== undefined" :class="priceChange >= 0 ? 'is-up' : 'is-down'">比均值 {{ changeText(priceChange) }}</em></div>
        </div>
        <div class="sbr-kpi">
          <small><Package :size="14" />在售商品</small>
          <b><SbNum :text="`${facts.productCount} 款`" /></b>
          <div class="sbr-kpi__meter"><i :style="{ width: `${Math.max(2, onSaleShare)}%` }" /></div>
          <div class="sbr-kpi__ft"><span>历史上架 {{ facts.totalProductCount }} 款</span><em>在售占 {{ onSaleShare }}%</em></div>
        </div>
      </div>
      <div class="sbr-row sbr-row--trend">
        <div v-if="months.length" class="sbr-card">
          <div class="sbr-card__head">
            <h3>销售额走势</h3><small>按月</small>
            <div v-if="!printMode" class="sbr-seg"><button :class="{ 'is-active': range === '12' }" @click="range = '12'">近12个月</button><button :class="{ 'is-active': range === 'all' }" @click="range = 'all'">全部</button></div>
          </div>
          <ShopBattleTrend :months="shownMonths" :currency="currency" kind="area" show-avg />
          <div class="sbr-legend"><span><i :style="{ background: 'var(--theme-accent)' }" />月销售额</span><span><i class="is-dash" />12 个月均线</span><span><i class="is-dot" />历史峰值</span></div>
        </div>
        <div v-if="overviewMix" class="sbr-card sbr-chan">
          <div class="sbr-card__head"><h3>成交渠道</h3><small>近 {{ overviewMix.period }} 天 · 按销量</small></div>
          <div class="sbr-chan__bar"><i v-for="seg in overviewDonut" :key="seg.label" :style="{ flex: Math.max(0.5, seg.share), background: seg.color }" /></div>
          <ul class="sbr-chan__rows">
            <li v-for="(row, index) in overviewMix.rows" :key="row.label">
              <i :style="{ background: channelColor(row.label, index) }" />
              <span><b>{{ row.label }}</b><small>{{ count(row.sold) }} 件 · {{ money(row.amount) }}</small></span>
              <em>{{ Math.round(row.soldShare) }}%</em>
            </li>
          </ul>
          <p v-if="cardChange" class="sbr-chan__note">{{ cardChange }}</p>
        </div>
      </div>
      <div v-if="hot.length" class="sbr-card">
        <div class="sbr-card__head"><h3>热销商品排行</h3><small>近 28 天{{ hotShare ? ` · 前 ${hotTop.length} 款占全店 ${hotShare}%` : '' }}</small><button v-if="!printMode" class="sbr-link" @click="tab = 'items'">查看全部<ArrowRight :size="14" /></button></div>
        <table class="sbr-table sbr-hot">
          <thead><tr><th style="width: 52px">#</th><th>商品</th><th class="num">近 28 天销量</th><th class="num" style="width: 300px">销售额{{ total28 ? ' · 占全店' : '' }}</th><th style="width: 100px">主渠道</th></tr></thead>
          <tbody>
            <tr v-for="(product, index) in hotTop" :key="product.id" class="is-click" @click="pickedId = product.id; tab = 'items'">
              <td class="sbr-hot__rank" :class="{ 'is-top': index < 3 }">{{ String(index + 1).padStart(2, '0') }}</td>
              <td>
                <div class="sbr-prod">
                  <img v-if="product.cover" :src="product.cover" alt="" referrerpolicy="no-referrer" loading="lazy" /><i v-else class="sbr-ph"><ImageOff :size="14" /></i>
                  <span class="sbr-prod__text"><b><span :title="product.title">{{ nameOf(product) }}</span><em v-if="isNew(product)" class="sbr-new">新品</em></b><small>上架 {{ product.listedAt || '—' }}{{ product.avgPrice ? ` · 成交均价 ${money(product.avgPrice)}` : '' }}</small></span>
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
        <div class="sbr-card__head"><h3>它是怎么做起来的</h3><small>增长路径 · AI 总结</small></div>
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
        <summary><Sparkles :size="14" />核心结论<small>{{ report.keyPoints.length }} 条 · 点开看</small></summary>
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
          <h3>月度销售额</h3>
          <small v-if="stages.length">底部是 AI 划分的 {{ stages.length }} 个发展阶段</small>
          <div v-if="!printMode" class="sbr-seg"><button :class="{ 'is-active': range === 'all' }" @click="range = 'all'">全部</button><button :class="{ 'is-active': range === '12' }" @click="range = '12'">近12个月</button></div>
        </div>
        <ShopBattleTrend :months="shownMonths" :currency="currency" kind="bar" :stages="stages" :fade-last-stage="fading" />
      </div>
      <div class="sbr-row sbr-row--half">
        <div v-if="years.length" class="sbr-card">
          <div class="sbr-card__head"><h3>年度表现</h3></div>
          <table class="sbr-table sbr-table--center">
            <thead><tr><th>年份</th><th>销售额</th><th>销量</th><th>客单价</th><th>最高月</th></tr></thead>
            <tbody>
              <tr v-for="year in years" :key="year.year">
                <td><b>{{ year.year }}</b><small v-if="year.months < 12">（{{ year.months }} 个月）</small></td>
                <td>{{ money(year.amount) }}</td><td>{{ count(year.sold) }}件</td><td>{{ money(year.avgPrice) }}</td><td>{{ year.peakMonth.slice(5) }}月</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="yoy.length" class="sbr-card">
          <div class="sbr-card__head"><h3>近期销售额同比</h3><small>和去年同月比</small></div>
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
        <summary><Sparkles :size="14" />AI 解读：它是怎么一步步起来的<small>{{ historySections.length }} 节</small></summary>
        <ShopBattleSections :sections="historySections" />
      </details>
    </section>

    <!-- 选品与定价 -->
    <section v-if="printMode || tab === 'products'" class="sbr-pane">
      <h2 v-if="printMode" class="sbr-print-title"><i>{{ tabNo('products') }}</i>{{ tabLabel('products') }}</h2>
      <div class="sbr-row sbr-row--half">
        <div v-if="categoryDonut.length" class="sbr-card">
          <div class="sbr-card__head"><h3>品类销量占比</h3><small>累计 · 三级类目</small></div>
          <div class="sbr-donut">
            <div class="sbr-donut__ring">
              <svg viewBox="0 0 42 42"><circle v-for="seg in categoryDonut" :key="seg.label" cx="21" cy="21" r="15.915" :stroke="seg.color" :stroke-dasharray="seg.dash" :stroke-dashoffset="seg.offset" /></svg>
              <span><small>总销量</small><b class="is-sm">{{ count(board?.categorySold || 0) }}件</b></span>
            </div>
            <ul>
              <li v-for="seg in categoryDonut" :key="seg.label"><i :style="{ background: seg.color }" />{{ seg.label }}<b>{{ seg.share }}%</b></li>
            </ul>
          </div>
        </div>
        <div v-if="priceBars.length" class="sbr-card">
          <div class="sbr-card__head"><h3>热销款成交均价</h3><small>{{ hot.length ? '近 28 天卖得最多的几款' : '累计卖得最多的几款' }}</small></div>
          <div class="sbr-hbars">
            <div v-for="bar in priceBars" :key="bar.product.id"><span :title="bar.product.title">{{ nameOf(bar.product) }}</span><i><b :style="{ width: `${bar.width}%` }" /></i><em>{{ money(bar.product.avgPrice) }}</em></div>
          </div>
        </div>
      </div>
      <div v-if="priceRows.length" class="sbr-card">
        <div class="sbr-card__head"><h3>商品价格对比</h3></div>
        <table class="sbr-table">
          <thead><tr><th>商品名称</th><th class="num">标价</th><th class="num">划线价</th><th class="num is-hl">成交均价</th><th class="num">近28天销量</th><th class="num">累计销量</th></tr></thead>
          <tbody>
            <tr v-for="product in priceRows" :key="product.id">
              <td><div class="sbr-prod"><img v-if="product.cover" :src="product.cover" alt="" referrerpolicy="no-referrer" loading="lazy" /><i v-else class="sbr-ph"><ImageOff :size="14" /></i><b :title="product.title">{{ nameOf(product) }}</b></div></td>
              <td class="num">{{ priceRange(product.price, currency) }}</td>
              <td class="num is-dim">{{ priceRange(product.originalPrice, currency) }}</td>
              <td class="num is-hl"><b>{{ money(product.avgPrice) }}</b></td>
              <td class="num">{{ product.sold28 ? `${product.sold28.toLocaleString()} 件` : '—' }}</td>
              <td class="num">{{ product.soldTotal ? `${count(product.soldTotal)} 件` : '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <details v-if="productSections.length" class="sbr-ai" open>
        <summary><Sparkles :size="14" />AI 解读：它卖什么、怎么定价<small>{{ productSections.length }} 节</small></summary>
        <ShopBattleSections :sections="productSections" />
      </details>
    </section>

    <!-- 爆款拆解 -->
    <h2 v-if="printMode" class="sbr-print-title is-break"><i>{{ tabNo('items') }}</i>{{ tabLabel('items') }}</h2>
    <section v-if="printMode || tab === 'items'" class="sbr-pane sbr-items">
      <aside v-if="!printMode" class="sbr-card sbr-items__list">
        <div class="sbr-card__head">
          <h3>热销商品</h3>
          <select v-model="itemSort" class="sbr-select"><option value="28">近28天</option><option value="all">累计</option></select>
        </div>
        <label class="sbr-search"><Search :size="14" /><input v-model="itemQuery" placeholder="搜索商品名称" /></label>
        <button v-for="(product, index) in itemList" :key="product.id" class="sbr-pick" :class="{ 'is-active': picked?.id === product.id }" @click="pickedId = product.id">
          <span class="sbr-pick__no" :class="index < 3 && `is-top${index + 1}`">{{ index + 1 }}</span>
          <img v-if="product.cover" :src="product.cover" alt="" referrerpolicy="no-referrer" loading="lazy" />
          <i v-else class="sbr-ph"><ImageOff :size="14" /></i>
          <span class="sbr-pick__text"><b :title="product.title">{{ nameOf(product) }}</b><small>{{ itemSort === '28' ? '近28天' : '累计' }}销量 {{ (itemSort === '28' ? product.sold28 : product.soldTotal).toLocaleString() }} 件</small></span>
          <ChevronRight :size="16" />
        </button>
        <p v-if="!itemList.length" class="sbr-empty">没有找到商品</p>
      </aside>
      <div v-for="item in detailItems" :key="item.id" class="sbr-card sbr-detail" data-testid="sb-teardown">
        <div class="sbr-detail__top">
          <img v-if="item.cover" class="sbr-detail__img" :src="item.cover" alt="" referrerpolicy="no-referrer" />
          <i v-else class="sbr-detail__img sbr-ph"><ImageOff :size="28" /></i>
          <div class="sbr-detail__info">
            <div class="sbr-detail__title">
              <h2 :title="item.title">{{ nameOf(item) }}</h2>
              <span class="sbr-chip" :class="item.offShelf ? 'is-off' : 'is-node'">{{ item.offShelf ? '已下架' : '在售' }}</span>
            </div>
            <p v-if="teardownOf(item)?.tag" class="sbr-detail__tag">{{ teardownOf(item)?.tag }}</p>
            <dl>
              <div><dt><CalendarDays :size="15" />上架日期</dt><dd>{{ item.listedAt || '—' }}</dd></div>
              <div><dt><Tag :size="15" />售价</dt><dd>{{ priceRange(item.price, currency) }}</dd></div>
              <div><dt><Video :size="15" />带货</dt><dd>{{ item.authors }} 位达人 · {{ item.videos }} 条视频 · {{ item.lives }} 场直播</dd></div>
            </dl>
          </div>
        </div>
        <div class="sbr-detail__kpis">
          <div><small>近28天销量</small><b><SbNum :text="`${item.sold28.toLocaleString()} 件`" /></b></div>
          <div><small>累计销售额</small><b><SbNum :text="money(item.amountTotal)" /></b><em>累计 {{ count(item.soldTotal) }} 件</em></div>
          <div><small>成交均价</small><b><SbNum :text="money(item.avgPrice)" /></b></div>
        </div>
        <div v-if="item.channels.length" class="sbr-detail__box">
          <h4>渠道分析</h4>
          <div class="sbr-detail__mix">
            <p>{{ mainChannel(item)?.label }}销量占比 <b>{{ mainChannel(item)?.share }}</b><small>近 28 天</small></p>
            <div class="sbr-bar"><i v-for="(channel, index) in item.channels" :key="channel.label" :style="{ width: channel.share, background: channelColor(channel.label, index) }" /></div>
            <div class="sbr-legend"><span v-for="(channel, index) in item.channels" :key="channel.label"><i :style="{ background: channelColor(channel.label, index) }" />{{ channel.label }} {{ channel.share }}</span></div>
          </div>
        </div>
        <div v-if="teardownOf(item)?.points.length" class="sbr-detail__box">
          <h4>爆款要素</h4>
          <div class="sbr-factors">
            <div v-for="(point, index) in teardownOf(item)!.points" :key="index">
              <component :is="factorIcon(splitPoint(point).head)" :size="20" />
              <span><b>{{ splitPoint(point).head || `要点 ${index + 1}` }}</b><p>{{ splitPoint(point).body }}</p></span>
            </div>
          </div>
        </div>
        <p v-else class="sbr-empty">这款没有单独拆解，看上面的数字。</p>
      </div>
    </section>

    <!-- 流量与达人 -->
    <section v-if="printMode || tab === 'traffic'" class="sbr-pane">
      <h2 v-if="printMode" class="sbr-print-title"><i>{{ tabNo('traffic') }}</i>{{ tabLabel('traffic') }}</h2>
      <div v-if="cardChange" class="sbr-banner"><Sparkles :size="17" /><b>渠道变化</b><span><template v-for="(part, k) in highlightParts(cardChange)" :key="k"><strong v-if="part.hl">{{ part.text }}</strong><template v-else>{{ part.text }}</template></template></span></div>
      <div v-if="channels.length" class="sbr-row sbr-row--half" data-testid="sb-channels">
        <div v-for="kind in (['source', 'content'] as const).filter((k) => mix('28', k) || mix('90', k))" :key="kind" class="sbr-card">
          <div class="sbr-card__head"><h3>{{ kind === 'source' ? '成交归属' : '内容形式' }} · 按销量</h3></div>
          <div class="sbr-stack">
            <div v-for="period in ['28', '90'].filter((p) => mix(p, kind))" :key="period" class="sbr-stack__row">
              <small>近{{ period }}天</small>
              <div class="sbr-stack__bar">
                <i v-for="(row, index) in mix(period, kind)!.rows" :key="row.label" :style="{ width: `${row.soldShare}%`, background: channelColor(row.label, index) }" :title="`${row.label} ${row.soldShare}% · ${count(row.sold)} 件 · ${money(row.amount)}`">{{ row.soldShare >= 9 ? `${Math.round(row.soldShare)}%` : '' }}</i>
              </div>
            </div>
            <div class="sbr-legend is-center"><span v-for="(row, index) in (mix('28', kind) || mix('90', kind))!.rows" :key="row.label"><i :style="{ background: channelColor(row.label, index) }" />{{ channelShort(row.label) }}</span></div>
          </div>
        </div>
      </div>
      <div class="sbr-row sbr-row--traffic">
        <div v-if="live28 || video28" class="sbr-card">
          <div class="sbr-card__head">
            <h3>{{ printMode ? '直播与短视频' : liveMode === 'live' ? '直播表现' : '短视频表现' }}</h3>
            <div v-if="!printMode" class="sbr-seg"><button :class="{ 'is-active': liveMode === 'live' }" @click="liveMode = 'live'">直播</button><button :class="{ 'is-active': liveMode === 'video' }" @click="liveMode = 'video'">短视频</button></div>
          </div>
          <template v-if="(printMode || liveMode === 'live') && live28">
            <div class="sbr-minis">
              <div><Video :size="18" /><span><small>近{{ live28.period }}天开播</small><b><SbNum :text="`${live28.count.toLocaleString()} 场`" /></b></span></div>
              <div><Layers :size="18" /><span><small>场均销量</small><b><SbNum :text="`${live28.avgSold} 件`" /></b></span></div>
              <div><Eye :size="18" /><span><small>场均观看</small><b><SbNum :text="`${live28.avgViewers.toLocaleString()} 人`" /></b></span></div>
            </div>
            <table class="sbr-table">
              <thead><tr><th>日期</th><th>直播主题</th><th>时长</th><th class="num">销量</th><th class="num">销售额</th></tr></thead>
              <tbody>
                <tr v-for="item in live28.list.slice(0, 5)" :key="item.date + item.title"><td>{{ dateText(item.date) }}</td><td class="is-clip" :title="item.title">{{ item.title }}</td><td>{{ durationText(item.minutes) }}</td><td class="num">{{ item.sold.toLocaleString() }} 件</td><td class="num">{{ money(item.amount) }}</td></tr>
              </tbody>
            </table>
          </template>
          <template v-if="(printMode || liveMode === 'video') && video28">
            <div class="sbr-minis">
              <div><PlaySquare :size="18" /><span><small>近{{ video28.period }}天带货视频</small><b><SbNum :text="`${video28.count.toLocaleString()} 条`" /></b></span></div>
              <div><Database :size="18" /><span><small>视频销售额</small><b><SbNum :text="money(video28.amount)" /></b></span></div>
              <div><Layers :size="18" /><span><small>条均销售额</small><b><SbNum :text="money(video28.count ? video28.amount / video28.count : 0)" /></b></span></div>
            </div>
            <table class="sbr-table">
              <thead><tr><th>达人</th><th>商品</th><th class="num">播放</th><th class="num">销量</th><th class="num">销售额</th></tr></thead>
              <tbody>
                <tr v-for="item in video28.list.slice(0, 5)" :key="item.author + item.sold"><td class="is-clip">{{ item.author }}</td><td class="is-clip" :title="item.product">{{ nameById(item.productId, item.product) }}</td><td class="num">{{ count(item.plays) }}</td><td class="num">{{ item.sold.toLocaleString() }} 件</td><td class="num">{{ money(item.amount) }}</td></tr>
              </tbody>
            </table>
          </template>
          <p v-if="!printMode && !(liveMode === 'live' ? live28 : video28)" class="sbr-empty">没有读到{{ liveMode === 'live' ? '直播' : '短视频' }}数据</p>
        </div>
        <div v-if="creator90 || video90?.list.length" class="sbr-card">
          <div class="sbr-card__head"><h3>达人带货</h3><small>近 90 天</small></div>
          <div v-if="creator90" class="sbr-minis is-two">
            <div><ShoppingBag :size="18" /><span><small>达人带货销量</small><b><SbNum :text="`${count(creator90.sold)} 件`" /></b><em>占 {{ creator90.soldShare }}%</em></span></div>
            <div><Database :size="18" /><span><small>达人带货销售额</small><b><SbNum :text="money(creator90.amount)" /></b><em>占 {{ creator90.amountShare }}%</em></span></div>
          </div>
          <template v-if="video90?.list.length">
            <h4 class="sbr-subhead">带货视频精选</h4>
            <ul class="sbr-creators">
              <li v-for="item in video90.list.slice(0, 4)" :key="item.author + item.sold">
                <img v-if="item.avatar" :src="item.avatar" alt="" referrerpolicy="no-referrer" loading="lazy" />
                <i v-else class="sbr-ph" />
                <span><b>{{ item.author }}</b><small :title="item.product">{{ nameById(item.productId, item.product) }}</small></span>
                <em>{{ item.sold.toLocaleString() }} 件</em>
              </li>
            </ul>
          </template>
        </div>
      </div>
      <details v-if="contentSections.length" class="sbr-ai" open>
        <summary><Sparkles :size="14" />AI 解读：流量从哪来<small>{{ contentSections.length }} 节</small></summary>
        <ShopBattleSections :sections="contentSections" />
      </details>
      <details v-if="plainSections.length" class="sbr-ai" :open="printMode">
        <summary><Sparkles :size="14" />分项拆解<small>{{ plainSections.length }} 节</small></summary>
        <ShopBattleSections :sections="plainSections" />
      </details>
    </section>

    <!-- 机会分析 -->
    <section v-if="printMode || tab === 'chance'" class="sbr-pane">
      <h2 v-if="printMode" class="sbr-print-title"><i>{{ tabNo('chance') }}</i>{{ tabLabel('chance') }}</h2>
      <div class="sbr-banner"><Sparkles :size="17" /><b>优先建议</b><span><template v-for="(part, k) in highlightParts(report.advice || report.card.gap || report.headline)" :key="k"><strong v-if="part.hl">{{ part.text }}</strong><template v-else>{{ part.text }}</template></template></span></div>
      <div v-if="opportunities.length" class="sbr-card">
        <div class="sbr-card__head">
          <h3>竞争机会</h3>
          <select v-if="!printMode" v-model="oppFilter" class="sbr-select"><option value="all">全部优先级</option><option value="高">高</option><option value="中">中</option><option value="低">低</option><option value="待验证">待验证</option></select>
        </div>
        <table class="sbr-table sbr-opps">
          <thead><tr><th>观察项</th><th>数据依据</th><th v-if="hasAction">建议动作</th><th>优先级</th></tr></thead>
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
        <div class="sbr-card__head"><h3>测试计划</h3><small>赶在下一个销售节点之前</small></div>
        <ol class="sbr-plan">
          <li v-for="(step, index) in report.plan" :key="index"><i /><b>{{ step.when }}</b><span>{{ step.what }}</span></li>
        </ol>
      </div>
      <div v-if="report.card.holds || report.card.gap" class="sbr-row sbr-row--half">
        <div v-if="report.card.holds" class="sbr-card sbr-note"><small>它占住的位置</small><p>{{ report.card.holds }}</p></div>
        <div v-if="report.card.gap" class="sbr-card sbr-note is-accent"><small>它留下的空位</small><p>{{ report.card.gap }}</p></div>
      </div>
      <details class="sbr-ai sbr-limits" :open="printMode">
        <summary>数据来源与局限</summary>
        <ul>
          <li>全部数字来自 FastMoss 的店铺页和商品页，是估算值，不是店铺后台的真实数据。适合看结构和趋势，不当精确金额。</li>
          <li v-if="shop.missing.length">这些板块没有读到：{{ shop.missing.join('、') }}。</li>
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
