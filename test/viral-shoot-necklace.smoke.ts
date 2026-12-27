/**
 * 项链四件事：手不碰吊坠、小件逐件核对（在不在、颜色）、戴着的画大了先在原图收小、宝石化掉一下查得出。
 * 例子都是 2026-12-23 真出过的（D-12、D-15、D-21）。看图、出图都是本机假的，不联网、不花钱。
 * 运行：npx tsx test/viral-shoot-necklace.smoke.ts
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const root = mkdtempSync(join(tmpdir(), 'viral-necklace-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

/** 胸口一条链子加一颗蓝钻；melted 切面没了，covered 手指挡住，chain 连链子一起虚 */
const picture = (o: { melted?: boolean; covered?: boolean; blurred?: boolean } = {}) => {
  const links = Array.from({ length: 40 }, (_, i) => [0, 1].map((side) => `<ellipse cx="${360 + (side ? 1 : -1) * (30 + i * 8)}" cy="${600 - i * 12}" rx="7" ry="4" fill="none" stroke="#5a5452" stroke-width="3"/>`).join('')).join('')
  const facets = o.melted ? '' : Array.from({ length: 12 }, (_, i) => `<path d="M360 640L${360 + 34 * Math.cos((i * Math.PI) / 6)} ${640 + 34 * Math.sin((i * Math.PI) / 6)}" stroke="${i % 2 ? '#0c3550' : '#d8f4ff'}" stroke-width="4"/>`).join('')
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280"><defs><filter id="b"><feGaussianBlur stdDeviation="${o.blurred ? 5 : 0.01}"/></filter></defs><g filter="url(#b)"><rect width="720" height="1280" fill="#dfb3a4"/>${links}<circle cx="360" cy="640" r="36" fill="#3aa0d0"/>${facets}</g>${o.covered ? '<rect x="300" y="590" width="420" height="110" rx="55" fill="#d29a8b"/>' : ''}</svg>`)
}

async function main() {
  /** 六项都答；没提到的算一样 */
  const builds = (...over: any[]) => ['connection', 'place', 'thickness', 'outline', 'added', 'proportion'].map((what) => over.find((item) => item.what === what) ?? { what, shape: 'same' })
  const shared = await import('../src/shared/viralShoot')
  const facts = await import('../src/shared/viralFacts')
  const { runFfmpeg } = await import('../src/main/modules/ffmpeg/runner')
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const { findMelts, meltArea, meltRows, meltFrames } = await import('../src/main/modules/viral-shoot/meltFrames')
  const { viralEngine: engine, setViralDrawForTest } = await import('../src/main/modules/viral-shoot/engine')
  const shot = (action: string, motion = '') => ({ id: 's1', startSec: 0, endSec: 3, frameSec: 1, action, setup: 1, framing: '', motion, faceVisible: false }) as never
  const card = { suitable: true, reason: '', summary: '', person: 'p', room: 'r', shots: [], captions: [] }

  // ---- A 手不碰吊坠，只有一次手上动作；原片里碰吊坠的句子不进拍法卡
  const film = (action: string, kind: 'necklace' | 'bracelet' = 'necklace', parts = 3) => shared.viralVideoPrompt({ shot: shot(action, 'The nail slides to the pendant and pushes it, then the hand swings left and right again and again. ZIGZAG.'), design: 'clear stone', kind, parts })
  for (const action of ['touch', 'hold', 'rest']) {
    assert.match(film(action), /exactly one hand gesture: /, action)
    assert.match(film(action), /[Nn]o finger[^.]*(touch|covers)[^.]*pendant/, action)
    assert.doesNotMatch(film(action), /ZIGZAG|taps|two or three times/, action)
  }
  assert.match(film('touch'), /brushes the hair back/)
  const picturePrompt = (action: string, parts = 3) => shared.viralImagePrompt({ shot: shot(action), card, design: 'd', mm: 16, hasPose: true, hasMaster: false, productImages: 1, kind: 'necklace', parts })
  assert.match(picturePrompt('touch'), /No finger touches, covers or points at the pendant/)
  assert.doesNotMatch(picturePrompt('touch'), /about to touch it/)
  const motionOf = (motion: string, kind: 'necklace' | 'earring' = 'necklace') => shared.normalizeViralCard({ shots: [{ startSec: 0, endSec: 3, action: 'touch', setup: 1, motion }] }, 3, kind)!.shots[0]!.motion
  const keep = 'She turns her shoulders to the left and back.'
  for (const bad of ['The index fingertip taps the pendant twice.', 'At 1.9s the nail reaches the bail.', 'The hand sweeps right, with the middle finger covering the stone.', 'The thumb rolls the charm.']) {
    assert.equal(motionOf(`${bad} ${keep}`), keep, bad)
    assert.equal(motionOf(`${bad} ${keep}`, 'earring'), `${bad} ${keep}`, '耳环照旧')
  }
  assert.equal(motionOf('The hand tucks her hair behind the shoulder.'), 'The hand tucks her hair behind the shoulder.')

  // ---- C 颜色：左上小白钻画成蓝的要拦；挨着的颜色、看不出的不拦；两次说法一样才留
  const moon = [{ part: 'round accent at the upper left join', count: 1, made: 'stone' as const, colour: 'clear' as const }, { part: 'pointed star on the left rim', count: 1, made: 'metal' as const }]
  const seen = (colour: string, star = 1) => ({ parts: [{ n: 1, clear: true, count: 1, made: 'stone', colour }, { n: 2, clear: true, count: star, made: 'metal', colour: 'blue' }], extra: [] })
  const diffs = (raw: unknown) => facts.viralLookDiffs(facts.parseViralLook(raw, moon)!, moon, undefined, 'necklace')
  assert.deepEqual(diffs(seen('blue')).map((diff) => diff.key), ['colour0'])
  assert.match(diffs(seen('blue'))[0]!.text, /本来是透明的，变成了蓝色/)
  assert.match(diffs(seen('blue'))[0]!.fix, /exactly 1, stone, clear and colourless; the picture shows a blue one/)
  for (const fine of ['clear', 'yellow', '', 'grey']) assert.deepEqual(diffs(seen(fine)), [], fine)
  assert.deepEqual(diffs(seen('clear', 0)).map((diff) => diff.key), ['count1'], '小四角星没了')
  const listed = facts.parseViralFacts({ facts: moon }, 'necklace')
  assert.deepEqual(facts.settleViralFacts(listed, [facts.parseViralLook(seen('clear'), moon)]), moon)
  assert.equal(facts.settleViralFacts(listed, [facts.parseViralLook(seen('blue'), moon)])[0]!.colour, undefined, '说法不一就不拿颜色去卡')
  assert.match(facts.viralFactsPrompt('necklace') + facts.viralLookPrompt(moon, 'necklace'), /"colour"/)
  // 12-27 D-22：中间那颗浅柠檬黄记成 green，图、视频全照着画成翠绿，画对的反而被退。分深浅：浅黄叫成浅绿不算错，变成浓的才算
  const lemon = facts.parseViralFacts({ facts: [{ part: 'marquise in the middle', count: 1, made: 'stone', colour: 'yellow', pale: true }] }, 'necklace')
  assert.equal(lemon[0]!.pale, true)
  assert.match(facts.viralDesignFromFacts('A chain.', lemon), /exactly one, stone, very pale yellow, almost clear/)
  const tinted = (colour: string, pale?: boolean) => facts.viralLookDiffs(facts.parseViralLook({ parts: [{ n: 1, clear: true, count: 1, made: 'stone', colour, pale }], extra: [] }, lemon)!, lemon, undefined, 'necklace')
  for (const [colour, pale] of [['yellow', true], ['green', true], ['clear', undefined], ['yellow', undefined]] as const) assert.deepEqual(tinted(colour, pale), [], `${colour} ${pale}`)
  assert.match(tinted('green', false)[0]!.text, /本来是浅黄色，变成了深绿色/)
  assert.match(tinted('yellow', false)[0]!.fix, /very pale yellow[\s\S]*the picture shows a deep yellow one/)
  assert.equal(tinted('blue', true).length, 1, '浅的也要是同一种颜色')
  // 本来透明的，浅蓝也照旧拦（D-21）；没说深浅的照旧
  assert.deepEqual(facts.viralLookDiffs(facts.parseViralLook({ parts: [{ n: 1, clear: true, count: 1, made: 'stone', colour: 'blue', pale: true }, { n: 2, clear: true, count: 1, made: 'metal' }], extra: [] }, moon)!, moon, undefined, 'necklace').map((diff) => diff.key), ['colour0'])
  const tint = (colour: string, pale: boolean) => facts.parseViralInventory({ facts: [{ part: 'marquise in the middle', count: 1, made: 'stone', colour, pale }] }, 'necklace')
  assert.deepEqual(facts.matchInventories(tint('pink', true), tint('pink', false), 'necklace').disputes.length, 0, '只有一家说浅：不拿深浅去卡')
  assert.equal(facts.matchInventories(tint('pink', true), tint('pink', false), 'necklace').sure[0]!.pale, undefined)
  assert.equal(facts.matchInventories(tint('pink', true), tint('pink', true), 'necklace').sure[0]!.pale, true)
  assert.equal(facts.matchInventories(tint('green', true), tint('blue', true), 'necklace').disputes.length, 1)
  for (const kind of ['earring', 'ring', 'bracelet', 'anklet'] as const) assert.doesNotMatch(facts.viralFactsPrompt(kind) + facts.viralLookPrompt(moon, kind), /colour/, kind)
  assert.match(facts.viralLookPrompt(moon, 'necklace', 1, true), /Image 2 is the same picture, enlarged/)

  // ---- 小件多的项链戴着时拍近一点，靠镜头近，不是画大；别的照旧
  assert.match(picturePrompt('touch', 5), /neck fills nearly the whole width[\s\S]*pendant keeps its real size on her/)
  assert.doesNotMatch(picturePrompt('touch', 5), /SAME SIZE in the picture/, '不能又要照原片远近、又要更近')
  assert.doesNotMatch(picturePrompt('touch', 4) + picturePrompt('hold', 6), /neck fills nearly/)
  assert.match(film('touch', 'necklace', 5), /also the smallest star or stone, stays there/)
  assert.doesNotMatch(film('touch', 'bracelet', 7) + film('hold', 'necklace', 7), /also the smallest star/)

  // ---- D 吊坠贴着皮肤，不落在衣服上
  assert.match(picturePrompt('touch'), /never on the cloth/)
  // 和别的一起问，明明贴着皮肤也说搭在衣服上：放大了单独问，两次都说布料才算
  assert.doesNotMatch(shared.viralImageCheckPrompt({ shot: shot('touch'), hasMaster: false, kind: 'necklace' }), /lies on the clothes/)
  assert.deepEqual([shared.parsePendantOn({ behind: 'skin' }), shared.parsePendantOn({ behind: 'unclear' }), shared.parsePendantOn({}), shared.parsePendantOn({ behind: 'cloth' })?.length], [[], [], null, 1])
  assert.doesNotMatch(shared.viralImageCheckPrompt({ shot: shot('tray'), hasMaster: false, kind: 'necklace' }), /lies on the clothes/)

  // ---- 假看图平台
  const asked: Array<{ prompt: string; images: Buffer[] }> = []
  let answer: (prompt: string, model: string) => unknown = () => ({})
  let around: unknown = {}
  let shapes: unknown = { tiles: [{ n: 1, shape: 'same' }], standouts: [], build: builds() }
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(chunk)).on('end', async () => {
      const parts: any[] = JSON.parse(Buffer.concat(chunks).toString('utf8')).messages.at(-1).content
      const prompt = parts.flatMap((part) => (part.text ? [part.text] : [])).join('\n')
      if (/"banned"|STANDOUTS: on the real picture/.test(prompt)) return void res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(/"banned"/.test(prompt) ? { place: true, light: true, clutter: true, copy: false, same: [], banned: [], ...(around as object) } : { ...(shapes as any), tiles: Array.from({ length: 12 }, (_, i) => (shapes as any).tiles.find((tile: any) => tile.n === i + 1) ?? { n: i + 1, shape: 'same' }) }) } }] }))
      asked.push({ prompt, images: parts.filter((part) => part.image_url).map((part) => Buffer.from(part.image_url.url.split(',')[1], 'base64')) })
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(await answer(prompt, JSON.parse(Buffer.concat(chunks).toString('utf8')).model)) } }] }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cloneRepo.getCredentials = async () => ({ grsaiApiKey: 'test', grsaiHost: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }) as never

  // ---- D 戴着的画大了：先在原图收小，不请 AI；收不了才请；还大就照样算太大
  const product = join(root, 'product.png')
  await sharp({ create: { width: 800, height: 800, channels: 3, background: '#cccccc' } }).png().toFile(product)
  const kit = { images: [product, product], design: 'd', mm: 16, facts: moon }
  const pendant = async (path: string) => {
    const { data, info } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let [top, bottom] = [info.height, 0]
    for (let y = 0; y < info.height; y += 1) if (data[(y * info.width + 540) * 3 + 2]! > 150 && data[(y * info.width + 540) * 3]! < 90) [top, bottom] = [Math.min(top, y), Math.max(bottom, y)]
    return { top, size: bottom - top }
  }
  let edits = 0
  let shrinks = true
  setViralDrawForTest(async ({ outputPath, credentials }: any) => {
    edits += 1
    assert.equal(credentials.livePhotoReplaceImageModel, 'gpt-image-2.6', '改小跟出图用同一个模型')
    const size = 160
    await sharp({ create: { width: 1080, height: 1920, channels: 3, background: '#dfb3a4' } }).composite([{ input: { create: { width: size, height: size, channels: 3, background: '#2060d0' } }, left: 540 - size / 2, top: 1000 }]).png().toFile(outputPath)
    return { model: 'fake' }
  })
  const draw = async (name: string) => {
    const out = join(root, `${name}.png`)
    asked.length = 0
    edits = 0
    answer = async (prompt) => {
      if (/around the whole pendant/.test(prompt)) return shrinks ? { box: [426, 521, 574, 604] } : {}
      if (/^Measure this photo/.test(prompt)) {
        // 真去量刚收好的那张；脖子 600 像素宽
        const at = existsSync(`${out}.size.png`) ? `${out}.size.png` : out
        const { top, size } = await pendant(at)
        return { piece: [[(top / 1920) * 1000, 500], [((top + size) / 1920) * 1000, 500]], body: [[300, 222.2], [300, 777.8]], fingers: [] }
      }
      return {}
    }
    const made = await engine.makeImage({ shot: { ...(shot('worn') as object), faceVisible: true } as never, card: card as never, kit: kit as never, referencePath: '', outPath: out, kind: 'necklace' })
    return { ...made, edits, size: (await pendant(out)).size }
  }
  const shrunk = await draw('shrunk')
  // 160/600×110×0.9 = 26 毫米 → 收到 20.8
  assert.deepEqual([shrunk.tooBig, shrunk.edits, shrunk.images], [false, 1, 1], JSON.stringify(shrunk))
  assert.ok(Math.abs(shrunk.size - 126) < 5, String(shrunk.size))
  shrinks = false
  const stuck = await draw('stuck')
  assert.deepEqual([stuck.tooBig, stuck.edits], [true, 2], 'AI 改了也没变小：照样算太大')

  // ---- B 宝石化掉一下
  const clip = async (name: string, frame: (i: number) => Parameters<typeof picture>[0]) => {
    const kinds = new Map<string, Promise<Buffer>>()
    await Promise.all(Array.from({ length: 72 }, async (_, i) => {
      const key = JSON.stringify(frame(i))
      if (!kinds.has(key)) kinds.set(key, sharp(picture(frame(i))).png({ compressionLevel: 1 }).toBuffer())
      await sharp(await kinds.get(key)!).toFile(join(root, `${name}_${String(i).padStart(3, '0')}.png`))
    }))
    const out = join(root, `${name}.mp4`)
    await runFfmpeg({ args: ['-y', '-loglevel', 'error', '-framerate', '24', '-i', join(root, `${name}_%03d.png`), '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', out] })
    return out
  }
  const at = (i: number) => i >= 30 && i < 38
  const [melt, cover, blur] = await Promise.all([clip('melt', (i) => ({ melted: at(i) })), clip('cover', (i) => ({ covered: at(i) })), clip('blur', (i) => ({ blurred: at(i) }))])
  const box: [number, number, number, number] = [447, 470, 553, 530]
  const spots = await findMelts(melt, meltArea(box))
  assert.equal(spots.length, 1, JSON.stringify(spots))
  assert.ok(spots[0]!.start <= 30 && spots[0]!.end >= 38 && spots[0]!.end - spots[0]!.start <= 16, JSON.stringify(spots))
  assert.equal(new Set(meltFrames(spots[0]!)).size, 7)
  assert.equal((await findMelts(cover, meltArea(box))).length, 1, '手指挡住分不出，交给看图的')
  assert.deepEqual(await findMelts(blur, meltArea(box)), [], '整块一起虚焦，不问')
  assert.equal(existsSync(`${melt}.melt.raw`), false)
  assert.deepEqual([meltRows({ rows: [{ row: 1, broken: true }, { row: 2, broken: false }] }, 2), meltRows({ rows: [{ row: 1, broken: true }] }, 2), meltRows(null, 1)], [[0], null, null])

  let melted: unknown = { rows: [{ row: 1, broken: true, pictures: [3, 4] }] }
  // 哪几格不是同一件；没列到的都一样
  let swapped: number[] = []
  let turnTiles = 12
  let swapPlain = 8
  const judge = async (videoPath: string, use: object = kit) => {
    asked.length = 0
    answer = (prompt) => {
      if (/^Enlarged frames of one necklace/.test(prompt)) return melted
      if (/^Close-up of/.test(prompt)) return seen('clear')
      if (/^Count the/.test(prompt)) return { where: [], count: 1 }
      if (/show twelve moments/.test(prompt)) return { real: '', tiles: Array.from({ length: turnTiles }, (_, i) => ({ n: i + 1, seen: '', piece: swapped.includes(i + 1) ? 'other' : 'same' })) }
      if (/no longer the object of image 2/.test(prompt)) return { seen: '', other: true, plain: swapPlain, reason: '颈部拉长' }
      return { same: true, broken: false, first_bad_frame: 0, confidence: 0.95, reason: '一致' }
    }
    const verdict = await engine.checkVideo({ jobId: 'j', productId: 'p', videoPath, imagePath: product, kit: use as never, action: 'worn', kind: 'necklace', needSec: 2.5, box })
    return { verdict, melts: asked.filter((item) => /^Enlarged frames/.test(item.prompt)), looks: asked.filter((item) => /^Close-up of/.test(item.prompt)) }
  }
  const caught = await judge(melt)
  assert.equal(caught.verdict!.same, true)
  assert.equal(caught.melts.length, 2, '说坏了要再问一家')
  assert.equal((await sharp(caught.melts[0]!.images[0]!).metadata()).width, 1890)
  assert.ok(caught.verdict!.cuts!.some(({ from, to }) => from < 30 / 24 && to > 37 / 24), JSON.stringify(caught.verdict))
  assert.ok(caught.looks.every((item) => item.images.length === 2), '数小件带一张吊坠放大图，一次问完')
  assert.equal(caught.looks.length, 6, '隔半秒一张')
  melted = { rows: [{ row: 1, broken: false, pictures: [] }] }
  const fine = await judge(cover)
  assert.deepEqual([fine.verdict!.same, fine.melts.length, fine.verdict!.cuts?.length ?? 0], [true, 1, 0], '只是手指挡住：问一次就放行')
  assert.equal((await judge(blur)).melts.length, 0)
  // 12-27 D-22：视频一开头就换了一只天鹅，整张画面里太小，比款式照样说一致。放大逐格比，两格以上、复核也说换了才拦
  swapped = Array.from({ length: 12 }, (_, i) => i + 1)
  const swan = await judge(blur)
  assert.deepEqual([swan.verdict!.same, swan.verdict!.goodUntilSec], [false, 0])
  assert.match(swan.verdict!.reason, /项链和首帧图不是同一件：颈部拉长/)
  const turn = asked.find((item) => /show twelve moments/.test(item.prompt))!
  assert.deepEqual([turn.images.length, (await sharp(turn.images[2]!).metadata()).width], [4, 1680], '真商品、首帧图放大、两张各六格')
  swapped = [9, 10, 11, 12]
  assert.ok((await judge(blur)).verdict!.goodUntilSec! > 1, '后半截才换的，前面还能用')
  swapPlain = 3
  assert.equal((await judge(blur)).verdict!.same, true, '复核说看不大出来：放行')
  swapPlain = 8
  swapped = [5]
  assert.equal((await judge(blur)).verdict!.same, true, '只有一格不算')
  swapped = []
  turnTiles = 7
  assert.equal((await judge(blur)).verdict, null, '没答全不能当合格')
  turnTiles = 12
  assert.match(facts.pieceTurnPrompt('bracelet'), /REAL bracelet/)
  const enamel = [{ part: 'butterfly', count: 1, made: 'other' }]
  assert.equal((await judge(melt, { ...kit, facts: enamel })).melts.length, 1, '珐琅不量切面，但花纹突然没了照样问一次')
  melted = {}
  assert.equal((await judge(melt)).verdict, null, '没人答：不当合格')

  // ---- 认商品（D-21，回答照 12-23 真跑的抄）：两家各列各的，对不上的放大再看，定不下来的只提醒
  const place4 = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })
  const entry = (part: string, made: string, colour: string, box: object | null, count = 1) => ({ part, count, made, colour, box })
  const one = [
    entry('round accent at the upper left join', 'stone', 'clear', place4(329, 182, 423, 268)), entry('four-point star on the left rim', 'metal', '', place4(275, 225, 386, 357)),
    entry('round hoop behind the crescent', 'metal', '', place4(300, 165, 695, 553)), entry('round accent at the upper right tip', 'stone', 'clear', place4(600, 202, 706, 301), 3),
    entry('marquise on the lower left rim', 'stone', 'clear', place4(282, 343, 419, 519)), entry('crescent along the lower right rim', 'stone', 'teal', place4(396, 244, 686, 546)),
    entry('four-point star at the bottom of the drop', 'stone', 'clear', place4(453, 643, 621, 808)),
  ]
  const two = [
    entry('circular ring hoop', 'metal', '', place4(315, 161, 659, 481)), entry('clear round stone near upper left join', 'stone', 'clear', place4(319, 169, 418, 269)),
    entry('marquise stone on left rim', 'stone', 'clear', place4(290, 353, 414, 512)), entry('round stone near upper right join', 'stone', 'clear', place4(597, 196, 703, 305)),
    entry('crescent moon along lower right inner rim', 'stone', 'teal', place4(320, 234, 692, 544)), entry('small round stone at bottom join', 'stone', 'clear', place4(477, 541, 546, 609)),
    entry('star motif hanging at bottom', 'stone', 'clear', place4(451, 643, 619, 810)),
  ]
  const match = facts.matchInventories(facts.parseViralInventory({ facts: one }, 'necklace'), facts.parseViralInventory({ facts: two }, 'necklace'), 'necklace')
  assert.equal(match.sure.length, 5)
  assert.deepEqual(match.disputes.map(({ part, votes }) => [part, votes.length]), [['round accent at the upper right tip', 2], ['four-point star on the left rim', 1], ['small round accent at bottom join', 1]])
  assert.equal(facts.parseViralInventory({ facts: two }, 'necklace')[1]!.part, 'round accent near upper left join', '名字不带材质颜色')
  const wing = (finish: string) => facts.parseViralInventory({ facts: [{ ...entry('butterfly', 'other', '', null), finish }] }, 'necklace')
  assert.deepEqual(facts.matchInventories(wing('blue enamel'), wing('teal enamel'), 'necklace').sure, [{ part: 'butterfly', count: 1, made: 'other', finish: 'blue enamel' }], '珐琅说得清就不算拿不准')

  const photo = join(root, 'd21.png')
  await sharp({ create: { width: 800, height: 800, channels: 3, background: '#ffffff' } }).composite([{ input: { create: { width: 100, height: 130, channels: 3, background: '#3aa0d0' } }, left: 350, top: 420 }]).png().toFile(photo)
  asked.length = 0
  let lists = 0
  let locates = 0
  const cluster = 'A fine single-strand oval-link chain meets an open circular centerpiece with a crescent along its lower edge, tiny clear stones cluster at the upper right.'
  // 两家同时问，谁先到不一定：按模型给，别按先后
  answer = (prompt, model) => {
    if (/that a shopper can count/.test(prompt)) return (lists += 1), { facts: /^gpt/.test(model) ? one : two, overall: cluster }
    if (/numbered tiles/.test(prompt)) return { tiles: [{ n: 1, there: true, sure: true, count: 1, made: 'stone', colour: 'clear' }, { n: 2, there: true, sure: true, count: 1, made: 'metal', colour: '' }, { n: 3, there: false, sure: false, count: 0, made: 'other', colour: '' }] }
    if (/tight box around the pendant/.test(prompt)) return (locates += 1), { box: place4(444, 526, 550, 688) }
    return {}
  }
  const d21 = { id: 'd21', name: 'D-21', type: 'necklace', realSizeMm: 16, coverImagePath: photo, images: [], productAnalysis: {} } as never
  const known = await engine.productKit(d21, join(root, 'd21'), 'necklace')
  assert.deepEqual([lists, locates, asked.length], [2, 1, 4], '找位置 1 次、列清单 2 次、放大再看 1 次')
  assert.deepEqual(known.facts!.map(({ part, count, made }) => [part, count, made]), [
    ['round hoop behind the crescent', 1, 'metal'], ['round accent at the upper left join', 1, 'stone'], ['round accent at the upper right tip', 1, 'stone'], ['four-point star on the left rim', 1, 'metal'],
    ['crescent along the lower right rim', 1, 'stone'], ['marquise on the lower left rim', 1, 'stone'], ['four-point star at the bottom of the drop', 1, 'stone'],
  ])
  assert.deepEqual([known.unsure, known.unclear, known.rev], [['small round accent at bottom join'], true, 6])
  assert.match(known.design, /upper right tip: exactly one, stone, clear and colourless; four-point star on the left rim: exactly one, bare polished metal without any stone/)
  assert.doesNotMatch(known.design, /cluster|tiny|small round accent|Nothing else/, '清单一颗，描述不许写一簇；拿不准的不写')
  assert.match(facts.viralDesignFromFacts('A chain.', known.facts!), /Complete list[\s\S]*Nothing else sits on it/)
  assert.equal(shared.hasStones(facts.viralDesignFromFacts('A chain.', [{ part: 'star', count: 1, made: 'metal' }])), false, '全光面的不许长出钻')
  await engine.productKit(d21, join(root, 'd21b'), 'necklace')
  assert.equal(asked.length, 4, '同款第二次不再花钱')
  // 逐件答在、不在、变样
  const answers = (state: string) => facts.viralLookDiffs(facts.parseViralLook({ parts: known.facts!.map((fact, i) => ({ n: i + 1, clear: true, ...fact, ...(i === 3 ? { state } : { state: 'there' }) })), extra: [] }, known.facts!)!, known.facts!, undefined, 'necklace').map((diff) => diff.key)
  assert.deepEqual([answers('there'), answers('missing'), answers('changed')], [[], ['count3'], ['shape3']])
  assert.match(facts.viralLookPrompt(known.facts!, 'necklace'), /"missing"[\s\S]*"changed"/)
  assert.doesNotMatch(facts.viralLookPrompt(known.facts!, 'earring'), /"missing"/)
  // 底图上小星小到看不清：两家都这么说就作废重画，只有一家说的放行
  const base = join(root, 'base.png')
  await sharp({ create: { width: 941, height: 1672, channels: 3, background: '#dfb3a4' } }).png().toFile(base)
  const judgeBase = async (dim: (nth: number) => boolean) => {
    let nth = 0
    answer = (prompt) => {
      if (/^Close-up of/.test(prompt)) { const blind = dim((nth += 1)); return { parts: known.facts!.map((fact, i) => ({ n: i + 1, state: 'there', ...fact, clear: !(blind && i === 3) })), extra: [] } }
      if (/enlarged cut-out/.test(prompt)) return { visible: true, same: true }
      if (/from one end to the other/.test(prompt)) return { seen: true, ok: true }
      return { pieces: 1, ok: true, reason: 'ok', box: [463, 453, 546, 525] }
    }
    return await engine.checkImage({ shot: shot('worn'), kit: known, imagePath: base, kind: 'necklace' })
  }
  assert.match((await judgeBase(() => true)).reason, /four-point star on the left rim[\s\S]*phone closer/)
  assert.equal((await judgeBase((nth) => nth === 1)).ok, true)
  assert.equal((await judgeBase(() => false)).ok, true)
  // 背景照抄原片、有酒：两家都这么说就重画；原片露脸的没有那一帧，只查酒
  writeFileSync(`${base}.raw.jpg`, readFileSync(base))
  around = { copy: true, same: ['dark wine bottle', 'blue card'] }
  const twin = await judgeBase(() => false)
  assert.equal(twin.ok, true, '逐件一样不算不合格')
  assert.match(twin.alike!, /dark wine bottle, blue card/)
  around = { clutter: false, off: 'empty glass table', banned: ['wine bottle'] }
  assert.match((await judgeBase(() => false)).reason, /^the background is no longer the kind of place[\s\S]*empty glass table[\s\S]*remove from the picture: wine bottle/)
  around = { banned: undefined }
  assert.equal((await judgeBase(() => false)).noAnswer, true, '没回答不能当合格')
  around = {}
  assert.match(shared.viralPlacePrompt(true), /Image 1 is a frame of a reference video[\s\S]*alcohol/)
  assert.doesNotMatch(shared.viralPlacePrompt(false), /reference video/)
  // D-16：链上的小雪花不在主花放大图里，单独放大给出图；画成圆钻要拦
  lists = 0
  const snow = { ...entry('small accent on the right chain', 'stone', 'clear', place4(560, 200, 640, 280)), view: 3, shape: 'snowflake with six pointed tips, not round' }
  answer = (prompt) => (/that a shopper can count/.test(prompt) ? { facts: [entry('star pendant', 'stone', 'clear', place4(250, 250, 750, 750)), snow], overall: 'A fine cable chain.' } : /tight box/.test(prompt) ? { box: place4(444, 526, 550, 688) } : {})
  const d16 = await engine.productKit({ ...(d21 as object), id: 'd16', name: 'D-16' } as never, join(root, 'd16'), 'necklace', true)
  assert.deepEqual([d16.shown, existsSync(d16.sides!), existsSync(d16.parts!)], [[0], true, true])
  assert.match(d16.design, /small accent on the right chain: exactly one, stone, clear and colourless \(outline: snowflake with six pointed tips, not round\)/)
  shapes = { standouts: [], build: builds(), tiles: [{ n: 1, shape: 'different', seen: 'round stone in four claws' }] }
  answer = (prompt) => (/^Close-up of/.test(prompt) ? { parts: d16.facts!.map((fact, i) => ({ n: i + 1, clear: true, state: 'there', ...fact })), extra: [] } : /enlarged cut-out/.test(prompt) ? { visible: true, same: true } : /from one end to the other/.test(prompt) ? { seen: true, ok: true } : { pieces: 1, ok: true, reason: 'ok', box: [463, 453, 546, 525] })
  const judge16 = () => engine.checkImage({ shot: shot('worn'), kit: d16, imagePath: base, kind: 'necklace' })
  assert.match((await judge16()).reason, /small accent on the right chain: wrong outline, it must be snowflake with six pointed tips, not round; the picture shows round stone in four claws/)
  shapes = { tiles: [{ n: 1, shape: 'same' }], standouts: [{ what: 'two large round stones in raised claws on the outer side', shape: 'different', seen: 'flat woven pattern' }], build: builds() }
  assert.match((await judge16()).reason, /it must have: two large round stones in raised claws on the outer side; the picture shows flat woven pattern/)
  shapes = { tiles: [{ n: 1, shape: 'same' }], standouts: [], build: builds() }
  assert.equal((await judge16()).ok, true)
  // 背景要和原片差不多，只换具体物件（用户 12-24）。跑偏了打回：A-51 杂物桌变成空玻璃台、A-111 亮房间变成近黑
  const fits = { place: true, light: true, clutter: true, off: '', copy: false, same: [], banned: [] }
  const placeOf = (over: object, drift = true) => shared.viralPlaceVerdict({ ...fits, ...over }, { compared: true, drift })
  assert.deepEqual(placeOf({}), { ok: true, reason: '' }, '同类地方、别的物件：A-67 这种放行')
  assert.match(placeOf({ clutter: false, off: 'an empty black glass table' })!.reason, /^the background is no longer the kind of place[\s\S]*how many things lie around \(an empty black glass table\)/)
  assert.deepEqual([placeOf({ place: false })!.ok, placeOf({ place: false }, false)!.ok], [false, true], '后面的镜头跟着第一张的房间，不拦跑偏')
  // 只有光线不像：放行，提醒一句（D-22 牛仔那条，12-27）；同时换了地方、有酒瓶照样打回
  assert.deepEqual(placeOf({ light: false, off: 'flatter, cooler light' }), { ok: true, reason: '', lightOff: true })
  assert.equal(placeOf({ light: false }, false)!.lightOff, undefined)
  assert.match(placeOf({ light: false, place: false })!.reason, /the kind of place, the light and colour tone/)
  assert.deepEqual([placeOf({ light: false, banned: ['wine bottle'] })!.ok, placeOf({ light: false, copy: true })!.lightOff], [false, true])
  // 逐件一样（A-34、A-104、A-291）：方向对，不算不合格，只说要换哪几样
  const twinned = placeOf({ copy: true, same: ['octagonal box', 'eyeglass rack'] })!
  assert.equal(twinned.ok, true)
  assert.match(twinned.alike!, /octagonal box, eyeglass rack[\s\S]*keep the kind of place, the light, the colour tone/)
  assert.deepEqual([placeOf({ copy: true, place: false })!.alike, placeOf({ banned: ['wine bottle'] })!.ok], [undefined, false])
  for (const point of ['place', 'light', 'clutter', 'copy', 'banned']) assert.equal(placeOf({ [point]: undefined }), null, `漏答 ${point}`)
  assert.match(shared.viralPlacePrompt(true), /SAME KIND of place[\s\S]*"clutter"[\s\S]*"copy"/)
  assert.doesNotMatch(shared.viralPlacePrompt(false), /"clutter"|"copy"|reference video/)
  // 好图误拦（12-25 拿 34 对标好的真图比过）：东西比原片多不算错，变空才算；只拍到脖子不算露肩
  assert.match(shared.viralPlacePrompt(true), /More everyday things than in the reference[\s\S]*none covers the jewelry/)
  assert.doesNotMatch(placeOf({ light: false, place: false, off: 'much darker' })!.reason, /amount of things/, '只是光线不对，别叫它把东西减回去')
  const neckRule = shared.viralImageCheckPrompt({ shot: shot('touch'), hasMaster: false, kind: 'necklace' })
  assert.match(neckRule, /; cleavage, a thin strap lying on bare skin, or a bare shoulder \([^;]*a picture that ends before the shoulder shows none[^;]*\); a whole face/)
  assert.match(shared.viralCardPrompt({ durationSec: 9, frameSecs: [1], cuts: [], product: 'x' }), /room: the SAME KIND of place[\s\S]*Never make it cleaner, emptier or prettier/)
  assert.match(shared.viralFixPrompt({ fault: twinned.alike!, design: 'd', productImages: 2 }), /Repaint only those things around[\s\S]*stays pixel for pixel/)
  assert.equal(shared.viralPlaceVerdict({ same: [] }), null)
  assert.equal(shared.withoutProps('Soft window light from the right. The muted wall is dimmer than the skin, and the doorway makes a dark stripe. The skin looks warm.', true), 'Soft window light from the right. The skin looks warm.')
  // A-67：最显眼的凸出件没了、变平了要拦；商品图上其实没有的不算
  const bump = (shape: string) => facts.parseViralShapes({ tiles: [], standouts: [{ what: 'two large stones', shape, seen: 'flat' }], build: builds() }, [])!
  assert.deepEqual([facts.viralShapeFaults([bump('different'), bump('different')], []).length, facts.viralShapeFaults([bump('different'), bump('same')], []).length, bump('unclear').standouts.length], [1, 0, 0], '两家都说才算')
  assert.equal(facts.parseViralShapes({ tiles: [] }, []), null, '没回答不算合格')
  // A-168：两颗吊星各有吊环，画成了上下一串
  const hung = (what: string, shape = 'different') => facts.parseViralShapes({ standouts: [], build: builds({ what, real: 'each star from its own ring', shape, seen: 'one chain, one ring' }) }, [])!
  assert.deepEqual(facts.viralShapeFaults([hung('connection'), hung('connection')], []), ['how the pieces hang must be: each star from its own ring; the picture shows one chain, one ring'])
  assert.deepEqual([facts.viralShapeFaults([hung('connection'), hung('proportion')], []), facts.viralShapeFaults([hung('connection', 'unclear')], [])], [[], []], '两家说的要是同一样')
  for (const kind of ['earring', 'necklace'] as const) assert.match(facts.viralFactsPrompt(kind), /OWN ring[\s\S]*width ratios/)
  assert.deepEqual(facts.parseStandouts({ standouts: ['two large stones.', 'none', ''] }), ['two large stones'])
  for (const kind of ['earring', 'ring', 'necklace'] as const) assert.match(facts.viralFactsPrompt(kind), /standouts: now forget the hanging charm/)
  assert.equal(facts.parseViralInventory({ facts: [{ ...entry('bare star', 'metal', '', null), shape: 'four pointed tips, no stone' }] }, 'necklace')[0]!.shape, 'four pointed tips', '光面的不带钻字')
  const card16 = { suitable: true, reason: '', summary: '', person: 'P', room: 'A shop, with a wine bottle, and a cream vase', light: 'Hard phone flash puts glints on the hoops, charms, and bottle. The background is cluttered, not black: the bottle and shadows are dark.', shots: [], captions: [] }
  const drawn = shared.viralImagePrompt({ shot: { ...shot('hold'), framing: 'Close and straight. A dark bottle fills the right side.' }, card: card16, design: d16.design, hasPose: true, hasMaster: false, productImages: 2, kind: 'necklace', parts: 2, hasSides: true } as never)
  assert.match(drawn, /Image 4 shows the small side pieces[\s\S]*THINGS AROUND: filmed again on another day at the SAME KIND OF PLACE as Image 1/)
  assert.doesNotMatch(drawn.replace(/THINGS AROUND.*/, ''), /bottle/)
  assert.match(drawn, /Hard phone flash puts glints on the hoops, charms\. The background is cluttered, not black\./)
  // 没戴着的也拍近
  assert.match(picturePrompt('hold', 7), /Closer than usual[\s\S]*real size next to the fingers/)
  assert.doesNotMatch(picturePrompt('hold', 7), /SAME SIZE in the picture/)
  assert.doesNotMatch(picturePrompt('hold', 3), /Closer than usual/)
  server.close()
  console.log('viral-shoot-necklace smoke OK')
}

main().finally(() => {
  // 读店铺标题会开着数据库，删不掉就留给系统清理
  try { rmSync(root, { recursive: true, force: true }) } catch { /* 同上 */ }
}).then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
