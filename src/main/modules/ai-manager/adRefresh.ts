/**
 * 投放数据自动跟上：店长到点看店和每小时巡检都会来问一次「现在该不该同步」。
 * 数据已经到昨天就不动；失败每小时再试，连着失败 3 次改成每 3 小时一次，免得一直撞同一个错。
 */
import { aiManagerDayKey, type AiManagerAdSync } from '../../../shared/aiManager'

const HOUR = 3_600_000
export const AD_RETRY_MS = HOUR - 10 * 60_000
export const AD_RETRY_SLOW_MS = 3 * HOUR
/** 凌晨 TikTok 还在结算昨天的数，天亮后再补 */
export const AD_CATCH_UP_HOUR = 6

export function yesterdayOf(now: number) {
  const day = new Date(now)
  day.setHours(12, 0, 0, 0)
  day.setDate(day.getDate() - 1)
  return aiManagerDayKey(day.getTime())
}

export function adSyncDue(input: { now: number; dataThrough: string; last?: AiManagerAdSync | null; background: boolean }) {
  if (input.dataThrough && input.dataThrough >= yesterdayOf(input.now)) return false
  // 你点「看店」或到点看店：马上试；后台补同步要隔一段时间
  if (!input.background) return true
  if (new Date(input.now).getHours() < AD_CATCH_UP_HOUR) return false
  if (!input.last) return true
  const wait = (input.last.fails || 0) >= 3 ? AD_RETRY_SLOW_MS : AD_RETRY_MS
  return input.now - input.last.at >= wait
}

/** 同步失败的原因，说成人话 */
export function adSyncErrorText(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || '')
  if (/GMV_MAX_AUTH_EXPIRED|authorization is required|UnauthorizedError|invalid_grant|invalid_token/i.test(message)) return 'TikTok 不再认这个授权，需要重新授权'
  if (/auth service unavailable|ECONN|ETIMEDOUT|ENOTFOUND|fetch failed|network|timed? ?out|socket|\b50[234]\b/i.test(message)) return '连不上 TikTok，可能是网络或 TikTok 那边临时出错'
  return message.slice(0, 160) || '同步失败'
}
