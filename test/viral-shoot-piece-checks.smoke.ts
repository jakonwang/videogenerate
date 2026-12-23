/**
 * 戒指手链的拍法和核对、首饰看不看得清、照手指估大小。例子都是 2026-12-23 真出过的问题。
 * 看图模型是本机假的，不产生费用。运行：npx tsx test/viral-shoot-piece-checks.smoke.ts
 */
import { isPair, pairDiffers } from './viral-shoot-pair-fake'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-piece-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

async function main() {
  const shared = await import('../src/shared/viralShoot')
  const facts = await import('../src/shared/viralFacts')

  // ---- 套上、扣上、摘下的句子去掉；拨一拨、放下、拿起来的留着
  const motionOf = (motion: string, kind: 'ring' | 'bracelet' | 'necklace' | 'earring' = 'ring') => shared.normalizeViralCard({ shots: [{ startSec: 0, endSec: 4, action: 'touch', setup: 1, motion }] }, 4, kind)!.shots[0]!.motion
  const good = 'The hand turns slowly left and right.'
  for (const bad of [
    'She slides the ring onto her finger.', 'The fingers push the silver ring down her ring finger.', 'She puts it on.', 'She puts on the ring.', 'The left hand takes the ring off.', 'She takes off the bracelet.',
    'The hand fastens the bracelet around the wrist.', 'She closes the small clasp.', 'She pulls the bracelet off her wrist.', 'She wraps the chain around her wrist.', 'She removes the ring.', 'The finger slides into the ring.', 'She slips one ring off and holds it up.',
  ]) assert.equal(motionOf(`${bad} ${good}`), good, bad)
  for (const fine of [
    'The fingertip slides along the chain.', 'She puts her other hand on her wrist.', 'She places the bracelet on the table.', 'The ring finger lifts a little.', 'She takes the ring from the box.', 'The fingertip taps the clasp.',
    'The hand moves it down slowly toward the phone.', 'A finger slides the pendant along the chain.', 'The thumb rolls the ring a little.',
  ]) assert.equal(motionOf(`${fine} ${good}`), `${fine} ${good}`, fine)
  assert.equal(motionOf('She puts on the earring.', 'earring'), 'She puts on the earring.', '耳环照旧')

  // ---- 数量差：只对戒指更严
  const count = (want: number, got: number, kind: 'ring' | 'bracelet') => facts.viralLookDiffs({ parts: [{ clear: true, count: got, made: 'stone' }], extra: [] }, [{ part: 'stone around the centre', count: want, made: 'stone' }], undefined, kind).length
  assert.deepEqual([count(8, 7, 'ring'), count(8, 6, 'ring'), count(8, 10, 'ring'), count(12, 10, 'ring'), count(12, 9, 'ring'), count(4, 5, 'ring')], [0, 1, 1, 0, 1, 1])
  assert.deepEqual([count(8, 6, 'bracelet'), count(12, 9, 'bracelet')], [0, 0], '别的品类照旧')
  const off = (count_difference: number, kind: 'ring' | 'bracelet') => shared.viralDesignVerdict({ visible: true, same: false, kind: 'stone_count', count_difference }, kind)!.ok
  assert.deepEqual([off(1, 'ring'), off(2, 'ring'), off(2, 'bracelet')], [true, false, true])

  // ---- 镶满小钻还是光面（A-105）
  const made = (want: 'pave' | 'metal' | 'stone', got: string) => facts.viralLookDiffs(facts.parseViralLook({ parts: [{ n: 1, clear: true, count: 1, made: got }], extra: [] }, [{ part: 'front of the hoop', count: 1, made: want }])!, [{ part: 'front of the hoop', count: 1, made: want }]).map((diff) => diff.text)
  assert.match(made('pave', 'metal')[0]!, /本来是镶满小钻，变成了光面金属/)
  assert.match(made('metal', 'pave')[0]!, /本来是光面金属，变成了镶满小钻/)
  assert.deepEqual([made('pave', 'stone'), made('pave', 'pave'), made('pave', 'other')], [[], [], []], '小钻和水钻混着叫、说不准的不算')
  assert.match(facts.viralFactsPrompt(), /largest hoop, band or bar surface/)

  // ---- 照手指估：抬高后放行的上限不超过量出来的，量得离谱不信
  assert.equal(shared.viralHandTarget(10, 24), 15)
  assert.equal(shared.viralHandTarget(10, 28), 17.5)
  assert.equal(shared.viralHandTarget(18, 20), 18, '差不多就不动')
  assert.equal(shared.viralHandTarget(18, 12), 12, '量出来更小就听小的')
  assert.deepEqual([shared.viralHandTarget(10, 45), shared.viralHandTarget(18, 5), shared.viralHandTarget(12, undefined)], [10, 18, 12])
  for (let guess = 6; guess <= 30; guess += 1) for (let hand = 4; hand <= 100; hand += 1) {
    const target = shared.viralHandTarget(guess, hand)!
    assert.ok(target <= guess || target * shared.viralSizeTolerance('earring') <= hand + 0.1, `${guess} ${hand} ${target}`)
  }

  // ---- 真的走流程
  const sharp = (await import('sharp')).default
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const engine = await import('../src/main/modules/viral-shoot/engine')
  const asked: Array<{ prompt: string; image: Buffer }> = []
  let answer: (prompt: string) => unknown = () => ({})
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(chunk)).on('end', () => {
      const parts: any[] = JSON.parse(Buffer.concat(chunks).toString('utf8')).messages.at(-1).content
      const prompt = parts.flatMap((part) => (part.text ? [part.text] : [])).join('\n')
      if (/"banned"|STANDOUTS: on the real picture/.test(prompt)) return void res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(/"banned"/.test(prompt) ? { place: true, light: true, clutter: true, copy: false, same: [], banned: [] } : { tiles: [{ n: 1, shape: 'same' }], standouts: [], build: ['connection', 'place', 'thickness', 'outline', 'added', 'proportion'].map((what) => ({ what, shape: 'same' })) }) } }] }))
      asked.push({ prompt, image: Buffer.from(parts.find((part) => part.image_url)?.image_url.url.split(',')[1] ?? '', 'base64') })
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(isPair(prompt) ? pairDiffers : answer(prompt)) } }] }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cloneRepo.getCredentials = async () => ({ grsaiApiKey: 'test', grsaiHost: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }) as never

  // 中间红色主花，两侧各一颗蓝珠
  const strand = async (path: string, width: number, height: number, side: number) => {
    const dot = (background: string, x: number) => ({ input: { create: { width: 60, height: 60, channels: 3 as const, background } }, left: Math.round(x - 30), top: Math.round(height / 2 - 30) })
    await sharp({ create: { width, height, channels: 3, background: '#c8b4a0' } }).composite([dot('#ff0000', width / 2), dot('#0000ff', width / 2 - side), dot('#0000ff', width / 2 + side)]).png().toFile(path)
    return path
  }
  const blues = async (image: Buffer) => {
    const { data, info } = await sharp(image).raw().toBuffer({ resolveWithObject: true })
    let runs = 0
    let inside = false
    for (let x = 0; x < info.width; x += 1) {
      const at = ((info.height >> 1) * info.width + x) * 3
      const blue = data[at + 2]! > 180 && data[at]! < 90
      if (blue && !inside) runs += 1
      inside = blue
    }
    return runs
  }
  const centre = (width: number, height: number) => [500 - 30000 / width, 500 - 30000 / height, 500 + 30000 / width, 500 + 30000 / height]
  const photo = await strand(join(root, 'bracelet.png'), 1200, 1200, 300)
  const beads = [{ part: 'round bead beside the centre', count: 2, made: 'other' }]
  const look = { parts: [{ n: 1, clear: true, count: 2, made: 'other' }], extra: [] }
  const base = (prompt: string): unknown => {
    if (/tight box/.test(prompt)) return { box: centre(1200, 1200) }
    if (/that a shopper can count/.test(prompt)) return { facts: beads }
    if (/^Close-up of/.test(prompt)) return look
    if (/Describe it|describe jewelry|Describe ONE/i.test(prompt)) return { design: 'chain with one flower and two beads' }
    return {}
  }
  const looks = () => asked.filter((item) => /^Close-up of/.test(item.prompt))
  for (const kind of ['bracelet', 'anklet'] as const) {
    asked.length = 0
    answer = base
    const kit = await engine.viralEngine.productKit({ id: kind, name: 'C-24', type: kind, coverImagePath: photo, images: [], productAnalysis: {} } as never, join(root, kind), kind)
    assert.equal(kit.facts![0]!.count, 2)
    assert.equal(await blues(asked.find((item) => /that a shopper can count/.test(item.prompt))!.image), 2, '两侧的珠子也在图里')
    assert.deepEqual([kit.unclear, kit.tooSmall], [true, true], '主花只有 60 像素，看不清')

    const still = await strand(join(root, `${kind}-still.png`), 1080, 1920, 280)
    const shot = { id: 's1', startSec: 0, endSec: 2, frameSec: 1, action: 'worn' as const, setup: 1, framing: '', motion: '', faceVisible: false }
    asked.length = 0
    answer = (prompt) => (/^Close-up of/.test(prompt) ? { ...look, parts: [{ ...look.parts[0], count: 1 }] } : /enlarged cut-out/.test(prompt) ? { visible: true, same: true } : /from one end to the other/.test(prompt) ? { seen: true, ok: true } : { ok: true, reason: 'ok', box: centre(1080, 1920) })
    const verdict = await engine.viralEngine.checkImage({ shot, kit, imagePath: still, kind })
    assert.equal(await blues(looks()[0]!.image), 2)
    assert.equal(verdict.ok, false)
    assert.match(verdict.reason, /exactly 2; the picture shows 1/, '少画一侧的珠子要拦')
  }

  // 手链裁宽 7 倍；裁了还量不出就用整张图量的
  const held = await strand(join(root, 'held.png'), 1080, 1920, 280)
  let crops = 0
  answer = () => (crops++ ? { piece_px: 0, finger_width_px: 0 } : { piece_px: 100, finger_width_px: 100, box: centre(1080, 1920) })
  asked.length = 0
  assert.equal(await engine.looseMm(held, 'bracelet'), 16)
  assert.equal(await blues(asked[1]!.image), 0, '7 倍 = 420 像素，两侧 280 之外不在内')
  assert.ok((await sharp(asked[1]!.image).metadata()).width === 900)
  crops = 0
  assert.equal(await engine.looseMm(held, 'ring'), undefined, '别的品类照旧，量不出就是量不出')

  // 耳环捏在手上：估 10，照手指 24 → 画 15；没有手的只多问一次，大小不变
  const earring = async (id: string, hand: unknown, colour: string, px = 200) => {
    const path = join(root, `${id}.png`)
    await sharp({ create: { width: 1000, height: 1000, channels: 3, background: colour } }).png().toFile(path)
    asked.length = 0
    answer = (prompt) => {
      if (/loose earrings held in the hand/.test(prompt)) return hand
      if (/tight box/.test(prompt)) return { box: [400, 400, 450, 400 + px] }
      if (/^Measure this photo/.test(prompt)) return { earring: null, ear: null, fingers: [] }
      if (/classify it/.test(prompt)) return { style: 'unknown', statedMm: null }
      return /that a shopper can count/.test(prompt) ? { facts: [{ part: 'front of the hoop', count: 1, made: 'pave' }] } : /^Close-up of/.test(prompt) ? { parts: [{ n: 1, clear: true, count: 1, made: 'pave' }], drop: null, extra: [] } : { design: 'small hoop' }
    }
    const kit = await engine.viralEngine.productKit({ id, name: id, type: 'earring', coverImagePath: path, images: [], productAnalysis: { sizeScale: 'approximately around 1 cm by visual estimate' } } as never, join(root, id))
    return { kit, hands: asked.filter((item) => /loose earrings held/.test(item.prompt)).length }
  }
  const none = await earring('none', { earring_px: 0, finger_width_px: 0, box: null }, '#222222')
  assert.equal(none.hands, 1, '没有手只问一次')
  const inHand = await earring('in-hand', { earring_px: 150, finger_width_px: 100, box: [400, 400, 480, 540] }, '#554433')
  assert.deepEqual([inHand.hands, inHand.kit.mmSure], [3, undefined])
  assert.equal(inHand.kit.mm, shared.viralHandTarget(none.kit.mm, 24))
  assert.ok(inHand.kit.mm! > none.kit.mm!)
  assert.deepEqual(inHand.kit.facts, [{ part: 'front of the hoop', count: 1, made: 'pave' }])
  assert.deepEqual([inHand.kit.unclear, (await earring('tiny', {}, '#998877', 55)).kit.unclear], [undefined, true], '800 像素的大图里耳环只有 55 像素也要提醒')
  const small = async (id: string, px: number) => { const { unclear, tooSmall } = (await earring(id, {}, `#99${px}77`, px)).kit; return [unclear, tooSmall] }
  assert.deepEqual([await small('p55', 55), await small('p84', 84)], [[true, true], [true, undefined]], '不到 80 像素才停，80 出头只提醒')
  server.close()
  // D-16：吊坠上方的空心星在 y=560 左右，要裁得进去；不出画面外
  const neck = engine.countArea([400, 380, 620, 640], 1080, 1920, 'necklace')!
  assert.ok(neck.top <= 480 && neck.top + neck.height >= 640 * 1.92, JSON.stringify(neck))
  assert.ok(neck.left >= 0 && neck.left + neck.width <= 1080)
  assert.equal(engine.countArea([10, 10, 100, 100], 1080, 1920, 'necklace')!.top, 0)
  // D-16：吊坠上方的空心小星、小花也要截进列清单的图里
  const listed = engine.necklaceArea([430, 590, 545, 855], 1254, 1254)!
  assert.ok(listed.top < 1254 * 0.48 && listed.top + listed.height > 1254 * 0.86 && listed.left < 1254 * 0.43 && listed.left + listed.width > 1254 * 0.54)
  assert.equal(engine.necklaceArea(undefined, 1254, 1254), undefined)
  console.log('viral-shoot-piece-checks smoke OK', { 估: none.kit.mm, 照手指后: inHand.kit.mm })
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
