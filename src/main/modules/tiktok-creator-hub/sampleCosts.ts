import type { CreatorHubProductCost, CreatorHubSample } from '../../../shared/creatorHub'
import { costKey } from '../../../shared/creatorHubFulfillment'
import { readUnitCosts, type UnitCostBook } from '../money/unitCosts'
import { creatorHubRepo } from './repo'

/**
 * 样品算成本用的成本表：货值统一问 money/unitCosts（投放、达人中心、款号进价谁最后改听谁的），
 * 运费只有达人中心填过才有。补出来的行没有运费（shippingUnknown）；别处也没填的不补，照样算「没填成本」。
 * 只给「算账」用；「样品成本」页编辑的还是 listCosts。
 */
export function buildSampleCosts(costs: CreatorHubProductCost[], samples: Array<Pick<CreatorHubSample, 'shopId' | 'productId' | 'skuId' | 'productTitle'>>, book: Pick<UnitCostBook, 'costOf'>): CreatorHubProductCost[] {
  const own = new Map(costs.map((item) => [item.id, item]))
  const out = new Map(own)
  const seen = new Set<string>()
  for (const sample of samples) {
    const id = costKey(sample.shopId, sample.productId, sample.skuId)
    if (!sample.productId || seen.has(id)) continue
    seen.add(id)
    const unit = book.costOf({ shopKey: sample.shopId, productId: sample.productId, skuId: sample.skuId })
    if (!unit) continue
    const base = own.get(id) || own.get(costKey(sample.shopId, sample.productId))
    out.set(id, {
      id,
      shopId: sample.shopId,
      productId: sample.productId,
      skuId: sample.skuId || undefined,
      productTitle: base?.productTitle || sample.productTitle,
      unitCost: unit.cost,
      shippingCost: base?.shippingCost || 0,
      shippingUnknown: !base || base.shippingUnknown,
      updatedAt: base?.updatedAt || 0,
      source: unit.source,
    })
  }
  return [...out.values()]
}

export function sampleCostList(shopId?: string, samples = creatorHubRepo.listSamples(shopId)): CreatorHubProductCost[] {
  const costs = creatorHubRepo.listCosts(shopId)
  try {
    return buildSampleCosts(costs, samples, readUnitCosts())
  } catch (error) {
    // 别处的成本读不出来时，至少达人中心填的还能用
    console.warn('[creator-hub] unit costs unavailable', { message: (error as Error)?.message })
    return costs
  }
}
