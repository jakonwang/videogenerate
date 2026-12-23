// 没做成的原因换成大白话、同样原因合成一条、已经好了的收起来；对方答应拍了要认出来
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { AiManagerAction, AiManagerAlert } from '../src/shared/aiManager'
import { agreedToFilm } from '../src/shared/creatorReply'
import { sparkMessageFor } from '../src/shared/creatorLedger'
import { MANAGER_PROBLEMS, plainPauseReason, plainProblem, problemKey } from '../src/shared/managerProblem'
import { failureAlerts, mergeAlerts, settleAlerts } from '../src/main/modules/ai-manager/watch'
import { downloadReference, referenceOrLocal } from '../src/main/modules/ai-manager/viralWork'

const now = Date.UTC(2026, 11, 23, 4, 40)
const HOUR = 3_600_000
const LOCALES = ['zh-CN', 'en-US', 'vi-VN', 'id-ID', 'ms-MY', 'th-TH', 'ja-JP', 'ko-KR']

function testWords() {
  for (const raw of ['INBOX_WRONG_CHAT', 'INBOX_SEND_UNSURE:INBOX_WRONG_CHAT', 'OUTREACH_VERIFY', 'CREATOR_HUB_LOGIN_EXPIRED:inbox', 'INBOX_SOMETHING_NEW', 'Error: OUTREACH_DM_FAILED', '参考视频没下载下来：fetch failed', '没有一条视频合格：无法连接云端服务：fetch failed']) {
    assert.doesNotMatch(plainProblem(raw), /[A-Za-z]/, raw)
    assert.equal(plainProblem(plainProblem(raw)), plainProblem(raw))
  }
  assert.equal(problemKey('INBOX_SEND_UNSURE:INBOX_WRONG_CHAT'), 'unsure', '可能已经发出去的，不能说成没发')
  assert.equal(plainProblem('第一张画面试了 3 次都不合格'), '第一张画面试了 3 次都不合格')
  assert.equal(plainPauseReason('最近连续 3 次没做成（参考视频没下载下来：fetch failed）'), '最近连续 3 次没做成（网络断过，参考视频没下载下来）')
  for (const locale of LOCALES) {
    const read = (dir: string) => JSON.parse(readFileSync(`src/renderer/src/locales/${dir}/${locale}.json`, 'utf8'))
    const manager = read('ai-manager')
    for (const item of MANAGER_PROBLEMS) {
      assert.ok(manager.problem[item.key], `${locale} ${item.key}`)
      if (locale === 'zh-CN') assert.equal(manager.problem[item.key], item.zh)
    }
    assert.ok(manager.alerts.failed.includes('{count}') && manager.alerts.failed.includes('{tool}') && manager.alerts.videos.includes('{count}') && manager.creators.agreed, locale)
    const hub = read('creator-hub')
    for (const code of ['NOT_CHECKED', 'NEW_MESSAGE', 'ALREADY_REPLIED', 'SEND_UNSURE', 'NEEDS_OWNER', 'WRONG_CHAT']) assert.ok(hub.inbox.errors[`INBOX_${code}`], `${locale} ${code}`)
    assert.ok(hub.outreach.errors.OUTREACH_VERIFY, locale)
  }
}

let seq = 0
const act = (tool: AiManagerAction['tool'], at: number, status: AiManagerAction['status'], key: string, result = '', extra: Partial<AiManagerAction> = {}): AiManagerAction => ({ id: `a${(seq += 1)}`, tool, at, status, key, result, title: '标题', reason: '', by: 'approved', ...extra })

