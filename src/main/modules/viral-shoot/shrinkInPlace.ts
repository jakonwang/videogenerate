import { readFile } from 'node:fs/promises'
import sharp from 'sharp'

/**
 * 耳环画大了，就在原图上把它收小，不花出图的钱。只用在没戴着的画面：戴着的一收，耳垂会被拉出豁口。
 * 做法是平滑变形，不是抠下来再贴：耳环那一块整体按比例缩，周围一圈皮肤顺着补过去。
 * 画面上每个点只对应原图的一个点，所以不会留重影，款式也只是等比变小。
 */
export type Box = [number, number, number, number]
type Point = { x: number; y: number }
type Warp = { at: Point; /** 左右上下各留多宽，都是收小以后的 */ left: number; right: number; up: number; down: number; scale: number; reach: number }

/** 再小周围就拉得变形了 */
const MIN_SCALE = 0.6
/** 外圈到原来耳环边上的几倍为止：越小动到的越少，太小皮肤会被拉花 */
const REACH = 1.4
const MIN_REACH = 1.25
/**
 * 原来耳环框外面的画面平均变了这么多（0～255），就是手指边、卡片边被拉弯了：不用。
 * 真实失败图试出来的：平整卡片上 1.3，看不出痕迹；手指弯了的 8 和 10，耳垂拉出豁口的 5。
 */
const MAX_DRIFT = 3

/** 收到目标的 aim 倍要缩到几成；不用收、收不了返回 undefined */
export function shrinkScale(drawnMm: number, targetMm: number, aim: number) {
  const scale = (targetMm * aim) / drawnMm
  return scale < 0.99 && scale >= MIN_SCALE ? scale : undefined
}

const gauge = (warp: Warp, x: number, y: number) => {
  const dx = x - warp.at.x
  const dy = y - warp.at.y
  return Math.pow((dx / (dx < 0 ? warp.left : warp.right)) ** 4 + (dy / (dy < 0 ? warp.up : warp.down)) ** 4, 0.25)
}

/** 收小后的位置离中心 r（1 = 耳环边上），对应原图离中心多远。里面等比，外圈匀着拉回到不动；一直往外走，不会折回来出重影 */
export function sourceRadius(r: number, scale: number, reach: number) {
  if (r <= 1) return r / scale
  if (r >= reach) return r
  return 1 / scale + ((r - 1) * (reach - 1 / scale)) / (reach - 1)
}

/** 每只耳环一份；两只挨得太近、贴着画面边的不做，免得把旁边那只拉歪 */
export function planWarps(boxes: Box[], width: number, height: number, scale: number, spread = REACH): Warp[] | null {
  const pixels = boxes.map(([l, t, r, b]) => ({ l: (l / 1000) * width, t: (t / 1000) * height, r: (r / 1000) * width, b: (b / 1000) * height }))
  const warps: Warp[] = []
  for (const [i, box] of pixels.entries()) {
    const w = box.r - box.l
    const h = box.b - box.t
    if (w < 8 || h < 8) return null
    // 顶上不动：戴着的还在耳洞上，捏着、挂着的还在原来的地方
    const at = { x: (box.l + box.r) / 2, y: box.t + h * 0.06 }
    // 多留一点边，框没贴紧、四个角都包得住
    const pad = Math.max(w, h) * 0.08
    const side = (w / 2 + pad) * scale * 1.12
    const warp: Warp = { at, left: side, right: side, up: (h * 0.06 + pad) * scale * 1.12, down: (h * 0.94 + pad) * scale * 1.12, scale, reach: spread / scale }
    for (const [j, other] of pixels.entries()) {
      if (i === j) continue
      // 离另一只最近的那点：外圈不能碰到它
      const near = gauge(warp, Math.min(Math.max(at.x, other.l), other.r), Math.min(Math.max(at.y, other.t), other.b))
      let edge = near
      for (let k = 0; k <= 20; k += 1) {
        const [x, y] = [other.l + ((other.r - other.l) * k) / 20, other.t + ((other.b - other.t) * k) / 20]
        edge = Math.min(edge, gauge(warp, x, other.t), gauge(warp, x, other.b), gauge(warp, other.l, y), gauge(warp, other.r, y))
      }
      warp.reach = Math.min(warp.reach, edge * 0.98)
    }
    if (warp.reach < MIN_REACH / scale) return null
    if (at.x - side * warp.reach < 0 || at.x + side * warp.reach > width || at.y + warp.down * warp.reach > height) return null
    warps.push(warp)
  }
  return warps
}

