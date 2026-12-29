/**
 * 进价只有一份：投放、达人中心、「库存补货」三个地方都能填，改了哪处，另外几处跟着变。
 *
 * 归到一起的办法：同一个款号的商品算一组；没有款号、或一个商品里有好几个款号的，只把同一个商品归在一起。
 * 一组里最后改的那个数算数，写到组里其他填过的地方；有款号的，款号那份没填过也补上。
 * 不动的：各规格单价真的不一样的（「1 对 / 2 对 / 3 对」只是单价乘件数，照样跟着变）、只给某个计划填的旧条目、没填过进价的商品条目、币种对不上的。
 */
import { packSize } from './costBase'
import type { GmvMaxProductCost } from '../tiktok-gmv-max/types'
import type { CreatorHubProductCost } from '../../../shared/creatorHub'
import type { SiSkuSettings } from '../../../shared/sellerInventory'

const positive = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : 0 }

export type CostSyncInput = {
  /** 每个在售规格：哪家店、哪个商品、哪个款号（认不出是空） */
  specs: Array<{ shopKey: string; productId: string; code: string }>
  /** 店铺当地币种 */
  currencyOf: Map<string, string>
  creator: CreatorHubProductCost[]
  ads: GmvMaxProductCost[]
  sku: SiSkuSettings[]
}
export type CostWrite =
  | { place: 'creator'; row: CreatorHubProductCost; before: number }
  | { place: 'ads'; row: GmvMaxProductCost; before: number }
  | { place: 'sku'; row: SiSkuSettings; before: number }

/** 投放这一条的单件进价；各规格单价不一样就是 0（不归到一起） */
function adsUnit(row: GmvMaxProductCost): number {
  const units = (row.variants || []).filter((variant) => positive(variant.purchaseCost)).map((variant) => positive(variant.purchaseCost) / packSize(variant.name))
  if (!units.length) return positive(row.purchaseCost)
  return units.every((unit) => Math.abs(unit - units[0]!) < 1) ? units[0]! : 0
}
const withAdsUnit = (row: GmvMaxProductCost, cost: number, at: number): GmvMaxProductCost => ({
  ...row, purchaseCost: String(cost), updatedAt: at,
  variants: (row.variants || []).map((variant) => (positive(variant.purchaseCost) ? { ...variant, purchaseCost: String(cost * packSize(variant.name)) } : variant)),
})

/** only 给了就只对这几个商品 / 款号所在的组；不给是全部 */
export function planCostSync(input: CostSyncInput, only?: { productIds?: Set<string>; codes?: Set<string> }): CostWrite[] {
  const products = new Map<string, { codes: Set<string>; shops: Set<string> }>()
  for (const spec of input.specs) {
    if (!spec.productId) continue
    const item = products.get(spec.productId) || { codes: new Set<string>(), shops: new Set<string>() }
    item.codes.add(spec.code)
    item.shops.add(spec.shopKey)
    products.set(spec.productId, item)
  }
  type Group = { code: string; shops: Set<string>; creator: CreatorHubProductCost[]; ads: GmvMaxProductCost[] }
  const groups = new Map<string, Group>()
  const groupOf = (productId: string, shopKey?: string) => {
    const product = products.get(productId)
    const code = product?.codes.size === 1 ? [...product.codes][0]! : ''
    const key = code ? `code:${code}` : `product:${productId}`
    const group = groups.get(key) || { code, shops: new Set<string>(), creator: [], ads: [] }
    for (const shop of product?.shops || []) group.shops.add(shop)
    if (shopKey) group.shops.add(shopKey)
    groups.set(key, group)
    return { key, group }
  }
  const wanted = new Set<string>()
  const mark = (key: string, productId: string) => { if (only?.productIds?.has(productId)) wanted.add(key) }

  const bySku = new Set(input.creator.filter((row) => row.skuId && positive(row.unitCost)).map((row) => row.productId))
  for (const row of input.creator) {
    if (row.skuId || bySku.has(row.productId) || !positive(row.unitCost)) continue
    const { key, group } = groupOf(row.productId, row.shopId)
    group.creator.push(row)
    mark(key, row.productId)
  }
  for (const row of input.ads) {
    if (row.campaignId || !adsUnit(row)) continue
    const { key, group } = groupOf(row.productId)
    group.ads.push(row)
    mark(key, row.productId)
  }
  const sku = new Map(input.sku.map((row) => [row.code, row]))
  for (const code of only?.codes || []) wanted.add(`code:${code}`)

  const writes: CostWrite[] = []
  for (const [key, group] of groups) {
    if (only && !wanted.has(key)) continue
    const currencies = new Set([...group.shops].map((shop) => input.currencyOf.get(shop) || ''))
    if (currencies.size > 1) continue
    const currency = [...currencies][0] || ''
    const ads = group.ads.filter((row) => !row.currency || !currency || row.currency.toUpperCase() === currency)
    const own = group.code ? sku.get(group.code) : undefined
    const filled = [
      ...ads.map((row) => ({ cost: adsUnit(row), at: row.updatedAt || 0 })),
      ...group.creator.map((row) => ({ cost: positive(row.unitCost), at: row.updatedAt || 0 })),
      ...(positive(own?.cost) ? [{ cost: positive(own!.cost), at: own!.costUpdatedAt || own!.updatedAt || 0 }] : []),
    ]
    if (!filled.length) continue
    const { cost, at } = filled.reduce((best, item) => (item.at > best.at ? item : best))
    const differs = (value: unknown) => Math.abs(positive(value) - cost) > 1e-6
    // 时间写成最后改的那次：以后谁再改，还是谁新听谁
    for (const row of ads) if (differs(adsUnit(row))) writes.push({ place: 'ads', before: adsUnit(row), row: withAdsUnit(row, cost, at) })
    for (const row of group.creator) if (differs(row.unitCost)) writes.push({ place: 'creator', before: positive(row.unitCost), row: { ...row, unitCost: cost, updatedAt: at } })
    if (group.code && differs(own?.cost)) writes.push({ place: 'sku', before: positive(own?.cost), row: { ...(own || { code: group.code, updatedAt: at }), cost, costUpdatedAt: at } })
  }
  return writes
}

