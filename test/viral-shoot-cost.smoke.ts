/**
 * 爆款拍法的看图花费：次数和图片量封顶、看过的不再花钱、太大的图先在原图上收小；同时确认坏片子照样拦。
 * 看图、出图都是本机假的，不产生费用。运行：npx tsx test/viral-shoot-cost.smoke.ts
 * VIRAL_ENGINE=某个旧 engine.ts 的路径：只数次数，用来做前后对比。
 */
import { isPair, pairDiffers } from './viral-shoot-pair-fake'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-cost-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

const baseline = process.env.VIRAL_ENGINE

async function main() {
  const sharp = (await import('sharp')).default
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const { runFfmpeg } = await import('../src/main/modules/ffmpeg/runner')
  const { viralEngine: engine, setViralDrawForTest } = (await import(baseline || '../src/main/modules/viral-shoot/engine')) as typeof import('../src/main/modules/viral-shoot/engine')

  type Asked = { prompt: string; model: string; images: number; pixels: number }
  const asked: Asked[] = []
  let answer: (prompt: string, ask: Asked, body: any) => unknown = () => ({})
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(chunk)).on('end', async () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const parts: any[] = body.messages.at(-1).content
      const prompt = parts.flatMap((part) => (part.text ? [part.text] : [])).join('\n')
      const sizes = await Promise.all(parts.filter((part) => part.image_url).map(async (part) => sharp(Buffer.from(part.image_url.url.split(',')[1], 'base64')).metadata()))
      const item = { prompt, model: body.model, images: sizes.length, pixels: sizes.reduce((sum, size) => sum + size.width! * size.height!, 0) }
      asked.push(item)
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(isPair(prompt) ? pairDiffers : answer(prompt, item, body)) } }] }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cloneRepo.getCredentials = async () => ({ grsaiApiKey: 'test', grsaiHost: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }) as never

  const facts = [{ part: 'round end on the lobe', count: 1, made: 'metal' }, { part: 'ribbon tail below the knot', count: 2, made: 'metal' }]
  const drop = [[100, 500], [420, 500], [900, 500]]
  const look = (tails = 2) => ({ parts: [{ n: 1, clear: true, count: 1, made: 'metal' }, { n: 2, clear: true, count: tails, made: 'metal' }], drop, extra: [] })
  const shotJson = (id: number, action: string) => ({ startSec: id * 3, endSec: id * 3 + 3, frameSec: id * 3 + 1, action, setup: id + 1, framing: 'close', motion: 'A finger comes in from the left and flicks the earring twice.', closePct: 60 })
  /** 手指 100 像素宽、耳环 fingerMm/16 倍长 */
  let handMm: Array<number> = [18]
  let design = 'Round metal end, bow, two tails.'
  let pieces = (_prompt: string) => 2
  let tails = 2
  let boxes: unknown = [[300, 420, 360, 520], [600, 420, 660, 520]]
  const good = (prompt: string): unknown => {
    if (/contact sheets of one viral video/.test(prompt)) return { suitable: true, summary: '两个镜头', person: 'p', room: 'r', captions: ['Xinh từng góc nhìn'], shots: [shotJson(0, 'touch'), shotJson(1, 'pair')] }
    if (/ONE shot of a viral jewelry video/.test(prompt)) return { action: /called it "pair"/.test(prompt) ? 'pair' : 'touch', framing: 'close', motion: 'A finger comes in from the left and flicks the earring twice.', closePct: 60 }
    if (/We want to film it the way/.test(prompt)) return { suitable: true, reason: '', captions: ['Nhìn là thích'] }
    if (/tight box around ONE earring/.test(prompt)) return { box: [220, 330, 300, 560] }
    if (/that a shopper can count/.test(prompt)) return { facts, drop }
    if (/^Close-up of/.test(prompt)) return look(tails)
    if (/Describe ONE earring/.test(prompt)) return { design }
    if (/^Measure this photo/.test(prompt)) return { earring: [[500, 400], [560, 400]], ear: null, fingers: [[[500, 300], [500, 420]]] }
    if (/classify it/.test(prompt)) return { style: 'drop', statedMm: null }
    if (/checks? ad captions|printed on the video and used as its title/.test(prompt)) return { claims: [], ok: true, captions: ['Xinh từng góc nhìn'], reason: '' }
    if (/loose earrings held in the hand/.test(prompt)) return { earring_px: ((handMm.length > 1 ? handMm.shift()! : handMm[0]!) / 16) * 100, finger_width_px: 100, box: [300, 420, 660, 520] }
    if (/around EACH single earring/.test(prompt)) return { boxes }
    if (/An illustrator who cannot see them/.test(prompt)) return { material: 'opaque silver', texture: 'plain', closing: 'post', band: 'one-fifth' }
    if (/Expected in Image 1/.test(prompt)) return { ok: true, reason: 'ok', box: [300, 420, 660, 520] }
    if (/enlarged cut-out/.test(prompt)) return { parts: [], same: true, reason: 'ok' }
    if (/STANDOUTS: on the real picture/.test(prompt)) return { tiles: [{ n: 1, shape: 'same' }], standouts: [], build: ['connection', 'place', 'thickness', 'outline', 'added', 'proportion'].map((what) => ({ what, shape: 'same' })) }
    if (/"banned"/.test(prompt)) return { place: true, light: true, clutter: true, copy: false, same: [], banned: [] }
    if (/^Count the earrings/.test(prompt)) return { where: [], count: pieces(prompt) }
    if (/two moments of the same short jewelry video|One picture with three panels/.test(prompt)) return { answer: 'same' }
    if (/Look only at the necklace/.test(prompt)) return { left: { in_view: false, count: 0 }, right: { in_view: false, count: 0 } }
    if (/frames of one finished jewelry video/.test(prompt)) return { ok: true, problems: [] }
    return { same: true, broken: false, first_bad_frame: 0, confidence: 0.95, reason: '一致' }
  }
  answer = good

  // 商品图：左右一对；参考视频两个镜头；画面和视频都是手机大小
  const photo = join(root, 'photo.png')
  await sharp({ create: { width: 1200, height: 1200, channels: 3, background: '#334455' } }).png().toFile(photo)
  const product = { id: 'p', name: 'A-1', type: 'earring', realSizeMm: 18, coverImagePath: photo, images: [], productAnalysis: {} } as never
  const video = async (name: string, colour: string, seconds: number, size = '1080x1920') => {
    const path = join(root, name)
    await runFfmpeg({ args: ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${colour}:s=${size}:d=${seconds}:r=15`, '-pix_fmt', 'yuv420p', path] })
    return path
  }
  const reference = await video('ref.mp4', '0x885533', 6)
  const clip = await video('clip.mp4', '0xaa8877', 5)
  let drawn = 0
  const plain = { r: 200, g: 170, b: 155 }
  let drawPrompt = ''
  const paintedBy: string[] = []
  let drawnFrom: string[] = []
  let patches = 0
  setViralDrawForTest(async ({ outputPath, prompt, credentials, imagePaths, aspectRatio, onTask }) => {
    drawn += 1
    if (aspectRatio === '1:1') {
      // 放大重画的那一小块：不留任务号，重启后不会把它当成整张图
      assert.equal(onTask, undefined)
      patches += 1
      await sharp(imagePaths[0]!).png().toFile(outputPath)
      return { model: 'fake' }
    }
    drawnFrom = imagePaths
    paintedBy.push(String(credentials.livePhotoReplaceImageModel))
    drawPrompt = prompt
    // 平整的皮肤底，两只深色耳环，正好在上面说的框里
    const bar = { input: { create: { width: 40, height: 180, channels: 3 as const, background: '#222233' } }, top: 816 }
    await sharp({ create: { width: 1080, height: 1920, channels: 3, background: plain } }).composite([{ ...bar, left: 336 }, { ...bar, left: 660 }]).png().toFile(outputPath)
    return { model: 'fake' }
  })

  const usage = async (label: string, run: () => Promise<unknown>) => {
    asked.length = 0
    drawn = 0
    await run()
    const row = { calls: asked.length, images: asked.reduce((sum, item) => sum + item.images, 0), mp: Math.round(asked.reduce((sum, item) => sum + item.pixels, 0) / 1e5) / 10, drawn }
    table.push([label, row.calls, row.images, row.mp, row.drawn])
    return row
  }
  const table: Array<[string, number, number, number, number]> = []
  const readCard = (dir: string, fresh?: boolean) => engine.readCard({ videoPath: reference, workDir: join(root, dir), product: 'A-1', productImages: [photo], language: 'Vietnamese', fresh } as never)
  const card = await (async () => {
    let value: Awaited<ReturnType<typeof readCard>> | undefined
    const row = await usage('看参考视频', async () => { value = await readCard('j1') })
    if (!baseline) assert.ok(row.calls <= 3 && row.images <= 7, JSON.stringify(row))
    return value!
  })()
  assert.deepEqual(card.shots.map((shot) => shot.action), ['touch', 'pair'])
  let kit!: Awaited<ReturnType<typeof engine.productKit>>
  const kitRow = await usage('看商品图', async () => { kit = await engine.productKit(product, join(root, 'j1')) })
  assert.equal(kit.facts!.length, 2)
  await usage('核对字幕', () => engine.checkCaptions({ captions: ['Xinh'], product: 'A-1', kit, language: 'Vietnamese' }))
  const [worn, pair] = card.shots as [(typeof card.shots)[0], (typeof card.shots)[0]]
  const paths = { worn: join(root, 'j1', 'image_1_a.png'), pair: join(root, 'j1', 'image_2_a.png') }
  const make = (shot: typeof worn, outPath: string, masterPath?: string, use = kit) => engine.makeImage({ shot, card, kit: use, referencePath: reference, masterPath, outPath })
  await usage('出图量大小·戴着', () => make(worn, paths.worn))
  await usage('检查图·戴着', () => engine.checkImage({ shot: worn, kit, imagePath: paths.worn }))
  await usage('出图量大小·手拿', () => make(pair, paths.pair, paths.worn))
  await usage('检查图·手拿', () => engine.checkImage({ shot: pair, kit, imagePath: paths.pair, masterPath: paths.worn }))
  const judge = (action: 'touch' | 'pair', videoPath = clip, needSec = 3) => engine.checkVideo({ jobId: 'j', productId: 'p', videoPath, imagePath: paths[action === 'pair' ? 'pair' : 'worn'], kit, action, needSec, box: [300, 420, 660, 520] })
  const wornRow = await usage('检查视频·戴着', async () => assert.equal((await judge('touch'))!.same, true))
  const pairRow = await usage('检查视频·手拿', async () => assert.equal((await judge('pair'))!.same, true))
  const finalRow = await usage('检查成片', async () => assert.deepEqual(await engine.checkFinal({ videoPath: reference, shots: [{ id: 's1', from: 0, to: 3 }, { id: 's2', from: 3, to: 6 }], workDir: join(root, 'final'), captions: ['a'], kit, pieces: [{ id: 's1', path: clip, from: 0.3, to: 3.3, box: [300, 420, 660, 520], imagePath: paths.worn }, { id: 's2', path: clip, from: 0.3, to: 3.3, box: [300, 420, 660, 520], imagePath: paths.pair }] }), []))
  const total = (rows = table) => rows.reduce((sum, row) => [sum[0]! + row[1], sum[1]! + row[2], Math.round((sum[2]! + row[3]) * 10) / 10, sum[3]! + row[4]], [0, 0, 0, 0])
  const whole = total()
  table.push(['一条片子合计（第一次做这款）', ...(whole as [number, number, number, number])])

  // 同款、同参考再做一条
  const again = total([['', ...Object.values(await usage('再做：看参考视频', () => readCard('j2'))) as [number, number, number, number]], ['', ...Object.values(await usage('再做：看商品图', () => engine.productKit(product, join(root, 'j2')))) as [number, number, number, number]]])
  // 画大了：量出来 30 毫米，该 18 毫米
  handMm = [30]
  const bigRow = await usage('一张太大的图（30→18 毫米）', async () => {
    const result = await make(pair, join(root, 'j1', 'image_3_a.png'), paths.worn)
    if (!baseline) assert.equal(result.tooBig, false)
  })
  if (!baseline) assert.equal(bigRow.drawn, 2, '只花原来那张和放大重画，收小不花出图的钱')
  console.table(table.map(([step, calls, images, mp, drawnImages]) => ({ 步骤: step, 看图次数: calls, 图片张数: images, 百万像素: mp, 出图张数: drawnImages })))
  if (baseline) return void server.close()

  // ---- 背景要和原片差不多：不管上一张为什么打回，重画都给原片那一帧
  for (const [retryReason, given] of [['the things around are the same ones as in the reference video (glass)', true], ['too many stones', true]] as const) {
    drawnFrom = []
    await engine.makeImage({ shot: worn, card, kit, referencePath: reference, outPath: join(root, 'j1', `image_9_${retryReason.length}.png`), retryReason } as never)
    assert.equal(drawnFrom.some((path) => path.endsWith('.pose.jpg')), given)
  }

  // ---- 出图先用 600 积分的 GPT Image；两个都报维护才用 1200 的 nano-banana。设置里填了贵的也不听它的
  assert.deepEqual([...new Set(paintedBy)], ['gpt-image-2.6'], '出图、改小都是便宜的')
  assert.ok(patches >= 2, '每张画面都放大重画过')
  assert.ok(whole[3]! * 600 <= 2400, `一条片子两张画面、各放大重画一次，画面 ${whole[3]! * 600} 积分`)
  const { viralImageModel } = await import('../src/main/modules/viral-shoot/engine')
  assert.deepEqual([0, 1, 2, 3].map((n) => viralImageModel(n)), ['gpt-image-2.6', 'gpt-image-2.5', 'nano-banana-2.1', 'gpt-image-2.6'])

  // ---- 上限
  // 12-23 每张画面多两次看图（背景雷同、形状连法），从 90 张放到 95；12-24 视频隔半秒看一张、成片每个镜头放大比真商品，放到 105；12-25 每张画面放大重画前先找耳环、看花纹，放到 60 次、110 张
  assert.ok(whole[0]! <= 60 && whole[1]! <= 110, `一条片子 ${whole}`)
  assert.ok(wornRow.calls <= 12 && pairRow.calls <= 12 && finalRow.images <= 28)
  assert.ok(again[0]! <= 1 && again[1]! <= 1, '同款同参考只再问一次合不合适、写字幕')
  assert.ok(asked.length > 0 && kitRow.calls <= 5)

  // ---- 存着的什么时候作废
  assert.ok((await usage('重新分析', () => readCard('j3', true))).calls >= 3, '用户要重新分析就真的重看')
  assert.ok((await usage('重看商品', () => engine.productKit(product, join(root, 'j3'), 'earring', true))).calls >= 3)
  // 参考里是男生：只在这里记进拍法卡，存过的再用还是男生；没答的不记
  if (!baseline) {
    const before = answer
    assert.equal(card.presenter, undefined)
    answer = (prompt, item, body) => { const said = before(prompt, item, body); return /contact sheets of one viral video/.test(prompt) ? { ...(said as object), presenter: 'man' } : said }
    const man = await readCard('j5', true)
    assert.equal(man.presenter, 'man')
    assert.match(man.person, /Vietnamese man/)
    assert.equal((await readCard('j6')).presenter, 'man')
    answer = before
  }
  const photo2 = join(root, 'photo2.png')
  await sharp({ create: { width: 1200, height: 1200, channels: 3, background: '#335544' } }).png().toFile(photo2)
  assert.ok((await usage('换图', () => engine.productKit({ ...(product as object), coverImagePath: photo2 } as never, join(root, 'j4')))).calls >= 3, '换了商品图要重看')
  await engine.forgetKit(kit)
  assert.ok((await usage('作废', () => engine.productKit(product, join(root, 'j5')))).calls >= 3)
  const cache = await import('../src/main/modules/viral-shoot/visionCache')
  assert.notEqual(cache.visionKey('product', 'a', 'prompt 1'), cache.visionKey('product', 'a', 'prompt 2'), '改了提示词就对不上')
  // 没答上来的不存
  answer = (prompt) => (/that a shopper can count/.test(prompt) ? {} : good(prompt))
  const photo3 = join(root, 'photo3.png')
  await sharp({ create: { width: 900, height: 900, channels: 3, background: '#553344' } }).png().toFile(photo3)
  const other = { ...(product as object), coverImagePath: photo3 } as never
  await assert.rejects(engine.productKit(other, join(root, 'j6')), /看图平台没回答/)
  // 列出来了、复核的一个都没回答：清单会被清空，也不能照拍（A-36）
  answer = (prompt) => (/^Close-up of/.test(prompt) ? {} : good(prompt))
  await assert.rejects(engine.productKit(other, join(root, 'j6b')), /看图平台没回答/)
  // 真的没有数得清的零件：照常做
  answer = (prompt) => (/that a shopper can count/.test(prompt) ? { facts: [] } : good(prompt))
  assert.equal((await engine.productKit(other, join(root, 'j6c'), 'earring', true)).facts, undefined)
  answer = good
  assert.equal((await engine.productKit(other, join(root, 'j7'))).facts!.length, 2, '那次没答上来，下次重新看')

  // ---- 描述拿不准：放大再看一次；还不清就不当标准答案
  const shared = await import('../src/shared/viralShoot')
  assert.equal(shared.isUnsureDesign('One large round clear textured stone.'), false)
  for (const line of ['It is unclear whether the ends are beads or stones.', 'individual stones cannot be resolved.', '看不清是钻还是珠']) assert.equal(shared.isUnsureDesign(line), true, line)
  design = 'A small bow. The end may be a bead or a stone.'
  let closeLooks = 0
  answer = (prompt) => (/strong enlargement/.test(prompt) ? (closeLooks += 1, { design: 'A small bow. The end is unclear.' }) : good(prompt))
  const vague = await engine.productKit(product, join(root, 'j8'), 'earring', true)
  assert.deepEqual([vague.design, vague.unclear, closeLooks], ['A small bow.', true, 1])
  answer = (prompt) => (/strong enlargement/.test(prompt) ? { design: 'A small bow with one round metal bead.' } : good(prompt))
  const clear = await engine.productKit(product, join(root, 'j9'), 'earring', true)
  assert.deepEqual([clear.design, clear.unclear], ['A small bow with one round metal bead.', undefined])
  answer = good

  // ---- 坏片子照样拦
  const { effectiveModel } = await import('../src/main/modules/mix-pool/tagger')
  const mainModel = effectiveModel({ kind: 'grsai', baseUrl: '', apiKey: '', model: asked[0]!.model })
  pieces = () => 3
  assert.match((await judge('pair'))!.reason, /3 只耳环/)
  assert.match((await judge('touch'))!.reason, /3 只耳环/, '戴着的多出第三只也要拦')
  pieces = () => 2
  // 中途少了一只：第 2 秒以后都只有一只
  let sec = 0
  const lost = join(root, 'lost.mp4')
  await runFfmpeg({ args: ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0xaa8877:s=1080x1920:d=5:r=15', '-vf', "drawbox=x=0:y=0:w=iw:h=ih:color=0xb08d7c:t=fill:enable='gt(t,2)'", '-pix_fmt', 'yuv420p', lost] })
  void sec
  const colourCount = async (path: string, from: (red: number) => number) => {
    // 假模型真的看图：按画面颜色答数
    answer = good
    const real = server.listeners('request')[0] as (...args: any[]) => void
    server.removeAllListeners('request')
    server.on('request', (req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk) => chunks.push(chunk)).on('end', async () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        const parts: any[] = body.messages.at(-1).content
        const prompt = parts.flatMap((part) => (part.text ? [part.text] : [])).join('\n')
        let reply = good(prompt)
        if (/^Count the earrings/.test(prompt)) {
          const stats = await sharp(Buffer.from(parts.find((part) => part.image_url).image_url.url.split(',')[1], 'base64')).stats()
          reply = { where: [], count: from(stats.channels[0]!.mean) }
        }
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }))
      })
    })
    try { return await judge('pair', path) } finally {
      server.removeAllListeners('request')
      server.on('request', real)
    }
  }
  const dropped = await colourCount(lost, (red) => (red > 173 ? 1 : 2))
  assert.equal(dropped!.same, false)
  assert.match(dropped!.reason, /从 2 只变成了 1 只/)
  assert.ok(dropped!.goodUntilSec! < 3)
  // 只有主模型说少，另一家说没少：不误拦；两家都说才拦；复核没人答不能当合格
  answer = (prompt, item) => (/^Count the earrings/.test(prompt) ? { count: item.model === mainModel ? 3 : 2 } : good(prompt))
  assert.equal((await judge('pair'))!.same, true)
  answer = (prompt) => (/^Count the earrings/.test(prompt) ? {} : good(prompt))
  assert.equal(await judge('pair'), null, '数不出来不能当合格')
  answer = (prompt) => (/^Close-up of/.test(prompt) ? {} : good(prompt))
  assert.equal(await judge('touch'), null, '数特征没人答也不能当合格')
  const silent = await engine.checkImage({ shot: worn, kit, imagePath: paths.worn })
  assert.deepEqual([silent.ok, silent.noAnswer], [false, true])
  answer = good
  tails = 3
  assert.match((await judge('touch'))!.reason, /本来是 2 个，变成了 3 个/)
  tails = 2
  // 款式比对、首图、成片的复核只问主模型
  asked.length = 0
  answer = (prompt) => (/enlarged cut-out/.test(prompt) ? { same: false, kind: 'motif', reason: 'the bow became a flower' } : good(prompt))
  assert.equal((await engine.checkImage({ shot: worn, kit, imagePath: paths.worn })).reason, 'the bow became a flower')
  const doubt = (item: { prompt: string }) => /Another inspector, who is sometimes wrong/.test(item.prompt)
  assert.deepEqual([...new Set(asked.filter((item) => /enlarged cut-out/.test(item.prompt) && !doubt(item)).map((item) => item.model))], [mainModel])
  assert.deepEqual(asked.filter(doubt).map((item) => item.model), ['gpt-6.2-sol'], '只有笼统那一眼说不像：看得准的那个对着真图再看一次')
  answer = good
  // 同一个人：后面的画面照着第一张画，商品只认商品图；指甲不一样在出视频前就打回，和原来那次看图一起问，不多花次数
  await engine.makeImage({ shot: pair, card: { ...card, person: 'pink nails with tiny flowers, ivory top' }, kit, referencePath: reference, masterPath: paths.worn, outPath: join(root, 'j1', 'image_5_a.png') })
  assert.match(drawPrompt, /Person: pink nails, ivory top/)
  assert.match(drawPrompt, /Image 2 is only for the woman and the place, NEVER for the jewelry/)
  const same = (extra: object, masterPath?: string) => {
    asked.length = 0
    answer = (prompt) => (/Expected in Image 1/.test(prompt) ? { ...(good(prompt) as object), ...extra } : good(prompt))
    return engine.checkImage({ shot: pair, kit, imagePath: paths.pair, masterPath, person: 'plain pink nails' })
  }
  assert.equal((await same({ nails: { answer: 'same' }, skin: 'same' }, paths.worn)).ok, true)
  assert.equal(asked.filter((item) => /Expected in Image 1/.test(item.prompt)).length, 1, '指甲并在原来那次里问')
  const nails = { image1: 'pink with a flower', image2: 'plain pink', answer: 'different' }
  const changed = await same({ nails }, paths.worn)
  assert.deepEqual([changed.ok, /must be "plain pink"/.test(changed.reason), asked.filter((item) => !/"banned"/.test(item.prompt)).length], [false, true, 2], '两遍都说不一样才打回，款式那几项不再问（背景是同时问的）')
  assert.equal((await same({ nails })).ok, true, '第一张没有可比的')
  assert.ok(!/nails/.test(asked[0]!.prompt))
  answer = good
  // 视频里的指甲：和款式比对一次问完；说变了要再问一遍，两遍都说才换备用
  const { viralJobStore } = await import('../src/main/modules/viral-shoot/jobStore')
  ;(await viralJobStore.read()).set('j', { id: 'j', card: { person: 'slim hands, glossy mauve-red nails with one sparkly accent nail' } } as never)
  const matches = () => asked.filter((item) => /REFERENCE:/.test(item.prompt))
  asked.length = 0
  assert.equal((await judge('pair'))!.same, true)
  assert.equal(asked.length, pairRow.calls, '看图次数不变')
  assert.equal(matches().length, 1)
  assert.match(matches()[0]!.prompt, /\(nails\).*"glossy mauve-red nails"/)
  const recolour = { same: true, broken: true, first_bad_frame: 2, confidence: 0.9, reason: '拇指指甲由深红变成裸粉' }
  asked.length = 0
  answer = (prompt) => (/REFERENCE:/.test(prompt) ? recolour : good(prompt))
  const nude = (await judge('pair'))!
  assert.deepEqual([nude.same, nude.reason, nude.goodUntilSec! < 3, asked.length <= pairRow.calls + 1], [false, recolour.reason, true, true], '判不合格：同时问出去的不算，后面的不再问')
  let round = 0
  assert.deepEqual([nude.wrongDesign, nude.design], [undefined, undefined], '指甲不对不算款式错')
  answer = (prompt) => (/REFERENCE:/.test(prompt) ? { same: false, broken: false, first_bad_frame: 1, confidence: 0.9, reason: '外框没有镶钻' } : good(prompt))
  assert.deepEqual([(await judge('pair'))!.wrongDesign, (await judge('pair'))!.goodUntilSec], [true, 0])
  assert.equal((await judge('pair'))!.design, true, '款式错要有标记，拍坏了才会换动作')
  answer = (prompt) => (/REFERENCE:/.test(prompt) ? { same: false, broken: false, first_bad_frame: 3, confidence: 0.9, reason: '后面变了款' } : good(prompt))
  const later = (await judge('pair'))!
  assert.deepEqual([later.design, later.wrongDesign], [true, undefined], '中途才变的也算款式坏，但不怪首帧图')
  assert.match(matches().at(-1)!.prompt, /only ONE earring of the pair is wrong/)
  answer = (prompt) => (/REFERENCE:/.test(prompt) && (round += 1) === 1 ? recolour : good(prompt))
  assert.equal((await judge('pair'))!.same, true, '只有一遍说变了，不误杀')
  // 整条检查：写出来的颜色对不上，嘴上说没问题也算
  const nailsReply = { ok: true, problems: [], nails: { seen: { s1: 'nude pink', s2: 'deep red' }, odd_shot: 's1' } }
  let real: unknown = true
  answer = (prompt) => (/Another inspector/.test(prompt) ? { real } : /frames of one finished jewelry video/.test(prompt) ? nailsReply : good(prompt))
  const nailsFinal = () => engine.checkFinal({ videoPath: reference, shots: [{ id: 's1', from: 0, to: 3 }, { id: 's2', from: 3, to: 6 }], workDir: join(root, 'final2'), captions: ['a'] })
  asked.length = 0
  assert.deepEqual(await nailsFinal(), [{ shotId: 's1', kind: 'person', text: '指甲颜色和别的镜头不一样' }])
  assert.equal(asked.filter((item) => /Another inspector/.test(item.prompt)).length, 1, '两遍都这么推，也要对着画面复核一次')
  for (real of [false, undefined]) assert.deepEqual(await nailsFinal(), [], '复核没说真有就不算')
  ;(await viralJobStore.read()).delete('j')
  answer = good
  // 不花钱就看得出来的
  asked.length = 0
  assert.match((await judge('touch', await video('black.mp4', 'black', 5)))!.reason, /全黑/)
  assert.match((await judge('touch', await video('wide.mp4', '0xaa8877', 5, '1920x1080')))!.reason, /竖屏/)
  assert.match((await judge('touch', await video('tiny.mp4', '0xaa8877', 5, '270x480')))!.reason, /太小/)
  assert.equal(asked.length, 0)

  // ---- 太大：会拉弯旁边的不收，改由 AI 改一次；还是太大就如实说太大
  boxes = [[300, 420, 360, 520]]
  const missed = await make(pair, join(root, 'j1', 'image_4_a.png'), paths.worn)
  assert.deepEqual([missed.tooBig, drawn > 0], [true, true], '认不全两只就不动，标准不放松')
  boxes = [[300, 420, 360, 520], [600, 420, 660, 520]]
  // ---- 交给平台几次就记几次：戴着的放大重画一次、改小两次，一共 4 张；没拿到图的写在错误上，回查不算新的
  const lengths = [200, 150, 120]
  answer = (prompt) => (/^Measure this photo/.test(prompt) ? { earring: [[300, 400], [300 + (lengths.length > 1 ? lengths.shift()! : lengths[0]!), 400]], ear: null, fingers: [[[500, 300], [500, 420]]] } : good(prompt))
  drawn = 0
  boxes = [[300, 420, 360, 520]]
  const thrice = await make(worn, join(root, 'j1', 'image_5_a.png'))
  assert.deepEqual([thrice.images, drawn, thrice.tooBig], [4, 4, true], '改完还是太大的要作废，不再花钱放大重画')
  answer = good
  const { markPaid } = await import('../src/main/modules/clone/paidTask')
  // 下面只看回查和记账：找不到耳环，就不放大重画
  boxes = []
  const checked: string[] = []
  setViralDrawForTest(async () => { drawn += 1; throw markPaid(new Error('fetch failed'), 'g9') }, async ({ taskId, outputPath }) => {
    checked.push(taskId)
    await sharp({ create: { width: 1080, height: 1920, channels: 3, background: plain } }).png().toFile(outputPath)
    return { status: 'done', model: 'm' }
  })
  drawn = 0
  const unseen: any = await make(worn, join(root, 'j1', 'image_6_a.png')).catch((error) => error)
  assert.deepEqual([unseen.maybePaid, unseen.taskId, unseen.images, unseen.model], [true, 'g9', 1, 'gpt-image-2.6'])
  const recovered = await engine.makeImage({ shot: worn, card, kit, referencePath: reference, outPath: join(root, 'j1', 'image_7_a.png'), asked: { taskId: 'g9', model: unseen.model } })
  assert.deepEqual([recovered.images, drawn, checked], [0, 1, ['g9']], '回查到了就用，不重新出')
  // ---- 改小那张平台收下了没拿到：不当太大重画，报「先回查」并带上改之前那张
  lengths.splice(0, lengths.length, 200, 200)
  answer = (prompt) => (/^Measure this photo/.test(prompt) ? { earring: [[300, 400], [300 + (lengths.length > 1 ? lengths.shift()! : lengths[0]!), 400]], ear: null, fingers: [[[500, 300], [500, 420]]] } : good(prompt))
  let found = 'done'
  setViralDrawForTest(async ({ outputPath }) => {
    drawn += 1
    if (drawn > 1) throw markPaid(new Error('fetch failed'), 'small')
    await sharp({ create: { width: 1080, height: 1920, channels: 3, background: plain } }).png().toFile(outputPath)
    return { model: 'm' }
  }, async ({ outputPath }) => {
    if (found === 'done') await sharp({ create: { width: 540, height: 960, channels: 3, background: plain } }).png().toFile(outputPath)
    return { status: found, model: 'm' } as never
  })
  drawn = 0
  const bigImage = join(root, 'j1', 'image_8_a.png')
  const waiting: any = await make(worn, bigImage).catch((error) => error)
  assert.deepEqual([waiting.maybePaid, waiting.taskId, waiting.base, waiting.images, drawn], [true, 'small', bigImage, 2, 2])
  const askedSmall = { taskId: 'small', model: waiting.model, base: bigImage }
  lengths.splice(0, lengths.length, 80)
  const smaller = await engine.makeImage({ shot: worn, card, kit, referencePath: reference, outPath: join(root, 'j1', 'image_9_a.png'), asked: askedSmall })
  assert.deepEqual([smaller.tooBig, smaller.images, drawn], [false, 0, 2], '改小那张拿到了就用')
  assert.equal((await sharp(join(root, 'j1', 'image_9_a.png')).metadata()).width, 1080)
  found = 'failed'
  const back = await engine.makeImage({ shot: worn, card, kit, referencePath: reference, outPath: join(root, 'j1', 'image_10_a.png'), asked: askedSmall })
  assert.deepEqual([back.images, drawn, existsSync(join(root, 'j1', 'image_10_a.png'))], [-1, 2, true], '没做成：用回改之前那张，不整张重画')
  answer = good
  boxes = [[300, 420, 360, 520], [600, 420, 660, 520]]
  const { shrinkInPlace, sourceRadius, shrinkScale } = await import('../src/main/modules/viral-shoot/shrinkInPlace')
  assert.equal(shrinkScale(40, 18, 1.1), undefined, '差太多收不了')
  for (let r = 0.01, last = 0; r < 3; r += 0.01) {
    const at = sourceRadius(r, 0.65, 1.4 / 0.65)
    assert.ok(at > last, '一直往外走，不会有重影')
    last = at
  }
  const before = join(root, 'big.png')
  await sharp({ create: { width: 1000, height: 1000, channels: 3, background: plain } }).composite([{ input: { create: { width: 60, height: 200, channels: 3, background: '#222233' } }, left: 470, top: 400 }]).png().toFile(before)
  const after = join(root, 'small.png')
  assert.equal(await shrinkInPlace(before, [[470, 400, 530, 600]], 0.7, after), true)
  const { data, info } = await sharp(after).raw().toBuffer({ resolveWithObject: true })
  const dark: number[] = []
  for (let y = 0; y < 1000; y += 1) if (data[(y * 1000 + 500) * info.channels]! < 100) dark.push(y)
  assert.ok(Math.abs(dark.length - 140) <= 3 && dark.at(-1)! - dark[0]! === dark.length - 1, `正好缩到七成、只有一只：${dark.length}`)
  // 旁边有明显的边（手指、卡片）：不收，原图不动
  const edge = join(root, 'edge.png')
  await sharp(before).composite([{ input: { create: { width: 1000, height: 420, channels: 3, background: '#101010' } }, left: 0, top: 580 }]).png().toFile(edge)
  assert.equal(await shrinkInPlace(edge, [[470, 400, 530, 600]], 0.7, join(root, 'no.png')), false)
  assert.equal(existsSync(join(root, 'no.png')), false)
  // ---- 几条任务一起排队：各记各的账
  const { withSpendOwner } = await import('../src/main/modules/clone/spendLog')
  const { AsyncLocalStorage } = await import('node:async_hooks')
  const { default: PQueue } = await import('p-queue')
  const { addTo } = await import('../src/main/modules/viral-shoot/ownQueue')
  const who = new AsyncLocalStorage<string>()
  const line = new PQueue({ concurrency: 1 })
  const billed: string[] = []
  await Promise.all(['A', 'B'].map((name) => who.run(name, () => Promise.all([1, 2, 3].map(() => addTo(line, async () => { await new Promise((resolve) => setTimeout(resolve, 2)); billed.push(`${name}${who.getStore()}`) }))))))
  assert.deepEqual(billed, ['AA', 'AA', 'AA', 'BB', 'BB', 'BB'])
  assert.equal(withSpendOwner({ job: 'x' }, () => 1), 1)
  server.close()

  // ---- 流程：太大的最多画 2 张就停；平台没回答不重画；上次毛病带给下一张、下一条
  const { viralShootService, setViralShootTestDependencies } = await import('../src/main/modules/viral-shoot/service')
  const file = join(root, 'flow.mp4')
  writeFileSync(file, 'v')
  let big = true
  let quiet = 0
  const reasons: unknown[] = []
  const fresh: unknown[] = []
  const lessons: unknown[] = []
  let takes = 0
  const flowKit = { images: ['a', 'b'], design: 'd' }
  const flowDeps = {
      readyProduct: async (item: any) => ({ product: item, photoSmall: false }), productFiles: async () => [], checkCaptions: async (input: any) => ({ ok: true, captions: input.captions, reason: '' }),
      readCard: async (input: any) => (fresh.push(['card', input.fresh]), { suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [pair] }),
      productKit: async (_p: unknown, _d: unknown, _k: unknown, again?: boolean) => (fresh.push(['kit', again]), { ...flowKit }),
      makeImage: async (input: any) => (reasons.push(input.retryReason), writeFileSync(input.outPath, 'i'), { tooBig: big, images: 1, drawnMm: 30, targetMm: 18 }),
      checkImage: async () => (quiet > 0 ? (quiet -= 1, { ok: false, reason: 'the check gave no answer', noAnswer: true }) : { ok: true, reason: '', bottom: 0.5 }),
      videoModels: async () => ['m1'], submitVideo: async (input: any) => (lessons.push(input.lessons), `t${(takes += 1)}`),
      queryVideo: async () => ({ status: 'succeeded', url: 'u' }), download: async (_url: string, path: string) => writeFileSync(path, 'v'),
      checkVideo: async () => (takes === 1 ? { same: false, confidence: 0.9, reason: '蝴蝶变成了花' } : { same: true, confidence: 0.9, reason: '' }),
      compose: async (input: any) => writeFileSync(input.outPath, 'f'), checkFinal: async () => [], clipSeconds: async () => 5,
  }
  setViralShootTestDependencies({ listProducts: async () => [{ id: 'e', name: 'A-1', type: 'earring' }] as never, engine: flowDeps as never })
  const ended = async (id: string, statuses = ['done', 'failed', 'review']) => {
    for (let i = 0; i < 600; i += 1) {
      const job = (await viralShootService.list()).find((item) => item.id === id)
      if (job && statuses.includes(job.status)) return job
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    throw new Error('等太久')
  }
  const job = await viralShootService.create({ referencePath: file, productId: 'e', autoStart: true })
  const failed = await ended(job.id)
  assert.equal(failed.usage.images, 2, '改小过还是太大，画两张就停')
  assert.ok(shared.isFirstImageFailure(failed.error), failed.error)
  assert.match(String(reasons[1]), /about 30 mm[\s\S]*must be 18 mm/)
  big = false
  quiet = 2
  await viralShootService.retry(job.id)
  const redone = await ended(job.id)
  assert.equal(redone.status, 'done', redone.error)
  assert.equal(redone.usage.images, 3, '看图平台没回答：再问同一张，不重画')
  assert.deepEqual(fresh, [['card', undefined], ['kit', undefined], ['kit', true]], '再做一次重新看商品')
  assert.deepEqual(lessons, [undefined, ['蝴蝶变成了花']])
  // ---- 画好了、检查到一半：停下、重启、看图平台没回答，下次都只检查，不重画
  const { resetViralShootForTest } = await import('../src/main/modules/viral-shoot/service')
  for (const how of ['重启', '停下', '没回答'] as const) {
    reasons.length = 0
    quiet = 1e6
    const half = await viralShootService.create({ referencePath: file, productId: 'e', autoStart: true })
    while (!reasons.length || quiet === 1e6) await new Promise((resolve) => setTimeout(resolve, 2))
    if (how === '重启') resetViralShootForTest()
    if (how === '停下') await viralShootService.stop(half.id)
    if (how === '没回答') assert.match((await ended(half.id)).error!, /看图平台一直没回答/)
    await new Promise((resolve) => setTimeout(resolve, 50))
    quiet = 0
    if (how !== '重启') await viralShootService.retry(half.id)
    const whole = await ended(half.id)
    assert.deepEqual([whole.status, reasons.length, whole.usage.images], ['done', 1, 1], how)
  }
  // ---- 商品图看不清：谁开的都在出图前停下
  Object.assign(flowKit, { unclear: true, tooSmall: true })
  reasons.length = 0
  const blurry = await viralShootService.create({ referencePath: file, productId: 'e', autoStart: true })
  const halted = await ended(blurry.id)
  assert.deepEqual([halted.status, halted.usage.images, reasons.length, halted.photoSmall], ['failed', 0, 0, true])
  assert.match(halted.error!, /^商品图看不清.*换一张清楚的/)
  assert.ok(shared.isFirstImageFailure(halted.error), '今天不再选这款')
  const byHand = await viralShootService.create({ referencePath: file, productId: 'e' })
  await ended(byHand.id, ['ready'])
  await viralShootService.start(byHand.id)
  const handDone = await ended(byHand.id)
  assert.deepEqual([handDone.status, handDone.usage, handDone.photoSmall], ['failed', { images: 0, videos: 0 }, true])
  Object.assign(flowKit, { unclear: undefined, tooSmall: undefined })

  // ---- 维护时换过模型，画出来不合格：重画从便宜的重新来
  const rounds: number[] = []
  let checks = 0
  setViralShootTestDependencies({ listProducts: async () => [{ id: 'e', name: 'A-1', type: 'earring' }] as never, engine: { ...flowDeps,
    makeImage: async (input: any) => {
      rounds.push(input.platformRetry)
      if (rounds.length < 3) throw new Error('出图失败：模型维护中')
      writeFileSync(input.outPath, 'i')
      await new Promise((resolve) => setTimeout(resolve, 2))
      return { tooBig: false, images: 1 }
    },
    checkImage: async () => ((checks += 1) === 1 ? { ok: false, reason: 'wrong stones' } : { ok: true, reason: '', bottom: 0.5 }),
  } as never })
  await ended((await viralShootService.create({ referencePath: file, productId: 'e', autoStart: true })).id)
  // 不合格后可能两张一起画，都要从便宜的开始
  assert.deepEqual([rounds.slice(0, 4), rounds.slice(4).every((round) => round === 0)], [[0, 1, 2, 0], true])

  // ---- 首帧图款式就错：两条视频都从第一帧起不对 → 作废重画，不再拿错图反复出视频
  let wrongTakes = 0
  let shotFrom: string[] = []
  const masters: unknown[] = []
  const flowEngine = (wrong: (imagePath: string) => boolean, at = 0) => setViralShootTestDependencies({ listProducts: async () => [{ id: 'e', name: 'A-1', type: 'earring' }] as never, engine: {
    readyProduct: async (item: any) => ({ product: item, photoSmall: false }), productFiles: async () => [], checkCaptions: async (input: any) => ({ ok: true, captions: input.captions, reason: '' }),
    readCard: async () => ({ suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [pair] }), productKit: async () => ({ ...flowKit }),
    makeImage: async (input: any) => (reasons.push(input.retryReason), masters.push(input.masterPath), writeFileSync(input.outPath, 'i'), await new Promise((resolve) => setTimeout(resolve, 2)), { tooBig: false, images: 1 }),
    checkImage: async () => ({ ok: true, reason: '', bottom: 0.5 }), videoModels: async () => ['m1'], submitVideo: async (input: any) => (shotFrom.push(input.imagePath), `w${(wrongTakes += 1)}`),
    queryVideo: async () => ({ status: 'succeeded', url: 'u' }), download: async (_url: string, path: string) => writeFileSync(path, 'v'),
    checkVideo: async (input: any) => (wrong(input.imagePath) ? { same: false, confidence: 0.9, reason: '外框没有镶钻', goodUntilSec: at, ...(at ? {} : { wrongDesign: true }) } : { same: true, confidence: 0.9, reason: '' }),
    compose: async (input: any) => writeFileSync(input.outPath, 'f'), checkFinal: async () => [], clipSeconds: async () => 5,
  } as never })
  for (const [name, how, at, want] of [
    ['重画一次就好', 'first', 0, ['done', 3, 3]], ['一直错：到视频上限为止', 'all', 0, ['failed', 3, 4]], ['后来才变款的不怪图', 'all', 1, ['failed', 1, 4]],
  ] as const) {
    shotFrom = []
    reasons.length = masters.length = 0
    flowEngine((path) => how === 'all' || path === shotFrom[0], at)
    const one = await viralShootService.create({ referencePath: file, productId: 'e', autoStart: true })
    const over = await ended(one.id)
    assert.deepEqual([over.status, over.usage.images, over.usage.videos], want, name + ' ' + over.error)
    if (!at) assert.deepEqual([reasons[1], masters[1], shotFrom[2] !== shotFrom[1]], ['外框没有镶钻', shotFrom[0], true], '告诉它错在哪，人照旧图')
  }

  setViralShootTestDependencies({ listProducts: async () => [{ id: 'e', name: 'A-1', type: 'earring' }] as never, engine: flowDeps as never })
  fresh.length = 0
  const manual = await viralShootService.create({ referencePath: file, productId: 'e' })
  await ended(manual.id, ['ready'])
  await viralShootService.reanalyze(manual.id)
  await ended(manual.id, ['ready'])
  assert.deepEqual(fresh.slice(-2), [['card', undefined], ['card', true]])
  await assert.rejects(viralShootService.reanalyze(job.id), /已经开始拍了/)
  console.log('viral-shoot-cost smoke OK')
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
