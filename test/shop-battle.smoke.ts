import assert from 'node:assert/strict'
import { buildDirectionPrompt, directionCostCap, draftFromDirection, normalizeDirections } from '../src/shared/shopBattleDirection'
import {
  dashboardFromCaptures,
  buildComparePrompt,
  buildContentPrompt,
  buildHistoryPrompt,
  buildProductsPrompt,
  buildSummaryPrompt,
  candidatesFromSearch,
  captureKey,
  capturesToText,
  dailyFromCaptures,
  historyDataText,
  historyEndDates,
  historyFromCaptures,
  normalizeChapter,
  peakDaysFromCaptures,
  productBriefs,
  productsFromCaptures,
  topProductIds,
  yearsFromHistory,
  captureVerdict,
  compactForAi,
  factsFromCaptures,
  formatBig,
  missingSections,
  monthlyRollup,
  normalizeCompare,
  normalizeShopReport,
  parseCaptureUrl,
  parseShopInput,
  runProgress,
  type BattleCapture,
  type BattleRun,
} from '../src/shared/shopBattle'

// ===== 用户输入 =====
assert.deepEqual(parseShopInput('https://www.fastmoss.com/zh/shop-marketing/detail/7494530469060904972'), { sellerId: '7494530469060904972' })
assert.deepEqual(parseShopInput(' 7494530469060904972 '), { sellerId: '7494530469060904972' })
assert.deepEqual(parseShopInput('De Coco'), { words: 'De Coco' })
assert.deepEqual(parseShopInput('https://vt.tiktok.com/ZSGBJxWh3/?page=TikTokShop'), { shareUrl: 'https://vt.tiktok.com/ZSGBJxWh3/?page=TikTokShop' }, 'TikTok 分享短链接要先跟跳转')
assert.deepEqual(parseShopInput('snssdk1180://ec/store?crm_type=share&sellerId=7494530469060904972&store_page_version=1'), { sellerId: '7494530469060904972' })
assert.deepEqual(parseShopInput('https://shop.tiktok.com/view/store?seller_id=7494530469060904972'), { sellerId: '7494530469060904972' })
assert.deepEqual(
  parseShopInput('https://www.tiktok.com/alliance/ecom/fe/h5/link-share/index?scene=shop&target_url=snssdk1180%253A%252F%252Fec%252Fstore%253Fcrm_type%253Dshare%2526sellerId%253D7496267597483510729%2526store_page_version%253D1'),
  { sellerId: '7496267597483510729' },
  '带货分享链接里店铺 ID 被转码了两层',
)
assert.deepEqual(parseShopInput('https://www.tiktok.com/@someone/video/7496267597483510729?x=%E0%A4%A'), { shareUrl: 'https://www.tiktok.com/@someone/video/7496267597483510729?x=%E0%A4%A' }, '坏的转码不报错')
assert.deepEqual(parseShopInput('https://example.com/shop/1'), {}, '别的网站的链接不当店名去搜')
assert.deepEqual(parseShopInput('  '), {})

// ===== 只认 FastMoss 店铺接口和商品详情接口 =====
const parsed = parseCaptureUrl('https://www.fastmoss.com/api/shop/v3/goods?id=749&page=1&pagesize=5&d_type=28&_time=1797174794&cnonce=73024619')
assert.deepEqual(parsed, { name: 'goods', sellerId: '749', params: { page: '1', pagesize: '5', d_type: '28' } })
assert.equal(parseCaptureUrl('https://www.fastmoss.com/api/shop/V3/baseInfo?id=1')?.name, 'baseInfo')
assert.equal(parseCaptureUrl('https://www.fastmoss.com/api/shop/goodsStats?id=1&order=1,2')?.name, 'goodsStats')
assert.equal(parseCaptureUrl('https://www.fastmoss.com/api/user/index/userInfo'), null)
assert.equal(parseCaptureUrl('https://evil.example/api/shop/v3/goods?id=1'), null)
assert.equal(parseCaptureUrl('https://fastmoss.com.evil.example/api/shop/v3/goods?id=1'), null)
assert.deepEqual(parseCaptureUrl('https://www.fastmoss.com/api/goods/v3/overview?product_id=1738717140866860044&d_type=28&_time=1&cnonce=2'), { name: 'product.overview', sellerId: '', params: { product_id: '1738717140866860044', d_type: '28' } }, '商品详情接口名前面加 product.')
assert.equal(parseCaptureUrl('https://www.fastmoss.com/api/goods/V3/investment?product_id=9&d_type=28')?.name, 'product.investment')
assert.equal(parseCaptureUrl('https://www.fastmoss.com/api/goods/v3/search?words=x'), null, '没有商品 ID 的商品接口不要')
assert.equal(captureKey('goods', { page: '1', d_type: '28' }), captureKey('goods', { d_type: '28', page: '1' }), '参数顺序不影响去重')

