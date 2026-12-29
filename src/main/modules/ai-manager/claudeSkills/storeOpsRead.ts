/** 只看不动：商品库、店铺商品、库存、订单汇总、保本线、要用户填的清单。 */
import { compareCodes, normalizeProductCode } from '../../../../shared/productCode'
import { productCoverPath } from '../../../../shared/productCover'
import { EDIT_KINDS, editKindOf, type StoreEdit } from '../../../../shared/storeEdits'
import { STORE_FILTERS, type StoreFilter, type StoreProductRow } from '../../../../shared/storeProducts'
import { viralKindOf } from '../../../../shared/viralKinds'
import type { ProductMargin } from '../../content-hub/productMargin'
import type { Product } from '../../products/types'
import type { SupplyState } from '../../../../shared/aiManagerSupply'
import { growthMissingCost, growthStyles, staleShops, type GrowthStyle } from '../growth/compute'
import { deps, limitOf, list, needsYou, problem, shopOf, text, unique, when } from './storeOpsDeps'
import { SUPPLY_FLAG_ZH, SUPPLY_STATE_ZH } from './storeOpsSupply'
import type { ClaudeSkill } from './types'

const MAX_ROWS = 50
const MAX_CODES = 50
/** 读详情会触发滑块，一次只读这么几个 */
const MAX_DETAILS = 3
/** 找缺尺寸、缺图时最多翻这么多个商品 */
const MAX_LOOK = 300

const codesOf = (command: any) => unique(list(command.codes)).map(normalizeProductCode)
const checkCodes = (command: any) => {
  if (command.codes !== undefined && !Array.isArray(command.codes)) throw new Error('codes 要写成列表')
  if (list(command.codes).length > MAX_CODES) throw new Error(`一次最多看 ${MAX_CODES} 个款号`)
}
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))

/** 尺寸从哪来、缺什么；不是首饰的不催尺寸 */
async function lookAt(product: Product) {
  const stated = await deps().statedSize(product).catch(() => undefined)
  const images = unique((product.images || []).map((image) => image.filePath), 500)
  const missing = [
    !product.code ? '款号' : '',
    !images.length && !product.realPhotoPaths?.length ? '图片' : (await deps().photosTooSmall(product)) ? '清楚的图（现在的都太小）' : '',
    viralKindOf(product) && !stated?.mm ? (stated?.range ? `真实尺寸（店里写了几个：${stated.range.join('～')} 毫米）` : '真实尺寸') : '',
  ].filter(Boolean)
  return { stated, images, missing }
}

async function products(command: any) {
  const wanted = codesOf(command)
  const query = text(command.q, 80).toLowerCase()
  const all = await deps().library()
  const hits = all.filter((product) => (wanted.length ? wanted.includes(normalizeProductCode(product.code)) : !query || `${product.code || ''} ${product.name} ${product.remark || ''}`.toLowerCase().includes(query)))
  const rows = []
  for (const product of hits.slice(0, limitOf(command.limit, 20, MAX_ROWS))) {
    await breathe()
    const { stated, images, missing } = await lookAt(product)
    const code = normalizeProductCode(product.code)
    const links = code ? await deps().codeLinks(code) : []
    const bound = product.tiktokProductIds || []
    rows.push({
      code: code || undefined, name: product.name, kind: viralKindOf(product) || product.type,
      sizeMm: product.realSizeMm, sizeFromTitle: product.realSizeMm ? undefined : stated?.mm ?? stated?.range,
      material: text(product.productAnalysis?.materialDetails, 300) || undefined, remark: text(product.remark, 300) || undefined,
      cover: productCoverPath(product) || undefined, images, realPhotos: product.realPhotoPaths || [],
      storeProducts: [
        ...links.map((link) => ({ shop: link.shopName, productId: link.productId, title: link.title, price: link.price, stock: link.stock, otherStylesInside: link.shared || undefined })),
        ...bound.filter((id) => !links.some((link) => link.productId === id)).map((productId) => ({ productId, onlyBoundInLibrary: true })),
      ],
      missing: [...missing, ...(!links.length && !bound.length ? ['店铺商品（还没上架或没对应上）'] : [])],
    })
  }
  const notFound = wanted.filter((code) => !hits.some((product) => normalizeProductCode(product.code) === code))
  return { do: 'products', status: 'done' as const, message: `商品库里找到 ${hits.length} 个，给了 ${rows.length} 个${notFound.length ? `；没有这些款号：${notFound.join('、')}` : ''}`, detail: { products: rows, notFound } }
}

