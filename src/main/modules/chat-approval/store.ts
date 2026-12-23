/** 手机审核的记录：发过哪些、处理到哪一步。密钥不在这里 */
import { createJsonStore } from '../content-hub/stores'
import { OPEN_STATUSES, type Db } from './types'

const DAY = 86_400_000
const KEEP_ROWS = 30 * DAY
const KEEP_EVENTS = 7 * DAY

const list = <T>(value: T[] | undefined): T[] => (Array.isArray(value) ? value : [])

export function createApprovalStore() {
  return createJsonStore<Db>(
    'chat-approval.json',
    () => ({ schemaVersion: 1, rows: [], seenEvents: [], notices: [], lastOnlineAt: 0 }),
    (db) => ({
      schemaVersion: 1,
      ...(db?.owner ? { owner: db.owner } : {}),
      rows: list(db?.rows).filter((row) => row?.id && row.item),
      seenEvents: list(db?.seenEvents),
      notices: list(db?.notices),
      lastOnlineAt: Number(db?.lastOnlineAt) || 0,
    }),
  )
}

export type ApprovalStore = ReturnType<typeof createApprovalStore>

const keptRows = (db: Db, now: number) => db.rows.filter((row) => OPEN_STATUSES.includes(row.status) || row.updatedAt > now - KEEP_ROWS)
const recent = <T extends { at: number }>(rows: T[], now: number) => rows.filter((row) => row.at > now - KEEP_EVENTS)

export function needsPrune(db: Db, now: number): boolean {
  return keptRows(db, now).length < db.rows.length
    || recent(db.seenEvents, now).length < db.seenEvents.length
    || recent(db.notices, now).length < db.notices.length
}

/** 处理完的留 30 天，事件和提醒编号留 7 天；没处理完的一直留着 */
export function prune(db: Db, now: number): void {
  db.rows = keptRows(db, now)
  db.seenEvents = recent(db.seenEvents, now)
  db.notices = recent(db.notices, now)
}
