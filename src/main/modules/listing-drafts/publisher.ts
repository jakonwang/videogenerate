/**
 * 一键上新 · 发到 TikTok 商家后台：用「店铺账号」里登录好的店铺会话，在隐藏窗口里调商家后台自己的接口
 * （和「库存补货」同一个登录）。接口是照商家后台「添加商品」页面自己发的请求实录的：
 * 类目 preload_all_categories、属性 comp/get_schema、仓库 product_creation/preload、
 * 传图 upload_token + ImageX（见 sellerUploadScript）、存草稿 local/draft/save。
 * 只存草稿，不提交审核；用到的接口都列在 PUBLISH_PATHS。
 */
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { squareImage } from './squareImage'
import { pageFlow } from '../../lib/hiddenPages'
import { SellerSession } from '../seller-inventory/browser'
import { LISTING_MAX_DESCRIPTION_IMAGES, type ListingAttribute, type ListingCategoryOption } from '../../../shared/listingDraft'
import { shopMarket } from '../../../shared/shopMarket'
import type { ListingPublisher, ListingShop } from './service'
import { applySellerIdMaps, buildSellerDraftBody, draftSkuImagePaths, makeIdFactory, type SellerImage } from './sellerDraftBody'
import { SELLER_UPLOAD_SCRIPT } from './sellerUploadScript'

const PUBLISH_PATHS = [
  '/api/v1/product/product_creation/preload_all_categories',
  '/api/v1/product/categories/search',
  '/api/v1/product/product_creation/preload',
  '/api/v1/product/comp/get_schema',
  '/api/v1/product/local/draft/save',
  '/api/v1/product/local/product/precheck',
  '/api/v1/product/local/product/create',
] as const

const CREATE_PAGE = '/product/create?is_new_connect=0'
const text = (value: unknown) => String(value ?? '').trim()

type Shop = Pick<ListingShop, 'shopKey' | 'region'>

/** paths：别的功能（在售商品换图）用同一套登录和传图时，声明自己要用的接口 */
export async function withSession<T>(shop: Shop, work: (session: SellerSession) => Promise<T>, paths: readonly string[] = PUBLISH_PATHS) {
  const session = new SellerSession({ shopKey: shop.shopKey, region: shop.region }, paths)
  try {
    return await pageFlow(async () => {
      await session.open(CREATE_PAGE)
      return await work(session)
    })
  } catch (error) {
    if (text((error as Error)?.message) === 'SELLER_LOGIN_REQUIRED') throw new Error('这个店铺的商家后台登录过期了，先到「店铺账号」重新登录')
    throw error
  } finally {
    session.close()
  }
}

export function okOrThrow(json: any, what: string) {
  if (json?.code !== 0) throw new Error(`${what}失败：${text(json?.message) || `code ${json?.code}`}`)
  return json
}

/* ------------------------------------------------------------------ 类目 */

/** 界面语言：类目名、属性名按这个显示（发给商家后台的只有 id） */
export type ListingLang = 'zh' | 'en' | 'vi'
const LANG_LOCALE: Record<ListingLang, string> = { vi: 'vi-VN', en: 'en', zh: 'zh-CN' }
export const listingLang = (value: unknown): ListingLang => (value === 'en' || value === 'vi' ? value : 'zh')

export type CategoryNode = { id: string; parent: string; names: Partial<Record<ListingLang | 'local', string>>; leaf: boolean; unauthorized: boolean }
const categoryCache = new Map<string, { at: number; nodes: Map<string, CategoryNode> }>()
const CACHE_MS = 6 * 3600_000

const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
const nameOf = (node: CategoryNode, lang: ListingLang) => node.names[lang] || node.names.en || node.names.vi || node.names.local || node.names.zh || node.id
const allNames = (node: CategoryNode) => Object.values(node.names).join(' | ')

