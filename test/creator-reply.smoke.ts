// 回达人消息：带上我们发过的私信、认出是哪条视频、答非所问要重写
import assert from 'node:assert/strict'
import { replyPrompt, replySystemPrompt, replyTimeline, type ReplyFacts } from '../src/shared/creatorReply'
import { sparkMessageFor, sparkVideoLabel } from '../src/shared/creatorLedger'
import { MESSAGE_MAX, fillMessage, messageProblem } from '../src/shared/creatorOutreach'

const at = Date.UTC(2026, 11, 23, 2, 45)
const video = { title: 'Xinh xiuw #bongtai', postedAt: Date.UTC(2026, 10, 24, 6) }
const ask = sparkMessageFor('VN', video)
// 要码私信写清楚是哪条、去哪里拿
assert.ok(ask.includes('"Xinh xiuw #bongtai" (đăng ngày 24/11)') && ask.includes('Cài đặt quảng cáo') && !ask.includes('{video}'))
assert.equal(messageProblem(ask, MESSAGE_MAX), undefined)
assert.equal(fillMessage(ask, {}), ask)
assert.ok(sparkMessageFor('VN').includes('{video}'))
assert.ok(!fillMessage(sparkMessageFor('US'), {}).includes('{'))
assert.ok(!sparkMessageFor('VN', {}).includes('  '))
// 标题里有链接、电话的只写日期
assert.equal(sparkVideoLabel({ title: 'Zalo 0912345678', postedAt: video.postedAt }, 'VN'), 'đăng ngày 24/11')
assert.equal(sparkVideoLabel({ title: '{name} mua ngay https://x.vn', postedAt: video.postedAt }, 'US'), 'posted on Nov 24')

const facts: ReplyFacts = { shopName: 'S', utcOffset: 7, now: at + 3_600_000, sent: [{ at, text: ask, kind: 'message' }], codes: [{ ...video, status: 'requested', requestedAt: at }], samples: [] }
const said = { fromMe: false, text: 'Mã uỷ quyền ở đâu shop nhỉ', at: at + 60_000 }
// 本地一条聊天都没有：也要看得到我们先发的那句
const only = replyTimeline([], facts.sent, said)
assert.deepEqual(only.map((row) => row.fromMe), [true, false])
// 平台上也读到了同一句：不重复
assert.equal(replyTimeline([{ fromMe: true, text: ask, at: at + 5_000, kind: 'text' }, { ...said, kind: 'text' }], facts.sent, said).length, 2)
const prompt = replyPrompt(facts, only)
assert.ok(prompt.includes('Xinh xiuw #bongtai') && prompt.includes('posted 24/11') && prompt.includes('NOT received') && prompt.indexOf('Seller: Video') < prompt.indexOf('Creator: Mã'))
assert.ok(replySystemPrompt('S', 'Vietnamese').includes('Reply with JSON only'))
console.log('creator-reply smoke ok')
