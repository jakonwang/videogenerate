/** 平台加的四角星水印、戴着的小圈裁近、细画金属的新说明。跑：npx tsx test/viral-shoot-watermark.smoke.ts */
import assert from 'node:assert/strict'
import { closerView } from '../src/main/modules/viral-shoot/metalDetail'
import { isStarMark, starIn } from '../src/main/modules/viral-shoot/watermark'
import { parseMetalSurface, viralMetalPrompt } from '../src/shared/viralShoot'

const SIZE = 80
/** 一帧底色，再盖上（或不盖）半透明的星 */
const frame = (ground: (x: number, y: number) => number, veil: number) => Uint8Array.from({ length: SIZE * SIZE }, (_, i) => {
  const [x, y] = [i % SIZE, Math.floor(i / SIZE)]
  const [dx, dy] = [24 - Math.abs(x - 40), 24 - Math.abs(y - 40)]
  const star = dx >= 0 && dy >= 0 && Math.hypot(dx, dy) >= 24
  const base = ground(x, y)
  return star ? base + (255 - base) * veil : base
})
const film = (ground: (x: number, y: number, no: number) => number, veil: number) => Array.from({ length: 12 }, (_, no) => frame((x, y) => ground(x, y, no), veil))

// ---- 水印：黑底、皮肤、后面有东西在动，都认得出
assert.ok(isStarMark(starIn(film(() => 15, 0.4))))
assert.ok(isStarMark(starIn(film(() => 190, 0.25))))
assert.ok(isStarMark(starIn(film((x, y, no) => (x + y < 40 + no * 6 ? 180 : 20), 0.35))))
// 没有水印的：纯色、边缘、纹理、虚化的光斑
assert.ok(!isStarMark(starIn(film(() => 90, 0))))
assert.ok(!isStarMark(starIn(film((x) => (x < 40 ? 30 : 220), 0))))
assert.ok(!isStarMark(starIn(film((x, y) => 110 + 80 * Math.sin(x * 0.7) * Math.cos(y * 0.6), 0))))
assert.ok(!isStarMark(starIn(film((x, y) => 20 + 220 * Math.exp(-(Math.hypot(x - 40, y - 40) ** 2) / 500), 0))))
assert.ok(!isStarMark(starIn([])))

// ---- 裁近：小的裁，够大的不裁，整块在画面里，比例不变
const near = closerView([380, 400, 440, 470], 1080, 1920)!
assert.ok(near && near.area.left >= 0 && near.area.top >= 0 && near.area.left + near.area.width <= 1080 && near.area.top + near.area.height <= 1920)
assert.ok(Math.abs(near.area.width / near.area.height - 1080 / 1920) < 0.002)
assert.ok(near.box[2] - near.box[0] > 60 && near.area.width >= 1080 / 1.5 - 1, '放大了，但最多 1.5 倍')
assert.equal(closerView([300, 400, 480, 500], 1080, 1920), null)
const corner = closerView([0, 0, 40, 30], 1080, 1920)!
assert.ok(corner.area.top === 0 && corner.area.left >= 0 && corner.box[0] >= -1, '贴着边的也不裁掉')

// ---- 大主钻占多宽、锤纹、数好的零件
const words = { material: 'silver', texture: 'a star', closing: 'c', band: 'b' }
const side = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })
const surface = parseMetalSurface({ ...words, main: { stone: side(300, 300, 500, 500), motif: side(200, 200, 600, 600) } })!
assert.equal(surface.mainStone, 50)
assert.equal(parseMetalSurface({ ...words, main: null })!.mainStone, undefined)
assert.equal(parseMetalSurface({ ...words, main: { stone: side(700, 700, 900, 900), motif: side(200, 200, 600, 600) } })!.mainStone, undefined, '框不在花样里的不要')
const ask = (design: string, facts?: Parameters<typeof viralMetalPrompt>[0]['facts'], metal = surface) => viralMetalPrompt({ design, surface: metal, worn: true, pieces: 1, ring: true, facts })
assert.match(ask('A star hoop with a big stone'), /its width is 50%/)
const plain = parseMetalSurface({ ...words, texture: 'hammered facets' })!
assert.match(ask('A hammered hoop without stones.', undefined, plain), /no rounded pebbles/)
assert.ok(!/THE BIG STONE|no rounded pebbles/.test(ask('A hoop with five stones', undefined, parseMetalSurface(words)!)))
assert.ok(!/no rounded pebbles/.test(ask('A hoop with five stones', undefined, plain)), '有钻的不写')
assert.match(ask('D', [{ part: 'large round accent', count: 3, made: 'stone' }, { part: 'small round accent', count: 2, made: 'stone' }]), /COUNTED[^\n]*3[^\n]*2/)
console.log('ok')
