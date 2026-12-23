/**
 * 样品审核：卖家中心「样品申请」页自己用的接口（12-18 从页面脚本里查到）。
 * - 待审列表 /api/v1/affiliate/sample/group/list { tab: 10, search_params: [{search_key:3,...}] }（一行一个申请）
 * - 审核 /api/v1/affiliate/sample/group/action { group_ids: [], apply_ids, type: 1 通过 | 2 拒绝, reject_reason, status_type: 10 }
 * - 后台自动审核开关 /api/v1/affiliate/sample/seller_setting/get → data.auto_approval.enabled
 * 审完再读一遍待审列表：还在待审里的算没成功（平台说「排队审批中」的除外）。
 */
import type { CreatorHubSample } from '../../../shared/creatorHub'
import { SAMPLE_BATCH_MAX, type SampleAction, type SampleRejectReason } from '../../../shared/creatorSamples'
import { parseSamplePage } from '../tiktok-creator-hub/sampleParser'
import type { OutreachPage } from './affiliatePage'
import { OutreachApiError } from './invite'

const LIST = '/api/v1/affiliate/sample/group/list'
const ACTION = '/api/v1/affiliate/sample/group/action'
const SETTING = '/api/v1/affiliate/sample/seller_setting/get'
const PAGE_SIZE = 50
/** 待审一般不多；最多翻 10 页（500 个） */
const MAX_PAGES = 10
const TAB_PENDING = 10

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function pendingListBody(page: number) {
  return { tab: TAB_PENDING, cur_page: page, page_size: PAGE_SIZE, search_params: [{ search_key: 3, search_type: 2, value: '' }], order_params: [] }
}

export function reviewBody(applyIds: string[], action: SampleAction, reason?: SampleRejectReason) {
  const body: Record<string, unknown> = { group_ids: [], apply_ids: applyIds, type: action === 'approve' ? 1 : 2, status_type: TAB_PENDING, is_use_cross_regions: false }
  if (action === 'reject') body.reject_reason = reason || 1
  return body
}

/** 读全部待审申请（同步到本地用） */
export async function readPending(page: OutreachPage, shopId: string, now = Date.now()) {
  const rows: ReturnType<typeof parseSamplePage>['rows'] = []
  for (let index = 1; index <= MAX_PAGES; index += 1) {
    const json = await page.api(LIST, pendingListBody(index))
    const parsed = parseSamplePage(json, shopId, now)
    rows.push(...parsed.rows)
    if (!parsed.hasMore || !parsed.rows.length) break
    await pause(800)
  }
  return rows
}

/** 后台自己的自动审核开着没有；读不到就不管 */
export async function platformAutoApproval(page: OutreachPage): Promise<boolean | undefined> {
  try {
    const json = await page.api(SETTING, undefined, 'GET')
    if (Number(json?.code) !== 0) return undefined
    const enabled = json?.data?.auto_approval?.enabled
    return enabled == null ? undefined : Boolean(enabled)
  } catch {
    return undefined
  }
}

export type ReviewResult = { done: string[]; queued: string[]; failed: Array<{ applyId: string; reason: string }> }

/**
 * 审一批（同一种操作，最多 5 个），再读一遍待审核对。
 * 返回：done 已经不在待审里了；queued 平台说在排队审批（稍后会生效）；failed 没生效。
 */
export async function reviewBatch(page: OutreachPage, applyIds: string[], action: SampleAction, reason?: SampleRejectReason, shopId = ''): Promise<ReviewResult & { after: Array<Omit<CreatorHubSample, 'firstSeenAt' | 'costOverride' | 'note' | 'stageSince'>> }> {
  if (!applyIds.length) return { done: [], queued: [], failed: [], after: [] }
  if (applyIds.length > SAMPLE_BATCH_MAX) throw new Error('SAMPLE_BATCH_TOO_BIG')
  const json = await page.api(ACTION, reviewBody(applyIds, action, reason))
  const code = Number(json?.code)
  if (code !== 0) throw new OutreachApiError(String(json?.code ?? 'none'), `sample ${action} ${String(json?.message || json?.msg || '').slice(0, 120)}`)
  const data = json?.data ?? json ?? {}
  const inQueue = data?.approval_in_queue === true
  // 平台每个申请单独失败时会列出来（字段名没见过实例，几种都认）
  const failedList: any[] = [data?.failed_list, data?.fail_list, data?.failed_records, data?.fail_records].find((list) => Array.isArray(list)) || []
  const failedIds = new Map<string, string>()
  for (const item of failedList) {
    const id = String(item?.apply_id ?? item?.applyId ?? item?.id ?? '')
    if (id) failedIds.set(id, String(item?.reason || item?.fail_reason || item?.message || item?.code || 'failed').slice(0, 120))
  }
  await pause(1500)
  // 已经提交成功了：核对时读不出来也不能当没提交，不然会重复提交
  const after = await readPending(page, shopId).catch(() => pause(3000).then(() => readPending(page, shopId))).catch((error) => {
    console.warn('[outreach] sample submitted, check failed', { message: String((error as Error)?.message || error).slice(0, 160) })
    return null
  })
  if (!after) return { done: [], queued: applyIds.filter((id) => !failedIds.has(id)), failed: [...failedIds].map(([applyId, why]) => ({ applyId, reason: why })), after: [] }
  // 待审列表里还会留着刚通过的（状态 11 = 已通过、平台在生成样品单），只有还是 10 的才算没生效
  const still = new Set(after.filter((row) => row.status === 10).map((row) => row.applyId))
  const result: ReviewResult & { after: typeof after } = { done: [], queued: [], failed: [], after: after.filter((row) => row.status === 10) }
  for (const id of applyIds) {
    if (failedIds.has(id)) result.failed.push({ applyId: id, reason: failedIds.get(id)! })
    else if (!still.has(id)) result.done.push(id)
    else if (inQueue && action === 'approve') result.queued.push(id)
    else result.failed.push({ applyId: id, reason: 'NOT_APPLIED' })
  }
  return result
}
