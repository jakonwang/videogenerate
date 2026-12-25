/** 放大重画金属：框怎么裁、贴回去别的地方一个像素不动、画跑位的不贴。跑：npx tsx test/viral-shoot-metal.smoke.ts */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { cutMetal, metalArea, pasteMetal } from '../src/main/modules/viral-shoot/metalDetail'
import { isNightFlash, metalBoxPrompt, parseEachBox, viralEachBoxPrompt, METAL_SURFACE_PROMPT, parseMetalSurface, viralImagePrompt, viralMetalPrompt } from '../src/shared/viralShoot'
import { isOpenRing, parsePostOut } from '../src/shared/viralFacts'

const root = mkdtempSync(join(tmpdir(), 'metal-'))
const main = async () => {
  // ---- 写明是哪边；写乱的不算
  assert.deepEqual(parseEachBox({ boxes: [{ left: 10, top: 20, right: 300, bottom: 400 }] }), [[10, 20, 300, 400]])
  assert.equal(parseEachBox({ boxes: [{ left: 10, top: 500, right: 300, bottom: 400 }] }), null)
  assert.match(metalBoxPrompt() + viralEachBoxPrompt(), /"left":0,"top":0[\s\S]*"left":0,"top":0/)

  // ---- 裁哪里
  assert.equal(metalArea([], 1080, 1920), null)
  assert.equal(metalArea([[100, 100, 900, 700]], 1080, 1920), null, '本来就很大，不用放大')
  assert.ok(metalArea([[100, 100, 900, 700]], 1080, 1920, true), '圈底要盖住的，够大也要裁')
  const pair = metalArea([[300, 420, 400, 480], [500, 430, 600, 500]], 1080, 1920)!
  assert.ok(pair.left <= 324 && pair.left + pair.side >= 648 && pair.box.w > 300, '两只都在里面')
  const edge = metalArea([[0, 0, 80, 60]], 1080, 1920)!
  assert.deepEqual([edge.left, edge.top], [0, 0])

  // ---- 贴回去
  const [photo, crop, patch, done] = ['a.png', 'crop.jpg', 'patch.png', 'done.png'].map((name) => join(root, name)) as [string, string, string, string]
  const skin = { r: 210, g: 175, b: 160 }
  const metal = (background: string, size: number) => ({ input: { create: { width: size, height: size, channels: 3 as const, background } } })
  await sharp({ create: { width: 1080, height: 1920, channels: 3, background: skin } }).composite([{ ...metal('#777777', 100), left: 490, top: 910 }]).png().toFile(photo)
  const area = metalArea([[454, 474, 546, 526]], 1080, 1920)!
  await cutMetal(photo, area, crop)
  assert.deepEqual([(await sharp(crop).metadata()).width, (await sharp(crop).metadata()).height], [1024, 1024])
  const scale = 1024 / area.side
  await sharp(crop).composite([{ ...metal('#999999', Math.round(100 * scale)), left: Math.round((490 - area.left) * scale), top: Math.round((910 - area.top) * scale) }]).png().toFile(patch)
  assert.equal(await pasteMetal(photo, patch, area, done), true)
  const pixel = async (path: string, left: number, top: number) => [...(await sharp(path).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer())]
  assert.ok((await pixel(done, 540, 960))[0]! > 145, '金属换成重画的')
  for (const [x, y] of [[5, 5], [area.left + 4, area.top + 4], [1000, 1800]] as const) assert.deepEqual(await pixel(done, x, y), await pixel(photo, x, y), '别处不动')
  // 画偏了的不贴：会切掉一截
  await sharp(crop).composite([{ ...metal('#d2afa0', Math.round(130 * scale)), left: Math.round((475 - area.left) * scale), top: Math.round((895 - area.top) * scale) }, { ...metal('#999999', Math.round(100 * scale)), left: Math.round((550 - area.left) * scale), top: Math.round((910 - area.top) * scale) }]).png().toFile(patch)
  assert.equal(await pasteMetal(photo, patch, area, done), false, '往右画偏了 60 像素')
  // 平台把商品图、别的画面还回来：不贴
  await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#101010' } }).png().toFile(patch)
  assert.equal(await pasteMetal(photo, patch, area, done), false)

  // ---- 提示词
  const surface = parseMetalSurface({ material: 'opaque silver', texture: 'flat chips', closing: 'a straight post', band: 'one-fifth' })!
  assert.equal(parseMetalSurface({ material: 'x' }), null)
  const ask = (worn: boolean, ring = true) => viralMetalPrompt({ design: 'D', surface, worn, pieces: worn ? 1 : 2, ring })
  assert.ok(!ask(true).includes('a straight post'), '戴着的不写针：会画一根浮在耳垂外面')
  assert.ok(ask(false).includes('a straight post') && /real width and depth/.test(ask(false)) && !/real width and depth/.test(ask(false, false)))
  assert.ok(!ask(true).includes('\\n'))
  assert.ok(!/ONE MORE CHANGE/.test(ask(false)))
  assert.match(viralMetalPrompt({ design: 'D', surface, worn: false, pieces: 2, ring: true, cover: 'velvet' }), /covered by velvet/)
  assert.match(METAL_SURFACE_PROMPT, /"closing"/)

  assert.deepEqual(['It looks flash-like. The room behind is dim but readable.', 'Hard phone flash, the room behind is dark.'].map((light) => isNightFlash(light)), [false, true])
  // ---- 开口带直针的圈：戴着的针在耳洞里，放着的没人戴
  const card = { suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [] }
  const image = (action: string, design: string) => viralImagePrompt({ shot: { id: 's', startSec: 0, endSec: 3, frameSec: 1, action, setup: 1, framing: '', motion: '', faceVisible: true } as never, card: card as never, design, hasPose: false, hasMaster: false, productImages: 2 })
  const open = 'A straight, smooth post extends from one upper end of a single open hoop.'
  assert.match(image('worn', open), /hidden inside the lobe/)
  assert.match(image('tray', open), /matt ceramic dish/)
  for (const design of ['One smooth hinged hoop with a curved clasp.', 'A small flat bow stud.']) assert.ok(!/hidden inside the lobe|matt ceramic dish/.test(image('worn', design) + image('tray', design)), design)
  assert.deepEqual([isOpenRing(open), isOpenRing('A hinged hoop with a straight post that snaps shut.'), isOpenRing('A single open hoop, C-shaped.')], [true, false, false])
  assert.deepEqual([parsePostOut({ post: 'hidden' }), parsePostOut({ post: 'out' })?.length, parsePostOut({})], [[], 1, null])
  console.log('ok')
}
void main().finally(() => rmSync(root, { recursive: true, force: true })).catch((error) => { console.error(error); process.exit(1) })
