import type { Worker } from 'node:worker_threads'
import { getAppPaths } from '../../lib/paths'
import { createMainWorker } from '../../lib/mainWorker'
import { gmvMaxAuthStore } from './authStore'
import type { GmvMaxCloneDraftInput } from './hostBridge'
import { gmvMaxMainHost } from './mainHost'
import type { GmvMaxOAuthSecrets, GmvMaxSyncProgress } from './types'

type WorkerResponse = { id?: number; result?: unknown; error?: string; type?: string; progress?: GmvMaxSyncProgress; authRequestId?: number; action?: string; payload?: Record<string, unknown> }

let worker: Worker | null = null
let sequence = 0
/** 每种同步各听各的：目录同步的进度不会当成投放数据的 */
const progressListeners = new Map<string, (progress: GmvMaxSyncProgress) => void>()
const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>()

/**
 * 闲够 3 分钟就关掉这个线程，要用时再开（多等一秒左右）。
 * 读过一次看板、教练就占一两百 MB，线程不关这些内存不会还给系统；数据都在库里，关了不丢。
 */
let idleMs = 3 * 60_000
let idleTimer: NodeJS.Timeout | undefined
function restWhenIdle() {
  clearTimeout(idleTimer)
  if (pending.size || !worker) return
  idleTimer = setTimeout(() => {
    const current = worker
    if (!current || pending.size) return
    worker = null
    void current.terminate()
  }, idleMs)
  idleTimer.unref()
}

async function handleAuthRequest(current: Worker, message: WorkerResponse) {
  const authRequestId = Number(message.authRequestId)
  try {
    const connectionId = String(message.payload?.connectionId || '')
    let result: unknown
    if (message.action === 'read') result = await gmvMaxAuthStore.read(connectionId)
    else if (message.action === 'write') result = await gmvMaxAuthStore.write(connectionId, message.payload?.secrets as GmvMaxOAuthSecrets)
    else if (message.action === 'remove') result = await gmvMaxAuthStore.remove(connectionId)
    else throw new Error(`Unsupported GMV MAX auth action: ${message.action}`)
    current.postMessage({ authRequestId, result })
  } catch (error) {
    current.postMessage({ authRequestId, error: error instanceof Error ? error.message : String(error) })
  }
}

/** worker 请主线程代办的事（见 hostBridge.ts） */
async function handleHostRequest(current: Worker, message: WorkerResponse) {
  const authRequestId = Number(message.authRequestId)
  try {
    let result: unknown
    if (message.action === 'createCloneDraft') result = await gmvMaxMainHost.createCloneDraft(message.payload?.input as GmvMaxCloneDraftInput)
    else if (message.action === 'getModelCredentials') result = await gmvMaxMainHost.getModelCredentials()
    else if (message.action === 'assertOnDuty') result = await gmvMaxMainHost.assertOnDuty()
    else throw new Error(`Unsupported GMV MAX host action: ${message.action}`)
    current.postMessage({ authRequestId, result })
  } catch (error) {
    current.postMessage({ authRequestId, error: error instanceof Error ? error.message : String(error) })
  }
}

function getWorker() {
  if (worker) return worker
  const paths = getAppPaths()
  const current = createMainWorker('gmvMaxWorker', {
    workerData: {
      userDataDir: paths.userData,
      dataDir: paths.dataDir,
      encryptionAvailable: gmvMaxAuthStore.encryptionAvailable(),
    },
  })
  worker = current
  current.on('message', (message: WorkerResponse) => {
    if (message.type === 'auth-request') {
      void handleAuthRequest(current, message)
      return
    }
    if (message.type === 'host-request') {
      void handleHostRequest(current, message)
      return
    }
    if (message.type === 'progress' && message.progress) {
      progressListeners.get(message.progress.action)?.(message.progress)
      return
    }
    if (typeof message.id !== 'number') return
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    restWhenIdle()
    if (message.error) request.reject(new Error(message.error))
    else request.resolve(message.result)
  })
  current.on('error', (error) => {
    if (worker !== current) return
    const reason = error instanceof Error ? error : new Error(String(error))
    for (const request of pending.values()) request.reject(reason)
    pending.clear()
    if (worker === current) worker = null
  })
  current.on('exit', (code) => {
    // 闲着被关掉的：新开的线程可能已经在干活，别把它的活当成失败
    if (code !== 0 && (worker === current || !worker)) {
      const error = new Error(`GMV MAX worker exited with code ${code}.`)
      for (const request of pending.values()) request.reject(error)
      pending.clear()
    }
    if (worker === current) worker = null
  })
  return current
}

/** 投放这边改了进价：达人中心、库存补货那两份跟着改。表格导入可能改了很多款，整体对一遍 */
function afterCostEdit(method: string, args: unknown[]) {
  if (method !== 'saveProductCost' && method !== 'importProductCosts') return
  void import('../money/costSync').then(({ costEdited, syncCosts }) => {
    if (method === 'importProductCosts') return void syncCosts().catch((error) => console.warn('[cost-sync]', error instanceof Error ? error.message : error))
    const productId = String((args[0] as { productId?: unknown } | undefined)?.productId || '')
    if (productId) costEdited({ productIds: [productId] })
  })
}

function call<T>(method: string, args: unknown[] = []): Promise<T> {
  const result = send<T>(method, args)
  result.then(() => afterCostEdit(method, args), () => undefined)
  return result
}

function send<T>(method: string, args: unknown[] = []) {
  const id = ++sequence
  clearTimeout(idleTimer)
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject })
    try {
      getWorker().postMessage({ id, method, args })
    } catch (error) {
      // 线程没开起来：别留着占位，不然它以后一直不算闲着
      pending.delete(id)
      restWhenIdle()
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

export const setGmvWorkerIdleForTest = (ms: number) => void (idleMs = ms)

export const gmvMaxWorkerClient = {
  running: () => Boolean(worker),
  call,
  startSyncJob(input: { action: 'data' | 'catalog' }, emit: (progress: GmvMaxSyncProgress) => void) {
    if (progressListeners.has(input.action)) return Promise.reject(new Error('A GMV MAX synchronization job is already running.'))
    let resolveStarted: (progress: GmvMaxSyncProgress) => void
    let rejectStarted: (error: Error) => void
    const started = new Promise<GmvMaxSyncProgress>((resolve, reject) => {
      resolveStarted = resolve
      rejectStarted = reject
    })
    let didStart = false
    progressListeners.set(input.action, (progress) => {
      emit(progress)
      if (!didStart) {
        didStart = true
        resolveStarted(progress)
      }
    })
    void call('runSyncJob', [input]).then(() => {
      if (!didStart) rejectStarted(new Error('GMV MAX synchronization finished without progress.'))
    }).catch((error) => {
      if (!didStart) rejectStarted(error instanceof Error ? error : new Error(String(error)))
    }).finally(() => {
      progressListeners.delete(input.action)
    })
    return started
  },
  async close() {
    clearTimeout(idleTimer)
    const current = worker
    worker = null
    if (current) await current.terminate()
  },
}
