/**
 * 「全天守店」：开机自动打开软件、电脑不自动休眠、软件意外退出后自动重开。
 * 软件卡死（还在、但 5 分钟没动静）也会关掉重开。
 * 你自己退出、更新重启、正在装新版本都不会被拉起来。一小时最多重开 2 次，再不行就停下，下次打开时说明。
 * 看门程序只结束自己盯着的那一个进程；数据库还在写就先等着。
 */
import { app, powerSaveBlocker } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getAppPaths } from './paths'

let blockerId: number | null = null
let watchdog: ChildProcess | null = null
let wanted = false
let quitting = false

/** 主进程多久报一次平安 */
const BEAT_MS = 15_000
let beatTimer: NodeJS.Timeout | null = null
let beatPaused = false
const aliveFile = () => join(app.getPath('userData'), 'alive.json')

/** 平安连着写不进去（没权限、文件被占住）：旧的平安还留在那里，会被当成卡死 */
let beatFails = 0
const BEAT_FAILS = 8
function beat() {
  try {
    writeFileSync(aliveFile(), JSON.stringify({ pid: process.pid, at: Date.now(), ...(beatPaused ? { paused: true } : {}), ...(sending.size ? { submitting: true } : {}) }))
    beatFails = 0
  } catch {
    beatFails += 1
    // 2 分钟都写不进去：换一个不看卡死、只管意外退出的看门进程
    if (beatFails === BEAT_FAILS && watchdog) {
      watchdog.kill()
      watchdog = null
      startWatchdog()
    }
  }
}

/** 正在把发布交给平台、还没拿到结果的：这时卡住也多等一会儿再关 */
const sending = new Set<string>()
export function noteSending(id: string, on: boolean) {
  if (sending.has(id) === on) return
  if (on) sending.add(id)
  else sending.delete(id)
  if (beatTimer) beat()
}

export const sendingCount = () => sending.size

/** 要弹出会停住主进程的确认框之前先说一声，免得被当成卡死；关掉后再恢复 */
export function pauseHeartbeat(paused: boolean) {
  beatPaused = paused
  if (beatTimer) beat()
}

export type HangState = { lastTick: number; awakeSince: number }
/**
 * 是不是卡死了（会整段放进看门进程，里面不能用外面的东西、不能再套函数）。
 * 电脑睡过、时间被调过、刚开始看：都从现在重新数，不冤枉刚醒的软件。
 * 有视频刚提交还没拿到编号、发布正在交给平台：多等到 15 分钟，免得白花钱。
 */
export function judgeHang(state: HangState, input: { now: number; pid: number; beat: { pid?: number; at?: number; paused?: boolean } | null; submitting: boolean }): { state: HangState; silent: number; hung: boolean } {
  const { now, beat } = input
  const jumped = !state.lastTick || now < state.lastTick || now - state.lastTick > 60_000
  const unknown = !beat || beat.pid !== input.pid || !Number.isFinite(beat.at) || beat.paused === true || Number(beat.at) > now
  const awakeSince = jumped || unknown ? now : state.awakeSince
  const silent = unknown ? 0 : now - Math.max(Number(beat.at), awakeSince)
  return { state: { lastTick: now, awakeSince }, silent, hung: silent >= (input.submitting ? 15 : 5) * 60_000 }
}

/**
 * 看门进程：用自带的 Node 跑，盯着主进程还在不在、有没有卡死。
 * 参数：主进程编号、软件路径、重开记录、等几毫秒再开、启动参数、平安文件、数据库目录（看爆款拍法、剧情创意的任务）。
 */
