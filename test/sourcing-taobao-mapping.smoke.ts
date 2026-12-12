import assert from 'node:assert/strict'
import { aliexpressItem, fetchMarketSourcePage, CostMeter, taobaoImages, taobaoItem } from '../src/main/modules/sourcing-pick/platforms'
import { setJustoneProvider } from '../src/main/modules/justone/client'
import { downloadableImageUrl, parsePrice } from '../src/shared/sourcingPick'

/**
 * 淘宝 / AliExpress 当货源时的字段映射。
 * 样例照 2026-12-12 真实读取（淘宝搜索「手链」）里存下来的值写：图片在 g.search*.alicdn.com 上，
 * 该域名 https 证书对不上，软件下载不了，300 款全被当成「没有图片」淘汰。
 */
const taobaoRaw = {
  itemId: 803144315918,
  itemName: '碧晶阁石榴海蓝宝紫黄白水晶极光超七极光手链樱花南红玛瑙蓝月光',
  picUrl: '//g.search.alicdn.com/img/bao/uploaded/i4/i3/592030667/O1CN01E2VrEf1GnX0C2uXGk_!!592030667.jpg',
  priceZKYuanDouble: 10,
  priceYuanDouble: 39,
  orderPayUV: '1000+',
  shopName: '娜子珠宝',
}

async function main() {
  // 图片：坏域名换成能下载的，协议补全
  assert.equal(
    downloadableImageUrl('//g.search.alicdn.com/img/bao/uploaded/i4/i3/592030667/O1CN01E2VrEf1GnX0C2uXGk_!!592030667.jpg'),
    'https://img.alicdn.com/bao/uploaded/i4/i3/592030667/O1CN01E2VrEf1GnX0C2uXGk_!!592030667.jpg',
  )
  for (const host of ['g.search1', 'g.search2', 'g.search3']) {
    assert.equal(
      downloadableImageUrl(`https://${host}.alicdn.com/img/bao/uploaded/i4/i2/683682145/O1CN011gWiCq1RiSfAW1Oz8~crop,23,18,705,715~_!!683682145.jpg`),
      'https://img.alicdn.com/bao/uploaded/i4/i2/683682145/O1CN011gWiCq1RiSfAW1Oz8~crop,23,18,705,715~_!!683682145.jpg',
      '已存下来的旧地址（重跑时）也要能换',
    )
  }
  assert.equal(downloadableImageUrl('http://img.alicdn.com/a.jpg'), 'https://img.alicdn.com/a.jpg')
  assert.equal(downloadableImageUrl('https://cbu01.alicdn.com/img/ibank/1.jpg'), 'https://cbu01.alicdn.com/img/ibank/1.jpg', '别的平台的地址不动')
  assert.equal(downloadableImageUrl(''), '')
  assert.equal(downloadableImageUrl(undefined), '')

  const images = taobaoImages(taobaoRaw)
  assert.ok(images.length >= 2, '有备用地址')
  assert.ok(images.every((url) => url.startsWith('https://') && !/g\.search\d*\.alicdn\.com/.test(url)), '候选地址里不能再有坏域名')
  assert.deepEqual(taobaoImages({ picUrl: 'i4/123/O1CN01abc.jpg' })[0], 'https://img.alicdn.com/bao/uploaded/i4/123/O1CN01abc.jpg')

  // 整条映射：标题、到手价、销量、店铺、链接
  const item = taobaoItem(taobaoRaw)!
  assert.equal(item.id, '803144315918')
  assert.equal(item.title, taobaoRaw.itemName)
  assert.equal(item.priceText, '¥10', '用到手价，不是划线价')
  assert.equal(parsePrice(item.priceText), 10)
  assert.equal(item.imageUrl, 'https://img.alicdn.com/bao/uploaded/i4/i3/592030667/O1CN01E2VrEf1GnX0C2uXGk_!!592030667.jpg')
  assert.equal(item.sales, 1000)
  assert.equal(item.shop, '娜子珠宝')
  assert.equal(item.url, 'https://item.taobao.com/item.htm?id=803144315918')
  assert.equal(taobaoItem({ ...taobaoRaw, orderPayUV: '2万+人付款' })!.sales, 20000)
  assert.equal(taobaoItem({ ...taobaoRaw, priceZKYuanDouble: undefined, discntPriceYuan: '4.69' })!.priceText, '¥4.69')
  assert.equal(taobaoItem({ itemName: '没有编号' }), null)

  // AliExpress：图片 // 开头补协议
  const ali = aliexpressItem({ item: { itemId: '1005006', title: 'Bracelet', image: '//ae01.alicdn.com/kf/S1.jpg', sales: '5,000+ sold', itemUrl: '//www.aliexpress.com/item/1005006.html', sku: { def: { price: 3.2, promotionPrice: 1.99 } } } })!
  assert.equal(ali.imageUrl, 'https://ae01.alicdn.com/kf/S1.jpg')
  assert.equal(ali.priceText, '$1.99')
  assert.equal(ali.sales, 5000)
  assert.equal(ali.url, 'https://www.aliexpress.com/item/1005006.html')

  // 当货源读一页：经接口 → 货源行，图片是能下载的地址
  setJustoneProvider({
    available: () => true,
    call: async (input) => {
      assert.equal(input.path, '/api/taobao/search-item-list/v1')
      return { data: { model: { itemList: [taobaoRaw, { ...taobaoRaw, itemId: 2, priceZKYuanDouble: 4.69 }], page: { totalPages: 3 } } }, cost: { fen: 20, points: 0, cached: false } }
    },
    prices: async () => ({ prices: [] }) as any,
    usage: async () => ({}) as any,
  })
  const info = console.info
  console.info = () => undefined
  try {
    const meter = new CostMeter()
    const page = await fetchMarketSourcePage('taobao', '手链', 1, meter)
    assert.equal(page.rows.length, 2)
    assert.equal(page.hasNext, true)
    assert.equal(page.rows[0].rowKey, 'taobao:803144315918')
    assert.equal(page.rows[0].factory, '娜子珠宝')
    assert.equal(page.rows[0].priceText, '¥10')
    assert.equal(page.rows[1].priceText, '¥4.69')
    assert.ok(page.rows.every((row) => row.imageUrl?.startsWith('https://img.alicdn.com/bao/uploaded/')))
    assert.equal(meter.value.calls, 1)
  } finally {
    console.info = info
    setJustoneProvider(null)
  }
  console.log('sourcing-taobao-mapping smoke ok')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
