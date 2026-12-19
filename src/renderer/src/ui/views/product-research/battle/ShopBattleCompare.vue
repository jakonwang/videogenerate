<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed } from 'vue'
import { ArrowRight, Crown, FileText, Lightbulb, ShoppingBag, Sparkles, Swords, Target, TrendingUp } from 'lucide-vue-next'
import { formatBig, type BattleCompare, type BattleShop } from '../../../../../../shared/shopBattle'
import { axisMoney, highlightParts, niceTicks, splitPoint } from './shopBattleView'
import SbNum from './SbNum.vue'

/** 两家以上店铺写完报告后的对比看板；两家时顶部是面对面的 VS 头，指标用左右对打条 */
const props = defineProps<{ shops: BattleShop[]; compare?: BattleCompare; canRetry?: boolean; busy?: boolean }>()
const emit = defineEmits<{ open: [shop: BattleShop]; retry: [shop: BattleShop]; findSource: [keyword: string] }>()

/** 每家店一个固定颜色，图例、指标条、走势线都用它 */
const SHOP_COLORS = ['var(--theme-accent)', 'var(--prd-blue)', 'var(--prd-amber)', 'var(--prd-violet)', 'var(--prd-red)']
const colorOf = (index: number) => SHOP_COLORS[index % SHOP_COLORS.length]
const currency = computed(() => props.shops[0]?.facts?.currency || '')
const shortName = (shop: BattleShop) => (shop.name.length > 22 ? `${shop.name.slice(0, 21)}…` : shop.name)
const avatarOf = (shop: BattleShop) => shop.dashboard?.avatar || shop.avatar || ''
const duel = computed(() => props.shops.length === 2)
const hasSourcing = Boolean((window as unknown as { api?: { sourcingPick?: unknown } }).api?.sourcingPick)

type NumberRow = { label: string; cells: string[]; values: number[]; best: number }

/** 数字对比：直接用读到的数，不经过 AI；能比大小的行画条并标出领先的那家 */
const numberRows = computed<NumberRow[]>(() => {
  const shops = props.shops
  const money = (shop: BattleShop, value: number) => formatBig(value, shop.facts?.currency)
  const lastYear = (shop: BattleShop) => shop.years?.[shop.years.length - 1]
  const peak = (shop: BattleShop) => [...(shop.history || [])].sort((a, b) => b.amount - a.amount)[0]
  /** 最近一个过完的月 */
  const lastFullMonth = (shop: BattleShop) => [...(shop.history || [])].reverse().find((month) => month.days >= 28)
  const row = (label: string, pick: (shop: BattleShop) => { text: string; value?: number } | undefined): NumberRow => {
    const items = shops.map((shop) => pick(shop))
    const values = items.map((item) => (item && Number.isFinite(item.value) ? Number(item.value) : NaN))
    const max = Math.max(...values.filter((value) => !Number.isNaN(value)), 0)
    const best = max > 0 && values.filter((value) => value === max).length === 1 ? values.indexOf(max) : -1
    return { label, cells: items.map((item) => item?.text || '—'), values, best }
  }
  const rows = [
    row(ut('k_eb2bce2b9cec'), (shop) => (shop.facts?.listedAt ? { text: shop.facts.listedAt.slice(0, 10) } : undefined)),
    row(ut('k_3e88fe6be8c4'), (shop) => (shop.facts ? { text: money(shop, shop.facts.saleAmount), value: shop.facts.saleAmount } : undefined)),
    row(ut('k_d92cb3baea86'), (shop) => (shop.facts ? { text: formatBig(shop.facts.soldCount), value: shop.facts.soldCount } : undefined)),
    row(ut('k_39cd3e956046'), (shop) => { const year = lastYear(shop); return year ? { text: `${money(shop, year.amount)}（${year.year}）`, value: year.amount } : undefined }),
    row(ut('k_bd1d0e3d7a2b'), (shop) => { const year = lastYear(shop); return year ? { text: money(shop, year.avgPrice), value: year.avgPrice } : undefined }),
    row(ut('k_9c462913129b'), (shop) => { const month = peak(shop); return month ? { text: `${money(shop, month.amount)}（${month.month}）`, value: month.amount } : undefined }),
    row(ut('k_4553169198ea'), (shop) => { const month = lastFullMonth(shop); return month ? { text: `${money(shop, month.amount)}（${month.month}）`, value: month.amount } : undefined }),
    row(ut('k_5cf1d2506e3e'), (shop) => (shop.facts ? { text: `${shop.facts.productCount} / ${shop.facts.totalProductCount}`, value: shop.facts.productCount } : undefined)),
    row(ut('k_2f09bfffc4af'), (shop) => (shop.facts ? { text: formatBig(shop.facts.authorCount), value: shop.facts.authorCount } : undefined)),
    row(ut('k_28d6f2479d8e'), (shop) => (shop.facts ? { text: `${formatBig(shop.facts.liveCount)} / ${formatBig(shop.facts.videoCount)}`, value: shop.facts.liveCount + shop.facts.videoCount } : undefined)),
  ]
  return rows.filter((item) => item.cells.some((cell) => cell !== '—'))
})
const hasValues = (row: NumberRow) => row.values.some((value) => !Number.isNaN(value))
const barWidth = (row: NumberRow, index: number, scale = 100) => {
  const max = Math.max(...row.values.filter((value) => !Number.isNaN(value)), 0)
  return max > 0 && !Number.isNaN(row.values[index]) ? `${Math.max(2, (row.values[index] / max) * scale)}%` : '0'
}
/** 两家对比时中间写「领先几倍」 */
const leadText = (row: NumberRow) => {
  if (row.best < 0 || row.values.length !== 2) return ''
  const [a, b] = row.values
  const low = Math.min(a, b)
  if (!(low > 0)) return ''
  const ratio = Math.max(a, b) / low
  return ratio >= 1.1 ? ut('k_3ab570b5e26d', [ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)]) : ut('k_27a2e7c57f49')
}
const winsOf = (index: number) => numberRows.value.filter((row) => row.best === index).length