const STATUS: Record<string, string> = { live: '在卖', review: '审核中', off: '已下架', draft: '草稿', other: '别的情况', unknown: '还不知道' }
const EDIT_STATUS: Record<StoreEdit['status'], string> = { queued: '排队', running: '正在改', review: '等平台审核', done: '改好了', failed: '没改成', stopped: '停下了', restored: '已改回去' }
const KIND_NAME: Record<(typeof EDIT_KINDS)[number], string> = { info: '补资料', title: '改标题', detail: '改详情', price: '改价格', stock: '改库存', shelf: '上下架', copy: '复制', remove: '删除或恢复' }
const FILTERS = STORE_FILTERS.filter((item) => item !== 'all')

async function storeProducts(command: any) {
  const shop = command.shop ? await shopOf(command.shop) : undefined
  const wanted = codesOf(command)
  const productIds = unique(list(command.productIds), 40)
  const limit = limitOf(command.limit, 20, MAX_ROWS)
  let found: StoreProductRow[]
  let total: number
  if (wanted.length || productIds.length) {
    const rows = [...(productIds.length ? await deps().storeByIds(productIds) : [])]
    for (const code of wanted) rows.push(...await deps().storeStyle(code))
    found = [...new Map(rows.map((row) => [row.id, row])).values()].filter((row) => !shop || row.shopKey === shop.shopKey)
    total = found.length
  } else ({ rows: found, total } = await deps().storeList({ shopKey: shop?.shopKey, q: text(command.q, 80) || undefined, filter: command.filter as StoreFilter | undefined, limit, offset: Math.max(0, Math.trunc(Number(command.offset)) || 0) }))
  const rows = found.slice(0, limit)
  const last = new Map<string, StoreEdit>()
  for (const edit of (await deps().recentEdits()).sort((a, b) => a.updatedAt - b.updatedAt)) last.set(`${edit.shopKey}:${edit.productId}`, edit)
  // 详情要现连商家后台读，只读点名的几个
  const details = new Map((command.details === true ? await deps().readDetails(rows.slice(0, MAX_DETAILS).map((row) => row.id)) : []).map((row) => [row.id, row]))
  const detail = rows.map((row) => {
    const edit = last.get(`${row.shopKey}:${row.productId}`)
    const words = details.get(row.id)
    return {
      shop: row.shopName, productId: row.productId, title: row.title, codes: row.codes, codeConflict: row.conflict || undefined,
      status: STATUS[row.status], revision: row.revision === 'review' ? '有修改在审核' : row.revision === 'draft' ? '有修改没提交' : undefined,
      missingInfo: row.missing?.length ? row.missing : undefined, currency: row.currency, stock: row.stock, views28: row.views, sold28: row.sold,
      skus: row.skus.map((sku) => ({ skuId: sku.skuId, name: sku.name, code: sku.code || undefined, price: sku.price, promo: sku.promo, stock: sku.stock })),
      skusNotAllRead: row.skuCount !== undefined && row.skus.length < row.skuCount ? true : undefined,
      lastEdit: edit ? { what: KIND_NAME[editKindOf(edit)], result: EDIT_STATUS[edit.status], why: edit.error, at: when(edit.updatedAt), batchId: edit.batchId } : undefined,
      detailText: words && !words.error ? words.text : undefined, detailProblem: words?.error ? problem(words.error) : undefined,
      readAt: when(row.updatedAt),
    }
  })
  const broken = detail.map((row) => row.detailProblem).filter(Boolean)
  return {
    do: 'store_products', status: broken.length ? 'partial' as const : 'done' as const,
    message: [`找到 ${total} 个，给了 ${rows.length} 个；价格和库存是上次同步的数`, command.details === true && rows.length > MAX_DETAILS ? `详情只读了前 ${MAX_DETAILS} 个，读多了平台要拖滑块` : '', broken.length ? `${broken.length} 个详情没读到：${broken[0]}` : ''].filter(Boolean).join('；'),
    detail: { total, products: detail, needsYou: broken.some(needsYou) || undefined },
  }
}

