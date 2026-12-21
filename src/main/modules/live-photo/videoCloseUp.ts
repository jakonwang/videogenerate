import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { ensureDir, livePhotoRoot, locateLivePhotoReplacementRegion } from './locateCache'
import { normalizeLivePhotoReplacementRegion } from './replacementRegion'
import type { LivePhotoItem, LivePhotoProductSnapshot } from './types'

/**
 * 出视频前把画面拉近到首饰（12-21 实测）：首饰在画面里太小（耳环约占 5%）时，视频模型看不清细节就自己编，
 * 同一段提示词远景图 5 条全部变款；拉近到首饰占画面宽约 14% 后都能保住原款。
 * 只裁这一步交给视频模型的首帧，任务里的图片不动。
 */

/** 拉近后首饰占画面宽的目标比例 */
export const CLOSE_UP_TARGET_WIDTH = 0.14
/** 最多拉近几倍：再近画面就糊了 */
export const CLOSE_UP_MAX_ZOOM = 2.4
/** 不到这个倍数就不裁（差别看不出来，不值得丢掉画面） */
export const CLOSE_UP_MIN_ZOOM = 1.15

export type CloseUpBox = { left: number; top: number; width: number; height: number; zoom: number }

type NormalizedBox = { x: number; y: number; width: number; height: number }

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

/** 首饰在图里的位置（占整张图的比例）：贴真实商品的摆放优先，其次是定位出来的替换区域 */
export function livePhotoProductBox(item: Pick<LivePhotoItem, 'placement' | 'replacementRegion'>, imageWidth: number, imageHeight: number): NormalizedBox | null {
  const placement = item.placement
  if (placement && [placement.cx, placement.cy, placement.width].every((value) => Number.isFinite(Number(value))) && placement.width > 0) {
    // 摆放只记了宽度：按正方形估高度（耳环、项链坠大致如此），用来保证裁的时候不切掉商品
    const width = Number(placement.width)
    const height = (width * imageWidth) / imageHeight
    return { x: placement.cx - width / 2, y: placement.cy - height / 2, width, height }
  }
  const region = normalizeLivePhotoReplacementRegion(item.replacementRegion)
  return region ? { x: region.x, y: region.y, width: region.width, height: region.height } : null
}

/**
 * 算裁剪框（像素）：以首饰为中心、9:16、首饰占宽约 14%，最多 2.4 倍；
 * 首饰整块（一对耳环两只都在）留在画面里，四周留余量；首饰放在画面中间稍偏下，上面多留点耳朵。
 * 不需要拉近就返回 null。
 */
export function computeCloseUpBox(box: NormalizedBox, imageWidth: number, imageHeight: number, aspect = 9 / 16, maxZoom = CLOSE_UP_MAX_ZOOM): CloseUpBox | null {
  if (!(imageWidth > 0 && imageHeight > 0) || !(box.width > 0 && box.height > 0)) return null
  // 图里能放下的最大 9:16 框，拉近倍数相对它算
  const baseWidth = Math.min(imageWidth, imageHeight * aspect)
  const baseHeight = baseWidth / aspect
  const productWidth = box.width * imageWidth
  const productHeight = box.height * imageHeight
  let zoom = Math.min(maxZoom, (CLOSE_UP_TARGET_WIDTH * baseWidth) / productWidth)
  // 商品整块要留在画面里：宽留 1.6 倍、高留 1.5 倍
  zoom = Math.min(zoom, baseWidth / (productWidth * 1.6), baseHeight / (productHeight * 1.5))
  if (!(zoom >= CLOSE_UP_MIN_ZOOM)) return null
  const width = baseWidth / zoom
  const height = baseHeight / zoom
  const centerX = (box.x + box.width / 2) * imageWidth
  const centerY = (box.y + box.height / 2) * imageHeight - height * 0.06
  const left = clamp(centerX - width / 2, 0, imageWidth - width)
  const top = clamp(centerY - height / 2, 0, imageHeight - height)
  return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height), zoom: Math.round(zoom * 10) / 10 }
}

/**
 * 交给视频模型的首帧：需要拉近就裁好存到任务目录（同一张图、同一个位置只裁一次），否则原样返回。
 * 用户选了「不拉近」（videoCloseUp === false）或定位不到首饰，也原样返回。
 */
