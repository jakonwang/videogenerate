/** 打包和恢复共用：包里的文件清单、边拷边算指纹、报错换成人话 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, mkdir, open, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import type { MovingProgress } from '../../../shared/moving'

export const PACKAGE_DATA = 'data'
export const PACKAGE_FILES = 'files.jsonl'
export const PACKAGE_PREFS = 'ui-prefs.json'
/** 恢复好的数据目录里的记号：这份数据来自哪个包 */
export const RESTORE_MARK = '.klipmill-move-restored.json'
const PART = '.vgpart'
const LANES = 4

export type PackedFile = { rel: string; size: number; mtimeMs: number; hash: string }
export type FoundFile = Omit<PackedFile, 'hash'>

const EXCLUDED_DIRS = new Set(['cache', 'tmp', 'crashdumps', 'diagnostics', 'batch-subtitle-preview', 'own-ai/codex', 'own-ai/codex-home'])
/** 不带走：临时的、登录信息、日志，还有一切能直接运行的东西（防止把木马一起搬过去） */
export const isExcludedFile = (rel: string) =>
  /\.(?:exe|dll|bat|cmd|ps1|vbs|scr|com|msi|lnk|log|vgpart)$|\.sqlite[^/]*-shm$/i.test(rel) || rel === RESTORE_MARK ||
  [...EXCLUDED_DIRS].some((dir) => rel.toLowerCase().startsWith(`${dir}/`))
/** 主文件和 -wal 都算 */
export const isSqliteFamily = (rel: string) => /\.sqlite[^/]*$/i.test(rel)
export const isSqliteMain = (rel: string) => /\.sqlite(?:\.[^/]*)?$/i.test(rel) && !/-(?:wal|shm|journal)$/i.test(rel)
export const isJsonFile = (rel: string) => !isSqliteFamily(rel) && /\.jsonl?(?:\.[^/]*)?$/i.test(rel)

/** 能直接给用户看的错误 */
export class MovingError extends Error {}

const codeOf = (error: unknown) => String((error as NodeJS.ErrnoException)?.code || '')
export const isMissing = (error: unknown) => codeOf(error) === 'ENOENT'
/** 记下正在处理哪个文件，报错时说得出名字 */
const atFile = (error: unknown, rel: string) => {
  if (error && typeof error === 'object') (error as { movingFile?: string }).movingFile ??= rel
  return error
}

/** 盘拔了、盘满了、文件读不了，都换成用户看得懂的话 */
export async function inPlainWords<T>(places: { target: string; roots: string[] }, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (signal.aborted || error instanceof MovingError) throw error
    console.error('[moving]', error)
    const code = codeOf(error)
    const lost = places.roots.find((root) => !existsSync(root))
    if (lost) throw new MovingError(`读不到 ${lost}，硬盘可能断开了，插好后重试，会接着做`)
    if (code === 'ENOSPC') throw new MovingError(`${parse(places.target).root} 空间不够了，腾出地方后重试，会接着做`)
    const file = (error as { movingFile?: string })?.movingFile || (error as NodeJS.ErrnoException)?.path || ''
    if (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY') throw new MovingError(`文件被别的程序占着或没有权限：${file}。关掉占用它的程序后重试`)
    throw new MovingError(`处理文件时出错${file ? `：${file}` : ''}（${code || (error as Error)?.message || error}），请重试`)
  }
}

