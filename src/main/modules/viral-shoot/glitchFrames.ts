import { probeMedia } from '../ffmpeg/probe'
import { runFfmpegFrames } from './media'

/**
 * 找一闪而过的坏帧：连着 1～5 帧里链子碎了、发白了、多出一块，前一帧和后一帧却都正常、几乎一样。
 * 不花 AI 的钱：ffmpeg 把每帧缩成一张「哪里有细节」的小图，再逐帧比。链子轻轻晃一两个像素，小图几乎不变；链子碎了，细节一下少一截。
 * 戴在身上的项链另外多查一样「链子发白」：手在旁边动、坠子在晃时上面那招看不准，就只看皮肤上的细链子颜色有没有突然变淡（见 fadeRun）。
 * 12-23 拿 120 多条真片子试过：手在动时周围也在变，靠「周围一圈前后都没动」挡掉；亮钻闪光是变白变亮，单独放过。宁可漏，不误剪。
 */

/** 要剪掉的一段，单位秒，从 from 到 to（不含） */
export type GlitchCut = { from: number; to: number }
export type Glitch = GlitchCut & { /** 剪掉以后整幅画面有多大一块对不上，0～1 */ jump: number }

/** 720x1280 切成 16 像素的格子 */
const W = 45
const H = 80
const CELLS = W * H
const MAX_RUN = 5
/** 三帧以内细节少两成就算；更长的多半是首饰自己在晃，要少四成 */
const lossOf = (run: number) => (run <= 3 ? 0.8 : 0.6)
/** 坏的地方至少连着这么多格；真坏帧 10 格以上 */
const MIN_CELLS = 8
/** 坏的地方细节平均差多少：真坏帧 18 以上，正常片子里最像的 14 */
const MIN_DROP = 17
/** 周围一圈前后在动的格子不能超过这个比例：手扫过去的都在 20% 以上 */
const MAX_AROUND = 0.12
/** 剪掉后对不上的面积超过这么多，看得出跳：14% 只是手挪了一点，16% 坠子已经跳了位置 */
const MAX_JUMP = 0.15
/** 平均每秒坏帧超过这么多处，剪得太碎，整条不要；很短的镜头至少容许这么多处 */
const MAX_PER_SEC = 1
const FREE_TIMES = 3

/** 链子发白：多大一块一起看（格）。块比链子晃动的幅度大，晃一下不影响 */
const FADE_WINDOW = 4
/** 坠子掉下来那种大动作，用更大的块 */
const FADE_WIDE = 8
const FADE_MAX_RUN = 3
/** 细黑线剩不到前后的这么多 */
const FADE_LOSS = 0.78
/** 已经认定是坏帧，再看旁边几帧要不要一起剪时放宽一点 */
const FADE_NEAR_LOSS = 0.85
/** 真坏帧 11 块以上；项链在布上、手里那种光影变化 9 块以下 */
const FADE_MIN_CELLS = 10
/** 前后本来就没什么细线的地方不看 */
const FADE_MIN_LINE = 5
/** 背景要够亮：头发、暗处的细线本来就一闪一闪 */
const FADE_MIN_LIGHT = 150
/** 前后差这么多，是镜头在动，不是链子坏了 */
const FADE_MAX_MOVE = 0.2
/** 一处最多剪这么多帧 */
const FADE_MAX_CUT = 4

type Frame = { /** 亮度 */ mean: Float32Array; /** 细节多少 */ edge: Float32Array; /** 发白的面积 */ white: Float32Array; /** 只有项链有：抹掉细线后的底色、细黑线有多浓 */ base?: Float32Array; line?: Float32Array }

/** 2x2 格合一格看，首饰刚好压在格子线上也不跳 */
function smooth(data: Buffer, offset: number) {
  const out = new Float32Array(CELLS)
  for (let y = 0; y < H - 1; y += 1) for (let x = 0; x < W - 1; x += 1) {
    const at = y * W + x
    out[at] = (data[offset + at]! + data[offset + at + 1]! + data[offset + at + W]! + data[offset + at + W + 1]!) / 4
  }
  return out
}

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))

