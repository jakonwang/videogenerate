/**
 * 一键上新 · 品牌模板（主进程）：
 * AI 看图（挑参考图、写款名和越南语短文案、翻译参数）→ 按模板出首图 / 佩戴 / 手持 / 细节 → 和参考图比对 → 程序排版成整套图 → 人检查后放进上架草稿或导出。
 * 两个商品同时做；改字、换参数只重新排版，不再出图。
 */
import { randomUUID } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import { extname, join } from 'node:path'
import sharp from 'sharp'
import { getAppPaths } from '../../lib/paths'
import { createJsonStore } from '../content-hub/stores'
import {
  BRAND_MAX_COVERS,
  BRAND_MAX_ITEMS,
  BRAND_MAX_REFS,
  BRAND_SHOTS,
  BUILTIN_BRAND_TEMPLATES,
  brandItemStatus,
  brandShotKey,
  buildBrandAnalyzePrompt,
  buildBrandCheckPrompt,
  buildBrandImagePrompt,
  buildBrandScenePrompt,
  buildBrandShots,
  buildPolicyPrompt,
  emptyBrandKit,
  normalizeBrandCopy,
  parseBrandAnalysis,
  parseBrandCheck,
  parsePolicy,
  type BrandCopy,
  type BrandCreateInput,
  type BrandItem,
  type BrandKit,
  type BrandKitInput,
  type BrandOutput,
  type BrandTemplate,
} from '../../../shared/brandTemplates'
import { renderBrandCare, renderBrandCraft, renderBrandMain, renderBrandMood, renderBrandSpec } from './render'

type Db = { schemaVersion: 1; kit: BrandKit; templates: BrandTemplate[]; items: BrandItem[] }
const store = createJsonStore<Db>('brand-templates.json', () => ({ schemaVersion: 1, kit: emptyBrandKit(), templates: [], items: [] }), (db) => ({
  schemaVersion: 1,
  kit: { ...emptyBrandKit(), ...(db?.kit || {}) },
  templates: Array.isArray(db?.templates) ? db.templates : [],
  items: Array.isArray(db?.items) ? db.items : [],
}))

const text = (value: unknown) => String(value ?? '').trim()
const messageOf = (error: unknown, fallback: string) => text((error as Error)?.message || error) || fallback
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const isImage = (path: unknown): path is string => typeof path === 'string' && IMAGE_EXT.has(extname(path).toLowerCase()) && existsSync(path)
const CHINESE = /[一-鿿]/
const WORKERS = 2

type ChatImage = { mimeType: string; base64: string }
type DraftLike = { id: string; productId?: string; source: { title: string; props: Array<{ name: string; value: string }> }; images: Array<{ original: string; origin?: string }>; sourceImages: string[] }
type Deps = {
  now: () => number
  credentials: () => Promise<any>
  chat: (input: { credentials: any; system?: string; prompt: string; images?: ChatImage[]; timeoutMs?: number }) => Promise<unknown>
  image: (input: { credentials: any; prompt: string; imagePaths: string[]; aspectRatio: string; outputPath: string; uploadKeyPrefix: string }) => Promise<unknown>
  draft: (id: string) => Promise<DraftLike | null>
  applyToDraft: (input: { id: string; main: string[]; description: string[]; spare: string[] }) => Promise<unknown>
  product: (id: string) => Promise<{ name: string; images: string[]; facts: string } | null>
  brandName: () => Promise<string>
}
const defaultDeps: Deps = {
  now: () => Date.now(),
  credentials: async () => (await import('../clone/repo')).cloneRepo.getCredentials(),
  chat: async (input) => (await import('../clone/unifiedChat')).generateChatCompletion(input),
  image: async (input) => (await import('../live-photo/pasteReplace')).generateWithGrs(input),
  draft: async (id) => (await import('../listing-drafts/service')).listingDraftsService.get(id),
  applyToDraft: async (input) => (await import('../listing-drafts/service')).listingDraftsService.applyBrandImages(input),
  product: async (id) => {
    const { productsRepo } = await import('../products/repo')
    const product: any = (await productsRepo.list()).find((entry) => entry.id === id)
    if (!product) return null
    const images = [product.coverImagePath, ...(product.images || []).map((image: any) => image.filePath)].filter(isImage)
    return { name: product.name, images: Array.from(new Set(images)), facts: text(product.remark).replace(/1688：\S+/g, '').trim() }
  },
  brandName: async () => text((await (await import('../content-hub/stores')).brandMemoryStore.read()).brand.brandName),
}
let deps: Deps = defaultDeps
export function setBrandTemplatesTestDependencies(next: Partial<Deps>) {
  deps = { ...defaultDeps, ...next }
}

