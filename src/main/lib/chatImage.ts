import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'

const IMAGE_MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
const SIDE = 1024

/**
 * 发给 AI 看的图：先缩到最长边 1024。
 * 用户传的白底图常有 8–10MB，原样发过去，写标题那一步经常超时或被平台拒收。
 */
export async function chatImageInput(path: string) {
  const mimeType = IMAGE_MIME[extname(path).toLowerCase()]
  if (!mimeType || !existsSync(path)) return null
  try {
    const sharp = (await import('sharp')).default
    const body = await sharp(path).rotate().flatten({ background: '#ffffff' }).resize(SIDE, SIDE, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
    return { mimeType: 'image/jpeg', base64: body.toString('base64') }
  } catch {
    return { mimeType, base64: (await readFile(path)).toString('base64') }
  }
}
