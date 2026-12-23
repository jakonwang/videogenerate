/**
 * Claude 开拍、重做过的复刻：记下哪天真的开拍。每天上限按这个时间算，不按任务哪天建的；
 * 「每天出片」也把它们一起数。
 */
import { createJsonStore } from '../content-hub/stores'

const KEEP_MS = 60 * 86_400_000
const store = createJsonStore<{ schemaVersion: 1; starts: Record<string, number> }>('ai-manager-claude-shoots.json', () => ({ schemaVersion: 1, starts: {} }), (db) => ({ schemaVersion: 1, starts: db?.starts && typeof db.starts === 'object' ? db.starts : {} }))

export const claudeShoots = {
  /** 任务编号（viral:xxx）→ 最近一次开拍的时间 */
  async starts() { return new Map(Object.entries((await store.read()).starts)) },
  async mark(ref: string, at: number) {
    await store.mutate((db) => { db.starts = Object.fromEntries([...Object.entries(db.starts).filter(([, old]) => old > at - KEEP_MS), [ref, at]]) })
  },
}
