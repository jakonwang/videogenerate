/**
 * 投放数据覆盖：重新授权只勾了部分广告账户时，没勾的店要提醒、不算进合计（不然看起来像下滑）。
 * 运行：npx tsx test/ad-coverage.smoke.ts
 */
import assert from 'node:assert/strict'
import { adCoverageText, computeAdCoverage } from '../src/shared/adCoverage'
import { computeOverview } from '../src/shared/overviewReport'

const HOUR = 3_600_000
const now = Date.UTC(2026, 11, 18, 14, 0)
const binding = (connectionId: string, advertiserId: string, storeName: string) => ({ connectionId, advertiserId, advertiserName: advertiserId, storeName, active: true })

// 新授权 new 只有 LUMÉE；ARUAGEMSVN、Beautystrap 挂在失效的旧授权 old 上；qiaotian 30 天没数据
const base = {
  now,
  today: '2026-12-18',
  connections: [{ id: 'old', state: 'error' }, { id: 'new', state: 'connected', expiresAt: now + HOUR }],
  bindings: [binding('old', 'A', 'ARUAGEMSVN'), binding('old', 'B', 'Beautystrap'), binding('old', 'L', 'LUMÉE JEWELRY'), binding('new', 'L', 'LUMÉE JEWELRY'), binding('old', 'Q', 'qiaotian')],
  lastDateByAdvertiser: new Map([['A', '2026-12-12'], ['B', '2026-12-12'], ['L', '2026-12-17']]),
  lastSyncAt: now - 2 * HOUR,
}
const coverage = computeAdCoverage(base)
assert.deepEqual(coverage.missing.map((item) => [item.storeName, item.reason, item.lastDataDate]), [['ARUAGEMSVN', 'not_authorized', '2026-12-12'], ['Beautystrap', 'not_authorized', '2026-12-12']])
assert.equal(coverage.authExpired, false)
assert.equal(coverage.syncStale, false)
assert.match(adCoverageText(coverage, now), /投放数据 ARUAGEMSVN、Beautystrap 停在 12-12：这些店不在现在的 TikTok 授权里/)
// 比最新数据早两周以上就停了的店不提（多半是不投了）
assert.equal(computeAdCoverage({ ...base, lastDateByAdvertiser: new Map([['Q', '2026-11-19'], ['L', '2026-12-17']]) }).missing.length, 0)

// 重新授权过、记下了 TikTok 给了什么：没给的 → not_granted；给了但读店铺失败 → store_error
const scanned = computeAdCoverage({ ...base, connections: [{ id: 'old', state: 'error' }, { id: 'new', state: 'connected', expiresAt: now + HOUR, advertiserScan: { at: Date.UTC(2026, 11, 18, 8), items: [{ advertiserId: 'L', advertiserName: 'LUMÉE JEWELRY', stores: 1 }, { advertiserId: 'B', advertiserName: 'Beautystrap', stores: 0, error: 'store list failed' }] } }] })
assert.deepEqual(scanned.missing.map((item) => [item.storeName, item.reason]), [['ARUAGEMSVN', 'not_granted'], ['Beautystrap', 'store_error']])
const scannedText = adCoverageText(scanned, now)
assert.match(scannedText, /ARUAGEMSVN 停在 12-12：12-18 授权时 TikTok 只给了 LUMÉE JEWELRY、Beautystrap，没有这些店的广告账户/)
assert.match(scannedText, /Beautystrap 停在 12-12：TikTok 给了这些广告账户，但读店铺时出错（store list failed）/)

// 在授权里、但比别的店落后 2 天以上：同步一直失败
const stale = computeAdCoverage({ ...base, bindings: [binding('new', 'A', 'ARUAGEMSVN'), binding('new', 'L', 'LUMÉE JEWELRY')] })
assert.deepEqual(stale.missing.map((item) => [item.storeName, item.reason]), [['ARUAGEMSVN', 'stale']])
// 只落后 1 天不算（时区、当天还没出）
assert.equal(computeAdCoverage({ ...base, bindings: [binding('new', 'A', 'ARUAGEMSVN'), binding('new', 'L', 'LUMÉE JEWELRY')], lastDateByAdvertiser: new Map([['A', '2026-12-16'], ['L', '2026-12-17']]) }).missing.length, 0)

// 授权过期：过期后再没同步进数据、而且超过 36 小时才算；能自动续期的不报
const expired = computeAdCoverage({ ...base, connections: [{ id: 'new', state: 'connected', expiresAt: now - 20 * HOUR }], lastSyncAt: now - 40 * HOUR })
assert.equal(expired.authExpired, true)
assert.equal(expired.syncStale, true)
assert.equal(computeAdCoverage({ ...base, connections: [{ id: 'new', state: 'connected', expiresAt: now - 20 * HOUR }], lastSyncAt: now - 2 * HOUR }).authExpired, false)

// 首页：有店没同步时，风险雷达第一条说这件事，投放卡片写「不含 N 个没同步的店」
const totals = (revenue: number) => ({ spend: revenue / 4, revenue, orders: 10 })
const report = computeOverview({
  rangeDays: 7,
  now,
  content: { items: [], reviews: [], feedback: [], pendingReviews: 0 },
  ads: { currency: 'VND', current: totals(60_000_000), previous: totals(62_000_000), campaigns: [], pendingActions: 0, coverage },
} as never)
assert.equal(report.problems[0]!.id, 'ads.coverage')
assert.match(report.problems[0]!.title, /2 个店的投放数据没在同步/)
assert.equal(report.kpis.find((kpi) => kpi.key === 'gmv')!.warn, '不含 2 个店')
console.log('ad-coverage smoke ok')
