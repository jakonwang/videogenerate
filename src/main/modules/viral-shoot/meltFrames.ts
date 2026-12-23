import { probeMedia } from '../ffmpeg/probe'
import { runFfmpegFrames } from './media'
import { placeAt, type Track } from './trackPiece'

/**
 * 找「宝石突然没了切面」的可疑段（D-15：手指一碰，蓝钻变成光滑玻璃珠，只有 8 帧，隔几百毫秒抽一张抽不到）。
 * 不花 AI 的钱：每一帧只看吊坠那一块还有多少细小的明暗，突然少一截、一秒内又回来的就是可疑段。
 * 手指挡住、一起虚焦也会少，这里分不出，只挑出来放大给看图模型问一次；整块画面一起变糊的直接放过。
 * 12-23 拿 50 条真项链片量过：D-15 那段从 48 掉到 30，好片里大多是手指挡住。
 */
export type MeltSpot = { /** 帧号，to 不含 */ start: number; end: number; from: number; to: number; /** 剪掉以后整幅画面有多大一块对不上，0～1 */ jump: number; /** 掉到平时的几成 */ depth: number; /** 后来一直是另一个样子，没变回来：剪掉这一段也没用 */ stuck?: true }
export type MeltArea = { left: number; top: number; side: number }

const SIZE = 240
const CELL = 10
const COLS = SIZE / CELL
/** 细节掉到前后的这么多以下才可疑：推歪了、切面还在的只掉一成 */
const LOSS = 0.8
/** 前后各看一秒 */
const AROUND = 24
/** 外圈（链子、皮肤）也掉了这么多：整块虚焦，不是宝石坏了 */
const SAME_BLUR = 0.12
/** 一次最多问几段 */
export const MAX_SPOTS = 6
/** 坏的加起来超过这么久，剪完不连贯，整条换 */
export const MAX_MELT_SEC = 1

/** 吊坠四周留一些，晃动、推近也还在里面。画面按 720x1280 算 */
export function meltArea(box: [number, number, number, number]): MeltArea {
  const [l, t, r, b] = box
  const side = Math.round(Math.min(720, Math.max(120, Math.max(((r - l) / 1000) * 720, ((b - t) / 1000) * 1280) * 2.4)) / 2) * 2
  const at = (center: number, full: number) => Math.round(Math.min(full - side, Math.max(0, center - side / 2)))
  return { left: at(((l + r) / 2000) * 720, 720), top: at(((t + b) / 2000) * 1280, 1280), side }
}
export const meltFilter = ({ left, top, side }: MeltArea) => `scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,crop=${side}:${side}:${left}:${top}`

type Detail = { /** 最细的 12 格、40 格 */ few: number; many: number; /** 外圈最细的 12 格 */ rim: number; light: Float32Array }
const mean = (list: number[]) => list.reduce((sum, n) => sum + n, 0) / (list.length || 1)

function detailOf(data: Buffer, offset: number): Detail {
  const cells = new Float32Array(COLS * COLS)
  const light = new Float32Array(COLS * COLS)
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    const at = offset + y * SIZE + x
    const cell = Math.floor(y / CELL) * COLS + Math.floor(x / CELL)
    light[cell]! += data[at]! / (CELL * CELL)
    if (x && y && x < SIZE - 1 && y < SIZE - 1) cells[cell]! += Math.abs(4 * data[at]! - data[at - 1]! - data[at + 1]! - data[at - SIZE]! - data[at + SIZE]!) / (CELL * CELL)
  }
  const inner: number[] = []
  const rim: number[] = []
  for (let y = 0; y < COLS; y += 1) for (let x = 0; x < COLS; x += 1) (x > 4 && x < COLS - 5 && y > 4 && y < COLS - 5 ? inner : rim).push(cells[y * COLS + x]!)
  inner.sort((a, b) => b - a)
  rim.sort((a, b) => b - a)
  return { few: mean(inner.slice(0, 12)), many: mean(inner.slice(0, 40)), rim: mean(rim.slice(0, 12)), light }
}

const usual = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length * 0.7)]!
/** 每一帧是前后平常时候的几成；太靠头尾的不看 */
const ratios = (values: number[]) => values.map((value, i) => {
  const before = values.slice(Math.max(0, i - AROUND), i)
  const after = values.slice(i + 1, i + 1 + AROUND)
  return before.length < 4 || after.length < 4 ? 1 : value / Math.max(1, Math.min(usual(before), usual(after)))
})

