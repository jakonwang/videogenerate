/** 发给达人的话：理由能单独关、销量不夸大、看不出卖什么的人不会收到空话 */
import assert from 'node:assert/strict'
import { INVITE_MESSAGE_MAX, fillMessage, messageProblem } from '../src/shared/creatorOutreach'
import { fillPraise, pitchLang, pitchLine, pitchText, praisedGoods, soldFloor, toggleLine, type PitchKind, type PitchLang, type PitchReason } from '../src/shared/creatorPitch'

assert.deepEqual([7137, 7199, 893, 57, 49, 0, null].map((n) => soldFloor(n)), [7100, 7100, 890, 57, 0, 0, 0])
assert.equal(pitchLine('sold', 'vi', 7137), 'Mẫu này đã có hơn 7.100 đơn trong 28 ngày qua.')
assert.equal(pitchLine('sold', 'vi', 20), '')
assert.deepEqual(['VN', 'th', 'PH', undefined].map(pitchLang), ['vi', 'th', 'en', 'vi'])

const reasons: PitchReason[] = ['sold', 'sample', 'praise']
for (const lang of ['vi', 'th', 'id', 'ms', 'en', 'zh'] as Array<PitchLang | 'zh'>) for (const kind of ['invite', 'message', 'old'] as PitchKind[]) {
  const text = pitchText({ kind, lang, reasons, sold: 7137 })
  assert.equal(messageProblem(text, INVITE_MESSAGE_MAX), undefined, `${lang} ${kind}`)
  assert.equal(text.includes('{goods}'), kind !== 'invite')
  if (kind === 'invite') assert.ok(!text.includes('{name}'), '邀约一组人看同一段话，不写名字')
  const sent = fillMessage(fillPraise(text, lang, 'earring'), { name: 'An', shop: 'S', product: 'Bông tai', commission: 10 })
  assert.ok(!/[{}]/.test(sent), sent)
  assert.ok(!fillPraise(text, lang, undefined).includes(pitchLine('praise', lang).split('{goods}')[0] || '§'))
  // 关掉一条，只少那一句
  const less = pitchText({ kind, lang, reasons: ['sold', 'praise'], sold: 7137 })
  assert.ok(!less.includes(pitchLine('sample', lang)) && text.includes(pitchLine('sample', lang)))
}
const mine = 'Chào {name}, shop có mẫu mới.'
const line = pitchLine('sample', 'vi')
assert.equal(toggleLine(toggleLine(mine, line, true), line, false), mine, '自己写的字不动')
assert.equal(praisedGoods([{ title: 'x', products: ['Váy hoa'] }, { title: '', products: ['Bông tai nơ'] }]), 'earring')
assert.equal(praisedGoods([{ title: 'son', products: ['Son môi'] }]), undefined)
console.log('creator pitch smoke ok')
