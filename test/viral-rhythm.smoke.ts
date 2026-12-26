import assert from 'node:assert/strict'
import { stockCaptionOff, stockCard, stockNoOpening, stockPoseGroup, withoutRepeats, stockShots, pickStock, planStockRefill, STOCK_MAX_SHOTS, type ViralStockImage } from '../src/shared/viralImageStock'
import { outfitChoices, STOCK_OUTFITS, varyLook } from '../src/main/modules/viral-shoot/stockLook'
import { MAX_ONE_TAKE_SEC, viralFilms, type ViralShot, type ViralShotAction } from '../src/shared/viralShoot'

const shot = (setup: number, action: ViralShotAction, startSec: number, endSec: number, over: Partial<ViralShot> = {}): ViralShot => ({ id: `o${startSec}`, setup, action, startSec, endSec, frameSec: startSec, framing: `f${setup}`, motion: `m${startSec}`, faceVisible: false, ...over })
const len = (one: ViralShot) => Number((one.endSec - one.startSec).toFixed(2))
const total = (shots: ViralShot[]) => shots.reduce((sum, one) => sum + one.endSec - one.startSec, 0)
let no = 0
const image = (shots: ViralShot[] | undefined, over: Partial<ViralStockImage> = {}): ViralStockImage => ({
  id: `i${++no}`, groupId: 'g', batchId: 'b', createdAt: no, productId: 'p', productName: 'p', kind: 'earring', pose: 'worn', distance: 'mid', scene: `s${no}`, outfit: '', light: '',
  shot: shots?.[0] ?? shot(1, 'worn', 0, 3), ...(shots ? { shots } : {}), card: { suitable: true, reason: '', summary: '', person: '', room: '', captions: [] }, status: 'ready', ...over,
})
/** 照入库的写法：一个画面一张图 */
const imagesOf = (shots: ViralShot[]) => [...new Set(shots.map((one) => one.setup))].map((setup) => image(shots.filter((one) => one.setup === setup), setup === shots[0]!.setup ? { opening: true } : {}))

// ---- 留哪些画面：开头 1 秒也必留；来回切的每一段都在；先要不一样的
assert.equal(STOCK_MAX_SHOTS, 3)
const reel = [shot(1, 'hold', 0, 1), shot(2, 'worn', 1, 4), shot(1, 'hold', 4, 5), shot(3, 'worn', 5, 7.5), shot(4, 'tray', 7.5, 8.5), shot(2, 'touch', 8.5, 10)]
const kept = stockShots(reel)
assert.deepEqual(kept.map((one) => [one.setup, one.startSec, one.action]), [[1, 0, 'hold'], [2, 1, 'worn'], [1, 4, 'hold'], [4, 7.5, 'tray'], [2, 8.5, 'worn']], '和画面 2 一样的画面 3 让给托盘；画面 2 两段一种拍法')
assert.deepEqual(stockShots(reel, 1).map((one) => one.setup), [1, 1])
assert.deepEqual(stockShots([shot(1, 'puton', 0, 2), shot(1, 'worn', 2, 6), shot(2, 'worn', 6, 9)]).map((one) => one.action), ['puton', 'worn'], '「戴上」只演一次')
assert.deepEqual(stockShots([]), [])

