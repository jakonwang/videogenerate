/**
 * 融合前先把贴上去的商品「调成像是在这个场景里拍的」：只改虚实和颗粒，不改款式和颜色。
 *
 * 为什么：小件商品（耳环、戒指）在交给 AI 的那块里占得很小，AI 基本不动它，成品就是一张清晰得过分、
 * 偏冷、带描边的抠图贴在柔和的画面上（2026-12-08 测评集 36 条：耳环 33 张候选只有 5 张合格，
 * 不合格的 22 次是「贴纸感」）。
 *
 * 依据是原图里的旧商品：它和新商品在同一个位置、同一个焦平面、同一束光下，
 * 所以按它的清晰度定新商品要虚多少，按周围画面的噪声补颗粒。明暗、光色交给 AI（见融合提示词）。
 */

type Rect = { left: number; top: number; width: number; height: number }

const luminance = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b

/** 单通道图里 > threshold 且四邻也都 > threshold 的点（往里收一圈，不看边缘） */
function coreMask(values: Uint8Array | Buffer, w: number, h: number, threshold: number) {
  const out = new Uint8Array(w * h)
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x
      if (values[i] > threshold && values[i - 1] > threshold && values[i + 1] > threshold && values[i - w] > threshold && values[i + w] > threshold) out[i] = 1
    }
  }
  return out
}

/** 选中的点上，亮度拉普拉斯绝对值的平均：越大越清晰 */
function sharpness(rgb: Buffer, w: number, h: number, mask: Uint8Array) {
  let sum = 0
  let n = 0
  const Y = (i: number) => luminance(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x
      if (!mask[i]) continue
      sum += Math.abs(4 * Y(i) - Y(i - 1) - Y(i + 1) - Y(i - w) - Y(i + w))
      n += 1
    }
  }
  return n ? sum / n : 0
}

/** 高频噪声大小：像素和 3×3 平均之差的标准差 */
function noiseLevel(rgb: Buffer, w: number, h: number, mask: Uint8Array) {
  let sum = 0
  let sum2 = 0
  let n = 0
  for (let y = 1; y < h - 1; y += 2) {
    for (let x = 1; x < w - 1; x += 2) {
      const i = y * w + x
      if (!mask[i]) continue
      let mean = 0
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) mean += rgb[((y + dy) * w + x + dx) * 3 + 1]
      const d = rgb[i * 3 + 1] - mean / 9
      sum += d
      sum2 += d * d
      n += 1
    }
  }
  if (n < 50) return 0
  const m = sum / n
  return Math.sqrt(Math.max(0, sum2 / n - m * m))
}

export type HarmonizeReport = { applied: boolean; blur: number; grain: number; oldPixels: number; reason?: string }

/**
 * guide / original / erased：同样大小的 RGB raw；productMask：新商品形状（单通道 raw，0–255）；
 * oldRegion：旧商品所在的框（同一坐标系），只在框里找旧商品像素。
 */
export async function harmonizePlacedProduct(input: {
  sharp: any
  guide: Buffer
  original: Buffer
  erased: Buffer
  productMask: Buffer
  width: number
  height: number
  oldRegion: Rect
}): Promise<{ image: Buffer; report: HarmonizeReport }> {
  const { sharp, guide, original, erased, productMask, width: w, height: h } = input
  const n = w * h
  // 旧商品：原图和擦好的图差得多的地方（只看原商品框里）
  const oldMask = new Uint8Array(n)
  const r = input.oldRegion
  const x0 = Math.max(0, Math.floor(r.left))
  const y0 = Math.max(0, Math.floor(r.top))
  const x1 = Math.min(w, Math.ceil(r.left + r.width))
  const y1 = Math.min(h, Math.ceil(r.top + r.height))
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = y * w + x
      const d = Math.abs(original[i * 3] - erased[i * 3]) + Math.abs(original[i * 3 + 1] - erased[i * 3 + 1]) + Math.abs(original[i * 3 + 2] - erased[i * 3 + 2])
      if (d > 60) oldMask[i] = 255
    }
  }
  const oldCore = coreMask(oldMask, w, h, 128)
  const newCore = coreMask(productMask, w, h, 200)
  let oldPixels = 0
  let newPixels = 0
  for (let i = 0; i < n; i += 1) {
    oldPixels += oldCore[i]
    newPixels += newCore[i]
  }
  if (oldPixels < 80 || newPixels < 80) {
    return { image: guide, report: { applied: false, blur: 0, grain: 0, oldPixels, reason: '旧商品或新商品像素太少' } }
  }

  // 1. 虚实：把新商品模糊到和旧商品一样清晰（最多模糊到商品短边的 2%，最多 3 像素）
  const target = sharpness(original, w, h, oldCore)
  let productBox = { x0: w, y0: h, x1: 0, y1: 0 }
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (productMask[y * w + x] > 128) productBox = { x0: Math.min(productBox.x0, x), y0: Math.min(productBox.y0, y), x1: Math.max(productBox.x1, x), y1: Math.max(productBox.y1, y) }
  const maxBlur = Math.min(3, Math.max(0.5, Math.min(productBox.x1 - productBox.x0, productBox.y1 - productBox.y0) * 0.02))
  let best = { sigma: 0, image: guide, error: Math.abs(sharpness(guide, w, h, newCore) - target) }
  for (const sigma of [0.5, 0.8, 1.1, 1.5, 2, 2.5, 3]) {
    if (sigma > maxBlur + 1e-6) break
    const blurred = await sharp(guide, { raw: { width: w, height: h, channels: 3 } }).blur(sigma).raw().toBuffer()
    const error = Math.abs(sharpness(blurred, w, h, newCore) - target)
    if (error < best.error) best = { sigma, image: blurred, error }
  }
  // 模糊后的商品按稍微羽化的形状放回：边缘也跟着虚
  const softMask: Buffer = best.sigma > 0
    ? await sharp(productMask, { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(0.5, best.sigma)).extractChannel(0).raw().toBuffer()
    : productMask
  const out = Buffer.from(guide)
  for (let i = 0; i < n; i += 1) {
    const a = softMask[i] / 255
    if (a <= 0) continue
    for (let c = 0; c < 3; c += 1) out[i * 3 + c] = Math.round(best.image[i * 3 + c] * a + guide[i * 3 + c] * (1 - a))
  }

  // 不按旧商品调明暗：旧商品本身可能是深色、锤纹、金色，照它调会把新商品调成另一个颜色（2026-12-08 e11 测试）
  // 3. 颗粒：场景比商品噪声大就补上差额
  const around = new Uint8Array(n)
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) if (!oldMask[y * w + x] && productMask[y * w + x] < 10) around[y * w + x] = 1
  const grain = Math.max(0, noiseLevel(erased, w, h, around) - noiseLevel(out, w, h, newCore))
  let seed = 12345
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  for (let i = 0; i < n; i += 1) {
    const a = softMask[i] / 255
    if (a <= 0) continue
    if (grain <= 0) break
    const g = (rand() + rand() + rand() - 1.5) * grain * 1.4 * a
    for (let c = 0; c < 3; c += 1) out[i * 3 + c] = Math.max(0, Math.min(255, Math.round(out[i * 3 + c] + g)))
  }
  return { image: out, report: { applied: true, blur: best.sigma, grain: Math.round(grain * 10) / 10, oldPixels } }
}
