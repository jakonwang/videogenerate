/** 「今天最值得联系的人」：三组人怎么挑见 shared/creatorPicks.ts。订单和达人库都大，放后台线程算，算一次用 10 分钟。 */
import type { CreatorHubPoolCreator, CreatorHubPoolRow } from '../../../shared/creatorHub'
import { fitOf, goodsOf, type CreatorShopLink, type GoodsKind } from '../../../shared/creatorFit'
import { buildPool, platformRates } from '../../../shared/creatorHubDiscovery'
import { emptyPicks, isFreshPick, lastVideoOf, pickRank, pickSellers, PICK_GROUP_MAX, PICK_REST_DAYS, videoTimeOf, type CreatorPicks, type PickHistory, type PickPerson } from '../../../shared/creatorPicks'
import { isDeadOrder, moneyWindow, tallyMoney, type Money } from '../../../shared/creatorMoney'
import { isShipped } from '../../../shared/creatorHubFulfillment'
import { outreachRepo } from '../creator-outreach/repo'
import { offload } from './hubWorker'
import { crmRows, outreachMarks } from './ledgerSources'
import { shopFacts } from './moneyFacts'
import { isOwnCreator } from './ownAccounts'
import { creatorHubRepo, ordersVersion } from './repo'

const DAY = 86_400_000
const FRESH_MS = 10 * 60_000
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))

type History = PickHistory & { nickname: string; ids: Set<string>; videoIds: Set<string>; kindSet: Set<GoodsKind> }
let historyCache: { version: string; rows: Map<string, History> } | undefined

/** 每位达人在每家店：出过几单、靠视频几单、最近一条挂车视频哪天发的 */
async function readHistory(now: number): Promise<Map<string, History>> {
  const version = `${ordersVersion()}|${creatorHubRepo.listShops().map((shop) => `${shop.id}:${shop.stageSyncedAt?.videos || shop.lastSyncAt || 0}`).join(',')}`
  if (historyCache?.version === version) return historyCache.rows
  const rows = new Map<string, History>()
  const titles = new Map<string, GoodsKind[]>()
  for (const [index, order] of (await creatorHubRepo.readOrders()).entries()) {
    if (index % 5000 === 4999) await breathe()
    if (!order.creatorId || isDeadOrder(order)) continue
    const key = `${order.shopId}:${order.creatorId}`
    let row = rows.get(key)
    if (!row) rows.set(key, row = { shopId: order.shopId, creatorId: order.creatorId, handle: order.creatorHandle, nickname: order.creatorNickname, orders: 0, videoOrders: 0, gmv: 0, kinds: [], ids: new Set(), videoIds: new Set(), kindSet: new Set() })
    row.ids.add(order.orderId)
    row.gmv += order.amount || 0
    const title = order.productTitle || ''
    let kinds = titles.get(title)
    if (!kinds) titles.set(title, kinds = goodsOf(title))
    for (const kind of kinds) row.kindSet.add(kind)
    if (order.contentType !== 'video') continue
    row.videoIds.add(order.orderId)
    const at = order.contentId ? videoTimeOf({ itemId: order.contentId }, now) : undefined
    if (at && at > (row.lastVideoAt || 0)) row.lastVideoAt = at
  }
  // 还没出单的新视频也算「还在发」
  const fresh = new Map<string, number>()
  for (const video of creatorHubRepo.listVideos()) fresh.set(`${video.shopId}:${video.creatorId}`, Math.max(fresh.get(`${video.shopId}:${video.creatorId}`) || 0, video.postedAt || 0))
  for (const [key, row] of rows) {
    row.orders = row.ids.size
    row.videoOrders = row.videoIds.size
    row.kinds = [...row.kindSet]
    if ((fresh.get(key) || 0) > (row.lastVideoAt || 0)) row.lastVideoAt = fresh.get(key)
  }
  historyCache = { version, rows }
  return rows
}

const blank = (shopId: string, creatorId: string, handle: string, nickname: string): CreatorHubPoolCreator => ({
  id: `${shopId}:${creatorId}`, shopId, creatorId, handle, nickname, followers: 0, categories: [], unitsSold: 0, avgViews: 0, medianViews: 0, liveAvgViewers: 0, topAges: [], risingStar: false, invitedIn90d: false, collaborated: false,
  blockedByShop: false, topVideos: [], starred: false, sources: [], firstSeenAt: 0, lastSeenAt: 0,
} as CreatorHubPoolCreator)

