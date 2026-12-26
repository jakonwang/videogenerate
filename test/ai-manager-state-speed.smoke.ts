/**
 * 店长状态不卡主线程：投放汇总在后台线程算（数和原来一样）；几处同时读只算一次；一改就作废；
 * 做决定的一律等最新的，不用界面那份可能过期的；侧边栏的件数和整份状态数出来的一样。
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

const DAY = 86_400_000
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const root = mkdtempSync(join(tmpdir(), 'ai-manager-state-speed-'))
process.env.VIDEOGENERATE_DATA_DIR = root
configureAppPathRuntime({ dataDir: root, userDataDir: root })
mkdirSync(join(root, 'db'), { recursive: true })
// 汇率写死，不上网
writeFileSync(join(root, 'db', 'exchange-rates.json'), JSON.stringify({ rates: { VND: { rate: 0.00028, updatedAt: Date.now() }, THB: { rate: 0.2, updatedAt: Date.now() } } }))

const realNow = Date.now
let skew = 0
Date.now = () => realNow() + skew

async function parity() {
  const { configureGmvMaxAuthRuntime } = await import('../src/main/modules/tiktok-gmv-max/authStore')
  const { gmvMaxRepo } = await import('../src/main/modules/tiktok-gmv-max/sqlite')
  const { prepareAdMoney } = await import('../src/main/modules/tiktok-gmv-max/adCurrency')
  const { gmvMaxWorkerClient } = await import('../src/main/modules/tiktok-gmv-max/workerClient')
  const { readAdSummary } = await import('../src/main/modules/ai-manager/heavyReads')
  configureGmvMaxAuthRuntime({ encryptionAvailable: () => false, read: async () => ({}) as never, write: async () => undefined, remove: async () => undefined })
  const now = new Date(2026, 11, 20, 10).getTime()
  for (const [store, currency] of [['s1', 'VND'], ['s2', 'THB']] as const) {
    gmvMaxRepo.saveBinding({ id: `b-${store}`, connectionId: 'c', advertiserId: `adv-${store}`, storeId: store, storeName: store, currency, updatedAt: now } as any)
    for (let day = 1; day <= 19; day += 1) for (const video of ['7100000000000000001', '7100000000000000002']) {
      gmvMaxRepo.saveCreativeMetric({ id: `${store}:${video}:${day}`, campaignId: `cmp-${store}`, storeId: store, creativeId: video, creativeName: '', itemGroupId: `p-${store}`, statDate: `2026-12-${String(day).padStart(2, '0')}`, source: 'x', cost: String(day * 1000.5), grossRevenue: String(day * 3100.25), orders: '2', syncedAt: now, raw: {} } as any)
    }
  }
  for (let day = 1; day <= 19; day += 1) gmvMaxRepo.saveMetric({ id: `m${day}`, campaignId: 'cmp-s2', advertiserId: 'adv-s2', statDate: `2026-12-${String(day).padStart(2, '0')}`, cost: '10.5', grossRevenue: '33.3', syncedAt: now } as any)
  await prepareAdMoney()
  const range = { from: '2026-12-01', to: '2026-12-20' }
  let seen = 0
  try {
    for (const input of [{ kind: 'totals', ...range, now }, { kind: 'profitRows', ...range }, { kind: 'productDaily', ...range }, { kind: 'creativeDaily', ...range }] as const) {
      const here = readAdSummary(input)
      const there = await gmvMaxWorkerClient.call('manager:adSummary', [input])
      assert.deepEqual(there, JSON.parse(JSON.stringify(here)), `${input.kind} 后台线程和主线程算的一样`)
      if (Array.isArray(here)) { assert.ok(here.length); seen += here.length } else assert.ok((here as { gmv: number }).gmv > 0)
    }
    assert.ok(seen > 40)
  } finally { await gmvMaxWorkerClient.close() }
}

async function cacheRules() {
  const { adReads, setAdReadsRunnerForTest } = await import('../src/main/modules/ai-manager/adReads')
  let calls = 0
  let fail = false
  let gate: Promise<void> = Promise.resolve()
  setAdReadsRunnerForTest(async () => { const mine = ++calls; await gate; if (fail) throw new Error('线程没了'); return [{ productId: `v${mine}`, revenue: 1, cost: 1 }] })
  const fresh = async () => (await adReads.profitRows('2026-01-01', '2026-01-02'))[0]?.productId
  const view = { stale: false }
  const shown = async () => (await adReads.profitRows('2026-01-01', '2026-01-02', view))[0]?.productId
  assert.deepEqual(await Promise.all([fresh(), fresh(), shown()]), ['v1', 'v1', 'v1'], '没有旧的都等；同一份只算一次')
  assert.deepEqual([calls, view.stale], [1, false])
  skew += 6 * 60_000
  let open = () => undefined as void
  gate = new Promise((resolve) => { open = resolve })
  assert.equal(await shown(), 'v1', '过期了界面先用上次的，不等')
  assert.equal(view.stale, true)
  let decided = ''
  const deciding = fresh().then((value) => { decided = value! })
  await sleep(20)
  assert.equal(decided, '', '做决定的要等新的')
  open()
  await deciding
  assert.equal(decided, 'v2')
  assert.equal(calls, 2, '和后台那次是同一次')
  // 上次的太旧，界面也等新的
  skew += 11 * 60_000
  view.stale = false
  assert.deepEqual([await shown(), view.stale], ['v3', false])
  // 同步完清掉：清之前开始算的不能再存进来
  skew += 6 * 60_000
  gate = new Promise((resolve) => { open = resolve })
  const old = fresh()
  adReads.clear()
  const next = fresh()
  open()
  assert.deepEqual([await old, await next, await fresh()], ['v4', 'v5', 'v5'])
  // 线程没了：在当前线程算（库里没这几天的数）
  skew += 6 * 60_000
  fail = true
  assert.equal(await fresh(), undefined)
  const before = calls
  skew += 30_000
  adReads.clear()
  await fresh()
  assert.equal(calls, before, '刚坏过，一分钟内不再去叫线程')
  setAdReadsRunnerForTest(null)
}

async function managerState() {
  const { aiManager, setAiManagerTestDependencies, setAiManagerStateCacheForTest } = await import('../src/main/modules/ai-manager/service')
  const { invalidateCreatorReport } = await import('../src/main/modules/ai-manager/service')
  let now = new Date(2026, 11, 2, 10).getTime()
  let gate: Promise<void> | null = null
  let gmv = 1000
  const reads: Array<{ name: string; view: boolean }> = []
  const names = { today: '2026-12-01' }
  const log = (name: string, view?: unknown) => { reads.push({ name, view: Boolean(view) }) }
  setAiManagerTestDependencies({
    now: () => now,
    autopilotSettings: async () => ({ enabled: true, hour: 9, maxTasksPerDay: 2, mode: 'suggest', includePublish: false }) as any,
    autopilotProposals: async () => ['stop_loss', 'replenish', 'more_content'].map((kind, index) => ({ id: kind, kind, productId: `p${index}`, productName: `商品${index}`, creativeId: `710000000000000000${index}`, title: `${kind} 标题`, reason: '理由', action: kind === 'stop_loss' ? { type: 'route', route: '/x' } : { type: 'plan', source: 'creative' }, status: 'pending' })) as any,
    gmv: () => ({ recommendations: [], campaigns: [] }),
    adTotals: async (_from, _to, _now, view) => { log('adTotals', view); if (gate) await gate; return { gmv, cost: 100, adSource: 'campaign', dataThrough: names.today, currency: 'VND', recent: { gmv: 1, cost: 1, from: '2026-11-25', to: '2026-12-01' }, adIssue: null } },
    profitRows: async (_from, _to, view) => { log('profitRows', view); return [] },
    productDaily: async (_from, _to, view) => { log('productDaily', view); return [] },
    creativeDaily: async (_from, _to, view) => { log('creativeDaily', view); return [] },
    margins: () => new Map(),
    adConnection: () => 'none', adSyncedAt: () => now, syncToday: async () => undefined, gmvAlerts: () => [],
    productNames: async () => new Map(), localProducts: async () => new Map(), productImages: () => new Map(),
    researchPicks: async () => [], publishDrafts: async () => [], cloneReferences: async () => [], productCategories: async () => new Map(),
    ownVideos: async () => null, reviewPending: async () => 0, publishTasks: async () => [], todaySpend: async () => 5,
    creatorCandidates: async () => [], topFixes: async () => undefined, newStyles: async () => null, viralWorks: async () => [],
    productionWaiting: async () => new Map(), isViralProduct: async () => false, closedGoods: async () => '',
    waitingOrders: async () => ({ shops: [], stale: [] }), complete: async () => { throw new Error('不用大模型') },
  } as any)
  const count = () => reads.filter((item) => item.name === 'adTotals').length
  const pendingOf = (state: { pending: Array<{ status: string }> }) => state.pending.filter((item) => item.status === 'pending').length

  // 做决定的：看店、巡检、快照、Claude 看全店、出片，都不能走界面那种读法
  reads.length = 0
  await aiManager.run('manual')
  await aiManager.saveSettings({ mode: 'auto' })
  await aiManager.run('manual')
  await aiManager.patrol(now)
  await aiManager.creatorsHourly(now)
  await aiManager.snapshot()
  await aiManager.glance()
  await aiManager.resumeTool('variants')
  await aiManager.review(now)
  assert.ok(reads.length > 10 && new Set(reads.map((item) => item.name)).size >= 3)
  assert.deepEqual(reads.filter((item) => item.view), [], '做决定的都等最新的')
  await aiManager.saveSettings({ mode: 'suggest' })
  await aiManager.run('manual')

  // 件数一样：没到期、处理掉一条、过期之后
  reads.length = 0
  await aiManager.state()
  assert.ok(reads.length && reads.every((item) => item.view), '界面用的可以先拿上次的')
  await aiManager.state({ fresh: true })
  assert.ok(reads.some((item) => !item.view))
  reads.length = 0
  const total = await aiManager.pendingCount()
  assert.equal(reads.length, 0, '只数件数不读投放')
  assert.ok(total >= 2)
  assert.equal(pendingOf(await aiManager.state()), total)

  // 几处同时读只算一次；短时间内再读用同一份
  setAiManagerStateCacheForTest(2_000)
  await aiManager.state()
  await aiManager.clearChat()
  reads.length = 0
  const same = await Promise.all([aiManager.state(), aiManager.state(), aiManager.state()])
  assert.equal(count(), 1)
  assert.ok(same[0] === same[1] && same[1] === same[2])
  assert.equal(await aiManager.state(), same[0])
  assert.equal(count(), 1)
  skew += 2_500
  await aiManager.state()
  assert.equal(count(), 2, '过了两秒重新算')

  // 一改就作废
  const first = (await aiManager.state()).pending.find((item) => item.status === 'pending')!
  await aiManager.skip(first.id)
  let state = await aiManager.state()
  assert.ok(!state.pending.some((item) => item.id === first.id))
  assert.equal(pendingOf(state), total - 1)
  assert.equal(await aiManager.pendingCount(), total - 1)
  await aiManager.saveSettings({ hour: 7 })
  assert.equal((await aiManager.state()).settings.hour, 7)
  const reminder = state.pending.find((item) => item.status === 'pending')!
  await aiManager.approve(reminder.id)
  assert.ok(!(await aiManager.state()).pending.some((item) => item.id === reminder.id && item.status === 'pending'))
  const cached = await aiManager.state()
  invalidateCreatorReport()
  assert.notEqual(await aiManager.state(), cached, '达人那边变了也作废')
  const running = aiManager.run('manual')
  assert.equal((await aiManager.state()).running, true)
  await running
  assert.equal((await aiManager.state()).running, false, '看完店马上是看完的样子')

  // 正在算的时候改了：之后来读的不能拿改之前开始算的那份
  await aiManager.clearChat()
  let open = () => undefined as void
  gate = new Promise((resolve) => { open = resolve })
  reads.length = 0
  const slow = aiManager.state()
  while (!count()) await sleep(5)
  gmv = 2000
  await aiManager.saveSettings({ hour: 11 })
  const after = aiManager.state()
  while (count() < 2) await sleep(5)
  open(); gate = null
  await slow
  assert.equal((await after).settings.hour, 11)
  assert.equal((await after).stats.adGmv, 2000)
  assert.equal((await aiManager.state()).settings.hour, 11)

  // 过期的：两边都不再算待批
  now += 3 * DAY
  names.today = '2026-12-04'
  assert.equal(await aiManager.pendingCount(), 0)
  assert.equal(pendingOf(await aiManager.state()), 0)
}

async function main() {
  try {
    await parity()
    await cacheRules()
    await managerState()
  } finally {
    const { closeGmvMaxSqlite } = await import('../src/main/modules/tiktok-gmv-max/sqlite')
    closeGmvMaxSqlite()
    await sleep(100)
    // 别的库可能还占着，删不掉就留给测试入口清
    try { rmSync(root, { recursive: true, force: true, maxRetries: 3 }) } catch { /* 同上 */ }
  }
  console.log('ai-manager-state-speed smoke ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
