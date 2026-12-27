import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { checkSync } from '../../../shared/cloud/teamRules'
import type { TeamAccess } from '../../../shared/cloud/team'
import type { SyncChange, SyncPullResponse, SyncPushResponse } from '../../../shared/cloud/sync'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'

/**
 * 同一台电脑换人登录时的同步：
 *  - 每个店主一份进度；换到另一个店主名下时，之前那段时间改过的本机数据不算他的，不上传（foreign）
 *  - 换回来时，本机少掉的东西从云端取回，不当成「删除了」传上去（rejoin）
 *  - 成员单独一份进度，从店主那份开始，不动店主的
 */
export type TenantState = {
  userId: string
  cursor: number
  /** 这些时间段里，这台电脑登录的是别的店主 */
  foreign?: Array<[number, number]>
  /** 换到别的店主的时间（归档时记） */
  leftAt?: number
  /** 这一次从什么时候开始归这个店主 */
  enteredAt?: number
  /** 成员：同步时才来到这台电脑上的（集合/编号）。权限收回时只清这些 */
  pulled?: Record<string, true>
  /** 成员：上次的权限；变了就从头拉一遍 */
  readable?: string
  /** 刚换回来，这一轮从头拉一遍 */
  rejoin?: boolean
  /** 换回来以后还没核对过的几类：真核对过才去掉。没核对时不能把本机少掉的当成删除 */
  unchecked?: string[]
}
export type SyncWho = { userId: string; access?: TeamAccess | null; since?: number }

const short = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16)
const fileFor = (path: string, key: string) => path.replace(/\.json$/, `.${key}.json`)
const memberFile = (path: string, who: SyncWho) => fileFor(path, `${short(who.userId)}.${short(who.access!.memberId)}`)

export const isForeign = (state: TenantState, at: number) => (state.foreign ?? []).some(([from, to]) => at >= from && at <= to)

const PARTS = ['products', 'models', 'templates', 'profiles', 'formulas', 'research', 'clones', 'alarm']
export const unsettled = (state: TenantState, part: string) => Boolean(state.unchecked?.includes(part))
/** 换回来后第一次碰这一类时核对一遍。要放在「能不能写」的判断前面：会员到期、没权限时也得核对 */
export async function settle(state: TenantState, part: string, check: () => unknown) {
  if (!unsettled(state, part)) return
  await check()
  state.unchecked = state.unchecked!.filter((item) => item !== part)
}
/** 中间登录过别的店主：本机少掉的、那段时间改过的，都用云端的，不传本机的 */
export function reconcileLinks(state: TenantState, links: Record<string, { cloudUpdatedAt: number; localUpdatedAt: number }>, localAt: (cloudId: string) => number | undefined) {
  for (const [cloudId, link] of Object.entries(links)) {
    const at = localAt(cloudId)
    if (at === undefined) delete links[cloudId]
    else if (at > link.localUpdatedAt && isForeign(state, at)) Object.assign(link, { cloudUpdatedAt: 0, localUpdatedAt: at })
  }
}

/** 打开这个人的同步进度；换了店主的在这里归档和切换 */
export async function openTenantState<T extends TenantState>(path: string, who: SyncWho, empty: T, now = Date.now()): Promise<{ state: T; file: string }> {
  const saved = await readJsonFile<T | null>(path, null)
  let main: T
  if (saved?.userId === who.userId) main = saved
  else if (!saved) main = empty
  else {
    await writeJsonFile(fileFor(path, short(saved.userId)), { ...saved, leftAt: now })
    const own = await readJsonFile<T | null>(fileFor(path, short(who.userId)), null)
    main = own?.userId === who.userId
      ? { ...own, foreign: [...(own.foreign ?? []), [own.leftAt ?? 0, now]], leftAt: undefined, enteredAt: now, rejoin: true, unchecked: [...PARTS] }
      : { ...empty, foreign: [[0, now]], enteredAt: now }
    await writeJsonFile(path, main)
  }
  if (!who.access) return { state: main, file: path }
  const file = memberFile(path, who)
  const mine = await readJsonFile<T | null>(file, null)
  if (mine?.userId === who.userId && mine.enteredAt === main.enteredAt) return { state: mine, file }
  // 这台电脑从没给这个店主同步过：成员登录前就有的东西不知道是谁的，不上传
  const foreign: Array<[number, number]> = [...(main.foreign ?? []), ...(saved ? [] : [[0, who.since || now] as [number, number]])]
  return { state: { ...structuredClone(main), foreign }, file }
}

/** 这台电脑最近一次给哪个店主同步；店主自己没在这台登录过时，看成员那份 */
export async function lastTenant(path: string): Promise<string | null> {
  const main = await readJsonFile<TenantState | null>(path, null)
  if (main?.userId) return main.userId
  const name = basename(path, '.json')
  const files = await readdir(dirname(path)).catch(() => [] as string[])
  for (const file of files) {
    if (!file.startsWith(`${name}.`) || file.split('.').length !== 4) continue
    const saved = await readJsonFile<TenantState | null>(join(dirname(path), file), null)
    if (saved?.userId && file.startsWith(`${name}.${short(saved.userId)}.`)) return saved.userId
  }
  return null
}

