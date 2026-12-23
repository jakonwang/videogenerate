/** 商品库、店铺商品这组技能要用到的软件服务。测试里整个换掉。 */
import type { ProductCodeLink, ProductCodeOverview } from '../../../../shared/productCode'
import type { SiShop, SiSyncProgress, SiSyncStage } from '../../../../shared/sellerInventory'
import type { ShopHealth } from '../../../../shared/shopAnalysis'
import type { ChangeKind, ChangePlan, DetailChangeInput, DetailRow, SkuChangeInput, StoreEdit, TitleChangeInput } from '../../../../shared/storeEdits'
import type { StoreProductRow, StoreQuery } from '../../../../shared/storeProducts'
import type { ProductMargin } from '../../content-hub/productMargin'
import type { StatedSize } from '../../products/statedSize'
import type { Product } from '../../products/types'
import type { SupplyResult } from '../../../../shared/aiManagerSupply'
import type { GrowthSource } from '../growth/compute'
import type { SupplyStock } from '../growth/supplyService'

type Queued = { batchId: string; count: number }
export type LiveStock = Map<string, Map<string, number>>

export type StoreOpsDeps = {
  now: () => number
  shops: () => Promise<SiShop[]>
  /* 商品库 */
  library: () => Promise<Product[]>
  saveProduct: (patch: Partial<Product> & Pick<Product, 'id' | 'name' | 'type'>) => Promise<unknown>
  statedSize: (product: Product) => Promise<StatedSize | undefined>
  photosTooSmall: (product: Product) => Promise<boolean>
  shortEdge: (path: string) => Promise<number>
  codeLinks: (code: string) => Promise<ProductCodeLink[]>
  codeOverview: () => Promise<ProductCodeOverview>
  linkProduct: (productId: string, tiktokProductIds: string[]) => Promise<unknown>
  setCode: (ids: string[], code: string) => Promise<unknown>
  /* 店铺商品 */
  storeList: (query: StoreQuery) => Promise<{ rows: StoreProductRow[]; total: number }>
  storeStyle: (code: string) => Promise<StoreProductRow[]>
  storeByIds: (productIds: string[]) => Promise<StoreProductRow[]>
  /** 现连商家后台读详情文字，慢、多了要拖滑块 */
  readDetails: (ids: string[]) => Promise<DetailRow[]>
  /** 现连商家后台读库存：商品编号 → 规格编号 → 数量 */
  liveStock: (shopKey: string, productIds: string[]) => Promise<LiveStock>
  /* 改店铺 */
  plan: (ids: string[], kind: ChangeKind) => Promise<ChangePlan>
  changeSkus: (input: SkuChangeInput) => Promise<Queued>
  changeTitles: (input: TitleChangeInput) => Promise<Queued>
  changeDetails: (input: DetailChangeInput) => Promise<Queued>
  setShelf: (input: { ids: string[]; to: 'live' | 'off' }) => Promise<Queued>
  batch: (batchId: string) => Promise<StoreEdit[]>
  /** 还没动手的不做了；正在改的那个会做完 */
  stopBatch: (batchId: string) => Promise<unknown>
  recentEdits: () => Promise<StoreEdit[]>
  restore: (batchId: string, productId?: string) => Promise<{ done: number }>
  /* 销售、结算 */
  health: (shopKey: string) => Promise<ShopHealth | undefined>
  /** 近 30 天卖了几件、取消几件 */
  units30: (shop: SiShop) => Promise<{ sold: number; cancelled: number }>
  growth: () => Promise<{ source: GrowthSource } | null>
  /** 补货清单、选品上新清单（和「商品」页同一份） */
  supply: () => Promise<SupplyResult>
  /** 只要补货那一半：算得快，和 supply 是同一份 */
  supplyStock: () => Promise<SupplyStock | { empty: true }>
  margins: (productIds: string[]) => Promise<Map<string, ProductMargin>>
  /** 哪些到账日的结算单还没读全 */
  settlementGaps: (shop: SiShop) => Promise<string[]>
  syncShop: (shopKey: string, stages: SiSyncStage[]) => Promise<SiSyncProgress>
}

const inventory = async () => (await import('../../seller-inventory/service')).sellerInventoryService
const inventoryRepo = async () => (await import('../../seller-inventory/repo')).sellerInventoryRepo
const products = async () => (await import('../../store-products/service')).storeProductsService
const edits = async () => (await import('../../store-edits/service')).storeEditsService
const editsRepo = async () => (await import('../../store-edits/repo')).storeEditsRepo
const codes = async () => (await import('../../product-codes/service')).productCodesService
const libraryRepo = async () => (await import('../../products/repo')).productsRepo

