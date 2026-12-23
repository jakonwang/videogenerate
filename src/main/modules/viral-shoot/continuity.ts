import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import PQueue from 'p-queue'
import sharp from 'sharp'
import { parseLooseJson } from '../../../shared/looseJson'
import { fitKindWords } from '../../../shared/viralKindSpec'
import type { ViralKind } from '../../../shared/viralKinds'
import { probeMedia } from '../ffmpeg/probe'
import { runFfmpeg } from './media'
import { callVision, type VisionPart, type VisionTarget } from '../mix-pool/tagger'
import { addTo } from './ownQueue'
import { skinWeight } from './skinTone'

/**
 * 成片前后对比：背景中途变没变、除商品外戴的项链中途变没变。
 * 整串帧一起问看不出来，两张并排只问一件事才看得出（12-23 真片子实测）。
 * 换脸不在这里管：同样并排问，看图模型分不出 AI 画的两张脸是不是一个人，问了也是白花钱，要人看。
 */

/** person：这个镜头里看得见人（脸、脖子），只拍手的写 false，省掉项链那几问；不写按看得见算 */
export type ContinuitySpan = { id: string; from: number; to: number; person?: boolean }
export type ContinuityVerdict = { ok: true } | { ok: false; reason: string; kind: 'place' | 'worn'; atSec: number; /** 有毛病的镜头，可能不止一个 */ shotIds: string[]; /** 其中和别的镜头对不上的：毛病在它的首帧图上，照同一张图再出视频还是这样 */ frameIds?: string[] }
export type AskVision = (target: VisionTarget, system: string, parts: VisionPart[], timeoutMs?: number) => Promise<string>
export type ContinuityInput = {
  videoPath: string
  spans: ContinuitySpan[]
  target: VisionTarget
  /** 说背景变了时请它再看一次；不给就还是 target */
  judge?: VisionTarget
  workDir: string
  kind?: ViralKind
  /** 拍法卡就是要换地方的片子：镜头之间不比背景，只比同一个镜头里面 */
  placesChange?: boolean
  /** 测试时换成假的 */
  ask?: AskVision
}

const SYSTEM = 'You check continuity of AI-generated video frames. Reply with JSON only.'
const ASK_MS = 90_000
const SMALL = { w: 27, h: 48, fps: 5 }
/** 边上颜色差得比这还少，背景肯定没变，不用花钱问 */
const PLACE_MIN_DIFF = 40
const MAX_PLACE_PAIRS = 4
const NECK_FRAMES = 6
const askQueue = new PQueue({ concurrency: 4 })

export const PLACE_PROMPT = `One picture, two moments of the same short jewelry video side by side: LEFT is earlier, RIGHT is later. Captions are ours, ignore them.
Look only at what is behind the person or hand. Describe it on each side first (wall colour, dark or light, curtain, furniture), then decide: could both be the same place at the same moment, just from another angle, closer, or more or less in focus? "different" only if the background has turned into something else, for example a black background became a beige wall. Too little background on one side: "unclear".
JSON: {"left":"","right":"","answer":"same|different|unclear"}`

/** 说背景变了，再请看得准的那个对着同一对看一次：盒子、花只是拍近了被挤出画面、虚了，不是换了地方（D-12） */
export const PLACE_AGAIN = `${PLACE_PROMPT}
An earlier look said "different"; it is sometimes wrong. A box, flowers or furniture that is on one side only, because the shot is closer, the hand moved or the edge of the picture cut it off, is no change; nor is more or less blur. Name what is behind at the same place on both sides. "different" only when a part of the background that both sides show has another colour or is another thing.`

export const NECK_PROMPT = `LEFT and RIGHT are two moments of one jewelry video; captions are ours. Look only at the necklace on the neck and chest, not the earrings. For each side: neck = do you clearly see the front of the bare neck down to the collarbones, or is it cut off, or covered by clothes, hair or a hand? necklace = does she wear one: "no" only when neck is true and there is none. in_view = is the front of the necklace in view (not cut off or behind a hand), and how many separate pendants or stones hang on or sit along the chain? Count twice.
JSON: {"left":{"neck":boolean,"necklace":"yes|no|unclear","in_view":boolean,"count":0},"right":{"neck":boolean,"necklace":"yes|no|unclear","in_view":boolean,"count":0}}`

