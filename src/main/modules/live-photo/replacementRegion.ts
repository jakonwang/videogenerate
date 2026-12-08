import { transferSceneTone } from './colorTransfer'
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
let sharp: any
async function ensureSharp() {
  if (!sharp) {
    const module = await import('sharp')
    sharp = module.default || module
  }
  return sharp
}

import type { LivePhotoReplacementRegion } from './types'

export type LivePhotoPixelBounds = {
  left: number
  top: number
  width: number
  height: number
}

export type LivePhotoReplacementGeometry = {
  imageWidth: number
  imageHeight: number
  target: LivePhotoPixelBounds
  context: LivePhotoPixelBounds
  writeback: LivePhotoPixelBounds
  /** 贴回时完全用 AI 结果的区域（框外留余量，新商品比框大也不会被渐变边缘吃掉） */
  core?: LivePhotoPixelBounds
}

/**
 * 交给 AI 的方图至少占画面短边的这个比例。框只标「放在哪」，
 * AI 要看得到耳朵、脸、手指这些参照物，才能按商品真实比例画，而不是按框的大小去填。
 */
const MIN_CONTEXT_SHORT_SIDE_RATIO = 0.45
/** 贴回区域至少占交给 AI 那张方图边长的比例 */
const MIN_WRITEBACK_CONTEXT_RATIO = 0.55

const MIN_REGION_SIZE = 0.01
export const LIVE_PHOTO_AUTO_REGION_MIN_CONFIDENCE = 0.75

function clamp(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value))
}

export function normalizeLivePhotoReplacementRegion(
  input: Partial<LivePhotoReplacementRegion> | null | undefined,
  fallback?: Pick<LivePhotoReplacementRegion, 'source' | 'revision' | 'updatedAt'>,
): LivePhotoReplacementRegion | null {
  if (!input) return null
  const x = Number(input.x)
  const y = Number(input.y)
  const width = Number(input.width)
  const height = Number(input.height)
  if (![x, y, width, height].every(Number.isFinite)) return null
  if (width < MIN_REGION_SIZE || height < MIN_REGION_SIZE) return null
  const left = clamp(x, 0, 1 - MIN_REGION_SIZE)
  const top = clamp(y, 0, 1 - MIN_REGION_SIZE)
  const right = clamp(x + width, left + MIN_REGION_SIZE, 1)
  const bottom = clamp(y + height, top + MIN_REGION_SIZE, 1)
  const confidenceValue = Number(input.confidence)
  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    source: input.source === 'manual' ? 'manual' : fallback?.source || 'auto',
    confidence: Number.isFinite(confidenceValue) ? clamp(confidenceValue, 0, 1) : undefined,
    revision: Math.max(1, Math.floor(Number(input.revision || fallback?.revision || 1))),
    updatedAt: Math.max(1, Number(input.updatedAt || fallback?.updatedAt || Date.now())),
  }
}

export function normalizeAutoLocatedLivePhotoReplacementRegion(
  input: Partial<LivePhotoReplacementRegion> | null | undefined,
  timestamp = Date.now(),
): LivePhotoReplacementRegion | null {
  if (!input) return null
  const x = Number(input.x)
  const y = Number(input.y)
  const width = Number(input.width)
  const height = Number(input.height)
  const confidence = Number(input.confidence)
  if (![x, y, width, height, confidence].every(Number.isFinite)) return null
  if (x < 0 || y < 0 || width < MIN_REGION_SIZE || height < MIN_REGION_SIZE) return null
  if (x + width > 1 || y + height > 1 || confidence < LIVE_PHOTO_AUTO_REGION_MIN_CONFIDENCE || confidence > 1) return null
  return {
    x,
    y,
    width,
    height,
    source: 'auto',
    confidence,
    revision: 1,
    updatedAt: Math.max(1, timestamp),
  }
}

