/**
 * 按新品类找新达人：项链、手链、脚链、戒指的主推款，各列一份候选名单，变成一条「待批准」。
 *
 * - 名单从两处来：本机存过的达人、达人广场按品类词搜到的。搜索只读，限次数；要拖滑块就停一天并提醒你，登录过期就停到你重新登录
 * - 联系过、合作过、拉黑、自己的号都不要；没看到他拍过这个品类的也不要
 * - 发邀约永远要你批准：这里只出名单，不发任何东西
 */
import type { CreatorHubPoolCreator } from '../../../shared/creatorHub'
import type { CreatorHubMarketQuery } from '../../../shared/creatorHubFind'
import { aiManagerDayKey, type AiManagerSettings } from '../../../shared/aiManager'
import { growthKindOf } from '../../../shared/aiManagerGrowth'
import { INVITE_COOLDOWN_DAYS, MESSAGE_QUIET_DAYS, type OutreachMark } from '../../../shared/creatorOutreach'
import { createJsonStore } from '../content-hub/stores'
import { productKind } from './comeback'

const HOUR = 3_600_000
const DAY = 24 * HOUR

export const SCOUT_KINDS = ['necklace', 'bracelet', 'anklet', 'ring'] as const
export type ScoutKind = (typeof SCOUT_KINDS)[number]
export const SCOUT_KIND_ZH: Record<ScoutKind, string> = { necklace: '项链', bracelet: '手链', anklet: '脚链', ring: '戒指' }
const WORDS: Record<ScoutKind, [vn: string, en: string]> = { necklace: ['dây chuyền', 'necklace'], bracelet: ['vòng tay', 'bracelet'], anklet: ['lắc chân', 'anklet'], ring: ['nhẫn', 'ring'] }

/** 同一个店、同一个品类几天搜一次；全部店一天最多几次、两次至少隔多久 */
export const SCOUT_REPEAT_DAYS = 7
export const SCOUT_PER_DAY = 3
export const SCOUT_GAP_MS = 30 * 60_000
/** 一份名单最多几位；不到这么多就先不提 */
export const SCOUT_LIST = 30
export const SCOUT_LIST_MIN = 5

/** 时尚配饰、珠宝（和 creators.ts 的 goodsQuery 同两个大类） */
export function scoutQuery(kind: ScoutKind, shopId: string, region?: string): CreatorHubMarketQuery {
  return { shopId, keyword: WORDS[kind][String(region || '').toUpperCase() === 'VN' ? 0 : 1], categoryIds: ['605248', '953224'], sort: 'units' }
}

/* ------------------------------------------------------------------ 打分 */

export type ScoutRow = Pick<CreatorHubPoolCreator, 'creatorId' | 'handle' | 'nickname' | 'avatar' | 'followers' | 'unitsSold' | 'topVideos' | 'invitedIn90d' | 'collaborated' | 'blockedByShop' | 'lastSeenAt'> & { platformFulfillmentRate?: number }
export type ScoutPerson = Pick<ScoutRow, 'creatorId' | 'handle' | 'nickname' | 'avatar' | 'followers' | 'unitsSold'> & { kindVideos: number; fulfillment?: number; score: number }

/** 他最近带货的视频里，几条是这个品类的 */
export const kindVideos = (row: Pick<ScoutRow, 'topVideos'>, kind: ScoutKind) =>
  (row.topVideos || []).filter((video) => (video.products?.length ? video.products : [video.title]).some((title) => productKind(title || '') === kind)).length

/** 平台显示的履约率低于这个数的不找 */
const BAD_FULFILLMENT = 0.3

export function scoutScore(row: ScoutRow, videos: number, band: [number, number]) {
  // 同品类 45、卖得动 25、履约 15（没记录给一半不到）、粉丝和现在出单的达人差不多 15
  const units = Math.min(1, Math.log10(1 + Math.max(0, row.unitsSold || 0)) / 4)
  const [low, high] = band
  const off = row.followers < low ? low / Math.max(1, row.followers) : row.followers > high ? row.followers / high : 1
  const fans = Math.max(0, 1 - Math.log10(off))
  return Math.round(Math.min(3, videos) * 15 + units * 25 + (row.platformFulfillmentRate ?? 0.4) * 15 + fans * 15)
}

/** 出单达人的粉丝段（去掉两头各两成）；人太少用常见的一段 */
export function followerBand(followers: number[]): [number, number] {
  const list = followers.filter((value) => value > 0).sort((a, b) => a - b)
  if (list.length < 5) return [2_000, 100_000]
  return [list[Math.floor((list.length - 1) * 0.2)]!, list[Math.ceil((list.length - 1) * 0.8)]!]
}

