/** 每周新款的取数和两个动作：自动搜一次货源、点「要」后放进选品方案。不下单、不付款。 */
import { growthKindOf, GROWTH_KIND_ZH, GROWTH_SEARCH_ITEMS, type GrowthCandidate, type GrowthKind } from '../../../../shared/aiManagerGrowth'
import { packedDistance, packHash, SAME_IMAGE_DISTANCE, type SourcingItem, type SourcingRun, type SourcingSourceKind } from '../../../../shared/sourcingPick'
import type { OrderRow, SettlementRow } from '../../tiktok-gmv-max/settlementBreakEven'
import { SI_ORDER_STATUS } from '../../../../shared/sellerInventory'
import type { GrowthSource } from './compute'
import { itemKind, type PickFacts, type PickItem } from './picks'

const DAY = 86_400_000
/** 太久以前挑的，价格和销量都旧了 */
const RUN_DAYS = 45
const MIN_MATCH = 80
const MIN_SETTLED = 10
/** 这几种货源上写的是批发价；抖音、淘宝、飞瓜上的是零售价 */
const SUPPLIERS = new Set<SourcingSourceKind>(['1688shop', '1688search', 'feishu', 'excel'])
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))
const runKind = (run: Pick<SourcingRun, 'name'>) => { const kind = growthKindOf(run.name, true); return kind === 'other' ? null : kind }
const positive = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : 0 }

/** 几次挑款合成一份：零售货源的款，用同一张图在批发货源里找进价；同一条链接读过两次的，留下早一次的销量 */
export async function collectPickItems(runs: Array<{ run: Pick<SourcingRun, 'name' | 'createdAt' | 'source'>; items: SourcingItem[] }>): Promise<PickItem[]> {
  const list = [...runs].sort((a, b) => b.run.createdAt - a.run.createdAt)
  const suppliers = list.filter(({ run }) => SUPPLIERS.has(run.source.kind)).flatMap(({ items }) => items.flatMap((item) => { const hash = packHash(item.hash); return hash && positive(item.price) ? [{ item, hash }] : [] }))
  // 各平台的销量口径不一样：只和同一个平台、至少隔 5 天读到的比
  const earlier = new Map<string, { sales: number; at: number }>()
  for (const { run, items } of list) for (const item of items) if (item.url && positive(item.sales)) earlier.set(`${run.source.kind}|${item.url}`, { sales: item.sales!, at: run.createdAt })
  const out: PickItem[] = []
  const seen = new Set<string>()
  for (const { run, items } of list) {
    const kind = runKind(run)
    const wholesale = SUPPLIERS.has(run.source.kind)
    for (const [index, item] of items.entries()) {
      if (index % 100 === 0) await breathe()
      if (item.rejected || (item.score ?? 0) < MIN_MATCH || !item.imagePath || !/\p{L}{4}/u.test(item.title) || seen.has(item.url || item.id)) continue
      seen.add(item.url || item.id)
      const hash = wholesale ? null : packHash(item.hash)
      // 同一张图里最便宜的那家
      let same: SourcingItem | undefined
      if (hash) for (const other of suppliers) if (packedDistance(other.hash, hash) <= SAME_IMAGE_DISTANCE && (!same || other.item.price! < same.price!)) same = other.item
      const priced = wholesale ? item : same
      const before = item.url ? earlier.get(`${run.source.kind}|${item.url}`) : undefined
      out.push({
        id: item.id, kind: itemKind(item.title, kind), title: item.title, image: item.imagePath, url: same?.url || item.url, hash: item.hash,
        tags: [...new Set([item.category, ...item.tags].filter(Boolean))], match: item.score!,
        costCny: positive(priced?.price) || undefined, costText: priced?.price ? `¥${priced.price}` : undefined,
        sales: positive(item.sales) || undefined, earlier: before && item.sales && run.createdAt - before.at >= 5 * DAY ? before.sales : undefined,
      })
    }
  }
  return out
}

/** 买家实付的钱，平台最后结给你几成（扣了平台费、达人佣金、运费） */
export function settledShareOf(lines: OrderRow[], settlements: SettlementRow[]): number | null {
  const paid = new Map<string, number>()
  const cancelled = new Set<string>()
  for (const line of lines) {
    const key = `${line.shopKey}:${line.orderId}`
    if (line.status === SI_ORDER_STATUS.cancelled || line.status === SI_ORDER_STATUS.unpaid) cancelled.add(key)
    paid.set(key, (paid.get(key) || 0) + line.amount)
  }
  const got = new Map<string, number>()
  for (const row of settlements) {
    if (!row.settled || (row.tradeType !== 1 && row.tradeType !== 2)) continue
    const key = `${row.shopKey}:${row.orderId}`
    got.set(key, (got.get(key) || 0) + row.settlement)
  }
  let [all, settled, orders] = [0, 0, 0]
  for (const [key, amount] of got) {
    const total = paid.get(key)
    if (!total || cancelled.has(key)) continue
    all += total
    settled += amount
    orders += 1
  }
  return orders >= MIN_SETTLED && settled > 0 ? settled / all : null
}

