import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { runFfmpeg } from '../ffmpeg/runner'
import { mixPoolFramesDir } from './repo'
import type { PoolSource } from '../../../shared/mixPool'
import { BUILTIN_PRODUCT_CATEGORIES, normalizeProductCategory } from '../../../shared/productCategories'
import { notJewelryTitle } from '../../../shared/productSize'
import { STRAP_NAMES, type GoodsKind } from '../../../shared/viralGoodsFacts'
import { viralPieceSpec } from '../../../shared/viralKindSpec'
import { VIRAL_KIND_RULES, shootKindOf, viralKindOf, type ViralKind } from '../../../shared/viralKinds'
import { extractJsonObjectText } from '../clone/aiResponse'
import { callVision, type VisionTarget } from './tagger'

/**
 * 「不像原款」自动比对：图生视频约五分之一会把首饰画变（花纹、钻数、扣子、形状），
 * 还有一些首饰没变但画面坏了（两只耳朵重影、猛转头露脸、手突然翻面）。
 * 拿视频里的几帧和出视频用的那张图比，明显有问题的自动停用，不进混剪。
 * 只比一次（结果存在图生视频 item.mixCheck 上）；用户手动恢复过的不再自动停用。
 */

/** 模型说「不是同一款」且把握不低于这个值才自动停用，拿不准的留给人看 */
export const AUTO_EXCLUDE_CONFIDENCE = 0.7

export type MatchVerdict = { same: boolean; confidence: number; reason: string; /** 变款时，前面多少秒还是对的 */ goodUntilSec?: number; /** 首饰没变，是画面本身坏了：重影、换到另一只耳朵、露脸、手变形 */ glitch?: true }

/** 前面至少有这么多秒是对的，就只留那几秒，不整条停用 */
export const MIN_GOOD_SEC = 2.5

export const MATCH_SYSTEM = [
  'You are a strict jewelry QA inspector for e-commerce videos.',
  'You compare the jewelry in a REFERENCE photo with frames from an AI-generated video made from that photo.',
  'Only the jewelry design matters: overall shape and outline, motif (bow, flower, heart...), number and layout of stones,',
  'plain metal vs pavé, clasp / hook / hoop style, dangling parts, metal color, relative size on the ear or hand.',
  'For the design, ignore lighting, camera angle, motion blur, background, skin, hair, hands and small reflections.',
  'Separately you also look for broken video frames.',
  'Reply with JSON only.',
].join(' ')

/** 爆款拍法里项链、戒指用自己的说法；不传就是原来那套 */
export type MatchWords = { example: string; broken: string }
const DEFAULT_WORDS: MatchWords = {
  example: 'the bow lost or gained loops, an earring became much bigger, extra parts appeared or disappeared',
  broken: '(a) two pictures blended over each other, such as a see-through second ear or a doubled earring; (b) the view swings away from the jewelry to a face or bare skin, or lands on the other ear; (c) a hand that is badly deformed, has extra, missing or detached fingers, or in the next frame has become another hand (for example the back of the hand with painted nails turns into an open palm)',
}

/* ------------------------------------------------------------------ 手机挂绳、其他商品 */

const goodsKind = (kind?: ViralKind): GoodsKind | null => (kind && !VIRAL_KIND_RULES[kind].jewelry ? (kind as GoodsKind) : null)

/** 比对时按哪个品类问。分类、名字都看不出是什么的返回 undefined，照首饰原来的问法（不能拿 shootKindOf 兜底成「其他」，那样只写了编号的耳环会被问错） */
export function matchKindOf(product?: { type?: string; name?: string } | null): ViralKind | undefined {
  if (!product) return undefined
  const jewelry = viralKindOf(product)
  if (jewelry) return jewelry
  if (shootKindOf(product) === 'phone_strap') return 'phone_strap'
  const type = normalizeProductCategory(product.type)
  if (type !== 'general' && (BUILTIN_PRODUCT_CATEGORIES as readonly string[]).includes(type)) return 'other'
  const text = `${product.type || ''} ${product.name || ''}`.normalize('NFC').toLowerCase()
  return notJewelryTitle(String(product.name || '').normalize('NFC').toLowerCase()) || /手机[壳套膜]|phone[\s_-]*case|(?<!\p{L})ốp(?!\p{L})/u.test(text) ? 'other' : undefined
}

