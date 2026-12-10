/**
 * 爆款画像云同步：谁为准、删除怎么传、坏标签兜底；以及 applySyncedProfile 写进本机（保留 id、时间，样图换位置）。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { fromSyncProfile, profileAction, toSyncProfile } from '../src/main/modules/cloud-sync/sourcingBridge'
import { routesToCloneEngine } from '../services/cloud/src/cloneEngine'
import { relayAllows } from '../src/shared/cloud/relay'

const link = { cloudUpdatedAt: 100, localUpdatedAt: 50 }

// 两边都有
assert.equal(profileAction({ updatedAt: 50 }, { updatedAt: 100, deleted: false }, link), 'none', '都没变')
assert.equal(profileAction({ updatedAt: 60 }, { updatedAt: 100, deleted: false }, link), 'push', '本机改了')
assert.equal(profileAction({ updatedAt: 50 }, { updatedAt: 120, deleted: false }, link), 'pull', '云端改了')
assert.equal(profileAction({ updatedAt: 10 }, { updatedAt: 20, deleted: false }, undefined), 'pull', '第一次同步：云端更新就拉')
assert.equal(profileAction({ updatedAt: 30 }, { updatedAt: 20, deleted: false }, undefined), 'push', '第一次同步：本机更新就推')
// 只有一边
assert.equal(profileAction({ updatedAt: 10 }, undefined, undefined), 'push', '本机新建')
assert.equal(profileAction(undefined, { updatedAt: 20, deleted: false }, undefined), 'pull', '别处新建')
assert.equal(profileAction(undefined, { updatedAt: 100, deleted: false }, link), 'tombstone', '本机删了 → 推墓碑')
assert.equal(profileAction(undefined, { updatedAt: 150, deleted: false }, link), 'pull', '本机删了但别处又改过 → 拉回来')
// 云端删了
assert.equal(profileAction({ updatedAt: 50 }, { updatedAt: 150, deleted: true }, link), 'delete-local', '别处删了')
assert.equal(profileAction({ updatedAt: 60 }, { updatedAt: 150, deleted: true }, link), 'push', '别处删了但本机之后又改过 → 推回去')
assert.equal(profileAction(undefined, { updatedAt: 150, deleted: true }, link), 'none')

// 记录格式：样图换成云端引用；坏标签兜底
const profile = {
  id: 'p1', name: '耳环', sampleImages: ['C:/a.png'], description: 'd',
  tags: { elements: [{ label: '爱心', on: true }], colors: [], craft: [], style: [], avoid: [] },
  maxPrice: 20, excludeFactories: ['甲厂'], quantity: 5, createdAt: 1, updatedAt: 2,
}
const record = toSyncProfile(profile, [{ fileId: 'f'.repeat(64), mime: 'image/png' }])
assert.equal('sampleImages' in record, false)
assert.equal(record.samples.length, 1)
const back = fromSyncProfile('p1', JSON.parse(JSON.stringify(record)), ['D:/x.png'], 9)
assert.deepEqual(back, { ...profile, sampleImages: ['D:/x.png'] })
const broken = fromSyncProfile('p2', { name: '', tags: { category: '耳环', colors: ['红'] } as never, quantity: 0 }, [], 9)
assert.equal(broken.name, '未命名画像')
assert.deepEqual(broken.tags, { elements: [], colors: [{ label: '红', on: true }], craft: [], style: [], avoid: [] })
assert.equal(broken.quantity, 5)
assert.equal(broken.createdAt, 9)

// 网页的挑货源总是交给服务器引擎，并且允许转交
assert.equal(routesToCloneEngine({ ownsPath: () => false } as never, 'u', { ns: 'sourcingPick', method: 'start' }), true)
assert.equal(relayAllows('sourcingPick', 'listProfiles'), true)

async function main() {
  // applySyncedProfile：保留 id 和时间，样图复制进画像目录，旧样图删掉
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vg-sourcing-sync-'))
  try {
    configureAppPathRuntime({ dataDir: dir, userDataDir: dir })
    const { sourcingPickService } = await import('../src/main/modules/sourcing-pick/service')
    const a = path.join(dir, 'a.png')
    const b = path.join(dir, 'b.png')
    await writeFile(a, 'a')
    await writeFile(b, 'b')
    const first = await sourcingPickService.applySyncedProfile({ ...profile, sampleImages: [a] })
    assert.equal(first.id, 'p1')
    assert.equal(first.updatedAt, 2)
    assert.notEqual(first.sampleImages[0], a)
    const second = await sourcingPickService.applySyncedProfile({ ...profile, updatedAt: 3, sampleImages: [b] })
    const files = await readdir(path.dirname(second.sampleImages[0]!))
    assert.deepEqual(files, [path.basename(second.sampleImages[0]!)], '旧样图删掉')
    const list = await sourcingPickService.listProfiles()
    assert.equal(list.length, 1)
    assert.equal(list[0]!.updatedAt, 3)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  console.log('sourcing-sync smoke ok')
  process.exit(0)
}
main().catch((error) => { console.error(error); process.exit(1) })
