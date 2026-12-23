/** 「全部同意」：哪些会一起批、哪些要单独点、批之前给你看的清单。电脑、网页、手机共用 */
import type { AiManagerProposal } from './aiManager'

/** 要你来定的达人回复（砍价、投诉、退款）带的护栏 */
export const OWNER_REPLY_GUARD = '这类消息不会自动回'

/** 不跟着「全部同意」走的原因：要你来定的回复 / 缺真实尺寸 / 图太小 / 还没通过样片 */
export type ManagerSolo = 'owner' | 'need_size' | 'photo_small' | 'no_sample'
export type ManagerBulkKind = 'invite' | 'fill' | 'message' | 'sample' | 'sample_no' | 'clean' | 'video' | 'ad' | 'launch' | 'publish' | 'drafts' | 'reminder' | 'other'
/** 批了会动到多少：几位达人、几条片……佣金是百分比 */
export type ManagerScope = { kind: ManagerBulkKind; count: number; commission?: number[] }

type Item = Pick<AiManagerProposal, 'status' | 'claude' | 'solo' | 'queued'>
/** 「全部同意」真正会批的 */
export const inApproveAll = (item: Item) => item.status === 'pending' && !item.queued && !item.solo && item.claude?.verdict !== 'hold'

export type ManagerSoloNote = { key: ManagerSolo | 'claude'; count: number }
/** 要单独点的有几条，按原因分 */
export function soloNotes(items: Item[]): ManagerSoloNote[] {
  const counts = new Map<ManagerSoloNote['key'], number>()
  for (const item of items) {
    if (item.status !== 'pending' || item.queued || inApproveAll(item)) continue
    const key = item.solo || 'claude'
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  return (['owner', 'claude', 'need_size', 'photo_small', 'no_sample'] as const).flatMap((key) => (counts.has(key) ? [{ key, count: counts.get(key)! }] : []))
}

export type ManagerBulkLine = { kind: ManagerBulkKind; count: number; commission: number[]; items: Array<{ id: string; title: string; change?: AiManagerProposal['change'] }> }
const ORDER: ManagerBulkKind[] = ['invite', 'fill', 'message', 'sample', 'sample_no', 'clean', 'video', 'ad', 'launch', 'publish', 'drafts', 'other', 'reminder']
/** 做了就收不回来的 */
export const CANNOT_UNDO: ManagerBulkKind[] = ['invite', 'fill', 'message', 'sample', 'sample_no']

/** 点「全部同意」前给你看的清单：按类合在一起 */
export function bulkPlan(items: Array<Pick<AiManagerProposal, 'id' | 'title' | 'change' | 'tool' | 'scopes'>>): ManagerBulkLine[] {
  const lines = new Map<ManagerBulkKind, ManagerBulkLine>()
  for (const item of items) {
    // 老版本电脑上报的没有数，只列标题
    for (const scope of item.scopes || [{ kind: item.tool === 'reminder' ? 'reminder' as const : 'other' as const, count: 1 } as ManagerScope]) {
      const line = lines.get(scope.kind) || { kind: scope.kind, count: 0, commission: [], items: [] }
      line.count += scope.count
      line.commission = [...new Set([...line.commission, ...(scope.commission || [])])].sort((a, b) => a - b)
      line.items.push({ id: item.id, title: item.title, change: item.change })
      lines.set(scope.kind, line)
    }
  }
  return ORDER.flatMap((kind) => (lines.has(kind) ? [lines.get(kind)!] : []))
}
