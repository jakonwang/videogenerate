import { randomUUID } from 'node:crypto'
import { CloudError, badRequest } from './security'
import type { TeamAccess, TeamRelayActor } from '../../../src/shared/cloud/team'
import { checkRelay, needsScopedDesktop, relayRule } from '../../../src/shared/cloud/teamRules'
import { RELAY_NAMESPACES, RELAY_SLOW, relayAllows, type RelayCall, type RelayResult } from '../../../src/shared/cloud/relay'

/**
 * 电脑代办（实时）：网页调用电脑端的功能（GMV Max、达人中心——需要电脑上的 TikTok 登录），
 * 云端只在内存里转交请求和结果，不保存数据，几乎不占资源。
 *
 * - 电脑端长轮询 GET /relay/next 取请求，执行后 POST /relay/result 回传；
 * - 网页 POST /relay/call 等结果（最长 CALL_TIMEOUT_MS），电脑 30 秒内没来取过就直接返回「电脑端不在线」。
 */

const CALL_TIMEOUT_MS = 120_000
const SLOW_CALL_TIMEOUT_MS = 5 * 60_000
const POLL_WAIT_MS = 25_000
const DESKTOP_FRESH_MS = 40_000
const MAX_QUEUE = 50

/** 要电脑按店铺 / 利润过滤结果，但店主电脑是不会过滤的旧版本 */
export const oldDesktopError = () => new CloudError('RELAY_FAILED', '店主电脑上的 KLIPMILL 要更新到最新版，更新后才能用这个功能', 409, { reason: 'desktop_outdated' })

/** 只能交给新版电脑的：要按店铺 / 利润过滤结果，或会花点数（旧版电脑记不到是谁花的，每天上限就管不住） */
export function needsTeamDesktop(access: TeamAccess | null, ns: string, method: string, args: unknown[]) {
  const rule = access && relayRule(ns, method, args)
  return Boolean(rule && (rule.ownerPoints || rule.switches?.includes('spendPoints'))) || needsScopedDesktop(access, ns, method, args)
}

type Pending = {
  call: RelayCall
  /** 只能给新版电脑 */
  scoped: boolean
  /** 电脑已经取走，可能在执行了 */
  taken: boolean
  resolve: (result: RelayResult | CloudError) => void
  timer: NodeJS.Timeout
}
type UserRelay = {
  queue: Pending[]
  pending: Map<string, Pending>
  waiter: ((calls: RelayCall[]) => void) | null
  /** 正在等的这台电脑是不是新版（relay/next 带 team=1） */
  waiterTeam: boolean
  lastPollAt: number
  lastTeamPollAt: number
}

