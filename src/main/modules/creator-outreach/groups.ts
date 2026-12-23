/**
 * 平台上已有的定向邀约组：同步列表、读详情、整组保存、结束、照原样新建（续期）。
 * 接口都是卖家中心「定向邀约」页面自己用的（12-18 从页面脚本里查到）：
 * - 列表 invitation_group/search（invitation_group_status 1 = 进行中，4 = 已结束）
 * - 详情 invitation_group/detail { invitation_group_id }
 * - 整组保存 invitation_group/update { invitation: {...和新建一样的字段, id} }，达人列表是改完后的全部人
 * - 结束 invitation_group/terminate { invitation_group_id, group_type }
 */
import {
  applyProductChange,
  cleanPlan,
  groupCreators,
  groupProducts,
  groupUpdateBody,
  parseGroupList,
  type OutreachGroupOpOptions,
  type OutreachGroupResult,
  type OutreachPlatformGroup,
} from '../../../shared/creatorOutreach'
import type { OutreachPage } from './affiliatePage'
import { OutreachApiError } from './invite'

const BASE = '/api/v1/oec/affiliate/seller/invitation_group'
const PAGE_SIZE = 50
/** 一次同步最多翻这么多页（50 × 30 = 1500 个进行中的组，平台上限 1000） */
const MAX_PAGES = 30

function ok(json: any, what: string) {
  const code = Number(json?.code)
  if (code !== 0) throw new OutreachApiError(String(json?.code ?? 'none'), `${what} ${String(json?.message || json?.msg || '').slice(0, 120)}`)
  return json?.data ?? {}
}

export function listBody(status: 1 | 4, page: number) {
  return { search_params: { filter_accept_status: 3, search_group_type: [1, 5, 3, 2, 9, 7, 10] }, invitation_group_status: status, page_size: PAGE_SIZE, cur_page: page }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** 进行中的全部翻完 + 已结束的第一页（只看个总数和最近的） */
export async function fetchGroups(page: OutreachPage, shopId: string, ours: Set<string>, now: number, onPage?: (done: number, total: number) => void) {
  const rows: OutreachPlatformGroup[] = []
  let ongoingTotal = 0
  for (let index = 1; index <= MAX_PAGES; index += 1) {
    const json = await page.api(`${BASE}/search`, listBody(1, index))
    ok(json, 'search')
    const parsed = parseGroupList(json, shopId, ours, now)
    ongoingTotal = parsed.total || ongoingTotal
    rows.push(...parsed.rows)
    onPage?.(rows.length, ongoingTotal)
    if (parsed.rows.length < PAGE_SIZE || rows.length >= ongoingTotal) break
    await pause(600 + Math.random() * 600)
  }
  const ended = await page.api(`${BASE}/search`, listBody(4, 1))
  ok(ended, 'search ended')
  const endedParsed = parseGroupList(ended, shopId, ours, now)
  for (const row of endedParsed.rows) rows.push({ ...row, status: 'ended' })
  return { rows, ongoingTotal, endedTotal: endedParsed.total }
}

export async function groupDetail(page: OutreachPage, groupId: string) {
  const data = ok(await page.api(`${BASE}/detail`, { invitation_group_id: groupId }), 'detail')
  const invitation = data?.invitation
  if (!invitation?.id) throw new OutreachApiError('NO_GROUP', `detail ${groupId}`)
  return invitation
}

async function saveGroup(page: OutreachPage, body: unknown) {
  const data = ok(await page.api(`${BASE}/update`, body), 'update')
  const conflicts = Array.isArray(data?.conflict_list) ? data.conflict_list.length : 0
  if (conflicts) throw new OutreachApiError('CONFLICT', `update conflicts ${conflicts}`)
  return data
}

export async function endGroup(page: OutreachPage, invitation: any) {
  ok(await page.api(`${BASE}/terminate`, { invitation_group_id: String(invitation.id), group_type: Number(invitation.group_type) || 1 }), 'terminate')
}

/** 清理一个组：读详情 → 留下已接受 / 受保护的人 → 整组保存；删空了就结束 */
export async function cleanGroup(page: OutreachPage, groupId: string, options: OutreachGroupOpOptions, protect: Set<string>, now: number): Promise<OutreachGroupResult> {
  const invitation = await groupDetail(page, groupId)
  const plan = cleanPlan(invitation, { strategy: options.strategy === 'cleanKeep' ? 'cleanKeep' : 'cleanEnd', minDays: Math.max(0, Number(options.minDays) || 0), protect, now })
  if (plan.tooNew || !plan.remove.length) return { removed: 0, kept: plan.keep.length }
  if (plan.end) {
    await endGroup(page, invitation)
    return { removed: plan.remove.length, kept: 0, ended: true }
  }
  await saveGroup(page, groupUpdateBody(invitation, { creators: plan.keep }))
  // 再读一次核对：平台不让删的人会还在
  const after = groupCreators(await groupDetail(page, groupId))
  const removed = Math.max(0, plan.keep.length + plan.remove.length - after.length)
  if (!removed) throw new OutreachApiError('NOT_REMOVED', 'creators still in group after update')
  return { removed, kept: after.length }
}

export async function changeProducts(page: OutreachPage, groupId: string, options: OutreachGroupOpOptions): Promise<OutreachGroupResult> {
  const invitation = await groupDetail(page, groupId)
  const next = applyProductChange(groupProducts(invitation), options)
  if (!next) throw new OutreachApiError('LAST_PRODUCT', 'would remove every product')
  await saveGroup(page, groupUpdateBody(invitation, { products: next }))
  // 改完再读一遍：平台没报错但没改成的，算失败
  const after = groupProducts(await groupDetail(page, groupId))
  const same = next.length === after.length && next.every((item) => after.some((got) => got.productId === item.productId && Math.abs(got.commission - item.commission) < 0.01))
  if (!same) throw new OutreachApiError('NOT_APPLIED', `products ${after.map((item) => `${item.productId}@${item.commission}`).join(',')}`)
  return { products: after.length, productList: after.map((item) => ({ productId: item.productId, commission: item.commission })) }
}

/** 续期：直接把这个组的到期时间往后推（从原到期时间和现在里晚的那个算起）。
 * 不另建新组：同一商品已经邀约过的人，平台不让再进新组（12-18 真试 create 回 conflict_list）。 */
export async function renewGroup(page: OutreachPage, groupId: string, options: OutreachGroupOpOptions, now: number, target?: { at?: number; save: (endAt: number) => void }): Promise<OutreachGroupResult> {
  const invitation = await groupDetail(page, groupId)
  const days = Math.min(90, Math.max(7, Number(options.days) || 30))
  const current = Number(invitation.end_time) || 0
  // 上次续到一半断了：平台上已经到目标日就不再续；没到就还续到那一天
  const before = target?.at && target.at > now ? target.at : 0
  if (before && current >= before - 86_400_000) return { endAt: current }
  const endAt = before || Math.max(current, now) + days * 86_400_000
  target?.save(endAt)
  await saveGroup(page, groupUpdateBody(invitation, { endAt }))
  // 再读一遍：平台没报错但到期时间没变的，算失败
  const after = Number((await groupDetail(page, groupId)).end_time) || 0
  if (Math.abs(after - endAt) > 86_400_000) throw new OutreachApiError('NOT_APPLIED', `end ${after} want ${endAt}`)
  return { endAt: after }
}

