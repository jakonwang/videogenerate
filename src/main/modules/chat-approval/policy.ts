/** 手机审核：什么时候发、发几条、哪些动作要再确认。纯函数，不读写任何东西。 */
import type { ChatApprovalSettings } from '../../../shared/chatApproval'
import type { Action, Item, Risk, Row } from './types'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** 新消息先攒一分钟，免得同一批一条一条地响 */
export const GROUP_WAIT_MS = MINUTE
/** 一小时最多单独发几条，多出来的合成一条汇总 */
export const MAX_SINGLE_PER_HOUR = 6

type QuietHours = Pick<ChatApprovalSettings, 'quietFrom' | 'quietTo'>

/** 按电脑时间算；两个钟点一样 = 不设免打扰 */
export function isQuiet(settings: QuietHours, now: number): boolean {
  const { quietFrom: from, quietTo: to } = settings
  if (from === to) return false
  const hour = new Date(now).getHours()
  return from < to ? hour >= from && hour < to : hour >= from || hour < to
}

/** 这次免打扰几点结束；现在不在免打扰里就返回 now */
export function quietEndsAt(settings: QuietHours, now: number): number {
  if (!isQuiet(settings, now)) return now
  const end = new Date(now)
  end.setHours(settings.quietTo, 0, 0, 0)
  if (end.getTime() <= now) end.setDate(end.getDate() + 1)
  return end.getTime()
}

export function riskOf(item: Item, action: Action): Risk {
  return item.risk[action] || 'plain'
}

/**
 * 大概什么时候发出去的（Row 没有单独记发送时间，只能估）：
 * 还没处理的卡，最后一次改动基本就是发送那一下；处理过的卡，改动时间是处理时间，改用创建时间，
 * 免得店主早上连着处理几条旧消息，就把这一小时的名额占满。
 * 代价：昨晚攒的、今早才发又马上处理掉的不占名额，这时可能比 6 条多一点。
 */
function sentAt(row: Row): number | undefined {
  if (row.status === 'queued') return undefined
  if (row.status === 'sending') return row.updatedAt
  if (!row.messageId) return undefined // 没发出去就作废的不算
  return row.status === 'sent' ? row.updatedAt : row.createdAt
}

/** 急的先发，再看谁先过期，再看谁先来 */
function bySoonest(a: Row, b: Row): number {
  if (a.item.urgent !== b.item.urgent) return a.item.urgent ? -1 : 1
  const [left, right] = [a.item.expiresAt ?? Infinity, b.item.expiresAt ?? Infinity]
  return left === right ? a.createdAt - b.createdAt : left < right ? -1 : 1
}

/** 这一轮该发哪些：single 一条一张卡，digest 合成一条汇总（这些行仍然排着队，有名额了再单独发） */
export function pickToSend(rows: Row[], settings: ChatApprovalSettings, now: number): { single: Row[]; digest: Row[] } {
  const quiet = isQuiet(settings, now)
  const quietEnd = quietEndsAt(settings, now)
  const ready = rows
    .filter((row) => {
      const { urgent, expiresAt } = row.item
      if (row.status !== 'queued' || (row.nextTryAt ?? 0) > now) return false
      if (expiresAt !== undefined && expiresAt <= now) return false
      if (!urgent && now - row.createdAt < GROUP_WAIT_MS) return false
      return !quiet || urgent || (expiresAt !== undefined && expiresAt <= quietEnd)
    })
    .sort(bySoonest)
  const sent = rows.filter((row) => (sentAt(row) ?? -Infinity) > now - HOUR).length
  const room = Math.max(0, MAX_SINGLE_PER_HOUR - sent)
  return { single: ready.slice(0, room), digest: ready.slice(room) }
}
