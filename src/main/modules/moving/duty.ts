/**
 * 同一时间只有一台电脑在干活。
 *
 * 本机记在 userData/duty.json，云端记「谁在干活」（holder）和每台自己的状态。没打过包（没有 lineage）的全都不做，也不联网。
 * 先后一律看云端给的 seq，不看电脑时间：两台电脑的钟可能差很多。
 * 接手：先把 holder 写成自己，再等原来那台真的停下（它重启进待命后写 standby），过 3 秒再核对一遍没被别人抢走。
 */
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import type { SyncChange, SyncPullResponse, SyncPushResponse } from '../../../shared/cloud/sync'
import { DUTY_COLLECTION, type DutyHolder, type DutyState, type DutyStatus } from '../../../shared/moving'
import { getAppPaths } from '../../lib/paths'

const BOOT_MS = 10_000
const POLL_MS = 5_000
const VERIFY_MS = 3_000
const WATCH_MS = 20_000
const REFRESH_MS = 60_000
const FORCE_AFTER_MS = 90_000
const STALE_MS = 10 * 60_000
const TRUST_MS = 90_000
const OFFLINE_MAX_MS = 10 * 60_000
const SENDING_MAX_MS = 2 * 60_000

export type DutySession = {
  client: { sync: { pull: (since: number, collections?: string[]) => Promise<SyncPullResponse>; push: (changes: SyncChange[]) => Promise<SyncPushResponse> } }
  canWrite: boolean
}
export type DutyBoot = { kind: 'run' } | { kind: 'standby' } | { kind: 'checking'; message?: string }
export type TakeOverStatus = { holderName: string; waitedMs: number; canForce: boolean }
export type TakeOverInput = { force?: boolean; onStatus?: (status: TakeOverStatus) => void; onDone?: () => void; onFailed?: (message: string) => void }
export type DutyWatch = { checkNow: () => Promise<void>; stop: () => void }

export type DutyDeps = {
  file: () => string
  session: () => Promise<DutySession | null> | DutySession | null
  sending: () => Promise<number> | number
  now: () => number
  sleep: (ms: number) => Promise<void>
  name: () => string
}

/** 不该由这台发：任务留在原样，别记成失败 */
export class OffDutyError extends Error {}

function defaultFile() {
  // 软件还没 ready 时 getAppPaths 会落到当前目录，那里当然没有记录：直接问 Electron
  try {
    const { app } = require('electron') as typeof import('electron')
    if (app?.getPath) return join(app.getPath('userData'), 'duty.json')
  } catch { /* 测试、后台线程里没有 */ }
  return join(getAppPaths().userData, 'duty.json')
}

const defaultDeps: DutyDeps = {
  file: defaultFile,
  session: async () => (await import('../../lib/cloudLicense')).getCloudSyncSession(),
  sending: async () => (await import('../../lib/alwaysOn')).sendingCount(),
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  name: () => hostname() || '这台电脑',
}

type Stamped<T> = T & { seq: number; updatedAt: number }
type Snapshot = { holder?: Stamped<DutyHolder>; statuses: Array<Stamped<DutyStatus>> }
type Job = {
  startedAt: number
  input: TakeOverInput
  force: boolean
  cancelled: boolean
  wake: () => void
  claimed: Promise<void>
  done: Promise<void>
}
/** broken：文件在但读不出来，不能当成没打过包 */
type DutyRead = DutyState & { broken?: true }

const NO_CLOUD = '连不上云端，检查网络后再试'
const MEMBER_ENDED = '会员已到期，云端记不下是哪台在干活，续费后再试'
const CANCELLED = '已取消，这台继续待命'

function errorText(error: unknown) {
  const { code, status, message } = (error || {}) as { code?: string; status?: number; message?: string }
  if (code === 'NETWORK') return NO_CLOUD
  if (status === 401) return '云端登录已失效，重新登录后再试'
  if (status === 402) return MEMBER_ENDED
  return message || String(error)
}

