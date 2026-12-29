// 「寄 1 份约多少、卖几单回本」：纯函数，单测在 test/product-facts.smoke.ts。只用真实数字，缺一样就不给数。
import type { GoodsKind } from './creatorFit'
import type { MoneyLine } from './creatorMoney'

/** 近多少天的单拿来算「每单到手」 */
export const PER_ORDER_DAYS = 90
/** 真实单太少，平均数没意义 */
export const PER_ORDER_MIN = 3

export type ProductFact = {
  title?: string
  stock?: number
  /** 近 28 天全店卖了几单；没有数据是 null */
  sold28?: number | null
  /** 近 30 天给这款出过单的达人数 */
  creators30?: number
  /** 寄 1 份约多少（进价 + 头程 + 运费）；没填进价就没有 */
  sampleCost?: number
  /** 运费没填，sampleCost 里没算运费 */
  shippingUnknown?: boolean
  /** 达人每带来 1 单，扣掉进价、平台扣费、佣金后店里到手多少（没扣广告费）；真实单不够就没有，可能是负的 */
  perOrder?: number
  /** 卖几单回本；没填进价、真实单不够、每单不赚钱都没有 */
  breakEvenOrders?: number
  currency?: string
}
export type ProductFacts = Record<string, ProductFact>
/** best：没指定商品时，按这几类货里卖得最好的那款算；空数组 = 全店卖得最好的 */
export type ProductFactsInput = { shopId: string; productIds: string[]; best?: GoodsKind[] }

/** 达人每带来 1 单店里到手多少：退货单倒贴的扣费也摊进来。进价没填的单不算 */
export function perOrderNet(lines: MoneyLine[], since: number): number | undefined {
  let net = 0
  let orders = 0
  for (const line of lines) {
    if (line.at < since || line.cost == null || line.feeFrom === 'none') continue
    net += line.gmv - line.cost - line.fee - line.commission - line.adsCommission
    if (line.gmv > 0) orders += 1
  }
  return orders >= PER_ORDER_MIN ? net / orders : undefined
}

export function breakEvenOrders(sampleCost: number | undefined, perOrder: number | undefined): number | undefined {
  if (!(sampleCost && sampleCost > 0) || !(perOrder && perOrder > 0)) return undefined
  return Math.ceil(sampleCost / perOrder - 1e-9)
}

/** 界面怎么说：orders 卖几单回本 / noCost 没填进价 / few 真实单不够，还算不出 / losing 每单不赚钱，卖多少都回不了本 */
export type BreakEvenState = 'orders' | 'noCost' | 'few' | 'losing'
export function breakEvenState(fact: Pick<ProductFact, 'sampleCost' | 'perOrder' | 'breakEvenOrders'>): BreakEvenState {
  if (!fact.sampleCost) return 'noCost'
  if (fact.breakEvenOrders) return 'orders'
  return fact.perOrder != null && fact.perOrder <= 0 ? 'losing' : 'few'
}
