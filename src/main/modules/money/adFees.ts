/**
 * 广告实际多扣的：平台从店铺余额扣的广告费，比投放后台的花费多一截（税费等）。
 * 每家投放店算一个倍数（1.1 = 后台花 100、实际扣 110），保本线和投放利润都按它算。
 *   这家店扣款单算得出 → 用自己的；中间缺数据 → 沿用上次的；从没算出过 → 同币种别家的平均；都没有 → 1，不猜。
 */
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { adFeeRate, type RealAdPay } from '../../../shared/realProfit'
import { shiftDate, zonedDate } from '../../../shared/sellerInventory'

type Reader = { prepare(sql: string): { all(...params: unknown[]): unknown[] } }

const all = <T>(db: Reader | null, sql: string, ...params: unknown[]): T[] => (db ? db.prepare(sql).all(...params) as T[] : [])
const has = (db: Reader | null, table: string) => all(db, 'SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?', 'table', table).length > 0

/** 当地某天零点对应的时间 */
export function dayStart(date: string, timeZone: string) {
  const utc = Date.parse(`${date}T00:00:00Z`)
  const local = new Date(utc).toLocaleString('sv-SE', { timeZone })
  return utc - (Date.parse(`${local.replace(' ', 'T')}Z`) - utc)
}

export type AdDay = { product: number; live: number; credit: number; syncedAt: number }
export function readAds(db: Reader | null, from: string) {
  const byStore = new Map<string, Map<string, AdDay>>()
  if (!has(db, 'gmv_metrics')) return byStore
  // 两种 GMV Max 都在这张表里：商品和直播。net_cost 去掉了广告券抵的，和店铺余额实际扣款更对得上；旧数据没有这个数就用 cost
  for (const row of all<{ day: string; storeId: string; live: number; cost: number; net: number; syncedAt: number }>(db, `
    SELECT substr(stat_date, 1, 10) AS day, json_extract(payload, '$.storeId') AS storeId, json_extract(payload, '$.campaignType') = 'LIVE' AS live,
      SUM(CAST(json_extract(payload, '$.cost') AS REAL)) AS cost,
      SUM(CAST(COALESCE(json_extract(payload, '$.raw.metrics.net_cost'), json_extract(payload, '$.cost')) AS REAL)) AS net, MAX(synced_at) AS syncedAt
    FROM gmv_metrics WHERE substr(stat_date, 1, 10) >= ? GROUP BY 1, 2, 3`, from)) {
    const store = byStore.get(row.storeId) || new Map<string, AdDay>()
    const day = store.get(row.day) || { product: 0, live: 0, credit: 0, syncedAt: 0 }
    if (row.live) day.live += Number(row.net) || 0
    else day.product += Number(row.net) || 0
    day.credit += (Number(row.cost) || 0) - (Number(row.net) || 0)
    day.syncedAt = Math.max(day.syncedAt, Number(row.syncedAt) || 0)
    store.set(row.day, day)
    byStore.set(row.storeId, store)
  }
  return byStore
}

/** 扣款当天按时刻折算花费 */
export const dayPartOf = (timeZone: string) => (at: number) => (at - dayStart(zonedDate(at, timeZone), timeZone)) / 86_400_000

/** 看多少天的扣款单 */
const FEE_DAYS = 75

type Saved = Record<string, { factor: number; /** 自己的扣款单算出来的；没有就是借别家的 */ own: boolean }>
const savedPath = () => join(getAppPaths().dbDir, 'ad-fee-factors.json')

let cache: { key: string; value: Saved } | null = null
function readSaved(): Saved {
  try {
    const path = savedPath()
    const stat = statSync(path)
    const key = `${path}|${stat.mtimeMs}|${stat.size}`
    if (cache?.key !== key) cache = { key, value: JSON.parse(readFileSync(path, 'utf8')) as Saved }
    return cache.value
  } catch {
    return {}
  }
}

/** 文件变了没有：成本缓存跟着它失效 */
export function adFactorStamp() {
  try { return String(statSync(savedPath()).mtimeMs) } catch { return '' }
}

/** 后台每花 1 块，店铺余额实际扣几块；还算不出就是 1 */
export function adFactorOf(storeId: string): number {
  const factor = Number(readSaved()[storeId]?.factor)
  return factor > 1 && factor <= 1.25 ? factor : 1
}

