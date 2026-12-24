/** 视频发布页批量「应用修改」：不偷换账号、只动勾选的、「仅填充空白」管住每个字段（含发布时间）。 */
import assert from 'node:assert/strict'
import { planPublisherBatch, type PublisherBatchTask } from '../src/shared/publisherBatch'

const start = Date.parse('2026-12-25T10:00:00.000Z')
const tasks: PublisherBatchTask[] = [
  { id: 'a', state: 'draft', connectionUid: 'acc-1', videoTitle: 'old', scheduleAt: '2026-12-24T00:00:00.000Z', productId: 'p1', productTitle: 'P1' },
  { id: 'b', state: 'draft', connectionUid: 'acc-2', videoTitle: ' ' },
  { id: 'c', state: 'draft' },
  { id: 'hidden', state: 'draft', connectionUid: 'acc-3' },
  { id: 'done', state: 'published', connectionUid: 'acc-1' },
]
const all = ['a', 'b', 'c', 'done']

// 没勾选：一条都不改
assert.deepEqual(planPublisherBatch(tasks, [], { mode: 'all', title: 'new' }), [])

// 只改标题：账号不动，没勾选的、已发布的都不动
assert.deepEqual(planPublisherBatch(tasks, all, { mode: 'all', title: 'new' }), [
  { id: 'a', patch: { videoTitle: 'new' } },
  { id: 'b', patch: { videoTitle: 'new' } },
  { id: 'c', patch: { videoTitle: 'new' } },
])
assert.deepEqual(planPublisherBatch(tasks, all, { mode: 'empty', title: 'new' }).map((row) => row.id), ['b', 'c'])

// 明确选了账号才换；仅填充空白时只补没有账号的
assert.deepEqual(planPublisherBatch(tasks, all, { mode: 'all', account: 'acc-9' }).map((row) => row.patch.connectionUid), ['acc-9', 'acc-9', 'acc-9'])
assert.deepEqual(planPublisherBatch(tasks, all, { mode: 'empty', account: 'acc-9' }), [{ id: 'c', patch: { connectionUid: 'acc-9' } }])

// 仅填充空白：已有时间的不动，错开的时间不留空位
assert.deepEqual(planPublisherBatch(tasks, all, { mode: 'empty', schedule: { start, stepMinutes: 30 } }), [
  { id: 'b', patch: { scheduleAt: '2026-12-25T10:00:00.000Z' } },
  { id: 'c', patch: { scheduleAt: '2026-12-25T10:30:00.000Z' } },
])
assert.equal(planPublisherBatch(tasks, all, { mode: 'all', schedule: { start, stepMinutes: 0 } }).length, 3)

// 商品：没选商品不动；仅填充空白跳过已有商品的
assert.deepEqual(planPublisherBatch(tasks, all, { mode: 'all', product: { id: '' } }), [])
assert.deepEqual(planPublisherBatch(tasks, ['a', 'b'], { mode: 'empty', product: { id: 'p2', title: 'P2', linkTitle: ' ' } }), [
  { id: 'b', patch: { productId: 'p2', productTitle: 'P2', productLinkTitle: undefined } },
])

// 音乐：覆盖时可以清掉
assert.deepEqual(planPublisherBatch([{ id: 'm', music: { id: '1' } }, { id: 'n' }], ['m', 'n'], { mode: 'all', music: {} }), [{ id: 'm', patch: { music: undefined } }])
console.log('publisher batch edit smoke passed')
