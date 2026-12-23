import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { idRestorer, looksRounded, looseId } from '../../../shared/bigId'
import { sellerInventoryDatabase } from '../seller-inventory/repo'
import {
  CREATOR_HUB_DEFAULT_SETTINGS,
  type CreatorHubContact,
  type CreatorHubCreatorPerf,
  type CreatorHubCreatorProfile,
  type CreatorHubMessageTemplate,
  type CreatorHubOrder,
  type CreatorHubPoolCreator,
  type CreatorHubProductCost,
  type CreatorHubVideo,
  type CreatorHubSample,
  type CreatorHubSettings,
  type CreatorHubShop,
  type CreatorHubSyncJob,
} from '../../../shared/creatorHub'
import type { CreatorHubList } from '../../../shared/creatorHubFind'

type Statement = { run(...params: unknown[]): unknown; get(...params: unknown[]): unknown; all(...params: unknown[]): unknown[] }
type Database = { exec(sql: string): unknown; prepare(sql: string): Statement; close?: () => unknown }
type DatabaseCtor = new (path: string) => Database

/** Stored shop row: the public shape plus the encrypted cookie blob (never sent to the renderer). */
export type StoredShop = CreatorHubShop & { cookieEncrypted?: string }

const schema = `
CREATE TABLE IF NOT EXISTS ch_shops (id TEXT PRIMARY KEY, shop_id TEXT, updated_at INTEGER NOT NULL, cookie_encrypted TEXT, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ch_samples (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, product_id TEXT NOT NULL, status INTEGER NOT NULL, created_at INTEGER NOT NULL, synced_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ch_product_costs (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, product_id TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ch_sync_jobs (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, status TEXT NOT NULL, started_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ch_videos (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, posted_at INTEGER NOT NULL, synced_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ch_creator_perf (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, synced_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ch_orders (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, created_at INTEGER NOT NULL, synced_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ch_creator_profiles (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ch_pool (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, last_seen_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ch_pool_shop ON ch_pool(shop_id, last_seen_at DESC);
CREATE TABLE IF NOT EXISTS ch_contacts (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ch_contacts_shop ON ch_contacts(shop_id, creator_id);
CREATE TABLE IF NOT EXISTS ch_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ch_lists (id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ch_schema_migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ch_shops_shop_id ON ch_shops(shop_id) WHERE shop_id IS NOT NULL AND shop_id <> '';
CREATE INDEX IF NOT EXISTS idx_ch_samples_shop_created ON ch_samples(shop_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ch_samples_shop_creator ON ch_samples(shop_id, creator_id);
CREATE INDEX IF NOT EXISTS idx_ch_costs_shop_product ON ch_product_costs(shop_id, product_id);
CREATE INDEX IF NOT EXISTS idx_ch_videos_shop_posted ON ch_videos(shop_id, posted_at DESC);
CREATE INDEX IF NOT EXISTS idx_ch_creator_perf_shop ON ch_creator_perf(shop_id, creator_id);
CREATE INDEX IF NOT EXISTS idx_ch_orders_shop_created ON ch_orders(shop_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ch_profiles_shop ON ch_creator_profiles(shop_id, creator_id);
CREATE INDEX IF NOT EXISTS idx_ch_sync_jobs_shop ON ch_sync_jobs(shop_id, started_at DESC);
`

let database: Database | null = null

function db() {
  if (database) return database
  const dbDir = getAppPaths().dbDir
  if (!existsSync(dbDir)) mkdirSync(dbDir, { recursive: true })
  let DatabaseSync: DatabaseCtor
  try {
    DatabaseSync = (require('node:sqlite') as { DatabaseSync: DatabaseCtor }).DatabaseSync
  } catch {
    DatabaseSync = require('better-sqlite3') as DatabaseCtor
  }
  database = new DatabaseSync(join(dbDir, 'tiktok-creator-hub.sqlite'))
  database.exec('PRAGMA journal_mode = WAL;')
  database.exec('PRAGMA synchronous = NORMAL;')
  // 每个连接默认能占 16MB 缓存，好几个库加起来不少
  database.exec('PRAGMA cache_size = -4000;')
  database.exec(schema)
  return database
}

function parse<T>(row: unknown): T {
  return JSON.parse(String((row as { payload: string }).payload)) as T
}