const NO_SALES = '还没有店铺数据，先同步一次店铺'

/** 和「商品」页的补货清单同一份、同样四组；restock 只放「要补」的 */
async function stock(command: any) {
  const data = await deps().supplyStock()
  if ('empty' in data) return { do: 'stock', status: 'failed' as const, message: NO_SALES }
  const wanted = codesOf(command)
  const mine = <T extends { code: string }>(items: T[]) => items.filter((item) => !wanted.length || wanted.includes(item.code))
  const rows = mine(data.rows)
  const selling = mine(data.days)
  const limit = limitOf(command.limit, 30, MAX_ROWS)
  const seen = new Set(selling.map((item) => item.code))
  const unknown = wanted.filter((code) => !seen.has(code))
  const group = (state: SupplyState) => rows.filter((row) => row.state === state)
  const brief = (state: SupplyState) => group(state).slice(0, limit).map((row) => ({ code: row.code, title: row.code ? undefined : row.title, sold7: row.units7, stock: row.stock, counted: row.counted, countedStock: row.countedStock, daysLeft: row.daysLeft, why: row.flags.map((flag) => SUPPLY_FLAG_ZH[flag]) }))
  return {
    do: 'stock', status: 'done' as const,
    message: [`要补 ${group('buy').length} 款（到货 ${data.leadDays} 天、多备 ${data.safetyDays} 天）`, ...(['check', 'unsure', 'loss'] as const).flatMap((state) => (group(state).length ? [`${SUPPLY_STATE_ZH[state]} ${group(state).length} 款`] : [])), unknown.length ? `${unknown.join('、')} 还算不出（一周卖不到 3 件，或没有这个款）` : '', data.staleShops.length ? `${data.staleShops.join('、')} 的数据没跟上，数可能旧了` : ''].filter(Boolean).join('；'),
    detail: {
      restock: group('buy').slice(0, limit).map((row) => ({ code: row.code, title: row.title, shops: row.shops, sold7: row.units7, stock: row.stock, counted: row.counted, countedStock: row.countedStock, daysLeft: row.daysLeft, buy: row.suggest, variants: row.variants, why: row.flags.length ? row.flags.map((flag) => SUPPLY_FLAG_ZH[flag]) : undefined })),
      countFirst: brief('check'), unsure: brief('unsure'), losing: brief('loss'),
      daysLeft: selling.slice(0, wanted.length ? MAX_CODES : limit).map(({ title, units7, ...item }) => ({ ...item, title: item.code ? undefined : title, sold7: units7 })),
      neverCounted: rows.filter((row) => row.flags.includes('never')).map((row) => row.code), cannotTell: data.skipped, unknown,
    },
  }
}

const REFUND = /refund_rate/
const LATE = /non_fbt_late_dispatch_s7d/

/** 只给汇总：订单号、买家一律不出现 */
async function orders(command: any) {
  const shops = command.shop ? [await shopOf(command.shop)] : await deps().shops()
  const rows = []
  for (const shop of shops) {
    const health = await deps().health(shop.shopKey)
    const units = await deps().units30(shop)
    const rate = (key: RegExp) => { const value = health?.indicators.find((item) => key.test(item.key))?.value; return value === undefined ? '还算不出' : `${(value * 100).toFixed(2)}%` }
    const all = units.sold + units.cancelled
    rows.push({
      shop: shop.name, readAt: when(health?.fetchedAt),
      toShip: health?.todo.toShip ?? '还算不出', almostLate: health?.todo.urgentToShip ?? '还算不出',
      returnsToHandle: health?.todo.returns ?? '还算不出', returnsAlmostLate: health?.todo.urgentReturns ?? '还算不出',
      sellerFaultReturnRate30: rate(REFUND), lateShipRate7: rate(LATE), cancelledShare30: all ? `${((units.cancelled / all) * 100).toFixed(1)}%` : '还算不出',
    })
  }
  const late = rows.filter((row) => Number(row.almostLate) > 0)
  return { do: 'orders', status: 'done' as const, message: `${late.length ? `快超时：${late.map((row) => `${row.shop} ${row.almostLate} 单`).join('、')}` : '没看到快超时的单'}。退货率是平台给的「卖家原因退款退货率」，全部退货的比例平台没给`, detail: { shops: rows } }
}