/** 近半年涨跌：最近 3 个整月对比再往前 3 个整月 */
const growthOf = (shop: BattleShop) => {
  const full = (shop.history || []).filter((month) => month.days >= 28)
  const sum = (list: typeof full) => list.reduce((total, month) => total + month.amount, 0)
  const recent = sum(full.slice(-3))
  const before = sum(full.slice(-6, -3))
  return before > 0 && full.length >= 6 ? (recent - before) / before : undefined
}
const scaleLeader = computed(() => {
  const list = props.shops.map((shop, index) => ({ index, value: shop.facts?.saleAmount || 0 }))
  const top = [...list].sort((a, b) => b.value - a.value)[0]
  return top && top.value > 0 ? top.index : -1
})
const growthLeader = computed(() => {
  const list = props.shops.map((shop, index) => ({ index, value: growthOf(shop) })).filter((item) => item.value !== undefined) as Array<{ index: number; value: number }>
  if (list.length < 2) return -1
  return [...list].sort((a, b) => b.value - a.value)[0].index
})
const badgeOf = (index: number) => {
  const wins = winsOf(index)
  if (index === growthLeader.value && index !== scaleLeader.value) return { text: ut('k_d42ee1c3d6ba'), tone: 'grow' }
  return wins ? { text: ut('k_270d52ccb880', [wins]), tone: 'lead' } : undefined
}
/** VS 头底部：两家累计销售额的份额 */
const share = computed(() => {
  if (!duel.value) return undefined
  const [a, b] = props.shops.map((shop) => shop.facts?.saleAmount || 0)
  if (!(a + b > 0)) return undefined
  const left = Math.round((a / (a + b)) * 100)
  return [left, 100 - left]
})
const verdict = computed(() => {
  if (scaleLeader.value < 0) return []
  const lines = [{ name: shortName(props.shops[scaleLeader.value]), verb: ut('k_b261dc75d650'), color: colorOf(scaleLeader.value) }]
  if (growthLeader.value >= 0 && growthLeader.value !== scaleLeader.value) lines.push({ name: shortName(props.shops[growthLeader.value]), verb: ut('k_d42ee1c3d6ba'), color: colorOf(growthLeader.value) })
  else if (growthLeader.value === scaleLeader.value) lines[0].verb = '规模和增速都领先'
  return lines
})

