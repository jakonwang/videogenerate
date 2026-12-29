/**
 * 邀约 / 私信任务的本地记录：一个任务一行，一个达人一行（重启后接着发）。
 * 单独一个库，不跟达人数据抢写锁。
 */
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import {
  OUTREACH_DEFAULT_SETTINGS,
  cleanOutreachSettings,
  emptyCounts,
  type OutreachCounts,
  type OutreachItem,
  type OutreachItemStatus,
  type OutreachKind,
  type OutreachMark,
  type OutreachPlatformGroup,
  type OutreachProduct,
  type OutreachSettings,
  type OutreachTask,
} from '../../../shared/creatorOutreach'
import type { SampleAction, SampleNudgeMark } from '../../../shared/creatorSamples'
import type { InboxConversation, InboxMessage } from '../../../shared/creatorInbox'
import { mergeSent } from '../../../shared/creatorInbox'

type Statement = { run(...params: unknown[]): unknown; get(...params: unknown[]): unknown; all(...params: unknown[]): unknown[] }
type Database = { exec(sql: string): unknown; prepare(sql: string): Statement; close?: () => unknown }
type DatabaseCtor = new (path: string) => Database

const schema = `
CREATE TABLE IF NOT EXISTS co_tasks (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, payload TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_co_tasks_status ON co_tasks(status, created_at);
CREATE TABLE IF NOT EXISTS co_items (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, seq INTEGER NOT NULL, status TEXT NOT NULL, payload TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_co_items_task ON co_items(task_id, seq);
CREATE INDEX IF NOT EXISTS idx_co_items_task_status ON co_items(task_id, status);
CREATE INDEX IF NOT EXISTS idx_co_items_shop_creator ON co_items(shop_id, creator_id);
CREATE TABLE IF NOT EXISTS co_marks (shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, invited_at INTEGER, messaged_at INTEGER, messages INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (shop_id, creator_id));
CREATE TABLE IF NOT EXISTS co_daily (shop_id TEXT NOT NULL, kind TEXT NOT NULL, day INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (shop_id, kind, day));
CREATE TABLE IF NOT EXISTS co_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS co_groups (shop_id TEXT NOT NULL, id TEXT NOT NULL, status TEXT NOT NULL, start_at INTEGER NOT NULL, end_at INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (shop_id, id));
CREATE INDEX IF NOT EXISTS idx_co_groups_shop ON co_groups(shop_id, status, start_at);
CREATE TABLE IF NOT EXISTS co_accepts (shop_id TEXT NOT NULL, group_id TEXT NOT NULL, creator_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (shop_id, group_id, creator_id));
CREATE TABLE IF NOT EXISTS co_nudges (shop_id TEXT NOT NULL, apply_id TEXT NOT NULL, count INTEGER NOT NULL, last_at INTEGER NOT NULL, PRIMARY KEY (shop_id, apply_id));
CREATE TABLE IF NOT EXISTS co_inbox_convs (shop_id TEXT NOT NULL, conversation_id TEXT NOT NULL, last_at INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (shop_id, conversation_id));
CREATE INDEX IF NOT EXISTS idx_co_inbox_convs_last ON co_inbox_convs(shop_id, last_at);
CREATE TABLE IF NOT EXISTS co_inbox_msgs (shop_id TEXT NOT NULL, conversation_id TEXT NOT NULL, message_id TEXT NOT NULL, at INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (shop_id, conversation_id, message_id));
CREATE INDEX IF NOT EXISTS idx_co_inbox_msgs_conv ON co_inbox_msgs(shop_id, conversation_id, at);
`

let database: Database | null = null
let dbPath = ''

/** 测试用：换个库文件 */
export function setOutreachDbPathForTest(path: string) {
  database?.close?.()
  database = null
  dbPath = path
}

function db() {
  if (database) return database
  let path = dbPath
  if (!path) {
    const dir = getAppPaths().dbDir
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    path = join(dir, 'creator-outreach.sqlite')
  }
  let DatabaseSync: DatabaseCtor
  try {
    DatabaseSync = (require('node:sqlite') as { DatabaseSync: DatabaseCtor }).DatabaseSync
  } catch {
    DatabaseSync = require('better-sqlite3') as DatabaseCtor
  }
  database = new DatabaseSync(path)
  database.exec('PRAGMA journal_mode = WAL;')
  database.exec('PRAGMA synchronous = NORMAL;')
  // 每个连接默认能占 16MB 缓存，好几个库加起来不少
  database.exec('PRAGMA cache_size = -4000;')
  database.exec(schema)
  return database
}

