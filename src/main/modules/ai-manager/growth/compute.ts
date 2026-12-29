/** 「冲第一」全部计算：纯函数，测试直接喂数据。全是程序算，不调大模型、不花点数。取数在 source.ts。 */
import {
  GROWTH_KIND_ZH, GROWTH_KINDS, GROWTH_PATTERNS, growthKindOf, growthPatternsOf,
  type GrowthCandidate, type GrowthChannel, type GrowthGoal, type GrowthKind, type GrowthKindRow, type GrowthMain, type GrowthMissingCost, type GrowthPattern, type GrowthReview, type GrowthSettings, type GrowthView,
} from '../../../../shared/aiManagerGrowth'
import type { SupplyRestockRow } from '../../../../shared/aiManagerSupply'
import { ledgerStock, shiftDate, type SiShopDay, type SiStockMove } from '../../../../shared/sellerInventory'

export type GrowthSku = { shopKey: string; skuId: string; productId: string; title: string; skuName: string; image?: string; code: string; stock: number; /** 还在卖 */ live: boolean }
export type GrowthSale = { shopKey: string; skuId: string; date: string; units: number; amount: number; orders: number }
export type GrowthHint = Omit<GrowthCandidate, 'price'> & { price?: { low: number; high: number } }
export type GrowthSource = {
  now: number
  /** 店铺当地的今天；下面的「近 N 天」都只算到昨天 */
  today: string
  currency: string
  shops: Array<{ shopKey: string; name: string; syncedAt?: number }>
  /** 卖家后台每天的全店数（金额已换算） */
  days: SiShopDay[]
  skus: GrowthSku[]
  /** 近 30 天以上每个规格每天卖了多少（未付款、已取消不算，金额已换算） */
  sales: GrowthSale[]
  moves: SiStockMove[]
  costCodes: Set<string>
  costProducts: Set<string>
  /** 投放成本表里有的商品：能直接打开填成本的窗口 */
  adProducts: Set<string>
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const encode = encodeURIComponent
const STALE_MS = 3 * 86_400_000

/* ------------------------------------------------------------------ 目标 */

const CHANNELS: Array<[GrowthChannel, keyof SiShopDay]> = [['affiliateVideo', 'affiliateVideoGmv'], ['affiliateLive', 'affiliateLiveGmv'], ['sellerLive', 'sellerLiveGmv'], ['card', 'cardGmv'], ['sellerVideo', 'sellerVideoGmv']]

export function growthGoal(input: Pick<GrowthSource, 'today' | 'days'>, targets: [number, number]): GrowthGoal {
  const to = shiftDate(input.today, -1)
  const from = shiftDate(input.today, -30)
  const now = input.days.filter((day) => day.date >= from && day.date <= to)
  const before = input.days.filter((day) => day.date >= shiftDate(from, -30) && day.date < from)
  const total = (rows: SiShopDay[], key: keyof SiShopDay) => sum(rows.map((row) => Number(row[key]) || 0))
  const gmv30 = total(now, 'gmv')
  const hasPrev = new Set(before.map((day) => day.date)).size >= 30
  const channels = CHANNELS.map(([key, field]) => ({ key, amount: total(now, field), prev: hasPrev ? total(before, field) : null, share: 0 }))
  const rest = gmv30 - sum(channels.map((item) => item.amount))
  if (rest > gmv30 * 0.005) channels.push({ key: 'rest', amount: rest, prev: null, share: 0 })
  for (const item of channels) item.share = gmv30 > 0 ? item.amount / gmv30 : 0
  return { gmv30, prev30: hasPrev ? total(before, 'gmv') : null, from, to, days: new Set(now.map((day) => day.date)).size, targets, channels: channels.sort((a, b) => b.amount - a.amount) }
}

/* ------------------------------------------------------------------ 按款合并 */

/** 「2 đôi」「combo 3」这种是同一个货装几份：折成单件；剩下的字才是颜色、规格 */
export function packOf(skuName: string, title = ''): { size: number; variant: string } {
  const text = String(skuName || '').normalize('NFC').toLowerCase()
  const name = String(title || '').normalize('NFC').toLowerCase()
  const clean = (value: string) => value.replace(/mặc định|default|默认/g, ' ').replace(/[\s–\-/|,]+/g, ' ').trim()
  // 耳环按对进货：卖单只的算半对；「买 1 对送 1 对」的一单要发两对
  const single = /(\d+)\s*chiếc/.exec(text)
  if (single && growthKindOf(name, true) === 'earring') return { size: Math.min(20, Math.max(1, Number(single[1]))) / 2, variant: clean(text.replace(single[0], ' ')) }
  const match = /(\d+)\s*(?:đôi|cặp|对)|(?:combo|set)\s*(\d+)/.exec(text)
  const size = Math.min(20, Math.max(1, Number(match?.[1] || match?.[2]) || 1)) * (match?.[1] && /mua 1 (đôi|cặp) tặng 1/.test(name) ? 2 : 1)
  return { size, variant: clean(match ? text.replace(match[0], ' ') : text) }
}

export type GrowthStyle = {
  key: string
  code: string
  title: string
  image?: string
  kind: GrowthKind
  products: Map<string, number>
  shops: Set<string>
  units7: number
  units30: number
  amount30: number
  live: boolean
  skus: Array<GrowthSku & { units7: number }>
  /** 折成单件后每天卖几件（按盘点往后扣要用） */
  byDate: Map<string, number>
  /** 近 7 天每天几单（旧的在前） */
  orders7: number[]
  packs: boolean
}

/** 规格 → 款：有款号按款号（同款不同店、不同链接合在一起），没有的按商品 */
export function growthStyles(source: GrowthSource): GrowthStyle[] {
  const d7 = shiftDate(source.today, -7)
  const d30 = shiftDate(source.today, -30)
  const days7 = Array.from({ length: 7 }, (_, index) => shiftDate(d7, index))
  const sales = new Map<string, GrowthSale[]>()
  for (const row of source.sales) {
    const key = `${row.shopKey}:${row.skuId}`
    const list = sales.get(key)
    if (list) list.push(row)
    else sales.set(key, [row])
  }
  const styles = new Map<string, GrowthStyle>()
  const best = new Map<string, number>()
  for (const sku of source.skus) {
    const key = sku.code ? `style:${sku.code}` : `product:${sku.shopKey}:${sku.productId}`
    const style: GrowthStyle = styles.get(key) || { key, code: sku.code, title: sku.title, image: sku.image, kind: 'other', products: new Map(), shops: new Set(), units7: 0, units30: 0, amount30: 0, live: false, skus: [], byDate: new Map(), orders7: days7.map(() => 0), packs: false }
    styles.set(key, style)
    const { size } = packOf(sku.skuName, sku.title)
    let units7 = 0
    let amount30 = 0
    for (const row of sales.get(`${sku.shopKey}:${sku.skuId}`) || []) {
      style.byDate.set(row.date, (style.byDate.get(row.date) || 0) + row.units * size)
      if (row.date < d30 || row.date >= source.today) continue
      style.units30 += row.units
      amount30 += row.amount
      if (row.date < d7) continue
      units7 += row.units
      style.orders7[days7.indexOf(row.date)]! += row.orders
    }
    style.units7 += units7
    style.amount30 += amount30
    if (units7) style.shops.add(sku.shopKey)
    if (size !== 1) style.packs = true
    style.live ||= sku.live
    style.products.set(sku.productId, (style.products.get(sku.productId) || 0) + amount30)
    style.skus.push({ ...sku, units7 })
    // 名字、图用卖得最多的那个链接的
    if (amount30 > (best.get(key) ?? 0)) { best.set(key, amount30); style.title = sku.title; style.image = sku.image || style.image }
    style.image ||= sku.image
  }
  for (const style of styles.values()) style.kind = growthKindOf(style.title, Boolean(style.code))
  return [...styles.values()]
}

const hasCost = (style: GrowthStyle, source: GrowthSource) => source.costCodes.has(style.code) || [...style.products.keys()].some((id) => source.costProducts.has(id)) || style.skus.some((sku) => source.costCodes.has(`#${sku.skuId}`))

export function growthKinds(styles: GrowthStyle[], source: GrowthSource): GrowthKindRow[] {
  return GROWTH_KINDS.map((kind) => {
    const own = styles.filter((style) => style.kind === kind && style.units30 > 0)
    return { kind, units: sum(own.map((style) => style.units30)), amount: sum(own.map((style) => style.amount30)), styles: own.length, costed: own.filter((style) => hasCost(style, source)).length }
  }).filter((row) => row.units > 0 || ['earring', 'necklace', 'bracelet', 'anklet', 'ring'].includes(row.kind)).sort((a, b) => b.amount - a.amount)
}

/* ------------------------------------------------------------------ 补货 */

/** 一周卖不到 3 件的估不准，不列 */
const MIN_UNITS7 = 3
/** 一周卖到这么多件的款，断一次货损失大：没盘点过就提醒盘一下 */
const UNCOUNTED_UNITS7 = 100
/** 一个链接里摆了很多款、直播里现挑（标题带「(99k)」的是直播价位链接）：知道卖了几件，不知道是哪款 */
const manyStyles = (style: GrowthStyle) => !style.code && (style.kind === 'mix' || style.kind === 'phone' || /live|nhiều (mẫu|kiểu)|^[([【]\d+k[)\]】]/.test(style.title.normalize('NFC').toLowerCase()))

/** 补货的底数：合并链接、折算件数、算缺多少。只给 supply.ts 用；能不能信、赚不赚钱在那边判断，别处要补货结果一律读 supplyService */
export type GrowthRestock = {
  key: string
  code: string
  title: string
  image?: string
  kind: GrowthKind
  shops: string[]
  units7: number
  /** 平台库存（和「库存补货」页同一个数）；平台上没有在卖的，才用你盘点的数 */
  stock: number
  counted: boolean
  /** 盘点过的：从盘点那天往后扣到现在，应该剩几件。只拿来对照，不顶替平台库存 */
  countedStock?: number
  /** 库存用的是平台的数 */
  onPlatform: boolean
  /** 照现在的卖法还能卖几天 */
  daysLeft: number
  suggest: number
  /** 只有某几个颜色 / 规格缺时列出来 */
  variants: Array<{ name: string; units7: number; stock: number; suggest: number }>
  /** 有 2 对装、3 对装：都折成单件算 */
  packs: boolean
}
export function growthRestock(styles: GrowthStyle[], source: GrowthSource, settings: Pick<GrowthSettings, 'leadDays' | 'safetyDays'>): { items: GrowthRestock[]; skipped: number; uncounted: string[] } {
  const cover = settings.leadDays + settings.safetyDays
  const names = new Map(source.shops.map((shop) => [shop.shopKey, shop.name]))
  const need = (units7: number, stock: number) => Math.max(0, Math.ceil((units7 / 7) * cover - Math.max(0, stock)))
  let skipped = 0
  const uncounted: Array<{ code: string; units7: number }> = []
  const items: GrowthRestock[] = []
  for (const style of styles) {
    if (style.units7 < MIN_UNITS7) continue
    if (manyStyles(style)) { skipped += 1; continue }
    const ledger = style.code ? ledgerStock(source.moves.filter((move) => move.code === style.code), style.byDate) : undefined
    // 商品都下架了又没盘点过：不知道还卖不卖，不催补货
    if (!style.live && ledger === undefined) continue
    const parts = new Map<string, { units7: number; stock: number }>()
    for (const sku of style.skus) {
      const { size, variant } = packOf(sku.skuName, sku.title)
      // 下架的链接不会再卖，后台留的库存数不算
      if (!sku.live && !sku.units7) continue
      const part = parts.get(variant) || { units7: 0, stock: 0 }
      part.units7 += sku.units7 * size
      if (sku.live) part.stock += Math.max(0, sku.stock) * size
      parts.set(variant, part)
    }
    const units7 = sum([...parts.values()].map((part) => part.units7))
    // 以平台库存为准：能不能卖看的是平台上的数。盘点的单独给，对不上由 supply.ts 提示
    const stock = style.live ? sum([...parts.values()].map((part) => part.stock)) : ledger!
    // 各个链接都分了颜色规格才按规格算；有的分有的不分，对不上，就合在一起算
    const split = style.live && parts.size > 1 && !parts.has('')
    const variants = split ? [...parts].map(([name, part]) => ({ name, units7: Math.round(part.units7), stock: Math.round(part.stock), suggest: part.units7 > 0 ? need(part.units7, part.stock) : 0 })).filter((part) => part.suggest > 0).sort((a, b) => b.suggest - a.suggest) : []
    const suggest = split ? sum(variants.map((part) => part.suggest)) : need(units7, stock)
    if (suggest <= 0) {
      // 卖得多、看着不缺，但只有后台库存：后台填的数常常比实物多得多
      if (style.code && ledger === undefined && units7 >= UNCOUNTED_UNITS7) uncounted.push({ code: style.code, units7 })
      continue
    }
    const short = split ? variants : [{ units7: Math.round(units7), stock: Math.round(stock) }]
    items.push({
      key: style.key, code: style.code, title: style.title, image: style.image, kind: style.kind,
      shops: [...style.shops].map((key) => names.get(key) || '').filter(Boolean),
      // 只有几个规格缺时，数字也只说这几个，不拿别的规格的库存混进来
      units7: sum(short.map((part) => part.units7)), stock: sum(short.map((part) => Math.max(0, part.stock))), counted: ledger !== undefined, ...(ledger === undefined ? {} : { countedStock: Math.round(ledger) }), onPlatform: style.live,
      daysLeft: Math.max(0, Math.floor(Math.min(...short.map((part) => Math.max(0, part.stock) / (part.units7 / 7))))),
      suggest, variants: variants.slice(0, 12), packs: style.packs,
    })
  }
  // 等不到货就会断的在前，再按卖得多的
  const late = (item: GrowthRestock) => Number(item.daysLeft < settings.leadDays)
  return { items: items.sort((a, b) => late(b) - late(a) || b.units7 - a.units7), skipped, uncounted: uncounted.sort((a, b) => b.units7 - a.units7).slice(0, 5).map((item) => item.code) }
}

/* ------------------------------------------------------------------ 缺成本 */

export function growthMissingCost(styles: GrowthStyle[], source: GrowthSource): GrowthMissingCost[] {
  return styles.filter((style) => style.units30 > 0 && !hasCost(style, source)).sort((a, b) => b.amount30 - a.amount30).map((style) => {
    const editable = [...style.products].sort((a, b) => b[1] - a[1]).map(([id]) => id).find((id) => source.adProducts.has(id))
    return {
      key: style.key, code: style.code, title: style.title, image: style.image, kind: style.kind, units30: style.units30, amount30: style.amount30,
      route: editable ? `/plugins/tiktok-gmv-max-optimizer?tab=profit&productId=${encode(editable)}` : `/plugins/seller-inventory?q=${encode(style.code || [...style.title].slice(0, 40).join('').trim())}`,
    }
  })
}

/* ------------------------------------------------------------------ 新款候选 */

export const GROWTH_CANDIDATES = 5
/** 自己的缺口最多占 3 个，留位置给别的来源；别的不够再补回来 */
const GAP_FIRST = 3
/** 这个图案的耳环 30 天卖到这么多件才算爆 */
const HOT_PATTERN_UNITS = 300
/** 视频款先做 10 万盾以内 */
export const VIDEO_PRICE_VND = { low: 50_000, high: 100_000 }

export function growthGaps(styles: GrowthStyle[]): GrowthHint[] {
  const out: Array<GrowthHint & { weight: number }> = []
  for (const pattern of GROWTH_PATTERNS) {
    const mine = styles.filter((style) => growthPatternsOf(style.title).includes(pattern.key))
    const earrings = mine.filter((style) => style.kind === 'earring' && style.units30 > 0).sort((a, b) => b.units30 - a.units30)
    const units = sum(earrings.map((style) => style.units30))
    if (units < HOT_PATTERN_UNITS) continue
    for (const kind of ['necklace', 'bracelet'] as const) {
      // 挂着但没库存的不算有
      if (mine.some((style) => style.kind === kind && style.skus.some((sku) => sku.live && sku.stock > 0))) continue
      out.push({
        key: `gap:${pattern.key}:${kind}`, source: 'gap', kind, pattern: pattern.key, image: earrings[0]!.image,
        params: { units: Math.round(units), codes: earrings.slice(0, 3).map((style) => style.code).filter(Boolean).join('、') },
        keyword: `${pattern.zh}${GROWTH_KIND_ZH[kind]} 钛钢`,
        weight: units * (kind === 'necklace' ? 1 : 0.8),
      })
    }
  }
  return out.sort((a, b) => b.weight - a.weight).map(({ weight: _weight, ...hint }) => hint)
}

/** 自己的缺口优先，再是竞店方向、竞品爆款、以前挑货源的高分款、选品方案；同一品类 + 图案只留一个 */
export function pickCandidates(input: { gaps: GrowthHint[]; others: GrowthHint[]; price: { low: number; high: number } }): GrowthCandidate[] {
  const seen = new Set<string>()
  const out: GrowthCandidate[] = []
  const add = (list: GrowthHint[], max: number) => {
    let added = 0
    for (const hint of list) {
      const same = hint.pattern ? `${hint.kind}:${hint.pattern}` : hint.key
      if (out.length >= GROWTH_CANDIDATES || added >= max) return
      if (seen.has(same) || seen.has(hint.key)) continue
      seen.add(same).add(hint.key)
      added += 1
      out.push({ ...hint, price: hint.price || input.price, ...(hint.pattern === 'clover' ? { care: 'clover' as const } : {}) })
    }
  }
  add(input.gaps, GAP_FIRST)
  // 视频款 10 万以内的先看
  add([...input.others].sort((a, b) => Number((a.price?.low || 0) > input.price.high) - Number((b.price?.low || 0) > input.price.high)), GROWTH_CANDIDATES)
  add(input.gaps, GROWTH_CANDIDATES)
  return out
}

/* ------------------------------------------------------------------ 主推款三道关 */

export const GROWTH_GATES = { trialVideos: 10, trialSold: 2, clickToBuy: 0.02, pushVideos: 30, scaleOrders: 10, scaleDays: 7 }
export type GrowthAdFacts = { videos: number; soldVideos: number; soldFirst10: number; clicks: number; clickOrders: number; cost30: number; revenue30: number }

export function growthMain(input: { style: GrowthStyle; ads?: GrowthAdFacts; breakEvenRoi: number | null }): GrowthMain {
  const { style, breakEvenRoi } = input
  const ads = input.ads || { videos: 0, soldVideos: 0, soldFirst10: 0, clicks: 0, clickOrders: 0, cost30: 0, revenue30: 0 }
  const g = GROWTH_GATES
  const clickToBuy = ads.clicks > 0 ? ads.clickOrders / ads.clicks : null
  const roi = ads.cost30 > 0 ? ads.revenue30 / ads.cost30 : null
  const selling = style.orders7.length === g.scaleDays && style.orders7.every((orders) => orders >= g.scaleOrders)
  // 老款早就卖起来了（出过单的视频有 10 条以上），不用回头看最早那 10 条
  const enoughSold = ads.soldFirst10 >= g.trialSold || ads.soldVideos >= g.trialVideos
  const trialOk = selling || (enoughSold && clickToBuy !== null && clickToBuy >= g.clickToBuy)
  let gate: GrowthMain['gate'] = 'trial'
  let verdict: GrowthMain['verdict'] = 'wait'
  if (!trialOk) {
    if (!ads.videos) verdict = 'nodata'
    else if (ads.videos >= g.trialVideos && (!enoughSold || clickToBuy !== null)) verdict = 'swap'
  } else if (ads.videos < g.pushVideos || roi === null) gate = 'push'
  else if (breakEvenRoi === null) { gate = 'push'; verdict = 'cost' }
  else if (roi < breakEvenRoi) { gate = 'push'; verdict = 'swap' }
  else { gate = 'scale'; if (selling) verdict = 'done' }
  return { code: style.code, kind: style.kind, title: style.title, image: style.image, gate, verdict, videos: ads.videos, soldVideos: ads.soldVideos, soldFirst10: ads.soldFirst10, clickToBuy, roi, breakEvenRoi, orders7: style.orders7 }
}

/* ------------------------------------------------------------------ 每周复盘 */

const money = (value: number, currency: string) => `${value >= 1e8 ? `${Number((value / 1e8).toFixed(2))} 亿` : value >= 1e4 ? `${Math.round(value / 1e4).toLocaleString('en-US')} 万` : Math.round(value).toLocaleString('en-US')}${currency ? ` ${currency}` : ''}`
const CHANNEL_ZH: Record<GrowthChannel, string> = { affiliateVideo: '达人视频', affiliateLive: '达人直播', sellerLive: '自己直播', card: '商品卡', sellerVideo: '自己的视频', rest: '其他' }

export function growthReview(view: Pick<GrowthView, 'goal' | 'kinds' | 'currency' | 'missingCostTotal' | 'candidates' | 'mains' | 'settings'>, restock: SupplyRestockRow[] | null): GrowthReview {
  const { goal, currency } = view
  const step = goal.gmv30 >= goal.targets[0] ? 1 : 0
  const target = goal.targets[step]!
  const done = Math.floor((goal.gmv30 / target) * 100)
  const gap = goal.gmv30 >= target
    ? `近 30 天成交 ${money(goal.gmv30, currency)}，两个台阶都到了`
    : `近 30 天成交 ${money(goal.gmv30, currency)}，离${step ? '第二' : '第一'}台阶 ${money(target, currency)} 还差 ${money(target - goal.gmv30, currency)}（完成 ${done}%）`
  const why: string[] = []
  if (goal.prev30) {
    const change = goal.gmv30 - goal.prev30
    const moved = goal.channels.filter((item) => item.prev !== null).map((item) => ({ ...item, delta: item.amount - item.prev! })).sort((a, b) => (change < 0 ? a.delta - b.delta : b.delta - a.delta))[0]
    if (change) why.push(`比再往前 30 天${change < 0 ? '少' : '多'} ${money(Math.abs(change), currency)}${moved && Math.sign(moved.delta) === Math.sign(change) ? `，主要是${CHANNEL_ZH[moved.key]}${change < 0 ? '少' : '多'}了 ${money(Math.abs(moved.delta), currency)}` : ''}`)
  }
  const total = sum(view.kinds.map((row) => row.amount))
  const single = sum(view.kinds.filter((row) => row.kind === 'necklace' || row.kind === 'bracelet').map((row) => row.amount))
  if (total > 0 && single / total < 0.1) why.push(`项链、手链单独卖只占 ${Number(((single / total) * 100).toFixed(1))}%，成交几乎全靠耳环和直播`)
  const own = goal.channels.find((item) => item.key === 'sellerVideo')
  if (own && own.share < 0.05) why.push(`自己发的视频只带来 ${Number((own.share * 100).toFixed(2))}% 的成交`)
  // 和「商品」页的补货清单同一份、同样分组；没算出来是 null，就说没算出来
  const urgent = (restock || []).filter((item) => item.state === 'buy' && item.daysLeft < view.settings.leadDays)
  const names = (state: SupplyRestockRow['state']) => (restock || []).filter((item) => item.state === state).slice(0, 3).map((item) => item.code || item.title.slice(0, 16)).join('、')
  const next: string[] = []
  const stock: string[] = []
  if (urgent.length) stock.push(`先补货：${urgent.slice(0, 3).map((item) => `${item.code || item.title.slice(0, 16)} 补 ${item.suggest} 件`).join('，')}${urgent.length > 3 ? `，另外还有 ${urgent.length - 3} 款` : ''}（下单前先对一下实物）`)
  if (names('check')) stock.push(`${names('check')} 的库存数靠不住，先数实物再决定补不补`)
  if (names('loss')) stock.push(`${names('loss')} 在亏钱，先别补`)
  if (!restock) stock.push('补货清单这次没算出来，到「商品」页看')
  if (stock.length) next.push(stock.join('；'))
  const swap = view.mains.filter((item) => item.verdict === 'swap')
  if (swap.length) next.push(`主推款 ${swap.map((item) => item.code).join('、')} 没过关，换款`)
  if (!view.mains.some((item) => item.kind === 'necklace' || item.kind === 'bracelet')) next.push('项链、手链各选 1～2 款标成主推，先拍 10 条试')
  if (view.missingCostTotal) next.push(`${view.missingCostTotal} 款在卖但没填成本，先填成交最多的几款`)
  const waiting = view.candidates.filter((item) => !item.answer).length
  if (waiting) next.push(`这周 ${waiting} 个新款候选，点一下要不要进`)
  return { gap, why: why.slice(0, 3), next: next.slice(0, 3) }
}

export const staleShops = (source: Pick<GrowthSource, 'shops' | 'now'>) => source.shops.filter((shop) => !shop.syncedAt || source.now - shop.syncedAt > STALE_MS).map((shop) => shop.name)
