/**
 * 一键上新（主进程）：按商品一段一段跑 —— 建档 → 商品图（批量做图那一套，做完等你看图；服务器上用上架助手）→ 等你挑图（打开了才停）→ 各国标题详情
 * → 各国详情长图（程序排版）→ 视频（tk创意室 / 图生视频）→ 审核收件箱 → 发布（上架商品、按时间表发视频，见 publish.ts）。
 * 同一时间只跑一段，跑完一段存一次盘；重启软件后接着跑。做图、视频两段只建任务，靠轮询等结果；发布段也靠轮询往前推。
 */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { chatImageInput as imageInput } from '../../lib/chatImage'
import { getAppPaths } from '../../lib/paths'
import { rememberJobMember, withJobMember } from '../../lib/teamMember'
import { cloneRepo } from '../clone/repo'
import { generateChatCompletion } from '../clone/unifiedChat'
import { productsRepo } from '../products/repo'
import { tiktokListingService } from '../tiktok-listing/service'
import type { tiktokCreativeStudioService } from '../tiktok-creative-studio/service'
import { livePhotoService } from '../live-photo/service'
import { createJsonStore } from '../content-hub/stores'
import type { BrandItemView } from '../../../shared/brandTemplates'
import {
  LAUNCH_MAX_ITEMS,
  LAUNCH_MAX_PHOTOS,
  LAUNCH_PICK_WAIT_MS,
  LAUNCH_STAGES,
  defaultLaunchPick,
  hasLaunchTargets,
  isLaunchPublishMode,
  launchPickPool,
  longImagePictures,
  normalizeLaunchJob,
  normalizeLaunchTargets,
  parseLaunchDetail,
  type LaunchDetailCopy,
  buildLaunchCopyPrompt,
  copyBannedWords,
  freshStages,
  launchMotionAt,
  launchVideoStyleAt,
  isLaunchMarket,
  jobStatus,
  launchListingError,
  nextStage,
  normalizeLaunchOptions,
  parseLaunchCopy,
  resetFromStage,
  skipStage,
  videoReferenceImages,
  LAUNCH_VIDEO_ENGINES,
  type LaunchCreateInput,
  type LaunchVideoEngine,
  type LaunchItem,
  type LaunchJob,
  type LaunchMarket,
  type LaunchStage,
  type LaunchStageStatus,
} from '../../../shared/productLaunch'
import { listingPrice } from '../../../shared/listingDraft'
import { SHOP_MARKET_CODES, homeMarket, isShopMarket, shopMarket, type ShopMarket } from '../../../shared/shopMarket'
import { brandPictures, brandProgress, keepBrandPictures, orderBrandImages, redoBrandImages, type LaunchBrand } from './brandImages'
import { findSameProduct, groupLaunchPhotos, type GroupPhotosDeps } from './groupPhotos'
import { renderLongImage, type LongStyle } from './longImage'
import { advanceLaunchPublish, launchNeedsPublish, launchPublishPlan, planLaunchPublish, readPublishSettings, resumeLaunchAccount, savePublishSettings, type LaunchPublishSettings } from './publish'
import { mayStartJob, onAutomationBack } from '../../lib/teamGate'

/** costs：每款的成本，只在这里存，不放进 job（没有「看利润」权限的成员也能看上新记录） */
type LaunchDb = { schemaVersion: 1; jobs: LaunchJob[]; costs?: Record<string, number> }
const store = createJsonStore<LaunchDb>('product-launch.json', () => ({ schemaVersion: 1, jobs: [] }), (db) => ({
  schemaVersion: 1,
  jobs: Array.isArray(db?.jobs) ? db.jobs.map(normalizeLaunchJob) : [],
  costs: db?.costs && typeof db.costs === 'object' ? db.costs : {},
}))

const POLL_MS = 15_000

const text = (value: unknown) => String(value ?? '').trim()
const messageOf = (error: unknown, fallback: string) => text((error as Error)?.message || error) || fallback

type Deps = {
  now: () => number
  credentials: () => Promise<any>
  chat: typeof generateChatCompletion
  products: Pick<typeof productsRepo, 'list' | 'upsert'>
  listing: Pick<typeof tiktokListingService, 'createOrUpdate' | 'generate'>
  creative: Pick<typeof tiktokCreativeStudioService, 'createFromReference' | 'getTask' | 'listAccounts'>
  livePhoto: Pick<typeof livePhotoService, 'createFromReference' | 'get'>
  syncInbox: () => Promise<unknown>
  /** 批量做图：照实拍图画、逐张核对 */
  brand: LaunchBrand
  /** 上架设置里的定价公式 */
  pricing: (market: ShopMarket) => Promise<Parameters<typeof listingPrice>[1]>
  sameProduct: GroupPhotosDeps['sameProduct']
}
const defaultDeps: Deps = {
  now: () => Date.now(),
  credentials: () => cloneRepo.getCredentials(),
  chat: generateChatCompletion,
  products: productsRepo,
  listing: tiktokListingService,
  // tk创意室 和审核收件箱按需加载：服务器引擎里不用它们（网页只能用图生视频，成片由引擎发到作品库）
  creative: {
    createFromReference: async (input) => (await import('../tiktok-creative-studio/service')).tiktokCreativeStudioService.createFromReference(input),
    getTask: async (id) => (await import('../tiktok-creative-studio/service')).tiktokCreativeStudioService.getTask(id),
    listAccounts: async () => (await import('../tiktok-creative-studio/service')).tiktokCreativeStudioService.listAccounts(),
  },
  livePhoto: livePhotoService,
  syncInbox: async () => {
    const [{ contentIndex }, { reviewInbox }] = await Promise.all([import('../content-hub/contentIndex'), import('../content-hub/reviewInbox')])
    contentIndex.invalidate()
    return await reviewInbox.sync()
  },
  brand: {
    state: async () => (await import('../brand-templates/service')).brandTemplatesService.state(),
    get: async (id) => (await import('../brand-templates/service')).brandTemplatesService.get(id),
    create: async (input) => (await import('../brand-templates/service')).brandTemplatesService.create(input),
    retry: async (input) => (await import('../brand-templates/service')).brandTemplatesService.retry(input),
  },
  pricing: async (market) => (await (await import('../listing-drafts/service')).listingDraftsService.settings()).pricings[market],
  sameProduct: findSameProduct,
}
let deps: Deps = defaultDeps
export function setProductLaunchTestDependencies(next: Partial<Deps>) {
  deps = { ...defaultDeps, ...next }
}

