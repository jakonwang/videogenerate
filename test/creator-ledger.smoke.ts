// 第五期：达人一本账 / 名单 / 看板 / 升降级 / 授权码 纯函数冒烟测试
import assert from 'node:assert/strict'
import { CREATOR_HUB_DEFAULT_SETTINGS, type CreatorHubCrmRow, type CreatorHubOrder, type CreatorHubSample, type CreatorHubVideo } from '../src/shared/creatorHub'
import { buildLedger, cleanLevelRules, findSparkCode, inSmartList, LEVEL_RULES_DEFAULT, ledgerBoard, ledgerTotals, levelChanges, matchFilter, nextStep, previewRules, worthAds } from '../src/shared/creatorLedger'

const DAY = 86_400_000
const now = Date.UTC(2026, 11, 18)
const shop = 's1'

const crm = (id: string, extra: Partial<CreatorHubCrmRow> = {}): CreatorHubCrmRow => ({
  key: `${shop}:${id}`, shopId: shop, creatorId: id, creatorHandle: id, creatorNickname: id.toUpperCase(), followers: 5000,
  gmv: 0, commission: 0, orders: 0, videos: 0, lives: 0, samplesShipped: 0, fulfilled: 0, overdue: 0, sampleCost: 0, score: 40, tier: 'C', tags: [], blocked: false, ...extra,
})
const sample = (id: string, creatorId: string, productId: string, createdAt: number, stage: CreatorHubSample['stage'] = 'awaiting_content'): CreatorHubSample => ({
  id: `${shop}:${id}`, shopId: shop, applyId: id, creatorId, creatorHandle: creatorId, creatorNickname: creatorId, followers: 5000, productId, productTitle: `P${productId}`, skuId: `${productId}-1`,
  status: 0, stage, hasSampleOrder: stage !== 'pending_review', createdAt, platformOverdue: false, stageSince: createdAt + 3 * DAY,
} as CreatorHubSample)
const order = (id: string, creatorId: string, productId: string, createdAt: number, unitPrice: number, quantity: number, commission: number): CreatorHubOrder => ({
  id: `${shop}:${id}`, shopId: shop, orderId: id, skuId: `${productId}-1`, productId, productTitle: `P${productId}`, creatorId, creatorHandle: creatorId, creatorNickname: creatorId,
  contentType: 'video', createdAt, unitPrice, quantity, amount: unitPrice * quantity, refundQuantity: 0, returnQuantity: 0, settlementStatus: 0, commissionBase: 0, estCommission: commission, estAdsCommission: 0,
})
const video = (id: string, creatorId: string, productId: string, postedAt: number, gmv: number, finishRate = 0.02): CreatorHubVideo => ({
  id: `${shop}:${id}`, shopId: shop, itemId: id, title: `v${id}`, postedAt, creatorId, creatorHandle: creatorId, creatorNickname: creatorId, followers: 5000, productIds: [productId], productTitles: [`P${productId}`],
  gmv, orders: 1, itemsSold: 1, views: 1000, likes: 0, comments: 0, shares: 0, refundedGmv: 0, refundedItems: 0, commission: 0, finishRate, gpm: 0,
} as CreatorHubVideo)

const costs = [
  { id: `${shop}:p1:*`, shopId: shop, productId: 'p1', unitCost: 20_000, shippingCost: 5_000, updatedAt: now },
]

