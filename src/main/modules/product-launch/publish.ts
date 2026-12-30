/**
 * 一键上新 · 做好以后自动发（只在电脑端跑）：
 * - 商品：给国家配了店铺的，用做好的标题、详情、商品图、详情长图切片建上架草稿，AI 补类目和必填属性，
 *   补不齐的停在「缺资料」等人补；存草稿模式只存店铺草稿，自动模式提交平台审核。
 * - 视频：审核后自动发 = 你在审核收件箱点「通过」才排；全自动 = 违禁词检查通过就排。
 *   每条视频在每个国家发到一个号（几个号轮流），按账号规则（每天几条、间隔、时段、养号、暂停）排时间，
 *   到点前 20 分钟才真正提交给 CreatOK；连着失败 2 次就把这个号停了。商品没审核通过的视频先等着。
 * 全部暂停时一条都不提交；排好的时间过了就重新排。
 */
import { homeMarket, parseMarketPrice, shopMarket } from '../../../shared/shopMarket'
import type { ListingAttribute, ListingDraft, ListingLogistics } from '../../../shared/listingDraft'
import { isGeelarkAccount } from '../../../shared/geelark'
import { normalizeMatrixAccount, planMatrixSchedule, type MatrixAccountSettings } from '../../../shared/publishMatrix'
import {
  launchMarketOf,
  type LaunchItem,
  type LaunchItemPublish,
  type LaunchJob,
  type LaunchListingState,
  type LaunchMarket,
  type LaunchPost,
  type LaunchTargets,
} from '../../../shared/productLaunch'
import type { LaunchPlanAccount, LaunchPublishPlan, LaunchPublishSettings } from '../../../shared/productLaunchPublish'
import { createJsonStore } from '../content-hub/stores'
import type { CreatokPublishTask } from '../tiktok-publisher/types'

/* ------------------------------------------------------------------ 设置 */

const DEFAULT_LOGISTICS: ListingLogistics = { weightKg: 0.05, lengthCm: 10, widthCm: 10, heightCm: 4 }
const settingsStore = createJsonStore<LaunchPublishSettings>(
  'product-launch-publish.json',
  () => ({ targets: {}, logistics: { ...DEFAULT_LOGISTICS }, stock: 100 }),
  (value) => ({
    targets: value?.targets && typeof value.targets === 'object' ? value.targets : {},
    logistics: { ...DEFAULT_LOGISTICS, ...(value?.logistics || {}) },
    stock: Number.isFinite(Number(value?.stock)) ? Math.max(0, Math.round(Number(value.stock))) : 100,
    ...(value?.autoAck ? { autoAck: true } : {}),
    ...(value?.paused ? { paused: true } : {}),
    failures: value?.failures && typeof value.failures === 'object' ? value.failures : {},
  }),
)

export async function readPublishSettings() {
  return structuredClone(await settingsStore.read())
}

export async function savePublishSettings(patch: Partial<LaunchPublishSettings>) {
  return await settingsStore.mutate((db) => {
    if (patch.targets) db.targets = patch.targets
    if (patch.logistics) {
      const value = (key: keyof ListingLogistics) => Math.max(0, Number(patch.logistics![key]) || 0)
      db.logistics = { weightKg: value('weightKg'), lengthCm: value('lengthCm'), widthCm: value('widthCm'), heightCm: value('heightCm') }
    }
    if (patch.stock !== undefined) db.stock = Math.max(0, Math.min(99_999, Math.round(Number(patch.stock) || 0)))
    if (patch.autoAck !== undefined) db.autoAck = Boolean(patch.autoAck) || undefined
    if (patch.paused !== undefined) db.paused = Boolean(patch.paused) || undefined
    return structuredClone(db)
  })
}

/* ------------------------------------------------------------------ 依赖（测试可换） */

