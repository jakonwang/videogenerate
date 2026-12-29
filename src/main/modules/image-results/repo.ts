import { sellerInventoryDatabase as db } from '../seller-inventory/repo'

export type CardDay = { productId: string; date: string; viewers: number; clickUsers: number; name: string }

/** 只读商品卡数据，都带日期 */
export const imageResultsRepo = {
  /** 一家店几天的数；一次别读太多天，读几天让一下主线程 */
  cards(shopKey: string, from: string, to: string): CardDay[] {
    const rows = db().prepare("SELECT product_id, date, viewers, json_extract(payload, '$.clickUsers') AS clicks, json_extract(payload, '$.name') AS name FROM si_product_cards WHERE shop_key = ? AND date >= ? AND date <= ? AND viewers > 0 ORDER BY date").all(shopKey, from, to) as Array<{ product_id: string; date: string; viewers: number; clicks: number | null; name: string | null }>
    return rows.map((row) => ({ productId: String(row.product_id), date: row.date, viewers: Number(row.viewers) || 0, clickUsers: Number(row.clicks) || 0, name: String(row.name || '') }))
  },
  /** 哪几天读到过数据 */
  dates(shopKey: string, from: string, to: string): string[] {
    return (db().prepare('SELECT date FROM si_product_card_fetch WHERE shop_key = ? AND date >= ? AND date <= ? ORDER BY date').all(shopKey, from, to) as Array<{ date: string }>).map((row) => row.date)
  },
}