export function inside(parent: string, child: string) {
  const rel = relative(resolve(parent), resolve(child))
  return !rel || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/** 包不可信：只认老老实实的相对路径 */
export function isSafeRel(rel: unknown): rel is string {
  if (typeof rel !== 'string' || !rel || rel.length > 1000) return false
  return rel.split('/').every((part) => {
    if (!part || part === '.' || part === '..' || /[\\\x00-\x1f]/.test(part)) return false
    return process.platform !== 'win32' || !(/[:*?"<>|]|[. ]$/.test(part) || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))
  })
}

export async function scanFiles(root: string, signal?: AbortSignal): Promise<FoundFile[]> {
  const found: FoundFile[] = []
  const dirs = ['']
  const scanDir = async (dir: string) => {
    // 扫的时候刚好被删掉的跳过；根目录不在就是真错了
    const names = await readdir(join(root, dir), { withFileTypes: true }).catch((error) => {
      if (dir && isMissing(error)) return []
      throw atFile(error, dir)
    })
    await Promise.all(names.map(async (item) => {
      const rel = dir ? `${dir}/${item.name}` : item.name
      if (item.isDirectory()) {
        if (!EXCLUDED_DIRS.has(rel.toLowerCase())) dirs.push(rel)
      } else if (item.isFile() && !isExcludedFile(rel)) {
        const info = await stat(join(root, rel)).catch((error) => { if (isMissing(error)) return null; throw atFile(error, rel) })
        if (info) found.push({ rel, size: info.size, mtimeMs: info.mtimeMs })
      }
    }))
  }
  while (dirs.length) {
    signal?.throwIfAborted()
    await Promise.all(dirs.splice(0, 16).map(scanDir))
  }
  return found
}

export async function eachFile<T>(items: T[], signal: AbortSignal, work: (item: T, buffer: Buffer) => Promise<void>) {
  const queue = items.values()
  let failed = false
  const lane = async () => {
    const buffer = Buffer.allocUnsafe(1024 * 1024)
    for (let next = queue.next(); !next.done && !failed; next = queue.next()) {
      signal.throwIfAborted()
      await work(next.value, buffer)
    }
  }
  // 等所有线都停下再报错，不留还在写的文件
  const results = await Promise.allSettled(Array.from({ length: LANES }, () => lane().catch((error) => { failed = true; throw error })))
  const broken = results.find((result) => result.status === 'rejected')
  if (broken) throw (broken as PromiseRejectedResult).reason
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
/** 杀毒、索引会短暂占着刚写好的文件，等一等再试 */
export async function renameSoon(from: string, to: string, tries = 10) {
  for (let left = tries; ; left -= 1) {
    try {
      return await rename(from, to)
    } catch (error) {
      if (left <= 1 || !['EPERM', 'EACCES', 'EBUSY'].includes(codeOf(error))) throw error
      await wait(200)
    }
  }
}

const madeDirs = new Map<string, Promise<unknown>>()
const ensureDir = (dir: string) => {
  let made = madeDirs.get(dir)
  if (!made) madeDirs.set(dir, made = mkdir(dir, { recursive: true }))
  return made
}
/** 每次任务开头清一次：文件夹可能被删过 */
export const forgetDirs = () => madeDirs.clear()

export async function copyFile(input: { from: string; to: string; rel: string; mtimeMs: number; buffer: Buffer; signal: AbortSignal; onBytes: (bytes: number) => void }): Promise<PackedFile> {
  const { from, to, rel, mtimeMs, buffer, signal } = input
  try {
    await ensureDir(dirname(to))
    const hash = createHash('sha256')
    let size = 0
    const source = await open(from, 'r')
    try {
      const target = await open(to + PART, 'w')
      try {
        for (;;) {
          signal.throwIfAborted()
          const { bytesRead } = await source.read(buffer, 0, buffer.length)
          if (!bytesRead) break
          const chunk = buffer.subarray(0, bytesRead)
          hash.update(chunk)
          for (let at = 0; at < bytesRead;) at += (await target.write(chunk, at, bytesRead - at)).bytesWritten
          size += bytesRead
          input.onBytes(bytesRead)
        }
      } finally {
        await target.close()
      }
    } finally {
      await source.close()
    }
    await finishFile(to, mtimeMs)
    return { rel, size, mtimeMs, hash: hash.digest('hex') }
  } catch (error) {
    throw atFile(error, rel)
  }
}

export async function writeWhole(to: string, content: Buffer | string, mtimeMs?: number) {
  await mkdir(dirname(to), { recursive: true })
  await writeFile(to + PART, content)
  await finishFile(to, mtimeMs)
}

async function finishFile(to: string, mtimeMs?: number) {
  if (mtimeMs !== undefined) await utimes(to + PART, mtimeMs / 1000, mtimeMs / 1000)
  await renameSoon(to + PART, to)
}

export async function hashFile(path: string, buffer: Buffer, signal: AbortSignal) {
  const hash = createHash('sha256')
  const file = await open(path, 'r')
  try {
    for (;;) {
      signal.throwIfAborted()
      const { bytesRead } = await file.read(buffer, 0, buffer.length)
      if (!bytesRead) return hash.digest('hex')
      hash.update(buffer.subarray(0, bytesRead))
    }
  } finally {
    await file.close()
  }
}

/** 文件清单：一行一个。打到一半断了，最后一行可能是残的 */
export async function readFileList(packageDir: string): Promise<{ files: Map<string, PackedFile>; broken: number }> {
  const text = await readFile(join(packageDir, PACKAGE_FILES), 'utf8').catch((error) => { if (isMissing(error)) return ''; throw error })
  const files = new Map<string, PackedFile>()
  let broken = 0
  for (const line of text.split('\n')) {
    if (!line) continue
    try {
      const { rel, size, mtimeMs, hash } = JSON.parse(line) as PackedFile
      if (!isSafeRel(rel) || !Number.isSafeInteger(size) || size < 0 || !Number.isFinite(mtimeMs) || !/^[0-9a-f]{64}$/.test(hash)) throw new Error('bad line')
      files.set(rel, { rel, size, mtimeMs, hash })
    } catch {
      broken += 1
    }
  }
  return { files, broken }
}

export const fileLine = (file: PackedFile) => `${JSON.stringify({ rel: file.rel, size: file.size, mtimeMs: file.mtimeMs, hash: file.hash })}\n`

export async function isPlainFile(path: string) {
  return lstat(path).then((info) => info.isFile(), (error) => { if (isMissing(error)) return false; throw error })
}

export function openSqlite(path: string) {
  const Sqlite = require('better-sqlite3')
  return new Sqlite(path)
}

/** 进度一秒报几次就够 */
export function progressReporter(onProgress?: (progress: MovingProgress) => void) {
  const now: MovingProgress = { phase: 'scan', doneFiles: 0, totalFiles: 0, doneBytes: 0, totalBytes: 0 }
  let last = 0
  const send = (force = false) => {
    if (!force && Date.now() - last < 300) return
    last = Date.now()
    onProgress?.({ ...now, doneBytes: Math.min(now.doneBytes, now.totalBytes) })
  }
  return {
    phase(phase: MovingProgress['phase'], totalFiles: number, totalBytes: number) {
      Object.assign(now, { phase, doneFiles: 0, doneBytes: 0, totalFiles, totalBytes })
      send(true)
    },
    bytes(count: number) { now.doneBytes += count; send() },
    file() { now.doneFiles += 1; send(now.doneFiles === now.totalFiles) },
  }
}

export const removeFile = (path: string) => rm(path, { force: true })
