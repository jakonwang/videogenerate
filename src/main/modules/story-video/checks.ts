import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import type { StoryCast, StoryCheck, StoryHeard, StoryShot, StoryTake } from '../../../shared/storyVideo'
import type { VisionPart } from '../mix-pool/tagger'
import { probeMedia } from '../ffmpeg/probe'
import { grab } from '../viral-shoot/engine'
import { askJson, deps, plainError, redact, viewsOf, withTemp, type StoryEyes } from './deps'
import { audioOf, cutAt, loudness, nearSilent, parseHeard, tighten, voicedSpan, type Heard } from './hear'
import { CHECKER, comparePrompt, filmPrompt, framesPrompt, kindOf, picturePrompt } from './prompts'
import { planClips, usedSpan } from './timeline'
import type { StoryBrief, StoryProduct, StoryVerdict } from './types'
import { LINE_MATCH, similarity, speechSeconds, wrongWord } from './words'

/** 0~1000 的左、上、右、下 */
export type Box = [number, number, number, number]
export function boxOf(raw: any): Box | null {
  const from = raw && typeof raw === 'object' && 'box' in raw ? raw.box : raw
  const box = (Array.isArray(from) ? from : [from?.left, from?.top, from?.right, from?.bottom]).map((n: unknown) => (n === null || n === undefined ? NaN : Number(n)))
  if (box.length !== 4 || !box.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000)) return null
  return box[2]! - box[0]! >= 5 && box[3]! - box[1]! >= 5 ? (box as Box) : null
}

/** 回答里的框：null 是画面里没有（有时写成四个 0）；undefined 是没答或写乱了，不能当没有 */
function readBox(raw: any): Box | null | undefined {
  const from = raw && typeof raw === 'object' && 'box' in raw ? raw.box : raw
  if (from === null) return null
  const sides = Array.isArray(from) ? from : [from?.left, from?.top, from?.right, from?.bottom]
  return sides.length === 4 && sides.every((n) => n === 0) ? null : boxOf(from) ?? undefined
}

const CJK = /[\u4e00-\u9fff]/
const zh = (value: unknown, fallback: string) => {
  const text = String(value ?? '').trim().slice(0, 60)
  return /[\u4e00-\u9fff]/.test(text) ? text : fallback
}
const en = (value: unknown, fallback: string) => String(value ?? '').trim().slice(0, 240) || fallback
const missed = (problem: string): StoryVerdict => ({ ok: false, unsure: true, problem })

/** 看图模型会看错：说不合格的再看一遍，两遍都说才算；没回答就换个模型再问一次。答了但看不懂是没查成；平台没回答、余额不对就抛错，由流程决定 */
export async function sure<T extends StoryVerdict>(ask: (second: boolean, eyes: StoryEyes) => Promise<T | null>, silent = '平台没回答，没检查成，请自己看一眼'): Promise<T | StoryVerdict> {
  const either = async (again = false): Promise<T | null> => {
    let failed: unknown
    for (const second of [false, true]) {
      const answer = await ask(second, again === second ? 'sharp' : 'judge').catch((error) => {
        console.warn('[story-video] 没检查成', redact(error))
        failed ??= error
        return null
      })
      if (answer) return answer
    }
    if (failed) throw failed
    return null
  }
  const first = await either()
  if (!first || first.ok) return first ?? missed(silent)
  return await either(true) ?? missed(silent)
}

/** 商品那一块裁出来放大：整张图里它很小，变了款也看不出来 */
export async function cropAt(imagePath: string, box: Box, out: string) {
  const image = sharp(await readFile(imagePath))
  const { width = 0, height = 0 } = await image.metadata()
  const [l, t, r, b] = [box[0] * width / 1000, box[1] * height / 1000, box[2] * width / 1000, box[3] * height / 1000]
  const side = Math.min(width, height, Math.max(120, Math.max(r - l, b - t) * 1.5))
  const at = (middle: number, max: number) => Math.round(Math.min(max - side, Math.max(0, middle - side / 2)))
  await image.extract({ left: at((l + r) / 2, width), top: at((t + b) / 2, height), width: Math.floor(side), height: Math.floor(side) }).resize(800, 800, { fit: 'inside', kernel: 'lanczos3' }).jpeg({ quality: 92 }).toFile(out)
  return out
}

