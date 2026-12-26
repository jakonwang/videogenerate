/** 画图和拍视频的提示词照原片来：远近、构图、动作、开头、男生 */
import assert from 'node:assert/strict'
import * as shared from '../src/shared/viralShoot'
import type { ViralShot, ViralShotCard } from '../src/shared/viralShoot'
import { MAN_PERSON, fitWearer } from '../src/shared/viralWearer'

const RING = 'One small hinged hoop of plain polished metal. Nothing dangles'
const DROP = 'One small hinged hoop. Two linked rings suspend one round stone below'
const shotOf = (change: Partial<ViralShot> = {}): ViralShot => ({ id: 's1', startSec: 0, endSec: 3, frameSec: 1, action: 'touch', setup: 1, framing: '', motion: '', faceVisible: true, ...change })
const card = { suitable: true, reason: '', summary: '', person: 'A 24-year-old Vietnamese woman', room: 'a bedroom', light: 'soft window light', shots: [], captions: [] } as ViralShotCard
const image = (shot: ViralShot, more: object = {}) => shared.viralImagePrompt({ shot, card, design: RING, mm: 12, hasPose: false, hasMaster: false, productImages: 1, kind: 'earring', ...more })
const video = (shot: ViralShot, design = RING) => shared.viralVideoPrompt({ shot, design, kind: 'earring' })

const half = shotOf({
  closePct: 19,
  framing: 'Vertical phone close-up from the side at ear level. The ear is near the middle, the cheek and half of the face are at the right edge, the neck and a covered shoulder below, and the small gold stud sits on the lobe. One hand with long pink nails enters from the lower left. The brand logo is on the wall.',
  motion: 'At 0.1s the hand rises from the lower left and sweeps the hair back behind the ear. At 1.4s the thumb and index finger pinch the earring and twist it. At 2.2s the hand drops out of the picture and the head tilts to the shoulder.',
})

// ---- 远近：原片大特写才拍大特写
const macro = image({ ...half, closePct: 60 })
assert.match(macro, /almost like a macro shot/)
const kept = image(half)
assert.doesNotMatch(kept, /macro shot|no eyes, no mouth, no shoulders/)
assert.match(kept, /half of the face are at the left edge/, '构图写进去了，左右跟着翻')
assert.match(kept, /covered shoulder/)
assert.match(kept, /One hand enters from the lower right/)
assert.match(kept, /NOT a picture of only an ear/)
assert.match(kept, /whole ear is about 40% of the picture height, not less/)
assert.doesNotMatch(kept, /gold stud|pink nails|the wall/i, '原片的首饰、指甲、品牌不带进来')
assert.deepEqual([12, 16, 26, 5].map((mm) => shared.minEarPercent(mm)), [40, 30, 22, 60])
assert.match(image({ ...half, closePct: 30 }, { mm: 26 }), /whole ear is about 30%/, '原片已经够近的，照原片')
assert.match(image(half, { retryReason: 'these small parts cannot be made out: star. Bring the phone closer so each one is large' }), /macro shot/, '看不清被打回的，重画时拉近')
assert.match(image(shotOf({ framing: 'Tight.' })), /macro shot/, '没量过远近的，照旧拍近')
// 能给原片那一帧看的：够近照它拍，太远只近一点
assert.match(image({ ...half, faceVisible: false }, { hasPose: true }), /only a little closer than there/)
assert.match(image({ ...half, faceVisible: false, closePct: 39 }, { hasPose: true, mm: 20 }), /framing to copy: same camera distance/)
assert.match(image({ ...half, faceVisible: false, closePct: 60 }, { hasPose: true }), /only for the light and the angle/)
// 换过动作的没有原片构图：几种轮着来
const swapped = Array.from({ length: 12 }, (_, i) => image(shotOf({ action: 'worn', calm: true, closePct: 24, startSec: i, endSec: i + 3, frameSec: i + 1 })))
assert.ok(new Set(swapped.map((text) => /Make a new vertical phone photo\. (.*)/.exec(text)![1])).size >= 3)

