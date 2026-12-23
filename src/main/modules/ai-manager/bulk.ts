/** 「全部同意」和「同一条片不开两次」用到的判断（纯函数） */
import { aiManagerDayKey, type AiManagerAction, type AiManagerProposal } from '../../../shared/aiManager'
import { referenceIdOf, type ProductionWait } from '../../../shared/dailyProduction'
import { OWNER_REPLY_GUARD, type ManagerScope, type ManagerSolo } from '../../../shared/managerBulk'
import type { CandidatePayload } from './candidates'
import type { ProductionWork } from './dailyProduction'

type Stored = AiManagerProposal & { payload: CandidatePayload }

/** 哪一款照哪条片做；不是出片的没有 */
export function workOf(payload?: CandidatePayload): { productId: string; reference: string } | undefined {
  const [productId, reference] = payload?.type === 'autopilot' ? [payload.proposal.productId, referenceIdOf(payload.proposal.creativeId)]
    : payload?.type === 'clone' ? [payload.productId, referenceIdOf(payload.reference.id)] : []
  return productId && reference ? { productId, reference } : undefined
}
export function workKeyOf(payload?: CandidatePayload) {
  const work = workOf(payload)
  return work && `${work.productId}|${work.reference}`
}

/** 待批里同款 + 同参考只留最新一条，返回多出来的编号 */
export function repeatedIds(proposals: Stored[]): Set<string> {
  const keep = new Map<string, Stored>()
  const extra = new Set<string>()
  for (const item of proposals) {
    const key = item.status === 'pending' ? workKeyOf(item.payload) : undefined
    if (!key) continue
    const had = keep.get(key)
    if (!had) { keep.set(key, item); continue }
    const newer = item.createdAt > had.createdAt
    extra.add(newer ? had.id : item.id)
    if (newer) keep.set(key, item)
  }
  return extra
}

/** 今天照这条做过、或者正在做：店长做过的事、别的正在批的、爆款拍法的任务都算；没做成的不算 */
export function madeToday(input: { id: string; payload: CandidatePayload; actions: AiManagerAction[]; proposals: Stored[]; works: ProductionWork[]; now: number }): boolean {
  const key = workKeyOf(input.payload)
  if (!key) return false
  const today = (at: number) => aiManagerDayKey(at) === aiManagerDayKey(input.now)
  return input.actions.some((item) => item.work === key && (item.status === 'running' || (item.status === 'done' && today(item.at))))
    || input.proposals.some((item) => item.id !== input.id && item.status === 'running' && workKeyOf(item.payload) === key)
    || input.works.some((item) => `${item.productId}|${item.creativeId}` === key && (item.status === 'running' || (item.status === 'done' && today(item.at))))
}

/** 不跟着「全部同意」走的原因 */
export function soloOf(item: Pick<Stored, 'payload' | 'guard' | 'tool' | 'area'>, waiting: Map<string, ProductionWait>): ManagerSolo | undefined {
  if (item.payload?.type === 'creator') return item.payload.op === 'reply' && item.guard === OWNER_REPLY_GUARD ? 'owner' : undefined
  return waiting.get(workProduct(item) || '')
}
/** 要出片的是哪一款 */
export const workProduct = (item: Pick<Stored, 'payload' | 'tool' | 'area'>) => (item.payload?.type === 'clone' ? item.payload.productId : item.payload?.type === 'autopilot' && item.tool === 'variants' ? item.payload.proposal.productId : undefined)

/** 批了会动到多少，给确认清单用 */
export function scopesOf(item: Pick<Stored, 'payload' | 'tool'>, commission: number): ManagerScope[] {
  const { payload } = item
  if (item.tool === 'reminder' || !payload) return [{ kind: 'reminder', count: 1 }]
  if (payload.type === 'autopilot') return [{ kind: item.tool === 'publish_drafts' ? 'drafts' : 'video', count: 1 }]
  if (payload.type === 'clone') return [{ kind: 'video', count: 1 }]
  if (payload.type === 'gmv') return [{ kind: 'ad', count: 1 }]
  if (payload.type === 'launch') return [{ kind: 'launch', count: 1 }]
  if (payload.type === 'publish') return [{ kind: 'publish', count: payload.taskIds.length }]
  if (payload.type !== 'creator') return [{ kind: 'other', count: 1 }]
  switch (payload.op) {
    case 'invite': return [{ kind: 'invite', count: payload.creators?.length ?? payload.count, commission: payload.products?.length ? [...new Set(payload.products.map((product) => product.commission))] : [commission] }]
    case 'fill': return [{ kind: 'fill', count: payload.count }]
    case 'samples': {
      const yes = payload.items.filter((entry) => entry.action === 'approve').length
      return [...(yes ? [{ kind: 'sample' as const, count: yes }] : []), ...(payload.items.length > yes ? [{ kind: 'sample_no' as const, count: payload.items.length - yes }] : [])]
    }
    case 'clean': return [{ kind: 'clean', count: 1 }]
    case 'nudge': return [{ kind: 'message', count: new Set(payload.applyIds.map((id) => payload.creators?.[id] || id)).size }]
    case 'spark': return [{ kind: 'message', count: new Set(payload.videos.map((video) => video.creatorId)).size }]
    case 'comeback': return [{ kind: 'message', count: payload.creators.length }]
    case 'reply': return [{ kind: 'message', count: payload.replies.length }]
    default: return [{ kind: 'other', count: 1 }]
  }
}
