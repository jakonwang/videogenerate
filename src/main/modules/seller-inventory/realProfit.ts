/**
 * 真实盈利：主线程这一头。只整理店铺和投放店的对应、问后台线程要结果、换算合计币种；
 * 顺手把近 7 天的存一份，店铺卡片、早报、手机那几处同步读同一份数。
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Worker } from 'node:worker_threads'
import { createMainWorker } from '../../lib/mainWorker'
import { getAppPaths } from '../../lib/paths'
import { buildRealView, PROFIT_PERIODS, profitRange, type ProfitPeriod, type RealProfitView } from '../../../shared/realProfit'
import { regionCurrency } from '../../../shared/displayCurrency'
import { shiftDate, zonedDate } from '../../../shared/sellerInventory'
import type { GmvStoreOption } from '../../../shared/shopProfit'
import { crossRate, ensureCnyRates, shopMoneyPlan } from '../money/rates'
import type { RealProfitRead, RealProfitRequest, RealProfitShopRef } from './realProfitReader'

export type ProfitShop = { shopKey: string; name: string; region: string; timezone: string; /** 用户选的或自动对上的投放店；rate 只有用户自己填过才有 */ store?: GmvStoreOption; rate?: number }
export type ProfitSignal = { profit7: number; margin7?: number; adShare7?: number; costCoverage?: number; partial: boolean }

const IDLE_MS = 3 * 60_000
let worker: Worker | null = null
let sequence = 0
let idleTimer: NodeJS.Timeout | undefined
const pending = new Map<number, { resolve: (value: RealProfitRead) => void; reject: (error: Error) => void }>()

function failAll(current: Worker, error: Error) {
  if (worker === current) worker = null
  for (const [id, request] of pending) { pending.delete(id); request.reject(error) }
}

function getWorker() {
  if (worker) return worker
  const paths = getAppPaths()
  const current = createMainWorker('shopProfitWorker', { workerData: { userDataDir: paths.userData, dataDir: paths.dataDir } })
  worker = current
  current.on('message', (message: { id: number; result?: RealProfitRead; error?: string }) => {
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    if (message.error) request.reject(new Error(message.error))
    else request.resolve(message.result!)
    rest()
  })
  current.on('error', (error) => failAll(current, error as Error))
  current.on('exit', () => { if (worker === current) failAll(current, new Error('SHOP_PROFIT_WORKER_EXITED')) })
  return current
}

/** 闲够 3 分钟就关掉线程，内存还给系统；下次要用再开 */
function rest() {
  clearTimeout(idleTimer)
  if (pending.size || !worker) return
  // 没活的时候不拦着软件退出
  worker.unref()
  idleTimer = setTimeout(() => { if (!pending.size) void stopProfitWorker() }, IDLE_MS)
  idleTimer.unref()
}

export async function stopProfitWorker() {
  clearTimeout(idleTimer)
  const current = worker
  worker = null
  await current?.terminate()
}

let read = (input: RealProfitRequest) => new Promise<RealProfitRead>((resolve, reject) => {
  clearTimeout(idleTimer)
  const id = ++sequence
  pending.set(id, { resolve, reject })
  try { const current = getWorker(); current.ref(); current.postMessage({ id, input }) } catch (error) { pending.delete(id); reject(error as Error) }
})
export function setRealProfitReaderForTest(next: typeof read) { read = next }

export function cleanPeriod(value: unknown): ProfitPeriod | number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.min(365, Math.max(1, Math.trunc(value)))
  return PROFIT_PERIODS.includes(value as ProfitPeriod) ? value as ProfitPeriod : '7d'
}

const running = new Map<string, Promise<RealProfitView>>()

export async function loadRealProfit(input: { shops: ProfitShop[]; stores: GmvStoreOption[]; period: ProfitPeriod | number; now: number; only?: string }): Promise<RealProfitView> {
  const key = JSON.stringify([input.shops, input.period, input.only])
  // 同一个时间段连着要几次（切换、同步刷新）只算一次
  const same = running.get(key)
  if (same) return same
  const task = compute(input).finally(() => { running.delete(key) })
  running.set(key, task)
  return task
}

