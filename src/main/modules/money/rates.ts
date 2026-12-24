import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'
import { CNY, FALLBACK_CNY_RATES, normalizeCurrency, planDisplayCurrency, regionCurrency, type MoneyPlan } from '../../../shared/displayCurrency'
import { fetchGmvMaxCnyExchangeRate } from '../tiktok-gmv-max/exchangeRate'

/**
 * 外币 → 人民币汇率：统计页混了多个币种时用。
 * 读取是同步的（内存 + 本地缓存文件），过期了在后台去网上拉新的，拉不到就用上次的或兜底汇率。
 */

type RateEntry = { rate: number; updatedAt: number }
type RateFile = { rates: Record<string, RateEntry> }

const STALE_MS = 12 * 3_600_000
const RETRY_MS = 30 * 60_000
const file = () => join(getAppPaths().dbDir, 'exchange-rates.json')

let memory: Record<string, RateEntry> | null = null
let loading: Promise<void> | null = null
const inFlight = new Map<string, Promise<void>>()
const lastTry = new Map<string, number>()

/** 后台线程用：汇率由主线程给，自己不上网拉、不写文件 */
let seeded = false
export function seedCnyRates(rates: Record<string, number>) {
  seeded = true
  memory = Object.fromEntries(Object.entries(rates).map(([code, rate]) => [code, { rate, updatedAt: Date.now() }]))
}
export const cachedCnyRates = (): Record<string, number> => Object.fromEntries(Object.entries(memory || {}).map(([code, entry]) => [code, entry.rate]))

async function load() {
  if (memory) return
  loading ||= readJsonFile<RateFile>(file(), { rates: {} })
    .then((data) => { memory = { ...(data?.rates || {}), ...(memory || {}) } })
    .catch(() => { memory = memory || {} })
  await loading
}

async function save() {
  await writeJsonFile(file(), { rates: memory || {} }).catch(() => undefined)
}

/** 1 单位外币 = 多少人民币（同步：只看已经拉到的；没有返回 undefined，调用方用兜底汇率） */
export function cnyRate(currency: string): number | undefined {
  const code = normalizeCurrency(currency)
  if (code === CNY) return 1
  return memory?.[code]?.rate
}

function refresh(code: string) {
  const running = inFlight.get(code)
  if (running) return running
  lastTry.set(code, Date.now())
  const task = fetchGmvMaxCnyExchangeRate(code)
    .then(async (result) => {
      const rate = Number(result.rate)
      if (!result.rate || !Number.isFinite(rate) || rate <= 0) return
      memory = { ...(memory || {}), [code]: { rate, updatedAt: Date.now() } }
      await save()
    })
    .catch(() => undefined)
    .finally(() => inFlight.delete(code))
  inFlight.set(code, task)
  return task
}

/**
 * 准备好这些币种的汇率：先读本地缓存；缺的或过期的去网上拉。
 * wait=true 时等拉完（最多几秒），否则后台拉、这次先用缓存 / 兜底。
 */
export async function ensureCnyRates(currencies: Iterable<string>, wait = false) {
  if (seeded) return
  await load()
  const now = Date.now()
  const jobs: Promise<void>[] = []
  for (const raw of new Set(currencies)) {
    const code = normalizeCurrency(raw)
    if (!code || code === CNY) continue
    const entry = memory?.[code]
    const running = inFlight.get(code)
    if (running) {
      if (!entry || wait) jobs.push(running)
      continue
    }
    const fresh = entry && now - entry.updatedAt < STALE_MS
    if (fresh || now - (lastTry.get(code) || 0) < RETRY_MS) continue
    const job = refresh(code)
    if (!entry || wait) jobs.push(job)
  }
  // 第一次用某个币种：等一下在线汇率，别让第一次看到的是兜底数字
  if (jobs.length) await Promise.race([Promise.all(jobs), new Promise((resolve) => setTimeout(resolve, 6_000))])
}

/** 按币种定显示币种，换算用已缓存的在线汇率 */
export function moneyPlan(currencies: Iterable<string>): MoneyPlan {
  return planDisplayCurrency(currencies, cnyRate)
}

/** 店铺（卖家后台 / 达人中心，按地区定币种）一起统计时的币种规则 */
export function shopMoneyPlan(shops: Array<{ id: string; region?: string }>) {
  const byShop = new Map(shops.map((shop) => [shop.id, regionCurrency(shop.region)]))
  const plan = moneyPlan(byShop.values())
  if (plan.converted) void ensureCnyRates(plan.sources)
  return { ...plan, shopCurrency: (shopId: string) => byShop.get(shopId) || '', shopFactor: (shopId: string) => plan.factor(byShop.get(shopId) || '') }
}

/** 从一个币种换到另一个币种的系数（经人民币中转；任一边不知道币种就不换） */
export function crossRate(from: string, to: string) {
  const a = normalizeCurrency(from)
  const b = normalizeCurrency(to)
  if (!a || !b || a === b) return 1
  const toCny = (code: string) => cnyRate(code) ?? FALLBACK_CNY_RATES[code]
  const ra = toCny(a)
  const rb = toCny(b)
  return ra && rb ? ra / rb : 1
}

/** 页面自己汇总时用：这些币种 → 人民币的汇率（在线的，拉不到用兜底） */
export async function cnyRatesFor(currencies: string[]): Promise<Record<string, number>> {
  const codes = [...new Set((currencies || []).map(normalizeCurrency).filter(Boolean))]
  await ensureCnyRates(codes)
  return Object.fromEntries(codes.map((code) => [code, cnyRate(code) ?? FALLBACK_CNY_RATES[code] ?? 1]))
}