const GOODS_WORDS: Record<GoodsKind, MatchWords> = {
  phone_strap: {
    example: 'a string, bow, flower, charm or tassel was added, vanished or turned into another thing, the metal went from gold to silver, a long section got clearly another colour',
    broken: '(a) two pictures blended over each other, such as a see-through or doubled strap; (b) the view swings away from the strap to a face or an empty place; (c) the strap runs through the phone, the case or a finger, melts into them or into itself, breaks, comes off the phone, ends in the air, or bends, stretches or grows in a way no real strap can; (d) a hand that is badly deformed or has extra, missing or detached fingers',
  },
  other: {
    example: 'its outline, colour, material, pattern, text or logo changed, a part such as a button, handle, hole or zip was added, vanished or moved',
    broken: `${viralPieceSpec('other')!.broken}; (e) the product runs through a hand or another thing, or breaks apart`,
  },
}

export function matchSystem(kind?: ViralKind) {
  const goods = goodsKind(kind)
  if (!goods) return MATCH_SYSTEM
  const strap = goods === 'phone_strap'
  const noun = strap ? 'phone strap' : 'product'
  return [
    `You are a strict ${noun} QA inspector for e-commerce videos.`,
    `You compare the ${noun} in a REFERENCE photo with frames from an AI-generated video made from that photo.`,
    strap
      ? 'Only the design of the strap matters: the number of strings, the bows, flowers, hanging charms and tassels, the biggest bead, the colour of the metal ring and the rough colour of each section.'
      : `Only the design of the product matters: ${viralPieceSpec('other')!.design}.`,
    'For the design, ignore lighting, camera angle, motion blur, background, skin, hair, hands and small reflections.',
    'Separately you also look for broken video frames.',
    'Reply with JSON only.',
  ].join(' ')
}

/** 每种商品自己的几句：先写什么、什么不算变、什么不算多出来 */
const GOODS_LINES: Record<GoodsKind, { noun: string; parts: string; last: string; soft: string[]; normal: string }> = {
  phone_strap: {
    noun: 'phone strap',
    parts: `how many strings start at the top (a loop with both ends fixed at the top is ONE string), then every ${[STRAP_NAMES.bow, STRAP_NAMES.flower, STRAP_NAMES.charm, STRAP_NAMES.tassel].join(', ')} with its number, colour and place, the ${STRAP_NAMES.big}, the colour of the ${STRAP_NAMES.ring}, and the rough colour of each section from top to bottom`,
    last: 'Look hardest at the last frames: strings often slowly merge or multiply, and flowers and charms turn into other things.',
    soft: [
      'Never count the small beads one by one. A few beads more or fewer, or in a slightly different order, is NOT a change and NOT broken.',
      'The strap swings, twists, crosses itself or shows its other side: strings that lie over each other, or a flower, bow or charm that is hidden, turned away, behind a hand or outside the frame, are NOT missing.',
      'The phone, the phone case, the metal ring and the thin cord that ties the strap to the phone, and the strings, bow tails and drops of the strap that hang down are NOT extra things. Whether the strap hangs on a phone or is held in a hand does not matter either. A second strap that image 1 does not show is a change.',
    ],
    normal: 'A strap that swings or turns, a hand that moves, enters or leaves, a closer view or a changed blurry background is normal: broken: false.',
  },
  other: {
    noun: 'product',
    parts: 'outline and proportions, colours, material, the pattern or picture with its motifs, text or logo, and every visible part',
    last: 'Look hardest at the last frames: patterns, text and small parts often slowly turn into something else.',
    soft: [
      'Many tiny alike pieces (small beads, dots, stitches, sequins) are never counted one by one: a few more or fewer is NOT a change.',
      'A part that is hidden, turned away, behind a hand or outside the frame is NOT missing. Soft material that folds or swings and a product that is opened, worn or used in a normal way are NOT a change.',
      'The hand, a phone the product is used with and everything image 1 already shows are NOT extra things. A second product that image 1 does not show is a change.',
    ],
    normal: 'A product that is turned a little, a hand that moves, enters or leaves, a closer view or a changed blurry background is normal: broken: false.',
  },
}

