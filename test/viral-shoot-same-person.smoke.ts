/**
 * 同一条片子是同一个人、同一双手：指甲写死、后面的画面照第一张、出视频前就核对。
 * 只查文字规则，不联网、不花钱。运行：npx tsx test/viral-shoot-same-person.smoke.ts
 * 真正接进出图、检查的部分在 viral-shoot-cost.smoke.ts 里查。
 */
import assert from 'node:assert/strict'
import { matchInstruction } from '../src/main/modules/mix-pool/matchCheck'
import { EARRING_MATCH_WORDS, SAME_NAILS_FINAL, nailsOddShot, videoNailsLine, nailWords, plainNails, samePersonCheckLines, samePersonFault, samePersonImageLines, steadyNailsLine } from '../src/main/modules/viral-shoot/samePerson'

// 真片子里写过的人物描述：花样去掉，颜色、长短留着，别的字不动
for (const [from, to] of [
  ['slim hands, glossy pink almond nails with tiny white floral accents, and a modest ivory top.', 'slim hands, glossy pink almond nails, and a modest ivory top.'],
  ['natural makeup and long pointed almond nails with dense silver holographic glitter; black top', 'natural makeup and long pointed almond nails; black top'],
  ['Give her long almond-shaped nails with glossy near-black plum polish and reflective flecks.', 'Give her long almond-shaped nails with glossy near-black plum polish.'],
  ['Slim hands with long almond-shaped pale nude nails and fine silver glitter tips; black top', 'Slim hands with long almond-shaped pale nude nails; black top'],
  ['long pointed nails with glossy pink-to-burgundy glitter tips.', 'long pointed nails.'],
  ['floral-patterned pink nails, floral dress', 'pink nails, floral dress'],
  ['with long almond-shaped glossy rose-pink gradient nails. Dress', 'with long almond-shaped glossy rose-pink gradient nails. Dress'],
  // 756c9b57：不能留半句「with one nail」
  ['slim hands, glossy mauve-red nails with one sparkly accent nail; wearing a cream sweater', 'slim hands, glossy mauve-red nails; wearing a cream sweater'],
  ['short rounded unpainted nails, a top with small flowers', 'short rounded unpainted nails, a top with small flowers'],
  ['', ''],
] as const) assert.equal(plainNails(from), to)
assert.equal(nailWords('fair skin, glossy pink almond nails with tiny white floral accents, ivory top'), 'glossy pink almond nails')
assert.equal(nailWords('fair skin'), '')

const person = 'fair skin, glossy pink almond nails'
const first = samePersonImageLines({ person, action: 'touch', kind: 'necklace' })
assert.match(first, /glossy pink almond nails.*no flower/)
const next = samePersonImageLines({ person, action: 'hold', kind: 'necklace', masterNo: 2 })
assert.match(next, /same colour, length, shape and finish as in Image 2/)
assert.match(next, /NEVER for the jewelry.*only from the product photos/, '项链款式只认商品图')
// 本来没有手的画面不提指甲，免得画出一只手；人和商品照样写死
assert.equal(samePersonImageLines({ person, action: 'worn', kind: 'necklace' }), '')
assert.equal(steadyNailsLine('worn', 'earring'), '')
const handless = samePersonImageLines({ person, action: 'worn', kind: 'necklace', masterNo: 1 })
assert.ok(!/nail/i.test(handless) && /Skin tone, hair and clothes match Image 1/.test(handless) && /NEVER for the jewelry/.test(handless))
assert.match(steadyNailsLine('worn', 'ring'), /no flower/)

assert.match(samePersonCheckLines(person), /shows no nail.*glossy pink almond nails/)
assert.match(samePersonFault({ nails: { image1: 'pink with a white flower', image2: 'plain pink', answer: 'different' } }), /"pink with a white flower", they must be "plain pink"/)
assert.match(samePersonFault({ nails: { answer: 'same' }, skin: 'different' }), /skin tone/)
for (const reply of [{ nails: { answer: 'same' }, skin: 'same' }, { nails: { answer: 'unclear' }, skin: 'unclear' }, {}, null]) assert.equal(samePersonFault(reply), '')

// ---- 出视频：首帧里没露出来的手指也要写死颜色（756c9b57：首帧只露一点深红指甲边，拇指伸进来成了裸粉）
const red = 'slim hands, glossy mauve-red nails with one sparkly accent nail; wearing a cream sweater'
assert.match(steadyNailsLine('tray', 'necklace', red), /as the nails seen in the photo \(only if the photo shows no nail at all: glossy mauve-red nails\).*comes into view later has that same nail colour/)
assert.ok(!/\(\)/.test(steadyNailsLine('hold', 'necklace')), '没写指甲就不留空括号')
assert.equal(steadyNailsLine('worn', 'necklace', red), '')

// ---- 视频比对里问指甲：耳环原来的说法一个字没动，只在后面加
assert.equal(matchInstruction(5, 2, EARRING_MATCH_WORDS), matchInstruction(5, 2), 'matchCheck.ts 的默认说法改了，这边要跟着改')
assert.match(videoNailsLine('tray', 'necklace', red), /image 1.*glossy mauve-red nails.*when in doubt, not broken/)
assert.ok(!/description/.test(videoNailsLine('tray', 'necklace')))
for (const kind of ['earring', 'necklace'] as const) for (const action of ['worn', 'turn'] as const) assert.equal(videoNailsLine(action, kind, red), '', '没有手的镜头不提指甲')
assert.ok(videoNailsLine('worn', 'ring', red) && videoNailsLine('worn', 'bracelet', red))

// ---- 整条检查：写出来的颜色有一个镜头不一样才算；没看到指甲的不算
assert.match(SAME_NAILS_FINAL, /odd_shot/)
const odd = (seen: object, odd_shot: unknown) => nailsOddShot({ nails: { seen, odd_shot } }, ['s1', 's2', 's3'])
assert.equal(odd({ s1: 'nude pink', s2: 'deep red', s3: 'deep red' }, 's1'), 's1')
assert.equal(odd({ s1: 'nude pink', s2: 'none', s3: 'not visible' }, 's1'), undefined)
assert.equal(odd({ s1: 'none', s2: 'deep red' }, 's1'), undefined)
for (const none of ['none', 'no', 'none visible', 'No nails in view', 'not seen', 'unclear, blurred', 'hidden by the box', 'n/a', 'N/A - no hand', '-', '']) assert.equal(odd({ s1: 'red', s2: none }, 's2'), undefined, none)
for (const [a, b] of [['nude pink', 'pale pink'], ['clear', 'natural nude'], ['deep red', 'mauve-red'], ['red', 'dark red']]) assert.equal(odd({ s1: a, s2: b }, 's2'), undefined, `${a} ${b} 是近似色`)
for (const [a, b] of [['deep red', 'nude pink'], ['pale pink', 'hot pink'], ['nude', 'black'], ['nude pink', 'white']]) assert.equal(odd({ s1: a, s2: b }, 's2'), 's2', `${a} ${b}`)
for (const value of ['', 's9', null, undefined]) assert.equal(odd({ s1: 'red', s2: 'red' }, value), undefined)
for (const reply of [null, {}, { nails: 'x' }]) assert.equal(nailsOddShot(reply, ['s1', 's2']), undefined)
console.log('viral-shoot-same-person smoke 通过')
