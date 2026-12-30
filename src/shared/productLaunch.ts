/**
 * 一键上新：一张白底图（或商品库里的商品）→ 商品图 → 各国标题和详情 → 带货视频 → 审核收件箱。
 * 这里放三端共用的类型、国家表、提示词和纯函数；跑流程在 src/main/modules/product-launch。
 * 做好以后按 publishMode 发：先存草稿 / 审核后自动发 / 全自动（发布在电脑端跑，见 product-launch/publish.ts）。
 */

import type { ShopMarket } from './shopMarket'
import { brandImagesPerProduct, type BrandCategory, type BrandShot } from './brandTemplates'

export const LAUNCH_MARKETS = [
  { code: 'VN', language: 'vi-VN', languageName: 'Vietnamese' },
  { code: 'TH', language: 'th-TH', languageName: 'Thai' },
  { code: 'ID', language: 'id-ID', languageName: 'Indonesian' },
  { code: 'MY', language: 'ms-MY', languageName: 'Malay' },
  { code: 'PH', language: 'en-PH', languageName: 'English (Philippines)' },
  { code: 'US', language: 'en-US', languageName: 'English (United States)' },
] as const
export type LaunchMarket = (typeof LAUNCH_MARKETS)[number]['code']
export const isLaunchMarket = (value: unknown): value is LaunchMarket => LAUNCH_MARKETS.some((item) => item.code === value)
export const launchMarketOf = (code: LaunchMarket) => LAUNCH_MARKETS.find((item) => item.code === code)!

/**
 * pick：出完商品图停下来等用户挑（打开「先让我挑」才有）；detail：排各国详情长图；
 * publish：上架商品、把视频排进发布计划（选了自动发或给国家配了店铺才有）
 */
export const LAUNCH_STAGES = ['product', 'images', 'pick', 'copy', 'detail', 'videos', 'review', 'publish'] as const
export type LaunchStage = (typeof LAUNCH_STAGES)[number]
/** waiting：在等用户（images = 等你看图，pick = 挑图） */
export type LaunchStageStatus = 'pending' | 'running' | 'waiting' | 'done' | 'failed' | 'skipped'
export type LaunchStageState = { status: LaunchStageStatus; error?: string; done?: number; total?: number; updatedAt: number }

/** 一款出哪些图：和「换图」同一套做图，首图出两张（一张备选），再加佩戴、手持、细节、礼盒 */
export const LAUNCH_BRAND_TEMPLATES = ['life']
export const LAUNCH_BRAND_SHOTS: BrandShot[] = ['cover', 'wear', 'hold', 'macro']
/** 核对没过会自动重画，每张最多一共画几次（估最多扣多少点用） */
const LAUNCH_MAX_DRAWS = 3
/** 一款最多几张照片、一次最多拖几张进来分组 */
export const LAUNCH_MAX_PHOTOS = 6
export const LAUNCH_GROUP_MAX_PHOTOS = 40

export const LAUNCH_MAX_VIDEOS = 5
export const LAUNCH_MAX_TITLES = 3
export const LAUNCH_MAX_ITEMS = 20
/** 旧的做图（服务器上用）：每款固定 5 张 */
export const LAUNCH_LISTING_IMAGES = 5
/** 挑图：多久不挑就按默认继续 */
export const LAUNCH_PICK_WAIT_MS = 24 * 3_600_000
/** 详情长图宽度；上架时按这个高度切片放进详情 */
export const LAUNCH_LONG_WIDTH = 750
export const LAUNCH_LONG_SLICE = 1000

/** 出视频用哪个：tk创意室（电脑上的 TikTok 创意账号）或 图生视频（AI 出视频，扣点） */
export const LAUNCH_VIDEO_ENGINES = ['creative', 'livePhoto'] as const
export type LaunchVideoEngine = (typeof LAUNCH_VIDEO_ENGINES)[number]