async function loadCategories(session: SellerSession, shop: Shop) {
  const cached = categoryCache.get(shop.shopKey)
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.nodes
  const nodes = new Map<string, CategoryNode>()
  // 当地语言、英文、中文各拉一次：搜索三种都认，显示按界面语言
  const local = shopMarket(shop.region).locale
  for (const lang of [local === LANG_LOCALE.vi ? 'vi' : 'local', 'en', 'zh'] as const) {
    const locale = lang === 'local' ? local : LANG_LOCALE[lang]
    const json = okOrThrow(await session.api({
      method: 'GET',
      path: '/api/v1/product/product_creation/preload_all_categories',
      query: { locale, language: locale, need_unauthorized: 'true', require_image: 'false', sale_platforms: '0', need_deactive_categories: 'false' },
      timeoutMs: 60_000,
    }), '读取类目') as any
    const list = Array.isArray(json?.categories) ? json.categories : Array.isArray(json?.data?.categories) ? json.data.categories : []
    for (const raw of list) {
      const id = text(raw?.id)
      if (!id) continue
      const node = nodes.get(id) || { id, parent: text(raw?.parent_id), names: {}, leaf: Boolean(raw?.is_leaf), unauthorized: Boolean(raw?.unauthorized) }
      node.names[lang] = text(raw?.name)
      nodes.set(id, node)
    }
  }
  if (!nodes.size) throw new Error('商家后台没有返回类目')
  categoryCache.set(shop.shopKey, { at: Date.now(), nodes })
  return nodes
}

function pathOf(nodes: Map<string, CategoryNode>, id: string, lang: ListingLang) {
  const path: string[] = []
  for (let node = nodes.get(id), guard = 0; node && guard < 8; node = nodes.get(node.parent), guard++) path.unshift(nameOf(node, lang))
  return path
}

function topOf(nodes: Map<string, CategoryNode>, id: string) {
  let node = nodes.get(id)
  for (let guard = 0; node && node.parent && node.parent !== '0' && guard < 8; guard++) node = nodes.get(node.parent) || node
  return node?.id || ''
}

/** 本地搜：关键词每个词都要出现在类目路径里（中英越都认，不区分大小写和声调）；只要有权限的叶子类目，名字本身命中的排前面 */
export function matchCategories(nodes: Map<string, CategoryNode>, keyword: string, lang: ListingLang = 'zh', limit = 30): ListingCategoryOption[] {
  const words = fold(keyword).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const hits: Array<{ option: ListingCategoryOption; score: number }> = []
  for (const node of nodes.values()) {
    if (!node.leaf || node.unauthorized) continue
    const names: string[] = []
    for (let cur: CategoryNode | undefined = node, guard = 0; cur && guard < 8; cur = nodes.get(cur.parent), guard++) names.push(allNames(cur))
    const hay = fold(names.join(' | '))
    if (!words.every((word) => hay.includes(word))) continue
    const own = fold(allNames(node))
    hits.push({ option: { id: node.id, path: pathOf(nodes, node.id, lang) }, score: words.filter((word) => own.includes(word)).length * 10 - names.length })
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit).map((hit) => hit.option)
}

export async function searchSellerCategories(shop: Shop, keyword: string, lang: ListingLang = 'zh'): Promise<ListingCategoryOption[]> {
  const cached = categoryCache.get(shop.shopKey)
  if (cached && Date.now() - cached.at < CACHE_MS) return matchCategories(cached.nodes, keyword, lang)
  return await withSession(shop, async (session) => matchCategories(await loadCategories(session, shop), keyword, lang))
}

const STOP_WORDS = new Set(['cho', 'va', 'cua', 'voi', 'mau', 'nam', 'nu', 'kieu', 'phong', 'cach', 'thoi', 'trang', 'cao', 'cap', 'moi', 'dep', 'gia', 're', 'hang', 'loai', 'size', 'the', 'and', 'for', 'with', 'set', 'bo', 'chiec', 'cai', 'mot', 'hai', 'co', 'khong', 'duoc', 'rat', 'sieu', 'hot', 'new'])

/**
 * 按标题推荐：标题里的词在越少类目里出现越值钱（类似 IDF），类目自己名字命中的分更高；
 * preferTops：店铺最近用过的类目所在的一级类目，同一个大类的加分（耳环店别推到牲畜耳标）。
 */
