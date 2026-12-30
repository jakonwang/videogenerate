import assert from 'node:assert/strict'
import { buildListingCopyPrompt, listingChecklist } from '../src/shared/listingDraft'
import { applySellerIdMaps, buildSellerDraftBody, makeIdFactory, sellerDescriptionHtml } from '../src/main/modules/listing-drafts/sellerDraftBody'
import { matchCategories, parseCategoryAttributes, recommendByTitle, type CategoryNode } from '../src/main/modules/listing-drafts/publisher'

const ids = makeIdFactory(() => 1_797_000_000_000, () => 0.5)
const a = ids(), b = ids()
assert.notEqual(a, b)
// 临时 id 要是小数字，商家后台才会新建规格并返回真 id
assert.match(a, /^\d{3,4}$/)

assert.equal(sellerDescriptionHtml('• A <b>\n\n• B'), '<p>• A &lt;b&gt;</p><p>• B</p>')

const draft: any = {
  title: ' Túi đeo chéo nữ ', description: '• Một\n• Hai', category: { id: '605268', path: [] },
  skuProps: [{ id: '0', name: '颜色', nameVi: 'Màu', values: [{ id: '0', name: '黑', nameVi: 'Đen' }, { id: '1', name: '白', nameVi: '' }] }],
  skus: [
    { id: 's1', valueIds: ['0'], price: 275000.4, stock: 100, sellerSku: 'A-01', enabled: true },
    { id: 's2', valueIds: ['1'], price: 288000, stock: 5, sellerSku: 'A-02', enabled: true },
    { id: 's3', valueIds: ['1'], price: 1, stock: 1, sellerSku: 'X', enabled: false },
  ],
  attributes: [
    { id: '100149', name: 'Xuất xứ', required: true, value: 'Trung Quốc Đại Lục', options: [{ id: '1001869', name: 'Trung Quốc Đại Lục' }] },
    { id: '101489', name: 'Tổ chức', required: true, value: 'LUMÉE' },
    { id: '100157', name: 'Chất liệu', required: false, value: '' },
  ],
  logistics: { weightKg: 0.45, lengthCm: 22.2, widthCm: 8, heightCm: 15 },
}
const body: any = buildSellerDraftBody({ draft, images: [{ uri: 'tos/x', width: 800, height: 800 }], warehouseId: 'W1', newId: makeIdFactory(() => 1_797_000_000_000, Math.random) })
assert.equal(body.product_id, undefined, 'new product has no id')
assert.equal(body.product_name, 'Túi đeo chéo nữ')
assert.equal(body.images[0].uri, 'tos/x')
assert.equal(body.skus.length, 2, 'disabled sku left out')
assert.deepEqual(body.skus.map((sku: any) => [sku.seller_sku, sku.base_price.sale_price, sku.quantities[0].available_quantity, sku.quantities[0].warehouse_id]), [['A-01', '275000', 100, 'W1'], ['A-02', '288000', 5, 'W1']])
assert.equal(body.sale_properties[0].text, 'Màu')
assert.deepEqual(body.sale_properties[0].values.map((v: any) => v.name), ['Đen', '白'])
assert.equal(body.skus[1].properties[0].value_id, body.sale_properties[0].values[1].id)
assert.deepEqual(body.product_properties, [{ id: '100149', values: [{ id: '1001869', name: 'Trung Quốc Đại Lục' }] }, { id: '101489', values: [{ id: '0', name: 'LUMÉE' }] }])
assert.deepEqual(JSON.parse(body.components[1].value)['101489'], [{ id: '0', name: 'LUMÉE', is_custom: true }])
assert.equal(body.package_weight, '0.45')
assert.equal(body.package_dimension_v2.package_length, '23')

assert.ok(/"region":"VN"/.test(JSON.stringify(body)) && /"currency":"VND"/.test(JSON.stringify(body)))
// 泰国店：国家、币种换掉，价格留小数
const thai: any = buildSellerDraftBody({ draft: { ...draft, market: 'TH', skus: [{ ...draft.skus[0], price: 199.5 }] }, images: [{ uri: 'u', width: 1, height: 1 }], warehouseId: 'W', newId: ids })
assert.ok(JSON.stringify(thai.skus[0]).includes('"199.5"'))
assert.ok(/"region":"TH"/.test(JSON.stringify(thai)) && /"currency":"THB"/.test(JSON.stringify(thai)) && !/"VN"|"VND"/.test(JSON.stringify(thai)), 'nothing Vietnamese is sent to a Thai shop')

