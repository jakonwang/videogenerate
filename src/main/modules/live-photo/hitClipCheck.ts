import { existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { runFfmpeg } from '../ffmpeg/runner'
import { probeMedia } from '../ffmpeg/probe'
import type { MatchVerdict } from '../mix-pool/matchCheck'
import { callVision, type VisionTarget } from '../mix-pool/tagger'
import { CLIP_CHECK_STEP, hitClipCheckPrompt, parseHitClipCheck } from '../../../shared/hitClipCheck'
import type { HitBox } from '../../../shared/hitVideo'

const SYSTEM = 'You are a strict jewelry inspector. You look at enlarged crops of one small earring in an AI-made video and report whether it stays the same object. Reply with JSON only.'

/**
 * 爆款拍法的视频：每半秒把耳环那一块裁出来放大再比。
 * 看整张画面会漏：2026-12-22 A-67 手指碰过坠子后多出一颗大星星，整张看判了「一致」（耳环只有 60 个点高）。
 */
export async function checkHitClip(input: { target: VisionTarget; videoPath: string; stillPath: string; productPath?: string; region: HitBox; design: string; workDir: string }): Promise<MatchVerdict | null> {
  const { region } = input
  const dir = join(input.workDir, `clip-check-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  await mkdir(dir, { recursive: true })
  try {
    const { width = 0, height = 0 } = await sharp(input.stillPath).metadata()
    const media = await probeMedia(input.videoPath)
    const seconds = Number(media.durationSec) || 0
    if (!width || !height || !(seconds > 1)) return null
    // 框比耳环大几倍：头会动、镜头会晃，变长了也要装得下
    const side = Math.min(1, Math.max(region.height * height * 4.5, region.width * width * 2) / width)
    const tall = (side * width) / height
    const x = Math.max(0, Math.min(1 - side, region.x + region.width / 2 - side / 2))
    const y = Math.max(0, Math.min(1 - tall, region.y + region.height / 2 - tall / 2))
    const crop = `crop=iw*${side.toFixed(4)}:ih*${tall.toFixed(4)}:iw*${x.toFixed(4)}:ih*${y.toFixed(4)},scale=640:640:flags=lanczos`
    await runFfmpeg({ args: ['-y', '-hide_banner', '-loglevel', 'error', '-i', input.videoPath, '-vf', `fps=${1 / CLIP_CHECK_STEP}:round=up,${crop}`, '-q:v', '3', join(dir, 'f_%02d.jpg')] })
    const frames = Array.from({ length: Math.ceil(seconds / CLIP_CHECK_STEP) + 2 }, (_, i) => join(dir, `f_${String(i + 1).padStart(2, '0')}.jpg`)).filter((path) => existsSync(path))
    if (frames.length < 3) return null
    const reference = join(dir, 'ref.jpg')
    await sharp(input.stillPath)
      .extract({ left: Math.round(x * width), top: Math.round(y * height), width: Math.min(width, Math.round(side * width)), height: Math.min(height, Math.round(tall * height)) })
      .resize(640, 640, { fit: 'fill' }).jpeg({ quality: 92 }).toFile(reference)
    const product = join(dir, 'product.jpg')
    await sharp(input.productPath && existsSync(input.productPath) ? input.productPath : reference).rotate().flatten({ background: '#ffffff' }).resize(640, 640, { fit: 'inside' }).jpeg({ quality: 92 }).toFile(product)
    const parts = [
      { text: hitClipCheckPrompt(frames.length, input.design) },
      { text: 'IMAGE 1, REAL PRODUCT:' }, { imagePath: product },
      { text: 'IMAGE 2, CORRECT START:' }, { imagePath: reference },
      ...frames.flatMap((imagePath, i) => [{ text: `VIDEO IMAGE ${i + 1}:` }, { imagePath }]),
    ]
    const ask = async () => parseHitClipCheck(await callVision(input.target, SYSTEM, parts, 150_000), frames.length)
    // 同时问两次：都说变了才算，免得误杀好视频；只有一次说变再问第三次定
    const settled = await Promise.allSettled([ask(), ask()])
    let answers = settled.flatMap((one) => (one.status === 'fulfilled' && one.value ? [one.value] : []))
    if (!answers.length) {
      const failed = settled.find((one) => one.status === 'rejected') as PromiseRejectedResult | undefined
      if (failed) throw failed.reason
      return null
    }
    if (answers.some((one) => one.badFrom !== null) && (answers.length < 2 || answers.some((one) => one.badFrom === null))) {
      const third = await ask().catch(() => null)
      if (third) answers = [...answers, third]
    }
    const bad = answers.filter((one) => one.badFrom !== null)
    if (bad.length * 2 <= answers.length) return { same: true, confidence: 1, reason: '一致' }
    const from = Math.min(...bad.map((one) => one.badFrom!))
    return { same: false, confidence: 0.95, reason: bad[0].reason, goodUntilSec: Math.max(0, from - 1) * CLIP_CHECK_STEP }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
