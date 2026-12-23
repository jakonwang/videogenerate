// 总览「今天做了什么 / 要你处理的」：后来做成的不算没做成、同类失败合成一条、不露视频编号、8 种语言都有
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { AiManagerAction, AiManagerDigestLine } from '../src/shared/aiManager'
import { dailyDigest } from '../src/main/modules/ai-manager/review'
import { digestText } from '../src/renderer/src/ui/views/ai-manager/useAiManager'

const LOCALES = ['zh-CN', 'en-US', 'vi-VN', 'id-ID', 'ms-MY', 'th-TH', 'ja-JP', 'ko-KR']
const translator = (locale: string) => {
  const manager = JSON.parse(readFileSync(`src/renderer/src/locales/ai-manager/${locale}.json`, 'utf8'))
  return (key: string, values: Record<string, unknown> = {}) => {
    const text = key.replace(/^aiManager\./, '').split('.').reduce((node, part) => node?.[part], manager)
    assert.equal(typeof text, 'string', `${locale} 缺 ${key}`)
    return String(text).replace(/\{(\w+)\}/g, (_, name) => { assert.ok(name in values, `${key} 缺 ${name}`); return String(values[name]) })
  }
}
const zh = translator('zh-CN')
const show = (lines: AiManagerDigestLine[], t = zh) => lines.map((line) => digestText(line, t))

const now = new Date(2026, 11, 23, 14, 0).getTime()
const today = '2026-12-23'
const MIN = 60_000
let seq = 0
const act = (tool: AiManagerAction['tool'], ago: number, status: AiManagerAction['status'], title: string, key: string, result = '', extra: Partial<AiManagerAction> = {}): AiManagerAction => ({ id: `a${(seq += 1)}`, tool, at: now - ago * MIN, status, title, key, result, reason: '', by: 'approved', ...extra })
const digest = (actions: AiManagerAction[], extra: Partial<Parameters<typeof dailyDigest>[0]> = {}) => dailyDigest({ today, now, actions, dailyProfit: [], currency: 'VND', brakes: [], pending: [], ...extra })

const replyKey = 'creators:reply:s1:11@5,22@6'
const wrongChat = [act('creator_reply', 178, 'failed', '2 位达人的消息要你来定', replyKey, 'INBOX_WRONG_CHAT'), act('creator_reply', 177, 'failed', '2 位达人的消息要你来定', replyKey, 'INBOX_WRONG_CHAT')]
const lost = '参考视频没下载下来：fetch failed'
const hits = ['7632944159057267988', '7651240818984094996'].map((id, i) => act('variants', 250 + i, 'failed', `照爆款「${id}」多做几条`, `autopilot:scale_winner:${id}`, lost))
const products: Record<string, string> = { 'autopilot:scale_winner:7632944159057267988': 'A-67' }
const productOf = (key: string) => products[key]

// 12-23 的真事：11:03 没发出去，11:10 回成了；断网没下载的，后来每天出片又做成了
const replied = act('creator_reply', 170, 'done', '2 位达人的消息要你来定', replyKey)
const again = act('creator_reply', 60, 'done', '1 位达人的消息要你来定', 'creators:reply:s1:11@9')
const produced = act('variants', 30, 'done', '每天出片：给「A-104」做一条', 'production:p:7715972906576039186')
const good = digest([...wrongChat, ...hits, replied, again], { allActions: [...wrongChat, ...hits, replied, again, produced], production: '今天出片 17/20' })
assert.deepEqual(show(good.done), ['今天出片 17/20', '回了 2 位达人的消息'])

// 还没好的：两次只算一件，同样原因的合成一条，单独一条的写款号
assert.deepEqual(show(digest(wrongChat).done), ['没做成：回 2 位达人的消息'])
assert.deepEqual(show(digest(hits).done), ['2 条参考视频没下载下来'])
assert.deepEqual(show(digest(hits.slice(0, 1), { productOf }).done), ['没做成：照「A-67」的爆款视频多做几条'])
assert.deepEqual(show(digest(hits.slice(1), { productOf }).done), ['没做成：照爆款视频多做几条'], '查不到款号也不露编号')
assert.deepEqual(show(digest([act('variants', 9, 'failed', '甲', 'x', '点数不够了'), act('variants', 8, 'failed', '乙', 'y', '点数不够了')]).done), ['「出素材变体」有 2 件没做成'])
assert.deepEqual(show(digest([act('creator_reply', 5, 'done', '回复', replyKey, '', { unsent: ['22@6'] })]).done), ['回了 1 位达人的消息'], '没发出去的不算')

const pending = [
  { status: 'pending' as const, key: 'autopilot:replenish:7702276193264864520', title: '照「7702276193264864520」给「A-235」补一批变体' },
  { status: 'pending' as const, key: 'autopilot:scale_winner:7715827114976480530', title: '照「7715827114976480530」给「A-152」出一条' },
  { status: 'pending' as const, key: 'other', title: '看看「7715827114976480530」' },
  { status: 'pending' as const, key: 'cost:all', title: '3 个商品没填成本，算不出利润' },
]
const todo = digest([], { pending }).todo
assert.deepEqual(show(todo), ['等你点头：给「A-235」补一批新视频', '等你点头：照爆款视频给「A-152」出一条', '等你点头：看看这条视频（另外还有 1 条）'])

// 缺真实尺寸的几款合成一条，每款点了去填；排在等你点头的前面
const sized = digest([], { pending, needSize: [{ productId: 'p1', name: 'A-168' }, { productId: 'p2', name: 'A-109' }, { productId: 'p3', name: '' }] }).todo
assert.equal(show(sized)[0], '这几款填上真实尺寸才能继续出片：A-168、A-109、p3')
assert.equal(sized.length, 3)
assert.deepEqual((sized[0] as any).links[0], { text: 'A-168', route: '/products/p1?fill=size' })
for (const locale of LOCALES) assert.match(show(sized, translator(locale))[0]!, /A-168、A-109/)

// 重启后先摆上的旧内容是纯文字
assert.deepEqual(show(['没做成：照爆款「7632944159057267988」多做几条']), ['没做成：照爆款「尾号 7988 的视频」多做几条'])

for (const locale of LOCALES) {
  const t = translator(locale)
  const lines: AiManagerDigestLine[] = [...todo, ...digest(hits).done, ...digest(hits.slice(0, 1), { productOf }).done, ...digest(hits.slice(1)).done, ...digest(wrongChat).done, ...good.done, { lead: 'running', key: 'more', values: { product: 'A-1' } }, { lead: 'undone', key: 'one', values: { product: 'A-1' } }]
  for (const text of show(lines, t)) assert.doesNotMatch(text, /\d{12,}|[{}|@]/, `${locale} ${text}`)
  t('aiManager.videoTail', { tail: '1234' })
}
console.log('ai-manager digest smoke ok')