/** 脖子看得清、确实没戴项链；戴着但一颗坠子都没有 */
const NO_NECKLACE = -1
const PLAIN_CHAIN = -2
/** 有和没有算不一样；都戴着就比坠子数，光链子和有坠子的不比（坠子可能刚好没看清） */
const neckDiffers = (a: number, b: number) => (a === NO_NECKLACE) !== (b === NO_NECKLACE) || (a > 0 && b > 0 && a !== b)

type Pair = { a: number; b: number; diff: number; shotId: string; /** 前后两个镜头之间比的 */ cross?: true }

/** 相邻两段是同一条视频接着放的，合成一段看 */
function mergeSpans(spans: ContinuitySpan[]) {
  const out: ContinuitySpan[] = []
  for (const span of spans) {
    const last = out.at(-1)
    if (last && last.id === span.id && span.from - last.to < 0.05) last.to = span.to
    else out.push({ ...span })
  }
  return out
}

/** 一次抽完整条的小图，只看画面左右两边靠上的格子；像皮肤的格子记下来 */
export async function edgeColors(videoPath: string, workDir: string) {
  const { w, h, fps } = SMALL
  const raw = join(workDir, 'edges.rgb')
  await runFfmpeg({ args: ['-y', '-threads', '2', '-hide_banner', '-loglevel', 'error', '-i', videoPath, '-an', '-vf', `fps=${fps},scale=${w}:${h}:flags=area,format=rgb24`, '-f', 'rawvideo', raw] })
  const data = await readFile(raw)
  const size = w * h * 3
  if (data.length < size) throw new Error('视频抽不出画面')
  return Array.from({ length: Math.floor(data.length / size) }, (_, frame) => {
    const cells: Array<{ rgb: [number, number, number]; skin: boolean }> = []
    for (let top = 0; top < 30; top += 6) for (const left of [0, w - 5]) {
      const sum: [number, number, number] = [0, 0, 0]
      let skin = 0
      for (let y = top; y < top + 6; y += 1) for (let x = left; x < left + 5; x += 1) {
        const at = frame * size + (y * w + x) * 3
        const rgb = [data[at]!, data[at + 1]!, data[at + 2]!] as const
        rgb.forEach((value, i) => (sum[i]! += value / 30))
        if (skinWeight(...rgb) > 0.5) skin += 1
      }
      cells.push({ rgb: sum, skin: skin > 8 })
    }
    return { sec: frame / fps, cells }
  })
}
type Edge = Awaited<ReturnType<typeof edgeColors>>[number]

/** 第二大的格子差：只有一格变多半是头发、手动了一下 */
const edgeDiff = (a: Edge, b: Edge, skipSkin: boolean) =>
  a.cells.flatMap((cell, i) => { const other = b.cells[i]!; return skipSkin && (cell.skin || other.skin) ? [] : [Math.hypot(...cell.rgb.map((value, k) => value - other.rgb[k]!))] }).sort((x, y) => y - x)[1] ?? 0

/** 挑最值得问的几对：每个镜头里差得最多的一对，再加镜头之间差得最多的 */
export function placePairs(edges: Edge[], spans: ContinuitySpan[], placesChange = false): Pair[] {
  const shots = mergeSpans(spans).map((span) => ({ span, frames: edges.filter(({ sec }) => sec >= span.from + 0.15 && sec <= span.to - 0.15) }))
  const widest = (left: Edge[], right: Edge[], shotId: string, skipSkin = true): Pair[] => {
    const all = left.flatMap((a) => right.flatMap((b) => (b.sec > a.sec ? [{ a: a.sec, b: b.sec, diff: edgeDiff(a, b, skipSkin), shotId }] : [])))
    const most = all.reduce((max, { diff }) => Math.max(max, diff), 0)
    // 差得差不多就挑隔得最远的：手晃过去马上会回来，背景变了就一直是变的
    if (most >= PLACE_MIN_DIFF) return [all.filter(({ diff }) => diff >= Math.max(PLACE_MIN_DIFF, most * 0.8)).reduce((far, pair) => (pair.b - pair.a > far.b - far.a ? pair : far))]
    // 米色墙和皮肤一个颜色：不算皮肤格子看不出变化时，把它们算上再挑一次（A-264）
    return skipSkin ? widest(left, right, shotId, false) : []
  }
  const inside = shots.flatMap(({ span, frames }) => widest(frames, frames, span.id)).sort((x, y) => y.diff - x.diff)
  const across = placesChange ? [] : shots.slice(1).flatMap(({ span, frames }, i) => widest(shots[i]!.frames, frames, span.id)).sort((x, y) => y.diff - x.diff)
  // 镜头里面变背景最扎眼，先占名额；镜头之间最多问一对
  const cross = across.slice(0, 1).map((pair) => ({ ...pair, cross: true as const }))
  return [...inside.slice(0, MAX_PLACE_PAIRS - cross.length), ...cross]
}