function transaction(run: () => void) {
  const handle = db()
  handle.exec('BEGIN')
  try {
    run()
    handle.exec('COMMIT')
  } catch (error) {
    handle.exec('ROLLBACK')
    throw error
  }
}

// 旧的达人订单，编号末几位是四舍五入过的：读出来时用本机别处存的真编号还原，库里的旧行不动。
const RESTORE_MS = 10 * 60_000
let restorers: { at: number; creator: (id: string) => string; product: (id: string) => string; sku: (id: string) => string; order: (id: string) => string } | null = null

function idColumn(handle: Pick<Database, 'prepare'>, sql: string): string[] {
  try {
    return (handle.prepare(sql).all() as Array<{ v: unknown }>).filter((row) => row.v).map((row) => String(row.v))
  } catch (error) {
    console.warn('[creator-hub] 读不到对照用的编号', error instanceof Error ? error.message : error)
    return []
  }
}

const restorersFresh = () => Boolean(restorers && Date.now() - restorers.at < RESTORE_MS)
/** 一次建完（同步读订单时用） */
function orderRestorers() {
  if (!restorersFresh()) for (const _step of buildRestorers()) { /* 一步步建完 */ }
  return restorers!
}
const pause = () => new Promise<void>((resolve) => setImmediate(resolve))
/** 提前建好，每查一张表让出一下 */
async function warmRestorers() {
  if (restorersFresh()) return
  for (const _step of buildRestorers()) await pause()
}
/** 建到一半又同步了订单：这份作废，用到时重建 */
let orderVersion = 0
function* buildRestorers(): Generator<void> {
  const version = orderVersion
  const hub = db()
  let seller: Pick<Database, 'prepare'> | null = null
  try { seller = sellerInventoryDatabase() as unknown as Database } catch { /* 店铺库打不开就少一份对照 */ }
  const fromSeller = (sql: string) => (seller ? idColumn(seller, sql) : [])
  const creators: string[] = []
  for (const table of ['ch_samples', 'ch_creator_perf', 'ch_videos', 'ch_pool', 'ch_creator_profiles', 'ch_contacts']) { creators.push(...idColumn(hub, `SELECT DISTINCT creator_id AS v FROM ${table}`)); yield }
  // 新同步的订单里编号是真的；旧行里取整过的不能拿来当对照
  creators.push(...idColumn(hub, 'SELECT DISTINCT creator_id AS v FROM ch_orders').filter((id) => !looksRounded(id)))
  yield
  const products = [...idColumn(hub, 'SELECT DISTINCT product_id AS v FROM ch_samples'), ...idColumn(hub, 'SELECT DISTINCT product_id AS v FROM ch_product_costs')]
  yield
  products.push(...idColumn(hub, "SELECT DISTINCT j.value AS v FROM ch_videos, json_each(ch_videos.payload, '$.productIds') j"))
  yield
  products.push(...fromSeller("SELECT DISTINCT json_extract(payload, '$.productId') AS v FROM si_platform_skus"))
  yield
  const skus = idColumn(hub, "SELECT DISTINCT json_extract(payload, '$.skuId') AS v FROM ch_samples")
  yield
  skus.push(...fromSeller('SELECT DISTINCT sku_id AS v FROM si_platform_skus'))
  yield
  for (const id of fromSeller('SELECT DISTINCT sku_id AS v FROM si_order_lines')) skus.push(id)
  yield
  const orders = fromSeller('SELECT DISTINCT order_id AS v FROM si_order_lines')
  yield
  const built = { at: Date.now(), creator: idRestorer(creators), product: idRestorer(products), sku: idRestorer(skus), order: idRestorer(orders) }
  if (version === orderVersion) restorers = built
}

function restoreOrder(order: CreatorHubOrder): CreatorHubOrder {
  if (order.exactIds) return order
  const real = orderRestorers()
  return { ...order, orderId: real.order(order.orderId), skuId: real.sku(order.skuId), productId: order.productId && real.product(order.productId), creatorId: real.creator(order.creatorId) }
}

