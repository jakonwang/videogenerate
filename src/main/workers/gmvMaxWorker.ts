import { parentPort, workerData } from 'node:worker_threads'
import { createIdleGc } from '../lib/idleGc'
import { configureAppPathRuntime } from '../lib/paths'
import { configureGmvMaxAuthRuntime } from '../modules/tiktok-gmv-max/authStore'
import { configureGmvMaxHost, type GmvMaxHostAction } from '../modules/tiktok-gmv-max/hostBridge'
import type { GmvMaxOAuthSecrets, GmvMaxSyncProgress } from '../modules/tiktok-gmv-max/types'

type Request = { id: number; method: string; args?: unknown[] }
type AuthResponse = { authRequestId: number; result?: unknown; error?: string }

let authSequence = 0
const authPending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>()

/** 请主线程代办：auth-request 读写授权，host-request 见 hostBridge.ts（两者共用一套应答编号） */
function mainThreadCall<T>(type: 'auth-request' | 'host-request', action: string, payload: Record<string, unknown>) {
  const authRequestId = ++authSequence
  return new Promise<T>((resolve, reject) => {
    authPending.set(authRequestId, { resolve, reject })
    parentPort?.postMessage({ type, authRequestId, action, payload })
  })
}
const authCall = <T>(action: string, payload: Record<string, unknown>) => mainThreadCall<T>('auth-request', action, payload)
const hostCall = <T>(action: GmvMaxHostAction, payload: Record<string, unknown> = {}) => mainThreadCall<T>('host-request', action, payload)

configureAppPathRuntime({
  userDataDir: String(workerData.userDataDir || ''),
  dataDir: String(workerData.dataDir || ''),
})
configureGmvMaxAuthRuntime({
  encryptionAvailable: () => Boolean(workerData.encryptionAvailable),
  read: (connectionId) => authCall<GmvMaxOAuthSecrets>('read', { connectionId }),
  write: (connectionId, secrets) => authCall<void>('write', { connectionId, secrets }),
  remove: (connectionId) => authCall<void>('remove', { connectionId }),
})
configureGmvMaxHost({
  createCloneDraft: (input) => hostCall('createCloneDraft', { input }),
  getModelCredentials: () => hostCall('getModelCredentials'),
  assertOnDuty: () => hostCall('assertOnDuty'),
})

let dropReads = () => undefined as void
const idle = createIdleGc(() => dropReads())

parentPort?.on('message', async (message: Request | AuthResponse) => {
  if ('authRequestId' in message) {
    const request = authPending.get(message.authRequestId)
    if (!request) return
    authPending.delete(message.authRequestId)
    if (message.error) request.reject(new Error(message.error))
    else request.resolve(message.result)
    return
  }

  idle.begin()
  try {
    if (message.method.startsWith('manager:')) {
      const { managerReads } = await import('../modules/ai-manager/heavyReads')
      const read = managerReads[message.method]
      if (!read) throw new Error(`Unsupported GMV MAX worker method: ${message.method}`)
      parentPort?.postMessage({ id: message.id, result: await read(message.args?.[0]) })
      return
    }
    const { gmvMaxService } = await import('../modules/tiktok-gmv-max/service')
    if (message.method === 'prepareIndexes') {
      // 打开投放库时就会补上缺的索引（见 sqlite.ts）
      const { gmvMaxRepo, gmvNeedsCoverIndex } = await import('../modules/tiktok-gmv-max/sqlite')
      parentPort?.postMessage({ id: message.id, result: !gmvNeedsCoverIndex() })
      // 顺手把看板第一次打开最费时的历史样本先算好
      const { pacingDiagnostics } = await import('../modules/tiktok-gmv-max/profitPacing')
      try { pacingDiagnostics(gmvMaxRepo.listCampaigns()) } catch { /* 真正打开看板时会再算并报错 */ }
      try { gmvMaxRepo.pruneStaleRecords() } catch { /* 正好有别的写入就下次启动再清 */ }
      return
    }
    if (message.method === 'getMixCreatives') {
      // 混剪只要素材成绩：整份工作台有 20 多 MB，别搬去主线程
      const { creativeVideos, instances } = await gmvMaxService.getSopWorkspace()
      parentPort?.postMessage({ id: message.id, result: { creativeVideos, instances: instances.length } })
      return
    }
    const service = gmvMaxService as unknown as Record<string, (...args: any[]) => any>
    const method = service[message.method]
    if (typeof method !== 'function') throw new Error(`Unsupported GMV MAX worker method: ${message.method}`)
    const args = Array.isArray(message.args) ? message.args : []
    if (message.method === 'runSyncJob') {
      const emit = (progress: GmvMaxSyncProgress) => parentPort?.postMessage({ type: 'progress', progress })
      const result = await method.apply(service, [...args, emit])
      parentPort?.postMessage({ id: message.id, result })
      return
    }
    const { cachedGmvRead, dropStaleGmvReads, isCachedGmvRead } = await import('../modules/tiktok-gmv-max/readCache')
    dropReads = dropStaleGmvReads
    const result = isCachedGmvRead(message.method)
      ? await cachedGmvRead(message.method, args, () => method.apply(service, args))
      : await method.apply(service, args)
    parentPort?.postMessage({ id: message.id, result })
  } catch (error) {
    parentPort?.postMessage({ id: message.id, error: error instanceof Error ? error.message : String(error) })
  } finally {
    idle.end()
  }
})