const root = () => join(getAppPaths().dataDir, 'brand-templates')
const itemDir = (id: string) => join(root(), 'items', id)
const contentOf = (result: unknown) => text((result as { content?: unknown })?.content)

async function chatImage(path: string): Promise<ChatImage> {
  const body = await sharp(path).rotate().flatten({ background: '#ffffff' }).resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
  return { mimeType: 'image/jpeg', base64: body.toString('base64') }
}

async function patchItem(id: string, fn: (item: BrandItem) => void) {
  return await store.mutate((db) => {
    const item = db.items.find((entry) => entry.id === id)
    if (!item) return null
    fn(item)
    item.updatedAt = deps.now()
    return structuredClone(item)
  })
}
async function readItem(id: string) {
  const item = (await store.read()).items.find((entry) => entry.id === id)
  return item ? structuredClone(item) : null
}
async function mustRead(id: string) {
  const item = await readItem(id)
  if (!item) throw new Error('这个商品已经删掉了')
  return item
}
const allTemplates = (db: Db) => [...db.templates, ...BUILTIN_BRAND_TEMPLATES]

/* ------------------------------------------------------------------ 每一步 */

async function analyze(item: BrandItem, kit: BrandKit) {
  const result = await deps.chat({
    credentials: await deps.credentials(),
    system: 'You are a jewelry and fashion e-commerce art director. Reply with JSON only.',
    prompt: buildBrandAnalyzePrompt({ name: item.name, facts: item.facts, imageCount: item.sourceImages.length, brandName: kit.brandName }),
    images: await Promise.all(item.sourceImages.map(chatImage)),
    timeoutMs: 120_000,
  })
  const parsed = parseBrandAnalysis(contentOf(result), item.sourceImages.length)
  await patchItem(item.id, (entry) => {
    entry.copy = parsed.copy
    entry.category = parsed.category
    entry.subject = parsed.subject
    entry.refs = parsed.refs.map((index) => item.sourceImages[index])
  })
}

async function shoot(itemId: string, key: string) {
  const item = await patchItem(itemId, (entry) => {
    if (entry.shots[key]?.status === 'pending') entry.shots[key] = { ...entry.shots[key], status: 'running', error: undefined }
  })
  const state = item?.shots[key]
  if (!item || !state) return
  try {
    const db = await store.read()
    const template = allTemplates(db).find((entry) => entry.id === state.templateId)
    if (!template) throw new Error('这个模板已经删掉了')
    const refs = item.refs.filter((path) => existsSync(path)).slice(0, BRAND_MAX_REFS)
    if (!refs.length) throw new Error('商品参考图不见了，请重新添加商品')
    const scenePath = template.scenePath && existsSync(template.scenePath) ? template.scenePath : undefined
    const giftBox = item.giftBox && state.shot === 'cover' && db.kit.giftBoxPath && existsSync(db.kit.giftBoxPath) ? db.kit.giftBoxPath : ''
    const output = join(itemDir(item.id), 'base', `${key.replace(/[^\w-]+/g, '-')}-${randomUUID().slice(0, 8)}.png`)
    await deps.image({
      credentials: await deps.credentials(),
      prompt: buildBrandImagePrompt({ shot: state.shot, template: { ...template, scenePath }, category: item.category, subject: item.subject, refCount: refs.length, giftBox: Boolean(giftBox) }),
      imagePaths: [...refs, ...(scenePath ? [scenePath] : []), ...(giftBox ? [giftBox] : [])],
      aspectRatio: '1:1',
      outputPath: output,
      uploadKeyPrefix: 'grsai-input/brand-templates',
    })
    await patchItem(item.id, (entry) => {
      if (entry.shots[key]) entry.shots[key] = { shot: state.shot, templateId: state.templateId, status: 'done', path: output }
    })
  } catch (error) {
    await patchItem(item.id, (entry) => {
      if (entry.shots[key]) entry.shots[key] = { ...entry.shots[key], status: 'failed', error: messageOf(error, '出图失败') }
    })
  }
}

