/**
 * 本地数据：IndexedDB，按集合存记录，离线可读可写。
 * dirty=true 的记录是本机改过、还没推到云端的。
 */

export type LocalRecord<T = unknown> = {
  collection: string
  id: string
  data: T | null
  updatedAt: number
  deleted: boolean
  dirty: boolean
}

const OWNER_DB = 'tiktokcut'
const MEMBER_DB = 'tiktokcut-m-'
/** 成员按「谁 + 什么权限」各用一个库：同一个浏览器里不会读到店主的，权限改小后旧内容也不再用 */
let dbName = OWNER_DB
const DB_VERSION = 1
let dbPromise: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      const records = db.createObjectStore('records', { keyPath: ['collection', 'id'] })
      records.createIndex('collection', 'collection')
      records.createIndex('dirty', 'dirtyKey')
      db.createObjectStore('meta')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return dbPromise
}

/** member 为空 = 店主，用原来的库 */
export async function useLocalDb(member: string) {
  const next = member ? `${MEMBER_DB}${member}` : OWNER_DB
  if (next === dbName) return
  const before = dbPromise
  dbPromise = null
  dbName = next
  await before?.then((db) => db.close()).catch(() => undefined)
}
/**
 * 同一个成员换了权限：别的权限下没推到云端的改动搬过来接着推（现在没权限推的留在原来的库里，权限回来还在）。
 * 只搬没推送的那几条，不会产生删除。
 */
export async function adoptUnsent(memberId: string, allowed: (record: LocalRecord) => boolean) {
  const names = (await indexedDB.databases?.().catch(() => [])) ?? []
  for (const { name } of names) {
    if (!name || name === dbName || !name.startsWith(`${MEMBER_DB}${memberId}-`)) continue
    const old = await done(indexedDB.open(name))
    try {
      const rows = (await done(old.transaction('records').objectStore('records').index('dirty').getAll(1))) as Stored[]
      const moving = rows.map(strip).filter(allowed)
      const fresh: LocalRecord[] = []
      for (const record of moving) {
        const current = await getRecord(record.collection, record.id)
        if (!current || current.updatedAt < record.updatedAt) fresh.push(record)
      }
      await putRecords(fresh)
      const store = old.transaction('records', 'readwrite').objectStore('records')
      for (const record of moving) await done(store.delete([record.collection, record.id]))
      if (rows.length > moving.length) {
        // 留下没推送的，已经同步过的旧内容清掉
        const rest = old.transaction('records', 'readwrite').objectStore('records')
        for (const row of (await done(rest.getAll())) as Stored[]) if (!row.dirty) rest.delete([row.collection, row.id])
        old.transaction('meta', 'readwrite').objectStore('meta').clear()
        continue
      }
    } catch {
      continue // 读不了的旧库先留着
    } finally {
      old.close()
    }
    indexedDB.deleteDatabase(name)
  }
}
/** 换了账号：删掉现在没用的库 */
export async function dropOtherDbs() {
  const names = (await indexedDB.databases?.().catch(() => [])) ?? []
  for (const { name } of names) {
    if (!name || name === dbName || !(name.startsWith(MEMBER_DB) || name === OWNER_DB)) continue
    indexedDB.deleteDatabase(name)
  }
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

// IndexedDB cannot index booleans; store a sortable flag next to the record.
type Stored = LocalRecord & { dirtyKey: number }

function strip(row: Stored): LocalRecord {
  const { dirtyKey: _ignored, ...record } = row
  return record
}

export async function listRecords<T>(collection: string): Promise<LocalRecord<T>[]> {
  const db = await open()
  const rows = (await done(db.transaction('records').objectStore('records').index('collection').getAll(collection))) as Stored[]
  return rows.filter((row) => !row.deleted).map((row) => strip(row) as LocalRecord<T>)
}

export async function getRecord<T>(collection: string, id: string): Promise<LocalRecord<T> | null> {
  const db = await open()
  const row = (await done(db.transaction('records').objectStore('records').get([collection, id]))) as Stored | undefined
  return row ? (strip(row) as LocalRecord<T>) : null
}

export async function putRecords(records: LocalRecord[]) {
  if (!records.length) return
  const db = await open()
  const tx = db.transaction('records', 'readwrite')
  const store = tx.objectStore('records')
  for (const record of records) {
    // Plain JSON copy: Vue reactive proxies cannot be structured-cloned into IndexedDB.
    const data = record.data === null || record.data === undefined ? null : JSON.parse(JSON.stringify(record.data))
    store.put({ ...record, data, dirtyKey: record.dirty ? 1 : 0 } satisfies Stored)
  }
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function dirtyRecords(): Promise<LocalRecord[]> {
  const db = await open()
  const rows = (await done(db.transaction('records').objectStore('records').index('dirty').getAll(1))) as Stored[]
  return rows.map(strip)
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const db = await open()
  return (await done(db.transaction('meta').objectStore('meta').get(key))) as T | undefined
}

export async function setMeta(key: string, value: unknown) {
  const db = await open()
  await done(db.transaction('meta', 'readwrite').objectStore('meta').put(value, key))
}

/** 退出登录 / 换账号时清空，避免数据串号 */
export async function clearLocalData() {
  const db = await open()
  const tx = db.transaction(['records', 'meta'], 'readwrite')
  tx.objectStore('records').clear()
  tx.objectStore('meta').clear()
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}