/** 一个款几个链接：按最高的保本线算，宁可严一点 */
function lineOf(style: GrowthStyle, margins: Map<string, ProductMargin>) {
  const found = [...style.products.keys()].flatMap((id) => { const margin = margins.get(id); return margin ? [{ id, ...margin }] : [] }).sort((a, b) => b.breakEvenRoi - a.breakEvenRoi)
  return found[0]
}

async function margins(command: any) {
  const data = await deps().growth()
  if (!data) return { do: 'margins', status: 'failed' as const, message: NO_SALES }
  const wanted = codesOf(command)
  const styles = growthStyles(data.source).filter((style) => (wanted.length ? wanted.includes(style.code) : style.units30 > 0)).sort((a, b) => b.amount30 - a.amount30)
  const rows = styles.slice(0, limitOf(command.limit, 30, MAX_ROWS))
  const rates = await deps().margins([...new Set(rows.flatMap((style) => [...style.products.keys()]))])
  const missing = growthMissingCost(styles, data.source)
  const noCost = new Set(missing.map((item) => item.key))
  const gaps = []
  for (const shop of await deps().shops()) {
    const days = await deps().settlementGaps(shop)
    const failed = shop.state.stageErrors?.finance
    if (days.length || failed) gaps.push({ shop: shop.name, days: days.slice(0, 30), daysTotal: days.length, lastProblem: failed ? problem(failed) : undefined })
  }
  return {
    do: 'margins', status: 'done' as const,
    message: `${missing.length} 个在卖的款没填进价${gaps.length ? `；${gaps.map((gap) => gap.shop).join('、')} 的结算单没读全` : '；结算单没看到缺的'}`,
    detail: {
      currency: data.source.currency,
      styles: rows.map((style) => {
        const line = noCost.has(style.key) ? undefined : lineOf(style, rates)
        return { code: style.code || undefined, title: style.title, sold30: style.units30, amount30: Math.round(style.amount30), breakEvenRoi: line ? Number(line.breakEvenRoi.toFixed(2)) : '还算不出', profitShare: line ? `${(line.marginRate * (line.adFactor || 1) * 100).toFixed(1)}%` : undefined, from: line ? (line.guess ? '按填的成本估的，多半偏低' : '按平台结算单算的') : noCost.has(style.key) ? '没填进价' : '成本没填全，或结算单不够' }
      }),
      missingCost: missing.slice(0, MAX_ROWS).map((item) => ({ code: item.code || undefined, title: item.title, sold30: item.units30, amount30: Math.round(item.amount30) })),
      settlementGaps: gaps, notFound: wanted.filter((code) => !styles.some((style) => style.code === code)),
    },
  }
}