export async function findMelts(videoPath: string, area: MeltArea, untilSec = Infinity): Promise<MeltSpot[]> {
  const { fps, durationSec } = await probeMedia(videoPath)
  if (!fps || !durationSec) return []
  const frames: Detail[] = []
  // 来一帧算一帧，整段画面不进内存
  await runFfmpegFrames({ frameBytes: SIZE * SIZE, onFrame: (frame) => void frames.push(detailOf(frame, 0)), args: ['-y', '-threads', '2', '-hide_banner', '-loglevel', 'error', '-t', Math.min(durationSec + 1, untilSec).toFixed(3), '-i', videoPath, '-an', '-vf', `${meltFilter(area)},scale=${SIZE}:${SIZE}:flags=area,format=gray`, '-fps_mode', 'passthrough', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'] })
  const [few, many, rim] = [ratios(frames.map((frame) => frame.few)), ratios(frames.map((frame) => frame.many)), ratios(frames.map((frame) => frame.rim))]
  const least = frames.map((_, i) => Math.min(few[i]!, many[i]!))
  const low = least.map((ratio, i) => ratio < LOSS && rim[i]! > ratio + SAME_BLUR)
  const spots: MeltSpot[] = []
  for (let start = 0; start < frames.length; start += 1) {
    if (!low[start]) continue
    let end = start
    while (low[end] || low[end + 1] || low[end + 2]) end += 1
    if (end - start >= 3) {
      // 刚开始坏、刚好起来的那一两帧掉得少，也算进去
      const [a, b] = [Math.max(1, start - 4), Math.min(frames.length - 1, end + 2)]
      const off = frames[a - 1]!.light.filter((value, i) => Math.abs(value - frames[b]!.light[i]!) > 15).length / (COLS * COLS)
      spots.push({ start: a, end: b, from: (a - 0.5) / fps, to: (b - 0.5) / fps, jump: (off * area.side * area.side) / (720 * 1280), depth: Math.min(...least.slice(start, end)) })
    }
    start = end
  }
  return spots
}

/** 和前面好的那张差成这样才可疑 */
const UNLIKE = 0.8
/** 一段太长就分几行看，每行最多这么多帧：隔几百毫秒才一张，化掉那一下又看不到了 */
const ROW_FRAMES = 14
const ROWS_PER_SPOT = 4

/**
 * 跟着商品走时，突然不像前面那张了：化成乱线、少一块、换了样子都在里面（A-36）。
 * 手挡住、转个面也会不像，这里分不出，一样只挑出来放大问。
 */
export function trackSpots({ fps, frames, light }: Track): MeltSpot[] {
  const spots: MeltSpot[] = []
  const odd = (i: number) => frames[i]!.like < UNLIKE
  for (let first = 0; first < frames.length; first += 1) {
    if (!odd(first)) continue
    let last = first
    for (let i = first + 1; i < frames.length && i <= last + 3; i += 1) if (odd(i)) last = i
    if (last - first >= 2) {
      const [from, to] = [Math.max(1, first - 1), last + 1]
      const rows = Math.ceil((to - from) / ROW_FRAMES)
      const size = (to - from) / rows
      const stuck = frames.slice(first, to).some(({ fresh }) => fresh) || (to >= frames.length && to - from >= ROW_FRAMES) ? { stuck: true as const } : {}
      // 手一直挡着的长段不用行行都问，隔着挑几行
      const picked = rows <= ROWS_PER_SPOT ? Array.from({ length: rows }, (_, i) => i) : Array.from({ length: ROWS_PER_SPOT }, (_, i) => Math.round((i * (rows - 1)) / (ROWS_PER_SPOT - 1)))
      for (const row of picked) {
        const [start, end] = [Math.round(from + row * size), Math.round(from + (row + 1) * size)]
        const [before, after] = [light[start - 1]!, light[Math.min(frames.length - 1, end)]!]
        const off = before.filter((value, i) => Math.abs(value - after[i]!) > 15).length / before.length
        // 到片尾还没好：后面没有能接的画面，剪掉就是从这里截断
        spots.push({ start, end, from: (start - 0.5) / fps, to: (end - 0.5) / fps, jump: end >= frames.length ? 0 : off, depth: Math.min(...frames.slice(start, end).map(({ like }) => like)), ...stuck })
      }
    }
    first = last
  }
  return spots
}

/** 两种查法指到同一处的只问一次；一次最多问 MAX_SPOTS 行，挑最不像的 */
export function pickSpots(spots: MeltSpot[]) {
  const kept: MeltSpot[] = []
  for (const spot of [...spots].sort((a, b) => a.depth - b.depth)) if (kept.length < MAX_SPOTS && !kept.some((other) => Math.min(other.end, spot.end) - Math.max(other.start, spot.start) > Math.min(other.end - other.start, spot.end - spot.start) / 2)) kept.push(spot)
  return kept.sort((a, b) => a.start - b.start)
}

/** 挨着的几行都坏，合成一段 */
export function joinSpots(spots: MeltSpot[]) {
  const out: MeltSpot[] = []
  for (const spot of spots) {
    const last = out.at(-1)
    if (last && spot.start - last.end <= 6) out[out.length - 1] = { ...last, end: Math.max(last.end, spot.end), to: Math.max(last.to, spot.to), jump: Math.max(last.jump, spot.jump), depth: Math.min(last.depth, spot.depth), ...(last.stuck || spot.stuck ? { stuck: true as const } : {}) }
    else out.push(spot)
  }
  return out
}

/** 每段一行：前一张、段里五张、后一张 */
export const MELT_COLS = 7
export const meltFrames = ({ start, end }: Pick<MeltSpot, 'start' | 'end'>) => [Math.max(0, start - 2), ...Array.from({ length: MELT_COLS - 2 }, (_, i) => Math.round(start + ((end - 1 - start) * i) / (MELT_COLS - 3))), end + 2]

/** 这一张放大哪一块：跟着商品走，四周留够看清楚是不是手挡住；没跟就用固定那块。画面按 720x1280 算 */
export function meltCrop(track: Track | null, frame: number, area: MeltArea): MeltArea {
  const place = placeAt(track, frame)
  if (!place) return area
  const [l, t, r, b] = place.box.map((n) => n / 1000) as [number, number, number, number]
  const side = Math.round(Math.min(720, Math.max(110, place.wide * 720, Math.max((r - l) * 720, (b - t) * 1280) * 2.4)))
  const at = (center: number, full: number) => Math.round(Math.min(full - side, Math.max(0, center * full - side / 2)))
  return { left: at((l + r) / 2, 720), top: at((t + b) / 2, 1280), side }
}

/** noun、target 由品类表给，不写死哪一种商品 */
export const meltPrompt = (rows: number, noun = 'necklace', target = 'the pendant') => [
  `Enlarged frames of one ${noun} from ONE video, ${rows} row${rows > 1 ? 's' : ''} of ${MELT_COLS} pictures. Each row is one short moment, left to right in time order: the first and the last picture are just before and just after it.`,
  `For each row, look only at the ${noun}, above all ${target}: does the object itself break for a moment? Broken means: it dissolves into loose lines, scratches, strokes, smears or dots, or fades into the skin; its outline or a part of it melts, tears, disappears in plain view or grows out of nothing; it turns into a differently built piece, so that the last picture no longer shows the same object as the first: another number of petals, stones or pendants, or a piece that sat flat now hangs from a hook, loop or chain; or a cut stone turns into a smooth glass ball or a blurred lump without facets while everything around it stays sharp.`,
  'NOT broken: a finger, nail or hair simply covers it, also partly; it swings, turns or is pushed aside and is still the same solid object; it leaves the picture; a bright reflection; the whole picture is out of focus or blurred by movement; enamel, pearl or plain metal, which never has facets.',
  'pictures = the numbers (2 to 6) of the pictures in that row where it is broken. If you are not sure, broken is false.',
  'JSON: {"rows":[{"row":1,"seen":"what happens in this row, few words","broken":false,"pictures":[],"what":""}]}',
].join('\n')

/** 哪几行是真坏了；没按格式答完返回 null */
export function meltRows(raw: any, rows: number): number[] | null {
  const list: any[] = Array.isArray(raw?.rows) ? raw.rows : []
  const answers = Array.from({ length: rows }, (_, i) => list.find((row) => Number(row?.row) === i + 1)?.broken)
  return answers.some((broken) => typeof broken !== 'boolean') ? null : answers.flatMap((broken, i) => (broken ? [i] : []))
}