export async function loadPickItems(now: number): Promise<PickItem[]> {
  const { sourcingPickService } = await import('../../sourcing-pick/service')
  const runs = (await sourcingPickService.listRuns()).filter((run) => run.status === 'done' && run.createdAt > now - RUN_DAYS * DAY)
  const details = []
  for (const run of runs) { await breathe(); details.push(await sourcingPickService.getRun(run.id)) }
  return collectPickItems(details)
}

export async function loadPickFacts(source: GrowthSource, now: number): Promise<PickFacts> {
  const [{ crossRate, ensureCnyRates }, { readMarginSources }, { readSettledRows }] = await Promise.all([import('../../money/rates'), import('../../content-hub/productMargin'), import('./source')])
  await ensureCnyRates([source.currency], true).catch(() => undefined)
  const miles = readMarginSources().storeCosts.map((item) => positive(item.firstMileCost) * crossRate(item.currency || source.currency, source.currency)).filter(Boolean)
  const settledShare = await readSettledRows(source).then(({ lines, settlements }) => settledShareOf(lines, settlements)).catch((error) => { console.warn('[ai-manager] settled share', String(error).slice(0, 200)); return null })
  const refs = await (async () => {
    const [{ productsRepo }, { normalizeProductCode }, { viralKindOf }, { loadReferences }] = await Promise.all([import('../../products/repo'), import('../../../../shared/productCode'), import('../../../../shared/viralKinds'), import('../productionSources')])
    // 款号对着哪些店铺商品，上面已经读好了：不再走 linkedProducts，它会在主线程扫一遍素材日报
    const byCode = new Map<string, Set<string>>()
    for (const sku of source.skus) if (sku.code) byCode.set(sku.code, (byCode.get(sku.code) || new Set<string>()).add(sku.productId))
    const products = (await productsRepo.list()).map((item) => ({ id: item.id, name: item.name, kind: viralKindOf(item), hasImage: true, tiktokIds: [...new Set([...(item.tiktokProductIds || []).map(String), ...(byCode.get(normalizeProductCode(item.code)) || [])])] }))
    const videos = new Map<string, GrowthKind>((await loadReferences(products, now)).map((item) => [item.creativeId, item.kind === 'phone_strap' ? 'phone' : item.kind]))
    const counts = new Map<GrowthKind, number>()
    for (const kind of videos.values()) counts.set(kind, (counts.get(kind) || 0) + 1)
    return counts
  })().catch((error) => { console.warn('[ai-manager] pick references', String(error).slice(0, 200)); return null })
  return { rate: crossRate('CNY', source.currency), firstMile: miles.length ? Math.max(...miles) : null, settledShare, refs }
}

/** 点「要」：放进选品方案（和「按爆款挑货源」入选的走同一条路），返回方案编号 */
export async function adoptPick(candidate: GrowthCandidate, week: string, schemeId?: string): Promise<string> {
  const { productResearchService } = await import('../../product-research/service')
  const goods = candidate.goods!
  return productResearchService.importSourcingPicks({
    schemeId, name: `本周新款 ${week}`, need: '店长每周找的新款，你点了「要」的',
    items: [{
      id: `growth-${candidate.key.replace(/^picked:/, '')}`, title: candidate.title || GROWTH_KIND_ZH[candidate.kind], priceText: goods.costText, priceValue: goods.costCny ?? undefined,
      shopName: '', productUrl: goods.url, imagePath: candidate.image, rank: 1, category: GROWTH_KIND_ZH[candidate.kind], sellingPoint: goods.tags.join('、'),
    }],
  })
}

/** 自动搜一次。能开工返回挑款记录编号；没条件开工（没登录、没画像）抛中文原因，不算次数 */
export async function prepareSearch(kind: GrowthKind, source: '1688search' | 'feigua') {
  const { sourcingPickService } = await import('../../sourcing-pick/service')
  if (source === 'feigua' && !(await sourcingPickService.feiguaStatus()).loggedIn) throw new Error('飞瓜没登录')
  if (source === '1688search' && !(await sourcingPickService.dataUsage()).loggedIn) throw new Error('KLIPMILL 账号没登录')
  const profile = (await sourcingPickService.listProfiles()).find((item) => growthKindOf(item.name, true) === kind)
  if (!profile) throw new Error(`还没有${GROWTH_KIND_ZH[kind]}的爆款画像`)
  return async (keyword: string) => (await sourcingPickService.start({
    profileId: profile.id,
    source: { kind: source, input: keyword, label: `每周自动搜「${keyword}」`, fields: { title: '', price: '', factory: '', image: '', link: '', quantity: '', purchase: '' }, options: { limit: GROWTH_SEARCH_ITEMS, mode: 'keyword' } },
  })).id
}

export async function searchStatus(ids: string[]): Promise<{ running: boolean; done: string[]; failed?: string }> {
  const { sourcingPickService } = await import('../../sourcing-pick/service')
  const runs = (await sourcingPickService.listRuns()).filter((run) => ids.includes(run.id))
  return { running: runs.some((run) => ['reading', 'filtering', 'scoring'].includes(run.status)), done: runs.filter((run) => run.status === 'done').map((run) => run.id), failed: runs.find((run) => run.status === 'failed')?.error }
}