export type ScoutAvoid = {
  now: number
  /** 几个店一起看 */
  marks: OutreachMark[]
  /** 申请过样品、拍过、出过单的：不算新达人 */
  known: Set<string>
  blocked: Set<string>
  /** 正在聊、已经在邀约队伍里的 */
  busy: Set<string>
  ownHandles: Set<string>
}

export function rankScout(input: { kind: ScoutKind; rows: ScoutRow[]; band: [number, number]; avoid: ScoutAvoid; limit?: number }): ScoutPerson[] {
  const { avoid } = input
  const contacted = new Set(avoid.marks.filter((mark) => (mark.invitedAt || 0) > avoid.now - INVITE_COOLDOWN_DAYS * DAY || (mark.messagedAt || 0) > avoid.now - MESSAGE_QUIET_DAYS * DAY).map((mark) => mark.creatorId))
  // 几个店、几次搜索都见过的：任何一处说邀约过、合作过、拉黑都算，数字用最新的
  const people = new Map<string, ScoutRow>()
  for (const row of input.rows) {
    const old = people.get(row.creatorId)
    const fresh = !old || row.lastSeenAt >= old.lastSeenAt ? row : old
    people.set(row.creatorId, {
      ...fresh, invitedIn90d: Boolean(row.invitedIn90d || old?.invitedIn90d), collaborated: Boolean(row.collaborated || old?.collaborated), blockedByShop: Boolean(row.blockedByShop || old?.blockedByShop),
      platformFulfillmentRate: fresh.platformFulfillmentRate ?? row.platformFulfillmentRate ?? old?.platformFulfillmentRate,
    })
  }
  const out: ScoutPerson[] = []
  for (const row of people.values()) {
    if (!/^\d+$/.test(row.creatorId) || !row.handle || avoid.ownHandles.has(row.handle.toLowerCase())) continue
    if (row.invitedIn90d || row.collaborated || row.blockedByShop || contacted.has(row.creatorId) || avoid.known.has(row.creatorId) || avoid.blocked.has(row.creatorId) || avoid.busy.has(row.creatorId)) continue
    if (row.platformFulfillmentRate !== undefined && row.platformFulfillmentRate < BAD_FULFILLMENT) continue
    const videos = kindVideos(row, input.kind)
    if (!videos) continue
    out.push({ creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar, followers: row.followers, unitsSold: row.unitsSold, kindVideos: videos, fulfillment: row.platformFulfillmentRate, score: scoutScore(row, videos, input.band) })
  }
  return out.sort((a, b) => b.score - a.score || b.unitsSold - a.unitsSold || a.creatorId.localeCompare(b.creatorId)).slice(0, input.limit ?? SCOUT_LIST)
}

/* ------------------------------------------------------------------ 主推款 */

export type ScoutTarget = { code: string; kind: ScoutKind; shopId: string; productId: string; title: string; thumb?: string; stock: number }

/** 主推款里的新品类：每款只由卖得最多的那个店去请，免得几个店请同一批人 */
export async function scoutTargets(shopIds: string[]): Promise<ScoutTarget[]> {
  const { growth } = await import('./growth/service')
  const codes = await growth.mainCodes()
  if (!codes.length || !shopIds.length) return []
  const { storeProductsRepo } = await import('../store-products/repo')
  const links = storeProductsRepo.byCodes(codes, shopIds)
  return codes.flatMap((code): ScoutTarget[] => {
    const best = (links.get(code) || [])
      .filter(({ product, stock }) => product.status === 'live' && stock > 0)
      // 一个链接只有这一款的优先：好几款混在一起，达人不知道推哪款
      .sort((a, b) => Number(b.product.codes.length === 1) - Number(a.product.codes.length === 1) || (b.product.sold || 0) - (a.product.sold || 0) || b.stock - a.stock)[0]
    if (!best) return []
    const kind = growthKindOf(best.product.title, true)
    if (!(SCOUT_KINDS as readonly string[]).includes(kind)) return []
    return [{ code, kind: kind as ScoutKind, shopId: best.product.shopKey, productId: best.product.productId, title: best.product.title, thumb: best.product.images?.[0]?.thumb, stock: best.stock }]
  })
}

/* ------------------------------------------------------------------ 去达人广场搜 */

type Stop = { kind: 'verify' | 'login' | 'failed'; at: number; name: string }
type Db = { found: Record<string, { at: number; rows: ScoutRow[] }>; searches: number[]; stops: Record<string, Stop> }
const store = createJsonStore<Db>('ai-manager-creator-scout.json', () => ({ found: {}, searches: [], stops: {} }), (db) => ({
  found: db?.found && typeof db.found === 'object' ? db.found : {},
  searches: Array.isArray(db?.searches) ? db.searches.filter(Number.isFinite) : [],
  stops: db?.stops && typeof db.stops === 'object' ? db.stops : {},
}))
const STOP_MS: Record<Stop['kind'], number> = { verify: DAY, login: HOUR, failed: 6 * HOUR }

