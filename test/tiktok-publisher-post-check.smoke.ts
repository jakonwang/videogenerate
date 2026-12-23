/** 发出去以后的核对：按任务编号拿视频编号、没发成的照实说、说不准的不写、不多问、一天没对上只提醒一次。 */
import assert from 'node:assert/strict'
import { postStage } from '../src/shared/postStage'
import { createCreatokClient } from '../src/main/modules/tiktok-publisher/creatokClient'
import { needsCheck, postCheck, setPostCheckTestDependencies, settlePosts } from '../src/main/modules/tiktok-publisher/postCheck'

const MIN = 60_000
const DAY = 24 * 60 * MIN
const start = Date.parse('2026-12-23T06:00:00Z')
const vid = (ms: number, n = 1) => String((BigInt(Math.floor(ms / 1000)) << 32n) + BigInt(n))
const task = (id: string, due = start, extra: any = {}): any => ({ id, state: 'published', connectionUid: 'c1', remoteJobId: `10${id}`, scheduleAt: new Date(due).toISOString(), createdAt: due - 60 * MIN, updatedAt: due - 15 * MIN, sourceVideoPath: 'a.mp4', ...extra })

async function main() {
  assert.deepEqual([postStage(task('1'), start - MIN), postStage(task('1'), start + 11 * MIN), postStage(task('1', start, { tiktokVideoId: '1' }), start)], ['handed', 'late', 'seen'])
  let sentArgs: string[] = []
  await createCreatokClient('k', async (args) => { sentArgs = args; return {} }).jobs('c1', { page: 2, createdAfterMs: 1, createdBeforeMs: 2 })
  assert.deepEqual(sentArgs.slice(0, 3), ['publish', 'job', 'list'], '只读查询，不是提交')

  const now = start + 20 * MIN
  const settle = (row: any, extra: any = {}, taken: string[] = []) => settlePosts([task('1', start, extra)], row ? [{ job_id: 101, ...row }] : [], { taken: new Set(taken), complete: true, now })[0]?.patch as any
  assert.equal(settle({ raw_status: 'posted', platform_content_ids: [vid(start)] }).tiktokVideoId, vid(start))
  assert.equal(settle({ raw_status: 'posted', platform_content_urls: [`https://www.tiktok.com/@a/video/${vid(start)}`] }).tiktokVideoId, vid(start))
  for (const [why, row, taken] of [['还没给', []], ['两个编号', [vid(start), vid(start, 2)]], ['时间差两天', [vid(start - 2 * DAY)]], ['不是编号', ['abc']], ['别人占了', [vid(start)], [vid(start)]]] as any[]) {
    const patch = settle({ raw_status: 'posted', platform_content_ids: row }, {}, taken)
    assert.deepEqual([patch.tiktokVideoId, patch.state, patch.postCheck.status], [undefined, undefined, 'posted'], why)
  }
  assert.deepEqual([settle({ raw_status: 'post_failed', fail_reason: '违规' }).state, settle({ raw_status: 'post_failed', fail_reason: '违规' }).error.message], ['failed', '违规'])
  assert.deepEqual([settle({ raw_status: 'post_failed', result_unknown: true }).state, settle({ raw_status: 'post_unknown' }).postCheck.status], [undefined, 'unknown'], '说不准的不当成没发出去，免得重发')
  assert.equal(settle({ raw_status: 'canceled' }).state, 'cancelled')
  assert.equal(settle({ raw_status: 'scheduled' }).postCheck.status, 'pending')
  assert.equal(settle(null).postCheck.status, 'unknown')
  const skipped = (extra: any = {}) => settlePosts([task('1', start, extra)], [], { taken: new Set(), complete: false, now })[0]!.patch as any
  assert.deepEqual([skipped().postCheck, skipped().state], [{ status: 'pending', at: now, missed: 1 }, undefined], '没读全不能说找不到，只记下问过')
  const miss = (missed: number, hours: number, extra: any = {}) => needsCheck(task('1', start - 60 * DAY, { postCheck: { at: now - hours * 60 * MIN, status: 'pending', missed }, ...extra }), now)
  assert.deepEqual([miss(1, 1), miss(1, 13), miss(3, 13), miss(3, 49), miss(9, 24 * 7 + 1)], [false, true, false, true, true], '隔得越来越久，最多 7 天')
  assert.deepEqual([miss(1, 1, { tiktokVideoId: vid(start) }), miss(1, 13, { tiktokVideoId: vid(start) })], [false, true], '编号没核实的也一样')
  assert.equal(settle({ raw_status: 'posted', platform_content_ids: [vid(start)] }, { postCheck: { at: 1, status: 'pending', missed: 3 } }).postCheck.missed, undefined, '读到就清零')

  assert.deepEqual([
    needsCheck(task('1'), start + 5 * MIN), needsCheck(task('1'), now), needsCheck(task('1', start, { tiktokVideoId: 'x' }), now), needsCheck(task('1', start, { state: 'draft' }), now),
    needsCheck(task('1', start, { connectionUid: 'geelark:1:tiktok' }), now), needsCheck(task('1', start, { postCheck: { at: now - 10 * MIN, status: 'pending' } }), now),
    needsCheck(task('1', start - 60 * DAY), now), needsCheck(task('1', start - 60 * DAY, { postCheck: { at: 1, status: 'unknown' } }), now),
  ], [false, true, false, false, false, false, true, false], '老的只问一次')

  // 以前找回来的编号差得有点远：问平台核实一次，只改编号，不改发布状态
  const far = { tiktokVideoId: vid(start + 2 * MIN, 9) }
  assert.deepEqual([needsCheck(task('1', start, far), now), needsCheck(task('1', start, { tiktokVideoId: vid(start + 5_000) }), now), needsCheck(task('1', start, { ...far, postCheck: { at: 1, status: 'unknown' } }), now)], [true, false, false])
  assert.deepEqual([settle({ raw_status: 'posted', platform_content_ids: [vid(start)] }, far).tiktokVideoId, settle({ raw_status: 'posted', platform_content_ids: [far.tiktokVideoId] }, far, [far.tiktokVideoId]).postCheck.status], [vid(start), 'posted'])
  for (const [row, taken] of [[{ raw_status: 'post_failed' }], [null], [{ raw_status: 'posted', platform_content_ids: [vid(start)] }, [vid(start)]]] as any[]) {
    const patch = settle(row, far, taken)
    assert.deepEqual([patch.state, patch.tiktokVideoId, patch.postCheck.status], [undefined, undefined, 'unknown'], '没核实到就照实记，不动别的')
  }

  // 没编号时按文案对投放素材：很多条用同一句文案，发布时间对不上的不配
  const { proposeContentLinks } = await import('../src/main/modules/content-hub/performance')
  const link = (ms: number) => proposeContentLinks({ refs: new Set(['viral:1']), linked: {}, locked: [], creatives: [{ creativeId: vid(ms), name: 'bong tai xinh' }], publishTasks: [task('1', start, { sourceRef: 'viral:1', videoTitle: 'bong tai xinh' })] }).length
  assert.deepEqual([link(start + MIN), link(start - 3 * DAY)], [1, 0])

  // 整轮：翻页、连不上不乱写、提醒一次
  let clock = now
  let list = [task('1'), task('2'), task('3', start + DAY), task('old', start - 40 * DAY)]
  let down = true
  const pages: number[] = []
  setPostCheckTestDependencies({
    now: () => clock, list: async () => structuredClone(list),
    save: async (rows) => { for (const row of rows) list = list.map((item) => (item.id === row.id ? structuredClone(row) : item)) },
    jobs: async (connection, { page }) => {
      assert.equal(connection, 'c1'); pages.push(page)
      if (down) throw new Error('连不上')
      return page === 1 ? { rows: [{ job_id: 101, raw_status: 'posted', platform_content_ids: [vid(start)] }], more: true } : { rows: [{ job_id: 102, raw_status: 'scheduled' }], more: false }
    },
  })
  const before = JSON.stringify(list)
  assert.deepEqual(await postCheck.run(), { found: 0, failed: 0, overdue: 0 }); assert.equal(JSON.stringify(list), before)
  await postCheck.run(); assert.equal(pages.length, 1, '刚失败过先不问')
  down = false; clock += 31 * MIN
  assert.deepEqual(await postCheck.run(), { found: 1, failed: 0, overdue: 0 })
  const of = (id: string) => list.find((item) => item.id === id)
  assert.equal(of('1').tiktokVideoId, vid(start)); assert.equal(of('1').updatedAt, start - 15 * MIN, '不动提交时间')
  assert.equal(of('2').postCheck.status, 'pending'); assert.equal(of('3').postCheck, undefined, '没到点不问'); assert.equal(of('old').postCheck.status, 'unknown')
  const asked = pages.length; await postCheck.run(); assert.equal(pages.length, asked, '半小时内不再问')
  clock = start + DAY + MIN
  assert.equal((await postCheck.run()).overdue, 1, '第 2 条一天没对上；一个多月前的不提醒')
  assert.equal((await postCheck.run()).overdue, 0, '只提醒一次'); clock += 13 * 60 * MIN; assert.equal((await postCheck.run()).overdue, 0)
  assert.equal(of('2').postCheck.reminded, true)
  // 读满 20 页还没到底：记下问过，下一轮不从头重读
  let read = 0
  list = [task('9')]; clock = now
  setPostCheckTestDependencies({ now: () => clock, list: async () => structuredClone(list), save: async (rows) => { list = structuredClone(rows) as any }, jobs: async () => { read += 1; return { rows: [], more: true } } })
  await postCheck.run(); assert.equal(read, 20)
  clock += 10 * MIN; await postCheck.run(); assert.equal(read, 20, '10 分钟后不重读')
  clock += 12 * 60 * MIN; await postCheck.run(); assert.equal(read, 40); assert.equal(of('9').postCheck.missed, 2)
  console.log('tiktok-publisher-post-check smoke OK')
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
