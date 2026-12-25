/**
 * 手机挂绳：分段放大图带进出图和改图、旧清单只补图、每个画面最多 6 张、一直拿毛病最少的那张接着改、花钱上限跟着走。
 * 首饰照旧 3 张、只改一次。例子是 2026-12-24 第一次真拍挂绳（内圈少一朵小玫瑰、尾巴绿珠画成透明）。全是本机假的，不联网、不花钱。
 * 运行：npx tsx test/viral-shoot-strap-tries.smoke.ts
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const root = mkdtempSync(join(tmpdir(), 'viral-strap-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const shared = await import('../src/shared/viralShoot')
  const facts = await import('../src/shared/viralFacts')
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const { viralEngine, setViralDrawForTest, KIT_REV, kitOutdated } = await import('../src/main/modules/viral-shoot/engine')
  const { neededFiles } = await import('../src/main/modules/viral-shoot/cleanup')
  const shot = { id: 's1', startSec: 0, endSec: 3, frameSec: 1, action: 'hold' as const, setup: 1, framing: '', motion: '', faceVisible: true }
  const card = { suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [shot] }

  // ---- 次数、预算
  assert.deepEqual([shared.viralImageTries('phone_strap'), ...(['earring', 'necklace', 'bracelet', 'anklet', 'ring', 'other', undefined] as const).map((kind) => shared.viralImageTries(kind))], [6, 3, 3, 3, 3, 3, 3, 3])
  assert.deepEqual([shared.viralMaxImages(2, 'phone_strap'), shared.viralMaxImages(2, 'necklace'), shared.viralMaxImages(2)], [13, 7, 14])
  assert.deepEqual([shared.viralShootEstimate(card, 'phone_strap').maxImages, shared.viralShootEstimate(card, 'ring').maxImages], [6, 3])

  // ---- 提示词：编号对得上，说清是同一条、不拼贴
  const fix = (extra: object) => shared.viralFixPrompt({ fault: 'x', design: 'd', productImages: 2, ...extra } as never)
  const strapFix = fix({ kind: 'phone_strap', details: 2, hasSides: true })
  assert.match(strapFix, /Images 2, 3, 4, 5, 6 show the real product[\s\S]*Images 4 and 5 are the two halves of that SAME one strap[\s\S]*never a collage/)
  assert.match(strapFix, /Correct every point named/)
  assert.match(fix({ kind: 'necklace' }), /approved except one mistake on the necklace: x\. Correct exactly that/)
  const imagePrompt = shared.viralImagePrompt({ shot, card, design: 'd', hasPose: true, hasMaster: true, productImages: 2, details: 2, hasSides: true, kind: 'phone_strap' })
  assert.match(imagePrompt, /Images 5 and 6 are the two halves[\s\S]*Image 7 shows the small side pieces/)
  for (const kind of ['earring', 'necklace', 'bracelet', 'anklet', 'ring'] as const) assert.doesNotMatch(shared.viralImagePrompt({ shot, card, design: 'd', hasPose: true, hasMaster: true, productImages: 2, hasSides: true, kind }) + fix({ kind, hasSides: true }), /two halves/, kind)

  // ---- 缺件：第五朵被手挡住不判缺，真的空着才判
  const strapFacts = [{ part: 'flower or flower cluster', count: 5, made: 'other' as const }]
  const look = (part: object) => facts.viralLookDiffs(facts.parseViralLook({ parts: [{ n: 1, made: 'other', ...part }], extra: [] }, strapFacts)!, strapFacts, undefined, 'phone_strap', true).map((diff) => diff.key)
  assert.deepEqual([look({ clear: false, state: 'there', count: 4 }), look({ clear: true, state: 'there', count: 4 }), look({ clear: true, state: 'there', count: 5 })], [[], ['count0'], []])
  const doubt = [{ part: strapFacts[0]!.part, about: 'count' as const }]
  const pair = (answer: string) => [...facts.viralPairFaults({ parts: [{ n: 1, answer, real: 5, new: 4, real_made: 'other', new_made: 'other' }] }, doubt, false, [1, 1], 'phone_strap')!.parts]
  assert.deepEqual([pair('hidden'), pair('different')], [[], [0]])
  assert.match(facts.viralPairPrompt(doubt, false, 1, 'phone_strap'), /behind a hand, the phone or a bigger flower[^.]*"hidden"/)
  assert.doesNotMatch(facts.viralPairPrompt(doubt, false, 1, 'necklace'), /bigger flower/)

  // ---- 分段放大图：挂绳占中间一条，切成前后两半，叠一点；首饰没有
  const asked: string[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(chunk)).on('end', () => {
      const parts: any[] = JSON.parse(Buffer.concat(chunks).toString('utf8')).messages.at(-1).content
      const prompt = parts.flatMap((part) => (part.text ? [part.text] : [])).join('\n')
      asked.push(prompt)
      const reply = /WHOLE strap/.test(prompt) ? { box: { left: 250, top: 100, right: 750, bottom: 900 }, held: true } : { design: 'a beaded strap' }
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cloneRepo.getCredentials = async () => ({ grsaiApiKey: 'test', grsaiHost: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }) as never
  const photo = join(root, 'photo.png')
  // 上半红、下半蓝：看得出切的是哪一半
  await sharp({ create: { width: 1500, height: 2000, channels: 3, background: '#d02020' } }).composite([{ input: { create: { width: 1500, height: 1000, channels: 3, background: '#2020d0' } }, left: 0, top: 1000 }, { input: Buffer.from(`<svg width="1500" height="2000">${Array.from({ length: 20 }, (_, i) => `<circle cx="750" cy="${220 + i * 80}" r="30" fill="#fff" stroke="#000" stroke-width="8"/>`).join('')}</svg>`) }]).png().toFile(photo)
  const product = (type: string) => ({ id: type, name: 'P-1', type, coverImagePath: photo, images: [], productAnalysis: {} }) as never
  const strapDir = join(root, 'strap')
  const kit = await viralEngine.productKit(product('phone_strap'), strapDir, 'phone_strap')
  assert.deepEqual([kit.details?.length, kit.pose], [2, 'held'])
  const [upper, lower] = await Promise.all(kit.details!.map(async (path) => ({ meta: await sharp(path).metadata(), mean: (await sharp(path).stats()).channels.map((channel) => channel.mean) })))
  // 750×1600，四边各多留 80：910×1760，每半 910×986
  assert.ok(Math.abs(upper!.meta.width! / upper!.meta.height! - 910 / 986) < 0.01, `${upper!.meta.width}×${upper!.meta.height}`)
  assert.ok(upper!.mean[0]! > upper!.mean[2]! * 2 && lower!.mean[2]! > lower!.mean[0]! * 2, '前一半红、后一半蓝')
  const jewel = await viralEngine.productKit(product('necklace'), join(root, 'necklace'), 'necklace')
  assert.equal('details' in jewel, false)
  assert.equal(asked.filter((prompt) => /WHOLE strap/.test(prompt)).length, 1, '只有挂绳多问一次')
  assert.ok(neededFiles({ id: 'x', images: {}, takes: {}, kit } as never, strapDir).size > 4, '清理时留着')
  // 旧清单：版本没变，不重认；只补两张图，位置用存着的
  assert.deepEqual([KIT_REV, kitOutdated({ ...kit, details: undefined }, 'phone_strap')], [5, false])
  asked.length = 0
  for (const path of kit.details!) rmSync(path)
  const filled = await viralEngine.strapDetails({ ...kit, details: undefined }, product('phone_strap'), strapDir)
  assert.deepEqual([filled, filled.details.every((path) => existsSync(path)), asked.length], [{ details: kit.details, pose: 'held' }, true, 0])

  // 出图、改图都带上，顺序：改的那张、商品图、两半、小件图
  let task: any
  const still = join(root, 'still.png')
  await sharp({ create: { width: 540, height: 960, channels: 3, background: '#c8aa9b' } }).png().toFile(still)
  setViralDrawForTest(async (input: any) => (task = input, await sharp(still).toFile(input.outputPath), { model: 'fake' }) as never)
  const make = (kind: string, extra: object = {}) => viralEngine.makeImage({ shot, card, kit: { images: kit.images, design: 'd', details: kit.details, sides: photo }, referencePath: '', outPath: join(root, 'out.png'), kind, ...extra } as never)
  await make('phone_strap')
  assert.deepEqual(task.imagePaths, [...kit.images, ...kit.details!, photo])
  assert.match(task.prompt, /Images 3 and 4 are the two halves/)
  await make('phone_strap', { fixFrom: still, retryReason: 'green bead' })
  assert.deepEqual(task.imagePaths, [still, ...kit.images, ...kit.details!, photo])
  assert.match(task.prompt, /^Edit image 1[\s\S]*Images 4 and 5 are the two halves/)
  assert.match(task.prompt, /never use their background/, '改图别把商品图的窗帘抄回来')
  // 商品图是手拎着的：照着它改，不给原片那一帧；定了样就只给定样图。改图底图、分段图都不带
  const held = (extra: object = {}) => make('phone_strap', { kit: { images: kit.images, design: 'd', details: kit.details, pose: 'held' }, ...extra })
  await held({ fixFrom: still, retryReason: 'the bow is wrong' })
  assert.deepEqual(task.imagePaths, [kit.images[0]])
  assert.match(task.prompt, /already perfect[\s\S]*whole old background of image 1 must be gone[\s\S]*the bow is wrong[\s\S]*image 1 has it right/)
  await held({ masterPath: still, check: { approved: true }, shot: { ...shot, action: 'turn' } }).catch(() => undefined)
  assert.deepEqual(task.imagePaths, [still])
  assert.match(task.prompt, /approved photo[\s\S]*No second ring/)
  await held({ masterPath: still })
  assert.deepEqual(task.imagePaths, [kit.images[0], still], '作废的旧图只看地方')
  assert.match(task.prompt, /Its strap is drawn wrong/)
  const scene = (action: string, variant?: number) => shared.viralStrapPrompt({ shot: { ...shot, action } as never, card, person: 'p', fromMaster: true, variant })
  assert.equal(new Set([scene('hold', 1), scene('hold', 2), scene('touch'), scene('turn'), scene('worn'), scene('rest'), scene('tray')]).size, 7, '每种画面不一样')
  // 背景：变回商品图的、不是定样那个地方的都打回
  assert.match(shared.viralBackdropFault({ backdrop: 'product' }, true)!, /product photo is back/)
  assert.deepEqual([shared.viralBackdropFault({ backdrop: 'approved' }, true), shared.viralBackdropFault({ backdrop: 'other' }, false), shared.viralBackdropFault({}, true)], ['', '', null])
  assert.ok(shared.viralBackdropFault({ backdrop: 'other' }, true))
  await make('necklace')
  assert.deepEqual(task.imagePaths, [...kit.images, photo])
  server.close()

  // ---- 流程
  const { viralShootService: service, setViralShootTestDependencies } = await import('../src/main/modules/viral-shoot/service')
  const reference = join(root, 'r.mp4')
  writeFileSync(reference, 'v')
  const inputs: any[] = []
  /** 时间戳是 8 位三十六进制，自己也可能以 b 结尾：要第 9 位的 b 才是一起画的那张 */
  const isTwin = (path: string) => /_\w{8}b\.png$/.test(path)
  let judged: string[] = []
  let type = 'phone_strap'
  let verdict: (input: any, nth: number) => any
  let filledIn = 0
  let kits = 0
  let pose: 'held' | 'other' = 'other'
  let cardShots: any[] = [shot]
  const engine = {
    readyProduct: async (item: any) => ({ product: item, photoSmall: false }), productFiles: async () => [], productKit: async () => (kits += 1, { images: ['a', 'b'], design: 'd', rev: KIT_REV }),
    strapDetails: async () => (filledIn += 1, { details: [photo, still], pose }),
    checkCaptions: async (input: any) => ({ ok: true, captions: input.captions, reason: '' }), readCard: async () => ({ ...card, shots: cardShots }),
    makeImage: async (input: any) => {
      inputs.push(input)
      const nth = inputs.length
      if (!input.pay.take()) throw Object.assign(new Error('到顶了'), { images: 0, maybePaid: false, noPay: true })
      await input.onTask({ taskId: `g${nth}`, model: 'm' })
      // 重画的那张慢一点：接着改的先有结论
      await wait(isTwin(input.outPath) ? twinMs : 5)
      mkdirSync(join(input.outPath, '..'), { recursive: true })
      writeFileSync(input.outPath, 'i')
      return { tooBig: false, images: 1 }
    },
    checkImage: async (input: any) => (judged.push(input.imagePath), verdict(input, inputs.findIndex((one) => one.outPath === input.imagePath) + 1)),
    videoModels: async () => ['m'], submitVideo: async () => 't', queryVideo: async () => ({ status: 'succeeded', url: 'u' }), download: async (_: string, path: string) => writeFileSync(path, 'v'),
    checkVideo: async () => ({ same: true, confidence: 0.9, reason: '' }), compose: async (input: any) => writeFileSync(input.outPath, 'f'), checkFinal: async () => [], clipSeconds: async () => 5,
  }
  const use = (next: object) => setViralShootTestDependencies({ pollMs: 1, waitUnitMs: 1, listProducts: async () => [{ id: 'e', name: 'P-1', type }] as never, engine: next as never })
  use(engine)
  let twinMs = 5
  const ended = async (id: string) => {
    for (let i = 0; i < 2000; i += 1) {
      const job = (await service.list()).find((item) => item.id === id)!
      if (['done', 'failed', 'review'].includes(job.status)) return job
      await wait(5)
    }
    throw new Error('等太久')
  }
  const go = async (next: typeof verdict, kind = 'phone_strap', slow = 5) => {
    inputs.length = 0
    judged = []
    type = kind
    twinMs = slow
    verdict = next
    return await ended((await service.create({ referencePath: reference, productId: 'e', autoStart: true })).id)
  }
  const bad = (faults: number, edit = true, reason = `${faults} wrong`) => ({ ok: false, reason, faults, ...(edit ? { edit: true } : {}) })
  const good = { ok: true, reason: '', bottom: 0.5 }

  // 都不合格：正好 6 张，提示里写 6 次，花费一张不漏
  let job = await go(() => bad(1))
  assert.deepEqual([job.status, inputs.length, job.usage.images, job.images['1']!.tries], ['failed', 6, 6, 6])
  assert.match(job.error!, /试了 6 次都不合格/)
  // 首饰照旧：3 张，改过的不再接着改，也不记几处毛病
  job = await go(() => ({ ok: false, reason: 'x', edit: true }), 'earring')
  assert.deepEqual([job.status, inputs.length, job.usage.images, inputs.filter((input) => input.fixFrom).length, job.images['1']!.fixFrom, 'faults' in job.images['1']!], ['failed', 3, 3, 1, undefined, false])
  assert.match(job.error!, /试了 3 次都不合格/)

  // 接着改：第 1 张 3 处 → 改成 2 处 → 越改越坏（3 处）→ 回到 2 处那张 → 人画坏了 → 还是回到那张 → 合格
  const main = () => inputs.filter((input) => !isTwin(input.outPath))
  const chain = [bad(3), bad(2, true, 'green bead'), bad(3, true, 'worse'), bad(0, false, 'the background of the product photo is back'), good]
  job = await go((input) => (isTwin(input.imagePath) ? bad(5, false) : chain[main().findIndex((one) => one.outPath === input.imagePath)]), 'phone_strap', 400)
  const line = main()
  assert.equal(job.status, 'done', job.error)
  assert.deepEqual(line.map((input) => input.fixFrom && line.findIndex((one) => one.outPath === input.fixFrom) + 1), [undefined, 1, 2, 2, 2])
  assert.match(line[3].retryReason, /^green bead; also do not bring back the earlier fault: worse$/)
  assert.match(line[4].retryReason, /^green bead; [^;]*product photo is back$/)
  assert.equal(job.usage.images, 6)
  assert.equal(job.images['1']!.path, line[4].outPath)

  // 整张重画的那张毛病更少：换它接着改
  job = await go((input, nth) => (isTwin(input.imagePath) ? bad(1, true, 'one bead') : nth === 1 ? bad(3) : inputs.length > 3 ? good : (bad(3))), 'phone_strap', 0)
  const redraw = inputs.find((input) => isTwin(input.outPath))
  assert.equal(job.status, 'done', job.error)
  assert.ok(main().some((input) => input.fixFrom === redraw.outPath && /^one bead/.test(input.retryReason)))

  // 没有能改的：整张重画，照样 6 张封顶
  job = await go(() => bad(6, false))
  assert.deepEqual([inputs.length, inputs.filter((input) => input.fixFrom).length, job.images['1']!.fixFrom], [6, 0, undefined])

  // 「再做一次」：毛病最少的那张照新看的商品先重查，合格就不再花出图的钱
  job = await go(() => bad(1))
  const best = job.images['1']!.fixFrom!
  assert.ok(existsSync(best))
  inputs.length = 0
  judged = []
  verdict = () => good
  await service.retry(job.id)
  job = await ended(job.id)
  assert.deepEqual([job.status, inputs.length, judged[0], job.images['1']!.path], ['done', 0, best, best])

  // 旧任务存着的清单没有分段图：补上，不重认；补过的不再补；首饰的旧清单不碰
  job = await go(() => good)
  const redo = async () => {
    filledIn = kits = 0
    await service.retry(job.id)
    await ended(job.id)
    return [filledIn, kits]
  }
  assert.deepEqual(await redo(), [1, 0])
  assert.deepEqual(await redo(), [0, 0])
  // 商品图是拎着的：先出「拿着」那张定样；别的「拿着」画面各有各的拍法。不是拎着的照旧先出挂手机上的
  const order = [{ ...shot, id: 's1', action: 'worn' }, { ...shot, id: 's2', setup: 2 }, { ...shot, id: 's3', setup: 3 }]
  cardShots = order
  use({ ...engine, productKit: async () => ({ images: ['a', 'b'], design: 'd', rev: KIT_REV, details: [photo, still], pose }) })
  for (const [now, first] of [['held', 2], ['other', 1]] as const) {
    pose = now
    job = await go(() => good)
    assert.deepEqual([job.status, inputs[0].shot.setup], ['done', first], now)
    if (now === 'held') assert.deepEqual(Object.fromEntries(inputs.map((input) => [input.shot.setup, input.variant])), { 1: 0, 2: 0, 3: 1 })
  }
  cardShots = [shot]
  use(engine)
  job = await go(() => good, 'necklace')
  assert.deepEqual(await redo(), [0, 0])
  console.log('viral-shoot-strap-tries smoke OK')
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 留给系统清理 */ }
    process.exit()
  })
