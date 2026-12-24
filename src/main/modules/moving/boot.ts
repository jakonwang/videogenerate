/**
 * 搬家小窗口：软件刚打开、什么服务都没启动时先走这里。
 * 有打包 / 恢复没做完就接着做；这台在待命就停在小窗口；轮到这台干活才放行，照常打开。
 */
import { app, BrowserWindow, ipcMain, session, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join, resolve } from 'node:path'
import type { DutyState, MovingJob, MovingResult, MovingView } from '../../../shared/moving'
import { getCloudLicenseStatus } from '../../lib/cloudLicense'
import { getAppPaths } from '../../lib/paths'
import { announceStandby, cancelTakeOver, currentHolder, decideBoot, readDuty, startTakeOver, writeDuty } from './duty'
import { saveDataLocation } from './location'
import { packData } from './pack'
import { restartApp } from './restart'
import { clearRestoreMark, restoreData } from './restore'

const PREFS_TIMEOUT = 10_000
const RECHECK_MS = 15_000

let window: BrowserWindow | null = null
let view: MovingView | null = null
let running: { abort: AbortController; done: Promise<void> } | null = null
let release: ((open: boolean) => void) | null = null
let timer: NodeJS.Timeout | null = null
const prefsWaiting = new Map<number, (prefs: Record<string, string>) => void>()
let prefsId = 0

const loggedIn = () => getCloudLicenseStatus().loggedIn

function show(next: MovingView) {
  view = next
  if (window && !window.isDestroyed()) window.webContents.send('moving:view', next)
}

export function focusMovingWindow() {
  if (!window || window.isDestroyed()) return false
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
  return true
}

async function openWindow() {
  const { preload, rendererDist } = getAppPaths()
  window = new BrowserWindow({
    width: 560, height: 460, resizable: false, maximizable: false, frame: false, show: false, title: 'KLIPMILL 搬家',
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false },
  })
  window.once('ready-to-show', () => window?.show())
  // 关掉窗口就是退出；打包、恢复没做完的，下次打开接着做
  window.on('closed', () => {
    window = null
    if (release) app.quit()
  })
  const dev = process.env.VITE_DEV_SERVER_URL || process.env.ELECTRON_RENDERER_URL
  await (dev ? window.loadURL(`${dev.replace(/\/+$/, '')}/moving.html`) : window.loadFile(join(rendererDist, 'moving.html')))
}

/** 界面偏好（主题、列表设置）在浏览器存储里，要靠窗口读写。读写不到不影响搬家 */
function uiPrefs(write?: Record<string, string>): Promise<Record<string, string>> {
  return new Promise((done) => {
    const id = ++prefsId
    const finish = (prefs: Record<string, string>) => {
      clearTimeout(late)
      prefsWaiting.delete(id)
      done(prefs)
    }
    const late = setTimeout(() => finish({}), PREFS_TIMEOUT)
    prefsWaiting.set(id, finish)
    window?.webContents.send('moving:uiPrefs', { id, write })
  })
}

/* ------------------------------------------------------------------ 打包、恢复 */

function runJob(job: MovingJob) {
  const abort = new AbortController()
  const current = { abort, done: work(job, abort) }
  running = current
  void current.done.finally(() => { if (running === current) running = null })
}

async function work(job: MovingJob, abort: AbortController) {
  try {
    if (job.kind === 'pack') {
      const { dataDir } = getAppPaths()
      show({ screen: 'packing', dest: job.dest, progress: null })
      const lineage = (await readDuty())?.lineage || randomUUID()
      await packData({
        dataDir, dest: job.dest, signal: abort.signal, prefs: await uiPrefs(),
        manifest: { lineage, appVersion: app.getVersion(), platform: process.platform, fromName: hostname(), dataDir, createdAt: Date.now() },
        onProgress: (progress) => { if (!abort.signal.aborted) show({ screen: 'packing', dest: job.dest, progress }) },
      })
      await writeDuty({ lineage, role: 'standby', reason: 'packed', packedTo: job.dest, takenBy: undefined, keptOld: undefined, job: undefined })
      return await standBy()
    }
    show({ screen: 'restoring', source: job.source, progress: null })
    const done = await restoreData({
      source: job.source, target: job.target, signal: abort.signal, platform: process.platform,
      onProgress: (progress) => { if (!abort.signal.aborted) show({ screen: 'restoring', source: job.source, progress }) },
    })
    if (Object.keys(done.prefs).length) {
      await uiPrefs(done.prefs)
      session.defaultSession.flushStorageData()
    }
    await saveDataLocation(job.target)
    await writeDuty({ lineage: done.manifest.lineage, role: 'standby', reason: 'restored', keptOld: done.keptOld, packedTo: undefined, takenBy: undefined, job: undefined })
    // 都记好了再撤掉「已恢复」的记号，以后想把同一个包再恢复一次也行
    await clearRestoreMark(job.target)
    // 数据换过了，重开一次再接手，不带着旧的打开方式
    restartApp()
  } catch (error) {
    if (abort.signal.aborted) return
    console.error('[moving] job failed', error)
    show({ screen: 'job-failed', kind: job.kind, message: (error as Error)?.message || '没做成，再试一次' })
  }
}

