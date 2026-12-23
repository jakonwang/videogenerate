/**
 * 手机审核的规则：打字怎么认、什么时候发、卡片写什么。
 * 运行：npx tsx test/chat-approval-rules.smoke.ts
 */
import assert from 'node:assert/strict'
import { CHAT_APPROVAL_DEFAULTS } from '../src/shared/chatApproval'
import { confirmCard, digestCard, itemCard, noticeCard, stateCard } from '../src/main/modules/chat-approval/cards'
import { parseReply } from '../src/main/modules/chat-approval/parse'
import { isQuiet, pickToSend, quietEndsAt, riskOf } from '../src/main/modules/chat-approval/policy'
import type { Card, Item, Row, RowStatus } from '../src/main/modules/chat-approval/types'

// ---- 打字 ----
const type = (text: string): string => parseReply(text).intent.type
const all = (expected: string, texts: string[]): void => {
  for (const text of texts) assert.equal(type(text), expected, `「${text}」应该是 ${expected}`)
}

all('approve', [
  '同意', '通过', '可以', '行', '好的', 'ok', 'OK', 'Ok', 'ＯＫ', '1', '１', ' 同意 ', '同意。', '同意！', '同意!!', '同意，', '同意~', '同 意', '　同意　',
  '好的，同意', '好的\n同意', '\u200b同意', '1.', '可以的', '批准',
])
all('reject', [
  '拒绝', '不要', '退回', '不行', '不通过', '重做', '2', '２', '不同意', '不可以', '不批准', '不 同意', '拒 绝', '不要了', '拒绝。', '不行！', '别发', '不行不行', '拒绝吧',
  '不同意，太贵了', '不行 商品太大了', '退回重拍', '退回，字幕挡住商品了', '2 太大了', '2，太大了', '不要这个', '拒绝这个颜色', '不通过，没通过平台审核的风险',
  '拒绝，画面好看但商品太大', '不要，颜色可以换一下', '拒绝，还是太大', '不同意，这个人不同意寄样',
])
all('list', ['待办', '列表', '有什么', '有什么？', '还有什么?', '待办。', '有什么要批的'])
all('unclear', [
  '', '   ', '？', '先别', '先别发', '同意但是字幕要改', '同意，但是先别发', '可以吗', '可以吗？', '通过不了', '同意吧?', '同意吧？', '同意？', '同意 A 拒绝 B', '行不行', '可不可以',
  '同意吗', '同意…', '同意...', '可以……', '行吧，再说', '如果便宜就同意', '同意这个', '通过率多少', '可以改一下吗', '好像不行', '好的好的先等等', '不错', '不要紧', '不要停',
  '不要拒绝', '不要 退回', '不要，重做', '别拒绝', '不用重做', '不行就算了', '不行的话就同意', '拒绝不了', '拒绝了吗', '拒绝？', '重做好了', '重做后再发', '退回原因', '不同意吗',
  '不同意 A 同意 B', '拒绝，算了还是发吧', '拒绝，可以当日常发', '拒绝 同意', '1 2', '1 拒绝', '2 同意', '12', '1.5', '2.5', '-1', '+1', '1个', '2个都同意', '2 个视频太大', '2点再说', '3', '11',
  '退回，如果能改小就发', '拒绝，除非便宜', '拒绝，但是价格还行', '你好', '谢谢', '同意 同意吗', '1？', '「同意」', '不', '没同意', '点错了', '拒绝，点错了', '拒绝所有', '不要 全部', '全部同意', '同意所有',
])

// 原因原样带回来
assert.deepEqual(parseReply('拒绝，商品太大，要小一点！'), { intent: { type: 'reject', note: '商品太大，要小一点' } })
assert.deepEqual(parseReply('拒绝'), { intent: { type: 'reject' } })
assert.deepEqual(parseReply('不要了'), { intent: { type: 'reject' } })