function testMerge() {
  const lost = '参考视频没下载下来：fetch failed'
  const videos = [1, 2, 3].map((n) => act('variants', now - n * HOUR, 'failed', `v${n}`, lost))
  const [one, ...rest] = failureAlerts(videos, now)
  assert.equal(rest.length, 0)
  assert.equal(one!.title, '3 条参考视频没下载下来')
  assert.deepEqual(one!.problem, { key: 'videoOffline', count: 3, tool: 'variants' })
  // 后来同一类事又做成了：断网已经过去
  assert.deepEqual(failureAlerts(videos, now, [...videos, act('variants', now - 60_000, 'done', 'production:x')]), [])
  assert.equal(failureAlerts(videos, now, [...videos, act('creator_reply', now - 60_000, 'done', 'other')]).length, 1, '别的事做成了不算')
  // 不是断网的，别的做成了也还要提醒
  const bad = act('variants', now - HOUR, 'failed', 'v9', '点数不够了')
  assert.equal(failureAlerts([bad], now, [bad, act('variants', now, 'done', 'v8')]).length, 1)

  // 12-23 的真事：两次都没发出去，8 分钟后同一件回成了
  const key = 'creators:reply:s1:11@5,22@6'
  const twice = [act('creator_reply', now - 38 * 60_000, 'failed', key, 'INBOX_WRONG_CHAT'), act('creator_reply', now - 37 * 60_000, 'failed', key, 'INBOX_WRONG_CHAT')]
  const [reply] = failureAlerts(twice, now)
  assert.equal(failureAlerts(twice, now).length, 1, '同一件事试两次只算一件')
  assert.equal(reply!.title, '没做成：标题')
  assert.doesNotMatch(reply!.detail, /INBOX/)
  assert.deepEqual(failureAlerts([...twice, act('creator_reply', now - 30 * 60_000, 'done', key)], now), [])
  // 两位只回成一位：还要提醒；分两次都回成了才收起
  const first = act('creator_reply', now - 30 * 60_000, 'done', 'creators:reply:s1:11@5')
  assert.equal(failureAlerts([...twice, first], now).length, 1)
  assert.equal(failureAlerts([...twice, act('creator_reply', now - 30 * 60_000, 'done', key, '', { unsent: ['22@6'] })], now).length, 1, '有一位还是没发出去')
  assert.deepEqual(failureAlerts([...twice, first, act('creator_reply', now - 20 * 60_000, 'done', 'creators:reply:s1:auto:22@9')], now), [])

  // 已经在「要注意」里的：旧写法和好了的收起来，没好的换成现在的件数
  const alert = (extra: Partial<AiManagerAlert>): AiManagerAlert => ({ id: 'x', at: now - HOUR, key: 'k', kind: 'action_failed', level: 'warning', title: '旧', detail: lost, ...extra })
  const settled = settleAlerts([alert({ key: 'action:old' }), alert({ key: one!.key, items: ['a1'] }), alert({ key: 'gmv', kind: 'ads_loss' })], { actions: videos, all: videos, paused: {}, now })
  assert.deepEqual(settled.map((item) => Boolean(item.acknowledgedAt)), [true, false, false])
  assert.equal(settled[1]!.title, '3 条参考视频没下载下来')
  // 点过「知道了」：没有新的就不再冒出来，又多一件才再提醒
  const seen = [alert({ ...one!, id: 'y', acknowledgedAt: now })]
  assert.equal(mergeAlerts(seen, failureAlerts(videos, now)).fresh.length, 0)
  assert.equal(mergeAlerts(seen, failureAlerts([...videos, act('variants', now, 'failed', 'v4', lost)], now)).fresh.length, 1)
}

