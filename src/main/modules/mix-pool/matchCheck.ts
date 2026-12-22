import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { runFfmpeg } from '../ffmpeg/runner'
import { mixPoolFramesDir } from './repo'
import type { PoolSource } from '../../../shared/mixPool'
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

const SYSTEM = [
  'You are a strict jewelry QA inspector for e-commerce videos.',
  'You compare the jewelry in a REFERENCE photo with frames from an AI-generated video made from that photo.',
  'Only the jewelry design matters: overall shape and outline, motif (bow, flower, heart...), number and layout of stones,',
  'plain metal vs pavé, clasp / hook / hoop style, dangling parts, metal color, relative size on the ear or hand.',
  'For the design, ignore lighting, camera angle, motion blur, background, skin, hair, hands and small reflections.',
  'Separately you also look for broken video frames.',
  'Reply with JSON only.',
].join(' ')

function instruction(frameCount: number, refCount: number) {
  return [
    refCount > 1
      ? `Image 1 is the still the video was made from, image 2 is the REAL product photo. The next ${frameCount} images are frames 1..${frameCount} from the video, in time order.`
      : `Image 1 is the REFERENCE photo. The next ${frameCount} images are frames 1..${frameCount} from the video, in time order.`,
    'Work in this order: in "reference_parts" describe the reference jewelry section by section (motif outline, number of loops / petals, which parts are plain metal, openwork, textured or set with stones, the hoop or band above and below the motif). Then in "frames" write, for every frame, what those sections look like in THAT frame. Only then decide.',
    'Look hardest at the last frames: motifs often slowly turn into a flower full of stones.',
    'Is the jewelry in EVERY video frame the same product design as the reference?',
    'Answer "same": false if in any frame the design clearly changed (e.g. plain metal became full of stones, a twisted clasp became a different clasp, the bow lost or gained loops, an earring became much bigger, extra parts appeared or disappeared).',
    'Video is soft: fine texture (rope, milgrain, tiny openwork) that only looks blurred or glittery is NOT a change. Report a stone or shape change only on a part you can clearly see, and name that part.',
    'If the jewelry is too small or blurry to judge, answer same: true with low confidence.',
    'Then judge the video itself. "broken": true only when at least one frame clearly shows one of these: (a) two pictures blended over each other, such as a see-through second ear or a doubled earring; (b) the view swings away from the jewelry to a face or bare skin, or lands on the other ear; (c) a hand that is badly deformed, has extra, missing or detached fingers, or in the next frame has become another hand (for example the back of the hand with painted nails turns into an open palm).',
    'A hand that moves, enters or leaves, a head that turns a little, a closer view or a changed blurry background is normal: broken: false.',
    'first_bad_frame: the number of the first video frame whose design is wrong or which is broken, or 0 if none.',
    'JSON: {"reference_parts": "", "frames": ["1: ..."], "same": boolean, "broken": boolean, "first_bad_frame": 0, "confidence": number 0-1, "reason": "one short sentence in Simplified Chinese naming what changed or is broken, or 一致"}',
  ].join('\n')
}

/** 整条视频均匀取几帧来比，能看出从哪一秒开始变 */
const CHECK_FRAMES = 7

/** 比对只用到这几项：素材池里的视频、刚做完的图生视频都能传 */
export type CheckSource = Pick<PoolSource, 'id' | 'productId' | 'filePath' | 'durationSec' | 'refImagePath'>

async function grabCheckFrames(source: CheckSource, workDir: string, zoomed: boolean) {
  const duration = Number(source.durationSec || 0)
  if (!(duration > 0.5)) return []
  await mkdir(workDir, { recursive: true })
  const last = duration - 0.12
  // 有一张抽不出来也要等其余的都结束：还在抽的会占着视频文件，用户这时重做就删不掉旧视频
  const results = await Promise.allSettled(
    Array.from({ length: CHECK_FRAMES }, async (_, i) => {
      const sec = Math.round((0.1 + ((last - 0.1) * i) / (CHECK_FRAMES - 1)) * 100) / 100
      const path = join(workDir, `check_${i + 1}.jpg`)
      await runFfmpeg({ args: ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(sec), '-i', source.filePath, '-frames:v', '1', '-q:v', '3', '-vf', zoomed ? 'crop=iw*0.7:ih*0.6:iw*0.15:ih*0.24,scale=900:-2' : 'scale=1080:-2', path] })
      return { path, sec }
    }),
  )
  const failed = results.find((result) => result.status === 'rejected')
  if (failed) throw (failed as PromiseRejectedResult).reason
  return results.map((result) => (result as PromiseFulfilledResult<{ path: string; sec: number }>).value)
}

async function shrinkRef(path: string, outputPath: string) {
  try {
    await sharp(path).rotate().flatten({ background: '#ffffff' }).resize(1080, 1920, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toFile(outputPath)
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
 */
export async function compareWithReference(target: VisionTarget, source: CheckSource, realPhoto?: string, zoomed = false): Promise<MatchVerdict | null> {
  const ref = source.refImagePath
  if (!ref || !existsSync(ref)) return null
  const frames = (await grabCheckFrames(source, mixPoolFramesDir(source.productId, `${source.id}-check`), zoomed)).filter((f) => existsSync(f.path))
  if (!frames.length) return null
  const workDir = mixPoolFramesDir(source.productId, `${source.id}-check`)
  // 原图常有好几兆，直接传容易超时：先缩到和视频帧差不多大
  const refs = await Promise.all([ref, ...(realPhoto && existsSync(realPhoto) ? [realPhoto] : [])].map((path, i) => shrinkRef(path, join(workDir, `ref_${i + 1}.jpg`))))
  const parts = [
    { text: instruction(frames.length, refs.length) },
    { text: 'REFERENCE:' },
    ...refs.map((imagePath) => ({ imagePath })),
    ...frames.flatMap((f, i) => [{ text: `VIDEO FRAME ${i + 1}:` }, { imagePath: f.path }]),
  ]
  const secs = frames.map((f) => f.sec)
  const ask = async () => parseVerdict(await callVision(target, SYSTEM, parts, 150_000), secs)
  const first = await ask()
  return first && !first.same ? confirmVerdict(first, await ask()) : first
}