// 短编号：前后都行，带不带 # 都行，不分大小写
for (const text of ['A3K7 同意', '同意 A3K7', '#A3K7 同意', '同意 #a3k7', '同意a3k7', 'a3k7同意', '＃Ａ３Ｋ７　同意！', '同意，编号 A3K7。', '编号：A3K7，同意', '1 A3K7', 'A3K7 1', 'A3K7：通过', 'ok A3K7']) {
  assert.deepEqual(parseReply(text), { shortId: 'A3K7', intent: { type: 'approve' } }, text)
}
assert.deepEqual(parseReply('同意 2345'), { shortId: '2345', intent: { type: 'approve' } })
assert.deepEqual(parseReply('同意 ABCD'), { shortId: 'ABCD', intent: { type: 'approve' } })
for (const text of ['拒绝 A3K7 太大了', 'A3K7 拒绝 太大了', '拒绝，太大了 #A3K7', '拒绝太大了A3K7', '2 A3K7 太大了', 'A3K7 2 太大了']) {
  assert.deepEqual(parseReply(text), { shortId: 'A3K7', intent: { type: 'reject', note: '太大了' } }, text)
}
assert.deepEqual(parseReply('A3K7'), { shortId: 'A3K7', intent: { type: 'unclear' } })
assert.equal(parseReply('拒绝，价格要2999').shortId, undefined)
// 编号打错、一次两条：宁可再问，也不能落到别的那条上
all('unclear', ['同意 A3K0', '#A3K0 同意', '同意 A3K77', '同意 A3K7 B4M8', 'A3K7 B4M8 同意', '同意 A3K7 拒绝 B4M8', 'A3K7 同意 B4M8 拒绝', 'A3K7 同意吗', '不同意 A3K0', '拒绝 #A3K0', '拒绝 1000', '拒绝 A3K7 B4M8', 'A3K7 先别'])

// 任何同意的话，前后加上这些字都不能再算同意
for (const word of ['同意', '通过', '可以', '行', '好的', 'ok', '1']) {
  for (const extra of ['吗', '？', '?', '不了', '但是要改', '，先别发', '，拒绝', ' 不要', '才怪', '...', '，如果便宜', '，不']) assert.notEqual(type(word + extra), 'approve', word + extra)
  for (const extra of ['不', '别', '先别', '不要', '没', '拒绝 ', '不能', '等会再', '要是便宜就', '为什么', '谁']) assert.notEqual(type(extra + word), 'approve', extra + word)
}

// ---- 什么时候发 ----
const at = (day: number, hour: number, minute = 0): number => new Date(2026, 11, day, hour, minute).getTime()
const night = { ...CHAT_APPROVAL_DEFAULTS, quietFrom: 23, quietTo: 8 }
assert.deepEqual([22, 23, 0, 7, 8].map((hour) => isQuiet(night, at(24, hour))), [false, true, true, true, false])
assert.deepEqual([11, 12, 13, 14].map((hour) => isQuiet({ quietFrom: 12, quietTo: 14 }, at(24, hour))), [false, true, true, false])
assert.equal(isQuiet({ quietFrom: 8, quietTo: 8 }, at(24, 8)), false)
assert.equal(quietEndsAt(night, at(24, 23, 30)), at(25, 8))
assert.equal(quietEndsAt(night, at(25, 3)), at(25, 8))
assert.equal(quietEndsAt(night, at(31, 23)), new Date(2027, 0, 1, 8).getTime())
assert.equal(quietEndsAt(night, at(25, 12)), at(25, 12))

const item = (patch: Partial<Item> = {}): Item => ({
  source: 'review', sourceId: 's', kind: 'review', topic: 't', version: 'v', title: '珍珠耳环 成片', reason: '画面干净，商品没变样',
  facts: [{ label: '店铺', value: 'LUMÉE' }], media: [{ type: 'video', path: 'C:/a.mp4' }, { type: 'image', path: 'C:/a.jpg' }],
  actions: ['approve', 'daily', 'reject'], risk: {}, urgent: false, ...patch,
})
let count = 0
const row = (patch: Partial<Row> = {}, itemPatch: Partial<Item> = {}): Row => ({
  id: `r${++count}`, shortId: 'A3K7', source: 'review', sourceId: 's', topic: 't', version: 'v', item: item(itemPatch), status: 'queued',
  mediaMessageIds: [], mediaSent: true, sendUuid: 'u', cardDirty: false, tries: 0, createdAt: at(24, 11), updatedAt: at(24, 11), ...patch,
})
const noon = at(24, 12)
const MIN = 60_000
const ids = (rows: Row[]): string[] => rows.map((entry) => entry.id)

assert.equal(riskOf(item(), 'approve'), 'plain')
assert.equal(riskOf(item({ risk: { approve: 'confirm' } }), 'approve'), 'confirm')

const fresh = row({ createdAt: noon - 30_000 })
const freshUrgent = row({ createdAt: noon - 1000 }, { urgent: true })
const retryLater = row({ nextTryAt: noon + 1 })
const retryNow = row({ nextTryAt: noon })
const dead = row({}, { expiresAt: noon })
assert.deepEqual(ids(pickToSend([fresh, retryLater, retryNow, dead, freshUrgent, row({ status: 'sent' })], night, noon).single), ids([freshUrgent, retryNow]))
assert.deepEqual(ids(pickToSend([fresh], night, noon + 30_000).single), [fresh.id])