export type LaunchOptions = {
  images: boolean
  copy: boolean
  videos: boolean
  /** 每个商品几条视频 */
  videoCount: number
  videoEngine: LaunchVideoEngine
  /** 每个国家几个备选标题 */
  titleCount: number
  /** 每个国家排一张详情长图（要先写标题详情） */
  detail: boolean
  /** 出完商品图先停下来让用户挑哪几张做视频、放进长图 */
  pickRefs: boolean
  /** 合格就直接提交：首图过了核对就不停下来等人看 */
  autoApprove?: boolean
}

/** 价格：cost = 按成本和上架定价公式算（每款填 costCny），fixed = 都用这个价 */
export type LaunchPricing = { mode: 'cost' } | { mode: 'fixed'; price: string }

export type LaunchPhotoQuality = 'ok' | 'dark' | 'blurry' | 'small'
/** 拖进来的照片按款分好组 */
export type LaunchPhotoGroup = {
  paths: string[]
  name: string
  category: BrandCategory
  /** 看到了什么，例：银色 · 草莓、圆钻、雏菊 */
  note: string
  quality: LaunchPhotoQuality
  /** 店里已经有这一款 */
  sameProduct?: { shopKey: string; productId: string; title: string }
}

/** 一款有几种颜色 / 款式：每种一个规格、一张图 */
export type LaunchVariant = { id: string; name: string; nameVi: string; image?: string }

/** 详情长图上的字（AI 按这个国家的语言写，程序排版） */
export type LaunchDetailCopy = {
  headline: string
  subline: string
  points: Array<{ title: string; text: string }>
  /** 只从卖家写的资料里抄，没有就空 */
  specs: Array<{ label: string; value: string }>
  care: string
}

/** 违禁词检查后还剩的词；空数组 = 通过 */
export type LaunchCopy = { titles: string[]; description: string; flags?: string[]; detail?: LaunchDetailCopy }

/** 做好以后怎么发 */
export const LAUNCH_PUBLISH_MODES = ['draft', 'afterReview', 'auto'] as const
export type LaunchPublishMode = (typeof LAUNCH_PUBLISH_MODES)[number]
export const isLaunchPublishMode = (value: unknown): value is LaunchPublishMode => LAUNCH_PUBLISH_MODES.includes(value as LaunchPublishMode)

/** 每个国家：商品上架到哪个店，视频发到哪些 TikTok 账号 */
export type LaunchTarget = { shopKey?: string; shopName?: string; accounts: Array<{ uid: string; name: string }> }
export type LaunchTargets = Partial<Record<LaunchMarket, LaunchTarget>>

/** 一个商品在某个店的上架情况 */
export type LaunchListingState = {
  market: LaunchMarket
  shopKey: string
  shopName: string
  draftId?: string
  /** missing：资料不全，要人去补；draft：存成了店铺草稿；review：平台审核中；live：在售；rejected：没通过 */
  status: 'creating' | 'missing' | 'queued' | 'draft' | 'review' | 'live' | 'rejected' | 'failed'
  tiktokProductId?: string
  error?: string
  at: number
  /** 草稿里放的是哪一版图（对应 LaunchItem.imagesAt） */
  imagesAt?: number
}

/** 一条视频发到一个账号 */
export type LaunchPost = {
  key: string
  shotId: string
  /** 审核收件箱里的编号（livephoto:<id> / creative:<task>:<shot>） */
  ref: string
  market: LaunchMarket
  uid: string
  accountName: string
  /**
   * approval：等你在审核收件箱点通过；product：等商品审核通过；ready：可以排了；
   * scheduled：交给发布了（有 taskId、scheduleAt）；published：发出去了；skipped：没通过审核 / 被删；failed：出错
   */
  status: 'approval' | 'product' | 'ready' | 'scheduled' | 'published' | 'skipped' | 'failed'
  taskId?: string
  scheduleAt?: string
  error?: string
  at: number
}

