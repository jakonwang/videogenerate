/**
 * 主线程卡住时到底在跑什么：短时间采样（约 1 分钟），只留下连续占住主线程的那几段和当时的函数。
 * 以前的卡顿记录只有页面请求，后台任务卡住时什么线索都没有。
 */
import { Session } from 'node:inspector'

type Frame = { functionName: string; url: string; lineNumber: number }
type ProfileNode = { id: number; callFrame: Frame; children?: number[] }
export type CpuProfile = { nodes: ProfileNode[]; samples?: number[]; timeDeltas?: number[] }
export type Stall = { ms: number; stack: string[] }

const IDLE = new Set(['(idle)', '(program)', '(root)'])
const label = ({ functionName, url, lineNumber }: Frame) => `${functionName || '(匿名)'} ${url.split(/[\\/]/).pop() || ''}:${lineNumber + 1}`

/** 找出连续忙超过 minMs 的段，每段记占时间最多的那条调用链（最里面的在前） */
export function findStalls(profile: CpuProfile, minMs = 200, keep = 12): Stall[] {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]))
  const parent = new Map<number, number>()
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id)
  const stackOf = (id: number) => {
    const out: string[] = []
    for (let at: number | undefined = id; at !== undefined && out.length < 14; at = parent.get(at)) {
      const frame = nodes.get(at)?.callFrame
      if (frame && !IDLE.has(frame.functionName)) out.push(label(frame))
    }
    return out
  }
  const found: Stall[] = []
  let busy = 0
  let spent = new Map<number, number>()
  const close = () => {
    if (busy >= minMs) {
      const top = [...spent].sort((a, b) => b[1] - a[1])[0]
      if (top) found.push({ ms: Math.round(busy), stack: stackOf(top[0]) })
    }
    busy = 0
    spent = new Map()
  }
  const samples = profile.samples ?? []
  for (let index = 0; index < samples.length; index += 1) {
    const id = samples[index]!
    // timeDeltas[i] 是和上一个采样隔了多久，这一个采样持续到下一个为止
    const ms = Math.max(0, profile.timeDeltas?.[index + 1] ?? 0) / 1000
    if (IDLE.has(nodes.get(id)?.callFrame.functionName ?? '(idle)')) { close(); continue }
    busy += ms
    spent.set(id, (spent.get(id) ?? 0) + ms)
  }
  close()
  return found.sort((a, b) => b.ms - a.ms).slice(0, keep)
}

const SAMPLE_MS = 60_000
/** 一次开着的软件最多采 6 次，两次至少隔 20 分钟：只为找原因，不能自己变成负担 */
const MAX_RUNS = 6
const MIN_GAP_MS = 20 * 60_000
let runs = 0
let lastAt = 0
let session: Session | null = null

export function sampleStalls(done: (stalls: Stall[]) => void, sampleMs = SAMPLE_MS): boolean {
  if (session || runs >= MAX_RUNS || (lastAt && Date.now() - lastAt < MIN_GAP_MS)) return false
  runs += 1
  lastAt = Date.now()
  const current = new Session()
  const stop = () => {
    if (session === current) session = null
    try { current.disconnect() } catch { /* 已经断开 */ }
  }
  try {
    current.connect()
    session = current
    current.post('Profiler.enable')
    current.post('Profiler.setSamplingInterval', { interval: 10_000 })
    current.post('Profiler.start', (error) => { if (error) stop() })
    setTimeout(() => {
      if (session !== current) return
      current.post('Profiler.stop', (error, result) => {
        stop()
        if (!error && result?.profile) done(findStalls(result.profile))
      })
    }, sampleMs).unref()
    return true
  } catch {
    stop()
    return false
  }
}
