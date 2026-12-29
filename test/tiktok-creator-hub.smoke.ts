import assert from 'node:assert/strict'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { parseCookieEditorJson } from '../src/main/modules/tiktok-creator-hub/cookies'
import { parseSamplePage, stageOf } from '../src/main/modules/tiktok-creator-hub/sampleParser'
import { classifySample, creatorStats, sampleCost, sampleCostParts, sampleDeadline, summarize } from '../src/shared/creatorHubFulfillment'
import type { CreatorHubCreatorPerf, CreatorHubOrder, CreatorHubProductCost, CreatorHubSample, CreatorHubVideo } from '../src/shared/creatorHub'
import { analyticsWindow, creatorListBody, orderListBody, parseCreatorPage, parseOrderPage, parseVideoPage, videoListBody } from '../src/main/modules/tiktok-creator-hub/analyticsParser'
import { buildCrm, buildOverview, creatorScore, linkVideosToSamples, orderSummary, tierOf } from '../src/shared/creatorHubAnalytics'
import { readdir } from 'node:fs/promises'
import { discoverBody, parseCategoryTree, marketBody, parseDiscoverPage, parseProfile, profileBody } from '../src/main/modules/tiktok-creator-hub/discoverParser'
import { readDiscoverPages } from '../src/main/modules/tiktok-creator-hub/discoverRun'
import { buildSampleCosts } from '../src/main/modules/tiktok-creator-hub/sampleCosts'
import { templateFromMessage } from '../src/shared/creatorHubContacts'
import { creatorSheetContent, creatorTokensFromFile } from '../src/main/modules/tiktok-creator-hub/creatorSheet'
import { creatorsFromCaptures } from '../src/main/modules/tiktok-creator-hub/competitor'
import * as XLSX from 'xlsx'
import { buildMyCreators, marketChildQueries, similarQuery, excludeReason, inMySegment, parseCreatorTokens, tokensTextFromTable } from '../src/shared/creatorHubFind'
import { applyContactInput, extractContacts, mergeBioContact, normalizeVnPhone, renderTemplate, zaloLink, zaloNumber } from '../src/shared/creatorHubContacts'
import { bucketLowerBound, buildPool, logScale, poolScore } from '../src/shared/creatorHubDiscovery'
import { CREATOR_HUB_DEFAULT_SETTINGS } from '../src/shared/creatorHub'
import { backendOf, backendUrl, otherBackend, sellerOrigin } from '../src/main/modules/tiktok-creator-hub/backend'

const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 15)

/** 找达人：读一页存一页；让位后重开失败也不丢前面读到的 */
async function testDiscoverPages() {
  const row = (id: string) => ({ id }) as any
  const pages = [[row('a'), row('b')], [row('b'), row('c')], [row('d')]]
  const run = async (failAt: number, message = '', count = 3) => {
    const stored: string[] = []
    const result = await readDiscoverPages({
      pages: count,
      save: (rows) => { stored.push(...rows.map((item) => item.id)); return { added: rows.length, updated: 0 } },
      read: async (cursor, index) => {
        assert.equal(cursor.page, index)
        if (index === failAt) throw new Error(message)
        return { rows: pages[index], hasMore: index < 2, cursor: index < 2 ? { page: index + 1 } : undefined } as any
      },
    })
    return { stored, result }
  }
  const full = await run(-1)
  assert.deepEqual(full.stored, ['a', 'b', 'c', 'd'])
  assert.deepEqual(full.result, { fetched: 4, added: 4, updated: 0, pages: 3, hasMore: false, stopped: undefined })
  for (const message of ['CREATOR_HUB_LOGIN_EXPIRED:redirect x', 'CREATOR_HUB_PAGE_CLOSED', 'PAGE_QUEUE_CANCELLED']) {
    const part = await run(2, message)
    assert.deepEqual(part.stored, ['a', 'b', 'c'])
    assert.deepEqual(part.result, { fetched: 3, added: 3, updated: 0, pages: 2, hasMore: true, stopped: message })
    await assert.rejects(run(0, message), new RegExp(message.split(':')[0]))
  }
}

function testCookies() {
  const future = NOW / 1000 + 30 * 86400
  const parsed = parseCookieEditorJson(JSON.stringify([
    { domain: '.tiktok.com', name: 'sessionid', value: 'abc', path: '/', secure: true, httpOnly: true, sameSite: 'no_restriction', expirationDate: future, hostOnly: false },
    { domain: 'affiliate.tiktok.com', name: 'host_only', value: '1', path: '/', secure: false, sameSite: 'no_restriction', hostOnly: true, session: true },
    { domain: '.google.com', name: 'NID', value: 'x', path: '/' },
    { domain: '.tiktok.com', name: 'old', value: 'x', path: '/', expirationDate: NOW / 1000 - 10 },
  ]), NOW)
  assert.equal(parsed.cookies.length, 2)
  assert.equal(parsed.skipped, 2, 'foreign and expired cookies are dropped')
  assert.equal(parsed.hasSession, true)
  assert.equal(parsed.expiresAt, future * 1000)
  const [session, hostOnly] = parsed.cookies
  assert.equal(session.url, 'https://tiktok.com/')
  assert.equal(session.domain, '.tiktok.com')
  assert.equal(session.sameSite, 'no_restriction')
  assert.equal(hostOnly.domain, undefined, 'host-only cookies keep no domain attribute')
  assert.equal(hostOnly.sameSite, 'unspecified', 'SameSite=None requires secure')
  assert.equal(hostOnly.expirationDate, undefined, 'session cookies stay session cookies')

  assert.throws(() => parseCookieEditorJson('not json'), /COOKIE_JSON_INVALID/)
  assert.throws(() => parseCookieEditorJson('[{"domain":".google.com","name":"a","value":"b"}]'), /COOKIE_EMPTY/)
  assert.equal(parseCookieEditorJson('{"cookies":[{"domain":".tiktok.com","name":"ttwid","value":"1"}]}').hasSession, false)
}

