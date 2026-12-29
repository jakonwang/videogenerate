import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { tiktokAdapter, tiktokStatus } from '../src/main/modules/shop-platforms/tiktok'
import { sellerInventoryDatabase, sellerInventoryRepo } from '../src/main/modules/seller-inventory/repo'
import { storeProductsRepo as repo } from '../src/main/modules/store-products/repo'
import { createSellerPages } from '../src/main/modules/store-products/sellerPages'
import { imageHash, setStoreProductsTestDependencies, storeProductsService as service } from '../src/main/modules/store-products/service'
import { hashDistance, hashToWords, titleKey, type StoreProductInput } from '../src/shared/storeProducts'

const NOW = Date.UTC(2026, 11, 16, 8)
const shop = (shopKey: string, name: string) => ({ shopKey, platform: 'tiktok' as const, name, region: 'VN', loginState: 'valid', timezone: 'Asia/Ho_Chi_Minh', state: {} }) as any

const raw = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  product_id: id,
  product_name: name,
  product_status: 4,
  audit_status: 3,
  total_sku_count: 1,
  image: { uri: `uri-${id}`, thumb_url_list: [`https://img/${id}-t`], url_list: [`https://img/${id}`] },
  product_properties: [{ id: '100149', values: [{ id: '1' }] }, { id: '101489', values: [{ id: '1' }] }, { id: '101490', values: [{ id: '1' }] }],
  edit_time: { create_time: 1778656166, update_time: 1778656266 },
  skus: [{ id: `s${id}`, seller_sku: '', base_price: { currency: 'VND', sale_price: '99800' }, quantities: [{ total_quantity: 5, available_quantity: 5 }], properties: [] }],
  ...extra,
})

