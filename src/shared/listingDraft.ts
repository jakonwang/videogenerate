/**
 * 一键上新 · 1688 上架草稿：粘贴 1688 链接 → 采集 → AI 优化（越南语标题详情、规格翻译、定价、品牌水印）→ 检查 → 发到 TikTok 店铺。
 * 这里放三端共用的类型和纯函数；跑流程在 src/main/modules/listing-drafts。
 * 每份草稿属于一个国家：文案语言、币种、类目属性都按它来，只能发到同一个国家的店铺。字段名里的 Vi 是历史原因，存的是当地语言。
 */
import { findBannedWords } from './productLaunch'
import { shopMarket, shopMarketOf, type ListingPricing, type ShopMarket } from './shopMarket'

export const LISTING_MAX_LINKS = 20
export const LISTING_MAX_IMAGES = 9
/** 详情里最多放的图 */
export const LISTING_MAX_DESCRIPTION_IMAGES = 20
export const LISTING_TITLE_OPTIONS = 3
/** TikTok Shop 标题长度要求（越南站）：25–255 个字符 */
export const LISTING_TITLE_MIN = 25
export const LISTING_TITLE_MAX = 255

export const LISTING_STAGES = ['collect', 'copy', 'images'] as const
export type ListingStage = (typeof LISTING_STAGES)[number]
export type ListingStageStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped'
export type ListingStageState = { status: ListingStageStatus; error?: string; updatedAt: number }

/** 定价：售价 = 1688 成本(¥) × 汇率(当地钱/¥) × 倍率 + 运费(当地钱)，再向上取整到 roundTo */
export type { ListingPricing }

export type ListingOptions = {
  /** 上到哪个国家的店铺 */
  market: ShopMarket
  /** AI 写当地语言的标题、详情，翻译规格 */
  copy: boolean
  /** 加品牌水印用哪个模板（商品水印里的模板）；空 = 不加 */
  watermarkTemplateId: string
  pricing: ListingPricing
  defaultStock: number
}

export type ListingImage = {
  /** 现在用的图（加过水印就是水印图） */
  path: string
  /** 没加水印前的图 */
  original: string
  origin: '1688' | 'sku' | 'upload' | 'template'
}

export type ListingSkuValue = { id: string; name: string; nameVi: string; image?: string }
export type ListingSkuProp = { id: string; name: string; nameVi: string; values: ListingSkuValue[] }

export type ListingSku = {
  id: string
  /** 每个规格属性选的值 id，顺序和 skuProps 一致 */
  valueIds: string[]
  costCny: number
  /** 售价（草稿所属国家的钱） */
  price: number
  stock: number
  sellerSku: string
  enabled: boolean
}

export type ListingLogistics = { weightKg: number; lengthCm: number; widthCm: number; heightCm: number }
/** name 是发到店里的当地语言；label 是界面语言的显示名（只给人看） */
export type ListingAttributeOption = { id: string; name: string; label?: string }
/** 类目属性；options 是商家后台给的可选值（选了就按 id 发，没有就当自定义文字） */
export type ListingAttribute = { id: string; name: string; label?: string; required: boolean; value: string; options?: ListingAttributeOption[] }

export type ListingPublishStatus = 'queued' | 'running' | 'done' | 'failed'
export type ListingPublishStep = 'images' | 'create' | 'submit' | 'saved' | 'linked'
/** draft：存成商家后台草稿；live：存好后直接提交审核（审核过了就开卖） */
export type ListingPublishMode = 'draft' | 'live'
export type ListingPublish = {
  shopKey: string
  shopName: string
  status: ListingPublishStatus
  mode?: ListingPublishMode
  step?: ListingPublishStep
  /** 商家后台里的商品 id */
  tiktokProductId?: string
  error?: string
  at: number
}

/** kind 'launch'：一键上新做好的商品自动建的草稿（没有 1688 链接，url / offerId 为空） */
export type ListingSource = {
  kind: '1688' | 'launch'
  /** 一键上新：哪个任务的哪个商品 */
  launch?: { jobId: string; itemId: string; market: string }
  url: string
  offerId: string
  title: string
  shopName?: string
  moq?: number
  props: Array<{ name: string; value: string }>
  priceText?: string
}

