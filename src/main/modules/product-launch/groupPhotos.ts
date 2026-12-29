/**
 * 上新：一次拖进来很多张实拍照片，自动按款分组、起名、认品类，并说清楚哪张太暗、太糊、太小。
 * 亮度清晰度在本机算；分组只用一次 AI 看图，AI 没看成就每张算一款，让人自己合。
 */
import { existsSync } from 'node:fs'
import { basename, extname } from 'node:path'
import sharp from 'sharp'
import { BRAND_CATEGORIES, type BrandCategory } from '../../../shared/brandTemplates'
import { parseLooseJson } from '../../../shared/looseJson'
import { isValidProductCode, normalizeProductCode } from '../../../shared/productCode'
import { LAUNCH_GROUP_MAX_PHOTOS, LAUNCH_MAX_PHOTOS, type LaunchPhotoGroup, type LaunchPhotoQuality } from '../../../shared/productLaunch'
import type { generateChatCompletion } from '../clone/unifiedChat'

const text = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim()
const IMAGE = /\.(jpe?g|png|webp)$/i
/** 发给 AI 的边长：一次几十张，太大会超时 */
const ASK_SIDE = 512
const GRID = 8

export type SameProduct = NonNullable<LaunchPhotoGroup['sameProduct']>
export type GroupPhotosDeps = {
  credentials: () => Promise<any>
  chat: typeof generateChatCompletion
  sameProduct: (input: { paths: string[]; code?: string }) => Promise<SameProduct | undefined>
}

/** 首饰照片背景大多是一片纯色，整张算会误报糊：切成小格，看最清楚的那几格 */
export async function photoQuality(path: string): Promise<LaunchPhotoQuality> {
  const { width = 0, height = 0 } = await sharp(path).metadata()
  if (Math.min(width, height) < 400) return 'small'
  const { data, info } = await sharp(path).rotate().flatten({ background: '#ffffff' }).resize(960, 960, { fit: 'inside', withoutEnlargement: true }).greyscale().raw().toBuffer({ resolveWithObject: true })
  const [w, h] = [info.width, info.height]
  const cells = Array.from({ length: GRID * GRID }, () => ({ sum: 0, square: 0, count: 0 }))
  const levels = new Array<number>(256).fill(0)
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const at = y * w + x
      levels[data[at]] += 1
      if (!x || !y || x === w - 1 || y === h - 1) continue
      const edge = 4 * data[at] - data[at - 1] - data[at + 1] - data[at - w] - data[at + w]
      const cell = cells[Math.floor((y * GRID) / h) * GRID + Math.floor((x * GRID) / w)]
      cell.sum += edge
      cell.square += edge * edge
      cell.count += 1
    }
  }
  // 最亮的一成像素也很暗，才算暗：深色布上拍的首饰不算
  let bright = 255
  for (let seen = 0; bright > 0; bright -= 1) if ((seen += levels[bright]) > w * h * 0.1) break
  if (bright < 80) return 'dark'
  const sharpest = cells.map((cell) => (cell.count ? Math.sqrt(Math.max(0, cell.square / cell.count - (cell.sum / cell.count) ** 2)) : 0)).sort((a, b) => b - a)
  return sharpest[2] < 5 ? 'blurry' : 'ok'
}

export const buildGroupPhotosPrompt = (names: string[]) =>
  [
    `${names.length} photos taken by a jewelry seller are attached, numbered from 1. File names: ${names.map((name, index) => `${index + 1}=${name}`).join(', ')}.`,
    'Group the photos by product. Photos belong to the same group only if they show the same design: the same motifs in the same order. The same design in another color belongs to the same group. A different design is another group. If unsure, keep them apart.',
    'If a photo shows only packaging or no product at all, still put it in a group of its own.',
    `For each group give "name": short Simplified Chinese name, 3-10 characters, what a shop would call it, e.g. 草莓雏菊手链; "category": ${BRAND_CATEGORIES.join('|')}; "note": Simplified Chinese, under 30 characters: metal color and the motifs in order, e.g. 银色 · 草莓、圆钻、雏菊. Only what is visible.`,
    'Put the clearest photo of the whole product first in each group. Every photo must be in exactly one group.',
    'Reply with JSON only: {"groups":[{"photos":[numbers],"name":"...","category":"...","note":"..."}]}',
  ].join('\n')

type Draft = Pick<LaunchPhotoGroup, 'paths' | 'name' | 'category' | 'note'>

