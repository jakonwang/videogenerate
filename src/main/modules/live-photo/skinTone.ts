import { rename } from 'node:fs/promises'
import { setImmediate as breathe } from 'node:timers/promises'
import sharp from 'sharp'

/**
 * 出图模型把亚洲人的皮肤画得偏米黄，提示词写多白都没用；店里爆款是白里透粉。
 * 这里只把皮肤那部分的颜色往爆款的肤色拉，银饰（没颜色）、头发和背景不动。已经够白的几乎不变。
 */
type Rgb = [number, number, number]
/** 量店里爆款原视频皮肤亮部得到的平均色 */
const TARGET: Record<'female' | 'male', Rgb> = { female: [222, 186, 178], male: [208, 171, 160] }
/** 逐点算 400 万个像素要一秒多：每算一小段让一下，界面才不会卡 */
const CHUNK = 200_000
const MAX_LIFT = 1.16
const COLOUR = 0.85

const luma = (r: number, g: number, b: number) => 0.3 * r + 0.59 * g + 0.11 * b
const step = (x: number, a: number, b: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** 这个像素有多像皮肤：0～1 */
export function skinWeight(r: number, g: number, b: number) {
  const max = Math.max(r, g, b)
  if (max !== r || max < 70) return 0
  const range = max - Math.min(g, b) || 1
  const hue = ((g - b) / range) * 60
  const sat = range / max
  return step(max, 70, 175) * step(hue, -14, -4) * (1 - step(hue, 24, 54)) * step(sat, 0.06, 0.3) * (1 - step(sat, 0.52, 0.68))
}

/** 皮肤亮部的平均色；皮肤太少返回 null */
export function skinAverage(data: Buffer, channels = 3): Rgb | null {
  const bins = new Uint32Array(256)
  let count = 0
  const each = (fn: (r: number, g: number, b: number, l: number) => void) => {
    for (let i = 0; i < data.length; i += channels * 3) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
      if (skinWeight(r, g, b) > 0.55) fn(r, g, b, Math.round(luma(r, g, b)))
    }
  }
  each((_r, _g, _b, l) => { bins[l] += 1; count += 1 })
  if (count < data.length / channels / 3 / 50) return null
  let floor = 0
  for (let seen = 0; floor < 255 && (seen += bins[floor]) < count * 0.35;) floor += 1
  const sum = [0, 0, 0]
  let n = 0
  each((r, g, b, l) => { if (l >= floor) { sum[0] += r; sum[1] += g; sum[2] += b; n += 1 } })
  return sum.map((v) => v / n) as Rgb
}

export async function fairSkin(path: string, who: 'female' | 'male') {
  const { data, info } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const from = skinAverage(data)
  if (!from) return false
  const target = TARGET[who]
  const [lf, lt] = [luma(...from), luma(...target)]
  // 亮度只提不降；用曲线提中间调，高光不会糊成一片白
  const gamma = Math.log(Math.min(250, lf * Math.min(MAX_LIFT, Math.max(1, lt / lf))) / 255) / Math.log(lf / 255)
  const mix = target.map((v, i) => 1 + (v / lt / (from[i] / lf) - 1) * COLOUR)
  const curve = Array.from({ length: 256 }, (_, l) => (l ? (255 * (l / 255) ** gamma) / l : 1))
  const mask = Buffer.alloc(info.width * info.height)
  for (let i = 0, p = 0; p < mask.length; i += 3, p += 1) {
    if (p % CHUNK === 0) await breathe()
    mask[p] = Math.round(skinWeight(data[i], data[i + 1], data[i + 2]) * 255)
  }
  // 羽化一下，皮肤和头发、衣服交界处才不会有硬边
  const soft = await sharp(mask, { raw: { width: info.width, height: info.height, channels: 1 } }).blur(6).extractChannel(0).raw().toBuffer()
  for (let i = 0, p = 0; p < soft.length; i += 3, p += 1) {
    if (p % CHUNK === 0) await breathe()
    const w = soft[p] / 255
    if (!w) continue
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
    const lift = curve[Math.round(luma(r, g, b))]
    const [r2, g2, b2] = [r * mix[0], g * mix[1], b * mix[2]]
    const keep = (luma(r, g, b) * lift) / (luma(r2, g2, b2) || 1)
    data[i] = Math.min(255, r + (r2 * keep - r) * w)
    data[i + 1] = Math.min(255, g + (g2 * keep - g) * w)
    data[i + 2] = Math.min(255, b + (b2 * keep - b) * w)
  }
  const out = `${path}.skin.png`
  await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).png().toFile(out)
  await rename(out, path)
  return true
}
