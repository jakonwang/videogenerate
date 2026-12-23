/** Claude 管商品库和店铺商品：对不上就不做、改价有上限、旧值留着能改回去、只看的不动手。商家后台是假的。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'

type Any = Record<string, any>
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-claude-store-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  globalThis.fetch = async () => { throw new Error('测试里不许联网') }
  const { storeOpsSkills, setStoreOpsTestDependencies } = await import('../src/main/modules/ai-manager/claudeSkills/storeOps')
  const { productsRepo } = await import('../src/main/modules/products/repo')
  const { sellerInventoryRepo } = await import('../src/main/modules/seller-inventory/repo')
  const { storeProductsRepo } = await import('../src/main/modules/store-products/repo')
  const { storeEditsRepo } = await import('../src/main/modules/store-edits/repo')
  const { setStoreEditsTestDependencies, storeEditsService } = await import('../src/main/modules/store-edits/service')
  try {
    const skill = (name: string) => storeOpsSkills.find((item) => item.do === name)!
    const updates: Any[] = []
    const context: any = { orderId: 'o1', now: () => Date.now(), wait: async () => { await new Promise((done) => setTimeout(done, 5)) }, update: async (result: Any) => { updates.push(result) } }
    const run = async (command: Any): Promise<Any> => {
      try { skill(command.do).check?.(command); return await skill(command.do).run(command, context) } catch (error) { return { status: 'failed', message: (error as Error).message } }
    }
    for (const item of storeOpsSkills) {
      assert.ok(item.about && item.max > 0 && item.example.do === item.do, item.do)
      item.check?.(item.example)
      assert.ok((item.count?.(item.example) ?? 1) <= item.max, item.do)
    }
    assert.deepEqual(storeOpsSkills.filter((item) => item.group === 'read').map((item) => item.do), ['products', 'store_products', 'stock', 'orders', 'margins', 'missing', 'restock', 'pick_new'])

    /* ---- 假店铺：商家后台接口按 store-edits 真实的提交流程回答 ---- */
    const shop: any = { shopKey: 'a', platform: 'tiktok', name: 'LUMÉE', region: 'VN', loginState: 'valid', timezone: 'Asia/Ho_Chi_Minh', state: { shopKey: 'a', sellerId: '77', lastSyncAt: 1 } }
    const TITLE = 'Bông tai bạc nữ dáng nhỏ xinh A-1'
    const server = new Map<string, Any>()
    const put = (id: string, title = TITLE) => server.set(id, { product_id: id, product_name: title, product_status: 4, audit_status: 3, categories: [{ id: 'c' }], images: [], description: '<p>cũ</p>', product_properties: [], skus: [{ id: `s${id}`, seller_sku: 'A-1', base_price: { sale_price: '100000', currency: 'VND' }, quantities: [{ warehouse_id: 'w', available_quantity: 40, total_quantity: 40 }] }] })
    put('1'); put('2')
    let writes: Any[] = []
    let slider = false
    const api = async (input: any): Promise<any> => {
      if (slider) throw new Error('SELLER_NEEDS_VERIFY')
      const { path: url, method } = input
      if (url.endsWith('/product/get')) return { code: 0, data: { product: structuredClone(server.get(input.query.product_id)) } }
      if (url.endsWith('/products/list')) return { code: 0, data: { total_product_count: server.size, products: structuredClone([...server.values()]) } }
      assert.notEqual(method, 'GET', url)
      writes.push(input)
      if (url.endsWith('/stocks/update')) {
        const item = server.get(input.body.product_id)!
        for (const row of input.body.price_stocks_edit_data) {
          const sku = item.skus.find((one: any) => one.id === row.sku_id)
          if (row.sale_price) sku.base_price.sale_price = row.sale_price
          else { sku.quantities[0].available_quantity += row.quantity_variation; sku.quantities[0].total_quantity += row.quantity_variation }
        }
        return { code: 0, data: {} }
      }
      if (/activate$/.test(url)) { server.get(input.body.product_ids[0])!.product_status = url.endsWith('/activate') ? 4 : 2; return { code: 0, data: { success_count: 1 } } }
      if (url.endsWith('/multi_edit')) {
        const change = input.body.products_optimized[0]
        const item = server.get(change.product_id)!
        if (change.product_name) item.product_name = change.product_name
        if (change.description) item.description = change.description
        return { code: 0, data: { success_count: 1 } }
      }
      throw new Error(`没想到的接口 ${url}`)
    }
    setStoreEditsTestDependencies({ sleep: async () => undefined, shops: async () => [shop], session: async (_shop, _paths, work) => work({ api } as any), swaps: async () => [], checkSwaps: async () => ({ done: 0, waiting: 0 }) })
    const seed = () => storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 'a', now: Date.now(), products: [...server.values()].map((item) => ({ productId: item.product_id, title: item.product_name, status: item.product_status === 4 ? 'live' : 'off', missing: [], currency: 'VND', stock: item.skus[0].quantities[0].available_quantity, skuCount: 1, skus: [{ skuId: item.skus[0].id, code: 'A-1', name: 'Bạc', price: Number(item.skus[0].base_price.sale_price), stock: item.skus[0].quantities[0].available_quantity }] })) as any })
    seed()
    const local = (id: string) => ({ ...storeProductsRepo.get([`tiktok:a:${id}`])[0]!, shopName: 'LUMÉE', codes: ['A-1'] })
    let reads = 0
    const base = {
      shops: async () => [shop],
      storeByIds: async (ids: string[]) => ids.filter((id) => server.has(id)).map(local),
      storeStyle: async () => [local('1')],
      storeList: async () => ({ rows: [local('1'), local('2')], total: 2 }),
      liveStock: async (_shop: string, ids: string[]) => { reads += 1; if (slider) throw new Error('SELLER_NEEDS_VERIFY'); return new Map(ids.map((id) => [id, new Map(server.get(id)!.skus.map((sku: any) => [sku.id, sku.quantities[0].available_quantity]))])) as any },
    }
    setStoreOpsTestDependencies(base)
    const edit = (...edits: Any[]) => ({ do: 'store_edit', shop: 'lumée', edits })
    const price = (id: string, from: number, to: number) => ({ productId: id, price: [{ skuId: `s${id}`, from, to }] })
    const stock = (id: string, from: unknown, to: unknown) => ({ productId: id, stock: [{ skuId: `s${id}`, from, to }] })

    /* 对不上就整条不做，一次都不提交 */
    for (const [command, why] of [
      [edit(price('1', 100000, 90000), price('2', 99999, 90000)), /现在是 100000，不是 99999/],
      [edit(price('1', 100000, 69000)), /最多上下 30%/],
      [edit(price('1', 100000, 131000)), /最多上下 30%/],
      [edit({ productId: '1', price: [{ skuId: 'other', from: 100000, to: 90000 }] }), /没有规格/],
      [edit({ productId: '1', price: [{ from: 100000, to: 90000 }] }), /skuId/],
      [edit(stock('1', 40, null)), /每个规格都要写/],
      [edit(stock('1', 40, '')), /每个规格都要写/],
      [edit(stock('1', 40, -1)), /整数/],
      [edit(price('9', 1, 2)), /没有这个商品/],
      [edit(price('1', 100000, 90000), price('1', 100000, 80000)), /写了两遍/],
      [edit({ ...price('1', 100000, 90000), ...stock('1', 40, 50) }), /只能写一种/],
      [edit(...Array.from({ length: 11 }, (_, index) => price(String(index), 1, 2))), /最多改 10/],
      [edit({ productId: '1', shelf: { from: 'off', to: 'live' } }), /不是已下架/],
      [edit({ productId: '1', title: { from: 'khác', to: `${TITLE} mới` } }), /不一样/],
      [edit({ productId: '1', title: { from: TITLE, to: 'Bông tai bạc nữ dáng nhỏ xinh mới' } }), /少了款号 A-1/],
      [{ ...edit(price('1', 100000, 90000)), shop: '别家' }, /没找到店铺/],
    ] as Array<[Any, RegExp]>) {
      const result = await run(command)
      assert.equal(result.status, 'failed', JSON.stringify(command))
      assert.match(result.message, why)
    }
    assert.deepEqual([writes.length, storeEditsRepo.recent(10).length], [0, 0])

    /* 改价：走现有流程，结果留旧值；再改就按 24 小时前的价算；改回去 */
    let result = await run(edit(price('1', 100000, 80000)))
    assert.equal(result.status, 'done', result.message)
    assert.equal(server.get('1')!.skus[0].base_price.sale_price, '80000')
    assert.deepEqual([result.detail.rows[0].change[0].from, result.detail.rows[0].change[0].to], [100000, 80000])
    assert.deepEqual(updates.at(-1)!.detail.batchIds, result.detail.batchIds, '排上队马上记批次号')
    assert.match((await run(edit(price('1', 80000, 60000)))).message, /按 100000 算/, '分几次降也绕不过上限')
    const batchId = result.detail.batchIds[0]
    result = await run({ do: 'store_undo', batchId })
    assert.equal(result.status, 'done', result.message)
    assert.equal(server.get('1')!.skus[0].base_price.sale_price, '100000')
    assert.match((await run({ do: 'store_undo', batchId })).message, /已经改回去过/)
    assert.match((await run({ do: 'store_undo', batchId: 'x' })).message, /没找到/)

    /* 店里的价被别人改过：本机还不知道，也不能改 */
    server.get('2')!.skus[0].base_price.sale_price = '120000'
    writes = []
    result = await run(edit(price('2', 100000, 90000)))
    assert.equal(result.status, 'failed'); assert.match(result.message, /不一样/); assert.equal(writes.length, 0)
    server.get('2')!.skus[0].base_price.sale_price = '100000'

    /* 库存：先读店里真的；对不上不做；按加减交 */
    server.get('1')!.skus[0].quantities[0].available_quantity = 38
    result = await run(edit(stock('1', 40, 100)))
    assert.equal(result.status, 'failed'); assert.match(result.message, /现在是 38，不是 40/); assert.equal(writes.length, 0)
    server.get('1')!.skus[0].quantities[0].available_quantity = 40
    reads = 0
    result = await run(edit(stock('1', 40, 100)))
    assert.equal(result.status, 'done', result.message)
    assert.deepEqual([reads, writes.at(-1)!.body.price_stocks_edit_data[0].quantity_variation], [1, 60])

    /* 下架、改标题、改详情 */
    result = await run(edit({ productId: '2', shelf: { from: 'live', to: 'off' } }))
    assert.equal(result.status, 'done', result.message); assert.equal(server.get('2')!.product_status, 2)
    assert.equal((await run({ do: 'store_undo', batchId: result.detail.batchIds[0] })).status, 'done'); assert.equal(server.get('2')!.product_status, 4)
    assert.match((await run(edit({ productId: '1', detail: { from: 'khác', to: 'mới' } }))).message, /详情和写的不一样/)
    result = await run(edit({ productId: '1', detail: { from: 'cũ', to: 'mới' } }))
    assert.equal(result.status, 'done', result.message); assert.match(server.get('1')!.description, /mới/)
    result = await run(edit({ productId: '1', title: { from: TITLE, to: 'Bông tai bạc nữ xinh xắn mới A-1' } }))
    assert.equal(result.status, 'done', result.message)

    /* 滑块：停下，说明要用户自己拖 */
    slider = true; writes = []
    for (const command of [edit(stock('2', 40, 50)), edit(price('2', 100000, 90000))]) {
      result = await run(command)
      assert.equal(result.status, 'failed'); assert.match(result.message, /滑块.*你自己/); assert.equal(result.detail.needsYou, true)
    }
    assert.equal(writes.length, 0); slider = false

    /* 交上去了没核对到、还在排队：不能说没改成 */
    const row = { batchId: 'b', productId: '2', title: 't', kind: 'price', shopKey: 'a', skus: [{ skuId: 's2', name: 'x', from: 100000, to: 90000 }], createdAt: 1, updatedAt: 1 }
    const fake = async (rows: Any[], clock?: () => number) => {
      setStoreOpsTestDependencies({ ...base, changeSkus: async () => ({ batchId: 'b', count: 1 }), recentEdits: async () => [], batch: async () => rows as any })
      const answer = await skill('store_edit').run(edit(price('2', 100000, 90000)), { ...context, now: clock || context.now })
      setStoreOpsTestDependencies(base)
      return answer
    }
    result = await fake([{ ...row, status: 'failed', submittedAt: 5, error: '没核对上' }])
    assert.equal(result.status, 'partial'); assert.match(result.message, /先看平台，别重做/)
    let clock = 0
    result = await fake([{ ...row, status: 'queued' }], () => (clock += 20 * 60_000))
    assert.equal(result.status, 'partial'); assert.match(result.message, /软件会接着做/)
    result = await fake([{ ...row, status: 'review' }])
    assert.equal(result.status, 'partial'); assert.match(result.message, /等|审核/)

    /* 交上去了但核对没过、停下的：平台可能已经改了，也算进一天的上限；没交上去的不算 */
    const seen: number[] = []
    for (const [status, submittedAt] of [['failed', 5], ['stopped', 5], ['failed', undefined]] as const) {
      setStoreOpsTestDependencies({ ...base, storeByIds: async () => [{ ...local('2'), skus: [{ ...local('2').skus[0]!, price: 70000 }] }], recentEdits: async () => [{ ...row, status, submittedAt, createdAt: Date.now() - 1000, skus: [{ skuId: 's2', name: 'x', from: 100000, to: 70000 }] }] as any, changeSkus: async () => { seen.push(1); return { batchId: 'b', count: 1 } }, batch: async () => [{ ...row, status: 'done' }] as any })
      result = await run(edit(price('2', 70000, 49000)))
      if (submittedAt) { assert.equal(result.status, 'failed'); assert.match(result.message, /按 100000 算/) } else assert.equal(result.status, 'done', result.message)
    }
    assert.equal(seen.length, 1)

    /* 开关关了：没排的不排，排了没动手的停下 */
    setStoreOpsTestDependencies(base); writes = []
    result = await skill('store_edit').run(edit(price('2', 100000, 90000)), { ...context, stillOn: async () => false })
    assert.equal(result.status, 'failed'); assert.match(result.message, /开关关掉了/); assert.equal(writes.length, 0)
    {
      const queued: Any[] = [{ ...row, status: 'queued' }]
      let asks = 0
      setStoreOpsTestDependencies({ ...base, recentEdits: async () => [], changeSkus: async () => ({ batchId: 'b', count: 1 }), batch: async () => queued as any, stopBatch: async () => { queued[0]!.status = 'stopped' } })
      result = await skill('store_edit').run(edit(price('2', 100000, 90000)), { ...context, stillOn: async () => ++asks < 2 })
      assert.equal(result.status, 'failed'); assert.match(result.message, /剩下的停了/)
    }

    /* 店铺商品：给规格编号、上次修改结果；详情最多读 3 个 */
    let asked = 0
    setStoreOpsTestDependencies({ ...base, storeList: async () => ({ total: 9, rows: Array.from({ length: 9 }, (_, index) => ({ ...local('1'), id: `x${index}` })) }), readDetails: async (ids) => { asked = ids.length; return ids.map((id) => ({ id, html: '', text: '', images: 0, error: 'TikTok 要求拖一下滑块验证' })) } })
    result = await run({ do: 'store_products', shop: 'LUMÉE', details: true })
    assert.equal(asked, 3); assert.equal(result.status, 'partial'); assert.equal(result.detail.needsYou, true)
    assert.equal(result.detail.products[0].skus[0].skuId, 's1'); assert.equal(result.detail.products[0].lastEdit.result, '改好了')
    assert.match((await run({ do: 'store_products', filter: 'bad' })).message, /filter/)

    /* ---- 商品库 ---- */
    const picture = async (name: string, side: number) => { const file = path.join(root, name); await sharp({ create: { width: side, height: side, channels: 3, background: '#888' } }).jpeg().toFile(file); return file }
    const old = await picture('old.jpg', 600)
    const first = await productsRepo.upsert({ name: 'Bông tai', type: 'earring', code: 'A-1', images: [{ id: 'i1', productId: '', filePath: old, fileName: 'old.jpg', fileSize: 1, createdAt: 1, updatedAt: 1, isCover: true }] } as any)
    await productsRepo.upsert({ name: 'Ốp điện thoại', type: 'phone_case', code: 'P-1' } as any)
    await productsRepo.upsert({ name: 'một', type: 'earring', code: 'D-1' } as any)
    await productsRepo.upsert({ name: 'hai', type: 'earring', code: 'D-1' } as any)
    const stored = async () => (await productsRepo.list()).find((item) => item.id === first.id)!
    const mm = (...items: Any[]) => ({ do: 'size', items })
    for (const [items, why] of [[[{ code: 'A-1', mm: 12 }, { code: 'A-2', mm: 12 }], /没有 A-2/], [[{ code: 'D-1', mm: 12 }], /2 个商品/], [[{ code: 'A-1', mm: 500 }], /不对劲/], [[{ code: 'P-1', mm: 12 }], /不是首饰/], [[{ code: 'A-1', mm: 12 }, { code: 'a-1', mm: 13 }], /两遍/], [[{ code: 'A-1' }], /毫米数/]] as Array<[Any[], RegExp]>) {
      result = await run(mm(...items)); assert.equal(result.status, 'failed'); assert.match(result.message, why)
    }
    assert.equal((await stored()).realSizeMm, undefined, '有一个对不上，别的也不填')
    result = await run(mm({ code: 'a-1', mm: 12 }))
    assert.equal(result.status, 'done'); assert.deepEqual(result.detail.done, [{ code: 'A-1', before: null, after: 12 }]); assert.equal((await stored()).realSizeMm, 12)

    const [fresh, tiny] = [await picture('new.jpg', 800), await picture('tiny.jpg', 300)]
    assert.match((await run({ do: 'product_images', code: 'A-1', cover: tiny })).message, /太小/)
    assert.match((await run({ do: 'product_images', code: 'A-1', cover: 'new.jpg' })).message, /完整/)
    assert.match((await run({ do: 'product_images', code: 'A-1', cover: '\\\\host\\x\\a.jpg' })).message, /这台电脑/)
    assert.match((await run({ do: 'product_images', code: 'A-1', cover: fresh, add: [path.join(root, 'none.jpg')] })).message, /没找到/)
    assert.equal((await stored()).images!.length, 1, '有一张不行，一张都不存')
    result = await run({ do: 'product_images', code: 'A-1', cover: fresh, real: [fresh] })
    assert.equal(result.status, 'done', result.message)
    const saved = await stored()
    assert.deepEqual([saved.images!.length, saved.images![0]!.isCover, saved.coverImagePath === saved.images![0]!.filePath, saved.livePhotoReferenceImagePath === saved.coverImagePath, saved.realPhotoPaths!.length, saved.realSizeMm], [2, true, true, true, 1, 12])

    /* 对应：别的款、几个款、混卖、已给别人的都不做 */
    const store = (productId: string, codes: string[], extra: Any = {}) => ({ ...local('1'), id: `tiktok:a:${productId}`, productId, codes, title: 'Bông tai', conflict: false, ...extra })
    const rows = [store('n', []), store('own', ['A-1']), store('other', ['A-9']), store('many', ['A-1', 'A-9']), store('conf', ['A-1'], { conflict: true }), store('mix', [], { title: 'Dây chuyền, lắc tay (99k)' })]
    const coded: any[] = []
    setStoreOpsTestDependencies({ ...base, storeByIds: async (ids) => rows.filter((item) => ids.includes(item.productId)), setCode: async (ids, code) => { coded.push([ids, code]) } })
    for (const [id, why] of [['other', /现在是 A-9/], ['many', /好几个款/], ['conf', /不一样/], ['mix', /混着卖/], ['none', /先同步/]] as Array<[string, RegExp]>) {
      result = await run({ do: 'bind', code: 'A-1', productIds: ['n', id] }); assert.equal(result.status, 'failed'); assert.match(result.message, why)
    }
    assert.deepEqual([coded, (await stored()).tiktokProductIds], [[], undefined])
    result = await run({ do: 'bind', code: 'A-1', productIds: ['n', 'own'] })
    assert.equal(result.status, 'done', result.message)
    assert.deepEqual([coded, (await stored()).tiktokProductIds], [[[['tiktok:a:n'], 'A-1']], ['n', 'own']])

    /* ---- 只看 ---- */
    const today = '2026-12-23'
    const sales = Array.from({ length: 7 }, (_, index) => ({ shopKey: 'a', skuId: 's1', date: `2026-12-${16 + index}`, units: 10, amount: 1_000_000, orders: 9 }))
    const source: any = { now: Date.now(), today, currency: 'VND', days: [], sales: [...sales, { ...sales[0], skuId: 's2', units: 5 }], moves: [], costCodes: new Set(['A-1']), costProducts: new Set(), adProducts: new Set(), shops: [{ shopKey: 'a', name: 'LUMÉE', syncedAt: Date.now() }], skus: [{ shopKey: 'a', skuId: 's1', productId: '1', title: TITLE, skuName: '', code: 'A-1', stock: 40, live: true }, { shopKey: 'a', skuId: 's2', productId: '2', title: 'Bông tai A-2', skuName: '', code: 'A-2', stock: 900, live: true }] }
    const { growthStyles } = await import('../src/main/modules/ai-manager/growth/compute')
    const { supplyRestock } = await import('../src/main/modules/ai-manager/growth/supply')
    // 一个月前就开卖了，不算新款
    source.sales.push({ ...sales[0], date: '2026-11-25', units: 5 })
    const supplyStock = async () => ({ at: 1, currency: 'VND', leadDays: 10, safetyDays: 7, staleShops: [], ...supplyRestock(growthStyles(source), source, { leadDays: 10, safetyDays: 7 }, { margins: new Map(), ads: null, cost: () => null }) })
    const conflict = { shopName: 'LUMÉE', productId: '7', title: 'x A-1', titleCode: 'A-1', sellerSku: 'A-2' }
    const look = {
      ...base, saveProduct: async () => { throw new Error('只看的不许写') }, setCode: async () => { throw new Error('只看的不许写') },
      codeLinks: async (code: string) => (code === 'A-1' ? [{ shopKey: 'a', shopName: 'LUMÉE', productId: '1', title: TITLE, skuCount: 1, shared: false, stock: 40, via: 'title' as const }] : []),
      codeOverview: async () => ({ conflicts: [conflict], duplicates: [{ code: 'D-1', products: [{ id: '1', name: 'một' }, { id: '2', name: 'hai' }] }], unmatched: [] }) as any,
      statedSize: async (product: any) => (product.realSizeMm ? { mm: product.realSizeMm } : undefined),
      growth: async () => ({ source }), supplyStock,
      margins: async () => new Map([['1', { marginRate: 0.25, breakEvenRoi: 4 }], ['2', { marginRate: 0.5, breakEvenRoi: 2 }]]),
      settlementGaps: async () => ['2026-12-20'],
      units30: async () => ({ sold: 90, cancelled: 10 }),
      health: async () => ({ shopKey: 'a', fetchedAt: 1, indicators: [{ key: 'compute_seller_fault_quality_refund_rate_s30d_e1d', value: 0.0042 }], todo: { toShip: 10, urgentToShip: 3, returns: 5, urgentReturns: 0 } }) as any,
    }
    setStoreOpsTestDependencies(look)
    result = await run({ do: 'products', codes: ['A-1', 'Z-9'] })
    assert.deepEqual([result.detail.products[0].sizeMm, result.detail.products[0].missing, result.detail.notFound], [12, [], ['Z-9']])
    result = await run({ do: 'products', q: 'D-1' }); assert.deepEqual(result.detail.products[0].missing.slice(0, 2), ['图片', '真实尺寸'])
    result = await run({ do: 'stock' })
    assert.deepEqual(result.detail.restock.map((item: any) => [item.code, item.daysLeft, item.buy]), [['A-1', 4, 130]])
    assert.deepEqual([result.detail.countFirst, result.detail.unsure, result.detail.losing], [[], [], []])
    assert.deepEqual(result.detail.daysLeft.map((item: any) => [item.code, item.daysLeft]), [['A-1', 4], ['A-2', 1260]])
    assert.deepEqual((await run({ do: 'stock', codes: ['Z-9'] })).detail.unknown, ['Z-9'])
    result = await run({ do: 'orders' })
    assert.deepEqual([result.detail.shops[0].almostLate, result.detail.shops[0].sellerFaultReturnRate30, result.detail.shops[0].cancelledShare30, result.detail.shops[0].lateShipRate7], [3, '0.42%', '10.0%', '还算不出'])
    result = await run({ do: 'margins' })
    assert.deepEqual(result.detail.styles.map((item: any) => [item.code, item.breakEvenRoi]), [['A-1', 4], ['A-2', '还算不出']], '没填进价的不拿默认进价糊弄')
    assert.deepEqual([result.detail.missingCost.length, result.detail.settlementGaps[0].days], [1, ['2026-12-20']])
    result = await run({ do: 'missing' })
    assert.deepEqual([result.detail.size.map((item: any) => item.code), result.detail.cost.map((item: any) => item.code), result.detail.codeConflicts.length, result.detail.sameCodeTwice.length], [['D-1', 'D-1'], ['A-2'], 1, 1])
    setStoreOpsTestDependencies({ ...look, growth: async () => null, supplyStock: async () => ({ empty: true }) })
    assert.match((await run({ do: 'stock' })).message, /先同步/); assert.match((await run({ do: 'missing' })).message, /缺进价 还算不出/)

    /* 同步：登录过期说清楚；默认不补图片（那一步容易出滑块） */
    let stages: string[] = []
    setStoreOpsTestDependencies({ ...base, shops: async () => [shop, { ...shop, shopKey: 'b', name: 'B' }], syncShop: async (shopKey, list) => { stages = list; return { shopKey, startedAt: 1, status: shopKey === 'a' ? 'done' : 'failed', error: shopKey === 'a' ? undefined : 'SELLER_LOGIN_REQUIRED' } } })
    result = await run({ do: 'sync_shops' })
    assert.equal(result.status, 'partial'); assert.match(result.message, /1\/2.*B：.*重新登录/); assert.equal(result.detail.needsYou, true)
    assert.ok(stages.includes('finance') && !stages.includes('productImages'))
    assert.match((await run({ do: 'sync_shops', parts: ['constructor'] })).message, /parts/)
    await storeEditsService.idle()
    console.log('claude-skills-store smoke ok')
  } finally {
    setStoreOpsTestDependencies()
    sellerInventoryRepo.close()
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