export type LaunchItemPublish = { listings: LaunchListingState[]; posts: LaunchPost[] }

export type LaunchItem = {
  id: string
  source: 'upload' | 'library'
  productId?: string
  productName: string
  category: string
  sourceImagePath: string
  /** 这一款的全部实拍照片；第一张就是 sourceImagePath */
  sourceImages?: string[]
  /** 手填的、按成本算的都是主要国家的钱（homeMarket：有越南按越南，没有就第一个） */
  price?: string
  priceFrom?: 'cost'
  stock?: number
  sellingPoints?: string
  stages: Record<LaunchStage, LaunchStageState>
  listingId?: string
  images: string[]
  /** 做图记录（brandTemplates.get）；旧的做图没有 */
  brandItemId?: string
  /** 整套重做前的做图记录，不再用 */
  brandDropped?: string[]
  /** 做图带出来的详情图，字是 brandMarket 的语言，只给这个国家用 */
  brandDetail?: string[]
  /** 没写 = 越南 */
  brandMarket?: ShopMarket
  variants?: LaunchVariant[]
  /** 图是什么时候定下来的 */
  imagesAt?: number
  copy: Partial<Record<LaunchMarket, LaunchCopy>>
  creativeTaskId?: string
  /** 挑图：拿去做视频的图（按顺序，第几条视频用第几张）、放进详情长图的图；没挑就按默认 */
  pickedVideo?: string[]
  pickedLong?: string[]
  /** 等挑图等到什么时候，过了按默认继续 */
  pickUntil?: number
  /** 各国详情长图：整张和切好的几张 */
  longImages?: Partial<Record<LaunchMarket, { path: string; slices: string[] }>>
  publish?: LaunchItemPublish
  /** 图生视频：每条视频一个条目 id（和 videos[].shotId 一致） */
  livePhotoIds?: string[]
  videos: Array<{ shotId: string; style?: LaunchVideoStyle | LaunchMotionStyle; path?: string; status: 'running' | 'done' | 'failed'; error?: string }>
}

export type LaunchJobStatus = 'running' | 'waiting' | 'review' | 'done' | 'failed' | 'paused'

export type LaunchJob = {
  id: string
  title: string
  markets: LaunchMarket[]
  options: LaunchOptions
  publishMode: LaunchPublishMode
  /** 建任务时的国家对应店铺 / 账号（后来改设置不影响已经建好的） */
  targets?: LaunchTargets
  /** 首图只用这几种拍法；没有 = 轮着用 */
  looks?: string[]
  paused?: boolean
  items: LaunchItem[]
  createdAt: number
  updatedAt: number
}

export type LaunchCreateInput = {
  markets: LaunchMarket[]
  options: Partial<LaunchOptions>
  publishMode?: LaunchPublishMode
  targets?: LaunchTargets
  /** 首图拍法（LIFE_LOOKS 的编号）；空 = 轮着用 */
  looks?: string[]
  /** 不写 = 用每款自己的 price */
  pricing?: LaunchPricing
  /** 每款库存；不写 = 上架设置里的 */
  stock?: number
  items: Array<{
    source: 'upload' | 'library'
    productId?: string
    imagePath?: string
    /** 一款好几张照片（最多 6 张），最清楚的放第一张；写了就不看 imagePath */
    imagePaths?: string[]
    name?: string
    category?: string
    /** 这一款单独定价，优先于 pricing */
    price?: string
    /** 成本（人民币），pricing.mode = cost 时用；只在店主电脑上存，不会随记录返回 */
    costCny?: number
    stock?: number
    sellingPoints?: string
  }>
}

const clampInt = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(value))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