/** 这台机器能用的出视频方式：电脑端两种都行；服务器引擎没有 TikTok 创意账号，只能图生视频 */
let videoEngines: LaunchVideoEngine[] = [...LAUNCH_VIDEO_ENGINES]
/** 自动发（上架商品、发视频）要用电脑上的店铺登录和发布账号：服务器引擎上不能用 */
let publishSupported = true
/** 做图用批量做图那一套（要电脑上的图片风格）；服务器引擎上没有，沿用上架助手 */
let brandImages = true
/** 服务器引擎用：只开放图生视频；成片进作品库 / 审核收件箱的方式换成引擎自己的同步 */
export function configureProductLaunch(input: { videoEngines?: LaunchVideoEngine[]; syncInbox?: () => Promise<unknown>; publish?: boolean; brandImages?: boolean }) {
  if (input.videoEngines?.length) videoEngines = [...input.videoEngines]
  if (input.publish === false) publishSupported = false
  if (input.brandImages !== undefined) brandImages = input.brandImages
  if (input.syncInbox) {
    defaultDeps.syncInbox = input.syncInbox
    deps = { ...deps, syncInbox: input.syncInbox }
  }
}

/* ------------------------------------------------------------------ 每一段 */

function productImage(product: Awaited<ReturnType<typeof productsRepo.list>>[number]) {
  const images = product.images || []
  return [product.coverImagePath, images.find((image) => image.isCover)?.filePath, ...images.map((image) => image.filePath), product.canonicalSourcePath]
    .map(text)
    .find((path) => path && existsSync(path)) || ''
}

function listingLanguage(markets: LaunchMarket[]) {
  return markets[0] === 'VN' ? 'vi-VN' : 'en-US'
}

function skuFor(item: LaunchItem) {
  const base = item.productName.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 24)
  return `${base || 'SKU'}-${(item.productId || item.id).slice(0, 6)}`.toUpperCase()
}

async function runProduct(item: LaunchItem) {
  if (item.source === 'library') {
    const product = (await deps.products.list()).find((entry) => entry.id === item.productId)
    if (!product) throw new Error('商品已经被删了')
    const image = productImage(product)
    if (!image) throw new Error('这个商品还没有图片，先到我的款式里加一张')
    item.productName = product.name
    item.category = text(product.type) || item.category
    item.sourceImagePath = image
    return
  }
  const photos = (item.sourceImages?.length ? item.sourceImages : [item.sourceImagePath]).filter((path) => existsSync(path))
  if (!photos.length) throw new Error('找不到上传的图片，可能被移动或删除了')
  item.sourceImagePath = photos[0]
  const at = deps.now()
  const saved = await deps.products.upsert({
    ...(item.productId ? { id: item.productId } : {}),
    name: item.productName,
    type: item.category || 'general',
    remark: item.sellingPoints ? `卖点：${item.sellingPoints}` : undefined,
    images: await Promise.all(photos.map(async (path, index) => ({ id: randomUUID(), productId: item.productId || '', filePath: path, fileName: basename(path), fileSize: (await stat(path)).size, createdAt: at, updatedAt: at, isCover: index === 0 }))),
    coverImagePath: item.sourceImagePath,
    livePhotoReferenceImagePath: item.sourceImagePath,
  } as any)
  item.productId = saved.id
  item.sourceImagePath = productImage(saved) || item.sourceImagePath
}

/** 旧的做图：服务器引擎上用，只看一张图，不逐张核对 */
async function runImages(job: LaunchJob, item: LaunchItem) {
  const saved = await deps.listing.createOrUpdate({
    ...(item.listingId ? { id: item.listingId } : {}),
    sourceImagePath: item.sourceImagePath,
    referenceImagePaths: [],
    category: item.category || 'general',
    sku: skuFor(item),
    localDisplayPrice: item.price || '-',
    titleLanguage: listingLanguage(job.markets),
  })
  item.listingId = saved.id
  const result = await deps.listing.generate({ id: saved.id })
  if (result.generationStatus !== 'done') throw new Error(text(result.generationError) || '出图失败')
  item.images = result.listingImages.map((image) => image.filePath).filter(Boolean)
  if (!item.images.length) throw new Error('出图失败：没有拿到图片')
}

/** 价格只有一个，是主要国家的钱；别的国家币种不同，不写 */
const shownPrice = (job: LaunchJob, item: LaunchItem, market: LaunchMarket) => (market === homeMarket(job.markets) ? item.price : undefined)
/** 做图时已经排好的详情图，只给图上那种语言的国家用 */
const brandDetailFor = (item: LaunchItem, market: LaunchMarket) => (market === (item.brandMarket || 'VN') && item.brandDetail?.length ? item.brandDetail : null)

async function runCopy(job: LaunchJob, item: LaunchItem, update: (done: number) => Promise<void>) {
  const credentials = await deps.credentials()
  const images = (await Promise.all([item.sourceImagePath, item.images[0]].filter(Boolean).map(imageInput))).filter((image): image is NonNullable<typeof image> => Boolean(image))
  let done = 0
  for (const market of job.markets) {
    if (item.copy[market]?.titles.length) {
      done += 1
      continue
    }
    const write = async (avoid?: string[]) => {
      const result = await deps.chat({
        credentials,
        system: 'You write e-commerce listings. Reply with JSON only.',
        prompt: buildLaunchCopyPrompt({ market, productName: item.productName, category: item.category, price: shownPrice(job, item, market), sellingPoints: await sellerNotes(item), titleCount: job.options.titleCount, avoid, detail: job.options.detail }),
        images,
        timeoutMs: 120_000,
      })
      return parseLaunchCopy(text((result as { content?: unknown }).content), job.options.titleCount)
    }
    // 命中违禁词就带着这些词重写一次；还有就留着标出来给人看
    let copy = await write()
    const hits = copyBannedWords(copy, market)
    if (hits.length) {
      const rewritten = await write(hits).catch(() => null)
      if (rewritten) copy = rewritten
    }
    item.copy[market] = { ...copy, flags: copyBannedWords(copy, market) }
    done += 1
    await update(done)
  }
}

