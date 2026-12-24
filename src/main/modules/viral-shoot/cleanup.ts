import { lstat, readdir, realpath, rm } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { pickViralTake, type ViralShootJob } from '../../../shared/viralShoot'

const same = (path: string) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path))

/** 只认这几种自己生成的中间文件，其他的一律不动 */
const MIDDLE = [
  /^ref_\d+\.jpg$/, /^shot_\d+_\d+\.jpg$/, /^sheet_\d+\.jpg$/, /^size-[\w-]+\.jpg$/, /^product[\w-]*\.jpg\.([\w-]+\.)?view\.jpg$/, /^product-close\.jpg$/,
  /^image_\d+_\w+\.png(\.[\w.]+)?$/, /^s\d+_[\w-]+\.mp4(\.part)?$/,
]
const MIDDLE_DIRS = [{ dir: /^check$/, file: /^final_\d+\.jpg$/ }, { dir: /^s\d+_[\w-]+\.mp4\.count$/, file: /^\d+\.jpg$/ }]

export const takeFileName = (shotId: string, taskId: string) => `${shotId}_${taskId.replace(/[^\w-]/g, '_').slice(-60)}.mp4`

/** 还用得着的文件：成片、参考视频、商品图、合格画面、成片用到的视频、「再做一次」能接着用的视频 */
export function neededFiles(job: ViralShootJob, dir: string) {
  const keep = [job.referencePath, job.finalPath, job.musicPath, join(dir, 'final.mp4'), ...(job.kit?.images ?? []), job.kit?.sides, job.kit?.parts, ...(job.kit?.details ?? []), ...(job.finalTakes ?? []), ...(job.oldFinals ?? []).flatMap((old) => [old.path, ...(old.takes ?? [])]), ...Object.values(job.images).flatMap((image) => [image.path, image.pendingPath, image.voided, image.path ? undefined : image.fixFrom, image.path ? undefined : image.alike?.path])]
  for (const [shotId, takes] of Object.entries(job.takes)) {
    keep.push(pickViralTake(takes)?.path)
    for (const take of takes) {
      // 还没等到结果、没检查成的：再做一次时接着用，不用重新花钱
      if (take.status === 'running' || take.unsure) keep.push(take.path, take.taskId && join(dir, takeFileName(shotId, take.taskId)))
      // 老任务没记下成片用了哪几条，剪进去之后才被挑出毛病的也可能在里面，宁可多留
      if (!job.finalTakes && job.finalPath && take.status === 'bad') keep.push(take.path)
    }
  }
  return new Set(keep.filter((path): path is string => Boolean(path)).map(same))
}

/** 文件要删掉的视频，路径也一起清掉 */
export function forgetTakes(job: ViralShootJob, keep: Set<string>) {
  for (const take of Object.values(job.takes).flat()) if (take.path && !keep.has(same(take.path))) delete take.path
}

/** 逐个删中间文件；返回删掉多少字节，有没删成的 done 就是 false，下次再来 */
export async function removeMiddleFiles(root: string, id: string, keep: Set<string>) {
  const result = { bytes: 0, files: 0, done: true }
  if (!/^[\w-]+$/.test(id)) return result
  const dir = join(root, id)
  const real = await realpath(dir).catch(() => '')
  if (!real) return result
  // 任务目录被换成指向别处的链接：不碰
  if (same(real) !== same(join(await realpath(root), id))) return result

  const drop = async (path: string) => {
    if (!same(path).startsWith(same(dir) + sep) || keep.has(same(path))) return
    try {
      const info = await lstat(path)
      if (!info.isFile()) return
      await rm(path)
      result.bytes += info.size
      result.files += 1
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') result.done = false
    }
  }
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isFile() && MIDDLE.some((rule) => rule.test(entry.name))) await drop(join(dir, entry.name))
    const inner = entry.isDirectory() && MIDDLE_DIRS.find((rule) => rule.dir.test(entry.name))
    if (inner) for (const name of await readdir(join(dir, entry.name))) if (inner.file.test(name)) await drop(join(dir, entry.name, name))
  }
  return result
}
