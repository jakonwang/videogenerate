import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { computeOverview, overviewMetricsLine, percentChange, withBusinessSignals, type OverviewInput } from '../src/shared/overviewReport'
import { dailyBriefItems, dailyHeadline, type ReportItem, type ReportReview } from '../src/shared/contentReports'
import { buildBriefCard } from '../src/main/modules/content-hub/feishuPush'

const DAY = 86_400_000
const now = Date.UTC(2026, 10, 20, 12)

function item(ref: string, ageDays: number, extra: Partial<ReportItem> = {}): ReportItem {
  return { ref, line: 'clone', status: 'ready', route: '/clone', updatedAt: now - ageDays * DAY, ...extra }
}

function emptyContent(): OverviewInput['content'] {
  return { items: [], reviews: {}, feedback: [], pendingReviews: 0 }
}

function ids(list: Array<{ id: string }>) {
  return list.map((entry) => entry.id)
}

async function main() {
  // 1. percentChange guards against missing or zero baselines.
  assert.equal(percentChange(120, 100), 20)
  assert.equal(percentChange(80, 0), null)
  assert.equal(percentChange(null, 100), null)

  // 2. Nothing connected and nothing produced: quiet report, ads/creators/inventory marked unavailable.
  let report = computeOverview({ now, content: emptyContent() })
  assert.equal(report.problems.length + report.growth.length + report.todos.length, 0)
  assert.ok(report.headline.includes('一切正常'))
  assert.deepEqual(report.sources, { ads: false, creators: false, inventory: false })
  assert.equal(report.kpis.find((kpi) => kpi.key === 'gmv')!.available, false)
  assert.equal(report.kpis.find((kpi) => kpi.key === 'gmv')!.value, null)

  // 3. Ads: GMV down, spend up with flat orders, a campaign burning money, one with a ROI slide.
  report = computeOverview({
    now,
    content: emptyContent(),
    ads: {
      currency: 'USD',
      current: { spend: 1300, revenue: 1600, orders: 40 },
      previous: { spend: 1000, revenue: 2400, orders: 50 },
      campaigns: [
        { id: 'c1', name: '耳环主推', current: { spend: 1000, revenue: 1600, orders: 40 }, previous: { spend: 900, revenue: 2400, orders: 50 } },
        { id: 'c2', name: '项链测款', current: { spend: 300, revenue: 0, orders: 0 }, previous: { spend: 100, revenue: 0, orders: 0 } },
      ],
      pendingActions: 3,
    },
  })
  assert.deepEqual(ids(report.problems).slice(0, 2).sort(), ['ads.gmv.down', 'ads.spend.noorders'])
  assert.ok(ids(report.problems).includes('ads.roi.down'))
  assert.ok(ids(report.problems).includes('ads.campaign.noorders'))
  assert.ok(report.problems.find((entry) => entry.id === 'ads.campaign.noorders')!.detail.includes('项链测款'))
  assert.ok(ids(report.problems).includes('ads.campaign.roi'))
  assert.deepEqual(ids(report.todos), ['ads.actions'])
  // 点提醒直达那几个计划：掉得最多的、多花没出单的、拖低 ROI 的
  const routeOf = (id: string) => report.problems.find((entry) => entry.id === id)!.route
  assert.equal(routeOf('ads.gmv.down'), '/plugins/tiktok-gmv-max-optimizer?campaigns=c1&days=7')
  assert.equal(routeOf('ads.campaign.noorders'), '/plugins/tiktok-gmv-max-optimizer?campaigns=c2&days=7')
  assert.equal(routeOf('ads.campaign.roi'), '/plugins/tiktok-gmv-max-optimizer?campaigns=c1&days=7')
  assert.equal(routeOf('ads.spend.noorders'), '/plugins/tiktok-gmv-max-optimizer?campaigns=c2,c1&days=7')
  assert.equal(routeOf('ads.roi.down'), '/plugins/tiktok-gmv-max-optimizer?campaigns=c1,c2&days=7')
  assert.ok(report.problems.find((entry) => entry.id === 'ads.gmv.down')!.detail.includes('掉得最多：耳环主推（2,400 → 1,600）'))
  const gmv = report.kpis.find((kpi) => kpi.key === 'gmv')!
  assert.equal(gmv.change, -33.3)
  assert.equal(gmv.currency, 'USD')
  assert.equal(report.kpis.find((kpi) => kpi.key === 'roi')!.value, 1.23)
  assert.ok(report.headline.includes('1,600 USD'))
  assert.ok(report.headline.includes('严重问题'))
  // Errors sort ahead of warnings.
  assert.equal(report.problems[0]!.level, 'error')

  // 4. Ads growing: growth signals, no problems.
  report = computeOverview({
    now,
    content: emptyContent(),
    ads: { currency: 'USD', current: { spend: 1000, revenue: 3000, orders: 90 }, previous: { spend: 1000, revenue: 2000, orders: 60 }, campaigns: [], pendingActions: 0 },
  })
  assert.deepEqual(ids(report.problems), [])
  assert.deepEqual(ids(report.growth).sort(), ['ads.gmv.up', 'ads.roi.up'])

  // 5. Content: approval rate drop against the previous window, failures, pending reviews, unpublished approvals.
  const items: ReportItem[] = []
  const reviews: Record<string, ReportReview> = {}
  for (let i = 0; i < 10; i += 1) {
    const ref = `old-${i}`
    items.push(item(ref, 10))
    reviews[ref] = { ref, line: 'clone', decision: i < 9 ? 'approved' : 'redo', decidedAt: now - 10 * DAY }
  }
  for (let i = 0; i < 10; i += 1) {
    const ref = `new-${i}`
    items.push(item(ref, 2))
    reviews[ref] = { ref, line: 'clone', decision: i < 5 ? 'approved' : 'redo', decidedAt: now - 2 * DAY }
  }
  items.push(item('broken', 1, { status: 'failed', productName: '珍珠耳环' }))
  report = computeOverview({ now, content: { items, reviews, feedback: [{ decision: 'redo', reason: 'product_mismatch', createdAt: now - DAY }], pendingReviews: 4 } })
  assert.ok(ids(report.problems).includes('content.approval.down'))
  assert.ok(ids(report.problems).includes('content.failed'))
  assert.ok(report.problems.find((entry) => entry.id === 'content.failed')!.detail.includes('珍珠耳环'))
  assert.ok(ids(report.todos).includes('content.review'))
  assert.ok(ids(report.todos).includes('content.unpublished'))
  const approval = report.kpis.find((kpi) => kpi.key === 'approvalRate')!
  assert.equal(approval.value, 50)
  assert.equal(approval.previous, 90)
  assert.equal(approval.change, -40)
  assert.deepEqual(report.funnel.map((step) => step.value), [10, 5, 0, 0])
  assert.equal(report.funnel[1]!.rate, 50)

  // 5b. 有人看没人买、达人没回消息
  report = computeOverview({
    now,
    content: emptyContent(),
    creators: { gmv: 0, orders: 0, awaitingContent: 0, overdueSamples: 0, pendingReview: 0, productsMissingCost: 0, replies: [{ shopId: 's1', name: '一店', count: 2, oldestAt: now - 3 * 3_600_000 }, { shopId: 's2', name: '二店', count: 5, oldestAt: now - 3 * DAY }, { shopId: 's3', name: '三店', count: 0 }] },
    nosale: { total: 3, days: 28, minViews: 100, top: [{ name: 'A-1', views: 1200 }] },
    products: [{ productId: 'p1', productName: '亏', tiktokProductIds: ['t1', 't2'], adsDays: 14, adsSpend: 10, newContent: 1, signals: [{ key: 'ads_unprofitable', params: { roi: 1, breakEvenRoi: 2 } }] }],
  })
  const nosale = report.problems.find((entry) => entry.id === 'shop.nosale')!
  assert.equal(nosale.route, '/launch?filter=nosale&shop=all')
  assert.ok(nosale.detail.includes('A-1（1,200 人看过）'))
  const reply = report.todos.find((entry) => entry.id === 'creators.reply')!
  assert.equal(reply.title, '7 个达人的消息还没回')
  assert.equal(reply.route, '/plugins/tiktok-creator-hub?tab=inbox&view=unreply&shop=s2')
  assert.ok(reply.detail.includes('最久的等了 3 天') && reply.detail.includes('先打开二店') && !reply.detail.includes('三店'))
  assert.equal(report.problems.find((entry) => entry.id === 'product.p1.loss')!.route, '/plugins/tiktok-gmv-max-optimizer?productId=t1,t2&days=14')
  report = computeOverview({ now, content: emptyContent(), nosale: { total: 0, days: 28, minViews: 100, top: [] } })
  assert.ok(!ids(report.problems).includes('shop.nosale'))

  // 6. Creators, inventory, products, health.
  report = computeOverview({
    now,
    content: emptyContent(),
    creators: { gmv: 500, previousGmv: 1000, orders: 12, previousOrders: 20, awaitingContent: 2, overdueSamples: 3, pendingReview: 5, productsMissingCost: 1 },
    inventory: [
      { sku: 'EAR-01', risk: 'out_of_stock', averageDaily: 9 },
      { sku: 'NEC-02', risk: 'reorder', daysToStockout: 4.6, averageDaily: 3 },
      { sku: 'RING-03', risk: 'healthy', daysToStockout: 60, averageDaily: 1 },
    ],
    products: [
      { productId: 'p1', productName: '珍珠耳环', adsSpend: 200, newContent: 0, signals: [{ key: 'ads_winner', params: { name: '开箱', roi: 4.2, avgRoi: 2.1, orders: 9 } }, { key: 'ads_unprofitable', params: { roi: 1.1, breakEvenRoi: 1.8 } }] },
      { productId: 'p2', productName: '项链', adsSpend: 0, newContent: 0, signals: [] },
    ],
    health: [
      { level: 'ok', title: '模型配置', detail: '已配置' },
      { level: 'error', title: 'TikTok 创意账号', detail: '授权已过期', route: '/plugins/tiktok-creative-studio' },
    ],
  })
  const problemIds = ids(report.problems)
  for (const id of ['creators.gmv.down', 'creators.overdue', 'inventory.out', 'inventory.reorder', 'product.p1.stale', 'product.p1.loss', 'system.health']) {
    assert.ok(problemIds.includes(id), `missing problem ${id}`)
  }
  assert.equal(report.problems.find((entry) => entry.id === 'system.health')!.title, 'TikTok 创意账号')
  // Several setup issues collapse into one line so they don't bury business problems.
  const many = computeOverview({ now, content: emptyContent(), health: [{ level: 'warning', title: '磁盘', detail: '空间不足' }, { level: 'error', title: '模型配置', detail: '未配置', route: '/settings' }] })
  assert.equal(many.problems.length, 1)
  assert.equal(many.problems[0]!.title, '2 项系统设置需要处理')
  assert.equal(many.problems[0]!.level, 'error')
  assert.equal(many.problems[0]!.route, '/settings')
  assert.ok(!problemIds.some((id) => id.startsWith('product.p2')))
  assert.ok(report.problems.find((entry) => entry.id === 'inventory.reorder')!.detail.includes('NEC-02（约 4 天）'))
  assert.deepEqual(ids(report.growth), ['product.p1.winner'])
  assert.deepEqual(ids(report.todos).sort(), ['creators.cost', 'creators.pending'])
  assert.equal(report.kpis.find((kpi) => kpi.key === 'creatorGmv')!.change, -50)
  assert.equal(report.funnel[3]!.value, 12)
  assert.deepEqual(report.sources, { ads: false, creators: true, inventory: true })

  // 6b. 全店成交：投放和达人是其中一部分，不相加；达人用同一份店铺数据；缺店、缺天要说
  const ads7 = { currency: 'USD', current: { spend: 100, revenue: 400, orders: 9 }, previous: { spend: 100, revenue: 400, orders: 9 }, campaigns: [], pendingActions: 0 }
  const hub28 = { gmv: 9000, previousGmv: 8000, orders: 300, windowDays: 28, awaitingContent: 0, overdueSamples: 2, pendingReview: 1, productsMissingCost: 1 }
  const whole = { currency: 'USD', gmv: 1000, previousGmv: 800, orders: 30, previousOrders: 25, creatorGmv: 700, previousCreatorGmv: 700, missingShops: [] as string[], missingDays: 0 }
  report = computeOverview({ now, content: emptyContent(), ads: ads7, creators: hub28, shop: whole })
  const kpi = (key: string) => report.kpis.find((entry) => entry.key === key)!
  assert.equal(kpi('shopGmv').value, 1000)
  assert.equal(kpi('shopGmv').change, 25)
  assert.equal(kpi('creatorGmv').value, 700)
  assert.equal(kpi('creatorGmv').warn, undefined)
  assert.equal(report.funnel[3]!.value, 30)
  assert.ok(!ids(report.growth).includes('creators.gmv.up'))
  // 提醒直接到能处理的那一栏
  assert.ok(report.problems.find((entry) => entry.id === 'creators.overdue')!.route!.endsWith('?tab=samples&view=ship'))
  assert.ok(report.todos.find((entry) => entry.id === 'creators.pending')!.route!.endsWith('?tab=samples'))
  assert.ok(report.todos.find((entry) => entry.id === 'creators.cost')!.route!.endsWith('?tab=costs'))
  report = computeOverview({ now, content: emptyContent(), shop: { ...whole, previousGmv: null, previousCreatorGmv: null, missingShops: ['B 店'], missingDays: 2 } })
  assert.equal(kpi('shopGmv').change, null)
  assert.equal(kpi('shopGmv').warn, '不含 1 个店')
  // 没有店铺数据：总成交写「未连接」，不拿投放 + 达人去凑；达人写明按几天算，订单只取一边
  report = computeOverview({ now, content: emptyContent(), ads: ads7, creators: hub28 })
  assert.equal(kpi('shopGmv').available, false)
  assert.equal(kpi('creatorGmv').warn, '按近 28 天算')
  assert.equal(report.funnel[3]!.value, 9)

  // 7. Daily brief: business problems go first, content items stay, "一切正常" disappears, growth goes last.
  const adsReport = computeOverview({
    now,
    content: emptyContent(),
    ads: { currency: 'USD', current: { spend: 1300, revenue: 1600, orders: 40 }, previous: { spend: 1000, revenue: 2400, orders: 50 }, campaigns: [], pendingActions: 2 },
    creators: { gmv: 900, previousGmv: 600, orders: 10, previousOrders: 6, awaitingContent: 0, overdueSamples: 0, pendingReview: 0, productsMissingCost: 0 },
    health: [{ level: 'error', title: '模型配置', detail: '未配置', route: '/settings' }],
  })
  const contentItems = dailyBriefItems({ pendingReviews: 2, items: [], health: [], now })
  const merged = withBusinessSignals(contentItems, adsReport)
  assert.equal(merged[0]!.kind, 'business')
  assert.equal(merged[0]!.level, 'error')
  assert.ok(merged.some((entry) => entry.kind === 'review_pending'))
  assert.ok(merged.some((entry) => entry.title.includes('投放调整建议')))
  assert.ok(!merged.some((entry) => entry.title === '模型配置'), 'system health is left to the content brief')
  assert.equal(merged.at(-1)!.kind, 'growth')
  assert.ok(merged.at(-1)!.title.includes('达人带货 GMV 增长'))
  const quiet = withBusinessSignals(dailyBriefItems({ pendingReviews: 0, items: [], health: [], now }), adsReport)
  assert.ok(!quiet.some((entry) => entry.kind === 'suggestion'))
  assert.deepEqual(withBusinessSignals(contentItems, null), contentItems)
  const metrics = overviewMetricsLine(adsReport)
  assert.equal(metrics, '近 7 天投放 GMV 1,600 USD（-33.3%） · ROI 1.23（-48.7%） · 投放订单 40（-20%） · 达人带货 GMV 900（+50%）')
  assert.equal(overviewMetricsLine(computeOverview({ now, content: emptyContent() })), '')

  const card = buildBriefCard({ kind: 'daily', periodKey: '2026-11-20', headline: dailyHeadline(merged), metrics, items: merged }) as any
  const cardText = JSON.stringify(card)
  assert.ok(cardText.includes('📊 近 7 天投放 GMV'))
  assert.ok(cardText.includes('📈 **达人带货 GMV 增长'))
  assert.equal(card.card.header.template, 'red')

  // 8. Gatherer on an empty data dir: no modules set up, still returns a report.
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-overview-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  try {
    const { configureAppPathRuntime } = await import('../src/main/lib/paths')
    configureAppPathRuntime({ dataDir: root, userDataDir: root })
    const { readAdsInput, readCreatorsInput } = await import('../src/main/modules/content-hub/overview')
    assert.equal(readAdsInput(7, now), null)
    assert.equal(await readCreatorsInput(now), null)
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }

  console.log('business overview smoke ok')
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error)
  process.exit(1)
})
