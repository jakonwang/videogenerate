import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { getFfmpegExecutable } from '../../src/main/lib/binariesPath'

const PATTERNS = ['testsrc2', 'smptebars', 'rgbtestsrc', 'testsrc']

/**
 * 用 ffmpeg 现场生成几段真实可解码的竖屏短视频（带音轨，各段画面不同），给需要"素材视频"的测试用。
 *   const videos = makeSampleVideos(dir, 3)
 */
export function makeSampleVideos(dir: string, count = 3, durationSec = 4) {
  mkdirSync(dir, { recursive: true })
  return Array.from({ length: count }, (_, index) => {
    const file = join(dir, `sample-${index + 1}.mp4`)
    const pattern = PATTERNS[index % PATTERNS.length]
    const result = spawnSync(getFfmpegExecutable(), [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', `${pattern}=size=720x1280:rate=30:duration=${durationSec}`,
      '-f', 'lavfi', '-i', `sine=frequency=${330 + index * 110}:duration=${durationSec}`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file,
    ])
    if (result.status !== 0) throw new Error(`生成示例视频失败：${String(result.stderr || result.error || '')}`)
    return file
  })
}
