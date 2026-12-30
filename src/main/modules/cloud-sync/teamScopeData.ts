import { shopMarketOf } from '../../../shared/shopMarket'
import type { TeamRelayActor } from '../../../shared/cloud/team'

/**
 * 子账号「只看部分店铺」：各模块认店的编号不一样，都在这里对成同一个 shopKey。
 *
 * - 成员记录里存的 shopKey = sellerInventory.listShops() 的 shopKey = 达人中心店铺的 id（达人各表里的 shopId 也是它）
 * - 商品管理的商品编号是 `平台:shopKey:商品编号`，规格、达人各行的编号都带 shopKey 前缀
 * - 投放用 TikTok 的店铺编号 storeId：按「店铺」页存的（或自动认出来的）对应关系换
 * - 视频发布的账号没有店铺：看它发过的带货视频挂的是哪家店的商品
 */
export type TeamShopRecord = { id: string; name: string; region?: string; timezone?: string; /** 平台上的店铺编号、卖家编号 */ otherIds?: string[] }
type Campaign = { id: string; storeId: string; bindingId: string; name?: string }
type Task = Record<string, any> & { id: string }

export type TeamScopeDeps = {
  shops: () => Promise<TeamShopRecord[]>
  /** 这家店在投放里的 storeId；没对上是空 */
  adStoreOf: (shopKey: string) => Promise<string>
  adBindings: () => Promise<Array<{ id: string; storeId: string; advertiserId: string; storeName: string; advertiserName: string }>>
  campaigns: () => Promise<Campaign[]>
  recommendation: (id: string) => Promise<{ campaignId: string } | null | undefined>
  /** 「我自己改过」那条记录是哪个系列的 */
  adChangeCampaign: (id: string) => Promise<string | undefined>
  /** 店主定的上架定价 */
  listingPricing: (market?: unknown) => Promise<unknown>
  publishTasks: () => Promise<Task[]>
  /** 平台商品编号 → 在哪几家店 */
  productShops: (productIds: string[]) => Promise<Map<string, string[]>>
  /** 一批商品修改涉及的店（复制的含原来的店） */
  editBatchShops: (batchId: string) => Promise<string[]>
  outreachShop: (id: string) => Promise<string | undefined>
  listingDraft: (id: string) => Promise<{ publishes?: Array<{ shopKey: string }> } | null | undefined>
  uploadRoot: () => Promise<string>
  /** 成员自己建的草稿（还没挂到店上）记在这里 */
  readOwners: () => Promise<Record<string, string>>
  writeOwners: (owners: Record<string, string>) => Promise<void>
}

const ownersPath = async () => (await import('node:path')).join((await import('../../lib/paths')).getAppPaths().dbDir, 'team-draft-owners.json')

const defaults: TeamScopeDeps = {
  async shops() {
    const { creatorHubRepo } = await import('../tiktok-creator-hub/repo')
    const { sellerInventoryService } = await import('../seller-inventory/service')
    const sellerIds = new Map(sellerInventoryService.listShops().map((shop) => [shop.shopKey, shop.state?.sellerId]))
    return creatorHubRepo.listShops().map((shop) => ({ id: shop.id, name: shop.name, region: shop.region, timezone: shop.timezone, otherIds: [shop.shopId, sellerIds.get(shop.id)].filter((id): id is string => Boolean(id)) }))
  },
  async adStoreOf(shopKey) {
    const { sellerInventoryService } = await import('../seller-inventory/service')
    return sellerInventoryService.getAdLink({ shopKey }).adLink?.storeId || ''
  },
  adBindings: async () => (await import('../tiktok-gmv-max/sqlite')).gmvMaxRepo.listBindings(),
  campaigns: async () => (await import('../tiktok-gmv-max/sqlite')).gmvMaxRepo.listCampaigns(),
  recommendation: async (id) => (await import('../tiktok-gmv-max/sqlite')).gmvMaxRepo.getRecommendation(id),
  adChangeCampaign: async (id) => (await import('../tiktok-gmv-max/v2Workspace')).listV2Changes().find((item) => item.id === id)?.campaignId,
  listingPricing: async (market) => (await (await import('../listing-drafts/service')).listingDraftsService.settings()).pricings[shopMarketOf(market)],
  publishTasks: async () => await (await import('../tiktok-publisher/repo')).creatokPublisherRepo.list(),
  async productShops(ids) {
    const { storeProductsService } = await import('../store-products/service')
    const found = new Map<string, string[]>()
    for (let at = 0; at < ids.length; at += 200) {
      for (const row of await storeProductsService.byProductIds(ids.slice(at, at + 200))) found.set(String(row.productId), [...(found.get(String(row.productId)) || []), row.shopKey])
    }
    return found
  },
  async editBatchShops(batchId) {
    const { storeEditsRepo } = await import('../store-edits/repo')
    return storeEditsRepo.batch(batchId).flatMap((row: any) => [row.shopKey, row.source?.shopKey]).filter(Boolean)
  },
  outreachShop: async (id) => (await import('../creator-outreach/repo')).outreachRepo.getTask(id)?.shopId,
  listingDraft: async (id) => await (await import('../listing-drafts/service')).listingDraftsService.get(id),
  uploadRoot: async () => (await import('node:path')).join((await import('../../lib/paths')).getAppPaths().dataDir, 'web-files'),
  readOwners: async () => (await import('../../lib/storeJson')).readJsonFile<Record<string, string>>(await ownersPath(), {}),
  writeOwners: async (owners) => (await import('../../lib/storeJson')).writeJsonFile(await ownersPath(), owners),
}

