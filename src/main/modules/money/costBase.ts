/**
 * 进价怎么算到一行订单上：款号认法、多件装、规格、头程，还有只读开库。
 * 投放的真实保本线和「每份进价」（unitCosts.ts）都从这里拿，两边互相不引用。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { linkSpecs, type ProductSpec } from '../../../shared/productSpecs'
import { normalizeCode } from '../../../shared/sellerInventory'
import type { GmvMaxProductCost, GmvMaxStoreCost } from '../tiktok-gmv-max/types'

export type OrderRow = { shopKey: string; orderId: string; skuId: string; productId: string; sellerSku: string; skuName: string; date: string; quantity: number; amount: number; status: number; affiliate?: boolean }

export const positive = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : 0 }

/** 「2 đôi」「3 cặp」「2 pairs」一份里有几件；整个规格名就是「combo 2」的也算，后面还带别的字的不猜；认不出就当 1 件 */
export function packSize(skuName: string) {
  const match = /^\s*combo\s*(\d{1,2})\s*$/iu.exec(String(skuName || '')) || /(?:^|\D)(\d{1,2})\s*(?:đôi|doi|cặp|cap|chiếc|chiec|cái|cai|sợi|bộ|pairs?|pcs|件|对|對|条)(?![\p{L}])/iu.exec(String(skuName || ''))
  const size = Number(match?.[1])
  return size >= 1 && size <= 20 ? size : 1
}

/** 一行订单是哪个款号、一个商品有哪些规格 */
export type CostIdentity = { codeOf(line: Pick<OrderRow, 'shopKey' | 'skuId' | 'productId' | 'sellerSku'>): string; specs: Map<string, ProductSpec[]> }

/** 款号依次看：手动对应 → 卖家款号 → 软件认出来的商品款号。最后一种只认单规格、没有争议的商品 */
export function readCostIdentity(db: Pick<Database, 'prepare'>): CostIdentity {
  const specs = new Map<string, ProductSpec[]>()
  for (const row of db.prepare("SELECT sku_id AS skuId, json_extract(payload, '$.productId') AS productId, json_extract(payload, '$.skuName') AS name, json_extract(payload, '$.sellerSku') AS sellerSku FROM si_platform_skus").all() as Array<{ skuId: string; productId: string; name: string; sellerSku: string }>) {
    const productId = String(row.productId || '')
    if (!productId) continue
    const list = specs.get(productId) || []
    list.push({ skuId: row.skuId, name: String(row.name || ''), sellerSku: String(row.sellerSku || '') })
    specs.set(productId, list)
  }
  const manual = new Map((db.prepare("SELECT sku_key AS key, code FROM si_mappings WHERE code <> ''").all() as Array<{ key: string; code: string }>).map((row) => [row.key, normalizeCode(row.code)]))
  // 店铺商品表是后来才有的，旧库里可能没有
  const hasProducts = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'si_products'").all().length > 0
  const known = new Map((hasProducts ? db.prepare("SELECT product_id AS productId, code FROM si_products WHERE platform = 'tiktok' AND code <> '' AND conflict = '' AND instr(codes, char(10)) = 0").all() as Array<{ productId: string; code: string }> : [])
    .filter((row) => specs.get(row.productId)?.length === 1).map((row) => [row.productId, normalizeCode(row.code)]))
  return { specs, codeOf: (line) => manual.get(`${line.shopKey}:${line.skuId}`) || normalizeCode(line.sellerSku) || known.get(line.productId) || '' }
}

/** 每份的进价 + 头程；没填过进价返回 null */
export function makeUnitCost(input: { productCosts: GmvMaxProductCost[]; storeCosts: GmvMaxStoreCost[]; codeCosts: Map<string, number>; storeOfShop: Map<string, string>; identity?: CostIdentity }) {
  // 同一商品可能有好几条（专给某个计划的旧条目不看）；取最近改的
  const byProduct = new Map<string, GmvMaxProductCost>()
  for (const item of input.productCosts) {
    if (item.campaignId) continue
    const current = byProduct.get(item.productId)
    if (!current || (positive(item.purchaseCost) ? 1 : 0) * 1e15 + item.updatedAt > (positive(current.purchaseCost) ? 1 : 0) * 1e15 + current.updatedAt) byProduct.set(item.productId, item)
  }
  const firstMile = new Map<string, number>()
  for (const item of input.storeCosts) if (positive(item.firstMileCost)) firstMile.set(item.storeId, positive(item.firstMileCost))
  const linked = new Map<string, NonNullable<GmvMaxProductCost['variants']>>()
  const linkedVariants = (product: GmvMaxProductCost) => {
    let variants = linked.get(product.productId)
    if (!variants) linked.set(product.productId, variants = linkSpecs(product.variants || [], input.identity?.specs.get(product.productId) || []))
    return variants
  }
  return (line: Pick<OrderRow, 'shopKey' | 'skuId' | 'productId' | 'sellerSku' | 'skuName'>): number | null => {
    const product = byProduct.get(line.productId)
    const variant = (product?.variants?.length ? linkedVariants(product) : undefined)?.find((item) => String(item.skuId || '') === line.skuId)
    const pack = packSize(line.skuName)
    const code = input.codeCosts.get(input.identity ? input.identity.codeOf(line) : normalizeCode(line.sellerSku)) || 0
    const goods = positive(variant?.purchaseCost) || (positive(product?.purchaseCost) || code) * pack
    if (!goods) return null
    const mile = positive(variant?.firstMileCost) || positive(product?.firstMileCost) || firstMile.get(input.storeOfShop.get(line.shopKey) || '') || Math.max(0, ...firstMile.values())
    return goods + mile * pack
  }
}

export type Database = { prepare(sql: string): { all(...params: unknown[]): unknown[] }; close(): unknown }

/** 只读打开另一个本地库；没有就返回 null */
export function openReadonly(name: string): Database | null {
  const path = join(getAppPaths().dbDir, name)
  if (!existsSync(path)) return null
  try {
    const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => Database }
    return new DatabaseSync(path, { readOnly: true })
  } catch {
    const BetterSqlite = require('better-sqlite3') as new (path: string, options?: { readonly?: boolean; fileMustExist?: boolean }) => Database
    return new BetterSqlite(path, { readonly: true, fileMustExist: true })
  }
}