async function readInput(): Promise<CostSyncInput | null> {
  const [{ openReadonly, readCostIdentity }, { regionCurrency }] = await Promise.all([import('./costBase'), import('../../../shared/displayCurrency')])
  const shop = openReadonly('seller-inventory.sqlite')
  if (!shop) return null
  const gmv = openReadonly('tiktok-gmv-max.sqlite')
  const hub = openReadonly('tiktok-creator-hub.sqlite')
  // 没用过那个功能就没有那张表
  const payloads = <T>(db: ReturnType<typeof openReadonly>, sql: string): T[] => { try { return (db?.prepare(sql).all() as Array<{ payload: string }> | undefined || []).map((row) => JSON.parse(row.payload) as T) } catch { return [] } }
  try {
    const identity = readCostIdentity(shop)
    const rows = shop.prepare("SELECT shop_key AS shopKey, sku_id AS skuId, json_extract(payload, '$.productId') AS productId, json_extract(payload, '$.sellerSku') AS sellerSku FROM si_platform_skus").all() as Array<{ shopKey: string; skuId: string; productId: string; sellerSku: string }>
    return {
      specs: rows.map((row) => ({ shopKey: row.shopKey, productId: String(row.productId || ''), code: identity.codeOf({ ...row, productId: String(row.productId || ''), sellerSku: String(row.sellerSku || '') }) })),
      currencyOf: new Map(payloads<{ id: string; region?: string }>(hub, 'SELECT payload FROM ch_shops').map((record) => [record.id, regionCurrency(record.region)])),
      creator: payloads(hub, 'SELECT payload FROM ch_product_costs'),
      ads: payloads(gmv, "SELECT payload FROM gmv_product_costs WHERE CAST(json_extract(payload, '$.purchaseCost') AS REAL) > 0 OR json_array_length(payload, '$.variants') > 0"),
      sku: payloads(shop, 'SELECT payload FROM si_sku_settings'),
    }
  } finally {
    for (const db of [shop, gmv, hub]) db?.close()
  }
}

async function run(only?: Parameters<typeof planCostSync>[1]) {
  const input = await readInput()
  if (!input) return []
  const writes = planCostSync(input, only)
  if (!writes.length) return writes
  const [{ creatorHubRepo }, { sellerInventoryRepo }] = await Promise.all([import('../tiktok-creator-hub/repo'), import('../seller-inventory/repo')])
  for (const write of writes) {
    if (write.place === 'creator') creatorHubRepo.saveCost(write.row)
    else if (write.place === 'sku') sellerInventoryRepo.saveSkuSettings(write.row)
  }
  const ads = writes.flatMap((write) => (write.place === 'ads' ? [{ id: write.row.id, purchaseCost: String(write.row.purchaseCost), variants: write.row.variants, updatedAt: write.row.updatedAt }] : []))
  if (ads.length) await (await import('../tiktok-gmv-max/workerClient')).gmvMaxWorkerClient.call('syncPurchaseCosts', [ads])
  return writes
}

let queue: Promise<unknown> = Promise.resolve()
/** 排着队做：连着改两处时，后一次要看到前一次写完的数 */
export function syncCosts(only?: Parameters<typeof planCostSync>[1]): Promise<CostWrite[]> {
  const next = queue.then(() => run(only))
  queue = next.catch(() => undefined)
  return next
}

/** 哪里改了进价就调一下；不拖住保存，失败只记日志（算钱时本来就听最后改的那份） */
export function costEdited(only: { productIds?: string[]; codes?: string[] }) {
  void syncCosts({ productIds: new Set(only.productIds || []), codes: new Set(only.codes || []) })
    .catch((error) => console.warn('[cost-sync] 进价没同步到别处', error instanceof Error ? error.message : error))
}

/** 升级后做一次：把以前几处填得不一样的统一成最后改的那份；改之前的数存一份在 cost-sync-before.json */
export async function alignOldCosts() {
  const [{ existsSync, writeFileSync }, { join }, { getAppPaths }] = await Promise.all([import('node:fs'), import('node:path'), import('../../lib/paths')])
  const file = join(getAppPaths().dbDir, 'cost-sync-before.json')
  if (existsSync(file)) return []
  const input = await readInput()
  if (!input) return []
  const plan = planCostSync(input)
  writeFileSync(file, JSON.stringify({ at: Date.now(), changed: plan.map((write) => ({ place: write.place, key: write.place === 'sku' ? write.row.code : write.row.productId, before: write.before, after: write.place === 'creator' ? write.row.unitCost : write.place === 'ads' ? Number(write.row.purchaseCost) : write.row.cost })) }, null, 2))
  const done = await syncCosts()
  if (done.length) console.info(`[cost-sync] 统一了 ${done.length} 处进价`)
  return done
}