export function normalizeLaunchOptions(input: Partial<LaunchOptions> | undefined): LaunchOptions {
  return {
    images: input?.images !== false,
    copy: input?.copy !== false,
    videos: input?.videos !== false,
    videoCount: clampInt(input?.videoCount, 1, LAUNCH_MAX_VIDEOS, 3),
    videoEngine: input?.videoEngine === 'livePhoto' ? 'livePhoto' : 'creative',
    titleCount: clampInt(input?.titleCount, 1, LAUNCH_MAX_TITLES, 2),
    // 长图上的字和标题详情一起写，不写标题详情就没有长图
    detail: input?.detail !== false && input?.copy !== false,
    pickRefs: input?.pickRefs === true && input?.images !== false,
    autoApprove: input?.autoApprove === true,
  }
}

/** 只留选了的国家、有效的账号；店铺只有越南能自动上架 */
export function normalizeLaunchTargets(input: LaunchTargets | undefined, markets: LaunchMarket[]): LaunchTargets {
  const out: LaunchTargets = {}
  for (const market of markets) {
    const raw = input?.[market]
    if (!raw) continue
    const seen = new Set<string>()
    const accounts = (Array.isArray(raw.accounts) ? raw.accounts : [])
      .map((account) => ({ uid: String(account?.uid || '').trim(), name: String(account?.name || '').trim() }))
      .filter((account) => account.uid && !seen.has(account.uid) && seen.add(account.uid))
      .slice(0, 20)
    const shopKey = String(raw.shopKey || '').trim()
    if (!accounts.length && !shopKey) continue
    out[market] = { accounts, ...(shopKey ? { shopKey, shopName: String(raw.shopName || '').trim() || shopKey } : {}) }
  }
  return out
}

/** 有要发的地方（国家配了店铺或账号） */
export const hasLaunchTargets = (targets: LaunchTargets | undefined) => Object.values(targets || {}).some((target) => target && (target.shopKey || target.accounts.length))

/** classic = 旧的做图（网页在服务器上跑时）；giftBox = 图片风格里放了礼盒图 */
export type LaunchImageEngine = { classic?: boolean; giftBox?: boolean }
export const launchImagesPerProduct = ({ classic, giftBox = true }: LaunchImageEngine = {}) => (classic ? LAUNCH_LISTING_IMAGES : brandImagesPerProduct(LAUNCH_BRAND_TEMPLATES, LAUNCH_BRAND_SHOTS, giftBox))

/** 这次会做出多少东西（新建页右侧的「这次会做出」） */
export function launchSummary(input: { itemCount: number; markets: number; options: LaunchOptions } & LaunchImageEngine) {
  const { itemCount, markets, options } = input
  return {
    products: itemCount,
    images: options.images ? itemCount * launchImagesPerProduct(input) : 0,
    details: options.copy ? itemCount * markets : 0,
    titles: options.copy ? itemCount * markets * options.titleCount : 0,
    videos: options.videos ? itemCount * options.videoCount : 0,
    longImages: options.detail ? itemCount * markets : 0,
  }
}

export function freshStages(options: LaunchOptions, at: number, publish = false): Record<LaunchStage, LaunchStageState> {
  const off = (enabled: boolean): LaunchStageState => ({ status: enabled ? 'pending' : 'skipped', updatedAt: at })
  return {
    product: off(true),
    images: off(options.images),
    pick: off(options.pickRefs && options.images),
    copy: off(options.copy),
    detail: off(options.detail && options.copy),
    videos: off(options.videos),
    review: off(options.videos),
    publish: off(publish),
  }
}

/** 发布都有结果了，但有店铺没上成：返回原因；没有就是空 */
export function launchListingError(publish: LaunchItemPublish | undefined) {
  const failed = publish?.listings.find((entry) => entry.status === 'failed')
  return failed ? failed.error || '没发到店铺' : ''
}

