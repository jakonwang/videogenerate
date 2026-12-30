/**
 * 品牌模板 · 在售商品：用「店铺账号」登录好的会话读商品、传图、提交新图。
 * 提交走商家后台「商品优化」自己用的接口（optimize/multi_edit），只带主图和详情，
 * 标题、价格、库存、规格都不发；没带的字段商家后台保持原样。改完要过 TikTok 审核，审核前买家看到的还是原来的图。
 */
import { shopMarket } from '../../../shared/shopMarket'
import { writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import type { BrandLiveRow, BrandSellerImage } from '../../../shared/brandTemplates'
import { okOrThrow, parseCategoryAttributes, uploadImage, withSession } from '../listing-drafts/publisher'
import { sellerImageUrl } from '../listing-drafts/sellerDraftBody'

const PRELOAD = '/api/v1/product/product_creation/preload'
const LIST = '/api/v1/product/local/products/list'
const GET = '/api/v1/product/local/product/get'
const EDIT = '/api/v1/product/optimize/multi_edit'
const SCHEMA = '/api/v1/product/comp/get_schema'
const PATHS = [PRELOAD, LIST, GET, EDIT, SCHEMA] as const
const PAGE_SIZE = 50
const MAX_PAGES = 40
/** 商家后台「商品优化」页面的来源编号 */
const OPTIMISER_PAGE = 5

/** 越南店后来新增的必填资料，老商品常常没有：缺了只会存成草稿，换不上去 */
const MUST_HAVE: Record<string, string> = { '100149': '原产国', '101489': '负责单位名称', '101490': '负责单位地址' }

export type LiveShop = { shopKey: string; name: string; region: string }
export type LiveProduct = {
  name: string
  images: BrandSellerImage[]
  description: string
  facts: string
  /** 4 = 在售 */
  status: number
  /** 3 = 审核通过 */
  audit: number
  skus: Array<[id: string, code: string, price: string]>
  /** 买家能选的规格，带规格图 */
  values?: Array<{ id: string; name: string; url?: string }>
  raw: unknown
}
export type LiveSeller = {
  read: (productId: string) => Promise<LiveProduct>
  /** 类目要求必填、这个商品却没填的资料 */
  missing: (product: LiveProduct) => Promise<string[]>
  upload: (path: string) => Promise<BrandSellerImage>
  save: (input: { productId: string; images: BrandSellerImage[]; description?: string }) => Promise<void>
}
export type LiveSellerApi = {
  list: (shop: LiveShop) => Promise<{ total: number; rows: BrandLiveRow[] }>
  session: <T>(shop: LiveShop, work: (seller: LiveSeller) => Promise<T>) => Promise<T>
  download: (url: string, target: string) => Promise<void>
}

const text = (value: unknown) => String(value ?? '').trim()
const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])
const plain = (html: string) => html.replace(/<[^>]+>/g, '\n').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s*\n\s*/g, '\n').trim()

export function parseLiveProduct(product: any): LiveProduct {
  const props = [...list(product?.product_properties), ...list(product?.sale_properties)]
    // 负责单位、地址这些和图没关系
    .filter((prop) => !/tổ chức|địa chỉ|nhà sản xuất/i.test(text(prop?.name)))
    .map((prop) => `${text(prop?.name)}: ${list(prop?.values).map((value) => text(value?.name)).filter(Boolean).slice(0, 8).join(', ')}`)
    .filter((line) => !/^:|: $/.test(line))
  return {
    name: text(product?.product_name),
    images: list(product?.images).map((image) => ({ uri: text(image?.uri), width: Number(image?.width) || 800, height: Number(image?.height) || 800, url: text(image?.url_list?.[0]) || sellerImageUrl(text(image?.uri)) })).filter((image) => image.uri),
    description: String(product?.description ?? ''),
    facts: [...props, plain(String(product?.description ?? '')).slice(0, 1500)].filter(Boolean).join('\n'),
    status: Number(product?.product_status) || 0,
    audit: Number(product?.audit_status) || 0,
    skus: list(product?.skus).map((sku): [string, string, string] => [text(sku?.id), text(sku?.seller_sku), text(sku?.base_price?.sale_price)]).sort((a, b) => a[0].localeCompare(b[0])),
    values: list(product?.sale_properties).flatMap((prop) => list(prop?.values)).map((value) => ({ id: text(value?.id), name: text(value?.name), url: text(value?.image?.url_list?.[0] || value?.image?.thumb_url_list?.[0]) || (text(value?.image?.uri) ? sellerImageUrl(text(value.image.uri)) : undefined) })).filter((value) => value.id && value.name && !/^mặc định$/i.test(value.name)),
    raw: product,
  }
}

const filled = (product: any) => new Set(list(product?.product_properties).filter((prop) => list(prop?.values).length).map((prop) => text(prop?.id)))

export function missingLiveInfo(product: any, attributes: Array<{ id: string; name: string; required: boolean }>) {
  const have = filled(product)
  return attributes.filter((attribute) => attribute.required && !have.has(attribute.id)).map((attribute) => MUST_HAVE[attribute.id] || attribute.name)
}