let cached: { key: string; at: number; value: CreatorPicks } | undefined

async function compute(input: { shopId?: string; goods: Record<string, GoodsKind[]> }): Promise<CreatorPicks> {
  const now = Date.now()
  const all = creatorHubRepo.listShops()
  const marks = outreachMarks()
  const busy = new Set(all.flatMap((shop) => [...outreachRepo.busyCreators(shop.id, 'invite'), ...outreachRepo.busyCreators(shop.id, 'message')]))
  // 刚发完邀约、改了资料、同步过数据都会重算
  const key = JSON.stringify([input, creatorHubRepo.changeStamp(), busy.size, Object.values(marks).reduce((sum, mark) => sum + (mark.invitedAt || 0) % 1e9 + (mark.messagedAt || 0) % 1e9, 0), Math.floor(now / FRESH_MS)])
  if (cached?.key === key) return cached.value
  const shops = all.filter((shop) => !input.shopId || shop.id === input.shopId)
  if (!shops.length) return emptyPicks()
  const regions = new Map(all.map((shop) => [shop.id, shop.region]))
  const names = new Map(all.map((shop) => [shop.id, shop.name]))
  const own = isOwnCreator()
  const history = await readHistory(now)
  await breathe()
  const samples = creatorHubRepo.listSamples()
  const crm = crmRows()
  await breathe()
  const profiles = creatorHubRepo.listProfiles()
  const blocked = new Set(profiles.filter((row) => row.blocked).map((row) => row.creatorId))

  const links = new Map<string, CreatorShopLink[]>()
  const linkOf = (shopId: string, creatorId: string) => {
    let list = links.get(creatorId)
    if (!list) links.set(creatorId, list = [])
    let link = list.find((item) => item.shopId === shopId)
    if (!link) list.push(link = { shopId, shopName: names.get(shopId) || '', samples: 0, orders: 0 })
    return link
  }
  const recent = new Set<string>()
  for (const [id, mark] of Object.entries(marks)) {
    const at = id.indexOf(':')
    const creatorId = id.slice(at + 1)
    Object.assign(linkOf(id.slice(0, at), creatorId), { invitedAt: mark.invitedAt, messagedAt: mark.messagedAt })
    if (now - Math.max(mark.invitedAt || 0, mark.messagedAt || 0) < PICK_REST_DAYS * DAY) recent.add(creatorId)
  }
  const applied = new Set<string>()
  for (const sample of samples) { applied.add(`${sample.shopId}:${sample.creatorId}`); if (sample.creatorId && isShipped(sample)) linkOf(sample.shopId, sample.creatorId).samples += 1 }
  for (const row of history.values()) Object.assign(linkOf(row.shopId, row.creatorId), { orders: row.orders, kinds: row.kinds.length ? row.kinds : undefined })

  const skip = (row: { creatorId: string; handle: string }) => !/^\d+$/.test(row.creatorId) || !row.handle || own(row) || blocked.has(row.creatorId) || busy.has(row.creatorId) || recent.has(row.creatorId)
  const known = (shopId: string, creatorId: string) => applied.has(`${shopId}:${creatorId}`) || Boolean(links.get(creatorId)?.some((link) => link.shopId === shopId))
  const { back, cross } = pickSellers({ shops: shops.map((shop) => ({ id: shop.id, goods: input.goods[shop.id] || [], region: shop.region })), history: [...history.values()].map((row) => ({ ...row, region: regions.get(row.shopId) })), skip, known, now })

  // 平台资料：同一个人在哪家店的达人库里都行，拿最新的
  const pool = await creatorHubRepo.readPool()
  await breathe()
  const best = new Map<string, CreatorHubPoolCreator>()
  for (const row of pool) { const old = best.get(row.creatorId); if (!old || row.lastSeenAt > old.lastSeenAt) best.set(row.creatorId, row) }
  const rates = platformRates(samples)
  const contacts = creatorHubRepo.listContacts()
  const rowsOf = (people: Array<{ shopId: string; creatorId: string }>): CreatorHubPoolRow[] => {
    const wanted = people.map(({ shopId, creatorId }) => {
      const source = best.get(creatorId)
      const past = links.get(creatorId)?.map((link) => history.get(`${link.shopId}:${creatorId}`)).find(Boolean)
      const base = blank(shopId, creatorId, source?.handle || past?.handle || '', source?.nickname || past?.nickname || past?.handle || '')
      // 和哪家店的关系只认那家店自己那份
      return source ? { ...source, id: base.id, shopId, ...(source.shopId === shopId ? {} : { invitedIn90d: false, collaborated: false, blockedByShop: false, starred: false, lists: undefined, sources: [] }) } : base
    })
    return buildPool({ pool: wanted, crm, profiles, samples, contacts, rates }).map((row) => {
      const list = links.get(row.creatorId) || []
      const perf = crm.find((item) => item.creatorId === row.creatorId && (item.creatorAvatar || item.followers))
      const mine = list.find((link) => link.shopId === row.shopId)
      const goods = input.goods[row.shopId] || []
      return {
        ...row,
        avatar: row.avatar || perf?.creatorAvatar,
        followers: row.followers || perf?.followers || 0,
        // 邀约页靠它分「发邀约 / 改发私信」
        collaborated: row.collaborated || Boolean(mine?.orders || mine?.samples),
        links: list.filter((link) => link.shopId !== row.shopId),
        fit: goods.length ? fitOf({ videos: row.topVideos, categories: row.categories, videoGmv: row.videoGmv, liveGmv: row.liveGmv, goods, links: list }) : undefined,
      }
    })
  }

  // 近 90 天净赚：和达人账同一份
  const books = new Map<string, Map<string, Money>>()
  const bookOf = async (shopId: string) => {
    let book = books.get(shopId)
    if (!book) {
      const { facts, coveredFrom, shop } = await shopFacts(shopId)
      books.set(shopId, book = tallyMoney(facts, moneyWindow(90, now, coveredFrom, shop.timezone).range, 'creator'))
    }
    return book
  }
  const out = emptyPicks()
  out.at = now
  for (const [group, list] of [['back', back], ['cross', cross]] as const) {
    const top = list.slice(0, PICK_GROUP_MAX)
    const people: PickPerson[] = []
    for (const [index, row] of rowsOf(top).entries()) {
      const seller = top[index]!
      const netShopId = seller.fromShopId || seller.shopId
      const money = (await bookOf(netShopId)).get(`${netShopId}:${seller.creatorId}`)
      people.push({ row, orders: seller.orders, gmv: seller.gmv, fromShopId: seller.fromShopId, fromShopName: seller.fromShopId && names.get(seller.fromShopId), net: money?.net, netComplete: money?.complete, netShopId, lastVideoAt: seller.lastVideoAt })
    }
    out.groups[group] = { total: list.length, rows: people }
  }

  // 新人：达人库里在卖同类货、和哪家店都没来往过的；每人只放到最对口的那家店
  const taken = new Set([...back, ...cross].map((row) => row.creatorId))
  const fresh: Array<{ shopId: string; creatorId: string; rank: number }> = []
  let index = 0
  for (const row of best.values()) {
    if (++index % 400 === 0) await breathe()
    if (taken.has(row.creatorId) || links.has(row.creatorId) || !row.topVideos.length || skip(row)) continue
    let pick: (typeof fresh)[number] | undefined
    for (const shop of shops) {
      const goods = input.goods[shop.id] || []
      if (!goods.length || shop.region !== regions.get(row.shopId) || applied.has(`${shop.id}:${row.creatorId}`)) continue
      const full = { ...row, platformFulfillmentRate: row.marketFulfillmentRate ?? rates.get(row.creatorId) ?? rates.get(row.handle.toLowerCase()), blocked: false, ourSamples: 0, ourFulfilled: 0, ourOverdue: 0, fit: fitOf({ videos: row.topVideos, categories: row.categories, videoGmv: row.videoGmv, liveGmv: row.liveGmv, goods }) } as CreatorHubPoolRow
      if (!isFreshPick(full, now)) continue
      const rank = pickRank(full, now)
      if (!pick || rank > pick.rank) pick = { shopId: shop.id, creatorId: row.creatorId, rank }
    }
    if (pick) fresh.push(pick)
  }
  fresh.sort((a, b) => b.rank - a.rank)
  out.groups.fresh = { total: fresh.length, rows: rowsOf(fresh.slice(0, PICK_GROUP_MAX)).map((row) => ({ row, orders: 0, lastVideoAt: lastVideoOf(row, now) })) }
  cached = { key, at: now, value: out }
  return out
}

export const creatorPicksService = {
  compute: (input: Parameters<typeof compute>[0]) => offload('picks.compute', [input], () => compute(input)),
}
