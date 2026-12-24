/** 结算单、投放店关联和平台费率。真实盈利的算法在 realProfit.ts */
export type SiSettlement = {
  /** statement_detail_id */
  id: string
  shopKey: string
  orderId: string
  placedAt: number
  placedDate: string
  settledAt?: number
  status: 'pending' | 'settled'
  /** 1 = order, 2 = adjustment */
  tradeType: number
  revenue: number
  /** Negative: platform commission, transaction and affiliate fees. */
  fees: number
  settlement: number
  shipping: number
}

export type ShopAdLink = {
  shopKey: string
  storeId: string
  /** 1 unit of the ad account currency in shop currency (1 when both are the same). */
  rate: number
  adCurrency?: string
  updatedAt: number
}

export type GmvStoreOption = { storeId: string; storeName: string; advertiserId: string; advertiserName: string; currency?: string; suggested?: boolean }

export type ShopAdSetting = { adLink?: ShopAdLink; /** 没手动选过，按店铺编号自动对上的 */ automatic: boolean; adStores: GmvStoreOption[] }

/** Fee rate = fees / revenue over orders with revenue; null when there are too few to trust. */
export function learnFeeRate(records: SiSettlement[], minRecords = 20) {
  const orders = records.filter((record) => record.tradeType === 1 && record.revenue > 0)
  if (orders.length < minRecords) return { rate: undefined, sample: orders.length }
  const revenue = orders.reduce((total, record) => total + record.revenue, 0)
  const fees = orders.reduce((total, record) => total + Math.abs(Math.min(0, record.fees)), 0)
  return { rate: revenue > 0 ? fees / revenue : undefined, sample: orders.length }
}