/** size x size 格的平均 */
function pool(data: Float32Array, size: number) {
  const sums = new Float64Array((W + 1) * (H + 1))
  for (let y = 0; y < H; y += 1) for (let x = 0, row = 0; x < W; x += 1) {
    row += data[y * W + x]!
    sums[(y + 1) * (W + 1) + x + 1] = sums[y * (W + 1) + x + 1]! + row
  }
  const out = new Float32Array(CELLS)
  for (let y = 0; y + size <= H; y += 1) for (let x = 0; x + size <= W; x += 1) out[y * W + x] = (sums[(y + size) * (W + 1) + x + size]! - sums[y * (W + 1) + x + size]! - sums[(y + size) * (W + 1) + x]! + sums[y * (W + 1) + x]!) / size / size
  return out
}

const times = (filter: string, count: number) => Array(count).fill(filter).join(',')

async function readFrames(videoPath: string, untilSec: number, chain: boolean) {
  const planes = chain ? 5 : 3
  // 先变胖再变瘦：比 9 个像素细的黑线会被填掉，和原图一减就只剩链子
  const lines = chain ? `;[d]${times('dilation', 4)},${times('erosion', 4)},split[f][h];[f]scale=${W}:${H}:flags=area[n];[h][i]blend=all_mode=subtract,lut=y=val*3,scale=${W}:${H}:flags=area[l]` : ''
  const frames: Frame[] = []
  // 来一帧算一帧，整段画面不进内存
  await runFfmpegFrames({
    frameBytes: CELLS * planes,
    onFrame: (data) => {
      const plane = (no: number) => Float32Array.from(data.subarray(CELLS * no, CELLS * (no + 1)))
      frames.push({ mean: smooth(data, 0), edge: smooth(data, CELLS), white: smooth(data, CELLS * 2), ...(chain ? { base: plane(3), line: plane(4) } : {}) })
    },
    args: ['-y', '-threads', '2', '-hide_banner', '-loglevel', 'error', '-t', untilSec.toFixed(3), '-i', videoPath, '-an', '-filter_complex',
      `[0:v]scale=720:1280:force_original_aspect_ratio=increase:flags=bilinear,crop=720:1280,format=gray,split=${planes}[a][b][c]${chain ? '[d][i]' : ''};[a]scale=${W}:${H}:flags=area[m];[b]sobel,scale=${W}:${H}:flags=area[e];[c]lut=y='if(gt(val,240),255,0)',scale=${W}:${H}:flags=area[w]${lines};[m][e][w]${chain ? '[n][l]' : ''}vstack=${planes}[v]`,
      '-map', '[v]', '-fps_mode', 'passthrough', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'] })
  return frames
}

/** 最大的一块连在一起的格子 */
function biggestPatch(cells: Set<number>) {
  let best: number[] = []
  const left = new Set(cells)
  for (const start of cells) {
    if (!left.delete(start)) continue
    const patch = [start]
    for (let i = 0; i < patch.length; i += 1) {
      const x = patch[i]! % W
      for (let dy = -W; dy <= W; dy += W) for (let dx = -1; dx <= 1; dx += 1) {
        if (x + dx < 0 || x + dx >= W) continue
        if (left.delete(patch[i]! + dy + dx)) patch.push(patch[i]! + dy + dx)
      }
    }
    if (patch.length > best.length) best = patch
  }
  return best
}

const differs = (a: Frame, b: Frame, at: number, slack: number, light: number) =>
  Math.abs(a.edge[at]! - b.edge[at]!) > 0.25 * Math.max(a.edge[at]!, b.edge[at]!) + slack || Math.abs(a.mean[at]! - b.mean[at]!) > light

/** 从第 start 帧起连着 run 帧是不是坏的 */
function judgeRun(frames: Frame[], start: number, run: number) {
  const before = frames[start - 1]!
  const after = frames[start + run]!
  const earlier = frames[start - 2] ?? before
  const later = frames[start + run + 1] ?? after
  const middle = frames.slice(start, start + run)
  const loss = lossOf(run)
  const cells = new Set<number>()
  for (let at = 0; at < CELLS; at += 1) {
    const low = Math.min(before.edge[at]!, after.edge[at]!)
    const high = Math.max(before.edge[at]!, after.edge[at]!)
    let most = 0
    let least = Infinity
    for (const { edge } of middle) {
      most = Math.max(most, edge[at]!)
      least = Math.min(least, edge[at]!)
    }
    if (!(low > 20 && most < low * loss) && !(least > 25 && least > high * (loss === 0.6 ? 1.8 : 1.3))) continue
    if (differs(before, after, at, 2, 5) || differs(earlier, before, at, 2, 5) || differs(after, later, at, 2, 5)) continue
    // 钻石闪一下：发白、发亮，是正常的
    const white = Math.max(before.white[at]!, after.white[at]!) + 12
    const light = Math.max(before.mean[at]!, after.mean[at]!) + 25
    if (middle.some((frame) => frame.white[at]! > white || frame.mean[at]! > light)) continue
    cells.add(at)
  }
  if (cells.size < MIN_CELLS) return null
  const patch = biggestPatch(cells)
  if (patch.length < MIN_CELLS) return null
  const drop = patch.reduce((sum, at) => sum + Math.min(...middle.map(({ edge }) => Math.min(Math.abs(edge[at]! - before.edge[at]!), Math.abs(edge[at]! - after.edge[at]!)))), 0) / patch.length
  if (drop < MIN_DROP) return null
  const own = new Set(patch)
  const ring = new Set<number>()
  for (const at of patch) for (let dy = -3; dy <= 3; dy += 1) for (let dx = -3; dx <= 3; dx += 1) {
    const x = (at % W) + dx
    const y = Math.floor(at / W) + dy
    if (x >= 0 && x < W - 1 && y >= 0 && y < H - 1 && !own.has(y * W + x)) ring.add(y * W + x)
  }
  const moving = [...ring].filter((at) => differs(before, after, at, 4, 6) || differs(earlier, before, at, 4, 6) || differs(after, later, at, 4, 6)).length / (ring.size || 1)
  if (moving > MAX_AROUND) return null
  return { start, run, cells: patch.length, drop }
}

type Pooled = { base: Float32Array; line: Float32Array; white: Float32Array }
type Run = { start: number; run: number; cells: number; drop: number }

/**
 * 链子发白、断续：皮肤上的细黑线突然变淡，下一两帧又回来，底色却没变。
 * 手指、坠子挪过来挡住链子时底色会跟着变，所以不会算进来；手在画面别处怎么动都不影响。
 */
function fadeRun(pooled: (frame: number) => Pooled, start: number, run: number, shift: number, loss = FADE_LOSS): Run | null {
  const before = pooled(start - 1)
  const after = pooled(start + run)
  const middle = Array.from({ length: run }, (_, i) => pooled(start + i))
  const cells = new Set<number>()
  for (let at = 0; at < CELLS; at += 1) {
    const [a, b] = [before.line[at]!, after.line[at]!]
    const low = Math.min(a, b)
    if (low < FADE_MIN_LINE || before.base[at]! < FADE_MIN_LIGHT || Math.abs(a - b) > 0.3 * Math.max(a, b)) continue
    if (Math.abs(before.base[at]! - after.base[at]!) > shift) continue
    if (middle.some((frame) => frame.line[at]! > low * loss || Math.abs(frame.base[at]! - before.base[at]!) > shift || Math.abs(frame.base[at]! - after.base[at]!) > shift || frame.white[at]! > Math.max(before.white[at]!, after.white[at]!) + 3)) continue
    cells.add(at)
  }
  const patch = biggestPatch(cells)
  const drop = patch.reduce((sum, at) => sum + 1 - Math.max(...middle.map(({ line }) => line[at]!)) / Math.min(before.line[at]!, after.line[at]!), 0) / (patch.length || 1)
  return patch.length >= 3 ? { start, run, cells: patch.length, drop } : null
}

async function findFades(frames: Frame[]) {
  const view = (size: number) => {
    const seen = new Map<number, Pooled>()
    return (no: number) => {
      const known = seen.get(no)
      if (known) return known
      const { base, line, white } = frames[no]!
      const made = { base: pool(base!, size), line: pool(line!, size), white: pool(white, size) }
      seen.set(no, made)
      seen.delete(no - 12)
      return made
    }
  }
  const near = view(FADE_WINDOW)
  const hits: Run[] = []
  for (let start = 1; start < frames.length - 1; start += 1) {
    if (start % 8 === 0) await breathe()
    for (let run = 1; run <= FADE_MAX_RUN && start + run < frames.length; run += 1) {
      const hit = fadeRun(near, start, run, 4)
      if (hit) hits.push(hit)
    }
  }
  const strong: Run[] = []
  for (const hit of hits.filter(({ cells }) => cells >= FADE_MIN_CELLS).sort((a, b) => b.cells * b.drop - a.cells * a.drop)) if (!strong.some((other) => hit.start <= other.start + other.run && other.start <= hit.start + hit.run)) strong.push(hit)
  const wide = view(FADE_WIDE)
  return strong.map((hit) => {
    // 坏帧旁边那一两帧常常也没好透：紧挨着、单看不够格的，跟着一起剪
    const around = hits.slice()
    for (let start = Math.max(1, hit.start + hit.run - FADE_MAX_CUT); start <= hit.start; start += 1) for (let run = hit.start + hit.run - start; run <= FADE_MAX_CUT && start + run < frames.length; run += 1) {
      const more = [fadeRun(wide, start, run, 9), fadeRun(near, start, run, 4, FADE_NEAR_LOSS)].find((item) => item && item.cells >= 4)
      if (more) around.push(more)
    }
    let [from, to] = [hit.start, hit.start + hit.run]
    for (const more of around) {
      const [left, right] = [Math.min(from, more.start), Math.max(to, more.start + more.run)]
      if (more.start <= hit.start + hit.run && hit.start <= more.start + more.run && right - left <= FADE_MAX_CUT) [from, to] = [left, right]
    }
    return { ...hit, start: from, run: to - from }
  })
    // 整幅画面都在动，是镜头在动，链子变淡说明不了什么
    .filter(({ start, run }) => jumpOf(frames, start, run) <= FADE_MAX_MOVE)
}

/** 剪掉这几帧后，前后两帧有多大一块对不上 */
const jumpOf = (frames: Frame[], start: number, run: number) => {
  const [before, after] = [frames[start - 1]!, frames[start + run]!]
  let off = 0
  for (let at = 0; at < CELLS; at += 1) if (Math.abs(before.mean[at]! - after.mean[at]!) > 15) off += 1
  return off / CELLS
}

/** 逐帧找坏帧，返回按时间排好、互不重叠的几段 */
export async function findGlitches(videoPath: string, untilSec = Infinity, /** 项链戴在身上的镜头：另外查链子发白 */ chain = false) {
  const { fps, durationSec } = await probeMedia(videoPath)
  if (!fps || !durationSec) return []
  const frames = await readFrames(videoPath, Math.min(durationSec + 1, untilSec), chain)
  const found: Array<NonNullable<ReturnType<typeof judgeRun>>> = []
  for (let start = 1; start < frames.length - 1; start += 1) {
    // 在主进程里跑，算几帧就让一让
    if (start % 8 === 0) await breathe()
    for (let run = 1; run <= MAX_RUN && start + run < frames.length; run += 1) {
      const hit = judgeRun(frames, start, run)
      if (hit) found.push(hit)
    }
  }
  const kept: typeof found = []
  for (const hit of found.sort((a, b) => b.cells * b.drop - a.cells * a.drop)) if (!kept.some((other) => hit.start <= other.start + other.run && other.start <= hit.start + hit.run)) kept.push(hit)
  // 两种查法指到同一处的合成一段
  const merged: Run[] = []
  for (const { start, run, cells, drop } of [...kept, ...(chain ? await findFades(frames) : [])].sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1)
    if (last && start <= last.start + last.run) merged[merged.length - 1] = { ...last, run: Math.max(last.run, start + run - last.start), cells: Math.max(last.cells, cells) }
    else merged.push({ start, run, cells, drop })
  }
  // 切在两帧中间，小数怎么舍都不会多剪、少剪一帧
  return merged.map((hit) => ({ ...hit, jump: jumpOf(frames, hit.start, hit.run), from: (hit.start - 0.5) / fps, to: (hit.start + hit.run - 0.5) / fps }))
}

/** 坏帧剪不剪得干净：太多处、或者剪掉后前后接不上，返回从哪一秒起不能用 */
export function glitchLimit(glitches: Glitch[], seconds: number): number | undefined {
  const jumpy = glitches.find(({ jump }) => jump > MAX_JUMP)?.from ?? Infinity
  const limit = Math.min(jumpy, glitches[Math.max(FREE_TIMES, Math.floor(seconds * MAX_PER_SEC))]?.from ?? Infinity)
  return Number.isFinite(limit) ? limit : undefined
}

/** 一段素材去掉坏帧后剩下的几小段。倒着放的片子，后面的先放 */
export function withoutGlitches<T extends { from: number; to: number; reverse: boolean }>(clip: T, cuts: GlitchCut[] = []): T[] {
  const parts: T[] = []
  let from = clip.from
  for (const cut of [...cuts].sort((a, b) => a.from - b.from)) {
    if (cut.to <= from || cut.from >= clip.to) continue
    if (cut.from - from > 0.03) parts.push({ ...clip, from, to: cut.from })
    from = cut.to
  }
  if (clip.to - from > 0.03) parts.push({ ...clip, from })
  return clip.reverse ? parts.reverse() : parts
}
