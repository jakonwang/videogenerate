import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { normalizeProductCode, type ProductCodeLink } from '../../../shared/productCode'
import { storeProductId } from '../../../shared/shopPlatform'
import { getAppPaths } from '../../lib/paths'
import { CLEAR_EDGE, photosTooSmall, samePicture, shortEdge } from '../products/photoQuality'
import { productsRepo } from '../products/repo'
import type { Product } from '../products/types'

/**
 * 以前从店铺一键建档存的是 300×300 的列表缩略图，这里换成同一张图的原图。
 * 只换软件自己存的那张；下载回来的必须是同一张图、而且更大，否则原样保留。不改店铺里的任何东西。
 */

type Deps = {
  links: (code: string) => Promise<ProductCodeLink[]>
  /** 店铺商品的主图和附图原图地址 */
  pictures: (link: ProductCodeLink) => Promise<string[]>
  download: (url: string) => Promise<Buffer>
}
const MAX_BYTES = 25 * 1024 * 1024
const defaultDeps: Deps = {
  links: async (code) => (await import('./service')).productCodesService.links(code),
  pictures: async (link) => {
    const { storeProductsRepo } = await import('../store-products/repo')
    return storeProductsRepo.get([storeProductId('tiktok', link.shopKey, link.productId)]).flatMap((item) => [item.image, ...item.images]).flatMap((image) => (image?.url ? [image.url] : []))
  },
  download: async (url) => {
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) })
    if (!response.ok) throw new Error(`HTTP_${response.status}`)
    if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('IMAGE_TOO_LARGE')
    return Buffer.from(await response.arrayBuffer())
  },
}
let deps = defaultDeps

/** 没换成的过几小时再试：多半是店里已经换了主图，或者平台上也没有大图 */
const RETRY_MS = 6 * 3600_000
const tried = new Map<string, number>()
const running = new Map<string, Promise<Product>>()

/** 软件自己存的小封面：建档时文件名就是款号。你自己传的、换过的不算 */
function savedCover(product: Product) {
  const code = normalizeProductCode(product.code)
  const image = product.images?.find((item) => item.filePath === product.coverImagePath)
  if (!code || !image) return undefined
  return normalizeProductCode(String(image.fileName || '').replace(/\.(jpe?g|png|webp)$/i, '')) === code ? image : undefined
}

/** 一个地址只留一次，地址里 ? 后面的不算 */
const distinct = (urls: Array<string | undefined>) => [...new Map(urls.filter((url): url is string => /^https:\/\//i.test(url || '')).map((url) => [url.split('?')[0], url])).values()]

async function upgrade(product: Product): Promise<Product> {
  const cover = savedCover(product)
  if (!cover) return product
  const edge = await shortEdge(cover.filePath)
  if (!edge || edge >= CLEAR_EDGE) return product
  const links = await deps.links(product.code!)
  const urls: Array<string | undefined> = links.map((link) => link.imageLarge)
  for (const link of links) urls.push(...(await deps.pictures(link).catch(() => [])))
  const { default: sharp } = await import('sharp')
  for (const url of distinct(urls).slice(0, 12)) {
    const data = await deps.download(url).catch(() => null)
    if (!data) continue
    const { width = 0, height = 0 } = await sharp(data).metadata().catch(() => ({ width: 0, height: 0 }))
    if (Math.min(width, height) < CLEAR_EDGE || !(await samePicture(cover.filePath, data))) continue
    const temp = join(getAppPaths().dataDir, 'tmp', `clear-image-${randomUUID()}`)
    await mkdir(temp, { recursive: true })
    try {
      const path = join(temp, `${product.code}.jpg`)
      const { data: jpeg, info } = await sharp(data).rotate().flatten({ background: '#ffffff' }).jpeg({ quality: 92 }).toBuffer({ resolveWithObject: true })
      await writeFile(path, jpeg)
      // 下载要一会儿，这期间你可能换了封面、删了图：以现在的为准
      const latest = (await productsRepo.list()).find((item) => item.id === product.id)
      if (!latest || latest.coverImagePath !== cover.filePath || savedCover(latest)?.id !== cover.id) return latest ?? product
      const at = Date.now()
      return await productsRepo.upsert({
        id: latest.id,
        name: latest.name,
        type: latest.type,
        // 换新编号 = 存成新文件，原来那张小图还在硬盘上
        images: latest.images!.map((image) => (image.id === cover.id ? { ...image, id: randomUUID(), filePath: path, thumbnailPath: path, fileSize: jpeg.length, width: info.width, height: info.height, updatedAt: at, isCover: true } : image)),
        coverImagePath: path,
        ...(latest.livePhotoReferenceImagePath === cover.filePath ? { livePhotoReferenceImagePath: path } : {}),
      })
    } finally {
      await rm(temp, { recursive: true, force: true }).catch(() => undefined)
    }
  }
  return product
}

/** 能换成大图就换，返回换好的商品；换不了、断网都返回原来的 */
export async function withClearImage(product: Product): Promise<Product> {
  const busy = running.get(product.id)
  if (busy) return await busy
  if (Date.now() - (tried.get(product.id) ?? 0) < RETRY_MS || !(await photosTooSmall(product))) return product
  const again = running.get(product.id)
  if (again) return await again
  tried.set(product.id, Date.now())
  const work = upgrade(product)
    .catch((error) => {
      console.warn('[product-codes] 没换成大图', product.code, String((error as Error)?.message || error).slice(0, 200))
      return product
    })
    .finally(() => running.delete(product.id))
  running.set(product.id, work)
  return await work
}

let sweep: Promise<number> | undefined
/** 店铺商品同步完顺手做：商品库里还是小图的，一个一个换 */
export function clearLibraryImages(): Promise<number> {
  sweep ??= (async () => {
    let done = 0
    for (const product of await productsRepo.list()) if ((await withClearImage(product)).coverImagePath !== product.coverImagePath) done += 1
    if (done) console.log(`[product-codes] ${done} 个商品的小图换成了原图`)
    return done
  })().finally(() => { sweep = undefined })
  return sweep
}

export function setClearImagesTestDependencies(next?: Partial<Deps>) {
  deps = { ...defaultDeps, ...next }
  tried.clear()
}