/** 放大比款式。crops 是裁好的图 */
const compare = (product: StoryProduct, photos: string[], crops: string[], video: boolean, needClear: boolean) => sure(async (second, eyes) => {
  const raw = await askJson(CHECKER, [{ text: comparePrompt(product, crops.length, video, !needClear) }, ...[...photos, ...crops].map((imagePath) => ({ imagePath }))], needClear ? { second } : { eyes })
  // 每一块都要有回答：只答了前几块，后面变了样就漏过去了
  const seen = crops.map((_, i) => (Array.isArray(raw?.cutouts) ? raw.cutouts : []).find((one: any) => Number(one?.n) === i + 1))
  if (!seen.length || !seen.every((one) => typeof one?.same === 'boolean' && typeof one.clear === 'boolean')) return null
  if (seen.some((one) => one.clear !== false && !one.same)) return { ok: false, problem: zh(raw.zh, video ? '视频里商品变样了' : '商品和实物不一样'), fix: en(raw.fix, 'The product must have exactly the design of the product photos.') }
  if (needClear && seen.every((one) => one.clear === false)) return { ok: false, problem: '商品太小或太糊，看不清', fix: 'The product must be larger in the frame, sharp and in focus.' }
  return { ok: true }
})

const SIZED = ['earring', 'necklace', 'bracelet', 'anklet', 'ring', 'phone_strap']

/** 看一张图。bare：变身镜头的首帧，不能有商品 */
async function checkPicture(input: StoryBrief & { shot: StoryShot; path: string; bare?: boolean; cast?: StoryCast[] }, photos: string[], dir: string): Promise<StoryVerdict> {
  const { shot, product } = input
  const name = input.bare ? 'first' : 'shot'
  const [view] = await viewsOf([input.path], dir, name, 1280)
  const wants = shot.product !== 'none' && !input.bare
  const animals = input.cast?.filter((one) => one.animal && shot.cast.includes(one.id)).length ?? 0
  // 猫狗的戏里主人只露一只手，那是要的
  const owner = Boolean(input.cast?.some((one) => one.animal))
  const humans = shot.cast.length - animals
  const whole = await sure<StoryVerdict & { box?: Box | null }>(async (_, eyes) => {
    const raw = await askJson(CHECKER, [{ text: picturePrompt(product, animals) }, ...[...photos, view!].map((imagePath) => ({ imagePath }))], { eyes })
    if (![raw?.text, raw?.hands, raw?.broken, raw?.eyes].every((one) => typeof one === 'boolean') || !Number.isInteger(raw.people) || raw.people < 0 || !Number.isInteger(raw.strangers) || (animals && !Number.isInteger(raw.animals))) return null
    const box = readBox(raw.box)
    if (box === undefined || (wants && box && (!Number.isInteger(raw.copies) || (raw.mm !== null && !Number.isFinite(raw.mm))))) return null
    const bad = (problem: string, fix: string) => ({ ok: false, problem, fix })
    const people: number = raw.people
    if (raw.text) return bad('画面里有多余的字或水印', 'No text, letters, captions, logo or watermark anywhere in the picture.')
    if (raw.hands === true) return bad(zh(raw.zh, '手画坏了'), en(raw.fix, 'Every hand is normal, with five fingers, and belongs to a person.'))
    if (raw.strangers > (owner && wants ? 2 : 0)) return bad('画面里多出了别人的手', 'No arm or hand reaches in from outside; every hand belongs to a person who is visible in the picture.')
    if (raw.broken === true) return bad(zh(raw.zh, '画面不对劲'), en(raw.fix, 'One single natural photo without anything impossible.'))
    if (shot.product === 'close' && raw.eyes === true) return bad('商品近景里不该露脸', 'Frame closer on the product, no eyes and no whole face in the picture.')
    if ((shot.product === 'none' || shot.product === 'seen') && people !== humans) return bad(`应该有 ${humans} 个人，画了 ${people} 个`, humans ? `Exactly ${humans} ${humans > 1 ? 'people' : 'person'} in the picture.` : 'No person with a face in the picture.')
    if (animals && shot.product !== 'close' && raw.animals < animals) return bad('少画了一只动物', `All ${animals} animals of this shot must be in the picture.`)
    if (!wants) return { ok: true, box }
    if (!box) return bad('画面里看不到商品', 'The product must be in the picture, fully visible and sharp.')
    if (Number(raw.copies) > 1) return bad('商品画多了', 'Only one of the product in the picture.')
    // 戴在身上的小首饰按实物大小放宽：脖子约 110 毫米宽，再近就看不出戴在哪
    const nearest = shot.cast.length && product.sizeMm ? Math.min(0.15, product.sizeMm / 130) : 0.15
    // 近景里商品最长边不到画面宽度的 15%：观众看不清，拍成视频花纹也会糊（12-27 戒指只占 10%，两条都变了样）
    if (shot.product === 'close' && Math.max((box[2] - box[0]) / 1000, ((box[3] - box[1]) / 1000) * (16 / 9)) < nearest) return bad('近景里商品太小', 'Move the camera much nearer: the product must fill about a third of the picture width, with nothing else but the hand or box around it.')
    const drawn = Number(raw.mm)
    // 看图估大小不准，差得离谱才算
    if (product.sizeMm && SIZED.includes(kindOf(product)) && raw.mm !== null && drawn > 0) {
      if (drawn > product.sizeMm * 1.8 && drawn - product.sizeMm > 5) return bad(`商品画大了，实物只有 ${product.sizeMm} 毫米`, `The product is drawn far too big: make it about ${Math.round((product.sizeMm / drawn) * 100)}% of its size in the last picture, really ${product.sizeMm} mm.`)
      if (drawn < product.sizeMm * 0.45) return bad('商品画小了', `The product is drawn too small, it is really ${product.sizeMm} mm.`)
    }
    return { ok: true, box }
  })
  if (!whole.ok || !wants) return whole
  const box = (whole as { box?: Box | null }).box!
  // 从原图裁，不从缩小过的裁
  const crop = await cropAt(input.path, box, join(dir, 'crop.jpg'))
  return await compare(product, photos, [crop], false, shot.product !== 'seen')
}