export function recommendByTitle(nodes: Map<string, CategoryNode>, title: string, lang: ListingLang = 'zh', preferTops: string[] = [], limit = 8): ListingCategoryOption[] {
  const words = [...new Set(fold(title).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((word) => word.length >= 2 && !STOP_WORDS.has(word)))]
  // 泰文、中文不带空格，切不出词：反过来看类目名有没有整个出现在标题里
  const glued = /[\u0e00-\u0e7f\u4e00-\u9fff]/.test(title) ? title.toLowerCase() : ''
  if (!words.length && !glued) return []
  const leaves = [...nodes.values()].filter((node) => node.leaf && !node.unauthorized)
  const tokens = (value: string) => new Set(fold(value).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean))
  const leafTokens = new Map(leaves.map((leaf) => [leaf.id, tokens(`${leaf.names.vi || leaf.names.local || ''} ${leaf.names.en || ''}`)]))
  const df = new Map<string, number>()
  for (const set of leafTokens.values()) for (const word of words) if (set.has(word)) df.set(word, (df.get(word) || 0) + 1)
  const scored = leaves.map((leaf) => {
    const own = leafTokens.get(leaf.id)!
    let parents = ''
    for (let cur = nodes.get(leaf.parent), guard = 0; cur && guard < 6; cur = nodes.get(cur.parent), guard++) parents += ` ${cur.names.vi || cur.names.local || ''} ${cur.names.en || ''}`
    const up = tokens(parents)
    let score = 0
    for (const word of words) {
      const weight = Math.log(1 + leaves.length / (1 + (df.get(word) || 0)))
      if (own.has(word)) score += weight * 2
      else if (up.has(word)) score += weight * 0.5
    }
    if (glued) {
      const parts = `${leaf.names.local || ''}/${leaf.names.zh || ''}`.toLowerCase().split(/[\s/&,，、()（）]+/).filter((part) => part.length >= 2 && /[\u0e00-\u0e7f\u4e00-\u9fff]/.test(part))
      const hit = Math.max(0, ...parts.filter((part) => glued.includes(part)).map((part) => part.length))
      if (hit) score += 6 + Math.min(hit, 12) / 4
    }
    // 店铺有在卖的大类：同大类的明显优先，别的大类大幅降权（仍然会列出来）
    if (score > 0 && preferTops.length) score *= preferTops.includes(topOf(nodes, leaf.id)) ? 2 : 0.3
    return { leaf, score }
  })
  return scored.filter((item) => item.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).map((item) => ({ id: item.leaf.id, path: pathOf(nodes, item.leaf.id, lang) }))
}

/** 推荐类目：店铺最近用过的 + 按标题匹配的 */
export async function recommendSellerCategories(shop: Shop, title: string, lang: ListingLang = 'zh'): Promise<{ recent: ListingCategoryOption[]; suggested: ListingCategoryOption[] }> {
  return await withSession(shop, async (session) => {
    const nodes = await loadCategories(session, shop)
    let recentIds: string[] = []
    try {
      const json = (await session.api({ method: 'GET', path: '/api/v1/product/categories/search', query: { key_word: '', top_n_recent_categories: '6', sale_platforms: '0' } })) as any
      const groups = Array.isArray(json?.data?.categories) ? json.data.categories : []
      recentIds = groups
        .map((group: any) => (Array.isArray(group?.categories) ? group.categories : []))
        .filter((chain: any[]) => chain.length && chain[chain.length - 1]?.is_leaf && !chain[chain.length - 1]?.unauthorized)
        .map((chain: any[]) => text(chain[chain.length - 1].id))
        .filter((id: string) => nodes.has(id))
    } catch {
      recentIds = []
    }
    const recent = recentIds.map((id) => ({ id, path: pathOf(nodes, id, lang) }))
    const suggested = recommendByTitle(nodes, title, lang, recentIds.map((id) => topOf(nodes, id))).filter((option) => !recentIds.includes(option.id))
    return { recent, suggested }
  })
}

export type CategoryChild = { id: string; name: string; leaf: boolean }

export function childrenOf(nodes: Map<string, CategoryNode>, parentId: string, lang: ListingLang = 'zh'): CategoryChild[] {
  return [...nodes.values()]
    .filter((node) => node.parent === (parentId || '0') && !node.unauthorized)
    .map((node) => ({ id: node.id, name: nameOf(node, lang), leaf: node.leaf }))
    .sort((a, b) => a.name.localeCompare(b.name, lang === 'zh' ? 'zh-CN' : lang))
}

/** 按层级选：给出某一级下面的类目（只列有权限的） */
export async function sellerCategoryChildren(shop: Shop, parentId: string, lang: ListingLang = 'zh'): Promise<CategoryChild[]> {
  const cached = categoryCache.get(shop.shopKey)
  if (cached && Date.now() - cached.at < CACHE_MS) return childrenOf(cached.nodes, parentId, lang)
  return await withSession(shop, async (session) => childrenOf(await loadCategories(session, shop), parentId, lang))
}

/* ------------------------------------------------------------------ 属性 */

function schemaItems(json: any): any[] {
  let schema: any = {}
  try {
    schema = typeof json?.component_schema === 'string' ? JSON.parse(json.component_schema) : json?.component_schema || {}
  } catch {
    schema = {}
  }
  return Array.isArray(schema?.property_comp?.items) ? schema.property_comp.items : []
}

