/** 关掉补画：没花钱的直接停，付过钱的画完、查完、进图库再结束。引擎是假的，不联网不花钱 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const root = mkdtempSync(join(tmpdir(), 'viral-finish-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
const good = { ok: true, reason: '', bottom: 0.6 }
const bad = { ok: false, reason: 'the star must have 5 tips' }

async function main() {
  const { viralShootService: service, setViralShootTestDependencies, resetViralShootForTest } = await import('../src/main/modules/viral-shoot/service')
  const { imageStock } = await import('../src/main/modules/viral-shoot/imageStock')
  const reference = join(root, 'ref.mp4')
  writeFileSync(reference, 'v')
  const shotOf = (action: string, setup: number) => ({ id: `s${setup}`, startSec: setup * 5, endSec: setup * 5 + 4, frameSec: 1, action, setup, framing: 'f', motion: 'm', faceVisible: false })
  let paid = 0
  let inputs: any[] = []
  let checked: string[] = []
  let unit = 0
  let readCard: () => Promise<void>
  let makeImage: (input: any) => Promise<any>
  let checkImage: (path: string) => Promise<object>
  const engine = {
    readyProduct: async (item: object) => ({ product: item, photoSmall: false }), productFiles: async () => ['p.jpg'],
    readCard: async () => { await readCard(); return { suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [shotOf('worn', 1), shotOf('hold', 2)] } },
    varyCard: async () => ({ person: 'p', room: 'r', labels: { scene: 's', outfit: 'o', light: 'l' } }), forgetKit: async () => undefined,
    productKit: async () => ({ images: ['p.jpg'], design: 'bow stud', mm: 12 }),
    makeImage: async (input: any) => { inputs.push(input); return await makeImage(input) },
    checkImage: async ({ imagePath }: any) => { checked.push(imagePath); return await checkImage(imagePath) },
  }
  const install = () => setViralShootTestDependencies({ engine: engine as never, listProducts: async () => [{ id: 'e', name: 'A-1', type: 'earring' }] as never, pollMs: 1, waitUnitMs: unit, redoGuard: async () => undefined })
  const get = async (id: string) => (await service.stockDraws()).find((job) => job.id === id)!
  const create = async (extra = {}) => (await service.create({ referencePath: reference, productId: 'e', autoStart: true, imagesOnly: true, ...extra } as never)).id
  const start = async (draw: typeof makeImage, check: typeof checkImage = async () => good) => {
    paid = 0
    inputs = []
    checked = []
    readCard = async () => undefined
    makeImage = draw
    checkImage = check
    install()
    return await create()
  }
  const restart = async () => { await wait(40); resetViralShootForTest(); install() }
  const until = async (fine: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 800; i += 1) { if (await fine()) return; await wait(5) }
    throw new Error('等太久')
  }
  const ended = async (id: string) => {
    await until(async () => ['done', 'failed', 'stopped'].includes((await get(id)).status))
    await wait(20)
    return await get(id)
  }
  const stocked = async (id: string) => (await imageStock.list()).filter((image) => image.batchId === id).map((image) => `${image.pose} ${image.status}`)
  const send = async (input: any) => {
    if (!input.pay.take()) throw Object.assign(new Error('到顶了'), { maybePaid: false, noPay: true, images: 0 })
    await input.pay.note()
    paid += 1
  }
  const picture = async (input: any) => {
    await sharp({ create: { width: 90, height: 120, channels: 3, background: { r: inputs.length * 20, g: 90, b: 40 } } }).png().toFile(input.outPath)
    return { tooBig: false, images: 1 }
  }
  const draw = async (input: any) => { await send(input); return await picture(input) }
  const never = () => new Promise<never>(() => undefined)
  /** 一道门：走到这里的先停住，开门才往下 */
  const gate = () => { let open = () => undefined as void; const passed = new Promise<void>((done) => { open = done }); return { passed, open: () => open() } }

  // ---- 不是补图库的不归它管
  let id = await start(never)
  const film = await create({ imagesOnly: undefined })
  await assert.rejects(service.finishStock(film), /补图库/)
  await service.stop(film)
  await service.stop(id)
  await restart()

  // ---- 还在看拍法、还在排队：直接停，一分钱没花
  id = await start(draw)
  readCard = never
  const second = await create()
  const queued = await create()
  for (const job of [queued, second, id]) assert.equal((await service.finishStock(job)).status, 'stopped')
  assert.equal((await service.finishStock(queued)).status, 'stopped', '重复调用')
  await wait(40)
  assert.deepEqual([paid, inputs.length, (await get(queued)).status, (await get(queued)).usage.images], [0, 0, 'stopped', 0])
  await restart()

  // ---- 请求在途：等它画完、查完进图库；第二个画面不开
  let door = gate()
  id = await start(async (input) => { await send(input); await door.passed; return await picture(input) })
  await until(async () => (await get(id)).usage.images === 1)
  assert.ok((await get(id)).images['1']!.sending)
  assert.equal((await service.finishStock(id)).status, 'running')
  await service.finishStock(id)
  door.open()
  let job = await ended(id)
  assert.deepEqual([job.status, paid, job.usage.images, checked.length, await stocked(id)], ['done', 1, 1, 1, ['worn pending']], job.error)
  assert.equal((await service.finishStock(id)).status, 'done', '做完了再调不变')

  // 刚决定要交、还没落盘就关：也算在途
  door = gate()
  id = await start(async (input) => { assert.ok(input.pay.take()); await door.passed; await input.pay.note(); paid += 1; return await picture(input) })
  await until(() => inputs.length === 1)
  await wait(10)
  await service.finishStock(id)
  door.open()
  job = await ended(id)
  assert.deepEqual([job.status, paid, await stocked(id)], ['done', 1, ['worn pending']])

  // 拿到通道、还没决定交：不交了
  door = gate()
  id = await start(async (input) => { await door.passed; return await draw(input) })
  await until(() => inputs.length === 1)
  assert.equal((await service.finishStock(id)).status, 'stopped')
  door.open()
  await wait(40)
  assert.deepEqual([(await get(id)).status, paid, (await get(id)).usage.images], ['stopped', 0, 0])

  // ---- 检查中：合格进图库；不合格不重画，记进合格率
  for (const verdict of [good, bad]) {
    door = gate()
    id = await start(draw, async () => { await door.passed; return verdict })
    await until(() => checked.length === 1)
    await service.finishStock(id)
    door.open()
    job = await ended(id)
    assert.deepEqual([job.status, paid, job.usage.images, await stocked(id)], ['done', 1, 1, [verdict.ok ? 'worn pending' : 'worn discarded']])
  }

  // ---- 第一张合格了、第二个画面在画：画完照样查，合格一起进图库；不合格不重画，第一张不丢
  for (const verdict of [good, bad]) {
    door = gate()
    id = await start(async (input) => { await send(input); if (input.shot.setup === 2) await door.passed; return await picture(input) }, async () => (checked.length === 1 ? good : verdict))
    await until(async () => (await get(id)).usage.images === 2)
    await service.finishStock(id)
    door.open()
    job = await ended(id)
    assert.deepEqual([job.status, paid, (await stocked(id)).sort()], ['done', 2, verdict.ok ? ['hold pending', 'worn pending'] : ['hold discarded', 'worn pending']])
  }

  // ---- 重画时两张一起画：一张不合格不再重画，等另一张
  door = gate()
  id = await start(async (input) => { await send(input); if (inputs.length > 1) await door.passed; return await picture(input) }, async (path) => (/b\.png$/.test(path) ? good : bad))
  await until(async () => (await get(id)).usage.images === 3)
  await service.finishStock(id)
  door.open()
  job = await ended(id)
  assert.deepEqual([job.status, paid, job.usage.images], ['done', 3, 3])
  assert.ok((await stocked(id)).includes('worn pending'))

  // ---- 小修还没做：整张已经付过，放大重画照做
  door = gate()
  id = await start(async (input) => { await send(input); await picture(input); await input.onDrawn(); await door.passed; await send(input); return { tooBig: false, images: 2 } })
  await until(async () => Boolean((await get(id)).images['1']?.rough))
  await service.finishStock(id)
  door.open()
  job = await ended(id)
  assert.deepEqual([job.status, paid, job.usage.images, await stocked(id)], ['done', 2, 2, ['worn pending']])

  // ---- 平台维护、没扣钱，正在等着再试：不等了
  unit = 1000
  id = await start(async (input) => { input.pay.take(); await input.pay.note(); input.pay.back(); throw Object.assign(new Error('HTTP 503 维护中'), { images: 0 }) })
  await until(async () => inputs.length === 1 && (await get(id)).usage.images === 0)
  await wait(20)
  assert.equal((await service.finishStock(id)).status, 'stopped')
  unit = 0
  await restart()

  // ---- 重启：同步的那张拿不回来，不再付；花过的还记着
  for (const before of [true, false]) {
    id = await start(async (input) => { await send(input); return await never() })
    await until(async () => (await get(id)).usage.images === 1)
    if (before) await service.finishStock(id)
    await wait(40)
    resetViralShootForTest()
    install()
    await service.finishStock(id)
    job = await ended(id)
    assert.deepEqual([job.status, job.usage.images, job.error, await stocked(id)], ['stopped', before ? 1 : job.usage.images, undefined, []])
    assert.equal(paid, job.usage.images, '付几张记几张')
    if (before) assert.equal(paid, 1, '收尾时关了软件，再开也不重画')
  }

  // 有任务号的：重启后按任务号拿回来，进图库
  id = await start(async (input) => {
    if (input.asked) return { ...(await picture(input)), images: 0 }
    await send(input)
    await input.onTask({ taskId: 'g1', model: 'm' })
    return await never()
  })
  await until(async () => Boolean((await get(id)).images['1']?.asked))
  await restart()
  await service.finishStock(id)
  job = await ended(id)
  assert.deepEqual([job.status, paid, job.usage.images, await stocked(id)], ['done', 1, 1, ['worn pending']], job.error)

  // 查到一半关了软件：重启后接着查，进图库
  id = await start(draw, never)
  await until(() => checked.length === 1)
  await service.finishStock(id)
  checkImage = async () => good
  await restart()
  job = await ended(id)
  assert.deepEqual([job.status, paid, await stocked(id)], ['done', 1, ['worn pending']])

  // ---- 收尾过的点「再做一次」：照常画
  id = await start(async (input) => { await send(input); return await never() })
  await until(async () => (await get(id)).usage.images === 1)
  await service.finishStock(id)
  await restart()
  job = await ended(id)
  makeImage = draw
  await service.retry(id)
  job = await ended(id)
  assert.deepEqual([job.status, job.finish, paid, (await stocked(id)).sort()], ['done', undefined, 3, ['hold pending', 'worn pending']])

  resetViralShootForTest()
  rmSync(root, { recursive: true, force: true })
  console.log('viral-shoot-finish-stock smoke OK')
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
