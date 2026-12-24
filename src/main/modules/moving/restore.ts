/**
 * 搬家恢复：先拷到旁边的 <目标>.incoming，核对、改好以后再整个换过去；原来的数据改名留着，不删。
 * 随时被关掉都能重来：没换过去之前原来的数据没动过，换到一半（目标不在、.incoming 已就绪）会接着换完。
 */
import { lstat, mkdir, readdir, readFile, rmdir, stat, utimes } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, dirname, join, parse, posix, resolve, win32 } from 'node:path'
import { MOVING_MANIFEST, MOVING_PACKAGE_VERSION, type MovingManifest, type MovingProgress } from '../../../shared/moving'
import {
  copyFile, eachFile, forgetDirs, hashFile, inPlainWords, inside, isExcludedFile, isJsonFile, isMissing, isPlainFile, isSqliteFamily, isSqliteMain,
  MovingError, openSqlite, PACKAGE_DATA, PACKAGE_FILES, PACKAGE_PREFS, progressReporter, readFileList, removeFile, renameSoon, RESTORE_MARK, writeWhole,
  type PackedFile,
} from './packageFiles'
import { createPathRewrite, rewriteSqlite, type Rewrite } from './rewritePaths'

/** ready：核对和改写都做完了，只差换过去 */
type Mark = { id: string; ready: boolean; keptOld?: string }

const REPACK = '回原来的电脑，换一个空文件夹重新打包'

const readJson = async (path: string) => JSON.parse(await readFile(path, 'utf8'))

async function findPackage(picked: string): Promise<string> {
  const has = (dir: string, name: string) => existsSync(join(dir, name))
  if (has(picked, MOVING_MANIFEST)) return picked
  const names = await readdir(picked, { withFileTypes: true }).catch((error) => {
    throw new MovingError(isMissing(error) ? `找不到 ${picked}，硬盘可能断开了` : `打不开 ${picked}`)
  })
  const unfinished = (dir: string) => has(dir, PACKAGE_FILES) && has(dir, PACKAGE_DATA)
  if (unfinished(picked)) throw new MovingError('这个搬家包还没打完，回原来的电脑接着打完再来')
  const children = names.filter((item) => item.isDirectory()).map((item) => join(picked, item.name))
  const ready = children.filter((dir) => has(dir, MOVING_MANIFEST))
  if (ready.length === 1) return ready[0]
  if (ready.length > 1) throw new MovingError(`这里有 ${ready.length} 个搬家包，点进去选其中一个`)
  if (children.some(unfinished)) throw new MovingError('这里的搬家包还没打完，回原来的电脑接着打完再来')
  throw new MovingError('这个文件夹里没有搬家包，选名字是「KLIPMILL搬家-日期」的那个文件夹')
}

/** picked 可以是包本身，也可以是只放着一个包的上层文件夹；source 是真正的包 */
export async function readPackage(picked: string, platform: string): Promise<{ manifest: MovingManifest; source: string }> {
  const source = await findPackage(resolve(picked))
  const manifest = await readJson(join(source, MOVING_MANIFEST)).catch(() => null) as MovingManifest | null
  const damaged = new MovingError(`搬家包的说明文件坏了（${MOVING_MANIFEST}），${REPACK}`)
  if (!manifest || !Number.isInteger(manifest.version)) throw damaged
  if (manifest.version > MOVING_PACKAGE_VERSION) throw new MovingError('这个包是更新版本的软件打的，先把这台电脑的软件更新到最新版')
  if ([manifest.lineage, manifest.appVersion, manifest.platform, manifest.fromName, manifest.dataDir].some((value) => typeof value !== 'string' || !value)
    || ![manifest.createdAt, manifest.files, manifest.bytes].every((value) => Number.isFinite(value) && value >= 0)
    || !(win32.isAbsolute(manifest.dataDir) || posix.isAbsolute(manifest.dataDir)) || manifest.dataDir.length > 1000) throw damaged
  if (manifest.platform !== platform) {
    const label = (name: string) => ({ win32: 'Windows', darwin: 'Mac' })[name] || name
    throw new MovingError(`这个包是 ${label(manifest.platform)} 电脑打的，不能恢复到 ${label(platform)} 电脑`)
  }
  return { manifest, source }
}

const readMark = (dir: string) => readJson(join(dir, RESTORE_MARK)).catch(() => null) as Promise<Mark | null>
const writeMark = (dir: string, mark: Mark) => writeWhole(join(dir, RESTORE_MARK), JSON.stringify(mark))
const listDir = (dir: string) => readdir(dir).catch((error) => { if (isMissing(error)) return null; throw error })