/**
 * 属性：name / 选项 name 用当地语言（发到店里的值）；label 是界面语言的显示名（只给人看）。
 * labelJson：同一个类目用界面语言拉的那份 schema，可以不给。
 */
export function parseCategoryAttributes(json: any, labelJson?: any): ListingAttribute[] {
  const labels = new Map<string, { name: string; options: Map<string, string> }>()
  for (const item of labelJson ? schemaItems(labelJson) : []) {
    labels.set(text(item?.id), { name: text(item?.name), options: new Map((Array.isArray(item?.options) ? item.options : []).map((opt: any) => [text(opt?.id), text(opt?.value ?? opt?.name)])) })
  }
  return schemaItems(json)
    .map((item: any): ListingAttribute => {
      const id = text(item?.id)
      const label = labels.get(id)
      const rules = Array.isArray(item?.rules) ? item.rules : []
      const options = (Array.isArray(item?.options) ? item.options : [])
        .map((opt: any) => {
          const optId = text(opt?.id)
          const name = text(opt?.value ?? opt?.name)
          const optLabel = label?.options.get(optId)
          return { id: optId, name, ...(optLabel && optLabel !== name ? { label: optLabel } : {}) }
        })
        .filter((opt: any) => opt.id && opt.name)
      const name = text(item?.name)
      return { id, name, ...(label?.name && label.name !== name ? { label: label.name } : {}), required: rules.some((rule: any) => rule?.rule_type === 'IS_REQUIRED' && text(rule?.rule_value) === 'true'), value: '', ...(options.length ? { options } : {}) }
    })
    .filter((attr: ListingAttribute) => attr.id && attr.name)
    .sort((a: ListingAttribute, b: ListingAttribute) => Number(b.required) - Number(a.required))
}

export async function sellerCategoryAttributes(shop: Shop, categoryId: string, lang: ListingLang = 'zh'): Promise<ListingAttribute[]> {
  if (!categoryId) return []
  return await withSession(shop, async (session) => {
    const read = async (locale: string) => okOrThrow(await session.api({ method: 'GET', path: '/api/v1/product/comp/get_schema', query: { locale, language: locale, category_id: categoryId, get_audit_version: 'false' } }), '读取类目属性')
    const own = shopMarket(shop.region).locale
    const local = await read(own)
    const label = LANG_LOCALE[lang] === own ? undefined : await read(LANG_LOCALE[lang]).catch(() => undefined)
    return parseCategoryAttributes(local, label)
  })
}

/* ------------------------------------------------------------------ 发布 */

/** 统一转成 jpeg（商家后台对 webp / 超大图不稳），最长边 2000 */
async function prepareImage(path: string, square = false) {
  const source = await readFile(path)
  const { data, info } = await sharp(square ? await squareImage(source) : source).rotate().resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true })
  return { base64: data.toString('base64'), width: info.width, height: info.height }
}

export async function uploadImage(session: SellerSession, path: string, sellerId: string, options: { square?: boolean; locale?: string } = {}): Promise<SellerImage> {
  const prepared = await prepareImage(path, options.square)
  const result = (await session.contents.executeJavaScript(`(${SELLER_UPLOAD_SCRIPT})(${JSON.stringify({ base64: prepared.base64, sellerId, locale: options.locale })})`, true)) as { uri?: string }
  if (!result?.uri) throw new Error('图片传到商家后台失败')
  return { uri: result.uri, width: prepared.width, height: prepared.height }
}

