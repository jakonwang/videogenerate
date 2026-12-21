import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import sharp from 'sharp'
import type { ModelCredentials } from '../clone/types'
import { generateWithGrs, matchSceneColors, measureSceneDrift } from './pasteReplace'
import { nearestImageAspectRatio } from './replacementRegion'
import { computeCloseUpBox } from './videoCloseUp'
import type { LivePhotoReplacementRegion, LivePhotoWorkingScene } from './types'

/**
 * 先拉近、再换商品：远景图里的首饰只有几十到一百多像素，换好再放大细节就糊了，视频模型看不清会自己编。
 * 所以换商品之前就把场景裁近放大，并让 AI 把画面里原来的首饰全部清掉（不只是要换的那件），
 * 后面贴商品、融合都在这张「工作图」上做，商品按足够大的尺寸画出来。
 */

/** 换商品前可以拉得更近：放大后的画面会由 AI 重新清理一遍，不会只是一张放大的糊图 */
const MAX_ZOOM = 3
/** 商品在工作图里至少这么宽（像素） */
export const WORKING_PRODUCT_PX = 300
const MAX_WIDTH = 2160
/** 清理后商品以外的画面平均变化超过这么多，说明 AI 把人或背景改掉了 */
const MAX_CLEAN_DRIFT = 14

type Box = Pick<LivePhotoReplacementRegion, 'x' | 'y' | 'width' | 'height'>

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** 原图里的框 → 工作图里的框 */
export function toWorkingBox(box: Box, crop: Box): Box {
  const left = clamp01((box.x - crop.x) / crop.width)
  const top = clamp01((box.y - crop.y) / crop.height)
  return {
    x: left,
    y: top,
    width: clamp01((box.x + box.width - crop.x) / crop.width) - left,
    height: clamp01((box.y + box.height - crop.y) / crop.height) - top,
  }
}

/** 裁近放大；商品已经够大就返回 null（继续用原图） */
export async function createWorkingScene(input: { scenePath: string; region: LivePhotoReplacementRegion; outputDir: string }): Promise<LivePhotoWorkingScene | null> {
  const upright = await sharp(input.scenePath).rotate().toBuffer({ resolveWithObject: true })
  const W = upright.info.width
  const H = upright.info.height
  const crop = computeCloseUpBox(input.region, W, H, 9 / 16, MAX_ZOOM)
  if (!crop) return null
  const share = (input.region.width * W) / crop.width
  const width = Math.round(Math.min(MAX_WIDTH, Math.max(1080, WORKING_PRODUCT_PX / share)) / 2) * 2
  const height = Math.round((width * 16) / 9 / 2) * 2
  await mkdir(input.outputDir, { recursive: true })
  const key = createHash('sha1').update(`${input.scenePath}|${crop.left},${crop.top},${crop.width}|${width}`).digest('hex').slice(0, 12)
  const path = join(input.outputDir, `scene-near-${key}.png`)
  if (!existsSync(path)) await sharp(upright.data).extract(crop).resize(width, height, { fit: 'fill', kernel: 'lanczos3' }).png().toFile(path)
  return {
    path,
    zoom: crop.zoom,
    regionRevision: input.region.revision,
    crop: { x: crop.left / W, y: crop.top / H, width: crop.width / W, height: crop.height / H },
    productPx: Math.round(share * width),
  }
}

/**
 * 把画面里所有首饰清掉（要换的那件 + 原来就戴着的别的耳环、戒指、项链）。
 * AI 把人或背景改掉了就重画一次，还不行抛错，由调用方改走「只擦要换的那件」。
 */
export async function cleanSceneJewelry(input: { credentials: ModelCredentials; scenePath: string; region: LivePhotoReplacementRegion; outputPath: string }) {
  // 手机照片常带旋转标记：先摆正再给 AI，出来的方向才一致
  await mkdir(dirname(input.outputPath), { recursive: true })
  const scenePath = input.outputPath.replace(/\.png$/i, '-in.png')
  const upright = await sharp(input.scenePath).rotate().removeAlpha().png().toFile(scenePath)
  const W = upright.width
  const H = upright.height
  const pad = 0.4
  const left = Math.round(Math.max(0, input.region.x - input.region.width * pad) * W)
  const top = Math.round(Math.max(0, input.region.y - input.region.height * pad) * H)
  const rect = {
    width: Math.max(1, Math.min(W - left, Math.round(input.region.width * (1 + pad * 2) * W))),
    height: Math.max(1, Math.min(H - top, Math.round(input.region.height * (1 + pad * 2) * H))),
  }
  const productMask = await sharp({ create: { width: W, height: H, channels: 3, background: '#000' } })
    .composite([{ input: { create: { ...rect, channels: 3, background: '#fff' } }, left, top }])
    .png()
    .toBuffer()
  const prompt = [
    'Edit this phone photo: remove ALL jewelry from it: every earring, stud, ear cuff, ring, necklace and bracelet, on every ear, finger, neck and wrist.',
    'Where jewelry was, show the bare skin, ear lobe, fingers, fabric or background that would naturally be there. An empty ear piercing is just a tiny faint dot. Fingers that were holding an item keep exactly the same pinching pose.',
    'Keep everything else exactly the same: same person, same ear shape, same hair strands, nails, clothes, background, light, colors, framing and crop. Do not move, zoom or rotate anything.',
    'It must stay an ordinary phone photo: real skin with pores, fine hairs and small uneven tones. No smoothing, no beauty retouch, no studio look. Do not add any object, text or watermark.',
  ].join('\n')
  let drift = 0
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const aiPath = input.outputPath.replace(/\.png$/i, `-ai${attempt}.png`)
    const generated = await generateWithGrs({
      credentials: input.credentials,
      prompt,
      imagePaths: [scenePath],
      aspectRatio: nearestImageAspectRatio(W, H),
      outputPath: aiPath,
      uploadKeyPrefix: 'grsai-input/live-photo/clean',
      platformOnly: attempt > 1,
    })
    const resized = await sharp(await readFile(aiPath)).resize(W, H, { fit: 'fill', kernel: 'lanczos3' }).removeAlpha().png().toBuffer()
    const toned = await matchSceneColors({ image: resized, reference: scenePath, productMask })
    drift = await measureSceneDrift({ before: scenePath, after: toned, productMask })
    if (drift <= MAX_CLEAN_DRIFT) {
      await sharp(toned).png().toFile(input.outputPath)
      return { path: input.outputPath, model: generated.model, drift: Math.round(drift * 10) / 10 }
    }
  }
  throw new Error(`清理首饰时画面变动太大（${drift.toFixed(1)}）`)
}
