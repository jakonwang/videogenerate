import type { CopyEdit, EditKind, EffectTotals, EditStatus, StoreEdit } from '../../../shared/storeEdits'
import { sellerInventoryDatabase as db, transaction } from '../seller-inventory/repo'

const list = (rows: unknown[]) => (rows as Array<{ payload: string }>).map((row) => JSON.parse(row.payload) as StoreEdit)
const marks = (values: readonly unknown[]) => values.map(() => '?').join(',') || "''"

/** 每个要改的商品一行：改之前是什么、要改成什么、到哪一步了 */
export const storeEditsRepo = {
  save(rows: StoreEdit[]) {
    const insert = db().prepare('INSERT INTO si_edits (id, batch_id, status, created_at, updated_at, payload) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, payload = excluded.payload')
    transaction(() => { for (const row of rows) insert.run(row.id, row.batchId, row.status, row.createdAt, row.updatedAt, JSON.stringify(row)) })
  },
  get: (id: string) => list(db().prepare('SELECT payload FROM si_edits WHERE id = ?').all(id))[0] as StoreEdit | undefined,
  batch: (batchId: string) => list(db().prepare('SELECT payload FROM si_edits WHERE batch_id = ? ORDER BY rowid').all(batchId)),
  byStatus: (statuses: EditStatus[]) => list(db().prepare(`SELECT payload FROM si_edits WHERE status IN (${marks(statuses)}) ORDER BY created_at, rowid`).all(...statuses)),
  /** 最近的几批，新的在前 */
  recent(limit: number) {
    const ids = (db().prepare('SELECT batch_id, MAX(created_at) AS at FROM si_edits GROUP BY batch_id ORDER BY at DESC LIMIT ?').all(limit) as Array<{ batch_id: string }>).map((row) => row.batch_id)
    return ids.map((id) => this.batch(id))
  },
  batchTimes: () => new Map((db().prepare("SELECT batch_id, MAX(updated_at) AS at, SUM(status IN ('queued', 'running')) AS busy FROM si_edits GROUP BY batch_id").all() as Array<{ batch_id: string; at: number; busy: number }>).map((row) => [row.batch_id, { at: Number(row.at), busy: Number(row.busy) > 0 }])),
  /** 这种修改以前做成过没有 */
  everDone: (kind: EditKind) => Boolean(db().prepare("SELECT 1 FROM si_edits WHERE status IN ('done', 'review') AND COALESCE(json_extract(payload, '$.kind'), 'info') = ? LIMIT 1").get(kind)),
  /** 复制到这个店的，还没做完或做成了的 */
  copiesTo: (shopKey: string) => list(db().prepare("SELECT payload FROM si_edits WHERE status IN ('queued', 'running', 'review', 'done') AND json_extract(payload, '$.kind') = 'copy' AND json_extract(payload, '$.shopKey') = ?").all(shopKey)) as CopyEdit[],

  /** 一段日期里的商品卡数据；productId 不给 = 全店 */
  totals(shopKey: string, from: string, to: string, productId?: string): EffectTotals {
    const days = Number((db().prepare('SELECT COUNT(*) AS n FROM si_product_card_fetch WHERE shop_key = ? AND date >= ? AND date <= ?').get(shopKey, from, to) as { n: number }).n)
    const sums = "SUM(viewers) AS viewers, SUM(json_extract(payload, '$.clickUsers')) AS clicks, SUM(json_extract(payload, '$.buyers')) AS buyers, SUM(json_extract(payload, '$.skuOrders')) AS orders FROM si_product_cards"
    const row = (productId
      ? db().prepare(`SELECT ${sums} WHERE id >= ? AND id <= ?`).get(`${shopKey}:${productId}:${from}`, `${shopKey}:${productId}:${to}`)
      : db().prepare(`SELECT ${sums} WHERE shop_key = ? AND date >= ? AND date <= ?`).get(shopKey, from, to)) as Record<'viewers' | 'clicks' | 'buyers' | 'orders', number | null>
    return { days, viewers: Number(row.viewers) || 0, clickUsers: Number(row.clicks) || 0, buyers: Number(row.buyers) || 0, orders: Number(row.orders) || 0 }
  },
}