let deps = defaults
/** 仅测试使用 */
export function setTeamScopeDepsForTest(next: Partial<TeamScopeDeps> | null) {
  deps = next ? { ...defaults, ...next } : defaults
  owners = null
  seenPaths.clear()
}

/** 拒绝成员时的话：只说这家没开放，不说是哪家 */
export const REFUSED_SHOP = '这家店没有对你开放，请找店主'
export const REFUSED_ITEM = '查不到这一条是哪家店的，或那家店没有对你开放，请找店主'
export const PICK_SHOP = '你管着几家店，请先在上面选一家再看'
export const NO_SHOP = '店主还没给你分配店铺'
export class TeamScopeError extends Error {}
export const refuse = (message: string): never => { throw new TeamScopeError(message) }

/** 发布账号 → 发过哪几家店的商品 */
async function shopsByAccount(tasks: Task[], productShops: (ids: string[]) => Promise<Map<string, string[]>>) {
  const sent = tasks.filter((task) => task.connectionUid && task.state === 'published' && task.productId)
  const known = await productShops(sent.map((task) => String(task.productId)))
  const found = new Map<string, Set<string>>()
  for (const task of sent) for (const key of known.get(String(task.productId)) || []) found.set(task.connectionUid, (found.get(task.connectionUid) || new Set()).add(key))
  return found
}
/** 审批发布用：现在的发布任务、每个账号实际是哪几家店的 */
export async function publishState() {
  const [tasks, shops] = await Promise.all([deps.publishTasks(), deps.shops()])
  return { tasks, shops, accountShops: () => shopsByAccount(tasks, async (ids) => await deps.productShops([...new Set(ids)])) }
}

export type ScopeContext = Awaited<ReturnType<typeof scopeContext>>

/** 一次调用用一份：同一次里反复查的只查一遍 */
export async function scopeContext(actor: TeamRelayActor) {
  const once = <T>(load: () => Promise<T>) => { let value: Promise<T> | undefined; return () => (value ??= load()) }
  const scoped = actor.shops !== null
  const all = await deps.shops()
  const wanted = new Set((actor.shops ?? []).map((shop) => shop.key))
  // 已经删掉的店不算
  const shops = scoped ? all.filter((shop) => wanted.has(shop.id)) : all
  const keys = shops.map((shop) => shop.id)
  const allowed = new Set(keys)
  const tasks = once(deps.publishTasks)
  const campaigns = once(async () => new Map((await deps.campaigns()).map((item) => [item.id, item])))
  const bindings = once(deps.adBindings)
  const stores = once(async () => new Set((await Promise.all(keys.map((key) => deps.adStoreOf(key)))).filter(Boolean)))
  const productCache = new Map<string, string[]>()
  const productShops = async (ids: unknown[]) => {
    const missing = [...new Set(ids.map(String).filter((id) => id && !productCache.has(id)))]
    if (missing.length) {
      const found = await deps.productShops(missing)
      for (const id of missing) productCache.set(id, found.get(id) || [])
    }
    return productCache
  }
  const productIdsOf = (task: Task): string[] => [task.productId, ...(task.photoProducts || []).map((item: any) => item?.id)].filter(Boolean).map(String)
  const accountShops = once(async () => shopsByAccount(await tasks(), productShops))
  /** 同一个号带过别家店的货，就不算只属于他的店 */
  const canAccount = async (uid: unknown) => {
    const owned = (await accountShops()).get(String(uid || ''))
    return Boolean(owned?.size && [...owned].every((key) => allowed.has(key)))
  }
  const canProduct = async (id: unknown) => {
    const list = (await productShops([id])).get(String(id)) || []
    return list.length > 0 && list.some((key) => allowed.has(key))
  }
  const ctx = {
    actor, scoped, shops, keys, allowed,
    seeProfit: actor.switches.includes('seeProfit'),
    foreignShops: all.filter((shop) => !allowed.has(shop.id)),
    tasks, campaigns, bindings, stores, productShops, canAccount, canProduct,
    canShop: (key: unknown) => allowed.has(String(key ?? '')),
    recommendation: deps.recommendation,
    listingDraft: deps.listingDraft,
    editBatchShops: deps.editBatchShops,
    outreachShop: deps.outreachShop,
    adChangeCampaign: deps.adChangeCampaign,
    listingPricing: deps.listingPricing,
    canCampaign: async (id: unknown) => {
      const campaign = (await campaigns()).get(String(id || ''))
      return Boolean(campaign && (await stores()).has(campaign.storeId))
    },
    /** 挂了商品的看商品，没挂的看账号，都没有就看是不是他自己建的 */
    canTask: async (task: Task | undefined) => {
      if (!task) return false
      const products = productIdsOf(task)
      if (products.length) {
        for (const id of products) if (!await canProduct(id)) return false
        // 同一个商品编号只会在一家店；账号明确是别家店的也不给
        const owned = task.connectionUid ? (await accountShops()).get(task.connectionUid) : undefined
        return !owned || [...owned].some((key) => allowed.has(key))
      }
      if (task.connectionUid) return canAccount(task.connectionUid)
      return isOwner(actor.memberId, `task:${task.id}`)
    },
  }
  return ctx
}

