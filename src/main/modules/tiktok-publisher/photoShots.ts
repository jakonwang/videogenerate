/** 图文缺图时按商品出「手机随拍」图：后台出图 → 量大小 → 对照原图检查 → 不合格重做一次，还不行就不给用户看。规则在 src/shared/photoShots.ts。 */
import { isMaybePaid } from '../clone/paidTask'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import sharp from 'sharp'
import { BRAND_MAX_REFS, buildBrandAnalyzePrompt, parseBrandAnalysis } from '../../../shared/brandTemplates'
import {
  DEFAULT_PHOTO_SHOT_STYLE, PHOTO_SHOT_KINDS, PHOTO_SHOT_BATCH_MAX, PHOTO_SHOT_PER_KIND_MAX, PHOTO_SHOT_RATIO, buildPhotoShotCheckPrompt, buildPhotoShotPrompt, normalizePhotoShotStyle, parsePhotoShotCheck, pickPhotoScene,
  type PhotoShot, type PhotoShotKind, type PhotoShotLook, type PhotoShotsQueue, type PhotoShotsState, type PhotoShotStyle,
} from '../../../shared/photoShots'
import { EARRING_MEASURE_PROMPT, measuredByEar, parseEarringMm } from '../../../shared/earringSize'
import { cleanSizeMm, parseSizeMm } from '../../../shared/productSize'
import { getAppPaths } from '../../lib/paths'
import { rememberJobMember, withJobMember } from '../../lib/teamMember'
import { createJsonStore } from '../content-hub/stores'
import { mayStartJob, onAutomationBack } from '../../lib/teamGate'

const WORKERS = 3
/** 没通过检查再出一次，不无限花钱 */
const MAX_TRIES = 2
const ANALYZE_MAX = 6
const OUT_OF_POINTS = /点数不足|点数不够|余额不足|insufficient.*(credit|balance|point)/i
/** 平台临时没出成（这种会退点）：同样的要求再发一次。超时、违规、点数不够不重发 */
const PLATFORM_HICCUP = /^出图失败：|^出图提交失败 HTTP (429|5\d\d)/
const RETRY_WAIT_MS = 5_000

type Look = PhotoShotLook & { key: string; refs: string[] }
type Db = { schemaVersion: 1; style: PhotoShotStyle | null; shots: PhotoShot[]; looks: Record<string, Look> }
/** 软件关掉时没出完的不自动接着花钱，让用户自己点重做 */
const store = createJsonStore<Db>('photo-shots.json', () => ({ schemaVersion: 1, style: null, shots: [], looks: {} }), (db) => ({
  schemaVersion: 1,
  style: db?.style || null,
  shots: (Array.isArray(db?.shots) ? db.shots : []).map((shot) => (shot.status === 'pending' || shot.status === 'running' ? { ...shot, status: 'failed' as const, note: '上次关掉软件时还没出完' } : shot)),
  looks: db?.looks || {},
}))

type ChatImage = { mimeType: string; base64: string }
export type PhotoShotDeps = {
  credentials: () => Promise<any>
  chat: (input: { credentials: any; system?: string; prompt: string; images?: ChatImage[]; timeoutMs?: number }) => Promise<unknown>
  image: (input: { credentials: any; prompt: string; imagePaths: string[]; aspectRatio: string; outputPath: string; uploadKeyPrefix: string; resumeKey?: string }) => Promise<unknown>
  size: (input: { credentials: any; imagePath: string; productImagePath: string; category: string; mm?: number; text: string }) => Promise<unknown>
  /** 商品的实拍图（不含 AI 出的）和已知资料 */
  product: (id: string) => Promise<{ name: string; facts: string; images: string[] } | null>
  /** 图文里用着的图，不能删文件 */
  inUse: () => Promise<string[]>
  wait: (ms: number) => Promise<void>
}
const text = (value: unknown) => String(value ?? '').trim()
const messageOf = (error: unknown) => text((error as Error)?.message || error).slice(0, 200) || '出图失败'
const contentOf = (result: unknown) => text((result as { content?: unknown })?.content)

