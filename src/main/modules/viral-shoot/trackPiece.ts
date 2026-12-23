import { probeMedia } from '../ffmpeg/probe'
import { runFfmpegFrames } from './media'

/**
 * 逐帧跟着商品走。镜头会推近、会平移，首帧图上的位置过一两秒就不对了：
 * A-36 推近了四倍，首饰早就跑出原来那一块，化成乱线那一秒谁也没看见（12-23）。
 * 只比相邻画面里同一小块像不像，不认品类，什么商品都能用；不花 AI 的钱。
 */
export type Box = [number, number, number, number]
/** x、y、w、h 都是占画面的 0～1；like：和最近一张好的有多像，1 是一样；fresh：一直不像原来那张，从这一帧起认它现在的样子 */
export type TrackSpot = { x: number; y: number; w: number; h: number; like: number; fresh?: true }
/** light：每一帧整幅的明暗小图，看剪掉一段以后接不接得上 */
export type Track = { fps: number; frames: TrackSpot[]; light: Uint8Array[] }

const [LIGHT_W, LIGHT_H] = [27, 48]
const GRID = 20
const CELLS = GRID * GRID
/** 商品四周带一点，边缘也比得到 */
const PAD = 1.25
/** 像到这个程度才算跟住了，拿这一帧当新的样子 */
const KEEP = 0.8
/** 跟丢以后，和前一帧这么像才跟着走；连着这么多帧几乎不变，就认它现在的样子 */
const FOLLOW = 0.6
const STEADY = 0.9
const STEADY_FRAMES = 6
/** 认之前至少还有这么像，免得手挡一下以后跟到耳朵、手指上去 */
const SAME_THING = 0.55
/** 商品自己转了个面：稳稳地看了这么多帧，差得多一点也认 */
const LONG_STEADY = 18
const SCALES = [1, 0.95, 1.05]