/* ------------------------------------------------------------------ 成员自己建的草稿 */
let owners: Record<string, string> | null = null
let writing = Promise.resolve()
const MAX_OWNERS = 20_000
async function loadOwners() { return (owners ??= await deps.readOwners()) }
export async function isOwner(memberId: string, key: string) { return (await loadOwners())[key] === memberId }
export async function rememberOwner(memberId: string, keys: string[]) {
  if (!keys.length) return
  const all = await loadOwners()
  for (const key of keys) all[key] = memberId
  const names = Object.keys(all)
  for (const key of names.slice(0, Math.max(0, names.length - MAX_OWNERS))) delete all[key]
  writing = writing.catch(() => undefined).then(() => deps.writeOwners(all))
  await writing
}

/* ------------------------------------------------------------------ 给成员看过的本地文件：media.publish 只给这些 */
const MAX_PATHS = 20_000
const seenPaths = new Map<string, Set<string>>()
const pathKey = (path: string) => path.trim().replace(/^file:\/+/i, '').replace(/\\/g, '/').toLowerCase()
const isLocalPath = (value: string) => value.length < 1000 && (/^(file:\/\/|[a-z]:[\\/]|\\\\)/i.test(value) || /^\/(users|home|var|private|tmp)\//i.test(value))
/** 只认放文件路径的字段：标题、备注里写的路径不算给他看过 */
const PATH_FIELDS = new Set('path paths file files image images cover covers poster thumb thumbnail thumbnails avatar original sourceImages detailImages uploadImages brandImages descriptionImages mainImages longImages listingImages skuImages productImages sampleImages skuImage'.split(' '))
const isPathField = (key: string) => PATH_FIELDS.has(key) || /(^p|P)aths?$/.test(key)
export function rememberPaths(memberId: string, value: unknown) {
  const seen = seenPaths.get(memberId) || new Set<string>()
  seenPaths.set(memberId, seen)
  walk(value, (text, field) => {
    if (!isPathField(field) || !isLocalPath(text)) return
    const key = pathKey(text)
    seen.delete(key)
    seen.add(key)
  })
  for (const key of seen) {
    if (seen.size <= MAX_PATHS) break
    seen.delete(key)
  }
}
export async function canPath(memberId: string, path: unknown) {
  const key = pathKey(String(path || ''))
  // 带 .. 的一律不认
  if (!key || key.split('/').includes('..')) return false
  return Boolean(seenPaths.get(memberId)?.has(key)) || key.startsWith(`${pathKey(await deps.uploadRoot())}/`)
}

/** 走遍所有文字（对象的键也算） */
export function walk(value: unknown, visit: (text: string, key: string) => void, key = '') {
  if (typeof value === 'string') visit(value, key)
  else if (Array.isArray(value)) for (const item of value) walk(item, visit, key)
  else if (value && typeof value === 'object') for (const [name, item] of Object.entries(value)) { visit(name, '#key'); walk(item, visit, name) }
}
