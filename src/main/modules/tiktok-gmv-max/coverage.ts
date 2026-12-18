/** 投放数据覆盖：哪些店没在同步（首页、AI 店长、GMV MAX 页共用；1 分钟内复用） */
import { computeAdCoverage, type AdCoverage } from '../../../shared/adCoverage'
import { gmvMaxRepo } from './sqlite'

const DAY = 86_400_000
const localDay = (time: number) => {
  const date = new Date(time)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

let cache: { at: number; value: AdCoverage } | null = null

export function readAdCoverage(now = Date.now()): AdCoverage {
  if (cache && now - cache.at < 60_000) return cache.value
  const { lastDateByAdvertiser, lastSyncAt } = gmvMaxRepo.metricCoverage(localDay(now - 30 * DAY))
  const value = computeAdCoverage({
    now,
    today: localDay(now),
    connections: gmvMaxRepo.listConnections(),
    bindings: gmvMaxRepo.listBindings(),
    lastDateByAdvertiser,
    lastSyncAt,
  })
  cache = { at: now, value }
  return value
}

/** 同步、改授权之后调一下，马上按新数据算 */
export function invalidateAdCoverage() {
  cache = null
}
