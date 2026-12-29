/**
 * 补货清单、选品上新清单的计算：纯函数，测试直接喂数据。
 * 销量、库存、要补多少都用「冲第一」同一套（growthRestock），这里只判断能不能信、赚不赚钱、去掉重复。取数在 supplyService.ts。
 */
import { growthPatternsOf, type GrowthCandidate, type GrowthKind, type GrowthPattern, type GrowthSettings } from '../../../../shared/aiManagerGrowth'
import { SUPPLY_RULES, type SupplyFlag, type SupplyGap, type SupplyGapKind, type SupplyIdea, type SupplyPick, type SupplyRestockRow } from '../../../../shared/aiManagerSupply'
import { shiftDate } from '../../../../shared/sellerInventory'
import { hammingDistance, SIMILAR_IMAGE_DISTANCE } from '../../../../shared/sourcingPick'
import { VIRAL_KIND_RULES } from '../../../../shared/viralKinds'
import { growthRestock, packOf, type GrowthHint, type GrowthSource, type GrowthStyle } from './compute'

const R = SUPPLY_RULES
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

/* ------------------------------------------------------------------ 补货 */

export type SupplyMoney = {
  /** 商品 → 真实毛利率（没扣广告费） */
  margins: Map<string, { marginRate: number; adFactor?: number; guess?: boolean }>
  /** 商品 → 近 30 天广告费（店铺币种）；没读到是 null */
  ads: Map<string, number> | null
  /** 单件进价（店铺币种） */
  cost: (style: GrowthStyle) => number | null
}

/** 后台库存：各链接各报各的。同一堆货挂了几个链接时，真实的数最多是报得最多的那个 */
function backend(style: GrowthStyle, need: (units7: number, stock: number) => number) {
  const parts = new Map<string, { units7: number; all: number; most: number; count: number }>()
  for (const sku of style.skus) {
    if (!sku.live && !sku.units7) continue
    const { size, variant } = packOf(sku.skuName, sku.title)
    const part = parts.get(variant) || { units7: 0, all: 0, most: 0, count: 0 }
    const stock = sku.live ? Math.max(0, sku.stock) * size : 0
    part.units7 += sku.units7 * size
    part.all += stock
    part.most = Math.max(part.most, stock)
    part.count += Number(stock > 0)
    parts.set(variant, part)
  }
  const list = [...parts.values()]
  // 和 growthRestock 一样：每个链接都分了规格才按规格算
  const split = parts.size > 1 && !parts.has('')
  const selling = split ? list.filter((part) => part.units7 > 0) : list
  const units7 = sum(selling.map((part) => part.units7))
  const most = sum(selling.map((part) => part.most))
  return {
    all: Math.round(sum(list.map((part) => part.all))),
    repeated: list.some((part) => part.count > 1),
    shared: {
      stock: Math.round(most),
      daysLeft: Math.floor(split ? Math.min(...selling.map((part) => part.most / (part.units7 / 7))) : most / (units7 / 7)),
      suggest: split ? sum(selling.map((part) => need(part.units7, part.most))) : need(units7, most),
    },
  }
}

function profitOf(style: GrowthStyle, money: SupplyMoney, unitCost: number | null): { value: number; guess: boolean } | null {
  if (!money.ads) return null
  let [known, left, guess] = [0, 0, false]
  for (const [id, amount] of style.products) {
    const margin = money.margins.get(id)
    // 没填进价的，估算会拿店铺默认进价顶上，不能信
    if (!margin || amount <= 0 || (margin.guess && unitCost === null)) continue
    known += amount
    left += amount * margin.marginRate * (margin.adFactor || 1)
    guess ||= Boolean(margin.guess)
  }
  // 九成成交算得出毛利才算数，和投放的保本线一个口径
  if (!(style.amount30 > 0) || known < style.amount30 * 0.9) return null
  return { value: (left / known) * style.amount30 - sum([...style.products.keys()].map((id) => (money.ads!.get(id) || 0) * (money.margins.get(id)?.adFactor || 1))), guess }
}

/** 每个在卖的款还能卖几天，不管缺不缺 */
export type SupplyDays = { code: string; title: string; units7: number; stock: number; counted: boolean; countedStock?: number; daysLeft: number; /** 分了颜色规格的：最缺的那个还能卖几天 */ shortestVariantDays?: number }