/** 旧版存下来的任务没有新加的步骤：补成跳过，选项补默认；商品没上成却记成「完成」的改回出错 */
export function normalizeLaunchJob(job: LaunchJob): LaunchJob {
  const at = job.updatedAt || Date.now()
  const options = { ...job.options, detail: job.options?.detail === true, pickRefs: job.options?.pickRefs === true }
  const items = (job.items || []).map((item) => {
    const stages = { ...item.stages } as Record<LaunchStage, LaunchStageState>
    for (const stage of LAUNCH_STAGES) if (!stages[stage]) stages[stage] = { status: 'skipped', updatedAt: at }
    const broken = stages.publish.status === 'done' ? launchListingError(item.publish) : ''
    if (broken) stages.publish = { ...stages.publish, status: 'failed', error: broken }
    return { ...item, stages }
  })
  return { ...job, options, publishMode: isLaunchPublishMode(job.publishMode) ? job.publishMode : 'draft', items }
}

/** 下一步该跑哪一段；前面有失败就停（等用户重跑或跳过） */
export function nextStage(item: LaunchItem): LaunchStage | null {
  for (const stage of LAUNCH_STAGES) {
    const status = item.stages[stage].status
    if (status === 'failed') return null
    if (status === 'pending' || status === 'running' || status === 'waiting') return stage
  }
  return null
}

export function itemStatus(item: LaunchItem): 'running' | 'waiting' | 'review' | 'done' | 'failed' {
  const states = LAUNCH_STAGES.map((stage) => item.stages[stage])
  if (states.some((state) => state.status === 'failed')) return 'failed'
  if (states.some((state) => state.status === 'waiting')) return 'waiting'
  if (states.some((state) => state.status === 'pending' || state.status === 'running')) return 'running'
  return item.stages.review.status === 'done' ? 'review' : 'done'
}

export function jobStatus(job: LaunchJob): LaunchJobStatus {
  const statuses = job.items.map(itemStatus)
  if (statuses.includes('running')) return job.paused ? 'paused' : 'running'
  if (statuses.includes('waiting')) return 'waiting'
  if (statuses.includes('failed')) return 'failed'
  if (statuses.includes('review')) return 'review'
  return 'done'
}

export function jobCounts(job: LaunchJob) {
  const counts = { running: 0, waiting: 0, review: 0, done: 0, failed: 0 }
  for (const item of job.items) counts[itemStatus(item)] += 1
  return counts
}

/** 重跑某一段：它和后面没跳过的都重新排队 */
export function resetFromStage(item: LaunchItem, stage: LaunchStage, at: number) {
  const from = LAUNCH_STAGES.indexOf(stage)
  for (const key of LAUNCH_STAGES.slice(from)) {
    if (item.stages[key].status === 'skipped' && key !== stage) continue
    item.stages[key] = { status: 'pending', updatedAt: at }
  }
}

/** 跳过失败的一段，后面的接着跑。商品建档不能跳 */
export function skipStage(item: LaunchItem, stage: LaunchStage, at: number) {
  if (stage === 'product') return false
  item.stages[stage] = { status: 'skipped', updatedAt: at }
  // 不要这次做的图：后面用原来的照片，没看过的图不能跟着发出去
  if (stage === 'images') Object.assign(item, { images: [], brandDetail: undefined, variants: undefined, imagesAt: undefined })
  if (stage === 'videos') item.stages.review = { status: 'skipped', updatedAt: at }
  return true
}

/** 挑图的候选：商品图 + 原来的白底图（去重） */
export function launchPickPool(item: Pick<LaunchItem, 'images' | 'sourceImagePath'>) {
  return Array.from(new Set([...item.images, item.sourceImagePath].filter(Boolean)))
}

/** 默认挑法：前几张做视频，前两张放进长图 */
export function defaultLaunchPick(item: Pick<LaunchItem, 'images' | 'sourceImagePath'>, videoCount: number) {
  const pool = launchPickPool(item)
  return { video: pool.slice(0, Math.max(1, videoCount)), long: pool.slice(0, 2) }
}

