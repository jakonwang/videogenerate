/**
 * 投放数据覆盖：哪些店的投放数据没在同步。
 *
 * 常见原因：重新授权 TikTok 时只勾了部分广告账户，没勾的店还挂在已经失效的旧授权上，
 * 同步时会被悄悄跳过；或者某个广告账户同步一直失败。少了店之后合计会「下滑」，其实是少算了。
 */
export type AdCoverageReason = 'not_authorized' | 'stale'
export type AdCoverageStore = {
  advertiserId: string
  advertiserName: string
  storeName: string
  reason: AdCoverageReason
  /** 这个店最后一天有数据的日期（YYYY-MM-DD） */
  lastDataDate: string
}
export type AdCoverage = {
  /** 最近 30 天有过数据、现在却没在同步的店 */
  missing: AdCoverageStore[]
  /** 最后一次成功写入投放数据的时间 */
  lastSyncAt?: number
  /** 超过 36 小时没同步到任何投放数据 */
  syncStale: boolean
  /** 现在能用的授权都过期了 */
  authExpired: boolean
}

export type AdCoverageInput = {
  now: number
  /** 店铺所在日期（本机日期） */
  today: string
  connections: Array<{ id: string; state: string; expiresAt?: number }>
  bindings: Array<{ connectionId: string; advertiserId: string; advertiserName: string; storeName: string; active: boolean }>
  /** 每个广告账户最近 30 天最后一天有数据的日期 */
  lastDateByAdvertiser: Map<string, string>
  lastSyncAt?: number
}

const STALE_SYNC_MS = 36 * 3_600_000

const shift = (day: string, days: number) => {
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(Date.UTC(y!, m! - 1, d! + days))
  return date.toISOString().slice(0, 10)
}

export function computeAdCoverage(input: AdCoverageInput): AdCoverage {
  const connected = new Set(input.connections.filter((item) => item.state === 'connected').map((item) => item.id))
  const live = input.connections.filter((item) => item.state === 'connected')
  const latestExpiry = Math.max(0, ...live.map((item) => Number(item.expiresAt) || 0))
  // 授权都过了期，而且过期以后再没同步进数据（能自动续期的不算）
  const authExpired = live.length > 0 && live.every((item) => Number(item.expiresAt) > 0 && Number(item.expiresAt) < input.now)
    && (!input.lastSyncAt || input.lastSyncAt < latestExpiry)
    // 授权会自动续期：只有同时很久没同步进数据，才当成真的过期
    && (!input.lastSyncAt || input.now - input.lastSyncAt > STALE_SYNC_MS)
  const newest = [...input.lastDateByAdvertiser.values()].sort().pop() || ''
  const byAdvertiser = new Map<string, { advertiserName: string; storeName: string; authorized: boolean }>()
  for (const binding of input.bindings) {
    if (!binding.active) continue
    const entry = byAdvertiser.get(binding.advertiserId) || { advertiserName: binding.advertiserName, storeName: binding.storeName, authorized: false }
    if (connected.has(binding.connectionId)) {
      entry.authorized = true
      // 用现在授权里的名字（店铺可能改过名）
      entry.storeName = binding.storeName
      entry.advertiserName = binding.advertiserName
    }
    byAdvertiser.set(binding.advertiserId, entry)
  }
  const missing: AdCoverageStore[] = []
  for (const [advertiserId, entry] of byAdvertiser) {
    const last = input.lastDateByAdvertiser.get(advertiserId)
    // 最近 30 天都没数据、或比最新数据早两周以上就停了的店不提（多半是不投了，不是授权问题）
    if (!last || (newest && last < shift(newest, -14))) continue
    if (!entry.authorized) {
      missing.push({ advertiserId, advertiserName: entry.advertiserName, storeName: entry.storeName, reason: 'not_authorized', lastDataDate: last })
    } else if (newest && last < shift(newest, -1)) {
      // 别的店都有更新的数据，只有它停了：这个账户同步一直失败
      missing.push({ advertiserId, advertiserName: entry.advertiserName, storeName: entry.storeName, reason: 'stale', lastDataDate: last })
    }
  }
  missing.sort((a, b) => a.lastDataDate.localeCompare(b.lastDataDate) || a.storeName.localeCompare(b.storeName))
  const syncStale = Boolean(input.lastSyncAt && input.now - input.lastSyncAt > STALE_SYNC_MS)
  return { missing, lastSyncAt: input.lastSyncAt, syncStale, authExpired }
}

/** 一句话：哪些店停在哪天，该怎么做 */
export function adCoverageText(coverage: AdCoverage, now = Date.now()) {
  // 按停的日期分组：「A、B 停在 12-12，C 停在 12-10」
  const names = (items: AdCoverageStore[]) => {
    const byDay = new Map<string, string[]>()
    for (const item of items) byDay.set(item.lastDataDate, [...(byDay.get(item.lastDataDate) || []), item.storeName])
    return [...byDay].map(([day, stores]) => `${stores.slice(0, 4).join('、')}${stores.length > 4 ? ` 等 ${stores.length} 个店` : ''} 停在 ${day.slice(5)}`).join('，')
  }
  const out: string[] = []
  const notAuth = coverage.missing.filter((item) => item.reason === 'not_authorized')
  const stale = coverage.missing.filter((item) => item.reason === 'stale')
  if (notAuth.length) out.push(`投放数据 ${names(notAuth)}：这些店不在现在的 TikTok 授权里，重新授权时把它们的广告账户也勾上`)
  if (stale.length) out.push(`投放数据 ${names(stale)}：这些广告账户一直同步失败`)
  if (coverage.authExpired) out.push('TikTok 投放授权已过期，要重新授权才能继续同步')
  else if (coverage.syncStale && coverage.lastSyncAt) out.push(`投放数据 ${Math.floor((now - coverage.lastSyncAt) / 86_400_000) || 1} 天多没同步了`)
  return out.join('；')
}
