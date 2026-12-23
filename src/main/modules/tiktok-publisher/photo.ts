/** 图文带货：出图前处理、CreatOK 上传和提交信封。 */
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { getAppPaths } from '../../lib/paths'
import { photoCaption, photoPostIssue, photoProductLinks } from '../../../shared/photoPost'
import { publishError } from '../../../shared/publishErrors'
import type { CreatokPublishTask } from './types'

const MIN_RATIO = 9 / 16
const MAX_RATIO = 16 / 9
const MAX_EDGE = 1920

export function assertPhotoReady(task: CreatokPublishTask) {
  const problem = photoPostIssue(task)
  if (problem) throw publishError(problem.code, problem.message, problem.params)
  const missing = (task.photoPaths || []).findIndex((path) => !existsSync(path))
  if (missing >= 0) throw publishError('photo_missing', `第 ${missing + 1} 张图找不到了，可能被移动或删除，请换一张`, { n: missing + 1 })
}

/** TikTok 只收 9:16～16:9、10MB 以内：统一转成 JPEG，太高或太宽的补上虚化底，不裁商品 */
export async function preparePhoto(source: string, output: string) {
  const { data, info } = await sharp(source).rotate().flatten({ background: '#ffffff' }).toColourspace('srgb')
    .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 1 }).toBuffer({ resolveWithObject: true })
  const ratio = info.width / info.height
  let image = sharp(data)
  if (ratio < MIN_RATIO || ratio > MAX_RATIO) {
    const width = ratio < MIN_RATIO ? Math.ceil(info.height * MIN_RATIO) : info.width
    const height = ratio > MAX_RATIO ? Math.ceil(info.width / MAX_RATIO) : info.height
    const background = await sharp(data).resize(width, height, { fit: 'cover' }).blur(30).png({ compressionLevel: 1 }).toBuffer()
    image = sharp(background).composite([{ input: data, gravity: 'centre' }])
  }
  await image.jpeg({ quality: 92, mozjpeg: true, chromaSubsampling: '4:4:4' }).toFile(output)
}

/** 处理好的图按顺序交给 upload，返回结果也保持顺序；临时图用完就删 */
export async function withPreparedPhotos<T>(task: CreatokPublishTask, upload: (path: string, index: number) => Promise<T>): Promise<T[]> {
  const root = join(getAppPaths().dataDir, 'publish-photos')
  await mkdir(root, { recursive: true })
  const dir = await mkdtemp(join(root, 'post-'))
  try {
    const paths = task.photoPaths || []
    const out: T[] = new Array(paths.length)
    let next = 0
    const worker = async () => {
      while (next < paths.length) {
        const index = next
        next += 1
        const file = join(dir, `${String(index + 1).padStart(2, '0')}.jpg`)
        await preparePhoto(paths[index], file)
        out[index] = await upload(file, index)
      }
    }
    const results = await Promise.allSettled([worker(), worker(), worker()])
    const failed = results.find((item): item is PromiseRejectedResult => item.status === 'rejected')
    if (failed) throw failed.reason
    return out
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

export function toCreatokPhotoEnvelope(task: CreatokPublishTask, objectKeys: string[], selectedMusic?: Record<string, unknown>) {
  const scheduleTime = task.scheduleAt ? Date.parse(task.scheduleAt) : NaN
  return {
    kind: 'tiktok_shop_photo',
    connection_uid: task.connectionUid,
    idempotency_key: task.idempotencyKey,
    media: { object_keys: objectKeys },
    provider_options: {
      post_type: task.photoMode === 'each' ? 'LINK_TO_ONE_PIC_ONE_PRODUCT' : 'LINK_TO_PRODUCT',
      product_links: photoProductLinks(task),
      title: photoCaption(task),
      is_ai_generated: Boolean(task.aiGenerated),
      ...(selectedMusic ? { selected_music: selectedMusic } : {}),
    },
    ...(Number.isFinite(scheduleTime) ? { schedule: { at: scheduleTime } } : {}),
    timezone: task.timezone || 'EST',
  }
}