function transaction(work: () => void) {
  const handle = db()
  handle.exec('BEGIN')
  try {
    work()
    handle.exec('COMMIT')
  } catch (error) {
    handle.exec('ROLLBACK')
    throw error
  }
}

/** 点了发送以后才出的错、或发到一半软件关了：可能已经发出去，永远不自动重发 */
export const DM_UNSURE = 'OUTREACH_DM_UNSURE'
/** 邀约组可能已经建好了、平台上又核对不清楚：不重发，留给用户看 */
export const INVITE_UNSURE = 'OUTREACH_INVITE_UNSURE'
/** 发出去了但没看到气泡：不算「确实发成功」（店长放开自动之前要看这个） */
export type StoredOutreachItem = OutreachItem & { unconfirmed?: boolean }

const parse = <T>(raw: unknown): T => JSON.parse(String((raw as { payload: string }).payload)) as T

export const outreachRepo = {
  saveTask(task: OutreachTask) {
    db().prepare('INSERT INTO co_tasks (id, shop_id, kind, status, created_at, payload) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, payload = excluded.payload')
      .run(task.id, task.shopId, task.kind, task.status, task.createdAt, JSON.stringify(task))
    return task
  },
  getTask(id: string): OutreachTask | undefined {
    const raw = db().prepare('SELECT payload FROM co_tasks WHERE id = ?').get(id)
    return raw ? parse<OutreachTask>(raw) : undefined
  },
  /** 邀约任务，新的在前：和别的任务分开数，审样品、催视频再多也挤不掉 */
  inviteTasks(shopId?: string, limit = 300): OutreachTask[] {
    const rows = shopId
      ? db().prepare("SELECT payload FROM co_tasks WHERE kind = 'invite' AND shop_id = ? ORDER BY created_at DESC LIMIT ?").all(shopId, limit)
      : db().prepare("SELECT payload FROM co_tasks WHERE kind = 'invite' ORDER BY created_at DESC LIMIT ?").all(limit)
    return rows.map((raw) => parse<OutreachTask>(raw))
  },
  listTasks(shopId?: string, limit = 200): OutreachTask[] {
    const rows = shopId
      ? db().prepare('SELECT payload FROM co_tasks WHERE shop_id = ? ORDER BY created_at DESC LIMIT ?').all(shopId, limit)
      : db().prepare('SELECT payload FROM co_tasks ORDER BY created_at DESC LIMIT ?').all(limit)
    return rows.map((raw) => parse<OutreachTask>(raw))
  },
  /** 还要接着发的任务，先建的先发 */
  activeTasks(): OutreachTask[] {
    return db().prepare("SELECT payload FROM co_tasks WHERE status IN ('running', 'verify') ORDER BY created_at").all().map((raw) => parse<OutreachTask>(raw))
  },
  /** 等另一家店先试发 1 人的任务（暂停着的也算） */
  waitingTasks(): OutreachTask[] {
    return db().prepare("SELECT payload FROM co_tasks WHERE status IN ('running', 'verify', 'paused') AND json_extract(payload, '$.repeat.waitFor') IS NOT NULL ORDER BY created_at").all().map((raw) => parse<OutreachTask>(raw))
  },
  removeTask(id: string) {
    transaction(() => {
      db().prepare('DELETE FROM co_items WHERE task_id = ?').run(id)
      db().prepare('DELETE FROM co_tasks WHERE id = ?').run(id)
    })
  },

  addItems(items: OutreachItem[]) {
    if (!items.length) return
    const insert = db().prepare('INSERT INTO co_items (id, task_id, shop_id, creator_id, seq, status, payload) VALUES (?, ?, ?, ?, ?, ?, ?)')
    // 往已有任务里追加（自动跟进）时，排在原来的后面
    const last = db().prepare('SELECT MAX(seq) AS n FROM co_items WHERE task_id = ?').get(items[0].taskId) as { n: number | null } | undefined
    const base = last?.n == null ? 0 : Number(last.n) + 1
    transaction(() => { items.forEach((item, index) => insert.run(item.id, item.taskId, item.shopId, item.creatorId, base + index, item.status, JSON.stringify(item))) })
  },
  saveItems(items: OutreachItem[]) {
    const update = db().prepare('UPDATE co_items SET status = ?, payload = ? WHERE id = ?')
    transaction(() => { for (const item of items) update.run(item.status, JSON.stringify(item), item.id) })
  },
  items(taskId: string): OutreachItem[] {
    return db().prepare('SELECT payload FROM co_items WHERE task_id = ? ORDER BY seq').all(taskId).map((raw) => parse<OutreachItem>(raw))
  },
  nextItems(taskId: string, limit: number): OutreachItem[] {
    return db().prepare("SELECT payload FROM co_items WHERE task_id = ? AND status = 'queued' ORDER BY seq LIMIT ?").all(taskId, limit).map((raw) => parse<OutreachItem>(raw))
  },
  itemsWith(taskId: string, statuses: OutreachItemStatus[]): OutreachItem[] {
    return db().prepare(`SELECT payload FROM co_items WHERE task_id = ? AND status IN (${statuses.map(() => '?').join(',')}) ORDER BY seq`).all(taskId, ...statuses).map((raw) => parse<OutreachItem>(raw))
  },
  /** 最近给这个达人发成功的私信、邀约（最多 5 条，旧的在前） */
  sentTo(shopId: string, creatorId: string, since: number): Array<{ kind: 'message' | 'invite'; text: string; at: number }> {
    if (!creatorId) return []
    const rows = db().prepare("SELECT i.payload AS payload, t.payload AS task FROM co_items i JOIN co_tasks t ON t.id = i.task_id WHERE i.shop_id = ? AND i.creator_id = ? AND i.status = 'done' AND t.kind IN ('message', 'invite')").all(shopId, creatorId) as Array<{ payload: string; task: string }>
    return rows.map((row) => {
      const item = JSON.parse(row.payload) as OutreachItem
      const task = JSON.parse(row.task) as OutreachTask
      return { kind: task.kind as 'message' | 'invite', text: item.text || task.message || '', at: item.at || 0 }
    }).filter((item) => item.text && item.at >= since).sort((a, b) => a.at - b.at).slice(-5)
  },
  counts(taskIds: string[]): Map<string, OutreachCounts> {
    const out = new Map<string, OutreachCounts>()
    if (!taskIds.length) return out
    const rows = db().prepare(`SELECT task_id, status, COUNT(*) AS n FROM co_items WHERE task_id IN (${taskIds.map(() => '?').join(',')}) GROUP BY task_id, status`).all(...taskIds) as Array<{ task_id: string; status: OutreachItemStatus; n: number }>
    for (const row of rows) {
      const counts = out.get(row.task_id) || emptyCounts()
      counts[row.status] = Number(row.n) || 0
      out.set(row.task_id, counts)
    }
    return out
  },
  /** 这个店里正在排队 / 在发的达人（同一个人不要同时排两次） */
  busyCreators(shopId: string, kind: OutreachKind): Set<string> {
    const rows = db().prepare("SELECT i.creator_id AS id FROM co_items i JOIN co_tasks t ON t.id = i.task_id WHERE i.shop_id = ? AND t.kind = ? AND t.status IN ('running', 'verify', 'paused') AND i.status IN ('queued', 'running')").all(shopId, kind) as Array<{ id: string }>
    return new Set(rows.map((row) => row.id))
  },
  /** 前面还排着几人；暂停的任务今天不会发，不占名额 */
  queuedCount(shopId: string, kind: OutreachKind): number {
    const row = db().prepare("SELECT COUNT(*) AS n FROM co_items i JOIN co_tasks t ON t.id = i.task_id WHERE i.shop_id = ? AND t.kind = ? AND t.status IN ('running', 'verify') AND i.status IN ('queued', 'running')").get(shopId, kind) as { n: number }
    return Number(row?.n) || 0
  },
  /** 上次关软件时正发着的达人，放回队列；邀约、样品标上「先核对」。私信分不清发没发出去：不重发，记成「可能已发出」并算联系过 */
  requeueRunning() {
    const rows = db().prepare("SELECT i.payload AS payload, t.kind AS kind, t.status AS task FROM co_items i LEFT JOIN co_tasks t ON t.id = i.task_id WHERE i.status = 'running'").all().map((raw) => ({ item: parse<OutreachItem>(raw), dm: (raw as { kind?: string }).kind === 'message', invite: (raw as { kind?: string }).kind === 'invite', stopped: (raw as { task?: string }).task === 'stopped' }))
    if (rows.length) outreachRepo.saveItems(rows.map(({ item, dm, invite, stopped }) => (dm ? { ...item, status: 'failed' as const, error: DM_UNSURE } : { ...item, status: stopped ? 'stopped' as const : 'queued' as const, recheck: item.applyId || invite ? true : undefined })))
    for (const { item, dm } of rows) if (dm) outreachRepo.markMessaged(item.shopId, item.creatorId, item.at)
    return rows.filter((row) => !row.dm).length
  },
  /** 每位达人最近一次被私信是什么时候（所有店一起看） */
  lastMessaged(creatorId: string): number {
    const row = db().prepare('SELECT MAX(messaged_at) AS at FROM co_marks WHERE creator_id = ?').get(creatorId) as { at: number | null } | undefined
    return Number(row?.at) || 0
  },
  /** 所有店（或一个店）里，每个任务的达人：效果页用 */
  doneInvites(shopId?: string): Array<OutreachItem & { kind: OutreachKind }> {
    const rows = shopId
      ? db().prepare("SELECT i.payload FROM co_items i JOIN co_tasks t ON t.id = i.task_id WHERE t.kind = 'invite' AND i.status = 'done' AND i.shop_id = ?").all(shopId)
      : db().prepare("SELECT i.payload FROM co_items i JOIN co_tasks t ON t.id = i.task_id WHERE t.kind = 'invite' AND i.status = 'done'").all()
    return rows.map((raw) => ({ ...parse<OutreachItem>(raw), kind: 'invite' as const }))
  },

  /** 邀约效果用到的记录变没变：没变就能接着用上次算好的 */
  inviteStamp(): string {
    const row = db().prepare("SELECT (SELECT COUNT(*) || ':' || COALESCE(SUM(length(payload)), 0) || ':' || COALESCE(MAX(created_at), 0) FROM co_tasks WHERE kind = 'invite') || '/' || (SELECT COUNT(*) || ':' || COALESCE(MAX(i.rowid), 0) FROM co_items i JOIN co_tasks t ON t.id = i.task_id WHERE t.kind = 'invite' AND i.status = 'done') AS v").get() as { v: string }
    return row.v
  },

  /** 这位达人在这个任务里的那一条 */
  itemOf(taskId: string, creatorId: string): OutreachItem | undefined {
    const raw = db().prepare('SELECT payload FROM co_items WHERE task_id = ? AND creator_id = ? LIMIT 1').get(taskId, creatorId)
    return raw ? parse<OutreachItem>(raw) : undefined
  },

  marks(shopId?: string): OutreachMark[] {
    const rows = (shopId
      ? db().prepare('SELECT shop_id, creator_id, invited_at, messaged_at, messages FROM co_marks WHERE shop_id = ?').all(shopId)
      : db().prepare('SELECT shop_id, creator_id, invited_at, messaged_at, messages FROM co_marks').all()) as Array<{ shop_id: string; creator_id: string; invited_at: number | null; messaged_at: number | null; messages: number }>
    return rows.map((row) => ({ shopId: row.shop_id, creatorId: row.creator_id, invitedAt: row.invited_at ?? undefined, messagedAt: row.messaged_at ?? undefined, messages: Number(row.messages) || 0 }))
  },
  markInvited(shopId: string, creatorIds: string[], at: number) {
    const statement = db().prepare('INSERT INTO co_marks (shop_id, creator_id, invited_at, messages) VALUES (?, ?, ?, 0) ON CONFLICT(shop_id, creator_id) DO UPDATE SET invited_at = excluded.invited_at')
    transaction(() => { for (const id of creatorIds) statement.run(shopId, id, at) })
  },
  markMessaged(shopId: string, creatorId: string, at: number) {
    db().prepare('INSERT INTO co_marks (shop_id, creator_id, messaged_at, messages) VALUES (?, ?, ?, 1) ON CONFLICT(shop_id, creator_id) DO UPDATE SET messaged_at = excluded.messaged_at, messages = co_marks.messages + 1').run(shopId, creatorId, at)
  },
  /** 达人回复了：平台的「连发 5 条没回」重新算；since = 他回复之后我们又发了几条 */
  markReplied(shopId: string, creatorId: string, since = 0) {
    db().prepare('UPDATE co_marks SET messages = MIN(messages, ?) WHERE shop_id = ? AND creator_id = ?').run(since, shopId, creatorId)
  },

  usedToday(shopId: string, kind: OutreachKind | 'sampleApprove' | 'inboxAuto', day: number): number {
    // 以前按电脑时区的 0 点记，现在按店铺当地：前后差不到半天的都算同一天
    const row = db().prepare('SELECT SUM(count) AS count FROM co_daily WHERE shop_id = ? AND kind = ? AND day > ? AND day <= ?').get(shopId, kind, day - 43_200_000, day + 43_200_000) as { count: number } | undefined
    return Number(row?.count) || 0
  },
  addUsed(shopId: string, kind: OutreachKind | 'sampleApprove' | 'inboxAuto', day: number, count: number) {
    db().prepare('INSERT INTO co_daily (shop_id, kind, day, count) VALUES (?, ?, ?, ?) ON CONFLICT(shop_id, kind, day) DO UPDATE SET count = co_daily.count + excluded.count').run(shopId, kind, day, count)
  },

  getSettings(): OutreachSettings {
    const raw = db().prepare("SELECT value FROM co_settings WHERE key = 'settings'").get() as { value: string } | undefined
    try { return cleanOutreachSettings(raw ? JSON.parse(raw.value) : {}) } catch { return { ...OUTREACH_DEFAULT_SETTINGS } }
  },
  saveSettings(settings: OutreachSettings) {
    db().prepare("INSERT INTO co_settings (key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(settings))
    return settings
  },
  /** 平台邀约组：一次同步把这个店的整份换掉（进行中的全部 + 最近结束的） */
  replaceGroups(shopId: string, rows: OutreachPlatformGroup[], meta: { ongoingTotal: number; endedTotal: number; at: number }) {
    const insert = db().prepare('INSERT INTO co_groups (shop_id, id, status, start_at, end_at, payload) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(shop_id, id) DO UPDATE SET status = excluded.status, start_at = excluded.start_at, end_at = excluded.end_at, payload = excluded.payload')
    transaction(() => {
      db().prepare('DELETE FROM co_groups WHERE shop_id = ?').run(shopId)
      for (const row of rows) insert.run(shopId, row.id, row.status, row.startAt, row.endAt, JSON.stringify(row))
      db().prepare('INSERT INTO co_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(`groups:${shopId}`, JSON.stringify(meta))
    })
  },
  groups(shopId: string): OutreachPlatformGroup[] {
    return db().prepare('SELECT payload FROM co_groups WHERE shop_id = ? ORDER BY start_at DESC').all(shopId).map((raw) => parse<OutreachPlatformGroup>(raw))
  },
  group(shopId: string, id: string): OutreachPlatformGroup | undefined {
    const raw = db().prepare('SELECT payload FROM co_groups WHERE shop_id = ? AND id = ?').get(shopId, id)
    return raw ? parse<OutreachPlatformGroup>(raw) : undefined
  },
  saveGroup(row: OutreachPlatformGroup) {
    db().prepare('INSERT INTO co_groups (shop_id, id, status, start_at, end_at, payload) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(shop_id, id) DO UPDATE SET status = excluded.status, payload = excluded.payload').run(row.shopId, row.id, row.status, row.startAt, row.endAt, JSON.stringify(row))
  },
  groupMeta(shopId: string): { ongoingTotal: number; endedTotal: number; at: number } | undefined {
    const raw = db().prepare('SELECT value FROM co_settings WHERE key = ?').get(`groups:${shopId}`) as { value: string } | undefined
    try { return raw ? JSON.parse(raw.value) : undefined } catch { return undefined }
  },
  /** 谁接受了邀约（读组详情得到的）；count = 平台列表上这个组写的接受人数，没变就不用再读 */
  saveAccepts(shopId: string, groupId: string, creatorIds: string[], count: number, at: number) {
    const insert = db().prepare('INSERT OR IGNORE INTO co_accepts (shop_id, group_id, creator_id, at) VALUES (?, ?, ?, ?)')
    transaction(() => { for (const id of creatorIds) insert.run(shopId, groupId, id, at) })
    outreachRepo.saveShopValue('acceptCounts', shopId, { ...outreachRepo.acceptCounts(shopId), [groupId]: count })
  },
  acceptCounts(shopId: string): Record<string, number> { return outreachRepo.shopValue<Record<string, number>>('acceptCounts', shopId) || {} },
  /** 接受过的人：「店:组:达人」 */
  accepts(shopId?: string): Set<string> {
    const rows = db().prepare('SELECT shop_id, group_id, creator_id FROM co_accepts WHERE (? IS NULL OR shop_id = ?)').all(shopId ?? null, shopId ?? null) as Array<{ shop_id: string; group_id: string; creator_id: string }>
    return new Set(rows.map((row) => `${row.shop_id}:${row.group_id}:${row.creator_id}`))
  },
  /** 接受记录、邀约组同步时间变没变 */
  acceptStamp(): string {
    const row = db().prepare("SELECT (SELECT COUNT(*) FROM co_accepts) || ':' || COALESCE((SELECT group_concat(json_extract(value, '$.at')) FROM co_settings WHERE key LIKE 'groups:%'), '') AS v").get() as { v: string }
    return row.v
  },
  /** 软件建过的组号（任务里记着的） */
  ourGroupIds(shopId: string): Set<string> {
    const ids = new Set<string>()
    for (const raw of db().prepare("SELECT payload FROM co_tasks WHERE shop_id = ? AND kind = 'invite'").all(shopId)) {
      for (const group of parse<OutreachTask>(raw).groups || []) if (group.id) ids.add(group.id)
    }
    return ids
  },
  /** 某个邀约任务里每个达人进了哪个组（跟进时按组读是否接受） */
  doneItems(taskId: string): OutreachItem[] {
    return outreachRepo.itemsWith(taskId, ['done'])
  },

  /** 上次邀约用的商品和佣金，下次默认带上 */
  lastProducts(shopId: string): OutreachProduct[] {
    const raw = db().prepare('SELECT value FROM co_settings WHERE key = ?').get(`products:${shopId}`) as { value: string } | undefined
    try { return raw ? JSON.parse(raw.value) : [] } catch { return [] }
  },
  saveLastProducts(shopId: string, products: OutreachProduct[]) {
    db().prepare('INSERT INTO co_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(`products:${shopId}`, JSON.stringify(products))
  },

  /* ---------------- 样品（第三期） */
  /** 每个店自己的一份设置（审核规则、催视频…） */
  shopValue<T>(key: string, shopId: string): T | undefined {
    const raw = db().prepare('SELECT value FROM co_settings WHERE key = ?').get(`${key}:${shopId}`) as { value: string } | undefined
    try { return raw ? JSON.parse(raw.value) : undefined } catch { return undefined }
  },
  saveShopValue(key: string, shopId: string, value: unknown) {
    db().prepare('INSERT INTO co_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(`${key}:${shopId}`, JSON.stringify(value))
  },
  /** 正在排队 / 处理的样品申请：applyId → 通过还是拒绝 */
  /** 催视频的私信还在排队（或正在发）的样品：`店:申请编号` */
  busyNudges(shopId?: string): Set<string> {
    const rows = db().prepare("SELECT i.payload FROM co_items i JOIN co_tasks t ON t.id = i.task_id WHERE t.kind = 'message' AND (? IS NULL OR i.shop_id = ?) AND t.status IN ('running', 'verify', 'paused') AND i.status IN ('queued', 'running')").all(shopId ?? null, shopId ?? null)
    return new Set(rows.flatMap((raw) => { const item = parse<OutreachItem>(raw); return (item.nudgeFor || []).map((id) => `${item.shopId}:${id}`) }))
  },
  busyApplies(shopId?: string): Map<string, SampleAction> {
    const rows = (shopId
      ? db().prepare("SELECT i.payload FROM co_items i JOIN co_tasks t ON t.id = i.task_id WHERE t.kind = 'samples' AND i.shop_id = ? AND t.status IN ('running', 'verify', 'paused') AND i.status IN ('queued', 'running')").all(shopId)
      : db().prepare("SELECT i.payload FROM co_items i JOIN co_tasks t ON t.id = i.task_id WHERE t.kind = 'samples' AND t.status IN ('running', 'verify', 'paused') AND i.status IN ('queued', 'running')").all())
    const map = new Map<string, SampleAction>()
    for (const raw of rows) {
      const item = parse<OutreachItem>(raw)
      if (item.applyId && item.sampleAction) map.set(item.applyId, item.sampleAction)
    }
    return map
  },
  nudges(shopId?: string): SampleNudgeMark[] {
    const rows = (shopId
      ? db().prepare('SELECT shop_id, apply_id, count, last_at FROM co_nudges WHERE shop_id = ?').all(shopId)
      : db().prepare('SELECT shop_id, apply_id, count, last_at FROM co_nudges').all()) as Array<{ shop_id: string; apply_id: string; count: number; last_at: number }>
    return rows.map((row) => ({ shopId: row.shop_id, applyId: row.apply_id, count: Number(row.count) || 0, lastAt: Number(row.last_at) || 0 }))
  },
  /** 从这个时间起办完了几件：审过的样品、催过的样品、在软件里回过的人 */
  doneSince(shopId: string, since: number) {
    const count = (sql: string) => Number((db().prepare(sql).get(shopId, since) as { count: number } | undefined)?.count) || 0
    return {
      review: count("SELECT COUNT(*) AS count FROM co_items i JOIN co_tasks t ON t.id = i.task_id WHERE t.kind = 'samples' AND i.shop_id = ? AND i.status = 'done' AND json_extract(i.payload, '$.at') >= ?"),
      nudge: count('SELECT COUNT(*) AS count FROM co_nudges WHERE shop_id = ? AND last_at >= ?'),
      reply: count("SELECT COUNT(DISTINCT conversation_id) AS count FROM co_inbox_msgs WHERE shop_id = ? AND at >= ? AND json_extract(payload, '$.by') IS NOT NULL AND COALESCE(json_extract(payload, '$.state'), '') <> 'lost'"),
    }
  },
  markNudged(shopId: string, applyIds: string[], at: number) {
    const write = db().prepare('INSERT INTO co_nudges (shop_id, apply_id, count, last_at) VALUES (?, ?, 1, ?) ON CONFLICT(shop_id, apply_id) DO UPDATE SET count = co_nudges.count + 1, last_at = excluded.last_at')
    transaction(() => { for (const id of applyIds) write.run(shopId, id, at) })
  },
}

/** 收件箱：会话（每个店最近的会话）和读过的聊天记录 */
export const inboxRepo = {
  conversations(shopId: string, limit = 2000): InboxConversation[] {
    return db().prepare('SELECT payload FROM co_inbox_convs WHERE shop_id = ? ORDER BY last_at DESC LIMIT ?').all(shopId, limit).map((row) => parse<InboxConversation>(row))
  },
  conversation(shopId: string, conversationId: string): InboxConversation | undefined {
    const raw = db().prepare('SELECT payload FROM co_inbox_convs WHERE shop_id = ? AND conversation_id = ?').get(shopId, conversationId)
    return raw ? parse<InboxConversation>(raw) : undefined
  },
  saveConversations(rows: InboxConversation[]) {
    const write = db().prepare('INSERT INTO co_inbox_convs (shop_id, conversation_id, last_at, payload) VALUES (?, ?, ?, ?) ON CONFLICT(shop_id, conversation_id) DO UPDATE SET last_at = excluded.last_at, payload = excluded.payload')
    transaction(() => { for (const row of rows) write.run(row.shopId, row.conversationId, row.lastAt, JSON.stringify(row)) })
  },
  /** 聊天记录（核对过没发出去的不算） */
  messages(shopId: string, conversationId: string): InboxMessage[] {
    return inboxRepo.allMessages(shopId, conversationId).filter((row) => row.state !== 'lost')
  },
  /** 连没发出去的也带上（界面上给你看）；软件发的和平台上读到的同一句只留一条 */
  allMessages(shopId: string, conversationId: string): InboxMessage[] {
    return mergeSent(db().prepare('SELECT payload FROM co_inbox_msgs WHERE shop_id = ? AND conversation_id = ? ORDER BY at ASC').all(shopId, conversationId).map((row) => parse<InboxMessage>(row))).rows
  },
  removeMessages(shopId: string, conversationId: string, ids: string[]) {
    const remove = db().prepare('DELETE FROM co_inbox_msgs WHERE shop_id = ? AND conversation_id = ? AND message_id = ?')
    transaction(() => { for (const id of ids) remove.run(shopId, conversationId, id) })
  },
  saveMessages(rows: InboxMessage[]) {
    const write = db().prepare('INSERT INTO co_inbox_msgs (shop_id, conversation_id, message_id, at, payload) VALUES (?, ?, ?, ?, ?) ON CONFLICT(shop_id, conversation_id, message_id) DO UPDATE SET at = excluded.at, payload = excluded.payload')
    transaction(() => { for (const row of rows) write.run(row.shopId, row.conversationId, row.messageId, row.at, JSON.stringify(row)) })
  },
}