const nameOf = (path: string) => basename(path, extname(path))
/** 文件名开头写了款号（C-31.jpg、C-31 正面.jpg）就认；IMG_1234 这种相机编号不算 */
export function codeOfName(path: string) {
  const [head] = nameOf(path).trim().split(/[\s_（(]+/)
  return /^[A-Z]{1,2}-?\d{1,4}$/i.test(head || '') && isValidProductCode(head) ? normalizeProductCode(head) : undefined
}
const alone = (path: string, note = ''): Draft => ({ paths: [path], name: nameOf(path).slice(0, 60), category: 'other', note })

export function parsePhotoGroups(raw: string, paths: string[]): Draft[] | null {
  const json = parseLooseJson(raw) as { groups?: unknown } | null
  if (!Array.isArray(json?.groups)) return null
  const left = new Set(paths)
  const groups = (json.groups as Array<Record<string, unknown> | null>).flatMap((entry): Draft[] => {
    const own = (Array.isArray(entry?.photos) ? entry.photos : []).map((n) => paths[Math.round(Number(n)) - 1]).filter((path) => path && left.delete(path))
    if (!own.length) return []
    const category = (BRAND_CATEGORIES as readonly unknown[]).includes(entry!.category) ? (entry!.category as BrandCategory) : 'other'
    return [{ paths: own, name: text(entry!.name).slice(0, 40) || nameOf(own[0]).slice(0, 60), category, note: text(entry!.note).slice(0, 60) }]
  })
  if (!groups.length) return null
  // AI 漏掉的照片不能丢
  return [...groups, ...[...left].map((path) => alone(path))]
}

export async function groupLaunchPhotos(input: string[], deps: GroupPhotosDeps): Promise<LaunchPhotoGroup[]> {
  const paths = Array.from(new Set((Array.isArray(input) ? input : []).map((path) => String(path || '').trim()))).filter((path) => IMAGE.test(path) && existsSync(path))
  if (!paths.length) throw new Error('没有能用的照片，请放 JPG、PNG 或 WEBP 图片')
  if (paths.length > LAUNCH_GROUP_MAX_PHOTOS) throw new Error(`一次最多放 ${LAUNCH_GROUP_MAX_PHOTOS} 张照片，请分几次放`)
  const quality = new Map<string, LaunchPhotoQuality | null>()
  for (const path of paths) quality.set(path, await photoQuality(path).catch(() => null))
  const usable = paths.filter((path) => quality.get(path))
  if (!usable.length) throw new Error('照片打不开，请换成 JPG、PNG 或 WEBP 图片')

  let drafts: Draft[] | null = null
  try {
    const images = await Promise.all(usable.map(async (path) => ({ mimeType: 'image/jpeg', base64: (await sharp(path).rotate().flatten({ background: '#ffffff' }).resize(ASK_SIDE, ASK_SIDE, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer()).toString('base64') })))
    const reply = await deps.chat({ credentials: await deps.credentials(), system: 'You sort product photos. Reply with JSON only.', prompt: buildGroupPhotosPrompt(usable.map((path) => basename(path))), images, timeoutMs: 90_000 })
    drafts = parsePhotoGroups(String((reply as { content?: unknown }).content ?? ''), usable)
  } catch (error) {
    console.warn('[product-launch] group photos failed', (error as Error)?.message)
  }
  drafts ??= usable.map((path) => alone(path, '没能自动认款，每张先算一款'))

  const groups: LaunchPhotoGroup[] = []
  for (const draft of drafts) {
    // 有一张能用就行；能用的排前面，太多的只留前几张
    const rank = (path: string) => (quality.get(path) === 'ok' ? 0 : 1)
    const own = [...draft.paths].sort((a, b) => rank(a) - rank(b)).slice(0, LAUNCH_MAX_PHOTOS)
    const code = own.map(codeOfName).find(Boolean)
    const sameProduct = await deps.sameProduct({ paths: own, code }).catch(() => undefined)
    groups.push({ ...draft, paths: own, name: code && !normalizeProductCode(draft.name).startsWith(code) ? `${code} ${draft.name}` : draft.name, quality: quality.get(own[0])!, ...(sameProduct ? { sameProduct } : {}) })
  }
  return groups
}

/** 店里是不是已经有这一款：先看款号，再拿照片和店里的主图比（只比本机存过的，不连店铺） */
export async function findSameProduct({ paths, code }: { paths: string[]; code?: string }): Promise<SameProduct | undefined> {
  const [{ storeProductsService, imageHash, SIMILAR_LIMIT }, { storeProductsRepo }, { hashToWords }] = await Promise.all([import('../store-products/service'), import('../store-products/repo'), import('../../../shared/storeProducts')])
  const { readFile } = await import('node:fs/promises')
  const pictures = storeProductsRepo.pictures((await storeProductsService.shops()).map((shop) => shop.shopKey))
  const found = (item: (typeof pictures)[number]): SameProduct => ({ shopKey: item.shop_key, productId: item.product_id, title: item.title })
  const byCode = code && pictures.find((item) => item.code && normalizeProductCode(item.code) === code)
  if (byCode) return found(byCode)
  const hashes = storeProductsRepo.hashes()
  const known = pictures.flatMap((item) => (hashes.has(item.image_uri) ? [{ item, words: hashToWords(hashes.get(item.image_uri)!) }] : []))
  const ones = (value: number) => {
    let count = 0
    for (let rest = value >>> 0; rest; rest &= rest - 1) count += 1
    return count
  }
  let best: { item: (typeof pictures)[number]; distance: number } | undefined
  for (const path of paths) {
    const words = hashToWords(await imageHash(await readFile(path)))
    for (const entry of known) {
      const distance = words.reduce((sum, word, index) => sum + ones(word ^ entry.words[index]), 0)
      if (distance <= SIMILAR_LIMIT && distance < (best?.distance ?? Infinity)) best = { item: entry.item, distance }
    }
  }
  return best && found(best.item)
}
