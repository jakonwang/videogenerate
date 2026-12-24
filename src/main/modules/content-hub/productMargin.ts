import { adFactorStamp } from '../money/adFees'
import { gmvDataStamp, gmvMaxRepo } from '../tiktok-gmv-max/sqlite'
import { calculateGmvMaxConfiguredProductProfitGuard } from '../tiktok-gmv-max/profit'
import { readSavedAdFactors, readSavedMargins, savedMarginsExpired } from '../tiktok-gmv-max/settlementBreakEven'
import type { GmvMaxProductCost, GmvMaxStoreCost } from '../tiktok-gmv-max/types'

/**
 * 利润视角：用 GMV MAX 里填的商品成本 / 店铺默认成本，算每个 TikTok 商品卖一单能剩下几成（贡献毛利率）。
 * 素材利润 = 成交额 × 毛利率 − 广告花费。没填成本的商品不算利润（返回里没有它），界面显示「未填成本」。
 * 毛利率已经扣掉采购、头程尾程、仓储、平台和达人佣金、退货损失。
 * 有平台结算算得出的真实数就用它（和投放提醒同一个来源），算不出才用填的成本估（guess）。
 */

export type ProductMargin = {
  /** 已经除过 adFactor：直接和后台花费比就对。要真实金额用 profitOf，要原本的毛利率乘回 adFactor */
  marginRate: number
  /** 后台每花 1 块、店铺余额实际扣几块（税费等） */
  adFactor?: number
  breakEvenRoi: number
  /** 结算单还不够，按填的成本估的 */
  guess?: boolean
  /** 按填的成本估的毛利率；自动动作拿两个里低的那个把关，换了来源也不会放宽 */
  estimateRate?: number
}

/** 卖一单亏一单的，保本 ROI 当 99：再高也不回本 */
const MIN_MARGIN = 1 / 99

export function withSettledMargins(productIds: string[], estimates: Map<string, ProductMargin>, settled: Map<string, number>, adFactors?: Map<string, number>): Map<string, ProductMargin> {
  const out = new Map<string, ProductMargin>()
  for (const id of new Set(productIds.map((item) => String(item || '').trim()).filter(Boolean))) {
    const estimate = estimates.get(id)
    const real = settled.get(id)
    if (real !== undefined) {
      const marginRate = Math.max(real, MIN_MARGIN)
      out.set(id, { marginRate, breakEvenRoi: 1 / marginRate, ...(adFactors?.get(id) ? { adFactor: adFactors.get(id) } : {}), ...(estimate ? { estimateRate: estimate.marginRate } : {}) })
    } else if (estimate) out.set(id, { ...estimate, estimateRate: estimate.marginRate, guess: true })
  }
  return out
}

/** 合在一起算的保本线里有没有估的 */
export function hasGuess(rows: Array<{ productId: string; revenue: number }>, margins: Map<string, ProductMargin>) {
  const sold = rows.filter((row) => row.revenue > 0)
  return (sold.length ? sold : rows).some((row) => margins.get(row.productId)?.guess)
}

function safely<T>(read: () => T, fallback: T): T {
  try {
    return read()
  } catch {
    return fallback
  }
}

