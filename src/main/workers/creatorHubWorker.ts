import { parentPort, workerData } from 'node:worker_threads'
import { createIdleGc } from '../lib/idleGc'
import { configureAppPathRuntime } from '../lib/paths'
import { seedCnyRates } from '../modules/money/rates'
import { collectWantedAvatars, takeWantedAvatars } from '../modules/tiktok-creator-hub/avatarCache'
import type { HubReply, HubTask } from '../modules/tiktok-creator-hub/hubWorker'
import { ledgerService } from '../modules/tiktok-creator-hub/ledger'
import { creatorMoneyService } from '../modules/tiktok-creator-hub/moneyReport'
import { creatorPicksService } from '../modules/tiktok-creator-hub/picks'
import { onOrderIndexProgress, orderIndexJobs, syncOrdersVersion } from '../modules/tiktok-creator-hub/repo'

/** 达人算账、建订单索引在这里跑：几万行订单放主线程会卡住整个软件 */
configureAppPathRuntime({ userDataDir: String(workerData.userDataDir || ''), dataDir: String(workerData.dataDir || '') })
collectWantedAvatars()
onOrderIndexProgress((progress) => parentPort?.postMessage({ progress } satisfies HubReply))
const idle = createIdleGc()

type Run = (...args: never[]) => unknown
const jobs: Record<string, Run> = {
  'index.build': orderIndexJobs.build,
  'index.retryLoose': orderIndexJobs.retryLoose,
  'money.report': creatorMoneyService.report,
  'money.rows': creatorMoneyService.rows,
  'money.map': creatorMoneyService.map,
  'money.product': creatorMoneyService.product,
  'money.soldPairs': creatorMoneyService.soldPairs,
  'picks.compute': creatorPicksService.compute,
  'ledger.list': ledgerService.list,
  'ledger.listPacked': ledgerService.listPacked,
  'ledger.rowsFor': ledgerService.rowsFor,
  'ledger.detail': ledgerService.detail,
  'ledger.previewRules': ledgerService.previewRules,
}

parentPort?.on('message', async ({ id, op, args, ordersVersion, rates }: HubTask) => {
  idle.begin()
  try {
    syncOrdersVersion(ordersVersion)
    seedCnyRates(rates)
    const run = jobs[op]
    if (!run) throw new Error(`CREATOR_HUB_WORKER_UNKNOWN:${op}`)
    const result = await run(...args as never[])
    const avatars = takeWantedAvatars()
    // 大名单已经打包成字节：直接移交，不复制
    parentPort?.postMessage({ id, result, avatars } satisfies HubReply, result instanceof Uint8Array ? [result.buffer as ArrayBuffer] : [])
  } catch (error) {
    parentPort?.postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies HubReply)
  } finally {
    idle.end()
  }
})