export async function checkImage(input: StoryBrief & { shot: StoryShot; cast: StoryCast[]; path: string; lastPath?: string }): Promise<StoryVerdict> {
  return await withTemp(async (dir) => {
    const photos = await viewsOf(input.product.photos.slice(0, 2), dir, 'product', 800)
    const brief = { ...input, product: { ...input.product, photos } }
    if (input.shot.product !== 'morph') return await checkPicture(brief, photos, dir)
    if (!input.lastPath) return missed('没有变成商品后的那张图，请重画')
    const last = await checkPicture({ ...brief, path: input.lastPath }, photos, dir)
    // 尾帧不对两张都要重画，首帧不用再看
    return last.ok ? await checkPicture({ ...brief, bare: true }, photos, dir) : last
  }).catch((error) => { throw plainError(error, '没检查成') })
}

/** 听一条片子里说了什么。安静的不用问平台 */
export async function hear(path: string, sec: number, dir: string, always: boolean): Promise<Heard & { silent?: true }> {
  const volume = await loudness(path)
  if (!volume || (!always && nearSilent(volume))) return { lines: [], silent: true }
  const audio = await audioOf(path, dir)
  let reason = '平台没回答，没听成，请自己听一遍'
  let failed: Error | undefined
  for (let i = 0; i < 2; i += 1) {
    const lines = await deps.credentials().then((creds) => deps.transcribe(creds, audio)).then((raw) => parseHeard(raw, sec), (error) => {
      failed = plainError(error, '没听成，请自己听一遍')
      reason = failed.message
      return null
    })
    if (lines) return { lines }
    // 没配置听写的平台：再问也没有，算没查成
    if (/没有配置高瑞/.test(reason)) return { missed: reason, lines: [] }
  }
  if (failed) throw failed
  return { missed: reason, lines: [] }
}

