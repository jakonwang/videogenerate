/**
 * 停素材 / 恢复素材之后，到底成了没有：拿同步下来的素材状态自己核对（不联网）。
 * 以前这一步从来没跑起来，真停掉的也被记成「超时失败」，还占着锁挡住同计划的下一条。
 */
import type { GmvMaxRecommendation } from './types'

export type CreativeStatusRow = { campaignId: string; itemKey: string; /** 哪个商品下的；一条素材可能挂在好几个商品上 */ product?: string; statDate: string; status: string | null; cost: number; syncedAt: number }

const DAY_MS = 86_400_000
/** 写入之后至少看这么多个完整的天，才说它「没花钱了」或「还在花」 */
const SETTLE_DAYS = 3

const text = (value: unknown) => String(value ?? '').trim()

export function creativeIdsOf(payload: Record<string, unknown> | undefined): string[] {
  const list = Array.isArray(payload?.creativeIds) ? payload.creativeIds.map(text) : [text(payload?.creativeId), text(payload?.addCreativeId), text(payload?.removeCreativeId)]
  return [...new Set(list.filter(Boolean))]
}

/** 发出去了、但还没核对上的单向停 / 恢复 */
export function needsCreativeCheck(item: GmvMaxRecommendation) {
  return item.actionType === 'creative' && ['executed', 'failed'].includes(item.status) && Boolean(item.writeAttempted) && !item.platformStateVerified
    && ['ADD', 'REMOVE'].includes(text(item.actionPayload?.operation).toUpperCase()) && creativeIdsOf(item.actionPayload).length > 0
}

/** 写入之后同步到的最新状态都对上了才算成；没有写入之后的数就还不知道 */
export function creativeActionLanded(item: GmvMaxRecommendation, writtenAt: number, rows: CreativeStatusRow[]) {
  const remove = text(item.actionPayload?.operation).toUpperCase() === 'REMOVE'
  return creativeIdsOf(item.actionPayload).every((id) => {
    // 状态是同步那一刻的，不是那一天的：停掉以后没花费就没有新的日报，要看重新同步过的旧日报
    const latest = new Map<string, CreativeStatusRow>()
    for (const row of rows) {
      if (row.campaignId !== item.campaignId || row.itemKey !== id || row.syncedAt <= writtenAt || !text(row.status)) continue
      const old = latest.get(row.product || '')
      if (!old || row.statDate > old.statDate || (row.statDate === old.statDate && row.syncedAt > old.syncedAt)) latest.set(row.product || '', row)
    }
    return latest.size > 0 && [...latest.values()].every((row) => (text(row.status).toUpperCase() === 'EXCLUDED') === remove)
  })
}

/**
 * landed：状态对上了；idle：状态没写「已排除」，但这条素材之后一分钱没花（视频没了、没授权、计划关了），停的目的达到了；
 * missed：过了 3 个完整的天，停了还在花钱、恢复了还是排除，就是没成；unknown：还看不出来。
 */
export function creativeActionState(item: GmvMaxRecommendation, writtenAt: number, rows: CreativeStatusRow[], input: { now: number; /** 这个计划有花费的日子 */ campaignDays: string[]; campaignOff: boolean }): 'landed' | 'idle' | 'missed' | 'unknown' {
  if (creativeActionLanded(item, writtenAt, rows)) return 'landed'
  // 当天和第二天还可能有停之前的花费
  const from = new Date(writtenAt + 2 * DAY_MS).toISOString().slice(0, 10)
  const days = new Set(input.campaignDays.map((day) => day.slice(0, 10)).filter((day) => day >= from)).size
  if (input.now - writtenAt < (SETTLE_DAYS + 2) * DAY_MS) return 'unknown'
  const mine = rows.filter((row) => row.campaignId === item.campaignId && creativeIdsOf(item.actionPayload).includes(row.itemKey))
  if (text(item.actionPayload?.operation).toUpperCase() !== 'REMOVE') return days >= SETTLE_DAYS && mine.some((row) => row.syncedAt > writtenAt + SETTLE_DAYS * DAY_MS && text(row.status).toUpperCase() === 'EXCLUDED') ? 'missed' : 'unknown'
  if (mine.some((row) => row.statDate.slice(0, 10) >= from && row.cost > 0)) return days >= SETTLE_DAYS ? 'missed' : 'unknown'
  return days >= SETTLE_DAYS || input.campaignOff ? 'idle' : 'unknown'
}

/** 两条素材操作动的是不是同一批素材 */
export function sameCreatives(a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined) {
  const ids = new Set(creativeIdsOf(a))
  return creativeIdsOf(b).some((id) => ids.has(id))
}
