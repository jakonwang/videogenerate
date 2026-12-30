/**
 * 把上架草稿拼成商家后台「存草稿」接口（POST /api/v1/product/local/draft/save）要的请求体。
 * 字段照商家后台「添加商品」页面自己发的请求抄（2026-12 越南站实录，其他国家同一套接口，只换国家和币种），纯函数，方便单测。
 */
import { listingSellableSkus, listingSingleSku, type ListingDraft } from '../../../shared/listingDraft'
import { roundPrice, shopMarket, shopMarketOf } from '../../../shared/shopMarket'

export type SellerImage = { uri: string; width: number; height: number }

/**
 * 自定义规格 / 规格值 / SKU 用的临时 id。照页面的做法给小数字（页面发的是 500、501 这种），
 * 商家后台存草稿时会建好规格并在 property_id_map / property_value_id_map / sku_id_map 里返回真正的 id。
 * 实测：给长整数 id 会被当成已有的规格，规格名会存成空的，提交审核时报「不是有效的销售属性」。
 */
export function makeIdFactory(_now?: () => number, random: () => number = Math.random) {
  let next = 100 + Math.floor(random() * 800)
  return () => String(next++)
}

type IdMap = Array<{ oldID?: unknown; newID?: unknown }> | undefined
const toMap = (list: IdMap) => new Map<string, string>((Array.isArray(list) ? list : []).map((item): [string, string] => [String(item?.oldID ?? ''), String(item?.newID ?? '')]).filter(([from, to]) => from && to))

type DefaultSkuProperty = { id?: unknown; value_id?: unknown } | null | undefined

/**
 * 存完草稿后：把请求体里的临时 id 换成商家后台返回的真 id（提交审核要用真 id）。
 * 不分规格的商品：存草稿时不带规格，后台会自己建一个默认规格（default_sku_property）；
 * 提交审核必须带上它，否则报「销售属性名称/属性 ID 为空」。
 */
export function applySellerIdMaps<T extends { sale_properties?: any[]; skus?: any[] }>(body: T, data: { property_id_map?: IdMap; property_value_id_map?: IdMap; sku_id_map?: IdMap; default_sku_property?: DefaultSkuProperty } | undefined): T {
  const props = toMap(data?.property_id_map)
  const values = toMap(data?.property_value_id_map)
  const skus = toMap(data?.sku_id_map)
  const swap = (map: Map<string, string>, id: unknown) => map.get(String(id)) || id
  const fallback = data?.default_sku_property
  if (!body.sale_properties?.length && fallback?.id && fallback?.value_id) {
    const id = String(fallback.id)
    const valueId = String(fallback.value_id)
    return {
      ...body,
      sale_properties: [{ id, text: null, has_image: false, is_custom: true, values: [{ id: valueId, name: null }] }],
      skus: (body.skus || []).map((sku) => ({ ...sku, ...(sku.id ? { id: swap(skus, sku.id) } : {}), properties: [{ id, name: null, value_id: valueId, value_name: null }] })),
    }
  }
  return {
    ...body,
    sale_properties: (body.sale_properties || []).map((prop) => ({ ...prop, id: swap(props, prop.id), values: (prop.values || []).map((value: any) => ({ ...value, id: swap(values, value.id) })) })),
    skus: (body.skus || []).map((sku) => ({
      ...sku,
      ...(sku.id ? { id: swap(skus, sku.id) } : {}),
      properties: (sku.properties || []).map((prop: any) => ({ ...prop, id: swap(props, prop.id), value_id: swap(values, prop.value_id) })),
    })),
  }
}

export function sellerImageUrl(uri: string) {
  return `https://p16-oec-sg.ibyteimg.com/${uri}~tplv-aphluv4xwc-origin-jpeg.jpeg`
}

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** 详情：每行一段；有详情图就接在文字后面 */
export function sellerDescriptionHtml(description: string, images: SellerImage[] = []) {
  const lines = description.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const paragraphs = lines.map((line) => `<p>${escapeHtml(line)}</p>`)
  const pictures = images.map((image) => `<img src="${sellerImageUrl(image.uri)}" width="${image.width}" height="${image.height}" data-image-uri="${image.uri}">`)
  return [...paragraphs, ...pictures].join('')
}

/** 选了下拉值就按 id 发；手填的文字按自定义值发 */
function attributeValues(attr: ListingDraft['attributes'][number]) {
  const value = attr.value.trim()
  if (!value) return []
  const option = attr.options?.find((item) => item.name === value)
  return option ? [{ id: option.id, name: option.name, is_custom: false }] : [{ id: '0', name: value, is_custom: true }]
}

/**
 * 规格图：只发自己做的（批量做图填回来的），1688 的规格图常带水印、别家的字，不发。
 * TikTok 只有第一个规格能带图，而且要每个值都有；差一个就整组不带，不影响上架。
 */
