import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import PQueue from 'p-queue'
import { TEAM_MEMBER_HEADER } from '../../shared/cloud/billing'
import { AI_PROXY_PATH } from '../../shared/cloud/managedSettings'
import { getAppPaths } from './paths'

/**
 * 这活是店里哪个成员让干的：服务器引擎、店主电脑都用店主的令牌出图，靠它把点数记到成员头上。
 *
 * - 成员 id = 成员；null = 店主自己；undefined = 后台 / 启动时接着跑的，不知道是谁
 * - 排队的活不能靠「当前是谁」：循环是第一个点的人启动的，会把后面别人的活也算给他。
 *   所以放进队列时 rememberJobMember 记下来，轮到时用 withJobMember 恢复；记在文件里，重启也对。
 */
const store = new AsyncLocalStorage<{ id: string | null }>()

export const withMember = <T>(memberId: string | null, run: () => T): T => store.run({ id: memberId || null }, run)
export const currentMember = (): string | null | undefined => store.getStore()?.id
/**
 * 店主电脑替网页的成员代办时包一层。AI 店长（contentHub）的爆款复刻是大家共用一条长循环，
 * 成员启动后会把店主自动拍的也算给他，所以这一块整个算店主。
 */
export function withRelayMember<T>(ns: string, memberId: string | null | undefined, run: () => T): T {
  if (memberId && ns === 'contentHub') {
    console.warn('[team] AI 店长里花的点数算店主，不算到成员', memberId)
    return withMember(null, run)
  }
  return withMember(memberId ?? null, run)
}
/** 现在是谁就记住是谁，之后不管在哪里被调用都算他的 */
export function bindMember<A extends unknown[], R>(run: (...args: A) => R): (...args: A) => R {
  const now = store.getStore()
  return (...args) => store.run(now as { id: string | null }, () => run(...args))
}

/* ------------------------------------------------------------------ 排队的活是谁的（只记成员的，没记的都是店主） */

const MAX_JOBS = 20_000
let jobs: Map<string, string> | null = null
let saving = false
const fileOf = () => join(getAppPaths().dataDir, 'db', 'job-members.json')

function readJobs() {
  if (jobs) return jobs
  jobs = new Map()
  const path = fileOf()
  if (existsSync(path)) {
    try {
      jobs = new Map(Object.entries(JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>))
    } catch (error) {
      console.warn('[team] 排队任务的成员记录读不出来，没做完的都算店主', (error as Error)?.message)
    }
  }
  return jobs
}

function save() {
  if (saving) return
  saving = true
  // 一批任务一起进队列时只写一次
  queueMicrotask(() => {
    saving = false
    try {
      const path = fileOf()
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(`${path}.tmp`, JSON.stringify(Object.fromEntries(readJobs())), 'utf8')
      renameSync(`${path}.tmp`, path)
    } catch (error) {
      console.warn('[team] 排队任务的成员没存上，重启后会算店主', (error as Error)?.message)
    }
  })
}

/** 放进队列 / 点重试时调用。后台自己接着跑的（不知道是谁）不改原来的 */
export function rememberJobMember(key: string) {
  const member = currentMember()
  if (member === undefined) return
  const all = readJobs()
  if ((all.get(key) ?? null) === member) return
  all.delete(key)
  if (member) all.set(key, member)
  while (all.size > MAX_JOBS) all.delete(all.keys().next().value!)
  save()
}

/** 轮到这个活时：按记下来的人跑；没记过就是店主的，不会算到正好在跑循环的人头上 */
export const withJobMember = <T>(key: string, run: () => T): T => withMember(readJobs().get(key) ?? null, run)

/* ------------------------------------------------------------------ 发往云端的请求带上成员 */

/** 会扣点的云端接口；读进度、同步这些不带 */
const PAID_PATHS = [`${AI_PROXY_PATH}/`, '/api/v1/justone/call', '/api/v1/usage/hold']
let cloudBase: (() => string) | null = null

/**
 * 启动时调用一次：发往本云端扣点接口的请求自动带上 x-klipmill-member；p-queue 里排队的活按放进去的人算。
 * 云端只认店主令牌带的这个头，而且必须是他店里的成员。
 */
export function installTeamMemberHeader(baseUrl: () => string) {
  const first = !cloudBase
  cloudBase = baseUrl
  if (!first) return
  const send = globalThis.fetch
  globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const member = currentMember()
    if (!member) return send(input, init)
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const base = cloudBase!().replace(/\/+$/, '')
    if (!base || !PAID_PATHS.some((path) => url.startsWith(`${base}${path}`))) return send(input, init)
    const headers = new Headers(init?.headers ?? (typeof input === 'object' && !(input instanceof URL) ? input.headers : undefined))
    headers.set(TEAM_MEMBER_HEADER, member)
    return send(input, { ...init, headers })
  }) as typeof fetch
  // p-queue 在「上一个活做完」的地方接着跑下一个，不绑的话会算到上一个人头上
  const add = PQueue.prototype.add as (this: unknown, run: (...args: unknown[]) => unknown, options?: unknown) => Promise<unknown>
  PQueue.prototype.add = function (this: unknown, run: (...args: unknown[]) => unknown, options?: unknown) {
    return add.call(this, bindMember(run), options)
  } as typeof PQueue.prototype.add
}
