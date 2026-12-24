/**
 * 搬家：同一时间只有一台在干活。真的云端同步服务（内存库）+ 假时间，不联网。
 * 运行：npm test -- moving-duty
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCloudDb } from '../services/cloud/src/db'
import { createSyncService } from '../services/cloud/src/sync'
import { createDuty, OffDutyError, type TakeOverInput, type TakeOverStatus } from '../src/main/modules/moving/duty'
import { configureAppPathRuntime, getAppPaths } from '../src/main/lib/paths'
import { DUTY_COLLECTION } from '../src/shared/moving'

const root = mkdtempSync(join(tmpdir(), 'vg-duty-'))
const DAY = 86_400_000
const START = Date.UTC(2026, 11, 24)
let clock = START
let timers: Array<{ at: number; resolve: () => void }> = []
const flush = async () => { for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setImmediate(resolve)) }
/** 假时间往前走，路上到点的都叫醒 */
async function pass(ms: number) {
  const until = clock + ms
  await flush()
  for (;;) {
    const next = timers.filter((item) => item.at <= until).sort((a, b) => a.at - b.at)[0]
    if (!next) break
    timers = timers.filter((item) => item !== next)
    clock = next.at
    next.resolve()
    await flush()
  }
  clock = until
}

let made = 0
function newCloud() {
  const db = openCloudDb(':memory:')
  db.exec('PRAGMA foreign_keys = OFF')
  const sync = createSyncService({ db, dataDir: root, quotaBytes: 1e6, now: () => clock })
  return { sync, rows: () => new Map(sync.pull('u', { collections: DUTY_COLLECTION }).changes.map((item) => [item.id, item.data as any])) }
}
type Cloud = ReturnType<typeof newCloud>

function computer(cloud: Cloud, name: string, skew = 0) {
  const file = join(root, `${name}-${made += 1}.json`)
  const pc = { name, file, online: true, loggedIn: true, canWrite: true, sending: 0, calls: 0, reads: [] as string[], beforePush: null as null | (() => Promise<void>), duty: null as unknown as ReturnType<typeof createDuty>, reboot: () => {} }
  const net = <T,>(work: () => T) => async () => {
    pc.calls += 1
    if (!pc.online) throw Object.assign(new Error('fetch failed'), { code: 'NETWORK' })
    return work()
  }
  // 重开软件：内存里的都没了，文件还在
  pc.reboot = () => {
    pc.duty = createDuty({
      file: () => file,
      name: () => name,
      now: () => clock + skew,
      sleep: (ms) => new Promise((resolve) => { timers.push({ at: clock + ms, resolve }) }),
      sending: () => pc.sending,
      session: () => {
        pc.reads.push('session')
        return pc.loggedIn ? { canWrite: pc.canWrite, client: { sync: {
          pull: (since, collections) => net(() => cloud.sync.pull('u', { since, collections: collections?.join(',') }))(),
          push: async (changes) => { await pc.beforePush?.(); return net(() => cloud.sync.push('u', { changes }))() },
        } } } : null
      },
    })
  }
  pc.reboot()
  return pc
}
type PC = ReturnType<typeof computer>

function take(pc: PC, input: TakeOverInput = {}) {
  const seen = { status: null as TakeOverStatus | null, done: 0, failed: '', claimed: false, error: '' }
  void pc.duty.startTakeOver({ ...input, onStatus: (status) => { seen.status = status }, onDone: () => { seen.done += 1 }, onFailed: (message) => { seen.failed = message } })
    .then(() => { seen.claimed = true }, (error) => { seen.error = error.message })
  return seen
}
const roleOf = async (pc: PC) => (await pc.duty.readDuty())?.role
const boot = async (pc: PC) => { pc.reboot(); const done = pc.duty.decideBoot(); await flush(); return done }

/** 老电脑在干活，新电脑刚恢复好 */
async function pair(oldSkew = 0, newSkew = 0) {
  const cloud = newCloud()
  const a = computer(cloud, '老电脑', oldSkew)
  const b = computer(cloud, '新电脑', newSkew)
  await a.duty.writeDuty({ lineage: 'L', role: 'active' })
  await b.duty.writeDuty({ lineage: 'L', role: 'standby', reason: 'restored' })
  assert.deepEqual(await boot(a), { kind: 'run' })
  assert.deepEqual(await boot(b), { kind: 'standby' })
  assert.equal(await b.duty.announceStandby(), true)
  return { cloud, a, b }
}

