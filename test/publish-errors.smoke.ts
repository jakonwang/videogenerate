/** 发布失败原因：代码 + 参数，旧的中文记录和平台原话也认得；8 种语言每个代码都有话说 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ownPublishError, PUBLISH_ERROR_CODES, publishError, publishErrorCode, publishErrorDetail, resolvePublishError } from '../src/shared/publishErrors'
import { geelarkFailText } from '../src/shared/geelark'
import { photoPostIssue } from '../src/shared/photoPost'
import { submitFailure } from '../src/main/modules/tiktok-publisher/service'

const code = (message: string, extra = {}) => resolvePublishError({ message, ...extra })?.code
const refusal = 'Only products added to Showcase can be published'
const failed = (message: string, metadata: object) => Object.assign(new Error(message), { metadata: { message, ...metadata } })

// 新记录：代码、参数、平台原话都存；message 还是中文原句
const fresh = submitFailure(failed(refusal, { result_unknown: false }), true).error!
assert.deepEqual([fresh.code, fresh.detail, resolvePublishError(fresh)?.code], ['showcase', refusal, 'showcase'])
assert.match(fresh.message, /橱窗里没有/)
const image = submitFailure(publishError('photo_missing', '第 3 张图找不到了', { n: 3 }), false).error!
assert.deepEqual(resolvePublishError(image), { code: 'photo_missing', params: { n: 3 } })
assert.deepEqual(publishErrorCode(Object.assign(new Error('x'), { code: 'ENOENT' })), {}, '系统错误码不是失败代码')

// 旧记录：没有代码，按句子认
const legacy = `这个号的橱窗里没有这款商品，所以没发出去。先在 TikTok 把它加进这个号的橱窗，再重新提交。（${refusal}）`
assert.deepEqual([code(legacy), publishErrorDetail({ message: legacy })], ['showcase', refusal])
assert.equal(code('这个账号没有开通 TikTok 的「图文挂商品」权限，所以没发出去。图片和商品都没问题，换一个有权限的账号再发就行。'), 'photo_permission')
assert.equal(code('定时发布时间已过，请把发布时间改到至少 2 分钟后再提交'), 'schedule')
assert.deepEqual(resolvePublishError({ message: '第 12 张图找不到了，可能被移动或删除，请换一张' }), { code: 'photo_missing', params: { n: 12 } })
assert.equal(code('正在提交时软件关了，不确定平台收下没有。先到 TikTok 看一眼，别直接重发', { resultUnknown: true }), 'interrupted')
assert.equal(code('外语版生成失败：未知原因。可以点「重新生成外语版」'), 'localize_failed')
assert.equal(code(geelarkFailText(20100, 'no network'), { stage: 'geelark', reason: '20100' }), 'gee_offline')
assert.equal(publishErrorDetail({ message: geelarkFailText(20100, 'no network') }), 'no network')

// 平台原话；说不准发出去没有的不劝人重发
assert.equal(code('fetch failed'), 'network')
assert.equal(code('fetch failed', { resultUnknown: true }), 'maybe_sent')
assert.equal(code('read ECONNRESET: connection reset'), 'network')
assert.equal(resolvePublishError({ message: '审核没过' }), null)
assert.equal(ownPublishError('No publishing account is selected, or its authorization expired'), null, '已经翻译好的话不再认一遍')

// 图文缺什么：代码和中文原句对得上
const photo = { connectionUid: 'a', photoPaths: ['1', '2', '3'], videoTitle: 't' }
for (const task of [{}, { connectionUid: 'a' }, { ...photo, videoTitle: '' }, photo, { ...photo, photoMode: 'each' as const }, { ...photo, photoPaths: Array(36).fill('x') }, { ...photo, photoPaths: Array(16).fill('x'), photoMode: 'each' as const }, { ...photo, photoProducts: Array.from({ length: 11 }, (_, i) => ({ id: String(i) })) }]) {
  const { message, ...info } = photoPostIssue(task)!
  assert.deepEqual(resolvePublishError({ message }), info, message)
}

for (const lang of ['zh-CN', 'en-US', 'vi-VN', 'id-ID', 'ms-MY', 'th-TH', 'ja-JP', 'ko-KR']) {
  const texts = JSON.parse(readFileSync(join(__dirname, `../src/renderer/src/locales/publish-errors/${lang}.json`), 'utf8'))
  assert.deepEqual(PUBLISH_ERROR_CODES.filter((item) => !texts[item]), [], lang)
}
console.log('publish-errors smoke passed')
process.exit(0)