export function supplyRestock(styles: GrowthStyle[], source: GrowthSource, settings: Pick<GrowthSettings, 'leadDays' | 'safetyDays'>, money: SupplyMoney): { rows: SupplyRestockRow[]; skipped: number; days: SupplyDays[] } {
  const cover = settings.leadDays + settings.safetyDays
  const need = (units7: number, stock: number) => Math.max(0, Math.ceil((units7 / 7) * cover - Math.max(0, stock)))
  const short = growthRestock(styles, source, settings)
  const shortOf = new Map(short.items.map((item) => [item.key, item]))
  // 按备十年的货再算一遍：现在不缺的款也有销量、库存、还能卖几天
  const all = growthRestock(styles, source, { leadDays: 3650, safetyDays: 0 }).items
  const styleOf = new Map(styles.map((style) => [style.key, style]))
  const never = new Set(short.uncounted)
  const newSince = shiftDate(source.today, -R.newDays)
  const d7 = shiftDate(source.today, -7)
  // 近 30 天也按实际要发的件数折算（2 对装、买一送一），和 7 天的数才能放在一起看
  const d30 = shiftDate(source.today, -30)
  const sold30 = new Map<string, number>()
  for (const sale of source.sales) if (sale.date >= d30 && sale.date < source.today) sold30.set(`${sale.shopKey}:${sale.skuId}`, (sold30.get(`${sale.shopKey}:${sale.skuId}`) || 0) + sale.units)
  const rows: SupplyRestockRow[] = []
  for (const base of all) {
    const style = styleOf.get(base.key)!
    const item = shortOf.get(base.key)
    const back = backend(style, need)
    const flags: SupplyFlag[] = []
    // 盘点只拿来对照：和平台差得多就先核对；对得上，就说明几个链接不是同一堆货
    const gap = base.onPlatform && base.countedStock !== undefined && Math.abs(back.all - base.countedStock) > Math.max(back.all, base.countedStock) * R.mismatch
    const sharedShort = base.onPlatform && (!base.counted || gap) && back.repeated && back.shared.suggest > (item?.suggest || 0)
    if (sharedShort) flags.push('links')
    if (gap) flags.push('gap')
    if (never.has(style.code)) flags.push('never')
    // 不缺货、库存也没疑问的不列
    if (!item && !sharedShort && !flags.includes('gap') && !flags.includes('never')) continue
    const days = [...style.byDate].filter(([date, units]) => units > 0 && date < source.today)
    const first = days.reduce((min, [date]) => (date < min ? date : min), source.today)
    const week = days.filter(([date]) => date >= d7).map(([, units]) => units)
    if (first > newSince) flags.unshift('new')
    if (style.units30 < R.minUnits30) flags.unshift('few')
    if (Math.max(0, ...week) >= sum(week) * R.burstShare) flags.unshift('burst')
    const unsure = flags.some((flag) => flag === 'new' || flag === 'few' || flag === 'burst')
    const unitCost = money.cost(style)
    const profit = profitOf(style, money, unitCost)
    const loss = Boolean(profit && profit.value < -style.amount30 * R.lossShare)
    const state = loss ? 'loss' : unsure ? 'unsure' : item ? 'buy' : 'check'
    const suggest = state === 'buy' ? item!.suggest : null
    const shown = item || base
    // 只缺几个规格：7 天销量和库存说的是这几个，得讲明白，不然像整款断货
    const part = Boolean(item?.variants.length && base.units7 > item.units7)
    if (part) flags.push('part')
    rows.push({
      key: base.key, code: base.code, title: base.title, image: base.image, kind: base.kind, shops: base.shops,
      links: new Set(style.skus.filter((sku) => sku.live || sku.units7).map((sku) => `${sku.shopKey}:${sku.productId}`)).size,
      units7: shown.units7, ...(part ? { whole7: base.units7 } : {}), units30: Math.round(sum(style.skus.map((sku) => (sold30.get(`${sku.shopKey}:${sku.skuId}`) || 0) * packOf(sku.skuName, sku.title).size))), daily: Number((shown.units7 / 7).toFixed(1)), stock: shown.stock, counted: base.counted, daysLeft: shown.daysLeft,
      state, flags, suggest, shared: sharedShort ? back.shared : undefined, countedStock: base.countedStock, backendStock: base.counted ? back.all : undefined,
      variants: suggest === null ? [] : item!.variants,
      unitCost, money: suggest === null || unitCost === null ? null : Math.round(unitCost * suggest),
      profit30: profit ? Math.round(profit.value) : null, ...(profit?.guess ? { profitGuess: true } : {}),
    })
  }
  const order = { buy: 0, check: 1, unsure: 2, loss: 3 }
  // 等不到货就断的在前；同样急的，赚钱的 > 还算不出的 > 亏的；再按赚得多、卖得多。先数实物的按卖得多
  const late = (row: SupplyRestockRow) => Number(row.state === 'buy' && row.daysLeft < settings.leadDays)
  const earns = (row: SupplyRestockRow) => (row.profit30 === null ? 1 : row.profit30 > 0 ? 2 : 0)
  rows.sort((a, b) => order[a.state] - order[b.state] || (a.state === 'check' ? b.units7 - a.units7 : 0) || late(b) - late(a) || earns(b) - earns(a) || (b.profit30 || 0) - (a.profit30 || 0) || b.units7 - a.units7)
  const days = all.map((item) => ({ code: item.code, title: item.title, units7: item.units7, stock: item.stock, counted: item.counted, countedStock: item.countedStock, daysLeft: Math.floor(item.stock / (item.units7 / 7)), ...(item.variants.length ? { shortestVariantDays: item.daysLeft } : {}) })).sort((a, b) => a.daysLeft - b.daysLeft)
  return { rows, skipped: short.skipped, days }
}