// ===== 没权限时返回的「示例数据」不能当真 =====
assert.equal(captureVerdict({ code: 200, data: {} }), 'ok')
assert.equal(captureVerdict({ code: 'MAG_AUTH_3017', data: { fake: 1 }, ext: { is_login: 1 } }), 'denied')
assert.equal(captureVerdict({ code: 'MAG_AUTH_3017', data: { fake: 1 }, ext: { is_login: 0 } }), 'guest')
assert.equal(captureVerdict({ code: 'MSG_SAFE_0001', data: { id: 1 }, ext: { is_login: 0 } }), 'verify')
assert.equal(captureVerdict(null), 'bad')
assert.equal(captureVerdict({ code: 500 }), 'bad')

// ===== 给 AI 的资料：去图片、去重复展示字段、长列表截短、逐日按月合并 =====
const compact = compactForAi({
  title: 'Set DREAM HOTEL', img: 'https://x/y.webp', sold_count: 9225, sold_count_show: '9225', region_name: '越南',
  shop_info: { name: 'x' }, list: Array.from({ length: 30 }, (_, index) => ({ k: index, avatar: 'a' })),
}) as Record<string, unknown>
assert.deepEqual(Object.keys(compact).sort(), ['list', 'sold_count', 'title'])
assert.equal((compact.list as unknown[]).length, 21, '20 条 + 一行说明')
assert.deepEqual((compact.list as unknown[])[0], { k: 0 })

const daily = Array.from({ length: 60 }, (_, index) => {
  const date = new Date(Date.UTC(2026, 9, 1 + index)).toISOString().slice(0, 10)
  return { dt: date, inc_sold_count: 10, inc_sale_amount: 1000.5, total_sold_count: 100 + index, inc_sold_count_show: '10' }
})
const months = monthlyRollup(daily, 'dt')
assert.deepEqual(months.map((row) => row.month), ['2026-10', '2026-11'])
assert.equal(months[0].days, 31)
assert.equal(months[0].inc_sold_count, 310, '增量字段按月求和')
assert.equal(months[0].inc_sale_amount, 31015.5)
assert.equal(months[0].total_sold_count, 130, '累计字段取当月最后一天')
assert.equal(months[0].inc_sold_count_show, undefined)
assert.equal((compactForAi(daily) as unknown[]).length, 2, '超过 45 天的逐日数据自动按月合并')
assert.equal((compactForAi(daily.slice(0, 30)) as unknown[]).length, 30, '45 天以内保留逐日')

assert.deepEqual(compactForAi({ header: ['a'], list: [{ source: 'common.goods.product_card', propotion: '84.2%' }, { category: 'live.name' }] }), { list: [{ source: '商品卡', propotion: '84.2%' }, { category: '直播' }] }, '渠道占位词换成中文')