export async function restoreData(input: {
  source: string
  target: string
  platform: string
  signal: AbortSignal
  onProgress?: (progress: MovingProgress) => void
}): Promise<{ manifest: MovingManifest; keptOld?: string; prefs: Record<string, string> }> {
  const { signal } = input
  const { manifest, source } = await readPackage(input.source, input.platform)
  const target = resolve(input.target)
  const staging = `${target}.incoming`
  if (dirname(target) === target) throw new MovingError('不能直接放在盘的最外层，选一个文件夹')
  if (inside(source, target) || inside(target, source) || inside(staging, source)) throw new MovingError('数据不能放在搬家包里面，换一个位置')

  return inPlainWords({ target, roots: [source, parse(target).root] }, signal, async () => {
    const report = progressReporter(input.onProgress)
    report.phase('scan', 0, 0)
    const id = `${manifest.lineage}/${manifest.createdAt}`
    const rewrite = resolve(manifest.dataDir) === target ? null : createPathRewrite(manifest.dataDir, target)
    const prefs = await readPrefs(source, rewrite)
    const result = (mark: Mark) => ({ manifest, prefs, ...(mark.keptOld ? { keptOld: mark.keptOld } : {}) })

    const finished = await readMark(target)
    if (finished?.id === id) return result(finished)

    let mark = await readMark(staging)
    if (mark?.id !== id || !mark.ready) {
      if (!mark && (await listDir(staging))?.length) throw new MovingError(`${staging} 里有别的东西，先把它改个名字再重试`)
      mark = { id, ready: false, keptOld: mark?.keptOld }
      await mkdir(staging, { recursive: true })
      await writeMark(staging, mark)
      await stage({ source, staging, manifest, rewrite, signal, report })
      mark.ready = true
      await writeMark(staging, mark)
    }

    signal.throwIfAborted()
    report.phase('finish', 0, 0)
    return result(await swap(staging, target, mark))
  })
}

/** 恢复的结果记好以后调：去掉记号，以后想用同一个包再恢复一次才会真的重做 */
export const clearRestoreMark = (target: string) => removeFile(join(resolve(target), RESTORE_MARK))

async function readPrefs(source: string, rewrite: Rewrite | null) {
  const raw = await readJson(join(source, PACKAGE_PREFS)).catch(() => null)
  const items = raw && typeof raw === 'object' ? Object.entries(raw).filter((item): item is [string, string] => typeof item[1] === 'string') : []
  return Object.fromEntries(items.map(([key, value]) => [key, rewrite ? rewrite(value) : value]))
}

/** 拷到旁边、逐个核对，再改位置、检查数据库 */
async function stage(input: { source: string; staging: string; manifest: MovingManifest; rewrite: Rewrite | null; signal: AbortSignal; report: ReturnType<typeof progressReporter> }) {
  const { source, staging, manifest, rewrite, signal, report } = input
  const { files: listed, broken } = await readFileList(source)
  const files = [...listed.values()]
  const names = new Set(files.map((file) => file.rel.toLowerCase()))
  if (broken || files.length !== manifest.files || names.size !== files.length || files.some((file) => isExcludedFile(file.rel))) {
    throw new MovingError(`搬家包的文件清单坏了（${PACKAGE_FILES}），${REPACK}`)
  }
  forgetDirs()

  // 数据库和 JSON 会被改写，每次都重拷；尤其不能让旧的 -wal 留在新拷的库旁边
  const mutable = (rel: string) => isSqliteFamily(rel) || isJsonFile(rel)
  await cleanStaging(staging, (rel) => rel === RESTORE_MARK || (listed.has(rel) && !mutable(rel)), signal)

  report.phase('copy', files.length, manifest.bytes)
  const checkedDirs = new Set<string>()
  /** 文件时间只能存到微秒左右；记录里按旧时间认文件的，要跟着改成新电脑上的数 */
  const times = new Map<string, string>()
  await eachFile(files, signal, async (file, buffer) => {
    const from = join(source, PACKAGE_DATA, file.rel)
    const to = join(staging, file.rel)
    await assertInPackage(source, file.rel, checkedDirs)
    const there = mutable(file.rel) ? null : await stat(to).catch(() => null)
    if (there?.size === file.size && await hashFile(to, buffer, signal) === file.hash) {
      report.bytes(file.size)
    } else {
      const copied = await copyFile({ from, to, rel: file.rel, mtimeMs: file.mtimeMs, buffer, signal, onBytes: report.bytes })
      if (copied.size !== file.size || copied.hash !== file.hash) {
        await removeFile(to)
        throw new MovingError(`搬家包里的文件坏了：${file.rel}。${REPACK}`)
      }
    }
    const now = (await stat(to)).mtimeMs
    if (now !== file.mtimeMs) times.set(String(file.mtimeMs), String(now))
    report.file()
  })

  const changing = files.filter((file) => isJsonFile(file.rel) || isSqliteMain(file.rel))
  report.phase('rewrite', changing.length, changing.reduce((sum, file) => sum + file.size, 0))
  for (const file of changing) {
    signal.throwIfAborted()
    if (isJsonFile(file.rel)) await fixJson(staging, file, rewrite, times)
    else await fixSqlite(staging, file, rewrite, signal)
    report.bytes(file.size)
    report.file()
  }
}