export type ListingDraft = {
  id: string
  market: ShopMarket
  source: ListingSource
  options: ListingOptions
  stages: Record<ListingStage, ListingStageState>
  productId?: string
  /** 款号；空时 SKU 编码用 1688 商品 id */
  code?: string
  title: string
  titleOptions: string[]
  /** 当地语言标题 → 中文意思（给看不懂的人对照） */
  titleZh?: Record<string, string>
  description: string
  /** 违禁词检查后还剩的词 */
  flags: string[]
  images: ListingImage[]
  /** 1688 下载下来的全部主图（可以换进主图里） */
  sourceImages: string[]
  detailImages: string[]
  /** 品牌模板出的图（主图、备用首图、详情长图） */
  brandImages?: string[]
  /** 自己从电脑上传的图（从主图去掉后还能再点回来） */
  uploadImages?: string[]
  skuProps: ListingSkuProp[]
  skus: ListingSku[]
  /** 不分规格：只上一个 SKU（用第一个勾选的规格的价格、库存、编码）；没设过时只有一个 SKU 就当不分规格 */
  singleSku?: boolean
  /** 详情里放的图（按顺序），从主图 / 1688 原图 / 详情图里挑 */
  descriptionImages?: string[]
  logistics: ListingLogistics
  category?: { id: string; path: string[] }
  attributes: ListingAttribute[]
  brand?: string
  publishes: ListingPublish[]
  createdAt: number
  updatedAt: number
}

export type ListingDraftStatus = 'running' | 'failed' | 'ready' | 'incomplete' | 'published'

/* ------------------------------------------------------------------ 链接 */