/** 长图里的细节图：挑过就用挑的，没挑用商品图第 2、3 张（第 1 张在首屏） */
export function longImagePictures(item: Pick<LaunchItem, 'images' | 'sourceImagePath' | 'pickedLong' | 'pickedVideo'>) {
  const pool = launchPickPool(item)
  const hero = item.pickedVideo?.[0] || pool[0] || ''
  const details = (item.pickedLong?.length ? item.pickedLong : pool.slice(1, 3)).filter((path) => path && path !== hero).slice(0, 4)
  return { hero, details: details.length ? details : pool.filter((path) => path !== hero).slice(0, 2) }
}

/**
 * 视频参考图：一条视频一张。上架图按顺序取，不够就从头再轮一遍；没有上架图就每条都用原图。
 * 会有重复的路径，交给 tk创意室 前要复制成不同文件（它按路径去重）。
 */
export function videoReferenceImages(item: Pick<LaunchItem, 'images' | 'sourceImagePath' | 'pickedVideo'>, count: number) {
  const pool = Array.from(new Set((item.pickedVideo?.length ? item.pickedVideo : item.images).filter(Boolean)))
  if (!pool.length && item.sourceImagePath) pool.push(item.sourceImagePath)
  if (!pool.length) return []
  return Array.from({ length: Math.max(1, count) }, (_, index) => pool[index % pool.length])
}

/**
 * 每条视频一种开头拍法，按顺序轮流用，同一个商品的几条视频不会一个样。
 * 只写镜头和动作：不加字幕、不编包装，避免和商品图对不上。
 */
export const LAUNCH_VIDEO_STYLES = [
  { key: 'hero', prompt: 'Opening for this clip: quick push-in on the product as the hero, then a slow turn showing its full shape.' },
  { key: 'detail', prompt: 'Opening for this clip: extreme close-up gliding across the texture and details, then pull back to the whole product.' },
  { key: 'inUse', prompt: 'Opening for this clip: a hand picks up the product and uses it naturally, showing how it is used.' },
  { key: 'lifestyle', prompt: 'Opening for this clip: the product in a real everyday scene, camera glides in slowly from the side.' },
  { key: 'reveal', prompt: 'Opening for this clip: fast whip-pan reveal of the product, then a steady showcase with a soft light sweep.' },
] as const
export type LaunchVideoStyle = (typeof LAUNCH_VIDEO_STYLES)[number]['key']
export const launchVideoStyleAt = (index: number) => LAUNCH_VIDEO_STYLES[index % LAUNCH_VIDEO_STYLES.length]

/** 图生视频只有三种运镜，按顺序轮流用 */
export const LAUNCH_MOTION_STYLES = ['push_in', 'push_out', 'ambient_sway'] as const
export type LaunchMotionStyle = (typeof LAUNCH_MOTION_STYLES)[number]
export const launchMotionAt = (index: number) => LAUNCH_MOTION_STYLES[index % LAUNCH_MOTION_STYLES.length]

/**
 * 各国常见的违禁说法：绝对化用语、医疗功效、虚假承诺。AI 写完先查一遍，命中就让它重写一次，还有就标出来给人看。
 * 只是常见词，不等于平台完整规则。
 */