type Listing = ListingDraft & { checks?: Array<{ key: string; ok: boolean; blocking: boolean }> }
type Deps = {
  now: () => number
  chat: (input: { system: string; prompt: string }) => Promise<string>
  listing: {
    createFromLaunch: (input: any) => Promise<Listing>
    get: (id: string) => Promise<Listing | null>
    update: (input: { id: string; patch: any }) => Promise<Listing | null>
    addImages: (input: { id: string; paths: string[]; target: 'description' }) => Promise<unknown>
    applyImages: (input: { id: string; main: string[]; description: string[]; spare: string[]; skuImages?: Record<string, string> }) => Promise<unknown>
    publish: (input: { ids: string[]; shopKeys: string[]; mode: 'draft' | 'live' }) => Promise<unknown>
    recommendCategories: (input: { shopKey: string; draftId: string; lang?: string }) => Promise<{ recent: Array<{ id: string; path: string[] }>; suggested: Array<{ id: string; path: string[] }> }>
    categoryAttributes: (input: { shopKey: string; categoryId: string; lang?: string }) => Promise<ListingAttribute[]>
  }
  /** 店铺里这个商品现在的状态；没读到返回 null */
  productStatus: (shopKey: string, tiktokProductId: string) => Promise<string | null>
  /** 重新读一遍店铺商品（看审核结果） */
  syncProducts: (shopKey: string) => Promise<unknown>
  reviewDecision: (ref: string) => Promise<string | null>
  tasks: () => Promise<CreatokPublishTask[]>
  task: (id: string) => Promise<CreatokPublishTask | null>
  createTask: (input: { path: string; defaults: Partial<CreatokPublishTask> }) => Promise<CreatokPublishTask>
  updateTask: (id: string, patch: Partial<CreatokPublishTask>) => Promise<unknown>
  submit: (ids: string[]) => Promise<CreatokPublishTask[]>
  accounts: () => Promise<MatrixAccountSettings[]>
  pauseAccount: (uid: string) => Promise<unknown>
  libraryProductIds: (productId: string) => Promise<string[]>
}

const defaultDeps: Deps = {
  now: () => Date.now(),
  chat: async ({ system, prompt }) => {
    const [{ cloneRepo }, { generateChatCompletion }] = await Promise.all([import('../clone/repo'), import('../clone/unifiedChat')])
    const result = await generateChatCompletion({ credentials: await cloneRepo.getCredentials(), system, prompt, timeoutMs: 90_000 })
    return String((result as { content?: unknown })?.content || '')
  },
  listing: {
    createFromLaunch: async (input) => (await import('../listing-drafts/service')).listingDraftsService.createFromLaunch(input),
    get: async (id) => (await import('../listing-drafts/service')).listingDraftsService.get(id) as Promise<Listing | null>,
    update: async (input) => (await import('../listing-drafts/service')).listingDraftsService.update(input) as Promise<Listing | null>,
    addImages: async (input) => (await import('../listing-drafts/service')).listingDraftsService.addImages(input),
    applyImages: async (input) => (await import('../listing-drafts/service')).listingDraftsService.applyBrandImages(input),
    publish: async (input) => (await import('../listing-drafts/service')).listingDraftsService.publish(input),
    recommendCategories: async (input) => (await import('../listing-drafts/service')).listingDraftsService.recommendCategories(input as any),
    categoryAttributes: async (input) => (await import('../listing-drafts/service')).listingDraftsService.categoryAttributes(input as any),
  },
  productStatus: async (shopKey, tiktokProductId) => {
    const { storeProductsService } = await import('../store-products/service')
    const row = (await storeProductsService.byProductIds([tiktokProductId])).find((entry) => entry.shopKey === shopKey)
    return row ? String(row.status) : null
  },
  syncProducts: async (shopKey) => (await import('../seller-inventory/service')).sellerInventoryService.syncShop(shopKey, ['products']),
  reviewDecision: async (ref) => {
    const { reviewInbox } = await import('../content-hub/reviewInbox')
    return (await reviewInbox.records()).find((record) => record.ref === ref)?.decision || null
  },
  tasks: async () => (await import('../tiktok-publisher/repo')).creatokPublisherRepo.list(),
  task: async (id) => (await import('../tiktok-publisher/repo')).creatokPublisherRepo.get(id),
  createTask: async ({ path, defaults }) => (await (await import('../tiktok-publisher/service')).creatokPublisherService.createDraftsFromPaths({ paths: [path], defaults }))[0],
  updateTask: async (id, patch) => (await import('../tiktok-publisher/service')).creatokPublisherService.updateTask(id, patch),
  submit: async (ids) => (await import('../tiktok-publisher/service')).creatokPublisherService.submit(ids),
  accounts: async () => (await import('../tiktok-publisher/matrix')).publishMatrixService.accounts(),
  pauseAccount: async (uid) => (await import('../tiktok-publisher/matrix')).publishMatrixService.saveAccounts([{ uid, paused: true }]),
  libraryProductIds: async (productId) => {
    const { productsRepo } = await import('../products/repo')
    return (await productsRepo.list()).find((entry) => entry.id === productId)?.tiktokProductIds || []
  },
}
let deps: Deps = defaultDeps
export function setLaunchPublishTestDependencies(next: Partial<Deps>) {
  deps = { ...defaultDeps, ...next, listing: { ...defaultDeps.listing, ...(next.listing || {}) } }
}
export function resetLaunchPublishTestState() {
  deps = defaultDeps
  lastSync.clear()
  settingsStore.resetCache()
}