async function checkSound(input: StoryBrief & { shot: StoryShot; path: string }, sec: number, dir: string): Promise<StoryVerdict & { heard?: StoryHeard[] }> {
  const line = input.shot.line?.mode === 'speak' ? input.shot.line : undefined
  const listen = () => hear(input.path, sec, dir, Boolean(line))
  let got = await listen()
  if (line) {
    if (got.silent) return { ok: false, problem: '人物没有开口说话', fix: 'The person must speak the line aloud, clearly.' }
    const words = (one: Heard) => one.lines.map((item) => item.text).join(' ')
    // 关键词说错的，再像也不算
    const matchOf = (one: Heard) => (one.missed ? 0 : similarity(words(one), line.text) * (wrongWord(words(one), line.text) ? 0.5 : 1))
    let match = matchOf(got)
    if (!got.missed && match < LINE_MATCH) {
      // 听写偶尔漏字：再听一遍，取像的那次
      const again = await listen()
      const other = matchOf(again)
      if (other > match) [got, match] = [again, other]
    }
    if (got.missed) return { ...missed(got.missed) }
    const heard = tighten(got.lines, await voicedSpan(input.path, sec))
    const slip = wrongWord(words(got), line.text)
    if (match >= LINE_MATCH) return { ok: true, heard }
    if (slip && similarity(words(got), line.text) >= LINE_MATCH) return { ok: false, heard, problem: `「${slip.want}」说成了「${slip.said}」，意思不对`, fix: `Say every word exactly; the word "${slip.want}" very clearly, not "${slip.said}".` }
    const said = heard.map((one) => one.text).join(' ').slice(0, 40)
    return { ok: false, heard, problem: said ? `台词没说对，听到的是「${said}」` : '人物没有开口说话', fix: 'The person must say exactly the given line, every word once, clearly, with nothing added.' }
  }
  if (got.missed) return missed(got.missed)
  // 说的可能是别的语言，中文、泰文不分词：两个词或六个字母就算说话
  const talks = (lines: StoryHeard[]) => {
    const text = lines.map((one) => one.text).join(' ')
    return (text.match(/\p{L}/gu) ?? []).length >= 6 || (text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).length >= 2
  }
  if (!talks(got.lines)) return { ok: true }
  // 风声、音乐会被当成说话：两遍都听到才算
  const again = await listen()
  if (again.missed) return missed(again.missed)
  return !talks(again.lines) ? { ok: true } : { ok: false, problem: '这个镜头不该有人说话，却说话了', fix: 'Nobody speaks, no voice and no singing at all, all mouths stay closed.' }
}

/** 视频旁边放一个小文件记着商品在画面哪里，合成字幕时好躲开；没有它就按镜头类型猜 */
const spotFile = (path: string) => `${path}.spot.json`
export const readSpots = async (path: string): Promise<Box[]> => {
  try {
    const raw = JSON.parse(await readFile(spotFile(path), 'utf8'))
    return Array.isArray(raw) ? raw.map(boxOf).filter((one): one is Box => Boolean(one)) : []
  } catch {
    return []
  }
}

const JUMP = 'One single take from one camera position: no cut, no other angle, no other background.'