// ===== 历史走势：一段一段读回来的逐日数据合成逐月、逐年 =====
assert.deepEqual(historyEndDates('2022-08-17', '2026-12-12').slice(0, 3), ['2026-12-12', '2026-06-14', '2025-12-15'], '结束日期每次往前挪 181 天')
assert.equal(historyEndDates('2022-08-17', '2026-12-12').length, 9)
assert.deepEqual(historyEndDates('2026-11-01', '2026-12-12'), ['2026-12-12'])
assert.deepEqual(historyEndDates('', '2026-12-12'), [])
const trend = (from: string, days: number, sold: number) => ({
  name: 'recentData',
  params: { start_date: '2025-10-01', end_date: from },
  data: { list: { trend: Array.from({ length: days }, (_, index) => ({ dt: new Date(Date.parse(`${from}T00:00:00Z`) + index * 86_400_000).toISOString().slice(0, 10), inc_sold_count: sold, inc_sale_amount: sold * 200000, inc_live_count: 2, inc_aweme_count: 1, inc_author_count: 0 })) } },
})
const historyCaptures: BattleCapture[] = [trend('2025-10-01', 31, 0), trend('2025-11-01', 61, 10), trend('2025-12-15', 48, 30)]
assert.equal(dailyFromCaptures(historyCaptures).length, 31 + 61 + 31, '重叠的日期只算一次，后读到的为准')
const history = historyFromCaptures(historyCaptures)
assert.deepEqual(history.map((month) => month.month), ['2025-11', '2025-12', '2026-01'], '开头没成交的月份不要')
assert.equal(history[0].sold, 300)
assert.equal(history[1].sold, 14 * 10 + 17 * 30)
assert.equal(history[1].lives, 62)
const years = yearsFromHistory(history)
assert.deepEqual(years.map((year) => [year.year, year.months, year.sold, year.avgPrice, year.peakMonth]), [['2025', 2, 950, 200000, '2025-12'], ['2026', 1, 930, 200000, '2026-01']])
assert.equal(peakDaysFromCaptures(historyCaptures, 2)[0].sold, 30)
const historyText = historyDataText({ history, years, peakDays: peakDaysFromCaptures(historyCaptures, 3), recentDays: [{ date: '2026-01-31', sold: 30, amount: 6000000 }] })
assert.match(historyText, /【逐月合计】[^\n]*\n2025-11,30,60000000,300,200000,60,30,0/)

// ===== 爆款：两个榜轮流取，商品详情页的数字并进来 =====
const item = (id: string, sold: number, extra: Record<string, unknown> = {}) => ({ id, product_id: id, title: `商品 ${id}`, img: `https://img/${id}.webp`, price: '208,996 ₫', ori_price: '400,000 ₫', ctime: '2026-10-13 10:00:00', crate: '11.5%', off_shelves: 0, total_author_count: 41, relate_video_count: 158, relate_live_count: 59, sold_count: sold, sale_amount: sold * 200000, category_name_l3: ['手链'], ...extra })
const productCaptures: BattleCapture[] = [
  { name: 'goods', params: { d_type: '-1', date_type: '-1', page: '1' }, data: { product_list: [item('101', 56000), item('102', 46000, { off_shelves: 1 }), item('103', 39000)] } },
  { name: 'goods', params: { d_type: '28', date_type: '-1', page: '1' }, data: { product_list: [item('201', 9225), item('101', 1800)] } },
  { name: 'goods', params: { d_type: '90', date_type: '90', page: '1' }, data: { product_list: [item('999', 1)] } },
  { name: 'product.base', params: { product_id: '201' }, data: { product: { sold_count: 9300, sale_amount: 3100000000, author_count: 44, aweme_count: 160, live_count: 0, launch_time: 1795608991, commission_rate: '-' } } },
  { name: 'product.overview', params: { product_id: '201', d_type: '28' }, data: { overview: { sold_count: 11786 }, chart_list: [{ dt: '2026-12-09', inc_sold_count: 900 }, { dt: '2026-12-10', inc_sold_count: 0 }], channel_distribution: { units_sold: { list: [{ source: 'common.goods.product_card', propotion: '84.2%' }, { source: 'common.goods.shop_account', propotion: '13.59%' }, { source: 'common.goods.affiliate', propotion: '2.21%' }] } } } },
  { name: 'product.overview', params: { product_id: '102', d_type: '28' }, data: { overview: { sold_count: 0 }, channel_distribution: { units_sold: { list: [{ source: 'common.goods.product_card', propotion: '0%' }] } } } },
  { name: 'product.investment', params: { product_id: '201', d_type: '28' }, data: { overview: { estimate_cost_amount: 29540300, ad_sale_percent: '3.13%' } } },
  { name: 'product.author', params: { product_id: '201' }, data: { total: 26, list: [{ nickname: 'rinabeauty', follower_count: 471103, sold_count: 83, sale_amount: 27805000, start_promoting: '2026-12-06 01:35:11', avatar: 'https://img/a.webp' }] } },
]
assert.deepEqual(topProductIds(productCaptures), ['101', '201', '102', '103'], '全时段榜和近 28 天榜轮流取，去重')
assert.deepEqual(topProductIds(productCaptures, 2), ['101', '201'])
const products = productsFromCaptures(productCaptures)
assert.deepEqual(products.map((product) => product.id), ['101', '102', '103', '201'])
const hot = products.find((product) => product.id === '201')!
assert.deepEqual([hot.rankAll, hot.rank28, hot.sold28, hot.soldTotal, hot.authors, hot.videos, hot.detailed], [0, 1, 9225, 9300, 44, 160, true])
assert.deepEqual(hot.channels, [{ label: '商品卡', share: '84.2%' }, { label: '店铺自营号', share: '13.59%' }, { label: '达人带货', share: '2.21%' }])
assert.equal(hot.adCost28, 29540300)
assert.equal(hot.cover, 'https://img/201.webp')
const first = products[0]
assert.deepEqual([first.rankAll, first.rank28, first.sold28, first.avgPrice, first.listedAt, first.commission, first.detailed], [1, 2, 1800, 200000, '2026-10-13', '11.5%', false])
assert.equal(products[1].offShelf, true)
assert.deepEqual(products[1].channels, [], '近 28 天没成交的不画渠道占比')
const briefs = productBriefs(productCaptures, products)
assert.ok(briefs.includes('"商品ID":"201"') && briefs.includes('rinabeauty') && briefs.includes('商品卡 84.2%'))
assert.ok(!briefs.includes('"商品ID":"101"'), '没读到详情页的不写拆解')
assert.ok(!briefs.includes('https://img/'), '图片地址不发给 AI')