async function testAdapter() {
  assert.equal(tiktokStatus({ product_status: 4, audit_status: 1 }), 'live', '在售商品改了在审核，买家看到的还是在售')
  assert.equal(tiktokStatus({ product_status: 2, audit_status: 3 }), 'off')
  assert.equal(tiktokStatus({ product_status: 1, audit_status: 6 }), 'draft')
  assert.equal(tiktokStatus({ product_status: 9, audit_status: 3 }), 'other', '没见过的状态不猜')

  const calls: any[] = []
  let draftsFail = false
  let skuFails = 0
  const session = {
    api: async (input: any) => {
      calls.push(input)
      const full = [raw('2', '').skus[0], { ...raw('2', '').skus[0], id: 's2b', base_price: { currency: 'VND', sale_price: '120000', promotion_price: '80000' } }]
      const wantsSkus = input.path.endsWith('/skus/list') || (input.path.endsWith('/product/get') && input.query.product_id === '2')
      if (wantsSkus && skuFails-- > 0) return { code: 10000, message: 'busy' }
      if (input.path.endsWith('/skus/list')) return { code: 0, data: { ...full } }
      if (wantsSkus) return { code: 0, data: { product: { product_id: '2', skus: full } } }
      if (input.path.endsWith('/product/get')) return { code: 0, data: { product: { product_id: '1', images: [{ url_list: ['https://img/a'] }, { url_list: ['https://img/b'], thumb_url_list: ['https://img/b-t'] }] } } }
      if (input.query.tab_id === '7') {
        if (draftsFail) throw new Error('SELLER_API_HTTP_500')
        return { code: 0, data: { total_product_count: 2, products: [raw('1', 'A'), raw('9', 'Nháp', { product_status: 1, audit_status: 6 })] } }
      }
      return { code: 0, data: { total_product_count: 3, products: [raw('1', 'Bông tai A-152'), raw('2', 'Nhẫn', { total_sku_count: 2 }), raw('3', 'Cũ', { product_status: 2, product_properties: [] })] } }
    },
  }
  const context = { shop: { shopKey: 'a', region: 'VN', timezone: 'Asia/Ho_Chi_Minh', sellerId: '7' }, session: session as any, now: NOW }
  const { products, skus, partial } = await tiktokAdapter.readProducts(context)
  assert.equal(partial, false)
  assert.deepEqual(products.map((item) => [item.productId, item.status]), [['1', 'live'], ['2', 'live'], ['3', 'off'], ['9', 'draft']])
  assert.equal(products[0].revision, 'draft', '同时出现在草稿里的在售商品：有一份没提交的修改')
  assert.deepEqual([products[1].priceMin, products[1].priceMax, products[1].stock, products[1].skus.length], [99800, 120000, 10, 2])
  assert.deepEqual(products[1].skus.map((sku) => sku.promo), [undefined, 80000], '正在做活动的带上活动价')
  assert.ok(!calls.some((call) => call.path.endsWith('/skus/list')), '规格走商品详情：另一个接口常常不回应')
  assert.deepEqual(products[2].missing, ['origin', 'company', 'address'].sort((a, b) => products[2].missing!.indexOf(a) - products[2].missing!.indexOf(b)))
  assert.deepEqual(skus.map((sku) => sku.id), ['a:s1', 'a:s2', 'a:s2b', 'a:s3'], '草稿不算进库存和销量用的规格')
  assert.ok(calls.every((call) => call.method === 'GET'), '只读')
  skuFails = 1
  assert.deepEqual((await tiktokAdapter.readProducts(context)).incomplete, [], '平台偶尔出错：再读一次就好')
  skuFails = 2
  const short = await tiktokAdapter.readProducts(context)
  assert.deepEqual([short.products.length, short.products[1].status, short.products[1].skus.length, short.incomplete], [4, 'live', 1, ['2']], '一个商品的规格没读到，其他商品和上下架状态照常')
  skuFails = 0
  // 规格多的每次只读一批：最久没读的先读，没轮到的接着用上次的
  const many = Array.from({ length: 40 }, (_, at) => raw(`m${at}`, 'Nhẫn', { total_sku_count: 2 }))
  const readOf: string[] = []
  const limited = await tiktokAdapter.readProducts({ ...context, known: new Map(many.slice(1).map((item, at) => [item.product_id, { at: 100 + at, changedAt: at === 38 ? 0 : 1778656266_000 }])), session: { api: async (input: any) => {
    if (input.path.endsWith('/product/get')) { readOf.push(input.query.product_id); return { code: 0, data: { product: { product_id: input.query.product_id, skus: [raw('x', '').skus[0], { ...raw('y', '').skus[0] }] } } } }
    return { code: 0, data: { total_product_count: input.query.tab_id === '7' ? 0 : 40, products: input.query.tab_id === '7' ? [] : many } }
  } } as any })
  assert.deepEqual([readOf.length, readOf.slice(0, 3), limited.incomplete.length], [12, ['m0', 'm39', 'm1'], 28], '没读过的、改过的排最前')
  assert.deepEqual([limited.products[0].skusAt, limited.products[0].skuCount], [NOW, 2])
  draftsFail = true
  assert.equal((await tiktokAdapter.readProducts(context)).partial, true, '草稿读不到不影响其他商品')
  assert.deepEqual(await tiktokAdapter.readImages(context, '1'), [{ thumb: 'https://img/a', url: 'https://img/a' }, { thumb: 'https://img/b-t', url: 'https://img/b' }])
}

async function testSellerPages() {
  let opened = 0
  let closed = 0
  let fail = ''
  const pages = createSellerPages(async () => ({ open: async () => { opened += 1 }, api: async () => { if (fail) { const message = fail; fail = ''; throw new Error(message) } return 'ok' }, close: () => { closed += 1 } }), 30)
  const read = () => pages.use(shop('a', 'A'), (page) => page.api({}))
  await Promise.all([read(), read(), read()])
  assert.deepEqual([opened, closed], [1, 0], '同一个店只开一个网页')
  fail = 'SELLER_API_HTTP_-1'
  assert.equal(await read(), 'ok', '网页卡住：换一个新的再读')
  assert.deepEqual([opened, closed], [2, 1])
  fail = 'SELLER_LOGIN_REQUIRED'
  await assert.rejects(read(), /LOGIN/)
  await read()
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.deepEqual([pages.size(), opened, closed], [0, 3, 3], '没人用了就关掉')
}

