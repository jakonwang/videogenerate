/**
 * 开拍前先把关：商品图看不清、首帧图没通过检查，都不提交视频；换图后点「再做一次」用新图重新认商品、接着做。
 * 全是本机假的，不联网、不花钱。运行：npx tsx test/viral-shoot-gate.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-gate-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const shared = await import('../src/shared/viralShoot')
  const { viralShootService: service, setViralShootTestDependencies, resetViralShootForTest } = await import('../src/main/modules/viral-shoot/service')
  const video = join(root, 'r.mp4')
  const photo = join(root, 'p.jpg')
  writeFileSync(video, 'x')
  const shot = (id: string, setup: number, action: string) => ({ id, startSec: setup * 3 - 3, endSec: setup * 3, frameSec: 1, action, setup, framing: 'f', motion: '', faceVisible: false })
  const log = { kits: [] as Array<{ photo: string; fresh?: boolean }>, draws: [] as any[], subs: [] as any[], checked: [] as any[] }
  type Over = { tooSmall?: () => boolean; image?: (input: any) => any; video?: (input: any) => any; draw?: (input: any) => any }
  const use = (over: Over, realSizeMm?: number) => {
    for (const list of Object.values(log)) list.length = 0
    // 每次都重新读商品库：图换没换，看文件内容
    setViralShootTestDependencies({ listProducts: async () => [{ id: 'p', name: 'A-1', type: 'earring', coverImagePath: photo, images: [], realSizeMm }] as never, engine: {
      readyProduct: async (product: any) => ({ product, photoSmall: false, sizeMissing: !product.realSizeMm }), productFiles: async () => [photo], forgetKit: async () => undefined,
      checkCaptions: async (input: any) => ({ ok: true, captions: input.captions, reason: '' }), rewriteCaptions: async () => ['a'],
      readCard: async () => ({ suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [shot('s1', 1, 'touch'), shot('s2', 2, 'pair')] }),
      productKit: async (product: any, _dir: string, _kind: string, fresh?: boolean) => {
        const seen = readFileSync(product.coverImagePath, 'utf8')
        log.kits.push({ photo: seen, fresh })
        return { images: [photo], design: seen, mm: 10, ...(over.tooSmall?.() ?? seen === 'blurry' ? { unclear: true, tooSmall: true } : {}) }
      },
      makeImage: async (input: any) => {
        log.draws.push(input)
        await over.draw?.(input)
        await wait(3)
        writeFileSync(input.outPath, 'i')
        return { tooBig: false, images: 1 }
      },
      checkImage: async (input: any) => (log.checked.push(input), (await over.image?.(input)) ?? { ok: true, reason: '', bottom: 0.5 }),
      videoModels: async () => ['m'], submitVideo: async (input: any) => (log.subs.push(input), `t${log.subs.length}`), queryVideo: async () => ({ status: 'succeeded', url: 'u' }), download: async (_: string, path: string) => writeFileSync(path, 'v'),
      checkVideo: async (input: any) => (await over.video?.(input)) ?? { same: true, confidence: 0.9, reason: '' },
      compose: async (input: any) => writeFileSync(input.outPath, 'f'), checkFinal: async () => [], clipSeconds: async () => 5,
    } as never })
  }
  const find = async (id: string) => (await service.list()).find((item) => item.id === id)!
  const until = async (id: string, stop: string[]) => {
    for (let i = 0; i < 2000; i += 1) {
      const job = await find(id)
      if (stop.includes(job.status)) return job
      await wait(5)
    }
    throw new Error('等太久')
  }
  const ended = (id: string) => until(id, ['done', 'review', 'failed', 'stopped'])
  const byHand = async () => {
    const { id } = await service.create({ referencePath: video, productId: 'p' })
    await until(id, ['ready'])
    await service.start(id)
    return id
  }

  // ---- 1 图里首饰太小：手动开的、店长开的都不出图、不拍视频
  for (const autoStart of [false, true]) {
    writeFileSync(photo, 'blurry')
    use({})
    const id = autoStart ? (await service.create({ referencePath: video, productId: 'p', autoStart })).id : await byHand()
    let job = await ended(id)
    assert.deepEqual([job.status, log.draws.length, log.subs.length, job.usage], ['failed', 0, 0, { images: 0, videos: 0 }], String(autoStart))
    assert.ok(job.error!.startsWith(shared.PHOTO_UNCLEAR) && shared.isFirstImageFailure(job.error))
    for (const words of [/太小或太糊/, /没拍视频/, /商品库.*换一张清楚的正面大图当封面/, /再做一次/]) assert.match(job.error!, words)
    // 没换图就点「再做一次」：还是不花钱
    await service.retry(id)
    job = await ended(id)
    assert.deepEqual([job.status, log.draws.length, log.subs.length], ['failed', 0, 0])
    // 换了图：重新认商品，接着做完
    writeFileSync(photo, 'clear')
    await service.retry(id)
    job = await ended(id)
    assert.deepEqual([job.status, job.kit!.design, job.photoSmall, log.subs.length], ['done', 'clear', undefined, 2], job.error)
    assert.deepEqual(log.kits.map((item) => item.photo), ['blurry', 'blurry', 'clear'])
    assert.ok(log.draws.length === 2 && log.draws.every((input) => input.kit.design === 'clear'), '出图也用新图')
  }

  // ---- 2 只是有拿不准的（unclear）、没填尺寸，不拦
  writeFileSync(photo, 'clear')
  use({})
  assert.equal((await ended(await byHand())).status, 'done')

  // 没填尺寸：看完拍法就记下来提醒，照样拍完；填了就不提醒
  for (const realSizeMm of [undefined, 12]) {
    use({}, realSizeMm)
    const made = await service.create({ referencePath: video, productId: 'p' })
    assert.equal((await until(made.id, ['ready'])).sizeMissing, realSizeMm ? undefined : true)
    await service.start(made.id)
    const whole = await ended(made.id)
    assert.deepEqual([whole.status, whole.sizeMissing, log.subs.length], ['done', realSizeMm ? undefined : true, 2])
  }

  // ---- 3 画过图的接着做完；还没交给平台就停下的不算画过
  let small = false
  let hang = true
  use({ tooSmall: () => small, draw: async () => { while (hang) await wait(2) } })
  let id = await byHand()
  while (!log.draws.length) await wait(2)
  await service.stop(id)
  hang = false
  await wait(50)
  small = true
  await service.retry(id)
  let job = await ended(id)
  assert.deepEqual([job.status, log.draws.length], ['done', 2], '停下时那张已经画出来：接着检查、接着做')

  let refuse = true
  small = false
  use({ tooSmall: () => small, draw: async () => { if (refuse) throw Object.assign(new Error('停'), { noPay: true }) } })
  id = await byHand()
  job = await ended(id)
  assert.deepEqual([job.status, job.usage.images, Object.keys(job.images)], ['failed', 0, ['1']], '没花钱，但留下一格空记录')
  refuse = false
  small = true
  await service.retry(id)
  job = await ended(id)
  assert.deepEqual([job.status, job.usage.images, log.subs.length], ['failed', 0, 0], '一张没画过，照样拦')
  assert.ok(job.error!.startsWith(shared.PHOTO_UNCLEAR))

  // ---- 4 首帧图不合格、看图平台没回答：都不提交视频；停下、重启也一样
  use({ image: () => ({ ok: false, reason: 'wrong stones' }) })
  id = await byHand()
  job = await ended(id)
  assert.deepEqual([job.status, job.usage.images, log.subs.length], ['failed', shared.MAX_IMAGE_TRIES, 0])
  assert.ok(shared.isFirstImageFailure(job.error))
  for (const words of [/和真实商品对不上/, /没花拍视频的钱/, /商品库.*换一张更清楚的正面大图当封面/, /再做一次/]) assert.match(job.error!, words)
  // 没过是因为背景、露脸：别叫人去换商品图
  use({ image: () => ({ ok: false, reason: `${shared.DRIFTED_PLACE}: wrong is the kind of place` }) })
  const drifted = await ended(await byHand())
  assert.ok(shared.isFirstImageFailure(drifted.error))
  assert.match(drifted.error!, /背景和原片差太多，不是商品图的问题.*没花拍视频的钱.*不用换商品图/)
  assert.doesNotMatch(drifted.error!, /对不上|正面大图/)
  // 只是光线不像：照样拍完，留个提醒，不进「请看一眼」
  use({ image: () => ({ ok: true, reason: 'ok', lightOff: true }) })
  const lit = await ended(await byHand())
  assert.deepEqual([lit.status, lit.lightOff, lit.problems, lit.nearCopy], ['done', true, [], undefined])
  use({ image: () => ({ ok: false, reason: 'wrong stones' }) })
  id = await byHand()
  job = await ended(id)
  writeFileSync(photo, 'clear 2')
  use({})
  await service.retry(id)
  job = await ended(id)
  assert.deepEqual([job.status, log.kits, job.kit!.design], ['done', [{ photo: 'clear 2', fresh: true }], 'clear 2'], '第一张没过，换图后也重新认')

  use({ image: () => ({ ok: false, reason: 'x', noAnswer: true }) })
  id = await byHand()
  job = await ended(id)
  assert.deepEqual([job.status, log.subs.length], ['failed', 0])
  assert.match(job.error!, /没法检查/)
  let asking = true
  use({ image: async () => { while (asking) await wait(2); return { ok: false, reason: 'bad' } } })
  await service.retry(id)
  while (!log.checked.length) await wait(2)
  resetViralShootForTest()
  asking = false
  job = await ended(id)
  assert.deepEqual([job.status, log.subs.length], ['failed', 0], '重启后接着检查，不合格照样不拍')
  // 只有别的镜头的图不合格：那个镜头不拍，换了动作也一样
  use({ image: (input) => (input.shot.setup === 2 ? { ok: false, reason: 'bad' } : undefined) })
  job = await ended(await byHand())
  assert.deepEqual([job.status, log.subs.map((input) => input.shot.id)], ['failed', ['s1']])
  assert.match(job.error!, /成片不完整.*第 2 个镜头/)

  // ---- 5 第一张没过、别的画面还留着：换图后也要重新认商品，留着的画面照新图重查，不直接拿去拍
  let first = ''
  let redo = false
  use({
    image: (input) => {
      if (input.shot.setup === 2 || redo) return undefined
      first ||= input.imagePath
      // 第一次过了，拍完回头查又说错；重画的也都不合格
      return input.imagePath === first && !log.subs.length ? undefined : { ok: false, reason: 'bad' }
    },
    // 第一个镜头从头就错；第二个是视频自己中途变的，图没问题
    video: (input) => (redo ? undefined : { same: false, confidence: 0.9, reason: '款式错', ...(input.action === 'touch' ? { goodUntilSec: 0, wrongDesign: true } : { goodUntilSec: 0.2 }) }),
  })
  id = await byHand()
  job = await ended(id)
  assert.match(job.error!, /没有一条视频合格/)
  await service.retry(id)
  job = await ended(id)
  assert.ok(shared.isFirstImageFailure(job.error), job.error)
  assert.match(job.error!, /没再接着拍视频/, '以前拍过的不能说没花过')
  assert.ok(job.images['2']!.path, '第二张还留着')
  const kept = job.images['2']!.path
  writeFileSync(photo, 'clear 3')
  redo = true
  log.kits.length = log.checked.length = log.subs.length = 0
  await service.retry(id)
  job = await ended(id)
  assert.deepEqual([job.status, job.kit!.design, log.kits.map((item) => item.photo)], ['done', 'clear 3', ['clear 3']], job.error)
  assert.ok(log.checked.some((input) => input.imagePath === kept && input.kit.design === 'clear 3'), '留着的画面照新图重查')
  assert.ok(log.subs.every((input) => input.kit.design === 'clear 3'))

  // ---- 6 查出首帧图是错的，还没重画就停了：再做一次先重画，不照错图再拍
  writeFileSync(photo, 'clear')
  use({})
  id = await byHand()
  job = await ended(id)
  const { viralJobStore } = await import('../src/main/modules/viral-shoot/jobStore')
  const raw = (await viralJobStore.read()).get(id)!
  const wrong = raw.images['1']!.path!
  Object.assign(raw, { status: 'stopped', finalPath: undefined })
  Object.assign(raw.takes.s1![0]!, { status: 'bad', reason: '款式错', wrongFrom: wrong, frameBad: true })
  await viralJobStore.save(raw)
  log.draws.length = log.subs.length = 0
  await service.retry(id)
  job = await ended(id)
  assert.deepEqual([job.status, log.draws.map((input) => input.shot.id), log.subs.length], ['done', ['s1'], 1], job.error)
  assert.ok(log.draws[0].retryReason.includes('款式错') && log.subs[0].imagePath !== wrong)

  console.log('viral-shoot-gate smoke OK')
}

main().then(() => { rmSync(root, { recursive: true, force: true }); process.exit(0) }, (error) => { console.error(error); process.exit(1) })
