/** 直播看板的算法：达人 / 自己直播、主推款、取消变多、停播。 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildLiveBoard, cancelClue, type BuildLiveBoardInput, type LiveBoardLine } from '../src/shared/liveBoard'
import { shiftDate } from '../src/shared/sellerInventory'

const through = '2026-12-22'
let n = 0
const line = (patch: Partial<LiveBoardLine> & { ago?: number } = {}): LiveBoardLine => { const { ago = 0, ...rest } = patch; return { shopKey: 's1', orderId: String(++n), code: 'A-1', name: '耳环', productId: 'p1', date: shiftDate(through, -ago), quantity: 1, amount: 100, status: 122, liveCreator: 'anna', affiliate: true, ...rest } }
const many = (count: number, patch: Parameters<typeof line>[0] = {}) => Array.from({ length: count }, () => line(patch))
const base: BuildLiveBoardInput = { through, dataFrom: '2026-10-01', days: 7, shops: [{ key: 's1', name: '一店', currency: 'VND' }, { key: 's2', name: '二店', currency: 'VND' }], lines: [], ownDays: [], ads: [], stock: new Map([['A-1', 100], ['A-2', 100], ['A-3', 2], ['A-4', 100], ['A-5', 100]]), margins: new Map([['p1', 0.3], ['p2', null], ['p4', 0.4]]), currency: 'VND', factor: () => 1 }
const build = (patch: Partial<BuildLiveBoardInput>) => buildLiveBoard({ ...base, ...patch })

const board = build({
  lines: [
    ...many(8), ...many(2, { status: 140 }), ...many(5, { ago: 8 }), ...many(3, { status: 100 }), line({ date: '2026-12-23' }),
    ...many(20, { code: 'A-2', productId: 'p2' }), ...many(6, { code: 'A-3' }), ...many(20, { code: 'A-4', productId: 'p4' }), ...many(20, { code: 'A-4', productId: 'p4', status: 140 }), ...many(4, { code: 'A-5' }), ...many(4, { code: 'A-5', status: 140 }),
    ...many(3, { liveCreator: undefined, affiliate: false }),
  ],
  ownDays: [{ shopKey: 's1', date: through, gmv: 500 }, { shopKey: 's1', date: '2026-12-10', gmv: 250 }],
  ads: [{ campaignId: 'l1', name: '手链项链_20261217155405', shopKey: 's1', date: through, cost: 100, revenue: 500, orders: 9 }],
})
assert.equal(board.from, '2026-12-16')
assert.deepEqual([board.creator.gmv, board.creator.orders, board.creator.prevGmv], [8400, 84, 500], '没付款、今天的、不是直播的都不算')
assert.deepEqual([board.own.gmv, board.own.prevGmv, board.own.cancelRate, board.own.orders], [500, 250, null, null], '自己直播的取消率拆不开')
assert.deepEqual([board.ads.spend, board.ads.roi, board.ads.prevSpend], [100, 5, 0])
assert.deepEqual(board.rooms.map((item) => [item.kind, item.name, item.cancelRate === null, item.adRoi]), [['creator', 'anna', false, undefined], ['own', '手链项链', true, 5]])
assert.equal(board.rooms[0]!.topStyle, 'A-4')
assert.deepEqual(board.styles.map((item) => [item.code, item.advice]), [['A-1', 'push'], ['A-2', 'unknownProfit'], ['A-4', 'cancelHigh'], ['A-5', 'watch'], ['A-3', 'noStock']], '不到 30 单只说先看着')
assert.equal(build({ dataFrom: '2026-12-15', lines: many(1) }).creator.prevGmv, null, '上一段不完整就不比')
assert.equal(build({}).creator.cancelRate, null)

// 异常
const alerts = build({
  lines: [
    ...many(18, { code: 'A-5' }), ...many(18, { code: 'A-5', status: 140 }), ...many(36, { code: 'A-5', ago: 15 }), ...many(4, { code: 'A-5', ago: 15, status: 140 }),
    ...many(6, { code: 'A-3' }), ...many(20, { code: 'A-3', status: 140 }),
    ...many(15, { liveCreator: undefined, affiliate: false }), ...many(18, { liveCreator: undefined, affiliate: false, status: 140 }),
    ...many(15, { liveCreator: undefined, affiliate: false, shopKey: 's2' }), ...many(18, { liveCreator: undefined, affiliate: false, shopKey: 's2', status: 140 }),
    ...many(30, { liveCreator: 'bella', ago: 9 }), ...many(30, { liveCreator: 'cara', ago: 6 }), ...many(5, { liveCreator: 'dora', ago: 20 }),
    ...many(30, { liveCreator: 'eve', ago: 12 }), line({ liveCreator: 'eve', shopKey: 's2', ago: 1 }),
  ],
  ownDays: [{ shopKey: 's1', date: through, gmv: 1 }],
}).alerts
assert.deepEqual(alerts.map((item) => (item.kind === 'cancel' ? ['cancel', item.style, item.source, item.cancelled, item.before] : ['silent', item.creator, item.days])).sort(), [
  ['cancel', 'A-1', 'mixed', 18, null], ['cancel', 'A-5', 'creator', 18, 0.1], ['silent', 'bella', 9],
], '没有自己直播的店不看混在一起的；播到别家店的不算停播；偶尔播一次的不提')

// 一单买两个规格是两行，只算一单：20 单 40 行不够下结论
const pair = many(20, { code: 'A-5', status: 140 }).flatMap((row) => [{ ...row, variant: 'x' }, { ...row, variant: 'y' }])
assert.equal(build({ lines: pair }).alerts.length, 0)
const pairs = build({ lines: many(30, { code: 'A-5', status: 140 }).flatMap((row) => [row, { ...row, variant: 'y' }]) })
assert.deepEqual(pairs.alerts.map((item) => item.kind === 'cancel' && [item.orders, item.cancelled]), [[30, 30]])

// 取消集中在哪：一个规格、一个直播号；到处都差不多就说看不出；没取消过不说
const named = (key: string) => key
const white = [...many(8, { variant: '白', status: 140 }), ...many(2, { variant: '白' }), ...many(1, { variant: '粉', status: 140 }), ...many(9, { variant: '粉' })]
assert.deepEqual(cancelClue(white, named), { kind: 'variant', name: '白', cancelled: 8, orders: 10, rate: 0.8, rest: 0.1 })
assert.equal(cancelClue([...many(6, { status: 140 }), ...many(6, { liveCreator: 'bob' })], named)!.kind, 'creator')
assert.equal(cancelClue([...many(5, { quantity: 4, status: 140 }), ...many(9)], named)!.kind, 'bulk')
assert.equal(cancelClue([...many(5, { variant: '白', status: 140 }), ...many(5, { variant: '白' }), ...many(5, { variant: '粉', status: 140 }), ...many(5, { variant: '粉' })], named), null)
assert.equal(cancelClue(many(9), named), null)
assert.equal(board.styles.find((item) => item.code === 'A-4')!.clue, null)
assert.equal(board.styles.find((item) => item.code === 'A-1')!.clue, undefined)

// 达人订单没同步到最新的店不报停播；广告账户币种和店铺不一样要各换各的
const stopped = many(30, { liveCreator: 'bella', ago: 9 })
assert.equal(build({ lines: stopped }).alerts.length, 1)
assert.equal(build({ lines: stopped, staleShops: new Set(['s1']) }).alerts.length, 0)
assert.equal(build({ factor: (currency) => (currency === 'USD' ? 7 : 1), ads: [{ campaignId: 'l', name: 'x', shopKey: 's1', currency: 'USD', date: through, cost: 10, revenue: 50, orders: 1 }] }).ads.spend, 70)

// 文案：8 种语言的键一样
const keys = (value: unknown, path = ''): string[] => (typeof value === 'string' ? [path] : Object.entries(value as object).flatMap(([key, item]) => keys(item, `${path}.${key}`)))
const read = (locale: string) => JSON.parse(readFileSync(new URL(`../src/renderer/src/locales/live-board/${locale}.json`, import.meta.url), 'utf8'))
const zh = keys(read('zh-CN')).sort()
for (const locale of ['en-US', 'vi-VN', 'th-TH', 'ms-MY', 'id-ID', 'ja-JP', 'ko-KR']) assert.deepEqual(keys(read(locale)).sort(), zh, locale)
console.log('live board smoke passed')
