/**
 * 子账号按店过滤、去掉成本利润：登记过的每个方法都用两家店的数据走一遍。
 * 甲店 shop-a（投放 111）是他的，乙店 shop-b（222）不是；丙店 shop-c（333）用来看几家店合计。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TeamRelayActor } from '../src/shared/cloud/team'

const root = mkdtempSync(join(tmpdir(), 'vg-team-scope-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'desktop')

const level = { research: 'edit', create: 'edit', publish: 'edit', products: 'edit', ads: 'edit', creators: 'edit', business: 'edit' } as const
const who = (memberId: string, shops: string[] | null, switches: string[] = ['seeProfit']) => ({ memberId, name: memberId, shops: shops && shops.map((key) => ({ key, name: key })), switches, features: level }) as unknown as TeamRelayActor
const A = who('m-a', ['shop-a'])
const AC = who('m-ac', ['shop-a', 'shop-c'])
const POOR = who('m-poor', null, [])
const POOR_A = who('m-poor-a', ['shop-a'], [])

/** 别家店的数一律 5555…，成本利润一律 424242：出现就是漏了 */
const FOREIGN = /shop-b|乙店|ARUA Store 2|p-b\d|camp-b|"222"|5555/
const SECRET = 424242
const has = (value: unknown, word: string | number | RegExp) => (word instanceof RegExp ? word.test(JSON.stringify(value) ?? '') : (JSON.stringify(value) ?? '').includes(String(word)))