/** 卖家写的资料：上新时填的卖点 + 商品档案备注（长图的尺寸材质只从这里抄） */
async function sellerNotes(item: LaunchItem) {
  const remark = item.productId ? text((await deps.products.list()).find((entry) => entry.id === item.productId)?.remark) : ''
  const parts = [text(item.sellingPoints), remark.replace(/^卖点：/, '')].filter(Boolean)
  return Array.from(new Set(parts)).join('；') || undefined
}

/** 长图上的字没写出来（旧任务、AI 漏了）：单独补一次 */
async function detailCopy(job: LaunchJob, item: LaunchItem, market: LaunchMarket): Promise<LaunchDetailCopy> {
  const known = item.copy[market]?.detail
  if (known) return known
  const images = (await Promise.all([item.sourceImagePath, item.images[0]].filter(Boolean).map(imageInput))).filter((image): image is NonNullable<typeof image> => Boolean(image))
  const result = await deps.chat({
    credentials: await deps.credentials(),
    system: 'You write e-commerce listings. Reply with JSON only.',
    prompt: buildLaunchCopyPrompt({ market, productName: item.productName, category: item.category, price: shownPrice(job, item, market), sellingPoints: await sellerNotes(item), titleCount: 1, detail: true }),
    images,
    timeoutMs: 120_000,
  })
  const raw = text((result as { content?: unknown }).content).replace(/^```(?:json)?|```$/g, '')
  const match = raw.match(/\{[\s\S]*\}/)
  const detail = parseLaunchDetail(match ? (JSON.parse(match[0]) as { detail?: unknown }).detail : null)
  if (!detail) throw new Error('长图上的字没写出来，点重试再来一次')
  if (item.copy[market]) item.copy[market]!.detail = detail
  return detail
}

const longDir = (itemId: string) => join(getAppPaths().dataDir, 'product-launch', itemId, 'long')

/** 各国详情长图：图用商品图（挑过就用挑的），字程序排版；做图时排过的国家直接用那套 */
async function runDetail(job: LaunchJob, item: LaunchItem, update: (done: number) => Promise<void>, style?: LongStyle) {
  const pictures = longImagePictures(item)
  if (!pictures.hero) throw new Error('没有能放进长图的商品图')
  item.longImages ??= {}
  let done = 0
  for (const market of job.markets) {
    const ready = brandDetailFor(item, market)
    if (ready) {
      item.longImages[market] = { path: ready[0], slices: ready }
      done += 1
      await update(done)
      continue
    }
    if (!item.copy[market]) continue
    const copy = await detailCopy(job, item, market)
    const output = join(longDir(item.id), `${market}-${deps.now()}.jpg`)
    const result = await renderLongImage({ market, copy, hero: pictures.hero, details: pictures.details, output, style })
    item.longImages[market] = { path: result.path, slices: result.slices }
    done += 1
    await update(done)
  }
}

/** tk创意室 按路径去重：同一张图要出几条，就复制几份不同名字的文件 */
async function distinctReferences(itemId: string, paths: string[]) {
  const seen = new Set<string>()
  const out: string[] = []
  for (const [index, path] of paths.entries()) {
    if (!seen.has(path)) {
      seen.add(path)
      out.push(path)
      continue
    }
    const dir = join(getAppPaths().dataDir, 'product-launch', itemId)
    await mkdir(dir, { recursive: true })
    const copy = join(dir, `video-ref-${index + 1}${extname(path) || '.png'}`)
    await copyFile(path, copy)
    out.push(copy)
  }
  return out
}

/** 视频任务已经建好、在等结果 */
const hasVideoTask = (item: LaunchItem) => Boolean(item.creativeTaskId || item.livePhotoIds?.length)

async function startVideos(job: LaunchJob, item: LaunchItem) {
  if (job.options.videoEngine === 'livePhoto') return await startLivePhotos(job, item)
  const { accounts } = await deps.creative.listAccounts()
  if (!accounts.some((account) => account.enabled && account.state !== 'disabled' && account.state !== 'expired')) {
    throw new Error('还没有可用的 TikTok 创意账号，先到「智能出片 → tk创意室」添加账号')
  }
  if (!item.productId) throw new Error('商品还没建档')
  const references = await distinctReferences(item.id, videoReferenceImages(item, job.options.videoCount))
  if (!references.length) throw new Error('没有可以做视频的图片')
  const styles = references.map((_, index) => launchVideoStyleAt(index))
  const task = await deps.creative.createFromReference({ referenceImagePaths: references, productId: item.productId, shotPromptSuffixes: styles.map((style) => style.prompt) })
  item.creativeTaskId = task.id
  item.videos = task.shots.map((shot, index) => ({ shotId: shot.shotId, style: styles[index]?.key, status: 'running' as const }))
}

/** 图生视频：一张参考图一条，运镜按 推近 / 拉远 / 轻晃 轮流 */
async function startLivePhotos(job: LaunchJob, item: LaunchItem) {
  if (!item.productId) throw new Error('商品还没建档')
  const references = await distinctReferences(item.id, videoReferenceImages(item, job.options.videoCount))
  if (!references.length) throw new Error('没有可以做视频的图片')
  item.livePhotoIds = []
  item.videos = []
  for (const [index, path] of references.entries()) {
    const motion = launchMotionAt(index)
    const created = await deps.livePhoto.createFromReference({ productId: item.productId, referenceImagePaths: [path], motionTemplate: motion })
    const entry = (Array.isArray(created) ? created[0] : created) as { id?: string } | undefined
    if (!entry?.id) throw new Error('图生视频没有建好任务')
    item.livePhotoIds.push(entry.id)
    item.videos.push({ shotId: entry.id, style: motion, status: 'running' })
  }
}