function testSampleParser() {
  const payload = {
    code: 0,
    has_more: true,
    total_count: 2671,
    agg_info: [
      {
        apply_deatil: {
          apply_info: {
            apply_id: '807186146389508295', product_id: 'P1', product_title: 'Earring', sku_id: 'S1', sku_desc: 'Default', commission_rate: '1000',
            curr_status: 100, main_order_id: '587073427565283277', create_time: '1794156513909', fulfillment_expire_time: '1795490011817', source_type: 1, overdue: false,
            standard_commission: { commission_type: 1, fixed_commission_rate: 1000 },
          },
          creator_info: { creator_id: 'C1', name: 'mebishop00', nick_name: 'MeBiShop', follower_num: '2926', fulfillment_rate: '95.97%', avatar_url: 'https://x/avatar' },
        },
      },
      { apply_deatil: { apply_info: { apply_id: 'A2', curr_status: 52, main_order_id: '0', create_time: '1794083553' }, creator_info: { creator_id: 'C2', name: 'b' } } },
      { apply_deatil: { apply_info: {} } },
    ],
  }
  const page = parseSamplePage(payload, 'shop-1', NOW)
  assert.equal(page.hasMore, true)
  assert.equal(page.total, 2671)
  assert.equal(page.rows.length, 2, 'rows without apply_id are skipped')
  const [first, second] = page.rows
  assert.equal(first.id, 'shop-1:807186146389508295')
  assert.equal(first.stage, 'completed')
  assert.equal(first.hasSampleOrder, true)
  assert.equal(first.commissionRate, 0.1)
  assert.equal(first.followers, 2926)
  assert.ok(Math.abs((first.platformFulfillmentRate || 0) - 0.9597) < 1e-9)
  assert.equal(first.createdAt, 1794156513909)
  assert.equal(second.stage, 'cancelled')
  assert.equal(second.hasSampleOrder, false, 'main_order_id "0" means no sample order')
  assert.equal(second.createdAt, 1794083553000, 'second timestamps are normalised to ms')
  assert.equal(stageOf(40), 'awaiting_content')
  assert.equal(stageOf(10), 'pending_review')
  assert.equal(stageOf(61), 'cancelled', 'closed after shipping')
  assert.equal(stageOf(99), 'unknown')
  assert.throws(() => parseSamplePage({ code: 1001, message: 'no permission' }, 'shop-1'), /SAMPLE_API_ERROR:1001/)
}

function sample(partial: Partial<CreatorHubSample>): CreatorHubSample {
  return {
    id: `s:${Math.random()}`, shopId: 'shop-1', applyId: 'A', creatorId: 'C1', creatorHandle: 'c1', creatorNickname: 'C1', followers: 100,
    productId: 'P1', productTitle: 'P', skuId: 'S1', status: 40, stage: 'awaiting_content', hasSampleOrder: true, createdAt: NOW - 10 * DAY,
    platformOverdue: false, firstSeenAt: NOW, syncedAt: NOW, ...partial,
  }
}

function testTemplates() {
  const vars = { name: 'An', handle: 'an.shop', shop: 'LUMÉE' }
  const body = 'Chào {name}, Anh Anh thấy kênh @{handle} hợp {shop}'
  const text = 'Chào An, Anh Anh thấy kênh @an.shop hợp LUMÉE'
  assert.equal(templateFromMessage(text, vars, body), body, 'unchanged: the original template')
  assert.equal(templateFromMessage(`${text}!`, vars, body), `${body}!`, 'whole words only: "Anh" survives')
  assert.equal(templateFromMessage('Hi A', { name: 'A' }), 'Hi A', 'one letter is never swapped')
  assert.equal(templateFromMessage('Hi lan @lan', { name: 'lan', handle: 'lan' }), 'Hi {name} @{handle}')
}

function testFulfillment() {
  const settings = CREATOR_HUB_DEFAULT_SETTINGS // 30 + 7 days
  assert.equal(sampleDeadline(sample({ createdAt: NOW }), settings), NOW + 37 * DAY)

  const samples = [
    sample({ creatorId: 'C1', stage: 'completed', status: 100, createdAt: NOW - 60 * DAY }), // fulfilled
    sample({ creatorId: 'C1', stage: 'awaiting_content', createdAt: NOW - 40 * DAY }), // overdue (40 > 37)
    sample({ creatorId: 'C1', stage: 'awaiting_content', createdAt: NOW - 10 * DAY }), // pending
    sample({ creatorId: 'C1', stage: 'cancelled', status: 53, hasSampleOrder: true, createdAt: NOW - 50 * DAY, fulfillmentExpireAt: NOW - 12 * DAY }), // shipped then closed without content -> overdue
    sample({ creatorId: 'C1', stage: 'cancelled', status: 52, hasSampleOrder: false, createdAt: NOW - 50 * DAY }), // rejected -> excluded
    sample({ creatorId: 'C1', stage: 'pending_review', status: 10, hasSampleOrder: false }), // not shipped
    sample({ creatorId: 'C2', stage: 'awaiting_content', createdAt: NOW - 5 * DAY, productId: 'P2' }), // pending only
  ]
  assert.deepEqual(samples.map((item) => classifySample(item, settings, NOW)), ['fulfilled', 'overdue', 'pending', 'overdue', 'excluded', 'not_shipped', 'pending'])

  // 平台给的截止日优先；还在路上、没送到就取消、没寄出的都不算超期
  assert.equal(sampleDeadline(sample({ fulfillmentExpireAt: 123 }), settings), 123)
  assert.equal(classifySample(sample({ stage: 'shipped', status: 30, createdAt: NOW - 60 * DAY }), settings, NOW), 'pending', 'still in transit')
  assert.equal(classifySample(sample({ stage: 'cancelled', status: 55, createdAt: NOW - 60 * DAY }), settings, NOW), 'excluded', 'cancelled before delivery')
  assert.equal(classifySample(sample({ stage: 'ready_to_ship', status: 20, createdAt: NOW - 60 * DAY }), settings, NOW), 'not_shipped')

  // 别处填过进价：货值补上、运费标「没填」；都没有的还是没成本，绝不当 0
  const book = { costOf: (key: any) => (key.productId === 'P9' ? { cost: 20000, source: 'ads' } : undefined) } as any
  const filled = buildSampleCosts([], [sample({ productId: 'P9' }), sample({ productId: 'P8' })], book)
  const filledMap = new Map(filled.map((c) => [c.id, c]))
  assert.deepEqual(sampleCostParts(sample({ productId: 'P9' }), filledMap), { goods: 20000, shipping: undefined, total: 20000 })
  assert.equal(sampleCost(sample({ productId: 'P8' }), filledMap), undefined)
  const half = buildSampleCosts([{ id: 'shop-1:P9:*', shopId: 'shop-1', productId: 'P9', unitCost: 1, shippingCost: 0, shippingUnknown: true, updatedAt: NOW }], [sample({ productId: 'P9' })], book)
  assert.equal(half.find((c) => c.skuId === 'S1')?.shippingUnknown, true, 'unknown shipping stays unknown')
  // 有一份没填成本：不给倍数
  const mixed = buildCrm({ perf: [], samples: [sample({ productId: 'P9', stage: 'completed', status: 100 }), sample({ productId: 'P8', stage: 'completed', status: 100 })], costs: filled, profiles: [], settings, now: NOW })[0]
  assert.deepEqual([mixed.sampleCost, mixed.sampleCostMissing, mixed.sampleRoi], [20000, 1, undefined])

  const costs: CreatorHubProductCost[] = [{ id: 'shop-1:P1:*', shopId: 'shop-1', productId: 'P1', unitCost: 30000, shippingCost: 15000, updatedAt: NOW }]
  assert.equal(sampleCost(samples[0], new Map(costs.map((c) => [c.id, c]))), 45000)
  assert.equal(sampleCost({ ...samples[0], costOverride: 1000 }, new Map(costs.map((c) => [c.id, c]))), 1000)

  const stats = creatorStats(samples, costs, settings, NOW)
  const c1 = stats.find((item) => item.creatorId === 'C1')!
  assert.equal(c1.applications, 6)
  assert.equal(c1.shipped, 4)
  assert.equal(c1.fulfilled, 1)
  assert.equal(c1.overdue, 2)
  assert.equal(c1.pending, 1)
  assert.ok(Math.abs((c1.fulfillmentRate || 0) - 1 / 3) < 1e-9)
  assert.equal(c1.sampleCost, 4 * 45000)
  const c2 = stats.find((item) => item.creatorId === 'C2')!
  assert.equal(c2.fulfillmentRate, undefined, 'nothing due yet')
  assert.equal(c2.missingCost, 1)

  const total = summarize(stats)
  assert.equal(total.creators, 2)
  assert.equal(total.shipped, 5)
  assert.ok(Math.abs((total.fulfillmentRate || 0) - 1 / 3) < 1e-9)
}

