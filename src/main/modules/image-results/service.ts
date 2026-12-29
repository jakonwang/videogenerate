/**
 * 首图效果（只读）：给每个店铺商品一句建议，给每种拍法算点击率。只提醒，不会自己换图。
 * 大盘会一起涨跌，所以都和同店同品类比；直播间的链接、同一段时间也换过图的商品不当参照。
 */
import type { BrandSwapRecord } from '../../../shared/brandTemplates'
import {
  ADVICE_DAYS, CHANGE_DAYS, changeAdvice, isLiveRoomTitle, levelAdvice, LOOK_DAYS, LOOK_MIN_PRODUCTS, LOOK_MIN_VIEWERS, peersEnough,
  type ImageAdviceResult, type ImageAdviceRow, type ImageLookRow, type PeerTotals,
} from '../../../shared/imageResults'
import { shiftDate, zonedDate, type SiShop } from '../../../shared/sellerInventory'
import { ctrOf, effectWindows, EFFECT_DAYS, EFFECT_MIN_VIEWERS, emptyEffectTotals, judgeEffect, type EffectTotals } from '../../../shared/storeEdits'
import { kindOfTitle } from '../../../shared/viralKinds'
import { storeEditsRepo } from '../store-edits/repo'
import { imageResultsRepo as repo } from './repo'
import { collectUses, saveUses, type ImageUse, type UseSources } from './uses'

type Deps = {
  now: () => number
  shops: () => Promise<Array<Pick<SiShop, 'shopKey' | 'timezone'>>>
  dataVersion: () => Promise<number>
  swaps: () => Promise<BrandSwapRecord[]>
  items: () => Promise<UseSources['items']>
  drafts: () => Promise<UseSources['drafts']>
}
const defaultDeps: Deps = {
  now: () => Date.now(),
  shops: async () => (await import('../seller-inventory/service')).sellerInventoryService.listShops(),
  dataVersion: async () => (await import('../seller-inventory/repo')).sellerInventoryRepo.version(),
  swaps: async () => (await import('../brand-templates/service')).brandTemplatesService.swapRecords(),
  items: async () => (await (await import('../brand-templates/service')).brandTemplatesService.state()).items,
  drafts: async () => await (await import('../listing-drafts/service')).listingDraftsService.list(),
}
let deps: Deps = defaultDeps
export function setImageResultsTestDependencies(next: Partial<Deps>) {
  deps = { ...defaultDeps, ...next }
  cache.clear()
}

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))
const READ_DAYS = 4

/* ------------------------------------------------------------------ 缓存 */

const FRESH_MS = 60_000
const KEEP_MS = 10 * 60_000
const cache = new Map<string, { at: number; stamp: string; version: number; value: Promise<any> }>()
/** 换图有变化马上重算；商品数据在同步时版本一直变，一分钟内先用上次的 */
async function cached<T>(name: string, stamp: string, work: () => Promise<T>): Promise<T> {
  const version = await deps.dataVersion()
  const now = deps.now()
  const known = cache.get(name)
  if (known?.stamp === stamp) {
    const age = now - known.at
    if (age < FRESH_MS || (age < KEEP_MS && known.version === version)) return await known.value
  }
  if (cache.size > 20) cache.clear()
  const value = work()
  cache.set(name, { at: now, stamp, version, value })
  value.catch(() => { if (cache.get(name)?.value === value) cache.delete(name) })
  return await value
}

/* ------------------------------------------------------------------ 一家店 */

type Product = { id: string; kind: string | null; live: boolean; days: Map<string, { viewers: number; clickUsers: number }>; sums: Map<string, EffectTotals>; changes: string[] }

