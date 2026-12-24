import type { ModelCredentials } from '../clone/types'

/**
 * GMV MAX 需要主进程其它模块代办的事：创建复刻草稿、读取 AI 模型凭据、确认是不是这台在干活。
 *
 * GMV 服务跑在 worker 线程里。直接 import 复刻模块会把整套复刻流水线（约 2 MB 代码、~80 MB 内存）
 * 一起加载进 worker，所以这里只留接口：主线程由 mainHost.ts 直接调用复刻模块，
 * worker 线程把请求发回主线程代办（见 workers/gmvMaxWorker.ts、workerClient.ts）。
 */
export type GmvMaxCloneDraftInput = {
  locale: 'vi-VN' | 'zh-CN'
  strength: 'structure'
  runMode: 'manual'
  title: string
  description: string
}

export type GmvMaxHost = {
  createCloneDraft(input: GmvMaxCloneDraftInput): Promise<{ projectId: string }>
  getModelCredentials(): Promise<ModelCredentials>
  /** 改投放之前先确认是这台电脑在干活；交接了、确认不了就抛错 */
  assertOnDuty(): Promise<void>
}

export type GmvMaxHostAction = keyof GmvMaxHost

let host: GmvMaxHost | null = null

export function configureGmvMaxHost(value: GmvMaxHost | null) {
  host = value
}

export function gmvMaxHost(): GmvMaxHost {
  if (!host) throw new Error('GMV MAX host bridge is not configured.')
  return host
}

/** 只有单独测服务时才没接上主线程 */
export const assertGmvOnDuty = async () => { await host?.assertOnDuty() }
