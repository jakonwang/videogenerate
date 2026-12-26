/**
 * 店长的投放汇总（要扫几百 MB 的素材日报，每次 0.3～1 秒）：放到投放后台线程里算，主线程只等结果。
 *
 *   - 默认（要拿来做决定、动手的都用这个）：和以前同一条规则，投放库没写过新数据、5 分钟内算过才直接用，否则等新的。
 *   - 传 view（只给界面看）：过期了先给上次的，后台去算新的；上次的超过 10 分钟就不给了，照样等新的。
 *
 * 后台线程用不了（测试、线程起不来、等太久）就在当前线程算，和以前一样。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isMainThread } from 'node:worker_threads'
import { getMainRuntimeDir } from '../../lib/paths'
import { gmvDataVersion } from '../tiktok-gmv-max/sqlite'
import { gmvMaxWorkerClient } from '../tiktok-gmv-max/workerClient'
import type { AdSnapshot } from './adTotals'
import { readAdSummary, type AdSummaryInput } from './heavyReads'
import type { CreativeDay, ProductDay } from './insights'
import { bumpManagerState } from './stateVersion'

/** 界面用的读法；stale：这次有用到过期的数 */
export type AdView = { stale: boolean }

const TTL = 5 * 60_000
const VIEW_MAX = 10 * 60_000
const WORKER_TIMEOUT = 60_000
const RETRY_AFTER = 60_000
const MAX_ENTRIES = 50

type Entry = { version: number; at: number; value: unknown }
type Flight = { version: number; epoch: number; promise: Promise<unknown> }
const cache = new Map<string, Entry>()
const flights = new Map<string, Flight>()
/** 清一次加一次：清之前就开始算的，算完不能再存进来 */
let epoch = 0
let brokenUntil = 0

type Runner = (input: AdSummaryInput) => Promise<unknown>
const viaWorker: Runner = (input) => gmvMaxWorkerClient.call('manager:adSummary', [input])
let runner: Runner | null = null
const built = () => isMainThread && (process.env.VG_AD_WORKER === '1' || existsSync(join(getMainRuntimeDir(), 'gmvMaxWorker.js')))
const usable = () => Date.now() >= brokenUntil && (Boolean(runner) || built())

function withTimeout(input: AdSummaryInput) {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('投放后台线程太久没回')), WORKER_TIMEOUT)
    timer.unref()
  })
  return Promise.race([(runner || viaWorker)(input), late]).finally(() => clearTimeout(timer))
}

function save(key: string, entry: Entry, startedEpoch: number) {
  if (startedEpoch !== epoch) return
  const old = cache.get(key)
  if (old && old.at > entry.at) return
  if (cache.size > MAX_ENTRIES) cache.clear()
  cache.set(key, entry)
}

/** 当前线程直接算 */
function compute(key: string, input: AdSummaryInput, version: number) {
  const at = Date.now()
  const value = readAdSummary(input)
  save(key, { version, at, value }, epoch)
  return value
}

/** 交给后台线程；同一份正在算的不重复算 */
function start(key: string, input: AdSummaryInput, version: number) {
  const running = flights.get(key)
  if (running && running.version === version && running.epoch === epoch) return running.promise
  const at = Date.now()
  const flight: Flight = { version, epoch, promise: Promise.resolve() }
  flight.promise = withTimeout(input).then((value) => {
    save(key, { version, at, value }, flight.epoch)
    return value
  }, (error) => {
    console.warn('[ai-manager] 投放汇总没在后台线程算成', (error as Error)?.message || error)
    brokenUntil = Date.now() + RETRY_AFTER
    throw error
  }).finally(() => { if (flights.get(key) === flight) flights.delete(key) })
  flights.set(key, flight)
  return flight.promise
}

async function read<T>(key: string, input: AdSummaryInput, view?: AdView): Promise<T> {
  const version = gmvDataVersion()
  const hit = cache.get(key)
  const age = hit ? Date.now() - hit.at : Infinity
  if (hit && hit.version === version && age < TTL) return hit.value as T
  if (!usable()) return compute(key, input, version) as T
  const fresh = start(key, input, version)
  if (view && hit && age < VIEW_MAX) {
    view.stale = true
    // 算好了：短缓存里那份旧状态作废，下次读就是新的
    void fresh.then(bumpManagerState, () => undefined)
    return hit.value as T
  }
  return await fresh.catch(() => compute(key, input, version)) as T
}

export const adReads = {
  totals: (from: string, to: string, today: string, now: number, view?: AdView) => read<AdSnapshot>(`adTotals|${from}|${to}|${today}`, { kind: 'totals', from, to, now }, view),
  profitRows: (from: string, to: string, view?: AdView) => read<Array<{ productId: string; revenue: number; cost: number }>>(`profitRows|${from}|${to}`, { kind: 'profitRows', from, to }, view),
  productDaily: (from: string, to: string, view?: AdView) => read<ProductDay[]>(`productDaily|${from}|${to}`, { kind: 'productDaily', from, to }, view),
  creativeDaily: (from: string, to: string, view?: AdView) => read<CreativeDay[]>(`creativeDaily|${from}|${to}`, { kind: 'creativeDaily', from, to }, view),
  /** 刚同步完：以前的全不算数 */
  clear() {
    epoch += 1
    cache.clear()
  },
}

/** 仅测试用：换掉后台线程；null 恢复默认 */
export function setAdReadsRunnerForTest(next: Runner | null) {
  runner = next
  brokenUntil = 0
  flights.clear()
  adReads.clear()
}