let deps: PhotoShotDeps = {
  credentials: async () => (await import('../clone/repo')).cloneRepo.getCredentials(),
  chat: async (input) => (await import('../clone/unifiedChat')).generateChatCompletion(input),
  image: async (input) => (await import('../live-photo/pasteReplace')).generateWithGrs(input),
  size: async ({ category, mm, text: subject, ...input }) => {
    const { earringTargetMm, keepEarringSize } = await import('../clone/earringSizeFix')
    const targetMm = await earringTargetMm({ credentials: input.credentials, productImagePath: input.productImagePath, category, mm, text: subject })
    return keepEarringSize({ ...input, targetMm })
  },
  product: async (id) => {
    const [{ productCodesService }, { photoPicksService }] = await Promise.all([import('../product-codes/service'), import('./photoPicks')])
    const product = (await productCodesService.linkedProducts()).find((item) => item.id === id)
    if (!product) return null
    const images = (await photoPicksService.photos(id)).filter((photo) => photo.source === 'product' && !photo.ai).map((photo) => photo.path)
    const facts = [text(product.remark).replace(/1688：\S+/g, ''), text(product.productAnalysis?.sizeScale)].filter(Boolean).join('\n').slice(0, 1500)
    return { name: product.name, facts, images }
  },
  inUse: async () => (await (await import('./repo')).creatokPublisherRepo.list()).flatMap((task) => task.photoPaths || []),
  wait: (ms) => new Promise((done) => setTimeout(done, ms)),
}
export function setPhotoShotDepsForTest(next: Partial<PhotoShotDeps>) {
  deps = { ...deps, ...next }
}

async function chatImage(path: string): Promise<ChatImage> {
  const body = await sharp(path).rotate().flatten({ background: '#ffffff' }).resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
  return { mimeType: 'image/jpeg', base64: body.toString('base64') }
}

async function patch(id: string, next: Partial<PhotoShot>) {
  return await store.mutate((db) => {
    const shot = db.shots.find((item) => item.id === id)
    return shot ? Boolean(Object.assign(shot, next)) : false
  })
}

/** 资料没写大小的耳环：实拍图里有戴着或拿着的，直接照着量。按款式估会把 25 毫米的当成 12 毫米 */
async function measureEarring(paths: string[]): Promise<{ mm: number; sure: boolean } | undefined> {
  let byHand: number | undefined
  for (const path of paths.slice(0, 4)) {
    try {
      const { width = 0, height = 0 } = await sharp(path).metadata()
      const reply = await deps.chat({ credentials: await deps.credentials(), system: 'You inspect jewelry photos. Reply with JSON only.', prompt: EARRING_MEASURE_PROMPT, images: [await chatImage(path)], timeoutMs: 90_000 })
      const raw = contentOf(reply)
      const mm = cleanSizeMm('earring', parseEarringMm(raw, width && height ? width / height : 1))
      if (mm && measuredByEar(raw)) return { mm, sure: true }
      byHand = Math.min(mm || Infinity, byHand || Infinity)
    } catch (error) {
      console.warn('[photo-shots] measuring the real photo failed', messageOf(error))
    }
  }
  return byHand && Number.isFinite(byHand) ? { mm: byHand, sure: false } : undefined
}

/* 同一个款只让 AI 看一次商品图；图换了再看 */
const looking = new Map<string, Promise<Look>>()
function lookOf(productId: string): Promise<Look> {
  const running = looking.get(productId)
  if (running) return running
  const job = (async () => {
    const product = await deps.product(productId)
    if (!product) throw new Error('这个款已经删掉了')
    const images = product.images.filter((path) => existsSync(path)).slice(0, ANALYZE_MAX)
    if (!images.length) throw new Error('这个款没有实拍图，先到商品库加一张清楚的商品图')
    const key = images.join('|')
    const known = (await store.read()).looks[productId]
    if (known?.key === key && known.refs.every((path) => existsSync(path))) return known
    const reply = await deps.chat({
      credentials: await deps.credentials(),
      system: 'You are a jewelry and fashion e-commerce art director. Reply with JSON only.',
      prompt: buildBrandAnalyzePrompt({ name: product.name, facts: product.facts, imageCount: images.length, brandName: '' }),
      images: await Promise.all(images.map(chatImage)),
      timeoutMs: 120_000,
    })
    const parsed = parseBrandAnalysis(contentOf(reply), images.length)
    const refs = parsed.refs.slice(0, BRAND_MAX_REFS).map((index) => images[index]!)
    const stated = Boolean(parseSizeMm(parsed.category, product.facts))
    const measured = parsed.category === 'earring' && !stated ? await measureEarring([...new Set([...refs, ...images])]) : undefined
    const look: Look = { key, category: parsed.category, subject: parsed.subject || product.name, sizeMm: measured?.mm || parsed.sizeMm, sizeSure: stated || Boolean(measured?.sure), refs }
    await store.mutate((db) => { db.looks[productId] = look })
    return look
  })().finally(() => looking.delete(productId))
  looking.set(productId, job)
  return job
}

/** null = 没检查成 */
async function inspect(shot: PhotoShot, look: Look, path: string) {
  try {
    const reply = await deps.chat({
      credentials: await deps.credentials(),
      system: 'You are a strict product photo inspector. Reply with JSON only.',
      prompt: buildPhotoShotCheckPrompt(shot.kind, look, look.refs.length),
      images: await Promise.all([...look.refs, path].map(chatImage)),
      timeoutMs: 120_000,
    })
    return parsePhotoShotCheck(contentOf(reply))
  } catch (error) {
    console.warn('[photo-shots] check failed', messageOf(error))
    return null
  }
}