// ---- 拼片：原顺序来回切、长短比例照原片；几段合着从一条视频里剪
const card = stockCard(imagesOf(kept))
assert.deepEqual(card.shots.map((one) => one.setup), [1, 2, 1, 3, 2])
assert.deepEqual(card.shots.map(len), [1, 3, 1, 1, 1.5], '6～15 秒之内的一秒不改')
assert.deepEqual(card.shots.map((one) => one.id), ['s1', 's2', 's3', 's4', 's5'])
assert.equal(viralFilms(card.shots).length, 3)
// 存进图库的顺序不是原片顺序（先画戴着的那张），拼出来还是照原片
const [a, b, c] = imagesOf(kept)
const mixed = stockCard([b!, a!, c!])
assert.deepEqual(mixed.shots.map((one) => one.setup), [2, 1, 2, 3, 1])
assert.equal(mixed.shots[0]!.action, 'hold')
// 太长太短按比例缩放
const long = stockCard(imagesOf([shot(1, 'hold', 0, 4), shot(2, 'worn', 4, 16), shot(1, 'hold', 16, 20), shot(3, 'tray', 20, 30)]))
assert.deepEqual(long.shots.map(len), [2, 6, 2, 5])
const brief = stockCard(imagesOf([shot(1, 'hold', 0, 1), shot(2, 'worn', 1, 3)]))
assert.deepEqual(brief.shots.map(len), [2, 4])
// 中间那张没过：两头是同一个画面就接成一段
assert.deepEqual(stockCard([a!]).shots.map((one) => [one.setup, len(one)]), [[1, 6]])
// 随便什么长短，都不超过 3 条视频、一条不超过能拍的长度、一段不短于 0.6 秒、总长 6～15 秒
let state = 7
const random = () => (state = (state * 48271) % 2147483647) / 2147483647
for (let i = 0; i < 3000; i += 1) {
  let at = 0
  const actions: ViralShotAction[] = ['hold', 'worn', 'tray', 'touch', 'puton', 'pair']
  const shots = Array.from({ length: 1 + Math.floor(random() * 8) }, () => shot(1 + Math.floor(random() * 4), actions[Math.floor(random() * 6)]!, at, (at += random() < 0.2 ? 12 * random() + 1 : 1 + 2 * random())))
  const made = stockCard(imagesOf(stockShots(shots))).shots
  const films = viralFilms(made)
  assert.equal(films.length, new Set(made.map((one) => one.setup)).size, JSON.stringify(made))
  assert.ok(films.length <= 3 && films.every((film) => total([film.shot]) <= MAX_ONE_TAKE_SEC + 0.01), JSON.stringify(made.map(len)))
  assert.ok(made.every((one) => one.endSec - one.startSec >= 0.599) && total(made) <= 15.1 && total(made) >= 5.99, JSON.stringify(made.map(len)))
  assert.deepEqual([made[0]!.action, made[0]!.startSec], [shots[0]!.action, 0], '开头就是原片开头')
}
// 老图只有一段：照老办法
assert.deepEqual(stockCard([image(undefined), image(undefined)]).shots.map((one) => [one.setup, len(one)]), [[1, 3], [2, 3]])
assert.equal(stockCard([a!, image(undefined)]).shots.length, 2)

// ---- 开头缺了的排最后：有别的先用别的，没有别的照样拍，也算有货
const lost = [image([shot(2, 'worn', 1, 4)], { groupId: 'lost', pose: 'tray' })]
const whole = [image([shot(1, 'hold', 0, 1)], { groupId: 'whole', opening: true })]
const older = [image(undefined, { groupId: 'older', outfit: 'x' })]
assert.deepEqual([lost, whole, older].map(stockNoOpening), [true, false, false])
const now = 1_000_000_000_000
const pick = (images: ViralStockImage[]) => { const got = pickStock(images, { productId: 'p', now, dailyCount: 5 }); assert.ok('images' in got); return got.images[0]!.groupId }
assert.equal(pick([...lost, ...whole]), 'whole')
assert.equal(pick([...lost, ...older]), 'older')
assert.equal(pick(lost), 'lost')
const usedToday = image([shot(1, 'worn', 0, 3)], { groupId: 'u', status: 'used', takenAt: now, pose: 'worn' })
assert.equal(pick([...lost, ...whole, usedToday]), 'whole', '摆法今天用得多，也先用有开头的')
assert.equal(planStockRefill([...lost, ...whole], [{ productId: 'p', perDay: 1 }], { now })[0]!.have, 2)