async function unarmed() {
  const pc = computer(newCloud(), '普通')
  assert.equal(await pc.duty.readDuty(), null)
  assert.deepEqual(await pc.duty.decideBoot(), { kind: 'run' })
  await pc.duty.assertOnDuty()
  assert.equal(await pc.duty.announceStandby(), true)
  assert.equal(await pc.duty.currentHolder(), undefined)
  pc.duty.startDutyWatch({ onLost: () => assert.fail('没打过包不该交接') })
  await pass(DAY)
  await assert.rejects(pc.duty.startTakeOver())
  assert.equal(existsSync(pc.file), false)
  await pc.duty.writeDuty({ job: { kind: 'pack', dest: 'x', startedAt: 1 } })
  assert.equal((await pc.duty.readDuty())?.role, 'active')
  await pc.duty.writeDuty({ job: undefined })
  assert.equal('job' in (await pc.duty.readDuty())!, false)
  assert.deepEqual(await pc.duty.decideBoot(), { kind: 'run' })
  await pc.duty.assertOnDuty()
  assert.deepEqual([pc.calls, pc.reads.length], [0, 0], '没打过包一次都不联网')
}

async function broken() {
  const pc = computer(newCloud(), '坏了')
  const { installId } = await pc.duty.writeDuty({ lineage: 'L' })
  writeFileSync(pc.file, '\0\0\0')
  assert.deepEqual([(await pc.duty.readDuty())?.installId, (await pc.duty.readDuty())?.lineage], [installId, 'L'], '主文件坏了看备份')
  writeFileSync(`${pc.file}.bak`, '')
  assert.equal((await pc.duty.decideBoot()).kind, 'checking')
  await assert.rejects(pc.duty.assertOnDuty(), OffDutyError)
  await pc.duty.writeDuty({ role: 'active' })
  await pc.duty.assertOnDuty()
}

async function handover(oldSkew: number, newSkew: number) {
  const { cloud, a, b } = await pair(oldSkew, newSkew)
  const lost: string[] = []
  a.duty.startDutyWatch({ onLost: (name) => lost.push(name) })
  await pass(65_000)
  await a.duty.assertOnDuty()
  await assert.rejects(b.duty.assertOnDuty(), OffDutyError, '待命的不发')
  const seen = take(b)
  await flush()
  assert.equal(seen.claimed, true)
  assert.equal(seen.status?.holderName, '老电脑')
  await pass(25_000)
  assert.deepEqual([lost, await roleOf(a)], [['新电脑'], 'standby'])
  await pass(15_000)
  assert.equal(seen.done, 0, '老电脑还没重启进待命，不能开工')
  await assert.rejects(a.duty.assertOnDuty(), /已经交接给「新电脑」/)
  assert.deepEqual(await boot(a), { kind: 'standby' })
  assert.equal(await a.duty.announceStandby(), true)
  await pass(9_000)
  assert.deepEqual([seen.done, await roleOf(b), (await b.duty.readDuty())?.reason], [1, 'active', undefined])
  assert.deepEqual(await boot(b), { kind: 'run' })
  assert.equal(cloud.rows().get('L').name, '新电脑')

  // 再搬回去：b 以前写过的待命比它开工早，不能当成现在停了
  const back = take(a)
  await pass(20_000)
  assert.equal(back.done, 0)
  assert.equal(back.status?.holderName, '新电脑')
  assert.deepEqual(await boot(b), { kind: 'standby' })
  await b.duty.announceStandby()
  await pass(9_000)
  assert.deepEqual([back.done, await roleOf(a), await roleOf(b)], [1, 'active', 'standby'])
}

async function forced() {
  const { a, b } = await pair()
  a.online = false
  const seen = take(b)
  await pass(60_000)
  assert.equal(seen.status?.canForce, false)
  await pass(35_000)
  assert.equal(seen.status?.canForce, true)
  const again = take(b, { force: true })
  await pass(4_000)
  assert.deepEqual([seen.done, again.done, await roleOf(b)], [0, 1, 'active'], '接过原来那次等待，只做一次')
  assert.equal((await boot(a)).kind, 'checking', '连不上就先问')
  a.online = true
  assert.deepEqual(await boot(a), { kind: 'standby' })
  assert.deepEqual([(await a.duty.readDuty())?.reason, (await a.duty.readDuty())?.takenBy], ['taken', '新电脑'])
  assert.deepEqual(await boot(b), { kind: 'run' })
}

