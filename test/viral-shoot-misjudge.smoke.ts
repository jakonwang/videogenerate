/**
 * 好片被误判：2026-12-24 拿 18 条真片、真看图模型跑出来的回答，照原样放回来判一遍。不联网、不花钱。
 * 运行：npx tsx test/viral-shoot-misjudge.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isPair } from './viral-shoot-pair-fake'

const root = mkdtempSync(join(tmpdir(), 'viral-misjudge-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

async function main() {
  const facts = await import('../src/shared/viralFacts')
  const shared = await import('../src/shared/viralShoot')
  const { saysBlind, isBlankImage, compareWithReference } = await import('../src/main/modules/mix-pool/matchCheck')
  const { emptyBox, viralEngine } = await import('../src/main/modules/viral-shoot/engine')
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const { runFfmpeg } = await import('../src/main/modules/ffmpeg/runner')
  const sharp = (await import('sharp')).default

  // ---- A-277：说全黑、损坏 = 没看成；说首饰上有黑的东西不是
  for (const blind of ['The image is completely black and does not show the product.', '第一帧画面全黑，视频损坏。', 'Image 1 is blank.', 'No image was provided.']) assert.ok(saysBlind(blind), blind)
  for (const real of ['The black star sits inside the hoop opening.', 'The star is black but must be plain metal.', '花变成了全黑的', 'Image 1 is missing the lower charm.', 'the earrings are attached to a display card', '一致', '']) assert.ok(!saysBlind(real), real)

  // ---- 找位置框到了一片黑头发
  const jewel = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#ffffff' } }).composite([{ input: Buffer.from('<svg width="200" height="200"><circle cx="100" cy="100" r="60" fill="none" stroke="#111" stroke-width="16"/></svg>') }]).png().toBuffer()
  const flat = await sharp({ create: { width: 1000, height: 1000, channels: 3, background: '#15161a' } }).composite([{ input: jewel, left: 100, top: 100 }]).png().toBuffer()
  assert.deepEqual([await emptyBox(flat, [650, 650, 750, 750]), await emptyBox(flat, [100, 100, 300, 300]), await emptyBox(flat, null)], [true, false, false])

  // ---- A-68、A-168、A-280：摆放按拍法卡
  const card = shared.viralHolderLine({ action: 'tray', framing: 'One palm holds a small white display card. Two hoops hang from the lower half of the card.' })
  assert.match(card, /hang from the lower half of the card[\s\S]*never makes ok false/)
  assert.equal(shared.viralHolderLine({ action: 'worn', framing: 'x' }), '')

  // ---- D-12：飘带和丝带末端是同一处，一个多一个少不算；总数不对的照样挑出来
  const bow = [{ part: 'ribbon tails below the bow', count: 1, made: 'metal' as const }, { part: 'folded ribbon end at the lower right', count: 1, made: 'metal' as const }, { part: 'four-point star hanging below the bow', count: 1, made: 'metal' as const }]
  const seen = (...counts: number[]) => facts.viralLookDiffs({ parts: counts.map((count) => ({ clear: true, count, made: 'metal' as const })), extra: [] }, bow, undefined, 'necklace', true).map((diff) => diff.key)
  assert.deepEqual([seen(2, 0, 1), seen(2, 1, 1), seen(3, 0, 1), seen(2, 1, 0)], [[], ['count0'], ['count0', 'count1'], ['count0', 'count2']])
  const placed = (part: string, box: number[]) => ({ part, count: 1, made: 'metal' as const, box })
  const twice = [placed('ribbon tails below the bow', [345, 375, 615, 615]), placed('folded ribbon end at the lower right', [514, 382, 655, 557]), placed('star below the bow', [490, 690, 650, 840])]
  assert.deepEqual(facts.withoutDoubles(twice, ['folded ribbon end at the lower right', 'star below the bow']).map(({ part }) => part), ['ribbon tails below the bow', 'star below the bow'], '只有一家列、又叠着的拿掉')
  assert.equal(facts.withoutDoubles(twice, []).length, 3, '两家都列的不动')

  // ---- C-24：戴着时绕到手背后的看不见
  const clusters = [{ part: 'three-lobed cluster along the front', count: 6, made: 'stone' as const }]
  const wrist = (count: number, worn: boolean) => facts.viralLookDiffs({ parts: [{ clear: true, count, made: 'stone' }], extra: [] }, clusters, undefined, 'bracelet', false, worn).length
  assert.deepEqual([wrist(4, true), wrist(2, true), wrist(0, true), wrist(4, false), wrist(9, true)], [0, 1, 1, 1, 1])

  // ---- 并排确认：确认真不同才算；挡住、反光、叫法不同不算；嘴上说不同但写出来一样也不算
  const pair = (about: 'count' | 'made', one: object, part = 'raised round stone on the outer face') => facts.viralPairFaults({ parts: [{ n: 1, ...one }] }, [{ part, about }], false, [1, 1], 'earring')?.parts.size
  assert.equal(pair('made', { answer: 'same', real_made: 'metal', new_made: 'metal' }), 0, 'A-291：绳纹反光像钻')
  assert.equal(pair('made', { answer: 'different', real: 1, new: 1, real_made: 'pave', new_made: 'metal' }), 1, 'A-36：镶钻的圈变光面')
  assert.equal(pair('count', { answer: 'different', real: 4, new: 5, real_made: 'stone' }, 'round setting along the outer front'), 0, 'A-111：一排小钻差一颗')
  assert.equal(pair('count', { answer: 'different', real: 4, new: 5, real_made: 'stone' }, 'petal of the flower'), 1, '40fb78：四瓣变五瓣')
  assert.equal(pair('count', { answer: 'different', real: 2, new: 3, real_made: 'metal' }, 'ribbon tail below the knot'), 1, 'A-172：两条飘带变三条')
  assert.equal(pair('count', { answer: 'different', real: 3, new: 1, real_made: 'outline' }, 'open star along the front'), 1, 'A-280：三颗星剩一颗')
  assert.deepEqual([pair('count', { answer: 'hidden', real: 3, new: 1 }), pair('count', { answer: 'different', real: 4, new: 4 }), pair('count', { real: 4, new: 5 })], [0, 0, undefined], '没答全不能当合格')
  // 比例：A-67、A-111 用尺量，差 2～7 个百分点；顶端被耳垂、手指挡住的不算
  const share = (real: number, now: number, full = true) => facts.viralPairFaults({ parts: [], drop: { real: [[0, 500], [real, 500], [1000, 500]], new: [[0, 500], [now, 500], [1000, 500]], full } }, [], true, [1, 1], 'earring')!.share
  assert.deepEqual([share(770, 710), share(720, 710), share(750, 560), share(750, 560, false)], [false, false, true, false])

  // ---- A-111：一排小钻都在，只是高低不明显，不算；A-36 单独一颗大钻没了照样算
  const stands = (what: string, seen: string) => facts.parseViralShapes({ tiles: [], standouts: [{ what, seen, shape: 'different' }], build: ['connection', 'place', 'thickness', 'outline', 'added', 'proportion'].map((point) => ({ what: point, real: 'a', seen: 'a', shape: 'same' })) }, [])!.standouts.length
  assert.deepEqual([
    stands('Three round front stones sit higher than the smaller rectangular stones between them.', 'Front stones form a nearly uniform row.'),
    stands('Three round stones on the hoop front rise above two smaller rectangular stones.', 'Front stones look uniformly round and raised.'),
    stands('One round center stone in raised claws towers over the smaller surrounding stones', 'No distinct raised stone among the sparkles'),
    stands('Three round stones rise above the rest', 'Only two stones in an even row'),
  ], [0, 0, 1, 1])

  // ---- 真的走流程
  let answer: (prompt: string, model: string) => unknown = () => ({})
  const asked: Array<{ prompt: string; model: string; images: number }> = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(chunk)).on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const parts: any[] = body.messages.at(-1).content
      const prompt = parts.flatMap((part) => (part.text ? [part.text] : [])).join('\n')
      asked.push({ prompt, model: body.model, images: parts.filter((part) => part.image_url).length })
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer(prompt, body.model)) } }] }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  cloneRepo.getCredentials = async () => ({ grsaiApiKey: 'test', grsaiHost: host }) as never
  const still = join(root, 'still.png')
  await sharp({ create: { width: 1080, height: 1920, channels: 3, background: '#c8aa9b' } }).composite([{ input: jewel, left: 440, top: 800 }]).png().toFile(still)
  const photo = join(root, 'photo.png')
  await sharp(flat).toFile(photo)
  const clip = join(root, 'clip.mp4')
  await runFfmpeg({ args: ['-y', '-loglevel', 'error', '-loop', '1', '-t', '3', '-r', '15', '-i', still, '-vf', 'scale=720:1280', '-pix_fmt', 'yuv420p', clip] })
  assert.deepEqual([await isBlankImage(still), await isBlankImage(join(root, 'none.png'))], [false, true])

  // 说全黑：换一家再问；还说全黑就是没人答，不是变款
  const target = { kind: 'grsai', baseUrl: `${host}/v1`, apiKey: 'k', model: 'main' } as never
  const compare = () => (asked.length = 0, compareWithReference(target, { id: `c${Math.random()}`, productId: 'p', filePath: clip, durationSec: 3, refImagePath: still }, photo, false, undefined, { frames: 5 }, 'earring', { ...(target as object), model: 'backup' } as never))
  const black = { same: false, broken: false, first_bad_frame: 1, confidence: 1, reason: '第一帧画面全黑，视频损坏。' }
  answer = (_, model) => (model === 'backup' ? { same: true, broken: false, first_bad_frame: 0, confidence: 1, reason: '一致' } : black)
  assert.equal((await compare())!.same, true)
  answer = () => black
  assert.equal(await compare(), null)
  answer = () => ({ ...black, reason: '四瓣花变成了五瓣' })
  assert.equal((await compare())!.same, false, '真变款照样拦')

  // 首图、视频：数错的靠并排确认放行，真不同的照样拦
  const star = [{ part: 'round setting along the outer front', count: 4, made: 'stone' as const }, { part: 'curved front band of the hoop', count: 1, made: 'pave' as const }]
  const kit = { images: [photo, photo], design: 'hoop', facts: star }
  const shot = { id: 's1', startSec: 0, endSec: 2, frameSec: 1, action: 'tray' as const, setup: 1, framing: 'hoops on a card', motion: '', faceVisible: false }
  const build = ['connection', 'place', 'thickness', 'outline', 'added', 'proportion', 'closing'].map((what) => ({ what, real: 'a', seen: 'a', shape: 'same' }))
  let band = 'metal'
  let confirm: 'same' | 'different' | '' = 'same'
  let design: object = { same: true, reason: 'ok' }
  let doubt = true
  let rings = ['good', 'good']
  let held = ['yes', 'yes']
  let turns: Record<number, string> = {}
  let plain = 8
  const reply = (prompt: string): unknown => {
    if (isPair(prompt)) return confirm ? { parts: [1, 2].map((n) => ({ n, answer: confirm, real: 1, new: 1, real_made: 'pave', new_made: confirm === 'same' ? 'pave' : 'metal' })) } : {}
    if (/sometimes wrong, said/.test(prompt)) return { real: 'one bare star, one with a stone', photo: 'the same', different: doubt }
    if (/Look only at the RING/.test(prompt)) return { earrings: rings.map((ring) => ({ ring })) }
    if (/show twelve moments/.test(prompt)) return { real: '', tiles: Array.from({ length: 12 }, (_, i) => ({ n: i + 1, ring: turns[i + 1] ?? 'good' })) }
    if (/An inspector says that in image 3 or 4/.test(prompt)) return { seen: '', fault: plain ? 'spike' : 'none', plain }
    if (/"banned"/.test(prompt)) return { banned: [] }
    if (/Expected in Image 1/.test(prompt)) return { earrings: 2, ok: true, reason: 'ok', fault: 'none', box: [400, 400, 600, 540] }
    if (/enlarged cut-out/.test(prompt)) return design
    if (/STANDOUTS: on the real picture/.test(prompt)) return { tiles: [], standouts: [], build }
    if (/^Close-up of/.test(prompt)) return { parts: [{ n: 1, clear: true, count: 4, made: 'stone' }, { n: 2, clear: true, count: 1, made: band }], extra: [] }
    if (/could they really stay like this under gravity/.test(prompt)) return { earrings: held.map((one) => ({ held: one })) }
    if (/^Count the earrings/.test(prompt)) return { where: [], count: 2 }
    return { same: true, broken: false, first_bad_frame: 0, confidence: 1, reason: '一致' }
  }
  answer = reply
  const image = () => (asked.length = 0, viralEngine.checkImage({ shot, kit, imagePath: still }))
  assert.equal((await image()).ok, true)
  assert.match(asked.find((item) => /Expected in Image 1/.test(item.prompt))!.prompt, /hoops on a card/)
  held = ['yes', 'no']
  const floating = await image()
  assert.ok(!floating.ok && /nothing holding it/.test(floating.reason), '没东西夹住的立着：打回')
  held = ['unclear']
  assert.equal((await image()).ok, true)
  held = ['yes', 'yes']
  rings = ['good', 'double']
  assert.match((await image()).reason, /one single band, not two rings/, '别的都说一样，圈画成双层也要打回')
  rings = []
  assert.deepEqual([(await image()).ok, (await image()).noAnswer], [false, true], '圈没人答，不能当合格')
  rings = ['good', 'good']
  confirm = 'different'
  assert.match((await image()).reason, /curved front band/)
  confirm = ''
  assert.deepEqual([(await image()).ok, (await image()).noAnswer], [false, true], '没人确认：不能当合格，也不能当变款')
  band = 'pave'
  // D-15：只有笼统那一眼说不像
  design = { same: false, kind: 'motif', reason: 'two stars with pave accents instead of one' }
  doubt = false
  assert.equal((await image()).ok, true)
  doubt = true
  assert.match((await image()).reason, /two stars with pave/)

  const video = () => (asked.length = 0, viralEngine.checkVideo({ jobId: 'j', productId: 'p', videoPath: clip, imagePath: still, kit, action: 'tray', needSec: 2.4, box: [400, 400, 600, 540] }))
  band = 'metal'
  confirm = 'same'
  assert.equal((await video())!.same, true)
  assert.ok(asked.filter(({ prompt }) => isPair(prompt)).length <= 3 && asked.filter(({ prompt }) => /^Close-up of/.test(prompt)).length <= 8, '每张只数一遍，可疑的最多并排看三张')
  // 圈动着动着冒出一根针（12-25 十六条坏的漏了十三条）：两格以上、放大复核也说有，才打回，前面好的一段留着
  turns = { 6: 'wire', 7: 'wire', 8: 'wire' }
  const spiked = (await video())!
  assert.equal(spiked.same, false)
  assert.match(spiked.reason, /多余的针或铁丝/)
  assert.ok(spiked.goodUntilSec! > 0.6 && spiked.goodUntilSec! < 1.6, '第 5 格之前是好的')
  plain = 0
  assert.equal((await video())!.same, true, '放大看是真货本来就有的耳针，放行')
  plain = 5
  assert.equal((await video())!.same, true, '买家看不出来的不算')
  plain = 8
  turns = { 6: 'wire' }
  assert.equal((await video())!.same, true, '只有一格的不算')
  turns = { 6: 'number', 7: 'number' }
  assert.equal((await video())!.same, true, '放大后另一只在画面外，不算少一只')
  turns = {}
  confirm = 'different'
  assert.match((await video())!.reason, /本来是镶满小钻，变成了光面金属/)
  confirm = ''
  assert.equal(await video(), null)

  // A-286：两遍都说指甲油变了，另一家对着画面看说没变
  let nails = false
  answer = (prompt) => (/Another inspector, who is often wrong/.test(prompt) ? { frames_show: 'same nude polish, closer', real: nails } : /"nails":\{"seen"/.test(prompt) ? { ok: false, problems: [{ shot: 's1', kind: 'person', text: '指甲油颜色在视频中途发生了明显变化' }] } : /Look only at the necklace/.test(prompt) ? { left: { in_view: false, count: 0 }, right: { in_view: false, count: 0 } } : { answer: 'same' })
  const final = () => viralEngine.checkFinal({ videoPath: clip, shots: [{ id: 's1', from: 0, to: 3 }], workDir: join(root, 'final') })
  assert.deepEqual(await final(), [])
  nails = true
  assert.equal((await final()).length, 1, '真的变了照样指出来')
  server.close()
  server.closeAllConnections()
  console.log('viral-shoot-misjudge smoke OK')
}

main().then(() => { try { rmSync(root, { recursive: true, force: true }) } catch { /* Windows 上文件还占着 */ } process.exit(0) }, (error) => { console.error(error); process.exit(1) })
