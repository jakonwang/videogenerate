/** 设置 → 换电脑：选文件夹、看大小、确认后重启进搬家小窗口（真正的打包和恢复在 modules/moving/boot.ts） */
import { app, dialog, type IpcMain } from 'electron'
import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, statfs, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, isAbsolute, resolve } from 'node:path'
import type { MovingPlan, MovingResult, MovingSourceInfo } from '../../shared/moving'
import { compareVersions } from '../lib/cloudLicense'
import { sendingCount } from '../lib/alwaysOn'
import { getAppPaths } from '../lib/paths'
import { writeDuty } from '../modules/moving/duty'
import { planPack } from '../modules/moving/pack'
import { readPackage } from '../modules/moving/restore'
import { restartApp } from '../modules/moving/restart'
import { museCreativeStudioService } from '../modules/muse-creative-studio/service'

const GB = 1024 ** 3
/** 留一点余量，别把盘写满 */
const SPARE = 2 * GB
const space = (need: number, free: number) => {
  const missingBytes = Math.max(0, need + SPARE - free)
  return { missingBytes, enough: !missingBytes }
}

const inside = (parent: string, child: string) => {
  const path = relative(resolve(parent), resolve(child))
  return !path || (!path.startsWith('..') && !isAbsolute(path))
}

/** 目标文件夹可能还没建，找最近一层存在的上级看剩余空间 */
async function freeBytes(path: string) {
  let at = resolve(path)
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at)
  const disk = await statfs(at)
  return disk.bavail * disk.bsize
}

const attempt = async <T extends object>(work: () => Promise<T>): Promise<MovingResult<T>> => {
  try {
    return { ok: true, ...(await work()) }
  } catch (error) {
    return { ok: false, error: (error as Error)?.message || '没做成，再试一次' }
  }
}

async function pickFolder(title: string) {
  const picked = await dialog.showOpenDialog({ title, properties: ['openDirectory', 'createDirectory'] })
  return picked.canceled ? null : picked.filePaths[0] || null
}

function assertOutside(path: string) {
  const { userData, dataDir } = getAppPaths()
  if (inside(userData, path) || inside(dataDir, path)) throw new Error('不能放在软件自己的数据文件夹里，换一个位置（最好是移动硬盘）')
}

async function assertWritable(dir: string) {
  const probe = join(dir, `.klipmill-${process.pid}.tmp`)
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(probe, '')
    await rm(probe, { force: true })
  } catch {
    throw new Error('这个位置写不进去，换一个文件夹')
  }
}

function dayStamp(now = new Date()) {
  const two = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
}

async function makePlan(dest: string): Promise<MovingPlan> {
  assertOutside(dest)
  const plan = await planPack({ dataDir: getAppPaths().dataDir })
  // 上次没打完的接着打，已经拷过去的不再占新空间
  const copied = existsSync(join(dest, 'data')) ? (await planPack({ dataDir: join(dest, 'data') })).bytes : 0
  const free = await freeBytes(dest)
  return { ...plan, dest, freeBytes: free, ...space(plan.bytes - copied, free) }
}

async function sourceInfo(picked: string, target: string): Promise<MovingSourceInfo> {
  const { manifest, source } = await openPackage(picked)
  if (compareVersions(app.getVersion(), manifest.appVersion) < 0) throw new Error(`这个包是 ${manifest.appVersion} 版打的，先把这台电脑的软件更新到最新版`)
  if (inside(source, target) || inside(target, source)) throw new Error('数据不能放在搬家包里面，换一个位置')
  const free = await freeBytes(target)
  const files = await readdir(target).catch(() => [])
  return { source, manifest, target, freeBytes: free, ...space(manifest.bytes, free), hasData: files.length > 0 }
}

async function openPackage(picked: string) {
  return readPackage(picked, process.platform)
}

export function registerMovingIpc(ipcMain: IpcMain) {
  ipcMain.handle('moving:pickPackDest', async () => {
    const picked = await pickFolder('选一个放搬家包的位置（最好是移动硬盘）')
    if (!picked) return null
    return attempt(async () => {
      const dest = /^KLIPMILL搬家-/.test(basename(picked)) ? picked : join(picked, `KLIPMILL搬家-${dayStamp()}`)
      return { plan: await makePlan(dest) }
    })
  })

  ipcMain.handle('moving:startPack', async (_event, input: { dest: string }) => attempt(async () => {
    const dest = resolve(String(input?.dest || ''))
    const plan = await makePlan(dest)
    if (!plan.enough) throw new Error('这个位置空间不够，换一个')
    if (sendingCount() > 0) throw new Error('有视频正在发布，等它发完再打包')
    if (museCreativeStudioService.activeJobs() > 0) throw new Error('Muse 创意室还有任务在跑，等它做完再打包')
    await assertWritable(dest)
    await writeDuty({ job: { kind: 'pack', dest, startedAt: Date.now() } })
    setTimeout(() => restartApp(), 300)
    return {}
  }))

  ipcMain.handle('moving:pickPackage', async () => {
    const picked = await pickFolder('选旧电脑打好的搬家包（KLIPMILL搬家-…）')
    if (!picked) return null
    return attempt(async () => ({ info: await sourceInfo(picked, getAppPaths().dataDir) }))
  })

  ipcMain.handle('moving:pickTarget', async (_event, input: { source: string }) => {
    const picked = await pickFolder('数据放在哪')
    if (!picked) return null
    return attempt(async () => {
      if (process.env.VIDEOGENERATE_DATA_DIR) throw new Error('数据位置是用环境变量指定的，不能在这里改')
      return { info: await sourceInfo(String(input?.source || ''), join(picked, 'KLIPMILL数据')) }
    })
  })

  ipcMain.handle('moving:startRestore', async (_event, input: { source: string; target: string }) => attempt(async () => {
    const info = await sourceInfo(String(input?.source || ''), resolve(String(input?.target || '')))
    if (!info.enough) throw new Error('这个位置空间不够，换一个')
    if (sendingCount() > 0) throw new Error('有视频正在发布，等它发完再恢复')
    if (museCreativeStudioService.activeJobs() > 0) throw new Error('Muse 创意室还有任务在跑，等它做完再恢复')
    await assertWritable(dirname(info.target))
    await writeDuty({ job: { kind: 'restore', source: info.source, target: info.target, startedAt: Date.now() } })
    setTimeout(() => restartApp(), 300)
    return {}
  }))
}
