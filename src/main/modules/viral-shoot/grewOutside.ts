import { probeMedia } from '../ffmpeg/probe'
import { runFfmpegFrames } from './media'
import { trackPiece, type Box, type Track } from './trackPiece'

/**
 * 耳环框外面有没有凭空长出银色的东西：飘带、长杆、第二朵花（12-25 看了 10 条坏片，8 条是这样坏的）。
 * trackPiece 只看框里像不像，框外多出来的它看不见。这里跟着框走，把耳环四周和第一帧比。
 * 不花 AI 的钱。只认银色、白色金属：金色和皮肤分不开，背景本来就是银白的也分不开，都答「没有」。
 */

export type GrewLevel = 'sure' | 'maybe' | 'none'
export type GrewSample = {
  sec: number
  /** 多出来最大的那一块有多大，和第一帧的耳环比 */
  size: number
  /** 挨着耳环 */
  joined: boolean
  /** 那一块四周的颜色和第一帧差多少：凭空长出来的，旁边的脖子、头发没变；手指带着指甲伸进来，旁边一圈都变了 */
  around: number
  /** 和上一次采样的那一块重合多少，都按耳环的位置对齐：跟着耳环一起动的才重合 */
  same: number
  /** 耳环框里还有多像 */
  like: number
}
export type GrewVerdict = { level: GrewLevel; /** 从第几秒起；没有是 undefined */ fromSec?: number; samples: GrewSample[]; /** 没法看的原因：不是银色、背景也是银白的 */ skipped?: string }

/** 一秒看这么多次 */
const PER_SEC = 12
const WIDTH = 720
/** 耳环长边缩放到这么多像素再看，远近不影响 */
const UNIT = 100
const [SIDE, ABOVE, BELOW] = [0.45, 0.1, 1.3]
/** 框画得不准、跟得差一点，框边上这几个像素不算 */
const EDGE = 5

const toLinear = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4))
const root = (n: number) => (n > 0.008856 ? Math.cbrt(n) : 7.787 * n + 16 / 116)

type View = { w: number; h: number; /** 亮度 0～255，颜色 a、b */ light: Float32Array; a: Float32Array; b: Float32Array; /** 亮亮的、没颜色、有细节：银色金属 */ metal: Uint8Array }

function blur(data: Float32Array, w: number, h: number, sigma: number) {
  const reach = Math.ceil(sigma * 2.5)
  const weights = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / 2 / sigma ** 2))
  const total = weights.reduce((sum, n) => sum + n, 0)
  const pass = (from: Float32Array, across: boolean) => {
    const out = new Float32Array(from.length)
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      let sum = 0
      for (let i = -reach; i <= reach; i += 1) sum += weights[i + reach]! * (across ? from[y * w + Math.min(w - 1, Math.max(0, x + i))]! : from[Math.min(h - 1, Math.max(0, y + i)) * w + x]!)
      out[y * w + x] = sum / total
    }
    return out
  }
  return pass(pass(data, true), false)
}

/** 往外胖 r 个像素 */
function grow(mask: Uint8Array, w: number, h: number, r: number) {
  const pass = (from: Uint8Array, across: boolean) => {
    const out = new Uint8Array(from.length)
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      if (!from[y * w + x]) continue
      if (across) out.fill(1, y * w + Math.max(0, x - r), y * w + Math.min(w - 1, x + r) + 1)
      else for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j += 1) out[j * w + x] = 1
    }
    return out
  }
  return pass(pass(mask, true), false)
}

/** 从整幅画面里取出耳环四周这一块，按耳环大小缩放 */
function viewOf(frame: Buffer, height: number, left: number, top: number, unit: number, w: number, h: number): View {
  const view: View = { w, h, light: new Float32Array(w * h), a: new Float32Array(w * h), b: new Float32Array(w * h), metal: new Uint8Array(w * h) }
  const outside = new Uint8Array(w * h)
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const at = y * w + x
    let [r, g, b] = [0, 0, 0]
    // 每个点取四处平均，缩小时不会出锯齿
    for (const [dx, dy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const) {
      const [px, py] = [Math.floor(left + (x + dx) * unit), Math.floor(top + (y + dy) * unit)]
      if (px < 0 || py < 0 || px >= WIDTH || py >= height) outside[at] = 1
      const from = (Math.min(height - 1, Math.max(0, py)) * WIDTH + Math.min(WIDTH - 1, Math.max(0, px))) * 3
      r += toLinear[frame[from]!]! / 4
      g += toLinear[frame[from + 1]!]! / 4
      b += toLinear[frame[from + 2]!]! / 4
    }
    const [fx, fy, fz] = [root((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), root(0.2126 * r + 0.7152 * g + 0.0722 * b), root((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089)]
    view.light[at] = (116 * fy - 16) * 2.55
    view.a[at] = 500 * (fx - fy)
    view.b[at] = 200 * (fy - fz)
  }
  const wide = blur(view.light, w, h, 4)
  const detail = blur(view.light.map((n, at) => (n - wide[at]!) ** 2), w, h, 2)
  for (let at = 0; at < w * h; at += 1) view.metal[at] = !outside[at] && Math.hypot(view.a[at]!, view.b[at]!) < 13 && view.light[at]! > 95 && detail[at]! > 81 ? 1 : 0
  return view
}

/** 连在一起的一块块 */
function patches(mask: Uint8Array, w: number, h: number) {
  const left = Uint8Array.from(mask)
  const found: number[][] = []
  for (let start = 0; start < left.length; start += 1) {
    if (!left[start]) continue
    left[start] = 0
    const patch = [start]
    for (let i = 0; i < patch.length; i += 1) {
      const [x, y] = [patch[i]! % w, Math.floor(patch[i]! / w)]
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || !left[ny * w + nx]) continue
        left[ny * w + nx] = 0
        patch.push(ny * w + nx)
      }
    }
    found.push(patch)
  }
  return found
}