function save(path: string, state: DutyState) {
  const temp = `${path}.${process.pid}.tmp`
  const fd = openSync(temp, 'w')
  try {
    writeSync(fd, JSON.stringify(state, null, 2))
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(temp, path)
}

function load(path: string): DutyState | null {
  try {
    const state = JSON.parse(readFileSync(path, 'utf8')) as DutyState
    return state?.installId && (state.role === 'active' || state.role === 'standby') ? state : null
  } catch {
    return null
  }
}

export function createDuty(overrides: Partial<DutyDeps> = {}) {
  const deps = { ...defaultDeps, ...overrides }
  const startedAt = deps.now()
  /** 上次确认 holder 是自己的时间 */
  let confirmedAt = 0
  let refreshedAt = 0
  /** 被哪台接手了 */
  let lost: string | null = null
  let lastSeen: Snapshot = { statuses: [] }
  let checking: Promise<'ok' | 'lost' | 'offline'> | null = null
  let announcing: Promise<boolean> | null = null
  let wakeWatch = () => {}
  let taking: Job | null = null

  /** 没有文件才是 null；坏了先看备份，备份也坏就标 broken */
  function read(): DutyRead | null {
    const path = deps.file()
    const backup = `${path}.bak`
    const state = load(path) || load(backup)
    if (state || (!existsSync(path) && !existsSync(backup))) return state
    return { installId: '', role: 'standby', broken: true }
  }
  const readDuty = async (): Promise<DutyState | null> => read()

  /** 值给 undefined 就是去掉这一项 */
  async function writeDuty(patch: Partial<DutyState>): Promise<DutyState> {
    const path = deps.file()
    const current: Partial<DutyRead> = { ...read() }
    delete current.broken
    const next: DutyState = { role: 'active', ...current, ...patch, installId: current.installId || randomUUID() }
    mkdirSync(dirname(path), { recursive: true })
    save(path, next)
    save(`${path}.bak`, next)
    return next
  }

  /* ---------------------------------------------------------------- 云端 */

  async function connect(): Promise<DutySession> {
    const session = await deps.session()
    if (!session) throw new Error('还没登录云端账号，先登录再试')
    return session
  }

  async function look(session: DutySession, lineage: string): Promise<Snapshot> {
    const { changes } = await session.client.sync.pull(0, [DUTY_COLLECTION])
    const rows = changes.filter((change) => !change.deleted && change.data)
    const stamp = <T,>(change: SyncChange) => ({ ...(change.data as T), seq: Number(change.seq) || 0, updatedAt: change.updatedAt })
    const holder = rows.find((change) => change.id === lineage)
    lastSeen = {
      holder: holder && stamp<DutyHolder>(holder),
      statuses: rows.filter((change) => change.id.startsWith(`${lineage}.`)).map((change) => stamp<DutyStatus>(change)),
    }
    return lastSeen
  }

  /** 没写进去（云端有更新的）就返回云端那条 */
  async function put(session: DutySession, id: string, data: DutyHolder | DutyStatus, before = 0) {
    if (!session.canWrite) throw new Error(MEMBER_ENDED)
    const result = await session.client.sync.push([{ collection: DUTY_COLLECTION, id, updatedAt: Math.max(deps.now(), before + 1), deleted: false, data }])
    return result.applied.length ? null : result.conflicts[0]
  }

  const claim = (session: DutySession, duty: DutyState, seen: Snapshot) =>
    put(session, duty.lineage!, { installId: duty.installId, name: deps.name(), at: deps.now() }, seen.holder?.updatedAt)

  async function putStatus(session: DutySession, duty: DutyState, state: DutyStatus['state'], seen: Snapshot) {
    const data: DutyStatus = { installId: duty.installId, name: deps.name(), state, at: deps.now() }
    const id = `${duty.lineage}.${duty.installId}`
    // 这条只有自己写，云端更新的只会是自己刚写的
    const newer = await put(session, id, data, seen.statuses.find((item) => item.installId === duty.installId)?.updatedAt)
    if (newer) await put(session, id, data, newer.updatedAt)
  }

  /** 现在是哪台在干活；没打过包、连不上都是 undefined */
  async function currentHolder(): Promise<DutyHolder | undefined> {
    const lineage = read()?.lineage
    if (!lineage) return undefined
    try {
      const { holder } = await look(await connect(), lineage)
      return holder && { installId: holder.installId, name: holder.name, at: holder.at }
    } catch {
      return undefined
    }
  }

  /* ---------------------------------------------------------------- 打开软件时 */

  async function standDown(holderName: string): Promise<DutyBoot> {
    await writeDuty({ role: 'standby', reason: 'taken', takenBy: holderName })
    return { kind: 'standby' }
  }

  /** 要在 initCloudLicense 之后、别的服务启动之前调；总共最多等 10 秒 */
  async function decideBoot(): Promise<DutyBoot> {
    const duty = read()
    if (duty?.broken) return { kind: 'checking', message: '这台电脑的搬家记录坏了，确认不了是不是该由它干活' }
    if (!duty?.lineage) return { kind: 'run' }
    if (duty.role === 'standby') return { kind: 'standby' }
    const timeout = deps.sleep(BOOT_MS).then(() => { throw new Error(NO_CLOUD) })
    timeout.catch(() => undefined)
    const soon = <T,>(work: Promise<T>) => Promise.race([work, timeout])
    try {
      const session = await soon(connect())
      const seen = await soon(look(session, duty.lineage))
      if (seen.holder && seen.holder.installId !== duty.installId) return await standDown(seen.holder.name)
      if (!seen.holder) await soon(claim(session, duty, seen))
      if (session.canWrite) await soon(putStatus(session, duty, 'active', seen))
      // 写完再看一遍：正好这时候被接手的，两边总有一边看得见
      const { holder } = await soon(look(session, duty.lineage))
      if (holder && holder.installId !== duty.installId) return await standDown(holder.name)
      confirmedAt = refreshedAt = deps.now()
      return { kind: 'run' }
    } catch (error) {
      return { kind: 'checking', message: errorText(error) }
    }
  }

  /** 待命窗口打开后调：说明这台上原来的软件真的停了。没写成返回 false，过会儿再调 */
  async function announceStandby(): Promise<boolean> {
    const duty = read()
    if (!duty?.lineage || duty.role !== 'standby' || taking) return true
    announcing ||= (async () => {
      try {
        const session = await connect()
        const seen = await look(session, duty.lineage!)
        const own = seen.statuses.find((item) => item.installId === duty.installId)
        const holderSeq = seen.holder?.seq || 0
        // 接手到一半重开的：不写，下次接手才知道还要等原来那台
        if (seen.holder?.installId === duty.installId && (own?.seq || 0) < holderSeq) return true
        if (own?.state === 'standby' && own.seq > holderSeq) return true
        await putStatus(session, duty, 'standby', seen)
        return true
      } catch {
        return false
      }
    })().finally(() => { announcing = null })
    return announcing
  }

  /* ---------------------------------------------------------------- 接手 */

  /** 做成返回 true，中途取消返回 false，别的都抛错；onClaimed：云端已经写成自己 */
  async function runTakeOver(job: Job, onClaimed: () => void): Promise<boolean> {
    const duty = read()
    if (!duty?.lineage) throw new Error('这台电脑没有能用的搬家记录，没法接手')
    const lineage = duty.lineage
    await announcing
    let session = await connect()
    let seen = await look(session, lineage)
    /** 被别的电脑抢先了：告诉它这台没在干活，自己接着待命 */
    const assertMine = async () => {
      if (seen.holder?.installId === duty.installId) return
      await putStatus(session, duty, 'standby', seen).catch(() => undefined)
      throw new Error(`「${seen.holder?.name || '另一台电脑'}」也在接手，这台继续待命`)
    }
    let before: { installId: string; name: string; seq: number } | undefined = seen.holder
    const since = seen.holder?.seq || 0
    if (seen.holder?.installId === duty.installId) {
      // 上次接手到一半：还得等原来在干活的那台
      const own = seen.statuses.find((item) => item.installId === duty.installId)?.seq || 0
      const other = own < since ? seen.statuses.filter((item) => item.installId !== duty.installId && item.state === 'active').sort((a, b) => b.seq - a.seq)[0] : undefined
      before = other && { ...other, seq: 0 }
    } else {
      if (job.cancelled) throw new Error(CANCELLED)
      await claim(session, duty, seen)
      seen = await look(session, lineage)
      await assertMine()
    }
    onClaimed()
    /** 还没停下的那台：原来在干活的要等它写过待命（比它上次开始干活晚的才算）；中途冒出来在干活的也要等 */
    const busy = () => {
      const previous = before && seen.statuses.find((item) => item.installId === before!.installId)
      if (before && !(previous?.state === 'standby' && previous.seq > before.seq)) return { name: before.name, at: previous?.at }
      return seen.statuses.find((item) => item.installId !== duty.installId && item.state === 'active' && item.seq > since)
    }
    while (!job.cancelled) {
      const waiting = job.force ? undefined : busy()
      if (waiting) {
        const waitedMs = Math.max(0, deps.now() - job.startedAt)
        const stale = !waiting.at || deps.now() - waiting.at > STALE_MS
        const woken = new Promise<void>((resolve) => { job.wake = resolve })
        job.input.onStatus?.({ holderName: waiting.name, waitedMs, canForce: stale || waitedMs >= FORCE_AFTER_MS })
        await Promise.race([deps.sleep(POLL_MS), woken])
        // 断一下网不算完，接着等
        try {
          session = await connect()
          seen = await look(session, lineage)
        } catch { continue }
        await assertMine()
        continue
      }
      // 两台同时接手：后写的算数，过一会儿再看还是不是自己
      await deps.sleep(VERIFY_MS)
      seen = await look(session, lineage)
      await assertMine()
      if (job.cancelled) break
      if (!job.force && busy()) continue
      await putStatus(session, duty, 'active', seen)
      seen = await look(session, lineage)
      await assertMine()
      await writeDuty({ role: 'active', reason: undefined, takenBy: undefined })
      lost = null
      confirmedAt = refreshedAt = deps.now()
      return true
    }
    return false
  }

  /** 云端写成自己就返回（写不成抛错），等另一台停下在后台做。正在等的时候再调：换用新的回调，带 force 就不等了 */
  async function startTakeOver(input: TakeOverInput = {}): Promise<void> {
    if (taking) {
      taking.input = { ...taking.input, ...input }
      if (input.force) {
        taking.force = true
        taking.wake()
      }
      return taking.claimed
    }
    const job: Job = { startedAt: deps.now(), input, force: Boolean(input.force), cancelled: false, wake: () => {}, claimed: Promise.resolve(), done: Promise.resolve() }
    taking = job
    job.claimed = new Promise<void>((resolve, reject) => {
      let claimed = false
      job.done = runTakeOver(job, () => { claimed = true; resolve() }).then((done) => {
        taking = null
        if (done) job.input.onDone?.()
      }, (error) => {
        taking = null
        if (claimed) job.input.onFailed?.(errorText(error))
        else reject(new Error(errorText(error)))
      }).catch((error) => console.error('[duty] 接手的回调出错', error))
    })
    return job.claimed
  }

  /** 已经写成自己的不收回：原来那台可能已经停了，要用哪台再点哪台的接手 */
  async function cancelTakeOver(): Promise<void> {
    if (!taking) return
    taking.cancelled = true
    taking.wake()
    await taking.done
  }

  /* ---------------------------------------------------------------- 干活时 */

  function check() {
    if (lost !== null) return Promise.resolve('lost' as const)
    checking ||= (async () => {
      const duty = read()
      const at = deps.now()
      try {
        const { holder } = await look(await connect(), String(duty?.lineage))
        if (holder && holder.installId !== duty?.installId) {
          lost = holder.name || '另一台电脑'
          wakeWatch()
          return 'lost' as const
        }
        confirmedAt = at
        return 'ok' as const
      } catch {
        return 'offline' as const
      }
    })().finally(() => { checking = null })
    return checking
  }

  async function refresh() {
    const duty = read()
    if (!duty?.lineage || deps.now() - refreshedAt < REFRESH_MS) return
    try {
      const session = await connect()
      if (!lastSeen.holder) await claim(session, duty, lastSeen)
      await putStatus(session, duty, 'active', lastSeen)
      refreshedAt = deps.now()
    } catch { /* 下一轮再写 */ }
  }

  /** 真的开始干活时调；睡醒后调 checkNow */
  function startDutyWatch({ onLost }: { onLost: (holderName: string) => void }): DutyWatch {
    const duty = read()
    if (!duty?.lineage || duty.role !== 'active') return { checkNow: async () => {}, stop: () => {} }
    let stopped = false
    void (async () => {
      while (!stopped) {
        const woken = new Promise<void>((resolve) => { wakeWatch = resolve })
        const state = await check()
        if (state === 'lost') break
        if (state === 'ok' && !stopped) await refresh()
        await Promise.race([deps.sleep(WATCH_MS), woken])
      }
      if (stopped) return
      // 正在交给平台的等它拿到结果，最多 2 分钟
      const until = deps.now() + SENDING_MAX_MS
      while (deps.now() < until && await deps.sending()) await deps.sleep(1_000)
      const holderName = lost || '另一台电脑'
      // 记不下来也要停：下次打开会再问云端
      await writeDuty({ role: 'standby', reason: 'taken', takenBy: holderName }).catch((error) => console.warn('[duty] 待命没记下来', error))
      onLost(holderName)
    })().catch((error) => console.error('[duty] 交接出错', error))
    return {
      checkNow: async () => { await check() },
      stop: () => { stopped = true; wakeWatch() },
    }
  }

  /** 发出去就收不回来的事，动手前先问一声；不该发就抛 OffDutyError */
  async function assertOnDuty(): Promise<void> {
    const duty = read()
    if (!duty || (!duty.lineage && !duty.broken)) return
    if (duty.broken) throw new OffDutyError('这台电脑的搬家记录坏了，确认不了是不是这台在干活，先不发出')
    const handed = () => new OffDutyError(`这台电脑已经交接给「${lost || duty.takenBy || '另一台电脑'}」，不再发出`)
    if (lost !== null || duty.role === 'standby') throw handed()
    const age = deps.now() - confirmedAt
    if (age >= 0 && age < TRUST_MS) return
    const state = await check()
    if (state === 'lost') throw handed()
    if (state === 'offline' && deps.now() - (confirmedAt || startedAt) > OFFLINE_MAX_MS) throw new OffDutyError('连不上云端，确认不了是不是这台在干活，先不发出')
  }

  return { readDuty, writeDuty, decideBoot, currentHolder, announceStandby, startTakeOver, cancelTakeOver, startDutyWatch, assertOnDuty }
}

export const { readDuty, writeDuty, decideBoot, currentHolder, announceStandby, startTakeOver, cancelTakeOver, startDutyWatch, assertOnDuty } = createDuty()
