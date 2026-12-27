/**
 * 这台电脑现在算谁在用：只有纯判断，文件和联网在 cloudLicense.ts。
 *
 * 原则：本机文件只能让权限变小，不能变大。文件里写着成员就按成员；要当店主，必须有服务器确认过的记录，
 * 或者是旧版本留下的店主登录（云端签过名、又没有成员标记的令牌）。都没有就是「身份未确认」，联网确认一次才能用。
 */
import type { TeamAccess, TeamMe } from '../../shared/cloud/team'
import type { CloudUser, EntitlementTokenPayload } from '../../shared/cloud/types'

/** 成员断网最多还能用多久 */
export const MEMBER_OFFLINE_MS = 2 * 60 * 60 * 1000
/** 联网时多久更新一次权限 */
export const MEMBER_REFRESH_MS = 5 * 60 * 1000
const CLOCK_SKEW_MS = 5 * 60 * 1000
/** 服务器确认过身份后，登录状态文件写上这个；旧版本的文件没有 */
export const SESSION_FORMAT = 2

export type SavedTeam = {
  access: TeamAccess | null
  dataUserId: string
  confirmedAt: number
  /** 成员这次从什么时候开始在这台电脑上用 */
  since: number
  /** 上次确认以后软件开着的时间：把系统时间往回调也照样累计 */
  offlineMs: number
}
export type SavedSession = { format?: number; user: Pick<CloudUser, 'id' | 'role'> | null; team?: SavedTeam; lastSeenAt: number; /** 从没拿到过令牌（没买会员）；有令牌但对不上的不算 */ tokenMissing?: boolean }
/**
 * 成员用过这台电脑、店主还没重新登录：退出登录、删掉登录状态也不会变回店主。
 * 只有 dataUserId 这个店主能解开；文件坏了为空，看 mayUse
 */
export type TeamLock = { userId: string; dataUserId: string; since: number }

export type BlockedReason = 'signed_out' | 'identity_unconfirmed' | 'offline_too_long' | 'other_shop'
export type Identity =
  | { kind: 'none' }
  | { kind: 'owner' }
  | { kind: 'member'; team: SavedTeam & { access: TeamAccess } }
  | { kind: 'blocked'; reason: BlockedReason }

export function resolveIdentity(input: {
  session: SavedSession | null
  /** 文件内容可信：是本机加密过的，或者这台电脑没有加密可用 */
  trusted: boolean
  /** 签名、机器码、账号都对得上的令牌（过期也算）；没有就 null */
  token: EntitlementTokenPayload | null
  lock: TeamLock | null
  now: number
}): Identity {
  const { session, trusted, token, lock, now } = input
  if (!session) return lock ? { kind: 'blocked', reason: 'signed_out' } : { kind: 'none' }
  const { team } = session
  if (team?.access) {
    if (lock?.dataUserId && lock.dataUserId !== team.dataUserId) return { kind: 'blocked', reason: 'other_shop' }
    const rolledBack = now < session.lastSeenAt - CLOCK_SKEW_MS
    if (rolledBack || Math.max(now - team.confirmedAt, team.offlineMs) > MEMBER_OFFLINE_MS) return { kind: 'blocked', reason: 'offline_too_long' }
    return { kind: 'member', team: team as SavedTeam & { access: TeamAccess } }
  }
  const unconfirmed: Identity = { kind: 'blocked', reason: 'identity_unconfirmed' }
  // 云端说了他是店主，但锁还在：不是这台电脑原来的店主
  if (lock && trusted && team && session.format === SESSION_FORMAT) return { kind: 'blocked', reason: 'other_shop' }
  if (!trusted || token?.own || lock) return unconfirmed
  if (session.format === SESSION_FORMAT) return team ? { kind: 'owner' } : unconfirmed
  // 旧版本留下的登录：令牌是云端给这个账号、这台电脑签的，没有成员标记；管理员账号不可能是成员。
  // 没买过会员的没有令牌：云端从来不让成员登录旧版本（teamGuard），成员也都是新建的账号，所以旧文件里的不会是成员
  if (token || (session.user && (session.user.role !== 'user' || session.tokenMissing))) return { kind: 'owner' }
  return unconfirmed
}

/**
 * 锁着的电脑，数据归 dataUserId 的人（店主本人，或他的成员）能不能用。
 * 锁坏了、没写归谁：只认这台电脑上同步过的店主；查不到就继续锁着
 */
export const mayUse = (lock: TeamLock | null, dataUserId: string, lastTenant: string | null) => !lock || Boolean(dataUserId) && dataUserId === (lock.dataUserId || lastTenant)

/** 服务器刚告诉我们是谁：算出要存的内容。旧云端不带 team，那时还没有成员 */
export function confirmTeam(input: { userId: string; team: TeamMe | undefined; before: SavedTeam | undefined; lock: TeamLock | null; now: number }): SavedTeam {
  const { userId, team, before, lock, now } = input
  // 已经知道是成员了，回话里却没有 team：不能因此变成店主
  if (!team && before?.access) return before
  const access = team?.access ?? null
  const since = !access ? now : before?.access?.memberId === access.memberId ? before.since : lock?.userId === userId ? lock.since : now
  return { access, dataUserId: team?.dataUserId || userId, confirmedAt: now, since, offlineMs: 0 }
}