/* ------------------------------------------------------------------ 规则 */

const SUBMIT_AHEAD_MS = 20 * 60_000
const MIN_LEAD_MS = 5 * 60_000
const SYNC_EVERY_MS = 30 * 60_000
/** 提交审核后过这么久还不是在售、也不在审核，就算没通过 */
const REJECT_AFTER_MS = 2 * 3_600_000
export const PAUSE_AFTER_FAILURES = 2
const FINAL_LISTING = new Set<LaunchListingState['status']>(['draft', 'live', 'rejected', 'failed'])
const FINAL_POST = new Set<LaunchPost['status']>(['published', 'skipped', 'failed'])
const SENT_STATES = new Set<CreatokPublishTask['state']>(['published', 'queued', 'scheduled', 'publishing'])

const text = (value: unknown) => String(value ?? '').trim()
const messageOf = (error: unknown) => text((error as Error)?.message || error) || '出错了'
const lastSync = new Map<string, number>()

/** 这一步要不要有：配了店铺（任何模式都会存店铺草稿），或者自动发且配了账号 */
export function launchNeedsPublish(job: Pick<LaunchJob, 'publishMode' | 'targets' | 'markets'>) {
  return job.markets.some((market) => {
    const target = job.targets?.[market]
    return Boolean(target?.shopKey) || (job.publishMode !== 'draft' && Boolean(target?.accounts.length))
  })
}

export function launchVideoRef(item: Pick<LaunchItem, 'creativeTaskId' | 'livePhotoIds'>, shotId: string) {
  return item.livePhotoIds?.includes(shotId) ? `livephoto:${shotId}` : `creative:${item.creativeTaskId}:${shotId}`
}

/** 开始这一步：每个配了店铺的国家一条商品，每条视频在每个国家轮流分给一个号 */
export function planLaunchPublish(job: LaunchJob, item: LaunchItem): LaunchItemPublish {
  const at = deps.now()
  const old = item.publish
  const listings: LaunchListingState[] = []
  for (const market of job.markets) {
    const target = job.targets?.[market]
    if (!target?.shopKey) continue
    const last = old?.listings.find((entry) => entry.market === market && entry.shopKey === target.shopKey)
    // 失败的重跑：接着用原来那份草稿（人补过的价格、属性都在里面），不另建一份空的
    const kept = last?.status === 'failed' ? last.draftId && { ...last, status: 'creating' as const, error: undefined, at } : last
    listings.push(kept || { market, shopKey: target.shopKey, shopName: target.shopName || target.shopKey, status: 'creating', at })
  }
  const posts: LaunchPost[] = []
  if (job.publishMode !== 'draft') {
    const videos = item.videos.filter((video) => video.status === 'done' && video.path)
    for (const market of job.markets) {
      const accounts = job.targets?.[market]?.accounts || []
      if (!accounts.length) continue
      videos.forEach((video, index) => {
        const account = accounts[index % accounts.length]
        const key = `${video.shotId}:${market}`
        const kept = old?.posts.find((entry) => entry.key === key && entry.status !== 'failed')
        if (kept) return void posts.push(kept)
        // 全自动：标题详情里还有违禁词的不发
        const flagged = Boolean(item.copy[market]?.flags?.length)
        posts.push({
          key,
          shotId: video.shotId,
          ref: launchVideoRef(item, video.shotId),
          market,
          uid: account.uid,
          accountName: account.name || account.uid,
          status: job.publishMode === 'auto' ? (flagged ? 'skipped' : 'product') : 'approval',
          ...(job.publishMode === 'auto' && flagged ? { error: '标题详情里有违禁词，全自动不发这条' } : {}),
          at,
        })
      })
    }
  }
  return { listings, posts }
}