function goodsInstruction(frameCount: number, refCount: number, kind: GoodsKind, words: MatchWords = GOODS_WORDS[kind]) {
  const { noun, parts, last, soft, normal } = GOODS_LINES[kind]
  return [
    refCount > 1
      ? `Image 1 is the still the video was made from, image 2 is the REAL product photo. The next ${frameCount} images are frames 1..${frameCount} from the video, in time order.`
      : `Image 1 is the REFERENCE photo. The next ${frameCount} images are frames 1..${frameCount} from the video, in time order.`,
    `Work in this order: in "reference_parts" describe the reference ${noun}: ${parts}. Then in "frames" write, for every frame, what of this you see in THAT frame. Only then decide.`,
    last,
    `Is the ${noun} in EVERY video frame the same product design as the reference?`,
    `Answer "same": false if in any frame the design clearly changed in plain view (e.g. ${words.example}).`,
    `Video is soft: fine texture that only looks blurred or glittery is NOT a change. Report a change only on a part you can clearly see, and name that part.`,
    `If the ${noun} is too small or blurry to judge, answer same: true with low confidence.`,
    `Then judge the video itself. "broken": true only when at least one frame clearly shows one of these: ${words.broken}.`,
    normal,
    'These rules stand above everything said before:',
    ...soft.map((line) => `- ${line}`),
    'first_bad_frame: the number of the first video frame whose design is wrong or which is broken, or 0 if none.',
    'JSON: {"reference_parts": "", "frames": ["1: ..."], "same": boolean, "broken": boolean, "first_bad_frame": 0, "confidence": number 0-1, "reason": "one short sentence in Simplified Chinese naming what changed or is broken, or 一致"}',
  ].join('\n')
}

/** `kind` 是手机挂绳、其他商品时换成合适的问法；首饰和不传的一个字不变 */
export function matchInstruction(frameCount: number, refCount: number, words?: MatchWords, kind?: ViralKind) {
  const goods = goodsKind(kind)
  return goods ? goodsInstruction(frameCount, refCount, goods, words) : jewelryInstruction(frameCount, refCount, words)
}

function jewelryInstruction(frameCount: number, refCount: number, words: MatchWords = DEFAULT_WORDS) {
  return [
    refCount > 1
      ? `Image 1 is the still the video was made from, image 2 is the REAL product photo. The next ${frameCount} images are frames 1..${frameCount} from the video, in time order.`
      : `Image 1 is the REFERENCE photo. The next ${frameCount} images are frames 1..${frameCount} from the video, in time order.`,
    'Work in this order: in "reference_parts" describe the reference jewelry section by section (motif outline, number of loops / petals, which parts are plain metal, openwork, textured or set with stones, the hoop or band above and below the motif). Then in "frames" write, for every frame, what those sections look like in THAT frame. Only then decide.',
    'Look hardest at the last frames: motifs often slowly turn into a flower full of stones.',
    'Is the jewelry in EVERY video frame the same product design as the reference?',
    `Answer "same": false if in any frame the design clearly changed (e.g. plain metal became full of stones, a twisted clasp became a different clasp, ${words.example}).`,
    'Video is soft: fine texture (rope, milgrain, tiny openwork) that only looks blurred or glittery is NOT a change. Report a stone or shape change only on a part you can clearly see, and name that part.',
    'If the jewelry is too small or blurry to judge, answer same: true with low confidence.',
    `Then judge the video itself. "broken": true only when at least one frame clearly shows one of these: ${words.broken}.`,
    'A hand that moves, enters or leaves, a head that turns a little, a closer view or a changed blurry background is normal: broken: false.',
    'first_bad_frame: the number of the first video frame whose design is wrong or which is broken, or 0 if none.',
    'JSON: {"reference_parts": "", "frames": ["1: ..."], "same": boolean, "broken": boolean, "first_bad_frame": 0, "confidence": number 0-1, "reason": "one short sentence in Simplified Chinese naming what changed or is broken, or 一致"}',
  ].join('\n')
}

/** 整条视频均匀取几帧来比，能看出从哪一秒开始变 */
const CHECK_FRAMES = 7

/** 送看的图多宽、看几帧；不传就是原来的 1080、7 帧 */
export type CheckSize = { width?: number; frames?: number }

