/** 批量改价格、库存、上下架、复制到别的店：店铺是假的，不连商家后台。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { sellerInventoryRepo } from '../src/main/modules/seller-inventory/repo'
import { storeEditsRepo } from '../src/main/modules/store-edits/repo'
import { setStoreEditsTestDependencies, storeEditsService as service } from '../src/main/modules/store-edits/service'
import { storeProductsRepo } from '../src/main/modules/store-products/repo'
import { createPace } from '../src/main/modules/seller-inventory/sellerPace'
import { applyPriceRule, applyStockRule } from '../src/shared/storeEdits'

type Fake = Record<string, any>
const NOW = Date.UTC(2026, 11, 16, 8)
const PROMO = 40_000
const shop = (shopKey: string, sellerId: string, region = 'VN') => ({ shopKey, platform: 'tiktok' as const, name: `店${shopKey}`, region, loginState: 'valid', timezone: 'Asia/Ho_Chi_Minh', state: { shopKey, sellerId } }) as any
const sku = (id: string, price: number, stock: number, extra: Fake = {}): Fake => ({ id, seller_sku: '', base_price: { currency: 'VND', region: 'VN', sale_price: String(price) }, quantities: [{ warehouse_id: 'w1', available_quantity: stock, total_quantity: stock }], properties: [], ...extra })
const raw = (id: string, skus: Fake[], extra: Fake = {}): Fake => ({ product_id: id, product_name: `Nhẫn ${id}`, product_status: 4, audit_status: 3, categories: [{ id: 'c0' }, { id: 'c1' }], images: [{ uri: `img-${id}`, url_list: [`https://cdn/img-${id}?sig=1`] }], description: '', skus, product_properties: [], ...extra })

const shops: Record<string, Map<string, Fake>> = { a: new Map(), b: new Map(), th: new Map() }
const calls: Fake[] = []
let hook: ((input: any, key: string) => unknown) | undefined
/** 列表更新得慢：还是旧的规格 */
const staleList = new Map<string, Fake[]>()
const clone = (value: unknown) => structuredClone(value)

const api = (key: string) => async (input: any): Promise<any> => {
  calls.push({ ...input, shop: key })
  const forced = hook?.(input, key)
  if (forced !== undefined) return forced
  const goods = shops[key]
  const to = (tail: string) => input.path.endsWith(tail)
  if (to('/product/get')) { const product = goods.get(input.query.product_id); return product ? { code: 0, data: { product: clone(product) } } : { code: 1, message: 'not found' } }
  if (to('/products/list')) {
    const product = goods.get(input.query.search_content)
    const { images: _images, description: _description, ...row } = clone(product || {}) as Fake
    const stale = staleList.get(input.query.search_content)
    return { code: 0, data: { total_product_count: product ? 1 : 0, products: product ? [{ ...row, total_sku_count: row.skus.length, skus: (stale || row.skus).slice(0, 1) }] : [] } }
  }
  if (to('/price/stocks/update')) {
    for (const change of input.body.price_stocks_edit_data) {
      const item = goods.get(input.body.product_id)!.skus.find((one: Fake) => one.id === change.sku_id)
      if (change.sale_price) item.base_price.sale_price = change.sale_price
      else { assert.equal(change.warehouse_id, 'w1'); item.quantities[0].available_quantity += change.quantity_variation }
    }
    return { code: 0, message: '', price_stocks_data: {}, stock_edit_failed_skus: [] }
  }
  if (to('/deactivate')) { goods.get(input.body.product_ids[0])!.product_status = 2; return { code: 0, data: { failed_product_ids: [] } } }
  if (to('/activate')) { goods.get(input.body.product_ids[0])!.product_status = 4; return { code: 0, data: { failed_product_ids: [] } } }
  if (to('/preload')) return { code: 0, data: { seller_id: '88', pre_build_product_id: `new${goods.size}`, warehouses: [{ warehouse_id: 'w7' }, { warehouse_id: 'w9', is_default: true }] } }
  if (to('/draft/save')) { goods.set(input.body.product_id, raw(input.body.product_id, [], { product_status: 1, audit_status: 6 })); return { code: 0, data: { product_id: input.body.product_id, sale_platform_statuses: [{ code: 0 }] } } }
  if (to('/precheck')) return { code: 0 }
  if (to('/product/create')) { Object.assign(goods.get(input.body.product_id)!, { audit_status: 1 }); return { code: 0, data: { product_id: input.body.product_id } } }
  throw new Error(`unexpected ${input.path}`)
}
const sentTo = (tail: string) => calls.filter((call) => call.path.endsWith(tail))
const rowsOf = (batchId: string) => storeEditsRepo.batch(batchId) as any[]
const statuses = (batchId: string) => rowsOf(batchId).map((row) => row.status)