export function launchPublishFinished(publish: LaunchItemPublish | undefined) {
  if (!publish) return true
  return publish.listings.every((entry) => FINAL_LISTING.has(entry.status)) && publish.posts.every((entry) => FINAL_POST.has(entry.status))
}

/* ------------------------------------------------------------------ 商品 */

function jsonOf(reply: string): any {
  const match = reply.match(/\{[\s\S]*\}/)
  try {
    return match ? JSON.parse(match[0]) : null
  } catch {
    return null
  }
}

/** AI 从店铺推荐的类目里挑一个，再给必填属性从可选值里挑；挑不出来的留空等人补 */
async function fillCategory(draft: Listing, shopKey: string, item: LaunchItem) {
  const options = await deps.listing.recommendCategories({ shopKey, draftId: draft.id, lang: 'zh' })
  const pool = [...options.recent, ...options.suggested].slice(0, 12)
  if (!pool.length) return
  let chosen = pool[0]
  if (pool.length > 1) {
    const reply = await deps.chat({
      system: 'You pick e-commerce categories. Reply with JSON only.',
      prompt: [`Product: ${item.productName} (${item.category})`, `Title: ${draft.title}`, 'Categories:', ...pool.map((option, index) => `${index + 1}. ${option.path.join(' > ')}`), 'Reply {"pick": <number>}'].join('\n'),
    }).catch(() => '')
    const index = Number(jsonOf(reply)?.pick) - 1
    if (pool[index]) chosen = pool[index]
  }
  const attributes = await deps.listing.categoryAttributes({ shopKey, categoryId: chosen.id, lang: 'zh' })
  const required = attributes.filter((attr) => attr.required && attr.options?.length)
  if (required.length) {
    const reply = await deps.chat({
      system: 'You fill product attributes. Only choose from the given options. If unsure, leave it out. Reply with JSON only.',
      prompt: [
        `Product: ${item.productName}`,
        `Title: ${draft.title}`,
        item.sellingPoints ? `Seller notes: ${item.sellingPoints}` : '',
        'Attributes:',
        ...required.map((attr) => `- ${attr.id} ${attr.label || attr.name}: ${attr.options!.slice(0, 60).map((option) => `${option.id}=${option.label || option.name}`).join(' | ')}`),
        'Reply {"<attribute id>": "<option id>"}',
      ].filter(Boolean).join('\n'),
    }).catch(() => '')
    const picks = jsonOf(reply) || {}
    for (const attr of required) {
      const option = attr.options!.find((entry) => entry.id === text(picks[attr.id]))
      if (option) attr.value = option.name
    }
  }
  await deps.listing.update({ id: draft.id, patch: { category: { id: chosen.id, path: chosen.path }, attributes } })
}

const missingText = (draft: Listing) => {
  const names: Record<string, string> = { title: '标题', images: '主图', skus: '价格', description: '详情', logistics: '包裹重量尺寸', category: '类目', attributes: '必填属性' }
  const missing = (draft.checks || []).filter((check) => check.blocking && !check.ok).map((check) => names[check.key] || check.key)
  return missing.length ? `缺${missing.join('、')}，到「上新 · 编辑资料」补齐后会自动接着发` : ''
}

/** 详情图：排好的长图；没排（跳过了）就用做图带出来的，图上的字是这个国家的语言才用 */
const detailImages = (item: LaunchItem, market: LaunchMarket) => item.longImages?.[market]?.slices || (market === (item.brandMarket || 'VN') ? item.brandDetail : undefined) || []

/** 草稿建好以后又重做了图：换成新的，价格、属性这些人补过的不动 */
async function refreshImages(draft: Listing, item: LaunchItem, entry: LaunchListingState): Promise<Listing | null> {
  if (!item.imagesAt || !item.images.length || entry.imagesAt === item.imagesAt) return draft
  const description = detailImages(item, entry.market)
  await deps.listing.applyImages({
    id: draft.id,
    main: item.images,
    description: description.length ? description : draft.descriptionImages || [],
    spare: [],
    skuImages: Object.fromEntries((item.variants || []).flatMap((variant) => (variant.image ? [[variant.id, variant.image]] : []))),
  })
  entry.imagesAt = item.imagesAt
  return await deps.listing.get(draft.id)
}

