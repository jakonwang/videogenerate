import { randomUUID } from 'node:crypto'
import {
  TEAM_DEFAULT_SEATS,
  TEAM_PRESET_ROLES,
  TEAM_REQUEST_TTL_MS,
  TEAM_SEATS_CONFIG_KEY,
  canFeature,
  canSwitch,
  checkTeamRule,
  normalizePermissions,
  permissionsWithin,
  type TeamAccess,
  type TeamCheck,
  type TeamLogEntry,
  type TeamLogPage,
  type TeamLogQuery,
  type TeamLogResult,
  type TeamMember,
  type TeamMemberInput,
  type TeamMemberPatch,
  type TeamMe,
  type TeamOverview,
  type TeamPermissions,
  type TeamRequest,
  type TeamRequestStatus,
  type TeamRole,
  type TeamRule,
  type TeamShop,
} from '../../../src/shared/cloud/team'
import { checkIpc, checkRelay, ipcRule, relayRule } from '../../../src/shared/cloud/teamRules'
import { relayAllows, type RelayCall } from '../../../src/shared/cloud/relay'
import { transaction, type CloudDb } from './db'
import type { CloudRepo, UserRow } from './repo'
import { oldDesktopError } from './relay'
import { CloudError, badRequest, forbidden, hashPassword, newId, normalizeAccount, notFound, sha256, validatePassword } from './security'

/**
 * 子账号与角色权限（规划见 docs/team-roles-plan.md）。
 * 成员是普通账号 + team_members 一行；业务数据都在店主名下。权限每次请求重新算，改完下一次请求就生效。
 */

const DAY = 24 * 60 * 60 * 1000
const BEIJING = 8 * 60 * 60 * 1000
const LOG_KEEP_MS = 180 * DAY
const LOG_PAGE_SIZE = 20
const MAX_CUSTOM_ROLES = 30
const MAX_WAITING_REQUESTS = 50
const MAX_REQUEST_ARGS = 64 * 1024
/** 成员电脑端补记：最多补几天前的、一小时最多几条 */
const REPORT_KEEP_MS = 3 * DAY
const REPORT_PER_HOUR = 1000
const HOUR = 60 * 60 * 1000

type Row = Record<string, any>
type Details = TeamLogEntry['details']
type StoredRole = TeamPermissions & { id: string; name: string; builtin: boolean; changed: boolean }
/** 调用店主电脑上的功能（和网页的电脑代办走同一条路）；access 为 null = 以店主身份；expect = 电脑执行前要比对的内容 */
export type TeamRunner = (access: TeamAccess | null, ns: string, method: string, args: unknown[], expect?: RelayCall['expect']) => Promise<unknown>

function parseJson<T>(raw: unknown, fallback: T): T {
  try {
    return (JSON.parse(String(raw)) as T) ?? fallback
  } catch {
    return fallback
  }
}

/* ------------------------------------------------------------------ 操作记录里的文字 */

