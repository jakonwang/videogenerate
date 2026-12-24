/**
 * 达人投入和回报要用的底账：订单（对上真实结算单）、寄出的样品、达人视频的广告花费。
 * 一个店算一份，数据没变就一直用；读的时候分小段、中间让出，不卡界面。口径见 shared/creatorMoney.ts。
 */
import type { CreatorHubSample } from '../../../shared/creatorHub'
import { regionCurrency } from '../../../shared/displayCurrency'
import { isShipped, sampleCostParts } from '../../../shared/creatorHubFulfillment'
import { buildMoneyLines, orderKeys, type MoneyAd, type MoneyFacts, type MoneySample, type OrderPart, type OrderSettlement } from '../../../shared/creatorMoney'
import { crossRate } from '../money/rates'
import { readUnitCosts } from '../money/unitCosts'
import { openReadonly } from '../tiktok-gmv-max/settlementBreakEven'
import { creatorHubRepo, ordersVersion, type StoredShop } from './repo'
import { sampleCostList } from './sampleCosts'

const DAY = 86_400_000
/** 再早的订单不看：最长看 90 天 + 上一期 90 天 */
const KEEP_DAYS = 182
const ADS_TTL_MS = 10 * 60_000
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))
type Db = NonNullable<ReturnType<typeof openReadonly>>

export type AdDay = { at: number; cost: number }
export type ShopFacts = {
  version: string
  /** 进价的版本：只改了进价时不用重读订单 */
  unitVersion: string
  shop: StoredShop
  currency: string
  facts: MoneyFacts
  /** 从哪天起有订单数据 */
  coveredFrom?: number
  ordersSyncedAt?: number
  /** 每天的订单行数（店铺当地日期），用来看哪几天漏了 */
  perDay: Map<number, number>
  utcOffset: number
  /** 全店每天的广告花费（店铺币种）；没有投放数据是 null */
  adDays: AdDay[] | null
}

function rows<T>(db: Db | null, sql: string, ...params: unknown[]): T[] {
  if (!db) return []
  try { return db.prepare(sql).all(...params) as T[] } catch (error) {
    // 没用过那个功能就没有这张表
    if (!/no such table|no such column/i.test(String((error as Error)?.message))) console.warn('[creator-hub] money source unavailable', { message: (error as Error)?.message })
    return []
  }
}
async function withDb<T>(name: string, run: (db: Db | null) => Promise<T>): Promise<T> {
  let db: Db | null = null
  try { db = openReadonly(name) } catch { /* 打不开就少一份对照 */ }
  try { return await run(db) } finally { db?.close() }
}

/** 店铺时区和 UTC 差几毫秒 */
function offsetOf(timeZone: string | undefined, now: number) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timeZone || 'Asia/Ho_Chi_Minh', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(now)
    const n = (type: string) => Number(parts.find((part) => part.type === type)?.value)
    return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute')) - Math.floor(now / 60_000) * 60_000
  } catch { return 7 * 3_600_000 }
}

/* ---------------- 样品什么时候寄的 */

/**
 * 平台没给寄出时间，但样品单的编号是按时间往上长的：找编号挨着的真实订单，就知道样品单是哪天生成的。
 * 前后两单隔得太远（超过 3 天）或者超出范围，就用申请时间。
 */
