/**
 * AI 改图（擦除旧商品、融合新商品）常把整块画面调亮、调暖，皮肤尤其明显，
 * 贴回原图后旁边没被改的部分就显得发灰（2026-12-08 D-15：手掌红色通道高了 20 多）。
 *
 * 只替换「大范围的明暗和色调」：结果 = AI 图 + 平滑后的（原图 − AI 图）。
 * 细节（商品、它在皮肤上的阴影）保留 AI 的。商品所在、以及 AI 明显改过内容的地方不参与比较，
 * 那里的校正量由周围推出来（带权重的模糊）。
 */

/** 两张同样大小的 RGB（raw，3 通道）图：返回校正后的 AI 图 */
export function transferSceneTone(input: {
  ai: Buffer
  reference: Buffer
  width: number
  height: number
  /** 不参与比较的地方（> 8 = 不看），可选：同样大小的单通道 */
  exclude?: Buffer
  /** 平滑范围（像素），默认短边的 4% */
  radius?: number
}): Buffer {
  const { ai, reference, width: w, height: h } = input
  const n = w * h
  // 在缩小的网格上算校正量（校正量本来就是平滑的），再双线性放大
  const step = Math.max(1, Math.round(Math.min(w, h) / 256))
  const gw = Math.ceil(w / step)
  const gh = Math.ceil(h / step)
  const weight = new Float32Array(gw * gh)
  const changed = new Float32Array(gw * gh)
  const diff = [0, 1, 2].map(() => new Float32Array(gw * gh))
  for (let gy = 0; gy < gh; gy += 1) {
    for (let gx = 0; gx < gw; gx += 1) {
      let count = 0
      const sum = [0, 0, 0]
      for (let y = gy * step; y < Math.min(h, (gy + 1) * step); y += 1) {
        for (let x = gx * step; x < Math.min(w, (gx + 1) * step); x += 1) {
          const i = y * w + x
          if (input.exclude && input.exclude[i] > 8) continue
          const d0 = reference[i * 3] - ai[i * 3]
          const d1 = reference[i * 3 + 1] - ai[i * 3 + 1]
          const d2 = reference[i * 3 + 2] - ai[i * 3 + 2]
          // 差得太多 = 内容不一样（旧商品被擦掉、新商品、AI 改了形状），不是调色，不看
          if ((Math.abs(d0) + Math.abs(d1) + Math.abs(d2)) / 3 > 45) {
            changed[gy * gw + gx] += 1
            continue
          }
          sum[0] += d0
          sum[1] += d1
          sum[2] += d2
          count += 1
        }
      }
      const g = gy * gw + gx
      weight[g] = count
      for (let c = 0; c < 3; c += 1) diff[c][g] = sum[c]
    }
  }
  // 内容改过的地方周围一圈也不看：旧吊坠边缘颜色差得不够多，会把旧商品的颜色（紫色）带回来（2026-12-08 D-15）
  const cellPixels = step * step
  const ring = 2
  const skip = new Uint8Array(gw * gh)
  for (let gy = 0; gy < gh; gy += 1) {
    for (let gx = 0; gx < gw; gx += 1) {
      if (changed[gy * gw + gx] <= cellPixels * 0.02) continue
      for (let dy = -ring; dy <= ring; dy += 1) {
        for (let dx = -ring; dx <= ring; dx += 1) {
          const y = gy + dy
          const x = gx + dx
          if (y >= 0 && y < gh && x >= 0 && x < gw) skip[y * gw + x] = 1
        }
      }
    }
  }
  for (let g = 0; g < gw * gh; g += 1) {
    if (!skip[g]) continue
    weight[g] = 0
    for (let c = 0; c < 3; c += 1) diff[c][g] = 0
  }
  const total = weight.reduce((a, b) => a + b, 0)
  if (total < n * 0.05) return ai
  // 整体平均校正量：周围都没有可比像素时用它
  const global = diff.map((d) => d.reduce((a, b) => a + b, 0) / total)
  const radius = Math.max(1, Math.round((input.radius ?? Math.min(w, h) * 0.04) / step))
  const blurredWeight = boxBlur3(weight, gw, gh, radius)
  const correction = diff.map((d, c) => {
    const blurred = boxBlur3(d, gw, gh, radius)
    const out = new Float32Array(gw * gh)
    for (let g = 0; g < gw * gh; g += 1) {
      const wsum = blurredWeight[g]
      // 权重少的地方往整体平均靠
      const local = wsum > 1e-6 ? blurred[g] / wsum : global[c]
      const trust = Math.min(1, wsum / (step * step * 0.3))
      out[g] = local * trust + global[c] * (1 - trust)
    }
    return out
  })
  const result = Buffer.alloc(n * 3)
  for (let y = 0; y < h; y += 1) {
    const fy = Math.min(gh - 1, Math.max(0, (y + 0.5) / step - 0.5))
    const y0 = Math.floor(fy)
    const y1 = Math.min(gh - 1, y0 + 1)
    const ty = fy - y0
    for (let x = 0; x < w; x += 1) {
      const fx = Math.min(gw - 1, Math.max(0, (x + 0.5) / step - 0.5))
      const x0 = Math.floor(fx)
      const x1 = Math.min(gw - 1, x0 + 1)
      const tx = fx - x0
      const i = y * w + x
      for (let c = 0; c < 3; c += 1) {
        const m = correction[c]
        const top = m[y0 * gw + x0] * (1 - tx) + m[y0 * gw + x1] * tx
        const bottom = m[y1 * gw + x0] * (1 - tx) + m[y1 * gw + x1] * tx
        const value = ai[i * 3 + c] + top * (1 - ty) + bottom * ty
        result[i * 3 + c] = value < 0 ? 0 : value > 255 ? 255 : Math.round(value)
      }
    }
  }
  return result
}

/** 三次方框模糊 ≈ 高斯模糊（边缘按已有像素算，不补零） */
function boxBlur3(src: Float32Array, w: number, h: number, radius: number) {
  let a = src
  for (let pass = 0; pass < 3; pass += 1) a = boxBlurV(boxBlurH(a, w, h, radius), w, h, radius)
  return a
}

function boxBlurH(src: Float32Array, w: number, h: number, r: number) {
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y += 1) {
    let acc = 0
    const row = y * w
    for (let x = -r; x <= r; x += 1) acc += src[row + Math.min(w - 1, Math.max(0, x))]
    for (let x = 0; x < w; x += 1) {
      out[row + x] = acc / (2 * r + 1)
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)]
    }
  }
  return out
}

function boxBlurV(src: Float32Array, w: number, h: number, r: number) {
  const out = new Float32Array(w * h)
  for (let x = 0; x < w; x += 1) {
    let acc = 0
    for (let y = -r; y <= r; y += 1) acc += src[Math.min(h - 1, Math.max(0, y)) * w + x]
    for (let y = 0; y < h; y += 1) {
      out[y * w + x] = acc / (2 * r + 1)
      acc += src[Math.min(h - 1, y + r + 1) * w + x] - src[Math.max(0, y - r) * w + x]
    }
  }
  return out
}