function expandedBounds(
  target: LivePhotoPixelBounds,
  imageWidth: number,
  imageHeight: number,
  scale: number,
  square: boolean,
  minSide = 0,
): LivePhotoPixelBounds {
  const centerX = target.left + target.width / 2
  const centerY = target.top + target.height / 2
  let width = Math.max(1, target.width * scale, minSide)
  let height = Math.max(1, target.height * scale, minSide)
  if (square) {
    const side = Math.min(Math.max(width, height), imageWidth, imageHeight)
    width = side
    height = side
  }
  width = Math.min(imageWidth, Math.round(width))
  height = Math.min(imageHeight, Math.round(height))
  const left = clamp(Math.round(centerX - width / 2), 0, imageWidth - width)
  const top = clamp(Math.round(centerY - height / 2), 0, imageHeight - height)
  return { left, top, width, height }
}

function intersectBounds(bounds: LivePhotoPixelBounds, container: LivePhotoPixelBounds): LivePhotoPixelBounds {
  const left = Math.max(bounds.left, container.left)
  const top = Math.max(bounds.top, container.top)
  const right = Math.min(bounds.left + bounds.width, container.left + container.width)
  const bottom = Math.min(bounds.top + bounds.height, container.top + container.height)
  return {
    left,
    top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  }
}

export function resolveLivePhotoReplacementGeometry(input: {
  region: LivePhotoReplacementRegion
  imageWidth: number
  imageHeight: number
  /**
   * 交给 AI 的那块必须盖住整个商品框：盖不住就整张图交给 AI（不再强制正方形）。
   * 擦除用：手里捏着的长项链框比正方形高，方块外面的链子擦不掉，贴回后指缝和手下面还留着旧链子（2026-12-08 D-15）
   */
  coverTarget?: boolean
}): LivePhotoReplacementGeometry {
  const imageWidth = Math.max(1, Math.round(input.imageWidth))
  const imageHeight = Math.max(1, Math.round(input.imageHeight))
  const normalized = normalizeLivePhotoReplacementRegion(input.region)
  if (!normalized) throw new Error('Invalid Live Photo replacement region')
  const left = clamp(Math.floor(normalized.x * imageWidth), 0, imageWidth - 1)
  const top = clamp(Math.floor(normalized.y * imageHeight), 0, imageHeight - 1)
  const right = clamp(Math.ceil((normalized.x + normalized.width) * imageWidth), left + 1, imageWidth)
  const bottom = clamp(Math.ceil((normalized.y + normalized.height) * imageHeight), top + 1, imageHeight)
  const target = { left, top, width: right - left, height: bottom - top }
  const shortSide = Math.min(imageWidth, imageHeight)
  let context = expandedBounds(target, imageWidth, imageHeight, 3, true, shortSide * MIN_CONTEXT_SHORT_SIDE_RATIO)
  if (input.coverTarget && !containsWithMargin(context, target, Math.round(shortSide * 0.03), imageWidth, imageHeight)) {
    context = { left: 0, top: 0, width: imageWidth, height: imageHeight }
  }
  const writeback = intersectBounds(
    expandedBounds(target, imageWidth, imageHeight, 2.4, false, context.width * MIN_WRITEBACK_CONTEXT_RATIO),
    context,
  )
  const core = intersectBounds(expandedBounds(target, imageWidth, imageHeight, 1.6, false), writeback)
  return {
    imageWidth,
    imageHeight,
    target,
    context,
    writeback,
    core,
  }
}

/** inner 是否在 outer 里面、四周至少留 margin（贴着整张图边的那一侧不用留） */
function containsWithMargin(outer: LivePhotoPixelBounds, inner: LivePhotoPixelBounds, margin: number, imageWidth: number, imageHeight: number) {
  const leftOk = outer.left === 0 || inner.left - outer.left >= margin
  const topOk = outer.top === 0 || inner.top - outer.top >= margin
  const rightOk = outer.left + outer.width === imageWidth || outer.left + outer.width - (inner.left + inner.width) >= margin
  const bottomOk = outer.top + outer.height === imageHeight || outer.top + outer.height - (inner.top + inner.height) >= margin
  return leftOk && topOk && rightOk && bottomOk && inner.left >= outer.left && inner.top >= outer.top && inner.left + inner.width <= outer.left + outer.width && inner.top + inner.height <= outer.top + outer.height
}

