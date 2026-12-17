import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** 投放读接口提速：库没变就用上次的结果，一写入就重算；商品分析按天汇总后数字不变 */
const root = mkdtempSync(join(tmpdir(), 'gmv-read-speed-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

async function main() {
  const { gmvMaxRepo, closeGmvMaxSqlite, gmvNeedsCoverIndex } = await import('../src/main/modules/tiktok-gmv-max/sqlite')
  const { cachedGmvRead } = await import('../src/main/modules/tiktok-gmv-max/readCache')
  const metric = (creativeId: string, statDate: string, cost: string, name = '') => ({
    id: `${creativeId}:${statDate}`, campaignId: 'c1', storeId: 's1', creativeId, creativeName: '', itemGroupId: 'p1', statDate, source: 'x',
    cost, grossRevenue: '10.1', orders: '1', syncedAt: 1, raw: name ? { product_name: name } : {},
  }) as any
  gmvMaxRepo.saveCreativeMetric(metric('v1', '2026-12-01', '0.1', '旧名'))
  gmvMaxRepo.saveCreativeMetric(metric('v2', '2026-12-01', '0.2'))
  gmvMaxRepo.saveCreativeMetric(metric('v1', '2026-12-02', '5', '新名'))
  assert.equal(gmvNeedsCoverIndex(), false, '小库直接建好索引')

  const { days, creativeCounts } = gmvMaxRepo.listCreativeProductDaily('2026-12-01', '2026-12-02', ['c1'])
  assert.deepEqual(days.map((row) => [row.statDate, Number(row.cost).toFixed(4), row.orders]), [['2026-12-02', '5.0000', 1], ['2026-12-01', '0.3000', 2]])
  assert.equal(creativeCounts.get('c1:p1'), 2)
  assert.equal(gmvMaxRepo.creativeProductNames('2026-12-01', '2026-12-02', ['p1']).get('c1:p1'), '新名')

  // 素材合计：每个素材一行，最新那天的原始数据按行取
  const total = gmvMaxRepo.listCreativeScopeTotals().find((row) => row.creativeId === 'v1')!
  assert.deepEqual([total.samples, total.days, total.firstDay, total.lastDay, total.cost.toFixed(1), total.orders], [2, 2, '2026-12-01', '2026-12-02', '5.1', 2])
  assert.equal(gmvMaxRepo.creativeMetricsByRow([total.latestRow]).get(total.latestRow)?.statDate, '2026-12-02')
  gmvMaxRepo.saveCreativeMetric(metric('v1', '2026-12-03', '1'))
  assert.equal(gmvMaxRepo.listCreativeScopeTotals().find((row) => row.creativeId === 'v1')?.samples, 3, '写入后合计要跟着变')
  gmvMaxRepo.removeCreativeMetric('v1:2026-12-03')

  // 素材页搜索：按素材名、计划名、商品名都能搜到，属于别的计划的素材名不算
  const search = (text: string, extra = {}) => gmvMaxRepo.listCreativeMetricAggregatePage('2026-12-01', '2026-12-02', { search: text, ...extra })
  const found = (text: string, extra = {}) => search(text, extra).items.map((row) => row.sample.creativeId).sort()
  gmvMaxRepo.saveCreativeAsset({ id: 'a1', storeId: 's1', creativeId: 'v1', campaignId: 'c1', name: '金色耳环', syncedAt: 1 } as any)
  gmvMaxRepo.saveCreativeAsset({ id: 'a2', storeId: 's1', creativeId: 'v2', name: '通用项链', syncedAt: 1 } as any)
  gmvMaxRepo.saveCreativeAsset({ id: 'a3', storeId: 's1', creativeId: 'v2', campaignId: 'other', name: '别的计划', syncedAt: 1 } as any)
  assert.deepEqual(found('金色'), ['v1'])
  assert.deepEqual(found('项链'), ['v2'])
  assert.deepEqual(found('别的计划'), [])
  assert.deepEqual(found('p1'), ['v1', 'v2'])
  assert.deepEqual(found('金色', { state: 'testing' }), ['v1'])
  assert.equal(search('', { state: 'testing' }).summary.cost.toFixed(1), '5.3')
  const segments = search('')
  assert.equal(segments.overall!.count, 2)
  assert.deepEqual(search('', { page: 9 }).segments, segments.segments, '翻过头时各分段合计还在')

  let runs = 0
  const read = (now: number) => cachedGmvRead('getCampaignPage', [{}], () => ++runs, now)
  assert.equal(await read(0), 1)
  assert.equal(await read(1_000), 1, '库没变用上次的')
  gmvMaxRepo.saveCreativeMetric(metric('v3', '2026-12-02', '1'))
  assert.equal(await read(2_000), 2, '有新数据就重算')
  assert.equal(await read(60_000), 3, '隔太久也重算')
  // raw 不再重复存正式字段里已有的值；币种、视频 ID 和没见过的字段要留下
  const { parseGmvMaxCreativeReportRow } = await import('../src/main/modules/tiktok-gmv-max/reportContract')
  const parsed = parseGmvMaxCreativeReportRow({
    dimensions: { campaign_id: 'c9', item_group_id: 'p9', item_id: '777', stat_time_day: '2026-12-02 00:00:00' },
    metrics: { cost: '12', gross_revenue: '30', orders: '2', currency: 'VND', creative_delivery_status: 'DELIVERING', product_name: '新品' },
  }, 's9', 1)!
  assert.deepEqual(parsed.raw, { item_id: '777', product_name: '新品', metrics: { currency: 'VND' } })
  assert.deepEqual([parsed.cost, parsed.grossRevenue, parsed.orders, parsed.status], ['12', '30', '2', 'DELIVERING'])
  gmvMaxRepo.saveCreativeMetric({ ...parsed, id: 'slim', statDate: new Date().toISOString().slice(0, 10) })
  assert.equal(gmvMaxRepo.creativeStoreCurrency('s9'), 'VND')

  // 启动清理：回测只留最近 5 次；作废任务只清 30 天前、没被引用的
  for (let index = 0; index < 8; index += 1) gmvMaxRepo.saveBacktest({ id: `b${index}`, createdAt: index } as any)
  const task = (id: string, status: string, localDate: string) => gmvMaxRepo.saveSopTask({ id, sopInstanceId: 'i', localDate, status, updatedAt: 1 } as any)
  const today = Date.parse('2026-12-17T00:00:00Z')
  task('old', 'superseded', '2026-10-01'); task('linked', 'superseded', '2026-10-01'); task('done', 'completed', '2026-10-01'); task('recent', 'superseded', '2026-12-10')
  gmvMaxRepo.saveSopAutomationRun({ id: 'r', campaignId: 'c1', sopInstanceId: 'i', localDate: '2026-10-01', status: 'completed', taskId: 'linked', updatedAt: 1 } as any)
  assert.deepEqual(gmvMaxRepo.pruneStaleRecords(today), { backtests: 3, tasks: 1 })
  assert.deepEqual(gmvMaxRepo.listBacktests().map((item) => item.id), ['b7', 'b6', 'b5', 'b4', 'b3'])
  assert.deepEqual(gmvMaxRepo.listSopTasks().map((item) => item.id).sort(), ['done', 'linked', 'recent'])
  closeGmvMaxSqlite()
  console.log('gmv-read-speed.smoke ok')
}
main().finally(() => rmSync(root, { recursive: true, force: true })).catch((error) => { console.error(error); process.exit(1) })