function testAnalyticsParsers() {
  // VN is UTC+7: on 2026-11-15 03:00 UTC (10:00 local) the window ends at 2026-11-14 00:00 local.
  const window = analyticsWindow(28, 'VN', Date.UTC(2026, 10, 15, 3))
  assert.equal(window.end, Date.UTC(2026, 10, 13, 17))
  assert.equal(window.end - window.start, 28 * DAY)
  const videoBody = videoListBody(window, 'VN', 2) as any
  assert.equal(videoBody.module_type, 501)
  assert.equal(videoBody.params.video_list_params_v2[0].time_descriptor.timezone_offset, 25200)
  assert.equal(videoBody.params.video_list_params_v2[0].page_param.page_no, 2)
  const creatorBody = creatorListBody(window, 'VN', 1) as any
  assert.equal(creatorBody.params.detail_list_type, 1)
  assert.equal(creatorBody.params.creator_list_params[0].previous_period_time_descriptor.end_time, window.start / 1000)
  assert.equal((orderListBody(window, 'abc') as any).cursor, 'abc')
  assert.equal((orderListBody(window) as any).cursor, undefined)

  const money = (amount: number) => ({ amount: String(amount), currency_code: 'VND' })
  const count = (value: number) => ({ value: String(value) })
  const videos = parseVideoPage({
    code: 0,
    data: { video_list_segments_v2: [{ total: 1821, video_performances: [
      {
        video_info: { item_id: 'V1', title: 'Earrings', cover: { thumb_url_list: ['https://x/c.jpg'] }, create_time: '1789525677000' },
        creator_base: { oec_id: 'C1', handle_name: 'alice', nick_name: 'Alice', follower_cnt: '6525' },
        video_metrics: { video_gmv: money(220120), video_orders_cnt: count(5), video_views_cnt: count(583), video_finish_rate: { value: '0.1012' }, video_distinct_product_ctr: { value: '0.1059' }, video_distinct_gpm: money(358502), video_estimated_commission: money(19012) },
        product_ids: ['P1'], product_base_list: [{ id: 'P1', title: 'Star earrings' }],
      },
      { video_info: {}, creator_base: {} },
    ] }] },
  }, 'shop-1', window, NOW)
  assert.equal(videos.total, 1821)
  assert.equal(videos.rows.length, 1)
  const [video] = videos.rows
  assert.equal(video.id, 'shop-1:V1')
  assert.equal(video.gmv, 220120)
  assert.equal(video.orders, 5)
  assert.equal(video.views, 583)
  assert.equal(video.finishRate, 0.1012)
  assert.equal(video.cover, 'https://x/c.jpg')
  assert.deepEqual(video.productIds, ['P1'])
  assert.equal(video.postedAt, 1789525677000)
  assert.throws(() => parseVideoPage({ code: 98001, message: 'no auth' }, 's', window), /CREATOR_HUB_API_VIDEOS:98001/)

  const creators = parseCreatorPage({
    code: 0,
    data: { creator_list_segments: [{ total: 1338, creator_performances: [{
      creator_base: { oec_id: 'C1', handle_name: 'alice', nick_name: 'Alice', follower_cnt: '6525' },
      creator_metrics: { creator_gmv: money(500000), creator_refunded_gmv: money(50000), creator_estimated_commission: money(50000), creator_orders_cnt: count(10), creator_video_cnt: count(4), creator_live_cnt: count(1), creator_samples_shipped_cnt: count(2) },
      previous_period_creator_metrics: { creator_gmv: money(400000), creator_orders_cnt: count(8) },
    }] }] },
  }, 'shop-1', window, NOW)
  assert.equal(creators.total, 1338)
  assert.equal(creators.rows[0].metrics.gmv, 500000)
  assert.equal(creators.rows[0].metrics.videos, 4)
  assert.equal(creators.rows[0].previous?.gmv, 400000)

  const orders = parseOrderPage({
    code: 0,
    data: { has_more: true, next_cursor: 'cur-2', total_count: 11676, sku_order_list: [{
      sku_order_base_info_for_affiliate_seller: {
        creator_info: { creator_oec_id: 'C1', creator_username: 'alice', creator_nickname: 'Alice' },
        product_info: { product_id: 'P1', product_name: 'Star earrings' },
        sku_order_info: { main_order_id: 'O1', sku_id: 'S1', create_time: 1794707736374, sale_price: { amount: '29200', currency: 'VND' }, sale_quantity: 2, refund_number: 0, return_number: 0, settlement_status: 300, settlement_time: 0, promotion_position_info: { promotion_id: 'V1', promotion_type: 2 } },
      },
      sku_order_commission_info_for_affiliate_seller: { est_commission_base: { amount: '58400' }, est_standard_commission: { amount: '5840' }, standard_cos_ratio: '10%', est_shop_ads_commission: { amount: '1752' }, shop_ads_cos_ratio: '3%' },
    }] },
  }, 'shop-1', NOW)
  assert.equal(orders.hasMore, true)
  assert.equal(orders.cursor, 'cur-2')
  const [order] = orders.rows
  assert.equal(order.id, 'shop-1:O1:S1')
  assert.equal(order.amount, 58400)
  assert.equal(order.contentType, 'video')
  assert.equal(order.contentId, 'V1')
  assert.equal(order.estCommission, 5840)
  assert.equal(order.standardRate, 0.1)
  assert.equal(order.settledAt, undefined)
  assert.equal(order.productId, 'P1')
}