const single: any = buildSellerDraftBody({ draft: { ...draft, skuProps: [], skus: [{ ...draft.skus[0], valueIds: [] }] }, images: [{ uri: 'u', width: 1, height: 1 }], warehouseId: 'W', productId: '17', newId: ids })
assert.equal(single.product_id, '17')
assert.deepEqual(single.sale_properties, [])
assert.deepEqual(single.skus[0].properties, [])
assert.throws(() => buildSellerDraftBody({ draft: { ...draft, category: undefined }, images: [{ uri: 'u', width: 1, height: 1 }], warehouseId: 'W', newId: ids }), /类目/)

const nodes = new Map<string, CategoryNode>([
  ['1', { id: '1', parent: '0', names: { vi: 'Phụ kiện thời trang', en: 'Fashion Accessories' }, leaf: false, unauthorized: false }],
  ['2', { id: '2', parent: '1', names: { vi: 'Bông tai', en: 'Earrings' }, leaf: true, unauthorized: false }],
  ['3', { id: '3', parent: '0', names: { vi: 'Túi xách', en: 'Bags' }, leaf: false, unauthorized: false }],
  ['4', { id: '4', parent: '3', names: { vi: 'Túi đeo chéo', en: 'Crossbody Bags' }, leaf: true, unauthorized: false }],
  ['5', { id: '5', parent: '3', names: { vi: 'Túi tote', en: 'Tote Bags' }, leaf: true, unauthorized: true }],
])
assert.deepEqual(matchCategories(nodes, 'tui deo cheo', 'vi'), [{ id: '4', path: ['Túi xách', 'Túi đeo chéo'] }])
assert.deepEqual(matchCategories(nodes, 'tui deo cheo', 'en')[0].path, ['Bags', 'Crossbody Bags'])
assert.deepEqual(matchCategories(nodes, 'bag').map((o) => o.id), ['4'], 'unauthorized left out')
assert.deepEqual(matchCategories(nodes, 'EARRINGS').map((o) => o.id), ['2'])

const thaiNodes = new Map<string, CategoryNode>([
  ['1', { id: '1', parent: '0', names: { local: 'เครื่องประดับ', en: 'Jewelry', zh: '首饰' }, leaf: false, unauthorized: false }],
  ['2', { id: '2', parent: '1', names: { local: 'ต่างหู', en: 'Earrings', zh: '耳环' }, leaf: true, unauthorized: false }],
  ['3', { id: '3', parent: '1', names: { local: 'สร้อยคอ', en: 'Necklaces', zh: '项链' }, leaf: true, unauthorized: false }],
])
assert.deepEqual(matchCategories(thaiNodes, 'ต่างหู').map((o) => o.id), ['2'], 'search in Thai')
assert.equal(recommendByTitle(thaiNodes, 'ต่างหูผีเสื้อสไตล์เกาหลี')[0]?.id, '2', 'Thai title without spaces')
assert.equal(recommendByTitle(thaiNodes, '韩系蝴蝶结项链')[0]?.id, '3', 'Chinese source title')

const attrs = parseCategoryAttributes({ component_schema: JSON.stringify({ property_comp: { items: [
  { id: '100157', name: 'Chất liệu', rules: [{ rule_type: 'IS_REQUIRED', rule_value: 'false' }], options: [{ id: '1', value: 'Da' }] },
  { id: '100149', name: 'Xuất xứ', rules: [{ rule_type: 'IS_REQUIRED', rule_value: 'true' }], options: [{ id: '1001869', value: 'Trung Quốc Đại Lục' }] },
] } }) })
assert.deepEqual(attrs.map((x) => [x.id, x.required, x.options?.[0].name]), [['100149', true, 'Trung Quốc Đại Lục'], ['100157', false, 'Da']])
assert.deepEqual(parseCategoryAttributes({ component_schema: 'bad' }), [])
console.log('listing seller body smoke ok')

// 1688 App 分享：整段文字里夹着短链接
import { parse1688Links } from '../src/shared/listingDraft'
const share = parse1688Links('【1688】韩版小方包 ¥28.50 https://qr.1688.com/s/vchUayK1 复制打开1688App\nhttps://detail.1688.com/offer/7128843306521.html https://example.com/x https://qr.1688.com/s/vchUayK1')
assert.deepEqual(share.ok, [{ url: 'https://qr.1688.com/s/vchUayK1', offerId: '', short: true }, { url: 'https://detail.1688.com/offer/7128843306521.html', offerId: '7128843306521' }])
assert.deepEqual(share.bad, ['https://example.com/x'])
console.log('short link parse ok')

