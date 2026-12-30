import type { SiDashboard } from '../../../shared/sellerInventory'
import { isOwner, canPath, NO_SHOP, PICK_SHOP, refuse, REFUSED_ITEM, REFUSED_SHOP, rememberOwner, type ScopeContext } from './teamScopeData'
import { at, blank, concat, mergePage, newest, noShop, oneShop, PROFIT_WORDS, put, same, sum, ZERO, type Each, type Invoke, type Spec } from './teamScopeTools'

/**
 * 每个功能怎么按店过滤、怎么去掉成本利润。写在这里、测过、再登记到 src/shared/cloud/teamScope.ts。
 * 没写的一律不给限定店铺 / 看不到利润的成员用。
 */
type Any = any // 各模块的返回形状都不一样，这里按 JSON 处理
type Ctx = ScopeContext
const list = (value: unknown): Any[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value])
async function filter<T>(rows: T[] | undefined | null, test: (row: T) => boolean | Promise<boolean>): Promise<T[]> {
  const kept: T[] = []
  for (const row of rows || []) if (await test(row)) kept.push(row)
  return kept
}
/** 没有店铺内容、也没有成本 */
const plain: Spec = { shop: {}, profit: same }
const byShopId = (ctx: Ctx, rows: Any[]) => (rows || []).filter((row) => ctx.canShop(row.shopId))
const byShopKey = (ctx: Ctx, rows: Any[]) => (rows || []).filter((row) => ctx.canShop(row.shopKey))
const each = (path: string, merge: Each['merge'], more: Partial<Each> = {}): Each => ({ at: path, merge, ...more })

/* ================================================================== 店铺、库存补货 */
const moneyOf = async (ctx: Ctx) => (await import('../money/rates')).shopMoneyPlan(ctx.shops)

/** 几家店合在一起的看板：只拿他的店重新算一遍，和电脑端用同一个算法 */
let boards = new Map<string, SiDashboard>()
async function allowedDashboard(ctx: Ctx, days?: number, codes?: Map<string, string>): Promise<SiDashboard> {
  const [{ sellerInventoryRepo: repo }, { sellerInventoryService: service }, shared] = await Promise.all([import('../seller-inventory/repo'), import('../seller-inventory/service'), import('../../../shared/sellerInventory')])
  const settings = repo.getSettings()
  const timezone = service.listShops()[0]?.timezone || 'Asia/Ho_Chi_Minh'
  const today = shared.zonedDate(Date.now(), timezone)
  const span = Math.min(settings.historyDays, Math.max(7, Math.trunc(Number(days) || 30)))
  const key = `${ctx.keys.join('|')}#${today}#${span}#${await service.dataVersion()}`
  const hit = codes ? undefined : boards.get(key)
  if (hit) return hit
  const money = await moneyOf(ctx)
  const start = shared.shiftDate(today, -(Math.max(7, settings.historyDays) - 1))
  const daily = []
  for (const shop of ctx.shops) {
    const { ordersFrom } = repo.getShopState(shop.id)
    const rows = [...repo.dailyFromCompass(shop.id, start, ordersFrom || shared.shiftDate(today, 1))]
    // 订单几天一段地读，中间让出主线程
    for (let from = ordersFrom && ordersFrom > start ? ordersFrom : start; ordersFrom && from <= today; from = shared.shiftDate(from, 4)) {
      const next = shared.shiftDate(from, 4)
      rows.push(...(next > today ? repo.dailyFromOrders(shop.id, from) : repo.dailyFromOrders(shop.id, from, next)))
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    const factor = money.shopFactor(shop.id)
    for (const row of rows) daily.push(factor === 1 ? row : { ...row, amount: row.amount * factor })
  }
  const board = {
    ...shared.buildDashboard({
      today, days: span, settings, daily,
      shops: service.listShops().filter((shop) => ctx.canShop(shop.shopKey)),
      platformSkus: repo.listPlatformSkus(ctx.keys),
      mappings: codes || repo.listMappings(), moves: repo.listMoves(), skuSettings: repo.listSkuSettings(),
    }),
    currency: money.currency,
  } as SiDashboard
  if (!codes) {
    if (boards.size > 20) boards = new Map()
    boards.set(key, board)
  }
  return board
}

const RESTOCK: Record<string, string> = { out: 'urgent', urgent: 'urgent', reorder: 'soon', healthy: 'ok', overstock: 'ok' }
const RESTOCK_ORDER = ['urgent', 'soon', 'ok', 'unknown']
/** 商品卡：库存、补货原来是按全部店算的，换成只按他的店 */
async function allowedCards(ctx: Ctx, results: Any[], keys: string[]) {
  const { addTotals, emptyTotals, ratesOf, PC_VERDICTS } = await import('../../../shared/productCards')
  const board = await allowedDashboard(ctx)
  const items = new Map(board.items.map((item) => [item.key, item]))
  const money = await (await import('../money/rates')).shopMoneyPlan(ctx.shops.filter((shop) => keys.includes(shop.id)))
  const priced = (value: Any, factor: number) => (value ? { ...value, gmv: (value.gmv || 0) * factor } : value)
  const totals = emptyTotals(), prevTotals = emptyTotals()
  const daily = new Map<string, Any>()
  const products: Any[] = []
  results.forEach((result, index) => {
    const factor = money.shopFactor(keys[index]!)
    addTotals(totals, priced(result.totals, factor))
    addTotals(prevTotals, priced(result.prevTotals, factor))
    for (const day of result.daily || []) daily.set(day.date, sum([daily.get(day.date), priced(day, factor)].map((item) => item && { ...item, date: undefined })))
    for (const product of result.products || []) {
      if (!ctx.canShop(product.shopKey)) continue
      const linked = (product.codes || []).map((code: string) => items.get(code)).filter(Boolean) as Any[]
      const stocked = linked.filter((item) => item.stock !== undefined)
      const left = linked.map((item) => item.daysLeft).filter((value) => value !== undefined)
      const current = priced(product.totals, factor), previous = priced(product.prevTotals, factor)
      products.push({
        ...product, totals: current, prevTotals: previous, rates: ratesOf(current), prevRates: ratesOf(previous), daily: (product.daily || []).map((day: Any) => priced(day, factor)),
        stock: stocked.length ? stocked.reduce((total, item) => total + (item.stock || 0), 0) : undefined,
        daysLeft: left.length ? Math.min(...left) : undefined,
        restock: linked.map((item) => RESTOCK[item.risk] || 'unknown').sort((a, b) => RESTOCK_ORDER.indexOf(a) - RESTOCK_ORDER.indexOf(b))[0] || 'unknown',
        suggestQty: linked.reduce((total, item) => total + (item.suggestQty || 0), 0),
      })
    }
  })
  products.sort((a, b) => b.totals.gmv - a.totals.gmv || b.totals.viewers - a.totals.viewers)
  return {
    ...results[0], totals, prevTotals, rates: ratesOf(totals), prevRates: ratesOf(prevTotals), products,
    shops: byShopKey(ctx, concat(results.map((result) => result.shops))),
    daily: [...daily].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, day]) => ({ ...day, date })),
    counts: Object.fromEntries(PC_VERDICTS.map((verdict) => [verdict, products.filter((item) => item.verdict === verdict).length])),
    restockCount: products.filter((item) => (item.verdict === 'winner' || item.verdict === 'potential') && (item.restock === 'urgent' || item.restock === 'soon')).length,
    newCount: products.filter((item) => item.isNew).length,
    lastFetchedAt: newest(results.map((result) => result.lastFetchedAt)), empty: results.every((result) => result.empty), currency: money.currency,
  }
}

const SHOP_PROFIT = { profit7: undefined, margin7: undefined, profitPartial: undefined, cost: undefined, unitCost: undefined }
const isProfitFinding = (item: Any) => /^profit/i.test(String(item?.key || item?.id || ''))
const noProfitAnalysis = (analysis: Any) => analysis && { ...blank(analysis, SHOP_PROFIT), findings: (analysis.findings || []).filter((item: Any) => !isProfitFinding(item)) }