/** 先拿一遍行号定好顺序，再每次读 400 行、中间让出；读的时候被删掉的行跳过 */
async function readSlices<Row, Out>(table: 'ch_orders' | 'ch_pool', rows: unknown[], map: (row: Row) => Out): Promise<Out[]> {
  const ids = rows.map((row) => Number((row as { r: number }).r))
  const out: Out[] = []
  for (let at = 0; at < ids.length; at += 400) {
    if (at) await new Promise<void>((resolve) => setImmediate(resolve))
    const part = ids.slice(at, at + 400)
    const found = new Map((db().prepare(`SELECT rowid AS r, payload FROM ${table} WHERE rowid IN (SELECT value FROM json_each(?))`).all(JSON.stringify(part)) as Array<{ r: number }>).map((row) => [Number(row.r), row]))
    for (const id of part) { const row = found.get(id); if (row) out.push(map(parse<Row>(row))) }
  }
  return out
}

export const creatorHubRepo = {
  // ===== Shops =====
  listShops(): StoredShop[] {
    return db().prepare('SELECT payload, cookie_encrypted FROM ch_shops ORDER BY updated_at DESC').all().map((row: any) => ({ ...parse<CreatorHubShop>(row), cookieEncrypted: row.cookie_encrypted || undefined }))
  },
  getShop(id: string): StoredShop | undefined {
    const row = db().prepare('SELECT payload, cookie_encrypted FROM ch_shops WHERE id = ?').get(id) as any
    return row ? { ...parse<CreatorHubShop>(row), cookieEncrypted: row.cookie_encrypted || undefined } : undefined
  },
  findShopByShopId(shopId: string): StoredShop | undefined {
    const row = db().prepare('SELECT payload, cookie_encrypted FROM ch_shops WHERE shop_id = ?').get(shopId) as any
    return row ? { ...parse<CreatorHubShop>(row), cookieEncrypted: row.cookie_encrypted || undefined } : undefined
  },
  saveShop(shop: StoredShop) {
    const { cookieEncrypted, ...payload } = shop
    db().prepare(`INSERT INTO ch_shops (id, shop_id, updated_at, cookie_encrypted, payload) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET shop_id = excluded.shop_id, updated_at = excluded.updated_at, cookie_encrypted = excluded.cookie_encrypted, payload = excluded.payload`)
      .run(shop.id, shop.shopId || null, shop.updatedAt, cookieEncrypted || null, JSON.stringify(payload))
    return shop
  },
  removeShop(id: string) {
    transaction(() => {
      db().prepare('DELETE FROM ch_samples WHERE shop_id = ?').run(id)
      db().prepare('DELETE FROM ch_product_costs WHERE shop_id = ?').run(id)
      db().prepare('DELETE FROM ch_sync_jobs WHERE shop_id = ?').run(id)
      db().prepare('DELETE FROM ch_videos WHERE shop_id = ?').run(id)
      db().prepare('DELETE FROM ch_creator_perf WHERE shop_id = ?').run(id)
      db().prepare('DELETE FROM ch_orders WHERE shop_id = ?').run(id)
      db().prepare('DELETE FROM ch_creator_profiles WHERE shop_id = ?').run(id)
      db().prepare('DELETE FROM ch_pool WHERE shop_id = ?').run(id)
      db().prepare('DELETE FROM ch_contacts WHERE shop_id = ?').run(id)
      db().prepare('DELETE FROM ch_shops WHERE id = ?').run(id)
    })
  },

  // ===== Samples =====
  listSamples(shopId?: string): CreatorHubSample[] {
    const rows = shopId
      ? db().prepare('SELECT payload FROM ch_samples WHERE shop_id = ? ORDER BY created_at DESC').all(shopId)
      : db().prepare('SELECT payload FROM ch_samples ORDER BY created_at DESC').all()
    return rows.map((row) => parse<CreatorHubSample>(row))
  },
  /** Upserts synced rows, keeping local fields (cost override, note, first seen). */
  upsertSamples(rows: Array<Omit<CreatorHubSample, 'firstSeenAt' | 'costOverride' | 'note' | 'stageSince'> & { stageSince?: number }>) {
    const select = db().prepare('SELECT payload FROM ch_samples WHERE id = ?')
    const write = db().prepare(`INSERT INTO ch_samples (id, shop_id, creator_id, product_id, status, created_at, synced_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET creator_id = excluded.creator_id, product_id = excluded.product_id, status = excluded.status, created_at = excluded.created_at, synced_at = excluded.synced_at, payload = excluded.payload`)
    transaction(() => {
      for (const row of rows) {
        const existing = select.get(row.id)
        const previous = existing ? parse<CreatorHubSample>(existing) : undefined
        // 状态变了就记下变的时间（估到货时间用）；第一次见到的不知道什么时候进的这个状态
        const stageSince = row.stageSince ?? (!previous ? undefined : previous.status === row.status ? previous.stageSince : row.syncedAt)
        const next: CreatorHubSample = { ...row, stageSince, firstSeenAt: previous?.firstSeenAt || row.syncedAt, costOverride: previous?.costOverride, note: previous?.note }
        write.run(next.id, next.shopId, next.creatorId, next.productId, next.status, next.createdAt, next.syncedAt, JSON.stringify(next))
      }
    })
  },
  updateSampleLocal(id: string, patch: { costOverride?: number | null; note?: string | null }) {
    const row = db().prepare('SELECT payload FROM ch_samples WHERE id = ?').get(id)
    if (!row) throw new Error('CREATOR_HUB_SAMPLE_NOT_FOUND')
    const sample = parse<CreatorHubSample>(row)
    if ('costOverride' in patch) sample.costOverride = patch.costOverride == null ? undefined : Number(patch.costOverride)
    if ('note' in patch) sample.note = patch.note ? String(patch.note).slice(0, 500) : undefined
    db().prepare('UPDATE ch_samples SET payload = ? WHERE id = ?').run(JSON.stringify(sample), id)
    return sample
  },

  // ===== Product costs =====
  listCosts(shopId?: string): CreatorHubProductCost[] {
    const rows = shopId
      ? db().prepare('SELECT payload FROM ch_product_costs WHERE shop_id = ? ORDER BY updated_at DESC').all(shopId)
      : db().prepare('SELECT payload FROM ch_product_costs ORDER BY updated_at DESC').all()
    return rows.map((row) => parse<CreatorHubProductCost>(row))
  },
  saveCost(cost: CreatorHubProductCost) {
    db().prepare(`INSERT INTO ch_product_costs (id, shop_id, product_id, updated_at, payload) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, payload = excluded.payload`)
      .run(cost.id, cost.shopId, cost.productId, cost.updatedAt, JSON.stringify(cost))
    return cost
  },
  removeCost(id: string) {
    db().prepare('DELETE FROM ch_product_costs WHERE id = ?').run(id)
  },

  // ===== Analytics snapshots (window metrics: a full sync replaces the shop's rows) =====
  replaceVideos(shopId: string, rows: CreatorHubVideo[]) {
    transaction(() => {
      db().prepare('DELETE FROM ch_videos WHERE shop_id = ?').run(shopId)
      const write = db().prepare('INSERT OR REPLACE INTO ch_videos (id, shop_id, creator_id, posted_at, synced_at, payload) VALUES (?, ?, ?, ?, ?, ?)')
      for (const row of rows) write.run(row.id, shopId, row.creatorId, row.postedAt, row.syncedAt, JSON.stringify(row))
    })
  },
  listVideos(shopId?: string): CreatorHubVideo[] {
    const rows = shopId
      ? db().prepare('SELECT payload FROM ch_videos WHERE shop_id = ? ORDER BY posted_at DESC').all(shopId)
      : db().prepare('SELECT payload FROM ch_videos ORDER BY posted_at DESC').all()
    return rows.map((row) => parse<CreatorHubVideo>(row))
  },
  replaceCreatorPerf(shopId: string, rows: CreatorHubCreatorPerf[]) {
    transaction(() => {
      db().prepare('DELETE FROM ch_creator_perf WHERE shop_id = ?').run(shopId)
      const write = db().prepare('INSERT OR REPLACE INTO ch_creator_perf (id, shop_id, creator_id, synced_at, payload) VALUES (?, ?, ?, ?, ?)')
      for (const row of rows) write.run(row.id, shopId, row.creatorId, row.syncedAt, JSON.stringify(row))
    })
  },
  listCreatorPerf(shopId?: string): CreatorHubCreatorPerf[] {
    const rows = shopId
      ? db().prepare('SELECT payload FROM ch_creator_perf WHERE shop_id = ?').all(shopId)
      : db().prepare('SELECT payload FROM ch_creator_perf').all()
    return rows.map((row) => parse<CreatorHubCreatorPerf>(row))
  },

  // ===== Orders (history is kept; re-synced rows are updated) =====
  upsertOrders(rows: CreatorHubOrder[]) {
    const write = db().prepare(`INSERT INTO ch_orders (id, shop_id, creator_id, created_at, synced_at, payload) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET creator_id = excluded.creator_id, created_at = excluded.created_at, synced_at = excluded.synced_at, payload = excluded.payload`)
    // 同一单以前按取整后的编号存过：换成新的这行，不留两份（下单时间也要一样才算同一单）
    const dropOld = db().prepare("DELETE FROM ch_orders WHERE id = ? AND created_at = ? AND json_extract(payload, '$.exactIds') IS NULL")
    transaction(() => {
      for (const row of rows) {
        const oldId = `${row.shopId}:${looseId(row.orderId)}:${looseId(row.skuId)}`
        if (row.exactIds && oldId !== row.id) dropOld.run(oldId, row.createdAt)
        write.run(row.id, row.shopId, row.creatorId, row.createdAt, row.syncedAt, JSON.stringify(row))
      }
    })
    restorers = null
    orderVersion += 1
  },
  /** 只要每单从哪个渠道来：不还原编号，拿去对的时候两边都用 looseId */
  orderChannels(shopId: string, since: number, until: number): Array<{ orderId: string; skuId: string; contentType: string }> {
    return db().prepare("SELECT json_extract(payload, '$.orderId') AS orderId, json_extract(payload, '$.skuId') AS skuId, json_extract(payload, '$.contentType') AS contentType FROM ch_orders WHERE shop_id = ? AND created_at >= ? AND created_at < ?").all(shopId, since, until) as Array<{ orderId: string; skuId: string; contentType: string }>
  },
  /** until：一次读一段，几万单别一口气解析完卡住界面 */
  listOrders(shopId?: string, since = 0, until = Number.MAX_SAFE_INTEGER): CreatorHubOrder[] {
    const rows = shopId
      ? db().prepare('SELECT payload FROM ch_orders WHERE shop_id = ? AND created_at >= ? AND created_at < ? ORDER BY created_at DESC').all(shopId, since, until)
      : db().prepare('SELECT payload FROM ch_orders WHERE created_at >= ? AND created_at < ? ORDER BY created_at DESC').all(since, until)
    return rows.map((row) => restoreOrder(parse<CreatorHubOrder>(row)))
  },
  /** 和 listOrders 一样，只是一小段一小段读，中间让出，几万单也不卡界面 */
  async readOrders(shopId?: string, since = 0): Promise<CreatorHubOrder[]> {
    await warmRestorers()
    const rows = shopId
      ? db().prepare('SELECT rowid AS r FROM ch_orders WHERE shop_id = ? AND created_at >= ? ORDER BY created_at DESC').all(shopId, since)
      : db().prepare('SELECT rowid AS r FROM ch_orders WHERE created_at >= ? ORDER BY created_at DESC').all(since)
    return readSlices<CreatorHubOrder, CreatorHubOrder>('ch_orders', rows, restoreOrder)
  },
  /** 每位达人在这个店第一次出单的时间。旧行里取整过的编号照 restoreOrder 还原，两种写法算同一个人 */
  async firstOrderAt(shopId: string): Promise<Map<string, number>> {
    await warmRestorers()
    const out = new Map<string, number>()
    for (const row of db().prepare('SELECT creator_id AS c, MIN(created_at) AS t FROM ch_orders WHERE shop_id = ? GROUP BY creator_id').all(shopId) as Array<{ c: string; t: number }>) {
      const id = looksRounded(row.c) ? orderRestorers().creator(row.c) : row.c
      out.set(id, Math.min(out.get(id) ?? Infinity, Number(row.t)))
    }
    return out
  },

  // ===== Creator CRM profiles (local only) =====
  listProfiles(shopId?: string): CreatorHubCreatorProfile[] {
    const rows = shopId
      ? db().prepare('SELECT payload FROM ch_creator_profiles WHERE shop_id = ?').all(shopId)
      : db().prepare('SELECT payload FROM ch_creator_profiles').all()
    return rows.map((row) => parse<CreatorHubCreatorProfile>(row))
  },
  saveProfile(profile: CreatorHubCreatorProfile) {
    db().prepare(`INSERT INTO ch_creator_profiles (id, shop_id, creator_id, updated_at, payload) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, payload = excluded.payload`)
      .run(profile.id, profile.shopId, profile.creatorId, profile.updatedAt, JSON.stringify(profile))
    return profile
  },

  // ===== Creator pool (marketplace search results; local star / sources are kept across searches) =====
  listPool(shopId?: string): CreatorHubPoolCreator[] {
    const rows = shopId
      ? db().prepare('SELECT payload FROM ch_pool WHERE shop_id = ? ORDER BY last_seen_at DESC').all(shopId)
      : db().prepare('SELECT payload FROM ch_pool ORDER BY last_seen_at DESC').all()
    return rows.map((row) => parse<CreatorHubPoolCreator>(row))
  },
  /** 和 listPool 一样，分段读 */
  async readPool(shopId?: string): Promise<CreatorHubPoolCreator[]> {
    const rows = shopId
      ? db().prepare('SELECT rowid AS r FROM ch_pool WHERE shop_id = ? ORDER BY last_seen_at DESC').all(shopId)
      : db().prepare('SELECT rowid AS r FROM ch_pool ORDER BY last_seen_at DESC').all()
    return readSlices<CreatorHubPoolCreator, CreatorHubPoolCreator>('ch_pool', rows, (row) => row)
  },
  getPoolCreator(id: string): CreatorHubPoolCreator | undefined {
    const row = db().prepare('SELECT payload FROM ch_pool WHERE id = ?').get(id)
    return row ? parse<CreatorHubPoolCreator>(row) : undefined
  },
  upsertPool(rows: CreatorHubPoolCreator[], source: string) {
    const select = db().prepare('SELECT payload FROM ch_pool WHERE id = ?')
    const write = db().prepare(`INSERT INTO ch_pool (id, shop_id, creator_id, last_seen_at, payload) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET last_seen_at = excluded.last_seen_at, payload = excluded.payload`)
    let added = 0
    let updated = 0
    transaction(() => {
      for (const row of rows) {
        const existing = select.get(row.id)
        const previous = existing ? parse<CreatorHubPoolCreator>(existing) : undefined
        if (previous) updated += 1
        else added += 1
        const sources = [source, ...(previous?.sources || []).filter((item) => item !== source)].slice(0, 8)
        const next: CreatorHubPoolCreator = { ...row, starred: previous?.starred || false, sources, lists: previous?.lists?.length ? previous.lists : row.lists, firstSeenAt: previous?.firstSeenAt || row.firstSeenAt }
        write.run(next.id, next.shopId, next.creatorId, next.lastSeenAt, JSON.stringify(next))
      }
    })
    return { added, updated }
  },
  setPoolStar(ids: string[], starred: boolean) {
    const select = db().prepare('SELECT payload FROM ch_pool WHERE id = ?')
    const write = db().prepare('UPDATE ch_pool SET payload = ? WHERE id = ?')
    transaction(() => {
      for (const id of ids) {
        const row = select.get(id)
        if (!row) continue
        write.run(JSON.stringify({ ...parse<CreatorHubPoolCreator>(row), starred }), id)
      }
    })
  },
  removePool(ids: string[]) {
    const remove = db().prepare('DELETE FROM ch_pool WHERE id = ?')
    transaction(() => { for (const id of ids) remove.run(id) })
  },

  // ===== 达人库名单（名单本身全局；谁在名单里记在达人池每一行的 lists 上） =====
  listLists(): CreatorHubList[] {
    return db().prepare('SELECT payload FROM ch_lists ORDER BY updated_at DESC').all().map((row) => parse<CreatorHubList>(row))
  },
  saveList(list: CreatorHubList) {
    db().prepare(`INSERT INTO ch_lists (id, updated_at, payload) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, payload = excluded.payload`).run(list.id, list.updatedAt, JSON.stringify(list))
    return list
  },
  removeList(id: string) {
    db().prepare('DELETE FROM ch_lists WHERE id = ?').run(id)
    const rows = db().prepare("SELECT id, payload FROM ch_pool WHERE payload LIKE ?").all(`%${id}%`) as Array<{ id: string; payload: string }>
    const write = db().prepare('UPDATE ch_pool SET payload = ? WHERE id = ?')
    transaction(() => {
      for (const row of rows) {
        const creator = parse<CreatorHubPoolCreator>(row)
        if (!creator.lists?.includes(id)) continue
        write.run(JSON.stringify({ ...creator, lists: creator.lists.filter((item) => item !== id) }), row.id)
      }
    })
  },
  /** 把达人放进 / 移出名单（只动达人池里已有的人） */
  setListMembers(ids: string[], listId: string, member: boolean) {
    const select = db().prepare('SELECT payload FROM ch_pool WHERE id = ?')
    const write = db().prepare('UPDATE ch_pool SET payload = ? WHERE id = ?')
    let changed = 0
    transaction(() => {
      for (const id of ids) {
        const row = select.get(id)
        if (!row) continue
        const creator = parse<CreatorHubPoolCreator>(row)
        const lists = new Set(creator.lists || [])
        if (member === lists.has(listId)) continue
        if (member) lists.add(listId)
        else lists.delete(listId)
        write.run(JSON.stringify({ ...creator, lists: [...lists] }), id)
        changed += 1
      }
    })
    return changed
  },

  // ===== Creator contacts (local only) =====
  listContacts(shopId?: string): CreatorHubContact[] {
    const rows = shopId
      ? db().prepare('SELECT payload FROM ch_contacts WHERE shop_id = ?').all(shopId)
      : db().prepare('SELECT payload FROM ch_contacts').all()
    return rows.map((row) => parse<CreatorHubContact>(row))
  },
  getContact(id: string): CreatorHubContact | undefined {
    const row = db().prepare('SELECT payload FROM ch_contacts WHERE id = ?').get(id)
    return row ? parse<CreatorHubContact>(row) : undefined
  },
  saveContact(contact: CreatorHubContact) {
    db().prepare(`INSERT INTO ch_contacts (id, shop_id, creator_id, updated_at, payload) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, payload = excluded.payload`)
      .run(contact.id, contact.shopId, contact.creatorId, contact.updatedAt, JSON.stringify(contact))
    return contact
  },

  // ===== Message templates =====
  getTemplates(): CreatorHubMessageTemplate[] | undefined {
    const row = db().prepare("SELECT value FROM ch_settings WHERE key = 'messageTemplates'").get() as { value: string } | undefined
    if (!row) return undefined
    try { return JSON.parse(row.value) } catch { return undefined }
  },
  saveTemplates(templates: CreatorHubMessageTemplate[]) {
    db().prepare("INSERT INTO ch_settings (key, value) VALUES ('messageTemplates', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(templates))
    return templates
  },

  // ===== Sync jobs =====
  saveSyncJob(job: CreatorHubSyncJob) {
    db().prepare(`INSERT INTO ch_sync_jobs (id, shop_id, status, started_at, payload) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, payload = excluded.payload`)
      .run(job.id, job.shopId, job.status, job.startedAt, JSON.stringify(job))
    return job
  },
  listSyncJobs(shopId: string, limit = 10): CreatorHubSyncJob[] {
    return db().prepare('SELECT payload FROM ch_sync_jobs WHERE shop_id = ? ORDER BY started_at DESC LIMIT ?').all(shopId, limit).map((row) => parse<CreatorHubSyncJob>(row))
  },
  /** Jobs left "running" by a crash or quit are marked failed on startup. */
  failInterruptedJobs() {
    const rows = db().prepare("SELECT payload FROM ch_sync_jobs WHERE status = 'running'").all().map((row) => parse<CreatorHubSyncJob>(row))
    for (const job of rows) this.saveSyncJob({ ...job, status: 'failed', finishedAt: Date.now(), error: 'CREATOR_HUB_SYNC_INTERRUPTED' })
  },

  // ===== 通用键值（第五期：升降级规则、名单快照、授权码） =====
  getKv<T>(key: string): T | undefined {
    const row = db().prepare('SELECT value FROM ch_settings WHERE key = ?').get(key) as { value: string } | undefined
    if (!row) return undefined
    try { return JSON.parse(row.value) as T } catch { return undefined }
  },
  setKv(key: string, value: unknown) {
    db().prepare('INSERT INTO ch_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value))
  },

  // ===== Settings =====
  getSettings(): CreatorHubSettings {
    const row = db().prepare("SELECT value FROM ch_settings WHERE key = 'settings'").get() as { value: string } | undefined
    if (!row) return { ...CREATOR_HUB_DEFAULT_SETTINGS }
    try { return { ...CREATOR_HUB_DEFAULT_SETTINGS, ...JSON.parse(row.value) } } catch { return { ...CREATOR_HUB_DEFAULT_SETTINGS } }
  },
  saveSettings(settings: CreatorHubSettings) {
    db().prepare("INSERT INTO ch_settings (key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(settings))
    return settings
  },
}

export function closeCreatorHubDb() {
  try { database?.close?.() } catch { /* ignore */ }
  database = null
  restorers = null
}
