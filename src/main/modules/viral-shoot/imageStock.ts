import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import { extname, join } from 'node:path'
import sharp from 'sharp'
import { frameHash } from '../../../shared/publishGuard'
import {
  STOCK_DAY_MS, STOCK_LOOK_MS, pickStock, planStockRefill, slimStockImage, stockByProduct, stockDistance, stockStopReason,
  type StockPickInput, type StockRefillProduct, type ViralStockImage,
} from '../../../shared/viralImageStock'
import type { ViralKind } from '../../../shared/viralKinds'
import type { ViralReferenceSource, ViralShootJob, ViralShot, ViralShotCard } from '../../../shared/viralShoot'
import { getAppPaths } from '../../lib/paths'
import { createJsonStore } from '../content-hub/stores'
import { viralJobStore } from './jobStore'

/**
 * 首图图库的存取。所有改动都排队走 store.mutate，「挑一组 + 占住」在同一步里做完，两条任务不会取到同一张。
 * 占用以后：交第一条视频之前先记成已用，再去花钱。中途断电，宁可少用一张，也不会用两次。
 */
type Db = { schemaVersion: 1; images: ViralStockImage[]; /** 停了又重新打开的款：之前的不合格不再算 */ restarted: Record<string, number>; /** 不是图库出的成片，画面指纹算过就存着 */ looks: Record<string, { look?: string; at: number }> }
const store = createJsonStore<Db>('viral-image-stock.json', () => ({ schemaVersion: 1, images: [], restarted: {}, looks: {} }), (db) => ({
  schemaVersion: 1,
  // 以前存的不合格记录带着整张拍法卡，读进来时一起去掉
  images: Array.isArray(db?.images) ? db.images.map(slimStockImage) : [],
  restarted: db?.restarted && typeof db.restarted === 'object' ? db.restarted : {},
  looks: db?.looks && typeof db.looks === 'object' ? db.looks : {},
}))

const stockDir = () => join(getAppPaths().dataDir, 'viral-stock')
/** 用过的图文件留 14 天，丢弃的留 3 天，记录都留 30 天（算合格率、查重要用） */
const DISCARDED_FILE_MS = 3 * STOCK_DAY_MS
const RECORD_MS = 30 * STOCK_DAY_MS

/** 指纹算法和发布前查重一样：只看上面七成，缩成 9×8 的灰度小图。打不开的没有指纹 */
async function lookOf(path: string) {
  try {
    const { width, height } = await sharp(path).metadata()
    const gray = await sharp(path).extract({ left: 0, top: 0, width, height: Math.max(1, Math.floor(height * 0.7)) }).resize(9, 8, { fit: 'fill' }).flatten().greyscale().raw().toBuffer()
    return frameHash(gray)
  } catch {
    return undefined
  }
}

let readLook = lookOf
/** 一批算这么多张就存一次：算到一半关软件，算过的不用重来 */
const LOOK_BATCH = 32
let looking: Promise<void> | undefined
/** 同时只算一遍，几处一起要的共用 */
const readLooks = (missing: Array<{ path: string; at: number }>) => (looking ??= (async () => {
  for (let start = 0; start < missing.length; start += LOOK_BATCH) {
    const fresh = await Promise.all(missing.slice(start, start + LOOK_BATCH).map(async ({ path, at }) => [path, { look: await readLook(path), at }] as const))
    await store.mutate((db) => void Object.assign(db.looks, Object.fromEntries(fresh)))
  }
})().finally(() => { looking = undefined }))

/** 旧流程最近做成的片子，用它们的首帧图比。full：等全部算完；不然先给已经有的，剩下的在后台算 */
async function recentLooks(now: number, input: { except?: string; full?: boolean } = {}) {
  const jobs = [...(await viralJobStore.read()).values()].filter((job) => job.finalPath && !job.stock && job.id !== input.except && job.createdAt > now - STOCK_LOOK_MS)
  const paths = jobs.flatMap((job) => Object.values(job.images).flatMap((image) => (image.path ? [{ path: image.path, at: job.createdAt }] : [])))
  for (;;) {
    const { looks } = await store.read()
    const missing = paths.filter(({ path }) => !looks[path] && existsSync(path))
    if (missing.length && !input.full) void readLooks(missing).catch((error) => console.warn('[viral-shoot] 成片的画面指纹没算成，下次再算', error))
    // 别处先开始的那一轮可能不含这几张：算完再看一遍
    else if (missing.length) { await readLooks(missing); continue }
    return paths.flatMap(({ path }) => looks[path]?.look ?? [])
  }
}

