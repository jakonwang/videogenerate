/**
 * 品牌模板 · 首图和细节图贴真实商品：
 * 抠出商品照片里的真商品 → 摆到空场景上、加阴影 → AI 只补光影让它融进场景 → 商品那块再贴回真实像素。
 * AI 整个重画会把链子画断、钻数画错（2026-12-17 用户反馈）；贴回真实像素后商品本身不会变。
 * AI 融合时把商品挪了位置就不贴回（会出两层），直接用没融合的那张（只有程序加的阴影）。
 */
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'

let sharpLib: any = null
async function getSharp() {
  if (!sharpLib) {
    const module: any = await import('sharp')
    sharpLib = module.default || module
  }
  return sharpLib
}

/** 出图边长：素材原图多是 1254，太大只会更糊 */
export const REAL_CANVAS = 1536

export type RealPlacement = { left: number; top: number; width: number; height: number }

/** 首图：商品占画面宽 70%、高 50% 以内，放在中间偏下（顶部要放品牌字）；细节图：放大到差不多撑满 */
export function realPlacement(shot: 'cover' | 'macro', cutout: { width: number; height: number }, size = REAL_CANVAS): RealPlacement {
  const [maxW, maxH, centerY] = shot === 'cover' ? [0.7, 0.5, 0.6] : [1.04, 0.8, 0.54]
  const scale = Math.min((size * maxW) / cutout.width, (size * maxH) / cutout.height)
  const width = Math.max(1, Math.round(cutout.width * scale))
  const height = Math.max(1, Math.round(cutout.height * scale))
  return { left: Math.round(size / 2 - width / 2), top: Math.round(size * centerY - height / 2), width, height }
}

/** 摆到画布上的商品透明度（整张画布大小，出了画布的部分去掉） */
function placeAlpha(alpha: Buffer, place: RealPlacement, size: number) {
  const out = Buffer.alloc(size * size)
  for (let y = 0; y < place.height; y += 1) {
    const cy = place.top + y
    if (cy < 0 || cy >= size) continue
    for (let x = 0; x < place.width; x += 1) {
      const cx = place.left + x
      if (cx < 0 || cx >= size) continue
      out[cy * size + cx] = alpha[y * place.width + x]
    }
  }
  return out
}

async function shadowLayer(sharp: any, canvasAlpha: Buffer, size: number, sigma: number, offset: number, opacity: number) {
  const shifted = Buffer.alloc(size * size)
  canvasAlpha.copy(shifted, offset * size, 0, size * (size - offset))
  const blurred: Buffer = await sharp(shifted, { raw: { width: size, height: size, channels: 1 } }).blur(sigma).extractChannel(0).raw().toBuffer()
  const rgba = Buffer.alloc(size * size * 4)
  for (let i = 0; i < size * size; i += 1) rgba[i * 4 + 3] = Math.round(blurred[i] * opacity)
  return await sharp(rgba, { raw: { width: size, height: size, channels: 4 } }).png().toBuffer()
}

/** 场景 + 阴影 + 真商品。返回放的位置和商品透明度，贴回时用 */
export async function composeRealProduct(input: { scenePath: string; cutoutPath: string; shot: 'cover' | 'macro'; outputPath: string; size?: number }) {
  const sharp = await getSharp()
  const size = input.size ?? REAL_CANVAS
  const meta = await sharp(input.cutoutPath).metadata()
  const place = realPlacement(input.shot, { width: meta.width, height: meta.height }, size)
  const product: Buffer = await sharp(input.cutoutPath).ensureAlpha().resize(place.width, place.height, { fit: 'fill', kernel: 'lanczos3' }).png().toBuffer()
  const alpha: Buffer = await sharp(product).extractChannel(3).raw().toBuffer()
  const canvasAlpha = placeAlpha(alpha, place, size)
  const scene = await sharp(input.scenePath).rotate().resize(size, size, { fit: 'cover' }).removeAlpha().png().toBuffer()
  // 一层大的柔影 + 一层贴着商品的接触阴影，不然像浮在上面
  const soft = await shadowLayer(sharp, canvasAlpha, size, Math.max(4, size / 90), Math.round(size * 0.014), 0.42)
  const contact = await shadowLayer(sharp, canvasAlpha, size, Math.max(1.5, size / 400), Math.round(size * 0.003), 0.55)
  // 细节图放得比画布宽：只贴画布里看得到的那一段（sharp 不让贴比底图大的图）
  const sx = Math.max(0, -place.left)
  const sy = Math.max(0, -place.top)
  const visible = { left: sx, top: sy, width: Math.min(place.width, size - place.left) - sx, height: Math.min(place.height, size - place.top) - sy }
  const shown = await sharp(product).extract(visible).png().toBuffer()
  const productLayer = await sharp({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: shown, left: place.left + sx, top: place.top + sy }])
    .png()
    .toBuffer()
  await mkdir(dirname(input.outputPath), { recursive: true })
  await sharp(scene).composite([{ input: soft }, { input: contact }, { input: productLayer }]).png().toFile(input.outputPath)
  return { place, size, productLayer, canvasAlpha }
}