/** 比对新出的图和参考图；看图失败不影响出图，只是不给结论 */
async function check(item: BrandItem) {
  const keys = Object.entries(item.shots).filter(([, state]) => state.status === 'done' && state.path && !state.check).map(([key]) => key)
  if (!keys.length || !item.refs[0]) return
  try {
    const images = await Promise.all([item.refs[0], ...keys.map((key) => item.shots[key].path!)].map(chatImage))
    const result = await deps.chat({ credentials: await deps.credentials(), system: 'You are a strict product photo inspector. Reply with JSON only.', prompt: buildBrandCheckPrompt(keys), images, timeoutMs: 120_000 })
    const verdicts = parseBrandCheck(contentOf(result), keys)
    await patchItem(item.id, (entry) => {
      for (const [key, verdict] of Object.entries(verdicts)) if (entry.shots[key]?.path === item.shots[key].path) Object.assign(entry.shots[key], verdict)
    })
  } catch (error) {
    console.error('[brand-templates] check failed', error)
  }
}

async function composeNow(itemId: string) {
  const item = await readItem(itemId)
  if (!item?.copy) return
  const { kit } = await store.read()
  const copy = item.copy
  const done = Object.entries(item.shots).filter(([, state]) => state.status === 'done' && state.path && existsSync(state.path))
  if (!done.length) return
  // 每次换新文件名：缩略图缓存不会显示旧图
  const stamp = randomUUID().slice(0, 8)
  const file = (key: string) => join(itemDir(item.id), 'out', `${key.replace(/[^\w-]+/g, '-')}-${stamp}.jpg`)
  const of = (shot: string) => done.find(([, state]) => state.shot === shot)?.[1]
  const outputs: BrandOutput[] = []
  try {
    for (const [key, state] of done) {
      // 礼盒在角落里，放大会把它裁掉
      const zoom = state.shot === 'cover' ? !(item.giftBox && kit.giftBoxPath) : state.shot === 'wear'
      outputs.push({ key, kind: 'main', path: await renderBrandMain({ basePath: state.path!, output: file(key), kit, name: copy.name, box: state.box, zoom, narrow: item.category === 'necklace' }) })
    }
    const cover = of('cover') || done[0][1]
    const mood = of('wear') || cover
    outputs.push({ key: 'd-spec', kind: 'detail', path: await renderBrandSpec({ basePath: cover.path!, box: cover.box, output: file('d-spec'), kit, copy }) })
    if (copy.moodTitle && copy.moodText) outputs.push({ key: 'd-mood', kind: 'detail', path: await renderBrandMood({ basePath: mood.path!, box: mood.box, output: file('d-mood'), kit, copy }) })
    const small = of('macro')
    const large = of('hold') || (small ? cover : undefined)
    if (large && copy.craftTitle) {
      const detail = small || cover
      outputs.push({ key: 'd-craft', kind: 'detail', path: await renderBrandCraft({ largePath: large.path!, largeBox: large.box, smallPath: detail.path!, smallBox: detail.box, output: file('d-craft'), kit, copy }) })
    }
    const care = await renderBrandCare({ output: file('d-care'), kit, care: item.category !== 'other' })
    if (care) outputs.push({ key: 'd-care', kind: 'detail', path: care })
    await patchItem(item.id, (entry) => {
      entry.outputs = outputs
      entry.composeError = undefined
    })
    await Promise.all(item.outputs.map((output) => rm(output.path, { force: true }).catch(() => undefined)))
  } catch (error) {
    await Promise.all(outputs.map((output) => rm(output.path, { force: true }).catch(() => undefined)))
    await patchItem(item.id, (entry) => {
      entry.composeError = messageOf(error, '排版失败')
    })
  }
}

