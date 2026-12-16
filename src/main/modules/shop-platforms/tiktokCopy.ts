/**
 * 把一个店的商品照样建到另一个店（同平台同国家）。请求体和「一键上新」存草稿的一样，
 * 字段取自商家后台读回来的商品。图片在目标店重新传一遍，规格用临时编号让后台新建。
 * 纯函数，方便单测。
 */
import { applyPriceRule, type PriceRule } from '../../../shared/storeEdits'
import { sellerImageUrl, type SellerImage } from '../listing-drafts/sellerDraftBody'

const text = (value: unknown) => (value === null || value === undefined ? '' : String(value).trim())
const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])
const own = (message: string) => Object.assign(new Error(message), { own: true })

const imageUrl = (image: any) => text(list(image?.url_list)[0]) || (text(image?.uri) ? sellerImageUrl(text(image.uri)) : '')
const IMG = /<img\b[^>]*>/gi
const srcOf = (tag: string) => (/\ssrc\s*=\s*"([^"]*)"/i.exec(tag)?.[1] || '').replace(/&amp;/g, '&')
/** 同一张图每次读到的地址后面参数不同，去掉参数才认得出是同一张 */
const keyOf = (url: string) => url.split('?')[0]

/** 单品：后台自己建了一个「默认」规格，复制时不带，让目标店也自己建 */
const isSingle = (product: any) => list(product?.skus).length === 1 && list(product?.sale_properties).every((prop) => list(prop?.values).length <= 1) && Boolean(product?.is_with_default_sku)

