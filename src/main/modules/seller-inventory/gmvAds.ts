import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import type { GmvStoreOption } from '../../../shared/shopProfit'
import type { GmvMaxProductCost } from '../tiktok-gmv-max/types'

/**
 * Read-only view of the GMV Max database: which ad stores exist and what each product costs.
 * Opened separately and read-only, so it never interferes with the GMV Max module's own writes.
 */

type Statement = { all(...params: unknown[]): unknown[] }
type Database = { prepare(sql: string): Statement; close?: () => unknown }

let handle: Database | null = null
let handlePath = ''
/** When GMV Max is not set up, look for its database again at most once a minute. */
let missingCheckedAt = 0

function db(): Database | null {
  if (handle) return handle
  if (Date.now() - missingCheckedAt < 60_000) return null
  const path = join(getAppPaths().dbDir, 'tiktok-gmv-max.sqlite')
  if (!existsSync(path)) {
    missingCheckedAt = Date.now()
    return null
  }
  try {
    try {
      const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => Database }
      handle = new DatabaseSync(path, { readOnly: true })
    } catch {
      const BetterSqlite = require('better-sqlite3') as new (path: string, options?: { readonly?: boolean; fileMustExist?: boolean }) => Database
      handle = new BetterSqlite(path, { readonly: true, fileMustExist: true })
    }
    handlePath = path
    return handle
  } catch (error) {
    console.warn('[seller-inventory] GMV Max database unavailable', error instanceof Error ? error.message : error)
    return null
  }
}

export const gmvAds = {
  close() {
    handle?.close?.()
    handle = null
    handlePath = ''
    missingCheckedAt = 0
  },

  listStores(): GmvStoreOption[] {
    const database = db()
    if (!database) return []
    try {
      const rows = database.prepare('SELECT payload FROM gmv_bindings').all() as Array<{ payload: string }>
      const stores = new Map<string, GmvStoreOption>()
      for (const row of rows) {
        const binding = JSON.parse(String(row.payload)) as Record<string, unknown>
        const storeId = String(binding.storeId || '')
        if (!storeId || stores.has(storeId)) continue
        stores.set(storeId, {
          storeId,
          storeName: String(binding.storeName || storeId),
          advertiserId: String(binding.advertiserId || ''),
          advertiserName: String(binding.advertiserName || ''),
          currency: binding.currency ? String(binding.currency).toUpperCase() : undefined,
        })
      }
      return [...stores.values()]
    } catch {
      return []
    }
  },

  /** 投放里这个商品的成本条目（按店共用的那条，不是某个计划单独的） */
  productCost(storeId: string, productId: string): GmvMaxProductCost | undefined {
    const database = db()
    if (!database || !storeId || !productId) return undefined
    try {
      const rows = database.prepare('SELECT payload FROM gmv_product_costs WHERE store_id = ? AND product_id = ? ORDER BY updated_at DESC').all(storeId, productId) as Array<{ payload: string }>
      return rows.map((row) => JSON.parse(String(row.payload)) as GmvMaxProductCost).find((item) => !item.campaignId)
    } catch {
      return undefined
    }
  },
}
