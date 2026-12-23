import { runFfmpeg as run, runFfmpegFrames as runFrames } from '../ffmpeg/runner'

/** 坏视频会让 ffmpeg 一直不退出，整条线跟着卡死。从真正启动算起，排队不算 */
const LIMIT_MS = 180_000

export const runFfmpeg = (input: Parameters<typeof run>[0]) => run({ timeoutMs: LIMIT_MS, ...input })
export const runFfmpegFrames = (input: Parameters<typeof runFrames>[0]) => runFrames({ timeoutMs: LIMIT_MS, ...input })