/** 每次采样量一遍。box 是第一帧里耳环的位置（0～1000） */
export async function measureGrew(videoPath: string, box: Box, untilSec: number, track: Track): Promise<{ samples: GrewSample[]; skipped?: string }> {
  const { width = 0, height = 0 } = await probeMedia(videoPath)
  const first = track.frames[0]
  if (!first || !track.fps || !width || !height) return { samples: [], skipped: '没跟上商品' }
  const H = Math.round((WIDTH * height) / width / 2) * 2
  const [bw, bh] = [((box[2] - box[0]) / 1000) * WIDTH, ((box[3] - box[1]) / 1000) * H]
  const long = Math.max(bw, bh)
  if (!(long >= 8)) return { samples: [], skipped: '商品太小' }
  const [w, h] = [Math.round((bw / long + SIDE * 2) * UNIT), Math.round((bh / long + ABOVE + BELOW) * UNIT)]
  const step = Math.max(1, Math.round(track.fps / PER_SEC))
  /** 在耳环框里，或者离框不到 room */
  const inside = (at: number, room = 0) => at % w >= SIDE * UNIT - room && at % w < w - SIDE * UNIT + room && at >= (ABOVE * UNIT - room) * w && at < (h - BELOW * UNIT + room) * w
  const samples: GrewSample[] = []
  let [no, area] = [-1, 0]
  let start: View | undefined
  let near = new Uint8Array()
  let touch = new Uint8Array()
  let before: Uint8Array | undefined
  let skipped: string | undefined
  const onFrame = (data: Buffer) => {
    no += 1
    const spot = track.frames[no]
    if (skipped || no % step || !spot) return
    const zoom = spot.w / first.w
    const unit = (long / UNIT) * zoom
    const view = viewOf(data, H, spot.x * WIDTH - (bw / 2 + SIDE * long) * zoom, spot.y * H - (bh / 2 + ABOVE * long) * zoom, unit, w, h)
    if (!start) {
      start = view
      let [own, room, other, rest] = [0, 0, 0, 0]
      for (let at = 0; at < w * h; at += 1) {
        if (inside(at)) [own, room] = [own + view.metal[at]!, room + 1]
        else [other, rest] = [other + view.metal[at]!, rest + 1]
      }
      if (own < Math.max(150, room * 0.05)) skipped = '不是银色的，看不准'
      else if (other > rest * 0.2) skipped = '旁边本来就有银白的东西，看不准'
      area = own
      near = grow(view.metal, w, h, 5)
      touch = grow(near, w, h, 5)
      samples.push({ sec: 0, size: 0, joined: false, around: 0, same: 0, like: spot.like })
      return
    }
    // 框里反光一变，原来暗的那块就亮了，不是多出来的：只数框外面的
    const fresh = view.metal.map((n, at) => (n && !near[at] && !inside(at, EDGE) ? 1 : 0))
    // 细杆会断成几截，先胖一点连起来再找
    let best: { cells: number[]; size: number } = { cells: [], size: 0 }
    for (const cells of patches(grow(fresh, w, h, 2), w, h)) {
      const size = cells.reduce((sum, at) => sum + fresh[at]!, 0)
      if (size > best.size) best = { cells, size }
    }
    const shape = new Uint8Array(w * h)
    for (const at of best.cells) shape[at] = 1
    const ring = grow(shape, w, h, 8)
    const skip = grow(shape, w, h, 2)
    let [diff, count] = [0, 0]
    for (let at = 0; at < w * h; at += 1) {
      if (!ring[at] || skip[at] || near[at]) continue
      diff += Math.abs(view.light[at]! - start.light[at]!) / 2.55 + Math.hypot(view.a[at]! - start.a[at]!, view.b[at]! - start.b[at]!)
      count += 1
    }
    let [both, either] = [0, best.cells.length]
    if (before) for (let at = 0; at < w * h; at += 1) {
      if (before[at] && shape[at]) both += 1
      else if (before[at]) either += 1
    }
    before = shape
    samples.push({ sec: no / track.fps, size: best.size / area, joined: best.cells.some((at) => touch[at] || inside(at, EDGE + 3)), around: count ? diff / count : 99, same: either ? both / either : 0, like: spot.like })
  }
  await runFfmpegFrames({ frameBytes: WIDTH * H * 3, onFrame, args: ['-y', '-threads', '2', '-hide_banner', '-loglevel', 'error', '-t', untilSec.toFixed(3), '-i', videoPath, '-an', '-vf', `scale=${WIDTH}:${H}:flags=area,format=rgb24`, '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'] })
  return skipped ? { samples: [], skipped } : { samples }
}