// 不分规格：只发第一个勾选的规格，不带规格名
const one: any = buildSellerDraftBody({ draft: { ...draft, singleSku: true, skus: [{ ...draft.skus[0], enabled: false }, ...draft.skus.slice(1)] }, images: [{ uri: 'u', width: 1, height: 1 }], warehouseId: 'W', newId: ids })
assert.equal(one.skus.length, 1)
assert.equal(one.skus[0].seller_sku, 'A-02')
assert.deepEqual(one.sale_properties, [])
// 只有一个规格、没设过开关：也按不分规格发（商家后台里不会出现规格）
const lone: any = buildSellerDraftBody({ draft: { ...draft, singleSku: undefined, skus: [draft.skus[0]] }, images: [{ uri: 'u', width: 1, height: 1 }], warehouseId: 'W', newId: ids })
assert.deepEqual(lone.sale_properties, [])
assert.deepEqual(lone.skus[0].properties, [])
// 详情图排在文字后面
const withDesc: any = buildSellerDraftBody({ draft, images: [{ uri: 'u', width: 1, height: 1 }], descriptionImages: [{ uri: 'd1', width: 800, height: 800 }], warehouseId: 'W', newId: ids })
assert.match(withDesc.description, /<\/p><img src="[^"]*d1[^"]*" width="800"/)
assert.deepEqual(one.skus[0].properties, [])
console.log('single sku ok')

// 按标题推荐 + 按层级
import { childrenOf, recommendByTitle } from '../src/main/modules/listing-drafts/publisher'
const tree = new Map<string, CategoryNode>([
  ['1', { id: '1', parent: '0', names: { vi: 'Phụ kiện thời trang', en: 'Fashion Accessories' }, leaf: false, unauthorized: false }],
  ['2', { id: '2', parent: '1', names: { vi: 'Bông tai', en: 'Earrings' }, leaf: true, unauthorized: false }],
  ['6', { id: '6', parent: '1', names: { vi: 'Dây chuyền', en: 'Necklaces' }, leaf: true, unauthorized: false }],
  ['3', { id: '3', parent: '0', names: { vi: 'Túi xách', en: 'Bags' }, leaf: false, unauthorized: false }],
  ['4', { id: '4', parent: '3', names: { vi: 'Túi đeo chéo', en: 'Crossbody Bags' }, leaf: true, unauthorized: false }],
  ['9', { id: '9', parent: '0', names: { vi: 'Đồ chơi', en: 'Toys' }, leaf: false, unauthorized: true }],
])
assert.equal(recommendByTitle(tree, 'Túi đeo chéo nữ mini da PU')[0].id, '4')
assert.equal(recommendByTitle(tree, 'Khuyên tai kẹp vít thánh giá đính đá')[0].id, '2')
assert.deepEqual(recommendByTitle(tree, 'xyz'), [])
assert.deepEqual(childrenOf(tree, '0', 'vi').map((c) => c.name), ['Phụ kiện thời trang', 'Túi xách'], 'unauthorized hidden, vi names')
assert.deepEqual(childrenOf(tree, '1').map((c) => [c.id, c.leaf]), [['2', true], ['6', true]])
console.log('category recommend ok')

// 中文显示名 + 同大类加分
tree.get('2')!.names.zh = '耳环'
tree.get('1')!.names.zh = '时尚配饰'
tree.set('7', { id: '7', parent: '8', names: { vi: 'Khuyên tai gia súc', en: 'Livestock Ear Tags' }, leaf: true, unauthorized: false })
tree.set('8', { id: '8', parent: '0', names: { vi: 'Nông nghiệp', en: 'Agriculture' }, leaf: false, unauthorized: false })
const rec = recommendByTitle(tree, 'Khuyên tai kẹp vít thánh giá', 'zh', ['1'])
assert.equal(rec[0].id, '2', 'same top category as the shop wins')
assert.deepEqual(rec[0].path, ['时尚配饰', '耳环'])
const labelled = parseCategoryAttributes(
  { component_schema: JSON.stringify({ property_comp: { items: [{ id: '100149', name: 'Quốc gia xuất xứ', rules: [{ rule_type: 'IS_REQUIRED', rule_value: 'true' }], options: [{ id: '1001869', value: 'Trung Quốc Đại Lục' }] }] } }) },
  { component_schema: JSON.stringify({ property_comp: { items: [{ id: '100149', name: '原产国', options: [{ id: '1001869', value: '中国大陆' }] }] } }) },
)
assert.deepEqual(labelled[0], { id: '100149', name: 'Quốc gia xuất xứ', label: '原产国', required: true, value: '', options: [{ id: '1001869', name: 'Trung Quốc Đại Lục', label: '中国大陆' }] })
console.log('chinese labels ok')