export function resolveAdFactors(input: { stores: Array<{ storeId: string; currency: string }>; found: Map<string, number>; before: Saved }): Saved {
  const own = new Map(input.stores.flatMap(({ storeId }) => {
    const factor = input.found.get(storeId) ?? (input.before[storeId]?.own ? input.before[storeId]!.factor : undefined)
    return factor === undefined ? [] : [[storeId, factor] as const]
  }))
  return Object.fromEntries(input.stores.flatMap(({ storeId, currency }): Array<[string, Saved[string]]> => {
    if (own.has(storeId)) return [[storeId, { factor: own.get(storeId)!, own: true }]]
    const near = input.stores.filter((item) => item.currency === currency && own.has(item.storeId)).map((item) => own.get(item.storeId)!)
    return near.length ? [[storeId, { factor: near.reduce((sum, value) => sum + value, 0) / near.length, own: false }]] : []
  }))
}

/** 重算一遍并存下来，和真实保本线一起算（在后台线程里） */
export function refreshAdFactors(input: { today: string; shop: Reader; gmv: Reader | null; storeOfShop: Map<string, string> }) {
  if (!has(input.gmv, 'gmv_bindings')) return
  const stores = new Map<string, { storeId: string; currency: string; timezone: string }>()
  for (const row of all<{ storeId: string; currency: string; timezone: string }>(input.gmv, "SELECT json_extract(payload, '$.storeId') AS storeId, json_extract(payload, '$.currency') AS currency, json_extract(payload, '$.timezone') AS timezone FROM gmv_bindings")) {
    if (row.storeId) stores.set(String(row.storeId), { storeId: String(row.storeId), currency: String(row.currency || ''), timezone: String(row.timezone || '') || 'Asia/Ho_Chi_Minh' })
  }
  // 用户手动选过关联店的听用户的；汇率不是 1 的先换成店铺的钱再比
  const rates = new Map<string, number>()
  const shopsOf = new Map<string, string[]>()
  const links = new Map((has(input.shop, 'si_ad_links') ? all<{ key: string; storeId: string; rate: number }>(input.shop, "SELECT shop_key AS key, json_extract(payload, '$.storeId') AS storeId, json_extract(payload, '$.rate') AS rate FROM si_ad_links") : []).map((row) => [row.key, row]))
  for (const key of new Set([...input.storeOfShop.keys(), ...links.keys()])) {
    const storeId = String(links.get(key)?.storeId || input.storeOfShop.get(key) || '')
    if (!stores.has(storeId)) continue
    shopsOf.set(storeId, [...(shopsOf.get(storeId) || []), key])
    rates.set(storeId, Number(links.get(key)?.rate) || 1)
  }
  const start = shiftDate(input.today, -FEE_DAYS)
  const ads = readAds(input.gmv, start)
  const found = new Map<string, number>()
  for (const [storeId, keys] of shopsOf) {
    // 两家店连着同一个投放店，扣款拆不清
    if (keys.length !== 1 || !ads.has(storeId)) continue
    const { timezone } = stores.get(storeId)!
    const pays = all<{ at: number; amount: number }>(input.shop, "SELECT COALESCE(settled_at, json_extract(payload, '$.placedAt')) AS at, json_extract(payload, '$.settlement') AS amount FROM si_settlements WHERE shop_key = ? AND placed_date >= ? AND json_extract(payload, '$.tradeType') = 9", keys[0], start)
      .map((row): RealAdPay => ({ at: Number(row.at) || 0, date: zonedDate(Number(row.at) || 0, timezone), amount: -(Number(row.amount) || 0) }))
    const days = ads.get(storeId)!
    const { rate } = adFeeRate(pays, (date) => { const day = days.get(date); return day && (day.product + day.live) * rates.get(storeId)! }, dayPartOf(timezone))
    if (rate !== undefined) found.set(storeId, 1 + rate)
  }
  const next = resolveAdFactors({ stores: [...stores.values()], found, before: readSaved() })
  if (JSON.stringify(next) === JSON.stringify(readSaved())) return
  const path = savedPath()
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify(next))
  renameSync(temp, path)
}
