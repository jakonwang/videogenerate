import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime, getAppPaths } from '../src/main/lib/paths'

/** 提交出错：分清没交出去的和说不准的；Claude 开拍的按开拍那天算进每天出片；自动发布改时间两处一起改 */
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-submit-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  await mkdir(getAppPaths().dbDir, { recursive: true })
  globalThis.fetch = async () => { throw new Error('测试里不许联网') }
  try {
    const { submitFailure } = await import('../src/main/modules/tiktok-publisher/service')
    const failed = (message: string, metadata?: object) => Object.assign(new Error(message), metadata ? { metadata: { message, ...metadata } } : {})
    const pick = (value: any) => [value.state, value.error.notSent, value.error.jobId, value.remoteJobId]
    assert.deepEqual(pick(submitFailure(failed('Video source is not available'), false)), ['failed', true, undefined, undefined], '还没提交就失败')
    assert.deepEqual(pick(submitFailure(failed('fetch failed'), true)), ['result_unknown', undefined, undefined, undefined], '提交时断线')
    assert.deepEqual(pick(submitFailure(failed('timeout', { request_id: 'r', job_id: 'j9' }), true)), ['result_unknown', undefined, 'j9', 'j9'], '建了任务的留着编号')
    assert.deepEqual(pick(submitFailure(failed('no', { result_unknown: false, reason: 'x' }), true)), ['failed', true, undefined, undefined], '平台明说没收')
    assert.deepEqual(pick(submitFailure(failed('Only products added to Showcase can be published', {}), true)), ['failed', true, undefined, undefined], '橱窗里没有')
    assert.equal(pick(submitFailure(failed('过点了'), false, { message: 'fetch failed' }))[1], undefined, '上次说不准的，这次没交出去也不算干净')

    // 真的走一遍提交：交之前先记「正在交」，被关掉就当说不准
    const { creatokPublisherService: publisher, setPublisherTestClient } = await import('../src/main/modules/tiktok-publisher/service')
    const { creatokPublisherRepo: repo, resetPublisherRepoForTest } = await import('../src/main/modules/tiktok-publisher/repo')
    const { geelarkPublisher } = await import('../src/main/modules/tiktok-publisher/geelark')
    const { geelarkAccountUid } = await import('../src/shared/geelark')
    const clip = path.join(root, 'v.mp4'); await writeFile(clip, 'x')
    const draft = async (id: string, uid = 'u1') => { await repo.upsert({ id, sourceVideoPath: clip, connectionUid: uid, productId: '1', productTitle: 'Bông tai A-1', videoTitle: 'v', scheduleAt: new Date(Date.now() + 3_600_000).toISOString(), operationId: id, idempotencyKey: id, state: 'draft', createdAt: 1, updatedAt: 1 }) }
    const stateOf = async (id: string) => (await repo.get(id))?.state
    let assets: () => any = () => ({ data: { asset: { object_key: 'k', file_size: 1, file_name: 'v.mp4', content_type: 'video/mp4' } } })
    let answer: () => any = () => ({ job_id: 'j1' })
    let during = ''
    let submits = 0
    setPublisherTestClient({ asset: async () => assets(), prepareVideo: async () => ({ file_id: 'f' }), submit: async (_body: string, id: string) => { submits += 1; during = String(await stateOf(id)); return answer() } })
    await draft('ok'); await publisher.submit(['ok']); assert.deepEqual([during, await stateOf('ok')], ['uploading', 'published'], '交之前先记下')
    const kept = assets; assets = () => { throw new Error('upload broken') }
    await draft('early'); const [early] = await publisher.submit(['early']); assert.deepEqual([early!.state, early!.error?.notSent, submits], ['failed', true, 1], '上传就失败的能再发')
    assets = kept; await publisher.submit(['early']); assert.equal(await stateOf('early'), 'published')
    answer = () => { throw failed('no', { result_unknown: false }) }; await draft('no'); await publisher.submit(['no']); assert.equal(await stateOf('no'), 'failed', '平台拒绝的标记要清掉')
    answer = () => { throw new Error('fetch failed') }; await draft('cut'); await publisher.submit(['cut']); assert.equal(await stateOf('cut'), 'result_unknown')
    // 交到一半进程没了
    let release = () => {}
    answer = () => new Promise((_done, reject) => { release = () => reject(new Error('killed')) })
    await draft('killed'); const hanging = publisher.submit(['killed'])
    for (let i = 0; i < 200 && await stateOf('killed') !== 'uploading'; i += 1) await new Promise((done) => setTimeout(done, 5))
    while (during !== 'uploading' || submits < 5) await new Promise((done) => setTimeout(done, 5))
    const before = submits
    await publisher.submit(['killed']); assert.equal(submits, before, '正在交的不会再交一次')
    await assert.rejects(() => publisher.removeTask('killed'), /正在交给平台/)
    resetPublisherRepoForTest()
    assert.deepEqual([await stateOf('killed'), (await repo.get('killed'))?.error?.resultUnknown, await stateOf('ok')], ['result_unknown', true, 'published'])
    await publisher.submit(['killed']); await publisher.precheck(['killed']); assert.deepEqual([submits, await stateOf('killed')], [before, 'result_unknown'], '重启后不再交')
    release(); await hanging
    // 云手机：没有防重复的编号，更不能再交
    const phone = geelarkAccountUid('123', 'tiktok')
    const real = geelarkPublisher.submit
    let handing: any = async (_task: any, onHand: any) => { await onHand(); during = String(await stateOf('g1')); return { remoteJobId: 'g', state: 'scheduled' } }
    geelarkPublisher.submit = (async (...args: any[]) => handing(...args)) as any
    during = ''; await draft('g1', phone); await publisher.submit(['g1']); assert.deepEqual([during, await stateOf('g1')], ['uploading', 'scheduled'])
    handing = async (_task: any, onHand: any) => { await onHand(); throw new Error('socket hang up') }; await draft('g2', phone); await publisher.submit(['g2']); assert.equal(await stateOf('g2'), 'result_unknown')
    handing = async () => { throw new Error('还没有连接 GeeLark') }; await draft('g3', phone); await publisher.submit(['g3']); assert.deepEqual([await stateOf('g3'), (await repo.get('g3'))?.error?.notSent], ['failed', true])
    geelarkPublisher.submit = real
    setPublisherTestClient(null)

    const { claudeShoots } = await import('../src/main/modules/ai-manager/claudeShoots')
    const { viralWorks } = await import('../src/main/modules/ai-manager/viralWork')
    const { dailyProduction, setDailyProductionTestDependencies } = await import('../src/main/modules/ai-manager/dailyProduction')
    const { viralJobStore } = await import('../src/main/modules/viral-shoot/jobStore')
    const now = Date.now()
    const job = (id: string, extra = {}) => ({ id, createdAt: now - 3 * 86_400_000, updatedAt: now, status: 'done', step: 'check', referencePath: 'r.mp4', productId: 'p1', productName: 'A-1', images: {}, takes: {}, usage: { images: 3, videos: 3 }, ...extra }) as any
    for (const item of [job('mine'), job('claude'), job('auto', { autoStart: true })]) { (await viralJobStore.read()).set(item.id, item); await viralJobStore.save(item) }
    setDailyProductionTestDependencies({ works: viralWorks })
    assert.equal(await dailyProduction.countToday(now), 0)
    await claudeShoots.mark('viral:claude', now)
    assert.deepEqual((await viralWorks()).works.map((item) => item.ref).sort(), ['viral:auto', 'viral:claude'], '你自己手动拍的不算')
    assert.equal(await dailyProduction.countToday(now), 1, '前几天建的，今天开拍就算今天')
    await dailyProduction.starting(async () => assert.equal((await dailyProduction.usedToday(now)).starting, 1))

    const { autoPublish, setAutoPublishTestDependencies } = await import('../src/main/modules/ai-manager/autoPublish')
    const { writeJsonFile } = await import('../src/main/lib/storeJson')
    const patches: any[] = []
    setAutoPublishTestDependencies({ updateTask: async (id, patch) => { patches.push([id, patch]) } })
    await writeJsonFile(path.join(getAppPaths().dbDir, 'ai-manager-publish.json'), { schemaVersion: 1, posts: [{ ref: 'viral:x', title: 't', status: 'scheduled', taskId: 't1', scheduleAt: 'old', at: 1 }] })
    await autoPublish.move('t1', 'new')
    assert.deepEqual([patches, (await autoPublish.find('t1'))?.scheduleAt, (await autoPublish.find('viral:x'))?.taskId], [[['t1', { scheduleAt: 'new' }]], 'new', 't1'])
    await assert.rejects(() => autoPublish.move('nope', 'new'), /不在自动发布/)
    // 自动发布：正在交的不碰，说不准的停下、不重发
    let sent = 0
    const taskRow: any = { id: 't1', state: 'uploading', sourceRef: 'viral:x', connectionUid: 'u1', productId: '1', scheduleAt: new Date(Date.now() + 10 * 60_000).toISOString(), sourceVideoPath: clip, createdAt: 1, updatedAt: 1 }
    await writeJsonFile(path.join(getAppPaths().dbDir, 'ai-manager-publish.json'), { schemaVersion: 1, posts: [{ ref: 'viral:x', title: 't', status: 'scheduled', taskId: 't1', uid: 'u1', scheduleAt: taskRow.scheduleAt, at: 1 }] })
    setAutoPublishTestDependencies({ syncInbox: async () => undefined, records: async () => [{ ref: 'viral:x', line: 'clone', decision: 'approved', firstSeenAt: 1, decidedAt: 2 } as any], kinds: async () => new Map(), content: async () => null, tasks: async () => [taskRow], accounts: async () => [], inShowcase: async () => true, media: async () => ({ hasAudio: true, durationSec: 5 }), warmMusic: async () => undefined, submit: async () => { sent += 1; return undefined } })
    const cfg = { mode: 'approved' as const, accounts: [{ uid: 'u1', name: '号' }], perDay: 5, since: 1 }
    await autoPublish.tick(cfg, 'VN'); assert.deepEqual([(await autoPublish.find('viral:x'))?.status, sent], ['scheduled', 0])
    taskRow.state = 'result_unknown'; await autoPublish.tick(cfg, 'VN'); assert.deepEqual([(await autoPublish.find('viral:x'))?.status, sent], ['failed', 0]); assert.match((await autoPublish.find('viral:x'))!.reason!, /别直接重发/)
    console.log('tiktok-publisher-submit smoke ok')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