/** 比对只用到这几项：素材池里的视频、刚做完的图生视频都能传 */
export type CheckSource = Pick<PoolSource, 'id' | 'productId' | 'filePath' | 'durationSec' | 'refImagePath'>

async function grabCheckFrames(source: CheckSource, workDir: string, zoomed: boolean, { width = 1080, frames = CHECK_FRAMES }: CheckSize) {
  const duration = Number(source.durationSec || 0)
  if (!(duration > 0.5)) return []
  await mkdir(workDir, { recursive: true })
  const last = duration - 0.12
  // 有一张抽不出来也要等其余的都结束：还在抽的会占着视频文件，用户这时重做就删不掉旧视频
  const results = await Promise.allSettled(
    Array.from({ length: frames }, async (_, i) => {
      const sec = Math.round((0.1 + ((last - 0.1) * i) / (frames - 1)) * 100) / 100
      const path = join(workDir, `check_${i + 1}.jpg`)
      await runFfmpeg({ args: ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(sec), '-i', source.filePath, '-frames:v', '1', '-q:v', '3', '-vf', zoomed ? 'crop=iw*0.7:ih*0.6:iw*0.15:ih*0.24,scale=900:-2' : `scale=${width}:-2`, path] })
      return { path, sec }
    }),
  )
  const failed = results.find((result) => result.status === 'rejected')
  if (failed) throw (failed as PromiseRejectedResult).reason
  return results.map((result) => (result as PromiseFulfilledResult<{ path: string; sec: number }>).value)
}