// 快过期的先发，没有截止时间的按先来后到
const old = row({ createdAt: noon - 90 * MIN })
const newer = row({ createdAt: noon - 5 * MIN })
const later = row({}, { expiresAt: noon + 90 * MIN })
const soon = row({}, { expiresAt: noon + 30 * MIN })
const order = [newer, later, old, soon]
assert.deepEqual(ids(pickToSend(order, night, noon).single), ids([soon, later, old, newer]))
assert.deepEqual(ids(order), ids([newer, later, old, soon]), '不改传进来的顺序')

// 一小时 6 条，多的合成汇总
const many = Array.from({ length: 9 }, (_, index) => row({ createdAt: noon - 50 * MIN + index }))
let picked = pickToSend(many, night, noon)
assert.deepEqual([picked.single.length, picked.digest.length], [6, 3])
const sent = Array.from({ length: 4 }, () => row({ status: 'sent', messageId: 'm', createdAt: noon - 600 * MIN, updatedAt: noon - 10 * MIN }))
picked = pickToSend([...many, ...sent], night, noon)
assert.deepEqual([picked.single.length, picked.digest.length], [2, 7])
const longAgo = row({ status: 'sent', messageId: 'm', updatedAt: noon - 61 * MIN })
const handledNow = row({ status: 'done', messageId: 'm', createdAt: noon - 600 * MIN, updatedAt: noon })
const neverSent = row({ status: 'superseded', createdAt: noon - MIN, updatedAt: noon })
assert.equal(pickToSend([...many, longAgo, handledNow, neverSent], night, noon).single.length, 6)

// 免打扰：只有急的，或等不到天亮的
const midnight = at(25, 1)
const wait = row()
const urgent = row({}, { urgent: true })
const dies = row({}, { expiresAt: at(25, 7) })
const survives = row({}, { expiresAt: at(25, 9) })
picked = pickToSend([wait, urgent, dies, survives], night, midnight)
assert.deepEqual([ids(picked.single), picked.digest.length], [ids([urgent, dies]), 0])

// ---- 卡片 ----
const ops = (card: Card): string[] => card.buttons.map((button) => `${button.text}/${button.value.op}/${button.style}`)
const size = (card: Card): number => JSON.stringify([card.title, card.body, card.facts, card.footer]).length
const primaries = (card: Card): number => card.buttons.filter((button) => button.style === 'primary').length

const review = itemCard(row({}, { expiresAt: at(25, 18) }))
assert.deepEqual(ops(review), ['通过/approve/primary', '只当日常发/daily/default', '退回/reject/default'])
assert.deepEqual(review.images, [{ type: 'image', path: 'C:/a.jpg' }])
assert.match(review.footer!, /A3K7.*12-25 18:00 前有效/)
assert.match(review.footer!, /回复这条消息/)
assert.match(review.footer!, /电脑要开着/)

const noVideo = itemCard(row({ mediaSent: false }))
assert.deepEqual(ops(noVideo), ['退回/reject/default'])
assert.match(noVideo.footer!, /完整视频没发成功，请到电脑上看/)
assert.doesNotMatch(noVideo.footer!, /「同意」/)

const manager = { source: 'manager', kind: 'ads', actions: ['approve', 'reject'], media: [] } as Partial<Item>
assert.deepEqual(ops(itemCard(row({}, manager))), ['同意/approve/primary', '不要/reject/default'])
assert.match(itemCard(row({}, { ...manager, risk: { approve: 'confirm' } })).footer!, /再问你一次/)
const desktop = itemCard(row({}, { ...manager, risk: { approve: 'desktopOnly' }, desktopReason: '要在电脑上选广告账户' }))
assert.deepEqual(ops(desktop), ['不要/reject/default'])
assert.match(desktop.footer!, /要在电脑上选广告账户/)
assert.deepEqual(ops(itemCard(row({ mediaSent: false }, { actions: ['ack'] }))), ['知道了/ack/default'])
assert.doesNotMatch(itemCard(row({ mediaSent: false }, { actions: ['ack'] })).footer!, /完整视频/)