// star：寄了 2 个样（p1 有成本，p2 没有），发了视频，出了单 → 升 A、进复投
// lazy：寄了 3 个样，到期都没发视频 → 降 C、提示拉黑
// fresh：只被邀约过
// todo：名单里还没往来
const input = {
  crm: [crm('star', { tier: 'B', gmv: 1, orders: 1, videos: 2 }), crm('lazy', { tier: 'B' }), crm('fan', { followers: 50_000, videos: 1 })],
  samples: [
    sample('a1', 'star', 'p1', now - 40 * DAY), sample('a2', 'star', 'p2', now - 20 * DAY),
    sample('b1', 'lazy', 'p1', now - 90 * DAY), sample('b2', 'lazy', 'p1', now - 80 * DAY), sample('b3', 'lazy', 'p1', now - 70 * DAY),
    sample('c1', 'fan', 'p1', now - 50 * DAY),
  ],
  orders: [order('o1', 'star', 'p1', now - 10 * DAY, 100_000, 50, 300_000), order('o2', 'star', 'p2', now - 5 * DAY, 80_000, 5, 20_000)],
  costs,
  videos: [video('v1', 'star', 'p1', now - 30 * DAY, 4_000_000), video('v2', 'fan', 'p1', now - 40 * DAY, 0, 0.09), video('v3', 'star', 'p2', now - 3 * DAY, 400_000)],
  marks: { [`${shop}:fresh`]: { invitedAt: now - 20 * DAY }, [`${shop}:star`]: { invitedAt: now - 45 * DAY } },
  local: { [`${shop}:lazy`]: { level: 'B' as const } },
  replied: new Set([`${shop}:fresh`]),
  extra: [{ key: `${shop}:todo`, shopId: shop, creatorId: 'todo', handle: 'todo', nickname: 'TODO', followers: 100 }, { key: `${shop}:fresh`, shopId: shop, creatorId: 'fresh', handle: 'fresh', nickname: 'F', followers: 800 }],
  settings: CREATOR_HUB_DEFAULT_SETTINGS,
  rules: LEVEL_RULES_DEFAULT,
  now,
}
const { rows, detail } = buildLedger(input)
const by = (id: string) => rows.find((row) => row.creatorId === id)!

// 一本账
const star = by('star')
assert.equal(star.gmv, 100_000 * 50 + 80_000 * 5)
assert.equal(star.commission, 320_000)
assert.equal(star.productCost, 25_000 * 50, '没成本的 p2 不算商品成本')
assert.equal(star.costMissing, true)
assert.equal(star.samplesShipped, 2)
assert.equal(star.sampleCost, 25_000, '只有 p1 的样品有成本')
assert.equal(star.net, star.gmv - star.productCost - star.sampleCost - star.commission)
assert.ok(star.roi! > 100)
assert.equal(star.gmv30, star.gmv)
assert.equal(star.level, 'A', '回本 ≥ 5 倍升 A')
assert.equal(star.repeat, true)
assert.equal(star.stage, 'longterm')

const lazy = by('lazy')
assert.equal(lazy.noVideo, 3)
assert.equal(lazy.level, 'C')
assert.equal(lazy.blockHint, true)
assert.equal(lazy.stage, 'shipped')
assert.equal(nextStep(lazy), 'drop')

assert.equal(by('fresh').stage, 'invited')
assert.equal(by('todo').stage, 'todo')
assert.equal(by('fan').stage, 'posted')
assert.equal(nextStep(by('todo')), 'invite')

// 等级变化：lazy 原来存的是 B
assert.deepEqual(levelChanges(rows, input.local), [{ key: `${shop}:lazy`, from: 'B', to: 'C' }])

// 手动定的等级不被规则改
const manual = buildLedger({ ...input, local: { [`${shop}:lazy`]: { levelManual: 'A' } } }).rows.find((row) => row.creatorId === 'lazy')!
assert.equal(manual.level, 'A')

// 明细：按商品拆开、时间线
const d = detail(`${shop}:star`)!
assert.equal(d.products.length, 2)
assert.equal(d.products.find((p) => p.productId === 'p1')!.orders, 1)
assert.equal(d.products.find((p) => p.productId === 'p1')!.videos, 1)
assert.deepEqual(d.timeline.map((e) => e.kind), ['invite', 'apply', 'ship', 'video', 'order'])
assert.equal(d.next, 'inviteNew')

// 智能名单
assert.equal(inSmartList(star, 'sold30'), true)
assert.equal(inSmartList(star, 'repeat'), true)
assert.equal(inSmartList(star, 'roi3'), true)
assert.equal(inSmartList(lazy, 'noVideo'), true)
assert.equal(inSmartList(by('fresh'), 'repliedNoDeal'), true)
assert.equal(inSmartList(by('fan'), 'bigNoSale'), true)
assert.equal(matchFilter(star, { level: 'A', gmvMin: 1_000_000 }), true)
assert.equal(matchFilter(lazy, { level: 'A' }), false)
assert.equal(matchFilter(lazy, { noVideo: true, stage: 'shipped' }), true)

