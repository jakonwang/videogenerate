import { runFfmpegFrames } from './media'

/**
 * 平台有时在右下角印一个半透明的白色四角星（12-25 A-291，首帧图上没有，是拍视频时加的）。
 * 不花 AI 的钱：它位置、大小固定，每一帧都在，里面总比外面亮一层。沿着星的边，一点一点比里外的亮度。
 */

/** 720x1280 里，星的中心就在这里，从中间到尖角 24 像素：12-25 看了 700 多条片子，有星的全在同一处、一样大 */
const [CENTER_X, CENTER_Y] = [600, 1160]
const RADIUS = 24
const SIZE = 80
const PER_SEC = 6
/** 边里、边外各隔几个像素取一点 */
const GAP = 3
/** 星的边一刀切；虚化的光斑是慢慢亮起来的，再往外这么远还在变暗，要扣掉 */
const FAR = 9
/** 里面比外面多盖了多少白，低于这个是皮肤、布料自己的明暗 */
const MIN_VEIL = 0.05
/** 沿边这么多的点都亮一层才算：衣服的边、头发只会碰上一两条 */
const MIN_ROUND = 0.7

/** 四段凹进去的圆弧：每条弧的圆心在外面的角上。尖角太细，不取 */
const EDGE = Array.from({ length: 4 }, (_, side) => Array.from({ length: 9 }, (_, i) => {
  const angle = ((22 + (i * 46) / 8) * Math.PI) / 180
  const [sx, sy] = [side % 2 ? -1 : 1, side < 2 ? 1 : -1]
  // 圆弧上的点，和从圆心指向星里面的方向
  return { x: sx * (1 - Math.cos(angle)), y: sy * (1 - Math.sin(angle)), nx: -sx * Math.cos(angle), ny: -sy * Math.sin(angle) }
})).flat()

export type StarMark = { /** 沿边有多少点亮一层，0～1 */ round: number; /** 盖了多少白 */ veil: number }

const at = (data: ArrayLike<number>, x: number, y: number) => data[Math.min(SIZE - 1, Math.max(0, Math.round(y))) * SIZE + Math.min(SIZE - 1, Math.max(0, Math.round(x)))]!

/** 星放在这个位置、这么大时，沿边亮了多少。几帧取中间那个数 */
function measure(frames: ArrayLike<number>[], cx: number, cy: number, radius: number): StarMark {
  let [lit, sum] = [0, 0]
  for (const { x, y, nx, ny } of EDGE) {
    const [px, py] = [cx + x * radius, cy + y * radius]
    const veils = frames.map((data) => {
      const outside = at(data, px - nx * GAP, py - ny * GAP)
      const fading = Math.max(0, outside - at(data, px - nx * FAR, py - ny * FAR))
      return (at(data, px + nx * GAP, py + ny * GAP) - outside - fading) / Math.max(30, 255 - outside)
    })
    const veil = veils.length > 1 ? veils.sort((a, b) => a - b)[veils.length >> 1]! : veils[0]!
    if (veil > MIN_VEIL) lit += 1
    sum += Math.min(0.5, veil)
  }
  return { round: lit / EDGE.length, veil: sum / EDGE.length }
}

/** 几帧灰度小图里有没有那颗星。先拿几帧叠在一起的找位置，再到每一帧上核对 */
export function starIn(frames: Uint8Array[]): StarMark {
  if (!frames.length) return { round: 0, veil: 0 }
  const mean = new Float32Array(SIZE * SIZE)
  for (const frame of frames) for (let i = 0; i < mean.length; i += 1) mean[i]! += frame[i]! / frames.length
  const better = (a: StarMark, b: StarMark) => a.round > b.round || (a.round === b.round && a.veil > b.veil)
  let best = { round: 0, veil: 0, cx: 0, cy: 0, radius: 0 }
  for (let radius = RADIUS - 1; radius <= RADIUS + 1; radius += 1) for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) {
    const [cx, cy] = [SIZE / 2 + dx, SIZE / 2 + dy]
    const mark = measure([mean], cx, cy, radius)
    if (better(mark, best)) best = { ...mark, cx, cy, radius }
  }
  if (best.round < MIN_ROUND) return { round: best.round, veil: best.veil }
  return measure(frames, best.cx, best.cy, best.radius)
}

export const isStarMark = (mark: StarMark) => mark.round >= MIN_ROUND

/** 没跑成会抛错 */
export async function findStarMark(videoPath: string, untilSec: number): Promise<StarMark> {
  const frames: Uint8Array[] = []
  await runFfmpegFrames({
    frameBytes: SIZE * SIZE,
    onFrame: (data) => void frames.push(Uint8Array.from(data)),
    args: ['-y', '-threads', '2', '-hide_banner', '-loglevel', 'error', '-t', untilSec.toFixed(3), '-i', videoPath, '-an', '-vf', `fps=${PER_SEC},scale=720:1280:force_original_aspect_ratio=increase:flags=bilinear,crop=720:1280,crop=${SIZE}:${SIZE}:${CENTER_X - SIZE / 2}:${CENTER_Y - SIZE / 2},format=gray`, '-f', 'rawvideo', '-'],
  })
  if (!frames.length) throw new Error('水印检查没有读到画面')
  return starIn(frames)
}