/** 颜色名是做图时那个国家的语言，上到别的国家要翻过去 */
async function localVariants(item: LaunchItem, market: LaunchMarket) {
  const variants = item.variants || []
  if (variants.length < 2 || market === (item.brandMarket || 'VN')) return variants
  const { language } = shopMarket(market)
  const reply = await deps.chat({
    system: 'You translate product option names. Reply with JSON only.',
    prompt: [`Translate these product option names into short ${language} for shoppers. For a silver or gold color say silver-tone or gold-tone, never the bare metal.`, ...variants.map((variant) => `- ${variant.id}: ${variant.name || variant.nameVi}`), `Reply {"<id>": "<${language}>"}`].join('\n'),
  })
  const names = jsonOf(reply) || {}
  return variants.map((variant) => {
    const name = text(names[variant.id]).slice(0, 40)
    if (!name) throw new Error('颜色名没翻译出来，点重做再试一次')
    return { ...variant, nameVi: name }
  })
}

/** 标题详情跳过了也照样建草稿：标题空着，停在「缺资料」等人补，不会拿款号当标题发出去 */
async function createListing(job: LaunchJob, item: LaunchItem, entry: LaunchListingState, costCny?: number) {
  const copy = item.copy[entry.market]
  const settings = await settingsStore.read()
  const created = await deps.listing.createFromLaunch({
    jobId: job.id,
    itemId: item.id,
    market: entry.market,
    title: copy?.titles[0] || '',
    sourceTitle: item.productName,
    titleOptions: copy?.titles || [],
    description: copy?.description || '',
    images: item.images.length ? item.images : [item.sourceImagePath],
    descriptionImages: detailImages(item, entry.market),
    variants: await localVariants(item, entry.market),
    productId: item.productId,
    // 只有主要国家用得上手填的价；别的国家有成本就按它自己的定价算，没有就停在「缺价格」等人填
    price: entry.market === homeMarket(job.markets) ? parseMarketPrice(item.price, entry.market) : 0,
    ...(costCny ? { costCny } : {}),
    stock: item.stock ?? settings.stock,
    sellerSku: `${item.productName.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 20)}-${item.id.slice(0, 6)}`.toUpperCase(),
    logistics: settings.logistics,
  })
  entry.draftId = created.id
  // 拿回来的是重做图以前建的草稿：留空，下一步会换成新图
  entry.imagesAt = item.imagesAt && created.createdAt >= item.imagesAt ? item.imagesAt : undefined
  // 上次建到一半软件关了：拿回来的是那份草稿，类目选好过就不再选
  if (created.category?.id) return
  await fillCategory(created, entry.shopKey, item).catch((error) => console.warn('[product-launch] auto category failed', messageOf(error)))
}

/** 草稿建好以后才补写的标题详情：草稿里还空着的填进去，人写过的不动 */
async function fillCopy(draft: Listing, item: LaunchItem, { market, shopKey }: LaunchListingState): Promise<Listing | null> {
  const copy = item.copy[market]
  if (draft.title.trim() || !copy?.titles.length) return draft
  await deps.listing.update({ id: draft.id, patch: { title: copy.titles[0], ...(draft.description.trim() ? {} : { description: copy.description }) } })
  const slices = detailImages(item, market)
  if (slices.length && !draft.descriptionImages?.length) await deps.listing.addImages({ id: draft.id, paths: slices, target: 'description' })
  const filled = await deps.listing.get(draft.id)
  // 没有标题时类目多半没认出来，现在有标题了再认一次
  if (!filled || filled.category?.id) return filled
  await fillCategory(filled, shopKey, item).catch((error) => console.warn('[product-launch] auto category failed', messageOf(error)))
  return await deps.listing.get(draft.id)
}

