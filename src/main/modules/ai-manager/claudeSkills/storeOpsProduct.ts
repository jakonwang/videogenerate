/** 只改本机商品库：填真实尺寸、换封面加图、把款号和店铺商品对上。店铺一点都不动。 */
import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'
import { growthKindOf } from '../../../../shared/aiManagerGrowth'
import { normalizeProductCode } from '../../../../shared/productCode'
import { productCoverPath, withNewCover } from '../../../../shared/productCover'
import { cleanSizeMm } from '../../../../shared/productSize'
import { viralKindOf } from '../../../../shared/viralKinds'
import { CLEAR_EDGE } from '../../products/photoQuality'
import type { Product, ProductImageAsset } from '../../products/types'
import { deps, list, text, unique } from './storeOpsDeps'
import type { ClaudeSkill } from './types'

const MAX_SIZES = 50
const MAX_IMAGES = 6
const MAX_REAL = 6
const MAX_BIND = 20

/** 款号要在商品库里正好对上一个 */
function pick(library: Product[], value: unknown): Product {
  const code = normalizeProductCode(value)
  const hits = code ? library.filter((product) => normalizeProductCode(product.code) === code) : []
  if (hits.length !== 1) throw new Error(!code ? '没写款号' : hits.length ? `商品库里有 ${hits.length} 个商品都是 ${code}` : `商品库里没有 ${code}`)
  return hits[0]!
}

async function size(command: any) {
  const library = await deps().library()
  const wrong: string[] = []
  const ready: Array<{ product: Product; code: string; mm: number }> = []
  for (const row of list(command.items)) {
    try {
      const product = pick(library, row?.code)
      const code = normalizeProductCode(product.code)
      const kind = viralKindOf(product)
      if (!kind) throw new Error(`${code} 不是首饰，不用填尺寸`)
      const mm = cleanSizeMm(kind, row?.mm)
      if (!mm) throw new Error(`${code} 的尺寸 ${text(row?.mm, 20) || '（没写）'} 毫米不对劲`)
      if (ready.some((item) => item.product.id === product.id)) throw new Error(`${code} 写了两遍`)
      ready.push({ product, code, mm })
    } catch (error) { wrong.push((error as Error).message) }
  }
  if (wrong.length) return { do: 'size', status: 'failed' as const, message: `有对不上的，这一条整个没做：${wrong.join('；')}` }
  const done: unknown[] = []
  for (const { product, code, mm } of ready) {
    try {
      await deps().saveProduct({ id: product.id, name: product.name, type: product.type, realSizeMm: mm })
    } catch (error) { return { do: 'size', status: done.length ? 'partial' as const : 'failed' as const, message: `填了 ${done.length}/${ready.length} 个，${code} 没存进去：${text((error as Error)?.message)}`, detail: { done } } }
    done.push({ code, before: product.realSizeMm ?? null, after: mm })
  }
  return { do: 'size', status: 'done' as const, message: `填好 ${done.length} 个款的真实尺寸`, detail: { done } }
}

const pathsOf = (command: any) => ({ cover: text(command.cover, 500), add: unique(list(command.add), 500), real: unique(list(command.real), 500) })

async function readImage(path: string, productId: string): Promise<ProductImageAsset> {
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path)) throw new Error(`要写这台电脑上的完整图片路径：${path}`)
  if (!/\.(png|jpe?g|webp)$/i.test(path)) throw new Error(`不是图片：${path}`)
  const info = await stat(path).catch(() => null)
  if (!info?.isFile()) throw new Error(`没找到这张图：${path}`)
  const edge = await deps().shortEdge(path)
  if (!edge) throw new Error(`这张图打不开：${path}`)
  if (edge < CLEAR_EDGE) throw new Error(`这张图太小（短边 ${edge}，至少要 ${CLEAR_EDGE}）：${path}`)
  const now = deps().now()
  return { id: randomUUID(), productId, filePath: path, fileName: basename(path), fileSize: info.size, thumbnailPath: path, createdAt: now, updatedAt: now }
}

/** cover 当封面和标准原图；add 加到图片里；real 当实拍图。原来的图都留着 */
async function productImages(command: any) {
  const product = pick(await deps().library(), command.code)
  const { cover, add, real } = pathsOf(command)
  const had = product.realPhotoPaths || []
  if (had.length + real.length > MAX_REAL) throw new Error(`实拍图最多 ${MAX_REAL} 张，现在已经有 ${had.length} 张`)
  // 全部图都看过没问题才存
  const added = []
  for (const path of add) added.push(await readImage(path, product.id))
  for (const path of real) await readImage(path, product.id)
  const first = cover ? await readImage(cover, product.id) : undefined
  const before = productCoverPath(product)
  const images = [...(product.images || []), ...added]
  await deps().saveProduct({
    id: product.id, name: product.name, type: product.type,
    ...(first ? withNewCover({ ...product, images }, first) : added.length ? { images } : {}),
    ...(real.length ? { realPhotoPaths: [...had, ...real] } : {}),
  })
  return {
    do: 'product_images', status: 'done' as const,
    message: `${normalizeProductCode(product.code)}：${[first ? '换了封面和标准原图' : '', added.length ? `加了 ${added.length} 张图` : '', real.length ? `加了 ${real.length} 张实拍图` : ''].filter(Boolean).join('，')}，原来的图都还在`,
    detail: { coverBefore: before || null },
  }
}