// ---- 动作：照原片，只去掉会捏、会挡、会转首饰的那句
const own = video(half)
assert.match(own, /hand rises from the lower right and sweeps the hair back/)
assert.match(own, /head tilts to the shoulder/)
assert.doesNotMatch(own, /pinch|twist it|flicks the lobe/)
assert.match(own, /never turns further toward the phone/, '防换脸的话还在')
assert.match(own, /same real object as in the photo in every frame/)
const risky = shotOf({ motion: 'The thumb and index finger pinch the earring and roll it from side to side for a while. The fingers cover the ear again and again.' })
assert.equal(shared.viralOwnMotion(risky), '')
const moves = Array.from({ length: 24 }, (_, i) => shared.safeWornMove({ ...risky, startSec: i, endSec: i + 3, frameSec: i + 1.5 }, RING))
assert.ok(new Set(moves).size >= 4, `安全动作要轮着来：${new Set(moves).size}`)
assert.ok(moves.filter((move) => /hair back/.test(move)).length < 12, '不能全是撩头发')
assert.equal(shared.safeWornMove(risky, RING), shared.safeWornMove({ ...risky }, RING), '同一个镜头每次一样')
for (const move of shared.SAFE_WORN_MOVES) {
  assert.doesNotMatch(move, /pinch|twist|roll|flick|cover/i)
  assert.match(video(shotOf({ motion: '' }), DROP), /nothing touches it/)
}
// ---- 画面里手在哪，跟着这个镜头的动作走，不再全是「手指停在耳垂下面」（12-26 合格 23 张 19 张同一个构图）
const starts = (action: 'worn' | 'touch' | 'turn', design = RING) => Array.from({ length: 24 }, (_, i) => {
  const shot = shotOf({ action, calm: true, startSec: i, endSec: i + 3, frameSec: i + 1 })
  const [text, move] = [image(shot, { design }), shared.safeWornMove(shot, design)]
  const none = /no hand and no phone is in the picture/.test(text)
  assert.equal(none, /^The phone itself moves/.test(move), move)
  assert.equal(none, !/hand model/.test(text), '没有手的不提手')
  if (/points at the earring/.test(move)) assert.match(text, /Only the index finger/)
  if (/behind the ear, smooths/.test(move)) assert.match(text, /holding it back; the lobe/)
  assert.doesNotMatch(text, /The fingertips of one hand are in the picture/)
  return /no hand and no phone|Only the index finger|One hand is behind|One hand is low in|One hand is low at|Only the fingertips of one/.exec(text)![0]
})
assert.equal(new Set(starts('worn')).size, 6)
assert.ok(!starts('touch').includes('no hand and no phone'), '碰耳朵的手要在')
assert.ok(new Set(starts('touch')).size >= 3 && new Set(starts('turn')).size === 3)
for (const design of ['A twisted open ring with a straight post', 'A plain bow stud']) starts('worn', design)
assert.match(image(shotOf({ action: 'puton' })), /about to fasten the earring/)
assert.match(image(shotOf({ action: 'puton', closePct: 19, framing: half.framing })), /the only hand in the picture/, '构图里写过手的，不再多写一只')
// 照原片动作的，手停在那个动作开始的地方
assert.match(image({ ...half, startSec: 5, endSec: 8 }), /exactly where this movement begins, at least two centimetres away from the earring: the hand rises from the lower right/i)
// 整条片子里的第几秒，不能照写
assert.doesNotMatch(video({ ...half, startSec: 11, endSec: 14, motion: 'From 11.3 to 11.6, the hand lifts toward the hair behind the ear. By 12.3, the whole hand sinks down out of the frame again.' }), /1[12]\.\d/)
// 原片没有手的，画面里也没有
const still = shotOf({ action: 'worn', closePct: 25, framing: 'Close-up from the side, the ear left of center, the cheek and neck in view. Neither hand enters the frame.', motion: 'The head tilts a little toward the shoulder, eases back, and the phone drifts to the left and comes closer.' })
assert.doesNotMatch(image(still), /fingertips of one hand|hand model/)
const nails = { ...card, person: 'A 24-year-old woman, fair skin, and slim hands. Her nails are glossy.', light: 'Soft lamp light. The fingertips are pink.' } as ViralShotCard
assert.doesNotMatch(image(still, { card: nails }), /slim hands|nails are|fingertips are/, '没有手的画面，人物和光线里也不提手')
assert.match(image(half, { card: nails }), /nails are glossy/)
// 两个人、照镜子拍的构图不照抄
assert.equal(shared.viralComposition({ ...half, framing: 'Two people lean shoulder to shoulder near the lens.' }), '')
// 手里拿一只的，手怎么拿还是写死的
assert.match(image({ ...half, action: 'pair', closePct: 30 }), /Exactly ONE earring/)