async function resumed() {
  const { a, b } = await pair()
  take(b)
  await pass(6_000)
  // 等到一半关了软件再点：还得等老电脑，不能因为云端已经写着自己就直接开工
  await boot(b)
  await b.duty.announceStandby()
  const seen = take(b)
  await pass(30_000)
  assert.deepEqual([seen.done, seen.status?.holderName], [0, '老电脑'])
  await b.duty.cancelTakeOver()
  assert.deepEqual([seen.done, seen.failed, await roleOf(b)], [0, '', 'standby'])
  assert.deepEqual(await boot(a), { kind: 'standby' })
  await a.duty.announceStandby()
  const last = take(b)
  await pass(9_000)
  assert.equal(last.done, 1)
}

/** 老电脑已经待命，b、c 同时点接手；late：b 看完云端、写之前卡了多久 */
async function race(late: number, skewB = 0, skewC = 0) {
  const cloud = newCloud()
  const [a, b, c] = [computer(cloud, 'a'), computer(cloud, 'b', skewB), computer(cloud, 'c', skewC)]
  await a.duty.writeDuty({ lineage: 'L' })
  await boot(a)
  for (const pc of [a, b, c]) {
    await pc.duty.writeDuty({ lineage: 'L', role: 'standby' })
    await pc.duty.announceStandby()
  }
  let slow = true
  b.beforePush = async () => { if (slow) { slow = false; await new Promise<void>((resolve) => timers.push({ at: clock + late, resolve })) } }
  const lost: string[] = []
  const seen = [take(b), take(c)]
  await pass(3_500)
  // 已经开工的那台有值守；被接手后重启进待命
  for (const pc of [b, c]) if (await roleOf(pc) === 'active') pc.duty.startDutyWatch({ onLost: (name) => { lost.push(name); void (async () => { pc.reboot(); await pc.duty.announceStandby() })() } })
  for (let i = 0; i < 80; i += 1) {
    await pass(500)
    assert.ok([await roleOf(b), await roleOf(c)].filter((role) => role === 'active').length <= 1, '不能两台都在干活')
  }
  assert.equal([await roleOf(b), await roleOf(c)].filter((role) => role === 'active').length, 1, `late ${late}`)
  const winner = await roleOf(b) === 'active' ? 'b' : 'c'
  assert.equal(cloud.rows().get('L').name, winner)
  assert.ok(seen.some((item) => item.failed || item.error) || lost.length === 1)
}

async function bootChecks() {
  const { cloud, a } = await pair()
  a.online = false
  const offline = await boot(a)
  assert.equal(offline.kind, 'checking')
  assert.match((offline as { message: string }).message, /连不上云端/)
  a.online = true
  a.loggedIn = false
  assert.match((await boot(a) as { message: string }).message, /登录/)
  a.loggedIn = true
  // 网特别慢：10 秒就放手去问用户
  a.reboot()
  a.beforePush = () => new Promise(() => {})
  let decided = ''
  void a.duty.decideBoot().then((value) => { decided = value.kind })
  await pass(9_000)
  assert.equal(decided, '')
  await pass(2_000)
  assert.equal(decided, 'checking')
  // 会员到期：接手要说清楚原因，云端不动
  const c = computer(cloud, 'c')
  await c.duty.writeDuty({ lineage: 'L', role: 'standby' })
  c.canWrite = false
  await assert.rejects(c.duty.startTakeOver(), /会员已到期/)
  assert.equal(cloud.rows().get('L').name, '老电脑')
  assert.deepEqual(await c.duty.currentHolder(), cloud.rows().get('L'))
}

async function guard() {
  const { a, b } = await pair()
  const before = a.calls
  await pass(80_000)
  await a.duty.assertOnDuty()
  assert.equal(a.calls, before, '刚确认过的不再问')
  await pass(20_000)
  await a.duty.assertOnDuty()
  assert.equal(a.calls, before + 1)
  a.online = false
  await pass(9 * 60_000)
  await a.duty.assertOnDuty()
  await pass(2 * 60_000)
  await assert.rejects(a.duty.assertOnDuty(), (error: Error) => error instanceof OffDutyError && /连不上云端/.test(error.message))
  a.online = true
  await a.duty.assertOnDuty()
  take(b)
  await pass(100_000)
  await assert.rejects(a.duty.assertOnDuty(), /已经交接给「新电脑」，不再发出/)
}