/** 给别处用的一份，改了不影响图库。丢弃的占绝大多数，已经没有拍法卡，不用深复制 */
const copyOf = (image: ViralStockImage): ViralStockImage => (image.status !== 'discarded' ? structuredClone(image)
  : { ...image, ...(image.verdict ? { verdict: { ...image.verdict } } : {}), ...(image.picked ? { picked: { ...image.picked } } : {}) })

/** 这条任务拍过视频没有：平台收下过、说不准收没收下的都算 */
export const stockFilmed = (job: ViralShootJob) => job.status === 'done' || job.status === 'review' || job.usage.videos > 0
  || Object.values(job.takes).flat().some((take) => take.status !== 'failed' || Boolean(take.taskId || take.unsure))

const held = (image: ViralStockImage, jobId: string) => image.jobId === jobId && (image.status === 'reserved' || image.status === 'used')
function free(image: ViralStockImage) {
  image.status = 'ready'
  delete image.jobId
  delete image.takenAt
  delete image.usedAt
}
function use(image: ViralStockImage, now: number) {
  image.status = 'used'
  image.usedAt ??= now
}

/** 问了没答上来：同一次画的、人物写的是同一个人，照同一个人算，提醒看一眼。明说不是的才拆 */
const SAME_UNSURE = '没问出是不是同一个人、同一个地方，拍出来看一眼'
const oneShoot = (group: ViralStockImage[], samePlace?: boolean | null) => samePlace === true
  || (samePlace === null && group.every((image) => image.batchId === group[0]!.batchId && image.card?.person === group[0]!.card?.person))

export type StockAddInput = {
  /** 同一批只收一次：重启后重复交也不会多出来 */
  batchId: string
  productId: string
  productName: string
  kind: ViralKind
  card: ViralShotCard
  images: Array<{ shot: ViralShot; path: string; box?: [number, number, number, number]; bottom?: number; near?: true; lightOff?: true; /** 这个画面在原片里的每一段 */ shots?: ViralShot[]; /** 原片开头就是它 */ opening?: true }>
  /** 第一关就没过的，一张一条：算合格率、连着几张不合格 */
  failures?: Array<{ shot: ViralShot; reason: string }>
  referencePath?: string
  referenceId?: string
  source?: ViralReferenceSource
  /** 不给就用拍法卡里写的 */
  scene?: string
  outfit?: string
  light?: string
  now?: number
}
export type StockTakeInput = Omit<StockPickInput, 'now' | 'looks'> & { jobId: string; now?: number; /** 只要这几张，少一张都不行：失败退回以后接着做 */ imageIds?: string[] }