// ---- 开头那几秒
assert.match(image(half), /OPENING picture of the video.*sweeps the hair back/)
assert.match(own, /OPENING: .*In the very first second.*hand rises/)
assert.doesNotMatch(image({ ...half, startSec: 5, endSec: 8 }) + video({ ...half, startSec: 5, endSec: 8 }), /OPENING/)

// ---- 男生
assert.deepEqual([{ presenter: 'man' }, { presenter: 'boy' }, null].map(shared.parsePresenter), ['man', null, null])
const man = fitWearer('man', image(half, { card: { ...card, person: MAN_PERSON } }))
assert.match(man, /THE WEARER IS A MAN/)
assert.match(man, /short trimmed bare/)
assert.doesNotMatch(fitWearer('man', `${image(half, { card: { ...card, person: MAN_PERSON } })}${own}`, false), /\b(she|her|woman|girl)\b/i)

// ---- 只差一秒的第二个镜头不是开头
assert.deepEqual([0, 0.4, 0.5, 1].map((startSec) => shared.isOpeningShot({ ...half, startSec })), [true, true, false, false])

// ---- 不露脸的：默认构图、动作都不能带眼睛嘴巴，视频那边说了不能入画
for (let i = 0; i < 30; i += 1) {
  const text = image(shotOf({ faceVisible: false, action: 'worn', closePct: 20, startSec: i, endSec: i + 3, framing: 'Two people lean shoulder to shoulder near the lens.' }), { hasPose: true })
  assert.doesNotMatch(text, /corner of one eye|part of the face/)
}
const smiling = { ...half, faceVisible: false, motion: 'She smiles and looks down, then the head turns away and the hand sweeps the hair back over the shoulder.' }
assert.doesNotMatch(video(smiling), /smiles|looks down/)
assert.match(video(smiling), /head turns away and the hand sweeps the hair back/)
assert.match(video({ ...smiling, faceVisible: true }), /smiles and looks down/)
// 构图清空了，就不能再说「照上面写的」
const bare = image(shotOf({ action: 'pair', closePct: 30, framing: 'Thumb and index finger pinch both earrings.' }))
assert.doesNotMatch(bare, /described above/)
assert.match(bare, /fill about 45% of the picture height/)

