import type { PlatformRow } from './platforms'

export type ChanmamaPageRow = { url: string; title: string; shop: string; image: string; price: string[]; salesText: string; trend: number[] }

/** 销量区间的下限：'5w~10w' → 50000、'10w+' → 100000、'0~250' → 0 */
export function salesFloor(text: string): number | undefined {
  const match = /^\s*([\d.]+)\s*(w|万)?/i.exec(text)
  if (!match) return undefined
  return Math.round(Number(match[1]) * (match[2] ? 10_000 : 1))
}

export function chanmamaRow(row: ChanmamaPageRow): PlatformRow | null {
  const id = /[?&]id=(\d{6,})/.exec(row.url)?.[1]
  if (!id || !row.title) return null
  const floor = salesFloor(row.salesText)
  const sum = row.trend.reduce((total, volume) => total + volume, 0)
  // 列表里的价格现在是打码的（**）；以后放开了就能直接用
  const price = row.price.map((text) => /^¥?\s*(\d+(?:\.\d+)?)/.exec(text.trim())?.[1]).find((value) => Number(value) > 0)
  return {
    // 和「抖音店铺」「飞瓜搜索」同一个写法：读到同一款会合成一款
    rowKey: `douyin:${id}`,
    title: row.title,
    priceText: price || '',
    factory: row.shop,
    url: `https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?id=${id}&origin_type=604`,
    imageUrl: /^https?:\/\//i.test(row.image) ? row.image : undefined,
    sales: row.trend.length ? Math.max(sum, floor || 0) : floor,
  }
}