/** memberAccess：成员现在的权限；停用、不在这个店了返回 null */
export function createRelay(deps: { memberAccess?: (ownerId: string, memberId: string) => TeamAccess | null } = {}) {
  const users = new Map<string, UserRelay>()
  const of = (userId: string) => {
    let entry = users.get(userId)
    if (!entry) users.set(userId, (entry = { queue: [], pending: new Map(), waiter: null, waiterTeam: false, lastPollAt: 0, lastTeamPollAt: 0 }))
    return entry
  }

  function online(userId: string) {
    const entry = users.get(userId)
    return Boolean(entry && (entry.waiter || Date.now() - entry.lastPollAt < DESKTOP_FRESH_MS))
  }

  /** 店主在线的电脑里有没有会按成员权限过滤的新版 */
  function teamReady(userId: string) {
    const entry = users.get(userId)
    return Boolean(entry && ((entry.waiter && entry.waiterTeam) || Date.now() - entry.lastTeamPollAt < DESKTOP_FRESH_MS))
  }

  const actorOf = (member: TeamAccess): TeamRelayActor => ({ memberId: member.memberId, name: member.name, shops: member.shops, switches: member.switches, features: member.features })

  function finish(entry: UserRelay, item: Pending, result: RelayResult | CloudError) {
    clearTimeout(item.timer)
    entry.pending.delete(item.call.id)
    entry.queue = entry.queue.filter((queued) => queued !== item)
    item.resolve(result)
  }

  /** 成员排队时可能被停用或降权：按他现在的权限再查一遍，不行就回掉。返回还能不能继续 */
  function stillAllowed(ownerId: string, entry: UserRelay, item: Pending) {
    const { call } = item
    if (!call.actor || !deps.memberAccess) return true
    const access = deps.memberAccess(ownerId, call.actor.memberId)
    const check = access && checkRelay(access, call.ns, call.method, call.args)
    if (access && check?.ok) {
      if (!item.taken) {
        call.actor = actorOf(access)
        item.scoped = needsTeamDesktop(access, call.ns, call.method, call.args)
      }
      return true
    }
    finish(entry, item, item.taken
      ? new CloudError('FORBIDDEN', '权限已变，结果不能给你看；电脑可能已经执行了，请找店主核对', 403, { reason: 'team_changed' })
      : new CloudError('FORBIDDEN', '权限已变，这个操作没有执行', 403, { reason: 'team_denied' }))
    return false
  }

  /** 改了成员或角色以后马上调用：不能再做的立刻回掉，不等电脑来取 */
  function recheck(userId: string) {
    const entry = users.get(userId)
    if (entry) for (const item of [...entry.pending.values()]) stillAllowed(userId, entry, item)
  }

  /** 取走这台电脑能执行的请求；旧版电脑拿不到只给新版的 */
  function take(userId: string, entry: UserRelay, team: boolean) {
    const calls: RelayCall[] = []
    for (const item of [...entry.queue]) {
      if (!stillAllowed(userId, entry, item) || (item.scoped && !team)) continue
      item.taken = true
      calls.push(item.call)
    }
    entry.queue = entry.queue.filter((item) => !item.taken)
    return calls
  }

  /** Web side: run one call on the user's computer and wait for its answer. member：哪个成员在操作；scoped：只能给新版电脑；expect：批准的内容，电脑执行前要比对 */
  async function call(userId: string, body: { ns?: unknown; method?: unknown; args?: unknown }, options: { member?: TeamAccess | null; scoped?: boolean; expect?: RelayCall['expect'] } = {}): Promise<unknown> {
    const ns = String(body?.ns || '')
    const method = String(body?.method || '')
    if (!(RELAY_NAMESPACES as readonly string[]).includes(ns)) throw badRequest(`不支持的功能：${ns}`)
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,63}$/.test(method)) throw badRequest('方法名不合法')
    if (!relayAllows(ns, method)) throw badRequest('这个操作需要在电脑端完成')
    const args = Array.isArray(body?.args) ? body.args : []
    if (!online(userId)) throw new CloudError('DESKTOP_OFFLINE', '电脑端不在线：请打开电脑上的 KLIPMILL 并登录同一账号', 503)
    const scoped = Boolean(options.scoped || options.expect)
    if (scoped && !teamReady(userId)) throw oldDesktopError()
    const entry = of(userId)
    if (entry.queue.length >= MAX_QUEUE) throw new CloudError('RATE_LIMITED', '电脑端忙，请稍后再试', 429)
    const member = options.member
    const relayCall: RelayCall = { id: randomUUID(), ns, method, args, ...(member ? { actor: actorOf(member) } : {}), ...(options.expect ? { expect: options.expect } : {}) }
    const result = await new Promise<RelayResult | CloudError>((resolve) => {
      const timer = setTimeout(() => finish(entry, item, { id: relayCall.id, ok: false, error: '电脑端没有及时响应，请稍后刷新再试' }), RELAY_SLOW.includes(ns) ? SLOW_CALL_TIMEOUT_MS : CALL_TIMEOUT_MS)
      const item: Pending = { call: relayCall, scoped, taken: false, resolve, timer }
      entry.pending.set(relayCall.id, item)
      entry.queue.push(item)
      if (entry.waiter && (entry.waiterTeam || !scoped)) {
        const calls = take(userId, entry, entry.waiterTeam)
        if (calls.length) {
          const waiter = entry.waiter
          entry.waiter = null
          waiter(calls)
        }
      }
    })
    if (result instanceof CloudError) throw result
    if (!result.ok) throw new CloudError('RELAY_FAILED', String(result.error || '电脑端执行失败').slice(0, 500), 502)
    return { result: result.result }
  }

  /** Desktop side: wait (long poll) for calls from the web. */
  async function next(userId: string, waitMs = POLL_WAIT_MS, team = false): Promise<{ calls: RelayCall[] }> {
    const entry = of(userId)
    entry.lastPollAt = Date.now()
    if (team) entry.lastTeamPollAt = Date.now()
    const ready = take(userId, entry, team)
    if (ready.length) return { calls: ready }
    if (entry.waiter) entry.waiter([]) // a newer poll replaces an older one
    const calls = await new Promise<RelayCall[]>((resolve) => {
      const timer = setTimeout(() => {
        if (entry.waiter === done) entry.waiter = null
        resolve([])
      }, Math.max(1000, Math.min(POLL_WAIT_MS, waitMs)))
      const done = (items: RelayCall[]) => {
        clearTimeout(timer)
        resolve(items)
      }
      entry.waiter = done
      entry.waiterTeam = team
    })
    // Freshness counts from when a poll starts: a computer that died mid-poll must not look online afterwards.
    return { calls }
  }

  /** Desktop side: hand back one call's result. */
  function result(userId: string, body: RelayResult) {
    const entry = users.get(userId)
    const pending = entry?.pending.get(String(body?.id || ''))
    if (!entry || !pending || !stillAllowed(userId, entry, pending)) return { ok: true, stale: true }
    finish(entry, pending, { id: pending.call.id, ok: Boolean(body.ok), result: body.result, error: body.error })
    return { ok: true }
  }

  return { call, next, result, recheck, teamReady, online: (userId: string) => ({ online: online(userId) }) }
}

export type RelayService = ReturnType<typeof createRelay>
