/** 图文选图：按商品带出图片，记下发过的图，查相似图。规则在 src/shared/photoPicks.ts。 */
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { isPhotoPost } from '../../../shared/photoPost'
import { PHOTO_MIN_SHORT_EDGE, photoSignature, samePhoto, type PhotoCheck, type PhotoProductRow, type PhotoUse, type ProductPhoto } from '../../../shared/photoPicks'
import { createJsonStore } from '../content-hub/stores'
import type { Product } from '../products/types'
import type { CreatokPublishTask } from './types'

const SAMPLE = 160
const CHECK_MAX = 400
/** 每个商品最多带出多少张（新的在前） */
const PRODUCT_PHOTOS_MAX = 240
/** 交给平台了就算发过；被平台拒绝或取消的不算 */
const SENT_STATES: CreatokPublishTask['state'][] = ['queued', 'scheduled', 'publishing', 'published', 'result_unknown']
const DROPPED_STATES: CreatokPublishTask['state'][] = ['failed', 'cancelled']

const store = createJsonStore<{ schemaVersion: 1; uses: PhotoUse[] }>('photo-uses.json', () => ({ schemaVersion: 1, uses: [] }), (db) => ({ schemaVersion: 1, uses: Array.isArray(db?.uses) ? db.uses : [] }))

type OwnedPhoto = ProductPhoto & { productId?: string }
export type PhotoPickDeps = {
  products: () => Promise<Product[]>
  /** 各模块里生成过、拆出来的图 */
  made: () => Promise<OwnedPhoto[]>
  tasks: () => Promise<CreatokPublishTask[]>
  markUsed: (paths: string[]) => Promise<unknown>
}
const text = (value: unknown) => String(value ?? '').trim()
const keyOf = (path: string) => resolve(path).toLowerCase()

/** 一个模块读不出来（没用过、数据坏了）不影响其他来源 */
async function safely<T>(read: () => Promise<T[]>): Promise<T[]> {
  try {
    return await read()
  } catch (error) {
    console.warn('[photo-picks] source unavailable', (error as Error)?.message)
    return []
  }
}

async function readMade(): Promise<OwnedPhoto[]> {
  const [shots, materials, templates, live] = await Promise.all([
    safely(async () => (await (await import('./photoShots')).photoShotsService.done()).map((shot): OwnedPhoto => ({ path: shot.path!, source: 'shot', ai: true, createdAt: shot.createdAt, productId: shot.productId, ...(shot.unchecked ? { unchecked: true } : {}) }))),
    safely(async () => {
      const { productImageMaterialsRepo } = await import('../product-image-materials/repo')
      const items = await productImageMaterialsRepo.listAllMaterials()
      const byId = new Map(items.map((item) => [item.id, item]))
      return items.map((item): OwnedPhoto => ({
        path: text(item.localImagePath),
        source: item.materialOrigin === 'derived' ? 'scene' : 'frame',
        ai: item.materialOrigin === 'derived',
        createdAt: item.createdAt,
        // 换景图没单独绑商品时，跟着它的原图走
        productId: item.boundProductId || byId.get(item.derivedFromMaterialId || '')?.boundProductId,
      }))
    }),
    safely(async () => {
      const { brandTemplatesService } = await import('../brand-templates/service')
      return (await brandTemplatesService.state()).items.flatMap((item) =>
        Object.values(item.shots).filter((shot) => shot.status === 'done' && shot.path)
          .map((shot): OwnedPhoto => ({ path: shot.path!, source: 'template', ai: true, createdAt: item.updatedAt, productId: item.productId })))
    }),
    safely(async () => {
      const { livePhotoService } = await import('../live-photo/service')
      return ((await livePhotoService.list()) as Array<{ generatedStillPath?: string; productId?: string; createdAt?: number }>)
        .map((item): OwnedPhoto => ({ path: text(item.generatedStillPath), source: 'live', ai: true, createdAt: Number(item.createdAt) || 0, productId: item.productId }))
    }),
  ])
  return [...shots, ...templates, ...materials, ...live].filter((item) => item.path)
}