async function generate(input: Parameters<PhotoShotDeps['image']>[0]) {
  // 可能已经扣过点了的不自动再买一张
  const hiccup = (error: unknown) => !isMaybePaid(error) && PLATFORM_HICCUP.test(messageOf(error)) && !OUT_OF_POINTS.test(messageOf(error))
  try {
    await deps.image(input)
  } catch (error) {
    if (!hiccup(error)) throw error
    console.warn('[photo-shots] platform failed, trying once more:', messageOf(error))
    await deps.wait(RETRY_WAIT_MS)
    try {
      await deps.image(input)
    } catch (again) {
      if (!hiccup(again)) throw again
      console.warn('[photo-shots] platform failed twice:', messageOf(again))
      throw new Error('平台连着两次没出成，过几分钟再点「重做」')
    }
  }
}

async function shoot(shot: PhotoShot) {
  const file = () => join(getAppPaths().dataDir, 'photo-shots', shot.productId.replace(/[^\w-]+/g, '_'), `${randomUUID()}.png`)
  let output = ''
  const drop = async () => { if (output) await rm(output, { force: true }).catch(() => undefined) }
  try {
    const look = await lookOf(shot.productId)
    const db = await store.read()
    const style = normalizePhotoShotStyle(db.style || undefined)
    const turn = db.shots.filter((item) => item.kind === shot.kind).findIndex((item) => item.id === shot.id)
    let note = ''
    for (let round = 0; round < MAX_TRIES; round += 1) {
      output = file()
      await mkdir(dirname(output), { recursive: true })
      const credentials = await deps.credentials()
      await generate({
        credentials,
        prompt: buildPhotoShotPrompt({ kind: shot.kind, scene: shot.scene, look: style.look, product: look, refCount: look.refs.length, avoid: note, turn }),
        imagePaths: look.refs,
        aspectRatio: PHOTO_SHOT_RATIO,
        outputPath: output,
        uploadKeyPrefix: 'grsai-input/photo-shots',
        // 重做时要求里会带上次没通过的原因，字不一样了，还是同一张：按这张图和场景认
        resumeKey: ['photo-shot', shot.id, shot.scene, style.look].join('|'),
      })
      if (look.category === 'earring') await deps.size({ credentials, imagePath: output, productImagePath: look.refs[0]!, category: look.category, mm: look.sizeMm, text: look.subject })
      const verdict = await inspect(shot, look, output)
      if (!verdict || verdict.ok) {
        // 出图时用户把这张删了：文件也不留
        if (!(await patch(shot.id, { status: 'done', path: output, note: undefined, ...(verdict ? {} : { unchecked: true }) }))) await drop()
        return
      }
      note = verdict.note
      await drop()
      if (!(await store.read()).shots.some((item) => item.id === shot.id)) return
    }
    await patch(shot.id, { status: 'failed', note: `没通过检查：${note}` })
  } catch (error) {
    await drop()
    const note = messageOf(error)
    await patch(shot.id, { status: 'failed', note })
    // 点数用完了：后面排着的也出不成，一起停下，不逐张去撞
    if (OUT_OF_POINTS.test(note)) await store.mutate((db) => { for (const item of db.shots) if (item.status === 'pending') Object.assign(item, { status: 'failed', note }) })
  }
}

let workers = 0
async function work() {
  for (;;) {
    const next = await store.mutate((db) => {
      const shot = db.shots.find((item) => item.status === 'pending' && mayStartJob({ createdAt: item.createdAt, key: `photo-shot:${item.id}` }))
      if (!shot) return null
      shot.status = 'running'
      return { ...shot }
    })
    if (!next) return
    await withJobMember(`photo-shot:${next.id}`, () => shoot(next))
  }
}
function kick() {
  while (workers < WORKERS) {
    workers += 1
    void work().catch((error) => console.error('[photo-shots] worker failed', error)).finally(() => { workers -= 1 })
  }
}

onAutomationBack(kick)

