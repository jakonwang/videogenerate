/**
 * 达人算账和建订单索引放到后台线程（workers/creatorHubWorker.ts），主线程只收结果，界面不卡。
 * 线程起不来（测试直接跑源码、打包缺文件、线程崩了）就在主线程分小段算，结果一样。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isMainThread, type Worker } from 'node:worker_threads'
import { regionCurrency } from '../../../shared/displayCurrency'
import { createMainWorker } from '../../lib/mainWorker'
import { getAppPaths, getMainRuntimeDir } from '../../lib/paths'
import { cachedCnyRates, ensureCnyRates } from '../money/rates'
import { openReadonly } from '../tiktok-gmv-max/settlementBreakEven'
import { localAvatar } from './avatarCache'
import { creatorHubRepo, orderIndexJobs, ordersVersion, setOrderIndexProgress, setOrderIndexRunner } from './repo'

export type HubTask = { id: number; op: string; args: unknown[]; ordersVersion: number; rates: Record<string, number> }
export type HubReply = { id: number; result?: unknown; error?: string; avatars?: string[] } | { progress: { done: number; total: number } | null }

/** 闲这么久就关掉线程、还内存；算好的底账也跟着没了，所以别太短 */
const IDLE_MS = 10 * 60_000
/** 这么短时间里崩两次就不再开 */
const CRASH_MS = 60_000
class WorkerGone extends Error {}

let worker: Worker | null = null
let sequence = 0
let idleTimer: NodeJS.Timeout | undefined
let lastCrash = 0
let broken = false
let closing = false
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()

const usable = () => isMainThread && !broken && !closing && (process.env.VG_HUB_WORKER === '1' || existsSync(join(getMainRuntimeDir(), 'creatorHubWorker.js')))

function gone(current: Worker, error: unknown) {
  if (worker !== current) return
  worker = null
  setOrderIndexProgress(null)
  if (!closing) {
    console.warn('[creator-hub] 后台线程停了，改在主线程算', error instanceof Error ? error.message : error)
    if (Date.now() - lastCrash < CRASH_MS) broken = true
    lastCrash = Date.now()
  }
  for (const [id, request] of pending) { pending.delete(id); request.reject(new WorkerGone('CREATOR_HUB_WORKER_GONE')) }
}

function getWorker() {
  if (worker) return worker
  // 建表、升级表只在主线程做，线程打开时已经是新的
  creatorHubRepo.getSettings()
  const paths = getAppPaths()
  const current = createMainWorker('creatorHubWorker', { workerData: { userDataDir: paths.userData, dataDir: paths.dataDir } })
  worker = current
  current.on('message', (message: HubReply) => {
    if ('progress' in message) { setOrderIndexProgress(message.progress); return }
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    if (message.avatars?.length) void queueAvatars(message.avatars)
    if (message.error) request.reject(new Error(message.error))
    else request.resolve(message.result)
    rest()
  })
  current.on('error', (error) => gone(current, error))
  current.on('exit', (code) => gone(current, `exit ${code}`))
  return current
}

function rest() {
  clearTimeout(idleTimer)
  if (pending.size || !worker) return
  // 没活的时候不拦着软件退出
  worker.unref()
  idleTimer = setTimeout(() => { if (!pending.size) void stopWorker() }, IDLE_MS)
  idleTimer.unref()
}

async function stopWorker() {
  clearTimeout(idleTimer)
  const current = worker
  worker = null
  await current?.terminate()
}

/** 关软件时：正在建索引也直接停，没写完的那一小批会撤掉，下次接着补 */
export async function closeHubWorker() {
  closing = true
  const current = worker
  worker = null
  clearTimeout(idleTimer)
  for (const [id, request] of pending) { pending.delete(id); request.reject(new Error('CREATOR_HUB_CLOSED')) }
  await current?.terminate()
}

/** 头像要下载的交回主线程排队，分小段排 */
async function queueAvatars(urls: string[]) {
  for (let at = 0; at < urls.length; at += 100) {
    await new Promise<void>((resolve) => setImmediate(resolve))
    for (const url of urls.slice(at, at + 100)) localAvatar(url)
  }
}

let adCurrencies: { at: number; list: string[] } | null = null
/** 混了币种才需要汇率：在主线程拉好交给线程 */
async function ratesNeeded() {
  if (!adCurrencies || Date.now() - adCurrencies.at > IDLE_MS) {
    let list: string[] = []
    let db: ReturnType<typeof openReadonly> = null
    try {
      db = openReadonly('tiktok-gmv-max.sqlite')
      list = ((db?.prepare("SELECT DISTINCT json_extract(payload, '$.currency') AS c FROM gmv_bindings").all() || []) as Array<{ c: string | null }>).flatMap((row) => (row.c ? [row.c] : []))
    } catch { /* 没用过投放就没有 */ } finally { db?.close() }
    adCurrencies = { at: Date.now(), list }
  }
  const codes = new Set([...creatorHubRepo.listShops().map((shop) => regionCurrency(shop.region)), ...adCurrencies.list].filter(Boolean))
  if (codes.size > 1) await ensureCnyRates(codes)
  return cachedCnyRates()
}

function ask<T>(op: string, args: unknown[], rates: Record<string, number>): Promise<T> {
  clearTimeout(idleTimer)
  return new Promise<T>((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
    try {
      const current = getWorker()
      current.ref()
      current.postMessage({ id, op, args, ordersVersion: ordersVersion(), rates } satisfies HubTask)
    } catch (error) {
      pending.delete(id)
      console.warn('[creator-hub] 后台线程开不了', error instanceof Error ? error.message : error)
      reject(new WorkerGone('CREATOR_HUB_WORKER_GONE'))
    }
  })
}

/** 交给后台线程算；用不了线程就地算（inline 在线程里也是同一段代码） */
export async function offload<T>(op: string, args: unknown[], inline: () => T | Promise<T>): Promise<T> {
  if (!usable()) return await inline()
  try {
    return await ask<T>(op, args, op.startsWith('index.') ? cachedCnyRates() : await ratesNeeded())
  } catch (error) {
    if (error instanceof WorkerGone && !closing) return await inline()
    throw error
  }
}

if (isMainThread) {
  setOrderIndexRunner({
    build: () => offload('index.build', [], orderIndexJobs.build),
    retryLoose: () => offload('index.retryLoose', [], orderIndexJobs.retryLoose),
  })
}