export const REAL_FUSE_PROMPT = [
  'Image 1 is a product photo where the real jewelry was placed onto the scene by hand. Make it look like it was really photographed in this scene.',
  'Only adjust light: natural soft contact shadows on the surface, the scene light and color reflected on the metal and stones, gentle sparkle on the stones.',
  'Do NOT move, resize, rotate, redraw or restyle the jewelry. Keep every chain, link, stone, charm and dangle exactly where it is, with the same shape and count. Keep the camera, framing and the background exactly the same.',
  'The other images are the real product from other angles, only for reference of its true details.',
  'No text, no logo, no watermark, no extra objects.',
].join('\n')

/**
 * AI 融合后的图 + 程序贴的那张：商品位置没挪就把真商品像素贴回去（边缘交给 AI 的，去掉白底留下的白边），
 * 挪了就返回 false，调用方用没融合的那张。
 */
export async function pasteRealBack(input: { fusedPath: string; composedPath: string; productLayer: Buffer; canvasAlpha: Buffer; size: number; outputPath: string; maxShift?: number }) {
  const sharp = await getSharp()
  const { size } = input
  const fused: Buffer = await sharp(input.fusedPath).rotate().resize(size, size, { fit: 'fill' }).removeAlpha().raw().toBuffer()
  const composed: Buffer = await sharp(input.composedPath).removeAlpha().raw().toBuffer()
  // 只看商品实心的地方：链子、钻都比背景亮，挪了位置这里差得很多
  let diff = 0
  let count = 0
  for (let i = 0; i < size * size; i += 1) {
    if (input.canvasAlpha[i] < 230) continue
    const a = composed[i * 3] * 0.3 + composed[i * 3 + 1] * 0.59 + composed[i * 3 + 2] * 0.11
    const b = fused[i * 3] * 0.3 + fused[i * 3 + 1] * 0.59 + fused[i * 3 + 2] * 0.11
    diff += Math.abs(a - b)
    count += 1
  }
  const shift = count ? diff / count : 255
  if (shift > (input.maxShift ?? 38)) return { pasted: false, shift }
  // 边缘那一圈常带着原图白底，收一点，让 AI 那张的边露出来
  const layer: Buffer = await sharp(input.productLayer).raw().toBuffer()
  for (let i = 0; i < size * size; i += 1) {
    const alpha = layer[i * 4 + 3]
    layer[i * 4 + 3] = alpha <= 70 ? 0 : Math.min(255, Math.round(((alpha - 70) * 255) / 150))
  }
  const product = await sharp(layer, { raw: { width: size, height: size, channels: 4 } }).png().toBuffer()
  await mkdir(dirname(input.outputPath), { recursive: true })
  await sharp(fused, { raw: { width: size, height: size, channels: 3 } }).composite([{ input: product }]).png().toFile(input.outputPath)
  return { pasted: true, shift }
}

/** 排版放大时用的商品位置（0–1） */
export const placementBox = (place: RealPlacement, size = REAL_CANVAS) => {
  const x = Math.max(0, place.left / size)
  const y = Math.max(0, place.top / size)
  return { x, y, w: Math.min(1, (place.left + place.width) / size) - x, h: Math.min(1, (place.top + place.height) / size) - y }
}

