/** 小扳手同步出图没有任务号：画到一半关软件，重启后不能白付、不能漏记。引擎是假的，不联网不花钱 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-restart-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function main() {
  const { viralShootService: service, setViralShootTestDependencies, resetViralShootForTest } = await import('../src/main/modules/viral-shoot/service')
  const { isFirstImageFailure } = await import('../src/shared/viralShoot')
  const reference = join(root, 'ref.mp4')
  writeFileSync(reference, 'v')
  const shot = { id: 's1', startSec: 0, endSec: 4, frameSec: 1, action: 'worn', setup: 1, framing: 'f', motion: 'm', faceVisible: false }
  let paid = 0
  let inputs: any[] = []
  let makeImage: (input: any) => Promise<any>
  let verdict = { ok: true, reason: '', bottom: 0.6 } as object
  const engine = {
    readyProduct: async (item: object) => ({ product: item, photoSmall: false }), productFiles: async () => ['p.jpg'],
    readCard: async () => ({ suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [shot] }),
    checkCaptions: async ({ captions }: any) => ({ ok: true, captions, reason: '' }), rewriteCaptions: async () => [], forgetKit: async () => undefined,
    productKit: async () => ({ images: ['p.jpg'], design: 'bow stud', mm: 12 }),
    makeImage: async (input: any) => { inputs.push(input); return await makeImage(input) },
    checkImage: async () => verdict, videoModels: async () => ['m1'], submitVideo: async () => 't1',
    queryVideo: async () => ({ status: 'succeeded', url: 'u' }), download: async (_: string, path: string) => writeFileSync(path, 'v'),
    checkVideo: async () => ({ same: true, confidence: 0.9, reason: '' }), compose: async ({ outPath }: any) => writeFileSync(outPath, 'f'), checkFinal: async () => [], clipSeconds: async () => 5,
  }
  const install = () => setViralShootTestDependencies({ engine: engine as never, listProducts: async () => [{ id: 'e', name: 'A-1', type: 'earring' }] as never, pollMs: 1, redoGuard: async () => undefined })
  const get = async (id: string) => (await service.list()).find((job) => job.id === id)!
  const start = async (next: typeof makeImage) => {
    paid = 0
    inputs = []
    makeImage = next
    install()
    return (await service.create({ referencePath: reference, productId: 'e', autoStart: true })).id
  }
  // 先等正在写的写完：没落盘的本来就不会交出去，但假的重启拦不住旧的那一轮接着跑
  const restart = async () => { await wait(40); resetViralShootForTest(); install(); await service.list(); await wait(60) }
  const until = async (id: string, fine: (job: Awaited<ReturnType<typeof get>>) => boolean) => {
    for (let i = 0; i < 600; i += 1) {
      const job = await get(id)
      if (fine(job)) return job
      await wait(5)
    }
    throw new Error('等太久')
  }
  const ended = (id: string) => until(id, (job) => ['done', 'failed', 'review'].includes(job.status))
  /** 和真的引擎一样：先问能不能花、先落盘，再交出去 */
  const send = async (input: any) => {
    if (!input.pay.take()) throw Object.assign(new Error('到顶了'), { maybePaid: false, noPay: true, images: 0 })
    await input.pay.note()
    paid += 1
  }
  const never = () => new Promise<never>(() => undefined)

  // ---- 每次都画到一半关软件：交几次记几次，到次数就停；不怪商品图
  let id = await start(async (input) => { await send(input); return await never() })
  let job = await until(id, (item) => item.usage.images > 0)
  assert.deepEqual([job.images['1']!.tries, Boolean(job.images['1']!.sending)], [1, true], '还没有结果就已经记上，关掉补画时看得见')
  for (let i = 0; i < 6; i += 1) await restart()
  job = await ended(id)
  assert.deepEqual([paid, job.usage.images, job.status, isFirstImageFailure(job.error)], [3, 3, 'failed', false], job.error)
  assert.match(job.error!, /软件关了/)
  // 「再做一次」重新给次数，花过的还记着
  makeImage = async (input) => { await send(input); writeFileSync(input.outPath, 'new'); return { tooBig: false, images: 1 } }
  await service.retry(id)
  job = await ended(id)
  assert.deepEqual([paid, job.usage.images, job.status], [4, 4, 'done'], job.error)

  // ---- 只关了一次：重画一张就好，提示词不当成「上次不合格」
  id = await start(async (input) => { await send(input); if (inputs.length === 1) return await never(); writeFileSync(input.outPath, 'a'); return { tooBig: false, images: 1 } })
  await until(id, (item) => item.usage.images > 0)
  await restart()
  job = await ended(id)
  assert.deepEqual([paid, job.usage.images, job.status, job.images['1']!.tries, inputs[1].retryReason], [2, 2, 'done', 2, undefined])

  // ---- 整张画好了，放大重画金属时关软件：从那张接着做，不重画
  id = await start(async (input) => {
    if (!input.drawn) {
      await send(input)
      writeFileSync(input.outPath, 'whole')
      await input.onDrawn()
    }
    await send(input)
    if (!input.drawn) {
      // 原文件改到一半，坏了也不影响
      writeFileSync(input.outPath, '')
      return await never()
    }
    writeFileSync(input.outPath, 'polished')
    return { tooBig: false, images: 1 }
  })
  job = await until(id, (item) => item.usage.images === 2)
  assert.ok(job.images['1']!.pendingPath && job.images['1']!.rough)
  await restart()
  job = await ended(id)
  assert.deepEqual([inputs.length, inputs[1].drawn, paid, job.usage.images, job.status, job.images['1']!.tries, job.images['1']!.rough], [2, `${inputs[0].outPath}.first.png`, 3, 3, 'done', 1, undefined], job.error)

  // ---- 没花成的退回来；小扳手不收、当场换 GRS 的只算一张；平台维护后再画也不多算
  id = await start(async (input) => {
    if (inputs.length === 1) {
      await send(input)
      paid -= 1
      input.pay.back()
      throw Object.assign(new Error('HTTP 503 维护中'), { images: 0 })
    }
    await send(input)
    await input.onTask({ taskId: 'g1', model: 'm' })
    writeFileSync(input.outPath, 'a')
    await input.onDrawn()
    return { tooBig: false, images: 1 }
  })
  job = await ended(id)
  assert.deepEqual([paid, job.usage.images, job.status, job.images['1']!.tries], [1, 1, 'done', 1])

  // ---- 不合格、两张一起画：张数和真正交的一样
  id = await start(async (input) => { await send(input); writeFileSync(input.outPath, 'a'); await input.onDrawn(); return { tooBig: false, images: 1 } })
  verdict = { ok: false, reason: 'bad' }
  job = await ended(id)
  assert.deepEqual([paid, job.usage.images, job.status, job.images['1']!.tries], [3, 3, 'failed', 3])
  verdict = { ok: true, reason: '' }

  // ---- 画到一半点停止：等它画完存下来，再做一次接着用，不重新买
  let finish = () => undefined as void
  id = await start(async (input) => {
    if (input.drawn) { writeFileSync(input.outPath, 'b'); return { tooBig: false, images: 0 } }
    await send(input)
    await new Promise<void>((done) => { finish = done })
    writeFileSync(input.outPath, 'a')
    await input.onDrawn()
    return { tooBig: true, images: 1 }
  })
  await until(id, (item) => item.usage.images === 1)
  await service.stop(id)
  finish()
  job = await until(id, (item) => Boolean(item.images['1']?.pendingPath))
  assert.equal(job.status, 'stopped')
  await wait(30)
  await service.retry(id)
  job = await ended(id)
  assert.deepEqual([paid, job.usage.images, job.status], [1, 1, 'done'], job.error)

  resetViralShootForTest()
  rmSync(root, { recursive: true, force: true })
  console.log('viral-shoot-restart smoke OK')
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