/** 搜到的人（所有店合在一起） */
export async function scoutFound(kind: ScoutKind): Promise<ScoutRow[]> {
  const db = await store.read()
  return Object.entries(db.found).filter(([key]) => key.endsWith(`:${kind}`)).flatMap(([, item]) => item.rows)
}

type TickDeps = {
  /** 登录有效、店长在管的店 */
  shops: Array<{ id: string; name: string; region?: string }>
  targets: (shopIds: string[]) => Promise<ScoutTarget[]>
  search: (query: CreatorHubMarketQuery) => Promise<ScoutRow[]>
}
let lastLook = 0

/** 每分钟都会问一次；够间隔、没到上限、有主推款缺名单时才真的搜一次。返回搜了哪个店的什么 */
export async function scoutTick(settings: Pick<AiManagerSettings, 'enabled' | 'areas' | 'permissions' | 'caps'>, deps: TickDeps, now = Date.now()) {
  // 会用店铺账号去平台搜：单独一个开关，默认关，只能在电脑上开。关着时照样用本机已有的达人出名单
  if (!settings.caps.creators.scoutSearch) return null
  if (!settings.enabled || !settings.areas.creators || settings.permissions.creator_invite === 'off') return null
  const hour = new Date(now).getHours()
  // 主推款不常变：没事做的时候 10 分钟才看一次
  if (hour < 9 || hour >= 21 || Math.abs(now - lastLook) < 10 * 60_000) return null
  lastLook = now
  const db = await store.read()
  const today = db.searches.filter((at) => at > now - DAY)
  if (today.length >= SCOUT_PER_DAY || today.some((at) => at > now - SCOUT_GAP_MS)) return null
  // 登录过期的店本来就不在 shops 里，重新登录后才会再出现
  const stopped = (id: string) => { const stop = db.stops[id]; return Boolean(stop) && now - stop!.at < STOP_MS[stop!.kind] }
  const shops = deps.shops.filter((shop) => !stopped(shop.id))
  const target = (await deps.targets(deps.shops.map((shop) => shop.id))).find((item) => shops.some((shop) => shop.id === item.shopId) && now - (db.found[`${item.shopId}:${item.kind}`]?.at || 0) >= SCOUT_REPEAT_DAYS * DAY)
  if (!target) return null
  const shop = shops.find((item) => item.id === target.shopId)!
  // 先记一次再搜：搜到一半关了软件也算用掉一次
  await store.mutate((state) => { state.searches = [...state.searches.filter((at) => at > now - DAY), now] })
  try {
    const rows = await deps.search(scoutQuery(target.kind, shop.id, shop.region))
    await store.mutate((state) => {
      state.found[`${shop.id}:${target.kind}`] = { at: now, rows: rows.slice(0, 200) }
      delete state.stops[shop.id]
    })
    return { shopId: shop.id, kind: target.kind, ok: true as const, count: rows.length }
  } catch (error) {
    const text = String((error as Error)?.message || error)
    const kind: Stop['kind'] = /VERIFY/.test(text) ? 'verify' : /LOGIN/.test(text) ? 'login' : 'failed'
    await store.mutate((state) => { state.stops[shop.id] = { kind, at: now, name: shop.name } })
    console.warn('[ai-manager] creator scout stopped', { shopId: shop.id, kind, error: text.slice(0, 160) })
    return { shopId: shop.id, kind: target.kind, ok: false as const, stop: kind }
  }
}

/** 要你动手才能接着找的：拖滑块、重新登录 */
export async function scoutAlerts(now = Date.now()) {
  const db = await store.read()
  return Object.entries(db.stops).filter(([, stop]) => stop.kind !== 'failed' && now - stop.at < DAY).map(([shopId, stop]) => ({
    // 同一个店、同一种情况一天只提醒一次
    key: `creators:scout:${shopId}:${stop.kind}:${aiManagerDayKey(stop.at)}`,
    kind: 'data_stale' as const,
    level: 'warning' as const,
    title: stop.kind === 'verify' ? `「${stop.name}」找新达人停下了：要你拖一下滑块` : `「${stop.name}」找新达人停下了：要重新登录`,
    detail: stop.kind === 'verify' ? '去达人中心「找达人」搜一次，按提示拖好滑块；店长一天后再接着找。' : '去达人中心把这个店重新登录，登录好了店长会接着找。',
    route: stop.kind === 'verify' ? '/plugins/tiktok-creator-hub?tab=discover' : '/plugins/tiktok-creator-hub?tab=shops',
  }))
}

export function resetScoutForTest() { lastLook = 0; store.resetCache() }