/** 按商品位置（0–1）裁图，四周留 4%：相框、横幅、多余背景都去掉 */
export async function cropForCutout(source: string, box: { x: number; y: number; w: number; h: number }, outputPath: string) {
  const sharp = await getSharp()
  const meta = await sharp(source).rotate().metadata()
  const W = meta.autoOrient?.width ?? meta.width
  const H = meta.autoOrient?.height ?? meta.height
  const pad = 0.04
  const left = Math.max(0, Math.floor((box.x - pad) * W))
  const top = Math.max(0, Math.floor((box.y - pad) * H))
  const right = Math.min(W, Math.ceil((box.x + box.w + pad) * W))
  const bottom = Math.min(H, Math.ceil((box.y + box.h + pad) * H))
  await mkdir(dirname(outputPath), { recursive: true })
  await sharp(source).rotate().extract({ left, top, width: right - left, height: bottom - top }).png().toFile(outputPath)
  return outputPath
}

/**
 * 抠得干不干净：链子、手链、项链是镂空的，实心部分只占外框的一小半；整块都实心 = 背景、相框一起抠进来了。
 * 戒指、耳钉、其它可能本来就比较实，放宽一些。
 */
export async function cutoutLooksClean(cutoutPath: string, category: string) {
  const sharp = await getSharp()
  const { data, info } = await sharp(cutoutPath).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true })
  let solid = 0
  for (let i = 0; i < data.length; i += 1) if (data[i] > 128) solid += 1
  const fill = solid / (info.width * info.height)
  const limit = category === 'necklace' || category === 'bracelet' ? 0.5 : 0.8
  return fill <= limit
}

/**
 * 去掉相框残留：AI 框的范围略大时，相框的金线、横幅边会跟着抠出来。
 * 这种碎块和商品不连着、贴着图片边、又细又长；商品本身（最大的那块）和别的小零件都不动。
 */
export async function dropFrameBits(cutoutPath: string, outputPath: string) {
  const sharp = await getSharp()
  const { data, info } = await sharp(cutoutPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width, height } = info
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 400))
  const w = Math.ceil(width / step)
  const h = Math.ceil(height / step)
  const label = new Int32Array(w * h)
  const solid = (x: number, y: number) => data[((y * step) * width + x * step) * 4 + 3] > 128
  const pieces: Array<{ size: number; minX: number; minY: number; maxX: number; maxY: number }> = [{ size: 0, minX: 0, minY: 0, maxX: 0, maxY: 0 }]
  const stack: number[] = []
  for (let start = 0; start < w * h; start += 1) {
    if (label[start] || !solid(start % w, Math.floor(start / w))) continue
    const piece = { size: 0, minX: w, minY: h, maxX: -1, maxY: -1 }
    const id = pieces.length
    pieces.push(piece)
    label[start] = id
    stack.push(start)
    while (stack.length) {
      const index = stack.pop()!
      const x = index % w
      const y = (index - x) / w
      piece.size += 1
      piece.minX = Math.min(piece.minX, x); piece.maxX = Math.max(piece.maxX, x); piece.minY = Math.min(piece.minY, y); piece.maxY = Math.max(piece.maxY, y)
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
          const next = ny * w + nx
          if (!label[next] && solid(nx, ny)) {
            label[next] = id
            stack.push(next)
          }
        }
      }
    }
  }
  const largest = pieces.reduce((best, piece, id) => (piece.size > pieces[best].size ? id : best), 0)
  const drop = new Set<number>()
  const edge = 2
  pieces.forEach((piece, id) => {
    if (!id || id === largest || piece.size > pieces[largest].size * 0.2) return
    const pw = piece.maxX - piece.minX + 1
    const ph = piece.maxY - piece.minY + 1
    const touches = piece.minX <= edge || piece.minY <= edge || piece.maxX >= w - 1 - edge || piece.maxY >= h - 1 - edge
    if (touches && Math.max(pw / ph, ph / pw) >= 6) drop.add(id)
  })
  await mkdir(dirname(outputPath), { recursive: true })
  if (!drop.size) {
    await sharp(cutoutPath).png().toFile(outputPath)
    return { path: outputPath, dropped: 0 }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const owner = label[Math.min(h - 1, Math.floor(y / step)) * w + Math.min(w - 1, Math.floor(x / step))]
      if (drop.has(owner)) data[(y * width + x) * 4 + 3] = 0
    }
  }
  await sharp(data, { raw: { width, height, channels: 4 } }).trim({ threshold: 1 }).png().toFile(outputPath)
  return { path: outputPath, dropped: drop.size }
}