async function stepListing(job: LaunchJob, item: LaunchItem, entry: LaunchListingState, settings: LaunchPublishSettings, costCny?: number) {
  const now = deps.now()
  if (entry.status === 'creating' && !(entry.draftId && (await deps.listing.get(entry.draftId)))) await createListing(job, item, entry, costCny)
  if (entry.status === 'creating' || entry.status === 'missing') {
    const found = entry.draftId ? await deps.listing.get(entry.draftId) : null
    const fresh = found && (await refreshImages(found, item, entry))
    const draft = fresh && (await fillCopy(fresh, item, entry))
    if (!draft) return Object.assign(entry, { status: 'failed', error: '上架草稿被删了', at: now })
    const missing = missingText(draft)
    if (missing) return Object.assign(entry, { status: 'missing', error: missing, at: entry.status === 'missing' ? entry.at : now })
    // 全部暂停：草稿留在软件里，恢复后才发到店铺
    if (settings.paused) return Object.assign(entry, { status: 'creating', error: '全部暂停中，恢复后才发到店铺' })
    await deps.listing.publish({ ids: [draft.id], shopKeys: [entry.shopKey], mode: job.publishMode === 'draft' ? 'draft' : 'live' })
    return Object.assign(entry, { status: 'queued', error: undefined, at: now })
  }
  if (entry.status === 'queued') {
    const draft = entry.draftId ? await deps.listing.get(entry.draftId) : null
    const sent = draft?.publishes.find((publish) => publish.shopKey === entry.shopKey)
    if (!draft || !sent) return Object.assign(entry, { status: 'failed', error: '上架草稿被删了', at: now })
    if (sent.status === 'failed') return Object.assign(entry, { status: 'failed', error: sent.error || '发到店铺失败', at: now })
    if (sent.status !== 'done') return
    return Object.assign(entry, { status: sent.mode === 'live' ? 'review' : 'draft', tiktokProductId: sent.tiktokProductId, error: undefined, at: now })
  }
  if (entry.status === 'review' && entry.tiktokProductId) {
    let status = await deps.productStatus(entry.shopKey, entry.tiktokProductId).catch(() => null)
    if (status !== 'live' && now - (lastSync.get(entry.shopKey) || 0) >= SYNC_EVERY_MS) {
      lastSync.set(entry.shopKey, now)
      await deps.syncProducts(entry.shopKey).catch((error) => console.warn('[product-launch] read shop products failed', messageOf(error)))
      status = await deps.productStatus(entry.shopKey, entry.tiktokProductId).catch(() => null)
    }
    if (status === 'live') return Object.assign(entry, { status: 'live', error: undefined, at: now })
    if (status && status !== 'review' && status !== 'draft' && now - entry.at > REJECT_AFTER_MS) return Object.assign(entry, { status: 'rejected', error: '平台没有通过这个商品，到商家后台看原因', at: now })
  }
}

/* ------------------------------------------------------------------ 视频 */

async function productFor(item: LaunchItem, publish: LaunchItemPublish, post: LaunchPost): Promise<{ id?: string; title?: string; wait?: boolean; error?: string }> {
  if (isGeelarkAccount(post.uid)) return {}
  const listing = publish.listings.find((entry) => entry.market === post.market)
  const title = item.copy[post.market]?.titles[0] || item.productName
  if (listing) {
    if (listing.status === 'live' && listing.tiktokProductId) return { id: listing.tiktokProductId, title }
    if (listing.status === 'failed' || listing.status === 'rejected') return { error: '商品没上架成功，视频挂不了车' }
    if (listing.status === 'draft') return { error: '商品只存了草稿，没上架，视频挂不了车' }
    return { wait: true }
  }
  const known = item.productId ? await deps.libraryProductIds(item.productId).catch(() => []) : []
  if (known.length) return { id: known[0], title }
  return { error: `${launchMarketOf(post.market).code} 没选上架店铺，这个商品也没有在售的 TikTok 商品，视频挂不了车` }
}