/** 图生视频条目算好没有：和审核收件箱同一个判断（打包完成且有视频文件） */
function livePhotoState(entry: any): { status: 'running' | 'done' | 'failed'; path?: string; error?: string } {
  if (!entry) return { status: 'failed', error: '图生视频条目被删了' }
  const path = [entry.subtitleOutputPath, entry.previewVideoPath, entry.livePhotoVideoPath, entry.motionVideoPath].map(text).find((value) => value && existsSync(value))
  if (entry.packagingStatus === 'completed' && path) return { status: 'done', path }
  if (entry.packagingStatus === 'failed' || /^failed/.test(text(entry.autoFlowStatus?.status)) || (text(entry.error) && !path)) return { status: 'failed', error: text(entry.error) || '生成失败' }
  return { status: 'running' }
}

/** 看一眼视频任务；全部有结果返回 true */
async function checkVideos(item: LaunchItem) {
  if (item.livePhotoIds?.length) {
    const styleOf = new Map(item.videos.map((video) => [video.shotId, video.style]))
    item.videos = []
    for (const id of item.livePhotoIds) item.videos.push({ shotId: id, style: styleOf.get(id), ...livePhotoState(await deps.livePhoto.get(id)) })
    return videoOutcome(item)
  }
  if (!item.creativeTaskId) return { finished: true, error: '视频任务丢了，请重跑这一步' }
  const task = await deps.creative.getTask(item.creativeTaskId)
  if (!task) return { finished: true, error: '视频任务被删了，请重跑这一步' }
  const styleOf = new Map(item.videos.map((video) => [video.shotId, video.style]))
  item.videos = task.shots.map((shot) => {
    const style = styleOf.get(shot.shotId)
    if (shot.status === 'completed' && shot.resultVideoPath) return { shotId: shot.shotId, style, path: shot.subtitleVideoPath || shot.resultVideoPath, status: 'done' as const }
    if (shot.status === 'failed') return { shotId: shot.shotId, style, status: 'failed' as const, error: text(shot.lastError) || '生成失败' }
    if (shot.status === 'requires_manual') return { shotId: shot.shotId, style, status: 'failed' as const, error: '需要到 tk创意室 手动处理' }
    return { shotId: shot.shotId, style, status: 'running' as const }
  })
  return videoOutcome(item)
}

function videoOutcome(item: LaunchItem) {
  const finished = item.videos.every((video) => video.status !== 'running')
  const ok = item.videos.filter((video) => video.status === 'done').length
  return { finished, error: finished && !ok ? item.videos.find((video) => video.error)?.error || '视频全部失败了' : '' }
}

/* ------------------------------------------------------------------ 调度 */

async function patchItem(jobId: string, itemId: string, fn: (item: LaunchItem, job: LaunchJob) => void) {
  await store.mutate((db) => {
    const job = db.jobs.find((entry) => entry.id === jobId)
    const item = job?.items.find((entry) => entry.id === itemId)
    if (!job || !item) return
    fn(item, job)
    job.updatedAt = deps.now()
  })
}

async function setStage(jobId: string, itemId: string, stage: LaunchStage, state: Partial<LaunchItem['stages'][LaunchStage]>, fields?: Partial<LaunchItem>) {
  await patchItem(jobId, itemId, (item) => {
    if (fields) Object.assign(item, fields)
    item.stages[stage] = { ...item.stages[stage], ...state, updatedAt: deps.now() }
    if (state.status && state.status !== 'failed') delete item.stages[stage].error
  })
}

async function runStage(job: LaunchJob, item: LaunchItem, stage: LaunchStage) {
  await setStage(job.id, item.id, stage, { status: 'running' })
  const work: LaunchItem = structuredClone(item)
  try {
    if (stage === 'product') await runProduct(work)
    if (stage === 'images' && brandImages) {
      const brandItemId = await orderBrandImages(deps.brand, job, work)
      // 要画几分钟，留在 running，轮询来收尾；别的商品接着跑
      await setStage(job.id, item.id, stage, { done: 0, total: 0 }, { brandItemId })
      schedulePoll(1_000)
      return
    }
    if (stage === 'images') await runImages(job, work)
    if (stage === 'pick') {
      // 已经挑过（或等太久了）就接着往下走；没挑就停下来等
      if (!work.pickedVideo?.length) {
        if (item.stages.pick.status === 'waiting' || (work.pickUntil && deps.now() >= work.pickUntil)) Object.assign(work, applyPick(job, work))
        else {
          await setStage(job.id, item.id, stage, { status: 'waiting' }, { pickUntil: deps.now() + LAUNCH_PICK_WAIT_MS })
          scheduleWait()
          return
        }
      }
    }
    if (stage === 'copy') {
      await setStage(job.id, item.id, stage, { done: 0, total: job.markets.length })
      await runCopy(job, work, async (done) => setStage(job.id, item.id, stage, { done }, { copy: work.copy }))
    }
    if (stage === 'detail') {
      // 标题详情跳过了，长图上没有字可排：这一步也算跳过，不能打勾
      if (!job.markets.some((market) => work.copy[market] || brandDetailFor(work, market))) {
        await setStage(job.id, item.id, stage, { status: 'skipped' })
        return
      }
      await setStage(job.id, item.id, stage, { done: 0, total: job.markets.length })
      await runDetail(job, work, async (done) => setStage(job.id, item.id, stage, { done }, { longImages: work.longImages, copy: work.copy }))
    }
    if (stage === 'publish') {
      work.publish = planLaunchPublish(job, work)
      await setStage(job.id, item.id, stage, { done: 0, total: work.publish.listings.length + work.publish.posts.length }, { publish: work.publish })
      schedulePublish(1_000)
      return
    }
    if (stage === 'videos') {
      await startVideos(job, work)
      // 视频要几分钟，留在 running，轮询来收尾
      await setStage(job.id, item.id, stage, { done: 0, total: work.videos.length }, { creativeTaskId: work.creativeTaskId, livePhotoIds: work.livePhotoIds, videos: work.videos })
      schedulePoll(1_000)
      return
    }
    if (stage === 'review') await deps.syncInbox()
    const { stages: _stages, ...fields } = work
    await setStage(job.id, item.id, stage, { status: 'done' }, fields)
  } catch (error) {
    const { stages: _stages, ...fields } = work
    await setStage(job.id, item.id, stage, { status: 'failed', error: messageOf(error, '这一步失败了') }, fields)
  }
}