/* ------------------------------------------------------------------ 卖得好却没建资料 */

export function supplyGapKind(kind: GrowthKind, title: string): SupplyGapKind {
  if (kind !== 'phone') return kind
  const text = title.normalize('NFC').toLowerCase()
  if (/ốp|手机壳|\bcase\b/.test(text)) return 'phone_case'
  return VIRAL_KIND_RULES.phone_strap.words!.test(text) ? 'phone_strap' : 'phone'
}

export function supplyGaps(styles: GrowthStyle[], source: Pick<GrowthSource, 'shops'>, library: { codes: Set<string>; tiktokIds: Set<string>; kinds: Set<SupplyGapKind> }): SupplyGap[] {
  const names = new Map(source.shops.map((shop) => [shop.shopKey, shop.name]))
  const groups = new Map<string, { kind: SupplyGapKind; code: string; styles: GrowthStyle[] }>()
  for (const style of styles) {
    if (style.units30 <= 0 || (style.code && library.codes.has(style.code)) || [...style.products.keys()].some((id) => library.tiktokIds.has(id))) continue
    const kind = supplyGapKind(style.kind, style.title)
    const key = style.code ? `code:${style.code}` : `kind:${kind}`
    const group = groups.get(key) || { kind, code: style.code, styles: [] }
    group.styles.push(style)
    groups.set(key, group)
  }
  return [...groups].flatMap(([key, group]): SupplyGap[] => {
    const own = [...group.styles].sort((a, b) => b.units30 - a.units30)
    const units30 = sum(own.map((style) => style.units30))
    if (units30 < R.gapUnits30) return []
    const prices = own.map((style) => style.amount30 / style.units30)
    return [{
      key, kind: group.kind, ...(group.code ? { code: group.code } : {}), title: own[0]!.title, image: own.find((style) => style.image)?.image,
      units30: Math.round(units30), units7: Math.round(sum(own.map((style) => style.units7))), amount30: Math.round(sum(own.map((style) => style.amount30))),
      links: sum(own.map((style) => style.products.size)), liveLinks: own.filter((style) => style.live).length,
      shops: [...new Set(own.flatMap((style) => style.skus.map((sku) => names.get(sku.shopKey) || '')))].filter(Boolean),
      price: { low: Math.round(Math.min(...prices)), high: Math.round(Math.max(...prices)), main: Math.round(prices[0]!) },
      // 直播混卖本来就不是一个品类
      noneInLibrary: !group.code && group.kind !== 'mix' && group.kind !== 'other' && !library.kinds.has(group.kind),
    }]
  }).sort((a, b) => b.units30 - a.units30)
}

/* ------------------------------------------------------------------ 上新 */

export type SupplyVideo = { kind: GrowthKind; patterns: GrowthPattern[]; views: number; orders: number }
export type SupplyLibraryItem = { id: string; code: string; title: string; kind: GrowthKind; image?: string; url?: string; cost: number | null }
export type SupplyPickInput = {
  /** rankPicks 排好的货（同品类同图案、你说过不要的已经去掉） */
  goods: GrowthCandidate[]
  library: SupplyLibraryItem[]
  /** 商品库封面图的指纹：和它们几乎一样的就是店里已有的 */
  ownHashes: string[]
  styles: GrowthStyle[]
  videos: SupplyVideo[]
  prices: Map<GrowthKind, number>
  /** 实付的钱最后结给你几成、每件头程；算不出是 null */
  settledShare: number | null
  firstMile: number | null
}