async function schedule(job: LaunchJob, item: LaunchItem, post: LaunchPost, product: { id?: string; title?: string }, settings: LaunchPublishSettings) {
  const video = item.videos.find((entry) => entry.shotId === post.shotId)
  if (!video?.path) return Object.assign(post, { status: 'failed', error: '视频文件找不到了', at: deps.now() })
  const accounts = await deps.accounts()
  const account = accounts.find((entry) => entry.uid === post.uid) || normalizeMatrixAccount(post.uid)
  if (account.paused) return Object.assign(post, { error: '这个号暂停了，到「发布计划」恢复后接着排' })
  const existing = (await deps.tasks())
    .filter((task) => task.connectionUid === post.uid && task.scheduleAt && !['failed', 'cancelled'].includes(task.state))
    .map((task) => ({ uid: post.uid, at: Date.parse(task.scheduleAt!) }))
  const plan = planMatrixSchedule({ items: [{ key: post.key, uid: post.uid }], accounts: [account], existing, startAt: deps.now() + SUBMIT_AHEAD_MS + MIN_LEAD_MS })
  const slot = plan.slots[0]
  if (!slot) return Object.assign(post, { error: '60 天内排不出时间，检查这个号的发布设置' })
  const copy = item.copy[post.market]
  const scheduleAt = new Date(slot.at).toISOString()
  if (post.taskId) {
    await deps.updateTask(post.taskId, { scheduleAt })
  } else {
    const task = await deps.createTask({
      path: video.path,
      defaults: {
        connectionUid: post.uid,
        connectionName: post.accountName,
        ...(product.id ? { productId: product.id, productTitle: product.title } : {}),
        videoTitle: (copy?.titles[0] || item.productName).slice(0, 150),
        scheduleAt,
        localProductId: item.productId,
        sourceRef: post.ref,
        aiGenerated: true,
        createdBy: 'ai_producer',
      },
    })
    post.taskId = task.id
  }
  return Object.assign(post, { status: 'scheduled', scheduleAt, error: settings.paused ? '全部暂停中，恢复后才会提交' : undefined, at: deps.now() })
}

async function failed(post: LaunchPost, reason: string) {
  const count = await settingsStore.mutate((db) => {
    db.failures = { ...(db.failures || {}), [post.uid]: (db.failures?.[post.uid] || 0) + 1 }
    return db.failures[post.uid]
  })
  let error = reason
  if (count >= PAUSE_AFTER_FAILURES) {
    await deps.pauseAccount(post.uid).catch(() => undefined)
    error = `${reason}（这个号连着失败 ${count} 次，已经暂停，到「发布计划」看过再恢复）`
  }
  Object.assign(post, { status: 'failed', error, at: deps.now() })
}

async function stepPost(job: LaunchJob, item: LaunchItem, publish: LaunchItemPublish, post: LaunchPost, settings: LaunchPublishSettings) {
  const now = deps.now()
  if (post.status === 'approval') {
    const decision = await deps.reviewDecision(post.ref)
    if (decision === 'approved') Object.assign(post, { status: 'product', error: undefined, at: now })
    else if (decision === 'discarded' || decision === 'redo') return Object.assign(post, { status: 'skipped', error: '审核没通过', at: now })
    else return
  }
  if (post.status === 'product') {
    const product = await productFor(item, publish, post)
    if (product.error) return Object.assign(post, { status: 'failed', error: product.error, at: now })
    if (product.wait) return Object.assign(post, { error: '等商品审核通过' })
    Object.assign(post, { status: 'ready', error: undefined, at: now })
  }
  if (post.status === 'ready') {
    // 全部暂停：不交给发布，恢复后再排时间
    if (settings.paused) return Object.assign(post, { error: '全部暂停中，恢复后才排时间' })
    const product = await productFor(item, publish, post)
    if (product.error) return Object.assign(post, { status: 'failed', error: product.error, at: now })
    return await schedule(job, item, post, product, settings)
  }
  if (post.status === 'scheduled' && post.taskId) {
    const task = await deps.task(post.taskId)
    if (!task || task.state === 'cancelled') return Object.assign(post, { status: 'skipped', error: '发布任务被删了', at: now })
    if (SENT_STATES.has(task.state)) return Object.assign(post, { status: 'published', error: undefined, at: now })
    if (task.state === 'failed' && task.remoteJobId) return await failed(post, task.error?.message || '发布失败')
    const at = Date.parse(post.scheduleAt || task.scheduleAt || '')
    const account = (await deps.accounts()).find((entry) => entry.uid === post.uid)
    const held = settings.paused || account?.paused
    // 暂停期间时间过了（或者快到了来不及）：恢复后重新排
    if (!Number.isFinite(at) || at - now < MIN_LEAD_MS) {
      if (held) return Object.assign(post, { error: settings.paused ? '全部暂停中' : '这个号暂停了' })
      Object.assign(post, { status: 'ready', at: now })
      const product = await productFor(item, publish, post)
      return await schedule(job, item, post, product, settings)
    }
    if (held) return Object.assign(post, { error: settings.paused ? '全部暂停中，恢复后才会提交' : '这个号暂停了，恢复后才会提交' })
    if (at - now > SUBMIT_AHEAD_MS) return
    const [result] = await deps.submit([post.taskId])
    if (result && SENT_STATES.has(result.state)) {
      await settingsStore.mutate((db) => {
        db.failures = { ...(db.failures || {}), [post.uid]: 0 }
      })
      return Object.assign(post, { status: 'published', error: undefined, at: deps.now() })
    }
    return await failed(post, result?.error?.message || '提交失败')
  }
}