/** 按挑的（或默认的）图定下来：做视频的、放进长图的 */
function applyPick(job: LaunchJob, item: LaunchItem, pick?: { video?: string[]; long?: string[] }) {
  const pool = new Set(launchPickPool(item))
  const fallback = defaultLaunchPick(item, job.options.videoCount)
  const video = (pick?.video || []).filter((path) => pool.has(path))
  const long = (pick?.long || []).filter((path) => pool.has(path))
  return { pickedVideo: video.length ? video : fallback.video, pickedLong: pick?.long ? long : fallback.long, pickUntil: undefined }
}

let looping: Promise<void> | null = null
/** 谁让做的：点数记到他头上（循环是大家共用的） */
const launchKey = (itemId: string) => `launch:${itemId}`

/** 换人登录后只做这个人自己点的；店主的留着，回来接着做 */
const mayStart = (job: LaunchJob, item: LaunchItem) => mayStartJob({ createdAt: job.createdAt, key: launchKey(item.id) })
const mayPublish = (job: LaunchJob, item: LaunchItem) => mayStart(job, item) && mayStartJob({ createdAt: job.createdAt, key: launchKey(item.id) }, ['publishOut', 'editShopProducts'])

async function pickWork() {
  const db = await store.read()
  const now = deps.now()
  for (const job of [...db.jobs].sort((a, b) => a.createdAt - b.createdAt)) {
    if (job.paused) continue
    for (const item of job.items) {
      if (!mayStart(job, item)) continue
      const stage = nextStage(item)
      if (!stage) continue
      const state = item.stages[stage]
      // 等挑图等过了 24 小时：按默认继续
      const expired = stage === 'pick' && state.status === 'waiting' && (!item.pickUntil || now >= item.pickUntil)
      if (state.status === 'pending' || expired) return { job: structuredClone(job), item: structuredClone(item), stage }
    }
  }
  return null
}

let waitTimer: ReturnType<typeof setTimeout> | null = null
/** 有在等挑图的：每分钟看一眼有没有等过期的 */
function scheduleWait() {
  if (waitTimer) return
  waitTimer = setTimeout(async () => {
    waitTimer = null
    const db = await store.read()
    const waiting = db.jobs.some((job) => job.items.some((item) => item.stages.pick?.status === 'waiting'))
    void kick()
    if (waiting) scheduleWait()
  }, 60_000)
  waitTimer.unref?.()
}

let publishTimer: ReturnType<typeof setTimeout> | null = null
let publishing: Promise<void> | null = null
function schedulePublish(delay = 60_000) {
  if (!publishSupported) return
  if (publishTimer) clearTimeout(publishTimer)
  publishTimer = setTimeout(() => {
    publishTimer = null
    void runPublishRound()
  }, delay)
  publishTimer.unref?.()
}

/** 发布这一步还在跑的商品，每分钟往前推一步 */
async function runPublishRound() {
  if (publishing) return await publishing
  publishing = (async () => {
    let waiting = false
    try {
      const db = await store.read()
      for (const job of db.jobs) {
        if (job.paused) {
          if (job.items.some((item) => item.stages.publish?.status === 'running')) waiting = true
          continue
        }
        for (const item of job.items) {
          if (item.stages.publish?.status !== 'running') continue
          if (!mayPublish(job, item)) { waiting = true; continue }
          const work = structuredClone(item)
          const finished = await advanceLaunchPublish(structuredClone(job), work, { costCny: db.costs?.[item.id] })
          const publish = work.publish!
          const settled = publish.listings.filter((entry) => ['draft', 'live', 'rejected', 'failed'].includes(entry.status)).length + publish.posts.filter((entry) => ['published', 'skipped', 'failed'].includes(entry.status)).length
          // 有店铺没上成：不能算完成，标成出错，页面上才有重跑的按钮
          const broken = finished ? launchListingError(publish) : ''
          await setStage(job.id, item.id, 'publish', broken ? { status: 'failed', error: broken, done: settled } : finished ? { status: 'done', done: settled } : { done: settled, total: publish.listings.length + publish.posts.length }, { publish })
          if (!finished) waiting = true
        }
      }
    } catch (error) {
      console.error('[product-launch] publish round failed', error)
      waiting = true
    } finally {
      publishing = null
    }
    if (waiting) schedulePublish()
  })()
  return await publishing
}

function kick() {
  looping ??= (async () => {
    try {
      for (let next = await pickWork(); next; next = await pickWork()) await withJobMember(launchKey(next.item.id), () => runStage(next!.job, next!.item, next!.stage))
    } catch (error) {
      console.error('[product-launch] loop failed', error)
    } finally {
      looping = null
    }
  })()
  return looping
}

let pollTimer: ReturnType<typeof setTimeout> | null = null
function schedulePoll(delay = POLL_MS) {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = setTimeout(() => {
    pollTimer = null
    void pollWork()
  }, delay)
}

const imagesDir = (itemId: string, at: number) => join(getAppPaths().dataDir, 'product-launch', itemId, `images-${at}`)

