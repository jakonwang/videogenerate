// 第五期：达人一本账 / 名单 / 看板 / 升降级 / 授权码 纯函数冒烟测试
import assert from 'node:assert/strict'
import { CREATOR_HUB_DEFAULT_SETTINGS, type CreatorHubCrmRow, type CreatorHubOrder, type CreatorHubSample, type CreatorHubVideo } from '../src/shared/creatorHub'
import { costKey, isShipped, sampleCostParts } from '../src/shared/creatorHubFulfillment'
import { buildMoneyLines, cleanMoneyDays, finishMoney, isDeadOrder, keptRatio, looseOrderKey, moneyState, moneyWindow, orderCommissions, sortMoneyRows, sumMoneys, tallyMoney, type CreatorMoneyRow, type MoneyFacts, type OrderPart, type OrderSettlement } from '../src/shared/creatorMoney'
import { buildLedger, cleanLevelRules, findSparkCode, inSmartList, isQuiet, LEVEL_RULES_DEFAULT, ledgerAction, ledgerBoard, ledgerTotals, levelChanges, matchFilter, nextStep, previewRules, repeatOutOf, ruleLevel, withRepeat, worthAds } from '../src/shared/creatorLedger'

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
/** 底账：没有结算单时平台扣费按 fallback 估 */
const facts = (samples: CreatorHubSample[], orders: CreatorHubOrder[], fee = 0.1): MoneyFacts => {
  const byId = new Map(costs.map((item) => [item.id, item]))
  return {
    lines: buildMoneyLines({ orders, settlements: new Map(), parts: new Map(), costOf: (o) => byId.get(costKey(o.shopId, o.productId!))?.unitCost ?? null, fallbackFeeRate: fee }).lines,
    samples: samples.filter((item) => isShipped(item)).map((item) => { const cost = sampleCostParts(item, byId); return { id: item.id, shopId: shop, creatorId: item.creatorId, productId: item.productId, title: item.productTitle, at: item.createdAt + 3 * DAY, goods: cost?.goods, shipping: cost?.shipping } }),
    ads: [],
  }
}
const all = { start: 0, end: now + DAY }
const SAMPLES = [
    sample('a1', 'star', 'p1', now - 40 * DAY), sample('a2', 'star', 'p2', now - 20 * DAY),
    sample('b1', 'lazy', 'p1', now - 90 * DAY), sample('b2', 'lazy', 'p1', now - 80 * DAY), sample('b3', 'lazy', 'p1', now - 70 * DAY),
    sample('c1', 'fan', 'p1', now - 50 * DAY),
  ]