async function lostWhilePublishing() {
  for (const [finishAfter, expected] of [[30_000, 30_000], [Infinity, 120_000]]) {
    const { a, b } = await pair()
    const lost: string[] = []
    const watch = a.duty.startDutyWatch({ onLost: (name) => lost.push(name) })
    await flush()
    a.sending = 1
    take(b)
    await flush()
    await watch.checkNow()
    await assert.rejects(a.duty.assertOnDuty(), OffDutyError, '正在交的等它，新的不再发')
    await pass(expected - 2_000)
    assert.deepEqual([lost, await roleOf(a)], [[], 'active'])
    if (finishAfter !== Infinity) a.sending = 0
    await pass(5_000)
    assert.deepEqual([lost, await roleOf(a)], [['新电脑'], 'standby'])
    await pass(60_000)
    assert.equal(lost.length, 1)
  }
}

/** 发布口：不归这台发时任务放回原样，不记失败，也不碰平台 */
async function publishStaysRetryable() {
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  await mkdir(getAppPaths().dbDir, { recursive: true })
  const { creatokPublisherService: publisher, setPublisherTestClient } = await import('../src/main/modules/tiktok-publisher/service')
  const { creatokPublisherRepo: repo } = await import('../src/main/modules/tiktok-publisher/repo')
  const real = await import('../src/main/modules/moving/duty')
  const clip = join(root, 'v.mp4')
  writeFileSync(clip, 'x')
  let submits = 0
  let uploaded = async () => {}
  setPublisherTestClient({ asset: async () => { await uploaded(); return { data: { asset: { object_key: 'k', file_size: 1, file_name: 'v.mp4', content_type: 'video/mp4' } } } }, prepareVideo: async () => ({ file_id: 'f' }), submit: async () => { submits += 1; return { job_id: 'j' } } })
  const add = (id: string) => repo.upsert({ id, sourceVideoPath: clip, connectionUid: 'u1', productId: '1', productTitle: 'Bông tai A-1', videoTitle: 'v', scheduleAt: new Date(Date.now() + 3_600_000).toISOString(), operationId: id, idempotencyKey: id, state: 'ready', createdAt: 1, updatedAt: 1 })
  await add('one')
  await add('two')
  // 传到一半被接手
  uploaded = async () => { await real.writeDuty({ lineage: 'L', role: 'standby', reason: 'taken', takenBy: '新电脑' }) }
  await assert.rejects(publisher.submit(['one', 'two']), /已经交接给「新电脑」/)
  await assert.rejects(publisher.submit(['two']), OffDutyError)
  assert.deepEqual([(await repo.get('one'))?.state, (await repo.get('one'))?.error, (await repo.get('two'))?.state, submits], ['ready', undefined, 'ready', 0])
  assert.ok(existsSync(join(root, 'duty.json')) && readFileSync(join(root, 'duty.json.bak'), 'utf8').includes('taken'))
  uploaded = async () => {}
  await real.writeDuty({ lineage: undefined, role: 'active' })
  await publisher.submit(['one'])
  assert.deepEqual([(await repo.get('one'))?.state, submits], ['published', 1], '接着能发')
}