// 合计
const totals = ledgerTotals(rows)
assert.equal(totals.creators, rows.length)
assert.equal(totals.costMissing, 1)

// 看板
const board = ledgerBoard(rows, now)
assert.deepEqual(board.map((c) => c.count), [1, 1, 0, 1, 1, 0, 1])
assert.equal(board.find((c) => c.stage === 'shipped')!.stuck!.count, 1)
assert.equal(board.find((c) => c.stage === 'invited')!.stuck!.count, 1, '邀约 20 天没接受算卡住')
assert.ok(board.find((c) => c.stage === 'longterm')!.month! > 0)
// 转化率：走到「已发视频」及以后的有 2 个（star、fan），走到「已出单」及以后的 1 个
assert.equal(board.find((c) => c.stage === 'posted')!.rate, 0.5)

// 规则清洗和预览
const rules = cleanLevelRules({ downC: { on: true, noVideo: 0 }, upA: { on: true, gmv30: -5, roi: 'x' as never } })
assert.equal(rules.downC.noVideo, 2, '0 次不行，回默认')
assert.equal(rules.upA.gmv30, LEVEL_RULES_DEFAULT.upA.gmv30)
const preview = previewRules(rows.map((row) => ({ ...row, level: 'B' as const })), { [`${shop}:star`]: 'B', [`${shop}:lazy`]: 'B' }, LEVEL_RULES_DEFAULT, now)
assert.deepEqual(preview.up.map((r) => r.creatorId), ['star'])
assert.ok(preview.down.some((r) => r.creatorId === 'lazy'))
assert.deepEqual(preview.block.map((r) => r.creatorId), ['lazy'])
const off = previewRules(rows, {}, { ...LEVEL_RULES_DEFAULT, blockHint: { on: false, noVideo: 3 } }, now)
assert.equal(off.block.length, 0)

// 授权码
assert.equal(findSparkCode('mã đây nha #E4fZ2Ab9QxL0pqRs7tUvWx8yZ1aB2cD3eF4gH5iJ6kL= cảm ơn'), '#E4fZ2Ab9QxL0pqRs7tUvWx8yZ1aB2cD3eF4gH5iJ6kL=')
assert.equal(findSparkCode('#viral #bongtai'), undefined)
const worth = worthAds([
  ...input.videos,
  video('w1', 'fan', 'p1', now - 40 * DAY, 50_000, 0.09),
  { ...video('w2', 'fan', 'p1', now - 40 * DAY, 50_000, 0.5), views: 12 },
  video('w3', 'fan', 'p1', now - 200 * DAY, 50_000, 0.09),
], now)
assert.ok(worth.has(`${shop}:v1`), '成交第一')
assert.ok(!worth.has(`${shop}:v2`), '完播率高但没成交')
assert.ok(worth.has(`${shop}:w1`), '完播率 9% 有成交')
assert.ok(!worth.has(`${shop}:w2`), '播放太少')
assert.ok(!worth.has(`${shop}:w3`), '太老')
assert.ok(!worth.has(`${shop}:v3`))

// 平台把寄了样到期没交视频的标成「取消」：照样算寄样和超期；「已完成」算交了视频
{
  const cancelled = { ...sample('x1', 'ghost', 'p1', now - 90 * DAY, 'cancelled'), hasSampleOrder: true }
  const neverShipped = { ...sample('x2', 'ghost', 'p1', now - 90 * DAY, 'cancelled'), hasSampleOrder: false }
  const done = sample('y1', 'done', 'p1', now - 90 * DAY, 'completed')
  const out = buildLedger({ ...input, crm: [crm('ghost'), crm('done')], samples: [cancelled, neverShipped, done], orders: [], videos: [], marks: {}, local: {}, extra: [] })
  const ghost = out.rows.find((row) => row.creatorId === 'ghost')!
  assert.equal(ghost.applied, 1, '没寄出的取消不算')
  assert.equal(ghost.samplesShipped, 1)
  assert.equal(ghost.noVideo, 1)
  assert.equal(ghost.stage, 'shipped')
  const d2 = out.rows.find((row) => row.creatorId === 'done')!
  assert.equal(d2.videos, 1)
  assert.equal(d2.stage, 'posted')
  assert.equal(d2.noVideo, 0)
}

console.log('creator-ledger smoke ok')