async function main() {
  await import('./seller-inventory.seed')
  const { creatorHubRepo } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { sellerInventoryRepo } = await import('../src/main/modules/seller-inventory/repo')
  const { sellerInventoryService } = await import('../src/main/modules/seller-inventory/service')
  const { storeProductsRepo } = await import('../src/main/modules/store-products/repo')
  const { shiftDate, zonedDate } = await import('../src/shared/sellerInventory')
  const { runScoped, scopeArgs, scopeResult, setTeamScopeDepsForTest, TEAM_SCOPE_METHODS } = await import('../src/main/modules/cloud-sync/teamScope')
  const { SHOP_SCOPED, PROFIT_STRIPPED } = await import('../src/shared/cloud/teamScope')
  const { relayRule } = await import('../src/shared/cloud/teamRules')
  const now = Date.now()
  creatorHubRepo.saveShop({ id: 'shop-c', name: '丙店', region: 'VN', shopId: '333', timezone: 'Asia/Ho_Chi_Minh', loginState: 'valid', createdAt: now, updatedAt: now } as any)

  /* ---------------- 登记的都有实现，做好的都登记了 */
  for (const [names, part] of [[SHOP_SCOPED, 'shop'], [PROFIT_STRIPPED, 'profit']] as const) {
    const done = Object.entries(TEAM_SCOPE_METHODS).flatMap(([ns, methods]) => Object.entries(methods).filter(([, spec]) => spec[part]).map(([method]) => `${ns}.${method}`))
    assert.deepEqual([...names].sort(), done.sort(), `${part}：登记的和做好的要一致`)
  }

  /* ---------------- 假数据 */
  const tasks: any[] = [
    { id: 't-a', productId: 'p-a1', connectionUid: 'u-a', state: 'published' },
    { id: 't-b', productId: 'p-b1', connectionUid: 'u-b', state: 'published', title: '乙店的视频' },
    { id: 't-c', productId: 'p-c1', connectionUid: 'u-c', state: 'published' },
    { id: 't-none', state: 'draft', title: '别人的草稿 5555' },
  ]
  const productShop: Record<string, string> = { 'p-a1': 'shop-a', 'p-b1': 'shop-b', 'p-c1': 'shop-c' }
  const drafts: any[] = [
    { id: 'd-a', publishes: [{ shopKey: 'shop-a', shopName: '甲店' }], skus: [{ costCny: SECRET, price: 9 }], options: { pricing: { rate: SECRET, markup: 2, shipping: 3 } }, source: { priceText: `${SECRET}` } },
    { id: 'd-b', publishes: [{ shopKey: 'shop-b', shopName: '乙店' }], skus: [] },
    { id: 'd-ab', publishes: [{ shopKey: 'shop-a', shopName: '甲店' }, { shopKey: 'shop-b', shopName: '乙店' }], skus: [] },
    { id: 'd-none', publishes: [], title: '5555', skus: [] },
  ]
  let owners: Record<string, string> = {}
  setTeamScopeDepsForTest({
    adStoreOf: async (key) => ({ 'shop-a': '111', 'shop-b': '222', 'shop-c': '333' })[key] || '',
    adBindings: async () => [['bind-a', '111', '甲店'], ['bind-b', '222', '乙店'], ['bind-c', '333', '丙店']].map(([id, storeId, storeName]) => ({ id: id!, storeId: storeId!, storeName: storeName!, advertiserId: `adv-${id}`, advertiserName: '' })),
    campaigns: async () => [['camp-a', '111', 'bind-a'], ['camp-b', '222', 'bind-b'], ['camp-c', '333', 'bind-c']].map(([id, storeId, bindingId]) => ({ id: id!, storeId: storeId!, bindingId: bindingId! })),
    recommendation: async (id) => ({ 'r-a': { campaignId: 'camp-a' }, 'r-b': { campaignId: 'camp-b' } })[id],
    adChangeCampaign: async (id) => ({ 'c-a': 'camp-a', 'c-b': 'camp-b' })[id],
    listingPricing: async () => ({ rate: 3500, markup: 2.6, shipping: 15000, roundTo: 1000 }),
    publishTasks: async () => tasks,
    productShops: async (ids) => new Map(ids.filter((id) => productShop[id]).map((id) => [id, [productShop[id]!]])),
    editBatchShops: async (id) => ({ 'batch-a': ['shop-a'], 'batch-b': ['shop-b'], 'batch-ab': ['shop-a', 'shop-b'] })[id] || [],
    outreachShop: async (id) => ({ 'o-a': 'shop-a', 'o-b': 'shop-b' })[id],
    listingDraft: async (id) => drafts.find((item) => item.id === id),
    uploadRoot: async () => 'C:/data/web-files',
    readOwners: async () => owners,
    writeOwners: async (next) => { owners = { ...next } },
  })

  const tested = { shop: new Set<string>(), profit: new Set<string>() }
  let calls: any[][] = []
  const run = (actor: TeamRelayActor | null, ns: string, method: string, args: any[], fake: any) => {
    calls = []
    return runScoped(actor, ns, method, args, async (...input: any[]) => { calls.push(input); return typeof fake === 'function' ? await fake(...input) : fake })
  }
  type Case = { ok?: any[]; bad?: any[][]; out?: any; /** 结果里应该还在的 */ keep?: string | number }
  /** 他的店能用、结果里没有别家店；直接传别家店的编号时不会执行 */
  async function shop(ns: string, methods: string, { ok = [], bad = [], out = { ok: true }, keep }: Case) {
    for (const method of methods.split(' ')) {
      const name = `${ns}.${method}`
      const value = await run(A, ns, method, ok, out)
      assert.ok(calls.length, `${name}：他的店要能用`)
      assert.ok(!has(calls, FOREIGN), `${name}：不能替他去查别家店`)
      assert.ok(!has(value, FOREIGN), `${name} 漏出了别家店：${JSON.stringify(value)}`)
      if (keep !== undefined) assert.ok(has(value, keep), `${name}：自己店的要留着 ${JSON.stringify(value)}`)
      for (const args of bad) {
        await assert.rejects(run(A, ns, method, args, out), (error: any) => !FOREIGN.test(error.message) && /请|店主|开放|你的店/.test(error.message), `${name} 传别家店的要拒绝 ${JSON.stringify(args)}`)
        assert.equal(calls.length, 0, `${name}：拒绝时不能已经执行`)
        await assert.rejects(scopeArgs(A, ns, method, args), `${name}：scopeArgs 也要拒绝`)
      }
      tested.shop.add(name)
    }
  }
  /** 成本利润的数不见了，别的还在 */
  async function profit(ns: string, methods: string, args: any[], out: any, keep?: string | number) {
    for (const method of methods.split(' ')) {
      const name = `${ns}.${method}`
      const value = await run(POOR, ns, method, args, out)
      assert.ok(!has(value, SECRET), `${name} 漏出了成本利润：${JSON.stringify(value)}`)
      if (keep !== undefined) assert.ok(has(value, keep), `${name}：别的数据要留着 ${JSON.stringify(value)}`)
      tested.profit.add(name)
    }
  }
  /** 核对过代码里没有成本利润的（规则也没标，或标了但返回里没有） */
  async function noProfit(ns: string, methods: string, args: any[] = []) {
    for (const method of methods.split(' ')) {
      assert.deepEqual(await run(POOR, ns, method, args, { ok: true, title: '留着' }), { ok: true, title: '留着' }, `${ns}.${method}`)
      tested.profit.add(`${ns}.${method}`)
    }
  }
  const rowsBy = (key: string) => [{ [key]: 'shop-a', name: '甲' }, { [key]: 'shop-b', name: '乙店', gmv: 5555 }]
  const pid = (shopKey: string, n = 1) => `tiktok:${shopKey}:p-${shopKey.slice(-1)}${n}`

  /* ================================================================ 店主和不受限的成员：原样 */
  const raw = { shopId: 'shop-b', cost: SECRET, fn: undefined }
  assert.equal(await run(null, 'sellerInventory', 'getDashboard', [], raw), raw, '店主：同一个对象原样返回')
  assert.equal(await run(who('m-full', null), 'sellerInventory', 'getDashboard', [], raw), raw)
  assert.equal(await run(null, 'anything', 'new', [], raw), raw)

  /* ================================================================ 没登记的 */
  for (const [ns, method] of [['sellerInventory', 'getRealProfit'], ['contentHub', 'aiManagerState'], ['tiktokGmvMax', 'getLiveBoard'], ['nothing', 'here'], ['storeProducts', 'constructor']]) {
    await assert.rejects(run(A, ns!, method!, [], {}), /店主/, `${ns}.${method}`)
    await assert.rejects(run(POOR, ns!, method!, [], {}), /店主/, `${ns}.${method}`)
    assert.equal(calls.length, 0)
  }
  // 规则写明不含店铺数据的可以用，但结果里真有别家店就拦下
  const free = 'orderIndexProgress'
  assert.equal(relayRule('tiktokCreatorHub', free, [])?.shopData, undefined)
  await assert.rejects(run(A, 'tiktokCreatorHub', free, [], { rows: [{ shopId: 'shop-b' }] }), /其他店/)
  // 已经没有店的成员
  await assert.rejects(run(who('m-0', []), 'storeProducts', 'list', [{}], {}), /分配店铺/)
  await assert.rejects(run(who('m-x', ['shop-deleted']), 'storeProducts', 'list', [{}], {}), /分配店铺/)
  // 报错里带到别家店、利润数字
  await assert.rejects(run(A, 'storeEdits', 'stop', ['batch-a'], () => { throw new Error('ARUA Store 2 登录失效') }), (error: any) => !has(error.message, 'ARUA Store 2') && /店主/.test(error.message))
  await assert.rejects(run(POOR, 'tiktokGmvMax', 'approve', [{ id: 'r-a' }], () => { throw new Error('低于保本线 3.2') }), (error: any) => !/3\.2/.test(error.message))
  await assert.rejects(run(A, 'storeEdits', 'stop', ['batch-a'], () => { throw new Error('网络断了') }), /网络断了/)

  /* ================================================================ 店铺、销售与库存：直接用电脑端真的算法 */
  const real = (method: string) => (...args: any[]) => (sellerInventoryService as any)[method](...args)
  const today = zonedDate(now, 'Asia/Ho_Chi_Minh')
  for (const [key, id, gmv] of [['shop-a', 'p-a1', 1000], ['shop-b', 'p-b1', 5555000], ['shop-c', 'p-c1', 300]] as const) {
    sellerInventoryRepo.replaceProductCardDay(key, shiftDate(today, -1), [{ shopKey: key, productId: id, date: shiftDate(today, -1), name: id, views: 200, viewers: 100, clicks: 20, clickUsers: 20, cartAdds: 5, cartUsers: 5, buyers: 2, skuOrders: 2, gmv }], now)
  }
  const ask = async (actor: TeamRelayActor, method: string, args: any[] = []) => await run(actor, 'sellerInventory', method, args, real(method))
  for (const method of ['listShops', 'getDashboard', 'getShopsOverview', 'getProductCards', 'listMappings', 'getProgress', 'listReports', 'getSettings', 'dataVersion']) {
    const value = await ask(A, method, method === 'getDashboard' ? [{ days: 30 }] : method === 'getProductCards' ? [{ days: 30 }] : [])
    assert.ok(!has(value, /shop-b|ARUA Store 2|p-b1/), `sellerInventory.${method}`)
    tested.shop.add(`sellerInventory.${method}`)
  }
  assert.deepEqual((await ask(A, 'listShops')).map((item: any) => [item.shopKey, item.name]), [['shop-a', 'ARUA VN']], '页面取店铺列表用这个：key = shopKey')
  // 同一个款两家店都卖：只算他的店
  const units = (board: any) => board.items.find((item: any) => item.key === 'A-152')
  const whole: any = await sellerInventoryService.getDashboard({ days: 30 }), mine = await ask(A, 'getDashboard', [{ days: 30 }]), two = await ask(AC, 'getDashboard', [{ days: 30 }])
  assert.ok(units(whole).units30 > units(mine).units30 && units(mine).units30 > 0)
  assert.equal(units(two).units30, units(mine).units30, '丙店没卖这个款')
  assert.deepEqual([units(two).stock, units(two).daysLeft, units(two).suggestQty], [units(mine).stock, units(mine).daysLeft, units(mine).suggestQty], '合起来重算的和单店原来的算法一致')
  assert.ok(!has(two, /shop-b/))
  await shop('sellerInventory', 'getDashboard', { ok: [{ shopKey: 'shop-a' }], bad: [[{ shopKey: 'shop-b' }]] })
  // 总览合计
  const all: any = await sellerInventoryService.getShopsOverview(), own = await ask(A, 'getShopsOverview')
  assert.equal(own.cards.length, 1)
  assert.equal(Math.round(own.total.gmv7), Math.round(own.cards[0].gmv7))
  assert.ok(all.total.gmv7 > own.total.gmv7, '合计不含乙店')
  // 商品卡
  const cards = await ask(AC, 'getProductCards', [{ days: 30 }])
  assert.deepEqual([cards.totals.gmv, cards.totals.viewers, cards.products.map((item: any) => item.productId)], [1300, 200, ['p-a1', 'p-c1']])
  await shop('sellerInventory', 'getProductCards', { ok: [{ days: 30, shopKey: 'shop-a' }], bad: [[{ shopKey: 'shop-b' }]], out: real('getProductCards') })
  await shop('sellerInventory', 'getShopReport getAfterSales sync', { ok: [{ shopKey: 'shop-a' }], bad: [[{ shopKey: 'shop-b' }]] })
  await assert.rejects(run(AC, 'sellerInventory', 'getShopReport', [{}], {}), /先在上面选一家/)
  await shop('sellerInventory', 'setMapping', { ok: [{ skuKey: 'shop-a:a1', code: 'A-1' }], bad: [[{ skuKey: 'shop-b:b1' }], [{}]] })
  await shop('sellerInventory', 'getAfterSales', { ok: [{ shopKey: 'shop-a' }], out: { shopNames: { 'shop-a': '甲店', 'shop-b': '乙店' }, shop: { shopKey: 'shop-a', issues: [{ code: 'A-1', otherShop: 'shop-b', adviceRate: 0.5555, advice: 'compare' }] } }, keep: 'A-1' })
  await shop('sellerInventory', 'listReports', { out: [{ date: '1', shops: rowsBy('shopKey') }], keep: '甲' })
  // 利润：真的有成本、利润时也看不到
  assert.ok(has(whole, '"cost":9000'), '测试数据里要真的有成本')
  assert.ok(!has(await ask(POOR, 'getDashboard', [{}]), '"cost"'))
  assert.ok(!has(await ask(POOR_A, 'getDashboard', [{}]), /"cost"|shop-b/), '两种限制一起')
  assert.ok(!has(await ask(POOR, 'getShopsOverview'), /profit|margin7/i))
  assert.ok(!has(await ask(POOR, 'getShopReport', [{ shopKey: 'shop-a', days: 30 }]), /profit|margin7|"cost"/i))
  await profit('sellerInventory', 'getDashboard', [{}], { items: [{ key: 'A-1', cost: SECRET }] }, 'A-1')
  await profit('sellerInventory', 'getShopsOverview', [], { cards: [{ gmv7: 7, profit7: SECRET, margin7: SECRET, topFinding: { key: 'profitNegative', params: { amount: SECRET } } }] }, 'gmv7')
  await profit('sellerInventory', 'getShopReport', [{}], { analysis: { gmv: 7, profit7: SECRET, findings: [{ id: 'profit-low', params: { margin: SECRET } }, { id: 'traffic' }], topSkus: [{ cost: SECRET }] } }, 'traffic')
  await profit('sellerInventory', 'listReports', [], [{ date: 'd1', shops: [{ name: '甲', analysis: { profit7: SECRET, findings: [{ key: 'profitNegative', params: { amount: SECRET } }] } }] }], '甲')
  await profit('sellerInventory', 'listMoves', [], [{ id: 'mv', quantity: 3, unitCost: SECRET }], 'mv')
  await profit('sellerInventory', 'addMove', [{ code: 'A-1', quantity: 3, unitCost: SECRET }], (input: any) => input, 'A-1')
  await noProfit('sellerInventory', 'listShops getAfterSales getProductCards getProgress dataVersion getSettings listMappings setMapping sync', [{}])

  /* ================================================================ 商品管理 */
  const product = (id: string, title: string) => ({ productId: id, title, status: 'live', stock: 5, skus: [{ skuId: `s-${id}`, sellerSku: 'A-9', price: 10, stock: 5 }], images: [], updatedAt: now, createdAt: now }) as any
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 'shop-a', products: [product('p-a1', '甲一'), product('p-a2', '甲二')], now })
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 'shop-b', products: [product('p-b1', '乙一')], now })
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 'shop-c', products: [product('p-c1', '丙一')], now })
  const SP = 'storeProducts'
  await shop(SP, 'shops', { out: rowsBy('shopKey'), keep: '甲' })
  const listed = await run(AC, SP, 'list', [{ limit: 10 }], {})
  assert.deepEqual([listed.total, listed.rows.map((row: any) => row.shopKey).sort()], [3, ['shop-a', 'shop-a', 'shop-c']])
  assert.ok(listed.rows.some((row: any) => row.shopName === '丙店'))
  assert.equal((await run(AC, SP, 'ids', [{}], [])).length, 3)
  assert.ok(!has(await run(AC, SP, 'styles', [{ limit: 10 }], {}), /shop-b/))
  assert.deepEqual(await run(AC, SP, 'counts', [{}], ({ shopKey }: any) => ({ all: shopKey === 'shop-a' ? 2 : 1 })), { all: 3 })
  await shop(SP, 'list counts styles ids', { ok: [{ shopKey: 'shop-a' }], bad: [[{ shopKey: 'shop-b' }]] })
  await run(A, SP, 'get', [[pid('shop-a'), pid('shop-b')]], [])
  assert.deepEqual(calls, [[[pid('shop-a')]]])
  await shop(SP, 'get byProductIds style', { ok: [[pid('shop-a')]], out: rowsBy('shopKey'), keep: '甲' })
  await shop(SP, 'preloadImages', { ok: [[pid('shop-a'), pid('shop-b')]] })
  await shop(SP, 'loadImages', { ok: [pid('shop-a')], bad: [[pid('shop-b')], ['p-b1'], []] })
  await shop(SP, 'setCode', { ok: [{ id: pid('shop-a'), code: 'A-1' }], bad: [[{ id: pid('shop-b') }], [{}]] })
  await shop(SP, 'dismiss', { ok: [{ key: 'dup:shop-a:p-a1', id: pid('shop-a') }], bad: [[{ key: 'grp:x:p-a1,p-b1' }], [{ key: 'dup:shop-b:p-b1' }], [{ key: 'x' }]] })
  await shop(SP, 'identity', { out: { counts: { conflict: 55550 }, items: [
    { kind: 'conflict', product: { shopKey: 'shop-a', title: '甲一' } }, { kind: 'conflict', product: { shopKey: 'shop-b' } },
    { kind: 'similar', product: { shopKey: 'shop-a' }, candidates: [{ product: { shopKey: 'shop-b' } }] }, { kind: 'group', products: [{ shopKey: 'shop-a' }, { shopKey: 'shop-b' }] },
  ] }, keep: '甲一' })
  await noProfit(SP, 'shops list counts styles ids get byProductIds style loadImages preloadImages setCode identity dismiss', [{}])

  const SE = 'storeEdits', mineIds = { ids: [pid('shop-a')] }, mixIds = { ids: [pid('shop-a'), pid('shop-b')] }
  await shop(SE, 'planInfo planChange fillInfo setShelf remove rewriteTitles rewriteDetails exportSheetFile', { ok: [mineIds], bad: [[mixIds], [{ ids: [] }], [{}]] })
  await shop(SE, 'planInfo planChange', { ok: [mineIds], out: { ready: rowsBy('shopKey') }, keep: '甲' })
  await shop(SE, 'copyTargets', { ok: [mineIds], bad: [[mixIds]], out: rowsBy('shopKey'), keep: '甲' })
  await shop(SE, 'changeSkus changeTitles changeDetails applySheet', { ok: [{ items: [{ id: pid('shop-a') }] }], bad: [[{ items: [{ id: pid('shop-a') }, { id: pid('shop-b') }] }], [{ items: [] }]] })
  await shop(SE, 'infoChoices', { ok: [{ id: pid('shop-a') }], bad: [[{ id: pid('shop-b') }]] })
  await shop(SE, 'readDetails', { ok: [[pid('shop-a')]], bad: [[[pid('shop-b')]]] })
  await shop(SE, 'planCopy copy', { ok: [{ ...mineIds, shopKey: 'shop-a' }], bad: [[{ ...mineIds, shopKey: 'shop-b' }], [{ ...mixIds, shopKey: 'shop-a' }]] })
  await shop(SE, 'removed bringBack', { ok: [{ shopKey: 'shop-a' }], bad: [[{ shopKey: 'shop-b' }]] })
  await shop(SE, 'importSheetFile', { ok: ['C:/data/web-files/x.xlsx'], bad: [['C:/other/x.xlsx'], ['C:/data/web-files/../x.xlsx']], out: { items: rowsBy('shopKey') }, keep: '甲' })
  await shop(SE, 'stop retry', { ok: ['batch-a'], bad: [['batch-b'], ['batch-ab'], ['nope']] })
  await shop(SE, 'restore', { ok: [{ batchId: 'batch-a' }], bad: [[{ batchId: 'batch-ab' }], [{}]] })
  await shop(SE, 'records', { out: { running: true, batches: [
    { id: 'x', canRestore: true, counts: { done: 2, running: 1 }, shopNames: ['甲店', '乙店'], rows: [{ id: pid('shop-a'), shopKey: 'shop-a', shopName: '甲店', status: 'done' }, { id: pid('shop-b'), shopKey: 'shop-b', shopName: '乙店', status: 'running' }] },
    { id: 'y', counts: {}, shopNames: ['乙店'], rows: [{ id: pid('shop-b'), shopKey: 'shop-b' }] },
  ] } })
  const records = await run(A, SE, 'records', [], { running: true, batches: [{ canRestore: true, counts: { done: 1, running: 1 }, rows: [{ id: pid('shop-a'), shopKey: 'shop-a', status: 'done' }, { id: pid('shop-b'), shopKey: 'shop-b', status: 'running' }] }] })
  assert.deepEqual([records.running, records.batches[0].counts, records.batches[0].canRestore], [false, { done: 1, running: 0 }, false])
  await noProfit(SE, 'planInfo planChange infoChoices fillInfo setShelf remove rewriteTitles rewriteDetails exportSheetFile changeSkus changeTitles changeDetails applySheet readDetails copyTargets planCopy copy removed bringBack importSheetFile records stop retry restore', [{}])

  const IR = 'imageResults'
  const { setImageResultsTestDependencies } = await import('../src/main/modules/image-results/service')
  setImageResultsTestDependencies({ now: () => now, shops: async () => ['shop-a', 'shop-b'].map((shopKey) => ({ shopKey, timezone: 'Asia/Ho_Chi_Minh' })), dataVersion: async () => 1, swaps: async () => [], items: async () => [], drafts: async () => [] })
  await shop(IR, 'advice', { out: { products: { 'shop-a:p-a1': { advice: 'swap' }, 'shop-b:p-b1': { advice: 'ok' } }, updatedAt: 1 }, keep: 'shop-a:p-a1' })
  await shop(IR, 'looks', { out: [{ category: 'ring', look: 'cup', products: 9, viewers: 99999 }] })
  assert.deepEqual(await run(A, IR, 'looks', [], [{ category: 'ring', look: 'cup', products: 9 }]), [], '全部店合计的数不能给他，只拿他的店重新算')
  await noProfit(IR, 'advice looks')

  const PC = 'productCodes'
  await shop(PC, 'links', { ok: ['A-9'], out: rowsBy('shopKey'), keep: '甲' })
  await shop(PC, 'ofProducts', { ok: [['p-a1', 'p-b1']].map(() => ['p-a1']), out: { 'p-a1': 'A-1', 'p-b1': 'A-2' }, keep: 'p-a1' })
  await shop(PC, 'next', { ok: ['A'], out: 'A-10', keep: 'A-10' })
  for (const method of ['stats', 'detail']) {
    const value = await run(A, PC, method, ['A-152'], {})
    assert.ok(has(value, 'A-152') && !has(value, /shop-b|ARUA Store 2|p-b1/), `${PC}.${method}`)
    const item = method === 'stats' ? value.items.find((row: any) => row.code === 'A-152') : value.stats ?? value
    if (item?.units30 !== undefined) assert.equal(item.units30, units(mine).units30, '款号销量只算他的店')
    const poor = await run(POOR_A, PC, method, ['A-152'], {})
    assert.ok(!has(poor, /"cost"|profit30|feeRate|shop-b/))
    tested.shop.add(`${PC}.${method}`)
  }
  await profit(PC, 'stats detail board', [], { items: [{ code: 'A-1', cost: SECRET, profit30: SECRET, shops: [{ feeRate: SECRET }] }] }, 'A-1')
  await noProfit(PC, 'links ofProducts next overview')
  for (const method of ['overview', 'board']) await assert.rejects(run(A, PC, method, [], {}), /店主/)

  const LD = 'listingDrafts'
  await shop(LD, 'shops', { out: rowsBy('shopKey'), keep: '甲' })
  await shop(LD, 'settings', { out: { options: {} } })
  const seen = await run(A, LD, 'list', [], drafts)
  assert.deepEqual(seen.map((item: any) => [item.id, item.publishes.length]), [['d-a', 1], ['d-ab', 1]])
  await shop(LD, 'list', { out: drafts, keep: 'd-a' })
  await shop(LD, 'get remove', { ok: ['d-a'], bad: [['d-b'], ['d-none'], ['x']], out: drafts[2] })
  await assert.rejects(run(A, LD, 'remove', ['d-ab'], {}), /店主/, '也发到了乙店的，不能删')
  await shop(LD, 'update retry translateTitle reprice', { ok: [{ id: 'd-a' }], bad: [[{ id: 'd-b' }], [{ id: 'd-ab' }], [{}]], out: drafts[0] })
  await shop(LD, 'addImages', { ok: [{ id: 'd-a', paths: ['C:/data/web-files/1.jpg'] }], bad: [[{ id: 'd-a', paths: ['C:/x/1.jpg'] }], [{ id: 'd-b', paths: [] }]] })
  await shop(LD, 'publish', { ok: [{ ids: ['d-a'], shopKeys: ['shop-a'] }], bad: [[{ ids: ['d-a'], shopKeys: ['shop-a', 'shop-b'] }], [{ ids: ['d-b'], shopKeys: ['shop-a'] }], [{ ids: ['d-a'] }]] })
  await shop(LD, 'cancelPublish', { ok: [{ id: 'd-a', shopKey: 'shop-a' }], bad: [[{ id: 'd-ab', shopKey: 'shop-b' }], [{ id: 'd-b', shopKey: 'shop-a' }]] })
  await shop(LD, 'searchCategories recommendCategories categoryChildren categoryAttributes', { ok: [{ shopKey: 'shop-a' }], bad: [[{ shopKey: 'shop-b' }]] })
  await shop(LD, 'create', { ok: [{ links: 'x' }], out: { drafts: [{ id: 'd-new', publishes: [], skus: [] }], skipped: [] }, keep: 'd-new' })
  drafts.push({ id: 'd-new', publishes: [], skus: [] })
  assert.equal((await run(A, LD, 'get', ['d-new'], drafts.at(-1))).id, 'd-new', '自己新建、还没挂店的能看')
  await assert.rejects(run(AC, LD, 'get', ['d-new'], {}), /店主/, '别的成员看不到')
  await profit(LD, 'list', [], drafts, 'd-a')
  await profit(LD, 'get update retry translateTitle remove addImages cancelPublish', [{ id: 'd-a' }], drafts[0], 'd-a')
  await profit(LD, 'publish', [{ ids: ['d-a'] }], drafts, 'd-a')
  await profit(LD, 'create', [{ links: 'x' }], { drafts: [drafts[0]], skipped: [] }, 'd-a')
  await profit(LD, 'settings', [], { options: { pricing: { rate: SECRET, markup: SECRET, shipping: SECRET }, defaultStock: 100 } }, 'defaultStock')
  await run(POOR, LD, 'create', [{ links: 'x', options: { pricing: { rate: 0 }, defaultStock: 7 } }], [])
  assert.deepEqual(calls[0]![0].options, { pricing: { rate: 3500, markup: 2.6, shipping: 15000, roundTo: 1000 }, defaultStock: 7 }, '看不到定价的人新建，用店主定的定价')
  await assert.rejects(run(POOR, LD, 'reprice', [{ id: 'd-a', pricing: {} }], {}), /成本和利润/)
  await noProfit(LD, 'shops searchCategories recommendCategories categoryChildren categoryAttributes')

  /* ================================================================ 视频发布 */
  const TP = 'tiktokPublisher', accounts = [{ uid: 'u-a', name: '甲号' }, { uid: 'u-b', name: '乙店号' }, { uid: 'u-new', name: '5555' }]
  await shop(TP, 'connections matrixAccounts', { out: accounts, keep: '甲号' })
  await shop(TP, 'listTasks refresh', { out: tasks, keep: 't-a' })
  await shop(TP, 'autoQueue', { out: ['t-a', 't-b'], keep: 't-a' })
  assert.deepEqual(await run(A, TP, 'autoQueue', [], ['t-a', 't-b', 't-none']), ['t-a'])
  await shop(TP, 'products', { ok: ['u-a'], bad: [['u-b'], ['u-new']], out: [{ id: 'p-a1' }, { id: 'p-b1' }], keep: 'p-a1' })
  await shop(TP, 'productsPage', { ok: ['u-a'], bad: [['u-b']], out: { items: [{ id: 'p-a1' }, { id: 'p-b1' }], totalCount: 5555 }, keep: 'p-a1' })
  await shop(TP, 'trendingMusic', { ok: ['u-a'], bad: [['u-b']] })
  await shop(TP, 'music', { ok: ['q', 'u-a'], bad: [['q', 'u-b']] })
  await shop(TP, 'removeTask', { ok: ['t-a'], bad: [['t-b'], ['t-none'], [undefined]], out: tasks, keep: 't-a' })
  await shop(TP, 'updateTask', { ok: ['t-a', { caption: 'x' }], bad: [['t-b', {}], ['t-a', { connectionUid: 'u-b' }], ['t-a', { productId: 'p-b1' }], ['t-a', { photoProducts: [{ id: 'p-b1' }] }], ['t-a', { posterPath: 'C:/x/secret.jpg' }]], out: tasks[0] })
  await shop(TP, 'precheck submit submitRelease matrixRetryVariants matrixUseOriginal localizeRetry', { ok: [['t-a']], bad: [[['t-a', 't-b']], [[]]], out: tasks, keep: 't-a' })
  await shop(TP, 'createDraftsFromPaths', { ok: [{ paths: ['C:/data/web-files/v.mp4'], defaults: { connectionUid: 'u-a' } }], bad: [[{ paths: ['C:/x/v.mp4'] }], [{ paths: [], defaults: { productId: 'p-b1' } }]], out: [{ id: 't-mine' }], keep: 't-mine' })
  await shop(TP, 'createDrafts', { ok: [{ defaults: { connectionUid: 'u-a' } }], bad: [[{ defaults: { connectionUid: 'u-b' } }]] })
  tasks.push({ id: 't-mine', state: 'draft' })
  await shop(TP, 'submit', { ok: [['t-mine']] })
  await assert.rejects(run(AC, TP, 'submit', [['t-mine']], {}), /店主/, '别的成员的草稿')
  await shop(TP, 'savePhotoPost', { ok: [{ photoPaths: ['C:/data/web-files/1.jpg'], connectionUid: 'u-a' }], bad: [[{ id: 't-b' }], [{ photoPaths: ['C:/x/1.jpg'] }], [{ productId: 'p-b1' }]] })
  await shop(TP, 'photoProducts', { out: [{ id: 1, name: '甲品', tiktokProductIds: ['p-a1', 'p-b1'] }, { id: 2, name: '乙店品', tiktokProductIds: ['p-b1'] }], keep: '甲品' })
  await shop(TP, 'checkPhotos', { ok: [{ paths: ['C:/data/web-files/1.jpg'], taskId: 't-a' }], bad: [[{ paths: ['C:/x/1.jpg'] }], [{ paths: [], taskId: 't-b' }]], out: [{ path: 'C:/data/web-files/1.jpg', used: { account: '乙店号', times: 1 } }], keep: 'used' })
  await shop(TP, 'submitCheck', { ok: [{ ids: ['t-a'], accounts }], bad: [[{ ids: ['t-b'], accounts }]], out: { items: [{ id: 't-a', blocked: { name: '乙店号', why: 'same' }, reasons: [{ code: 'x', name: '乙店号' }], move: { name: '乙店号' } }] }, keep: 'same' })
  await shop(TP, 'matrixDistribute', { ok: [{ taskIds: ['t-a'], accounts: [{ uid: 'u-a' }] }], bad: [[{ taskIds: ['t-a'], accounts: [{ uid: 'u-b' }] }], [{ taskIds: ['t-b'], accounts: [{ uid: 'u-a' }] }]] })
  await shop(TP, 'localizeCreate', { ok: [{ taskIds: ['t-a'] }], bad: [[{ taskIds: ['t-b'] }], [{}]] })
  await shop(TP, 'geelarkStatus', { out: { configured: true, baseUrl: 'x', appId: 'x', maskedKey: 'x', maskedToken: 'x', platforms: ['tiktok'] }, keep: 'tiktok' })
  await shop(TP, 'warmupStatus', { out: { 'u-a': { doneDays: 1 }, 'u-b': { doneDays: 5555 } }, keep: 'u-a' })
  // 这两个对每个成员都要去掉密钥，在 team-scope-audit 里测
  const trimmed = ['credentialStatus', 'geelarkStatus', 'warmupStatus']
  for (const name of trimmed.slice(1)) tested.profit.add(`${TP}.${name}`)
  await noProfit(TP, Object.keys(TEAM_SCOPE_METHODS.tiktokPublisher!).filter((name) => !trimmed.includes(name)).join(' '), [{}])
  await shop('mixStudio', 'library ledger', { out: [{ id: 'mix-1', posts: [{ gmv: 5555 }], link: { campaignId: 'camp-b' }, performance: { gmv: 5555 }, publishTaskIds: ['5555'] }], keep: 'mix-1' })
  await shop('mixStudio', 'preview', { ok: [{}], out: { drafts: ['稿'], learned: { measured: 5555 } }, keep: '稿' })

  /* ================================================================ 素材画面：只给看过的 */
  tasks[0].sourceVideoPath = 'C:\\clips\\a.mp4'
  tasks[1].sourceVideoPath = 'C:\\clips\\b.mp4'
  await run(A, TP, 'listTasks', [], tasks)
  await shop('media', 'publish', { ok: [{ path: 'C:/clips/a.mp4' }], bad: [[{ path: 'C:/clips/b.mp4' }], [{ path: 'C:/clips/../clips/a.mp4' }], [{}]] })
  await assert.rejects(run(AC, 'media', 'publish', [{ path: 'C:/clips/a.mp4' }], {}), /没有对你开放/, '每个人只认自己看过的')
  await noProfit('media', 'publish', [{ path: 'C:/clips/b.mp4' }])

  /* ================================================================ 达人 */
  const CH = 'tiktokCreatorHub', HUB = TEAM_SCOPE_METHODS.tiktokCreatorHub!
  const money = Object.fromEntries('commission previousCommission commissionBase actualCommissionBase estCommission actualCommission adsCommission estAdsCommission standardRate adsRate sampleCost sampleCostMissing missingCost productsMissingCost sampleRoi costOverride costManualAbove cost costMissing wastedCost net roi spend commissionPaid'.split(' ').map((key) => [key, SECRET]))
  await shop(CH, 'listShops', { out: rowsBy('id'), keep: '甲' })
  await shop(CH, 'listContacts', { out: rowsBy('shopId'), keep: '甲' })
  await shop(CH, 'cnyRates listTemplates getSettings getAutoSync outreachSettings outreachRewrite outreachChinese', { ok: [{}] })
  await shop(CH, 'createList', { ok: ['名单'], out: { id: 'l1', name: '名单', count: 5555 }, keep: 'l1' })
  // 列表：没选店时只查他的店，几家店的接起来
  const perShop = (shopId?: string) => [{ shopId, name: `行 ${shopId}` }, { shopId: 'shop-b', name: '乙店' }]
  for (const method of 'listVideos listOrders listCrm listSamples poolRows listPool listMyCreators outreachList outreachMarks outreachConversations inboxSummary listCosts sampleCosts outreachToday'.split(' ')) {
    await shop(CH, method, { ok: ['shop-a'], bad: [['shop-b']], out: perShop, keep: '行 shop-a' })
    assert.deepEqual((await run(AC, CH, method, [], perShop)).map((row: any) => row.shopId).sort(), ['shop-a', 'shop-c'], method)
    assert.deepEqual(calls.map((item) => item[0]).sort(), ['shop-a', 'shop-c'], '一家一家查，不查全部')
  }
  assert.deepEqual((await run(AC, CH, 'listSamples', [], (id: string) => [{ shopId: id, createdAt: id === 'shop-a' ? 9 : 5 }, { shopId: id, createdAt: id === 'shop-a' ? 1 : 3 }])).map((row: any) => row.createdAt), [9, 5, 3, 1], '还按时间倒序')
  const texts = (shopId?: string) => [JSON.stringify([{ shopId, name: `行 ${shopId}`, ...money }])]
  for (const method of ['listVideosText', 'poolRowsText', 'listMyCreatorsText']) {
    await shop(CH, method, { ok: ['shop-a'], bad: [['shop-b']], out: texts, keep: '行 shop-a' })
    assert.equal((await run(AC, CH, method, [], texts)).flatMap((text: string) => JSON.parse(text)).length, 2)
    await assert.rejects(run(A, CH, method, ['shop-a'], () => texts('shop-b')), /其他店/, '切成文字的也查得出')
  }
  await profit(CH, 'listVideosText listMyCreatorsText', [], texts, '行')
  await shop(CH, 'poolSummary listLists sparkList samplesReview samplesShip', { ok: ['shop-a'], bad: [['shop-b']] , out: { records: [], worth: [], rows: [] } })
  assert.deepEqual(await run(AC, CH, 'poolSummary', [], (id: string) => ({ stamp: id, total: 2, tags: ['x'] })), { stamp: 'shop-c|shop-a', total: 4, tags: ['x'] })
  assert.deepEqual(await run(AC, CH, 'listLists', [], [{ id: 'l1', count: 2 }]), [{ id: 'l1', count: 4 }])
  assert.deepEqual(await run(AC, CH, 'sparkList', [], (id: string) => ({ records: [{ videoId: id }], worth: [id] })), { records: [{ videoId: 'shop-c' }, { videoId: 'shop-a' }], worth: ['shop-c', 'shop-a'] })
  const review = await run(AC, CH, 'samplesReview', [], (shopId: string) => ({ rows: [{ shopId, expireAt: shopId === 'shop-a' ? 2 : 1 }], counts: { pending: 3 }, approvedToday: 1, rules: { x: 1 } }))
  assert.deepEqual([review.rows.map((row: any) => row.shopId), review.counts.pending, review.approvedToday, review.rules], [['shop-c', 'shop-a'], 6, 2, undefined])
  assert.deepEqual((await run(AC, CH, 'samplesShip', [], (shopId: string) => ({ rows: [{ shopId }], counts: { late: 1 }, nudge: { on: true } }))).counts, { late: 2 })
  // 订单翻页：合起来再排再切
  const orders = ({ shopId, page, pageSize }: any) => { const rows = Array.from({ length: 30 }, (_, at) => ({ id: `${shopId}-${at}`, createdAt: (shopId === 'shop-a' ? 1000 : 1000.5) - at })); return { empty: false, page, total: 30, totals: [{ currency: 'VND', orders: 30 }], orders: rows.slice((page - 1) * pageSize, page * pageSize), creators: [] } }
  const second = await run(AC, CH, 'ordersPage', [{ page: 2, pageSize: 20 }], orders)
  assert.deepEqual([second.total, second.orders.length, second.orders[0].id, second.orders[1].id], [60, 20, 'shop-c-10', 'shop-a-10'])
  await shop(CH, 'ordersPage', { ok: [{ shopId: 'shop-a' }], bad: [[{ shopId: 'shop-b' }]], out: orders })
  // 总览合计
  const overview = (shopId: string) => ({ totals: {}, shops: [{ shopId, gmv: 100, commission: 5, overdueSamples: 1, sampleFunnel: { fulfilled: 3 } }] })
  const sums = await run(AC, CH, 'getOverview', [], overview)
  assert.deepEqual([sums.totals.gmv, sums.totals.shopId, sums.totals.fulfillmentRate, sums.shops.length], [200, 'all', 0.75, 2])
  await shop(CH, 'getOverview', { ok: ['shop-a'], bad: [['shop-b']], out: overview })
  await shop(CH, 'getFulfillment', { ok: ['shop-a'], bad: [['shop-b']], out: { settings: {}, creators: [] } })
  assert.deepEqual((await run(AC, CH, 'getFulfillment', [], { settings: { days: 1 }, creators: [] })).settings, { days: 1 })
  // 老达人名单：几家店接起来按出单排；广场上别的店的往来，看不到的店去掉
  const old = (shopId: string) => ({ verdict: 'ok', rows: [{ shopId, key: `${shopId}:1`, orders: shopId === 'shop-a' ? 2 : 9 }, { shopId: 'shop-b', key: 'shop-b:1', orders: 5555 }] })
  await shop(CH, 'repeatCandidates', { ok: ['shop-a'], bad: [['shop-b']], out: old, keep: 'shop-a:1' })
  assert.deepEqual((await run(AC, CH, 'repeatCandidates', [], old)).rows.map((row: any) => row.key), ['shop-c:1', 'shop-a:1'])
  await profit(CH, 'repeatCandidates', [], { rows: [{ shopId: 'shop-a', key: 'shop-a:1', orders: 77, net: SECRET, complete: true }] }, 77)
  const linked = [{ creatorId: '1', links: [{ shopId: 'shop-a', shopName: '甲' }, { shopId: 'shop-b', shopName: '乙店' }], fit: { level: 'strong', reason: 'sales', shopId: 'shop-b', shopName: '乙店', orders: 3 } }]
  await shop(CH, 'marketBrowse', { ok: [{ query: { shopId: 'shop-a' } }], bad: [[{ query: { shopId: 'shop-b' } }]], out: { rows: linked }, keep: '甲' })
  await shop(CH, 'marketPickResult', { ok: ['shop-a'], bad: [['shop-b']], out: linked, keep: '甲' })
  const people = (rows: any[]) => ({ groups: { back: { total: rows.length, rows }, cross: { total: rows.length, rows }, fresh: { total: 0, rows: [] } }, at: 1 })
  await shop(CH, 'creatorPicks', { ok: ['shop-a'], bad: [['shop-b']], out: people([{ row: { id: 'shop-a:1', creatorId: '1', shopId: 'shop-a' }, orders: 77 }]), keep: 'shop-a:1' })
  const picked = await run(A, CH, 'creatorPicks', ['shop-a'], people([{ row: { creatorId: '1', shopId: 'shop-a' }, orders: 77 }, { row: { creatorId: '2', shopId: 'shop-a' }, orders: 5555, fromShopId: 'shop-b', fromShopName: '乙店' }]))
  assert.ok(!JSON.stringify(picked).includes('乙店') && picked.groups.cross.total === 1, '看不到的店出的单不露出来')
  // 指定一家店的
  const onlyFirst = Object.keys(HUB).filter((name) => !tested.shop.has(`${CH}.${name}`))
  const spots: Record<string, any[][]> = {
    '0': [['shop-a', {}], ['shop-b', {}]], '0.shopId': [[{ shopId: 'shop-a' }], [{ shopId: 'shop-b' }]], '0.id': [[{ id: 'shop-a' }], [{ id: 'shop-b' }]], '0.query.shopId': [[{ query: { shopId: 'shop-a' } }], [{ query: { shopId: 'shop-b' } }]],
    task: [['o-a'], ['o-b']], ids: [[{ ids: ['shop-a:1'] }], [{ ids: ['shop-a:1', 'shop-b:1'] }]], id: [[{ id: 'shop-a:1' }], [{ id: 'shop-b:1' }]], key: [[{ key: 'shop-a:1' }], [{ key: 'shop-b:1' }]], keys: [[{ keys: ['shop-a:1'] }], [{ keys: ['shop-b:1'] }]], list: [[['shop-a:1']], [['shop-b:1']]],
    shops: [[{ shops: [{ shopId: 'shop-a' }] }], [{ shops: [{ shopId: 'shop-a' }, { shopId: 'shop-b' }] }]],
  }
  const spotOf: Record<string, string> = {
    ...Object.fromEntries('syncSamples getSyncProgress listSyncJobs marketPickProgress marketPickStop marketPickResult marketWarm importProgress importStop outreachFunnel groupsSummary groupsSync samplesRules samplesRulesPreview samplesRefresh samplesEffect inboxRefresh inboxAutoSettings levelRules outreachVerified'.split(' ').map((name) => [name, '0'])),
    ...Object.fromEntries('saveProfile saveContact logContact getCreatorDetail saveToLibrary platformQuota marketMeta importStart outreachPlan outreachCreate outreachProducts outreachProductFacts setOwnAccount groupsList groupsPreview groupsStart fillPlan fillStart samplesStart samplesNudge inboxList inboxThread inboxSuggest inboxTranslate inboxSend inboxSetCategory inboxArchive'.split(' ').map((name) => [name, '0.shopId'])),
    ...Object.fromEntries('outreachDetail outreachPause outreachResume outreachStop outreachFollow outreachRetry outreachRemove'.split(' ').map((name) => [name, 'task'])),
    syncShop: '0.id', marketBrowse: '0.query.shopId', marketPickStart: '0.query.shopId', setPoolStar: 'ids', setListMembers: 'ids', updateSample: 'id', setLevel: 'key', setRepeat: 'keys', removePool: 'list', repeatStart: 'shops',
  }
  for (const name of onlyFirst) {
    const [ok, bad] = spots[spotOf[name] || ''] || assert.fail(`${name} 没写测试`)
    await shop(CH, name, { ok, bad: [bad!] })
  }
  await assert.rejects(run(AC, CH, 'inboxList', [{}], {}), /先在上面选一家/)
  assert.deepEqual((await run(A, CH, 'inboxList', [{}], {}), calls), [[{ shopId: 'shop-a' }]], '只有一家店时自动用那家')
  // 佣金、样品成本
  const row = { shopId: 'shop-b', gmv: 77, ...money }
  await profit(CH, 'listVideos listOrders listCrm listSamples listMyCreators', [], [row], 77)
  await profit(CH, 'listCosts sampleCosts', [], [row])
  assert.deepEqual(await run(POOR, CH, 'listCosts', [], [row]), [], '样品页一次要齐，给空表不报错')
  await profit(CH, 'getOverview getFulfillment ordersPage getCreatorDetail samplesShip samplesEffect samplesRules syncSamples syncShop listLists', [], { totals: row, rows: [row], shops: [row], summary: row }, 77)
  await profit(CH, 'samplesReview', [], { rows: [{ ...row, reasons: [{ code: 'costMissing', value: SECRET }, { code: 'fans' }] }], todo: { missingCost: SECRET, pending: 1 } }, 'fans')
  await profit(CH, 'samplesRulesPreview', ['shop-a', { costManualAbove: SECRET, minFans: 5 }], (_id: string, rules: any) => ({ rules, reasons: { cost: SECRET, fans: 1 } }), 'fans')
  await profit(CH, 'outreachFunnel', ['shop-a'], { compare: { commissions: [{ rate: 12, roi: SECRET }] }, batches: [{ commission: 15, sampleCost: SECRET, commissionPaid: SECRET, net: SECRET, roi: SECRET }] }, 15)
  await profit(CH, 'creatorPicks', ['shop-a'], people([{ row: { id: 'shop-a:1', creatorId: '1', shopId: 'shop-a' }, orders: 77, net: SECRET, netComplete: true }]), 77)
  await profit(CH, 'outreachProductFacts', [{ shopId: 'shop-a', productIds: ['p1'] }], { p1: { stock: 77, sampleCost: SECRET, perOrder: SECRET, breakEvenOrders: SECRET } }, 77)
  await profit(CH, 'updateSample', [{ id: 'shop-a:1', status: 'done' }], row, 77)
  await assert.rejects(run(POOR, CH, 'updateSample', [{ id: 'shop-a:1', costOverride: 1 }], {}), /成本和利润/)
  assert.equal((await run(POOR, CH, 'samplesEffect', ['shop-a'], { summary: { cost: SECRET } })).summary.cost, 0, '页面按金额显示，要是数字')
  const shown = (await run(POOR, CH, 'listSamples', [], [row]))[0]
  assert.deepEqual([shown.commission, shown.sampleCost, shown.sampleRoi], [0, 0, null], '页面要拿来算的给 0，比率给空')
  await noProfit(CH, Object.keys(HUB).filter((name) => HUB[name]!.profit && !tested.profit.has(`${CH}.${name}`)).join(' '), [{}])

  /* ================================================================ GMV MAX */
  const GM = 'tiktokGmvMax', GMV = TEAM_SCOPE_METHODS.tiktokGmvMax!
  const ads = Object.fromEntries('estimatedProfit profitFloor projectedNetProfitDelta projectedProfitDelta preEstimatedProfit postEstimatedProfit profitDeltaPercent averageProfitDeltaPercent settlementBreakEven settlementCoverage contributionMarginRate breakEvenRoi effectiveRoiFloor purchaseCost adFactor'.split(' ').map((key) => [key, SECRET]))
  const mixed = [{ id: 1, campaignId: 'camp-a', cost: 3, status: 'pending', name: '甲系列' }, { id: 2, campaignId: 'camp-b', cost: 5555, status: 'pending' }, { id: 3, storeId: '222' }, { id: 4, bindingId: 'bind-b' }, { id: 5, storeId: '111' }, { id: 6 }]
  const dashboard = {
    bindings: [{ id: 'bind-a', storeId: '111', storeName: '甲店' }, { id: 'bind-b', storeId: '222', storeName: '乙店' }], campaigns: [{ id: 'camp-a', storeId: '111' }, { id: 'camp-b', storeId: '222' }],
    dailyMetrics: mixed, recommendations: mixed, audits: mixed, creativeMetrics: mixed, creativeAssets: mixed, storeProfitSummaries: mixed, productCosts: mixed, storeCosts: mixed, policies: mixed,
    ruleGroups: [{ id: 'g', name: '共用规则' }], profitGuards: { 'camp-a': { roi: 1 }, 'camp-b': { roi: 5555 } }, recommendationSummary: { pending: 5555 }, portfolioPlans: [{ total: 5555 }], notifications: [{ text: '乙店' }], notificationConfig: { hook: 'x' },
    catalog: { products: 5555, videos: 5555 }, creativeInsightSummary: { total: 5555 }, connection: { id: 'x', advertiserScan: { rows: ['乙店'] } }, connections: [{ id: 'x', grantedNames: ['乙店'] }], coverage: { missing: [{ storeName: '乙店', advertiserId: 'adv-bind-b' }] },
  }
  await shop(GM, 'getDashboard', { ok: [{}], out: dashboard, keep: '甲系列' })
  const board = await run(A, GM, 'getDashboard', [{}], dashboard)
  assert.deepEqual([board.dailyMetrics.map((item: any) => item.id), board.recommendationSummary.pending, Object.keys(board.profitGuards), board.ruleGroups.length], [[1, 5], 1, ['camp-a'], 1])
  await shop(GM, 'getAlerts', { out: mixed, keep: '甲系列' })
  await shop(GM, 'getCampaignWorkspace getReport recordV2Change applyManualChange', { ok: [{ campaignId: 'camp-a' }], bad: [[{ campaignId: 'camp-b' }], [{}], [{ campaignId: 'nope' }]] })
  await shop(GM, 'applyManualChanges', { ok: [{ changes: [{ campaignId: 'camp-a' }] }], bad: [[{ changes: [{ campaignId: 'camp-a' }, { campaignId: 'camp-b' }] }], [{ changes: [] }]] })
  await shop(GM, 'approve reject rollback', { ok: [{ id: 'r-a' }], bad: [[{ id: 'r-b' }], [{ id: 'nope' }]] })
  await shop(GM, 'approveBatch', { ok: [{ ids: ['r-a'] }], bad: [[{ ids: ['r-a', 'r-b'] }], [{ ids: [] }]] })
  await shop(GM, 'undoV2Change', { ok: [{ id: 'c-a' }], bad: [[{ id: 'c-b' }], [{}]] })
  await shop(GM, 'saveV2Settings', { ok: [{ storeId: '111', marginPercent: 30 }], bad: [[{ storeId: '222', marginPercent: 30 }], [{ thresholds: {} }], [{ storeId: '111', thresholds: {} }]], out: { storeMargins: { 111: 0.3, 222: 0.5555 } }, keep: 0.3 })
  const pages = 'getCampaignPage getCreativePage getProductPage getActionPage getOutcomePage getAuditPage getListEntryPage'
  const page = ({ storeId }: any) => ({ page: 1, total: 1, items: [{ id: `row-${storeId}`, storeId, cost: Number(storeId) }], summary: { cost: 10, spend: 10, revenue: storeId === '111' ? 30 : 10, successRate: storeId === '111' ? 1 : 0, successful: 1, roi: 9 }, previousSummary: { cost: 1 }, overall: { cost: 1, revenue: 1 }, segments: [] })
  await shop(GM, pages, { ok: [{ storeId: '111' }], bad: [[{ storeId: '222' }], [{ storeId: '111', campaignId: 'camp-b' }]], out: page, keep: 'row-111' })
  for (const method of pages.split(' ')) {
    const value = await run(AC, GM, method, [{ page: 1, pageSize: 10 }], page)
    assert.deepEqual([value.total, value.items.length, value.items.some((item: any) => item.storeId === '222'), calls.map((item) => item[0].storeId)], [2, 2, false, ['333', '111']], method)
  }
  const creative = await run(AC, GM, 'getCreativePage', [{}], page)
  assert.deepEqual([creative.summary.cost, creative.summary.revenue, creative.summary.roi, creative.items[0].id], [20, 40, 2, 'row-333'], '回报按合计重算，不是相加')
  assert.equal((await run(AC, GM, 'getOutcomePage', [{}], page)).summary.successRate, 0.5)
  await assert.rejects(run(AC, GM, 'getCampaignPage', [{ page: 500, pageSize: 100 }], page), /翻得太后/)
  const diagnosis = (storeId: string) => ({ campaignId: storeId === '111' ? 'camp-a' : 'camp-c', storeId, code: 'losing', severity: 'high', impactPerDay: SECRET, adFactor: SECRET, marginSource: 'store', protection: { eligibleToday: false, yesterdayCredit: 0 }, learning: { active: false, daysLeft: 0 }, window: { cost: Number(storeId), grossRevenue: 1, orders: 1, profit: SECRET }, lines: { breakEvenRoi: SECRET, recommendedTargetRoi: SECRET, currentTargetRoi: 2 }, params: { breakEven: SECRET, profitPerDay: SECRET, to: SECRET }, action: { kind: 'roi', from: 2, to: SECRET } })
  const v2 = ({ storeId = '111' }: any = {}) => ({ stores: [{ storeId, currency: 'VND', marginPercent: SECRET, adFactor: SECRET }], diagnoses: [diagnosis(storeId)], checklist: [diagnosis(storeId)], observing: [], recentChanges: [{ at: Number(storeId) }], setupNeeded: [{ margin: SECRET }], summary: { cost7d: 1, profit7d: SECRET }, settings: { storeMargins: { [storeId]: SECRET, 222: 0.5555 }, thresholds: {} }, lastSyncedAt: 5 })
  await shop(GM, 'getV2Workspace', { ok: [{ storeId: '111' }], bad: [[{ storeId: '222' }]], out: v2, keep: 'camp-a' })
  const both = await run(AC, GM, 'getV2Workspace', [{}], v2)
  assert.deepEqual([both.stores.length, both.diagnoses.map((item: any) => item.storeId), both.recentChanges[0].at], [2, ['333', '111'], 333])
  await profit(GM, 'getV2Workspace', [{}], v2, 'camp-a')
  await profit(GM, 'getDashboard', [{}], { campaigns: [{ id: 'camp-a', profitGuard: ads }], profitGuards: { x: ads }, productCosts: [ads], storeCosts: [ads], recommendations: [{ id: 'r', reason: `低于保本线 ${SECRET}`, ...ads }], notifications: [{ text: SECRET }], notificationConfig: { a: SECRET } }, 'camp-a')
  await profit(GM, `getCampaignWorkspace getReport approve reject rollback approveBatch recordV2Change applyManualChange applyManualChanges ${pages}`, [{ campaignId: 'camp-a' }], { items: [{ id: 'row', ...ads, profitGuard: ads, reason: `break-even ${SECRET}`, blockedReasons: [`margin is ${SECRET}`, 'LOW_DATA'] }], summary: ads, productCosts: { items: [ads], total: 1 } }, 'row')
  await profit(GM, 'getAlerts', [], [{ kind: 'roi_below_floor', floor: SECRET }, { kind: 'budget' }], 'budget')
  await run(POOR, GM, 'getActionPage', [{ sortBy: 'projectedNetProfitDelta' }], page)
  assert.equal(calls[0]![0].sortBy, 'createdAt', '不能按利润排序')
  await noProfit(GM, 'undoV2Change', [{}])

  /* ---------------- 整份投放规则：成员改不动自动执行 */
  const auto = { automationEnabled: true, promotionAutoExecutionEnabled: true, budgetPermission: true, roiPermission: true, statusPermission: true, creativePermission: true, sessionPermission: true, shadowMode: false, pilotEnabled: true, pauseOnZeroOrders: true, shadowStartedAt: 1, updatedAt: 1 }
  for (const actor of [who('m-full', null), POOR]) {
    const expected = [{ campaignId: 'camp-a', minRoi: '2' }]
    await run(actor, GM, 'savePolicy', [{ campaignId: 'camp-a', minRoi: '2', ...auto }], {})
    assert.deepEqual(calls, [expected])
    assert.deepEqual(await scopeArgs(actor, GM, 'savePolicy', [{ campaignId: 'camp-a', minRoi: '2', ...auto }]), expected)
  }
  await assert.rejects(run(POOR, GM, 'savePolicy', [{ ...auto }], {}), /店主/)
  await assert.rejects(run(A, GM, 'savePolicy', [{ campaignId: 'camp-a', minRoi: '2' }], {}), /店主/, '限定店铺的不能改整份规则')
  await run(null, GM, 'savePolicy', [{ campaignId: 'camp-a', ...auto }], {})
  assert.equal(calls[0]![0].automationEnabled, true, '店主照旧')
  await profit(GM, 'savePolicy', [{ campaignId: 'camp-a' }], { minRoi: '2', effectiveRoiFloor: SECRET }, 'minRoi')
  // 真的存一次：自动执行还是店主原来的
  const { gmvMaxService } = await import('../src/main/modules/tiktok-gmv-max/service')
  const before: any = await gmvMaxService.savePolicy({ campaignId: 'camp-a', budgetPermission: false, pauseOnZeroOrders: false, minOrders: 5 })
  const after: any = await runScoped(who('m-full', null), GM, 'savePolicy', [{ campaignId: 'camp-a', minOrders: 9, ...auto }], async (input: any) => await gmvMaxService.savePolicy(input))
  assert.equal(after.minOrders, 9)
  for (const key of Object.keys(auto).filter((name) => name !== 'updatedAt')) assert.deepEqual(after[key], before[key], `${key} 不能被成员改掉`)

  /* ================================================================ 每个登记的都测到了 */
  assert.deepEqual([...SHOP_SCOPED].filter((name) => !tested.shop.has(name)), [], '这些登记了店铺过滤但没测')
  assert.deepEqual([...PROFIT_STRIPPED].filter((name) => !tested.profit.has(name)), [], '这些登记了去利润但没测')

  /* ================================================================ 分开调用（成员电脑端） */
  assert.deepEqual(await scopeArgs(A, CH, 'listSamples', []), ['shop-a'])
  await assert.rejects(scopeArgs(AC, CH, 'listSamples', []), /先在上面选一家/)
  assert.ok(!has(await scopeResult(A, CH, 'listSamples', ['shop-a'], perShop('shop-a')), FOREIGN))
  await assert.rejects(scopeArgs(A, 'sellerInventory', 'getRealProfit', []), /店主/)

  /* ================================================================ 代办整条路：点数记在成员头上 */
  const { registerRelayHandlerForTest, runRelayCall } = await import('../src/main/modules/cloud-sync/relayWorker')
  const { currentMember } = await import('../src/main/lib/teamMember')
  const { relayChannel } = await import('../src/shared/cloud/relay')
  let member: unknown = 'unset'
  registerRelayHandlerForTest(relayChannel('storeProducts', 'shops'), async () => { member = currentMember(); return rowsBy('shopKey') })
  const call = { id: 'r1', ns: 'storeProducts', method: 'shops', args: [], createdAt: now } as any
  const byOwner: any = await runRelayCall(call)
  assert.ok(has(byOwner, 'shop-b'), '店主：全部店')
  assert.equal(member, null, '店主的代办明确记成店主：重试成员的活也算店主')
  const byMember: any = await runRelayCall({ ...call, actor: A })
  assert.ok(has(byMember, 'shop-a') && !has(byMember, 'shop-b'))
  assert.equal(member, 'm-a')
  // 爆款复刻大家共用一条循环，成员点的也算店主，不然店主自动拍的会算到成员头上
  registerRelayHandlerForTest(relayChannel('contentHub', 'aiManagerRun'), async () => { member = currentMember(); return { ok: true } })
  member = 'unset'
  await runRelayCall({ ...call, ns: 'contentHub', method: 'aiManagerRun', actor: who('m-full', null) })
  assert.equal(member, null)
  const refused: any = await runRelayCall({ ...call, method: 'loadImages', args: [pid('shop-b')], actor: A })
  assert.ok(!has(refused, FOREIGN) && has(refused, /店主|没有|不/), JSON.stringify(refused))
  console.log(`team scope smoke ok：按店过滤 ${SHOP_SCOPED.size} 个，去掉成本利润 ${PROFIT_STRIPPED.size} 个`)
}

main().then(() => { try { rmSync(root, { recursive: true, force: true }) } catch { /* 数据库还开着 */ } process.exit(0) }).catch((error) => { console.error(error); process.exit(1) })
