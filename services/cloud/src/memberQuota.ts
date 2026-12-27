import { normalizePermissions, type TeamAccess } from '../../../src/shared/cloud/team'
import type { CloudDb } from './db'
import { CloudError } from './security'

/** 店里共用的每日额度，单个成员每天最多用一半，一个人用不光；cap 是另外再设的上限。店主没设额度（0）时只看 cap */
export function memberShare(ownerLimit: number, cap = Infinity): number {
  return Math.min(cap, ownerLimit > 0 ? Math.max(1, Math.floor(ownerLimit / 2)) : Infinity)
}

/** 不用 429：电脑端会当成平台繁忙一直重试 */
export function assertMemberShare(used: number, share: number, what: string, unit = '次', need = 1) {
  if (used + need <= share) return
  throw new CloudError('FORBIDDEN', `你今天的${what}已用完（每人每天 ${unit === '元' ? `¥${share / 100}` : `${share} ${unit}`}），请明天再试或找店主`, 403, { reason: 'member_daily_calls', limit: share })
}

/** 成员今天用了几次：和 AI 代理的每日次数同一张表，记在成员自己名下 */
export function memberCalls(db: CloudDb, memberId: string, day: string, kind: string): number {
  const row = db.prepare('SELECT calls FROM ai_proxy_usage WHERE user_id = ? AND day = ? AND kind = ?').get(memberId, day, kind) as { calls: number } | undefined
  return Number(row?.calls ?? 0)
}

/** 没超就记一次，超了报错 */
export function takeMemberCall(db: CloudDb, memberId: string, day: string, kind: string, share: number, what: string) {
  assertMemberShare(memberCalls(db, memberId, day, kind), share, what)
  db.prepare('INSERT INTO ai_proxy_usage (user_id, day, kind, calls) VALUES (?, ?, ?, 1) ON CONFLICT (user_id, day, kind) DO UPDATE SET calls = calls + 1').run(memberId, day, kind)
}

/** 引擎子进程只报成员 id：只用来记次数，什么权限都没有 */
export const countOnlyActor = (ownerId: string, memberId: string): TeamAccess => ({
  ...normalizePermissions(null),
  manageMembers: false,
  memberId,
  name: '',
  ownerId,
  roleId: '',
  roleName: '',
  shops: [],
  dailyPoints: null,
})