/** 明显：多出来的够大、旁边没变，连着两次，之后大半秒里多数时候都还在。以下数字都是拿一半真片子（90 条）定的，另一半（116 条）只用来验：戴着的好片 49 条没有一条误判成明显，长东西的 14 条抓到 5 条，另有 6 条可疑 */
const SURE = { size: 0.3, around: 10, times: 2, later: 8, stay: 0.75, /** 前面这么多次采样以内还几乎没有：是冒出来的。镜头慢慢推近、框没跟着放大，是一点一点变多的（A-286） */ sudden: 4 }
/** 可疑，戴着的：旁边变了一点也算，要连着更多次 */
const MAYBE_WORN = { size: 0.25, around: 25, same: 0, times: 4 }
/** 可疑，手拿、托盘：手一动旁边全变，只看是不是跟着商品一起动 */
const MAYBE_HELD = { size: 0.45, around: Infinity, same: 0.5, times: 4 }
/** 往前倒着找是从哪次采样开始冒出来的 */
const START_SIZE = 0.1

/** 第一次连着 times 次都算的那一段从第几次采样开始；没有是 -1 */
function runStart(hits: boolean[], times: number, fits: (start: number) => boolean = () => true) {
  let run = 0
  for (let i = 0; i < hits.length; i += 1) {
    run = hits[i] ? run + 1 : 0
    if (run >= times && fits(i + 1 - times)) return i + 1 - run
  }
  return -1
}

/** 只看数字下结论。手拿、托盘的最多「可疑」：手转一下就像多了东西，不能直接判坏 */
export function judgeGrew(samples: GrewSample[], worn: boolean): { level: GrewLevel; fromSec?: number } {
  const from = (at: number) => {
    let start = at
    while (start > 1 && samples[start - 1]!.joined && samples[start - 1]!.size > START_SIZE) start -= 1
    return samples[start]!.sec
  }
  if (worn) {
    const sure = runStart(samples.map((one) => one.joined && one.size > SURE.size && one.around < SURE.around), SURE.times, (start) => {
      if (!samples.slice(Math.max(0, start - SURE.sudden), start).some((one) => one.size < START_SIZE)) return false
      const after = samples.slice(start, start + SURE.later)
      // 一闪而过的反光、镜头末尾才冒出来的，看不准
      return after.length >= 5 && after.filter((one) => one.size > SURE.size * 0.7).length >= SURE.stay * after.length
    })
    if (sure >= 0) return { level: 'sure', fromSec: from(sure) }
  }
  const rule = worn ? MAYBE_WORN : MAYBE_HELD
  const maybe = runStart(samples.map((one) => one.joined && one.size > rule.size && one.around < rule.around && one.same >= rule.same), rule.times)
  return maybe >= 0 ? { level: 'maybe', fromSec: from(maybe) } : { level: 'none' }
}

/** 手链、脚链戴着：旁边没变，忽然冒出一截链子，之后一直都在。整条手链占的面积大，尾链只有它的一成上下（C-24）。只说可疑，要看图 AI 确认 */
const TAIL = { size: 0.05, around: 12, window: 8, stay: 0.6 }
export function tailFrom(samples: GrewSample[]): number | undefined {
  const hits = samples.map((one) => one.joined && one.size > TAIL.size && one.around < TAIL.around)
  const at = hits.findIndex((hit, i) => hit && hits.slice(i, i + TAIL.window).length >= 5 && hits.slice(i, i + TAIL.window).filter(Boolean).length >= TAIL.stay * hits.slice(i, i + TAIL.window).length)
  return at < 0 ? undefined : samples[at]!.sec
}

/**
 * 耳环框外面从第几秒起长出了东西。worn：只戴着一只的镜头（worn、touch、turn、puton）；compare 要传 false，另一只会靠过来。track 传 trackOf 跟好的那份，省得再跟一遍。
 * 「明显」可以直接判坏；「可疑」只提醒看图 AI 细看；看不准的一律「没有」。没跑成会报错，不能当没毛病。
 */
export async function findGrewOutside(input: { videoPath: string; box: Box; worn: boolean; untilSec?: number; track?: Track | null }): Promise<GrewVerdict> {
  const untilSec = input.untilSec ?? (await probeMedia(input.videoPath)).durationSec
  const track = input.track ?? (await trackPiece(input.videoPath, input.box, untilSec))
  const { samples, skipped } = await measureGrew(input.videoPath, input.box, untilSec, track)
  return { ...judgeGrew(samples, input.worn), samples, ...(skipped ? { skipped } : {}) }
}