async function adviseShop(shop: Pick<SiShop, 'shopKey' | 'timezone'>, uses: ImageUse[], swaps: BrandSwapRecord[]): Promise<Array<[string, ImageAdviceRow]>> {
  const dateOf = (at: number) => zonedDate(at, shop.timezone)
  const today = dateOf(deps.now())
  const yesterday = shiftDate(today, -1)
  const start = shiftDate(today, -ADVICE_DAYS)
  const recent = shiftDate(today, -CHANGE_DAYS)
  const history = new Map<string, ImageUse[]>()
  for (const use of [...uses].sort((a, b) => a.at - b.at)) if (use.shopKey === shop.shopKey && use.source === 'swap') history.set(use.productId, [...(history.get(use.productId) || []), use])
  const records = new Map(swaps.filter((swap) => swap.shopKey === shop.shopKey).map((swap) => [swap.productId, swap]))
  /** 还在店里的那次换图 */
  const activeSwap = (id: string) => {
    const last = history.get(id)?.at(-1)
    return last && !last.until && dateOf(last.at) >= recent ? dateOf(last.at) : undefined
  }
  const from = [start, ...[...history.keys()].flatMap((id) => { const day = activeSwap(id); return day ? [shiftDate(day, -EFFECT_DAYS)] : [] })].sort()[0]

  const products = new Map<string, Product>()
  for (let at = from; at <= yesterday; at = shiftDate(at, READ_DAYS)) {
    const end = shiftDate(at, READ_DAYS - 1)
    for (const row of repo.cards(shop.shopKey, at, end < yesterday ? end : yesterday)) {
      let product = products.get(row.productId)
      if (!product) {
        const changes = (history.get(row.productId) || []).flatMap((use) => [dateOf(use.at), ...(use.until ? [dateOf(use.until)] : [])]).sort()
        products.set(row.productId, product = { id: row.productId, kind: null, live: false, days: new Map(), sums: new Map(), changes })
      }
      product.days.set(row.date, row)
      if (row.name) Object.assign(product, { kind: kindOfTitle(row.name), live: isLiveRoomTitle(row.name) })
    }
    await breathe()
  }
  const dates = repo.dates(shop.shopKey, from, yesterday)
  const kinds = new Map<string, Product[]>()
  for (const product of products.values()) if (product.kind && !product.live) kinds.set(product.kind, [...(kinds.get(product.kind) || []), product])

  const totals = (product: Product, low: string, high: string): EffectTotals => {
    const key = `${low}|${high}`
    const known = product.sums.get(key)
    if (known) return known
    const sum = emptyEffectTotals()
    for (const date of dates) {
      if (date < low || date > high) continue
      sum.days += 1
      const day = product.days.get(date)
      if (day) { sum.viewers += day.viewers; sum.clickUsers += day.clickUsers }
    }
    product.sums.set(key, sum)
    return sum
  }
  /** 同店同品类的其他商品；windows 里几段时间用同一批商品，免得有的只在后一段才有 */
  const peersOf = (own: Product, windows: Array<{ from: string; to: string }>): Array<PeerTotals | undefined> => {
    if (!own.kind || own.live) return windows.map(() => undefined)
    const low = windows[0].from, high = windows.at(-1)!.to
    const sums = windows.map((): PeerTotals => ({ ...emptyEffectTotals(), products: 0 }))
    for (const peer of kinds.get(own.kind) || []) {
      if (peer === own || peer.changes.some((day) => day >= low && day <= high)) continue
      const parts = windows.map((window) => totals(peer, window.from, window.to))
      if (parts.some((part) => !part.viewers)) continue
      parts.forEach((part, index) => {
        const sum = sums[index]
        sum.days = part.days
        sum.viewers += part.viewers
        sum.clickUsers += part.clickUsers
        sum.products += 1
      })
    }
    return sums
  }

  const out: Array<[string, ImageAdviceRow]> = []
  let count = 0
  for (const product of products.values()) {
    if (++count % 10 === 0) await breathe()
    const lastChange = product.changes.at(-1)
    const window = { from: lastChange && lastChange >= start ? shiftDate(lastChange, 1) : start, to: yesterday }
    const own = totals(product, window.from, window.to)
    const swapDay = activeSwap(product.id)
    const record = records.get(product.id)
    const swapping = record?.status === 'queued' || record?.status === 'running'
    if (!own.viewers && !swapDay) continue
    const [peers] = own.days ? peersOf(product, [window]) : []
    const row: ImageAdviceRow = { viewers: own.viewers, ctr: ctrOf(own), peerCtr: peersEnough(peers) ? ctrOf(peers) : undefined, days: own.days, advice: levelAdvice(own, peers) }
    if (swapDay && !product.live) {
      const windows = effectWindows(swapDay, today)
      row.day = windows.day
      if (windows.day < EFFECT_DAYS) row.advice = 'watch'
      else {
        // 前 14 天里还换过一次：只从那次以后算起，天数不够就不比前后
        const before = product.changes.filter((day) => day < swapDay).at(-1)
        if (before && before >= windows.before.from) windows.before.from = shiftDate(before, 1)
        const effect = judgeEffect({ day: windows.day, before: totals(product, windows.before.from, windows.before.to), after: totals(product, windows.after.from, windows.after.to) })
        const change = effect.state === 'ready' ? changeAdvice(effect, ...(peersOf(product, [windows.before, windows.after]) as [PeerTotals, PeerTotals])) : null
        // 看的人太少时不下任何结论
        if (change && own.viewers >= EFFECT_MIN_VIEWERS) row.advice = change === 'restore' && !record?.canRestore ? 'swap' : change
      }
    }
    if (swapping) row.advice = 'watch'
    out.push([`${shop.shopKey}:${product.id}`, row])
  }
  return out
}