/** 销售额走势：最近 24 个月叠在一张图上 */
const W = 1000
const H = 230
const trend = computed(() => {
  const months = [...new Set(props.shops.flatMap((shop) => (shop.history || []).map((item) => item.month)))].sort().slice(-24)
  if (months.length < 2) return null
  const lines = props.shops.map((shop, index) => {
    const byMonth = new Map((shop.history || []).map((item) => [item.month, item.amount]))
    return { name: shortName(shop), color: colorOf(index), values: months.map((month) => byMonth.get(month) || 0) }
  })
  const ticks = niceTicks(Math.max(...lines.flatMap((line) => line.values), 1), 4)
  const top = ticks[ticks.length - 1] || 1
  const x = (i: number) => (i / (months.length - 1)) * W
  const y = (value: number) => H - (value / top) * H
  // 两家时标出差距的变化：最后一个月和最早两家都有数的月
  let gap = ''
  if (lines.length === 2) {
    const ratioAt = (i: number) => {
      const [a, b] = [lines[0].values[i], lines[1].values[i]]
      return a > 0 && b > 0 ? Math.max(a, b) / Math.min(a, b) : undefined
    }
    const last = months.length - 1
    const now = ratioAt(last)
    const then = last >= 6 ? ratioAt(last - 6) : undefined
    const fmt = (value: number) => (value >= 10 ? String(Math.round(value)) : value.toFixed(1))
    // 新店刚开那几个月比值会很离谱，超过 50 倍就不拿来比
    if (now !== undefined) gap = `${months[last]} 两家销售额差 ${fmt(now)} 倍${then !== undefined && then <= 50 ? `，半年前（${months[last - 6]}）是 ${fmt(then)} 倍` : ''}`
  }
  return {
    months,
    gap,
    ticks: [...ticks].reverse(),
    labels: months.map((month, i) => ({ text: month.endsWith('-01') || i === 0 ? month.replace('-', '.') : month.slice(5), left: `${(i / (months.length - 1)) * 100}%`, show: i % 3 === 0 || i === months.length - 1 })),
    lines: lines.map((line) => {
      const path = line.values.map((value, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(value).toFixed(1)}`).join(' ')
      return { ...line, path, area: `${path} L${W},${H} L0,${H} Z`, end: { left: '100%', bottom: `${(line.values[line.values.length - 1] / top) * 100}%` } }
    }),
  }
})
</script>

<template>
  <div class="sbr sbc" data-testid="sb-compare">
    <!-- 两家：面对面的 VS 头 -->
    <section v-if="duel" class="sbc-vs" data-testid="sb-shops">
      <template v-for="(shop, index) in shops" :key="shop.sellerId">
        <div v-if="index === 1" class="sbc-vs__mid"><b>VS</b></div>
        <div class="sbc-vs__side" :class="index ? 'is-b' : 'is-a'" :style="{ '--c': colorOf(index) }">
          <div class="sbc-vs__who">
            <img v-if="avatarOf(shop)" :src="avatarOf(shop)" alt="" referrerpolicy="no-referrer" />
            <i v-else class="sbc-shop__ph"><ShoppingBag :size="18" /></i>
            <span>
              <b :title="shop.name">{{ shop.name }}</b>
              <small v-if="shop.facts">{{ ut('k_a3fdd049c868', [shop.facts.category, shop.facts.productCount, shop.facts.rating || '—', shop.facts.listedAt ? ut('k_311747ce9ce8', [shop.facts.listedAt.slice(0, 7)]) : '']) }}</small>
              <em v-if="badgeOf(index)" class="sbc-badge" :class="`is-${badgeOf(index)!.tone}`"><Crown v-if="badgeOf(index)!.tone === 'lead'" :size="12" /><TrendingUp v-else :size="12" />{{ badgeOf(index)!.text }}</em>
            </span>
          </div>
          <div v-if="shop.facts" class="sbc-vs__big">
            <div><small>{{ ut('k_3e88fe6be8c4') }}</small><b><SbNum :text="formatBig(shop.facts.saleAmount, shop.facts.currency)" /></b></div>
            <div><small>{{ ut('k_d92cb3baea86') }}</small><b><SbNum :text="formatBig(shop.facts.soldCount)" /></b></div>
          </div>
          <div v-if="shop.missing.length" class="sb-miss">{{ ut('k_0163d2a32093', [shop.missing.join('、')]) }}</div>
          <div class="sbc-vs__btns">
            <button v-if="shop.report" class="prd-btn prd-btn--primary prd-btn--sm" data-testid="sb-open-report" @click="emit('open', shop)"><FileText :size="13" />{{ ut('k_1372935192c5') }}</button>
            <button v-if="canRetry" class="prd-btn prd-btn--ghost prd-btn--sm" :disabled="busy" @click="emit('retry', shop)">{{ ut('k_d9fa036373e2') }}</button>
          </div>
        </div>
      </template>
      <div v-if="share" class="sbc-vs__share">
        <b :style="{ color: colorOf(0) }">{{ share[0] }}%</b>
        <div class="sbc-vs__bar"><i :style="{ flex: share[0], background: colorOf(0) }" /><i :style="{ flex: share[1], background: colorOf(1) }" /></div>
        <b :style="{ color: colorOf(1) }">{{ share[1] }}%</b>
        <small>{{ ut('k_5b04e00c930e') }}</small>
      </div>
    </section>

    <!-- 对比结论 -->
    <div v-if="compare?.summary" class="sbc-verdict">
      <div class="sbc-verdict__l">
        <small class="sbr-eyebrow"><Sparkles :size="12" />{{ ut('k_47fec6573593') }}</small>
        <div v-for="line in verdict" :key="line.name" class="sbc-verdict__line"><span><i class="sbc-dot" :style="{ background: line.color }" />{{ line.name }}</span><b>{{ line.verb }}</b></div>
      </div>
      <p><template v-for="(part, index) in highlightParts(compare.summary)" :key="index"><b v-if="part.hl">{{ part.text }}</b><template v-else>{{ part.text }}</template></template></p>
    </div>

    <!-- 核心指标 -->
    <div class="sbr-card">
      <div class="sbr-card__head"><h3>{{ ut('k_ffe630cac3c9') }}</h3><small>{{ ut('k_c443f9575ddc') }}</small></div>
      <div v-if="duel" class="sbc-bf" data-testid="sb-numbers">
        <div class="sbc-bf__hd is-a"><i class="sbc-dot" :style="{ background: colorOf(0) }" />{{ shortName(shops[0]) }}</div>
        <div class="sbc-bf__hd">{{ ut('k_1dfc810a7b0c') }}</div>
        <div class="sbc-bf__hd is-b"><i class="sbc-dot" :style="{ background: colorOf(1) }" />{{ shortName(shops[1]) }}</div>
        <template v-for="row in numberRows" :key="row.label">
          <div class="sbc-bf__cell is-a" :class="{ 'is-best': row.best === 0 }">
            <i v-if="hasValues(row)" class="sbc-bf__bar" :style="{ width: barWidth(row, 0, 70) }" />
            <b>{{ row.cells[0] }}</b><Crown v-if="row.best === 0" :size="13" class="sbc-crown" />
          </div>
          <div class="sbc-bf__label">{{ row.label }}<small v-if="leadText(row)">{{ leadText(row) }}</small></div>
          <div class="sbc-bf__cell is-b" :class="{ 'is-best': row.best === 1 }">
            <i v-if="hasValues(row)" class="sbc-bf__bar" :style="{ width: barWidth(row, 1, 70) }" />
            <b>{{ row.cells[1] }}</b><Crown v-if="row.best === 1" :size="13" class="sbc-crown" />
          </div>
        </template>
      </div>
      <table v-else class="sbr-table sbc-num" data-testid="sb-numbers">
        <thead><tr><th style="width: 130px">{{ ut('k_1dfc810a7b0c') }}</th><th v-for="(shop, index) in shops" :key="shop.sellerId"><i class="sbc-dot" :style="{ background: colorOf(index) }" />{{ shortName(shop) }}</th></tr></thead>
        <tbody>
          <tr v-for="row in numberRows" :key="row.label">
            <td class="is-dim">{{ row.label }}</td>
            <td v-for="(cell, index) in row.cells" :key="index">
              <div class="sbc-num__cell" :class="{ 'is-best': row.best === index }">
                <b>{{ cell }}</b><Crown v-if="row.best === index" :size="13" />
              </div>
              <div v-if="hasValues(row)" class="sbc-num__bar"><i :style="{ width: barWidth(row, index), background: colorOf(index) }" /></div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="sbr-row sbc-two">
      <div v-if="trend" class="sbr-card">
        <div class="sbr-card__head">
          <h3>{{ ut('k_3cd0fdf033a3') }}</h3><small>{{ ut('k_354a98a68eec', [trend.months.length]) }}</small>
          <div class="sbc-legend"><span v-for="line in trend.lines" :key="line.name"><i :style="{ background: line.color }" />{{ line.name }}</span></div>
        </div>
        <div class="sbc-trend">
          <div class="sbc-trend__y"><span v-for="tick in trend.ticks" :key="tick">{{ axisMoney(tick, currency) }}</span></div>
          <div class="sbc-trend__plot">
            <div class="sbc-trend__grid"><i v-for="tick in trend.ticks" :key="tick" /></div>
            <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none">
              <defs>
                <linearGradient v-for="(line, index) in trend.lines" :id="`sbc-fill-${index}`" :key="line.name" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" :stop-color="line.color" stop-opacity="0.22" /><stop offset="100%" :stop-color="line.color" stop-opacity="0" />
                </linearGradient>
              </defs>
              <path v-for="(line, index) in trend.lines" :key="`a${line.name}`" :d="line.area" :fill="`url(#sbc-fill-${index})`" />
              <path v-for="line in trend.lines" :key="line.name" :d="line.path" fill="none" :stroke="line.color" stroke-width="2.4" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
            </svg>
            <b v-for="line in trend.lines" :key="`e${line.name}`" class="sbc-trend__end" :style="{ ...line.end, background: line.color }" />
            <div class="sbc-trend__x"><span v-for="label in trend.labels.filter((item) => item.show)" :key="label.left" :style="{ left: label.left }">{{ label.text }}</span></div>
          </div>
        </div>
        <p v-if="trend.gap" class="sbc-gap"><TrendingUp :size="14" />{{ trend.gap }}</p>
      </div>

      <div class="sbr-card">
        <div class="sbr-card__head"><h3>{{ ut('k_8a1fb63c76f3') }}</h3><small>{{ ut('k_667e7aac1c92') }}</small></div>
        <table v-if="compare?.matrix" class="sbc-matrix" data-testid="sb-matrix">
          <thead><tr><th v-for="(cell, index) in compare.matrix.head" :key="index"><i v-if="index" class="sbc-dot" :style="{ background: colorOf(index - 1) }" />{{ index ? cell : '' }}</th></tr></thead>
          <tbody><tr v-for="(row, r) in compare.matrix.rows" :key="r"><td v-for="(cell, c) in row" :key="c" :style="c ? { '--c': colorOf(c - 1) } : undefined" :class="{ 'is-shop': c > 0 }">{{ cell }}</td></tr></tbody>
        </table>
        <table v-else class="sbc-matrix">
          <thead><tr><th /><th v-for="(shop, index) in shops" :key="shop.sellerId"><i class="sbc-dot" :style="{ background: colorOf(index) }" />{{ shortName(shop) }}</th></tr></thead>
          <tbody>
            <tr><td>{{ ut('k_4d7f0e914366') }}</td><td v-for="(shop, i) in shops" :key="shop.sellerId" class="is-shop" :style="{ '--c': colorOf(i) }">{{ shop.report!.card.priceBand }}</td></tr>
            <tr><td>{{ ut('k_a9861c8e0a17') }}</td><td v-for="(shop, i) in shops" :key="shop.sellerId" class="is-shop" :style="{ '--c': colorOf(i) }">{{ shop.report!.card.mainChannel }}</td></tr>
            <tr><td>{{ ut('k_507dca05f924') }}</td><td v-for="(shop, i) in shops" :key="shop.sellerId" class="is-shop" :style="{ '--c': colorOf(i) }">{{ shop.report!.card.commission }}</td></tr>
            <tr><td>{{ ut('k_7bbd38d837d8') }}</td><td v-for="(shop, i) in shops" :key="shop.sellerId" class="is-shop" :style="{ '--c': colorOf(i) }">{{ shop.report!.card.holds }}</td></tr>
            <tr><td>{{ ut('k_fbfe2f68d08c') }}</td><td v-for="(shop, i) in shops" :key="shop.sellerId" class="is-shop" :style="{ '--c': colorOf(i) }">{{ shop.report!.card.gap }}</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-if="compare" class="sbr-row sbr-row--half">
      <div class="sbr-card">
        <div class="sbr-card__head"><Swords :size="16" class="sbc-ico" /><h3>{{ ut('k_bd84ff69257e') }}</h3><small>{{ ut('k_2a23e842e5d2', [compare.insights.length]) }}</small></div>
        <ol class="sbc-list">
          <li v-for="(item, index) in compare.insights" :key="index">
            <i>{{ index + 1 }}</i>
            <span><b v-if="splitPoint(item).head">{{ splitPoint(item).head }}</b>{{ splitPoint(item).body }}</span>
          </li>
        </ol>
      </div>
      <div class="sbr-card sbc-slots">
        <div class="sbr-card__head"><Target :size="16" class="sbc-ico" /><h3>{{ ut('k_a116681e7fc8') }}</h3><small>{{ ut('k_3c1cc486e066') }}</small></div>
        <ol class="sbc-list">
          <li v-for="(item, index) in compare.openSlots" :key="index">
            <i><Lightbulb :size="14" /></i>
            <span><b v-if="splitPoint(item).head">{{ splitPoint(item).head }}</b>{{ splitPoint(item).body }}</span>
            <button v-if="hasSourcing" class="sbc-go" @click="emit('findSource', splitPoint(item).head || splitPoint(item).body.slice(0, 12))">{{ ut('k_c10c863f78cc') }}<ArrowRight :size="13" /></button>
          </li>
        </ol>
      </div>
    </div>

    <p class="sbc-note">{{ ut('k_a9d63938168f') }}</p>
  </div>
</template>
