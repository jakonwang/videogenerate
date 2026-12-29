import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { isMainThread } from 'node:worker_threads'
import { getAppPaths } from '../../lib/paths'
import { idRestorer, looksRounded, looseId } from '../../../shared/bigId'
import { isDeadOrder } from '../../../shared/creatorMoney'
import { sellerInventoryDatabase } from '../seller-inventory/repo'
import { openReadonly } from '../tiktok-gmv-max/settlementBreakEven'
import {
  CREATOR_HUB_DEFAULT_SETTINGS,
  type CreatorHubContact,
  type CreatorHubCreatorPerf,
  type CreatorHubCreatorProfile,
  type CreatorHubMessageTemplate,
  type CreatorHubOrder,
  type CreatorHubOrderCreator,
  type CreatorHubOrderTotals,
  type CreatorHubPoolCreator,
  type CreatorHubProductCost,
  type CreatorHubVideo,
  type CreatorHubSample,
  type CreatorHubSettings,
  type CreatorHubShop,
  type CreatorHubSyncJob,
} from '../../../shared/creatorHub'
import { linkVideosToSamples } from '../../../shared/creatorHubAnalytics'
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
CREATE TABLE IF NOT EXISTS ch_order_index (id TEXT NOT NULL UNIQUE, shop_id TEXT NOT NULL, created_at INTEGER NOT NULL, synced_at INTEGER NOT NULL, order_id TEXT NOT NULL, sku_id TEXT NOT NULL, product_id TEXT, creator_id TEXT NOT NULL, handle TEXT NOT NULL, handle_key TEXT NOT NULL, nickname TEXT NOT NULL, content TEXT NOT NULL, state TEXT NOT NULL, settled INTEGER NOT NULL, amount REAL NOT NULL, est REAL NOT NULL, actual REAL, ads REAL NOT NULL, loose INTEGER NOT NULL, search TEXT NOT NULL, dead INTEGER);
CREATE INDEX IF NOT EXISTS idx_ch_order_index_created ON ch_order_index(created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_ch_order_index_shop ON ch_order_index(shop_id, created_at DESC, id);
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
  // 别处正在写时等一下，别直接报「数据库被占用」
  database.exec('PRAGMA busy_timeout = 3000;')
  database.exec(schema)
  return database
}

function parse<T>(row: unknown): T {
  return JSON.parse(String((row as { payload: string }).payload)) as T
}

