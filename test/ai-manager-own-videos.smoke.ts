import assert from 'node:assert/strict'
import { adsDataSteady, ownVideoBoard, ownVideoLine } from '../src/main/modules/ai-manager/ownVideos'

const now = Date.now()
const vid = (n: number) => String((BigInt(Math.floor(now / 1000) - 86_400) << 32n) + BigInt(n))
const post = (n: number, extra = {}) => ({ id: String(n), state: 'published', updatedAt: now, tiktokVideoId: vid(n), videoTitle: 'bong tai xinh', ...extra })
const shop = { cost: 1000, revenue: 4000, orders: 100 } // 平均 10 块一单，ROI 4
const board = ownVideoBoard({
  now, shop,
  posts: [post(1, { sourceRef: 'viral:a' }), post(2), post(3), post(4), post(5, { state: 'draft' }), { id: '6', state: 'published', updatedAt: now }, { id: '7', state: 'published', updatedAt: now - 100 * 86_400_000 }, post(1, { id: '8' })],
  creatives: [{ creativeId: vid(1), spend: 50, revenue: 300, orders: 5 }, { creativeId: vid(2), spend: 40, revenue: 0, orders: 0 }, { creativeId: vid(3), spend: 5, revenue: 0, orders: 0 }, { creativeId: vid(4), spend: 0, revenue: 0, orders: 0 }],
})
assert.deepEqual(board.videos.map((v) => v.verdict), ['winner', 'weak', 'early'], '花得少的不能下结论')
assert.deepEqual([board.posted, board.identified, board.measured, board.sold], [6, 5, 3, 1], '同一条视频只算一次成绩')
assert.equal(board.lines.find((l) => l.line === 'viral')!.orders, 5)
assert.equal(ownVideoLine({ sourceVideoPath: 'E:\\x\\plugin-live-photo\\a.mp4' }), 'livephoto')
assert.equal(ownVideoBoard({ now, shop, creatives: [], posts: [post(1, { tiktokVideoId: undefined, scheduleAt: new Date(now + 3_600_000).toISOString() })] }).posted, 0, '排在以后的还没发')
const days = ['2026-12-20', '2026-12-21', '2026-12-22']
const rows = days.map((statDay) => ({ statDay, cost: 1 }))
assert.equal(adsDataSteady(rows, days, '2026-12-22'), true)
assert.equal(adsDataSteady(rows.slice(1), days, '2026-12-22'), false, '断过一天')
assert.equal(adsDataSteady(rows, days, '2026-12-23'), false, '没到昨天')
console.log('ai-manager-own-videos smoke passed')
