/** Excel 批量改、删除和恢复商品：店铺是假的，不连商家后台。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as XLSX from 'xlsx'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { sellerInventoryRepo } from '../src/main/modules/seller-inventory/repo'
import { storeEditsRepo } from '../src/main/modules/store-edits/repo'
import { setStoreEditsTestDependencies, storeEditsService as service } from '../src/main/modules/store-edits/service'
import { storeProductsRepo } from '../src/main/modules/store-products/repo'
import { SHEET_HEADERS, sheetNumber } from '../src/shared/storeSheet'

type Fake = Record<string, any>
const NOW = Date.UTC(2026, 11, 16, 8)
const ID = '17355619420636132'
const shop = { shopKey: 'a', platform: 'tiktok', name: '店A', region: 'VN', loginState: 'valid', timezone: 'Asia/Ho_Chi_Minh', state: { shopKey: 'a', sellerId: '77' } } as any
const titleOf = (key: string) => `Nhẫn nữ đính đá lấp lánh phong cách Hàn Quốc ${key}`
const sku = (id: string, price: number, stock: number): Fake => ({ id, seller_sku: '', base_price: { currency: 'VND', sale_price: String(price) }, quantities: [{ warehouse_id: 'w1', available_quantity: stock, total_quantity: stock }], properties: [] })
const goods = new Map<string, Fake>()
let clock = NOW
const calls: Fake[] = []
let hook: ((input: any) => unknown) | undefined

async function api(input: any): Promise<any> {
  calls.push(input)
  const forced = hook?.(input)
  if (forced !== undefined) return forced
  const to = (tail: string) => input.path.endsWith(tail)
  const [first] = input.body?.product_ids || []
  if (to('/products/list')) {
    const gone = input.query.tab_id === '10'
    const rows = [...goods.values()].filter((product) => (product.product_status === 5) === gone && (!input.query.search_content || product.product_id === input.query.search_content))
    return { code: 0, data: { total_product_count: rows.length, products: rows.map((row) => ({ ...structuredClone(row), total_sku_count: row.skus.length, skus: structuredClone(row.skus.slice(0, 1)) })) } }
  }
  if (to('/product/get')) return { code: 0, data: { product: structuredClone(goods.get(input.query.product_id)) } }
  if (to('/price/stocks/update')) {
    for (const change of input.body.price_stocks_edit_data) {
      const item = goods.get(input.body.product_id)!.skus.find((one: Fake) => one.id === change.sku_id)
      if (change.sale_price) item.base_price.sale_price = change.sale_price
      else item.quantities[0].available_quantity += change.quantity_variation
    }
    return { code: 0, stock_edit_failed_skus: [] }
  }
  if (to('/multi_edit')) {
    const [edit] = input.body.products_optimized
    Object.assign(goods.get(edit.product_id)!, { audit_status: 1 })
    return { code: 0, data: {} }
  }
  if (to('/products/delete')) { Object.assign(goods.get(first)!, { product_status: 5, edit_time: { delete_time: NOW / 1000 } }); return { code: 0, data: { failed_product_ids: [] } } }
  if (to('/products/recover')) { goods.get(first)!.product_status = 2; return { code: 0, data: { failed_product_ids: [] } } }
  throw new Error(`unexpected ${input.path}`)
}
const sent = (tail: string) => calls.filter((call) => call.path.endsWith(tail))
const id = (key: string) => `tiktok:a:${ID}${key}`
const rowsOf = (batchId: string) => storeEditsRepo.batch(batchId) as any[]
const recent = () => storeEditsRepo.recent(1)[0] as any[]

/** 当成用户在 Excel 里改：按表头找列 */
function edit(data: Buffer, work: (set: (line: number, column: keyof typeof SHEET_HEADERS.zh, value: unknown) => void, sheet: XLSX.WorkSheet, book: XLSX.WorkBook) => void) {
  const book = XLSX.read(data, { type: 'buffer' })
  const sheet = book.Sheets[book.SheetNames[0]]
  const [headers] = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as string[][]
  work((line, column, value) => XLSX.utils.sheet_add_aoa(sheet, [[value]], { origin: { r: line - 1, c: headers.indexOf(SHEET_HEADERS.zh[column]) } }), sheet, book)
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

async function main() {
  assert.deepEqual([sheetNumber('99.000 ₫', false), sheetNumber('99,000đ', false), sheetNumber(' 1 200 ', false), sheetNumber('1,299.5', true), sheetNumber('12,5', true), sheetNumber('九十九', false), sheetNumber('-5', false)], [99_000, 99_000, 1200, 1299.5, 12.5, undefined, undefined])

  const dir = await mkdtemp(path.join(os.tmpdir(), 'store-sheet-'))
  configureAppPathRuntime({ dataDir: dir })
  sellerInventoryRepo.close()
  setStoreEditsTestDependencies({
    now: () => (clock += 1), sleep: async () => undefined, shops: async () => [shop],
    session: async (_shop, paths, work) => await work({ api: async (input: any) => { assert.ok(paths.includes(input.path), input.path); return await api(input) } } as any),
    swaps: async () => [], restoreSwap: async () => undefined, checkSwaps: async () => ({ done: 0, waiting: 0 }),
  })
  for (const key of ['01', '02', '03', '04', '05', '06']) goods.set(`${ID}${key}`, { product_id: `${ID}${key}`, product_name: titleOf(key), product_status: 4, audit_status: 3, categories: [], images: [], description: '', product_properties: [], skus: key === '01' ? [sku('s01', 99_000, 10), sku('s01b', 120_000, 4)] : [sku(`s${key}`, 99_000, 10)] })
  goods.get(`${ID}06`)!.product_status = 2
  const sync = () => storeProductsRepo.replaceShop({
    platform: 'tiktok', shopKey: 'a', now: NOW,
    products: [...goods.values()].filter((item) => item.product_status !== 5).map((item) => ({
      productId: item.product_id, title: item.product_name, status: item.product_status === 4 ? 'live' : 'off', missing: [], stock: 10, skuCount: item.skus.length, currency: 'VND',
      skus: item.skus.map((one: Fake) => ({ skuId: one.id, code: '', name: `规格 ${one.id}`, price: Number(one.base_price.sale_price), stock: one.quantities[0].available_quantity, ...(one.id === 's03' ? { promo: 80_000 } : {}) })),
    })) as any,
  })
  sync()
  const all = ['01', '02', '03', '04', '05', '06'].map(id)

  /* 导出：编号是文字，19 位不丢 */
  const { data, count } = await service.sheet({ ids: all })
  assert.equal(count, 6)
  const opened = XLSX.read(data, { type: 'buffer' })
  const table = XLSX.utils.sheet_to_json(opened.Sheets[opened.SheetNames[0]], { header: 1 }) as unknown[][]
  assert.equal(table.length, 8)
  assert.deepEqual([table[1][12], table[2][13], table[1][5], table[1][7]], [`${ID}01`, 's01b', 99_000, 10])
  assert.equal(opened.Workbook?.Sheets?.[1].Hidden, 1)
  await assert.rejects(service.sheet({ ids: [] }), /没有能导出/)

  /* 没改就导回来；不是从这里导出的；少了编号列 */
  assert.deepEqual(await service.planSheet({ file: 'a.xlsx', data }), { file: 'a.xlsx', tried: true, problems: [], skipped: [], items: [] })
  const other = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(other, XLSX.utils.aoa_to_sheet([['x']]), 'x')
  await assert.rejects(service.planSheet({ file: 'b.xlsx', data: XLSX.write(other, { type: 'buffer', bookType: 'xlsx' }) }), /不是从这里导出/)
  await assert.rejects(service.planSheet({ file: 'b.xlsx', data: edit(data, (set) => set(1, 'skuId', '别的')) }), /规格编号/)

  /* 期间库存卖掉了几件：没改过的格子不算改动 */
  goods.get(`${ID}02`)!.skus[0].quantities[0].available_quantity = 3
  sync()
  assert.equal((await service.planSheet({ file: 'a.xlsx', data })).items.length, 0)

  /* 改一批，也填错一批。第 2、3 行是 01 的两个规格，往后一行一个 */
  const plan = await service.planSheet({ file: 'a.xlsx', data: edit(data, (set) => {
    set(2, 'price', '89.000 ₫'); set(2, 'stock', 20); set(3, 'price', 50_000); set(2, 'title', `  ${titleOf('01')}  mới `)
    set(4, 'stock', 8)
    set(5, 'price', 79_000)
    set(6, 'price', 88); set(6, 'stock', 1.5); set(6, 'title', 'ngắn')
    set(7, 'productId', '1.73556E+18')
    set(8, 'price', 90_000)
    set(9, 'title', '下面没填的空行')
  }) })
  assert.deepEqual(plan.items.map(({ id: key, newTitle, price, stock }) => ({ key, newTitle, price: price.map((one) => [one.skuId, one.from, one.to, one.big]), stock: stock.map((one) => [one.from, one.to]) })), [
    { key: id('01'), newTitle: `${titleOf('01')} mới`, price: [['s01', 99_000, 89_000, undefined], ['s01b', 120_000, 50_000, true]], stock: [[10, 20]] },
    { key: id('02'), newTitle: undefined, price: [], stock: [[3, 8]] },
  ], '库存从店里现在的 3 开始，不是导出时的 10')
  assert.deepEqual(plan.problems.map(({ line, kind, value }) => [line, kind, value]), [[5, 'promo', '79000'], [6, 'title', undefined], [6, 'small', '88'], [6, 'stock', '1.5'], [7, 'row', undefined], [9, 'row', undefined]])
  assert.deepEqual([plan.skipped, plan.tried], [[{ kind: 'price', reason: 'notLive', count: 1 }], false])

  /* 一个规格填错，整个商品的价格都不改；两行标题不一样也不改 */
  const half = await service.planSheet({ file: 'a.xlsx', data: edit(data, (set) => { set(2, 'price', 89_000); set(3, 'price', '贵一点'); set(2, 'title', `${titleOf('01')} A`); set(3, 'title', `${titleOf('01')} B`) }) })
  assert.deepEqual([half.items, half.problems.map((item) => item.kind)], [[], ['price', 'twice']])
  // 列换了顺序、上面插了一行、删掉几行，照样认得
  const moved = edit(data, (_set, sheet, book) => {
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as unknown[][]
    const next = [['给小王改'], ...rows.filter((_, index) => index !== 2).map((row) => [...row].reverse())]
    next[2][next[1].indexOf(SHEET_HEADERS.zh.stock)] = 7
    book.Sheets[book.SheetNames[0]] = XLSX.utils.aoa_to_sheet(next)
  })
  assert.deepEqual((await service.planSheet({ file: 'a.xlsx', data: moved })).items.map((item) => [item.id, item.stock[0].to]), [[id('01'), 7]])

  /* 提交：价格、库存、标题各一批，标题最后 */
  calls.length = 0
  const applied = await service.applySheet({ items: plan.items })
  assert.equal(applied.count, 2)
  assert.equal((await service.planChange({ ids: [id('01')], kind: 'price' })).skipped.busy, 1)
  await service.idle()
  assert.deepEqual(storeEditsRepo.recent(5).map((batch) => [batch[0].kind, batch.map((row) => row.status).join()]).sort(), [['price', 'done'], ['stock', 'done,done'], ['title', 'review']])
  const order = calls.filter((call) => call.body).map((call) => (call.path.endsWith('multi_edit') ? 'title' : call.body.price_stocks_edit_data[0].sale_price ? 'price' : 'stock'))
  assert.deepEqual(order, ['price', 'stock', 'stock', 'title'])
  assert.equal(goods.get(`${ID}02`)!.skus[0].quantities[0].available_quantity, 8)
  await assert.rejects(service.applySheet({ items: [] }), /没有要改的/)

  /* 删除：草稿和有修改没完成的不删 */
  const removal = await service.planChange({ ids: [id('01'), id('03'), id('06')], kind: 'remove' })
  assert.deepEqual([removal.ready.map((row) => row.id), removal.skipped], [[id('03'), id('06')], { review: 1 }])
  calls.length = 0
  let batch = await service.remove({ ids: [id('03'), id('06')] })
  await service.idle()
  assert.deepEqual(rowsOf(batch.batchId).map((row) => [row.status, row.to]), [['done', 'gone'], ['done', 'gone']])
  assert.deepEqual(sent('/delete').map((call) => call.body), [{ product_ids: [`${ID}03`], is_delete_draft: false }, { product_ids: [`${ID}06`], is_delete_draft: false }])
  assert.equal(storeProductsRepo.get([id('03')]).length, 0, '本机也不再列出来')

  /* 已删除的列表、恢复 */
  assert.deepEqual((await service.removed({ shopKey: 'a' })).map((row) => [row.productId, row.at]), [[`${ID}03`, NOW], [`${ID}06`, NOW]])
  await service.restore({ batchId: batch.batchId, productId: `${ID}03` })
  await service.idle()
  assert.deepEqual([storeProductsRepo.get([id('03')])[0]?.status, rowsOf(batch.batchId).map((row) => row.status)], ['off', ['restored', 'done']])
  assert.equal((await service.records()).batches[0].place, 'back')
  assert.equal((await service.records()).batches[0].canRestore, false, '恢复回来的不给一键再删')
  batch = await service.bringBack({ shopKey: 'a', items: [{ productId: `${ID}06`, title: 'x', thumb: '' }] })
  await service.idle()
  assert.deepEqual([rowsOf(batch.batchId)[0].status, goods.get(`${ID}06`)!.product_status, sent('/recover').length], ['done', 2, 2])

  /* 刚删掉的几秒还在平时的列表里（状态已经是 5），算删好了；恢复要过一会儿才显示，等得到 */
  const slow = goods.get(`${ID}06`)!
  hook = (input) => (input.path.endsWith('/products/list') && input.query.tab_id === '1' && slow.product_status === 5 ? { code: 0, data: { total_product_count: 1, products: [{ ...structuredClone(slow), total_sku_count: 1 }] } } : undefined)
  batch = await service.remove({ ids: [id('06')] })
  await service.idle()
  assert.deepEqual([rowsOf(batch.batchId)[0].status, storeProductsRepo.get([id('06')]).length], ['done', 0])
  let reads = 0
  let asked = false
  hook = (input) => {
    if (input.path.endsWith('/recover')) { asked = true; return { code: 0, data: {} } }
    if (asked && input.path.endsWith('/products/list') && (reads += 1) > 12) slow.product_status = 2
    return undefined
  }
  batch = await service.bringBack({ shopKey: 'a', items: [{ productId: `${ID}06`, title: 'x', thumb: '' }] })
  await service.idle()
  assert.deepEqual([rowsOf(batch.batchId)[0].status, storeProductsRepo.get([id('06')])[0]?.status, reads > 12], ['done', 'off', true])

  /* 平台不让删；没等到回答但其实删了；已经没有了 */
  hook = (input) => (input.path.endsWith('/delete') ? { code: 0, data: { failed_product_ids: [`${ID}04`] } } : undefined)
  await service.remove({ ids: [id('04')] })
  await service.idle()
  assert.match(recent()[0].error, /平台不让删除/)
  assert.equal(storeProductsRepo.get([id('04')]).length, 1)
  hook = (input) => {
    if (!input.path.endsWith('/delete')) return undefined
    goods.get(input.body.product_ids[0])!.product_status = 5
    throw new Error('SELLER_API_HTTP_-1')
  }
  batch = await service.remove({ ids: [id('04')] })
  await service.idle()
  assert.equal(rowsOf(batch.batchId)[0].status, 'done')
  hook = undefined
  goods.delete(`${ID}05`)
  batch = await service.remove({ ids: [id('05')] })
  await service.idle()
  assert.match(rowsOf(batch.batchId)[0].error, /找不到/)

  sellerInventoryRepo.close()
  await rm(dir, { recursive: true, force: true })
  console.log('store-sheet smoke ok')
}
void main().catch((error) => { console.error(error); process.exit(1) })
