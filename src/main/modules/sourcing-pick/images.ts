import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import sharp from 'sharp'
import { differenceHash, imageDownloadUrls } from '../../../shared/sourcingPick'

/** 货源图片统一存成 400px 的 JPEG（AI 评分、卡片墙、导出 Excel 都用这一张），顺便算差值哈希 */
export async function saveThumbnail(data: Buffer, path: string, size = 400): Promise<{ hash: string }> {
  const image = sharp(data, { failOn: 'none' }).rotate()
  const jpeg = await image.clone().resize(size, size, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer()
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, jpeg)
  return { hash: await imageHash(jpeg) }
}

export async function imageHash(data: Buffer): Promise<string> {
  const gray = await sharp(data, { failOn: 'none' }).flatten({ background: '#ffffff' }).grayscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer()
  return differenceHash(gray)
}

/** 导出 Excel 用的图：最长边 800，只缩不放大；补白成正方形，不裁掉商品边缘 */
export async function excelImage(source: string | Buffer, max = 800): Promise<Buffer | undefined> {
  try {
    const { data, info } = await sharp(source, { failOn: 'none' }).rotate()
      .resize(max, max, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .png({ compressionLevel: 1 })
      .toBuffer({ resolveWithObject: true })
    const side = Math.max(info.width, info.height)
    return await sharp(data).resize(side, side, { fit: 'contain', background: '#ffffff' }).jpeg({ quality: 88 }).toBuffer()
  } catch {
    return undefined
  }
}

/** 下载商品图，依次试几个地址；full = 优先取大图（导出用） */
export async function downloadImage(url: string, options: { full?: boolean; timeoutMs?: number } = {}): Promise<Buffer> {
  let lastError: unknown
  for (const candidate of imageDownloadUrls(url, options.full)) {
    try {
      const res = await fetch(candidate, { signal: AbortSignal.timeout(options.timeoutMs ?? 30_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return Buffer.from(await res.arrayBuffer())
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

/** 并发跑一批异步任务，遇到 shouldStop() 为真就不再开新任务 */
export async function runPool<T>(list: T[], concurrency: number, worker: (item: T, index: number) => Promise<void>, shouldStop: () => boolean = () => false) {
  let next = 0
  const lanes = Array.from({ length: Math.max(1, Math.min(concurrency, list.length)) }, async () => {
    while (next < list.length && !shouldStop()) {
      const index = next
      next += 1
      await worker(list[index], index)
    }
  })
  await Promise.all(lanes)
}
