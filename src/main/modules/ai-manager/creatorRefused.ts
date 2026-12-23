/**
 * 你点过「不要」的达人，7 天内不再提（不管店长是自己做还是等你批准）。
 *
 * - 催视频、请再拍、请拍新款、试新品类、主推款请新人：按「类别 + 店 + 人」记，同一类里的其他人照常提
 * - 主推款请新人：同一款整件拒绝过，这款 7 天内不提；别的款照常
 * - 照样子找新人、清理和补满邀约组：里面没有具体的人，按「类别 + 店」整件记
 */
import type { CreatorCandidate, CreatorPayload } from './creators'

export const REFUSED_MS = 7 * 86_400_000
const BY_PERSON = new Set(['nudge', 'comeback', 'newstyle', 'trynew', 'scout'])
const BY_TOPIC = new Set(['scout', 'invite', 'clean', 'fill'])

const plainKey = (key: string) => key.replace(/^creators:([^:]+):auto:/, 'creators:$1:')
const topicOf = (key: string) => plainKey(key).replace(/:\d{4}-\d{2}-\d{2}$/, '')
const kindOf = (key: string) => (key.startsWith('creators:') ? key.split(':')[1] || '' : '')

/** 这件事里的人：催视频两个编号都记（申请编号、达人编号），他换一份样品也认得 */
function idsOf(payload: CreatorPayload, only?: Set<string>): string[] {
  const want = (id: string) => !only || only.has(id)
  if (payload.op === 'nudge') return payload.applyIds.filter(want).flatMap((id) => [id, payload.creators?.[id] || '']).filter(Boolean)
  if (payload.op === 'comeback' || payload.op === 'invite') return (payload.creators || []).map((item) => item.creatorId).filter(want)
  return []
}

type Proposal = { key: string; status: string; decidedAt?: number; createdAt?: number; payload: unknown; excluded?: string[] }
/** 点「不要」时一起记下的人 */
export function peopleToRemember(proposal: Pick<Proposal, 'key' | 'payload'>): string[] | undefined {
  const payload = proposal.payload as CreatorPayload | undefined
  if (payload?.type !== 'creator' || !BY_PERSON.has(kindOf(proposal.key))) return undefined
  const ids = idsOf(payload)
  return ids.length ? ids : undefined
}

export type Refusals = { topic: (key: string) => boolean; people: (kind: string, shopId: string) => Set<string> }

export function refusalsOf(db: { skipped: Array<{ key: string; at: number; people?: string[] }>; proposals: Proposal[] }, now: number): Refusals {
  const topics = new Set<string>()
  const people = new Map<string, Set<string>>()
  const add = (kind: string, shopId: string, ids: string[]) => {
    const key = `${kind}:${shopId}`
    const set = people.get(key) ?? new Set<string>()
    for (const id of ids) set.add(id)
    people.set(key, set)
  }
  for (const item of db.skipped) {
    const kind = kindOf(item.key)
    if (!kind || item.at <= now - REFUSED_MS) continue
    if (BY_TOPIC.has(kind)) topics.add(topicOf(item.key))
    if (BY_PERSON.has(kind) && item.people?.length) add(kind, plainKey(item.key).split(':')[2] || '', item.people)
  }
  // 批准时去掉的人；还有以前点「不要」、当时没记人的
  for (const item of db.proposals) {
    const kind = kindOf(item.key)
    const payload = item.payload as CreatorPayload | undefined
    if (!BY_PERSON.has(kind) || payload?.type !== 'creator' || (item.decidedAt || item.createdAt || 0) <= now - REFUSED_MS) continue
    if (item.status === 'skipped') add(kind, payload.shopId, idsOf(payload))
    else if (item.excluded?.length) add(kind, payload.shopId, idsOf(payload, new Set(item.excluded)))
  }
  const none = new Set<string>()
  return { topic: (key) => topics.has(topicOf(key)), people: (kind, shopId) => people.get(`${kind}:${shopId}`) || none }
}

/** 去掉拒绝过的人；一个都不剩就不提 */
export function withoutRefused(list: CreatorCandidate[], refusals: Refusals): CreatorCandidate[] {
  return list.flatMap((item) => {
    if (refusals.topic(item.key)) return []
    const { payload } = item
    const kind = kindOf(item.key)
    const no = refusals.people(kind, payload.shopId)
    if (!no.size || !BY_PERSON.has(kind)) return [item]
    let next: CreatorPayload
    let ids: string[]
    if (payload.op === 'nudge') {
      ids = payload.applyIds.filter((id) => !no.has(id) && !no.has(payload.creators?.[id] || item.check?.creators?.[id] || ''))
      if (ids.length === payload.applyIds.length) return [item]
      next = { ...payload, applyIds: ids }
    } else if ((payload.op === 'comeback' || payload.op === 'invite') && payload.creators) {
      const creators = payload.creators.filter((person) => !no.has(person.creatorId))
      if (creators.length === payload.creators.length) return [item]
      ids = creators.map((person) => person.creatorId)
      next = payload.op === 'invite' ? { ...payload, creators, count: creators.length } : { ...payload, creators: creators as typeof payload.creators }
    } else return [item]
    if (!ids.length) return []
    const left = new Set(ids)
    return [{
      ...item,
      payload: next,
      title: item.title.replace(/\d+(?= 位)/, String(ids.length)),
      size: ids.length,
      people: item.people?.filter((person) => left.has(person.id)),
      chats: item.chats?.filter((chat) => left.has(chat.id)),
      // 原来的数字是整批加起来的，去掉人后对不上
      evidence: item.evidence && { confidence: item.evidence.confidence, metrics: [{ label: '人数', value: `${ids.length} 位` }], cost: item.payload.op === 'invite' ? item.evidence.cost : `${ids.length} 条私信` },
    }]
  })
}