export const WATCHDOG_SCRIPT = `
const fs = require('node:fs'); const { spawn, execFileSync } = require('node:child_process');
const [pid, exe, log, wait] = [Number(process.argv[1]), process.argv[2], process.argv[3], Number(process.argv[4]) || 10000];
const [beatFile, workDir] = [process.argv[6] || '', process.argv[7] || ''];
const alive = () => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } };
const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } };
const judge = ${judgeHang.toString()};
const MAX = 2;
let gaveUp = false;
const giveUp = (why) => { if (gaveUp) return; gaveUp = true; try { fs.writeFileSync(log + '.gaveup', JSON.stringify({ at: Date.now(), why })) } catch {} };
const restarts = () => { const now = Date.now(); const list = read(log); return (Array.isArray(list) ? list : []).filter((t) => now - t < 3600000) };
const submitting = () => {
  const now = Date.now(); const jobs = [];
  for (const dir of ['/viral-shoot-jobs/', '/story-video-jobs/']) try { for (const name of fs.readdirSync(workDir + dir)) { const file = workDir + dir + name; if (name.endsWith('.json') && now - fs.statSync(file).mtimeMs < 3600000) jobs.push(read(file)) } } catch {}
  const old = read(workDir + '/viral-shoot.json'); if (old && Array.isArray(old.jobs)) jobs.push(...old.jobs);
  return jobs.some((job) => job && now - (job.updatedAt || 0) < 3600000 && Object.values(job.takes || {}).flat().some((take) => take && (take.status === 'running' || take.status === 'submitting') && !take.taskId));
};
// 这个编号还是不是我们的软件：是 / 不是（主进程早没了，编号给了别人）/ null 没查成
const isOurs = () => { try {
  const name = exe.split(/[\\\\/]/).pop().toLowerCase();
  const out = process.platform === 'win32' ? execFileSync('tasklist', ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 25000 }) : execFileSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8', timeout: 25000 });
  return out.toLowerCase().includes(name);
} catch { return null } };
const base = exe.split(/[\\\\/]/).pop().toLowerCase().replace(/\\.exe$/, '');
// 正在装、正在卸载：不关也不开，交给安装程序；null 是没查成，也先不动
const installing = () => { if (process.platform !== 'win32') return false; try {
  const names = execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 25000, maxBuffer: 8e6 }).toLowerCase().split('\\n').map((line) => line.split('"')[1] || '');
  return names.some((name) => (name.startsWith(base) && name.includes('setup')) || name.startsWith('uninstall ' + base) || name === 'old-uninstaller.exe' || /^un_[a-z]\\.exe$/.test(name));
} catch { return null } };
// 主进程卡住时，后台线程可能还在写数据库：半分钟内动过就先等
const writing = () => { try { return fs.readdirSync(workDir).some((name) => /\\.(db|sqlite3?)(-wal|-journal)?$|\\.tmp$/.test(name) && Date.now() - fs.statSync(workDir + '/' + name).mtimeMs < 30000) } catch { return false } };
let hang = { lastTick: 0, awakeSince: 0 };
const checkHang = () => {
  if (!beatFile) return;
  const input = { now: Date.now(), pid, beat: read(beatFile), submitting: false };
  let result = judge(hang, input);
  if (result.hung) result = judge(hang, { ...input, submitting: submitting() || Boolean(input.beat && input.beat.submitting) });
  hang = result.state;
  // 自己缓过来了：不算停手
  if (gaveUp && result.silent < 60000) { gaveUp = false; try { fs.unlinkSync(log + '.gaveup') } catch {} }
  if (!result.hung) return;
  const ours = isOurs();
  if (ours === false) return exited();
  if (restarts().length >= MAX) return giveUp('hang');
  if (result.silent < 15 * 60000 && writing()) return;
  if (installing() !== false || !ours) return;
  // 重开记录写不进去：关了就开不回来，不关
  try { fs.writeFileSync(log, JSON.stringify(restarts())) } catch { return giveUp('unsure') }
  try { fs.writeFileSync(beatFile + '.hang', JSON.stringify({ at: Date.now(), silent: result.silent })) } catch {}
  try { process.kill(pid, 'SIGKILL') } catch {}
};
let gone = 0;
const timer = setInterval(() => { if (alive()) checkHang(); else exited() }, Math.min(5000, wait));
/** 主进程没了：确认没在装新版本才重开；在装、查不出就过一会儿再看，最多 10 分钟 */
const exited = () => { if (gone) return; gone = Date.now(); clearInterval(timer); setTimeout(reopen, wait) };
let quiet = 0;
const reopen = () => {
  // 你已经自己打开了：不用再开，也不占次数
  const other = beatFile && read(beatFile);
  if (other && other.pid !== pid && Date.now() - other.at < 60000) return process.exit(0);
  const state = installing();
  // 见过安装程序的，要连着 3 次都没有才算装完：它装好会自己打开软件
  if (state !== null) quiet = state ? 3 : Math.max(0, quiet - 1);
  if (state !== false || quiet || !fs.existsSync(exe)) {
    if (Date.now() - gone < 600000) return setTimeout(reopen, Math.min(12000, wait));
    if (state === null) giveUp('unsure');
    return process.exit(0);
  }
  const times = restarts();
  if (times.length >= MAX) { giveUp('exit'); return process.exit(0) }
  // 次数记不下来就不开，免得坏了一直重开
  try { fs.writeFileSync(log, JSON.stringify([...times, Date.now()])) } catch { giveUp('unsure'); return process.exit(0) }
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(exe, JSON.parse(process.argv[5] || '[]'), { detached: true, stdio: 'ignore', env });
  child.on('error', () => { giveUp('unsure'); process.exit(0) });
  child.on('spawn', () => process.exit(0));
  child.unref();
};
`

