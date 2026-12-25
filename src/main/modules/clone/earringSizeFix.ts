import { copyFile, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ModelCredentials } from './types'
import { EARRING_MEASURE_PROMPT, EARRING_STYLE_PROMPT, earringShrinkPrompt, earringTooBig, parseEarringMm, parseEarringStyleMm } from '../../../shared/earringSize'
import { hasSizeHint, realSizeMm, sizeKindOf } from '../../../shared/productSize'

const MAX_FIXES = 2
const RATIOS = ['1:1', '3:4', '4:3', '4:5', '5:4', '2:3', '3:2', '9:16', '16:9']

const defaultDeps = {
  chat: async (input: { credentials: ModelCredentials; system?: string; prompt: string; images?: Array<{ mimeType: string; base64: string }>; timeoutMs?: number }): Promise<{ content: string }> =>
    (await import('./unifiedChat')).generateChatCompletion(input).catch(async (error) => {
      // 平台常临时维护某个看图模型：换备用模型再问，别因此不量大小（2026-12-22 A-34 没改小就是这样）
      const { callVision, resolveVisionTarget } = await import('../mix-pool/tagger')
      const target = resolveVisionTarget(input.credentials)
      if (!target) throw error
      const dir = await mkdtemp(join(tmpdir(), 'earring-size-'))
      try {
        const paths = await Promise.all((input.images ?? []).map(async (image, index) => {
          const path = join(dir, `${index}.jpg`)
          await writeFile(path, Buffer.from(image.base64, 'base64'))
          return path
        }))
        return { content: await callVision(target, input.system ?? '', [{ text: input.prompt }, ...paths.map((imagePath) => ({ imagePath }))], input.timeoutMs) }
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined)
      }
    }),
  edit: async (input: { credentials: ModelCredentials; prompt: string; imagePaths: string[]; aspectRatio: string; outputPath: string; uploadKeyPrefix: string }): Promise<unknown> =>
    (await import('../live-photo/pasteReplace')).generateWithGrs(input),
}
export type EarringSizeDeps = typeof defaultDeps

async function ask(deps: EarringSizeDeps, credentials: ModelCredentials, path: string, prompt: string) {
  const sharp = (await import('sharp')).default
  const body = await sharp(path).rotate().flatten({ background: '#ffffff' }).resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer()
  const reply = await deps.chat({ credentials, system: 'You inspect jewelry photos. Reply with JSON only.', prompt, images: [{ mimeType: 'image/jpeg', base64: body.toString('base64') }], timeoutMs: 90_000 })
  return String(reply.content || '')
}

/** 同一张商品图只看一次款式；看图失败下次再看 */
const styleCache = new Map<string, number>()

/** 这只耳环真实多少毫米：写明的 > 描述里的款式 > 看商品图判断款式。不是耳环返回 undefined */
export async function earringTargetMm(input: { credentials: ModelCredentials; productImagePath: string; category: unknown; mm?: number; text?: string }, deps: EarringSizeDeps = defaultDeps) {
  if (sizeKindOf(input.category) !== 'earring') return undefined
  if (input.mm || hasSizeHint(String(input.text || ''))) return realSizeMm({ kind: 'earring', mm: input.mm, text: input.text })
  try {
    const key = `${input.productImagePath}:${(await stat(input.productImagePath)).mtimeMs}`
    const known = styleCache.get(key)
    if (known) return known
    const mm = parseEarringStyleMm(await ask(deps, input.credentials, input.productImagePath, EARRING_STYLE_PROMPT))
    if (mm) {
      if (styleCache.size > 500) styleCache.clear()
      styleCache.set(key, mm)
      return mm
    }
  } catch (error) {
    console.warn('[earring-size] 看不出款式，按常见大小算', String((error as Error)?.message || error).slice(0, 200))
  }
  return realSizeMm({ kind: 'earring', text: input.text })
}

/** 别的首饰怎么量、怎么改小；不传就是耳环 */
export type PieceSizing = { measurePrompt: string; parse: (reply: string, aspect: number) => number | undefined; shrinkPrompt: (drawnMm: number, targetMm: number) => string; tooBig: (drawnMm: number, targetMm: number) => boolean }
const EARRING_SIZING: PieceSizing = { measurePrompt: EARRING_MEASURE_PROMPT, parse: parseEarringMm, shrinkPrompt: earringShrinkPrompt, tooBig: earringTooBig }

/**
 * 量一张新出的图，耳环画得偏大就原地改小（最多改两次）。
 * 量不出来、改图失败、改坏了都保留原图，绝不让出图失败。
 */
export async function keepEarringSize(
  input: { credentials: ModelCredentials; imagePath: string; productImagePath: string; targetMm?: number; },
  deps: EarringSizeDeps = defaultDeps,
  sizing: PieceSizing = EARRING_SIZING,
): Promise<{ drawnMm?: number; fixed: boolean; tooBig: boolean }> {
  const { credentials, imagePath, productImagePath, targetMm } = input
  let drawnMm: number | undefined
  let fixed = false
  if (!targetMm) return { fixed, tooBig: false }
  const edited = `${imagePath}.size.png`
  const ready = `${imagePath}.ready`
  try {
    const sharp = (await import('sharp')).default
    const { width = 0, height = 0, format } = await sharp(imagePath).metadata()
    if (!width || !height) return { fixed, tooBig: false }
    const aspect = width / height
    const aspectRatio = RATIOS.map((ratio) => ({ ratio, gap: Math.abs(Math.log(ratio.split(':').map(Number).reduce((w, h) => w / h) / aspect)) })).sort((a, b) => a.gap - b.gap)[0]
    const measure = async (path: string) => sizing.parse(await ask(deps, credentials, path, sizing.measurePrompt), aspect)
    drawnMm = await measure(imagePath)
    for (let round = 0; round < MAX_FIXES && drawnMm && sizing.tooBig(drawnMm, targetMm) && aspectRatio.gap < 0.04; round += 1) {
      await deps.edit({ credentials, prompt: sizing.shrinkPrompt(drawnMm, targetMm), imagePaths: [imagePath, productImagePath], aspectRatio: aspectRatio.ratio, outputPath: edited, uploadKeyPrefix: 'grsai-input/earring-size' })
      // 图已经花钱改好了，复量超时就再量一次，别白丢（A-264，12-25）
      const after = (await measure(edited).catch(() => undefined)) ?? (await measure(edited))
      console.log('[earring-size]', { targetMm, before: Math.round(drawnMm), after: after && Math.round(after) })
      // 没变小、或缩得快看不见了：不用这张
      if (!after || after >= drawnMm * 0.95 || after < targetMm * 0.55) break
      await sharp(edited).resize(width, height, { fit: 'fill' }).toFormat(format === 'jpeg' || format === 'webp' ? format : 'png', format === 'jpeg' ? { quality: 94 } : {}).toFile(ready)
      await copyFile(ready, imagePath)
      drawnMm = after
      fixed = true
    }
  } catch (error) {
    console.warn('[earring-size] 没量成或没改成，保留原图', String((error as Error)?.message || error).slice(0, 200))
  } finally {
    await Promise.all([edited, ready].map((path) => rm(path, { force: true }).catch(() => undefined)))
  }
  return { drawnMm, fixed, tooBig: Boolean(drawnMm && drawnMm > targetMm * 1.5) }
}