/** 投放、达人：拦下时没动过平台，建议和名单都还在原样，回来接着能做 */
async function adsAndCreatorsStayPut() {
  const real = await import('../src/main/modules/moving/duty')
  const { gmvMaxRepo } = await import('../src/main/modules/tiktok-gmv-max/sqlite')
  const { gmvMaxMcpClient } = await import('../src/main/modules/tiktok-gmv-max/mcpClient')
  const { gmvMaxService } = await import('../src/main/modules/tiktok-gmv-max/service')
  const { configureGmvMaxHost } = await import('../src/main/modules/tiktok-gmv-max/hostBridge')
  const now = Date.now()
  let touched = 0
  Object.assign(gmvMaxMcpClient, { connect: async () => { touched += 1; throw new Error('碰了平台') }, call: async () => { touched += 1; throw new Error('碰了平台') } })
  configureGmvMaxHost({ createCloneDraft: async () => ({ projectId: '' }), getModelCredentials: async () => ({}) as any, assertOnDuty: real.assertOnDuty })
  gmvMaxRepo.saveCampaign({ id: 'c', bindingId: 'b', advertiserId: 'a', storeId: 's', name: 'c', campaignType: 'PRODUCT', operationStatus: 'ENABLE', budget: '100', roasBid: '5', promotionDaysEnabled: false, lastSyncedAt: now, raw: {} } as any)
  gmvMaxRepo.saveRecommendation({ id: 'r', campaignId: 'c', bindingId: 'b', kind: 'scale_up', actionType: 'roi', status: 'pending', risk: 'low', preset: 'roi_guard', currentBudget: '100', proposedBudget: '100', currentRoasBid: '5', proposedRoasBid: '4.5', reason: 'x', evidence: {}, reversible: true, shadow: false, autoExecutable: false, idempotencyKey: 'r', createdAt: now, updatedAt: now } as any)
  await real.writeDuty({ lineage: 'L', role: 'standby', reason: 'taken', takenBy: '新电脑' })
  await assert.rejects(gmvMaxService.approveRecommendation('r'), OffDutyError)
  assert.deepEqual([gmvMaxRepo.getRecommendation('r')?.status, gmvMaxRepo.listActionLocks().length, touched], ['approved', 0, 0])
  gmvMaxRepo.savePortfolioPlan({ id: 'p', storeId: 's', analyzedAt: now, status: 'proposed', donorCampaignId: 'c', receiverCampaignId: 'c', createdAt: now, updatedAt: now } as any)
  await assert.rejects(gmvMaxService.approvePortfolioPlan('p'), OffDutyError)
  assert.equal(gmvMaxRepo.getPortfolioPlan('p')?.status, 'proposed')

  const { creatorOutreachService: outreach, setOutreachDepsForTest } = await import('../src/main/modules/creator-outreach/service')
  const sent: string[] = []
  const shop = { id: 'shop', name: 'S', region: 'VN', shopId: '7', loginState: 'valid' } as any
  setOutreachDepsForTest({ random: () => 0, shops: () => [shop], page: async () => ({ api: async () => ({}), sendMessage: async (id: string) => { sent.push(id) }, close() {} }) as any, release: () => undefined, drop: () => undefined, markLogin: () => undefined })
  outreach.saveSettings({ messageGapSeconds: 8, jitterSeconds: 0 })
  const realSetTimeout = global.setTimeout
  ;(global as any).setTimeout = (fn: () => void, ms?: number) => realSetTimeout(fn, Math.min(Number(ms) || 0, 5))
  try {
    const task = outreach.create({ shopId: shop.id, kind: 'message', creators: [{ creatorId: '1001', handle: 'h', nickname: 'N' }], name: 'm', message: 'hi {name}', products: [] } as any)
    await new Promise((resolve) => realSetTimeout(resolve, 150))
    const { counts, status } = outreach.detail(task.id).task
    assert.deepEqual([sent.length, counts.failed, counts.done, status], [0, 0, 0, 'running'])
    await real.writeDuty({ lineage: undefined, role: 'active' })
    for (let i = 0; i < 100 && !sent.length; i += 1) await new Promise((resolve) => realSetTimeout(resolve, 20))
    assert.deepEqual(sent, ['1001'], '回来后自己接着发')
  } finally { global.setTimeout = realSetTimeout }
}

async function main() {
  globalThis.fetch = async () => { throw new Error('测试里不许联网') }
  const cases: Array<[string, () => Promise<unknown>]> = [
    ['没打过包', unarmed], ['记录坏了', broken], ['交接', () => handover(0, 0)],
    ['老电脑快一天', () => handover(DAY, 0)], ['老电脑慢一天', () => handover(-DAY, 0)], ['两边差两天', () => handover(DAY, -DAY)],
    ['强制接手', forced], ['接手到一半重开', resumed],
    ['同时接手', () => race(0)], ['慢 2 秒', () => race(2_000)], ['慢 5 秒', () => race(5_000)],
    ['同时接手 钟快', () => race(1_000, DAY, 0)], ['同时接手 钟慢', () => race(1_000, -DAY, 0)], ['慢 5 秒 钟慢', () => race(5_000, -DAY, 0)],
    ['打开时', bootChecks], ['发出前确认', guard], ['正在发布时被接手', lostWhilePublishing], ['发布口', publishStaysRetryable], ['投放和达人', adsAndCreatorsStayPut],
  ]
  for (const [name, run] of cases) {
    timers = []
    clock = START
    await run().catch((error) => { console.error(`没过：${name}`); throw error })
    console.log(`ok ${name}`)
  }
}

main().then(() => { console.log('moving-duty smoke ok'); process.exit(0) }, (error) => { console.error(error); process.exit(1) })
