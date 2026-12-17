/** 批量补资料、操作记录、换图前后对比：店铺是假的，不连商家后台。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { sellerInventoryRepo } from '../src/main/modules/seller-inventory/repo'
import { storeEditsRepo } from '../src/main/modules/store-edits/repo'
import { setStoreEditsTestDependencies, storeEditsService as service } from '../src/main/modules/store-edits/service'
import { storeProductsRepo } from '../src/main/modules/store-products/repo'
import { withShopLock } from '../src/main/modules/shop-platforms/shopLock'
import type { BrandSwapRecord } from '../src/shared/brandTemplates'
import { shiftDate } from '../src/shared/sellerInventory'
import { effectWindows, judgeEffect, mergeEffects } from '../src/shared/storeEdits'

let now = Date.UTC(2026, 11, 16, 8)
const shop = (shopKey: string, sellerId = '77') => ({ shopKey, platform: 'tiktok' as const, name: `店${shopKey}`, region: 'VN', loginState: 'valid', timezone: 'Asia/Ho_Chi_Minh', state: { shopKey, sellerId } }) as any
const VALUES = { origin: 'Trung Quốc', company: 'YIWU', address: 'Nghĩa Ô' }
const COLOR = { id: '100500', name: 'Màu', is_multi_choice: true, values: [{ id: '5', name: 'Bạc' }] }
const prop = (id: string, name: string) => ({ id, values: [{ id: '9', name }] })

type Fake = Record<string, any>
const server = new Map<string, Fake>()
const product = (id: string, extra: Fake = {}): Fake => ({ product_id: id, product_name: `Nhẫn ${id}`, product_status: 4, audit_status: 3, categories: [{ id: 'c1' }], images: [{ uri: `img-${id}` }], description: '<p>x</p><img src="https://a?sig=1" data-image-uri="d">', skus: [{ id: `s${id}`, seller_sku: id, base_price: { sale_price: '99000' } }], product_properties: [structuredClone(COLOR)], ...extra })
const calls: any[] = []
let mode: 'review' | 'instant' = 'review'
let hook: ((input: any) => unknown) | undefined
const api = async (input: any): Promise<unknown> => {
  calls.push(input)
  const forced = hook?.(input)
  if (forced !== undefined) return forced
  if (input.path.endsWith('/product/get')) {
    const value = structuredClone(server.get(input.query.product_id))
    // 图片地址每次都不一样，不能当成被改了
    if (value) value.description = value.description.replace(/sig=\d+/, `sig=${calls.length}`)
    return { code: 0, data: { product: value } }
  }
  if (input.path.endsWith('get_schema')) return { code: 0, component_schema: JSON.stringify({ property_comp: { items: [{ id: '100149', name: 'Quốc gia xuất xứ', options: [{ id: '1000850', value: input.query.locale === 'zh-CN' ? '中国' : 'Trung Quốc' }], rules: [{ rule_type: 'IS_REQUIRED', rule_value: 'true' }] }, { id: '101489', name: 'Tên', rules: [] }, { id: '101490', name: 'Địa chỉ', rules: [] }] } }) }
  if (input.path.endsWith('/products/list')) return { code: 0, data: { total_product_count: server.size, products: [...server.values()] } }
  if (input.method === 'PUT') {
    const [change] = input.body.products_optimized
    const target = server.get(change.product_id)!
    if (mode === 'instant') target.product_properties = change.product_properties
    else { target.pending = change.product_properties; target.audit_status = 1 }
    return { code: 0, data: { success_count: 1 } }
  }
  throw new Error(`unexpected ${input.path}`)
}
const puts = () => calls.filter((call) => call.method === 'PUT')
const approve = (id: string) => { const value = server.get(id)!; value.product_properties = value.pending; value.audit_status = 3 }
const statuses = (batchId: string) => storeEditsRepo.batch(batchId).map((row) => row.status)

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'store-edits-'))
  configureAppPathRuntime({ dataDir: dir })
  sellerInventoryRepo.close()
  const shops = [shop('a'), shop('b', '88')]
  let swaps: BrandSwapRecord[] = []
  const restored: string[] = []
  let sessions = 0
  const sleeps: number[] = []
  const setup = () => setStoreEditsTestDependencies({
    now: () => now,
    sleep: async (ms) => { sleeps.push(ms) },
    shops: async () => shops,
    session: async (_shop, paths, work) => { sessions += 1; return await work({ api: async (input: any) => { assert.ok(paths.includes(input.path), input.path); return await api(input) } } as any) },
    swaps: async () => swaps,
    restoreSwap: async ({ productId }) => { restored.push(productId) },
    checkSwaps: async () => ({ done: 0, waiting: 0 }),
  })
  setup()
  const missing = ['origin', 'company', 'address']
  const row = (productId: string, extra: Fake = {}) => ({ productId, title: `Nhẫn ${productId}`, status: 'live' as const, missing, stock: 1, skus: [], image: { thumb: `t-${productId}`, url: 'u' }, ...extra })
  const seed = (list: any[], shopKey = 'a') => storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey, products: list, now })
  const id = (productId: string, shopKey = 'a') => `tiktok:${shopKey}:${productId}`

  /* 挑出能补的 */
  for (const key of ['1', '2', '3', '4', '5', '6', '7', '8']) server.set(key, product(key))
  server.set('b1', product('b1'))
  seed([...['1', '2', '3', '4', '5', '6', '7', '8'].map((key) => row(key)), row('off', { status: 'off' }), row('rev', { revision: 'review' }), row('dr', { revision: 'draft' }), row('ok', { missing: [] }), row('old', { missing: undefined })])
  seed([row('b1')], 'b')
  const plan = await service.planInfo({ ids: ['1', 'off', 'rev', 'dr', 'ok', 'old', '1'].map((key) => id(key)) })
  assert.deepEqual([plan.ready.map((item) => item.id), plan.skipped, plan.tried], [[id('1')], { notLive: 1, review: 1, draft: 1, complete: 1, unknown: 1 }, false])
  assert.equal((await service.planInfo({ ids: [id('ok')], overwrite: true })).ready.length, 1, '改填错的：已经有资料的也能选')
  await assert.rejects(service.fillInfo({ ids: [id('1')], values: { ...VALUES, address: ' ' } }), /都要填/)

  /* 先补一个：其他资料原样带上，手填的带临时编号 */
  let batch = await service.fillInfo({ ids: [id('1')], values: VALUES })
  assert.equal((await service.planInfo({ ids: [id('1')] })).skipped.busy, 1, '正在改的不会再排一次')
  await service.idle()
  assert.equal(puts().length, 1)
  const sent = puts()[0]
  assert.deepEqual(sent.query, { oec_seller_id: '77', seller_id: '77' })
  assert.deepEqual(Object.keys(sent.body.products_optimized[0]), ['product_id', 'product_properties'], '标题、价格、图片都不发')
  assert.deepEqual(sent.body.products_optimized[0].product_properties.map((item: any) => [item.id, item.values[0].id, item.values[0].name, item.values[0].is_custom]), [['100500', '5', 'Bạc', undefined], ['100149', '1000850', 'Trung Quốc', undefined], ['101489', '2', 'YIWU', true], ['101490', '3', 'Nghĩa Ô', true]])
  assert.deepEqual(statuses(batch.batchId), ['review'])
  assert.equal(storeProductsRepo.get([id('1')])[0].revision, 'review')
  {
    const reads = () => calls.filter((call) => call.path.endsWith('/product/get')).length
    const before = reads()
    assert.equal((await service.check()).waiting, 1)
    assert.equal(reads(), before, '还在审核的：看一遍商品列表就知道，不逐个读详情（读多了要拖滑块）')
  }
  approve('1')
  assert.equal((await service.check()).done, 1)
  assert.deepEqual(statuses(batch.batchId), ['done'])
  assert.deepEqual(storeProductsRepo.get([id('1')])[0].missing, [], '「缺资料」里马上就没有它了')
  assert.equal((await service.planInfo({ ids: [] })).tried, true)
  assert.equal(storeEditsRepo.batch(batch.batchId)[0].error, undefined)

  /* 审核后内容变了要说出来；平台停用的旧产地没了不算变 */
  {
    const saved = storeEditsRepo.batch(batch.batchId)[0], item = server.get('1')!, title = item.product_name
    const again = async () => { storeEditsRepo.save([{ ...saved, status: 'review' }]); assert.equal((await service.check()).done, 1); return storeEditsRepo.batch(batch.batchId)[0] }
    item.product_properties.push({ id: '100336', name: 'Khu vực xuất xứ', values: [{ id: '1001869', name: 'Trung Quốc Đại Lục' }] })
    assert.equal((await again()).error, undefined)
    item.product_properties.pop()
    item.product_name = 'khác'
    const changed = await again()
    assert.equal(changed.status, 'done')
    assert.match(changed.error || '', /和提交前不一样/)
    item.product_name = title
    storeEditsRepo.save([saved])
  }

  /* 已经有一部分的只补缺的；店里已经填好的不提交 */
  mode = 'instant'
  calls.length = 0
  server.get('2')!.product_properties.push(prop('101489', 'ABC'))
  server.get('3')!.product_properties.push(prop('100149', 'Trung Quốc'), prop('101489', 'X'), prop('101490', 'Y'))
  batch = await service.fillInfo({ ids: [id('2'), id('3'), id('b1', 'b')], values: VALUES })
  await service.idle()
  assert.deepEqual(statuses(batch.batchId), ['done', 'done', 'done'])
  assert.deepEqual(puts().map((call) => call.body.products_optimized[0].product_id).sort(), ['2', 'b1'])
  assert.equal(puts().find((call) => call.body.products_optimized[0].product_id === 'b1').query.seller_id, '88')
  assert.ok(JSON.stringify(server.get('2')!.product_properties).includes('ABC'), '原来填的没被盖掉')
  assert.ok(sleeps.every((ms) => ms >= 4000) && sleeps.length === 1, '同一个店中间要隔几秒')

  /* 软件中途关了：已经提交过的不重复提交 */
  calls.length = 0
  const base = storeEditsRepo.batch(batch.batchId)[0]
  const resumed = (productId: string, extra: Fake) => storeEditsRepo.save([{ ...base, id: `r${productId}`, batchId: 'resume', productId, before: undefined, createdAt: now, status: 'running', ...extra } as any])
  resumed('2', { submittedAt: now, values: { ...VALUES, company: 'ABC' } })
  server.get('4')!.audit_status = 1
  resumed('4', { submittedAt: now })
  resumed('5', { status: 'queued' })
  service.resume()
  await service.idle()
  assert.deepEqual(statuses('resume'), ['done', 'review', 'done'])
  assert.deepEqual(puts().map((call) => call.body.products_optimized[0].product_id), ['5'])
  server.get('4')!.audit_status = 3

  /* 提交后没等到回答：看店里收没收下 */
  calls.length = 0
  hook = (input) => {
    if (input.method !== 'PUT') return undefined
    server.get('6')!.product_properties = input.body.products_optimized[0].product_properties
    throw new Error('SELLER_API_HTTP_0')
  }
  batch = await service.fillInfo({ ids: [id('6')], values: VALUES })
  await service.idle()
  assert.deepEqual(statuses(batch.batchId), ['done'], '其实收下了')

  /* 平台拒收：写清原因；商品自己的问题不影响后面的 */
  hook = (input) => (input.method === 'PUT' ? { code: 0, data: { success_count: 0, product_id_to_fail_reason: [{ product_id: input.body.products_optimized[0].product_id, failed_reason: ['thiếu ảnh'] }] } } : undefined)
  server.get('7')!.audit_status = 6
  batch = await service.fillInfo({ ids: [id('7'), id('8')], values: VALUES })
  await service.idle()
  let rows = storeEditsRepo.batch(batch.batchId)
  assert.deepEqual(rows.map((item) => item.status), ['failed', 'failed'])
  assert.match(rows[0].error!, /没提交的修改/)
  assert.match(rows[1].error!, /thiếu ảnh/)
  assert.equal(rows[1].submittedAt, undefined)

  /* 修好后重试 */
  hook = undefined
  server.get('7')!.audit_status = 3
  assert.equal(service.retry(batch.batchId).count, 2)
  await service.idle()
  assert.deepEqual(statuses(batch.batchId), ['done', 'done'])

  /* 没打算改的内容变了：马上停，后面的不动 */
  const more = ['11', '12', '13', '14', '15']
  for (const key of more) server.set(key, product(key))
  seed([...[...server.keys()].filter((key) => key !== 'b1').map((key) => row(key))])
  hook = (input) => { if (input.method === 'PUT') server.get('11')!.skus[0].base_price.sale_price = '1'; return undefined }
  batch = await service.fillInfo({ ids: [id('11'), id('12')], values: VALUES })
  await service.idle()
  rows = storeEditsRepo.batch(batch.batchId)
  assert.deepEqual(rows.map((item) => item.status), ['failed', 'stopped'])
  assert.match(rows[0].error!, /价格/)

  /* 连续三个没改成就停 */
  hook = (input) => (input.method === 'PUT' ? { code: 500, message: 'bad' } : undefined)
  batch = await service.fillInfo({ ids: [id('12'), id('13'), id('14'), id('15')], values: VALUES })
  await service.idle()
  assert.deepEqual(statuses(batch.batchId), ['failed', 'failed', 'failed', 'stopped'])

  /* 登录过期：整家店停下，没动过的写明原因 */
  hook = () => { throw new Error('SELLER_LOGIN_REQUIRED') }
  service.retry(batch.batchId)
  await service.idle()
  rows = storeEditsRepo.batch(batch.batchId)
  assert.ok(rows.every((item) => item.status === 'stopped' && /登录过期/.test(item.error!)), JSON.stringify(rows.map((item) => [item.status, item.error])))

  /* 手动停下 */
  hook = undefined
  service.retry(batch.batchId)
  assert.equal(service.stop(batch.batchId).count, 4)
  await service.idle()
  assert.ok(statuses(batch.batchId).every((status) => status === 'stopped'))

  /* 填错了：重新填一次盖掉，再恢复成原来的 */
  batch = await service.fillInfo({ ids: [id('6')], values: { ...VALUES, company: 'SAI' }, overwrite: true })
  await service.idle()
  assert.ok(JSON.stringify(server.get('6')!.product_properties).includes('SAI'))
  let list = (await service.records()).batches
  assert.equal(list.find((item) => item.id === batch.batchId)!.canRestore, true)
  assert.equal(list.filter((item) => item.canRestore).length, 1, '原来没填的恢复不了：平台不许清空必填资料')
  assert.equal((await service.restore({ batchId: batch.batchId })).done, 1)
  await service.idle()
  assert.ok(!JSON.stringify(server.get('6')!.product_properties).includes('SAI'))
  assert.deepEqual(statuses(batch.batchId), ['restored'])

  /* 可以选的和店里以前填的 */
  const before = sessions
  const choices = await service.infoChoices({ id: id('1') })
  assert.deepEqual(choices.origins, [{ name: 'Trung Quốc', label: '中国' }])
  assert.deepEqual(choices.used[0].values, VALUES)
  await service.infoChoices({ id: id('1') })
  assert.equal(sessions, before + 1, '记住，不用每次连')

  /* 换图前后对比 */
  const swapDay = '2026-12-01'
  assert.deepEqual(effectWindows(swapDay, '2026-12-16'), { before: { from: '2026-11-17', to: '2026-11-30' }, after: { from: '2026-12-02', to: '2026-12-15' }, day: 14 })
  assert.equal(effectWindows(swapDay, '2026-12-02').day, 0, '换图第二天还没有完整的一天')
  assert.equal(effectWindows(swapDay, '2026-12-30', '2026-12-05').day, 3, '中途换回原图的只算到那天')
  const totals = (viewers: number, clickUsers: number, days = 14) => ({ days, viewers, clickUsers, buyers: 1, orders: 1 })
  assert.equal(judgeEffect({ day: 5, before: totals(9000, 90), after: totals(9000, 900) }).state, 'waiting')
  assert.equal(judgeEffect({ day: 14, before: totals(9000, 90, 3), after: totals(9000, 900) }).state, 'nodata')
  assert.equal(judgeEffect({ day: 14, before: totals(100, 1), after: totals(9000, 900) }).state, 'low')
  assert.equal(judgeEffect({ day: 14, before: totals(9000, 270), after: totals(9000, 450) }).verdict, 'up')
  assert.equal(judgeEffect({ day: 14, before: totals(9000, 270), after: totals(9000, 280) }).verdict, 'same', '差一点点不算')
  assert.equal(mergeEffects([judgeEffect({ day: 14, before: totals(200, 6), after: totals(200, 14) }), judgeEffect({ day: 14, before: totals(200, 6), after: totals(200, 14) })])!.verdict, 'up', '单个看人太少，合起来够了')

  for (let at = -14; at <= 14; at += 1) {
    const date = shiftDate(swapDay, at)
    const card = (productId: string, viewers: number, clickUsers: number) => ({ shopKey: 'a', productId, date, name: '', views: viewers, viewers, clicks: clickUsers, clickUsers, cartAdds: 0, cartUsers: 0, buyers: 1, skuOrders: 2, gmv: 0 })
    // 换图当天给一个离谱的数，确认没算进去
    sellerInventoryRepo.replaceProductCardDay('a', date, [card('1', at === 0 ? 99_999 : 100, at > 0 ? 8 : 4), card('2', 1000, 30)], now)
  }
  const at = Date.UTC(2026, 11, 1, 5)
  swaps = [
    { batch: 'sw', shopKey: 'a', productId: '1', name: 'Nhẫn', beforeImage: 'old', afterImage: 'new', status: 'done', at, submittedAt: at, canRestore: true },
    { batch: 'sw', shopKey: 'a', productId: '9', name: 'Lỗi', status: 'failed', at, error: 'x', canRestore: false },
    { batch: '', shopKey: 'a', productId: '3', name: 'Cũ', status: 'review', at: at + 1, submittedAt: at, canRestore: true },
  ]
  list = (await service.records()).batches
  const images = list.filter((item) => item.kind === 'images')
  assert.deepEqual(images.map((item) => item.rows.length), [1, 2], '没有批次的按天和店分开')
  const effect = images[1].rows[0].effect!
  assert.deepEqual([effect.state, effect.verdict, effect.before.viewers, effect.after.clickUsers, effect.before.orders], ['ready', 'up', 1400, 112, 28])
  assert.equal(images[1].rows[1].effect, undefined)
  assert.ok(Math.abs(effect.shopBefore! - 34 / 1100) < 1e-6)
  assert.deepEqual(await service.restore({ batchId: 'sw' }), { done: 1, failed: [] })
  assert.deepEqual(restored, ['1'])

  /* 两处同时改同一个店：排队 */
  const order: string[] = []
  await Promise.all([withShopLock('x', async () => { await new Promise((resolve) => setTimeout(resolve, 20)); order.push('1'); throw new Error('坏了') }).catch(() => undefined), withShopLock('x', async () => { order.push('2') })])
  assert.deepEqual(order, ['1', '2'])

  sellerInventoryRepo.close()
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  console.log('store edits smoke ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