const item = (productId: string, title: string, extra: Partial<StoreProductInput> = {}): StoreProductInput => ({
  productId, title, status: 'live', stock: 5, priceMin: 100_000, priceMax: 100_000, image: { thumb: `https://img/${productId}`, url: `https://img/${productId}` }, imageUri: productId,
  skus: [{ skuId: `s${productId}`, code: '', name: '', price: 100_000, stock: 5 }], ...extra,
})

async function testService() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'store-products-'))
  configureAppPathRuntime({ dataDir: dir })
  sellerInventoryRepo.close()
  let now = NOW
  const shops = [shop('a', 'LUMÉE'), shop('b', 'Lumee TH')]
  // 图：necklace 两个店同一张（尺寸和留白不同），ring 是另一张
  const art = async (kind: string, size: number) => await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100"><rect width="100" height="100" fill="#fff"/>${kind === 'ring' ? '<circle cx="50" cy="50" r="30" fill="none" stroke="#333" stroke-width="9"/><rect x="42" y="8" width="16" height="16" fill="#222"/>' : '<path d="M10 10 Q50 110 90 10" fill="none" stroke="#444" stroke-width="5"/><rect x="40" y="55" width="22" height="30" fill="#111"/>'}</svg>`)).jpeg().toBuffer()
  setStoreProductsTestDependencies({
    now: () => now,
    shops: async () => shops,
    knownCodes: async () => ['A-152'],
    download: async (url) => await art(/img\/(r|4)/.test(url) ? 'ring' : 'necklace', url.includes('b') ? 220 : 300),
  })
  repo.replaceShop({ platform: 'tiktok', shopKey: 'a', now, products: [
    item('n1', 'Dây chuyền đính đá A-152', { missing: ['origin'] }),
    item('n2', 'Vòng cổ không mã', { stock: 0 }),
    item('r1', 'Nhẫn trái tim E-31', { skus: [{ skuId: 'sr1', code: 'E-32', name: '', price: 90_000, stock: 3 }], stock: 3, priceMin: 90_000 }),
    item('d1', 'Nháp', { status: 'draft' }),
  ] })
  repo.replaceShop({ platform: 'tiktok', shopKey: 'b', now, products: [
    item('bn1', 'Necklace A-152', { priceMin: 120_000, skus: [{ skuId: 'sbn1', code: '', name: '', price: 120_000, stock: 2 }], stock: 2 }),
    item('off1', 'Cũ A-152', { status: 'off' }),
  ] })
  sellerInventoryRepo.replaceProductCardDay('a', '2026-12-10', [
    { shopKey: 'a', productId: 'n1', date: '2026-12-10', name: '', views: 300, viewers: 210, clicks: 1, clickUsers: 1, cartAdds: 0, cartUsers: 0, buyers: 0, skuOrders: 0, gmv: 0 },
    { shopKey: 'a', productId: 'r1', date: '2026-12-10', name: '', views: 30, viewers: 20, clicks: 1, clickUsers: 1, cartAdds: 0, cartUsers: 0, buyers: 2, skuOrders: 2, gmv: 5 },
  ], now)
  sellerInventoryRepo.replaceProductCardDay('a', '2026-10-01', [{ shopKey: 'a', productId: 'r1', date: '2026-10-01', name: '', views: 9, viewers: 999, clicks: 1, clickUsers: 1, cartAdds: 0, cartUsers: 0, buyers: 2, skuOrders: 9, gmv: 5 }], now)

  const all = await service.list({})
  assert.equal(all.total, 6)
  assert.deepEqual(all.rows.slice(0, 2).map((row) => [row.productId, row.views, row.sold]), [['n1', 210, 0], ['r1', 20, 2]], '按近 28 天看过的人排，老数据不算')
  assert.equal(all.rows.find((row) => row.productId === 'bn1')!.views, null, '没读过商品卡数据的店不显示成 0')
  assert.equal(all.rows[0].shopName, 'LUMÉE')
  assert.deepEqual((await service.list({ q: 'day chuyen' })).rows.map((row) => row.productId), ['n1'], '不打声调也能搜')
  assert.equal((await service.list({ q: '100%' })).total, 0, '% 不是通配符')
  const counts = await service.counts({})
  assert.deepEqual([counts.all, counts.live, counts.off, counts.draft, counts.info, counts.stock, counts.nosale, counts.nocode], [6, 4, 1, 1, 1, 1, 1, 1])
  assert.deepEqual(await service.ids({ filter: 'stock' }), ['tiktok:a:n2'])

  // 商品卡里一单没有，但直播、达人卖出去了：订单里算得到，不能说「一单没卖」；取消的不算
  sellerInventoryRepo.upsertPlatformSkus([{ id: 'a:zz', shopKey: 'a', skuId: 'zz', productId: 'n1', updatedAt: now }] as never)
  const order = (orderId: string, status: number) => ({ id: `a:${orderId}:zz`, shopKey: 'a', orderId, skuId: 'zz', sellerSku: '', date: '2026-12-11', createdAt: now, quantity: 2, amount: 1, status })
  sellerInventoryRepo.upsertOrderLines([order('cancelled', 140)] as never)
  assert.equal(repo.metrics('a', '2026-12-01').get('n1')!.sold, 0)
  sellerInventoryRepo.upsertOrderLines([order('paid', 121)] as never)
  assert.deepEqual(repo.metrics('a', '2026-12-01').get('n1'), { views: 210, sold: 1 })
  sellerInventoryDatabase().exec("DELETE FROM si_order_lines WHERE sku_id = 'zz'; DELETE FROM si_platform_skus WHERE sku_id = 'zz'")

  const styles = await service.styles({})
  const chain = styles.rows.find((row) => row.code === 'A-152')!
  assert.deepEqual([chain.stock, chain.ids.length, chain.cells.length], [12, 3, 2])
  const cellB = chain.cells.find((cell) => cell.shopKey === 'b')!
  assert.deepEqual([cellB.price, cellB.priceMax, cellB.status, cellB.ids.length], [100_000, 120_000, 'live', 2], '同店几条链接合成一格，状态取最好的')
  assert.equal((await service.styles({ shopKey: 'a', q: 'A-152' })).rows[0].ids.length, 3, '搜到一个店的也显示它在别的店')

  // 图片指纹：同一张图不同尺寸很近，不同的图很远
  const [n, n2, r] = (await Promise.all([art('necklace', 300), art('necklace', 220), art('ring', 300)])).map((buffer) => imageHash(buffer))
  const [a, b, c] = (await Promise.all([n, n2, r])).map(hashToWords)
  assert.ok(hashDistance(a, b) <= 30 && hashDistance(a, c) > 60)
  assert.equal(titleKey('#13 Bông tai hoa đồng A-152!'), 'bong tai hoa dong')

  await service.identity()
  for (let i = 0; i < 100; i += 1) { if (!(await service.identity()).scan.running) break; await new Promise((resolve) => setTimeout(resolve, 20)) }
  let queue = await service.identity()
  assert.deepEqual(queue.counts, { conflict: 1, similar: 1, group: 0, duplicate: 1, unknown: 1 })
  const conflict = queue.items.find((entry) => entry.kind === 'conflict')!
  assert.deepEqual(conflict.kind === 'conflict' && conflict.codes, ['E-31', 'E-32'])
  const guess = queue.items.find((entry) => entry.kind === 'similar')!
  assert.deepEqual(guess.kind === 'similar' && [guess.product.productId, guess.candidates[0].code, guess.candidates[0].reason], ['n2', 'A-152', 'image'])
  assert.match(queue.nextCode, /^[A-Z]-\d+$/)

  // 选一个款号：马上生效，同步后也不会丢
  await service.setCode({ ids: ['tiktok:a:r1'], code: 'e-32' })
  const [ring] = await service.get(['tiktok:a:r1'])
  assert.deepEqual([ring.codes, ring.codeVia, ring.conflict], [['E-32'], 'manual', false])
  await assert.rejects(() => service.setCode({ ids: ['tiktok:a:r1'], code: '12345' }), /款号/)
  await service.setCode({ ids: ['tiktok:a:r1'], code: '' })
  assert.equal((await service.get(['tiktok:a:r1']))[0].conflict, true, '取消绑定后回到自动识别')

  // 多规格：标题和规格写的不是同一个款，只提醒，归款不变
  {
    const { identify } = await import('../src/main/modules/store-products/service')
    const sku = (skuId: string, code: string) => ({ skuId, code, name: '', stock: 1 })
    const multi = { shopKey: 'a', title: 'Cỏ Bốn Lá A-1005', skus: [sku('1', 'A-1000'), sku('2', 'A-1000')] }
    const found = identify(multi, new Map(), new Set())
    assert.deepEqual([found.codes.map((entry) => entry.code), found.via, found.conflict], [['A-1000'], 'sellerSku', 'A-1005\nA-1000'])
    assert.equal(identify(multi, new Map([['a:1', 'A-1005'], ['a:2', 'A-1005']]), new Set()).conflict, '', '确认过就不再问')
  }

  await service.dismiss({ id: 'tiktok:a:n2', code: 'A-152' })
  await service.dismiss({ key: queue.items.find((entry) => entry.kind === 'duplicate')!.key })
  queue = await service.identity()
  assert.deepEqual([queue.counts.similar, queue.counts.duplicate], [0, 0], '说过不是，以后不再问')

  // 再同步：补好的图留着，店里没有的删掉，草稿没读到就不删
  repo.saveImages('tiktok:a:n1', [{ thumb: '1', url: '1' }, { thumb: '2', url: '2' }], now)
  assert.deepEqual(repo.missingImages('a', 10).includes('n1'), false)
  now += 60_000
  repo.replaceShop({ platform: 'tiktok', shopKey: 'a', now, keepDrafts: true, products: [item('n1', 'Dây chuyền mới A-152')] })
  assert.deepEqual((await service.list({ shopKey: 'a' })).rows.map((row) => [row.productId, row.images.length]), [['n1', 2], ['d1', 1]])
  repo.replaceShop({ platform: 'tiktok', shopKey: 'a', now, products: [item('n1', 'Dây chuyền mới A-152', { imageUri: 'changed' })] })
  assert.deepEqual((await service.list({ shopKey: 'a' })).rows.map((row) => [row.productId, row.images.length]), [['n1', 1]], '主图换了要重新补图')
  assert.deepEqual(repo.missingImages('a', 10), ['n1'])

  // 还没读到状态的单独数出来，加起来等于全部
  repo.replaceShop({ platform: 'tiktok', shopKey: 'a', now, products: [item('n1', 'A'), item('u1', 'B', { status: 'unknown' }), item('u2', 'C', { status: 'unknown' })] })
  const after = await service.counts({ shopKey: 'a' })
  assert.deepEqual([after.all, after.live, after.unknown], [3, 1, 2])

  // 提前读图：只读还没读过的；读不到就歇一会儿，不反复开网页
  const asked: string[] = []
  let down = false
  setStoreProductsTestDependencies({ now: () => now, shops: async () => shops, knownCodes: async () => [], session: async (_shop, work) => await work({ api: async (input) => { asked.push(input.query.product_id); if (down) throw new Error('SELLER_LOGIN_REQUIRED'); return { code: 0, data: { product: { product_id: input.query.product_id, images: [{ url_list: ['https://img/1'] }, { url_list: ['https://img/2'] }] } } } } }) })
  const ids = ['n1', 'u1', 'u2'].map((id) => `tiktok:a:${id}`)
  assert.deepEqual((await service.preloadImages(ids.slice(0, 2))).map((row) => [row.productId, row.images.length]), [['n1', 2], ['u1', 2]])
  assert.deepEqual(await service.preloadImages(ids.slice(0, 2)), [])
  assert.equal(asked.length, 2)
  down = true
  assert.deepEqual(await service.preloadImages(ids), [])
  assert.deepEqual(await service.preloadImages(ids), [])
  assert.equal(asked.length, 3, '登录过期：歇着，不再试')
  down = false
  assert.equal((await service.loadImages(ids[2])).images.length, 2, '自己点开的照样读')
  sellerInventoryRepo.close()
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
}

testAdapter().then(testSellerPages).then(testService).then(() => console.log('store-products smoke: ok'))
  .catch((error) => { console.error(error); process.exitCode = 1 })