/** 认得这些写法：detail.1688.com/offer/123.html、m.1688.com/offer/123.html、带 offerId=123 的链接、纯数字 */
export function parse1688OfferId(input: string): string {
  const value = String(input || '').trim()
  if (/^\d{6,20}$/.test(value)) return value
  const offer = value.match(/1688\.com\/(?:[^?#]*\/)?offer\/(\d{6,20})\.html/i)
  if (offer) return offer[1]
  const query = value.match(/1688\.com[^\s]*?[?&](?:offerId|offer_id|id)=(\d{6,20})/i)
  return query ? query[1] : ''
}

/** 一次粘贴好几行：拆开、认出 offerId、去重 */
/** 1688 App「分享」出来的短链接：qr.1688.com/s/xxxx，要联网解析后才知道商品 id */
export function parse1688ShortLink(input: string): string {
  const match = String(input || '').match(/https?:\/\/qr\.1688\.com\/s\/[A-Za-z0-9_-]+/i)
  return match ? match[0] : ''
}

/**
 * 一次粘贴好几行：拆开、认出 offerId、去重。
 * 也认 1688 App 分享的整段文字（里面夹着短链接）：不像链接的字直接忽略，像链接但不是 1688 商品的算「认不出」。
 * 短链接 offerId 为空、short 为 true，采集前由主进程解析。
 */
export function parse1688Links(text: string) {
  const seen = new Set<string>()
  const ok: Array<{ url: string; offerId: string; short?: boolean }> = []
  const bad: string[] = []
  for (const line of String(text || '').split(/[\s,，]+/).map((item) => item.trim()).filter(Boolean)) {
    const short = parse1688ShortLink(line)
    if (short) {
      if (seen.has(short)) continue
      seen.add(short)
      ok.push({ url: short, offerId: '', short: true })
      continue
    }
    const offerId = parse1688OfferId(line)
    if (!offerId) {
      if (/https?:\/\/|www\.|\.com/i.test(line)) bad.push(line)
      continue
    }
    if (seen.has(offerId)) continue
    seen.add(offerId)
    ok.push({ url: /^https?:/i.test(line) ? line : `https://detail.1688.com/offer/${offerId}.html`, offerId })
  }
  return { ok, bad }
}

/* ------------------------------------------------------------------ 1688 详情 */

const str = (value: unknown) => String(value ?? '').trim()
const num = (value: unknown) => {
  const n = Number.parseFloat(String(value ?? '').replace(/[^\d.]/g, ''))
  return Number.isFinite(n) ? n : 0
}
const httpsImage = (url: unknown) => {
  const value = str(url)
  if (!value) return ''
  if (value.startsWith('//')) return `https:${value}`
  return value.replace(/^http:\/\//i, 'https://')
}

export type Collected1688 = {
  title: string
  priceText: string
  moq?: number
  shopName?: string
  props: Array<{ name: string; value: string }>
  mainImages: string[]
  detailImages: string[]
  skuProps: Array<{ id: string; name: string; values: Array<{ id: string; name: string; image?: string }> }>
  skus: Array<{ id: string; valueIds: string[]; costCny: number; stock: number }>
  logistics: ListingLogistics
}

/** 一个 SKU 的属性值 id：先按 props_ids（pid:vid;pid:vid），对不上再按 props_names 里的值名 */
function skuValueIds(sku: Record<string, any>, props: Collected1688['skuProps']) {
  const pairs = str(sku.props_ids).split(/[;,]/).map((pair) => pair.split(':').map(str)).filter((pair) => pair.length >= 2)
  const byPid = props.map((prop) => {
    const pair = pairs.find(([pid, vid]) => pid === prop.id && prop.values.some((value) => value.id === vid))
    return pair ? pair[1] : ''
  })
  if (byPid.every(Boolean)) return byPid
  const names = str(sku.props_names).split(/[;；]/).map((part) => str(part.split(/[:：]/).pop())).filter(Boolean)
  return props.map((prop, index) => {
    const value = prop.values.find((entry) => names.includes(entry.name)) || prop.values.find((entry) => entry.name === names[index])
    return value?.id || byPid[index] || ''
  })
}

/** 1688 包装信息没写单位：重量大于 50 当作克 */
function logisticsOf(data: Record<string, any>): ListingLogistics {
  const pack = (Array.isArray(data.skus) ? data.skus : []).map((sku: any) => sku?.package_info).find((info: any) => info && (num(info.weight) || num(info.length)))
  const rawWeight = num(pack?.weight) || num(data.delivery_info?.unit_weight)
  const weightKg = rawWeight > 50 ? rawWeight / 1000 : rawWeight
  return { weightKg: Math.round(weightKg * 1000) / 1000, lengthCm: num(pack?.length), widthCm: num(pack?.width), heightCm: num(pack?.height) }
}

export function normalize1688Detail(data: unknown, description?: unknown): Collected1688 {
  if (!data || typeof data !== 'object') throw new Error('1688 上没找到这个商品（可能已下架）')
  const raw = data as Record<string, any>
  const skuProps = (Array.isArray(raw.sku_props) ? raw.sku_props : [])
    .map((prop: any, index: number) => ({
      id: str(prop?.pid) || `p${index}`,
      name: str(prop?.prop_name) || `规格${index + 1}`,
      values: (Array.isArray(prop?.values) ? prop.values : [])
        .map((value: any, at: number) => ({ id: str(value?.vid) || `v${index}-${at}`, name: str(value?.name), image: httpsImage(value?.imageUrl) || undefined }))
        .filter((value: { name: string }) => value.name),
    }))
    .filter((prop: { values: unknown[] }) => prop.values.length)
  const price = raw.price_info || {}
  const fallbackCost = num(price.price_min) || num(price.price) || num(price.price_max)
  const skus = (Array.isArray(raw.skus) ? raw.skus : []).map((sku: any, index: number) => ({
    id: str(sku?.skuid) || str(sku?.specid) || `s${index}`,
    valueIds: skuValueIds(sku || {}, skuProps),
    costCny: num(sku?.sale_price) || num(sku?.origin_price) || fallbackCost,
    stock: Math.max(0, Math.round(Number(sku?.stock) || 0)),
  }))
  if (!skus.length) skus.push({ id: 'default', valueIds: [], costCny: fallbackCost, stock: Math.max(0, Math.round(Number(raw.stock) || 0)) })
  const props = (Array.isArray(raw.product_props) ? raw.product_props : [])
    .flatMap((entry: any) => (entry && typeof entry === 'object' ? Object.entries(entry) : []))
    .map(([name, value]: [string, unknown]) => ({ name: str(name), value: str(value) }))
    .filter((prop: { name: string; value: string }) => prop.name && prop.value)
  const desc = (description || {}) as Record<string, any>
  const priceText = price.price_min && price.price_max && price.price_min !== price.price_max ? `¥${price.price_min}–${price.price_max}` : price.price || price.price_min ? `¥${price.price || price.price_min}` : ''
  return {
    title: str(raw.title),
    priceText,
    moq: Number(raw.moq) > 0 ? Number(raw.moq) : undefined,
    shopName: str(raw.shop_info?.shop_name) || undefined,
    props,
    mainImages: Array.from(new Set((Array.isArray(raw.main_imgs) ? raw.main_imgs : []).map(httpsImage).filter(Boolean))),
    detailImages: Array.from(new Set((Array.isArray(desc.detail_imgs) ? desc.detail_imgs : []).map(httpsImage).filter(Boolean))),
    skuProps,
    skus,
    logistics: logisticsOf(raw),
  }
}

/* ------------------------------------------------------------------ 定价 / 编码 */

export function normalizeListingPricing(input: Partial<ListingPricing> | undefined, market: ShopMarket = 'VN'): ListingPricing {
  const base = shopMarket(market).pricing
  const pick = (value: unknown, min: number, max: number, fallback: number) => {
    const n = Number(value)
    return Number.isFinite(n) && n >= min && n <= max ? n : fallback
  }
  return {
    rate: pick(input?.rate, 0.01, 100_000, base.rate),
    markup: pick(input?.markup, 0.1, 100, base.markup),
    shipping: pick(input?.shipping, 0, 10_000_000, base.shipping),
    roundTo: pick(input?.roundTo, 0.01, 1_000_000, base.roundTo),
  }
}

export function normalizeListingOptions(input: Partial<ListingOptions> | undefined): ListingOptions {
  const stock = Math.round(Number(input?.defaultStock))
  const market = shopMarketOf(input?.market)
  return {
    market,
    copy: input?.copy !== false,
    watermarkTemplateId: str(input?.watermarkTemplateId),
    pricing: normalizeListingPricing(input?.pricing, market),
    defaultStock: Number.isFinite(stock) && stock >= 0 ? Math.min(stock, 999_999) : 100,
  }
}

export function listingPrice(costCny: number, pricing: ListingPricing) {
  if (!(costCny > 0)) return 0
  const raw = costCny * pricing.rate * pricing.markup + pricing.shipping
  // 取整到 0.1 这种小数时，去掉浮点误差
  return Math.round(Math.ceil(raw / pricing.roundTo - 1e-9) * pricing.roundTo * 100) / 100
}

/** SKU 编码：款号（或 1688 商品 id）- 序号，例 A-152-01 */
export function listingSkuCode(base: string, index: number) {
  const head = str(base).toUpperCase().replace(/[^A-Z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'SKU'
  return `${head}-${String(index + 1).padStart(2, '0')}`
}

/** SKU 的显示名（当地语言优先），例 Đen / M */
export function listingSkuLabel(draft: Pick<ListingDraft, 'skuProps'>, sku: Pick<ListingSku, 'valueIds'>, lang: 'vi' | 'zh' = 'vi') {
  return draft.skuProps
    .map((prop, index) => {
      const value = prop.values.find((entry) => entry.id === sku.valueIds[index])
      return value ? (lang === 'vi' ? value.nameVi || value.name : value.name) : ''
    })
    .filter(Boolean)
    .join(' / ')
}

/* ------------------------------------------------------------------ AI 文案 */

export function buildListingCopyPrompt(input: {
  market?: ShopMarket
  sourceTitle: string
  props: Array<{ name: string; value: string }>
  skuProps: Array<{ name: string; values: Array<{ name: string }> }>
  price?: number
  brand?: { name?: string; tone?: string; avoid?: string[] }
  avoid?: string[]
}) {
  const props = input.props.slice(0, 30).map((prop) => `- ${prop.name}: ${prop.value}`).join('\n') || '- (none)'
  const specs = input.skuProps.map((prop) => `- ${prop.name}: ${prop.values.map((value) => value.name).join(' | ')}`).join('\n') || '- (none)'
  const { country, language, locale, currency } = shopMarket(input.market)
  const vn = language === 'Vietnamese'
  const brand = input.brand?.name ? `Brand name to use: ${input.brand.name}.` : 'Do not invent a brand name.'
  return [
    `You are listing a product sourced from 1688 (China) on TikTok Shop ${country}. The buyers read ${language}.`,
    `Source title (Chinese): ${input.sourceTitle}`,
    'Source attributes:',
    props,
    'Variant options:',
    specs,
    input.price ? `Selling price: about ${input.price.toLocaleString(locale)} ${currency}.` : '',
    brand,
    input.brand?.tone ? `Tone of voice: ${input.brand.tone}.` : '',
    `Write ${LISTING_TITLE_OPTIONS} different ${language} titles, each ${LISTING_TITLE_MIN + 15}-120 characters: product type and key selling point first, then style / size / who it is for / use case. Never mention the material in the title (no metal, plating, alloy, silver, gold-plated, copper, fabric, plastic, leather or similar words${vn ? ' such as "đồng", "mạ điện", "bạc 925", "kim bạc", "hợp kim", "chất liệu"' : ` in ${language}`}; decorations a buyer can see, like ${vn ? '"đính đá"' : 'rhinestones'}, are fine). Natural ${language} a shopper would search, no Chinese, no emoji, no ALL CAPS, no price, no shipping promises.`,
    `Write a ${language} description: 5-8 short bullet lines starting with "• " (material, size, how to use, what is in the box), based only on the attributes above. Do not invent certifications, origin claims or guarantees.`,
    `Translate every variant option name and value to short ${language} (colours${vn ? ' like "Đen"' : ''}, sizes stay as they are).`,
    [...(input.avoid || []), ...(input.brand?.avoid || [])].length ? `Never use these words: ${[...(input.avoid || []), ...(input.brand?.avoid || [])].join(', ')}.` : '',
    'Also give a short Simplified Chinese translation of each title, same order, so the seller can check the meaning.',
    `Reply with JSON only: {"titles":["..."],"titlesZh":["中文意思"],"description":"...","options":{"<Chinese option name>":"<${language}>"},"values":{"<Chinese value>":"<${language}>"}}`,
  ]
    .filter(Boolean)
    .join('\n')
}

export type ListingCopy = { titles: string[]; titlesZh: string[]; description: string; options: Record<string, string>; values: Record<string, string> }

export function parseListingCopy(raw: string): ListingCopy {
  const body = String(raw || '').replace(/^[\s\S]*?```(?:json)?/i, '').replace(/```[\s\S]*$/, '')
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  let parsed: any
  try {
    parsed = JSON.parse(body.slice(start, end + 1))
  } catch {
    throw new Error('AI 返回的格式不对，请重试')
  }
  const clean = (value: unknown) => str(value).replace(/\s+/g, ' ')
  const titles = (Array.isArray(parsed?.titles) ? parsed.titles : []).map(clean).filter(Boolean).map((title: string) => title.slice(0, LISTING_TITLE_MAX)).slice(0, LISTING_TITLE_OPTIONS)
  if (!titles.length) throw new Error('AI 没写出标题，请重试')
  const map = (value: unknown) => Object.fromEntries(Object.entries(value && typeof value === 'object' ? (value as Record<string, unknown>) : {}).map(([key, text]) => [str(key), clean(text)]).filter(([key, text]) => key && text))
  const titlesZh = (Array.isArray(parsed?.titlesZh) ? parsed.titlesZh : []).map(clean).slice(0, titles.length)
  return { titles, titlesZh, description: str(parsed?.description), options: map(parsed?.options), values: map(parsed?.values) }
}

export function listingBannedWords(draft: Pick<ListingDraft, 'title' | 'description'> & { market?: ShopMarket }) {
  const market = shopMarketOf(draft.market)
  return Array.from(new Set([...findBannedWords(draft.title, market), ...findBannedWords(draft.description, market)]))
}

/** 把一句标题翻成中文（看意思用） */
export function buildTitleTranslatePrompt(title: string, market?: ShopMarket) {
  return `Translate this TikTok Shop ${shopMarket(market).country} product title into short, natural Simplified Chinese so a Chinese seller understands it. Reply with the Chinese only, no quotes, no notes.\n\n${title}`
}

/** 标题翻译表只留当前要看的几条，免得越存越多 */
export function pruneTitleZh(map: Record<string, string> | undefined, keep: string[]) {
  const wanted = new Set(keep.map((title) => title.trim()).filter(Boolean))
  return Object.fromEntries(Object.entries(map || {}).filter(([title, zh]) => wanted.has(title) && zh))
}

/* ------------------------------------------------------------------ 检查 / 状态 */

export type ListingCheck = { key: string; ok: boolean; blocking: boolean; params?: Record<string, string | number> }

/** 是否按不分规格上：用户设过就按设的；没设过且只有一个 SKU 就不分规格 */
export function listingSingleSku(draft: Pick<ListingDraft, 'skus' | 'singleSku'>) {
  return typeof draft.singleSku === 'boolean' ? draft.singleSku : draft.skus.length <= 1
}

/** 真正要发出去的 SKU：不分规格时只取一个 */
export function listingSellableSkus(draft: Pick<ListingDraft, 'skus' | 'singleSku'>) {
  const enabled = draft.skus.filter((sku) => sku.enabled)
  if (!listingSingleSku(draft)) return enabled
  const first = enabled[0] || draft.skus[0]
  return first ? [first] : []
}

/** 发布前检查；blocking 的不过就不能发 */
export function listingChecklist(draft: ListingDraft): ListingCheck[] {
  const titleLength = draft.title.trim().length
  const skus = listingSellableSkus(draft)
  const missing = draft.attributes.filter((attr) => attr.required && !attr.value.trim())
  const { weightKg, lengthCm, widthCm, heightCm } = draft.logistics
  return [
    { key: 'title', ok: titleLength >= LISTING_TITLE_MIN && titleLength <= LISTING_TITLE_MAX && !/[一-鿿]/.test(draft.title), blocking: true, params: { length: titleLength } },
    { key: 'images', ok: draft.images.length >= 1, blocking: true, params: { count: draft.images.length } },
    { key: 'skus', ok: skus.length > 0 && skus.every((sku) => sku.price > 0 && sku.stock >= 0), blocking: true, params: { count: skus.length } },
    // 详情：文字至少 20 个字，或者放了详情图（只放图也行）
    { key: 'description', ok: draft.description.trim().length >= 20 || Boolean(draft.descriptionImages?.length), blocking: true, params: { images: draft.descriptionImages?.length || 0 } },
    { key: 'logistics', ok: weightKg > 0 && lengthCm > 0 && widthCm > 0 && heightCm > 0, blocking: true },
    { key: 'category', ok: Boolean(draft.category?.id), blocking: true },
    { key: 'attributes', ok: !missing.length, blocking: true, params: { names: missing.map((attr) => attr.name).join('、') } },
    { key: 'banned', ok: !draft.flags.length, blocking: false, params: { words: draft.flags.join('、') } },
  ]
}

export function listingReady(draft: ListingDraft) {
  return listingChecklist(draft).every((check) => check.ok || !check.blocking)
}

export function listingStatus(draft: ListingDraft): ListingDraftStatus {
  const states = LISTING_STAGES.map((stage) => draft.stages[stage].status)
  // 有一段失败后面的就停住了（等重试），所以失败优先
  if (states.some((status) => status === 'failed')) return 'failed'
  if (states.some((status) => status === 'pending' || status === 'running')) return 'running'
  if (draft.publishes.some((entry) => entry.status === 'done')) return 'published'
  return listingReady(draft) ? 'ready' : 'incomplete'
}

export function freshListingStages(options: ListingOptions, at: number): Record<ListingStage, ListingStageState> {
  return {
    collect: { status: 'pending', updatedAt: at },
    copy: { status: options.copy ? 'pending' : 'skipped', updatedAt: at },
    images: { status: 'pending', updatedAt: at },
  }
}

export function nextListingStage(draft: Pick<ListingDraft, 'stages'>): ListingStage | null {
  for (const stage of LISTING_STAGES) {
    const status = draft.stages[stage].status
    if (status === 'failed') return null
    if (status === 'pending' || status === 'running') return stage
  }
  return null
}

/** 没有在做、在发的：可以同步到别的电脑，不会两台一起发 */
export function listingSettled(draft: Pick<ListingDraft, 'stages' | 'publishes'>): boolean {
  return !nextListingStage(draft) && !draft.publishes.some((entry) => entry.status === 'queued' || entry.status === 'running')
}

/* ------------------------------------------------------------------ 页面用 */

export type ListingDraftView = ListingDraft & { status: ListingDraftStatus; checks: ListingCheck[] }
/** 上次用的方案，和每个国家各自的定价 */
export type ListingSettings = { options: ListingOptions; pricings: Record<ShopMarket, ListingPricing>; publishGapMinutes: [number, number] }
export type ListingShopOption = { shopKey: string; name: string; region: string; loggedIn: boolean }
export type ListingCategoryOption = { id: string; path: string[] }
