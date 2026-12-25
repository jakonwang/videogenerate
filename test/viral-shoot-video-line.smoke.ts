/**
 * 首帧图好了以后这一段：跟着商品找化掉的地方、前后是不是同一件、没答上来不算合格；
 * 先出一条、哪张图好了先拍哪个镜头、太慢的不等、停了不再交。假平台，不花钱。
 * 运行：npx tsx test/viral-shoot-video-line.smoke.ts
 */
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-line-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const sharp = (await import('sharp')).default
  const { runFfmpeg } = await import('../src/main/modules/ffmpeg/runner')
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const { trackPiece, placeAt } = await import('../src/main/modules/viral-shoot/trackPiece')
  const { meltCrop, trackSpots } = await import('../src/main/modules/viral-shoot/meltFrames')
  const { checkSamePiece } = await import('../src/main/modules/viral-shoot/continuity')
  const { viralEngine, firstFrameOf } = await import('../src/main/modules/viral-shoot/engine')
  const { viralShootService: service, setViralShootTestDependencies } = await import('../src/main/modules/viral-shoot/service')

  // ---- 镜头平移，耳环从左走到右；中间化成一团再变回来
  const noise = await sharp({ create: { width: 90, height: 160, channels: 3, background: '#caa08c', noise: { type: 'gaussian', mean: 175, sigma: 14 } } }).png().toBuffer()
  const skin = await sharp(noise).resize(720, 1280, { kernel: 'cubic' }).png().toBuffer()
  const ring = Buffer.from('<svg width="90" height="90"><circle cx="45" cy="45" r="36" fill="none" stroke="#333" stroke-width="7"/><circle cx="45" cy="45" r="16" fill="#eee" stroke="#111" stroke-width="5"/><path d="M45 9V29M45 61V81M9 45H29M61 45H81" stroke="#222" stroke-width="6"/></svg>')
  const mess = Buffer.from('<svg width="90" height="90"><path d="M5 80Q40 20 60 70T88 10" fill="none" stroke="#a88" stroke-width="5"/></svg>')
  const clip = async (name: string, melted: (i: number) => boolean) => {
    await Promise.all(Array.from({ length: 72 }, async (_, i) => sharp(skin).composite([{ input: melted(i) ? mess : ring, left: 150 + i * 5, top: 600 }]).png({ compressionLevel: 1 }).toFile(join(root, `${name}_${String(i).padStart(3, '0')}.png`))))
    const out = join(root, `${name}.mp4`)
    await runFfmpeg({ args: ['-y', '-loglevel', 'error', '-framerate', '24', '-i', join(root, `${name}_%03d.png`), '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', out] })
    return out
  }
  const [melt, clean] = await Promise.all([clip('melt', (i) => i >= 34 && i < 46), clip('clean', () => false)])
  const box: [number, number, number, number] = [208, 469, 333, 539]
  const changed = await clip('changed', (i) => i >= 34)
  const [bad, good] = await Promise.all([trackPiece(melt, box), trackPiece(clean, box)])
  const end = placeAt(good, Math.round(2.8 * good.fps))!.box
  // 跟丢了、中途改认过的：不信那时的框（会认到耳朵上去），照最近跟稳的地方看，越久看得越大
  const at = (x: number, like: number, fresh?: true) => ({ x, y: 0.5, w: 0.06, h: 0.04, like, ...(fresh ? { fresh } : {}) })
  const lost = { fps: 10, light: [], frames: [at(0.3, 1), at(0.5, 0.5), at(0.9, 0.4), at(0.9, 0.3), at(0.9, 0.3), at(0.9, 0.3), at(0.9, 0.3), at(0.9, 0.3), at(0.9, 0.3)] }
  assert.deepEqual([placeAt(lost, 0)!.sure, placeAt(lost, 1)!.sure, placeAt(lost, 8)!.box], [true, false, placeAt(lost, 0)!.box])
  const views = [0, 1, 4, 8].map((frame) => meltCrop(lost, frame, { left: 0, top: 0, side: 1 }))
  assert.ok(views[0]!.side <= views[1]!.side && views[1]!.side < views[2]!.side && views[3]!.side === 432, JSON.stringify(views))
  assert.ok(views[3]!.left <= 0.3 * 720 && views[3]!.left + views[3]!.side >= 0.3 * 720)
  const again2 = { ...lost, frames: [at(0.3, 1), at(0.5, 0.6, true), at(0.7, 0.99)] }
  assert.deepEqual([placeAt(again2, 2)!.sure, placeAt(again2, 2)!.box], [false, [270, 480, 730, 520]], '改认以后两处都框进来')
  assert.equal(placeAt(null, 3), undefined)
  const middle = (end[0] + end[2]) / 2
  assert.ok(Math.abs(middle - ((150 + 67 * 5 + 45) / 720) * 1000) < 25, `跟着走到右边：${end}`)
  assert.deepEqual(trackSpots(good), [], '好的不问')
  const spots = trackSpots(bad)
  assert.ok(spots.some((spot) => spot.start <= 38 && spot.end >= 40), JSON.stringify(spots))

  assert.ok(spots.every((spot) => !spot.stuck))
  assert.ok(trackSpots(await trackPiece(changed, box)).every((spot) => spot.stuck), '变了就没变回来，后面全不要')

  // ---- 两个镜头是不是同一件：左右换个位置再问，两遍都说不一样才算；没人答不当合格
  const crop = join(root, 'crop.jpg')
  await sharp(ring).flatten({ background: '#fff' }).jpeg().toFile(crop)
  const compare = async (replies: Array<object | null>) => {
    let n = 0
    const result = await checkSamePiece({ views: [{ id: 's1', crop, size: 2 }, { id: 's2', crop, size: 1 }], productPath: crop, noun: 'earring', target: 'the stars', label: '耳环', workDir: join(root, 'same'), ask: async () => { const reply = replies[Math.min(n++, replies.length - 1)]; return reply ? JSON.stringify(reply) : '' } })
    return { result, n }
  }
  const differs = (odd: string) => ({ answer: 'different', odd, what: '两颗星变三颗' })
  assert.deepEqual(await compare([{ answer: 'same' }]), { result: { problems: [] }, n: 1 })
  assert.deepEqual((await compare([differs('B'), { answer: 'same' }])).result, { problems: [] }, '第二遍说一样就放过')
  const odd = (await compare([differs('B'), differs('A')])).result!
  assert.deepEqual([odd.problems.length, odd.problems[0]!.shotId], [1, 's2'])
  assert.match(odd.problems[0]!.text, /不是同一件：两颗星变三颗/)
  assert.equal((await compare([null])).result, null)

  // ---- 有一项没人答：不当合格；再看一遍只问没答的那项
  let counting = false
  const asked: string[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(chunk)).on('end', () => {
      const prompt = JSON.parse(Buffer.concat(chunks).toString('utf8')).messages.at(-1).content.map((part: any) => part.text ?? '').join('\n')
      asked.push(/^Count the/.test(prompt) ? 'count' : /^Close-up of/.test(prompt) ? 'parts' : 'look')
      const reply = /^Count the/.test(prompt) ? (counting ? { where: [], count: 2 } : {}) : /^Close-up of/.test(prompt) ? { parts: [], drop: [], extra: [] } : { same: true, broken: false, first_bad_frame: 0, confidence: 0.95, reason: '一致' }
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cloneRepo.getCredentials = async () => ({ grsaiApiKey: 'test', grsaiHost: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }) as never
  const look = () => viralEngine.checkVideo({ jobId: 'j', productId: 'p', videoPath: clean, imagePath: crop, kit: { images: [crop, crop], design: 'd' } as never, action: 'pair', needSec: 2.4, box })
  assert.equal(await look(), null, '数件数没人答，不能当合格')
  const looks = asked.filter((item) => item === 'look').length
  counting = true
  asked.length = 0
  assert.equal((await look())!.same, true)
  assert.ok(looks > 0 && !asked.includes('look') && asked.includes('count'), `只重问没答的：${asked}`)
  // 没记下商品位置的旧片：说一声留给人看，不标成「没答上来」，免得一直重问
  const unplaced = await viralEngine.checkFinal({ videoPath: clean, shots: [], workDir: join(root, 'unplaced'), kit: { images: [crop, crop], design: 'd' }, pieces: [{ id: 's1', path: clean, from: 0.3, to: 2 }], only: ['piece'] } as never)
  assert.deepEqual(unplaced.map((problem) => [/没记下商品在画面哪里/.test(problem.text), problem.missing, problem.shotId]), [[true, undefined, undefined]])
  // 本机检查跑不起来：不能当合格，也不花钱去问；好了以后同一条能查过
  const real = childProcess.spawn
  const swap = (spawn: unknown) => { (childProcess as any).spawn = spawn; syncBuiltinESMExports() }
  swap((file: string, ...rest: any[]) => { if (/ffmpeg(\.exe)?$/i.test(file)) throw new Error('ffmpeg 起不来'); return (real as any)(file, ...rest) })
  asked.length = 0
  const again = join(root, 'again.mp4')
  copyFileSync(clean, again)
  const judge = () => viralEngine.checkVideo({ jobId: 'j', productId: 'p', videoPath: again, imagePath: crop, kit: { images: [crop, crop], design: 'd' } as never, action: 'pair', needSec: 2.4, box })
  assert.deepEqual([await judge(), asked.length], [null, 0])
  swap(real)
  assert.equal((await judge())!.same, true, '失败的不记着')
  server.close()
  await assert.rejects(runFfmpeg({ timeoutMs: 1, args: ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=s=1920x1080:d=60', '-f', 'null', '-'] }), /超时/)
  // 几个镜头同时要同一张首帧：只做一次，不留半张
  const frames = await Promise.all([1, 2, 3].map(() => firstFrameOf(crop)))
  assert.equal(new Set(frames).size, 1)
  assert.equal((await sharp(frames[0]!).metadata()).height, 1920)
  assert.ok(!existsSync(`${frames[0]}.part`))

  // ---- 流程
  const shot = (n: number, action = 'worn', sec = 3) => ({ id: `s${n}`, startSec: (n - 1) * sec, endSec: n * sec, frameSec: 1, action, setup: n, framing: '', motion: 'm', faceVisible: false })
  const log: string[] = []
  const setup = (over: object) => {
    log.length = 0
    let task = 0
    setViralShootTestDependencies({ pollMs: 1, listProducts: async () => [{ id: 'p', name: 'A-1', type: 'earring' }] as never, engine: {
      readyProduct: async (product: any) => ({ product, photoSmall: false }), productFiles: async () => [], checkCaptions: async (input: any) => ({ ok: true, captions: input.captions, reason: '' }),
      readCard: async () => ({ suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [shot(1), shot(2), shot(3)] }), productKit: async () => ({ images: ['a', 'b'], design: 'd' }),
      makeImage: async (input: any) => { log.push(`image ${input.shot.id}`); writeFileSync(input.outPath, 'i'); return { tooBig: false, images: 1 } },
      checkImage: async () => ({ ok: true, reason: '', bottom: 0.5 }), videoModels: async () => ['m1'],
      submitVideo: async (input: any) => { log.push(`video ${input.shot.id}`); return `${input.shot.id}-${(task += 1)}` },
      queryVideo: async () => ({ status: 'succeeded', url: 'u' }), download: async (_url: string, path: string) => writeFileSync(path, 'v'),
      checkVideo: async () => ({ same: true, confidence: 0.9, reason: '' }), compose: async (input: any) => writeFileSync(input.outPath, 'f'), checkFinal: async () => [], clipSeconds: async () => 6, ...over,
    } as never })
  }
  const videos = () => log.filter((line) => line.startsWith('video'))
  const start = async () => {
    const job = await service.create({ referencePath: join(root, 'melt.mp4'), productId: 'p' })
    await until(job.id, ['ready'])
    await service.start(job.id)
    return job.id
  }
  const until = async (id: string, statuses: string[]) => {
    for (let i = 0; i < 3000; i += 1) {
      const job = (await service.list()).find((item) => item.id === id)!
      if (statuses.includes(job.status)) return job
      await wait(5)
    }
    throw new Error(`等不到 ${statuses}`)
  }
  const ended = (id: string) => until(id, ['done', 'review', 'failed', 'stopped'])
  const draw = async (input: any) => { log.push(`image ${input.shot.id}`); writeFileSync(input.outPath, 'i'); return { tooBig: false, images: 1 } }

  // 第三张画得慢：前两个镜头先拍；每个镜头只交一条
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  setup({ makeImage: async (input: any) => { if (input.shot.id === 's3') await held; return draw(input) } })
  const quick = await start()
  for (let i = 0; i < 400 && videos().length < 2; i += 1) await wait(5)
  assert.deepEqual(videos().sort(), ['video s1', 'video s2'])
  release()
  const whole = await ended(quick)
  assert.deepEqual([whole.status, whole.usage.videos, whole.finalTakes?.length], ['done', 3, 3], whole.error)

  // 第三张一直画不出来：够一条片了就不等，写明白；它后来画好了也不再拍
  let late = () => {}
  const never = new Promise<void>((resolve) => { late = resolve })
  setup({ readCard: async () => ({ suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [shot(1, 'worn', 5), shot(2, 'worn', 5), shot(3, 'worn', 5), shot(4, 'worn', 5)] }), makeImage: async (input: any) => { if (input.shot.id === 's3') await never; return draw(input) } })
  const slow = await ended(await start())
  assert.ok(slow.finalPath && slow.finalTakes!.length === 3, slow.error)
  assert.match(JSON.stringify([slow.problems, slow.error, slow.reviewNote]), /第 3 个镜头一直没画好，没再等它/)
  late()
  await wait(80)
  assert.deepEqual(videos().sort(), ['video s1', 'video s2', 'video s4'], '去掉的镜头不再交')

  // 画图时点停止：后来画好了也不交视频
  let go = () => {}
  const gate = new Promise<void>((resolve) => { go = resolve })
  setup({ makeImage: async (input: any) => { log.push('drawing'); await gate; return draw(input) } })
  const halted = await start()
  while (!log.includes('drawing')) await wait(2)
  await service.stop(halted)
  go()
  assert.equal((await ended(halted)).status, 'stopped')
  await wait(60)
  assert.deepEqual(videos(), [])

  // 出坏一条：回头查首帧图，是图画错的先重画，不照错图再出第二条
  const one = async () => ({ suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [shot(1, 'worn', 6)] })
  const firstFrames: string[] = []
  let imageChecks = 0
  setup({ readCard: one,
    submitVideo: async (input: any) => { firstFrames.push(input.imagePath); return `x${firstFrames.length}` },
    checkImage: async () => ((imageChecks += 1) === 2 ? { ok: false, reason: '少一颗星' } : { ok: true, reason: '', bottom: 0.5 }),
    checkVideo: async (input: any) => (input.imagePath === firstFrames[0] ? { same: false, confidence: 0.9, reason: '少一颗星', goodUntilSec: 0, wrongDesign: true } : { same: true, confidence: 0.9, reason: '' }) })
  const redrawn = await ended(await start())
  assert.deepEqual([redrawn.status, redrawn.usage.videos, new Set(firstFrames).size], ['done', 2, 2], redrawn.error)

  // 坏在后面、前面够原来的七成：剪掉后面就用，不重新出
  const looked: number[] = []
  setup({ readCard: one, checkVideo: async (input: any) => (looked.push(input.needSec), input.needSec > 5 ? { same: false, confidence: 0.9, reason: '耳环化掉', goodUntilSec: 5 } : { same: true, confidence: 0.9, reason: '' }) })
  const cut = await ended(await start())
  assert.deepEqual([cut.status, cut.usage.videos, looked.length], ['done', 1, 2], cut.error)
  assert.ok(Math.abs(looked[1]! - 4.65) < 0.01, '前面那段单独查过')

  // 整条检查有一项没答：只重问那一项，不直接丢给人
  const only: unknown[] = []
  setup({ readCard: one, checkFinal: async (input: any) => (only.push(input.only), only.length < 3 ? [{ text: '前后对比没看成', missing: 'steady' }] : []) })
  assert.equal((await ended(await start())).status, 'done')
  assert.deepEqual(only, [undefined, ['steady'], ['steady']])
  // 成片检查的最后一刻点停止：不能又变回做好了
  let checking = false
  let finish = () => {}
  const last = new Promise<void>((resolve) => { finish = resolve })
  setup({ readCard: one, checkFinal: async () => { checking = true; await last; return [] } })
  const late2 = await start()
  while (!checking) await wait(2)
  await service.stop(late2)
  finish()
  await wait(80)
  assert.equal((await ended(late2)).status, 'stopped')

  // 正在做的删掉：等它停稳再删文件夹，不会又冒出来
  checking = false
  const held2 = new Promise<void>((resolve) => { finish = resolve })
  const { mkdirSync } = await import('node:fs')
  const { dirname } = await import('node:path')
  let folder = ''
  setup({ readCard: one, compose: async (input: any) => { folder = dirname(input.outPath); checking = true; await held2; mkdirSync(folder, { recursive: true }); writeFileSync(input.outPath, 'f') } })
  const doomed = await start()
  while (!checking) await wait(2)
  await service.remove(doomed)
  assert.ok(!(await service.list()).some((item) => item.id === doomed))
  finish()
  for (let i = 0; i < 100 && existsSync(folder); i += 1) await wait(50)
  await wait(700)
  assert.equal(existsSync(folder), false, `文件夹又冒出来了：${existsSync(folder) ? readdirSync(folder) : ''}`)

  // 重做前先撤排期、退审核；正在发的不让重做，成片原样
  const guarded: string[] = []
  setViralShootTestDependencies({ pollMs: 1, listProducts: async () => [], engine: {} as never, redoGuard: async (ref) => { guarded.push(ref); throw new Error('这条正在发布，不能重做') } })
  const before = (await service.list()).find((item) => item.status === 'done')!
  await assert.rejects(service.retry(before.id), /不能重做/)
  assert.deepEqual([guarded, (await service.list()).find((item) => item.id === before.id)!.status], [[`viral:${before.id}`], 'done'])
  console.log('viral-shoot-video-line smoke OK')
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
