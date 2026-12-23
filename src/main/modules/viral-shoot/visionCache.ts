import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'

/**
 * 看过的结果存起来，下次同一张商品图、同一条参考视频不再花钱看。
 * 名字里带着图片内容和提示词的指纹：换了图、改了提示词，自然对不上，就会重新看。
 */
const DAY_MS = 24 * 3600_000
const KEEP_MS = 30 * DAY_MS
/** 没看出能数的特征：可能只是那次没看清，过一天再试 */
export const SHORT_KEEP_MS = DAY_MS

const cacheDir = () => join(getAppPaths().dbDir, 'viral-vision')
const cachePath = (key: string) => join(cacheDir(), `${key}.json`)

export function fileHash(path: string) {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(path).on('data', (chunk) => hash.update(chunk)).on('error', reject).on('end', () => resolve(hash.digest('hex')))
  })
}

/** 名字 + 看的内容 + 当时用的提示词 */
export const visionKey = (name: string, ...parts: unknown[]) => `${name}-${createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)}`

/** 同一个商品几条片子一起开工时，只看一次，其余的等它 */
const asking = new Map<string, Promise<unknown>>()
let pruned = 0

async function prune() {
  if (Date.now() - pruned < DAY_MS) return
  pruned = Date.now()
  for (const name of await readdir(cacheDir()).catch(() => [] as string[])) {
    const path = join(cacheDir(), name)
    const info = await stat(path).catch(() => null)
    if (info && Date.now() - info.mtimeMs > KEEP_MS) await rm(path, { force: true }).catch(() => undefined)
  }
}

export async function readSeen<T>(key: string): Promise<T | undefined> {
  const saved = await readJsonFile<{ until: number; value: T } | null>(cachePath(key), null)
  return saved && saved.until > Date.now() ? saved.value : undefined
}

export async function saveSeen(key: string, value: unknown, keepMs = KEEP_MS) {
  // 存不下来只是下次再看一遍，不能影响片子
  await writeJsonFile(cachePath(key), { until: Date.now() + keepMs, value }).catch((error) => console.warn('[viral-shoot] 看图结果没存下来', String((error as Error)?.message || error).slice(0, 200)))
  void prune()
}

export async function forgetSeen(key: string) {
  await Promise.all([cachePath(key), `${cachePath(key)}.bak`].map((path) => rm(path, { force: true }).catch(() => undefined)))
}

/** 有就直接用；没有才问。keepMs 是 0 表示这次没看成，不存 */
export async function seenOrAsk<T>(key: string, ask: () => Promise<{ value: T; keepMs?: number }>, fresh = false): Promise<T> {
  if (!fresh) {
    const waiting = asking.get(key) as Promise<T> | undefined
    if (waiting) return await waiting
  }
  const task = (async () => {
    const saved = fresh ? undefined : await readSeen<T>(key)
    if (saved !== undefined) return saved
    const { value, keepMs = KEEP_MS } = await ask()
    if (keepMs > 0) await saveSeen(key, value, keepMs)
    return value
  })()
  asking.set(key, task)
  try {
    return await task
  } finally {
    if (asking.get(key) === task) asking.delete(key)
  }
}
