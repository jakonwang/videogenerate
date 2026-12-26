/** 画面里太小的首饰：裁出方块放大给 AI 单独画，再缩回去、边缘羽化贴回原图 */
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import sharp from 'sharp'

type Area = { x: number; y: number; size: number }
const ZOOM = 1400

async function pixels(path: string, area: Area) {
  const { width = 0, height = 0 } = await sharp(path).metadata()
  const side = Math.min(width, height)
  if (!side) throw new Error('底图打不开')
  const size = Math.min(side, Math.max(64, Math.round(area.size * side)))
  return { left: Math.min(width - size, Math.max(0, Math.round(area.x * width))), top: Math.min(height - size, Math.max(0, Math.round(area.y * height))), size }
}

export async function cropSquare(path: string, area: Area, output: string) {
  const { left, top, size } = await pixels(path, area)
  await mkdir(dirname(output), { recursive: true })
  await sharp(path).extract({ left, top, width: size, height: size }).resize(ZOOM, ZOOM, { kernel: 'lanczos3' }).png().toFile(output)
}

export async function pasteSquareBack(input: { basePath: string; patchPath: string; area: Area; outputPath: string }) {
  const { left, top, size } = await pixels(input.basePath, input.area)
  const { width = 0, height = 0 } = await sharp(input.basePath).metadata()
  // 四周 12% 慢慢过渡；贴着画面边的那一侧不用过渡，不然会露出旧图
  const edge = Math.round(size * 0.12)
  const inset = (touching: boolean) => (touching ? -edge * 2 : edge)
  const [x0, y0, x1, y1] = [inset(left <= 0), inset(top <= 0), size - inset(left + size >= width), size - inset(top + size >= height)]
  const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><defs><filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${Math.max(1, edge / 3)}"/></filter></defs><rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="#fff" filter="url(#b)"/></svg>`)
  // 要分两步：sharp 把 removeAlpha 排在合成之后，写在一起会把羽化边变成黑框
  const solid = await sharp(input.patchPath).rotate().resize(size, size, { fit: 'cover', kernel: 'lanczos3' }).removeAlpha().png().toBuffer()
  const patch = await sharp(solid).ensureAlpha().composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer()
  await sharp(input.basePath).composite([{ input: patch, left, top }]).png().toFile(input.outputPath)
  return input.outputPath
}