export function computeProductMargins(input: { productIds: string[]; productCosts: GmvMaxProductCost[]; storeCosts: GmvMaxStoreCost[] }): Map<string, ProductMargin> {
  const out = new Map<string, ProductMargin>()
  const latestStoreCost = new Map<string, GmvMaxStoreCost>()
  for (const item of input.storeCosts) {
    const current = latestStoreCost.get(item.storeId)
    if (!current || Number(item.updatedAt || 0) > Number(current.updatedAt || 0)) latestStoreCost.set(item.storeId, item)
  }
  for (const productId of new Set(input.productIds.map((id) => String(id || '').trim()).filter(Boolean))) {
    // 店铺通用的成本优先于某个计划专用的；店铺通用那条没填全时，用计划里填好的那条
    // （很多商品只在「推广系列」那条里填了成本，店铺默认那条是空的，不能就此算成没填成本）
    const candidates = input.productCosts
      .filter((item) => item.productId === productId)
      .sort((a, b) => Number(Boolean(a.campaignId)) - Number(Boolean(b.campaignId)) || Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
    for (const product of candidates) {
      // 同一个店铺可能有好几条店铺默认成本（每个授权连接一条），和 GMV MAX 成本页一样只认最新那条
      const storeCost = latestStoreCost.get(product.storeId)
      const guard = calculateGmvMaxConfiguredProductProfitGuard({ product, storeCost, minRoi: '0', safetyMarginPercent: 0 })
      const adFactor = guard.adFactor || 1
      const marginRate = Number(guard.contributionMarginRate) / adFactor
      const breakEvenRoi = Number(guard.breakEvenRoi)
      if (guard.complete && marginRate > 0 && breakEvenRoi > 0) {
        out.set(productId, { marginRate, breakEvenRoi, ...(adFactor > 1 ? { adFactor } : {}) })
        break
      }
    }
  }
  return out
}

type MarginSources = { productCosts: GmvMaxProductCost[]; storeCosts: GmvMaxStoreCost[] }
let sourcesCache: { stamp: string; value: MarginSources } | null = null

export function readMarginSources(): MarginSources {
  // 投放库没变就用上次读的（首页、店长、同步都会来读）
  const own = safely(() => gmvDataStamp(), '')
  const stamp = own && `${own}|${adFactorStamp()}`
  if (stamp && sourcesCache?.stamp === stamp) return sourcesCache.value
  const value = {
    productCosts: safely(() => gmvMaxRepo.listProductCosts(), [] as GmvMaxProductCost[]),
    storeCosts: safely(() => gmvMaxRepo.listStoreCosts(), [] as GmvMaxStoreCost[]),
  }
  sourcesCache = stamp ? { stamp, value } : null
  return value
}

/**
 * 真实保本线超过 3 天没重算：一个都不给（界面显示「还算不出」），不拿偏低的估算顶上。
 * `guard`：刹车、「亏钱的款不再出片」这类把关照旧用估算，不能因为数据旧了就放开。
 */
export function readProductMargins(productIds: string[], options: { guard?: boolean } = {}): Map<string, ProductMargin> {
  if (!productIds.length || (!options.guard && savedMarginsExpired())) return new Map()
  return withSettledMargins(productIds, computeProductMargins({ productIds, ...readMarginSources() }), readSavedMargins(), readSavedAdFactors())
}

export function profitOf(input: { revenue: number; spend: number; marginRate: number; adFactor?: number }) {
  return Math.round((input.revenue * input.marginRate - input.spend) * (input.adFactor || 1) * 100) / 100
}

/** 一组商品合在一起的实际扣款倍数，按成交额加权 */
export function blendedAdFactor(rows: Array<{ productId: string; revenue: number }>, margins: Map<string, { adFactor?: number }>): number {
  const total = rows.reduce((sum, row) => sum + row.revenue, 0)
  if (!(total > 0)) return margins.get(rows[0]?.productId || '')?.adFactor || 1
  return rows.reduce((sum, row) => sum + row.revenue * (margins.get(row.productId)?.adFactor || 1), 0) / total
}

/** 一组素材共用一个毛利率时（同一商品），按成交额加权；有商品没填成本就返回 null。 */
export function blendedMargin(rows: Array<{ productId: string; revenue: number }>, margins: Map<string, ProductMargin>): number | null {
  let revenue = 0
  let weighted = 0
  for (const row of rows) {
    const margin = margins.get(row.productId)
    if (!margin) return null
    revenue += row.revenue
    weighted += row.revenue * margin.marginRate
  }
  if (revenue > 0) return weighted / revenue
  const first = rows[0] && margins.get(rows[0].productId)
  return first ? first.marginRate : null
}