let deps: PhotoPickDeps = {
  products: async () => (await import('../product-codes/service')).productCodesService.linkedProducts(),
  made: readMade,
  tasks: async () => (await import('./repo')).creatokPublisherRepo.list(),
  markUsed: async (paths) => (await import('../product-image-materials/service')).productImageMaterialsService.markMaterialsUsedByLocalImagePaths(paths),
}
export function setPhotoPickDepsForTest(next: Partial<PhotoPickDeps>) {
  deps = { ...deps, ...next }
}

const ownPhotos = (product: Product): string[] => {
  const paths = (product.images || []).map((image) => text(image.filePath)).filter(Boolean)
  return paths.length ? paths : [text(product.coverImagePath)].filter(Boolean)
}

type Sample = { sign: string[]; small: boolean }
const samples = new Map<string, { stamp: string; value: Promise<Sample | null> }>()
/** 同一个文件没改过就不重算；读不出来的返回 null */
async function sampleOf(path: string): Promise<Sample | null> {
  const info = await stat(path).catch(() => null)
  if (!info) return null
  const key = keyOf(path)
  const stamp = `${info.mtimeMs}:${info.size}`
  const hit = samples.get(key)
  if (hit?.stamp === stamp) return hit.value
  const value = (async () => {
    const { data, info: size } = await sharp(path, { failOn: 'none' }).rotate().flatten({ background: '#ffffff' }).toColourspace('b-w').raw().toBuffer({ resolveWithObject: true })
    const gray = await sharp(data, { raw: { width: size.width, height: size.height, channels: size.channels } }).resize(SAMPLE, SAMPLE, { fit: 'fill' }).toColourspace('b-w').raw().toBuffer()
    return { sign: photoSignature(gray, SAMPLE), small: Math.min(size.width, size.height) < PHOTO_MIN_SHORT_EDGE }
  })().catch(() => null)
  if (samples.size > 4000) samples.clear()
  samples.set(key, { stamp, value })
  return value
}
async function samplesOf(paths: string[]): Promise<Array<Sample | null>> {
  const out: Array<Sample | null> = new Array(paths.length).fill(null)
  let next = 0
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < paths.length) {
      const index = next
      next += 1
      out[index] = await sampleOf(paths[index]!)
    }
  }))
  return out
}