async function shrinkRef(path: string, outputPath: string, width = 1080) {
  try {
    await sharp(path).rotate().flatten({ background: '#ffffff' }).resize(width, Math.round((width * 16) / 9), { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toFile(outputPath)
    return outputPath
  } catch {
    return path
  }
}

export function parseVerdict(content: string, frameSecs: number[] = []): MatchVerdict | null {
  try {
    const raw = JSON.parse(extractJsonObjectText(content))
    if (typeof raw?.same !== 'boolean') return null
    const confidence = Math.max(0, Math.min(1, Number(raw.confidence)))
    const bad = Math.round(Number(raw.first_bad_frame))
    const glitch = raw.same && raw.broken === true
    const same = raw.same && !glitch
    // 从第几帧开始不对：前一帧还是对的，就留到前一帧为止
    const goodUntilSec = !same && bad >= 1 && bad <= frameSecs.length ? (bad === 1 ? 0 : frameSecs[bad - 2]!) : undefined
    return { ...(goodUntilSec !== undefined ? { goodUntilSec } : {}), same, ...(glitch ? { glitch: true as const } : {}), confidence: Number.isFinite(confidence) ? confidence : 0.5, reason: String(raw.reason ?? '').trim().slice(0, 80) }
  } catch {
    return null
  }
}

/** 它说「画面全黑、图片损坏、看不到图」：多半是没收到图。只认说整张图的，「黑色的星星」不算 */
const BLIND = /\b(images?|photos?|pictures?|frames?|screen|cut-?out)( \d+)?\s+(is|are|was|appears?|looks?|seems?)\s+(to be\s+)?((completely|entirely|totally|all|fully|just|solid|almost)\s+)*(black|blank|corrupt\w*|damaged)\b|\b(completely|entirely|totally|fully|all|solid|pure)[- ](black|blank)\s+(image|photo|picture|frame|screen)|\bno (image|photo|picture) (was|is|has been)\b|\b(cannot|can't|could not|unable to) (view|open|load|access) (the |any |this )?(image|photo|picture|frame|video)|(画面|图片|视频|图像|整张)[^，。；]{0,4}(全黑|漆黑|黑屏|空白|损坏)|(看不到|没有收到|无法查看|无法打开|无法加载)[^，。；]{0,3}(图|画面)/i
export const saysBlind = (reason: unknown) => BLIND.test(String(reason ?? ''))
/** 本机确认：一点清楚的边都没有才算空图（全黑、一片头发、一片墙）。12-24 量过 14 个商品：空的 3，最不清楚的也有 26。读不出来当空图 */
export async function isBlankImage(image: string | Buffer, /** 有边的地方至少占这么多：整张图里首饰很小，框出来的那一块里首饰占大半 */ part = 0.003) {
  // 先读进来再看：直接给路径，Windows 上会一直占着那个文件
  const small = await Promise.resolve(typeof image === 'string' ? readFile(image) : image).then((data) => sharp(data).resize(200, 200, { fit: 'inside' }).greyscale().raw().toBuffer({ resolveWithObject: true })).catch(() => null)
  if (!small) return true
  const { data, info: { width: w, height: h, channels: c } } = small
  const steps: number[] = []
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const i = (y * w + x) * c
    steps.push(Math.max(Math.abs(data[i + c]! - data[i - c]!), Math.abs(data[i + w * c]! - data[i - w * c]!)))
  }
  steps.sort((x, y) => y - x)
  return (steps[Math.floor(steps.length * part)] ?? 0) < 10
}

export function shouldAutoExclude(v: MatchVerdict | null | undefined) {
  return Boolean(v && !v.same && v.confidence >= AUTO_EXCLUDE_CONFIDENCE && (v.goodUntilSec ?? 0) < MIN_GOOD_SEC)
}

/** 看图模型同一条视频两次答案可能相反：两次都说变了才算变，免得误停用好视频 */
export function confirmVerdict(first: MatchVerdict, second: MatchVerdict | null): MatchVerdict | null {
  if (!second || second.same) return second
  const good = [first.goodUntilSec, second.goodUntilSec]
  const { goodUntilSec: _drop, ...rest } = second
  return {
    ...rest,
    confidence: Math.min(first.confidence, second.confidence),
    ...(good.every((sec) => sec !== undefined) ? { goodUntilSec: Math.min(...(good as number[])) } : {}),
  }
}

/**
 * `zoomed`：首帧拉近过，首饰一定在画面中间偏下，只看那一块更清楚。
 * 和出视频用的那张图、真实照片（有的话）一起比；整条均匀看几帧。
 * `kind`：商品品类，不知道就不传（按首饰问）。挂绳和其他商品又长又大，拉近过也看整张，免得裁掉一截当成少了。
 */
export async function compareWithReference(target: VisionTarget, source: CheckSource, realPhoto?: string, zoomed = false, words?: MatchWords, size: CheckSize = {}, kind?: ViralKind, /** 说看不到图时换它再看 */ backup?: VisionTarget): Promise<MatchVerdict | null> {
  const ref = source.refImagePath
  if (!ref || !existsSync(ref)) return null
  const frames = (await grabCheckFrames(source, mixPoolFramesDir(source.productId, `${source.id}-check`), zoomed && !goodsKind(kind), size)).filter((f) => existsSync(f.path))
  if (!frames.length) return null
  const workDir = mixPoolFramesDir(source.productId, `${source.id}-check`)
  // 原图常有好几兆，直接传容易超时：先缩到和视频帧差不多大
  // 商品图裁空了就不带：它会照着空图说「画面全黑」（A-277）
  const refs = await Promise.all([ref, ...(realPhoto && existsSync(realPhoto) && ((await isBlankImage(ref)) || !(await isBlankImage(realPhoto))) ? [realPhoto] : [])].map((path, i) => shrinkRef(path, join(workDir, `ref_${i + 1}.jpg`), size.width)))
  const parts = [
    { text: matchInstruction(frames.length, refs.length, words, kind) },
    { text: 'REFERENCE:' },
    ...refs.map((imagePath) => ({ imagePath })),
    ...frames.flatMap((f, i) => [{ text: `VIDEO FRAME ${i + 1}:` }, { imagePath: f.path }]),
  ]
  const secs = frames.map((f) => f.sec)
  const askOne = async (model: VisionTarget) => parseVerdict(await callVision(model, matchSystem(kind), parts, 150_000), secs)
  // 说画面全黑、损坏，本机看却都有画面：是它没看成，换一家再问；还这么说就当没人答，绝不当成变款
  const ask = async () => {
    const said = await askOne(target)
    if (!said || said.same || !saysBlind(said.reason) || (await Promise.all([...refs, ...frames.map((f) => f.path)].map((path) => isBlankImage(path)))).includes(true)) return said
    const again = await askOne(backup ?? target)
    return again && !again.same && saysBlind(again.reason) ? null : again
  }
  const first = await ask()
  return first && !first.same ? confirmVerdict(first, await ask()) : first
}