/** 这个店主第一次来、这台电脑上又有别的店主的数据：原来的商品不会传给他 */
export async function firstVisit(path: string, userId: string): Promise<boolean> {
  const last = await lastTenant(path)
  return Boolean(last) && last !== userId && (await readJsonFile<TenantState | null>(fileFor(path, short(userId)), null))?.userId !== userId
}

/** 只读：对照表用 */
export async function peekTenantState<T extends TenantState>(path: string, who: SyncWho): Promise<T | null> {
  for (const file of who.access ? [memberFile(path, who), path] : [path]) {
    const saved = await readJsonFile<T | null>(file, null)
    if (saved?.userId === who.userId) return saved
  }
  return null
}

/** 店主那份进度，只读 */
export async function ownerState<T extends TenantState>(path: string, userId: string): Promise<T | null> {
  const saved = await readJsonFile<T | null>(path, null)
  return saved?.userId === userId ? saved : null
}

/** 权限变了没有（开关、能看的模块、店铺任一项变） */
export function accessChanged(state: TenantState, access: TeamAccess): boolean {
  const now = JSON.stringify([access.features, access.switches, access.shops])
  if (state.readable === now) return false
  state.readable = now
  return true
}

/**
 * 成员已经不能看的本机副本能不能清：
 * 只清同步时拉下来的；本机改过还没传的、被云端拒收的留着；店主自己也同步过的是店主的，不动。
 */
export const clearable = (input: { pulled: boolean; localUpdatedAt: number | undefined; link: { localUpdatedAt: number } | undefined; refused: boolean; owners: boolean }) =>
  input.pulled && input.localUpdatedAt !== undefined && Boolean(input.link) && input.localUpdatedAt <= input.link!.localUpdatedAt && !input.refused && !input.owners

/* ------------------------------------------------------------------ 成员能同步什么 */

/** 写进去就是让店主电脑干活的：成员的电脑不收也不执行 */
const COMMANDS = new Set(['gmv-decisions', 'ai-manager-decisions', 'creative-requests', 'mix-orders', 'mix-pool-imports', 'mix-pool-edits', 'pr-requests'])
export const mayPull = (access: TeamAccess | null | undefined, collection: string) => !access || (!COMMANDS.has(collection) && checkSync(access, collection, 'read').ok)
export const mayPush = (access: TeamAccess | null | undefined, collection: string, change?: SyncChange) => !access || (!COMMANDS.has(collection) && checkSync(access, collection, 'write', change as never).ok)

type SyncClient = {
  pull: (since: number, collections?: string[]) => Promise<SyncPullResponse>
  push: (changes: SyncChange[]) => Promise<SyncPushResponse>
  uploadFile: (...args: never[]) => Promise<unknown>
  downloadFile: (...args: never[]) => Promise<unknown>
}

export class SyncSwitched extends Error {
  constructor() { super('已经换人登录，这一轮同步停下') }
}

/**
 * 这一轮同步用的接口：
 *  - 每次收发前看是不是还是这个人，换了人就停
 *  - 成员：没权限的不收也不发；被拒绝过的同一版本不再发
 */
export function tenantClient<C extends { sync: object }>(client: C, access: TeamAccess | null | undefined, same: () => Promise<boolean>, refused: Record<string, number>): C {
  const sync = client.sync as SyncClient
  const check = async () => { if (!(await same())) throw new SyncSwitched() }
  const guarded: SyncClient = {
    ...sync,
    uploadFile: async (...args) => { await check(); return sync.uploadFile(...args) },
    downloadFile: async (...args) => { await check(); return sync.downloadFile(...args) },
    async pull(since, collections) {
      await check()
      if (!access) return sync.pull(since, collections)
      const wanted = (collections ?? []).filter((item) => mayPull(access, item))
      if (!wanted.length) return { changes: [], cursor: since, hasMore: false } as unknown as SyncPullResponse
      const page = await sync.pull(since, wanted)
      // 等回复时换了人：不写进本机
      await check()
      return page
    },
    async push(changes) {
      await check()
      if (!access) return sync.push(changes)
      const denied: NonNullable<SyncPushResponse['denied']> = []
      const send = changes.filter((change) => {
        const old = (refused[`${change.collection}/${change.id}`] ?? 0) >= change.updatedAt
        if (!old && mayPush(access, change.collection, change)) return true
        denied.push({ collection: change.collection, id: change.id, reason: '没有权限改这项' })
        refused[`${change.collection}/${change.id}`] = change.updatedAt
        return false
      })
      const result = send.length ? await sync.push(send) : ({ applied: [], conflicts: [], cursor: 0 } as SyncPushResponse)
      for (const item of result.denied ?? []) {
        denied.push(item)
        const change = send.find((one) => one.collection === item.collection && one.id === item.id)
        if (change) refused[`${item.collection}/${item.id}`] = change.updatedAt
      }
      return { ...result, ...(denied.length ? { denied } : {}) }
    },
  }
  return { ...client, sync: guarded }
}