/** 只有用户知道的：尺寸、进价、清楚的图、款号冲突。卖得多的在前 */
async function missing(command: any) {
  const [data, library, overview] = [await deps().growth(), await deps().library(), await deps().codeOverview()]
  const styles = data ? growthStyles(data.source) : []
  const sold = new Map(styles.filter((style) => style.code).map((style) => [style.code, style.units30]))
  const soldOf = (product: Product) => sold.get(normalizeProductCode(product.code)) || 0
  const sorted = [...library].sort((a, b) => soldOf(b) - soldOf(a) || compareCodes(a.code || a.name, b.code || b.name))
  const limit = limitOf(command.limit, 30, MAX_ROWS)
  const size: unknown[] = []
  const photos: unknown[] = []
  let looked = 0
  for (const product of sorted.slice(0, MAX_LOOK)) {
    await breathe()
    looked += 1
    const need = (await lookAt(product)).missing
    const row = { code: product.code, name: product.name, sold30: soldOf(product) }
    const sizeWhy = need.find((item) => item.startsWith('真实尺寸'))
    const photoWhy = need.find((item) => /图/.test(item))
    if (sizeWhy) size.push({ ...row, why: sizeWhy })
    if (photoWhy) photos.push({ ...row, why: photoWhy })
  }
  const cost = data ? growthMissingCost(styles, data.source) : []
  return {
    do: 'missing', status: 'done' as const,
    message: `缺尺寸 ${size.length}、缺清楚的图 ${photos.length}（看了 ${looked}/${library.length} 个，卖得多的先看）；缺进价 ${data ? cost.length : '还算不出'}；款号对不上 ${overview.conflicts.length}、一个款号有几个商品 ${overview.duplicates.length}`,
    detail: {
      size: size.slice(0, limit), photos: photos.slice(0, limit),
      cost: cost.slice(0, limit).map((item) => ({ code: item.code || undefined, title: item.title, sold30: item.units30 })),
      codeConflicts: overview.conflicts.slice(0, limit).map((item) => ({ shop: item.shopName, productId: item.productId, title: item.title, titleCode: item.titleCode, skuCode: item.sellerSku })),
      sameCodeTwice: overview.duplicates.slice(0, limit).map((item) => ({ code: item.code, names: item.products.map((product) => product.name) })),
      storeProductsWithoutCode: { total: overview.unmatched.length, rows: overview.unmatched.slice(0, limit).map((item) => ({ shop: item.shopName, productId: item.productId, title: item.title })) },
    },
  }
}

export const storeReadSkills: ClaudeSkill[] = [
  { do: 'products', group: 'read', max: 10, check: checkCodes, run: products, about: '按款号（或关键词 q）查商品库：尺寸、材质、品类、图片路径、对应的店铺商品、缺什么。一次最多 50 个', example: { do: 'products', codes: ['A-291', 'A-235'] } },
  {
    do: 'store_products', group: 'read', max: 10, run: storeProducts,
    check: (command) => {
      checkCodes(command)
      if (command.filter !== undefined && !(FILTERS as string[]).includes(command.filter)) throw new Error(`filter 只能写 ${FILTERS.join('、')}`)
      if (list(command.productIds).length > MAX_ROWS) throw new Error(`一次最多看 ${MAX_ROWS} 个商品`)
      if (command.details !== undefined && typeof command.details !== 'boolean') throw new Error('details 只能写 true 或 false')
    },
    about: `店铺商品：规格编号 skuId、价格、库存、状态、审核和上次修改的结果、属于哪个款号。可用 shop、codes、productIds、q、filter（${FILTERS.join('/')}）、limit、offset。details:true 现读详情文字，只读前 ${MAX_DETAILS} 个，读多了平台要拖滑块`,
    example: { do: 'store_products', shop: 'LUMÉE JEWELRY', codes: ['A-291'] },
  },
  { do: 'stock', group: 'read', max: 5, check: checkCodes, run: stock, about: '各款还能卖几天、今天要补多少（和 restock 同一份清单，要货款、赚没赚看 restock）。可用 codes 只看几个款', example: { do: 'stock', codes: ['A-291'] } },
  { do: 'orders', group: 'read', max: 5, run: orders, about: '各店待发货数、快超时数、待处理退货、退货率、取消占比。只有汇总，没有买家信息', example: { do: 'orders' } },
  { do: 'margins', group: 'read', max: 5, check: checkCodes, run: margins, about: '各款真实保本 ROI、没填进价的款、结算单缺哪几天', example: { do: 'margins', codes: ['A-291'] } },
  { do: 'missing', group: 'read', max: 2, run: missing, about: '只有用户能填的清单：尺寸、进价、清楚的图、款号冲突，卖得多的在前', example: { do: 'missing', limit: 30 } },
]