/** 看得见人的那几段里均匀取几个时间点 */
export function neckSecs(spans: ContinuitySpan[], count = NECK_FRAMES) {
  const parts = mergeSpans(spans).filter((span) => span.person !== false).map((span) => ({ from: span.from + 0.15, to: span.to - 0.15 })).filter((part) => part.to > part.from)
  const total = parts.reduce((sum, part) => sum + part.to - part.from, 0)
  if (!total) return []
  return Array.from({ length: count }, (_, i) => {
    let left = (total * i) / (count - 1)
    for (const part of parts) {
      if (left <= part.to - part.from) return part.from + left
      left -= part.to - part.from
    }
    return parts.at(-1)!.to
  })
}

/* ------------------------------------------------------------------ 前后镜头是不是同一件 */

/** 每个镜头里商品看得最清楚的一张放大图；first 是它的首帧图上同一块 */
export type PieceView = { id: string; crop: string; size: number; first?: string }

/** noun、target 由品类表给，不写死哪一种商品 */
export const piecePrompt = (noun: string, target: string) => `One picture with three panels: REAL = photo of the real ${noun}; A and B = close-ups from two shots of one video that must show this same product. Captions are ours, ignore them.
Look only at the ${noun}, above all ${target}. For A and for B first write what you really see: which parts, how many of each (count petals, points, stones, pendants and links one by one), how they are arranged and connected, plain metal or stones, and how thick each band, ring or bar is compared with its own size. Then decide: could A and B be the same physical object seen from two angles?
"different" only for something a buyer notices and an angle cannot explain: another number of parts, a part missing or added in plain view, another shape or arrangement, attached another way (a stud on the skin against a drop on a hook, loop or chain), a wide flat band against a thin wire, stones against plain metal. The panels are cropped by us, each at another distance: a part that would lie beyond the edge of a panel is not missing. A part that is turned away, cut off, covered, blurred or too small to see, another light, reflection or colour tone, or another distance is not a difference: "same", or "unclear" when you cannot judge.
odd = the panel that does not match REAL: "A", "B" or "both"; "none" when same or unclear. what = the difference, Simplified Chinese, at most 20 characters.
JSON: {"a_seen":"","b_seen":"","answer":"same|different|unclear","odd":"A|B|both|none","what":""}`

/**
 * 每个镜头单独看都像，前后放一起才看出不是同一件：第一镜圈粗、后面细（A-285），一处两颗星、一处三颗（A-280）。
 * 拿看得最清楚的那个镜头，和其余的一对一对比，旁边放着真商品。说不一样的左右换个位置再问一遍，两遍都这么说才算。
 * 返回 null = 有的没人答，不能当合格
 */
