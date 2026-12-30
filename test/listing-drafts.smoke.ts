import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { listingChecklist, listingPrice, listingSkuCode, listingSkuLabel, normalize1688Detail, parse1688Links, parse1688OfferId, parseListingCopy } from '../src/shared/listingDraft'
import { SHOP_MARKETS, marketPrice, parseMarketPrice } from '../src/shared/shopMarket'
import { normalizeJustoneSettings } from '../src/shared/justone'

const DETAIL = {
  item_id: 7128843306521,
  title: '韩版小方包女2024新款百搭斜挎包',
  main_imgs: ['//cbu01.alicdn.com/a.jpg', 'http://cbu01.alicdn.com/b.jpg', '//cbu01.alicdn.com/a.jpg'],
  price_info: { price: '28.50', price_min: '28.50', price_max: '30.00' },
  moq: 2,
  product_props: [{ 材质: 'PU' }, { 风格: '韩版' }],
  sku_props: [{ pid: '0', prop_name: '颜色', values: [{ vid: '0', name: '黑色', imageUrl: '//cbu01.alicdn.com/k.jpg' }, { vid: '1', name: '酒红', imageUrl: '' }] }],
  skus: [
    { skuid: 's1', sale_price: '28.50', stock: 999, props_ids: '0:0', props_names: '颜色:黑色', package_info: { weight: 450, length: 22, width: 8, height: 15 } },
    { skuid: 's2', sale_price: '30.00', stock: 10, props_ids: 'x', props_names: '颜色:酒红' },
  ],
  shop_info: { shop_name: '义乌某厂' },
}