/** 同一个商品的排版排队做，别让两次改字互相盖掉 */
const composing = new Map<string, Promise<void>>()
function compose(itemId: string) {
  const run: Promise<void> = (composing.get(itemId) || Promise.resolve()).then(() => composeNow(itemId)).finally(() => {
    if (composing.get(itemId) === run) composing.delete(itemId)
  })
  composing.set(itemId, run)
  return run
}

async function runItem(id: string) {
  let item = await readItem(id)
  if (!item) return
  if (!item.copy) {
    try {
      await analyze(item, (await store.read()).kit)
    } catch (error) {
      await patchItem(id, (entry) => {
        entry.copyError = messageOf(error, 'AI 看图失败')
      })
      return
    }
    item = await readItem(id)
    if (!item) return
  }
  const pending = Object.entries(item.shots).filter(([, state]) => state.status === 'pending').map(([key]) => key)
  await Promise.all(pending.map((key) => shoot(id, key)))
  item = await readItem(id)
  if (!item) return
  await check(item)
  await compose(id)
}

/* ------------------------------------------------------------------ 调度 */

const active = new Set<string>()
const workers = new Set<Promise<void>>()

/** 有没做的镜头，或者图出好了还没排版（软件中途关掉过） */
const needsWork = (item: BrandItem) =>
  !item.copyError && (Object.values(item.shots).some((state) => state.status === 'pending') || (!item.outputs.length && !item.composeError && Object.values(item.shots).some((state) => state.status === 'done')))

async function work() {
  for (;;) {
    const db = await store.read()
    const next = [...db.items].sort((a, b) => a.createdAt - b.createdAt).find((item) => !active.has(item.id) && needsWork(item))
    if (!next) return
    active.add(next.id)
    try {
      await runItem(next.id)
    } finally {
      active.delete(next.id)
    }
  }
}

function kick() {
  while (workers.size < WORKERS) {
    const worker: Promise<void> = work().catch((error) => console.error('[brand-templates] worker failed', error)).finally(() => { workers.delete(worker) })
    workers.add(worker)
  }
}

/* ------------------------------------------------------------------ 对外 */

const withStatus = (item: BrandItem) => ({ ...item, status: brandItemStatus(item) })

async function copyAsset(path: string | null, name: string) {
  if (!path) return undefined
  if (!isImage(path)) throw new Error('只支持 JPG、PNG、WEBP 图片')
  await sharp(path).metadata().catch(() => {
    throw new Error('这张图片打不开')
  })
  const target = join(root(), 'kit', `${name}-${randomUUID().slice(0, 8)}${extname(path).toLowerCase()}`)
  await mkdir(join(root(), 'kit'), { recursive: true })
  await copyFile(path, target)
  return target
}