/** 款号和店铺商品对应：有一个冲突，整条不做 */
async function bind(command: any) {
  const library = await deps().library()
  const product = pick(library, command.code)
  const code = normalizeProductCode(product.code)
  const wanted = unique(list(command.productIds), 40)
  const rows = await deps().storeByIds(wanted)
  const wrong: string[] = []
  for (const productId of wanted) {
    const hits = rows.filter((row) => row.productId === productId)
    const row = hits[0]
    const other = library.find((item) => item.id !== product.id && item.tiktokProductIds?.includes(productId))
    if (hits.length !== 1) wrong.push(`${productId}：${hits.length ? '几家店都有这个编号' : '店铺商品里没有，先同步店铺'}`)
    else if (row!.conflict) wrong.push(`${productId}：标题和规格写的款号不一样，要你先定是哪个`)
    else if (row!.codes.length > 1) wrong.push(`${productId}：一条链接里有好几个款（${row!.codes.join('、')}）`)
    else if (row!.codes.length && row!.codes[0] !== code) wrong.push(`${productId}：现在是 ${row!.codes[0]}`)
    else if (!row!.codes.length && growthKindOf(row!.title) === 'mix') wrong.push(`${productId}：是好几种首饰混着卖的链接`)
    else if (other) wrong.push(`${productId}：已经对应给 ${other.code || other.name}`)
  }
  if (wrong.length) return { do: 'bind', status: 'failed' as const, message: `有冲突，这一条整个没做：${wrong.join('；')}` }
  const before = product.tiktokProductIds || []
  const fresh = rows.filter((row) => !row.codes.length)
  if (fresh.length) await deps().setCode(fresh.map((row) => row.id), code)
  try {
    await deps().linkProduct(product.id, [...before, ...wanted])
  } catch (error) {
    return { do: 'bind', status: fresh.length ? 'partial' as const : 'failed' as const, message: `${fresh.length ? '店铺商品那边认好款号了，' : ''}商品库这边没存进去：${text((error as Error)?.message)}` }
  }
  return { do: 'bind', status: 'done' as const, message: `${code} 对上了 ${wanted.length} 个店铺商品`, detail: { before, newlyCoded: fresh.map((row) => row.productId) } }
}

export const storeProductSkills: ClaudeSkill[] = [
  {
    do: 'size', group: 'product', max: MAX_SIZES, run: size, count: (command) => Math.max(1, list(command.items).length),
    check: (command) => {
      const items = list(command.items)
      if (!items.length) throw new Error('没写要填哪些款的尺寸')
      if (items.some((item) => !text(item?.code) || !(Number(item?.mm) > 0))) throw new Error('每个款都要写款号 code 和毫米数 mm')
    },
    about: '给款号填真实尺寸（毫米）：耳环写单只从上到下，项链写吊坠，手链脚链写最大的装饰，戒指写戒面。要用户量过或说过的数，不能猜', example: { do: 'size', items: [{ code: 'A-291', mm: 12 }] },
  },
  {
    do: 'product_images', group: 'product', max: 20, run: productImages,
    check: (command) => {
      const { cover, add, real } = pathsOf(command)
      if (!text(command.code)) throw new Error('没写款号')
      if (!cover && !add.length && !real.length) throw new Error('没写图片路径')
      if (add.length > MAX_IMAGES || real.length > MAX_REAL) throw new Error(`一次最多加 ${MAX_IMAGES} 张图`)
    },
    about: `给款号换封面加图，用这台电脑上的图片路径：cover 当封面和标准原图，add 加普通图，real 加实拍图。短边至少 ${CLEAR_EDGE}，旧图都留着`, example: { do: 'product_images', code: 'A-291', cover: 'D:/图片/A-291.jpg' },
  },
  {
    do: 'bind', group: 'product', max: MAX_BIND, run: bind, count: (command) => Math.max(1, list(command.productIds).length),
    check: (command) => { if (!text(command.code) || !list(command.productIds).length) throw new Error('要写款号 code 和店铺商品编号 productIds') },
    about: '把款号和店铺商品对应起来，只改本机。店铺商品已经是别的款、有冲突、一条链接卖几个款的，整条不做', example: { do: 'bind', code: 'A-291', productIds: ['1731234567890123456'] },
  },
]