export const photoPicksService = {
  /** 有图的商品，在投放的排前面 */
  async products(): Promise<PhotoProductRow[]> {
    const [products, made] = await Promise.all([deps.products(), deps.made()])
    const counts = new Map<string, number>()
    for (const item of made) if (item.productId) counts.set(item.productId, (counts.get(item.productId) || 0) + 1)
    return products
      .map((product) => {
        const own = ownPhotos(product)
        return { id: product.id, name: product.name, code: product.code, coverPath: text(product.coverImagePath) || own[0], count: own.length + (counts.get(product.id) || 0), tiktokProductIds: product.tiktokProductIds || [] }
      })
      .filter((row) => row.count > 0)
  },

  async photos(productId: string): Promise<ProductPhoto[]> {
    const [products, made] = await Promise.all([deps.products(), deps.made()])
    const product = products.find((item) => item.id === productId)
    const own = product ? ownPhotos(product).map((path): ProductPhoto => ({ path, source: 'product', ai: false, createdAt: 0 })) : []
    const rest = made.filter((item) => item.productId === productId).sort((a, b) => b.createdAt - a.createdAt)
      .map(({ productId: _productId, ...photo }): ProductPhoto => photo)
    const aiPaths = new Set(made.filter((item) => item.ai).map((item) => keyOf(item.path)))
    const seen = new Set<string>()
    return [...own, ...rest]
      .filter((item) => !seen.has(keyOf(item.path)) && seen.add(keyOf(item.path)) && existsSync(item.path))
      .slice(0, PRODUCT_PHOTOS_MAX)
      .map((item) => (item.ai || !aiPaths.has(keyOf(item.path)) ? item : { ...item, ai: true }))
  },

  /** 逐张查：发过没有、和前面哪张一样、够不够清楚、是不是 AI 出的。taskId = 正在改的这条，不和自己比 */
  async check(input: { paths: string[]; taskId?: string }): Promise<PhotoCheck[]> {
    const paths = (input.paths || []).map(text).slice(0, CHECK_MAX)
    const [db, tasks, made, own] = await Promise.all([store.read(), deps.tasks(), deps.made(), samplesOf(paths)])
    const uses = db.uses.filter((use) => use.taskId !== input.taskId)
    const draftPaths = [...new Set(tasks.filter((task) => isPhotoPost(task) && task.id !== input.taskId && !SENT_STATES.includes(task.state) && task.state !== 'cancelled').flatMap((task) => task.photoPaths || []))]
    const drafts = await samplesOf(draftPaths)
    const aiPaths = new Set(made.filter((item) => item.ai).map((item) => keyOf(item.path)))
    const out: PhotoCheck[] = []
    for (const [index, path] of paths.entries()) {
      // 发过的图多了要比很久，每张之间让一下，别卡住界面
      await new Promise((resolve) => setImmediate(resolve))
      const sample = own[index]
      const key = keyOf(path)
      const hits = uses.filter((use) => keyOf(use.path) === key || samePhoto(use.sign, sample?.sign))
      const last = hits.reduce<PhotoUse | undefined>((best, use) => (!best || use.at > best.at ? use : best), undefined)
      const sameAs = paths.slice(0, index).findIndex((other, at) => keyOf(other) === key || samePhoto(own[at]?.sign, sample?.sign))
      out.push({
        path,
        ai: aiPaths.has(key),
        ...(last ? { used: { account: last.account, at: last.at, times: new Set(hits.map((use) => use.taskId)).size } } : {}),
        ...(draftPaths.some((other, at) => keyOf(other) === key || samePhoto(drafts[at]?.sign, sample?.sign)) ? { inDraft: true } : {}),
        ...(sameAs >= 0 ? { sameAs } : {}),
        ...(sample?.small ? { small: true } : {}),
      })
    }
    return out
  },

  /** 交给平台的记下来，被拒绝或取消的去掉；重复调用没关系。记录失败不能影响发布 */
  async sync(tasks: CreatokPublishTask[]): Promise<void> {
    try {
      const photos = tasks.filter(isPhotoPost)
      if (!photos.length) return
      const known = new Set((await store.read()).uses.map((use) => use.taskId))
      const sent = photos.filter((task) => SENT_STATES.includes(task.state) && !known.has(task.id))
      const dropped = new Set(photos.filter((task) => DROPPED_STATES.includes(task.state) && known.has(task.id)).map((task) => task.id))
      if (!sent.length && !dropped.size) return
      const added: PhotoUse[] = []
      for (const task of sent) {
        const paths = task.photoPaths || []
        const signs = await samplesOf(paths)
        paths.forEach((path, index) => added.push({ taskId: task.id, index, path, sign: signs[index]?.sign || [], account: task.connectionName || task.connectionUid || '', accountUid: task.connectionUid || '', at: task.scheduleAt ? Date.parse(task.scheduleAt) : Date.now() }))
      }
      const addedTasks = new Set(added.map((use) => use.taskId))
      await store.mutate((db) => { db.uses = [...db.uses.filter((use) => !dropped.has(use.taskId) && !addedTasks.has(use.taskId)), ...added] })
      if (added.length) await deps.markUsed(added.map((use) => use.path))
    } catch (error) {
      console.error('[photo-picks] unable to record used photos', error)
    }
  },
}