/** 往前推一步；返回这一步是不是全做完了 */
export async function advanceLaunchPublish(job: LaunchJob, item: LaunchItem, extra: { costCny?: number } = {}): Promise<boolean> {
  const publish = item.publish
  if (!publish) return true
  const settings = await settingsStore.read()
  for (const entry of publish.listings) {
    if (FINAL_LISTING.has(entry.status)) continue
    try {
      await stepListing(job, item, entry, settings, extra.costCny)
    } catch (error) {
      Object.assign(entry, { status: 'failed', error: messageOf(error), at: deps.now() })
    }
  }
  for (const post of publish.posts) {
    if (FINAL_POST.has(post.status)) continue
    try {
      await stepPost(job, item, publish, post, settings)
    } catch (error) {
      Object.assign(post, { error: messageOf(error) })
    }
  }
  return launchPublishFinished(publish)
}

/* ------------------------------------------------------------------ 发布计划 */

export type { LaunchPublishSettings }

export async function launchPublishPlan(jobs: LaunchJob[]): Promise<LaunchPublishPlan> {
  const settings = await settingsStore.read()
  const accounts = await deps.accounts().catch(() => [] as MatrixAccountSettings[])
  const tasks = await deps.tasks().catch(() => [] as CreatokPublishTask[])
  const now = deps.now()
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const posts: Array<LaunchPost & { jobId: string; itemId: string; productName: string; thumb?: string }> = []
  const listings: Array<LaunchListingState & { jobId: string; itemId: string; productName: string; thumb?: string }> = []
  const people = new Map<string, LaunchPlanAccount>()
  const remember = (uid: string, name: string, market?: LaunchMarket) => {
    const known: LaunchPlanAccount = people.get(uid) || { uid, name: name || uid, markets: [] as LaunchMarket[], settings: accounts.find((entry) => entry.uid === uid) || normalizeMatrixAccount(uid), failures: settings.failures?.[uid] || 0, days: Array(7).fill(0) }
    if (market && !known.markets.includes(market)) known.markets.push(market)
    people.set(uid, known)
  }
  for (const [market, target] of Object.entries(settings.targets) as Array<[LaunchMarket, LaunchTargets[LaunchMarket]]>) for (const account of target?.accounts || []) remember(account.uid, account.name, market)
  for (const job of jobs) {
    for (const item of job.items) {
      const thumb = item.images[0] || item.sourceImagePath
      for (const post of item.publish?.posts || []) {
        posts.push({ ...post, jobId: job.id, itemId: item.id, productName: item.productName, thumb })
        remember(post.uid, post.accountName, post.market)
      }
      for (const entry of item.publish?.listings || []) listings.push({ ...entry, jobId: job.id, itemId: item.id, productName: item.productName, thumb })
    }
  }
  for (const task of tasks) {
    if (!task.connectionUid || !task.scheduleAt || ['failed', 'cancelled'].includes(task.state)) continue
    const person = people.get(task.connectionUid)
    if (!person) continue
    const day = Math.floor((Date.parse(task.scheduleAt) - start.getTime()) / 86_400_000)
    if (day >= 0 && day < 7) person.days[day] += 1
  }
  return {
    paused: Boolean(settings.paused),
    autoAck: Boolean(settings.autoAck),
    accounts: [...people.values()],
    posts: posts.sort((a, b) => (a.scheduleAt || '9').localeCompare(b.scheduleAt || '9') || b.at - a.at),
    listings: listings.sort((a, b) => b.at - a.at),
    dayStart: start.getTime(),
  }
}

export async function resumeLaunchAccount(uid: string) {
  const { publishMatrixService } = await import('../tiktok-publisher/matrix')
  await publishMatrixService.saveAccounts([{ uid, paused: false }])
  await settingsStore.mutate((db) => {
    db.failures = { ...(db.failures || {}), [uid]: 0 }
  })
}