export const imageStock = {
  async list(productId?: string) {
    return (await store.read()).images.filter((image) => !productId || image.productId === productId).map(copyOf)
  },

  /** 入库，状态是「待挑」。同一批的图先放一组，挑图时确认是同一个人、同一个场景才留在一组 */
  async add(input: StockAddInput) {
    const known = (await store.read()).images.filter((image) => image.batchId === input.batchId)
    if (known.length) return structuredClone(known)
    const now = input.now ?? Date.now()
    const dir = stockDir()
    await mkdir(dir, { recursive: true })
    const name = input.batchId.replace(/[^\w-]/g, '_')
    let referencePath: string | undefined
    if (input.images.length && input.referencePath && existsSync(input.referencePath)) {
      referencePath = join(dir, `${name}_ref${extname(input.referencePath) || '.mp4'}`)
      await copyFile(input.referencePath, referencePath)
    }
    const { shots: _shots, ...card } = input.card
    const groupId = randomUUID()
    const base = (shot: ViralShot) => ({
      id: randomUUID(), batchId: input.batchId, createdAt: now, productId: input.productId, productName: input.productName, kind: input.kind,
      pose: shot.action, distance: stockDistance(shot), scene: input.scene ?? card.room, outfit: input.outfit ?? card.person, light: input.light ?? card.light ?? '',
      ...(input.referenceId ? { referenceId: input.referenceId } : {}), ...(input.source ? { source: input.source } : {}), shot, card,
    })
    // 没过的排在前面：同一批里先有不合格、后有合格
    const added: ViralStockImage[] = (input.failures ?? []).map(({ shot, reason }) => ({ ...base(shot), groupId: randomUUID(), status: 'discarded' as const, verdict: { ok: false, reason, at: now } })).map(slimStockImage)
    for (const [index, { shot, path, ...rest }] of input.images.entries()) {
      const own = join(dir, `${name}_${index + 1}${extname(path) || '.png'}`)
      await copyFile(path, own)
      added.push({ ...base(shot), ...rest, groupId, path: own, look: await lookOf(own), status: 'pending', ...(referencePath ? { referencePath } : {}) })
    }
    return await store.mutate((db) => {
      const again = db.images.filter((image) => image.batchId === input.batchId)
      if (again.length) return structuredClone(again)
      db.images.push(...added)
      return structuredClone(added)
    })
  },

  /**
   * 挑图结论，一组一起给，每张都要有。samePlace：几张确认是同一个人、同一个场景；
   * null 是问了没答上来：同一次画的、同一个人物描述的照样一组，留一句提醒。别的没明说 true 就拆开，每张单独拍一条，只有 1 个画面；不是原片开头的那些排到最后用。
   */
  async judge(groupId: string, input: { images: Record<string, { ok: boolean; reason?: string }>; samePlace?: boolean | null; by?: string; now?: number }) {
    return await store.mutate((db) => {
      const group = db.images.filter((image) => image.groupId === groupId && image.status === 'pending')
      if (!group.length) throw new Error('这组图不在待挑里')
      if (group.some((image) => !input.images[image.id])) throw new Error('这组图还有没给结论的')
      const at = input.now ?? Date.now()
      for (const image of group) {
        const { ok, reason = '' } = input.images[image.id]!
        image.verdict = { ok, reason, at, ...(input.by ? { by: input.by } : {}) }
        image.status = ok ? 'ready' : 'discarded'
        slimStockImage(image)
      }
      const good = group.filter((image) => image.status === 'ready')
      const together = oneShoot(good, input.samePlace)
      if (!together) for (const image of good.slice(1)) image.groupId = randomUUID()
      else if (input.samePlace === null && good.length > 1) for (const image of good) image.picked = { at, doubt: [image.picked?.doubt, SAME_UNSURE].filter(Boolean).join('；') }
      return structuredClone(good)
    })
  },

  /** 第二关过了，留给人看。没确认是同一个人、同一个场景的先拆开，人看到的一组就是一条视频的图 */
  async picked(groupId: string, input: { doubts?: Record<string, string>; samePlace?: boolean | null; now?: number }) {
    return await store.mutate((db) => {
      const group = db.images.filter((image) => image.groupId === groupId && image.status === 'pending')
      const together = oneShoot(group, input.samePlace)
      for (const [index, image] of group.entries()) {
        const doubt = [input.doubts?.[image.id], together && input.samePlace === null && group.length > 1 ? SAME_UNSURE : ''].filter(Boolean).join('；')
        image.picked = { at: input.now ?? Date.now(), ...(doubt ? { doubt } : {}) }
        if (index && !together) image.groupId = randomUUID()
      }
      return structuredClone(group)
    })
  },

  /** 还没用的图不要了。bad：是图画得不对，算进合格率 */
  async discard(ids: string[], reason: string, input: { bad?: boolean; by?: string; now?: number; detail?: string } = {}) {
    return await store.mutate((db) => {
      const list = db.images.filter((image) => ids.includes(image.id) && (image.status === 'pending' || image.status === 'ready'))
      for (const image of list) {
        image.status = 'discarded'
        if (input.bad) image.verdict = { ok: false, reason, at: input.now ?? Date.now(), ...(input.by ? { by: input.by } : {}), ...(input.detail ? { detail: input.detail } : {}) }
        else image.dropped = reason
        slimStockImage(image)
      }
      return list.length
    })
  },

  /** 取一组并占住。没有能用的返回原因，不抛错 */
  async take(input: StockTakeInput): Promise<{ images: ViralStockImage[] } | { reason: string }> {
    const now = input.now ?? Date.now()
    // 真要拿去拍：没算完的等它算完，一张都不能漏比
    const looks = await recentLooks(now, { except: input.jobId, full: true })
    return await store.mutate((db) => {
      if (db.images.some((image) => held(image, input.jobId))) return { reason: '这条任务已经取过图了' }
      // 文件不见了的不能给出去
      for (const image of db.images) if (image.status === 'ready' && image.productId === input.productId && !(image.path && existsSync(image.path))) slimStockImage(Object.assign(image, { status: 'discarded' as const, dropped: '图片文件不见了' }))
      const picked = pickStock(db.images, { ...input, now, looks })
      if ('reason' in picked) return picked
      if (input.imageIds && input.imageIds.join() !== picked.images.map((image) => image.id).join()) return { reason: '原来那组图已经变了' }
      for (const image of picked.images) Object.assign(image, { status: 'reserved', jobId: input.jobId, takenAt: now })
      return { images: structuredClone(picked.images) }
    })
  },

  /** 这条任务手里还有没有图 */
  async holds(jobId: string) {
    return (await store.read()).images.some((image) => held(image, jobId))
  },

  /** 马上要交视频：先记成已用。返回 false = 图已经退回去了，不能交 */
  async filmed(jobId: string, now = Date.now()) {
    const mine = (await store.read()).images.filter((image) => held(image, jobId))
    if (mine.some((image) => image.status === 'reserved')) {
      return await store.mutate((db) => {
        const list = db.images.filter((image) => held(image, jobId))
        for (const image of list) use(image, now)
        return list.length > 0
      })
    }
    return mine.length > 0
  },

  /** 任务停下了。used 拍过视频，算用掉；free 没拍过，退回；unsure 说不准（任务正被删掉）：没交过视频的才退 */
  async settle(jobId: string, how: 'used' | 'free' | 'unsure', now = Date.now()) {
    if (!(await imageStock.holds(jobId))) return
    await store.mutate((db) => {
      for (const image of db.images) {
        if (!held(image, jobId)) continue
        if (how === 'used') use(image, now)
        else if (how === 'free' || image.status === 'reserved') free(image)
      }
    })
  },

  /** 软件打开时对一次账：任务没了、没拍就停了的退回，拍过的算用掉，还在做的不动 */
  async reconcile(jobs: Map<string, ViralShootJob>) {
    const ids = new Set((await store.read()).images.flatMap((image) => (image.jobId && held(image, image.jobId) ? [image.jobId] : [])))
    for (const id of ids) {
      const job = jobs.get(id)
      if (!job) await imageStock.settle(id, 'unsure')
      else if (stockFilmed(job)) await imageStock.settle(id, 'used')
      else if (job.status === 'failed' || job.status === 'stopped') await imageStock.settle(id, 'free')
    }
  },

  /** 今天各款要补画几张，停了的带原因。不等画面指纹算完，先用已有的 */
  async plan(products: StockRefillProduct[], input: { days?: number; perVideo?: number; now?: number } = {}) {
    const now = input.now ?? Date.now()
    const looks = await recentLooks(now)
    const { images, restarted } = await store.read()
    return planStockRefill(images, products, { ...input, now, restarted, looks })
  },

  /** 停了的款：换了商品图、补了尺寸以后重新打开 */
  async restart(productId: string, now = Date.now()) {
    await store.mutate((db) => void (db.restarted[productId] = now))
  },

  /** 清旧文件和旧记录。待挑、合格、占用的不碰；停着的款留着记录，不然过 30 天又自己画起来 */
  async tidy(now = Date.now()) {
    const { images, restarted, looks } = await store.read()
    const ended = (image: ViralStockImage) => (image.status === 'used' ? image.usedAt ?? image.takenAt ?? image.createdAt : image.status === 'discarded' ? image.verdict?.at ?? image.createdAt : Infinity)
    const stale = (image: ViralStockImage) => now - ended(image) > (image.status === 'used' ? STOCK_LOOK_MS : DISCARDED_FILE_MS)
    const stopped = new Set([...stockByProduct(images)].filter(([id, mine]) => stockStopReason(mine, id, restarted[id])).map(([id]) => id))
    const old = (image: ViralStockImage) => now - ended(image) > RECORD_MS && !stopped.has(image.productId)
    const oldLooks = Object.keys(looks).filter((path) => now - looks[path]!.at > STOCK_LOOK_MS)
    if (!oldLooks.length && !images.some((image) => old(image) || (stale(image) && (image.path || image.referencePath || image.card)))) return 0
    const files = await store.mutate((db) => {
      const gone: string[] = []
      for (const image of db.images) {
        if (!stale(image)) continue
        gone.push(...[image.path, image.referencePath].filter((path): path is string => Boolean(path)))
        delete image.path
        delete image.referencePath
        delete image.shot
        delete image.shots
        delete image.card
      }
      db.images = db.images.filter((image) => !old(image))
      for (const path of oldLooks) delete db.looks[path]
      // 同一批共用一份参考视频，还有图要用就留着
      const needed = new Set(db.images.flatMap((image) => [image.path, image.referencePath]))
      return [...new Set(gone)].filter((path) => !needed.has(path))
    })
    for (const path of files) await rm(path, { force: true }).catch(() => undefined)
    return files.length
  },

  /** 测试用：模拟关掉软件再打开 */
  reset: () => store.resetCache(),
}

export const setStockLookForTest = (next: typeof lookOf | null) => { readLook = next ?? lookOf }
