/** 买家客服：分类、隐私抹除、只用商品资料、要留给用户的不写草稿。不联网、不调 AI、没有发送。 */
import assert from 'node:assert/strict'
import { buyerDraftProblem, buyerReplyPrompt, classifyBuyerChat, classifyBuyerMessage, missingFacts, parseBuyerDraft, redactBuyerText } from '../src/shared/buyerReply'

const say = (text: string) => ({ fromMe: false, text })
const facts = { name: 'Bông tai A-36', size: '8 mm', material: 'hợp kim' }

for (const [text, category, needsOwner] of [
  ['Bông tai này kích thước bao nhiêu mm shop?', 'size', false],
  ['đường kính bao nhiêu ạ', 'size', false],
  ['chất liệu gì vậy, có đen không', 'material', false],
  ['Khi nào giao vậy shop', 'shipping', false],
  ['còn hàng không ạ', 'stock', false],
  ['Giá bao nhiêu', 'price', false],
  ['Chào shop', 'greeting', false],
  ['这个多大', 'size', false],
  ['Mình muốn trả hàng, size to quá', 'refund', true],
  ['shop đền tiền đi', 'compensation', true],
  ['hàng bị gãy rồi', 'complaint', true],
  ['chưa nhận được hàng', 'complaint', true],
  ['cho mình xin số điện thoại', 'contact', true],
  ['sđt mình 0912 345 678 nhé', 'contact', true],
  ['add zalo mua rẻ hơn không', 'offsite', true],
  ['mình chuyển khoản trước được không', 'offsite', true],
  ['我要退款', 'refund', true],
  ['asdf qwer', 'other', true],
] as const) assert.deepEqual(classifyBuyerMessage(text), { category, needsOwner }, text)

/* 一段聊天：上次回他之后有一句要留给用户，整段都留 */
assert.deepEqual(classifyBuyerChat([say('hoàn tiền đi'), { fromMe: true, text: 'ok' }, say('chào shop'), say('size bao nhiêu mm')]), { categories: ['size'], needsOwner: false, owner: undefined })
assert.equal(classifyBuyerChat([say('size bao nhiêu'), say('không thì hoàn tiền')]).owner, 'refund')
assert.equal(classifyBuyerChat([{ fromMe: true, text: 'hi' }]).needsOwner, true, '没有未回的话就不写')
assert.equal(buyerReplyPrompt({ turns: [say('trả hàng')], facts }), null)

/* 隐私 */
for (const text of ['gọi mình 0912.345.678', 'mail lan.nguyen@gmail.com nhé', 'địa chỉ: 12 Nguyễn Trãi, Hà Nội', 'giao tới số nhà 5 ngõ 10 Láng', 'tên mình là Nguyễn Thị Lan', 'ở 25 đường Lê Lợi phường 3']) {
  const out = redactBuyerText(text)
  assert.ok(/\[(phone|email|address|name)\]/.test(out) && !/0912|gmail|Trãi|Láng|Lan|Lê Lợi/.test(out), `${text} → ${out}`)
}
const prompt = buyerReplyPrompt({ turns: [say('Lan Anh đây, chào shop'), { fromMe: true, text: 'sđt 0987654321' }, say('size bao nhiêu mm, khi nào giao?')], facts, buyerNames: ['Lan Anh'] })!
assert.ok(!/Lan Anh|0987654321/.test(prompt.prompt), '姓名、电话不进提示词')
assert.deepEqual(JSON.parse(prompt.prompt).unknown, ['shipping'], '资料里没有的交代清楚')
assert.deepEqual(missingFacts(['size', 'price'], facts), ['price'])

/* 草稿检查 */
const problem = (text: string, zh = '好的') => buyerDraftProblem({ text, zh }, facts)
assert.equal(problem('Dạ vâng, bông tai có kích thước 8 mm ạ.', '耳环是 8 mm 的。'), '')
assert.equal(problem('Dạ thời gian giao shop sẽ kiểm tra lại rồi báo bạn nhé.', '发货时间我们确认后告诉你。'), '')
assert.equal(problem('Dạ bông tai làm bằng hợp kim ạ.', '耳环是合金的。'), '')
assert.match(problem('Dạ bông tai 12 mm ạ.'), /数字/)
assert.match(problem('Dạ là bạc 925 ạ.'), /数字|材质/)
assert.match(problem('Dạ là bạc thật ạ.'), /材质/)
assert.match(problem('Dạ ok ạ', '是纯银的'), /材质/, '中文意思也查')
assert.match(problem('Shop cam kết hàng đẹp ạ'), /答应/)
assert.match(problem('Shop hoàn tiền cho bạn nhé'), /答应/)
assert.match(problem('Ngày mai shop gửi ạ'), /时间/)
assert.match(problem('Dạ còn hàng ạ'), /库存/)
assert.match(problem('Bạn add zalo shop nhé'), /站外/)
assert.match(problem('Gọi 0912345678 nhé'), /电话/)
assert.match(problem(''), /没写出/)
assert.deepEqual(parseBuyerDraft('```json\n{"text":"Dạ 8 mm ạ","zh":"8 mm"}\n```', facts), { text: 'Dạ 8 mm ạ', zh: '8 mm' })
assert.ok('problem' in parseBuyerDraft('xin lỗi', facts))
console.log('buyer-reply smoke OK')
