/**
 * 一键上新 · 1688 上架草稿（主进程）：
 * 采集（JustOneAPI 1688 详情 + 详情图，图片下载到本地，建商品库条目）→ AI 越南语文案和规格翻译 → 品牌水印 → 用户检查编辑 → 发到 TikTok 店铺。
 * 同一时间只跑一个草稿的一段；发布另有一条队列，两次发布之间随机隔几分钟。
 */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { chatImageInput as imageInput } from '../../lib/chatImage'
import { getAppPaths } from '../../lib/paths'
import { rememberJobMember, withJobMember } from '../../lib/teamMember'
import { createJsonStore } from '../content-hub/stores'
import {
  LISTING_MAX_IMAGES,
  LISTING_MAX_LINKS,
  LISTING_STAGES,
  buildListingCopyPrompt,
  normalizeListingPricing,
  freshListingStages,
  listingBannedWords,
  listingChecklist,
  listingPrice,
  listingReady,
  listingSkuCode,
  listingStatus,
  nextListingStage,
  listingSettled,
  normalize1688Detail,
  normalizeListingOptions,
  parse1688Links,
  parse1688OfferId,
  parseListingCopy,
  buildTitleTranslatePrompt,
  pruneTitleZh,
  type ListingAttribute,
  type ListingDraft,
  type ListingImage,
  type ListingLogistics,
  type ListingOptions,
  LISTING_MAX_DESCRIPTION_IMAGES,
  type ListingPublish,
  type ListingPublishMode,
  type ListingSku,
  type ListingStage,
} from '../../../shared/listingDraft'
import { SHOP_MARKET_CODES, isShopMarket, roundPrice, shopMarket, shopMarketOf, type ListingPricing, type ShopMarket } from '../../../shared/shopMarket'
import { mayStartJob, onAutomationBack } from '../../lib/teamGate'

type Db = { schemaVersion: 1; drafts: ListingDraft[]; /** 点了删除的：草稿 id → 时间，云同步用 */ deleted?: Record<string, number>; options?: Partial<ListingOptions>; /** 每个国家各自的定价 */ pricings?: Partial<Record<ShopMarket, ListingPricing>>; publishGapMinutes?: [number, number] }
const store = createJsonStore<Db>('listing-drafts.json', () => ({ schemaVersion: 1, drafts: [] }), (db) => ({
  schemaVersion: 1,
  drafts: Array.isArray(db?.drafts) ? db.drafts : [],
  options: db?.options,
  pricings: db?.pricings,
  deleted: db?.deleted || {},
  publishGapMinutes: Array.isArray(db?.publishGapMinutes) ? db.publishGapMinutes : undefined,
}))

/** 这个国家的定价：没单独存过的，上次用的方案正好是它就用那份，否则用默认 */
const pricingFor = (db: Db, market: ShopMarket) => normalizeListingPricing(db.pricings?.[market] || (shopMarketOf(db.options?.market) === market ? db.options?.pricing : undefined), market)
const keepPricing = (db: Db, options: ListingOptions) => {
  // 换国家前，先把上次那个国家的留下
  if (db.options?.pricing) { const last = shopMarketOf(db.options.market); db.pricings = { [last]: pricingFor(db, last), ...db.pricings } }
  db.pricings = { ...db.pricings, [options.market]: options.pricing }
}

const text = (value: unknown) => String(value ?? '').trim()
/** 界面语言 → 类目显示语言 */
const listingLangOf = (value: unknown): 'zh' | 'en' | 'vi' => (/^vi/i.test(String(value || '')) ? 'vi' : /^en/i.test(String(value || '')) ? 'en' : 'zh')
const messageOf = (error: unknown, fallback: string) => text((error as Error)?.message || error) || fallback
const IMAGE_MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }

export type ListingShop = { shopKey: string; name: string; region: string; loggedIn: boolean }

/** 发到店铺的那一步：按商家后台的真实接口实现，见 ./publisher */
export type ListingPublisher = (input: {
  draft: ListingDraft
  shop: ListingShop
  /** 之前已经存进这个店的商品 id：再发就是改这个草稿 */
  productId?: string
  mode?: ListingPublishMode
  onStep: (step: NonNullable<ListingPublish['step']>) => Promise<void>
  /** 商家后台草稿已存好（拿到商品 id）时调用 */
  onSaved?: (tiktokProductId: string) => Promise<void>
}) => Promise<{ tiktokProductId: string }>

type Deps = {
  now: () => number
  justone: (input: { path: string; params: Record<string, string> }) => Promise<{ data: any }>
  download: (url: string) => Promise<{ buffer: Buffer; ext: string }>
  credentials: () => Promise<any>
  chat: (input: { credentials: any; system?: string; prompt: string; images?: Array<{ mimeType: string; base64: string }>; timeoutMs?: number }) => Promise<unknown>
  upsertProduct: (input: { id?: string; name: string; images: string[]; remark?: string; code?: string }) => Promise<{ id: string }>
  linkTiktokProduct: (productId: string, tiktokProductId: string) => Promise<void>
  watermark: (input: { templateId: string; sourcePaths: string[]; outputDir: string }) => Promise<{ success: string[]; failed: Array<{ name: string; reason: string }> }>
  brand: () => Promise<{ name?: string; tone?: string; avoid?: string[] }>
  shops: () => Promise<ListingShop[]>
  publish: ListingPublisher
  sleep: (ms: number) => Promise<void>
  random: () => number
  /** 1688 App 分享的短链接 → 商品 id（认不出返回空） */
  resolveShortLink: (url: string) => Promise<string>
}

/** 短链接返回的正文里带着真正的商品链接（wireless1688://…url=https%3A%2F%2Fm.1688.com%2Foffer%2F123.html），也可能直接跳转 */
export async function defaultResolveShortLink(url: string) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(url, { redirect: 'follow', signal: controller.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' } })
    const body = await response.text()
    let decoded = body
    try {
      decoded = decodeURIComponent(body)
    } catch {
      decoded = body
    }
    return parse1688OfferId(response.url) || parse1688OfferId(decoded) || (decoded.match(/offerId=(\d{6,20})/) || [])[1] || ''
  } finally {
    clearTimeout(timer)
  }
}