function testAnalytics() {
  const settings = CREATOR_HUB_DEFAULT_SETTINGS
  const window = { start: NOW - 28 * DAY, end: NOW }
  const samples = [
    sample({ id: 'shop-1:A1', creatorId: 'C1', creatorHandle: 'alice', productId: 'P1', stage: 'completed', status: 100, createdAt: NOW - 50 * DAY }),
    sample({ id: 'shop-1:A2', creatorId: 'C2', creatorHandle: 'bob', productId: 'P2', stage: 'awaiting_content', createdAt: NOW - 45 * DAY }),
    sample({ id: 'shop-1:A3', creatorId: 'C2', creatorHandle: 'bob', productId: 'P2', stage: 'pending_review', status: 10, hasSampleOrder: false, createdAt: NOW - DAY }),
  ]
  const baseVideo = (partial: Partial<CreatorHubVideo>): CreatorHubVideo => ({
    id: 'shop-1:V', shopId: 'shop-1', itemId: 'V', title: '', postedAt: NOW - 40 * DAY, creatorId: 'C1', creatorHandle: 'alice', creatorNickname: 'Alice', followers: 1,
    productIds: ['P1'], productTitles: [], gmv: 0, orders: 0, itemsSold: 0, views: 0, likes: 0, comments: 0, shares: 0, refundedGmv: 0, refundedItems: 0, commission: 0,
    gpm: 0, aov: 0, productImpressions: 0, productClicks: 0, window, syncedAt: NOW, ...partial,
  })
  const videos = [
    baseVideo({ id: 'shop-1:V1' }), // alice, P1, after the sample -> linked
    baseVideo({ id: 'shop-1:V2', postedAt: NOW - 60 * DAY }), // before the application -> not linked
    baseVideo({ id: 'shop-1:V3', productIds: ['P9'] }), // other product -> not linked
    baseVideo({ id: 'shop-1:V4', creatorId: 'other-id', creatorHandle: 'ALICE' }), // id differs, handle matches -> linked
  ]
  const links = linkVideosToSamples(videos, samples)
  assert.equal(links.get('shop-1:V1'), 'shop-1:A1')
  assert.equal(links.has('shop-1:V2'), false)
  assert.equal(links.has('shop-1:V3'), false)
  assert.equal(links.get('shop-1:V4'), 'shop-1:A1')

  assert.equal(creatorScore({ fulfillmentRate: 1, gmvRank: 1, posts: 8, refundRate: 0 }), 100)
  assert.equal(creatorScore({ posts: 0 }), 30, 'unknown fulfilment counts as 50%, no refunds as full')
  assert.equal(tierOf(75), 'A')
  assert.equal(tierOf(74), 'B')
  assert.equal(tierOf(34), 'D')

  const metrics = (gmv: number, extra: Partial<CreatorHubCreatorPerf['metrics']> = {}) => ({ gmv, refundedGmv: 0, commission: gmv / 10, orders: 1, itemsSold: 1, refundedItems: 0, videos: 0, lives: 0, samplesShipped: 0, sampleContent: 0, views: 0, videoGmv: 0, liveGmv: 0, productCardGmv: 0, ...extra })
  const perf: CreatorHubCreatorPerf[] = [
    { id: 'shop-1:C1', shopId: 'shop-1', creatorId: 'C1', creatorHandle: 'alice', creatorNickname: 'Alice', followers: 1, metrics: metrics(900000, { videos: 8 }), previous: metrics(600000), window, syncedAt: NOW },
    { id: 'shop-1:C3', shopId: 'shop-1', creatorId: 'C3', creatorHandle: 'carol', creatorNickname: 'Carol', followers: 1, metrics: metrics(100000, { refundedGmv: 50000 }), previous: metrics(100000), window, syncedAt: NOW },
  ]
  const costs: CreatorHubProductCost[] = [{ id: 'shop-1:P1:*', shopId: 'shop-1', productId: 'P1', unitCost: 30000, shippingCost: 0, updatedAt: NOW }]
  const crm = buildCrm({ perf, samples, costs, profiles: [{ id: 'shop-1:C3', shopId: 'shop-1', creatorId: 'C3', tags: ['vip'], blocked: true, updatedAt: NOW }], settings, now: NOW })
  assert.equal(crm.length, 3, 'perf creators plus sample-only creator')
  const alice = crm.find((row) => row.creatorId === 'C1')!
  assert.equal(alice.fulfillmentRate, 1)
  assert.equal(alice.sampleRoi, 30)
  assert.equal(alice.score, 100)
  assert.equal(alice.tier, 'A')
  const bob = crm.find((row) => row.creatorId === 'C2')!
  assert.equal(bob.gmv, 0)
  assert.equal(bob.fulfillmentRate, 0)
  assert.equal(bob.tier, 'D')
  const carol = crm.find((row) => row.creatorId === 'C3')!
  assert.equal(carol.blocked, true)
  assert.deepEqual(carol.tags, ['vip'])
  assert.equal(carol.refundRate, 0.5)

  const orders: CreatorHubOrder[] = [{
    id: 'shop-1:O1:S1', shopId: 'shop-1', orderId: 'O1', skuId: 'S1', productId: 'P1', creatorId: 'C1', creatorHandle: 'alice', creatorNickname: 'Alice', contentType: 'video',
    createdAt: NOW - DAY, unitPrice: 100, quantity: 2, amount: 200, refundQuantity: 1, returnQuantity: 0, settlementStatus: 300, commissionBase: 200, estCommission: 20, estAdsCommission: 5, syncedAt: NOW,
  }]
  const overview = buildOverview({ shopIds: ['shop-1', 'shop-2'], perf, samples, costs, orders, settings, now: NOW })
  assert.equal(overview.shops.length, 2)
  assert.equal(overview.totals.gmv, 1000000)
  assert.equal(overview.totals.previousGmv, 700000)
  assert.equal(overview.totals.pendingReview, 1)
  assert.equal(overview.totals.overdueSamples, 1)
  assert.equal(overview.totals.productsMissingCost, 1, 'P2 was shipped without a cost')
  assert.deepEqual(overview.totals.sampleFunnel, { applications: 3, shipped: 2, fulfilled: 1, withSales: 1 })
  assert.equal(overview.totals.fulfillmentRate, 0.5)
  assert.equal(overview.shops.find((shop) => shop.shopId === 'shop-2')?.previousGmv, undefined)

  const summary = orderSummary(orders)
  assert.equal(summary.amount, 200)
  assert.equal(summary.refunded, 1)
}

