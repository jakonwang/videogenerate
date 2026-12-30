/**
 * 一键上新 · 品牌模板（主进程）：
 * AI 看图（挑参考图、写款名和越南语短文案、翻译参数）→ 按模板出首图 / 佩戴 / 手持 / 细节 → 和参考图比对 → 程序排版成整套图 → 人检查后放进上架草稿或导出。
 * 两个商品同时做；改字、换参数只重新排版，不再出图。
 */
import { isMaybePaid } from '../clone/paidTask'
import { createHash, randomUUID } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join } from 'node:path'
import { cleanSizeMm, realSizeMm } from '../../../shared/productSize'
import sharp from 'sharp'
import { getAppPaths } from '../../lib/paths'
import { rememberJobMember, withJobMember } from '../../lib/teamMember'
import { createJsonStore } from '../content-hub/stores'
import {
  BRAND_AUTO_RETRY,
  BRAND_LIVE_MAX_MAIN,
  BRAND_MAX_COVERS,
  BRAND_MAX_ITEMS,
  BRAND_MAX_REFS,
  BRAND_SHOTS,
  BUILTIN_BRAND_TEMPLATES,
  brandShotKey,
  buildBrandAnalyzePrompt,
  buildBrandCheckPrompt,
  buildBrandFlatPickPrompt,
  buildBrandImagePrompt,
  buildBrandScenePrompt,
  buildPolicyPrompt,
  emptyBrandKit,
  freshShot,
  brandItemView,
  isHeldShot,
  isLifeTemplate,
  isWornTemplate,
  pickLifeLook,
  usableOutputs,
  mergeLiveDescription,
  mergeLiveImages,
  normalizeBrandCopy,
  parseBrandAnalysis,
  parseBrandCheck,
  parseBrandFlatPick,
  parsePolicy,
  type BrandBox,
  type BrandCopy,
  type BrandCreateInput,
  type BrandItem,
  type BrandKit,
  type BrandKitInput,
  type BrandLiveRef,
  type BrandLiveSwap,
  type BrandSwapRecord,
  type BrandSellerImage,
  type BrandOutput,
  type BrandShot,
  type BrandShotState,
  type BrandTemplate,
} from '../../../shared/brandTemplates'
import { brandGiftPlace, brandShotCaption, brandShotRefs, brandSpecImages, buildCloseupPrompt, buildLineupCheckPrompt, buildLineupImagePrompt, buildRealCountPrompt, buildRealLocatePrompt, buildZoomFixPrompt, cleanBrandLineup, isCheckedTemplate, isMultiLineup, lineupFromReal, lineupOf, parseBrandLineup, parseCloseups, parseLineupCheck, parseRealCount, parseRealLocate, planBrandShots, zoomArea, type BrandLineup, type BrandLineupVerdict, type BrandSpecValue } from '../../../shared/brandLineup'
import { SHOP_MARKET_CODES, isShopMarket, shopMarket, shopMarketOf, type ShopMarket } from '../../../shared/shopMarket'
import { sellerImageUrl } from '../listing-drafts/sellerDraftBody'
import { withShopLock } from '../shop-platforms/shopLock'
import { brandImageRoute, drawBrandImage } from './draw'
import type { LiveProduct, LiveSellerApi, LiveShop } from './liveProducts'
import { REAL_FUSE_PROMPT, composeRealProduct, cropForCutout, cutoutLooksClean, dropFrameBits, pasteRealBack, placementBox } from './realProduct'
import { cropSquare, pasteSquareBack } from './zoomFix'
import { renderBrandCare, renderBrandCraft, renderBrandMain, renderBrandMood, renderBrandSpec } from './render'
import { mayStartJob, onAutomationBack } from '../../lib/teamGate'

type Db = { schemaVersion: 1; kit: BrandKit; templates: BrandTemplate[]; items: BrandItem[]; /** 点了删除的模板：id → 时间，云同步用 */ deleted?: Record<string, number> }
const store = createJsonStore<Db>('brand-templates.json', () => ({ schemaVersion: 1, kit: emptyBrandKit(), templates: [], items: [] }), (db) => ({
  schemaVersion: 1,
  kit: { ...emptyBrandKit(), ...(db?.kit || {}) },
  templates: Array.isArray(db?.templates) ? db.templates : [],
  items: Array.isArray(db?.items) ? db.items : [],
  deleted: db?.deleted || {},
}))

/** 换图前的样子，换回原图用；和做好的图分开存，删掉图也能换回去 */
export type LiveBackup = { shopKey: string; productId: string; name: string; images: BrandSellerImage[]; description: string; submitted: string[]; at: number; restoredAt?: number; updatedAt?: number; raw?: unknown; /** 最近一次换图到哪一步了，跟着备份一起同步到别的电脑 */ swap?: Pick<BrandLiveSwap, 'status' | 'at' | 'batch' | 'submittedAt'> }
const backups = createJsonStore<{ schemaVersion: 1; products: Record<string, LiveBackup> }>('brand-live-backups.json', () => ({ schemaVersion: 1, products: {} }), (db) => ({ schemaVersion: 1, products: db?.products || {} }))
const liveKey = (ref: { shopKey: string; productId: string }) => `${ref.shopKey}:${ref.productId}`

const text = (value: unknown) => String(value ?? '').trim()
const messageOf = (error: unknown, fallback: string) => text((error as Error)?.message || error) || fallback
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const isImage = (path: unknown): path is string => typeof path === 'string' && IMAGE_EXT.has(extname(path).toLowerCase()) && existsSync(path)
const CHINESE = /[一-鿿]/
const WORKERS = 2
/** 主图 6 张 + 规格图，最多这么多张给 AI 看 */
const BRAND_MAX_SOURCES = 16

type ChatImage = { mimeType: string; base64: string }
type DraftLike = { id: string; market?: ShopMarket; productId?: string; source: { title: string; props: Array<{ name: string; value: string }> }; images: Array<{ original: string; origin?: string }>; sourceImages: string[]; skuProps?: Array<{ name: string; values: Array<{ id: string; name: string; image?: string }> }> }
type Deps = {
  now: () => number
  credentials: () => Promise<any>
  chat: (input: { credentials: any; system?: string; prompt: string; images?: ChatImage[]; timeoutMs?: number }) => Promise<unknown>
  /** platformOnly：融合真实商品只走平台（Nano Banana 不挪商品位置），不用自己的 ChatGPT */
  image: (input: { credentials: any; prompt: string; imagePaths: string[]; aspectRatio: string; outputPath: string; uploadKeyPrefix: string; platformOnly?: boolean; redraw?: boolean }) => Promise<unknown>
  /** 贴真实商品要能抠图（登录后服务器代办）+ 有出图平台 */
  canPaste: (credentials: any) => Promise<boolean>
  cutout: (path: string, keepPair: boolean) => Promise<{ path: string }>
  /** 量耳环大小，偏大就改小 */
  size: (input: { credentials: any; imagePath: string; productImagePath: string; targetMm?: number }) => Promise<{ tooBig: boolean }>
  draft: (id: string) => Promise<DraftLike | null>
  applyToDraft: (input: { id: string; main: string[]; description: string[]; spare: string[]; skuImages?: Record<string, string> }) => Promise<unknown>
  /** 款式资料里填的真实大小（毫米） */
  realSize: (item: Pick<BrandItem, 'productId' | 'live' | 'category'>) => Promise<number | undefined>
  /** 「我的款式」里的实拍图；店里的图、一键上新的草稿图都可能是 AI 画的，不能当真商品 */
  realPhotos: (item: Pick<BrandItem, 'productId' | 'draftId' | 'live'>) => Promise<string[]>
  product: (id: string) => Promise<{ name: string; images: string[]; facts: string } | null>
  brandName: () => Promise<string>
  shops: () => Promise<Array<LiveShop & { loggedIn: boolean }>>
  seller: LiveSellerApi
  sleep: (ms: number) => Promise<void>
}
/** 对应「我的款式」里的哪一款；一个链接对着好几款、分不清的不算 */
async function ownProduct(item: Pick<BrandItem, 'productId' | 'live'>): Promise<any | null> {
  const { productsRepo } = await import('../products/repo')
  const products: any[] = await productsRepo.list()
  let own = item.live ? products.filter((entry) => (entry.tiktokProductIds || []).includes(item.live!.productId)) : products.filter((entry) => entry.id === item.productId)
  if (item.live && !own.length) {
    // 款式里还没记上店铺编号的：从软件自己上架的草稿找
    const drafts: any[] = await (await import('../listing-drafts/service')).listingDraftsService.list()
    const from = drafts.find((draft) => draft.productId && draft.publishes.some((entry: any) => entry.tiktokProductId === item.live!.productId))
    own = products.filter((entry) => entry.id === from?.productId)
  }
  return own.length === 1 ? own[0] : null
}

