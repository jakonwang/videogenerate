import assert from 'node:assert/strict'
import { isChineseReply } from '../apps/mobile/src/lib/replyText'

/* 手机上回达人：中文要先翻译，别的话直接发 */
assert.equal(isChineseReply('样品今天寄出，记得查收'), true)
assert.equal(isChineseReply('样品今天寄出', 'vi'), true)
assert.equal(isChineseReply('Dạ shop gửi mẫu hôm nay nhé'), false)
assert.equal(isChineseReply('Mẫu 耳环 A-291 shop gửi hôm nay rồi bạn nhé'), false, '夹一两个中文词的不拦')
assert.equal(isChineseReply('サンプルは本日発送しました。ご確認ください'), false, '日文不算中文')
assert.equal(isChineseReply('样品今天寄出', 'zh'), false, '对方说中文就能发')
console.log('mobile reply chinese ok')
