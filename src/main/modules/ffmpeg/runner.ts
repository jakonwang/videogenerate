import { spawnMedia } from './pool'
import { getFfmpegExecutable } from '../../lib/binariesPath'

export type FfmpegRunOptions = {
  args: string[]
  onStdout?: (line: string) => void
  onStderr?: (line: string) => void
  signal?: AbortSignal
  /** 从真正启动算起，排队不算 */
  timeoutMs?: number
}

function splitLines(chunk: Buffer) {
  return chunk
    .toString('utf-8')
    .split(/\r?\n/g)
    .map((s) => s.trim())
    .filter(Boolean)
}

function buildFfmpegError(code: number | null, stderrTail: string[], stdoutTail: string[]) {
  const tail = [...stderrTail, ...stdoutTail].slice(-80).join('\n')
  const normalizedTail = tail.toLowerCase()

  if (normalizedTail.includes('no space left on device')) {
    return new Error(
      [
        'FFmpeg 写入输出文件失败：磁盘空间不足。',
        '请先清理系统磁盘或 KLIPMILL 应用数据目录后重试。',
        tail ? `--- ffmpeg tail ---\n${tail}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    )
  }

  return new Error(`ffmpeg 退出码: ${code}\n${tail ? `--- ffmpeg tail ---\n${tail}` : ''}`.trim())
}

/**
 * 输出原始画面（-f rawvideo -）时用：来一帧算一帧，不把整段画面放进内存。
 * frame 会反复用同一块内存，回调里要留着的得自己拷一份。
 */
export function runFfmpegFrames(opts: { args: string[]; frameBytes: number; onFrame: (frame: Buffer) => void; timeoutMs?: number }): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawnMedia(getFfmpegExecutable(), opts.args, { windowsHide: true })
    const frame = Buffer.allocUnsafe(opts.frameBytes)
    const stderrTail: string[] = []
    let filled = 0
    let failure: unknown
    let timer: NodeJS.Timeout | undefined
    if (opts.timeoutMs) child.on('spawn', () => { timer = setTimeout(() => { failure ??= new Error('ffmpeg 超时'); child.kill('SIGKILL') }, opts.timeoutMs) })
    child.stdout.on('data', (chunk) => {
      for (let at = 0; at < chunk.length && !failure;) {
        const size = Math.min(chunk.length - at, frame.length - filled)
        chunk.copy(frame, filled, at, at + size)
        at += size
        filled += size
        if (filled < frame.length) continue
        filled = 0
        try {
          opts.onFrame(frame)
        } catch (error) {
          failure = error
          child.kill('SIGKILL')
        }
      }
    })
    child.stderr.on('data', (chunk) => { stderrTail.push(...splitLines(chunk)); stderrTail.splice(0, stderrTail.length - 80) })
    child.on('error', (error) => { clearTimeout(timer); reject(error) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (failure || code !== 0) reject(failure ?? buildFfmpegError(code, stderrTail, []))
      else resolve()
    })
  })
}

export function runFfmpeg(opts: FfmpegRunOptions): Promise<void> {
  let ffmpegPath: string
  try {
    ffmpegPath = getFfmpegExecutable()
  } catch (e: any) {
    return Promise.reject(new Error(e?.message ?? String(e)))
  }

  return new Promise((resolve, reject) => {
    const env = { ...process.env } as NodeJS.ProcessEnv
    if (process.platform !== 'win32') {
      env.LC_ALL = env.LC_ALL || 'C.UTF-8'
      env.LANG = env.LANG || 'C.UTF-8'
    }

    const child = spawnMedia(ffmpegPath as string, opts.args, { windowsHide: true, env })
    let aborted = false
    let expired = false
    let timer: NodeJS.Timeout | undefined
    if (opts.timeoutMs) child.on('spawn', () => { timer = setTimeout(() => { expired = true; child.kill('SIGKILL') }, opts.timeoutMs) })
    const stderrTail: string[] = []
    const stdoutTail: string[] = []
    const tailLimit = 80

    const onAbort = () => {
      aborted = true
      try {
        child.kill('SIGKILL')
      } catch {
        // ignore
      }
    }

    if (opts.signal) {
      if (opts.signal.aborted) onAbort()
      else opts.signal.addEventListener('abort', onAbort, { once: true })
    }

    child.stdout.on('data', (c: Buffer) =>
      splitLines(c).forEach((l) => {
        stdoutTail.push(l)
        if (stdoutTail.length > tailLimit) stdoutTail.splice(0, stdoutTail.length - tailLimit)
        opts.onStdout?.(l)
      }),
    )

    child.stderr.on('data', (c: Buffer) =>
      splitLines(c).forEach((l) => {
        stderrTail.push(l)
        if (stderrTail.length > tailLimit) stderrTail.splice(0, stderrTail.length - tailLimit)
        opts.onStderr?.(l)
      }),
    )

    child.on('error', (error) => { clearTimeout(timer); reject(error) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (opts.signal) opts.signal.removeEventListener('abort', onAbort)
      if (aborted) {
        reject(new Error('ffmpeg 已中止'))
        return
      }
      if (expired) {
        reject(new Error('ffmpeg 超时'))
        return
      }
      if (code === 0) {
        resolve()
        return
      }
      reject(buildFfmpegError(code, stderrTail, stdoutTail))
    })
  })
}