export async function checkSamePiece(input: { views: PieceView[]; productPath: string; noun: string; target: string; label: string; ask: (prompt: string, imagePath: string) => Promise<string>; workDir: string }): Promise<{ problems: Array<{ shotId: string; text: string; frame: boolean }> } | null> {
  if (input.views.length < 2) return { problems: [] }
  const workDir = join(input.workDir, 'piece')
  await mkdir(workDir, { recursive: true })
  const SIDE = 480
  let no = 0
  const sheet = async (paths: string[]) => {
    const out = join(workDir, `${(no += 1)}.jpg`)
    const cells = await Promise.all(paths.map(async (path, i) => ({ input: await sharp(await readFile(path)).rotate().flatten({ background: '#ffffff' }).resize(SIDE, SIDE, { fit: 'contain', background: '#ffffff', kernel: 'lanczos3' }).toBuffer(), left: i * (SIDE + 20), top: 40 })))
    const label = Buffer.from(`<svg width="${SIDE * 3 + 40}" height="40">${['REAL', 'A', 'B'].map((word, i) => `<text x="${i * (SIDE + 20) + 8}" y="30" font-size="28" font-family="Arial" fill="#000">${word}</text>`).join('')}</svg>`)
    await sharp({ create: { width: SIDE * 3 + 40, height: SIDE + 40, channels: 3, background: '#ffffff' } }).composite([...cells, { input: label, left: 0, top: 0 }]).jpeg({ quality: 92 }).toFile(out)
    return out
  }
  type Answer = { different: boolean; odd: string; what: string }
  const compare = async (a: string, b: string): Promise<Answer | null> => {
    const image = await sheet([input.productPath, a, b])
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const reply = json(await addTo(askQueue, () => input.ask(piecePrompt(input.noun, input.target), image)).catch(() => '') as string)
      if (!['same', 'different', 'unclear'].includes(reply?.answer)) continue
      return { different: reply.answer === 'different', odd: String(reply.odd ?? '').toUpperCase(), what: String(reply.what ?? '').trim().slice(0, 24) }
    }
    return null
  }
  try {
    const best = input.views.reduce((most, view) => (view.size > most.size ? view : most))
    const answers = await Promise.all(input.views.filter((view) => view !== best).map(async (view) => {
      const one = await compare(best.crop, view.crop)
      if (!one?.different) return one && []
      const two = await compare(view.crop, best.crop)
      if (!two?.different) return two && []
      // 第二遍左右是反的
      const says = (odd: string, mine: string) => odd === mine || odd === 'BOTH'
      const [bestOdd, viewOdd] = [says(one.odd, 'A') && says(two.odd, 'B'), says(one.odd, 'B') && says(two.odd, 'A')]
      // 说不清是哪个错，就怪看得没那么清楚的那个
      return [...(bestOdd ? [best] : []), ...(viewOdd || !bestOdd ? [view] : [])].map((wrong) => ({ wrong, other: wrong === best ? view : best, what: one.what || two.what }))
    }))
    const found = new Map(answers.flatMap((item) => item ?? []).map((item) => [item.wrong.id, item]))
    // 首帧图上就不对：照同一张图再出视频还是这样，要先重画图
    const problems = await Promise.all([...found.values()].map(async ({ wrong, other, what }) => {
      const first = wrong.first && !found.has(other.id) ? await compare(wrong.first, other.crop) : null
      return { shotId: wrong.id, text: `${input.label}和别的镜头不是同一件${what ? `：${what}` : ''}`, frame: Boolean(first?.different && first.odd === 'A') }
    }))
    return problems.length ? { problems } : answers.includes(null) ? null : { problems }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

const json = (raw: string): any => { try { return parseLooseJson(raw) } catch { return null } }

/** 返回 null = 没看成（抽帧失败、看图平台没回答），不能当合格也不能当不合格 */
export async function checkContinuity(input: ContinuityInput): Promise<ContinuityVerdict | null> {
  const workDir = join(input.workDir, 'continuity')
  const ask = input.ask ?? callVision
  let spans = input.spans
  let no = 0
  const sideBySide = async (a: number, b: number, neck: boolean) => {
    const id = (no += 1)
    const sides = await Promise.all([a, b].map(async (sec, i) => {
      const path = join(workDir, `${id}_${i}.jpg`)
      await runFfmpeg({ args: ['-y', '-threads', '2', '-hide_banner', '-loglevel', 'error', '-ss', sec.toFixed(2), '-i', input.videoPath, '-frames:v', '1', '-q:v', '3', '-vf', `scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280${neck ? ',crop=720:720:0:560' : ''}`, path] })
      return path
    }))
    const path = join(workDir, `${id}.jpg`)
    await sharp({ create: { width: 1460, height: neck ? 720 : 1280, channels: 3, background: '#ffffff' } }).composite([{ input: sides[0]!, left: 0, top: 0 }, { input: sides[1]!, left: 740, top: 0 }]).jpeg({ quality: 90 }).toFile(path)
    return path
  }
  const question = async <T>(prompt: string, imagePath: string, read: (reply: any) => T | null, target = input.target): Promise<T | null> => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const reply = json(await addTo(askQueue, () => ask(target, SYSTEM, [{ text: prompt }, { imagePath }], ASK_MS)).catch(() => '') as string)
      const value = reply && read(reply)
      if (value) return value
    }
    return null
  }
  const readPlace = (reply: any) => (['same', 'different', 'unclear'].includes(reply.answer) ? { answer: reply.answer as string } : null)
  const readNeck = (reply: any) => {
    // 几颗坠子；0 = 没看清或只有链子；NO_NECKLACE = 脖子看得清、确实没戴
    const side = (value: any) => {
      if (typeof value?.in_view !== 'boolean' || !Number.isInteger(Number(value.count))) return null
      if (value.neck === true && value.necklace === 'no') return NO_NECKLACE
      return value.in_view ? Number(value.count) || (value.necklace === 'yes' ? PLAIN_CHAIN : 0) : 0
    }
    const [left, right] = [side(reply.left), side(reply.right)]
    return left === null || right === null ? null : { left, right }
  }
  const shotIdsOf = (pairs: Pair[]) => [...new Set(pairs.flatMap(({ shotId }) => shotId))]

  /** 说变了就用同一对再问一遍，两遍都这么说才算 */
  const place = async (): Promise<ContinuityVerdict | null> => {
    const pairs = placePairs(await edgeColors(input.videoPath, workDir), spans, input.placesChange)
    const answers = await Promise.all(pairs.map(async (pair) => {
      const image = await sideBySide(pair.a, pair.b, false)
      const first = await question(fitKindWords(input.kind, PLACE_PROMPT), image, readPlace)
      if (first?.answer !== 'different') return first && 'fine'
      const again = await question(fitKindWords(input.kind, PLACE_AGAIN), image, readPlace, input.judge)
      return again && (again.answer === 'different' ? 'changed' : 'fine')
    }))
    const bad = pairs.filter((_, i) => answers[i] === 'changed')
    if (bad.length) return { ok: false, kind: 'place', reason: '背景中途变了样', atSec: Math.min(...bad.map((pair) => pair.b)), shotIds: shotIdsOf(bad), frameIds: shotIdsOf(bad.filter((pair) => pair.cross)) }
    return answers.includes(null) ? null : { ok: true }
  }

  /** 项链上几颗坠子，前后要一样。只管耳环片；卖别的品类时另有款式检查 */
  const worn = async (): Promise<ContinuityVerdict | null> => {
    const secs = input.kind && input.kind !== 'earring' ? [] : neckSecs(spans)
    const half = secs.length / 2
    const pairs = secs.slice(0, half).map((sec, i) => [sec, secs[i + half]!] as const)
    const counts = await Promise.all(pairs.map(async ([a, b]) => question(NECK_PROMPT, await sideBySide(a, b, true), readNeck)))
    const seen = counts.flatMap((count, i) => (count ? [{ sec: pairs[i]![0], n: count.left }, { sec: pairs[i]![1], n: count.right }] : [])).filter(({ n }) => n !== 0).sort((x, y) => x.sec - y.sec)
    const odd = seen.find(({ sec, n }) => seen.some((item) => item.sec < sec && neckDiffers(item.n, n)))
    if (odd) {
      const before = seen.filter(({ sec, n }) => sec < odd.sec && neckDiffers(n, odd.n)).at(-1)!
      const again = await question(NECK_PROMPT, await sideBySide(before.sec, odd.sec, true), readNeck)
      if (!again) return null
      const spanAt = (sec: number) => spans.filter((span) => sec >= span.from && sec < span.to).map((span) => span.id)
      const across = spanAt(before.sec).join() !== spanAt(odd.sec).join()
      const blame = (sec: number) => ({ shotIds: spanAt(sec), frameIds: across ? spanAt(sec) : [] })
      if (before.n === NO_NECKLACE || odd.n === NO_NECKLACE) {
        // 卖耳环本来就不该戴项链：有毛病的是戴着的那个镜头
        const same = again.left !== 0 && again.right !== 0 && (again.left === NO_NECKLACE) === (before.n === NO_NECKLACE) && (again.right === NO_NECKLACE) === (odd.n === NO_NECKLACE)
        return same ? { ok: false, kind: 'worn', reason: before.n === NO_NECKLACE ? '脖子上本来没戴项链，后来多出一条' : '脖子上的项链后来不见了', atSec: odd.sec, ...blame(before.n === NO_NECKLACE ? odd.sec : before.sec) } : counts.includes(null) ? null : { ok: true }
      }
      if (again.left === before.n && again.right === odd.n) return { ok: false, kind: 'worn', reason: `项链的坠子从 ${before.n} 颗变成 ${odd.n} 颗`, atSec: odd.sec, ...blame(odd.sec) }
    }
    return counts.includes(null) ? null : { ok: true }
  }

  try {
    await mkdir(workDir, { recursive: true })
    // 镜头是按计划算的，成片常短一点点（A-280：20.00 和 19.87 秒）：片尾那一刻抽不出图，每次都没看成
    const end = (await probeMedia(input.videoPath)).durationSec - 0.1
    spans = input.spans.map((span) => ({ ...span, to: Math.min(span.to, end) })).filter((span) => span.to > span.from)
    const found = await Promise.all([place(), worn()].map((check) => check.catch(() => null)))
    return found.find((item) => item && !item.ok) ?? (found.includes(null) ? null : { ok: true })
  } catch {
    return null
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