// ---- 小而细的底线更高；大小只认真实尺寸，不写占画面宽几分之几
const BRAID = 'One small hinged hoop with a braided, textured face and two polished bow loops.'
const BOW = 'Two smooth oval bow loops project sideways past the band of a hinged hoop.'
assert.deepEqual([[RING, 13], [BRAID, 13], [BRAID, 26], [BOW, 13], [BOW, 22], ['Plain polished hoop. No stones, no texture', 12], [undefined, 12]].map(([design, mm]) => shared.minPieceShare(design as string, mm as number)), [0.12, 0.155, 0.155, 0.155, 0.12, 0.12, 0.12])
assert.deepEqual([shared.minEarPercent(13, RING), shared.minEarPercent(13, BRAID), shared.minEarPercent(26, BRAID)], [37, 43, 22])
assert.deepEqual([shared.viralCloserBy(half, 13, BRAID), shared.viralCloserBy({ action: 'worn', closePct: 60 }, 13, BRAID), shared.viralCloserBy({ action: 'worn' }, 13), shared.viralCloserBy({ action: 'pair', closePct: 20 }, 13)], [2.26, 1, undefined, undefined])
const fine = image(half, { design: BRAID, mm: 13 })
assert.match(fine, /whole ear is about 43% of the picture height/)
assert.deepEqual([...fine.matchAll(/about (\d+)% of the (?:height of that ear|ear height)/g)].map((found) => found[1]), ['21', '21'], '两处大小是同一个数')
assert.match(fine, /never enlarge the earring itself/)
for (const action of ['worn', 'touch', 'compare', 'tray', 'pair'] as const) assert.doesNotMatch(image({ ...half, action }, { design: BRAID, mm: 13 }), /of the picture width, sharp|one eighth/)
assert.match(image({ ...half, action: 'tray', framing: 'Phone close-up angled down over a pebble floor.' }, { design: BRAID, mm: 13 }), /a finger beside the jewelry is about 20% of the picture width wide/)
assert.doesNotMatch(image(half, { design: BRAID, mm: 8 }), /NOT a picture of only an ear/, '特别小的只装得下一只耳朵')
assert.match(image({ ...half, closePct: 15 }, { design: 'Round stud with one large stone', mm: 6 }), /ear is about 55% of the picture height/)
assert.match(video(half, BRAID), /fine surface of the jewelry stays readable/)
assert.doesNotMatch(video(half), /fine surface/)
assert.match(video(half), /never moves farther away than in the photo/)
assert.doesNotMatch(video({ ...half, motion: `${half.motion} At 2.6s the framing opens out to the shoulder.` }), /opens out/)

// ---- 背景：带字的不写，具体物件要换
const street = image({ ...half, faceVisible: false }, { hasPose: true, card: { ...card, room: 'A night street stall, with a red neon sign over the counter, and a woven chair behind her' } })
assert.doesNotMatch(street, /neon sign/)
assert.match(street, /woven chair behind her/)
assert.match(street, /No letter or number of any language/)
assert.match(street, /stand at another spot/)

// ---- 截原片的那一秒一定在镜头里：看图模型写错的、长镜头截短后落到后面的、老卡里存着的
const framed = (startSec: number, endSec: number, frameSec: unknown) => shared.normalizeViralCard({ shots: [{ startSec, endSec, frameSec, action: 'worn', setup: 1, framing: 'f', motion: 'The head tilts to the side.' }] }, 60)!.shots[0]!
for (const [from, to, sec] of [[19.8, 24, 29], [19.8, 24, 3], [19.8, 24, undefined], [5, 45, 44]] as const) {
  const shot = framed(from, to, sec)
  assert.ok(Math.abs(shot.frameSec - (shot.startSec + shot.endSec) / 2) < 0.02, JSON.stringify(shot))
}
assert.equal(framed(19.8, 24, 21).frameSec, 21)
assert.equal(shared.shotFrameSec({ startSec: 19.8, endSec: 24, frameSec: 29 }).toFixed(1), '21.9')
assert.equal(shared.shotFrameSec({ startSec: 19.8, endSec: 24, frameSec: 20 }), 20)

// ---- 别的品类一个字不动
assert.doesNotMatch(shared.viralImagePrompt({ shot: half, card, design: 'fine chain', mm: 16, hasPose: false, hasMaster: false, productImages: 1, kind: 'necklace' }), /OPENING|NOT a picture of only an ear/)

async function main() {
  const { womenOnly } = await import('../src/main/modules/viral-shoot/engine')
  for (const [title, want] of [
    ['Bông tai nữ tráng men hoa', true], ['Khuyên tai nữ phong cách Việt Nam', true], ['女士蝴蝶结耳环，适合男友送礼', true], ['Bông tai nữ bạc', true], ['Women earrings', true],
    ['Bông tai nam nữ', false], ['男女同款', false], ['Unisex nữ', false], ['情侣耳环 女', false], ['Bông tai cặp đôi nữ', false], ["Men's and women's hoop", false], ['A-291', false], ['Khuyên tai nam bạc', false],
  ] as const) assert.equal(womenOnly(title), want, title)
  console.log('viral-prompt-rhythm smoke OK')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
