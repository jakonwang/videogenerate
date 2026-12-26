import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Worker, type WorkerOptions } from 'node:worker_threads'
import { getMainRuntimeDir } from './paths'

/** 每种后台线程开过几次、现在开着几个：排查内存只涨不降时，对照是不是跟着线程开关涨 */
const counts = new Map<string, { started: number; alive: number }>()
export const workerCounts = () => Object.fromEntries([...counts].map(([name, count]) => [name, { ...count }]))
function counted(name: string, worker: Worker) {
  const count = counts.get(name) ?? { started: 0, alive: 0 }
  counts.set(name, count)
  count.started += 1
  count.alive += 1
  worker.once('exit', () => { count.alive -= 1 })
  return worker
}

/**
 * 启动主进程的 worker 线程。构建后脚本是 out/main/<name>.js；
 * 直接从源码跑（测试用 tsx）时没有构建产物，就加载 src/main/workers/<name>.ts——
 * worker 线程不会继承 tsx 的加载器，所以先在线程里注册 tsx 再加载。
 */
export function createMainWorker(name: string, options: WorkerOptions = {}) {
  const built = join(getMainRuntimeDir(), `${name}.js`)
  const source = join(__dirname, '..', 'workers', `${name}.ts`)
  if (existsSync(built) || !existsSync(source)) return counted(name, new Worker(built, options))
  return counted(name, new Worker(`require('tsx/cjs'); require('tsx/esm/api').register(); require(${JSON.stringify(source)})`, { ...options, eval: true }))
}