export function orderClock(known: Array<{ id: string; at: number }>) {
  const points = known.filter((item) => /^\d{17,19}$/.test(item.id) && item.at > 0).map((item) => ({ id: BigInt(item.id), at: item.at })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return (id?: string): number | undefined => {
    if (!id || !/^\d{17,19}$/.test(id) || points.length < 2) return undefined
    const want = BigInt(id)
    let low = 0
    let high = points.length
    while (low < high) { const mid = (low + high) >> 1; if (points[mid]!.id < want) low = mid + 1; else high = mid }
    const next = points[low]
    if (next?.id === want) return next.at
    const prev = points[low - 1]
    if (!prev || !next || Math.abs(next.at - prev.at) > 3 * DAY) return undefined
    return Math.round((prev.at + next.at) / 2)
  }
}

/* ---------------- 广告：按视频编号对 */

type AdRaw = { day: string; video: string; productId: string; cost: number }
type AdsBook = { at: number; version: string; from: string; videos: AdRaw[]; days: Array<{ day: string; cost: number }>; currency: string } | null
const adsCache = new Map<string, { at: number; book: AdsBook }>()

async function readAds(storeId: string, from: number): Promise<AdsBook> {
  const fromDay = new Date(from).toISOString().slice(0, 10)
  const hit = adsCache.get(storeId)
  if (hit && Date.now() - hit.at < ADS_TTL_MS && (!hit.book || hit.book.from <= fromDay)) return hit.book
  const book = await withDb('tiktok-gmv-max.sqlite', async (db): Promise<AdsBook> => {
    const [binding] = rows<{ currency: string }>(db, "SELECT json_extract(payload, '$.currency') AS currency FROM gmv_bindings WHERE json_extract(payload, '$.storeId') = ? LIMIT 1", storeId)
    if (!binding) return null
    const days = rows<{ day: string; cost: number }>(db, "SELECT substr(stat_date, 1, 10) AS day, SUM(CAST(json_extract(payload, '$.cost') AS REAL)) AS cost FROM gmv_metrics WHERE json_extract(payload, '$.storeId') = ? AND substr(stat_date, 1, 10) >= ? GROUP BY 1", storeId, fromDay)
    if (!days.length) return null
    const videos: AdRaw[] = []
    // 一次读 6 天，读完让一下
    for (let at = from; at < Date.now() + DAY; at += 6 * DAY) {
      await breathe()
      const [a, b] = [at, at + 6 * DAY].map((value) => new Date(value).toISOString().slice(0, 10))
      videos.push(...rows<AdRaw>(db, "SELECT stat_day AS day, creative_id AS video, item_group_id AS productId, SUM(cost) AS cost FROM gmv_creative_metrics WHERE stat_day >= ? AND stat_day < ? AND store_id = ? AND source <> 'product_card' AND cost > 0 GROUP BY 1, 2, 3", a, b, storeId))
    }
    return { at: Date.now(), version: String(Date.now()), from: fromDay, videos, days, currency: String(binding.currency || '') }
  })
  adsCache.set(storeId, { at: Date.now(), book })
  return book
}

/* ---------------- 一个店 */

const cache = new Map<string, ShopFacts>()
const running = new Map<string, Promise<ShopFacts>>()

function sourceVersion(shop: StoredShop, samples: CreatorHubSample[]) {
  let mark = 0
  for (const sample of samples) mark = (mark * 31 + sample.syncedAt % 1_000_003 + sample.status + (sample.costOverride ?? -1) + (sample.fulfillmentExpireAt ? 7 : 0)) % 2_147_483_647
  return `${ordersVersion()}|${samples.length}:${mark}|${shop.region}|${shop.shopId}`
}

async function build(shop: StoredShop, samples: CreatorHubSample[], version: string, unit: ReturnType<typeof readUnitCosts>, ads: AdsBook): Promise<ShopFacts> {
  const now = Date.now()
  const since = now - KEEP_DAYS * DAY
  const orders = await creatorHubRepo.readOrders(shop.id, since)
  await breathe()
  const { settlements, parts, known } = await withDb('seller-inventory.sqlite', async (db) => {
    const settlements = new Map<string, OrderSettlement>()
    const known: Array<{ id: string; at: number }> = []
    const settledRows = rows<{ id: string; at: number; status: string; type: number; revenue: number; settlement: number }>(db, "SELECT json_extract(payload, '$.orderId') AS id, json_extract(payload, '$.placedAt') AS at, status, json_extract(payload, '$.tradeType') AS type, json_extract(payload, '$.revenue') AS revenue, json_extract(payload, '$.settlement') AS settlement FROM si_settlements WHERE shop_key = ?", shop.id)
    await breathe()
    const byOrder = new Map<string, OrderSettlement & { at: number }>()
    for (const row of settledRows) {
      if (!row.id) continue
      if (row.type === 1) known.push({ id: row.id, at: row.at })
      const item = byOrder.get(row.id) || { settlement: 0, revenue: 0, settled: true, at: row.at }
      // 后来补的几条记的是补的时间，下单时间看正式那条
      if (row.type === 1) item.at = row.at
      item.settlement += Number(row.settlement) || 0
      item.revenue += Number(row.revenue) || 0
      if (row.status !== 'settled') item.settled = false
      byOrder.set(row.id, item)
    }
    for (const [id, item] of byOrder) for (const key of orderKeys(id, item.at)) settlements.set(key, item)
    await breathe()
    const parts = new Map<string, OrderPart[]>()
    // 140 = 取消
    for (const row of rows<{ id: string; at: number; sku: string; amount: number; status: number }>(db, 'SELECT order_id AS id, created_at AS at, sku_id AS sku, amount, status FROM si_order_lines WHERE shop_key = ? AND order_id IN (SELECT order_id FROM si_order_lines WHERE shop_key = ? GROUP BY order_id HAVING COUNT(*) > 1)', shop.id, shop.id)) {
      for (const key of orderKeys(row.id, row.at)) parts.set(key, [...(parts.get(key) || []), { skuId: row.sku, amount: Number(row.amount) || 0, dead: row.status === 140 }])
    }
    await breathe()
    known.push(...rows<{ id: string; at: number }>(db, 'SELECT DISTINCT order_id AS id, created_at AS at FROM si_order_lines WHERE shop_key = ?', shop.id))
    return { settlements, parts, known }
  })
  await breathe()
  const { lines } = buildMoneyLines({
    orders,
    settlements,
    parts,
    costOf: (order) => unit.costOf({ shopKey: shop.id, productId: order.productId, skuId: order.skuId })?.cost ?? null,
  })
  await breathe()

  const clock = orderClock(known)
  const costs = new Map(sampleCostList(shop.id, samples).map((item) => [item.id, item]))
  const sent: MoneySample[] = []
  for (const sample of samples) {
    if (!isShipped(sample)) continue
    const cost = sampleCostParts(sample, costs)
    // 单条手填的是整份的钱，不用再问运费
    sent.push({ id: sample.id, shopId: shop.id, creatorId: sample.creatorId, productId: sample.productId, title: sample.productTitle, at: clock(sample.sampleOrderId) ?? sample.createdAt, goods: cost?.goods, shipping: sample.costOverride != null ? 0 : cost?.shipping })
  }

  // 视频是谁的：联盟订单里写着，没出过单的看视频列表
  const owner = new Map<string, string>()
  const videos = creatorHubRepo.listVideos(shop.id)
  for (const video of videos) owner.set(video.itemId, video.creatorId)
  for (const order of orders) if (order.contentType === 'video' && order.contentId) owner.set(order.contentId, order.creatorId)
  await breathe()
  const currency = regionCurrency(shop.region)
  const rate = ads ? crossRate(ads.currency, currency) : 1
  const utcOffset = offsetOf(shop.timezone, now)
  // 广告按天给：放在当地那天的中午，不会算到别的天
  const noon = (day: string) => Date.parse(`${day}T12:00:00Z`) - utcOffset
  const adRows: MoneyAd[] = []
  for (const row of ads?.videos || []) {
    const creatorId = owner.get(row.video)
    if (creatorId) adRows.push({ shopId: shop.id, creatorId, productId: row.productId, at: noon(row.day), cost: row.cost * rate })
  }

  // 达人编号对不上、但用户名一样的算同一个人（达人库也是这么合的）
  const crmIds = new Set<string>()
  const byHandle = new Map<string, string>()
  for (const perf of creatorHubRepo.listCreatorPerf(shop.id)) { crmIds.add(perf.creatorId); if (perf.creatorHandle) byHandle.set(perf.creatorHandle.toLowerCase(), perf.creatorId) }
  for (const sample of samples) {
    const handle = sample.creatorHandle.toLowerCase()
    if (handle && !byHandle.has(handle)) byHandle.set(handle, sample.creatorId)
    if (byHandle.get(handle) === sample.creatorId) crmIds.add(sample.creatorId)
  }
  const alias = new Map<string, string>()
  const learn = (id: string, handle: string) => { const real = !crmIds.has(id) && handle ? byHandle.get(handle.toLowerCase()) : undefined; if (real && real !== id) alias.set(id, real) }
  for (const line of lines) learn(line.creatorId, line.handle)
  for (const sample of samples) learn(sample.creatorId, sample.creatorHandle)
  for (const video of videos) learn(video.creatorId, video.creatorHandle)
  if (alias.size) for (const list of [lines, sent, adRows]) for (const row of list) row.creatorId = alias.get(row.creatorId) || row.creatorId

  const perDay = new Map<number, number>()
  let first = Infinity
  for (const order of orders) {
    const day = Math.floor((order.createdAt + utcOffset) / DAY)
    perDay.set(day, (perDay.get(day) || 0) + 1)
    first = Math.min(first, order.createdAt)
  }
  // 第一次同步往前读了多少天，那几天就算没单也是「有数据」
  const settings = creatorHubRepo.getSettings()
  const jobs = creatorHubRepo.listSyncJobs(shop.id, 500).filter((job) => job.stageRows?.orders != null)
  if (jobs.length) first = Math.min(first, jobs[jobs.length - 1]!.startedAt - settings.orderWindowDays * DAY)
  const coveredFrom = Number.isFinite(first) ? Math.ceil((first + utcOffset) / DAY) * DAY - utcOffset : undefined
  return { version, unitVersion: unit.version, shop, currency, facts: { lines, samples: sent, ads: adRows }, coveredFrom, ordersSyncedAt: jobs[0]?.startedAt, perDay, utcOffset, adDays: ads ? ads.days.map((row) => ({ at: noon(row.day), cost: (Number(row.cost) || 0) * rate })) : null }
}

/** 只是补了进价、运费：订单、结算、广告都不用重读，换上新成本就行（填完马上看到新数字） */
function recost(old: ShopFacts, samples: CreatorHubSample[], unit: ReturnType<typeof readUnitCosts>): ShopFacts {
  const costs = new Map(sampleCostList(old.shop.id, samples).map((item) => [item.id, item]))
  const byId = new Map(samples.map((sample) => [sample.id, sample]))
  return {
    ...old,
    unitVersion: unit.version,
    facts: {
      ads: old.facts.ads,
      lines: old.facts.lines.map((line) => {
        if (!(line.units > 0)) return line
        const cost = unit.costOf({ shopKey: line.shopId, productId: line.productId === line.skuId ? undefined : line.productId, skuId: line.skuId })
        return { ...line, cost: cost ? cost.cost * line.units : null }
      }),
      samples: old.facts.samples.map((row) => {
        const sample = byId.get(row.id)
        const cost = sample && sampleCostParts(sample, costs)
        return { ...row, goods: cost?.goods, shipping: sample?.costOverride != null ? 0 : cost?.shipping }
      }),
    },
  }
}

async function settlementVersion(shopKey: string) {
  return await withDb('seller-inventory.sqlite', async (db) => JSON.stringify(rows(db, "SELECT COUNT(*) AS n, MAX(settled_at) AS at, SUM(status = 'settled') AS done FROM si_settlements WHERE shop_key = ?", shopKey)[0] || ''))
}

/** 一个店的底账；同时要好几次只重算一次 */
export async function shopFacts(shopId: string): Promise<ShopFacts> {
  // 等前一次算完再看版本：前一次开始以后你可能刚填了成本，不能直接拿它的结果
  while (running.has(shopId)) await running.get(shopId)!.catch(() => undefined)
  const task = (async () => {
    const shop = creatorHubRepo.getShop(shopId)
    if (!shop) throw new Error('CREATOR_HUB_SHOP_NOT_FOUND')
    const samples = creatorHubRepo.listSamples(shopId)
    const unit = readUnitCosts()
    await breathe()
    const ads = shop.shopId ? await readAds(shop.shopId, Date.now() - KEEP_DAYS * DAY) : null
    const version = `${sourceVersion(shop, samples)}|${await settlementVersion(shopId)}|${ads ? `${ads.version}*${crossRate(ads.currency, regionCurrency(shop.region))}` : ''}|${Math.floor(Date.now() / DAY)}`
    const hit = cache.get(shopId)
    if (hit?.version === version && hit.unitVersion === unit.version) return { ...hit, shop }
    const value = hit?.version === version ? recost(hit, samples, unit) : await build(shop, samples, version, unit, ads)
    cache.set(shopId, value)
    return value
  })().finally(() => running.delete(shopId))
  running.set(shopId, task)
  return await task
}

/** 这段时间里漏了几天订单：平时每天都有不少单，偏偏那几天没有或者只有零头 */
export function gapDays(facts: Pick<ShopFacts, 'perDay' | 'utcOffset'>, range: { start: number; end: number }) {
  const counts = [...facts.perDay.values()].sort((a, b) => a - b)
  const usual = counts[Math.floor(counts.length / 2)] || 0
  if (usual < 20) return 0
  let gaps = 0
  for (let day = Math.floor((range.start + facts.utcOffset) / DAY); day * DAY - facts.utcOffset < range.end; day += 1) if ((facts.perDay.get(day) || 0) < usual * 0.25) gaps += 1
  return gaps
}