const sellerInventory: Record<string, Spec> = {
  listShops: { shop: { result: byShopKey }, profit: same },
  getDashboard: {
    shop: { args: singleOrMany('0.shopKey'), manyAt: '0.shopKey', many: (ctx, args) => allowedDashboard(ctx, args[0]?.days) },
    profit: (value) => blank(value, SHOP_PROFIT),
  },
  getShopsOverview: {
    shop: {
      async result(ctx, value) {
        const cards = (value.cards || []).filter((card: Any) => ctx.canShop(card.shop?.shopKey))
        const money = await moneyOf(ctx)
        const total = (pick: (card: Any) => number | undefined, priced = false) => cards.reduce((all: number, card: Any) => all + (pick(card) || 0) * (priced ? money.shopFactor(card.shop.shopKey) : 1), 0)
        return {
          ...value, cards,
          total: {
            todayGmv: total((card) => card.today?.gmv, true), todayOrders: total((card) => card.today?.orders), todayVisitors: total((card) => card.today?.visitors),
            yesterdayGmv: total((card) => card.yesterday?.gmv, true), gmv7: total((card) => card.gmv7, true), gmvPrev7: total((card) => card.gmvPrev7, true), currency: money.currency,
          },
          // 别家店在同步，不关他的事
          syncing: false,
        }
      },
    },
    profit: (value) => ({ ...value, cards: (value.cards || []).map((card: Any) => ({ ...blank(card, SHOP_PROFIT), topFinding: isProfitFinding(card.topFinding) ? undefined : card.topFinding })) }),
  },
  getShopReport: { shop: { args: oneShop('0.shopKey') }, profit: (value) => ({ ...blank(value, SHOP_PROFIT), analysis: noProfitAnalysis(value?.analysis) }) },
  getAfterSales: {
    shop: {
      args: oneShop('0.shopKey'),
      result: (ctx, value) => value && ({
        ...value, shopNames: Object.fromEntries(Object.entries(value.shopNames || {}).filter(([key]) => ctx.canShop(key))),
        // 「别的店退得少」这条建议会说出别家店的数
        shop: value.shop && { ...value.shop, issues: (value.shop.issues || []).map((issue: Any) => (issue.otherShop && !ctx.canShop(issue.otherShop) ? { ...issue, advice: 'unclear', otherShop: undefined, adviceRate: undefined } : issue)) },
      }),
    },
    profit: same,
  },
  getProductCards: {
    shop: {
      args: canOne('0.shopKey'), each: each('0.shopKey', (results, _args, ctx, keys) => allowedCards(ctx, results, keys)),
      // 选了自己的店，库存和补货原来也是按全部店算的
      result: (ctx, value, args) => (noShop(args[0]?.shopKey) ? value : allowedCards(ctx, [value], [args[0].shopKey])),
    },
    profit: same,
  },
  listReports: {
    shop: { result: (ctx, value) => (value || []).map((report: Any) => ({ ...report, shops: byShopKey(ctx, report.shops) })).filter((report: Any) => report.shops.length) },
    profit: (value) => (value || []).map((report: Any) => ({ ...report, shops: (report.shops || []).map((shop: Any) => ({ ...shop, analysis: noProfitAnalysis(shop.analysis) })) })),
  },
  getProgress: { shop: { result: byShopKey }, profit: same },
  dataVersion: plain,
  getSettings: plain,
  listMappings: {
    shop: {
      async result(ctx, value) {
        // 30 天销量原来是同款号各店相加
        const units = new Map((await allowedDashboard(ctx)).items.flatMap((item) => (item.skuKeys || []).map((key) => [key, item.units30] as const)))
        return byShopKey(ctx, value).map((row) => ({ ...row, units30: units.get(row.skuKey) ?? 0 }))
      },
    },
    profit: same,
  },
  setMapping: { shop: { args: (ctx, args) => { if (!ctx.canShop(String(args[0]?.skuKey || '').split(':')[0])) refuse(REFUSED_SHOP) } }, profit: same },
  sync: { shop: { args: oneShop('0.shopKey') }, profit: same },
  listMoves: { profit: (value) => blank(value, SHOP_PROFIT) },
  addMove: { profitArgs: (args) => [{ ...args[0], unitCost: undefined }], profit: (value) => blank(value, SHOP_PROFIT) },
}

/** 写了店就要是他的；没写时一家就用那家，几家的走 many / each */
function singleOrMany(path: string) {
  return (ctx: Ctx, args: Any[]) => {
    const value = at(args, path)
    if (!noShop(value)) return ctx.canShop(value) ? args : refuse(REFUSED_SHOP)
    if (!ctx.keys.length) return refuse(NO_SHOP)
    return ctx.keys.length === 1 ? put(args, path, ctx.keys[0]) : args
  }
}
/** 同上，但一家也要走 each（合并里还有要改的） */
function canOne(path: string) {
  return (ctx: Ctx, args: Any[]) => { if (!noShop(at(args, path)) && !ctx.canShop(at(args, path))) refuse(REFUSED_SHOP) }
}

/* ================================================================== 商品管理 */
const shopOfProduct = (id: unknown) => String(id || '').split(':')[1] || ''
/** 参数里所有商品编号（平台:店铺:商品）都要是他的店的 */
const ownProducts = (pick: (args: Any[]) => unknown[]) => (ctx: Ctx, args: Any[]) => {
  const ids = pick(args)
  if (!ids.length || ids.some((id) => !ctx.canShop(shopOfProduct(id)))) refuse(REFUSED_ITEM)
}
const idsOf = (args: Any[]) => list(args[0]?.ids)
const itemIds = (args: Any[]) => list(args[0]?.items).map((item) => item?.id)
const productRow = (ctx: Ctx) => (row: Any) => ({ ...row, shopName: ctx.shops.find((shop) => shop.id === row.shopKey)?.name || row.shopKey })
const productRepo = async () => (await import('../store-products/repo')).storeProductsRepo

const storeProducts: Record<string, Spec> = {
  shops: { shop: { result: byShopKey }, profit: same },
  list: {
    shop: { args: canOne('0.shopKey'), manyAt: '0.shopKey', async many(ctx, args, invoke) {
      // 先走一次原来的：让电脑把店铺商品准备好
      await invoke({ ...args[0], shopKey: ctx.keys[0], offset: 0, limit: 1 })
      const page = (await productRepo()).query(args[0] || {}, ctx.keys)
      return { ...page, rows: page.rows.map(productRow(ctx)) }
    } },
    profit: same,
  },
  counts: { shop: { args: canOne('0.shopKey'), each: each('0.shopKey', (results) => sum(results)) }, profit: same },
  styles: {
    // 选了店也要重新查：一个款号下面会列出每家店的链接
    shop: { args: canOne('0.shopKey'), async many(ctx, args, invoke) {
      await invoke({ ...args[0], shopKey: ctx.keys[0], offset: 0, limit: 1 })
      const { styleRow } = await import('../store-products/service')
      const { total, codes } = (await productRepo()).styles(args[0] || {}, ctx.keys)
      return { total, rows: codes.map(({ code, links }) => styleRow(code, links)) }
    } },
    profit: same,
  },
  ids: { shop: { args: canOne('0.shopKey'), manyAt: '0.shopKey', async many(ctx, args, invoke) {
    await invoke({ ...args[0], shopKey: ctx.keys[0] })
    return (await productRepo()).ids(args[0] || {}, ctx.keys)
  } }, profit: same },
  get: { shop: { args: (ctx, args) => [list(args[0]).filter((id) => ctx.canShop(shopOfProduct(id)))], result: byShopKey }, profit: same },
  byProductIds: { shop: { result: byShopKey }, profit: same },
  style: { shop: { result: byShopKey }, profit: same },
  loadImages: { shop: { args: ownProducts((args) => [args[0]]) }, profit: same },
  preloadImages: { shop: { args: (ctx, args) => [list(args[0]).filter((id) => ctx.canShop(shopOfProduct(id)))] }, profit: same },
  setCode: { shop: { args: ownProducts((args) => [...list(args[0]?.id), ...idsOf(args)]) }, profit: same },
  identity: {
    shop: {
      async result(ctx, value) {
        const items = (value.items || []).flatMap((item: Any) => {
          if (item.product && !ctx.canShop(item.product.shopKey)) return []
          const candidates = item.candidates?.filter((other: Any) => ctx.canShop(other.product?.shopKey))
          const products = item.products?.filter((product: Any) => ctx.canShop(product.shopKey))
          // 一组里有别家店的，编号（记「不再问」用）对不上了，整组不给
          if ((candidates && !candidates.length) || (products && products.length !== item.products.length)) return []
          return [{ ...item, ...(candidates ? { candidates } : {}) }]
        })
        const count = (kind: string) => items.filter((item: Any) => item.kind === kind).length
        return { ...value, items, counts: { conflict: count('conflict'), similar: count('similar'), group: count('group'), duplicate: count('duplicate'), unknown: (await productRepo()).counts({}, ctx.keys).nocode } }
      },
    },
    profit: same,
  },
  dismiss: {
    shop: {
      async args(ctx, args) {
        const key = String(args[0]?.key || '')
        if (!/^(dup|grp):/.test(key)) return ownProducts((input) => [input[0]?.id])(ctx, args)
        const ids = key.split(':').pop()!.split(',').filter(Boolean)
        const known = await ctx.productShops(ids)
        if (!ids.length || ids.some((id) => !known.get(id)?.length || !known.get(id)!.every((shop) => ctx.canShop(shop)))) refuse(REFUSED_ITEM)
      },
    },
    profit: same,
  },
}

/** 查完能不能改：只有他自己的商品，行里再核一遍 */
const planRows = (ctx: Ctx, value: Any) => (value ? { ...value, ready: byShopKey(ctx, value.ready) } : value)
const editIds = (more: Partial<NonNullable<Spec['shop']>> = {}): Spec => ({ shop: { args: ownProducts(idsOf), ...more }, profit: same })
const editItems: Spec = { shop: { args: ownProducts(itemIds) }, profit: same }
const ownBatch = async (ctx: Ctx, id: unknown) => {
  const shops = await ctx.editBatchShops(String(id || ''))
  if (!shops.length || shops.some((shop) => !ctx.canShop(shop))) refuse(REFUSED_ITEM)
}
const bothShops = (ctx: Ctx, args: Any[]) => { ownProducts(idsOf)(ctx, args); return oneShop('0.shopKey')(ctx, args) }