/** 要重新传的图：主图、规格图、详情图，重复的只传一次 */
export function copyImageUrls(product: any): string[] {
  const urls = [
    ...list(product?.images).map(imageUrl),
    ...(isSingle(product) ? [] : list(product?.sale_properties).flatMap((prop) => list(prop?.values).map((value) => imageUrl(value?.image)))),
    ...(String(product?.description ?? '').match(IMG) || []).map(srcOf),
  ].filter((url) => /^https:\/\//i.test(url))
  const seen = new Set<string>()
  return urls.filter((url) => !seen.has(keyOf(url)) && seen.add(keyOf(url)))
}

/** 复制不了的，动手前就说清楚 */
export function assertCopyable(product: any) {
  if (product?.combo_product_info?.combo_product_positive_info?.is_combo) throw own('这是组合商品，不能复制')
  if (product?.is_auction_product || product?.is_not_for_sale) throw own('拍卖商品和赠品不能复制')
  if (product?.is_open_sku_weight_and_dimension) throw own('这个商品每个规格的重量尺寸不一样，现在还不能复制')
  if (!list(product?.images).length || !list(product?.skus).length) throw own('没读到这个商品的图片或规格')
}

/** 不会带过去的内容，复制完告诉用户 */
export function copyLeft(product: any): string[] {
  return [
    ...(product?.video ? ['视频'] : []),
    ...(product?.size_chart || list(product?.size_charts_v3).length ? ['尺码表'] : []),
    ...(text(product?.brand?.id) && text(product.brand.id) !== '0' ? ['品牌'] : []),
  ]
}

export function buildCopyBody(input: {
  product: any
  /** 原图地址（不含参数）→ 目标店里的图 */
  images: Map<string, SellerImage>
  warehouseId: string
  productId: string
  stock: number
  code: string
  rule?: PriceRule
  newId: () => string
  /** 平台已经停用的资料，带了会被拒 */
  retired?: Set<string>
}) {
  const { product, newId } = input
  const uploaded = (url: string) => {
    const image = input.images.get(keyOf(url))
    if (!image) throw new Error('有图片没传上去')
    return { url_list: [sellerImageUrl(image.uri)], uri: image.uri, width: image.width, height: image.height }
  }
  const categoryId = text(list(product.categories).at(-1)?.id)
  if (!categoryId) throw own('没读到这个商品的类目')

  const single = isSingle(product)
  // 规格编号是原来那个店的，到新店要换成临时编号，后台会重新建
  const valueIds = new Map<string, string>()
  const saleProps = single ? [] : list(product.sale_properties).map((prop) => {
    const values = list(prop.values).map((value) => {
      const id = newId()
      valueIds.set(`${text(prop.id)}|${text(value.id)}`, id)
      const url = imageUrl(value.image)
      return { id, name: text(value.name), is_custom: true, ...(url ? { image: uploaded(url) } : {}) }
    })
    return { source: text(prop.id), id: newId(), text: text(prop.name), has_image: values.some((value) => 'image' in value), is_custom: true, values }
  })

  const skus = list(product.skus).map((sku) => {
    const currency = text(sku.base_price?.currency) || 'VND'
    const price = applyPriceRule(Number(sku.base_price?.sale_price) || undefined, input.rule || { mode: 'percent', value: 0, round: 'none' }, currency)
    if (!price) throw own('有规格没有价格，不能复制')
    const properties = saleProps.map((prop) => {
      const own_ = list(sku.properties).find((item) => text(item?.id) === prop.source)
      const id = valueIds.get(`${prop.source}|${text(own_?.value_id)}`)
      const value = prop.values.find((item) => item.id === id)
      if (!value) throw own('有规格对不上，不能复制')
      return { id: prop.id, name: prop.text, value_id: value.id, value_name: value.name }
    })
    return {
      id: newId(),
      // 把款号写进商家编码，以后不用再猜是哪一款
      seller_sku: text(sku.seller_sku) || input.code,
      properties,
      base_price: { list_price: String(price), list_price_display: '', sale_price: String(price), sale_price_display: '', localized_dutiable_price: '0', region: text(sku.base_price?.region) || 'VN', currency, audit_list_price: '' },
      quantities: [{ available_quantity: Math.max(0, Math.round(input.stock)), warehouse_id: input.warehouseId }],
      pre_order_ship_day: 0,
      fulfillment_info: {},
      fees: [],
    }
  })

  const attributes = list(product.product_properties)
    .filter((prop) => list(prop?.values).length && !input.retired?.has(text(prop.id)))
    .map((prop) => ({ id: text(prop.id), values: list(prop.values).map((value) => (value.is_custom ? { id: '0', name: text(value.name), is_custom: true } : { id: text(value.id), name: text(value.name), is_custom: false })) }))

  const description = String(product.description ?? '').replace(IMG, (tag) => {
    const url = srcOf(tag)
    if (!/^https:\/\//i.test(url)) return ''
    const image = uploaded(url)
    return `<img src="${image.url_list[0]}" width="${image.width}" height="${image.height}" data-image-uri="${image.uri}">`
  })
  const title = text(product.product_name)
  const size = product.package_dimension_v2 || {}
  return {
    product_id: input.productId,
    pre_build_product_id: input.productId,
    product_name: title,
    category_id: categoryId,
    brand_id: '0',
    description,
    images: list(product.images).map((image) => uploaded(imageUrl(image))),
    product_properties: attributes.map((attr) => ({ id: attr.id, values: attr.values.map(({ id, name }) => ({ id, name })) })),
    package_weight: text(product.package_weight),
    package_dimension_unit: Number(product.package_dimension_unit) || 2,
    package_dimension_v2: { package_width: text(size.package_width ?? product.package_width), package_height: text(size.package_height ?? product.package_height), package_length: text(size.package_length ?? product.package_length) },
    is_cod_open: product.is_cod_open !== false,
    sale_properties: saleProps.map(({ source: _source, ...prop }) => prop),
    warehouse_id: input.warehouseId,
    product_source: 4,
    logistics_services: [],
    is_not_for_sale: false,
    sale_platforms: [0],
    skus,
    is_merged_product: false,
    comp_submit_data: '{}',
    components: [
      { id: 'title_comp', value: JSON.stringify(title) },
      { id: 'product_property_normal', value: JSON.stringify(Object.fromEntries(attributes.map((attr) => [attr.id, attr.values]))) },
      { id: 'selling_method', value: JSON.stringify({ id: 'FixedPrice' }) },
    ],
    is_operate_combo: false,
    from_new_oc: false,
    page_type: 1,
  }
}
export const copyImageKey = keyOf