export async function trackPiece(videoPath: string, box: Box, untilSec = Infinity): Promise<Track> {
  const { fps, durationSec, width = 0, height = 0 } = await probeMedia(videoPath)
  if (!fps || !durationSec || !width || !height) return { fps: 0, frames: [], light: [] }
  const [bw, bh] = [(box[2] - box[0]) / 1000, (box[3] - box[1]) / 1000]
  // 小件看原大，大件缩小了比，省时间
  const W = Math.round(Math.min(720, Math.max(240, 44 / Math.max(0.01, Math.min(bw, (bh * height) / width)))) / 2) * 2
  const H = Math.round((W * height) / width / 2) * 2
  const sums = new Float64Array((W + 1) * (H + 1))
  const frames: TrackSpot[] = []
  const light: Uint8Array[] = []
  let [cx, cy, w, h] = [((box[0] + box[2]) / 2000) * W, ((box[1] + box[3]) / 2000) * H, Math.max(12, bw * W * PAD), Math.max(12, bh * H * PAD)]
  let good: Float32Array | null = null
  const last = new Float32Array(CELLS * 2)
  /** 跟丢以后，连着几帧和前一帧一样 */
  let steady = 0
  let lost = 0
  /** 框里一片纯色，没东西可跟 */
  let flat = false
  let [vx, vy] = [0, 0]
  const cell = new Float32Array(CELLS * 2)
  /** 切成小格取平均，再减掉整体亮度：忽明忽暗不影响 */
  /** 返回这一块有多少花纹 */
  const look = (x: number, y: number, pw: number, ph: number, out: Float32Array) => {
    const [left, top, sx, sy] = [x - pw / 2, y - ph / 2, pw / GRID, ph / GRID]
    let total = 0
    for (let j = 0; j < GRID; j += 1) {
      const y0 = Math.min(H - 1, Math.max(0, Math.round(top + j * sy)))
      const y1 = Math.min(H, Math.max(y0 + 1, Math.round(top + (j + 1) * sy)))
      for (let i = 0; i < GRID; i += 1) {
        const x0 = Math.min(W - 1, Math.max(0, Math.round(left + i * sx)))
        const x1 = Math.min(W, Math.max(x0 + 1, Math.round(left + (i + 1) * sx)))
        const mean = (sums[y1 * (W + 1) + x1]! - sums[y0 * (W + 1) + x1]! - sums[y1 * (W + 1) + x0]! + sums[y0 * (W + 1) + x0]!) / ((y1 - y0) * (x1 - x0))
        out[j * GRID + i] = mean
        total += mean
      }
    }
    // 一半看明暗，一半只看细节（减掉周围一圈）：不然皮肤和头发的分界比小首饰还显眼，首饰化了也说像
    let [plain, sharp] = [0, 0]
    for (let at = 0; at < CELLS; at += 1) {
      const [i, j] = [at % GRID, Math.floor(at / GRID)]
      let [around, count] = [0, 0]
      for (let y = Math.max(0, j - 2); y <= Math.min(GRID - 1, j + 2); y += 2) for (let x = Math.max(0, i - 2); x <= Math.min(GRID - 1, i + 2); x += 2) {
        around += out[y * GRID + x]!
        count += 1
      }
      out[CELLS + at] = out[at]! - around / count
      sharp += out[CELLS + at]! ** 2
    }
    for (let at = 0; at < CELLS; at += 1) {
      out[at]! -= total / CELLS
      plain += out[at]! ** 2
    }
    const [byPlain, bySharp] = [Math.sqrt(plain * 2) || 1, Math.sqrt(sharp * 2) || 1]
    for (let at = 0; at < CELLS; at += 1) {
      out[at]! /= byPlain
      out[CELLS + at]! /= bySharp
    }
    return Math.sqrt(plain / CELLS)
  }
  const onFrame = (data: Buffer) => {
    for (let y = 0; y < H; y += 1) for (let x = 0, row = 0; x < W; x += 1) {
      row += data[y * W + x]!
      sums[(y + 1) * (W + 1) + x + 1] = sums[y * (W + 1) + x + 1]! + row
    }
    light.push(Uint8Array.from({ length: LIGHT_W * LIGHT_H }, (_, i) => {
      const [x0, y0] = [Math.floor(((i % LIGHT_W) * W) / LIGHT_W), Math.floor((Math.floor(i / LIGHT_W) * H) / LIGHT_H)]
      const [x1, y1] = [Math.floor((((i % LIGHT_W) + 1) * W) / LIGHT_W), Math.floor(((Math.floor(i / LIGHT_W) + 1) * H) / LIGHT_H)]
      return (sums[y1 * (W + 1) + x1]! - sums[y0 * (W + 1) + x1]! - sums[y1 * (W + 1) + x0]! + sums[y0 * (W + 1) + x0]!) / ((y1 - y0) * (x1 - x0))
    }))
    const at = () => ({ x: cx / W, y: cy / H, w: w / PAD / W, h: h / PAD / H })
    if (flat) return
    if (!good) {
      good = new Float32Array(CELLS * 2)
      flat = look(cx, cy, w, h, good) < 2
      last.set(good)
      return void frames.push({ ...at(), like: 1 })
    }
    const search = (want: Float32Array, far = false) => {
      let best = { x: cx, y: cy, scale: 1, like: -1 }
      const attempt = (x: number, y: number, scale: number) => {
        if (x < 0 || y < 0 || x > W || y > H) return
        look(x, y, w * scale, h * scale, cell)
        let like = 0
        for (let i = 0; i < cell.length; i += 1) like += cell[i]! * want[i]!
        if (like > best.like) best = { x, y, scale, like }
      }
      // 先隔几个点粗找，再在最像的旁边细找；跟丢了就隔得开一点、找得远一点
      const step = Math.max(2, Math.min(w, h) / (far ? 6 : 12))
      const reach = Math.max(18, Math.min(w, h) * 0.45) * (far ? 3 : 1)
      const [px, py] = lost ? [cx, cy] : [cx + vx, cy + vy]
      for (let dy = -reach; dy <= reach; dy += step) for (let dx = -reach; dx <= reach; dx += step) attempt(px + dx, py + dy, 1)
      for (let fine = step / 2; fine >= 0.5; fine /= 2) {
        const from = best
        for (const scale of fine === step / 2 ? SCALES : [from.scale]) for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) attempt(from.x + dx * fine, from.y + dy * fine, scale)
      }
      return best
    }
    const move = (to: ReturnType<typeof search>) => {
      ;[cx, cy, w, h] = [to.x, to.y, Math.min(W, Math.max(12, w * to.scale)), Math.min(H, Math.max(12, h * to.scale))]
      look(cx, cy, w, h, last)
    }
    const found = search(good, lost > 0)
    let fresh = false
    if (found.like >= KEEP) {
      ;[vx, vy] = lost ? [0, 0] : [found.x - cx, found.y - cy]
      move(found)
      good.set(last)
      ;[lost, steady] = [0, 0]
    } else {
      // 不像上一张好的了：先跟着前一帧走。稳稳的一段都一样，就当它现在长这样，接着往下看
      const near = search(last)
      steady = near.like >= STEADY ? steady + 1 : 0
      if (near.like >= FOLLOW) move(near)
      lost += 1
      fresh = (steady >= STEADY_FRAMES && found.like >= SAME_THING) || (steady >= LONG_STEADY && found.like >= 0.3)
      if (fresh) {
        good.set(last)
        ;[lost, steady, vx, vy] = [0, 0, 0, 0]
      }
    }
    frames.push({ ...at(), like: found.like, ...(fresh ? { fresh: true as const } : {}) })
  }
  await runFfmpegFrames({ frameBytes: W * H, onFrame, args: ['-y', '-threads', '2', '-hide_banner', '-loglevel', 'error', '-t', Math.min(durationSec + 1, untilSec).toFixed(3), '-i', videoPath, '-an', '-vf', `scale=${W}:${H}:flags=area,format=gray`, '-fps_mode', 'passthrough', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'] })
  return flat ? { fps, frames: [], light: [] } : { fps, frames, light }
}

/** 跟丢这么久以后，商品可能已经挪开了，看大一圈；最大看到画面宽的六成 */
const WIDE_AFTER_SEC = 0.8
const WIDE = 0.6

/**
 * 这一帧该看哪：跟得稳就是商品的框。跟丢了、或者中途改认过样子的（可能认到耳朵、手指上去，A-36、A-280），
 * 不信那个框，照离得最近的跟稳的那一帧看，隔得越久看得越大（wide 是至少看画面宽的几成）
 */
export function placeAt(track: Track | null, frame: number): { box: Box; sure: boolean; wide: number } | undefined {
  const frames = track?.frames ?? []
  const at = Math.min(frames.length - 1, Math.max(0, frame))
  const spot = frames[at]
  if (!spot) return undefined
  const changed = frames.findIndex(({ fresh }) => fresh)
  const end = changed < 0 ? frames.length : changed
  const steady = (i: number) => i >= 0 && i < end && frames[i]!.like >= KEEP
  const boxOf = (...spots: TrackSpot[]): Box => {
    const clamp = (n: number) => Math.min(1000, Math.max(0, Math.round(n * 1000)))
    return [clamp(Math.min(...spots.map(({ x, w }) => x - w / 2))), clamp(Math.min(...spots.map(({ y, h }) => y - h / 2))), clamp(Math.max(...spots.map(({ x, w }) => x + w / 2))), clamp(Math.max(...spots.map(({ y, h }) => y + h / 2)))]
  }
  if (steady(at)) return { box: boxOf(spot), sure: true, wide: 0 }
  let gap = 1
  while (gap < frames.length && !steady(at - gap) && !steady(at + gap)) gap += 1
  const near = frames[steady(at - gap) ? at - gap : steady(at + gap) ? at + gap : 0]!
  // 改认以后跟得稳的也可能是对的：两处都框进来
  return { box: at >= end && spot.like >= KEEP ? boxOf(near, spot) : boxOf(near), sure: false, wide: WIDE * Math.min(1, gap / track!.fps / WIDE_AFTER_SEC) }
}