const storeEdits: Record<string, Spec> = {
  planInfo: editIds({ result: planRows }), planChange: editIds({ result: planRows }),
  infoChoices: { shop: { args: ownProducts((args) => [args[0]?.id]) }, profit: same },
  fillInfo: editIds(), setShelf: editIds(), remove: editIds(), rewriteTitles: editIds(), rewriteDetails: editIds(), exportSheetFile: editIds(),
  changeSkus: editItems, changeTitles: editItems, changeDetails: editItems, applySheet: editItems,
  readDetails: { shop: { args: ownProducts((args) => list(args[0])) }, profit: same },
  copyTargets: editIds({ result: byShopKey }),
  planCopy: { shop: { args: bothShops, result: planRows }, profit: same },
  copy: { shop: { args: bothShops }, profit: same },
  removed: { shop: { args: oneShop('0.shopKey') }, profit: same },
  bringBack: { shop: { args: oneShop('0.shopKey') }, profit: same },
  importSheetFile: {
    shop: {
      async args(ctx, args) { if (!await canPath(ctx.actor.memberId, args[0])) refuse('请重新选择文件') },
      result: (ctx, value) => value && ({ ...value, items: byShopKey(ctx, value.items) }),
    },
    profit: same,
  },
  records: {
    shop: {
      async result(ctx, value) {
        const { mergeEffects } = await import('../../../shared/storeEdits')
        const batches = (value.batches || []).flatMap((batch: Any) => {
          const rows = byShopKey(ctx, batch.rows).filter((row) => ctx.canShop(shopOfProduct(row.id)))
          if (!rows.length) return []
          const whole = rows.length === batch.rows.length
          const counts = Object.fromEntries(Object.keys(batch.counts || {}).map((status) => [status, rows.filter((row) => row.status === status).length]))
          return [{
            ...batch, rows, counts, shopNames: [...new Set(rows.map((row) => row.shopName).filter(Boolean))],
            ...(batch.fromShops ? { fromShops: [...new Set(rows.map((row) => ctx.shops.find((shop) => shop.id === shopOfProduct(row.id))?.name).filter(Boolean))] } : {}),
            // 整批里有别家店的，就不能整批恢复
            canRestore: whole && batch.canRestore,
            effect: batch.effect && (whole ? batch.effect : mergeEffects(rows.filter((row) => row.effect && row.status !== 'restored').map((row) => row.effect))),
          }]
        })
        return { batches, running: batches.some((batch: Any) => (batch.counts.queued || 0) + (batch.counts.running || 0) > 0) }
      },
    },
    profit: same,
  },
  stop: { shop: { args: (ctx, args) => ownBatch(ctx, args[0]) }, profit: same },
  retry: { shop: { args: (ctx, args) => ownBatch(ctx, args[0]) }, profit: same },
  // 换图的批次查不到店，一样拒绝
  restore: { shop: { args: (ctx, args) => ownBatch(ctx, args[0]?.batchId) }, profit: same },
}

/** 首图效果：建议按店去掉别家的；拍法的点击率只拿他的店重新算 */
const imageResults: Record<string, Spec> = {
  advice: { shop: { result: (ctx, value) => ({ ...value, products: Object.fromEntries(Object.entries(value?.products || {}).filter(([key]) => ctx.canShop(key.slice(0, key.lastIndexOf(':'))))) }) }, profit: same },
  looks: { shop: { result: async (ctx) => (await import('../image-results/service')).imageResultsService.looks(ctx.keys) }, profit: same },
}

/** 款号：只拿他的店的商品和销量重新归一遍 */
async function codeInput(ctx: Ctx) {
  const [{ productCodesService, matchSkuCodes }, { sellerInventoryService: service }] = await Promise.all([import('../product-codes/service'), import('../seller-inventory/service')])
  const { store: all, known } = await productCodesService.matchContext()
  const store = { ...all, skus: all.skus.filter((sku) => ctx.canShop(sku.shopKey)), shopNames: new Map([...all.shopNames].filter(([key]) => ctx.canShop(key))) }
  const codes = matchSkuCodes(store, known)
  const byShop = new Map<string, SiDashboard>()
  const feeRates = new Map<string, number>()
  for (const shop of ctx.shops) {
    byShop.set(shop.id, await allowedDashboard({ ...ctx, shops: [shop], keys: [shop.id], canShop: (key) => key === shop.id }, 31, codes))
    const rate = service.feeRate(shop.id)
    if (rate !== undefined) feeRates.set(shop.id, rate)
  }
  const cards = (await allowedCards(ctx, ctx.keys.map((shopKey) => service.getProductCards({ days: 30, shopKey })), ctx.keys)).products
  const dashboard = await allowedDashboard(ctx, 31, codes)
  return { store, known, all: dashboard, byShop, cards, currency: dashboard.currency || '', feeRates }
}
const CODE_PROFIT = { cost: undefined, profit30: undefined, feeRate: undefined }
const productCodes: Record<string, Spec> = {
  links: { shop: { result: byShopKey }, profit: same },
  ofProducts: {
    shop: { result: async (ctx, value) => {
      const kept: Any = {}
      for (const [id, item] of Object.entries(value || {})) if (await ctx.canProduct(id)) kept[id] = item
      return kept
    } },
    profit: same,
  },
  next: plain,
  // 这两个还不能只看部分店铺
  overview: { profit: same },
  board: { profit: (value) => blank(value, CODE_PROFIT) },
  stats: { shop: { many: async (ctx) => (await import('../product-codes/stats')).buildCodeStats(await codeInput(ctx)) }, profit: (value) => blank(value, CODE_PROFIT) },
  detail: { shop: { many: async (ctx, args) => (await import('../product-codes/stats')).buildCodeDetail({ ...(await codeInput(ctx)), code: String(args[0] || '') }) }, profit: (value) => blank(value, CODE_PROFIT) },
}

/* ---------------- 上架草稿：发到他的店的、或他自己建的才看得到 */
const canDraft = async (ctx: Ctx, draft: Any) => {
  if (!draft) return false
  const shops = list(draft.publishes).map((item) => item.shopKey)
  return shops.length ? shops.some((key) => ctx.canShop(key)) : isOwner(ctx.actor.memberId, `draft:${draft.id}`)
}
const cleanDraft = (ctx: Ctx, draft: Any) => draft && ({ ...draft, publishes: byShopKey(ctx, draft.publishes) })
const ownDraft = async (ctx: Ctx, id: unknown) => { if (!await canDraft(ctx, await ctx.listingDraft(String(id || '')))) refuse(REFUSED_ITEM) }
/** 改草稿：已经发到别家店的不能改 */
const editDraft = async (ctx: Ctx, id: unknown) => {
  await ownDraft(ctx, id)
  if (list((await ctx.listingDraft(String(id)))?.publishes).some((item) => !ctx.canShop(item.shopKey))) refuse(REFUSED_ITEM)
}
/** 有的返回一个草稿，有的返回整份列表：列表只留他能看的 */
const ownDrafts = async (ctx: Ctx, value: unknown) => (await filter(list(value), (draft) => canDraft(ctx, draft))).map((draft) => cleanDraft(ctx, draft))
const draftResult = async (ctx: Ctx, value: Any): Promise<Any> => (Array.isArray(value) ? ownDrafts(ctx, value) : value?.publishes ? cleanDraft(ctx, value) : value)
const DRAFT_PROFIT = { costCny: ZERO, pricing: { rate: 0, markup: 0, shipping: 0 }, pricings: undefined, priceText: undefined }
const draftProfit = (value: Any) => blank(value, DRAFT_PROFIT)
const draftCall = (pick: (args: Any[]) => unknown, edit = true): Spec => ({ shop: { args: (ctx, args) => (edit ? editDraft : ownDraft)(ctx, pick(args)), result: draftResult }, profit: draftProfit })
const listingDrafts: Record<string, Spec> = {
  shops: { shop: { result: byShopKey }, profit: same },
  settings: { shop: {}, profit: draftProfit },
  list: { shop: { result: ownDrafts }, profit: draftProfit },
  create: {
    shop: {
      args: (_ctx, args) => [{ ...args[0], keepDefaults: true }],
      async result(ctx, value) {
        await rememberOwner(ctx.actor.memberId, list(value?.drafts).map((draft) => `draft:${draft.id}`))
        return { ...value, drafts: await ownDrafts(ctx, value?.drafts) }
      },
    },
    // 他看不到定价，页面传来的是 0：用店主原来定的
    profitArgs: async (args, ctx) => [{ ...args[0], options: { ...args[0]?.options, pricing: await ctx.listingPricing(args[0]?.options?.market) } }],
    profit: draftProfit,
  },
  // 改定价要看得到成本，没有「看成本和利润」的不开
  reprice: { shop: { async args(ctx, args) { await editDraft(ctx, args[0]?.id); return [{ ...args[0], keepDefaults: true }] }, result: draftResult } },
  get: draftCall((args) => args[0], false),
  update: draftCall((args) => args[0]?.id), retry: draftCall((args) => args[0]?.id), translateTitle: draftCall((args) => args[0]?.id), remove: draftCall((args) => args[0]),
  addImages: {
    shop: { async args(ctx, args) { await editDraft(ctx, args[0]?.id); await ownPaths(ctx, args[0]?.paths) }, result: draftResult },
    profit: draftProfit,
  },
  publish: {
    shop: { async args(ctx, args) {
      const shops = list(args[0]?.shopKeys)
      if (!shops.length) refuse(PICK_SHOP)
      if (shops.some((key) => !ctx.canShop(key))) refuse(REFUSED_SHOP)
      for (const id of idsOf(args)) await ownDraft(ctx, id)
      // 发布间隔是全部店共用的
      const { gapMinutes: _kept, ...rest } = args[0]
      return [rest]
    }, result: draftResult },
    profit: draftProfit,
  },
  cancelPublish: { shop: { async args(ctx, args) { oneShop('0.shopKey')(ctx, args); await ownDraft(ctx, args[0]?.id) }, result: draftResult }, profit: draftProfit },
  searchCategories: { shop: { args: oneShop('0.shopKey') }, profit: same }, recommendCategories: { shop: { async args(ctx, args) { const next = oneShop('0.shopKey')(ctx, args); if (args[0]?.draftId) await ownDraft(ctx, args[0].draftId); return next } }, profit: same },
  categoryChildren: { shop: { args: oneShop('0.shopKey') }, profit: same }, categoryAttributes: { shop: { args: oneShop('0.shopKey') }, profit: same },
}