/** 图定下来了：拷一份，后面的步骤接着跑 */
async function settleImages(jobId: string, item: LaunchItem, from: LaunchStageStatus, view: BrandItemView) {
  const at = deps.now()
  const pictures = await keepBrandPictures(imagesDir(item.id, at), brandPictures(view))
  if (!pictures.images.length) throw new Error('没有能用的图，先把被拦下的图重做')
  let ok = false
  await patchItem(jobId, item.id, (entry) => {
    if (entry.stages.images.status !== from || entry.brandItemId !== view.id) return
    Object.assign(entry, pictures, { imagesAt: at })
    entry.stages.images = { status: 'done', done: entry.stages.images.total, total: entry.stages.images.total, updatedAt: at }
    ok = true
  })
  return ok
}

/** 看一眼在做的图：做完停下来等人看；选了「合格就直接提交」且首图过了核对就接着走 */
async function pollImages() {
  let waiting = false
  for (const job of (await store.read()).jobs) {
    for (const item of job.items) {
      if (item.stages.images.status !== 'running' || !item.brandItemId) continue
      try {
        const view = await deps.brand.get(item.brandItemId)
        const { state, error, done, total } = brandProgress(view)
        if (state === 'ready' && job.options.autoApprove) {
          if (await settleImages(job.id, item, 'running', view!)) void kick()
          continue
        }
        await patchItem(job.id, item.id, (entry) => {
          if (entry.stages.images.status !== 'running' || entry.brandItemId !== item.brandItemId) return
          // 先给页面看能用的几张；点了「可以，提交」才算数
          if (view && state !== 'running') entry.images = brandPictures(view).images
          entry.stages.images = { status: state === 'failed' ? 'failed' : state === 'running' ? 'running' : 'waiting', ...(error ? { error } : {}), done, total, updatedAt: deps.now() }
        })
        if (state === 'running') waiting = true
      } catch (error) {
        console.error('[product-launch] check images failed', error)
        waiting = true
      }
    }
  }
  return waiting
}

async function pollWork() {
  const images = await pollImages().catch((error) => {
    console.error('[product-launch] poll images failed', error)
    return true
  })
  if ((await pollVideos()) || images) schedulePoll()
}

async function pollVideos() {
  let waiting = false
  try {
    const db = await store.read()
    for (const job of db.jobs) {
      for (const item of job.items) {
        if (item.stages.videos.status !== 'running' || !hasVideoTask(item)) continue
        const work = structuredClone(item)
        const result = await checkVideos(work)
        const done = work.videos.filter((video) => video.status === 'done').length
        if (!result.finished) {
          waiting = true
          await setStage(job.id, item.id, 'videos', { done, total: work.videos.length }, { videos: work.videos })
        } else if (result.error) {
          await setStage(job.id, item.id, 'videos', { status: 'failed', error: result.error, done, total: work.videos.length }, { videos: work.videos })
        } else {
          await setStage(job.id, item.id, 'videos', { status: 'done', done, total: work.videos.length }, { videos: work.videos })
          void kick()
        }
      }
    }
  } catch (error) {
    console.error('[product-launch] poll failed', error)
    waiting = true
  }
  return waiting
}

/* ------------------------------------------------------------------ 对外 */

