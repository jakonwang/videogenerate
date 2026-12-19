/**
 * 图文选图：按商品带出图片、发过的图、相似图。主进程和界面共用。
 * 指纹不只看文件：裁掉一点边、调色、左右翻转、重新压缩都算同一张。
 */

/** product = 商品库里的图；shot = 缺图时出的随拍图；scene = 换景图；template = 品牌模板图；live = 实况图静帧；frame = 从视频里拆的图 */
export type PhotoSource = 'product' | 'shot' | 'scene' | 'template' | 'live' | 'frame'
export type ProductPhoto = {
  path: string
  source: PhotoSource
  /** 软件用 AI 生成或重画的：发的时候要标 AI */
  ai: boolean
  createdAt: number
  /** AI 出好了但没检查成：不自动挑 */
  unchecked?: boolean
}
/** 选商品列表的一行 */
export type PhotoProductRow = { id: string; name: string; code?: string; coverPath?: string; count: number; tiktokProductIds: string[] }

export type PhotoUse = {
  taskId: string
  /** 那条图文里的第几张（0 起） */
  index: number
  path: string
  sign: string[]
  account: string
  accountUid: string
  at: number
}
export type PhotoCheck = {
  path: string
  ai: boolean
  /** 以前发过：最近一次 */
  used?: { account: string; at: number; times: number }
  /** 在另一条还没发的图文里 */
  inDraft?: boolean
  /** 和这批里更靠前的第几张几乎一样（0 起） */
  sameAs?: number
  /** 短边像素太小，发出去会糊 */
  small?: boolean
}

export const PHOTO_MIN_SHORT_EDGE = 720
/** 自动挑图的张数：官方建议 5～7 张 */
export const PHOTO_AUTO_COUNT = 6

const GRID = 16
/** 灰度正方形（边长 size）里取一块，缩成 17×16 再比左右明暗 → 256 位指纹 */
function gridHash(gray: ArrayLike<number>, size: number, [left, top, scale]: readonly [number, number, number], mirror = false): string {
  const span = size * scale
  const cell = (column: number, row: number) => {
    const x0 = Math.floor(size * left + (column * span) / (GRID + 1)); const x1 = Math.max(x0 + 1, Math.floor(size * left + ((column + 1) * span) / (GRID + 1)))
    const y0 = Math.floor(size * top + (row * span) / GRID); const y1 = Math.max(y0 + 1, Math.floor(size * top + ((row + 1) * span) / GRID))
    let sum = 0
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) sum += gray[y * size + (mirror ? size - 1 - x : x)]!
    return sum / ((x1 - x0) * (y1 - y0))
  }
  let hex = ''
  let nibble = 0
  for (let i = 0; i < GRID * GRID; i += 1) {
    const row = Math.floor(i / GRID)
    const column = i % GRID
    nibble = (nibble << 1) | (cell(column, row) - cell(column + 1, row) > 2 ? 1 : 0)
    if (i % 4 === 3) { hex += nibble.toString(16); nibble = 0 }
  }
  return hex
}

const FULL = [0, 0, 1] as const
/** 四边裁掉一点、只裁一边或一角的样子：[左, 上, 剩多少] */
const CROPS: Array<readonly [number, number, number]> = [
  FULL,
  ...[0.95, 0.9, 0.85].map((scale) => [(1 - scale) / 2, (1 - scale) / 2, scale] as const),
  ...[0, 0.5, 1].flatMap((x) => [0, 0.5, 1].filter((y) => x !== 0.5 || y !== 0.5).map((y) => [x * 0.06, y * 0.06, 0.94] as const)),
]
/** 第 1 个是整张，后面是裁过边的和左右翻转的样子 */
export function photoSignature(gray: ArrayLike<number>, size: number): string[] {
  return [...CROPS.map((crop) => gridHash(gray, size, crop)), gridHash(gray, size, FULL, true)]
}

const bitCount = (value: number) => {
  let x = value - ((value >>> 1) & 0x55555555)
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24
}
/** 一次比几万对：先拆成整数并记住，逐字符比会把软件卡住 */
const packed = new WeakMap<string[], Uint32Array[]>()
function packSigns(signs: string[]): Uint32Array[] {
  let hit = packed.get(signs)
  if (!hit) {
    hit = signs.map((sign) => Uint32Array.from({ length: sign.length / 8 }, (_, i) => parseInt(sign.slice(i * 8, i * 8 + 8), 16)))
    packed.set(signs, hit)
  }
  return hit
}
/** 0 = 一样，1 = 完全不同；按有明暗变化的地方算，白底图不会因为都是白的就当成同一张 */
function signDistance(a: Uint32Array, b: Uint32Array) {
  let diff = 0
  let either = 0
  for (let i = 0; i < a.length; i += 1) {
    diff += bitCount(a[i]! ^ b[i]!)
    either += bitCount(a[i]! | b[i]!)
  }
  return either < 12 ? (diff ? 1 : 0) : diff / either
}
export const SAME_PHOTO_DISTANCE = 0.25
/** a 整张对 b 的各种裁法，再反过来 */
export function samePhoto(a?: string[], b?: string[]): boolean {
  if (!a?.length || !b?.length) return false
  const left = packSigns(a)
  const right = packSigns(b)
  return right.some((sign) => signDistance(left[0]!, sign) <= SAME_PHOTO_DISTANCE) || left.some((sign) => signDistance(right[0]!, sign) <= SAME_PHOTO_DISTANCE)
}

const SOURCE_RANK: Record<PhotoSource, number> = { product: 0, shot: 1, template: 2, scene: 3, live: 4, frame: 9 }
/** 自动挑一组：没发过、不重复、够清楚；真图优先。视频拆图可能是别人拍的，不自动挑 */
export function autoPickPhotos(photos: ProductPhoto[], checks: Map<string, PhotoCheck>, count = PHOTO_AUTO_COUNT): string[] {
  return photos
    .map((photo, index) => ({ photo, index, check: checks.get(photo.path) }))
    .filter(({ photo, check }) => photo.source !== 'frame' && !photo.unchecked && check && !check.used && !check.inDraft && check.sameAs === undefined && !check.small)
    .sort((a, b) => SOURCE_RANK[a.photo.source] - SOURCE_RANK[b.photo.source] || a.index - b.index)
    .slice(0, count)
    .map(({ photo }) => photo.path)
}
