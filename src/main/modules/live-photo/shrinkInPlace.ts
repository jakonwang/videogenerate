import { rename } from 'node:fs/promises'
import sharp from 'sharp'

type Box = { x: number; y: number; width: number; height: number }

/**
 * 把图里几块地方原地收小（像修图软件的「液化」）：框里按 scale 缩，往外平滑过渡到不动。
 * 不重画，所以款式、光线一点不变，大小说多少就是多少；让出图模型改小常常缩不动、改变款，还要等几分钟（2026-12-22）。
 */
export async function shrinkInPlace(path: string, boxes: Box[], scale: number) {
  const { data: source, info } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width: W, height: H, channels } = info
  const shapes = boxes.map((box) => {
    const pad = box.height * H * 0.06
    const b = (box.height * H) / 2 + pad
    return { cx: (box.x + box.width / 2) * W, cy: (box.y + box.height / 2) * H, a: Math.max((box.width * W) / 2 + pad, b * 0.45), b }
  })
  let from: Buffer = source
  for (const shape of shapes) {
    // 过渡圈不碰旁边那只耳环；盒子里的再窄一点，免得把盒边带弯
    const room = shapes.filter((other) => other !== shape).map((other) => Math.max((Math.abs(other.cx - shape.cx) - other.a) / shape.a, (Math.abs(other.cy - shape.cy) - other.b) / shape.b))
    const reach = Math.max(1.25, Math.min(shapes.length > 1 ? 1.7 : 2.4, ...room))
    const { cx, cy, a, b } = shape
    const out = Buffer.from(from)
    const read = (x: number, y: number, c: number) => {
      const px = Math.max(0, Math.min(W - 1.001, x))
      const py = Math.max(0, Math.min(H - 1.001, y))
      const x0 = Math.floor(px)
      const y0 = Math.floor(py)
      const fx = px - x0
      const fy = py - y0
      const at = (y0 * W + x0) * channels + c
      const down = at + W * channels
      return (from[at] * (1 - fx) + from[at + channels] * fx) * (1 - fy) + (from[down] * (1 - fx) + from[down + channels] * fx) * fy
    }
    // 输出点离中心 r（以耳环半宽、半高为 1）时该从原图多远处取：里面 r/scale，外圈用一段曲线接回原位
    const factor = (r: number) => {
      if (r >= reach) return 1
      if (r <= scale) return 1 / scale
      const t = (r - scale) / (reach - scale)
      return (1 + t * (reach - 1)) / r
    }
    for (let y = Math.max(0, Math.floor(cy - b * reach)); y <= Math.min(H - 1, Math.ceil(cy + b * reach)); y += 1) {
      for (let x = Math.max(0, Math.floor(cx - a * reach)); x <= Math.min(W - 1, Math.ceil(cx + a * reach)); x += 1) {
        const r = (((x - cx) / a) ** 4 + ((y - cy) / b) ** 4) ** 0.25
        if (r >= reach) continue
        for (let c = 0; c < channels; c += 1) {
          let sum = 0
          for (const [dx, dy] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]]) {
            const px = x + dx - cx
            const py = y + dy - cy
            const k = factor(((px / a) ** 4 + (py / b) ** 4) ** 0.25)
            sum += read(cx + px * k, cy + py * k, c)
          }
          out[(y * W + x) * channels + c] = Math.round(sum / 4)
        }
      }
    }
    from = out
  }
  const saved = `${path}.small.png`
  await sharp(from, { raw: { width: W, height: H, channels } }).png().toFile(saved)
  await rename(saved, path)
}