function transaction(run: () => void) {
  const handle = db()
  // 后台线程也会写这个库：一开始就拿写锁，免得读完再写时被插队报错
  handle.exec('BEGIN IMMEDIATE')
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
  let seller: (Pick<Database, 'prepare'> & { close?: () => unknown }) | null = null
  // 后台线程只读打开店铺库，用完就关；建表、升级表只由主线程做
  try { seller = isMainThread ? sellerInventoryDatabase() as unknown as Database : openReadonly('seller-inventory.sqlite') as unknown as Database } catch { /* 店铺库打不开就少一份对照 */ }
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
  if (!isMainThread) seller?.close?.()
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
async function readSlices<Row, Out>(table: 'ch_orders' | 'ch_pool', rows: unknown[], map: (row: Row, rowid: number) => Out): Promise<Out[]> {
  const ids = rows.map((row) => Number((row as { r: number }).r))
  const out: Out[] = []
  for (let at = 0; at < ids.length; at += 400) {
    if (at) await new Promise<void>((resolve) => setImmediate(resolve))
    const part = ids.slice(at, at + 400)
    const found = new Map((db().prepare(`SELECT rowid AS r, payload FROM ${table} WHERE rowid IN (SELECT value FROM json_each(?))`).all(JSON.stringify(part)) as Array<{ r: number }>).map((row) => [Number(row.r), row]))
    for (const id of part) { const row = found.get(id); if (row) out.push(map(parse<Row>(row), id)) }
  }
  return out
}

/* ---------------- 订单索引：把列表页要筛、要加的字段抽成列，几万单也不用把整份数据读出来解析。
   只是 ch_orders 的影子：缺了、旧了就按原数据补，删掉重建也没关系。
   在后台线程里建（hubWorker.ts）；每小批一个事务，中途关软件下次接着补。线程起不来就在这里分小段建。 */
export type OrderFilter = { shopId?: string; since?: number; q?: string; content?: string; state?: string }

let orderIndexVersion = -1
let orderIndexing: Promise<void> | null = null
let looseTriedAt = 0
/** 建到哪了；不在建是 null */
let indexProgress: { done: number; total: number } | null = null
let onIndexProgress: ((value: typeof indexProgress) => void) | null = null
const showProgress = (value: typeof indexProgress) => { indexProgress = value; onIndexProgress?.(value) }
const INDEX_BATCH = 150
const DEAD_BATCH = 500
/** 两批之间：主线程让一下界面；后台线程多歇一会儿，让主线程存东西时排得上 */
const rest = () => (isMainThread ? pause() : new Promise<void>((resolve) => setTimeout(resolve, 10)))
type IndexRunner = { build(): Promise<number>; retryLoose(): Promise<void> }
let indexRunner: IndexRunner | null = null
/** 主线程把建索引交给后台线程；返回建好的是哪个版本 */
export function setOrderIndexRunner(runner: IndexRunner) { indexRunner = runner }
export function onOrderIndexProgress(listener: typeof onIndexProgress) { onIndexProgress = listener }
/** 主线程收到后台线程报的进度 */
export function setOrderIndexProgress(value: typeof indexProgress) { indexProgress = value }

function writeOrderIndex(ids: string[]) {
  const read = db().prepare('SELECT payload FROM ch_orders WHERE id IN (SELECT value FROM json_each(?))')
  const write = db().prepare(`INSERT OR REPLACE INTO ch_order_index (id, shop_id, created_at, synced_at, order_id, sku_id, product_id, creator_id, handle, handle_key, nickname, content, state, settled, amount, est, actual, ads, loose, search, dead)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  // 编号对照先备好，别在拿着写锁的时候建
  orderRestorers()
  transaction(() => {
    // 在事务里读：刚被删掉的店、刚换掉的旧单不会又写回来
    for (const row of read.all(JSON.stringify(ids)).map((item) => restoreOrder(parse<CreatorHubOrder>(item)))) {
      const handle = String(row.creatorHandle ?? '')
      const loose = !row.exactIds && [row.orderId, row.skuId, row.productId, row.creatorId].some((id) => looksRounded(id))
      write.run(
        row.id, row.shopId, row.createdAt, row.syncedAt, String(row.orderId ?? ''), String(row.skuId ?? ''), row.productId ?? null, String(row.creatorId ?? ''), handle, handle.toLowerCase(), String(row.creatorNickname ?? ''),
        String(row.contentType ?? ''), row.refundQuantity > 0 || row.returnQuantity > 0 ? 'refunded' : row.settledAt ? 'settled' : 'unsettled', row.settledAt ? 1 : 0,
        Number(row.amount) || 0, Number(row.estCommission) || 0, row.actualCommission ?? null, Number(row.estAdsCommission) || 0, loose ? 1 : 0,
        `${row.orderId} ${row.creatorHandle} ${row.creatorNickname} ${row.productTitle || ''} ${row.productId || ''}`.toLowerCase(),
        isDeadOrder(row) ? 1 : 0,
      )
    }
  })
}

/** 5.0.292 以前的索引没有「取消」这一列：先加上。空着 = 还没算；旧版软件写进来的行也是空着，下次打开再补 */
function ensureDeadColumn() {
  const has = () => (db().prepare('PRAGMA table_info(ch_order_index)').all() as Array<{ name: string }>).some((column) => column.name === 'dead')
  if (has()) return
  try { db().exec('ALTER TABLE ch_order_index ADD COLUMN dead INTEGER') } catch (error) { if (!has()) throw error }
}

/** 只补「取消」这一列，不重建整行（几万单几秒就好） */
async function fillDead() {
  const rows = (db().prepare('SELECT id FROM ch_order_index WHERE dead IS NULL ORDER BY created_at DESC').all() as Array<{ id: string }>).map((row) => row.id)
  if (!rows.length) return
  const read = db().prepare("SELECT id, json_extract(payload, '$.settlementStatus') AS settlementStatus, json_extract(payload, '$.actualCommissionBase') AS actualCommissionBase FROM ch_orders WHERE id IN (SELECT value FROM json_each(?))")
  const write = db().prepare('UPDATE ch_order_index SET dead = ? WHERE id = ?')
  for (let at = 0; at < rows.length; at += DEAD_BATCH) {
    showProgress({ done: at, total: rows.length })
    if (at) await rest()
    transaction(() => {
      for (const row of read.all(JSON.stringify(rows.slice(at, at + DEAD_BATCH))) as Array<{ id: string; settlementStatus: number; actualCommissionBase?: number }>) write.run(isDeadOrder(row) ? 1 : 0, row.id)
    })
  }
}

async function buildOrderIndex() {
  try {
    ensureDeadColumn()
    while (orderIndexVersion !== orderVersion) {
      const version = orderVersion
      // 先查出来再小批删：一条语句扫完整张表会一直占着写锁
      const orphans = (db().prepare('SELECT id FROM ch_order_index i WHERE NOT EXISTS (SELECT 1 FROM ch_orders o WHERE o.id = i.id)').all() as Array<{ id: string }>).map((row) => row.id)
      const drop = db().prepare('DELETE FROM ch_order_index WHERE id IN (SELECT value FROM json_each(?)) AND NOT EXISTS (SELECT 1 FROM ch_orders o WHERE o.id = ch_order_index.id)')
      for (let at = 0; at < orphans.length; at += 500) { drop.run(JSON.stringify(orphans.slice(at, at + 500))); await rest() }
      // 缺的、旧的，新单先建
      const missing = (db().prepare('SELECT o.id AS id FROM ch_orders o LEFT JOIN ch_order_index i ON i.id = o.id WHERE i.id IS NULL OR i.synced_at <> o.synced_at ORDER BY o.created_at DESC').all() as Array<{ id: string }>).map((row) => row.id)
      if (missing.length) await warmRestorers()
      for (let at = 0; at < missing.length; at += INDEX_BATCH) {
        showProgress({ done: at, total: missing.length })
        if (at) await rest()
        writeOrderIndex(missing.slice(at, at + INDEX_BATCH))
      }
      await fillDead()
      orderIndexVersion = version
    }
  } finally { if (indexProgress) showProgress(null) }
}

/** 编号末几位还没还原出来的旧单：对照编号更新后再试一次（10 分钟最多一次，不耽误这次查询） */
async function retryLooseOrders() {
  const loose = db().prepare('SELECT id, order_id AS o, sku_id AS s, product_id AS p, creator_id AS c FROM ch_order_index WHERE loose = 1').all() as Array<{ id: string; o: string; s: string; p: string | null; c: string }>
  if (!loose.length) return
  await warmRestorers()
  const real = orderRestorers()
  const changed = loose.filter((row) => real.order(row.o) !== row.o || real.sku(row.s) !== row.s || (row.p && real.product(row.p) !== row.p) || real.creator(row.c) !== row.c).map((row) => row.id)
  for (let at = 0; at < changed.length; at += INDEX_BATCH) {
    await rest()
    writeOrderIndex(changed.slice(at, at + INDEX_BATCH))
  }
}

async function orderIndexReady() {
  // 后台建的时候又同步了新单：版本对不上，再补一轮
  while (orderIndexVersion !== orderVersion) {
    await (orderIndexing ||= (async () => {
      if (indexRunner) orderIndexVersion = await indexRunner.build()
      else await buildOrderIndex()
    })().finally(() => { orderIndexing = null; indexProgress = null }))
  }
  if (Date.now() - looseTriedAt < RESTORE_MS) return
  looseTriedAt = Date.now()
  void (indexRunner ? indexRunner.retryLoose() : retryLooseOrders()).catch((error) => console.warn('[creator-hub] 旧订单编号还原失败', error instanceof Error ? error.message : error))
}

/** 后台线程用：主线程又存过订单，这边记着的对照和索引都要重看 */
export function syncOrdersVersion(version: number) {
  if (version === orderVersion) return
  orderVersion = version
  restorers = null
}
/** 建索引的实际活（后台线程里、或线程起不来时在主线程跑） */
export const orderIndexJobs = {
  async build() { await buildOrderIndex(); return orderIndexVersion },
  retryLoose: retryLooseOrders,
}

/** 没取消的单 */
const ALIVE = 'COALESCE(dead, 0) = 0'
/** 按订单号数：一个订单买了几样有几行，只算一单 */
const countOrders = (when: string) => `COUNT(DISTINCT CASE WHEN ${when} THEN COALESCE(NULLIF(order_id, ''), id) END)`
const sumAlive = (column: string) => `COALESCE(SUM(CASE WHEN ${ALIVE} THEN ${column} END), 0)`

function orderWhere(filter: OrderFilter) {
  const where = ['created_at >= ?']
  const params: unknown[] = [filter.since || 0]
  if (filter.shopId) { where.push('shop_id = ?'); params.push(filter.shopId) }
  if (filter.content && filter.content !== 'all') { where.push('content = ?'); params.push(filter.content) }
  // 取消的单只归「已取消」，不再算进待结算、有退款
  if (filter.state === 'cancelled') where.push('dead = 1')
  else if (filter.state && filter.state !== 'all') { where.push(`state = ? AND ${ALIVE}`); params.push(filter.state) }
  const q = String(filter.q || '').trim().toLowerCase()
  if (q) { where.push('instr(search, ?) > 0'); params.push(q) }
  return { sql: where.join(' AND '), params }
}

type SoldPair = { shopId: string; creatorId: string; productId: string }
let soldCache: { key: string; rows: SoldPair[] } | null = null

/** 平台改样品状态会晚几天：到货等视频的，先和本机的视频记录对一遍，查到了就带上发视频的时间 */
function withPosted(samples: CreatorHubSample[], shopId?: string): CreatorHubSample[] {
  const waiting = new Set(samples.filter((sample) => sample.stage === 'awaiting_content').map((sample) => sample.creatorId))
  if (!waiting.size) return samples
  const videos = creatorHubRepo.videosBy([...waiting], shopId)
  if (!videos.length) return samples
  const times = new Map(videos.map((video) => [video.id, video.postedAt]))
  const posted = new Map<string, number>()
  for (const [videoId, sampleId] of linkVideosToSamples(videos, samples)) posted.set(sampleId, Math.min(posted.get(sampleId) ?? Infinity, times.get(videoId)!))
  for (const sample of samples) if (sample.stage === 'awaiting_content') sample.postedAt = posted.get(sample.id)
  return samples
}

export const creatorHubRepo = {
  /** 这个库变过没有：值一样就是没变，算好的结果可以接着用 */
  changeStamp(): string {
    const row = db().prepare('SELECT total_changes() AS own, (SELECT data_version FROM pragma_data_version()) AS other').get() as { own: number; other: number }
    return `${row.own}:${row.other}`
  },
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
      db().prepare('DELETE FROM ch_order_index WHERE shop_id = ?').run(id)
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
    return withPosted(rows.map((row) => parse<CreatorHubSample>(row)), shopId)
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
        const next: CreatorHubSample = { ...row, postedAt: undefined, stageSince, firstSeenAt: previous?.firstSeenAt || row.syncedAt, costOverride: previous?.costOverride, note: previous?.note }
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
  /** 这几位达人的视频（老数据里没有编号的也带上，按账号对） */
  videosBy(creatorIds: string[], shopId?: string): CreatorHubVideo[] {
    const sql = "SELECT payload FROM ch_videos WHERE (creator_id = '' OR creator_id IN (SELECT value FROM json_each(?)))"
    const ids = JSON.stringify(creatorIds)
    return (shopId ? db().prepare(`${sql} AND shop_id = ?`).all(ids, shopId) : db().prepare(sql).all(ids)).map((row) => parse<CreatorHubVideo>(row))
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
  /** 提前建好订单索引（打开达人管理后在后台做） */
  warmOrderIndex() { return orderIndexReady() },
  /** 正在建索引就给进度，没在建是 null */
  orderIndexProgress() { return orderIndexing ? indexProgress || { done: 0, total: 0 } : null },
  /** 订单列表一共几行（取消的也在列表里；一单几样就是几行），翻页用 */
  async orderRows(filter: OrderFilter): Promise<number> {
    await orderIndexReady()
    const { sql, params } = orderWhere(filter)
    return Number((db().prepare(`SELECT COUNT(*) AS n FROM ch_order_index WHERE ${sql}`).get(...params) as { n: number }).n)
  },
  /** 按店分开的合计（币种不同的店由界面换算后再加）。取消单不算进订单数、成交和佣金；整单都取消才算一个取消单。
      部分退款的单按原价算，没减掉退的部分（投入回报那边按 keptRatio 减） */
  async orderTotals(filter: OrderFilter): Promise<CreatorHubOrderTotals[]> {
    await orderIndexReady()
    const { sql, params } = orderWhere(filter)
    return db().prepare(`SELECT shop_id AS shopId, ${countOrders(ALIVE)} AS orders, ${countOrders('1')} - ${countOrders(ALIVE)} AS cancelled, ${sumAlive('amount')} AS amount, ${sumAlive('est')} AS estCommission, ${sumAlive('actual')} AS actualCommission, ${sumAlive('ads')} AS adsCommission,
      ${countOrders(`${ALIVE} AND state = 'refunded'`)} AS refunded, ${countOrders(`${ALIVE} AND settled = 1`)} AS settled FROM ch_order_index WHERE ${sql} GROUP BY shop_id ORDER BY shop_id`).all(...params).map((row) => ({ ...(row as CreatorHubOrderTotals) }))
  },
  async hasOrders(shopId: string | undefined, since: number): Promise<boolean> {
    await orderIndexReady()
    const { sql, params } = orderWhere({ shopId, since })
    return Boolean(db().prepare(`SELECT 1 AS n FROM ch_order_index WHERE ${sql} LIMIT 1`).get(...params))
  },
  /** 一页订单，新的在前；编号用索引里还原好的 */
  async orderPage(filter: OrderFilter, limit: number, offset: number): Promise<CreatorHubOrder[]> {
    await orderIndexReady()
    // 刚算完合计：先让一下界面再查这一页
    await pause()
    const { sql, params } = orderWhere(filter)
    const rows = db().prepare(`SELECT o.payload AS payload, p.order_id AS orderId, p.sku_id AS skuId, p.product_id AS productId, p.creator_id AS creatorId
      FROM (SELECT id, created_at, order_id, sku_id, product_id, creator_id FROM ch_order_index WHERE ${sql} ORDER BY created_at DESC, id LIMIT ? OFFSET ?) p JOIN ch_orders o ON o.id = p.id ORDER BY p.created_at DESC, p.id`).all(...params, limit, offset) as Array<{ payload: string; orderId: string; skuId: string; productId: string | null; creatorId: string }>
    return rows.map((row) => ({ ...parse<CreatorHubOrder>(row), orderId: row.orderId, skuId: row.skuId, productId: row.productId ?? undefined, creatorId: row.creatorId }))
  },
  /** 按达人合计，成交额高的在前；名字用最近一单上的。取消单不算，只有取消单的达人不列 */
  async orderCreators(filter: OrderFilter): Promise<CreatorHubOrderCreator[]> {
    await orderIndexReady()
    const { sql, params } = orderWhere(filter)
    return (db().prepare(`SELECT shop_id || ':' || CASE WHEN creator_id <> '' THEN creator_id ELSE handle END AS key, shop_id AS shopId, handle, nickname, MAX(created_at) AS lastAt, ${countOrders('1')} AS orders, SUM(amount) AS amount, SUM(COALESCE(actual, est)) AS commission,
      ${countOrders("state = 'refunded'")} AS refunded, ${countOrders("content = 'video'")} AS video, ${countOrders("content = 'live'")} AS live FROM ch_order_index WHERE ${sql} AND ${ALIVE} GROUP BY 1 ORDER BY amount DESC, lastAt DESC, key`).all(...params) as Array<CreatorHubOrderCreator & { lastAt: number }>).map(({ lastAt: _lastAt, ...row }) => row)
  },
  /** 一位达人在这个店的全部订单合计（编号或账号对得上都算；取消单不算） */
  async creatorOrderTotals(shopId: string, creatorIds: string[], handle: string) {
    await orderIndexReady()
    const row = db().prepare(`SELECT ${countOrders('1')} AS count, COALESCE(SUM(amount), 0) AS amount, COALESCE(SUM(COALESCE(actual, est)), 0) AS commission, ${countOrders("state = 'refunded'")} AS refunded, MAX(created_at) AS lastAt
      FROM ch_order_index WHERE shop_id = ? AND ${ALIVE} AND (creator_id IN (SELECT value FROM json_each(?)) OR (? <> '' AND handle_key = ?))`).get(shopId, JSON.stringify(creatorIds.filter(Boolean)), handle, handle) as { count: number; amount: number; commission: number; refunded: number; lastAt: number | null }
    return { count: row.count, amount: row.amount, commission: row.commission, refunded: row.refunded, lastAt: row.lastAt ?? undefined }
  },
  /** 这些达人带成了哪些商品（取消、退掉的单不算），寄样漏斗的「已出单」用 */
  async soldPairs(shopId: string | undefined, since: number, creatorIds: string[]): Promise<SoldPair[]> {
    await orderIndexReady()
    const key = `${orderVersion}|${shopId || ''}|${Math.floor(since / 3_600_000)}|${creatorIds.length}`
    if (soldCache?.key === key) return soldCache.rows
    const { sql, params } = orderWhere({ shopId, since })
    const rows = db().prepare(`SELECT DISTINCT shop_id AS shopId, creator_id AS creatorId, product_id AS productId FROM ch_order_index WHERE ${sql} AND ${ALIVE} AND product_id IS NOT NULL AND creator_id IN (SELECT value FROM json_each(?))`).all(...params, JSON.stringify([...new Set(creatorIds)])) as SoldPair[]
    soldCache = { key, rows }
    return rows
  },
  /** 这几款各有多少达人卖出过（取消的单不算） */
  async productSellers(shopId: string, since: number, productIds: string[]): Promise<Map<string, number>> {
    await orderIndexReady()
    return new Map((db().prepare(`SELECT product_id AS p, COUNT(DISTINCT CASE WHEN creator_id <> '' THEN creator_id ELSE handle_key END) AS n FROM ch_order_index WHERE shop_id = ? AND created_at >= ? AND ${ALIVE} AND product_id IN (SELECT value FROM json_each(?)) GROUP BY product_id`).all(shopId, since, JSON.stringify(productIds)) as Array<{ p: string; n: number }>).map((row) => [row.p, Number(row.n)]))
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
  /** 和 listOrders 一样，只是一小段一小段读，中间让出，几万单也不卡界面。旧编号直接用索引里还原好的，主线程不用自己建对照 */
  async readOrders(shopId?: string, since = 0): Promise<CreatorHubOrder[]> {
    if (isMainThread) await orderIndexReady()
    else await warmRestorers()
    const rows = shopId
      ? db().prepare('SELECT rowid AS r FROM ch_orders WHERE shop_id = ? AND created_at >= ? ORDER BY created_at DESC').all(shopId, since)
      : db().prepare('SELECT rowid AS r FROM ch_orders WHERE created_at >= ? ORDER BY created_at DESC').all(since)
    if (!isMainThread) return readSlices<CreatorHubOrder, CreatorHubOrder>('ch_orders', rows, restoreOrder)
    const ids = new Map((db().prepare('SELECT o.rowid AS r, i.order_id AS orderId, i.sku_id AS skuId, i.product_id AS productId, i.creator_id AS creatorId FROM ch_orders o JOIN ch_order_index i ON i.id = o.id WHERE i.created_at >= ? AND (? IS NULL OR i.shop_id = ?)').all(since, shopId ?? null, shopId ?? null) as Array<{ r: number; orderId: string; skuId: string; productId: string | null; creatorId: string }>).map(({ r, ...row }) => [Number(r), row]))
    return readSlices<CreatorHubOrder, CreatorHubOrder>('ch_orders', rows, (order, r) => {
      const real = order.exactIds ? undefined : ids.get(r)
      return real ? { ...order, orderId: real.orderId, skuId: real.skuId, productId: real.productId ?? order.productId, creatorId: real.creatorId } : restoreOrder(order)
    })
  },
  /** 每位达人在这个店第一次出单的时间。旧行里取整过的编号按索引里还原好的算，两种写法算同一个人 */
  async firstOrderAt(shopId: string): Promise<Map<string, number>> {
    await orderIndexReady()
    return new Map((db().prepare('SELECT creator_id AS c, MIN(created_at) AS t FROM ch_order_index WHERE shop_id = ? GROUP BY creator_id').all(shopId) as Array<{ c: string; t: number }>).map((row) => [row.c, Number(row.t)]))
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

  /** 一小批人一个事务：事务里现读现改，不会盖掉同时改的（后台线程和主线程都会写） */
  async updateProfiles(ids: string[], change: (id: string, current: CreatorHubCreatorProfile | undefined) => CreatorHubCreatorProfile | undefined) {
    for (let at = 0; at < ids.length; at += 100) {
      if (at) await rest()
      const part = ids.slice(at, at + 100)
      transaction(() => {
        const found = new Map(db().prepare('SELECT payload FROM ch_creator_profiles WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(part)).map((row) => parse<CreatorHubCreatorProfile>(row)).map((row) => [row.id, row]))
        for (const id of part) { const next = change(id, found.get(id)); if (next) this.saveProfile(next) }
      })
    }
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
  poolCount(shopId?: string): number {
    const row = shopId ? db().prepare('SELECT COUNT(*) AS n FROM ch_pool WHERE shop_id = ?').get(shopId) : db().prepare('SELECT COUNT(*) AS n FROM ch_pool').get()
    return Number((row as { n: number }).n)
  },
  /** 只读这几个人（id = `${shopId}:${creatorId}`） */
  poolByIds(ids: string[]): CreatorHubPoolCreator[] {
    return db().prepare('SELECT payload FROM ch_pool WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ids)).map((row) => parse<CreatorHubPoolCreator>(row))
  },
  /** 按账号找一位（没有编号时用） */
  poolByHandle(shopId: string, handle: string): CreatorHubPoolCreator | undefined {
    const row = db().prepare("SELECT payload FROM ch_pool WHERE shop_id = ? AND lower(json_extract(payload, '$.handle')) = ? ORDER BY last_seen_at DESC LIMIT 1").get(shopId, handle)
    return row ? parse<CreatorHubPoolCreator>(row) : undefined
  },
  /** 每个名单里有几个人 */
  listCounts(shopId?: string): Map<string, number> {
    const sql = (where: string) => `SELECT j.value AS id, COUNT(*) AS n FROM ch_pool, json_each(ch_pool.payload, '$.lists') j ${where} GROUP BY j.value`
    const rows = (shopId ? db().prepare(sql('WHERE ch_pool.shop_id = ?')).all(shopId) : db().prepare(sql('')).all()) as Array<{ id: string; n: number }>
    return new Map(rows.map((row) => [String(row.id), Number(row.n)]))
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

/** 订单存过新的就会变：拿来判断算好的账要不要重算 */
export const ordersVersion = () => orderVersion

export function closeCreatorHubDb() {
  try { database?.close?.() } catch { /* ignore */ }
  database = null
  restorers = null
  orderIndexVersion = -1
  looseTriedAt = 0
  indexProgress = null
}