/* ------------------------------------------------------------------ 待命、接手 */

async function standBy(message?: string) {
  // 待命的电脑不用开机自己打开；接手后软件会按「全天守店」的设置重新加上
  if (app.isPackaged && process.platform !== 'linux') app.setLoginItemSettings({ openAtLogin: false })
  let announced = false
  const refresh = async () => {
    const duty = await readDuty()
    if (view?.screen === 'taking' || !duty) return
    announced ||= await announceStandby().catch(() => false)
    const holderName = duty.reason === 'taken' ? duty.takenBy : await currentHolder().then((holder) => holder?.name).catch(() => undefined)
    if ((view?.screen as string) === 'taking') return
    show({ screen: 'standby', reason: duty.reason, packedTo: duty.packedTo, keptOld: duty.keptOld, holderName, loggedIn: loggedIn(), account: getCloudLicenseStatus().account || undefined, message })
  }
  await refresh()
  repeat(refresh)
}

function repeat(work: () => Promise<unknown>) {
  if (timer) clearInterval(timer)
  timer = setInterval(() => void work().catch((error) => console.warn('[moving]', (error as Error)?.message || error)), RECHECK_MS)
}

async function check() {
  const decided = await decideBoot()
  if (!release) return
  if (decided.kind === 'run') return finish()
  if (decided.kind === 'standby') return standBy()
  show({ screen: 'checking', loggedIn: loggedIn(), message: decided.message })
  repeat(check)
}

function finish() {
  if (timer) clearInterval(timer)
  timer = null
  const open = release
  release = null
  ipcMain.removeHandler('window:minimize')
  open?.(true)
  window?.destroy()
  window = null
}

/* ------------------------------------------------------------------ 小窗口的按钮 */

const attempt = async (work: () => Promise<unknown>): Promise<MovingResult> => {
  try {
    await work()
    return { ok: true }
  } catch (error) {
    return { ok: false, error: (error as Error)?.message || '没做成，再试一次' }
  }
}

function wire() {
  // 主窗口的最小化这时还没注册；放行时要先撤掉，免得重复注册
  ipcMain.handle('window:minimize', () => { window?.minimize() })
  const on = (name: string, work: (input: any) => unknown) => ipcMain.handle(`moving:${name}`, (_event, input) => work(input))
  on('getView', () => view ?? { screen: 'checking', loggedIn: loggedIn() })
  on('retryJob', () => attempt(async () => {
    const job = (await readDuty())?.job
    if (!job) return check()
    if (!running) runJob(job)
  }))
  on('cancelJob', () => attempt(async () => {
    const job = (await readDuty())?.job
    running?.abort.abort()
    await running?.done
    // 已经在做最后收尾、记录写完了：不算取消
    if (!(await readDuty())?.job) return
    if (job?.kind === 'restore') {
      if (resolve(job.target) === resolve(getAppPaths().dataDir) && !existsSync(job.target)) throw new Error('正在换数据文件夹，这时不能取消，点「重试」把它做完')
      // 只删恢复到一半的那份副本，包和这台原来的数据都不动
      await rm(`${job.target}.incoming`, { recursive: true, force: true, maxRetries: 3 }).catch((error) => console.warn('[moving] cleanup failed', (error as Error)?.message))
    }
    await writeDuty({ job: undefined })
    // 包留在原处，下次选同一个位置会接着打；恢复到一半的不影响原来的数据
    restartApp()
  }))
  on('takeOver', (input?: { force?: boolean }) => attempt(async () => {
    if (!loggedIn()) throw new Error('先登录 KLIPMILL 账号')
    await startTakeOver({
      force: Boolean(input?.force),
      onStatus: (status) => show({ screen: 'taking', ...status }),
      onDone: () => finish(),
      onFailed: (message) => {
        view = null
        void standBy(message)
      },
    })
  }))
  on('cancelTakeOver', () => attempt(async () => {
    await cancelTakeOver()
    view = null
    await standBy()
  }))
  on('openAnyway', () => attempt(async () => {
    // 交接记录坏了的也在这里重新记上，不然打开了还是什么都发不出去
    await writeDuty({ role: 'active' })
    finish()
  }))
  on('openFolder', (input: { which: 'package' | 'old' }) => attempt(async () => {
    const duty = await readDuty()
    const path = input?.which === 'old' ? duty?.keptOld : duty?.packedTo
    if (!path || !existsSync(path)) throw new Error('找不到这个文件夹，移动硬盘是不是拔掉了')
    const problem = await shell.openPath(path)
    if (problem) throw new Error(problem)
  }))
  on('quit', () => app.quit())
  on('sendUiPrefs', (input: { id: number; prefs: Record<string, string> }) => prefsWaiting.get(input?.id)?.(input?.prefs || {}))
}

/** 返回 true 才继续照常打开；没打过包的电脑直接放行 */
export async function movingBoot(): Promise<boolean> {
  const duty: DutyState | null = await readDuty()
  if (!duty) return true
  if (!duty.job) {
    const decided = await decideBoot()
    if (decided.kind === 'run') return true
  }
  return await new Promise<boolean>((done) => {
    release = done
    wire()
    void openWindow().then(() => (duty.job ? runJob(duty.job) : check()))
  })
}