/** 密码、令牌、cookie 不进记录：错误信息和内容里带着的也抹掉 */
export function scrubSecrets(value: unknown, max = 200): string {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/(authorization|cookies?|token|password|passwd|pwd|secret|sessionid|api[-_ ]?key|密码|口令|令牌)(["']?\s*[:=：]\s*)(bearer\s+)?("[^"]*"|'[^']*'|[^\s,;，；}]+)(;\s*[\w-]+=[^\s;]+)*/gi, '$1$2***')
    .replace(/bearer\s+\S+/gi, '***')
    .replace(/\b(?:kmk_|sk-|vgp1\.|eyJ)[\w.-]{6,}/g, '***')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

const FIELD_LABELS: Record<string, string> = {
  title: '标题', productTitle: '商品', productId: '商品编号', campaignName: '计划', campaignId: '计划编号', price: '价格', stock: '库存', budget: '预算', dailyBudget: '日预算',
  roi: '目标 ROI', targetRoi: '目标 ROI', roasBid: '目标 ROI', roas_bid: '目标 ROI', scheduleAt: '定时', videoTitle: '文案', caption: '文案', message: '内容', content: '内容', text: '内容', reason: '原因',
  creatorName: '达人', nickname: '达人', handle: '达人',
}
const PAIRS: Array<[string, string]> = [['from', 'to'], ['before', 'after'], ['oldValue', 'newValue'], ['oldPrice', 'newPrice'], ['oldBudget', 'newBudget'], ['currentBudget', 'targetBudget']]
const SHOP_KEYS = ['shopKey', 'shopId', 'storeKey', 'storeId']
const SHOP_NAMES = ['shopName', 'storeName']
const plain = (value: unknown): value is string | number | boolean => ['string', 'number', 'boolean'].includes(typeof value) && value !== ''

/** 从参数里挑能给人看的：只认得出的字段，别的一律不写 */
export function describeArgs(args: unknown): { shopKey: string; shopName: string; details: Details } {
  const details: Details = []
  let shopKey = ''
  let shopName = ''
  const add = (label: string, value: unknown) => {
    const text = scrubSecrets(value, 80)
    if (text && details.length < 8 && !details.some((item) => item.label === label && item.value === text)) details.push({ label, value: text })
  }
  const walk = (value: unknown, depth: number) => {
    if (depth > 4 || !value || typeof value !== 'object') return
    if (Array.isArray(value)) {
      if (value.length > 1) add('数量', value.length)
      for (const item of value.slice(0, 5)) walk(item, depth + 1)
      return
    }
    const row = value as Record<string, unknown>
    for (const key of SHOP_KEYS) if (!shopKey && plain(row[key])) shopKey = String(row[key]).slice(0, 120)
    for (const key of SHOP_NAMES) if (!shopName && plain(row[key])) shopName = scrubSecrets(row[key], 60)
    for (const [from, to] of PAIRS) {
      if (!plain(row[to])) continue
      const label = plain(row.name) ? scrubSecrets(row.name, 30) : ''
      if (plain(row[from])) add(label ? `${label} 改前` : '改前', row[from])
      if (plain(row[from]) || to !== 'to') add(label ? `${label} 改后` : '改后', row[to])
    }
    for (const [key, label] of Object.entries(FIELD_LABELS)) if (plain(row[key])) add(label, row[key])
    for (const item of Object.values(row)) walk(item, depth + 1)
  }
  walk(args, 0)
  return { shopKey, shopName, details }
}

/* ------------------------------------------------------------------ 提交给店主批：每种内容怎么取快照 */

type Snapshot = {
  /** 每条内容的指纹，电脑算的（发布的内容 + 文件大小和修改时间） */
  stamps: Record<string, string>
  summary: string
  details: Details
  /** 属于哪几家店；有一条说不清就是 null */
  shops: TeamShop[] | null
}
type RequestKind = {
  /** 看这些内容要用的方法：成员能看才能提交 */
  view: { ns: string; method: string; args: unknown[] }
  /** 参数整理成固定的样子（去重）；形状不对抛错 */
  clean: (args: unknown[]) => unknown[]
  /** 从读到的列表里取这次要发的内容；内容不在了 / 不能再发时抛错 */
  snapshot: (list: unknown, args: unknown[]) => Snapshot
  /** 提交时以店主身份查一遍，查到的写给批的人看；明摆着不能做的抛错。不信成员那边查的结果 */
  check?: (run: (method: string, args: unknown[]) => Promise<unknown>, list: unknown, args: unknown[]) => Promise<Details>
  /** 执行完看结果：返回空 = 成功，否则是失败原因 */
  failure: (result: unknown) => string
}

const HANDED_STATES = ['published', 'uploading', 'queued', 'scheduled', 'publishing', 'result_unknown']

const publishRequest: RequestKind = {
  view: { ns: 'tiktokPublisher', method: 'listTasks', args: [] },
  clean(args) {
    const ids = args.length === 1 && Array.isArray(args[0]) ? args[0] : []
    const ok = ids.length > 0 && ids.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 120)
    const unique = [...new Set(ids)]
    if (!ok || unique.length > 50) throw badRequest('一次选 1–50 条视频提交')
    return [unique]
  },
  snapshot(list, args) {
    const ids = args[0] as string[]
    const all = new Map((Array.isArray(list) ? list : []).map((task: any) => [String(task?.id), task]))
    const tasks = ids.map((id) => all.get(id))
    if (tasks.some((task) => !task)) throw new CloudError('CONFLICT', '有内容已经被删除，或你看不到，请重新选择后提交', 409)
    if (tasks.some((task) => HANDED_STATES.includes(String(task.state)))) throw new CloudError('CONFLICT', '有内容已经发过或正在发，请重新选择后提交', 409)
    // 店主电脑是旧版，说不清内容有没有变：不能当成一样
    if (tasks.some((task) => typeof task.contentStamp !== 'string' || !task.contentStamp || task.contentStamp.length > 200)) throw oldDesktopError()
    const shops = new Map<string, TeamShop>()
    let known = true
    for (const task of tasks) {
      const own = (Array.isArray(task.contentShops) ? task.contentShops : []).filter((shop: any) => typeof shop?.key === 'string' && shop.key)
      if (!own.length) known = false
      for (const shop of own) shops.set(shop.key, { key: shop.key, name: scrubSecrets(shop.name, 60) || shop.key })
    }
    const names = tasks.map((task) => scrubSecrets(task.videoTitle || task.productTitle || '没有标题', 40))
    const accounts = [...new Set(tasks.map((task) => scrubSecrets(task.connectionName || task.connectionUid || '没选账号', 40)))]
    const products = [...new Set(tasks.map((task) => scrubSecrets(task.productTitle, 40)).filter(Boolean))]
    const times = [...new Set(tasks.map((task) => scrubSecrets(task.scheduleAt, 40)).filter(Boolean))]
    return {
      stamps: Object.fromEntries(tasks.map((task) => [String(task.id), task.contentStamp as string])),
      summary: tasks.length === 1 ? `发布：${names[0]}` : `发布 ${tasks.length} 条：${names[0]} 等`,
      details: [
        { label: '账号', value: accounts.slice(0, 5).join('、') },
        ...(products.length ? [{ label: '商品', value: products.slice(0, 3).join('、') }] : []),
        ...(times.length ? [{ label: '定时', value: times.slice(0, 3).join('、') }] : []),
      ],
      shops: known ? [...shops.values()] : null,
    }
  },
  async check(run, list, args) {
    const ids = args[0] as string[]
    const used = (Array.isArray(list) ? list : []).filter((task: any) => task?.connectionUid)
    const accounts = [...new Map(used.map((task: any) => [String(task.connectionUid), { uid: String(task.connectionUid), name: String(task.connectionName || task.connectionUid) }])).values()]
    let items: any[]
    try {
      const result = await run('submitCheck', [{ ids, accounts }]) as { items?: unknown }
      if (!Array.isArray(result?.items)) throw new Error('没有结果')
      items = result.items
    } catch {
      return [{ label: '检查', value: '没查出会不会重复、会不会被判搬运，请自己看一眼' }]
    }
    if (items.some((item) => item?.blocked)) throw new CloudError('CONFLICT', '有视频已经发过或选重了，请去掉后再提交', 409)
    const failed = items.filter((item) => item?.reasons?.some((reason: any) => reason?.key === 'failed')).length
    const risky = items.filter((item) => item?.reasons?.some((reason: any) => reason?.key !== 'failed')).length
    const lines = [risky ? `${risky} 条可能重复、发错账号或被判搬运` : '', failed ? `${failed} 条没检查成` : ''].filter(Boolean)
    return lines.length ? [{ label: '检查', value: `${lines.join('，')}，请到「视频发布」看过再批` }] : []
  },
  failure(result) {
    if (!Array.isArray(result) || !result.length) return '没有可以发布的内容，请到「视频发布」核对'
    const bad = result.filter((task: any) => ['failed', 'cancelled', 'result_unknown'].includes(String(task?.state)))
    return bad.length ? `${result.length} 条里有 ${bad.length} 条没成功：${scrubSecrets((bad[0] as any)?.error?.message || '请到「视频发布」查看', 120)}` : ''
  },
}
/** 只有写好快照的操作能提交；规则表里标了 requestable 但不在这里的，照样不能提交 */
const REQUEST_KINDS: Record<string, RequestKind> = {
  'tiktokPublisher.submit': publishRequest,
}

type StoredSnapshot = { hash: string; /** 内容属于哪几家店，null = 说不清 */ shops: string[] | null }
const NO_SNAPSHOT: StoredSnapshot = { hash: '', shops: null }

export function createTeamService(deps: { db: CloudDb; repo: CloudRepo; now: () => number; audit: (actor: { user: UserRow; ip: string }, action: string, target: string, detail?: unknown) => void; /** 成员今天花了多少点 */ pointsToday: (ownerId: string, memberId: string) => number }) {
  const { db, repo, now } = deps

  /* ---------------------------------------------------------------- 角色 */

  function rolesOf(ownerId: string): StoredRole[] {
    const rows = db.prepare('SELECT * FROM team_roles WHERE owner_id = ? ORDER BY created_at, id').all(ownerId) as Row[]
    const saved = new Map(rows.map((row) => [String(row.id), row]))
    const presets = TEAM_PRESET_ROLES.map((preset): StoredRole => {
      const row = saved.get(preset.id)
      saved.delete(preset.id)
      if (!row) return { ...preset, features: { ...preset.features }, switches: [...preset.switches], builtin: true, changed: false }
      const permissions = normalizePermissions(parseJson(row.permissions, {}))
      const name = String(row.name)
      const same = name === preset.name && JSON.stringify(permissions) === JSON.stringify(normalizePermissions(preset))
      return { id: preset.id, name, ...permissions, manageMembers: preset.manageMembers, builtin: true, changed: !same }
    })
    const custom = [...saved.values()].map((row): StoredRole => ({ id: String(row.id), name: String(row.name), ...normalizePermissions(parseJson(row.permissions, {})), manageMembers: false, builtin: false, changed: false }))
    return [...presets, ...custom]
  }

  function roleCounts(ownerId: string) {
    const rows = db.prepare('SELECT role_id, COUNT(*) AS n FROM team_members WHERE owner_id = ? GROUP BY role_id').all(ownerId) as Row[]
    return new Map(rows.map((row) => [String(row.role_id), Number(row.n)]))
  }

  const publicRole = (role: StoredRole, members: number): TeamRole => ({ ...role, members })

  function roleName(input: unknown, ownerId: string, selfId = '') {
    const name = String(input ?? '').trim()
    if (!name || name.length > 20) throw badRequest('角色名称要 1–20 个字')
    if (rolesOf(ownerId).some((role) => role.id !== selfId && role.name === name)) throw new CloudError('CONFLICT', '已经有同名的角色', 409)
    return name
  }

  function ownerOnly(access: TeamAccess | null) {
    if (access) throw forbidden('只有店主能改角色')
  }

  function oneRole(ownerId: string, id: string) {
    const role = rolesOf(ownerId).find((item) => item.id === id)
    if (!role) throw notFound('角色不存在')
    return publicRole(role, roleCounts(ownerId).get(id) ?? 0)
  }

  function addRole(owner: UserRow, access: TeamAccess | null, input: Record<string, unknown>, ip = '') {
    ownerOnly(access)
    if (rolesOf(owner.id).filter((role) => !role.builtin).length >= MAX_CUSTOM_ROLES) throw badRequest(`最多自建 ${MAX_CUSTOM_ROLES} 个角色`)
    const id = newId('r')
    const name = roleName(input?.name, owner.id)
    db.prepare('INSERT INTO team_roles (owner_id, id, name, permissions, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(owner.id, id, name, JSON.stringify(normalizePermissions(input)), now(), now())
    deps.audit({ user: owner, ip }, 'team.role.create', id, { name })
    return { role: oneRole(owner.id, id) }
  }

  function saveRole(owner: UserRow, access: TeamAccess | null, id: string, input: Record<string, unknown>, ip = '') {
    ownerOnly(access)
    const current = oneRole(owner.id, id)
    if (!input?.features || typeof input.features !== 'object' || !Array.isArray(input.switches)) throw badRequest('缺少权限内容')
    const name = input.name === undefined ? current.name : roleName(input.name, owner.id, id)
    db.prepare(
      `INSERT INTO team_roles (owner_id, id, name, permissions, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (owner_id, id) DO UPDATE SET name = excluded.name, permissions = excluded.permissions, updated_at = excluded.updated_at`,
    ).run(owner.id, id, name, JSON.stringify(normalizePermissions(input)), now(), now())
    deps.audit({ user: owner, ip }, 'team.role.update', id, { name, permissions: normalizePermissions(input) })
    return { role: oneRole(owner.id, id) }
  }

  /** 自建角色 = 删除；内置角色 = 恢复默认 */
  function removeRole(owner: UserRow, access: TeamAccess | null, id: string, ip = '') {
    ownerOnly(access)
    const role = oneRole(owner.id, id)
    if (!role.builtin && role.members > 0) throw new CloudError('CONFLICT', `还有 ${role.members} 个成员在用这个角色，先给他们换角色`, 409)
    db.prepare('DELETE FROM team_roles WHERE owner_id = ? AND id = ?').run(owner.id, id)
    deps.audit({ user: owner, ip }, role.builtin ? 'team.role.reset' : 'team.role.delete', id, { name: role.name })
    return {}
  }

  /* ---------------------------------------------------------------- 登录的是谁 */

  const shopsOf = (raw: unknown): TeamShop[] | null => (raw === null || raw === undefined ? null : parseJson<TeamShop[]>(raw, []))
  const memberRow = (userId: string) => db.prepare('SELECT * FROM team_members WHERE user_id = ?').get(userId) as Row | undefined

  function toAccess(row: Row): TeamAccess {
    const role = rolesOf(String(row.owner_id)).find((item) => item.id === String(row.role_id))
    return {
      ...normalizePermissions(role),
      manageMembers: role?.manageMembers ?? false,
      memberId: String(row.user_id),
      name: String(row.name),
      ownerId: String(row.owner_id),
      roleId: String(row.role_id),
      roleName: role?.name ?? '',
      shops: shopsOf(row.shops),
      dailyPoints: row.daily_points === null ? null : Number(row.daily_points),
    }
  }

  /** 店主返回 { access: null, owner: 自己 }；成员返回权限和店主账号。店主停用时成员也进不来 */
  function identify(user: UserRow): { access: TeamAccess | null; owner: UserRow } {
    const row = memberRow(user.id)
    if (!row) return { access: null, owner: user }
    const owner = repo.getUserById(String(row.owner_id))
    if (!owner || owner.status !== 'active') throw new CloudError('ACCOUNT_DISABLED', '店主账号已停用，暂时不能使用', 403)
    return { access: toAccess(row), owner }
  }
  /** 会员、点数归谁：成员归店主。不检查是否停用 */
  function ownerOf(user: UserRow): UserRow {
    const row = memberRow(user.id)
    return row ? (repo.getUserById(String(row.owner_id)) ?? user) : user
  }
  const isMember = (userId: string) => Boolean(memberRow(userId))
  function me(user: UserRow): TeamMe {
    const { access, owner } = identify(user)
    return { access, dataUserId: owner.id }
  }

  /** 成员现在的权限；停用、要先改密码、不是这个店的，返回 null */
  function accessOf(ownerId: string, memberId: string): TeamAccess | null {
    const row = memberRow(memberId)
    const user = repo.getUserById(memberId)
    if (!row || String(row.owner_id) !== ownerId || user?.status !== 'active' || user.mustChangePassword || repo.getUserById(ownerId)?.status !== 'active') return null
    return toAccess(row)
  }

  /* ---------------------------------------------------------------- 成员 */

  function seatsTotal(ownerId: string) {
    const own = repo.getUserById(ownerId)?.teamSeats
    if (own !== null && own !== undefined) return own
    const value = Number(repo.listConfig('public').find((item) => item.key === TEAM_SEATS_CONFIG_KEY)?.value)
    return Number.isInteger(value) && value >= 0 ? value : TEAM_DEFAULT_SEATS
  }
  const seatsUsed = (ownerId: string) => Number((db.prepare("SELECT COUNT(*) AS n FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.owner_id = ? AND u.status = 'active'").get(ownerId) as Row).n)
  function assertSeat(ownerId: string) {
    const total = seatsTotal(ownerId)
    if (seatsUsed(ownerId) >= total) throw new CloudError('CONFLICT', `成员名额已满（${total} 个），停用不用的成员或联系客服加名额`, 409, { reason: 'team_seats_full', total })
  }

  const dayStart = () => now() - ((now() + BEIJING) % DAY)
  function members(ownerId: string, roles = rolesOf(ownerId)): TeamMember[] {
    const rows = db.prepare('SELECT m.*, u.account, u.status AS user_status, u.last_login_at, u.must_change_password FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.owner_id = ? ORDER BY m.created_at, m.user_id').all(ownerId) as Row[]
    return rows.map((row) => ({
      id: String(row.user_id),
      name: String(row.name),
      account: String(row.account),
      roleId: String(row.role_id),
      roleName: roles.find((role) => role.id === String(row.role_id))?.name ?? '',
      shops: shopsOf(row.shops),
      dailyPoints: row.daily_points === null ? null : Number(row.daily_points),
      pointsToday: deps.pointsToday(ownerId, String(row.user_id)),
      status: row.user_status !== 'active' ? 'disabled' : Number(row.must_change_password) ? 'pending' : 'active',
      lastLoginAt: row.last_login_at === null ? null : Number(row.last_login_at),
      createdAt: Number(row.created_at),
    }))
  }

  /** 只看部分店的副管理员：别的店只说「其他店铺」，不给名字 */
  function visibleTo(access: TeamAccess | null, member: TeamMember): TeamMember {
    if (!access?.shops || !member.shops) return member
    const shops = member.shops.filter((shop) => access.shops!.some((own) => own.key === shop.key))
    return { ...member, shops: shops.length === member.shops.length ? shops : [...shops, { key: '其他店铺', name: '其他店铺' }] }
  }

  function assertManager(access: TeamAccess | null) {
    if (access && !access.manageMembers) throw forbidden('只有店主和副管理员能管理成员')
  }

  function overview(owner: UserRow, access: TeamAccess | null): TeamOverview {
    assertManager(access)
    const roles = rolesOf(owner.id)
    const counts = roleCounts(owner.id)
    return { members: members(owner.id, roles).map((member) => visibleTo(access, member)), roles: roles.map((role) => publicRole(role, counts.get(role.id) ?? 0)), seats: { used: seatsUsed(owner.id), total: seatsTotal(owner.id) }, canEditRoles: !access }
  }

  function cleanName(input: unknown) {
    const name = String(input ?? '').trim()
    if (!name || name.length > 20) throw badRequest('名字要 1–20 个字')
    return name
  }
  function cleanShops(input: unknown): TeamShop[] | null {
    if (input === null) return null
    if (!Array.isArray(input) || input.length > 200) throw badRequest('店铺选择不对，请重新选')
    const shops = new Map<string, TeamShop>()
    for (const item of input) {
      const key = String(item?.key ?? '').trim().slice(0, 120)
      if (key) shops.set(key, { key, name: String(item?.name ?? '').trim().slice(0, 60) || key })
    }
    if (!shops.size) throw badRequest('至少选一家店，或选「全部店铺」')
    return [...shops.values()]
  }
  function cleanPoints(input: unknown): number | null {
    if (input === null) return null
    const value = typeof input === 'number' ? input : Number.NaN
    if (!Number.isInteger(value) || value < 0 || value > 10_000_000) throw badRequest('每日点数要填 0 或更大的整数')
    return value
  }

  type Grant = { roleId: string; shops: TeamShop[] | null; dailyPoints: number | null }
  /** 副管理员只能给出自己有的：角色权限、店铺、每日点数都不能超过自己 */
  function assertGrant(ownerId: string, access: TeamAccess | null, grant: Grant) {
    const role = rolesOf(ownerId).find((item) => item.id === grant.roleId)
    if (!role) throw badRequest('请选择角色')
    if (!access) return
    if (role.manageMembers) throw forbidden('副管理员只能由店主设置')
    if (!permissionsWithin(role, access)) throw forbidden('这个角色的权限比你的多，请找店主设置')
    if (access.shops && (!grant.shops || grant.shops.some((shop) => !access.shops!.some((own) => own.key === shop.key)))) throw forbidden('只能分配你自己能看的店铺')
    if (access.dailyPoints !== null && (grant.dailyPoints === null || grant.dailyPoints > access.dailyPoints)) throw forbidden(`每日点数不能超过你自己的 ${access.dailyPoints} 点`)
  }

  /**
   * 有每天上限的副管理员：他加的成员上限加起来不能超过他自己的，不然多加几个人就绕过去了。
   * 今天已经花掉的也算（把用完的停掉再加新的也不行）；不是他加的，只能调低。
   */
  function assertBudget(ownerId: string, access: TeamAccess | null, next: { id?: string; before?: number | null; dailyPoints: number | null }) {
    if (!access || access.dailyPoints === null || next.dailyPoints === null) return
    if (next.id && String(memberRow(next.id)?.created_by) !== access.memberId) {
      if (next.before !== null && next.before !== undefined && next.dailyPoints <= next.before) return
      throw forbidden('这个成员不是你添加的，调高每日点数请找店主')
    }
    const mine = db.prepare('SELECT m.user_id, m.daily_points, u.status FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.owner_id = ? AND m.created_by = ?').all(ownerId, access.memberId) as Row[]
    let total = 0
    for (const row of mine) {
      const cap = String(row.user_id) === next.id ? next.dailyPoints : row.status === 'active' ? Number(row.daily_points ?? access.dailyPoints) : 0
      total += Math.max(cap, deps.pointsToday(ownerId, String(row.user_id)))
    }
    if (!next.id) total += next.dailyPoints
    if (total > access.dailyPoints) throw forbidden(`你添加的成员，每日点数加起来不能超过你自己的 ${access.dailyPoints} 点`)
  }

  function oneMember(ownerId: string, id: string) {
    const member = members(ownerId).find((item) => item.id === id)
    if (!member) throw notFound('成员不存在')
    return member
  }

  async function addMember(owner: UserRow, access: TeamAccess | null, input: TeamMemberInput, ip = ''): Promise<{ member: TeamMember }> {
    assertManager(access)
    const name = cleanName(input?.name)
    const account = normalizeAccount(input?.account)
    const password = String(input?.password ?? '')
    validatePassword(password)
    const grant: Grant = { roleId: String(input?.roleId ?? ''), shops: cleanShops(input?.shops === undefined ? null : input.shops), dailyPoints: cleanPoints(input?.dailyPoints === undefined ? null : input.dailyPoints) }
    // 没写店铺 / 点数时按「全部、不限」：副管理员自己受限时 assertGrant 会拦下
    assertGrant(owner.id, access, grant)
    const taken = () => {
      if (repo.getUserByAccount(account)) throw new CloudError('CONFLICT', '这个账号已经注册过，成员要用没用过的手机号或邮箱', 409)
    }
    taken()
    assertSeat(owner.id)
    const passwordHash = await hashPassword(password)
    const id = newId('u')
    transaction(db, () => {
      // 算密码时别人可能改了什么：在事务里再查一遍
      taken()
      assertSeat(owner.id)
      const fresh = access ? currentAccess(access) : null
      assertGrant(owner.id, fresh, grant)
      assertBudget(owner.id, fresh, grant)
      const t = now()
      repo.insertUser({ id, account, passwordHash, displayName: name, role: 'user', now: t })
      repo.updateUser(id, { mustChangePassword: true }, t)
      db.prepare('INSERT INTO team_members (user_id, owner_id, name, role_id, shops, daily_points, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, owner.id, name, grant.roleId, grant.shops && JSON.stringify(grant.shops), grant.dailyPoints, access?.memberId ?? owner.id, t, t)
    })
    const member = oneMember(owner.id, id)
    deps.audit({ user: owner, ip }, 'team.member.create', id, { by: access?.memberId ?? owner.id, account, roleId: grant.roleId })
    if (access) log(access, { action: '添加成员', kind: 'team', result: 'ok', details: [{ label: '成员', value: name }, { label: '角色', value: member.roleName }] })
    return { member }
  }

  /** 副管理员操作期间可能被停用或改了权限：写之前重新算一次 */
  function currentAccess(access: TeamAccess): TeamAccess {
    const user = repo.getUserById(access.memberId)
    const row = memberRow(access.memberId)
    if (!user || user.status !== 'active' || !row) throw forbidden('你的账号已停用')
    const fresh = toAccess(row)
    assertManager(fresh)
    return fresh
  }

  async function patchMember(owner: UserRow, access: TeamAccess | null, id: string, patch: TeamMemberPatch, ip = ''): Promise<{ member: TeamMember }> {
    assertManager(access)
    const newPassword = patch?.password === undefined ? undefined : String(patch.password)
    if (newPassword !== undefined) validatePassword(newPassword)
    if (patch?.status !== undefined && patch.status !== 'active' && patch.status !== 'disabled') throw badRequest('状态无效')
    oneMember(owner.id, id)
    const passwordHash = newPassword === undefined ? undefined : await hashPassword(newPassword)
    const details: Details = []
    transaction(db, () => {
      const fresh = access ? currentAccess(access) : null
      const row = memberRow(id)
      if (!row || String(row.owner_id) !== owner.id) throw notFound('成员不存在')
      const before = oneMember(owner.id, id)
      details.push({ label: '成员', value: before.name })
      const grant: Grant = { roleId: before.roleId, shops: before.shops, dailyPoints: before.dailyPoints }
      if (fresh) {
        if (id === fresh.memberId) throw forbidden('不能改自己的权限，请找店主')
        if (toAccess(row).manageMembers) throw forbidden('别的副管理员只有店主能改')
        // 只是停用：谁都能停；别的改动要求对方现在的权限也不超过自己（否则重设密码就能拿到更大的权限）
        const onlyDisable = patch.status === 'disabled' && Object.keys(patch).every((key) => key === 'status')
        if (!onlyDisable) assertGrant(owner.id, fresh, grant)
      }
      const name = patch.name === undefined ? before.name : cleanName(patch.name)
      if (patch.roleId !== undefined) grant.roleId = String(patch.roleId)
      if (patch.shops !== undefined) grant.shops = cleanShops(patch.shops)
      if (patch.dailyPoints !== undefined) grant.dailyPoints = cleanPoints(patch.dailyPoints)
      if (patch.roleId !== undefined || patch.shops !== undefined || patch.dailyPoints !== undefined) assertGrant(owner.id, fresh, grant)
      const enabling = patch.status === 'active' && before.status === 'disabled'
      if (enabling) assertSeat(owner.id)
      if (enabling || grant.dailyPoints !== before.dailyPoints) assertBudget(owner.id, fresh, { id, before: before.dailyPoints, dailyPoints: grant.dailyPoints })
      const t = now()
      db.prepare('UPDATE team_members SET name = ?, role_id = ?, shops = ?, daily_points = ?, updated_at = ? WHERE user_id = ?').run(name, grant.roleId, grant.shops && JSON.stringify(grant.shops), grant.dailyPoints, t, id)
      repo.updateUser(id, { displayName: name, ...(patch.status ? { status: patch.status } : {}), ...(passwordHash ? { passwordHash, mustChangePassword: true } : {}) }, t)
      if (patch.status === 'disabled' || passwordHash) repo.revokeUserSessions(id, t)
      const after = oneMember(owner.id, id)
      const change = (label: string, from: string, to: string) => {
        if (from !== to) details.push({ label: `${label}改前`, value: from }, { label: `${label}改后`, value: to })
      }
      const shopText = (shops: TeamShop[] | null) => (shops ? shops.map((shop) => shop.name).join('、') : '全部店铺')
      change('名字', before.name, after.name)
      change('角色', before.roleName, after.roleName)
      change('店铺', shopText(before.shops), shopText(after.shops))
      change('每日点数', before.dailyPoints === null ? '不限' : String(before.dailyPoints), after.dailyPoints === null ? '不限' : String(after.dailyPoints))
      if (passwordHash) details.push({ label: '登录', value: '重设了密码' })
    })
    deps.audit({ user: owner, ip }, 'team.member.update', id, { by: access?.memberId ?? owner.id, fields: Object.keys(patch), status: patch.status })
    if (access) log(access, { action: patch.status === 'disabled' ? '停用成员' : patch.status === 'active' ? '启用成员' : passwordHash ? '重设成员密码' : '改成员权限', kind: 'team', result: 'ok', details })
    return { member: visibleTo(access, oneMember(owner.id, id)) }
  }

  /* ---------------------------------------------------------------- 操作记录 */

  type LogInput = { action: string; kind?: TeamLogEntry['kind']; shop?: string; result: TeamLogResult; reason?: string; details?: Details; at?: number }
  function log(access: TeamAccess, input: LogInput) {
    const at = input.at ?? now()
    const reason = scrubSecrets(input.reason, 300)
    if (input.result === 'denied') {
      // 页面自动重试同一个没权限的操作，一分钟只记一条
      const same = db.prepare("SELECT 1 FROM team_logs WHERE owner_id = ? AND created_at >= ? AND member_id = ? AND action = ? AND result = 'denied' AND reason = ? LIMIT 1").get(access.ownerId, at - 60_000, access.memberId, input.action, reason)
      if (same) return
    }
    const details = (input.details ?? []).slice(0, 10).map((item) => ({ label: scrubSecrets(item.label, 40), value: scrubSecrets(item.value, 200) }))
    db.prepare('INSERT INTO team_logs (owner_id, member_id, member_name, role_name, action, kind, shop, result, reason, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      access.ownerId, access.memberId, access.name, access.roleName, input.action.slice(0, 80), input.kind ?? 'other', scrubSecrets(input.shop, 60), input.result, reason, JSON.stringify(details), at,
    )
  }

  /** 云端知道的店：给成员分店时存下的 */
  function knownShops(access: TeamAccess): TeamShop[] {
    const rows = db.prepare('SELECT shops FROM team_members WHERE owner_id = ? AND shops IS NOT NULL').all(access.ownerId) as Row[]
    return [...(access.shops ?? []), ...rows.flatMap((row) => shopsOf(row.shops) ?? [])]
  }
  /** 记录里写哪家店：以编号为准。只有名字、又和真的店同名的不认，免得冒充别的店 */
  function shopLabel(access: TeamAccess, key: string, name: string) {
    const known = knownShops(access)
    const hit = key ? known.find((shop) => shop.key === key) : undefined
    if (hit) return hit.name
    return name && !known.some((shop) => shop.name === name || shop.key === name) ? name : key
  }

  /** 按规则记一条：规则没有 log 的是只读，不记 */
  function logRule(access: TeamAccess | null, rule: TeamRule | null, args: unknown, result: TeamLogResult, reason = '') {
    if (!access || !rule?.log) return
    const info = describeArgs(args)
    log(access, { action: rule.log, kind: rule.features?.[0] ?? 'other', shop: shopLabel(access, info.shopKey, info.shopName), result, reason, details: info.details })
  }

  function logs(owner: UserRow, access: TeamAccess | null, query: TeamLogQuery | Record<string, unknown>): TeamLogPage {
    assertManager(access)
    const q = query as Record<string, unknown>
    const days = Math.min(180, Math.max(0, Math.floor(Number(q.days) || 0)))
    const where = ['owner_id = ?', 'created_at >= ?']
    // 1 天 = 今天（北京时间）
    const values: Array<string | number> = [owner.id, days ? dayStart() - (days - 1) * DAY : now() - LOG_KEEP_MS]
    for (const [key, column] of [['memberId', 'member_id'], ['kind', 'kind'], ['shop', 'shop']] as const) {
      if (!q[key]) continue
      where.push(`${column} = ?`)
      values.push(String(q[key]))
    }
    if (access?.shops) {
      // 说不清是哪家店的，只能看自己的
      where.push(`(member_id = ? OR shop IN (${access.shops.map(() => '?, ?').join(', ')}))`)
      values.push(access.memberId, ...access.shops.flatMap((shop) => [shop.name, shop.key]))
    }
    const counts: TeamLogPage['counts'] = { all: 0, ok: 0, denied: 0, failed: 0 }
    for (const row of db.prepare(`SELECT result, COUNT(*) AS n FROM team_logs WHERE ${where.join(' AND ')} GROUP BY result`).all(...values) as Row[]) {
      counts[row.result as TeamLogResult] = Number(row.n)
      counts.all += Number(row.n)
    }
    const result = (['ok', 'denied', 'failed'] as const).find((item) => item === q.result)
    if (result) {
      where.push('result = ?')
      values.push(result)
    }
    const page = Math.max(1, Math.floor(Number(q.page) || 1))
    const rows = db.prepare(`SELECT * FROM team_logs WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(...values, LOG_PAGE_SIZE, (page - 1) * LOG_PAGE_SIZE) as Row[]
    return {
      items: rows.map((row) => ({
        id: Number(row.id),
        at: Number(row.created_at),
        memberId: String(row.member_id),
        memberName: String(row.member_name),
        roleName: String(row.role_name),
        action: String(row.action),
        kind: row.kind as TeamLogEntry['kind'],
        shop: String(row.shop),
        result: row.result as TeamLogResult,
        reason: String(row.reason),
        details: parseJson<Details>(row.details, []),
      })),
      total: result ? counts[result] : counts.all,
      page,
      pageSize: LOG_PAGE_SIZE,
      counts,
    }
  }

  const reported = new Map<string, { since: number; count: number }>()
  /** 成员电脑端补记本机操作：只收自己的，名字、角色、文字、店名都由云端定。guarded：是不是会检查权限的新版电脑端 */
  function report(access: TeamAccess | null, input: { entries?: unknown }, guarded: boolean) {
    if (!access) return {}
    if (!guarded) throw forbidden('只有电脑端能补记操作')
    const entries = Array.isArray(input?.entries) ? input.entries.slice(0, 100) : []
    const t = now()
    const last = reported.get(access.memberId)
    const used = last && t - last.since < HOUR ? last : { since: t, count: 0 }
    if (used.count + entries.length > REPORT_PER_HOUR) throw new CloudError('RATE_LIMITED', '补记的操作太多，稍后再传', 429)
    reported.set(access.memberId, { ...used, count: used.count + entries.length })
    transaction(db, () => {
      for (const entry of entries as Row[]) {
        const channel = String(entry?.channel ?? '')
        const rule = ipcRule(channel)
        const result = (['ok', 'denied', 'failed'] as const).find((item) => item === entry?.result)
        const at = Math.min(t, Math.floor(Number(entry?.at)))
        if (!rule?.log || !result || !(at >= t - REPORT_KEEP_MS)) continue
        // 他没有这个权限，就不可能做成
        if (result === 'ok' && !checkIpc(access, channel).ok) continue
        const shop = (access.shops ?? knownShops(access)).find((item) => item.key === entry.shop)?.name
        log(access, { action: rule.log, kind: rule.features?.[0] ?? 'other', shop, result, reason: String(entry.reason ?? ''), details: [{ label: '来源', value: '电脑补记' }], at })
      }
    })
    return {}
  }

  /* ---------------------------------------------------------------- 提交给店主批 */

  function expireRequests() {
    db.prepare("UPDATE team_requests SET status = 'expired', reason = '7 天没有处理，已过期' WHERE status = 'waiting' AND created_at < ?").run(now() - TEAM_REQUEST_TTL_MS)
  }
  const requestRow = (ownerId: string, id: string) => db.prepare('SELECT r.*, m.name AS member_name FROM team_requests r LEFT JOIN team_members m ON m.user_id = r.member_id WHERE r.owner_id = ? AND r.id = ?').get(ownerId, id) as Row | undefined
  const shopsOfRequest = (row: Row) => parseJson<StoredSnapshot>(row.snapshot, NO_SNAPSHOT).shops
  /** 只看部分店的人，能不能看到这些店 */
  const seesShops = (access: TeamAccess | null, shops: string[] | null) => !access?.shops || Boolean(shops?.every((key) => access.shops!.some((shop) => shop.key === key)))
  const toRequest = (row: Row, access: TeamAccess | null): TeamRequest => ({
    id: String(row.id),
    memberId: String(row.member_id),
    memberName: String(row.member_name ?? ''),
    ns: String(row.ns),
    method: String(row.method),
    summary: String(row.summary),
    details: parseJson<Details>(row.details, []),
    shop: seesShops(access, shopsOfRequest(row)) ? String(row.shop) : '',
    status: row.status as TeamRequestStatus,
    reason: String(row.reason),
    createdAt: Number(row.created_at),
    decidedAt: row.decided_at === null ? null : Number(row.decided_at),
  })
  const hashOf = (snapshot: Snapshot) => sha256(JSON.stringify(Object.entries(snapshot.stamps).sort()))

  /** 能不能批这一条：店主都能；成员要有「批准」+ 这个操作本身的权限 + 能看这家店，而且不能批自己的 */
  function canDecide(access: TeamAccess | null, row: Row): TeamCheck {
    if (!access) return { ok: true }
    if (String(row.member_id) === access.memberId) return { ok: false, reason: '不能批自己提交的，请等店主处理' }
    if (!canSwitch(access, 'approve')) return checkTeamRule(access, { switches: ['approve'] })
    if (!seesShops(access, shopsOfRequest(row))) return { ok: false, reason: '这条可能涉及你看不到的店铺，请等店主处理' }
    return checkRelay(access, String(row.ns), String(row.method), parseJson<unknown[]>(row.args, []))
  }

  function requests(owner: UserRow, access: TeamAccess | null, status?: unknown): { requests: TeamRequest[] } {
    expireRequests()
    const wanted = (['waiting', 'approved', 'rejected', 'failed', 'expired'] as const).find((item) => item === status)
    const rows = db
      .prepare(`SELECT r.*, m.name AS member_name FROM team_requests r LEFT JOIN team_members m ON m.user_id = r.member_id WHERE r.owner_id = ?${wanted ? ' AND r.status = ?' : ''} ORDER BY r.created_at DESC, r.id LIMIT 200`)
      .all(owner.id, ...(wanted ? [wanted] : [])) as Row[]
    return { requests: rows.filter((row) => !access || String(row.member_id) === access.memberId || canDecide(access, row).ok).map((row) => toRequest(row, access)) }
  }

  async function submitRequest(access: TeamAccess | null, input: { ns?: unknown; method?: unknown; args?: unknown }, run: TeamRunner): Promise<{ request: TeamRequest }> {
    if (!access) throw badRequest('店主可以直接操作，不用提交')
    const ns = String(input?.ns ?? '')
    const method = String(input?.method ?? '')
    const sent = Array.isArray(input?.args) ? input.args : []
    const rule = relayRule(ns, method, sent)
    const kind = Object.hasOwn(REQUEST_KINDS, `${ns}.${method}`) ? REQUEST_KINDS[`${ns}.${method}`] : null
    if (!rule?.requestable || !kind || !relayAllows(ns, method)) throw forbidden('这个操作不能提交给店主批')
    if (rule.features?.length && !rule.features.some((feature) => canFeature(access, feature))) throw forbidden('你看不到这些内容，不能提交')
    const view = checkRelay(access, kind.view.ns, kind.view.method, kind.view.args)
    if (!view.ok) throw forbidden(view.reason)
    // 存去重、检查过的参数，批准时执行的就是它
    const args = kind.clean(sent)
    const argsJson = JSON.stringify(args)
    if (argsJson.length > MAX_REQUEST_ARGS) throw badRequest('提交的内容太大')
    // 用成员自己的身份读：电脑按店铺过滤后还在的，才是他能看的
    const snapshot = kind.snapshot(await run(access, kind.view.ns, kind.view.method, kind.view.args), args)
    // 到底是哪家店，要以店主身份读才准（成员那份会隐去别的店）
    const list = await run(null, kind.view.ns, kind.view.method, kind.view.args)
    const full = kind.snapshot(list, args)
    const stored: StoredSnapshot = { hash: hashOf(snapshot), shops: full.shops?.map((shop) => shop.key) ?? null }
    if (hashOf(full) !== stored.hash) throw new CloudError('CONFLICT', '内容刚被改过，请重新提交', 409)
    const warnings = (await kind.check?.((name, input) => run(null, ns, name, input), list, args)) ?? []
    const shop = scrubSecrets(full.shops?.map((item) => item.name).join('、'), 60)
    expireRequests()
    const id = `q_${randomUUID().replace(/-/g, '')}`
    const saved = transaction(db, () => {
      const waiting = db.prepare("SELECT id, ns, method, args, snapshot FROM team_requests WHERE owner_id = ? AND member_id = ? AND status = 'waiting'").all(access.ownerId, access.memberId) as Row[]
      const same = waiting.find((row) => row.ns === ns && row.method === method && row.args === argsJson && parseJson<StoredSnapshot>(row.snapshot, NO_SNAPSHOT).hash === stored.hash)
      if (same) return String(same.id)
      if (waiting.length >= MAX_WAITING_REQUESTS) throw new CloudError('RATE_LIMITED', `还有 ${waiting.length} 条在等店主处理，先等一等`, 429)
      db.prepare("INSERT INTO team_requests (id, owner_id, member_id, ns, method, args, snapshot, summary, details, shop, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?)").run(id, access.ownerId, access.memberId, ns, method, argsJson, JSON.stringify(stored), snapshot.summary, JSON.stringify([...snapshot.details, ...warnings]), shop, now())
      log(access, { action: '提交给店主批', kind: rule.features?.[0] ?? 'other', shop, result: 'ok', details: [{ label: '内容', value: snapshot.summary }, ...snapshot.details, ...warnings] })
      return id
    })
    return { request: toRequest(requestRow(access.ownerId, saved)!, access) }
  }

  /** 批准 / 不批。先把状态从「等待」改掉再执行：同时点两次也只执行一次 */
  async function decideRequest(owner: UserRow, access: TeamAccess | null, id: string, approve: boolean, reasonInput: unknown, run: TeamRunner): Promise<{ request: TeamRequest }> {
    expireRequests()
    const row = requestRow(owner.id, id)
    if (!row) throw notFound('这条申请不存在')
    const allowed = canDecide(access, row)
    if (!allowed.ok) throw new CloudError('FORBIDDEN', allowed.reason, 403, { reason: 'team_denied', missing: allowed.missing, feature: allowed.feature })
    if (approve) {
      const submitter = repo.getUserById(String(row.member_id))
      if (!submitter || submitter.status !== 'active' || !memberRow(submitter.id)) throw new CloudError('CONFLICT', '提交的人已停用，不能批准', 409)
    }
    const reason = scrubSecrets(reasonInput, 200)
    const decidedBy = access?.memberId ?? owner.id
    const claimed = Number(db.prepare("UPDATE team_requests SET status = ?, reason = ?, decided_by = ?, decided_at = ? WHERE id = ? AND owner_id = ? AND status = 'waiting'").run(approve ? 'approved' : 'rejected', reason, decidedBy, now(), id, owner.id).changes) === 1
    if (!claimed) throw new CloudError('CONFLICT', row.status === 'expired' ? '这条申请已过期，请让他重新提交' : '这条申请已经处理过了', 409)

    const rule = relayRule(String(row.ns), String(row.method), parseJson<unknown[]>(row.args, []))
    const byName = access ? access.name : '店主'
    const finish = (result: TeamLogResult, why: string) => {
      db.prepare('UPDATE team_requests SET finished_at = ? WHERE id = ?').run(now(), id)
      const details: Details = [{ label: '内容', value: String(row.summary) }, { label: approve ? '批准人' : '处理人', value: byName }]
      const member = memberRow(String(row.member_id))
      const kind = rule?.features?.[0] ?? 'other'
      if (member) log(toAccess(member), { action: approve ? rule?.log || '执行批准的操作' : '申请没有通过', kind, shop: String(row.shop), result: approve ? result : 'denied', reason: why, details })
      if (access) log(access, { action: approve ? '批准成员的申请' : '不批成员的申请', kind, shop: String(row.shop), result, reason: why, details: [{ label: '提交人', value: String(row.member_name ?? '') }, details[0]] })
      deps.audit({ user: owner, ip: '' }, approve ? 'team.request.approve' : 'team.request.reject', id, { by: decidedBy, result })
    }
    const fail = (why: string) => {
      db.prepare("UPDATE team_requests SET status = 'failed', reason = ? WHERE id = ?").run(scrubSecrets(why, 300), id)
      finish('failed', why)
    }
    if (!approve) {
      finish('ok', reason)
      return { request: toRequest(requestRow(owner.id, id)!, access) }
    }

    const args = parseJson<unknown[]>(row.args, [])
    const kind = REQUEST_KINDS[`${row.ns}.${row.method}`]
    // 还没执行就办不下去（电脑不在线、版本旧）：放回等待，等会儿再批
    const putBack = () => db.prepare("UPDATE team_requests SET status = 'waiting', reason = '', decided_by = NULL, decided_at = NULL WHERE id = ?").run(id)
    let list: unknown
    try {
      if (!kind) throw new CloudError('CONFLICT', '这个操作不能提交给店主批', 409)
      list = await run(null, kind.view.ns, kind.view.method, kind.view.args)
    } catch (error) {
      putBack()
      throw error
    }
    let latest: Snapshot
    try {
      latest = kind.snapshot(list, args)
      if (!seesShops(access, latest.shops?.map((shop) => shop.key) ?? null)) throw new CloudError('FORBIDDEN', '这条可能涉及你看不到的店铺，请等店主处理', 403)
    } catch (error) {
      if ((error as CloudError).status === 403 || ((error as CloudError).details as { reason?: string } | undefined)?.reason === 'desktop_outdated') putBack()
      else fail((error as Error).message)
      throw error
    }
    try {
      if (hashOf(latest) !== parseJson<StoredSnapshot>(row.snapshot, NO_SNAPSHOT).hash) throw new CloudError('CONFLICT', '提交以后内容改过了，请让他重新提交', 409)
    } catch (error) {
      fail((error as Error).message)
      throw error
    }
    try {
      // 指纹一起交给电脑，执行前再比一次：核对以后又改的也拦得住
      const why = kind.failure(await run(null, String(row.ns), String(row.method), args, { stamps: latest.stamps }))
      if (why) fail(why)
      else finish('ok', '')
    } catch (error) {
      fail((error as Error).message || '执行失败')
    }
    return { request: toRequest(requestRow(owner.id, id)!, access) }
  }

  /** 服务器启动时：批准后还没执行完就断了的，标成失败。不知道发没发出去，不能自动重发 */
  function recoverRequests() {
    const why = '服务器中断，没有执行完。请先到「视频发布」看有没有发出去，没有再重新提交'
    for (const row of db.prepare("SELECT * FROM team_requests WHERE status = 'approved' AND finished_at IS NULL").all() as Row[]) {
      db.prepare("UPDATE team_requests SET status = 'failed', reason = ?, finished_at = ? WHERE id = ?").run(why, now(), String(row.id))
      const member = memberRow(String(row.member_id))
      const rule = relayRule(String(row.ns), String(row.method), parseJson<unknown[]>(row.args, []))
      if (member) log(toAccess(member), { action: rule?.log || '执行批准的操作', kind: rule?.features?.[0] ?? 'other', shop: String(row.shop), result: 'failed', reason: why, details: [{ label: '内容', value: String(row.summary) }] })
    }
  }

  /** 定时清理：操作记录留 180 天，过期的申请标成过期 */
  function sweep() {
    db.prepare('DELETE FROM team_logs WHERE created_at < ?').run(now() - LOG_KEEP_MS)
    expireRequests()
  }

  return { identify, accessOf, recoverRequests, ownerOf, isMember, me, overview, addMember, patchMember, addRole, saveRole, removeRole, log, logRule, logs, report, requests, submitRequest, decideRequest, sweep }
}

export type TeamService = ReturnType<typeof createTeamService>