const defaultDeps: Deps = {
  now: () => Date.now(),
  credentials: async () => (await import('../clone/repo')).cloneRepo.getCredentials(),
  chat: async (input) => (await import('../clone/unifiedChat')).generateChatCompletion(input),
  image: async (input) => drawBrandImage(input),
  size: async (input) => (await import('../clone/earringSizeFix')).keepEarringSize(input),
  canPaste: async (credentials) => (await import('../live-photo/pasteReplace')).canUsePasteReplace(credentials),
  cutout: async (path, keepPair) => (await import('../live-photo/pasteReplace')).ensureProductCutout(path, { keepPair }),
  draft: async (id) => (await import('../listing-drafts/service')).listingDraftsService.get(id),
  applyToDraft: async (input) => (await import('../listing-drafts/service')).listingDraftsService.applyBrandImages(input),
  realPhotos: async (item) => {
    // 自己采集的草稿：图就是货源原图，不用找
    if (item.draftId && !(await defaultDeps.draft(item.draftId) as any)?.source?.launch) return []
    const own = await ownProduct(item)
    if (!own) return []
    return Array.from(new Set([own.coverImagePath, ...(own.images || []).map((image: any) => image.filePath)].filter(isImage))).slice(0, 4) as string[]
  },
  realSize: async (item) => cleanSizeMm(item.category, (await ownProduct(item))?.realSizeMm),
  product: async (id) => {
    const { productsRepo } = await import('../products/repo')
    const product: any = (await productsRepo.list()).find((entry) => entry.id === id)
    if (!product) return null
    const images = [product.coverImagePath, ...(product.images || []).map((image: any) => image.filePath)].filter(isImage)
    return { name: product.name, images: Array.from(new Set(images)), facts: text(product.remark).replace(/1688：\S+/g, '').trim() }
  },
  brandName: async () => text((await (await import('../content-hub/stores')).brandMemoryStore.read()).brand.brandName),
  shops: async () => await (await import('../listing-drafts/service')).listingDraftsService.shops(),
  // 用到才加载：里面要开商家后台窗口
  seller: {
    list: async (shop) => (await import('./liveProducts')).liveSeller.list(shop),
    session: async (shop, work) => (await import('./liveProducts')).liveSeller.session(shop, work),
    download: async (url, target) => (await import('./liveProducts')).liveSeller.download(url, target),
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}
let deps: Deps = defaultDeps
export function setBrandTemplatesTestDependencies(next: Partial<Deps>) {
  deps = { ...defaultDeps, ...next }
}

const root = () => join(getAppPaths().dataDir, 'brand-templates')
const itemDir = (id: string) => join(root(), 'items', id)
const contentOf = (result: unknown) => text((result as { content?: unknown })?.content)

async function chatImage(path: string, side = 1024): Promise<ChatImage> {
  const body = await sharp(path).rotate().flatten({ background: '#ffffff' }).resize(side, side, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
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

/** 佩戴图里的真人跟着店铺国家走 */
const localPeople = (item: Pick<BrandItem, 'market'>, prompt: string) => prompt.replace(/\bVietnamese(?= adult (?:wo)?man)/g, shopMarket(item.market).people)

/** 保修规则：越南的在品牌资料里；别的国家第一次用到时翻一次存着 */
async function localKit(kit: BrandKit, value: unknown): Promise<BrandKit> {
  const market = shopMarketOf(value)
  const rules = kit.policy || kit.policyVi
  if (market === 'VN' || !rules) return kit
  const known = kit.policyBy?.[market]
  if (known) return { ...kit, policyVi: known }
  const words = parsePolicy(contentOf(await deps.chat({ credentials: await deps.credentials(), system: 'You translate shop policies. Reply with the translation only.', prompt: buildPolicyPrompt(rules, market), timeoutMs: 60_000 }))).slice(0, 1500)
  if (!words || CHINESE.test(words)) throw new Error('保修规则没翻译出来，点重新排版再试一次')
  await store.mutate((db) => {
    // 翻的这会儿规则被改了，这份就不存
    if ((db.kit.policy || db.kit.policyVi) === rules) db.kit.policyBy = { ...db.kit.policyBy, [market]: words }
  })
  return { ...kit, policyVi: words }
}

/* ------------------------------------------------------------------ 每一步 */

async function analyze(item: BrandItem, kit: BrandKit) {
  const result = await chatTwice({
    credentials: await deps.credentials(),
    system: 'You are a jewelry and fashion e-commerce art director. Reply with JSON only.',
    prompt: buildBrandAnalyzePrompt({ market: item.market, name: item.name, facts: item.facts, imageCount: item.sourceImages.length, brandName: kit.brandName, values: (item.values || []).map((value) => ({ id: value.id, name: value.name, photo: value.image ? item.sourceImages.indexOf(value.image) + 1 || undefined : undefined })) }),
    images: await Promise.all(item.sourceImages.map((path) => chatImage(path, item.sourceImages.length > 8 ? 768 : 1024))),
    timeoutMs: 120_000,
  })
  const parsed = parseBrandAnalysis(contentOf(result), item.sourceImages.length)
  const lineup = parseBrandLineup(contentOf(result), item.sourceImages, item.values)
  if (lineup && isMultiLineup(lineup)) await lookCloser(item, lineup).catch((error) => console.warn('[brand-templates] closeups failed', messageOf(error, '')))
  await patchItem(item.id, (entry) => {
    entry.copy = parsed.copy
    entry.category = parsed.category
    entry.subject = lineup && !lineup.set && lineup.parts[0] ? parsed.subject || lineup.parts[0].subject : parsed.subject
    entry.sizeMm = parsed.sizeMm
    entry.refs = parsed.refs.map((index) => item.sourceImages[index])
    entry.lineup = lineup
    // 好几种颜色、成套的：先停下来让人看一眼认得对不对，再花钱出图
    if (isMultiLineup(lineup)) {
      entry.refs = lineupOf(entry).options[0].photos
      entry.shots = replan(entry)
      if (!entry.auto) entry.awaiting = true
    }
  })
}

/** 把花、钻一个个数清楚写进描述，出图和核对都照这个数。成套的常常只有一张合照，每件都很小：裁出来放大再数 */
async function lookCloser(item: BrandItem, lineup: BrandLineup) {
  // 款式各不相同的，一句描述套不住，不数
  if (lineup.options.some((option) => option.kind === 'style')) return
  const drawn = lineup.options.filter((option) => option.kind === 'color' && option.photos.length)
  const colors = drawn.length > 1 ? drawn : []
  const cut = (await Promise.all(lineup.parts.map(async (part, index) => {
    if (!lineup.set) return { part, path: lineup.options[0].photos[0], whole: true }
    const photo = part.photos[0]
    // 占了大半张图的不用裁
    if (!part.box || !photo || !lineup.options[0].photos.includes(photo) || Math.max(part.box.w, part.box.h) > 0.8) return null
    return { part, path: await cropForCutout(photo, part.box, join(itemDir(item.id), 'base', `part-${index + 1}.png`)), whole: false }
  }))).filter((entry) => entry !== null)
  if (!cut.length && !colors.length) return
  const parts = cut.length ? cut : [{ part: lineup.parts[0], path: lineup.options[0].photos[0], whole: true }]
  const reply = await deps.chat({ credentials: await deps.credentials(), system: 'You are a jewelry inspector. Reply with JSON only.', prompt: buildCloseupPrompt(parts.map((entry) => entry.part), colors.length), images: await Promise.all([...parts.map((entry) => entry.path), ...colors.map((option) => option.photos[0])].map((path) => chatImage(path, 1280))), timeoutMs: 90_000 })
  const { subjects, looks } = parseCloseups(contentOf(reply), parts.length, colors.length)
  for (const [index, option] of colors.entries()) if (looks[index]) option.look = looks[index]
  for (const [index, { part, path, whole }] of parts.entries()) {
    if (!whole) part.closeup = path
    if (subjects[index]) part.subject = subjects[index]
  }
}

/** 看图接口忙的时候会超时：再问一次 */
const chatTwice: Deps['chat'] = async (input) => await deps.chat(input).catch(() => deps.chat(input))

/** 找到实拍图就换成照它出图：裁出整件，再把装饰那一段放大数清楚 */
async function adoptReal(item: BrandItem): Promise<BrandItem> {
  if (item.realPhotos !== undefined || isMultiLineup(item.lineup)) return item
  const found = (await deps.realPhotos(item)).slice(0, 4)
  let next: Partial<BrandItem> = { realPhotos: found }
  if (found.length) {
    const credentials = await deps.credentials()
    const system = 'You are a jewelry inspector. Reply with JSON only.'
    const dir = join(itemDir(item.id), 'source')
    const stamp = randomUUID().slice(0, 6)
    const locate = { credentials, system, prompt: buildRealLocatePrompt(found.length, item.category), images: await Promise.all(found.map((path) => chatImage(path))), timeoutMs: 90_000 }
    const answer = await chatTwice(locate).then(contentOf, () => null)
    const place = answer === null ? null : parseRealLocate(answer, found.length)
    // 看图接口一直忙：整张实拍图也比照着 AI 画的图强。看清了、说不是这件商品的才不用
    if (place || answer === null) {
      const whole = await cropReal(found[place?.index ?? 0], place?.whole ?? { x: 0, y: 0, w: 1, h: 1 }, 0.05, join(dir, `real-${stamp}.jpg`))
      const decor = place?.decor ? await cropReal(found[place.index], place.decor, 0.04, join(dir, `real-${stamp}-close.jpg`)) : undefined
      const count = { credentials, system, prompt: buildRealCountPrompt(item.category, Boolean(decor)), images: await Promise.all([whole, ...(decor ? [decor] : [])].map((path) => chatImage(path, 1280))), timeoutMs: 90_000 }
      const subject = await chatTwice(count).then((reply) => parseRealCount(contentOf(reply))).catch(() => '')
      next = { realPhotos: found, lineup: lineupFromReal(item, { whole, decor, subject }), refs: [whole, ...(decor ? [decor] : [])], sourceImages: [...item.sourceImages, whole], ...(subject ? { subject } : {}) }
    }
  }
  return (await patchItem(item.id, (entry) => { Object.assign(entry, next) })) || item
}

// 抠好的透明图垫中灰：直接存 JPG 会变黑底，垫白又看不清银色和白钻
async function cropReal(source: string, box: BrandBox, pad: number, output: string) {
  const upright = await sharp(source).rotate().toBuffer({ resolveWithObject: true })
  const { width, height } = upright.info
  const [left, top] = [Math.max(0, Math.floor((box.x - pad) * width)), Math.max(0, Math.floor((box.y - pad) * height))]
  const [right, bottom] = [Math.min(width, Math.ceil((box.x + box.w + pad) * width)), Math.min(height, Math.ceil((box.y + box.h + pad) * height))]
  await mkdir(dirname(output), { recursive: true })
  await sharp(upright.data).extract({ left, top, width: right - left, height: bottom - top }).flatten({ background: '#c8c8c8' }).resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toFile(output)
  return output
}

/** 按现在的颜色件数重排要出的图 */
const replan = (item: BrandItem) => planBrandShots({
  templateIds: item.wants?.templateIds || Object.values(item.shots).filter((state) => state.shot === 'cover').map((state) => state.templateId),
  shots: item.wants?.shots || BRAND_SHOTS,
  giftBox: item.giftBox,
  lineup: item.lineup,
})
/** 新风格、多种颜色、成套、商品+礼盒：走按颜色件数写的提示词，一张一张核对 */
const byLineup = (item: BrandItem, state: BrandShotState) => isMultiLineup(item.lineup) || isCheckedTemplate(state.templateId) || state.shot === 'gift'
const giftPathOf = (item: BrandItem, kit: BrandKit) => (item.giftBox && kit.giftBoxPath && existsSync(kit.giftBoxPath) ? kit.giftBoxPath : '')
const showsPerson = (state: BrandShotState) => ['wear', 'hold', 'part'].includes(state.shot) || (state.shot === 'cover' && isWornTemplate(state.templateId))
/** 真人首图的礼盒放角落小圆图（项链、耳环、成套），其余进画面 */
const giftCard = (item: BrandItem, state: BrandShotState) => state.shot === 'cover' && isWornTemplate(state.templateId) && !isLifeTemplate(state.templateId) && brandGiftPlace(lineupOf(item)) === 'card'

function lineupRefs(item: BrandItem, state: BrandShotState, scenePath: string | undefined, kit: BrandKit) {
  const lineup = lineupOf(item)
  const usable: BrandLineup = { ...lineup, options: lineup.options.map((option) => ({ ...option, photos: option.photos.filter((path) => existsSync(path)) })).filter((option) => option.photos.length) }
  const gift = state.shot === 'gift' || (state.shot === 'cover' && !isLifeTemplate(state.templateId) && !giftCard(item, state)) ? giftPathOf(item, kit) : ''
  if (!usable.options.length || (state.optionId && !usable.options.some((option) => option.id === state.optionId))) throw new Error('商品参考图不见了，请重新添加商品')
  if (state.shot === 'gift' && !gift) throw new Error('品牌资料里的礼盒照片不见了，先放一张')
  return { lineup: usable, refs: brandShotRefs({ lineup: usable, state, scenePath, giftPath: gift || undefined }) }
}

/** 生活照首图轮到哪种拍法：看完图知道品类了才定，重画还用同一种 */
const lookOf = (item: BrandItem, key: string, next = 0): Pick<BrandShotState, 'look'> => {
  const state = item.shots[key]
  if (state.shot !== 'cover' || !isLifeTemplate(state.templateId) || (state.look && !next)) return {}
  return { look: pickLifeLook(lineupOf(item).parts[0].category, item.createdAt + (key.endsWith('-2') ? 1 : 0) + next, next ? [] : item.wants?.looks) }
}

async function shoot(itemId: string, key: string) {
  const item = await patchItem(itemId, (entry) => {
    if (entry.shots[key]?.status === 'pending') entry.shots[key] = { ...entry.shots[key], status: 'running', error: undefined, ...lookOf(entry, key) }
  })
  if (!item?.shots[key]) return
  let state: BrandShotState = item.shots[key]
  try {
    const db = await store.read()
    const template = allTemplates(db).find((entry) => entry.id === state.templateId)
    if (!template) throw new Error('这个模板已经删掉了')
    const refs = item.refs.filter((path) => existsSync(path)).slice(0, BRAND_MAX_REFS)
    if (!refs.length) throw new Error('商品参考图不见了，请重新添加商品')
    const scenePath = template.scenePath && existsSync(template.scenePath) ? template.scenePath : undefined
    const wornCover = state.shot === 'cover' && Boolean(template.worn)
    const planned = byLineup(item, state)
    const giftBox = item.giftBox && state.shot === 'cover' && !wornCover && db.kit.giftBoxPath && existsSync(db.kit.giftBoxPath) ? db.kit.giftBoxPath : ''
    const output = join(itemDir(item.id), 'base', `${key.replace(/[^\w-]+/g, '-')}-${randomUUID().slice(0, 8)}.png`)
    // 新风格的细节图也让 AI 画：抠图贴上去整条拉满画面、边缘发硬，像贴纸（2026-12-29 用户反馈）
    // 首图、细节图贴真实商品（AI 整个重画会把链子画断、钻数画错）；贴不了再让 AI 画
    if (!item.lineup?.set && ((state.shot === 'cover' && !giftBox && !wornCover) || (state.shot === 'macro' && !planned))) {
      const real = await shootReal(item, state.shot, template, output).catch((error) => {
        if (isMaybePaid(error)) throw error
        console.warn('[brand-templates] real product paste failed, drawing instead', messageOf(error, ''))
        return null
      })
      if (real) {
        await patchItem(item.id, (entry) => {
          if (entry.shots[key]) entry.shots[key] = { ...freshShot(state), status: 'done', path: output, box: real.box, real: true, ...(state.tries ? { tries: state.tries } : {}) }
        })
        return
      }
    }
    const mine = planned ? lineupRefs(item, state, scenePath, db.kit) : undefined
    const credentials = await deps.credentials()
    const requestFor = (state: BrandShotState) => ({
      credentials,
      prompt: localPeople(item, mine ? buildLineupImagePrompt({ lineup: mine.lineup, state, template: { ...template, scenePath }, refs: mine.refs, pose: Number.parseInt(item.id.slice(0, 6), 16) || 0 }) : buildBrandImagePrompt({ shot: state.shot as BrandShot, template: { ...template, scenePath }, category: item.category, subject: item.subject, sizeMm: item.sizeMm, refCount: refs.length, giftBox: Boolean(giftBox), fix: state.fix })),
      imagePaths: mine ? mine.refs.paths : [...refs, ...(scenePath ? [scenePath] : []), ...(giftBox ? [giftBox] : [])],
      aspectRatio: '1:1',
      outputPath: output,
      uploadKeyPrefix: 'grsai-input/brand-templates',
      // 有手有人的重画不换模型：更准的那个画的手偏老偏暗（2026-12-29 同题对比）
      ...(state.tries && !showsPerson(state) ? { redraw: true } : {}),
    })
    // 同一张参考图平台有时会误判违规（不扣费）：自动再交一次，还不行才报给人
    const refused = (error: unknown) => !isMaybePaid(error) && /违规/.test(messageOf(error, ''))
    const result = (await deps.image(requestFor(state)).catch(async (error) => {
      if (!refused(error)) throw error
      return await deps.image(requestFor(state)).catch(async (again) => {
        // 生活照：两次都不让画，多半是这种拍法撞上了，换一种
        const other = [1, 2, 3].map((next) => lookOf(item, key, next).look).find((look) => look !== state.look)
        if (!refused(again) || !other) throw again
        state = { ...state, look: other }
        return await deps.image(requestFor(state))
      })
    })) as { model?: string; own?: boolean } | undefined
    // 看得到耳朵或手才量得出大小
    if (item.category === 'earring' && !item.lineup?.set && (state.shot === 'wear' || state.shot === 'hold' || wornCover)) {
      await deps.size({ credentials: await deps.credentials(), imagePath: output, productImagePath: mine?.refs.paths[0] || refs[0], targetMm: realSizeMm({ kind: 'earring', mm: item.sizeMm, text: item.subject }) })
    }
    await patchItem(item.id, (entry) => {
      if (entry.shots[key]) entry.shots[key] = { ...freshShot(state), status: 'done', path: output, ...(result?.own ? { ownModel: result.model } : {}), ...(state.tries ? { tries: state.tries } : {}) }
    })
  } catch (error) {
    await patchItem(item.id, (entry) => {
      if (entry.shots[key]) entry.shots[key] = { ...entry.shots[key], status: 'failed', error: messageOf(error, '出图失败') }
    })
  }
}

/* 贴真实商品 */

const flatPicking = new Map<string, Promise<string>>()
/** 挑一张商品单独摆着的图来抠（挑一次记下来） */
async function flatRef(item: BrandItem) {
  if (item.flatRef !== undefined) return item.flatRef && existsSync(item.flatRef) ? item.flatRef : ''
  const running = flatPicking.get(item.id)
  if (running) return await running
  const task = (async () => {
    // 有好几种颜色时只从第一种的照片里挑，别把别的颜色贴上首图
    const images = (isMultiLineup(item.lineup) ? lineupOf(item).options[0].photos : item.sourceImages).filter((path) => existsSync(path)).slice(0, 6)
    if (!images.length) return ''
    const result = await deps.chat({
      credentials: await deps.credentials(),
      system: 'You are a jewelry photo editor. Reply with JSON only.',
      prompt: buildBrandFlatPickPrompt(images.length),
      images: await Promise.all(images.map((path) => chatImage(path))),
      timeoutMs: 90_000,
    })
    const { index, box } = parseBrandFlatPick(contentOf(result), images.length)
    const picked = index >= 0 ? images[index] : ''
    await patchItem(item.id, (entry) => {
      entry.flatRef = picked
      entry.flatBox = box
    })
    return picked
  })().finally(() => flatPicking.delete(item.id))
  flatPicking.set(item.id, task)
  return await task
}

const sceneMaking = new Map<string, Promise<string>>()
/** 空场景：自己做的模板有底图；内置模板第一次用时出一张存起来，以后都用它 */
async function sceneFor(template: BrandTemplate) {
  if (template.scenePath && existsSync(template.scenePath)) return template.scenePath
  const path = join(root(), 'scenes', `builtin-${template.id}.png`)
  if (existsSync(path)) return path
  const running = sceneMaking.get(path)
  if (running) return await running
  const task = (async () => {
    const description = `${template.scene.replace(/The product rests on/gi, 'A surface of')} Leave the smooth centre area completely empty.`
    await deps.image({ credentials: await deps.credentials(), prompt: buildBrandScenePrompt(description, false), imagePaths: [], aspectRatio: '1:1', outputPath: path, uploadKeyPrefix: 'grsai-input/brand-templates' })
    return path
  })().finally(() => sceneMaking.delete(path))
  sceneMaking.set(path, task)
  return await task
}

/** 抠真商品 → 摆进场景加阴影 → 平台融合光影 → 商品贴回真实像素。返回 null = 用不了，改让 AI 画 */
async function shootReal(item: BrandItem, shot: 'cover' | 'macro', template: BrandTemplate, output: string) {
  const credentials = await deps.credentials()
  if (!(await deps.canPaste(credentials))) return null
  const flat = await flatRef(item)
  if (!flat) return null
  // 商品图常套着店铺相框：抠图会把整个相框当成商品，先按 AI 框的位置裁掉
  const fresh = await readItem(item.id)
  const source = fresh?.flatBox ? await cropForCutout(flat, fresh.flatBox, join(itemDir(item.id), 'base', 'flat-crop.png')) : flat
  const cut = await dropFrameBits((await deps.cutout(source, item.category === 'earring')).path, join(itemDir(item.id), 'base', `flat-cut-${randomUUID().slice(0, 8)}.png`))
  // 抠出来是一整块（链子本该镂空）= 把背景、相框也抠进来了，别贴
  if (!(await cutoutLooksClean(cut.path, item.category))) {
    console.warn('[brand-templates] cutout kept the background, drawing instead')
    await rm(cut.path, { force: true }).catch(() => undefined)
    return null
  }
  const scenePath = await sceneFor(template)
  const composed = output.replace(/\.png$/i, '-paste.png')
  const fused = output.replace(/\.png$/i, '-fuse.png')
  const placed = await composeRealProduct({ scenePath, cutoutPath: cut.path, shot, outputPath: composed })
  let pasted = false
  try {
    const others = item.refs.filter((path) => path !== flat && existsSync(path)).slice(0, 2)
    await deps.image({ credentials, prompt: REAL_FUSE_PROMPT, imagePaths: [composed, flat, ...others], aspectRatio: '1:1', outputPath: fused, uploadKeyPrefix: 'grsai-input/brand-templates', platformOnly: true })
    pasted = (await pasteRealBack({ fusedPath: fused, composedPath: composed, productLayer: placed.productLayer, canvasAlpha: placed.canvasAlpha, size: placed.size, outputPath: output })).pasted
  } catch (error) {
    // 融合失败不要紧：用程序贴好、加了阴影的那张
    console.warn('[brand-templates] fuse failed, keeping the plain paste', messageOf(error, ''))
  }
  if (!pasted) await copyFile(composed, output)
  await Promise.all([composed, fused, cut.path].map((path) => rm(path, { force: true }).catch(() => undefined)))
  return { box: placementBox(placed.place, placed.size) }
}

/** 一张一张核对：先数参考图，再数新图，颜色件数钻数对不上就不算过 */
async function inspect(item: BrandItem, state: BrandShotState, path: string): Promise<BrandLineupVerdict | null> {
  const { kit } = await store.read()
  const { lineup, refs } = lineupRefs(item, state, undefined, kit)
  const prompt = buildLineupCheckPrompt({ lineup, state, refs, gift: Boolean(refs.gift), person: showsPerson(state) })
  const images = await Promise.all([...refs.paths.slice(0, refs.productCount), path].map((file) => chatImage(file, 1280)))
  return parseLineupCheck(contentOf(await deps.chat({ credentials: await deps.credentials(), system: 'You are a strict jewelry photo inspector. Reply with JSON only.', prompt, images, timeoutMs: 120_000 })))
}

const UNCHECKED = '没核对上，请自己看一眼'

async function checkPlanned(item: BrandItem, key: string) {
  const state = item.shots[key]
  const save = async (verdict: BrandLineupVerdict, patch: Partial<BrandShotState> = {}) => await patchItem(item.id, (entry) => {
    if (entry.shots[key]?.path === state.path) Object.assign(entry.shots[key], { check: verdict.check, note: verdict.note, box: verdict.box }, patch)
  })
  try {
    // 看图接口忙的时候会超时：再核一次；还不行要说出来，不能悄悄当成没问题
    const verdict = (await inspect(item, state, state.path!).catch(() => null)) || (await inspect(item, state, state.path!))
    if (!verdict) throw new Error('核对没有结果')
    const area = verdict.check === 'warn' && !state.zoomed && !/太大/.test(verdict.note) ? zoomArea(verdict.wrong) : null
    if (!area) return void (await save(verdict))
    // 画面里太小的首饰整张重画也画不准：裁出那一块放大单独画，再贴回去；没变好就还用原来那张
    const better = await zoomFix(item, state, area, verdict.note).catch((error) => {
      if (!isMaybePaid(error)) console.warn('[brand-templates] zoom fix failed', messageOf(error, ''))
      return null
    })
    const again = better ? await inspect(item, state, better).catch(() => null) : null
    if (better && again?.check === 'ok') {
      await save(again, { path: better, zoomed: true })
      await rm(state.path!, { force: true }).catch(() => undefined)
      return
    }
    if (better) await rm(better, { force: true }).catch(() => undefined)
    await save(verdict, { zoomed: true })
  } catch (error) {
    console.error('[brand-templates] check failed', messageOf(error, ''))
    await patchItem(item.id, (entry) => {
      if (entry.shots[key]?.path === state.path) entry.shots[key].note = UNCHECKED
    })
  }
}

async function zoomFix(item: BrandItem, state: BrandShotState, area: NonNullable<ReturnType<typeof zoomArea>>, note: string) {
  const { kit } = await store.read()
  const { lineup, refs } = lineupRefs(item, state, undefined, kit)
  const base = state.path!
  const stem = join(itemDir(item.id), 'base', `zoom-${randomUUID().slice(0, 8)}`)
  const [crop, drawn, output] = [`${stem}-crop.png`, `${stem}-ai.png`, `${stem}.png`]
  const real = refs.paths.slice(0, refs.productCount)
  try {
    await cropSquare(base, area, crop)
    await deps.image({ credentials: await deps.credentials(), prompt: buildZoomFixPrompt({ lineup, state, piece: area.piece, note, refCount: real.length }), imagePaths: [crop, ...real], aspectRatio: '1:1', outputPath: drawn, uploadKeyPrefix: 'grsai-input/brand-templates' })
    return await pasteSquareBack({ basePath: base, patchPath: drawn, area, outputPath: output })
  } finally {
    await Promise.all([crop, drawn].map((path) => rm(path, { force: true }).catch(() => undefined)))
  }
}

/** 比对新出的图和参考图；看图失败不影响出图，只是不给结论 */
async function check(item: BrandItem) {
  const fresh = Object.entries(item.shots).filter(([, state]) => state.status === 'done' && state.path && !state.check)
  // 贴的真商品不用一张张数
  const planned = fresh.filter(([, state]) => byLineup(item, state) && !state.real)
  await Promise.all(planned.map(([key]) => checkPlanned(item, key)))
  const keys = fresh.filter((entry) => !planned.includes(entry)).map(([key]) => key)
  const refs = item.refs.filter((path) => existsSync(path)).slice(0, BRAND_MAX_REFS)
  if (!keys.length || !refs.length) return
  try {
    const images = await Promise.all([...refs, ...keys.map((key) => item.shots[key].path!)].map((path) => chatImage(path)))
    const result = await deps.chat({ credentials: await deps.credentials(), system: 'You are a strict product photo inspector. Reply with JSON only.', prompt: buildBrandCheckPrompt(keys, item, refs.length), images, timeoutMs: 120_000 })
    const verdicts = parseBrandCheck(contentOf(result), keys)
    await patchItem(item.id, (entry) => {
      for (const [key, verdict] of Object.entries(verdicts)) if (entry.shots[key]?.path === item.shots[key].path) Object.assign(entry.shots[key], verdict)
    })
  } catch (error) {
    console.error('[brand-templates] check failed', error)
  }
  await patchItem(item.id, (entry) => {
    for (const key of keys) if (entry.shots[key]?.path === item.shots[key].path && !entry.shots[key].check && !entry.shots[key].real) entry.shots[key].note = UNCHECKED
  })
}

async function composeNow(itemId: string) {
  const item = await readItem(itemId)
  if (!item?.copy) return
  const { kit } = await store.read()
  const copy = item.copy
  // 核对没过的不排版，也就进不了草稿和店铺
  const done = Object.entries(item.shots).filter(([, state]) => state.status === 'done' && !isHeldShot(state) && state.path && existsSync(state.path))
  if (!done.length) {
    await patchItem(item.id, (entry) => {
      entry.outputs = []
    })
    await Promise.all(item.outputs.map((output) => rm(output.path, { force: true }).catch(() => undefined)))
    return
  }
  // 每次换新文件名：缩略图缓存不会显示旧图
  const stamp = randomUUID().slice(0, 8)
  const file = (key: string) => join(itemDir(item.id), 'out', `${key.replace(/[^\w-]+/g, '-')}-${stamp}.jpg`)
  const of = (...shots: string[]) => shots.map((shot) => done.find(([, state]) => state.shot === shot)?.[1]).find(Boolean)
  const lineup = lineupOf(item)
  const multi = isMultiLineup(item.lineup)
  const giftPath = giftPathOf(item, kit)
  const outputs: BrandOutput[] = []
  try {
    for (const [key, state] of done) {
      // 礼盒在角落里，放大会把它裁掉
      const planned = byLineup(item, state)
      const corner = planned || (state.shot === 'cover' && isWornTemplate(state.templateId))
      // 真人首图模型总拍得太远：耳环、项链按商品位置裁近，手机小图里才看得清
      const life = state.shot === 'cover' && isLifeTemplate(state.templateId)
      const closer = state.shot === 'cover' || (state.shot === 'wear' && item.category === 'bracelet')
      // 生活照不放字，也不硬裁近：只有商品实在太小才裁一点
      const zoom = life ? !multi && ['earring', 'necklace'].includes(item.category) && Math.max(state.box?.w || 1, state.box?.h || 1) < 0.3 : planned && (multi || !closer || !isWornTemplate(state.templateId)) ? false : corner ? item.category !== 'ring' && item.category !== 'other' : state.shot === 'cover' ? !(item.giftBox && kit.giftBoxPath) : state.shot === 'wear'
      // 项链细节图：链子和链上的小坠子总会穿过顶部，放字会压到商品，所以不放
      outputs.push({ key, kind: 'main', path: await renderBrandMain({ basePath: state.path!, output: file(key), kit, name: copy.name, box: state.box, zoom, corner: corner && !life, caption: planned ? brandShotCaption(lineup, state, item.market) : '', giftCardPath: giftPath && giftCard(item, state) ? giftPath : undefined, spread: lineup.set, narrow: item.category === 'necklace', crop: life ? { target: 0.45, maxZoom: 1.45, top: 0.1 } : undefined, plain: life || (item.category === 'necklace' && state.shot === 'macro') }) })
    }
    const cover = of('cover') || done[0][1]
    const mood = of('wear', 'part') || cover
    outputs.push({ key: 'd-spec', kind: 'detail', path: await renderBrandSpec({ market: item.market, basePath: cover.path!, box: cover.box, output: file('d-spec'), kit, copy }) })
    if (copy.moodTitle && copy.moodText) outputs.push({ key: 'd-mood', kind: 'detail', path: await renderBrandMood({ basePath: mood.path!, box: mood.box, output: file('d-mood'), kit, copy }) })
    const small = of('macro') || done.filter(([, state]) => state.shot === 'part').at(-1)?.[1]
    const large = of('hold', 'group') || (small ? cover : undefined)
    if (large && copy.craftTitle) {
      const detail = small || cover
      outputs.push({ key: 'd-craft', kind: 'detail', path: await renderBrandCraft({ largePath: large.path!, largeBox: large.box, smallPath: detail.path!, smallBox: detail.box, output: file('d-craft'), kit, copy }) })
    }
    const care = await renderBrandCare({ market: item.market, output: file('d-care'), kit: await localKit(kit, item.market), care: item.category !== 'other' })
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

/** 款式里填过真实大小的，以它为准，不用 AI 估的 */
async function useRealSize(id: string) {
  const item = await readItem(id)
  if (!item || item.lineup?.set) return
  const mm = await deps.realSize(item).catch(() => undefined)
  if (!mm) return
  await patchItem(id, (entry) => {
    entry.sizeMm = mm
    if (entry.lineup?.parts[0]) Object.assign(entry.lineup.parts[0], { sizeMm: mm, sizeSure: true })
  })
}

async function runItem(id: string) {
  let item = await readItem(id)
  if (!item) return
  if (!item.copy) {
    try {
      await analyze(item, (await store.read()).kit)
      await useRealSize(id)
    } catch (error) {
      await patchItem(id, (entry) => {
        entry.copyError = messageOf(error, 'AI 看图失败')
      })
      return
    }
    item = await readItem(id)
    if (!item || item.awaiting) return
  }
  // 找不到、看不清就还照原来的图出，不耽误
  if (Object.values(item.shots).some((state) => state.status === 'pending')) item = await adoptReal(item).catch((error) => {
    console.warn('[brand-templates] real photo lookup failed', messageOf(error, ''))
    return item!
  })
  const pending = Object.entries(item.shots).filter(([, state]) => state.status === 'pending').map(([key]) => key)
  await Promise.all(pending.map((key) => shoot(id, key)))
  item = await readItem(id)
  if (!item) return
  await check(item)
  // 佩戴 / 手持 / 真人首图只能 AI 画：比对没过就自动重画，最多 BRAND_AUTO_RETRY 次；重画失败留着上一张
  for (let round = 0; round < BRAND_AUTO_RETRY; round += 1) {
    item = await readItem(id)
    if (!item) return
    const redo = Object.entries(item.shots).filter(([, state]) => ((byLineup(item!, state) && !state.real) || state.shot === 'wear' || state.shot === 'hold' || (state.shot === 'cover' && isWornTemplate(state.templateId))) && state.status === 'done' && state.check === 'warn' && (state.tries || 0) < BRAND_AUTO_RETRY)
    if (!redo.length) break
    await Promise.all(redo.map(async ([key, before]) => {
      await patchItem(id, (entry) => {
        if (entry.shots[key]?.path === before.path) entry.shots[key] = { ...freshShot(before), tries: (before.tries || 0) + 1, ...(before.note ? { fix: before.note } : {}) }
      })
      await shoot(id, key)
      await patchItem(id, (entry) => {
        const now = entry.shots[key]
        if (now?.status === 'failed') entry.shots[key] = { ...before, tries: now.tries }
        else if (now?.path && before.path && now.path !== before.path) void rm(before.path, { force: true }).catch(() => undefined)
      })
    }))
    item = await readItem(id)
    if (!item) return
    await check(item)
  }
  // 看图接口忙、没核对成的：等一会儿再核一次，别让好图白白被拦下
  item = await readItem(id)
  if (item && Object.values(item.shots).some((state) => state.status === 'done' && !state.real && !state.check)) {
    await deps.sleep(20_000)
    await check(item)
  }
  await compose(id)
}

/* ------------------------------------------------------------------ 调度 */

const active = new Set<string>()
const workers = new Set<Promise<void>>()

/** 有没做的镜头，或者图出好了还没排版（软件中途关掉过） */
const needsWork = (item: BrandItem) =>
  !item.copyError && !item.awaiting && (Object.values(item.shots).some((state) => state.status === 'pending') || (!item.outputs.length && !item.composeError && Object.values(item.shots).some((state) => state.status === 'done' && (!isHeldShot(state) || (!state.check && !state.note)))))

async function work() {
  for (;;) {
    const db = await store.read()
    const next = [...db.items].sort((a, b) => a.createdAt - b.createdAt).find((item) => !active.has(item.id) && needsWork(item) && mayStartJob({ createdAt: item.createdAt, key: `brand:${item.id}` }))
    if (!next) return
    active.add(next.id)
    try {
      await withJobMember(`brand:${next.id}`, () => runItem(next.id))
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

/* ------------------------------------------------------------------ 在售商品换图 */

async function liveShop(shopKey: string) {
  const shop = (await deps.shops()).find((entry) => entry.shopKey === shopKey)
  if (!shop) throw new Error('店铺已经删掉了')
  if (!isShopMarket(shop.region)) throw new Error(`图上的字现在只会写${SHOP_MARKET_CODES.map((code) => shopMarket(code).name).join('、')}这几个国家的语言，这家店还不能做`)
  return shop
}

/** 价格、规格、标题：提交前后各看一次，变了就停 */
const untouched = (product: LiveProduct) => JSON.stringify([product.name, product.skus])
const sellable = (product: LiveProduct) => product.status === 4 && product.audit === 3

const liveMessage = (error: unknown) => {
  const message = messageOf(error, '没换成')
  return /^SELLER_/.test(message) ? '商家后台没有响应，稍后再试' : message
}

let liveWorker: Promise<void> | null = null

async function swapOne(item: BrandItem & { live: BrandLiveRef }, keepOld: boolean, seller: Parameters<Parameters<LiveSellerApi['session']>[1]>[0]) {
  const key = liveKey(item.live)
  const current = await seller.read(item.live.productId)
  // 6 = 后台有一份改了没提交的草稿
  if (current.audit === 6) throw Object.assign(new Error('这个商品在商家后台有一份没提交完的修改，先到后台草稿里提交或删掉，再来换图'), { own: true })
  if (!sellable(current)) throw new Error('这个商品正在审核或者没在售，等它恢复在售再换')
  const missing = await seller.missing(current)
  if (missing.length) throw Object.assign(new Error(`这个商品缺少必填资料：${missing.join('、')}。先到商家后台补好，再来换图（店铺没有改动）`), { own: true })
  // 上次换上去的还在：备份继续用最早的原图；店里的图被人改过：按现在的重新备份
  const known = (await backups.read()).products[key]
  const stillOurs = Boolean(known && !known.restoredAt && known.submitted.length && known.submitted[0] === current.images[0]?.uri)
  const origin: LiveBackup = stillOurs ? structuredClone(known!) : { shopKey: item.live.shopKey, productId: item.live.productId, name: current.name, images: current.images, description: current.description, submitted: [], at: deps.now(), raw: current.raw }
  if (!origin.images.length) throw new Error('没读到商品原来的主图，没有备份就不换')

  const usable = usableOutputs(item)
  const covers = usable.filter((output) => output.key.startsWith('cover:')).slice(1)
  const mains = usable.filter((output) => output.kind === 'main' && !covers.includes(output)).slice(0, BRAND_LIVE_MAX_MAIN)
  const upload = async (outputs: BrandOutput[]) => {
    const out: BrandSellerImage[] = []
    for (const output of outputs) out.push(await seller.upload(output.path))
    return out
  }
  const main = await upload(mains)
  const detail = await upload(item.outputs.filter((output) => output.kind === 'detail'))
  if (!main.length) throw new Error('还没有做好的主图')
  const images = mergeLiveImages(main, origin.images, keepOld)
  const description = detail.length ? mergeLiveDescription(origin.description, detail, keepOld) : undefined

  // 先存备份，再提交
  await backups.mutate((db) => {
    db.products[key] = { ...origin, submitted: images.map((image) => image.uri), restoredAt: undefined, updatedAt: deps.now(), swap: { status: 'running', at: deps.now(), batch: item.liveSwap?.batch } }
  })
  await seller.save({ productId: item.live.productId, images, description })
  const after = await seller.read(item.live.productId).catch(() => null)
  if (after && untouched(after) !== untouched(current)) throw Object.assign(new Error('图已提交，但店铺里的标题、价格或规格和提交前不一样了，请马上到商家后台看一眼'), { stop: true })
}

/** 备份里也记一份进度；备份是别的批次留下的就不动 */
async function noteSwap(live: BrandLiveRef, swap: BrandLiveSwap) {
  await backups.mutate((db) => {
    const backup = db.products[liveKey(live)]
    if (!backup?.swap || backup.swap.batch !== swap.batch) return
    backup.swap = { status: swap.status, at: swap.at, batch: swap.batch, submittedAt: swap.submittedAt }
    backup.updatedAt = deps.now()
  })
}

/** 换到店铺：换人登录后只换这个人自己点的；店主的留着，回来接着换 */
const maySwap = (item: BrandItem) => mayStartJob({ createdAt: item.liveSwap?.at }, ['editShopProducts'])

async function runLive() {
  for (;;) {
    const queued = (await store.read()).items.filter((item) => item.live && item.liveSwap?.status === 'queued' && maySwap(item)).sort((a, b) => a.liveSwap!.at - b.liveSwap!.at)
    if (!queued.length) return
    const shopKey = queued[0].live!.shopKey
    const ids = queued.filter((item) => item.live!.shopKey === shopKey).map((item) => item.id)
    const mark = async (id: string, patch: Partial<BrandLiveSwap>) => {
      const item = await patchItem(id, (entry) => {
        if (entry.liveSwap) entry.liveSwap = { ...entry.liveSwap, error: undefined, ...patch, at: deps.now() }
      })
      if (item?.live && item.liveSwap) await noteSwap(item.live, item.liveSwap)
    }
    let stopped = ''
    try {
      await deps.seller.session(await liveShop(shopKey), async (seller) => {
        let misses = 0
        for (const [index, id] of ids.entries()) {
          const item = await readItem(id)
          if (!item?.live || item.liveSwap?.status !== 'queued') continue
          // 一个一个来，中间隔一会儿，别像机器一样连着提交
          if (index) await deps.sleep(8_000 + Math.random() * 8_000)
          if (!maySwap(item)) continue
          await mark(id, { status: 'running' })
          try {
            await withShopLock(shopKey, () => swapOne(item as BrandItem & { live: BrandLiveRef }, item.liveSwap!.keepOld, seller))
            await mark(id, { status: 'review', submittedAt: deps.now() })
            misses = 0
          } catch (error) {
            // 登录过期：整家店都停，由外面统一写原因
            if (/SELLER_LOGIN_REQUIRED/.test(messageOf(error, ''))) throw error
            const message = liveMessage(error)
            await mark(id, { status: 'failed', error: message })
            // 商品自己的问题，不算连续失败，后面的照常换
            if (!(error as { own?: boolean })?.own) misses += 1
            if ((error as { stop?: boolean })?.stop) stopped = '前一个商品提交后有异常，先停下来了，这个没动'
            else if (misses >= 2) stopped = '连续两个没换成，先停下来了，这个没动'
            if (stopped) return
          }
        }
      })
    } catch (error) {
      stopped = liveMessage(error)
    }
    // 这家店剩下的：说明原因，没有提交过
    for (const id of ids) {
      const left = await readItem(id)
      const swap = left?.liveSwap
      if (left && swap?.status === 'queued' && !maySwap(left)) continue
      if (swap?.status === 'queued' || swap?.status === 'running') await mark(id, { status: 'failed', error: stopped || '没换成，点「换到店铺」再试' })
    }
  }
}

function kickLive() {
  liveWorker ??= runLive().catch((error) => console.error('[brand-templates] live swap failed', error)).finally(() => { liveWorker = null })
}
const swapping = (item: BrandItem) => item.liveSwap?.status === 'queued' || item.liveSwap?.status === 'running'

/** 把在售商品的原图下载下来做参考，参数一起带上 */
async function loadLiveSources(refs: Array<{ shopKey: string; productId: string }>, directory: string) {
  const out = new Map<string, { live: BrandLiveRef; name: string; facts: string; images: string[]; values: BrandSpecValue[] }>()
  for (const shopKey of new Set(refs.map((ref) => ref.shopKey))) {
    const shop = await liveShop(shopKey)
    await deps.seller.session(shop, async (seller) => {
      for (const { productId } of refs.filter((ref) => ref.shopKey === shopKey)) {
        const product = await seller.read(productId)
        const images = await Promise.all(product.images.slice(0, 6).map(async (image, index) => {
          const target = join(directory, `${productId}-${index + 1}.jpg`)
          return image.url && (await deps.seller.download(image.url, target).then(() => true, () => false)) ? target : ''
        }))
        const values = await Promise.all((product.values || []).slice(0, 30).map(async (value, index): Promise<BrandSpecValue> => {
          const target = join(directory, `${productId}-v${index + 1}.jpg`)
          const got = value.url && index < 10 && (await deps.seller.download(value.url, target).then(() => true, () => false))
          return { id: value.id, name: value.name, ...(got ? { image: target } : {}) }
        }))
        out.set(liveKey({ shopKey, productId }), { live: { shopKey, shopName: shop.name, region: shop.region, productId }, name: product.name, facts: product.facts, images, values })
      }
    })
  }
  return out
}

/* ------------------------------------------------------------------ 对外 */

const withStatus = brandItemView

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
    const imageModel = await deps.credentials().then((credentials) => brandImageRoute(credentials).model).catch(() => undefined)
    return { kit, templates: allTemplates(db), imageModel, items: [...db.items].sort((a, b) => b.createdAt - a.createdAt).map(withStatus) }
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
      delete next.policyBy
      next.policyVi = next.policy
      if (CHINESE.test(next.policy)) {
        next.policyVi = parsePolicy(contentOf(await deps.chat({ credentials: await deps.credentials(), system: 'You translate shop policies. Reply with the translation only.', prompt: buildPolicyPrompt(next.policy), timeoutMs: 60_000 }))).slice(0, 1500)
        if (!next.policyVi || CHINESE.test(next.policyVi)) throw new Error('保修规则没翻译出来，请再保存一次')
      }
    } else if (input.policyVi !== undefined) {
      next.policyVi = String(input.policyVi).trim().slice(0, 1500)
      if (CHINESE.test(next.policyVi)) throw new Error('图上的保修规则还有中文，请改成越南语')
      if (!next.policy && next.policyVi !== current.policyVi) delete next.policyBy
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
      if (found) db.deleted = { ...db.deleted, [id]: deps.now() }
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
    const looks = (input.looks || []).map(text).filter(Boolean).slice(0, 12)
    const at = deps.now()
    const items: BrandItem[] = []
    const refs = wanted.flatMap((entry) => (entry.live ? [entry.live] : []))
    const temp = refs.length ? await mkdtemp(join(tmpdir(), 'klipmill-live-')) : ''
    try {
      const lives = refs.length ? await loadLiveSources(refs, temp) : new Map<string, never>()
      for (const [index, entry] of wanted.entries()) {
        const live = entry.live ? lives.get(liveKey(entry.live)) : undefined
        const draft = entry.draftId ? await deps.draft(entry.draftId) : null
        if (entry.draftId && !draft) throw new Error('有个上架草稿已经删掉了，请重新选')
        const product = entry.productId ? await deps.product(entry.productId) : null
        if (entry.productId && !product) throw new Error('有个商品已经从我的款式删掉了，请重新选')
        const name = text(entry.name) || draft?.source.title || product?.name || live?.name || ''
        const fromDraft = draft ? [...draft.sourceImages, ...draft.images.filter((image) => image.origin !== 'template').map((image) => image.original)] : []
        const images = Array.from(new Set([...(entry.imagePaths || []), ...fromDraft, ...(product?.images || []), ...(live?.images || [])])).filter(isImage).slice(0, 6)
        if (!images.length) throw new Error(`「${name || `第 ${index + 1} 个商品`}」没有能用的图片`)
        const id = randomUUID()
        // 拷一份：原图被删、草稿重新采集都不影响重做。规格图接在后面，和主图一样的不重复放
        await mkdir(join(itemDir(id), 'source'), { recursive: true })
        const copies: string[] = []
        const seen = new Map<string, string>()
        const copyIn = async (path: string) => {
          const hash = createHash('sha1').update(await readFile(path)).digest('hex')
          const known = seen.get(hash)
          if (known) return known
          const target = join(itemDir(id), 'source', `${copies.length + 1}${extname(path).toLowerCase()}`)
          await copyFile(path, target)
          copies.push(target)
          seen.set(hash, target)
          return target
        }
        for (const path of images) await copyIn(path)
        const given: BrandSpecValue[] = [...(draft?.skuProps || []).flatMap((prop) => prop.values.map((value) => ({ id: value.id, name: value.name, image: value.image }))), ...(live?.values || [])].slice(0, 60)
        const values: BrandSpecValue[] = []
        for (const value of given) {
          const image = value.image && isImage(value.image) && copies.length < BRAND_MAX_SOURCES ? await copyIn(value.image) : undefined
          values.push({ id: value.id, name: text(value.name).slice(0, 80), ...(image ? { image } : {}) })
        }
        const facts = [text(entry.facts), ...(draft ? draft.source.props.slice(0, 30).map((prop) => `${prop.name}：${prop.value}`) : []), product?.facts || '', live?.facts || ''].filter(Boolean).join('\n').slice(0, 3000)
        items.push({
          id, market: live ? shopMarketOf(live.live.region) : draft ? shopMarketOf(draft.market) : shopMarketOf(input.market), draftId: draft?.id, productId: entry.productId || draft?.productId, live: live?.live, name: name.slice(0, 120), sourceImages: copies, values, wants: { templateIds, shots, ...(looks.length ? { looks } : {}) }, ...(input.auto ? { auto: true } : {}), ...(input.launchItemId ? { launchItemId: String(input.launchItemId) } : {}), refs: [], facts, giftBox, category: 'other', subject: '',
          shots: planBrandShots({ templateIds, shots, giftBox }), outputs: [], createdAt: at + index, updatedAt: at + index,
        })
      }
    } finally {
      if (temp) await rm(temp, { recursive: true, force: true }).catch(() => undefined)
    }
    await store.mutate((next) => {
      next.items.unshift(...items)
    })
    for (const item of items) rememberJobMember(`brand:${item.id}`)
    kick()
    return items.map(withStatus)
  },

  /**
   * 确认颜色和件数后开始出图。lineup = 用户改过的结果；做好的商品也能改，没变的图留着，只补缺的。
   */
  async confirmLineup(input: { ids?: string[]; id?: string; lineup?: BrandLineup; giftBox?: boolean }) {
    const ids = input?.id ? [input.id] : input?.ids || []
    let count = 0
    const stale: string[] = []
    for (const id of ids) {
      if (active.has(id)) {
        if (input.id) throw new Error('这个商品还在出图，等它做完再改')
        continue
      }
      const kit = (await store.read()).kit
      await patchItem(id, (item) => {
        if (!item.copy || (!input.id && !item.awaiting)) return
        const before = lineupOf(item)
        const shape = (lineup: BrandLineup) => JSON.stringify([lineup.set, lineup.parts.map((part) => [part.category, part.subject, part.sizeMm])])
        const versions = (lineup: BrandLineup) => new Map(lineup.options.map((option) => [option.id, JSON.stringify([option.look, option.photos])]))
        if (input.lineup) item.lineup = cleanBrandLineup(input.lineup, item.sourceImages, item.lineup)
        if (input.giftBox !== undefined) item.giftBox = input.giftBox && Boolean(kit.giftBoxPath)
        const after = lineupOf(item)
        item.refs = after.options[0].photos
        if (input.lineup) Object.assign(item, { category: after.parts[0].category, subject: after.parts[0].subject, sizeMm: after.parts[0].sizeMm })
        const [was, now] = [versions(before), versions(after)]
        const old = item.shots
        const keep = (state: BrandShotState | undefined, next: BrandShotState) => {
          if (state?.status !== 'done' || shape(before) !== shape(after)) return false
          // 合照要所有颜色都没变
          if (state.shot === 'group') return JSON.stringify([...was]) === JSON.stringify([...now])
          const [a, b] = [state.optionId || before.options[0].id, next.optionId || after.options[0].id]
          return a === b && was.get(a) === now.get(b)
        }
        const next = replan(item)
        for (const [key, state] of Object.entries(old)) if (state.shot === 'cover' && !next[key]) next[key] = freshShot({ ...state, optionId: isMultiLineup(item.lineup) ? after.options[0].id : undefined })
        item.shots = Object.fromEntries(Object.entries(next).map(([key, state]) => [key, keep(old[key], state) ? { ...old[key], ...(state.optionId ? { optionId: state.optionId } : {}) } : state]))
        for (const [key, state] of Object.entries(old)) if (state.path && item.shots[key]?.path !== state.path) stale.push(state.path)
        if (was.get(before.options[0].id) !== now.get(after.options[0].id)) { item.flatRef = undefined; item.flatBox = undefined }
        item.awaiting = undefined
        item.composeError = undefined
        count += 1
      })
    }
    if (!count) throw new Error(input?.id ? '这个商品已经删掉了，或者还没看完图' : '没有等着确认的商品')
    await Promise.all(stale.map((path) => rm(path, { force: true }).catch(() => undefined)))
    for (const id of ids) rememberJobMember(`brand:${id}`)
    kick()
    // 图都留着、只改了名字或礼盒：重新排版就行
    for (const id of ids) {
      const item = await readItem(id)
      if (item && !item.awaiting && !active.has(id) && !needsWork(item) && item.outputs.length) await compose(id)
    }
    return { count }
  },

  /** 重做：不给 key 就是把失败的都重来；给了 key 就只重出这一张（会再扣一张图的点） */
  async retry(input: { id: string; key?: string }) {
    if (active.has(input?.id)) throw new Error('这个商品还在出图，等它做完再重做')
    const item = await patchItem(input?.id, (entry) => {
      entry.copyError = undefined
      entry.composeError = undefined
      for (const [key, state] of Object.entries(entry.shots)) {
        if (input.key ? key === input.key : state.status === 'failed') entry.shots[key] = freshShot(state)
      }
    })
    if (!item) throw new Error('这个商品已经删掉了')
    rememberJobMember(`brand:${item.id}`)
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
      entry.shots[key] = { status: 'pending', shot: 'cover', templateId: input.templateId, ...(isMultiLineup(entry.lineup) ? { optionId: lineupOf(entry).options[0].id } : {}) }
    })
    if (!item) throw new Error('这个商品已经删掉了')
    rememberJobMember(`brand:${item.id}`)
    kick()
    return withStatus(item)
  },

  /** 选哪张首图当第一张；详情参数卡跟着换 */
  async setCover(input: { id: string; key: string }) {
    if (active.has(input?.id)) throw new Error('这个商品还在出图，等它做完再换')
    const item = await patchItem(input?.id, (entry) => {
      const picked = entry.shots[input.key]
      if (picked?.shot !== 'cover' || picked.status !== 'done') return
      if (isHeldShot(picked)) throw new Error('这张没过核对，看过没问题先点「我看过，可以用」')
      const { [input.key]: first, ...rest } = entry.shots
      entry.shots = { [input.key]: first, ...rest }
    })
    if (!item) throw new Error('这个商品已经删掉了')
    await compose(item.id)
    return withStatus(await mustRead(item.id))
  },

  async get(id: string) {
    const item = await readItem(id)
    return item ? withStatus(item) : null
  },

  /** 被拦下的图，人看过说可以用（accepted = false 再拦回去） */
  async acceptShot(input: { id: string; key: string; accepted?: boolean }) {
    if (active.has(input?.id)) throw new Error('这个商品还在出图，等它做完再点')
    const item = await patchItem(input?.id, (entry) => {
      const state = entry.shots[input.key]
      if (state?.status !== 'done') throw new Error('这张图还没做好')
      if (input.accepted === false) delete state.accepted
      else state.accepted = true
      entry.composeError = undefined
    })
    if (!item) throw new Error('这个商品已经删掉了')
    await compose(item.id)
    return withStatus(await mustRead(item.id))
  },

  /** 不要这张；首图至少留一张 */
  async skipShot(input: { id: string; key: string }) {
    if (active.has(input?.id)) throw new Error('这个商品还在出图，等它做完再点')
    let path: string | undefined
    const item = await patchItem(input?.id, (entry) => {
      const state = entry.shots[input.key]
      if (!state) return
      if (state.shot === 'cover' && Object.values(entry.shots).filter((other) => other.shot === 'cover').length < 2) throw new Error('首图至少留一张，可以点「重做这张」')
      path = state.path
      delete entry.shots[input.key]
      entry.composeError = undefined
    })
    if (!item) throw new Error('这个商品已经删掉了')
    await compose(item.id)
    if (path) await rm(path, { force: true }).catch(() => undefined)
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
      if (!item?.draftId || active.has(id) || !withStatus(item).ready) continue
      const usable = usableOutputs(item)
      const main = usable.filter((output) => output.kind === 'main')
      const spare = main.filter((output) => output.key.startsWith('cover:')).slice(1)
      const paths = (outputs: BrandOutput[]) => outputs.map((output) => output.path)
      await deps.applyToDraft({ id: item.draftId, main: paths(main.filter((output) => !spare.includes(output)).slice(0, BRAND_LIVE_MAX_MAIN)), description: paths(usable.filter((output) => output.kind === 'detail')), spare: paths(spare), skuImages: brandSpecImages(item.lineup, usable) })
      await patchItem(id, (entry) => {
        entry.appliedAt = deps.now()
      })
      count += 1
    }
    if (!count) throw new Error('选中的商品没有上架草稿，或者首图还没过核对')
    return { count }
  },

  /** 店铺里正在卖的商品；换过图的标出来 */
  async liveProducts(shopKey: string) {
    const shop = await liveShop(shopKey)
    const result = await deps.seller.list(shop)
    const saved = (await backups.read()).products
    return { total: result.total, rows: result.rows.map((row) => ({ ...row, swapped: Boolean(saved[liveKey({ shopKey, productId: row.productId })] && !saved[liveKey({ shopKey, productId: row.productId })].restoredAt) })) }
  },
  async liveShops() {
    return (await deps.shops()).filter((shop) => isShopMarket(shop.region))
  },

  /** 换到店铺：排队一个一个提交，只改主图和详情 */
  async swapLive(input: { ids: string[]; keepOld?: boolean }) {
    const seen = new Set<string>()
    const ids: string[] = []
    for (const id of input?.ids || []) {
      const item = await readItem(id)
      if (!item?.live || !withStatus(item).ready || active.has(id) || swapping(item) || seen.has(liveKey(item.live))) continue
      seen.add(liveKey(item.live))
      ids.push(id)
    }
    if (!ids.length) throw new Error('选中的商品里没有能换到店铺的：首图要先过核对，或者点「我看过，可以用」')
    const batch = randomUUID()
    for (const [index, id] of ids.entries()) await patchItem(id, (item) => {
      item.liveSwap = { status: 'queued', keepOld: input.keepOld !== false, at: deps.now() + index, batch }
    })
    kickLive()
    return { count: ids.length }
  },

  /** 换回原图：主图和详情都用换图前备份的 */
  async restoreLive(input: { shopKey: string; productId: string }) {
    const key = liveKey(input)
    const backup = (await backups.read()).products[key]
    if (!backup) throw new Error('这个商品没有备份，没换过图')
    if ((await store.read()).items.some((item) => item.live && liveKey(item.live) === key && swapping(item))) throw new Error('这个商品正在换图，等它换完再恢复')
    await deps.seller.session(await liveShop(input.shopKey), async (seller) => {
      await withShopLock(input.shopKey, () => seller.save({ productId: backup.productId, images: backup.images, description: backup.description }))
    })
    await backups.mutate((db) => {
      const saved = db.products[key]
      if (!saved) return
      saved.restoredAt = saved.updatedAt = deps.now()
      if (saved.swap) saved.swap.status = 'restored'
    })
    await store.mutate((db) => {
      for (const item of db.items) if (item.live && item.liveSwap && liveKey(item.live) === key) item.liveSwap = { ...item.liveSwap, status: 'restored', error: undefined, at: deps.now() }
    })
    return { ok: true as const }
  },

  /** 操作记录：换过图的每个商品。别的电脑换的只有备份，也要列出来 */
  async swapRecords(): Promise<BrandSwapRecord[]> {
    const saved = (await backups.read()).products
    const items = (await store.read()).items.filter((item) => item.live && item.liveSwap).sort((a, b) => b.liveSwap!.at - a.liveSwap!.at)
    const picture = (image?: BrandSellerImage) => (image?.url || (image?.uri ? sellerImageUrl(image.uri) : undefined))
    const out: BrandSwapRecord[] = []
    for (const [key, backup] of Object.entries(saved)) {
      const own = items.find((item) => liveKey(item.live!) === key && (backup.swap ? item.liveSwap!.batch === backup.swap.batch : item.liveSwap!.status !== 'failed'))
      const swap = own?.liveSwap || backup.swap
      const at = swap?.submittedAt || swap?.at || backup.at
      out.push({
        batch: swap?.batch || '', shopKey: backup.shopKey, productId: backup.productId, name: backup.name, at,
        beforeImage: picture(backup.images[0]), afterImage: backup.submitted[0] ? sellerImageUrl(backup.submitted[0]) : undefined,
        status: backup.restoredAt ? 'restored' : swap?.status || 'review',
        submittedAt: swap?.submittedAt || (swap?.status === 'review' || swap?.status === 'done' || !swap ? at : undefined),
        restoredAt: backup.restoredAt, error: own?.liveSwap?.error,
        canRestore: !backup.restoredAt && swap?.status !== 'queued' && swap?.status !== 'running',
      })
    }
    // 还没走到备份那一步的：排队中、提交前就发现换不了
    const listed = new Set(out.map((row) => `${row.shopKey}:${row.productId}:${row.batch}`))
    for (const item of items) {
      const live = item.live!
      const swap = item.liveSwap!
      if (swap.status === 'restored' || listed.has(`${liveKey(live)}:${swap.batch || ''}`)) continue
      out.push({ batch: swap.batch || '', shopKey: live.shopKey, productId: live.productId, name: item.name, at: swap.at, status: swap.status, error: swap.error, canRestore: false })
    }
    return out
  },

  /** 看审核结果：店铺里在售的第一张已经是新图，才算换好 */
  async checkLive() {
    const waiting = (await store.read()).items.filter((item) => item.live && item.liveSwap?.status === 'review')
    const saved = (await backups.read()).products
    let done = 0
    for (const shopKey of new Set(waiting.map((item) => item.live!.shopKey))) {
      await deps.seller.session(await liveShop(shopKey), async (seller) => {
        for (const item of waiting.filter((entry) => entry.live!.shopKey === shopKey)) {
          const product = await seller.read(item.live!.productId)
          const passed = sellable(product) && saved[liveKey(item.live!)]?.submitted[0] === product.images[0]?.uri
          if (passed) done += 1
          await patchItem(item.id, (entry) => {
            if (entry.liveSwap?.status === 'review') entry.liveSwap = { ...entry.liveSwap, status: passed ? 'done' : 'review', checkedAt: deps.now() }
          })
          if (passed) await noteSwap(item.live!, { ...item.liveSwap!, status: 'done' })
        }
      })
    }
    return { done, waiting: waiting.length - done }
  },

  /** 每个商品一个文件夹，重名自动加序号，不覆盖已有文件 */
  /** 做好的图：放进哪个文件夹、叫什么名字（电脑上复制过去，网页上打包下载） */
  async exportFiles(ids: string[]) {
    const files: Array<{ folder: string; name: string; path: string }> = []
    const used = new Set<string>()
    for (const id of ids || []) {
      const item = await readItem(id)
      if (!item?.outputs.length) continue
      const base = (item.name || item.copy?.name || 'product').replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 40).replace(/[. ]+$/, '') || 'product'
      let folder = base
      for (let n = 2; used.has(folder.toLowerCase()); n += 1) folder = `${base} ${n}`
      used.add(folder.toLowerCase())
      const index = { main: 0, detail: 0 }
      for (const output of item.outputs) {
        index[output.kind] += 1
        files.push({ folder, name: `${output.kind === 'main' ? '主图' : '详情'}-${String(index[output.kind]).padStart(2, '0')}.jpg`, path: output.path })
      }
    }
    if (!files.length) throw new Error('选中的商品还没有做好的图')
    return files
  },

  async exportTo(ids: string[], directory: string) {
    const files = await this.exportFiles(ids)
    const targets = new Map<string, string>()
    for (const file of files) {
      let target = targets.get(file.folder)
      if (!target) {
        target = join(directory, file.folder)
        for (let n = 2; existsSync(target); n += 1) target = join(directory, `${file.folder} ${n}`)
        await mkdir(target, { recursive: true })
        targets.set(file.folder, target)
      }
      await copyFile(file.path, join(target, file.name), constants.COPYFILE_EXCL)
    }
    return files.length
  },

  async remove(ids: string[]) {
    const gone = new Set((ids || []).filter((id) => /^[0-9a-f-]{36}$/i.test(id)))
    await store.mutate((db) => {
      if (db.items.some((item) => gone.has(item.id) && swapping(item))) throw new Error('有商品正在换到店铺，等它换完再删')
      db.items = db.items.filter((item) => !gone.has(item.id))
    })
    await Promise.all([...gone].map((id) => rm(itemDir(id), { recursive: true, force: true }).catch(() => undefined)))
    return { ok: true as const }
  },

  /** 启动时：出到一半的图标成失败让人点重试（可能已经扣过点，不自动重出）；还没开始的接着做 */
  async resume() {
    await store.mutate((db) => {
      for (const item of db.items) {
        if (item.liveSwap?.status === 'queued') item.liveSwap = { ...item.liveSwap, status: 'failed', error: '软件关掉了，这个还没换，点「换到店铺」再试' }
        if (item.liveSwap?.status === 'running') item.liveSwap = { ...item.liveSwap, status: 'failed', error: '软件关闭时正在提交，先到商家后台看一眼有没有换上' }
        for (const [key, state] of Object.entries(item.shots)) if (state.status === 'running') item.shots[key] = { ...state, status: 'failed', error: '软件关闭时正在出图，点重试再出一次' }
      }
    })
    kick()
    onAutomationBack(() => { kick(); kickLive() })
  },

  /** 测试用 */
  async idle() {
    while (workers.size) await Promise.all(workers)
    while (liveWorker) await liveWorker
  },
  /* 云同步（cloud-sync/storeBridge.ts） */
  async syncExport() {
    const db = await store.read()
    return structuredClone({ kit: db.kit, templates: db.templates, deleted: db.deleted || {}, backups: Object.values((await backups.read()).products) })
  },
  /** 只从这台电脑拿掉，不算删除 */
  async syncForget(id: string) {
    await store.mutate((db) => {
      db.templates = db.templates.filter((entry) => entry.id !== id)
    })
  },
  async syncApplyKit(kit: BrandKit) {
    const next: BrandKit = { ...emptyBrandKit(), ...kit }
    for (const key of ['wordmarkPath', 'logoPath', 'giftBoxPath'] as const) next[key] = await copyAsset(kit[key] || null, key.replace('Path', ''))
    await store.mutate((db) => {
      db.kit = next
    })
  },
  async syncApplyTemplate(template: BrandTemplate) {
    // 场景图放进自己的文件夹：删模板时会删图，不能删到同步的公共文件
    const scenePath = template.scenePath ? join(root(), 'scenes', `${template.id}${extname(template.scenePath).toLowerCase()}`) : undefined
    if (scenePath) {
      await mkdir(join(root(), 'scenes'), { recursive: true })
      await copyFile(template.scenePath!, scenePath)
    }
    await store.mutate((db) => {
      db.templates = [{ ...template, builtin: false, scenePath }, ...db.templates.filter((entry) => entry.id !== template.id)].sort((a, b) => b.createdAt - a.createdAt)
      if (db.deleted) delete db.deleted[template.id]
    })
  },
  async syncApplyBackup(backup: LiveBackup) {
    await backups.mutate((db) => {
      const key = liveKey(backup)
      db.products[key] = { ...backup, raw: db.products[key]?.raw }
    })
  },
  resetCache() {
    store.resetCache()
    backups.resetCache()
  },
}