// ---- 字幕说的动作片里要有
const worn = [shot(1, 'worn', 0, 3)]
const held = [shot(1, 'hold', 0, 3)]
const tray = [shot(1, 'tray', 0, 3)]
assert.ok(stockCaptionOff('Xòe tay, thấy sao lấp lánh ✨', worn, 'earring'))
assert.ok(stockCaptionOff('Xòe tay, thấy sao'.normalize('NFD'), worn))
assert.ok(!stockCaptionOff('Xòe tay, thấy sao', [...worn, ...held], 'earring'))
assert.ok(!stockCaptionOff('Xòe tay, thấy sao', worn, 'ring'))
assert.ok(stockCaptionOff('Nghiêng đầu một cái, lấp lánh ghê', tray))
assert.ok(!stockCaptionOff('Nghiêng đầu một cái, lấp lánh ghê', worn))
for (const line of ['Nghiêng tay một chút, lấp lánh', 'Xoay cổ tay là thấy', 'Tilt your wrist', 'พลิกมือดูสิ']) assert.ok(stockCaptionOff(line, worn, 'earring') && !stockCaptionOff(line, held, 'earring') && !stockCaptionOff(line, worn, 'bracelet'), line)
assert.ok(stockCaptionOff('Mở hộp là mê', worn) && !stockCaptionOff('Mở hộp là mê', tray))
for (const line of ['Đeo lên là muốn ngắm mãi', 'Một chút lấp lánh bên tai', 'Nghiêng một chút là thấy lấp lánh.', 'Ghé sát xem nè!']) for (const shots of [worn, held, tray]) assert.ok(!stockCaptionOff(line, shots), line)
for (const kind of ['phone_strap', 'other', 'bracelet'] as const) assert.ok(!stockCaptionOff('Cầm trên tay thích ghê', worn, kind), kind)
assert.ok(stockCaptionOff('Cầm trên tay thích ghê', worn, 'necklace'))

// ---- 参考是男生：只挑男生也能穿的；都穿过了也不给女装。女生照旧
const womens = /cardigan|blouse|pink|ribbed|lavender|sage|yellow/
for (const outfits of [[], [...STOCK_OUTFITS], STOCK_OUTFITS.filter((name) => !womens.test(name))]) {
  const list = outfitChoices(outfits, true)
  assert.ok(list.length === 5 && list.every((name) => !womens.test(name)), list.join())
}
assert.ok(outfitChoices([]).some((name) => womens.test(name)))
for (const presenter of ['man', undefined] as const) {
  let asked = ''
  void varyLook({ card: { ...(a!.card as object), shots: [], person: 'a person', room: 'a room', ...(presenter ? { presenter } : {}) } as never, kind: 'earring', combos: [], outfits: [] }, async (_system, prompt) => { asked ||= prompt; return '' })
  assert.equal(womens.test(asked), !presenter)
}
assert.deepEqual((['touch', 'worn', 'turn', 'puton', 'compare', 'tray', 'pair', 'hold', 'rest'] as const).map(stockPoseGroup), ['worn', 'worn', 'worn', 'worn', 'both', 'box', 'hand', 'hand', 'hand'])

// ---- 换过动作以后和别的画面几乎一样（A-291）：去掉，时长给前面那个画面
const far = { closePct: 17 }
const bow = [shot(1, 'touch', 0, 1, far), shot(1, 'touch', 1, 2.9, far), shot(2, 'turn', 2.9, 3.9, far), shot(3, 'worn', 3.9, 7.3, { closePct: 11, calm: true })]
assert.deepEqual(withoutRepeats(bow).map((one) => [one.setup, len(one)]), [[1, 1], [1, 1.9], [2, 4.4]])
assert.equal(total(withoutRepeats(bow)).toFixed(3), total(bow).toFixed(3))
const near = bow.map((one) => (one.setup === 3 ? { ...one, closePct: 70 } : one))
assert.equal(withoutRepeats(near), near, '远近不同的留着')
const boxed = bow.map((one) => (one.setup === 3 ? { ...one, action: 'tray' as const } : one))
assert.equal(withoutRepeats(boxed), boxed, '摆法不同的留着')
const natural = bow.map((one) => ({ ...one, calm: undefined }))
assert.equal(withoutRepeats(natural), natural, '没换过动作的照原片')
const twice = [shot(1, 'hold', 0, 3), shot(2, 'worn', 3, 5, { calm: true }), shot(3, 'worn', 5, 8, { calm: true })]
assert.equal(new Set(withoutRepeats(twice).map((one) => one.setup)).size, 2, '两个换过的一样，留一个')
console.log('viral-rhythm smoke OK')
