import type { TeamLogPage, TeamLogQuery, TeamMember, TeamMemberInput, TeamMemberPatch, TeamOverview, TeamPermissions, TeamRequest, TeamRole, TeamShop } from '../../../../../shared/cloud/team'

/**
 * 成员与权限的数据：电脑端和网页都走 window.api.cloud.team，返回 `{ ok, ... }`（网页的在 lib/desktopCloudApi）。
 * 这里把 ok = false 变成抛错，文字是云端给的原因，原样显示。
 */
type Reply<T> = Promise<({ ok: true } & T) | { ok: false; error: string; code?: string }>
type RoleInput = { name?: string } & Omit<TeamPermissions, 'manageMembers'>
export type TeamApi = {
  overview: () => Reply<TeamOverview>
  addMember: (input: TeamMemberInput) => Reply<{ member: TeamMember }>
  patchMember: (id: string, patch: TeamMemberPatch) => Reply<{ member: TeamMember }>
  addRole: (input: RoleInput & { name: string }) => Reply<{ role: TeamRole }>
  saveRole: (id: string, input: RoleInput) => Reply<{ role: TeamRole }>
  removeRole: (id: string) => Reply<object>
  logs: (query?: TeamLogQuery) => Reply<TeamLogPage>
  requests: (status?: string) => Reply<{ requests: TeamRequest[] }>
  submitRequest: (input: { ns: string; method: string; args: unknown[] }) => Reply<{ request: TeamRequest }>
  decideRequest: (id: string, approve: boolean, reason?: string) => Reply<{ request: TeamRequest }>
}
type CloudApi = { team?: TeamApi; changePassword?: (oldPassword: string, newPassword: string) => Reply<object>; getStatus: () => Promise<{ cloudApiBase: string }> }
const cloudApi = () => window.api.cloud as unknown as CloudApi

/** Vue 的响应式对象不能直接过 IPC */
const plain = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T))
async function unwrap<T>(reply: Reply<T>): Promise<T> {
  const result = await reply
  if (!result.ok) throw Object.assign(new Error(result.error), { code: result.code })
  return result
}
function api(): TeamApi {
  const team = cloudApi().team
  if (!team) throw new Error('请先把 KLIPMILL 更新到最新版')
  return team
}

export const teamClient = {
  overview: async () => unwrap(api().overview()),
  addMember: async (input: TeamMemberInput) => (await unwrap(api().addMember(plain(input)))).member,
  patchMember: async (id: string, patch: TeamMemberPatch) => (await unwrap(api().patchMember(id, plain(patch)))).member,
  addRole: async (input: RoleInput & { name: string }) => (await unwrap(api().addRole(plain(input)))).role,
  saveRole: async (id: string, input: RoleInput) => (await unwrap(api().saveRole(id, plain(input)))).role,
  removeRole: async (id: string) => void (await unwrap(api().removeRole(id))),
  logs: async (query: TeamLogQuery) => unwrap(api().logs(plain(query))),
  requests: async (status?: string) => (await unwrap(api().requests(status))).requests,
  submitRequest: async (input: { ns: string; method: string; args: unknown[] }) => (await unwrap(api().submitRequest(plain(input)))).request,
  decideRequest: async (id: string, approve: boolean, reason?: string) => (await unwrap(api().decideRequest(id, approve, reason))).request,
  changePassword: async (oldPassword: string, newPassword: string) => {
    const change = cloudApi().changePassword
    if (!change) throw new Error('请先把 KLIPMILL 更新到最新版')
    await unwrap(change(oldPassword, newPassword))
  },
  /** 给成员的网页地址 */
  webUrl: async () => `${(await cloudApi().getStatus()).cloudApiBase.replace(/\/+$/, '')}/app/`,
}

/** 店铺名单在店主电脑上；电脑不在线、没有权限读时返回 null */
export async function listComputerShops(): Promise<TeamShop[] | null> {
  try {
    const shops = await window.api.sellerInventory.listShops()
    return shops.length ? shops.map((shop) => ({ key: shop.shopKey, name: shop.name })) : null
  } catch {
    return null
  }
}

/** 初始密码：12 位，去掉容易看错的 0 O 1 l I；大小写字母和数字都有 */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz'
const SETS = [LETTERS, LETTERS.toUpperCase(), '23456789']
const ALL = SETS.join('')
function randomIndex(size: number) {
  const limit = 256 - (256 % size)
  for (;;) {
    const value = crypto.getRandomValues(new Uint8Array(1))[0]!
    if (value < limit) return value % size
  }
}
export function makePassword(length = 12): string {
  for (;;) {
    const text = Array.from({ length }, () => ALL[randomIndex(ALL.length)]).join('')
    if (SETS.every((set) => [...text].some((char) => set.includes(char)))) return text
  }
}

export const errorText = (error: unknown) =>
  String((error as Error)?.message ?? error).replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^Error:\s*/, '')

/** 复制失败（浏览器不给权限）返回 false，界面改成让人自己选中复制 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