export function draftSkuImagePaths(draft: ListingDraft): string[] {
  if (listingSingleSku(draft)) return []
  const paths = (draft.skuProps[0]?.values || []).map((value) => value.image || '')
  return paths.length && paths.every((path) => path && draft.brandImages?.includes(path)) ? paths : []
}

export function buildSellerDraftBody(input: {
  draft: ListingDraft
  images: SellerImage[]
  descriptionImages?: SellerImage[]
  /** 已经传到商家后台的规格图：本地路径 → 图 */
  skuImages?: Map<string, SellerImage>
  warehouseId: string
  /** 改已经存过的草稿时带上 */
  productId?: string
  newId: () => string
}) {
  const { draft, warehouseId } = input
  if (!draft.category?.id) throw new Error('还没选类目')
  if (!input.images.length) throw new Error('没有主图')

  const market = shopMarketOf(draft.market)
  const { currency } = shopMarket(market)
  // 规格：最多 3 维
  const props = listingSingleSku(draft) ? [] : draft.skuProps.slice(0, 3)
  const withImages = props.length > 0 && Boolean(input.skuImages) && draftSkuImagePaths(draft).length > 0 && draftSkuImagePaths(draft).every((path) => input.skuImages!.has(path))
  const saleProps = props.length
    ? props.map((prop, index) => ({
        id: input.newId(),
        text: prop.nameVi || prop.name,
        has_image: withImages && index === 0,
        is_custom: true,
        values: prop.values.map((value) => ({ id: input.newId(), name: value.nameVi || value.name, source: value })),
      }))
    : [] // 不分规格：不带任何规格，商家后台自己建一个默认 SKU（实测这样才是真正的单品）

  const enabled = listingSellableSkus(draft)
  const skus = enabled.map((sku) => {
    const properties = props.length
      ? saleProps.map((prop, index) => {
          const value = prop.values.find((item) => item.source?.id === sku.valueIds[index]) || prop.values[0]
          return { id: prop.id, name: prop.text, value_id: value.id, value_name: value.name }
        })
      : []
    const price = String(roundPrice(sku.price, market))
    return {
      id: input.newId(),
      seller_sku: sku.sellerSku,
      properties,
      base_price: { list_price: price, list_price_display: '', sale_price: price, sale_price_display: '', localized_dutiable_price: '0', region: market, currency, audit_list_price: '' },
      quantities: [{ available_quantity: Math.max(0, Math.round(sku.stock)), warehouse_id: warehouseId }],
      pre_order_ship_day: 0,
      fulfillment_info: {},
      fees: [],
    }
  })
  if (!skus.length) throw new Error('没有要上架的规格')

  const attributes = draft.attributes.map((attr) => ({ id: attr.id, values: attributeValues(attr) }))
  const propertyMap = Object.fromEntries(attributes.map((attr) => [attr.id, attr.values]))
  const { weightKg, lengthCm, widthCm, heightCm } = draft.logistics
  const productId = input.productId || undefined

  return {
    ...(productId ? { product_id: productId, pre_build_product_id: productId } : {}),
    product_name: draft.title.trim(),
    category_id: draft.category.id,
    brand_id: '0',
    description: sellerDescriptionHtml(draft.description, input.descriptionImages),
    images: input.images.map((image) => ({ url_list: [sellerImageUrl(image.uri)], uri: image.uri, width: image.width, height: image.height })),
    product_properties: attributes.filter((attr) => attr.values.length).map((attr) => ({ id: attr.id, values: attr.values.map(({ id, name }) => ({ id, name })) })),
    package_weight: String(Math.round(weightKg * 1000) / 1000),
    package_dimension_unit: 2,
    package_dimension_v2: { package_width: String(Math.ceil(widthCm)), package_height: String(Math.ceil(heightCm)), package_length: String(Math.ceil(lengthCm)) },
    is_cod_open: true,
    sale_properties: saleProps.map((prop) => ({ id: prop.id, text: prop.text, has_image: prop.has_image, is_custom: true, values: prop.values.map((value) => {
      const image = prop.has_image ? input.skuImages!.get(value.source.image!)! : undefined
      return { id: value.id, name: value.name, ...(image ? { image: { url_list: [sellerImageUrl(image.uri)], uri: image.uri, width: image.width, height: image.height } } : {}) }
    }) })),
    warehouse_id: warehouseId,
    product_source: 4,
    logistics_services: [],
    is_not_for_sale: false,
    sale_platforms: [0],
    skus,
    is_merged_product: false,
    comp_submit_data: '{}',
    components: [
      { id: 'title_comp', value: JSON.stringify(draft.title.trim()) },
      { id: 'product_property_normal', value: JSON.stringify(propertyMap) },
      { id: 'selling_method', value: JSON.stringify({ id: 'FixedPrice' }) },
    ],
    is_operate_combo: false,
    from_new_oc: false,
    page_type: 1,
  }
}