/** 出图接口支持的比例里最接近 width:height 的 */
export function nearestImageAspectRatio(width: number, height: number) {
  const options: Array<[string, number]> = [['1:1', 1], ['3:4', 3 / 4], ['4:3', 4 / 3], ['2:3', 2 / 3], ['3:2', 3 / 2], ['9:16', 9 / 16], ['16:9', 16 / 9]]
  const ratio = width / Math.max(1, height)
  return options.reduce((best, item) => (Math.abs(Math.log(item[1] / ratio)) < Math.abs(Math.log(best[1] / ratio)) ? item : best))[0]
}

export async function prepareLivePhotoReplacementCrop(input: {
  scenePath: string
  outputPath: string
  region: LivePhotoReplacementRegion
  coverTarget?: boolean
}) {
  await ensureSharp()
  try {
    const metadata = await sharp(input.scenePath, { failOn: 'error' }).rotate().metadata()
    if (!metadata.width || !metadata.height) throw new Error('scene dimensions are unavailable')
    const geometry = resolveLivePhotoReplacementGeometry({
      region: input.region,
      imageWidth: metadata.width,
      imageHeight: metadata.height,
      coverTarget: input.coverTarget,
    })
    await mkdir(dirname(input.outputPath), { recursive: true })
    await sharp(input.scenePath, { failOn: 'error' })
      .rotate()
      .extract(geometry.context)
      .png()
      .toFile(input.outputPath)
    return { path: input.outputPath, geometry }
  } catch (error) {
    throw new Error(`Live Photo scene crop failed for ${input.scenePath}: ${String((error as Error)?.message || error)}`)
  }
}

function smoothStep(value: number) {
  const normalized = clamp(value, 0, 1)
  return normalized * normalized * (3 - 2 * normalized)
}

/** core 离贴回范围的边（不是整张图的边）至少留出 feather 宽，留不出就往里缩 core */
function insetFromWritebackEdges(core: LivePhotoPixelBounds, writeback: LivePhotoPixelBounds, feather: number, imageWidth: number, imageHeight: number): LivePhotoPixelBounds {
  let left = core.left
  let top = core.top
  let right = core.left + core.width
  let bottom = core.top + core.height
  const wbRight = writeback.left + writeback.width
  const wbBottom = writeback.top + writeback.height
  if (writeback.left > 0) left = Math.max(left, writeback.left + feather)
  if (writeback.top > 0) top = Math.max(top, writeback.top + feather)
  if (wbRight < imageWidth) right = Math.min(right, wbRight - feather)
  if (wbBottom < imageHeight) bottom = Math.min(bottom, wbBottom - feather)
  if (right - left < 2 || bottom - top < 2) return core
  return { left, top, width: right - left, height: bottom - top }
}

function buildFeatherMask(input: {
  width: number
  height: number
  target: LivePhotoPixelBounds
  writeback: LivePhotoPixelBounds
}) {
  const { width, height, target, writeback } = input
  const targetLeft = clamp(target.left - writeback.left, 0, width - 1)
  const targetTop = clamp(target.top - writeback.top, 0, height - 1)
  const targetRight = clamp(target.left + target.width - writeback.left, targetLeft + 1, width)
  const targetBottom = clamp(target.top + target.height - writeback.top, targetTop + 1, height)
  const alpha = Buffer.alloc(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const horizontal = x < targetLeft
        ? x / Math.max(1, targetLeft)
        : x >= targetRight
          ? (width - 1 - x) / Math.max(1, width - targetRight)
          : 1
      const vertical = y < targetTop
        ? y / Math.max(1, targetTop)
        : y >= targetBottom
          ? (height - 1 - y) / Math.max(1, height - targetBottom)
          : 1
      alpha[y * width + x] = Math.round(255 * smoothStep(Math.min(horizontal, vertical)))
    }
  }
  return alpha
}