async function testLocales() {
  const load = async (name: string) => JSON.parse(await readFile(path.join(process.cwd(), 'src/renderer/src/locales/creator-hub', `${name}.json`), 'utf8'))
  const [zh, en, vi] = await Promise.all([load('zh-CN'), load('en-US'), load('vi-VN')])
  const flat = (value: Record<string, unknown>, prefix = ''): string[] => Object.entries(value).flatMap(([key, item]) => (item && typeof item === 'object' ? flat(item as Record<string, unknown>, `${prefix}${key}.`) : [`${prefix}${key}`]))
  const zhKeys = flat(zh).sort()
  assert.deepEqual(flat(en).sort(), zhKeys)
  assert.deepEqual(flat(vi).sort(), zhKeys)
  assert.equal(/[\u4e00-\u9fff]/.test(JSON.stringify(vi)), false, 'vi-VN locale has no leftover Chinese')
  for (const locale of [zh, en, vi]) assert.equal(/[@|]/.test(JSON.stringify(locale)), false, 'no vue-i18n special characters')

  const panelDir = path.join(process.cwd(), 'src/renderer/src/ui/views/creator-hub')
  const uiFiles = ['TiktokCreatorHubView.vue', ...(await readdir(panelDir)).filter((name) => name.endsWith('.vue')).map((name) => `creator-hub/${name}`)]
  const keySet = new Set(zhKeys)
  for (const file of uiFiles) {
    const source = await readFile(path.join(process.cwd(), 'src/renderer/src/ui/views', file), 'utf8')
    for (const match of source.matchAll(/t\('creatorHub\.([A-Za-z0-9_.]+)'/g)) assert.ok(keySet.has(match[1]), `${file}: missing locale key creatorHub.${match[1]}`)
  }
}

function testDiscovery() {
  const body = discoverBody({ shopId: 's1', keyword: '  bông tai ', categoryIds: ['605248', 'x'], followersMin: 5000, gmvGroups: [4, 9, 4], unitsGroups: [4], starOnly: true }, { page: 1, searchKey: 'k', nextItemCursor: 20 })
  assert.deepEqual(body, {
    query: 'bông tai',
    pagination: { size: 20, page: 1, search_key: 'k', next_item_cursor: 20 },
    filter_params: { category_list: [{ string_list: ['605248'] }], follower_filter: { left_bound: 5000, right_bound: -1 }, gmv_group_v2: [4], units_sold_group: [4], is_rising_star: true },
    algorithm: 1,
  })
  assert.deepEqual(discoverBody({ shopId: 's1' }).filter_params, {})
  // 有类目树时一级类目展开成「一级 + 二级」成对（平台只认成对的）
  const tree = parseCategoryTree({ options: { 2: { option_list: [{ id: '953224', option_children: [{ id: '961800' }, { id: '964488' }] }, { id: 'bad' }] } } })
  assert.deepEqual(tree, { '953224': ['961800', '964488'] })
  assert.deepEqual(discoverBody({ shopId: 's1', categoryIds: ['953224', '605248'] }, { page: 0 }, tree).filter_params.category_list, [{ string_list: ['953224', '961800'] }, { string_list: ['953224', '964488'] }, { string_list: ['605248'] }])

  const wrap = (value: unknown) => ({ value, is_authorized: true, status: 0 })
  const page = parseDiscoverPage({
    code: 0,
    next_pagination: { has_more: true, next_page: 1, search_key: 'abc', next_item_cursor: 20 },
    creator_profile_list: [
      {
        creator_oecuid: wrap('7001'), handle: wrap('jewel.vn'), nickname: wrap('Jewel'), avatar: wrap({ thumb_url_list: ['https://x/a.webp'] }),
        follower_cnt: wrap('12500'), creator_level: wrap(5), category: wrap([{ name: 'Fashion Accessories' }]),
        med_gmv_revenue: wrap({ value: '11436216.18', symbol: '₫' }), med_gmv_revenue_range: wrap('1M₫+'), units_sold: wrap('412'),
        ec_video_avg_view_cnt: wrap('5235'), ec_video_med_view_cnt: wrap('82'), video_engagement: wrap(77),
        top_follower_gender: wrap([{ key: 'Female', value: '3359' }]), top_follower_ages: wrap(['25-34']),
        has_invited_before_90d: wrap(true), has_collaborated: wrap(false), is_creator_blocked_by_shop: wrap(false), is_rising_star: wrap(false),
        sample_fulfillment_rate: { is_authorized: true, status: 0 },
        top_video_data: wrap([{ item_id: '9001', name: 'bông tai', play_cnt: 236014, like_cnt: 1008, comment_cnt: 33, release_date: '1787244677', video_products: [{ name: 'Earring' }] }]),
      },
      { creator_oecuid: wrap(''), handle: wrap('skip') },
    ],
  }, 's1', NOW)
  assert.equal(page.rows.length, 1, 'rows without an id are skipped')
  const [creator] = page.rows
  assert.equal(creator.id, 's1:7001')
  assert.equal(creator.gmv, 11436216.18)
  assert.equal(creator.engagementRate, 0.0077, 'engagement comes in basis points of a percent')
  assert.deepEqual(creator.topGender, { key: 'Female', share: 0.3359 })
  assert.equal(creator.invitedIn90d, true)
  assert.equal(creator.topVideos[0].postedAt, 1787244677000)
  assert.deepEqual(page.cursor, { page: 1, searchKey: 'abc', nextItemCursor: 20 })
  assert.throws(() => parseDiscoverPage({ code: 98001004, message: 'bad size' }, 's1'), /API_DISCOVER:98001004/)

  assert.equal(bucketLowerBound('1M₫+'), 1e6)
  assert.equal(bucketLowerBound('100K₫-500K₫'), 1e5)
  assert.equal(bucketLowerBound('11,4Tr ₫'), 11.4e6)
  assert.equal(bucketLowerBound(undefined), undefined)
  assert.equal(logScale(10, 10, 1000), 0)
  assert.equal(logScale(100, 10, 1000), 0.5)

  const neutral = poolScore(creator, { ourFulfilled: 0, ourOverdue: 0, ourGmv: 0 })
  assert.equal(neutral.parts.history, 13, 'no history counts as 50%')
  const reliable = poolScore(creator, { ourFulfilled: 4, ourOverdue: 0, ourGmv: 1 })
  const flaky = poolScore(creator, { ourFulfilled: 1, ourOverdue: 3, ourGmv: 0 })
  assert.equal(reliable.parts.history, 25)
  assert.ok(reliable.score > neutral.score && neutral.score > flaky.score)
  assert.equal(neutral.score, neutral.parts.sales + neutral.parts.content + neutral.parts.account + neutral.parts.history)

  const crm = buildCrm({
    perf: [], costs: [], settings: CREATOR_HUB_DEFAULT_SETTINGS, now: NOW,
    samples: [sample({ id: 's1:a1', shopId: 's1', creatorId: 'tt-1', creatorHandle: 'Jewel.VN', platformFulfillmentRate: 0.9 })],
    profiles: [],
  })
  assert.equal(crm[0].samplesShipped, 1)
  const pool = buildPool({ pool: [creator], crm, samples: [sample({ id: 's1:a1', shopId: 's1', creatorId: 'tt-1', creatorHandle: 'Jewel.VN', platformFulfillmentRate: 0.9 })], profiles: [{ id: 's1:7001', shopId: 's1', creatorId: '7001', tags: ['vip'], blocked: false, updatedAt: NOW }] })
  assert.equal(pool[0].ourSamples, 1, 'pool joins CRM rows by handle when ids differ')
  assert.equal(pool[0].platformFulfillmentRate, 0.9)
  assert.deepEqual(pool[0].tags, ['vip'])
}

function testContacts() {
  assert.equal(normalizeVnPhone('+84 912.345.678'), '0912345678')
  assert.equal(normalizeVnPhone('84912345678'), '0912345678')
  assert.equal(normalizeVnPhone('0212345678'), undefined, 'landlines / bad prefixes rejected')
  assert.equal(normalizeVnPhone('091234567'), undefined)

  assert.deepEqual(extractContacts('Trang sức xinh 💍 Zalo: 0912 345 678 | mail: Shop.Xinh@Gmail.com'), { email: 'shop.xinh@gmail.com', zalo: '0912345678' })
  assert.deepEqual(extractContacts('Hợp tác inbox\nzl 0987.654.321\nhotline 0901234567'), { zalo: '0987654321', phone: '0901234567' })
  assert.deepEqual(extractContacts('Liên hệ Zalo dưới bio\n+84 345 678 901'), { zalo: '0345678901' }, 'single number + zalo mention')
  assert.deepEqual(extractContacts('call 0345678901'), { phone: '0345678901' })
  assert.deepEqual(extractContacts('trang sức xuping, titan siêu bền không gỉ'), {})
  assert.deepEqual(extractContacts('order 1234567890123'), {}, 'long ids are not phones')

  assert.equal(zaloNumber({ phone: '0901234567' }), '0901234567', 'falls back to the phone')
  assert.equal(zaloLink('0912345678'), 'https://zalo.me/0912345678')
  assert.equal(renderTemplate('Chào {name} @{handle} từ {shop} {unknown}', { name: 'Lan', handle: 'lan.vn', shop: 'LUMÉE' }), 'Chào Lan @lan.vn từ LUMÉE {unknown}')

  const merged = mergeBioContact({ id: 's1:1', shopId: 's1', creatorId: '1', handle: 'a', zalo: '0911111111', status: 'contacted', log: [{ at: 1, channel: 'zalo' }], updatedAt: 1 }, { shopId: 's1', creatorId: '1', handle: 'a', bio: 'zalo 0922222222 mail a@b.co', contactInfoAvailable: true, now: 5 })
  assert.equal(merged.zalo, '0911111111', 'manual number is kept')
  assert.equal(merged.email, 'a@b.co')
  assert.equal(merged.status, 'contacted')
  assert.equal(merged.contactInfoAvailable, true)
  assert.equal(merged.bioFetchedAt, 5)

  const edited = applyContactInput(merged, { shopId: 's1', creatorId: '1', handle: 'a', zalo: '', phone: '+84 933 333 333', status: 'replied' }, 9)
  assert.equal(edited.zalo, undefined, 'empty string clears')
  assert.equal(edited.phone, '0933333333')
  assert.equal(edited.status, 'replied')
  assert.equal(edited.log.length, 1)
  assert.throws(() => applyContactInput(merged, { shopId: 's1', creatorId: '1', handle: 'a', zalo: '12345' }, 9), /PHONE_INVALID/)
  assert.throws(() => applyContactInput(merged, { shopId: 's1', creatorId: '1', handle: 'a', email: 'nope' }, 9), /EMAIL_INVALID/)

  assert.deepEqual(profileBody('7495576829382527265'), { creator_oec_id: '7495576829382527265', profile_types: [1] })
  assert.deepEqual(parseProfile({ code: 0, creator_profile: { bio: { value: 'zalo 0912345678' }, contact_info_available: { value: true }, handle: { value: 'x' } } }), { bio: 'zalo 0912345678', contactInfoAvailable: true, handle: 'x' })
  assert.throws(() => parseProfile({ code: 98001004 }), /API_PROFILE/)
}

async function run() {
  await testDiscoverPages()
  testCookies()
  testDiscovery()
  testContacts()
  testSampleParser()
  testTemplates()
  testFulfillment()
  testAnalyticsParsers()
  testAnalytics()
  await testLocales()
  // 联盟中心 / 卖家中心两个后台
  {
    const shop = { id: 's1', region: 'vn', shopId: '7495886406403393880' }
    assert.equal(sellerOrigin('VN'), 'https://seller-vn.tiktok.com')
    assert.equal(sellerOrigin('GB'), 'https://seller-uk.tiktok.com')
    assert.equal(otherBackend('affiliate'), 'seller')
    assert.equal(backendUrl(shop, 'affiliate/creator/detail?cid=123', 'seller'), 'https://seller-vn.tiktok.com/affiliate/creator/detail?cid=123&shop_region=VN&shop_id=7495886406403393880')
    assert.equal(backendUrl(shop, '/affiliate/creator', 'affiliate'), 'https://affiliate.tiktok.com/affiliate/creator?shop_region=VN&shop_id=7495886406403393880')
    assert.equal(backendOf('https://affiliate.tiktok.com/affiliate/creator?x=1'), 'affiliate')
    assert.equal(backendOf('https://seller-vn.tiktok.com/affiliate/platform/homepage'), 'seller')
    assert.equal(backendOf('https://seller-vn.tiktok.com/homepage'), null)
    assert.equal(backendOf('https://seller-vn.tiktok.com/account/login?redirect=/affiliate'), null)
    assert.equal(backendOf('https://affiliate.tiktok.com/errorpage'), null)
    assert.equal(backendOf('https://evil.com/affiliate/creator'), null)
    assert.equal(backendOf(''), null)
  }
  // ===== 第一期「找人」 =====
  {
    const body = marketBody({ shopId: 's', keyword: ' nhẫn ', sort: 'units', gender: 'female', ageGroups: [2, 9, 2], avgViewsMin: 5000, engagementMin: 3, contentType: 'video', gmvGroups: [2] }, { page: 2, searchKey: 'k', nextItemCursor: 'c' } as never) as Record<string, any>
    assert.equal(body.algorithm, 20, 'units sort = algorithm 20')
    assert.deepEqual(body.filter_params.follower_age_groups, [2])
    assert.deepEqual(body.filter_params.gender_filter, { gender: 3, percentage: 5000 })
    assert.deepEqual(body.filter_params.video_avg_views, { left_bound: 5000, right_bound: -1 })
    assert.deepEqual(body.filter_params.video_avg_engagement, { left_bound: 300, right_bound: -1 })
    assert.equal(body.filter_params.content_label, 1)
    assert.equal(marketBody({ shopId: 's' }).algorithm, 18, 'default sort is GMV')
    assert.equal(marketBody({ shopId: 's', sort: 'relevance' }).algorithm, 1)
    assert.equal((marketBody({ shopId: 's' }) as Record<string, any>).filter_params.gender_filter, undefined)

    const base = { invitedIn90d: false, collaborated: false, ourSamples: 0, blocked: false, blockedByShop: false }
    const rules = { contactedDays: 30, platformInvited: true, connected: true, blocked: true }
    assert.equal(excludeReason(base, undefined, rules, NOW), null)
    assert.equal(excludeReason({ ...base, invitedIn90d: true }, undefined, rules, NOW), 'platformInvited')
    assert.equal(excludeReason({ ...base, invitedIn90d: true }, undefined, { ...rules, platformInvited: false }, NOW), null)
    assert.equal(excludeReason(base, { shopId: 's', creatorId: 'c', messagedAt: NOW - 10 * DAY, messages: 1 }, rules, NOW), 'contacted')
    assert.equal(excludeReason(base, { shopId: 's', creatorId: 'c', messagedAt: NOW - 10 * DAY, messages: 1 }, { ...rules, contactedDays: 7 }, NOW), null)
    assert.equal(excludeReason(base, undefined, rules, NOW, true), 'queued', '排着队还没发的也不再选')
    assert.equal(excludeReason(base, undefined, { ...rules, contactedDays: 0 }, NOW, true), null, '跟着「联系过」这条规则一起关')
    assert.equal(excludeReason({ ...base, ourSamples: 2 }, undefined, rules, NOW), 'connected')
    assert.equal(excludeReason({ ...base, blockedByShop: true, ourSamples: 2 }, undefined, rules, NOW), 'blocked')
    assert.equal(excludeReason({ ...base, collaborated: true }, undefined, { ...rules, connected: false }, NOW), null)

    const parsed = parseCreatorTokens('@NgocTram.rv\nhttps://www.tiktok.com/@thao.phukien?lang=vi\n@minhchau.daily, @linhbongtai，@ngoctram.rv\n7494012993756366668\n???\n12345')
    assert.deepEqual(parsed.tokens.map((item) => `${item.kind}:${item.value}`), ['handle:ngoctram.rv', 'handle:thao.phukien', 'handle:minhchau.daily', 'handle:linhbongtai', 'id:7494012993756366668'])
    assert.equal(parsed.duplicates, 1)
    assert.deepEqual(parsed.invalid, ['???', '12345'])

    assert.equal(tokensTextFromTable([['Tên', 'Link'], ['A', 'https://www.tiktok.com/@aa.bb'], ['B', '@cc_dd']]), 'https://www.tiktok.com/@aa.bb\n@cc_dd')
    assert.equal(tokensTextFromTable([['name', 'username'], ['A', 'aa.bb'], ['B', 'cc']]), 'aa.bb\ncc')
    assert.equal(tokensTextFromTable([['x'], ['y']]), '')

    // 导出写出来的 xlsx / csv 能读回来，数字和越南文不乱；导出的文件再拿来导入能认出账号
    const exportInput = { fileName: 'x', header: ['名字和账号', '主页链接', '粉丝'], rows: [['Ngọc Trâm (@ngoctram.rv)', 'https://www.tiktok.com/@ngoctram.rv', 86400], ['Thảo (@thao.phukien)', 'https://www.tiktok.com/@thao.phukien', 42100]] }
    const xlsx = creatorSheetContent({ ...exportInput, format: 'xlsx' })
    assert.equal(xlsx.count, 2)
    const back = XLSX.utils.sheet_to_json<unknown[]>(XLSX.read(xlsx.data, { type: 'buffer' }).Sheets.Creators, { header: 1 })
    assert.deepEqual(back[1], exportInput.rows[0])
    const csv = creatorSheetContent({ ...exportInput, format: 'csv' })
    assert.equal(csv.data.subarray(0, 3).toString('hex'), 'efbbbf', 'CSV starts with a BOM')
    assert.ok(csv.data.toString('utf8').includes('Ngọc Trâm'))
    for (const [name, data] of [['a.xlsx', xlsx.data], ['a.csv', csv.data]] as const) {
      const text = creatorTokensFromFile(name, new Uint8Array(data))
      assert.deepEqual(parseCreatorTokens(text).tokens.map((item) => item.value), ['ngoctram.rv', 'thao.phukien'], name)
    }
    assert.throws(() => creatorTokensFromFile('a.xlsx', new Uint8Array()), /IMPORT_FILE_BAD/)
    const read = (name: string, data: Uint8Array) => parseCreatorTokens(creatorTokensFromFile(name, data)).tokens.map((item) => item.value)
    const wb = (...sheets: unknown[][][]) => { const b = XLSX.utils.book_new(); sheets.forEach((rows, i) => XLSX.utils.book_append_sheet(b, XLSX.utils.aoa_to_sheet(rows), `S${i}`)); return new Uint8Array(XLSX.write(b, { type: 'buffer', bookType: 'xlsx' })) }
    assert.deepEqual(read('u16.csv', new Uint8Array(Buffer.from('\uFEFFTên\tTài khoản\nLan\t@lan.vn\n', 'utf16le'))), ['lan.vn'], 'Excel Unicode text')
    assert.deepEqual(read('two.xlsx', wb([['Ghi chú'], ['abc']], [['Link'], ['@second.sheet']])), ['second.sheet'], 'second sheet')
    assert.deepEqual(read('own.xlsx', wb([['名字和账号', '粉丝'], ['Ngọc (@ngoc.vn)', 100]])), ['ngoc.vn'], 'our own export without the link column')
    assert.equal(read('big.csv', new TextEncoder().encode('id\n' + Array.from({ length: 8000 }, (_, i) => `@u${i}`).join('\n'))).length, 8000)
    assert.deepEqual(read('id.csv', new TextEncoder().encode('id\n7494012993756366668')), ['7494012993756366668'])
    assert.throws(() => creatorTokensFromFile('id.xlsx', wb([['id'], [Number('7494012993756366668')]])), /IMPORT_FILE_ID_ROUNDED/)
    assert.throws(() => creatorTokensFromFile('id.csv', new TextEncoder().encode('id\n7.49401E+18')), /IMPORT_FILE_ID_ROUNDED/)
    const formula = creatorSheetContent({ fileName: 'x', header: ['a', 'b'], rows: [['=HYPERLINK("x")', -5]], format: 'csv' }).data.toString('utf8')
    assert.ok(formula.includes("'=HYPERLINK") && formula.includes(',-5'), 'text cannot become a formula, numbers stay')
    assert.throws(() => creatorTokensFromFile('a.csv', new TextEncoder().encode('a,b\n1,2')), /IMPORT_FILE_NO_COLUMN/)
    // 找相似：同类目（按名字对上平台类目 ID）、粉丝一半到两倍、受众六成以上同一性别才加性别
    const like = similarQuery({ followers: 86_400, categories: ['Jewelry Accessories & Derivatives', '不认识的类目'], topGender: { key: 'Female', share: 0.82 } })
    assert.deepEqual(like.categoryIds, ['953224'])
    assert.equal(like.followersMin, 43_200)
    assert.equal(like.followersMax, 172_800)
    assert.equal(like.gender, 'female')
    assert.equal(similarQuery({ followers: 5000, topGender: { key: 'Female', share: 0.51 } }).gender, undefined)
    assert.deepEqual(similarQuery({}), {})
    // 竞品达人：店铺达人榜 + 爆款带货达人合并去重，按销量排；没账号的跳过
    const rivals = creatorsFromCaptures([
      { name: 'author', data: { list: [{ unique_id: 'Decoco.Accessories', nickname: 'De Coco', follower_count: 335741, sold_count: 7905 }, { unique_id: '', nickname: 'x' }] } },
      { name: 'product.author', data: { list: [{ unique_id: 'decoco.accessories', sold_count: 11112 }, { unique_id: 'pth.0735', nickname: 'P', follower_count: 766, sold_count: 20 }] } },
      { name: 'goods', data: { list: [{ unique_id: 'not.a.creator' }] } },
    ])
    assert.deepEqual(rivals.map((item) => [item.handle, item.sold]), [['decoco.accessories', 11112], ['pth.0735', 20]])
    const crmRow = (key: string, extra: Record<string, unknown>) => ({ key, shopId: 's', creatorId: key.split(':')[1], creatorHandle: key, creatorNickname: key, followers: 1, gmv: 0, commission: 0, orders: 0, videos: 0, lives: 0, samplesShipped: 0, fulfilled: 0, overdue: 0, sampleCost: 0, score: 50, tier: 'B' as const, tags: [], blocked: false, ...extra })
    const my = buildMyCreators([
      crmRow('s:a', { samplesShipped: 1, lastAppliedAt: NOW - 3 * DAY }),
      crmRow('s:b', { samplesShipped: 2, videos: 3, orders: 4, gmv: 100, lastAppliedAt: NOW - 40 * DAY }),
    ], { 's:c': { shopId: 's', creatorId: 'c', invitedAt: NOW - DAY, messages: 0 } }, new Set(['s:b']), NOW)
    assert.deepEqual(my.map((row) => row.key), ['s:c', 's:a', 's:b'], 'most recent contact first')
    const byKey = Object.fromEntries(my.map((row) => [row.key, row]))
    assert.equal(byKey['s:a'].waitingVideo, true)
    assert.deepEqual(byKey['s:b'].journey, { invited: true, sample: true, video: true, order: true, repeat: true })
    assert.deepEqual(byKey['s:c'].journey, { invited: true, sample: false, video: false, order: false, repeat: false })
    assert.equal(byKey['s:c'].lastKind, 'invite')
    assert.equal(inMySegment(byKey['s:a'], 'noVideo', NOW), true)
    assert.equal(inMySegment(byKey['s:b'], 'replied', NOW), true)
    assert.equal(inMySegment(byKey['s:b'], 'quiet', NOW), true)
    assert.equal(inMySegment({ ...byKey['s:b'], hasContact: true }, 'contact', NOW), true)
    assert.equal(inMySegment(byKey['s:b'], 'contact', NOW), false)
    assert.equal(inMySegment(byKey['s:a'], 'quiet', NOW), false)
  }
  // 平台一次搜索给不全：先按类目拆，单个类目再按粉丝段拆，一段还不够再对半分
  {
    const top = marketChildQueries({ shopId: 's' })
    assert.ok(top.length > 20 && top.every((item) => item.categoryIds?.length === 1))
    const two = marketChildQueries({ shopId: 's', categoryIds: ['1', '2'] })
    assert.deepEqual(two.map((item) => item.categoryIds), [['1'], ['2']])
    const bands = marketChildQueries({ shopId: 's', categoryIds: ['1'] })
    assert.equal(bands[0].followersMin, undefined)
    assert.equal(bands[0].followersMax, 1000)
    assert.equal(bands[bands.length - 1].followersMin, 1_000_000)
    assert.equal(bands[bands.length - 1].followersMax, undefined)
    const within = marketChildQueries({ shopId: 's', categoryIds: ['1'], followersMin: 5000, followersMax: 50000 })
    assert.deepEqual(within.map((item) => [item.followersMin, item.followersMax]), [[5000, 10000], [10000, 30000], [30000, 50000]])
    const halves = marketChildQueries({ shopId: 's', categoryIds: ['1'], followersMin: 10000, followersMax: 30000 })
    assert.equal(halves.length, 2)
    assert.ok(halves[0].followersMax! > 10000 && halves[0].followersMax! < 30000 && halves[1].followersMin === halves[0].followersMax)
    assert.deepEqual(marketChildQueries({ shopId: 's', categoryIds: ['1'], followersMin: 1000, followersMax: 1100 }), [])
    const huge = marketChildQueries({ shopId: 's', categoryIds: ['1'], followersMin: 1_000_000 })
    assert.deepEqual(huge.map((item) => [item.followersMin, item.followersMax]), [[1_000_000, 3_000_000], [3_000_000, undefined]])
  }
  console.log('tiktok-creator-hub smoke: ok')
}

void run().catch((error) => {
  console.error(error)
  process.exit(1)
})