/* ------------------------------------------------------------------ 对外 */

/** 只写了一半、读不到的来源当成没有，另外的照常 */
const safe = async <T>(name: string, work: () => Promise<T[]>): Promise<T[]> => {
  try { return await work() } catch (error) {
    console.warn('[image-results] 没读到', name, String((error as Error)?.message || error))
    return []
  }
}

async function gather() {
  const [swaps, items, drafts] = await Promise.all([safe('换图记录', deps.swaps), safe('做图记录', deps.items), safe('上架草稿', deps.drafts)])
  const uses = await saveUses(collectUses({ swaps, items, drafts }))
  const stamp = JSON.stringify([uses.map((use) => [use.id, use.look, use.until]), swaps.map((swap) => [swap.productId, swap.status, swap.canRestore])])
  return { swaps, uses, stamp }
}

export const imageResultsService = {
  /** 把刚换好图、刚上架成功的记下来；重复调用没关系 */
  async harvest() {
    return { count: (await gather()).uses.length }
  },

  async advice(): Promise<ImageAdviceResult> {
    const { swaps, uses, stamp } = await gather()
    const shops = await deps.shops()
    const key = `${stamp}|${shops.map((shop) => `${shop.shopKey}@${zonedDate(deps.now(), shop.timezone)}`).join()}`
    return await cached('advice', key, async () => {
      const rows: Array<[string, ImageAdviceRow]> = []
      for (const shop of shops) rows.push(...await adviseShop(shop, uses, swaps))
      return { products: Object.fromEntries(rows), updatedAt: deps.now() }
    })
  },

  /** shopKeys 不给 = 全部店；只看部分店铺的成员只算他的店 */
  async looks(shopKeys?: string[]): Promise<ImageLookRow[]> {
    const { uses, stamp } = await gather()
    const shops = (await deps.shops()).filter((shop) => !shopKeys || shopKeys.includes(shop.shopKey))
    const names = shops.map((shop) => `${shop.shopKey}@${zonedDate(deps.now(), shop.timezone)}`).join()
    return await cached(`looks|${names}`, stamp, async () => {
      const found = new Map<string, ImageLookRow & { ids: Set<string> }>()
      let count = 0
      for (const shop of shops) {
        const dateOf = (at: number) => zonedDate(at, shop.timezone)
        const today = dateOf(deps.now())
        const mine = uses.filter((use) => use.shopKey === shop.shopKey)
        for (const use of mine) {
          if (!use.look || !use.category || isLiveRoomTitle(use.title)) continue
          // 用到换回、或者又换了别的图为止；换图当天新旧图都有人看，不算
          const ends = [today, ...(use.until ? [dateOf(use.until)] : []), ...mine.filter((other) => other.productId === use.productId && other.at > use.at).map((other) => dateOf(other.at))].sort()
          const from = [shiftDate(dateOf(use.at), 1), shiftDate(today, -LOOK_DAYS)].sort()[1]
          const to = shiftDate(ends[0], -1)
          if (to < from) continue
          const sum = storeEditsRepo.totals(shop.shopKey, from, to, use.productId)
          if (++count % 20 === 0) await breathe()
          if (!sum.viewers) continue
          const key = `${use.category}|${use.look}`
          const row = found.get(key) || { category: use.category, look: use.look, products: 0, viewers: 0, clicks: 0, enough: false, ids: new Set<string>() }
          row.ids.add(`${shop.shopKey}:${use.productId}`)
          row.viewers += sum.viewers
          row.clicks += sum.clickUsers
          found.set(key, row)
        }
      }
      return [...found.values()]
        .map(({ ids, ...row }) => ({ ...row, products: ids.size, ctr: row.clicks / row.viewers, enough: ids.size >= LOOK_MIN_PRODUCTS && row.viewers >= LOOK_MIN_VIEWERS }))
        .sort((a, b) => a.category.localeCompare(b.category) || Number(b.enough) - Number(a.enough) || b.ctr - a.ctr)
    })
  },
}
