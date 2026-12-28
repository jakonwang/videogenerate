import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import PQueue from 'p-queue'
import sharp from 'sharp'
import type { StoryCast, StoryShot, StoryTake } from '../../../shared/storyVideo'
import { probeMedia } from '../ffmpeg/probe'
import { captionStyle, grab } from '../viral-shoot/engine'
import { runFfmpeg } from '../viral-shoot/media'
import { addTo } from '../viral-shoot/ownQueue'
import { readSpots, type Box } from './checks'
import { speechLevel } from './hear'
import { narrate } from './narrate'
import { planCaptions, planClips, type ClipInput } from './timeline'
import type { StoryBrief } from './types'
import { languageOf } from './words'

/** 一次只合一条：1080p 合成一条就要几百兆内存 */
const queue = new PQueue({ concurrency: 1 })

const LOW = 0.74
const HIGH = 0.2
/** 有人脸又没别处放：放到头顶上面，0.2 正好压在额头上 */
const OVER_HEAD = 0.13
/** 字幕放哪：默认在下面三分之一，商品在那里就躲开。有人脸的先往下挪，不去挡脸 */
export function captionY(shot: Pick<StoryShot, 'product' | 'cast'>, spots: Box[]): number {
  const face = shot.product === 'none' || (shot.product === 'seen' && shot.cast.length > 0)
  const order = face ? [LOW, 0.81, OVER_HEAD] : shot.product === 'seen' ? [LOW, HIGH] : [HIGH, LOW, 0.81]
  if (shot.product === 'none' || !spots.length) return order[0]!
  const covered = (y: number) => Math.max(...spots.map(([, top, , bottom]) => Math.max(0, Math.min(bottom / 1000, y + 0.06) - Math.max(top / 1000, y - 0.06))))
  return order.find((y) => covered(y) <= 0) ?? [...order].sort((a, b) => covered(a) - covered(b))[0]!
}

/** 封面：有人又有商品的镜头最说明问题，其次商品近景 */
export function coverShot(shots: Array<Pick<StoryShot, 'product' | 'cast'>>): number {
  const rank = (shot: Pick<StoryShot, 'product' | 'cast'>) => (shot.product === 'seen' && shot.cast.length ? 4 : shot.product === 'close' ? 3 : shot.product === 'morph' ? 2 : shot.product === 'seen' ? 1 : 0)
  return shots.reduce((best, shot, i) => (rank(shot) >= rank(shots[best]!) ? i : best), 0)
}

type ComposeInput = StoryBrief & { cast: StoryCast[]; shots: Array<{ shot: StoryShot; take: StoryTake }>; workDir: string; outPath: string; coverPath: string }

/** 字幕画成透明小图，裁到只剩字那一块：整屏的图每张要占 8 兆内存 */
async function captionImage(text: string, y: number, language: string, workDir: string) {
  const { generateBatchSubtitleOverlayAssets } = await import('../web-platform/batchSubtitleBitmap')
  // TikTok Sans 没有泰文
  const font = languageOf(language).code === 'th' ? { fontName: 'Noto Sans Thai' } : {}
  const { overlayImagePath } = await generateBatchSubtitleOverlayAssets({
    sourceItem: { id: 'story', sourceVideoPath: '' } as never,
    titleConfig: { strategy: 'single_for_all', singleText: text, titlePool: [] },
    styleConfig: { ...captionStyle(y), fontSize: 64, maxWidthRatio: 0.8, ...font },
    workDir,
  })
  const path = join(workDir, 'text.png')
  const info = await sharp(overlayImagePath).trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 1 }).png().toFile(path)
  return { path, x: -(info.trimOffsetLeft ?? 0), y: -(info.trimOffsetTop ?? 0) }
}

/** 旁白和人物说话拉到一样响：12-27 婆婆那句比旁白小一半 */
const VOICE_LUFS = -17
const gainTo = (level: number | null, fallback: number) => (level === null ? fallback : Math.min(4, Math.max(0.4, 10 ** ((VOICE_LUFS - level) / 20))))

const f = (sec: number) => sec.toFixed(3)

