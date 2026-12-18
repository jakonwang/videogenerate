/**
 * 定向邀约：一个组最多 50 个达人。组还有位置就往里加人，满了就新建一个组。
 * 接口都是在用户的后台页里录到的（docs/creator-outreach-plan.md 三点五）。
 */
import { INVITE_GROUP_MAX, groupName, type OutreachGroup, type OutreachItem, type OutreachProduct, type OutreachTask } from '../../../shared/creatorOutreach'
import type { OutreachPage } from './affiliatePage'

const BASE = '/api/v1/oec/affiliate/seller'

export class OutreachApiError extends Error {
  constructor(public code: string, message: string) {
    super(`OUTREACH_API:${code}:${message}`.slice(0, 300))
  }
}

function ok(json: any, what: string) {
  const code = Number(json?.code)
  if (code !== 0) throw new OutreachApiError(String(json?.code ?? 'none'), `${what} ${String(json?.message || json?.msg || '').slice(0, 120)}`)
  return json?.data ?? {}
}

const baseInfo = (item: Pick<OutreachItem, 'creatorId'>) => ({ base_info: { creator_id: '', nick_name: '', creator_oec_id: item.creatorId } })

export function productList(products: OutreachProduct[]) {
  return products.map((product) => ({ product_id: product.productId, target_commission: Math.round(product.commission * 100) }))
}

/** 新建邀约组要发的内容 */
export function createBody(input: { name: string; message: string; endAt: number; freeSample: boolean; autoReview?: boolean; products: OutreachProduct[]; items: Array<Pick<OutreachItem, 'creatorId'>> }) {
  return {
    invitation_group: {
      name: input.name,
      message: input.message,
      group_type: 1,
      free_sample_rule: { has_free_sample: input.freeSample, is_free_sample_auto_review: input.freeSample && Boolean(input.autoReview), sample_setting_type: 0 },
      end_time: String(input.endAt),
      product_list: productList(input.products),
      creator_id_list: input.items.map(baseInfo),
      delivery_requirements: { content_option: 1 },
    },
  }
}

export function searchBody(name: string) {
  return { search_params: { query_items: [{ type: 4, key: name }], filter_accept_status: 3, search_group_type: [1, 5, 3, 2, 9, 7, 10] }, invitation_group_status: 1, page_size: 50, cur_page: 1 }
}

/** 按名字找刚建好的组（建组的返回里不一定带编号） */
export function findGroup(data: any, name: string): { id: string; count: number } | undefined {
  const list: any[] = Array.isArray(data?.invitation_list) ? data.invitation_list : []
  const hit = list.find((group) => String(group?.name || '') === name)
  return hit?.id ? { id: String(hit.id), count: Number(hit.creator_cnt) || 0 } : undefined
}

/** 建组返回里的组号（字段名不固定，往下找一层） */
export function createdId(data: any): string {
  const direct = data?.invitation_group?.id ?? data?.invitation_group_id ?? data?.group_id ?? data?.id
  if (direct) return String(direct)
  for (const value of Object.values(data || {})) {
    if (value && typeof value === 'object') {
      const inner = (value as any).id ?? (value as any).group_id ?? (value as any).invitation_group_id
      if (inner) return String(inner)
    }
  }
  return ''
}

/** 补满：第一个还有位置的组（没有返回 -1） */
export function fillTarget(groups: OutreachGroup[] | undefined) {
  return (groups || []).findIndex((group) => group.id && group.count < INVITE_GROUP_MAX)
}
export function fillRoom(groups: OutreachGroup[] | undefined) {
  const index = fillTarget(groups)
  return index < 0 ? 0 : INVITE_GROUP_MAX - (groups as OutreachGroup[])[index].count
}

/** 当前组还能放几个；0 = 要新建 */
export function roomLeft(groups: OutreachGroup[] | undefined) {
  const last = groups?.[groups.length - 1]
  return last?.id ? Math.max(0, INVITE_GROUP_MAX - last.count) : 0
}

export type InviteResult = { groups: OutreachGroup[]; groupId: string; added: number; platformSkipped: number }

/**
 * 发一批：先查额度，再加进组（或新建组）。
 * `message` 是这一组的邀约文案（同组的人看到同一段话）。
 */
export async function inviteBatch(page: OutreachPage, task: OutreachTask, items: OutreachItem[], message: string, totalGroups: number): Promise<InviteResult> {
  const ids = items.map((item) => item.creatorId)
  const quota = ok(await page.api(`${BASE}/quota/connection/check`, { creator_ids: ids }), 'quota')
  if (quota?.is_pass === false) throw new OutreachApiError('QUOTA', `quota ${JSON.stringify(quota?.quota ?? '').slice(0, 80)}`)

  const groups = [...(task.groups || [])]
  if (task.fill) {
    // 补满：只往已有的组里加，满了也不新建
    const index = fillTarget(groups)
    if (index < 0) throw new OutreachApiError('FILL_FULL', 'every group is full')
    const group = groups[index]
    const data = ok(await page.api(`${BASE}/invitation_group/creators_add`, { group_id: group.id, creator_ids: ids }), 'creators_add')
    const success = data?.success_cnt != null ? Number(data.success_cnt) || 0 : ids.length
    const skipped = (Number(data?.conflict_cnt) || 0) + (Number(data?.invited_cnt) || 0)
    groups[index] = { ...group, count: group.count + success }
    return { groups, groupId: group.id, added: success, platformSkipped: skipped }
  }
  const room = roomLeft(groups)
  if (room >= items.length) {
    const group = groups[groups.length - 1]
    const data = ok(await page.api(`${BASE}/invitation_group/creators_add`, { group_id: group.id, creator_ids: ids }), 'creators_add')
    const success = data?.success_cnt != null ? Number(data.success_cnt) || 0 : ids.length
    const skipped = (Number(data?.conflict_cnt) || 0) + (Number(data?.invited_cnt) || 0)
    groups[groups.length - 1] = { ...group, count: group.count + success }
    return { groups, groupId: group.id, added: success, platformSkipped: skipped }
  }

  const name = groupName(task.name, groups.length, Math.max(totalGroups, groups.length + 1))
  const created = ok(await page.api(`${BASE}/invitation_group/create`, createBody({ name, message, endAt: task.endAt || Date.now() + 30 * 86_400_000, freeSample: task.freeSample !== false, autoReview: task.sampleAutoReview, products: task.products || [], items })), 'create')
  let id = createdId(created)
  let count = items.length
  if (!id) {
    // 建组接口返回里没有组号：平台建好后要过几秒才搜得到，多等几次
    for (const wait of [2000, 3000, 5000, 8000]) {
      await new Promise((resolve) => setTimeout(resolve, wait))
      const found = findGroup(ok(await page.api(`${BASE}/invitation_group/search`, searchBody(name)), 'search'), name)
      if (found) { id = found.id; count = found.count || items.length; break }
    }
  }
  // 建组已经成功（code 0），就算一直搜不到组号也算发出去了，不能标失败（否则重发会重复邀约）；
  // 组号留空，下一批会另建新组
  groups.push({ id, name, count })
  return { groups, groupId: id, added: Math.min(count, items.length), platformSkipped: Math.max(0, items.length - count) }
}
