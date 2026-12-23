import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import sharp from 'sharp'
import { productCoverPath } from '../../../shared/productCover'
import type { Product } from './types'

/** 短边到这么多像素才算看得清；店铺列表的缩略图只有 300 */
export const CLEAR_EDGE = 500

const edges = new Map<string, { stamp: string; edge: number }>()

/** 图的短边有多少像素；没有、打不开是 0 */
export async function shortEdge(path: string): Promise<number> {
  try {
    const file = await stat(path)
    const stamp = `${file.size}:${file.mtimeMs}`
    const known = edges.get(path)
    if (known?.stamp === stamp) return known.edge
    const { width = 0, height = 0 } = await sharp(path).metadata()
    const edge = Math.min(width, height)
    edges.set(path, { stamp, edge })
    return edge
  } catch {
    return 0
  }
}

const SIDE = 128
const TILE = 8
const small = async (image: string | Buffer) => {
  const upright = await sharp(image).rotate().flatten({ background: '#ffffff' }).toBuffer({ resolveWithObject: true })
  // 都先缩到 300 以内再比：一张是缩略图、一张是原图，锐度本来就不一样
  const even = await sharp(upright.data).resize(300, 300, { fit: 'inside', withoutEnlargement: true }).toBuffer()
  const data = await sharp(even).resize(SIDE, SIDE, { fit: 'fill' }).toColourspace('srgb').removeAlpha().raw().toBuffer()
  return { data, ratio: upright.info.width / upright.info.height }
}

/** 是不是同一张图（只差大小和压缩）。逐块比颜色：同一个模特、同样构图换了另一款耳环，那一小块就对不上 */
export async function samePicture(a: string | Buffer, b: string | Buffer): Promise<boolean> {
  const difference = await pictureDifference(a, b).catch(() => null)
  return difference !== null && difference.mean <= SAME_MEAN && difference.worst <= SAME_WORST
}
const SAME_MEAN = 4
const SAME_WORST = 12

export async function pictureDifference(a: string | Buffer, b: string | Buffer): Promise<{ mean: number; worst: number } | null> {
  const [x, y] = await Promise.all([small(a), small(b)])
  if (Math.abs(x.ratio / y.ratio - 1) > 0.03) return null
  let total = 0
  let worst = 0
  for (let top = 0; top < SIDE; top += TILE) {
    for (let left = 0; left < SIDE; left += TILE) {
      let tile = 0
      for (let row = top; row < top + TILE; row += 1) {
        for (let at = (row * SIDE + left) * 3; at < (row * SIDE + left + TILE) * 3; at += 1) tile += Math.abs(x.data[at]! - y.data[at]!)
      }
      total += tile
      worst = Math.max(worst, tile / (TILE * TILE * 3))
    }
  }
  return { mean: total / (SIDE * SIDE * 3), worst }
}

const files = (paths: unknown[]) => [...new Set(paths.map((path) => String(path ?? '').trim()))].filter((path) => path && existsSync(path))
const galleryOf = (product: Product) => files([productCoverPath(product), ...(product.images ?? []).map((image) => image.filePath)])
const realOf = (product: Product) => files(product.realPhotoPaths ?? [])

/**
 * 这个商品自己的图，最适合给 AI 看款式的在前。只在它自己的图里挑，不去别的商品找。
 * 封面够清楚就用封面；太小时依次换：封面同一张的大图、你拍的实拍图、其余够清楚的图（按你排的先后）。
 * 其余的不比谁更锐：尺码表、满是字的图最锐，却看不出款式。
 */
export async function productPhotos(product: Product): Promise<string[]> {
  const gallery = galleryOf(product)
  const cover = gallery[0]
  const real = realOf(product).filter((path) => !gallery.includes(path))
  if (!cover) return real
  if ((await shortEdge(cover)) >= CLEAR_EDGE) return gallery
  const clear: string[] = []
  for (const path of [...real, ...gallery.slice(1)]) if ((await shortEdge(path)) >= CLEAR_EDGE) clear.push(path)
  if (!clear.length) {
    // 都不够清楚，封面又打不开：别拿一张坏图去做
    const readable: string[] = []
    for (const path of gallery) if (await shortEdge(path)) readable.push(path)
    return readable.length ? readable : gallery
  }
  const same: string[] = []
  for (const path of clear) if (await samePicture(cover, path)) same.push(path)
  return [...new Set([...same, ...clear, ...gallery])]
}

/** 有图，但没有一张够清楚：AI 容易把款式看错 */
export async function photosTooSmall(product: Product): Promise<boolean> {
  const all = [...galleryOf(product), ...realOf(product)]
  for (const path of all) if ((await shortEdge(path)) >= CLEAR_EDGE) return false
  return all.length > 0
}