// ===== 店铺概况 =====
const captures: BattleCapture[] = [
  { name: 'baseInfo', params: {}, data: { shop_name: 'Tiệm Trang Sức De Coco', ctime: '2022-08-17', mtime: '2026-12-13 19:38:19', shop_category_name: '时尚配件', currency: 'VND' } },
  { name: 'base', params: {}, data: { sold_count: 1103328, sale_amount: 313310288972, product_count: 303, total_product_count: 1384, author_count: 3993, live_count: 7796, video_count: 14578, currency: 'VND', shop_rate: { shop_rating: 4.9, delivery_rate: '100%', response_rate: '100%', positive_feedback_rate: '98%' } } },
  { name: 'goods', params: { d_type: '28', page: '1' }, data: { product_list: [{ title: 'Darling', sold_count: 5385, img: 'x' }] } },
]
const facts = factsFromCaptures(captures)!
assert.equal(facts.name, 'Tiệm Trang Sức De Coco')
assert.equal(facts.soldCount, 1103328)
assert.equal(facts.rating, 4.9)
assert.equal(facts.deliveryRate, '100%')
assert.equal(factsFromCaptures([]), undefined)
assert.deepEqual(missingSections(captures), ['数据趋势', '成交渠道', '达人榜', '直播汇总', '视频汇总'])
assert.equal(capturesToText(productCaptures).includes('商品成交渠道'), false, '商品详情页的原始数据不整段发给 AI')
assert.match(capturesToText(captures, ['base']), /^【店铺体量与评分】/)
const dataText = capturesToText(captures)
assert.match(dataText, /【商品榜】（参数：d_type=28，page=1）/)
assert.ok(!dataText.includes('"img"'))
assert.equal(formatBig(1103328), '110.33 万')
assert.equal(formatBig(313310288972, 'VND'), '3133.10 亿盾')
assert.equal(formatBig(0), '—')

// ===== 搜索结果 =====
const found = candidatesFromSearch({ list: [{ seller_id: '7496267597483510729', sold_count: 424625, sale_amount: 45046786581, shop_rating: 4.8, shop_info: { name: 'Thanh Phương Jewelry', currency: 'VND', category_name: '时尚配件', avatar: 'a', region: 'VN' } }, { shop_info: {} }] })
assert.equal(found.length, 1)
assert.equal(found[0].name, 'Thanh Phương Jewelry')
assert.deepEqual(candidatesFromSearch(null), [])

// ===== 四步提示词 =====
const head = { name: 'De Coco', region: 'VN', today: '2026-12-13', missing: ['直播汇总'], dataText: 'DATA' }
for (const prompt of [buildHistoryPrompt(head), buildProductsPrompt({ ...head, productText: briefs }), buildContentPrompt(head)]) {
  assert.ok(prompt.includes('要拆解的店铺：De Coco') && prompt.includes('没有读到：直播汇总') && prompt.includes('DATA'))
}
assert.ok(buildHistoryPrompt(head).includes('发展阶段') && buildProductsPrompt({ ...head, productText: '' }).includes('没有读到商品详情页') && buildContentPrompt(head).includes('直播打法'))

