// 每位达人和我们几家店的往来：谁邀约过、寄过样、出过几单、卖的哪几类。找达人和「给老达人发新品」一起用。
import { goodsOf, type CreatorShopLink, type GoodsKind } from '../../../shared/creatorFit'
import { isDeadOrder } from '../../../shared/creatorMoney'
import { isShipped } from '../../../shared/creatorHubFulfillment'
import { creatorHubRepo } from './repo'

export type CreatorSales = Map<string, { orders: number; kinds: GoodsKind[] }>

const SALES_TTL = 5 * 60_000
const LINKS_TTL = 60_000
let sales: { at: number; value: Promise<CreatorSales> } | undefined
let base: { at: number; value: Promise<Map<string, CreatorShopLink[]>> } | undefined

async function readSales(): Promise<CreatorSales> {
  const titles = new Map<string, GoodsKind[]>()
  const out = new Map<string, { ids: Set<string>; kinds: Set<GoodsKind> }>()
  for (const order of await creatorHubRepo.readOrders()) {
    if (isDeadOrder(order) || !order.creatorId) continue
    const key = `${order.shopId}:${order.creatorId}`
    let entry = out.get(key)
    if (!entry) out.set(key, entry = { ids: new Set(), kinds: new Set() })
    entry.ids.add(order.orderId)
    const title = order.productTitle || ''
    let kinds = titles.get(title)
    if (!kinds) titles.set(title, kinds = goodsOf(title))
    for (const kind of kinds) entry.kinds.add(kind)
  }
  return new Map([...out].map(([key, entry]) => [key, { orders: entry.ids.size, kinds: [...entry.kinds] }]))
}

/** 每位达人在每家店出过几单（取消、退掉的不算）、卖的哪几类；键是「店:达人」 */
export function creatorSales(): Promise<CreatorSales> {
  if (sales && Date.now() - sales.at < SALES_TTL) return sales.value
  const entry = { at: Date.now(), value: readSales() }
  sales = entry
  entry.value.catch(() => { if (sales === entry) sales = undefined })
  return entry.value
}

async function readLinks() {
  const { outreachRepo } = await import('../creator-outreach/repo')
  const names = new Map(creatorHubRepo.listShops().map((shop) => [shop.id, shop.name]))
  const all = new Map<string, CreatorShopLink>()
  const linkOf = (shopId: string, creatorId: string) => {
    const key = `${shopId}:${creatorId}`
    let link = all.get(key)
    if (!link) all.set(key, link = { shopId, shopName: names.get(shopId) || '', samples: 0, orders: 0 })
    return link
  }
  for (const mark of outreachRepo.marks()) if (names.has(mark.shopId)) Object.assign(linkOf(mark.shopId, mark.creatorId), { invitedAt: mark.invitedAt, messagedAt: mark.messagedAt })
  for (const sample of creatorHubRepo.listSamples()) if (sample.creatorId && names.has(sample.shopId) && isShipped(sample)) linkOf(sample.shopId, sample.creatorId).samples += 1
  for (const [key, row] of await creatorSales()) {
    const at = key.indexOf(':')
    if (names.has(key.slice(0, at))) Object.assign(linkOf(key.slice(0, at), key.slice(at + 1)), { orders: row.orders, kinds: row.kinds.length ? row.kinds : undefined })
  }
  const out = new Map<string, CreatorShopLink[]>()
  for (const [key, link] of all) {
    const id = key.slice(link.shopId.length + 1)
    out.set(id, [...(out.get(id) || []), link])
  }
  return out
}

/** 按达人编号查他和几家店的往来；一分钟内给同一份（调用方拿它判断要不要重算） */
export function creatorLinks(): Promise<Map<string, CreatorShopLink[]>> {
  if (base && Date.now() - base.at < LINKS_TTL) return base.value
  const entry = { at: Date.now(), value: readLinks() }
  base = entry
  entry.value.catch(() => { if (base === entry) base = undefined })
  return entry.value
}

/** 刚发过邀约、同步过订单，或测试里换了数据：下次重新读 */
export function resetCreatorLinks() { sales = undefined; base = undefined }
