/** 达人中心「数据到几点」：取所选店、所需各项里最旧的；没读成、读少了、超过一天、旧数据没有分项时间时怎么说。 */
import assert from 'node:assert/strict'
import { dataTimeOf, stageTime, syncProblems } from '../src/renderer/src/ui/views/creator-hub/dataTime'
import { creatorHubError, sampleReasonText } from '../src/renderer/src/ui/views/creator-hub/creatorHubFormat'

const H = 3_600_000
const now = Date.UTC(2026, 11, 28, 10)
const at = (hours: number) => now - hours * H
const all = (hours: number) => ({ samples: at(hours), creators: at(hours), videos: at(hours), orders: at(hours) })
const shop = (id: string, extra: object) => ({ id, name: id, lastSyncAt: at(2), updatedAt: at(2), stageSyncedAt: all(2), ...extra })

// 都正常：取最旧的那家
let value = dataTimeOf([shop('a', {}), shop('b', { stageSyncedAt: all(5) })], ['samples', 'videos'], now)
assert.deepEqual([value.at, value.old, value.failed, value.shopIds], [at(5), false, null, []])

// 订单读少了没覆盖：只有靠订单的页提醒，时间还是旧的
const short = shop('a', { stageSyncedAt: { ...all(2), orders: at(50) }, lastSyncError: 'orders: CREATOR_HUB_SYNC_SHORT:120/300' })
assert.deepEqual(dataTimeOf([short, shop('b', {})], ['orders'], now).failed, { stages: ['orders'], shops: ['a'], at: at(50) })
assert.deepEqual(dataTimeOf([short, shop('b', {})], ['orders'], now).shopIds, ['a'])
assert.equal(dataTimeOf([short], ['samples', 'videos'], now).failed, null)

// 数据太多只读了一部分：已经存下，不算没更新
assert.deepEqual(syncProblems(shop('a', { lastSyncError: 'orders: CREATOR_HUB_SYNC_TRUNCATED:9000; videos: fetch failed' })), { videos: 'fetch failed' })

// 中途登录过期：停之前刚读成的样品不算没更新
const stopped = shop('a', { updatedAt: now, stageSyncedAt: { ...all(30), samples: now - 60_000 }, lastSyncError: 'CREATOR_HUB_LOGIN_EXPIRED' })
assert.deepEqual(Object.keys(syncProblems(stopped)), ['creators', 'videos', 'orders'])

// 旧数据只有一个时间：正常的用它，单项没读成的说不准
const legacy = shop('a', { stageSyncedAt: undefined, lastSyncAt: at(40), lastSyncError: 'orders: fetch failed' })
assert.equal(stageTime(legacy, 'samples'), at(40))
assert.equal(stageTime(legacy, 'orders'), undefined)
value = dataTimeOf([legacy], ['samples'], now)
assert.deepEqual([value.old, value.failed, value.shopIds], [true, null, ['a']])

// 刚升级就整次失败：分项时间是空的，仍用原来的时间
assert.equal(stageTime(shop('a', { stageSyncedAt: {}, lastSyncAt: at(9), lastSyncError: 'CREATOR_HUB_LOGIN_EXPIRED' }), 'orders'), at(9))

// 从没同步过
assert.deepEqual(dataTimeOf([shop('a', {}), shop('c', { stageSyncedAt: undefined, lastSyncAt: undefined })], ['orders'], now).never, ['c'])

const t = (key: string, values?: Record<string, unknown>) => `${key} ${JSON.stringify(values || {})}`
assert.equal(creatorHubError('CREATOR_HUB_SYNC_SHORT:120/300', t), 'creatorHub.errors.SYNC_SHORT {"got":"120","all":"300"}')
assert.match(sampleReasonText({ code: 'noVideo', value: 2, max: 2, posted: 8 }, t, String), /noVideoPosted .*"posted":8/)
assert.match(sampleReasonText({ code: 'noVideo', value: 2, max: 2, posted: 0 }, t, String), /reason\.noVideo \{/)
console.log('creator-data-time smoke passed')
