import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { tryOwnImage } from './ownAiRoute'

/** 出图比例和要求差这么多以内算对上；差多了贴回原图会变形，改走平台 */
const RATIO_TOLERANCE = 0.04

/**
 * 用自己的账号出一张图存成 PNG。没打开、没额度、失败、参考图不全或比例不对都返回 null，照常走平台。
 */
export async function saveOwnImage(input: { prompt: string; negativePrompt?: string; imagePaths: string[]; aspectRatio: string; outputPath: string }) {
  const refs = input.imagePaths.map((path) => String(path || '').trim()).filter(Boolean)
  // 少一张参考图就会画错商品
  if (refs.length > 8 || refs.some((path) => !existsSync(path))) return null
  const own = await tryOwnImage({ prompt: input.prompt, negativePrompt: input.negativePrompt, imagePaths: refs, aspectRatio: input.aspectRatio })
  if (!own) return null
  const sharp = (await import('sharp')).default
  const image = sharp(own.data)
  const { width = 0, height = 0 } = await image.metadata()
  const [w, h] = input.aspectRatio.split(':').map(Number)
  if (!width || !height || (w && h && Math.abs(width / height / (w / h) - 1) > RATIO_TOLERANCE)) {
    console.warn('[own-ai] 出图比例不对，改走平台', `${width}x${height}`, input.aspectRatio)
    return null
  }
  await mkdir(dirname(input.outputPath), { recursive: true })
  await image.png().toFile(input.outputPath)
  return { model: own.model }
}
