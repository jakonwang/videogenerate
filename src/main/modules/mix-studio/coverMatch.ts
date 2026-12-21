import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { getFfmpegExecutable } from '../../lib/binariesPath'

/**
 * 认封面：自己传到 TikTok 的视频没有发布记录，文案又常常只有「xinh」，只能看画面。
 * TikTok 的封面是视频里的某一帧裁成 3:4；把成片开头几秒的画面同样裁好，缩成小图逐张比。
 */
const W = 24
const H = 32
const SIZE = W * H * 3

/** 去掉整体明暗再归一，两张图一样就是 1 */
function normalize(pixels: ArrayLike<number>): Float32Array {
  const size = pixels.length
  const out = new Float32Array(size)
  for (let c = 0; c < 3; c += 1) {
    let sum = 0
    for (let i = c; i < size; i += 3) sum += pixels[i]!
    const mean = sum / (size / 3)
    for (let i = c; i < size; i += 3) out[i] = pixels[i]! - mean
  }
  let norm = 0
  for (const x of out) norm += x * x
  norm = Math.sqrt(norm) || 1
  for (let i = 0; i < size; i += 1) out[i] = out[i]! / norm
  return out
}

export type CoverSignature = { full: Float32Array; /** 更小的一张，先粗看一眼，差得远就不细比 */ rough: Float32Array }

const ROUGH_STEP = 4
const ROUGH_FLOOR = 0.9

function toSignature(pixels: Uint8Array): CoverSignature {
  const w = W / ROUGH_STEP
  const h = H / ROUGH_STEP
  const small = new Float32Array(w * h * 3)
  for (let y = 0; y < H; y += 1)
    for (let x = 0; x < W; x += 1)
      for (let c = 0; c < 3; c += 1) small[(Math.floor(y / ROUGH_STEP) * w + Math.floor(x / ROUGH_STEP)) * 3 + c]! += pixels[(y * W + x) * 3 + c]!
  return { full: normalize(pixels), rough: normalize(small) }
}

function dot(a: Float32Array, b: Float32Array) {
  let out = 0
  for (let i = 0; i < a.length; i += 1) out += a[i]! * b[i]!
  return out
}

export async function coverSignature(file: string): Promise<CoverSignature | null> {
  try {
    const sharp = (await import('sharp')).default
    return toSignature(await sharp(file).resize(W, H, { fit: 'cover' }).removeAlpha().toColourspace('srgb').raw().toBuffer())
  } catch {
    return null
  }
}

const coverCache = new Map<string, CoverSignature | null>()

/** 封面文件名就是内容的指纹，算过一次不用再算 */
export async function cachedCoverSignature(file: string) {
  if (!coverCache.has(file)) coverCache.set(file, await coverSignature(file))
  return coverCache.get(file) ?? null
}

const videoCache = new Map<string, { key: string; frames: CoverSignature[] }>()

/** 成片前几秒每秒 4 帧（封面默认是开头，用户也可能往后拖一点） */
export async function videoSignatures(file: string, seconds = 8): Promise<CoverSignature[]> {
  const info = await stat(file).catch(() => null)
  if (!info) return []
  const key = `${info.size}:${info.mtimeMs}`
  const hit = videoCache.get(file)
  if (hit?.key === key) return hit.frames
  const raw = await new Promise<Buffer>((resolve) => {
    execFile(
      getFfmpegExecutable(),
      ['-v', 'error', '-t', String(seconds), '-i', file, '-an', '-vf', `fps=4,crop='min(iw,ih*3/4)':'min(ih,iw*4/3)',scale=${W}:${H}:flags=area,format=rgb24`, '-f', 'rawvideo', '-'],
      { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024, windowsHide: true, timeout: 60_000 },
      (error, stdout) => resolve(error ? Buffer.alloc(0) : stdout),
    )
  })
  const frames: CoverSignature[] = []
  for (let i = 0; i + SIZE <= raw.length; i += SIZE) frames.push(toSignature(raw.subarray(i, i + SIZE)))
  if (frames.length) videoCache.set(file, { key, frames })
  return frames
}

/** 1 = 同一个画面；粗看就差得远的返回 -1 */
export function coverScore(cover: CoverSignature, frames: CoverSignature[]) {
  let best = -1
  for (const f of frames) {
    if (dot(cover.rough, f.rough) < ROUGH_FLOOR) continue
    const score = dot(cover.full, f.full)
    if (score > best) best = score
  }
  return best
}