/* ================================================================== 视频发布 */
async function ownPaths(ctx: Ctx, paths: unknown) {
  for (const path of list(paths)) if (path && !await canPath(ctx.actor.memberId, path)) refuse('这个文件没有对你开放，请重新选择')
}
const ownTasks = (pick: (args: Any[]) => unknown[]) => async (ctx: Ctx, args: Any[]) => {
  const tasks = new Map((await ctx.tasks()).map((task) => [task.id, task]))
  const ids = pick(args)
  if (!ids.length) refuse(REFUSED_ITEM)
  for (const id of ids) if (!await ctx.canTask(tasks.get(String(id)))) refuse(REFUSED_ITEM)
}
const ACCOUNT_UNKNOWN = '还不知道这个号是哪家店的，请店主先用它发一条带货视频'
async function ownAccount(ctx: Ctx, uid: unknown) { if (uid && !await ctx.canAccount(uid)) refuse(ACCOUNT_UNKNOWN) }
/** 草稿里能改的：账号、商品、文件都要是他能用的 */
async function ownPatch(ctx: Ctx, patch: Any, before?: Any) {
  if (!patch) return
  await ownAccount(ctx, patch.connectionUid)
  for (const id of [patch.productId, ...list(patch.photoProducts).map((item) => item?.id)].filter(Boolean)) if (!await ctx.canProduct(id)) refuse('这个商品不在你的店里')
  const known = new Set([before?.sourceVideoPath, before?.posterPath, ...list(before?.photoPaths)])
  await ownPaths(ctx, [patch.sourceVideoPath, patch.posterPath, ...list(patch.photoPaths)].filter((path) => path && !known.has(path)))
}
const taskRows = (ctx: Ctx, value: Any) => filter(list(value), (task) => ctx.canTask(task))
async function newTasks(ctx: Ctx, value: Any) {
  const tasks = list(value?.tasks ?? value).filter((task) => task?.id)
  await rememberOwner(ctx.actor.memberId, tasks.map((task) => `task:${task.id}`))
  return value
}
const taskCall = (pick: (args: Any[]) => unknown[]): Spec => ({ shop: { args: ownTasks(pick), result: (ctx, value) => (Array.isArray(value) ? taskRows(ctx, value) : value) }, profit: same })
const firstIds = (args: Any[]) => list(args[0])
const accountRows = (ctx: Ctx, rows: Any) => filter(list(rows), (row) => ctx.canAccount(row.uid))
const canAccountArg = (index: number) => async (ctx: Ctx, args: Any[]) => ownAccount(ctx, args[index])

/** 成员能填的草稿内容；编号、状态、平台任务号、矩阵和外语版的进度只能由软件自己写 */
const DRAFT_FIELDS = ['photoPaths', 'photoMode', 'photoProducts', 'posterPath', 'connectionUid', 'connectionName', 'productId', 'productTitle', 'productLinkTitle', 'videoTitle', 'description', 'tags', 'music', 'scheduleAt', 'timezone', 'aiGenerated', 'localProductId', 'sourceRef']
const draftFields = (value: Any): Any => Object.fromEntries(DRAFT_FIELDS.filter((key) => value && typeof value === 'object' && key in value).map((key) => [key, value[key]]))
const withDefaults = (value: Any, items: Any) => [{ ...items, ...(value?.defaults ? { defaults: draftFields(value.defaults) } : {}) }]

const tiktokPublisher: Record<string, Spec> = {
  // 密钥、云手机编号任何成员都不给
  credentialStatus: { clean: (value) => ({ configured: value.configured }) },
  geelarkStatus: { shop: {}, profit: same, clean: (value) => ({ configured: value.configured, platforms: value.platforms }) },
  warmupStatus: {
    shop: { result: async (ctx, value) => Object.fromEntries(await filter(Object.entries(value), ([uid]) => ctx.canAccount(uid))) },
    profit: same,
    clean: (value) => Object.fromEntries(Object.entries<Any>(value).map(([uid, row]) => [uid, row?.today ? { ...row, today: { ...row.today, phoneId: undefined, taskId: undefined } } : row])),
  },
  connections: { shop: { result: accountRows }, profit: same },
  matrixAccounts: { shop: { result: accountRows }, profit: same },
  listTasks: { shop: { result: taskRows }, profit: same },
  refresh: { shop: { result: taskRows }, profit: same },
  autoQueue: { shop: { result: async (ctx, value) => {
    const tasks = new Map((await ctx.tasks()).map((task) => [task.id, task]))
    return filter(list(value), (id) => ctx.canTask(tasks.get(id)))
  } }, profit: same },
  products: { shop: { args: canAccountArg(0), result: (ctx, value) => filter(list(value), (item) => ctx.canProduct(item.id)) }, profit: same },
  productsPage: {
    shop: {
      args: canAccountArg(0),
      async result(ctx, value) {
        await ctx.productShops(list(value?.items).map((item) => item.id))
        const items = await filter(list(value?.items), (item) => ctx.canProduct(item.id))
        // 后面还有页时，说不准他的店一共几个
        return { ...value, items, totalCount: value?.nextPageToken ? undefined : items.length }
      },
    },
    profit: same,
  },
  trendingMusic: { shop: { args: canAccountArg(0) }, profit: same },
  music: { shop: { args: canAccountArg(1) }, profit: same },
  removeTask: taskCall((args) => [args[0]]),
  updateTask: {
    member: (args) => [args[0], draftFields(args[1])],
    shop: { async args(ctx, args) {
      await ownTasks((input) => [input[0]])(ctx, args)
      await ownPatch(ctx, args[1], (await ctx.tasks()).find((task) => task.id === args[0]))
    } },
    profit: same,
  },
  createDraftsFromPaths: { member: (args) => withDefaults(args[0], { paths: args[0]?.paths }), shop: { async args(ctx, args) { await ownPaths(ctx, args[0]?.paths); await ownPatch(ctx, args[0]?.defaults) }, result: newTasks }, profit: same },
  // tk创意室的成片不分店；挂的号和商品要是他的
  createDrafts: { member: (args) => withDefaults(args[0], { items: args[0]?.items }), shop: { args: (ctx, args) => ownPatch(ctx, args[0]?.defaults), result: newTasks }, profit: same },
  photoProducts: {
    shop: { async result(ctx, value) {
      const rows = list(value)
      await ctx.productShops(rows.flatMap((row) => row.tiktokProductIds || []))
      const mine = await Promise.all(rows.map(async (row) => ({ ...row, tiktokProductIds: await filter(row.tiktokProductIds as string[], (id) => ctx.canProduct(id)) })))
      // 只挂在别家店的不给
      return mine.filter((row, index) => !rows[index].tiktokProductIds?.length || row.tiktokProductIds.length)
    } },
    profit: same,
  },
  savePhotoPost: {
    member: (args) => [{ ...(args[0]?.id ? { id: args[0].id } : {}), ...draftFields(args[0]) }],
    shop: { async args(ctx, args) {
      const before = (await ctx.tasks()).find((task) => task.id === args[0]?.id)
      if (before && !await ctx.canTask(before)) refuse(REFUSED_ITEM)
      await ownPatch(ctx, args[0], before)
    }, result: newTasks },
    profit: same,
  },
  precheck: taskCall(firstIds), submit: taskCall(firstIds), submitRelease: taskCall(firstIds), matrixRetryVariants: taskCall(firstIds), matrixUseOriginal: taskCall(firstIds), localizeRetry: taskCall(firstIds),
  checkPhotos: {
    shop: {
      async args(ctx, args) { await ownPaths(ctx, args[0]?.paths); if (args[0]?.taskId) await ownTasks((input) => [input[0].taskId])(ctx, args) },
      // 以前发到哪个号，可能是别家店的
      result: (_ctx, value) => list(value).map((item) => (item.used ? { ...item, used: { ...item.used, account: '之前的账号' } } : item)),
    },
    profit: same,
  },
  submitCheck: {
    shop: {
      async args(ctx, args) { await ownTasks(idsOf)(ctx, args); return [{ ...args[0], accounts: await accountRows(ctx, args[0]?.accounts) }] },
      async result(ctx, value, args) {
        const names = new Set(list(args[0]?.accounts).map((item) => item.name))
        const hide = (item: Any) => (item?.name && !names.has(item.name) ? { ...item, name: undefined } : item)
        const mine = new Set(idsOf(args))
        return { ...value, items: list(value?.items).filter((item) => mine.has(item.id)).map((item) => ({ ...item, blocked: hide(item.blocked), reasons: list(item.reasons).map(hide), move: item.move && names.has(item.move.name) ? item.move : undefined })) }
      },
    },
    profit: same,
  },
  matrixDistribute: {
    shop: { async args(ctx, args) { await ownTasks((input) => list(input[0]?.taskIds))(ctx, args); for (const item of list(args[0]?.accounts)) await ownAccount(ctx, item?.uid) }, result: newTasks },
    profit: same,
  },
  localizeCreate: { shop: { args: ownTasks((args) => list(args[0]?.taskIds)), result: newTasks }, profit: same },
}

