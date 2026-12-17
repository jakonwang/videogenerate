/** 批量改标题、改详情：算新内容、提交、审核、恢复、AI 重写。店铺是假的，不连商家后台。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { sellerInventoryRepo } from '../src/main/modules/seller-inventory/repo'
import { storeEditsRepo } from '../src/main/modules/store-edits/repo'
import { setStoreEditsTestDependencies, storeEditsService as service } from '../src/main/modules/store-edits/service'
import { storeProductsRepo } from '../src/main/modules/store-products/repo'
import { applyDetailRule, EMPTY_DETAIL_RULE, readDetailText, refreshDetailImages, writeDetailText } from '../src/shared/storeDetails'
import { applyTitleRule, EMPTY_TITLE_RULE, losesCode, parseTitleRewrite, splitTitle, titleProblem } from '../src/shared/storeTitles'

type Fake = Record<string, any>
const HTML = '<h2><strong>Thông tin:</strong></h2><ul><li><strong>Màu sắc:</strong> bạc &amp; vàng</li><li>Nhẹ</li></ul><img src="https://a/1?sig=0" width="800"><p>Cảm ơn</p><img src="https://a/2?sig=0" width="800">'

function words() {
  const rule = (part: Partial<typeof EMPTY_TITLE_RULE>) => ({ ...EMPTY_TITLE_RULE, ...part })
  const title = '#49 Bông Tai Nơ Bạc 925  Đính Đá A-286'
  assert.deepEqual(splitTitle(title), { number: '#49', body: 'Bông Tai Nơ Bạc 925 Đính Đá', code: 'A-286' })
  assert.equal(applyTitleRule(title, rule({ strip: true })), 'Bông Tai Nơ Bạc 925 Đính Đá A-286')
  assert.equal(applyTitleRule(title, rule({ find: 'Bạc 925' })), '#49 Bông Tai Nơ Đính Đá A-286', '删掉后不留两个空格')
  assert.equal(applyTitleRule(title, rule({ prefix: 'Mới', suffix: 'Quà Tặng' })), 'Mới #49 Bông Tai Nơ Bạc 925 Đính Đá Quà Tặng A-286', '款号还在最后')
  assert.equal(applyTitleRule('Nhẫn 925 nữ', rule({ strip: true })), 'Nhẫn 925 nữ')
  assert.deepEqual([titleProblem('Ngắn', 'VN'), titleProblem('a'.repeat(256), 'VN'), titleProblem(`${'a'.repeat(30)} 耳环`, 'VN'), titleProblem(title, 'VN')], ['short', 'long', 'chinese', undefined])
  assert.deepEqual([losesCode(title, 'Bông Tai'), losesCode(title, 'Khác A-286')], ['A-286', ''])
  assert.deepEqual(parseTitleRewrite('```json\n{"items":[{"n":2,"title":"B","zh":"乙"}]}\n```', 2), [undefined, { title: 'B', zh: '乙' }], '少了的留空，不错位')

  const read = readDetailText(HTML)!
  assert.equal(read.text, 'Thông tin:\n• Màu sắc: bạc & vàng\n• Nhẹ\nCảm ơn')
  assert.equal(read.images.length, 2)
  assert.equal(writeDetailText(HTML, read.text), HTML, '没改就一字不差')
  assert.equal(writeDetailText(HTML, read.text.replace('bạc & vàng', 'bạc < vàng')), HTML.replace('bạc &amp; vàng', 'bạc &lt; vàng'), '加粗、列表和图片位置都不变')
  assert.equal(writeDetailText(HTML, 'Thông tin:\n• Màu sắc: bạc & vàng\n• Nhẹ\n• Mới\nCảm ơn').match(/<img/g)!.length, 2)
  assert.match(writeDetailText(HTML, 'Một\n• Hai'), /^<p>Một<\/p><ul><li>Hai<\/li><\/ul><img.*<img/, '全部重写，图片一张不少')
  assert.equal(writeDetailText('<img src="a"><img src="b">', 'Chào'), '<p>Chào</p><img src="a"><img src="b">', '只有图片的，文字放上面')
  assert.equal(writeDetailText('<p>Chào</p><img src="a"><img src="b">', ''), '<img src="a"><img src="b">')
  for (const html of ['<table><tr><td>x</td></tr></table>', '<ul><li>a<ul><li>b</li></ul></li></ul>', '<p><strong>a<img src="x">b</strong></p>', '<p>a']) assert.equal(readDetailText(html), null, html)
  assert.equal(refreshDetailImages('<p>x</p><img src="old">', ['<img src="new">']), '<p>x</p><img src="new">')
  assert.equal(refreshDetailImages('<img src="old">', []), null)
  assert.equal(applyDetailRule('Một bạc\n• Hai', { ...EMPTY_DETAIL_RULE, find: ' bạc', bottom: '- Ba' }), 'Một\n• Hai\n• Ba')
}

async function main() {
  words()
  const dir = await mkdtemp(path.join(os.tmpdir(), 'store-texts-'))
  configureAppPathRuntime({ dataDir: dir })
  sellerInventoryRepo.close()
  let now = Date.UTC(2026, 11, 16, 8)
  const goods = new Map<string, Fake>()
  const title = (key: string) => `#4${key} Bông Tai Nơ Đính Đá Lấp Lánh A-28${key}`
  for (const key of ['1', '2', '3', '4']) goods.set(key, { product_id: key, product_name: title(key), product_status: 4, audit_status: 3, images: [{ uri: 'i' }], description: HTML, skus: [{ id: `s${key}`, base_price: { currency: 'VND', sale_price: '99000' }, quantities: [], properties: [] }], product_properties: [{ id: '1', name: 'Kiểu', values: [{ id: '2', name: 'Nơ' }] }] })
  const puts: Fake[] = []
  let reads = 0
  let instant = false
  let hook: ((input: any) => unknown) | undefined
  const api = async (input: any): Promise<any> => {
    const forced = hook?.(input)
    if (forced !== undefined) return forced
    if (input.path.endsWith('/product/get')) {
      const product = structuredClone(goods.get(input.query.product_id))!
      product.description = product.description.replace(/sig=\w+/g, `sig=${++reads}`)
      return { code: 0, data: { product } }
    }
    if (input.path.endsWith('/products/list')) {
      const { images: _i, description: _d, ...row } = structuredClone(goods.get(input.query.search_content))!
      return { code: 0, data: { total_product_count: 1, products: [{ ...row, total_sku_count: 1 }] } }
    }
    if (input.method === 'PUT') {
      const { product_id, original_product_name, ...change } = input.body.products_optimized[0]
      const product = goods.get(product_id)!
      if (original_product_name) assert.equal(original_product_name, product.product_name)
      puts.push(change)
      if (instant) Object.assign(product, change)
      else Object.assign(product, { pending: change, audit_status: 1 })
      return { code: 0, data: { success_count: 1 } }
    }
    throw new Error(`unexpected ${input.path}`)
  }
  const approve = (key: string) => { const product = goods.get(key)!; Object.assign(product, product.pending, { audit_status: 3 }) }
  const prompts: string[] = []
  let answer: (prompt: string) => string = () => ''
  setStoreEditsTestDependencies({
    now: () => now, sleep: async () => undefined,
    shops: async () => [{ shopKey: 'a', platform: 'tiktok', name: '店a', region: 'VN', loginState: 'valid', timezone: 'Asia/Ho_Chi_Minh', state: { shopKey: 'a', sellerId: '77' } }] as any,
    session: async (_shop, paths, work) => await work({ api: async (input: any) => { assert.ok(paths.includes(input.path)); return await api(input) } } as any),
    chat: async ({ prompt }) => { prompts.push(prompt); return answer(prompt) }, brandWords: async () => ({ avoid: ['cấm'] }),
    swaps: async () => [], restoreSwap: async () => undefined, checkSwaps: async () => ({ done: 0, waiting: 0 }),
  })
  const id = (key: string) => `tiktok:a:${key}`
  const local = (key: string, extra: Fake = {}) => ({ productId: key, title: title(key), status: 'live', missing: [], stock: 1, skuCount: 1, currency: 'VND', skus: [{ skuId: `s${key}`, code: '', name: '', price: 99_000, stock: 1 }], ...extra })
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 'a', now, products: [...['1', '2', '3', '4'].map((key) => local(key)), local('lack', { missing: ['origin'] }), local('off', { status: 'off' }), ...Array.from({ length: 20 }, (_, n) => local(`x${n}`))] as any })
  const rows = (batchId: string) => storeEditsRepo.batch(batchId) as any[]
  const product = (key: string) => storeProductsRepo.get([id(key)])[0]
  const change = (key: string, to: string, from = title(key)) => service.changeTitles({ items: [{ id: id(key), from, to }] })

  /* 改标题 */
  const plan = await service.planChange({ ids: ['1', 'lack', 'off'].map(id), kind: 'title' })
  assert.deepEqual([plan.ready.map((row) => [row.id, row.region]), plan.skipped], [[[id('1'), 'VN']], { info: 1, notLive: 1 }])
  await assert.rejects(change('1', 'Ngắn'), /25/)
  await assert.rejects(change('1', title('1')), /没有要改的/)
  const fresh = 'Bông Tai Nơ Phong Cách Hàn Quốc Cho Nữ A-281'
  let batch = await change('1', fresh)
  await service.idle()
  assert.equal(rows(batch.batchId)[0].status, 'review', rows(batch.batchId)[0].error)
  assert.deepEqual(puts, [{ product_name: fresh }], '只带标题')
  assert.deepEqual([product('1').title, product('1').revision], [title('1'), 'review'], '没过审，买家看到的还是原来的')
  assert.equal((await service.records()).batches[0].canRestore, false, '审核中不能恢复')
  assert.deepEqual(await service.check(), { done: 0, waiting: 1, errors: [], verify: [] })
  approve('1')
  assert.equal((await service.check()).done, 1)
  const version = storeProductsRepo.version()
  assert.deepEqual([product('1').title, product('1').revision], [fresh, undefined])
  const record = (await service.records()).batches[0]
  assert.deepEqual([record.kind, record.canRestore, record.rows[0].titles], ['title', true, { from: title('1'), to: fresh }])

  /* 恢复，平台马上生效 */
  instant = true
  await service.restore({ batchId: batch.batchId })
  await service.idle()
  assert.deepEqual([goods.get('1')!.product_name, product('1').title, storeProductsRepo.version() > version], [title('1'), title('1'), true])
  instant = false

  /* 店里已经变了，不覆盖 */
  goods.get('2')!.product_name = 'Đã sửa ở nơi khác rồi nhé các bạn'
  batch = await change('2', fresh.replace('281', '282'))
  await service.idle()
  assert.match(rows(batch.batchId)[0].error, /不一样/)
  /* 没等到回答，也没进审核：算没改成，可以重试 */
  hook = (input) => { if (input.method === 'PUT') throw new Error('SELLER_API_HTTP_0'); return undefined }
  batch = await change('3', fresh.replace('281', '283'))
  await service.idle()
  assert.deepEqual([rows(batch.batchId)[0].status, rows(batch.batchId)[0].submittedAt], ['failed', undefined])
  hook = undefined
  /* 收下了但没采用 */
  await service.retry(batch.batchId)
  await service.idle()
  goods.get('3')!.audit_status = 3
  assert.equal((await service.check()).waiting, 1, '刚提交的先等等')
  now += 2 * 3600_000
  await service.check()
  assert.match(rows(batch.batchId)[0].error, /没有采用新标题/)

  /* AI 写标题：编号和款号不给它，写完接回去；有违禁词重写一次 */
  answer = () => JSON.stringify({ items: [{ n: 1, title: prompts.length === 1 ? 'Bông tai chữa bệnh tốt nhất' : 'Bông tai nơ xinh', zh: '蝴蝶结耳环' }] })
  const ideas = await service.rewriteTitles({ ids: [id('1')], want: 'quà tặng' })
  assert.deepEqual(ideas, [{ id: id('1'), title: `#41 ${prompts.length === 1 ? 'Bông tai chữa bệnh tốt nhất' : 'Bông tai nơ xinh'} A-281`, zh: '蝴蝶结耳环' }])
  assert.ok(!prompts[0].includes('A-281') && prompts[0].includes('quà tặng') && prompts[0].includes('cấm'))

  /* 改详情 */
  assert.equal((await service.planChange({ ids: Array.from({ length: 20 }, (_, n) => id(`x${n}`)).concat(id('1')), kind: 'detail' })).skipped.tooMany, 1)
  const [detail] = await service.readDetails([id('4')])
  assert.deepEqual([detail.text.split('\n').length, detail.images, detail.error], [4, 2, undefined])
  answer = () => JSON.stringify({ items: [{ n: 1, lines: ['Bông tai nơ', '- Nhẹ nhàng'], zh: '耳环' }] })
  prompts.length = 0
  assert.deepEqual(await service.rewriteDetails({ ids: [id('4')] }), [{ id: id('4'), text: 'Bông tai nơ\n• Nhẹ nhàng', zh: '耳环' }])
  assert.ok(prompts[0].includes('Kiểu: Nơ'))
  puts.length = 0
  await assert.rejects(service.changeDetails({ items: [{ id: id('4'), from: detail.html, text: detail.text }] }), /没有要改的/)
  await assert.rejects(service.changeDetails({ items: [{ id: id('4'), from: '<p>x</p>', text: '' }] }), /不能是空的/)
  batch = await service.changeDetails({ items: [{ id: id('4'), from: detail.html, text: detail.text.replace('Nhẹ', 'Rất nhẹ') }] })
  await service.idle()
  assert.equal(rows(batch.batchId)[0].status, 'review', rows(batch.batchId)[0].error)
  assert.deepEqual(Object.keys(puts[0]), ['description'], '只带详情')
  assert.equal(puts[0].description.replace(/sig=\d+/g, 'sig=0'), HTML.replace('Nhẹ', 'Rất nhẹ'))
  assert.notEqual(puts[0].description, rows(batch.batchId)[0].to, '图片地址用提交时店里的')
  approve('4')
  assert.equal((await service.check()).done, 1)
  assert.match((await service.records()).batches.find((item) => item.id === batch.batchId)!.rows[0].texts!.to, /Rất nhẹ/)
  instant = true
  await service.restore({ batchId: batch.batchId })
  await service.idle()
  assert.equal(goods.get('4')!.description.replace(/sig=\d+/g, 'sig=0'), HTML)

  /* 别的内容变了就停下 */
  hook = (input) => { if (input.method === 'PUT') goods.get('4')!.product_name = 'Khác'; return undefined }
  batch = await service.changeDetails({ items: [{ id: id('4'), from: HTML, text: 'Mới' }] })
  await service.idle()
  assert.match(rows(batch.batchId)[0].error, /马上到商家后台看/)
  hook = undefined
  /* 详情在预览后被改过 */
  batch = await service.changeDetails({ items: [{ id: id('4'), from: HTML, text: 'Mới hơn' }] })
  await service.idle()
  assert.match(rows(batch.batchId)[0].error, /和预览时不一样/)

  sellerInventoryRepo.close()
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  console.log('store texts smoke ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