async function build(input: ComposeInput): Promise<{ sec: number }> {
  if (!input.shots.length) throw new Error('没有可以用的镜头，合不了成片')
  const dir = join(input.workDir, 'compose')
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  try {
    const narrator = input.cast[0]?.gender ?? 'female'
    const media: Array<{ path: string; hasAudio: boolean }> = []
    const items: ClipInput[] = []
    const voices: Array<{ path: string; shot: number; gain: number }> = []
    for (const [i, { shot, take }] of input.shots.entries()) {
      if (!take.path) throw new Error(`第 ${i + 1} 个镜头没有视频，合不了成片`)
      const { durationSec: sec, hasAudio } = await probeMedia(take.path).catch(() => { throw new Error(`第 ${i + 1} 个镜头的视频打不开，请重拍`) })
      if (!(sec > 0.3)) throw new Error(`第 ${i + 1} 个镜头的视频打不开，请重拍`)
      media.push({ path: take.path, hasAudio })
      let voiceSec: number | undefined
      if (shot.line?.mode === 'narrate' && shot.line.text.trim()) {
        const path = join(dir, `voice-${i}.mp3`)
        // 一句一句来：同时要几句会被限流
        voiceSec = await narrate({ text: shot.line.text, language: input.language, gender: input.cast.find((one) => one.id === shot.line!.speaker)?.gender ?? narrator, outPath: path })
        voices.push({ path, shot: i, gain: gainTo(await speechLevel(path).catch(() => null), 1.7) })
      }
      items.push({ shot, sec, heard: take.heard, voiceSec })
    }
    const clips = planClips(items)
    for (const [i, clip] of clips.entries()) if (input.shots[i]!.shot.line?.mode === 'speak' && media[i]!.hasAudio) clip.volume = gainTo(await speechLevel(media[i]!.path).catch(() => null), 1)
    const captions = planCaptions(items, clips)
    const heights = await Promise.all(input.shots.map(async ({ shot, take }) => captionY(shot, await readSpots(take.path!))))
    const texts: Array<Awaited<ReturnType<typeof captionImage>>> = []
    for (const [i, caption] of captions.entries()) texts.push(await captionImage(caption.text, heights[caption.shot]!, input.language, join(dir, `caption-${i}`)))

    const total = clips.reduce((sum, clip) => sum + clip.len, 0)
    const args = [
      ...clips.flatMap((clip, i) => ['-ss', f(clip.from), '-t', f(clip.use + 0.05), '-i', media[i]!.path]),
      ...voices.flatMap((voice) => ['-i', voice.path]),
      ...texts.flatMap((text) => ['-i', text.path]),
    ]
    const chain = clips.flatMap((clip, i) => {
      const fade = `afade=t=in:d=0.04,afade=t=out:st=${f(clip.len - 0.06)}:d=0.06`
      return [
        // 片子不够长就定住最后一帧，话不能剪断
        `[${i}:v]setpts=(PTS-STARTPTS)/${clip.speed.toFixed(4)},fps=30,scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,setsar=1,tpad=stop_mode=clone:stop_duration=${f(Math.max(0, clip.len - clip.use / clip.speed) + 0.5)},trim=end_frame=${Math.round(clip.len * 30)},setpts=PTS-STARTPTS,format=yuv420p[v${i}]`,
        media[i]!.hasAudio
          ? `[${i}:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atempo=${clip.speed.toFixed(4)},volume=${clip.volume},apad,atrim=0:${f(clip.len)},${fade}[a${i}]`
          : `anullsrc=r=48000:cl=stereo,atrim=0:${f(clip.len)}[a${i}]`,
      ]
    })
    chain.push(`${clips.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${clips.length}:v=1:a=1[t0][own]`)
    voices.forEach((voice, i) => {
      const clip = clips[voice.shot]!
      chain.push(`[${clips.length + i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atempo=${clip.tempo.toFixed(4)},volume=${voice.gain.toFixed(3)},adelay=${Math.round((clip.start + 0.1) * 1000)}:all=1[n${i}]`)
    })
    // 没人说话的片子只有房间声：按响度拉到标准会把底噪抬高几十分贝，只稍微放大再防爆音
    const spoken = voices.length > 0 || input.shots.some(({ shot }) => shot.line?.mode === 'speak')
    const level = spoken ? 'loudnorm=I=-15:TP=-1.5' : 'volume=1.5,alimiter=limit=0.84:level=disabled'
    // 每段自带的底噪不一样，切一下就断一下：整条铺同一层很轻的房间声盖过去
    if (spoken) chain.push(`anoisesrc=color=brown:amplitude=0.02:sample_rate=48000:duration=${f(total)},highpass=f=80,lowpass=f=1200,volume=0.5,aformat=sample_fmts=fltp:channel_layouts=stereo[room]`)
    chain.push(`[own]${spoken ? '[room]' : ''}${voices.map((_, i) => `[n${i}]`).join('')}amix=inputs=${(spoken ? 2 : 1) + voices.length}:normalize=0:duration=first,${level},aresample=48000[sound]`)
    captions.forEach((caption, i) => {
      const at = texts[i]!
      chain.push(`[t${i}][${clips.length + voices.length + i}:v]overlay=${at.x}:${at.y}:enable='gte(t,${f(caption.from)})*lt(t,${f(caption.to)})'[t${i + 1}]`)
    })
    // 先写到旁边再改名：断电、出错都不会留下半条
    const temp = `${input.outPath}.part.mp4`
    const cover = `${input.coverPath}.part.jpg`
    await mkdir(dirname(input.outPath), { recursive: true })
    try {
      await runFfmpeg({ timeoutMs: 600_000, args: ['-y', '-hide_banner', '-loglevel', 'error', ...args, '-filter_complex', chain.join(';'), '-map', `[t${captions.length}]`, '-map', '[sound]', '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', '-t', f(total), '-movflags', '+faststart', temp] })
      const { durationSec } = await probeMedia(temp)
      if (Math.abs(durationSec - total) > 0.5) throw new Error('成片没有合完整，请再试一次')
      const best = clips[coverShot(input.shots.map(({ shot }) => shot))]!
      await mkdir(dirname(input.coverPath), { recursive: true })
      await grab(temp, best.start + best.len * 0.7, cover, 1080)
      await rm(input.outPath, { force: true })
      await rename(temp, input.outPath)
      await rm(input.coverPath, { force: true })
      await rename(cover, input.coverPath)
      return { sec: durationSec }
    } finally {
      await Promise.all([temp, cover].map((path) => rm(path, { force: true }).catch(() => undefined)))
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

export const compose = (input: ComposeInput) => addTo(queue, () => build(input))
