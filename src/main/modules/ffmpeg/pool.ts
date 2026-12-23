import { spawn, type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { cpus, freemem } from 'node:os'
import { basename } from 'node:path'

/**
 * 全软件共用的 ffmpeg / ffprobe 名额：不管哪个功能在用，同时跑的总数都封顶，内存紧张时再少开。
 * 用法和 spawn 一样：spawnMedia(程序, 参数) 马上返回；没名额就先排队，轮到了才真的启动，启动时发 'spawn'。
 * 自己要限时的，从 'spawn' 开始算，别把排队的时间算进去。排队时 kill() 就是退出排队。
 * 名额只由正在跑的进程占着，跑完、出错、被结束都会还，所以不会互相等死。
 */
const GB = 1024 ** 3
const CORES = Math.max(1, cpus().length)

type Kind = 'probe' | 'quick' | 'heavy'
type Job = { kind: Kind; start: () => void }

const machine = { freemem }
const running: Record<Kind, number> = { probe: 0, quick: 0, heavy: 0 }
const pids = new Map<number, Kind>()
let waiting: Job[] = []

/** ffmpeg 一共开几个：平时按核数 2～4 个，可用内存不到 2GB 开 2 个，不到 1GB 开 1 个 */
export function mediaLimit(free = machine.freemem(), cores = CORES) {
  if (free < GB) return 1
  if (free < 2 * GB) return 2
  return Math.min(4, Math.max(2, Math.floor(cores / 3)))
}

/** 长活（合成、整条分析）给抽一张图这类小活留一个位置，免得等一条长视频导完 */
function hasRoom(kind: Kind, limit: number) {
  if (kind === 'probe') return running.probe < (limit === 1 ? 2 : 6)
  if (kind === 'heavy') return running.heavy < Math.max(1, limit - 1) && running.heavy + running.quick < limit
  return !running.quick || running.heavy + running.quick < limit
}

function pump() {
  if (!waiting.length) return
  const limit = mediaLimit()
  for (const kind of ['probe', 'quick', 'heavy'] as const) {
    while (hasRoom(kind, limit)) {
      const at = waiting.findIndex((job) => job.kind === kind)
      if (at < 0) break
      const [job] = waiting.splice(at, 1)
      running[kind] += 1
      job!.start()
    }
  }
}

const kindOf = (file: string, args: string[]): Kind => {
  if (/ffprobe/i.test(basename(file))) return 'probe'
  const frames = args.indexOf('-frames:v')
  return frames >= 0 && Number(args[frames + 1]) === 1 ? 'quick' : 'heavy'
}

/**
 * 限线程数：ffmpeg 默认按核数开线程，每个线程都攒着几帧画面。
 * 12 核电脑合成 1080p 时 837MB → 400MB，画质一样；调用的地方自己写了 -threads 的照它的。
 */
export function leanArgs(args: string[], cores = CORES): string[] {
  const input = args.indexOf('-i')
  if (input < 0) return args
  const encodes = args.includes('libx264')
  const own = args.includes('-threads')
  const threads = String(encodes ? Math.min(4, cores) : Math.min(2, cores))
  const out: string[] = []
  if (!args.includes('-filter_threads')) out.push('-filter_threads', threads)
  if (!args.includes('-filter_complex_threads')) out.push('-filter_complex_threads', threads)
  for (const arg of args) {
    if (arg === '-i' && !own) out.push('-threads', threads)
    out.push(arg)
  }
  if (encodes && !args.slice(args.lastIndexOf('-i')).includes('-threads')) out.splice(-1, 0, '-threads', String(Math.max(2, Math.floor(cores / 2))))
  return out
}

export type MediaProcess = Pick<ChildProcess, 'kill' | 'on' | 'once'> & {
  stdout: { on(event: 'data', listener: (chunk: Buffer) => void): unknown }
  stderr: { on(event: 'data', listener: (chunk: Buffer) => void): unknown }
}

export function spawnMedia(file: string, args: string[], options: { windowsHide?: boolean; env?: NodeJS.ProcessEnv } = {}): MediaProcess {
  const handle = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() })
  const kind = kindOf(file, args)
  let child: ChildProcess | undefined
  let over = false
  const finish = () => {
    if (over) return
    over = true
    running[kind] -= 1
    if (child?.pid) pids.delete(child.pid)
    pump()
  }
  const job: Job = {
    kind,
    start() {
      try {
        child = spawn(file, kind === 'probe' ? args : leanArgs(args), { ...options, windowsHide: true })
      } catch (error) {
        setImmediate(() => { finish(); handle.emit('error', error) })
        return
      }
      if (child.pid) pids.set(child.pid, kind)
      child.stdout?.on('data', (chunk: Buffer) => handle.stdout.emit('data', chunk))
      child.stderr?.on('data', (chunk: Buffer) => handle.stderr.emit('data', chunk))
      child.on('spawn', () => handle.emit('spawn'))
      child.on('error', (error) => {
        // 没启动起来的不一定会有 close
        if (!child?.pid) finish()
        handle.emit('error', error)
      })
      child.on('close', (code, signal) => { finish(); handle.emit('close', code, signal) })
    },
  }
  const kill = (signal?: NodeJS.Signals | number) => {
    if (child) return child.kill(signal)
    if (!waiting.includes(job)) return false
    waiting = waiting.filter((item) => item !== job)
    // 还没启动就不要了：和被结束一样收尾
    setImmediate(() => handle.emit('close', null, 'SIGKILL'))
    return true
  }
  waiting.push(job)
  // 等调用的地方挂好监听再启动
  setImmediate(pump)
  return Object.assign(handle, { kill }) as unknown as MediaProcess
}

/** 可用内存不到 2GB：先别开新的大活，已经开的做完 */
export const memoryLow = () => machine.freemem() < 2 * GB

/** 诊断用：现在跑着几个、排着几个 */
export const mediaStats = () => ({ ...running, waiting: waiting.length, pids: [...pids.keys()] })

/** 测试用：假装内存只剩这么多 */
export const setMediaMachineForTest = (next: Partial<typeof machine>) => Object.assign(machine, next)