export const brandTemplatesService = {
  async state() {
    const db = await store.read()
    const kit = db.kit.updatedAt ? db.kit : { ...db.kit, brandName: await deps.brandName().catch(() => '') }
    return { kit, templates: allTemplates(db), items: [...db.items].sort((a, b) => b.createdAt - a.createdAt).map(withStatus) }
  },

  /** 图片字段：给新路径 = 换图，null = 去掉，不给 = 不变 */
  async saveKit(input: BrandKitInput) {
    const current = (await store.read()).kit
    const next: BrandKit = { ...current, updatedAt: deps.now() }
    if (input.brandName !== undefined) next.brandName = text(input.brandName).replace(/\s+/g, ' ').slice(0, 30)
    if (input.accent !== undefined && /^#[0-9a-f]{6}$/i.test(input.accent)) next.accent = input.accent
    for (const key of ['wordmarkPath', 'logoPath', 'giftBoxPath'] as const) {
      if (input[key] !== undefined && input[key] !== current[key]) next[key] = await copyAsset(input[key] ?? null, key.replace('Path', ''))
    }
    if (!next.brandName) throw new Error('先填品牌名')
    if (input.policy !== undefined) next.policy = String(input.policy).trim().slice(0, 1200)
    if (next.policy !== current.policy) {
      next.policyVi = next.policy
      if (CHINESE.test(next.policy)) {
        next.policyVi = parsePolicy(contentOf(await deps.chat({ credentials: await deps.credentials(), system: 'You translate shop policies. Reply with the translation only.', prompt: buildPolicyPrompt(next.policy), timeoutMs: 60_000 }))).slice(0, 1500)
        if (!next.policyVi || CHINESE.test(next.policyVi)) throw new Error('保修规则没翻译出来，请再保存一次')
      }
    } else if (input.policyVi !== undefined) {
      next.policyVi = String(input.policyVi).trim().slice(0, 1500)
      if (CHINESE.test(next.policyVi)) throw new Error('图上的保修规则还有中文，请改成越南语')
    }
    await store.mutate((db) => {
      db.kit = next
    })
    return next
  },

  /** 自己做模板：用文字描述（可加一张参考照片）先出一张空场景，以后出图都照着它 */
  async createTemplate(input: { name: string; description?: string; referencePath?: string }) {
    const name = text(input?.name).slice(0, 20)
    const description = text(input?.description).slice(0, 600)
    if (!name) throw new Error('先给模板起个名字')
    if (!description && !input?.referencePath) throw new Error('写一句想要的场景，或者放一张参考照片')
    if (input.referencePath && !isImage(input.referencePath)) throw new Error('只支持 JPG、PNG、WEBP 图片')
    const id = randomUUID()
    const scenePath = join(root(), 'scenes', `${id}.png`)
    await deps.image({ credentials: await deps.credentials(), prompt: buildBrandScenePrompt(description, Boolean(input.referencePath)), imagePaths: input.referencePath ? [input.referencePath] : [], aspectRatio: '1:1', outputPath: scenePath, uploadKeyPrefix: 'grsai-input/brand-templates' })
    const template: BrandTemplate = {
      id,
      name,
      builtin: false,
      scene: `the product rests on the surface shown in the scene image${description ? ` (${description})` : ''}, with real directional light and real contact shadows.`,
      mood: 'a plain backdrop in the same colors and light as the scene image',
      scenePath,
      createdAt: deps.now(),
    }
    await store.mutate((db) => {
      db.templates.unshift(template)
    })
    return template
  },

  async removeTemplate(id: string) {
    const removed = await store.mutate((db) => {
      const found = db.templates.find((entry) => entry.id === id)
      if (found && db.items.some((item) => Object.values(item.shots).some((state) => state.templateId === id && (state.status === 'pending' || state.status === 'running')))) throw new Error('还有商品正在用这个模板出图，等做完再删')
      db.templates = db.templates.filter((entry) => entry.id !== id)
      return found
    })
    if (removed?.scenePath) await rm(removed.scenePath, { force: true })
    return { ok: true as const }
  },

  async create(input: BrandCreateInput) {
    const db = await store.read()
    if (!db.kit.brandName) throw new Error('先填好品牌资料')
    const known = new Set(allTemplates(db).map((template) => template.id))
    const templateIds = Array.from(new Set(input?.templateIds || [])).filter((id) => known.has(id)).slice(0, BRAND_MAX_COVERS)
    if (!templateIds.length) throw new Error('先选一个模板')
    const wanted = input?.items || []
    if (!wanted.length) throw new Error('先选商品')
    if (wanted.length > BRAND_MAX_ITEMS) throw new Error(`一次最多 ${BRAND_MAX_ITEMS} 个商品`)
    const giftBox = Boolean(input.giftBox && db.kit.giftBoxPath)
    const shots = BRAND_SHOTS.filter((shot) => (input.shots || []).includes(shot))
    const at = deps.now()
    const items: BrandItem[] = []
    for (const [index, entry] of wanted.entries()) {
      const draft = entry.draftId ? await deps.draft(entry.draftId) : null
      if (entry.draftId && !draft) throw new Error('有个上架草稿已经删掉了，请重新选')
      const product = entry.productId ? await deps.product(entry.productId) : null
      if (entry.productId && !product) throw new Error('有个商品已经从商品库删掉了，请重新选')
      const name = text(entry.name) || draft?.source.title || product?.name || ''
      const fromDraft = draft ? [...draft.sourceImages, ...draft.images.filter((image) => image.origin !== 'template').map((image) => image.original)] : []
      const images = Array.from(new Set([...(entry.imagePaths || []), ...fromDraft, ...(product?.images || [])])).filter(isImage).slice(0, 6)
      if (!images.length) throw new Error(`「${name || `第 ${index + 1} 个商品`}」没有能用的图片`)
      const id = randomUUID()
      // 拷一份：原图被删、草稿重新采集都不影响重做
      await mkdir(join(itemDir(id), 'source'), { recursive: true })
      const copies = await Promise.all(images.map(async (path, n) => {
        const target = join(itemDir(id), 'source', `${n + 1}${extname(path).toLowerCase()}`)
        await copyFile(path, target)
        return target
      }))
      const facts = [text(entry.facts), ...(draft ? draft.source.props.slice(0, 30).map((prop) => `${prop.name}：${prop.value}`) : []), product?.facts || ''].filter(Boolean).join('\n').slice(0, 3000)
      items.push({
        id, draftId: draft?.id, productId: entry.productId || draft?.productId, name: name.slice(0, 120), sourceImages: copies, refs: [], facts, giftBox, category: 'other', subject: '',
        shots: buildBrandShots(templateIds, shots), outputs: [], createdAt: at + index, updatedAt: at + index,
      })
    }
    await store.mutate((next) => {
      next.items.unshift(...items)
    })
    kick()
    return items.map(withStatus)
  },

  /** 重做：不给 key 就是把失败的都重来；给了 key 就只重出这一张（会再扣一张图的点） */
  async retry(input: { id: string; key?: string }) {
    if (active.has(input?.id)) throw new Error('这个商品还在出图，等它做完再重做')
    const item = await patchItem(input?.id, (entry) => {
      entry.copyError = undefined
      entry.composeError = undefined
      for (const [key, state] of Object.entries(entry.shots)) {
        if (input.key ? key === input.key : state.status === 'failed') entry.shots[key] = { shot: state.shot, templateId: state.templateId, status: 'pending' }
      }
    })
    if (!item) throw new Error('这个商品已经删掉了')
    // 只有排版失败：直接再排一次
    if (needsWork(item) && Object.values(item.shots).some((state) => state.status === 'pending')) kick()
    else await compose(item.id)
    return withStatus(await mustRead(item.id))
  },

  /** 给做好的商品再加一张别的模板的首图 */
  async addCover(input: { id: string; templateId: string }) {
    if (active.has(input?.id)) throw new Error('这个商品还在出图，等它做完再加')
    if (!allTemplates(await store.read()).some((template) => template.id === input?.templateId)) throw new Error('这个模板已经删掉了')
    const item = await patchItem(input.id, (entry) => {
      const key = brandShotKey('cover', input.templateId)
      if (entry.shots[key]) return
      if (Object.values(entry.shots).filter((state) => state.shot === 'cover').length >= BRAND_MAX_COVERS) throw new Error(`一个商品最多 ${BRAND_MAX_COVERS} 张首图`)
      entry.shots[key] = { status: 'pending', shot: 'cover', templateId: input.templateId }
    })
    if (!item) throw new Error('这个商品已经删掉了')
    kick()
    return withStatus(item)
  },

  /** 选哪张首图当第一张；详情参数卡跟着换 */
  async setCover(input: { id: string; key: string }) {
    if (active.has(input?.id)) throw new Error('这个商品还在出图，等它做完再换')
    const item = await patchItem(input?.id, (entry) => {
      const picked = entry.shots[input.key]
      if (picked?.shot !== 'cover' || picked.status !== 'done') return
      const { [input.key]: first, ...rest } = entry.shots
      entry.shots = { [input.key]: first, ...rest }
    })
    if (!item) throw new Error('这个商品已经删掉了')
    await compose(item.id)
    return withStatus(await mustRead(item.id))
  },

  /** 改图上的字：只重新排版，不扣点 */
  async updateCopy(input: { id: string; copy: BrandCopy }) {
    const copy = normalizeBrandCopy(input?.copy)
    if (!copy.name) throw new Error('款名不能空着')
    const item = await patchItem(input.id, (entry) => {
      entry.copy = copy
    })
    if (!item) throw new Error('这个商品已经删掉了')
    if (!active.has(item.id)) await compose(item.id)
    return withStatus(await mustRead(item.id))
  },

  /** 品牌资料改了以后：把做好的重新排版一遍 */
  async recompose(ids: string[]) {
    for (const id of ids || []) if (!active.has(id)) await compose(id)
    return { ok: true as const }
  },

  async applyToDraft(ids: string[]) {
    let count = 0
    for (const id of ids || []) {
      const item = await readItem(id)
      if (!item?.draftId || !item.outputs.length || active.has(id)) continue
      const main = item.outputs.filter((output) => output.kind === 'main')
      const spare = main.filter((output) => output.key.startsWith('cover:')).slice(1)
      const paths = (outputs: BrandOutput[]) => outputs.map((output) => output.path)
      await deps.applyToDraft({ id: item.draftId, main: paths(main.filter((output) => !spare.includes(output))), description: paths(item.outputs.filter((output) => output.kind === 'detail')), spare: paths(spare) })
      await patchItem(id, (entry) => {
        entry.appliedAt = deps.now()
      })
      count += 1
    }
    if (!count) throw new Error('选中的商品没有上架草稿，请用「导出图片」')
    return { count }
  },

  /** 每个商品一个文件夹，重名自动加序号，不覆盖已有文件 */
  async exportTo(ids: string[], directory: string) {
    let count = 0
    for (const id of ids || []) {
      const item = await readItem(id)
      if (!item?.outputs.length) continue
      const base = (item.name || item.copy?.name || 'product').replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 40).replace(/[. ]+$/, '') || 'product'
      let target = join(directory, base)
      for (let n = 2; existsSync(target); n += 1) target = join(directory, `${base} ${n}`)
      await mkdir(target, { recursive: true })
      const index = { main: 0, detail: 0 }
      for (const output of item.outputs) {
        index[output.kind] += 1
        await copyFile(output.path, join(target, `${output.kind === 'main' ? '主图' : '详情'}-${String(index[output.kind]).padStart(2, '0')}.jpg`), constants.COPYFILE_EXCL)
        count += 1
      }
    }
    if (!count) throw new Error('选中的商品还没有做好的图')
    return count
  },

  async remove(ids: string[]) {
    const gone = new Set((ids || []).filter((id) => /^[0-9a-f-]{36}$/i.test(id)))
    await store.mutate((db) => {
      db.items = db.items.filter((item) => !gone.has(item.id))
    })
    await Promise.all([...gone].map((id) => rm(itemDir(id), { recursive: true, force: true }).catch(() => undefined)))
    return { ok: true as const }
  },

  /** 启动时：出到一半的图标成失败让人点重试（可能已经扣过点，不自动重出）；还没开始的接着做 */
  async resume() {
    await store.mutate((db) => {
      for (const item of db.items) {
        for (const [key, state] of Object.entries(item.shots)) if (state.status === 'running') item.shots[key] = { ...state, status: 'failed', error: '软件关闭时正在出图，点重试再出一次' }
      }
    })
    kick()
  },

  /** 测试用 */
  async idle() {
    while (workers.size) await Promise.all(workers)
  },
  resetCache() {
    store.resetCache()
  },
}
