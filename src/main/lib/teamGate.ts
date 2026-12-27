/**
 * 现在是谁在用这台电脑，能不能跑自动任务。各模块只问这里，不直接看登录状态。
 *
 * - owner：店主，或从没登录过成员的电脑（没登录的内部版也算），一切照旧
 * - member：成员在用。自动任务全停；只做他自己点的
 * - blocked：身份没确认、断网太久、成员退出后还没人登录。什么都不开始
 *
 * 检查放在每一步真正开始前：软件开着也会换人登录。已经在做的一步做完，不开始下一步。
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { TeamAccess, TeamFeature, TeamSwitch } from '../../shared/cloud/team'
import { bindMember, currentMember, withJobMember } from './teamMember'

export type TeamGate =
  | { kind: 'owner' }
  | { kind: 'member'; access: TeamAccess; /** 这次从什么时候开始在这台电脑上用 */ since: number }
  | { kind: 'blocked'; reason: string }

let source: () => TeamGate = () => ({ kind: 'owner' })
export function setTeamGateSource(next: () => TeamGate) {
  source = next
}
export const teamGate = (): TeamGate => source()

/** 自动任务（定时器、店长、自动发布、代办、启动时接着跑的）现在能不能跑 */
export const automationAllowed = () => source().kind === 'owner'

/**
 * 排着队的一件事现在能不能开始。店主都能；成员只能做自己点的：自己登录后新建的，或排队记录里记的就是他（点了重试）。
 * needs：这件事会对外发布、改店铺等，开关被收走就不再开始。
 */
export function mayStartJob(job: { createdAt?: number; key?: string }, needs: TeamSwitch[] = []): boolean {
  const gate = source()
  if (gate.kind === 'owner') return true
  if (gate.kind === 'blocked') return false
  if (needs.some((name) => !gate.access.switches.includes(name))) return false
  if (Number(job.createdAt) >= gate.since) return true
  return Boolean(job.key) && withJobMember(job.key!, currentMember) === gate.access.memberId
}

const waiting = new Set<() => unknown>()
const listeners = new Set<() => unknown>()
const run = (task: () => unknown) => {
  try {
    void Promise.resolve(task()).catch((error) => console.warn('[team] 恢复自动任务失败', (error as Error)?.message))
  } catch (error) {
    console.warn('[team] 恢复自动任务失败', (error as Error)?.message)
  }
}

/** 启动时接着跑的：店主在用就马上做，不是就等店主回来再做一次 */
export function whenAutomationAllowed(task: () => unknown) {
  if (automationAllowed()) run(task)
  else waiting.add(task)
}

/** 店主重新登录后叫一声（队列再捡起停下的活）。返回取消 */
export function onAutomationBack(listener: () => unknown): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

let was: boolean | null = null
/** 登录状态变了就调用 */
export function teamGateChanged() {
  const now = automationAllowed()
  const back = now && was === false
  was = now
  if (!now) return
  const tasks = [...waiting]
  waiting.clear()
  for (const task of tasks) run(task)
  if (back) for (const listener of listeners) run(listener)
}

/** 局域网里手机访问的入口（手机传素材、手机看成片、手机采集）不经过 IPC 检查：店主照旧，成员要有这个功能 */
export function lanEntryOpen(feature: TeamFeature, needs: 'view' | 'edit' = 'view'): boolean {
  const gate = source()
  return gate.kind === 'owner' || (gate.kind === 'member' && (gate.access.features[feature] === 'edit' || (needs === 'view' && gate.access.features[feature] === 'view')))
}

const SWITCHED = '电脑上换了账号，这一步先停下，换回来后点重试'
/** 这件事开始时登录的是哪个店主。只在从窗口点的事里有 */
const startedFor = new AsyncLocalStorage<{ id: string; at: number }>()
export const withTenant = <T>(dataUserId: string | null, run: () => T): T => (dataUserId ? startedFor.run({ id: dataUserId, at: Date.now() }, run) : run())
/** 一件事做不了这么久；更早的多半是点按钮时顺便装上的定时器，不能一直拦着后来的店主 */
const LONGEST_JOB_MS = 12 * 60 * 60 * 1000

/** 前一个人的活，不能接着花后一个人的点数：每次要花钱、传文件前调用。现在登录的店主是谁由调用方给 */
export function assertSameSpender(dataUserId: string | null) {
  const gate = source()
  if (gate.kind === 'blocked') throw new Error(SWITCHED)
  const started = startedFor.getStore()
  if (started && dataUserId && started.id !== dataUserId && Date.now() - started.at < LONGEST_JOB_MS) throw new Error(SWITCHED)
  const by = currentMember()
  if (gate.kind === 'member' && by !== undefined && by !== gate.access.memberId) throw new Error(SWITCHED)
}

/** 只是取结果、传文件的，不算开始新的一步 */
const NOT_NEW_STEP = [/\/draw\/result$/, /\/video\/query$/, /\/uploadmedia$/, /\/v1\/files$/, /\/upload$/, /\/mj\/task\/list-by-condition$/, /\/usage\/holds\/[^/]+\/settle$/]

/**
 * 最后一道：做到一半换人登录了，前一个人的活不能接着花后一个人的点数。
 * 发往云端、会花点数的新请求（isSpendUrl），记的不是现在登录的成员就停下；已经提交的照样取结果。要在 installTeamMemberHeader 之前调用。
 */
export function installTeamSpendGuard(isSpendUrl: (url: string) => boolean) {
  const send = globalThis.fetch
  globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const gate = source()
    if (gate.kind === 'owner') return send(input, init)
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = String(init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase()
    if (method === 'GET' || method === 'HEAD' || !isSpendUrl(url) || NOT_NEW_STEP.some((re) => re.test(url.split('?')[0]!))) return send(input, init)
    if (gate.kind === 'member') {
      const by = currentMember()
      if (by === undefined || by === gate.access.memberId) return send(input, init)
    }
    return Promise.reject(new Error(SWITCHED))
  }) as typeof fetch
}

/** 要做很久的一件事，因为换人停在半路：店主回来自动接着做一次，还算在点的那个人头上 */
export function resumeWhenBack(work: () => unknown) {
  whenAutomationAllowed(bindMember(work))
}

/**
 * 一步一步做很久的事：开始时调用，每一步前看 cancel。自己取消的设 cancel = true；
 * 换人了就停在这一步（paused），做完收尾后用 resumeWhenBack 接着做。后台自己开始的，只有店主在时才接着做。
 */
export function pausable() {
  const by = currentMember()
  let cancelled = false
  let paused = false
  return {
    get cancel() {
      const gate = source()
      if (!cancelled && gate.kind !== 'owner' && !(gate.kind === 'member' && by === gate.access.memberId)) paused = true
      return cancelled || paused
    },
    set cancel(value: boolean) { cancelled = value },
    get paused() { return paused && !cancelled },
  }
}

/** 一次点了一批（比如一次提交几十条发布）：开始时调用，每做一条前问一下，还是不是同一个人（店主回来的都算） */
export function sameActor(): () => boolean {
  const by = currentMember()
  return () => {
    const gate = source()
    return gate.kind === 'owner' || (gate.kind === 'member' && (by === undefined || by === gate.access.memberId))
  }
}