function testAgreed() {
  const ask = { fromMe: true, text: 'Shop có mẫu nơ đang bán chạy, bạn có muốn quay thêm video không?' }
  const say = (...texts: string[]) => [ask, ...texts.map((text) => ({ fromMe: false, text }))]
  for (const text of ['ok shop', 'Ok ạ', 'Dạ vâng ạ', 'dạ', 'Được ạ', 'Oke b, gửi mẫu cho mình nhé', 'Dạ để em quay nha', 'Yes!', 'Sure, I will film it', '好的', 'Ok shop, có gửi mẫu không ạ?']) assert.equal(agreedToFilm(say(text)), true, text)
  for (const text of ['Dạ shop đang chạy mẫu nào ạ', 'Dạ, shop đang chạy mẫu nào ạ', 'Không ạ', 'Ok nhưng dạo này mình bận', 'ok để sau nhé', 'Cảm ơn shop', 'Mẫu vàng đẹp quá', 'Sorry, not now', '不好意思，最近忙', '']) assert.equal(agreedToFilm(say(text)), false, text)
  assert.equal(agreedToFilm(say('ok shop', 'cho mình xin mẫu')), true, '前面那句答应了也算')
  // 上一句不是请他拍：要授权码、道谢，都还是普通回复
  for (const text of [sparkMessageFor('VN', { title: 'Xinh', postedAt: now }), sparkMessageFor('US', { title: 'Cute', postedAt: now }), 'Cảm ơn bạn nhiều ❤️']) assert.equal(agreedToFilm([ask, { fromMe: true, text }, { fromMe: false, text: 'ok shop' }]), false, text)
  assert.equal(agreedToFilm([{ fromMe: false, text: 'ok shop' }]), false)
}

async function testRetry() {
  const waits: number[] = []
  const wait = async (ms: number) => { waits.push(ms) }
  const run = (errors: string[]) => { let n = 0; return downloadReference('7700000000000000001', async () => { const error = errors[n++]; return { creativeId: '1', shareUrl: '', ...(error ? { status: 'failed' as const, error } : { status: 'completed' as const, localVideoPath: 'a.mp4' }) } }, wait).then((path) => [path, n], (error) => [error.message, n]) }
  assert.deepEqual(await run(['fetch failed']), ['a.mp4', 2])
  assert.deepEqual(await run(['fetch failed', 'fetch failed', 'fetch failed', 'fetch failed']), ['参考视频没下载下来：fetch failed', 3])
  assert.deepEqual(await run(['视频已删除', '视频已删除']), ['参考视频没下载下来：视频已删除', 1], '不是断网的不重试')
  assert.deepEqual(waits, [5000, 5000, 20000])
  // 下载那边自己试过几次以后的说法，也认得是断网
  const blip = '网络断断续续，试了几次都没连上下载接口，请稍后再试'
  assert.deepEqual(await run([blip]), ['a.mp4', 2])
  assert.equal(problemKey(`参考视频没下载下来：${blip}`), 'videoOffline')
}

async function testSwapReference() {
  const [first, second, third] = ['7700000000000000001', '7700000000000000002', '7700000000000000003']
  const others = async () => ['radar:douyin-1', first, second, third].map((creativeId) => ({ creativeId, productId: 'p', kind: 'earring' as const, source: 'ad' as const, orders: 9, roi: 3, why: '' }))
  const asked: string[] = []
  const local = (have: string[]) => async (id: string) => { asked.push(id); return have.includes(id) ? `${id}.mp4` : undefined }
  const down = async () => { throw new Error('参考视频没下载下来：fetch failed') }
  assert.deepEqual(await referenceOrLocal(first, async () => { throw new Error('下得到就不用找别的') }, async (id) => `${id}.mp4`, local([])), { path: `${first}.mp4`, sourceRef: `creative-ad:${first}` })
  assert.deepEqual(await referenceOrLocal(first, others, down, local([first, third])), { path: `${third}.mp4`, sourceRef: `creative-ad:${third}`, swapped: true }, '记的是真正照着拍的那条')
  assert.deepEqual(asked, [second, third])
  // 没有能换的：照原来的原因报，连着没做成照样改等批准
  await assert.rejects(referenceOrLocal(first, others, down, local([])), /参考视频没下载下来：fetch failed/)
  await assert.rejects(referenceOrLocal(first, async () => { throw new Error('读不到') }, down, local([])), /fetch failed/)
}

async function main() {
  testWords()
  testMerge()
  testAgreed()
  await testRetry()
  await testSwapReference()
  console.log('ai-manager problems smoke ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
