import { rename } from 'node:fs/promises'
import sharp from 'sharp'

/** 皮肤的绿/红、蓝/红比例：蓝少就发黄，绿少就发红 */
export type SkinTone = { gr: number; br: number }

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const ramp = (value: number, from: number, to: number) => clamp((value - from) / (to - from), 0, 1)

/** 这个颜色有多像皮肤（0～1）。银色几乎没有色彩、金色更黄、黄衣服绿得多，都不算 */
export function skinWeight(r: number, g: number, b: number) {
  if (r <= 30) return 0
  const gr = g / r
  const br = b / r
// 阴影里的皮肤是深橙色，也要一起校，不然脖子会一块粉一块橙
  return ramp(1 - br, 0.12, 0.2) * ramp(1 - gr, 0.09, 0.15) * ramp(br, 0.24, 0.34) * ramp(gr, 0.45, 0.55) * ramp(r, 30, 60) * ramp(0.34 - (gr - br), 0, 0.07)
}

export async function measureSkin(imagePath: string): Promise<SkinTone | null> {
  const data = await sharp(imagePath).resize(240, 426, { fit: 'inside' }).removeAlpha().toColourspace('srgb').raw().toBuffer()
  const gr: number[] = []
  const br: number[] = []
  for (let i = 0; i + 2 < data.length; i += 3) {
    const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!]
    if (r < 120 || skinWeight(r, g, b) < 0.7) continue
    gr.push(g / r)
    br.push(b / r)
  }
  if (gr.length < data.length / 3 / 25) return null
  const mid = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1]!
  return { gr: mid(gr), br: mid(br) }
}

/** AI 画的皮肤常偏黄：照原片（或已定好的第一张）的肤色校一下，只动皮肤，不动首饰和背景 */
export async function matchSkin(imagePath: string, tone: SkinTone | null, exact = false): Promise<boolean> {
  const now = await measureSkin(imagePath)
  if (!now) return false
  // 原片也可能拍得很黄或很红，只在好看的白里透粉范围里跟
  const want = exact && tone ? tone : { gr: clamp(tone?.gr ?? 0.775, 0.765, 0.79), br: clamp(tone?.br ?? 0.725, 0.705, 0.755) }
  // 绿色往下压会发紫，最多压一点点
  const g = clamp(want.gr / now.gr, 0.985, 1.08)
  const b = clamp(want.br / now.br, 0.88, 1.2)
  if (Math.abs(g - 1) < 0.01 && Math.abs(b - 1) < 0.015) return false
  const { data, info } = await sharp(imagePath).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  for (let i = 0; i + 2 < data.length; i += 3) {
    const weight = skinWeight(data[i]!, data[i + 1]!, data[i + 2]!)
    if (!weight) continue
    data[i + 1] = clamp(Math.round(data[i + 1]! * (1 + (g - 1) * weight)), 0, 255)
    data[i + 2] = clamp(Math.round(data[i + 2]! * (1 + (b - 1) * weight)), 0, 255)
  }
  const out = `${imagePath}.tone.png`
  await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).png().toFile(out)
  await rename(out, imagePath)
  return true
}