async function main() {
  /* 算新价格、新库存 */
  assert.equal(applyPriceRule(99_800, { mode: 'percent', value: -10, round: 'none' }), 89_820)
  assert.equal(applyPriceRule(99_800, { mode: 'percent', value: -10, round: 'whole' }), 90_000)
  assert.equal(applyPriceRule(99_800, { mode: 'percent', value: -10, round: 'nine' }), 89_900)
  assert.equal(applyPriceRule(99_800, { mode: 'amount', value: -100_000, round: 'none' }), undefined, '减到 0 以下不给改')
  assert.equal(applyPriceRule(undefined, { mode: 'set', value: 50_000, round: 'nine' }), 50_000, '直接填的照填的来')
  assert.equal(applyPriceRule(10, { mode: 'percent', value: 5.55, round: 'none' }, 'USD'), 10.56)
  assert.deepEqual([applyStockRule(5, { mode: 'add', value: -9 }), applyStockRule(5, { mode: 'set', value: 20 })], [0, 20])

  /* 读商品详情按店限速；要拖滑块时歇几分钟 */
  {
    let clock = 0
    const pace = createPace(() => clock, async (ms) => { clock += ms })
    const GET = '/api/v1/product/local/product/get'
    for (let at = 0; at < 6; at += 1) await pace.wait('a', GET)
    assert.equal(clock, 0, '刚打开时快几个')
    for (let at = 0; at < 4; at += 1) await pace.wait('a', GET)
    assert.equal(clock, 16_000)
    await pace.wait('a', '/api/v1/product/local/products/list')
    await pace.wait('b', GET)
    assert.equal(clock, 16_000, '别的接口、别的店不用等')
    pace.rest('a')
    await assert.rejects(pace.wait('a', GET), /NEEDS_VERIFY/)
    clock += 5 * 60_000
    await pace.wait('a', GET)
    pace.rest('a')
    pace.clear('a')
    await pace.wait('a', GET)
  }

  const dir = await mkdtemp(path.join(os.tmpdir(), 'store-changes-'))
  configureAppPathRuntime({ dataDir: dir })
  sellerInventoryRepo.close()
  const list = [shop('a', '77'), shop('b', '88'), shop('th', '99', 'TH')]
  const sleeps: number[] = []
  const uploads: string[] = []
  setStoreEditsTestDependencies({
    now: () => NOW,
    sleep: async (ms) => { sleeps.push(ms) },
    shops: async () => list,
    session: async (target, paths, work) => await work({ api: async (input: any) => { assert.ok(paths.includes(input.path), input.path); return await api(target.shopKey)(input) } } as any),
    transfer: async (_session, url, sellerId) => { assert.equal(sellerId, '88'); uploads.push(url); return { uri: `up-${uploads.length}`, width: 800, height: 800 } },
    swaps: async () => [], restoreSwap: async () => undefined, checkSwaps: async () => ({ done: 0, waiting: 0 }),
  })
  const id = (productId: string, shopKey = 'a') => `tiktok:${shopKey}:${productId}`
  const local = (productId: string, extra: Fake = {}) => {
    const found = shops.a.get(productId)
    return { productId, title: `Nhẫn ${productId}`, status: 'live' as const, missing: [], stock: 10, skuCount: found?.skus.length || 1, currency: 'VND', image: { thumb: 't', url: 'u' }, skus: (found?.skus || []).map((item: Fake) => ({ skuId: item.id, code: '', name: item.id, price: Number(item.base_price.sale_price), stock: item.quantities[0].available_quantity })), ...extra }
  }
  for (const key of ['1', '2', '3', '4', '5', '6', '7']) shops.a.set(key, raw(key, [sku(`s${key}`, 99_000, 10), sku(`s${key}b`, 120_000, 4)]))
  shops.a.get('3')!.skus[0].base_price.promotion_price = String(PROMO)
  shops.a.get('7')!.skus[0].quantities.push({ warehouse_id: 'w2', available_quantity: 3 })
  shops.a.set('off', raw('off', [sku('soff', 99_000, 1)], { product_status: 2 }))
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 'a', now: NOW, products: [...['1', '2', '3', '4', '5', '6', '7'].map((key) => local(key)), local('off', { status: 'off' }), local('rev', { revision: 'review' }), local('empty'), local('solo', { skus: [{ skuId: 'ssolo', code: '', name: 'ssolo', price: 80_000, stock: 10 }], skuCount: 1 }), local('part', { skus: [{ skuId: 'q', code: '', name: '', price: 1, stock: 1 }], skuCount: 41 })] as any })
  const prices = (...keys: Array<[string, number, number]>) => keys.map(([key, from, to]) => ({ id: id(key), skus: [{ skuId: `s${key}`, from, to }] }))
  const read = (key: string) => storeProductsRepo.get([id(key)])[0]

  /* 挑出能改的 */
  const plan = await service.planChange({ ids: ['1', 'off', 'rev', 'empty', 'part'].map((key) => id(key)), kind: 'price' })
  assert.deepEqual([plan.ready.map((row) => row.id), plan.skipped, plan.tried], [[id('1')], { notLive: 1, review: 1, noPrice: 2 }, false], '规格没读全的不给改，免得只改到一部分')
  assert.deepEqual((await service.planChange({ ids: [id('1'), id('off')], kind: 'live' })).skipped, { live: 1 })
  await assert.rejects(service.changeSkus({ kind: 'price', items: prices(['1', 99_000, 0]) }), /大于 0/)
  await assert.rejects(service.changeSkus({ kind: 'price', items: prices(['1', 99_000, 99_000]) }), /没有要改的/)

  /* 改价格：只发改了的规格，改完本机马上是新的 */
  let batch = await service.changeSkus({ kind: 'price', items: prices(['1', 99_000, 89_000]) })
  assert.equal((await service.planChange({ ids: [id('1')], kind: 'price' })).skipped.busy, 1)
  await service.idle()
  assert.deepEqual(statuses(batch.batchId), ['done'], rowsOf(batch.batchId)[0].error)
  assert.deepEqual(sentTo('/update').map((call) => call.body), [{ product_id: '1', price_stocks_edit_data: [{ sku_id: 's1', sale_price: '89000' }], tab_id: 1, product_source: 4 }])
  assert.deepEqual([read('1').priceMin, read('1').priceMax], [89_000, 120_000])
  assert.equal((await service.planChange({ ids: [], kind: 'price' })).tried, true)
  assert.equal((await service.planChange({ ids: [], kind: 'stock' })).tried, false, '每种修改各算各的')

  /* 店里的价格变过了、不高于活动价、规格没了：都不提交 */
  calls.length = 0
  batch = await service.changeSkus({ kind: 'price', items: [...prices(['2', 98_000, 80_000], ['3', 99_000, PROMO])] })
  await service.idle()
  assert.match(rowsOf(batch.batchId)[0].error, /不一样了/)
  assert.match(rowsOf(batch.batchId)[1].error, /活动价/)
  assert.equal(sentTo('/update').length, 0)

  /* 提交了没等到回答，但其实收下了 */
  hook = (input) => {
    if (!input.path.endsWith('/update')) return undefined
    shops.a.get('2')!.skus[0].base_price.sale_price = input.body.price_stocks_edit_data[0].sale_price
    throw new Error('SELLER_API_HTTP_-1')
  }
  batch = await service.changeSkus({ kind: 'price', items: prices(['2', 99_000, 80_000]) })
  await service.idle()
  assert.deepEqual(statuses(batch.batchId), ['done'])

  /* 一个规格的改价格不读商品详情（读多了会要求拖滑块）；列表更新得慢时才读一次整份的核对 */
  hook = undefined
  shops.a.set('solo', raw('solo', [sku('ssolo', 80_000, 10)]))
  calls.length = 0
  batch = await service.changeSkus({ kind: 'price', items: prices(['solo', 80_000, 81_000]) })
  await service.idle()
  assert.deepEqual([statuses(batch.batchId), sentTo('/product/get').length], [['done'], 0])
  staleList.set('solo', clone(shops.a.get('solo')!.skus) as Fake[])
  batch = await service.changeSkus({ kind: 'price', items: prices(['solo', 81_000, 80_000]) })
  await service.idle()
  assert.deepEqual([statuses(batch.batchId), sentTo('/product/get').length, sentTo('/update').length], [['done'], 1, 2])
  staleList.clear()

  /* 没打算改的变了：马上停 */
  hook = (input) => { if (input.path.endsWith('/update')) shops.a.get('4')!.product_name = 'khác'; return undefined }
  batch = await service.changeSkus({ kind: 'price', items: prices(['4', 99_000, 90_000], ['5', 99_000, 90_000]) })
  await service.idle()
  assert.deepEqual(statuses(batch.batchId), ['failed', 'stopped'])
  assert.match(rowsOf(batch.batchId)[0].error, /和提交前不一样/)
  hook = undefined

  /* 恢复成原来的价格 */
  const priced = (await service.records()).batches.find((item) => item.kind === 'price' && item.canRestore && item.rows[0].productId === '2')!
  assert.deepEqual(priced.rows[0].skus, [{ skuId: 's2', name: 's2', from: 99_000, to: 80_000 }])
  await service.restore({ batchId: priced.id })
  await service.idle()
  assert.equal(shops.a.get('2')!.skus[0].base_price.sale_price, '99000')
  assert.deepEqual(statuses(priced.id), ['restored'])

  /* 改库存：发的是加减多少；预览后又卖了几件也不会盖掉 */
  calls.length = 0
  shops.a.get('5')!.skus[0].quantities[0].available_quantity = 7
  shops.a.get('6')!.skus[0].quantities[0].available_quantity = 7
  batch = await service.changeSkus({ kind: 'stock', items: [{ id: id('5'), skus: [{ skuId: 's5', from: 10, to: 30, by: 20 }] }, { id: id('6'), skus: [{ skuId: 's6', from: 10, to: 50 }] }, { id: id('7'), skus: [{ skuId: 's7', from: 13, to: 50 }] }] })
  await service.idle()
  assert.deepEqual(statuses(batch.batchId), ['done', 'done', 'failed'])
  assert.match(rowsOf(batch.batchId)[2].error, /几个仓库/)
  assert.deepEqual(sentTo('/update').map((call) => call.body.price_stocks_edit_data[0].quantity_variation), [20, 43])
  assert.deepEqual([read('5').stock, read('6').stock], [31, 54])
  assert.ok(sleeps.every((ms) => ms <= 3_000), '改价格库存不用等那么久')

  /* 恢复库存：卖掉的不会加回来 */
  shops.a.get('5')!.skus[0].quantities[0].available_quantity = 25
  shops.a.get('6')!.skus[0].quantities[0].available_quantity = 48
  await service.restore({ batchId: batch.batchId })
  await service.idle()
  assert.deepEqual(['5', '6'].map((key) => shops.a.get(key)!.skus[0].quantities[0].available_quantity), [5, 5])

  /* 提交后软件关了：不重复加 */
  calls.length = 0
  shops.a.get('5')!.skus[0].quantities[0].available_quantity = 15
  storeEditsRepo.save([{ ...rowsOf(batch.batchId)[0], id: 'again', batchId: 'again', status: 'running', submittedAt: NOW, skus: [{ skuId: 's5', name: '', from: 5, to: 15, by: 10 }] }])
  service.resume()
  await service.idle()
  assert.deepEqual([statuses('again'), sentTo('/update').length], [['done'], 0])

  /* 要拖滑块：整个店停下，没动过的说明白，拖完能接着做 */
  hook = () => { throw new Error('SELLER_NEEDS_VERIFY') }
  batch = await service.changeSkus({ kind: 'price', items: prices(['5', 99_000, 91_000], ['6', 99_000, 91_000]) })
  await service.idle()
  assert.ok(rowsOf(batch.batchId).every((row) => row.status === 'stopped' && /滑块/.test(row.error)))
  hook = undefined
  service.retry(batch.batchId)
  await service.idle()
  assert.deepEqual(statuses(batch.batchId), ['done', 'done'])

  /* 上下架 */
  batch = await service.setShelf({ ids: [id('1'), id('off')], to: 'off' })
  assert.equal(batch.count, 1)
  await service.idle()
  assert.deepEqual([statuses(batch.batchId), read('1').status], [['done'], 'off'])
  hook = (input) => (input.path.endsWith('/activate') ? { code: 0, data: { failed_product_ids: ['off'], failed_reasons: [{ product_id: 'off', reason: [{ name: '缺少资质' }] }] } } : undefined)
  batch = await service.setShelf({ ids: [id('off')], to: 'live' })
  await service.idle()
  assert.match(rowsOf(batch.batchId)[0].error, /缺少资质/)
  hook = undefined

  /* 复制到别的店 */
  const color = (key: string, uri: string) => ({ id: key, name: key, image: { uri, url_list: [`https://cdn/${uri}?x=${key}`] } })
  shops.a.set('c', raw('c', [sku('k1', 99_000, 10, { properties: [{ id: 'p', value_id: 'gold' }] }), sku('k2', 120_000, 4, { properties: [{ id: 'p', value_id: 'silver' }] })], {
    sale_properties: [{ id: 'p', name: 'Màu', values: [color('gold', 'g'), color('silver', 'img-c')] }], is_with_default_sku: true, video: { id: 'v' }, package_weight: '100', package_dimension_unit: 2, package_dimension_v2: { package_width: '1', package_height: '2', package_length: '3' },
    description: '<p>x</p><img src="https://cdn/d?a=1&amp;b=2">', product_properties: [{ id: '100336', values: [{ id: '1', name: 'cũ' }] }, { id: '101489', values: [{ id: '555', name: 'YIWU', is_custom: true }] }, { id: '100149', values: [{ id: '1000850', name: 'TQ' }] }],
  }))
  shops.a.set('one', raw('one', [sku('d1', 50_000, 1)], { is_with_default_sku: true }))
  shops.a.set('combo', raw('combo', [sku('x1', 50_000, 1)], { combo_product_info: { combo_product_positive_info: { is_combo: true } } }))
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 'a', now: NOW, products: [local('c', { title: 'Nhẫn A-18' }), local('one', { missing: ['origin'] }), local('combo'), local('nháp', { status: 'draft' })] as any })
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 'b', now: NOW, products: [local('b1', { title: 'Nhẫn A-18 mới', skus: [] }), local('b2', { title: 'Nhẫn one' })] as any })
  storeProductsRepo.saveIndex([id('c'), id('b1', 'b')].map((key) => ({ id: key, codes: [{ code: 'A-18', stock: 1 }], via: 'title', conflict: '', views: null, sold: null, search: '' })))
  assert.deepEqual((await service.copyTargets({ ids: [id('c')] })).map((item) => item.shopKey), ['b'], '只能同一个国家的别的店')
  const copying = await service.planCopy({ ids: ['c', 'one', 'combo', 'nháp'].map((key) => id(key)), shopKey: 'b' })
  assert.deepEqual([copying.ready.map((row) => row.existing.length), copying.skipped], [[1, 1, 0], { draft: 1 }], '款号一样或标题一样都算同款')
  assert.deepEqual((await service.planCopy({ ids: [id('one')], shopKey: 'b', mode: 'live' })).skipped, { info: 1 }, '缺必填资料的不能直接提交')
  await assert.rejects(service.copy({ ids: [id('c')], shopKey: 'b', mode: 'draft', stock: NaN }), /库存/)

  calls.length = 0
  batch = await service.copy({ ids: [id('c'), id('one'), id('combo')], shopKey: 'b', mode: 'draft', stock: 20, rule: { mode: 'percent', value: 10, round: 'whole' } })
  await service.idle()
  assert.deepEqual(statuses(batch.batchId), ['done', 'done', 'failed'])
  assert.match(rowsOf(batch.batchId)[0].error, /没有带过去：视频/)
  assert.match(rowsOf(batch.batchId)[2].error, /组合商品/)
  assert.equal(sentTo('/create').length, 0, '存草稿不提交')
  assert.ok(calls.filter((call) => call.method === 'POST').every((call) => call.shop === 'b'), '原来的店只读')
  assert.equal(uploads.length, 4, '同一张图只传一次')
  const [body, single] = sentTo('/draft/save').map((call) => call.body)
  assert.deepEqual([body.category_id, body.warehouse_id, body.product_name, body.package_weight], ['c1', 'w9', 'Nhẫn c', '100'])
  assert.deepEqual(body.skus.map((item: Fake) => [item.base_price.sale_price, item.quantities, item.seller_sku, item.properties[0].value_name]), [['109000', [{ available_quantity: 20, warehouse_id: 'w9' }], 'A-18', 'gold'], ['132000', [{ available_quantity: 20, warehouse_id: 'w9' }], 'A-18', 'silver']])
  assert.ok(body.skus.every((item: Fake) => item.id !== 'k1' && body.sale_properties[0].values.some((value: Fake) => value.id === item.properties[0].value_id)))
  assert.deepEqual(body.product_properties, [{ id: '101489', values: [{ id: '0', name: 'YIWU' }] }, { id: '100149', values: [{ id: '1000850', name: 'TQ' }] }], '停用的旧产地不带')
  assert.match(body.description, /data-image-uri="up-/)
  assert.ok(!JSON.stringify(body).includes('https://cdn/'), '不引用原来店的图')
  assert.deepEqual([single.sale_properties, single.skus[0].properties], [[], []], '单品不带规格')
  assert.equal((await service.planCopy({ ids: [id('c')], shopKey: 'b' })).skipped.copied, 1, '复制过的不重复建')
  const record = (await service.records()).batches.find((item) => item.id === batch.batchId)!
  assert.deepEqual([record.kind, record.mode, record.fromShops, record.shopNames, record.canRestore, record.rows[0].id], ['copy', 'draft', ['店a'], ['店b'], false, id('c')])

  /* 直接提交：没等到回答的重试不会多建一个 */
  shops.a.set('z', raw('z', [sku('z1', 50_000, 1)], { is_with_default_sku: true }))
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 'a', now: NOW, products: [local('z')] as any })
  calls.length = 0
  hook = (input) => { if (input.path.endsWith('/product/create')) throw new Error('SELLER_API_HTTP_0'); return undefined }
  batch = await service.copy({ ids: [id('z')], shopKey: 'b', mode: 'live', stock: 5 })
  await service.idle()
  assert.deepEqual(statuses(batch.batchId), ['failed'])
  hook = undefined
  service.retry(batch.batchId)
  await service.idle()
  assert.deepEqual(statuses(batch.batchId), ['review'])
  assert.equal(new Set(sentTo('/draft/save').map((call) => call.body.product_id)).size, 1)
  const made = rowsOf(batch.batchId)[0].productId
  assert.equal((await service.check()).waiting, 1)
  Object.assign(shops.b.get(made)!, { product_status: 4, audit_status: 3 })
  assert.equal((await service.check()).done, 1)
  assert.deepEqual(statuses(batch.batchId), ['done'])

  /* 原来的店登录过期：说清是哪个店 */
  shops.a.set('y', raw('y', [sku('y1', 50_000, 1)]))
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 'a', now: NOW, products: [local('y')] as any })
  hook = (_input, key) => { if (key === 'a') throw new Error('SELLER_LOGIN_REQUIRED'); return undefined }
  batch = await service.copy({ ids: [id('y')], shopKey: 'b', mode: 'draft', stock: 5 })
  await service.idle()
  assert.match(rowsOf(batch.batchId)[0].error, /店a/)

  sellerInventoryRepo.close()
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  console.log('store changes smoke ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
