/**
 * 数得清的特征：飘带条数、水钻还是光面、链子长短、多出来的东西、第三只耳环、字幕误报。
 * 例子都是 2026-12-23 真被打回的片子。看图模型是本机假的，不产生费用。
 * 运行：npx tsx test/viral-shoot-facts.smoke.ts
 */
import { isPair, pairDiffers } from './viral-shoot-pair-fake'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-facts-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

async function main() {
  const facts = await import('../src/shared/viralFacts')
  const shared = await import('../src/shared/viralShoot')
  const bow = [{ part: 'round end on the lobe', count: 1, made: 'metal' as const }, { part: 'ribbon tail below the knot', count: 2, made: 'metal' as const }]
  const look = (stud: string, tails: number, rest: object = {}, clear = true) => ({ parts: [{ n: 1, clear, count: 1, made: stud }, { n: 2, clear, count: tails, made: 'metal' }], drop: null, extra: [], ...rest })
  const keys = (raw: unknown, list = bow, share?: number) => facts.viralLookDiffs(facts.parseViralLook(raw, list)!, list, share).map((diff) => diff.key)

  // ---- 逐项比
  assert.deepEqual(keys(look('metal', 2)), [])
  assert.deepEqual(keys(look('stone', 2)), ['made0'], '圆珠变水钻')
  assert.deepEqual(keys(look('metal', 3)), ['count1'], '两条变三条')
  assert.deepEqual(keys(look('stone', 3, {}, false)), [], '看不清不算')
  assert.deepEqual(keys(look('metal', 2, { extra: ['clear bead between the fingers', ''] })), ['extra'])
  assert.deepEqual(keys(look('metal', 2, { extra: ['none'] })), [])
  const many = [{ part: 'small charm', count: 9, made: 'metal' as const }]
  assert.deepEqual(keys({ parts: [{ n: 1, clear: true, count: 8, made: 'metal' }], extra: [] }, many), [], '多的数差一两个不算')
  assert.deepEqual(keys({ parts: [{ n: 1, clear: true, count: 4, made: 'metal' }], extra: [] }, many), ['count0'])
  const drop = (at: number) => ({ drop: [[100, 500], [at, 500], [900, 500]] })
  assert.deepEqual(keys(look('metal', 2, drop(420)), bow, 0.42), [])
  assert.deepEqual(keys(look('metal', 2, drop(620)), bow, 0.42), ['share'], '短链变长链')
  assert.deepEqual(keys(look('metal', 2, drop(270)), bow, 0.42), ['share'], '链子几乎没了')
  assert.equal(facts.parseViralLook({ same: true }, bow), null, '没按格式回答不算看过')
  assert.equal(facts.parseViralLook(null, bow), null)
  // 提问里不能带答案
  const ask = facts.viralLookPrompt(bow)
  assert.match(ask, /ribbon tail below the knot/)
  assert.doesNotMatch(ask, /exactly 2|two/i)

  // D-16：空心星变实心星；圆环本来就是空的，叫光面金属也对
  const star = [{ part: 'star above the flower', count: 1, made: 'outline' as const }, { part: 'round connecting loop on the left', count: 1, made: 'metal' as const }]
  const neck = (a: string, b: string) => facts.viralLookDiffs(facts.parseViralLook({ parts: [{ n: 1, clear: true, count: 1, made: a }, { n: 2, clear: true, count: 1, made: b }], extra: [] }, star)!, star, undefined, 'necklace').map((item) => item.key)
  assert.deepEqual(neck('outline', 'outline'), [])
  assert.deepEqual(neck('metal', 'metal'), ['made0'])
  assert.match(facts.viralLookPrompt(star, 'necklace'), /"outline"/)
  assert.doesNotMatch(facts.viralLookPrompt(bow), /outline"/)

  // 手链、戒指：只认这一块自己是不是圆环，名字里顺带提到 ring 不放行
  const round = (part: string, kind: 'ring' | 'bracelet' | 'necklace') => facts.viralLookDiffs({ parts: [{ clear: true, count: 1, made: 'metal' }], extra: [] }, [{ part, count: 1, made: 'outline' }], undefined, kind).length
  for (const [part, kind] of [['round links', 'bracelet'], ['rings on the chain', 'bracelet'], ['ring band surface', 'ring'], ['band surface', 'ring'], ['chain links', 'necklace']] as const) assert.equal(round(part, kind), 0, part)
  for (const [part, kind] of [['heart on the ring', 'ring'], ['link charm', 'bracelet'], ['star surface', 'ring']] as const) assert.equal(round(part, kind), 1, part)
  const hollow = (part: string, kind: 'ring' | 'bracelet') => facts.viralLookDiffs({ parts: [{ clear: true, count: 1, made: 'metal' }], extra: [] }, [{ part, count: 1, made: 'outline' }], undefined, kind).length
  assert.deepEqual([hollow('heart on top of the ring', 'ring'), hollow('ring band', 'ring'), hollow('band beside the ornament', 'ring'), hollow('star beside the left loop', 'bracelet'), hollow('connecting loop at the left', 'bracelet')], [1, 0, 0, 1, 0])
  // 戴上看不见的不拿来比：戒圈下半截、绕到手腕后面的小花；尾链不算多出来的东西
  assert.match(facts.viralFactsPrompt('ring'), /both sides together[\s\S]*Do not list the lower half/)
  assert.match(facts.viralFactsPrompt('bracelet'), /count the motifs, not the stones/)
  assert.match(facts.viralLookPrompt(star, 'bracelet'), /behind the wrist[\s\S]*clear is false[\s\S]*extension chain with an end tag belong/)
  assert.match(facts.viralLookPrompt(star, 'anklet'), /behind the ankle/)
  assert.doesNotMatch(facts.viralLookPrompt(star, 'ring'), /Finger rings/, '第二枚戒指是多出来的')
  for (const kind of ['earring', 'necklace'] as const) {
    assert.doesNotMatch(facts.viralFactsPrompt(kind) + facts.viralLookPrompt(star, kind), /extension chain|count the motifs|lower half|behind the/, '耳环项链照旧')
    assert.match(facts.viralFactsPrompt(kind), /largest hoop, band or bar surface/)
    assert.match(facts.viralLookPrompt(star, kind), /Finger rings, nails/)
  }

  // ---- 一对都看得清：两只都比，取不对的那只（A-125）；只问一次
  const pairOf = (a: number, b?: number, clear = true) => facts.viralLookDiffs(facts.parseViralLook({ ...look('metal', a), ...(b === undefined ? {} : { second: look('metal', b, {}, clear).parts }) }, bow)!, bow).map((item) => item.text)
  assert.deepEqual([pairOf(2), pairOf(2, 2), pairOf(2, 3, false)], [[], [], []])
  assert.match(pairOf(2, 3)[0]!, /本来是 2 个，变成了 3 个/)
  assert.match(pairOf(3, 2)[0]!, /变成了 3 个/)
  assert.match(facts.viralLookPrompt(bow, 'earring', 2), /"second"[\s\S]*never copy the first list/)
  assert.doesNotMatch(facts.viralLookPrompt(bow, 'earring', 1) + facts.viralLookPrompt([], 'earring', 2) + facts.viralLookPrompt(bow, 'necklace', 1), /"second"/)
  assert.match(shared.viralDesignCheckPrompt('d', 'earring', 2), /go through EACH/)
  assert.doesNotMatch(shared.viralDesignCheckPrompt('d') + shared.viralDesignCheckPrompt('d', 'necklace', 2), /go through EACH/)

  // ---- 耳环片的人不戴项链（A-264、A-111、A-168 的原话）
  for (const [from, to] of [
    ['soft face; black short-sleeved knit top with a tied neckline and a delicate necklace', 'soft face; black short-sleeved knit top with a tied neckline'],
    ['she wears a black cotton crew-neck T-shirt with covered shoulders, a fine necklace and a dark wrist strap.', 'she wears a black cotton crew-neck T-shirt with covered shoulders, and a dark wrist strap.'],
    ['slim hands, a thin silver necklace with a small round pendant, white top', 'slim hands, white top'],
    ['She wears a delicate necklace. Her hair is long.', 'Her hair is long.'],
    ['wearing a thin necklace over a white knit sweater', 'wearing a white knit sweater'],
    ['dark hair in a bun, ivory cotton blouse with a scooped neckline', 'dark hair in a bun, ivory cotton blouse with a scooped neckline'],
  ] as const) assert.equal(shared.withoutNecklace(from), to)
  const personOf = (kind: 'earring' | 'necklace') => shared.normalizeViralCard({ person: 'oval face, a white shirt, a fine necklace', shots: [{ startSec: 0, endSec: 3, action: 'worn', setup: 1, motion: 'She tilts her head.' }] }, 3, kind)!.person
  assert.equal(personOf('earring'), 'oval face, a white shirt')
  assert.match(personOf('necklace'), /necklace/, '卖项链的不动')
  const shotOf = (action: string, motion = '') => ({ id: 's1', startSec: 0, endSec: 2, frameSec: 1, action, setup: 1, framing: '', motion, faceVisible: false }) as never
  const cardOf = { suitable: true, reason: '', summary: '', person: 'p', room: 'r', shots: [], captions: [] }
  const imageOf = (kind: 'earring' | 'necklace') => shared.viralImagePrompt({ shot: shotOf('worn'), card: cardOf, design: 'd', hasPose: false, hasMaster: false, productImages: 1, kind }) + shared.viralImageCheckPrompt({ shot: shotOf('worn'), hasMaster: false, kind })
  assert.match(imageOf('earring'), /wears no necklace, no choker and no finger ring[\s\S]*a clearly visible necklace, choker or neck chain on her/)
  assert.doesNotMatch(imageOf('necklace'), /no necklace|clearly visible necklace/)

  // ---- 出视频：脸不转正、背景明暗不变、拿着一对时另一只手不乱扫、手上没戒指
  const videoOf = (action: string, motion = '', kind: 'earring' | 'necklace' = 'earring') => shared.viralVideoPrompt({ shot: shotOf(action, motion), design: 'd', kind })
  assert.match(videoOf('touch'), /never turns further toward the phone[\s\S]*No ring on any finger[\s\S]*a dark one stays dark/)
  assert.doesNotMatch(videoOf('pair') + videoOf('worn', '', 'necklace'), /never turns further/)
  assert.doesNotMatch(videoOf('worn') + videoOf('hold', '', 'necklace'), /No ring/)
  const sweep = 'The thumb and index finger roll both hoops slowly from the front to the side and back again. The other hand sweeps across in front of them.'
  assert.doesNotMatch(videoOf('pair', sweep), /other hand sweeps/)
  assert.match(videoOf('pair', sweep), /roll both hoops[\s\S]*No empty hand sweeps/)
  assert.match(videoOf('compare', sweep), /other hand sweeps/, '别的镜头照旧')

  // ---- 商品特征：两次对得上才留
  const seen = (raw: unknown) => facts.parseViralLook(raw, bow)
  assert.deepEqual(facts.settleViralFacts([{ ...bow[0]!, made: 'stone' }, bow[1]!], [seen(look('metal', 2)), seen(look('metal', 2))]), bow, '一个看成水钻，两个看成光面，听两个的')
  assert.deepEqual(facts.settleViralFacts(bow, [seen(look('metal', 3)), seen(look('metal', 4))]), [bow[0]], '数不准的不拿来卡')
  assert.deepEqual(facts.settleViralFacts(bow, [null, null]), [])

  // ---- 每条视频几张抽帧合起来判
  const diff = (key: string) => ({ key, fix: '', text: key })
  assert.equal(facts.viralLookVerdict([{ sec: 0, diffs: [] }, { sec: 1, diffs: [diff('count1')] }, { sec: 2, diffs: [] }]), null, '只有一张对不上多半是看错')
  assert.deepEqual(facts.viralLookVerdict([{ sec: 0, diffs: [] }, { sec: 3, diffs: [] }, { sec: 6, diffs: [diff('count1')] }, { sec: 9, diffs: [diff('count1')] }]), { key: 'count1', reason: 'count1', goodUntilSec: 3 })
  assert.deepEqual(facts.viralLookVerdict([{ sec: 0, diffs: [diff('extra')] }, { sec: 3, diffs: [] }]), { key: 'extra', reason: 'extra', goodUntilSec: 0 })
  // 两家各说各的：一张不算，隔着的也不算，连着两张才算
  const unsure = { ...diff('extra'), unsure: true as const }
  const frames = (...list: unknown[][]) => list.map((diffs, i) => ({ sec: i, diffs })) as never
  assert.equal(facts.viralLookVerdict(frames([], [unsure], [], [unsure])), null)
  assert.deepEqual(facts.viralLookVerdict(frames([], [], [unsure], [unsure])), { key: 'extra', reason: 'extra', goodUntilSec: 1 })
  assert.deepEqual(facts.viralLookVerdict(frames([unsure], [], [diff('extra')], [])), { key: 'extra', reason: 'extra', goodUntilSec: 1 })
  // 真出过的：两家说法不同，说的是同一样东西，不能漏
  for (const [a, b] of [
    ['thin silver-colored chain visible behind the fingers', 'second necklace chain behind the hand'],
    ['chain with clasp hanging at the lower left', 'loose clasp on the left'],
    ['chain with clasp hanging at the lower left', 'a second chain'],
    ['short chain end hanging behind and to the right of the pendant', 'extra strand on the right'],
    ['small silver-colored chain segment visible between the fingers', 'piece of chain'],
    ['third earring', 'extra gold hoop beside the box'], ['clear bead between the fingers', 'small glass ball'], ['earring back', 'clear plastic backing'],
  ] as const) assert.deepEqual([facts.sameExtra([a], [b]).length, facts.sameExtra([b], [a]).length], [1, 1], a + ' / ' + b)
  for (const [a, b] of [
    ['bead beside the earring', 'hair strand beside the earring'], ['earring back', 'second earring'], ['small thread on the finger', 'clear bead on the finger'], ['small bead', 'small clasp'], ['hair strand', 'loose chain'], ['bead', ''],
  ] as const) assert.deepEqual(facts.sameExtra([a], [b]), [], a + ' / ' + b)

  // ---- 只数
  assert.equal(shared.viralSceneVerdict({ ok: true, earrings: 3 }, 'earring', 2)!.ok, false, '嘴上说合格、数出三只')
  assert.equal(shared.viralSceneVerdict({ ok: true, earrings: 2 }, 'earring', 2)!.ok, true)
  assert.equal(shared.viralSceneVerdict({ ok: true }, 'earring', 2)!.ok, true)
  assert.equal(shared.viralExpectedPieces('pair'), 2)
  assert.equal(shared.viralExpectedPieces('touch'), 1)
  assert.equal(shared.viralExpectedPieces('hold', 'necklace'), 1)
  const at = [0, 1, 2, 3]
  assert.deepEqual(shared.viralCountVerdict([3, 3, 3, 3], at, 'earring', true, 2), { broken: true, goodUntilSec: 0, reason: '画面里有 3 只耳环，应该只有 2 只' })
  assert.equal(shared.viralCountVerdict([3, 2, 2, 2], at, 'earring', true, 2).broken, false, '第一张数错一次不算')
  assert.equal(shared.viralCountVerdict([2, 2, 1, 2], at, 'earring', true, 2).broken, false)

  // ---- 字幕切换不是毛病；真乱码、水印还算
  for (const text of ['视频中字幕内容发生了变化', '字幕内容在视频中途发生了改变']) assert.equal(facts.isCaptionSwitch({ kind: 'text', text }), true, text)
  // 字幕缺字是字体的事，不能算镜头拍坏（A-172 因此白拍 4 条）；视频自己长出来的怪字照旧算
  for (const text of ['字幕出现乱码', '字幕有的字变成方块', 'garbled subtitle letters']) assert.equal(facts.isCaptionGarbled({ kind: 'text', text }), true, text)
  for (const [kind, text] of [['text', '背景本子上有乱码文字'], ['covered', '字幕挡住耳环，有乱码'], ['design', '耳环变成了花']]) assert.equal(facts.isCaptionGarbled({ kind, text }), false, text)
  for (const [kind, text] of [['text', '字幕是乱码，前后不同'], ['covered', '字幕换行后挡住耳环'], ['design', '耳环变成了花'], ['text', '右下角有水印']]) assert.equal(facts.isCaptionSwitch({ kind, text: text! }), false, text)
  assert.match(shared.viralFinalCheckPrompt([1], [{ id: 's1', from: 0, to: 2 }], 'earring', ['a', 'b']), /\["a","b"\][\s\S]*never a fault/)

  // ---- 原片的耳堵、塑料管不写进视频提示词
  const card = shared.normalizeViralCard({ shots: [{ startSec: 0, endSec: 4, action: 'touch', setup: 1, motion: 'The hand holds a clear plastic earring backing. The index finger flicks the lobe twice.' }] }, 4)!
  assert.equal(card.shots[0]!.motion, 'The index finger flicks the lobe twice.')

  // ---- 估的大小不急着打回，写明或照耳朵量的照旧
  assert.equal(shared.viralSizeTolerance('earring', true), 1.3)
  assert.equal(shared.viralSizeTolerance('earring'), 1.6)
  assert.equal(shared.viralSizeTolerance('ring', true), 1.4)

  // ---- 真的走检查流程：假看图模型按题目回答
  const sharp = (await import('sharp')).default
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const { runFfmpeg } = await import('../src/main/modules/ffmpeg/runner')
  const { viralEngine } = await import('../src/main/modules/viral-shoot/engine')
  const asked: Array<{ model: string; prompt: string }> = []
  let answer: (prompt: string, model: string, nth: number) => unknown = () => ({})
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(chunk)).on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const prompt = body.messages.at(-1).content.flatMap((part: any) => (part.text ? [part.text] : [])).join('\n')
      if (/"banned"|STANDOUTS: on the real picture/.test(prompt)) return void res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(/"banned"/.test(prompt) ? { place: true, light: true, clutter: true, copy: false, same: [], banned: [] } : { tiles: [{ n: 1, shape: 'same' }], standouts: [], build: ['connection', 'place', 'thickness', 'outline', 'added', 'proportion'].map((what) => ({ what, shape: 'same' })) }) } }] }))
      asked.push({ model: body.model, prompt })
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(isPair(prompt) ? pairDiffers : answer(prompt, body.model, asked.length)) } }] }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cloneRepo.getCredentials = async () => ({ grsaiApiKey: 'test', grsaiHost: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }) as never

  const photo = join(root, 'photo.png')
  await sharp({ create: { width: 300, height: 300, channels: 3, background: '#334455' } }).png().toFile(photo)
  const product = { id: 'p', name: 'A-172', type: 'earring', coverImagePath: photo, images: [], productAnalysis: {} } as never
  const isLook = (prompt: string) => /^Close-up of/.test(prompt)
  answer = (prompt) => {
    if (/tight box around ONE earring/.test(prompt)) return { box: [220, 330, 300, 560] }
    if (/that a shopper can count/.test(prompt)) return { facts: [{ ...bow[0], made: 'stone' }, bow[1]] }
    if (isLook(prompt)) return look('metal', 2)
    if (/Describe ONE earring/.test(prompt)) return { design: 'round metal end, bow, two tails' }
    return { style: 'drop' }
  }
  const kit = await viralEngine.productKit(product, join(root, 'kit'))
  assert.deepEqual(kit.facts, bow, '列的人看成水钻，再数两次都是光面')
  assert.match(asked.find((item) => /Describe ONE earring/.test(item.prompt))!.prompt, /round end on the lobe: exactly 1, plain polished metal, not a stone; ribbon tail below the knot: exactly 2/)
  assert.equal(kit.mmSure, undefined, '按款式估的不当真')
  const zoomed = await sharp(kit.images[1]!).metadata()
  assert.equal(zoomed.width, zoomed.height, '300 像素的佩戴图要放大到耳环那一块')

  // 图：光面圆珠画成水钻 → 两个模型都数出来才打回
  const still = join(root, 'still.png')
  await sharp({ create: { width: 1080, height: 1920, channels: 3, background: '#aa8877' } }).png().toFile(still)
  const shot = { id: 's1', startSec: 0, endSec: 3, frameSec: 1, action: 'touch' as const, setup: 1, framing: '', motion: '', faceVisible: false }
  const image = async (reply: (nth: number) => unknown, earrings = 1) => {
    asked.length = 0
    let nth = 0
    answer = (prompt) => (isLook(prompt) ? reply(nth++) : /enlarged cut-out/.test(prompt) ? { same: true, reason: 'ok' } : { earrings, ok: true, reason: 'ok', box: [250, 380, 350, 520] })
    return viralEngine.checkImage({ shot, kit, imagePath: still })
  }
  const bad = await image(() => look('stone', 2))
  assert.equal(bad.ok, false)
  assert.match(bad.reason, /plain polished metal, not a stone; the picture shows stone/)
  const looked = asked.filter((item) => isLook(item.prompt))
  assert.equal(looked.length, 2)
  assert.notEqual(looked[0]!.model, looked[1]!.model, '换一家的模型复核')
  assert.equal((await image((nth) => look(nth ? 'metal' : 'stone', 2))).ok, true, '只有一个看错不打回')
  const good = await image(() => look('metal', 2, drop(420)))
  assert.deepEqual([good.ok, good.box, Math.round(good.share! * 100)], [true, [250, 380, 350, 520], 40], '量好链子长短给后面的镜头用')
  assert.match((await image(() => look('metal', 2), 3)).reason, /3 earrings, there must be exactly 1/)

  // 视频：中途飘带变三条、手里多一颗珠子、中途切镜头
  const clip = join(root, 'clip.mp4')
  await runFfmpeg({ args: ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0xaa8877:s=540x960:d=5:r=15', '-pix_fmt', 'yuv420p', clip] })
  const video = async (reply: (prompt: string) => unknown, path = clip, needSec = 4.2) => {
    asked.length = 0
    answer = (prompt) => (isLook(prompt) ? reply(prompt) : /^Count the earrings/.test(prompt) ? { where: [], count: 1 } : { same: true, broken: false, first_bad_frame: 0, confidence: 0.95, reason: '一致' })
    return viralEngine.checkVideo({ jobId: 'j', productId: 'p', videoPath: path, imagePath: still, kit, action: 'touch', needSec, box: [250, 380, 350, 520] })
  }
  assert.equal((await video(() => look('metal', 2)))!.same, true)
  assert.ok(facts.LOOK_FRAMES <= 8)
  assert.equal(asked.length, 1 + 5 + 8, '比款式 1 次、数几只抽 5 张、放大看隔半秒一张最多 8 张（40fb78 只看 4 张漏了）')
  const tails = await video(() => look('metal', 3))
  assert.equal(tails!.same, false, '比款式说一致，数飘带数出三条，算变款')
  assert.match(tails!.reason, /本来是 2 个，变成了 3 个/)
  // 只有一张两家都说不对：旁边再看，旁边也不对才算；旁边是好的就是看错
  let looks = 0
  const lone = async (bad: (n: number) => boolean) => ((looks = 0), await video(() => look('metal', bad(Math.ceil((looks += 1))) ? 3 : 2)))
  assert.equal((await lone((n) => n > 8 || n === 8))!.same, false, '最后一张才变的也拦得住')
  assert.equal((await lone((n) => n === 8))!.same, true, '旁边都是好的，不误杀')
  assert.match((await video(() => look('metal', 2, { extra: ['clear bead'] })))!.reason, /多出了东西/)
  const jump = join(root, 'jump.mp4')
  await runFfmpeg({ args: ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x445566:s=540x960:d=2:r=15', '-f', 'lavfi', '-i', 'color=c=white:s=540x960:d=3:r=15', '-filter_complex', '[0:v][1:v]concat=n=2:v=1[v]', '-map', '[v]', '-pix_fmt', 'yuv420p', jump] })
  const cut = await video(() => look('metal', 2), jump)
  assert.deepEqual([cut!.same, asked.length], [false, 0], '中途切镜头本机就查出来，不花看图的钱')
  const early = await video(() => look('metal', 2), jump, 1.5)
  assert.ok(!early!.same && early!.goodUntilSec! >= 1.5 && asked.length > 0, '切镜头在后面：前面照样检查，合格就用前面')

  // 整条：两个模型都说「字幕变了」不算；毛病各记各的要复核
  let place = 'same'
  const finalOf = async (reply: (prompt: string, model: string) => unknown, path = clip) => {
    asked.length = 0
    answer = (prompt, model) => (/two moments of the same short jewelry video/.test(prompt) ? { answer: place } : /Look only at the necklace/.test(prompt) ? { left: { in_view: false, count: 0 }, right: { in_view: false, count: 0 } } : reply(prompt, model))
    return viralEngine.checkFinal({ videoPath: path, shots: [{ id: 's1', from: 0, to: 2 }, { id: 's2', from: 2, to: 5 }], workDir: join(root, 'final'), captions: ['một', 'hai'] })
  }
  assert.deepEqual(await finalOf(() => ({ ok: false, problems: [{ shot: 's1', kind: 'text', text: '字幕内容在视频中途发生了改变' }] })), [])
  // 两个镜头都说字幕乱码：只留一条、不带镜头号，外面就不会重拍
  assert.deepEqual((await finalOf(() => ({ ok: false, problems: [{ shot: 's1', kind: 'text', text: '字幕出现乱码' }, { shot: 's2', kind: 'text', text: '字幕出现乱码' }] }))).map((problem: any) => [problem.shotId, problem.text]), [[undefined, '字幕有的字显示不出来，请自己看一眼']])
  assert.match(asked.find((item) => /s1 at/.test(item.prompt))!.prompt, /s1 at 0\.1s:[\s\S]*s2 at/, '每张抽帧写明是哪个镜头')
  let nthLook = 0
  const split = await finalOf((prompt) => {
    if (/Another inspector/.test(prompt)) return { real: /"s2: /.test(prompt) }
    nthLook += 1
    return { ok: false, problems: [{ shot: nthLook > 1 ? 's2' : 's1', kind: 'design', text: '飘带变长' }] }
  })
  assert.deepEqual(split.map((problem) => problem.shotId), ['s2'], '记错镜头的不会把好视频换掉')
  // 前后对比接在整条检查里：没回答不能当合格，背景变了要指出是哪个镜头
  const clean = () => ({ ok: true, problems: [] })
  assert.deepEqual(await finalOf(clean, jump), [], '同一个地方：合格')
  assert.ok(asked.some((item) => /same short jewelry video/.test(item.prompt)), '画面两侧变了才问')
  place = ''
  assert.deepEqual((await finalOf(clean, jump)).map((problem) => problem.text), ['前后对比没看成，请自己看一眼'])
  place = 'different'
  const moved = await finalOf(clean, jump)
  assert.ok(moved.length && moved.every((problem) => problem.kind === 'place' && problem.shotId), '背景变了')
  server.close()

  // ---- 挑出毛病后重做没做成：留着已有成片给人看，不整条失败；链子长短跟第一张走
  const { viralShootService, setViralShootTestDependencies } = await import('../src/main/modules/viral-shoot/service')
  const reference = join(root, 'ref.mp4')
  writeFileSync(reference, 'video')
  let submitted = 0
  const given: any[] = []
  setViralShootTestDependencies({
    listProducts: async () => [{ id: 'e', name: 'A-1', type: 'earring' }] as never,
    engine: {
      readyProduct: async (product: any) => ({ product, photoSmall: false }), productFiles: async () => [], checkCaptions: async (input: any) => ({ ok: true, captions: input.captions, reason: '' }),
      readCard: async () => ({ suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [shot] }),
      productKit: async () => ({ images: ['a', 'b'], design: 'd', facts: bow }),
      makeImage: async (input: any) => (writeFileSync(input.outPath, 'i'), { tooBig: false, images: 1 }),
      checkImage: async () => ({ ok: true, reason: '', bottom: 0.5, box: [1, 2, 300, 400], share: 0.4 }),
      videoModels: async () => ['m1'],
      submitVideo: async () => `t${++submitted}`,
      queryVideo: async () => ({ status: 'succeeded', url: 'u' }),
      download: async (_url: string, path: string) => writeFileSync(path, 'v'),
      checkVideo: async (input: any) => (given.push(structuredClone(input)), given.length === 1 ? { same: true, confidence: 0.9, reason: '' } : { same: false, confidence: 0.9, reason: '变款' }),
      compose: async (input: any) => writeFileSync(input.outPath, 'final'),
      checkFinal: async (input: any) => (assert.deepEqual(input.captions, ['a']), [{ shotId: 's1', kind: 'hands', text: '手挡住耳环' }]),
      clipSeconds: async () => 5,
    } as never,
  })
  const job = await viralShootService.create({ referencePath: reference, productId: 'e', autoStart: true })
  for (let i = 0; ; i += 1) {
    const now = (await viralShootService.list()).find((item) => item.id === job.id)!
    if (['done', 'failed', 'review'].includes(now.status)) {
      assert.equal(now.status, 'review', now.error)
      assert.deepEqual(now.problems, ['手挡住耳环'])
      assert.ok(now.finalPath)
      assert.equal(submitted, 4, '每个镜头最多 4 条不变')
      break
    }
    assert.ok(i < 600)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.deepEqual([given[0].needSec, given[0].box, given[0].kit.share], [3, [1, 2, 300, 400], 0.4])

  // ---- 手机挂绳（真实水晶挂绳：金环、两圈串珠、几簇花、一只蝴蝶结、底部粉珠）：珠子两家说 38 和 41 不能卡住
  const strapList = (beads: number, flowers: number, extraRows: object[] = []) => facts.parseViralInventory({ facts: [
    { part: 'metal ring at the top', count: 1, made: 'other', finish: 'gold metal' }, { part: 'string of beads', count: 2, made: 'other', finish: 'pink and green crystal' },
    { part: 'flower or flower cluster', count: 1, made: 'other', finish: 'pink rose cluster' }, { part: 'flower or flower cluster', count: flowers - 1, made: 'other', finish: 'white roses' },
    { part: 'bow', count: 1, made: 'other', finish: 'pink beads', view: 1, box: { left: 500, top: 300, right: 750, bottom: 520 } }, { part: 'biggest bead', count: 1, made: 'pearl' },
    { part: 'small beads along the strings', count: beads, made: 'stone' }, ...extraRows] }, 'phone_strap')
  const strap = facts.matchInventories(strapList(38, 5), strapList(41, 5), 'phone_strap')
  assert.deepEqual(strap.disputes, [])
  assert.deepEqual(strap.sure.map((fact) => [fact.part, fact.count]), [['metal ring at the top', 1], ['string of beads', 2], ['bow', 1], ['flower or flower cluster', 5], ['biggest bead', 1], ['small beads along the strings', 1]])
  const strapFacts = strap.sure.map(({ box: _box, ...fact }) => fact)
  const strapDesign = facts.viralDesignFromFacts('', strapFacts)
  assert.match(strapDesign, /string of beads: exactly 2/); assert.match(strapDesign, /small beads along the strings: a few dozen, not an exact number/); assert.doesNotMatch(strapDesign, /38|41/)
  assert.deepEqual(facts.matchInventories(strapList(38, 4), strapList(41, 5), 'phone_strap').sure.find((fact) => fact.part.startsWith('flower')), { part: 'flower or flower cluster', count: 5, made: 'other', finish: '1 pink rose cluster, 3 white roses', about: true })
  // 条数对不上要再看一次；花差得多、第三次又不一样：取中间写约几个，不丢
  const far = facts.matchInventories(strapList(38, 3), [...strapList(38, 7).filter((fact) => fact.part !== 'string of beads'), { part: 'string of beads', count: 4, made: 'other' as const }], 'phone_strap')
  assert.deepEqual(far.disputes.map((item) => item.part), ['string of beads', 'flower or flower cluster'])
  const settledStrap = facts.settleDisputes(far.disputes, { tiles: [{ n: 1, there: true, sure: true, count: 2, made: 'other' }, { n: 2, there: true, sure: true, count: 5, made: 'other' }] })
  assert.deepEqual(settledStrap.unsure, []); assert.deepEqual(settledStrap.facts.map((fact) => [fact.count, fact.about]), [[2, undefined], [5, true]])
  assert.deepEqual(facts.settleDisputes([{ part: 'x', votes: [{ part: 'x', count: 3, made: 'metal' }, { part: 'x', count: 7, made: 'metal' }] }], null).unsure, ['x'], '首饰对不上照旧丢')
  // 出图：珠子数不查，条数、蝴蝶结、花、珠子整串没了才查
  const strapLook = (change: Record<number, object> = {}, extra: string[] = []) => facts.viralLookDiffs(facts.parseViralLook({ parts: strapFacts.map((fact, i) => ({ n: i + 1, clear: true, state: 'there', count: fact.count, made: 'other', ...change[i] })), extra }, strapFacts)!, strapFacts, undefined, 'phone_strap').map((diff) => diff.key)
  assert.deepEqual(strapLook(), []); assert.deepEqual(strapLook({ 5: { count: 29 }, 4: { count: 2 } }), [])
  assert.deepEqual(strapLook({ 1: { count: 3 } }), ['count1']); assert.deepEqual(strapLook({ 2: { count: 0, state: 'missing' } }), ['count2']); assert.deepEqual(strapLook({ 3: { count: 2 } }), ['count3']); assert.deepEqual(strapLook({ 5: { count: 0 } }), ['count5'])
  // 自己的珠子、垂下的线不算多出来的；散落的、第二条才算；两家说的不是同一颗不合成一件
  assert.deepEqual(strapLook({}, ['green bead hanging from the bow tail', 'extra bead strand below the bow', 'pink phone case']), [])
  assert.deepEqual(strapLook({}, ['loose bead on the table']), ['extra']); assert.deepEqual(strapLook({}, ['second phone strap']), ['extra']); assert.deepEqual(strapLook({}, ['coffee cup']), ['extra'])
  assert.deepEqual(facts.sameExtra(['loose pink bead on the left'], ['loose green ball in the fingers'], 'phone_strap'), [])
  assert.deepEqual(facts.sameExtra(['loose pink bead on the table'], ['separate pink ball on the table'], 'phone_strap'), ['loose pink bead on the table'])
  assert.deepEqual(facts.sameExtra(['pink bead'], ['green ball']), ['pink bead'], '首饰照旧')
  // 问法不提首饰的话
  for (const kind of ['phone_strap', 'other'] as const) {
    const texts = [facts.viralFactsPrompt(kind), facts.viralLookPrompt(strapFacts, kind, 1, true), facts.viralDisputePrompt(['bow'], kind), facts.viralShapePrompt(strapFacts, [2], kind, ['x'], 'y', true), facts.viralBuildSettlePrompt(['a'], kind)]
    for (const text of texts) assert.doesNotMatch(text, /ankle|wrist|clasp|extension chain|hoop|prong|claw|jewelry|earring|undefined/i, kind)
  }
  assert.match(facts.viralFactsPrompt('phone_strap'), /never count them one by one/)
  assert.match(facts.viralLookPrompt([], 'phone_strap'), /string ends and bow tails that hang down[\s\S]*never extra/)
  assert.match(facts.viralLookPrompt([], 'anklet'), /extension chain/, '脚链照旧')
  assert.match(facts.viralLookPrompt([{ part: 'x', count: 1, made: 'metal' }], 'anklet'), /behind the ankle/)
  console.log('viral-shoot-facts smoke OK')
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
