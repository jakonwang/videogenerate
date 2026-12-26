import type { CloneProject, CloneProjectGroup, ModelIdentityLibraryItem } from './types'
import { initializeCloneSqlite, removeCloneProjectFromSqlite, upsertCloneProjectInSqlite } from './sqlite'

/**
 * 云端同步每分钟都要看一遍复刻库。这里记住「上次读完之后库有没有变」，没变就不用重新解析所有项目。
 *
 * 判断靠 SQLite 自己的两个计数，不靠各处写入时记得来通知：
 *  - total_changes()：本连接写过的行数
 *  - PRAGMA data_version：别的连接（别的进程 / 线程）提交过就会变
 * 只有经过 saveProjectRow / removeProjectRow 的写入会把计数一起记上；其它任何写入都会让计数对不上，
 * 记住的内容整个作废，下次照旧全部重读（只会慢，不会错）。
 */
export type CloneReadState = {
  database: object
  totalChanges: number
  dataVersion: number
  /** 项目 id → 更新时间、是不是模特草稿项目（不同步、不显示） */
  heads: Map<string, { updatedAt: number; hidden: boolean }>
  /** 上一次完整 readDb 没有任何改动时的模特库和分组 */
  settled: { library: ModelIdentityLibraryItem[]; groups: CloneProjectGroup[]; legacyStamp: string } | null
  /** settled 之后又写过的项目 */
  touched: Set<string>
}

let state: CloneReadState | null = null

function counters() {
  const database = initializeCloneSqlite()
  const changes = database.prepare('SELECT total_changes() AS n').get() as { n: number }
  const version = database.prepare('PRAGMA data_version').get() as { data_version: number }
  return { database, totalChanges: Number(changes.n), dataVersion: Number(version.data_version) }
}

/** 库没变过就返回同一个对象；变过（或重新打开过）就返回一个空的 */
export function cloneReadState(): CloneReadState {
  const now = counters()
  if (!state || state.database !== now.database || state.totalChanges !== now.totalChanges || state.dataVersion !== now.dataVersion) {
    state = { ...now, heads: new Map(), settled: null, touched: new Set() }
  }
  return state
}

function trackedWrite(write: () => void, apply: (current: CloneReadState) => void) {
  const current = cloneReadState()
  write()
  const after = counters()
  // 写的同时别的连接也提交了：对不上就留着不改，下次自然作废
  if (after.database !== current.database || after.dataVersion !== current.dataVersion) return
  current.totalChanges = after.totalChanges
  apply(current)
}

/** 写一个项目。project 要是 normalizeProject 之后的 */
export function saveProjectRow(project: CloneProject, hidden: boolean) {
  trackedWrite(() => upsertCloneProjectInSqlite(project), (current) => {
    current.heads.set(project.id, { updatedAt: Number(project.updatedAt || 0), hidden })
    current.touched.add(project.id)
  })
}

export function removeProjectRow(id: string) {
  trackedWrite(() => removeCloneProjectFromSqlite(id), (current) => {
    current.heads.delete(id)
    current.touched.delete(id)
    // 旧版 JSON 里可能还有这个项目，下次要完整整理一遍
    current.settled = null
  })
}

/** 所有项目的 id 和更新时间，不读正文；顺序和完整列表一致 */
export function readCloneProjectHeads(): Array<{ id: string; updatedAt: number }> {
  const rows = initializeCloneSqlite()
    .prepare('SELECT id, updated_at FROM clone_projects ORDER BY updated_at DESC, created_at DESC')
    .all() as Array<{ id: string; updated_at: number }>
  return rows.map((row) => ({ id: String(row.id), updatedAt: Number(row.updated_at || 0) }))
}