/** 上次拷到一半留下的：清单里有的留着待核对，其他都清掉 */
async function cleanStaging(root: string, keep: (rel: string) => boolean, signal: AbortSignal, dir = '') {
  for (const item of await readdir(join(root, dir), { withFileTypes: true })) {
    signal.throwIfAborted()
    const rel = dir ? `${dir}/${item.name}` : item.name
    if (item.isDirectory()) await cleanStaging(root, keep, signal, rel)
    else if (!item.isFile() || !keep(rel)) await removeFile(join(root, rel))
  }
}

/** 包里的文件和它的每层文件夹都得是真的，不能是指到别处的快捷链接 */
async function assertInPackage(source: string, rel: string, checked: Set<string>) {
  const parts = [PACKAGE_DATA, ...rel.split('/').slice(0, -1)]
  for (let count = 1; count <= parts.length; count += 1) {
    const dir = join(source, ...parts.slice(0, count))
    if (checked.has(dir)) continue
    const info = await lstat(dir).catch((error) => { if (isMissing(error)) return null; throw error })
    if (!info && existsSync(source)) throw new MovingError(`搬家包里少了文件：${rel}。${REPACK}`)
    if (info && !info.isDirectory()) throw new MovingError(`搬家包里有不该有的链接：${rel}。${REPACK}`)
    checked.add(dir)
  }
  // 盘拔了也是「没有这个文件」，那种情况交给外面说
  if (!await isPlainFile(join(source, PACKAGE_DATA, rel)) && existsSync(source)) throw new MovingError(`搬家包里少了文件：${rel}。${REPACK}`)
}

async function fixJson(staging: string, file: PackedFile, rewrite: Rewrite | null, times: Map<string, string>) {
  const path = join(staging, file.rel)
  const text = await readFile(path, 'utf8')
  const next = (rewrite ? rewrite(text) : text).replace(/(?<![\d.])\d{13}\.\d+/g, (value) => times.get(value) ?? value)
  if (next !== text) await writeWhole(path, next, file.mtimeMs)
}

async function fixSqlite(staging: string, file: PackedFile, rewrite: Rewrite | null, signal: AbortSignal) {
  const path = join(staging, file.rel)
  // 只是个备份：坏了也不耽误用
  const spare = !/\.sqlite$/i.test(file.rel)
  try {
    const db = openSqlite(path)
    try {
      db.pragma('trusted_schema = OFF')
      if (rewrite) {
        await rewriteSqlite(db, rewrite, async () => {
          await new Promise((next) => setImmediate(next))
          signal.throwIfAborted()
        })
      }
      db.pragma('wal_checkpoint(TRUNCATE)')
      if (db.pragma('quick_check', { simple: true }) !== 'ok') throw Object.assign(new Error('quick_check'), { code: 'SQLITE_CORRUPT' })
    } finally {
      db.close()
    }
  } catch (error) {
    if (signal.aborted || !/^SQLITE_(?:CORRUPT|NOTADB)/.test(String((error as { code?: string })?.code))) throw error
    if (!spare) throw new MovingError(`数据库坏了：${file.rel}。它在原来的电脑上就有问题，把这句话发给客服`)
    console.warn('[moving] backup database skipped', file.rel)
  }
  await utimes(path, file.mtimeMs / 1000, file.mtimeMs / 1000)
}

/** 原来的数据改名留着，新的换上去 */
async function swap(staging: string, target: string, mark: Mark): Promise<Mark> {
  const there = await listDir(target)
  let moved = ''
  if (there?.length) {
    const kept = freeName(`${target}.before-move-${stamp(new Date())}`)
    // 上次已经挪走过一份：那份才是原来的数据，这次挪的只是重开时新建的空架子
    if (!mark.keptOld || !existsSync(mark.keptOld)) {
      mark = { ...mark, keptOld: kept }
      await writeMark(staging, mark)
    }
    await move(target, kept)
    moved = kept
  } else if (there) {
    await rmdir(target)
  }
  try {
    await move(staging, target)
  } catch (error) {
    // 换不过去就把原来的放回去，别让用户打开是空的
    if (moved) await renameSoon(moved, target).catch(() => undefined)
    throw error
  }
  return mark
}

async function move(from: string, to: string) {
  try {
    await renameSoon(from, to, 25)
  } catch (error) {
    if (!['EPERM', 'EACCES', 'EBUSY'].includes(String((error as NodeJS.ErrnoException)?.code))) throw error
    throw new MovingError(`文件夹「${basename(from)}」被别的程序占着，关掉打开着它的窗口和程序后重试`)
  }
}

function freeName(path: string) {
  let name = path
  for (let count = 2; existsSync(name); count += 1) name = `${path}-${count}`
  return name
}

function stamp(now: Date) {
  const two = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
}