const BANNED_COMMON = ['100%', 'no.1', 'no 1', '#1', 'guaranteed', 'best seller', 'best-selling', 'cheapest', 'lowest price', 'free shipping', 'cure', 'cures', 'anti-cancer', 'fda approved', 'original brand', 'authentic brand']
const BANNED_BY_MARKET: Record<LaunchMarket, string[]> = {
  VN: ['tốt nhất', 'số 1', 'số một', 'rẻ nhất', 'cam kết 100%', 'chữa bệnh', 'trị bệnh', 'chữa khỏi', 'hàng chính hãng', 'duy nhất', 'đảm bảo'],
  TH: ['ดีที่สุด', 'อันดับ 1', 'อันดับหนึ่ง', 'ถูกที่สุด', 'รักษาโรค', 'รักษาหาย', 'การันตี', 'ของแท้ 100%', 'หนึ่งเดียว'],
  ID: ['terbaik', 'nomor 1', 'nomor satu', 'termurah', 'menyembuhkan', 'obat', 'dijamin', 'asli 100%', 'satu-satunya'],
  MY: ['terbaik', 'nombor 1', 'nombor satu', 'termurah', 'menyembuhkan', 'ubat', 'dijamin', 'tulen 100%', 'satu-satunya'],
  PH: ['best', 'number one', 'pinakamura', 'pinakamaganda', 'gamot'],
  US: ['best', 'number one', 'miracle', 'risk-free'],
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** 拉丁字母的词要整词命中（best 不会命中 bestow），泰文没有空格只能按片段找 */
function containsTerm(haystack: string, term: string) {
  if (!/[a-z]/i.test(term)) return haystack.includes(term)
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(term)}(?![\\p{L}\\p{N}])`, 'iu').test(haystack)
}

export function findBannedWords(text: string, market: LaunchMarket) {
  const haystack = String(text || '').toLowerCase()
  return Array.from(new Set([...BANNED_COMMON, ...BANNED_BY_MARKET[market]].filter((term) => containsTerm(haystack, term.toLowerCase()))))
}

export function copyBannedWords(copy: Pick<LaunchCopy, 'titles' | 'description' | 'detail'>, market: LaunchMarket) {
  const detail = copy.detail ? [copy.detail.headline, copy.detail.subline, ...copy.detail.points.flatMap((point) => [point.title, point.text]), copy.detail.care] : []
  return findBannedWords([...copy.titles, copy.description, ...detail].join('\n'), market)
}

/**
 * 预计扣点。每款的图见 launchImagesPerProduct，核对没过会自动重画，所以 max 按每张都重画满算（最多就是这么多）；
 * 旧的做图是 1 张分析板 + 5 张图，不重画。每条视频先换一次商品（1 张图）。
 * tk创意室 的视频走 TikTok 创意账号的额度；图生视频的视频按视频扣点。不同模型价格不同，给一个区间。
 */
export function launchCostEstimate(input: { products: number; options: LaunchOptions; imagePoints: number[]; videoPoints?: number[] } & LaunchImageEngine) {
  const videos = input.options.videos ? input.products * input.options.videoCount : 0
  const perProduct = launchImagesPerProduct(input) + (input.classic ? 1 : 0)
  const drawn = input.options.images ? input.products * perProduct : 0
  const imageCalls = drawn + videos
  const maxImageCalls = drawn * (input.classic ? 1 : LAUNCH_MAX_DRAWS) + videos
  const videoCalls = input.options.videoEngine === 'livePhoto' ? videos : 0
  const clean = (values: number[] | undefined) => (values ?? []).filter((value) => Number.isFinite(value) && value >= 0)
  const image = clean(input.imagePoints)
  const video = clean(input.videoPoints)
  if (!image.length || (videoCalls && !video.length)) return { imageCalls, maxImageCalls, videoCalls, min: null, max: null }
  return {
    imageCalls,
    maxImageCalls,
    videoCalls,
    min: imageCalls * Math.min(...image) + (videoCalls ? videoCalls * Math.min(...video) : 0),
    max: maxImageCalls * Math.max(...image) + (videoCalls ? videoCalls * Math.max(...video) : 0),
  }
}

export function buildLaunchCopyPrompt(input: {
  market: LaunchMarket
  productName: string
  category: string
  price?: string
  sellingPoints?: string
  titleCount: number
  /** 上一版命中的违禁词，重写时让 AI 避开 */
  avoid?: string[]
  /** 顺便写详情长图上的字 */
  detail?: boolean
}) {
  const market = launchMarketOf(input.market)
  return [
    'You are a TikTok Shop listing copywriter.',
    `Write for shoppers in market ${market.code}. Output language: ${market.languageName} (${market.language}).`,
    'Look at the product image carefully. Describe only what is visible; never invent materials, certifications, brands or features.',
    `Product name from the seller (may be in Chinese, only a hint): ${input.productName || 'unknown'}.`,
    `Category: ${input.category || 'general'}.`,
    input.price ? `Price shown to shoppers: ${input.price}.` : '',
    input.sellingPoints ? `Seller notes (translate, keep only what fits the image): ${input.sellingPoints}.` : '',
    `Write ${input.titleCount} different product titles, each under 180 characters, keyword-rich, natural for local shoppers, no emoji, no brand names, no prohibited claims (best, No.1, cure, 100%).`,
    input.avoid?.length ? `Your previous draft used words that TikTok Shop does not allow. Do not use any of these words or their translations: ${input.avoid.join(', ')}.` : '',
    'Then write a product description: 4 to 6 short bullet lines starting with "• " covering look, material that is visible, size or fit, and usage scenes.',
    input.detail ? [
      'Also write the text for a long product detail image, in the same language:',
      '- "headline": product name for shoppers, under 40 characters.',
      '- "subline": 2 or 3 short selling points joined with " · ", under 60 characters.',
      '- "points": exactly 4 items {"title": under 24 characters, "text": under 60 characters}, each about something visible or stated by the seller.',
      '- "specs": up to 5 items {"label", "value"} copied ONLY from the seller notes (material, size, weight...). If the seller gave none, use an empty array. Never guess numbers.',
      '- "care": one care or usage tip, under 80 characters.',
    ].join('\n') : '',
    input.detail
      ? 'Reply with JSON only, no code fence: {"titles": ["..."], "description": "• ...\\n• ...", "detail": {"headline": "...", "subline": "...", "points": [{"title": "...", "text": "..."}], "specs": [{"label": "...", "value": "..."}], "care": "..."}}'
      : 'Reply with JSON only, no code fence: {"titles": ["..."], "description": "• ...\\n• ..."}',
  ].filter(Boolean).join('\n')
}

/** 解析 AI 回的 JSON；模型偶尔包代码块或多说话，尽量救回来 */
export function parseLaunchCopy(raw: string, titleCount: number): LaunchCopy {
  const text = String(raw || '').trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('AI 没有按格式返回标题')
  let data: { titles?: unknown; description?: unknown; detail?: unknown }
  try {
    data = JSON.parse(text.slice(start, end + 1))
  } catch {
    throw new Error('AI 返回的标题格式不对')
  }
  const titles = (Array.isArray(data.titles) ? data.titles : [])
    .map((title) => String(title ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, titleCount)
  if (!titles.length) throw new Error('AI 没有写出标题')
  const description = String(data.description ?? '').replace(/\r/g, '').trim()
  const detail = parseLaunchDetail(data.detail)
  return detail ? { titles, description, detail } : { titles, description }
}

const clip = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/** 长图上的字：缺标题或卖点就当没有（重写一次或不出长图） */
export function parseLaunchDetail(raw: unknown): LaunchDetailCopy | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const data = raw as Record<string, unknown>
  const points = (Array.isArray(data.points) ? data.points : [])
    .map((point) => ({ title: clip((point as any)?.title, 40), text: clip((point as any)?.text, 90) }))
    .filter((point) => point.title)
    .slice(0, 4)
  const specs = (Array.isArray(data.specs) ? data.specs : [])
    .map((spec) => ({ label: clip((spec as any)?.label, 30), value: clip((spec as any)?.value, 60) }))
    .filter((spec) => spec.label && spec.value)
    .slice(0, 5)
  const headline = clip(data.headline, 60)
  if (!headline || points.length < 2) return undefined
  return { headline, subline: clip(data.subline, 90), points, specs, care: clip(data.care, 120) }
}
