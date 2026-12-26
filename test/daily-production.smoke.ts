/** 每天出片：平均分、总数封顶、重启不重复、各种先停、参考不重复、补素材一起计数。任务、下载、平台都是假的。 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { PRODUCT_PER_DAY, allocateProduction, kindOfTitle, normalizeDailyProduction, productionTries, productShare, referenceIdOf } from '../src/shared/dailyProduction'
import type { ProductionContext, ProductionProduct, ProductionReference, ProductionWork } from '../src/main/modules/ai-manager/dailyProduction'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const start = new Date(2026, 11, 23, 0, 30).getTime()

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-production-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const { aiManager, setAiManagerTestDependencies } = await import('../src/main/modules/ai-manager/service')
    const production = await import('../src/main/modules/ai-manager/dailyProduction')
    const { badFor, dailyProduction, isApprovedSample, isLosing, mergeWorks, perClipOf, planProduction, productionHold, referenceHistory, referencesFor, resetDailyProductionForTest, setDailyProductionTestDependencies, unsuitableReferences } = production
    const { buildReferences, lessonsFrom } = await import('../src/main/modules/ai-manager/productionSources')

    let now = start
    let works: ProductionWork[] = []
    let toReview = 0
    let freeBytes = 100 * 1024 ** 3
    let downloads: string[] = []
    let downloadError: ((id: string) => string | undefined) = () => undefined
    let parallelSet = 0
    let unsized = ['1', '2']
    let sampled: string[] = []
    let vets: Record<string, any> = {}
    let serial = 0
    let slow: Promise<void> | null = null
    const product = (id: string, more: Partial<ProductionProduct> = {}): ProductionProduct => ({ id, name: `A-${id}`, kind: 'earring', hasImage: true, tiktokIds: [`t${id}`], ...more })
    const reference = (n: number, productId: string, orders: number): ProductionReference => ({ creativeId: String(7_000_000_000_000 + n), productId, kind: 'earring', source: 'ad', orders, roi: 4, why: `近 30 天投放出了 ${orders} 单、ROI 4` })
    let products = ['1', '2', '3', '4'].map((id) => product(id))
    let references = Array.from({ length: 40 }, (_, n) => reference(n, String((n % 3) + 1), 100 - n))
    let stock = new Map<string, number>()
    let results: any[] = []
    let waiting = { pending: 0, waiting: 0, stuck: 0 }
    const kinds = normalizeDailyProduction({}).kinds
    const open = (productId: string, creativeId?: string): ProductionWork => {
      const work: ProductionWork = { ref: `viral:j${serial += 1}`, productId, creativeId, at: now, status: 'running', images: 0, videos: 0 }
      works.push(work)
      return work
    }
    const finish = (status: 'done' | 'failed', error?: string) => {
      for (const work of works) if (work.status === 'running') Object.assign(work, { status, error, endedAt: now + 15 * 60_000, images: 8, videos: 7, singleTake: true })
    }
    const fakeProduction = (over: object = {}) => setDailyProductionTestDependencies({
      works: async () => ({ works: structuredClone(works), inFlight: works.filter((item) => item.status === 'running').length }),
      products: async () => products, stock: async () => stock, references: async () => references, results: async () => results, stockToPublish: async () => waiting, toReview: async () => toReview, freeBytes: async () => freeBytes,
      download: async (id) => { downloads.push(id); if (slow) await slow; const error = downloadError(id); if (error) throw new Error(error); return `C:/fake/${id}.mp4` },
      start: async (input) => { return { projectId: open(input.productId, input.sourceRef.split(':')[1]).ref } },
      setParallel: async (count) => { parallelSet = count }, publishCapacity: async () => 12, unsized: async (ids) => ids.filter((id) => unsized.includes(id)), sampled: async () => sampled, vets: async () => vets, ...over,
    })
    fakeProduction()
    let variants: any[] = []
    let adDays: any[] = []
    setAiManagerTestDependencies({
      now: () => now, autopilotProposals: async () => variants, gmv: () => ({ recommendations: [], campaigns: [] }), gmvAlerts: () => [], topFixes: async () => undefined as any,
      adTotals: () => ({ gmv: 0, cost: 0, adSource: 'campaign', dataThrough: '2026-12-22', currency: 'VND', recent: null, adIssue: null }),
      adConnection: () => 'none', adSyncedAt: () => now, todaySpend: async () => null, adRange: () => ({ gmv: 0, cost: 0, currency: 'VND' }),
      productDaily: () => adDays, creativeDaily: () => [], margins: (ids) => new Map(ids.map((id) => [id, { marginRate: 0.5 }])), productNames: async () => new Map(), localProducts: async () => new Map(), productImages: () => new Map(),
      isViralProduct: async () => true, startViralVariant: async (proposal: any) => ({ projectId: open(proposal.productId, proposal.creativeId).ref }),
      cloneStatus: async (ref) => { const work = works.find((item) => item.ref === ref); return { status: work ? (work.status === 'removed' ? 'failed' : work.status) : 'failed', error: work?.error, shotReports: [] } },
      reviewPending: async () => toReview, publishTasks: async () => [], publishDrafts: async () => [], researchPicks: async () => [], cloneReferences: async () => [], productCategories: async () => new Map(), ownVideos: async () => null,
    })
    const todays = () => works.filter((item) => new Date(item.at).toDateString() === new Date(now).toDateString())
    const perProduct = () => products.map((item) => todays().filter((work) => work.productId === item.id).length)

    /* ---------- 设置：打开时抬高每月上限，手机上改不了 */
    assert.equal((await aiManager.saveSettings({ enabled: true, mode: 'auto', useAi: false, areas: { creators: false } as any })).production.enabled, false)
    assert.equal(await aiManager.produce(), 0, '没打开什么都不做')
    assert.equal(works.length, 0)
    let settings = await aiManager.saveSettings({ production: { enabled: true, perDay: 10, parallel: 2 } as any })
    assert.equal(settings.goals.monthlyTaskCap, 310)
    assert.equal(parallelSet, 2)
    await aiManager.applyDecision({ kind: 'saveSettings', patch: { production: { enabled: true, perDay: 200, parallel: 6, productIds: [] }, caps: { ads: { maxDailySpend: 9 } } } } as any)
    settings = await aiManager.settings()
    assert.equal(settings.production.perDay, 10, '手机排队的改动碰不到出片')
    assert.equal(settings.caps.ads.maxDailySpend, 0)
    settings = await aiManager.saveSettings({ goals: { monthlyTaskCap: 500 } as any })
    assert.equal((await aiManager.saveSettings({ production: { perDay: 10 } as any })).goals.monthlyTaskCap, 500, '不调低')

    /* ---------- 平均分、同时做几条、总数封顶、重启不重复 */
    products = ['1', '2', '3', '4', '5', '6'].map((id) => product(id))
    assert.equal(await aiManager.produce(), 3, '同时做 2 条，多备 1 条')
    assert.equal(await aiManager.produce(), 0, '还在做，不补')
    setAiManagerRestart()
    assert.equal(await aiManager.produce(), 0, '关掉再打开也不重复开')
    const both = await Promise.all([aiManager.produce(), aiManager.produce()])
    assert.deepEqual(both, [0, 0])
    for (let round = 0; round < 12; round += 1) {
      finish('done')
      now += 20 * 60_000
      setAiManagerRestart()
      await aiManager.produce()
    }
    finish('done')
    assert.equal(todays().length, 10, '到今天的总数就停')
    assert.deepEqual([...perProduct()].sort(), [1, 1, 2, 2, 2, 2], '平均分给 6 款')
    for (const id of ['1', '2', '3', '4']) {
      const used = works.filter((item) => item.productId === id).map((item) => item.creativeId)
      assert.equal(new Set(used).size, used.length, '同一款不重复用同一条参考')
    }
    assert.ok(works.filter((item) => item.productId === '1').every((item) => references.find((entry) => entry.creativeId === item.creativeId)!.productId === '1'), '先用自己款的')
    assert.ok(works.some((item) => item.productId === '4'), '自己没有出单视频的借别款的')

    let state = await aiManager.state()
    assert.equal(state.production!.started, 10)
    assert.equal(state.production!.done, 10)
    assert.equal(state.production!.hold, undefined)
    assert.deepEqual(state.production!.perClip, { images: 8, videos: 7, minutes: 15, estimated: false })
    // 没写大小、又画太大失败过的才提醒；写了大小就不再提醒
    const needSize = async () => (await aiManager.state()).production!.rows.filter((item) => item.needSize).map((item) => item.productId)
    assert.deepEqual(await needSize(), [])
    const big = works.filter((item) => item.productId === '1' || item.productId === '3')
    for (const item of big) item.tooBig = true
    assert.deepEqual(await needSize(), ['1'])
    const sizeLine = async () => (await aiManager.state()).digest!.todo.find((line) => typeof line !== 'string' && line.key === 'needSize')
    assert.deepEqual(await sizeLine(), { key: 'needSize', links: [{ text: 'A-1', route: '/products/1?fill=size' }] })
    assert.deepEqual([...await dailyProduction.waiting(now)], [['1', 'need_size']], '补素材、Claude 派活也先不排')
    unsized = []
    assert.equal(await sizeLine(), undefined, '填好就不提醒了')
    assert.deepEqual(await needSize(), [])
    for (const item of big) delete item.tooBig
    assert.match(state.digest!.done[0]!, /今天出片 10\/10/)
    assert.equal(state.digest!.done.length, 1, '不一条条列')
    assert.equal(state.stats.autoToday.variants, 0, '不占补素材的次数')
    assert.equal(state.stats.tasksThisMonth, 10)
    assert.ok(state.actions.filter((item) => item.key?.startsWith('production:')).every((item) => item.status === 'done' && /A-\d/.test(item.title)))

    // 第二天：昨天做得少的先做
    const less = products.filter((_item, index) => perProduct()[index] === 1).map((item) => item.id)
    now = start + DAY
    await aiManager.saveSettings({ production: { perDay: 2 } as any })
    await aiManager.produce()
    assert.deepEqual(todays().map((item) => item.productId).sort(), less.sort())
    finish('done')
    products = ['1', '2', '3', '4'].map((id) => product(id))
    resetDailyProductionForTest()

    /* ---------- 补素材、Claude 派的、你批准的一起算 */
    now = start + 2 * DAY
    await aiManager.saveSettings({ production: { perDay: 3, parallel: 1 } as any, limits: { variants: 20 } as any })
    const variant = (n: number) => ({ id: `v${n}`, kind: 'replenish', productId: String(n), productName: '耳环', creativeId: `710000000000000000${n}`, title: `补素材 ${n}`, reason: '理由', action: { type: 'plan', source: 'creative' }, status: 'pending' })
    variants = [1, 2, 3, 4].map(variant)
    await aiManager.run('manual')
    assert.equal(todays().length, 3, '补素材做到总数就停')
    state = await aiManager.state()
    const left = state.pending.filter((item) => item.tool === 'variants' && item.status === 'pending')
    assert.equal(left[0]!.waitReason, 'over_limit')
    await aiManager.approve(left[0]!.id)
    assert.equal((await aiManager.state()).production!.started, 4, '你批准的也算进来')
    finish('done')
    assert.equal(await aiManager.produce(), 0, '补素材占满了，出片不再开')
    await aiManager.saveSettings({ production: { perDay: 6, parallel: 1 } as any })
    assert.equal(await aiManager.produce(), 2, '调大后接着做，只补差的')
    variants = []
    finish('done')

    /* ---------- 正在下载时店长补素材也占名额；中途关掉就不开 */
    now = start + 3 * DAY
    await aiManager.saveSettings({ production: { perDay: 1 } as any })
    let release = () => {}
    slow = new Promise<void>((resolve) => { release = resolve })
    downloads = []
    let ticking = aiManager.produce()
    while (!downloads.length) await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(await dailyProduction.countToday(now), 1)
    assert.equal(await aiManager.produce(), 0, '上一轮没完不重入')
    await aiManager.saveSettings({ production: { enabled: false } as any })
    release()
    assert.equal(await ticking, 0)
    assert.equal(todays().length, 0, '下载完发现你关了，不开')
    slow = null

    /* ---------- 下载不了换一条；没连上连着 3 次停 30 分钟 */
    now = start + 4 * DAY
    await aiManager.saveSettings({ production: { enabled: true, perDay: 8, parallel: 1 } as any })
    downloads = []
    let bad = 0
    downloadError = () => ((bad += 1) <= 2 ? '参考视频没下载下来：作品不存在' : undefined)
    assert.equal(await aiManager.produce(), 2)
    assert.equal(downloads.length, 4, '换到第 3 条下载成功，下一款一次成')
    assert.equal(new Set(downloads).size, 4)
    finish('done')
    now += 20 * 60_000
    downloadError = () => '参考视频没下载下来：fetch failed'
    downloads = []
    assert.equal(await aiManager.produce(), 0)
    assert.equal(downloads.length, 9, '3 款各换 3 条')
    let hold = (await aiManager.state()).production!.hold!
    assert.equal(hold.kind, 'platform')
    assert.equal(hold.resumeAt, now + 30 * 60_000)
    assert.equal((await aiManager.state()).production!.started, 2, '没开成的不占名额')
    assert.equal(await aiManager.produce(), 0)
    assert.equal(downloads.length, 9, '停着的时候不再试')
    downloadError = () => undefined
    now += 31 * 60_000
    assert.equal(await aiManager.produce(), 2, '到点自动再试')
    finish('done')

    /* ---------- 连着做不成：换款、停到明天，不踩「补素材连着失败」的刹车 */
    now = start + 5 * DAY
    await aiManager.saveSettings({ production: { perDay: 40, parallel: 2 } as any })
    for (let round = 0; round < 3; round += 1) {
      await aiManager.produce()
      finish('failed', '没有一条视频合格：蝴蝶结变成了花')
      now += 20 * 60_000
    }
    state = await aiManager.state()
    assert.equal(state.production!.hold!.kind, 'failures')
    assert.match(state.production!.hold!.reason, /蝴蝶结/)
    assert.equal(new Date(state.production!.hold!.resumeAt!).getDate(), new Date(now + DAY).getDate())
    assert.ok(!state.brakes!.some((item) => item.key.startsWith('failures:')))
    assert.deepEqual(state.paused, {})
    assert.ok(state.production!.rows.filter((item) => item.skip === 'failed_today').length >= 2)
    assert.ok(!(await aiManager.patrol(now)).some((item) => item.kind === 'action_failed'), '不一条条提醒')
    now = start + 6 * DAY
    await aiManager.produce()
    assert.ok(todays().length > 0, '第二天自己恢复')
    finish('done')

    /* ---------- 参考不合适：自动换一条，这条以后不再用；开工到 1.5 倍就停 */
    now = start + 7 * DAY
    works = []
    resetDailyProductionForTest()
    fakeProduction()
    products = [product('1')]
    await aiManager.saveSettings({ production: { perDay: 4, parallel: 1 } as any })
    const allWrong = async () => { for (let round = 0; round < 6; round += 1) { await aiManager.produce(); finish('failed', '这条参考不合适：要露脸说话'); now += 60_000 } }
    await allWrong()
    assert.equal(works.length, 4, '一款一天满 3 条不合适就停（多备的那条已经开了）')
    assert.equal((await aiManager.state()).production!.rows[0]!.skip, 'failed_today')
    products = [product('1'), product('2')]
    resetDailyProductionForTest()
    await allWrong()
    assert.equal(works.length, 6, '目标 4 条，最多开工 6 条')
    assert.equal(new Set(works.map((item) => `${item.productId}:${item.creativeId}`)).size, 6, '每次都换一条')
    state = await aiManager.state()
    assert.equal(state.production!.hold!.kind, 'attempts'); assert.equal(state.production!.started, 6)
    now = start + 8 * DAY
    // 没发出去的攒多了先停
    works = []
    waiting = { pending: 20, waiting: 5, stuck: 1 }
    await aiManager.saveSettings({ autoPublish: { mode: 'approved', accounts: [{ uid: 'A', name: 'A' }] } as any })
    resetDailyProductionForTest()
    state = await aiManager.state()
    assert.equal(state.production!.hold!.kind, 'publish_backlog'); assert.equal(await aiManager.produce(), 0)
    waiting = { pending: 20, waiting: 4, stuck: 0 }
    resetDailyProductionForTest()
    assert.ok(await aiManager.produce() > 0, '发掉一些自动接着做')
    waiting = { pending: 0, waiting: 0, stuck: 0 }
    finish('done')
    products = ['1', '2', '3', '4'].map((id) => product(id))

    /* ---------- 老刹车（补素材失败、利润连跌） */
    const context = (more: Partial<ProductionContext> = {}): ProductionContext => ({ now, settings: { enabled: true, perDay: 50, productMax: 2, parallel: 3, productIds: [], kinds }, managerOn: true, autoMode: true, contentOn: true, permitted: true, monthTasks: 0, monthCap: 2000, minOrders: 10, adRows: [], margins: new Map(), publish: null, ...more })
    const holdOf = (more: Partial<ProductionContext> = {}, rest: any = {}) => productionHold({ context: context(more), works: [], startFailures: [], toReview: 0, freeBytes, ...rest })
    assert.equal(holdOf(), undefined)
    assert.equal(holdOf({ managerOn: false })!.kind, 'manager_off')
    assert.equal(holdOf({ autoMode: false })!.kind, 'permission')
    assert.equal(holdOf({ contentOn: false })!.kind, 'permission')
    assert.equal(holdOf({ permitted: false })!.kind, 'permission')
    assert.deepEqual(holdOf({ brakeReason: '利润连跌 3 天' }), { kind: 'braked', reason: '利润连跌 3 天' })
    assert.equal(holdOf({ monthTasks: 2000 })!.kind, 'braked')
    assert.equal(holdOf({}, { freeBytes: 4 * 1024 ** 3 })!.kind, 'disk')
    assert.equal(holdOf({}, { freeBytes: null }), undefined, '读不到磁盘不当成满了')
    assert.equal(holdOf({}, { toReview: 49 }), undefined)
    assert.equal(holdOf({}, { toReview: 50 })!.kind, 'review_backlog')
    const ended = (status: 'done' | 'failed', n: number, error?: string): ProductionWork => ({ ref: `viral:e${n}`, productId: '1', at: now - n * 60_000, endedAt: now - n * 60_000, status, error, images: 8, videos: 7 })
    const down = '没有一条视频合格：无法连接云端服务：fetch failed'
    assert.equal(holdOf({}, { works: [1, 2, 3].map((n) => ended('failed', n, down)) })!.kind, 'platform')
    assert.equal(holdOf({}, { works: [ended('done', 0), ...[1, 2, 3].map((n) => ended('failed', n, down))] }), undefined, '中间做成过就不停')
    assert.equal(holdOf({}, { works: [ended('done', 0), ...[1, 2, 3, 4, 5, 6, 7].map((n) => ended('failed', n, down))] }), undefined, '平台的问题不会停一整天')
    assert.equal(holdOf({}, { works: [ended('done', 0), ...[1, 2, 3, 4, 5].map((n) => ended('failed', n, '变款'))] })!.kind, 'failures')

    /* ---------- 挑款 */
    const ready = { needSize: new Set<string>(), sampled: new Set(['7', 'n1', 'n2', ...Array.from({ length: 9 }, (_, n) => `k${n}`)]) }
    const plan = (more: any = {}) => planProduction({ ...context(), ready, products, stock: new Map(), works: [], startFailures: [], references, bad: {}, ...more })
    const mixed = [product('1'), product('2', { hasImage: false }), product('3', { tiktokIds: ['a', 'b'] }), product('4'), product('5', { kind: null }), product('6'), product('7', { kind: 'necklace' })]
    const losing = { adRows: [{ productId: 't4', cost: 100, revenue: 150, orders: 20 }, { productId: 't6', cost: 100, revenue: 50, orders: 3 }], margins: new Map([['t4', { marginRate: 0.5 }], ['t6', { marginRate: 0.5 }]]) }
    const skips = (rows: Array<{ productId: string; skip?: string; target: number }>) => Object.fromEntries(rows.map((item) => [item.productId, item.skip || item.target]))
    assert.deepEqual(skips(plan({ products: mixed, stock: new Map([['a', 0], ['b', 0]]), ...losing }).rows), { 1: 2, 2: 'no_image', 3: 'no_stock', 4: 'losing', 6: 2 }, '单数不够不算亏')
    assert.equal(isLosing(mixed[3]!, { ...losing, margins: new Map(), minOrders: 10 }), false, '没填成本不算亏')
    const picked = context({ settings: { enabled: true, perDay: 50, productMax: 2, parallel: 3, productIds: ['4', '5', '6', '7', '不存在'], kinds } })
    assert.deepEqual(skips(plan({ ...picked, ...losing, products: mixed }).rows), { 4: 2, 5: 'not_jewelry', 6: 2, 7: 'kind_off' }, '你勾的款亏着也做，别的款不做')
    assert.deepEqual(skips(plan({ references: [] }).rows), { 1: 'no_reference', 2: 'no_reference', 3: 'no_reference', 4: 'no_reference' })
    const failedWork = (n: number): ProductionWork => ({ ...ended('failed', n, '变款'), at: now })
    const after = plan({ works: [failedWork(1), failedWork(2)] })
    assert.equal(after.rows.find((item) => item.productId === '1')!.skip, 'failed_today')
    assert.equal(after.rows.reduce((sum, item) => sum + item.target, 0), 6, '别的款也只做到每款上限，不把名额堆过去')
    // 第一张画面就不合格：一次就算到头，今天不再选；别的失败一次还能再试；明天恢复
    const firstImage = (error: string, at = now): ProductionWork => ({ ...ended('failed', 1, error), at, endedAt: at })
    const firstSkip = (works: ProductionWork[]) => plan({ works }).rows.find((item) => item.productId === '1')!.skip
    assert.equal(firstSkip([firstImage('第一张画面不合格：首饰改小过还是太大。到商品库填上真实尺寸，或换一条爆款再试')]), 'failed_today')
    assert.equal(firstSkip([firstImage('第一张画面试了 3 次都不合格，换一张更清楚的商品图或换一条爆款再试')]), 'failed_today')
    assert.equal(firstSkip([firstImage('没有一条视频合格：变款')]), undefined)
    assert.equal(firstSkip([firstImage('第一张画面不合格：太大', now - DAY)]), undefined)
    const many = plan({ products: Array.from({ length: 12 }, (_, n) => product(String(n + 1))) }).rows.map((item) => item.target)
    assert.ok(Math.max(...many) - Math.min(...many) <= 1)
    assert.equal(many.reduce((sum, value) => sum + value, 0), 24, '12 款各 2 条')

    /* ---------- 没填真实尺寸又画太大失败过：填好之前不排，名额给别的款；填好当天就恢复 */
    const tooBigFail: ProductionWork = { ...firstImage('第一张画面不合格：首饰改小过还是太大。到商品库填上真实尺寸，或换一条爆款再试'), tooBig: true }
    const skipBy = (works: ProductionWork[], needSize: string[]) => plan({ works, ready: { ...ready, needSize: new Set(needSize) } }).rows.find((item) => item.productId === '1')!
    assert.equal(skipBy([tooBigFail], ['1']).skip, 'need_size'); assert.equal(skipBy([tooBigFail], ['1']).needSize, true)
    assert.equal(skipBy([{ ...tooBigFail, at: now - 9 * DAY, endedAt: now - 9 * DAY }], ['1']).skip, 'need_size', '过了几天没填也不排')
    assert.equal(plan({ works: [tooBigFail], ready: { ...ready, needSize: new Set(['1']) } }).rows.reduce((sum, item) => sum + item.target, 0), 6, '别的款照做')
    assert.equal(skipBy([tooBigFail], []).skip, undefined, '填好了当天就能再排')
    assert.equal(skipBy([tooBigFail, failedWork(1), failedWork(2)], []).skip, 'failed_today', '别的原因连着失败照样停')
    assert.equal(mergeWorks([{ ...tooBigFail, at: now - 40 * DAY }, { ...failedWork(1), ref: 'viral:old', at: now - 40 * DAY }], [], now).length, 1, '画太大的一直记着')
    const tired15 = Array.from({ length: 75 }, (_, n) => ({ ...tooBigFail, ref: `viral:b${n}` }))
    assert.equal(holdOf({}, { works: tired15, kinds: new Map([['1', 'ring']]) })!.kind, 'attempts', '填好尺寸也不放宽一天的开工上限')

    /* ---------- 耳环以外的品类：打开后也只排图清楚、有同品类参考、你通过过样片的款 */
    const ringOn = context({ settings: normalizeDailyProduction({ enabled: true, perDay: 20, productMax: 2, kinds: { ring: { enabled: true, perDay: 3 }, necklace: { enabled: true, perDay: 3 } } }) })
    const pieces = [product('r1', { kind: 'ring' }), product('r2', { kind: 'ring', photoSmall: true }), product('r3', { kind: 'ring' }), product('n1', { kind: 'necklace' }), product('b1', { kind: 'bracelet' }), product('1', { photoSmall: true })]
    const ringRef: ProductionReference = { ...reference(950, '', 5), kind: 'ring' }
    const gate = (more: any = {}) => skips(plan({ ...ringOn, products: pieces, references: [...references, ringRef], ready: { needSize: new Set(), sampled: new Set(['r1', 'r2', 'n1', 'b1']) }, ...more }).rows)
    assert.deepEqual(gate(), { r1: 2, r2: 'photo_small', r3: 'no_sample', n1: 'no_reference', 1: 2 }, '耳环不受影响；没打开的手链不出现')
    assert.equal(gate({ ready: undefined }).r1, 'no_sample', '读不到样片记录就不排')
    const sample = (more: any = {}) => isApprovedSample({ ref: 'viral:x', line: 'clone', productId: 'r1', decision: 'approved', firstSeenAt: 0, ...more })
    assert.deepEqual([sample(), sample({ by: 'auto' }), sample({ unseen: true }), sample({ decision: 'redo' }), sample({ ref: 'clone:x' }), sample({ productId: undefined })], [true, false, false, false, false, false])

    /* ---------- 参考 7 天内不重复；借来的换着用 */
    const history = [{ ...ended('done', 0), productId: '4', creativeId: references[0]!.creativeId, at: now - 6 * DAY }]
    const refs = (id: string, list: ProductionWork[]) => referencesFor({ id, kind: 'earring' }, { references, works: list, bad: {}, now }).map((item) => item.creativeId)
    assert.ok(!refs('4', history).includes(references[0]!.creativeId))
    assert.ok(refs('4', [{ ...history[0]!, at: now - 8 * DAY }]).includes(references[0]!.creativeId))
    assert.equal(refs('4', [{ ...history[0]!, productId: '9', at: now }])[0], references[1]!.creativeId, '今天别的款借过的往后排')
    assert.ok(!referencesFor({ id: '4', kind: 'earring' }, { references, works: [], bad: { [references[0]!.creativeId]: now + 1 }, now }).some((item) => item.creativeId === references[0]!.creativeId))

    /* ---------- 轮换：一条参考全店一天只给 1 款；没用过的、近 30 天出过单的先用 */
    const id = (index: number) => references[index]!.creativeId
    const lent = (count: number, more: any = {}) => Array.from({ length: count }, (_, n) => ({ ...ended('done', 0), productId: `x${n}`, creativeId: id(0), at: now, ...more }))
    assert.ok(refs('4', []).includes(id(0))); assert.ok(!refs('4', lent(1)).includes(id(0)), '今天给了 1 款，第 2 款不给')
    assert.ok(refs('4', lent(2, { at: now - DAY })).includes(id(0)), '第二天又能给'); assert.equal(refs('4', lent(1, { at: now - 2 * DAY })).at(-1), id(0), '用过的排到没用过的后面')
    assert.ok(refs('4', lent(2, { status: 'failed', error: 'HTTP 503', images: 0, videos: 0 })).includes(id(0)), '平台没连上的不算给过')
    assert.equal(refs('1', lent(1, { at: now - DAY }))[0], id(0), '自己款的视频，别的款借过也不往后排')
    const pool = (list: ProductionReference[], more: any = {}) => referencesFor({ id: '4', kind: 'earring' }, { references: list, works: [], bad: {}, now, ...more }).map((item) => item.creativeId)
    assert.deepEqual(pool([{ ...references[0]!, days: 180 }, references[1]!]), [id(1), id(0)], '半年里的单不如近 30 天的')
    assert.deepEqual(pool(references.slice(0, 3), { history: referenceHistory([], now, { [`8:${id(0)}`]: now - 60 * DAY, [`8:${id(1)}`]: now - 90 * DAY }) }), [id(2), id(1), id(0)], '两周前的任务清掉了也记得用过；都用过的，越久没用越先')
    assert.deepEqual(pool(references.slice(0, 3), { history: referenceHistory([], now, { [`8:${id(1)}`]: now - 60 * DAY }), results: [{ dim: 'reference', key: id(1), verdict: 'good' }] })[0], id(1), '证明卖得好的，用过也先用')
    // 体检：不能照拍的、卖的不是这个品类的不给；没体检过的照旧；今天拍过的摆法往后排
    const vet = (more: any = {}) => ({ sells: 'earring', pose: 'pair', problems: [], ...more })
    assert.deepEqual(pool(references.slice(0, 4), { vets: { [id(0)]: vet({ problems: ['talking'] }), [id(1)]: vet({ sells: 'bracelet' }), [id(2)]: vet() } }), [id(2), id(3)])
    const wore = [{ ...ended('done', 0), productId: '4', creativeId: id(0), at: now }]
    assert.deepEqual(pool(references.slice(0, 4), { works: wore, vets: { [id(0)]: vet(), [id(1)]: vet(), [id(2)]: vet({ pose: 'worn' }) } }), [id(2), id(3), id(1)], '第二条换个摆法')
    assert.deepEqual(pool(references.slice(0, 2), { works: wore, vets: { [id(0)]: vet(), [id(1)]: vet() } }), [id(1)], '只剩一样的摆法也不断供')

    /* ---------- 品类：默认只开耳环；别的品类单独封顶；只借同品类的 */
    assert.deepEqual(Object.entries(kinds).filter(([, item]) => item.enabled).map(([kind]) => kind), ['earring'])
    assert.deepEqual(normalizeDailyProduction({ kinds: { necklace: { enabled: true, perDay: 99 }, ring: { enabled: 'yes' } } }).kinds.necklace, { enabled: true, perDay: 5 })
    assert.deepEqual(kinds.ring, { enabled: false, perDay: 3 })
    const both2 = normalizeDailyProduction({ perDay: 20, productMax: 2, kinds: { necklace: { enabled: true, perDay: 3 } } })
    const necks = ['n1', 'n2'].map((id) => product(id, { kind: 'necklace' }))
    const neckRef = (n: number, more: any = {}): ProductionReference => ({ ...reference(900 + n, '', 5), kind: 'necklace', source: 'creator', ...more })
    const wide = [...references, neckRef(1), neckRef(2), neckRef(3, { source: 'radar', orders: 0 })]
    const split = plan({ ...context({ settings: { ...both2, enabled: true } }), products: [...products, ...necks], references: wide })
    const neckTarget = split.rows.filter((item) => item.kind === 'necklace').reduce((sum, item) => sum + item.target, 0)
    assert.equal(neckTarget, 3, '项链一天最多 3 条')
    assert.equal(split.rows.reduce((sum, item) => sum + item.target, 0), 11, '4 款耳环各 2 条，加项链 3 条')
    const neckDone = [1, 2, 3].map((n) => ({ ...ended('done', n), at: now, productId: 'n1' }))
    assert.ok(!plan({ ...context({ settings: { ...both2, enabled: true } }), products: [...products, ...necks], references: wide, works: neckDone }).next.some((item: any) => item.kind === 'necklace'), '到了就不再开项链')
    assert.equal([...allocateProduction(10, [{ id: 'a', started: 0, kind: 'ring' }], { ring: 1 }).values()][0], 1, '都满了就停，不死循环')
    // 每款几条自动分，一款一天最多 5 条：款少就做不满；已经超过的不收回，也不多给
    const share = (perDay: number, started: number[]) => [...allocateProduction(perDay, started.map((count, index) => ({ id: String(index), started: count }))).values()]
    assert.equal(PRODUCT_PER_DAY, 5)
    assert.deepEqual([share(10, [0, 0, 0]), share(100, [0, 0, 0])], [[4, 3, 3], [5, 5, 5]], '自动分，到 5 条封顶')
    assert.deepEqual([[100, 7, 5], [20, 7, 5], [20, 14, 5], [100, 7, 8]].map(([perDay, products, productMax]) => productShare({ perDay: perDay!, productMax: productMax! }, products!)), [5, 3, 2, 8])
    assert.deepEqual([undefined, 0, 8, 99].map((productMax) => normalizeDailyProduction({ productMax }).productMax), [5, 1, 8, 20], '老设置默认 5')
    // 看图出条数：图不够的让给图多的，图都用完了就剩着
    const byStock = (perDay: number, most: number[]) => [...allocateProduction(perDay, most.map((count, index) => ({ id: String(index), started: 0, most: count }))).values()]
    assert.deepEqual([byStock(9, [1, 8, 3]), byStock(10, [1, 0, 3])], [[1, 5, 3], [1, 0, 3]])
    assert.deepEqual(share(20, [6, 1]), [6, 5]); assert.deepEqual(share(3, [0, 0, 0]), [1, 1, 1]); assert.deepEqual(share(9, []), [])
    const neckRefs = referencesFor(necks[0]!, { references: wide, works: [], bad: {}, now })
    assert.deepEqual(neckRefs.map((item) => item.source), ['creator', 'creator', 'radar'], '项链只照项链拍，达人的在竞品前')
    assert.equal(kindOfTitle('Dây chuyền bạc nữ phối bông tai'), 'necklace', '先说的算')
    assert.equal(kindOfTitle('Khuyên tai nhỏ'), 'earring'); assert.equal(kindOfTitle('Vòng tay ngọc'), 'bracelet'); assert.equal(kindOfTitle('Lắc chân bạc'), 'anklet'); assert.equal(kindOfTitle('Nhẫn đôi'), 'ring')
    assert.equal(kindOfTitle('Tai nghe bluetooth'), null); assert.equal(kindOfTitle('Dây đeo điện thoại'), 'phone_strap'); assert.equal(kindOfTitle('Ốp lưng điện thoại'), null)
    // 手机挂绳、其他商品：默认关、一天 1 条；你存着的老设置里没有它们，补上默认的，别的数字不动
    const saved = { enabled: true, perDay: 40, parallel: 3, maxCredits: 0, productIds: [], kinds: { earring: { enabled: true, perDay: 200 }, necklace: { enabled: true, perDay: 3 }, bracelet: { enabled: true, perDay: 3 }, anklet: { enabled: false, perDay: 3 }, ring: { enabled: false, perDay: 3 } } }
    assert.deepEqual(normalizeDailyProduction(saved), { ...saved, productMax: 5, pickFirst: false, collect: { enabled: true, maxYuan: 2, perDay: 40 }, kinds: { ...saved.kinds, phone_strap: { enabled: false, perDay: 1 }, other: { enabled: false, perDay: 1 } } })
    const caseA = product('case', { kind: 'other' }); const coat = product('coat', { kind: 'other' })
    const caseRefs = [{ ...reference(950, 'case', 9), kind: 'other' as const }, { ...reference(951, 'coat', 99), kind: 'other' as const }]
    assert.deepEqual(referencesFor(caseA, { references: caseRefs, works: [], bad: {}, now }).map((item) => item.productId), ['case'], '其他商品只照自己卖得好的，手机壳不照着大衣拍')
    const openOther = context({ settings: normalizeDailyProduction({ enabled: true, perDay: 20, productMax: 2, kinds: { other: { enabled: true } } }) })
    const goodsPlan = plan({ ...openOther, products: [...products, caseA, coat], references: [...references, ...caseRefs], ready: { needSize: new Set(), sampled: new Set(['case', 'coat']) } })
    assert.equal(goodsPlan.rows.filter((item) => item.kind === 'other').reduce((sum, item) => sum + item.target, 0), 1, '打开了一天也只试 1 条')
    assert.ok(!plan({ ...openOther, products: [caseA], references: caseRefs, ready: { needSize: new Set(), sampled: new Set() } }).next.length, '没通过样片不自己做')
    assert.equal(referenceIdOf('radar:7100000000000000001'), referenceIdOf('creative-ad:7100000000000000001'), '同一条视频，哪个来源编号都一样')

    /* ---------- 名额：失败不占，开工最多 1.5 倍；参考不合适的换一条、以后不再用 */
    const settings20 = (perDay: number) => context({ settings: { ...normalizeDailyProduction({ enabled: true, perDay }) } })
    const failNow = (n: number, id: string, error = '变款') => ({ ...ended('failed', n, error), at: now - n * 60_000, productId: id })
    now = new Date(2026, 11, 29, 12).getTime()
    // 前几天老做不成的款排到后面：它「做得最少」，以前天天排第一、天天白花钱；平台坏了的不算它头上
    const older = (error: string) => [1, 2, 3].map((n) => ({ ref: `viral:old${n}`, productId: '1', at: now - n * DAY, status: 'failed' as const, images: 8, videos: 4, error }))
    const firstOf = (list: ProductionWork[]) => plan({ ...settings20(3), works: list }).rows[0]!.productId
    assert.equal(firstOf([]), '1')
    assert.notEqual(firstOf(older('款式变了')), '1')
    assert.equal(plan({ ...settings20(4), works: [failNow(1, '1'), { ...ended('done', 2), productId: '2' }] }).total, 1, '没做成的不占名额')
    const tired = [failNow(1, '1'), failNow(2, '2'), failNow(3, '3'), { ...ended('done', 4), productId: '2' }, { ...ended('done', 5), productId: '3' }, { ...ended('done', 6), productId: '4' }]
    assert.equal(productionHold({ context: settings20(4), works: tired, startFailures: [], toReview: 0, freeBytes })!.kind, 'attempts')
    assert.equal(productionHold({ context: settings20(4), works: tired.slice(1), startFailures: [], toReview: 0, freeBytes }), undefined)
    const skipOf = (list: ProductionWork[]) => plan({ works: list }).rows.find((item) => item.productId === '1')!.skip
    assert.equal(skipOf([failNow(3, '1'), { ...ended('done', 2), productId: '1' }, failNow(1, '1')]), undefined, '中间做成过，不算连着')
    assert.equal(skipOf([failNow(3, '1', '这条参考不合适：要露脸说话'), failNow(1, '1', '这条参考不合适：是图文')]), undefined, '参考的问题不怪这款')
    const wrong = { ...failNow(1, '1', '这条参考不合适：要露脸说话'), creativeId: '777' }
    assert.equal(skipOf([3, 2, 1].map((n) => failNow(n, '1', '这条参考不合适：要露脸说话'))), 'failed_today', '一天满 3 次就不再换着试')
    assert.ok(unsuitableReferences([wrong])['1:777']! > now + 100 * DAY)
    assert.deepEqual(unsuitableReferences([{ ...wrong, error: '变款' }]), {})
    // 不合适只禁那一款；两款都说不合适才全店不用。下载不了的全店 3 天不用；以前误禁全店的不再认
    const bans = (bad: Record<string, number>) => ['1', '2', '3'].map((id) => badFor(bad, id, now).has('777'))
    assert.deepEqual(bans({ '1:777': now + 100 * DAY }), [true, false, false])
    assert.deepEqual(bans({ '1:777': now + 100 * DAY, '2:777': now + 100 * DAY }), [true, true, true])
    assert.deepEqual(bans({ '1:777': now + 100 * DAY, '2:777': now - 1 }), [true, false, false], '过期的不算')
    assert.deepEqual(bans({ 777: now + 2 * DAY }), [true, true, true]); assert.deepEqual(bans({ 777: now + 100 * DAY }), [false, false, false])

    /* ---------- 新品类一直做不好：自己先停，不耗光总数、不连累耳环；一分没花的不挤掉名额 */
    const neckSet = { ...context({ settings: { ...normalizeDailyProduction({ enabled: true, perDay: 20, productMax: 2, kinds: { necklace: { enabled: true, perDay: 3 } } }) } }) }
    const manyNecks = Array.from({ length: 9 }, (_, n) => product(`k${n}`, { kind: 'necklace' }))
    const neckFails = [1, 2, 3, 4, 5].map((n) => failNow(n, `k${n}`))
    const neckNext = (list: ProductionWork[]) => plan({ ...neckSet, products: [...products, ...manyNecks], references: wide, works: list }).next.filter((item: any) => item.kind === 'necklace').length
    assert.ok(neckNext(neckFails.slice(0, 4)) > 0); assert.equal(neckNext(neckFails), 0, '每天 3 条的品类最多开工 5 条')
    const kindOfId = new Map<string, any>([...products, ...manyNecks].map((item) => [item.id, item.kind]))
    const sixth = { ...ended('done', 6), productId: '1' }
    assert.equal(productionHold({ context: neckSet, works: [...neckFails, sixth], startFailures: [], toReview: 0, freeBytes, kinds: kindOfId }), undefined, '项链做不好不停耳环')
    assert.equal(productionHold({ context: neckSet, works: [...[1, 2, 3, 4, 5].map((n) => failNow(n, '2')), sixth], startFailures: [], toReview: 0, freeBytes, kinds: kindOfId })!.kind, 'failures')
    const free = (n: number, error: string) => ({ ...failNow(n, '1', error), images: 0, videos: 0 })
    const idle = Array.from({ length: 30 }, (_, n) => free(n + 1, n % 2 ? 'HTTP 503' : '这条参考不合适：要露脸说话'))
    assert.equal(productionHold({ context: settings20(20), works: [sixth, ...idle].map((item, n) => (n ? item : { ...item, at: now, endedAt: now })), startFailures: [], toReview: 0, freeBytes }), undefined, '一分没花的不占开工数')
    assert.equal(productionTries(Array.from({ length: 60 }, () => free(1, 'x')), 20), 40, '也有上限，不会一直试')
    assert.ok(refs('4', [{ ...free(1, 'HTTP 503'), productId: '4', creativeId: references[0]!.creativeId }]).includes(references[0]!.creativeId), '平台没连上的参考还能再用')

    /* ---------- 做好没发的够发两天：先停；没开自动发布不管 */
    const stockHold = (pending: number, left: number, capacity: number) => productionHold({ context: settings20(20), works: [], startFailures: [], toReview: 0, freeBytes, stock: { pending, waiting: left, stuck: 0 }, capacity })
    assert.equal(stockHold(10, 10, 10), undefined)
    assert.equal(stockHold(10, 11, 10)!.kind, 'publish_backlog')
    assert.match(stockHold(10, 11, 10)!.reason, /21 条.*一天最多发 10 条/)
    assert.equal(stockHold(10, 9, 9), undefined, '一天发 9 条、定了 20 条：当天的先做完'); assert.equal(stockHold(12, 9, 9)!.kind, 'publish_backlog')
    assert.equal(stockHold(1, 0, 0)!.kind, 'publish_backlog', '号都发不了也停')
    assert.equal(productionHold({ context: settings20(20), works: [], startFailures: [], toReview: 5, freeBytes, stock: null, capacity: 0 }), undefined)

    /* ---------- 成绩：花够钱的才影响顺序 */
    const order = (list: any[], works: ProductionWork[] = []) => referencesFor({ id: '4', kind: 'earring' }, { references, works, bad: {}, results: list, now }).map((item) => item.creativeId)
    const verdict = (index: number, value: string) => ({ dim: 'reference', key: references[index]!.creativeId, verdict: value })
    assert.deepEqual(order([verdict(5, 'early')]), order([]), '样本不够不变顺序')
    assert.equal(order([verdict(5, 'good')])[0], references[5]!.creativeId)
    assert.equal(order([verdict(0, 'bad')]).at(-1), references[0]!.creativeId)
    assert.notEqual(order([verdict(5, 'good')], ['1', '2'].map((id) => ({ ...ended('done', 0), productId: id, creativeId: references[5]!.creativeId })))[0], references[5]!.creativeId, '一天先给两款用，不全店照一条拍')
    const row9 = (index: number, more: any) => ({ ...verdict(index, 'early'), ...more })
    assert.equal(order([row9(0, { avoid: 'less' })]).at(-1), references[0]!.creativeId, '连着打回的往后排')
    assert.ok(!order([row9(0, { avoid: 'stop' })]).includes(references[0]!.creativeId), '打回太多次的不用')
    const hits = [verdict(1, 'good'), verdict(2, 'good'), verdict(3, 'good')]
    const did = [1, 2, 3].map((index) => ({ ...ended('done', 30), productId: '9', creativeId: references[index]!.creativeId }))
    assert.ok(![1, 2, 3].map((index) => references[index]!.creativeId).includes(order(hits, did)[0]!), '连着三条都照卖得好的，下一条试新的')

    /* ---------- 来源合并、打回原因 */
    const row = (creativeId: string, productId: string, orders: number, cost = 10, grossRevenue = 100) => ({ creativeId, productId, orders, cost, grossRevenue })
    const built = buildReferences({
      products: [product('1'), product('n1', { kind: 'necklace' })], titles: new Map([['shopN', 'Dây chuyền bạc'], ['shopX', 'Ốp điện thoại']]),
      ads: [row('70000001', 't1', 5), row('70000002', 'shopN', 4), row('70000003', 'shopX', 9), row('70000004', 't1', 9, 100, 100), row('70000005', 't1', 2)],
      creators: [{ itemId: '70000001', title: '', productIds: ['t1'], productTitles: [''], orders: 99 }, { itemId: '70000006', title: '', productIds: ['tn1'], productTitles: [''], orders: 3 }, { itemId: '70000007', title: '', productIds: ['a', 'b'], productTitles: ['Bông tai', 'Nhẫn'], orders: 8 }],
      radar: [{ id: '70000008', desc: 'vòng tay đẹp', multiple: 6 }, { id: '70000002', desc: 'dây chuyền', multiple: 9 }, { id: '70000009', desc: 'hello', multiple: 9 }],
    })
    assert.deepEqual(built.map((item) => [item.creativeId, item.source, item.kind, item.productId]), [['70000001', 'ad', 'earring', '1'], ['70000002', 'ad', 'necklace', ''], ['70000006', 'creator', 'necklace', 'n1'], ['70000008', 'radar', 'bracelet', '']])
    const back = (ref: string, note: string | undefined, more: any = {}) => ({ ref, line: 'clone', productId: 'e', decision: 'redo', note, decidedAt: now - 1000, firstSeenAt: 0, ...more }) as any
    const kindMap: any = { e: 'earring', n: 'necklace' }
    const lessons = lessonsFrom([
      back('clone:1', '背景突然变了'), back('viral:1', '手挡住 耳环\n看 https://x.co @abc'), back('viral:2', '手挡住耳环，看'), back('viral:3', undefined, { reason: 'product_mismatch' }), back('livephoto:4', undefined, { reason: 'product_mismatch', line: 'livephoto' }),
      back('viral:5', '项链断了', { productId: 'n' }), back('viral:6', '通过的话', { decision: 'approved' }), back('viral:7', '太久了', { decidedAt: now - 90 * DAY }), back('viral:8', 'x'.repeat(300)),
    ], (id) => kindMap[id || ''] ?? null, 'earring', now)
    assert.deepEqual(lessons.map((line) => line.slice(0, 20)), ['手挡住 耳环 看', 'x'.repeat(20), '背景突然变了', '商品和实物不像（被打回 2 次）'])
    assert.ok(lessons.every((line) => line.length <= 120))

    /* ---------- 记账 */
    const old = { ...ended('done', 5), singleTake: undefined, videos: 16 }
    assert.equal(perClipOf([old, old, old]).estimated, true, '老做法的不混进平均')
    assert.equal(perClipOf([], true).images, 10, '先挑图再拍：按补画的张数估')
    assert.deepEqual(perClipOf([]), { images: 14, videos: 7, minutes: 15, estimated: true })
    const running = { ...ended('done', 9), status: 'running' as const, endedAt: undefined }
    assert.equal(mergeWorks([running], [], now)[0]!.status, 'removed', '你删掉的任务还记得做过')

    /* ---------- 没填尺寸的款整条线都不开：每天出片、补素材都不排，也不来问你；填上当天接着做 */
    now = new Date(2027, 0, 25, 9).getTime()
    products = ['1', '2', '3', '4'].map((id) => product(id))
    works = [{ ...firstImage('第一张画面不合格：首饰改小过还是太大'), ref: 'viral:big', at: now - HOUR, endedAt: now - HOUR, tooBig: true }]
    unsized = ['1']
    await aiManager.saveSettings({ autoPublish: { mode: 'off' } as any, production: { perDay: 8, parallel: 2 } as any, limits: { variants: 20 } as any })
    resetDailyProductionForTest()
    fakeProduction()
    variants = [{ id: 'big', kind: 'replenish', productId: '1', productName: 'A-1', creativeId: '7100000000000000099', title: '补素材', reason: '理由', action: { type: 'plan', source: 'creative' }, status: 'pending' }]
    await aiManager.run('manual')
    assert.equal(todays().length, 1, '补素材没开')
    assert.ok(!(await aiManager.state()).pending.some((item) => item.tool === 'variants'), '也不来问你')
    variants = []
    for (let round = 0; round < 2; round += 1) { await aiManager.produce(); finish('done'); now += 20 * 60_000 }
    assert.ok(todays().length > 4 && todays().slice(1).every((item) => item.productId !== '1'), '名额都给别的款')
    unsized = []
    for (let round = 0; round < 6; round += 1) { await aiManager.produce(); finish('done'); now += 20 * 60_000 }
    assert.ok(todays().slice(1).some((item) => item.productId === '1'), '填好当天就排上')
    assert.equal(todays().filter((item) => item.status === 'done').length, 8, '总数不多做')

    /* ---------- 每款 2 条做满就收工：不显示成出错停下；补素材、复刻也过不去 */
    now = new Date(2027, 0, 28, 9).getTime()
    works = []
    products = ['1', '2', '3'].map((id) => product(id))
    await aiManager.saveSettings({ production: { perDay: 20, productMax: 2, parallel: 2 } as any })
    resetDailyProductionForTest()
    assert.equal((await aiManager.state()).production!.target, 6, '定了 20 条，3 款只能做 6 条')
    for (let round = 0; round < 6; round += 1) { await aiManager.produce(); finish('done'); now += 20 * 60_000 }
    assert.deepEqual(perProduct(), [2, 2, 2])
    toReview = 999
    resetDailyProductionForTest()
    state = await aiManager.state()
    assert.deepEqual([state.production!.done, state.production!.target, state.production!.hold], [6, 6, undefined])
    toReview = 0
    resetDailyProductionForTest()
    const rules = (productIds: string[] = []) => context({ settings: normalizeDailyProduction({ enabled: true, perDay: 20, productMax: 2, productIds }) })
    assert.equal(await dailyProduction.full(rules(), '1'), true, '这款今天 2 条了')
    assert.equal(await dailyProduction.full(rules(), '9'), false)
    assert.equal(await dailyProduction.full(rules(['1', '2']), '9'), true, '没勾的款不开'); assert.equal(await dailyProduction.full(rules(['9']), '9'), false)
    now += DAY
    const usedRef = works.find((item) => item.productId === '1')!.creativeId!
    assert.equal(await dailyProduction.full(rules(), '1'), false, '第二天又能开'); assert.equal(await dailyProduction.full(rules(), '1', usedRef), true, '同一款 7 天内不重复照一条'); assert.equal(await dailyProduction.full(rules(), '9', usedRef), false, '别的款能用')
    vets = { [usedRef]: { sells: 'earring', problems: ['story'] } }; assert.equal(await dailyProduction.full(rules(), '9', usedRef), false, '关着「先挑图再拍」：体检不改变以前的做法')
    assert.ok((await dailyProduction.referencesOf({ id: '9', kind: 'earring' }, now)).some((item) => item.creativeId === usedRef)); vets = {}
    // 正在下载的那条也算这款的
    await dailyProduction.starting(async () => { open('1'); assert.equal(await dailyProduction.full(rules(), '1'), true); works.pop() }, '1')
    assert.equal(await dailyProduction.full(rules(), '1'), false)

    /* ---------- 正在下载参考时把「每款最多几条」调低：正在开的这条也听 */
    {
      const [keepNow, keepWorks, keepProducts] = [now, works, products]
      now += 30 * DAY; works = []; products = products.slice(0, 1)
      resetDailyProductionForTest()
      await aiManager.saveSettings({ production: { perDay: 20, productMax: 5, parallel: 6 } as any })
      let lowered = false
      fakeProduction({ download: async () => { if (works.length === 2 && !lowered) { lowered = true; await aiManager.saveSettings({ production: { productMax: 1 } as any }) } return 'ref.mp4' } })
      for (let round = 0; round < 4; round += 1) await aiManager.produce()
      assert.deepEqual([lowered, works.length], [true, 2])
      await aiManager.saveSettings({ production: { productMax: 5 } as any })
      now = keepNow; works = keepWorks; products = keepProducts
      resetDailyProductionForTest(); fakeProduction()
    }

    /* ---------- 以前全店误禁的参考：放出来，写回时清掉；现存失败任务按款重新记 */
    const dbFile = path.join(root, 'db', 'ai-manager-production.json')
    const saved2 = JSON.parse(await readFile(dbFile, 'utf8'))
    const [longBan, shortBan, byOne] = references.slice(30, 33).map((item) => item.creativeId)
    await writeFile(dbFile, JSON.stringify({ ...saved2, badReferences: { [longBan!]: now + 170 * DAY, [shortBan!]: now + 2 * DAY } }))
    works.push({ ...ended('failed', 0, '这条参考不合适：要露脸说话'), ref: 'viral:one', productId: '2', creativeId: byOne })
    resetDailyProductionForTest()
    const canUse = async (id: string) => { const list = (await dailyProduction.referencesOf({ id, kind: 'earring' }, now)).map((item) => item.creativeId); return [longBan, shortBan, byOne].map((item) => list.includes(item!)) }
    assert.deepEqual(await canUse('3'), [true, false, true]); assert.deepEqual(await canUse('2'), [true, false, false])
    const badOf = await dailyProduction.badReferences(now)
    assert.deepEqual([badOf('2').has(byOne!), badOf('3').has(byOne!), badOf('3').has(longBan!)], [true, false, false], 'Claude 派活也按款看')
    await aiManager.produce()
    const kept = JSON.parse(await readFile(dbFile, 'utf8')).badReferences
    assert.deepEqual([longBan! in kept, shortBan! in kept, `2:${byOne}` in kept, byOne! in kept], [false, true, true, false])
    finish('done')

    /* ---------- 出片再多也不挤掉别的记录，每月数不少算 */
    now = new Date(2027, 1, 5, 1).getTime()
    works = []
    products = Array.from({ length: 100 }, (_, n) => product(String(n + 1)))
    references = Array.from({ length: 300 }, (_, n) => reference(n, '1', 500 - n))
    resetDailyProductionForTest()
    fakeProduction()
    await aiManager.saveSettings({ production: { perDay: 200, parallel: 6 } as any })
    const others = (await aiManager.state()).actions.filter((item) => !item.key?.startsWith('production:')).length
    assert.ok(others > 0)
    for (let day = 0; day < 3; day += 1) {
      for (let guard = 0; todays().length < 200 && guard < 60; guard += 1) { await aiManager.produce(); finish('done') }
      if (day < 2) now += DAY
    }
    state = await aiManager.state()
    assert.equal(works.length, 600)
    const givenTo = new Map<string, Set<string>>()
    for (const work of works) { const key = `${new Date(work.at).toDateString()} ${work.creativeId}`; givenTo.set(key, (givenTo.get(key) || new Set()).add(work.productId)) }
    assert.equal(Math.max(...[...givenTo.values()].map((item) => item.size)), 1, '真跑三天，一条参考一天只给 1 款')
    assert.equal(new Set(works.map((item) => `${item.productId}:${item.creativeId}`)).size, 600, '同一款没有重复的参考')
    assert.equal(Object.keys(JSON.parse(await readFile(dbFile, 'utf8')).uses).length >= 590, true, '用过的都记下来')
    assert.equal(state.stats.tasksThisMonth, 600, '清掉的记录也算进本月')
    assert.equal(state.actions.filter((item) => !item.key?.startsWith('production:')).length, others)
    assert.equal(state.actions.filter((item) => item.key?.startsWith('production:')).length, 50)

    function setAiManagerRestart() {
      resetDailyProductionForTest()
    }
    console.log('daily production smoke passed')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
