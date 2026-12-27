/**
 * 成员在本机做的操作：先记在本机，再补到云端的操作记录。断网就留着，联网后接着传。
 * 每条都带着是谁做的，只用他自己的登录去传，不会记到别人头上。
 */
import { existsSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import type { TeamLogRow } from './teamIpc'

const MAX_ROWS = 2_000
const BATCH = 100
type Saved = TeamLogRow & { by: string }

export function createTeamLog(deps: {
  file: () => string
  /** 用这个成员的登录去传；不是他在登录就返回 null */
  sender: (memberId: string) => ((rows: TeamLogRow[]) => Promise<unknown>) | null
  /** 断网、服务器忙这类以后再传；其它错误说明这批传不了，丢掉 */
  retryable: (error: unknown) => boolean
  delayMs?: number
}) {
  let rows: Saved[] | null = null
  let timer: NodeJS.Timeout | null = null
  let sending: Promise<void> | null = null
  let saving: Promise<void> = Promise.resolve()

  async function load() {
    if (rows) return rows
    let saved: Saved[] = []
    if (existsSync(deps.file())) {
      try {
        const parsed = JSON.parse(await readFile(deps.file(), 'utf8'))
        if (Array.isArray(parsed)) saved = parsed
      } catch {
        console.warn('[team] 没传完的操作记录读不出来')
      }
    }
    // 读文件这一会儿别处可能已经读好了
    return (rows ??= saved)
  }
  const save = () => (saving = saving.then(async () => {
    try {
      await writeFile(`${deps.file()}.tmp`, JSON.stringify(rows ?? []), 'utf8')
      await rename(`${deps.file()}.tmp`, deps.file())
    } catch (error) {
      console.warn('[team] 操作记录没存上', (error as Error)?.message)
    }
  }))

  async function add(memberId: string, row: TeamLogRow) {
    const all = await load()
    all.push({ ...row, by: memberId })
    if (all.length > MAX_ROWS) all.splice(0, all.length - MAX_ROWS)
    await save()
    timer ??= setTimeout(() => {
      timer = null
      void flush(memberId)
    }, deps.delayMs ?? 5_000)
    timer.unref?.()
  }

  function flush(memberId: string): Promise<void> {
    if (sending) return sending
    const now = (async () => {
      for (;;) {
        const all = await load()
        const batch = all.filter((row) => row.by === memberId).slice(0, BATCH)
        const send = batch.length ? deps.sender(memberId) : null
        if (!send) return
        try {
          await send(batch.map(({ by: _by, ...row }) => row))
        } catch (error) {
          if (deps.retryable(error)) return
          console.warn('[team] 这批操作记录云端不收', (error as Error)?.message)
        }
        const done = new Set(batch)
        rows = (await load()).filter((row) => !done.has(row))
        await save()
      }
    })().finally(() => { sending = null })
    return (sending = now)
  }
  return { add, flush, pending: async (memberId: string) => (await load()).filter((row) => row.by === memberId).length }
}