export async function compositeLivePhotoReplacementCrop(input: {
  scenePath: string
  generatedCropPath: string
  outputPath: string
  geometry: LivePhotoReplacementGeometry
}) {
  await ensureSharp()
  try {
    const { context, writeback } = input.geometry
    // 羽化带至少要这么宽：商品框很大时 core 会顶到贴回范围的边，那条边就没有过渡，贴回的方块一亮一暗成了接缝（2026-12-08 D-15）
    const feather = Math.max(8, Math.round(Math.min(writeback.width, writeback.height) * 0.08))
    const target = insetFromWritebackEdges(input.geometry.core ?? input.geometry.target, writeback, feather, input.geometry.imageWidth, input.geometry.imageHeight)
    const relative = {
      left: writeback.left - context.left,
      top: writeback.top - context.top,
      width: writeback.width,
      height: writeback.height,
    }
    const generated = await sharp(input.generatedCropPath, { failOn: 'error' })
      .rotate()
      .resize(context.width, context.height, { fit: 'fill' })
      .extract(relative)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const mask = buildFeatherMask({
      width: writeback.width,
      height: writeback.height,
      target,
      writeback,
    })
    // AI 常把整块调亮 / 调暖（皮肤尤其）：大范围明暗、色调换回原图的，擦掉旧商品的细节保留
    const scene = await sharp(input.scenePath, { failOn: 'error' }).rotate().extract(writeback).removeAlpha().raw().toBuffer()
    const toned = transferSceneTone({ ai: generated.data, reference: scene, width: writeback.width, height: writeback.height })
    toned.copy(generated.data)
    const rgba = Buffer.alloc(writeback.width * writeback.height * 4)
    for (let index = 0; index < writeback.width * writeback.height; index += 1) {
      rgba[index * 4] = generated.data[index * 3] || 0
      rgba[index * 4 + 1] = generated.data[index * 3 + 1] || 0
      rgba[index * 4 + 2] = generated.data[index * 3 + 2] || 0
      rgba[index * 4 + 3] = mask[index] || 0
    }
    const overlay = await sharp(rgba, {
      raw: { width: writeback.width, height: writeback.height, channels: 4 },
    }).png().toBuffer()
    await mkdir(dirname(input.outputPath), { recursive: true })
    await sharp(input.scenePath, { failOn: 'error' })
      .rotate()
      .composite([{ input: overlay, left: writeback.left, top: writeback.top }])
      .png()
      .toFile(input.outputPath)
    const outputMetadata = await sharp(input.outputPath, { failOn: 'error' }).metadata()
    if (outputMetadata.width !== input.geometry.imageWidth || outputMetadata.height !== input.geometry.imageHeight) {
      throw new Error(
        `output canvas mismatch: expected ${input.geometry.imageWidth}x${input.geometry.imageHeight}, received ${outputMetadata.width || 0}x${outputMetadata.height || 0}`,
      )
    }
    return input.outputPath
  } catch (error) {
    throw new Error(`Live Photo crop composite failed for ${input.generatedCropPath}: ${String((error as Error)?.message || error)}`)
  }
}

/**
 * 给「位置和大小检查」用：原图和结果图按同一块区域裁出来，原图上画出框。
 * 两张图同一视角、同一比例，AI 才好对比商品位置和大小。
 */
export async function prepareLivePhotoPlacementReviewCrops(input: {
  scenePath: string
  stillPath: string
  region: LivePhotoReplacementRegion
  sceneOutputPath: string
  stillOutputPath: string
}) {
  await ensureSharp()
  const metadata = await sharp(input.scenePath, { failOn: 'error' }).rotate().metadata()
  if (!metadata.width || !metadata.height) throw new Error('scene dimensions are unavailable')
  const geometry = resolveLivePhotoReplacementGeometry({ region: input.region, imageWidth: metadata.width, imageHeight: metadata.height })
  const { context, target } = geometry
  const stroke = Math.max(2, Math.round(context.width / 160))
  const box = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${context.width}" height="${context.height}">` +
      `<rect x="${target.left - context.left}" y="${target.top - context.top}" width="${target.width}" height="${target.height}" fill="none" stroke="#00e5ff" stroke-width="${stroke}"/>` +
      `</svg>`,
  )
  await mkdir(dirname(input.sceneOutputPath), { recursive: true })
  await sharp(input.scenePath, { failOn: 'error' })
    .rotate()
    .extract(context)
    .composite([{ input: box, left: 0, top: 0 }])
    .png()
    .toFile(input.sceneOutputPath)
  // 结果图可能被平台改了尺寸：先缩放到原图大小再裁同一块
  await sharp(input.stillPath, { failOn: 'error' })
    .rotate()
    .resize(geometry.imageWidth, geometry.imageHeight, { fit: 'fill' })
    .extract(context)
    .png()
    .toFile(input.stillOutputPath)
  return geometry
}