async function main() {
  // ---- 纯函数
  assert.equal(parse1688OfferId('https://detail.1688.com/offer/7128843306521.html?spm=a'), '7128843306521')
  assert.equal(parse1688OfferId('https://m.1688.com/offer/6894410273385.html'), '6894410273385')
  assert.equal(parse1688OfferId('https://air.1688.com/app/x.html?offerId=7302196654018'), '7302196654018')
  assert.equal(parse1688OfferId('https://taobao.com/item/123456789'), '')
  const links = parse1688Links('https://detail.1688.com/offer/7128843306521.html\n7128843306521\nhello\nhttps://taobao.com/item/1\n6894410273385')
  assert.deepEqual(links.ok.map((item) => item.offerId), ['7128843306521', '6894410273385'])
  assert.deepEqual(links.bad, ['https://taobao.com/item/1'], 'plain words are ignored, non-1688 links are flagged')

  const collected = normalize1688Detail(DETAIL, { detail_imgs: ['//img/d1.jpg'] })
  assert.deepEqual(collected.mainImages, ['https://cbu01.alicdn.com/a.jpg', 'https://cbu01.alicdn.com/b.jpg'])
  assert.deepEqual(collected.skus.map((sku) => sku.valueIds), [['0'], ['1']])
  assert.equal(collected.skus[1].costCny, 30)
  assert.deepEqual(collected.logistics, { weightKg: 0.45, lengthCm: 22, widthCm: 8, heightCm: 15 })
  assert.deepEqual(collected.props, [{ name: '材质', value: 'PU' }, { name: '风格', value: '韩版' }])
  assert.equal(collected.detailImages[0], 'https://img/d1.jpg')
  assert.throws(() => normalize1688Detail(null), /没找到/)

  assert.equal(listingPrice(28.5, SHOP_MARKETS.VN.pricing), 275000) // 28.5×3500×2.6+15000 = 274350 → 275000
  assert.equal(listingPrice(0, SHOP_MARKETS.VN.pricing), 0)
  // 泰铢、林吉特有小数，取整不能带出浮点尾巴
  assert.equal(listingPrice(28.5, SHOP_MARKETS.TH.pricing), 376) // 28.5×4.8×2.6+20 = 375.68
  assert.equal(listingPrice(28.5, SHOP_MARKETS.MY.pricing), 49.3)
  assert.deepEqual([parseMarketPrice('199.000 ₫', 'VN'), parseMarketPrice('199,000', 'ID'), parseMarketPrice('1,299.50', 'TH'), parseMarketPrice('฿199', 'TH'), parseMarketPrice('', 'TH')], [199000, 199000, 1299.5, 199, 0])
  assert.deepEqual([marketPrice(199000, 'VN'), marketPrice(1299.5, 'TH')], ['₫199.000', '฿1,299.5'])
  assert.equal(listingSkuCode('a 152', 0), 'A-152-01')
  assert.deepEqual(parseListingCopy('```json\n{"titles":["Túi  đeo chéo"],"titlesZh":["女士斜挎包"],"description":"• x","options":{"颜色":"Màu"},"values":{"黑色":"Đen"}}\n```'), { titles: ['Túi đeo chéo'], titlesZh: ['女士斜挎包'], description: '• x', options: { 颜色: 'Màu' }, values: { 黑色: 'Đen' } })
  assert.throws(() => parseListingCopy('no'), /格式/)

  // 后台存过的接口表会补上新增的默认接口
  const saved = normalizeJustoneSettings({ endpoints: [{ path: '/api/1688/get-item-detail/v2', enabled: false }] })
  assert.equal(saved.endpoints.find((item) => item.path === '/api/1688/get-item-detail/v2')?.enabled, false)
  assert.ok(saved.endpoints.some((item) => item.path === '/api/1688/get-item-description-images/v1'))

  // ---- 流水线
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-listing-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const { listingDraftsService, setListingDraftsTestDependencies } = await import('../src/main/modules/listing-drafts/service')
    const calls: string[] = []
    const published: string[] = []
    const linked: string[] = []
    let chatFails = true
    const thaiPrompts: string[] = []
    const shops = [{ shopKey: 'vn1', name: 'LUNA VN', region: 'VN', loggedIn: true }, { shopKey: 'th1', name: 'Lumi TH', region: 'TH', loggedIn: true }]
    setListingDraftsTestDependencies({
      justone: async (input) => {
        calls.push(input.path)
        return { data: input.path.includes('description') ? { detail_imgs: [] } : DETAIL }
      },
      download: async () => ({ buffer: Buffer.alloc(1000, 1), ext: '.jpg' }),
      credentials: async () => ({}),
      chat: async ({ prompt }: any) => {
        if (/TikTok Shop Thailand/.test(prompt)) {
          thaiPrompts.push(prompt)
          return { content: JSON.stringify({ titles: ['กระเป๋าสะพายข้างผู้หญิง มินิ สไตล์เกาหลี ใช้ได้ทุกวัน'], description: '• หนัง PU นุ่ม เช็ดทำความสะอาดง่าย\n• ขนาดกะทัดรัด', options: { 颜色: 'สี' }, values: { 黑色: 'ดำ', 酒红: 'แดงไวน์' } }) }
        }
        if (chatFails) {
          chatFails = false
          throw new Error('AI 忙')
        }
        return { content: JSON.stringify({ titles: ['Túi đeo chéo nữ mini da PU phong cách Hàn Quốc', 'Túi xách nữ đeo chéo', 'Túi'], description: '• Chất liệu da PU mềm, dễ lau chùi\n• Nhỏ gọn', options: { 颜色: 'Màu' }, values: { 黑色: 'Đen', 酒红: 'Đỏ rượu' } }) }
      },
      upsertProduct: async () => ({ id: 'p1' }),
      linkTiktokProduct: async (productId, id) => void linked.push(`${productId}:${id}`),
      brand: async () => ({ name: 'LUNA' }),
      shops: async () => shops,
      publish: async ({ draft, shop, onStep, productId, mode }) => {
        await onStep('create')
        if (mode === 'live') await onStep('submit')
        published.push(`${draft.id}@${shop.shopKey}:${mode}:${productId || ''}`)
        return { tiktokProductId: '1729000001' }
      },
      sleep: async () => undefined,
      random: () => 0,
    })

    await assert.rejects(listingDraftsService.create({ links: 'https://taobao.com/item/1' }), /不是 1688/)
    const { drafts, skipped } = await listingDraftsService.create({ links: 'https://detail.1688.com/offer/7128843306521.html\nhttps://foo.com/x' })
    assert.deepEqual(skipped, ['https://foo.com/x'])
    await listingDraftsService.idle()
    let draft = (await listingDraftsService.get(drafts[0].id))!
    assert.equal(draft.stages.collect.status, 'done')
    assert.equal(draft.stages.copy.status, 'failed')
    assert.match(draft.stages.copy.error || '', /AI 忙/)
    assert.equal(draft.images.length, 2)
    assert.ok(existsSync(draft.images[0].path))
    assert.equal(draft.skuProps[0].values[0].image ? existsSync(draft.skuProps[0].values[0].image) : false, true)
    assert.equal(draft.skuProps[0].values[1].image, undefined)
    assert.deepEqual(draft.skus.map((sku) => [sku.price, sku.stock, sku.sellerSku]), [[275000, 100, '7128843306521-01'], [288000, 100, '7128843306521-02']])
    assert.equal(draft.productId, 'p1')
    assert.equal(draft.status, 'failed')

    draft = (await listingDraftsService.retry({ id: draft.id, stage: 'copy' }))!
    await listingDraftsService.idle()
    draft = (await listingDraftsService.get(draft.id))!
    assert.equal(draft.title, 'Túi đeo chéo nữ mini da PU phong cách Hàn Quốc')
    assert.equal(listingSkuLabel(draft, draft.skus[1]), 'Đỏ rượu')
    assert.equal(draft.brand, 'LUNA')
    assert.equal(draft.status, 'incomplete')
    assert.deepEqual(listingChecklist(draft).filter((check) => !check.ok).map((check) => check.key), ['category'])

    // 编辑：不认识的图片路径不收，价格取整
    draft = (await listingDraftsService.update({
      id: draft.id,
      patch: {
        description: '• Chất liệu da PU mềm, chống thấm nhẹ, dễ lau chùi\n• Ngăn chính rộng',
        category: { id: '605268', path: ['Phụ kiện', 'Túi đeo chéo'] },
        images: [...draft.images.reverse(), { path: 'C:/evil.jpg', original: 'C:/evil.jpg', origin: 'upload' }],
        skus: draft.skus.map((sku, index) => ({ ...sku, price: 199000.4, enabled: index === 0 })),
      },
    }))!
    assert.equal(draft.images.length, 2)
    assert.equal(draft.skus[0].price, 199000)
    assert.equal(draft.skus[1].enabled, false)
    assert.equal(draft.status, 'ready')

    // 重算价格
    draft = (await listingDraftsService.reprice({ id: draft.id, pricing: { markup: 2 } }))!
    assert.equal(draft.skus[0].price, Math.ceil((28.5 * 3500 * 2 + 15000) / 1000) * 1000)
    assert.equal((await listingDraftsService.settings()).options.pricing.markup, 2)

    // 发布：越南的草稿只能发越南店，发完写回商品库
    await assert.rejects(listingDraftsService.publish({ ids: [draft.id], shopKeys: ['th1'] }), /越南/)
    await listingDraftsService.publish({ ids: [draft.id], shopKeys: ['vn1'], gapMinutes: [0, 0] })
    await listingDraftsService.idle()
    draft = (await listingDraftsService.get(draft.id))!
    assert.deepEqual(published, [`${draft.id}@vn1:draft:`])
    assert.deepEqual(linked, ['p1:1729000001'])
    assert.equal(draft.publishes[0].status, 'done')
    assert.equal(draft.publishes[0].tiktokProductId, '1729000001')
    assert.equal(draft.status, 'published')
    // 已经发过的同一个店不重复排队
    await listingDraftsService.publish({ ids: [draft.id], shopKeys: ['vn1'] })
    await listingDraftsService.idle()
    assert.equal(published.length, 1)
    // 草稿可以再「直接上架」：改同一个商品 id，然后提交；提交过的不再重复
    await listingDraftsService.publish({ ids: [draft.id], shopKeys: ['vn1'], mode: 'live' })
    await listingDraftsService.idle()
    assert.deepEqual(published[1], `${draft.id}@vn1:live:1729000001`)
    draft = (await listingDraftsService.get(draft.id))!
    assert.deepEqual([draft.publishes[0].status, draft.publishes[0].mode, draft.publishes[0].step], ['done', 'live', 'linked'])
    await listingDraftsService.publish({ ids: [draft.id], shopKeys: ['vn1'], mode: 'live' })
    await listingDraftsService.publish({ ids: [draft.id], shopKeys: ['vn1'], mode: 'draft' })
    await listingDraftsService.idle()
    assert.equal(published.length, 2)
    assert.ok(calls.includes('/api/1688/get-item-description-images/v1'))

    // 泰国店：语言、币种、定价跟着换；越南改过的定价还在；发错国家会拦住
    const thai = (await listingDraftsService.create({ links: '6894410273385', options: { market: 'TH' } as any })).drafts[0]
    await listingDraftsService.idle()
    let th = (await listingDraftsService.get(thai.id))!
    assert.equal(th.market, 'TH')
    assert.deepEqual(th.skus.map((sku) => sku.price), [376, 395])
    assert.equal(listingSkuLabel(th, th.skus[0]), 'ดำ')
    assert.ok(/Thai/.test(thaiPrompts[0]) && /THB/.test(thaiPrompts[0]) && !/Vietnam|VND|đồng/.test(thaiPrompts[0]), 'no Vietnamese left in the Thai prompt')
    const settings = await listingDraftsService.settings()
    assert.deepEqual([settings.options.market, settings.options.pricing.rate, settings.pricings.VN.markup, settings.pricings.TH.markup], ['TH', 4.8, 2, 2.6])
    th = (await listingDraftsService.update({ id: th.id, patch: { category: { id: '1', path: ['กระเป๋า'] }, skus: th.skus.map((sku) => ({ ...sku, price: 399.5 })) } }))!
    assert.equal(th.skus[0].price, 399.5, 'baht keeps decimals')
    assert.equal(th.status, 'ready')
    await assert.rejects(listingDraftsService.publish({ ids: [th.id], shopKeys: ['vn1'] }), /泰国/)
    await listingDraftsService.publish({ ids: [th.id], shopKeys: ['vn1', 'th1'], gapMinutes: [0, 0] })
    await listingDraftsService.idle()
    assert.deepEqual(published.slice(2), [`${th.id}@th1:draft:`], 'only the Thai shop gets it')
    await listingDraftsService.remove(th.id)

    await listingDraftsService.remove(draft.id)
    assert.equal((await listingDraftsService.list()).length, 0)
    console.log('listing-drafts smoke ok')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
