import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import sharp from 'sharp'
import { differenceHash } from '../../../shared/sourcingPick'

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

/** 导出 Excel 用的小图 */
export async function excelThumb(path: string, px = 110): Promise<Buffer | undefined> {
  try {
    return await sharp(path).resize(px * 2, px * 2, { fit: 'cover' }).jpeg({ quality: 80 }).toBuffer()
  } catch {
    return undefined
  }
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