export const productLaunchService = {
  /** 页面用：这里能用哪些出视频方式 */
  async info() {
    return { videoEngines: [...videoEngines], brandImages }
  },

  /** 拖进来的照片按款分好组：起名、认品类、说哪张要重拍、店里有没有同款。只用一次 AI 看图 */
  async groupPhotos(input: { paths: string[] }) {
    return { groups: await groupLaunchPhotos(input?.paths, { credentials: deps.credentials, chat: deps.chat, sameProduct: deps.sameProduct }) }
  },

  /** 看过图，可以：接着写资料、上架。首图还被拦着不能过 */
  async approveImages(input: { jobId: string; itemId: string }) {
    const item = (await store.read()).jobs.find((entry) => entry.id === input?.jobId)?.items.find((entry) => entry.id === input?.itemId)
    if (item?.stages.images.status !== 'waiting' || !item.brandItemId) throw new Error('这个商品现在不在等你看图')
    const view = await deps.brand.get(item.brandItemId)
    const { state, error } = brandProgress(view)
    if (state === 'running') throw new Error('还有图在重做，等它做完再提交')
    if (state === 'failed') throw new Error(error)
    if (state !== 'ready') throw new Error('首图没过核对，先点「重做这张」，或者看过没问题点「我看过，可以用」')
    if (!(await settleImages(input.jobId, item, 'waiting', view!))) throw new Error('这个商品现在不在等你看图')
    rememberJobMember(launchKey(item.id))
    void kick()
    return await this.get(input.jobId)
  },

  /** 还有没做完的步骤（服务器引擎据此决定能不能退出） */
  async busy() {
    const db = await store.read()
    // 停在等挑图的不算（等人可能等一天）；发布这一步只在电脑端跑
    return db.jobs.some((job) => !job.paused && job.items.some((item) => {
      const stage = nextStage(item)
      return Boolean(stage && ['pending', 'running'].includes(item.stages[stage].status))
    }))
  },

  async list() {
    const db = await store.read()
    return [...db.jobs].sort((a, b) => b.createdAt - a.createdAt).map((job) => ({ ...job, status: jobStatus(job) }))
  },

  async get(id: string) {
    const job = (await store.read()).jobs.find((entry) => entry.id === id)
    return job ? { ...job, status: jobStatus(job) } : null
  },

  async create(input: LaunchCreateInput) {
    const markets = Array.from(new Set((input?.markets ?? []).filter(isLaunchMarket)))
    const options = normalizeLaunchOptions(input?.options)
    if (options.copy && !markets.length) throw new Error('至少选一个国家')
    if (!options.images && !options.copy && !options.videos) throw new Error('至少选一样要 AI 做的')
    if (options.videos && !videoEngines.includes(options.videoEngine)) throw new Error('网页版不能用 tk创意室 出视频（要用电脑上的 TikTok 创意账号），请改选图生视频，或到电脑端上新')
    const publishMode = isLaunchPublishMode(input?.publishMode) ? input.publishMode : 'draft'
    const targets = normalizeLaunchTargets(input?.targets, markets)
    if (!publishSupported && (publishMode !== 'draft' || hasLaunchTargets(targets))) throw new Error('自动发要用电脑上登录的店铺和发布账号，网页版只能先存草稿，请到电脑端设置自动发')
    for (const market of markets) if (targets[market]?.shopKey && !isShopMarket(market)) throw new Error(`现在能自动上架的国家是${SHOP_MARKET_CODES.map((code) => shopMarket(code).name).join('、')}，别的国家先不选店铺`)
    if (publishMode !== 'draft') {
      if (!options.videos && !Object.values(targets).some((target) => target?.shopKey)) throw new Error('自动发至少要做视频或选一个上架店铺')
      if (!Object.values(targets).some((target) => target?.shopKey || target?.accounts.length)) throw new Error('选了自动发，先在「发到哪里」给国家选店铺或 TikTok 账号')
      if (publishMode === 'auto' && !(await readPublishSettings()).autoAck) throw new Error('全自动要先确认风险')
    }
    const rawItems = Array.isArray(input?.items) ? input.items.slice(0, LAUNCH_MAX_ITEMS) : []
    const products = await deps.products.list()
    const at = deps.now()
    const items: LaunchItem[] = []
    const costs: Record<string, number> = {}
    const byCost = input?.pricing?.mode === 'cost'
    const pricing = byCost ? await deps.pricing(homeMarket(markets)) : null
    const samePrice = input?.pricing?.mode === 'fixed' ? text(input.pricing.price) : ''
    const stockOf = (value: unknown) => (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? undefined : Math.max(0, Math.min(99_999, Math.round(Number(value)))))
    const looks = Array.from(new Set((input?.looks || []).map(text).filter(Boolean))).slice(0, 12)
    for (const raw of rawItems) {
      const id = randomUUID()
      const cost = Number(raw.costCny)
      const costPrice = pricing && !text(raw.price) && Number.isFinite(cost) ? listingPrice(cost, pricing) : 0
      const price = text(raw.price) || samePrice || (costPrice ? String(costPrice) : '')
      const photos = Array.from(new Set((raw.imagePaths?.length ? raw.imagePaths : [raw.imagePath]).map(text).filter(Boolean))).slice(0, LAUNCH_MAX_PHOTOS)
      const stock = stockOf(raw.stock) ?? stockOf(input.stock)
      const base = { id, price: price || undefined, ...(costPrice ? { priceFrom: 'cost' as const } : {}), ...(stock === undefined ? {} : { stock }), ...(photos.length ? { sourceImages: photos } : {}), sellingPoints: text(raw.sellingPoints) || undefined, stages: freshStages(options, at, launchNeedsPublish({ publishMode, targets, markets })), images: [], copy: {}, videos: [] }
      if (raw.source === 'library') {
        const product = products.find((entry) => entry.id === raw.productId)
        if (!product) continue
        if (cost > 0) costs[id] = cost
        items.push({ ...base, source: 'library', productId: product.id, productName: product.name, category: text(product.type) || 'general', sourceImagePath: productImage(product) })
      } else {
        const [path] = photos
        if (!path) continue
        if (cost > 0) costs[id] = cost
        const name = text(raw.name) || basename(path, extname(path))
        items.push({ ...base, source: 'upload', productName: name.slice(0, 60), category: text(raw.category) || 'general', sourceImagePath: path })
      }
    }
    if (!items.length) throw new Error('先放一张商品白底图，或从我的款式选商品')
    const job: LaunchJob = {
      id: randomUUID(),
      title: items.length === 1 ? items[0].productName : `${items[0].productName} 等 ${items.length} 个商品`,
      markets,
      options,
      publishMode,
      ...(Object.keys(targets).length ? { targets } : {}),
      ...(looks.length ? { looks } : {}),
      items,
      createdAt: at,
      updatedAt: at,
    }
    await store.mutate((db) => {
      db.jobs.unshift(job)
      db.costs = { ...db.costs, ...costs }
    })
    for (const item of items) rememberJobMember(launchKey(item.id))
    // 这次选的发到哪记下来，下次新建带出来
    if (Object.keys(targets).length) {
      const saved = await readPublishSettings()
      await savePublishSettings({ targets: { ...saved.targets, ...targets } })
    }
    void kick()
    return { ...job, status: jobStatus(job) }
  },

  /** 挑图：video 按顺序是第几条视频用哪张；long 是放进详情长图的。都不给 = 用默认 */
  async pick(input: { jobId: string; itemId: string; video?: string[]; long?: string[] }) {
    let ok = false
    await patchItem(input.jobId, input.itemId, (item, job) => {
      if (item.stages.pick?.status !== 'waiting') return
      Object.assign(item, applyPick(job, item, input.video || input.long ? { video: input.video, long: input.long } : undefined))
      item.stages.pick = { status: 'done', updatedAt: deps.now() }
      ok = true
    })
    if (!ok) throw new Error('这个商品现在不在等挑图')
    void kick()
    return await this.get(input.jobId)
  },

  /** 改了长图上的字、或换一套样式，重新排这个国家的长图 */
  async rerenderLong(input: { jobId: string; itemId: string; market: LaunchMarket; detail?: LaunchDetailCopy; style?: LongStyle }) {
    const job = (await store.read()).jobs.find((entry) => entry.id === input.jobId)
    const item = job?.items.find((entry) => entry.id === input.itemId)
    if (!job || !item) throw new Error('上新记录不在了')
    if (!item.copy[input.market]) throw new Error('这个国家还没有标题详情')
    const work = structuredClone(item)
    if (input.detail) {
      const detail = parseLaunchDetail(input.detail)
      if (!detail) throw new Error('标题和至少两个卖点要写上')
      work.copy[input.market] = { ...work.copy[input.market]!, detail }
    }
    const style: LongStyle = input.style === 'ink' ? 'ink' : 'paper'
    const pictures = longImagePictures(work)
    const output = join(longDir(item.id), `${input.market}-${deps.now()}.jpg`)
    const result = await renderLongImage({ market: input.market, copy: await detailCopy(job, work, input.market), hero: pictures.hero, details: pictures.details, output, style })
    await patchItem(input.jobId, input.itemId, (entry) => {
      entry.copy[input.market] = work.copy[input.market]
      entry.longImages = { ...(entry.longImages || {}), [input.market]: { path: result.path, slices: result.slices } }
    })
    return await this.get(input.jobId)
  },

  /* ---------- 自动发 ---------- */

  async publishSettings() {
    return { ...(await readPublishSettings()), supported: publishSupported }
  },

  async savePublishSettings(patch: Partial<LaunchPublishSettings>) {
    if (patch.targets) {
      const markets = Object.keys(patch.targets).filter(isLaunchMarket)
      patch = { ...patch, targets: normalizeLaunchTargets(patch.targets, markets) }
    }
    const saved = await savePublishSettings(patch)
    if (patch.paused === false) schedulePublish(1_000)
    return { ...saved, supported: publishSupported }
  },

  /** 发布计划页：账号未来 7 天的排期、每条视频和商品到哪一步了 */
  async publishPlan() {
    return await launchPublishPlan((await store.read()).jobs)
  },

  /** 全部暂停 / 恢复 */
  async setPublishPaused(input: { paused: boolean }) {
    return await this.savePublishSettings({ paused: Boolean(input?.paused) })
  },

  /** 恢复被停掉的号（连错两次自动停的，或者手动停的） */
  async resumeAccount(input: { uid: string }) {
    const uid = text(input?.uid)
    if (!uid) throw new Error('不认识的账号')
    await resumeLaunchAccount(uid)
    schedulePublish(1_000)
    return await this.publishPlan()
  },

  /** 立刻推一步（测试 / 用户点「刷新」） */
  async publishNow() {
    await runPublishRound()
    return await this.publishPlan()
  },

  async retry(input: { jobId: string; itemId: string; stage: LaunchStage }) {
    if (!LAUNCH_STAGES.includes(input.stage)) throw new Error('不认识的步骤')
    const before = (await store.read()).jobs.find((entry) => entry.id === input.jobId)?.items.find((entry) => entry.id === input.itemId)
    const redo = input.stage === 'images' && brandImages && before ? await redoBrandImages(deps.brand, before) : null
    await patchItem(input.jobId, input.itemId, (item, job) => {
      // 整套重做：旧的做图记录留着能看，但不再用
      if (redo === 'again' && item.brandItemId) {
        item.brandDropped = [...(item.brandDropped || []), item.brandItemId]
        item.brandItemId = undefined
      }
      const from = LAUNCH_STAGES.indexOf(input.stage)
      if (from <= LAUNCH_STAGES.indexOf('pick')) {
        item.pickedVideo = undefined
        item.pickedLong = undefined
        item.pickUntil = undefined
      }
      if (from <= LAUNCH_STAGES.indexOf('detail')) item.longImages = undefined
      if (input.stage === 'copy') item.copy = {}
      if (input.stage === 'videos') {
        item.creativeTaskId = undefined
        item.livePhotoIds = undefined
        item.videos = []
      }
      resetFromStage(item, input.stage, deps.now())
      // 之前跳过标题详情时长图也跟着跳过了：补写标题详情就一起补上
      if (input.stage === 'copy' && job.options.detail) item.stages.detail = { status: 'pending', updatedAt: deps.now() }
    })
    rememberJobMember(launchKey(input.itemId))
    void kick()
    return await this.get(input.jobId)
  },

  async skip(input: { jobId: string; itemId: string; stage: LaunchStage }) {
    let ok = false
    await patchItem(input.jobId, input.itemId, (item) => {
      ok = skipStage(item, input.stage, deps.now())
    })
    if (!ok) throw new Error('商品建档这一步不能跳过')
    void kick()
    return await this.get(input.jobId)
  },

  async setPaused(input: { jobId: string; paused: boolean }) {
    await store.mutate((db) => {
      const job = db.jobs.find((entry) => entry.id === input.jobId)
      if (job) job.paused = input.paused
    })
    if (!input.paused) void kick()
    return await this.get(input.jobId)
  },

  /** 只删上新记录；商品、图片、视频都留着 */
  async remove(id: string) {
    await store.mutate((db) => {
      for (const item of db.jobs.find((job) => job.id === id)?.items || []) delete db.costs?.[item.id]
      db.jobs = db.jobs.filter((job) => job.id !== id)
    })
    return { ok: true }
  },

  /** 启动时：做到一半的步骤重新排队；做图、视频已经下单的接着等，不重做不重复扣点 */
  async resume() {
    let polling = false
    let publish = false
    let waiting = false
    await store.mutate((db) => {
      for (const job of db.jobs) {
        for (const item of job.items) {
          for (const stage of LAUNCH_STAGES) {
            if (stage === 'pick' && item.stages[stage].status === 'waiting') waiting = true
            if (item.stages[stage].status !== 'running') continue
            if ((stage === 'videos' && hasVideoTask(item)) || (stage === 'images' && brandImages && item.brandItemId)) polling = true
            else if (stage === 'publish' && item.publish) publish = true
            else item.stages[stage] = { status: 'pending', updatedAt: deps.now() }
          }
        }
      }
    })
    if (polling) schedulePoll(5_000)
    if (publish) schedulePublish(30_000)
    if (waiting) scheduleWait()
    void kick()
    onAutomationBack(() => { void kick() })
  },

  /** 测试用：等当前这一轮跑完 */
  async idle() {
    while (looping) await looping
  },
  async pollNow() {
    await pollWork()
  },
  async publishRound() {
    await runPublishRound()
  },
  resetCache() {
    store.resetCache()
  },
}