// 标题不写材质（详情里可以写）
{
  const prompt = buildListingCopyPrompt({ sourceTitle: '闪钻小耳扣', props: [{ name: '材质', value: '铜' }], skuProps: [] })
  assert.match(prompt, /Never mention the material in the title/)
  assert.doesNotMatch(prompt, /then material/)
  console.log('title without material ok')
}

// 详情只放图、不写字也算写好
{
  const noText = { ...draft, description: '', images: [{ path: 'm.jpg' }], flags: [], attributes: [], logistics: { weightKg: 0.1, lengthCm: 1, widthCm: 1, heightCm: 1 } } as any
  assert.equal(listingChecklist(noText).find((check) => check.key === 'description')!.ok, false)
  assert.equal(listingChecklist({ ...noText, descriptionImages: ['a.jpg'] }).find((check) => check.key === 'description')!.ok, true)
  const html = buildSellerDraftBody({ draft: noText, images: [{ uri: 'u', width: 1, height: 1 }], descriptionImages: [{ uri: 'd1', width: 8, height: 8 }], warehouseId: 'W', newId: makeIdFactory(() => 1, () => 0) }).description
  assert.match(html, /^<img /)
  console.log('images-only description ok')
}

// 提交审核前把临时 id 换成商家后台返回的真 id
{
  const temp: any = buildSellerDraftBody({ draft, images: [{ uri: 'u', width: 1, height: 1 }], warehouseId: 'W', newId: makeIdFactory(undefined, () => 0) })
  const prop = temp.sale_properties[0]
  assert.equal(prop.text, 'Màu')
  const mapped: any = applySellerIdMaps(temp, {
    property_id_map: [{ oldID: prop.id, newID: 'P-REAL' }],
    property_value_id_map: prop.values.map((value: any, index: number) => ({ oldID: value.id, newID: `V-REAL-${index}` })),
    sku_id_map: temp.skus.map((sku: any, index: number) => ({ oldID: sku.id, newID: `S-REAL-${index}` })),
  })
  assert.equal(mapped.sale_properties[0].id, 'P-REAL')
  assert.deepEqual(mapped.sale_properties[0].values.map((value: any) => value.id), prop.values.map((_: any, index: number) => `V-REAL-${index}`))
  assert.ok(mapped.skus.every((sku: any, index: number) => sku.id === `S-REAL-${index}` && sku.properties[0].id === 'P-REAL' && /^V-REAL-/.test(sku.properties[0].value_id)))
  assert.equal(temp.sale_properties[0].id, prop.id, 'original body untouched')
  console.log('id remap ok')
}

// 不分规格提交审核：带上后台建的默认规格
{
  const one: any = buildSellerDraftBody({ draft: { ...draft, singleSku: true }, images: [{ uri: 'u', width: 1, height: 1 }], warehouseId: 'W', newId: makeIdFactory(undefined, () => 0) })
  assert.deepEqual(one.sale_properties, [])
  const live: any = applySellerIdMaps(one, { sku_id_map: [{ oldID: one.skus[0].id, newID: 'S1' }], default_sku_property: { id: 'DP', value_id: 'DV' } })
  assert.deepEqual(live.sale_properties, [{ id: 'DP', text: null, has_image: false, is_custom: true, values: [{ id: 'DV', name: null }] }])
  assert.deepEqual(live.skus[0].properties, [{ id: 'DP', name: null, value_id: 'DV', value_name: null }])
  assert.equal(live.skus[0].id, 'S1')
  // 有规格的不动默认规格
  const multi: any = buildSellerDraftBody({ draft: { ...draft, singleSku: false }, images: [{ uri: 'u', width: 1, height: 1 }], warehouseId: 'W', newId: makeIdFactory(undefined, () => 0) })
  assert.notEqual(applySellerIdMaps(multi, { default_sku_property: { id: 'DP', value_id: 'DV' } }).sale_properties![0].id, 'DP')
  console.log('default sku property ok')
}