// ===== AI 返回的整理 =====
const chapter = normalizeChapter({
  sections: [
    { title: '选品方向', lead: '只做送礼', points: ['四叶草'], table: { head: ['商品', '销量'], rows: [['SAKURA', 56400], ['PONY']] } },
    { title: '', points: ['没标题的章节丢掉'] },
    { title: '坏表格', table: { head: ['只有一列'], rows: [['x']] } },
  ],
  teardowns: [{ productId: ' 201 ', name: 'DREAM HOTEL 七件套', tag: '圣诞礼盒', points: ['款式：酒店造型礼盒', ''] }, { productId: '', points: ['x'] }, { productId: '5', points: [] }],
}, 'products')
assert.equal(chapter.sections.length, 2)
assert.equal(chapter.sections[0].group, 'products')
assert.deepEqual(chapter.sections[0].table, { head: ['商品', '销量'], rows: [['SAKURA', '56400'], ['PONY', '']] })
assert.equal(chapter.sections[1].table, undefined)
assert.deepEqual(chapter.teardowns, [{ productId: '201', name: 'DREAM HOTEL 七件套', tag: '圣诞礼盒', points: ['款式：酒店造型礼盒'] }])
const summaryPrompt = buildSummaryPrompt({ name: 'De Coco', region: 'VN', today: '2026-12-13', facts, sections: chapter.sections, teardowns: chapter.teardowns })
assert.ok(summaryPrompt.includes('【选品方向】只做送礼') && summaryPrompt.includes('DREAM HOTEL 七件套（圣诞礼盒）'))
const report = normalizeShopReport({
  headline: '靠送礼场景和节点新品做起来',
  keyPoints: ['累计 110 万件', '', 3],
  loop: [{ title: '只做送礼', detail: '每款都有送礼理由' }, { detail: '没名字的丢掉' }],
  weaknesses: ['爆款只活 3 到 6 个月'],
  card: { priceBand: '29–35 万盾', mainChannel: '直播 58%' },
}, chapter)
assert.deepEqual(report.keyPoints, ['累计 110 万件', '3'])
assert.deepEqual(report.loop, [{ title: '只做送礼', detail: '每款都有送礼理由' }])
assert.equal(report.sections.length, 2)
assert.equal(report.teardowns.length, 1)
assert.equal(report.card.commission, '未取到')
assert.throws(() => normalizeShopReport({}), /没有写出总结/)
assert.throws(() => normalizeShopReport({}, { sections: [{ title: '成交渠道', lead: 'x', points: ['y'] }], teardowns: [] }), /没有写出总结/, '前面几章有内容也不能掩盖总结写空')
assert.throws(() => normalizeCompare({}), /没有写出对比/)
assert.throws(() => normalizeCompare([]), /没有写出对比/)
assert.deepEqual(normalizeCompare({ summary: 's', insights: ['a'], openSlots: 'x' }), { summary: 's', matrix: undefined, insights: ['a'], openSlots: [] })
assert.deepEqual(normalizeCompare({ matrix: { head: ['方面', 'A', 'B'], rows: [['价位', '29 万盾'], 'bad'] } }).matrix, { head: ['方面', 'A', 'B'], rows: [['价位', '29 万盾', '']] })
const comparePrompt = buildComparePrompt([{ name: 'De Coco', report }, { name: 'Mely', report: { ...report, loop: [] } }])
assert.ok(comparePrompt.includes('它是怎么做起来的：只做送礼（每款都有送礼理由）') && comparePrompt.includes('"对比的方面", "De Coco", "Mely"') && comparePrompt.includes('爆款：DREAM HOTEL 七件套（圣诞礼盒）'))

const run = { shops: [{ status: 'done' }, { status: 'failed' }, { status: 'pending' }] } as unknown as BattleRun
assert.deepEqual(runProgress(run), { done: 1, total: 3 })

// 机会分析：优先级只认四种，其余归到「中」
const withOpps = normalizeShopReport({ headline: 'x', opportunities: [{ title: '新品集中', evidence: '两款新品占 55.4%', action: '测礼盒', priority: '高（建议先做）' }, { title: '价格空档', evidence: 'x', priority: '随便' }, { evidence: '没标题' }], plan: [{ when: '12月下旬', what: '选款打样' }, { what: '没时间' }], advice: '先测礼盒' })
assert.deepEqual(withOpps.opportunities?.map((item) => item.priority), ['高', '中'])
assert.deepEqual(withOpps.plan, [{ when: '12月下旬', what: '选款打样' }])
assert.equal(withOpps.advice, '先测礼盒')