const confirming = row({ status: 'confirming', confirm: { nonce: 'n1', action: 'approve', until: at(24, 12, 10) } }, {
  ...manager, title: '给 3 位达人寄样', irreversible: true, facts: [{ label: '店铺', value: 'LUMÉE' }, { label: '人数', value: '3 位' }, { label: '金额', value: '¥45' }],
})
const confirm = confirmCard(confirming)
assert.deepEqual(ops(confirm), ['确认办理/confirm/primary', '再想想/cancel/default'])
assert.ok(confirm.buttons.every((button) => button.value.nonce === 'n1' && button.value.rowId === confirming.id))
assert.match(confirm.body, /你选了「同意」.*给 3 位达人寄样/)
assert.match(confirm.body, /办了不能撤回/)
assert.equal(confirm.facts.length, 3)
assert.match(confirm.footer!, /10 分钟内有效，到 12:10/)
assert.doesNotMatch(confirmCard({ ...confirming, item: { ...confirming.item, irreversible: false } }).body, /不能撤回/)
assert.equal(confirmCard({ ...confirming, confirm: undefined }).buttons.length, 0)
assert.equal(confirmCard({ ...confirming, mediaSent: false }).buttons.length, 0)

const states: [RowStatus, RegExp][] = [
  ['queued', /等你处理/], ['sending', /等你处理/], ['sent', /等你处理/], ['confirming', /再确认一次/], ['deciding', /正在核对/], ['executing', /正在办/], ['running', /已开始/],
  ['done', /办好了\n已排到今晚/], ['failed', /没办成：已排到今晚/], ['unknown', /说不准办没办成，先到电脑上核对，别重复点/], ['superseded', /内容已更新，看新的一条/],
  ['handled_elsewhere', /已在别处处理/], ['expired', /已过期/],
]
for (const [status, expected] of states) {
  const card = stateCard(row({ status, result: '已排到今晚', decision: { action: 'reject', note: '太大', via: 'text', at: noon } }))
  assert.match(card.body, expected)
  assert.equal(card.title, '珍珠耳环 成片')
  assert.equal(card.buttons.length, 0)
}
assert.match(stateCard(row({ status: 'done', decision: { action: 'reject', note: '太大', via: 'text', at: noon } })).body, /你选了「退回」（12-24 12:00）\n你写的话：太大/)
assert.match(stateCard(row({ status: 'failed' })).body, /没办成：没拿到原因/)

const digest = digestCard([...Array.from({ length: 9 }, () => row()), ...Array.from({ length: 4 }, () => row({}, manager))])
assert.equal(digest.title, '还有 13 件事等你处理')
assert.match(digest.body, /^视频审核 9 件，投放 4 件\n/)
assert.equal(digest.body.match(/A3K7/g)!.length, 10)
assert.match(digest.body, /另外 3 件没列出/)
assert.equal(digest.buttons.length, 0)
assert.match(digest.footer!, /^稍后会一件一件发给你/)
const listCard = digestCard([row({ status: 'sent', shortId: 'B4M8' }), row()])
assert.match(listCard.footer!, /「拒绝 B4M8」/)
assert.match(listCard.body, /A3K7 （还没发给你）/)
assert.doesNotMatch(digestCard([row({ status: 'sent' })]).footer!, /稍后/)

const notice = noticeCard({ key: 'k', title: '授权快过期', body: '还有 3 天', tone: 'warning', urgent: false })
assert.deepEqual([notice.title, notice.body, notice.tone, notice.buttons.length], ['授权快过期', '还有 3 天', 'warning', 0])

// 再长的内容也不超；重点不会被截掉
const long = '长'.repeat(20_000)
const huge = row({ status: 'confirming', result: long, decision: { action: 'approve', note: long, via: 'text', at: noon } }, {
  title: long, reason: long, desktopReason: long, irreversible: true, urgent: true, facts: Array.from({ length: 40 }, () => ({ label: long, value: long })),
  media: Array.from({ length: 30 }, () => ({ type: 'image' as const, url: 'https://x/a.jpg' })), risk: { daily: 'desktopOnly' },
})
huge.confirm = { ...confirming.confirm!, note: long }
for (const card of [itemCard(huge), confirmCard(huge), digestCard(Array(50).fill(huge)), noticeCard({ key: 'k', title: long, body: long, tone: 'info', urgent: false }), ...states.map(([status]) => stateCard({ ...huge, status }))]) {
  assert.ok(size(card) < 6500 && card.title.length <= 80 && card.body.length + card.facts.reduce((sum, fact) => sum + fact.label.length + fact.value.length, 0) + (card.footer || '').length + card.title.length < 6000)
  assert.ok(primaries(card) <= 1)
}
assert.match(confirmCard(huge).body, /办了不能撤回/)
assert.match(itemCard(huge).footer!, /电脑要开着/)
assert.match(itemCard(huge).facts.at(-1)!.value, /29 项没列出/)

console.log('chat-approval-rules: ok')