/** 列表里先看出来哪些换不了，别等出完图才发现。列表没带资料的不下结论，提交前还会再查 */
export function liveBlock(row: any, region = 'VN'): BrandLiveRow['block'] {
  if (row?.has_revision_draft) return 'draft'
  // 别的国家的必填资料各不相同，提交前按类目查
  if (region !== 'VN' || !Array.isArray(row?.product_properties)) return undefined
  const have = filled(row)
  return Object.keys(MUST_HAVE).some((id) => !have.has(id)) ? 'info' : undefined
}

/** 提交结果：code 是 0 也可能单个商品没成 */
export function assertLiveSaved(json: any, productId: string) {
  okOrThrow(json, '提交到店铺')
  const failed = list(json?.data?.product_id_to_fail_reason).find((entry) => text(entry?.product_id) === productId) || list(json?.data?.product_id_to_fail_reason)[0]
  if (failed) throw new Error(`店铺没收下：${list(failed.failed_reason).map(text).filter(Boolean).join('；') || '后台把这次修改存成了草稿，没有提交审核。到商家后台的草稿里把资料补齐再提交'}`)
  if (json?.data?.success_count !== undefined && Number(json.data.success_count) < 1) throw new Error('店铺没收下，没有说原因，请到商家后台看一眼')
}

export const liveSeller: LiveSellerApi = {
  async list(shop) {
    return await withSession(shop, async (session) => {
      const rows = new Map<string, BrandLiveRow>()
      let total = 0
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const json = okOrThrow(await session.api({ method: 'GET', path: LIST, query: { profile: '1', tab_id: '2', page_number: String(page), page_size: String(PAGE_SIZE), sku_number: '1', product_sort_fields: '3', product_sort_types: '0' } }), '读取在售商品') as any
        const products = list(json?.data?.products)
        total = Number(json?.data?.total_product_count) || total
        for (const product of products) {
          const productId = text(product?.product_id)
          if (productId) rows.set(productId, { productId, name: text(product.product_name), thumb: text(product.image?.thumb_url_list?.[0] || product.image?.url_list?.[0]), sku: text(product.skus?.[0]?.seller_sku), block: liveBlock(product, shop.region) })
        }
        if (products.length < PAGE_SIZE || rows.size >= total) break
      }
      return { total: Math.max(total, rows.size), rows: [...rows.values()] }
    }, PATHS)
  },

  async session(shop, work) {
    return await withSession(shop, async (session) => {
      let sellerId = ''
      const required = new Map<string, ReturnType<typeof parseCategoryAttributes>>()
      const seller = async () => {
        if (sellerId) return sellerId
        const json = okOrThrow(await session.api({ method: 'GET', path: PRELOAD, query: { need_unauthorized_category: 'true', need_deactive_categories: 'true', require_image: 'true', page_type: '1', listing_page_for_schema_v2: 'PUBLISH_PAGE', platform_for_schema_v2: 'SELLER_PC', product_type_for_schema_v2: 'ProductType_Normal' } }), '读取店铺信息') as any
        sellerId = text(json?.data?.seller_id)
        if (!sellerId) throw new Error('没读到店铺编号，稍后再试')
        return sellerId
      }
      return await work({
        async read(productId) {
          const json = okOrThrow(await session.api({ method: 'GET', path: GET, query: { product_id: productId } }), '读取商品') as any
          if (text(json?.data?.product?.product_id) !== productId) throw new Error('店铺里找不到这个商品了')
          return parseLiveProduct(json.data.product)
        },
        async missing(product) {
          const raw = product.raw as any
          const categoryId = text(list(raw?.categories).at(-1)?.id)
          if (!categoryId) return []
          if (!required.has(categoryId)) required.set(categoryId, parseCategoryAttributes(okOrThrow(await session.api({ method: 'GET', path: SCHEMA, query: { category_id: categoryId, get_audit_version: 'false' } }), '读取类目资料')))
          return missingLiveInfo(raw, required.get(categoryId)!)
        },
        async upload(path) {
          const image = await uploadImage(session, path, await seller(), { locale: shopMarket(shop.region).locale })
          return { ...image, url: sellerImageUrl(image.uri) }
        },
        async save({ productId, images, description }) {
          const id = await seller()
          const json = await session.api({
            // 后台页面自己就是用 PUT，用 POST 会 404
            method: 'PUT',
            path: EDIT,
            query: { oec_seller_id: id, seller_id: id },
            body: {
              products_optimized: [{ product_id: productId, images: images.map((image) => ({ uri: image.uri, width: image.width, height: image.height, url_list: [image.url || sellerImageUrl(image.uri)] })), ...(description === undefined ? {} : { description }) }],
              source_page: OPTIMISER_PAGE,
            },
            timeoutMs: 60_000,
          }).catch((error) => {
            if (/LOGIN_REQUIRED/.test(text(error?.message))) throw error
            // 真正的原因写进日志，也带上代号，不然没法查
            const reason = text(error?.message) || 'unknown'
            console.warn('[brand-live] submit failed', productId, reason, text((error as { detail?: string })?.detail))
            throw new Error(`提交后没等到结果（${reason}），先到商家后台看一眼有没有换上`)
          })
          assertLiveSaved(json, productId)
        },
      })
    }, PATHS)
  },

  async download(url, target) {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new Error(`原图下载失败（${response.status}）`)
    await writeFile(target, await sharp(Buffer.from(await response.arrayBuffer())).jpeg({ quality: 95 }).toBuffer())
  },
}
