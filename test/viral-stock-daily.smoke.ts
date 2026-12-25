/**
 * 先挑图再拍：关着不变、补图→挑→等人→点了→拍、没图不拍、上限和刹车、重启不重画、中途关掉、第二关没答上来。
 * 画图、看图、拍视频都是假的，不联网、不花钱。运行：npx tsx test/viral-stock-daily.smoke.ts
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const root = mkdtempSync(join(tmpdir(), 'viral-stock-daily-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
const HOUR = 3_600_000
const DAY = 24 * HOUR
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const { DAILY_PRODUCTION_DEFAULTS, normalizeDailyProduction, productionDrawLimit } = await import('../src/shared/dailyProduction')
  const { planStockRefill } = await import('../src/shared/viralImageStock')
  const look = await import('../src/main/modules/viral-shoot/stockLook')
  const { parseSameShoot } = await import('../src/main/modules/viral-shoot/pickGate')
  const { imageStock } = await import('../src/main/modules/viral-shoot/imageStock')
  const { viralShootService: shoot, setViralShootTestDependencies, resetViralShootForTest } = await import('../src/main/modules/viral-shoot/service')
  const { dailyProduction, setDailyProductionTestDependencies, resetDailyProductionForTest } = await import('../src/main/modules/ai-manager/dailyProduction')
  const { stockDaily, setStockDailyTestDependencies, resetStockDailyForTest, STOCK_NEEDS_YOU } = await import('../src/main/modules/ai-manager/stockDaily')
  const { stockDrawJobs, viralWorks } = await import('../src/main/modules/ai-manager/viralWork')
  const { aiManager, setAiManagerTestDependencies } = await import('../src/main/modules/ai-manager/service')
  const { relayAllows } = await import('../src/shared/cloud/relay')

  /* ---------- 设置兼容旧数据；网页不能重新打开 */
  assert.equal(DAILY_PRODUCTION_DEFAULTS.pickFirst, false)
  assert.deepEqual([normalizeDailyProduction({ enabled: true, perDay: 9 }).pickFirst, normalizeDailyProduction({ pickFirst: 'yes' }).pickFirst, normalizeDailyProduction({ pickFirst: true }).pickFirst], [false, false, true])
  assert.deepEqual(['aiManagerStockPanel', 'aiManagerStockJudge', 'aiManagerStockRestart'].map((name) => relayAllows('contentHub', name)), [true, true, false])
  assert.equal(STOCK_NEEDS_YOU, true, '考卷没达标前要人看')
  assert.deepEqual([parseSameShoot('{"person":"same","place":"same"}'), parseSameShoot('{"person":"same","place":"unclear"}'), parseSameShoot('不知道')], [true, false, null])

  /* ---------- 短标签：答对了换衣服；没答上来按文字认，不耽误画 */
  const card = { suitable: true, reason: '', summary: '', person: 'a young woman, brown hair, nude nails, red wool sweater', room: 'a wooden desk at home with a cup', light: 'phone flash', captions: ['a'], shots: [{ action: 'hold' }] } as never
  const input = { card, kind: 'earring' as const, combos: [{ pose: 'hold' as const, scene: 'home_desk' }], outfits: ['white cotton shirt', 'cream knit cardigan'] }
  const choices = look.outfitChoices(input.outfits)
  assert.ok(!choices.includes('white cotton shirt') && !choices.includes('cream knit cardigan'))
  assert.equal(look.outfitChoices([...look.STOCK_OUTFITS])[0], look.STOCK_OUTFITS.at(-1), '都穿过了，最久没穿的先')
  assert.match(look.lookPrompt(input, choices), /used lately: home_desk/)
  const good = await look.varyLook(input, async () => JSON.stringify({ scene: 'home_vanity', outfit: choices[0], person: `a young woman, brown hair, nude nails, ${choices[0]}`, room: 'a dressing table at home with a jar' }))
  assert.deepEqual(good.labels, { scene: 'home_vanity', outfit: choices[0], light: 'flash' })
  const plain = await look.varyLook(input, async () => { throw new Error('断网') })
  assert.deepEqual([plain.person, plain.labels], [(card as any).person, { scene: 'home_desk', outfit: 'red sweater', light: 'flash' }])
  assert.equal(look.parseLook(JSON.stringify({ scene: 'moon', outfit: choices[0], person: 'x'.repeat(60), room: 'y'.repeat(60) }), input, choices), null)

  /* ---------- 假的爆款拍法：真任务、真图库，只是平台是假的 */
  const reference = join(root, 'ref.mp4')
  writeFileSync(reference, 'video')
  const calls = { read: 0, draw: 0, submit: 0, checks: 0, same: 0, vet: [] as string[], downloads: 0 }
  let vary = 0
  let drawGate: Promise<void> | null = null
  let cardGate: Promise<void> | null = null
  let sceneOf = () => `scene ${++vary}`
  const shotOf = (action: string, setup: number) => ({ id: `s${setup}`, startSec: setup * 5, endSec: setup * 5 + 4, frameSec: 1, action, setup, framing: 'f', motion: 'm', faceVisible: false })
  const poses = [['worn', 'hold'], ['tray', 'touch'], ['rest', 'pair'], ['turn', 'compare']]
  const engine = {
    readyProduct: async (item: object) => ({ product: item, photoSmall: false }), productFiles: async () => ['p.jpg'],
    readCard: async () => { calls.read += 1; if (cardGate) await cardGate; const [a, b] = poses[calls.read % poses.length]!; return { suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [shotOf(a!, 1), shotOf(b!, 2)] } },
    varyCard: async () => ({ person: 'p', room: 'r', labels: { scene: sceneOf(), outfit: `outfit ${vary}`, light: 'soft' } }),
    checkCaptions: async ({ captions }: any) => ({ ok: true, captions, reason: '' }), rewriteCaptions: async () => [], forgetKit: async () => undefined,
    productKit: async () => ({ images: ['p.jpg'], design: 'bow stud', mm: 12 }),
    makeImage: async ({ outPath }: { outPath: string }) => {
      calls.draw += 1
      if (drawGate) await drawGate
      let state = calls.draw * 7919 + 1
      const data = Buffer.from(Array.from({ length: 108 }, () => (state = (state * 1103515245 + 12345) % 2147483648) % 256))
      await sharp(data, { raw: { width: 9, height: 12, channels: 1 } }).resize(90, 120, { kernel: 'nearest' }).png().toFile(outPath)
      return { tooBig: false, images: 1 }
    },
    checkImage: async () => ({ ok: true, reason: '', bottom: 0.6 }), videoModels: async () => ['m1'], submitVideo: async () => `t${++calls.submit}`,
    queryVideo: async () => ({ status: 'succeeded', url: 'u' }), download: async (_url: string, path: string) => writeFileSync(path, 'v'),
    checkVideo: async () => ({ same: true, confidence: 0.9, reason: '' }), compose: async ({ outPath }: any) => writeFileSync(outPath, 'final'), checkFinal: async () => [], clipSeconds: async () => 5,
  } as never

  let now = Date.now()
  let products = ['1', '2'].map((id) => ({ id, name: `A-${id}`, kind: 'earring' as const, hasImage: true, imageUrl: `${id}.jpg`, tiktokIds: [`t${id}`] }))
  let references = Array.from({ length: 40 }, (_, n) => ({ creativeId: String(7_000_000_000_000 + n), productId: String((n % 2) + 1), kind: 'earring' as const, source: 'ad' as const, orders: 100 - n, roi: 4, why: '出过单' }))
  let spent = 0
  let freeBytes = 100 * 1024 ** 3
  let oldStarts = 0
  let oldWorks: any[] = []
  let vets: Record<string, any> = {}
  let vetFails = false
  let verdict: (path: string) => { ok: boolean | null; faults: string[]; dropped: string[] } = () => ({ ok: true, faults: [], dropped: [] })
  let onCheck: () => Promise<void> = async () => undefined
  let same: boolean | null = true
  let needsYou = true
  const install = () => {
    setViralShootTestDependencies({ engine, listProducts: async () => ['1', '2', '3', '4', '5', '6'].map((id) => ({ id, name: `A-${id}`, type: 'earring' })) as never, pollMs: 1, redoGuard: async () => undefined, now: () => now })
    setDailyProductionTestDependencies({
      products: async () => products, stock: async () => new Map(), references: async () => references, results: async () => [], toReview: async () => 0, freeBytes: async () => freeBytes, spentToday: async () => spent,
      download: async () => { calls.downloads += 1; return reference }, works: async () => { const real = await viralWorks(); return { works: [...real.works, ...oldWorks], inFlight: real.inFlight + oldWorks.length } },
      start: async ({ productId }) => { oldStarts += 1; oldWorks.push({ ref: `viral:old${oldStarts}`, productId, at: now, status: 'running', images: 0, videos: 0 }); return { projectId: `viral:old${oldStarts}` } }, setParallel: async () => undefined,
      publishCapacity: async () => 12, stockToPublish: async () => ({ pending: 0, waiting: 0, stuck: 0 }), unsized: async () => [], sampled: async () => [], vets: async () => vets,
    })
    setStockDailyTestDependencies({
      needsYou, vets: async () => vets,
      check: async ({ imagePath, stop }) => { calls.checks += 1; assert.ok(existsSync(imagePath)); await onCheck(); return stop() ? { ok: null, faults: [], dropped: [] } : verdict(imagePath) },
      same: async ({ paths }) => { calls.same += 1; assert.equal(paths.length, 2); return same },
      vet: async (list) => { calls.vet.push(...list.map((item) => item.creativeId)); if (!vetFails) for (const item of list) vets[item.creativeId] = { version: 1, sells: 'earring', pose: 'worn', poses: ['worn'], scene: 'home', problems: [] }; return { failed: vetFails ? list : [] } },
    })
  }
  install()
  setAiManagerTestDependencies({
    now: () => now, autopilotProposals: async () => [], gmv: () => ({ recommendations: [], campaigns: [] }), gmvAlerts: () => [], topFixes: async () => undefined as any,
    adTotals: () => ({ gmv: 0, cost: 0, adSource: 'campaign', dataThrough: '', currency: 'VND', recent: null, adIssue: null }), adConnection: () => 'none', adSyncedAt: () => now, todaySpend: async () => null, adRange: () => ({ gmv: 0, cost: 0, currency: 'VND' }),
    productDaily: () => [], creativeDaily: () => [], margins: () => new Map(), productNames: async () => new Map(), localProducts: async () => new Map(), productImages: () => new Map(), isViralProduct: async () => true,
    reviewPending: async () => 0, publishTasks: async () => [], publishDrafts: async () => [], researchPicks: async () => [], cloneReferences: async () => [], productCategories: async () => new Map(), ownVideos: async () => null,
  } as never)
  const restart = () => { resetViralShootForTest(); resetDailyProductionForTest(); resetStockDailyForTest(); install() }
  const settle = async () => { for (let i = 0; i < 2000; i += 1) { if (!(await stockDrawJobs()).some((job) => job.status === 'running') && !(await shoot.list()).some((job) => job.status === 'running' || job.status === 'analyzing')) { await wait(20); return } await wait(5) } throw new Error('一直没停') }
  const production = (patch: object) => aiManager.saveSettings({ production: patch as never })
  const draws = async () => (await stockDrawJobs()).length

  /* ---------- 关着：照旧现画现拍，图库一张不画、一份体检都不做 */
  await aiManager.saveSettings({ enabled: true, mode: 'auto', useAi: false, areas: { creators: false } as never })
  await production({ enabled: true, perDay: 2, parallel: 2 })
  assert.equal(await aiManager.produceStock(), 0)
  assert.equal(await aiManager.produce(), 2)
  assert.deepEqual([oldStarts, calls.read, calls.checks, calls.vet.length, (await imageStock.list()).length, await draws()], [2, 0, 0, 0, 0, 0])
  assert.deepEqual(await aiManager.stockPanel(), { enabled: false, needsYou: true, rows: [], waiting: [] })

  /* ---------- 打开：没图不拍，也不回退到现画现拍；店长自己补素材也不再现画 */
  now += DAY
  resetDailyProductionForTest()
  install()
  await production({ pickFirst: true })
  oldStarts = 0
  oldWorks = []
  assert.equal(await aiManager.produce(), 0)
  assert.equal(oldStarts, 0)
  let panel = await aiManager.stockPanel()
  assert.equal(panel.enabled, true)
  assert.match(panel.note!, /「A-1」「A-2」图库里没有能用的图，先不拍/)
  assert.deepEqual(panel.rows.map((row) => [row.productId, row.target, row.ready, row.waiting, row.drawing]), [['1', 0, 0, 0, false], ['2', 0, 0, 0, false]], '没图的款不占今天的名额')

  // 补图：先体检再画；一天 2 条的张数上限只容得下一组一组地画；不算出片条数，也不进列表
  assert.equal(await aiManager.produceStock(), 1)
  assert.ok(calls.vet.length > 0 && calls.vet.length <= 6, '每次只体检几条')
  assert.equal(await aiManager.produceStock(), 0, '还在画，不重复开')
  await settle()
  assert.equal(await draws(), 1)
  assert.deepEqual([(await viralWorks()).works.length, (await shoot.list()).length, await dailyProduction.countToday(now)], [0, 0, 0], '画图不占出片条数、不进审核')

  // 挑：没问过第二关的不给人看；过了的等人看，两张确认是同一个人同一个地方才在一组
  assert.equal((await aiManager.stockPanel()).waiting.length, 0)
  verdict = () => ({ ok: true, faults: [], dropped: ['the post: the real one has a; the new picture shows b'] })
  for (let round = 0; round < 3; round += 1) { await aiManager.produceStock(); await settle() }
  const jobs = await stockDrawJobs()
  assert.deepEqual([new Set(jobs.map((job) => job.creativeId)).size, jobs.map((job) => job.productId).sort()], [2, ['1', '2']])
  panel = await aiManager.stockPanel()
  assert.deepEqual([calls.checks, calls.same, panel.waiting.length, panel.waiting[0]!.images.length], [4, 2, 2, 2])
  assert.match(panel.waiting[0]!.images[0]!.doubt!, /^[^a-z]*请放大比一比$/i)
  assert.equal(panel.waiting[0]!.productImage, `${panel.waiting[0]!.productId}.jpg`)
  assert.match(panel.note!, /在等你看/)
  assert.equal(await aiManager.produce(), 0, '人没点之前不拍')

  // 人点：漏一张不收；点过的不能再点；点了合格才拍
  const first = panel.waiting.find((group) => group.productId === '1')!
  await assert.rejects(aiManager.stockJudge({ groupId: first.groupId, images: { [first.images[0]!.id]: true } }), /还有没选/)
  panel = await aiManager.stockJudge({ groupId: first.groupId, images: Object.fromEntries(first.images.map((image) => [image.id, true])) })
  await assert.rejects(aiManager.stockJudge({ groupId: first.groupId, images: {} }), /已经处理过/)
  assert.equal(panel.rows.find((row) => row.productId === '1')!.ready, 1)
  const readBefore = calls.read
  const drawBefore = calls.draw
  assert.equal(await aiManager.produce(), 1)
  await settle()
  const [film] = await shoot.list()
  assert.deepEqual([film!.status, film!.productId, film!.stock!.imageIds.length, oldStarts, calls.read, calls.draw], ['done', '1', 2, 0, readBefore, drawBefore], '拍的时候不再画图')
  assert.equal(await dailyProduction.countToday(now), 1)
  assert.equal(await aiManager.produce(), 0, 'A-1 今天够了，A-2 没有点过的图')

  // 不合格的丢掉，记进合格率
  const second = panel.waiting.find((group) => group.productId === '2')!
  await aiManager.stockJudge({ groupId: second.groupId, images: Object.fromEntries(second.images.map((image) => [image.id, false])) })
  assert.ok(second.images.every((image) => !!image))
  assert.ok((await imageStock.list('2')).filter((image) => second.images.some((one) => one.id === image.id)).every((image) => image.status === 'discarded' && image.verdict?.ok === false && image.verdict.by === 'you'))

  /* ---------- 重启：不重画、不重问、不重拍 */
  await settle()
  const count = async () => [await draws(), calls.draw, (await shoot.list()).length]
  spent = 5
  await production({ maxCredits: 5 })
  const before = await count()
  const checksBefore = calls.checks
  restart()
  assert.equal(await aiManager.produceStock(), 0, '花到上限：不挑也不画')
  assert.equal(await aiManager.produce(), 0)
  assert.deepEqual([await count(), calls.checks], [before, checksBefore])
  assert.match((await aiManager.stockPanel()).note!, /花费上限/)
  await production({ maxCredits: 0 })
  freeBytes = 1024
  restart()
  assert.equal(await aiManager.produceStock(), 0)
  assert.match((await aiManager.stockPanel()).note!, /磁盘/)
  freeBytes = 100 * 1024 ** 3
  await aiManager.saveSettings({ goals: { monthlyTaskCap: 1 } as never })
  assert.equal(await aiManager.produceStock(), 0, '刹车时不画')
  await aiManager.saveSettings({ goals: { monthlyTaskCap: 500 } as never })

  /* ---------- 画到一半关软件：接着画同一组，不另开一组 */
  for (const image of await imageStock.list()) await imageStock.discard([image.id], '测试清空')
  now += DAY
  products = [{ ...products[0]!, id: '3', name: 'A-3', tiktokIds: ['t3'] }]
  restart()
  let release: () => void = () => undefined
  cardGate = new Promise((resolve) => { release = resolve })
  const opened = await draws()
  assert.equal(await aiManager.produceStock(), 1)
  restart()
  cardGate = null
  assert.equal(await aiManager.produceStock(), 0, '重启后那组还在，不再开')
  release()
  await settle()
  assert.equal(await draws(), opened + 1)

  /* ---------- 第二关没答上来：不算合格，过一会再问，问满就不要；不算进合格率 */
  verdict = () => ({ ok: null, faults: [], dropped: [] })
  const rate = async () => (await imageStock.list('3')).filter((image) => image.verdict).length
  calls.checks = 0
  await aiManager.produceStock()
  assert.equal(calls.checks, 2)
  assert.equal((await aiManager.stockPanel()).waiting.length, 0)
  restart()
  await aiManager.produceStock()
  assert.equal(calls.checks, 2, '没到时间不再问，重启也一样')
  assert.equal((await aiManager.stockPanel()).rows[0]!.ready, 0)
  // 其中一张先答上来了：下次只问另一张
  let asked = 0
  verdict = () => ({ ok: asked++ ? null : true, faults: [], dropped: [] })
  now += 11 * 60_000
  await aiManager.produceStock()
  assert.equal(calls.checks, 4)
  verdict = () => ({ ok: null, faults: [], dropped: [] })
  const drawsNow = await draws()
  for (const minutes of [31, 121]) { now += minutes * 60_000; await aiManager.produceStock() }
  assert.equal(calls.checks, 6)
  assert.equal(await draws(), drawsNow, '没挑完不给这款画新的')
  now += 361 * 60_000
  await production({ perDay: 2 })
  cardGate = new Promise((resolve) => { release = resolve })
  await aiManager.produceStock()
  const third = await imageStock.list('3')
  assert.deepEqual([third.filter((image) => image.dropped).length, await rate(), (await aiManager.stockPanel()).waiting.map((group) => group.images.length)], [1, 0, [1]], '答上来的那张照样给人看')

  /* ---------- 中途关掉：还没花钱的马上停，正在问的不记、不再开新的 */
  const running = (await stockDrawJobs()).filter((job) => job.status === 'running')
  assert.deepEqual(running.map((job) => job.images), [0])
  await production({ pickFirst: false })
  assert.ok((await stockDrawJobs()).every((job) => job.status !== 'running'), '排着没画的停掉')
  cardGate = null
  release()
  await settle()
  verdict = () => ({ ok: true, faults: [], dropped: [] })
  now += DAY
  products = [{ ...products[0]!, id: '4', name: 'A-4', tiktokIds: ['t4'] }]
  restart()
  await production({ pickFirst: true })
  await aiManager.produceStock()
  await settle()
  const pending = (await imageStock.list('4')).filter((image) => image.status === 'pending')
  assert.equal(pending.length, 2)
  onCheck = async () => { await production({ enabled: false }) }
  const had = await draws()
  calls.checks = 0
  assert.equal(await aiManager.produceStock(), 0)
  onCheck = async () => undefined
  assert.deepEqual([calls.checks, await draws()], [1, had], '问到一半关掉：不接着问、不开新的')
  assert.ok((await imageStock.list('4')).every((image) => image.status === 'pending' && !image.picked))
  assert.match((await aiManager.stockPanel()).note!, /没打开/)
  await production({ enabled: true })
  await aiManager.saveSettings({ enabled: false })
  calls.checks = 0
  assert.equal(await aiManager.produceStock(), 0)
  assert.deepEqual([calls.checks, await draws()], [0, had], '店长总开关关了，挑和画都停')
  await aiManager.saveSettings({ enabled: true })

  /* ---------- 不是同一个人、没答上来：拆开各拍各的。不用人看时直接合格 */
  same = null
  needsYou = false
  restart()
  await aiManager.produceStock()
  const four = (await imageStock.list('4')).filter((image) => image.status === 'ready')
  assert.deepEqual([four.length, new Set(four.map((image) => image.groupId)).size, four[0]!.verdict!.by], [2, 2, 'auto'])
  // 照同一条参考拆开的两张，7 天内只用得上一张，不算两条的货
  assert.equal((await aiManager.stockPanel()).rows[0]!.ready, 1)
  await settle()
  await production({ perDay: 1 })
  assert.equal(await aiManager.produce(), 1)
  await settle()
  assert.equal((await shoot.list())[0]!.stock!.imageIds.length, 1)

  /* ---------- 第二关没过的丢掉记原因；体检没成照样画；一天的张数上限 */
  now += 2 * DAY
  products = [{ ...products[0]!, id: '5', name: 'A-5', tiktokIds: ['t5'] }]
  vets = {}
  vetFails = true
  verdict = () => ({ ok: false, faults: ['the post: wrong'], dropped: [] })
  restart()
  const dayDraw = calls.draw
  calls.vet.length = 0
  for (let round = 0; round < 12; round += 1) { await aiManager.produceStock(); await settle() }
  assert.ok(calls.vet.length > 0 && new Set(calls.vet).size === calls.vet.length, '没体检成的过一阵才再看')
  const used = calls.draw - dayDraw
  assert.ok(used > 0 && used <= productionDrawLimit(1), `一天画了 ${used} 张`)
  const five = await imageStock.list('5')
  assert.ok(five.length > 0 && five.every((image) => image.status === 'discarded' && image.verdict?.ok === false && image.verdict.detail))
  assert.match((await aiManager.stockPanel()).note!, /上限/)

  /* ---------- 画出来只会重复的参考不花钱画；连着几条都这样，今天不再试 */
  now += 2 * DAY
  products = [{ ...products[0]!, id: '6', name: 'A-6', tiktokIds: ['t6'] }]
  await production({ perDay: 10 })
  verdict = () => ({ ok: true, faults: [], dropped: [] })
  needsYou = true
  sceneOf = () => 'same place'
  restart()
  for (let round = 0; round < 16; round += 1) { await aiManager.produceStock(); await settle() }
  const six = (await imageStock.list('6')).filter((image) => image.status !== 'discarded')
  assert.equal(new Set(six.map((image) => image.pose)).size, six.length, '同一个地方，摆法都不重复')
  const repeated = (await stockDrawJobs()).filter((job) => job.productId === '6' && job.status === 'failed')
  assert.ok(repeated.every((job) => job.images === 0 && /最近都拍过/.test(job.error!)) && repeated.length <= 3)

  /* ---------- 连着 20 张不合格停款；重新打开 */
  const bad = Array.from({ length: 20 }, () => ({ shot: shotOf('hold', 1) as never, reason: '多一颗钻' }))
  for (const image of six) await imageStock.discard([image.id], '测试清空')
  await imageStock.add({ batchId: 'bad', productId: '6', productName: 'A-6', kind: 'earring', card, images: [], failures: bad, now: now + 1 })
  now += 1000
  panel = await aiManager.stockPanel()
  assert.match(panel.rows[0]!.stopped!, /连着画了 20 张/)
  now += 1000
  panel = await aiManager.stockRestart('6')
  assert.equal(panel.rows[0]!.stopped, undefined)
  await assert.rejects(stockDaily.restart('', now), /没有选商品/)

  /* ---------- 等人看的当合格算，不会没人看就一直画；积压多了先不画 */
  const image = (over: object) => ({ id: Math.random().toString(), groupId: Math.random().toString(), batchId: 'b', createdAt: now, productId: 'n', pose: 'hold', scene: Math.random().toString(), outfit: 'o', status: 'pending', ...over }) as never
  assert.equal(planStockRefill([1, 2].map(() => image({ picked: { at: now } })), [{ productId: 'n', perDay: 1 }], { now })[0]!.draw, 0)
  assert.ok(planStockRefill([1, 2].map(() => image({})), [{ productId: 'n', perDay: 1 }], { now })[0]!.draw > 0)
  const picture = (await imageStock.list('4')).find((item) => item.path && existsSync(item.path))!.path!
  for (let i = 0; i < 10; i += 1) {
    const [added] = await imageStock.add({ batchId: `wait${i}`, productId: '1', productName: 'A-1', kind: 'earring', card, images: [{ shot: shotOf('hold', 1) as never, path: picture }], now })
    await imageStock.picked(added!.groupId, { now })
  }
  const total = await draws()
  await aiManager.produceStock()
  assert.equal(await draws(), total)
  assert.match((await aiManager.stockPanel()).note!, /等你看的图有 11 组/)

  /* ========== 审查找出来的问题，一条一条防住 */
  const clear = async () => { for (const item of await imageStock.list()) if (item.status === 'pending' || item.status === 'ready') await imageStock.discard([item.id], '测试清空') }
  const fresh = async (ids: string[], patch: object) => {
    await clear()
    now += 20 * DAY
    products = ids.map((id) => ({ id, name: `A-${id}`, kind: 'earring' as const, hasImage: true, imageUrl: `${id}.jpg`, tiktokIds: [`t${id}`] }))
    oldWorks = []
    vets = {}
    vetFails = false
    needsYou = true
    verdict = () => ({ ok: true, faults: [], dropped: [] })
    sceneOf = () => `scene ${++vary}`
    restart()
    await production({ enabled: true, pickFirst: true, ...patch })
  }
  let seed = 5
  const picturePath = join(root, 'pic.png')
  const addReady = async (productId: string, scene: string, pose = 'hold', referenceId?: string) => {
    let state = ++seed * 7919
    await sharp(Buffer.from(Array.from({ length: 108 }, () => (state = (state * 1103515245 + 12345) % 2147483648) % 256)), { raw: { width: 9, height: 12, channels: 1 } }).resize(90, 120, { kernel: 'nearest' }).png().toFile(picturePath)
    const [added] = await imageStock.add({ batchId: `ready${seed}`, productId, productName: `A-${productId}`, kind: 'earring', card, scene, images: [{ shot: shotOf(pose, 1) as never, path: picturePath }], referencePath: reference, ...(referenceId ? { referenceId } : {}), now })
    await imageStock.judge(added!.groupId, { images: { [added!.id]: { ok: true } }, now })
  }
  const rowOf = async (id: string) => (await aiManager.stockPanel()).rows.find((row) => row.productId === id)!
  /** 假的画图任务和开画 */
  type Draw = { before?: number; id: string; productId: string; creativeId?: string; kind: 'earring'; at: number; endedAt: number; status: 'running' | 'done' | 'failed' | 'removed'; error?: string; images: number }
  let fakeDraws: Draw[] = []
  let refills: Array<{ productId: string; perDay: number; ref: string }> = []
  let refillResult: () => { jobIds: string[]; skipped?: string } = () => ({ jobIds: ['x'] })
  const fakeStock = (over: object = {}) => setStockDailyTestDependencies({
    needsYou: true, vets: async () => vets, vet: async () => ({ failed: [] }), check: async () => ({ ok: null, faults: [], dropped: [] }), same: async () => null, draws: async () => structuredClone(fakeDraws), stopDraw: async () => undefined,
    refill: async ({ productId, perDay, reference: { sourceRef } }) => {
      refills.push({ productId, perDay, ref: sourceRef.replace(/^creative-ad:/, '') })
      const result = refillResult()
      if (result.jobIds.length) fakeDraws.push({ id: `d${refills.length}`, productId, creativeId: sourceRef.replace(/^creative-ad:/, ''), kind: 'earring', at: now, endedAt: now, status: 'done', images: 2 })
      return result
    }, ...over,
  })

  // 1. 每天 1 条，A-2 停了、排在前面：有图的 A-1 照样拍
  await fresh(['1', '2'], { perDay: 1 })
  await addReady('1', 'okA')
  oldWorks = [{ ref: 'viral:y', productId: '1', at: now - 2 * DAY, endedAt: now - 2 * DAY, status: 'done', images: 0, videos: 2 }]
  await imageStock.add({ batchId: 'bad2', productId: '2', productName: 'A-2', kind: 'earring', card, images: [], failures: bad, now })
  // 上面这条是做完的，不算正在做
  setDailyProductionTestDependencies({ products: async () => products, stock: async () => new Map(), references: async () => references, results: async () => [], toReview: async () => 0, freeBytes: async () => freeBytes, spentToday: async () => 0, works: async () => { const real = await viralWorks(); return { works: [...real.works, ...oldWorks], inFlight: real.inFlight } }, unsized: async () => [], sampled: async () => [], vets: async () => vets })
  panel = await aiManager.stockPanel()
  assert.deepEqual(panel.rows.map((row) => [row.productId, row.target, Boolean(row.stopped), row.why]).sort(), [['1', 1, false, undefined], ['2', 0, true, undefined]])
  assert.equal(await aiManager.produce(), 1)
  await settle()
  assert.equal((await shoot.list())[0]!.productId, '1')

  // 1. 20 款、每天 5 条：有图的 3 款排在最后也拍满；画图的钱只花在三天里轮得到的 15 款上，每款一组
  await fresh(Array.from({ length: 20 }, (_, n) => String(n + 101)), { perDay: 5, parallel: 6 })
  const stockedIds = ['118', '119', '120']
  for (const id of stockedIds) for (const n of [1, 2]) await addReady(id, `${id}-${n}`, ['hold', 'worn', 'rest', 'touch', 'pair', 'turn'][(Number(id) - 118) * 2 + n - 1])
  const filmed: string[] = []
  let filmWorks: any[] = []
  const fakeFilms = (over: object = {}) => setDailyProductionTestDependencies({
    products: async () => products, stock: async () => new Map(), references: async () => references, results: async () => [], toReview: async () => 0, freeBytes: async () => freeBytes, spentToday: async () => 0, download: async () => reference,
    works: async () => ({ works: filmWorks, inFlight: 0 }), setParallel: async () => undefined, unsized: async () => [], sampled: async () => [], vets: async () => vets,
    startStock: async ({ productId, dailyCount, avoidRefs }) => {
      const jobId = `film${seed}-${filmed.length}`
      const got = await imageStock.take({ jobId, productId, dailyCount, avoidRefs, now })
      if ('reason' in got) return got
      filmed.push(productId)
      filmWorks.push({ ref: `viral:${jobId}`, productId, creativeId: undefined, at: now, endedAt: now, status: 'done', images: 0, videos: 1, stock: true })
      return { projectId: `viral:${jobId}` }
    }, ...over,
  })
  fakeFilms()
  const targets = (await aiManager.stockPanel()).rows.filter((row) => row.target).map((row) => [row.productId, row.target])
  assert.deepEqual([targets.length, targets.reduce((sum, [, count]) => sum + Number(count), 0)], [3, 5])
  assert.equal((await aiManager.state()).production!.target, 5)
  assert.equal(await aiManager.produce(), 5)
  assert.ok(filmed.every((id) => stockedIds.includes(id)))
  await fresh(Array.from({ length: 20 }, (_, n) => String(n + 101)), { perDay: 5, parallel: 6 })
  filmWorks = []
  references = Array.from({ length: 60 }, (_, n) => ({ creativeId: String(7_000_000_000_000 + n), productId: '', kind: 'earring' as const, source: 'ad' as const, orders: 100 - n, roi: 4, why: '出过单' }))
  fakeFilms()
  fakeStock()
  // 每次画完就有 2 张在等人看；画了 0 张花费，免得撞到一天的上限
  refillResult = () => ({ jobIds: ['x'] })
  for (let round = 0; round < 6; round += 1) {
    const from = refills.length
    await aiManager.produceStock()
    for (const { productId } of refills.slice(from)) {
      const [added] = await imageStock.add({ batchId: `draw${productId}`, productId, productName: productId, kind: 'earring', card, scene: productId, images: [{ shot: shotOf('hold', 1) as never, path: picture }], now })
      await imageStock.picked(added!.groupId, { now })
    }
    for (const job of fakeDraws) job.images = 0
    // 等看的多了会先停：点掉合格，图进库
    for (const group of (await aiManager.stockPanel()).waiting) await imageStock.judge(group.groupId, { images: Object.fromEntries(group.images.map((one) => [one.id, { ok: true }])), now })
  }
  assert.equal(new Set(refills.map((item) => item.productId)).size, 15, '轮不到的 5 款不花钱画')
  assert.ok(refills.every((item) => item.perDay <= 1))
  assert.equal(refills.length, 15, '每款只画一组')

  // 2. 开画报错：隔 30 分钟、2 小时再试，一天 3 次为止，重启也记得；第二天再来
  await fresh(['1'], { perDay: 2, parallel: 2 })
  fakeDraws = []; refills = []; filmWorks = []
  refillResult = () => ({ jobIds: [], skipped: '磁盘写不进去' })
  fakeFilms(); fakeStock()
  await aiManager.produceStock()
  await aiManager.produceStock()
  assert.equal(refills.length, 1, '没到时间不再试')
  assert.match((await rowOf('1')).why!, /今天开画 1 次都没开成，过一阵再试：磁盘写不进去/)
  const noon = new Date(now); noon.setHours(9, 0, 0, 0); now = noon.getTime() + DAY
  refills = []
  for (const minutes of [0, 31, 121, 121, 121]) { now += minutes * 60_000; resetStockDailyForTest(); await aiManager.produceStock() }
  assert.equal(refills.length, 3)
  assert.match((await rowOf('1')).why!, /今天开画 3 次都没开成，明天再试/)
  now += DAY
  assert.equal((await rowOf('1')).why, undefined)
  refillResult = () => ({ jobIds: ['x'] })
  assert.equal(await aiManager.produceStock(), 1)

  // 2. 参考都下载不了、用光了、当天几条不合适
  await fresh(['1'], { perDay: 2, parallel: 2 })
  fakeDraws = []; refills = []
  let tries = 0
  fakeFilms({ download: async () => { tries += 1; throw new Error('fetch failed') } }); fakeStock()
  await aiManager.produceStock(); await aiManager.produceStock()
  assert.deepEqual([tries, refills.length], [3, 0], '下载不了也隔一阵再试')
  assert.match((await rowOf('1')).why!, /参考视频都没下载下来.*fetch failed/)
  await fresh(['1'], { perDay: 2, parallel: 2 })
  references = references.slice(0, 1)
  fakeDraws = [{ id: 'u', productId: '1', creativeId: references[0]!.creativeId, kind: 'earring', at: now, endedAt: now, status: 'done', images: 2 }]
  fakeFilms(); fakeStock()
  await aiManager.produceStock()
  assert.match((await rowOf('1')).why!, /参考都用过了/)
  references = []
  now += DAY; fakeFilms(); fakeDraws = []
  await aiManager.produceStock()
  assert.match((await rowOf('1')).why!, /没有同品类的爆款参考/)
  references = Array.from({ length: 40 }, (_, n) => ({ creativeId: String(7_000_000_000_000 + n), productId: '', kind: 'earring' as const, source: 'ad' as const, orders: 100 - n, roi: 4, why: '出过单' }))
  await fresh(['1'], { perDay: 2, parallel: 2 })
  fakeDraws = [1, 2, 3].map((n) => ({ id: `n${n}`, productId: '1', creativeId: String(8_000_000_000_000 + n), kind: 'earring' as const, at: now, endedAt: now, status: 'failed' as const, error: '这条参考不合适：要露脸说话', images: 0 }))
  fakeFilms(); fakeStock()
  assert.match((await rowOf('1')).why!, /3 条参考都不合适/)

  // 2. 有合格的图却被取图规则拦下：写明是哪条规则，名额让给别的款
  await fresh(['1', '2'], { perDay: 1, parallel: 2 })
  fakeDraws = []; filmWorks = []; filmed.length = 0
  await addReady('1', 'same')
  await imageStock.take({ jobId: 'old', productId: '1', dailyCount: 9, now: now - 2 * DAY })
  await imageStock.filmed('old', now - 2 * DAY)
  await addReady('1', 'same')
  await addReady('2', 'other')
  fakeFilms(); fakeStock()
  assert.match((await rowOf('1')).why!, /7 天内拍过同样的摆法和场景/)
  await aiManager.produce()
  assert.deepEqual(filmed, ['2'])
  await fresh(['1', '2', '3'], { perDay: 3, parallel: 6 })
  const shared = references[5]!.creativeId
  await addReady('3', 'full', 'worn', `creative-ad:${shared}`)
  filmWorks = ['1', '2'].map((id) => ({ ref: `viral:f${id}`, productId: id, creativeId: shared, at: now, endedAt: now, status: 'done', images: 0, videos: 1, stock: true }))
  fakeFilms(); fakeStock()
  assert.match((await rowOf('3')).why!, /今天已经给满 2 款/)
  await fresh(['1', '2'], { perDay: 1, parallel: 2 })
  filmWorks = []; filmed.length = 0
  for (const id of ['1', '2']) await addReady(id, `take${id}`)
  fakeFilms(); fakeStock()
  const firstUp = (await aiManager.stockPanel()).rows.find((row) => row.target)!.productId
  const refuse = async ({ productId }: { productId: string }) => { if (productId === firstUp) return { reason: '取的时候才发现太像' }; filmed.push(productId); filmWorks.push({ ref: 'viral:z', productId, at: now, endedAt: now, status: 'done', images: 0, videos: 1, stock: true }); return { projectId: 'viral:z' } }
  fakeFilms({ startStock: refuse as never })
  assert.equal(await aiManager.produce(), 1, '取图时才被拦下的，名额也让给别的款')
  assert.notEqual(filmed[0], firstUp)
  assert.equal((await rowOf(firstUp)).why, '取的时候才发现太像')

  // 3. 从图库取图、没拍过视频就停下或失败的，不算用过参考；拍过的算
  const { usedReferences, referenceHistory } = await import('../src/main/modules/ai-manager/dailyProduction')
  const filmOf = (over: object) => ({ ref: 'viral:s', productId: '1', creativeId: 'r1', at: now, status: 'removed', images: 0, videos: 0, stock: true, ...over }) as never
  const usedOf = (over: object) => [usedReferences([filmOf(over)], '1', now).has('r1'), Object.keys(referenceHistory([filmOf(over)], now).uses).length === 1]
  assert.deepEqual([{}, { status: 'failed', error: '找不到图' }, { videos: 1 }, { status: 'running' }, { stock: undefined }].map((over) => usedOf(over)), [[false, false], [false, false], [true, true], [true, true], [true, true]])
  await fresh(['4'], { perDay: 2, parallel: 2 })
  await addReady('4', 'back', 'hold', `creative-ad:${references[7]!.creativeId}`)
  const made = await shoot.create({ productId: '4', autoStart: true, stock: { dailyCount: 2 } })
  await shoot.stop(made.id)
  await settle()
  assert.equal((await viralWorks()).works.find((item) => item.ref === `viral:${made.id}`)!.stock, true)
  // 手上那一步停稳了才退图，机器忙时不止 20 毫秒
  for (let i = 0; i < 400 && !(await imageStock.list('4')).some((item) => item.status === 'ready'); i += 1) await wait(5)
  assert.equal((await imageStock.list('4')).filter((item) => item.status === 'ready').length, 1)
  assert.equal(await aiManager.produce(), 1, '图退回来以后还能再拍')
  await settle()

  // 4. 跨零点还在画的：零点以后画的算今天，以前画的不算
  await fresh(['1', '2'], { perDay: 2, parallel: 2 })
  const late = new Date(now); late.setHours(23, 50, 0, 0); now = late.getTime()
  filmWorks = []; refills = []
  fakeDraws = [{ id: 'night', productId: '1', kind: 'earring', at: now, endedAt: now, status: 'running', images: 4 }]
  fakeFilms(); fakeStock()
  await aiManager.produceStock()
  now += 20 * 60_000
  const doneNight = (images: number) => { fakeDraws = [{ ...fakeDraws[0]!, status: 'done', endedAt: now, images }] }
  doneNight(13)
  // 上限 16，一组最多 14：今天已经画了 9 张，不能再开
  await aiManager.produceStock()
  assert.match((await aiManager.stockPanel()).note!, /今天已经画了 9 张/)
  assert.equal(refills.length, 0, '零点后剩下的张数不够一组，不再开')
  now += DAY
  assert.doesNotMatch((await aiManager.stockPanel()).note || '', /上限/)

  // 5. 关掉时有一个没停成：下一轮接着停，全停了才算完
  await fresh(['1', '2'], { perDay: 4, parallel: 2 })
  fakeDraws = []; refills = []
  let stubborn = 1
  const stops: string[] = []
  fakeFilms()
  fakeStock({ stopDraw: async (id: string) => { stops.push(id); if (id === 'd1' && stubborn-- > 0) throw new Error('正忙'); fakeDraws.find((job) => job.id === id)!.status = 'removed' } })
  await aiManager.produceStock()
  assert.equal(fakeDraws.length, 2)
  for (const job of fakeDraws) Object.assign(job, { status: 'running', images: 0 })
  await production({ pickFirst: false })
  assert.deepEqual([stops, fakeDraws.map((job) => job.status)], [['d1', 'd2'], ['running', 'removed']])
  await aiManager.produceStock()
  assert.deepEqual([stops, fakeDraws.map((job) => job.status)], [['d1', 'd2', 'd1'], ['removed', 'removed']])
  fakeDraws[0]!.status = 'running'
  await aiManager.produceStock()
  assert.equal(stops.length, 3, '全停成以后不再管')

  // 关掉时已经画过图的也去停（手上这张画完就停由 viral-shoot 管），没停完一直记着
  await fresh(['1', '2'], { perDay: 4, parallel: 2 })
  fakeDraws = []; refills = []
  const told: Array<[string, number]> = []
  fakeFilms()
  fakeStock({ stopDraw: async (id: string, images: number) => { told.push([id, images]) } })
  await aiManager.produceStock()
  Object.assign(fakeDraws[0]!, { status: 'running', images: 3 })
  await production({ pickFirst: false })
  await aiManager.produceStock()
  assert.deepEqual(told, [['d1', 3], ['d1', 3]])
  fakeDraws[0]!.status = 'done'
  await aiManager.produceStock()
  await aiManager.produceStock()
  assert.equal(told.length, 2)

  // 平台一直超时、可能已扣费：一款 2 次就停；连着 3 组全店今天不画，第二天再来；参考不算用过
  await fresh(['1', '2', '3', '4', '5'], { perDay: 20, parallel: 2 })
  const eight = new Date(now + DAY); eight.setHours(8, 0, 0, 0); now = eight.getTime()
  fakeDraws = []; refills = []; filmWorks = []
  const timeoutText = '小扳手出图超时或断网，没等到图：aborted due to timeout'
  const slow = async ({ productId, reference: { sourceRef } }: any) => {
    refills.push({ productId, perDay: 0, ref: sourceRef })
    fakeDraws.push({ id: `t${refills.length}`, productId, creativeId: sourceRef.replace(/^creative-ad:/, ''), kind: 'earring', at: now, endedAt: now + refills.length, status: 'failed', images: 3, error: timeoutText })
    return { jobIds: ['t'] }
  }
  fakeFilms(); fakeStock({ refill: slow })
  for (let round = 0; round < 60; round += 1) { await aiManager.produceStock(); now += 10 * 60_000 }
  assert.equal(refills.length, 3, '全店连着 3 组就停一天')
  assert.equal(new Set(refills.map((item) => item.ref)).size, 1, '没拿到图，那条参考还能用')
  panel = await aiManager.stockPanel()
  assert.match(panel.note!, /画图平台超时，可能已扣费，明天再试/)
  assert.ok(panel.rows.some((row) => row.why === '画图平台超时，可能已扣费，明天再试'))
  now += DAY
  await aiManager.produceStock()
  assert.ok(refills.length > 3, '第二天再试')
  await fresh(['1'], { perDay: 20, parallel: 2 })
  fakeDraws = [1, 2].map((n) => ({ id: `p${n}`, productId: '1', kind: 'earring' as const, at: now, endedAt: now, status: 'failed' as const, images: 3, error: timeoutText })); refills = []
  fakeFilms(); fakeStock()
  await aiManager.produceStock()
  assert.equal(refills.length, 0)
  assert.match((await rowOf('1')).stopped!, /今天没画成.*超时/)

  // 接着做上次没拿到图的任务：以前画的张数不能抵这一轮的预留，不然会超过一天的上限
  await fresh(['1', '2'], { perDay: 3, parallel: 2 })
  fakeDraws = [{ id: 'again', productId: '1', kind: 'earring', at: now - DAY, endedAt: now, status: 'running', images: 14, before: 14 }]; refills = []
  fakeFilms(); fakeStock()
  await aiManager.produceStock()
  assert.equal(refills.length, 0, '上限 24，接着做的可能再画 14，剩 10 张不够一组')
  fakeDraws = [{ ...fakeDraws[0]!, status: 'done' }]
  await aiManager.produceStock()
  assert.ok(refills.length > 0, '以前画的不算今天的')

  // 6. 关着时，体检说不能照拍的照旧能用；打开才拦
  const vetOf = (pose: string, over: object = {}) => ({ version: 1, sells: 'earring', pose, poses: [pose], scene: 'other', problems: [], ...over })
  const { productionSnapshot } = await import('../src/main/modules/ai-manager/dailyProduction')
  vets = { [references[0]!.creativeId]: vetOf('worn', { problems: ['story'] }) }
  const contextOf = (pickFirst: boolean) => ({ now, settings: normalizeDailyProduction({ enabled: true, perDay: 2, pickFirst }), managerOn: true, autoMode: true, contentOn: true, permitted: true, monthTasks: 0, monthCap: 500, minOrders: 3, adRows: [], margins: new Map(), publish: null }) as never
  fakeFilms()
  assert.deepEqual([(await productionSnapshot(contextOf(false), true)).vets, Object.keys((await productionSnapshot(contextOf(true), true)).vets).length], [{}, 1])

  // 7、8. 补画选参考：存货少的摆法先；耳环放盒子的排最后，但只剩它时照样画
  const choose = async (list: Record<string, any>, stockPoses: string[]) => {
    await fresh(['1', '2'], { perDay: 4, parallel: 1 })
    fakeDraws = []; refills = []; filmWorks = []
    references = Object.keys(list).map((creativeId, n) => ({ creativeId, productId: '', kind: 'earring' as const, source: 'ad' as const, orders: 100 - n, roi: 4, why: '出过单' }))
    vets = list
    for (const [n, pose] of stockPoses.entries()) await addReady('2', `pose${n}`, pose)
    fakeFilms(); fakeStock()
    await aiManager.produceStock()
    return refills.find((item) => item.productId === '1')!.ref
  }
  const [r1, r2, r3] = ['7100000000001', '7100000000002', '7100000000003'] as const
  assert.equal(await choose({ [r1]: vetOf('worn'), [r2]: vetOf('pair') }, []), r1, '都没有存货：照原来的先后')
  assert.equal(await choose({ [r1]: vetOf('worn'), [r2]: vetOf('pair') }, ['worn', 'worn']), r2, '库里戴着的多，先画手拿的')
  assert.equal(await choose({ [r1]: vetOf('tray'), [r2]: vetOf('worn'), [r3]: vetOf('pair') }, ['worn', 'pair', 'pair']), r2, '放盒子的排在佩戴、手拿后面')
  assert.equal(await choose({ [r1]: vetOf('tray') }, ['tray']), r1, '只剩放盒子的也照样画')
  console.log('viral-stock-daily smoke OK')
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) }).finally(() => rmSync(root, { recursive: true, force: true }))