// 看板：三级类目前 4 个 + 其他（原有的「其它」并进其他），直播取汇总和场次
const board = dashboardFromCaptures([
  { name: 'baseInfo', params: {}, data: { shop_avatar: 'https://x/a.png' } },
  { name: 'goodsStats', params: {}, data: { sold_count: 1000, l3_category_sold_ratio: [{ category_name: ['其它'], ratio: '30', sold_count: 300 }, { category_name: ['项链'], ratio: '50', sold_count: 500 }, { category_name: ['耳环'], ratio: '20', sold_count: 200 }] } },
  { name: 'liveAnalysisSummary', params: { d_type: '28' }, data: { total_count: 510, avg_sold_count: 16, avg_enter_count: 7122 } },
  { name: 'liveAnalysis', params: { date_type: '28' }, data: { list: [{ title: 'DEAL 9K', create_time: '1797047919', duration: 10426, sold_count: 1462, sale_amount: 455496611 }] } },
])
assert.equal(board.avatar, 'https://x/a.png')
assert.deepEqual(board.categories.map((item) => `${item.label}${item.share}`), ['项链50', '耳环20', '其他30'])
assert.equal(board.lives[0].count, 510)
assert.deepEqual([board.lives[0].list[0].minutes, board.lives[0].list[0].date], [174, '2026-12-12'])

// 定方向：AI 写的方向要校验；越南盾把「22 万」写成 22 要换回来；不认识的商品 ID 丢掉；进价上限程序算
const directions = normalizeDirections({ directions: [
  { title: '非四叶草礼盒', why: '空位', priceLow: '300,000', priceHigh: 220000, confidence: '高（数据足）', tags: { elements: ['礼盒', '礼盒', ''], avoid: ['四叶草'] }, keyword: ' 饰品  礼盒 ', sampleIds: ['111', 'abc', '222'] },
  { title: '中段银饰', priceLow: 3, priceHigh: 7.5, confidence: '随便' },
  { title: '' },
  { title: '常青礼赠', priceHigh: 150000 },
  { title: '第四个', priceLow: 1 },
] }, { currency: 'VND', productIds: ['111'] })
assert.deepEqual(directions.map((item) => item.id), ['A', 'B', 'C'], '最多 3 个，按顺序编号')
assert.deepEqual([directions[0].priceLow, directions[0].priceHigh], [220000, 300000], '上下限写反了要换过来')
assert.deepEqual([directions[1].priceLow, directions[1].priceHigh], [30000, 75000], '越南盾写成「万」的要换回来')
assert.deepEqual([directions[2].priceLow, directions[2].priceHigh], [150000, 150000], '只写了一头时两头一样')
assert.equal(directions[0].confidence, '高')
assert.equal(directions[1].confidence, '中')
assert.deepEqual(directions[0].tags.elements, [{ label: '礼盒', on: true }])
assert.equal(directions[0].keyword, '饰品 礼盒')
assert.deepEqual(directions[0].sampleIds, ['111'])
assert.throws(() => normalizeDirections({ directions: [] }, { currency: 'VND', productIds: [] }), /方向/)
const cap = directionCostCap({ priceLow: 220000, cnyRate: 0.00028, fees: 0.35, margin: 0.3 })
assert.deepEqual(cap, { priceCny: 61.6, cap: 21.6 })
assert.equal(directionCostCap({ priceLow: 220000, cnyRate: 0.00028, fees: 0.6, margin: 0.6 }).cap, 0, '费用和毛利超过售价时进价上限是 0')
const draft = draftFromDirection(directions[0])
draft.tags.elements[0].on = false
assert.equal(directions[0].tags.elements[0].on, true, '改草稿不影响原方向')
const directionPrompt = buildDirectionPrompt({ region: '越南', currency: 'VND', shops: [{ name: 'A 店', currency: 'VND', report: { card: { priceBand: '29–35 万盾', mainChannel: '直播', commission: '5%', holds: '礼盒', gap: '20 万以下' }, opportunities: [] } as never, products: [{ id: '111', title: '礼盒套装', avgPrice: 330000.4, sold28: 9, soldTotal: 99, cover: 'https://example.invalid/a.webp' } as never] }] })
assert.ok(directionPrompt.includes('111 | 礼盒套装 | 330000 | 9 | 99'), '热销商品按行给 AI')
assert.ok(!directionPrompt.includes('example.invalid'), '图片地址不发给 AI')

console.log('shop-battle smoke ok')