export function supplyPicks(input: SupplyPickInput): { picks: SupplyPick[]; dropped: { noCost: number; owned: number } } {
  const units = new Map<GrowthKind, number>()
  for (const style of input.styles) units.set(style.kind, (units.get(style.kind) || 0) + style.units30)
  const best = [...input.styles].filter((style) => style.code && style.units30 >= R.likeUnits30).sort((a, b) => b.units30 - a.units30)
  const like = (kind: GrowthKind, pattern?: GrowthPattern): SupplyPick['like'] => {
    const same = pattern ? best.filter((style) => growthPatternsOf(style.title).includes(pattern)) : []
    const style = same.find((item) => item.kind === kind) || same[0]
    return style && { code: style.code, title: style.title, kind: style.kind, units30: Math.round(style.units30) }
  }
  const video = (kind: GrowthKind, pattern?: GrowthPattern): SupplyPick['video'] => {
    const mine = input.videos.filter((item) => item.kind === kind && item.views >= R.minViews).sort((a, b) => b.views - a.views)
    const same = pattern ? mine.find((item) => item.patterns.includes(pattern)) : undefined
    const found = same || mine[0]
    return found && { views: found.views, orders: found.orders, samePattern: Boolean(same) }
  }
  /** 有依据才列：像哪个卖得好的款，或者这个品类本来就卖得多 */
  const grounded = (known: Pick<SupplyPick, 'like' | 'kindUnits30'>) => Boolean(known.like) || known.kindUnits30 >= R.hotKindUnits30
  const facts = (kind: GrowthKind, pattern?: GrowthPattern) => ({ like: like(kind, pattern), kindUnits30: Math.round(units.get(kind) || 0), video: video(kind, pattern), price: input.prices.get(kind) ?? null })
  const dropped = { noCost: 0, owned: 0 }
  const list: SupplyPick[] = []
  for (const item of input.library) {
    const pattern = growthPatternsOf(item.title)[0]
    const known = facts(item.kind, pattern)
    if (!grounded(known)) continue
    const { price } = known
    const amount = price === null || item.cost === null || input.settledShare === null || input.firstMile === null ? null : price * input.settledShare - item.cost - input.firstMile
    if (amount !== null && amount <= 0) continue
    list.push({ key: `library:${item.id}`, source: 'library', kind: item.kind, pattern, code: item.code, title: item.title, image: item.image, url: item.url, ...known, cost: item.cost, left: amount === null ? null : { amount, rate: amount / price! }, sales: null, ...(pattern === 'clover' ? { care: 'clover' as const } : {}) })
  }
  const goods: SupplyPick[] = []
  for (const item of input.goods) {
    const own = item.goods!
    if (own.hash && input.ownHashes.some((hash) => hammingDistance(hash, own.hash!) <= SIMILAR_IMAGE_DISTANCE)) { dropped.owned += 1; continue }
    // 不知道进价就不知道赚不赚：不列，只说有几款
    if (!own.profit) { dropped.noCost += 1; continue }
    const known = facts(item.kind, item.pattern)
    if (!grounded(known)) continue
    goods.push({ key: item.key, source: 'goods', kind: item.kind, pattern: item.pattern, title: item.title || '', image: item.image, url: own.url, ...known, cost: own.cost, costText: own.costText, left: own.profit, sales: own.sales, ...(item.care ? { care: item.care } : {}), ...(own.unsure ? { unsure: true } : {}) })
  }
  // 有「像哪个卖得好的款」的先看；货源那边本来就按销量、毛利、参考视频、像不像爆款排好了
  const rank = (item: SupplyPick) => (item.like ? 2 : 0) + Number(item.left !== null)
  const out: SupplyPick[] = []
  const used = new Map<string, number>()
  for (const item of [...goods.sort((a, b) => rank(b) - rank(a)), ...list.sort((a, b) => rank(b) - rank(a) || (b.like?.units30 || 0) - (a.like?.units30 || 0))]) {
    const key = `${item.source}:${item.kind}`
    if (out.length >= R.maxPicks) break
    if ((used.get(key) || 0) >= R.maxPicksPerKind) continue
    used.set(key, (used.get(key) || 0) + 1)
    out.push(item)
  }
  return { picks: out, dropped }
}

/** 只有方向的：清单里已经有同品类同图案具体货的就不重复 */
export function supplyIdeas(hints: GrowthHint[], picks: SupplyPick[], max = 5): SupplyIdea[] {
  const seen = new Set(picks.filter((item) => item.pattern).map((item) => `${item.kind}:${item.pattern}`))
  const out: SupplyIdea[] = []
  for (const hint of hints) {
    const key = hint.pattern ? `${hint.kind}:${hint.pattern}` : hint.key
    if (out.length >= max || seen.has(key) || hint.source === 'picked') continue
    seen.add(key)
    out.push({ key: hint.key, source: hint.source, kind: hint.kind, pattern: hint.pattern, title: hint.title, keyword: hint.keyword, params: hint.params })
  }
  return out
}