/* ================================================================== 达人 */
/** 佣金、样品成本、赚多少 */
const HUB_PROFIT = {
  commission: ZERO, previousCommission: ZERO, commissionBase: ZERO, actualCommissionBase: ZERO, estCommission: ZERO, actualCommission: ZERO, adsCommission: ZERO, estAdsCommission: ZERO, standardRate: ZERO, adsRate: ZERO,
  sampleCost: ZERO, sampleCostMissing: ZERO, missingCost: ZERO, productsMissingCost: ZERO, sampleRoi: null, costOverride: null, costManualAbove: null,
  cost: null, costMissing: ZERO, wastedCost: ZERO, net: ZERO, roi: null, spend: ZERO, commissionPaid: ZERO, roiMin: undefined, commissionRate: undefined,
}
const hubProfit = (value: Any) => blank(value, HUB_PROFIT)
/** 建邀约要填给达人的佣金比例，这个留着；只去掉效果里的钱 */
const hubShop = (path: string, profit: Spec['profit'] = same): Spec => ({ shop: { args: oneShop(path) }, profit })
const latest = (time: string) => (results: Any[]) => concat(results).sort((a, b) => (Number(b?.[time]) || 0) - (Number(a?.[time]) || 0))
/** 几家店的行接起来，还按原来的时间倒序 */
const hubRows = (time: string, profit: Spec['profit'] = same): Spec => ({ shop: { args: canOne('0'), each: each('0', latest(time)), result: byShopId }, profit })
/** 几千行切成几段文字传的那种 */
const TEXT_ROWS = 500
const toTexts = (rows: Any[]) => Array.from({ length: Math.ceil(rows.length / TEXT_ROWS) }, (_, index) => JSON.stringify(rows.slice(index * TEXT_ROWS, (index + 1) * TEXT_ROWS)))
const hubText = (time: string, profit?: (rows: Any) => Any): Spec => ({
  shop: { args: canOne('0'), each: each('0', (results) => toTexts(latest(time)(results.map((texts) => list(texts).flatMap((text) => JSON.parse(text)))))) },
  profit: profit ? (value) => list(value).map((text) => JSON.stringify(profit(JSON.parse(text)))) : same,
})
const ownPrefix = (pick: (args: Any[]) => unknown[]) => (ctx: Ctx, args: Any[]) => {
  const ids = pick(args)
  if (!ids.length || ids.some((id) => !ctx.canShop(String(id || '').split(':')[0]))) refuse(REFUSED_ITEM)
}
/** 达人和别的店的往来：只看部分店铺的成员看不到没给他的店 */
const ownLinks = (ctx: Ctx, rows: Any) => list(rows).map((row) => ({
  ...row,
  links: row.links && list(row.links).filter((link) => ctx.canShop(link.shopId)),
  fit: row.fit?.shopId && !ctx.canShop(row.fit.shopId) ? { ...row.fit, shopId: undefined, shopName: undefined } : row.fit,
}))
const outreachCall = (profit: Spec['profit'] = same): Spec => ({ shop: { args: async (ctx, args) => { if (!ctx.canShop(await ctx.outreachShop(String(args[0] || '')))) refuse(REFUSED_ITEM) } }, profit })
const rateOf = (value: Any, fulfilled: number, overdue: number) => ({ ...value, fulfillmentRate: fulfilled + overdue ? fulfilled / (fulfilled + overdue) : undefined })
/** 只去掉成本那条，会剩下「要人看、又没写原因」的行，等于告诉他是成本：要人看的原因都不说 */
const SOFT_REASONS = ['cost', 'costMissing', 'levelC', 'cannotApprove']
const noCostReasons = (value: Any) => ({ ...value, rows: list(value?.rows).map((row) => ({ ...row, reasons: list(row.reasons).filter((reason) => !SOFT_REASONS.includes(reason.code)) })), ...(value?.todo ? { todo: { ...value.todo, missingCost: 0 } } : {}) })

/** 几家店的待办相加；时间不能相加：最早要发货的取最小，查过、同步过的取最近 */
function reviewTotals(results: Any[]) {
  const total = sum(results.map((item) => ({ ...item, rows: undefined, rules: undefined, autoCheckedAt: undefined, syncedAt: undefined, todo: item.todo && { ...item.todo, toShipFirst: undefined } })))
  const ship = results.map((item) => item.todo?.toShipFirst).filter(Boolean)
  return {
    ...total, autoCheckedAt: newest(results.map((item) => item.autoCheckedAt)), syncedAt: newest(results.map((item) => item.syncedAt)),
    ...(total.todo ? { todo: { ...total.todo, toShipFirst: ship.length ? Math.min(...ship) : undefined } } : {}),
  }
}

