import { parentPort, workerData } from 'node:worker_threads'
import { createIdleGc } from '../lib/idleGc'
import { configureAppPathRuntime } from '../lib/paths'
import { dropRealProfit, readRealProfit, type RealProfitRequest } from '../modules/seller-inventory/realProfitReader'

/** 真实盈利在这里算：要读几万行订单和结算，放主线程会卡住整个软件。只读，不写库 */
configureAppPathRuntime({ userDataDir: String(workerData.userDataDir || ''), dataDir: String(workerData.dataDir || '') })
const idle = createIdleGc(dropRealProfit)

parentPort?.on('message', ({ id, input }: { id: number; input: RealProfitRequest }) => {
  idle.begin()
  try {
    parentPort?.postMessage({ id, result: readRealProfit(input) })
  } catch (error) {
    parentPort?.postMessage({ id, error: error instanceof Error ? error.message : String(error) })
  } finally {
    idle.end()
  }
})