export const publishToSellerCenter: ListingPublisher = async ({ draft, shop, productId, mode = 'draft', onStep, onSaved }) => {
  return await withSession(shop, async (session) => {
    const preload = okOrThrow(await session.api({ method: 'GET', path: '/api/v1/product/product_creation/preload', query: { need_unauthorized_category: 'true', need_deactive_categories: 'true', require_image: 'true', page_type: '1', listing_page_for_schema_v2: 'PUBLISH_PAGE', platform_for_schema_v2: 'SELLER_PC', product_type_for_schema_v2: 'ProductType_Normal' } }), '读取店铺信息') as any
    const data = preload?.data || {}
    const sellerId = text(data.seller_id)
    const warehouses = [...(Array.isArray(data.available_warehouse) ? data.available_warehouse : []), ...(Array.isArray(data.warehouses) ? data.warehouses : [])].filter((item: any) => item?.warehouse_id && item?.available !== false)
    const warehouse = warehouses.find((item: any) => item.is_default) || warehouses[0]
    if (!warehouse) throw new Error('店铺还没有发货仓库，先到商家后台设置发货地址')
    const query: Record<string, string> = sellerId ? { oec_seller_id: sellerId, seller_id: sellerId } : {}

    await onStep('images')
    const images: SellerImage[] = []
    const uploaded = new Map<string, SellerImage>()
    const upload = async (path: string, square = false) => {
      const known = uploaded.get(path)
      if (known) return known
      const image = await uploadImage(session, path, sellerId, { square, locale: shopMarket(shop.region).locale })
      uploaded.set(path, image)
      return image
    }
    for (const image of draft.images.slice(0, 9)) images.push(await upload(image.path, true))
    // 详情里的图：和主图同一张就不重复传
    const descriptionImages: SellerImage[] = []
    for (const path of (draft.descriptionImages || []).slice(0, LISTING_MAX_DESCRIPTION_IMAGES)) if (existsSync(path)) descriptionImages.push(await upload(path))

    const skuImages = new Map<string, SellerImage>()
    for (const path of draftSkuImagePaths(draft)) if (existsSync(path)) skuImages.set(path, await upload(path))

    await onStep('create')
    // 新商品要先拿一个商家后台预分配的商品 id（页面加载「添加商品」时也是这么拿的），不带 id 存草稿会被拒
    const targetId = productId || text(data.pre_build_product_id)
    if (!targetId) throw new Error('商家后台没有分配商品 ID，稍后重试')
    const body = buildSellerDraftBody({ draft, images, descriptionImages, skuImages, warehouseId: text(warehouse.warehouse_id), productId: targetId, newId: makeIdFactory() })
    return await submitSellerBody(session, { body, query, mode, onSubmit: () => onStep('submit'), onSaved })
  })
}

/** 存草稿；mode 是 live 时接着预检、提交审核。一键上新和「复制到别的店」共用 */
export async function submitSellerBody(
  session: Pick<SellerSession, 'api'>,
  { body, query, mode, onSubmit, onSaved }: { body: Record<string, any>; query: Record<string, string>; mode: 'draft' | 'live'; onSubmit?: () => unknown; onSaved?: (productId: string) => unknown },
) {
  const saved = (await session.api({ method: 'POST', path: '/api/v1/product/local/draft/save', query: { locale: 'en', language: 'en', ...query }, body, timeoutMs: 60_000 })) as any
  if (saved?.code !== 0) throw new Error(`商家后台没存上：${text(saved?.message) || `code ${saved?.code}`}`)
  const failed = (Array.isArray(saved?.data?.sale_platform_statuses) ? saved.data.sale_platform_statuses : []).find((item: any) => item?.code !== 0)
  if (failed) throw new Error(`商家后台没存上：${text(failed.message)}`)
  const tiktokProductId = text(saved?.data?.product_id)
  if (!tiktokProductId) throw new Error('商家后台没有返回商品 ID')
  // 先记下商品 id：后面提交失败了，再发也是改这个草稿，不会多建一个
  await onSaved?.(tiktokProductId)
  if (mode !== 'live') return { tiktokProductId }

  // 直接上架：草稿已经存好（失败了也还在草稿箱），先预检，再提交审核
  await onSubmit?.()
  const live = { ...applySellerIdMaps(body as { sale_properties?: any[]; skus?: any[] }, saved?.data), product_id: tiktokProductId, pre_build_product_id: tiktokProductId }
  const check = (await session.api({ method: 'POST', path: '/api/v1/product/local/product/precheck', query: { locale: 'zh-CN', language: 'zh-CN', ...query }, body: live, timeoutMs: 60_000 })) as any
  if (check?.code !== 0) throw new Error(`草稿已存好，但提交前检查没过：${text(check?.message) || `code ${check?.code}`}（可以在商家后台打开草稿改好再提交）`)
  const created = (await session.api({ method: 'POST', path: '/api/v1/product/local/product/create', query: { locale: 'zh-CN', language: 'zh-CN', ...query }, body: live, timeoutMs: 60_000 })) as any
  if (created?.code !== 0) throw new Error(`草稿已存好，但提交审核失败：${text(created?.message) || `code ${created?.code}`}（可以在商家后台打开草稿手动提交）`)
  const failedLive = (Array.isArray(created?.data?.sale_platform_statuses) ? created.data.sale_platform_statuses : []).find((item: any) => item?.code !== 0)
  if (failedLive) throw new Error(`草稿已存好，但提交审核失败：${text(failedLive.message)}`)
  return { tiktokProductId: text(created?.data?.product_id) || tiktokProductId }
}