const tiktokCreatorHub: Record<string, Spec> = {
  listShops: { shop: { result: (ctx, value) => list(value).filter((shop) => ctx.canShop(shop.id)) }, profit: same },
  cnyRates: plain, listTemplates: plain, getSettings: plain, getAutoSync: plain, outreachSettings: plain, outreachRewrite: plain, outreachChinese: plain,
  syncSamples: hubShop('0', hubProfit), syncShop: hubShop('0.id', hubProfit), getSyncProgress: hubShop('0'), listSyncJobs: hubShop('0'),
  listVideos: hubRows('postedAt', hubProfit), listVideosText: hubText('postedAt', hubProfit), listOrders: hubRows('createdAt', hubProfit), listCrm: hubRows('lastAt', hubProfit), listSamples: hubRows('createdAt', hubProfit),
  poolRows: hubRows('lastSeenAt'), poolRowsText: hubText('lastSeenAt'), listPool: hubRows('lastSeenAt'), listMyCreators: hubRows('lastAt', hubProfit), listMyCreatorsText: hubText('lastAt', hubProfit),
  listContacts: { shop: { result: byShopId }, profit: same },
  poolSummary: { shop: { args: canOne('0'), each: each('0', (results) => ({ stamp: results.map((item) => item.stamp).join('|'), total: sum(results.map((item) => item.total)), tags: [...new Set(concat(results.map((item) => item.tags)))] })) }, profit: same },
  listLists: { shop: { args: canOne('0'), each: each('0', (results) => results[0].map((item: Any) => ({ ...item, count: results.reduce((total, rows) => total + (rows.find((row: Any) => row.id === item.id)?.count || 0), 0) }))) }, profit: hubProfit },
  ordersPage: {
    shop: {
      args: canOne('0.shopId'),
      each: each('0.shopId', (results, args) => {
        const rows = args[0]?.view === 'creators' ? 'creators' : 'orders'
        const page = mergePage(results, args, rows, (row) => (rows === 'creators' ? row.amount : row.createdAt), { sortBy: '', size: 20 })
        return { empty: results.every((item) => item.empty), page: page.page, total: page.total, totals: concat(results.map((item) => item.totals)), orders: [], creators: [], [rows]: page.items }
      }, { pages: { rows: (args) => (args[0]?.view === 'creators' ? 'creators' : 'orders'), max: 200 } }),
    },
    profit: hubProfit,
  },
  getOverview: {
    shop: {
      args: canOne('0'),
      each: each('0', async (results, _args, ctx, keys) => {
        const shops = concat(results.map((item) => item.shops)).filter((shop) => ctx.canShop(shop.shopId))
        const money = (await import('../money/rates')).shopMoneyPlan(ctx.shops.filter((shop) => keys.includes(shop.id)))
        const priced = shops.map((shop) => { const factor = money.shopFactor(shop.shopId); return { ...shop, window: undefined, ...Object.fromEntries(['gmv', 'previousGmv', 'refundedGmv', 'commission', 'previousCommission'].map((key) => [key, shop[key] == null ? shop[key] : shop[key] * factor])) } })
        const window = shops.map((shop) => shop.window).filter(Boolean).sort((a, b) => b.end - a.end)[0]
        const totals = { ...sum(priced), shopId: 'all', window }
        return { totals: rateOf(totals, totals.sampleFunnel?.fulfilled || 0, totals.overdueSamples || 0), shops, currency: money.currency }
      }),
    },
    profit: hubProfit,
  },
  getFulfillment: {
    shop: { args: canOne('0'), each: each('0', async (results, _args, ctx) => {
      const creators = byShopId(ctx, concat(results.map((item) => item.creators)))
      return { settings: results[0].settings, creators, summary: (await import('../../../shared/creatorHubFulfillment')).summarize(creators) }
    }) },
    profit: hubProfit,
  },
  // 样品记录页一次要齐样品和成本：看不到成本的给空表，页面照常打开
  listCosts: hubRows('updatedAt', () => []), sampleCosts: hubRows('updatedAt', () => []),
  sparkList: { shop: { args: canOne('0'), each: each('0', (results) => ({ records: concat(results.map((item) => item.records)), worth: concat(results.map((item) => item.worth)) })) }, profit: same },
  levelRules: hubShop('0'), outreachVerified: hubShop('0'),
  setLevel: { shop: { args: ownPrefix((args) => [args[0]?.key]) }, profit: same },
  setRepeat: { shop: { args: ownPrefix((args) => list(args[0]?.keys)) }, profit: same },
  removePool: { shop: { args: ownPrefix((args) => list(args[0])) }, profit: same },
  createList: { shop: { result: (_ctx, value) => ({ ...value, count: undefined }) }, profit: same },
  updateSample: { shop: { args: ownPrefix((args) => [args[0]?.id]) }, profitArgs: (args) => {
    // 键要去掉：留着 undefined 会把店主手填的成本清掉
    const { costOverride, ...rest } = args[0] || {}
    if (costOverride != null) refuse('需要店主开通「看成本和利润」')
    return [rest]
  }, profit: hubProfit },
  saveProfile: hubShop('0.shopId'), saveContact: hubShop('0.shopId'), logContact: hubShop('0.shopId'), getCreatorDetail: { shop: { args: oneShop('0.shopId'), result: (ctx, value) => (value?.links ? { ...value, links: list(value.links).filter((link: Any) => ctx.canShop(link.shopId)) } : value) }, profit: hubProfit },
  setPoolStar: { shop: { args: ownPrefix(idsOf) }, profit: same },
  setListMembers: { shop: { args: ownPrefix(idsOf) }, profit: same },
  saveToLibrary: hubShop('0.shopId'), platformQuota: hubShop('0.shopId'),
  marketBrowse: { shop: { args: oneShop('0.query.shopId'), result: (ctx, value) => ({ ...value, rows: ownLinks(ctx, value?.rows) }) }, profit: same },
  marketMeta: hubShop('0.shopId'), marketPickStart: hubShop('0.query.shopId'), marketPickProgress: hubShop('0'), marketPickStop: hubShop('0'), marketPickResult: { shop: { args: oneShop('0'), result: (ctx, value) => (Array.isArray(value) ? ownLinks(ctx, value) : value?.rows ? { ...value, rows: ownLinks(ctx, value.rows) } : value) }, profit: same }, marketWarm: hubShop('0'),
  importStart: hubShop('0.shopId'), importProgress: hubShop('0'), importStop: hubShop('0'),
  // 邀约、私信、邀约组
  outreachPlan: hubShop('0.shopId'), outreachCreate: hubShop('0.shopId'), outreachProducts: hubShop('0.shopId'),
  setOwnAccount: hubShop('0.shopId'),
  creatorPicks: {
    shop: {
      args: canOne('0'), each: each('0', async (results) => (await import('../../../shared/creatorPicks')).mergePicks(results)),
      // 在他看不到的店出的单，不能从「另一家店会卖」里露出来
      result: (ctx, value) => value?.groups && { ...value, groups: Object.fromEntries(Object.entries(value.groups).map(([group, part]: Any) => {
        const rows = list(part?.rows).filter((item) => !item.fromShopId || ctx.canShop(item.fromShopId)).map((item) => ({ ...item, row: ownLinks(ctx, [item.row])[0] }))
        return [group, { total: group === 'cross' ? rows.length : part.total, rows }]
      })) },
    },
    profit: (value) => value?.groups && { ...value, groups: Object.fromEntries(Object.entries(value.groups).map(([group, part]: Any) => [group, { ...part, rows: list(part?.rows).map(({ net: _net, netComplete: _complete, ...item }: Any) => item) }])) },
  },
  outreachProductFacts: hubShop('0.shopId', (value) => Object.fromEntries(Object.entries(value || {}).map(([id, item]: Any) => { const { sampleCost: _sampleCost, shippingUnknown: _shipping, perOrder: _perOrder, breakEvenOrders: _orders, ...rest } = item; return [id, rest] }))),
  repeatCandidates: { shop: { args: canOne('0'), each: each('0', (results) => ({ verdict: results[0]?.verdict, rows: concat(results.map((item) => item.rows)).sort((a, b) => b.orders - a.orders) })), result: (ctx, value) => ({ ...value, rows: byShopId(ctx, list(value?.rows)) }) }, profit: (value) => ({ ...value, rows: list(value?.rows).map(({ net: _net, complete: _complete, ...row }: Any) => row) }) },
  repeatStart: { shop: { args: ownPrefix((args) => list(args[0]?.shops).map((item) => item?.shopId)) }, profit: same },
  outreachToday: hubRows('at'), outreachList: hubRows('createdAt'), outreachMarks: hubRows('lastAt'), outreachConversations: hubRows('lastAt'), outreachFunnel: hubShop('0', (value) => {
    const clean = hubProfit({ ...value, compare: undefined })
    // 按佣金比例比效果里只去掉回报
    return { ...clean, compare: value?.compare && { ...value.compare, commissions: list(value.compare.commissions).map((item) => ({ ...item, roi: undefined })) }, batches: list(clean.batches).map((item, index) => ({ ...item, commission: value.batches[index].commission })) }
  }),
  outreachDetail: outreachCall(), outreachPause: outreachCall(), outreachResume: outreachCall(), outreachStop: outreachCall(), outreachFollow: outreachCall(), outreachRetry: outreachCall(), outreachRemove: outreachCall(),
  groupsSummary: hubShop('0'), groupsSync: hubShop('0'), groupsList: hubShop('0.shopId'), groupsPreview: hubShop('0.shopId'), groupsStart: hubShop('0.shopId'), fillPlan: hubShop('0.shopId'), fillStart: hubShop('0.shopId'),
  // 样品
  samplesReview: {
    shop: { args: canOne('0'), each: each('0', (results) => ({ ...reviewTotals(results), rows: concat(results.map((item) => item.rows)).sort((a, b) => (a.expireAt || Infinity) - (b.expireAt || Infinity)), rules: undefined })) },
    profit: (value) => noCostReasons(hubProfit(value)),
  },
  samplesRules: hubShop('0', hubProfit),
  samplesRulesPreview: { shop: { args: oneShop('0') }, profitArgs: (args) => { const { costManualAbove: _kept, ...rest } = args[1] || {}; return [args[0], rest] }, profit: (value) => ({ ...value, reasons: Object.fromEntries(Object.entries(value?.reasons || {}).filter(([key]) => !/^cost/.test(key))) }) },
  samplesStart: hubShop('0.shopId'), samplesRefresh: hubShop('0'), samplesNudge: hubShop('0.shopId'),
  samplesShip: { shop: { args: canOne('0'), each: each('0', (results) => ({ rows: concat(results.map((item) => item.rows)), counts: sum(results.map((item) => item.counts)), nudge: undefined })) }, profit: hubProfit },
  samplesEffect: hubShop('0', (value) => blank(value, { ...HUB_PROFIT, cost: ZERO })),
  // 收件箱
  inboxList: hubShop('0.shopId'), inboxRefresh: hubShop('0'), inboxThread: hubShop('0.shopId'), inboxSuggest: hubShop('0.shopId'), inboxTranslate: hubShop('0.shopId'), inboxSend: hubShop('0.shopId'),
  inboxSetCategory: hubShop('0.shopId'), inboxArchive: hubShop('0.shopId'), inboxAutoSettings: hubShop('0'), inboxSummary: hubRows('lastAt'),
}