const readPlan = (input: { kinds: PhotoShotKind[]; each: number }) => {
  const kinds = PHOTO_SHOT_KINDS.filter((kind) => input?.kinds?.includes(kind))
  if (!kinds.length) throw new Error('先选要出哪种图')
  return { kinds, each: Math.max(1, Math.min(PHOTO_SHOT_PER_KIND_MAX, Math.round(Number(input?.each) || 1))) }
}
const hasRealPhoto = async (productId: string) => Boolean((await deps.product(productId))?.images.some((path) => existsSync(path)))
async function enqueue(productIds: string[], { kinds, each }: { kinds: PhotoShotKind[]; each: number }) {
  await store.mutate((db) => {
    const style = normalizePhotoShotStyle(db.style || undefined)
    const now = Date.now()
    for (const productId of productIds) {
      const mine = db.shots.filter((shot) => shot.productId === productId)
      for (const kind of kinds) {
        const made = mine.filter((shot) => shot.kind === kind).length
        for (let i = 0; i < each; i += 1) {
          const id = randomUUID()
          rememberJobMember(`photo-shot:${id}`)
          db.shots.push({ id, productId, kind, scene: pickPhotoScene(style, kind, productId, made + i), status: 'pending', createdAt: now })
        }
      }
    }
  })
  kick()
}

export const photoShotsService = {
  async state(productId: string): Promise<PhotoShotsState> {
    const db = await store.read()
    return structuredClone({
      shots: db.shots.filter((shot) => shot.productId === productId).sort((a, b) => b.createdAt - a.createdAt),
      style: normalizePhotoShotStyle(db.style || undefined),
      defaults: DEFAULT_PHOTO_SHOT_STYLE,
    })
  },

  async start(input: { productId: string; kinds: PhotoShotKind[]; each: number }): Promise<PhotoShotsState> {
    const productId = text(input?.productId)
    const plan = readPlan(input)
    if (!productId || !(await hasRealPhoto(productId))) throw new Error('这个款没有实拍图，先到商品库加一张清楚的商品图')
    await enqueue([productId], plan)
    return await this.state(productId)
  },

  /** 多个款一起排队；没有实拍图的跳过，正在出的不重复排 */
  async startBatch(input: { productIds: string[]; kinds: PhotoShotKind[]; each: number }): Promise<{ queued: number; skipped: string[] }> {
    const plan = readPlan(input)
    const ids = [...new Set((input?.productIds || []).map(text).filter(Boolean))]
    if (!ids.length) throw new Error('先勾选要出图的款')
    if (ids.length > PHOTO_SHOT_BATCH_MAX) throw new Error(`一次最多选 ${PHOTO_SHOT_BATCH_MAX} 个款`)
    const busy = (await this.queue()).products
    const ready: string[] = []
    const skipped: string[] = []
    for (const id of ids) {
      if (busy[id]?.waiting) continue
      if (await hasRealPhoto(id)) ready.push(id)
      else skipped.push(id)
    }
    if (ready.length) await enqueue(ready, plan)
    return { queued: ready.length * plan.kinds.length * plan.each, skipped }
  },

  async queue(): Promise<PhotoShotsQueue> {
    const queue: PhotoShotsQueue = { waiting: 0, products: {} }
    for (const shot of (await store.read()).shots) {
      if (shot.status === 'done') continue
      const row = (queue.products[shot.productId] ||= { waiting: 0, failed: 0 })
      if (shot.status === 'failed') row.failed += 1
      else { row.waiting += 1; queue.waiting += 1 }
    }
    return queue
  },

  /** 排着队还没开始的都不出了；正在出的会出完 */
  async stopWaiting(): Promise<void> {
    await store.mutate((db) => { db.shots = db.shots.filter((shot) => shot.status !== 'pending') })
  },

  async retry(id: string): Promise<void> {
    const changed = await store.mutate((db) => {
      const shot = db.shots.find((item) => item.id === id && item.status === 'failed')
      if (!shot) return false
      shot.status = 'pending'
      delete shot.note
      return true
    })
    if (!changed) return
    rememberJobMember(`photo-shot:${id}`)
    kick()
  },

  /** 不要这张；图文里正用着的只从这里拿掉，文件留着 */
  async remove(id: string): Promise<void> {
    const shot = await store.mutate((db) => {
      const index = db.shots.findIndex((item) => item.id === id)
      return index < 0 ? null : db.shots.splice(index, 1)[0]!
    })
    if (!shot?.path) return
    const path = resolve(shot.path)
    if (!(await deps.inUse()).some((used) => resolve(used) === path)) await rm(path, { force: true }).catch(() => undefined)
  },

  /** 传空对象就是恢复默认 */
  async saveStyle(input: Partial<PhotoShotStyle>): Promise<PhotoShotStyle> {
    const style = normalizePhotoShotStyle(input)
    const isDefault = JSON.stringify(style) === JSON.stringify(normalizePhotoShotStyle(undefined))
    await store.mutate((db) => { db.style = isDefault ? null : style })
    return style
  },

  async done(): Promise<PhotoShot[]> {
    return (await store.read()).shots.filter((shot) => shot.status === 'done' && shot.path)
  },
}
