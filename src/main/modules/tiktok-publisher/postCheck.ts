/**
 * 发出去以后的核对：到点后问 CreatOK 这条任务真发出去没有、TikTok 视频编号是多少。
 * 只读：查的是 CreatOK 存下来的发布记录（publish job list），按任务编号对，不猜。
 * 平台没给编号的，再由 mix-studio 的 fillPostIds 按商品和时间去作品列表、投放素材里找。
 */
import { isGeelarkAccount } from '../../../shared/geelark'
import { POST_GRACE_MS, postDueAt } from '../../../shared/postStage'
import { postedAtOf, videoIdFromLink } from '../mix-studio/postMatch'
import type { CreatokPublishTask } from './types'

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** 晚于这么久的老视频不提醒，免得第一次打开一下子冒出几百条 */
const REMIND_WITHIN_DAYS = 7
const FAILED = new Set(['post_failed', 'precheck_failed'])

/** CreatOK 发布记录里用得到的几项 */
export type CreatokJobRow = {
  job_id?: number | string | null
  raw_status?: string
  result_unknown?: boolean
  platform_content_ids?: unknown[]
  platform_content_urls?: unknown[]
  fail_reason?: string | null
  reason?: string | null
}

/** 还没编号、已经到点、是软件交给 CreatOK 的视频 */
const open = (task: CreatokPublishTask, now: number) => task.state === 'published' && task.kind !== 'photo' && !task.tiktokVideoId && Boolean(task.connectionUid) && !isGeelarkAccount(task.connectionUid) && now >= postDueAt(task) + POST_GRACE_MS

/** 以前按商品和时间找回来的编号，和排的时间差出这么多的，多半是同一款的另一条：问平台核实一次 */
const DOUBT_MS = 15_000
const doubtful = (task: CreatokPublishTask) => task.state === 'published' && task.kind !== 'photo' && Boolean(task.tiktokVideoId && task.remoteJobId && task.connectionUid && task.scheduleAt) && (!task.postCheck?.at || Boolean(task.postCheck.missed)) && !isGeelarkAccount(task.connectionUid)
  && !videoIdFromLink(task.geelarkShareLink) && Math.abs((postedAtOf(task.tiktokVideoId!) ?? postDueAt(task)) - postDueAt(task)) > DOUBT_MS

/** 第一天半小时问一次，一周内半天问一次；更早的只问一次 */
export function needsCheck(task: CreatokPublishTask, now: number) {
  const { at = 0, missed = 0 } = task.postCheck || {}
  // 记录太多没读到的：半天、一天、两天……最多隔 7 天，不每轮从头重读
  if (missed && now - at < Math.min(12 * HOUR * 2 ** (missed - 1), 7 * DAY)) return false
  if (doubtful(task)) return true
  if (!task.remoteJobId || !open(task, now)) return false
  if (!at || missed) return true
  const age = now - postDueAt(task)
  return age < 7 * DAY && now - at >= (age < DAY ? HOUR / 2 : 12 * HOUR)
}

/** 编号里带着发布时间：和排的时间差一天以上的不是这条 */
const idsOf = (row: CreatokJobRow, task: CreatokPublishTask) => [...new Set([...(row.platform_content_ids || []).map(String), ...(row.platform_content_urls || []).map((url) => videoIdFromLink(String(url)) || '')])]
  .filter((id) => Math.abs((postedAtOf(id) ?? 0) - postDueAt(task)) <= DAY)

/** 每条任务该改什么。taken：别的任务已经占了的编号；complete：记录读全了，才能说「找不到」 */
export function settlePosts(tasks: CreatokPublishTask[], rows: CreatokJobRow[], input: { taken: Set<string>; complete: boolean; now: number }) {
  const byJob = new Map(rows.filter((row) => row.job_id != null).map((row) => [String(row.job_id), row]))
  const taken = new Set(input.taken)
  const out: Array<{ id: string; patch: Partial<CreatokPublishTask> }> = []
  for (const task of tasks) {
    const row = byJob.get(String(task.remoteJobId))
    const checked = (status: NonNullable<CreatokPublishTask['postCheck']>['status'], reason?: string) => ({ postCheck: { ...task.postCheck, at: input.now, status, reason, missed: undefined } })
    const missed = { postCheck: { status: 'pending' as const, ...task.postCheck, at: input.now, missed: (task.postCheck?.missed || 0) + 1 } }
    if (task.tiktokVideoId) {
      // 只核实编号，不改发布状态：平台给了就以平台的为准，没给就记成没核实，算成绩时不用它
      const real = row ? idsOf(row, task) : []
      if (real.length === 1 && (real[0] === task.tiktokVideoId || !taken.has(real[0]!))) {
        taken.add(real[0]!)
        out.push({ id: task.id, patch: { tiktokVideoId: real[0], ...checked('posted') } })
      } else if (row || input.complete) out.push({ id: task.id, patch: checked('unknown', '编号没核实') })
      else out.push({ id: task.id, patch: missed })
      continue
    }
    if (!row) {
      out.push({ id: task.id, patch: input.complete ? checked('unknown', 'CreatOK 的发布记录里找不到这条') : missed })
      continue
    }
    const status = String(row.raw_status || '').toLowerCase()
    const why = String(row.fail_reason || row.reason || '').slice(0, 200)
    const ids = idsOf(row, task)
    if (ids.length === 1 && !taken.has(ids[0]!)) {
      taken.add(ids[0]!)
      out.push({ id: task.id, patch: { tiktokVideoId: ids[0], ...checked('posted') } })
    } else if (row.result_unknown || status === 'post_unknown') out.push({ id: task.id, patch: checked('unknown', '平台也不确定发出去没有，先到 TikTok 看一眼，别直接重发') })
    else if (FAILED.has(status)) out.push({ id: task.id, patch: { state: 'failed', error: why ? { message: why } : { code: 'not_posted', message: '平台收下了，但没发出去' }, ...checked('failed', why) } })
    else if (status === 'canceled') out.push({ id: task.id, patch: { state: 'cancelled', ...checked('failed', '在 CreatOK 那边取消了') } })
    else if (status === 'posted') out.push({ id: task.id, patch: checked('posted', '平台说发出去了，编号还没拿到') })
    else out.push({ id: task.id, patch: checked('pending', '平台还没发') })
  }
  return out
}

