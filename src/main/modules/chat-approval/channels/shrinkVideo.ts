/** 飞书只收 30MB 以内的 mp4：大了压小，不是 mp4 就转。原文件一律不动。 */
import { randomUUID } from 'node:crypto'
import { mkdir, rm, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { getAppPaths } from '../../../lib/paths'
import { probeMedia, type ProbeResult } from '../../ffmpeg/probe'
import { runFfmpeg } from '../../ffmpeg/runner'

/** 飞书写的是 30MB，没说是 1000 还是 1024 进位，按小的算 */
export const VIDEO_MAX_BYTES = 30_000_000
const TARGET_BYTES = 27_000_000
const AUDIO_BPS = 96_000
/** 低于这个就糊得没法审 */
const MIN_VIDEO_BPS = 250_000
const MAX_VIDEO_BPS = 6_000_000
/** 低于这个就降到 720p，同样大小更清楚 */
const FULL_SIZE_BPS = 2_500_000

export type ShrinkDeps = {
  runFfmpeg(options: { args: string[]; timeoutMs?: number; signal?: AbortSignal }): Promise<void>
  probe(path: string): Promise<ProbeResult>
  tmpDir(): string
}
export const shrinkDeps: ShrinkDeps = {
  runFfmpeg,
  probe: probeMedia,
  tmpDir: () => join(getAppPaths().tmpDir, 'chat-approval'),
}

export type ReadyVideo = { path: string; durationMs: number; cleanup(): Promise<void> }

export async function prepareVideo(source: string, deps: ShrinkDeps = shrinkDeps, signal?: AbortSignal): Promise<ReadyVideo> {
  const { size } = await stat(source)
  if (!size) throw new Error('视频是空文件，发不了')
  const info = await deps.probe(source)
  const seconds = info.durationSec
  const durationMs = Math.max(0, Math.round(seconds * 1000))
  const isMp4 = extname(source).toLowerCase() === '.mp4'
  if (isMp4 && size <= VIDEO_MAX_BYTES) return { path: source, durationMs, cleanup: async () => {} }
  if (!(seconds > 0)) throw new Error('读不到视频时长，没法转成飞书能收的大小')

  const dir = deps.tmpDir()
  await mkdir(dir, { recursive: true })
  const output = join(dir, `${randomUUID()}.mp4`)
  const cleanup = () => rm(output, { force: true, maxRetries: 3 }).catch(() => {})
  const audio = info.hasAudio && info.audioStreamIndex !== undefined
  const streams = ['-map', '0:v:0', ...(audio ? ['-map', `0:${info.audioStreamIndex}`] : ['-an'])]
  const head = ['-y', '-hide_banner', '-i', source, ...streams, '-sn', '-dn', '-map_metadata', '-1']

  /** 大小合适、而且没少一截，才算成；只看到半条视频就批准是最坏的情况 */
  const good = async (): Promise<boolean> => {
    const made = await stat(output).catch(() => null)
    if (!made?.size || made.size > VIDEO_MAX_BYTES) return false
    const result = await deps.probe(output)
    return Math.abs(result.durationSec - seconds) <= Math.max(1, seconds * 0.02)
  }

  try {
    if (size <= VIDEO_MAX_BYTES && info.videoCodec === 'h264' && (!audio || info.audioCodec === 'aac')) {
      const copied = await deps.runFfmpeg({ args: [...head, '-c', 'copy', '-movflags', '+faststart', output], timeoutMs: 5 * 60_000, signal }).then(good, () => false)
      if (copied) return { path: output, durationMs, cleanup }
      if (signal?.aborted) throw new Error('已停止')
    }
    let videoBps = Math.min(MAX_VIDEO_BPS, Math.floor((TARGET_BYTES * 8) / seconds * 0.98) - (audio ? AUDIO_BPS : 0))
    for (let attempt = 0; attempt < 2; attempt += 1, videoBps = Math.floor(videoBps * 0.75)) {
      if (videoBps < MIN_VIDEO_BPS) throw new Error('视频太长，压到 30MB 以内就看不清了，请到电脑上看')
      const scale = videoBps < FULL_SIZE_BPS
        ? "scale='if(gt(iw,ih),-2,trunc(min(720,iw)/2)*2)':'if(gt(iw,ih),trunc(min(720,ih)/2)*2,-2)'"
        : "scale='trunc(iw/2)*2':'trunc(ih/2)*2'"
      await deps.runFfmpeg({
        args: [
          ...head, '-vf', scale,
          '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
          '-b:v', String(videoBps), '-maxrate', String(videoBps), '-bufsize', String(videoBps * 2),
          ...(audio ? ['-c:a', 'aac', '-b:a', String(AUDIO_BPS), '-ac', '2'] : []),
          '-movflags', '+faststart', output,
        ],
        timeoutMs: Math.max(5 * 60_000, seconds * 10_000),
        signal,
      })
      if (await good()) return { path: output, durationMs, cleanup }
    }
    throw new Error('视频没压到 30MB 以内，或者压出来不完整，请到电脑上看')
  } catch (error) {
    await cleanup()
    throw error
  }
}