async function compute({ shops, stores, period, now, only }: { shops: ProfitShop[]; stores: GmvStoreOption[]; period: ProfitPeriod | number; now: number; only?: string }): Promise<RealProfitView> {
  // 单店用自己的币种；线程里总是几家一起算，切来切去不用重读
  const plan = shopMoneyPlan(shops.filter((shop) => !only || shop.shopKey === only).map((shop) => ({ id: shop.shopKey, region: shop.region })))
  const mixedAds = shops.filter((shop) => shop.store?.currency && !shop.rate && shop.store.currency !== regionCurrency(shop.region))
  if (plan.converted || mixedAds.length) await ensureCnyRates([...plan.sources, ...mixedAds.flatMap((shop) => [shop.store!.currency!, regionCurrency(shop.region)])])
  const refs = shops.map((shop): RealProfitShopRef => ({
    shopKey: shop.shopKey, name: shop.name, region: shop.region, currency: regionCurrency(shop.region), timezone: shop.timezone,
    // 广告账户和店铺币种不一样：用户填过汇率用填的，没有就用在线汇率
    ads: shop.store ? { storeId: shop.store.storeId, name: shop.store.storeName, rate: shop.rate || crossRate(shop.store.currency || '', regionCurrency(shop.region)) } : undefined,
  }))
  const result = await read({ period, now, shops: refs })
  const today = zonedDate(now, (shops.find((shop) => shop.shopKey === only) || shops[0])?.timezone || 'Asia/Ho_Chi_Minh')
  const byId = new Map(stores.map((store) => [store.storeId, store]))
  return buildRealView({
    shops: result.shops.filter((shop) => !only || shop.shopKey === only),
    range: profitRange(period, today),
    // 换算后的币种要和上面拉到的汇率一致
    currency: plan.currency,
    converted: plan.converted,
    factor: (shop) => plan.shopFactor(shop.shopKey),
    strayAds: only ? [] : result.strayAds.map((item) => ({ ...item, name: byId.get(item.storeId)?.storeName || item.storeId, currency: byId.get(item.storeId)?.currency || '' })),
    computedAt: now,
  })
}

/* ------------------------------------------------------------ 近 7 天那一份：给同步读的地方用 */

/** 算法变了就加 1，旧快照作废 */
const RULE = 2
type Saved = { rule: number; end: string; at: number; shops: Record<string, ProfitSignal> }
const savedPath = () => join(getAppPaths().dbDir, 'shop-profit.json')
let saved: { path: string; value: Saved | null; version: number } | null = null

function current() {
  const path = savedPath()
  if (saved?.path === path) return saved
  let value: Saved | null = null
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Saved
    if (parsed?.rule === RULE && typeof parsed.end === 'string' && parsed.shops) value = parsed
  } catch { /* 还没算过 */ }
  saved = { path, value, version: (saved?.version || 0) + 1 }
  return saved
}

/** 换过一份就会变：店铺页那些缓存跟着重算 */
export const profitSignalVersion = () => current().version

/** 昨天为止的近 7 天；还没算到昨天就当没有，不拿旧的充数 */
export function savedProfitSignal(shopKey: string, today: string): ProfitSignal | undefined {
  const { value } = current()
  return value?.end === shiftDate(today, -1) ? value.shops[shopKey] : undefined
}

export function saveProfitSignals(view: RealProfitView) {
  const state = current()
  const shops = Object.fromEntries(view.shops.filter((shop) => shop.totals.sales > 0 && shop.totals.unknownSales === 0).map((shop): [string, ProfitSignal] => [shop.shopKey, {
    profit7: shop.totals.profit, margin7: shop.totals.margin, adShare7: (shop.totals.ads + shop.totals.adsExtra) / shop.totals.sales, costCoverage: shop.totals.costShare, partial: shop.totals.incomplete,
  }]))
  const value: Saved = { rule: RULE, end: view.range.end, at: view.computedAt, shops }
  if (JSON.stringify({ ...value, at: 0 }) === JSON.stringify({ ...state.value, at: 0 })) return false
  saved = { path: state.path, value, version: state.version + 1 }
  try {
    const temp = `${state.path}.${process.pid}.tmp`
    writeFileSync(temp, JSON.stringify(value))
    renameSync(temp, state.path)
  } catch (error) {
    console.warn('[shop-profit] 近 7 天的盈利没存下来', error instanceof Error ? error.message : error)
  }
  return true
}