async function defaultDownload(url: string) {
  const candidates = [url]
  if (url.startsWith('https://img.alicdn.com/')) candidates.push(url.replace('https://img.alicdn.com/', 'https://gw.alicdn.com/'))
  let lastError: unknown
  for (const candidate of candidates) {
    try {
      const res = await fetch(candidate, { signal: AbortSignal.timeout(30_000), headers: { Referer: 'https://detail.1688.com/' } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const type = text(res.headers.get('content-type'))
      const ext = /png/.test(type) ? '.png' : /webp/.test(type) ? '.webp' : '.jpg'
      return { buffer: Buffer.from(await res.arrayBuffer()), ext }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

const defaultDeps: Deps = {
  now: () => Date.now(),
  justone: async (input) => (await import('../justone/client')).justoneCall({ ...input, feature: 'listing-drafts' } as any),
  download: defaultDownload,
  credentials: async () => (await import('../clone/repo')).cloneRepo.getCredentials(),
  chat: async (input) => (await import('../clone/unifiedChat')).generateChatCompletion(input),
  upsertProduct: async (input) => {
    const { productsRepo } = await import('../products/repo')
    const at = Date.now()
    const images = []
    for (const [index, filePath] of input.images.entries()) {
      const info = await stat(filePath).catch(() => null)
      if (!info) continue
      images.push({ id: randomUUID(), productId: input.id || '', filePath, fileName: filePath.split(/[\\/]/).pop() || '', fileSize: info.size, createdAt: at, updatedAt: at, isCover: index === 0 })
    }
    const saved = await productsRepo.upsert({
      ...(input.id ? { id: input.id } : {}),
      name: input.name,
      type: 'general',
      remark: input.remark,
      ...(input.code ? { code: input.code } : {}),
      images,
      coverImagePath: images[0]?.filePath,
      livePhotoReferenceImagePath: images[0]?.filePath,
    } as any)
    return { id: saved.id }
  },
  linkTiktokProduct: async (productId, tiktokProductId) => {
    const { productsRepo } = await import('../products/repo')
    const product = (await productsRepo.list()).find((entry) => entry.id === productId)
    if (!product) return
    const ids = Array.from(new Set([...(product.tiktokProductIds || []), tiktokProductId]))
    await productsRepo.upsert({ id: product.id, name: product.name, type: product.type, tiktokProductIds: ids } as any)
  },
  watermark: async (input) => (await import('../product-watermark/service')).productWatermarkService.processBatch(input),
  brand: async () => {
    const { brandMemoryStore } = await import('../content-hub/stores')
    const brand = (await brandMemoryStore.read()).brand
    return { name: text(brand.brandName) || undefined, tone: text(brand.tone) || undefined, avoid: (brand.bannedWords || []).map(text).filter(Boolean) }
  },
  shops: async () => {
    const { creatorHubService } = await import('../tiktok-creator-hub/service')
    return (creatorHubService.listShops() as Array<{ id: string; name: string; region: string; loginState?: string }>).map((shop) => ({
      shopKey: shop.id,
      name: shop.name,
      region: text(shop.region).toUpperCase() || 'VN',
      loggedIn: shop.loginState === 'valid',
    }))
  },
  publish: async (input) => (await import('./publisher')).publishToSellerCenter(input),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: () => Math.random(),
  resolveShortLink: defaultResolveShortLink,
}
let deps: Deps = defaultDeps
export function setListingDraftsTestDependencies(next: Partial<Deps>) {
  deps = { ...defaultDeps, ...next }
}

const MAX_UPLOAD_IMAGES = 60
const draftDir = (id: string) => join(getAppPaths().dataDir, 'listing-drafts', id)

/* ------------------------------------------------------------------ 每一段 */

async function saveImage(dir: string, name: string, url: string) {
  const { buffer, ext } = await deps.download(url)
  if (buffer.length < 200) throw new Error('图片是空的')
  const file = join(dir, `${name}${ext}`)
  await writeFile(file, buffer)
  return file
}

/** 并发下载，失败的跳过（返回 null） */
async function saveImages(dir: string, prefix: string, urls: string[], limit = 4) {
  const out: Array<string | null> = new Array(urls.length).fill(null)
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, urls.length) }, async () => {
      while (cursor < urls.length) {
        const index = cursor++
        out[index] = await saveImage(dir, `${prefix}-${String(index + 1).padStart(2, '0')}`, urls[index]).catch(() => null)
      }
    }),
  )
  return out
}

async function runCollect(draft: ListingDraft) {
  const detail = await deps.justone({ path: '/api/1688/get-item-detail/v2', params: { itemId: draft.source.offerId } })
  if (!detail?.data) throw new Error('1688 上没找到这个商品（可能已下架或链接不对）')
  const description = await deps.justone({ path: '/api/1688/get-item-description-images/v1', params: { itemId: draft.source.offerId } }).catch(() => null)
  const collected = normalize1688Detail(detail.data, description?.data)
  const dir = draftDir(draft.id)
  await mkdir(dir, { recursive: true })

  const main = (await saveImages(dir, 'main', collected.mainImages.slice(0, 15))).filter((path): path is string => Boolean(path))
  if (!main.length) throw new Error('1688 主图一张都没下载下来，请重试')
  const skuImageUrls = collected.skuProps.flatMap((prop) => prop.values.map((value) => value.image || ''))
  const skuImages = await saveImages(dir, 'sku', skuImageUrls.map((url) => url || 'about:blank'))
  const detailImages = (await saveImages(dir, 'detail', collected.detailImages.slice(0, 30))).filter((path): path is string => Boolean(path))

  let cursor = 0
  draft.skuProps = collected.skuProps.map((prop) => ({
    id: prop.id,
    name: prop.name,
    nameVi: '',
    values: prop.values.map((value) => {
      const image = skuImageUrls[cursor] ? skuImages[cursor] || undefined : undefined
      cursor += 1
      return { id: value.id, name: value.name, nameVi: '', image }
    }),
  }))
  const base = draft.code || draft.source.offerId
  draft.skus = collected.skus.slice(0, 100).map((sku, index): ListingSku => ({
    id: sku.id,
    valueIds: sku.valueIds,
    costCny: sku.costCny,
    price: listingPrice(sku.costCny, draft.options.pricing),
    stock: draft.options.defaultStock,
    sellerSku: listingSkuCode(base, index),
    enabled: true,
  }))
  draft.source = { ...draft.source, title: collected.title, shopName: collected.shopName, moq: collected.moq, props: collected.props, priceText: collected.priceText }
  draft.sourceImages = main
  draft.images = main.slice(0, LISTING_MAX_IMAGES).map((path) => ({ path, original: path, origin: '1688' as const }))
  draft.detailImages = detailImages
  draft.logistics = collected.logistics
  if (!draft.title) draft.title = collected.title

  const product = await deps.upsertProduct({ id: draft.productId, name: collected.title.slice(0, 60) || `1688-${draft.source.offerId}`, images: main.slice(0, 5), remark: `1688：${draft.source.url}`, code: draft.code })
  draft.productId = product.id
}

async function runCopy(draft: ListingDraft) {
  const [credentials, brand] = await Promise.all([deps.credentials(), deps.brand().catch(() => ({}))])
  const images = (await Promise.all(draft.images.slice(0, 2).map((image) => imageInput(image.original)))).filter((image): image is NonNullable<typeof image> => Boolean(image))
  const enabled = draft.skus.filter((sku) => sku.enabled && sku.price > 0)
  const price = enabled.length ? Math.min(...enabled.map((sku) => sku.price)) : undefined
  const write = async (avoid?: string[]) => {
    const result = await deps.chat({
      credentials,
      system: `You write e-commerce listings for TikTok Shop ${shopMarket(draft.market).country}. Reply with JSON only.`,
      prompt: buildListingCopyPrompt({ sourceTitle: draft.source.title, props: draft.source.props, skuProps: draft.skuProps, price, brand, avoid, market: draft.market }),
      images,
      timeoutMs: 120_000,
    })
    return parseListingCopy(text((result as { content?: unknown })?.content))
  }
  // 命中违禁词就带着这些词重写一次；还有就留着标出来给人看
  let copy = await write()
  const hits = listingBannedWords({ market: draft.market, title: copy.titles.join('\n'), description: copy.description })
  if (hits.length) copy = (await write(hits).catch(() => null)) || copy
  draft.titleOptions = copy.titles
  draft.title = copy.titles[0]
  draft.titleZh = Object.fromEntries(copy.titles.map((title, index) => [title, copy.titlesZh[index] || '']).filter(([, zh]) => zh))
  draft.description = copy.description
  draft.skuProps = draft.skuProps.map((prop) => ({
    ...prop,
    nameVi: copy.options[prop.name] || prop.nameVi || prop.name,
    values: prop.values.map((value) => ({ ...value, nameVi: copy.values[value.name] || value.nameVi || value.name })),
  }))
  if (brand && 'name' in brand && brand.name && !draft.brand) draft.brand = brand.name
  draft.flags = listingBannedWords(draft)
}

async function runImages(draft: ListingDraft) {
  const templateId = draft.options.watermarkTemplateId
  if (!templateId) {
    draft.images = draft.images.map((image) => ({ ...image, path: image.original }))
    return
  }
  const outputDir = join(draftDir(draft.id), 'watermarked')
  // 品牌模板出的图已经带品牌字，不再盖水印
  const sources = draft.images.filter((image) => image.origin !== 'template').map((image) => image.original)
  if (!sources.length) return
  const result = await deps.watermark({ templateId, sourcePaths: sources, outputDir })
  if (!result.success.length) throw new Error(`加品牌水印失败：${result.failed[0]?.reason || '没有出图'}`)
  // processBatch 按顺序输出、跳过失败的：按文件名对回原图
  const stem = (path: string) => (path.split(/[\\/]/).pop() || '').replace(/\.[^.]+$/, '')
  draft.images = draft.images.map((image) => {
    if (image.origin === 'template') return image
    const done = result.success.find((path) => stem(path).startsWith(`${stem(image.original)}-watermarked`))
    return { ...image, path: done || image.original }
  })
}

/* ------------------------------------------------------------------ 调度 */

async function patchDraft(id: string, fn: (draft: ListingDraft) => void) {
  await store.mutate((db) => {
    const draft = db.drafts.find((entry) => entry.id === id)
    if (!draft) return
    fn(draft)
    draft.updatedAt = deps.now()
  })
}

async function runStage(draft: ListingDraft, stage: ListingStage) {
  await patchDraft(draft.id, (entry) => {
    entry.stages[stage] = { status: 'running', updatedAt: deps.now() }
  })
  const work = structuredClone(draft)
  let state: ListingDraft['stages'][ListingStage]
  try {
    if (stage === 'collect') await runCollect(work)
    if (stage === 'copy') await runCopy(work)
    if (stage === 'images') await runImages(work)
    state = { status: 'done', updatedAt: deps.now() }
  } catch (error) {
    state = { status: 'failed', error: messageOf(error, '这一步失败了'), updatedAt: deps.now() }
  }
  await patchDraft(draft.id, (entry) => {
    const { stages: _stages, publishes: _publishes, id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...fields } = work
    Object.assign(entry, fields)
    entry.stages[stage] = state
  })
}

let looping: Promise<void> | null = null

async function pickWork() {
  const db = await store.read()
  for (const draft of [...db.drafts].sort((a, b) => a.createdAt - b.createdAt)) {
    const stage = nextListingStage(draft)
    if (stage && draft.stages[stage].status === 'pending' && mayStartJob({ createdAt: draft.createdAt, key: `listing:${draft.id}` })) return { draft: structuredClone(draft), stage }
  }
  return null
}

function kick() {
  looping ??= (async () => {
    try {
      for (let next = await pickWork(); next; next = await pickWork()) await withJobMember(`listing:${next.draft.id}`, () => runStage(next!.draft, next!.stage))
    } catch (error) {
      console.error('[listing-drafts] loop failed', error)
    } finally {
      looping = null
    }
  })()
  return looping
}

/* ------------------------------------------------------------------ 发布队列 */

let publishing: Promise<void> | null = null
let lastPublishAt = 0

/** 换人登录后只发这个人自己点的；店主的留着，回来接着发 */
const mayPublish = (entry: ListingPublish) => mayStartJob({ createdAt: entry.at }, ['editShopProducts'])

async function pickPublish() {
  const db = await store.read()
  for (const draft of [...db.drafts].sort((a, b) => a.updatedAt - b.updatedAt)) {
    const entry = draft.publishes.find((item) => item.status === 'queued' && mayPublish(item))
    if (entry) return { draft: structuredClone(draft), shopKey: entry.shopKey, gap: db.publishGapMinutes || [3, 8] }
  }
  return null
}

async function setPublish(draftId: string, shopKey: string, patch: Partial<ListingPublish>) {
  await patchDraft(draftId, (draft) => {
    const entry = draft.publishes.find((item) => item.shopKey === shopKey)
    if (entry) Object.assign(entry, patch, { at: deps.now() })
  })
}

async function runPublish(draft: ListingDraft, shopKey: string) {
  const shop = (await deps.shops()).find((item) => item.shopKey === shopKey)
  if (!shop) return await setPublish(draft.id, shopKey, { status: 'failed', error: '店铺已经删掉了' })
  if (shop.region !== shopMarketOf(draft.market)) return await setPublish(draft.id, shopKey, { status: 'failed', error: `这个商品是给${shopMarket(draft.market).name}店铺做的，不能发到这家店` })
  if (!listingReady(draft)) return await setPublish(draft.id, shopKey, { status: 'failed', error: '还有必填项没填好，先到「上新」第 2 步「编辑资料」里补齐' })
  await setPublish(draft.id, shopKey, { status: 'running', step: 'images', error: undefined })
  try {
    const entry = draft.publishes.find((item) => item.shopKey === shopKey)
    const productId = entry?.tiktokProductId
    const mode: ListingPublishMode = entry?.mode === 'live' ? 'live' : 'draft'
    const result = await deps.publish({ draft, shop, productId, mode, onStep: async (step) => setPublish(draft.id, shopKey, { step }), onSaved: async (tiktokProductId) => setPublish(draft.id, shopKey, { tiktokProductId }) })
    await setPublish(draft.id, shopKey, { step: mode === 'live' ? 'submit' : 'saved', tiktokProductId: result.tiktokProductId })
    if (draft.productId) await deps.linkTiktokProduct(draft.productId, result.tiktokProductId).catch(() => undefined)
    await setPublish(draft.id, shopKey, { status: 'done', step: 'linked' })
  } catch (error) {
    await setPublish(draft.id, shopKey, { status: 'failed', error: messageOf(error, '发布失败') })
  }
  lastPublishAt = deps.now()
}

function kickPublish() {
  publishing ??= (async () => {
    try {
      for (let next = await pickPublish(); next; next = await pickPublish()) {
        // 两次发布之间随机隔几分钟，别让商家后台觉得是机器在刷
        const [min, max] = next.gap
        const gapMs = (min + (max - min) * deps.random()) * 60_000
        const wait = lastPublishAt ? lastPublishAt + gapMs - deps.now() : 0
        if (wait > 0) {
          await deps.sleep(wait)
          // 等的这几分钟可能换人登录了：重新挑
          if (!next.draft.publishes.some((item) => item.shopKey === next!.shopKey && mayPublish(item))) continue
        }
        await runPublish(next.draft, next.shopKey)
      }
    } catch (error) {
      console.error('[listing-drafts] publish loop failed', error)
    } finally {
      publishing = null
    }
  })()
  return publishing
}

/* ------------------------------------------------------------------ 对外 */

export type ListingDraftPatch = Partial<{
  singleSku: boolean
  descriptionImages: string[]
  title: string
  description: string
  code: string
  brand: string
  images: ListingImage[]
  skus: ListingSku[]
  skuProps: ListingDraft['skuProps']
  logistics: ListingLogistics
  category: ListingDraft['category'] | null
  attributes: ListingAttribute[]
}>

const withStatus = (draft: ListingDraft) => ({ ...draft, status: listingStatus(draft), checks: listingChecklist(draft) })

export const listingDraftsService = {
  async list() {
    const db = await store.read()
    return [...db.drafts].sort((a, b) => b.createdAt - a.createdAt).map(withStatus)
  },

  async get(id: string) {
    const draft = (await store.read()).drafts.find((entry) => entry.id === id)
    return draft ? withStatus(draft) : null
  },

  /** 上次用的优化方案 */
  async settings() {
    const db = await store.read()
    const options = normalizeListingOptions(db.options)
    const pricings = Object.fromEntries(SHOP_MARKET_CODES.map((market) => [market, pricingFor(db, market)])) as Record<ShopMarket, ListingPricing>
    return { options: { ...options, pricing: pricings[options.market] }, pricings, publishGapMinutes: db.publishGapMinutes || ([3, 8] as [number, number]) }
  },

  /** keepDefaults：只看部分店铺的成员用，不改全部店共用的默认设置 */
  async create(input: { links: string; options?: Partial<ListingOptions>; keepDefaults?: boolean }) {
    const parsed = parse1688Links(input?.links)
    if (!parsed.ok.length) throw new Error(parsed.bad.length ? `这些不是 1688 商品链接：${parsed.bad.slice(0, 3).join('、')}` : '先粘贴 1688 商品链接')
    if (parsed.ok.length > LISTING_MAX_LINKS) throw new Error(`一次最多 ${LISTING_MAX_LINKS} 个商品`)
    // 短链接先解析成商品 id，再去重
    const ok: Array<{ url: string; offerId: string }> = []
    const unresolved: string[] = []
    for (const link of parsed.ok) {
      const offerId = link.short ? await deps.resolveShortLink(link.url).catch(() => '') : link.offerId
      if (!offerId) {
        unresolved.push(link.url)
        continue
      }
      if (ok.some((item) => item.offerId === offerId)) continue
      ok.push({ url: link.short ? `https://detail.1688.com/offer/${offerId}.html` : link.url, offerId })
    }
    if (!ok.length) throw new Error(`短链接解析不出商品，换成电脑上的商品链接试试：${unresolved.slice(0, 3).join('、')}`)
    // 没带定价的，用这个国家存过的
    const market = shopMarketOf(input?.options?.market)
    const options = normalizeListingOptions({ ...input?.options, market, pricing: input?.options?.pricing || pricingFor(await store.read(), market) })
    const at = deps.now()
    const drafts: ListingDraft[] = ok.map((link, index) => ({
      id: randomUUID(),
      market: options.market,
      source: { kind: '1688', url: link.url, offerId: link.offerId, title: '', props: [] },
      options,
      stages: freshListingStages(options, at),
      title: '',
      titleOptions: [],
      description: '',
      flags: [],
      images: [],
      sourceImages: [],
      detailImages: [],
      skuProps: [],
      skus: [],
      logistics: { weightKg: 0, lengthCm: 0, widthCm: 0, heightCm: 0 },
      attributes: [],
      publishes: [],
      createdAt: at + index,
      updatedAt: at + index,
    }))
    await store.mutate((db) => {
      db.drafts.unshift(...drafts)
      if (input.keepDefaults) return
      keepPricing(db, options)
      db.options = options
    })
    for (const draft of drafts) rememberJobMember(`listing:${draft.id}`)
    void kick()
    return { drafts: drafts.map(withStatus), skipped: [...parsed.bad, ...unresolved] }
  },

  /**
   * 一键上新：用做好的标题、详情、商品图、详情长图直接建一个草稿（不采集 1688）。
   * 图先复制进草稿自己的目录；认出好几种颜色就每种一个 SKU，否则一个。类目、属性由调用方再补。
   */
  async createFromLaunch(input: {
    jobId: string
    itemId: string
    market: string
    title: string
    /** 标题详情跳过时 title 是空的，列表里用这个名字 */
    sourceTitle?: string
    titleOptions: string[]
    description: string
    images: string[]
    descriptionImages: string[]
    productId?: string
    code?: string
    price: number
    /** 成本（人民币）：没给售价就按定价公式算 */
    costCny?: number
    stock: number
    sellerSku: string
    logistics: ListingLogistics
    /** 有好几种颜色 / 款式：每种一个规格 */
    variants?: Array<{ id: string; name: string; nameVi: string; image?: string }>
  }) {
    // 同一个上新任务只建一份：上次建好还没记下来软件就关了，再来时拿回那一份
    const made = (await store.read()).drafts.find(({ source }) => source.launch?.jobId === input.jobId && source.launch.itemId === input.itemId && source.launch.market === input.market)
    if (made) return withStatus(made)
    const at = deps.now()
    const id = randomUUID()
    const dir = join(draftDir(id), 'launch')
    await mkdir(dir, { recursive: true })
    const copyIn = async (paths: string[], limit: number) => {
      const out: string[] = []
      for (const path of paths.filter((entry) => entry && existsSync(entry)).slice(0, limit)) {
        const target = join(dir, `${randomUUID()}${extname(path) || '.jpg'}`)
        await copyFile(path, target)
        out.push(target)
      }
      return out
    }
    const images = await copyIn(input.images, LISTING_MAX_IMAGES)
    const description = await copyIn(input.descriptionImages, LISTING_MAX_DESCRIPTION_IMAGES)
    if (!images.length) throw new Error('没有能上架的商品图')
    const market = shopMarketOf(input.market)
    const saved = await store.read()
    const options = normalizeListingOptions({ ...saved.options, market, pricing: pricingFor(saved, market) })
    const costCny = Math.max(0, Number(input.costCny) || 0)
    const price = roundPrice(input.price, market) || listingPrice(costCny, options.pricing)
    const sku = { costCny, price, stock: Math.max(0, Math.round(input.stock)), enabled: true }
    const code = text(input.sellerSku).slice(0, 46)
    const variants = (input.variants || []).length > 1 ? input.variants! : []
    // 主图里就有的那张不再拷一份
    const kept = new Map(input.images.filter((path) => path && existsSync(path)).slice(0, LISTING_MAX_IMAGES).map((path, index) => [path, images[index]]))
    for (const { image } of variants) if (image && !kept.has(image)) kept.set(image, (await copyIn([image], 1))[0])
    const values = variants.map((variant) => ({ id: variant.id, name: variant.name || variant.nameVi, nameVi: variant.nameVi || variant.name, ...(variant.image && kept.get(variant.image) ? { image: kept.get(variant.image) } : {}) }))
    const draft: ListingDraft = {
      id,
      market,
      source: { kind: 'launch', launch: { jobId: input.jobId, itemId: input.itemId, market: input.market }, url: '', offerId: '', title: input.title || text(input.sourceTitle), props: [] },
      options,
      stages: { collect: { status: 'done', updatedAt: at }, copy: { status: 'done', updatedAt: at }, images: { status: 'done', updatedAt: at } },
      ...(input.productId ? { productId: input.productId } : {}),
      ...(input.code ? { code: input.code } : {}),
      title: text(input.title).replace(/\s+/g, ' ').slice(0, 255),
      titleOptions: input.titleOptions.map(text).filter(Boolean).slice(0, 5),
      description: String(input.description || '').slice(0, 5000),
      flags: [],
      images: images.map((path) => ({ path, original: path, origin: 'upload' as const })),
      sourceImages: images,
      detailImages: description,
      descriptionImages: description,
      ...(values.length
        ? {
            skuProps: [{ id: 'variant', name: '款式', nameVi: shopMarket(market).variant, values }],
            skus: values.map((value, index) => ({ ...sku, id: randomUUID(), valueIds: [value.id], sellerSku: `${code}-${String(index + 1).padStart(2, '0')}` })),
            // 自己做的图才能当规格图发出去
            brandImages: [...new Set([...images, ...values.flatMap((value) => value.image || [])])],
          }
        : { skuProps: [], skus: [{ ...sku, id: randomUUID(), valueIds: [], sellerSku: text(input.sellerSku).slice(0, 50) }], singleSku: true }),
      logistics: input.logistics,
      attributes: [],
      publishes: [],
      createdAt: at,
      updatedAt: at,
    }
    draft.flags = listingBannedWords(draft)
    await store.mutate((db) => {
      db.drafts.unshift(draft)
    })
    return withStatus(draft)
  },

  /** 自己上传图片：复制进草稿自己的目录，再放进主图或详情图；放不下的留在备选图里 */
  async addImages(input: { id: string; paths: string[]; target?: 'main' | 'description' }) {
    const current = (await store.read()).drafts.find((entry) => entry.id === input?.id)
    if (!current) throw new Error('这个商品已经不在了，刷新后再试')
    const room = MAX_UPLOAD_IMAGES - (current.uploadImages?.length || 0)
    if (room <= 0) throw new Error(`一个商品最多上传 ${MAX_UPLOAD_IMAGES} 张图`)
    const sharp = (await import('sharp')).default
    const dir = join(draftDir(input.id), 'uploads')
    await mkdir(dir, { recursive: true })
    const added: string[] = []
    const failed: string[] = []
    for (const path of (Array.isArray(input.paths) ? input.paths : []).map(text).filter(Boolean)) {
      const name = path.split(/[\\/]/).pop() || path
      try {
        if (added.length >= room) throw new Error('太多了')
        const ext = extname(path).toLowerCase()
        if (!IMAGE_MIME[ext]) throw new Error('不是图片')
        const target = join(dir, `${randomUUID()}${ext}`)
        const data = await readFile(path)
        // 打不开的图现在就说，别等到发布时才失败
        await sharp(data).stats()
        await writeFile(target, data)
        added.push(target)
      } catch {
        failed.push(name)
      }
    }
    if (!added.length) throw new Error(failed.length ? `图片打不开：${failed.slice(0, 3).join('、')}。请换成 JPG、PNG 或 WEBP 图片` : '没有选图片')
    await patchDraft(input.id, (draft) => {
      draft.uploadImages = [...(draft.uploadImages || []), ...added]
      if (input.target === 'description') draft.descriptionImages = [...(draft.descriptionImages || []), ...added].slice(0, LISTING_MAX_DESCRIPTION_IMAGES)
      else draft.images = [...draft.images, ...added.map((path) => ({ path, original: path, origin: 'upload' as const }))].slice(0, LISTING_MAX_IMAGES)
    })
    return { draft: await listingDraftsService.get(input.id), added: added.length, failed }
  },

  async update(input: { id: string; patch: ListingDraftPatch }) {
    const patch = input?.patch || {}
    let found = false
    await patchDraft(input.id, (draft) => {
      found = true
      if (patch.title !== undefined) draft.title = text(patch.title).replace(/\s+/g, ' ').slice(0, 255)
      if (patch.description !== undefined) draft.description = String(patch.description).slice(0, 5000)
      if (patch.code !== undefined) draft.code = text(patch.code).slice(0, 40) || undefined
      if (patch.brand !== undefined) draft.brand = text(patch.brand).slice(0, 80) || undefined
      if (Array.isArray(patch.images)) {
        const known = new Set([...draft.sourceImages, ...(draft.uploadImages || []), ...(draft.brandImages || []), ...draft.images.map((image) => image.original), ...draft.images.map((image) => image.path), ...draft.skuProps.flatMap((prop) => prop.values.map((value) => value.image || ''))])
        draft.images = patch.images.filter((image) => image && known.has(image.original) && (known.has(image.path) || image.path === image.original)).slice(0, LISTING_MAX_IMAGES)
      }
      if (typeof patch.singleSku === 'boolean') draft.singleSku = patch.singleSku
      if (Array.isArray(patch.descriptionImages)) {
        // 只认这个草稿自己的图
        const own = new Set([...draft.images.map((image) => image.path), ...draft.images.map((image) => image.original), ...draft.sourceImages, ...draft.detailImages, ...(draft.brandImages || []), ...(draft.uploadImages || [])])
        draft.descriptionImages = Array.from(new Set(patch.descriptionImages.filter((path) => typeof path === 'string' && own.has(path)))).slice(0, LISTING_MAX_DESCRIPTION_IMAGES)
      }
      if (Array.isArray(patch.skus)) {
        const byId = new Map(draft.skus.map((sku) => [sku.id, sku]))
        draft.skus = patch.skus
          .filter((sku) => byId.has(sku.id))
          .map((sku) => ({
            ...byId.get(sku.id)!,
            price: roundPrice(sku.price, draft.market),
            stock: Math.max(0, Math.round(Number(sku.stock) || 0)),
            sellerSku: text(sku.sellerSku).slice(0, 50) || byId.get(sku.id)!.sellerSku,
            enabled: sku.enabled !== false,
          }))
      }
      if (Array.isArray(patch.skuProps)) {
        draft.skuProps = draft.skuProps.map((prop) => {
          const next = patch.skuProps!.find((entry) => entry.id === prop.id)
          if (!next) return prop
          return { ...prop, nameVi: text(next.nameVi).slice(0, 40) || prop.nameVi, values: prop.values.map((value) => ({ ...value, nameVi: text(next.values.find((entry) => entry.id === value.id)?.nameVi).slice(0, 60) || value.nameVi })) }
        })
      }
      if (patch.logistics) {
        const value = (key: keyof ListingLogistics) => Math.max(0, Number(patch.logistics![key]) || 0)
        draft.logistics = { weightKg: value('weightKg'), lengthCm: value('lengthCm'), widthCm: value('widthCm'), heightCm: value('heightCm') }
      }
      if (patch.category !== undefined) draft.category = patch.category && text(patch.category.id) ? { id: text(patch.category.id), path: (patch.category.path || []).map(text).filter(Boolean) } : undefined
      if (Array.isArray(patch.attributes)) draft.attributes = patch.attributes.map((attr) => ({ id: text(attr.id), name: text(attr.name), ...(text(attr.label) ? { label: text(attr.label) } : {}), required: Boolean(attr.required), value: text(attr.value).slice(0, 200), ...(Array.isArray(attr.options) && attr.options.length ? { options: attr.options.slice(0, 400).map((opt) => ({ id: text(opt?.id), name: text(opt?.name), ...(text(opt?.label) ? { label: text(opt?.label) } : {}) })).filter((opt) => opt.id && opt.name) } : {}) })).filter((attr) => attr.id)
      draft.flags = listingBannedWords(draft)
    })
    if (!found) throw new Error('草稿不存在')
    return await this.get(input.id)
  },

  /** 放进品牌模板出的整套图：主图和详情图换成它；原来的 1688 图还在下面，可以换回来 */
  async applyBrandImages(input: { id: string; main: string[]; description: string[]; spare: string[]; /** 规格值 id → 这个颜色的图 */ skuImages?: Record<string, string> }) {
    const draft = (await store.read()).drafts.find((entry) => entry.id === input.id)
    if (!draft) throw new Error('上架草稿已经删掉了')
    if (LISTING_STAGES.some((stage) => ['pending', 'running'].includes(draft.stages[stage].status))) throw new Error('这个草稿还在采集或优化，等它做完再放图')
    const dir = join(draftDir(draft.id), 'brand')
    await mkdir(dir, { recursive: true })
    const copyIn = (paths: string[]) => Promise.all(paths.map(async (path) => {
      const target = join(dir, `${randomUUID()}${extname(path)}`)
      await copyFile(path, target)
      return target
    }))
    const [main, description, spare] = await Promise.all([copyIn(input.main.slice(0, LISTING_MAX_IMAGES)), copyIn(input.description.slice(0, LISTING_MAX_DESCRIPTION_IMAGES)), copyIn(input.spare)])
    // 主图里已经有的那张不再拷一份
    const values = draft.skuProps.flatMap((prop) => prop.values).filter((value) => input.skuImages?.[value.id])
    const copied = new Map(input.main.slice(0, LISTING_MAX_IMAGES).map((path, index) => [path, main[index]]))
    for (const path of new Set(values.map((value) => input.skuImages![value.id]))) if (!copied.has(path)) copied.set(path, (await copyIn([path]))[0])
    const skuImages = new Map(values.map((value) => [value.id, copied.get(input.skuImages![value.id])!]))
    await patchDraft(draft.id, (entry) => {
      entry.skuProps = entry.skuProps.map((prop) => ({ ...prop, values: prop.values.map((value) => (skuImages.has(value.id) ? { ...value, image: skuImages.get(value.id) } : value)) }))
      entry.brandImages = [...new Set([...main, ...spare, ...description, ...skuImages.values()])]
      entry.images = main.map((path) => ({ path, original: path, origin: 'template' as const }))
      entry.descriptionImages = description
    })
    return await this.get(draft.id)
  },

  /** 按新的定价公式重算所有 SKU 售价 */
  async reprice(input: { id: string; pricing: Partial<ListingOptions['pricing']>; keepDefaults?: boolean }) {
    await patchDraft(input.id, (draft) => {
      draft.options = normalizeListingOptions({ ...draft.options, pricing: { ...draft.options.pricing, ...input.pricing } })
      draft.skus = draft.skus.map((sku) => ({ ...sku, price: listingPrice(sku.costCny, draft.options.pricing) }))
    })
    if (!input.keepDefaults) await store.mutate((db) => {
      const market = shopMarketOf(db.drafts.find((draft) => draft.id === input.id)?.market)
      const pricing = normalizeListingPricing({ ...pricingFor(db, market), ...input.pricing }, market)
      keepPricing(db, normalizeListingOptions({ ...db.options, market, pricing }))
      if (shopMarketOf(db.options?.market) === market) db.options = normalizeListingOptions({ ...db.options, market, pricing })
    })
    return await this.get(input.id)
  },

  /** 重做某一段（采集 / 文案 / 水印）；可顺便换水印模板 */
  async retry(input: { id: string; stage: ListingStage; watermarkTemplateId?: string }) {
    if (!LISTING_STAGES.includes(input.stage)) throw new Error('不认识的步骤')
    await patchDraft(input.id, (draft) => {
      if (input.watermarkTemplateId !== undefined) draft.options = { ...draft.options, watermarkTemplateId: text(input.watermarkTemplateId) }
      const from = LISTING_STAGES.indexOf(input.stage)
      for (const stage of LISTING_STAGES.slice(from)) {
        if (stage !== input.stage && draft.stages[stage].status === 'skipped') continue
        if (stage !== input.stage && input.stage !== 'collect') continue
        draft.stages[stage] = { status: 'pending', updatedAt: deps.now() }
      }
    })
    rememberJobMember(`listing:${input.id}`)
    void kick()
    return await this.get(input.id)
  },

  async remove(id: string) {
    await store.mutate((db) => {
      if (db.drafts.some((draft) => draft.id === id)) db.deleted = { ...db.deleted, [id]: deps.now() }
      db.drafts = db.drafts.filter((draft) => draft.id !== id)
    })
    return { ok: true }
  },

  async shops() {
    return await deps.shops()
  },

  async searchCategories(input: { shopKey: string; keyword: string; lang?: string }) {
    const shop = (await deps.shops()).find((item) => item.shopKey === input?.shopKey)
    if (!shop) throw new Error('店铺不存在')
    const keyword = text(input?.keyword).slice(0, 60)
    if (!keyword) return []
    return await (await import('./publisher')).searchSellerCategories(shop, keyword, listingLangOf(input?.lang))
  },

  /** 标题翻成中文给人看；结果记在草稿上，下次不再翻 */
  async translateTitle(input: { id: string; title: string }) {
    const title = String(input?.title || '').trim().slice(0, 255)
    if (!title) return ''
    const draft = (await store.read()).drafts.find((item) => item.id === input.id)
    if (!draft) throw new Error('草稿不存在')
    const known = draft.titleZh?.[title]
    if (known) return known
    const result = await deps.chat({ credentials: await deps.credentials(), system: 'You translate e-commerce product titles. Reply with the translation only.', prompt: buildTitleTranslatePrompt(title, draft.market), timeoutMs: 60_000 })
    const zh = text((result as { content?: unknown })?.content).replace(/^["'“”「」]+|["'“”「」]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 300)
    if (!zh) throw new Error('翻译没出来，稍后再试')
    await patchDraft(draft.id, (next) => {
      next.titleZh = { ...pruneTitleZh(next.titleZh, [...next.titleOptions, next.title, title]), [title]: zh }
    })
    return zh
  },

  async recommendCategories(input: { shopKey: string; draftId: string; lang?: string }) {
    const shop = (await deps.shops()).find((item) => item.shopKey === input?.shopKey)
    if (!shop) throw new Error('店铺不存在')
    const draft = (await store.read()).drafts.find((item) => item.id === input?.draftId)
    // 标题不带空格的语言多给一份中文原标题，类目认得更准
    const title = [draft?.title, shop.region === 'VN' ? '' : draft?.source.title].filter(Boolean).join(' ')
    return await (await import('./publisher')).recommendSellerCategories(shop, title, listingLangOf(input?.lang))
  },

  async categoryChildren(input: { shopKey: string; parentId?: string; lang?: string }) {
    const shop = (await deps.shops()).find((item) => item.shopKey === input?.shopKey)
    if (!shop) throw new Error('店铺不存在')
    return await (await import('./publisher')).sellerCategoryChildren(shop, text(input?.parentId), listingLangOf(input?.lang))
  },

  async categoryAttributes(input: { shopKey: string; categoryId: string; lang?: string }) {
    const shop = (await deps.shops()).find((item) => item.shopKey === input?.shopKey)
    if (!shop) throw new Error('店铺不存在')
    return await (await import('./publisher')).sellerCategoryAttributes(shop, text(input?.categoryId), listingLangOf(input?.lang))
  },

  async publish(input: { ids: string[]; shopKeys: string[]; gapMinutes?: [number, number]; mode?: ListingPublishMode }) {
    const mode: ListingPublishMode = input?.mode === 'live' ? 'live' : 'draft'
    const shops = await deps.shops()
    const targets = shops.filter((shop) => (input?.shopKeys || []).includes(shop.shopKey))
    if (!targets.length) throw new Error('先选一个店铺')
    const closed = targets.find((shop) => !isShopMarket(shop.region))
    if (closed) throw new Error(`「${closed.name}」所在的国家还不能自动上架，现在支持${SHOP_MARKET_CODES.map((code) => shopMarket(code).name).join('、')}`)
    const db = await store.read()
    const drafts = db.drafts.filter((draft) => (input?.ids || []).includes(draft.id))
    const notReady = drafts.filter((draft) => !listingReady(draft))
    if (!drafts.length) throw new Error('先选要发布的商品')
    // 文案和价格是按国家做的，不能发到别的国家
    const lost = drafts.find((draft) => !targets.some((shop) => shop.region === shopMarketOf(draft.market)))
    if (lost) throw new Error(`「${lost.title.slice(0, 30)}」是给${shopMarket(lost.market).name}店铺做的，没有选${shopMarket(lost.market).name}的店铺`)
    if (notReady.length) throw new Error(`还有 ${notReady.length} 个商品没检查通过，先补齐必填项`)
    const gap = Array.isArray(input?.gapMinutes) ? ([Math.max(0, Number(input.gapMinutes[0]) || 0), Math.max(0, Number(input.gapMinutes[1]) || 0)].sort((a, b) => a - b) as [number, number]) : undefined
    await store.mutate((next) => {
      if (gap) next.publishGapMinutes = gap
      for (const draft of next.drafts) {
        if (!drafts.some((entry) => entry.id === draft.id)) continue
        for (const shop of targets.filter((entry) => entry.region === shopMarketOf(draft.market))) {
          const existing = draft.publishes.find((entry) => entry.shopKey === shop.shopKey)
          if (existing && (existing.status === 'running' || existing.status === 'queued')) continue
          // 已经发过：草稿可以再「直接上架」（改同一个草稿再提交）；已经提交审核的不再重复发
          if (existing?.status === 'done' && (existing.mode === 'live' || mode === 'draft')) continue
          draft.publishes = draft.publishes.filter((entry) => entry.shopKey !== shop.shopKey)
          draft.publishes.push({ shopKey: shop.shopKey, shopName: shop.name, status: 'queued', mode, ...(existing?.tiktokProductId ? { tiktokProductId: existing.tiktokProductId } : {}), at: deps.now() })
        }
      }
    })
    void kickPublish()
    return await this.list()
  },

  /** 取消还在排队的发布 */
  async cancelPublish(input: { id: string; shopKey: string }) {
    await patchDraft(input.id, (draft) => {
      draft.publishes = draft.publishes.filter((entry) => !(entry.shopKey === input.shopKey && entry.status === 'queued'))
    })
    return await this.get(input.id)
  },

  /* 云同步（cloud-sync/storeBridge.ts） */
  async syncExport() {
    const db = await store.read()
    return structuredClone({ drafts: db.drafts, deleted: db.deleted || {} })
  },
  /** 只从这台电脑拿掉，不算删除 */
  async syncForget(id: string) {
    await store.mutate((db) => {
      db.drafts = db.drafts.filter((draft) => draft.id !== id || !listingSettled(draft))
    })
  },
  /** 别的电脑的草稿写进来，时间照旧；本机这份正在做或正在发时不动，返回 false */
  async syncApply(draft: ListingDraft) {
    return await store.mutate((db) => {
      const index = db.drafts.findIndex((entry) => entry.id === draft.id)
      if (index >= 0 && !listingSettled(db.drafts[index])) return false
      if (index >= 0) db.drafts[index] = draft
      else db.drafts = [...db.drafts, draft].sort((a, b) => b.createdAt - a.createdAt)
      if (db.deleted) delete db.deleted[draft.id]
      return true
    })
  },
  /** 同步来的发布记录：这台电脑后来加了那个店，就换成本机的店铺编号，再发时改的还是原来那个商品 */
  async syncShops(toLocal: (cloud: string) => string | undefined) {
    const waiting = (draft: ListingDraft) => draft.publishes.some((entry) => entry.shopKey.startsWith('@') && toLocal(entry.shopKey))
    if (!(await store.read()).drafts.some(waiting)) return
    await store.mutate((db) => {
      for (const draft of db.drafts.filter(waiting)) for (const entry of draft.publishes) entry.shopKey = toLocal(entry.shopKey) || entry.shopKey
    })
  },

  /** 启动时：做到一半的重新排队 */
  async resume() {
    await store.mutate((db) => {
      for (const draft of db.drafts) {
        for (const stage of LISTING_STAGES) if (draft.stages[stage].status === 'running') draft.stages[stage] = { status: 'pending', updatedAt: deps.now() }
        // 发到一半断了：商家后台里可能已经建了，不自动重发，标失败让人去看
        for (const entry of draft.publishes) if (entry.status === 'running') Object.assign(entry, { status: 'failed', error: '软件关闭时正在发布，请到商家后台确认后再重发' })
      }
    })
    void kick()
    void kickPublish()
    onAutomationBack(() => { void kick(); void kickPublish() })
  },

  /** 测试用 */
  async idle() {
    while (looping || publishing) await (looping || publishing)
  },
  resetCache() {
    store.resetCache()
  },
}
