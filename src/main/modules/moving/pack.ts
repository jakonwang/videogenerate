/** 搬家打包：把数据目录拷进包里。断了可以接着打；最后才写 klipmill-move.json，没有它就是没打完 */
import { createHash } from 'node:crypto'
import { mkdir, open, readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { MOVING_MANIFEST, MOVING_PACKAGE_VERSION, type MovingManifest, type MovingProgress } from '../../../shared/moving'
import {
  copyFile, eachFile, fileLine, forgetDirs, inPlainWords, inside, isSafeRel, isSqliteFamily, isSqliteMain, MovingError, PACKAGE_DATA, PACKAGE_FILES,
  PACKAGE_PREFS, progressReporter, readFileList, removeFile, scanFiles, writeWhole, type FoundFile, type PackedFile,
} from './packageFiles'
import { cleanJsonText, cleanSqlite, isSecretSqlite, jsonCleanerFor } from './secrets'

export async function planPack({ dataDir }: { dataDir: string }): Promise<{ files: number; bytes: number }> {
  const files = await scanFiles(dataDir)
  return { files: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0) }
}

export async function packData(input: {
  dataDir: string
  dest: string
  manifest: Omit<MovingManifest, 'files' | 'bytes' | 'version'>
  prefs?: Record<string, string>
  signal: AbortSignal
  onProgress?: (progress: MovingProgress) => void
}): Promise<MovingManifest> {
  const { signal } = input
  const dataDir = resolve(input.dataDir)
  const dest = resolve(input.dest)
  if (inside(dataDir, dest)) throw new MovingError('搬家包不能放在软件的数据文件夹里面，换一个位置')
  const packed = join(dest, PACKAGE_DATA)
  const listPath = join(dest, PACKAGE_FILES)

  return inPlainWords({ target: dest, roots: [dataDir, dest] }, signal, async () => {
    const report = progressReporter(input.onProgress)
    report.phase('scan', 0, 0)
    forgetDirs()
    await mkdir(packed, { recursive: true })
    await removeFile(join(dest, MOVING_MANIFEST))

    const [{ files: before }, scanned] = await Promise.all([readFileList(dest), scanFiles(dataDir, signal)])
    // 要去掉密钥的库会并成一个文件，它的 -wal 不带
    const found = scanned.filter((file) => !isSecretSqlite(file.rel) || isSqliteMain(file.rel))
    const odd = found.find((file) => !isSafeRel(file.rel))
    if (odd) throw new MovingError(`这个文件的名字太特殊，搬不了，改个名字再打包：${odd.rel}`)
    const present = new Set(found.map((file) => file.rel))
    for (const rel of before.keys()) {
      if (present.has(rel)) continue
      await removeFile(join(packed, rel))
      before.delete(rel)
    }
    await writeWhole(listPath, [...before.values()].map(fileLine).join(''))

    report.phase('copy', found.length, found.reduce((sum, file) => sum + file.size, 0))
    const done = new Map<string, PackedFile>()
    const list = await open(listPath, 'a')
    try {
      const keep = async (file: PackedFile) => {
        done.set(file.rel, file)
        await list.appendFile(fileLine(file))
        report.file()
      }
      const putWhole = async (file: FoundFile, content: Buffer) => {
        await writeWhole(join(packed, file.rel), content, file.mtimeMs)
        report.bytes(file.size)
        await keep({ ...file, size: content.length, hash: createHash('sha256').update(content).digest('hex') })
      }
      const pack = async (file: FoundFile, buffer: Buffer) => {
        const from = join(dataDir, file.rel)
        const clean = jsonCleanerFor(file.rel)
        if (clean) return putWhole(file, Buffer.from(cleanJsonText(await readFile(from, 'utf8'), clean)))
        const old = before.get(file.rel)
        if (old && !isSqliteFamily(file.rel) && old.size === file.size && old.mtimeMs === file.mtimeMs
          && (await stat(join(packed, file.rel)).catch(() => null))?.size === file.size) {
          done.set(file.rel, old)
          report.bytes(file.size)
          return report.file()
        }
        await keep(await copyFile({ from, to: join(packed, file.rel), rel: file.rel, mtimeMs: file.mtimeMs, buffer, signal, onBytes: report.bytes }))
      }

      await eachFile(found.filter((file) => !isSqliteFamily(file.rel)), signal, pack)
      // 数据库放最后、每次都重拷：主文件和 -wal 必须是同一时刻的
      for (const file of found.filter((item) => isSqliteFamily(item.rel))) {
        signal.throwIfAborted()
        if (isSecretSqlite(file.rel)) await putWhole(file, await cleanSqlite(join(dataDir, file.rel)))
        else await pack(file, Buffer.allocUnsafe(1024 * 1024))
      }
    } finally {
      await list.close()
    }

    signal.throwIfAborted()
    report.phase('finish', 0, 0)
    const files = [...done.values()].sort((a, b) => (a.rel < b.rel ? -1 : 1))
    await writeWhole(listPath, files.map(fileLine).join(''))
    await writeWhole(join(dest, PACKAGE_PREFS), JSON.stringify(input.prefs || {}))
    const manifest: MovingManifest = { ...input.manifest, version: MOVING_PACKAGE_VERSION, files: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0) }
    await writeWhole(join(dest, MOVING_MANIFEST), JSON.stringify(manifest, null, 2))
    return manifest
  })
}
