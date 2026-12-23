import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Worker, type WorkerOptions } from 'node:worker_threads'
import { getMainRuntimeDir } from './paths'

/**
 * 启动主进程的 worker 线程。构建后脚本是 out/main/<name>.js；
 * 直接从源码跑（测试用 tsx）时没有构建产物，就加载 src/main/workers/<name>.ts——
 * worker 线程不会继承 tsx 的加载器，所以先在线程里注册 tsx 再加载。
 */
export function createMainWorker(name: string, options: WorkerOptions = {}) {
  const built = join(getMainRuntimeDir(), `${name}.js`)
  const source = join(__dirname, '..', 'workers', `${name}.ts`)
  if (existsSync(built) || !existsSync(source)) return new Worker(built, options)
  return new Worker(`require('tsx/cjs'); require('tsx/esm/api').register(); require(${JSON.stringify(source)})`, { ...options, eval: true })
}