function startWatchdog() {
  if (watchdog || quitting) return
  if (beatFails < BEAT_FAILS) beat()
  beatTimer ||= setInterval(beat, BEAT_MS)
  const child = spawn(process.execPath, ['-e', WATCHDOG_SCRIPT, String(process.pid), process.execPath, join(app.getPath('userData'), 'auto-restart.json'), '10000', '[]', beatFails < BEAT_FAILS ? aliveFile() : '', getAppPaths().dbDir], {
    detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  })
  child.on('error', () => { if (watchdog === child) watchdog = null })
  child.on('exit', () => { if (watchdog === child) watchdog = null })
  child.unref()
  watchdog = child
}

function stopWatchdog() {
  const child = watchdog
  watchdog = null
  if (beatTimer) clearInterval(beatTimer)
  beatTimer = null
  child?.kill()
}

/** 上次被看门程序关过、重开过、或者停手不再重开：打开后读一次，说明白 */
export function takeRestartNotes(): { restarts: number[]; hang: { at: number; silent: number } | null; gaveUp: { at: number; why: 'hang' | 'exit' | 'unsure' } | null } {
  const take = (file: string, remove: boolean) => {
    try {
      const value = JSON.parse(readFileSync(file, 'utf8'))
      if (remove) rmSync(file, { force: true })
      return value
    } catch {
      return null
    }
  }
  const restarts = take(join(app.getPath('userData'), 'auto-restart.json'), false)
  const hang = take(`${aliveFile()}.hang`, true)
  const gaveUp = take(join(app.getPath('userData'), 'auto-restart.json.gaveup'), true)
  return { restarts: Array.isArray(restarts) ? restarts.filter(Number.isFinite) : [], hang: Number.isFinite(hang?.at) ? hang : null, gaveUp: Number.isFinite(gaveUp?.at) ? gaveUp : null }
}

/** 开机真的会自己打开吗（被你在任务管理器里关掉过就不会）；开发时不看 */
export function opensAtLogin(): boolean | null {
  if (!app.isPackaged || process.platform === 'linux') return null
  const login = app.getLoginItemSettings()
  return process.platform === 'win32' ? login.openAtLogin && login.executableWillLaunchAtLogin !== false : login.openAtLogin
}

/** 按设置打开 / 关掉；反复调用没关系（看门进程没了会补一个） */
export function applyAlwaysOn(on: boolean) {
  if (quitting) return
  if (on && blockerId === null) blockerId = powerSaveBlocker.start('prevent-app-suspension')
  if (!on && blockerId !== null) { powerSaveBlocker.stop(blockerId); blockerId = null }
  // 开机启动和自动重开只在安装版上做，开发时不动系统设置
  if (app.isPackaged) {
    if (on !== wanted && process.platform !== 'linux') app.setLoginItemSettings({ openAtLogin: on })
    if (on) startWatchdog()
    else stopWatchdog()
  }
  wanted = on
}

/** 正常退出：先撤掉看门进程，别把自己又拉起来 */
export function stopAlwaysOn() {
  quitting = true
  stopWatchdog()
}