async function checkFrames(input: StoryBrief & { shot: StoryShot; cast?: StoryCast[]; path: string; imagePath: string }, span: { from: number; to: number }, dir: string): Promise<StoryVerdict> {
  const { shot } = input
  // 换画面用程序量，不花钱；只看成片用得到的那一段
  const cut = shot.product === 'morph' ? null : await cutAt(input.path, span.to)
  if (cut !== null && cut > span.from) return { ok: false, problem: `第 ${cut.toFixed(1)} 秒突然换了画面`, fix: JUMP }
  const photos = await viewsOf(input.product.photos.slice(0, 2), dir, 'product', 800)
  const product = { ...input.product, photos }
  const end = span.to - 0.12
  // 变身的看款式只看最后一段，前面本来就不是商品
  const secs = shot.product === 'morph' ? [span.from + 0.1, (span.from + end) / 2, end - Math.min(0.7, (end - span.from) * 0.2), end] : [0, 1, 2, 3, 4].map((i) => span.from + 0.05 + ((end - span.from - 0.05) * i) / 4)
  const frames: string[] = []
  for (const [i, sec] of secs.entries()) frames.push(await grab(input.path, sec, join(dir, `frame-${i}.jpg`), 1080))
  const [still] = await viewsOf([input.imagePath], dir, 'still', 960)
  const small = await viewsOf(frames, dir, 'view', 960)
  const parts: VisionPart[] = [{ text: framesPrompt(product, frames.length) }, ...[...photos, still!, ...small].map((imagePath) => ({ imagePath }))]
  const whole = await sure<StoryVerdict & { boxes?: Array<Box | null> }>(async (_, eyes) => {
    const raw = await askJson(CHECKER, parts, { eyes })
    if (!raw || typeof raw.text !== 'boolean' || typeof raw.broken !== 'boolean' || typeof raw.jump !== 'boolean' || !Number.isInteger(raw.strangers) || !Array.isArray(raw.boxes)) return null
    const read = frames.map((_, i) => readBox(raw.boxes.find((one: any) => Number(one?.frame) === i + 1)))
    if (read.includes(undefined)) return null
    const boxes = read as Array<Box | null>
    if (raw.text) return { ok: false, problem: '视频里冒出了字或水印', fix: 'No subtitles, letters or watermark appear in any frame.' }
    if (raw.strangers > (input.cast?.some((one) => one.animal) && shot.product !== 'none' ? 2 : 0) && shot.product !== 'morph') return { ok: false, problem: '视频里多出了别人的手', fix: 'No arm or hand enters the frame from outside, nobody else touches anything.' }
    if (raw.jump && shot.product !== 'morph') return { ok: false, problem: '拍到一半换了画面', fix: JUMP }
    // 变身过程中间本来就会混在一起
    if (raw.broken && shot.product !== 'morph') return { ok: false, problem: zh(raw.zh, '视频画面坏了'), fix: en(raw.fix, 'Nothing melts, doubles or changes; every face and hand stays normal.') }
    const from = shot.product === 'morph' ? 2 : 0
    if (shot.product !== 'none' && !boxes.slice(from).some(Boolean)) return { ok: false, problem: shot.product === 'morph' ? '最后没有变成商品' : '视频里看不到商品', fix: 'The product stays clearly visible until the end.' }
    return { ok: true, boxes }
  })
  if (!whole.ok || shot.product === 'none') return whole
  const boxes = (whole as { boxes: Array<Box | null> }).boxes
  await writeFile(spotFile(input.path), JSON.stringify(boxes.filter(Boolean))).catch(() => undefined)
  const from = shot.product === 'morph' ? 2 : 0
  const crops: string[] = []
  for (const [i, box] of boxes.entries()) if (box && i >= from) crops.push(await cropAt(frames[i]!, box, join(dir, `crop-${i}.jpg`)))
  return await compare(product, photos, crops, true, shot.product !== 'seen')
}

export async function checkTake(input: StoryBrief & { shot: StoryShot; cast?: StoryCast[]; path: string; imagePath: string }): Promise<StoryVerdict & { heard?: StoryHeard[] }> {
  return await withTemp(async (dir) => {
    const { durationSec: sec } = await probeMedia(input.path)
    if (!(sec > 0.5)) return { ok: false, problem: '视频打不开或太短' }
    const { heard, ...sound } = await checkSound(input, sec, dir)
    const keep = heard?.length ? { heard } : {}
    // 台词不对反正要重拍，不再花钱看画面
    if (!sound.ok && !sound.unsure) return { ...sound, ...keep }
    const look = await checkFrames(input, usedSpan({ shot: input.shot, sec, heard }), dir).catch((error) => { throw Object.assign(plainError(error, '没检查成'), keep) })
    return { ...(look.ok || (look.unsure && sound.unsure) ? sound : look), ...keep }
  }).catch((error) => { throw Object.assign(plainError(error, '没检查成'), error?.heard ? { heard: error.heard } : {}) })
}

