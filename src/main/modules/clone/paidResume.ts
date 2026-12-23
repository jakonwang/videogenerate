import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { OPEN_TASK_MS } from './paidTask'

/**
 * 平台收下、还没拿到图的任务，一个一个小文件记着，关了软件也还在。
 * 同一张图（要求、比例、参考图都一样）再出的时候先接着查这个任务，平台说没做成或没有了才重新买。
 * 不写进各功能自己的任务记录：那些记录是整条覆盖着存的，几处同时写会把任务号冲掉。
 */
export type OpenTask = { taskId: string; model: string; at: number }

const dir = () => join(getAppPaths().dataDir, 'paid-images')
const short = (text: string | Buffer, size = 40) => createHash('sha1').update(text).digest('hex').slice(0, size)

/** 正有人在等的任务：一次出几张一样的图时，各等各的 */
const claimed = new Set<string>()
/** 这一段流程里还在平台上的任务号 */
export const openTaskScope = new AsyncLocalStorage<Set<string>>()

export async function imageRequestKey(parts: Array<string | undefined>, imagePaths: string[] = []) {
  const images = await Promise.all(imagePaths.map(async (path) => short(await readFile(path).catch(() => path))))
  return short(JSON.stringify([parts, images]), 24)
}

const claim = (taskId: string) => {
  claimed.add(taskId)
  openTaskScope.getStore()?.add(taskId)
}

/** 上次没等到的同一张图；没有返回 null */
export async function takeOpenTask(key: string): Promise<OpenTask | null> {
  for (const name of await readdir(dir()).catch(() => [] as string[])) {
    const path = join(dir(), name)
    if (!name.startsWith(`${key}-`)) {
      const info = await stat(path).catch(() => null)
      if (info && Date.now() - info.mtimeMs > OPEN_TASK_MS) await rm(path, { force: true }).catch(() => undefined)
      continue
    }
    const task: OpenTask | null = await readFile(path, 'utf8').then(JSON.parse).catch(() => null)
    if (!task?.taskId || claimed.has(task.taskId) || !existsSync(path)) continue
    // 一天了还没结果：不再等它，允许重出
    if (!(Date.now() - Number(task.at) < OPEN_TASK_MS)) {
      await rm(path, { force: true }).catch(() => undefined)
      continue
    }
    claim(task.taskId)
    return task
  }
  return null
}

/** 这个任务什么时候交的；没记过返回 undefined */
export async function openTaskAt(taskId: string): Promise<number | undefined> {
  const name = (await readdir(dir()).catch(() => [] as string[])).find((item) => item.endsWith(`-${short(taskId, 12)}.json`))
  return name ? await readFile(join(dir(), name), 'utf8').then((text) => Number(JSON.parse(text).at) || undefined).catch(() => undefined) : undefined
}

export async function keepOpenTask(key: string, task: { taskId: string; model: string }) {
  claim(task.taskId)
  await mkdir(dir(), { recursive: true })
    .then(() => writeFile(join(dir(), `${key}-${short(task.taskId, 12)}.json`), JSON.stringify({ ...task, at: Date.now() })))
    .catch((error) => console.warn('[paid-task] 任务号没存下来', task.taskId, String(error?.message || error)))
}

/** 不等了，任务号留着下次接着查 */
export function releaseTask(taskId: string) {
  claimed.delete(taskId)
}

/** 有结果了（拿到图、平台说没做成、平台没有了）：不用再查 */
export async function closeTask(taskId: string) {
  const end = `-${short(taskId, 12)}.json`
  for (const name of await readdir(dir()).catch(() => [] as string[])) if (name.endsWith(end)) await rm(join(dir(), name), { force: true }).catch(() => undefined)
  claimed.delete(taskId)
  openTaskScope.getStore()?.delete(taskId)
}