/* ================================================================== GMV MAX */
const NO_AD_STORE = '这家店还没对上投放里的店铺，请店主先在「店铺」页选好'
/** 有系列看系列，再看店、授权绑定；都没有的（整个公司共用的）按 shared 决定 */
const adRow = (ctx: Ctx, shared = false) => async (row: Any): Promise<boolean> => {
  if (row?.campaignId) return ctx.canCampaign(row.campaignId)
  if (row?.storeId) return (await ctx.stores()).has(row.storeId)
  if (row?.bindingId) return (await ctx.stores()).has((await ctx.bindings()).find((item) => item.id === row.bindingId)?.storeId || '')
  return shared
}
const adRows = (ctx: Ctx, rows: Any, shared = false) => filter(list(rows), adRow(ctx, shared))
const ownCampaigns = (pick: (args: Any[]) => unknown[]) => async (ctx: Ctx, args: Any[]) => {
  const ids = pick(args)
  if (!ids.length) refuse(REFUSED_ITEM)
  for (const id of ids) if (!await ctx.canCampaign(id)) refuse(REFUSED_ITEM)
}
const ownAdvice = (pick: (args: Any[]) => unknown[]) => async (ctx: Ctx, args: Any[]) => {
  const found = await Promise.all(pick(args).map((id) => ctx.recommendation(String(id || ''))))
  await ownCampaigns(() => found.map((item) => item?.campaignId))(ctx, args)
}
const adStoreArg = async (ctx: Ctx, args: Any[]) => {
  const stores = await ctx.stores()
  const { storeId, campaignId } = args[0] || {}
  if (!stores.size) refuse(ctx.keys.length ? NO_AD_STORE : NO_SHOP)
  if (!noShop(storeId) && !stores.has(storeId)) refuse(REFUSED_SHOP)
  if (!noShop(campaignId) && !await ctx.canCampaign(campaignId)) refuse(REFUSED_ITEM)
}
const EMPTY_GUARD = { complete: false, contributionMarginRate: '0', breakEvenRoi: '0', effectiveRoiFloor: '0', productCount: 0, coveredProductCount: 0, productCoveragePercent: 0, variantCount: 0, coveredVariantCount: 0, reason: '' }
const AD_PROFIT = {
  profitGuard: EMPTY_GUARD, profitGuards: {}, storeCosts: [], storeProfitSummaries: [], portfolioPlans: [], backtests: [],
  estimatedProfit: ZERO, profitEstimateAvailable: false, profitFloor: ZERO, adFactor: 1, projectedNetProfitDelta: ZERO, projectedProfitDelta: ZERO, preEstimatedProfit: ZERO, postEstimatedProfit: ZERO,
  profitDeltaPercent: ZERO, averageProfitDeltaPercent: ZERO, settlementBreakEven: null, settlementCoverage: null, contributionMarginRate: ZERO, breakEvenRoi: ZERO, effectiveRoiFloor: ZERO,
  purchaseCost: '', firstMileCost: '', lastMileCost: '', warehousingCost: '', platformCommissionRate: '', creatorCommissionRate: '', costBlocked: ZERO,
  profitSafetyMarginPercent: undefined, winningCreativeCount: ZERO, winnerCount: ZERO, winners: ZERO, intelligenceScore: ZERO,
}
/** 文字里写着保本线、毛利数字的那句去掉；英文代号不动（页面拿它找对应的话） */
const isProfitText = (value: unknown) => typeof value === 'string' && PROFIT_WORDS.test(value) && (/\s/.test(value) || /[一-鿿]/.test(value))
function dropProfitText(value: Any): Any {
  if (Array.isArray(value)) return value.filter((item) => !isProfitText(item)).map(dropProfitText)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, ['reason', 'lastError', 'error', 'message', 'note'].includes(key) && isProfitText(item) ? '' : dropProfitText(item)]))
  return value
}
/** 这些信号、状态都是拿实际回报和保本线比出来的 */
const FLOOR_SIGNAL = /profit|floor|margin|break_?even|settle|cost_data|scale_threshold|winner|winning/i
const SIGNAL_LISTS = ['signals', 'blockers', 'reasonCodes', 'blockedReasons']
const FLOOR_VALUES: Record<string, { from: string[]; to: unknown }> = {
  label: { from: ['winner', 'watch'], to: undefined },
  state: { from: ['winner', 'scale_ready', 'losing'], to: 'stable' },
  intelligenceState: { from: ['winner', 'scale_ready', 'losing'], to: 'stable' },
  recommendedFocus: { from: ['validate_profit', 'complete_costs', 'scale_budget'], to: 'hold_efficiency' },
  recommendedAction: { from: ['complete_costs', 'scale', 'reduce', 'exclude'], to: 'hold' },
  reason: { from: ['profit_feedback_positive', 'profit_feedback_negative'], to: 'mixed_feedback' },
}
function dropFloorMarks(value: Any): Any {
  if (Array.isArray(value)) return value.map(dropFloorMarks)
  if (!value || typeof value !== 'object') return value
  const scored = Array.isArray(value.signals)
  return Object.fromEntries(Object.entries<Any>(value).map(([key, item]) => {
    if (SIGNAL_LISTS.includes(key) && Array.isArray(item)) return [key, item.filter((signal) => typeof signal !== 'string' || !FLOOR_SIGNAL.test(signal)).map(dropFloorMarks)]
    if (Object.hasOwn(FLOOR_VALUES, key) && FLOOR_VALUES[key]!.from.includes(item)) return [key, FLOOR_VALUES[key]!.to]
    // 分数里含「过没过保本线」
    if (key === 'score' && scored) return [key, 0]
    // 建议的依据里，「目标回报」放的其实是保本保护线
    if (key === 'evidence' && item && typeof item === 'object' && !Array.isArray(item)) return [key, dropFloorMarks('targetRoi' in item ? { ...item, targetRoi: '0' } : item)]
    return [key, dropFloorMarks(item)]
  }))
}
/** 系统建议的目标回报多半是拿保本线算的，等于把保本线说出来了；自己手填的不算 */
function dropRoiAdvice(value: Any): Any {
  if (Array.isArray(value)) return value.map(dropRoiAdvice)
  if (!value || typeof value !== 'object') return value
  const next: Any = Object.fromEntries(Object.entries<Any>(value).map(([key, item]) => [key, dropRoiAdvice(item)]))
  if ('proposedRoasBid' in next && Number(next.proposedRoasBid) !== Number(next.currentRoasBid) && next.actionPayload?.source !== 'manual') {
    next.proposedRoasBid = ''
    if (next.actionPayload && 'roasBid' in next.actionPayload) next.actionPayload.roasBid = ''
  }
  if ('recommendedRoasBid' in next) next.recommendedRoasBid = ''
  if ('proposedTargetRoi' in next) next.proposedTargetRoi = ''
  if (next.source === 'recommendation' && 'targetValue' in next) next.targetValue = ''
  if (typeof next.description === 'string') next.description = next.description.replace(/^Target ROI [\d.]+ to [\d.]+\.\s*/, '')
  return next
}
/** 能改广告的要批准建议，目标回报留着 */
const adProfit = (value: Any, _args: Any[], ctx: Ctx) => {
  const next = dropFloorMarks(dropProfitText(blank(value, AD_PROFIT)))
  return ctx.actor.switches.includes('editAds') ? next : dropRoiAdvice(next)
}
/** 按利润排序也会看出谁赚谁亏 */
const adSortArgs = (fallback: string) => (args: Any[]) => (!args[0]?.sortBy || /profit|score/i.test(String(args[0].sortBy)) ? put(args, '0.sortBy', fallback) : args)
/** 按「赢家」筛也会看出来 */
const OPEN_STATES = ['testing', 'waste', 'fatigued', 'blocked']
const creativeArgs = (args: Any[]) => {
  const next = adSortArgs('cost')(args)
  if (noShop(next[0]?.state)) return next
  return put(next, '0.state', String(next[0].state).split(',').map((item) => item.trim()).filter((item) => OPEN_STATES.includes(item)).join(',') || 'all')
}
const countBy = (key: string, values: string[]) => (rows: Any[]) => Object.fromEntries(values.map((value) => [value, rows.filter((row) => row[key] === value).length]))
const withRoi = (value: Any, spend = 'cost') => value && ({ ...value, roi: Number(value[spend]) > 0 ? Number(value.revenue) / Number(value[spend]) : 0 })
const adPage = (options: { sortBy: string; search?: Spec['profitSearch']; value?: (row: Any, sortBy: string) => Any; summary?: (results: Any[]) => Any }): Spec => ({
  shop: {
    args: adStoreArg,
    each: each('0.storeId', async (results, args) => {
      const page = mergePage(results, args, 'items', options.value || ((row, sortBy) => row[sortBy]), { sortBy: options.sortBy, size: 25 })
      return { ...results[0], ...page, ...(results[0].summary ? { summary: sum(results.map((item) => item.summary)) } : {}), ...options.summary?.(results) }
    }, { ads: true, pages: { rows: () => 'items', max: 100 } }),
  },
  profitArgs: adSortArgs(options.sortBy === 'projectedNetProfitDelta' ? 'createdAt' : options.sortBy),
  profit: adProfit,
  ...(options.search ? { profitSearch: options.search } : {}),
})

const diagnosisProfit = (item: Any) => {
  if (!item) return item
  const code = item.code
  // 亏钱的「加到多少」、花不出去的「降到多少」都是从保本线算出来的
  const hideTo = code === 'losing' || code === 'underspend'
  return {
    ...item, adFactor: 1, marginSource: 'missing', impactPerDay: 0,
    lines: { ...item.lines, breakEvenRoi: null, recommendedTargetRoi: null }, window: { ...item.window, profit: null },
    params: { ...item.params, breakEven: '-', ...(item.params?.profitPerDay !== undefined ? { profitPerDay: '-' } : {}), ...(hideTo && item.params?.to !== undefined ? { to: '-' } : {}) },
    action: hideTo && item.action ? { ...item.action, to: undefined } : item.action,
  }
}
async function mergeV2(results: Any[]) {
  const { buildDailyChecklist, summarizeAccount } = await import('../tiktok-gmv-max/diagnosis')
  const all = concat(results.map((item) => item.diagnoses)).sort((a, b) => b.window.cost - a.window.cost)
  const stores = concat(results.map((item) => item.stores))
  return {
    ...results[0], stores, diagnoses: all, checklist: buildDailyChecklist(all), summary: summarizeAccount(all), observing: all.filter((item) => item.learning?.active && item.learning.since),
    lastSyncedAt: newest(results.map((item) => item.lastSyncedAt)) || null, setupNeeded: concat(results.map((item) => item.setupNeeded)),
    currency: stores.every((store) => store.currency === stores[0]?.currency) ? stores[0]?.currency : undefined,
    recentChanges: concat(results.map((item) => item.recentChanges)).sort((a, b) => b.at - a.at).slice(0, 20),
  }
}
const v2Settings = async (ctx: Ctx, settings: Any) => settings && ({ ...settings, storeMargins: Object.fromEntries(await filter(Object.entries(settings.storeMargins || {}), async ([storeId]) => (await ctx.stores()).has(storeId))) })
const campaignCall = (pick: (args: Any[]) => unknown[] = (args) => [args[0]?.campaignId]): Spec => ({ shop: { args: ownCampaigns(pick) }, profit: adProfit })
const adviceCall = (pick: (args: Any[]) => unknown[]): Spec => ({ shop: { args: ownAdvice(pick) }, profit: adProfit })