/** 整条从头到尾看一遍：每镜头抽一两张，连着字幕给没看过的人看 */
async function checkStory(input: StoryBrief & { cast: StoryCast[]; shots: Array<{ shot: StoryShot; take: StoryTake }>; path: string }): Promise<StoryCheck> {
  const missedIt: StoryCheck = { key: 'story', state: 'look', note: '没检查成，请从头看一遍' }
  return await withTemp(async (dir): Promise<StoryCheck> => {
    const { durationSec } = await probeMedia(input.path)
    // 成片里每个镜头从第几秒开始：按各自的长短比例估，误差不到半秒
    const clips = planClips(input.shots.map(({ shot, take }) => ({ shot, sec: take.sec ?? shot.seconds, heard: take.heard, voiceSec: shot.line?.mode === 'narrate' ? speechSeconds(shot.line.text, input.language, true) * 0.85 : undefined })))
    const scale = durationSec / clips.reduce((sum, clip) => sum + clip.len, 0)
    const frames: string[] = []
    for (const [i, clip] of clips.entries()) for (const share of clip.len > 3.2 ? [0.3, 0.8] : [0.55]) frames.push(await grab(input.path, Math.min(durationSec - 0.1, (clip.start + clip.len * share) * scale), join(dir, `film-${i}-${share}.jpg`), 540))
    const parts: VisionPart[] = [{ text: filmPrompt(input, input.shots.map(({ shot }) => shot), input.cast) }, ...frames.map((imagePath) => ({ imagePath }))]
    const faultsOf = async (eyes: StoryEyes) => {
      const raw = await askJson(CHECKER, parts, { eyes, timeoutMs: 110_000 })
      return Array.isArray(raw?.faults) ? (raw.faults as any[]).flatMap((one) => (CJK.test(String(one?.zh ?? '')) ? [{ shot: Number(one.shot), zh: String(one.zh).trim().slice(0, 60) }] : [])) : null
    }
    const first = await faultsOf('judge').catch(() => null) ?? await faultsOf('sharp')
    if (!first) return missedIt
    return first.length ? { key: 'story', state: 'look', note: first.slice(0, 2).map((one) => (one.shot >= 1 && one.shot <= input.shots.length ? `第 ${one.shot} 个镜头：${one.zh}` : one.zh)).join('；') } : { key: 'story', state: 'ok' }
  }).catch((error) => {
    console.warn('[story-video] 整条没看成', redact(error))
    return missedIt
  })
}

/** 每个镜头拍完都放大比过、听写过，这里只汇总还没定论的；短剧再整条看一遍 */
export async function checkFinal(input: StoryBrief & { cast: StoryCast[]; shots: Array<{ shot: StoryShot; take: StoryTake }>; path: string }): Promise<StoryCheck[]> {
  const name = (at: number[]) => `第 ${at.map((i) => i + 1).join('、')} 个镜头`
  const where = (test: (item: { shot: StoryShot; take: StoryTake }) => boolean) => input.shots.flatMap((item, i) => (test(item) ? [i] : []))
  const unchecked = where(({ shot, take }) => shot.product !== 'none' && take.status !== 'ok')
  const product: StoryCheck = !input.shots.some(({ shot }) => shot.product !== 'none') ? { key: 'product', state: 'look', note: '片子里没有商品' }
    : unchecked.length ? { key: 'product', state: 'look', note: `${name(unchecked)}没检查成，看看商品对不对` } : { key: 'product', state: 'ok' }

  const media = await probeMedia(input.path).catch(() => null)
  const speaks = ({ shot }: { shot: StoryShot }) => shot.line?.mode === 'speak'
  const unheard = where((item) => speaks(item) && !item.take.heard?.length)
  const changed = where((item) => speaks(item) && Boolean(item.take.heard?.length) && similarity(item.take.heard!.map((one) => one.text).join(' '), item.shot.line!.text) < LINE_MATCH)
  const lines: StoryCheck = !media || !(media.durationSec > 1) ? { key: 'lines', state: 'bad', note: '成片打不开，请重新合成' }
    : !media.hasAudio ? { key: 'lines', state: 'bad', note: '成片没有声音，请重新合成' }
      : changed.length ? { key: 'lines', state: 'look', note: `${name(changed)}的字幕和人物说的不一样` }
        : unheard.length ? { key: 'lines', state: 'look', note: `${name(unheard)}的台词没听成，请自己听一遍` } : { key: 'lines', state: 'ok' }
  const people: StoryCheck = input.cast.length ? { key: 'people', state: 'look', note: '软件认不准脸，请看看每个镜头是不是同一个人' } : { key: 'people', state: 'ok' }
  const story = input.kind === 'drama' && media ? [await checkStory(input)] : []
  return [...story, product, lines, people, { key: 'aiLabel', state: 'ok' }]
}