const ORDERS = [order('o1', 'star', 'p1', now - 10 * DAY, 100_000, 50, 300_000), order('o2', 'star', 'p2', now - 5 * DAY, 80_000, 5, 20_000)]
const input = {
  crm: [crm('star', { tier: 'B', gmv: 1, orders: 1, videos: 2 }), crm('lazy', { tier: 'B' }), crm('fan', { followers: 50_000, videos: 1 })],
  samples: SAMPLES,
  money: facts(SAMPLES, ORDERS),
  range: all,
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
assert.equal(star.productCost, 20_000 * 50, '没成本的 p2 不算商品成本；寄样运费不算进卖出去的商品')
assert.equal(star.fee, star.gmv * 0.1)
assert.equal(star.costMissing, true)
assert.equal(star.samplesShipped, 2)
assert.equal(star.sampleCost, 25_000, '只有 p1 的样品有成本')
assert.equal(star.back, star.gmv - star.productCost - star.fee)
assert.equal(star.invest, star.sampleCost + star.commission)
assert.equal(star.net, star.back - star.invest)
assert.equal(star.roi, undefined, '成本没填全不给倍数')
assert.equal(star.sampleBack, undefined)
assert.equal(star.ruleUnsure, true)
assert.equal(star.gmv30, star.gmv)
assert.equal(star.level, 'A', '近 30 天成交到标准升 A')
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

// 你移出过复投名单的，够条件也不放回；等级照样算
const movedOut = buildLedger({ ...input, local: { [`${shop}:star`]: { repeatOff: true } } }).rows.find((row) => row.creatorId === 'star')!
assert.deepEqual([movedOut.level, movedOut.repeat, movedOut.stage], ['A', false, 'ordered'])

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
assert.equal(inSmartList(star, 'roi3'), false, '算不准的不进回本名单')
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
  const cancelled = { ...sample('x1', 'ghost', 'p1', now - 90 * DAY, 'cancelled'), hasSampleOrder: true, fulfillmentExpireAt: now - 60 * DAY }
  const neverShipped = { ...sample('x2', 'ghost', 'p1', now - 90 * DAY, 'cancelled'), hasSampleOrder: false }
  const done = sample('y1', 'done', 'p1', now - 90 * DAY, 'completed')
  const out = buildLedger({ ...input, crm: [crm('ghost'), crm('done')], samples: [cancelled, neverShipped, done], money: facts([cancelled, neverShipped, done], []), videos: [], marks: {}, local: {}, extra: [] })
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

// 成本全、寄过样：倍数和净赚都按同一段时间
{
  const s = [sample('m1', 'pro', 'p1', now - 60 * DAY), sample('m2', 'pro', 'p1', now - 8 * DAY)]
  const o = [order('n1', 'pro', 'p1', now - 20 * DAY, 100_000, 2, 20_000), order('n2', 'pro', 'p1', now - 70 * DAY, 100_000, 1, 10_000)]
  const base = { ...input, crm: [crm('pro')], samples: s, money: facts(s, o), videos: [], marks: {}, local: {}, extra: [] }
  const month = { start: now - 30 * DAY, end: now }
  const { rows, detail } = buildLedger({ ...base, range: month })
  const pro = rows[0]!
  assert.equal(pro.gmv, 200_000, '只算近 30 天的单')
  assert.equal(pro.orders, 2, '一共出过几单不受时间段影响')
  assert.equal(pro.samples, 1, '寄出日在这段时间里的只有一份')
  assert.equal(pro.samplesShipped, 2)
  assert.equal(pro.back, 200_000 - 40_000 - 20_000)
  assert.equal(pro.invest, 25_000 + 20_000)
  assert.equal(pro.roi, 140_000 / 45_000)
  // 规则看近 90 天：毛利 210000 − 佣金 30000 − 样品 50000，是样品的 2.6 倍
  assert.equal(pro.ruleNet, 130_000)
  assert.equal(pro.sampleBack, 2.6)
  assert.equal(pro.level, 'C', '不到 5 倍、成交也没到标准，不升 A')
  const wide = buildLedger({ ...base, range: all }).rows[0]!
  assert.equal(wide.sampleBack, pro.sampleBack, '换天数不影响等级')
  assert.equal(wide.level, pro.level)
  const d = detail(pro.key)!
  assert.equal(d.products.reduce((sum, item) => sum + item.net, 0), pro.net, '按商品加起来等于合计')
  assert.equal(d.money.net, pro.net)
  // 达人表里没有这个人，也要有一行，合计才和总览对得上
  const orphan = buildLedger({ ...base, crm: [], samples: [], range: month }).rows
  assert.equal(orphan.length, 1)
  assert.equal(orphan[0]!.gmv, 200_000)
  // 只在他视频上花过广告、别的都没有：也要有一行，投入才和总览一样；没花钱的不凑数
  const adOnly = buildLedger({ ...base, range: month, money: { ...base.money, ads: [...base.money.ads, { shopId: shop, creatorId: 'adguy', productId: '', at: base.now - 2 * DAY, cost: 291 }, { shopId: shop, creatorId: 'zero', productId: '', at: base.now - 2 * DAY, cost: 0 }] } }).rows
  assert.equal(adOnly.length, rows.length + 1)
  const guy = adOnly.find((row) => row.creatorId === 'adguy')!
  assert.deepEqual([guy.adSpend, guy.invest, guy.net], [291, 291, -291])
  // 原来是 A、现在成本没填全算不准：先不降
  const lost = { ...facts(s, o), lines: facts(s, o).lines.map((line) => ({ ...line, cost: null })) }
  assert.equal(buildLedger({ ...base, money: lost, range: month, local: { [pro.key]: { level: 'A' } } }).rows[0]!.level, 'A')
}

/* ---------------- 投入和回报 creatorMoney */
{
  const base = order('9', 'c', 'p1', now - DAY, 100_000, 2, 20_000)
  // 取消和退款
  assert.equal(isDeadOrder({ ...base, settlementStatus: 303 }), true)
  assert.equal(isDeadOrder({ ...base, settlementStatus: 303, actualCommissionBase: 50_000 }), false)
  assert.equal(keptRatio({ ...base, settlementStatus: 303 }), 0)
  assert.equal(keptRatio({ ...base, refundQuantity: 1, returnQuantity: 1 }), 0.5, '同一件退货退款不扣两次')
  assert.equal(keptRatio({ ...base, commissionBase: 200_000, actualCommissionBase: 50_000 }), 0.25)
  assert.deepEqual(orderCommissions({ ...base, actualCommission: 18_000 }), { standard: 18_000, ads: 0 })
  assert.deepEqual(orderCommissions({ ...base, estCommission: 0, estAdsCommission: 6_000 }), { standard: 0, ads: 6_000 })

  // 真实结算：到手 140000 = 成交 200000 − 扣费 40000 − 佣金 20000，佣金不能扣两次
  const settled = (settlement: number, revenue = 200_000, done = true): Map<string, OrderSettlement> => new Map([[looseOrderKey('9', now - DAY), { settlement, revenue, settled: done }]])
  const run = (orders: CreatorHubOrder[], settlements: Map<string, OrderSettlement>, parts: Map<string, OrderPart[]> = new Map()) => buildMoneyLines({ orders, settlements, parts, costOf: () => 30_000 }).lines
  const [real] = run([base], settled(140_000))
  assert.equal(real!.fee, 40_000)
  assert.equal(real!.feeFrom, 'real')
  assert.equal(real!.cost, 60_000)
  assert.equal(run([base], settled(140_000, 200_000, false))[0]!.feeFrom, 'est', '平台预估的算估')
  // 整单退了：没成交、没佣金，但平台还是扣了 16000
  const [back] = run([{ ...base, actualCommission: 20_000 }], settled(-16_000, 0))
  assert.deepEqual([back!.gmv, back!.commission, back!.fee, back!.cost], [0, 0, 16_000, 0])
  // 同一单里有不是达人带的商品：扣费按金额分
  const [part] = run([base], settled(280_000, 400_000), new Map([[looseOrderKey('9', now - DAY), [{ skuId: 'p1-1', amount: 200_000, dead: false }, { skuId: 'other', amount: 200_000, dead: false }]]]))
  assert.equal(part!.fee, 50_000)
  // 旧订单编号被取整、相邻两单变成同一个号：靠下单那一秒分开，不能把两单的结算混在一起
  const near = [{ ...base, orderId: '587277221337334976' }, { ...base, orderId: '587277221337334976', createdAt: base.createdAt - 60_000 }]
  const two = run(near, new Map([[looseOrderKey('587277221337335016', base.createdAt), { settlement: 140_000, revenue: 200_000, settled: true }], [looseOrderKey('587277221337334990', base.createdAt - 60_000), { settlement: -5_000, revenue: 0, settled: true }]]))
  assert.deepEqual(two.map((line) => [line.gmv, line.fee]), [[200_000, 40_000], [0, 5_000]])
  // 没结算单也没比率：标出来，不当 0
  const [none] = run([base], new Map())
  assert.equal(none!.feeFrom, 'none')
  // 本店已结算 20 单以上：没结算的按本店比率估
  const many = Array.from({ length: 20 }, (_, i) => order(String(100 + i), 'c', 'p1', now, 100_000, 1, 10_000))
  const est = buildMoneyLines({ orders: [...many, base], settlements: new Map(many.map((o) => [looseOrderKey(o.orderId, o.createdAt), { settlement: 70_000, revenue: 100_000, settled: true }])), parts: new Map(), costOf: () => null })
  assert.equal(est.feeRate, 0.2)
  assert.equal(est.lines.at(-1)!.fee, 40_000)

  // 汇总
  const book: MoneyFacts = {
    lines: [real!, { ...real!, creatorId: 'd', cost: null }],
    samples: [{ id: 'x', shopId: shop, creatorId: 'c', productId: 'p1', title: '', at: now - DAY, goods: 20_000, shipping: 5_000 }, { id: 'y', shopId: shop, creatorId: 'c', productId: 'p1', title: '', at: now - 40 * DAY, goods: 20_000 }],
    ads: [{ shopId: shop, creatorId: 'c', productId: 'p1', at: now - DAY, cost: 10_000 }],
  }
  const range = { start: now - 30 * DAY, end: now }
  const each = tallyMoney(book, range, 'creator')
  const c = each.get(`${shop}:c`)!
  assert.equal(c.back, 100_000)
  assert.equal(c.invest, 25_000 + 20_000 + 10_000)
  assert.equal(c.net, 45_000)
  assert.equal(c.netNoAds, 55_000)
  assert.equal(c.roi, 100_000 / 55_000)
  assert.equal(moneyState(c), 'earn')
  const lack = each.get(`${shop}:d`)!
  assert.equal(lack.complete, false)
  assert.equal(lack.roi, undefined)
  assert.equal(lack.missingGmv, 200_000)
  assert.equal(moneyState(lack), 'unsure')
  const total = tallyMoney(book, range, 'all').get('')!
  assert.deepEqual(sumMoneys([...each.values()].map((money) => ({ money }))), total, '按达人加起来 = 合计')
  assert.equal(sumMoneys([{ money: c, factor: 0.5 }]).net, 22_500)
  assert.equal(sumMoneys([{ money: c, factor: 0.5 }]).orders, 1, '单数不换算')
  assert.equal(tallyMoney(book, { start: 0, end: now }, 'creator').get(`${shop}:c`)!.missingShipping, 1, '运费没填不当 0')
  const row = (key: string, money = finishMoney({ ...c })): CreatorMoneyRow => ({ key, shopId: shop, id: key, currency: 'VND', name: key, money })
  assert.deepEqual(sortMoneyRows([row('a', lack), row('b', c)], 'roi', 1).map((item) => item.key), ['b', 'a'], '没倍数的放最后')

  // 时间段：店铺当地整天，到昨天
  const at = Date.UTC(2026, 11, 24, 5)
  const win = moneyWindow(30, at, Date.UTC(2026, 9, 1), 'Asia/Ho_Chi_Minh')
  assert.equal(new Date(win.range.end).toISOString(), '2026-12-23T17:00:00.000Z')
  assert.equal(new Date(win.range.start).toISOString(), '2026-11-23T17:00:00.000Z')
  assert.ok(win.previous && !win.short)
  const few = moneyWindow(90, at, Date.UTC(2026, 9, 16), 'Asia/Ho_Chi_Minh')
  assert.equal(few.range.start, Date.UTC(2026, 9, 16))
  assert.ok(few.short && !few.previous)
  assert.equal(cleanMoneyDays('90'), 90)
  assert.equal(cleanMoneyDays(5), 30)
}

// 等级旁边写的原因
{
  const base = { gmv30: 0, sampleBack: undefined, ruleUnsure: false, videos: 0, orders: 0, noVideo: 0, lastOrderAt: undefined }
  const rules = cleanLevelRules(LEVEL_RULES_DEFAULT)
  const need = rules.upA.gmv30
  assert.deepEqual(ruleLevel({ ...base, gmv30: need, orders: 1, videos: 1, lastOrderAt: now }, 'C', rules, now).why, { kind: 'gmv', value: need, need })
  assert.deepEqual(ruleLevel({ ...base, gmv30: 1, orders: 1, videos: 1, lastOrderAt: now }, 'C', rules, now).why, { kind: 'sold', value: 1, need }, '没升 A：差在哪')
  assert.equal(ruleLevel({ ...base, noVideo: 99 }, 'B', rules, now).why.kind, 'noVideo')
  assert.equal(ruleLevel({ ...base, orders: 1, lastOrderAt: now - 999 * DAY }, 'A', cleanLevelRules({ ...rules, decayA: { ...rules.decayA, on: true } }), now).why.kind, 'decay')
  assert.equal(ruleLevel({ ...base }, 'C', rules, now).why.kind, 'score')
}

// 达人账一行：订单、寄几发几、平台履约率、最近视频；没读到履约率不当 0
{
  const { rows } = buildLedger({ ...input, now, rates: new Map([['star', 0.86]]), askCode: new Set([`${shop}:v1`]) })
  const star = rows.find((row) => row.creatorId === 'star')!, lazy = rows.find((row) => row.creatorId === 'lazy')!, fan = rows.find((row) => row.creatorId === 'fan')!
  assert.equal(star.platformRate, 0.86)
  assert.equal(lazy.platformRate, undefined)
  assert.equal(star.rangeOrders, 2)
  assert.equal(star.lastVideoAt, now - 3 * DAY)
  assert.ok((star.missingGmv || 0) > 0, 'p2 没填进价')

  // 下一步：拉黑的不给，多次拿样不发的别再寄，有视频值得投又没码的先要码
  assert.equal(ledgerAction({ ...star, blocked: true }, now), undefined)
  assert.equal(ledgerAction(lazy, now), 'drop')
  assert.equal(star.askCode, 1)
  assert.equal(ledgerAction(star, now), 'askCode')
  const plain = { ...star, askCode: undefined }
  assert.equal(ledgerAction(plain, now), 'fillCost', '进价没填先填进价')
  const clear = { ...plain, costMissing: false, missingGmv: 0, missingSamples: 0, net: 10 }
  assert.equal(ledgerAction({ ...clear, level: 'A' }, now, true), 'otherShop')
  assert.equal(ledgerAction({ ...clear, net: -5, adSpend: 8 }, now), 'stopAds')
  assert.equal(ledgerAction({ ...clear, net: -50, adSpend: 8 }, now), 'newStyle', '亏的不是广告：不叫停广告')

  // 停更：出过单、14 到 120 天没发；没出过单的不算
  assert.equal(isQuiet({ orders: 1, lastVideoAt: now - 14 * DAY }, now), true)
  assert.equal(isQuiet({ orders: 1, lastVideoAt: now - 13 * DAY }, now), false)
  assert.equal(isQuiet({ orders: 1, lastVideoAt: now - 121 * DAY }, now), false)
  assert.equal(isQuiet(fan, now), false)

  // 只改这一行：加进、移出复投后和整张重算的阶段一样
  const off = withRepeat({ ...star, repeat: true, stage: 'longterm' }, false, now)
  assert.equal(off.stage, 'ordered')
  assert.equal(withRepeat(off, true, now).stage, 'longterm')
}

console.log('creator-ledger smoke ok')

// 还在稳定出单的：样品没拍只提醒，不降 C、不提示拉黑
{
  const rules = cleanLevelRules()
  const selling = { gmv30: 1, sampleBack: undefined, ruleUnsure: false, ruleNet: 0, videos: 5, orders: 50, orders30: 10, noVideo: 3, lastOrderAt: now }
  const kept = ruleLevel(selling, 'C', rules, now)
  assert.deepEqual([kept.level, kept.blockHint, kept.videoOwed, kept.why.kind], ['B', false, 3, 'sold'])
  assert.equal(ruleLevel({ ...selling, gmv30: rules.upA.gmv30 }, 'C', rules, now).level, 'A', '卖得够多照样升 A')
  const few = ruleLevel({ ...selling, orders30: 9 }, 'C', rules, now)
  assert.deepEqual([few.level, few.blockHint, few.videoOwed], ['C', true, undefined], '以前卖得多、最近不出单的照旧')
  assert.equal(ruleLevel(selling, 'C', cleanLevelRules({ keepSelling: { on: false, orders30: 10 } }), now).level, 'C', '规则能关')
  assert.deepEqual(ruleLevel({ ...selling, videos: 0, noVideo: 0 }, 'C', rules, now).why, { kind: 'selling', value: 10 }, '没读到视频但在出单：至少 B')
  assert.equal(ruleLevel({ ...selling, videos: 0, noVideo: 3 }, 'C', rules, now).level, 'B')
  assert.equal(ruleLevel({ ...selling, noVideo: 1 }, 'C', rules, now).videoOwed, undefined, '没到次数不提醒')
  assert.deepEqual(cleanLevelRules({ downC: { on: true, noVideo: 4 } }).keepSelling, { on: true, orders30: 10 }, '以前存的规则没有这条：默认开')
  assert.equal(repeatOutOf({ ...selling, gmv30: 9e9 }, rules), undefined, '复投名单里也不提示移出')
}