/** 到点一天了还对不上、还没提醒过的 */
export const overduePosts = (tasks: CreatokPublishTask[], now: number) => tasks.filter((task) => {
  const age = now - postDueAt(task)
  return open(task, now) && age >= DAY && age < REMIND_WITHIN_DAYS * DAY && !task.postCheck?.reminded
})

type Deps = {
  now: () => number
  list: () => Promise<CreatokPublishTask[]>
  save: (tasks: CreatokPublishTask[]) => Promise<unknown>
  /** 一页发布记录；没接 CreatOK 返回 null */
  jobs: (connection: string, options: { page: number; createdAfterMs: number; createdBeforeMs: number }) => Promise<{ rows: CreatokJobRow[]; more: boolean } | null>
}
const defaultDeps: Deps = {
  now: () => Date.now(),
  list: async () => (await import('./repo')).creatokPublisherRepo.list(),
  save: async (tasks) => (await import('./repo')).creatokPublisherRepo.upsertMany(tasks),
  jobs: async (connection, options) => (await import('./service')).creatokPublisherService.jobHistory(connection, options),
}
let deps = defaultDeps
const failedAt = new Map<string, number>()
export function setPostCheckTestDependencies(next: Partial<Deps>) { deps = { ...defaultDeps, ...next }; failedAt.clear() }

const MAX_PAGES = 20

/** 重新读一遍再写，免得盖掉这期间的变化；返回真改了的 */
async function apply(patches: Array<{ id: string; patch: Partial<CreatokPublishTask> }>) {
  if (!patches.length) return []
  const byId = new Map(patches.map((item) => [item.id, item.patch]))
  const latest = (await deps.list()).filter((task) => byId.has(task.id) && task.state === 'published' && (!task.tiktokVideoId || doubtful(task)))
  await deps.save(latest.map((task) => ({ ...task, ...byId.get(task.id) })))
  return latest.map((task) => byId.get(task.id)!)
}

export const postCheck = {
  /** 问一轮。found 新拿到编号的、failed 平台收下却没发成的、overdue 超过一天没对上的（每条只报一次） */
  async run() {
    const now = deps.now()
    const all = await deps.list()
    const groups = new Map<string, CreatokPublishTask[]>()
    for (const task of all) if (needsCheck(task, now)) groups.set(task.connectionUid!, [...(groups.get(task.connectionUid!) || []), task])
    const taken = new Set(all.flatMap((task) => (task.tiktokVideoId ? [task.tiktokVideoId] : [])))
    let found = 0
    let failed = 0
    for (const [connection, tasks] of groups) {
      if (now - (failedAt.get(connection) ?? -Infinity) < HOUR / 2) continue
      try {
        const range = { createdAfterMs: Math.min(...tasks.map((task) => task.createdAt)) - HOUR, createdBeforeMs: Math.max(...tasks.map((task) => task.updatedAt)) + HOUR }
        const wanted = new Set(tasks.map((task) => String(task.remoteJobId)))
        const rows: CreatokJobRow[] = []
        let complete = false
        for (let page = 1; page <= MAX_PAGES; page += 1) {
          const result = await deps.jobs(connection, { page, ...range })
          if (!result) return { found, failed, overdue: 0 }
          rows.push(...result.rows)
          for (const row of result.rows) wanted.delete(String(row.job_id))
          if (!result.more) complete = true
          if (complete || !wanted.size) break
        }
        const done = await apply(settlePosts(tasks, rows, { taken, complete, now }))
        for (const patch of done) {
          if (patch.tiktokVideoId && !taken.has(patch.tiktokVideoId)) { found += 1; taken.add(patch.tiktokVideoId) }
          if (patch.state === 'failed') failed += 1
        }
      } catch (error) {
        failedAt.set(connection, now)
        console.warn('[tiktok-publisher] post check failed', (error as Error)?.message || error)
      }
    }
    const late = overduePosts(await deps.list(), now)
    const overdue = (await apply(late.map((task) => ({ id: task.id, patch: { postCheck: { at: 0, status: 'pending', ...task.postCheck, reminded: true } } })))).length
    return { found, failed, overdue }
  },
}