const defaultDeps: StoreOpsDeps = {
  now: () => Date.now(),
  shops: async () => (await inventory()).listShops(),
  library: async () => (await libraryRepo()).list(),
  saveProduct: async (patch) => (await libraryRepo()).upsert(patch),
  statedSize: async (product) => {
    const [{ statedSize }, { viralKindOf }] = await Promise.all([import('../../products/statedSize'), import('../../../../shared/viralKinds')])
    const kind = viralKindOf(product)
    return kind ? statedSize(kind, product) : undefined
  },
  photosTooSmall: async (product) => (await import('../../products/photoQuality')).photosTooSmall(product),
  shortEdge: async (path) => (await import('../../products/photoQuality')).shortEdge(path),
  codeLinks: async (code) => (await codes()).links(code),
  codeOverview: async () => (await codes()).overview(),
  linkProduct: async (productId, tiktokProductIds) => (await import('../../content-hub/productSpine')).productSpine.link({ productId, tiktokProductIds }),
  setCode: async (ids, code) => (await products()).setCode({ ids, code }),
  storeList: async (query) => (await products()).list(query),
  storeStyle: async (code) => (await products()).style(code),
  storeByIds: async (productIds) => (await products()).byProductIds(productIds),
  readDetails: async (ids) => (await edits()).readDetails(ids),
  liveStock: async (shopKey, productIds) => {
    const [{ withSession }, { shopPlatform }, { platformOf }] = await Promise.all([import('../../listing-drafts/publisher'), import('../../shop-platforms'), import('../../../../shared/shopPlatform')])
    const shop = (await inventory()).listShops().find((item) => item.shopKey === shopKey)
    if (!shop) throw new Error('店铺已经删掉了')
    const adapter = shopPlatform(platformOf(shop))
    const found: LiveStock = new Map()
    // 一个一个读：会话里按店限速，读快了要拖滑块
    await withSession(shop, async (session) => {
      const context = { shop: { shopKey, region: shop.region, timezone: shop.timezone, sellerId: shop.state?.sellerId }, session, now: Date.now() }
      for (const productId of productIds) found.set(productId, new Map((await adapter.readDetail(context, productId)).skus.map((sku) => [sku.skuId, Math.max(0, sku.stock)])))
    }, adapter.editPaths)
    return found
  },
  plan: async (ids, kind) => (await edits()).planChange({ ids, kind }),
  changeSkus: async (input) => (await edits()).changeSkus(input),
  changeTitles: async (input) => (await edits()).changeTitles(input),
  changeDetails: async (input) => (await edits()).changeDetails(input),
  setShelf: async (input) => (await edits()).setShelf(input),
  batch: async (batchId) => (await editsRepo()).batch(batchId),
  stopBatch: async (batchId) => (await edits()).stop(batchId),
  recentEdits: async () => (await editsRepo()).recent(200).flat(),
  restore: async (batchId, productId) => (await edits()).restore({ batchId, productId }),
  health: async (shopKey) => (await inventoryRepo()).getShopHealth(shopKey),
  units30: async (shop) => {
    const { shiftDate, zonedDate } = await import('../../../../shared/sellerInventory')
    const rows = (await inventoryRepo()).dailyFromOrders(shop.shopKey, shiftDate(zonedDate(Date.now(), shop.timezone), -30))
    return { sold: rows.reduce((sum, row) => sum + row.units, 0), cancelled: rows.reduce((sum, row) => sum + row.cancelledUnits, 0) }
  },
  growth: async () => {
    // 不走 growth.view()：它会顺手把本周候选存下来，这里只许看
    const source = await (await import('../growth/source')).loadGrowthSource(Date.now())
    return source ? { source } : null
  },
  supply: async () => (await import('../growth/supplyService')).supplyView(),
  supplyStock: async () => (await import('../growth/supplyService')).supplyStock(),
  margins: async (productIds) => (await import('../../content-hub/productMargin')).readProductMargins(productIds),
  settlementGaps: async (shop) => {
    const [{ findSettlementGaps }, { zonedDate }, repo] = await Promise.all([import('../../seller-inventory/settlementGaps'), import('../../../../shared/sellerInventory'), inventoryRepo()])
    const days = new Map<string, number>()
    for (const { at, count } of repo.settledTimes(shop.shopKey)) { const day = zonedDate(at, shop.timezone); days.set(day, (days.get(day) || 0) + count) }
    return findSettlementGaps(days, zonedDate(Date.now(), shop.timezone), shop.state.settlementChecked)
  },
  syncShop: async (shopKey, stages) => (await inventory()).syncShop(shopKey, stages),
}

let current = defaultDeps
export const deps = () => current
export function setStoreOpsTestDependencies(next?: Partial<StoreOpsDeps>) { current = { ...defaultDeps, ...next } }

/* ------------------------------------------------------------------ 共用的小工具 */

export const text = (value: unknown, max = 200) => String(value ?? '').trim().slice(0, max)
export const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])
export const unique = (values: unknown[], max = 80) => [...new Set(values.map((value) => text(value, max)).filter(Boolean))]
export const when = (at?: number) => (at ? new Date(at).toLocaleString('sv-SE') : undefined)
export const limitOf = (value: unknown, normal: number, max: number) => Math.min(max, Math.max(1, Math.trunc(Number(value)) || normal))

export const SLIDER = 'TikTok 要拖一下滑块：要你自己打开这个店的商家后台拖完，再让 Claude 接着办'
export function problem(error: unknown) {
  const message = text((error as Error)?.message || error, 300)
  if (/NEEDS_VERIFY|滑块/.test(message)) return SLIDER
  if (/LOGIN_REQUIRED|LOGIN_EXPIRED|登录过期/.test(message)) return '商家后台登录过期了，要你到「店铺管理」重新登录'
  if (/SYNC_RUNNING/.test(message)) return '这家店正在同步，等它做完'
  return /^SELLER_|^\w+: code=/.test(message) ? '商家后台没有响应，稍后再试' : message || '没说原因'
}
/** 这些要用户自己动手，Claude 不能代劳 */
export const needsYou = (message?: string) => /滑块|重新登录|登录过期/.test(message || '')

export async function shopOf(name: unknown): Promise<SiShop> {
  const want = text(name, 120)
  if (!want) throw new Error('没写是哪家店')
  const hits = (await deps().shops()).filter((shop) => shop.shopKey === want || shop.name.trim().toLowerCase() === want.toLowerCase())
  if (hits.length !== 1) throw new Error(hits.length ? `有 ${hits.length} 家店都叫「${want}」` : `没找到店铺「${want}」`)
  return hits[0]!
}