/** 成员能改的规则；不在这里的（自动执行、各项自动权限、试运行、出单为 0 自动停）保持店主现在的设置 */
const POLICY_FIELDS = ['campaignId', 'preset', 'minRoi', 'minOrders', 'minCompleteDays', 'cooldownHours', 'dailyBudgetChangeLimitPercent', 'targetCpa', 'creativeTestBudget', 'creativeExplorationSharePercent', 'minExplorationCreatives', 'winnerTrafficCapPercent', 'profitSafetyMarginPercent', 'decisionRules']
const tiktokGmvMax: Record<string, Spec> = {
  getDashboard: {
    shop: {
      async result(ctx, value) {
        const stores = await ctx.stores()
        const next = { ...value }
        for (const key of ['dailyMetrics', 'recommendations', 'policies', 'audits', 'storeCosts', 'productCosts', 'creativeMetrics', 'creativeAssets', 'realtimeSamples', 'pacingDiagnostics', 'ruleBindings', 'listEntries', 'sessions', 'backtests', 'learningSnapshots', 'actionOutcomes', 'strategyCalibrations', 'creativeInsights', 'productInsights', 'storeProfitSummaries'])
          if (key in next) next[key] = await adRows(ctx, next[key])
        next.bindings = list(value.bindings).filter((item) => stores.has(item.storeId))
        next.campaigns = list(value.campaigns).filter((item) => stores.has(item.storeId))
        next.ruleGroups = await adRows(ctx, value.ruleGroups, true)
        next.profitGuards = Object.fromEntries(await filter(Object.entries(value.profitGuards || {}), ([id]) => ctx.canCampaign(id)))
        next.recommendationSummary = Object.fromEntries(Object.keys(value.recommendationSummary || {}).map((status) => [status, next.recommendations.filter((item: Any) => item.status === status).length]))
        // 下面这些是全部店混在一起的，拆不开：给空的
        next.portfolioPlans = []
        next.notifications = []
        delete next.creativeInsightSummary
        next.catalog = { ...sum([{ products: 0, configuredProducts: 0, identities: 0, videos: 0 }]), lastProductSyncedAt: value.catalog?.lastProductSyncedAt, lastCreativeSyncedAt: value.catalog?.lastCreativeSyncedAt }
        const clean = (item: Any) => item && ({ id: item.id, name: item.name, state: item.state, serverUrl: item.serverUrl, expiresAt: item.expiresAt, lastConnectedAt: item.lastConnectedAt, missingTools: item.missingTools || [], capabilities: item.capabilities, createdAt: item.createdAt, updatedAt: item.updatedAt })
        next.connection = clean(value.connection)
        next.connections = list(value.connections).map(clean)
        next.coverage = value.coverage && { lastSyncAt: value.coverage.lastSyncAt, syncStale: value.coverage.syncStale, authExpired: value.coverage.authExpired, missing: list(value.coverage.missing).filter((item) => next.bindings.some((binding: Any) => binding.advertiserId === item.advertiserId && binding.storeName === item.storeName)) }
        next.notificationConfig = null
        return next
      },
    },
    profit: (value, args, ctx) => ({ ...adProfit(value, args, ctx), productCosts: [], notifications: [], notificationConfig: null }),
  },
  // 「低于保本线」那种提醒会带出保本线
  getAlerts: { shop: { result: (ctx, value) => adRows(ctx, value) }, profit: (value) => list(value).filter((item) => item.kind !== 'roi_below_floor') },
  getCampaignWorkspace: { shop: { args: ownCampaigns((args) => [args[0]?.campaignId]) }, profit: (value, args, ctx) => ({ ...adProfit(value, args, ctx), productCosts: { ...value?.productCosts, items: [], total: 0 } }) },
  getReport: campaignCall(),
  getCampaignPage: adPage({
    sortBy: 'cost', value: (row, sortBy) => (sortBy === 'name' ? row.name : sortBy === 'budget' ? row.budget : sortBy === 'profitFloor' ? row.profitGuard?.effectiveRoiFloor : row.metrics?.[sortBy] ?? row.metrics?.cost),
    summary: (results) => ({ excludedStores: [...new Set(concat(results.map((item) => item.excludedStores)))], previousSummary: sum(results.map((item) => item.previousSummary)) }),
  }),
  getCreativePage: { ...adPage({ sortBy: 'cost', summary: (results) => ({ summary: withRoi(sum(results.map((item) => item.summary))), segments: sum(results.map((item) => item.segments)), overall: withRoi(sum(results.map((item) => item.overall))) }) }), profitArgs: creativeArgs },
  getProductPage: adPage({ sortBy: 'grossRevenue', summary: (results) => ({ summary: withRoi(sum(results.map((item) => item.summary)), 'spend') }) }),
  getActionPage: adPage({
    sortBy: 'projectedNetProfitDelta',
    search: {
      text: (row, name) => `${name} ${row.campaignId} ${row.actionType || ''} ${row.kind}`,
      summary: (rows) => ({ ...countBy('status', ['pending', 'executed', 'failed'])(rows), shadow: rows.filter((row) => row.status === 'pending' && row.shadow).length }),
    },
  }),
  getOutcomePage: adPage({
    sortBy: 'measuredAt',
    summary: (results) => {
      const total = sum(results.map((item) => item.total)) || 0
      const average = (key: string) => (total ? results.reduce((all, item) => all + (Number(item.summary?.[key]) || 0) * item.total, 0) / total : 0)
      return { summary: { successful: sum(results.map((item) => item.summary?.successful || 0)), successRate: average('successRate'), averageRoiDeltaPercent: average('averageRoiDeltaPercent'), averageProfitDeltaPercent: average('averageProfitDeltaPercent') } }
    },
  }),
  getAuditPage: adPage({ sortBy: 'createdAt', search: { text: (row, name) => `${name} ${row.campaignId || ''} ${row.action} ${row.status} ${row.remoteRequestId || ''}`, summary: countBy('status', ['succeeded', 'failed', 'started']) } }),
  getListEntryPage: adPage({ sortBy: 'updatedAt' }),
  getV2Workspace: {
    shop: { args: adStoreArg, each: each('0.storeId', (results) => mergeV2(results), { ads: true }), result: async (ctx, value) => ({ ...value, settings: await v2Settings(ctx, value.settings) }) },
    profit: (value) => ({
      ...value, diagnoses: list(value.diagnoses).map(diagnosisProfit), checklist: list(value.checklist).map(diagnosisProfit), observing: list(value.observing).map(diagnosisProfit),
      stores: list(value.stores).map((store) => ({ ...store, marginPercent: null, adFactor: 1 })), setupNeeded: [], settings: { ...value.settings, storeMargins: {} }, summary: { ...value.summary, profit7d: null },
    }),
  },
  saveV2Settings: {
    // 判断标准是全部店共用的，限定店铺的成员只能填自己店的毛利率
    shop: { args: async (ctx, args) => { if (args[0]?.thresholds) refuse('判断标准是全部店共用的，请找店主改'); if (noShop(args[0]?.storeId)) refuse(PICK_SHOP); await adStoreArg(ctx, args) }, result: v2Settings },
  },
  // 整份规则：限定店铺的不开。成员提交里的自动执行、试运行开关一律去掉，电脑按现在的值留着
  savePolicy: {
    member: (args) => {
      if (!args[0]?.campaignId) refuse(REFUSED_ITEM)
      return [Object.fromEntries(POLICY_FIELDS.filter((key) => args[0][key] !== undefined).map((key) => [key, args[0][key]]))]
    },
    // 他看不到安全边际，不带就是保持现在的
    profitArgs: (args) => { const { profitSafetyMarginPercent: _kept, ...rest } = args[0]; return [rest] },
    profit: adProfit,
  },
  recordV2Change: campaignCall(),
  undoV2Change: { shop: { args: async (ctx, args) => { const campaignId = await ctx.adChangeCampaign(String(args[0]?.id || '')); await ownCampaigns(() => [campaignId])(ctx, args) } }, profit: same },
  applyManualChange: campaignCall(),
  applyManualChanges: campaignCall((args) => list(args[0]?.changes).map((item) => item?.campaignId)),
  approve: adviceCall((args) => [args[0]?.id]), reject: adviceCall((args) => [args[0]?.id]), rollback: adviceCall((args) => [args[0]?.id]), approveBatch: adviceCall(idsOf),
}

/* ================================================================== 混剪 */
/** 成片和素材不分店；发到哪个号、投放成绩可能是别家店的，去掉 */
const noResults = (row: Any) => ({ ...row, publishTaskIds: undefined, posts: undefined, link: undefined, performance: undefined })
const mixStudio: Record<string, Spec> = {
  library: { shop: { result: (_ctx, value) => list(value).map(noResults) } },
  ledger: { shop: { result: (_ctx, value) => list(value).map(noResults) } },
  // 「参考了哪些卖得好的」里有成绩
  preview: { shop: { result: (_ctx, value) => ({ ...value, learned: undefined }) } },
}

/* ================================================================== 素材画面 */
const media: Record<string, Spec> = {
  publish: { shop: { args: async (ctx, args) => { if (!await canPath(ctx.actor.memberId, args[0]?.path)) refuse('这个素材没有对你开放，刷新页面后再试') } }, profit: same },
}

/* ================================================================== 经营数据 */
/** 设置里有飞书推送的地址和密钥，任何成员都不给 */
const contentHub: Record<string, Spec> = { latestBriefs: { clean: (value) => ({ daily: value.daily, weekly: value.weekly }) } }

export const TEAM_SCOPE_METHODS: Record<string, Record<string, Spec>> = { sellerInventory, storeProducts, storeEdits, imageResults, productCodes, listingDrafts, tiktokPublisher, tiktokCreatorHub, tiktokGmvMax, mixStudio, media, contentHub }
export type { Invoke }
