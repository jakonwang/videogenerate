/**
 * 「像不像原片」真正去截帧、问看图模型的地方。规则和提示词在 shared/viralLikeness.ts。
 * 只给看图模型看、不给出图模型：和看拍法时一样，原片露脸的帧也能用。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { judgeLikeness, LIKENESS_SYSTEM, likenessPrompt, parseLikeness, type LikenessResult } from '../../../shared/viralLikeness'
import { shotFrameSec } from '../../../shared/viralShoot'
import type { ViralStockImage } from '../../../shared/viralImageStock'
import { probeMedia } from '../ffmpeg/probe'
import { runFfmpeg } from './media'

export type LikenessAsk = (system: string, prompt: string, images: string[]) => Promise<string>
type LikenessImage = Pick<ViralStockImage, 'kind' | 'path' | 'referencePath' | 'shot'>

/** 片子从这之前开始的镜头算开头 */
const OPENING_SEC = 0.5
const HEIGHT = 960

async function referenceFrame(video: string, sec: number, out: string) {
  const { durationSec } = await probeMedia(video)
  await runFfmpeg({ args: ['-y', '-threads', '2', '-hide_banner', '-loglevel', 'error', '-ss', Math.max(0, Math.min(sec, durationSec - 0.1)).toFixed(2), '-i', video, '-frames:v', '1', '-q:v', '3', '-vf', `scale=-2:${HEIGHT}`, out] })
  if (!existsSync(out)) throw new Error('原片抽不出画面')
}

/** 只问一次。老图没存原片、没存镜头的，返回 undefined（跳过）；没答上来 ok 是 null */
export async function checkLikeness(image: LikenessImage, input: { workDir: string; ask: LikenessAsk; frame?: typeof referenceFrame }): Promise<LikenessResult | undefined> {
  const { shot, path, referencePath } = image
  if (!shot || !path || !referencePath || !existsSync(path) || !existsSync(referencePath)) return undefined
  const none: LikenessResult = { ok: null, doubts: [] }
  try {
    const [was, now] = [join(input.workDir, 'like-ref.jpg'), join(input.workDir, 'like-new.jpg')]
    // 「戴上」的图画的是已经戴好，和原片这个镜头快结束时比
    const puton = shot.action === 'puton'
    await (input.frame ?? referenceFrame)(referencePath, puton ? Math.max(shot.startSec, shot.endSec - 0.2) : shotFrameSec(shot), was)
    await sharp(path).resize({ height: HEIGHT, withoutEnlargement: true }).jpeg({ quality: 88 }).toFile(now)
    const views = parseLikeness(await input.ask(LIKENESS_SYSTEM, likenessPrompt(image.kind), [was, now]))
    return views ? judgeLikeness(views, { opening: shot.startSec < OPENING_SEC, moved: Boolean(shot.calm), puton }) : none
  } catch (error) {
    console.warn('[viral-likeness] 没比成像不像原片，跳过', String((error as Error)?.message || error).slice(0, 200))
    return none
  }
}