/** 耳环框外面、变形圈里面，前后平均差多少 */
function drift(before: Buffer, after: Buffer, warps: Warp[], width: number, height: number, channels: number) {
  let worst = 0
  for (const warp of warps) {
    let sum = 0
    let count = 0
    for (let y = Math.max(0, Math.floor(warp.at.y - warp.up * warp.reach)); y < Math.min(height, warp.at.y + warp.down * warp.reach); y += 1) {
      for (let x = Math.max(0, Math.floor(warp.at.x - warp.left * warp.reach)); x < Math.min(width, warp.at.x + warp.right * warp.reach); x += 1) {
        const r = gauge(warp, x, y)
        if (r <= 1 / warp.scale || r >= warp.reach) continue
        for (let c = 0; c < channels; c += 1) sum += Math.abs(before[(y * width + x) * channels + c]! - after[(y * width + x) * channels + c]!)
        count += channels
      }
    }
    worst = Math.max(worst, count ? sum / count : 0)
  }
  return worst
}

/** 在 imagePath 上收小 boxes（0～1000）里的耳环，存到 outPath；做不了返回 false，原图不动 */
export async function shrinkInPlace(imagePath: string, boxes: Box[], scale: number, outPath: string, { maxDrift = MAX_DRIFT, spread = REACH } = {}) {
  const { data, info } = await sharp(await readFile(imagePath)).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const { width, height, channels } = info
  const warps = planWarps(boxes, width, height, scale, spread)
  if (!warps?.length) return false
  let from = data
  for (const warp of warps) {
    const to = Buffer.from(from)
    const x0 = Math.max(0, Math.floor(warp.at.x - warp.left * warp.reach))
    const x1 = Math.min(width - 1, Math.ceil(warp.at.x + warp.right * warp.reach))
    const y0 = Math.max(0, Math.floor(warp.at.y - warp.up * warp.reach))
    const y1 = Math.min(height - 1, Math.ceil(warp.at.y + warp.down * warp.reach))
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const r = gauge(warp, x, y)
        if (r >= warp.reach) continue
        const k = r < 1e-6 ? 1 / warp.scale : sourceRadius(r, warp.scale, warp.reach) / r
        // 收小时一个点盖住原图一小块：取四个点平均，边缘不起锯齿
        for (let c = 0; c < channels; c += 1) {
          let sum = 0
          for (const [ox, oy] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]] as const) {
            const sx = Math.min(width - 1.001, Math.max(0, warp.at.x + (x + ox - warp.at.x) * k))
            const sy = Math.min(height - 1.001, Math.max(0, warp.at.y + (y + oy - warp.at.y) * k))
            const ix = Math.floor(sx)
            const iy = Math.floor(sy)
            const fx = sx - ix
            const fy = sy - iy
            const p = (iy * width + ix) * channels + c
            sum += (from[p]! * (1 - fx) + from[p + channels]! * fx) * (1 - fy) + (from[p + width * channels]! * (1 - fx) + from[p + (width + 1) * channels]! * fx) * fy
          }
          to[(y * width + x) * channels + c] = Math.round(sum / 4)
        }
      }
    }
    from = to
  }
  const moved = drift(data, from, warps, width, height, channels)
  if (moved > maxDrift) return false
  await sharp(from, { raw: { width, height, channels } }).png().toFile(outPath)
  return true
}
