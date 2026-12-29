/**
 * 履约率：广场的字段几种写法都读得出，没公开不当 0；几家店的样品记录合着用；筛选、排序；换了条件旧的不再读。
 * 后台页是假的，不连平台。运行：npx tsx test/creator-fulfillment-rate.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'vg-fulfillment-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
process.env.VIDEOGENERATE_USER_DATA_DIR = join(root, 'user')

async function main() {
  const { parseFulfillmentRate } = await import('../src/main/modules/tiktok-creator-hub/discoverParser')
  const wrap = (value: unknown) => ({ value, is_authorized: true, status: 0 })
  assert.deepEqual([wrap('85%'), wrap(0.85), wrap(85), wrap(8500), wrap({ value: '8500' })].map(parseFulfillmentRate), [0.85, 0.85, 0.85, 0.85, 0.85])
  assert.deepEqual([{ is_authorized: true, status: 0 }, wrap(0), wrap(''), wrap('N/A'), undefined].map(parseFulfillmentRate), Array(5).fill(undefined), '没公开就是没读到')

  const { platformRates } = await import('../src/shared/creatorHubDiscovery')
  const s = (creatorId: string, rate: number | undefined, syncedAt: number) => ({ creatorId, creatorHandle: `H${creatorId}`, platformFulfillmentRate: rate, syncedAt, createdAt: 1 })
  const rates = platformRates([s('1', 0.9, 20), s('1', 0.2, 10), s('1', undefined, 30), s('2', 0, 5)])
  assert.deepEqual([rates.get('1'), rates.get('h1'), rates.get('2'), rates.get('3')], [0.9, 0.9, 0, undefined], '取最近一次的；样品申请里写明的 0 是真的 0')

  const { creatorHubRepo: repo } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { creatorHubService: service, setMarketPageForTest } = await import('../src/main/modules/tiktok-creator-hub/service')
  const now = Date.now()
  for (const id of ['s1', 's2']) repo.saveShop({ id, name: id, region: 'VN', shopId: id.slice(1), loginState: 'valid', createdAt: now, updatedAt: now } as any)
  // 5 号的履约率只在另一家店的样品申请里有
  repo.upsertSamples([{ id: 's2:a5', shopId: 's2', applyId: 'a5', creatorId: '5', creatorHandle: 'h5', creatorNickname: '', followers: 1, productId: 'p', productTitle: '', skuId: '', status: 1, stage: 'pending_review', hasSampleOrder: false, platformOverdue: false, createdAt: now, syncedAt: now, platformFulfillmentRate: 0.6 }] as any)

  let reads = 0
  let hold: Promise<void> | undefined
  const contents = { mainFrame: { executeJavaScript: async (code: string) => {
    if (code.includes('old')) reads += 1
    await hold
    const page = Number(/"page\\?":\s*(\d+)/.exec(code)?.[1] ?? 0)
    // 每 4 人：90%、40%、没公开、没公开
    const people = Array.from({ length: 20 }, (_, i) => page * 20 + i + 1).map((n) => ({ creator_oecuid: wrap(String(n)), handle: wrap(`h${n}`), nickname: wrap(`N${n}`), follower_cnt: wrap('1000'), sample_fulfillment_rate: n % 4 === 1 && n !== 5 ? wrap('9000') : n % 4 === 2 ? wrap('4000') : { is_authorized: true, status: 0 } }))
    return { status: 200, text: JSON.stringify({ code: 0, next_pagination: { has_more: page < 19, next_page: page + 1 }, creator_profile_list: people }) }
  } } }
  setMarketPageForTest((_target, task) => task(contents as any))
  const rate = (row: { platformFulfillmentRate?: number }) => row.platformFulfillmentRate

  const all = await service.marketBrowse({ query: { shopId: 's1', sort: 'gmv' }, page: 1, client: 'x' })
  assert.deepEqual(all.rows.slice(0, 5).map(rate), [0.9, 0.4, undefined, undefined, 0.6])
  assert.deepEqual([all.excluded, all.lowFulfillment], [0, 0])

  const kept = await service.marketBrowse({ query: { shopId: 's1', sort: 'gmv', fulfillMin: 0.8 }, page: 1, client: 'x' })
  assert.ok(kept.rows.every((row) => rate(row) == null || rate(row)! >= 0.8) && kept.rows.some((row) => rate(row) == null), '没读到的留着')
  assert.ok(kept.lowFulfillment! > 0 && kept.excluded === 0, '单独算，不混进「不发给」')
  const known = await service.marketBrowse({ query: { shopId: 's1', sort: 'gmv', fulfillMin: 0.5, fulfillKnown: true }, page: 1, client: 'x' })
  assert.ok(known.rows.length && known.rows.every((row) => rate(row)! >= 0.5))

  const quick = await service.marketBrowse({ query: { shopId: 's1', sort: 'fulfillment', keyword: 'q' }, page: 1, client: 'x', quick: true })
  assert.deepEqual([quick.loaded, quick.rows.length, quick.unsettled], [40, 40, true], '够一页就先给')
  const settled = await service.marketBrowse({ query: { shopId: 's1', sort: 'fulfillment', keyword: 'q' }, page: 1, client: 'x', settle: true })
  assert.ok(settled.rows.length === 0 && settled.loaded > quick.loaded)
  const sorted = await service.marketBrowse({ query: { shopId: 's1', sort: 'fulfillment', keyword: 'q' }, page: 1, client: 'x', quick: true })
  const values = sorted.rows.map((row) => rate(row) ?? -1)
  assert.deepEqual(values, [...values].sort((a, b) => b - a))
  assert.deepEqual([sorted.unsettled, values[0]], [false, 0.9])

  // 换了条件：旧的那次读完手上这页就停
  let release = () => {}
  hold = new Promise((resolve) => { release = resolve })
  const old = service.marketBrowse({ query: { shopId: 's1', sort: 'fit', goods: ['earring'], keyword: 'old' }, page: 1, client: 'y' })
  await new Promise((resolve) => setTimeout(resolve, 1200))
  assert.equal(reads, 1)
  const fresh = service.marketBrowse({ query: { shopId: 's1', sort: 'gmv', keyword: 'new' }, page: 1, client: 'y', quick: true })
  release(); hold = undefined
  assert.ok((await old).loaded <= 20, '旧条件不再接着读')
  assert.equal((await fresh).rows.length, 40)

  // 没存进达人库的人：详情里也有平台数据；收藏 = 存进去
  const detail = await service.getCreatorDetail({ shopId: 's1', creatorId: '1' })
  assert.deepEqual([detail.inLibrary, detail.pool?.handle, detail.platformRate], [false, 'h1', 0.9])
  service.setPoolStar({ ids: ['s1:1'], starred: true })
  const saved = await service.getCreatorDetail({ shopId: 's1', creatorId: '1' })
  assert.deepEqual([saved.inLibrary, saved.pool?.starred], [true, true])
  setMarketPageForTest()
  console.log('creator fulfillment rate smoke ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