export async function prepareLivePhotoVideoFirstFrame(input: { item: LivePhotoItem; product?: LivePhotoProductSnapshot; stillPath: string }): Promise<{ path: string; zoom?: number }> {
  const stillPath = String(input.stillPath || '').trim()
  if (!stillPath || input.item.videoCloseUp === false) return { path: stillPath }
  try {
    const meta = await sharp(stillPath).metadata()
    const imageWidth = Number(meta.width) || 0
    const imageHeight = Number(meta.height) || 0
    let product = livePhotoProductBox(input.item, imageWidth, imageHeight)
    // 不知道首饰在哪（例如「不换图」的任务）：用现有的定位查一次（有缓存，同一张图只查一次）
    if (!product && input.product) {
      const located = await locateLivePhotoReplacementRegion({ item: input.item, product: input.product, scenePath: stillPath }).catch(() => undefined)
      if (located?.region) product = livePhotoProductBox({ replacementRegion: located.region }, imageWidth, imageHeight)
    }
    const crop = product ? computeCloseUpBox(product, imageWidth, imageHeight) : null
    if (!crop) return { path: stillPath }
    const outputDir = join(livePhotoRoot(input.item.id), 'close-up')
    const key = createHash('sha1').update(`${stillPath}|${crop.left},${crop.top},${crop.width},${crop.height}`).digest('hex').slice(0, 16)
    const outputPath = join(outputDir, `first_frame_${key}.jpg`)
    if (!existsSync(outputPath)) {
      await ensureDir(outputDir)
      // 统一放大到 1080x1920 再轻微锐化，和实测时的做法一致
      await sharp(stillPath)
        .extract(crop)
        .resize(1080, 1920, { kernel: 'lanczos3' })
        .sharpen({ sigma: 0.8 })
        .jpeg({ quality: 95 })
        .toFile(outputPath)
    }
    return { path: outputPath, zoom: crop.zoom }
  } catch {
    // 裁失败不挡视频：用原图照常提交
    return { path: stillPath }
  }
}

/** 发给视频平台的图：最大 1080x1920，超过这个大小就压成 JPG */
const UPLOAD_MAX_WIDTH = 1080
const UPLOAD_MAX_HEIGHT = 1920
const UPLOAD_MAX_BYTES = 1.5 * 1024 * 1024

/**
 * 发给视频平台前把图压小（12-21 实测）：近景重构图存的是 2160x3840 的 PNG（10～15MB），
 * MiniMax H3 收下任务后 14 次全部失败，只回「Task failed」；3MB 以内的没有这样失败过（平台满 15 分钟判超时是另一回事，和图大小无关）。
 * 只压发出去的这一份，任务里的图片不动；本来就小的原样返回。
 */
export async function shrinkLivePhotoVideoFrame(input: { itemId: string; framePath: string }): Promise<string> {
  const framePath = String(input.framePath || '').trim()
  if (!framePath || !existsSync(framePath)) return framePath
  try {
    const [info, meta] = await Promise.all([stat(framePath), sharp(framePath).metadata()])
    const width = Number(meta.width) || 0
    const height = Number(meta.height) || 0
    if (info.size <= UPLOAD_MAX_BYTES && width <= UPLOAD_MAX_WIDTH && height <= UPLOAD_MAX_HEIGHT) return framePath
    const outputDir = join(livePhotoRoot(input.itemId), 'video-input')
    const key = createHash('sha1').update(`${framePath}|${info.size}|${info.mtimeMs}`).digest('hex').slice(0, 16)
    const outputPath = join(outputDir, `frame_${key}.jpg`)
    if (!existsSync(outputPath)) {
      await ensureDir(outputDir)
      await sharp(framePath)
        .rotate()
        .resize(UPLOAD_MAX_WIDTH, UPLOAD_MAX_HEIGHT, { fit: 'inside', withoutEnlargement: true, kernel: 'lanczos3' })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 95 })
        .toFile(outputPath)
    }
    return outputPath
  } catch (error) {
    // 压缩失败不挡视频，但要留痕：大图很可能被平台判失败
    console.warn('[live-photo] shrink video frame failed', String((error as Error)?.message || error).slice(0, 200))
    return framePath
  }
}
