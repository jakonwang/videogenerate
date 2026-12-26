/** 内容中心的变更通知：哪种变更清哪几块缓存、通知里写的哪几块。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONTENT_HUB_AREAS, contentHubAreas, contentHubClipsChanged } from '../src/shared/contentHubChange'

const root = mkdtempSync(join(tmpdir(), 'hub-change-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

async function main() {
  // 查表：没见过的、没写的都算全部有影响
  for (const change of [undefined, null, {}, { kind: '以后新加的' }, { kind: 'sync' }]) assert.deepEqual([...contentHubAreas(change)], [...CONTENT_HUB_AREAS])
  assert.deepEqual([...contentHubAreas({ kind: 'aiManager', areas: [] })], [], '写明了就按写明的')
  const counts = { pending: 2, approved: 1, daily: 0, redo: 0, discarded: 0 }
  assert.equal(contentHubClipsChanged('review', counts, { ...counts, pending: 1, approved: 2 }), false, '只是换了结论')
  assert.equal(contentHubClipsChanged('review', counts, { ...counts, pending: 3 }), true)
  assert.equal(contentHubClipsChanged('brief', counts, { ...counts, pending: 1, approved: 2 }), true)
  assert.equal(contentHubClipsChanged('brief', counts, undefined), true)

  const { contentIndex } = await import('../src/main/modules/content-hub/contentIndex')
  const { reviewInbox } = await import('../src/main/modules/content-hub/reviewInbox')
  const { productsRepo } = await import('../src/main/modules/products/repo')

  // 清缓存以后：之前开始的扫描不能再把旧结果存回去；同时来要的共用一次
  let scans = 0
  let release: () => void = () => undefined
  const originalProducts = productsRepo.list
  productsRepo.list = (async () => { scans += 1; await new Promise<void>((resolve) => { release = resolve }); return [] }) as any
  const wait = () => new Promise((resolve) => setImmediate(resolve))
  const old = contentIndex.listAll()
  const shared = contentIndex.listAll()
  await wait()
  assert.equal(scans, 1, '同时来要的共用一次')
  const releaseOld = release
  contentIndex.invalidate()
  const fresh = contentIndex.listAll()
  await wait()
  assert.equal(scans, 2)
  const releaseFresh = release
  releaseOld()
  assert.equal(await old, await shared)
  const stillFresh = contentIndex.listAll()
  releaseFresh()
  const items = await fresh
  assert.equal(await stillFresh, items)
  assert.notEqual(items, await old)
  assert.equal(await contentIndex.listAll(), items, '缓存里是清了以后扫的那份')
  assert.equal(scans, 2)
  productsRepo.list = originalProducts

  // 服务：每种通知清了什么、写了什么
  const { contentHubService } = await import('../src/main/modules/content-hub/service')
  const { aiManager } = await import('../src/main/modules/ai-manager/service')
  const { getBusinessOverview } = await import('../src/main/modules/content-hub/overview')
  let invalidated = 0
  const originalInvalidate = contentIndex.invalidate
  contentIndex.invalidate = () => { invalidated += 1; originalInvalidate() }
  let now = { ...counts }
  reviewInbox.counts = async () => now
  reviewInbox.decide = (async () => { now = { ...now, pending: now.pending - 1, approved: now.approved + 1 }; return {} }) as any
  aiManager.dismissTip = (async () => true) as any
  const seen: any[] = []
  const stop = contentHubService.subscribe((payload) => { seen.push(payload) })
  const last = () => seen.at(-1)

  await contentHubService.aiManagerChanged()
  assert.deepEqual([last().kind, last().areas, last().counts, invalidated], ['aiManager', ['content', 'overview', 'reviews'], counts, 1])
  let overview = getBusinessOverview(7)

  await contentHubService.aiManagerDismissTip('x')
  assert.deepEqual([last().kind, last().areas, invalidated], ['aiManager', [], 1], '种类不变，店长页面照样收到')
  assert.equal(getBusinessOverview(7), overview, '总览不用重算')

  await contentHubService.decideReview({ ref: 'a', decision: 'approved' })
  assert.deepEqual([last().kind, last().areas, invalidated], ['review', ['overview', 'reviews'], 1])
  assert.notEqual(getBusinessOverview(7), overview, '审核完总览要重算')
  overview = getBusinessOverview(7)

  // 数待审时顺手收进来的新片：这次通知要带上
  now = { ...now, pending: now.pending + 1 }
  await contentHubService.aiManagerDismissTip('x')
  assert.deepEqual([...last().areas].sort(), ['content', 'overview', 'reviews'])
  assert.notEqual(getBusinessOverview(7), overview)

  // 数不出来：不敢说没变
  reviewInbox.counts = async () => { throw new Error('读不到') }
  await contentHubService.aiManagerDismissTip('x')
  assert.deepEqual([last().areas.length, last().counts], [3, undefined])
  await getBusinessOverview(7).catch(() => undefined)
  await overview.catch(() => undefined)
  stop()
  console.log('content-hub-change ok')
}
main().then(() => 0, (error) => { console.error(error); return 1 }).then((code) => {
  try { rmSync(root, { recursive: true, force: true }) } catch { /* 数据库还开着就留给测试入口删 */ }
  process.exit(code)
})
